-- Phase 6b: merchant and driver settlements, built on the ledger so that nothing is counted twice.

create table merchant_adjustments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  merchant_id uuid not null references merchants(id),
  kind text not null check (kind in ('credit','debit','fee')),
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  counter_account_id uuid not null references accounts(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  entry_id uuid references journal_entries(id),
  created_at timestamptz not null default now()
);

create table merchant_settlements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  merchant_id uuid not null references merchants(id),
  up_to date not null,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','paid','cancelled')),
  sales numeric(16,2) not null default 0,
  commission numeric(16,2) not null default 0,
  refunds numeric(16,2) not null default 0,
  adjustments numeric(16,2) not null default 0,
  fees numeric(16,2) not null default 0,
  net numeric(16,2) not null,
  created_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  approved_at timestamptz,
  paid_by uuid references users(id),
  paid_at timestamptz,
  payment_method text check (payment_method in ('cash','bank')),
  payment_reference text,
  entry_id uuid references journal_entries(id),
  created_at timestamptz not null default now(),
  constraint net_matches check (net = sales - commission - refunds + adjustments - fees),
  constraint net_positive check (net > 0),
  constraint paid_complete check (status <> 'paid' or (paid_by is not null and entry_id is not null))
);
create unique index one_open_merchant_settlement on merchant_settlements(merchant_id) where status in ('draft','pending_approval','approved');

create table merchant_settlement_lines (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references merchant_settlements(id),
  journal_line_id uuid not null unique references journal_lines(id),   -- a ledger line can be settled once, ever
  kind text not null check (kind in ('order','refund','adjustment','fee','other')),
  order_id uuid references orders(id),
  amount numeric(16,2) not null,                 -- effect on what we owe the merchant: credit - debit
  sales numeric(16,2) not null default 0,
  commission numeric(16,2) not null default 0
);

create function settlement_lines_sealed() returns trigger as $$
declare st text;
begin
  select status into st from merchant_settlements where id = coalesce(new.settlement_id, old.settlement_id);
  if st is not null and st not in ('draft','pending_approval') then raise exception 'settlement figures are sealed once approved' using errcode = 'P0001'; end if;
  return coalesce(new, old);
end $$ language plpgsql;
create trigger merchant_settlement_lines_seal before insert or update or delete on merchant_settlement_lines for each row execute function settlement_lines_sealed();

create table driver_adjustments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  driver_id uuid not null references drivers(user_id),
  kind text not null check (kind in ('bonus','deduction')),
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  authorization_ref text,                         -- a deduction must cite the contractual basis that allows it
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  settlement_id uuid,
  created_at timestamptz not null default now(),
  constraint deduction_needs_basis check (kind <> 'deduction' or length(trim(coalesce(authorization_ref,''))) >= 3)
);

create table driver_settlements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  driver_id uuid not null references drivers(user_id),
  up_to date not null,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','paid','cancelled')),
  deliveries int not null,
  fees numeric(14,2) not null default 0,
  bonuses numeric(14,2) not null default 0,
  deductions numeric(14,2) not null default 0,
  net numeric(14,2) not null,
  created_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  approved_at timestamptz,
  paid_by uuid references users(id),
  paid_at timestamptz,
  payment_method text check (payment_method in ('cash','bank')),
  payment_reference text,
  entry_id uuid references journal_entries(id),
  created_at timestamptz not null default now(),
  constraint driver_net_matches check (net = fees + bonuses - deductions),
  constraint driver_net_positive check (net > 0)
);
create unique index one_open_driver_settlement on driver_settlements(driver_id) where status in ('draft','pending_approval','approved');
alter table driver_adjustments add constraint driver_adjustments_settlement_fk foreign key (settlement_id) references driver_settlements(id);

create table driver_settlement_items (
  settlement_id uuid not null references driver_settlements(id),
  assignment_id uuid not null unique references delivery_assignments(id),   -- a delivery is paid once
  fee numeric(12,2) not null,
  primary key (settlement_id, assignment_id)
);
create function driver_items_sealed() returns trigger as $$
declare st text;
begin
  select status into st from driver_settlements where id = coalesce(new.settlement_id, old.settlement_id);
  if st is not null and st not in ('draft','pending_approval') then raise exception 'settlement figures are sealed once approved' using errcode = 'P0001'; end if;
  return coalesce(new, old);
end $$ language plpgsql;
create trigger driver_settlement_items_seal before insert or update or delete on driver_settlement_items for each row execute function driver_items_sealed();
