#!/usr/bin/env bash
# Restores a backup made by backup.sh into an EMPTY database. It never overwrites data: if the target already has tables it stops.
#   usage: ops/restore.sh <backup-file> <target-database-url>
#   BACKUP_PASSPHRASE   needed for .enc files
# To restore over a damaged database, first create a NEW empty database, restore into it, check it (ops/verify-backup.sh), then point the app at it.
set -euo pipefail
file="${1:?usage: restore.sh <backup-file> <target-database-url>}"; target="${2:?usage: restore.sh <backup-file> <target-database-url>}"
for c in pg_restore psql; do command -v "$c" >/dev/null || { echo "$c not found: install the PostgreSQL client tools" >&2; exit 2; }; done
[ -f "$file" ] || { echo "no such file: $file" >&2; exit 2; }
if [ -f "$file.sha256" ]; then ( cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256" ) || { echo "checksum mismatch: the backup is damaged or was changed" >&2; exit 1; }; else echo "warning: no .sha256 file next to the backup, integrity not checked" >&2; fi
srv="$(psql "$target" -At -c 'show server_version_num' </dev/null | cut -c1-2)"; cli="$(pg_restore --version | grep -oE '[0-9]+' | head -1)"
[ "$srv" = "$cli" ] || { echo "pg_restore is version $cli but the target server is version $srv: use the PostgreSQL $srv client tools" >&2; exit 2; }
n="$(psql "$target" -At -c "select count(*) from information_schema.tables where table_schema='public'" </dev/null)"
[ "$n" = "0" ] || { echo "the target database is not empty ($n tables). Create a new empty database and restore there." >&2; exit 1; }
if [[ "$file" == *.enc ]]; then
  : "${BACKUP_PASSPHRASE:?this backup is encrypted: set BACKUP_PASSPHRASE}"
  openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$file" | pg_restore --no-owner --no-privileges --exit-on-error -d "$target"
else
  pg_restore --no-owner --no-privileges --exit-on-error -d "$target" "$file"
fi
echo "restored into the target database. Next: run ops/verify-backup.sh or start the app against it."
