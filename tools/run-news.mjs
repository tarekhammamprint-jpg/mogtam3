/**
 * تشغيل دورة نشر القنوات الإخبارية وتنظيف منشورات القنوات الأقدم من 7 أيام
 * من GitHub Actions كل 30 دقيقة (بدون الحاجة لـ Cloudflare أو Firebase Blaze).
 *
 *   FIREBASE_DB_URL=https://... FIREBASE_SERVICE_ACCOUNT='{...}' node tools/run-news.mjs
 */
import crypto from 'node:crypto';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** يولّد OAuth2 access_token قصير العمر من JSON الخاص بـ Firebase Service Account بدون أي مكتبات خارجية. */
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

export async function main(env = process.env, argv = process.argv.slice(2)) {
  const runEnv = { SUBREQUEST_BUDGET: '400', ...env };
  if (!runEnv.FIREBASE_ACCESS_TOKEN && runEnv.FIREBASE_SERVICE_ACCOUNT) {
    runEnv.FIREBASE_ACCESS_TOKEN = await getAccessTokenFromServiceAccount(runEnv.FIREBASE_SERVICE_ACCOUNT);
  }

  const here = dirname(fileURLToPath(import.meta.url));
  const copy = join(mkdtempSync(join(tmpdir(), 'news-')), 'news-worker.mjs');
  copyFileSync(join(here, '..', 'NEWS-WORKER.js'), copy);
  const { runNewsCycle } = await import(pathToFileURL(copy).href);
  const only = (argv.find(a => a.startsWith('--channel=')) || '').slice(10) || undefined;
  const report = await runNewsCycle(runEnv, { dry: argv.includes('--dry'), only });
  console.log(`قنوات: ${report.channels.length} | طلبات: ${report.used} | حُذف قديم (>7 أيام): ${report.cleaned || 0} | ${report.durationMs}ms`);
  for (const c of report.channels) {
    console.log(` - ${c.id} (${c.topic}): نُشر ${c.posted}${c.skipped ? ' | ' + c.skipped : ''}${c.errors.length ? ' | أخطاء: ' + c.errors.join(' ; ') : ''}`);
  }
  return report;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((r) => {
    const allFailed = r.channels.length > 0 && r.channels.every(c => c.errors.length && !c.posted);
    if (allFailed) { console.error('فشلت كل القنوات.'); process.exit(1); }
  }).catch((e) => { console.error(e); process.exit(1); });
}
