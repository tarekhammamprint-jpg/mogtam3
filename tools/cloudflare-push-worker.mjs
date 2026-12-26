/**
 * mogtam3-push — Cloudflare Worker لإرسال إشعارات Web Push الحقيقية (VAPID + RFC 8291 aes128gcm)
 * يعمل على أندرويد (Chrome / PWA / TWA APK) وآيفون (iOS 16.4+ PWA) والكمبيوتر حتى عند إغلاق التطبيق تماماً.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Cache-Control': 'no-store'
};
const J = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS }
});

const te = new TextEncoder();
let _fbToken = '', _fbExp = 0;

function b64urlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function b64urlDecode(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function pemToBuf(pem) {
  const clean = pem.replace(/-----BEGIN [A-Z ]+-----/g, '').replace(/-----END [A-Z ]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
function concat(...arrays) {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) { out.set(a, off); off += a.length; }
  return out;
}

async function getFirebaseToken(saJson) {
  const now = Math.floor(Date.now() / 1000);
  if (_fbToken && now < _fbExp - 120) return _fbToken;
  const sa = typeof saJson === 'string' ? JSON.parse(saJson) : saJson;
  const h = b64urlEncode(te.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const c = b64urlEncode(te.encode(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.messaging',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  })));
  const unsigned = `${h}.${c}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToBuf(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, te.encode(unsigned));
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64urlEncode(new Uint8Array(sig))}` })
  });
  if (!res.ok) throw new Error('OAuth failed: ' + res.status);
  const data = await res.json();
  _fbToken = data.access_token;
  _fbExp = now + Number(data.expires_in || 3600);
  return _fbToken;
}

async function verifyCaller(request, env) {
  const m = String(request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const idToken = m[1].trim();
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3) return false;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    const uid = payload.user_id || payload.sub;
    if (!uid || (payload.exp && payload.exp < Math.floor(Date.now() / 1000))) return false;
    const dbUrl = String(env.FIREBASE_DB_URL || 'https://mogtam3-1b98f-default-rtdb.firebaseio.com').replace(/\/$/, '');
    const r = await fetch(`${dbUrl}/uidNames/${encodeURIComponent(uid)}.json?auth=${encodeURIComponent(idToken)}`);
    if (!r.ok) return false;
    const uname = await r.json();
    return Boolean(uname && typeof uname === 'string');
  } catch (_) {
    return false;
  }
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

/** تشفير RFC 8291 (aes128gcm) لإشعارات Web Push القياسية */
async function encryptWebPush(payloadObj, sub) {
  const uaPubBytes = b64urlDecode(sub.keys.p256dh);
  const authSecret = b64urlDecode(sub.keys.auth);
  const uaPubKey = await crypto.subtle.importKey('raw', uaPubBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const asPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asPair.publicKey));
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPubKey }, asPair.privateKey, 256));

  const keyInfo = concat(te.encode('WebPush: info\0'), uaPubBytes, asPubBytes);
  const prkIkm = await hkdf(authSecret, sharedSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, prkIkm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, prkIkm, te.encode('Content-Encoding: nonce\0'), 12);

  const plain = concat(te.encode(JSON.stringify(payloadObj)), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plain));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  return concat(salt, rs, new Uint8Array([asPubBytes.length]), asPubBytes, cipher);
}

/** توقيع VAPID JWT (ES256) */
async function buildVapidHeader(endpoint, env) {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const h = b64urlEncode(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const c = b64urlEncode(te.encode(JSON.stringify({ aud, exp, sub: env.VAPID_SUBJECT || 'mailto:tarek.hammam.print@gmail.com' })));
  const unsigned = `${h}.${c}`;
  const privKey = await crypto.subtle.importKey('pkcs8', pemToBuf(env.VAPID_PRIVATE_KEY), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privKey, te.encode(unsigned)));
  return `vapid t=${unsigned}.${b64urlEncode(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);

    if (url.pathname === '/' || url.pathname === '/push/status') {
      return J({
        ok: true,
        worker: 'mogtam3-push',
        configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.FIREBASE_SERVICE_ACCOUNT),
        vapidPublicKey: env.VAPID_PUBLIC_KEY || ''
      });
    }

    if (url.pathname === '/push/send' && request.method === 'POST') {
      if (!(await verifyCaller(request, env))) return J({ ok: false, error: 'unauthorized' }, 401);
      let body;
      try { body = await request.json(); } catch (_) { return J({ ok: false, error: 'bad_json' }, 400); }

      const to = String(body.to || '').trim();
      if (!to) return J({ ok: false, error: 'missing_target' }, 400);

      const payload = {
        title: String(body.title || 'مجتمعنا').slice(0, 90),
        body: String(body.body || 'لديك إشعار جديد').slice(0, 200),
        icon: (body.icon && /^https?:\/\//i.test(body.icon)) ? body.icon : 'https://mogtam3.vercel.app/icons/icon-192.png',
        badge: 'https://mogtam3.vercel.app/icons/badge-96.png',
        url: body.url || '/',
        tag: String(body.tag || 'mogtam3-' + Date.now()).slice(0, 60)
      };

      try {
        const dbUrl = String(env.FIREBASE_DB_URL || 'https://mogtam3-1b98f-default-rtdb.firebaseio.com').replace(/\/$/, '');
        const token = await getFirebaseToken(env.FIREBASE_SERVICE_ACCOUNT);
        const [fcmRes, subRes] = await Promise.all([
          fetch(`${dbUrl}/fcmTokens/${encodeURIComponent(to)}.json`, { headers: { Authorization: `Bearer ${token}` } }),
          fetch(`${dbUrl}/pushSubscriptions/${encodeURIComponent(to)}.json`, { headers: { Authorization: `Bearer ${token}` } })
        ]);
        const fcmMap = fcmRes.ok ? (await fcmRes.json()) : null;
        const subs = subRes.ok ? (await subRes.json()) : null;

        let fcmSent = 0, sent = 0, removed = 0;

        // 1) إشعارات أندرويد الأصلية (Native FCM HTTP v1 — بدون Chrome وبدون تحذير سبام، بصوت وشعار منسدل)
        if (fcmMap && typeof fcmMap === 'object') {
          const sa = typeof env.FIREBASE_SERVICE_ACCOUNT === 'string' ? JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) : env.FIREBASE_SERVICE_ACCOUNT;
          const projectId = sa.project_id || 'mogtam3-1b98f';
          for (const [tid, entry] of Object.entries(fcmMap).slice(0, 10)) {
            const devToken = typeof entry === 'string' ? entry : entry?.token;
            if (!devToken) continue;
            try {
              const fr = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  message: {
                    token: devToken,
                    notification: {
                      title: payload.title,
                      body: payload.body
                    },
                    data: {
                      url: String(payload.url || '/'),
                      tag: String(payload.tag || '')
                    },
                    android: {
                      priority: 'HIGH',
                      notification: {
                        channel_id: 'mogtam3_chime_v2',
                        sound: 'mogtam3_chime',
                        default_sound: false,
                        default_vibrate_timings: true,
                        notification_priority: 'PRIORITY_MAX',
                        visibility: 'PUBLIC',
                        color: '#0E7490',
                        icon: 'ic_stat_mogtam3',
                        tag: payload.tag
                      }
                    }
                  }
                })
              });
              if (fr.ok) {
                fcmSent++;
              } else if (fr.status === 404 || fr.status === 400) {
                const errTxt = await fr.text().catch(() => '');
                if (/UNREGISTERED|INVALID_ARGUMENT/i.test(errTxt)) {
                  removed++;
                  await fetch(`${dbUrl}/fcmTokens/${encodeURIComponent(to)}/${encodeURIComponent(tid)}.json`, {
                    method: 'DELETE',
                    headers: { Authorization: `Bearer ${token}` }
                  }).catch(() => {});
                }
              }
            } catch (_) {}
          }
        }

        // 2) إشعارات الويب (Web Push — للمتصفح وiOS PWA)
        if (subs && typeof subs === 'object') {
          const entries = Object.entries(subs).slice(0, 10);
          for (const [subId, sub] of entries) {
            if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) continue;
            try {
              const encrypted = await encryptWebPush(payload, sub);
              const authHeader = await buildVapidHeader(sub.endpoint, env);
              const pr = await fetch(sub.endpoint, {
                method: 'POST',
                headers: {
                  Authorization: authHeader,
                  'Content-Encoding': 'aes128gcm',
                  'Content-Type': 'application/octet-stream',
                  TTL: '86400',
                  Urgency: 'high'
                },
                body: encrypted
              });
              if (pr.status >= 200 && pr.status < 300) {
                sent++;
              } else if (pr.status === 404 || pr.status === 410) {
                removed++;
                await fetch(`${dbUrl}/pushSubscriptions/${encodeURIComponent(to)}/${encodeURIComponent(subId)}.json`, {
                  method: 'DELETE',
                  headers: { Authorization: `Bearer ${token}` }
                }).catch(() => {});
              }
            } catch (_) {}
          }
        }
        return J({ ok: true, fcmSent, webSent: sent, removed });
      } catch (e) {
        return J({ ok: false, error: String(e?.message || e) }, 500);
      }
    }

    return J({ ok: false, error: 'not_found' }, 404);
  }
};
