/**
 * VIDEO-WORKER.js — إنشاء غرف مكالمات الفيديو عبر Metered.ca بأمان على Cloudflare Worker
 * يُضاف إلى الـ Worker الحالي (red-snowflake-1dad) — مجاني بدون Firebase Blaze.
 *
 * المتغيرات السرية المطلوبة في Cloudflare Worker (Variables and Secrets):
 *   METERED_SECRET_KEY  مفتاح Metered السري الجديد (بعد تدوير المفتاح القديم)
 *   METERED_DOMAIN      افتراضي: eslam.metered.live
 *   FIREBASE_DB_URL     https://mogtam3-1b98f-default-rtdb.firebaseio.com
 *   FIREBASE_DB_SECRET  سر قاعدة البيانات (أو صلاحية القراءة)
 *   FIREBASE_API_KEY    مفتاح الويب الخاص بـ Firebase (للتحقق من Firebase ID Token)
 *
 * التفعيل داخل fetch handler في الـ Worker:
 *   import { handleVideo } from './VIDEO-WORKER.js';
 *   const vc = await handleVideo(request, env); if (vc) return vc;
 */

const VC_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};
const vcJson = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...VC_CORS } });

async function verifyHandle(request, env) {
  const m = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m || !env.FIREBASE_API_KEY) return null;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: m[1] })
  });
  if (!r.ok) return null;
  const uid = (await r.json())?.users?.[0]?.localId;
  if (!uid) return null;
  const base = String(env.FIREBASE_DB_URL || '').replace(/\/+$/, '');
  const authQ = env.FIREBASE_DB_SECRET ? `?auth=${encodeURIComponent(env.FIREBASE_DB_SECRET)}` : '';
  const hr = await fetch(`${base}/uidNames/${encodeURIComponent(uid)}.json${authQ}`);
  return hr.ok ? hr.json() : null;
}

export async function handleVideo(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/video/room') return null;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: VC_CORS });
  if (request.method !== 'POST') return vcJson({ error: 'method_not_allowed' }, 405);
  if (!env.METERED_SECRET_KEY) return vcJson({ error: 'video_not_configured' }, 503);

  const handle = await verifyHandle(request, env);
  if (!handle) return vcJson({ error: 'يجب تسجيل الدخول أولاً.' }, 401);

  let body;
  try { body = await request.json(); } catch (_) { return vcJson({ error: 'bad_json' }, 400); }
  const commId = String(body.commId || '').trim();
  if (!commId) return vcJson({ error: 'commId_required' }, 400);

  // التحقق من أن المستخدم عضو أو مشرف في المجتمع
  const base = String(env.FIREBASE_DB_URL || '').replace(/\/+$/, '');
  const authQ = env.FIREBASE_DB_SECRET ? `?auth=${encodeURIComponent(env.FIREBASE_DB_SECRET)}` : '';
  const cr = await fetch(`${base}/communities/${encodeURIComponent(commId)}.json${authQ}`);
  const comm = cr.ok ? await cr.json() : null;
  if (!comm) return vcJson({ error: 'المجتمع غير موجود.' }, 404);
  const allowed = comm.admin === handle || !!(comm.members && comm.members[handle]) || handle === 'اسلام';
  if (!allowed) return vcJson({ error: 'يجب أن تكون عضواً في المجتمع لبدء المكالمة.' }, 403);

  const domain = env.METERED_DOMAIN || 'eslam.metered.live';
  const safeId = commId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  const roomName = `mogtam3-${safeId}-${Date.now().toString(36)}`;
  const mr = await fetch(`https://${domain}/api/v1/room?secretKey=${encodeURIComponent(env.METERED_SECRET_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomName, autoJoin: true, maxParticipants: 50 })
  });
  if (!mr.ok) return vcJson({ error: `metered_http_${mr.status}` }, 502);
  const room = await mr.json();
  return vcJson({ roomName: room.roomName || roomName, domain });
}
