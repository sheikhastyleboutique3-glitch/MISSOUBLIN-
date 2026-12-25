-- Phase 7b-2: policies with acknowledgment, risk register, internal audit.

create sequence policy_no_seq; create sequence risk_no_seq; create sequence ia_no_seq;

create table policies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  policy_no text not null unique,
  title text not null,
  category text not null check (category in ('conduct','security','finance','hr','operations','safety','privacy','other')),
  owner_id uuid not null references users(id),
  mandatory boolean not null default true,
  current_version int,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (company_id, title)
);
create table policy_versions (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references policies(id),
  version_no int not null,
  summary text not null,
  body text not null,
  status text not null default 'draft' check (status in ('draft','pending_approval','published','superseded','rejected')),
  approval_id uuid references approval_requests(id),
  published_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (policy_id, version_no)
);
-- the wording of a version never changes once it leaves draft
create function policy_version_frozen() returns trigger as $$
begin
  if old.status <> 'draft' and (new.body <> old.body or new.summary <> old.summary or new.version_no <> old.version_no) then
    raise exception 'policy version wording is frozen once submitted' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' and old.status <> 'draft' then raise exception 'policy versions cannot be deleted' using errcode = 'P0001'; end if;
  return coalesce(new, old);
end $$ language plpgsql;
create trigger policy_version_frozen before update or delete on policy_versions for each row execute function policy_version_frozen();
create unique index one_open_policy_draft on policy_versions(policy_id) where status in ('draft','pending_approval');

create table policy_acknowledgments (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references policies(id),
  version_no int not null,
  user_id uuid not null references users(id),
  acknowledged_at timestamptz not null default now(),
  unique (policy_id, version_no, user_id)
);
create trigger policy_ack_immutable before update or delete on policy_acknowledgments for each row execute function forbid_change();

create table risks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  risk_no text not null unique,
  title text not null,
  description text,
  category text not null check (category in ('operational','financial','legal','security','reputation','safety','strategic','other')),
  owner_id uuid not null references users(id),
  likelihood int not null check (likelihood between 1 and 5),
  impact int not null check (impact between 1 and 5),
  score int generated always as (likelihood * impact) stored,
  status text not null default 'open' check (status in ('open','accepted','closed')),
  acceptance_approval_id uuid references approval_requests(id),
  accepted_by uuid references users(id),
  accepted_at timestamptz,
  closed_reason text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create table risk_reviews (
  id uuid primary key default gen_random_uuid(),
  risk_id uuid not null references risks(id),
  likelihood int not null check (likelihood between 1 and 5),
  impact int not null check (impact between 1 and 5),
  note text not null,
  reviewed_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create trigger risk_reviews_immutable before update or delete on risk_reviews for each row execute function forbid_change();
create table risk_treatments (
  id uuid primary key default gen_random_uuid(),
  risk_id uuid not null references risks(id),
  action text not null,
  owner_id uuid not null references users(id),
  due_on date not null,
  status text not null default 'open' check (status in ('open','done')),
  completed_at timestamptz,
  completion_note text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);

create table ia_engagements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  ref_no text not null unique,
  title text not null,
  scope text not null,
  lead_id uuid not null references users(id),
  planned_start date not null,
  planned_end date not null,
  status text not null default 'planned' check (status in ('planned','fieldwork','reporting','closed')),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  check (planned_end >= planned_start)
);
create table ia_findings (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references ia_engagements(id),
  finding_no int not null,
  title text not null,
  description text not null,
  severity text not null check (severity in ('low','medium','high','critical')),
  auditee_id uuid not null references users(id),
  status text not null default 'open' check (status in ('open','closed','accepted')),
  management_response text,
  acceptance_approval_id uuid references approval_requests(id),
  raised_by uuid not null references users(id),
  closed_by uuid references users(id),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (engagement_id, finding_no)
);
-- what was found and how serious it is cannot be rewritten afterwards
create function ia_finding_frozen() returns trigger as $$
begin
  if tg_op = 'DELETE' then raise exception 'findings cannot be deleted' using errcode = 'P0001'; end if;
  if new.title <> old.title or new.description <> old.description or new.severity <> old.severity or new.raised_by <> old.raised_by or new.engagement_id <> old.engagement_id then
    raise exception 'finding wording and severity are frozen' using errcode = 'P0001';
  end if;
  return new;
end $$ language plpgsql;
create trigger ia_finding_frozen before update or delete on ia_findings for each row execute function ia_finding_frozen();
create table ia_actions (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid not null references ia_findings(id),
  action text not null,
  owner_id uuid not null references users(id),
  due_on date not null,
  status text not null default 'open' check (status in ('open','done','verified','reopened')),
  done_at timestamptz,
  done_note text,
  verified_by uuid references users(id),
  verified_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
