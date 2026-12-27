# دليل التجربة (Pilot) — Guide du pilote

> **للتجربة فقط، مع مجموعة صغيرة معروفة (حتى 50 رقماً).** لا تستعمل هذا مع زبائن حقيقيين أو أموال حقيقية.
> Pour un petit groupe connu uniquement (50 numéros au plus). Pas de vrais clients, pas d'argent réel.

**ما تم اختباره وما لم يُختبر:** سكربت الحسابات التجريبية ووضع رسائل التجربة مختبران آلياً (وعلى PostgreSQL 16 حقيقي في CI). **لم يُجرَّب أي تطبيق على هاتف حقيقي بعد**: هذه التجربة هي أول مرة.

---

## 1. قبل البدء (للمسؤول التقني)

1. الخادم يعمل حسب قسم Installation في `README.md` (Docker Compose)، **بـ HTTPS**: ضع `DOMAIN=نطاقك` و`WEB_PORT=127.0.0.1:8080` في `.env` ثم `docker compose --profile https up -d --build`. بدون HTTPS لن يقبل الهاتف «إضافة إلى الشاشة الرئيسية» كتطبيق، ولن يعمل تحديد الموقع في تطبيق السائق.
2. أنشئ حساب المالك مرة واحدة: `npm run bootstrap` (انظر `docs/operations.md`).
3. **رسائل SMS:** لا يوجد مزوّد بعد. للتجربة فقط أضف إلى ملف `.env`:
   ```
   SMS_MODE=pilot-log
   PILOT_PHONES=0555xxxxxx,0661xxxxxx      # أرقام المجرّبين فقط
   PILOT_ACK=codes-in-server-log
   ```
   ثم `docker compose --profile https up -d`. في هذا الوضع **لا تُرسل أي رسالة**: الرمز يُكتب في سجل الخادم فقط، ولأرقام القائمة فقط. أي رقم آخر يجد «الرسائل غير مفعّلة» كما هو الحال بدون هذا الوضع.
   لقراءة رمز مجرّب: `docker compose logs api | grep "PILOT SMS"` ثم أعطه الرمز **بنفسك** (هاتفياً أو وجهاً لوجه).
   - الخادم يرفض الإقلاع إذا نسيت `PILOT_PHONES` أو `PILOT_ACK`.
   - السجل يحتوي أرقام هواتف ورموزاً: لا ترسله لأحد، وامسحه بعد التجربة.
   - بعد التجربة: احذف هذه الأسطر الثلاثة من `.env` وأعد التشغيل.
4. **الحسابات التجريبية** (تاجران وسائقان، كلها تبدأ بـ `PILOT`):
   ```
   API_URL=http://127.0.0.1:3000 OWNER_EMAIL=... OWNER_PASSWORD=... node ops/pilot-seed.mjs
   ```
   إذا كان حساب المالك يستعمل التحقق بخطوتين أضف `OWNER_MFA_CODE=123456` (رمز صالح الآن). إن لم يكن Node مثبتاً على الخادم:
   `docker run --rm --network host -v "$PWD/ops:/ops" -e API_URL -e OWNER_EMAIL -e OWNER_PASSWORD node:22 node /ops/pilot-seed.mjs`
   - كلمات السر تُطبع **مرة واحدة**. احفظها وأعط كل واحدة لصاحبها فقط.
   - تشغيله مرتين لا يكرّر شيئاً ولا يغيّر أي كلمة سر. قد ينتظر حتى دقيقة إذا حدّ الخادم من محاولات الدخول، وهذا عادي.
   - لا يضع عمولة ولا رسوم توصيل ولا ضريبة: تبقى كما هي (صفر افتراضياً). العمولة تحددها الإدارة لكل تاجر من شاشة التجار.
   - لا ينشئ زبائن: المجرّبون يسجلون بأنفسهم من هواتفهم.
   - التجار والسائقون الحقيقيون يمكنهم أيضاً التسجيل بأنفسهم من `/merchant/` و`/driver/`، ثم تقبلهم من لوحة الإدارة.

## 2. تثبيت التطبيق على الهاتف

| التطبيق | الرابط | لمن |
|---|---|---|
| الزبون | `https://<النطاق>/shop/` | المجرّبون كزبائن |
| التاجر | `https://<النطاق>/merchant/` | التاجر أو عامله |
| السائق | `https://<النطاق>/driver/` | السائق |
| الإدارة | `https://<النطاق>/` | الموظفون (على حاسوب) |

- **Android (Chrome):** افتح الرابط ← القائمة ⋮ ← «إضافة إلى الشاشة الرئيسية» أو «تثبيت التطبيق».
- **iPhone (Safari):** افتح الرابط **في Safari** ← زر المشاركة ← «إضافة إلى الشاشة الرئيسية». افتح الرابط الصحيح لكل تطبيق قبل الإضافة، لأن iPhone يحفظ الصفحة التي كنت فيها.
- كل تطبيق مستقل: يمكن تثبيت الثلاثة على هاتف واحد، وكل واحد يحفظ دخوله وحده.

## 3. سيناريو التجربة (طلب كامل)

1. **الزبون:** يسجل برقمه ← يطلب الرمز من المسؤول ← يكتبه ← يدخل ← يضيف عنواناً ← يختار متجر `PILOT` ← يضيف منتجات ← يطلب (الدفع عند الاستلام).
2. **التاجر:** يرى الطلب الجديد ← «قبول» ← يكتب **على الطرد** رقم الطرد الذي يظهره التطبيق ← «تحضير» ← «جاهز».
3. **الإدارة (المالك أو الموزّع):** شاشة التوزيع ← يعيّن سائقاً للطلب.
4. **السائق:** يضع نفسه «متاح» ← يقبل المهمة ← عند المتجر يكتب رقم الطرد **المكتوب على الطرد** (التطبيق لا يعرضه عمداً) ← عند الزبون يطلب **رمز التسليم** المكوّن من 4 أرقام ← يكتبه ← تم التسليم.
5. **الزبون:** يرى الطلب «مكتمل» ← يقيّم.
6. جرّب أيضاً: إلغاء طلب قبل قبوله، طلب مساعدة من الزبون، «نسيت كلمة السر» (يعمل لأرقام القائمة فقط في هذا الوضع)، تغيير اللغة (الدارجة، العربية، الفرنسية، الإنجليزية).

## 4. ماذا نسجّل ونرسل

لكل مشكلة: **الهاتف ونظامه** (مثلاً Samsung A14، Android 13)، **التطبيق** (زبون/تاجر/سائق)، **الخطوة**، **ماذا حدث وماذا كنت تنتظر**، **صورة شاشة**، والوقت تقريباً.
أيضاً: هل الكتابة واضحة؟ هل الأزرار كبيرة كفاية؟ هل هناك كلمة غير مفهومة بالدارجة؟ هل الموقع يعمل في تطبيق السائق؟

## 5. بعد التجربة

- احذف وضع `pilot-log` من `.env` وأعد التشغيل.
- يمكن إيقاف الحسابات التجريبية من لوحة الإدارة (تعليق التاجر أو السائق مع سبب). **لا تُحذف** السجلات: سجل التدقيق والطلبات تبقى، كما في كل النظام.
- قبل أي زبون حقيقي: قائمة P0 في `docs/gaps.md` (مزوّد SMS، HTTPS، نسخ احتياطية خارج الخادم، القيم القانونية من مختص).

---

## Résumé en français

1. Serveur selon la section Installation du `README.md`, **en HTTPS** (`DOMAIN=…` et `WEB_PORT=127.0.0.1:8080` dans `.env`, puis `docker compose --profile https up -d --build`) (sinon pas d'installation sur l'écran d'accueil ni de géolocalisation).
2. **SMS de pilote :** `SMS_MODE=pilot-log`, `PILOT_PHONES=<numéros des testeurs>`, `PILOT_ACK=codes-in-server-log`. Aucun SMS n'est envoyé : le code est écrit dans le journal du serveur, seulement pour les numéros listés (`docker compose logs api | grep "PILOT SMS"`), et l'opérateur le transmet lui-même. Les autres numéros reçoivent « SMS non configuré ». Le serveur refuse de démarrer si la liste ou l'accusé manque. Le journal contient des numéros et des codes : à protéger et effacer après le pilote. Retirez ces trois lignes après le pilote.
3. **Comptes de test :** `API_URL=… OWNER_EMAIL=… OWNER_PASSWORD=… node ops/pilot-seed.mjs` crée une catégorie, 2 commerçants approuvés (une succursale, quelques produits) et 2 livreurs approuvés, tous préfixés `PILOT`. Les mots de passe s'affichent une seule fois. Relancer ne duplique rien. Aucune commission, frais ni taxe n'est fixé. Aucun client n'est créé : les testeurs s'inscrivent eux-mêmes.
4. **Installation :** Android/Chrome : menu ⋮ → « Ajouter à l'écran d'accueil ». iPhone : dans Safari, Partager → « Sur l'écran d'accueil », depuis la bonne adresse (`/shop/`, `/merchant/`, `/driver/`).
5. **Scénario :** le client commande → le commerçant accepte, écrit sur le colis le numéro affiché par l'application, prépare, « prêt » → le dispatch assigne un livreur → le livreur saisit le numéro écrit sur le colis, puis le code de livraison à 4 chiffres du client → le client note la commande.
6. **À signaler :** téléphone et système, application, étape, ce qui s'est passé et ce qui était attendu, capture d'écran, heure.
7. **Aucune application n'a encore été testée sur un vrai téléphone** : ce pilote est le premier essai.
