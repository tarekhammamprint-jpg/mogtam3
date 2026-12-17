import { ref, onValue, get, query, orderByChild, equalTo } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { db } from "./firebase-config.js";
import * as WC from "./wallet-core.js?v=20261216-wallet2";
import { fmt, r2, guessKind, WalletError, CONFIG } from "./wallet-core.js?v=20261216-wallet2";

WC.initWalletCore(db);

const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
const alertErr = (e, title = 'تعذر تنفيذ العملية') => {
  console.error('[Wallet]', e);
  window.dlgAlert?.(e instanceof WalletError ? e.message : 'حدث خطأ غير متوقع. حاول مرة أخرى.', e instanceof WalletError ? 'warning' : 'danger', title);
};

/* ═════════════════════ الحالة ═════════════════════ */
const S = { uid: null, currency: 'EGP', filter: 'all', ledger: [], withdrawals: [], deposits: [], ads: [], entries: [], balances: {}, unsubs: [], reconciling: false };

/* ═════════════════════ التنسيق ═════════════════════ */
function styles() {
  if ($('walletStyle')) return;
  const s = document.createElement('style'); s.id = 'walletStyle';
  s.textContent = `
  #walletPage{position:fixed;inset:0;z-index:9997;background:#f8fafc;display:none;overflow:auto;direction:rtl;font-family:Cairo,sans-serif;color:#0f172a}
  .wallet-wrap{max-width:1120px;margin:auto;padding:24px 18px 90px}
  .wallet-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:20px}
  .wallet-top h1{font-size:24px;margin:0;font-weight:900}.wallet-top p{font-size:12px;color:#64748b;margin:5px 0 0}
  .wallet-close{background:#fff;border:1px solid #e2e8f0;color:#334155;border-radius:11px;padding:10px 14px;cursor:pointer;font-family:inherit;font-weight:700}
  .wallet-hero{background:linear-gradient(135deg,#1d4ed8,#4338ca 55%,#7c3aed);color:#fff;border-radius:22px;padding:22px;box-shadow:0 12px 35px rgba(37,99,235,.2);margin-bottom:16px}
  .wallet-hero-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
  .wallet-hero h2{margin:0 0 5px;font-size:17px}.wallet-hero p{margin:0;opacity:.8;font-size:12px}
  .wallet-pills{display:flex;gap:6px}.wallet-pill{border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;border-radius:99px;padding:5px 14px;font-family:inherit;font-weight:800;font-size:12px;cursor:pointer}
  .wallet-pill.active{background:#fff;color:#4338ca}
  .wallet-balances{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:18px}
  .wallet-balance{background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.2);padding:13px;border-radius:14px}
  .wallet-balance small{display:block;opacity:.8;font-size:11px;margin-bottom:5px}.wallet-balance strong{font-size:18px;display:block}
  .wallet-balance em{display:block;font-style:normal;font-size:10px;opacity:.7;margin-top:4px;line-height:1.5}
  .wallet-balance.primary{background:rgba(255,255,255,.24)}
  .wallet-alert{margin-top:12px;background:rgba(254,226,226,.95);color:#991b1b;border-radius:10px;padding:9px 12px;font-size:12px}
  .wallet-grid{display:grid;grid-template-columns:1.05fr 1fr;gap:16px}
  .wallet-card{background:#fff;border:1px solid #e2e8f0;border-radius:17px;padding:17px;box-shadow:0 3px 12px rgba(15,23,42,.03)}
  .wallet-card h3{font-size:16px;margin:0 0 5px}.wallet-muted{font-size:12px;color:#64748b;line-height:1.7;margin:0 0 13px}
  .wallet-actions{display:grid;grid-template-columns:1fr 1fr;gap:9px}
  .wallet-action{border:1px solid #dbeafe;background:#eff6ff;color:#1d4ed8;border-radius:12px;padding:13px 9px;text-align:center;font-family:inherit;font-weight:800;cursor:pointer}
  .wallet-action.withdraw{background:#f0fdf4;border-color:#bbf7d0;color:#15803d}.wallet-action.ads{background:#faf5ff;border-color:#e9d5ff;color:#7c3aed;text-decoration:none;display:block}
  .wallet-form{display:grid;gap:9px;margin-top:13px}.wallet-form label{font-size:12px;font-weight:800;color:#475569}
  .wallet-input{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:10px;padding:10px;font-family:inherit;background:#fff}
  .wallet-submit{border:0;background:#1d4ed8;color:#fff;border-radius:10px;padding:11px;font-family:inherit;font-weight:800;cursor:pointer}
  .wallet-submit:disabled{opacity:.55;cursor:not-allowed}.wallet-submit.green{background:#15803d}.wallet-submit.red{background:#dc2626}
  .wallet-deposit-form{margin-top:14px;padding:13px;border:1px solid #bfdbfe;border-radius:14px;background:#f8fbff;grid-column:1/-1}
  .wallet-bank-box{display:grid;gap:5px;padding:11px;border-radius:11px;background:#eff6ff;color:#1e3a8a;font-size:12px;line-height:1.7}
  .wallet-bank-box small{color:#475569}.wallet-deposit-form .wallet-close{width:100%;margin-top:3px}
  .wallet-tabs{display:flex;gap:7px;border-bottom:1px solid #e2e8f0;margin-bottom:11px;overflow:auto}
  .wallet-tab{border:0;background:none;padding:9px 10px;font-family:inherit;font-weight:800;color:#64748b;cursor:pointer;white-space:nowrap}
  .wallet-tab.active{color:#1d4ed8;border-bottom:2px solid #1d4ed8}
  .wallet-row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:11px 0;border-bottom:1px solid #f1f5f9;font-size:12px}
  .wallet-row:last-child{border-bottom:0}.wallet-row .ic{width:34px;height:34px;border-radius:10px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;color:#475569;flex-shrink:0}
  .wallet-row .tx{flex:1;min-width:0}.wallet-row strong{display:block;font-size:13px}.wallet-row small{color:#64748b}
  .wallet-row.muted{opacity:.55}.wallet-row.muted .amt{text-decoration:line-through}
  .wallet-credit{color:#15803d}.wallet-debit{color:#dc2626}
  .wallet-empty{text-align:center;color:#94a3b8;padding:25px 8px;font-size:13px}
  .wallet-notice{background:#fffbeb;border:1px solid #fde68a;color:#92400e;border-radius:12px;padding:11px;font-size:11px;line-height:1.8;margin-top:12px}
  .wallet-status{border-radius:99px;padding:3px 8px;font-size:10px;background:#f1f5f9;color:#475569;white-space:nowrap;display:inline-block;margin-top:3px}
  .wallet-status.held,.wallet-status.pending,.wallet-status.processing{background:#fff7ed;color:#c2410c}
  .wallet-status.confirmed,.wallet-status.paid,.wallet-status.active,.wallet-status.funded{background:#f0fdf4;color:#15803d}
  .wallet-status.rejected,.wallet-status.reversed,.wallet-status.cancelled{background:#fef2f2;color:#b91c1c}
  .wallet-lock{font-size:11px;color:#64748b;margin-top:9px}.wallet-lock i{color:#16a34a}
  .wallet-info{background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;border-radius:10px;padding:9px 11px;font-size:12px;line-height:1.7}
  .wallet-ad{border:1px solid #e2e8f0;border-radius:13px;padding:12px;margin-bottom:9px}
  .wallet-ad-head{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
  .wallet-ad strong{font-size:13px}.wallet-ad .meta{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:9px;font-size:11px;color:#475569}
  .wallet-ad .meta b{display:block;color:#0f172a;font-size:12px}.wallet-ad .bar{height:6px;background:#f1f5f9;border-radius:9px;margin-top:9px;overflow:hidden}
  .wallet-ad .bar i{display:block;height:100%;background:linear-gradient(90deg,#2563eb,#7c3aed)}
  .wallet-mini{border:1px solid #fecaca;background:#fff;color:#dc2626;border-radius:8px;padding:5px 10px;font-family:inherit;font-size:11px;font-weight:800;cursor:pointer}
  .wadm-tabs{display:flex;gap:8px;margin:0 0 16px;flex-wrap:wrap}.wadm-tab{border:1px solid #e2e8f0;background:#fff;border-radius:11px;padding:9px 15px;font-family:inherit;font-weight:800;cursor:pointer;color:#475569}
  .wadm-tab.active{background:#1d4ed8;color:#fff;border-color:#1d4ed8}.wadm-badge{background:#ef4444;color:#fff;border-radius:99px;font-size:10px;padding:1px 7px;margin-right:5px}
  .wadm-card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:16px;margin-bottom:12px;box-shadow:0 3px 12px rgba(15,23,42,.04)}
  .wadm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin-top:12px;font-size:12px}
  .wadm-actions{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap}
  @media(max-width:760px){.wallet-balances{grid-template-columns:1fr 1fr}.wallet-grid{grid-template-columns:1fr}.wallet-top h1{font-size:20px}.wallet-ad .meta{grid-template-columns:1fr 1fr}}
  `;
  document.head.appendChild(s);
}

/* ═════════════════════ التسميات ═════════════════════ */
const STATUS = {
  confirmed: 'مؤكد', held: 'محجوز', pending: 'قيد المراجعة', reversed: 'معكوس', rejected: 'مرفوض', cancelled: 'ملغي', paid: 'تم التحويل',
  processing: 'جارٍ التحويل', under_review: 'تحت الفحص', available: 'مؤكد', active: 'نشط', approved: 'نشط', stopped: 'متوقف', ended: 'منتهي',
  pending_review: 'قيد المراجعة', funded: 'ممول', settled: 'مُسوّى', refunded: 'مُسترد'
};
const statusLabel = s => STATUS[s] || s || 'مؤكد';
const KIND = {
  deposit: ['fa-circle-arrow-down', 'cat-deposit'], ad_funding: ['fa-bullhorn', 'cat-ads'], ad_refund: ['fa-rotate-left', 'cat-ads'],
  subscription: ['fa-crown', 'cat-subs'], subscription_income: ['fa-hand-holding-dollar', 'cat-subs'], refund: ['fa-rotate-left', 'cat-subs'],
  withdrawal: ['fa-building-columns', 'cat-withdraw'], other: ['fa-receipt', 'cat-other']
};
const CATEGORY = { deposit: 'deposit', ad_funding: 'ads', ad_refund: 'ads', subscription: 'subs', subscription_income: 'subs', refund: 'subs', withdrawal: 'withdraw' };
const DEAD = new Set(['reversed', 'rejected', 'cancelled', 'canceled', 'failed']);

/* ═════════════════════ الحسابات والعرض ═════════════════════ */
function recompute() {
  S.entries = WC.normalize(S.ledger, S.withdrawals);
  S.balances = WC.summarize(S.entries);
}

function historyRows() {
  const rows = [];
  const wdById = Object.fromEntries(S.withdrawals.map(w => [w.id, w]));
  for (const x of S.ledger) {
    const kind = guessKind({ ...x, direction: x.direction === 'debit' ? 'debit' : 'credit' });
    let st = DEAD.has(x.status) ? 'reversed' : (x.status || 'confirmed');
    if (kind === 'withdrawal' && x.withdrawalId && wdById[x.withdrawalId]) {
      const ws = wdById[x.withdrawalId].status;
      st = ws === 'paid' ? 'paid' : ws === 'rejected' ? 'rejected' : ws === 'cancelled' ? 'cancelled' : 'pending';
    }
    if (st === 'available') st = 'confirmed';
    rows.push({ id: x.id, kind, title: x.title || (x.bucket === 'ads' ? 'ميزانية إعلانات' : 'عملية'), amount: r2(x.amount), currency: x.currency || 'EGP',
      debit: x.direction === 'debit', status: st, createdAt: x.createdAt || 0, ref: x.reference || x.id, muted: DEAD.has(x.status) });
  }
  for (const e of S.entries.filter(e => e.legacy)) {
    rows.push({ id: e.id, kind: 'withdrawal', title: 'طلب سحب', amount: e.amount, currency: e.currency, debit: true,
      status: e.state === 'confirmed' ? 'paid' : 'pending', createdAt: e.createdAt || 0, ref: e.withdrawalId });
  }
  for (const d of S.deposits.filter(d => d.status !== 'confirmed')) {
    rows.push({ id: d.id, kind: 'deposit', title: d.purpose === 'ads' ? 'طلب إيداع — إعلانات' : 'طلب إيداع — اشتراكات', amount: r2(d.amount), currency: d.currency || 'EGP',
      debit: false, status: d.status === 'rejected' ? 'rejected' : 'pending', createdAt: d.createdAt || 0, ref: d.referenceCode || d.id, muted: true, note: d.rejectionReason });
  }
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

function render() {
  if (!$('walletPage')) return;
  const cur = S.currency;
  const b = S.balances[cur] || WC.emptySummary?.(cur) || {};
  const pendingDeposits = r2(S.deposits.filter(d => d.status === 'pending' && (d.currency || 'EGP') === cur).reduce((t, d) => t + Number(d.amount || 0), 0));

  document.querySelectorAll('.wallet-pill').forEach(p => p.classList.toggle('active', p.dataset.cur === cur));
  $('walletAvailable').textContent = fmt(b.available, cur);
  $('walletWithdrawable').textContent = fmt(b.withdrawable, cur);
  $('walletMain').textContent = fmt(b.main, cur);
  $('walletPending').textContent = fmt(r2(b.held + pendingDeposits), cur);
  $('walletPendingNote').textContent = (b.held || pendingDeposits)
    ? `${b.held ? 'محجوز ' + fmt(b.held, cur) : ''}${b.held && pendingDeposits ? ' + ' : ''}${pendingDeposits ? 'إيداع قيد المراجعة ' + fmt(pendingDeposits, cur) : ''}` : 'لا يوجد';
  const alertBox = $('walletAlert');
  alertBox.style.display = b.deficit ? 'block' : 'none';
  alertBox.textContent = b.deficit ? `تنبيه: يوجد عجز ${fmt(b.deficit, cur)} في بيانات قديمة. تواصل مع الإدارة لمراجعة محفظتك.` : '';

  const min = CONFIG.minWithdraw[cur] || 0;
  $('walletWithdrawInfo').innerHTML = `<i class="fas fa-circle-info"></i> القابل للسحب الآن: <b>${fmt(b.withdrawable, cur)}</b> · الحد الأدنى ${fmt(min, cur)}. السحب من الأرباح فقط، أما رصيد الإيداع فيُستخدم للإعلانات والاشتراكات.`;
  if ($('walletWithdrawCurrency')) $('walletWithdrawCurrency').value = cur;

  renderHistory();
  renderAds();
}

function renderHistory() {
  const rows = historyRows().filter(r => S.filter === 'all' || CATEGORY[r.kind] === S.filter).slice(0, 60);
  document.querySelectorAll('.wallet-tab').forEach(t => t.classList.toggle('active', t.dataset.filter === S.filter));
  $('walletHistory').innerHTML = rows.length ? rows.map(r => {
    const [icon] = KIND[r.kind] || KIND.other;
    return `<div class="wallet-row ${r.muted ? 'muted' : ''}"><div class="ic"><i class="fas ${icon}"></i></div>
      <div class="tx"><strong>${esc(r.title)}</strong><small>${new Date(r.createdAt || Date.now()).toLocaleString('ar-EG')} · ${esc(r.ref || '')}</small>${r.note ? `<small style="display:block;color:#b91c1c">السبب: ${esc(r.note)}</small>` : ''}</div>
      <div style="text-align:left"><strong class="amt ${r.debit ? 'wallet-debit' : 'wallet-credit'}">${r.debit ? '-' : '+'}${fmt(r.amount, r.currency)}</strong><span class="wallet-status ${r.status}">${statusLabel(r.status)}</span></div></div>`;
  }).join('') : '<div class="wallet-empty"><i class="fas fa-receipt" style="font-size:28px;margin-bottom:8px"></i><br>لا توجد عمليات في هذا القسم.</div>';
}

function renderAds() {
  const box = $('walletAds'); if (!box) return;
  const now = Date.now();
  const list = [...S.ads].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  box.innerHTML = list.length ? list.map(ad => {
    const total = r2(ad.totalBudget), funded = ad.fundingStatus === 'funded' || ad.fundingStatus === 'settled';
    const settled = !!ad.settledAt;
    const spent = settled ? r2(ad.spentAmount) : (funded ? WC.adAccrued(ad, now) : 0);
    const left = settled ? r2(ad.refundedAmount) : r2(total - spent);
    const pct = total ? Math.min(100, Math.round(spent / total * 100)) : 0;
    const canStop = ['pending_review', 'active', 'approved'].includes(ad.status) && !settled;
    const fundText = !ad.fundingHoldId ? 'إعلان قديم (بدون محفظة)' : ad.fundingStatus === 'held' ? 'المبلغ محجوز حتى المراجعة' : settled ? 'تمت التسوية' : 'ممول — يُحتسب يوميًا';
    return `<div class="wallet-ad"><div class="wallet-ad-head"><div><strong>${esc(ad.adName || ad.headline || 'إعلان')}</strong><div style="font-size:11px;color:#64748b;margin-top:3px">${esc(fundText)}</div></div>
      <div style="text-align:left"><span class="wallet-status ${ad.status}">${statusLabel(ad.status)}</span>${canStop ? `<br><button class="wallet-mini" style="margin-top:6px" onclick="window.walletStopAd('${esc(ad.id)}')">${ad.status === 'pending_review' ? 'إلغاء واسترداد' : 'إيقاف'}</button>` : ''}</div></div>
      ${ad.fundingHoldId ? `<div class="meta"><span>الميزانية<b>${fmt(total)}</b></span><span>${settled ? 'تم إنفاقه' : 'مُنفَق حتى الآن'}<b>${fmt(spent)}</b></span><span>${settled ? 'تم استرداده' : 'المتبقي'}<b>${fmt(left)}</b></span></div><div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div>`;
  }).join('') : '<div class="wallet-empty"><i class="fas fa-bullhorn" style="font-size:26px;margin-bottom:8px"></i><br>لا توجد حملات إعلانية بعد.</div>';
}

/* ═════════════════════ الاستماع للبيانات ═════════════════════ */
function stopListening() { S.unsubs.forEach(u => { try { u(); } catch (_) {} }); S.unsubs = []; }

async function reconcile() {
  if (S.reconciling || !S.uid) return;
  S.reconciling = true;
  try {
    const changes = await WC.reconcileAds(S.uid);
    const settled = changes.filter(c => c.type === 'settled' || c.type === 'refunded');
    if (settled.length) window.showToast?.('تمت تسوية حملات إعلانية', 'أُعيد المتبقي من ميزانية الحملات إلى رصيدك', '');
  } catch (e) { console.warn('[Wallet] reconcile', e); }
  finally { S.reconciling = false; }
}

function listen() {
  stopListening();
  const uid = S.uid = window.currentUser; if (!uid) return;
  const pull = (path, key, filterFn) => onValue(ref(db, path), s => {
    const arr = []; if (s.exists()) s.forEach(x => { arr.push({ id: x.key, ...x.val() }); });
    S[key] = filterFn ? arr.filter(filterFn) : arr; recompute(); render();
  });
  S.unsubs.push(pull(`wallets/${uid}/ledger`, 'ledger'));
  S.unsubs.push(pull(`wallets/${uid}/withdrawals`, 'withdrawals'));
  S.unsubs.push(onValue(query(ref(db, 'depositRequests'), orderByChild('userId'), equalTo(uid)), s => {
    S.deposits = []; if (s.exists()) s.forEach(x => { S.deposits.push({ id: x.key, ...x.val() }); }); render();
  }));
  S.unsubs.push(onValue(query(ref(db, 'ads'), orderByChild('owner'), equalTo(uid)), s => {
    S.ads = []; if (s.exists()) s.forEach(x => { S.ads.push({ id: x.key, ...x.val() }); }); render(); reconcile();
  }));
}

/* ═════════════════════ فتح وإغلاق الصفحة ═════════════════════ */
window.openWalletPageDirect = () => { if (!window.currentUser) return window.showRegisterModal?.(); styles(); $('walletPage').style.display = 'block'; document.body.style.overflow = 'hidden'; listen(); };
window.openWalletPage = () => { if (!window.currentUser) return window.showRegisterModal?.(); if (window.location.hash !== '#/wallet') window.location.hash = '#/wallet'; else window.openWalletPageDirect(); };
window.closeWalletPageDirect = () => { $('walletPage').style.display = 'none'; document.body.style.overflow = ''; stopListening(); };
window.closeWalletPage = () => {
  if (window.location.hash === '#/wallet') { if (window.history.length > 1) window.history.back(); else window.location.hash = '#/'; }
  else window.closeWalletPageDirect();
};
window.addEventListener('hashchange', () => {
  const h = window.location.hash;
  if (h === '#/wallet') window.openWalletPageDirect();
  else if (h === '#/admin/deposits' || h === '#/admin/wallet') window.renderWalletAdminPage?.();
  else { if ($('walletPage')?.style.display === 'block') window.closeWalletPageDirect(); $('walletAdminPage')?.remove(); }
});

window.walletSetCurrency = c => { S.currency = c; render(); };
window.walletSetFilter = f => { S.filter = f; renderHistory(); };

/* ═════════════════════ الإيداع ═════════════════════ */
window.openWalletDeposit = () => {
  const form = $('walletDepositForm'); if (!form) return;
  const token = Math.random().toString(36).slice(2, 8).toUpperCase();
  window._depositReferenceCode = `DEP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${token}`;
  if ($('walletDepositCode')) $('walletDepositCode').textContent = window._depositReferenceCode;
  form.style.display = 'block'; form.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('walletDepositAmount')?.focus();
};
window.closeWalletDeposit = () => { const f = $('walletDepositForm'); if (f) f.style.display = 'none'; };

window.submitWalletDeposit = async () => {
  const uid = window.currentUser, amount = r2($('walletDepositAmount')?.value), currency = $('walletDepositCurrency')?.value || 'EGP';
  const purpose = $('walletDepositPurpose')?.value || 'ads', reference = $('walletDepositReference')?.value.trim() || '', file = $('walletDepositReceipt')?.files?.[0];
  if (!uid) return window.showRegisterModal?.();
  if (!(amount > 0)) return window.dlgAlert?.('أدخل مبلغًا صحيحًا.', 'warning', 'مبلغ غير صالح');
  if (!file) return window.dlgAlert?.('ارفع صورة إيصال التحويل أولًا.', 'warning', 'الإيصال مطلوب');
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 5 * 1024 * 1024) return window.dlgAlert?.('يجب أن تكون الصورة JPG أو PNG أو WEBP وألا يتجاوز حجمها 5 ميجابايت.', 'warning', 'صورة غير صالحة');
  const btn = $('walletDepositBtn'), old = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري إرسال الطلب...';
  try {
    const receiptUrl = await window.uploadToCloudinary(file, 'image');
    const d = await WC.requestDeposit({ uid, amount, currency, purpose, reference, receiptUrl, referenceCode: window._depositReferenceCode || `DEP-${Date.now()}` });
    $('walletDepositAmount').value = ''; $('walletDepositReference').value = ''; $('walletDepositReceipt').value = ''; window.closeWalletDeposit();
    window.dlgAlert?.(`تم إرسال طلب الإيداع (${d.referenceCode}). سيُضاف الرصيد بعد مراجعة التحويل.`, 'success', 'تم استلام الطلب');
  } catch (e) { alertErr(e, 'خطأ'); }
  finally { btn.disabled = false; btn.innerHTML = old; }
};

/* ═════════════════════ السحب ═════════════════════ */
window.submitWalletWithdrawal = async () => {
  const uid = window.currentUser; if (!uid) return window.showRegisterModal?.();
  const amount = r2($('walletWithdrawAmount').value), currency = $('walletWithdrawCurrency').value, method = $('walletWithdrawMethod').value, account = $('walletWithdrawAccount').value.trim();
  const btn = $('walletWithdrawBtn'); btn.disabled = true;
  try {
    const ok = await window.dlgConfirm?.(`سيتم حجز ${fmt(amount, currency)} من أرباحك حتى تُراجَع العملية. متابعة؟`, 'تأكيد طلب السحب');
    if (ok === false) return;
    await WC.requestWithdrawal({ uid, amount, currency, method, account });
    $('walletWithdrawAmount').value = ''; $('walletWithdrawAccount').value = '';
    window.dlgAlert?.('تم إرسال طلب السحب وحجز المبلغ. ستصلك إشعارات عند التحويل.', 'success', 'تم استلام الطلب');
  } catch (e) { alertErr(e); }
  finally { btn.disabled = false; }
};
window.walletCancelWithdrawal = async (wid) => {
  const ok = await window.dlgConfirm?.('سيتم إلغاء الطلب وإعادة المبلغ إلى أرباحك.', 'إلغاء طلب السحب');
  if (ok === false) return;
  try { await WC.cancelWithdrawal(window.currentUser, wid); window.showToast?.('تم إلغاء الطلب', 'أُعيد المبلغ إلى أرباحك', ''); } catch (e) { alertErr(e); }
};
window.walletStopAd = async (id) => {
  const ok = await window.dlgConfirm?.('سيتوقف الإعلان ويُعاد المتبقي من ميزانيته إلى رصيدك (بعد خصم الأيام المنقضية).', 'إيقاف الحملة');
  if (ok === false) return;
  try { await WC.stopAd(window.currentUser, id); window.showToast?.('تم إيقاف الحملة', 'تمت تسوية الميزانية', ''); } catch (e) { alertErr(e); }
};

/* ═════════════════════ لوحة الإدارة ═════════════════════ */
const A = { tab: 'deposits', selected: '' };
const isAdmin = () => window.isPlatformAdmin?.(window.currentUser);

window.openDepositAdminPage = (requestId = '') => {
  if (!isAdmin()) return window.dlgAlert?.('هذه الصفحة مخصصة لفريق الإدارة فقط.', 'warning', 'غير مصرح');
  A.tab = 'deposits'; A.selected = requestId;
  if (window.location.hash !== '#/admin/wallet') window.location.hash = '#/admin/wallet'; else window.renderWalletAdminPage();
};
window.openWalletAdminPage = () => { if (!isAdmin()) return; if (window.location.hash !== '#/admin/wallet') window.location.hash = '#/admin/wallet'; else window.renderWalletAdminPage(); };
window.closeDepositAdminPage = window.closeWalletAdminPage = () => {
  if (['#/admin/deposits', '#/admin/wallet'].includes(window.location.hash)) { if (window.history.length > 1) window.history.back(); else window.location.hash = '#/'; }
  else $('walletAdminPage')?.remove();
};
window.walletAdminTab = t => { A.tab = t; window.renderWalletAdminPage(); };

const card = (inner, hl) => `<article class="wadm-card" ${hl ? 'style="border-color:#2563eb"' : ''}>${inner}</article>`;

async function adminDeposits() {
  const snap = await get(ref(db, 'depositRequests')); const all = [];
  if (snap.exists()) snap.forEach(x => { all.push({ id: x.key, ...x.val() }); });
  all.sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0) || (b.createdAt || 0) - (a.createdAt || 0));
  const list = A.selected ? [...all.filter(x => x.id === A.selected), ...all.filter(x => x.id !== A.selected)] : all;
  return { count: all.filter(x => x.status === 'pending').length, html: list.length ? list.map(x => card(`
    <div style="display:flex;justify-content:space-between;gap:10px"><div><strong>طلب ${esc(x.referenceCode || x.id)}</strong><div style="font-size:12px;color:#64748b;margin-top:5px">العضو: @${esc(x.userId)} · ${new Date(x.createdAt || Date.now()).toLocaleString('ar-EG')}</div></div><strong style="color:#1d4ed8">${fmt(x.amount, x.currency || 'EGP')}</strong></div>
    <div class="wadm-grid"><span>الغرض: ${x.purpose === 'ads' ? 'إعلانات' : 'اشتراكات'}</span><span>مرجع التحويل: ${esc(x.reference || 'غير مذكور')}</span><span>الحالة: <span class="wallet-status ${x.status}">${statusLabel(x.status)}</span></span></div>
    <a href="${esc(x.receiptUrl || '#')}" target="_blank" rel="noopener" style="display:inline-flex;margin-top:12px;color:#2563eb;font-weight:800;font-size:12px"><i class="fas fa-image" style="margin-left:5px"></i> فتح صورة الإيصال</a>
    ${x.status === 'pending' ? `<div class="wadm-actions"><button class="wallet-submit" onclick="window.confirmDeposit('${esc(x.id)}')"><i class="fas fa-check"></i> تأكيد وإضافة الرصيد</button><button class="wallet-close" onclick="window.rejectDeposit('${esc(x.id)}')"><i class="fas fa-times"></i> رفض</button></div>` : ''}`, x.id === A.selected)).join('') : '<div class="wallet-empty">لا توجد طلبات إيداع.</div>' };
}

async function adminWithdrawals() {
  const snap = await get(ref(db, 'withdrawalRequests')); const all = [];
  if (snap.exists()) snap.forEach(x => { all.push({ id: x.key, ...x.val() }); });
  all.sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0) || (b.createdAt || 0) - (a.createdAt || 0));
  const methods = { bank_nbe: 'بنك — الأهلي المصري', bank_other: 'بنك آخر', wallet: 'محفظة إلكترونية' };
  return { count: all.filter(x => x.status === 'pending').length, html: `<div style="margin-bottom:12px"><button class="wallet-close" onclick="window.walletAdminIndexLegacy()"><i class="fas fa-clock-rotate-left"></i> إدراج طلبات السحب القديمة في الطابور</button></div>` +
    (all.length ? all.map(x => card(`
    <div style="display:flex;justify-content:space-between;gap:10px"><div><strong>سحب أرباح — @${esc(x.userId)}</strong><div style="font-size:12px;color:#64748b;margin-top:5px">${new Date(x.createdAt || Date.now()).toLocaleString('ar-EG')}${x.legacy ? ' · طلب قديم' : ''}</div></div><strong style="color:#15803d">${fmt(x.amount, x.currency || 'EGP')}</strong></div>
    <div class="wadm-grid"><span>الطريقة: ${esc(methods[x.method] || x.method)}</span><span dir="ltr" style="text-align:right">الحساب: ${esc(x.account)}</span><span>الحالة: <span class="wallet-status ${x.status}">${statusLabel(x.status)}</span></span></div>
    ${x.payoutReference ? `<div style="font-size:12px;margin-top:8px">مرجع التحويل: ${esc(x.payoutReference)}</div>` : ''}${x.rejectionReason ? `<div style="font-size:12px;margin-top:8px;color:#b91c1c">سبب الرفض: ${esc(x.rejectionReason)}</div>` : ''}
    ${['pending', 'processing'].includes(x.status) ? `<div class="wadm-actions"><button class="wallet-submit green" onclick="window.adminPayWithdrawal('${esc(x.id)}')"><i class="fas fa-check"></i> تم التحويل</button><button class="wallet-close" onclick="window.adminRejectWithdrawal('${esc(x.id)}')"><i class="fas fa-times"></i> رفض وإعادة المبلغ</button></div>` : ''}`)).join('') : '<div class="wallet-empty">لا توجد طلبات سحب.</div>') };
}

async function adminAds() {
  const snap = await get(ref(db, 'ads')); const all = [];
  if (snap.exists()) snap.forEach(x => { all.push({ id: x.key, ...x.val() }); });
  all.sort((a, b) => (a.status === 'pending_review' ? -1 : 0) - (b.status === 'pending_review' ? -1 : 0) || (b.createdAt || 0) - (a.createdAt || 0));
  const shown = all.slice(0, 40);
  const now = Date.now();
  const live = all.filter(x => ['active', 'approved'].includes(x.status) && (!x.startTimestamp || x.startTimestamp <= now) && (!x.endTimestamp || x.endTimestamp > now));
  const eligible = live.filter(x => { try { return window.isAdEligibleForCurrentUser?.(x); } catch (_) { return false; } });
  const why = x => { try { const r = window.explainAdEligibility?.(x); return r ? (r.eligible ? '<span style="color:#15803d">✓ يظهر لحسابك الآن</span>' : `<span style="color:#b91c1c">✗ لا يظهر لحسابك: ${esc(r.reason)}</span>`) : ''; } catch (_) { return ''; } };
  const summary = `<div class="wallet-info" style="margin-bottom:12px"><b>ملخص العرض:</b> ${all.length} إعلان في القاعدة · ${live.length} نشط داخل مدته · ${eligible.length} منها مؤهل للظهور لحسابك. الإعلان لا يظهر إلا إذا كانت حالته active (أو approved) وداخل مدته ويطابق الاستهداف (الموقع/الاهتمامات/العمر/الجنس).</div>`;
  return { count: all.filter(x => x.status === 'pending_review').length, html: summary + (shown.length ? shown.map(x => card(`
    <div style="display:flex;justify-content:space-between;gap:10px"><div><strong>${esc(x.adName || x.headline || 'إعلان')}</strong><div style="font-size:12px;color:#64748b;margin-top:5px">المعلن: @${esc(x.owner)} · ${new Date(x.createdAt || Date.now()).toLocaleString('ar-EG')}</div></div><strong style="color:#7c3aed">${fmt(x.totalBudget || 0)}</strong></div>
    <div class="wadm-grid"><span>العنوان: ${esc(x.headline || '—')}</span><span>المدة: ${esc(x.duration || '—')} يوم</span><span>التمويل: ${x.fundingHoldId ? `<span class="wallet-status ${x.fundingStatus}">${statusLabel(x.fundingStatus)}</span>` : 'غير ممول من المحفظة'}</span><span>الحالة: <span class="wallet-status ${x.status}">${statusLabel(x.status)}</span></span></div>
    <div style="font-size:12px;margin-top:9px;color:#334155">${esc((x.description || '').slice(0, 160))}</div>
    <div style="font-size:12px;margin-top:9px">${why(x)}${x.endTimestamp ? ` · ينتهي ${new Date(x.endTimestamp).toLocaleDateString('ar-EG')}` : ''}</div>
    ${x.status === 'pending_review' ? `<div class="wadm-actions"><button class="wallet-submit green" onclick="window.adminApproveAd('${esc(x.id)}')"><i class="fas fa-check"></i> موافقة وتفعيل</button><button class="wallet-close" onclick="window.adminRejectAd('${esc(x.id)}')"><i class="fas fa-times"></i> رفض واسترداد</button></div>` : ''}`)).join('') : '<div class="wallet-empty">لا توجد إعلانات.</div>') };
}

window.renderWalletAdminPage = async () => {
  if (!isAdmin()) return;
  styles();
  let page = $('walletAdminPage');
  if (!page) { page = document.createElement('div'); page.id = 'walletAdminPage'; page.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#f8fafc;overflow:auto;direction:rtl;font-family:Cairo,sans-serif'; document.body.appendChild(page); }
  page.innerHTML = `<div style="max-width:1100px;margin:auto;padding:24px 18px 80px"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:18px"><div><h1 style="margin:0;font-size:24px">إدارة المحفظة</h1><p style="color:#64748b;font-size:12px;margin:5px 0">راجع الإيداعات والسحب والإعلانات الممولة. كل قرار يُسجَّل في دفتر العضو تلقائيًا.</p></div><button class="wallet-close" onclick="window.closeWalletAdminPage()"><i class="fas fa-arrow-right"></i> العودة</button></div><div id="wadmBody">جارٍ التحميل...</div></div>`;
  try {
    const [d, w, a] = await Promise.all([adminDeposits(), adminWithdrawals(), adminAds()]);
    const tabs = [['deposits', 'الإيداعات', d.count], ['withdrawals', 'السحب', w.count], ['ads', 'الإعلانات', a.count]];
    $('wadmBody').innerHTML = `<div class="wadm-tabs">${tabs.map(([k, l, n]) => `<button class="wadm-tab ${A.tab === k ? 'active' : ''}" onclick="window.walletAdminTab('${k}')">${l}${n ? `<span class="wadm-badge">${n}</span>` : ''}</button>`).join('')}</div>${({ deposits: d, withdrawals: w, ads: a })[A.tab].html}`;
  } catch (e) { console.error(e); $('wadmBody').innerHTML = '<div class="wallet-notice">تعذر تحميل البيانات.</div>'; }
};

const adminAction = async (fn, okTitle, okMsg) => {
  try { await fn(); window.showToast?.(okTitle, okMsg, ''); } catch (e) { alertErr(e); }
  window.renderWalletAdminPage();
};
window.confirmDeposit = async (id) => {
  if (!isAdmin()) return;
  const ok = await window.dlgDanger?.('تأكد أنك راجعت كشف الحساب وأن المبلغ وصل فعليًا. سيُضاف الرصيد مرة واحدة فقط.', 'تأكيد الإيداع');
  if (!ok) return;
  adminAction(() => WC.adminConfirmDeposit(window.currentUser, id), 'تم تأكيد الإيداع', 'أضيف الرصيد إلى محفظة العضو');
};
window.rejectDeposit = async (id) => {
  if (!isAdmin()) return;
  const reason = await window.dlgPrompt?.('اكتب سبب رفض طلب الإيداع:', '', 'مثال: لم يظهر التحويل في كشف الحساب'); if (!reason) return;
  adminAction(() => WC.adminRejectDeposit(window.currentUser, id, reason), 'تم رفض الطلب', 'أُرسل السبب للعضو');
};
window.adminPayWithdrawal = async (id) => {
  if (!isAdmin()) return;
  const reference = await window.dlgPrompt?.('أدخل رقم/مرجع عملية التحويل بعد تنفيذه:', '', 'رقم العملية البنكية'); if (reference === null || reference === undefined) return;
  adminAction(() => WC.adminProcessWithdrawal(window.currentUser, id, 'paid', { reference }), 'تم تسجيل التحويل', 'خُصم المبلغ نهائيًا من أرباح العضو');
};
window.adminRejectWithdrawal = async (id) => {
  if (!isAdmin()) return;
  const reason = await window.dlgPrompt?.('اكتب سبب رفض طلب السحب:', '', 'مثال: بيانات الحساب غير صحيحة'); if (!reason) return;
  adminAction(() => WC.adminProcessWithdrawal(window.currentUser, id, 'rejected', { reason }), 'تم رفض الطلب', 'أُعيد المبلغ إلى أرباح العضو');
};
window.adminApproveAd = async (id) => adminAction(() => WC.adminReviewAd(window.currentUser, id, 'approve'), 'تم تفعيل الإعلان', 'ثُبّت تمويل الحملة من محفظة المعلن');
window.adminRejectAd = async (id) => {
  if (!isAdmin()) return;
  const reason = await window.dlgPrompt?.('اكتب سبب رفض الإعلان:', '', 'مثال: المحتوى مخالف'); if (!reason) return;
  adminAction(() => WC.adminReviewAd(window.currentUser, id, 'reject', reason), 'تم رفض الإعلان', 'أُعيدت ميزانية الحملة إلى المعلن');
};
window.walletAdminIndexLegacy = async () => {
  if (!isAdmin()) return;
  const ok = await window.dlgConfirm?.('سيمسح النظام محافظ الأعضاء بحثًا عن طلبات سحب قديمة معلّقة ويضيفها للطابور. متابعة؟', 'إدراج الطلبات القديمة');
  if (ok === false) return;
  adminAction(async () => { const n = await WC.adminIndexLegacyWithdrawals(); window.dlgAlert?.(n ? `أُدرج ${n} طلب قديم.` : 'لا توجد طلبات قديمة معلّقة.', 'info', 'تم'); }, 'اكتمل الفحص', '');
};

styles();
if (window.location.hash === '#/admin/deposits' || window.location.hash === '#/admin/wallet') setTimeout(() => window.renderWalletAdminPage?.(), 800);
