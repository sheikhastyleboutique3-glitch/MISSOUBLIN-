-- Phase 6a: double-entry accounting, treasury, bank reconciliation, finance outbox.
-- The system ships with NO chart of accounts: the accountant creates it and maps business events to accounts.

create table accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code text not null,
  name text not null,
  type text not null check (type in ('asset','liability','equity','revenue','expense')),
  parent_id uuid references accounts(id),
  allow_posting boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, code)
);

create table accounting_periods (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  start_date date not null,
  end_date date not null,
  status text not null default 'open' check (status in ('open','closed')),
  closed_by uuid references users(id),
  closed_at timestamptz,
  unique (company_id, start_date),
  constraint period_range check (end_date >= start_date)
);

create sequence journal_no_seq;

create table journal_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  entry_no text unique,
  entry_date date not null,
  period_id uuid references accounting_periods(id),
  status text not null default 'draft' check (status in ('draft','posted')),
  source_type text not null,
  source_id text,
  memo text not null,
  created_by uuid references users(id),
  posted_by uuid references users(id),
  posted_at timestamptz,
  reverses_entry_id uuid references journal_entries(id),
  reversed_by_entry_id uuid references journal_entries(id),
  created_at timestamptz not null default now()
);
create unique index one_reversal_per_entry on journal_entries(reverses_entry_id) where reverses_entry_id is not null;
create index journal_entries_date on journal_entries(company_id, entry_date) where status = 'posted';
create unique index one_entry_per_source on journal_entries(company_id, source_type, source_id) where source_id is not null and reverses_entry_id is null and status = 'posted' and source_type in ('order_completed','payroll_paid','cod_handover','refund_payout','merchant_settlement','driver_settlement','goods_receipt','supplier_invoice','supplier_payment');

create table journal_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references journal_entries(id),
  line_no int not null,
  account_id uuid not null references accounts(id),
  debit numeric(16,2) not null default 0,
  credit numeric(16,2) not null default 0,
  memo text,
  party_type text check (party_type in ('merchant','driver','supplier','employee','customer')),
  party_id uuid,
  unique (entry_id, line_no),
  constraint one_side check (debit >= 0 and credit >= 0 and (debit = 0 or credit = 0) and debit + credit > 0)
);
create index journal_lines_account on journal_lines(account_id);
create index journal_lines_party on journal_lines(party_type, party_id) where party_id is not null;

-- Posting rules enforced in the database: balanced, at least two lines, an open period, postable accounts only.
create function journal_entry_guard() returns trigger as $$
declare d numeric; c numeric; n int; pst text; pstart date; pend date; bad int;
begin
  if tg_op = 'DELETE' then
    if old.status = 'posted' then raise exception 'posted journal entries are never deleted' using errcode = 'P0001'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.status = 'posted' then
    -- the only change allowed on a posted entry: linking the reversal that cancels it
    if new.status = 'posted' and old.reversed_by_entry_id is null and new.reversed_by_entry_id is not null
       and (to_jsonb(new) - 'reversed_by_entry_id') = (to_jsonb(old) - 'reversed_by_entry_id') then return new; end if;
    raise exception 'posted journal entries cannot be changed, reverse them instead' using errcode = 'P0001';
  end if;
  if new.status = 'posted' then
    select coalesce(sum(debit),0), coalesce(sum(credit),0), count(*) into d, c, n from journal_lines where entry_id = new.id;
    if n < 2 then raise exception 'a journal entry needs at least two lines' using errcode = 'P0001'; end if;
    if d <> c then raise exception 'journal entry is not balanced: debit % credit %', d, c using errcode = 'P0001'; end if;
    select count(*) into bad from journal_lines l join accounts a on a.id = l.account_id where l.entry_id = new.id and (not a.allow_posting or not a.active);
    if bad > 0 then raise exception 'entry uses an account that cannot be posted to' using errcode = 'P0001'; end if;
    select status, start_date, end_date into pst, pstart, pend from accounting_periods where id = new.period_id;
    if new.period_id is null or pst is distinct from 'open' then raise exception 'accounting period is not open' using errcode = 'P0001'; end if;
    if new.entry_date < pstart or new.entry_date > pend then raise exception 'entry date is outside its accounting period' using errcode = 'P0001'; end if;
  end if;
  return new;
end $$ language plpgsql;
create trigger journal_entries_guard before update or delete on journal_entries for each row execute function journal_entry_guard();

create function journal_lines_guard() returns trigger as $$
declare st text;
begin
  select status into st from journal_entries where id = coalesce(new.entry_id, old.entry_id);
  if st is distinct from 'draft' then raise exception 'lines of a posted journal entry cannot be changed' using errcode = 'P0001'; end if;
  return coalesce(new, old);
end $$ language plpgsql;
create trigger journal_lines_guard before insert or update or delete on journal_lines for each row execute function journal_lines_guard();

create table posting_mappings (
  company_id uuid not null references companies(id),
  key text not null,
  account_id uuid not null references accounts(id),
  primary key (company_id, key)
);

-- Business modules write events here in the same transaction as the business fact. The accountant posts them later.
-- Nothing is lost: an event that cannot be posted stays visible as "blocked" with the reason.
create table finance_outbox (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  type text not null,
  ref_id text not null,
  payload jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending','posted','blocked')),
  entry_id uuid references journal_entries(id),
  blocked_reason text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (type, ref_id)
);

create table cash_registers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  branch_id uuid references branches(id),
  name text not null,
  account_id uuid not null references accounts(id),
  active boolean not null default true,
  unique (company_id, name)
);

create table cash_sessions (
  id uuid primary key default gen_random_uuid(),
  register_id uuid not null references cash_registers(id),
  opened_by uuid not null references users(id),
  opened_at timestamptz not null default now(),
  opening_float numeric(14,2) not null check (opening_float >= 0),
  closed_by uuid references users(id),
  closed_at timestamptz,
  counted_amount numeric(14,2),
  expected_amount numeric(14,2),
  difference numeric(14,2),
  status text not null default 'open' check (status in ('open','closed','pending_review','reviewed')),
  review_note text,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  difference_entry_id uuid references journal_entries(id)
);
create unique index one_open_session_per_register on cash_sessions(register_id) where status = 'open';

create table cash_movements (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references cash_sessions(id),
  kind text not null check (kind in ('receipt','payment','handover_in')),
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  counter_account_id uuid references accounts(id),
  entry_id uuid references journal_entries(id),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);

create table bank_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null,
  account_number_enc text,
  account_id uuid not null references accounts(id),
  active boolean not null default true,
  unique (company_id, name)
);

create table bank_transactions (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references bank_accounts(id),
  tx_date date not null,
  amount numeric(16,2) not null check (amount <> 0),
  description text not null,
  reference text,
  status text not null default 'unmatched' check (status in ('unmatched','matched')),
  matched_line_id uuid unique references journal_lines(id),
  matched_by uuid references users(id),
  matched_at timestamptz,
  created_at timestamptz not null default now(),
  unique (bank_account_id, tx_date, amount, reference)
);

-- COD handover: cash a driver hands in. Links the driver's collections to the register that received it.
create table cod_handovers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  driver_id uuid not null references drivers(user_id),
  register_id uuid not null references cash_registers(id),
  expected_amount numeric(14,2) not null,
  received_amount numeric(14,2) not null check (received_amount >= 0),
  difference numeric(14,2) not null,
  entry_id uuid references journal_entries(id),
  received_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
alter table cod_collections add column handover_id uuid references cod_handovers(id);

create table refund_payouts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  refund_request_id uuid not null unique references refund_requests(id),
  amount numeric(14,2) not null check (amount > 0),
  borne_by text not null check (borne_by in ('company','merchant')),
  method text not null check (method in ('cash','bank')),
  source_account_id uuid not null references accounts(id),
  reference text,
  entry_id uuid references journal_entries(id),
  paid_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
alter table payroll_runs add constraint payroll_runs_journal_fk foreign key (journal_entry_id) references journal_entries(id);
