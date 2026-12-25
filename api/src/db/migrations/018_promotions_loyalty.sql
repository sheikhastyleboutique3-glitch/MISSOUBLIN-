-- Phase 8b: coupons (platform-funded discounts) and loyalty points that turn into single-use vouchers.

create table promotions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code text not null,
  title text not null,
  kind text not null check (kind in ('percent','fixed')),
  value numeric(12,2) not null check (value > 0),
  max_discount numeric(12,2) check (max_discount is null or max_discount > 0),
  min_subtotal numeric(12,2) not null default 0 check (min_subtotal >= 0),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  max_uses int check (max_uses is null or max_uses > 0),
  used_count int not null default 0 check (used_count >= 0),
  per_customer_limit int not null default 1 check (per_customer_limit > 0),
  merchant_id uuid references merchants(id),
  customer_id uuid references users(id),
  -- The company bears the discount. Merchant-funded discounts change what a merchant is paid and need a decision nobody has made, so they cannot be created.
  funded_by text not null default 'platform' check (funded_by = 'platform'),
  origin text not null default 'campaign' check (origin in ('campaign','loyalty_voucher')),
  status text not null default 'draft' check (status in ('draft','pending_approval','active','paused','rejected')),
  approval_id uuid references approval_requests(id),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  constraint percent_max check (kind <> 'percent' or value <= 100),
  constraint promo_window check (ends_at > starts_at),
  constraint promo_uses check (max_uses is null or used_count <= max_uses),
  unique (company_id, code)
);

create table promotion_redemptions (
  id uuid primary key default gen_random_uuid(),
  promotion_id uuid not null references promotions(id),
  order_id uuid not null unique references orders(id),
  customer_id uuid not null references users(id),
  discount numeric(14,2) not null check (discount > 0),
  created_at timestamptz not null default now()
);
create trigger promotion_redemptions_immutable before update or delete on promotion_redemptions for each row execute function forbid_change();

-- Points ledger. A balance is the sum of its rows; one order can earn points once.
create table loyalty_ledger (
  id bigserial primary key,
  company_id uuid not null references companies(id),
  customer_id uuid not null references users(id),
  kind text not null check (kind in ('earn','redeem','adjust')),
  points int not null check (points <> 0),
  order_id uuid unique references orders(id),
  promotion_id uuid references promotions(id),
  note text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  constraint earn_positive check (kind <> 'earn' or points > 0),
  constraint redeem_negative check (kind <> 'redeem' or points < 0)
);
create trigger loyalty_ledger_immutable before update or delete on loyalty_ledger for each row execute function forbid_change();
create index loyalty_ledger_customer on loyalty_ledger(customer_id);
