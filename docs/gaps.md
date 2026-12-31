# What is missing, and what needs to be added

This is an honest list, in priority order. It comes from:
- the module status in `docs/module-status.md`;
- an independent security review of the code (Phase 9);
- what the CI checks did and did not exercise.

Each item says **who** has to act. Many items are business, legal or hosting decisions, not code.

Priority levels:
- **P0:** must be done before real customers, staff or money use the system.
- **P1:** needed soon after launch, or before growth.
- **P2:** improvements and later features.

---

## P0: before going live

| # | Gap | Why it matters | Who |
|---|---|---|---|
| 1 | **No screen has been tried on a real phone or browser by real users.** Every back-office module, employee self-service and the customer, merchant and driver apps have screens, tested against a fake API. A pilot with a few real merchants, drivers and customers is the next step; the kit is ready in [docs/pilot.md](pilot.md) (test accounts script and a pilot-only SMS mode). | People need screens to use the system. Scenarios A to E are tested at API level only and are not marked "passed". | Development |
| 2 | **SMS provider not connected.** | Customers must verify their phone by SMS code before they can sign in or order. Until a provider is connected, registration stops at that step, and it fails loudly by design. For a small pilot only, `SMS_MODE=pilot-log` writes codes to the server log for up to 50 listed numbers and sends nothing (see docs/pilot.md); it is not a substitute for a provider. | Management chooses a provider; development connects it |
| 3 | **Accounting set-up not entered.** No chart of accounts, posting mappings or opening balances. | Orders, payroll, receipts and coupons are recorded, but their accounting entries wait as "blocked" with a reason until the accountant does this. | Accountant |
| 4 | **Legal and tax values not confirmed.** An **Algeria pack** now proposes sourced values (VAT 19 %, weekly rest, fixed holidays, a draft CNAS + IRG payroll rule set) that a person can apply item by item ([docs/algeria-pack.md](algeria-pack.md)); they are still unreviewed. VAT rate (the setting defaults to 0), tax on discounted sales, payroll rule sets (none are built in), and the 12 imported compliance examples (unverified). | The system deliberately contains no Algerian rate or rule. Any figure invented from memory could be wrong. | Accountant and legal reviewer |
| 5 | **Proposed business limits not confirmed.** Approval limits (for example 5,000 DZD refunds, 100,000 DZD purchase requests, 50,000 DZD stock adjustments), segment thresholds, alert windows, the high-risk score of 15, and the loyalty rates (0 = off). | They are stored as editable data and marked as proposals. | Management |
| 6 | **Hosting not decided or tested.** Server, domain, HTTPS proxy, off-site backup location, and a **restore drill on your own server**. | CI proves backup and restore work on a clean PostgreSQL 16. It cannot prove your server, your copy job or your passphrase handling work. | Management and whoever runs the server (`docs/operations.md`) |
| 7 | **Files: disk by default, object storage available** | Files are kept encrypted in the `files` volume, or in S3-compatible storage with `FILES_STORE=s3` (AWS S3, R2, B2, Scaleway, OVH, MinIO; tested against the AWS signature example and a real S3-compatible server in CI). Back up whichever you use. Moving existing files into a bucket is a manual copy (docs/operations.md § 7.4). |
| 8 | **Password reset by SMS waits for the SMS provider.** Built and tested: customers, merchants and drivers reset with a 6-digit code sent to their phone (codes for sign-up and reset are kept apart; unknown numbers get the same answer); staff get a single-use 24-hour link from an administrator with the account-recovery permission, who never sees the new password. Both end every session. | Until the SMS provider (#2) is connected, customers, merchants and drivers who forget their password still need support. Staff links work now. | Development (depends on #2) |
| 9 | **Monitoring: built, to switch on** | `/v1/metrics` (Prometheus format, own token; requests, durations, errors, database, blocked accounting, failing jobs, waiting orders, unsent push) and an optional Uptime Kuma for up/down alerts (`--profile monitoring`). Tested. Someone must still choose where alerts go and watch them (docs/operations.md § 7.3). No external error-tracking service is wired in. |

## P1: soon after launch

| # | Gap | Notes |
|---|---|---|
| 10 | **Online payments** (CIB, Edahabia, BaridiMob) and online refunds | Only cash on delivery exists. Nothing is simulated. |
| 11 | **Push: done. SMS and e-mail: not yet** | Push notifications to phones are built with the open Web Push standard (no Firebase account): new order for the shop, new job for the driver, order accepted / on the way / delivered / refused / cancelled for the customer, and every other inbox notification, in each person's language. Encrypted for the phone only; only real push services are called. Tested against the RFC 8291 worked example and a simulated push service; **not yet received on a real phone**. iPhone: only from the app added to the home screen, iOS 16.4 or later. Off until the keys are set (docs/mobile.md). SMS and e-mail sending still need providers. |
| 12 | **Approver scope: done for HR and stock, other requests need company-wide approvers** | Requests about an employee (contract, transfer, termination, attendance correction) carry the employee's branch, and stock adjustments and counts carry the warehouse's branch: a branch-scoped approver decides only those of their branch. Every other request has no branch and needs an approver with company-wide scope. Tested. |
| 13 | ~~Restricted database role~~ **Done, to switch on** | `npm run db:runtime-role` creates `missoublin_app`, which can read and write rows but cannot drop or disable the append-only triggers, truncate, create or alter tables, or create roles; the owner is then used only to migrate (`MIGRATION_DATABASE_URL`). Tested on PGlite and in CI on PostgreSQL 16 (server starts, signs in, and the dangerous statements are refused). Off until the operator follows `docs/operations.md` § 7.1. |
| 14 | ~~Changing `DATA_ENC_KEY`~~ **Done** | `npm run key:rotate` (server stopped, after a backup) re-encrypts every `*_enc` column and every stored file from the old key to the new one: a check run first, nothing written unless everything opens, database values in one transaction, resumable after an interruption. Tested, including on PostgreSQL 16 in CI. See `docs/operations.md` § 7.2. |
| 15 | ~~Point-in-time recovery~~ **Done, to switch on** | `PG_ARCHIVE_MODE=on` archives every change; `ops/base-backup.sh` and `ops/pitr-restore.sh` restore to any moment; `ops/pitr-drill.sh` proves it with throw-away containers (run in CI). Copy the `wal` volume off the server. |
| 16 | **Separation of duties: remaining cases** | Done: whoever asked for or approved a refund cannot pay it out; whoever approved a supplier invoice or its exception cannot pay it (tested). Still open: loyalty point adjustments need no second person. The CEO role holds every permission, so its users should be few and should use two-step verification. |
| 17 | ~~Rate limits across several servers~~ **Done** | `RATE_LIMIT_STORE=postgres` keeps the counters in the shared database (one atomic statement per request), so several API servers count each client together; tested with two servers on one database. Default stays `memory` (one server). If the store fails, requests are allowed rather than locking everyone out. Limits are set with `RATE_LIMIT_PER_MINUTE` and `RATE_LIMIT_AUTH_PER_MINUTE`. |
| 18 | ~~Access tokens after sign-out~~ **Done** | Each access token belongs to a sign-in. Signing out, reuse of an old refresh token, a password change, a reset or a suspension ends that sign-in, and its access tokens are refused at once instead of up to 15 minutes later. Costs one indexed lookup per request. Tested. |
| 19 | ~~Long lists are capped, not paged~~ **Done** | 30 lists (orders, tickets, customers, journal entries, procurement, contracts, risks, IT, settlements…) are paged with the `X-Page` header; the answer says `X-Has-More`. Each list keeps its page size; without the header the first page is the same as before. Every back-office list has Previous / Next. Tested. |
| 20 | ~~API documentation (OpenAPI)~~ **Done** | `docs/openapi.json` (OpenAPI 3.1, 489 operations) is generated from the code: routes, public or not, account types, path and query parameters, and request bodies from the validation rules. CI fails if it is out of date (`npm run openapi`). Also served at `GET /v1/openapi.json` to signed-in users. Responses have no schemas yet (they are described as JSON). |
| 21 | ~~More scheduled jobs~~ **Done** | Scheduled now: contract and obligation reminders, loyalty, accounting posting, **vehicle paper expiry** (fleet managers, once when close and once when expired), **policy acknowledgment reminders** (each person at most once per period, again for a new version), **IT ticket deadlines** (assignee, or every IT agent if unassigned; paused tickets skipped). A failed job is **retried with back-off** (5, 10, 20 … minutes, at most 6 hours). The windows are settings marked as proposals (30 days, 7 days, 4 hours). Expired loyalty vouchers need no clean-up: they cannot be used after their end date. Tested. |
| 22 | ~~Coupon use on cancelled orders~~ **Done** | When an order is cancelled or refused, its coupon or loyalty voucher is given back: it counts again neither towards the coupon's total uses nor the customer's limit. The redemption record stays (permanent) with a permanent release record next to it; reports and the dashboard leave released uses out. Tested. |
| 23 | **Load tests: a first measurement only** | `ops/load-test.mjs` (no packages) runs N signed-in users over the everyday reads and reports requests per second, p50, p95 and errors. CI runs 20 users for 20 seconds against the real server on PostgreSQL 16 and fails above 1% errors or p95 over 1500 ms. That runner is not your server: measure on a staging copy before launch. The database pool size and time limits are now settings (`DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS`, `DB_IDLE_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`, docs/operations.md § 7.5) with pool use on `/v1/metrics`; a request no longer waits forever for a connection. Tested. |
| 24 | ~~HTTP security headers on the API~~ **Done** | The API itself now sends no-sniff, no-framing, no-referrer, a deny-all content policy, `Cache-Control: no-store` and no `X-Powered-By`, on every answer including errors (files keep their own stricter headers). Still keep port 3000 private: Docker Compose binds it to this machine only. Tested. |
| 25 | ~~Session storage in the browser~~ **Done** | The refresh token is now an httpOnly, SameSite=Strict, https-only cookie per app (back office, customer, merchant, driver), sent only to /v1/auth and used only with the app's X-App header; page scripts never see it. Storage keeps only a "signed in" marker. Tested on the API, in the screens and through the real HTTPS proxy in CI. |
| 26 | **HTTPS on a public domain not yet tried** | The bundled proxy (`docker compose --profile https`, Caddy) is tested in CI with its own local certificate: HTTPS, HSTS, HTTP to HTTPS, and nginx takes the client address from Caddy only, so rate limits see each client and a forged `X-Forwarded-For` does not help. A real Let's Encrypt certificate on your domain has not been obtained yet. With a different proxy, `REAL_IP_FROM` must be set by hand. Phones need HTTPS to install the apps. |
| 28 | **Customer, merchant and driver apps: offline use, push notifications, maps and live chat** | Android APKs and iOS apps now exist (`mobile/`, `docs/mobile.md`): they open the same web apps full screen, built by GitHub Actions; not yet tried on a real phone, no signed iOS build (needs an Apple account), no Google Play bundle (AAB) yet. The merchant and driver apps refresh every 30 seconds and now ring and vibrate for a new order or a new job (can be switched off; the browser allows sound only after the first touch). The driver app now opens directions in the phone's maps app (exact position when known, the written address otherwise); there is no map inside the app. The customer, merchant and driver apps now open without a connection (the last copy of the app, with a "no connection" line; nothing is sent or queued offline). Push notifications are built (gap 11) (orders and replies are seen when the app is opened). Live chat now has screens: customers (assistant first, then a person), merchants (support) and drivers (dispatch) chat from Help; the back office has a Live chat console (queue, claim, reply, internal notes, escalate, transfer, open a ticket, close). It refreshes by asking every 5 seconds (10 for the queue), not by a live connection. Each language is now its own file, downloaded only when used (about 30 KB compressed instead of about 125 KB for all four); switching language without a connection keeps the current one. |
| 27 | ~~Dashboard definitions in four languages~~ **Done** | Every metric's "how it is computed" is shown in the reader's language (41 definitions in dz, ar, fr, en). A test fails if a metric is added or its English definition changes without the translations. |

## P2: improvements and later features

- **Commerce:** subscriptions and delivery passes; merchant-funded promotions (needs a payout rule); coupon stacking rules; loyalty tiers and point expiry; reviews moderation.
- **Finance:** asset depreciation and its ledger entries; tax returns; the legal invoice format; supplier credit notes and returns; invoices without a purchase order.
- **Intelligence:**
  - Dashboard: ~~comparison with the previous period~~ Done (every figure measured over a period shows the same figure over the period of equal length just before, and the change: in percent, or in points for rates; none when the previous value is 0 or unknown). ~~Trends, exports and charts~~ Done: a day-by-day chart (orders, value, deliveries, tickets; local company days; quiet days are zeros) with every value in a table, orders by delivery wilaya, and CSV downloads of the figures and of the daily values, with the same permissions as the screen. **Branch breakdown needs a decision:** orders are not linked to the company's own branches (only to the merchant's shop and the customer's address), so they are broken down by delivery wilaya; tell us if each wilaya should belong to one of your branches.
  - Management assistant: ~~an optional language-model adapter~~ Done: see `docs/ai-assistant.md` (statistics and rules always; a language model optional, off by default, not yet tried with a real provider). Still open: personalised recommendations and demand forecasting with weather and holidays.
- **Operations and IT:** business-hours and holiday calendars for IT deadlines; ~~problem management~~ done (problems linking incidents, known errors with workarounds, root cause that notes every open linked incident); an IT asset database (CMDB); e-mail intake for tickets.
- **Legal and governance:**
  - Contracts: clause library and e-signature.
  - Audit: audit universe and annual audit plan.
  - Policies: ~~acknowledgment targeting by department~~ Done: a policy can name departments; then only staff whose employee record is in one of them (not terminated) are asked, counted in coverage and reminded. No department named = everyone, as before. Staff without an employee record are not in a targeted audience.
- **Contact centre:** call recording. This needs a legal review of notice and consent first.
- **Repository hygiene:** no `LICENSE` file (the owner must choose a licence). Done: `SECURITY.md`, `CONTRIBUTING.md`, weekly dependency proposals (Dependabot), `npm audit` in CI (high and critical block), current versions of the checkout and Node actions.
- **Brand:**
  - The slogan «توصيل بالأمانة» is still marked "to be confirmed" in `AGENTS.md`.
  - The official logo files are not in the repository. The README banner is a placeholder built from the brand colours.
- ~~Docs drift~~ Done: `docs/architecture.md` now says what was actually built.

---

## What was checked, and how

| Check | Where | Result |
|---|---|---|
| Unit and API tests | `api/test/`, on PGlite (PostgreSQL compiled to WebAssembly) | All pass in CI on every change |
| Mutation checks | Each critical rule was deliberately broken to confirm a test fails | Done for every phase; see the pull request descriptions |
| Migrations on real PostgreSQL 16 | CI | Pass |
| Real server start, login, refusal of anonymous access, refusal of placeholder secrets | CI | Pass |
| Backup, encrypted backup, restore, full-table row-count verification, plus refusals for mismatched tools, non-empty target, damaged file and wrong passphrase | CI, PostgreSQL 16 | Pass (154 tables compared) |
| Every route requires sign-in except a fixed, reviewed list of public ones | `api/test/hardening.test.ts` | Pass |
| Every foreign key has an index | `api/test/hardening.test.ts` | Pass |
| Independent security review | Phase 9 | No high-severity findings. Medium findings fixed: phone squatting, placeholder secrets, two-step requirement not enforced, append-only gaps. The rest are listed above. |
| Docker image | CI | The image is built and started, its health check turns healthy, it serves a login, and it runs as a non-root user. Docker Compose on your own server is **not** exercised. |
| Load, performance, penetration test | — | **Not done** |
