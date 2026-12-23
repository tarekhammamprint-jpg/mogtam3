/**
 * PUSH-WORKER.js — إرسال إشعارات موبايل فورية (Push Notifications) عبر OneSignal مجاناً
 * يعمل مع تطبيق AppCreator24 و PWA حتى عندما يكون التطبيق مغلقاً.
 *
 * المتغيرات السرية المطلوبة في Cloudflare Worker (Variables and Secrets):
 *   ONESIGNAL_APP_ID   معرّف التطبيق من لوحة OneSignal
 *   ONESIGNAL_API_KEY  مفتاح REST API من لوحة OneSignal
 *   FIREBASE_API_KEY   مفتاح الويب الخاص بـ Firebase (للتحقق من هوية المُرسل)
 *
 * التفعيل داخل fetch handler في الـ Worker:
 *   import { handlePush } from './PUSH-WORKER.js';
 *   const ps = await handlePush(request, env); if (ps) return ps;
 */

const PS_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};
const psJson = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...PS_CORS } });

async function isAuthenticated(request, env) {
  const m = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m || !env.FIREBASE_API_KEY) return false;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: m[1] })
  });
  return r.ok;
}

export async function handlePush(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/push/send') return null;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: PS_CORS });
  if (request.method !== 'POST') return psJson({ error: 'method_not_allowed' }, 405);
  if (!env.ONESIGNAL_APP_ID || !env.ONESIGNAL_API_KEY) return psJson({ ok: false, skipped: 'not_configured' }, 200);
  if (!(await isAuthenticated(request, env))) return psJson({ error: 'unauthorized' }, 401);

  let body;
  try { body = await request.json(); } catch (_) { return psJson({ error: 'bad_json' }, 400); }
  const to = String(body.to || '').trim();
  const title = String(body.title || 'مجتمعنا').slice(0, 80);
  const message = String(body.body || 'لديك إشعار جديد').slice(0, 180);
  if (!to) return psJson({ error: 'missing_target' }, 400);

  const r = await fetch('https://api.onesignal.com/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Key ${env.ONESIGNAL_API_KEY}`
    },
    body: JSON.stringify({
      app_id: env.ONESIGNAL_APP_ID,
      include_aliases: { external_id: [to] },
      target_channel: 'push',
      headings: { ar: title, en: title },
      contents: { ar: message, en: message },
      url: body.url || 'https://tarekhammamprint-jpg.github.io/mogtam3/'
    })
  });
  return psJson({ ok: r.ok }, r.ok ? 200 : 502);
}
