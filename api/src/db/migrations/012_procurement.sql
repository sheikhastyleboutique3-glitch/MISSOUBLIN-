-- Phase 6c: suppliers, purchase requests, purchase orders, goods receipts, supplier invoices (three-way match), payments.

create table suppliers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null,
  tax_id text,
  registration_no text,
  contact_name text,
  phone text,
  email text,
  address text,
  bank_account_enc text,
  status text not null default 'pending' check (status in ('pending','approved','suspended','rejected')),
  status_reason text,
  created_by uuid not null references users(id),
  decided_by uuid references users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index suppliers_tax_id on suppliers(company_id, tax_id) where tax_id is not null;

create table supplier_documents (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references suppliers(id),
  kind text not null check (kind in ('registration','tax','insurance','contract','other')),
  reference text,
  expires_on date,
  created_at timestamptz not null default now()
);

create sequence pr_no_seq; create sequence po_no_seq; create sequence grn_no_seq;

create table purchase_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  pr_no text not null unique,
  requester_id uuid not null references users(id),
  department_id uuid references departments(id),
  branch_id uuid references branches(id),
  justification text not null,
  needed_by date,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','rejected','cancelled','ordered')),
  total numeric(16,2) not null default 0,
  approval_id uuid references approval_requests(id),
  created_at timestamptz not null default now()
);

create table purchase_request_lines (
  id uuid primary key default gen_random_uuid(),
  pr_id uuid not null references purchase_requests(id),
  item_id uuid references inventory_items(id),
  expense_account_id uuid references accounts(id),
  description text not null,
  qty numeric(14,3) not null check (qty > 0),
  est_unit_price numeric(14,2) not null check (est_unit_price >= 0),
  constraint line_has_destination check (item_id is not null or expense_account_id is not null)
);
create function pr_lines_frozen() returns trigger as $$
declare st text;
begin
  select status into st from purchase_requests where id = coalesce(new.pr_id, old.pr_id);
  if st <> 'draft' then raise exception 'purchase request lines are frozen once submitted' using errcode = 'P0001'; end if;
  return coalesce(new, old);
end $$ language plpgsql;
create trigger pr_lines_frozen before insert or update or delete on purchase_request_lines for each row execute function pr_lines_frozen();

create table purchase_orders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  po_no text not null unique,
  pr_id uuid not null references purchase_requests(id),
  supplier_id uuid not null references suppliers(id),
  status text not null default 'draft' check (status in ('draft','issued','partially_received','received','cancelled')),
  expected_date date,
  total numeric(16,2) not null default 0,
  notes text,
  created_by uuid not null references users(id),
  issued_by uuid references users(id),
  issued_at timestamptz,
  created_at timestamptz not null default now()
);

create table purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders(id),
  pr_line_id uuid not null references purchase_request_lines(id),
  item_id uuid references inventory_items(id),
  expense_account_id uuid references accounts(id),
  description text not null,
  qty numeric(14,3) not null check (qty > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  received_qty numeric(14,3) not null default 0,
  rejected_qty numeric(14,3) not null default 0,
  invoiced_qty numeric(14,3) not null default 0,
  constraint po_line_destination check (item_id is not null or expense_account_id is not null),
  constraint po_line_quantities check (received_qty >= 0 and rejected_qty >= 0 and invoiced_qty >= 0 and received_qty + rejected_qty <= qty and invoiced_qty <= received_qty)
);
-- Once issued, what was ordered cannot change (received/invoiced counters still move).
create function po_lines_frozen() returns trigger as $$
declare st text;
begin
  select status into st from purchase_orders where id = coalesce(new.po_id, old.po_id);
  if tg_op = 'INSERT' or tg_op = 'DELETE' then
    if st <> 'draft' then raise exception 'purchase order lines are frozen once issued' using errcode = 'P0001'; end if;
  elsif st <> 'draft' and (new.qty <> old.qty or new.unit_price <> old.unit_price or new.description <> old.description or new.item_id is distinct from old.item_id or new.expense_account_id is distinct from old.expense_account_id) then
    raise exception 'purchase order lines are frozen once issued' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$ language plpgsql;
create trigger po_lines_frozen before insert or update or delete on purchase_order_lines for each row execute function po_lines_frozen();

create table goods_receipts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  grn_no text not null unique,
  po_id uuid not null references purchase_orders(id),
  warehouse_id uuid not null references warehouses(id),
  received_by uuid not null references users(id),
  note text,
  created_at timestamptz not null default now()
);
create table goods_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  grn_id uuid not null references goods_receipts(id),
  po_line_id uuid not null references purchase_order_lines(id),
  qty_accepted numeric(14,3) not null check (qty_accepted >= 0),
  qty_rejected numeric(14,3) not null default 0 check (qty_rejected >= 0),
  unit_cost numeric(14,2) not null,
  batch_no text,
  expires_on date,
  check (qty_accepted + qty_rejected > 0)
);
create trigger goods_receipts_immutable before update or delete on goods_receipts for each row execute function forbid_change();
create trigger goods_receipt_lines_immutable before update or delete on goods_receipt_lines for each row execute function forbid_change();

create table supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  supplier_id uuid not null references suppliers(id),
  po_id uuid not null references purchase_orders(id),
  invoice_no text not null,
  invoice_no_norm text not null,
  invoice_date date not null,
  due_date date,
  net numeric(16,2) not null check (net >= 0),
  tax numeric(16,2) not null default 0 check (tax >= 0),
  total numeric(16,2) not null,
  status text not null default 'matched' check (status in ('on_hold','matched','pending_approval','approved','paid','rejected','void')),
  hold_reasons jsonb not null default '[]',
  recorded_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  entry_id uuid references journal_entries(id),
  void_reason text,
  created_at timestamptz not null default now(),
  constraint invoice_total_adds_up check (total = net + tax)
);
-- The same supplier invoice number can exist once (ignoring case, spaces and punctuation), unless the earlier one was voided.
create unique index one_invoice_number_per_supplier on supplier_invoices(supplier_id, invoice_no_norm) where status <> 'void';

create table supplier_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references supplier_invoices(id),
  po_line_id uuid not null references purchase_order_lines(id),
  qty numeric(14,3) not null check (qty > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0)
);

create table supplier_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references supplier_invoices(id),
  supplier_id uuid not null references suppliers(id),
  amount numeric(16,2) not null check (amount > 0),
  method text not null check (method in ('cash','bank')),
  reference text not null,
  entry_id uuid not null references journal_entries(id),
  paid_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create trigger supplier_payments_immutable before update or delete on supplier_payments for each row execute function forbid_change();
