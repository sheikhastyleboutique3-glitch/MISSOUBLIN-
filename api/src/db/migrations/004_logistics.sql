-- Phase 3a: drivers, dispatch, parcels and tracking, delivery lifecycle, COD collection, fleet, reviews.

create table delivery_zones (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null,
  wilayas jsonb not null default '[]',
  active boolean not null default true,
  unique (company_id, name)
);

create table drivers (
  user_id uuid primary key references users(id),
  company_id uuid not null references companies(id),
  vehicle_type text not null check (vehicle_type in ('bicycle','motorcycle','car','van')),
  zone_id uuid references delivery_zones(id),
  status text not null default 'pending' check (status in ('pending','approved','suspended','rejected')),
  status_reason text,
  decided_by uuid references users(id),
  decided_at timestamptz,
  availability text not null default 'offline' check (availability in ('offline','available')),
  max_active int not null default 3 check (max_active between 1 and 20),
  last_lat numeric(9,6),
  last_lng numeric(9,6),
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

alter table orders add column delivery_code text;

create table parcels (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references orders(id),
  tracking_no text not null unique,
  status text not null default 'created' check (status in ('created','assigned','picked_up','delivered','failed','cancelled')),
  created_at timestamptz not null default now()
);

create table tracking_events (
  id bigserial primary key,
  parcel_id uuid not null references parcels(id),
  status text not null,
  actor_id uuid,
  actor_kind text not null,
  lat numeric(9,6),
  lng numeric(9,6),
  note text,
  created_at timestamptz not null default now()
);
create index tracking_events_parcel on tracking_events(parcel_id, id);
create trigger tracking_events_immutable before update or delete on tracking_events
  for each row execute function forbid_change();

create table delivery_assignments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id),
  parcel_id uuid not null references parcels(id),
  driver_id uuid not null references drivers(user_id),
  status text not null default 'assigned' check (status in ('assigned','accepted','picked_up','delivered','failed','cancelled','declined')),
  mode text not null check (mode in ('auto','manual')),
  assigned_by uuid references users(id),
  override_reason text,
  decision_note jsonb,
  driver_fee numeric(12,2) not null default 0,
  code_attempts int not null default 0,
  failure_reason text,
  assigned_at timestamptz not null default now(),
  accepted_at timestamptz,
  picked_up_at timestamptz,
  completed_at timestamptz
);
create unique index one_active_assignment_per_order on delivery_assignments(order_id) where status in ('assigned','accepted','picked_up');
create index assignments_driver_active on delivery_assignments(driver_id) where status in ('assigned','accepted','picked_up');

create table cod_collections (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null unique references payments(id),
  order_id uuid not null references orders(id),
  driver_id uuid not null references drivers(user_id),
  amount numeric(14,2) not null check (amount >= 0),
  collected_at timestamptz not null default now(),
  settled_at timestamptz,
  settled_by uuid references users(id)
);

create table order_reviews (
  order_id uuid primary key references orders(id),
  customer_id uuid not null references users(id),
  merchant_id uuid not null references merchants(id),
  rating int not null check (rating between 1 and 5),
  comment text,
  created_at timestamptz not null default now()
);
create index order_reviews_merchant on order_reviews(merchant_id);

create table vehicles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  type text not null check (type in ('bicycle','motorcycle','car','van')),
  plate text not null,
  make_model text,
  status text not null default 'active' check (status in ('active','maintenance','retired')),
  mileage_km int not null default 0 check (mileage_km >= 0),
  created_at timestamptz not null default now(),
  unique (company_id, plate)
);

create table vehicle_documents (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references vehicles(id),
  kind text not null check (kind in ('registration','insurance','permit','inspection')),
  number text,
  expires_on date not null,
  created_at timestamptz not null default now()
);

create table vehicle_assignments (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references vehicles(id),
  driver_id uuid not null references drivers(user_id),
  from_date date not null default current_date,
  to_date date
);
create unique index one_open_assignment_per_vehicle on vehicle_assignments(vehicle_id) where to_date is null;
create unique index one_open_assignment_per_driver on vehicle_assignments(driver_id) where to_date is null;

create table maintenance_records (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references vehicles(id),
  kind text not null check (kind in ('maintenance','repair','fuel','accident','inspection')),
  cost numeric(12,2) not null check (cost >= 0),
  odometer_km int,
  performed_on date not null default current_date,
  notes text,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- New order transitions for failed deliveries (also seeded for companies created before this migration).
insert into order_transitions(company_id, from_status, to_status, actor_kind, requires_reason)
select c.id, t.f, t.t, t.k, t.r from companies c,
  (values ('delivery_failed','ready','staff',true), ('delivery_failed','cancelled','staff',true)) as t(f,t,k,r)
on conflict do nothing;
