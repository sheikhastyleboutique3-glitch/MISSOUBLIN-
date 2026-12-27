# معمارية MISSOUBLIN (Phase 0 - B)

> **ما بُني فعلاً (يُحدَّث مع الكود):** الواجهات هي React + Vite في `web/`: لوحة الإدارة، وتطبيقات ويب قابلة للتثبيت (PWA) للزبون والتاجر والسائق. تطبيقات الهاتف في `mobile/` غلاف لهذه الصفحات (Android: Trusted Web Activity؛ iOS: WKWebView)، وليست Expo. الأعمال المتكررة تعمل عبر مُجدول مدمج داخل الخادم (Phase 8a) بدل BullMQ/Redis. المساعدان قائمان على القواعد بلا نموذج لغوي، ولا يوجد pgvector ولا AI Gateway. وثائق OpenAPI لم تُبنَ بعد. HTTPS عبر Caddy المرفق أو Render. انظر [`gaps.md`](gaps.md).

**الطبقات المنفّذة:** Presentation (React web + PWA، وأغلفة Android/iOS) → nginx (أصل واحد، ترويسات أمان) → API (NestJS) → Authz (RBAC + نطاق الفرع/القسم/المالك) → الوحدات → PostgreSQL 16 ← المُجدول المدمج ← Integrations (ports/adapters: SMS، الملفات، المساعد). حول الكل: Audit.

## الطبقات (التصميم الأصلي)
Presentation (React web / PWA / Expo) → API (NestJS, OpenAPI) → Authz (RBAC + branch/department/owner scope) → Domain modules → Data (PostgreSQL + pgvector) ← Background (BullMQ) ← Integrations (ports/adapters) ← AI Gateway. حول الكل: Audit + Monitoring.

## الوحدات (حدود مستقلة، تتواصل بواجهات داخلية وأحداث outbox)
| المجال | الوحدات |
|---|---|
| Core | identity, org (شركة/فروع/أقسام), audit, config, i18n, approvals, workflow, notifications, files |
| Commerce | customers, merchants, catalog, cart, orders, payments, promotions |
| Logistics | drivers, dispatch, parcels/tracking, fleet, warehouses, inventory |
| Service | crm, support (chat/tickets), contact-center |
| People | hr, recruitment, attendance, leave, payroll |
| Finance | accounting (قيد مزدوج), treasury, settlements (تاجر/موصّل), procurement, suppliers |
| Corporate | contracts, assets, legal/compliance, risk, internal-audit, it-service |
| Growth | marketing, loyalty (ledger), subscriptions |
| Intelligence | bi, executive, ai, fraud-monitoring |
| Platform | integrations, api-management, system-monitoring |

## قواعد العلاقات بين الوحدات
- لا وحدة تقرأ جداول وحدة أخرى مباشرة؛ تستعمل واجهتها الداخلية أو الأحداث.
- الأحداث عبر outbox (نفس معاملة قاعدة البيانات) لضمان عدم ضياعها.
- المال: orders → payments → accounting يمر دائماً بحدث + قيد مزدوج متوازن.
- موافقات حساسة: كل الوحدات تطلب من approvals ولا تنفذ بنفسها.
- AI يستدعي الوحدات عبر Tools بصلاحيات المستخدم.

## تدفق الصلاحيات
طلب → مصادقة → تحميل الأدوار والنطاق (فرع/قسم/مالك) → فحص permission في الخادم → تنفيذ → سجل تدقيق. الإخفاء في الواجهة للراحة فقط.
