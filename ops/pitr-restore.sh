#!/usr/bin/env bash
# Point-in-time recovery, step 2: rebuilds a data directory from a base backup and replays the archived WAL up to a moment.
# Into an EMPTY directory only; the running database is never touched. Then start PostgreSQL on that directory, check, and switch.
#   BASE=/wal/base/20300101T000000Z WAL_DIR=/wal/archive TARGET_TIME='2030-01-01 10:30:00+01' TARGET_DIR=/restore ./pitr-restore.sh
set -euo pipefail
: "${BASE:?BASE (a base backup directory) is required}" "${WAL_DIR:?WAL_DIR (the archive) is required}" "${TARGET_DIR:?TARGET_DIR (an empty directory) is required}" "${TARGET_TIME:?TARGET_TIME is required, e.g. 2030-01-01 10:30:00+01}"
[ -z "$(ls -A "$TARGET_DIR" 2>/dev/null)" ] || { echo "TARGET_DIR is not empty: refusing to overwrite"; exit 1; }
mkdir -p "$TARGET_DIR"; chmod 700 "$TARGET_DIR"
tar -xzf "$BASE/base.tar.gz" -C "$TARGET_DIR"
[ -f "$BASE/pg_wal.tar.gz" ] && { mkdir -p "$TARGET_DIR/pg_wal"; tar -xzf "$BASE/pg_wal.tar.gz" -C "$TARGET_DIR/pg_wal"; }
cat >> "$TARGET_DIR/postgresql.auto.conf" <<CONF
restore_command = 'cp ${WAL_DIR}/%f %p'
recovery_target_time = '${TARGET_TIME}'
recovery_target_action = 'promote'
archive_mode = 'off'
CONF
touch "$TARGET_DIR/recovery.signal"
echo "ready: start PostgreSQL 16 on $TARGET_DIR; it replays the archive up to $TARGET_TIME, then opens."
