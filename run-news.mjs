/**
 * تشغيل دورة نشر القنوات من GitHub Actions أو من جهازك (بدون Cloudflare):
 *   FIREBASE_DB_URL=https://... node tools/run-news.mjs            # نشر فعلي
 *   FIREBASE_DB_URL=https://... node tools/run-news.mjs --dry      # تجربة بلا نشر
 *   ... node tools/run-news.mjs --channel=<معرّف القناة>
 * يستخدم نفس منطق NEWS-WORKER.js. يتطلب Node 20 أو أحدث.
 */
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function main(env = process.env, argv = process.argv.slice(2)) {
  const here = dirname(fileURLToPath(import.meta.url));
  const copy = join(mkdtempSync(join(tmpdir(), 'news-')), 'news-worker.mjs');   // ‎.js‎ بلا "type":"module" فننسخه كـ ‎.mjs‎
  copyFileSync(join(here, '..', 'NEWS-WORKER.js'), copy);
  const { runNewsCycle } = await import(pathToFileURL(copy).href);
  const only = (argv.find(a => a.startsWith('--channel=')) || '').slice(10) || undefined;
  const report = await runNewsCycle({ SUBREQUEST_BUDGET: '400', ...env }, { dry: argv.includes('--dry'), only });
  console.log(`قنوات: ${report.channels.length} | طلبات: ${report.used} | ${report.durationMs}ms`);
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
