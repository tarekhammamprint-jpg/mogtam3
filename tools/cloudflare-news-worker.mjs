/**
 * mogtam3-news — Cloudflare Worker مخصص للنشر التلقائي للقنوات الإخبارية (Cron كل 15 دقيقة)
 * يعمل 24/7 بدقة 100% بدون الحاجة لـ GitHub Actions أو أي تدخل يدوي.
 */
import { runNewsCycle } from './news-worker.mjs';

let _cachedToken = '';
let _cachedExp = 0;

function b64urlBytes(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function b64urlStr(str) {
  return b64urlBytes(new TextEncoder().encode(str));
}

function pemToArrayBuffer(pem) {
  const clean = pem.replace(/-----BEGIN [A-Z ]+-----/g, '').replace(/-----END [A-Z ]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function getFirebaseAccessToken(saJson) {
  const now = Math.floor(Date.now() / 1000);
  if (_cachedToken && now < _cachedExp - 120) return _cachedToken;

  const sa = typeof saJson === 'string' ? JSON.parse(saJson) : saJson;
  const header = b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64urlStr(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }));
  const unsigned = `${header}.${claim}`;

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const assertion = `${unsigned}.${b64urlBytes(new Uint8Array(sig))}`;

  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });
  if (!res.ok) throw new Error(`OAuth token exchange failed: HTTP ${res.status}`);
  const data = await res.json();
  _cachedToken = data.access_token;
  _cachedExp = now + Number(data.expires_in || 3600);
  return _cachedToken;
}

async function buildRunEnv(env) {
  const runEnv = {
    FIREBASE_DB_URL: env.FIREBASE_DB_URL || 'https://mogtam3-1b98f-default-rtdb.firebaseio.com',
    FETCH_OG: env.FETCH_OG || '1',
    SUBREQUEST_BUDGET: env.SUBREQUEST_BUDGET || '40'
  };
  if (env.FIREBASE_SERVICE_ACCOUNT) {
    runEnv.FIREBASE_ACCESS_TOKEN = await getFirebaseAccessToken(env.FIREBASE_SERVICE_ACCOUNT);
  } else if (env.FIREBASE_AUTH) {
    runEnv.FIREBASE_AUTH = env.FIREBASE_AUTH;
  }
  return runEnv;
}

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Cache-Control': 'no-store'
    }
  });
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const runEnv = await buildRunEnv(env);
        const report = await runNewsCycle(runEnv);
        const posted = report.channels.reduce((n, c) => n + (c.posted || 0), 0);
        console.log(`[mogtam3-news cron] posted=${posted} cleaned=${report.cleaned || 0} used=${report.used} ms=${report.durationMs}`);
      } catch (e) {
        console.error('[mogtam3-news cron error]', e?.message || e);
      }
    })());
  },

  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' } });
    const url = new URL(request.url);
    const dbUrl = String(env.FIREBASE_DB_URL || 'https://mogtam3-1b98f-default-rtdb.firebaseio.com').replace(/\/$/, '');

    if (url.pathname === '/' || url.pathname === '/news/status') {
      try {
        const r = await fetch(`${dbUrl}/newsStatus.json`);
        const s = r.ok ? await r.json() : null;
        return jsonResp({
          ok: true,
          worker: 'mogtam3-news',
          cron: '*/15 * * * *',
          lastRun: s?.lastRun || null,
          minutesAgo: s?.lastRun ? Math.round((Date.now() - s.lastRun) / 60000) : null,
          summary: s?.summary || null
        });
      } catch (e) {
        return jsonResp({ ok: false, error: e.message }, 500);
      }
    }

    if (url.pathname === '/news/run') {
      try {
        const force = url.searchParams.get('force') === '1';
        const only = url.searchParams.get('channel') || undefined;
        // فحص مهلة 10 دقائق إذا لم يكن هناك force
        if (!force) {
          const sr = await fetch(`${dbUrl}/newsStatus/lastRun.json`);
          const lastRun = sr.ok ? Number(await sr.json()) : 0;
          if (lastRun && (Date.now() - lastRun) < 10 * 60 * 1000) {
            return jsonResp({ ok: true, skipped: true, reason: 'cooldown', minutesAgo: Math.round((Date.now() - lastRun) / 60000) });
          }
        }
        const runEnv = await buildRunEnv(env);
        const report = await runNewsCycle(runEnv, { only });
        const posted = report.channels.reduce((n, c) => n + (c.posted || 0), 0);
        return jsonResp({
          ok: true,
          posted,
          cleaned: report.cleaned || 0,
          durationMs: report.durationMs,
          channels: report.channels.map(c => ({ id: c.id, posted: c.posted, skipped: c.skipped || null, errors: c.errors?.slice(0, 2) || [] }))
        });
      } catch (e) {
        return jsonResp({ ok: false, error: e.message }, 500);
      }
    }

    return jsonResp({ ok: false, error: 'not_found' }, 404);
  }
};
