-- Problem management: the cause behind one or more incidents. A known error has a written workaround; a resolved problem has its root cause.
create sequence it_problem_no_seq;
create table it_problems (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  problem_no text not null unique,
  title text not null,
  description text not null,
  priority text not null check (priority in ('critical','high','medium','low')),
  status text not null default 'open' check (status in ('open','known_error','resolved','closed')),
  owner_id uuid references users(id),
  workaround text,
  root_cause text,
  change_id uuid references it_changes(id),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  closed_at timestamptz,
  constraint known_error_has_workaround check (status <> 'known_error' or length(trim(coalesce(workaround,''))) >= 10),
  constraint resolved_has_root_cause check (status not in ('resolved','closed') or length(trim(coalesce(root_cause,''))) >= 10)
);
create index ix_it_problems_company on it_problems(company_id, status);
create index ix_it_problems_owner_id on it_problems(owner_id);
create index ix_it_problems_change_id on it_problems(change_id);
create index ix_it_problems_created_by on it_problems(created_by);
-- An incident belongs to at most one problem.
create table it_problem_incidents (
  problem_id uuid not null references it_problems(id),
  ticket_id uuid not null unique references it_tickets(id),
  linked_by uuid not null references users(id),
  linked_at timestamptz not null default now(),
  primary key (problem_id, ticket_id)
);
create index ix_it_problem_incidents_linked_by on it_problem_incidents(linked_by);
create table it_problem_events (
  id bigserial primary key,
  problem_id uuid not null references it_problems(id),
  actor_id uuid not null references users(id),
  kind text not null check (kind in ('created','status','linked','workaround','root_cause','owner','note')),
  body text,
  created_at timestamptz not null default now()
);
create index ix_it_problem_events_problem on it_problem_events(problem_id);
create index ix_it_problem_events_actor_id on it_problem_events(actor_id);
create trigger it_problem_events_immutable before update or delete on it_problem_events for each row execute function forbid_change();
