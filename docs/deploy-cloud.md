# الإطلاق على الإنترنت: GitHub و Render و Neon و Firebase

باختصار، لكل خدمة دور مختلف:

| الخدمة | ما تستطيع فعله لـ MISSOUBLIN | ما لا تستطيع |
|---|---|---|
| **GitHub** | حفظ الكود، والفحوصات (CI)، وبناء تطبيقات الهاتف ونشرها في **Releases** | لا تشغّل الخادم: GitHub Pages يعرض صفحات ثابتة فقط، والمنظومة تحتاج خادماً وقاعدة بيانات |
| **Render** | تشغيل الخادم (API) وصفحات الويب، مع HTTPS تلقائي ونطاقك الخاص | الخطة المجانية لا تكفي (التفاصيل أدناه) |
| **Neon** | قاعدة بيانات PostgreSQL في السحابة، وفيها خطة مجانية | لا تشغّل الخادم |
| **Firebase** | لاحقاً: إشعارات الهاتف (FCM) | **لا يصلح لتشغيل هذه المنظومة** (التفاصيل أدناه) |

الطريق المقترح: **GitHub (الكود) + Neon (قاعدة البيانات) + Render (الخادم والموقع)**. أو خادم VPS واحد بـ Docker كما في `README.md`، وهو أبسط وأرخص غالباً ومختبر في CI.

> **ما تم التحقق منه:** ملف `render.yaml` صحيح الصياغة، والصور (Docker images) نفسها تُبنى وتعمل في CI. **لم يُنشر شيء فعلياً على Render أو Neon بعد.** أول نشر هو أول تجربة حقيقية.

---

## 1. Neon: قاعدة البيانات

1. أنشئ حساباً على <https://neon.tech>، ثم **New project**، واختر **PostgreSQL 16** ومنطقة قريبة (Europe، مثلاً Frankfurt).
2. من **Connection details** انسخ رابط الاتصال **المباشر** (Direct)، وليس الذي فيه `-pooler`. وتأكد أن في آخره `?sslmode=require`:
   `postgresql://user:password@ep-xxxx.eu-central-1.aws.neon.tech/neondb?sslmode=require`
3. هذا الرابط سرّ: لا تضعه في الكود ولا ترسله في محادثة.

## 2. Render: الخادم والموقع

1. أنشئ حساباً على <https://render.com> واربطه بـ GitHub.
2. **New ← Blueprint**، ثم اختر مستودع `MISSOUBLIN-`. يقرأ Render الملف `render.yaml` ويقترح خدمتين:
   - `missoublin-api`: الخادم. خدمة **خاصة** لا يصل إليها أحد من الإنترنت.
   - `missoublin-web`: الموقع والتطبيقات، ويمرّر `/v1` إلى الخادم.
3. يطلب Render قيمة `DATABASE_URL`: الصق رابط Neon. القيمتان `JWT_SECRET` و`DATA_ENC_KEY` تُولَّدان تلقائياً.
4. **Apply**. البناء الأول يأخذ بضع دقائق. الخادم يطبّق تحديثات قاعدة البيانات (migrations) وحده عند كل إقلاع.
5. **مهم جداً:** افتح `missoublin-api ← Environment`، وانسخ `DATA_ENC_KEY` واحفظه **خارج Render** في مكان آمن. بدونه لا يمكن قراءة البيانات المشفّرة أبداً، حتى من نسخة احتياطية.
6. **إنشاء حساب المالك** (مرة واحدة). من **Shell** في `missoublin-api`:
   ```bash
   OWNER_EMAIL=you@company.dz OWNER_PASSWORD='12-characters-at-least' node dist/db/bootstrap-cli.js
   ```
   أو من حاسوبك مباشرة على Neon (يحتاج Node.js 22):
   ```bash
   cd api && npm ci && npm run build
   DATABASE_URL='رابط-neon' OWNER_EMAIL=you@company.dz OWNER_PASSWORD='...' npm run bootstrap
   ```
7. **نطاقك:** في `missoublin-web ← Settings ← Custom Domains` أضف `missoublin.dz` (مثلاً)، وضع في إعدادات DNS عند مزوّد النطاق السجل الذي يعطيك إياه Render. شهادة HTTPS تأتي تلقائياً.
   بدون نطاق يعمل الموقع على `https://missoublin-web.onrender.com`.
8. افتح الموقع وادخل بحساب المالك. ثم أكمل «first things to configure» في `docs/operations.md` § 3.
9. **تطبيقات الهاتف:** شغّل **Mobile apps** في GitHub بعنوان الموقع (`docs/mobile.md`).

**التكلفة والقيود:**
- `render.yaml` يستعمل خطة **Starter** المدفوعة للخدمتين. السبب: الخدمة الخاصة والقرص (Disk) غير متوفرين في الخطة المجانية. الخطة المجانية أيضاً تُطفئ الخدمة بعد 15 دقيقة بلا زيارات، فتتوقف المهام المجدولة وتتأخر الصفحة الأولى. راجع الأسعار الحالية على موقع Render.
- **الملفات المرفوعة** (وثائق، صور منتجات) تُحفظ على قرص `files` (1 GB). انسخها احتياطياً، فـ Render لا ينسخ الأقراص خارج حسابك. الخادم يعمل كمستخدم `node` وليس root. إذا فشل رفع أول ملف بخطأ صلاحيات (`EACCES` في سجل `missoublin-api`)، فهذا هو السبب: أخبرني وأضبطه. لم يُجرَّب على أقراص Render.
- **النسخ الاحتياطي لقاعدة البيانات:** Neon يحتفظ بتاريخ قصير حسب خطتك (Point-in-time restore). خذ أيضاً نسخة دورية خارج Neon بـ `ops/backup.sh`، مع `DATABASE_URL` الخاص بـ Neon.
- **حدود محاولات الدخول:** `REAL_IP_FROM=10.0.0.0/8` يفترض أن وسطاء Render يضيفون عنوان الزبون في `X-Forwarded-For`. هذا لم يُتحقق منه على Render. إذا رأيت أن الجميع يُمنع معاً بعد 10 محاولات، فهذه الإعدادات هي السبب.
- خادم واحد فقط: لا تزد عدد النسخ (instances) في `missoublin-api`. حدود المحاولات والملفات لكل خادم (gap 17).

**التحديث:** كل دمج في `main` يُعيد Render بناءه ونشره تلقائياً (Auto-Deploy). خذ نسخة احتياطية قبل التحديثات الكبيرة.

## 3. Firebase: لماذا لا يصلح هنا

- **Firebase Hosting** يعرض صفحات ثابتة، ولا يمرّر `/v1` إلا إلى Cloud Functions أو Cloud Run من Google، لا إلى Render.
- **Firestore** قاعدة بيانات من نوع آخر. المنظومة مبنية على PostgreSQL، بالقيود المحاسبية والجداول التي لا تُعدَّل والمعاملات (transactions). نقلها إلى Firestore إعادة كتابة كاملة، وتضيّع هذه الضمانات.
- **ممكن لاحقاً:** استعمال **Firebase Cloud Messaging (FCM)** لإرسال إشعارات Push لتطبيقات الهاتف (gap 11 و28). هذا يحتاج مشروع Firebase منك، ولم يُبنَ بعد.
- بديل في عالم Google إذا أردته: Cloud Run للخادم والموقع، وCloud SQL أو Neon لقاعدة البيانات. لم يُجهَّز ولم يُختبر.

## 4. GitHub: ما يحدث تلقائياً

- كل تغيير: فحوصات CI (الخادم، والواجهة، وDocker، وHTTPS، والنسخ الاحتياطي).
- **Actions ← Mobile apps ← Run workflow**: يبني تطبيقات Android وiOS وينشرها في **Releases**.
- المستودع لا يحتوي أي سر. الأسرار مكانها Render (Environment) وGitHub (Secrets) و`.env` على خادمك.

---

## Résumé (FR)

- **GitHub** : code, CI, construction des applis (Releases). Ne fait pas tourner le serveur.
- **Neon** : base PostgreSQL 16. Utilisez l'URL *directe* (pas `-pooler`), avec `?sslmode=require`.
- **Render** : *New → Blueprint* avec ce dépôt (`render.yaml`). Collez l'URL Neon dans `DATABASE_URL`, sauvegardez `DATA_ENC_KEY` hors de Render, créez le compte propriétaire (Shell ou `npm run bootstrap` vers Neon), ajoutez votre domaine. Plan *Starter* nécessaire (service privé et disque). Pas encore testé sur Render.
- **Firebase** : ne convient pas pour héberger ce système (pas de PostgreSQL, Hosting ne relaie pas l'API vers Render). Utile plus tard pour les notifications push (FCM).
