# Operations guide: install, update, back up, restore

This guide is for the person who runs MISSOUBLIN on a server. Commands are given for **Docker Compose**, the supported way to run it. Section 8 covers running it without Docker.

> **What has been checked, and where:** every command in sections 3 to 6 has a counterpart that runs automatically in CI on a real PostgreSQL 16 server. That counterpart covers building, migrating, bootstrapping, starting the server, logging in, refusing an anonymous request, backing up, encrypted backup, restoring and verifying a restore. Your own server has **not** been tested. Do the restore drill in section 6 before you rely on the backups.

---

## 1. What you need

| Item | Notes |
|---|---|
| A Linux server with Docker and Docker Compose | 2 vCPU and 4 GB RAM is a reasonable start for a pilot. This has not been load-tested (see `docs/gaps.md`). |
| A domain name and HTTPS | The simplest way is the bundled proxy: set `DOMAIN` (and `WEB_PORT=127.0.0.1:8080`) in `.env` and start with `docker compose --profile https up -d --build`. Caddy obtains and renews the certificate itself; the domain's DNS must point to the server and ports 80 and 443 must be open. Phones install the apps, and the driver app reads the position, only over HTTPS. **Your own proxy instead** (Nginx, Traefik…): point it at port 8080 and set `REAL_IP_FROM` on the `web` service to the proxy's address, so nginx takes the client address from that proxy only; without it every client looks like the proxy and shares one rate limit. |
| Somewhere **off the server** to keep backups | A second machine, object storage or an external disk. A backup kept on the same disk is lost with the disk. |
| `openssl` | Used to generate secrets and to encrypt backups. |

## 2. Secrets (`.env`)

Copy `.env.example` to `.env` and fill every value. **Never commit `.env`.**

```bash
cp .env.example .env
echo "DB_PASSWORD=$(openssl rand -hex 24)"   >> .env
echo "JWT_SECRET=$(openssl rand -hex 32)"    >> .env
echo "DATA_ENC_KEY=$(openssl rand -hex 32)"  >> .env
```

Remove the empty lines that came from the example. The server **refuses to start** with a value that is too short, looks like a placeholder (`change-me`, `generate-a-random…`) or has too little variety.

| Variable | Purpose | If it is lost or leaked |
|---|---|---|
| `DB_PASSWORD` | Database password. | Change it in PostgreSQL and in `.env`. |
| `JWT_SECRET` | Signs sign-in tokens. | Replace it and restart. **Everyone is signed out.** Nothing else is lost. |
| `DATA_ENC_KEY` | Encrypts employee national IDs and bank accounts, supplier and company bank account numbers, and two-step-verification secrets. | **Keep a copy offline, separately from the backups.** Without it those fields cannot be read again, even from a backup. No tool exists yet to change this key (see `docs/gaps.md`). |
| `TRUST_PROXY` | Set to `true` behind your reverse proxy. | Not a secret. |
| `SCHEDULER` | Set to `off` to stop recurring jobs on an instance, for example a second server. | Not a secret. |
| `PORT` | Port the API listens on. The default is `3000`. | Not a secret. |
| `DOMAIN` | Your domain, for the bundled HTTPS proxy (`--profile https`). | Not a secret. |
| `WEB_PORT` | Where the plain-HTTP site is published. Default `8080` (every address); with HTTPS use `127.0.0.1:8080`. | Not a secret. |
| `EDGE_NET` | First three parts of the small private network between the proxy and the web container. Default `172.31.250`; change it only if Docker says the range overlaps. | Not a secret. |
| `RATE_LIMIT_STORE` | `memory` (one API server, the default) or `postgres` (several servers share the counters in the database). | Not a secret. |
| `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_AUTH_PER_MINUTE` | Requests per minute per client address (300) and sign-in/sign-up attempts (10). Raise the first only on a staging copy for a load test (`ops/load-test.mjs`). | Not a secret. |
| `SMS_MODE`, `PILOT_PHONES`, `PILOT_ACK` | Pilot only, see `docs/pilot.md`. Leave unset in normal use. | The server log then holds phone numbers and codes: protect it. |

## 3. First installation

```bash
docker compose --profile https up -d --build # database, API, web pages and HTTPS proxy; migrations run automatically at start
                                             # (no domain yet? use: docker compose up -d --build, site on http://<server>:8080)
docker compose run --rm \
  -e OWNER_EMAIL=you@yourcompany.dz -e OWNER_PASSWORD='a-long-password-12+' \
  -e COMPANY_NAME='MISSOUBLIN' api node dist/db/bootstrap-cli.js   # once: creates the company, default roles and the first CEO account
curl -fsS http://localhost:3000/v1/readyz    # {"status":"ready"} when the API can reach the database
```

The site is at `https://<DOMAIN>/`: the back office at `/`, and the customer, merchant and driver apps at `/shop/`, `/merchant/` and `/driver/`. The `web` container serves the pages and forwards `/v1` to the API, so the browser and the API share one address. The API port 3000 is bound to the server itself only. Without the `https` profile the site is at `http://<server>:8080`.

- `GET /v1/healthz` means the process is alive. `GET /v1/readyz` means it can serve requests, because the database answers. Point your proxy or orchestrator at `/v1/readyz`. The container's own `HEALTHCHECK` already uses it.
- The bootstrap step works only once. It refuses to run a second time.

**First things to configure** after signing in as the CEO. Nothing below is filled in for you on purpose.

1. Sign in, then turn on two-step verification for your own account (`POST /v1/me/mfa/setup`, then `/enable`).
2. Optionally set `security.mfa_required_for_admins = true`. From then on, every staff account must set up two-step verification before it can do anything else. You cannot switch this on before your own account has it.
3. The accountant enters the chart of accounts and the posting mappings. Accounting events wait, marked "blocked" with the reason, until this is done.
4. Management confirms or edits the proposed approval limits, settings (VAT rate, delivery fee, loyalty rates) and roles.
5. A legal reviewer verifies or retires each imported compliance example. Unverified examples never count as obligations.
6. Choose and connect an SMS provider. Until then customers cannot verify their phone, so they cannot sign in or order. For a small pilot with known testers only, see `docs/pilot.md` (`SMS_MODE=pilot-log`).

## 4. Updating to a new version

Database changes (migrations) are applied automatically when the API starts. Each one runs in a single transaction: a failing migration is fully undone and the API does not start. If two copies start at the same moment, they take turns.

**Migrations only go forward.** The way back from a bad update is to restore the backup taken just before it. Always:

```bash
# 1. back up first (section 5) and check the file is there
# 2. get the new version
git pull
# 3. rebuild and restart; migrations run at start
docker compose up -d --build
# 4. confirm
curl -fsS http://localhost:3000/v1/readyz
docker compose logs --tail=50 api
```

If the API does not become ready, the logs name the migration that failed and why. Your data is unchanged by a failed migration, so you can go back to the previous version (`git checkout <previous-tag>`, then `docker compose up -d --build`) while the problem is fixed.

## 5. Backups

### 5.1 With Docker Compose (simplest; tools always match the server version)

```bash
mkdir -p backups
docker compose exec -T db pg_dump -U missoublin --format=custom --no-owner missoublin > "backups/missoublin-$(date -u +%Y%m%d-%H%M%SZ).dump"
```

To encrypt the file:

```bash
docker compose exec -T db pg_dump -U missoublin --format=custom --no-owner missoublin \
 | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "backups/missoublin-$(date -u +%Y%m%d-%H%M%SZ).dump.enc"
```

### 5.2 With the scripts in `ops/` (any host that can reach the database)

```bash
DATABASE_URL=postgres://missoublin:...@host:5432/missoublin \
BACKUP_DIR=/srv/backups BACKUP_PASSPHRASE='…' BACKUP_KEEP_DAYS=30 \
ops/backup.sh
```

- The script writes `missoublin-<UTC time>.dump`, or `.dump.enc` when `BACKUP_PASSPHRASE` is set, and a `.sha256` checksum beside it. The file is readable only by you.
- It refuses to run with `pg_dump` and `psql` of a different major version than the server. A dump from a newer tool cannot be restored into an older server, and CI caught exactly this.
- With `BACKUP_KEEP_DAYS` set, it deletes its own backups older than N days. Nothing is deleted when it is unset.

### 5.3 Schedule it and copy it away

Example cron entry: a backup every night at 02:30, kept 30 days, then copied off the server.

```cron
30 2 * * *  cd /srv/missoublin && set -a && . ./.env.backup && set +a && ops/backup.sh && rclone copy /srv/backups remote:missoublin-backups
```

Use any copy tool you trust, such as `rclone`, `rsync` or `aws s3 cp`. **A backup that never leaves the server does not protect you from losing the server.**

What a nightly dump does **not** give you: recovery to a moment between two backups. For that you need continuous WAL archiving (point-in-time recovery), which is not set up (see `docs/gaps.md`).

### 5.4 Point-in-time recovery (lose minutes, not a day)

A nightly dump loses everything since the night before. With archiving, every change is copied as it happens (at the latest every 5 minutes), and you can restore the database **as it was at any moment**, for example one minute before a mistake.

```bash
echo "PG_ARCHIVE_MODE=on" >> .env && docker compose up -d db          # 1. switch archiving on (restarts the database briefly)
docker compose exec -T -u postgres db bash -s < ops/base-backup.sh               # 2. a base backup now, then daily or weekly (cron)
```
- The archive and base backups are in the `wal` volume: **copy it off the server** like the dumps (`docker run --rm -v missoublin-_wal:/wal -v "$PWD":/out alpine tar czf /out/wal-$(date +%F).tgz /wal`). Delete base backups older than your retention, and the archive files older than the oldest base backup you keep.
- **Restore to a moment** (into a new, empty folder; the running database is not touched): `BASE=/wal/base/<date> WAL_DIR=/wal/archive TARGET_TIME='2030-01-01 10:30:00+01' TARGET_DIR=/restore ops/pitr-restore.sh`, then start PostgreSQL 16 on that folder, check the data, and point the API at it.
- **Practise:** `bash ops/pitr-drill.sh` runs the whole thing with throw-away containers and checks the result. CI runs it on every change.
- If archiving fails (full disk, permissions), PostgreSQL keeps the changes and retries; watch the disk. Hosted databases (Neon, managed PostgreSQL) offer point-in-time restore themselves: use theirs.

## 6. Restoring, and the restore drill

`ops/restore.sh` only restores into an **empty** database. It refuses a target that already has tables, and it refuses a file whose checksum no longer matches.

```bash
# restore into a NEW empty database, check it, then point the API at it
createdb -h host -U postgres missoublin_restored
BACKUP_PASSPHRASE='…' ops/restore.sh /srv/backups/missoublin-20260101-023000Z.dump.enc postgres://postgres:...@host:5432/missoublin_restored
```

**Uploaded files.** Set `FILES_DIR` (the folder of the `files` Docker volume, for example the path shown by `docker volume inspect missoublin_files`) when running `ops/backup.sh`: it writes `missoublin-<time>.files.tar(.enc)` next to the database dump. To restore, stop the API, empty the volume and unpack the archive into it (`tar -C <folder> -xf …files.tar`, after `openssl enc -d -aes-256-cbc -pbkdf2` if encrypted). The files inside are encrypted with `DATA_ENC_KEY`: keep that key with the backups, separately.

**Restore drill.** Do it now, and then every month. A backup you have never restored is a hope, not a backup.

```bash
DATABASE_URL=postgres://...@host:5432/missoublin \
ADMIN_DATABASE_URL=postgres://postgres:...@host:5432/postgres \
BACKUP_PASSPHRASE='…' \
ops/verify-backup.sh /srv/backups/missoublin-<latest>.dump.enc
# -> OK: 156 tables restored with identical row counts (… rows)
```

The script restores into a temporary database, compares the row count of every table with the live database, prints the number of tables compared, and removes the temporary database. Run it right after a backup. On a busy system the counts can differ slightly if people used the system in between.

## 7. Security switches and good practice

### 7.1 Restricted database role (recommended before real use)

By default the server connects to the database as the **owner** of the tables. If the application were ever compromised, the owner could drop the triggers that make the ledger, payroll, settlements and audit records append-only. With a restricted role it cannot: the role can read and write rows, but cannot drop, truncate or alter tables, switch triggers off, create roles, or change its own privileges.

```bash
# 1. once, as the owner (this also applies any pending migration). Choose a long random password:
docker compose run --rm -e APP_DB_PASSWORD="$(openssl rand -hex 24)" api node dist/db/runtime-role-cli.js
#    write the password down: it is not shown again
# 2. in .env add the line below (the same password), then restart:
#    APP_DATABASE_URL=postgres://missoublin_app:<password>@db:5432/missoublin
docker compose up -d
```
From then on the owner's address is used only to migrate at start-up (`MIGRATION_DATABASE_URL`), and the server runs as `missoublin_app`. Without Docker: run `npm run db:runtime-role` with `DATABASE_URL` set to the owner, then start the server with `DATABASE_URL` = the restricted role and `MIGRATION_DATABASE_URL` = the owner. Backups (`ops/backup.sh`) keep using the owner. **Tested** on PostgreSQL 16 in CI; not yet on your server.


- Turn on **two-step verification** for all staff (section 3).
- Use HTTPS only. Do not expose the database port, which is not published in `docker-compose.yml`.
- Keep `DATA_ENC_KEY` and the backup passphrase in a password manager or a sealed envelope, **apart from** the backups.
- Accounts lock for 15 minutes after 5 wrong passwords or codes. Sign-in tokens last 15 minutes and sessions 30 days. Changing a password ends every session.
- Money, audit and history tables reject UPDATE, DELETE and TRUNCATE at the database level. The application still connects as the table owner, which could remove those protections. A separate, restricted runtime role is listed in `docs/gaps.md`.

### 7.2 Changing `DATA_ENC_KEY` (if it may have leaked)

```bash
# 1. back up (section 5), then STOP the API so nothing writes during the change
docker compose stop api
set -a; . ./.env; set +a                                    # loads the current DATA_ENC_KEY into this shell
NEW=$(openssl rand -hex 32); echo "new key: $NEW"          # keep it offline, apart from the backups
# 2. check: reads every encrypted value and file with the old key, changes nothing
docker compose run --rm -e OLD_DATA_ENC_KEY="$DATA_ENC_KEY" -e NEW_DATA_ENC_KEY="$NEW" api node dist/db/rotate-key-cli.js
# 3. apply
docker compose run --rm -e OLD_DATA_ENC_KEY="$DATA_ENC_KEY" -e NEW_DATA_ENC_KEY="$NEW" api node dist/db/rotate-key-cli.js --apply
# 4. put the new key in .env as DATA_ENC_KEY and start
docker compose up -d
```
- If any value or file cannot be read with the old key, **nothing** is changed and the tool says so.
- Interrupted? Run step 3 again: what is already on the new key is left alone.
- Backups taken **before** the change still need the **old** key. Keep the old key until those backups expire.
- If you switched on the restricted role (7.1), add `-e DATABASE_URL=postgres://missoublin:$DB_PASSWORD@db:5432/missoublin` to both commands: the change needs the owner.

### 7.3 Monitoring and alerts

- **Is it up?** `docker compose --profile monitoring up -d` starts Uptime Kuma on the server (port 3001, this machine only; reach it with `ssh -L 3001:127.0.0.1:3001 server`). Add a check of `https://<DOMAIN>/v1/readyz` every minute and an alert channel (Telegram, e-mail, …). Or use any outside service on the same address.
- **How is it doing?** Set `METRICS_TOKEN` and point Prometheus (or Grafana Agent) at `/v1/metrics` with `Authorization: Bearer <token>`: requests by route and status, response times, server errors, memory, database up, accounting events blocked or waiting, failing jobs, orders waiting for a merchant, unsent push, database pool use (§ 7.5). Suggested alerts: `msb_db_up == 0`, a rise in `msb_http_server_errors_total`, `msb_orders_waiting_merchant > 0` for 15 minutes, `msb_jobs_failing > 0`.
- **What went wrong?** Errors are written to the API log with their stack trace (`docker compose logs api`). Failing scheduled jobs already notify the job managers in the app.

### 7.4 Files in object storage

By default uploaded files are kept, encrypted, in the `files` volume. With several API servers, or to keep files off the server, use any S3-compatible storage: set `FILES_STORE=s3` and the `S3_*` values (see `.env.example`). Files are encrypted by the server before they leave it, so the storage provider only sees ciphertext. Existing files are not moved automatically: copy the `files` volume's folders into the bucket with the same names (for example `mc mirror` or `aws s3 sync`) before switching. Tested against the AWS signature example and a real S3-compatible server (SeaweedFS) in CI.

### 7.5 Database connection pool

Each API server keeps up to `DB_POOL_MAX` connections open (default 10). A request that finds them all busy waits at most `DB_CONNECT_TIMEOUT_MS` (default 10 seconds) and then fails with an error, instead of hanging. `DB_STATEMENT_TIMEOUT_MS` (default 0, no limit) makes PostgreSQL stop any request query that runs longer; migrations at start-up use their own connection and are never limited. A wrong value stops the server at start-up with the variable's name.

- All API servers together, plus backups and tools, must stay under PostgreSQL's `max_connections` (100 by default; managed services such as Neon set their own limit, so use their pooled address).
- Watch `msb_db_pool_waiting` on `/v1/metrics` (§ 7.3). If it stays above 0, find the slow screens first (`msb_http_request_duration_seconds`), then raise `DB_POOL_MAX` a little, then measure again with `ops/load-test.mjs`.
- These defaults have only been measured on the CI runner, not on your server.

## 8. Without Docker

You need Node.js 22 and PostgreSQL 16.

```bash
cd api && npm ci && npm run build
export DATABASE_URL=… JWT_SECRET=… DATA_ENC_KEY=…
OWNER_EMAIL=… OWNER_PASSWORD=… npm run bootstrap    # once
npm start                                           # runs migrations, then listens on $PORT
```

Run it under a process manager such as systemd or pm2 so it restarts after a crash or a reboot.
