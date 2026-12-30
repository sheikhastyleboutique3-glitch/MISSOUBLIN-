<p align="center">
  <img src="docs/images/banner.svg" alt="MISSOUBLIN — المسبلين" width="100%">
</p>

<p align="center">
  <a href="https://github.com/sheikhastyleboutique3-glitch/MISSOUBLIN-/actions/workflows/ci.yml"><img src="https://github.com/sheikhastyleboutique3-glitch/MISSOUBLIN-/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/NestJS-11-E0234E?logo=nestjs&logoColor=white" alt="NestJS 11">
  <img src="https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql&logoColor=white" alt="PostgreSQL 16">
  <img src="https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white" alt="Node.js 22">
  <img src="https://img.shields.io/badge/languages-dz%20%C2%B7%20ar%20%C2%B7%20fr%20%C2%B7%20en-006233" alt="4 languages">
  <img src="https://img.shields.io/badge/status-pre--production%2C%20pilot%20next-D49B2A" alt="Status: pre-production">
</p>

<p align="center">
  <b>One self-hosted platform to run an Algerian delivery marketplace and the company behind it.</b><br>
  Marketplace · delivery · customer service · HR & payroll · double-entry accounting · procurement · contracts, risk, audit and IT · dashboards.
</p>

---

<div dir="rtl">

### 🇩🇿 بالعربية باختصار

**MISSOUBLIN (المسبلين)** منظومة أعمال جزائرية متكاملة تُستضاف على خادمك. الكود والبيانات ملكك، ولا ارتباط بمزوّد واحد. تجمع في خادم واحد وقاعدة بيانات PostgreSQL واحدة:
- سوق التجار والطلبات مع الدفع عند الاستلام
- التوصيل والمخزون
- خدمة العملاء
- الموارد البشرية والرواتب
- المحاسبة بالقيد المزدوج
- المشتريات
- العقود والأصول والالتزامات القانونية والمخاطر والتدقيق الداخلي وتقنية المعلومات
- لوحات المؤشرات

**الحالة الحالية:**
- واجهة برمجية (API) كاملة ومُختبرة.
- لوحة الإدارة وتطبيقات الزبون والتاجر والسائق موجودة، **لكن لم تُجرَّب على هاتف حقيقي بعد**. [دليل التجربة](docs/pilot.md) جاهز.
- لا قيم قانونية أو ضريبية جزائرية مدمجة: كل نسبة وقاعدة يُدخلها المختص ويعتمدها.
- اقرأ [ما ينقص](docs/gaps.md) و[دليل التشغيل والنسخ الاحتياطي](docs/operations.md) قبل أي استعمال حقيقي.

**التثبيت باختصار** (التفاصيل في [قسم Installation](#-installation)):

| من | ماذا يفعل |
|---|---|
| المسؤول عن الخادم | خادم Linux عليه Docker، ونطاق (domain) يشير إليه، والمنفذان 80 و443 مفتوحان. ثم: `cp .env.example .env`، توليد الأسرار الثلاثة بـ `openssl`، إضافة `DOMAIN=` و`WEB_PORT=127.0.0.1:8080`، ثم `docker compose --profile https up -d --build`، ثم إنشاء حساب المالك مرة واحدة. شهادة HTTPS تُجلب تلقائياً. |
| الموظفون | لا شيء يُثبَّت: يفتحون `https://النطاق/` في المتصفح على الحاسوب. |
| الزبون والتاجر والسائق | يفتح الرابط في هاتفه (`/shop/` أو `/merchant/` أو `/driver/`). في Android: القائمة ⋮ ثم «تثبيت التطبيق». في iPhone: من Safari، زر المشاركة ثم «إضافة إلى الشاشة الرئيسية». |
| المطوّرون | Node.js 22، ثم `npm ci` و`npm test` في `api` و`web`. |
| تطبيقات APK و iOS | تُبنى من GitHub: Actions ← **Mobile apps** ← Run workflow بعنوان موقعك، ثم تجدها في **Releases**. التفاصيل: [docs/mobile.md](docs/mobile.md). |
| السحابة (Render + Neon) | [docs/deploy-cloud.md](docs/deploy-cloud.md). Firebase لا يصلح لتشغيل المنظومة. |

</div>

---

## 📑 Contents

- [Why it exists](#-why-it-exists)
- [Status, said plainly](#-status-said-plainly)
- [Architecture](#-architecture)
- [Modules](#-modules)
- [Key workflows](#-key-workflows)
- [Installation](#-installation)
- [Configuration](#-configuration)
- [Updates](#-updates)
- [Backups and restore](#-backups-and-restore)
- [Security model](#-security-model)
- [Testing and quality](#-testing-and-quality)
- [What is missing](#-what-is-missing)
- [Repository layout](#-repository-layout)
- [Project rules](#-project-rules)

---

## 🎯 Why it exists

Running a delivery marketplace means running many businesses at once:
- orders and merchants;
- drivers and cash on delivery;
- support and refunds;
- staff and payroll;
- the books, suppliers, contracts, risks and IT.

MISSOUBLIN keeps all of them in **one system with one set of rules**:

| Principle | What it means in the code |
|---|---|
| 🏠 **You own it** | Plain NestJS and PostgreSQL in Docker, with no proprietary cloud service. Your data stays in your database ([ADR-001](docs/adr/ADR-001-portable-architecture.md)). |
| 🔐 **The server decides** | Every permission is checked on the server, with branch or department scope. Screens hide things for convenience only. |
| 🧾 **Nothing is rewritten** | Ledger entries, audit events, stock movements, payments and history rows refuse UPDATE, DELETE and TRUNCATE in the database. Corrections are made by reversal. |
| 👥 **Two people for money** | Approvals, payroll, settlements, invoices, coupons, contracts, policies and disposals all refuse to let the person who prepared something also approve it. |
| ⚖️ **No invented law** | No Algerian tax rate, payroll rule, chart of accounts or legal deadline is built in. Experts enter them as data; until then the system waits and says why. |
| 📏 **Honest numbers** | Dashboards compute live figures with a written definition. "Cannot be measured" is shown as `null`, never as `0`. |
| 🌍 **Four languages** | Every message exists in Algerian Darija, Arabic, French and English. A check fails the build if one is missing. |

---

## 🚦 Status, said plainly

> [!IMPORTANT]
> **Every screen exists; none is tested on real phones yet.** All 452 API routes are covered by automated tests. The staff back office and the customer, merchant and driver apps have screens. Before real customers, staff or money, work through the P0 list (SMS provider, HTTPS, backups off the server, legal values checked by specialists). Do not put real customers, staff or money on it before working through the [P0 list](docs/gaps.md#p0-before-going-live).

| Area | State |
|---|---|
| Back-end modules (Phases 0 to 9) | ✅ Implemented and tested at API level. Per-module honest labels are in [`docs/module-status.md`](docs/module-status.md). |
| Business scenarios A to E (order, payroll, procurement, complaint, reconciliation) | 🟡 Each runs as one automated chain at API level. None is marked "passed" until real people have run it with the screens. |
| Real PostgreSQL, real server, Docker image, backup and restore | ✅ Run in CI on PostgreSQL 16 on every change. |
| Staff back office (web) | 🟡 Sign-in with two-step code, dashboard, approvals, settings, my account, the set-up screens (accounting, legal obligations, users and roles) the daily operations screens (orders, dispatch, drivers, merchants, support, customers) the people screens (employees and contracts, time and leave, recruitment, payroll) and the finance screens (journal entries, reports, month closing, tills, driver cash, bank reconciliation, refund payouts, merchant and driver settlements) procurement (requests, orders, receiving, invoice matching, suppliers, reports), contracts and fixed assets, governance (policies with acknowledgment, risk register and heat map, internal audit), the IT service desk, coupons and loyalty points, scheduled jobs, and "My work" for every employee (clock in and out, attendance corrections, leave, payslips, contract). Four languages, right-to-left for Arabic and Darija. |
| Customer app (installable web app at /shop/) | 🟡 Register with phone check, sign in, shops by category, cart, checkout with coupon and cash on delivery, orders with delivery code, cancel, rating, public parcel tracking, help requests, loyalty points and vouchers, addresses, marketing choice. |
| Merchant app (installable web app at /merchant/) | 🟡 Apply to sell, sign in, incoming orders refreshed every 30 seconds with accept, refuse with reason, preparing and ready, menu with prices, stock, options and hide/show, shops paused or resumed, approved settlements, help requests. |
| Driver app (installable web app at /driver/) | 🟡 Apply, sign in, go online or offline, accept or decline with a reason, pick up by typing the number written on the parcel, deliver with the customer's 4-digit code, report a failed delivery, cash held, earnings and settlements, history, help. Position shared only if the driver allows it. |
| Smart assistant | ✅ Health score, smart alerts, suggestions and live reports computed from your own data, in the back office and in the merchant app, plus questions in plain language. Statistics and rules by default; an optional language model that only rephrases and is checked number by number ([`docs/ai-assistant.md`](docs/ai-assistant.md)). |
| Files (documents, product pictures) | ✅ Stored on the server, encrypted, type checked from the content, 5 MB at most. One server only (object storage is listed in gaps). |
| HTTPS | ✅ Bundled proxy (Caddy) with automatic certificate: `docker compose --profile https`. Not yet tried with a public domain. |
| Push notifications to phones | ✅ Web Push (no Firebase account), off until keys are set. Not yet received on a real phone. |
| Online payments, SMS and e-mail | 🔌 Need external integrations. Nothing is simulated. SMS has a pilot-only mode that sends nothing ([`docs/pilot.md`](docs/pilot.md)). |
| Legal, tax and payroll values | 🧑‍⚖️ Waiting for the accountant and the legal reviewer. Defaults are 0 or off. |

---

## 🏗️ Architecture

```mermaid
flowchart LR
  subgraph Clients["Clients (to be built)"]
    C1[Customer app]:::todo
    C2[Merchant portal]:::todo
    C3[Driver app]:::todo
    C4[Staff back office]:::todo
  end
  P[HTTPS reverse proxy]
  subgraph API["MISSOUBLIN API · NestJS 11"]
    G[Auth guard<br/>JWT · MFA policy · rate limit]
    Z[Authorization<br/>permission + branch / department scope]
    M[Domain modules]
    A[Approvals engine]
    O[Finance outbox]
    S[Scheduler]
    AU[Audit log]
  end
  DB[(PostgreSQL 16<br/>constraints · triggers · append-only tables)]
  X[[External: SMS · payments · LLM · storage]]:::todo
  C1 & C2 & C3 & C4 --> P --> G --> Z --> M
  M --> A & O & AU
  S --> M
  M --> DB
  O -->|posted by accountant or scheduler| DB
  M -. ports and adapters .-> X
  classDef todo stroke-dasharray: 5 5,stroke:#D49B2A,color:#8a6a1c;
```

- **One deployable, many modules.** It is a modular monolith: modules call each other through services, never through each other's tables.
- **Rules live in the database too.** Balance checks, immutability, frozen documents, one-open-thing-at-a-time indexes and CHECK constraints hold even if application code has a bug.
- **Integrations are ports.** SMS, the assistant and future payment or storage providers sit behind interfaces. The default adapter **fails loudly**; it never pretends.

---

## 🧩 Modules

<p align="center"><img src="docs/images/modules.svg" alt="Module map" width="100%"></p>

<details>
<summary><b>Open the full list (25 back-end modules)</b></summary>

| Domain | Modules | Highlights |
|---|---|---|
| 🛒 Commerce | customers, merchants, catalog, cart, orders, promotions | Phone verification by SMS code; prices always from the database; idempotent checkout; order status graph stored as data; platform-funded coupons with atomic use counting; loyalty points as single-use vouchers. |
| 🚚 Logistics | logistics, inventory | Driver approval and zones; automatic or manual dispatch with override reasons; random tracking numbers and public tracking; 4-digit delivery code with limited attempts; COD collection; fleet; FEFO stock lots, transfers, counts and adjustments by approval. |
| 🎧 Service | crm, support, messaging, assistant, notifications | Segments; tickets with 7 statuses; refund decisions with approval levels; live chat with queues; rule-based assistant answering only from the customer's own orders and the knowledge base; call log and callbacks. |
| 👥 People | hr, payroll | Encrypted national ID and bank details; contracts; recruitment; shifts and attendance; leave ledger; payroll from approved, frozen rule sets with separate verification, validation and payment. |
| 💰 Finance | accounting, settlements | Double-entry ledger enforced by triggers; monthly periods that close in order; outbox events posted by the accountant; tills, bank import and matching; merchant and driver settlements built from ledger lines. |
| 📦 Procurement | procurement | Supplier approval; purchase requests with two approval levels; orders within the approved amount; goods receipts into stock; three-way-match invoices with holds; duplicate detection; payments; AP ageing. |
| ⚖️ Corporate | corporate | Commercial contracts with immutable versions; fixed assets with custody and disposal; legal obligations that need a legal reviewer's citation; policies with per-version acknowledgment; risk register; internal audit with independence rules; IT tickets, service targets and change control. |
| 🧭 Platform | identity, org, approvals, audit, settings, workflow, bi | Roles and scopes; TOTP two-step verification; approvals engine with levels, amount limits and guards; immutable audit; validated settings; scheduler with leases and run history; dashboards; management assistant. |

Counts: 127 permissions, 47 default roles, 20 migrations, 454 translation keys per language.
</details>

---

## 🔁 Key workflows

<details open>
<summary><b>🛵 Customer order to cash in the books</b></summary>

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant API
  actor M as Merchant
  actor D as Driver
  actor Acc as Accountant
  C->>API: register + verify phone (SMS code)
  C->>API: checkout (COD, optional coupon)
  Note over API: prices from DB · stock reserved · coupon use counted atomically
  M->>API: accept → preparing → ready
  API->>D: assignment (auto or manual)
  D->>API: pick up (scan tracking no.)
  D->>API: deliver with customer's 4-digit code
  Note over API: COD collected · order completed · accounting event queued
  Acc->>API: post outbox (or the scheduler does)
  Note over API: Dr cash with drivers / Cr merchant payable, commission, delivery, tax, Dr promotion expense
  D->>API: cash handover at the till
  Acc->>API: merchant settlement → approval by another person → payment
```
</details>

<details>
<summary><b>✅ Approvals (used by every sensitive action)</b></summary>

```mermaid
flowchart TD
  R[Request created<br/>amount + reason] --> P{Policy for this type}
  P -- none --> X[Refused: no approval policy]
  P --> L1[Level 1 approver]
  L1 -->|amount above level limit<br/>or always escalate| L2[Level 2 approver]
  L1 -->|within limit| H[Handler applies the change<br/>in the same transaction]
  L2 --> H
  H -->|handler fails| F[Recorded as failed · nothing applied]
  L1 & L2 -. "requester, or someone who already decided,<br/>or a guard (e.g. invoice recorder)" .-> D[Refused: separation of duties]
```
</details>

<details>
<summary><b>📦 Procurement: request → order → receipt → invoice → payment</b></summary>

```mermaid
flowchart LR
  PR[Purchase request] -->|dept head, 2nd level above limit| PO[Purchase order<br/>≤ approved amount · lines frozen]
  PO --> GR[Goods receipt<br/>not by the buyer · stock at order price]
  GR -->|outbox| L1[(Dr inventory / Cr goods received not invoiced)]
  GR --> INV{Supplier invoice<br/>3-way match}
  INV -->|qty > received| HOLDQ[Held · cannot be overridden]
  INV -->|price over tolerance| HOLDP[Held · override approval]
  INV -->|matched| AP[Approval · not by the recorder]
  HOLDP --> AP
  AP --> L2[(Dr GRNI ± price variance + input tax / Cr supplier payable)]
  AP --> PAY[Payment · not by the recorder] --> L3[(Dr supplier payable / Cr bank or till)]
```
</details>

<details>
<summary><b>🧑‍💼 Payroll</b></summary>

```mermaid
flowchart LR
  RS[Rule set drafted] -->|2 people approve| FR[Frozen rule set]
  FR --> RUN[Run calculated] --> VA[Attendance verified] --> RV[Reviewed] --> FV[Finance validated] --> MA[Management approved] --> PD[Paid]
  PD -->|outbox| GL[(Salary expense, withholdings, net pay)]
  RUN -. no active rule set .-> STOP[Refused: no payroll without approved rules]
```
</details>

<details>
<summary><b>⚖️ Legal obligations (no invented law)</b></summary>

```mermaid
flowchart LR
  EX[Example library<br/>topic + authority only] -->|import| DR[Draft · unverified]
  NEW[Company adds its own] --> DR
  DR -->|legal reviewer ≠ author<br/>writes the official citation| AC[Active · tracked]
  AC -->|wording changes| DR
  AC --> DUE[Reminders before due date] --> EV[Filing recorded with evidence<br/>immutable] --> AC
```
</details>

<details>
<summary><b>💾 Update and backup cycle</b></summary>

```mermaid
flowchart LR
  B[Back up<br/>pg_dump or ops/backup.sh] --> OFF[Copy off the server]
  B --> U[git pull · docker compose up -d --build]
  U --> MIG{Migrations at start<br/>one transaction each · advisory lock}
  MIG -->|ok| READY[/v1/readyz = ready/]
  MIG -->|fails| RB[Fully undone · API stays down<br/>go back to previous version]
  OFF --> DRILL[Monthly drill<br/>ops/verify-backup.sh]
```
</details>

---

## 📲 Installation

There are four kinds of installation. Pick the one that matches who you are.

| Who | What they install | Section |
|---|---|---|
| The person in charge of the server | The whole platform, once, on a Linux server | [1. Server](#1-server-once) |
| Staff (management, finance, HR, dispatch, support) | Nothing: they open the back office in a browser | [2. Staff](#2-staff-back-office-on-a-computer) |
| Customers, merchants, drivers | The app on their phone, from the browser | [3. Phones](#3-the-apps-on-a-phone) |
| Developers | The code on their computer | [4. Developers](#4-developers) |

For a first trial with a few known people, also read the [pilot guide](docs/pilot.md) (Arabic and French).

- **Android APK and iOS apps:** [`docs/mobile.md`](docs/mobile.md). Built by the **Mobile apps** workflow in GitHub Actions and published under **Releases**.
- **API description for app developers:** [`docs/openapi.json`](docs/openapi.json) (OpenAPI 3.1, generated from the code).
- **Smart assistant and the optional AI model:** [`docs/ai-assistant.md`](docs/ai-assistant.md).
- **Cloud instead of your own server** (Render + Neon; why not Firebase): [`docs/deploy-cloud.md`](docs/deploy-cloud.md) and [`render.yaml`](render.yaml).

### 1. Server (once)

**You need:**
- A Linux server with Docker and Docker Compose. 2 vCPU and 4 GB RAM is a reasonable start for a pilot; this has not been load-tested.
- A domain name whose DNS points to the server, with ports **80** and **443** open. Phones install the apps, and the driver app reads the position, only over **HTTPS**.
- `openssl`, and a place **off the server** for backups.

**Steps:**

```bash
# 1. get the code
git clone https://github.com/sheikhastyleboutique3-glitch/MISSOUBLIN-.git && cd MISSOUBLIN-

# 2. secrets (the server refuses weak or placeholder values). Keep a copy of DATA_ENC_KEY offline, apart from the backups.
cp .env.example .env
echo "DB_PASSWORD=$(openssl rand -hex 24)"   >> .env
echo "JWT_SECRET=$(openssl rand -hex 32)"    >> .env
echo "DATA_ENC_KEY=$(openssl rand -hex 32)"  >> .env

# 3. HTTPS: your domain, and keep the plain-HTTP site reachable from the server itself only
echo "DOMAIN=missoublin.example.dz"  >> .env
echo "WEB_PORT=127.0.0.1:8080"       >> .env

# 4. start everything: database, API, web pages and the HTTPS proxy (it obtains the certificate by itself)
docker compose --profile https up -d --build

# 5. create the company and the first owner account (works once only)
docker compose run --rm -e OWNER_EMAIL=you@company.dz -e OWNER_PASSWORD='at-least-12-characters' \
  -e COMPANY_NAME='MISSOUBLIN' api node dist/db/bootstrap-cli.js

# 6. check
curl -fsS https://missoublin.example.dz/v1/readyz      # {"status":"ready"}
```

7. Sign in at `https://<your domain>/` with the owner account and turn on two-step verification for it. Then work through "first things to configure" in [`docs/operations.md` § 3](docs/operations.md#3-first-installation): accountant set-up, approval limits, settings, SMS provider.
8. Schedule backups and copy them off the server: [`docs/operations.md` § 5](docs/operations.md#5-backups).

> [!NOTE]
> **Without a domain yet** (local network only): skip step 3 and run `docker compose up -d --build`. The site is then at `http://<server>:8080`. Computers can use the back office, but phones will not install the apps and the driver app cannot read the position.
>
> **With your own HTTPS proxy** instead of the bundled one: point it at port 8080 and set `REAL_IP_FROM` on the `web` service to the proxy's address. Otherwise every client looks like the proxy to the rate limits. See [`docs/operations.md` § 1](docs/operations.md#1-what-you-need).

### 2. Staff: back office on a computer

Nothing to install. Open `https://<your domain>/` in a recent Chrome, Edge, Firefox or Safari.

- The owner creates staff accounts and gives roles under **Users and roles**. Giving a role needs a second person's approval.
- Each person changes the first password and sets up two-step verification under **My account**, with an authenticator app on their phone.
- A forgotten staff password is never reset by SMS. An administrator with the account-recovery permission issues a single-use link, valid 24 hours, and hands it over in person.
- Every employee also has **My work**: clock in and out, leave, payslips, contract.

### 3. The apps on a phone

Each app is a web page that installs on the home screen like an app. Nothing is downloaded from a store.

| App | Address | For |
|---|---|---|
| 🛒 Customer | `https://<your domain>/shop/` | people who order |
| 🏪 Merchant | `https://<your domain>/merchant/` | shops and restaurants |
| 🛵 Driver | `https://<your domain>/driver/` | delivery drivers |

- **Android (Chrome):** open the address, then menu **⋮** → **Install app** (or **Add to home screen**).
- **iPhone (Safari):** open the address **in Safari**, then **Share** → **Add to Home Screen**. Open the right address first, because the iPhone saves the page you are on.
- The three apps are separate. One phone can have all three, and each keeps its own sign-in.
- **Customers** register with their phone number and confirm it with a 6-digit SMS code. This needs the SMS provider (see [What is missing](#-what-is-missing)); for a pilot, see [`docs/pilot.md`](docs/pilot.md).
- **Merchants and drivers** apply from their app and can work once the company approves them in the back office (**Merchants** or **Drivers** screen). The driver app asks for the position only after the driver allows it.
- **Forgotten password:** "Forgot password" in the app sends a code by SMS.

### 4. Developers

Needs Node.js 22. The tests need no database: they use PGlite (PostgreSQL in WebAssembly).

```bash
cd api && npm ci
npm test                 # all API tests
npm run typecheck
npm run i18n:check       # every error code translated in all 4 languages
npm run build

cd ../web && npm ci
npm run dev              # http://localhost:5173 (back office, /shop/, /merchant/, /driver/); forwards /v1 to the API on :3000
npm test && npm run typecheck && npm run i18n:check && npm run build
```

UI text is generated from `web/scripts/strings.py` (`python3 scripts/strings.py`); never edit the JSON files by hand. Read [`AGENTS.md`](AGENTS.md) before changing anything.

---

## ⚙️ Configuration

| Where | What |
|---|---|
| `.env` | `DB_PASSWORD`, `JWT_SECRET`, `DATA_ENC_KEY` (required; weak or placeholder values are refused), `DOMAIN` and `WEB_PORT` for HTTPS; `EDGE_NET` if its range is taken; `SMS_MODE`, `PILOT_PHONES`, `PILOT_ACK` for a pilot only; `TRUST_PROXY`, `SCHEDULER=off`, `PORT`. Each is explained in [`.env.example`](.env.example) and [`docs/operations.md`](docs/operations.md#2-secrets-env). |
| `PATCH /v1/settings/:key` | Validated business settings: time zone, VAT rate, delivery fee, minimum order, support windows, alert windows, loyalty rates, procurement tolerances, risk threshold, and the two-step requirement for staff. Each change needs a reason and is audited. |
| Approval policies | Levels, permissions and amount limits per request type, stored as data. Seeded values are **proposals**. |
| Posting mappings | The accountant chooses which account carries each business meaning, such as merchant payable or promotion expense. |
| `/v1/admin/workflow/jobs` | Turn scheduled jobs on or off and set their time. The job that posts to the ledger is **off** until finance enables it. |

---

## 🔄 Updates

```bash
mkdir -p backups && docker compose exec -T db pg_dump -U missoublin -Fc missoublin > backups/before-update.dump   # 1. always back up first
git pull                                        # 2. new version
docker compose up -d --build                    # 3. migrations run automatically, once, in order
curl -fsS http://localhost:3000/v1/readyz       # 4. confirm
```

- Migrations only go forward.
- A failing migration is completely undone, and the API does not start. Your data is unchanged, and you can return to the previous version.
- Going back after a *successful* update means restoring the backup from step 1.

Details: [`docs/operations.md` § 4](docs/operations.md#4-updating-to-a-new-version).

---

## 💾 Backups and restore

| Script | Does |
|---|---|
| [`ops/backup.sh`](ops/backup.sh) | Writes a time-stamped `pg_dump` with a `.sha256` checksum. It encrypts the file when `BACKUP_PASSPHRASE` is set, and can prune old backups. It refuses client tools whose version differs from the server. |
| [`ops/restore.sh`](ops/restore.sh) | Restores **only into an empty database**, after checking the checksum. |
| [`ops/verify-backup.sh`](ops/verify-backup.sh) | Restores into a temporary database, compares the row count of **every table** with the live one, and cleans up. This is your monthly restore drill. |

CI runs all three on PostgreSQL 16 on every change: 156 tables compared, for plain and encrypted backups. CI also confirms the scripts refuse a wrong passphrase, a damaged file, a non-empty target and mismatched tools.

> [!WARNING]
> Keep backups **off the server**, and keep `DATA_ENC_KEY` and the backup passphrase **apart from the backups**. Without `DATA_ENC_KEY`, encrypted fields can never be read again: national IDs, bank accounts and two-step secrets. Nightly dumps do not cover the hours between two backups. Point-in-time recovery is listed in [gaps](docs/gaps.md).

---

## 🛡️ Security model

- **Sign-in:**
  - 15-minute access tokens and 30-day rotating refresh tokens. Reuse of a refresh token ends every session of that user.
  - Lockout after 5 failures for 15 minutes. Lockout, refresh rotation and delivery-code attempts are counted atomically.
  - TOTP two-step verification with single-use recovery codes. It can be made mandatory for all staff.
  - Changing a password ends every session. Signing out ends that sign-in at once: its access token stops working immediately.
- **Customers** get no session until their phone number is verified. Registering again over an unverified number replaces the earlier claim, so a number cannot be squatted.
- **Authorization:** each service checks a named permission and its scope. Approvers act only within their scope (branch requests by a branch approver, others company-wide only), and nobody pays out what they asked for or approved. A test confirms that every route requires sign-in except a fixed, reviewed list of 16 public routes.
- **Data:**
  - Sensitive fields are encrypted with AES-256-GCM and masked unless the reader holds the matching permission. Every full view is audited.
  - The append-only tables refuse UPDATE, DELETE and TRUNCATE in the database.
- **Input:** strict validation on every DTO. Unknown fields are rejected, and arrays and amounts are bounded.
- **Start-up** refuses short, placeholder or low-variety secrets.

An independent review found **no high-severity issues**. Medium findings were fixed in Phase 9; the remaining items are listed with priorities in [`docs/gaps.md`](docs/gaps.md).

---

## 🧪 Testing and quality

| Check | Runs |
|---|---|
| 516 API tests in 37 files: unit, API and multi-step business chains | Every change, on PGlite |
| Mutation checks: every critical rule deliberately broken, to prove a test catches it | Each phase; listed in the PR descriptions |
| Type check, translation completeness, production build | Every change |
| Migrations, real server start, login, anonymous refusal, placeholder-secret refusal, pilot seed, pilot SMS refusal in production | Every change, real PostgreSQL 16 |
| Docker image: build, health check, login, non-root user | Every change |
| Whole stack with `docker compose --profile https`: HTTPS, HSTS, HTTP to HTTPS, app pages, rate limit not escapable with a forged address | Every change (certificate from Caddy's local authority, not a public one) |
| Back office and the three apps: 167 interface tests, 4-language text check, build; web container serving pages with security headers and forwarding to the real API | Every change |
| Backup, encrypted backup, restore, full verification, and four refusal cases | Every change, real PostgreSQL 16 |
| Load test, penetration test, restore on *your* server | **Not done.** See [gaps](docs/gaps.md). |

---

## 🧭 What is missing

The complete, prioritised list with owners is in **[`docs/gaps.md`](docs/gaps.md)**. The main items:

1. 🖥 **A pilot on real phones with real users**: the kit is ready in [`docs/pilot.md`](docs/pilot.md).
2. 📱 **SMS provider**, which customers need to verify their phone.
3. 📒 **Accountant set-up**: chart of accounts, posting mappings, VAT and tax treatment.
4. 🧑‍⚖️ **Legal review**: payroll rules, verification of compliance examples, approval limits.
5. 🔑 **Monitoring**, **off-site backups** and a **restore drill** on your server.
6. 💳 **Online payments** (CIB, Edahabia, BaridiMob) and push or e-mail notifications.

---

## 🗂️ Repository layout

```text
.
├── api/                     NestJS API
│   ├── src/
│   │   ├── modules/         domain modules (25)
│   │   ├── db/migrations/   numbered SQL migrations (applied in order, once)
│   │   ├── i18n/locales/    dz · ar · fr · en
│   │   ├── common/          auth guard, crypto, money, secrets, rate limit…
│   │   └── *.controllers.ts HTTP routes
│   ├── test/                vitest suites (PGlite)
│   └── scripts/check-i18n.mjs
├── web/                     back office and the customer, merchant and driver apps (React + Vite, served by nginx)
├── caddy/                   Caddyfile for the bundled HTTPS proxy
├── mobile/                  Android (Trusted Web Activity) and iOS (WKWebView) apps for /shop/, /merchant/, /driver/
├── render.yaml              Render Blueprint (API private, web public)
├── ops/                     backup.sh · restore.sh · verify-backup.sh · pilot-seed.mjs
├── docs/
│   ├── module-status.md     honest per-module status
│   ├── gaps.md              what is missing, prioritised
│   ├── operations.md        install · update · backup · restore
│   ├── pilot.md             pilot on real phones (Arabic and French)
│   ├── payroll-policy.md    how payroll rules are governed
│   ├── architecture.md · data-model.md · permissions-matrix.md · workflows.md · roadmap.md
│   ├── adr/                 architecture decisions
│   └── images/              banner and module map
├── docker-compose.yml
├── .env.example
└── AGENTS.md                rules for anyone (or any AI agent) changing this code
```

---

## 📜 Project rules

From [`AGENTS.md`](AGENTS.md):
- Permissions are always enforced on the server.
- No legal, tax or payroll values from memory. They are dated settings, reviewed by an expert.
- Financial and audit records are never edited or deleted; they are reversed.
- Every user-facing text goes through the four translation files.
- No secrets in code.
- No feature is announced as done without a test that proves it.

Brand colours: <img src="https://img.shields.io/badge/-%23006233-006233" alt="#006233"> <img src="https://img.shields.io/badge/-%23D21034-D21034" alt="#D21034"> <img src="https://img.shields.io/badge/-%23D49B2A-D49B2A" alt="#D49B2A"> <img src="https://img.shields.io/badge/-%231C2421-1C2421" alt="#1C2421">

The slogan «توصيل بالأمانة» is still to be confirmed, and the banner is a placeholder until the official logo is added.

> **Licence:** none has been chosen yet. Until one is added, all rights are reserved by the owner.
