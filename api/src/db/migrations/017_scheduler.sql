-- Phase 8a: scheduled jobs and their run history.

create table scheduled_jobs (
  company_id uuid not null references companies(id),
  key text not null,
  title text not null,
  enabled boolean not null default false,
  schedule_kind text not null check (schedule_kind in ('interval','daily')),
  interval_minutes int check (interval_minutes is null or interval_minutes >= 5),
  daily_at text check (daily_at is null or daily_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  next_run_at timestamptz,
  locked_until timestamptz,
  last_run_at timestamptz,
  last_status text check (last_status in ('ok','error')),
  consecutive_failures int not null default 0,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, key),
  constraint schedule_fields check ((schedule_kind = 'interval' and interval_minutes is not null) or (schedule_kind = 'daily' and daily_at is not null))
);

create table job_runs (
  id bigserial primary key,
  company_id uuid not null references companies(id),
  job_key text not null,
  trigger text not null check (trigger in ('schedule','manual')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  status text not null check (status in ('ok','error')),
  result jsonb,
  error text,
  run_by uuid references users(id)
);
create index job_runs_lookup on job_runs(company_id, job_key, started_at desc);
create trigger job_runs_immutable before update or delete on job_runs for each row execute function forbid_change();
