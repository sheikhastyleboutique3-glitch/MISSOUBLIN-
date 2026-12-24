-- A policy level can require the next level whatever the amount (used when two different people must always approve).
alter table approval_policies add column always_escalate boolean not null default false;

-- Phase 5b: payroll. No statutory rate, bracket or contribution is built in: every rule is data entered by the company,
-- approved by two people, and tied to a legal reference when it is marked statutory.

create table payroll_rule_sets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null,
  effective_from date not null,
  status text not null default 'draft' check (status in ('draft','pending_approval','active','retired')),
  legal_note text,
  approval_id uuid references approval_requests(id),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  activated_at timestamptz
);
create unique index one_live_rule_set_per_date on payroll_rule_sets(company_id, effective_from) where status in ('pending_approval','active');

create table payroll_rules (
  id uuid primary key default gen_random_uuid(),
  rule_set_id uuid not null references payroll_rule_sets(id),
  seq int not null check (seq > 0),
  code text not null check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  label text not null,
  kind text not null check (kind in ('earning','deduction','employer_cost')),
  calc text not null check (calc in ('percent','fixed','brackets')),
  base jsonb not null default '{"from":"gross","subtract":[]}',
  value numeric(14,4),
  brackets jsonb,
  min_amount numeric(14,2),
  max_amount numeric(14,2),
  statutory boolean not null default false,
  legal_reference text,
  unique (rule_set_id, seq),
  unique (rule_set_id, code),
  constraint statutory_needs_reference check (not statutory or length(trim(coalesce(legal_reference, ''))) >= 3),
  constraint calc_has_value check ((calc in ('percent','fixed') and value is not null and value >= 0) or (calc = 'brackets' and brackets is not null)),
  constraint percent_range check (calc <> 'percent' or value <= 100)
);

-- Rules can only change while their set is a draft.
create function payroll_rules_only_in_draft() returns trigger as $$
declare st text; sid uuid;
begin
  sid := coalesce(new.rule_set_id, old.rule_set_id);
  select status into st from payroll_rule_sets where id = sid;
  if st <> 'draft' then raise exception 'payroll rules are frozen once the set is submitted' using errcode = 'P0001'; end if;
  return coalesce(new, old);
end $$ language plpgsql;
create trigger payroll_rules_frozen before insert or update or delete on payroll_rules
  for each row execute function payroll_rules_only_in_draft();

create table payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  employee_id uuid not null references employees(id),
  period_start date not null,
  kind text not null check (kind in ('bonus','commission','deduction','reimbursement')),
  label text not null,
  amount numeric(14,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  created_at timestamptz not null default now()
);

create table employee_advances (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  employee_id uuid not null references employees(id),
  amount numeric(14,2) not null check (amount > 0),
  installment numeric(14,2) not null check (installment > 0),
  remaining numeric(14,2) not null check (remaining >= 0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','active','rejected','settled')),
  requested_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  created_at timestamptz not null default now(),
  constraint installment_le_amount check (installment <= amount)
);

create table payroll_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft','calculated','reviewed','validated','approved','paid','cancelled')),
  rule_set_id uuid references payroll_rule_sets(id),
  prepared_by uuid not null references users(id),
  calculated_at timestamptz,
  attendance_verified_by uuid references users(id),
  attendance_verified_at timestamptz,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  validated_by uuid references users(id),
  validated_at timestamptz,
  approval_id uuid references approval_requests(id),
  approved_at timestamptz,
  paid_by uuid references users(id),
  paid_at timestamptz,
  payment_method text check (payment_method in ('bank_transfer','cash','cheque')),
  payment_reference text,
  total_gross numeric(16,2) not null default 0,
  total_deductions numeric(16,2) not null default 0,
  total_net numeric(16,2) not null default 0,
  total_employer_cost numeric(16,2) not null default 0,
  warnings jsonb not null default '[]',
  journal_entry_id uuid,                       -- filled by the accounting module (Phase 6)
  created_at timestamptz not null default now(),
  constraint period_is_a_month check (period_end >= period_start),
  constraint paid_has_payment check (status <> 'paid' or (paid_by is not null and payment_method is not null and payment_reference is not null))
);
create unique index one_run_per_period on payroll_runs(company_id, period_start) where status <> 'cancelled';
create function payroll_runs_no_delete() returns trigger as $$ begin raise exception 'payroll runs are never deleted' using errcode = 'P0001'; end $$ language plpgsql;
create trigger payroll_runs_keep before delete on payroll_runs for each row execute function payroll_runs_no_delete();

create table payroll_run_events (
  id bigserial primary key,
  run_id uuid not null references payroll_runs(id),
  step text not null,
  actor_id uuid references users(id),
  note text,
  created_at timestamptz not null default now()
);
create trigger payroll_run_events_immutable before update or delete on payroll_run_events
  for each row execute function forbid_change();

create table payroll_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references payroll_runs(id),
  employee_id uuid not null references employees(id),
  contract_id uuid not null references employment_contracts(id),
  payslip_no text,                               -- assigned when the run is paid, so cancelled runs never use up numbers
  base_salary numeric(14,2) not null,
  gross numeric(14,2) not null,
  reimbursements numeric(14,2) not null default 0,
  deductions_total numeric(14,2) not null,
  net numeric(14,2) not null,
  employer_cost numeric(14,2) not null default 0,
  attendance jsonb not null,
  unique (run_id, employee_id),
  constraint net_consistent check (net = gross + reimbursements - deductions_total),
  constraint net_not_negative check (net >= 0)
);

create unique index payroll_items_payslip_no on payroll_items(payslip_no) where payslip_no is not null;

create table payroll_lines (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references payroll_items(id) on delete cascade,
  seq int not null,
  code text not null,
  label text not null,
  kind text not null check (kind in ('earning','deduction','employer_cost','reimbursement')),
  amount numeric(14,2) not null,
  source text not null check (source in ('contract','attendance','adjustment','advance','rule')),
  basis numeric(14,2),
  ref_id uuid
);

-- Items and lines are sealed once the run leaves draft/calculated.
create function payroll_items_sealed() returns trigger as $$
declare st text; rid uuid;
begin
  if tg_table_name = 'payroll_items' then rid := coalesce(new.run_id, old.run_id);
  else select run_id into rid from payroll_items where id = coalesce(new.item_id, old.item_id); end if;
  if rid is null then return coalesce(new, old); end if;   -- parent already removed by a permitted delete
  select status into st from payroll_runs where id = rid;
  -- the only change allowed after sealing: numbering the payslips while the run is being paid
  if st = 'approved' and tg_op = 'UPDATE' and tg_table_name = 'payroll_items' and (to_jsonb(new) - 'payslip_no') = (to_jsonb(old) - 'payslip_no') then return new; end if;
  if st not in ('draft','calculated') then raise exception 'payroll figures are sealed once the run is reviewed' using errcode = 'P0001'; end if;
  return coalesce(new, old);
end $$ language plpgsql;
create trigger payroll_items_seal before insert or update or delete on payroll_items for each row execute function payroll_items_sealed();
create trigger payroll_lines_seal before insert or update or delete on payroll_lines for each row execute function payroll_items_sealed();

create table advance_repayments (
  id bigserial primary key,
  advance_id uuid not null references employee_advances(id),
  run_id uuid not null references payroll_runs(id),
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (advance_id, run_id)
);
create trigger advance_repayments_immutable before update or delete on advance_repayments
  for each row execute function forbid_change();
