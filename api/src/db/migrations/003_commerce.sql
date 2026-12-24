-- Phase 2: customers, merchants, catalog, cart, orders, payments (cash on delivery only).

alter table users alter column email drop not null;
alter table users drop constraint users_email_lower;
alter table users add constraint users_email_lower check (email is null or email = lower(email));
alter table users add column user_type text not null default 'staff' check (user_type in ('staff','customer','merchant','driver'));
alter table users add column phone text unique;
alter table users add column phone_verified_at timestamptz;
alter table users add constraint users_has_identifier check (email is not null or phone is not null);

create table phone_otps (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index phone_otps_phone on phone_otps(phone, created_at desc);

create table customer_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  label text not null,
  wilaya text not null,
  commune text not null,
  street text not null,
  details text,
  lat numeric(9,6),
  lng numeric(9,6),
  is_default boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index customer_addresses_user on customer_addresses(user_id) where deleted_at is null;

create table categories (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code text not null,
  names jsonb not null,
  sort int not null default 0,
  active boolean not null default true,
  unique (company_id, code)
);

create table merchants (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null,
  category_id uuid references categories(id),
  phone text,
  registration_no text,
  commission_rate numeric(5,2) check (commission_rate is null or (commission_rate >= 0 and commission_rate <= 100)),
  status text not null default 'pending' check (status in ('pending','approved','suspended','rejected')),
  status_reason text,
  decided_by uuid references users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table merchant_users (
  merchant_id uuid not null references merchants(id),
  user_id uuid not null references users(id),
  role text not null check (role in ('owner','manager','staff')),
  primary key (merchant_id, user_id)
);

create table merchant_branches (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references merchants(id),
  name text not null,
  wilaya text not null,
  commune text not null,
  street text not null,
  lat numeric(9,6),
  lng numeric(9,6),
  hours jsonb,
  accepting_orders boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table products (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references merchants(id),
  name text not null,
  description text,
  base_price numeric(12,2) not null check (base_price >= 0),
  track_stock boolean not null default false,
  stock_qty int check (stock_qty is null or stock_qty >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint stock_required check (not track_stock or stock_qty is not null)
);
create index products_merchant on products(merchant_id) where active;

create table product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  name text not null,
  price numeric(12,2) not null check (price >= 0),
  stock_qty int check (stock_qty is null or stock_qty >= 0),
  active boolean not null default true
);

create table carts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references users(id),
  merchant_id uuid references merchants(id),
  updated_at timestamptz not null default now()
);

create table cart_items (
  id uuid primary key default gen_random_uuid(),
  cart_id uuid not null references carts(id) on delete cascade,
  product_id uuid not null references products(id),
  variant_id uuid references product_variants(id),
  qty int not null check (qty between 1 and 99)
);
create unique index cart_items_unique on cart_items(cart_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'));

-- Order status graph is data, not code: who may move an order from one status to another.
create table order_transitions (
  company_id uuid not null references companies(id),
  from_status text not null,
  to_status text not null,
  actor_kind text not null check (actor_kind in ('customer','merchant','staff','driver','system')),
  requires_reason boolean not null default false,
  primary key (company_id, from_status, to_status, actor_kind)
);

create sequence order_no_seq;

create table orders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  order_no text not null unique,
  customer_id uuid not null references users(id),
  merchant_id uuid not null references merchants(id),
  merchant_branch_id uuid not null references merchant_branches(id),
  type text not null check (type in ('food','retail','scheduled','b2b','service')),
  status text not null default 'pending',
  scheduled_for timestamptz,
  subtotal numeric(14,2) not null,
  discount_total numeric(14,2) not null default 0,
  delivery_fee numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  total numeric(14,2) not null,
  currency text not null default 'DZD',
  delivery_address jsonb not null,
  notes text,
  payment_method text not null check (payment_method in ('cod')),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (customer_id, idempotency_key),
  constraint order_total_consistent check (total = subtotal - discount_total + delivery_fee + tax_total),
  constraint order_amounts_nonneg check (subtotal >= 0 and discount_total >= 0 and delivery_fee >= 0 and tax_total >= 0 and total >= 0)
);
create index orders_customer on orders(customer_id, created_at desc);
create index orders_merchant on orders(merchant_id, status, created_at desc);

create table order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id),
  product_id uuid not null references products(id),
  variant_id uuid references product_variants(id),
  name text not null,
  unit_price numeric(12,2) not null check (unit_price >= 0),
  qty int not null check (qty > 0),
  line_total numeric(14,2) not null,
  stock_deducted text check (stock_deducted in ('product','variant')),
  constraint line_total_consistent check (line_total = unit_price * qty)
);

create table order_events (
  id bigserial primary key,
  order_id uuid not null references orders(id),
  from_status text,
  to_status text not null,
  actor_id uuid,
  actor_kind text not null,
  reason text,
  created_at timestamptz not null default now()
);
create index order_events_order on order_events(order_id, id);
create trigger order_events_immutable before update or delete on order_events
  for each row execute function forbid_change();

create table payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id),
  provider text not null check (provider in ('cod')),
  amount numeric(14,2) not null check (amount >= 0),
  currency text not null default 'DZD',
  status text not null default 'pending' check (status in ('pending','collected','void','refunded')),
  reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index payments_one_per_order on payments(order_id) where provider = 'cod';

create table payment_events (
  id bigserial primary key,
  payment_id uuid not null references payments(id),
  from_status text,
  to_status text not null,
  actor_id uuid,
  created_at timestamptz not null default now()
);
create trigger payment_events_immutable before update or delete on payment_events
  for each row execute function forbid_change();
