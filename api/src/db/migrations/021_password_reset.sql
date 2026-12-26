-- Password reset. Phone codes now say what they are for, so a sign-up code can never reset a password and the reverse.
alter table phone_otps add column purpose text not null default 'verify' check (purpose in ('verify','reset'));
create index phone_otps_phone_purpose on phone_otps(phone, purpose, created_at desc);

-- Single-use reset links issued by an administrator for staff (who sign in by e-mail and two-step code, not by SMS).
-- Only a hash of the token is stored; the administrator never learns the new password.
create table password_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index password_reset_tokens_user on password_reset_tokens(user_id);
