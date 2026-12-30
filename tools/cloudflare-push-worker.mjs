/**
 * mogtam3-push — Cloudflare Worker لإرسال إشعارات Web Push الحقيقية (VAPID + RFC 8291 aes128gcm)
 * وإشعارات أندرويد الأصلية (Native FCM HTTP v1) مع ضمان ربط كل جهاز بحساب واحد نشط فقط.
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

/** يتحقق من هوية المتصل ويعيد اسم حسابه الموثّق في RTDB أو null */
async function getVerifiedCaller(request, env) {
  const m = String(request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const idToken = m[1].trim();
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    const uid = payload.user_id || payload.sub;
    if (!uid || (payload.exp && payload.exp < Math.floor(Date.now() / 1000))) return null;
    const dbUrl = String(env.FIREBASE_DB_URL || 'https://mogtam3-1b98f-default-rtdb.firebaseio.com').replace(/\/$/, '');
    const r = await fetch(`${dbUrl}/uidNames/${encodeURIComponent(uid)}.json?auth=${encodeURIComponent(idToken)}`);
    if (!r.ok) return null;
    const uname = await r.json();
    return (uname && typeof uname === 'string') ? uname : null;
  } catch (_) {
    return null;
  }
}

/** يضمن أن معرّف الجهاز (FCM أو WebPush) مرتبط بحساب واحد فقط ويحذفه من أي حساب سابق على نفس الهاتف */
async function claimExclusiveToken(dbUrl, adminToken, kind, tokenId, ownerHandle) {
  if (!tokenId || !ownerHandle) return 0;
  const cleanId = String(tokenId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanId) return 0;
  const nodeName = kind === 'fcm' ? 'fcmTokens' : 'pushSubscriptions';
  const authHdr = { Authorization: `Bearer ${adminToken}` };
  let cleaned = 0;

  // 1) تحقق سريع من المالك المسجل سابقاً
  const ownerUrl = `${dbUrl}/deviceTokenOwners/${kind}/${encodeURIComponent(cleanId)}.json`;
  const prevRes = await fetch(ownerUrl, { headers: authHdr }).catch(() => null);
  const prevOwner = (prevRes && prevRes.ok) ? await prevRes.json().catch(() => null) : null;

  if (prevOwner && typeof prevOwner === 'string' && prevOwner !== ownerHandle) {
    await fetch(`${dbUrl}/${nodeName}/${encodeURIComponent(prevOwner)}/${encodeURIComponent(cleanId)}.json`, {
      method: 'DELETE',
      headers: authHdr
    }).catch(() => {});
    cleaned++;
  }

  // 2) إذا لم يكن مسجلاً في deviceTokenOwners بعد (حساب قديم سجل خروج قبل التحديث)، امسح أي نسخ متبقية لنفس الجهاز
  if (!prevOwner || prevOwner !== ownerHandle) {
    const allRes = await fetch(`${dbUrl}/${nodeName}.json`, { headers: authHdr }).catch(() => null);
    if (allRes && allRes.ok) {
      const allUsers = await allRes.json().catch(() => null);
      if (allUsers && typeof allUsers === 'object') {
        const dels = [];
        for (const [u, map] of Object.entries(allUsers)) {
          if (u !== ownerHandle && map && typeof map === 'object' && Object.prototype.hasOwnProperty.call(map, cleanId)) {
            dels.push(
              fetch(`${dbUrl}/${nodeName}/${encodeURIComponent(u)}/${encodeURIComponent(cleanId)}.json`, {
                method: 'DELETE',
                headers: authHdr
              }).catch(() => {})
            );
            cleaned++;
          }
        }
        if (dels.length) await Promise.all(dels);
      }
    }
  }

  // 3) تثبيت المالك الحالي للجهاز
  await fetch(ownerUrl, {
    method: 'PUT',
    headers: { ...authHdr, 'Content-Type': 'application/json' },
    body: JSON.stringify(ownerHandle)
  }).catch(() => {});

  return cleaned;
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

    // تنزيل آمن للصور والفيديوهات برأس Content-Disposition: attachment واكتشاف الصيغة الحقيقية (JPG/PNG) من بايتات الملف
    if ((url.pathname === '/media/download' || url.pathname.startsWith('/media/download/')) && request.method === 'GET') {
      const rawUrl = String(url.searchParams.get('url') || '').trim();
      const pathTail = url.pathname.startsWith('/media/download/') ? decodeURIComponent(url.pathname.slice('/media/download/'.length)) : '';
      const rawName = String(url.searchParams.get('name') || pathTail || 'mogtam3-photo').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 72) || 'mogtam3-photo';
      let target;
      try {
        target = new URL(rawUrl);
      } catch (_) {
        return J({ ok: false, error: 'invalid_url' }, 400);
      }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') {
        return J({ ok: false, error: 'invalid_protocol' }, 400);
      }
      const host = target.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ||
        host.includes(':')
      ) {
        return J({ ok: false, error: 'blocked_host' }, 403);
      }
      try {
        // استدعاء مباشر عبر Service Binding لصور تليجرام (red-snowflake-1dad) لتفادي حظر Worker-to-Worker (Error 1042)
        const upstream = (host === 'red-snowflake-1dad.tarek-hammam-print.workers.dev' && env.MEDIA_WORKER)
          ? await env.MEDIA_WORKER.fetch(new Request(target.toString(), { method: 'GET' }))
          : await fetch(target.toString(), {
              redirect: 'follow',
              headers: { 'User-Agent': 'Mogtam3MediaDownloader/1.0' }
            });
        if (!upstream.ok) return J({ ok: false, error: 'upstream_' + upstream.status }, 502);

        const buf = await upstream.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const headerCt = String(upstream.headers.get('content-type') || '').toLowerCase();

        // اكتشاف الصيغة الحقيقية من Magic Bytes (لأن تليجرام يرجع application/octet-stream)
        let mime = '';
        let ext = '';
        if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
          mime = 'image/jpeg'; ext = 'jpg';
        } else if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
          mime = 'image/png'; ext = 'png';
        } else if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
          mime = 'image/gif'; ext = 'gif';
        } else if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
          mime = 'image/webp'; ext = 'webp';
        } else if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
          mime = 'video/mp4'; ext = 'mp4';
        } else if (headerCt.startsWith('image/png')) {
          mime = 'image/png'; ext = 'png';
        } else if (headerCt.startsWith('image/jpeg') || headerCt.startsWith('image/jpg')) {
          mime = 'image/jpeg'; ext = 'jpg';
        } else if (headerCt.startsWith('image/webp')) {
          mime = 'image/webp'; ext = 'webp';
        } else if (headerCt.startsWith('image/gif')) {
          mime = 'image/gif'; ext = 'gif';
        } else if (headerCt.startsWith('video/')) {
          mime = headerCt.split(';')[0]; ext = headerCt.includes('webm') ? 'webm' : 'mp4';
        } else if (headerCt.startsWith('image/') || headerCt.includes('octet-stream')) {
          mime = 'image/jpeg'; ext = 'jpg';
        } else {
          return J({ ok: false, error: 'unsupported_media_type' }, 415);
        }

        const finalName = `${rawName}.${ext}`;
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(bytes.byteLength),
            'Content-Disposition': `attachment; filename="${finalName}"; filename*=UTF-8''${encodeURIComponent(finalName)}`,
            'X-Content-Type-Options': 'nosniff',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=3600'
          }
        });
      } catch (e) {
        return J({ ok: false, error: String(e?.message || e) }, 502);
      }
    }

    // ربط معرّف هذا الجهاز بالحساب المسجل دخول حالياً فقط وحذفه من أي حسابات سابقة على نفس الهاتف
    if (url.pathname === '/push/claim' && request.method === 'POST') {
      const caller = await getVerifiedCaller(request, env);
      if (!caller) return J({ ok: false, error: 'unauthorized' }, 401);
      let body;
      try { body = await request.json(); } catch (_) { return J({ ok: false, error: 'bad_json' }, 400); }
      try {
        const dbUrl = String(env.FIREBASE_DB_URL || 'https://mogtam3-1b98f-default-rtdb.firebaseio.com').replace(/\/$/, '');
        const token = await getFirebaseToken(env.FIREBASE_SERVICE_ACCOUNT);
        let cleaned = 0;
        if (body.fcmTokenId) cleaned += await claimExclusiveToken(dbUrl, token, 'fcm', body.fcmTokenId, caller);
        if (body.webSubId) cleaned += await claimExclusiveToken(dbUrl, token, 'web', body.webSubId, caller);
        return J({ ok: true, owner: caller, cleaned });
      } catch (e) {
        return J({ ok: false, error: String(e?.message || e) }, 500);
      }
    }

    // فك ارتباط الجهاز عند تسجيل الخروج
    if (url.pathname === '/push/unclaim' && request.method === 'POST') {
      const caller = await getVerifiedCaller(request, env);
      if (!caller) return J({ ok: false, error: 'unauthorized' }, 401);
      let body;
      try { body = await request.json(); } catch (_) { return J({ ok: false, error: 'bad_json' }, 400); }
      try {
        const dbUrl = String(env.FIREBASE_DB_URL || 'https://mogtam3-1b98f-default-rtdb.firebaseio.com').replace(/\/$/, '');
        const token = await getFirebaseToken(env.FIREBASE_SERVICE_ACCOUNT);
        const authHdr = { Authorization: `Bearer ${token}` };
        const ops = [];
        if (body.fcmTokenId) {
          const id = String(body.fcmTokenId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
          if (id) {
            ops.push(fetch(`${dbUrl}/fcmTokens/${encodeURIComponent(caller)}/${encodeURIComponent(id)}.json`, { method: 'DELETE', headers: authHdr }).catch(() => {}));
            ops.push(fetch(`${dbUrl}/deviceTokenOwners/fcm/${encodeURIComponent(id)}.json`, { method: 'DELETE', headers: authHdr }).catch(() => {}));
          }
        }
        if (body.webSubId) {
          const id = String(body.webSubId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
          if (id) {
            ops.push(fetch(`${dbUrl}/pushSubscriptions/${encodeURIComponent(caller)}/${encodeURIComponent(id)}.json`, { method: 'DELETE', headers: authHdr }).catch(() => {}));
            ops.push(fetch(`${dbUrl}/deviceTokenOwners/web/${encodeURIComponent(id)}.json`, { method: 'DELETE', headers: authHdr }).catch(() => {}));
          }
        }
        await Promise.all(ops);
        return J({ ok: true });
      } catch (e) {
        return J({ ok: false, error: String(e?.message || e) }, 500);
      }
    }

    if (url.pathname === '/push/send' && request.method === 'POST') {
      const caller = await getVerifiedCaller(request, env);
      if (!caller) return J({ ok: false, error: 'unauthorized' }, 401);
      let body;
      try { body = await request.json(); } catch (_) { return J({ ok: false, error: 'bad_json' }, 400); }

      const to = String(body.to || '').trim();
      if (!to || to === caller) return J({ ok: true, skipped: 'self_or_empty' });

      const excludeFcmId = String(body.excludeFcmId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      const excludeSubId = String(body.excludeSubId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

      const payload = {
        to,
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
        const authHdr = { Authorization: `Bearer ${token}` };
        const [fcmRes, subRes] = await Promise.all([
          fetch(`${dbUrl}/fcmTokens/${encodeURIComponent(to)}.json`, { headers: authHdr }),
          fetch(`${dbUrl}/pushSubscriptions/${encodeURIComponent(to)}.json`, { headers: authHdr })
        ]);
        const fcmMap = fcmRes.ok ? (await fcmRes.json()) : null;
        const subs = subRes.ok ? (await subRes.json()) : null;

        let fcmSent = 0, sent = 0, removed = 0;

        // 1) إشعارات أندرويد الأصلية (Native FCM HTTP v1)
        if (fcmMap && typeof fcmMap === 'object') {
          const sa = typeof env.FIREBASE_SERVICE_ACCOUNT === 'string' ? JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) : env.FIREBASE_SERVICE_ACCOUNT;
          const projectId = sa.project_id || 'mogtam3-1b98f';
          for (const [tid, entry] of Object.entries(fcmMap).slice(0, 10)) {
            // لا ترسل أبداً لنفس جهاز المُرسل (لو كان الحساب السابق ما زال عالقاً عليه) وامسحه فوراً
            if (excludeFcmId && tid === excludeFcmId) {
              removed++;
              await fetch(`${dbUrl}/fcmTokens/${encodeURIComponent(to)}/${encodeURIComponent(tid)}.json`, {
                method: 'DELETE',
                headers: authHdr
              }).catch(() => {});
              continue;
            }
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
                      to,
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
                    headers: authHdr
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
            if (excludeSubId && subId === excludeSubId) {
              removed++;
              await fetch(`${dbUrl}/pushSubscriptions/${encodeURIComponent(to)}/${encodeURIComponent(subId)}.json`, {
                method: 'DELETE',
                headers: authHdr
              }).catch(() => {});
              continue;
            }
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
                  headers: authHdr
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
