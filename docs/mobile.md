# تطبيقات الهاتف: Android (APK) و iOS — Applications mobiles

ثلاثة تطبيقات لكل نظام: **الزبون** و**التاجر** و**السائق**. كل تطبيق يفتح صفحة MISSOUBLIN الخاصة به في شاشة كاملة (`/shop/` و`/merchant/` و`/driver/`). لا يوجد أي منطق عمل داخل التطبيق: الخادم يتحقق من كل شيء كما في المتصفح. لذلك كل تحديث للموقع يصل إلى التطبيقات فوراً بدون نشر نسخة جديدة.

| | Android | iOS |
|---|---|---|
| الطريقة | Trusted Web Activity: الصفحة تُفتح في Chrome بشاشة كاملة | تطبيق Swift صغير فيه WKWebView |
| أقل إصدار | Android 7.0 أو أحدث. الهواتف الأقدم تستعمل الموقع من المتصفح. | iOS 15 أو أحدث |
| معرّفات التطبيقات | `dz.missoublin.shop` · `dz.missoublin.merchant` · `dz.missoublin.driver` | نفس المعرّفات |
| الكود | `mobile/android/` | `mobile/ios/` (المشروع يُولَّد بـ XcodeGen) |
| البناء | GitHub Actions، workflow **Mobile apps** | GitHub Actions على macOS |
| ما تحتاجه | نطاق بـ HTTPS. للنشر على Google Play: حساب مطوّر (25 دولاراً مرة واحدة) | لهاتف حقيقي أو App Store: حساب **Apple Developer** (99 دولاراً في السنة) |

**ما تم التحقق منه:** CI يبني ملفات APK الثلاثة ويتأكد من معرّف كل تطبيق ومن عنوان الموقع داخله. ويبني تطبيقات iOS الثلاثة للمحاكي ويتأكد من العنوان. **لم يُجرَّب أي تطبيق على هاتف حقيقي بعد.**

---

## 1. أين ملفات APK و iOS؟

لا تُبنى قبل أن تحدد عنوان موقعك، لأن كل تطبيق يفتح موقعك أنت.

1. شغّل الموقع أولاً بـ HTTPS (`README.md` قسم Installation، أو `docs/deploy-cloud.md`).
2. في GitHub افتح المستودع، ثم **Actions**، ثم **Mobile apps**، ثم **Run workflow**.
3. اكتب العنوان، مثلاً `https://missoublin.dz`، ورقم النسخة، ثم **Run**.
4. بعد حوالي 10 دقائق افتح **Releases** في صفحة المستودع. ستجد إصداراً اسمه `mobile-v1.0.0-…` وفيه:
   - `missoublin-shop-1.0.0-debug.apk` و`missoublin-merchant-…apk` و`missoublin-driver-…apk`
   - `missoublin-shop-ios-simulator.zip` و…: هذه للمحاكي على Mac فقط، ولا تعمل على iPhone حقيقي.

يمكن أيضاً تحميل الملفات من صفحة التشغيل نفسها في **Actions**، تحت **Artifacts**.

> لتجنب كتابة العنوان في كل مرة: في **Settings ← Secrets and variables ← Actions ← Variables** أضف `MISSOUBLIN_URL` = `https://نطاقك`.

## 2. تثبيت APK على هاتف Android

1. أرسل ملف APK للشخص (واتساب، بريد، رابط الإصدار).
2. يفتحه على الهاتف. يطلب Android السماح بـ«تثبيت تطبيقات من هذا المصدر»: يسمح مرة واحدة.
3. «تثبيت»، ثم يفتح التطبيق.

**النسخة debug** موقّعة بمفتاح مؤقت. تصلح للتجربة، لكن يظهر شريط عنوان صغير أعلى الشاشة، ولا تُرفع إلى Google Play. لنسخة نهائية اتبع الخطوة 3.

## 3. نسخة نهائية موقّعة (بدون شريط عنوان، وجاهزة لـ Google Play)

مرة واحدة فقط، على أي حاسوب فيه Java:

```bash
keytool -genkeypair -v -keystore missoublin.jks -alias missoublin -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 missoublin.jks > missoublin.jks.b64            # على Mac:  base64 -i missoublin.jks -o missoublin.jks.b64
keytool -list -v -keystore missoublin.jks -alias missoublin | grep SHA256
```

- **احفظ `missoublin.jks` وكلمتي السر في مكان آمن خارج الحاسوب.** إذا ضاع المفتاح لا يمكن تحديث التطبيق على Google Play أبداً.
- في GitHub، **Settings ← Secrets and variables ← Actions ← Secrets**، أضف:
  `ANDROID_KEYSTORE_BASE64` (محتوى الملف `.b64`)، `ANDROID_KEYSTORE_PASSWORD`، `ANDROID_KEY_ALIAS` (`missoublin`)، `ANDROID_KEY_PASSWORD`.
- على الخادم، أضف بصمة SHA256 (الشكل `AB:CD:…`) في `.env`:
  `ANDROID_CERT_SHA256=AB:CD:...` ثم `docker compose --profile https up -d`.
  الموقع ينشر حينها `/.well-known/assetlinks.json`، فيعرف Chrome أن التطبيقات لك ويختفي شريط العنوان.
  على Render: ضع القيمة نفسها في متغير `ANDROID_CERT_SHA256` لخدمة `missoublin-web`.
- إذا رفعت إلى Google Play مع «Play App Signing»، أضف أيضاً بصمة مفتاح Google (تجدها في Play Console ← App integrity)، مفصولة بفاصلة.
- شغّل **Mobile apps** من جديد: تخرج ملفات `…-release.apk`.

**Google Play** يطلب ملف AAB بدل APK. عندما يكون مفتاح التوقيع في Secrets، يبني **Mobile apps** أيضاً `missoublin-shop-1.0.0-play.aab` وأخويه، وتجدها في Releases. ارفعها في Play Console. (البناء غير الموقّع لا يُنتج AAB لأن Google Play يرفضه.) هذا لم يُجرَّب بمفتاح حقيقي بعد.

## 4. iOS

- **بدون حساب Apple** لا يمكن تثبيت أي تطبيق على iPhone حقيقي، وهذا قيد من Apple نفسها. الحل الآن لمستخدمي iPhone: يفتحون الرابط في Safari، ثم مشاركة، ثم «إضافة إلى الشاشة الرئيسية» (`README.md`). النتيجة نفسها تقريباً.
- **مع حساب Apple Developer** على جهاز Mac:
  ```bash
  brew install xcodegen
  cd mobile/ios && xcodegen generate && open Missoublin.xcodeproj
  ```
  في Xcode اختر التطبيق (Shop أو Merchant أو Driver)، ثم **Signing & Capabilities ← Team**. في **Build Settings** غيّر `MSB_BASE_URL` إلى عنوانك، ثم **Product ← Archive ← Distribute** (TestFlight أو App Store).
  البناء الموقّع داخل GitHub Actions ممكن لاحقاً بشهادات Apple في Secrets، لكنه غير مُعدّ.
- تطبيق السائق يطلب إذن الموقع، ولا يُرسل الموقع إلا إذا وافق السائق داخل الصفحة أيضاً.
- Apple قد ترفض تطبيقاً هو «موقع داخل إطار» فقط. نشر iOS في App Store قد يحتاج ميزات خاصة بالهاتف (مثل الإشعارات). هذا لم يُجرَّب.

## 4.1 إشعارات الهاتف (Push)

تعمل بدون Firebase وبدون حساب: معيار Web Push المفتوح. يتلقى التاجر «طلب جديد»، والسائق «توصيل جديد»، والزبون «قُبل طلبك» و«في الطريق» و«تم التسليم»، كلٌّ بلغته.

1. على الخادم، مرة واحدة: `docker compose run --rm api node dist/push-keys-cli.js`. ينتج ثلاثة أسطر، الصقها في `.env`، ثم `docker compose up -d`. على Render: Shell ثم `node dist/push-keys-cli.js`، والقيم في Environment.
2. في التطبيق: زر «نبّهني في هاد التيليفون» (شاشة الطلبات عند التاجر، شاشة العمل عند السائق، الحساب عند الزبون). الهاتف يسأل الشخص أولاً.
- Android: يعمل في التطبيق (APK) وفي Chrome.
- iPhone: فقط من التطبيق المضاف إلى الشاشة الرئيسية، iOS 16.4 أو أحدث.
- الرسالة مشفّرة للهاتف وحده. الإشعار يبقى أيضاً في صندوق الإشعارات داخل التطبيق.
- **تم التحقق:** التشفير يطابق المثال الرسمي (RFC 8291) حرفاً بحرف، والتوقيع، والإرسال إلى خدمة مُحاكاة. **لم يُستقبل بعد على هاتف حقيقي.**

## 5. ما لا تفعله التطبيقات بعد

- **بدون إنترنت:** التطبيق يفتح بآخر نسخة ويقول «ما كاينش كونيكسيون». لا يُرسل شيء ولا يُخزَّن للإرسال لاحقاً.
- أيقونة Android رسم متجهي من شعار الموقع. **ليست الشعار الرسمي** (ملفات الشعار غير موجودة في المستودع).

---

## Résumé (FR)

- Android : Actions → **Mobile apps** → *Run workflow* avec l'adresse HTTPS du site. Les 3 APK apparaissent dans **Releases**. La version *debug* sert aux essais (barre d'adresse visible). Pour la version finale, créez une clé (`keytool`, ci-dessus), mettez-la dans les *Secrets* GitHub et son empreinte SHA-256 dans `ANDROID_CERT_SHA256` côté serveur.
- iOS : sans compte Apple Developer, aucune installation sur un vrai iPhone n'est possible. Utilisez « Sur l'écran d'accueil » dans Safari. Avec un compte : `xcodegen generate`, signature dans Xcode, puis Archive.
- Aucune application n'a encore été testée sur un vrai téléphone.
