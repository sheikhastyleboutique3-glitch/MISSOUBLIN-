-- Phase 5a: employees, contracts, recruitment, shifts, attendance, leave.
-- National ID and bank account are stored encrypted (application-level AES-GCM).

create table job_positions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  title text not null,
  department_id uuid references departments(id),
  active boolean not null default true,
  unique (company_id, title)
);

create sequence employee_no_seq;

create table employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  employee_no text not null unique,
  user_id uuid unique references users(id),
  full_name text not null,
  national_id_enc text,
  bank_account_enc text,
  phone text,
  email text,
  birth_date date,
  hire_date date not null,
  end_date date,
  branch_id uuid references branches(id),
  department_id uuid references departments(id),
  job_position_id uuid references job_positions(id),
  manager_id uuid references employees(id),
  status text not null default 'onboarding' check (status in ('onboarding','active','terminated')),
  created_at timestamptz not null default now(),
  constraint end_after_hire check (end_date is null or end_date >= hire_date),
  constraint not_own_manager check (manager_id is null or manager_id <> id)
);
create index employees_branch on employees(company_id, branch_id) where status <> 'terminated';

create table employee_events (
  id bigserial primary key,
  employee_id uuid not null references employees(id),
  kind text not null check (kind in ('hired','activated','transferred','promoted','status_changed','terminated','contract_activated','note')),
  detail jsonb not null default '{}',
  reason text,
  actor_id uuid references users(id),
  created_at timestamptz not null default now()
);
create index employee_events_emp on employee_events(employee_id, id);
create trigger employee_events_immutable before update or delete on employee_events
  for each row execute function forbid_change();

create table hr_tasks (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  kind text not null check (kind in ('onboarding','offboarding')),
  title text not null,
  done_at timestamptz,
  done_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table employment_contracts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  type text not null check (type in ('permanent','fixed_term','internship','part_time','other')),
  start_date date not null,
  end_date date,
  base_salary numeric(14,2) not null check (base_salary >= 0),
  weekly_hours numeric(4,1) check (weekly_hours is null or (weekly_hours > 0 and weekly_hours <= 80)),
  status text not null default 'draft' check (status in ('draft','pending_approval','active','ended','rejected')),
  notes text,
  approval_id uuid references approval_requests(id),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  constraint contract_dates check (end_date is null or end_date >= start_date)
);
create unique index one_active_contract on employment_contracts(employee_id) where status = 'active';

create table contract_items (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references employment_contracts(id),
  code text not null,
  label text not null,
  kind text not null check (kind in ('earning','deduction')),
  amount numeric(14,2) not null check (amount >= 0),
  unique (contract_id, code)
);

create table holidays (
  company_id uuid not null references companies(id),
  day date not null,
  name text not null,
  primary key (company_id, day)
);

create table shift_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null,
  start_time time not null,
  end_time time not null,
  break_minutes int not null default 0 check (break_minutes between 0 and 240),
  unique (company_id, name)
);

create table employee_shifts (
  employee_id uuid not null references employees(id),
  work_date date not null,
  template_id uuid not null references shift_templates(id),
  primary key (employee_id, work_date)
);

create table attendance_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  work_date date not null,
  clock_in timestamptz not null,
  clock_out timestamptz,
  method text not null check (method in ('mobile','device','correction')),
  late_minutes int not null default 0,
  worked_minutes int,
  overtime_minutes int not null default 0,
  overtime_approved_by uuid references users(id),
  created_at timestamptz not null default now(),
  constraint out_after_in check (clock_out is null or clock_out > clock_in)
);
create unique index one_open_record on attendance_records(employee_id) where clock_out is null;
create index attendance_emp_day on attendance_records(employee_id, work_date);

create table attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  record_id uuid references attendance_records(id),
  work_date date not null,
  new_clock_in timestamptz not null,
  new_clock_out timestamptz not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  created_at timestamptz not null default now(),
  constraint correction_order check (new_clock_out > new_clock_in)
);

create table leave_types (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code text not null,
  name text not null,
  paid boolean not null default true,
  tracked boolean not null default false,          -- true = needs balance from the ledger
  requires_document boolean not null default false,
  active boolean not null default true,
  unique (company_id, code)
);

-- Leave balance is the sum of this ledger. Balances are never edited directly.
create table leave_ledger (
  id bigserial primary key,
  employee_id uuid not null references employees(id),
  leave_type_id uuid not null references leave_types(id),
  delta numeric(6,1) not null check (delta <> 0),
  reason text not null,
  ref_type text,
  ref_id text,
  actor_id uuid references users(id),
  created_at timestamptz not null default now()
);
create index leave_ledger_emp on leave_ledger(employee_id, leave_type_id);
create trigger leave_ledger_immutable before update or delete on leave_ledger
  for each row execute function forbid_change();

create table leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  leave_type_id uuid not null references leave_types(id),
  start_date date not null,
  end_date date not null,
  days numeric(6,1) not null check (days > 0),
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by uuid references users(id),
  decision_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint leave_dates check (end_date >= start_date)
);
create index leave_requests_emp on leave_requests(employee_id, start_date);

create table job_vacancies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  title text not null,
  department_id uuid references departments(id),
  branch_id uuid references branches(id),
  description text,
  openings int not null default 1 check (openings > 0),
  status text not null default 'draft' check (status in ('draft','open','closed')),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);

create table candidates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  full_name text not null,
  phone text,
  email text,
  source text,
  notes text,
  created_at timestamptz not null default now()
);

create table applications (
  id uuid primary key default gen_random_uuid(),
  vacancy_id uuid not null references job_vacancies(id),
  candidate_id uuid not null references candidates(id),
  stage text not null default 'applied' check (stage in ('applied','screening','interview','offer','hired','rejected')),
  decision_reason text,
  decided_by uuid references users(id),
  employee_id uuid references employees(id),
  created_at timestamptz not null default now(),
  unique (vacancy_id, candidate_id)
);

create table interviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications(id),
  scheduled_at timestamptz not null,
  interviewer_id uuid not null references users(id),
  status text not null default 'scheduled' check (status in ('scheduled','done','cancelled')),
  score int check (score is null or score between 1 and 5),
  evaluation text,
  created_at timestamptz not null default now()
);
