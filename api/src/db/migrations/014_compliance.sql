-- Phase 7b-1: register of legal and regulatory obligations. The system tracks them; it never decides what the law requires.

create sequence compliance_no_seq;

create table compliance_obligations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  ref_no text not null unique,
  title text not null,
  authority text,
  category text not null check (category in ('tax','social_security','commercial_registry','labour','data_protection','transport','health_safety','consumer','ecommerce','other')),
  description text,
  frequency text not null check (frequency in ('once','monthly','quarterly','yearly','on_event','custom')),
  owner_id uuid references users(id),
  department_id uuid references departments(id),
  next_due_on date,
  -- the citation the company's legal reviewer confirms (law, article, official text). Empty until a person fills it.
  source_ref text,
  suggested_ref text,
  status text not null default 'draft' check (status in ('draft','active','retired')),
  verified boolean not null default false,
  verified_by uuid references users(id),
  verified_at timestamptz,
  verification_note text,
  retired_reason text,
  origin text not null default 'custom' check (origin in ('custom','example')),
  example_key text,
  last_alert_on date,
  created_by uuid not null references users(id),
  last_edited_by uuid references users(id),
  created_at timestamptz not null default now(),
  -- an obligation counts only once a person has verified it and cited the source
  constraint active_requires_verification check (status <> 'active' or (verified and source_ref is not null and length(trim(source_ref)) > 0 and verified_by is not null))
);
create unique index compliance_example_once on compliance_obligations(company_id, example_key) where example_key is not null;

create table compliance_evidence (
  id uuid primary key default gen_random_uuid(),
  obligation_id uuid not null references compliance_obligations(id),
  due_on date,
  filed_on date not null,
  reference text not null,
  note text,
  recorded_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create trigger compliance_evidence_immutable before update or delete on compliance_evidence for each row execute function forbid_change();
