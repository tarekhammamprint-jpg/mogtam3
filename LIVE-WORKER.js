/**
 * LIVE-WORKER.js — مسارات البث الجماهيري (تُضاف إلى الـ Worker الحالي red-snowflake-1dad)
 * ------------------------------------------------------------------
 * الغرض: إنشاء/إنهاء «Live Input» في Cloudflare Stream دون كشف مفتاح الـ API للمتصفح.
 *
 * الإعداد (مرة واحدة):
 *  1) Cloudflare Dashboard → Stream → فعّل الخدمة (خدمة مدفوعة بحسب الاستخدام).
 *  2) أنشئ API Token بصلاحية: Account › Stream › Edit.
 *  3) في إعدادات الـ Worker → Variables and Secrets أضف (كـ Secret):
 *       CF_ACCOUNT_ID         معرّف الحساب
 *       CF_STREAM_TOKEN       الـ API Token
 *       FIREBASE_DB_URL       مثال: https://mogtam3-1b98f-default-rtdb.firebaseio.com
 *       CF_STREAM_CUSTOMER_CODE   (اختياري) الجزء بين customer- و .cloudflarestream.com لتفعيل بديل HLS
 *  4) داخل fetch handler الحالي أضف في أوله:
 *         const live = await handleLive(request, env); if (live) return live;
 *     وانسخ الدالة أدناه إلى ملف الـ Worker.
 *
 * ملاحظة أمان: هوية المستخدم في المنصة حالياً بلا توكن خادم (SECURITY.md)، لذلك التحقق هنا يقارن
 * user بمالك المجتمع المخزَّن في Firebase. هذا يمنع غير المالكين عملياً لكنه ليس حماية تشفيرية.
 */
const LIVE_CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const liveJson = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...LIVE_CORS } });

async function isCommunityOwner(env, cid, user) {
  if (!cid || !user || /[.#$\[\]\/]/.test(cid)) return false;
  const r = await fetch(`${env.FIREBASE_DB_URL}/communities/${encodeURIComponent(cid)}/admin.json`);
  return r.ok && (await r.json()) === user;
}

export async function handleLive(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/live/')) return null;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: LIVE_CORS });
  if (url.pathname === '/live/status') return liveJson({ ok: !!(env.CF_ACCOUNT_ID && env.CF_STREAM_TOKEN) });
  if (request.method !== 'POST') return liveJson({ error: 'method_not_allowed' }, 405);

  let body; try { body = await request.json(); } catch (e) { return liveJson({ error: 'bad_json' }, 400); }
  if (!(await isCommunityOwner(env, body.cid, body.user))) return liveJson({ error: 'مالك المجتمع فقط يستطيع البث' }, 403);
  const api = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/stream/live_inputs`;
  const headers = { Authorization: `Bearer ${env.CF_STREAM_TOKEN}`, 'Content-Type': 'application/json' };

  if (url.pathname === '/live/create') {
    const r = await fetch(api, { method: 'POST', headers, body: JSON.stringify({ meta: { name: `${body.cid}: ${String(body.title || '').slice(0, 60)}` }, recording: { mode: 'off' } }) });
    const d = await r.json();
    if (!r.ok || !d.success) return liveJson({ error: d.errors?.[0]?.message || 'تعذر إنشاء البث' }, 502);
    const x = d.result, uid = x.uid;
    const whip = x.webRTC?.url, whep = x.webRTCPlayback?.url;
    if (!whip || !whep) return liveJson({ error: 'حسابك لا يدعم WebRTC (WHIP/WHEP) في Stream بعد' }, 502);
    const hls = env.CF_STREAM_CUSTOMER_CODE ? `https://customer-${env.CF_STREAM_CUSTOMER_CODE}.cloudflarestream.com/${uid}/manifest/video.m3u8` : null;
    return liveJson({ uid, whip, whep, hls });
  }
  if (url.pathname === '/live/end') {
    if (!body.uid || !/^[a-f0-9]{32}$/i.test(body.uid)) return liveJson({ error: 'bad_uid' }, 400);
    await fetch(`${api}/${body.uid}`, { method: 'DELETE', headers });
    return liveJson({ ok: true });
  }
  return liveJson({ error: 'not_found' }, 404);
}
