-- Phase 4a: CRM, support tickets, refund decisions, in-app notifications.

create table customer_profiles (
  user_id uuid primary key references users(id),
  marketing_consent boolean not null default false,
  consent_updated_at timestamptz
);

create table crm_notes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  customer_id uuid not null references users(id),
  author_id uuid not null references users(id),
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now()
);
create index crm_notes_customer on crm_notes(customer_id, created_at desc);

create table crm_followups (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  customer_id uuid not null references users(id),
  assigned_to uuid not null references users(id),
  due_at timestamptz not null,
  note text not null,
  status text not null default 'open' check (status in ('open','done','cancelled')),
  created_by uuid not null references users(id),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index crm_followups_open on crm_followups(assigned_to, due_at) where status = 'open';

create sequence ticket_no_seq;

create table tickets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  ticket_no text not null unique,
  requester_id uuid not null references users(id),
  requester_type text not null check (requester_type in ('customer','merchant','driver')),
  order_id uuid references orders(id),
  category text not null check (category in ('order_problem','delivery_delay','missing_parcel','damaged_goods','payment','refund','merchant_complaint','driver_complaint','account_problem','technical_issue','other')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status text not null default 'new' check (status in ('new','assigned','in_progress','waiting_customer','escalated','resolved','closed')),
  assignee_id uuid references users(id),
  subject text not null,
  description text not null,
  channel text not null default 'app' check (channel in ('app','phone','chat','staff')),
  created_by uuid not null references users(id),
  resolution text,
  first_response_at timestamptz,
  resolved_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tickets_status on tickets(company_id, status, created_at);
create index tickets_requester on tickets(requester_id, created_at desc);
create index tickets_assignee on tickets(assignee_id) where status not in ('closed');

create table ticket_comments (
  id bigserial primary key,
  ticket_id uuid not null references tickets(id),
  author_id uuid not null references users(id),
  author_kind text not null check (author_kind in ('requester','staff')),
  internal boolean not null default false,
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now(),
  constraint internal_only_staff check (not internal or author_kind = 'staff')
);
create index ticket_comments_ticket on ticket_comments(ticket_id, id);
create trigger ticket_comments_immutable before update or delete on ticket_comments
  for each row execute function forbid_change();

create table ticket_events (
  id bigserial primary key,
  ticket_id uuid not null references tickets(id),
  kind text not null,
  from_status text,
  to_status text,
  actor_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index ticket_events_ticket on ticket_events(ticket_id, id);
create trigger ticket_events_immutable before update or delete on ticket_events
  for each row execute function forbid_change();

create table ticket_satisfaction (
  ticket_id uuid primary key references tickets(id),
  requester_id uuid not null references users(id),
  rating int not null check (rating between 1 and 5),
  comment text,
  created_at timestamptz not null default now()
);

-- A refund decision only. No money moves here: payout belongs to the finance module.
create table refund_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  ticket_id uuid not null references tickets(id),
  order_id uuid not null references orders(id),
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','failed')),
  approval_id uuid references approval_requests(id),
  requested_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index refund_requests_order on refund_requests(order_id);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  kind text not null,
  params jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user on notifications(user_id, created_at desc);
