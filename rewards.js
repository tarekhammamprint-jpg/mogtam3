// ============================================================
//  نظام "اربح نقاط" — بديل CPX Research (Monlix & TimeWall)
//  يعمل عبر Cloudflare Worker بشكل آمن (بدون أي مفاتيح سرية في المتصفح)
// ============================================================

import { ref, onValue } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { db, auth } from "./firebase-config.js";

const WORKER_BASE = () => String(window.MEDIA_WORKER_URL || 'https://red-snowflake-1dad.tarek-hammam-print.workers.dev').replace(/\/+$/, '');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let activeProvider = 'monlix';
let currentPoints = 0;

(function injectStyles() {
  if (document.getElementById('rwStyles')) return;
  const style = document.createElement('style');
  style.id = 'rwStyles';
  style.textContent = `
    #rewardsModal {
      display: none; position: fixed; inset: 0; z-index: 99990;
      background: rgba(15,23,42,0.68); backdrop-filter: blur(6px);
      align-items: center; justify-content: center; padding: 14px;
    }
    #rewardsModal.show { display: flex; }
    #rewardsBox {
      background: var(--card-bg, #fff); color: var(--text-main, #0f172a);
      border-radius: 20px; width: 100%; max-width: 820px; max-height: 92vh;
      overflow: hidden; display: flex; flex-direction: column;
      box-shadow: 0 24px 80px rgba(0,0,0,0.28);
    }
    #rewardsHeader {
      display: flex; align-items: center; justify-content: space-between;
      padding: 15px 20px; background: linear-gradient(135deg, #6366f1, #8b5cf6); color: #fff;
    }
    .rw-tabs { display: flex; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--border, #e2e8f0); flex-wrap: wrap; align-items: center; justify-content: space-between; }
    .rw-tab-group { display: flex; gap: 8px; }
    .rw-tab {
      border: 1px solid var(--border, #cbd5e1); background: transparent; color: inherit;
      padding: 8px 16px; border-radius: 999px; font-family: inherit; font-weight: 700; font-size: 13px; cursor: pointer;
    }
    .rw-tab.active { background: #6366f1; color: #fff; border-color: #6366f1; }
    .rw-points-pill {
      background: #fef3c7; color: #92400e; padding: 6px 14px; border-radius: 999px;
      font-weight: 800; font-size: 13px; display: inline-flex; align-items: center; gap: 6px;
    }
    #rwBody { flex: 1; min-height: 460px; display: flex; flex-direction: column; overflow: auto; }
    #rwFrame { width: 100%; flex: 1; min-height: 480px; border: 0; display: none; }
    #rwState {
      flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
      text-align: center; padding: 36px 24px; gap: 12px;
    }
    .rw-close-btn {
      background: rgba(255,255,255,0.2); border: none; color: #fff;
      width: 34px; height: 34px; border-radius: 50%; cursor: pointer; font-size: 16px;
    }
  `;
  document.head.appendChild(style);
})();

function ensureModal() {
  if (document.getElementById('rewardsModal')) return;
  const el = document.createElement('div');
  el.id = 'rewardsModal';
  el.innerHTML = `
    <div id="rewardsBox" role="dialog" aria-modal="true">
      <div id="rewardsHeader">
        <div>
          <div style="font-size:17px;font-weight:900;"><i class="fas fa-gem"></i> اربح نقاط</div>
          <div style="font-size:12px;opacity:.9;">أكمل مهام صغيرة وإعلانات وألعاب واربح نقاطاً فورية</div>
        </div>
        <button class="rw-close-btn" onclick="window.closeRewardsModal()" aria-label="إغلاق">✕</button>
      </div>
      <div class="rw-tabs">
        <div class="rw-tab-group">
          <button class="rw-tab active" data-rw="monlix" onclick="window.switchRewardsProvider('monlix')">⚡ Monlix (مهام وإعلانات)</button>
          <button class="rw-tab" data-rw="timewall" onclick="window.switchRewardsProvider('timewall')">🕒 TimeWall (نقرات ومهام)</button>
        </div>
        <div class="rw-points-pill"><i class="fas fa-coins"></i> رصيدك: <span id="rwPointsVal">0</span> نقطة</div>
      </div>
      <div id="rwBody">
        <div id="rwState"></div>
        <iframe id="rwFrame" allow="clipboard-write" referrerpolicy="no-referrer-when-downgrade"></iframe>
      </div>
    </div>`;
  el.addEventListener('click', (e) => { if (e.target === el) window.closeRewardsModal(); });
  document.body.appendChild(el);
}

function setState(html) {
  const st = document.getElementById('rwState');
  const fr = document.getElementById('rwFrame');
  if (fr) { fr.style.display = 'none'; fr.src = 'about:blank'; }
  if (st) { st.style.display = 'flex'; st.innerHTML = html; }
}

async function loadOfferwall(provider) {
  activeProvider = provider;
  document.querySelectorAll('.rw-tab').forEach(b => b.classList.toggle('active', b.dataset.rw === provider));

  if (!window.currentUser || !auth.currentUser) {
    setState('<i class="fas fa-lock" style="font-size:36px;color:#6366f1;"></i><div style="font-weight:800;">سجّل الدخول أولاً لفتح المهام والمكافآت.</div>');
    return;
  }

  setState('<i class="fas fa-spinner fa-spin" style="font-size:30px;color:#6366f1;"></i><div>جاري تحميل العروض المتاحة لبلدك...</div>');

  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`${WORKER_BASE()}/rewards/offerwall?provider=${encodeURIComponent(provider)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      const msg = data.error || 'جاري تجهيز مزود المكافآت الجديد، جرّب المزود الآخر أو عد لاحقاً.';
      setState(`
        <i class="fas fa-tools" style="font-size:36px;color:#f59e0b;"></i>
        <div style="font-weight:800;font-size:15px;">${esc(msg)}</div>
        <div style="font-size:13px;opacity:.75;max-width:440px;">يمكنك أيضاً الربح مباشرة من إنشاء <strong>مجتمع مدفوع</strong> داخل مجتمعنا وسحب أرباحك عبر فودافون كاش أو إنستاباي.</div>
      `);
      return;
    }
    const st = document.getElementById('rwState');
    const fr = document.getElementById('rwFrame');
    if (st) st.style.display = 'none';
    if (fr) { fr.src = data.url; fr.style.display = 'block'; }
  } catch (err) {
    console.error('Rewards load error:', err);
    setState('<i class="fas fa-wifi" style="font-size:34px;color:#ef4444;"></i><div style="font-weight:800;">تعذر الاتصال بخادم المكافآت حالياً.</div>');
  }
}

window.switchRewardsProvider = (provider) => loadOfferwall(provider);

window.openRewardsModal = () => {
  ensureModal();
  const modal = document.getElementById('rewardsModal');
  const pv = document.getElementById('rwPointsVal');
  if (pv) pv.textContent = Number(currentPoints || 0).toLocaleString('ar-EG');
  modal.classList.add('show');
  loadOfferwall(activeProvider);
};

window.closeRewardsModal = () => {
  const modal = document.getElementById('rewardsModal');
  if (modal) modal.classList.remove('show');
  const fr = document.getElementById('rwFrame');
  if (fr) fr.src = 'about:blank';
};

// الاستماع لرصيد النقاط الحي للعضو الحالي
let pointsBoundFor = null;
function bindPointsListener() {
  if (!window.currentUser || pointsBoundFor === window.currentUser) return;
  pointsBoundFor = window.currentUser;
  onValue(ref(db, `users/${window.currentUser}/points`), (snap) => {
    currentPoints = Number(snap.val() || 0);
    const pv = document.getElementById('rwPointsVal');
    if (pv) pv.textContent = currentPoints.toLocaleString('ar-EG');
  });
}
setInterval(bindPointsListener, 2000);
