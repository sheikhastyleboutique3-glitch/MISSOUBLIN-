#!/usr/bin/env bash
# Point-in-time recovery drill with throw-away containers (never touches your database):
# archive WAL, take a base backup, write row 1, note the time, write row 2, then restore to the noted time and check
# that row 1 is there and row 2 is not. Needs Docker. Used by CI; run it on your own server to practise.
set -euo pipefail
W="$(mktemp -d)"; NAME=msb-pitr-$$; IMG=postgres:16
cleanup() { docker rm -f "$NAME" "$NAME-r" >/dev/null 2>&1 || true; docker run --rm -v "$W:/w" alpine rm -rf /w/wal /w/restore >/dev/null 2>&1 || true; rm -rf "$W"; }
trap cleanup EXIT
mkdir -p "$W/wal" "$W/restore"
ENTRY='mkdir -p /wal/archive /wal/base && chown -R postgres:postgres /wal && exec docker-entrypoint.sh "$@"'
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=drill -v "$W/wal:/wal" --entrypoint bash $IMG -c "$ENTRY" -- \
  postgres -c wal_level=replica -c archive_mode=on -c archive_timeout=60 -c 'archive_command=test ! -f /wal/archive/%f && cp %p /wal/archive/%f' >/dev/null
q() { docker exec "$NAME" psql -U postgres -tAc "$1"; }
for i in $(seq 1 60); do docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1 && q 'select 1' >/dev/null 2>&1 && break; sleep 1; done
q 'create table drill(x int)'
docker exec -u postgres "$NAME" pg_basebackup -U postgres -D /wal/base/b1 -Ft -z -Xs --checkpoint=fast
q 'insert into drill values (1)'; sleep 2
T="$(q "select to_char(now(), 'YYYY-MM-DD HH24:MI:SS.US TZH:TZM')")"; sleep 2
q 'insert into drill values (2)'
q 'select pg_switch_wal()' >/dev/null
for i in $(seq 1 30); do [ "$(docker exec "$NAME" bash -c 'ls /wal/archive | grep -v history | wc -l')" -ge 2 ] && break; sleep 1; done
docker stop "$NAME" >/dev/null
# restore into an empty directory, as postgres, from the base backup and the archive
docker run --rm -v "$W/restore:/restore" alpine chown 999:999 /restore
docker run --rm -u postgres -v "$W/wal:/wal" -v "$W/restore:/restore" -v "$(cd "$(dirname "$0")" && pwd):/ops:ro" \
  -e BASE=/wal/base/b1 -e WAL_DIR=/wal/archive -e TARGET_DIR=/restore -e TARGET_TIME="$T" $IMG bash /ops/pitr-restore.sh
docker run -d --name "$NAME-r" -u postgres -v "$W/wal:/wal:ro" -v "$W/restore:/var/lib/postgresql/data" $IMG postgres >/dev/null
for i in $(seq 1 60); do docker exec "$NAME-r" psql -U postgres -tAc 'select pg_is_in_recovery()' 2>/dev/null | grep -q f && break; sleep 1; done
rows="$(docker exec "$NAME-r" psql -U postgres -tAc 'select array_agg(x order by x)::text from drill')"
echo "restored to $T: rows = $rows"
[ "$rows" = "{1}" ] || { echo "FAILED: expected only row 1"; docker logs "$NAME-r" | tail -30; exit 1; }
echo "OK: point-in-time recovery restored the moment between the two writes"
