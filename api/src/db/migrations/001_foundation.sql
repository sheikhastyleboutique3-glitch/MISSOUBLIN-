-- MISSOUBLIN foundation schema: organization, identity, audit, approvals.

create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  legal_name text,
  created_at timestamptz not null default now()
);

create table branches (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code text not null,
  name text not null,
  is_hq boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, code)
);
create unique index branches_one_hq on branches(company_id) where is_hq;

create table users (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  email text not null,
  full_name text not null,
  password_hash text not null,
  preferred_language text not null default 'dz' check (preferred_language in ('dz','ar','fr','en')),
  status text not null default 'active' check (status in ('active','suspended')),
  failed_attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  constraint users_email_lower check (email = lower(email)),
  unique (email)
);

create table departments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  branch_id uuid references branches(id),
  name text not null,
  manager_user_id uuid references users(id),
  created_at timestamptz not null default now()
);

create table permissions (
  code text primary key,
  description text not null default ''
);

create table roles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code text not null,
  name text not null,
  unique (company_id, code)
);

create table role_permissions (
  role_id uuid not null references roles(id),
  permission_code text not null references permissions(code),
  primary key (role_id, permission_code)
);

create table user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  role_id uuid not null references roles(id),
  scope_type text not null check (scope_type in ('company','branch','department')),
  scope_id uuid,
  granted_by uuid references users(id),
  created_at timestamptz not null default now(),
  constraint scope_id_matches check ((scope_type = 'company') = (scope_id is null))
);
create unique index user_roles_unique on user_roles(user_id, role_id, scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'));

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  refresh_hash text not null unique,
  user_agent text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table auth_events (
  id bigserial primary key,
  user_id uuid,
  email text,
  event text not null,
  ip text,
  created_at timestamptz not null default now()
);

create table audit_events (
  id bigserial primary key,
  company_id uuid,
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  before jsonb,
  after jsonb,
  reason text,
  approval_id uuid,
  created_at timestamptz not null default now()
);
create index audit_entity on audit_events(entity_type, entity_id);

create function forbid_change() returns trigger as $$
begin
  raise exception '% is append-only: % not allowed', tg_table_name, tg_op using errcode = 'P0001';
end $$ language plpgsql;

create trigger audit_events_immutable before update or delete on audit_events
  for each row execute function forbid_change();
create trigger auth_events_immutable before update or delete on auth_events
  for each row execute function forbid_change();

create table approval_policies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  type text not null,
  level int not null check (level >= 1),
  required_permission text not null references permissions(code),
  up_to_amount numeric(14,2),
  unique (company_id, type, level)
);

create table approval_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  type text not null,
  payload jsonb not null default '{}',
  amount numeric(14,2),
  reason text,
  requested_by uuid not null references users(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected','failed')),
  failure text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create table approval_steps (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references approval_requests(id),
  level int not null,
  required_permission text not null,
  decided_by uuid references users(id),
  decision text check (decision in ('approved','rejected')),
  comment text,
  decided_at timestamptz,
  unique (request_id, level)
);

-- Separation of duties: the requester can never decide their own request.
create function approval_sod() returns trigger as $$
declare req uuid;
begin
  if new.decided_by is not null then
    select requested_by into req from approval_requests where id = new.request_id;
    if req = new.decided_by then
      raise exception 'separation of duties: requester cannot decide own request' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$ language plpgsql;
create trigger approval_steps_sod before insert or update on approval_steps
  for each row execute function approval_sod();
