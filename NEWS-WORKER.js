/**
 * NEWS-WORKER.js — النشر الدوري لمقالات القنوات الإخبارية (كل 30 دقيقة)
 * ------------------------------------------------------------------
 * ما يفعله: لكل قناة (حساب isNewsBot) يجلب خلاصات RSS/Atom الخاصة بها، ويستخرج المقالات الجديدة فقط،
 * وينشرها في Firebase على المسار الذي تقرأه الواجهة: newsPosts/{id}
 *   { author, channelId, isNewsBot:true, text, timestamp, ogImage?, sourceName?, link, title }
 *
 * الإعداد (مرة واحدة) — راجع NEWS-CHANNELS.md:
 *  1) انسخ هذا الملف إلى مشروع الـ Worker (يمكن دمجه مع كود /upload الحالي).
 *  2) في الـ Worker الرئيسي:
 *       import { handleNews, runNewsCycle } from './NEWS-WORKER.js';
 *       export default {
 *         async fetch(request, env, ctx) { const n = await handleNews(request, env, ctx); if (n) return n; ...كودك الحالي... },
 *         async scheduled(event, env, ctx) { ctx.waitUntil(runNewsCycle(env)); }
 *       };
 *  3) Cron Trigger: كل 30 دقيقة، أي التعبير:  "0,30 * * * *"   (Workers & Pages › الـ Worker › Settings › Triggers › Cron)
 *  4) المتغيرات (Settings › Variables):
 *       FIREBASE_DB_URL   مثال: https://mogtam3-1b98f-default-rtdb.firebaseio.com
 *       NEWS_ADMIN_KEY    مفتاح سري لتشغيل الاختبار اليدوي /news/run
 *       FIREBASE_AUTH     (اختياري) سر قاعدة البيانات إن كانت القواعد تمنع الكتابة العامة
 *       FETCH_OG          (اختياري) "1" لجلب صورة المقال من صفحته إن لم تتوفر في الخلاصة
 *
 * خلاصات كل قناة تُحدَّد في Firebase:  newsChannels/{معرّف حساب القناة} = { feeds:[ "https://..." ], sourceName:"..." }
 * إن لم تُحدَّد لقناة عامة الموضوع تُستخدم خلاصات افتراضية؛ القنوات المتخصصة بلا خلاصات تُتجاهل مع تقرير واضح
 * (حتى لا تُنشر أخبار خارج موضوعها).
 */

const UA = 'Mozilla/5.0 (compatible; MogtamNews/1.0; +https://tarekhammamprint-jpg.github.io/mogtam3/)';
const CFG = { maxPerRun: 2, firstRunLimit: 2, maxAgeHours: 168, postKeepDays: 7, seenKeepDays: 14, timeoutMs: 9000, summaryChars: 300, budget: 44 };

/* خلاصات عربية موثوقة ومختبرة لكل قناة (بدون 403/429) */
const GENERAL_FEEDS = [
  'https://feeds.bbci.co.uk/arabic/rss.xml',
  'https://www.france24.com/ar/rss',
  'https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/73d0e1b4-532f-45ef-b135-bfdff8b8cab9'
];
const CHANNEL_DEFAULTS = {
  news_arabic:   { topic: 'general',  feeds: GENERAL_FEEDS },
  news_sports:   { topic: 'sports',   feeds: [
    'https://www.winwin.com/rss.xml',
    'https://www.shorouknews.com/sports/rss',
    'https://www.skynewsarabia.com/rss/sport.xml',
    'https://arabic.rt.com/rss/sport/',
    'https://arabic.cnn.com/api/v1/rss/sport/rss.xml',
    'https://www.france24.com/ar/%D8%B1%D9%8A%D8%A7%D8%B6%D8%A9/rss'
  ] },
  news_tech:     { topic: 'tech',     feeds: ['https://www.tech-wd.com/wd/feed/', 'https://www.skynewsarabia.com/rss/technology.xml'] },
  news_economy:  { topic: 'economy',  feeds: ['https://www.skynewsarabia.com/rss/business.xml', 'https://www.france24.com/ar/اقتصاد/rss'] },
  news_health:   { topic: 'health',   feeds: ['https://arabic.cnn.com/api/v1/rss/health/rss.xml', 'https://www.skynewsarabia.com/rss/varieties.xml'] },
  news_cooking:  { topic: 'cooking',  evergreen: true, feeds: ['https://www.elwasfa.com/feed/', 'https://arabic.cnn.com/api/v1/rss/style/rss.xml'] },
  news_travel:   { topic: 'travel',   feeds: ['https://arabic.cnn.com/api/v1/rss/travel/rss.xml', 'https://www.france24.com/ar/ثقافة/rss'] },
  news_religion: { topic: 'religion', feeds: ['https://islamonline.net/feed/'] }
};
const TOPIC_WORDS = {
  sports: ['رياض', 'كرة', 'كورة', 'مباري', 'sport'],
  tech: ['تقن', 'تكنولوج', 'برمج', 'ذكاء', 'tech'],
  economy: ['اقتصاد', 'مال', 'أعمال', 'بورصة', 'economy'],
  health: ['صحة', 'طب', 'health'],
  culture: ['ثقاف', 'فن', 'سينما', 'كتب']
};

/* ───────────── أدوات عامة ───────────── */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function makeCtx(env) { return { env, used: 0, budget: Number(env.SUBREQUEST_BUDGET) || CFG.budget }; }
async function fetchT(ctx, url, init = {}) {
  if (ctx.used >= ctx.budget) throw new Error('budget');            // حد الطلبات الفرعية في الـ Worker
  ctx.used++;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), CFG.timeoutMs);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}
const dbUrl = (env) => String(env.FIREBASE_DB_URL || '').replace(/\/$/, '');
async function fb(ctx, method, path, body, query = '') {
  const token = ctx.env.FIREBASE_ACCESS_TOKEN || '';
  const legacyAuth = !token && ctx.env.FIREBASE_AUTH ? 'auth=' + encodeURIComponent(ctx.env.FIREBASE_AUTH) : '';
  const q = [query, legacyAuth].filter(Boolean).join('&');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetchT(ctx, `${dbUrl(ctx.env)}/${path}.json${q ? '?' + q : ''}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(`Firebase ${method} ${path || '/'}: HTTP ${r.status}`);
  return r.json();
}
async function sha(s) { const b = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 20); }
const newKey = () => 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ───────────── تحليل RSS / Atom (بدون DOMParser) ───────────── */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…' };
const decode = (s) => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const c = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(c); } catch (x) { return m; } }
  return ENT[e.toLowerCase()] ?? m;
});
const unCdata = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const tagText = (xml, name) => { const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')); return m ? unCdata(m[1]).trim() : ''; };
const attrOf = (tag, attr) => { const m = tag.match(new RegExp(`${attr}\\s*=\\s*["']([^"']+)["']`, 'i')); return m ? decode(m[1]) : ''; };
function htmlToText(html) {
  return decode(unCdata(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function clip(s, n) { if (s.length <= n) return s; const c = s.slice(0, n), i = c.lastIndexOf(' '); return (i > n * 0.6 ? c.slice(0, i) : c).trim() + '…'; }
function firstImage(html) { const m = unCdata(html).match(/<img[^>]+src\s*=\s*["']([^"']+)["']/i); return m ? decode(m[1]) : ''; }
const okUrl = (u) => /^https?:\/\//i.test(u || '') ? u : '';

export function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const siteTitle = htmlToText(tagText(xml.replace(/<item[\s\S]*$/i, '').replace(/<entry[\s\S]*$/i, ''), 'title'));
  const items = blocks.map((b) => {
    let link = decode(tagText(b, 'link'));
    if (!link) { const lt = (b.match(/<link\b[^>]*>/gi) || []).find(x => !/rel\s*=\s*["'](self|enclosure|replies)/i.test(x)); link = lt ? attrOf(lt, 'href') : ''; }
    link = link.trim() || decode(tagText(b, 'guid')).trim();
    const rawDesc = tagText(b, 'content:encoded') || tagText(b, 'description') || tagText(b, 'summary') || tagText(b, 'content');
    let img = '';
    const enc = (b.match(/<enclosure\b[^>]*>/gi) || []).find(x => /image/i.test(x) || /\.(jpe?g|png|webp)/i.test(x));
    if (enc) img = attrOf(enc, 'url');
    if (!img) { const mc = (b.match(/<media:(?:content|thumbnail)\b[^>]*>/gi) || []).find(x => !/type\s*=\s*["']video/i.test(x)); if (mc) img = attrOf(mc, 'url'); }
    if (!img) img = firstImage(rawDesc);
    const date = Date.parse(tagText(b, 'pubDate') || tagText(b, 'published') || tagText(b, 'updated') || tagText(b, 'dc:date')) || 0;
    return { title: htmlToText(tagText(b, 'title')), link: okUrl(link), summary: htmlToText(rawDesc), image: okUrl(img), date };
  }).filter(i => i.title && i.link);
  return { siteTitle, items };
}

/* ───────────── القنوات ───────────── */
function topicOf(user) {
  const t = `${user.bio || ''} ${user.channelDesc || ''} ${user.displayName || ''} ${(user.interests || []).join(' ')}`.toLowerCase();
  for (const [k, words] of Object.entries(TOPIC_WORDS)) if (words.some(w => t.includes(w))) return k;
  return 'general';
}
async function loadChannels(ctx) {
  const cfg = (await fb(ctx, 'GET', 'newsChannels')) || {};
  let users = {};
  try { users = (await fb(ctx, 'GET', 'users', undefined, 'orderBy=%22isNewsBot%22&equalTo=true')) || {}; } catch (e) { /* بدون فهرس */ }
  const ids = new Set([...Object.keys(CHANNEL_DEFAULTS), ...Object.keys(cfg), ...Object.keys(users)]);
  return [...ids].map(id => {
    const c = cfg[id] || {}, u = users[id] || {}, def = CHANNEL_DEFAULTS[id] || {};
    const topic = c.topic || def.topic || topicOf(u);
    let feeds = Array.isArray(c.feeds) ? c.feeds : (c.feeds ? Object.values(c.feeds) : []);
    feeds = feeds.filter(f => /^https?:\/\//i.test(f));
    let usedDefault = false;
    if (!feeds.length && Array.isArray(def.feeds) && def.feeds.length) { feeds = def.feeds; usedDefault = true; }
    else if (!feeds.length && topic === 'general') { feeds = GENERAL_FEEDS; usedDefault = true; }
    return { id, name: u.displayName || id, topic, feeds, usedDefault, evergreen: !!def.evergreen, sourceName: c.sourceName || '', active: c.active !== false };
  });
}

/** يحذف منشورات القنوات الإخبارية الأقدم من 7 أيام فقط. منشورات الأعضاء العاديين لا تُمسّ أبداً. */
async function cleanupOldNewsPosts(ctx, dry = false) {
  const cutoff = Date.now() - (CFG.postKeepDays || 7) * 86400000;
  const updates = {};
  try {
    const news = (await fb(ctx, 'GET', 'newsPosts')) || {};
    for (const [id, post] of Object.entries(news)) {
      if (post && typeof post.timestamp === 'number' && post.timestamp < cutoff) {
        updates[`newsPosts/${id}`] = null;
      }
    }
  } catch (e) { /* تجاهل خطأ القراءة */ }
  try {
    // مسح المنشورات الإخبارية القديمة فقط (isNewsBot === true) إن وُجدت في posts؛ منشورات الأعضاء تبقى مدى الحياة
    const legacy = (await fb(ctx, 'GET', 'posts')) || {};
    for (const [id, post] of Object.entries(legacy)) {
      if (post && post.isNewsBot === true && typeof post.timestamp === 'number' && post.timestamp < cutoff) {
        updates[`posts/${id}`] = null;
      }
    }
  } catch (e) { /* تجاهل */ }
  const count = Object.keys(updates).length;
  if (count && !dry) await fb(ctx, 'PATCH', '', updates);
  return count;
}

/* ───────────── دورة النشر ───────────── */
export async function runNewsCycle(env, opts = {}) {
  const ctx = makeCtx(env), t0 = Date.now(), report = { startedAt: t0, channels: [], used: 0, cleaned: 0 };
  if (!dbUrl(env)) throw new Error('FIREBASE_DB_URL غير مضبوط');
  let chans = await loadChannels(ctx);
  if (opts.only) chans = chans.filter(c => c.id === opts.only);
  const status = (await fb(ctx, 'GET', 'newsStatus/channels').catch(() => null)) || {};
  chans.sort((a, b) => (status[a.id]?.lastRun || 0) - (status[b.id]?.lastRun || 0));        // الأقدم خدمةً أولاً
  const statusUpdate = {};
  for (const ch of chans) {
    const res = { id: ch.id, name: ch.name, topic: ch.topic, posted: 0, feeds: ch.feeds.length, errors: [] };
    report.channels.push(res);
    if (!ch.active) { res.skipped = 'القناة موقوفة'; continue; }
    if (!ch.feeds.length) { res.skipped = 'لا توجد خلاصات لهذه القناة (أضفها في newsChannels)'; continue; }
    if (ctx.used >= ctx.budget - 2) { res.skipped = 'تأجيل لحد الطلبات؛ تُخدم في الدورة القادمة'; continue; }
    try {
      const seen = (await fb(ctx, 'GET', `newsSeen/${ch.id}`)) || {}, firstRun = !Object.keys(seen).length;
      const feedList = ch.feeds.slice(), start = Math.floor(t0 / 900000) % feedList.length, picked = [...feedList.slice(start), ...feedList.slice(0, start)];
      const found = []; let okFeeds = 0, tried = 0;
      for (const url of picked) {
        if (okFeeds >= 2 || tried >= 4) break;                      // نكتفي بخلاصتين صالحتين وبأربع محاولات كحد أقصى
        tried++;
        try {
          const r = await fetchT(ctx, url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' } });
          if (!r.ok) { res.errors.push(`${url}: HTTP ${r.status}`); continue; }
          const feed = parseFeed(await r.text());
          if (!feed.items.length) { res.errors.push(`${url}: لا مقالات (خلاصة غير صالحة؟)`); continue; }
          okFeeds++; feed.items.forEach(i => found.push({ ...i, source: ch.sourceName || feed.siteTitle || '' }));
        } catch (e) { res.errors.push(`${url}: ${e.message}`); }
      }
      found.sort((a, b) => (b.date || 0) - (a.date || 0));
      const seenNow = {}, updates = {}, cutoffAge = Date.now() - CFG.maxAgeHours * 3600000, limit = firstRun ? CFG.firstRunLimit : CFG.maxPerRun;
      const normTitle = (s) => String(s || '').toLowerCase().replace(/[\u064B-\u065F\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      for (const it of found) {
        const h = await sha(it.link);
        const th = 't_' + await sha(normTitle(it.title));
        if (seen[h] || seen[th] || seenNow[h] || seenNow[th]) continue;
        seenNow[h] = true; seenNow[th] = true;
        if (res.posted >= limit || (!ch.evergreen && it.date && it.date < cutoffAge)) { if (firstRun) { updates[`newsSeen/${ch.id}/${h}`] = Date.now(); updates[`newsSeen/${ch.id}/${th}`] = Date.now(); } continue; }
        let image = it.image;
        let fullBody = it.summary || '';
        // إذا كان الملخص قصيراً (مانشيت فقط)، نجلب نص المقال الكامل + الصورة من صفحة الخبر في طلب واحد
        if ((fullBody.length < 450 || !image) && env.FETCH_OG === '1' && ctx.used < ctx.budget - 3) {
          const det = await fetchArticleDetails(ctx, it.link);
          if (!image && det.image) image = det.image;
          if (det.body && det.body.length > fullBody.length) fullBody = det.body;
        }
        const bodyText = fullBody && fullBody !== it.title ? clip(fullBody, 5000) : '';
        const text = [it.title, bodyText].filter(Boolean).join('\n\n');
        const post = { author: ch.id, channelId: ch.id, isNewsBot: true, text, title: it.title, timestamp: Date.now() + res.posted };
        if (image) post.ogImage = image;
        if (it.source) post.sourceName = it.source;
        updates[`newsPosts/${newKey()}`] = post; updates[`newsSeen/${ch.id}/${h}`] = Date.now(); updates[`newsSeen/${ch.id}/${th}`] = Date.now(); res.posted++;
      }
      for (const [h, ts] of Object.entries(seen)) if (ts < Date.now() - CFG.seenKeepDays * 86400000) updates[`newsSeen/${ch.id}/${h}`] = null;
      if (!opts.dry && Object.keys(updates).length) await fb(ctx, 'PATCH', '', updates);
      if (opts.dry) res.dry = true;
    } catch (e) { res.errors.push(e.message); }
    statusUpdate[`newsStatus/channels/${ch.id}`] = { lastRun: Date.now(), posted: res.posted, errors: res.errors.slice(0, 3) };
  }
  // تنظيف منشورات القنوات الأقدم من 7 أيام (منشورات الأعضاء لا تُمسّ أبداً)
  if (!opts.only) {
    try { ctx.used = 0; report.cleaned = await cleanupOldNewsPosts(ctx, !!opts.dry); } catch (e) { /* لا يُفشل الدورة */ }
  }
  report.used = ctx.used; report.durationMs = Date.now() - t0;
  if (!opts.dry) {
    statusUpdate['newsStatus/lastRun'] = Date.now(); statusUpdate['newsStatus/summary'] = { channels: report.channels.length, posted: report.channels.reduce((n, c) => n + c.posted, 0), cleaned: report.cleaned, requests: ctx.used };
    try { ctx.used = 0; await fb(ctx, 'PATCH', '', statusUpdate); } catch (e) { /* التقرير لا يُفشل الدورة */ }
  }
  return report;
}

const BOILERPLATE_RE = /(جميع الحقوق محفوظة|ملفات تعريف الارتباط|سياسة الخصوصية|اشترك في النشرة|اقرأ أيضاً|شاهد أيضاً|تابعنا على|المصدر:|©|copyright|cookies)/i;

/** يجلب صورة المقال ونص المقال الكامل من صفحة الخبر (بفقرات نظيفة بدون روابط أو إعلانات). */
async function fetchArticleDetails(ctx, url) {
  try {
    const r = await fetchT(ctx, url, { headers: { 'User-Agent': UA, Accept: 'text/html' } });
    if (!r.ok) return { image: '', body: '' };
    const html = (await r.text()).slice(0, 350000);
    const m = html.match(/<meta[^>]+property\s*=\s*["']og:image["'][^>]*content\s*=\s*["']([^"']+)["']/i)
           || html.match(/<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*property\s*=\s*["']og:image["']/i);
    const image = m ? okUrl(decode(m[1])) : '';

    // التركيز على <article> أو <main> لتجنب القوائم والتذييل
    const scopeMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)
                    || html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    const scope = (scopeMatch ? scopeMatch[1] : html)
      .replace(/<(script|style|noscript|aside|nav|header|footer|form|figure|figcaption)[\s\S]*?<\/\1>/gi, ' ');

    const pMatches = [...scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
    const paras = [];
    const seenP = new Set();
    for (const pm of pMatches) {
      let txt = htmlToText(pm[1]).replace(/https?:\/\/\S+/gi, '').trim();
      if (txt.length < 35) continue;
      if (BOILERPLATE_RE.test(txt)) continue;
      if (seenP.has(txt)) continue;
      seenP.add(txt);
      paras.push(txt);
      if (paras.join('\n\n').length >= 4800) break;
    }
    return { image, body: paras.join('\n\n') };
  } catch (e) {
    return { image: '', body: '' };
  }
}

/* ───────────── مسارات HTTP للتشخيص ───────────── */
const J = (o, s = 200) => new Response(JSON.stringify(o, null, 2), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' } });
export async function handleNews(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/news/')) return null;
  if (url.pathname === '/news/status') {                       // عام: متى آخر نشر؟
    try { const ctx = makeCtx(env), s = await fb(ctx, 'GET', 'newsStatus'); return J({ ok: true, lastRun: s?.lastRun || null, minutesAgo: s?.lastRun ? Math.round((Date.now() - s.lastRun) / 60000) : null, summary: s?.summary || null }); }
    catch (e) { return J({ ok: false, error: e.message }, 500); }
  }
  if (!env.NEWS_ADMIN_KEY || url.searchParams.get('key') !== env.NEWS_ADMIN_KEY) return J({ error: 'unauthorized' }, 401);
  try {
    if (url.pathname === '/news/run') return J(await runNewsCycle(env, { only: url.searchParams.get('channel') || undefined, dry: url.searchParams.get('dry') === '1' }));
    if (url.pathname === '/news/channels') return J(await loadChannels(makeCtx(env)));
  } catch (e) { return J({ error: e.message }, 500); }
  return J({ error: 'not_found' }, 404);
}
