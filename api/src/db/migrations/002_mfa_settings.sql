create table mfa_factors (
  user_id uuid primary key references users(id),
  secret_enc text not null,
  enabled boolean not null default false,
  last_step bigint not null default 0,
  created_at timestamptz not null default now(),
  enabled_at timestamptz
);

create table mfa_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  code_hash text not null,
  used_at timestamptz,
  unique (user_id, code_hash)
);

create table settings (
  company_id uuid not null references companies(id),
  key text not null,
  value jsonb not null,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, key)
);
