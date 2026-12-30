-- Push notifications to phones (Web Push). A person can have several devices; a device that the push service says is gone is removed.
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  failures int not null default 0
);
create index push_subscriptions_user on push_subscriptions(user_id);
-- Which notifications were already pushed (or skipped): each is pushed at most once.
alter table notifications add column pushed_at timestamptz;
create index notifications_unpushed on notifications(created_at) where pushed_at is null;
