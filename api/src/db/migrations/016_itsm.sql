-- Phase 7c: IT service management. Tickets (incidents and requests), service targets as data, and change control.

create sequence it_ticket_no_seq; create sequence it_change_no_seq;

-- Targets are entered by management. Nothing is preloaded: a priority with no row has no deadline, and reports say so.
create table it_sla_policies (
  company_id uuid not null references companies(id),
  priority text not null check (priority in ('critical','high','medium','low')),
  response_minutes int not null check (response_minutes > 0),
  resolve_minutes int not null check (resolve_minutes >= response_minutes),
  updated_by uuid not null references users(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, priority)
);

create table it_changes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  change_no text not null unique,
  title text not null,
  description text not null,
  kind text not null check (kind in ('standard','normal','emergency')),
  risk_level text not null check (risk_level in ('low','medium','high')),
  plan text not null,
  rollback_plan text not null check (length(trim(rollback_plan)) > 0),
  window_start timestamptz not null,
  window_end timestamptz not null,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','rejected','implementing','completed','failed','cancelled')),
  approval_id uuid references approval_requests(id),
  requested_by uuid not null references users(id),
  implemented_by uuid references users(id),
  started_at timestamptz,
  finished_at timestamptz,
  outcome_note text,
  review_note text,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (window_end > window_start)
);

create table it_tickets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  ticket_no text not null unique,
  kind text not null check (kind in ('incident','request')),
  title text not null,
  description text not null,
  category text not null check (category in ('access','hardware','software','network','security','other')),
  priority text not null check (priority in ('critical','high','medium','low')),
  status text not null default 'new' check (status in ('new','assigned','in_progress','pending_requester','resolved','closed','cancelled')),
  requester_id uuid not null references users(id),
  assignee_id uuid references users(id),
  asset_id uuid references fixed_assets(id),
  change_id uuid references it_changes(id),
  response_due timestamptz,
  resolve_due timestamptz,
  first_response_at timestamptz,
  pending_since timestamptz,
  paused_minutes int not null default 0,
  resolved_at timestamptz,
  resolution text,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index it_tickets_open on it_tickets(company_id, status) where status not in ('closed','cancelled');

create table it_ticket_events (
  id bigserial primary key,
  ticket_id uuid not null references it_tickets(id),
  actor_id uuid not null references users(id),
  kind text not null check (kind in ('created','comment','internal_note','status','assigned','priority','linked')),
  body text,
  from_value text,
  to_value text,
  created_at timestamptz not null default now()
);
create trigger it_ticket_events_immutable before update or delete on it_ticket_events for each row execute function forbid_change();
