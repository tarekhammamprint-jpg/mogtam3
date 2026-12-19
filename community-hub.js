/*
 * community-hub.js — مركز المجتمعات (مجتمعنا)
 * ------------------------------------------------------------------
 * 1) قائمة المجتمعات: تبويب «مجتمعاتي» و«اكتشف» + بحث ثابت (لا يفقد التركيز) + فلاتر مجاني/مدفوع + ترتيب.
 * 2) زر «إنشاء مجتمع» مخصص يفتح نافذة إنشاء احترافية (مجاني / مدفوع) تعيد استخدام نفس الحقول
 *    ومنطق createCommunity الحالي في paid-communities.js (لا تغيير في بنية البيانات).
 * 3) داخل المجتمع: رأس موحّد واحد بدل الأزرار المتفرقة والمكررة (مشاركة/أعضاء/طلبات/بث)،
 *    مع تبويبات (المنشورات / الأعضاء / الطلبات) وشريط «بث مباشر» عند وجود مكالمة نشطة.
 * يتم تحميله آخر ملف ليكون المرجع النهائي لدوال العرض.
 */
import { ref, onValue, remove, set, push } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { db } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const dA = "https://cdn-icons-png.flaticon.com/512/149/149071.png";
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
const me = () => window.currentUser;
const comms = () => window.allCommunities || {};
const count = (o) => (o && typeof o === 'object') ? Object.keys(o).length : 0;
const isOwner = (c) => !!c && c.admin === me();
const isMem = (c) => !!c && (isOwner(c) || !!(c.members && c.members[me()]));
const hasReq = (c) => !!(c && c.requests && c.requests[me()]);
const isPaid = (c) => Number(c?.price || 0) > 0;
const CUR = { EGP: 'ج.م', USD: '$', SAR: 'ر.س', AED: 'د.إ' };
const money = (n, cur) => `${Number(n || 0).toLocaleString('ar-EG')} ${CUR[cur] || cur || ''}`.trim();
const cycle = (c) => c.billingCycle === 'yearly' ? 'سنة' : 'شهر';
const hue = (s) => { let h = 0; for (const ch of String(s || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const grad = (s) => `linear-gradient(135deg,hsl(${hue(s)} 62% 34%),hsl(${(hue(s) + 52) % 360} 70% 50%))`;
const feeRate = () => Number(window.WalletCore?.CONFIG?.communityFeeRate ?? 0);
const feePct = () => Math.round(feeRate() * 1000) / 10;
const netOf = (amt) => Math.round(Number(amt || 0) * (1 - feeRate()) * 100) / 100;
const nameOf = (uid) => window.allUsersData?.[uid]?.displayName || uid;
const picOf = (uid) => window.allUsersData?.[uid]?.profilePic || dA;

const H = { tab: null, filter: 'all', sort: 'popular', membersQ: '' };
window._cmTab = 'posts';

/* ═════════════════════ الأنماط ═════════════════════ */
function styles() {
  if ($('cmStyle')) return;
  const s = document.createElement('style'); s.id = 'cmStyle';
  s.textContent = `
  #cmLegacyHero{display:none!important}
  #communityViewModal .ce-cover{display:none}
  #communitiesModal .modal-content{padding:0!important;max-width:760px!important;overflow:hidden}
  .cm-hub-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:24px 26px 14px}
  .cm-hub-title{display:flex;align-items:center;gap:12px;min-width:0}
  .cm-hub-ic{width:46px;height:46px;border-radius:14px;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0}
  .cm-hub-title h3{margin:0;font-size:20px;font-weight:900;color:var(--text-main)}
  .cm-hub-title small{display:block;color:#64748b;font-weight:600;font-size:12px;margin-top:2px}
  .cm-create-btn{display:inline-flex;align-items:center;gap:8px;border:0;cursor:pointer;color:#fff;background:linear-gradient(135deg,#6366f1,#7c3aed);padding:11px 20px;border-radius:999px;font:800 14px 'Cairo',sans-serif;box-shadow:0 6px 18px rgba(99,102,241,.35);white-space:nowrap;margin-inline-end:34px}
  .cm-create-btn:hover{filter:brightness(1.06)}
  .cm-hub-tools{padding:0 26px 4px}
  .cm-search{position:relative;margin-bottom:12px}
  .cm-search i.s{position:absolute;right:16px;top:50%;transform:translateY(-50%);color:#94a3b8}
  .cm-search input{width:100%;box-sizing:border-box;height:46px;border:1.5px solid #e2e8f0;background:#f8fafc;border-radius:14px;padding:0 44px 0 42px;font:600 14px 'Cairo',sans-serif;color:var(--text-main);outline:0}
  .cm-search input:focus{border-color:#6366f1;background:#fff;box-shadow:0 0 0 4px rgba(99,102,241,.12)}
  .cm-search .clr{position:absolute;left:12px;top:50%;transform:translateY(-50%);width:26px;height:26px;border-radius:50%;border:0;background:#e2e8f0;color:#475569;cursor:pointer;display:none;font-size:11px}
  .cm-seg{display:flex;background:#f1f5f9;border-radius:14px;padding:4px;gap:4px}
  .cm-seg button{flex:1;border:0;background:transparent;border-radius:11px;padding:10px 8px;font:800 14px 'Cairo',sans-serif;color:#64748b;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:7px}
  .cm-seg button b{font-size:11px;background:#e2e8f0;color:#475569;border-radius:999px;padding:1px 8px}
  .cm-seg button.active{background:#fff;color:#4338ca;box-shadow:0 2px 8px rgba(15,23,42,.1)}
  .cm-seg button.active b{background:#e0e7ff;color:#4338ca}
  .cm-filters{display:flex;align-items:center;gap:6px;margin:12px 0 4px;flex-wrap:wrap}
  .cm-fchip{border:1px solid #e2e8f0;background:#fff;color:#475569;border-radius:999px;padding:6px 14px;font:700 12px 'Cairo',sans-serif;cursor:pointer}
  .cm-fchip.active{background:#191721;border-color:#191721;color:#fff}
  .cm-sort{margin-right:auto;border:1px solid #e2e8f0;background:#fff;border-radius:999px;padding:6px 12px;font:700 12px 'Cairo',sans-serif;color:#475569}
  #communitiesListArea{padding:10px 26px 26px;max-height:calc(100vh - 330px);overflow-y:auto}
  .cm-card{display:flex;align-items:center;gap:14px;border:1px solid #e2e8f0;border-radius:18px;padding:14px;margin-bottom:10px;background:var(--card-bg,#fff);transition:box-shadow .2s,border-color .2s}
  .cm-card.click{cursor:pointer}
  .cm-card:hover{box-shadow:0 8px 22px rgba(15,23,42,.08);border-color:#c7d2fe}
  .cm-cover{width:62px;height:62px;border-radius:16px;color:#fff;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:900;flex-shrink:0}
  .cm-info{flex:1;min-width:0}
  .cm-name{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-weight:900;font-size:16px;color:var(--text-main)}
  .cm-desc{font-size:13px;color:#64748b;margin-top:3px;line-height:1.6;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .cm-meta{display:flex;gap:12px;flex-wrap:wrap;margin-top:7px;font-size:12px;font-weight:700;color:#475569}
  .cm-meta i{color:#94a3b8;margin-left:4px}
  .cm-tag{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:800;border-radius:999px;padding:2px 9px}
  .cm-tag.free{background:#dcfce7;color:#15803d}.cm-tag.paid{background:#fef3c7;color:#b45309}
  .cm-tag.owner{background:#ede9fe;color:#6d28d9}.cm-tag.mem{background:#e0e7ff;color:#4338ca}.cm-tag.req{background:#ffedd5;color:#c2410c}
  .cm-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1.5px solid #e2e8f0;background:#fff;color:#334155;border-radius:999px;padding:9px 18px;font:800 13px 'Cairo',sans-serif;cursor:pointer;white-space:nowrap}
  .cm-btn.primary{background:linear-gradient(135deg,#6366f1,#7c3aed);border-color:transparent;color:#fff}
  .cm-btn.gold{background:linear-gradient(135deg,#f59e0b,#ea580c);border-color:transparent;color:#fff}
  .cm-btn.ghost{background:transparent}
  .cm-btn:disabled{opacity:.6;cursor:default}
  .cm-empty{text-align:center;padding:42px 18px;color:#64748b}
  .cm-empty i{font-size:38px;color:#a5b4fc;margin-bottom:12px;display:block}
  .cm-empty strong{display:block;color:var(--text-main);font-size:16px;margin-bottom:5px}
  .cm-empty .row{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px}
  @media(max-width:560px){
    .cm-hub-head{padding:18px 16px 10px}.cm-hub-tools{padding:0 16px 4px}#communitiesListArea{padding:8px 16px 20px;max-height:none}
    .cm-create-btn{padding:10px 14px;font-size:13px;margin-inline-end:30px}.cm-hub-title small{display:none}
    .cm-card{flex-wrap:wrap}.cm-card .cm-act{width:100%}.cm-card .cm-act .cm-btn{width:100%}
  }

  /* نافذة الإنشاء */
  .cm-sheet{position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:3600;display:none;align-items:center;justify-content:center;padding:16px}
  .cm-sheet.open{display:flex}
  .cm-sheet-card{background:var(--card-bg,#fff);border-radius:24px;width:min(540px,100%);max-height:92vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 30px 80px rgba(15,23,42,.35)}
  .cm-sheet-head{display:flex;align-items:center;justify-content:space-between;padding:18px 22px;border-bottom:1px solid #eef2f7}
  .cm-sheet-head h3{margin:0;font-size:18px;font-weight:900;display:flex;align-items:center;gap:9px;color:var(--text-main)}
  .cm-sheet-head h3 i{color:#6366f1}
  .cm-x{width:34px;height:34px;border-radius:50%;border:0;background:#f1f5f9;color:#475569;cursor:pointer}
  .cm-sheet-body{padding:18px 22px;overflow-y:auto}
  .cm-sheet-body label{display:block;font-weight:800;font-size:13px;color:var(--text-main);margin:12px 0 6px}
  .cm-sheet-body input,.cm-sheet-body textarea,.cm-sheet-body select{width:100%;box-sizing:border-box;border:1.5px solid #e2e8f0;border-radius:12px;padding:11px 13px;font:600 14px 'Cairo',sans-serif;background:#fff;color:#1e293b;outline:0;margin:0}
  .cm-sheet-body input:focus,.cm-sheet-body textarea:focus,.cm-sheet-body select:focus{border-color:#6366f1;box-shadow:0 0 0 4px rgba(99,102,241,.12)}
  .cm-grid3{display:grid;grid-template-columns:1.2fr .8fr 1fr;gap:8px}
  .cm-note{font-size:12px;color:#64748b;line-height:1.8;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:12px;padding:10px 12px;margin-top:12px}
  .cm-sheet-foot{display:flex;gap:10px;justify-content:flex-end;padding:14px 22px;border-top:1px solid #eef2f7;background:#fafbff}
  .cm-sheet-foot .primary{flex:1;max-width:260px;padding:12px 20px;font-size:14px}
  @media(max-width:560px){.cm-sheet{align-items:flex-end;padding:0}.cm-sheet-card{border-radius:24px 24px 0 0;max-height:94vh}.cm-grid3{grid-template-columns:1fr 1fr}.cm-grid3 .full{grid-column:1/-1}}

  /* رأس المجتمع الداخلي */
  .cm-hero{position:relative;border-radius:22px;padding:22px;color:#fff;overflow:hidden;margin-bottom:12px}
  .cm-hero:before{content:'';position:absolute;inset:0;background:radial-gradient(circle at 12% 18%,rgba(255,255,255,.22),transparent 32%),radial-gradient(circle at 90% 90%,rgba(0,0,0,.25),transparent 40%)}
  .cm-hero>*{position:relative}
  .cm-hero-top{display:flex;gap:16px;align-items:center}
  .cm-hero-badge{width:70px;height:70px;border-radius:20px;background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.35);display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:900;flex-shrink:0}
  .cm-hero h2{margin:0 0 5px;font-size:24px;font-weight:900;line-height:1.3}
  .cm-hero p{margin:0;opacity:.92;line-height:1.7;font-size:14px}
  .cm-chips{display:flex;gap:7px;flex-wrap:wrap;margin-top:12px}
  .cm-chip{background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.3);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:800;display:inline-flex;align-items:center;gap:6px}
  .cm-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
  .cm-act{display:inline-flex;align-items:center;gap:7px;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.16);color:#fff;border-radius:999px;padding:9px 16px;font:800 13px 'Cairo',sans-serif;cursor:pointer;white-space:nowrap}
  .cm-act:hover{background:rgba(255,255,255,.28)}
  .cm-act.main{background:#fff;color:#4338ca;border-color:#fff}
  .cm-act.danger{background:rgba(239,68,68,.25);border-color:rgba(254,202,202,.6)}
  .cm-act:disabled{opacity:.65;cursor:default}
  .cm-live{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px;background:rgba(15,23,42,.45);border:1px solid rgba(255,255,255,.25);border-radius:14px;padding:9px 14px;font-size:13px;font-weight:800}
  .cm-live .dot{width:9px;height:9px;border-radius:50%;background:#ef4444;box-shadow:0 0 0 0 rgba(239,68,68,.7);animation:cmPulse 1.5s infinite}
  .cm-live button{margin-right:auto;border:0;background:#fff;color:#be123c;border-radius:999px;padding:6px 14px;font:800 12px 'Cairo',sans-serif;cursor:pointer}
  @keyframes cmPulse{0%{box-shadow:0 0 0 0 rgba(239,68,68,.6)}70%{box-shadow:0 0 0 8px rgba(239,68,68,0)}100%{box-shadow:0 0 0 0 rgba(239,68,68,0)}}
  .cm-vtabs{display:flex;gap:4px;border-bottom:1px solid #e2e8f0;margin:0 0 16px;overflow-x:auto;scrollbar-width:none}
  .cm-vtabs::-webkit-scrollbar{display:none}
  .cm-vtab{border:0;background:transparent;padding:12px 16px;font:800 14px 'Cairo',sans-serif;color:#64748b;cursor:pointer;border-bottom:3px solid transparent;display:inline-flex;align-items:center;gap:7px;white-space:nowrap}
  .cm-vtab b{font-size:11px;background:#e2e8f0;color:#475569;border-radius:999px;padding:1px 8px}
  .cm-vtab.active{color:#4338ca;border-bottom-color:#6366f1}
  .cm-vtab.active b{background:#e0e7ff;color:#4338ca}
  .cm-vtab b.alert{background:#f97316;color:#fff}
  .cm-panel-search{position:relative;margin-bottom:12px}
  .cm-panel-search input{width:100%;box-sizing:border-box;height:42px;border:1.5px solid #e2e8f0;background:#f8fafc;border-radius:12px;padding:0 40px 0 12px;font:600 14px 'Cairo',sans-serif;outline:0;color:var(--text-main)}
  .cm-panel-search i{position:absolute;right:14px;top:50%;transform:translateY(-50%);color:#94a3b8}
  .cm-row{display:flex;align-items:center;gap:12px;padding:11px 12px;border:1px solid #eef2f7;border-radius:14px;margin-bottom:8px;background:var(--card-bg,#fff)}
  .cm-row img{width:44px!important;height:44px!important;border-radius:50%;object-fit:cover;flex-shrink:0}
  .cm-row .who{flex:1;min-width:0}
  .cm-row .who strong{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:14px;color:var(--text-main)}
  .cm-row .who small{color:#64748b;font-size:12px;display:block;margin-top:2px}
  .cm-row .btns{display:flex;gap:6px}
  .cm-mini{border:0;border-radius:999px;padding:7px 14px;font:800 12px 'Cairo',sans-serif;cursor:pointer}
  .cm-mini.ok{background:#16a34a;color:#fff}.cm-mini.no{background:#f1f5f9;color:#475569}.cm-mini.del{background:#fee2e2;color:#b91c1c}
  .cm-pay{display:inline-flex;gap:5px;align-items:center;background:#fef3c7;color:#b45309;border-radius:999px;font-size:11px;font-weight:800;padding:2px 9px}
  .cm-vform{background:var(--card-bg,#fff);border:1.5px dashed #c7d2fe;border-radius:18px;padding:16px;margin-bottom:18px}
  .cm-vform-h{font-weight:900;font-size:15px;margin-bottom:10px;color:var(--text-main)}.cm-vform-h i{color:#6366f1}
  .cm-vform input[type=text],.cm-vform input[type=url]{width:100%;box-sizing:border-box;border:1.5px solid #e2e8f0;border-radius:12px;padding:10px 13px;font:600 14px 'Cairo',sans-serif;margin-top:6px;background:#fff;color:#1e293b;outline:0}
  .cm-vform input:focus{border-color:#6366f1}
  .cm-vhint{font-size:12px;color:#64748b;margin-bottom:8px;line-height:1.7}
  .cm-vfile{display:flex;align-items:center;gap:8px;justify-content:center;border:1.5px dashed #94a3b8;border-radius:12px;padding:12px;cursor:pointer;font-weight:800;font-size:13px;color:#475569;background:#f8fafc;margin-top:6px}
  .cm-vprog{display:none;margin-top:10px;font-size:12px;font-weight:700;color:#64748b}
  .cm-vprog .bar{height:7px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin-bottom:5px}.cm-vprog .bar i{display:block;height:100%;width:0;background:linear-gradient(135deg,#6366f1,#0ea5e9);transition:width .4s}
  .cm-vgroup{margin-bottom:22px}.cm-vgroup h4{margin:0 0 3px;font-size:16px;font-weight:900;color:var(--text-main)}.cm-vgroup p{margin:0 0 12px;font-size:12px;color:#64748b}
  .cm-vgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
  .cm-vcard{border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;background:var(--card-bg,#fff)}
  .cm-vcard video{width:100%;height:150px;object-fit:cover;background:#0f172a;display:block}
  .cm-vbody{padding:11px 12px}.cm-vbody .t{font-weight:800;font-size:14px;margin-bottom:8px;color:var(--text-main)}
  .cm-vbody .m{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .cm-vempty{border:1.5px dashed #e2e8f0;border-radius:14px;padding:18px;text-align:center;color:#94a3b8;font-size:13px;font-weight:700}
  body.dark-mode .cm-vform,body.dark-mode .cm-vcard{background:#161a26;border-color:#2a2d3e}
  body.dark-mode .cm-vform input{background:#0f1117;border-color:#2a2d3e;color:#e2e8f0}body.dark-mode .cm-vfile{background:#0f1117;border-color:#2a2d3e;color:#cbd5e1}
  body.dark-mode .cm-card,body.dark-mode .cm-row,body.dark-mode .cm-sheet-card{background:#161a26;border-color:#2a2d3e}
  body.dark-mode .cm-search input,body.dark-mode .cm-panel-search input,body.dark-mode .cm-sheet-body input,body.dark-mode .cm-sheet-body textarea,body.dark-mode .cm-sheet-body select{background:#0f1117;border-color:#2a2d3e;color:#e2e8f0}
  body.dark-mode .cm-seg{background:#0f1117}body.dark-mode .cm-seg button.active{background:#232738;color:#c7d2fe}
  body.dark-mode .cm-fchip,body.dark-mode .cm-sort,body.dark-mode .cm-btn{background:#161a26;border-color:#2a2d3e;color:#cbd5e1}
  body.dark-mode .cm-sheet-head,body.dark-mode .cm-sheet-foot{border-color:#2a2d3e;background:transparent}
  `;
  document.head.appendChild(s);
}

/* ═════════════════════ قائمة المجتمعات ═════════════════════ */
function cardHTML([id, c]) {
  const owner = isOwner(c), mem = isMem(c), pend = hasReq(c), paid = isPaid(c), n = count(c.members), reqN = owner ? count(c.requests) : 0;
  const i = esc(id);
  let act;
  if (mem) act = `<button class="cm-btn primary" onclick="event.stopPropagation();window.openCommunityView('${i}')">${owner ? 'إدارة' : 'فتح'} <i class="fas fa-arrow-left"></i></button>`;
  else if (pend) act = `<button class="cm-btn" disabled><i class="fas fa-clock"></i> قيد المراجعة</button>`;
  else if (paid) act = `<button class="cm-btn gold" onclick="event.stopPropagation();window.openCommunityView('${i}')"><i class="fas fa-crown"></i> عرض واشتراك</button>`;
  else act = `<button class="cm-btn primary" onclick="event.stopPropagation();window.requestJoinCommunity('${i}')"><i class="fas fa-user-plus"></i> انضمام</button>`;
  const clickable = mem || paid;
  return `<div class="cm-card ${clickable ? 'click' : ''}" ${clickable ? `onclick="window.openCommunityView('${i}')"` : ''}>
    <div class="cm-cover" style="background:${grad(c.name)}">${esc((c.name || '?').trim().charAt(0))}</div>
    <div class="cm-info">
      <div class="cm-name">${esc(c.name)}${owner ? '<span class="cm-tag owner"><i class="fas fa-crown"></i> مالك</span>' : mem ? '<span class="cm-tag mem">عضو</span>' : ''}${reqN ? `<span class="cm-tag req"><i class="fas fa-user-clock"></i> ${reqN} طلب</span>` : ''}</div>
      ${c.description ? `<div class="cm-desc">${esc(c.description)}</div>` : ''}
      <div class="cm-meta"><span><i class="fas fa-users"></i>${n.toLocaleString('ar-EG')} عضو</span>${paid ? `<span class="cm-tag paid"><i class="fas fa-lock"></i> ${money(c.price, c.currency)} / ${cycle(c)}</span>` : '<span class="cm-tag free"><i class="fas fa-unlock"></i> مجاني</span>'}</div>
    </div>
    <div class="cm-act">${act}</div></div>`;
}

function hubRender() {
  styles();
  const list = $('communitiesListArea'); if (!list) return;
  const q = (window.currentCommunitySearchQuery || '').trim().toLowerCase();
  const all = Object.entries(comms()).filter(([, c]) => c && c.name);
  const mineAll = all.filter(([, c]) => isMem(c)), otherAll = all.filter(([, c]) => !isMem(c));
  if (!H.tab) H.tab = mineAll.length ? 'mine' : 'discover';
  const match = ([, c]) => !q || (c.name || '').toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q);
  const flt = ([, c]) => H.filter === 'all' || (H.filter === 'paid') === isPaid(c);
  const pool = H.tab === 'mine' ? mineAll : otherAll;
  const rows = pool.filter(match).filter(flt);
  const newest = (a, b) => (b[1].timestamp || 0) - (a[1].timestamp || 0);
  if (H.tab === 'mine') rows.sort((a, b) => (isOwner(b[1]) - isOwner(a[1])) || newest(a, b));
  else rows.sort(H.sort === 'new' ? newest : (a, b) => count(b[1].members) - count(a[1].members) || newest(a, b));

  const setCnt = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  setCnt('cmCntMine', mineAll.length); setCnt('cmCntDiscover', otherAll.length);
  $('cmTabMine')?.classList.toggle('active', H.tab === 'mine'); $('cmTabDiscover')?.classList.toggle('active', H.tab === 'discover');
  document.querySelectorAll('#cmHubFilters .cm-fchip').forEach(b => b.classList.toggle('active', b.dataset.f === H.filter));
  const sort = $('cmSort'); if (sort) { sort.value = H.sort; sort.style.display = H.tab === 'discover' ? '' : 'none'; }
  const inp = $('commSearchInput'); if (inp && inp !== document.activeElement && inp.value !== (window.currentCommunitySearchQuery || '')) inp.value = window.currentCommunitySearchQuery || '';
  const clr = $('cmSearchClear'); if (clr) clr.style.display = q ? 'block' : 'none';

  if (rows.length) { list.innerHTML = rows.map(cardHTML).join(''); return; }
  // حالات فارغة
  const other = (H.tab === 'mine' ? otherAll : mineAll).filter(match).filter(flt).length;
  let html;
  if (q || H.filter !== 'all') {
    html = `<div class="cm-empty"><i class="fas fa-search"></i><strong>لا توجد نتائج مطابقة</strong>جرّب كلمات أخرى أو غيّر الفلتر.${other ? `<div class="row"><button class="cm-btn primary" onclick="window.cmSetTab('${H.tab === 'mine' ? 'discover' : 'mine'}')">عرض ${other} نتيجة في ${H.tab === 'mine' ? 'اكتشف' : 'مجتمعاتي'}</button></div>` : ''}</div>`;
  } else if (H.tab === 'mine') {
    html = `<div class="cm-empty"><i class="fas fa-people-group"></i><strong>لم تنضم إلى أي مجتمع بعد</strong>اكتشف مجتمعات تناسب اهتماماتك أو أنشئ مجتمعك الخاص.<div class="row"><button class="cm-btn primary" onclick="window.cmSetTab('discover')"><i class="fas fa-compass"></i> اكتشف المجتمعات</button><button class="cm-btn" onclick="window.cmOpenCreate()"><i class="fas fa-plus"></i> إنشاء مجتمع</button></div></div>`;
  } else {
    html = `<div class="cm-empty"><i class="fas fa-compass"></i><strong>لا توجد مجتمعات جديدة لاكتشافها</strong>كن أول من يبدأ مجتمعاً جديداً.<div class="row"><button class="cm-btn primary" onclick="window.cmOpenCreate()"><i class="fas fa-plus"></i> إنشاء مجتمع</button></div></div>`;
  }
  list.innerHTML = html;
}

window.cmSetTab = (t) => { H.tab = t; hubRender(); };
window.cmSetFilter = (f) => { H.filter = f; hubRender(); };
window.cmSetSort = (v) => { H.sort = v; hubRender(); };
window.cmClearSearch = () => { window.currentCommunitySearchQuery = ''; const i = $('commSearchInput'); if (i) { i.value = ''; i.focus(); } hubRender(); };
window.searchCommunities = (q) => { window.currentCommunitySearchQuery = String(q || '').trim(); hubRender(); };

/* قفل دالة العرض: أي ملف آخر يحاول استبدالها (paid-communities.js وغيره) يُتجاهل */
try { Object.defineProperty(window, 'renderCommunitiesList', { configurable: true, get: () => hubRender, set: () => {} }); }
catch (e) { window.renderCommunitiesList = hubRender; }
const _openHub = window.openCommunitiesModal;
window.openCommunitiesModal = function () {
  H.tab = null; H.filter = 'all';
  return _openHub ? _openHub.apply(this, arguments) : undefined;
};
const _openHubDirect = window.openCommunitiesModalDirect;
if (_openHubDirect) window.openCommunitiesModalDirect = function () { H.tab = null; H.filter = 'all'; return _openHubDirect.apply(this, arguments); };

/* ═════════════════════ نافذة إنشاء مجتمع ═════════════════════ */
window.cmOpenCreate = () => {
  if (!me()) return window.showRegisterModal?.();
  window.cmSetPlan('free');
  $('cmCreateSheet')?.classList.add('open');
  setTimeout(() => $('communityNameInput')?.focus(), 60);
};
window.cmCloseCreate = () => $('cmCreateSheet')?.classList.remove('open');
window.cmSetPlan = (plan) => {
  const paid = plan === 'paid';
  $('cmPlanFree')?.classList.toggle('active', !paid); $('cmPlanPaid')?.classList.toggle('active', paid);
  const f = $('cmPaidFields'); if (f) f.style.display = paid ? 'block' : 'none';
  const ft = $('cmFeeTxt'); if (ft) ft.textContent = feePct() > 0 ? `تخصم المنصة عمولة ${feePct()}% من كل اشتراك لتغطية تكاليف البث والتشغيل، ويُضاف الباقي إلى أرباحك.` : '';
  if (!paid) { const p = $('communityPriceInput'); if (p) p.value = ''; const t = $('communityPaymentInstructions'); if (t) t.value = ''; }
  else setTimeout(() => $('communityPriceInput')?.focus(), 40);
};
window.cmSubmitCreate = async () => {
  await window.createCommunity();
  if (!($('communityNameInput')?.value || '').trim()) {          // يُفرَّغ الحقل عند نجاح الإنشاء
    window.cmCloseCreate(); window.cmSetPlan('free'); H.tab = 'mine'; hubRender();
  }
};
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.cmCloseCreate?.(); });

/* ═════════════════════ رأس المجتمع الداخلي ═════════════════════ */
let offCall = null, liveCall = null, heroId = null;

function watchCall(id) {
  if (offCall) { try { offCall(); } catch (e) { } offCall = null; }
  liveCall = null;
  offCall = onValue(ref(db, `communityCalls/${id}`), (s) => {
    const call = s.exists() ? s.val() : null;
    liveCall = (call && call.roomName && Date.now() - (call.beat || call.startTime || 0) < 3600000) ? call : null;
    if (heroId === id) liveRender(id);
  }, () => { });
}
function liveRender(id) {
  const box = $('cmLive'); if (!box) return;
  const c = comms()[id]; if (!c || !liveCall || !(isMem(c) || liveCall.access !== 'paid')) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="cm-live"><span class="dot"></span> بث مباشر جارٍ الآن — ${liveCall.access === 'paid' ? 'للمشتركين' : 'مجاني'}<button onclick="window.joinActiveCommunityCall('${esc(id)}')"><i class="fas fa-headphones"></i> انضم كمستمع</button></div>`;
}

function heroRender(id) {
  styles();
  const c = comms()[id], box = $('cmHero'); if (!c || !box) return;
  if (heroId !== id) { heroId = id; watchCall(id); }
  const owner = isOwner(c), mem = isMem(c), paid = isPaid(c), pend = hasReq(c), i = esc(id);
  const acts = [];
  if (!mem) {
    if (pend) acts.push(`<button class="cm-act" disabled><i class="fas fa-clock"></i> طلبك قيد المراجعة</button>`);
    else if (paid) acts.push(`<button class="cm-act main" onclick="window.openPaidJoinModal('${i}')"><i class="fas fa-crown"></i> اشترك الآن — ${money(c.price, c.currency)} / ${cycle(c)}</button>`);
    else acts.push(`<button class="cm-act main" onclick="window.requestJoinCommunity('${i}')"><i class="fas fa-user-plus"></i> طلب انضمام</button>`);
  }
  acts.push(`<button class="cm-act" onclick="window.shareCommunityLink('${i}')"><i class="fas fa-share-nodes"></i> مشاركة</button>`);
  if (owner) acts.push(`<button class="cm-act main" onclick="window.startCommunityCall('${i}','${esc(c.name || '').replace(/'/g, '&#039;')}')"><i class="fas fa-broadcast-tower"></i> بدء بث مباشر</button>`);
  if (mem && !owner) acts.push(`<button class="cm-act danger" onclick="window.cmLeave('${i}')"><i class="fas fa-right-from-bracket"></i> مغادرة</button>`);
  box.innerHTML = `<div class="cm-hero" style="background:${grad(c.name)}">
    <div class="cm-hero-top"><div class="cm-hero-badge">${esc((c.name || '?').trim().charAt(0))}</div>
      <div style="min-width:0"><h2>${esc(c.name)}</h2><p>${esc(c.description || 'مساحة للنقاش والمشاركة بين أعضاء المجتمع.')}</p></div></div>
    <div class="cm-chips"><span class="cm-chip"><i class="fas fa-users"></i> ${count(c.members).toLocaleString('ar-EG')} عضو</span>
      <span class="cm-chip"><i class="fas fa-${paid ? 'crown' : 'unlock'}"></i> ${paid ? money(c.price, c.currency) + ' / ' + cycle(c) : 'مجاني'}</span>
      ${owner ? '<span class="cm-chip"><i class="fas fa-shield-halved"></i> مالك المجتمع</span>' : mem ? '<span class="cm-chip"><i class="fas fa-circle-check"></i> عضو</span>' : ''}</div>
    <div id="cmLive"></div>
    <div class="cm-actions">${acts.join('')}</div></div>`;
  liveRender(id);
}

function tabsRender(id) {
  const c = comms()[id], box = $('cmTabs'); if (!box) return;
  if (!c || !isMem(c)) { box.innerHTML = ''; return; }
  const owner = isOwner(c), reqN = count(c.requests);
  const t = (key, icon, label, badge, alert) => `<button class="cm-vtab ${window._cmTab === key ? 'active' : ''}" onclick="window.cmTab('${esc(id)}','${key}')"><i class="fas ${icon}"></i> ${label}${badge !== '' && badge !== undefined ? `<b class="${alert ? 'alert' : ''}">${badge}</b>` : ''}</button>`;
  box.innerHTML = `<div class="cm-vtabs">${t('posts', 'fa-newspaper', 'المنشورات')}${t('videos', 'fa-circle-play', 'الفيديوهات')}${t('members', 'fa-users', 'الأعضاء', count(c.members))}${owner ? t('requests', 'fa-user-plus', 'الطلبات', reqN || '', !!reqN) : ''}</div>`;
}

window.cmTab = (id, tab) => {
  stopVideos();
  window._cmTab = tab; tabsRender(id);
  if (tab === 'posts') { window.renderCommunityFeed?.(id); return; }
  const cp = $('cpComposer'); if (cp) cp.style.display = 'none';
  if (tab === 'videos') window.cmVideos(id);
  else if (tab === 'members') window.viewCommunityMembers(id); else window.manageCommunityRequests(id);
};

/* ═════════════════════ مكتبة الفيديوهات ═════════════════════
 * access = 'free'  → معاينة مجانية: يراها الجميع حتى قبل الاشتراك (تظهر في صفحة التعريف للمجتمع المدفوع)
 * access = 'paid'  → للأعضاء المشتركين فقط
 * المسار: communityVideos/{commId}/{videoId} = { title, url, access, createdAt, author }                */
let offVid = null; const V = { file: null, access: 'free' };
function stopVideos() { if (offVid) { try { offVid(); } catch (e) { } offVid = null; } }

window.cmVideos = (id) => {
  const c = comms()[id], area = $('communityFeedArea'); if (!c || !area) return;
  window._cmTab = 'videos'; tabsRender(id); stopVideos(); V.file = null; V.access = 'free';
  const cp = $('cpComposer'); if (cp) cp.style.display = 'none';
  const owner = isOwner(c);
  const form = owner ? `<div class="cm-vform">
      <div class="cm-vform-h"><i class="fas fa-circle-plus"></i> إضافة فيديو جديد</div>
      <input type="text" id="cmVTitle" maxlength="90" placeholder="عنوان الفيديو (مثال: مقدمة عن المجتمع)">
      <div class="cm-seg" style="margin:8px 0"><button type="button" id="cmVFree" class="active" onclick="window.cmVAccess('free')"><i class="fas fa-gift"></i> مجاني للمعاينة</button><button type="button" id="cmVPaid" onclick="window.cmVAccess('paid')"><i class="fas fa-lock"></i> للمشتركين فقط</button></div>
      <div class="cm-vhint" id="cmVHint">يظهر للجميع، حتى الأعضاء الجدد قبل الاشتراك، ليتعرّفوا على محتوى المجتمع.</div>
      <label class="cm-vfile"><i class="fas fa-cloud-arrow-up"></i> <span id="cmVFileName">اختر فيديو من جهازك (حتى 50 ميجا)</span><input type="file" id="cmVFile" accept="video/*" style="display:none" onchange="window.cmVPick(event)"></label>
      <input type="url" id="cmVUrl" placeholder="أو الصق رابط فيديو مباشر (mp4)" dir="ltr"><div class="cm-vhint" style="margin:6px 0 0"><i class="fab fa-telegram" style="color:#229ed9"></i> يُرفع الملف عبر مركز الرفع المرتبط ببوت تليجرام، ويُحفظ برابط دائم.</div>
      <div class="cm-vprog" id="cmVProg"><div class="bar"><i id="cmVBar"></i></div><span id="cmVTxt"></span></div>
      <button type="button" class="cm-btn primary" id="cmVBtn" style="width:100%;margin-top:10px" onclick="window.cmAddVideo('${esc(id)}')"><i class="fas fa-upload"></i> نشر الفيديو</button>
    </div>` : '';
  area.innerHTML = form + '<div id="cmVList"><div class="cm-empty"><i class="fas fa-spinner fa-spin"></i></div></div>';
  offVid = onValue(ref(db, `communityVideos/${id}`), (snap) => {
    const list = $('cmVList'); if (!list || window._cmTab !== 'videos') return;
    const vids = []; if (snap.exists()) snap.forEach(x => { vids.push({ id: x.key, ...x.val() }); });
    vids.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const free = vids.filter(v => v.access !== 'paid'), paid = vids.filter(v => v.access === 'paid');
    const card = (v) => `<div class="cm-vcard"><video controls preload="metadata" playsinline src="${esc(v.url)}"></video>
      <div class="cm-vbody"><div class="t">${esc(v.title || 'فيديو')}</div>
      <div class="m"><span class="cm-tag ${v.access === 'paid' ? 'paid' : 'free'}"><i class="fas fa-${v.access === 'paid' ? 'lock' : 'gift'}"></i> ${v.access === 'paid' ? 'للمشتركين' : 'معاينة مجانية'}</span>
      ${owner ? `<button class="cm-mini del" onclick="window.cmDelVideo('${esc(id)}','${esc(v.id)}')"><i class="fas fa-trash"></i> حذف</button>` : ''}</div></div></div>`;
    const group = (title, sub, arr) => `<div class="cm-vgroup"><h4>${title}</h4><p>${sub}</p>${arr.length ? `<div class="cm-vgrid">${arr.map(card).join('')}</div>` : `<div class="cm-vempty">${owner ? 'لم تضف فيديوهات هنا بعد.' : 'سيتم نشر الفيديوهات قريباً.'}</div>`}</div>`;
    list.innerHTML = group('فيديوهات مجانية للمعاينة', 'يشاهدها الجميع، وهي أفضل طريقة لجذب الأعضاء الجدد.', free)
      + group('مكتبة المشتركين', 'محتوى حصري للأعضاء فقط.', paid);
  }, () => { const l = $('cmVList'); if (l) l.innerHTML = '<div class="cm-empty"><i class="fas fa-triangle-exclamation"></i><strong>تعذر تحميل الفيديوهات</strong></div>'; });
};
window.cmVAccess = (a) => {
  V.access = a; $('cmVFree')?.classList.toggle('active', a === 'free'); $('cmVPaid')?.classList.toggle('active', a === 'paid');
  const h = $('cmVHint'); if (h) h.textContent = a === 'free' ? 'يظهر للجميع، حتى الأعضاء الجدد قبل الاشتراك، ليتعرّفوا على محتوى المجتمع.' : 'يظهر للأعضاء المشتركين فقط، ويظهر للزائر مقفلاً.';
};
window.cmVPick = (e) => {
  const f = e.target.files?.[0]; if (!f) return;
  if (f.size > 50 * 1048576) { e.target.value = ''; return window.dlgAlert?.('الفيديو كبير جداً! الحد الأقصى 50 ميجا (حد مركز الرفع عبر تليجرام).', 'warning', 'ملف كبير'); }
  V.file = f; const n = $('cmVFileName'); if (n) n.textContent = f.name;
};
window.cmAddVideo = async (id) => {
  const c = comms()[id]; if (!isOwner(c)) return;
  const title = ($('cmVTitle')?.value || '').trim(), url = ($('cmVUrl')?.value || '').trim();
  if (!title) return window.dlgAlert?.('اكتب عنواناً للفيديو.', 'warning', 'بيانات ناقصة');
  if (!V.file && !/^https?:\/\//i.test(url)) return window.dlgAlert?.('اختر ملف فيديو أو الصق رابطاً مباشراً يبدأ بـ https://', 'warning', 'بيانات ناقصة');
  const btn = $('cmVBtn'), old = btn.innerHTML, prog = $('cmVProg'); btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري النشر...';
  if (V.file && prog) { prog.style.display = 'block'; $('cmVTxt').textContent = 'جاري الرفع عبر مركز الرفع... 0%'; $('cmVBar').style.width = '0%'; }
  try {
    // window.uploadToCloudinary هو اسم قديم: يرفع فعلياً عبر Worker مركز الرفع إلى بوت تليجرام ويعيد رابطاً دائماً /media/{file_id}
    const finalUrl = V.file ? await window.uploadToCloudinary(V.file, 'video', (pct) => { const b = $('cmVBar'), t = $('cmVTxt'); if (b) b.style.width = pct + '%'; if (t) t.textContent = `جاري الرفع عبر مركز الرفع... ${pct}%`; }) : url;
    await set(push(ref(db, `communityVideos/${id}`)), { title, url: finalUrl, access: V.access, createdAt: Date.now(), author: me() });
    V.file = null; window.showToast?.('تم نشر الفيديو', V.access === 'free' ? 'ظاهر الآن كمعاينة مجانية' : 'ظاهر للمشتركين', '');
    window.cmVideos(id);
  } catch (e) {
    console.error(e); btn.disabled = false; btn.innerHTML = old; if (prog) prog.style.display = 'none';
    window.dlgAlert?.('تعذر نشر الفيديو: ' + (e && e.message ? e.message : 'تحقق من الاتصال بمركز الرفع أو من صلاحيات الكتابة.'), 'danger', 'خطأ');
  }
};
window.cmDelVideo = async (id, vid) => {
  if (!isOwner(comms()[id])) return;
  const ok = await window.dlgDanger?.('هل تريد حذف هذا الفيديو نهائياً؟', 'حذف الفيديو'); if (!ok) return;
  try { await remove(ref(db, `communityVideos/${id}/${vid}`)); } catch (e) { console.error(e); window.dlgAlert?.('تعذر حذف الفيديو.', 'danger', 'خطأ'); }
};

/* الأعضاء */
window.viewCommunityMembers = (id) => {
  const c = comms()[id], area = $('communityFeedArea'); if (!c || !area) return;
  window._cmTab = 'members'; tabsRender(id);
  const cp = $('cpComposer'); if (cp) cp.style.display = 'none';
  const owner = isOwner(c);
  const uids = Object.keys(c.members || {}).sort((a, b) => (b === c.admin) - (a === c.admin) || nameOf(a).localeCompare(nameOf(b), 'ar'));
  const q = (H.membersQ || '').toLowerCase();
  const rows = uids.filter(u => !q || nameOf(u).toLowerCase().includes(q) || u.toLowerCase().includes(q));
  area.innerHTML = `<div class="cm-panel-search"><i class="fas fa-search"></i><input type="text" id="cmMemberSearch" value="${esc(H.membersQ)}" placeholder="ابحث في ${uids.length.toLocaleString('ar-EG')} عضو..." oninput="window.cmMembersFilter('${esc(id)}',this.value)"></div>
  <div id="cmMembersList">${rows.map(u => `<div class="cm-row"><a href="#/@${esc(u)}"><img src="${esc(picOf(u))}" onerror="this.src='${dA}'"></a>
    <div class="who"><strong>${esc(nameOf(u))}${u === c.admin ? '<span class="cm-tag owner"><i class="fas fa-crown"></i> مالك</span>' : ''}</strong><small>@${esc(u)}</small></div>
    ${owner && u !== me() && u !== c.admin ? `<div class="btns"><button class="cm-mini del" onclick="window.removeCommunityMember('${esc(id)}','${esc(u)}')"><i class="fas fa-user-minus"></i> إزالة</button></div>` : ''}</div>`).join('') || '<div class="cm-empty"><i class="fas fa-user-slash"></i><strong>لا نتائج</strong></div>'}</div>`;
};
window.cmMembersFilter = (id, v) => { H.membersQ = String(v || '').trim(); const pos = $('cmMemberSearch')?.selectionStart; window.viewCommunityMembers(id); const i = $('cmMemberSearch'); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch (e) { } } };

/* الطلبات */
window.manageCommunityRequests = (id) => {
  const c = comms()[id], area = $('communityFeedArea'); if (!c || !area) return;
  window._cmTab = 'requests'; tabsRender(id);
  const cp = $('cpComposer'); if (cp) cp.style.display = 'none';
  const reqs = Object.entries(c.requests || {});
  if (!reqs.length) { area.innerHTML = `<div class="cm-empty"><i class="fas fa-inbox"></i><strong>لا توجد طلبات معلّقة</strong>ستظهر هنا طلبات الانضمام والاشتراك الجديدة.</div>`; return; }
  area.innerHTML = (isPaid(c) ? `<div class="cm-note" style="margin:0 0 12px">عند قبول طلب مدفوع يُحوَّل المبلغ المحجوز من محفظة العضو إلى <b>أرباحك</b> القابلة للسحب${feePct() > 0 ? ` بعد خصم عمولة المنصة (${feePct()}%)` : ''}، وعند الرفض يعود إليه.</div>` : '')
    + reqs.map(([u, r]) => {
      const o = (r && typeof r === 'object') ? r : {};
      return `<div class="cm-row"><a href="#/@${esc(u)}"><img src="${esc(picOf(u))}" onerror="this.src='${dA}'"></a>
      <div class="who"><strong>${esc(nameOf(u))}${o.amount > 0 ? `<span class="cm-pay"><i class="fas fa-coins"></i> ${money(o.amount, o.currency)}${feePct() > 0 ? ` · صافي لك ${money(netOf(o.amount), o.currency)}` : ''}</span>` : ''}</strong><small>@${esc(u)}${o.note ? ' · ' + esc(o.note) : ''}</small></div>
      <div class="btns"><button class="cm-mini ok" onclick="window.approveCommRequest('${esc(id)}','${esc(u)}')"><i class="fas fa-check"></i> قبول</button><button class="cm-mini no" onclick="window.rejectCommRequest('${esc(id)}','${esc(u)}')">رفض</button></div></div>`;
    }).join('');
};

/* مغادرة المجتمع */
window.cmLeave = async (id) => {
  const c = comms()[id]; if (!c || !me() || isOwner(c)) return;
  const ok = await window.dlgDanger?.('هل تريد مغادرة هذا المجتمع؟ لن تتمكن من النشر فيه، وقد تحتاج إلى اشتراك جديد للعودة إذا كان مدفوعاً.', 'مغادرة المجتمع');
  if (!ok) return;
  try {
    await remove(ref(db, `communities/${id}/members/${me()}`));
    if (c.members) delete c.members[me()];
    window.closeModal?.('communityViewModal'); window.openCommunitiesModal?.();
    window.showToast?.('تمت المغادرة', 'غادرت ' + (c.name || 'المجتمع'), '');
  } catch (e) { console.error(e); window.dlgAlert?.('تعذرت مغادرة المجتمع. حاول مرة أخرى.', 'danger', 'خطأ'); }
};

/* ربط فتح المجتمع */
function wrapOpen(name) {
  const orig = window[name]; if (typeof orig !== 'function' || orig.__cm) return;
  const w = function (id) {
    window._cmTab = 'posts'; H.membersQ = '';
    const c = comms()[id]; if (c) { window.currentCommunityId = id; window.currentCommunityName = c.name; }
    const r = orig.apply(this, arguments);
    setTimeout(() => { heroRender(id); tabsRender(id); }, 0);
    return r;
  };
  w.__cm = true; window[name] = w;
}
wrapOpen('openCommunityView'); wrapOpen('openCommunityViewDirect');

/* تحديث حيّ خفيف: عند تغيّر بيانات المجتمعات (أعضاء/طلبات/اشتراكات) */
let sigHub = '', sigView = '';
setInterval(() => {
  try {
    if ($('communitiesModal')?.classList.contains('show')) {
      const s = Object.entries(comms()).map(([k, c]) => `${k}:${count(c.members)}:${count(c.requests)}:${isMem(c) ? 1 : 0}${hasReq(c) ? 1 : 0}`).join('|') + (window.currentCommunitySearchQuery || '');
      if (s !== sigHub) { sigHub = s; hubRender(); }
    } else sigHub = '';
    const id = window.currentCommunityId;
    if (id && $('communityViewModal')?.classList.contains('show') && comms()[id]) {
      const c = comms()[id];
      const s = [id, c.name, c.description, count(c.members), count(c.requests), isMem(c) ? 1 : 0, hasReq(c) ? 1 : 0, c.price].join('|');
      if (s !== sigView) {
        const first = sigView === '' || !sigView.startsWith(id + '|'); sigView = s;
        heroRender(id); tabsRender(id);
        if (!first) { if (window._cmTab === 'members') window.viewCommunityMembers(id); else if (window._cmTab === 'requests') window.manageCommunityRequests(id); }
      }
    } else sigView = '';
  } catch (e) { /* لا نكسر الواجهة */ }
}, 1500);

styles();
