-- Clause library: approved standard wording that can be put into contracts. A version is frozen once approved, and a contract keeps
-- its own copy of the text, so changing the library later never changes a contract that was already drafted or signed.
create table contract_clauses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code text not null check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  title text not null,
  category text not null check (category in ('payment','liability','confidentiality','termination','data_protection','dispute','delivery','other')),
  language text not null check (language in ('dz','ar','fr','en')),
  active boolean not null default true,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (company_id, code, language)
);
create index ix_contract_clauses_created_by on contract_clauses(created_by);
create table contract_clause_versions (
  id uuid primary key default gen_random_uuid(),
  clause_id uuid not null references contract_clauses(id),
  version_no int not null,
  body text not null,
  status text not null default 'draft' check (status in ('draft','approved','superseded')),
  created_by uuid not null references users(id),
  approved_by uuid references users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (clause_id, version_no),
  constraint approver_not_author check (approved_by is null or approved_by <> created_by)
);
create index ix_contract_clause_versions_created_by on contract_clause_versions(created_by);
create index ix_contract_clause_versions_approved_by on contract_clause_versions(approved_by);
create unique index one_draft_per_clause on contract_clause_versions(clause_id) where status = 'draft';
-- Once approved, the wording never changes (only the status may move to superseded).
create function clause_version_frozen() returns trigger as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'approved clause versions are frozen' using errcode = 'P0001'; end if;
    return old;
  end if;
  if old.status <> 'draft' and (new.body <> old.body or new.version_no <> old.version_no or new.clause_id <> old.clause_id) then
    raise exception 'approved clause versions are frozen' using errcode = 'P0001';
  end if;
  return new;
end $$ language plpgsql;
create trigger contract_clause_versions_frozen before update or delete on contract_clause_versions for each row execute function clause_version_frozen();
create table legal_contract_clauses (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references legal_contracts(id),
  clause_id uuid not null references contract_clauses(id),
  version_no int not null,
  position int not null check (position > 0),
  body text not null,
  added_by uuid not null references users(id),
  added_at timestamptz not null default now(),
  unique (contract_id, clause_id),
  unique (contract_id, position)
);
create index ix_legal_contract_clauses_clause_id on legal_contract_clauses(clause_id);
create index ix_legal_contract_clauses_added_by on legal_contract_clauses(added_by);
