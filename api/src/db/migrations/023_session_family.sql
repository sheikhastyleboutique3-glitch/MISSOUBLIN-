-- Access tokens are tied to a sign-in ("family"): every refresh of that sign-in keeps the same family.
-- Signing out, a detected token reuse, a password change or a reset revokes the family's sessions,
-- and from then on its access tokens are refused at once instead of staying valid up to 15 minutes.
alter table sessions add column family_id uuid;
update sessions set family_id = id where family_id is null;
alter table sessions alter column family_id set not null;
create index sessions_family_active on sessions(family_id) where revoked_at is null;
