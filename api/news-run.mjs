import crypto from 'node:crypto';
import { copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_DB_URL = 'https://mogtam3-1b98f-default-rtdb.firebaseio.com';
const COOLDOWN_MS = 25 * 60 * 1000; // 25 دقيقة لمنع التكرار عند تعدد الزوار

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getAccessTokenFromServiceAccount(saJson) {
  const sa = typeof saJson === 'string' ? JSON.parse(saJson) : saJson;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }));
  const unsigned = `${header}.${claim}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key);
  const assertion = `${unsigned}.${b64url(sig)}`;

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
  return data.access_token;
}

let cachedWorker = null;
async function loadNewsWorker() {
  if (cachedWorker) return cachedWorker;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', 'NEWS-WORKER.js'),
    join(process.cwd(), 'NEWS-WORKER.js')
  ];
  const src = candidates.find(p => existsSync(p));
  if (!src) throw new Error('NEWS-WORKER.js not found');
  const tmpCopy = join(tmpdir(), 'mogtam3-news-worker.mjs');
  copyFileSync(src, tmpCopy);
  cachedWorker = await import(pathToFileURL(tmpCopy).href);
  return cachedWorker;
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const dbUrl = String(process.env.FIREBASE_DB_URL || DEFAULT_DB_URL).replace(/\/$/, '');
  const query = req.query || {};
  const isStatusOnly = query.status === '1' || query.status === 'true';
  const force = query.force === '1' || query.force === 'true';
  const only = typeof query.channel === 'string' && query.channel.trim() ? query.channel.trim() : undefined;

  try {
    // قراءة حالة آخر نشر (قراءة عامة خفيفة)
    let statusData = null;
    try {
      const sr = await fetch(`${dbUrl}/newsStatus.json`);
      if (sr.ok) statusData = await sr.json();
    } catch (_) {}

    const lastRun = Number(statusData?.lastRun || 0);
    const elapsedMs = lastRun ? (Date.now() - lastRun) : Infinity;
    const minutesAgo = lastRun ? Math.round(elapsedMs / 60000) : null;
    const hasServerAuth = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_AUTH);

    if (isStatusOnly) {
      return res.status(200).json({
        ok: true,
        lastRun: lastRun || null,
        minutesAgo,
        hasServerAuth,
        summary: statusData?.summary || null
      });
    }

    // استخراج المصادقة: إما Service Account من متغيرات Vercel أو توكن المشرف من الواجهة
    const authHeader = String(req.headers?.authorization || '');
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';

    if (!force && elapsedMs < COOLDOWN_MS) {
      return res.status(200).json({
        ok: true,
        skipped: true,
        reason: 'cooldown',
        minutesAgo,
        nextInMinutes: Math.max(1, Math.ceil((COOLDOWN_MS - elapsedMs) / 60000))
      });
    }

    const runEnv = {
      FIREBASE_DB_URL: dbUrl,
      SUBREQUEST_BUDGET: '250',
      FETCH_OG: '1'
    };

    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      runEnv.FIREBASE_ACCESS_TOKEN = await getAccessTokenFromServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT);
    } else if (process.env.FIREBASE_AUTH) {
      runEnv.FIREBASE_AUTH = process.env.FIREBASE_AUTH;
    } else if (bearerToken) {
      // توكن Firebase Auth للمشرف — تتحقق منه قواعد Firebase RTDB مباشرةً
      runEnv.FIREBASE_AUTH = bearerToken;
    } else {
      return res.status(200).json({
        ok: false,
        skipped: true,
        reason: 'no_auth_configured',
        minutesAgo
      });
    }

    // قفل سريع لوقت آخر تشغيل لمنع التضارب بين طلبين متزامنين
    try {
      const lockHeaders = { 'Content-Type': 'application/json' };
      let lockUrl = `${dbUrl}/newsStatus/lastRun.json`;
      if (runEnv.FIREBASE_ACCESS_TOKEN) {
        lockHeaders.Authorization = `Bearer ${runEnv.FIREBASE_ACCESS_TOKEN}`;
      } else if (runEnv.FIREBASE_AUTH) {
        lockUrl += `?auth=${encodeURIComponent(runEnv.FIREBASE_AUTH)}`;
      }
      const lr = await fetch(lockUrl, { method: 'PUT', headers: lockHeaders, body: JSON.stringify(Date.now()) });
      if (lr.status === 401 || lr.status === 403) {
        return res.status(403).json({ ok: false, error: 'unauthorized' });
      }
    } catch (_) {}

    const { runNewsCycle } = await loadNewsWorker();
    const report = await runNewsCycle(runEnv, { only });
    const totalPosted = report.channels.reduce((n, c) => n + (c.posted || 0), 0);

    return res.status(200).json({
      ok: true,
      posted: totalPosted,
      cleaned: report.cleaned || 0,
      durationMs: report.durationMs,
      channels: report.channels.map(c => ({
        id: c.id,
        posted: c.posted,
        skipped: c.skipped || null,
        errors: c.errors?.length ? c.errors.slice(0, 2) : []
      }))
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
}
