-- Uploaded files (documents and images). The bytes live in the file store (a folder on the server by default), encrypted;
-- this table holds what each file is, who it belongs to and a checksum. Files are never edited; a wrong file is retired.
create table files (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  purpose text not null check (purpose in ('driver_document','merchant_document','product_image','contract_document','candidate_cv','employee_document')),
  entity_id uuid not null,
  label text not null,
  filename text not null,
  mime text not null check (mime in ('image/jpeg','image/png','image/webp','application/pdf')),
  size_bytes int not null check (size_bytes > 0),
  sha256 text not null,
  storage_key text not null unique,
  uploaded_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  retired_by uuid references users(id),
  retire_reason text
);
create index files_entity on files(company_id, purpose, entity_id);
create index files_uploaded_by on files(uploaded_by);
create index files_retired_by on files(retired_by);
-- Only retiring is allowed, once; nothing else about a file ever changes.
create trigger files_immutable before update on files for each row
  when (old.retired_at is not null
     or (new.company_id, new.purpose, new.entity_id, new.label, new.filename, new.mime, new.size_bytes, new.sha256, new.storage_key, new.uploaded_by, new.created_at)
        is distinct from (old.company_id, old.purpose, old.entity_id, old.label, old.filename, old.mime, old.size_bytes, old.sha256, old.storage_key, old.uploaded_by, old.created_at))
  execute function forbid_change();
create trigger files_no_delete before delete on files for each row execute function forbid_change();
