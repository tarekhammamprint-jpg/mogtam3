/*
 * live-broadcast.js — البث المباشر في المجتمعات (بدون مفاتيح أو خادم)
 * ------------------------------------------------------------------
 * - البث WebRTC مباشر بين الأعضاء؛ Firebase يحمل الإشارات (signaling) والتعليقات فقط.
 * - المالك فقط يبدأ البث ويُنهيه، ويتحكم فيمن يبث معه (منح/سحب/طرد).
 * - المستمع يشاهد ويستمع، يكتب تعليقات يراها الجميع، ويطلب المشاركة بالبث (✋).
 * - كل «ناشر» يرسل إلى كل مشاهد باتصال مستقل: pub__rec__joinId (لا تعارضات ولا إعادة تفاوض).
 *
 * مسارات Firebase:
 *   communityCalls/{cid}                     إشعار/لافتة البث (يستخدمها الإشعار والمركز)
 *   communityLive/{cid}/session              {sid, startedBy, media, access, title, startedAt}
 *   communityLive/{cid}/speakers/{uid}       true  ← يمنحها المالك فقط
 *   communityLive/{cid}/participants/{uid}   {name, joinId, joinedAt}
 *   communityLive/{cid}/hands/{uid}          timestamp (طلب المشاركة)
 *   communityLive/{cid}/kicked/{uid}         true
 *   communityLive/{cid}/sig/{pub__rec__joinId}/{offer,answer,pubIce/*,recIce/*}
 *   communityLiveComments/{cid}              {author,text,timestamp}
 */
import { ref, get, set, update, push, remove, onValue, onChildAdded, onChildChanged, onChildRemoved, onDisconnect, query, limitToLast } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { db } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const dA = "https://cdn-icons-png.flaticon.com/512/149/149071.png";
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
const me = () => window.currentUser;
const comm = (id) => window.allCommunities?.[id] || {};
const nameOf = (u) => window.allUsersData?.[u]?.displayName || u;
const picOf = (u) => window.allUsersData?.[u]?.profilePic || dA;
const ICE = window.LIVE_ICE_SERVERS || [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const CAP = { video: 12, audio: 30 };           // الحد الأقصى للمشاهدين (كل مشاهد = اتصال مباشر مع كل ناشر)
const VBITRATE = 600000, ABITRATE = 32000;
const P = (cid, p = '') => `communityLive/${cid}${p ? '/' + p : ''}`;

let L = null;   // حالة الغرفة الحالية

/* ═════════════════════ الأنماط ═════════════════════ */
function styles() {
  if ($('lvStyle')) return;
  const s = document.createElement('style'); s.id = 'lvStyle';
  s.textContent = `
  #lvRoom{position:fixed;inset:0;z-index:2147483100;background:#0a0f1e;color:#fff;display:flex;flex-direction:column;font-family:'Cairo',sans-serif;direction:rtl}
  #lvRoom *{box-sizing:border-box}
  .lv-top{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#0f172a;border-bottom:1px solid #1e293b;flex-shrink:0}
  .lv-title{display:flex;align-items:center;gap:10px;min-width:0}
  .lv-live{background:#ef4444;color:#fff;font-weight:900;font-size:11px;border-radius:6px;padding:3px 8px;display:inline-flex;align-items:center;gap:5px;flex-shrink:0}
  .lv-live i{width:7px;height:7px;border-radius:50%;background:#fff;animation:lvp 1.4s infinite}
  @keyframes lvp{50%{opacity:.3}}
  .lv-title b{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}
  .lv-title small{color:#94a3b8;font-size:11px;display:block}
  .lv-chip{background:#1e293b;border:1px solid #334155;border-radius:999px;padding:3px 11px;font-size:12px;color:#cbd5e1;white-space:nowrap}
  .lv-main{flex:1;min-height:0;display:flex}
  .lv-stage-wrap{flex:1;min-width:0;display:flex;flex-direction:column}
  #lvStage{flex:1;min-height:0;display:grid;gap:6px;padding:8px;grid-auto-rows:1fr;align-content:stretch}
  .lv-tile{position:relative;background:#1e293b;border-radius:14px;overflow:hidden;display:flex;align-items:center;justify-content:center;min-height:120px}
  .lv-tile video{width:100%;height:100%;object-fit:cover;background:#0f172a}
  .lv-tile.novideo video{display:none}
  .lv-ph{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#94a3b8;font-size:12px;font-weight:700}
  .lv-tile.novideo .lv-ph,.lv-tile.wait .lv-ph{display:flex}
  .lv-ph img{width:84px;height:84px;border-radius:50%;object-fit:cover;border:3px solid #334155}
  .lv-nm{position:absolute;bottom:8px;right:8px;background:rgba(0,0,0,.62);border-radius:8px;padding:3px 9px;font-size:12px;font-weight:800;display:flex;align-items:center;gap:6px}
  .lv-nm .own{color:#fbbf24}
  .lv-empty{grid-column:1/-1;display:flex;align-items:center;justify-content:center;color:#64748b;font-weight:700}
  .lv-bar{display:flex;align-items:center;justify-content:center;gap:10px;padding:10px;background:#0f172a;border-top:1px solid #1e293b;flex-shrink:0;flex-wrap:wrap}
  .lv-btn{border:0;cursor:pointer;color:#fff;background:#1e293b;border:1px solid #334155;border-radius:999px;min-width:46px;height:46px;padding:0 16px;font:800 13px 'Cairo',sans-serif;display:inline-flex;align-items:center;justify-content:center;gap:7px}
  .lv-btn.off{background:#7f1d1d;border-color:#b91c1c}
  .lv-btn.on{background:#1d4ed8;border-color:#2563eb}
  .lv-btn.end{background:#dc2626;border-color:#ef4444}
  .lv-btn .dot{background:#f97316;border-radius:999px;font-size:10px;padding:0 6px;margin-right:2px}
  .lv-panel{width:330px;flex-shrink:0;background:#0f172a;border-right:1px solid #1e293b;display:flex;flex-direction:column;min-height:0}
  .lv-tabs{display:flex;border-bottom:1px solid #1e293b;flex-shrink:0}
  .lv-tabs button{flex:1;background:none;border:0;color:#94a3b8;padding:11px 6px;font:800 13px 'Cairo',sans-serif;cursor:pointer;border-bottom:3px solid transparent}
  .lv-tabs button.active{color:#fff;border-bottom-color:#3b82f6}
  .lv-tabs b{background:#f97316;border-radius:999px;font-size:10px;padding:0 6px;margin-right:3px}
  #lvComments,#lvPeople{flex:1;min-height:0;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:7px}
  #lvPeople{display:none}
  .lv-c{background:#1e293b;border-radius:10px;padding:7px 10px;font-size:13px;line-height:1.6;word-break:break-word}
  .lv-c strong{color:#93c5fd;margin-left:5px}.lv-c strong.own{color:#fbbf24}
  .lv-input{display:flex;gap:6px;padding:9px;border-top:1px solid #1e293b;flex-shrink:0}
  .lv-input input{flex:1;min-width:0;background:#1e293b;color:#fff;border:1px solid #334155;border-radius:999px;padding:9px 14px;font:600 13px 'Cairo',sans-serif;outline:0}
  .lv-input button{background:#2563eb;border:0;color:#fff;border-radius:50%;width:40px;height:40px;cursor:pointer}
  .lv-p{display:flex;align-items:center;gap:9px;background:#1e293b;border-radius:12px;padding:8px 10px}
  .lv-p img{width:36px;height:36px;border-radius:50%;object-fit:cover;flex-shrink:0}
  .lv-p .w{flex:1;min-width:0;font-size:13px;font-weight:800}
  .lv-p .w small{display:block;color:#94a3b8;font-weight:600;font-size:11px}
  .lv-mini{border:0;border-radius:999px;padding:6px 11px;font:800 11px 'Cairo',sans-serif;cursor:pointer;color:#fff}
  .lv-mini.g{background:#16a34a}.lv-mini.r{background:#475569}.lv-mini.k{background:#b91c1c}
  .lv-p.hand{outline:2px solid #f97316}
  .lv-note{position:absolute;top:64px;left:50%;transform:translateX(-50%);background:#1e293b;border:1px solid #334155;color:#fff;border-radius:12px;padding:10px 16px;font-size:13px;font-weight:700;z-index:3;display:flex;gap:10px;align-items:center;max-width:92vw}
  .lv-note button{border:0;border-radius:999px;padding:6px 14px;background:#2563eb;color:#fff;font:800 12px 'Cairo',sans-serif;cursor:pointer}
  .lv-modal{position:fixed;inset:0;z-index:2147483200;background:rgba(15,23,42,.78);display:flex;align-items:center;justify-content:center;padding:16px;direction:rtl;font-family:'Cairo',sans-serif}
  .lv-card{background:#fff;color:#0f172a;border-radius:20px;padding:22px;width:min(420px,100%);max-height:92vh;overflow:auto}
  .lv-card h3{margin:0 0 4px;font-size:19px;display:flex;align-items:center;gap:8px}.lv-card h3 i{color:#2563eb}
  .lv-card p{margin:0 0 12px;font-size:12.5px;color:#64748b;line-height:1.7}
  .lv-card label{display:block;font-weight:800;font-size:13px;margin:12px 0 6px}
  .lv-card input[type=text]{width:100%;border:1.5px solid #e2e8f0;border-radius:12px;padding:10px 12px;font:600 14px 'Cairo',sans-serif;outline:0}
  .lv-seg{display:flex;background:#f1f5f9;border-radius:12px;padding:4px;gap:4px}
  .lv-seg button{flex:1;border:0;background:none;border-radius:9px;padding:9px 4px;font:800 13px 'Cairo',sans-serif;color:#64748b;cursor:pointer}
  .lv-seg button.active{background:#fff;color:#1d4ed8;box-shadow:0 2px 6px rgba(15,23,42,.12)}
  .lv-acts{display:flex;gap:8px;margin-top:18px}
  .lv-acts button{flex:1;border:0;border-radius:12px;padding:12px;font:800 14px 'Cairo',sans-serif;cursor:pointer}
  .lv-acts .go{background:linear-gradient(135deg,#dc2626,#ea580c);color:#fff}.lv-acts .no{background:#f1f5f9;color:#475569}
  @media(max-width:760px){
    .lv-main{flex-direction:column}
    .lv-panel{width:100%;height:46%;border-right:0;border-top:1px solid #1e293b}
    #lvStage{padding:6px}.lv-tile{min-height:90px}
    .lv-btn{height:42px;padding:0 13px}
  }  .lv-board{display:none;position:relative;background:#0b1220;border-bottom:1px solid #1e293b;padding:8px;text-align:center}
  .lv-board.on{display:block}
  .lv-board img{max-width:100%;max-height:46vh;object-fit:contain;border-radius:10px;cursor:zoom-in;background:#fff}
  .lv-board-ctl{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);display:flex;gap:6px;align-items:center;background:rgba(15,23,42,.88);border:1px solid #334155;border-radius:999px;padding:5px 10px;font-size:12px;font-weight:800;color:#e2e8f0}
  .lv-board-ctl button{background:#1e293b;border:0;color:#fff;border-radius:50%;width:30px;height:30px;cursor:pointer}
  .lv-board-n{position:absolute;bottom:14px;left:14px;background:rgba(15,23,42,.8);color:#e2e8f0;border-radius:999px;padding:2px 10px;font-size:11px;font-weight:800}
  #lvRoom.audio.hasboard #lvStage{flex:0 0 130px;min-height:0}
  #lvRoom.audio.hasboard .lv-tile{min-height:80px}
  /* تخطيط ثابت: الشريط (زر الإنهاء) واللوحة الجانبية (التبويبات) فوق كل المحتوى دائماً ولا يدفعهما شيء خارج الشاشة */
  .lv-main{overflow:hidden}
  .lv-top{position:relative;z-index:8}
  .lv-top-end{border:0;cursor:pointer;background:#dc2626;color:#fff;border-radius:999px;height:30px;padding:0 12px;font:800 12px 'Cairo',sans-serif;display:inline-flex;align-items:center;gap:6px}
  .lv-stage-wrap{min-height:0;overflow:hidden;position:relative}
  #lvStage{flex:1 1 0;overflow:hidden;position:relative;z-index:1}
  .lv-bar{position:relative;z-index:6}
  .lv-panel{position:relative;z-index:7}
  .lv-board{flex:0 1 auto;min-height:0;overflow:hidden}
  .lv-board.on{display:flex;align-items:center;justify-content:center;max-height:52%}
  .lv-board img{max-height:calc(52vh - 60px);width:auto}
  #lvRoom.hasboard .lv-tile{min-height:60px}
  #lvRoom.hasboard .lv-ph img{width:48px;height:48px}
  @media(max-width:760px){.lv-board.on{max-height:40%}.lv-board img{max-height:calc(36vh - 30px)}}
`;
  document.head.appendChild(s);
}

/* ═════════════════════ نافذة خيارات البدء ═════════════════════ */
function askStart(c, sfuOK) {
  return new Promise((resolve) => {
    $('lvStartModal')?.remove();
    const paid = Number(c.price || 0) > 0;
    const expected = Math.max(0, Object.keys(c.members || {}).length - 1);   // الجمهور المتوقع = أعضاء المجتمع
    const o = { access: 'free', media: 'audio', scale: 'p2p' };
    let manual = false;
    const auto = () => (expected > CAP[o.media] && sfuOK) ? 'sfu' : 'p2p';
    o.scale = auto();
    const m = document.createElement('div'); m.id = 'lvStartModal'; m.className = 'lv-modal';
    m.innerHTML = `<div class="lv-card"><h3><i class="fas fa-broadcast-tower"></i> بدء بث مباشر</h3>
      <p>تبثّ مباشرةً لأعضاء المجتمع، ويستطيعون التعليق ويراه الجميع. أنت تتحكم فيمن يشاركك البث.</p>
      <label>عنوان البث (اختياري)</label><input type="text" id="lvTitle" maxlength="70" placeholder="مثال: لقاء الأسئلة الأسبوعي">
      <label>نوع البث</label><div class="lv-seg" id="lvSegMedia"><button type="button" data-v="audio" class="active"><i class="fas fa-microphone"></i> صوت فقط</button><button type="button" data-v="video"><i class="fas fa-video"></i> صوت وصورة</button></div>
      <p style="margin:6px 0 0">الصوت فقط هو الأنسب للدروس: أخف على جهازك وأوضح، وتعرض الشرائح والصور من «لوحة المحتوى» أثناء البث بدل الكاميرا.</p>
      <label>حجم الجمهور</label><div class="lv-seg" id="lvSegScale"><button type="button" data-v="p2p">عادي (مجاني)</button><button type="button" data-v="sfu">جماهيري${sfuOK ? '' : ' (غير مفعّل بعد)'}</button></div>
      <p id="lvScaleHint" style="margin:6px 0 0"></p>
      <p id="lvScaleNote" style="display:none;margin:6px 0 0">يمر البث عبر خادم توزيع فيحافظ على جودة ثابتة لأي عدد من المشاهدين، لكنك وحدك تبث (بدون ضيوف)، والتعليقات بفاصل 3 ثوانٍ. له تكلفة تُغطّيها المنصة من عمولة الاشتراكات.</p>
      ${paid ? `<label>جمهور البث</label><div class="lv-seg" id="lvSegAcc"><button type="button" data-v="free" class="active">كل الأعضاء</button><button type="button" data-v="paid">المشتركون المدفوعون</button></div>` : ''}
      <div class="lv-acts"><button class="no" id="lvNo">إلغاء</button><button class="go" id="lvGo"><i class="fas fa-circle"></i> ابدأ البث</button></div></div>`;
    document.body.appendChild(m);
    const refresh = () => {
      m.querySelectorAll('#lvSegScale button').forEach(b => b.classList.toggle('active', b.dataset.v === o.scale));
      m.querySelector('#lvScaleNote').style.display = o.scale === 'sfu' ? 'block' : 'none';
      const cap = CAP[o.media];
      m.querySelector('#lvScaleHint').textContent = expected > cap
        ? (sfuOK ? `مجتمعك فيه ${expected} عضواً، أكثر من حد البث العادي (${cap}) لذلك اخترنا الجماهيري تلقائياً.`
                 : `مجتمعك فيه ${expected} عضواً وقد يمتلئ البث العادي عند ${cap} مستمعاً. البث الجماهيري غير مفعّل بعد على خادمك.`)
        : `البث العادي يكفي لجمهورك (${expected} عضواً، الحد ${cap}).`;
    };
    const seg = (id, key, after) => { const e = m.querySelector(id); e?.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; e.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b)); o[key] = b.dataset.v; after && after(); }); };
    seg('#lvSegMedia', 'media', () => { if (!manual) o.scale = auto(); refresh(); });
    seg('#lvSegAcc', 'access');
    seg('#lvSegScale', 'scale', () => { manual = true; refresh(); });
    refresh();
    const close = (v) => { m.remove(); resolve(v); };
    m.querySelector('#lvNo').onclick = () => close(null);
    m.querySelector('#lvGo').onclick = () => close({ ...o, title: m.querySelector('#lvTitle').value.trim() });
  });
}
async function checkSfu() {                                   // هل خادم البث الجماهيري مُعدّ؟
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch(bigApi() + '/status', { signal: ctl.signal }); clearTimeout(t);
    const d = await r.json(); return !!(r.ok && d && d.ok);
  } catch (e) { return false; }
}

const getMedia = (media) => navigator.mediaDevices.getUserMedia({
  audio: { echoCancellation: true, noiseSuppression: true },
  video: media === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } } : false
});
const mediaError = (e) => {
  const n = e?.name || '';
  window.dlgAlert?.(n === 'NotAllowedError' ? 'لم يُسمح بالوصول إلى الميكروفون/الكاميرا. فعّل الإذن من إعدادات المتصفح أو التطبيق ثم أعد المحاولة.'
    : n === 'NotFoundError' ? 'لا يوجد ميكروفون أو كاميرا متاحة على هذا الجهاز.' : 'تعذر تشغيل الميكروفون/الكاميرا: ' + (e?.message || n), 'danger', 'الوصول للأجهزة');
};

/* ═════════════════════ بدء البث (المالك) ═════════════════════ */
window.lvStart = async (cid, cname) => {
  if (!me()) return window.dlgAlert?.('يجب تسجيل الدخول أولاً', 'warning');
  const c = comm(cid);
  if (c.admin !== me()) return window.dlgAlert?.('مالك المجتمع فقط يستطيع بدء البث. يمكنك الدخول كمستمع والتعليق، وطلب المشاركة بالبث.', 'warning', 'صلاحية البث');
  if (L) return window.dlgAlert?.('أنت داخل بث بالفعل.', 'info');
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) return window.dlgAlert?.('متصفحك لا يدعم البث المباشر. استخدم Chrome أو Safari حديثاً.', 'danger', 'غير مدعوم');
  styles();
  const sfuOK = await checkSfu();
  const opt = await askStart(c, sfuOK); if (!opt) return;
  if (opt.scale === 'sfu') return startBig(cid, cname, c, opt);
  let stream; try { stream = await getMedia(opt.media); } catch (e) { return mediaError(e); }
  const sid = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name = nameOf(me());
  const session = { sid, startedBy: me(), startedByName: name, startedAt: Date.now(), media: opt.media, access: opt.access, title: opt.title, communityName: cname || c.name || '' };
  try {
    await remove(ref(db, `communityLiveComments/${cid}`)).catch(() => { });
    await set(ref(db, P(cid)), { session, speakers: { [me()]: true } });
    await set(ref(db, `communityCalls/${cid}`), { roomName: 'rtc-' + sid, startedBy: me(), startedByName: name, startTime: Date.now(), active: true, access: opt.access, communityId: cid, communityName: session.communityName, mode: 'rtc', media: opt.media, title: opt.title });
    onDisconnect(ref(db, `communityCalls/${cid}`)).remove(); onDisconnect(ref(db, P(cid))).remove();
  } catch (e) {
    console.error(e); stream.getTracks().forEach(t => t.stop());
    return window.dlgAlert?.('تعذر إنشاء البث. تحقق من الاتصال وصلاحيات Firebase.', 'danger', 'خطأ');
  }
  enterRoom(cid, session, stream);
};

/* ═════════════════════ الانضمام (مستمع) ═════════════════════ */
window.lvJoin = async (cid) => {
  if (!me()) return window.dlgAlert?.('يجب تسجيل الدخول أولاً', 'warning');
  if (L) return window.dlgAlert?.('أنت داخل بث بالفعل.', 'info');
  if (!window.RTCPeerConnection) return window.dlgAlert?.('متصفحك لا يدعم البث المباشر.', 'danger', 'غير مدعوم');
  const c = comm(cid), owner = c.admin === me();
  try {
    const s = await get(ref(db, P(cid, 'session')));
    if (!s.exists()) return window.dlgAlert?.('لا يوجد بث نشط حالياً', 'info', 'لا يوجد بث');
    const session = s.val();
    if (!owner && !c.members?.[me()]) return window.dlgAlert?.('يجب أن تكون عضواً في المجتمع للدخول إلى البث.', 'warning');
    if (session.access === 'paid' && !owner && !c.members?.[me()]) return window.dlgAlert?.('هذا البث متاح للمشتركين فقط.', 'warning', 'محتوى خاص');
    const kicked = await get(ref(db, P(cid, `kicked/${me()}`)));
    if (kicked.exists()) return window.dlgAlert?.('تم منعك من دخول هذا البث.', 'warning');
    if (session.sfu && owner && session.startedBy === me()) return window.dlgAlert?.('هذا بث جماهيري بدأته من جهاز آخر أو قبل إعادة تحميل الصفحة. أنهِه من هناك أو ابدأ بثاً جديداً.', 'info', 'بث جماهيري');
    const pc = session.sfu ? { exists: () => false } : await get(ref(db, P(cid, 'participants')));
    if (!owner && pc.exists() && Object.keys(pc.val()).length >= (CAP[session.media] || CAP.video)) return window.dlgAlert?.('البث ممتلئ حالياً. حاول لاحقاً.', 'info', 'اكتمل العدد');
    styles();
    enterRoom(cid, session, owner && session.startedBy === me() ? await getMedia(session.media).catch(() => null) : null);
  } catch (e) { console.error(e); window.dlgAlert?.('تعذر الانضمام إلى البث.', 'danger', 'خطأ'); }
};

/* ═════════════════════ الغرفة ═════════════════════ */
function enterRoom(cid, session, stream, opts = {}) {
  const host = comm(cid).admin === me();
  L = { cid, sid: session.sid, session, host, media: session.media, joinId: Math.random().toString(36).slice(2, 10),
    stream: stream || null, publishing: !!stream, pubPcs: new Map(), recPcs: new Map(), offerUnsubs: new Map(), unsubs: [],
    big: !!session.sfu, bigPc: opts.pc || null, resource: opts.resource || null, viewers: session.viewers || 0,
    slides: [], board: null,
    parts: {}, speakers: session.sfu ? { [session.startedBy]: true } : {}, hands: {}, micOn: true, camOn: session.media === 'video', tab: 'comments', t0: Date.now() };
  buildUI();
  const U = (fn) => L.unsubs.push(fn);
  if (L.big) { enterBig(U); return; }
  const pRef = ref(db, P(cid, `participants/${me()}`));
  set(pRef, { name: nameOf(me()), joinId: L.joinId, joinedAt: Date.now() }).catch(console.error);
  onDisconnect(pRef).remove(); onDisconnect(ref(db, P(cid, `hands/${me()}`))).remove();

  // انتهاء البث
  U(onValue(ref(db, P(cid, 'session')), (s) => { if (!s.exists()) { if (L && !L.ending) endedByHost(); return; } if (L) { L.board = s.val().board || null; renderBoard(); } }));
  listenSlides(U);
  // المتحدثون
  U(onValue(ref(db, P(cid, 'speakers')), (s) => onSpeakers(s.exists() ? s.val() : {})));
  // المشاركون
  const pcol = ref(db, P(cid, 'participants'));
  U(onChildAdded(pcol, (s) => onPart(s.key, s.val())));
  U(onChildChanged(pcol, (s) => onPart(s.key, s.val())));
  U(onChildRemoved(pcol, (s) => onPartGone(s.key)));
  // الأيدي المرفوعة
  U(onValue(ref(db, P(cid, 'hands')), (s) => { L.hands = s.exists() ? s.val() : {}; renderPeople(); }));
  // الطرد
  U(onValue(ref(db, P(cid, `kicked/${me()}`)), (s) => { if (s.exists() && L) { cleanup(); window.dlgAlert?.('تم إخراجك من البث بواسطة المالك.', 'warning', 'تم الإخراج'); } }));
  // التعليقات
  U(onValue(query(ref(db, `communityLiveComments/${cid}`), limitToLast(120)), renderComments));
  // نبض لإبقاء اللافتة حيّة في البث الطويل
  if (host) L.beat = setInterval(() => update(ref(db, `communityCalls/${cid}`), { beat: Date.now() }).catch(() => { }), 600000);
  L.timer = setInterval(() => { const e = $('lvTime'); if (e) { const s = Math.floor((Date.now() - L.t0) / 1000); e.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; } }, 1000);
  renderStage(); renderPeople();
}

/* ── المشاركون والمتحدثون ── */
function onPart(uid, v) {
  if (!L) return;
  const old = L.parts[uid]; L.parts[uid] = v;
  if (uid !== me() && L.publishing) {
    const cur = L.pubPcs.get(uid);
    if (cur && cur.joinId !== v.joinId) closePub(uid);
    if (!L.pubPcs.get(uid)) createPubPc(uid, v);
  }
  if (old && old.joinId !== v.joinId) closeRec(uid);   // أعاد الدخول: اتصال استقبال جديد
  updateCount(); renderPeople();
}
function onPartGone(uid) {
  if (!L) return;
  delete L.parts[uid]; closePub(uid); closeRec(uid);
  // متحدث غادر: المالك ينظّف قائمة المتحدثين حتى لا يبقى مربعه معلّقاً
  if (L.host && L.speakers[uid] && uid !== me()) remove(ref(db, P(L.cid, `speakers/${uid}`))).catch(() => { });
  updateCount(); renderPeople();
}
function onSpeakers(sp) {
  if (!L) return;
  const prev = L.speakers; L.speakers = sp;
  // استقبال بث كل متحدث آخر
  Object.keys(sp).forEach(u => { if (u !== me()) listenOffer(u); });
  Object.keys(prev).forEach(u => { if (!sp[u]) { closeRec(u); const o = L.offerUnsubs.get(u); if (o) { o(); L.offerUnsubs.delete(u); } } });
  // أنا: مُنحت أو سُحبت الصلاحية
  if (sp[me()] && !L.publishing && !L.host) grantPrompt();
  if (!sp[me()] && L.publishing && !L.host) stopPublishing();
  renderStage(); renderPeople(); renderBar();
}
function grantPrompt() {
  if ($('lvGrant')) return;
  const n = document.createElement('div'); n.id = 'lvGrant'; n.className = 'lv-note';
  n.innerHTML = `<span><i class="fas fa-microphone"></i> منحك المالك صلاحية المشاركة بالبث</span><button id="lvGrantOk">تفعيل الآن</button><button id="lvGrantNo" style="background:#475569">لاحقاً</button>`;
  $('lvRoom').appendChild(n);
  $('lvGrantOk').onclick = async () => { n.remove(); await startPublishing(); };
  $('lvGrantNo').onclick = () => { n.remove(); remove(ref(db, P(L.cid, `speakers/${me()}`))).catch(() => { }); };
}
async function startPublishing() {
  if (!L || L.publishing) return;
  try { L.stream = await getMedia(L.media); } catch (e) { mediaError(e); remove(ref(db, P(L.cid, `speakers/${me()}`))).catch(() => { }); return; }
  L.publishing = true; L.micOn = true; L.camOn = L.media === 'video';
  renderStage(); renderBar();
  Object.entries(L.parts).forEach(([u, p]) => { if (u !== me()) createPubPc(u, p); });
}
function stopPublishing() {
  if (!L) return;
  L.pubPcs.forEach((_, u) => closePub(u));
  L.stream?.getTracks().forEach(t => t.stop()); L.stream = null; L.publishing = false;
  renderStage(); renderBar();
}

/* ── اتصال الناشر → كل مشاهد ── */
async function createPubPc(rec, p) {
  if (!L || !L.stream || L.pubPcs.has(rec)) return;
  const cid = L.cid, key = `${me()}__${rec}__${p.joinId}`, base = P(cid, `sig/${key}`);
  const pc = new RTCPeerConnection({ iceServers: ICE });
  const entry = { pc, joinId: p.joinId, key, unsubs: [] }; L.pubPcs.set(rec, entry);
  try {
    L.stream.getTracks().forEach(t => pc.addTrack(t, L.stream));
    pc.onicecandidate = (e) => { if (e.candidate) push(ref(db, `${base}/pubIce`), e.candidate.toJSON()).catch(() => { }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { closePub(rec); setTimeout(() => { if (L && L.parts[rec]) createPubPc(rec, L.parts[rec]); }, 1500); } };
    await remove(ref(db, base)).catch(() => { });
    const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
    tune(pc);
    await set(ref(db, `${base}/offer`), { type: offer.type, sdp: offer.sdp });
    entry.unsubs.push(onValue(ref(db, `${base}/answer`), (s) => { if (s.exists() && pc.signalingState === 'have-local-offer') pc.setRemoteDescription(s.val()).catch(console.warn); }));
    entry.unsubs.push(onChildAdded(ref(db, `${base}/recIce`), (s) => { pc.addIceCandidate(s.val()).catch(() => { }); }));
  } catch (e) { console.warn('pub pc', e); closePub(rec); }
}
function tune(pc) {
  try { pc.getSenders().forEach(s => { if (!s.track) return; const pr = s.getParameters(); pr.encodings = pr.encodings?.length ? pr.encodings : [{}]; pr.encodings[0].maxBitrate = s.track.kind === 'video' ? VBITRATE : ABITRATE; s.setParameters(pr).catch(() => { }); }); } catch (e) { }
}
function closePub(rec) {
  const e = L?.pubPcs.get(rec); if (!e) return;
  e.unsubs.forEach(u => { try { u(); } catch (x) { } }); try { e.pc.close(); } catch (x) { }
  L.pubPcs.delete(rec); remove(ref(db, P(L.cid, `sig/${e.key}`))).catch(() => { });
}

/* ── اتصال الاستقبال ← من كل متحدث ── */
function listenOffer(pub) {
  if (!L || L.offerUnsubs.has(pub)) return;
  const cid = L.cid, joinId = L.joinId, base = P(cid, `sig/${pub}__${me()}__${joinId}`);
  L.offerUnsubs.set(pub, onValue(ref(db, `${base}/offer`), async (s) => {
    if (!s.exists() || !L || L.joinId !== joinId) return;
    const off = s.val(), cur = L.recPcs.get(pub);
    if (cur && cur.sdp === off.sdp) return;
    closeRec(pub);
    const pc = new RTCPeerConnection({ iceServers: ICE }), entry = { pc, sdp: off.sdp, unsubs: [] }; L.recPcs.set(pub, entry);
    try {
      pc.ontrack = (ev) => attachTrack(pub, ev.streams?.[0] || new MediaStream([ev.track]));
      pc.onicecandidate = (e) => { if (e.candidate) push(ref(db, `${base}/recIce`), e.candidate.toJSON()).catch(() => { }); };
      await pc.setRemoteDescription(off);
      entry.unsubs.push(onChildAdded(ref(db, `${base}/pubIce`), (x) => { pc.addIceCandidate(x.val()).catch(() => { }); }));
      const ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
      await set(ref(db, `${base}/answer`), { type: ans.type, sdp: ans.sdp });
    } catch (e) { console.warn('rec pc', e); }
  }));
}
function closeRec(pub) {
  const e = L?.recPcs.get(pub); if (!e) return;
  e.unsubs.forEach(u => { try { u(); } catch (x) { } }); try { e.pc.close(); } catch (x) { }
  L.recPcs.delete(pub);
  const t = $(`lvt-${pub}`); if (t) { t.classList.add('wait'); const v = t.querySelector('video'); if (v) v.srcObject = null; }
}
function attachTrack(uid, stream) {
  const t = $(`lvt-${uid}`); if (!t) return; const v = t.querySelector('video'); if (!v) return;
  v.srcObject = stream; v.muted = false; t.classList.remove('wait');
  const upd = () => t.classList.toggle('novideo', stream.getVideoTracks().length === 0);
  upd(); stream.onaddtrack = upd;
  v.play().catch(() => noteTap());
}
function noteTap() {
  if ($('lvTap') || !L) return;
  const n = document.createElement('div'); n.id = 'lvTap'; n.className = 'lv-note';
  n.innerHTML = `<span><i class="fas fa-volume-high"></i> اضغط لتشغيل الصوت</span><button>تشغيل</button>`;
  n.querySelector('button').onclick = () => { document.querySelectorAll('#lvStage video').forEach(v => v.play().catch(() => { })); n.remove(); };
  $('lvRoom')?.appendChild(n);
}

/* ═════════════════════ الواجهة ═════════════════════ */
function buildUI() {
  $('lvRoom')?.remove(); document.body.style.overflow = 'hidden';
  const s = L.session, host = L.host;
  const el = document.createElement('div'); el.id = 'lvRoom';
  el.innerHTML = `<div class="lv-top"><div class="lv-title"><span class="lv-live"><i></i> مباشر</span><div style="min-width:0"><b>${esc(s.title || s.communityName || 'بث المجتمع')}</b><small>${esc(s.communityName || '')} · بواسطة ${esc(nameOf(s.startedBy))}</small></div></div>
    <div style="display:flex;gap:7px;align-items:center"><span class="lv-chip"><i class="fas fa-users"></i> <span id="lvCount">0</span></span><span class="lv-chip" id="lvTime">00:00</span>${host ? `<button class="lv-top-end" onclick="window.lvEnd()" title="إنهاء البث"><i class="fas fa-power-off"></i> إنهاء</button>` : `<button class="lv-top-end" onclick="window.lvLeave()" title="مغادرة"><i class="fas fa-xmark"></i></button>`}</div></div>
    <div class="lv-main"><div class="lv-stage-wrap"><div id="lvBoard" class="lv-board"></div><div id="lvStage"></div><div class="lv-bar" id="lvBar"></div></div>
    <aside class="lv-panel"><div class="lv-tabs"><button id="lvTabC" class="active" onclick="window.lvTab('comments')"><i class="fas fa-comments"></i> التعليقات</button><button id="lvTabP" onclick="window.lvTab('people')"><i class="fas fa-user-group"></i> المشاركون <span id="lvHandBadge"></span></button></div>
      <div id="lvComments"></div><div id="lvPeople"></div>
      <div class="lv-input" id="lvInputRow"><input id="lvInput" maxlength="300" placeholder="اكتب تعليقاً يراه الجميع..." onkeydown="if(event.key==='Enter')window.lvSend()"><button onclick="window.lvSend()" title="إرسال"><i class="fas fa-paper-plane"></i></button></div></aside></div>`;
  el.classList.toggle('audio', s.media === 'audio');
  document.body.appendChild(el); renderBar();
  if (L.big) { const tp = $('lvTabP'); if (tp) tp.style.display = 'none'; }
}
function renderBar() {
  const b = $('lvBar'); if (!b || !L) return;
  const pubBtns = L.publishing ? `<button class="lv-btn ${L.micOn ? '' : 'off'}" onclick="window.lvMic()" title="الميكروفون"><i class="fas fa-microphone${L.micOn ? '' : '-slash'}"></i></button>${L.media === 'video' ? `<button class="lv-btn ${L.camOn ? '' : 'off'}" onclick="window.lvCam()" title="الكاميرا"><i class="fas fa-video${L.camOn ? '' : '-slash'}"></i></button>` : ''}` : '';
  const hand = (!L.host && !L.publishing && !L.big) ? `<button class="lv-btn ${L.hands[me()] ? 'on' : ''}" onclick="window.lvHand()"><i class="fas fa-hand"></i> ${L.hands[me()] ? 'إلغاء الطلب' : 'طلب المشاركة'}</button>` : '';
  const stop = (!L.host && L.publishing) ? `<button class="lv-btn" onclick="window.lvStepDown()"><i class="fas fa-stop"></i> إنهاء مشاركتي</button>` : '';
  const board = L.host ? `<label class="lv-btn" title="ارفع صور الشرائح أو صفحات الدرس لتظهر للجميع"><i class="fas fa-image"></i> لوحة المحتوى<input type="file" accept="image/*" multiple style="display:none" onchange="window.lvBoardUpload(event)"></label>` : '';
  const html = pubBtns + board + hand + stop + (L.host ? `<button class="lv-btn end" onclick="window.lvEnd()"><i class="fas fa-power-off"></i> إنهاء البث</button>` : `<button class="lv-btn end" onclick="window.lvLeave()"><i class="fas fa-right-from-bracket"></i> مغادرة</button>`);
  if (b.dataset.h !== html) { b.dataset.h = html; b.innerHTML = html; }
}
function renderStage() {
  const st = $('lvStage'); if (!st || !L) return;
  const ids = Object.keys(L.speakers);
  [...st.children].forEach(c => { if (c.classList.contains('lv-tile') && !ids.includes(c.id.slice(4))) c.remove(); });
  ids.forEach(u => {
    let t = $(`lvt-${u}`);
    if (!t) {
      t = document.createElement('div'); t.id = `lvt-${u}`; t.className = 'lv-tile wait';
      t.innerHTML = `<video autoplay playsinline></video><div class="lv-ph"><img src="${esc(picOf(u))}" onerror="this.src='${dA}'"><span class="msg"></span></div><div class="lv-nm">${comm(L.cid).admin === u ? '<i class="fas fa-crown own"></i>' : ''}${esc(nameOf(u))}${u === me() ? ' (أنت)' : ''}</div>`;
      st.appendChild(t);
    }
    if (u === me() && L.stream) {
      const v = t.querySelector('video'); if (v.srcObject !== L.stream) { v.srcObject = L.stream; v.muted = true; v.play().catch(() => { }); }
      t.classList.remove('wait'); t.classList.toggle('novideo', L.media !== 'video' || !L.camOn);
    }
    t.querySelector('.msg').textContent = (u !== me() && t.classList.contains('wait')) ? 'جارٍ الاتصال...' : '';
  });
  const n = ids.length; st.style.gridTemplateColumns = `repeat(${n <= 1 ? 1 : n <= 4 ? 2 : 3},1fr)`;
  if (!n && !st.querySelector('.lv-empty')) st.innerHTML = '<div class="lv-empty">في انتظار المتحدثين...</div>';
  else if (n) st.querySelector('.lv-empty')?.remove();
}
function updateCount() { const e = $('lvCount'); if (e) e.textContent = L?.big ? (L.viewers || 0) : Object.keys(L?.parts || {}).length; }
function renderPeople() {
  const box = $('lvPeople'); if (!box || !L) return;
  const hands = Object.keys(L.hands), badge = $('lvHandBadge');
  if (badge) badge.innerHTML = (L.host && hands.length) ? `<b>${hands.length} ✋</b>` : '';
  const uids = Object.keys(L.parts).sort((a, b) => (b === comm(L.cid).admin) - (a === comm(L.cid).admin) || (!!L.hands[b] - !!L.hands[a]) || nameOf(a).localeCompare(nameOf(b), 'ar'));
  const html = uids.map(u => {
    const sp = !!L.speakers[u], own = comm(L.cid).admin === u, hand = !!L.hands[u];
    let ctl = '';
    if (L.host && !own) ctl = `${sp ? `<button class="lv-mini r" onclick="window.lvRevoke('${esc(u)}')">سحب البث</button>` : `<button class="lv-mini g" onclick="window.lvGrant('${esc(u)}')">${hand ? 'قبول' : 'منح البث'}</button>`}<button class="lv-mini k" onclick="window.lvKick('${esc(u)}')" title="إخراج"><i class="fas fa-ban"></i></button>`;
    return `<div class="lv-p ${hand ? 'hand' : ''}"><img src="${esc(picOf(u))}" onerror="this.src='${dA}'"><div class="w">${esc(nameOf(u))}${u === me() ? ' (أنت)' : ''}<small>${own ? 'المالك · يبث' : sp ? 'يبث الآن' : hand ? '✋ يطلب المشاركة' : 'مستمع'}</small></div>${ctl}</div>`;
  }).join('') || '<div class="lv-empty" style="padding:20px;color:#64748b">لا مشاركين</div>';
  if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
}
let cmTimer = null, cmSnap = null;
function renderComments(snap) {
  cmSnap = snap;
  if (!L || !L.big) return doRenderComments(snap);
  if (cmTimer) return;                                   // الجماهيري: نجمّع التحديثات (≤ 3 مرات/ثانية)
  cmTimer = setTimeout(() => { cmTimer = null; if (L) doRenderComments(cmSnap); }, 330);
}
function doRenderComments(snap) {
  const box = $('lvComments'); if (!box) return;
  const rows = []; if (snap.exists()) snap.forEach(x => { rows.push(x.val()); });
  rows.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  const own = comm(L?.cid).admin;
  box.innerHTML = rows.map(c => `<div class="lv-c"><strong class="${c.author === own ? 'own' : ''}">${c.author === own ? '👑 ' : ''}${esc(nameOf(c.author))}</strong>${esc(c.text)}</div>`).join('') || '<div class="lv-empty" style="padding:20px;color:#64748b;font-size:12px">ابدأ أول تعليق في البث.</div>';
  box.scrollTop = box.scrollHeight;
}

/* ═════════════════════ الإجراءات ═════════════════════ */
window.lvTab = (t) => {
  if (!L) return; L.tab = t;
  $('lvTabC')?.classList.toggle('active', t === 'comments'); $('lvTabP')?.classList.toggle('active', t === 'people');
  $('lvComments').style.display = t === 'comments' ? 'flex' : 'none'; $('lvPeople').style.display = t === 'people' ? 'flex' : 'none';
  $('lvInputRow').style.display = t === 'comments' ? 'flex' : 'none';
};
let lastSend = 0;
window.lvSend = async () => {
  const i = $('lvInput'); const txt = (i?.value || '').trim(); if (!txt || !L || Date.now() - lastSend < (L.big ? 3000 : 600)) return;
  lastSend = Date.now(); i.value = '';
  try { await push(ref(db, `communityLiveComments/${L.cid}`), { author: me(), text: txt.slice(0, 300), timestamp: Date.now() }); } catch (e) { console.error(e); }
};
window.lvMic = () => { if (!L?.stream) return; L.micOn = !L.micOn; L.stream.getAudioTracks().forEach(t => t.enabled = L.micOn); renderBar(); };
window.lvCam = () => { if (!L?.stream) return; L.camOn = !L.camOn; L.stream.getVideoTracks().forEach(t => t.enabled = L.camOn); const t = $(`lvt-${me()}`); if (t) t.classList.toggle('novideo', !L.camOn); renderBar(); };
window.lvHand = async () => {
  if (!L) return; const r = ref(db, P(L.cid, `hands/${me()}`));
  try { if (L.hands[me()]) await remove(r); else await set(r, Date.now()); } catch (e) { console.error(e); }
};
window.lvStepDown = async () => { if (!L) return; try { await remove(ref(db, P(L.cid, `speakers/${me()}`))); } catch (e) { stopPublishing(); } };
window.lvGrant = async (u) => { if (!L?.host) return; try { await update(ref(db, P(L.cid)), { [`speakers/${u}`]: true, [`hands/${u}`]: null }); } catch (e) { console.error(e); window.dlgAlert?.('تعذر منح الصلاحية.', 'danger', 'خطأ'); } };
window.lvRevoke = async (u) => { if (!L?.host) return; try { await remove(ref(db, P(L.cid, `speakers/${u}`))); } catch (e) { console.error(e); } };
window.lvKick = async (u) => {
  if (!L?.host) return;
  const ok = await window.dlgDanger?.(`إخراج ${nameOf(u)} من البث؟ لن يستطيع العودة إليه.`, 'إخراج مشارك'); if (!ok) return;
  try { await update(ref(db, P(L.cid)), { [`kicked/${u}`]: true, [`speakers/${u}`]: null, [`hands/${u}`]: null, [`participants/${u}`]: null }); } catch (e) { console.error(e); }
};
window.lvEnd = async () => {
  if (!L?.host) return;
  const ok = await window.dlgConfirm?.('هل تريد إنهاء البث للجميع؟', 'إنهاء البث', 'question', 'إنهاء'); if (ok === false) return;
  const cid = L.cid; L.ending = true;
  if (L.big) await endBig(L);
  try { await remove(ref(db, `communityCalls/${cid}`)); await remove(ref(db, P(cid))); } catch (e) { console.error(e); }
  cleanup();
};
window.lvLeave = async () => {
  if (!L) return; const cid = L.cid;
  try { await update(ref(db), { [P(cid, `participants/${me()}`)]: null, [P(cid, `hands/${me()}`)]: null }); } catch (e) { }
  cleanup();
};
function endedByHost() { if (!L) return; L.ending = true; cleanup(); window.dlgAlert?.('انتهى البث المباشر.', 'info', 'انتهى البث'); }

function cleanup() {
  if (!L) return;
  const S = L; L = null;
  clearInterval(S.timer); clearInterval(S.beat); clearInterval(S.cnt);
  try { S.bigPc?.close(); } catch (e) { }
  if (S.big && !S.host) remove(ref(db, P(S.cid, `audience/${me()}`))).catch(() => { });
  S.unsubs.forEach(u => { try { u(); } catch (e) { } });
  S.offerUnsubs.forEach(u => { try { u(); } catch (e) { } });
  S.pubPcs.forEach(e => { e.unsubs.forEach(u => { try { u(); } catch (x) { } }); try { e.pc.close(); } catch (x) { } });
  S.recPcs.forEach(e => { e.unsubs.forEach(u => { try { u(); } catch (x) { } }); try { e.pc.close(); } catch (x) { } });
  S.stream?.getTracks().forEach(t => t.stop());
  try { onDisconnect(ref(db, P(S.cid, `participants/${me()}`))).cancel(); } catch (e) { }
  $('lvRoom')?.remove(); $('lvGrant')?.remove(); $('lvTap')?.remove(); document.body.style.overflow = '';
}

/* ═════════════════════ الوضع الجماهيري (SFU عبر Cloudflare Stream) ═════════════════════
 * المالك يبث مرة واحدة إلى خادم التوزيع (WHIP)، والمشاهدون يستقبلون منه (WHEP) بدل الاتصال بجهاز المالك،
 * فلا يتأثر جهازه بعدد المشاهدين. الإعداد في LIVE-WORKER.js (مفاتيح Cloudflare تبقى داخل الـ Worker فقط).
 * في هذا الوضع: لا ضيوف يبثون، ولا قائمة مشاركين (عدّاد فقط) لتجنّب تضخّم حركة Firebase.        */
const bigApi = () => String(window.LIVE_BIG_API || ((window.MEDIA_WORKER_URL || '') + '/live')).replace(/\/$/, '');
const waitIce = (pc) => new Promise((res) => {
  if (pc.iceGatheringState === 'complete') return res();
  const t = setTimeout(res, 2500);
  pc.addEventListener?.('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
});
async function sdpExchange(pc, url) {                       // WHIP/WHEP: نرسل العرض ونستلم الإجابة
  const offer = await pc.createOffer(); await pc.setLocalDescription(offer); await waitIce(pc);
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: pc.localDescription.sdp });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const sdp = await r.text(); await pc.setRemoteDescription({ type: 'answer', sdp });
  const loc = r.headers.get('Location'); return loc ? new URL(loc, url).toString() : null;
}
async function startBig(cid, cname, c, opt) {
  styles(); let d;
  try {
    const r = await fetch(bigApi() + '/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid, user: me(), title: opt.title || c.name || '' }) });
    d = await r.json(); if (!r.ok || !d.whip || !d.whep) throw new Error(d.error || ('HTTP ' + r.status));
  } catch (e) {
    return window.dlgAlert?.('البث الجماهيري غير مُفعّل بعد على خادمك (' + (e.message || 'تعذر الاتصال') + '). راجع LIVE-BROADCAST.md لإعداده، أو اختر البث العادي.', 'warning', 'البث الجماهيري');
  }
  const abort = () => fetch(bigApi() + '/end', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid, user: me(), uid: d.uid }) }).catch(() => { });
  let stream; try { stream = await getMedia(opt.media); } catch (e) { abort(); return mediaError(e); }
  let pc, resource = null;
  try {
    pc = new RTCPeerConnection({ iceServers: ICE, bundlePolicy: 'max-bundle' });
    stream.getTracks().forEach(t => pc.addTransceiver(t, { direction: 'sendonly', streams: [stream] }));
    resource = await sdpExchange(pc, d.whip);
  } catch (e) {
    console.error(e); try { pc?.close(); } catch (x) { } stream.getTracks().forEach(t => t.stop()); abort();
    return window.dlgAlert?.('تعذر الاتصال بخادم البث الجماهيري: ' + (e.message || ''), 'danger', 'خطأ');
  }
  const sid = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name = nameOf(me());
  const session = { sid, startedBy: me(), startedByName: name, startedAt: Date.now(), media: opt.media, access: opt.access, title: opt.title, communityName: cname || c.name || '', sfu: true, whep: d.whep, hls: d.hls || null, uid: d.uid, viewers: 0 };
  try {
    await remove(ref(db, `communityLiveComments/${cid}`)).catch(() => { });
    await set(ref(db, P(cid)), { session });
    await set(ref(db, `communityCalls/${cid}`), { roomName: 'sfu-' + sid, startedBy: me(), startedByName: name, startTime: Date.now(), active: true, access: opt.access, communityId: cid, communityName: session.communityName, mode: 'sfu', media: opt.media, title: opt.title });
    onDisconnect(ref(db, `communityCalls/${cid}`)).remove(); onDisconnect(ref(db, P(cid))).remove();
  } catch (e) {
    console.error(e); try { pc.close(); } catch (x) { } stream.getTracks().forEach(t => t.stop()); abort();
    return window.dlgAlert?.('تعذر إنشاء البث. تحقق من الاتصال وصلاحيات Firebase.', 'danger', 'خطأ');
  }
  enterRoom(cid, session, stream, { pc, resource });
}
async function endBig(S) {
  try { if (S.resource) await fetch(S.resource, { method: 'DELETE' }); } catch (e) { }
  try { await fetch(bigApi() + '/end', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: S.cid, user: me(), uid: S.session.uid }) }); } catch (e) { }
}
function enterBig(U) {
  const cid = L.cid;
  U(onValue(ref(db, P(cid, 'session')), (s) => {
    if (!s.exists()) { if (L && !L.ending) endedByHost(); return; }
    if (L) { L.viewers = s.val().viewers || 0; L.board = s.val().board || null; updateCount(); renderBoard(); }
  }));
  listenSlides(U);
  U(onValue(query(ref(db, `communityLiveComments/${cid}`), limitToLast(60)), renderComments));
  if (L.host) {
    let n = 0, shown = -1; const col = ref(db, P(cid, 'audience'));
    U(onChildAdded(col, () => { n++; })); U(onChildRemoved(col, () => { n = Math.max(0, n - 1); }));
    L.beat = setInterval(() => update(ref(db, `communityCalls/${cid}`), { beat: Date.now() }).catch(() => { }), 600000);
    L.cnt = setInterval(() => { if (n !== shown) { shown = n; update(ref(db, P(cid, 'session')), { viewers: n }).catch(() => { }); } }, 5000);
  } else {
    const a = ref(db, P(cid, `audience/${me()}`)); set(a, Date.now()).catch(console.error); onDisconnect(a).remove();
    playBig();
  }
  L.timer = setInterval(() => { const e = $('lvTime'); if (e) { const s = Math.floor((Date.now() - L.t0) / 1000); e.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; } }, 1000);
  renderStage(); renderBar(); updateCount();
}
function playBig() {
  const S = L; if (!S || !S.big || S.host) return; let tries = 0;
  const attempt = async () => {
    if (L !== S) return; try { S.bigPc?.close(); } catch (e) { }
    const pc = new RTCPeerConnection({ iceServers: ICE, bundlePolicy: 'max-bundle' }); S.bigPc = pc;
    pc.addTransceiver('video', { direction: 'recvonly' }); pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.ontrack = (ev) => attachTrack(S.session.startedBy, ev.streams?.[0] || new MediaStream([ev.track]));
    pc.onconnectionstatechange = () => { if (L === S && S.bigPc === pc && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')) setTimeout(attempt, 2000); };
    try { await sdpExchange(pc, S.session.whep); }
    catch (e) { tries++; if (tries >= 4 && S.session.hls) return playHls(S); const m = $(`lvt-${S.session.startedBy}`)?.querySelector('.msg'); if (m) m.textContent = 'في انتظار بدء البث...'; setTimeout(attempt, 3000); }
  };
  attempt();
}
function playHls(S) {                                         // بديل احتياطي إن تعذّر WebRTC
  const v = $(`lvt-${S.session.startedBy}`)?.querySelector('video'); if (!v) return;
  const go = () => { v.muted = false; v.play().catch(() => noteTap()); $(`lvt-${S.session.startedBy}`)?.classList.remove('wait'); };
  if (v.canPlayType('application/vnd.apple.mpegurl')) { v.src = S.session.hls; go(); return; }
  const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';
  sc.onload = () => { if (window.Hls?.isSupported()) { const h = new window.Hls({ lowLatencyMode: true }); h.loadSource(S.session.hls); h.attachMedia(v); go(); } };
  document.head.appendChild(sc);
}


/* ═════════════════════ لوحة المحتوى (شرائح/صور أثناء البث) ═════════════════════
 * المالك يرفع صوراً عبر مركز الرفع (تليجرام)، فتظهر للجميع ويتحكم هو في الشريحة الحالية.
 * البيانات: communityLive/{cid}/slides/{id} = { url, ts } و communityLive/{cid}/session/board = id الحالية */
function listenSlides(U) {
  U(onValue(ref(db, P(L.cid, 'slides')), (s) => {
    if (!L) return; const arr = [];
    if (s.exists()) s.forEach(x => { arr.push({ id: x.key, ...x.val() }); });
    arr.sort((a, b) => (a.ts || 0) - (b.ts || 0)); L.slides = arr; renderBoard();
  }));
}
function renderBoard() {
  const b = $('lvBoard'); if (!b || !L) return;
  const idx = L.slides.findIndex(x => x.id === L.board), on = idx >= 0;
  const key = on ? `${L.board}|${L.slides[idx].url}|${L.slides.length}|${L.host ? 1 : 0}` : '';
  if (b.dataset.k === key) return; b.dataset.k = key;
  b.classList.toggle('on', on); $('lvRoom')?.classList.toggle('hasboard', on);
  if (!on) { b.innerHTML = ''; return; }
  const n = L.slides.length;
  b.innerHTML = `<img src="${esc(L.slides[idx].url)}" onclick="window.lvBoardZoom()" alt="شريحة">`
    + (L.host ? `<div class="lv-board-ctl"><button onclick="window.lvBoardGo(1)" title="التالية"><i class="fas fa-chevron-right"></i></button><span>${idx + 1} / ${n}</span><button onclick="window.lvBoardGo(-1)" title="السابقة"><i class="fas fa-chevron-left"></i></button><button onclick="window.lvBoardHide()" title="إخفاء اللوحة"><i class="fas fa-eye-slash"></i></button><button onclick="window.lvBoardClear()" title="مسح كل الشرائح"><i class="fas fa-trash"></i></button></div>`
      : `<div class="lv-board-n">${idx + 1} / ${n}</div>`);
}
const setBoard = (id) => update(ref(db, P(L.cid, 'session')), { board: id || null }).catch(console.error);
window.lvBoardUpload = async (e) => {
  if (!L || !L.host) return;
  const files = Array.from(e.target.files || []); e.target.value = ''; if (!files.length) return;
  if (L.slides.length + files.length > 30) return window.dlgAlert?.('الحد الأقصى 30 شريحة في البث الواحد.', 'warning', 'لوحة المحتوى');
  const cid = L.cid; let first = null, done = 0;
  window.showToast?.('جاري رفع الشرائح', `${files.length} ملف...`, '');
  for (const f of files) {
    if (f.size > 15 * 1048576) { window.dlgAlert?.(`الملف «${f.name}» أكبر من 15 ميجابايت.`, 'warning', 'ملف كبير'); continue; }
    try {
      const url = await window.uploadToCloudinary(f, 'image');
      const r = push(ref(db, P(cid, 'slides'))); await set(r, { url, ts: Date.now() + done }); done++;
      if (!first) first = r.key;
    } catch (err) { console.error(err); window.dlgAlert?.('تعذر رفع إحدى الصور: ' + (err.message || ''), 'danger', 'خطأ'); break; }
  }
  if (first && L && L.cid === cid) setBoard(first);
};
window.lvBoardGo = (d) => {
  if (!L || !L.host || !L.slides.length) return;
  const i = L.slides.findIndex(x => x.id === L.board);
  setBoard(L.slides[Math.min(L.slides.length - 1, Math.max(0, (i < 0 ? 0 : i + d)))].id);
};
window.lvBoardHide = () => { if (L && L.host) setBoard(null); };
window.lvBoardClear = async () => {
  if (!L || !L.host) return; const ok = await window.dlgDanger?.('مسح كل الشرائح من هذا البث؟', 'لوحة المحتوى'); if (!ok) return;
  await setBoard(null); remove(ref(db, P(L.cid, 'slides'))).catch(console.error);
};
window.lvBoardZoom = () => {
  const sl = L?.slides.find(x => x.id === L.board); if (!sl) return;
  const z = document.createElement('div'); z.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.95);z-index:2147483647;display:flex;align-items:center;justify-content:center;cursor:zoom-out';
  z.innerHTML = `<img src="${esc(sl.url)}" style="max-width:100%;max-height:100%;object-fit:contain">`; z.onclick = () => z.remove(); document.body.appendChild(z);
};

styles();
