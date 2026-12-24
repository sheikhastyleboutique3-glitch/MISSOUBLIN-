-- Phase 3b: warehouses, storage locations, items, lots (batch/expiry), stock movements, counts.

create table warehouses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  branch_id uuid references branches(id),   -- null = central warehouse (company-wide access only)
  code text not null,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, code)
);

create table storage_locations (
  id uuid primary key default gen_random_uuid(),
  warehouse_id uuid not null references warehouses(id),
  code text not null,
  unique (warehouse_id, code)
);

create table inventory_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  sku text not null,
  barcode text,
  name text not null,
  unit text not null default 'unit',
  track_batches boolean not null default false,
  track_expiry boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, sku)
);
create unique index inventory_items_barcode on inventory_items(company_id, barcode) where barcode is not null;

create table item_levels (
  warehouse_id uuid not null references warehouses(id),
  item_id uuid not null references inventory_items(id),
  min_qty numeric(14,3) not null default 0 check (min_qty >= 0),
  max_qty numeric(14,3) check (max_qty is null or max_qty >= min_qty),
  primary key (warehouse_id, item_id)
);

-- A lot is the balance record: same item, place, batch, expiry and cost. Stock can never go below zero.
create table stock_lots (
  id uuid primary key default gen_random_uuid(),
  warehouse_id uuid not null references warehouses(id),
  item_id uuid not null references inventory_items(id),
  location_id uuid references storage_locations(id),
  batch_no text,
  expires_on date,
  unit_cost numeric(14,4) not null check (unit_cost >= 0),
  qty numeric(14,3) not null check (qty >= 0),
  created_at timestamptz not null default now()
);
create unique index stock_lots_key on stock_lots(warehouse_id, item_id,
  coalesce(location_id, '00000000-0000-0000-0000-000000000000'), coalesce(batch_no, ''), coalesce(expires_on, date '9999-12-31'), unit_cost);
create index stock_lots_item on stock_lots(item_id, warehouse_id);

create table stock_movements (
  id bigserial primary key,
  company_id uuid not null references companies(id),
  item_id uuid not null references inventory_items(id),
  lot_id uuid references stock_lots(id),
  kind text not null check (kind in ('receipt','return','issue','transfer_out','transfer_in','damage','missing','correction','count_adjust')),
  from_warehouse_id uuid references warehouses(id),
  from_location_id uuid references storage_locations(id),
  to_warehouse_id uuid references warehouses(id),
  to_location_id uuid references storage_locations(id),
  qty numeric(14,3) not null check (qty > 0),
  unit_cost numeric(14,4) not null,
  reason text not null check (length(trim(reason)) >= 3),
  ref_type text,
  ref_id text,
  user_id uuid not null references users(id),
  created_at timestamptz not null default now(),
  constraint movement_has_place check (from_warehouse_id is not null or to_warehouse_id is not null)
);
create index stock_movements_item on stock_movements(item_id, id);
create trigger stock_movements_immutable before update or delete on stock_movements
  for each row execute function forbid_change();

create table stock_counts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  warehouse_id uuid not null references warehouses(id),
  status text not null default 'open' check (status in ('open','submitted','reconciled','rejected')),
  created_by uuid not null references users(id),
  approval_id uuid references approval_requests(id),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index one_open_count_per_warehouse on stock_counts(warehouse_id) where status in ('open','submitted');

create table stock_count_lines (
  count_id uuid not null references stock_counts(id),
  lot_id uuid not null references stock_lots(id),
  item_id uuid not null references inventory_items(id),
  expected_qty numeric(14,3) not null,
  counted_qty numeric(14,3) check (counted_qty is null or counted_qty >= 0),
  primary key (count_id, lot_id)
);
