#!/usr/bin/env bash
# Backs up the MISSOUBLIN database to one file you can copy anywhere.
#   DATABASE_URL        required   postgres://user:password@host:5432/dbname
#   BACKUP_DIR          optional   where to write (default ./backups)
#   BACKUP_PASSPHRASE   optional   if set, the file is encrypted (AES-256) and ends in .dump.enc. KEEP THIS PASSPHRASE SAFE: without it the backup cannot be opened.
#   FILES_DIR           optional   the uploaded-files folder; if set, it is saved next to the database as missoublin-<time>.files.tar(.enc)
#   BACKUP_KEEP_DAYS    optional   if set, backups made by this script and older than N days are deleted (nothing is deleted when unset)
# Needs: pg_dump and psql of the SAME major version as the server (and openssl when encrypting). The file name carries the time, the file is only readable by you, and a .sha256 file is written next to it.
set -euo pipefail
umask 077
: "${DATABASE_URL:?set DATABASE_URL}"
for c in pg_dump psql; do command -v "$c" >/dev/null || { echo "$c not found: install the PostgreSQL client tools" >&2; exit 2; }; done
# The client tools must have the SAME major version as the server: a dump made by a newer pg_dump contains settings an older server refuses on restore.
srv="$(psql "$DATABASE_URL" -At -c 'show server_version_num' </dev/null | cut -c1-2)"; cli="$(pg_dump --version | grep -oE '[0-9]+' | head -1)"
[ "$srv" = "$cli" ] || { echo "pg_dump is version $cli but the server is version $srv: install the PostgreSQL $srv client tools (for example postgresql-client-$srv) and run again" >&2; exit 2; }
dir="${BACKUP_DIR:-./backups}"; mkdir -p "$dir"
stamp="$(date -u +%Y%m%d-%H%M%SZ)"; base="$dir/missoublin-$stamp.dump"; tmp="$base.partial"
trap 'rm -f "$tmp"' EXIT
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  command -v openssl >/dev/null || { echo "openssl not found" >&2; exit 2; }
  pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$tmp"
  out="$base.enc"
else
  pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" -f "$tmp"
  out="$base"
fi
[ -s "$tmp" ] || { echo "backup is empty: something went wrong" >&2; exit 1; }
mv "$tmp" "$out"; trap - EXIT
( cd "$dir" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256" )
echo "backup written: $out ($(wc -c < "$out") bytes)"
# Uploaded files: already encrypted one by one with DATA_ENC_KEY, so the archive is useless without that key too. Keep both safe.
if [ -n "${FILES_DIR:-}" ]; then
  [ -d "$FILES_DIR" ] || { echo "FILES_DIR $FILES_DIR is not a folder" >&2; exit 1; }
  fbase="$dir/missoublin-$stamp.files.tar"; ftmp="$fbase.partial"; trap 'rm -f "$ftmp"' EXIT
  if [ -n "${BACKUP_PASSPHRASE:-}" ]; then tar -C "$FILES_DIR" -cf - . | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$ftmp"; fout="$fbase.enc"; else tar -C "$FILES_DIR" -cf "$ftmp" .; fout="$fbase"; fi
  mv "$ftmp" "$fout"; trap - EXIT
  ( cd "$dir" && sha256sum "$(basename "$fout")" > "$(basename "$fout").sha256" )
  echo "files written: $fout ($(wc -c < "$fout") bytes)"
fi
if [ -n "${BACKUP_KEEP_DAYS:-}" ]; then
  find "$dir" -maxdepth 1 -type f \( -name 'missoublin-*.dump' -o -name 'missoublin-*.dump.enc' -o -name 'missoublin-*.files.tar' -o -name 'missoublin-*.files.tar.enc' -o -name 'missoublin-*.sha256' \) -mtime +"$BACKUP_KEEP_DAYS" -print -delete | sed 's/^/pruned: /'
fi
