-- A coupon used on an order that is then cancelled or refused is given back (gap 22).
-- Redemptions stay as they were (they are permanent); a release row says the use no longer counts.
create table promotion_redemption_releases (
  redemption_id uuid primary key references promotion_redemptions(id),
  order_status text not null,
  released_at timestamptz not null default now()
);
create trigger promotion_redemption_releases_immutable before update or delete on promotion_redemption_releases for each row execute function forbid_change();
