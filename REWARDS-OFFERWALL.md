# إعداد بديل CPX Research (Monlix و TimeWall) عبر Cloudflare Worker

تم إيقاف **CPX Research** واستبداله بنظام مكافآت يدعم **Monlix** و**TimeWall** (مهام نقر وإعلانات وتطبيقات تناسب مصر بشكل أفضل) ومجاني 100% عبر Cloudflare Worker.

## 1) إنشاء حساب ناشر (Publisher)
- **Monlix (مُوصى به لمصر):** سجّل في [monlix.com](https://monlix.com) ← أنشئ App جديد ← انسخ `App ID` و`Secret Key`.
- **TimeWall (اختياري كمزود ثانٍ):** سجّل في [timewall.io](https://timewall.io) ← أنشئ Site جديد ← انسخ `OID` و`Secret Key`.

## 2) إضافة الكود للـ Cloudflare Worker (`red-snowflake-1dad`)
1. انسخ ملف `REWARDS-WORKER.js` بجانب كود الـ Worker الحالي.
2. في أول دالة `fetch(request, env)` أضف:
   ```js
   import { handleRewards } from './REWARDS-WORKER.js';
   // داخل fetch:
   const rw = await handleRewards(request, env);
   if (rw) return rw;
   ```
3. من إعدادات الـ Worker ← **Variables and Secrets** أضف (كـ Secret):
   - `FIREBASE_DB_URL`: `https://mogtam3-1b98f-default-rtdb.firebaseio.com`
   - `FIREBASE_DB_SECRET`: من Firebase Console ← Project Settings ← Service accounts ← Database secrets
   - `FIREBASE_API_KEY`: مفتاح الويب من `firebase-config.js`
   - `REWARDS_USER_SHARE`: `0.70`
   - `MONLIX_APP_ID` و `MONLIX_SECRET_KEY` (عند تفعيل Monlix)
   - `TIMEWALL_OID` و `TIMEWALL_SECRET_KEY` (عند تفعيل TimeWall)

## 3) ضبط روابط Postback (لإضافة النقاط تلقائياً)
- **في لوحة Monlix:**
  ```text
  https://red-snowflake-1dad.tarek-hammam-print.workers.dev/rewards/postback/monlix?userid={{userId}}&txid={{transactionId}}&reward={{rewardValue}}&status={{status}}&hash={{secretKey}}&task={{taskName}}
  ```
- **في لوحة TimeWall:**
  ```text
  https://red-snowflake-1dad.tarek-hammam-print.workers.dev/rewards/postback/timewall?userID={userID}&transactionID={transactionID}&currencyAmount={currencyAmount}&revenue={revenue}&type={type}&hash={hash}
  ```
