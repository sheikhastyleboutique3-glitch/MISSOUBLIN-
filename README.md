<p align="center">
  <img src="docs/images/banner.svg" alt="MISSOUBLIN — المسبلين · توصيل بالأمانة" width="100%">
</p>

<p align="center">
  <a href="https://github.com/sheikhastyleboutique3-glitch/MISSOUBLIN-/actions/workflows/ci.yml"><img src="https://github.com/sheikhastyleboutique3-glitch/MISSOUBLIN-/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/sheikhastyleboutique3-glitch/MISSOUBLIN-/actions/workflows/mobile.yml"><img src="https://github.com/sheikhastyleboutique3-glitch/MISSOUBLIN-/actions/workflows/mobile.yml/badge.svg" alt="Mobile apps"></a>
  <img src="https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white" alt="NestJS 12">
  <img src="https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=black" alt="React + Vite">
  <img src="https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql&logoColor=white" alt="PostgreSQL 16">
  <img src="https://img.shields.io/badge/Android%20%C2%B7%20iOS%20%C2%B7%20PWA-apps-006233" alt="Android, iOS, PWA">
  <img src="https://img.shields.io/badge/languages-dz%20%C2%B7%20ar%20%C2%B7%20fr%20%C2%B7%20en-D49B2A" alt="4 languages">
  <img src="https://img.shields.io/badge/tests-589%20API%20%2B%20195%20UI-3ddc84" alt="tests">
  <img src="https://img.shields.io/badge/status-ready%20for%20a%20pilot-D21034" alt="Status: ready for a pilot">
</p>

<p align="center">
  <b>One self-hosted platform to run an Algerian delivery marketplace and the company behind it.</b><br>
  Marketplace · delivery · customer service · smart assistant · HR &amp; payroll · double-entry accounting · procurement · stock · contracts, risk, audit and IT.
</p>

<p align="center">
  <a href="#-بالعربية">العربية</a> ·
  <a href="#-screens">Screens</a> ·
  <a href="#-whats-new">What's new</a> ·
  <a href="#-features">Features</a> ·
  <a href="#-workflows">Workflows</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-installation">Installation</a> ·
  <a href="#-status-said-plainly">Status</a>
</p>

---

<div dir="rtl">

## 🇩🇿 بالعربية

**MISSOUBLIN (المسبلين)** منظومة جزائرية كاملة تُستضاف على خادمك. الكود والبيانات ملكك، ولا ارتباط بمزوّد واحد.

| التطبيق | لمن | أين |
|---|---|---|
| 🧭 **لوحة الإدارة** | الإدارة، المالية، الموارد البشرية، الإسناد، الدعم | `https://نطاقك/` على الحاسوب |
| 🛒 **تطبيق الزبون** | من يطلب | `/shop/` على الهاتف، أو ملف APK |
| 🏪 **تطبيق التاجر** | المطاعم والمحلات | `/merchant/` على الهاتف، أو ملف APK |
| 🛵 **تطبيق السائق** | الليفرورات | `/driver/` على الهاتف، أو ملف APK |

**أهم ما فيها:**
- **مساعد ذكي** يحلل بياناتك: مؤشر صحة النشاط، وتنبيهات قبل أن تكبر المشكلة، واقتراحات، وتقارير لحظية، وسؤال بلغتك. لا يخترع أرقاماً: كل رقم محسوب من بياناتك.
- **طلب كامل:** من سلة الزبون إلى قبول التاجر، وإسناد السائق، والتسليم برمز من 4 أرقام، والدفع عند الاستلام، ثم القيود المحاسبية وتسوية التاجر والسائق.
- **محادثة مباشرة:** الزبون والتاجر والسائق يكتبون من شاشة المساعدة (المساعد الآلي يجيب الزبون أولاً)، والموظفون يردّون من شاشة «المحادثة المباشرة» في لوحة الإدارة.
- **إشعارات على الهاتف**، وصوت عند طلب جديد، وفتح التطبيق بدون إنترنت، وطريق السائق على الخريطة.
- **إدارة الشركة:** الموظفون والعقود والحضور والعطل والرواتب، والمحاسبة بالقيد المزدوج، والمشتريات، والمخزون، والعقود والأصول، والمخاطر والتدقيق، والدعم التقني.
- **أمان:** كل صلاحية تُفحص في الخادم، والموافقات تحتاج شخصاً آخر، والسجلات المالية لا تُحذف ولا تُعدَّل، والبيانات الحساسة مشفّرة.
- **أربع لغات:** الدارجة، والعربية، والفرنسية، والإنجليزية، مع اتجاه من اليمين لليسار.
- **لا قيم قانونية أو ضريبية من الذاكرة:** كل نسبة يُدخلها المختص.

**الحالة:** جاهزة لتجربة صغيرة ([دليل التجربة](docs/pilot.md)). لم تُجرَّب بعد على هاتف حقيقي مع مستخدمين حقيقيين. قبل الزبائن الحقيقيين: مزوّد SMS، ونطاق بـ HTTPS، ونسخ احتياطية خارج الخادم، والقيم القانونية من مختص ([القائمة](docs/gaps.md)).

**التثبيت باختصار:** خادم Linux عليه Docker ونطاق ← `cp .env.example .env` وتوليد الأسرار ← `docker compose --profile https up -d --build` ← إنشاء حساب المالك. التفاصيل في [Installation](#-installation)، والسحابة (Render + Neon) في [docs/deploy-cloud.md](docs/deploy-cloud.md)، وملفات APK وiOS في [docs/mobile.md](docs/mobile.md).

</div>

---

## 📸 Screens

Real screenshots of the built apps, taken in a headless browser against the real API with made-up demo data (`api/scripts/demo-server.mjs`). Phones were simulated at 390 × 844; no real phone has been used yet.

<table>
  <tr>
    <td width="66%"><img src="docs/images/screens/backoffice-dashboard.png" alt="Back office: smart assistant with the health score, alerts, suggestions and live reports, in Darija"></td>
    <td width="34%"><img src="docs/images/screens/merchant-orders.png" alt="Merchant app on a phone: the shop's own smart assistant and incoming orders"></td>
  </tr>
  <tr>
    <td><sub><b>Back office · smart assistant</b> (Darija, right to left): health score 91, alerts, estimates and the busiest hour, computed from the company's own data.</sub></td>
    <td><sub><b>Merchant app</b>: the shop's own assistant, new orders, sound and push.</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td width="34%"><img src="docs/images/screens/driver-work.png" alt="Driver app on a phone: jobs with pick-up and delivery addresses and directions"></td>
    <td width="33%"><img src="docs/images/screens/shop-home.png" alt="Customer app on a phone, in Darija"></td>
    <td width="33%"><img src="docs/images/screens/shop-home-fr.png" alt="Customer app on a phone, in French"></td>
  </tr>
  <tr>
    <td><sub><b>Driver app</b>: jobs, directions, parcel number typed from the parcel, collect cash on delivery.</sub></td>
    <td><sub><b>Customer app</b> (Darija): shops by category and search.</sub></td>
    <td><sub><b>Customer app</b> (French): the same screen in another language.</sub></td>
  </tr>
</table>

<details>
<summary><b>More screens (back office)</b></summary>

| | |
|---|---|
| <img src="docs/images/screens/backoffice-dashboard-fr.png" alt="Dashboard in French"> | <img src="docs/images/screens/backoffice-dispatch.png" alt="Dispatch board"> |
| Dashboard and assistant in French | Dispatch: orders waiting for a driver, drivers on duty, failed deliveries |
| <img src="docs/images/screens/backoffice-orders-fr.png" alt="Orders list"> | <img src="docs/images/screens/backoffice-inventory.png" alt="Stock screen"> |
| Orders with filters and paging | Stock: below minimum, items, warehouses, receive, issue, transfer, adjust |
</details>

---

## 🆕 What's new

The latest work, newest first. Every item is merged into `main` with CI green.

| | Change | Pull request |
|---|---|---|
| 📚 | **Contract clause library**: approved standard wording copied into draft contracts; later changes never touch signed ones. | #77 |
| 🧩 | **IT problem management**: one problem behind repeated incidents, a workaround shown on each incident, the root cause sent to every open one. | #76 |
| 🇩🇿 | **Algeria pack**: sourced proposals (VAT 19 %, Friday–Saturday rest, fixed holidays, draft CNAS + IRG payroll with abatement, exemption and smoothing), applied only item by item with a reason. Still to be confirmed by an accountant. | #75 |
| 📜 | **Policies for chosen departments**: only their staff are asked, counted and reminded. | #74 |
| 📈 | **Day-by-day chart, orders by wilaya and CSV downloads** on the dashboard. | #73 |
| 📊 | **Dashboard compared with the period before**: each period figure shows its previous value and the change (percent, or points for rates); nothing invented from zero. | #72 |
| 🌐 | **One language downloaded at a time**: about 30 KB instead of about 125 KB of words on a phone. | #71 |
| 🔌 | **Database pool settings** and pool use on the monitoring page; a request no longer waits forever for a connection. | #70 |
| 💬 | **Live chat screens**: customers, merchants and drivers chat from Help (the customer's assistant answers first); the back office has a chat console with claim, internal notes, escalation, transfer, ticket and close. | #69 |
| 🍪 | **Sign-in tokens in httpOnly cookies**: page scripts can never read the refresh token; one cookie per app. | #67 |
| 🪣 | **Files in S3-compatible storage** (AWS S3, R2, B2, Scaleway, OVH, MinIO), checked against a real server in CI. | #67 |
| 📈 | **Monitoring**: Prometheus metrics with its own token, and an optional Uptime Kuma for up/down alerts. | #66 |
| ⏪ | **Point-in-time recovery**: WAL archiving, base backups and restore to any minute; a drill runs in CI. | #66 |
| 🔔 | **Push notifications to phones** (Web Push, no Firebase account): new order, new job, order progress. | #65 |
| 📦 | **Dependency updates**: NestJS 12, Node 26, nginx 1.31, Android Gradle plugin 9. | #64 |
| 🗺 | **Driver directions**, **apps open offline**, **shared rate limits** for several servers, **load test** in CI. | #63 |
| 🏬 | **Stock screen** in the back office, and **paging** for every long list. | #62 |
| 🗄 | **Restricted database role**, **encryption key change**, **OpenAPI description**, Google Play bundle. | #60 |
| ✦ | **Smart assistant**: health score, alerts, suggestions, live reports, questions; optional checked AI model. | #59 |
| 📱 | **Android and iOS apps** built by GitHub Actions; **Render + Neon** deployment. | #42 |

---

## ✨ Features

### The four apps

| 🧭 Back office | 🛒 Customer | 🏪 Merchant | 🛵 Driver |
|---|---|---|---|
| Dashboard and smart assistant | Register with a phone code | Apply to sell, then approval | Apply, then approval |
| Approvals inbox (two people for anything sensitive) | Shops by category, search | Incoming orders, sound and push | Go online or offline |
| Orders, dispatch, drivers, merchants | Cart, coupon, cash on delivery | Accept, refuse with a reason, preparing, ready | Accept or decline a job |
| Support tickets with attachments, CRM | Order tracking and delivery code | Menu, prices, options, stock, pictures | Pick up by the number written on the parcel |
| Employees, contracts, time, leave, recruitment, payroll | Rating, help requests with photos | Shop's own smart assistant | Deliver with the customer's 4-digit code |
| Accounting, tills, bank matching, settlements | Loyalty points and vouchers | Branches open or paused | Directions in the phone's maps app |
| Procurement, stock, contracts and assets | Saved addresses | Settlements | Cash held, earnings, settlements |
| Policies, risks, internal audit, IT desk, coupons, jobs | Push notifications | Help requests | Push notifications |
| "My work" for every employee | Opens without a connection | Opens without a connection | Opens without a connection |

All four apps run in the browser and install on the home screen; Android APKs and iOS apps wrap the same pages ([docs/mobile.md](docs/mobile.md)).

### ✦ Smart assistant

```mermaid
flowchart LR
  D[(Your own data<br/>orders · delivery · stock · support · finance)] --> S[Statistics with evidence rules<br/>no card without enough data]
  S --> C[Cards: alerts · suggestions · live reports · notes]
  S --> H[Health score 0–100<br/>weighted, factors shown]
  C --> P{Permissions of the reader}
  H --> P
  P --> UI[Panel in the back office<br/>and in the merchant app]
  Q[Question in your language] --> R[Rules pick the matching cards]
  R --> A[Answer]
  R -. optional, off by default .-> L[Language model rephrases the same facts]
  L --> V{Every number in the facts?}
  V -- yes --> A
  V -- no --> R
```

- Compares the last 7 days with the 7 before, finds the busiest hour, estimates the next week from the last four (with its range, called an estimate), spots stock running out, a jump in cancellations, slow acceptance, waiting orders, ratings, overdue tickets and blocked accounting.
- **Never invents a figure.** A card appears only with enough data; there is no promised uplift; a language model, if switched on, only rephrases and its answer is refused if any number is not in the facts. Details: [docs/ai-assistant.md](docs/ai-assistant.md).

### Company management

| Domain | What it does |
|---|---|
| 💰 **Finance** | Double-entry ledger enforced by the database; periods that close in order; accounting events from orders, payroll and receipts; tills; bank import and matching; merchant and driver settlements from ledger lines; refund payouts. |
| 👥 **People** | Employees with encrypted national ID and bank details; contracts; shifts, attendance and corrections; leave ledger; recruitment with CVs; payroll from approved, frozen rule sets with separate verification, validation, approval and payment; payslips. |
| 📦 **Procurement and stock** | Suppliers; purchase requests with two levels; orders within the approved amount; goods receipts; three-way-match invoices with holds; payments; FEFO stock lots, transfers, counts and adjustments by approval. |
| ⚖ **Governance** | Contracts with versions; fixed assets; legal obligations that need a reviewer's citation; policies with acknowledgment and reminders; risk register and heat map; internal audit; IT tickets, service targets and change control. |
| 🧭 **Platform** | 127 permissions, 46 default roles, scopes by branch and department; approvals engine with levels, limits and guards; immutable audit trail; validated settings; scheduler with reminders and retries; notifications in the app and by push. |

---

## 🔁 Workflows

<details open>
<summary><b>🛵 A customer order, from the cart to the books</b></summary>

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant API as MISSOUBLIN API
  actor M as Merchant
  actor Dsp as Dispatcher
  actor D as Driver
  actor Acc as Accountant
  C->>API: checkout (cash on delivery, optional coupon)
  Note over API: prices from the database · stock reserved · coupon counted atomically · idempotent
  API-->>M: 🔔 "New order" (in the app, sound, push)
  M->>API: accept → preparing → ready
  API-->>C: 🔔 "Accepted"
  Dsp->>API: assign (automatic ranking or manual with a reason)
  API-->>D: 🔔 "New job"
  D->>API: accept · pick up by typing the parcel number
  API-->>C: 🔔 "On the way" (with the delivery code)
  D->>API: deliver with the customer's 4-digit code
  Note over API: cash collected · order completed · accounting event queued
  Acc->>API: post the event (or the scheduled job does)
  Note over API: Dr cash with drivers · Cr merchant payable, commission, delivery, tax
  D->>API: hand the cash in at the till
  Acc->>API: merchant and driver settlements → approved by another person → paid
```
</details>

<details>
<summary><b>📦 Order status</b></summary>

```mermaid
stateDiagram-v2
  [*] --> pending: customer checks out
  pending --> accepted: merchant accepts
  pending --> rejected: merchant refuses (reason)
  pending --> cancelled: customer or staff
  accepted --> preparing
  preparing --> ready
  ready --> out_for_delivery: driver picks up (parcel number)
  out_for_delivery --> delivered: customer's 4-digit code
  out_for_delivery --> delivery_failed: driver reports (reason)
  delivery_failed --> ready: back to the merchant
  delivered --> completed
  rejected --> [*]: stock and coupon given back
  cancelled --> [*]: stock and coupon given back
  completed --> [*]
```
</details>

<details>
<summary><b>✅ Approvals (every sensitive action)</b></summary>

```mermaid
flowchart TD
  R[Request with amount and reason] --> P{Policy for this type}
  P -- none --> X[Refused: no approval policy]
  P --> S{Approver's scope covers it?<br/>branch or company}
  S -- no --> X2[Refused]
  S --> L1[Level 1 approver]
  L1 -->|above the level limit<br/>or always escalate| L2[Level 2 approver]
  L1 -->|within the limit| H[Change applied in the same transaction]
  L2 --> H
  H -->|handler fails| F[Recorded as failed · nothing applied]
  L1 & L2 -. requester, someone who already decided, or a guard .-> D[Refused: separation of duties]
  H --> PAY[Paying out: never by whoever asked for or approved it]
```
</details>

<details>
<summary><b>🔔 Notifications and push</b></summary>

```mermaid
flowchart LR
  E[Business event<br/>new order · new job · order progress · reminders] --> N[(Inbox notification<br/>in the person's language)]
  N --> APP[Shown in the app]
  N --> W[Push sender<br/>claims each once · several servers safe]
  W --> ENC[Encrypted for that phone only<br/>RFC 8291 · signed VAPID]
  ENC --> PS{{Push service<br/>FCM · Apple · Mozilla only}}
  PS --> PH[📱 Phone notification → opens the right app]
  PS -. device gone .-> DEL[Device removed]
```
</details>

<details>
<summary><b>📦 Procurement: request → order → receipt → invoice → payment</b></summary>

```mermaid
flowchart LR
  PR[Purchase request] -->|department head · 2nd level above limit| PO[Purchase order<br/>within approved amount]
  PO --> GR[Goods receipt<br/>not by the buyer]
  GR --> INV{Supplier invoice<br/>3-way match}
  INV -->|more than received| HOLDQ[Held · cannot be overridden]
  INV -->|price over tolerance| HOLDP[Held · override approval]
  INV -->|matched| AP[Approval · not by the recorder]
  HOLDP --> AP
  AP --> PAY[Payment · not by the recorder or approver]
```
</details>

<details>
<summary><b>🧑‍💼 Payroll</b></summary>

```mermaid
flowchart LR
  RS[Rule set drafted by HR<br/>values from a specialist] -->|2 people approve| FR[Frozen rule set]
  FR --> RUN[Run calculated] --> VA[Attendance verified] --> RV[Reviewed] --> FV[Finance validated] --> MA[Management approved] --> PD[Paid · payslips released]
  RUN -. no approved rule set .-> STOP[Refused: no payroll without approved rules]
```
</details>

<details>
<summary><b>🚀 From a change to the phones: CI, releases and deployment</b></summary>

```mermaid
flowchart LR
  PRq[Pull request] --> CI{CI}
  CI --> T1[589 API tests · 195 UI tests · types · 4 languages · OpenAPI up to date · npm audit]
  CI --> T2[Real PostgreSQL 16: migrations · server · restricted role · key change · load test · backups · point-in-time drill]
  CI --> T3[Docker images · whole stack with HTTPS · cookies · object storage]
  CI --> T4[Android APK + AAB · iOS build]
  T1 & T2 & T3 & T4 --> MRG[Squash merge to main]
  MRG --> RND[Render auto-deploys<br/>or: git pull && docker compose up -d --build]
  MRG --> REL[Actions → Mobile apps → Releases<br/>APK for Android · iOS for the simulator]
```
</details>

<details>
<summary><b>💾 Backups and recovery</b></summary>

```mermaid
flowchart LR
  DB[(PostgreSQL)] -->|nightly| DUMP[pg_dump · checksum · optional encryption]
  DB -->|every change, ≤ 5 min| WAL[WAL archive]
  DB -->|daily or weekly| BASE[Base backup]
  FILES[(Files volume or bucket)] --> FT[Files archive]
  DUMP & WAL & BASE & FT --> OFF[Copy OFF the server]
  OFF --> R1[Restore a dump into an empty database]
  OFF --> R2[Restore to any minute]
  R1 & R2 --> DRILL[Monthly drill: verify-backup.sh · pitr-drill.sh]
```
</details>

More: [docs/workflows.md](docs/workflows.md).

---

## 🏗 Architecture

```mermaid
flowchart LR
  subgraph Phones["📱 Phones"]
    PWA[Installed web apps<br/>shop · merchant · driver]
    AND[Android APK<br/>Trusted Web Activity]
    IOS[iOS app<br/>WKWebView]
  end
  PC[🖥 Back office<br/>browser]
  CADDY[Caddy · HTTPS<br/>automatic certificate]
  NGINX[nginx · one origin<br/>security headers · offline worker]
  subgraph API["MISSOUBLIN API · NestJS 12"]
    G[Guards: session · MFA policy · rate limit · paging]
    Z[Permission + branch/department scope]
    MOD[27 domain modules]
    APR[Approvals engine]
    INS[Smart assistant]
    OUT[Finance outbox]
    SCH[Scheduler · reminders · retries]
    PUSH[Push sender]
    AUD[Audit trail]
  end
  DB[(PostgreSQL 16<br/>constraints · triggers · append-only)]
  FS[(Files: volume or S3)]
  EXT[[SMS · payments · AI model · e-mail]]:::opt
  PWA & AND & IOS & PC --> CADDY --> NGINX --> G --> Z --> MOD
  MOD --> APR & INS & OUT & AUD & PUSH
  SCH --> MOD
  MOD --> DB
  MOD --> FS
  PUSH --> PSV{{Push services}}
  MOD -. ports and adapters .-> EXT
  MON[Prometheus · Uptime Kuma] -. /v1/metrics · /v1/readyz .-> NGINX
  classDef opt stroke-dasharray: 5 5,stroke:#D49B2A,color:#8a6a1c;
```

- **One deployable, many modules** (a modular monolith). Modules call each other's services, never each other's tables.
- **The database enforces rules too**: balanced entries, append-only money and audit tables, frozen documents, CHECK constraints. The running server can use a role that cannot remove them.
- **Integrations are ports** with adapters that **fail loudly** when not configured: SMS, files, AI model, push. Nothing is simulated in production.
- **Tech:** NestJS 12, PostgreSQL 16, React + Vite, nginx, Caddy, Docker Compose; no Redis, no queue, no external cloud required.

<details>
<summary><b>Module map</b></summary>
<p align="center"><img src="docs/images/modules.svg" alt="Module map" width="100%"></p>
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

## ⚙ Configuration

Everything is set in `.env` (explained line by line in [`.env.example`](.env.example) and [`docs/operations.md`](docs/operations.md)). Business values (fees, VAT, limits, loyalty) are **settings** changed in the back office with a reason, and audited.

| Group | Variables | Default |
|---|---|---|
| 🔑 Secrets (required) | `DB_PASSWORD`, `JWT_SECRET`, `DATA_ENC_KEY` | refused if weak or a placeholder |
| 🌐 HTTPS | `DOMAIN`, `WEB_PORT`, `EDGE_NET`, `COOKIE_SECURE` | off until `--profile https` |
| 🗄 Database | `APP_DATABASE_URL` (restricted role), `PG_ARCHIVE_MODE` (point-in-time recovery) | owner role · archiving off |
| 📁 Files | `FILES_STORE=s3`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PATH_STYLE` | encrypted `files` volume |
| 🔔 Push | `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_SUBJECT` | off |
| ✦ AI model | `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, `LLM_TIMEOUT_MS` + setting `insights.ai_enabled` | off (statistics and rules only) |
| 📱 SMS | `SMS_MODE`, `PILOT_PHONES`, `PILOT_ACK` | no provider (pilot mode logs codes for listed numbers only) |
| 🚦 Limits | `RATE_LIMIT_STORE`, `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_AUTH_PER_MINUTE` | memory · 300 · 10 |
| 📈 Monitoring | `METRICS_TOKEN`, `--profile monitoring` | off |
| 🤖 Android | `ANDROID_CERT_SHA256` | no app links |

---

## 🔄 Updates

```bash
mkdir -p backups && docker compose exec -T db pg_dump -U missoublin -Fc missoublin > backups/before-update.dump   # 1. back up first
git pull                                        # 2. new version
docker compose --profile https up -d --build    # 3. migrations run automatically, once, in order
curl -fsS https://<your domain>/v1/readyz       # 4. check
```

Migrations only go forward. A failing migration is undone completely and the API does not start: your data is unchanged. On Render every merge to `main` deploys by itself.

---

## 💾 Backups and recovery

| Tool | Does |
|---|---|
| [`ops/backup.sh`](ops/backup.sh) | Time-stamped dump with checksum, optional encryption, files archive, pruning. |
| [`ops/restore.sh`](ops/restore.sh) | Restores **only into an empty database**, after checking the checksum. |
| [`ops/verify-backup.sh`](ops/verify-backup.sh) | Restores into a temporary database and compares the row count of every table: the monthly drill. |
| [`ops/base-backup.sh`](ops/base-backup.sh) · [`ops/pitr-restore.sh`](ops/pitr-restore.sh) · [`ops/pitr-drill.sh`](ops/pitr-drill.sh) | Point-in-time recovery: restore the database as it was at any minute. |
| `npm run key:rotate` | Changes `DATA_ENC_KEY`: re-encrypts every protected value and file, all or nothing. |

> [!WARNING]
> Keep backups **off the server**, and keep `DATA_ENC_KEY` and the backup passphrase **apart from the backups**. Without `DATA_ENC_KEY` the encrypted fields (national IDs, bank accounts, two-step secrets, files) can never be read again.

---

## 🛡 Security model

- **Sign-in:** 15-minute access tokens; 30-day rotating refresh tokens kept in an **httpOnly, SameSite=Strict cookie per app**, which page scripts cannot read. Reusing an old token ends every sign-in of that person. Signing out, a password change, a reset or a suspension stops access at once. Lock-out after 5 failures. Two-step verification (TOTP) with recovery codes, mandatory for staff if management wants.
- **Authorization:** every action checks a named permission and its scope (company, branch, department) on the server. Approvers act only within their scope. Nobody approves their own request, and nobody pays out what they asked for or approved. Every route needs a sign-in except a reviewed list of 17 public ones (checked by a test).
- **Data:** sensitive fields and every file are encrypted (AES-256-GCM); money, payroll, settlement and audit tables are append-only in the database; the running server can use a role that cannot remove those protections.
- **Web:** strict content policy, no framing, no sniffing, no referrer, HSTS, one origin; push links open only pages of this site; push only to real push services; object storage over https.
- **Input:** every request body validated, unknown fields refused, amounts and lists bounded, paging header sanitised.
- **Start-up:** refuses weak secrets and half-configured integrations.

---

## 🧪 Quality

| Check | When |
|---|---|
| **589 API tests** (47 files) and **195 interface tests** (23 files) | every change |
| Mutation checks: each critical rule broken on purpose to prove a test catches it | every feature |
| Types, translations complete in 4 languages (526 API + 2,362 UI texts), OpenAPI up to date, `npm audit` | every change |
| Real PostgreSQL 16: migrations, server start, restricted role, key change, 20-user load test, backups, point-in-time drill | every change |
| Docker images; the whole stack with HTTPS, cookies, rate limits; object storage against a real S3 server | every change |
| Android APK and AAB, iOS build | every change to `mobile/` |
| Real phones, real users, penetration test | **not done yet** |

Measured in CI (near-empty database, CI machine, not your server): 20 users for 20 seconds → about 590 requests per second, 0 errors, 95% answered under 0.13 s.

---

## 🚦 Status, said plainly

> [!IMPORTANT]
> **Ready for a small pilot; not yet for real customers and money.** Every screen exists and is tested automatically, but none has been used on a real phone by real people. Before going live: an SMS provider, a domain with HTTPS, backups off the server, and legal and tax values from specialists ([docs/gaps.md](docs/gaps.md)).

| Area | State |
|---|---|
| Back office, customer, merchant and driver apps | ✅ Built and tested · 🟡 not tried on real phones |
| Smart assistant | ✅ Statistics and rules · 🟡 AI model optional, not tried with a real provider |
| Android / iOS | ✅ APK and iOS simulator builds in CI · 🟡 no signed iOS build (needs an Apple account) |
| Push, offline, directions | ✅ Built · 🟡 push not yet received on a real phone |
| HTTPS, monitoring, backups, point-in-time recovery, object storage | ✅ Built and tested in CI · 🟡 not yet on your server or domain |
| SMS, online payments (CIB, Edahabia, BaridiMob), e-mail | 🔌 Need providers. Nothing is simulated. |
| VAT, payroll rules, compliance texts, approval limits, chart of accounts | 🧑‍⚖ Waiting for the accountant and the legal reviewer. Defaults are 0 or off. |

Per-module details: [docs/module-status.md](docs/module-status.md).

---

## 🧭 What is missing

Most open items are decisions or accounts only you can provide:

1. 📱 **SMS provider** (customers verify their phone by SMS).
2. 🌐 **Server and domain** (or Render + Neon), then the first pilot with real people ([docs/pilot.md](docs/pilot.md)).
3. 📒 **Accountant**: chart of accounts, posting mappings, opening balances.
4. 🧑‍⚖ **Legal review**: VAT, payroll rules, compliance texts, approval limits.
5. 🍏 **Apple Developer and Google Play accounts** for store releases.
6. 💳 **Online payments** and **e-mail** providers.

The complete prioritised list: [docs/gaps.md](docs/gaps.md).

---

## 🗂 Repository layout

```
.
├── api/                     NestJS API · 27 modules · 33 migrations · tests on PGlite
│   ├── src/modules/         commerce, logistics, finance, people, procurement, corporate, insights, notifications…
│   ├── scripts/             demo-server.mjs (made-up data, for screenshots and trying the screens)
│   └── test/                589 tests
├── web/                     back office + customer, merchant and driver apps (React + Vite, nginx)
│   ├── public/sw.js         offline shell and push notifications
│   └── src/__tests__/       195 interface tests
├── mobile/                  Android (Trusted Web Activity) and iOS (WKWebView) apps
├── caddy/                   HTTPS proxy configuration
├── ops/                     backups, restore, point-in-time recovery, pilot seed, load test
├── docs/                    operations, mobile, cloud, pilot, AI assistant, gaps, module status, OpenAPI, ADRs
├── docker-compose.yml       db · api · web · caddy (https) · uptime (monitoring)
└── render.yaml              Render blueprint (API private, web public)
```

---

## 📜 Project rules

From [`AGENTS.md`](AGENTS.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md):

- Permissions are enforced on the server; screens only hide what you cannot use.
- No legal, tax or payroll value from memory: dated settings, set by a specialist.
- Financial and audit records are never edited or deleted, only reversed.
- Every UI text in Darija, Arabic, French and English.
- No secrets in the code. No feature is "done" without a test that proves it.
- Brand colours: `#006233` `#D21034` `#D49B2A` `#1C2421`.

Security issues: please report privately ([SECURITY.md](SECURITY.md)).
