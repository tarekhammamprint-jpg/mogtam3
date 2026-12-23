/**
 * REWARDS-WORKER.js — مسارات نظام "اربح نقاط" عبر Monlix و TimeWall
 * يُضاف إلى الـ Cloudflare Worker الحالي (red-snowflake-1dad) — مجاني 100% بدون Firebase Blaze.
 *
 * المتغيرات السرية المطلوبة في Cloudflare Worker (Variables and Secrets):
 *   FIREBASE_DB_URL     مثال: https://mogtam3-1b98f-default-rtdb.firebaseio.com
 *   FIREBASE_DB_SECRET  من Firebase Console → Project Settings → Service accounts → Database secrets
 *   FIREBASE_API_KEY    مفتاح الويب الخاص بمشروع Firebase (للتحقق من Firebase ID Token)
 *   REWARDS_USER_SHARE  نسبة العضو (افتراضي 0.70 = 70%)
 *
 * لـ Monlix (monlix.com):
 *   MONLIX_APP_ID       معرّف التطبيق من لوحة Monlix
 *   MONLIX_SECRET_KEY   المفتاح السري من لوحة Monlix
 *
 * لـ TimeWall (timewall.io):
 *   TIMEWALL_OID        معرّف الـ Site/Offerwall (oid) من لوحة TimeWall
 *   TIMEWALL_SECRET_KEY المفتاح السري من لوحة TimeWall
 *
 * التفعيل داخل fetch handler في الـ Worker:
 *   import { handleRewards } from './REWARDS-WORKER.js';
 *   const rw = await handleRewards(request, env); if (rw) return rw;
 */

const RW_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const rwJson = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...RW_CORS } });

const safeKey = (s) => String(s ?? '').replace(/[.#$\[\]\/\s]/g, '_').slice(0, 120);

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualStr(a, b) {
  a = String(a || '').toLowerCase();
  b = String(b || '').toLowerCase();
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function rtdbUrl(env, path) {
  const base = String(env.FIREBASE_DB_URL || '').replace(/\/+$/, '');
  const auth = env.FIREBASE_DB_SECRET ? `?auth=${encodeURIComponent(env.FIREBASE_DB_SECRET)}` : '';
  return `${base}/${path}.json${auth}`;
}

async function rtdbGet(env, path) {
  const r = await fetch(rtdbUrl(env, path));
  return r.ok ? r.json() : null;
}

async function rtdbPut(env, path, data) {
  return fetch(rtdbUrl(env, path), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
}

async function rtdbPost(env, path, data) {
  return fetch(rtdbUrl(env, path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
}

/** يتحقق من Firebase ID Token ويرجع معرّف المستخدم (@handle) الموثّق. */
async function verifyCallerHandle(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m || !env.FIREBASE_API_KEY) return null;

  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: m[1] })
  });
  if (!r.ok) return null;
  const data = await r.json();
  const uid = data?.users?.[0]?.localId;
  if (!uid) return null;

  const handle = await rtdbGet(env, `uidNames/${encodeURIComponent(uid)}`);
  return typeof handle === 'string' && handle ? handle : null;
}

/** يسجّل المعاملة مع منع التكرار ويضيف أو يخصم النقاط من حساب العضو. */
async function applyRewardTransaction(env, { provider, txId, handle, rawPoints, isReversal, offerName = '' }) {
  const key = `${provider}_${safeKey(txId)}`;
  const userExists = await rtdbGet(env, `users/${encodeURIComponent(handle)}/displayName`);
  if (!userExists) return { status: 404, body: 'unknown_user' };

  const existing = await rtdbGet(env, `rewardTransactions/${key}`);
  const share = Math.min(1, Math.max(0.1, Number(env.REWARDS_USER_SHARE || '0.70')));
  const points = Math.max(0, Math.round(Math.abs(Number(rawPoints) || 0) * share));

  if (!isReversal) {
    if (existing) return { status: 200, body: 'already_processed' };
    await rtdbPut(env, `rewardTransactions/${key}`, {
      provider,
      txId: String(txId),
      userId: handle,
      points,
      rawPoints: Number(rawPoints) || 0,
      offerName: String(offerName || '').slice(0, 120),
      status: 'confirmed',
      createdAt: Date.now()
    });
    if (points > 0) {
      const cur = Number(await rtdbGet(env, `users/${encodeURIComponent(handle)}/points`)) || 0;
      await rtdbPut(env, `users/${encodeURIComponent(handle)}/points`, cur + points);
      await rtdbPost(env, `notifications/${encodeURIComponent(handle)}`, {
        type: 'reward',
        provider,
        points,
        offerName: String(offerName || '').slice(0, 120),
        text: `🎉 ربحت ${points} نقطة من ${provider === 'monlix' ? 'Monlix' : 'TimeWall'}!`,
        timestamp: Date.now(),
        read: false
      });
    }
    return { status: 200, body: 'ok' };
  }

  // حالة إلغاء/استرجاع (Chargeback)
  if (!existing || existing.status === 'reversed') return { status: 200, body: 'already_reversed' };
  const deduct = Number(existing.points || points) || 0;
  await rtdbPut(env, `rewardTransactions/${key}`, { ...existing, status: 'reversed', reversedAt: Date.now() });
  if (deduct > 0) {
    const cur = Number(await rtdbGet(env, `users/${encodeURIComponent(handle)}/points`)) || 0;
    await rtdbPut(env, `users/${encodeURIComponent(handle)}/points`, Math.max(0, cur - deduct));
  }
  return { status: 200, body: 'reversed' };
}

export async function handleRewards(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/rewards/')) return null;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: RW_CORS });

  const providers = [];
  if (env.MONLIX_APP_ID) providers.push('monlix');
  if (env.TIMEWALL_OID) providers.push('timewall');

  // 1) حالة الخدمة والمزودين المفعلين
  if (url.pathname === '/rewards/status') {
    return rwJson({ ok: providers.length > 0, providers });
  }

  // 2) إنشاء رابط Offerwall للعضو الموثّق
  if (url.pathname === '/rewards/offerwall') {
    const handle = await verifyCallerHandle(request, env);
    if (!handle) return rwJson({ error: 'يجب تسجيل الدخول أولاً.' }, 401);

    const provider = (url.searchParams.get('provider') || providers[0] || 'monlix').toLowerCase();
    if (provider === 'monlix') {
      if (!env.MONLIX_APP_ID) return rwJson({ error: 'مزود Monlix غير مفعّل بعد.' }, 503);
      const q = new URLSearchParams({ appid: env.MONLIX_APP_ID, userid: handle });
      return rwJson({ provider: 'monlix', url: `https://offers.monlix.com/?${q.toString()}`, providers });
    }
    if (provider === 'timewall') {
      if (!env.TIMEWALL_OID) return rwJson({ error: 'مزود TimeWall غير مفعّل بعد.' }, 503);
      const q = new URLSearchParams({ oid: env.TIMEWALL_OID, uid: handle });
      return rwJson({ provider: 'timewall', url: `https://timewall.io/users/login?${q.toString()}`, providers });
    }
    return rwJson({ error: 'مزود غير مدعوم.' }, 400);
  }

  // 3) Postback من Monlix
  // الرابط في لوحة Monlix:
  // https://<worker>/rewards/postback/monlix?userid={{userId}}&txid={{transactionId}}&reward={{rewardValue}}&status={{status}}&hash={{secretKey}}&task={{taskName}}
  if (url.pathname === '/rewards/postback/monlix') {
    if (!env.MONLIX_SECRET_KEY) return new Response('not_configured', { status: 503 });
    const q = url.searchParams;
    const handle = (q.get('userid') || '').trim();
    const txId = (q.get('txid') || '').trim();
    const reward = Number(q.get('reward') || 0);
    const status = String(q.get('status') || '1');
    const receivedHash = (q.get('hash') || '').trim();
    const taskName = (q.get('task') || '').trim();

    if (!handle || !txId || !receivedHash) return new Response('missing_params', { status: 400 });
    const expectedHash = await sha256Hex(`${handle}${env.MONLIX_SECRET_KEY}`);
    // بعض إعدادات Monlix ترسل المفتاح السري أو sha256(userid+secret)
    const valid = timingSafeEqualStr(receivedHash, expectedHash) || timingSafeEqualStr(receivedHash, env.MONLIX_SECRET_KEY);
    if (!valid) return new Response('invalid_hash', { status: 403 });

    const res = await applyRewardTransaction(env, {
      provider: 'monlix',
      txId,
      handle,
      rawPoints: reward,
      isReversal: status === '2',
      offerName: taskName
    });
    return new Response(res.body, { status: res.status });
  }

  // 4) Postback من TimeWall
  // الرابط في لوحة TimeWall:
  // https://<worker>/rewards/postback/timewall?userID={userID}&transactionID={transactionID}&currencyAmount={currencyAmount}&revenue={revenue}&type={type}&hash={hash}
  if (url.pathname === '/rewards/postback/timewall') {
    if (!env.TIMEWALL_SECRET_KEY) return new Response('not_configured', { status: 503 });
    const q = url.searchParams;
    const handle = (q.get('userID') || '').trim();
    const txId = (q.get('transactionID') || '').trim();
    const amount = Number(q.get('currencyAmount') || 0);
    const revenue = String(q.get('revenue') || '');
    const type = String(q.get('type') || 'credit').toLowerCase();
    const receivedHash = (q.get('hash') || '').trim();

    if (!handle || !txId || !receivedHash) return new Response('missing_params', { status: 400 });
    const expectedHash = await sha256Hex(`${handle}${revenue}${env.TIMEWALL_SECRET_KEY}`);
    if (!timingSafeEqualStr(receivedHash, expectedHash)) return new Response('invalid_hash', { status: 403 });

    const res = await applyRewardTransaction(env, {
      provider: 'timewall',
      txId,
      handle,
      rawPoints: amount,
      isReversal: type === 'chargeback'
    });
    return new Response(res.body, { status: res.status });
  }

  return rwJson({ error: 'not_found' }, 404);
}
