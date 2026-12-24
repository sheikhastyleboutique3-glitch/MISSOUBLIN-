-- Phase 7a: commercial/legal contracts (not employment contracts, those are in HR) and the fixed-asset register.

create sequence legal_contract_no_seq; create sequence asset_no_seq;

create table legal_contracts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  contract_no text not null unique,
  title text not null,
  kind text not null check (kind in ('supplier','merchant','lease','service','partnership','other')),
  counterparty text not null,
  supplier_id uuid references suppliers(id),
  merchant_id uuid references merchants(id),
  owner_id uuid not null references users(id),
  department_id uuid references departments(id),
  start_date date not null,
  end_date date,
  renewal_notice_days int not null default 0 check (renewal_notice_days >= 0),
  value numeric(16,2) check (value is null or value >= 0),
  confidential boolean not null default false,
  status text not null default 'draft' check (status in ('draft','pending_approval','active','terminated','rejected')),
  approval_id uuid references approval_requests(id),
  terminated_reason text,
  terminated_at timestamptz,
  last_alert_on date,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  constraint contract_dates check (end_date is null or end_date >= start_date)
);

-- Every version of a contract's key terms, kept forever. Version 1 is created with the contract; amendments add new ones.
create table legal_contract_versions (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references legal_contracts(id),
  version_no int not null,
  summary text not null,
  document_ref text,
  end_date date,
  value numeric(16,2),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (contract_id, version_no)
);
create trigger legal_contract_versions_immutable before update or delete on legal_contract_versions for each row execute function forbid_change();

create table legal_contract_amendments (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references legal_contracts(id),
  new_end_date date,
  new_value numeric(16,2),
  summary text not null,
  document_ref text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  approval_id uuid references approval_requests(id),
  requested_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  check (new_end_date is not null or new_value is not null)
);

create table asset_categories (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code text not null,
  name text not null,
  unique (company_id, code)
);

create table fixed_assets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  asset_no text not null unique,
  name text not null,
  category_id uuid not null references asset_categories(id),
  serial_no text,
  acquisition_date date not null,
  acquisition_cost numeric(16,2) not null check (acquisition_cost >= 0),
  supplier_id uuid references suppliers(id),
  po_id uuid references purchase_orders(id),
  branch_id uuid references branches(id),
  status text not null default 'in_stock' check (status in ('in_stock','assigned','in_maintenance','disposal_pending','disposed')),
  disposal_reason text,
  disposal_kind text check (disposal_kind in ('sold','scrapped','lost','donated')),
  disposal_proceeds numeric(16,2),
  disposed_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create unique index fixed_assets_serial on fixed_assets(company_id, category_id, serial_no) where serial_no is not null;

create table asset_assignments (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references fixed_assets(id),
  employee_id uuid not null references employees(id),
  assigned_by uuid not null references users(id),
  assigned_at timestamptz not null default now(),
  condition_out text not null,
  returned_at timestamptz,
  returned_to uuid references users(id),
  condition_in text
);
-- an asset is with at most one person at a time
create unique index one_open_assignment on asset_assignments(asset_id) where returned_at is null;

create table asset_maintenance (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references fixed_assets(id),
  kind text not null check (kind in ('preventive','repair')),
  description text not null,
  opened_by uuid not null references users(id),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  cost numeric(14,2) check (cost is null or cost >= 0),
  next_due_on date,
  status_before text not null
);
create unique index one_open_maintenance on asset_maintenance(asset_id) where closed_at is null;
