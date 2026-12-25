#!/usr/bin/env bash
# Proves a backup is usable: restores it into a temporary database and compares the row count of every table with the live database, then removes the temporary database.
#   usage: ops/verify-backup.sh <backup-file>
#   DATABASE_URL          the live database (read only: counts rows)
#   ADMIN_DATABASE_URL    a connection that may CREATE and DROP databases (usually the same server, database "postgres")
#   BACKUP_PASSPHRASE     for .enc files
# Counts can differ if people used the system after the backup was made: run it right after a backup, or expect small differences in busy tables.
set -euo pipefail
file="${1:?usage: verify-backup.sh <backup-file>}"
: "${DATABASE_URL:?set DATABASE_URL}"; : "${ADMIN_DATABASE_URL:?set ADMIN_DATABASE_URL}"
here="$(cd "$(dirname "$0")" && pwd)"; name="verify_$(date -u +%Y%m%d%H%M%S)_$$"
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -c "create database $name" >/dev/null
trap 'psql "$ADMIN_DATABASE_URL" -c "drop database if exists $name" >/dev/null 2>&1 || true' EXIT
tmp_url="$(printf '%s' "$ADMIN_DATABASE_URL" | sed -E "s#/[^/?]+(\?|$)#/$name\1#")"
"$here/restore.sh" "$file" "$tmp_url" >/dev/null
counts() { psql "$1" -At -c "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1" | while read -r t; do printf '%s %s\n' "$t" "$(psql "$1" -At -c "select count(*) from \"$t\"")"; done; }
a="$(counts "$DATABASE_URL")"; b="$(counts "$tmp_url")"
if [ "$a" = "$b" ]; then echo "OK: $(printf '%s\n' "$a" | wc -l) tables restored with identical row counts"; else echo "DIFFERENT row counts (live vs restored):" >&2; diff <(printf '%s\n' "$a") <(printf '%s\n' "$b") >&2 || true; exit 1; fi
