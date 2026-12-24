-- Phase 4b: live chat, support assistant log, knowledge base, call log and callbacks.

create table kb_articles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  language text not null check (language in ('dz','ar','fr','en')),
  title text not null,
  body text not null,
  keywords text not null default '',
  active boolean not null default true,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);
create index kb_articles_lang on kb_articles(company_id, language) where active;

create table conversations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  requester_id uuid not null references users(id),
  requester_type text not null check (requester_type in ('customer','merchant','driver')),
  queue text not null default 'support' check (queue in ('support','dispatch')),
  status text not null default 'bot' check (status in ('bot','waiting_agent','with_agent','closed')),
  assignee_id uuid references users(id),
  priority text not null default 'normal' check (priority in ('normal','high','urgent')),
  language text not null check (language in ('dz','ar','fr','en')),
  ticket_id uuid references tickets(id),
  context jsonb not null default '{}',
  outcome text,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create unique index one_active_conversation on conversations(requester_id) where status <> 'closed';
create index conversations_queue on conversations(company_id, queue, status, last_message_at);

create table chat_messages (
  id bigserial primary key,
  conversation_id uuid not null references conversations(id),
  sender_type text not null check (sender_type in ('requester','bot','agent','system')),
  sender_id uuid references users(id),
  body text not null check (length(trim(body)) > 0),
  internal boolean not null default false,
  created_at timestamptz not null default now(),
  constraint internal_only_agent check (not internal or sender_type = 'agent')
);
create index chat_messages_conv on chat_messages(conversation_id, id);
create trigger chat_messages_immutable before update or delete on chat_messages
  for each row execute function forbid_change();

-- Read receipts: the highest message id each side has seen.
create table chat_reads (
  conversation_id uuid not null references conversations(id),
  reader text not null check (reader in ('requester','staff')),
  last_read_id bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (conversation_id, reader)
);

create table chat_satisfaction (
  conversation_id uuid primary key references conversations(id),
  rating int not null check (rating between 1 and 5),
  comment text,
  created_at timestamptz not null default now()
);

-- Every assistant turn is recorded (inputs have phone numbers and emails masked). Append-only.
create table ai_interactions (
  id bigserial primary key,
  company_id uuid not null references companies(id),
  user_id uuid references users(id),
  conversation_id uuid references conversations(id),
  adapter text not null,
  intent text,
  input_redacted text not null,
  output text not null,
  tools jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create trigger ai_interactions_immutable before update or delete on ai_interactions
  for each row execute function forbid_change();

-- Call log. Calls are NOT recorded by this system; only the metadata an agent enters.
create table call_logs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  direction text not null check (direction in ('inbound','outbound')),
  phone text not null,
  customer_id uuid references users(id),
  agent_id uuid not null references users(id),
  outcome text not null check (outcome in ('answered','no_answer','busy','voicemail','callback_requested','resolved','escalated')),
  duration_sec int check (duration_sec is null or duration_sec >= 0),
  ticket_id uuid references tickets(id),
  notes text,
  started_at timestamptz not null default now()
);

create table callbacks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  phone text not null,
  customer_id uuid references users(id),
  due_at timestamptz not null,
  assigned_to uuid references users(id),
  status text not null default 'open' check (status in ('open','done','cancelled')),
  notes text,
  created_by uuid not null references users(id),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index callbacks_open on callbacks(company_id, due_at) where status = 'open';
