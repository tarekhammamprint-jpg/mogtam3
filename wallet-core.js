/*
 * wallet-core.js — نواة المحفظة المشتركة (مجتمعنا)
 * ------------------------------------------------------------------
 * كل العمليات المالية في المنصة تمر من هنا: الإيداع، السحب، الإعلانات،
 * الاشتراك في المجتمعات. بهذا تكون المعادلة الحسابية واحدة في كل مكان.
 *
 * النموذج المحاسبي:
 *   - الدفتر (ledger) سجل لا يُحذف؛ الرصيد يُحسب منه دائمًا ولا يُخزَّن.
 *   - bucket "main"     = رصيد إيداع (للإعلانات والاشتراكات) — لا يُسحب نقدًا.
 *   - bucket "earnings" = أرباح (من اشتراكات مجتمعاتك) — قابلة للسحب.
 *   - الإنفاق يستهلك رصيد الإيداع أولًا ثم الأرباح. السحب من الأرباح فقط.
 *   - الحالات: held (محجوز) | confirmed (مؤكد) | reversed (معكوس، لا يُحسب).
 *   - العكس (reversed) يُلغي أثر العملية بالكامل، فلا حاجة لقيد "استرداد" إضافي.
 *
 * ملاحظة أمنية: هذه الطبقة تعمل في المتصفح، وهي تمنع الأخطاء الحسابية والسباقات
 * العادية (قفل لكل محفظة + معاملات ذرية)، لكنها لا تمنع مستخدمًا خبيثًا.
 * الحماية الحقيقية تتطلب Firebase Authentication + قواعد (انظر WALLET-MVP.md).
 */
import {
  ref, get, set, update, push, runTransaction, query, orderByChild, equalTo
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";

let DB = null;
export function initWalletCore(db) { if (db) DB = db; return DB; }
const need = () => { if (!DB) throw new Error('WalletCore: call initWalletCore(db) first'); return DB; };

/* ───────────── الإعدادات (عدّلها هنا فقط) ───────────── */
export const CONFIG = {
  minWithdraw: { EGP: 50, USD: 5 },
  // عمولة المنصة على اشتراكات المجتمعات (0.10 = 10%) تغطي تكاليف البث والتشغيل. غيّرها من هنا أو عرّف window.PLATFORM_COMMUNITY_FEE_RATE قبل تحميل الصفحة.
  communityFeeRate: (typeof window !== 'undefined' && Number.isFinite(Number(window.PLATFORM_COMMUNITY_FEE_RATE)) && Number(window.PLATFORM_COMMUNITY_FEE_RATE) >= 0 && Number(window.PLATFORM_COMMUNITY_FEE_RATE) <= 0.5) ? Number(window.PLATFORM_COMMUNITY_FEE_RATE) : 0.10,
  lockTtlMs: 15000
};
export const SYMBOL = { EGP: 'ج.م', USD: 'USD' };

export class WalletError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data; }
}

/* ───────────── أدوات ───────────── */
export const r2 = (n) => Math.round((Number(n) || 0) * 100 + Number.EPSILON) / 100;
export const fmt = (n, c = 'EGP') =>
  `${r2(n).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${SYMBOL[c] || c}`;
export const safeKey = (s) => String(s ?? '').replace(/[.#$\[\]\/\s]/g, '_');
const DAY = 86400000;

/* ───────────── تطبيع الدفتر وحساب الأرصدة ───────────── */
const CONFIRMED = new Set(['confirmed', 'available', 'paid']);
const DEAD = new Set(['reversed', 'rejected', 'cancelled', 'canceled', 'failed']);

export function guessKind(x) {
  if (x.kind) return x.kind;
  if (x.depositRequestId) return 'deposit';
  if (x.withdrawalId) return 'withdrawal';
  if (x.adId) return x.direction === 'debit' ? 'ad_funding' : 'ad_refund';
  if (x.communityId) {
    if (x.direction === 'debit') return 'subscription';
    // دخل اشتراك: قيود قديمة قد تفتقد memberId، فنعتمد أيضًا على gross/fee أو عنوان «اشتراك عضو…»
    return (x.memberId || x.gross !== undefined || String(x.title || '').startsWith('اشتراك عضو')) ? 'subscription_income' : 'refund';
  }
  if (x.direction !== 'debit' && x.bucket === 'ads') return 'deposit';
  return 'other';
}

/** يحوّل الدفتر الخام (بما فيه القديم) إلى قيود موحّدة قابلة للحساب. */
export function normalize(ledger = [], withdrawals = []) {
  const out = [];
  const reversedDebits = ledger.filter(x => DEAD.has(x.status) && x.direction === 'debit' && x.communityId);
  const linkedWithdrawals = new Set(ledger.map(x => x.withdrawalId).filter(Boolean));

  for (const x of ledger) {
    if (DEAD.has(x.status)) continue;
    const amount = r2(x.amount);
    if (!(amount > 0)) continue;
    const currency = x.currency || 'EGP';
    const direction = x.direction === 'debit' ? 'debit' : 'credit';
    // إصلاح بيانات قديمة: كان الرفض يعكس الحجز ويضيف قيد استرداد أيضًا (استرداد مزدوج).
    if (direction === 'credit' && !x.kind && x.communityId &&
        String(x.title || '').startsWith('استرداد اشتراك') &&
        reversedDebits.some(d => d.communityId === x.communityId && (d.currency || 'EGP') === currency && r2(d.amount) === amount)) continue;

    const kind = guessKind({ ...x, direction });
    // أرباح اشتراكات المجتمعات تذهب دائمًا إلى «الأرباح» القابلة للسحب، حتى لو سُجّل القيد القديم بـ bucket=ads/main.
    const bucket = (kind === 'subscription_income' && direction === 'credit') ? 'earnings'
      : (x.bucket === 'ads' || x.bucket === 'main') ? 'main' : 'earnings';
    const state = x.status === 'held' ? 'held' : (x.status === undefined || CONFIRMED.has(x.status)) ? 'confirmed' : 'pending';
    out.push({ ...x, amount, currency, direction, bucket, state, kind });
  }

  // طلبات سحب قديمة لم تكن تخصم من الرصيد: نحاكي خصمها هنا حتى لا يُسحب نفس الرصيد مرتين.
  for (const w of withdrawals) {
    if (w.holdLedgerId || linkedWithdrawals.has(w.id)) continue;
    const st = w.status || 'pending';
    const state = ['pending', 'under_review', 'processing'].includes(st) ? 'held' : st === 'paid' ? 'confirmed' : null;
    if (!state) continue;
    out.push({
      id: `legacy_${w.id}`, amount: r2(w.amount), currency: w.currency || 'EGP', direction: 'debit',
      bucket: 'earnings', state, kind: 'withdrawal', title: 'طلب سحب', status: st, createdAt: w.createdAt, legacy: true, withdrawalId: w.id
    });
  }
  return out;
}

export function emptySummary(currency = 'EGP') {
  return { currency, mainIn: 0, earnIn: 0, spent: 0, withdrawn: 0, heldSpend: 0, heldWithdraw: 0, pendingIn: 0,
    main: 0, earnings: 0, available: 0, withdrawable: 0, held: 0, deficit: 0 };
}

export function summarize(entries) {
  const res = { EGP: emptySummary('EGP'), USD: emptySummary('USD') };
  for (const e of entries) {
    const s = res[e.currency] || (res[e.currency] = emptySummary(e.currency));
    if (e.direction === 'credit') {
      if (e.state === 'confirmed') { if (e.bucket === 'main') s.mainIn += e.amount; else s.earnIn += e.amount; }
      else if (e.state === 'pending') s.pendingIn += e.amount;
    } else {
      const isW = e.kind === 'withdrawal';
      if (e.state === 'confirmed') { if (isW) s.withdrawn += e.amount; else s.spent += e.amount; }
      else { if (isW) s.heldWithdraw += e.amount; else s.heldSpend += e.amount; }
    }
  }
  for (const s of Object.values(res)) {
    const outflow = s.spent + s.heldSpend;                 // إنفاق مؤكد + محجوز
    const fromMain = Math.min(outflow, s.mainIn);          // يُنفق رصيد الإيداع أولًا
    const fromEarn = outflow - fromMain;
    const main = s.mainIn - fromMain;
    const earn = s.earnIn - fromEarn - s.withdrawn - s.heldWithdraw;
    s.main = r2(main);
    s.earnings = r2(Math.max(0, earn));
    s.deficit = earn < -0.004 ? r2(-earn) : 0;             // عجز = بيانات قديمة غير متسقة
    s.available = r2(Math.max(0, main + Math.min(0, earn)) + Math.max(0, earn));
    s.withdrawable = s.earnings;
    s.held = r2(s.heldSpend + s.heldWithdraw);
    s.pendingIn = r2(s.pendingIn);
  }
  return res;
}

export async function loadWallet(uid) {
  const db = need();
  const [l, w] = await Promise.all([get(ref(db, `wallets/${uid}/ledger`)), get(ref(db, `wallets/${uid}/withdrawals`))]);
  const ledger = [], withdrawals = [];
  if (l.exists()) l.forEach(x => { ledger.push({ id: x.key, ...x.val() }); });
  if (w.exists()) w.forEach(x => { withdrawals.push({ id: x.key, ...x.val() }); });
  const entries = normalize(ledger, withdrawals);
  return { ledger, withdrawals, entries, balances: summarize(entries) };
}

/* ───────────── قفل المحفظة + معاملات ذرية ───────────── */
export async function withLock(uid, fn) {
  const db = need();
  const lockRef = ref(db, `wallets/${uid}/lock`);
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const res = await runTransaction(lockRef, cur => {
    if (cur && cur.exp > Date.now()) return;               // محفظة مشغولة
    return { token, exp: Date.now() + CONFIG.lockTtlMs };
  });
  if (!res.committed) throw new WalletError('busy', 'هناك عملية أخرى قيد التنفيذ على المحفظة. حاول بعد ثوانٍ.');
  try { return await fn(); }
  finally { await runTransaction(lockRef, cur => (cur && cur.token === token) ? null : cur).catch(() => {}); }
}

/** يغيّر عقدة فقط إذا حقق الشرط، وبشكل ذري. يرجع القيمة السابقة عند النجاح أو null. */
export async function claimNode(path, fn) {
  const db = need();
  let applied = false, prev = null;
  const res = await runTransaction(ref(db, path), cur => {
    applied = false;
    if (cur === null) return cur;                          // قد تكون قيمة تخمينية: يتحقق الخادم ثم يعيد المحاولة
    const patch = fn(cur);
    if (!patch) return;                                    // إلغاء
    applied = true; prev = cur;
    return { ...cur, ...patch };
  });
  return (res.committed && applied) ? prev : null;
}

export async function transitionLedger(uid, key, from, to, extra = {}) {
  const prev = await claimNode(`wallets/${uid}/ledger/${key}`, cur =>
    cur.status === from ? { status: to, [`${to}At`]: Date.now(), ...extra } : null);
  return !!prev;
}

/* ───────────── عمليات أساسية ───────────── */
export async function creditWallet({ uid, currency = 'EGP', amount, bucket = 'earnings', kind, title, key, fields = {} }) {
  const db = need();
  amount = r2(amount);
  if (!(amount > 0)) throw new WalletError('amount', 'المبلغ غير صالح');
  const id = key || push(ref(db, `wallets/${uid}/ledger`)).key;
  const entry = { amount, currency, direction: 'credit', bucket, status: 'confirmed', kind, title, createdAt: Date.now(), ...fields };
  let created = false;
  await runTransaction(ref(db, `wallets/${uid}/ledger/${id}`), cur => {   // idempotent: لا يُكرَّر نفس المفتاح
    created = false;
    if (cur !== null) return;
    created = true; return entry;
  });
  return { key: id, created };
}

export async function holdFunds({ uid, currency = 'EGP', amount, kind, title, key, fields = {}, extra = {}, from = 'available' }) {
  const db = need();
  amount = r2(amount);
  if (!(amount > 0)) throw new WalletError('amount', 'المبلغ غير صالح');
  return withLock(uid, async () => {
    const w = await loadWallet(uid);
    const b = w.balances[currency] || emptySummary(currency);
    const limit = from === 'withdrawable' ? b.withdrawable : b.available;
    if (amount > limit + 0.004) {
      throw new WalletError('insufficient',
        `${from === 'withdrawable' ? 'الأرباح القابلة للسحب' : 'رصيدك المتاح'} ${fmt(limit, currency)} وهو أقل من ${fmt(amount, currency)}.`, { limit });
    }
    const id = key || push(ref(db, `wallets/${uid}/ledger`)).key;
    const entry = { amount, currency, direction: 'debit', bucket: 'spend', status: 'held', kind, title, createdAt: Date.now(), ...fields };
    const extras = typeof extra === 'function' ? extra(id) : extra;
    await update(ref(db), { [`wallets/${uid}/ledger/${id}`]: entry, ...extras });   // كل شيء أو لا شيء
    return { key: id, entry };
  });
}

export const confirmHold = (uid, key, extra) => transitionLedger(uid, key, 'held', 'confirmed', extra);
export const reverseHold = (uid, key, extra) => transitionLedger(uid, key, 'held', 'reversed', extra);

export async function notify(uid, data) {
  if (!uid) return;
  try { await push(ref(need(), `users/${uid}/notifications`), { type: 'system', timestamp: Date.now(), read: false, ...data }); } catch (_) {}
}
const adminHandle = () => (window.PLATFORM_ADMIN_HANDLES || ['اسلام'])[0].replace(/^@/, '');

/* ───────────── الإيداع ───────────── */
export async function requestDeposit({ uid, amount, currency, purpose, reference, receiptUrl, referenceCode }) {
  const db = need();
  amount = r2(amount);
  if (!(amount > 0)) throw new WalletError('amount', 'أدخل مبلغًا صحيحًا.');
  const rr = push(ref(db, 'depositRequests'));
  const data = { requestId: rr.key, referenceCode, userId: uid, amount, currency, purpose, reference: reference || '', receiptUrl,
    status: 'pending', createdAt: Date.now(), submittedBy: uid };
  await set(rr, data);
  await notify(adminHandle(), { type: 'deposit_request', from: uid, depositRequestId: rr.key, amount, currency, purpose, status: 'pending' });
  return data;
}

export async function adminConfirmDeposit(adminId, id) {
  const db = need();
  const snap = await get(ref(db, `depositRequests/${id}`));
  if (!snap.exists() || snap.val().status !== 'pending') throw new WalletError('done', 'هذا الطلب تمت مراجعته مسبقًا.');
  const x = snap.val();
  // رصيد الإيداع (main): للإعلانات والاشتراكات فقط، ولا يُسحب نقدًا.
  await creditWallet({ uid: x.userId, currency: x.currency, amount: x.amount, bucket: 'main', kind: 'deposit', key: `dep_${id}`,
    title: x.purpose === 'ads' ? 'إيداع رصيد إعلانات' : 'إيداع رصيد اشتراكات',
    fields: { reference: x.referenceCode || id, depositRequestId: id } });
  const prev = await claimNode(`depositRequests/${id}`, cur => cur.status === 'pending' ? { status: 'confirmed', reviewedBy: adminId, reviewedAt: Date.now() } : null);
  if (prev) await notify(x.userId, { text: `تم تأكيد إيداعك بقيمة ${fmt(x.amount, x.currency)} وإضافته إلى رصيدك.` });
  return x;
}

export async function adminRejectDeposit(adminId, id, reason) {
  const prev = await claimNode(`depositRequests/${id}`, cur => cur.status === 'pending'
    ? { status: 'rejected', rejectionReason: reason, reviewedBy: adminId, reviewedAt: Date.now() } : null);
  if (!prev) throw new WalletError('done', 'هذا الطلب تمت مراجعته مسبقًا.');
  await notify(prev.userId, { text: `تم رفض طلب الإيداع ${prev.referenceCode || id}: ${reason}` });
  return prev;
}

/* ───────────── السحب ───────────── */
export async function requestWithdrawal({ uid, amount, currency, method, account }) {
  const db = need();
  amount = r2(amount);
  const min = CONFIG.minWithdraw[currency] || 0;
  if (!(amount > 0)) throw new WalletError('amount', 'أدخل مبلغًا صحيحًا.');
  if (amount < min) throw new WalletError('min', `الحد الأدنى للسحب ${fmt(min, currency)}.`);
  if (!String(account || '').trim()) throw new WalletError('account', 'أدخل بيانات الحساب أو المحفظة.');
  const wid = push(ref(db, `wallets/${uid}/withdrawals`)).key;
  const now = Date.now();
  const record = { id: wid, amount, currency, method, account: String(account).trim(), status: 'pending', createdAt: now, requestedBy: uid, holdLedgerId: `wd_${wid}` };
  await holdFunds({
    uid, currency, amount, kind: 'withdrawal', key: `wd_${wid}`, from: 'withdrawable',
    title: 'طلب سحب أرباح', fields: { withdrawalId: wid },
    extra: { [`wallets/${uid}/withdrawals/${wid}`]: record, [`withdrawalRequests/${wid}`]: { ...record, userId: uid } }
  });
  await notify(adminHandle(), { type: 'withdrawal_request', from: uid, withdrawalId: wid, amount, currency });
  return record;
}

export async function cancelWithdrawal(uid, wid) {
  const db = need();
  const prev = await claimNode(`withdrawalRequests/${wid}`, cur => (cur.userId === uid && cur.status === 'pending') ? { status: 'cancelled', cancelledAt: Date.now() } : null);
  if (!prev) throw new WalletError('done', 'لا يمكن إلغاء هذا الطلب (تمت مراجعته أو غير موجود).');
  if (prev.holdLedgerId) await reverseHold(uid, prev.holdLedgerId);
  await update(ref(db, `wallets/${uid}/withdrawals/${wid}`), { status: 'cancelled', cancelledAt: Date.now() });
}

export async function adminProcessWithdrawal(adminId, wid, decision, { reference = '', reason = '' } = {}) {
  const db = need();
  const to = decision === 'paid' ? 'paid' : 'rejected';
  const prev = await claimNode(`withdrawalRequests/${wid}`, cur => ['pending', 'processing'].includes(cur.status)
    ? { status: to, reviewedBy: adminId, reviewedAt: Date.now(), payoutReference: reference, rejectionReason: reason } : null);
  if (!prev) throw new WalletError('done', 'هذا الطلب تمت معالجته مسبقًا.');
  const uid = prev.userId;
  if (prev.holdLedgerId) {
    if (to === 'paid') await confirmHold(uid, prev.holdLedgerId, { payoutReference: reference });
    else await reverseHold(uid, prev.holdLedgerId);
  }
  await update(ref(db, `wallets/${uid}/withdrawals/${wid}`), { status: to, reviewedAt: Date.now(), payoutReference: reference, rejectionReason: reason });
  await notify(uid, to === 'paid'
    ? { type: 'withdrawal_approved', text: `تم تحويل ${fmt(prev.amount, prev.currency)} إلى حسابك.${reference ? ' مرجع التحويل: ' + reference : ''}` }
    : { type: 'withdrawal_rejected', text: `تم رفض طلب السحب (${fmt(prev.amount, prev.currency)}) وإعادة المبلغ إلى أرباحك. السبب: ${reason || 'غير محدد'}` });
  return prev;
}

/** إدراج طلبات السحب القديمة (قبل هذا التحديث) في طابور الإدارة. */
export async function adminIndexLegacyWithdrawals() {
  const db = need();
  const snap = await get(ref(db, 'wallets'));
  let n = 0; const updates = {};
  if (snap.exists()) snap.forEach(u => {
    const wds = u.child('withdrawals');
    if (!wds.exists()) return;
    wds.forEach(w => {
      const v = w.val() || {};
      if (!v.holdLedgerId && ['pending', 'processing', 'under_review'].includes(v.status || 'pending')) {
        updates[`withdrawalRequests/${w.key}`] = { ...v, id: w.key, userId: u.key, status: 'pending', legacy: true }; n++;
      }
    });
  });
  if (n) await update(ref(db), updates);
  return n;
}

/* ───────────── الإعلانات ───────────── */
export function adAccrued(ad, at = Date.now()) {
  const total = Number(ad.totalBudget || 0);
  const start = ad.startTimestamp || ad.createdAt || at;
  const days = Math.max(1, Number(ad.duration) || Math.ceil(((ad.endTimestamp || start + DAY) - start) / DAY));
  if (at <= start) return 0;
  const elapsed = Math.min(days, Math.ceil((at - start) / DAY));   // اليوم الذي بدأ يُحسب كاملًا
  return r2(total * elapsed / days);
}

export async function submitFundedAd(adData) {
  const db = need();
  const uid = adData.owner;
  const total = r2(adData.totalBudget);
  const adRef = push(ref(db, 'ads'));
  const id = adRef.key;
  const holdKey = `adfund_${id}`;
  await holdFunds({
    uid, currency: 'EGP', amount: total, kind: 'ad_funding', key: holdKey, title: `تمويل حملة إعلانية: ${adData.adName || adData.headline || 'إعلان'}`,
    fields: { adId: id },
    extra: { [`ads/${id}`]: { ...adData, id, totalBudget: total, status: 'pending_review', paymentMethod: 'wallet',
      fundingHoldId: holdKey, fundingCurrency: 'EGP', fundingStatus: 'held' } }
  });
  return id;
}

export async function reconcileAds(uid) {
  const db = need();
  const snap = await get(query(ref(db, 'ads'), orderByChild('owner'), equalTo(uid)));
  const changes = [];
  if (!snap.exists()) return changes;
  const ads = []; snap.forEach(x => { ads.push({ id: x.key, ...x.val() }); });
  const now = Date.now();
  for (const ad of ads) {
    if (!ad.fundingHoldId || ad.settledAt) continue;
    const hs = await get(ref(db, `wallets/${uid}/ledger/${ad.fundingHoldId}`));
    if (!hs.exists()) continue;
    const hold = hs.val();
    const live = ['active', 'approved'].includes(ad.status);
    const dead = ['rejected', 'cancelled', 'stopped', 'deleted'].includes(ad.status);

    if (hold.status === 'held') {
      if (live && await confirmHold(uid, ad.fundingHoldId)) {
        await update(ref(db, `ads/${ad.id}`), { fundingStatus: 'funded', fundedAt: now });
        changes.push({ adId: ad.id, type: 'funded' });
      } else if (dead && await reverseHold(uid, ad.fundingHoldId)) {
        await update(ref(db, `ads/${ad.id}`), { fundingStatus: 'refunded', settledAt: now, spentAmount: 0, refundedAmount: r2(ad.totalBudget) });
        changes.push({ adId: ad.id, type: 'refunded', amount: r2(ad.totalBudget) });
      }
      continue;
    }
    if (hold.status === 'confirmed') {
      const ended = ad.endTimestamp && now >= ad.endTimestamp;
      if (!ended && !dead) continue;
      const stopAt = dead ? (ad.stoppedAt || now) : ad.endTimestamp;
      const spent = adAccrued(ad, stopAt);
      const refund = r2(Number(ad.totalBudget || 0) - spent);
      const claimed = await claimNode(`ads/${ad.id}`, cur => cur.settledAt ? null : {
        settledAt: now, spentAmount: spent, refundedAmount: Math.max(0, refund), fundingStatus: 'settled', status: live ? 'ended' : cur.status });
      if (!claimed) continue;
      if (refund > 0.004) {
        await creditWallet({ uid, currency: ad.fundingCurrency || 'EGP', amount: refund, bucket: 'main', kind: 'ad_refund',
          key: `adrefund_${ad.id}`, title: `استرداد المتبقي من حملة: ${ad.adName || ad.headline || 'إعلان'}`, fields: { adId: ad.id } });
      }
      changes.push({ adId: ad.id, type: 'settled', spent, refund: Math.max(0, refund) });
    }
  }
  return changes;
}

export async function stopAd(uid, adId) {
  const prev = await claimNode(`ads/${adId}`, cur => (cur.owner === uid && ['pending_review', 'active', 'approved'].includes(cur.status))
    ? { status: cur.status === 'pending_review' ? 'cancelled' : 'stopped', stoppedAt: Date.now() } : null);
  if (!prev) throw new WalletError('done', 'لا يمكن إيقاف هذا الإعلان.');
  return reconcileAds(uid);
}

export async function adminReviewAd(adminId, adId, decision, reason = '') {
  const approve = decision === 'approve';
  const prev = await claimNode(`ads/${adId}`, cur => cur.status === 'pending_review'
    ? (approve ? { status: 'active', reviewedBy: adminId, reviewedAt: Date.now() }
               : { status: 'rejected', rejectionReason: reason, reviewedBy: adminId, reviewedAt: Date.now() }) : null);
  if (!prev) throw new WalletError('done', 'هذا الإعلان تمت مراجعته مسبقًا.');
  if (prev.fundingHoldId) {
    if (approve) { await confirmHold(prev.owner, prev.fundingHoldId); await update(ref(need(), `ads/${adId}`), { fundingStatus: 'funded', fundedAt: Date.now() }); }
    else { await reverseHold(prev.owner, prev.fundingHoldId); await update(ref(need(), `ads/${adId}`), { fundingStatus: 'refunded', settledAt: Date.now(), spentAmount: 0, refundedAmount: r2(prev.totalBudget) }); }
  }
  return prev;
}

/* ───────────── اشتراكات المجتمعات ───────────── */
export async function requestSubscription({ uid, commId, comm, note = '' }) {
  const db = need();
  const reqRef = `communities/${commId}/requests/${uid}`;
  if (comm?.members?.[uid]) throw new WalletError('member', 'أنت عضو في هذا المجتمع بالفعل.');
  if ((await get(ref(db, reqRef))).exists()) throw new WalletError('pending', 'لديك طلب اشتراك قيد المراجعة.');
  const amount = r2(comm.price), currency = comm.currency || 'EGP', now = Date.now();
  const base = { type: 'paid_subscription', status: 'pending', amount, currency, billingCycle: comm.billingCycle || 'monthly', note, createdAt: now };
  if (!(amount > 0)) { const r = { ...base, paymentStatus: 'free', holdLedgerId: '' }; await set(ref(db, reqRef), r); return r; }
  const key = `sub_${safeKey(commId)}_${safeKey(uid)}_${now}`;
  const r = { ...base, paymentStatus: 'reserved', holdLedgerId: key };
  await holdFunds({ uid, currency, amount, kind: 'subscription', key, title: `اشتراك في مجتمع ${comm.name || ''}`,
    fields: { communityId: commId }, extra: { [reqRef]: r } });
  return r;
}

export async function approveSubscription({ commId, memberId, comm, actor }) {
  const db = need();
  const snap = await get(ref(db, `communities/${commId}/requests/${memberId}`));
  if (!snap.exists()) throw new WalletError('missing', 'الطلب غير موجود أو تمت معالجته.');
  const req = snap.val(), amount = r2(req.amount), currency = req.currency || 'EGP', now = Date.now();
  const owner = comm.admin;
  const updates = {
    [`communities/${commId}/members/${memberId}`]: true,
    [`communities/${commId}/requests/${memberId}`]: null,
    [`communitySubscriptionHistory/${commId}/${memberId}`]: { ...req, status: 'approved', approvedBy: actor, approvedAt: now, paymentStatus: amount > 0 ? 'paid' : 'free' }
  };
  if (amount > 0) {
    let holdKey = req.holdLedgerId;
    if (holdKey) {
      const ok = await confirmHold(memberId, holdKey, { paymentStatus: 'paid' });
      if (!ok) {                                   // ربما تمت الموافقة جزئيًا من قبل: نكمل إن كان القيد مؤكدًا
        const cur = (await get(ref(db, `wallets/${memberId}/ledger/${holdKey}`))).val();
        if (!cur || cur.status !== 'confirmed') throw new WalletError('hold', 'المبلغ المحجوز لهذا الطلب لم يعد متاحًا (تم رفضه أو عكسه).');
      }
    } else {                                       // طلب قديم بلا حجز: يُخصم الآن بشرط كفاية رصيد العضو
      holdKey = `sub_${safeKey(commId)}_${safeKey(memberId)}_${req.createdAt || now}`;
      await holdFunds({ uid: memberId, currency, amount, kind: 'subscription', key: holdKey, title: `اشتراك في مجتمع ${comm.name || ''}`, fields: { communityId: commId } });
      await confirmHold(memberId, holdKey, { paymentStatus: 'paid' });
    }
    const fee = r2(amount * CONFIG.communityFeeRate), net = r2(amount - fee);
    const incomeKey = `subinc_${safeKey(commId)}_${safeKey(memberId)}_${req.createdAt || 0}`;
    await creditWallet({ uid: owner, currency, amount: net, bucket: 'earnings', kind: 'subscription_income', key: incomeKey,
      title: `اشتراك عضو في ${comm.name || 'مجتمعك'}`, fields: { communityId: commId, memberId, gross: amount, fee } });
    if (fee > 0) updates[`platformLedger/${incomeKey}`] = { amount: fee, currency, communityId: commId, memberId, createdAt: now };
  }
  await update(ref(db), updates);
  return { amount, currency };
}

export async function rejectSubscription({ commId, memberId, comm, actor }) {
  const db = need();
  const snap = await get(ref(db, `communities/${commId}/requests/${memberId}`));
  if (!snap.exists()) throw new WalletError('missing', 'الطلب غير موجود أو تمت معالجته.');
  const req = snap.val(), amount = r2(req.amount);
  if (req.holdLedgerId && amount > 0) await reverseHold(memberId, req.holdLedgerId);   // الاسترداد = عكس الحجز فقط
  await update(ref(db), {
    [`communities/${commId}/requests/${memberId}`]: null,
    [`communitySubscriptionHistory/${commId}/${memberId}`]: { ...req, status: 'rejected', rejectedBy: actor, rejectedAt: Date.now(), paymentStatus: amount > 0 ? 'refunded' : 'free' }
  });
  return { amount, currency: req.currency || 'EGP' };
}

/* ───────────── إتاحة عامة ───────────── */
const api = { initWalletCore, CONFIG, WalletError, r2, fmt, loadWallet, normalize, summarize, holdFunds, confirmHold, reverseHold, creditWallet,
  requestDeposit, adminConfirmDeposit, adminRejectDeposit, requestWithdrawal, cancelWithdrawal, adminProcessWithdrawal, adminIndexLegacyWithdrawals,
  submitFundedAd, reconcileAds, stopAd, adminReviewAd, adAccrued, requestSubscription, approveSubscription, rejectSubscription };
if (typeof window !== 'undefined') window.WalletCore = api;
export default api;
