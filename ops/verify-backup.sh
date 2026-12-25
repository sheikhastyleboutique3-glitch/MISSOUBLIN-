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
# One query per database returns "table count" for every table, so no loop can silently stop early.
q="select table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name"
a="$(psql "$DATABASE_URL" -At -c "$q" </dev/null)"; b="$(psql "$tmp_url" -At -c "$q" </dev/null)"
na="$(printf '%s\n' "$a" | grep -c .)"; nb="$(printf '%s\n' "$b" | grep -c .)"
[ "$na" -gt 0 ] && [ "$na" = "$nb" ] || { echo "table lists differ: live has $na tables, restored has $nb" >&2; exit 1; }
if [ "$a" = "$b" ]; then echo "OK: $na tables restored with identical row counts ($(printf '%s\n' "$a" | awk '{s+=$2} END {print s}') rows)"; else echo "DIFFERENT row counts (live vs restored):" >&2; diff <(printf '%s\n' "$a") <(printf '%s\n' "$b") >&2 || true; exit 1; fi
