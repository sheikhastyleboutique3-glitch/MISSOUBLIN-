#!/usr/bin/env bash
# Point-in-time recovery, step 1: a full physical copy of the database ("base backup"), to which the archived WAL is replayed later.
# Needs archiving switched on (PG_ARCHIVE_MODE=on in .env, see docs/operations.md section 5.4). Run it daily or weekly.
#   docker compose exec -T -u postgres db bash -s < ops/base-backup.sh            (writes into the wal volume, next to the archive)
set -euo pipefail
dest="${BASE_BACKUP_DIR:-/wal/base}/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$dest"
pg_basebackup -U "${POSTGRES_USER:-missoublin}" -D "$dest" -Ft -z -Xs --checkpoint=fast --label="missoublin $(date -u +%F)"
# if run as root (docker compose exec), give the files to postgres so a restore, which runs as postgres, can read them
[ "$(id -u)" = 0 ] && chown -R postgres:postgres "$dest"
echo "base backup written to $dest"
