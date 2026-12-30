import { ref, set, get, update, push, remove, onValue, query, orderByChild, limitToLast, equalTo, onDisconnect, increment } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { db } from "./firebase-config.js?v=20261223-sec6";
import "./auth.js?v=20261224-pro14";
import "./communities.js?v=20261223-pro7";
import "./chat.js?v=20261224-pro10";
import "./video-call.js?v=20261223-pro7";
import { COUNTRIES_DATA, COUNTRY_NAMES } from "./locations-data.js?v=20260728f";

// حدود تاريخ الميلاد المسموح بها في نماذج التسجيل وتعديل البروفايل (13 سنة كحد أدنى، 100 سنة كحد أقصى منطقي)
(function setBirthdateInputLimits() {
    let today = new Date();
    let maxDate = new Date(today.getFullYear() - 13, today.getMonth(), today.getDate()).toISOString().split('T')[0];
    let minDate = new Date(today.getFullYear() - 100, today.getMonth(), today.getDate()).toISOString().split('T')[0];
    ['regDob', 'editDobProfile'].forEach(id => {
        let el = document.getElementById(id);
        if (el) { el.max = maxDate; el.min = minDate; }
    });
})();

// =============== ربط الدوال الداخلية بالنافذة لاستدعائها من auth.js ===============
// يجب أن تكون هذه الربط في بداية الملف قبل تعريف الدوال

// ── قنوات الأخبار والمتابعة ──────────────────────────────────
window.isFollowingChannel = (channelId) => Boolean(
    window.currentUser && (
        window.currentFollowing?.[channelId] ||
        window.allUsersData?.[channelId]?.followers?.[window.currentUser] ||
        window.allUsersData?.[window.currentUser]?.following?.[channelId]
    )
);

window.followChannel = async (channelId, btn) => {
    if (!window.currentUser) return window.showRegisterModal();
    const me = window.currentUser;
    const isNowFollowed = window.isFollowingChannel(channelId);
    if (!window.currentFollowing) window.currentFollowing = {};
    if (window.allUsersData[channelId] && !window.allUsersData[channelId].followers) window.allUsersData[channelId].followers = {};
    if (window.allUsersData[me] && !window.allUsersData[me].following) window.allUsersData[me].following = {};

    if (isNowFollowed) {
        delete window.currentFollowing[channelId];
        if (window.allUsersData[channelId]?.followers) delete window.allUsersData[channelId].followers[me];
        if (window.allUsersData[me]?.following) delete window.allUsersData[me].following[channelId];
        if (btn) { btn.innerHTML = '<i class="fas fa-plus"></i> متابعة'; btn.style.background = 'var(--primary)'; btn.style.color = '#fff'; }
        await update(ref(db), {
            [`following/${me}/${channelId}`]: null,
            [`followers/${channelId}/${me}`]: null
        }).catch(() => {});
        await remove(ref(db, `users/${channelId}/followers/${me}`)).catch(() => {});
        await remove(ref(db, `users/${me}/following/${channelId}`)).catch(() => {});
    } else {
        window.currentFollowing[channelId] = true;
        if (window.allUsersData[channelId]) window.allUsersData[channelId].followers[me] = true;
        if (window.allUsersData[me]) window.allUsersData[me].following[channelId] = true;
        if (btn) { btn.innerHTML = '<i class="fas fa-check"></i> تتابع'; btn.style.background = '#e0e7ff'; btn.style.color = 'var(--primary)'; }
        await update(ref(db), {
            [`following/${me}/${channelId}`]: true,
            [`followers/${channelId}/${me}`]: true
        }).catch(() => {});
        await set(ref(db, `users/${channelId}/followers/${me}`), true).catch(() => {});
        await set(ref(db, `users/${me}/following/${channelId}`), true).catch(() => {});
    }
    window.renderNewsChannels?.();
    window.renderRSChannels?.();
    window.feedLim = 5; renderFeed();
};

window.diagnoseChannels = async () => {
    try {
        const bots = Object.entries(window.allUsersData || {}).filter(([, u]) => u.isNewsBot), posts = window.allNewsPosts || [];
        const newest = posts.reduce((m, p) => Math.max(m, p.timestamp || 0), 0);
        const st = (await get(ref(db, 'newsStatus'))).val(), cfg = (await get(ref(db, 'newsChannels'))).val() || {};
        const mins = (t) => t ? Math.round((Date.now() - t) / 60000) : null;
        const fmt = (m) => m == null ? 'لا يوجد' : m < 90 ? m + ' دقيقة' : m < 2880 ? Math.round(m / 60) + ' ساعة' : Math.round(m / 1440) + ' يوماً';
        const rows = [`حسابات القنوات: <b>${bots.length}</b>`, `مقالات محمّلة: <b>${posts.length}</b> — أحدثها قبل <b>${fmt(mins(newest))}</b>`,
            `قنوات لها خلاصات في newsChannels: <b>${Object.keys(cfg).length}</b>`,
            `آخر تشغيل للنشر الآلي: <b>${fmt(mins(st && st.lastRun))}</b>` + (st && st.summary ? ` (نشر ${st.summary.posted} مقالاً في ${st.summary.channels} قناة)` : '')];
        const errs = Object.entries((st && st.channels) || {}).filter(([, c]) => c.errors && c.errors.length).slice(0, 5).map(([id, c]) => `${id}: ${c.errors[0]}`);
        if (errs.length) rows.push('<span style="color:#b91c1c">أخطاء:</span><br>' + errs.join('<br>'));
        const m = mins(st && st.lastRun);
        const verdict = !bots.length ? 'لا توجد حسابات قنوات (isNewsBot).'
            : !m && m !== 0 ? 'لا يوجد نشر آلي مسجّل: لم يُفعَّل بعد. اتبع NEWS-CHANNELS.md.'
            : m > 70 ? 'النشر الآلي متوقف منذ أكثر من ساعة: افحص الـ Cron/الأخطاء.'
            : !Object.keys(cfg).length && errs.length ? 'النشر يعمل لكن بعض القنوات بلا خلاصات: أضفها في newsChannels.'
            : !posts.length ? 'النشر يعمل لكن لا مقالات في المنصة: افحص الخلاصات.'
            : 'النشر يعمل. إن لم تظهر المقالات فتحقق من وضع الخلاصة (الأحدث / المتابَعون).';
        window.dlgAlert(rows.join('<br>') + '<hr style="margin:10px 0;border:0;border-top:1px solid #e2e8f0"><b>' + verdict + '</b>', 'info', 'تشخيص القنوات');
    } catch (e) { console.error(e); window.dlgAlert('تعذر التشخيص: ' + e.message, 'danger', 'خطأ'); }
};
window.NEWS_API_URL = 'https://mogtam3-news.tarek-hammam-print.workers.dev/news/run';
let _newsKeepaliveStarted = false;
let _newsPublishInFlight = false;

window.triggerNewsPublish = async (force = false, btn = null) => {
    if (_newsPublishInFlight) return { skipped: true, reason: 'in_flight' };
    try {
        if (!force) {
            const lastPing = Number(localStorage.getItem('mogtam3_news_ping_at') || 0);
            if (Date.now() - lastPing < 5 * 60 * 1000) return { skipped: true, reason: 'local_cooldown' };
            const lrSnap = await get(ref(db, 'newsStatus/lastRun')).catch(() => null);
            const lastRun = lrSnap && lrSnap.exists() ? Number(lrSnap.val() || 0) : 0;
            if (lastRun && (Date.now() - lastRun) < 28 * 60 * 1000) {
                return { skipped: true, reason: 'fresh' };
            }
            localStorage.setItem('mogtam3_news_ping_at', String(Date.now()));
        }
        _newsPublishInFlight = true;
        const origHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري النشر...';
        }
        const headers = {};
        if (window.isPlatformAdmin && window.isPlatformAdmin(window.currentUser) && auth?.currentUser) {
            try {
                const tok = await auth.currentUser.getIdToken();
                if (tok) headers.Authorization = 'Bearer ' + tok;
            } catch (_) {}
        }
        const url = window.NEWS_API_URL + (force ? '?force=1' : '');
        const r = await fetch(url, { method: 'POST', headers });
        const data = await r.json().catch(() => ({}));
        if (force) {
            if (data.ok && !data.skipped) {
                window.dlgAlert(`تم تحديث القنوات بنجاح — نُشر <b>${data.posted || 0}</b> مقال جديد.`, 'success', 'نشر القنوات');
            } else if (data.skipped && data.reason === 'no_auth_configured') {
                window.dlgAlert('يرجى تسجيل الدخول بحساب المشرف أو إضافة FIREBASE_SERVICE_ACCOUNT في Vercel.', 'warning', 'نشر القنوات');
            } else if (!data.ok) {
                window.dlgAlert('تعذر التحديث: ' + (data.error || 'خطأ غير معروف'), 'danger', 'نشر القنوات');
            }
        }
        if (btn) { btn.disabled = false; btn.innerHTML = origHtml; }
        return data;
    } catch (e) {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-sync-alt"></i> نشر الأخبار الآن'; }
        if (force) window.dlgAlert('تعذر الاتصال بخدمة النشر: ' + e.message, 'danger', 'خطأ');
        return { ok: false, error: e.message };
    } finally {
        _newsPublishInFlight = false;
    }
};

window.startAutoNewsKeepalive = () => {
    if (_newsKeepaliveStarted) return;
    _newsKeepaliveStarted = true;
    setTimeout(() => { window.triggerNewsPublish(false); }, 6000);
    setInterval(() => {
        if (!document.hidden) window.triggerNewsPublish(false);
    }, 15 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) window.triggerNewsPublish(false);
    });
};

window.renderNewsChannels = async () => {
    if (window.startAutoNewsKeepalive) window.startAutoNewsKeepalive();
    const area = document.getElementById('newsChannelsArea');
    if (!area) return;
    try {
        const allU = (window.allUsersData && Object.keys(window.allUsersData).length) ? window.allUsersData : ((await get(ref(db, 'users'))).val() || {});
        const channels = Object.entries(allU).filter(([, u]) => u.isNewsBot);
        if (channels.length === 0) { area.style.display = 'none'; return; }
        const myI = new Set(window.allUsersData[window.currentUser]?.interests || []);
        channels.sort(([, a], [, b]) => { const am = (a.interests||[]).some(i=>myI.has(i))?1:0, bm = (b.interests||[]).some(i=>myI.has(i))?1:0; return bm-am; });
        let warn = '';
        const isAdminUser = window.isPlatformAdmin && window.isPlatformAdmin(window.currentUser);
        if (isAdminUser) {          // للمشرف فقط: القنوات لا تنشر منذ فترة
            const newest = (window.allNewsPosts || []).reduce((m, p) => Math.max(m, p.timestamp || 0), 0);
            if (!newest || Date.now() - newest > 3 * 3600000) warn = '<div onclick="window.diagnoseChannels()" style="cursor:pointer;margin:0 0 10px;padding:9px 12px;border-radius:12px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;font-size:12.5px;font-weight:800;">⚠️ القنوات لا تنشر مقالات جديدة' + (newest ? ' (آخر مقال قبل ' + Math.round((Date.now() - newest) / 3600000) + ' ساعة)' : ' (لا توجد مقالات)') + ' — اضغط للتشخيص</div>';
        }
        const adminPublishBtn = isAdminUser
            ? `<button onclick="window.triggerNewsPublish(true,this)" style="margin-right:auto;border:1px solid var(--border-color);background:var(--bg-card,#fff);color:var(--primary);padding:5px 11px;border-radius:18px;font-family:inherit;font-size:11.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:5px;"><i class="fas fa-sync-alt"></i> نشر الأخبار الآن</button>`
            : '';
        let h = `<div style="margin:0 0 12px;font-size:15px;font-weight:800;color:var(--text-main);display:flex;align-items:center;gap:8px;"><i class="fas fa-satellite-dish" style="color:var(--primary);"></i> قنوات الأخبار ${adminPublishBtn}</div><div class="news-channels-scroll" style="display:flex;gap:12px;overflow-x:auto;padding-bottom:8px;scrollbar-width:thin;">`;
        for (const [id, u] of channels) {
            const isF = window.isFollowingChannel(id);
            const rawFollowers = u.followers ? Object.keys(u.followers).length : 0;
            const fc = (isF && !(u.followers && u.followers[window.currentUser])) ? rawFollowers + 1 : rawFollowers;
            h += `<div class="channel-card" style="flex-shrink:0;width:140px;background:#fff;border-radius:16px;border:1px solid var(--border-color);overflow:hidden;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,0.06);"><div style="height:55px;background:url('${u.coverPic||''}') center/cover;position:relative;cursor:pointer;" onclick="window.openProfile('${id}')"><img src="${u.profilePic||dA}" style="width:50px;height:50px;border-radius:50%;border:3px solid #fff;position:absolute;bottom:-22px;left:50%;transform:translateX(-50%);object-fit:cover;"></div><div style="padding:26px 10px 12px;"><div style="font-size:12px;font-weight:800;color:var(--text-main);cursor:pointer;margin-bottom:3px;" onclick="window.openProfile('${id}')">${u.displayName}</div><div class="followers-count" style="font-size:11px;color:var(--text-muted);margin-bottom:8px;">${fc} متابع</div><button onclick="window.followChannel('${id}',this)" style="width:100%;border:none;padding:6px;border-radius:20px;font-family:inherit;font-size:11px;font-weight:700;cursor:pointer;background:${isF?'#e0e7ff':'var(--primary)'};color:${isF?'var(--primary)':'#fff'};"><i class="fas fa-${isF?'check':'plus'}"></i> ${isF?'تتابع':'متابعة'}</button></div></div>`;
        }
        h += '</div>';
        area.innerHTML = warn + h;
        area.style.display = 'block';
    } catch(e) { console.log('renderNewsChannels error:', e); }
};

// ============================================================
//  نظام النوافذ المخصص — مدمج في app.js
// ============================================================
function initDialogSystem() {
  const style = document.createElement('style');
  style.textContent = `
    #dlg-overlay {
      position:fixed;inset:0;z-index:99999;
      background:rgba(15,23,42,.6);
      backdrop-filter:blur(6px);
      display:flex;align-items:center;justify-content:center;
      padding:20px;
      opacity:0;pointer-events:none;
      transition:opacity .22s ease;
    }
    #dlg-overlay.dlg-show{opacity:1;pointer-events:auto;}
    #dlg-box{
      background:#fff;border-radius:22px;
      width:100%;max-width:400px;
      box-shadow:0 24px 80px rgba(0,0,0,.25);
      overflow:hidden;
      transform:scale(.88) translateY(24px);
      transition:transform .28s cubic-bezier(.34,1.56,.64,1);
      font-family:'Cairo',sans-serif;direction:rtl;
    }
    #dlg-overlay.dlg-show #dlg-box{transform:scale(1) translateY(0);}
    #dlg-icon-wrap{padding:28px 28px 0;display:flex;justify-content:center;}
    .dlg-ic{width:68px;height:68px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:28px;}
    .dlg-ic.info   {background:#eff6ff;color:#2563eb;}
    .dlg-ic.success{background:#f0fdf4;color:#16a34a;}
    .dlg-ic.warning{background:#fffbeb;color:#d97706;}
    .dlg-ic.danger {background:#fef2f2;color:#dc2626;}
    .dlg-ic.question{background:#f5f3ff;color:#7c3aed;}
    .dlg-ic.input  {background:#f0f9ff;color:#0284c7;}
    #dlg-body{padding:18px 26px 22px;text-align:center;}
    #dlg-title{font-size:18px;font-weight:800;color:#0f172a;margin-bottom:8px;line-height:1.4;}
    #dlg-msg{font-size:14px;color:#475569;line-height:1.8;}
    #dlg-inp{
      width:100%;margin-top:14px;padding:12px 16px;
      border:2px solid #e2e8f0;border-radius:12px;
      font-family:'Cairo',sans-serif;font-size:14px;
      outline:none;box-sizing:border-box;
      direction:rtl;text-align:right;transition:border .2s;
    }
    #dlg-inp:focus{border-color:#2563eb;}
    #dlg-footer{padding:4px 20px 22px;display:flex;gap:10px;justify-content:center;}
    .dlg-btn{
      flex:1;min-width:90px;max-width:180px;
      padding:11px 16px;border:none;border-radius:12px;
      font-family:'Cairo',sans-serif;font-size:14px;font-weight:700;
      cursor:pointer;transition:filter .15s,transform .1s;
    }
    .dlg-btn:hover{filter:brightness(.92);}
    .dlg-btn:active{transform:scale(.97);}
    .dlg-ok    {background:#2563eb;color:#fff;}
    .dlg-cancel{background:#f1f5f9;color:#475569;}
    .dlg-danger{background:#ef4444;color:#fff;}
    .dlg-success{background:#10b981;color:#fff;}
    .dlg-warn  {background:#f59e0b;color:#fff;}
  `;
  document.head.appendChild(style);

  const ov = document.createElement('div');
  ov.id = 'dlg-overlay';
  ov.innerHTML = `<div id="dlg-box">
    <div id="dlg-icon-wrap"><div class="dlg-ic" id="dlg-ic"></div></div>
    <div id="dlg-body">
      <div id="dlg-title"></div>
      <div id="dlg-msg"></div>
      <input id="dlg-inp" type="text" style="display:none">
    </div>
    <div id="dlg-footer"></div>
  </div>`;
  document.body.appendChild(ov);

  const ICONS = {
    info:'<i class="fas fa-info"></i>',
    success:'<i class="fas fa-check"></i>',
    warning:'<i class="fas fa-exclamation"></i>',
    danger:'<i class="fas fa-times"></i>',
    question:'<i class="fas fa-question"></i>',
    input:'<i class="fas fa-pencil-alt"></i>',
  };

  function dlgOpen(opts) {
    return new Promise(resolve => {
      const type = opts.type || 'info';
      const inp  = document.getElementById('dlg-inp');
      document.getElementById('dlg-ic').className    = 'dlg-ic ' + type;
      document.getElementById('dlg-ic').innerHTML    = ICONS[type] || ICONS.info;
      document.getElementById('dlg-title').innerHTML = opts.title   || '';
      document.getElementById('dlg-msg').innerHTML   = opts.message || '';

      if (opts.isPrompt) {
        inp.style.display   = 'block';
        inp.value           = opts.defaultVal || '';
        inp.placeholder     = opts.placeholder || '';
        setTimeout(() => inp.focus(), 260);
      } else {
        inp.style.display = 'none';
      }

      const footer = document.getElementById('dlg-footer');
      footer.innerHTML = '';
      (opts.buttons || [{label:'حسناً',val:true,cls:'dlg-ok'}]).forEach(b => {
        const btn = document.createElement('button');
        btn.className = 'dlg-btn ' + (b.cls || 'dlg-ok');
        btn.innerHTML = b.label;
        btn.onclick   = () => { dlgClose(); resolve(opts.isPrompt ? (b.val ? inp.value : null) : b.val); };
        footer.appendChild(btn);
      });

      ov.classList.add('dlg-show');

      function onKey(e) {
        if (e.key === 'Escape') { dlgClose(); document.removeEventListener('keydown',onKey); resolve(opts.isPrompt ? null : false); }
        if (e.key === 'Enter' && opts.isPrompt && document.activeElement === inp) { dlgClose(); document.removeEventListener('keydown',onKey); resolve(inp.value); }
      }
      document.addEventListener('keydown', onKey);
    });
  }

  function dlgClose() { document.getElementById('dlg-overlay').classList.remove('dlg-show'); }

  window.dlgAlert = (msg, type='info', title='') =>
    dlgOpen({ type, title, message: msg, buttons:[{label:'حسناً',val:true,cls:'dlg-ok'}] });

  window.dlgConfirm = (msg, title='تأكيد', type='question', okLabel='تأكيد', okCls='dlg-ok') =>
    dlgOpen({ type, title, message: msg, buttons:[
      {label:'إلغاء',val:false,cls:'dlg-cancel'},
      {label:okLabel,val:true, cls:okCls}
    ]});

  window.dlgDanger = (msg, title='تأكيد الحذف') =>
    window.dlgConfirm(msg, title, 'danger', 'حذف', 'dlg-danger');

  window.dlgPrompt = (title, defaultVal='', placeholder='') =>
    dlgOpen({ type:'input', title, message:'', isPrompt:true, defaultVal, placeholder,
      buttons:[{label:'إلغاء',val:false,cls:'dlg-cancel'},{label:'تأكيد',val:true,cls:'dlg-ok'}]
    });
}

// تشغيل بعد جاهزية DOM
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initDialogSystem);
} else {
  initDialogSystem();
}

// -- المتغيرات والإعدادات العامة --
window.MEDIA_WORKER_URL = 'https://red-snowflake-1dad.tarek-hammam-print.workers.dev';
window.currentUser = null;
window.currentChatTarget = null; window.allUsersData = {}; window.allFriendsData = {};
window.myFriends = []; window.allPosts = []; window.postCache = {}; window.renderedPostIds = new Set(); window.activeAds = [];
window.isInitialLoad = true; window.currentRequests = {}; window.sentRequests = {}; window.currentFollowing = {}; window.currentFollowers = {}; window.sentFollowRequests = {}; window.feedLim = 5; 
window.usersListenerActive = false; window.privateListenersStarted = false;
window.allCommunities = {}; window.currentCommunityId = null; window.currentCommunitySearchQuery = "";
window.activeMentionInput = null; window.previousUnreadChats = {}; window.isChatBoxVisible = false;
window.selectedMediaFiles = []; // [{file, type, previewUrl}] - يدعم رفع أكثر من صورة/فيديو
window.selectedInterests = new Set();
window.getDisplayName = (id) => window.allUsersData[id]?.displayName || id;
window.getDisplayHandle = (id) => '@' + id;
window.allReels = []; let reelsObserver = null;

const dA = "avatar-male.jpg";

// ════ العمود الأيمن ════
window.initRightSidebar = async () => {
    if (!window.currentUser) return;
    const container = document.getElementById('rightSidebarContainer');
    if (!container) return;

    container.style.removeProperty('display');
    container.style.display = 'block';

    let d = window.allUsersData[window.currentUser];
    if (!d) {
        await new Promise(r => setTimeout(r, 800));
        d = window.allUsersData[window.currentUser] || {};
    }

    const pic  = d.profilePic || dA;
    const name = d.displayName || window.currentUser;
    let el;
    el = document.getElementById('rsUserPic');    if(el) el.src = pic;
    el = document.getElementById('rsUserName');   if(el) el.innerText = name;
    el = document.getElementById('rsUserHandle'); if(el) el.innerText = '@' + window.currentUser;
    el = document.getElementById('rsProfileLink');if(el) el.href = '#/@' + window.currentUser;

    window.renderRSChannels && window.renderRSChannels();
    window.renderRSCommunities && window.renderRSCommunities();
};

window.renderRSChannels = async () => {
    const wrap = document.getElementById('rsChannelsWrap');
    const list = document.getElementById('rsChannelsList');
    if (!wrap || !list) return;
    try {
        const usersAll = (window.allUsersData && Object.keys(window.allUsersData).length) ? window.allUsersData : ((await get(ref(db, 'users'))).val() || {});
        const channels = Object.entries(usersAll).filter(([,u]) => u.isNewsBot);
        if (channels.length === 0) { wrap.style.display = 'none'; return; }
        wrap.style.display = 'block';
        list.innerHTML = channels.slice(0, 6).map(([id, u]) => {
            const isF = window.isFollowingChannel(id);
            return `<div class="rs-channel-row" onclick="window.openProfile('${id}')">
                <img src="${u.profilePic||dA}" class="rs-channel-pic">
                <span class="rs-channel-name">${u.displayName}</span>
                <button class="rs-channel-btn"
                    style="background:${isF?'#e0e7ff':'var(--primary)'};color:${isF?'var(--primary)':'#fff'};"
                    onclick="event.stopPropagation();window.followChannel('${id}',this)">
                    ${isF ? '✓' : '+ تابع'}
                </button>
            </div>`;
        }).join('');
    } catch(e) {}
};

window.renderRSCommunities = () => {
    const wrap = document.getElementById('rsCommWrap');
    const list = document.getElementById('rsCommunityList');
    if (!wrap || !list) return;
    const mine = Object.entries(window.allCommunities || {})
        .filter(([,c]) => c.members && c.members[window.currentUser]);
    if (mine.length === 0) { wrap.style.display = 'none'; return; }
    wrap.style.display = 'block';
    list.innerHTML = mine.slice(0, 5).map(([id, c]) =>
        `<div class="rs-comm-row" onclick="window.openCommunityView('${id}')">
            <div class="rs-comm-icon"><i class="fas fa-users"></i></div>
            <span class="rs-comm-name">${c.name}</span>
        </div>`
    ).join('');
};

const videoPoster = "https://placehold.co/600x400/1e293b/ffffff?text=Video+Loading...";
const reelPoster = "https://placehold.co/300x500/1e293b/ffffff?text=Reel+Video";
const $ = (id) => document.getElementById(id);

// منع ظهور أيقونة الصورة المكسورة بحجم كبير، خصوصًا في قائمة المحادثات.
// نحافظ على أبعاد العنصر قبل استبدال المصدر بصورة افتراضية آمنة.
const brokenImageFallback = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="#e2e8f0"/><circle cx="50" cy="38" r="18" fill="#94a3b8"/><path d="M18 86c4-20 18-30 32-30s28 10 32 30" fill="#94a3b8"/></svg>'
);
document.addEventListener('error', (event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || image.dataset.imageFallback === '1') return;
    image.dataset.imageFallback = '1';
    if (image.classList.contains('avatar-small')) {
        const computed = getComputedStyle(image);
        const inUserRow = image.closest('.user-row, #friendsList, #msgRequestsList, #sidebarTopSection');
        const width = inUserRow ? 42 : (parseFloat(image.style.width) || parseFloat(computed.width) || 40);
        const height = inUserRow ? 42 : (parseFloat(image.style.height) || parseFloat(computed.height) || width);
        image.style.width = `${Math.min(Math.max(width, 24), 80)}px`;
        image.style.height = `${Math.min(Math.max(height, 24), 80)}px`;
        image.style.objectFit = 'cover';
        image.style.borderRadius = '50%';
    } else if (image.classList.contains('post-media')) {
        image.style.display = 'none';
    }
    image.src = brokenImageFallback;
}, true);

window.addEventListener('load', () => { setTimeout(() => { let il = $('initialLoader'); if (il && il.style.display !== 'none') { il.classList.add('hidden'); setTimeout(() => il.style.display = 'none', 400); } }, 4000); });
if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
const routeScrollPositions = Object.create(null);
const routeKey = () => window.location.hash || '#/';
window.saveRouteScrollPosition = () => { routeScrollPositions[routeKey()] = window.scrollY || window.pageYOffset || 0; };
window.restoreRouteScrollPosition = () => {
    const y = routeScrollPositions[routeKey()];
    if (typeof y !== 'number') return false;
    window.scrollTo({ top: y, left: 0, behavior: 'auto' });
    setTimeout(() => window.scrollTo({ top: y, left: 0, behavior: 'auto' }), 120);
    return true;
};
document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]');
    const href = link?.getAttribute('href') || '';
    if (href.startsWith('#/@') || href.startsWith('#/post/')) window.saveRouteScrollPosition?.();
}, true);
window.addEventListener('hashchange', handleRouting);
window.addEventListener('hashchange', () => { setTimeout(() => window.restoreRouteScrollPosition?.(), 40); });

// =============== نظام روابط المجتمعات الفرعية وإصلاح الرجوع ===============

// متغير لتتبع آخر صفحة قبل المجتمع
window.lastNonCommunityHash = '';

// دالة لتوليد slug صالح للرابط من اسم المجتمع
window.generateCommunitySlug = (name) => {
    return name
        .toLowerCase()
        .replace(/[^\u0621-\u064A\u0660-\u0669a-zA-Z0-9\s]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .substring(0, 50);
};

// دالة للبحث عن مجتمع بواسطة الـ slug
window.findCommunityBySlug = (slug) => {
    for (let [id, comm] of Object.entries(window.allCommunities || {})) {
        let commSlug = window.generateCommunitySlug(comm.name);
        if (commSlug === slug) {
            return { id, ...comm };
        }
    }
    return null;
};

// دالة لمشاركة رابط المجتمع
window.shareCommunityLink = (commId) => {
    let comm = window.allCommunities[commId];
    if (!comm) return;
    let slug = window.generateCommunitySlug(comm.name);
    let url = window.location.origin + window.location.pathname + '#/community/' + slug;
    
    navigator.clipboard.writeText(url).then(() => {
        if (window.showToast) window.showToast('تم نسخ الرابط', 'يمكنك مشاركة رابط المجتمع الآن', '');
    }).catch(() => {
        if (window.dlgAlert) window.dlgAlert('رابط المجتمع: ' + url, 'info', 'شارك الرابط');
    });
};

// دالة مخصصة لفتح مودال المجتمعات دون تغيير الرابط مرتين
window.openCommunitiesModalDirect = () => {
    let modal = document.getElementById('communitiesModal');
    if (!modal) return;
    
    document.querySelectorAll('.modal').forEach(m => {
        m.classList.remove('show');
    });
    
    modal.classList.add('show');
    document.body.style.overflow = 'hidden';
    if (typeof window.renderCommunitiesList === 'function') {
        window.renderCommunitiesList();
    }
};

// دالة مخصصة لفتح عرض المجتمع
window.openCommunityViewDirect = (commId) => {
    let comm = window.allCommunities[commId];
    if (!comm) return;
    
    let modal = document.getElementById('communityViewModal');
    if (!modal) return;
    
    document.getElementById('communityViewTitle').innerText = comm.name;
    document.getElementById('communityViewDesc').innerText = comm.description || '';
    
    let isAdmin = comm.admin === window.currentUser;
    let actionsHtml = `<button class="btn-secondary" onclick="window.viewCommunityMembers('${commId}')" style="margin-left:8px;"><i class="fas fa-users"></i> الأعضاء</button>`;
    if (isAdmin) {
        actionsHtml += `<button class="btn-primary" onclick="window.manageCommunityRequests('${commId}')" style="background:#f59e0b; border-color:#f59e0b; margin-left:8px;"><i class="fas fa-user-plus"></i> الطلبات</button>`;
    }
    actionsHtml += `<button class="btn-secondary" style="background:#10b981; color:#fff;" onclick="window.shareCommunityLink('${commId}')"><i class="fas fa-share-alt"></i> مشاركة</button>`;
    
    let actCont = document.getElementById('communityHeaderActions');
    if (actCont) actCont.innerHTML = actionsHtml;
    
    let communitiesModal = document.getElementById('communitiesModal');
    if (communitiesModal) communitiesModal.classList.remove('show');
    
    modal.classList.add('show');
    document.body.style.overflow = 'hidden';
    
    if (typeof window.renderCommunityFeed === 'function') {
        window.renderCommunityFeed(commId);
    }
};

// شريط تصفية اليوميات يظهر فقط في الصفحة الرئيسية وللمستخدم المسجل.
function updateFeedFilterVisibility() {
    const filter = document.getElementById('feedFilterSticky');
    if (!filter) return;
    const hash = window.location.hash;
    const isDiaryPage = hash === '' || hash === '#' || hash === '#/';
    const sidebar = document.getElementById('sidebarArea');
    const isMobileMessagesOpen = sidebar && window.innerWidth <= 768 && sidebar.classList.contains('mobile-show');
    filter.style.display = window.currentUser && isDiaryPage && !isMobileMessagesOpen ? 'flex' : 'none';
}

// دالة routing الرئيسية
function handleRouting() {
    let hash = window.location.hash;
    updateFeedFilterVisibility();
    if (hash !== '#/wallet') window.closeWalletPageDirect?.();
    if (hash !== '#/account') window.closeFullMenuDirect?.();

    // إغلاق نافذة البروفايل المحسّنة قبل أي توجيه آخر لمنع تعارض الطبقات (z-index)
    // هذا يحل مشكلة عدم عمل اللايك/التعليق/أزرار النافبار عند فتح صفحة أخرى من داخل البروفايل
    if (!hash.startsWith('#/@')) {
        let pme = document.getElementById('profileModalEnhanced');
        if (pme) {
            pme.classList.remove('show');
            pme.remove();
            window.currentProfileUser = null;
            window.currentProfileData = null;
            if (!hash.startsWith('#/post/')) document.body.style.overflow = 'auto';
        }
    }
    
    // تتبع آخر صفحة ليست مجتمع
    if (!hash.startsWith('#/community/') && hash !== '#/communities') {
        window.lastNonCommunityHash = hash;
    }

    // إغلاق صفحة الرسائل (نسخة الكمبيوتر) وإيقاف المستمعين عند مغادرتها
    if (hash !== '#/messages') {
        let mpm = $('messagesPageModal');
        if (mpm && mpm.classList.contains('show')) {
            mpm.classList.remove('show');
            document.body.style.overflow = 'auto';
            if (window.mpChatUnsubscribe) { window.mpChatUnsubscribe(); window.mpChatUnsubscribe = null; }
            if (window.mpTypingUnsubscribe) { window.mpTypingUnsubscribe(); window.mpTypingUnsubscribe = null; }
        }
        document.body.classList.remove('messages-route-open');
    } else {
        const sidebar = $('sidebarArea');
        if (sidebar) sidebar.classList.remove('mobile-show');
    }
    
    // معالج صفحة حسابي المستقلة (#/account)
    if (hash === '#/account') {
        if (!window.currentUser) { window.location.hash = '#/login'; return; }
        document.querySelectorAll('.modal').forEach(m => m.classList.remove('show'));
        window.openFullMenuDirect?.();
        return;
    }

    // معالج صفحة المحفظة المستقلة
    if (hash === '#/wallet') {
        if (!window.currentUser) { window.location.hash = '#/login'; return; }
        document.querySelectorAll('.modal').forEach(m => m.classList.remove('show'));
        window.openWalletPageDirect?.();
        return;
    }

    // معالج صفحة المجتمع
    if (hash.startsWith('#/community/')) {
        let slug = decodeURIComponent(hash.replace('#/community/', ''));
        let community = window.findCommunityBySlug(slug);
        if (community) {
            document.querySelectorAll('.modal').forEach(m => {
                m.classList.remove('show');
            });
            document.body.style.overflow = 'hidden';
            window.currentCommunityId = community.id;
            window.openCommunityViewDirect(community.id);
            return;
        } else {
            if (window.dlgAlert) window.dlgAlert('المجتمع غير موجود', 'warning', 'عذراً');
            window.location.hash = '#/communities';
            return;
        }
    }
    
    // معالج صفحة قائمة المجتمعات
    if (hash === '#/communities') {
        window.openCommunitiesModalDirect();
        return;
    }
    
    // معالج صفحة تسجيل الدخول
    let lw = $('loginModal');
    let isPublicPage = hash.startsWith('#/post/') || hash.startsWith('#/@');
    if (window.currentUser && hash === '#/login') {
        window.location.replace('#/');
        return;
    }
    if (hash === '#/login' || (!window.currentUser && (hash === '' || hash === '#'))) { 
        if(lw) { 
            let s = $('hideLoginStyle'); 
            if(s) s.remove(); 
            lw.style.display = 'flex'; 
            setTimeout(() => { 
                lw.style.opacity = '1'; 
                lw.style.pointerEvents = 'auto'; 
            }, 10); 
        } 
        let cb = $('loginModalCloseBtn'); 
        if(cb) cb.style.display = 'none'; 
        let gb = $('guestBrowseBtn'); 
        if(gb) gb.style.display = 'none'; 
        window.toggleLoginMode('login'); 
    } else { 
        if(lw) { 
            lw.style.opacity = '0'; 
            lw.style.pointerEvents = 'none'; 
            if (isPublicPage) lw.style.display = 'none'; 
            setTimeout(() => { 
                if(window.location.hash !== '#/login' && window.location.hash !== '') 
                    lw.style.display = 'none'; 
            }, 400); 
        } 
    }
    
    if(hash === '' || hash === '#/') { 
        if(!window.currentUser) return window.location.replace('#/login'); 
        document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show'));
        if (typeof window.stopAllReelsVideos === 'function') window.stopAllReelsVideos();
        document.body.style.overflow = '';
        document.documentElement.style.overflow = '';
        window.syncPageScrollLock?.();
        if (!window.restoreRouteScrollPosition?.()) window.scrollTo({top:0, behavior:'auto'}); 
    } 
    else if(hash.startsWith('#/@')) {
        let user = decodeURIComponent(hash.replace('#/@', ''));
        if (window.openProfileLogic) window.openProfileLogic(user);
    }
    else if(hash.startsWith('#/post/')) {
        let postId = decodeURIComponent(hash.replace('#/post/', ''));
        if (window.openPostLogic) window.openPostLogic(postId);
    }
    // share يُعالج الآن مباشرة بدون hash
    else if(hash === '#/requests') {
        if (window.openRequestsLogic) window.openRequestsLogic();
    }
    else if(hash === '#/stats') {
        if (window.openStatsLogic) window.openStatsLogic();
    }
    else if(hash === '#/edit-profile') {
        if (window.openEditProfileLogic) window.openEditProfileLogic();
    }
    else if(hash === '#/reels') {
        if (window.openReelsLogic) window.openReelsLogic(window.currentReelIdx || 0);
    }
    else if(hash === '#/messages') {
        if (window.openMessagesLogic) window.openMessagesLogic();
    }
}

// تعديل دوال فتح وإغلاق المودالات
window.openCommunityView = (commId) => {
    let comm = window.allCommunities[commId];
    if (comm) {
        window.saveRouteScrollPosition?.();
        let slug = window.generateCommunitySlug(comm.name);
        if (window.location.hash !== '#/community/' + slug) {
            window.location.hash = '#/community/' + slug;
        } else {
            window.openCommunityViewDirect(commId);
        }
    }
};

window.openCommunitiesModal = () => {
    window.saveRouteScrollPosition?.();
    if (window.location.hash !== '#/communities') {
        window.location.hash = '#/communities';
    } else {
        window.openCommunitiesModalDirect();
    }
};

// إصلاح دالة closeModal
const originalCloseModal = window.closeModal;
window.closeModal = (id) => {
    let modal = document.getElementById(id);
    if (!modal) return;
    
    if (id === 'communityViewModal') {
        modal.classList.remove('show');
        document.body.style.overflow = 'auto';
        if (window.lastNonCommunityHash && window.lastNonCommunityHash !== '#/community/') {
            window.location.hash = window.lastNonCommunityHash;
            window.lastNonCommunityHash = '';
        } else {
            window.location.hash = '#/communities';
        }
    } 
    else if (id === 'communitiesModal') {
        modal.classList.remove('show');
        document.body.style.overflow = 'auto';
        if (window.lastNonCommunityHash && window.lastNonCommunityHash !== '#/communities') {
            window.location.hash = window.lastNonCommunityHash;
            window.lastNonCommunityHash = '';
        } else if (window.currentUser) {
            window.location.hash = '';
        } else {
            window.location.hash = '#/login';
        }
    }
    else if (id === 'profileModalEnhanced') {
        modal.classList.remove('show');
        document.body.style.overflow = 'auto';
        window.currentProfileUser = null;
        window.currentProfileData = null;
        setTimeout(() => modal.remove(), 300);
        if (window.history.length > 2 && window.location.hash !== '') {
            window.history.back();
        } else {
            window.location.hash = '';
        }
        return;
    }
    else {
        if (originalCloseModal) {
            originalCloseModal(id);
        } else {
            modal.classList.remove('show');
            document.body.style.overflow = 'auto';
            if (window.history.length > 2 && window.location.hash !== '') {
                window.history.back();
            } else {
                window.location.hash = '';
            }
        }
    }
};

// إضافة مستمع لحدث popstate (الرجوع للخلف)
window.addEventListener('popstate', () => {
    // لو شاشة عرض الصورة/الفيديو مفتوحة، زر الرجوع من الهاتف يقفلها فقط ويرجع لنفس المنشور
    if (document.getElementById('fbMediaViewer')) {
        window.closeMediaViewer(true);
        return;
    }
    let hash = window.location.hash;
    
    if (!hash || hash === '#/' || hash === '') {
        document.querySelectorAll('.modal').forEach(m => {
            m.classList.remove('show');
        });
        document.body.style.overflow = 'auto';
        if (window.currentUser && window.goHome) {
            window.goHome();
        }
    }
    else if (hash.startsWith('#/community/') && !document.getElementById('communityViewModal')?.classList.contains('show')) {
        handleRouting();
    }
    else if (hash === '#/communities' && !document.getElementById('communitiesModal')?.classList.contains('show')) {
        handleRouting();
    }
    else {
        // المسارات المستقلة مثل الرسائل وطلبات المتابعة تحتاج إعادة التوجيه بعد رجوع الهاتف.
        handleRouting();
    }
});

window.openProfile = (u) => { window.saveRouteScrollPosition?.(); window.location.hash = '#/@' + u; }; 
window.openPostModal = (id) => { window.saveRouteScrollPosition?.(); window.location.hash = '#/post/' + id; }; 
window.openShareModal = (id) => {
    if(!window.currentUser) return window.showRegisterModal();
    let p = window.postCache[id] || window.allPosts.find(x => x.id === id);
    if(p) {
        window._showSharePopup(id, p);
    } else {
        get(ref(db, `posts/${id}`)).then(s => {
            if(s.exists()) { let post=s.val(); post.id=id; window.postCache[id]=post; window.allPosts.push(post); window._showSharePopup(id, post); }
        });
    }
};

window._showSharePopup = (id, p) => {
    const dA = 'avatar-male.jpg';
    // تحديث avatar
    let av = document.getElementById('myShareAvatar');
    if(av) av.src = window.allUsersData[window.currentUser]?.profilePic || dA;
    // تحديث hidden input
    let pi = document.getElementById('sharePostId');
    if(pi) pi.value = id;
    // تفريغ caption
    let cap = document.getElementById('shareCaption');
    if(cap) cap.value = '';
    // بناء المعاينة
    let oa = p.isShare ? p.sharedData?.author : p.author;
    let ot = p.isShare ? p.sharedData?.text : p.text;
    let oi = p.isShare ? p.sharedData?.image : p.image;
    let ov = p.isShare ? p.sharedData?.video : p.video;
    let ap = window.allUsersData[oa]?.profilePic || dA;
    let dn = window.getDisplayName(oa);
    let prev = document.getElementById('sharePreview');
    if(prev) prev.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
            <img src="${ap}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;">
            <strong style="font-size:13px;color:#0f172a;">${dn}</strong>
        </div>
        ${ot ? `<div style="font-size:14px;color:#374151;margin-bottom:8px;line-height:1.6;">${window.formatMentions(ot)}</div>` : ''}
        ${oi ? `<img src="${oi}" style="width:100%;max-height:160px;object-fit:cover;border-radius:8px;">` : ''}
        ${ov ? `<video src="${ov}" style="width:100%;max-height:160px;border-radius:8px;background:#000;" controls></video>` : ''}`;
    // إظهار الـ overlay
    let overlay = document.getElementById('shareOverlay');
    let box = document.getElementById('sharePopupBox');
    if(overlay) { overlay.style.display = 'flex'; setTimeout(() => { if(box) box.style.transform = 'scale(1) translateY(0)'; }, 10); }
    document.body.style.overflow = 'hidden';
    setTimeout(() => { if(cap) cap.focus(); }, 300);
};

window.closeSharePopup = () => {
    let overlay = document.getElementById('shareOverlay');
    let box = document.getElementById('sharePopupBox');
    if(box) box.style.transform = 'scale(0.9) translateY(20px)';
    setTimeout(() => { if(overlay) overlay.style.display = 'none'; document.body.style.overflow = 'auto'; }, 220);
};
window.openRequestsModal = () => { if(!window.currentUser) return window.showRegisterModal(); window.saveRouteScrollPosition?.(); window.location.hash = '#/requests'; }; 
window.openAdminStats = () => { window.saveRouteScrollPosition?.(); window.location.hash = '#/stats'; }; 
window.openEditProfileModal = () => { window.saveRouteScrollPosition?.(); window.location.hash = '#/edit-profile'; }; 
window.openReelsViewer = (idx) => { if(!window.currentUser) return window.showRegisterModal(); window.saveRouteScrollPosition?.(); window.currentReelIdx = idx; window.location.hash = '#/reels'; };
window.stopAllReelsVideos = () => {
    try { if (reelsObserver) reelsObserver.disconnect(); } catch (_) {}
    const area = document.getElementById('reelsScrollArea');
    if (area) {
        area.querySelectorAll('video').forEach(v => { try { v.pause(); v.muted = true; v.currentTime = 0; } catch (_) {} });
        area.innerHTML = '';
    }
};
window.closeReelsViewer = () => { window.stopAllReelsVideos(); window.location.hash = ''; let m = $('reelsViewerModal'); if(m) m.classList.remove('show'); document.body.style.overflow = 'auto'; };

/* ═══ صور التعليقات: اليوميات والبروفايل والمجتمعات والنافذة ═══
 * التعليق: { author, text, image?, timestamp }. تُضغط الصورة (حتى 1280px) وتُرفع عبر مركز الرفع الحالي. */
window.cmtImgHTML = (url) => {
    if (!url || !/^https?:\/\//i.test(url)) return '';
    return `<img class="cmt-img" src="${String(url).replace(/"/g, '&quot;')}" loading="lazy" alt="صورة" onclick="event.stopPropagation();window.openCommentImage(this.src)" onerror="this.style.display='none'">`;
};
/* ═══ تحميل أي صورة/ملف وسائط بصيغة JPG أو PNG حقيقية على الهاتف أو الكمبيوتر ═══ */
window.downloadMediaFile = async (rawUrl, baseName = 'mogtam3-photo') => {
    if (!rawUrl) return;
    let fullUrl = String(rawUrl).trim();
    try { fullUrl = new URL(fullUrl, window.location.href).href; } catch (_) {}
    const safeBase = String(baseName || 'mogtam3-photo').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 64) || 'mogtam3-photo';
    const workerBase = (window.PUSH_WORKER_URL || 'https://mogtam3-push.tarek-hammam-print.workers.dev').replace(/\/$/, '');
    const dlProxyUrl = `${workerBase}/media/download/${encodeURIComponent(safeBase + '.jpg')}?url=${encodeURIComponent(fullUrl)}&name=${encodeURIComponent(safeBase)}`;

    // 1) تطبيق الأندرويد الأصلي (Capacitor): فتح رابط التحميل الخارجي بصيغة .jpg حقيقية (Magic Bytes + Content-Disposition: attachment)
    if (window.isNativeAndroidApp && window.isNativeAndroidApp()) {
        window.showToast?.('جاري التحميل', 'يتم حفظ الصورة على هاتفك...', 'icons/icon-192.png');
        try {
            window.open(dlProxyUrl, '_blank', 'noopener');
        } catch (_) {
            window.location.href = dlProxyUrl;
        }
        return;
    }

    // 2) متصفح الكمبيوتر أو الهاتف: جلب البايتات + اكتشاف الصيغة الحقيقية (JPG / PNG) + تحويل WebP إلى JPG
    window.showToast?.('جاري التحميل', 'يتم تجهيز الصورة للحفظ...', 'icons/icon-192.png');
    try {
        let res = null;
        try {
            const r1 = await fetch(dlProxyUrl, { mode: 'cors' });
            if (r1 && r1.ok) res = r1;
        } catch (_) {}
        if (!res) {
            const r2 = await fetch(fullUrl, { mode: 'cors' });
            if (r2 && r2.ok) res = r2;
        }
        if (!res) throw new Error('fetch-failed');

        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let mime = 'image/jpeg';
        let ext = 'jpg';
        if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
            mime = 'image/jpeg'; ext = 'jpg';
        } else if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
            mime = 'image/png'; ext = 'png';
        } else if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
            mime = 'image/gif'; ext = 'gif';
        } else if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
            mime = 'image/webp'; ext = 'webp';
        } else if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
            mime = 'video/mp4'; ext = 'mp4';
        }

        let finalBlob = new Blob([buf], { type: mime });
        // إذا كانت الصورة بصيغة WebP نحولها تلقائياً إلى JPG قياسية لتفتح في كل الأجهزة والبرامج
        if (mime === 'image/webp') {
            try {
                const bmp = await createImageBitmap(finalBlob);
                const cv = document.createElement('canvas');
                cv.width = bmp.width;
                cv.height = bmp.height;
                const ctx = cv.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, cv.width, cv.height);
                ctx.drawImage(bmp, 0, 0);
                const jpgBlob = await new Promise(resolve => cv.toBlob(resolve, 'image/jpeg', 0.94));
                if (jpgBlob) {
                    finalBlob = jpgBlob;
                    mime = 'image/jpeg';
                    ext = 'jpg';
                }
            } catch (_) {}
        }

        const fileName = `${safeBase}.${ext}`;
        const blobUrl = URL.createObjectURL(finalBlob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            a.remove();
            URL.revokeObjectURL(blobUrl);
        }, 2500);
        window.showToast?.('تم التحميل ✅', `تم حفظ الصورة بصيغة ${ext.toUpperCase()} بنجاح`, 'icons/icon-192.png');
    } catch (_) {
        const a = document.createElement('a');
        a.href = dlProxyUrl;
        a.target = '_blank';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 500);
    }
};

window.openCommentImage = (src) => {
    const safeSrc = String(src || '').replace(/"/g, '&quot;');
    const z = document.createElement('div');
    z.id = 'cmtImgLightbox';
    z.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.94);z-index:2147483647;display:flex;align-items:center;justify-content:center;cursor:zoom-out;padding:56px 12px 16px';
    z.innerHTML = `<div class="cmt-img-lb-bar">
        <button type="button" onclick="event.stopPropagation();window.downloadMediaFile('${safeSrc.replace(/'/g, "\\'")}', 'mogtam3-comment-'+Date.now())" title="تحميل الصورة"><i class="fas fa-download"></i> تحميل</button>
        <button type="button" class="cmt-lb-close" onclick="event.stopPropagation();document.getElementById('cmtImgLightbox')?.remove()" title="إغلاق"><i class="fas fa-times"></i></button>
    </div>
    <img src="${safeSrc}" style="max-width:100%;max-height:100%;object-fit:contain;border-radius:8px" onclick="event.stopPropagation()">`;
    z.onclick = (e) => { if (e.target === z) z.remove(); };
    document.body.appendChild(z);
};
window.cmtPick = (input) => {
    const f = input.files && input.files[0]; input.value = ''; if (!f) return;
    if (!/^image\//.test(f.type)) return window.dlgAlert?.('اختر صورة فقط.', 'warning', 'ملف غير مدعوم');
    if (f.size > 15 * 1048576) return window.dlgAlert?.('حجم الصورة أكبر من 15 ميجابايت.', 'warning', 'صورة كبيرة');
    const area = input.closest('[data-cmt-area]'); if (!area) return;
    area._cmtFile = f;
    const prev = area.querySelector('.cmt-prev'); if (!prev) return;
    prev.innerHTML = `<div class="cmt-thumb"><img src="${URL.createObjectURL(f)}"><button type="button" title="إزالة" onclick="window.cmtClear(this.closest('[data-cmt-area]'))"><i class="fas fa-times"></i></button></div>`;
    prev.classList.add('on');
};
window.cmtClear = (area) => {
    if (!area) return; area._cmtFile = null;
    const prev = area.querySelector('.cmt-prev'); if (prev) { prev.innerHTML = ''; prev.classList.remove('on'); }
};
window.cmtPrepare = (file) => new Promise((res) => {
    if (!/^image\/(jpe?g|png|webp)$/.test(file.type) || file.size < 300 * 1024) return res(file);   // GIF والصغيرة تُرفع كما هي
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
        const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => { URL.revokeObjectURL(url); res(b && b.size < file.size ? new File([b], 'comment.jpg', { type: 'image/jpeg' }) : file); }, 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); res(file); };
    img.src = url;
});
window.cmtUpload = async (file) => window.uploadToCloudinary(await window.cmtPrepare(file), 'image');
window.cmtAttachHTML = () => `<label class="cmt-attach" title="إرفاق صورة"><i class="far fa-image"></i><input type="file" accept="image/*" style="display:none" onchange="window.cmtPick(this)"></label>`;

// الضغط على شعار «مجتمعنا» (حاسوب) أو زر الرئيسية (هاتف): عودة فورية وسلسة بدون تعليق
let _refreshHomeInFlight = false;
let _lastRefreshHomeAt = 0;
window.refreshHome = (force = false) => {
    try {
        if (window.RichComposer?.stopAllMedia) window.RichComposer.stopAllMedia();
        if (typeof window.stopAllReelsVideos === 'function') window.stopAllReelsVideos();
        document.getElementById('fbMediaViewer')?.remove();
        document.getElementById('profileModalEnhanced')?.remove();
        document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show'));
        if (typeof window.closeWalletPageDirect === 'function') window.closeWalletPageDirect();
        if (typeof window.closeFullMenuDirect === 'function') window.closeFullMenuDirect();
        document.body.classList.remove('messages-route-open');
        document.body.style.overflow = 'auto';
        document.documentElement.style.overflow = '';
        window.currentProfileUser = null;
        window.currentProfileData = null;

        const wasOtherRoute = window.location.hash && window.location.hash !== '#' && window.location.hash !== '#/';
        try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
        if (typeof window.goHome === 'function') window.goHome();
        if (typeof updateFeedFilterVisibility === 'function') updateFeedFilterVisibility();
        window.scrollTo({ top: 0, behavior: 'smooth' });

        // تحديث خفيف في الخلفية بدون تجميد الواجهة (وعند السحب للتحديث يتم إجبار التحديث فوراً)
        const now = Date.now();
        if (!window.currentUser || _refreshHomeInFlight || (!force && now - _lastRefreshHomeAt < 10000 && !wasOtherRoute)) {
            return Promise.resolve(false);
        }
        _refreshHomeInFlight = true;
        _lastRefreshHomeAt = now;

        const oldTopPost = window.allPosts?.[0]?.id || '';
        const oldTopNews = window.allNewsPosts?.[0]?.id || '';
        const withTimeout = (p, ms = 5000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

        return Promise.all([
            withTimeout(get(query(ref(db, 'posts'), orderByChild('timestamp'), limitToLast(40)))),
            withTimeout(get(query(ref(db, 'newsPosts'), orderByChild('timestamp'), limitToLast(40))))
        ]).then(([pSnap, nSnap]) => {
            let changed = false;
            if (pSnap && pSnap.exists()) {
                const l = [];
                pSnap.forEach(c => { const p = c.val(); if (!p || c.key.startsWith('pm_') || !p.author) return; p.id = c.key; window.postCache[p.id] = p; if (!p.isNewsBot) l.push(p); });
                l.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
                if ((l[0]?.id || '') !== oldTopPost || l.length !== (window.allPosts?.length || 0)) changed = true;
                window.allPosts = l;
                window.renderedPostIds = new Set(l.map(p => p.id));
            }
            if (nSnap && nSnap.exists()) {
                const nl = [];
                nSnap.forEach(c => { const p = c.val(); p.id = c.key; p.channelId = p.channelId || p.author; window.postCache[p.id] = p; nl.push(p); });
                nl.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
                if ((nl[0]?.id || '') !== oldTopNews || nl.length !== (window.allNewsPosts?.length || 0)) changed = true;
                window.allNewsPosts = nl;
                window.renderedNewsIds = new Set(nl.map(p => p.id));
            }
            const npb = $('newPostsBtn'); if (npb) npb.style.display = 'none';
            if (force && typeof window._refreshSeenFeedSnapshot === 'function') window._refreshSeenFeedSnapshot();
            if (changed || force) {
                const pf = document.getElementById('postsFeed');
                if (pf) pf.dataset.renderedIds = '';
                window.feedLim = 5;
                renderFeed();
                if (typeof window.renderReelsStrip === 'function') window.renderReelsStrip();
            }
            return true;
        }).catch(() => false).finally(() => {
            _refreshHomeInFlight = false;
        });
    } catch (e) {
        _refreshHomeInFlight = false;
        console.error('refreshHome error:', e);
        return Promise.resolve(false);
    }
};

// ─── سحب الصفحة لأسفل للتحديث (مثل فيسبوك) ───
(function initPullToRefresh() {
    if (window._ptrInitialized) return;
    window._ptrInitialized = true;
    const THRESHOLD = 68;
    const MAX_PULL = 110;
    let startY = 0, startX = 0, pulling = false, refreshing = false, readySent = false, pullDist = 0;

    function getIndicator() {
        let el = document.getElementById('ptrIndicator');
        if (!el) {
            el = document.createElement('div');
            el.id = 'ptrIndicator';
            el.innerHTML = '<span class="ptr-circle"><i class="fas fa-arrow-down"></i></span><span class="ptr-label">اسحب للتحديث</span>';
            document.body.appendChild(el);
        }
        return el;
    }

    function canStartPull(target) {
        if (refreshing) return false;
        if ((window.scrollY || document.documentElement.scrollTop || 0) > 2) return false;
        if (document.body.classList.contains('messages-route-open')) return false;
        if (document.querySelector('.modal.show, .modal-overlay.show, .reels-viewer-overlay.open, #fullMenuOverlay.open, #fbMediaViewer, #profileModalEnhanced.show')) return false;
        if (target && target.closest && target.closest('.reels-strip-track, .news-channels-scroll, .chat-messages, input, textarea, [contenteditable="true"]')) return false;
        return true;
    }

    document.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        if (!canStartPull(e.target)) { pulling = false; return; }
        startY = e.touches[0].clientY;
        startX = e.touches[0].clientX;
        pullDist = 0;
        readySent = false;
        pulling = true;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
        if (!pulling || refreshing || !e.touches || e.touches.length !== 1) return;
        const dy = e.touches[0].clientY - startY;
        const dx = Math.abs(e.touches[0].clientX - startX);
        if (dy <= 6 || (dx > dy && pullDist === 0)) {
            if (dy < 0) pulling = false;
            return;
        }
        if ((window.scrollY || document.documentElement.scrollTop || 0) > 2) {
            pulling = false;
            return;
        }
        pullDist = Math.min(MAX_PULL, dy * 0.55);
        const el = getIndicator();
        el.classList.add('ptr-dragging');
        el.classList.remove('ptr-refreshing');
        const ratio = Math.min(1, pullDist / THRESHOLD);
        el.style.opacity = String(Math.min(1, ratio * 1.15));
        el.style.transform = `translate(-50%, ${-56 + pullDist}px) scale(${0.86 + ratio * 0.14})`;
        const icon = el.querySelector('.ptr-circle i');
        const lbl = el.querySelector('.ptr-label');
        if (pullDist >= THRESHOLD) {
            el.classList.add('ptr-ready');
            if (icon) { icon.className = 'fas fa-sync-alt'; icon.style.transform = 'rotate(180deg)'; }
            if (lbl) lbl.textContent = 'أفلت للتحديث';
            if (!readySent) { readySent = true; try { navigator.vibrate?.(12); } catch (_) {} }
        } else {
            el.classList.remove('ptr-ready');
            if (icon) { icon.className = 'fas fa-arrow-down'; icon.style.transform = `rotate(${Math.round(ratio * 180)}deg)`; }
            if (lbl) lbl.textContent = 'اسحب للتحديث';
        }
    }, { passive: true });

    function resetIndicator(el) {
        if (!el) return;
        el.classList.remove('ptr-dragging', 'ptr-ready', 'ptr-refreshing');
        el.style.opacity = '0';
        el.style.transform = 'translate(-50%, -64px) scale(0.85)';
        const icon = el.querySelector('.ptr-circle i');
        if (icon) icon.style.transform = '';
    }

    document.addEventListener('touchend', () => {
        if (!pulling) return;
        pulling = false;
        const el = document.getElementById('ptrIndicator');
        if (!el) return;
        el.classList.remove('ptr-dragging');
        if (pullDist >= THRESHOLD && !refreshing) {
            refreshing = true;
            el.classList.add('ptr-refreshing');
            el.classList.remove('ptr-ready');
            el.style.opacity = '1';
            el.style.transform = 'translate(-50%, 10px) scale(1)';
            const icon = el.querySelector('.ptr-circle i');
            const lbl = el.querySelector('.ptr-label');
            if (icon) { icon.className = 'fas fa-sync-alt'; icon.style.transform = ''; }
            if (lbl) lbl.textContent = 'جاري التحديث...';
            Promise.resolve(window.refreshHome?.(true)).finally(() => {
                if (lbl) lbl.textContent = 'تم التحديث ✓';
                if (icon) icon.className = 'fas fa-check';
                el.classList.remove('ptr-refreshing');
                setTimeout(() => {
                    resetIndicator(el);
                    refreshing = false;
                }, 550);
            });
        } else {
            resetIndicator(el);
        }
        pullDist = 0;
    }, { passive: true });
    document.addEventListener('touchcancel', () => {
        pulling = false;
        pullDist = 0;
        resetIndicator(document.getElementById('ptrIndicator'));
    }, { passive: true });
})();

// ─── تحديث وتجديد تلقائي ذكي للمنشورات كل فترة (مثل فيسبوك) ───
(function initSmartAutoFeedRefresh() {
    if (window._autoFeedRefreshInit) return;
    window._autoFeedRefreshInit = true;
    const INTERVAL_MS = 5 * 60 * 1000;      // كل 5 دقائق أثناء البقاء في الصفحة
    const RETURN_AWAY_MS = 3 * 60 * 1000;   // أو عند الرجوع للتطبيق بعد غياب 3 دقائق
    let lastHiddenAt = 0;

    function isSafeToAutoRefresh() {
        if (!window.currentUser || document.hidden) return false;
        const hash = window.location.hash || '';
        if (hash && hash !== '#' && hash !== '#/') return false;
        if (document.body.classList.contains('messages-route-open')) return false;
        if (document.querySelector('.modal.show, .modal-overlay.show, .reels-viewer-overlay.open, #fullMenuOverlay.open, #fbMediaViewer, #profileModalEnhanced.show, #chatBox.show')) return false;
        const ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return false;
        const playingVid = [...document.querySelectorAll('#postsFeed video')].some(v => !v.paused && !v.ended);
        if (playingVid) return false;
        return true;
    }

    function runAutoRotate() {
        if (!isSafeToAutoRefresh()) return;
        const y = window.scrollY || document.documentElement.scrollTop || 0;
        // لو المستخدم نازل لتحت بيقرأ: أظهر زر "منشورات جديدة" بدل سحبه لأعلى فجأة
        if (y >= 220) {
            const nb = $('newPostsBtn');
            if (nb && nb.style.display === 'none') {
                nb.innerHTML = `<i class='fas fa-sync-alt'></i> منشورات متجددة`;
                nb.style.display = 'flex';
            }
            return;
        }
        window.renderedPostIds = new Set((window.allPosts || []).map(p => p.id));
        window.renderedNewsIds = new Set((window.allNewsPosts || []).map(p => p.id));
        window._refreshSeenFeedSnapshot?.();
        window.feedLim = 5;
        const pf = document.getElementById('postsFeed');
        if (pf) pf.dataset.renderedIds = '';
        if (typeof renderFeed === 'function') renderFeed();
        const nb = $('newPostsBtn');
        if (nb) nb.style.display = 'none';
    }

    setInterval(runAutoRotate, INTERVAL_MS);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            lastHiddenAt = Date.now();
        } else if (lastHiddenAt && (Date.now() - lastHiddenAt) >= RETURN_AWAY_MS) {
            setTimeout(runAutoRotate, 800);
        }
    });
})();
window.goHome = () => {
    if(!window.currentUser) { window.location.replace('#/login'); return; }
    document.body.classList.remove('messages-route-open');
    document.body.style.overflow = 'auto';
    if (window.location.hash && window.location.hash !== '#' && window.location.hash !== '#/') {
        try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { window.location.hash = ''; }
    }
    window.scrollTo({top:0, behavior:'smooth'});
    $('chatBox')?.classList.remove('show');
    const fc = $('floatingChat'); if (fc) fc.style.display = 'none';
    if(window.chatUnsubscribe){ window.chatUnsubscribe(); window.chatUnsubscribe=null; }
    window.currentChatTarget = null; window.isChatBoxVisible = false;
    window.closeNotifPanel?.();
    ['userMenuDropdown','mobileUserMenuDropdown'].forEach(x => { let e=$(x); if(e) e.style.display='none'; });
    let sb = $('sidebarArea'); if(sb) sb.classList.remove('mobile-show');
    const gs = $('globalSearch'); if (gs) gs.value = '';
    const sr = $('searchResults'); if (sr) sr.style.display = 'none';
    const csi = $('chatSearchInput'); if (csi) csi.value = '';
    const csb = $('chatSearchBox'); if (csb) csb.style.display = 'none';
    const fl = $('friendsList'); if (fl) fl.style.display = 'block';
    let rl=$('msgRequestsList'); if(rl&&rl.innerHTML!=='') { const mrh = $('msgRequestsHeader'); if (mrh) mrh.style.display='block'; rl.style.display='block'; }
    window.renderedPostIds = new Set((window.allPosts || []).map(p => p.id));
    const npb = $('newPostsBtn'); if (npb) npb.style.display = 'none';
    window.feedLim = 5;
    renderFeed();
};

window.compressImageWebP = (fileOrBlob) => new Promise((resolve) => {
  try {
    if (!fileOrBlob || !/^image\/(jpe?g|png|webp)$/i.test(fileOrBlob.type || '') || (fileOrBlob.size || 0) < 180 * 1024) {
      return resolve(fileOrBlob);
    }
    const img = new Image();
    const url = URL.createObjectURL(fileOrBlob);
    img.onload = () => {
      try {
        const k = Math.min(1, 1280 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k));
        c.height = Math.max(1, Math.round(img.height * k));
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => {
          URL.revokeObjectURL(url);
          if (b && b.size < fileOrBlob.size) {
            const ext = b.type === 'image/webp' ? 'webp' : 'jpg';
            resolve(new File([b], `photo.${ext}`, { type: b.type }));
          } else {
            resolve(fileOrBlob);
          }
        }, 'image/webp', 0.82);
      } catch (_) { URL.revokeObjectURL(url); resolve(fileOrBlob); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(fileOrBlob); };
    img.src = url;
  } catch (_) { resolve(fileOrBlob); }
});

function _dataUrlToFile(dataUrl) {
  const parts = String(dataUrl).split(',');
  const mimeMatch = parts[0].match(/data:([^;]+);/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const ext = mime.includes('png') ? 'png' : (mime.includes('webp') ? 'webp' : 'jpg');
  const bin = atob(parts[1] || '');
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new File([u8], `photo.${ext}`, { type: mime });
}

function _reencodeImageJpeg(fileOrBlob, maxDim = 1280) {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(fileOrBlob);
      const img = new Image();
      img.onload = () => {
        try {
          const r = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * r));
          c.height = Math.max(1, Math.round(img.height * r));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((b) => {
            URL.revokeObjectURL(url);
            resolve(b ? new File([b], 'photo.jpg', { type: 'image/jpeg' }) : fileOrBlob);
          }, 'image/jpeg', 0.86);
        } catch (_) { URL.revokeObjectURL(url); resolve(fileOrBlob); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(fileOrBlob); };
      img.src = url;
    } catch (_) { resolve(fileOrBlob); }
  });
}

window.uploadToCloudinary = (file, type, onProgress, bucket) => {
  const sendOne = (blobOrFile, mediaType) => new Promise((resolve, reject) => {
    const fd = new FormData();
    const fallbackName = mediaType === 'video' ? 'video.mp4' : ((blobOrFile?.type || '').includes('webp') ? 'photo.webp' : 'photo.jpg');
    const fileName = (blobOrFile && blobOrFile.name) ? blobOrFile.name : fallbackName;
    fd.append('file', blobOrFile, fileName);
    fd.append('type', mediaType);
    fd.append('user_id', window.currentUser || 'guest');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', window.MEDIA_WORKER_URL + '/upload');
    xhr.upload.onprogress = e => { if (onProgress && e.lengthComputable) onProgress(Math.round(e.loaded/e.total*100)); };
    xhr.onload = () => {
      try {
        const d = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300 && (d.secure_url || d.file_id)) {
          if (d.file_id) {
            window._lastFileId = d.file_id;
            window._lastProxyUrl = window.MEDIA_WORKER_URL + '/media/' + d.file_id;
          }
          const finalUrl = d.file_id
            ? (window.MEDIA_WORKER_URL + '/media/' + d.file_id)
            : d.secure_url;
          resolve(finalUrl);
        } else reject(new Error(d.error || ('HTTP ' + xhr.status)));
      } catch(e) { reject(e); }
    };
    xhr.onerror = () => reject(new Error('فشل الاتصال بالخادم'));
    xhr.send(fd);
  });

  return (async () => {
    let uploadFile = file;
    if (typeof file === 'string' && file.startsWith('data:')) {
      uploadFile = _dataUrlToFile(file);
    }
    const mediaType = (type === 'video' || type === 'reel') ? 'video' : 'image';
    if (mediaType === 'image') {
      const compressed = await window.compressImageWebP(uploadFile);
      try {
        return await sendOne(compressed, mediaType);
      } catch (firstErr) {
        // إعادة محاولة تلقائية بصيغة JPEG مضمونة في حال رفض WebP
        const jpgFile = await _reencodeImageJpeg(uploadFile);
        return await sendOne(jpgFile, mediaType);
      }
    }
    return await sendOne(uploadFile, mediaType);
  })();
};
window.pauseAllOtherVideos = (activeVideo = null) => {
    const reelsOpen = !!document.getElementById('reelsViewerModal')?.classList.contains('show');
    document.querySelectorAll('video').forEach(v => {
        if (v === activeVideo) return;
        const inReelsViewer = !!v.closest('#reelsScrollArea');
        if (inReelsViewer || reelsOpen || !v.muted) {
            try { v.muted = true; if (!v.paused) v.pause(); } catch (_) {}
        }
    });
};
document.addEventListener('play', (e) => {
    const v = e.target;
    if (v && v.tagName === 'VIDEO' && !v.muted) window.pauseAllOtherVideos(v);
}, true);
document.addEventListener('volumechange', (e) => {
    const v = e.target;
    if (v && v.tagName === 'VIDEO' && !v.muted && !v.paused) window.pauseAllOtherVideos(v);
}, true);
window.addEventListener('hashchange', () => {
    if (window.location.hash !== '#/reels' && typeof window.stopAllReelsVideos === 'function') {
        window.stopAllReelsVideos();
    }
});

window.videoObserver = new IntersectionObserver((entries) => { entries.forEach(entry => { if (document.getElementById('reelsViewerModal')?.classList.contains('show')) { try { if(!entry.target.paused) entry.target.pause(); } catch(e){} return; } if(entry.isIntersecting) { try { entry.target.muted = true; let playPromise = entry.target.play(); if(playPromise !== undefined) { playPromise.catch(error => {}); } } catch(e){} } else { try { if(!entry.target.paused) entry.target.pause(); } catch(e){} } }); }, {threshold: 0.5});
reelsObserver = new IntersectionObserver((entries) => {
    const modal = document.getElementById('reelsViewerModal');
    if (!modal || !modal.classList.contains('show')) return;
    entries.forEach(entry => {
        let video = entry.target.querySelector('video');
        if (!video) return;
        if (entry.isIntersecting) {
            window.pauseAllOtherVideos(video);
            try {
                video.muted = false;
                video.currentTime = 0;
                let p = video.play();
                if (p !== undefined) p.catch(() => { video.muted = true; video.play().catch(() => {}); });
            } catch (e) {}
            let rid = entry.target.getAttribute('data-id');
            if (rid && window.currentUser) {
                let vRef = ref(db, `posts/${rid}/views/${window.currentUser}`);
                get(vRef).then(s => { if (!s.exists()) set(vRef, true); });
            }
        } else {
            try { video.muted = true; if (!video.paused) video.pause(); } catch (e) {}
        }
    });
}, { threshold: 0.75 });

window.NOTIF_SOUNDS = [
    { id: 'messenger', name: 'نغمة ماسنجر (افتراضي)', desc: 'نغمتان صاعدتان واضحتان للرسائل' },
    { id: 'droplet',   name: 'قطرة ماء (واتساب)',     desc: 'نغمة ناعمة سريعة ومألوفة' },
    { id: 'crystal',   name: 'جرس كريستال',           desc: 'رنّة زجاجية راقية ومميزة' },
    { id: 'classic',   name: 'كلاسيكي هادئ',          desc: 'نغمة دافئة متوازنة' },
    { id: 'soft',      name: 'نبضة خفيفة',            desc: 'تنبيه لطيف وغير مزعج' },
    { id: 'silent',    name: 'صامت (بدون صوت)',       desc: 'إشعار مرئي فقط بدون صوت' }
];
window.getNotifSoundId = () => {
    try { return localStorage.getItem('mogtam3_notif_sound') || 'messenger'; } catch (_) { return 'messenger'; }
};
window.setNotifSoundId = (id) => {
    try { localStorage.setItem('mogtam3_notif_sound', id); } catch (_) {}
    window.playNotifSound(id, true);
    document.querySelectorAll('.snd-row').forEach(el => el.classList.toggle('active', el.dataset.snd === id));
    const lbl = document.getElementById('fmenuSoundDesc');
    const found = window.NOTIF_SOUNDS.find(s => s.id === id);
    if (lbl && found) lbl.textContent = 'الحالي: ' + found.name;
};
window.playNotifSound = (overrideId, forceNow = false) => {
    try {
        const sid = overrideId || window.getNotifSoundId();
        if (sid === 'silent') return;
        const nowMs = Date.now();
        if (!forceNow && window._lastNotifSoundAt && nowMs - window._lastNotifSoundAt < 1800) return;
        window._lastNotifSoundAt = nowMs;
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        const ctx = window._notifAudioCtx || (window._notifAudioCtx = new Ctx());
        if (ctx.state === 'suspended') ctx.resume();
        const t = ctx.currentTime;
        const tone = (freq, start, dur, type = 'sine', vol = 0.22, endFreq = null) => {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = type;
            o.frequency.setValueAtTime(freq, t + start);
            if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + start + dur);
            g.gain.setValueAtTime(0.001, t + start);
            g.gain.linearRampToValueAtTime(vol, t + start + 0.015);
            g.gain.exponentialRampToValueAtTime(0.001, t + start + dur);
            o.connect(g); g.connect(ctx.destination);
            o.start(t + start); o.stop(t + start + dur + 0.02);
        };
        if (sid === 'messenger') {
            tone(660, 0, 0.13, 'sine', 0.24, 880);
            tone(988, 0.11, 0.22, 'sine', 0.26);
        } else if (sid === 'droplet') {
            tone(520, 0, 0.09, 'sine', 0.25, 1180);
            tone(880, 0.08, 0.14, 'triangle', 0.18, 1320);
        } else if (sid === 'crystal') {
            tone(1318, 0, 0.26, 'sine', 0.2);
            tone(1760, 0.09, 0.32, 'sine', 0.18);
        } else if (sid === 'classic') {
            tone(587, 0, 0.14, 'triangle', 0.22);
            tone(880, 0.14, 0.22, 'triangle', 0.2);
        } else if (sid === 'soft') {
            tone(523, 0, 0.18, 'sine', 0.15, 659);
        }
    } catch (_) {}
};
window.openNotifSoundPicker = () => {
    document.getElementById('soundPickerModal')?.remove();
    const cur = window.getNotifSoundId();
    const ov = document.createElement('div');
    ov.id = 'soundPickerModal';
    ov.className = 'modal show';
    ov.style.zIndex = '99999';
    ov.onclick = (e) => { if (e.target === ov) { ov.remove(); document.body.style.overflow = 'auto'; } };
    const rows = window.NOTIF_SOUNDS.map(s => `
        <div class="snd-row${s.id === cur ? ' active' : ''}" data-snd="${s.id}" onclick="window.setNotifSoundId('${s.id}')">
            <div class="snd-meta">
                <strong>${s.name}</strong>
                <span>${s.desc}</span>
            </div>
            ${s.id !== 'silent' ? `<button type="button" class="snd-play-btn" title="استماع" onclick="event.stopPropagation();window.playNotifSound('${s.id}',true)"><i class="fas fa-play"></i></button>` : '<i class="fas fa-volume-mute" style="color:var(--text-muted);padding:0 8px;"></i>'}
        </div>`).join('');
    ov.innerHTML = `<div class="modal-content" style="max-width:440px;padding:22px 20px;">
        <span class="close-btn" onclick="document.getElementById('soundPickerModal')?.remove();document.body.style.overflow='auto';"><em class="fas fa-times"></em></span>
        <h3 style="margin:0 0 6px;font-size:18px;font-weight:900;color:var(--text-main);display:flex;align-items:center;gap:8px;"><i class="fas fa-music" style="color:var(--accent);"></i> صوت الإشعارات</h3>
        <p style="margin:0 0 14px;font-size:12.5px;color:var(--text-muted);">اختر النغمة المفضلة عند وصول الرسائل والإشعارات داخل المنصة:</p>
        <div class="snd-picker-list">${rows}</div>
        <div style="margin-top:14px;padding:10px 12px;border-radius:12px;background:var(--bg-secondary);font-size:11.5px;color:var(--text-muted);line-height:1.6;">
            <i class="fas fa-mobile-alt" style="color:var(--accent);margin-left:4px;"></i>
            لتغيير نغمة الإشعار والتطبيق مغلق تماماً: من <b>إعدادات الهاتف ← التطبيقات ← مجتمعنا ← الإشعارات ← الصوت</b> يمكنك اختيار أي نغمة من هاتفك.
        </div>
    </div>`;
    document.body.appendChild(ov);
    document.body.style.overflow = 'hidden';
};
window.PUSH_WORKER_URL = 'https://mogtam3-push.tarek-hammam-print.workers.dev';
window.VAPID_PUBLIC_KEY = 'BJJUP1uFlDMa7j_aGilc5FAaQn9RG_IjN-EjSDg3NCqxKVbqg4QTB6iz_sMno-LYlhURRc3H4Z3T9LT-Yx9ECcs';

function _urlB64ToUint8(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
}

window.claimDevicePushToken = async ({ fcmTokenId = '', webSubId = '' } = {}) => {
    try {
        if (!window.currentUser || !window.PUSH_WORKER_URL || (!fcmTokenId && !webSubId)) return;
        const { auth } = await import('./firebase-config.js?v=20261223-sec6');
        const tok = auth?.currentUser ? await auth.currentUser.getIdToken() : '';
        if (!tok) return;
        await fetch(`${window.PUSH_WORKER_URL}/push/claim`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
            body: JSON.stringify({ fcmTokenId, webSubId })
        }).catch(() => {});
    } catch (_) {}
};

window.unregisterCurrentDevicePush = async (userHandle) => {
    try {
        const u = userHandle || window.currentUser;
        if (!u) return;
        let fcmId = '';
        let webSubId = '';
        try {
            fcmId = window._lastFcmTokenId || localStorage.getItem('mogtam3_fcm_token_id') || '';
            webSubId = window._lastWebSubId || localStorage.getItem('mogtam3_push_sub_id') || '';
        } catch (_) {}

        // لو كان اشتراك الويب مسجلاً من قبل التحديث ولم يُحفظ معرّفه في localStorage بعد، نحسبه الآن
        if (!webSubId && 'serviceWorker' in navigator && 'PushManager' in window) {
            try {
                const reg = await navigator.serviceWorker.getRegistration();
                const sub = reg ? await reg.pushManager.getSubscription() : null;
                const endpoint = sub?.toJSON?.()?.endpoint;
                if (endpoint) {
                    const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
                    webSubId = [...new Uint8Array(hashBuf)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
                }
            } catch (_) {}
        }

        const tasks = [];
        if (fcmId) {
            tasks.push(remove(ref(db, `fcmTokens/${u}/${fcmId}`)).catch(() => {}));
        }
        if (webSubId) {
            tasks.push(remove(ref(db, `pushSubscriptions/${u}/${webSubId}`)).catch(() => {}));
        }
        if ((fcmId || webSubId) && window.PUSH_WORKER_URL) {
            tasks.push((async () => {
                const { auth } = await import('./firebase-config.js?v=20261223-sec6');
                const tok = auth?.currentUser ? await auth.currentUser.getIdToken() : '';
                if (!tok) return;
                await fetch(`${window.PUSH_WORKER_URL}/push/unclaim`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
                    body: JSON.stringify({ fcmTokenId: fcmId, webSubId })
                }).catch(() => {});
            })().catch(() => {}));
        }
        if (window.isNativeAndroidApp()) {
            try {
                const PushNotifications = window.Capacitor.Plugins.PushNotifications;
                if (typeof PushNotifications?.removeAllDeliveredNotifications === 'function') {
                    tasks.push(PushNotifications.removeAllDeliveredNotifications().catch(() => {}));
                }
            } catch (_) {}
        }
        await Promise.all(tasks);
    } catch (_) {}
};

window.sendMobilePush = async (to, title, body, url = '/', tag = '') => {
    try {
        if (!to || to === window.currentUser || !window.PUSH_WORKER_URL) return;
        const { auth } = await import('./firebase-config.js?v=20261223-sec6');
        const tok = auth?.currentUser ? await auth.currentUser.getIdToken() : '';
        if (!tok) return;
        const cleanTitle = String(title || 'مجتمعنا').replace(/[🔔✅⚠️🎉]/g, '').trim();
        let excludeFcmId = '', excludeSubId = '';
        try {
            excludeFcmId = window._lastFcmTokenId || localStorage.getItem('mogtam3_fcm_token_id') || '';
            excludeSubId = window._lastWebSubId || localStorage.getItem('mogtam3_push_sub_id') || '';
        } catch (_) {}
        fetch(`${window.PUSH_WORKER_URL}/push/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
            body: JSON.stringify({
                to,
                title: cleanTitle,
                body,
                icon: 'https://mogtam3.vercel.app/icons/icon-192.png',
                url,
                tag,
                excludeFcmId,
                excludeSubId
            })
        }).catch(() => {});
    } catch (_) {}
};

window.isNativeAndroidApp = () => Boolean(
    window.Capacitor &&
    typeof window.Capacitor.isNativePlatform === 'function' &&
    window.Capacitor.isNativePlatform() &&
    window.Capacitor.Plugins?.PushNotifications
);

async function _saveNativeFcmToken(tokenValue) {
    if (!tokenValue || !window.currentUser) {
        if (tokenValue) window._pendingFcmToken = tokenValue;
        return false;
    }
    try {
        const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tokenValue));
        const tokenId = [...new Uint8Array(hashBuf)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
        await set(ref(db, `fcmTokens/${window.currentUser}/${tokenId}`), {
            token: tokenValue,
            platform: 'android',
            updatedAt: Date.now()
        });
        window._lastFcmTokenId = tokenId;
        window._pendingFcmToken = null;
        try {
            localStorage.setItem('mogtam3_push_ok', '1');
            localStorage.setItem('mogtam3_fcm_token_id', tokenId);
        } catch (_) {}
        // فك ارتباط هذا الجهاز من أي حساب سابق كان مسجلاً عليه
        window.claimDevicePushToken({ fcmTokenId: tokenId });
        document.getElementById('pushPermBanner')?.remove();
        return true;
    } catch (e) {
        console.warn('saveNativeFcmToken error:', e);
        return false;
    }
}

function _navigateFromPushUrl(url) {
    if (!url || typeof url !== 'string') return;
    try {
        if (url.startsWith('#')) {
            location.hash = url;
        } else if (url.startsWith('/')) {
            const hashIdx = url.indexOf('#');
            if (hashIdx >= 0) location.hash = url.slice(hashIdx);
            else if (url === '/messages' || url.includes('messages')) window.openMessagesModal?.();
        } else if (url.startsWith('https://mogtam3.vercel.app')) {
            const parsed = new URL(url);
            if (parsed.hash) location.hash = parsed.hash;
        }
    } catch (_) {}
}

window._capPushListenersReady = false;
window._initNativeCapacitorPushListeners = () => {
    if (window._capPushListenersReady || !window.isNativeAndroidApp()) return;
    window._capPushListenersReady = true;
    try {
        const PushNotifications = window.Capacitor.Plugins.PushNotifications;
        PushNotifications.addListener('registration', (token) => {
            if (token?.value) _saveNativeFcmToken(token.value);
        });
        PushNotifications.addListener('registrationError', (err) => {
            console.warn('Native FCM registration error:', err);
        });
        PushNotifications.addListener('pushNotificationReceived', (notification) => {
            try {
                const targetUser = notification?.data?.to;
                if (targetUser && window.currentUser && targetUser !== window.currentUser) return;
                const title = notification?.title || 'مجتمعنا';
                const body = notification?.body || '';
                const url = notification?.data?.url || '/';
                window.playNotifSound?.();
                window.showToast?.(title, body, 'icons/icon-192.png', () => _navigateFromPushUrl(url));
            } catch (_) {}
        });
        PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
            try {
                const url = action?.notification?.data?.url || '/';
                setTimeout(() => _navigateFromPushUrl(url), 250);
            } catch (_) {}
        });
        // زر الرجوع الفعلي في الأندرويد يغلق النوافذ أولاً بدل إغلاق التطبيق
        const CapApp = window.Capacitor.Plugins?.App;
        if (CapApp?.addListener) {
            CapApp.addListener('backButton', ({ canGoBack }) => {
                const openModals = document.querySelectorAll('.modal-overlay.show, .modal-overlay.open, .reels-viewer-overlay.open, #soundPickerModal.show');
                if (openModals.length > 0) {
                    if (window.closeReelsViewer && document.querySelector('.reels-viewer-overlay.open')) {
                        window.closeReelsViewer();
                    } else if (document.getElementById('soundPickerModal')) {
                        document.getElementById('soundPickerModal').remove();
                    } else {
                        openModals[openModals.length - 1].classList.remove('show', 'open');
                    }
                    return;
                }
                if (window.location.hash === '#/account') {
                    if (canGoBack && window.history.length > 1) window.history.back();
                    else window.location.hash = '#/';
                    return;
                }
                if (canGoBack) window.history.back();
                else if (CapApp.minimizeApp) CapApp.minimizeApp();
            });
        }
    } catch (e) {
        console.warn('initNativeCapacitorPushListeners error:', e);
    }
};

window.subscribeToWebPush = async (showFeedback = false) => {
    try {
        if (!window.currentUser) return false;
        // 1) تطبيق الأندرويد الأصلي (Capacitor Native FCM — بدون كروم وبدون تحذيرات)
        if (window.isNativeAndroidApp()) {
            window._initNativeCapacitorPushListeners();
            const PushNotifications = window.Capacitor.Plugins.PushNotifications;
            let perm = await PushNotifications.checkPermissions();
            if (perm?.receive !== 'granted') {
                perm = await PushNotifications.requestPermissions();
            }
            if (perm?.receive !== 'granted') {
                document.getElementById('pushPermBanner')?.remove();
                if (showFeedback) {
                    window.dlgAlert('لتفعيل الإشعارات: افتح إعدادات الهاتف ← التطبيقات ← مجتمعنا ← الإشعارات ← سماح.', 'warning', 'إذن الإشعارات');
                }
                return false;
            }
            await PushNotifications.register();
            if (window._pendingFcmToken) {
                await _saveNativeFcmToken(window._pendingFcmToken);
            }
            try { localStorage.setItem('mogtam3_push_ok', '1'); } catch (_) {}
            document.getElementById('pushPermBanner')?.remove();
            if (showFeedback) {
                window.playNotifSound?.();
                window.showToast?.('تم تفعيل إشعارات مجتمعنا ✅', 'ستصلك الإشعارات الفورية بالصوت والاهتزاز حتى والتطبيق مقفول', 'icons/icon-192.png');
            }
            return true;
        }
        if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
            if (showFeedback) window.dlgAlert('متصفحك الحالي لا يدعم إشعارات الخلفية. جرّب فتح المنصة من Chrome أو تثبيت التطبيق.', 'info', 'إشعارات الهاتف');
            return false;
        }
        if (Notification.permission === 'denied') {
            document.getElementById('pushPermBanner')?.remove();
            if (showFeedback) window.dlgAlert('تم حظر الإشعارات سابقاً من إعدادات الهاتف/المتصفح.<br>لتفعيلها: افتح إعدادات الموقع أو التطبيق ← الإشعارات ← سماح.', 'warning', 'إذن الإشعارات محظور');
            return false;
        }
        // طلب الإذن الأصلي من نظام الهاتف (يظهر خيارات: سماح / عدم السماح)
        const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (perm !== 'granted') {
            if (showFeedback) {
                document.getElementById('pushPermBanner')?.remove();
                window.dlgAlert('لم يتم منح إذن الإشعارات. يمكنك تفعيلها في أي وقت من القائمة.', 'info', 'إشعارات الهاتف');
            }
            return false;
        }
        await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => navigator.serviceWorker.register('sw.js'));
        const readyReg = await navigator.serviceWorker.ready;
        const appServerKey = _urlB64ToUint8(window.VAPID_PUBLIC_KEY);
        let sub = await readyReg.pushManager.getSubscription();
        if (!sub) {
            try {
                sub = await readyReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appServerKey });
            } catch (firstErr) {
                // إعادة محاولة واحدة بعد تنظيف أي اشتراك قديم ومهلة قصيرة (يحل خطأ push service error على أندرويد)
                try {
                    const stale = await readyReg.pushManager.getSubscription();
                    if (stale) await stale.unsubscribe();
                } catch (_) {}
                await new Promise(r => setTimeout(r, 800));
                try {
                    sub = await readyReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appServerKey });
                } catch (secondErr) {
                    // الإذن مُنح بالفعل لكن خدمة Google Push محجوبة على الشبكة أو المتصفح — نفعّل الإشعارات المحلية بسلاسة
                    document.getElementById('pushPermBanner')?.remove();
                    if (showFeedback) {
                        try {
                            readyReg.showNotification('تم منح إذن الإشعارات 🔔', {
                                body: 'إشعارات مجتمعنا مفعّلة على هذا الجهاز.',
                                icon: '/icons/icon-192.png',
                                badge: '/icons/icon-192.png',
                                data: { url: '/' }
                            });
                        } catch (_) {}
                        window.dlgAlert('تم منح إذن الإشعارات بنجاح ✅<br><span style="font-size:12px;color:#64748b;">ملاحظة: تعذر الاتصال بخدمة دفع جوجل (FCM) لحظياً من الشبكة الحالية. لو بتستخدم VPN أو موفّر بطارية أو متصفح يحجب خدمات جوجل، جرّب إيقافهم ثم اضغط «إشعارات الهاتف» من قائمة حسابي مرة أخرى.</span>', 'info', 'إشعارات الهاتف');
                    }
                    return false;
                }
            }
        }
        const subJson = sub.toJSON();
        if (!subJson?.endpoint || !subJson?.keys?.p256dh || !subJson?.keys?.auth) return false;
        const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subJson.endpoint));
        const subId = [...new Uint8Array(hashBuf)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
        await set(ref(db, `pushSubscriptions/${window.currentUser}/${subId}`), {
            endpoint: subJson.endpoint,
            keys: { p256dh: subJson.keys.p256dh, auth: subJson.keys.auth },
            ua: (navigator.userAgent || '').slice(0, 120),
            updatedAt: Date.now()
        });
        window._lastWebSubId = subId;
        try {
            localStorage.setItem('mogtam3_push_ok', '1');
            localStorage.setItem('mogtam3_push_sub_id', subId);
        } catch (_) {}
        window.claimDevicePushToken({ webSubId: subId });
        document.getElementById('pushPermBanner')?.remove();
        if (showFeedback) {
            try {
                readyReg.showNotification('تم تفعيل إشعارات مجتمعنا 🔔', {
                    body: 'ستصلك الآن إشعارات الرسائل والتعليقات والمتابعة حتى والتطبيق مقفول.',
                    icon: '/icons/icon-192.png',
                    badge: '/icons/icon-192.png',
                    vibrate: [150, 80, 150],
                    data: { url: '/' }
                });
            } catch (_) {}
            if (window.showToast) window.showToast('تم تفعيل إشعارات الهاتف ✅', 'ستصلك الإشعارات حتى والتطبيق مقفول', 'icons/icon-192.png');
        }
        return true;
    } catch (e) {
        console.warn('subscribeToWebPush error:', e);
        if (showFeedback) window.dlgAlert('تعذر تفعيل الإشعارات حالياً: ' + (e?.message || ''), 'danger', 'خطأ');
        return false;
    }
};

window.dismissPushPrompt = () => {
    try { sessionStorage.setItem('mogtam3_push_prompt_closed', '1'); } catch (_) {}
    document.getElementById('pushPermBanner')?.remove();
};

let _pushPromptChecked = false;
window.initMobilePushPrompt = () => {
    if (_pushPromptChecked || !window.currentUser) return;
    _pushPromptChecked = true;
    // داخل تطبيق الأندرويد الأصلي: نطلب الإذن ونسجّل FCM تلقائياً بمجرد فتح التطبيق
    if (window.isNativeAndroidApp()) {
        window._initNativeCapacitorPushListeners();
        setTimeout(() => { window.subscribeToWebPush(false); }, 700);
        return;
    }
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
    const alreadyOk = localStorage.getItem('mogtam3_push_ok') === '1';
    if (Notification.permission === 'granted' && alreadyOk) {
        setTimeout(() => { window.subscribeToWebPush(false); }, 1500);
        return;
    }
    if (sessionStorage.getItem('mogtam3_push_prompt_closed') === '1') return;

    setTimeout(() => {
        if (!window.currentUser || document.getElementById('pushPermBanner')) return;
        const isDenied = Notification.permission === 'denied';
        const bar = document.createElement('div');
        bar.id = 'pushPermBanner';
        bar.className = 'push-perm-banner';
        bar.innerHTML = `
            <div class="push-perm-ico"><i class="fas fa-bell"></i></div>
            <div class="push-perm-txt">
                <strong>تفعيل إشعارات الهاتف</strong>
                <span>${isDenied ? 'الإشعارات محظورة حالياً — اضغط لمعرفة طريقة التفعيل' : 'استلم الرسائل والتعليقات والطلبات بصوت حتى والتطبيق مقفول'}</span>
            </div>
            <div class="push-perm-acts">
                <button type="button" class="push-perm-allow" onclick="window.subscribeToWebPush(true)">${isDenied ? 'التفعيل' : 'تفعيل الآن'}</button>
                <button type="button" class="push-perm-later" onclick="window.openNotifSoundPicker()">الصوت</button>
                <button type="button" class="push-perm-later" onclick="window.dismissPushPrompt()">لاحقاً</button>
            </div>`;
        document.body.appendChild(bar);
    }, 900);
};
window.toastTimeout = null;
window.showToast = (t, x, i, onClick) => {
    try {
        $('toastTitle').innerText = t;
        $('toastBody').innerText = x;
        $('toastImg').src = i || dA;
        let o = $('toastNotification');
        if (o) {
            o.style.cursor = typeof onClick === 'function' ? 'pointer' : 'default';
            o.onclick = () => {
                o.classList.remove('show');
                if (window.toastTimeout) clearTimeout(window.toastTimeout);
                if (typeof onClick === 'function') onClick();
            };
            o.classList.add('show');
            if (window.toastTimeout) clearTimeout(window.toastTimeout);
            window.toastTimeout = setTimeout(() => o.classList.remove('show'), 5500);
        }
        window.playNotifSound();
        if ("Notification" in window && Notification.permission === "granted") {
            try {
                let s = new Notification(t, { body: x, icon: i || dA });
                s.onclick = () => { window.focus(); if (typeof onClick === 'function') onClick(); s.close(); };
                setTimeout(() => s.close(), 5500);
            } catch (e) {}
        }
    } catch (err) {}
};
window.fullDateTime = (ts) => { if(!ts) return ''; let dt = new Date(ts); if(isNaN(dt)) return ''; return dt.toLocaleString('ar-EG', {day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit'}); };
window.timeAgo = (ts) => {
    if(!ts) return "منذ فترة";
    let s = Math.floor((Date.now()-ts)/1000); if(s<0) s = 0;
    const unit = (n, one, two, plural) => n === 1 ? one : n === 2 ? two : `منذ ${n} ${plural}`;
    if(s<60) return "الآن";
    let m = Math.floor(s/60);
    if(m<60) return unit(m, "منذ دقيقة", "منذ دقيقتين", "دقائق");
    let h = Math.floor(m/60);
    if(h<24) return unit(h, "منذ ساعة", "منذ ساعتين", "ساعات");
    let d = Math.floor(h/24);
    if(d<7) return unit(d, "منذ يوم", "منذ يومين", "أيام");
    let w = Math.floor(d/7);
    if(w<4) return unit(w, "منذ أسبوع", "منذ أسبوعين", "أسابيع");
    let mo = Math.floor(d/30);
    if(mo<12) return unit(mo, "منذ شهر", "منذ شهرين", "أشهر");
    let y = Math.floor(d/365);
    return unit(y, "منذ عام", "منذ عامين", "أعوام");
};

// باقي دوال النظام
window.isInitialNotifLoad = true; window.alertedNotifs = new Set();
window._renderNotifications = (rawVal) => {
    window._lastNotifRaw = rawVal;
    let dd = $('notifDropdown'); if (!dd) return;
    let c = 0, h = '';
    if (rawVal) {
        let n = [];
        Object.keys(rawVal).forEach(k => { let v = rawVal[k]; if (v && typeof v === 'object' && v.type) n.push({ ...v, id: k }); });
        n.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        n = n.slice(0, 50);
        n.forEach(x => {
            try {
                if (x.read === false) c++;
                let d = window.getDisplayName(x.from), pic = window.allUsersData[x.from]?.profilePic || dA, tH = '', tP = '', icon = '';
                if (x.type === 'system') { tH = x.text; tP = x.text; icon = '<i class="fas fa-bell" style="color:#64748b;"></i>'; }
                else if (x.type === 'comment') { tH = `<strong>${d}</strong> علق على منشورك`; tP = `علق ${d} على منشورك`; icon = '<i class="fas fa-comment" style="color:#10b981;"></i>'; }
                else if (x.type === 'like') { tH = `<strong>${d}</strong> تفاعل مع منشورك`; tP = `تفاعل ${d} مع منشورك`; icon = '<i class="fas fa-heart" style="color:#ef4444;"></i>'; }
                else if (x.type === 'comment_like') { tH = `<strong>${d}</strong> تفاعل مع تعليقك`; tP = `تفاعل ${d} مع تعليقك`; icon = '<i class="fas fa-heart" style="color:#ef4444;"></i>'; }
                else if (x.type === 'friend_req') { tH = `<strong>${d}</strong> أرسل طلب صداقة`; tP = `أرسل ${d} طلب صداقة`; icon = '<i class="fas fa-user-plus" style="color:#3b82f6;"></i>'; }
                else if (x.type === 'accept_req') { tH = `<strong>${d}</strong> وافق على طلب الصداقة`; tP = `وافق ${d} على طلب الصداقة`; icon = '<i class="fas fa-user-check" style="color:#10b981;"></i>'; }
                else if (x.type === 'follow_request') { tH = `<strong>${d}</strong> أرسل لك طلب متابعة`; tP = `أرسل ${d} طلب متابعة`; icon = '<i class="fas fa-user-plus" style="color:#3b82f6;"></i>'; }
                else if (x.type === 'follow') { tH = `<strong>${d}</strong> بدأ بمتابعتك`; tP = `بدأ ${d} بمتابعتك`; icon = '<i class="fas fa-user-plus" style="color:#8b5cf6;"></i>'; }
                else if (x.type === 'follow_accept') { tH = `<strong>${d}</strong> وافق على متابعتك`; tP = `وافق ${d} على متابعتك`; icon = '<i class="fas fa-user-check" style="color:#10b981;"></i>'; }
                else if (x.type === 'cpx_reward') { tH = `ربحت <strong>${Number(x.points || 0).toLocaleString('ar-EG')}</strong> نقطة${x.offerName ? ` من ${x.offerName}` : ''}`; tP = `تمت إضافة ${Number(x.points || 0).toLocaleString('ar-EG')} نقطة إلى رصيدك`; icon = '<i class="fas fa-gem" style="color:#f59e0b;"></i>'; }
                else if (x.type === 'earning' || x.type === 'payout' || x.type === 'withdrawal_approved') { tH = `تم تسجيل أرباح جديدة${x.amount ? ` بقيمة <strong>${x.amount}</strong>` : ''}`; tP = x.text || 'تم تحديث رصيد أرباحك'; icon = '<i class="fas fa-coins" style="color:#16a34a;"></i>'; }
                else if (x.type === 'withdrawal_rejected') { tH = 'تم رفض طلب السحب'; tP = x.reason || 'راجع بيانات طلب السحب'; icon = '<i class="fas fa-money-bill-wave" style="color:#ef4444;"></i>'; }
                else if (x.type === 'ad_approved') { tH = `تمت الموافقة على إعلانك${x.adHeadline ? `: <strong>${x.adHeadline}</strong>` : ''}`; tP = 'أصبح إعلانك جاهزًا للظهور على المنصة'; icon = '<i class="fas fa-bullhorn" style="color:#f59e0b;"></i>'; }
                else if (x.type === 'ad_rejected') { tH = `تم رفض إعلانك${x.adHeadline ? `: <strong>${x.adHeadline}</strong>` : ''}`; tP = x.reason || 'راجع بيانات الإعلان ثم أرسله مرة أخرى'; icon = '<i class="fas fa-ban" style="color:#ef4444;"></i>'; }
                else if (x.type === 'community_request') { tH = `<strong>${d}</strong> طلب الانضمام إلى مجتمع ${x.communityName || ''}`; tP = `طلب ${d} الانضمام إلى مجتمع ${x.communityName || ''}`; icon = '<i class="fas fa-users" style="color:#2563eb;"></i>'; }
                else if (x.type === 'community_paid_request') { tH = `<strong>${d}</strong> طلب الاشتراك المدفوع في مجتمع ${x.communityName || ''}`; tP = `راجع طلب الاشتراك المدفوع من ${d}`; icon = '<i class="fas fa-crown" style="color:#ea580c;"></i>'; }
                else if (x.type === 'deposit_request') { tH = `طلب إيداع بنكي جديد بقيمة <strong>${Number(x.amount || 0).toLocaleString('ar-EG')} ${x.currency || 'EGP'}</strong>`; tP = `راجع طلب الإيداع رقم ${x.depositRequestId || ''} قبل إضافة الرصيد`; icon = '<i class="fas fa-money-check-dollar" style="color:#2563eb;"></i>'; }
                else if (x.type === 'community_approved') { tH = `تم قبولك في مجتمع ${x.communityName || ''}`; tP = `تمت الموافقة على انضمامك إلى مجتمع ${x.communityName || ''}`; icon = '<i class="fas fa-user-check" style="color:#10b981;"></i>'; }
                else if (x.type === 'community_post') { tH = `<strong>${d}</strong> نشر في مجتمع ${x.communityName || ''}`; tP = `نشر ${d} منشورًا في مجتمع ${x.communityName || ''}`; icon = '<i class="fas fa-users" style="color:#7c3aed;"></i>'; }
                else if (x.type === 'community_comment') { tH = `<strong>${d}</strong> علّق على منشورك في مجتمع ${x.communityName || ''}`; tP = `علّق ${d} على منشورك داخل مجتمع ${x.communityName || ''}`; icon = '<i class="fas fa-comment" style="color:#10b981;"></i>'; }
                else if (x.type === 'community_like') { tH = `<strong>${d}</strong> أعجب بمنشورك في مجتمع ${x.communityName || ''}`; tP = `أعجب ${d} بمنشورك داخل مجتمع ${x.communityName || ''}`; icon = '<i class="fas fa-heart" style="color:#ef4444;"></i>'; }
                else if (x.type === 'share') { tH = `<strong>${d}</strong> شارك منشورك`; tP = `شارك ${d} منشورك`; icon = '<i class="fas fa-share" style="color:#8b5cf6;"></i>'; }
                else if (x.type === 'reply') { tH = `<strong>${d}</strong> رد على تعليقك`; tP = `رد ${d} على تعليقك`; icon = '<i class="fas fa-reply" style="color:#64748b;"></i>'; }
                else if (x.type === 'mention') { tH = `<strong>${d}</strong> ذكرك${x.communityName ? ` في مجتمع ${x.communityName}` : ''} في تعليق`; tP = `ذكرك ${d}${x.communityName ? ` داخل مجتمع ${x.communityName}` : ''}`; icon = '<i class="fas fa-at" style="color:#d946ef;"></i>'; }
                if (!window.isInitialNotifLoad && x.read === false && x.from !== window.currentUser && !window.alertedNotifs.has(x.id)) { window.showToast(tP || "إشعار جديد", "اضغط لعرض التفاصيل", pic, () => window.handleNotifClick(x.id, x.type, x.from, x.postId, x.communityId || '', x.depositRequestId || '')); }
                window.alertedNotifs.add(x.id);
                let uS = x.read === false ? 'background:#eef2ff;' : 'background:#fff;',
                    uD = x.read === false ? `<div style="width:10px;height:10px;background:var(--primary);border-radius:50%;flex-shrink:0;box-shadow:0 0 5px rgba(37,99,235,0.4);"></div>` : '',
                    tm = window.timeAgo(x.timestamp);
                h += `<div class="notif-item" onclick="window.handleNotifClick('${x.id}','${x.type}','${x.from}','${x.postId}','${x.communityId || ''}','${x.depositRequestId || ''}')" style="display:flex; align-items:center; gap:14px; padding:14px 18px; border-bottom:1px solid #f1f5f9; cursor:pointer; transition:background 0.2s; ${uS}">
                    <div style="position:relative; flex-shrink:0;">
                        <img src="${pic}" style="width:52px;height:52px;border-radius:50%;object-fit:cover;flex-shrink:0;border:1px solid #e2e8f0;">
                        <div style="position:absolute; bottom:-4px; right:-4px; background:#fff; border-radius:50%; width:24px;height:24px; font-size:12px; display:flex; align-items:center; justify-content:center; box-shadow:0 1px 3px rgba(0,0,0,0.15);">${icon}</div>
                    </div>
                    <div style="flex:1; line-height:1.4; text-align:right;">
                        <div style="font-size:14.5px; color:var(--text-main);">${tH || (d ? `<strong>${d}</strong> أرسل لك إشعارًا` : 'لديك إشعار جديد')}</div>
                        <div style="font-size:12px; color:${x.read === false ? 'var(--primary)' : '#64748b'}; font-weight:700; margin-top:4px;">${tm}</div>
                    </div>
                    ${uD}
                </div>`;
            } catch (err) {}
        });
    }
    if (rawVal !== null && rawVal !== undefined) window.isInitialNotifLoad = false;
    let b = $('notifBadge'); if (c > 0) { b.style.display = 'inline-block'; b.innerText = c; } else b.style.display = 'none';
    let head = `<div class="notif-panel-header">
        <span class="notif-panel-title"><i class="fas fa-bell"></i> الإشعارات</span>
        <div class="notif-panel-actions">
            <span class="notif-mark-read" onclick="event.stopPropagation();window.markNotifsAsRead()">تحديد الكل كمقروء</span>
            <span class="notif-close-btn" onclick="event.stopPropagation();window.closeNotifPanel()"><i class="fas fa-times"></i></span>
        </div>
    </div>`;
    dd.innerHTML = head + (h
        ? `<div class="notif-list-scroll">${h}</div>`
        : `<div class="notif-list-scroll"><div class="notif-empty"><i class="far fa-bell-slash"></i>لا توجد إشعارات بعد</div></div>`);
};

window.rerenderNotifications = () => { if (window.currentUser) window._renderNotifications(window._lastNotifRaw); };

function listenToNotifications() { window.initMobilePushPrompt?.(); onValue(ref(db, `notifications/${window.currentUser}`), s => { window._renderNotifications(s.exists() ? s.val() : null); }); }
window.handleNotifClick = (id, t, f, p, communityId, depositRequestId) => {
    update(ref(db, `notifications/${window.currentUser}/${id}`), {read:true});
    window.closeNotifPanel();
    if (t === 'friend_req' || t === 'follow_request') {
        window.openRequestsModal();
    } else if (t === 'follow' || t === 'follow_accept' || t === 'accept_req') {
        if (f && f !== 'undefined') window.openProfile(f);
    } else if (['reward','cpx_reward','earning','payout','withdrawal_approved','withdrawal_rejected'].includes(t)) {
        if (window.openRewardsModal) window.openRewardsModal();
    } else if (t.startsWith('community_') && communityId) {
        if (window.openCommunityView) window.openCommunityView(communityId);
    } else if (t === 'ad_approved' || t === 'ad_rejected') {
        window.location.href = 'ads.html';
    } else if (t === 'deposit_request') {
        window.openDepositAdminPage?.(depositRequestId || '');
    } else if (['comment','like','share','reply','mention','comment_like'].includes(t) && p && p !== 'undefined') {
        window.openPostModal(p);
    }
};
window.markNotifsAsRead = () => { get(ref(db, `notifications/${window.currentUser}`)).then(s => { if(s.exists()) { let updates = {}; s.forEach(c => { if(c.val().read === false) updates[`${c.key}/read`] = true; }); if(Object.keys(updates).length > 0) update(ref(db, `notifications/${window.currentUser}`), updates); } }); };

function renderSidebarTop() {
    const c = $('sidebarTopSection');
    if (!c) return;
    const avFor = (u) => (window.getUserAvatar ? window.getUserAvatar(u) : (window.allUsersData?.[u]?.profilePic || dA));
    let h = '';

    // 1) طلبات المتابعة الواردة (تظهر أولاً عند وجودها)
    const reqArr = Object.entries(window.currentRequests || {})
        .filter(([k]) => k && k !== window.currentUser && window.allUsersData?.[k])
        .map(([k, v]) => ({ id: k, time: typeof v === 'number' ? v : 0 }))
        .sort((a, b) => b.time - a.time);

    if (reqArr.length > 0) {
        h += `<div class="sg-side-box">
            <div class="sg-side-hdr">
                <span class="sg-side-title"><i class="fas fa-user-clock"></i> طلبات المتابعة <b>${reqArr.length}</b></span>
                <button type="button" class="sg-see-all" onclick="window.openRequestsLogic('incoming')">عرض الكل</button>
            </div>
            <div class="sg-side-list">`;
        reqArr.slice(0, 3).forEach(req => {
            const s = req.id, dn = window.getDisplayName(s);
            h += `<div class="sg-side-row">
                <a href="#/@${s}" class="sg-side-user">
                    <span class="sg-av-wrap"><img src="${avFor(s)}" onerror="this.src='avatar-male.jpg'"></span>
                    <span class="sg-side-meta"><strong>${dn}</strong><span>طلب متابعة</span></span>
                </a>
                <div class="sg-side-acts">
                    <button type="button" class="sg-ico-btn accept" title="قبول" onclick="window.acceptFollowRequest('${s}',this)"><i class="fas fa-check"></i></button>
                    <button type="button" class="sg-ico-btn reject" title="رفض" onclick="window.rejectFollowRequest('${s}')"><i class="fas fa-times"></i></button>
                </div>
            </div>`;
        });
        h += `</div></div>`;
    }

    // 2) مقترحون للمتابعة (يظهر دائماً بشكل أنيق في العمود اليسار)
    const sg = window.getSuggestions ? window.getSuggestions().slice(0, 4) : [];
    if (sg.length > 0) {
        h += `<div class="sg-side-box">
            <div class="sg-side-hdr">
                <span class="sg-side-title"><i class="fas fa-sparkles"></i> مقترحون للمتابعة</span>
                <button type="button" class="sg-see-all" onclick="window.openRequestsLogic('discover')">عرض الكل</button>
            </div>
            <div class="sg-side-list">`;
        sg.forEach(s => {
            const dn = window.getDisplayName(s.name);
            const isPriv = s.data?.accountPrivacy === 'private';
            const sub = s.followsMe
                ? '<span class="sg-badge-follows">يتابعك</span>'
                : (s.mutualCount > 0 ? `${s.mutualCount} مشترك`
                    : (s.isSameLocation && s.data?.location ? `من ${s.data.location}`
                        : (s.data?.job || `@${s.name}`)));
            const btnTxt = isPriv ? 'طلب' : (s.followsMe ? 'رد المتابعة' : 'متابعة');
            const btnIco = isPriv ? 'fa-lock' : 'fa-user-plus';
            h += `<div class="sg-side-row" data-sugg-row="${s.name}">
                <a href="#/@${s.name}" class="sg-side-user">
                    <span class="sg-av-wrap"><img src="${avFor(s.name)}" onerror="this.src='avatar-male.jpg'">${s.data?.online ? '<i class="sg-dot"></i>' : ''}</span>
                    <span class="sg-side-meta"><strong>${dn}</strong><span>${sub}</span></span>
                </a>
                <div class="sg-side-acts">
                    <button type="button" class="sg-follow-btn" data-follow-target="${s.name}" onclick="event.preventDefault();event.stopPropagation();window.followUser('${s.name}',this);return false;"><i class="fas ${btnIco}"></i> ${btnTxt}</button>
                    <button type="button" class="sg-dismiss-btn" title="إخفاء" aria-label="إخفاء الاقتراح" onclick="event.preventDefault();event.stopPropagation();window.dismissSuggestion('${s.name}',this)"><i class="fas fa-times"></i></button>
                </div>
            </div>`;
        });
        h += `</div></div>`;
    }

    c.innerHTML = h;
}
window.renderSidebarTop = renderSidebarTop;
const eRE = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); window.formatMentions = (t) => { if(!t) return ''; let s = t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); const urlRe = /(^|[\s\n])((?:https?:\/\/|www\.)[^\s<>"'`)\]]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|eg|io|app|me|tv|co|edu|gov|site|online|store|ai|dev|info|news|sa|ae|ly|ma|dz|tn|jo|kw|qa|bh|om)(?:\/[^\s<>"'`)\]]*)?)/gi; s = s.replace(urlRe, (m, pre, raw) => { const clean = raw.replace(/[.,،؛!?]+$/, ''); const trail = raw.slice(clean.length); const href = /^https?:\/\//i.test(clean) ? clean : ('https://' + clean); const safeHref = href.replace(/"/g, '&quot;'); return `${pre}<a href="${safeHref}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation();" style="color:var(--primary,#2563eb);text-decoration:underline;word-break:break-all;font-weight:700;">${clean}</a>${trail}`; }); if(window.myFriends) { window.myFriends.forEach(f => { s = s.replace(new RegExp('@'+eRE(f)+'(?=\\s|$)', 'g'), `<a href="#/@${f}" style="color:var(--primary);cursor:pointer;background:#eef2ff;padding:2px 5px;border-radius:4px;text-decoration:none;" onclick="event.stopPropagation();">@${f}</a>`); }); } return s; };
window.handleMentionInput = (e) => { window.activeMentionInput = e; let v = e.value, c = e.selectionStart, tb = v.substring(0,c), la = tb.lastIndexOf('@'), mb = $('globalMentionBox'); if(la !== -1 && (la === 0 || tb[la-1] === ' ')) { let q = tb.substring(la+1), m = window.myFriends.filter(f => f.toLowerCase().includes(q.toLowerCase()) || window.getDisplayName(f).toLowerCase().includes(q.toLowerCase())); if(m.length > 0) { let h = ''; m.forEach(x => { h += `<div class="mention-item" onclick="window.insertMention('${x}')"><img src="${window.allUsersData[x]?.profilePic||dA}"> <span>${window.getDisplayName(x)} (@${x})</span></div>`; }); mb.innerHTML = h; mb.style.display = 'block'; let r = e.getBoundingClientRect(); mb.style.left = r.left + 'px'; mb.style.top = (r.top - mb.offsetHeight - 5) + 'px'; if(r.top < mb.offsetHeight) mb.style.top = (r.bottom + 5) + 'px'; } else mb.style.display = 'none'; } else mb.style.display = 'none'; }; window.insertMention = (f) => { let e = window.activeMentionInput; if(!e) return; let v = e.value, c = e.selectionStart, tb = v.substring(0,c), la = tb.lastIndexOf('@'), ta = v.substring(c); if(la !== -1) { let n = v.substring(0,la) + '@' + f + ' '; e.value = n + ta; e.focus(); e.selectionStart = e.selectionEnd = n.length; } $('globalMentionBox').style.display = 'none'; };

document.addEventListener('click', (e) => { if(!e.target || typeof e.target.closest !== 'function') return; if(!e.target.closest('#globalMentionBox') && !e.target.classList.contains('comment-input') && !e.target.classList.contains('composer-input')) { $('globalMentionBox').style.display = 'none'; } if(!e.target.closest('.search-container') && !e.target.closest('#searchResults')) { const sr = $('searchResults'); if(sr) sr.style.display = 'none'; } if(!e.target.closest('.notif-container') && !e.target.closest('#notifDropdown')) { window.closeNotifPanel(); } if(!e.target.closest('.nav-user-container') && !e.target.closest('.b-nav-item')) { let u = $('userMenuDropdown'), m = $('mobileUserMenuDropdown'); if(u) u.style.display = 'none'; if(m) m.style.display = 'none'; } });
// ── صفحة حسابي المستقلة (#/account) — رابط مستقل مع زر رجوع للرئيسية ──────
window.openFullMenu = () => {
    if (window.location.hash !== '#/account') {
        if (typeof window.saveRouteScrollPosition === 'function') window.saveRouteScrollPosition();
        window.location.hash = '#/account';
    } else {
        window.openFullMenuDirect?.();
    }
};

window.closeFullMenuDirect = () => {
    const ov = document.getElementById('fullMenuOverlay');
    if (ov) {
        ov.style.display = 'none';
        ov.classList.remove('open');
    }
    document.body.style.overflow = '';
    document.getElementById('mobNavAccountBtn')?.classList.remove('active');
};

window.closeFullMenu = () => {
    if (window.location.hash === '#/account') {
        if (window.history.length > 1) window.history.back();
        else window.location.hash = '#/';
    } else {
        window.closeFullMenuDirect?.();
    }
};

window.openFullMenuDirect = () => {
    let ov = document.getElementById('fullMenuOverlay');
    if (!ov) {
        ov = document.createElement('div');
        ov.id = 'fullMenuOverlay';
        ov.innerHTML = `
        <style>
        #fullMenuOverlay{position:fixed;inset:0;background:#f4f7fa;z-index:3500;direction:rtl;overflow-y:auto;font-family:Cairo,sans-serif;padding-bottom:calc(88px + env(safe-area-inset-bottom,0px));}
        body.theme-midnight #fullMenuOverlay{background:#081629;color:#e2e8f0;}
        .fmenu-header{background:#fff;border-bottom:1px solid #e2e8f0;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:10;box-shadow:0 2px 10px rgba(11,31,58,.06)}
        body.theme-midnight .fmenu-header{background:#0B1F3A;border-bottom-color:#1e3554;}
        .fmenu-back{background:#f1f5f9;border:1px solid #e2e8f0;color:#0B1F3A;font-family:inherit;font-size:13px;font-weight:800;padding:8px 14px;border-radius:999px;cursor:pointer;display:inline-flex;align-items:center;gap:7px;transition:.2s}
        .fmenu-back:hover{background:#e2e8f0;}
        body.theme-midnight .fmenu-back{background:#122b4d;border-color:#1e3a5f;color:#e2e8f0;}
        .fmenu-page-title{font-size:17px;font-weight:900;color:#0B1F3A;display:flex;align-items:center;gap:8px;}
        body.theme-midnight .fmenu-page-title{color:#f8fafc;}
        .fmenu-hero{padding:20px 18px;background:linear-gradient(135deg,#0B1F3A 0%,#0E7490 100%);display:flex;align-items:center;gap:14px;cursor:pointer;transition:.2s}
        .fmenu-hero:active{opacity:.95;}
        .fmenu-hero-av{width:64px;height:64px;border-radius:50%;object-fit:cover;border:3px solid rgba(255,255,255,.45);flex-shrink:0;background:#fff}
        .fmenu-hero-info{flex:1;min-width:0}
        .fmenu-hero-name{font-size:18px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .fmenu-hero-handle{font-size:13px;color:rgba(255,255,255,.8);margin-top:2px}
        .fmenu-hero-pill{background:rgba(255,255,255,.16);color:#fff;border:1px solid rgba(255,255,255,.28);border-radius:999px;padding:6px 12px;font-size:12px;font-weight:800;white-space:nowrap;display:inline-flex;align-items:center;gap:5px}
        .fmenu-body{padding:16px;max-width:620px;margin:0 auto}
        .fmenu-section-title{font-size:11px;font-weight:800;color:#64748b;letter-spacing:.6px;margin:20px 0 8px}
        body.theme-midnight .fmenu-section-title{color:#94a3b8;}
        .fmenu-card{display:flex;align-items:center;gap:14px;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:14px 16px;margin-bottom:10px;cursor:pointer;transition:.2s;text-decoration:none;color:inherit}
        .fmenu-card:hover{border-color:#0E7490;background:#f8fafc;transform:translateX(-2px)}
        body.theme-midnight .fmenu-card{background:#0f2544;border-color:#1e3a5f;}
        body.theme-midnight .fmenu-card:hover{background:#153159;border-color:#0E7490;}
        .fmenu-icon{width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0}
        .fmenu-txt{flex:1;min-width:0}
        .fmenu-title{font-size:14px;font-weight:800;color:#0f172a}
        body.theme-midnight .fmenu-title{color:#f1f5f9;}
        .fmenu-desc{font-size:12px;color:#64748b;margin-top:2px}
        body.theme-midnight .fmenu-desc{color:#94a3b8;}
        .fmenu-badge{font-size:10px;padding:2px 7px;border-radius:10px;font-weight:800;margin-right:4px;color:#fff;vertical-align:middle}
        .fmenu-chevron{color:#cbd5e1;font-size:12px}
        </style>
        <div class="fmenu-header">
            <button type="button" class="fmenu-back" onclick="window.closeFullMenu()"><i class="fas fa-arrow-right"></i> الرئيسية</button>
            <div class="fmenu-page-title"><img src="logo-mark.png" alt="مجتمعنا" style="width:24px;height:24px;object-fit:contain"> حسابي</div>
            <div style="width:74px;"></div>
        </div>
        <div class="fmenu-hero" onclick="window.openProfile(window.currentUser)">
            <img class="fmenu-hero-av" id="fullMenuAvatar" src="avatar-male.jpg">
            <div class="fmenu-hero-info">
                <div class="fmenu-hero-name" id="fullMenuName"></div>
                <div class="fmenu-hero-handle" id="fullMenuHandle"></div>
            </div>
            <span class="fmenu-hero-pill">ملفي <i class="fas fa-chevron-left" style="font-size:10px"></i></span>
        </div>
        <div class="fmenu-body">
            <div class="fmenu-section-title">الحساب</div>
            <div class="fmenu-card" onclick="window.openProfile(window.currentUser)">
                <div class="fmenu-icon" style="background:#eff6ff"><i class="fas fa-user-edit" style="color:#0B1F3A"></i></div>
                <div class="fmenu-txt"><div class="fmenu-title">تعديل البيانات الشخصية</div><div class="fmenu-desc">غيّر اسمك وصورتك وبياناتك</div></div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </div>
            <div class="fmenu-card" onclick="window.location.hash='#/stats'">
                <div class="fmenu-icon" style="background:#f0fdf4"><i class="fas fa-chart-bar" style="color:#10b981"></i></div>
                <div class="fmenu-txt"><div class="fmenu-title">إحصائيات المنصة</div><div class="fmenu-desc">أعداد المستخدمين والمنشورات</div></div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </div>

            <div class="fmenu-section-title">الإعدادات والنمو</div>
            <a href="ads.html" target="_blank" class="fmenu-card">
                <div class="fmenu-icon" style="background:#fffbeb"><i class="fas fa-bullhorn" style="color:#f59e0b"></i></div>
                <div class="fmenu-txt">
                    <div class="fmenu-title" style="color:#b45309">إنشاء إعلان ممول <span class="fmenu-badge" style="background:#f59e0b">جديد</span></div>
                    <div class="fmenu-desc">روّج لمنتجاتك وخدماتك على المنصة</div>
                </div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </a>
            <div class="fmenu-card" onclick="window.subscribeToWebPush(true)">
                <div class="fmenu-icon" style="background:rgba(14,116,144,.12)"><i class="fas fa-bell" style="color:#0E7490"></i></div>
                <div class="fmenu-txt">
                    <div class="fmenu-title">إشعارات الهاتف <span class="fmenu-badge" id="fmenuPushBadge" style="background:#0E7490">تفعيل</span></div>
                    <div class="fmenu-desc">استلم الرسائل والتعليقات حتى والتطبيق مقفول</div>
                </div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </div>
            <div class="fmenu-card" onclick="window.openNotifSoundPicker()">
                <div class="fmenu-icon" style="background:rgba(99,102,241,.12)"><i class="fas fa-music" style="color:#6366f1"></i></div>
                <div class="fmenu-txt">
                    <div class="fmenu-title">صوت الإشعارات</div>
                    <div class="fmenu-desc" id="fmenuSoundDesc">الحالي: الافتراضي</div>
                </div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </div>
            <div class="fmenu-card" onclick="window.toggleClassicTheme && window.toggleClassicTheme()">
                <div class="fmenu-icon" style="background:var(--gold-soft,rgba(182,141,64,.14))"><i class="fas fa-moon" style="color:var(--gold,#B68D40)"></i></div>
                <div class="fmenu-txt">
                    <div class="fmenu-title" id="fmenuThemeTitle">مظهر العرض: النهاري ☀️</div>
                    <div class="fmenu-desc" id="fmenuThemeDesc">اضغط للتبديل إلى الوضع الليلي</div>
                </div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </div>
            <div class="fmenu-card" onclick="window.dlgAlert('ميزة الربح من المنشورات قريباً! 🚀','info','قريباً')">
                <div class="fmenu-icon" style="background:#f5f3ff"><i class="fas fa-money-bill-wave" style="color:#7c3aed"></i></div>
                <div class="fmenu-txt">
                    <div class="fmenu-title">الربح من المنشورات <span class="fmenu-badge" style="background:#7c3aed">قريباً</span></div>
                    <div class="fmenu-desc">اكسب من محتواك ومتابعيك</div>
                </div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </div>
            <div class="fmenu-card" onclick="window.dlgAlert('برنامج الإحالات قريباً! 🚀','info','قريباً')">
                <div class="fmenu-icon" style="background:#fff1f2"><i class="fas fa-gift" style="color:#ef4444"></i></div>
                <div class="fmenu-txt">
                    <div class="fmenu-title">برنامج الإحالات <span class="fmenu-badge" style="background:#ef4444">قريباً</span></div>
                    <div class="fmenu-desc">ادعُ أصدقاءك واكسب مكافآت</div>
                </div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </div>

            <div class="fmenu-section-title">المجتمع</div>
            <div class="fmenu-card" onclick="window.openCommunitiesModal()">
                <div class="fmenu-icon" style="background:#f0f9ff"><i class="fas fa-users-cog" style="color:#0891b2"></i></div>
                <div class="fmenu-txt"><div class="fmenu-title">مجتمعاتي</div><div class="fmenu-desc">تصفّح وإدارة مجتمعاتك</div></div>
                <i class="fas fa-chevron-left fmenu-chevron"></i>
            </div>

            <div style="margin-top:24px">
                <div class="fmenu-card" onclick="window.logoutUser()" style="border-color:#fecaca">
                    <div class="fmenu-icon" style="background:#fef2f2"><i class="fas fa-sign-out-alt" style="color:#ef4444"></i></div>
                    <div class="fmenu-txt"><div class="fmenu-title" style="color:#ef4444">تسجيل الخروج</div><div class="fmenu-desc">الخروج من حسابك</div></div>
                </div>
            </div>
            <div style="text-align:center;color:#94a3b8;font-size:11px;margin-top:24px;padding-bottom:12px">مجتمعنا © 2026</div>
        </div>`;
        document.body.appendChild(ov);
    }
    // تحديث بيانات المستخدم وحالة الإشعارات والمظهر عند كل فتح
    const u = window.currentUser;
    if (u) {
        const d = window.allUsersData?.[u] || {};
        const nm = document.getElementById('fullMenuName');
        const hd = document.getElementById('fullMenuHandle');
        const av = document.getElementById('fullMenuAvatar');
        if (nm) nm.innerText = d.displayName || d.name || u;
        if (hd) hd.innerText = '@' + u;
        if (av) av.src = (window.getUserAvatar ? window.getUserAvatar(u) : (d.profilePic || 'avatar-male.jpg'));
    }
    const pushOn = (window.isNativeAndroidApp?.() || ('Notification' in window && Notification.permission === 'granted')) && localStorage.getItem('mogtam3_push_ok') === '1';
    const pb = document.getElementById('fmenuPushBadge');
    if (pb) {
        pb.textContent = pushOn ? 'مفعّلة' : 'تفعيل';
        pb.style.background = pushOn ? '#10b981' : '#0E7490';
    }
    const sd = document.getElementById('fmenuSoundDesc');
    if (sd && Array.isArray(window.NOTIF_SOUNDS) && typeof window.getNotifSoundId === 'function') {
        const curSnd = window.NOTIF_SOUNDS.find(s => s.id === window.getNotifSoundId()) || window.NOTIF_SOUNDS[0];
        if (curSnd) sd.textContent = 'الحالي: ' + curSnd.name;
    }
    if (typeof window.getClassicTheme === 'function') {
        const isNight = window.getClassicTheme() === 'midnight';
        const ft = document.getElementById('fmenuThemeTitle');
        const fd = document.getElementById('fmenuThemeDesc');
        if (ft) ft.textContent = `مظهر العرض: ${isNight ? 'الليلي 🌙' : 'النهاري ☀️'}`;
        if (fd) fd.textContent = `اضغط للتبديل إلى ${isNight ? 'الوضع النهاري' : 'الوضع الليلي'}`;
    }
    ov.style.display = 'block';
    ov.classList.add('open');
    ov.scrollTop = 0;
    document.body.style.overflow = 'hidden';
    document.getElementById('mobNavAccountBtn')?.classList.add('active');
};

// إعادة توجيه toggleDropdown للقائمة الجديدة عند استدعائها للقائمة الشخصية
window.toggleDropdown = (id) => {
    if (id === 'userMenuDropdown' || id === 'mobileUserMenuDropdown') {
        window.openFullMenu();
        return;
    }
    let e = $(id); if(!e) return;
    if (id === 'notifDropdown') {
        let isOpen = e.style.display === 'flex';
        window.closeNotifPanel();
        ['userMenuDropdown','mobileUserMenuDropdown'].forEach(x => { let el=$(x); if(el) el.style.display='none'; });
        if (!isOpen) {
            // على الموبايل: الـnavbar فيه backdrop-filter، وده بيخلي أي عنصر ابن بداخله بـposition:fixed
            // ينحبس جوه حدود الـnavbar بدل ما ياخد الشاشة كلها. الحل: ننقل القائمة مؤقتاً لتكون
            // مباشرة جوه body وقت الفتح، ونرجعها لمكانها الأصلي جوه notif-container وقت الإغلاق.
            if (window.innerWidth <= 768 && e.parentElement !== document.body) {
                window._notifOriginalParent = e.parentElement;
                window._notifOriginalNext = e.nextSibling;
                document.body.appendChild(e);
            }
            e.style.display = 'flex';
            if (window.innerWidth <= 768) document.body.style.overflow = 'hidden';
            if (window.rerenderNotifications) window.rerenderNotifications();
        }
        return;
    }
    let d = e.style.display === 'block';
    window.closeNotifPanel();
    ['userMenuDropdown','mobileUserMenuDropdown'].forEach(x => { let el=$(x); if(el) el.style.display='none'; });
    if(!d) e.style.display = 'block';
};

window.closeNotifPanel = () => {
    let e = $('notifDropdown');
    if(e) {
        e.style.display = 'none';
        if (window._notifOriginalParent && e.parentElement === document.body) {
            if (window._notifOriginalNext && window._notifOriginalNext.parentElement === window._notifOriginalParent) {
                window._notifOriginalParent.insertBefore(e, window._notifOriginalNext);
            } else {
                window._notifOriginalParent.appendChild(e);
            }
        }
    }
    document.body.style.overflow = 'auto';
};

window.toggleSidebar = () => {
    let s = $('sidebarArea');
    if (!s) return;
    if (window.innerWidth <= 768) {
        s.classList.toggle('mobile-show');
        updateFeedFilterVisibility();
    } else {
        s.classList.toggle('hidden');
    }
};
window.messagesReturnHash = '#/';
window.openMessagesPage = () => {
    if (!window.currentUser) return window.showRegisterModal();
    if (window.location.hash !== '#/messages') {
        window.saveRouteScrollPosition?.();
        window.messagesReturnHash = window.location.hash || '#/';
        history.pushState({ ...(history.state || {}), __messagesRoute: true, returnHash: window.messagesReturnHash }, '', '#/messages');
        handleRouting();
    }
};
window.closeMessagesPage = () => {
    if (window.location.hash !== '#/messages') return;
    if (history.state && history.state.__messagesRoute) history.back();
    else window.location.hash = window.messagesReturnHash || '#/';
}; window.switchProfileTab = (t) => { ['posts','reels','photos','friends','about'].forEach(x => { let e = $('tab-'+x), b = $('btnTab'+x.charAt(0).toUpperCase()+x.slice(1)); if(e) e.style.display = 'none'; if(b) b.classList.remove('active'); }); $('tab-'+t).style.display = 'block'; $('btnTab'+t.charAt(0).toUpperCase()+t.slice(1)).classList.add('active'); };
window.handleGlobalSearch = (q) => {
    let r = $('searchResults');
    if (!r) return;
    if (r.parentElement !== document.body) document.body.appendChild(r);
    const term = String(q || '').trim();
    if (!term) { r.style.display = 'none'; return; }
    const ql = term.toLowerCase();
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    let usersHtml = '';
    let uCount = 0;
    for (let u in (window.allUsersData || {})) {
        let d = window.getDisplayName(u);
        if (d.toLowerCase().includes(ql) || u.toLowerCase().includes(ql)) {
            const av = window.getUserAvatar ? window.getUserAvatar(u) : (window.allUsersData[u]?.profilePic || dA);
            usersHtml += `<a href="#/@${encodeURIComponent(u)}" class="search-result-item" onclick="document.getElementById('searchResults').style.display='none';var g=document.getElementById('globalSearch');if(g)g.value='';" style="text-decoration:none;color:inherit;"><img src="${av}" class="avatar-small" onerror="this.src='avatar-male.jpg'"><div style="display:flex;flex-direction:column;line-height:1.25;min-width:0;"><span style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(d)}</span><span style="font-size:11px;color:var(--text-muted,#64748b);">@${esc(u)}</span></div></a>`;
            if (++uCount >= 12) break;
        }
    }
    let postsHtml = '';
    let pCount = 0;
    const allP = Array.isArray(window.allPosts) ? window.allPosts : [];
    for (let i = 0; i < allP.length && pCount < 6; i++) {
        const p = allP[i];
        const txt = String(p?.text || p?.content || '').trim();
        if (!txt || !txt.toLowerCase().includes(ql)) continue;
        const snippet = txt.length > 70 ? txt.slice(0, 70) + '…' : txt;
        const dn = window.getDisplayName ? window.getDisplayName(p.author) : (p.author || '');
        postsHtml += `<div class="search-result-item" style="cursor:pointer;" onclick="document.getElementById('searchResults').style.display='none';var g=document.getElementById('globalSearch');if(g)g.value='';window.openPostModal&&window.openPostModal('${p.id}');"><div style="width:36px;height:36px;border-radius:10px;background:var(--accent-soft,rgba(29,138,153,0.12));color:var(--accent,#1D8A99);display:flex;align-items:center;justify-content:center;flex-shrink:0;"><i class="fas fa-newspaper"></i></div><div style="display:flex;flex-direction:column;line-height:1.3;min-width:0;text-align:right;"><span style="font-size:12px;font-weight:800;color:var(--text-main);">${esc(dn)}</span><span style="font-size:12px;color:var(--text-muted,#64748b);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(snippet)}</span></div></div>`;
        pCount++;
    }
    let out = '';
    if (usersHtml) out += `<div style="font-size:11px;font-weight:800;color:var(--text-muted,#64748b);padding:4px 8px 6px;">الأشخاص والقنوات</div>${usersHtml}`;
    if (postsHtml) out += `<div style="font-size:11px;font-weight:800;color:var(--text-muted,#64748b);padding:8px 8px 6px;${usersHtml ? 'border-top:1px solid var(--border-color,#e2e8f0);margin-top:6px;' : ''}">المنشورات</div>${postsHtml}`;
    r.innerHTML = out || '<div style="padding:14px;text-align:center;color:var(--text-muted,#64748b);font-weight:600;">لا توجد نتائج مطابقة</div>';
    const inp = $('globalSearch');
    r.style.position = 'fixed';
    r.style.zIndex = '2147483150';
    if (window.innerWidth <= 768) {
        const navH = document.querySelector('.navbar')?.getBoundingClientRect().bottom || 56;
        r.style.top = (navH + 6) + 'px';
        r.style.left = '10px';
        r.style.right = '10px';
        r.style.width = 'auto';
    } else if (inp) {
        const rect = inp.getBoundingClientRect();
        r.style.top = (rect.bottom + 8) + 'px';
        r.style.right = Math.max(12, window.innerWidth - rect.right) + 'px';
        r.style.left = 'auto';
        r.style.width = Math.max(320, rect.width) + 'px';
    }
    r.style.display = 'block';
};
window.searchChatUsers = (q) => { let r=$('chatSearchBox'), f=$('friendsList'), rh=$('msgRequestsHeader'), rl=$('msgRequestsList'); if(!q.trim()){ r.style.display='none'; f.style.display='block'; if(rl&&rl.innerHTML!==''){ rh.style.display='block'; rl.style.display='block'; } return; } f.style.display='none'; rh.style.display='none'; rl.style.display='none'; let h=''; for(let u in window.allUsersData){ if(u===window.currentUser) continue; let d = window.getDisplayName(u); if(d.toLowerCase().includes(q.toLowerCase()) || u.toLowerCase().includes(q.toLowerCase())){ const av = window.getUserAvatar ? window.getUserAvatar(u) : (window.allUsersData[u]?.profilePic||dA); h += `<div class="user-row" onclick="window.openChat('${u}')"><div class="user-info"><img src="${av}" class="avatar-small"><span>${d}</span></div><button class="btn-primary" style="padding:4px 10px;font-size:12px;border-radius:4px;"><i class="fas fa-comment-dots"></i></button></div>`; } } r.innerHTML = h || '<div style="padding:10px;text-align:center;color:#64748b;font-size:14px;">لا توجد نتائج</div>'; r.style.display='block'; };

window.renderSuggestedUsersModal = () => {
    const s = window.getSuggestions ? window.getSuggestions().slice(0, 20) : [];
    let h = '';
    if (s.length === 0) {
        h = '<div class="fh-empty"><i class="fas fa-check-circle" style="font-size:22px;display:block;margin-bottom:8px;opacity:.6;"></i>أنت تتابع بالفعل جميع الأعضاء المقترحين حالياً</div>';
    } else {
        h += `<div class="fh-sec-title"><i class="fas fa-compass" style="color:var(--accent);"></i> أشخاص قد تعرفهم (${s.length})</div>`;
        s.forEach(x => {
            const p = window.getUserAvatar ? window.getUserAvatar(x.name) : (x.data.profilePic || dA);
            const d = window.getDisplayName(x.name);
            const st = x.mutualCount > 0 ? `${x.mutualCount} أصدقاء مشتركون` : (x.isSameLocation ? 'من منطقتك' : `@${x.name}`);
            const isPriv = x.data?.accountPrivacy === 'private';
            h += `<div class="fh-row">
                <a href="#/@${x.name}" class="fh-user" onclick="window.openProfileFromFollowHub('${x.name}',event)">
                    <img src="${p}" onerror="this.src='avatar-male.jpg'">
                    <div class="fh-meta"><strong>${d}</strong><span>${st}${isPriv ? ' · حساب خاص' : ''}</span></div>
                </a>
                <div class="fh-acts">
                    <button class="fh-btn primary" data-follow-target="${x.name}" onclick="event.stopPropagation();window.followUser('${x.name}',this);setTimeout(()=>window.renderSuggestedUsersModal(),350);"><i class="fas fa-user-plus"></i> ${isPriv ? 'طلب متابعة' : 'متابعة'}</button>
                </div>
            </div>`;
        });
    }
    const u = $('usersList');
    if (u) u.innerHTML = h;
};

window.renderInterestsModal = () => { window.selectedInterests = new Set(); let c = $('interestsContainer'), h = ''; if(c) { window.PLATFORM_INTERESTS?.forEach(cat => { h += `<div class="interest-chip" onclick="window.toggleInterest(this, '${cat}')">${cat}</div>`; }); c.innerHTML = h; $('interestsModal').classList.add('show'); document.body.style.overflow = 'hidden'; } };
window.toggleInterest = (el, cat) => { if(window.selectedInterests.has(cat)) { window.selectedInterests.delete(cat); el.classList.remove('selected'); } else { window.selectedInterests.add(cat); el.classList.add('selected'); } };
window.saveUserInterests = () => {
    if (window.selectedInterests.size < 3) return window.dlgAlert("الرجاء اختيار 3 اهتمامات على الأقل ليتم تخصيص المنصة لك.", "warning", "تنبيه");
    let arr = Array.from(window.selectedInterests);
    let btn = $('saveInterestsBtn'), ot = btn.innerText;
    btn.innerText = "جاري الحفظ..."; btn.disabled = true;
    update(ref(db, `users/${window.currentUser}`), { interests: arr }).then(async () => {
        if (window.allUsersData?.[window.currentUser]) window.allUsersData[window.currentUser].interests = arr;
        // اشتراك تلقائي ذكي في قنوات الأخبار المطابقة لاهتمامات العضو الجديد (حتى 4 قنوات)
        try {
            const me = window.currentUser;
            const interestSet = new Set(arr);
            const allBots = Object.entries(window.allUsersData || {}).filter(([, u]) => u && u.isNewsBot);
            let matched = allBots.filter(([, u]) => (u.interests || []).some(i => interestSet.has(i))).map(([id]) => id);
            if (matched.length === 0) matched = allBots.slice(0, 3).map(([id]) => id);
            const toFollow = matched.slice(0, 4);
            if (toFollow.length > 0) {
                const updates = {};
                if (!window.currentFollowing) window.currentFollowing = {};
                toFollow.forEach(cid => {
                    updates[`following/${me}/${cid}`] = true;
                    updates[`followers/${cid}/${me}`] = true;
                    window.currentFollowing[cid] = true;
                    if (window.allUsersData[cid]) {
                        if (!window.allUsersData[cid].followers) window.allUsersData[cid].followers = {};
                        window.allUsersData[cid].followers[me] = true;
                    }
                    set(ref(db, `users/${cid}/followers/${me}`), true).catch(() => {});
                    set(ref(db, `users/${me}/following/${cid}`), true).catch(() => {});
                });
                await update(ref(db), updates).catch(() => {});
                window.renderNewsChannels?.();
                window.renderRSChannels?.();
                const pf = document.getElementById('postsFeed');
                if (pf) pf.dataset.renderedIds = '';
                if (typeof renderFeed === 'function') renderFeed();
            }
        } catch (_) {}
        $('interestsModal').classList.remove('show');
        document.body.style.overflow = 'auto';
        btn.innerText = ot; btn.disabled = false;
        await window.dlgAlert("تم تخصيص تجربتك ومتابعة القنوات المناسبة لاهتماماتك بنجاح! ✨", "success", "تم الحفظ");
        if (window.pendingLocationStep) {
            window.pendingLocationStep = false;
            if (window.renderLocationStepModal) window.renderLocationStepModal();
        }
    }).catch(e => {
        window.dlgAlert("حدث خطأ، يرجى المحاولة مجدداً.", "danger", "خطأ");
        btn.innerText = ot; btn.disabled = false;
    });
};

function listenToPosts() { onValue(query(ref(db,'posts'), orderByChild('timestamp'), limitToLast(60)), s => { let l = []; if(s.exists()){ s.forEach(c => { let p=c.val(); if(!p || c.key.startsWith('pm_') || !p.author) return; p.id=c.key; window.postCache[p.id]=p; if(!p.isNewsBot) l.push(p); }); l.sort((a,b) => b.timestamp - a.timestamp); } window.allPosts = l; window._postsDataLoaded = true; window.renderReelsTopBar();
        if(window.isInitialLoad){
            // ── أول تحميل — اعرض كل المنشورات ──
            window.renderedPostIds = new Set(l.map(p=>p.id));
            if(window.currentUser) renderFeed();
            window.isInitialLoad = false;
            handleRouting();
        } else {
            let hash = window.location.hash;
            if (hash.startsWith('#/post/')) {
                const openPid = decodeURIComponent(hash.replace('#/post/', ''));
                const up = window.postCache[openPid];
                const modalBody = document.getElementById('postModalBody');
                const activeVideo = modalBody && [...modalBody.querySelectorAll('video')].some(v => !v.paused);
                const typingInModal = document.activeElement && document.activeElement.id === 'modalCommentInput';
                const sig = up ? `${Object.keys(up.comments || {}).length}:${Object.keys(up.likes || {}).length}:${up.text || ''}` : '';
                if (up && !activeVideo && !typingInModal && window._openPostSig !== sig) {
                    window._openPostSig = sig;
                    window.openPostLogic(up.id);
                }
            }

            // منشورات جديدة من أي حد
            const newPosts = l.filter(p => !window.renderedPostIds.has(p.id));
            const myNewPosts = newPosts.filter(p => p.author === window.currentUser);
            const othersNewPosts = newPosts.filter(p => p.author !== window.currentUser);

            if (myNewPosts.length > 0) {
                // ── منشوراتي الجديدة من Firebase ──
                myNewPosts.forEach(p => { window.renderedPostIds.add(p.id); window.postCache[p.id] = p; });
                $('newPostsBtn').style.display = 'none';
                // لو _justPublished موجود — المنشور موجود في الفيد من Optimistic UI → لا تكرر
                const hasJustPublished = myNewPosts.some(p => p.id === window._justPublished);
                if (!hasJustPublished) {
                    // منشور قديم رجع من Firebase (مش Optimistic) — أضفه للفيد
                    const pf = document.getElementById('postsFeed');
                    if (pf) pf.dataset.renderedIds = '';
                    if (window.currentUser) renderFeed();
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                }
            }

            if (othersNewPosts.length > 0) {
                // ── منشورات الآخرين — أظهر زر "منشورات جديدة" في الصفحة الرئيسية فقط ──
                const hash = window.location.hash || '';
                const onHome = (!hash || hash === '#' || hash === '#/')
                    && !document.body.classList.contains('messages-route-open')
                    && !document.querySelector('.modal.show, #chatBox.show, #fullMenuOverlay.open, #fbMediaViewer, #profileModalEnhanced.show');
                const total = othersNewPosts.length;
                const nb = $('newPostsBtn');
                if (nb && onHome) {
                    nb.innerHTML = `<i class='fas fa-arrow-up'></i> ${total} منشور جديد`;
                    nb.style.display = 'flex';
                }
            }

            if (newPosts.length === 0) {
                // تحديث الـ cache فقط بدون إعادة رسم
                const ci = new Set(l.map(p=>p.id));
                for(let id of window.renderedPostIds) if(!ci.has(id)) window.renderedPostIds.delete(id);
            }
        } }); }
window.showNewPosts = () => {
    window.renderedPostIds = new Set((window.allPosts || []).map(p => p.id));
    window.renderedNewsIds = new Set((window.allNewsPosts || []).map(p => p.id));
    window._refreshSeenFeedSnapshot?.();
    window.feedLim = 5;
    let pf = document.getElementById('postsFeed');
    if (pf) pf.dataset.renderedIds = '';
    renderFeed();
    const nb = $('newPostsBtn');
    if (nb) nb.style.display = 'none';
    window.scrollTo({ top: 0, behavior: 'smooth' });
};
window.addEventListener('scroll', () => { if((window.innerHeight+window.scrollY) >= document.body.offsetHeight-800){ if(window.feedLim < window.allPosts.length){ window.feedLim += 5; let pf=document.getElementById('postsFeed'); if(pf) pf.dataset.renderedIds=''; renderFeed(); } } });

// ── مشغّل الفيديو الذكي ─────────────────────────────────────
window.toggleVideoMute = (btn) => {
    let wrap = btn.closest('.smart-video-wrap'); if (!wrap) return;
    let vid = wrap.querySelector('video'); if (!vid) return;
    vid.muted = !vid.muted;
    btn.innerHTML = vid.muted ? '<i class="fas fa-volume-mute"></i>' : '<i class="fas fa-volume-up"></i>';
};

// تشغيل/إيقاف الفيديو عند النقر على منطقة الفيديو نفسها (بدون فتح المودال)
document.addEventListener('click', e => {
    let wrap = e.target.closest('.smart-video-wrap');
    if (!wrap) return;
    // لو ضغط على الـ mute button أو overlay، لا تفتح المودال
    if (e.target.closest('.sv-mute-btn')) return;
    let vid = wrap.querySelector('video');
    if (!vid) return;
    if (vid.paused) {
        vid.play();
        wrap.classList.add('playing');
    } else {
        vid.pause();
        wrap.classList.remove('playing');
    }
});

// إيقاف الفيديو تلقائياً لما يختفي عن الشاشة
if ('IntersectionObserver' in window) {
    let vidObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            let vid = entry.target;
            if (!entry.isIntersecting && !vid.paused) {
                vid.pause();
                vid.closest('.smart-video-wrap')?.classList.remove('playing');
            }
        });
    }, { threshold: 0.3 });
    let observeVideos = () => {
        document.querySelectorAll('.smart-video').forEach(v => {
            if (!v.dataset.observed) { vidObserver.observe(v); v.dataset.observed = '1'; }
        });
    };
    // راقب إضافة فيديوهات جديدة للصفحة
    new MutationObserver(observeVideos).observe(document.body, { childList: true, subtree: true });
}

window.renderMediaGallery = (p) => {
    let imgs = (p.images && p.images.length) ? p.images : (p.image ? [p.image] : []);
    let vids = (p.videos && p.videos.length) ? p.videos : (p.video ? [p.video] : []);
    let total = imgs.length + vids.length;
    if (total === 0) return '';
    if (total === 1) {
        if (imgs.length) return `<img src="${imgs[0]}" class="post-media" style="cursor:pointer;" onclick="event.stopPropagation();window.openMediaViewerFor('${p.id}',0)">`;
        return `<div class="smart-video-wrap" onclick="event.stopPropagation();window.openMediaViewerFor('${p.id}',0)"><video src="${vids[0]}" class="post-media smart-video" muted playsinline preload="metadata" style="background:#1e293b;cursor:pointer;"></video><div class="sv-overlay"><i class="fas fa-play sv-play-icon"></i></div><button class="sv-mute-btn" onclick="event.stopPropagation();window.toggleVideoMute(this)"><i class="fas fa-volume-mute"></i></button></div>`;
    }
    let items = [...imgs.map(u => ({ type: 'image', u })), ...vids.map(u => ({ type: 'video', u }))];
    let cls = items.length === 2 ? 'g2' : items.length === 3 ? 'g3' : 'g4';
    let shown = items.slice(0, 4), extra = items.length - 4;
    let html = `<div class="media-gallery ${cls}">` + shown.map((it, i) => {
        let overlay = (i === 3 && extra > 0) ? `<div class="media-gallery-more">+${extra}</div>` : '';
        return it.type === 'image'
            ? `<div class="media-gallery-item" onclick="event.stopPropagation();window.openMediaViewerFor('${p.id||p.postId}',${i})"><img src="${it.u}">${overlay}</div>`
            : `<div class="media-gallery-item" onclick="event.stopPropagation();window.openMediaViewerFor('${p.id||p.postId}',${i})"><video src="${it.u}" muted playsinline preload="metadata"></video><i class="fas fa-play media-gallery-play"></i>${overlay}</div>`;
    }).join('') + `</div>`;
    return html;
};
window.openMediaViewerFor = (postId, idx) => {
    let post = window.postCache[postId] || (window.allNewsPosts || []).find(x => x.id === postId) || (window.allPosts || []).find(x => x.id === postId);
    if (!post) return;
    let imgs = (post.images && post.images.length) ? post.images : (post.image ? [post.image] : []);
    let vids = (post.videos && post.videos.length) ? post.videos : (post.video ? [post.video] : []);
    let items = [...imgs.map(u => ({ type: 'image', u })), ...vids.map(u => ({ type: 'video', u }))];
    const picked = items[idx || 0];
    if (picked && picked.type === 'video' && typeof window.openReelsViewerByPostId === 'function') {
        return window.openReelsViewerByPostId(post, picked.u);
    }
    window.openMediaViewer(items, idx, post);
};

window.openMediaViewer = (items, startIdx, post) => {
    document.body.style.overflow = 'hidden';
    window._fbCurrentPost = post; // ← حفظ المنشور الحالي للدوال أدناه
    let commentsHTML = '';
    if (post.comments && typeof post.comments === 'object') {
        Object.entries(post.comments).map(([id,val]) => ({id,...val})).sort((a,b) => a.timestamp - b.timestamp).forEach(c => {
            let cPic = window.allUsersData[c.author]?.profilePic || 'avatar-male.jpg';
            let cD = window.getDisplayName(c.author);
            let cLikes = c.likes ? Object.keys(c.likes).length : 0;
            let cLiked = window.currentUser && c.likes && !!c.likes[window.currentUser];
            let repliesHTML = '';
            if (c.replies && typeof c.replies === 'object') {
                Object.entries(c.replies).map(([rid,rv]) => ({rid,...rv})).sort((a,b) => a.timestamp - b.timestamp).forEach(r => {
                    let rPic = window.allUsersData[r.author]?.profilePic || 'avatar-male.jpg';
                    let rD = window.getDisplayName(r.author);
                    let rLikes = r.likes ? Object.keys(r.likes).length : 0;
                    let rLiked = window.currentUser && r.likes && !!r.likes[window.currentUser];
                    repliesHTML += `<div style="display:flex;gap:7px;margin-top:8px;margin-right:20px;">
                        <img src="${rPic}" style="width:26px;height:26px;border-radius:50%;object-fit:cover;flex-shrink:0;">
                        <div style="flex:1;">
                            <div style="background:#e2e8f0;border-radius:10px;padding:7px 10px;">
                                <div style="font-weight:700;font-size:12px;">${rD}</div>
                                <div style="font-size:12px;">${r.text||''}</div>
                            </div>
                            <div style="display:flex;gap:12px;margin-top:3px;padding-right:6px;">
                                <span onclick="window.toggleCommentLike('${post.id}','${c.id}','${r.rid}',this)" style="font-size:11px;cursor:pointer;font-weight:700;color:${rLiked?'#ef4444':'#64748b'};">إعجاب${rLikes>0?' '+rLikes:''}</span>
                            </div>
                        </div>
                    </div>`;
                });
            }
            commentsHTML += `<div style="display:flex;gap:8px;margin-bottom:14px;" data-cid="${c.id}">
                <img src="${cPic}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;flex-shrink:0;">
                <div style="flex:1;">
                    <div style="background:#f1f5f9;border-radius:12px;padding:8px 12px;">
                        <div style="font-weight:700;font-size:13px;">${cD}</div>
                        <div style="font-size:13px;">${c.text||''}</div>${window.cmtImgHTML(c.image)}
                    </div>
                    <div style="display:flex;gap:12px;margin-top:4px;padding-right:6px;">
                        <span onclick="window.toggleCommentLike('${post.id}','${c.id}',null,this)" style="font-size:12px;cursor:pointer;font-weight:700;color:${cLiked?'#ef4444':'#64748b'};">إعجاب${cLikes>0?' '+cLikes:''}</span>
                        ${window.currentUser?`<span onclick="window.mvStartReply('${c.id}','${c.author}','${cD}')" style="font-size:12px;cursor:pointer;font-weight:700;color:#2563eb;">رد</span>`:''}
                    </div>
                    ${repliesHTML}
                </div>
            </div>`;
        });
    }
    let likeCount = post.likes ? Object.keys(post.likes).length : 0;
    let isLiked = window.currentUser && post.likes && !!post.likes[window.currentUser];
    let commentInput = window.currentUser ? `
        <div style="display:flex;flex-direction:row-reverse;gap:8px;align-items:center;padding:10px 14px;border-top:1px solid #e2e8f0;flex-shrink:0;">
            <img src="${(window.allUsersData && window.allUsersData[window.currentUser]?.profilePic) || dA}" style="width:34px;height:34px;border-radius:50%;object-fit:cover;flex-shrink:0;border:1.5px solid #e2e8f0;" onerror="this.src='${dA}'">
            <input type="text" id="_mvInpDesktop" placeholder="اكتب تعليقاً..." style="flex:1;border:1.5px solid #e2e8f0;border-radius:20px;padding:8px 14px;font-family:Cairo,sans-serif;font-size:13px;outline:none;direction:rtl;text-align:right;" onkeypress="if(event.key==='Enter')window.mvAddComment('${post.id}','${post.author}')">
            <button onclick="window.mvAddComment('${post.id}','${post.author}')" style="background:linear-gradient(135deg,#6366f1,#2a5298);color:#fff;border:none;border-radius:50%;width:36px;height:36px;cursor:pointer;flex-shrink:0;display:flex;align-items:center;justify-content:center;"><i class="fas fa-paper-plane" style="font-size:13px;"></i></button>
        </div>` : '';
    let actionBar = `
        <div class="post-actions-bar pro-actions-bar" style="padding:8px 12px;">
            <button class="pro-react-pill pro-like-pill${isLiked ? ' is-liked' : ''}" data-count="${likeCount}" onclick="window.toggleLike('${post.id}','${post.author}',this);setTimeout(()=>window.mvRefreshLikeCount('${post.id}'),300)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>
                <span class="lc-count">${likeCount || 'إعجاب'}</span>
            </button>
            <button class="pro-react-pill" onclick="document.getElementById('mvCommentInput')?.focus()">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-2.9-.4-4.1-1L3 21l1.5-4.9A8.5 8.5 0 1 1 21 12z"/><line x1="8.5" y1="10.5" x2="15.5" y2="10.5"/><line x1="8.5" y1="14" x2="13" y2="14"/></svg>
                <span>نقاش</span>
            </button>
        </div>`;

    let ov = document.createElement('div');
    ov.id = 'fbMediaViewer';
    ov.style.cssText = 'position:fixed;inset:0;background:#000;z-index:2147483200;display:flex;direction:ltr;';
    ov.innerHTML = `
        <div class="fb-comments-panel">
            <div class="fb-panel-header">
                <img src="${window.allUsersData[post.author]?.profilePic || 'avatar-male.jpg'}" style="width:38px;height:38px;border-radius:50%;object-fit:cover;flex-shrink:0;">
                <div>
                    <div style="font-weight:700;font-size:14px;">${window.getDisplayName(post.author)}</div>
                    <div style="font-size:11px;color:#64748b;">${window.timeAgo(post.timestamp)}</div>
                </div>
            </div>
            ${post.text ? `<div style="padding:10px 14px;font-size:14px;color:#334155;border-bottom:1px solid #e2e8f0;">${post.text}</div>` : ''}
            ${actionBar}
            <div style="flex:1;overflow-y:auto;padding:14px;" id="_mvListDesktop">
                ${commentsHTML || '<div style="text-align:center;color:#94a3b8;font-size:13px;padding:20px;">لا توجد تعليقات بعد</div>'}
            </div>
            ${commentInput}
        </div>
        <div class="fb-media-main">
            <button class="fb-media-close" onclick="window.closeMediaViewer()" title="إغلاق"><i class="fas fa-times"></i></button>
            <button class="fb-media-download" id="fbMediaDownloadBtn" onclick="event.stopPropagation();window.downloadCurrentMediaViewer()" title="تحميل الصورة"><i class="fas fa-download"></i><span>تحميل</span></button>
            ${items.length > 1 ? `<button class="fb-media-nav fb-media-prev" onclick="window.mediaViewerNav(-1)"><i class="fas fa-chevron-right"></i></button>` : ''}
            <div id="fbMediaContent"></div>
            ${items.length > 1 ? `<button class="fb-media-nav fb-media-next" onclick="window.mediaViewerNav(1)"><i class="fas fa-chevron-left"></i></button>` : ''}
            ${items.length > 1 ? `<div class="fb-media-counter" id="fbMediaCounter"></div>` : ''}
            <!-- شريط الأكشن للموبايل فقط (مخفي على الكمبيوتر بالـCSS) -->
            <div id="fbMobileBar">
                <button onclick="window.toggleLike('${post.id}','${post.author}',this)" data-count="${likeCount}" style="color:${isLiked?'#ef4444':'#fff'}">
                    <i class="${isLiked?'fas':'far'} fa-heart"></i>
                    <span class="lc-count">${likeCount||''}</span>
                </button>
                <button onclick="window.openMvCommentsSheet(true)">
                    <i class="far fa-comment"></i>
                    <span>${post.comments ? Object.keys(post.comments).length : 0} تعليق</span>
                </button>
                <button onclick="event.stopPropagation();window.downloadCurrentMediaViewer()" title="تحميل">
                    <i class="fas fa-download"></i>
                    <span>تحميل</span>
                </button>
            </div>
        </div>

        <!-- Bottom Sheet التعليقات للموبايل -->
        <div id="fbCommentsSheet">
            <div id="fbCommentsSheetBg" onclick="window.closeMvCommentsSheet()"></div>
            <div id="fbCommentsSheetInner">
                <div id="fbCommentsSheetHandle"></div>
                <div id="fbCommentsSheetTitle">التعليقات</div>
                <div id="mvCommentsList" style="flex:1;overflow-y:auto;padding:16px;">
                    ${commentsHTML || '<div style="text-align:center;color:#94a3b8;font-size:14px;padding:30px;">لا توجد تعليقات بعد</div>'}
                </div>
                ${window.currentUser ? `
                <div id="fbCommentsSheetInput" style="display:flex;flex-direction:row-reverse;gap:8px;align-items:center;padding:12px 14px 18px;border-top:1px solid #e2e8f0;">
                    <img src="${(window.allUsersData && window.allUsersData[window.currentUser]?.profilePic) || dA}" style="width:36px;height:36px;border-radius:50%;object-fit:cover;flex-shrink:0;border:1.5px solid #e2e8f0;" onerror="this.src='${dA}'">
                    <input type="text" id="mvCommentInput" placeholder="اكتب تعليقاً..." style="flex:1;border:1.5px solid #e2e8f0;border-radius:20px;padding:10px 16px;font-family:Cairo,sans-serif;font-size:14px;outline:none;direction:rtl;text-align:right;" onkeypress="if(event.key==='Enter')window.mvAddComment('${post.id}','${post.author}')">
                    <button onclick="window.mvAddComment('${post.id}','${post.author}')" style="background:linear-gradient(135deg,#6366f1,#2a5298);color:#fff;border:none;border-radius:50%;width:38px;height:38px;cursor:pointer;flex-shrink:0;display:flex;align-items:center;justify-content:center;"><i class="fas fa-paper-plane" style="font-size:14px;"></i></button>
                </div>` : ''}
            </div>
        </div>`;
    document.body.appendChild(ov);
    window._mvItems = items; window._mvIdx = startIdx || 0; window._mvPost = post;
    window._renderMVContent();

    // نضيف سجل تاريخ وهمي حتى يقوم زر الرجوع (خصوصاً على الهاتف) بإغلاق الشاشة فقط والبقاء في نفس المنشور
    window._mvHistoryPushed = true;
    try { history.pushState({ mediaViewer: true }, '', location.href); } catch (e) {}

    // سحب اللمس للتنقل على الموبايل
    let mc = document.getElementById('fbMediaContent');
    let ts = 0;
    mc.addEventListener('touchstart', e => { ts = e.touches[0].clientX; }, { passive: true });
    mc.addEventListener('touchend', e => {
        let diff = ts - e.changedTouches[0].clientX;
        if (Math.abs(diff) > 40) window.mediaViewerNav(diff > 0 ? 1 : -1);
    }, { passive: true });
};

window._renderMVContent = () => {
    let items = window._mvItems, idx = window._mvIdx, it = items[idx];
    let c = document.getElementById('fbMediaContent'), counter = document.getElementById('fbMediaCounter');
    if (!c) return;
    c.innerHTML = it.type === 'image'
        ? `<img src="${it.u}" style="max-width:100%;max-height:100%;object-fit:contain;display:block;">`
        : `<video src="${it.u}" controls autoplay playsinline style="max-width:100%;max-height:100%;object-fit:contain;display:block;background:#000;"></video>`;
    if (counter) {
        if (items.length <= 8) {
            // نقاط دائرية للتنقل (مناسب للموبايل والكمبيوتر)
            counter.innerHTML = items.map((_, i) =>
                `<span onclick="window._mvGoTo(${i})" style="display:inline-block;width:${i===idx?'20px':'8px'};height:8px;border-radius:10px;background:${i===idx?'#fff':'rgba(255,255,255,.45)'};margin:0 3px;cursor:pointer;transition:all .25s;"></span>`
            ).join('');
        } else {
            counter.innerText = `${idx + 1} / ${items.length}`;
        }
    }
};
window._mvGoTo = (idx) => { window._mvIdx = idx; window._renderMVContent(); };

window.mediaViewerNav = (dir) => {
    window._mvIdx = (window._mvIdx + dir + window._mvItems.length) % window._mvItems.length;
    window._renderMVContent();
};
window.downloadCurrentMediaViewer = () => {
    const it = window._mvItems && window._mvItems[window._mvIdx];
    if (it && it.u && typeof window.downloadMediaFile === 'function') {
        window.downloadMediaFile(it.u, `mogtam3-photo-${Date.now()}`);
    }
};

window.mvStartReply = (commentId, commentAuthor, commentAuthorName) => {
    window.openMvCommentsSheet(false);
    setTimeout(() => {
        let inp = document.getElementById('mvCommentInput'); if (!inp) return;
        inp.dataset.replyTo = commentId;
        inp.dataset.replyAuthor = commentAuthor;
        inp.placeholder = `الرد على ${commentAuthorName}...`;
        inp.value = `@${commentAuthor} `;
        inp.focus();
    }, 350);
};

window.mvAddComment = (postId, postAuthor) => {
    // يبحث عن الـ input في كلا الواجهتين (desktop و mobile)
    let inp = document.getElementById('mvCommentInput') || document.getElementById('_mvInpDesktop');
    if (!inp) return;
    let txt = inp.value.trim(); if (!txt) return;
    let replyTo = inp.dataset.replyTo;
    inp.value = ''; inp.disabled = true;
    inp.placeholder = 'اكتب تعليقاً...'; delete inp.dataset.replyTo; delete inp.dataset.replyAuthor;
    let dbPath = replyTo
        ? `posts/${postId}/comments/${replyTo}/replies`
        : `posts/${postId}/comments`;
    push(ref(db, dbPath), { author: window.currentUser, text: txt, timestamp: Date.now() }).then((ref2) => {
        inp.disabled = false; inp.focus();
        if (postAuthor !== window.currentUser) push(ref(db, `notifications/${postAuthor}`), { type: replyTo ? 'reply' : 'comment', from: window.currentUser, postId, timestamp: Date.now(), read: false });
        let pic = window.allUsersData[window.currentUser]?.profilePic || dA;
        let name = window.getDisplayName(window.currentUser);
        // أضف التعليق في كلا القائمتين
        ['mvCommentsList', '_mvListDesktop'].forEach(listId => {
            let list = document.getElementById(listId); if (!list) return;
            if (replyTo) {
                let cDiv = list.querySelector(`[data-cid="${replyTo}"]`);
                if (cDiv) {
                    let el = document.createElement('div');
                    el.style.cssText = 'display:flex;gap:7px;margin-top:8px;margin-right:20px;';
                    el.innerHTML = `<img src="${pic}" style="width:26px;height:26px;border-radius:50%;object-fit:cover;flex-shrink:0;"><div style="flex:1;"><div style="background:#e2e8f0;border-radius:10px;padding:7px 10px;"><div style="font-weight:700;font-size:12px;">${name}</div><div style="font-size:12px;">${txt}</div></div></div>`;
                    cDiv.appendChild(el);
                }
            } else {
                let el = document.createElement('div');
                el.style.cssText = 'display:flex;gap:8px;margin-bottom:14px;'; el.dataset.cid = ref2.key;
                el.innerHTML = `<img src="${pic}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;flex-shrink:0;"><div style="flex:1;"><div style="background:#f1f5f9;border-radius:12px;padding:8px 12px;"><div style="font-weight:700;font-size:13px;">${name}</div><div style="font-size:13px;">${txt}</div></div><div style="display:flex;gap:12px;margin-top:4px;padding-right:6px;"><span style="font-size:12px;cursor:pointer;font-weight:700;color:#64748b;">إعجاب</span><span onclick="window.mvStartReply('${ref2.key}','${window.currentUser}','${name}')" style="font-size:12px;cursor:pointer;font-weight:700;color:#6366f1;">رد</span></div></div>`;
                if (list.querySelector('[style*="لا توجد"]')) list.innerHTML = '';
                list.appendChild(el);
                list.scrollTop = list.scrollHeight;
            }
        });
    }).catch(() => { inp.disabled = false; });
};

window.mvRefreshLikeCount = (postId) => {};

window.openMvCommentsSheet = (focusInput) => {
    document.getElementById('fbCommentsSheet')?.classList.add('open');
    if (focusInput) setTimeout(() => document.getElementById('mvCommentInput')?.focus(), 350);
};
window.closeMvCommentsSheet = () => {
    document.getElementById('fbCommentsSheet')?.classList.remove('open');
};
window.closeMediaViewer = (fromPopState) => {
    document.getElementById('fbMediaViewer')?.remove();
    document.body.style.overflow = '';
    if (window._mvHistoryPushed) {
        window._mvHistoryPushed = false;
        if (!fromPopState) { try { history.back(); } catch (e) {} }
    }
};

document.addEventListener('keydown', (e) => {
    if (!document.getElementById('fbMediaViewer')) return;
    if (e.key === 'Escape') window.closeMediaViewer();
    else if (e.key === 'ArrowLeft') window.mediaViewerNav(-1);
    else if (e.key === 'ArrowRight') window.mediaViewerNav(1);
});




function createPostHTML(p, cp, it=false, im=false) {
    let dt = window.timeAgo(p.timestamp), dtFull = window.fullDateTime(p.timestamp), ap = window.allUsersData[p.author]?.profilePic || dA, ism = p.author === window.currentUser, ad = window.getDisplayName(p.author), ah = `<span style="font-size:12px;color:var(--text-muted);font-weight:normal;">@${p.author}</span>`, af = '';
    let abg = window.isPlatformAdmin?.(p.author) ? '<span style="background:#7c3aed;color:#fff;padding:2px 6px;border-radius:6px;font-size:10px;margin-right:5px;font-weight:bold;">إدارة</span>' : '';
    let isNewsChannel = !!(p.isNewsBot || window.allUsersData[p.author]?.isNewsBot);
    const isAlreadyFollowing = !!(window.currentFollowing?.[p.author] || window.myFriends?.includes(p.author));
    const isSentFollow = !!(window.sentFollowRequests?.[p.author] || window.sentRequests?.[p.author]);
    const hasIncomingFollow = !!(window.incomingFollowRequests?.[p.author] || window.currentRequests?.[p.author]);
    const isFollowedByAuthor = !!(window.currentFollowers?.[p.author]);
    const isPrivateAuthor = window.allUsersData?.[p.author]?.accountPrivacy === 'private';
    if (window.currentUser && !ism && !isNewsChannel && !isAlreadyFollowing) {
        if (isSentFollow) {
            af = `<button class="btn-primary" data-follow-target="${p.author}" style="padding:2px 10px;font-size:11px;border-radius:6px;margin-right:10px;background:#e2e8f0;color:#0f172a;" disabled><i class="fas fa-clock"></i> تم إرسال الطلب</button>`;
        } else if (hasIncomingFollow) {
            af = `<button class="btn-primary" data-follow-target="${p.author}" style="padding:2px 10px;font-size:11px;border-radius:6px;margin-right:10px;background:#10b981;" onclick="event.stopPropagation();window.acceptFollowRequest('${p.author}',this)"><i class="fas fa-check"></i> قبول المتابعة</button>`;
        } else {
            const fLbl = isPrivateAuthor ? 'طلب متابعة' : (isFollowedByAuthor ? 'رد المتابعة' : 'متابعة');
            af = `<button class="btn-primary" data-action="add" data-follow-target="${p.author}" data-target="${p.author}" style="padding:2px 10px;font-size:11px;border-radius:6px;margin-right:10px;" onclick="event.stopPropagation();window.followUser('${p.author}',this)"><i class="fas fa-user-plus"></i> ${fLbl}</button>`;
        }
    }
    let tbg = it ? `<span style="background:#ff9800;color:#fff;padding:2px 8px;border-radius:12px;font-size:11px;margin-right:10px;font-weight:bold;"><i class="fas fa-fire"></i> رائج</span>` : '', ch = `<div class="post-options-wrap"><button class="post-options-btn" onclick="event.stopPropagation();window.togglePostOptionsMenu('${p.id}')"><i class="fas fa-ellipsis-h"></i></button><div class="post-options-menu" id="postOptMenu_${p.id}">${ism ? `<div onclick="event.stopPropagation();window.closeAllPostOptMenus();window.editPost('${p.id}')"><i class="fas fa-edit"></i> تعديل المنشور</div><div onclick="event.stopPropagation();window.closeAllPostOptMenus();window.deletePost('${p.id}')"><i class="fas fa-trash"></i> حذف المنشور</div><div onclick="event.stopPropagation();window.closeAllPostOptMenus();window.copyPostLink('${p.id}')"><i class="fas fa-link"></i> نسخ رابط المنشور</div>` : `<div onclick="event.stopPropagation();window.closeAllPostOptMenus();window.reportPost('${p.id}','${p.author}')"><i class="fas fa-flag"></i> الإبلاغ عن المنشور</div>`}</div></div>`;
    let hl = window.currentUser ? (p.likes && p.likes[window.currentUser]) : false, hi = hl ? '<i class="fas fa-heart" style="color:#ef4444;"></i>' : '<i class="far fa-heart" style="color:#64748b;"></i>', lc = p.likes ? Object.keys(p.likes).length : 0, lt = lc > 0 ? `<span style="font-size:14px;margin-right:5px;color:#64748b;">${lc}</span>` : `<span style="font-size:14px;margin-right:5px;color:#64748b;">إعجاب</span>`;
    let autoActionText = p.isProfilePicUpdate ? 'قام بتحديث صورته الشخصية' : (p.isCoverUpdate ? 'قام بتحديث صورة الغلاف' : '');
    let st = autoActionText || window.formatMentions(p.text), pb = '', ca = im ? '' : `onclick="window.openPostModal('${p.id}')"`; let isLongP = p.text && (p.text.length > 200 || p.text.split('\n').length > 3); let pTxt = `<div class="post-content ${isLongP && !im ? 'collapsed' : ''}" id="ptxt_${p.id}" style="${autoActionText ? 'font-weight:700;' : ''}">${st}</div>`; if(isLongP && !im) pTxt += `<div class="show-more-btn" onclick="document.getElementById('ptxt_${p.id}').classList.remove('collapsed'); this.style.display='none'; event.stopPropagation();">عرض المزيد</div>`;
    let geoPill = (p._geoLabel && !ism && !isNewsChannel && !isAlreadyFollowing) ? `<span class="post-geo-pill"><i class="fas fa-map-marker-alt"></i> ${p._geoLabel}</span>` : '';
    let headerLeft = `<div style="display:flex; gap:10px; align-items:center;"><a href="#/@${p.author}"><img src="${ap}" class="avatar-small"></a><div style="display:flex; flex-direction:column; line-height:1.2;"><div style="display:flex; align-items:center; flex-wrap:wrap; gap:5px;"><a href="#/@${p.author}" class="post-author" data-hc="${p.author}" style="color:inherit; text-decoration:none;">${ad}</a>${ah} ${abg} ${af} ${tbg}</div><div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:3px;"><a href="#/post/${p.id}" class="post-time" title="${dtFull}" style="color:inherit; text-decoration:none;">${dt}</a>${geoPill}</div></div></div>`;
    if(p.isShare && p.sharedData) { let sap = window.allUsersData[p.sharedData.author]?.profilePic || dA, sst = window.formatMentions(p.sharedData.text), sd = window.getDisplayName(p.sharedData.author); let isLongS = p.sharedData.text && (p.sharedData.text.length > 200 || p.sharedData.text.split('\n').length > 3); let sTxt = `<div class="post-content ${isLongS && !im ? 'collapsed' : ''}" id="stxt_${p.id}" style="font-size:14px;">${sst}</div>`; if(isLongS && !im) sTxt += `<div class="show-more-btn" onclick="document.getElementById('stxt_${p.id}').classList.remove('collapsed'); this.style.display='none'; event.stopPropagation();">عرض المزيد</div>`; pb = `<div class="post-clickable" ${ca}>${pTxt}<div class="shared-post-box" onclick="event.stopPropagation();window.openProfile('${p.sharedData.author}')"><div class="post-header" style="margin-bottom:8px;"><a href="#/@${p.sharedData.author}"><img src="${sap}" class="avatar-small"></a><div style="display:flex; flex-direction:column; line-height:1.2; margin-right:8px;"><a href="#/@${p.sharedData.author}" class="post-author" style="color:inherit; text-decoration:none;">${sd} <span style="font-size:11px;color:#64748b;">@${p.sharedData.author}</span></a><span class="post-time" title="${window.fullDateTime(p.sharedData.timestamp)}">${window.timeAgo(p.sharedData.timestamp)}</span></div></div>${sTxt}${p.sharedData.image || p.sharedData.video ? window.renderMediaGallery(p.sharedData) : ''}</div></div>`; } else {
        // صورة المقال الأصلي للقنوات + اسم المصدر فقط بدون روابط
        let newsImgHtml = '';
        if (p.isNewsBot && p.ogImage) {
            const safeImg = p.ogImage.replace(/'/g, "\\'");
            const safeName = (p.sourceName||'').replace(/'/g, "\\'");
            newsImgHtml = `<div style="margin:8px 0;border-radius:12px;overflow:hidden;cursor:pointer;" onclick="event.stopPropagation();window.openNewsImageViewer('${safeImg}','${safeName}')">
                <img src="${p.ogImage}" style="width:100%;max-height:280px;object-fit:cover;display:block;" onerror="this.parentElement.style.display='none'">
                ${p.sourceName ? `<div style="padding:7px 12px;background:var(--bg-secondary,#f8fafc);border-top:1px solid var(--border-color,#e2e8f0);font-size:12px;color:var(--text-muted,#64748b);display:flex;align-items:center;gap:6px;"><i class='fas fa-newspaper'></i> المصدر: ${window.escHtml ? window.escHtml(p.sourceName) : p.sourceName}</div>` : ''}
            </div>`;
        } else if (p.isNewsBot && p.sourceName) {
            newsImgHtml = `<div style="margin:8px 0 4px;padding:7px 12px;border-radius:10px;background:var(--bg-secondary,#f8fafc);border:1px solid var(--border-color,#e2e8f0);font-size:12px;color:var(--text-muted,#64748b);display:inline-flex;align-items:center;gap:6px;"><i class='fas fa-newspaper'></i> المصدر: ${window.escHtml ? window.escHtml(p.sourceName) : p.sourceName}</div>`;
        }
        const linkPrevHtml = window.renderLinkPreviewHTML ? window.renderLinkPreviewHTML(p) : '';
        pb = `<div class="post-clickable" ${ca}>${pTxt}${newsImgHtml}${linkPrevHtml}${window.renderMediaGallery(p)}</div>`;
    }
    let cmh = ''; if(p.comments && typeof p.comments === 'object') { let ca = Object.entries(p.comments).map(([id,val]) => ({id,...val})).sort((a,b) => a.timestamp - b.timestamp), cs = ca; cs.forEach((c, cix) => { const isExtra = !im && cix < ca.length - 2; const canDelC = window.currentUser && (c.author === window.currentUser || p.author === window.currentUser || window.isPlatformAdmin?.(window.currentUser)); const cDel = canDelC ? `<span class="reply-btn" onclick="window.deleteComment('${p.id}','${c.id}',null)" style="margin-right:5px;color:#ef4444;">حذف</span>` : ''; let cPic = window.allUsersData[c.author]?.profilePic || dA, cD = window.getDisplayName(c.author), sct = window.formatMentions(c.text), rh = ''; let cLikes = c.likes && typeof c.likes === 'object' ? c.likes : {}, cLc = Object.keys(cLikes).length, cLiked = window.currentUser && !!cLikes[window.currentUser]; let cLb = window.currentUser ? `<span class="reply-btn" onclick="window.toggleCommentLike('${p.id}','${c.id}',null,this)" style="margin-right:5px;color:${cLiked?'#ef4444':'inherit'};font-weight:${cLiked?'800':'inherit'};">إعجاب${cLc>0?` <span class="lc-count">${cLc}</span>`:''}</span>` : ''; if(c.replies && typeof c.replies === 'object') { Object.entries(c.replies).map(([rid,val]) => ({rid,...val})).sort((a,b) => a.timestamp - b.timestamp).forEach(r => { let rPic = window.allUsersData[r.author]?.profilePic || dA, rD = window.getDisplayName(r.author), srt = window.formatMentions(r.text), srb = im ? `<span class="reply-btn" onclick="window.prepareReply('${c.id}','${r.author}')" style="margin-top:4px;display:inline-block;margin-right:5px;">رد</span>` : ''; let rDel = (window.currentUser && (r.author === window.currentUser || p.author === window.currentUser || window.isPlatformAdmin?.(window.currentUser))) ? `<span class="reply-btn" onclick="window.deleteComment('${p.id}','${c.id}','${r.rid}')" style="margin-top:4px;display:inline-block;margin-right:5px;color:#ef4444;">حذف</span>` : ''; let rLikes = r.likes && typeof r.likes === 'object' ? r.likes : {}, rLc = Object.keys(rLikes).length, rLiked = window.currentUser && !!rLikes[window.currentUser]; let rLb = window.currentUser ? `<span class="reply-btn" onclick="window.toggleCommentLike('${p.id}','${c.id}','${r.rid}',this)" style="margin-top:4px;display:inline-block;margin-right:5px;color:${rLiked?'#ef4444':'inherit'};font-weight:${rLiked?'800':'inherit'};">إعجاب${rLc>0?` <span class="lc-count">${rLc}</span>`:''}</span>` : ''; rh += `<div class="comment reply-block" data-rid="${r.rid}" style="margin-bottom:8px;"><a href="#/@${r.author}"><img src="${rPic}" class="avatar-small" style="width:24px;height:24px;"></a><div style="flex:1;"><div class="comment-text-box" style="background:#fff;border:1px solid #e2e8f0;margin-bottom:2px;padding:8px 12px;"><a href="#/@${r.author}" class="comment-author" data-hc="${r.author}" style="color:inherit; text-decoration:none; display:block;">${rD}</a><div>${srt}</div>${window.cmtImgHTML(r.image)}</div>${rLb}${srb}${rDel}</div></div>`; }); } let rb = im ? `<span class="reply-btn" onclick="window.prepareReply('${c.id}','${c.author}')">رد</span>` : ''; cmh += `<div class="comment${isExtra ? ' comment-extra' : ''}" data-cid="${c.id}"><a href="#/@${c.author}"><img src="${cPic}" class="avatar-small" style="width:28px;height:28px;"></a><div style="flex:1;"><div class="comment-text-box"><a href="#/@${c.author}" class="comment-author" data-hc="${c.author}" style="color:inherit; text-decoration:none; display:block;">${cD}</a><div>${sct}</div>${window.cmtImgHTML(c.image)}</div>${cLb}${rb}${cDel}${(rh && !im) ? `<span class="reply-btn replies-toggle" onclick="event.stopPropagation();window.toggleReplies(this)" style="margin-right:5px;">عرض الردود (${Object.keys(c.replies).length})</span>` : ''}<div id="replies_${c.id}" class="replies-wrap${(rh && !im) ? ' replies-collapsed' : ''}">${rh}</div></div></div>`; }); if(!im && ca.length > 2) cmh = `<div class="show-all-comments" data-n="${ca.length}" onclick="event.stopPropagation();window.toggleAllComments('${p.id}',this)">عرض كل التعليقات (${ca.length})</div>` + cmh; }
    let myPic = (window.allUsersData && window.allUsersData[window.currentUser]?.profilePic) || dA;
    let cia = (!window.currentUser || cp === 'modal') ? '' : `<div class="comment-input-area" data-cmt-area="1" onclick="event.stopPropagation()"><div class="cmt-prev"></div><img src="${myPic}" class="avatar-small" style="width:32px;height:32px;" onerror="this.src='${dA}'"><input type="text" oninput="window.handleMentionInput(this)" id="commentInp_${cp}_${p.id}" class="comment-input" placeholder="اكتب تعليقاً..." onkeypress="if(event.key==='Enter'){event.preventDefault();window.addComment('${p.id}','${p.author}','${cp}',this)}">${window.cmtAttachHTML()}<button type="button" class="btn-primary" style="padding:8px 15px;border-radius:20px;" onclick="event.stopPropagation();window.addComment('${p.id}','${p.author}','${cp}',this)"><i class="fas fa-paper-plane"></i></button></div>`;
    let admC = (window.currentUser && window.isPlatformAdmin?.(window.currentUser)) ? `<div style="margin-top:10px;padding-top:10px;border-top:1px dashed #cbd5e1;display:flex;gap:10px;justify-content:flex-end;"><button onclick="window.warnUser('${p.author}')" style="background:#f59e0b;color:#fff;border:0;padding:5px 12px;border-radius:6px;cursor:pointer;font-weight:bold;font-family:inherit;font-size:12px;"><i class="fas fa-exclamation-triangle"></i> تحذير</button><button onclick="window.adminDeletePost('${p.id}')" style="background:#ef4444;color:#fff;border:0;padding:5px 12px;border-radius:6px;cursor:pointer;font-weight:bold;font-family:inherit;font-size:12px;"><i class="fas fa-trash"></i> حذف إداري</button></div>` : '';
    const cmtCount = (p.comments && typeof p.comments === 'object') ? Object.keys(p.comments).length : 0;
    const likeSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="${hl ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>`;
    const discussSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.8-.9L3 20.5l1.4-5.1A8.5 8.5 0 1 1 21 11.5z"/></svg>`;
    const repostSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
    const linkSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2"/></svg>`;
    const discussAction = im ? `$('modalCommentInput').focus()` : (cp === 'profile' ? `event.stopPropagation();window.focusPostCommentInput('${p.id}',this)` : `window.openPostModal('${p.id}')`);
    return `<div class="post" data-post-id="${p.id}"><div class="post-header">${headerLeft}${ch}</div>${pb}<div class="post-actions-bar pro-actions-bar"><button class="pro-react-pill pro-like-pill${hl ? ' is-liked' : ''}" data-count="${lc}" onclick="window.toggleLike('${p.id}','${p.author}',this)">${likeSvg}<span class="lc-count">${lc > 0 ? lc : 'إعجاب'}</span></button><button class="pro-react-pill" onclick="${discussAction}">${discussSvg}<span>نقاش${cmtCount > 0 ? ` · ${cmtCount}` : ''}</span></button><button class="pro-react-pill" onclick="window.openShareModal('${p.id}')">${repostSvg}<span>إعادة نشر</span></button><button class="pro-react-pill pro-copy-pill" title="نسخ رابط المنشور" aria-label="نسخ رابط المنشور" onclick="event.stopPropagation();window.copyPostLink('${p.id}')">${linkSvg}</button></div><div class="comments-section" id="commentsSection_${cp}_${p.id}">${cmh}${cia}</div>${admC}</div>`;
}

// ── نظام الخوارزمية الذكية (أولوية غير المقروء + تنويع ومنع احتكار القنوات) ──
window.feedMode = window.feedMode || 'latest'; // latest | top | following

const _SEEN_STORAGE_KEY = 'mogtam3_seen_posts_v1';
let _seenPostMap = {};
try {
    const raw = localStorage.getItem(_SEEN_STORAGE_KEY);
    if (raw) _seenPostMap = JSON.parse(raw) || {};
} catch (_) { _seenPostMap = {}; }

// لقطة ثابتة أثناء الجلسة حتى لا تقفز المنشورات أثناء التمرير؛ تتحدث عند السحب للتحديث أو تغيير التبويب
let _sessionSeenSnapshot = { ..._seenPostMap };
let _seenSaveTimer = null;
const _seenPendingTimers = new Map();

window._refreshSeenFeedSnapshot = () => {
    _sessionSeenSnapshot = { ..._seenPostMap };
};

function _scheduleSaveSeenPosts() {
    if (_seenSaveTimer) return;
    _seenSaveTimer = setTimeout(() => {
        _seenSaveTimer = null;
        try {
            const entries = Object.entries(_seenPostMap);
            if (entries.length > 350) {
                entries.sort((a, b) => b[1] - a[1]);
                _seenPostMap = Object.fromEntries(entries.slice(0, 350));
            }
            localStorage.setItem(_SEEN_STORAGE_KEY, JSON.stringify(_seenPostMap));
        } catch (_) {}
    }, 1800);
}

const _seenPostObserver = (typeof IntersectionObserver !== 'undefined')
    ? new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            const pid = entry.target?.dataset?.postId;
            if (!pid) return;
            if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
                if (_seenPostMap[pid] || _seenPendingTimers.has(pid)) return;
                const t = setTimeout(() => {
                    _seenPendingTimers.delete(pid);
                    _seenPostMap[pid] = Date.now();
                    _scheduleSaveSeenPosts();
                }, 1200);
                _seenPendingTimers.set(pid, t);
            } else if (_seenPendingTimers.has(pid)) {
                clearTimeout(_seenPendingTimers.get(pid));
                _seenPendingTimers.delete(pid);
            }
        });
    }, { threshold: [0.5] })
    : null;

// تنويع ذكي: يمنع تتابع منشورين لنفس الكاتب/القناة ويوازن بين الأعضاء والقنوات الإخبارية
function _diversifyFeedItems(sortedItems) {
    if (!sortedItems || sortedItems.length <= 2) return sortedItems;
    const pool = [...sortedItems];
    const out = [];
    let consecutiveBots = 0;
    let consecutiveHumans = 0;

    while (pool.length > 0) {
        const lastAuthor = out.length > 0 ? out[out.length - 1].p.author : null;
        let pickIdx = -1;

        // إذا ظهر منشوران للأعضاء متتاليان وهناك مقال قناة غير مقروء/قريب، ندخل مقالاً واحداً للتوازن
        if (consecutiveHumans >= 2) {
            pickIdx = pool.findIndex(item => item._isBot && item.p.author !== lastAuthor);
        }
        // منع تتابع مقالين متتاليين من القنوات الإخبارية طالما توجد منشورات لأعضاء
        if (pickIdx === -1 && consecutiveBots >= 1) {
            pickIdx = pool.findIndex(item => !item._isBot && item.p.author !== lastAuthor);
        }
        // منع تتابع منشورين لنفس الكاتب أو نفس القناة
        if (pickIdx === -1 && lastAuthor) {
            pickIdx = pool.findIndex(item => item.p.author !== lastAuthor);
        }
        if (pickIdx === -1) pickIdx = 0;

        const chosen = pool.splice(pickIdx, 1)[0];
        out.push(chosen);
        if (chosen._isBot) {
            consecutiveBots++;
            consecutiveHumans = 0;
        } else {
            consecutiveHumans++;
            consecutiveBots = 0;
        }
    }
    return out;
}

window.setFeedMode = (mode) => {
    window.feedMode = mode;
    window.feedLim = 5;
    window._refreshSeenFeedSnapshot();
    let pf = document.getElementById('postsFeed');
    if (pf) pf.dataset.renderedIds = '';
    // تحديث أزرار التصفية
    document.querySelectorAll('.ff-btn, .feed-filter-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.mode === mode);
    });
    renderFeed();
    // حفظ اختيار المستخدم
    try { localStorage.setItem('feedMode', mode); } catch(e) {}
};

// استعادة اختيار المستخدم
try {
    let saved = localStorage.getItem('feedMode');
    if (saved) window.feedMode = saved;
} catch(e) {}

function renderFeed() {
    let pf = document.getElementById('postsFeed');
    if (!window.currentUser) { if (pf) pf.innerHTML = ''; return; }

    let h = '', sg = window.getSuggestions ? window.getSuggestions() : [];
    let vp = [], tr = [];
    const meData = window.allUsersData[window.currentUser] || {};
    const myLoc = window.parseUserLocation ? window.parseUserLocation(meData.location || '') : { city: '', country: '' };
    const myInterests = new Set(meData.interests || []);
    let myFollowing = meData.following || {};
    const followedHumanSet = new Set(
        [
            ...(window.myFriends || []),
            ...Object.keys(window.currentFollowing || {}),
            ...Object.keys(myFollowing)
        ].filter(u => u && !window.allUsersData?.[u]?.isNewsBot && !u.startsWith('news_'))
    );
    const totalFollowing = followedHumanSet.size;
    const isColdStart = totalFollowing < 3;
    const mode = window.feedMode || 'latest';
    const now = Date.now();
    const freshWindow = 72 * 3600 * 1000; // 72 ساعة للمنشورات غير المشاهدة

    // ── دمج منشورات البوتات مع المنشورات العادية ──
    const allBotPosts = (window.allNewsPosts || [])
        .filter(p => !window.renderedNewsIds || window.renderedNewsIds.has(p.id))
        .map(p => ({ ...p, _isBot: true }));
    const allRegPosts = (window.allPosts || []).filter(p => window.renderedPostIds.has(p.id));
    const seenFeedIds = new Set();
    const combinedPosts = [...allRegPosts, ...allBotPosts].filter(p => {
        if (!p || !p.id || seenFeedIds.has(p.id)) return false;
        seenFeedIds.add(p.id);
        return true;
    });

    combinedPosts.forEach(p => {
        if (window.isEitherBlocked && window.isEitherBlocked(p.author)) return;
        let im   = p.author === window.currentUser;
        let ifR  = window.myFriends.includes(p.author);
        let iBot = !!(p._isBot || window.allUsersData[p.author]?.isNewsBot);
        let iFollowed = !!(myFollowing[p.author] || (window.currentFollowing && window.currentFollowing[p.author]) || (iBot && window.isFollowingChannel?.(p.author)));
        let lc = p.likes    ? Object.keys(p.likes).length    : 0;
        let cc = p.comments ? Object.keys(p.comments).length : 0;
        let it = lc >= 10;

        // للمستخدم الجديد (< 3 متابَعات): نعرض قنوات الأخبار المطابقة لاهتماماته (أو أبرز القنوات) حتى لا يجد شاشة فاضية
        const botInterests = iBot ? (window.allUsersData[p.author]?.interests || []) : [];
        const botMatchesInterest = iBot && (myInterests.size === 0 || botInterests.some(i => myInterests.has(i)));
        if (iBot && !iFollowed && !(isColdStart && mode !== 'following' && botMatchesInterest)) return;

        // حساب القرب الجغرافي بين كاتب المنشور وبلدة المستخدم الحالي
        const authorLoc = !iBot ? (window.allUsersData[p.author]?.location || '') : '';
        const geo = (!im && !iBot && window.getLocationProximity)
            ? window.getLocationProximity(myLoc, authorLoc)
            : { level: 0, label: '' };
        p._geoLevel = geo.level;
        p._geoLabel = (isColdStart && !iFollowed && !ifR && geo.level >= 2) ? 'من منطقتك' : '';

        // حساب نقاط التفاعل مع تلاشي زمني ناعم + أولوية غير المقروء + القرب الجغرافي
        const ageHrs = Math.max(0.1, (now - (p.timestamp || 0)) / 3600000);
        const isSeen = !!_sessionSeenSnapshot[p.id];
        const isUnseenFresh = !isSeen && (now - (p.timestamp || 0)) <= freshWindow;
        const engagement = (lc * 3) + (cc * 6) + ((p.views || 0) * 0.5);
        const affinityBoost = im ? 18 : (ifR ? 22 : (iFollowed ? 15 : 0));
        const humanBoost = iBot ? 0 : 10;
        const geoBoost = geo.level === 3 ? 38 : (geo.level === 2 ? 24 : (geo.level === 1 ? 12 : 0));
        const unseenBoost = isUnseenFresh ? 40 : 0;
        p._score = ((engagement + affinityBoost + humanBoost + geoBoost) / (1 + ageHrs / 18)) + unseenBoost;
        p._isSeen = isSeen;
        p._isUnseenFresh = isUnseenFresh;

        if (mode === 'following') {
            if (im || ifR || iFollowed) vp.push({ p, it, _isBot: iBot });
        } else if (isColdStart) {
            // وضع الاستكشاف للعضو الجديد: يرى منشورات أهل بلدته والأقرب له + أحدث المنشورات العامة + القنوات المناسبة
            if (im || ifR || iFollowed || geo.level >= 2) vp.push({ p, it, _isBot: iBot });
            else tr.push({ p, it, _isBot: iBot });
        } else if (mode === 'top') {
            if (im || ifR || iFollowed) vp.push({ p, it, _isBot: iBot });
            else if (it || geo.level >= 2) tr.push({ p, it, _isBot: iBot });
        } else {
            // الأحدث: منشوراتي + المتابَعون + أقرب المنشورات من بلدتي/المجاورة لها + الرائج
            if (im || ifR || iFollowed) vp.push({ p, it, _isBot: iBot });
            else if (it || (geo.level >= 2 && ageHrs <= 72)) tr.push({ p, it, _isBot: iBot });
        }
    });

    let final = mode === 'following' ? [...vp] : [...vp, ...tr];

    // ── الترتيب حسب الوضع المختار (مع أولوية غير المشاهد + القرب الجغرافي لبلدتك) ──
    if (mode === 'top') {
        final.sort((a, b) => (b.p._score || 0) - (a.p._score || 0));
    } else {
        final.sort((a, b) => {
            // المنشورات الجديدة غير المشاهدة خلال آخر 72 ساعة تتقدم على ما شاهده المستخدم سابقاً
            if (a.p._isUnseenFresh !== b.p._isUnseenFresh) return a.p._isUnseenFresh ? -1 : 1;
            // للأعضاء الجدد أو المنشورات القريبة جداً (نفس المدينة/المحافظة): نرفع أقرب بلد أولاً
            if (isColdStart && (b.p._geoLevel || 0) !== (a.p._geoLevel || 0)) {
                return (b.p._geoLevel || 0) - (a.p._geoLevel || 0);
            }
            // تعزيز زمني لطيف للمنشورات من نفس المدينة (+4 ساعات) أو المجاورة (+2 ساعة)
            const aEff = (a.p.timestamp || 0) + ((a.p._geoLevel === 3 ? 4 : (a.p._geoLevel === 2 ? 2 : 0)) * 3600000);
            const bEff = (b.p.timestamp || 0) + ((b.p._geoLevel === 3 ? 4 : (b.p._geoLevel === 2 ? 2 : 0)) * 3600000);
            return bEff - aEff;
        });
    }

    // تطبيق التنويع الذكي (منع تتابع نفس القناة أو نفس الشخص وموازنة الأعضاء مع القنوات)
    final = _diversifyFeedItems(final);

    let sliced = final.slice(0, window.feedLim || 5);
    const _welcomeReady = Boolean(window._followDataLoaded && window._postsDataLoaded);
    if (_welcomeReady && !isColdStart && window.currentUser) {
        try { localStorage.setItem('mogtam3_welcome_done_' + window.currentUser, '1'); } catch (_) {}
    }
    const _obSig = (isColdStart && _welcomeReady)
        ? `cs:${(window.allPosts || []).some(p => p && p.author === window.currentUser && !p.isNewsBot) ? 1 : 0}:${(meData.profilePic && !(window.isDefaultAvatarUrl && window.isDefaultAvatarUrl(meData.profilePic))) ? 1 : 0}:${(myLoc.city || myLoc.country) ? 1 : 0}:${totalFollowing}:`
        : '';
    let newIds = _obSig + sliced.map(v => v.p.id).join(',');

    // ── لا تعيد الرسم إذا نفس المنشورات ──
    if (pf && pf.dataset.renderedIds === newIds && pf.children.length > 0) {
        document.querySelectorAll('#postsFeed video').forEach(v => { try { window.videoObserver.observe(v); } catch (e) { } });
        if (_seenPostObserver) document.querySelectorAll('#postsFeed .post[data-post-id]').forEach(el => _seenPostObserver.observe(el));
        return;
    }

    // ── احفظ anchor: أول منشور مرئي وموضعه من أعلى الـ viewport ──
    let anchorId = null, anchorOffset = 0;
    if (pf) {
        let posts = pf.querySelectorAll('.post[data-post-id]');
        for (let el of posts) {
            let rect = el.getBoundingClientRect();
            if (rect.bottom > 80) { // 80 = ارتفاع navbar
                anchorId = el.dataset.postId;
                anchorOffset = rect.top; // مسافته من أعلى الشاشة
                break;
            }
        }
    }

    // بطاقة الترحيب للعضو الجديد (لا تظهر قبل تحميل البيانات الحقيقية، وتختفي للأبد بعد إتمام الخطوات أو متابعة 3 حسابات)
    if (_welcomeReady && isColdStart && mode !== 'following') {
        h += createNewUserWelcomeWidget(totalFollowing, myLoc);
    }
    const nearbyWidgetHtml = createNearbyFriendsWidget();
    let nearbyInserted = false;

    let adShown = 0;
    sliced.forEach((v, i) => {
        h += createPostHTML(v.p, 'feed', v.it, false);
        // عرض بطاقة "أصدقاء مقربون من بلدتك" بعد أول منشور (أو الثاني) بشكل عصري
        if (!nearbyInserted && i === (isColdStart ? 0 : 1) && nearbyWidgetHtml) {
            h += nearbyWidgetHtml;
            nearbyInserted = true;
        }
        if (window.currentUser && (i + 1) % 4 === 0 && sg.length > 0) h += createSuggestedFriendsWidget();
        if (window.currentUser && i > 0 && i % 5 === 0) h += window.generateReelsWidgetHTML();
        if (window.activeAds && window.activeAds.length > 0 && ((i + 1) === 3 || ((i + 1) > 3 && (i - 2) % 6 === 0))) h += window.getActiveAdHTML(adShown++);
    });
    if (!nearbyInserted && nearbyWidgetHtml) h += nearbyWidgetHtml;
    // خلاصة قصيرة (أقل من 3 منشورات): نعرض إعلاناً بعد آخر منشور بدل ألا يظهر أي إعلان
    if (window.activeAds && window.activeAds.length > 0 && adShown === 0 && sliced.length > 0) h += window.getActiveAdHTML(0);

    if (pf) {
        pf.innerHTML = h || '<p style="text-align:center;color:#666;padding:20px;">المنشورات تظهر هنا.</p>';
        if (window.activeAds && window.activeAds.length) setTimeout(() => window.__guardFeedAds && window.__guardFeedAds(), 700);
        pf.dataset.renderedIds = newIds;
        document.querySelectorAll('#postsFeed video').forEach(v => { try { window.videoObserver.observe(v); } catch (e) { } });
        if (_seenPostObserver) document.querySelectorAll('#postsFeed .post[data-post-id]').forEach(el => _seenPostObserver.observe(el));

        // ── استعد موضع الـ scroll بدقة باستخدام الـ anchor ──
        if (anchorId) {
            let newEl = pf.querySelector(`.post[data-post-id="${anchorId}"]`);
            if (newEl) {
                // المسافة الجديدة من أعلى الصفحة = scrollY + (موضعه الجديد من viewport - موضعه القديم)
                let newRect = newEl.getBoundingClientRect();
                let diff = newRect.top - anchorOffset;
                if (Math.abs(diff) > 1) {
                    window.scrollBy({ top: diff, behavior: 'instant' });
                }
            }
        }
    }
}

window.toggleLike = (id, htmlAuthor, btn) => {
    if(!window.currentUser) return window.showRegisterModal();
    let cachedPost = window.postCache[id] || (window.allNewsPosts || []).find(x => x.id === id);
    let isNewsBotPost = cachedPost ? !!cachedPost.isNewsBot : !!(window.allUsersData[htmlAuthor]?.isNewsBot);
    let r = ref(db, `${isNewsBotPost ? 'newsPosts' : 'posts'}/${id}/likes/${window.currentUser}`);
    let i = btn ? btn.querySelector('i') : null, svg = btn ? btn.querySelector('svg') : null, sp = btn ? btn.querySelector('.lc-count') : null;
    let wasLiked = btn ? (btn.classList.contains('is-liked') || (i ? i.classList.contains('fas') : false)) : false;
    // تحديث فوري للواجهة (متفائل) قبل تأكيد الخادم — يجعل التفاعل سريعًا وحيويًا
    if (btn) {
        let count = parseInt(btn.dataset.count, 10); if (isNaN(count)) count = 0;
        if (wasLiked) {
            btn.classList.remove('is-liked');
            if (i) { i.className = 'far fa-heart'; i.style.color = '#64748b'; }
            if (svg) svg.setAttribute('fill', 'none');
            count = Math.max(0, count - 1);
        } else {
            btn.classList.add('is-liked');
            if (i) { i.className = 'fas fa-heart'; i.style.color = '#ef4444'; i.style.animation = 'likePopAnim .45s ease'; setTimeout(() => { if (i) i.style.animation = ''; }, 450); }
            if (svg) { svg.setAttribute('fill', 'currentColor'); svg.style.animation = 'likePopAnim .45s ease'; setTimeout(() => { if (svg) svg.style.animation = ''; }, 450); }
            count = count + 1;
            window.playLikeSound();
        }
        btn.dataset.count = count;
        if (sp) sp.innerText = count > 0 ? count : 'إعجاب';
    }
    get(r).then(s => {
        if (s.exists()) { remove(r); }
        else { set(r, true).then(() => { let p = cachedPost || window.allPosts.find(x => x.id === id), tg = p ? p.author : htmlAuthor; if (tg && tg !== window.currentUser) { push(ref(db, `notifications/${tg}`), {type:'like', from:window.currentUser, postId:id, timestamp:Date.now(), read:false}); window.sendMobilePush?.(tg, 'إعجاب جديد — مجتمعنا', `أعجب ${window.getDisplayName(window.currentUser)} بمنشورك`, `/#/post/${id}`, `like-${id}`); } }); }
    });
};

// صوت إعجاب خفيف وهادئ (مولّد برمجيًا، بدون ملفات خارجية)
window.playLikeSound = () => {
    try {
        const ctx = window._likeAudioCtx || (window._likeAudioCtx = new (window.AudioContext || window.webkitAudioContext)());
        if (ctx.state === 'suspended') ctx.resume();
        const now = ctx.currentTime;
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(740, now);
        o.frequency.exponentialRampToValueAtTime(1180, now + 0.09);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.16, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
        o.connect(g); g.connect(ctx.destination);
        o.start(now); o.stop(now + 0.35);
    } catch(e) {}
};

window.toggleCommentLike = (postId, commentId, replyId, btn) => {
    if(!window.currentUser) return window.showRegisterModal();
    let base = replyId ? `posts/${postId}/comments/${commentId}/replies/${replyId}` : `posts/${postId}/comments/${commentId}`;
    let r = ref(db, `${base}/likes/${window.currentUser}`);
    get(r).then(s => {
        if(s.exists()) {
            remove(r);
            if(btn) { btn.style.color = 'inherit'; btn.style.fontWeight = 'inherit'; let sp = btn.querySelector('.lc-count'); if(sp) { let nv = parseInt(sp.innerText) - 1; if(nv > 0) sp.innerText = nv; else sp.remove(); } }
        } else {
            set(r, true).then(() => {
                if(btn) { btn.style.color = '#ef4444'; btn.style.fontWeight = '800'; let sp = btn.querySelector('.lc-count'); if(sp) sp.innerText = parseInt(sp.innerText) + 1; else btn.insertAdjacentHTML('beforeend', ' <span class="lc-count">1</span>'); }
                window.playLikeSound();
                get(ref(db, base)).then(cs => {
                    if(cs.exists()) {
                        let cv = cs.val(), targetAuthor = cv.author;
                        if(targetAuthor && targetAuthor !== window.currentUser) {
                            push(ref(db, `notifications/${targetAuthor}`), {type:'comment_like', from:window.currentUser, postId:postId, timestamp:Date.now(), read:false});
                        }
                    }
                });
            });
        }
    });
};

window.focusPostCommentInput = (id, btn) => {
    if (!window.currentUser) return window.showRegisterModal();
    const postEl = btn?.closest?.('.post');
    const sec = postEl?.querySelector('.comments-section');
    if (sec) sec.classList.add('show-all');
    const inp = postEl?.querySelector('.comment-input') || $(`commentInp_profile_${id}`) || $(`commentInp_feed_${id}`);
    if (inp) {
        inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => inp.focus(), 120);
    } else {
        window.openPostModal(id);
    }
};

window.addComment = async (id, htmlAuthor, px, triggerEl) => {
    if(!window.currentUser) return window.showRegisterModal();
    // يبحث أولاً داخل نفس المنشور الذي ضغط المستخدم عليه (يمنع تعارض الـ IDs بين البروفايل والرئيسية)
    let i = triggerEl?.closest?.('.comment-input-area')?.querySelector('.comment-input') || $(`commentInp_${px}_${id}`);
    if(!i) i = document.querySelector(`[id^="commentInp_"][id$="_${id}"]`);
    if(!i) return;
    let t = i.value.trim(); const ia = i.closest('.comment-input-area'), file = ia && ia._cmtFile;
    if(!t && !file) return;
    let imgUrl = null;
    if (file) {                                                   // نرفع الصورة أولاً ثم ننشر التعليق
        const sb = ia.querySelector('button.btn-primary'); if (sb) { sb.disabled = true; sb.innerHTML = '<i class="fas fa-spinner fa-spin"></i>'; }
        const restore = () => { if (sb) { sb.disabled = false; sb.innerHTML = '<i class="fas fa-paper-plane"></i>'; } };
        try { imgUrl = await window.cmtUpload(file); }
        catch (e) { console.error(e); restore(); return window.dlgAlert('تعذر رفع الصورة. حاول مرة أخرى.', 'danger', 'خطأ'); }
        window.cmtClear(ia); restore();
    }
    let mp = window.allUsersData[window.currentUser]?.profilePic || dA;
    let md = window.getDisplayName(window.currentUser);
    let st = window.formatMentions(t);
    // أضف التعليق في الـ DOM فوراً بدون انتظار Firebase
    let nh = `<div class="comment"><img src="${mp}" class="avatar-small" style="width:28px;height:28px;"><div class="comment-text-box"><div class="comment-author">${md}</div><div>${st}</div>${window.cmtImgHTML(imgUrl)}</div></div>`;
    if(ia) ia.insertAdjacentHTML('beforebegin', nh);
    i.value = '';
    // أرسل لـ Firebase (يدعم المنشورات العادية ومنشورات القنوات)
    let p = window.postCache[id] || window.allPosts.find(x => x.id === id) || (window.allNewsPosts || []).find(x => x.id === id);
    const baseNode = (p?.isNewsBot || window.allUsersData?.[htmlAuthor]?.isNewsBot) ? 'newsPosts' : 'posts';
    const cdata = {author:window.currentUser, text:t, timestamp:Date.now()}; if (imgUrl) cdata.image = imgUrl;
    try {
        const res = await push(ref(db, `${baseNode}/${id}/comments`), cdata);
        if (p) {
            if (!p.comments || typeof p.comments !== 'object') p.comments = {};
            p.comments[res.key] = cdata;
        }
        let tg = p ? p.author : htmlAuthor;
        if(tg && tg !== window.currentUser) { push(ref(db, `notifications/${tg}`), {type:'comment', from:window.currentUser, postId:id, timestamp:Date.now(), read:false}); window.sendMobilePush?.(tg, 'تعليق جديد — مجتمعنا', `علّق ${window.getDisplayName(window.currentUser)} على منشورك`, `/#/post/${id}`, `cmt-${id}`); }
        window.myFriends.forEach(f => { if(t.includes('@'+f)) push(ref(db, `notifications/${f}`), {type:'mention', from:window.currentUser, postId:id, timestamp:Date.now(), read:false}); });
    } catch (err) {
        console.error('addComment error:', err);
        window.dlgAlert('تعذر حفظ التعليق حالياً، تأكد من اتصالك بالإنترنت وحاول مرة أخرى.', 'danger', 'خطأ');
    }
    const mb = $('globalMentionBox'); if (mb) mb.style.display = 'none';
};

window.toggleReplies = (btn) => {
    const box = btn.parentElement && btn.parentElement.querySelector(':scope > .replies-wrap'); if (!box) return;
    const n = box.querySelectorAll('.reply-block').length, hide = !box.classList.contains('replies-collapsed');
    box.classList.toggle('replies-collapsed', hide);
    btn.textContent = hide ? `عرض الردود (${n})` : 'إخفاء الردود';
};
window.toggleAllComments = (pid, btn) => {
    const sec = btn?.closest?.('.comments-section') || document.querySelector(`[data-post-id="${pid}"] .comments-section`); if (!sec) return;
    const on = sec.classList.toggle('show-all');
    btn.textContent = on ? 'إخفاء التعليقات القديمة' : `عرض كل التعليقات (${btn.dataset.n})`;
};
// حذف تعليق/رد: لصاحب التعليق أو صاحب المنشور أو الإدارة
window.deleteComment = async (pid, cid, rid) => {
    if (!window.currentUser) return window.showRegisterModal();
    const p = window.postCache[pid] || window.allPosts.find(x => x.id === pid);
    const node = p && p.comments && p.comments[cid]; const target = rid ? (node && node.replies && node.replies[rid]) : node;
    const allowed = window.isPlatformAdmin?.(window.currentUser) || (target && target.author === window.currentUser) || (p && p.author === window.currentUser);
    if (target && !allowed) return window.dlgAlert('لا تملك صلاحية حذف هذا التعليق.', 'warning', 'غير مسموح');
    const ok = await window.dlgDanger(rid ? 'هل تريد حذف هذا الرد؟' : 'هل تريد حذف هذا التعليق وكل ردوده؟'); if (!ok) return;
    try {
        await remove(ref(db, rid ? `posts/${pid}/comments/${cid}/replies/${rid}` : `posts/${pid}/comments/${cid}`));
        if (p && p.comments) { if (rid) { if (p.comments[cid] && p.comments[cid].replies) delete p.comments[cid].replies[rid]; } else delete p.comments[cid]; }
        document.querySelectorAll(`[data-post-id="${pid}"] ${rid ? `[data-rid="${rid}"]` : `[data-cid="${cid}"]`}, #postModalBody ${rid ? `[data-rid="${rid}"]` : `[data-cid="${cid}"]`}`).forEach(el => el.remove());
        // تحديث «عرض كل التعليقات» وآخر تعليقين بعد الحذف
        if (!rid) document.querySelectorAll(`[data-post-id="${pid}"] .comments-section`).forEach(sec => {
            const cs = [...sec.querySelectorAll(':scope > .comment[data-cid]')];
            cs.forEach((el, i) => el.classList.toggle('comment-extra', i < cs.length - 2));
            const b = sec.querySelector(':scope > .show-all-comments');
            if (b) { if (cs.length <= 2) b.remove(); else { b.dataset.n = cs.length; if (!sec.classList.contains('show-all')) b.textContent = `عرض كل التعليقات (${cs.length})`; } }
        });
    } catch (e) { console.error(e); window.dlgAlert('تعذر حذف التعليق، حاول مرة أخرى.', 'danger', 'خطأ'); }
};

window.openPostLogic = (id) => { let p = window.postCache[id] || window.allPosts.find(x => x.id === id); if(p) { window.renderPostModalLogic(p); } else { get(ref(db, `posts/${id}`)).then(s => { if(s.exists()) { let post = s.val(); post.id = id; window.postCache[id] = post; window.renderPostModalLogic(post); } else { window.dlgAlert("عذراً، هذا المنشور غير موجود.", "warning", "غير موجود"); window.history.back(); } }); } };
window.renderPostModalLogic = (p) => {
    $('modalPostId').value = p.id;
    $('modalPostAuthor').value = p.author;
    $('modalReplyToId').value = "";
    $('modalCommentInput').placeholder = "تعليق...";
    // تحديث صورة المستخدم الحالي في footer المودال
    let myPicEl = $('modalMyPic');
    if (myPicEl && window.currentUser) {
        myPicEl.src = (window.allUsersData && window.allUsersData[window.currentUser]?.profilePic) || dA;
    }
    let lc = p.likes ? Object.keys(p.likes).length : 0, it = lc >= 10;
    $('postModalBody').innerHTML = createPostHTML(p, 'modal', it, true);
    let pf = $('postModalFooter');
    if(pf) pf.style.display = window.currentUser ? 'flex' : 'none';
    let closeBtn = $('postModalCloseBtn');
    if(closeBtn) closeBtn.style.display = 'flex';
    $('postModal').classList.add('show');
    document.body.style.overflow = 'hidden';
    document.querySelectorAll('#postModalBody video').forEach(v => window.videoObserver.observe(v));
};
window.prepareReply = (id, a) => { if(!window.currentUser) return window.showRegisterModal(); $('modalReplyToId').value = id; let i = $('modalCommentInput'); if(!i.value.includes(`@${a}`)) i.value = `@${a} ` + i.value; i.focus(); };
window.submitModalComment = async () => {
    if(!window.currentUser) return window.showRegisterModal();
    let pid = $('modalPostId').value, pAuthor = $('modalPostAuthor').value;
    let rid = $('modalReplyToId').value;
    let i = $('modalCommentInput'), t = i.value.trim();
    const mfoot = $('postModalFooter'), mfile = mfoot && mfoot._cmtFile;
    if(!t && !mfile) return;
    let mimg = null;
    if (mfile) {
        const sb = mfoot.querySelector('button[onclick*="submitModalComment"]'); if (sb) sb.disabled = true;
        try { mimg = await window.cmtUpload(mfile); }
        catch (e) { console.error(e); if (sb) sb.disabled = false; return window.dlgAlert('تعذر رفع الصورة. حاول مرة أخرى.', 'danger', 'خطأ'); }
        window.cmtClear(mfoot); if (sb) sb.disabled = false;
    }
    let mp = (window.allUsersData && window.allUsersData[window.currentUser]?.profilePic) || dA;
    let md = window.getDisplayName(window.currentUser);
    let st = window.formatMentions(t);
    // أضف التعليق في DOM فوراً
    let nh = `<div class="comment"><img src="${mp}" class="avatar-small" style="width:28px;height:28px;"><div class="comment-text-box"><div class="comment-author">${md}</div><div>${st}</div>${window.cmtImgHTML(mimg)}</div></div>`;
    let mb = $('postModalBody');
    let cs = mb ? mb.querySelector('.comments-section') : null;
    let cia = mb ? mb.querySelector('.comment-input-area') : null;
    if(cia) cia.insertAdjacentHTML('beforebegin', nh);
    else if(cs) cs.insertAdjacentHTML('beforeend', nh);
    i.value = ''; $('modalReplyToId').value = ''; i.placeholder = "تعليق...";
    $('globalMentionBox').style.display = 'none';
    let rp = rid ? `posts/${pid}/comments/${rid}/replies` : `posts/${pid}/comments`;
    const mdata = {author:window.currentUser, text:t, timestamp:Date.now()}; if (mimg) mdata.image = mimg;
    push(ref(db, rp), mdata).then(() => {
        let p = window.postCache[pid] || window.allPosts.find(x => x.id === pid);
        if(rid) {
            if(p && p.comments && p.comments[rid]) {
                let ca = p.comments[rid].author;
                if(ca && ca !== window.currentUser) push(ref(db, `notifications/${ca}`), {type:'reply', from:window.currentUser, postId:pid, timestamp:Date.now(), read:false});
            }
        } else {
            let tg = p ? p.author : pAuthor;
            if(tg && tg !== window.currentUser) push(ref(db, `notifications/${tg}`), {type:'comment', from:window.currentUser, postId:pid, timestamp:Date.now(), read:false});
        }
        window.myFriends.forEach(f => { if(t.includes('@'+f)) push(ref(db, `notifications/${f}`), {type:'mention', from:window.currentUser, postId:pid, timestamp:Date.now(), read:false}); });
        if(mb) setTimeout(() => mb.scrollTop = mb.scrollHeight, 100);
    });
};
window.executeShare = () => {
    if(!window.currentUser) return window.showRegisterModal();
    let id = $('sharePostId').value, c = $('shareCaption').value.trim(),
        p = window.postCache[id] || window.allPosts.find(x => x.id === id);
    if(!p) return;
    let oa = p.isShare ? p.sharedData.author : p.author,
        ot = p.isShare ? p.sharedData.text : p.text,
        oi = p.isShare ? p.sharedData.image : p.image,
        ov = p.isShare ? p.sharedData.video : p.video,
        ap = window.allUsersData[oa]?.profilePic || dA,
        st = window.formatMentions(ot), dn = window.getDisplayName(oa);
    $('sharePreview').innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;"><img src="${ap}" style="width:30px;height:30px;border-radius:50%;object-fit:cover;"><strong style="font-size:14px;">${dn}</strong></div><div style="font-size:14px;margin-bottom:8px;">${st}</div>${oi ? `<img src="${oi}" style="width:100%;max-height:150px;object-fit:cover;border-radius:8px;">` : ''}${ov ? `<video src="${ov}" style="width:100%;max-height:150px;background:#000;border-radius:8px;"></video>` : ''}`;
    $('shareModal').classList.add('show');
    document.body.style.overflow = 'hidden';
};

window.publishShare = () => {
    if(!window.currentUser) return window.showRegisterModal();
    let id = $('sharePostId').value, c = $('shareCaption').value.trim(),
        p = window.postCache[id] || window.allPosts.find(x => x.id === id);
    if(!p) return;
    let btn = document.querySelector('#shareModal .btn-primary'), ot = btn ? btn.innerHTML : '';
    if(btn) { btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري النشر...'; btn.disabled = true; }
    let oa = p.isShare ? p.sharedData.author : p.author,
        sd = { author: oa, text: p.isShare ? p.sharedData.text : p.text,
               image: p.isShare ? p.sharedData.image : (p.image || null),
               video: p.isShare ? p.sharedData.video : (p.video || null),
               timestamp: p.isShare ? p.sharedData.timestamp : p.timestamp };
    push(ref(db, 'posts'), { author: window.currentUser, text: c, isShare: true, sharedData: sd, timestamp: Date.now() })
    .then(nr => {
        window.myFriends.forEach(f => { if(c.includes('@'+f)) push(ref(db, `notifications/${f}`), {type:'mention', from:window.currentUser, postId:nr.key, timestamp:Date.now(), read:false}); });
        if(oa !== window.currentUser) push(ref(db, `notifications/${oa}`), {type:'share', from:window.currentUser, postId:id, timestamp:Date.now(), read:false});
        window.closeSharePopup();
        $('shareCaption').value = '';
        window.location.hash = '';
        if(btn) { btn.innerHTML = ot; btn.disabled = false; }
    }).catch(() => { if(btn) { btn.innerHTML = ot; btn.disabled = false; } });
};
window.previewImage = (e) => { let f = e.target.files[0]; if(!f) return; let reader = new FileReader(); reader.onload = (ev) => { let preview = document.getElementById('editModalPicPreview'); let base64Input = document.getElementById('editPicBase64'); if(preview) preview.src = ev.target.result; if(base64Input) base64Input.value = ev.target.result; }; reader.readAsDataURL(f); };
window.compressImageIfNeeded = (file) => {
    const MAX_BYTES = 9.5 * 1024 * 1024; // هامش أمان تحت حد 10 ميجا في كلاودينري
    if (file.size <= MAX_BYTES) return Promise.resolve(file);
    return new Promise((resolve) => {
        let img = new Image(), url = URL.createObjectURL(file);
        img.onload = () => {
            let { width, height } = img;
            let maxDim = 2200;
            if (width > maxDim || height > maxDim) {
                if (width > height) { height = Math.round(height * (maxDim / width)); width = maxDim; }
                else { width = Math.round(width * (maxDim / height)); height = maxDim; }
            }
            let canvas = document.createElement('canvas');
            canvas.width = width; canvas.height = height;
            canvas.getContext('2d').drawImage(img, 0, 0, width, height);
            URL.revokeObjectURL(url);
            let tryQuality = (q) => {
                canvas.toBlob((blob) => {
                    if (!blob) return resolve(file);
                    if (blob.size > MAX_BYTES && q > 0.4) { tryQuality(q - 0.15); return; }
                    resolve(new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }));
                }, 'image/jpeg', q);
            };
            tryQuality(0.85);
        };
        img.onerror = () => resolve(file);
        img.src = url;
    });
};

window.previewMedia = (e, type) => {
    let files = Array.from(e.target.files || []); if (files.length === 0) return;
    if (type === 'video' || type === 'reel') {
        for (let f of files) { if (f.size > 50*1024*1024) { window.dlgAlert("الفيديو كبير جداً! الحد الأقصى 50 ميجا.", "warning", "تنبيه"); return; } }
    }
    if (type === 'reel') {
        // الريلز عنصر واحد فقط، ويستبدل أي تحديد سابق
        window.selectedMediaFiles = [{ file: files[0], type: 'reel', previewUrl: URL.createObjectURL(files[0]) }];
    } else {
        // إزالة أي ريلز محدد سابقًا عند اختيار صور/فيديوهات عادية
        window.selectedMediaFiles = window.selectedMediaFiles.filter(m => m.type !== 'reel');
        files.forEach(f => window.selectedMediaFiles.push({ file: f, type, previewUrl: URL.createObjectURL(f) }));
    }
    e.target.value = '';
    window.renderMediaPreviewGrid();
};

window.renderMediaPreviewGrid = () => {
    let cont = $('postMediaPreviewContainer'), grid = $('postMediaPreviewGrid');
    if (window.selectedMediaFiles.length === 0) { cont.style.display = 'none'; grid.innerHTML = ''; return; }
    cont.style.display = 'block';
    grid.innerHTML = window.selectedMediaFiles.map((m, i) => `
        <div style="position:relative;border-radius:10px;overflow:hidden;aspect-ratio:1/1;background:#000;">
            ${m.type === 'image' ? `<img src="${m.previewUrl}" style="width:100%;height:100%;object-fit:cover;">` : `<video src="${m.previewUrl}" style="width:100%;height:100%;object-fit:cover;" muted></video><i class="fas fa-play" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#fff;font-size:20px;text-shadow:0 2px 6px rgba(0,0,0,.6);"></i>`}
            <span onclick="window.removeOneMediaItem(${i})" style="position:absolute;top:5px;left:5px;background:rgba(0,0,0,.7);color:#fff;cursor:pointer;border-radius:50%;width:24px;height:24px;text-align:center;line-height:24px;font-size:12px;"><i class="fas fa-times"></i></span>
        </div>`).join('');
};

window.removeOneMediaItem = (idx) => { window.selectedMediaFiles.splice(idx, 1); window.renderMediaPreviewGrid(); };

window.removeMediaPreview = () => { window.selectedMediaFiles = []; let pmc=$('postMediaPreviewContainer'),pmg=$('postMediaPreviewGrid'),ppw=$('postUploadProgressWrap'); if(pmc)pmc.style.display='none'; if(pmg)pmg.innerHTML=''; if(ppw)ppw.style.display='none'; };

window.publishPost = async () => {
    let c = $('postContent').value.trim(), items = window.selectedMediaFiles;
    if (!c && items.length === 0) return;
    let bt = $('publishBtn'), ot = bt.innerHTML;
    bt.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري النشر...'; bt.disabled = true;
    let progWrap = $('postUploadProgressWrap'), progBar = $('postUploadProgressBar'), progText = $('postUploadProgressText');
    const setProg = (w, t) => { if(progBar) progBar.style.width = w; if(progText) progText.innerText = t; };
    const showProg = (v) => { if(progWrap) progWrap.style.display = v; };
    let isReel = items.length === 1 && items[0].type === 'reel';
    try {
        let images = [], videos = [], total = items.length;
        if (total > 0) { showProg('block'); setProg('0%', 'جاري تحضير الملفات...'); }
        // تحضير كل الملفات أولاً (ضغط الصور الكبيرة) لمعرفة الحجم الحقيقي النهائي قبل حساب نسبة التحميل
        let finalFiles = [];
        for (let m of items) {
            let f = m.file;
            if (m.type === 'image') f = await window.compressImageIfNeeded(m.file);
            finalFiles.push(f);
        }
        let totalBytes = finalFiles.reduce((s, f) => s + (f.size || 0), 0) || 1;
        let loadedPerFile = new Array(total).fill(0);
        let updateOverall = () => {
            let loaded = loadedPerFile.reduce((s, v) => s + v, 0);
            let pct = Math.min(100, Math.round((loaded / totalBytes) * 100));
            setProg(pct + '%', `جاري رفع ${total > 1 ? total + ' ملفات' : 'الملف'}... ${pct}%`);
        };
        updateOverall();
        for (let i = 0; i < total; i++) {
            let m = items[i], fileToUpload = finalFiles[i];
            let cloudType = m.type === 'reel' ? 'video' : m.type;
            let url;
            try {
                url = await window.uploadToCloudinary(fileToUpload, cloudType, (pct) => {
                    loadedPerFile[i] = (fileToUpload.size || 0) * (pct / 100);
                    updateOverall();
                });
            } catch (errFirst) {
                // محاولة ثانية تلقائية في حال كان الخطأ مؤقتاً (انقطاع شبكة، حد طلبات)
                await new Promise(r => setTimeout(r, 800));
                url = await window.uploadToCloudinary(fileToUpload, cloudType, (pct) => {
                    loadedPerFile[i] = (fileToUpload.size || 0) * (pct / 100);
                    updateOverall();
                });
            }
            loadedPerFile[i] = fileToUpload.size || 0; updateOverall();
            if (m.type === 'image') images.push(url); else videos.push(url);
        }
        setProg('100%', total > 0 ? 'اكتمل الرفع ✅' : '');
        let d = { author: window.currentUser, text: c || (isReel ? 'ريلز جديد 🎦' : ''), timestamp: Date.now() };
        const lp = window.RichComposer?.getPreview('feed');
        if (lp) d.linkPreview = lp;
        if (images.length === 1) d.image = images[0]; else if (images.length > 1) { d.images = images; d.image = images[0]; }
        if (videos.length === 1) d.video = videos[0]; else if (videos.length > 1) { d.videos = videos; d.video = videos[0]; }
        if (isReel) d.isReel = true;
        // البوتات تنشر على newsPosts — المستخدمون العاديون على posts
        // التحقق من نوع الحساب بكل الطرق الممكنة
        const userData = window.allUsersData?.[window.currentUser] || {};
        const isBot = userData.isNewsBot === true || userData.accountType === 'newsBot' || userData.role === 'newsBot';
        const postsPath = isBot ? 'newsPosts' : 'posts';
        if (isBot) { d.isNewsBot = true; d.channelId = window.currentUser; }
        console.log('[Publish] isBot:', isBot, '| path:', postsPath, '| userData:', JSON.stringify(userData).slice(0,100));
        let nr = push(ref(db, postsPath)); await set(nr, d);
        window.myFriends.forEach(f => { if (c.includes('@' + f)) push(ref(db, `notifications/${f}`), { type: 'mention', from: window.currentUser, postId: nr.key, timestamp: Date.now(), read: false }); });
        bt.innerHTML = ot; bt.disabled = false;
        let pc = $('postContent'); if(pc) pc.value = '';
        window.removeMediaPreview();
        window.RichComposer?.clearPreview('feed');
        let gmb = $('globalMentionBox'); if(gmb) gmb.style.display = 'none';
        if (isReel) window.dlgAlert('تم نشر الفيديو بنجاح وإضافته للريلز! 🎬', 'success', 'تم النشر');
        // ✅ إضافة المنشور فوراً للـ memory مرة واحدة فقط بدون تكرار
        const newPostData = { ...d, id: nr.key };
        window.postCache[nr.key] = newPostData;
        if (!window.renderedPostIds) window.renderedPostIds = new Set();
        window.renderedPostIds.add(nr.key);
        if (isBot) {
            if (!window.allNewsPosts) window.allNewsPosts = [];
            if (!window.allNewsPosts.some(p => p.id === nr.key)) window.allNewsPosts.unshift(newPostData);
        } else {
            if (!window.allPosts) window.allPosts = [];
            if (!window.allPosts.some(p => p.id === nr.key)) window.allPosts.unshift(newPostData);
        }
        try {
            window.postCache[nr.key] = newPostData;
            // ✅ flag يمنع الـ Listener من إعادة الرسم لمدة 3 ثواني
            window._justPublished = nr.key;
            setTimeout(() => { window._justPublished = null; }, 3000);
            const pf = document.getElementById('postsFeed');
            if (pf) pf.dataset.renderedIds = '';
            window.feedLim = window.feedLim || 5;
            if (typeof renderFeed === 'function') renderFeed();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch(e) { console.error('renderFeed error:', e); }
    } catch (e) {
        console.error('Publish post error:', e);
        window.dlgAlert("حدث خطأ أثناء الرفع: " + (e?.message || 'غير معروف') + " — يرجى المحاولة مجدداً.", "danger", "خطأ");
        bt.innerHTML = ot; bt.disabled = false; showProg('none');
    }
};
window.deletePost = (id) => { window.dlgDanger("هل تريد حذف هذا المنشور نهائياً؟").then(ok => {
    if(ok) {
        const post = window.postCache?.[id] || window.allPosts?.find(p=>p.id===id) || window.allNewsPosts?.find(p=>p.id===id);
        const isBot = post?.isNewsBot || window.allUsersData?.[post?.author]?.isNewsBot;
        remove(ref(db, `${isBot ? 'newsPosts' : 'posts'}/${id}`));
        window.location.hash='';
    }
}); };

// ============ تعديل المنشور بكل مشتملاته (نص + صور + فيديوهات) ============
window.editMediaItems = []; // {kind:'existing', mediaType:'image'|'video', url} أو {kind:'new', type:'image'|'video', file, previewUrl}
window.editingPostId = null;

window.editPost = (id) => {
    let p = window.postCache[id]; if (!p) return;
    if (p.author !== window.currentUser) return;
    window.editingPostId = id;
    $('editPostContent').value = p.text || '';
    window.editMediaItems = [];
    let imgs = (p.images && p.images.length) ? p.images : (p.image ? [p.image] : []);
    imgs.forEach(u => window.editMediaItems.push({ kind: 'existing', mediaType: 'image', url: u }));
    let vids = (p.videos && p.videos.length) ? p.videos : (p.video ? [p.video] : []);
    vids.forEach(u => window.editMediaItems.push({ kind: 'existing', mediaType: 'video', url: u }));
    window.renderEditMediaGrid();
    let epw = $('editPostUploadProgressWrap'); if (epw) epw.style.display = 'none';
    let bt = $('saveEditPostBtn'); if (bt) { bt.disabled = false; bt.innerHTML = '<em class="fas fa-save"></em> حفظ التعديلات'; }
    $('editPostModal').classList.add('show');
    document.body.style.overflow = 'hidden';
};

window.closeEditPostModal = () => {
    let m = $('editPostModal'); if (m) m.classList.remove('show');
    document.body.style.overflow = 'auto';
    window.editMediaItems = [];
    window.editingPostId = null;
};

window.previewEditMedia = (e, type) => {
    let files = Array.from(e.target.files || []); if (files.length === 0) return;
    if (type === 'video') { for (let f of files) { if (f.size > 50 * 1024 * 1024) { window.dlgAlert("الفيديو كبير جداً! الحد الأقصى 50 ميجا.", "warning", "تنبيه"); return; } } }
    files.forEach(f => window.editMediaItems.push({ kind: 'new', type, file: f, previewUrl: URL.createObjectURL(f) }));
    e.target.value = '';
    window.renderEditMediaGrid();
};

window.renderEditMediaGrid = () => {
    let cont = $('editPostMediaContainer'), grid = $('editPostMediaGrid');
    if (!cont || !grid) return;
    if (window.editMediaItems.length === 0) { cont.style.display = 'none'; grid.innerHTML = ''; return; }
    cont.style.display = 'block';
    grid.innerHTML = window.editMediaItems.map((m, i) => {
        let src = m.kind === 'existing' ? m.url : m.previewUrl;
        let mtype = m.kind === 'existing' ? m.mediaType : m.type;
        return `<div style="position:relative;border-radius:10px;overflow:hidden;aspect-ratio:1/1;background:#000;">
            ${mtype === 'image' ? `<img src="${src}" style="width:100%;height:100%;object-fit:cover;">` : `<video src="${src}" style="width:100%;height:100%;object-fit:cover;" muted></video><i class="fas fa-play" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#fff;font-size:20px;text-shadow:0 2px 6px rgba(0,0,0,.6);"></i>`}
            <span onclick="window.removeEditMediaItem(${i})" style="position:absolute;top:5px;left:5px;background:rgba(0,0,0,.7);color:#fff;cursor:pointer;border-radius:50%;width:24px;height:24px;text-align:center;line-height:24px;font-size:12px;"><i class="fas fa-times"></i></span>
        </div>`;
    }).join('');
};

window.removeEditMediaItem = (idx) => { window.editMediaItems.splice(idx, 1); window.renderEditMediaGrid(); };

window.saveEditPost = async () => {
    let id = window.editingPostId; if (!id) return;
    let text = $('editPostContent').value.trim();
    let items = window.editMediaItems;
    if (!text && items.length === 0) return window.dlgAlert('لا يمكن أن يكون المنشور فارغاً تماماً.', 'warning', 'تنبيه');
    let bt = $('saveEditPostBtn'), ot = bt.innerHTML;
    bt.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري الحفظ...'; bt.disabled = true;
    let progWrap = $('editPostUploadProgressWrap'), progBar = $('editPostUploadProgressBar'), progText = $('editPostUploadProgressText');
    const setProg = (w, t) => { if (progBar) progBar.style.width = w; if (progText) progText.innerText = t; };
    const showProg = (v) => { if (progWrap) progWrap.style.display = v; };
    try {
        let newItems = items.filter(m => m.kind === 'new');
        if (newItems.length > 0) { showProg('block'); setProg('0%', 'جاري تحضير الملفات...'); }
        let finalFiles = [];
        for (let m of newItems) { let f = m.file; if (m.type === 'image') f = await window.compressImageIfNeeded(m.file); finalFiles.push(f); }
        let totalBytes = finalFiles.reduce((s, f) => s + (f.size || 0), 0) || 1;
        let loadedPerFile = new Array(newItems.length).fill(0);
        let updateOverall = () => { let loaded = loadedPerFile.reduce((s, v) => s + v, 0); let pct = Math.min(100, Math.round((loaded / totalBytes) * 100)); setProg(pct + '%', `جاري رفع ${newItems.length > 1 ? newItems.length + ' ملفات' : 'الملف'}... ${pct}%`); };
        if (newItems.length > 0) updateOverall();
        let newUrls = new Array(newItems.length);
        for (let i = 0; i < newItems.length; i++) {
            let m = newItems[i], fileToUpload = finalFiles[i], url;
            try { url = await window.uploadToCloudinary(fileToUpload, m.type, (pct) => { loadedPerFile[i] = (fileToUpload.size || 0) * (pct / 100); updateOverall(); }); }
            catch (errFirst) { await new Promise(r => setTimeout(r, 800)); url = await window.uploadToCloudinary(fileToUpload, m.type, (pct) => { loadedPerFile[i] = (fileToUpload.size || 0) * (pct / 100); updateOverall(); }); }
            loadedPerFile[i] = fileToUpload.size || 0; updateOverall();
            newUrls[i] = url;
        }
        if (newItems.length > 0) setProg('100%', 'اكتمل الرفع ✅');
        // إعادة بناء قوائم الصور والفيديوهات النهائية بنفس ترتيب العرض في نافذة التعديل
        let images = [], videos = [], newIdx = 0;
        items.forEach(m => {
            if (m.kind === 'existing') { if (m.mediaType === 'image') images.push(m.url); else videos.push(m.url); }
            else { let url = newUrls[newIdx++]; if (m.type === 'image') images.push(url); else videos.push(url); }
        });
        // null يحذف الحقل من Firebase في حال لم تعد هناك صور/فيديوهات
        let d = {
            text,
            image: images.length ? images[0] : null,
            images: images.length > 1 ? images : null,
            video: videos.length ? videos[0] : null,
            videos: videos.length > 1 ? videos : null
        };
        await update(ref(db, `posts/${id}`), d);
        bt.innerHTML = ot; bt.disabled = false;
        window.closeEditPostModal();
        window.dlgAlert('تم تعديل المنشور بنجاح ✅', 'success', 'تم الحفظ');
    } catch (e) {
        console.error('Edit post error:', e);
        window.dlgAlert("حدث خطأ أثناء حفظ التعديلات: " + (e?.message || 'غير معروف') + " — يرجى المحاولة مجدداً.", "danger", "خطأ");
        bt.innerHTML = ot; bt.disabled = false; showProg('none');
    }
};

window.togglePostOptionsMenu = (id) => {
    let m = document.getElementById(`postOptMenu_${id}`); if(!m) return;
    let isOpen = m.classList.contains('show');
    window.closeAllPostOptMenus();
    if (!isOpen) m.classList.add('show');
};
window.closeAllPostOptMenus = () => { document.querySelectorAll('.post-options-menu.show').forEach(m => m.classList.remove('show')); };
document.addEventListener('click', () => window.closeAllPostOptMenus());

const OG_WORKER = 'https://red-snowflake-1dad.tarek-hammam-print.workers.dev';
window.getShareLink = (id) => `${OG_WORKER}/og?post=${id}`;
window.copyPostLink = (id) => {
    let link = window.getShareLink(id);
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(() => window.dlgAlert('تم نسخ رابط المنشور ✅\nعند مشاركته على فيسبوك/واتساب سيظهر العنوان والصورة تلقائياً.', 'success', 'تم النسخ')).catch(() => window.dlgAlert(link, 'info', 'رابط المنشور'));
    } else {
        window.dlgAlert(link, 'info', 'رابط المنشور');
    }
};

window.reportPost = (postId, postAuthor) => {
    if (!window.currentUser) return window.showRegisterModal();
    if (postAuthor === window.currentUser) return;
    window.dlgPrompt('سبب الإبلاغ (اختياري):', '', 'مثال: محتوى مخالف، تنمر، إزعاج...').then(reason => {
        if (reason === null) return; // المستخدم ألغى
        push(ref(db, 'reports'), {
            postId: postId,
            postAuthor: postAuthor,
            reportedBy: window.currentUser,
            reason: (reason || '').trim() || 'بدون سبب محدد',
            timestamp: Date.now(),
            status: 'pending'
        }).then(() => {
            window.dlgAlert('تم استلام بلاغك، شكراً لمساعدتك في الحفاظ على المنصة 🙏', 'success', 'تم الإبلاغ');
        }).catch(() => window.dlgAlert('حدث خطأ، حاول مرة أخرى.', 'danger', 'خطأ'));
    });
};
// ── الدول والمحافظات (استهداف جغرافي حقيقي) ──────────────────────────────────
window.populateCountrySelect = (selectEl, selectedCountry) => {
    if (!selectEl || selectEl.dataset.filled === '1') { if (selectedCountry) selectEl.value = selectedCountry; return; }
    COUNTRY_NAMES.forEach(c => {
        let opt = document.createElement('option');
        opt.value = c; opt.innerText = c;
        selectEl.appendChild(opt);
    });
    selectEl.dataset.filled = '1';
    if (selectedCountry) selectEl.value = selectedCountry;
};
window.populateGovernorateSelect = (selectEl, country, selectedGov) => {
    selectEl.innerHTML = '<option value="">المحافظة/الولاية (اختياري)</option>';
    let list = (COUNTRIES_DATA[country] || []);
    if (!country || list.length === 0) { selectEl.disabled = true; return; }
    selectEl.disabled = false;
    list.forEach(g => {
        let opt = document.createElement('option');
        opt.value = g; opt.innerText = g;
        selectEl.appendChild(opt);
    });
    if (selectedGov) selectEl.value = selectedGov;
};
window.onEditCountryChange = () => {
    let country = $('editCountrySelect').value;
    window.populateGovernorateSelect($('editGovernorateSelect'), country);
    $('editLocation').value = country || '';
};
window.onEditGovernorateChange = () => {
    let country = $('editCountrySelect').value, gov = $('editGovernorateSelect').value;
    $('editLocation').value = gov ? `${country} - ${gov}` : country;
};
// يفكك نص الموقع المخزن "الدولة" أو "الدولة - المحافظة" إلى جزأين
window.parseLocationValue = (val) => {
    if (!val) return { country: '', gov: '' };
    let parts = val.split(' - ');
    return { country: parts[0] || '', gov: parts[1] || '' };
};

// يزيل الكلمات الشائعة (محافظة/إمارة/ولاية...) لتسهيل مقارنة الأسماء القادمة من خدمة تحديد المواقع
function normalizeLocName(s) {
    return (s || '').toString().trim()
        .replace(/^(محافظة|إمارة|ولاية|منطقة|مدينة|إقليم)\s+/g, '')
        .replace(/\s+(governorate|province|region|emirate|state)$/i, '')
        .trim().toLowerCase();
}

// مطابقة رمز الدولة ISO (للتحديد التلقائي عبر IP حتى بدون GPS)
const _ISO_TO_AR_COUNTRY = {
    EG: 'مصر', SA: 'السعودية', AE: 'الإمارات', KW: 'الكويت', JO: 'الأردن',
    IQ: 'العراق', MA: 'المغرب', DZ: 'الجزائر', TN: 'تونس', PS: 'فلسطين',
    LB: 'لبنان', SD: 'السودان', LY: 'ليبيا', OM: 'عُمان', QA: 'قطر', BH: 'البحرين'
};

function _matchGeoToOfficial(detectedCountry, detectedRegion, detectedCity, countryCode) {
    let matchedCountry = (countryCode && _ISO_TO_AR_COUNTRY[String(countryCode).toUpperCase()])
        || COUNTRY_NAMES.find(c => c === detectedCountry)
        || COUNTRY_NAMES.find(c => detectedCountry && (c.includes(detectedCountry) || detectedCountry.includes(c)));
    if (!matchedCountry) return { country: '', gov: '', city: detectedCity || detectedRegion || detectedCountry || '' };
    const govList = COUNTRIES_DATA[matchedCountry] || [];
    const matchedGov = govList.find(g => normalizeLocName(g) === normalizeLocName(detectedRegion))
        || govList.find(g => detectedRegion && normalizeLocName(detectedRegion).includes(normalizeLocName(g)))
        || govList.find(g => detectedRegion && normalizeLocName(g).includes(normalizeLocName(detectedRegion)))
        || govList.find(g => detectedCity && (normalizeLocName(g).includes(normalizeLocName(detectedCity)) || normalizeLocName(detectedCity).includes(normalizeLocName(g))));
    return { country: matchedCountry, gov: matchedGov || '', city: detectedCity || '' };
}

async function _attemptIpGeoDetection() {
    try {
        const r = await fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?localityLanguage=ar');
        if (r.ok) {
            const d = await r.json();
            const m = _matchGeoToOfficial((d.countryName || '').trim(), (d.principalSubdivision || '').trim(), (d.city || d.locality || '').trim(), d.countryCode);
            if (m.country) return m;
        }
    } catch (_) {}
    try {
        const r2 = await fetch('https://ipapi.co/json/');
        if (r2.ok) {
            const d2 = await r2.json();
            const m2 = _matchGeoToOfficial((d2.country_name || '').trim(), (d2.region || '').trim(), (d2.city || '').trim(), d2.country_code);
            if (m2.country) return m2;
        }
    } catch (_) {}
    return null;
}

// دالة مشتركة: تحاول التحديد الدقيق عبر GPS أولاً، وعند رفض الإذن أو التأخر تنتقل تلقائياً للتحديد عبر IP بدون إجبار يدوي
function attemptGeoDetection() {
    return new Promise((resolve) => {
        const fallbackIp = async () => resolve(await _attemptIpGeoDetection());
        if (!navigator.geolocation) return fallbackIp();
        navigator.geolocation.getCurrentPosition(async (pos) => {
            try {
                const { latitude, longitude } = pos.coords;
                const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=ar`);
                if (!res.ok) return fallbackIp();
                const data = await res.json();
                const matched = _matchGeoToOfficial(
                    (data.countryName || '').trim(),
                    (data.principalSubdivision || '').trim(),
                    (data.city || data.locality || '').trim(),
                    data.countryCode
                );
                if (matched.country) resolve(matched);
                else fallbackIp();
            } catch (e) { fallbackIp(); }
        }, () => fallbackIp(), { enableHighAccuracy: false, timeout: 4500, maximumAge: 300000 });
    });
}

// تحديد الموقع الجغرافي الفعلي للعضو (يُستخدم من زر "تحديد موقعي تلقائيًا" في تعديل البروفايل)
window.detectMyLocation = async () => {
    const statusEl = $('geoLocStatus');
    const setStatus = (msg) => { if (statusEl) statusEl.innerText = msg; };
    setStatus('جارِ تحديد موقعك تلقائياً...');

    const result = await attemptGeoDetection();
    if (!result) { setStatus('تعذر التحديد التلقائي حالياً — يمكنك الاختيار من القائمة'); return; }
    if (!result.country) { setStatus(`تم تحديد موقعك (${result.city || 'غير معروف'})، لكن الدولة غير مدرجة بعد — الرجاء الاختيار من القائمة`); return; }

    $('editCountrySelect').value = result.country;
    window.populateGovernorateSelect($('editGovernorateSelect'), result.country);
    if (result.gov) {
        $('editGovernorateSelect').value = result.gov;
        $('editLocation').value = `${result.country} - ${result.gov}`;
        setStatus(`✓ تم تحديد موقعك تلقائياً: ${result.country} - ${result.gov}`);
    } else {
        $('editLocation').value = result.country;
        setStatus(`✓ تم تحديد الدولة تلقائياً: ${result.country}${result.city ? ' (بالقرب من ' + result.city + ')' : ''}`);
    }
};

// ═══════════ خطوة تحديد الموقع التلقائية بعد التسجيل ═══════════
window.pendingLocationStep = false;

// ينسّق خطوات الإعداد المطلوبة بعد تسجيل الدخول: الاهتمامات أولاً ثم الموقع الجغرافي التلقائي
window.runOnboardingChecks = (d) => {
    let needsInterests = !d.interests || d.interests.length === 0;
    let needsLocation = !d.locationPrecise;
    window.pendingLocationStep = needsLocation;
    if (needsInterests) {
        setTimeout(() => { if (window.renderInterestsModal) window.renderInterestsModal(); }, 1800);
    } else if (needsLocation) {
        setTimeout(() => { if (window.renderLocationStepModal) window.renderLocationStepModal(); }, 1500);
    }
};

window.renderLocationStepModal = () => {
    $('locStepStatus').innerHTML = '<em class="fas fa-spinner fa-spin"></em> جارِ تحديد موقعك تلقائياً...';
    $('locStepManualWrap').style.display = 'none';
    $('locStepContinueBtn').disabled = true;
    $('locStepContinueBtn').style.opacity = '.5';
    $('locStepContinueBtn').style.cursor = 'not-allowed';
    window.locStepResult = null;
    window.populateCountrySelect($('locStepCountry'));
    $('locationStepModal').classList.add('show');
    document.body.style.overflow = 'hidden';

    attemptGeoDetection().then(result => {
        if (result && result.country) {
            window.locStepResult = `${result.country}${result.gov ? ' - ' + result.gov : ''}`;
            $('locStepCountry').value = result.country;
            window.populateGovernorateSelect($('locStepGov'), result.country, result.gov);
            $('locStepStatus').innerHTML = `<em class="fas fa-check-circle" style="color:#16a34a;"></em> تم تحديد موقعك تلقائياً: <b>${window.locStepResult}</b>`;
            $('locStepManualWrap').style.display = 'block';
            window.enableLocStepContinue();
        } else {
            $('locStepStatus').innerHTML = `<em class="fas fa-info-circle"></em> تعذر التحديد التلقائي حالياً — يمكنك اختيار بلدك من القائمة`;
            $('locStepManualWrap').style.display = 'block';
        }
    });
};

window.onLocStepCountryChange = () => {
    let country = $('locStepCountry').value;
    window.populateGovernorateSelect($('locStepGov'), country);
    window.locStepResult = country || null;
    if (country) window.enableLocStepContinue(); else window.disableLocStepContinue();
};
window.onLocStepGovChange = () => {
    let country = $('locStepCountry').value, gov = $('locStepGov').value;
    window.locStepResult = gov ? `${country} - ${gov}` : country;
};
window.enableLocStepContinue = () => { let b = $('locStepContinueBtn'); b.disabled = false; b.style.opacity = '1'; b.style.cursor = 'pointer'; };
window.disableLocStepContinue = () => { let b = $('locStepContinueBtn'); b.disabled = true; b.style.opacity = '.5'; b.style.cursor = 'not-allowed'; };

window.confirmLocationStep = () => {
    if (!window.locStepResult || !window.currentUser) return;
    let btn = $('locStepContinueBtn'), ot = btn.innerText;
    btn.innerText = 'جارِ الحفظ...'; btn.disabled = true;
    update(ref(db, `users/${window.currentUser}`), { location: window.locStepResult, locationPrecise: true }).then(() => {
        if (!window.allUsersData[window.currentUser]) window.allUsersData[window.currentUser] = {};
        window.allUsersData[window.currentUser].location = window.locStepResult;
        window.allUsersData[window.currentUser].locationPrecise = true;
        $('locationStepModal').classList.remove('show');
        document.body.style.overflow = 'auto';
        btn.innerText = ot; btn.disabled = false;
        window.refreshEligibleAds && window.refreshEligibleAds();
    }).catch(() => {
        btn.innerText = ot; btn.disabled = false;
        window.dlgAlert('حدث خطأ أثناء الحفظ، يرجى المحاولة مجدداً.', 'danger', 'خطأ');
    });
};

window.openEditProfileLogic = () => { let d = window.allUsersData[window.currentUser] || {}; $('editModalPicPreview').src = window.getUserAvatar ? window.getUserAvatar(d) : (d.profilePic || dA); $('editPicBase64').value = (d.profilePic && (!window.isDefaultAvatarUrl || !window.isDefaultAvatarUrl(d.profilePic))) ? d.profilePic : ''; $('editBio').value = d.bio || ''; $('editAccountPrivacy').value = d.accountPrivacy || 'public'; $('editJob').value = d.job || ''; $('editEducation').value = d.education || ''; $('editHobbies').value = d.hobbies || ''; $('editDobProfile').value = d.birthdate || ''; $('editGender').value = d.gender || ''; if ($('geoLocStatus')) $('geoLocStatus').innerText = ''; let loc = window.parseLocationValue(d.location); window.populateCountrySelect($('editCountrySelect'), loc.country); window.populateGovernorateSelect($('editGovernorateSelect'), loc.country, loc.gov); $('editLocation').value = d.location || ''; $('editProfileModal').classList.add('show'); document.body.style.overflow = 'hidden'; };

// =============== دوال البروفايل المطور (عامودين) ===============

window.openProfileLogic = (u) => {
    if (!window.allUsersData[u]) {
        get(ref(db, `users/${u}`)).then(async s => {
            if (s.exists()) {
                window.allUsersData[u] = s.val();
                const friendsSnap = await get(ref(db, `friends/${u}`));
                if (friendsSnap.exists()) {
                    window.allFriendsData[u] = friendsSnap.val();
                }
                window.renderProfileData(u, window.allUsersData[u]);
            } else {
                window.dlgAlert("الحساب غير موجود.", "warning", "غير موجود");
                window.goHome();
            }
        });
    } else {
        window.renderProfileData(u, window.allUsersData[u]);
    }
};

window.openProfilePhotoViewer = async (userId, type = 'avatar') => {
    if (!userId) return;
    const d = (window.allUsersData && window.allUsersData[userId]) || window.currentProfileData || {};
    const imgUrl = type === 'cover'
        ? (d.coverPic || document.getElementById('profCoverImgEnhanced')?.src || '')
        : ((window.getUserAvatar ? window.getUserAvatar(userId) : d.profilePic) || document.getElementById('profPicEnhanced')?.src || dA);
    if (!imgUrl) return;
    const safeUser = String(userId).replace(/[.%$#\[\]\/]/g, '_');
    const pid = `pm_${safeUser}_${type}`;
    let snapVal = null;
    try {
        const s = await get(ref(db, `posts/${pid}`));
        if (s.exists()) snapVal = s.val();
    } catch (_) {}
    const virtualPost = {
        id: pid,
        author: userId,
        text: type === 'cover' ? 'صورة الغلاف' : 'الصورة الشخصية',
        timestamp: (snapVal && snapVal.timestamp) || d.joinedAt || Date.now(),
        image: imgUrl,
        likes: (snapVal && snapVal.likes) || {},
        comments: (snapVal && snapVal.comments) || {}
    };
    window.postCache[pid] = virtualPost;
    window.openMediaViewer([{ type: 'image', u: imgUrl }], 0, virtualPost);
};

window.renderProfileData = (u, d) => {
    const oldModal = document.getElementById('profileModal');
    if (oldModal) oldModal.classList.remove('show');
    
    let modal = document.getElementById('profileModalEnhanced');
    if (modal) modal.remove();
    
    modal = document.createElement('div');
    modal.id = 'profileModalEnhanced';
    modal.className = 'modal';
    
    const isOwnProfile = (u === window.currentUser);
    const iBlockedTarget = !isOwnProfile && !!(window.isUserBlocked && window.isUserBlocked(u));
    const targetBlockedMe = !isOwnProfile && !!(window.isBlockedByUser && window.isBlockedByUser(u));
    const isFriend = window.currentUser ? window.myFriends.includes(u) : false;
    const isFollowing = window.currentUser ? !!(window.currentFollowing[u] || isFriend || (d?.isNewsBot && window.isFollowingChannel?.(u))) : false;
    const isFollowedByTarget = window.currentUser ? !!(window.currentFollowers[u]) : false;
    const hasRequest = window.currentRequests && window.currentRequests[u];
    const sentRequest = window.sentFollowRequests && window.sentFollowRequests[u];
    const avatarSrc = (window.getUserAvatar ? window.getUserAvatar(u) : (d.profilePic || dA)) || dA;

    if (iBlockedTarget || targetBlockedMe) {
        modal.innerHTML = `
            <div class="modal-content" style="max-width: 820px; padding: 20px;">
                <span onclick="window.closeModal('profileModalEnhanced')" class="close-btn"><em class="fas fa-times"></em></span>
                <div class="profile-blocked-shell">
                    <div class="profile-card-enhanced">
                        <div class="profile-cover-enhanced" id="profCoverEnhanced">
                            ${d.coverPic ? `<img src="${d.coverPic}" id="profCoverImgEnhanced">` : '<div style="height:100%;"></div>'}
                        </div>
                        <div class="profile-avatar-enhanced">
                            <img src="${avatarSrc}" id="profPicEnhanced" onerror="this.src='${dA}'">
                        </div>
                        <div class="profile-info-enhanced" style="padding-bottom:10px;">
                            <h1 class="profile-name-enhanced">${window.getDisplayName(u)}</h1>
                            <div class="profile-handle-enhanced">@${u}</div>
                        </div>
                    </div>
                    <div class="profile-blocked-banner">
                        <div class="profile-blocked-icon">⚠️</div>
                        <h3>${iBlockedTarget ? '⚠️ قمت بحظر هذا الحساب' : '⚠️ هذا الحساب محظور'}</h3>
                        <p>${iBlockedTarget
                            ? 'لا يمكنك رؤية منشورات هذا الحساب أو التفاعل معه، ولن يتمكن من مراسلتك حتى تقوم بإلغاء الحظر (يمكنك إلغاء الحظر من هنا أو من قائمة الطلبات ← المحظورون).'
                            : 'عذراً، هذا الحساب محظور ولا يمكنك عرض منشوراته أو صوره أو مراسلته حالياً.'}</p>
                        ${iBlockedTarget ? `<button type="button" class="profile-unblock-btn" onclick="window.unblockUser('${u}')"><i class="fas fa-unlock"></i> إلغاء الحظر</button>` : ''}
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        setTimeout(() => { modal.classList.add('show'); document.body.style.overflow = 'hidden'; }, 10);
        window.currentProfileUser = u;
        window.currentProfileData = d;
        return;
    }
    
    modal.innerHTML = `
        <div class="modal-content" style="max-width: 1100px; padding: 20px;">
            <span onclick="window.closeModal('profileModalEnhanced')" class="close-btn"><em class="fas fa-times"></em></span>
            
            <div class="profile-two-columns">
                <div class="profile-right-col">
                    <div class="profile-card-enhanced">
                        <div class="profile-cover-enhanced" id="profCoverEnhanced">
                            ${d.coverPic ? `<img src="${d.coverPic}" id="profCoverImgEnhanced" style="cursor:pointer;" title="عرض صورة الغلاف" onclick="window.openProfilePhotoViewer('${u}','cover')">` : '<div style="height:100%;"></div>'}
                            ${isOwnProfile ? `<label class="cover-edit-btn-enhanced" onclick="event.stopPropagation()"><i class="fas fa-camera"></i> تغيير الغلاف<input type="file" accept="image/*" style="display:none" onchange="window.previewCoverImageEnhanced(event)"></label>` : ''}
                        </div>
                        
                        <div class="profile-avatar-enhanced">
                            <img src="${avatarSrc}" id="profPicEnhanced" style="cursor:pointer;" title="عرض الصورة الشخصية" onclick="window.openProfilePhotoViewer('${u}','avatar')" onerror="this.src='${dA}'">
                            ${isOwnProfile ? `<label class="avatar-edit-btn" onclick="event.stopPropagation()"><i class="fas fa-camera"></i><input type="file" accept="image/*" style="display:none" onchange="window.previewAvatarEnhanced(event)"></label>` : ''}
                        </div>
                        
                        <div class="profile-info-enhanced">
                            <h1 class="profile-name-enhanced">${window.getDisplayName(u)}</h1>
                            <div class="profile-handle-enhanced">@${u}</div>
                            <p class="profile-bio-enhanced">${d.bio || "لا توجد نبذة تعريفية بعد."}</p>
                            <div class="profile-location-enhanced">
                                <i class="fas fa-map-marker-alt"></i>
                                <span>${d.location || "لم يتم تحديد الموقع"}</span>
                            </div>
                        </div>
                        
                        <div class="profile-stats-enhanced">
                            <div class="stat-item-enhanced">
                                <span class="stat-number-enhanced" id="profStatPostsEnhanced">0</span>
                                <span class="stat-label-enhanced">منشورات</span>
                            </div>
                            <div class="stat-item-enhanced">
                                <span class="stat-number-enhanced" id="profStatPhotosEnhanced">0</span>
                                <span class="stat-label-enhanced">ميديا</span>
                            </div>
                            <div class="stat-item-enhanced">
                                <span class="stat-number-enhanced" id="profStatFriendsEnhanced">0</span>
                                <span class="stat-label-enhanced">متابعون</span>
                            </div>
                        </div>
                        
                        <div class="profile-actions-enhanced" id="profActionsEnhanced">
                            ${window.generateProfileActions(u, isOwnProfile, isFollowing, isFollowedByTarget, sentRequest)}
                        </div>
                        
                        ${d.interests && d.interests.length > 0 ? `
                        <div class="interests-section-enhanced">
                            <div class="interests-title-enhanced">
                                <i class="fas fa-tag"></i> الاهتمامات
                            </div>
                            <div class="interests-list-enhanced">
                                ${d.interests.map(i => `<span class="interest-tag-enhanced">${i}</span>`).join('')}
                            </div>
                        </div>
                        ` : ''}
                        
                        <div class="additional-info-enhanced">
                            ${d.job ? `
                            <div class="info-row-enhanced">
                                <div class="info-icon-enhanced"><i class="fas fa-briefcase"></i></div>
                                <div class="info-content-enhanced">
                                    <div class="info-label-enhanced">المهنة</div>
                                    <div class="info-value-enhanced">${d.job}</div>
                                </div>
                            </div>
                            ` : ''}
                            ${d.education ? `
                            <div class="info-row-enhanced">
                                <div class="info-icon-enhanced"><i class="fas fa-graduation-cap"></i></div>
                                <div class="info-content-enhanced">
                                    <div class="info-label-enhanced">التعليم</div>
                                    <div class="info-value-enhanced">${d.education}</div>
                                </div>
                            </div>
                            ` : ''}
                            ${d.birthdate ? `
                            <div class="info-row-enhanced">
                                <div class="info-icon-enhanced"><i class="fas fa-cake-candles"></i></div>
                                <div class="info-content-enhanced">
                                    <div class="info-label-enhanced">تاريخ الميلاد</div>
                                    <div class="info-value-enhanced">${d.birthdate}</div>
                                </div>
                            </div>
                            ` : ''}
                            ${d.hobbies ? `
                            <div class="info-row-enhanced">
                                <div class="info-icon-enhanced"><i class="fas fa-heart"></i></div>
                                <div class="info-content-enhanced">
                                    <div class="info-label-enhanced">الهوايات</div>
                                    <div class="info-value-enhanced">${d.hobbies}</div>
                                </div>
                            </div>
                            ` : ''}
                        </div>
                    </div>
                </div>
                
                <div class="profile-left-col">
                    <div class="profile-tabs-enhanced">
                        <button class="tab-btn-enhanced active" data-tab="posts">
                            <i class="fas fa-newspaper"></i> المنشورات
                        </button>
                        <button class="tab-btn-enhanced" data-tab="reels">
                            <i class="fas fa-film"></i> الريلز
                        </button>
                        <button class="tab-btn-enhanced" data-tab="media">
                            <i class="fas fa-images"></i> الميديا
                        </button>
                        <button class="tab-btn-enhanced" data-tab="followers">
                            <i class="fas fa-users"></i> المتابعون
                        </button>
                        <button class="tab-btn-enhanced" data-tab="following">
                            <i class="fas fa-user-plus"></i> أتابع
                        </button>
                        <button class="tab-btn-enhanced" data-tab="about">
                            <i class="fas fa-info-circle"></i> حول
                        </button>
                    </div>
                    
                    <div id="profileTabContentEnhanced">
                        <div style="text-align:center; padding:40px;">
                            <i class="fas fa-spinner fa-spin fa-2x" style="color:var(--primary);"></i>
                            <p>جاري التحميل...</p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
    
    document.body.appendChild(modal);
    
    setTimeout(() => {
        modal.classList.add('show');
        document.body.style.overflow = 'hidden';
    }, 10);
    
    window.currentProfileUser = u;
    window.currentProfileData = d;
    
    window.loadProfileTabContent('posts', u);
    
    const tabs = modal.querySelectorAll('.tab-btn-enhanced');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            const tabName = tab.getAttribute('data-tab');
            window.loadProfileTabContent(tabName, u);
        });
    });
    
    window.updateProfileStats(u);
};

window.generateProfileActions = (u, isOwnProfile, isFollowing, isFollowedByTarget, sentRequest) => {
    if (!window.currentUser) {
        return `<button class="btn-primary" onclick="window.showRegisterModal()"><i class="fas fa-sign-in-alt"></i> تسجيل الدخول للتفاعل</button>`;
    }
    
    if (isOwnProfile) {
        return `
            <button class="btn-primary" onclick="window.openEditProfileModal()"><i class="fas fa-edit"></i> تعديل الملف الشخصي</button>
            <a href="ads.html" target="_blank" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none;padding:8px 18px;border-radius:30px;font-weight:700;font-size:14px;background:#fff;border:2px solid #f59e0b;color:#92400e;font-family:Cairo,sans-serif;cursor:pointer;"><i class="fas fa-bullhorn" style="color:#f59e0b;"></i> إعلان ممول</a>
            <button class="btn-secondary" onclick="window.shareProfile('${u}')"><i class="fas fa-share-alt"></i> مشاركة</button>
        `;
    }

    const isBot = !!(window.allUsersData?.[u]?.isNewsBot || u.startsWith('news_'));
    const blockBtn = !isBot
        ? `<button class="btn-secondary" onclick="window.blockUser('${u}')" style="color:#dc2626;border-color:rgba(220,38,38,0.28);"><i class="fas fa-ban"></i> حظر</button>`
        : '';
    
    if (isFollowing) {
        return `
            <button class="btn-primary" onclick="window.openChat('${u}')"><i class="fas fa-comment-dots"></i> رسالة</button>
            <button class="btn-secondary" onclick="window.unfollowUser('${u}')" style="background:#ef4444; color:#fff;"><i class="fas fa-user-minus"></i> إلغاء المتابعة</button>
            <button class="btn-secondary" onclick="window.shareProfile('${u}')"><i class="fas fa-share-alt"></i> مشاركة</button>
            ${blockBtn}
        `;
    }
    
    if (sentRequest) {
        return `
            <button class="btn-secondary" onclick="window.cancelFollowRequest('${u}')"><i class="fas fa-clock"></i> تم إرسال الطلب</button>
            <button class="btn-secondary" onclick="window.shareProfile('${u}')"><i class="fas fa-share-alt"></i> مشاركة</button>
            ${blockBtn}
        `;
    }
    
    return `
        <button class="btn-primary" onclick="window.followUser('${u}',this)"><i class="fas fa-user-plus"></i> ${isFollowedByTarget ? 'متابعة بالمثل' : 'متابعة'}</button>
        <button class="btn-secondary" onclick="window.shareProfile('${u}')"><i class="fas fa-share-alt"></i> مشاركة</button>
        ${blockBtn}
    `;
};

window.loadProfileTabContent = async (tab, userId) => {
    const container = document.getElementById('profileTabContentEnhanced');
    if (!container) return;
    
    const userData = window.allUsersData[userId] || {};
    
    switch(tab) {
        case 'posts':
            await window.renderProfilePostsEnhanced(userId, container);
            break;
        case 'reels':
            await window.renderProfileReelsEnhanced(userId, container);
            break;
        case 'media':
            await window.renderProfileMediaEnhanced(userId, container);
            break;
        case 'followers':
            await window.renderProfileRelationsEnhanced(userId, container, 'followers');
            break;
        case 'following':
            await window.renderProfileRelationsEnhanced(userId, container, 'following');
            break;
        case 'about':
            window.renderProfileAboutEnhanced(userData, container);
            break;
        default:
            await window.renderProfilePostsEnhanced(userId, container);
    }
};

// cache منشورات البوتات
window._botPostsCache = window._botPostsCache || {};
window._botPostsLoading = false;

window.renderProfilePostsEnhanced = async (userId, container) => {
    const isNewsBot = window.allUsersData[userId]?.isNewsBot;
    let posts = [];

    if (isNewsBot) {
        // ✅ استخدم allNewsPosts المحملة في الـ memory أولاً — فورية
        if (window.allNewsPosts && window.allNewsPosts.length > 0) {
            posts = window.allNewsPosts.filter(p => p.author === userId && !p.isReel);
        }
        // لو لسه مش محملة — انتظر max 3 ثواني
        if (posts.length === 0) {
            container.innerHTML = '<div style="text-align:center;padding:40px;"><i class="fas fa-spinner fa-spin fa-2x" style="color:var(--primary);"></i><p>جاري التحميل...</p></div>';
            await new Promise(resolve => {
                let tries = 0;
                const t = setInterval(() => {
                    tries++;
                    if ((window.allNewsPosts && window.allNewsPosts.length > 0) || tries > 15) { clearInterval(t); resolve(); }
                }, 200);
            });
            posts = (window.allNewsPosts || []).filter(p => p.author === userId && !p.isReel);
        }
        // لو لسه فاضية — اجلب بـ query محدود بدل كل newsPosts
        if (posts.length === 0 && !window._botPostsLoading) {
            window._botPostsLoading = true;
            try {
                const snap = await get(query(ref(db, 'newsPosts'), orderByChild('author'), equalTo(userId)));
                if (snap.exists()) {
                    snap.forEach(c => { const p = c.val(); p.id = c.key; window.postCache[p.id] = p; if (!p.isReel) posts.push(p); });
                }
            } catch(e) { console.error(e); }
            window._botPostsLoading = false;
        }
    } else {
        // ✅ مستخدم عادي — يشمل المنشورات والريلز معاً في تبويب المنشورات
        const combinedUserPosts = new Map();
        [...(window.allPosts || []), ...(window._dedicatedReels || [])].forEach(p => {
            if (p && p.author === userId && !p.isNewsBot && !combinedUserPosts.has(p.id)) {
                combinedUserPosts.set(p.id, p);
            }
        });
        posts = [...combinedUserPosts.values()];
        if (posts.length === 0 && (!window.allPosts || window.allPosts.length === 0)) {
            container.innerHTML = '<div style="text-align:center;padding:40px;"><i class="fas fa-spinner fa-spin fa-2x" style="color:var(--primary);"></i><p>جاري التحميل...</p></div>';
            await new Promise(resolve => {
                let tries = 0;
                const t = setInterval(() => { tries++; if ((window.allPosts?.length > 0) || tries > 15) { clearInterval(t); resolve(); } }, 200);
            });
            const m2 = new Map();
            [...(window.allPosts || []), ...(window._dedicatedReels || [])].forEach(p => {
                if (p && p.author === userId && !p.isNewsBot && !m2.has(p.id)) m2.set(p.id, p);
            });
            posts = [...m2.values()];
        }
    }

    posts.sort((a, b) => b.timestamp - a.timestamp);
    // dummy للتوافق مع الكود التالي
    const fakeSnap = { exists: () => false, forEach: () => {} };
    if (false) {
        const snapshot = fakeSnap;
        snapshot.forEach(child => {
            const post = child.val(); post.id = child.key; window.postCache[post.id] = post;
            if (post.author === userId) posts.push(post);
        });
    }
    
    // allPosts تحوي آخر 500 منشور فقط؛ نجلب كل منشورات وريلز هذا المستخدم مباشرة حتى لا يختفي القديم منها
    const fetchAllOfUser = async () => {
        if (isNewsBot) return posts;
        try {
            const snap = await get(query(ref(db, 'posts'), orderByChild('author'), equalTo(userId)));
            const map = new Map(posts.map(x => [x.id, x]));
            snap.forEach(c => { const x = c.val(); x.id = c.key; if (!x.isNewsBot) { if (!map.has(x.id)) { window.postCache[x.id] = x; map.set(x.id, x); } } });
            return [...map.values()].sort((m, n) => n.timestamp - m.timestamp);
        } catch (e) { console.warn('fetch user posts', e); return posts; }
    };
    if (posts.length === 0) posts = await fetchAllOfUser();

    if (posts.length === 0) {
        container.innerHTML = `
            <div style="text-align:center; padding:60px 20px; background:var(--card-bg); border-radius:var(--radius-md); border:1px solid var(--border-color);">
                <i class="fas fa-newspaper" style="font-size:48px; color:var(--text-muted); margin-bottom:15px; display:block;"></i>
                <p style="color:var(--text-muted);">لا توجد منشورات بعد</p>
                ${userId === window.currentUser ? '<button class="btn-primary" onclick="document.getElementById(\'postContent\')?.focus(); window.closeModal(\'profileModalEnhanced\');"><i class="fas fa-plus"></i> أنشئ منشوراً الآن</button>' : ''}
            </div>`;
        return;
    }

    // عرض تدريجي: 5 منشورات ثم المزيد تلقائياً عند التمرير (مع زر احتياطي)
    const PAGE = 5; let shown = PAGE, curList = [], io = null;
    const chunk = (arr) => arr.map(post => { window.postCache[post.id] = post; const lc = post.likes ? Object.keys(post.likes).length : 0; return createPostHTML(post, 'profile', lc >= 10, false); }).join('');
    const moreBox = () => '<div class="profile-more" style="text-align:center;padding:14px 0;"><button type="button" class="btn-secondary" style="padding:9px 22px;border-radius:999px;font-weight:800;">عرض المزيد من المنشورات</button></div>';
    const arm = () => {
        if (io) io.disconnect();
        const box = container.querySelector('.profile-more'); if (!box) return;
        const more = () => {
            if (!document.body.contains(container)) { if (io) io.disconnect(); return; }
            const start = shown; shown = Math.min(shown + PAGE, curList.length);
            box.insertAdjacentHTML('beforebegin', chunk(curList.slice(start, shown)));
            container.querySelectorAll('video').forEach(v => window.videoObserver?.observe(v));
            if (shown >= curList.length) { box.remove(); if (io) io.disconnect(); } else { io.unobserve(box); io.observe(box); }
        };
        box.querySelector('button').onclick = more;
        io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { rootMargin: '600px 0px' });
        io.observe(box);
    };
    const draw = (list) => {
        curList = list; shown = Math.min(Math.max(shown, PAGE), list.length);
        container.innerHTML = '<div class="profile-posts-list">' + chunk(list.slice(0, shown)) + (shown < list.length ? moreBox() : '') + '</div>'; void container.offsetHeight;
        container.querySelectorAll('video').forEach(v => window.videoObserver?.observe(v));
        arm();
        // المتصفح قد لا يرسم المنشورات داخل مودال يتحرك (transform) حتى يحدث تفاعل: نُجبر إعادة الرسم بعد انتهاء الحركة
        const nudge = () => {
            if (!document.body.contains(container)) return;
            const lst = container.firstElementChild, sc = container.closest('.modal');
            if (lst) { lst.style.willChange = 'transform'; void lst.offsetHeight; requestAnimationFrame(() => { lst.style.willChange = ''; }); }
            if (sc) { const y = sc.scrollTop; sc.scrollTop = y + 1; sc.scrollTop = y; }
        };
        requestAnimationFrame(nudge); [150, 450, 900].forEach(ms => setTimeout(nudge, ms));
    };
    draw(posts);
    if (!isNewsBot) { const full = await fetchAllOfUser(); if (full.length > posts.length && document.body.contains(container)) draw(full); }
};

window.renderProfileReelsEnhanced = async (userId, container) => {
    const reels = (window.allPosts || []).filter(p => p.author === userId && p.isReel);
    reels.sort((a, b) => b.timestamp - a.timestamp);
    if (false) {
        const snapshot = { exists: () => false, forEach: () => {} };
        snapshot.forEach(child => {
            const post = child.val(); post.id = child.key;
            if (post.author === userId && post.video && post.isReel) {
                reels.push(post);
            }
        });
        reels.sort((a, b) => b.timestamp - a.timestamp);
    }
    
    if (reels.length === 0) {
        container.innerHTML = `
            <div style="text-align:center; padding:60px 20px; background:var(--card-bg); border-radius:var(--radius-md); border:1px solid var(--border-color);">
                <i class="fas fa-film" style="font-size:48px; color:var(--text-muted); margin-bottom:15px; display:block;"></i>
                <p style="color:var(--text-muted);">لا توجد ريلز بعد</p>
                ${userId === window.currentUser ? '<label class="btn-primary" style="cursor:pointer;"><i class="fas fa-plus"></i> رفع ريلز<input type="file" accept="video/*" style="display:none" onchange="window.uploadReelFromProfile(this)"></label>' : ''}
            </div>
        `;
        return;
    }
    
    let html = '<div class="reels-grid-enhanced">';
    reels.forEach((reel, idx) => {
        const viewsCount = reel.views ? Object.keys(reel.views).length : 0;
        const globalIdx = window.allReels.findIndex(r => r.id === reel.id);
        html += `
            <div class="reel-card-enhanced" onclick="window.openReelsViewer(${globalIdx !== -1 ? globalIdx : idx})">
                <video src="${reel.video}" muted loop playsinline preload="metadata"></video>
                <div class="reel-overlay-enhanced">
                    <div class="reel-stats-enhanced">
                        <span><i class="fas fa-play"></i> ${viewsCount}</span>
                    </div>
                </div>
            </div>
        `;
    });
    html += '</div>';
    container.innerHTML = html;
    
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            const video = entry.target.querySelector('video');
            if (video) {
                if (entry.isIntersecting) {
                    video.play().catch(() => {});
                } else {
                    video.pause();
                }
            }
        });
    }, { threshold: 0.3 });
    
    container.querySelectorAll('.reel-card-enhanced').forEach(card => observer.observe(card));
};

window.renderProfileMediaEnhanced = async (userId, container) => {
    const media = (window.allPosts || []).filter(p => p.author === userId && (p.image || p.video || (p.media && p.media.length)));
    media.sort((a, b) => b.timestamp - a.timestamp);
    if (false) {
        const snapshot = { exists: () => false, forEach: () => {} };
        snapshot.forEach(child => {
            const post = child.val(); post.id = child.key;
            if (post.author === userId && (post.image || (post.video && !post.isReel))) {
                media.push(post);
            }
        });
        media.sort((a, b) => b.timestamp - a.timestamp);
    }
    
    if (media.length === 0) {
        container.innerHTML = `
            <div style="text-align:center; padding:60px 20px; background:var(--card-bg); border-radius:var(--radius-md); border:1px solid var(--border-color);">
                <i class="fas fa-images" style="font-size:48px; color:var(--text-muted); margin-bottom:15px; display:block;"></i>
                <p style="color:var(--text-muted);">لا توجد صور أو فيديوهات بعد</p>
            </div>
        `;
        return;
    }
    
    let html = '<div class="media-grid-enhanced">';
    media.forEach(item => {
        window.postCache[item.id] = item;
        let imgs = (item.images && item.images.length) ? item.images : (item.image ? [item.image] : []);
        let vids = (item.videos && item.videos.length) ? item.videos : (item.video ? [item.video] : []);
        let allItems = [...imgs.map(u => ({type:'image',u})), ...vids.map(u => ({type:'video',u}))];
        let firstItem = allItems[0]; if (!firstItem) return;
        let extraBadge = allItems.length > 1 ? `<div style="position:absolute;top:6px;left:6px;background:rgba(0,0,0,.6);color:#fff;border-radius:10px;padding:2px 8px;font-size:12px;font-weight:700;">+${allItems.length}</div>` : '';
        html += `
            <div class="media-item-enhanced" onclick="window.openMediaViewerFor('${item.id}',0)">
                ${firstItem.type === 'image' ?
                    `<img src="${firstItem.u}" loading="lazy">` :
                    `<video src="${firstItem.u}" muted playsinline preload="metadata"></video>`
                }
                <div class="media-type-badge"><i class="fas ${firstItem.type === 'image' ? 'fa-image' : 'fa-video'}"></i></div>
                ${extraBadge}
            </div>
        `;
    });
    html += '</div>';
    container.innerHTML = html;
};

window.renderProfileRelationsEnhanced = async (userId, container, mode) => {
    const label = mode === 'followers' ? 'المتابعين' : 'الحسابات التي يتابعها';
    container.innerHTML = `<div style="text-align:center;padding:40px;"><i class="fas fa-spinner fa-spin fa-2x" style="color:var(--primary);"></i><p>جاري تحميل ${label}...</p></div>`;
    let snapshot = await get(ref(db, `${mode}/${userId}`));
    // توافق مع الحسابات القديمة: الصديق القديم يُعتبر متابعة متبادلة.
    if (!snapshot.exists()) snapshot = await get(ref(db, `friends/${userId}`));
    const ids = snapshot.exists() ? Object.keys(snapshot.val()) : [];
    if (!ids.length) {
        container.innerHTML = `<div style="text-align:center;padding:60px 20px;background:var(--card-bg);border-radius:var(--radius-md);border:1px solid var(--border-color);"><i class="fas fa-users" style="font-size:48px;color:var(--text-muted);margin-bottom:15px;display:block;"></i><p style="color:var(--text-muted);">لا يوجد ${label} بعد</p>${userId === window.currentUser && mode === 'following' ? '<button class="btn-primary" onclick="window.openRequestsModal()"><i class="fas fa-user-plus"></i> ابحث عن أشخاص لمتابعتهم</button>' : ''}</div>`;
        return;
    }
    const missing = ids.filter(id => !window.allUsersData[id]);
    await Promise.all(missing.map(async id => { try { const u = await get(ref(db, `users/${id}`)); if (u.exists()) window.allUsersData[id] = u.val(); } catch(e) {} }));
    let html = '<div class="friends-grid-enhanced">';
    ids.forEach(id => {
        const d = window.allUsersData[id] || {};
        const name = d.displayName || id;
        const pic = d.profilePic || dA;
        html += `<div class="friend-card-enhanced" onclick="window.openProfile('${id}')"><img src="${pic}" loading="lazy"><div class="friend-name-enhanced">${name}</div><div class="friend-handle-enhanced">@${id}</div></div>`;
    });
    container.innerHTML = html + '</div>';
};
// الاسم القديم يبقى كواجهة توافقية لأي كود قديم.
window.renderProfileFriendsEnhanced = (userId, container) => window.renderProfileRelationsEnhanced(userId, container, 'followers');
window.calculateMutualFriends = (userId, otherId) => {
    if (!window.currentUser) return 0;
    const userFriends = window.allFriendsData[userId] ? Object.keys(window.allFriendsData[userId]) : [];
    const otherFriends = window.allFriendsData[otherId] ? Object.keys(window.allFriendsData[otherId]) : [];
    return userFriends.filter(f => otherFriends.includes(f) && f !== userId && f !== otherId).length;
};

window.renderProfileAboutEnhanced = (userData, container) => {
    const infoItems = [
        { icon: 'fas fa-briefcase', label: 'المهنة', value: userData.job, default: 'غير محدد' },
        { icon: 'fas fa-graduation-cap', label: 'التعليم', value: userData.education, default: 'غير محدد' },
        { icon: 'fas fa-heart', label: 'الهوايات', value: userData.hobbies, default: 'غير محدد' },
        { icon: 'fas fa-cake-candles', label: 'تاريخ الميلاد', value: userData.birthdate, default: 'غير محدد' },
        { icon: 'fas fa-map-marker-alt', label: 'الموقع', value: userData.location, default: 'غير محدد' },
        { icon: 'fas fa-calendar-alt', label: 'تاريخ الانضمام', value: userData.joinDate ? new Date(userData.joinDate).toLocaleDateString('ar-EG') : null, default: 'غير محدد' }
    ];
    
    const hasInfo = infoItems.some(item => item.value);
    
    if (!hasInfo) {
        container.innerHTML = `
            <div class="about-section-enhanced">
                <div style="text-align:center; padding:40px;">
                    <i class="fas fa-user-circle" style="font-size:48px; color:var(--text-muted); margin-bottom:15px; display:block;"></i>
                    <p style="color:var(--text-muted);">لا توجد معلومات إضافية</p>
                    ${userData.id === window.currentUser ? '<button class="btn-primary" onclick="window.openEditProfileModal()"><i class="fas fa-edit"></i> أضف معلومات عنك</button>' : ''}
                </div>
            </div>
        `;
        return;
    }
    
    let html = '<div class="about-section-enhanced">';
    infoItems.forEach(item => {
        const value = item.value || item.default;
        html += `
            <div class="about-item-enhanced">
                <div class="about-icon-enhanced"><i class="${item.icon}"></i></div>
                <div class="about-content-enhanced">
                    <div class="about-label-enhanced">${item.label}</div>
                    <div class="about-value-enhanced">${value}</div>
                </div>
            </div>
        `;
    });
    html += '</div>';
    container.innerHTML = html;
};

window.updateProfileStats = async (userId) => {
    const postsRef = ref(db, 'posts');
    const snapshot = await get(postsRef);
    let postsCount = 0;
    let mediaCount = 0;
    
    if (snapshot.exists()) {
        snapshot.forEach(child => {
            const post = child.val();
            if (post.author === userId) {
                if (!post.isReel) postsCount++;
                if (post.image || (post.video && !post.isReel)) mediaCount++;
            }
        });
    }
    
    const followersSnap = await get(ref(db, `followers/${userId}`));
    const friendsCount = followersSnap.exists() ? Object.keys(followersSnap.val()).length : (window.allFriendsData[userId] ? Object.keys(window.allFriendsData[userId]).length : 0);
    
    const postsEl = document.getElementById('profStatPostsEnhanced');
    const mediaEl = document.getElementById('profStatPhotosEnhanced');
    const friendsEl = document.getElementById('profStatFriendsEnhanced');
    
    if (postsEl) postsEl.innerText = postsCount;
    if (mediaEl) mediaEl.innerText = mediaCount;
    if (friendsEl) friendsEl.innerText = friendsCount;
};

window.previewCoverImageEnhanced = async (event) => {
    const file = event.target.files[0];
    if (!file || !window.currentUser) return;

    try {
        const url = await window.uploadToCloudinary(file, 'image');
        await update(ref(db, `users/${window.currentUser}`), { coverPic: url });

        let coverImg = document.getElementById('profCoverImgEnhanced');
        if (coverImg) {
            coverImg.src = url;
        } else {
            // لا يوجد غلاف سابق، فعنصر الصورة غير موجود أصلاً في الصفحة - ننشئه الآن
            const coverContainer = document.getElementById('profCoverEnhanced');
            if (coverContainer) {
                const placeholder = coverContainer.querySelector('div');
                const img = document.createElement('img');
                img.id = 'profCoverImgEnhanced';
                img.src = url;
                if (placeholder) coverContainer.replaceChild(img, placeholder);
                else coverContainer.insertBefore(img, coverContainer.firstChild);
            }
        }

        if (window.allUsersData[window.currentUser]) window.allUsersData[window.currentUser].coverPic = url;
        push(ref(db, 'posts'), { author: window.currentUser, image: url, isCoverUpdate: true, timestamp: Date.now() });
    } catch(e) {
        console.error('Error uploading cover:', e);
        window.dlgAlert('فشل رفع صورة الغلاف، حاول مجدداً.', 'danger', 'خطأ');
    }
};

window.previewAvatarEnhanced = async (event) => {
    const file = event.target.files[0];
    if (!file || !window.currentUser) return;
    
    try {
        const url = await window.uploadToCloudinary(file, 'image');
        await update(ref(db, `users/${window.currentUser}`), { profilePic: url });
        const avatarImg = document.getElementById('profPicEnhanced');
        if (avatarImg) avatarImg.src = url;
        ['myNavAvatar', 'composerAvatar', 'myShareAvatar', 'mobileNavAvatar'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.src = url;
        });
        if (window.allUsersData[window.currentUser]) window.allUsersData[window.currentUser].profilePic = url;
        push(ref(db, 'posts'), { author: window.currentUser, image: url, isProfilePicUpdate: true, timestamp: Date.now() });
    } catch(e) {
        console.error('Error uploading avatar:', e);
        window.dlgAlert('فشل رفع الصورة الشخصية، حاول مجدداً.', 'danger', 'خطأ');
    }
};

window.shareProfile = (userId) => {
    const url = window.location.origin + window.location.pathname + '#/@' + userId;
    navigator.clipboard.writeText(url).then(() => {
        window.showToast('تم نسخ الرابط', 'يمكنك مشاركة رابط الملف الشخصي الآن', '');
    }).catch(() => {
        window.dlgAlert('رابط الملف الشخصي: ' + url, 'info', 'شارك الرابط');
    });
};

window.uploadReelFromProfile = async (event) => {
    const file = event.target.files[0];
    if (!file || !window.currentUser) return;
    
    if (file.size > 50 * 1024 * 1024) {
        window.dlgAlert('الفيديو كبير جداً! الحد الأقصى 50 ميجا.', 'warning', 'تنبيه');
        return;
    }
    
    try {
        const url = await window.uploadToCloudinary(file, 'video');
        const isBot = window.allUsersData?.[window.currentUser]?.isNewsBot;
        const newPostRef = push(ref(db, isBot ? 'newsPosts' : 'posts'));
        await set(newPostRef, {
            author: window.currentUser,
            video: url,
            isReel: true,
            isNewsBot: isBot || false,
            timestamp: Date.now(),
            text: ''
        });
        window.dlgAlert('تم رفع الريلز بنجاح! 🎬', 'success', 'تم الرفع');
        if (window.currentProfileUser) {
            window.loadProfileTabContent('reels', window.currentProfileUser);
        }
    } catch(e) {
        window.dlgAlert('حدث خطأ أثناء الرفع، حاول مجدداً.', 'danger', 'خطأ');
    }
};

// =============== نهاية دوال البروفايل المطور ===============

function renderProfileData(u, d) { $('profPic').src = d.profilePic || dA; $('profName').innerText = window.getDisplayName(u); $('profHandle').innerText = '@' + u; $('profBio').innerText = d.bio || "لا نبذة."; $('profLocText').innerText = d.location || "غير محدد"; $('profileAboutArea').innerHTML = `<div style="background:#fff;border-radius:12px;padding:20px;border:1px solid var(--border-color);text-align:right;"><h4 style="margin-top:0;color:var(--primary);border-bottom:1px solid #e2e8f0;padding-bottom:10px;">معلومات</h4><div><strong>المدينة:</strong> <br>${d.location||'غير محدد'}</div><div><strong>تاريخ الميلاد:</strong> <br>${d.birthdate||'غير محدد'}</div><div><strong>المهنة:</strong> <br>${d.job||'غير محدد'}</div><div><strong>الدراسة:</strong> <br>${d.education||'غير محدد'}</div><div><strong>الهوايات:</strong> <br>${d.hobbies||'غير محدد'}</div></div>`; let intArea = $('profInterestsArea'); if(d.interests && d.interests.length > 0) { intArea.style.display = 'flex'; intArea.innerHTML = d.interests.map(i => `<span style="background:#eef2ff; color:var(--primary); padding:4px 10px; border-radius:12px; font-size:12px; font-weight:700;">${i}</span>`).join(''); } else { intArea.style.display = 'none'; } let ce = $('profCoverImg'); if(d.coverPic) { ce.src = d.coverPic; ce.style.display = 'block'; } else ce.style.display = 'none'; $('statPosts').innerText = window.allPosts.filter(p => p.author === u).length; $('statPhotos').innerText = window.allPosts.filter(p => p.author === u && (p.image || p.video)).length; $('statFriends').innerText = Object.keys(window.allFriendsData[u] || {}).length; let ac = $('profActions'); let ism = (u === window.currentUser), isf = window.currentUser ? window.myFriends.includes(u) : false, rr = window.currentRequests && window.currentRequests[u]; if(!window.currentUser) { $('coverEditBtn').style.display = 'none'; ac.innerHTML = `<button class="btn-primary" onclick="window.showRegisterModal()"><i class="fas fa-user-plus"></i> تسجيل الدخول للتفاعل</button>`; } else if(ism) { $('coverEditBtn').style.display = 'flex'; ac.innerHTML = `<button class="btn-primary" onclick="window.openEditProfileModal()"><i class="fas fa-edit"></i> تعديل</button><a href="ads.html" target="_blank" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none;padding:8px 16px;border-radius:20px;border:1px solid #e2e8f0;font-weight:700;font-size:14px;font-family:Cairo,sans-serif;background:#fff;color:#0f172a;"><i class="fas fa-bullhorn" style="color:#f59e0b;"></i> إعلان ممول</a><button class="btn-secondary" onclick="window.location.hash=''; window.scrollTo({top:0, behavior:'smooth'}); let c = $('postContent'); c.value = 'حساب رائع: @${u} ✨'; c.focus();"><i class="fas fa-share"></i> مشاركة</button>`; } else { $('coverEditBtn').style.display = 'none'; let sb = `<button class="btn-secondary" onclick="window.location.hash=''; window.scrollTo({top:0, behavior:'smooth'}); let c = $('postContent'); c.value = 'حساب رائع: @${u} ✨'; c.focus();"><i class="fas fa-share"></i> مشاركة</button>`; if(isf) ac.innerHTML = `<button class="btn-secondary" style="background:#ef4444;color:#fff;" onclick="window.unfriend('${u}')"><i class="fas fa-user-minus"></i></button><button class="btn-primary" onclick="window.location.hash=''; setTimeout(()=>window.openChat('${u}'),300)"><i class="fas fa-comment-dots"></i> رسالة</button> ${sb}`; else if(rr) ac.innerHTML = `<button class="btn-primary" style="background:#10b981;" onclick="window.acceptRequestFromProfile('${u}',this)"><i class="fas fa-check"></i> قبول</button> ${sb}`; else if(window.sentRequests && window.sentRequests[u]) ac.innerHTML = `<button class="btn-secondary" onclick="window.cancelFriendRequest('${u}')"><i class="fas fa-user-times"></i> إلغاء</button> ${sb}`; else { ac.innerHTML = `<button class="btn-secondary" disabled>جاري...</button>`; get(ref(db, `friendRequests/${u}/${window.currentUser}`)).then(s => { if($('profHandle').innerText.replace('@', '') === u) { if(s.exists()) { window.sentRequests[u] = true; ac.innerHTML = `<button class="btn-secondary" onclick="window.cancelFriendRequest('${u}')"><i class="fas fa-user-times"></i> إلغاء</button> ${sb}`; } else ac.innerHTML = `<button class="btn-primary" data-action="add" data-target="${u}" onclick="window.sendFriendRequestToFromFeed('${u}',this)"><i class="fas fa-user-plus"></i> إضافة</button> ${sb}`; } }).catch(e => console.log(e)); } } $('profileModal').classList.add('show'); document.body.style.overflow = 'hidden'; try { renderProfilePosts(u) } catch(e) {} }
window.previewCoverImage = async (e) => { let f = e.target.files[0]; if(!f) return; let bt = $('coverEditBtn'), ot = bt.innerHTML; bt.innerHTML = '<i class="fas fa-spinner fa-spin"></i>'; try { let url = await window.uploadToCloudinary(f, 'image'); $('profCoverImg').src = url; $('profCoverImg').style.display = 'block'; await update(ref(db, `users/${window.currentUser}`), {coverPic:url}); } catch(err) { window.dlgAlert('فشل رفع الصورة، حاول مجدداً.', 'danger', 'خطأ'); } bt.innerHTML = ot; }; window.saveProfile = async () => { let b = $('saveProfileBtn'), ot = b ? b.innerHTML : ''; let p = $('editPicBase64').value; if(p && p.startsWith('data:')) { if(b) { b.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري الرفع...'; b.disabled = true; } try { p = await window.uploadToCloudinary(p, 'image'); } catch(e) { window.dlgAlert('فشل رفع الصورة، حاول مجدداً.', 'danger', 'خطأ'); if(b) { b.innerHTML = ot; b.disabled = false; } return; } } let locVal = $('editLocation').value.trim(); let dobVal = $('editDobProfile').value; if(dobVal) { let ageChk = window.calcAge(dobVal); if(ageChk == null || isNaN(ageChk)) return window.dlgAlert("تاريخ الميلاد غير صحيح.", "warning", "تاريخ ميلاد غير صالح"); if(ageChk < 13) return window.dlgAlert("يجب أن يكون عمرك 13 سنة على الأقل.", "warning", "العمر غير كافٍ"); if(ageChk > 100) return window.dlgAlert("تاريخ الميلاد المُدخل غير منطقي، يرجى التأكد منه.", "warning", "تاريخ ميلاد غير صالح"); } let up = {bio:$('editBio').value.trim(), location:locVal, job:$('editJob').value.trim(), education:$('editEducation').value.trim(), hobbies:$('editHobbies').value.trim(), birthdate:dobVal, gender:$('editGender').value, accountPrivacy:$('editAccountPrivacy').value}; if(locVal) up.locationPrecise = true; if(p && (!window.isDefaultAvatarUrl || !window.isDefaultAvatarUrl(p))) up.profilePic = p; else up.profilePic = window.getDefaultAvatar ? window.getDefaultAvatar(up.gender) : dA; if(b) { b.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري الحفظ...'; b.disabled = true; } try { await update(ref(db, `users/${window.currentUser}`), up); if (window.allUsersData && window.allUsersData[window.currentUser]) { Object.assign(window.allUsersData[window.currentUser], up); } if (window.updateSessionCache && window.allUsersData?.[window.currentUser]) { window.updateSessionCache(window.currentUser, window.allUsersData[window.currentUser]); } const finalAv = up.profilePic; ['myNavAvatar','mobileNavAvatar','composerAvatar','cpComposerAvatar','myShareAvatar','modalMyPic','profPic'].forEach(id => { const el = $(id); if(el) el.src = finalAv; }); $('editProfileModal')?.classList.remove('show'); document.body.style.overflow = 'auto'; if (typeof renderFeed === 'function') renderFeed(); window.location.hash = '#/@' + window.currentUser; } catch (err) { console.error('saveProfile error:', err); window.dlgAlert('تعذر حفظ التعديلات، حاول مجدداً.', 'danger', 'خطأ في الحفظ'); } finally { if(b) { b.innerHTML = ot; b.disabled = false; } } };
function renderProfilePosts(u) { 
    let pp = window.allUsersData[u]?.profilePic || dA; 
    $('profilePostsFeed').innerHTML = '<div style="text-align:center;padding:20px;color:var(--primary);"><i class="fas fa-spinner fa-spin fa-2x"></i><br>جاري جلب المنشورات...</div>';
    let isNewsBot = window.allUsersData[u]?.isNewsBot;
    let postsRef = isNewsBot ? ref(db, 'newsPosts') : ref(db, 'posts');
    get(postsRef).then(s => { let h = '', ph = ''; ph += `<a href="#/@${u}"><img src="${pp}" style="cursor:pointer;"></a>`; if(s.exists()) { let userPosts = []; s.forEach(c => { let p = c.val(); p.id = c.key; if(p.author === u) { userPosts.push(p); window.postCache[p.id] = p; } }); userPosts.sort((a,b) => b.timestamp - a.timestamp); userPosts.forEach(p => { let lc = p.likes ? Object.keys(p.likes).length : 0, it = lc >= 10; h += createPostHTML(p, 'profile', it, false); if(p.image || p.images) { let imgs2 = (p.images&&p.images.length)?p.images:(p.image?[p.image]:[]); ph += `<div style="cursor:pointer;" onclick="window.openMediaViewerFor('${p.id}',0)"><img src="${imgs2[0]}" style="width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:6px;"></div>`; } if(p.video) ph += `<div style="cursor:pointer;" onclick="window.openMediaViewerFor('${p.id}',0)"><video src="${p.video}" style="width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:6px;" muted playsinline></video></div>`; }); } $('profilePostsFeed').innerHTML = h || '<p style="text-align:center;color:#666;font-size:13px;">لا مقالات.</p>'; $('profilePhotosGrid').innerHTML = ph; document.querySelectorAll('#profilePostsFeed video').forEach(v => window.videoObserver.observe(v)); }).catch(e => { $('profilePostsFeed').innerHTML = '<p style="text-align:center;color:#ef4444;">حدث خطأ في جلب المنشورات.</p>'; }); let rh = ''; let userReels = window.allReels.filter(r => r.author === u); if(userReels.length > 0) { userReels.forEach(r => { let globalIdx = window.allReels.findIndex(x => x.id === r.id); let vc = r.views ? Object.keys(r.views).length : 0; rh += `<div class="reel-thumb" style="width:100%; height:180px;" onclick="window.openReelsViewer(${globalIdx})"><video src="${r.video}" autoplay loop muted playsinline preload="auto" poster="${reelPoster}" style="pointer-events:none; background:#1e293b; object-fit:cover;"></video><span class="r-views"><i class="fas fa-play"></i> ${vc}</span></div>`; }); } $('profileReelsGrid').innerHTML = rh || '<p style="text-align:center;color:#666;grid-column:span 3;">لا يوجد ريلز لهذا الحساب.</p>'; get(ref(db, `friends/${u}`)).then(s => { let fh = ''; if(s.exists()) { Object.keys(s.val()).forEach(f => { let pic = window.allUsersData[f]?.profilePic || dA, dn = window.getDisplayName(f), mc = 0; if(f !== window.currentUser) { let tf = window.allFriendsData[f] ? Object.keys(window.allFriendsData[f]) : []; mc = tf.filter(x => window.myFriends.includes(x)).length; } let mt = f === window.currentUser ? '' : (mc > 0 ? `<span class="f-mutual"><i class="fas fa-user-friends"></i> ${mc} مشتركون</span>` : `<span class="f-mutual">لا مشتركون</span>`); fh += `<a href="#/@${f}" class="friend-card" style="color:inherit; text-decoration:none;"><img src="${pic}"><div style="display:flex;flex-direction:column;justify-content:center;"><span class="f-name">${dn}</span>${mt}</div></a>`; }); } $('profileFriendsList').innerHTML = fh || '<p style="text-align:center;color:#666;font-size:13px;grid-column:span 2;">لا أصدقاء.</p>'; }); }

window.updateSuggestedFollowButtons = (target, following, isPrivate = false) => {
    const buttons = Array.from(document.querySelectorAll('[data-follow-target]'))
        .filter(el => el.getAttribute('data-follow-target') === target);
    const followsMe = Boolean(window.currentFollowers && window.currentFollowers[target]);
    buttons.forEach(btn => {
        btn.disabled = false;
        btn.classList.toggle('is-followed', !!following);
        btn.style.background = following ? '#10b981' : '';
        btn.style.color = following ? '#fff' : '';
        const isCompact = btn.classList.contains('sg-follow-btn');
        if (following) {
            btn.innerHTML = `<i class="fas fa-check"></i> ${isPrivate ? (isCompact ? 'مرسل' : 'تم إرسال الطلب') : (isCompact ? 'تتابعه' : 'تمت المتابعة')}`;
        } else {
            const ico = isPrivate ? 'fa-lock' : 'fa-user-plus';
            const lbl = isPrivate ? (isCompact ? 'طلب' : 'طلب متابعة') : (followsMe ? 'رد المتابعة' : 'متابعة');
            btn.innerHTML = `<i class="fas ${ico}"></i> ${lbl}`;
        }
        btn.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (following) window.undoSuggestedFollow(target, isPrivate);
            else window.followUser(target, btn);
            return false;
        };
    });
};

window.undoSuggestedFollow = (target, isPrivate = false) => {
    if (!window.currentUser) return window.showRegisterModal();
    const action = isPrivate ? 'إلغاء طلب المتابعة' : 'التراجع عن المتابعة';
    window.dlgConfirm(`هل تريد ${action} لـ ${window.getDisplayName(target)}؟`, action, 'question', 'تأكيد التراجع')
        .then(ok => {
            if (!ok) return;
            const updates = isPrivate ? {
                [`followRequests/${target}/${window.currentUser}`]: null,
                [`outgoingFollowRequests/${window.currentUser}/${target}`]: null
            } : {
                [`following/${window.currentUser}/${target}`]: null,
                [`followers/${target}/${window.currentUser}`]: null
            };
            update(ref(db), updates).then(() => {
                if (isPrivate) delete window.sentFollowRequests[target];
                else delete window.currentFollowing[target];
                window.updateSuggestedFollowButtons(target, false, isPrivate);
            });
        });
};

window.followUser = (target, button) => {
    if (!window.currentUser) return window.showRegisterModal();
    if (target === window.currentUser) return;
    const targetData = window.allUsersData[target] || {};
    const isPrivate = targetData.accountPrivacy === 'private';
    const base = `following/${window.currentUser}/${target}`;
    const reverse = `followers/${target}/${window.currentUser}`;
    if (isPrivate) window.sentFollowRequests[target] = Date.now(); else window.currentFollowing[target] = true;
    const followButtons = Array.from(document.querySelectorAll('[data-follow-target]')).filter(el => el.getAttribute('data-follow-target') === target);
    if (button && !followButtons.includes(button)) followButtons.push(button);
    window.updateSuggestedFollowButtons(target, true, isPrivate);
    followButtons.forEach(btn => { btn.innerHTML = isPrivate ? '<i class="fas fa-clock"></i> تم إرسال الطلب' : '<i class="fas fa-check"></i> تمت المتابعة'; });
    const updates = isPrivate ? {
        [`followRequests/${target}/${window.currentUser}`]: Date.now(),
        [`outgoingFollowRequests/${window.currentUser}/${target}`]: Date.now()
    } : { [base]: true, [reverse]: true };
    if (targetData.isNewsBot && !isPrivate) {
        if (!targetData.followers) targetData.followers = {};
        targetData.followers[window.currentUser] = true;
        set(ref(db, `users/${target}/followers/${window.currentUser}`), true).catch(() => {});
        set(ref(db, `users/${window.currentUser}/following/${target}`), true).catch(() => {});
        window.renderNewsChannels?.();
        window.renderRSChannels?.();
    }
    update(ref(db), updates).then(() => { push(ref(db, `notifications/${target}`), {type: isPrivate ? 'follow_request' : 'follow', from:window.currentUser, timestamp:Date.now(), read:false}); window.sendMobilePush?.(target, isPrivate ? 'طلب متابعة جديد — مجتمعنا' : 'متابع جديد — مجتمعنا', isPrivate ? `أرسل ${window.getDisplayName(window.currentUser)} طلب متابعة لك` : `بدأ ${window.getDisplayName(window.currentUser)} بمتابعتك`, isPrivate ? '/#/requests' : `/#/@${window.currentUser}`, `follow-${window.currentUser}`); });
};
window.unfollowUser = (target) => {
    if (!window.currentUser) return;
    const targetData = window.allUsersData?.[target];
    const updates = { [`following/${window.currentUser}/${target}`]: null, [`followers/${target}/${window.currentUser}`]: null, [`friends/${window.currentUser}/${target}`]: null, [`friends/${target}/${window.currentUser}`]: null };
    update(ref(db), updates).then(() => {
        if (window.currentFollowing) delete window.currentFollowing[target];
        if (targetData?.isNewsBot) {
            if (targetData.followers) delete targetData.followers[window.currentUser];
            if (window.allUsersData?.[window.currentUser]?.following) delete window.allUsersData[window.currentUser].following[target];
            remove(ref(db, `users/${target}/followers/${window.currentUser}`)).catch(() => {});
            remove(ref(db, `users/${window.currentUser}/following/${target}`)).catch(() => {});
            window.renderNewsChannels?.();
            window.renderRSChannels?.();
        }
        renderRequests();
        const pm = document.getElementById('profileModalEnhanced');
        if (pm && pm.classList.contains('show') && window.currentProfileUser === target) window.openProfile(target);
    });
};
window.cancelFollowRequest = (target) => {
    if (!window.currentUser) return;
    update(ref(db), { [`followRequests/${target}/${window.currentUser}`]: null, [`outgoingFollowRequests/${window.currentUser}/${target}`]: null }).then(() => {
        if (window.sentFollowRequests) delete window.sentFollowRequests[target];
        renderRequests();
        const pm = document.getElementById('profileModalEnhanced');
        if (pm && pm.classList.contains('show') && window.currentProfileUser === target) window.openProfile(target);
    });
};
window.acceptFollowRequest = (from, button) => {
    if (!window.currentUser) return;
    const updates = { [`following/${from}/${window.currentUser}`]: true, [`followers/${window.currentUser}/${from}`]: true, [`followRequests/${window.currentUser}/${from}`]: null, [`outgoingFollowRequests/${from}/${window.currentUser}`]: null, [`friendRequests/${window.currentUser}/${from}`]: null };
    update(ref(db), updates).then(() => {
        if (button) button.disabled = true;
        push(ref(db, `notifications/${from}`), {type:'follow_accept', from:window.currentUser, timestamp:Date.now(), read:false});
    });
};
window.rejectFollowRequest = (from) => {
    if (!window.currentUser) return;
    update(ref(db), { [`followRequests/${window.currentUser}/${from}`]: null, [`outgoingFollowRequests/${from}/${window.currentUser}`]: null, [`friendRequests/${window.currentUser}/${from}`]: null });
};

window.sendFriendRequestToFromFeed = (t, b) => window.followUser(t, b);
window.cancelFriendRequest = (t) => { if(!window.currentUser) return; delete window.sentRequests[t]; remove(ref(db, `friendRequests/${t}/${window.currentUser}`)).then(() => window.openProfile(t)); };
window.acceptRequestFromProfile = (t, b) => { if(!window.currentUser) return; if(b) { b.innerHTML = `<i class="fas fa-user-friends"></i> تم القبول`; b.style.background = "#e2e8f0"; b.style.color = "#0f172a"; b.disabled = true; } let up = {}; up[`friends/${window.currentUser}/${t}`] = true; up[`friends/${t}/${window.currentUser}`] = true; update(ref(db), up).then(() => { remove(ref(db, `friendRequests/${window.currentUser}/${t}`)); push(ref(db, `notifications/${t}`), {type:'accept_req', from:window.currentUser, timestamp:Date.now(), read:false}); }); };
window.acceptRequestFromFeed = (t) => { if(!window.currentUser) return; let up = {}; up[`friends/${window.currentUser}/${t}`] = true; up[`friends/${t}/${window.currentUser}`] = true; update(ref(db), up).then(() => { remove(ref(db, `friendRequests/${window.currentUser}/${t}`)); push(ref(db, `notifications/${t}`), {type:'accept_req', from:window.currentUser, timestamp:Date.now(), read:false}); }); };
window.acceptRequest = (s) => { if(!window.currentUser) return; let up = {}; up[`friends/${window.currentUser}/${s}`] = true; up[`friends/${s}/${window.currentUser}`] = true; update(ref(db), up).then(() => { remove(ref(db, `friendRequests/${window.currentUser}/${s}`)); push(ref(db, `notifications/${s}`), {type:'accept_req', from:window.currentUser, timestamp:Date.now(), read:false}); }); };
window.rejectRequest = (s) => { if(!window.currentUser) return; remove(ref(db, `friendRequests/${window.currentUser}/${s}`)); };
window.unfriend = (t) => { if(!window.currentUser) return; window.dlgDanger("هل تريد حذف هذه الصداقة؟", "حذف الصداقة").then(ok => { if(ok) { let up = {}; up[`friends/${window.currentUser}/${t}`] = null; up[`friends/${t}/${window.currentUser}`] = null; update(ref(db), up).then(() => window.openProfile(t)); } }); };

window.blockedUsers = window.blockedUsers || {};
window.blockedByUsers = window.blockedByUsers || {};
window.isUserBlocked = (u) => Boolean(u && window.blockedUsers && window.blockedUsers[u]);
window.isBlockedByUser = (u) => Boolean(u && window.blockedByUsers && window.blockedByUsers[u]);
window.isEitherBlocked = (u) => Boolean(window.isUserBlocked(u) || window.isBlockedByUser(u));

window.blockUser = async (target) => {
    if (!window.currentUser) return window.showRegisterModal();
    if (!target || target === window.currentUser) return;
    const ok = await window.dlgDanger(
        `هل تريد حظر <b>${window.getDisplayName(target)}</b>؟<br><span style="font-size:12px;color:#64748b;">لن يتمكن من مراسلتك أو رؤية منشوراتك، وسيتم إلغاء المتابعة بينكما. يمكنك إلغاء الحظر لاحقاً من قائمة الطلبات ← المحظورون.</span>`,
        'تأكيد الحظر'
    );
    if (!ok) return;
    const me = window.currentUser;
    const updates = {
        [`blockedUsers/${me}/${target}`]: Date.now(),
        [`blockedBy/${target}/${me}`]: true,
        [`following/${me}/${target}`]: null,
        [`followers/${target}/${me}`]: null,
        [`following/${target}/${me}`]: null,
        [`followers/${me}/${target}`]: null,
        [`friends/${me}/${target}`]: null,
        [`friends/${target}/${me}`]: null,
        [`followRequests/${me}/${target}`]: null,
        [`followRequests/${target}/${me}`]: null,
        [`outgoingFollowRequests/${me}/${target}`]: null,
        [`outgoingFollowRequests/${target}/${me}`]: null
    };
    try {
        await update(ref(db), updates);
        window.blockedUsers[target] = Date.now();
        if (window.currentFollowing) delete window.currentFollowing[target];
        if (window.currentFollowers) delete window.currentFollowers[target];
        if (window.sentFollowRequests) delete window.sentFollowRequests[target];
        if (window.currentChatTarget === target) window.closeChat?.();
        if (window.mpCurrentTarget === target) window.closeMessagesPageChat?.();
        renderRequests();
        const pf = document.getElementById('postsFeed');
        if (pf) pf.dataset.renderedIds = '';
        if (typeof renderFeed === 'function') renderFeed();
        const pm = document.getElementById('profileModalEnhanced');
        if (pm && pm.classList.contains('show') && window.currentProfileUser === target && window.allUsersData?.[target]) {
            window.renderProfileData(target, window.allUsersData[target]);
        }
        window.showToast?.('تم الحظر 🚫', `تم حظر ${window.getDisplayName(target)} بنجاح`, 'icons/icon-192.png');
    } catch (e) {
        console.error('blockUser error:', e);
        window.dlgAlert('تعذر إتمام الحظر حالياً، حاول مرة أخرى.', 'danger', 'خطأ');
    }
};

window.unblockUser = async (target) => {
    if (!window.currentUser || !target) return;
    const ok = await window.dlgConfirm(`هل تريد إلغاء حظر ${window.getDisplayName(target)}؟`, 'إلغاء الحظر', 'question', 'تأكيد');
    if (!ok) return;
    const me = window.currentUser;
    try {
        await update(ref(db), {
            [`blockedUsers/${me}/${target}`]: null,
            [`blockedBy/${target}/${me}`]: null
        });
        if (window.blockedUsers) delete window.blockedUsers[target];
        renderRequests();
        const pf = document.getElementById('postsFeed');
        if (pf) pf.dataset.renderedIds = '';
        if (typeof renderFeed === 'function') renderFeed();
        const pm = document.getElementById('profileModalEnhanced');
        if (pm && pm.classList.contains('show') && window.currentProfileUser === target && window.allUsersData?.[target]) {
            window.renderProfileData(target, window.allUsersData[target]);
        }
        window.showToast?.('تم إلغاء الحظر ✅', `تم إلغاء حظر ${window.getDisplayName(target)}`, 'icons/icon-192.png');
    } catch (e) {
        console.error('unblockUser error:', e);
        window.dlgAlert('تعذر إلغاء الحظر حالياً، حاول مرة أخرى.', 'danger', 'خطأ');
    }
};

window._activeFollowHubTab = 'incoming';
window.switchFollowHubTab = (tab) => {
    window._activeFollowHubTab = tab || 'incoming';
    const map = { incoming: 'fhPaneIncoming', outgoing: 'fhPaneOutgoing', following: 'fhPaneFollowing', discover: 'fhPaneDiscover', blocked: 'fhPaneBlocked' };
    Object.entries(map).forEach(([k, id]) => {
        const el = $(id);
        if (el) el.style.display = (k === window._activeFollowHubTab) ? 'block' : 'none';
    });
    document.querySelectorAll('#followHubTabs .fh-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === window._activeFollowHubTab));
    if (window._activeFollowHubTab === 'discover') window.renderSuggestedUsersModal();
};

window.canMessageUser = (targetUid) => {
    if (!targetUid || !window.currentUser || targetUid === window.currentUser) return true;
    if (window.isEitherBlocked && window.isEitherBlocked(targetUid)) return false;
    if (window.isPlatformAdmin && window.isPlatformAdmin(window.currentUser)) return true;
    const td = window.allUsersData?.[targetUid];
    if (!td || td.messagePrivacy !== 'mutual') return true;
    const iFollow = Boolean(window.currentFollowing && window.currentFollowing[targetUid]);
    const followsMe = Boolean(window.currentFollowers && window.currentFollowers[targetUid]);
    const legacyFriend = Array.isArray(window.myFriends) && window.myFriends.includes(targetUid);
    return (iFollow && followsMe) || legacyFriend;
};

window.syncFollowHubPrivacyUI = () => {
    const me = window.currentUser ? window.allUsersData?.[window.currentUser] : null;
    const privEl = $('fhPrivateToggle');
    const msgEl = $('fhMutualMsgToggle');
    if (privEl) privEl.checked = (me?.accountPrivacy === 'private');
    if (msgEl) msgEl.checked = (me?.messagePrivacy === 'mutual');
};

window.toggleQuickAccountPrivacy = async (isPrivate) => {
    if (!window.currentUser) return;
    const val = isPrivate ? 'private' : 'public';
    try {
        await update(ref(db, `users/${window.currentUser}`), { accountPrivacy: val });
        if (window.allUsersData?.[window.currentUser]) {
            window.allUsersData[window.currentUser].accountPrivacy = val;
            if (window.updateSessionCache) window.updateSessionCache(window.currentUser, window.allUsersData[window.currentUser]);
        }
        const editSel = $('editAccountPrivacy');
        if (editSel) editSel.value = val;
        if (window.showToast) {
            window.showToast(
                isPrivate ? 'تم تفعيل الحساب الخاص' : 'أصبح حسابك عاماً',
                isPrivate ? 'سيحتاج المتابعون الجدد إلى موافقتك أولاً' : 'يمكن للجميع متابعتك مباشرةً',
                ''
            );
        }
    } catch (e) {
        console.error('toggleQuickAccountPrivacy error:', e);
        window.syncFollowHubPrivacyUI();
        window.dlgAlert('تعذر تحديث خصوصية الحساب، حاول مجدداً.', 'danger', 'خطأ');
    }
};

window.toggleQuickMessagePrivacy = async (isMutualOnly) => {
    if (!window.currentUser) return;
    const val = isMutualOnly ? 'mutual' : 'everyone';
    try {
        await update(ref(db, `users/${window.currentUser}`), { messagePrivacy: val });
        if (window.allUsersData?.[window.currentUser]) {
            window.allUsersData[window.currentUser].messagePrivacy = val;
            if (window.updateSessionCache) window.updateSessionCache(window.currentUser, window.allUsersData[window.currentUser]);
        }
        if (window.showToast) {
            window.showToast(
                isMutualOnly ? 'الرسائل للمتابعين المتبادلين فقط' : 'الرسائل مفتوحة للجميع',
                isMutualOnly ? 'لن يتمكن من مراسلتك إلا من تتابعه ويتابعك' : 'يمكن لجميع الأعضاء مراسلتك الآن',
                ''
            );
        }
    } catch (e) {
        console.error('toggleQuickMessagePrivacy error:', e);
        window.syncFollowHubPrivacyUI();
        window.dlgAlert('تعذر تحديث خصوصية الرسائل، حاول مجدداً.', 'danger', 'خطأ');
    }
};

window.openRequestsLogic = (initialTab) => {
    if (initialTab && typeof initialTab === 'string') window._activeFollowHubTab = initialTab;
    window.syncFollowHubPrivacyUI();
    renderRequests();
    window.renderSuggestedUsersModal();
    window.switchFollowHubTab(window._activeFollowHubTab || 'incoming');
    $('requestsModal').classList.add('show');
    document.body.style.overflow = 'hidden';
};
window.openStatsLogic = () => { $('statsModal').classList.add('show'); document.body.style.overflow = 'hidden'; get(ref(db, 'users')).then(us => { let r=0, o=0; if(us.exists()) { let v = us.val(); for(let k in v) { r++; if(v[k].online) o++; } } $('statReal').innerText = r; let sb = document.getElementById('statBots'); if(sb) sb.innerText = 0; $('statOnline').innerText = o; }); get(ref(db, 'posts')).then(ps => { $('statPosts').innerText = ps.exists() ? Object.keys(ps.val()).length : 0; }); };

window.currentFollowRequests = {};
window.currentLegacyFriendRequests = {};

function renderRequests() {
    const mergedReqs = Object.assign({}, window.currentLegacyFriendRequests || {}, window.currentFollowRequests || {});
    window.currentRequests = mergedReqs;
    const reqArr = Object.entries(mergedReqs)
        .filter(([k]) => k && k !== window.currentUser && window.allUsersData?.[k])
        .map(([k, v]) => ({ id: k, time: typeof v === 'number' ? v : 0 }))
        .sort((a, b) => b.time - a.time);

    const avFor = (u) => (window.getUserAvatar ? window.getUserAvatar(u) : (window.allUsersData?.[u]?.profilePic || dA));

    if (!window.openProfileFromFollowHub) {
        window.openProfileFromFollowHub = (u, ev) => {
            if (ev) ev.preventDefault();
            const m = $('requestsModal');
            if (m) m.classList.remove('show');
            document.body.style.overflow = 'auto';
            const targetHash = '#/@' + u;
            if (window.location.hash === targetHash && typeof window.openProfile === 'function') {
                window.openProfile(u);
            } else {
                window.location.hash = targetHash;
            }
        };
    }

    // 1) تبويب الواردة: طلبات الحساب الخاص + المتابعون الذين يمكنك رد المتابعة لهم
    let reqHtml = '';
    if (reqArr.length > 0) {
        reqHtml += `<div class="fh-sec-title"><i class="fas fa-user-clock" style="color:var(--accent);"></i> طلبات بانتظار موافقتك (${reqArr.length})</div>`;
        reqArr.forEach(req => {
            const s = req.id;
            reqHtml += `<div class="fh-row">
                <a href="#/@${s}" class="fh-user" onclick="window.openProfileFromFollowHub('${s}',event)">
                    <img src="${avFor(s)}" onerror="this.src='avatar-male.jpg'">
                    <div class="fh-meta"><strong>${window.getDisplayName(s)}</strong><span>@${s} · طلب متابعة</span></div>
                </a>
                <div class="fh-acts">
                    <button class="fh-btn primary" onclick="window.acceptFollowRequest('${s}',this)"><i class="fas fa-check"></i> قبول</button>
                    <button class="fh-btn danger" onclick="window.rejectFollowRequest('${s}')"><i class="fas fa-times"></i></button>
                </div>
            </div>`;
        });
    }

    const followingMap = window.currentFollowing || {};
    const followersArr = Object.keys(window.currentFollowers || {})
        .filter(u => u && u !== window.currentUser && !followingMap[u] && !window.sentFollowRequests?.[u] && window.allUsersData?.[u] && !window.allUsersData[u].isNewsChannel && !u.startsWith('news_'));

    let fbHtml = '';
    if (followersArr.length > 0) {
        fbHtml += `<div class="fh-sec-title"><i class="fas fa-user-check" style="color:var(--accent);"></i> يتابعونك — يمكنك ردّ المتابعة (${followersArr.length})</div>`;
        followersArr.forEach(u => {
            fbHtml += `<div class="fh-row">
                <a href="#/@${u}" class="fh-user" onclick="window.openProfileFromFollowHub('${u}',event)">
                    <img src="${avFor(u)}" onerror="this.src='avatar-male.jpg'">
                    <div class="fh-meta"><strong>${window.getDisplayName(u)}</strong><span>@${u} · يتابعك</span></div>
                </a>
                <div class="fh-acts">
                    <button class="fh-btn primary" onclick="window.followUser('${u}',this)"><i class="fas fa-user-plus"></i> ردّ المتابعة</button>
                </div>
            </div>`;
        });
    }

    if (!reqHtml && !fbHtml) {
        reqHtml = '<div class="fh-empty"><i class="fas fa-inbox" style="font-size:22px;display:block;margin-bottom:8px;opacity:.6;"></i>لا توجد طلبات متابعة واردة حالياً</div>';
    }
    if ($('requestsList')) $('requestsList').innerHTML = reqHtml;
    if ($('followBackSection')) $('followBackSection').innerHTML = fbHtml;

    // 2) تبويب المرسلة (outgoingFollowRequests)
    const outArr = Object.entries(window.sentFollowRequests || {})
        .filter(([k]) => k && window.allUsersData?.[k])
        .map(([k, v]) => ({ id: k, time: typeof v === 'number' ? v : 0 }))
        .sort((a, b) => b.time - a.time);
    let outHtml = '';
    if (outArr.length > 0) {
        outHtml += `<div class="fh-sec-title"><i class="fas fa-paper-plane" style="color:var(--accent);"></i> طلبات أرسلتها لحسابات خاصة (${outArr.length})</div>`;
        outArr.forEach(item => {
            const t = item.id;
            outHtml += `<div class="fh-row">
                <a href="#/@${t}" class="fh-user" onclick="window.openProfileFromFollowHub('${t}',event)">
                    <img src="${avFor(t)}" onerror="this.src='avatar-male.jpg'">
                    <div class="fh-meta"><strong>${window.getDisplayName(t)}</strong><span>@${t} · بانتظار الموافقة</span></div>
                </a>
                <div class="fh-acts">
                    <button class="fh-btn danger" onclick="window.cancelFollowRequest('${t}')"><i class="fas fa-xmark"></i> إلغاء الطلب</button>
                </div>
            </div>`;
        });
    } else {
        outHtml = '<div class="fh-empty"><i class="fas fa-paper-plane" style="font-size:22px;display:block;margin-bottom:8px;opacity:.6;"></i>لا توجد طلبات متابعة معلّقة أرسلتها حالياً<br><span style="font-size:11.5px;opacity:.8;">(متابعة الحسابات العامة تتم فوراً وتظهر في تبويب «أتابعهم»)</span></div>';
    }
    if ($('outgoingRequestsList')) $('outgoingRequestsList').innerHTML = outHtml;

    // 3) تبويب أتابعهم (following)
    const folPeople = Object.keys(followingMap)
        .filter(u => u && u !== window.currentUser && window.allUsersData?.[u] && !window.allUsersData[u].isNewsChannel && !u.startsWith('news_'));
    let folHtml = '';
    if (folPeople.length > 0) {
        folHtml += `<div class="fh-sec-title"><i class="fas fa-users" style="color:var(--accent);"></i> الأشخاص الذين تتابعهم (${folPeople.length})</div>`;
        folPeople.forEach(u => {
            const isMutual = !!(window.currentFollowers && window.currentFollowers[u]);
            folHtml += `<div class="fh-row">
                <a href="#/@${u}" class="fh-user" onclick="window.openProfileFromFollowHub('${u}',event)">
                    <img src="${avFor(u)}" onerror="this.src='avatar-male.jpg'">
                    <div class="fh-meta"><strong>${window.getDisplayName(u)}</strong><span>@${u}${isMutual ? ' · متابعة متبادلة' : ''}</span></div>
                </a>
                <div class="fh-acts">
                    <button class="fh-btn" onclick="document.getElementById('requestsModal')?.classList.remove('show');document.body.style.overflow='auto';setTimeout(()=>window.openChat('${u}'),120)" title="مراسلة"><i class="fas fa-comment-dots"></i></button>
                    <button class="fh-btn danger" onclick="window.unfollowUser('${u}')">إلغاء</button>
                </div>
            </div>`;
        });
    } else {
        folHtml = '<div class="fh-empty"><i class="fas fa-user-plus" style="font-size:22px;display:block;margin-bottom:8px;opacity:.6;"></i>لا تتابع أي شخص بعد — افتح تبويب «اكتشف» لمتابعة الأعضاء</div>';
    }
    if ($('followingPeopleList')) $('followingPeopleList').innerHTML = folHtml;

    // 4) تبويب المحظورون (blockedUsers)
    const blockedArr = Object.entries(window.blockedUsers || {})
        .filter(([u]) => u && u !== window.currentUser)
        .map(([u, ts]) => ({ id: u, time: typeof ts === 'number' ? ts : 0 }))
        .sort((a, b) => b.time - a.time);
    let blkHtml = '';
    if (blockedArr.length > 0) {
        blkHtml += `<div class="fh-sec-title"><i class="fas fa-ban" style="color:#dc2626;"></i> الحسابات التي قمت بحظرها (${blockedArr.length})</div>`;
        blockedArr.forEach(item => {
            const u = item.id;
            blkHtml += `<div class="fh-row">
                <a href="#/@${u}" class="fh-user" onclick="window.openProfileFromFollowHub('${u}',event)">
                    <img src="${avFor(u)}" onerror="this.src='avatar-male.jpg'">
                    <div class="fh-meta"><strong>${window.getDisplayName(u)}</strong><span>@${u} · محظور ⚠️</span></div>
                </a>
                <div class="fh-acts">
                    <button class="fh-btn primary" onclick="window.unblockUser('${u}')"><i class="fas fa-unlock"></i> إلغاء الحظر</button>
                </div>
            </div>`;
        });
    } else {
        blkHtml = '<div class="fh-empty"><i class="fas fa-shield-alt" style="font-size:22px;display:block;margin-bottom:8px;opacity:.6;"></i>لا توجد حسابات محظورة حالياً</div>';
    }
    if ($('blockedUsersList')) $('blockedUsersList').innerHTML = blkHtml;

    // تحديث العدادات والشارات
    const incomingTotal = reqArr.length + followersArr.length;
    if ($('fhCntIncoming')) $('fhCntIncoming').innerText = incomingTotal;
    if ($('fhCntOutgoing')) $('fhCntOutgoing').innerText = outArr.length;
    if ($('fhCntFollowing')) $('fhCntFollowing').innerText = folPeople.length;
    if ($('fhCntBlocked')) $('fhCntBlocked').innerText = blockedArr.length;

    let b1 = $('reqBadge'), b2 = $('reqBadgeMobile');
    if (reqArr.length > 0) {
        if (b1) { b1.style.display = 'inline-block'; b1.innerText = reqArr.length; }
        if (b2) { b2.style.display = 'inline-block'; b2.innerText = reqArr.length; }
    } else {
        if (b1) b1.style.display = 'none';
        if (b2) b2.style.display = 'none';
    }
    window.renderSidebarTop && window.renderSidebarTop();
}
function listenToFriendRequests() {
    onValue(ref(db, `friendRequests/${window.currentUser}`), s => {
        window.currentLegacyFriendRequests = s.exists() ? s.val() : {};
        renderRequests();
    });
}
function listenToFollowData() {
    onValue(ref(db, `following/${window.currentUser}`), s => {
        const wasLoaded = !!window._followDataLoaded;
        window.currentFollowing = s.exists() ? s.val() : {};
        window._followDataLoaded = true;
        renderRequests();
        window.renderNewsChannels?.();
        window.renderRSChannels?.();
        if (!wasLoaded && window._postsDataLoaded && typeof renderFeed === 'function') {
            renderFeed();
        }
        const openProfile = document.getElementById('profileModalEnhanced');
        if (openProfile && openProfile.classList.contains('show') && window.currentProfileUser && window.allUsersData[window.currentProfileUser]) window.renderProfileData(window.currentProfileUser, window.allUsersData[window.currentProfileUser]);
    });
    onValue(ref(db, `followers/${window.currentUser}`), s => {
        window.currentFollowers = s.exists() ? s.val() : {};
        renderRequests();
    });
    onValue(ref(db, `followRequests/${window.currentUser}`), s => {
        window.currentFollowRequests = s.exists() ? s.val() : {};
        renderRequests();
    });
    onValue(ref(db, `outgoingFollowRequests/${window.currentUser}`), s => {
        window.sentFollowRequests = s.exists() ? s.val() : {};
        renderRequests();
        const openProfile = document.getElementById('profileModalEnhanced');
        if (openProfile && openProfile.classList.contains('show') && window.currentProfileUser && window.allUsersData[window.currentProfileUser]) window.renderProfileData(window.currentProfileUser, window.allUsersData[window.currentProfileUser]);
    });
    const refreshAfterBlockSync = () => {
        renderRequests();
        const pf = document.getElementById('postsFeed');
        if (pf) pf.dataset.renderedIds = '';
        if (!window.isInitialLoad && typeof renderFeed === 'function') renderFeed();
        const openProfile = document.getElementById('profileModalEnhanced');
        if (openProfile && openProfile.classList.contains('show') && window.currentProfileUser && window.allUsersData[window.currentProfileUser]) {
            window.renderProfileData(window.currentProfileUser, window.allUsersData[window.currentProfileUser]);
        }
    };
    onValue(ref(db, `blockedUsers/${window.currentUser}`), s => {
        window.blockedUsers = s.exists() ? s.val() : {};
        refreshAfterBlockSync();
    });
    onValue(ref(db, `blockedBy/${window.currentUser}`), s => {
        window.blockedByUsers = s.exists() ? s.val() : {};
        refreshAfterBlockSync();
    });
}

function renderSidebarUsers() { let fh = '', fa = [], rh = '', ra = []; window.myFriends.forEach(f => { if(window.allUsersData[f]) fa.push({name:f, time:window.recentChatsData[f] || 0, uc:window.unreadChatsData[f] || 0, d:window.allUsersData[f]}); }); let cu = new Set([...Object.keys(window.recentChatsData || {}), ...Object.keys(window.unreadChatsData || {})]); cu.forEach(c => { if(!window.myFriends.includes(c) && c !== window.currentUser && window.allUsersData[c]) ra.push({name:c, time:window.recentChatsData[c] || 0, uc:window.unreadChatsData[c] || 0, d:window.allUsersData[c]}); }); fa.sort((a,b) => b.time - a.time); fa.forEach(f => { fh += `<div class="user-row"><a href="#/@${f.name}" class="user-info" style="color:inherit; text-decoration:none;"><img src="${f.d.profilePic||dA}" class="avatar-small"><span>${window.getDisplayName(f.name)}</span></a><div style="display:flex;align-items:center;gap:10px;">${f.uc>0?`<span class="unread-msg-badge">${f.uc}</span>`:''}<button class="btn-primary" style="padding:4px 10px;font-size:12px;border-radius:4px;" onclick="event.stopPropagation();window.openChat('${f.name}')"><i class="fas fa-comment-dots"></i></button><span class="status-dot ${f.d.online?'online':'offline'}"></span></div></div>`; }); $('friendsList').innerHTML = fh || '<span style="color:#888;font-size:13px;">لا أصدقاء</span>'; ra.sort((a,b) => b.time - a.time); ra.forEach(r => { rh += `<div class="user-row" style="background:#fffbeb;border:1px solid #fde68a;"><a href="#/@${r.name}" class="user-info" style="color:inherit; text-decoration:none;"><img src="${r.d.profilePic||dA}" class="avatar-small"><span>${window.getDisplayName(r.name)}</span></a><div style="display:flex;align-items:center;gap:10px;">${r.uc>0?`<span class="unread-msg-badge">${r.uc}</span>`:''}<button class="btn-primary" style="background:#f59e0b;padding:4px 10px;font-size:12px;border-radius:4px;" onclick="event.stopPropagation();window.openChat('${r.name}')"><i class="fas fa-comment-dots"></i></button></div></div>`; }); let h = $('msgRequestsHeader'); if(ra.length > 0) { h.style.display = 'block'; $('msgRequestsList').innerHTML = rh; } else { h.style.display = 'none'; $('msgRequestsList').innerHTML = ''; } }

function getDismissedSuggestions() {
    try {
        const raw = localStorage.getItem('mogtam3_dismissed_sugg_' + (window.currentUser || 'guest'));
        const arr = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) { return new Set(); }
}

window.dismissSuggestion = (u, el) => {
    if (!u) return;
    try {
        const set = getDismissedSuggestions();
        set.add(u);
        localStorage.setItem('mogtam3_dismissed_sugg_' + (window.currentUser || 'guest'), JSON.stringify([...set].slice(-100)));
    } catch (_) {}
    const card = el?.closest ? el.closest('[data-sugg-row], [data-sugg-card]') : null;
    if (card) {
        card.style.transition = 'opacity .18s ease, transform .18s ease';
        card.style.opacity = '0';
        card.style.transform = 'scale(0.94)';
        setTimeout(() => {
            card.remove();
            if (typeof window.renderSidebarTop === 'function') window.renderSidebarTop();
        }, 180);
    } else if (typeof window.renderSidebarTop === 'function') {
        window.renderSidebarTop();
    }
};

// ── محرك القرب الجغرافي (نفس المدينة ← المحافظة المجاورة ← نفس البلد) ──
const _NEARBY_REGIONS = [
    ['قنا', 'الأقصر', 'سوهاج', 'أسوان', 'البحر الأحمر', 'أسيوط'],
    ['القاهرة', 'الجيزة', 'القليوبية'],
    ['الإسكندرية', 'البحيرة', 'مطروح', 'كفر الشيخ'],
    ['الدقهلية', 'دمياط', 'الشرقية', 'الغربية', 'المنوفية'],
    ['بورسعيد', 'الإسماعيلية', 'السويس', 'شمال سيناء', 'جنوب سيناء'],
    ['الفيوم', 'بني سويف', 'المنيا', 'أسيوط', 'الوادي الجديد'],
    ['مكة المكرمة', 'جدة', 'الطائف', 'المدينة المنورة'],
    ['الدمام', 'الخبر', 'الرياض'],
    ['دبي', 'الشارقة', 'عجمان', 'أبوظبي', 'رأس الخيمة', 'الفجيرة']
];

window.parseUserLocation = (locStr) => {
    const raw = String(locStr || '').trim();
    if (!raw || raw === 'غير محدد' || raw === 'لم يتم تحديد الموقع') return { city: '', country: '', raw: '' };
    let city = '', country = '';
    for (const cName of (COUNTRY_NAMES || [])) {
        if (raw.includes(cName)) { country = cName; }
        const cities = COUNTRIES_DATA?.[cName] || [];
        for (const ct of cities) {
            if (raw.includes(ct)) {
                city = ct;
                if (!country) country = cName;
                break;
            }
        }
        if (city) break;
    }
    if (!city && !country) {
        const parts = raw.split(/[،,\-\/]+/).map(s => s.trim()).filter(Boolean);
        city = parts[0] || '';
        country = parts[1] || '';
    }
    return { city, country, raw };
};

window.getLocationProximity = (locA, locB) => {
    const a = typeof locA === 'string' ? window.parseUserLocation(locA) : (locA || { city: '', country: '' });
    const b = typeof locB === 'string' ? window.parseUserLocation(locB) : (locB || { city: '', country: '' });
    if ((!a.city && !a.country) || (!b.city && !b.country)) return { level: 0, label: '' };
    if (a.city && b.city && a.city === b.city) {
        return { level: 3, label: 'من منطقتك' };
    }
    if (a.city && b.city) {
        const sameRegion = _NEARBY_REGIONS.some(g => g.includes(a.city) && g.includes(b.city));
        if (sameRegion) return { level: 2, label: 'قريب من منطقتك' };
    }
    if (a.country && b.country && a.country === b.country) {
        return { level: 1, label: 'من نفس البلد' };
    }
    return { level: 0, label: '' };
};

window.getSuggestions = () => {
    const ml = window.currentUser ? (window.allUsersData[window.currentUser]?.location || "غير محدد") : "غير محدد";
    const myLoc = window.parseUserLocation(ml);
    const followingMap = window.currentFollowing || {};
    const followersMap = window.currentFollowers || {};
    const sentMap = window.sentFollowRequests || {};
    const dismissed = getDismissedSuggestions();
    const sg = [];
    for (let u in (window.allUsersData || {})) {
        if (u === window.currentUser || followingMap[u] || sentMap[u] || dismissed.has(u) || (window.isEitherBlocked && window.isEitherBlocked(u))) continue;
        const d = window.allUsersData[u];
        if (!d || d.isNewsChannel || d.isNewsBot || u.startsWith('news_') || d.isBot) continue;
        const tf = Object.keys(window.allFriendsData[u] || {});
        const mc = tf.filter(f => window.myFriends.includes(f)).length;
        const geo = window.getLocationProximity(myLoc, d.location || '');
        const isl = geo.level >= 2 || !!(d.location && d.location === ml && ml !== "غير محدد");
        const followsMe = !!followersMap[u];
        sg.push({ name: u, data: d, mutualCount: mc, isSameLocation: isl, geoLevel: geo.level, geoLabel: geo.label, followsMe });
    }
    sg.sort((a, b) => {
        if (b.geoLevel !== a.geoLevel) return b.geoLevel - a.geoLevel;
        if (b.followsMe !== a.followsMe) return b.followsMe ? 1 : -1;
        if (b.mutualCount !== a.mutualCount) return b.mutualCount - a.mutualCount;
        if (!!b.data?.online !== !!a.data?.online) return b.data?.online ? 1 : -1;
        return 0;
    });
    return sg;
};
// =============== صفحة الرسائل الكاملة (نسخة الكمبيوتر - على غرار فيسبوك) ===============
window.mpCurrentTarget = null;
window.mpChatUnsubscribe = null;
window.mpTypingUnsubscribe = null;
window.mpTypingTimeout = null;

window.openMessagesLogic = () => {
    if (!window.currentUser) { window.location.hash = ''; return; }
    const sidebar = $('sidebarArea');
    if (sidebar) sidebar.classList.remove('mobile-show');
    const messagesModal = $('messagesPageModal');
    if (messagesModal) messagesModal.classList.remove('mobile-thread-open');
    document.body.classList.add('messages-route-open');
    document.querySelectorAll('.modal').forEach(m => { if (m.id !== 'messagesPageModal') m.classList.remove('show'); });
    let mpm = messagesModal;
    mpm.classList.add('show');
    document.body.style.overflow = 'hidden';
    window.renderMessagesPageList();
    try { window.renderSidebarAd && window.renderSidebarAd(); } catch (_) {}
    if (window.mpCurrentTarget) window.openMessagesPageChat(window.mpCurrentTarget);
};

window.renderMessagesPageList = (filter) => {
    let list = $('messagesPageConvList');
    if (!list) return;
    let entries = [], seen = new Set();
    (window.myFriends || []).forEach(f => { if (window.allUsersData[f]) { entries.push({name: f, time: window.recentChatsData[f] || 0, uc: window.unreadChatsData[f] || 0, d: window.allUsersData[f]}); seen.add(f); } });
    let cu = new Set([...Object.keys(window.recentChatsData || {}), ...Object.keys(window.unreadChatsData || {})]);
    cu.forEach(c => { if (!seen.has(c) && c !== window.currentUser && window.allUsersData[c]) { entries.push({name: c, time: window.recentChatsData[c] || 0, uc: window.unreadChatsData[c] || 0, d: window.allUsersData[c]}); seen.add(c); } });
    entries.sort((a, b) => b.time - a.time);
    if (filter && filter.trim()) {
        let q = filter.trim().toLowerCase();
        entries = entries.filter(e => window.getDisplayName(e.name).toLowerCase().includes(q) || e.name.toLowerCase().includes(q));
    }
    let h = '';
    entries.forEach(e => {
        let active = window.mpCurrentTarget === e.name;
        let dn = window.getDisplayName(e.name);
        let timeStr = e.time ? window.timeAgo(e.time) : '';
        let previewTxt = e.d.online ? 'متصل الآن' : (timeStr || 'انقر لبدء المحادثة');
        h += `<div class="mp-conv-row ${active ? 'active' : ''} ${e.uc > 0 ? 'unread' : ''}" onclick="window.openMessagesPageChat('${e.name}')">
            <img src="${e.d.profilePic || dA}">
            <div class="mp-conv-info">
                <span class="mp-name">${dn}</span>
                <span class="mp-preview">${previewTxt}</span>
            </div>
            ${e.uc > 0 ? `<span class="mp-unread-dot"></span>` : (timeStr ? `<span class="mp-conv-time">${timeStr}</span>` : '')}
        </div>`;
    });
    list.innerHTML = h || '<div style="text-align:center;color:var(--text-muted);padding:40px 15px;font-size:14px;">لا توجد محادثات بعد<br>ابدأ محادثة من صفحة أحد الأصدقاء</div>';
};
window.searchMessagesPageList = (q) => window.renderMessagesPageList(q);

window.openMessagesPageChat = (t) => {
    if (!window.currentUser) return window.showRegisterModal();
    if (window.canMessageUser && !window.canMessageUser(t)) {
        return window.dlgAlert(`هذا العضو (${window.getDisplayName(t)}) يقبل الرسائل من <b>المتابعين المتبادلين فقط</b>.<br>قم بمتابعته وانتظر متابعته لك لبدء المحادثة.`, 'info', 'خصوصية الرسائل');
    }
    window.mpCurrentTarget = t;
    const messagesModal = $('messagesPageModal');
    if (messagesModal && window.innerWidth <= 900) messagesModal.classList.add('mobile-thread-open');
    $('messagesPageEmpty').style.display = 'none';
    $('messagesPageThread').style.display = 'flex';
    $('mpThreadName').innerText = window.getDisplayName(t);
    let td = window.allUsersData[t];
    $('mpThreadAvatar').src = td ? (td.profilePic || dA) : dA;
    window.renderMessagesPageList();
    remove(ref(db, `unreadChats/${window.currentUser}/${t}`));
    let rid = [window.currentUser, t].sort().join('_');

    if (window.mpChatUnsubscribe) window.mpChatUnsubscribe();
    window.mpChatUnsubscribe = onValue(ref(db, `chats/${rid}`), s => {
        let h = '', ur = {}, hu = false, to = window.allUsersData[t]?.online || false;
        if (s.exists()) {
            s.forEach(c => {
                let m = c.val(), mid = c.key, mc = m.sender === window.currentUser ? 'me' : 'other', ts = new Date(m.timestamp).toLocaleTimeString('ar-EG', {hour: '2-digit', minute: '2-digit'});
                if (m.sender !== window.currentUser && !m.read) { ur[mid + '/read'] = true; hu = true; }
                let ci = '';
                if (mc === 'me') { if (m.read) ci = '<i class="fas fa-check-double" style="color:#38bdf8;opacity:1;margin-right:4px;"></i>'; else if (to) ci = '<i class="fas fa-check-double" style="color:#cbd5e1;opacity:0.9;margin-right:4px;"></i>'; else ci = '<i class="fas fa-check" style="color:#cbd5e1;opacity:0.9;margin-right:4px;"></i>'; }
                let th = `<div style="font-size:10px;opacity:0.9;margin-top:4px;display:flex;align-items:center;justify-content:${mc === 'me' ? 'flex-end' : 'flex-start'};gap:4px;">${ci} ${ts}</div>`;
                let textPart = m.text || '';
                let mediaPart = window.renderChatMediaImagesHTML ? window.renderChatMediaImagesHTML(m) : (m.image ? `<img src="${m.image}" style="max-width:100%;border-radius:10px;margin-bottom:5px;cursor:pointer;" onclick="window.open('${m.image}','_blank')">` : '');
                if (m.video) mediaPart += `<video src="${m.video}" controls style="max-width:100%;border-radius:10px;margin-bottom:5px;background:#1e293b;"></video>`;
                let co = mediaPart ? `${mediaPart}${textPart ? `<div class="chat-media-caption">${textPart}</div>` : ''}` : textPart;
                h += `<div class="msg ${mc}">${co}${th}</div>`;
            });
        }
        if (hu) update(ref(db, `chats/${rid}`), ur);
        let cd = $('mpMessages');
        cd.innerHTML = h;
        setTimeout(() => cd.scrollTop = cd.scrollHeight, 50);
    });

    if (window.mpTypingUnsubscribe) window.mpTypingUnsubscribe();
    window.mpTypingUnsubscribe = onValue(ref(db, `chats_typing/${rid}/${t}`), s => { $('mpThreadStatus').style.display = s.val() ? 'inline-block' : 'none'; });
};

window.closeMessagesPageChat = () => {
    const messagesModal = $('messagesPageModal');
    if (messagesModal) messagesModal.classList.remove('mobile-thread-open');
    window.mpCurrentTarget = null;
    const empty = $('messagesPageEmpty');
    const thread = $('messagesPageThread');
    if (empty) empty.style.display = 'flex';
    if (thread) thread.style.display = 'none';
    if (window.mpChatUnsubscribe) {
        window.mpChatUnsubscribe();
        window.mpChatUnsubscribe = null;
    }
    if (window.mpTypingUnsubscribe) {
        window.mpTypingUnsubscribe();
        window.mpTypingUnsubscribe = null;
    }
};

window.handleMessagesPageInput = () => {
    if (!window.mpCurrentTarget) return;
    let r = [window.currentUser, window.mpCurrentTarget].sort().join('_');
    set(ref(db, `chats_typing/${r}/${window.currentUser}`), true);
    clearTimeout(window.mpTypingTimeout);
    window.mpTypingTimeout = setTimeout(() => set(ref(db, `chats_typing/${r}/${window.currentUser}`), false), 1500);
};

window.sendMessagesPageMessage = () => {
    let inp = $('mpChatInput');
    let t = inp.value.trim();
    if (!t || !window.mpCurrentTarget) return;
    let tg = window.mpCurrentTarget, r = [window.currentUser, tg].sort().join('_'), n = Date.now();
    set(ref(db, `chats_typing/${r}/${window.currentUser}`), false);
    clearTimeout(window.mpTypingTimeout);
    push(ref(db, `chats/${r}`), {sender: window.currentUser, text: t, timestamp: n, read: false}).then(() => {
        inp.value = '';
        update(ref(db, `recentChats/${window.currentUser}`), {[tg]: n}).catch(() => {});
        update(ref(db, `recentChats/${tg}`), {[window.currentUser]: n}).catch(() => {});
        set(ref(db, `unreadChats/${tg}/${window.currentUser}`), increment(1)).catch(() => {});
        window.sendMobilePush?.(tg, 'رسالة جديدة — مجتمعنا', `${window.getDisplayName(window.currentUser)}: ${t.slice(0, 90)}`, '/#/messages', `chat-${window.currentUser}`);
    });
};

window.sendMessagesPageMedia = async (e, type) => {
    const files = Array.from(e.target?.files || []);
    const t = window.mpCurrentTarget;
    if (e.target) e.target.value = '';
    if (!files.length || !t) return;
    if (typeof window._uploadAndSendChatMedia === 'function') {
        await window._uploadAndSendChatMedia(files, type, t, 'mpMessages', 'mpChatInput');
    }
};

window.dismissNewUserWelcome = () => {
    try {
        if (window.currentUser) localStorage.setItem('mogtam3_welcome_done_' + window.currentUser, '1');
        else localStorage.setItem('mogtam3_welcome_dismissed', '1');
    } catch (_) {}
    document.getElementById('newUserWelcomeCard')?.remove();
};

function createNewUserWelcomeWidget(followingCount, myLoc) {
    if (!window.currentUser || !window._followDataLoaded || !window._postsDataLoaded) return '';
    const me = window.currentUser;
    try {
        if (localStorage.getItem('mogtam3_welcome_done_' + me) === '1') return '';
    } catch (_) {}
    const meData = window.allUsersData?.[me] || {};
    const name = window.getDisplayName(me);

    const hasPosted = (window.allPosts || []).some(p => p && p.author === me && !p.isNewsBot);
    const hasAvatar = Boolean(meData.profilePic && !(window.isDefaultAvatarUrl && window.isDefaultAvatarUrl(meData.profilePic)));
    const hasLoc = !!(myLoc?.city || myLoc?.country);
    const hasFollowed3 = followingCount >= 3;

    const steps = [
        {
            done: hasPosted,
            chip: 'أول منشور',
            desc: 'ابدأ بكتابة منشور ترحيبي قصير ليتعرف عليك أعضاء مجتمعنا',
            btnIcon: 'fa-pen-nib',
            btnText: 'اكتب أول ترحيب لك',
            btnAction: `const c=document.getElementById('postContent');if(c){c.value='السلام عليكم، أنا عضو جديد في مجتمعنا! سعيد بوجودي معكم 👋✨';c.scrollIntoView({behavior:'smooth',block:'center'});c.focus();}`
        },
        {
            done: hasAvatar,
            chip: 'الصورة الشخصية',
            desc: 'ممتاز! الخطوة التالية: أضف صورتك الشخصية ليتعرف عليك أصدقاؤك بسهولة',
            btnIcon: 'fa-camera',
            btnText: 'تغيير الصورة الشخصية',
            btnAction: `window.openEditProfileModal && window.openEditProfileModal()`
        },
        {
            done: hasLoc,
            chip: 'منطقتك',
            desc: 'حدّد موقعك الجغرافي لعرض أقرب المنشورات والأشخاص من منطقتك',
            btnIcon: 'fa-map-marker-alt',
            btnText: 'تحديد منطقتك الآن',
            btnAction: `window.renderLocationStepModal ? window.renderLocationStepModal() : window.openEditProfileModal()`
        },
        {
            done: hasFollowed3,
            chip: `متابعة (${Math.min(followingCount, 3)}/3)`,
            desc: `تابع 3 أعضاء لتخصيص صفحتك الرئيسية (${Math.min(followingCount, 3)}/3)`,
            btnIcon: 'fa-user-plus',
            btnText: 'اكتشف أعضاء للمتابعة',
            btnAction: `window.openRequestsLogic('discover')`
        }
    ];

    const doneCount = steps.filter(s => s.done).length;
    if (doneCount >= steps.length) {
        try { localStorage.setItem('mogtam3_welcome_done_' + me, '1'); } catch (_) {}
        return '';
    }
    const nextStep = steps.find(s => !s.done) || steps[steps.length - 1];
    const pct = Math.round((doneCount / steps.length) * 100);
    const chipsHtml = steps.map(s => `<span class="welcome-step-chip${s.done ? ' is-done' : ''}"><i class="fas ${s.done ? 'fa-check-circle' : 'fa-circle'}"></i> ${s.chip}</span>`).join('');

    return `<div class="welcome-start-card" id="newUserWelcomeCard">
        <button type="button" class="welcome-start-close" title="إخفاء" onclick="window.dismissNewUserWelcome()"><i class="fas fa-times"></i></button>
        <div class="welcome-start-head">
            <div class="welcome-start-ico"><i class="fas fa-compass"></i></div>
            <div>
                <strong>أهلاً بك يا ${name} في مجتمعنا ✨</strong>
                <span>${nextStep.desc}</span>
            </div>
        </div>
        <div class="welcome-steps-row">${chipsHtml}</div>
        <div class="welcome-start-bar"><div style="width:${pct}%"></div></div>
        <div class="welcome-start-actions">
            <button type="button" class="welcome-btn-primary" onclick="${nextStep.btnAction}"><i class="fas ${nextStep.btnIcon}"></i> ${nextStep.btnText}</button>
            ${nextStep.btnIcon !== 'fa-user-plus' ? `<button type="button" class="welcome-btn-ghost" onclick="window.openRequestsLogic('discover')"><i class="fas fa-users"></i> اكتشف الأعضاء</button>` : ''}
        </div>
    </div>`;
}

function createNearbyFriendsWidget() {
    if (!window.currentUser) return '';
    const meData = window.allUsersData?.[window.currentUser] || {};
    const myLoc = window.parseUserLocation ? window.parseUserLocation(meData.location || '') : { city: '', country: '' };
    const allSg = window.getSuggestions ? window.getSuggestions() : [];
    const nearby = allSg.filter(x => (x.geoLevel || 0) >= 1).slice(0, 10);
    const hasLoc = !!(myLoc.city || myLoc.country);

    if (!hasLoc) {
        return `<div class="nearby-box">
            <div class="nearby-hdr">
                <div class="nearby-title">
                    <span class="nearby-pin"><i class="fas fa-map-marker-alt"></i></span>
                    <div><strong>اكتشف أشخاصاً من منطقتك</strong><span>حدد موقعك لتظهر لك أقرب المنشورات والأصدقاء</span></div>
                </div>
                <button type="button" class="nearby-set-btn" onclick="window.renderLocationStepModal ? window.renderLocationStepModal() : window.openEditProfileModal()"><i class="fas fa-location-arrow"></i> تحديد الآن</button>
            </div>
        </div>`;
    }
    if (nearby.length === 0) return '';

    const avFor = (u) => (window.getUserAvatar ? window.getUserAvatar(u) : (window.allUsersData?.[u]?.profilePic || dA));
    const cards = nearby.map(x => {
        const name = window.getDisplayName(x.name);
        const pic = avFor(x.name);
        const isPriv = x.data?.accountPrivacy === 'private';
        const btnTxt = isPriv ? 'طلب متابعة' : (x.followsMe ? 'رد المتابعة' : 'متابعة');
        const btnIco = isPriv ? 'fa-lock' : 'fa-user-plus';
        const tagCls = x.geoLevel === 3 ? 'nearby-chip-city' : (x.geoLevel === 2 ? 'nearby-chip-near' : 'nearby-chip-country');
        return `<div class="sg-feed-card nearby-card" data-sugg-card="${x.name}">
            <button type="button" class="sg-card-x" title="إخفاء" onclick="event.preventDefault();event.stopPropagation();window.dismissSuggestion('${x.name}',this)"><i class="fas fa-times"></i></button>
            <a href="#/@${x.name}" class="sg-card-link">
                <span class="sg-card-av"><img src="${pic}" onerror="this.src='avatar-male.jpg'">${x.data?.online ? '<i class="sg-dot"></i>' : ''}</span>
                <span class="sg-card-name">${name}</span>
                <span class="nearby-chip ${tagCls}"><i class="fas fa-map-marker-alt"></i> ${x.geoLabel || 'من منطقتك'}</span>
            </a>
            <button type="button" class="sg-card-btn" data-follow-target="${x.name}" onclick="event.preventDefault();event.stopPropagation();window.followUser('${x.name}',this);return false;"><i class="fas ${btnIco}"></i> ${btnTxt}</button>
        </div>`;
    }).join('');

    return `<div class="nearby-box">
        <div class="nearby-hdr">
            <div class="nearby-title">
                <span class="nearby-pin"><i class="fas fa-map-marker-alt"></i></span>
                <div><strong>أصدقاء مقربون من منطقتك</strong><span>أعضاء قريبون منك في مجتمعنا</span></div>
            </div>
            <button type="button" class="sg-see-all" onclick="window.openRequestsLogic('discover')">الكل <i class="fas fa-chevron-left"></i></button>
        </div>
        <div class="sg-feed-track">${cards}</div>
    </div>`;
}

function createSuggestedFriendsWidget() {
    const suggestions = (window.getSuggestions ? window.getSuggestions() : []).slice(0, 10);
    if (suggestions.length === 0) return '';
    const avFor = (u) => (window.getUserAvatar ? window.getUserAvatar(u) : (window.allUsersData?.[u]?.profilePic || dA));
    const cards = suggestions.map(x => {
        const name = window.getDisplayName(x.name);
        const pic = avFor(x.name);
        const isPriv = x.data?.accountPrivacy === 'private';
        const sub = x.geoLabel
            ? `<i class="fas fa-map-marker-alt" style="color:#0E7490;"></i> ${x.geoLabel}`
            : (x.followsMe
                ? `<span class="sg-badge-follows"><i class="fas fa-user-check"></i> يتابعك</span>`
                : (x.mutualCount > 0
                    ? `<i class="fas fa-user-friends"></i> مشتركون: ${x.mutualCount}`
                    : (x.data?.job ? `<i class="fas fa-briefcase"></i> ${x.data.job}` : `@${x.name}`)));
        const btnTxt = isPriv ? 'طلب متابعة' : (x.followsMe ? 'رد المتابعة' : 'متابعة');
        const btnIco = isPriv ? 'fa-lock' : 'fa-user-plus';
        return `<div class="sg-feed-card" data-sugg-card="${x.name}">
            <button type="button" class="sg-card-x" title="إخفاء" aria-label="إخفاء الاقتراح" onclick="event.preventDefault();event.stopPropagation();window.dismissSuggestion('${x.name}',this)"><i class="fas fa-times"></i></button>
            <a href="#/@${x.name}" class="sg-card-link">
                <span class="sg-card-av"><img src="${pic}" onerror="this.src='avatar-male.jpg'">${x.data?.online ? '<i class="sg-dot"></i>' : ''}</span>
                <span class="sg-card-name">${name}</span>
                <span class="sg-card-sub">${sub}</span>
            </a>
            <button type="button" class="sg-card-btn" data-follow-target="${x.name}" onclick="event.preventDefault();event.stopPropagation();window.followUser('${x.name}',this);return false;"><i class="fas ${btnIco}"></i> ${btnTxt}</button>
        </div>`;
    }).join('');
    return `<div class="sg-feed-box">
        <div class="sg-feed-hdr">
            <div class="sg-feed-title"><span class="sg-feed-ico"><i class="fas fa-user-plus"></i></span><div><strong>أشخاص قد تعرفهم</strong><span>اكتشف أعضاء جدد في مجتمعك</span></div></div>
            <button type="button" class="sg-see-all" onclick="window.openRequestsLogic('discover')">عرض الكل <i class="fas fa-chevron-left"></i></button>
        </div>
        <div class="sg-feed-track">${cards}</div>
    </div>`;
}

// ══════════════════════════════════════
// نظام الإعلانات الممولة
// ══════════════════════════════════════
function listenToAds() {
    onValue(ref(db, 'ads'), snap => {
        const now = Date.now();
        const allAds = snap.exists() ? snap.val() : {};
        window._adStatuses = window._adStatuses || {};
        Object.entries(allAds).forEach(([id, ad]) => {
            if (window.currentUser && ad.owner === window.currentUser && window._adStatuses[id] && window._adStatuses[id] !== ad.status && (ad.status === 'active' || ad.status === 'approved' || ad.status === 'rejected')) {
                push(ref(db, `notifications/${window.currentUser}`), { type: ad.status === 'rejected' ? 'ad_rejected' : 'ad_approved', from: 'system', adId: id, adHeadline: ad.headline || '', reason: ad.rejectionReason || '', timestamp: Date.now(), read: false });
            }
            window._adStatuses[id] = ad.status;
        });
        window.allAdsRaw = snap.exists()
            ? Object.entries(allAds)
                .map(([id, a]) => ({ ...a, id }))
                .filter(a => (a.status === 'active' || a.status === 'approved')
                    && (!a.startTimestamp || a.startTimestamp <= now)
                    && (!a.endTimestamp || a.endTimestamp > now))
            : [];
        window.refreshEligibleAds();
    });
}

// يحسب عمر المستخدم الحقيقي من تاريخ ميلاده المسجل في حسابه
window.calcAge = (birthdateStr) => {
    if (!birthdateStr) return null;
    let bd = new Date(birthdateStr);
    if (isNaN(bd.getTime())) return null;
    let today = new Date(), age = today.getFullYear() - bd.getFullYear(), m = today.getMonth() - bd.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < bd.getDate())) age--;
    return age;
};

// يحدد هل هذا الإعلان مستهدف فعلياً للمستخدم الحالي بناءً على بياناته الحقيقية
// (العمر، الجنس، الموقع، الاهتمامات) وليس بشكل عشوائي
// نفس منطق الأهلية، لكن يرجع السبب الدقيق للرفض (يُستخدم في أداة التشخيص)
window.explainAdEligibility = (ad) => {
    let d = window.currentUser ? (window.allUsersData[window.currentUser] || {}) : {};

    // الفئة العمرية: نستبعد فقط إذا كان لدى المستخدم تاريخ ميلاد حقيقي يقع خارج النطاق
    if (window.currentUser && d.birthdate) {
        let age = window.calcAge(d.birthdate);
        if (age != null) {
            if (ad.ageMin && age < ad.ageMin) return { eligible: false, reason: `عمرك (${age}) أقل من الحد الأدنى المستهدف (${ad.ageMin})` };
            if (ad.ageMax && age > ad.ageMax) return { eligible: false, reason: `عمرك (${age}) أكبر من الحد الأقصى المستهدف (${ad.ageMax})` };
        }
    }

    // الجنس: نطابق فقط عند وجود بيانات جنس حقيقية مسجّلة للمستخدم
    if (ad.gender && ad.gender !== 'all') {
        if (window.currentUser && d.gender && d.gender !== ad.gender) return { eligible: false, reason: `الإعلان يستهدف جنس (${ad.gender}) وأنت مسجّل (${d.gender})` };
    }

    // حالة الإعلان نفسه
    if (!['active', 'approved'].includes(ad.status)) return { eligible: false, reason: `حالة الإعلان "${ad.status || 'غير معروفة'}" وليست active` };
    let now = Date.now();
    if (ad.startTimestamp && ad.startTimestamp > now) return { eligible: false, reason: 'موعد بدء الإعلان لم يحن بعد' };
    if (ad.endTimestamp && ad.endTimestamp <= now) return { eligible: false, reason: 'مدة الإعلان انتهت' };

    // المناطق الجغرافية: مطابقة دقيقة بين موقع المستخدم المُهيكل (دولة أو دولة - محافظة) ومناطق استهداف الإعلان
    // مع دعم توافقي للبيانات القديمة (نصوص حرة أُدخلت قبل اعتماد قائمة الدول/المحافظات الرسمية)
    if (ad.locations && ad.locations.length > 0) {
        if (!window.currentUser || !d.location) return { eligible: false, reason: 'لا يوجد موقع محفوظ لحسابك' };
        let ul = d.location.trim();
        let ulLower = ul.toLowerCase();
        let matched = ad.locations.some(loc => {
            let l = String(loc).trim();
            if (l === ul) return true; // تطابق دقيق (نفس الدولة أو نفس المحافظة)
            if (!l.includes(' - ') && ul.split(' - ')[0] === l) return true; // الإعلان يستهدف دولة كاملة، والمستخدم من أي محافظة فيها
            let lLower = l.toLowerCase();
            return lLower && (ulLower.includes(lLower) || lLower.includes(ulLower)); // توافق مع بيانات نصية قديمة
        });
        if (!matched) return { eligible: false, reason: `موقعك "${ul}" غير مطابق لمناطق الإعلان (${ad.locations.join('، ')})` };
    }

    // الاهتمامات: تطابق فعلي مع الاهتمامات التي اختارها المستخدم عند التسجيل
    if (ad.interests && ad.interests.length > 0) {
        if (!window.currentUser || !d.interests || !d.interests.length) return { eligible: false, reason: 'لا يوجد اهتمامات محفوظة لحسابك' };
        if (!ad.interests.some(i => d.interests.includes(i))) return { eligible: false, reason: `اهتماماتك لا تتقاطع مع اهتمامات الإعلان (${ad.interests.join('، ')})` };
    }

    return { eligible: true, reason: '' };
};

window.isAdEligibleForCurrentUser = (ad) => window.explainAdEligibility(ad).eligible;

// يعيد حساب قائمة الإعلانات المؤهلة فعلياً للمستخدم الحالي (تُستدعى عند تغيّر بيانات المستخدم أو الإعلانات)
window.refreshEligibleAds = () => {
    window.activeAds = (window.allAdsRaw || []).filter(ad => { try { return window.isAdEligibleForCurrentUser(ad); } catch (e) { console.warn('[Ads] eligibility', e); return false; } });
    const sig = window.activeAds.map(a => a.id).sort().join(',');
    const changed = sig !== window._adsSig;
    window._adsSig = sig;
    // مواضع الإعلان: العمود الأيسر + أعلى المحادثات (الهاتف). نعيد رسمها إذا تغيّرت القائمة أو كانت فارغة
    try { if (changed || !document.getElementById('sidebarAdSlot')?.innerHTML.trim() || !document.getElementById('mpAdSlot')?.innerHTML.trim()) renderSidebarAd(); } catch (e) { console.warn('[Ads] sidebar', e); }
    // الفيد: لا نعيد بناءه مع كل تحديث للمستخدمين، فقط عند تغيّر الإعلانات المؤهلة
    if (changed && typeof renderFeed === 'function' && document.getElementById('postsFeed')) { let pf = document.getElementById('postsFeed'); if (pf) pf.dataset.renderedIds = ''; renderFeed(); }
};

// أداة تشخيص: تعرض تقرير مرئي (بدون الحاجة لـ Console/DevTools، تشتغل حتى جوه تطبيقات
// الـ WebView زي AppCreator24) يوضح بالظبط ليه إعلان معين بيظهرلك أو لأ
window.debugMyAds = async () => {
    let d = window.allUsersData[window.currentUser] || {};
    console.log('%cبيانات موقعك الحالية المستخدمة في المطابقة:', 'font-weight:bold;color:#2563eb;font-size:13px;', {
        location: d.location, locationPrecise: d.locationPrecise, gender: d.gender, birthdate: d.birthdate, interests: d.interests
    });

    // الشاشة 1: الموقع فقط، بخط كبير، مضمون إنه يظهر كامل بدون أي حاجة تحتاج تمرير
    await window.dlgAlert(
        `<div style="font-size:20px;font-weight:800;color:${d.location ? '#0f172a' : '#dc2626'};margin-bottom:8px;">${d.location || 'لا يوجد موقع محفوظ إطلاقاً'}</div>
         <div style="font-size:13px;color:${d.locationPrecise ? '#16a34a' : '#dc2626'};font-weight:700;">${d.locationPrecise ? '✓ مؤكد بالنظام الدقيق' : '✗ غير مؤكد بالنظام الجديد'}</div>`,
        d.location ? 'info' : 'danger', 'موقعك المحفوظ بالضبط'
    );

    if (!window.allAdsRaw || window.allAdsRaw.length === 0) {
        window.dlgAlert('مفيش أي إعلان status=active وصل أصلاً (تأكد إن الإعلان معتمد، أو إن تحميل الإعلانات نجح).', 'warning', 'تشخيص الإعلانات');
        return;
    }

    // الشاشة 2: سطر واحد مختصر جداً لكل إعلان، مع السبب الدقيق للرفض إن وجد
    let rows = window.allAdsRaw.map(ad => {
        let { eligible, reason } = window.explainAdEligibility(ad);
        return `<div style="text-align:right;font-size:12px;padding:6px 0;border-bottom:1px solid #f1f5f9;">
            <b style="color:${eligible ? '#16a34a' : '#dc2626'};">${eligible ? '✓' : '✗'}</b>
            <b>${ad.headline || '(بدون عنوان)'}</b><br>
            <span style="color:${eligible ? '#16a34a' : '#dc2626'};">${eligible ? 'مؤهل' : reason}</span>
        </div>`;
    }).join('');

    window.dlgAlert(rows + `<div style="font-weight:700;margin-top:8px;font-size:12.5px;">مؤهل لك: ${(window.activeAds || []).length} من ${window.allAdsRaw.length}</div>`, 'info', 'نتيجة المطابقة لكل إعلان');
};

/* إعلانات اليوميات: إن أخفى مانع الإعلانات البطاقة (يتعرف عليها بأسماء الكلاسات) نُعيد رسمها مرة واحدة
 * بأسماء كلاسات عشوائية وتنسيق يُحقن وقت التشغيل، فتظهر وسط المنشورات.                                 */
window.__ensureAdCss = (K) => {
    if (document.getElementById('adcss_' + K)) return;
    const st = document.createElement('style'); st.id = 'adcss_' + K;
    st.textContent = `.${K}-card{border:1.5px solid #e0e7ff !important;background:linear-gradient(to bottom,#fafbff,#fff)}
.${K}-tag{position:absolute;top:12px;left:12px;background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;font-size:11px;font-weight:700;padding:3px 10px;border-radius:20px;display:flex;align-items:center;gap:4px;z-index:2}
.${K}-foot{display:flex;align-items:center;justify-content:space-between;padding:12px;background:#f8fafc;border-radius:0 0 12px 12px;gap:10px;border-top:1px solid #e2e8f0;margin-top:8px}
.${K}-btn{background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;text-decoration:none;padding:8px 18px;border-radius:8px;font-size:13px;font-weight:700;white-space:nowrap;display:flex;align-items:center;gap:6px;flex-shrink:0}
.${K}-card .post-header img.avatar-small{width:40px!important;height:40px!important;min-width:40px!important;max-width:40px!important;border-radius:50%;object-fit:cover}`;
    document.head.appendChild(st);
};
window.__guardFeedAds = () => {
    const pf = document.getElementById('postsFeed'); if (!pf || window.__adGuardDone) return;
    const cards = pf.querySelectorAll('[data-sx]');
    if (!cards.length) return;
    const hidden = [...cards].some(c => !c.offsetHeight || getComputedStyle(c).display === 'none' || getComputedStyle(c).visibility === 'hidden');
    if (!hidden) return;
    window.__adGuardDone = true;                                    // محاولة واحدة فقط لتفادي الحلقات
    window.__adPrefix = 'q' + Math.random().toString(36).slice(2, 8);
    window.__ensureAdCss(window.__adPrefix);
    pf.dataset.renderedIds = '';                                     // يفرض إعادة رسم الخلاصة
    if (typeof window._renderFeed === 'function') window._renderFeed();
};
function createAdHTML(ad) {
    const K = window.__adPrefix || 'xs';      // بادئة أسماء الكلاسات (محايدة؛ تتغير عشوائياً إن أخفى مانع الإعلانات البطاقة)
    const ownerName = window.allUsersData[ad.owner]?.displayName || ad.owner || 'معلن';
    const ownerPic = window.allUsersData[ad.owner]?.profilePic || dA;
    const mediaHtml = ad.mediaUrl
        ? (ad.mediaType === 'image'
            ? `<img src="${ad.mediaUrl}" class="post-media" style="cursor:default;">`
            : `<div class="smart-video-wrap"><video src="${ad.mediaUrl}" class="smart-video" muted playsinline preload="metadata" style="background:#1e293b;cursor:pointer;"></video><div class="sv-overlay"><i class="fas fa-play sv-play-icon"></i></div><button class="sv-mute-btn" onclick="event.stopPropagation();window.toggleVideoMute(this)"><i class="fas fa-volume-mute"></i></button></div>`)
        : '';
    const ctaHtml = ad.destinationUrl
        ? `<a href="${ad.destinationUrl}" target="_blank" rel="noopener" class="${K}-btn"><i class="fas fa-external-link-alt"></i> ${ad.cta || 'اعرف المزيد'}</a>`
        : '';
    return `<div class="post ${K}-card" data-sx="1" style="border:1.5px solid #e0e7ff;position:relative;">
        <div class="${K}-tag"><i class="fas fa-bullhorn"></i> ممول</div>
        <div class="post-header">
            <div style="display:flex;gap:10px;align-items:center;">
                <img src="${ownerPic}" class="avatar-small">
                <div>
                    <div style="font-weight:700;font-size:14px;">${ownerName}</div>
                    <div style="font-size:11px;color:#94a3b8;">إعلان ممول · <i class="fas fa-globe-americas"></i></div>
                </div>
            </div>
        </div>
        ${ad.description ? `<div style="padding:0 0 10px;font-size:14px;color:#334155;">${ad.description}</div>` : ''}
        ${mediaHtml}
        ${ad.headline || ad.destinationUrl ? `
        <div class="${K}-foot">
            <div>
                ${ad.headline ? `<div style="font-size:14px;font-weight:700;color:#0f172a;">${ad.headline}</div>` : ''}
                ${ad.destinationUrl ? `<div style="font-size:11px;color:#64748b;">${ad.destinationUrl.replace(/^https?:\/\//,'').split('/')[0]}</div>` : ''}
            </div>
            ${ctaHtml}
        </div>` : ''}
    </div>`;
}

function buildSidebarAdCard(ad, closable = false) {
    const u = (window.allUsersData || {})[ad.owner] || {};
    const ownerPic = u.profilePic || dA;
    const ownerName = u.displayName || ad.owner || 'معلن';
    return `
        <div class="sidebar-ad-card" style="position:relative;">
            ${closable ? `<button type="button" class="ad-close-x" title="إخفاء الإعلان" aria-label="إخفاء الإعلان" onclick="event.stopPropagation();window.hideMessagesAd('${ad.id}')"><i class="fas fa-times"></i></button>` : ''}
            <div class="sidebar-ad-label"><i class="fas fa-bullhorn"></i> إعلان ممول</div>
            ${ad.mediaUrl && ad.mediaType === 'image' ? `<img src="${ad.mediaUrl}" class="sidebar-ad-img">` : ''}
            <div class="sidebar-ad-body">
                <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;">
                    <img src="${ownerPic}" class="ad-owner-pic" onerror="this.onerror=null;this.src='${dA}'">
                    <span style="font-size:12px;font-weight:700;">${ownerName}</span>
                </div>
                <div class="sidebar-ad-title">${ad.headline || ''}</div>
                <div class="sidebar-ad-desc">${(ad.description||'').substring(0,80)}${(ad.description||'').length>80?'...':''}</div>
                ${ad.destinationUrl ? `<a href="${ad.destinationUrl}" target="_blank" rel="noopener" class="sidebar-ad-btn">${ad.cta||'اعرف المزيد'} <i class="fas fa-arrow-left"></i></a>` : ''}
            </div>
        </div>`;
}
function renderSidebarAd() {
    const ads = window.activeAds || [];
    ['sidebarAdSlot', 'mpAdSlot'].forEach((id, k) => {
        const slot = document.getElementById(id);
        if (!slot) return;
        // إعلان الرسائل فقط يمكن إخفاؤه (يُحفظ الإخفاء لكل إعلان على هذا الجهاز)
        let pool = ads;
        if (id === 'mpAdSlot') { const hid = hiddenMessagesAds(); pool = window._mpAdsOff ? [] : ads.filter(a => !hid.includes(a.id)); }
        if (!pool.length) { slot.innerHTML = ''; return; }
        const ad = pool.length > 1 && k === 1 ? pool[(Math.floor(Math.random() * pool.length) + 1) % pool.length] : pool[Math.floor(Math.random() * pool.length)];
        slot.innerHTML = buildSidebarAdCard(ad, id === 'mpAdSlot');
    });
}
window.renderSidebarAd = renderSidebarAd;
function hiddenMessagesAds() { try { return JSON.parse(localStorage.getItem('hiddenMsgAds') || '[]'); } catch (e) { return []; } }
window.hideMessagesAd = (id) => {
    try { const a = hiddenMessagesAds(); if (!a.includes(id)) a.push(id); localStorage.setItem('hiddenMsgAds', JSON.stringify(a.slice(-200))); } catch (e) { }
    window._mpAdsOff = true;                 // يبقى الموضع فارغاً في هذه الجلسة
    const slot = document.getElementById('mpAdSlot'); if (slot) slot.innerHTML = '';
};

window.getActiveAdHTML = (k = 0) => {
    const ads = window.activeAds;
    if (!ads || !ads.length) return '';
    // تدوير الإعلانات داخل الخلاصة: نقطة بداية عشوائية لكل جلسة ثم إعلان مختلف لكل موضع
    if (window._adBase === undefined) window._adBase = Math.floor(Math.random() * ads.length);
    return createAdHTML(ads[(window._adBase + k) % ads.length]);
};

// ── حقن عناصر رفع المتعدد وشريط التحميل في صندوق النشر ──
function injectUploadUI() {
    const composer = document.getElementById('postContent');
    if (!composer || document.getElementById('postMediaPreviewContainer')) return;
    const wrap = composer.closest('.composer-box') || composer.parentElement;
    if (!wrap) return;

    // منطقة المعاينة
    const previewContainer = document.createElement('div');
    previewContainer.id = 'postMediaPreviewContainer';
    previewContainer.style.cssText = 'display:none;margin-bottom:10px;';
    previewContainer.innerHTML = `<div id="postMediaPreviewGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:8px;"></div>`;

    // شريط التحميل
    const progressWrap = document.createElement('div');
    progressWrap.id = 'postUploadProgressWrap';
    progressWrap.style.cssText = 'display:none;margin-bottom:10px;';
    progressWrap.innerHTML = `
        <div style="background:#e2e8f0;border-radius:10px;overflow:hidden;height:10px;">
            <div id="postUploadProgressBar" style="background:var(--primary);height:100%;width:0%;transition:width .2s;border-radius:10px;"></div>
        </div>
        <div id="postUploadProgressText" style="font-size:12px;color:var(--text-muted);margin-top:5px;text-align:center;font-weight:700;"></div>`;

    // أدخل قبل الـ textarea
    wrap.insertBefore(progressWrap, composer);
    wrap.insertBefore(previewContainer, composer);

    // تحديث أزرار الملفات لتقبل أكثر من ملف
    const fileInputs = wrap.querySelectorAll('input[type="file"]');
    fileInputs.forEach(inp => {
        const accept = inp.accept || '';
        if (accept.includes('image')) {
            inp.multiple = true;
            if (!inp.dataset.upgraded) {
                inp.dataset.upgraded = '1';
                inp.addEventListener('change', (e) => window.previewMedia(e, 'image'));
            }
        } else if (accept.includes('video')) {
            inp.multiple = true;
            if (!inp.dataset.upgraded) {
                inp.dataset.upgraded = '1';
                inp.addEventListener('change', (e) => window.previewMedia(e, 'video'));
            }
        }
    });
}

// شغّل بعد تحميل الصفحة وبعد أي تحديث للـ DOM
document.addEventListener('DOMContentLoaded', () => setTimeout(injectUploadUI, 800));
window.addEventListener('load', () => setTimeout(injectUploadUI, 1200));

function listenToNewsBotPosts() {
    // نستمع على newsPosts (منشورات جديدة) + posts القديمة التي isNewsBot=true
    onValue(query(ref(db, 'newsPosts'), orderByChild('timestamp'), limitToLast(30)), s => {
        window.allNewsPosts = [];
        if (s.exists()) {
            s.forEach(c => { let p = c.val(); p.id = c.key; p.channelId = p.channelId || p.author; window.allNewsPosts.push(p); window.postCache[p.id] = p; });
        }
        // دمج منشورات البوتات من posts القديمة (isNewsBot=true)
        (window.allPosts || []).forEach(p => {
            if (p.isNewsBot && !window.allNewsPosts.find(n => n.id === p.id)) {
                window.allNewsPosts.push(p);
            }
        });
        window.allNewsPosts.sort((a, b) => b.timestamp - a.timestamp);
        if (!window.renderedNewsIds) {
            window.renderedNewsIds = new Set(window.allNewsPosts.map(p => p.id));
            if (window.currentUser && !window.isInitialLoad) { renderFeed(); }
        } else {
            // لا تعيد رسم الصفحة تلقائياً أثناء القراءة — أظهر زر "مقالات جديدة" فقط إذا كانت من قناة يتابعها المستخدم
            const freshFollowedNews = window.allNewsPosts.filter(p =>
                !window.renderedNewsIds.has(p.id) && window.isFollowingChannel?.(p.author)
            );
            if (freshFollowedNews.length > 0) {
                const hash = window.location.hash || '';
                const onHome = (!hash || hash === '#' || hash === '#/')
                    && !document.body.classList.contains('messages-route-open')
                    && !document.querySelector('.modal.show, #chatBox.show, #fullMenuOverlay.open, #fbMediaViewer, #profileModalEnhanced.show');
                const nb = $('newPostsBtn');
                if (nb && onHome) {
                    nb.innerHTML = `<i class='fas fa-arrow-up'></i> ${freshFollowedNews.length} مقال جديد`;
                    nb.style.display = 'flex';
                }
            }
        }
    });
}

function listenToReels() {
    onValue(query(ref(db, 'posts'), orderByChild('isReel'), equalTo(true)), s => {
        let reels = [];
        if (s.exists()) {
            s.forEach(c => {
                let p = c.val();
                p.id = c.key;
                if (p && p.video && !p.isNewsBot) {
                    window.postCache[p.id] = p;
                    reels.push(p);
                }
            });
        }
        reels.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        window._dedicatedReels = reels;
        window.renderReelsTopBar();
    });
    // تضمين فيديوهات المجتمعات العامة في شريط ريلز اليوميات حتى لا يكون فارغاً
    get(ref(db, 'communityVideos')).then(snap => {
        const list = [];
        if (snap.exists()) {
            const all = snap.val() || {};
            Object.keys(all).forEach(cid => {
                const group = all[cid] || {};
                Object.keys(group).forEach(vid => {
                    const v = group[vid];
                    if (v && v.url && v.access !== 'paid') {
                        list.push({
                            id: 'cv_' + vid,
                            author: v.author || 'مجتمعنا',
                            text: v.title || '',
                            video: v.url,
                            timestamp: v.createdAt || 0,
                            views: v.views || {},
                            likes: v.likes || {},
                            isReel: true,
                            isCommunityVideo: true
                        });
                    }
                });
            });
        }
        window._communityReels = list;
        window.renderReelsTopBar();
    }).catch(() => {});
}

/* تخفيف الحمل: تحديثات users/friends/communities تصل بكثرة (حضور المستخدمين مثلاً).
 * نعالج أحدث لقطة فقط وبفاصل أدنى، بدل إعادة بناء الواجهة وتحويل الشجرة كلها عند كل حدث. */
function coalesce(minGapMs, handler) {
    let latest = null, timer = null, lastRun = 0;
    return (snap) => {
        latest = snap;
        if (timer) return;
        const wait = Math.max(0, minGapMs - (Date.now() - lastRun));
        const run = () => { timer = null; lastRun = Date.now(); const s = latest; latest = null; if (s) handler(s); };
        if (wait === 0) run(); else timer = setTimeout(run, wait);
    };
}
const _USERS_CACHE_KEY = 'mogtam3_users_dir_v1';
const _USERS_CACHE_TTL = 10 * 60 * 1000; // 10 دقائق
let _myUserListenerAttached = null;

function _applyUsersDirectory(raw) {
    if (!raw || typeof raw !== 'object') return;
    for (const uname in raw) {
        const u = raw[uname];
        if (u && (!u.profilePic || (window.isDefaultAvatarUrl && window.isDefaultAvatarUrl(u.profilePic)))) {
            u.profilePic = window.getDefaultAvatar ? window.getDefaultAvatar(u) : 'avatar-male.jpg';
        }
    }
    window.allUsersData = raw;
    if (window.isInitialLoad) { listenToPosts(); }
    if (window.currentUser) {
        const me = raw[window.currentUser];
        if (me) {
            if (window.updateSessionCache) window.updateSessionCache(window.currentUser, me);
            if (me.profilePic) {
                ['myNavAvatar','mobileNavAvatar','composerAvatar','cpComposerAvatar','myShareAvatar','modalMyPic'].forEach(id => {
                    const el = $(id);
                    if (el && (!el.src || (window.isDefaultAvatarUrl && window.isDefaultAvatarUrl(el.src)))) el.src = me.profilePic;
                });
            }
        }
        renderSidebarUsers();
        renderRequests();
        window.renderSidebarTop();
        window.initRightSidebar && window.initRightSidebar();
        window.rerenderNotifications && window.rerenderNotifications();
        window.refreshEligibleAds && window.refreshEligibleAds();
    }
}

function _saveCompactUsersCache(raw) {
    try {
        const compact = {};
        for (const k in raw) {
            const u = raw[k];
            if (!u || typeof u !== 'object') continue;
            compact[k] = {
                displayName: u.displayName || k,
                profilePic: u.profilePic || '',
                coverPic: u.coverPic || '',
                bio: u.bio || '',
                location: u.location || '',
                gender: u.gender || '',
                job: u.job || '',
                online: !!u.online,
                isNewsBot: !!u.isNewsBot,
                accountPrivacy: u.accountPrivacy || 'public',
                interests: Array.isArray(u.interests) ? u.interests : undefined,
                followers: u.isNewsBot ? (u.followers || {}) : undefined
            };
        }
        localStorage.setItem(_USERS_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: compact }));
    } catch (_) {}
}

window.refreshUsersDirectory = async (force = false) => {
    try {
        if (!force) {
            const cachedRaw = localStorage.getItem(_USERS_CACHE_KEY);
            if (cachedRaw) {
                const parsed = JSON.parse(cachedRaw);
                if (parsed?.data && (Date.now() - (parsed.ts || 0)) < _USERS_CACHE_TTL) {
                    _applyUsersDirectory(parsed.data);
                    return;
                }
            }
        }
    } catch (_) {}
    try {
        const snap = await get(ref(db, 'users'));
        if (snap.exists()) {
            const raw = snap.val();
            _saveCompactUsersCache(raw);
            _applyUsersDirectory(raw);
        } else if (window.isInitialLoad) {
            listenToPosts();
        }
    } catch (e) {
        console.warn('refreshUsersDirectory error:', e);
        if (window.isInitialLoad) listenToPosts();
    }
};

function listenToUsers() {
    // 1) تحميل فوري من الكاش المحلي + تحديث مرة واحدة فقط من Firebase كل 10 دقائق (يوفر ~90% من الباندويث)
    try {
        const cachedRaw = localStorage.getItem(_USERS_CACHE_KEY);
        if (cachedRaw) {
            const parsed = JSON.parse(cachedRaw);
            if (parsed?.data) _applyUsersDirectory(parsed.data);
            if (!parsed?.ts || (Date.now() - parsed.ts) >= _USERS_CACHE_TTL) {
                window.refreshUsersDirectory(true);
            }
        } else {
            window.refreshUsersDirectory(true);
        }
    } catch (_) {
        window.refreshUsersDirectory(true);
    }
    // 2) بث مباشر لبيانات المستخدم الحالي فقط (حجم صغير جداً)
    if (window.currentUser && _myUserListenerAttached !== window.currentUser) {
        _myUserListenerAttached = window.currentUser;
        onValue(ref(db, `users/${window.currentUser}`), s => {
            if (!s.exists()) return;
            const me = s.val();
            if (me && (!me.profilePic || (window.isDefaultAvatarUrl && window.isDefaultAvatarUrl(me.profilePic)))) {
                me.profilePic = window.getDefaultAvatar ? window.getDefaultAvatar(me) : 'avatar-male.jpg';
            }
            if (!window.allUsersData) window.allUsersData = {};
            window.allUsersData[window.currentUser] = me;
            if (window.updateSessionCache) window.updateSessionCache(window.currentUser, me);
            if (me.profilePic) {
                ['myNavAvatar','mobileNavAvatar','composerAvatar','cpComposerAvatar','myShareAvatar','modalMyPic'].forEach(id => {
                    const el = $(id);
                    if (el && (!el.src || (window.isDefaultAvatarUrl && window.isDefaultAvatarUrl(el.src)))) el.src = me.profilePic;
                });
            }
            window.initRightSidebar && window.initRightSidebar();
            window.refreshEligibleAds && window.refreshEligibleAds();
        });
    }
}

function listenToAllFriends() {
    if (!window.currentUser) return;
    // يستمع لقائمة أصدقاء المستخدم الحالي فقط بدل تحميل أصدقاء المنصة كلها
    onValue(ref(db, `friends/${window.currentUser}`), coalesce(800, s => {
        const prevSig = (window.myFriends || []).slice().sort().join(',');
        const mine = s.exists() ? s.val() : {};
        if (!window.allFriendsData) window.allFriendsData = {};
        window.allFriendsData[window.currentUser] = mine;
        window.myFriends = Object.keys(mine);
        const nextSig = window.myFriends.slice().sort().join(',');
        renderSidebarUsers();
        if (!window.isInitialLoad && prevSig !== nextSig) { renderFeed(); }
    }));
}
function listenToUnreadChats(){ let isInitialUnreadLoad = true; onValue(ref(db,`unreadChats/${window.currentUser}`), s => { window.unreadChatsData = s.exists() ? s.val() : {}; let t=0; if(window.currentChatTarget && window.isChatBoxVisible && window.unreadChatsData[window.currentChatTarget]){ remove(ref(db,`unreadChats/${window.currentUser}/${window.currentChatTarget}`)); delete window.unreadChatsData[window.currentChatTarget]; } let mpm = $('messagesPageModal'); if(window.mpCurrentTarget && mpm && mpm.classList.contains('show') && window.unreadChatsData[window.mpCurrentTarget]){ remove(ref(db,`unreadChats/${window.currentUser}/${window.mpCurrentTarget}`)); delete window.unreadChatsData[window.mpCurrentTarget]; } let unreadSenders = []; for(let x in window.unreadChatsData){ let c = Number(window.unreadChatsData[x]) || 0, p = Number(window.previousUnreadChats[x]) || 0; t+=c; if(c>0 && x!==window.currentChatTarget && x!==window.mpCurrentTarget){ if(isInitialUnreadLoad) unreadSenders.push(x); else if(c>p) { const sender = x; window.showToast("رسالة جديدة", `أرسل ${window.getDisplayName(sender)} رسالة`, window.allUsersData[sender]?.profilePic, () => window.openChat(sender)); } } } if(isInitialUnreadLoad && unreadSenders.length > 0){ let first = unreadSenders[0], name = window.getDisplayName(first); let body = unreadSenders.length === 1 ? `لديك رسالة واردة من ${name}` : `لديك رسائل واردة من ${name} و${unreadSenders.length - 1} آخرين`; window.showToast("رسالة واردة", body, window.allUsersData[first]?.profilePic, () => window.openChat(first)); } isInitialUnreadLoad = false; window.previousUnreadChats = {...window.unreadChatsData}; let b1=$('chatBadge'), b2=$('chatBadgeMobile'); if(t>0){ b1.style.display='inline-block'; b1.innerText=t; b2.style.display='inline-block'; b2.innerText=t; } else { b1.style.display='none'; b2.style.display='none'; } renderSidebarUsers(); if(mpm && mpm.classList.contains('show')) window.renderMessagesPageList(); }); }
function listenToRecentChats(){ onValue(ref(db,`recentChats/${window.currentUser}`), s => { window.recentChatsData = s.exists() ? s.val() : {}; renderSidebarUsers(); let mpm = $('messagesPageModal'); if(mpm && mpm.classList.contains('show')) window.renderMessagesPageList(); }); }
function listenToCommunities() { onValue(ref(db, 'communities'), coalesce(500, s => { window.allCommunities = s.exists() ? s.val() : {}; if($('communitiesModal') && $('communitiesModal').classList.contains('show')) { window.renderCommunitiesList(); } window.renderRightSidebarCommunities && window.renderRightSidebarCommunities(); if (window.currentUser && typeof window.startCallListener === "function") window.startCallListener(); })); }

// ── viewer صورة الخبر — انبثاق داخلي ─────────────────────────
window.openNewsImageViewer = (imgSrc, sourceName) => {
    const oldV = document.getElementById('newsImgViewer');
    if (oldV) oldV.remove();
    if (!document.getElementById('newsViewerStyle')) {
        const st = document.createElement('style');
        st.id = 'newsViewerStyle';
        st.textContent = `@keyframes fadeInViewer{from{opacity:0;transform:scale(.95)}to{opacity:1;transform:scale(1)}}`;
        document.head.appendChild(st);
    }
    const viewer = document.createElement('div');
    viewer.id = 'newsImgViewer';
    viewer.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,0.92);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;animation:fadeInViewer 0.2s ease;';
    viewer.innerHTML = `
        <div style="position:relative;max-width:900px;width:100%;">
            <button onclick="document.getElementById('newsImgViewer').remove()"
                style="position:absolute;top:-44px;left:0;background:rgba(255,255,255,0.15);border:none;color:#fff;width:36px;height:36px;border-radius:50%;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center;">
                <i class="fas fa-times"></i>
            </button>
            <img src="${imgSrc}" style="width:100%;max-height:80vh;object-fit:contain;border-radius:12px;display:block;" onerror="this.src='https://cdn-icons-png.flaticon.com/512/1312/1312922.png'">
            ${sourceName ? `<div style="margin-top:10px;text-align:center;color:rgba(255,255,255,0.7);font-size:13px;"><i class="fas fa-newspaper"></i> ${sourceName}</div>` : ''}
        </div>`;
    viewer.addEventListener('click', e => { if (e.target === viewer) viewer.remove(); });
    document.addEventListener('keydown', function esc(e) { if(e.key==='Escape'){viewer.remove();document.removeEventListener('keydown',esc);} });
    document.body.appendChild(viewer);
};

window.startPrivateListeners = () => { if(window.privateListenersStarted) return; window.privateListenersStarted = true; listenToAllFriends(); listenToFollowData(); listenToNotifications(); listenToUnreadChats(); listenToRecentChats(); listenToCommunities(); setTimeout(window.checkFriendsBirthdays, 3000); if(window.initRewardsSystem) window.initRewardsSystem(); window.scheduleBotCleanup && window.scheduleBotCleanup(); window.startBrokenPicWatcher && window.startBrokenPicWatcher(); };

window.showBanScreen = function(d) {
    let now = Date.now();
    let perm = !d.banUntil || d.banUntil === 0;
    let remaining = '';
    if (!perm) {
        let ms = d.banUntil - now;
        let days = Math.floor(ms / 86400000);
        let hours = Math.floor((ms % 86400000) / 3600000);
        remaining = days > 0 ? `متبقي ${days} يوم و${hours} ساعة` : `متبقي ${hours} ساعة`;
    }
    let reason = d.banReason || 'مخالفة سياسة المنصة';
    document.body.innerHTML = `
        <div style="min-height:100vh;background:#0f172a;display:flex;align-items:center;justify-content:center;font-family:Cairo,sans-serif;padding:20px;">
            <div style="background:#1e293b;border-radius:24px;padding:40px 35px;max-width:480px;width:100%;text-align:center;border:1px solid #334155;">
                <div style="width:90px;height:90px;background:#ef444420;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 25px;">
                    <i class="fas fa-ban" style="font-size:40px;color:#ef4444;"></i>
                </div>
                <h2 style="color:#f1f5f9;font-size:22px;font-weight:800;margin-bottom:10px;">تم إيقاف حسابك</h2>
                <p style="color:#94a3b8;font-size:14px;margin-bottom:25px;line-height:1.7;">
                    ${perm ? 'تم إيقاف حسابك بشكل دائم.' : `تم إيقاف حسابك مؤقتاً.<br><strong style="color:#f59e0b;">${remaining}</strong>`}
                </p>
                <div style="background:#0f172a;border-radius:14px;padding:18px;margin-bottom:25px;border:1px solid #334155;text-align:right;">
                    <div style="font-size:12px;color:#64748b;margin-bottom:6px;font-weight:700;">سبب الإيقاف</div>
                    <div style="color:#e2e8f0;font-size:15px;font-weight:600;">${window.escHtml ? window.escHtml(reason) : String(reason).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</div>
                </div>
                ${perm ? '' : `<div style="background:#f59e0b15;border:1px solid #f59e0b40;border-radius:12px;padding:14px;margin-bottom:20px;color:#fbbf24;font-size:13px;">
                    <i class="fas fa-clock"></i> سيُرفع الإيقاف تلقائياً عند انتهاء المدة
                </div>`}
                <button onclick="window.forceSignOutAndReload ? window.forceSignOutAndReload() : (localStorage.removeItem('savedUser'),location.reload());" 
                    style="background:#334155;color:#94a3b8;border:none;padding:12px 30px;border-radius:12px;font-family:Cairo,sans-serif;font-size:14px;font-weight:700;cursor:pointer;">
                    <i class="fas fa-sign-out-alt"></i> تسجيل الخروج
                </button>
            </div>
        </div>`;
    if (!document.querySelector('link[href*="font-awesome"]')) {
        let fa = document.createElement('link');
        fa.rel = 'stylesheet';
        fa.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css';
        document.head.appendChild(fa);
    }
};

window.fL = function(u, d) {
    if (d.banned) {
        let now = Date.now();
        let perm = !d.banUntil || d.banUntil === 0;
        let expired = !perm && d.banUntil < now;
        if (!expired) {
            localStorage.removeItem('savedUser');
            window.showBanScreen(d);
            return;
        } else {
            import("https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js").then(({update, ref}) => {
                update(ref(db, `users/${u}`), { banned: false, banUntil: null, banReason: null });
            });
        }
    }
    
    window.isInitialNotifLoad = true;
    window.alertedNotifs = new Set();
    window.currentUser = u;
    localStorage.setItem('savedUser', u);
    
    let il = $('initialLoader'); 
    if(il){ 
        il.classList.add('hidden'); 
        setTimeout(() => il.style.display = 'none', 400); 
    } 
    
    let lw = $('loginModal'); 
    if(lw){ 
        lw.style.opacity = '0'; 
        lw.style.pointerEvents = 'none'; 
        setTimeout(() => lw.style.display = 'none', 400); 
    } 
    
    let guestNav = $('guestNav'); 
    if(guestNav) guestNav.style.display = 'none'; 
    
    let loggedInNav = $('loggedInNav'); 
    if(loggedInNav) loggedInNav.style.display = 'flex';

    let navSearch = $('navSearchContainer');
    if(navSearch) navSearch.style.display = 'flex';
    
    let cb = $('composerBox'); 
    if(cb) cb.style.display = 'block'; 
    
    let sidebarAreaContainer = $('sidebarAreaContainer'); 
    if(sidebarAreaContainer) sidebarAreaContainer.style.display = 'block';
    setTimeout(() => { try { window.renderSidebarAd && window.renderSidebarAd(); } catch (_) {} }, 0);
    
    let bottomNav = $('bottomNav'); 
    if(bottomNav) bottomNav.style.display = '';
    
    let n = d.displayName || u; 
    $('currentUserDisplay').innerText = n; 
    let p = d.profilePic || dA; 
    
    ['myNavAvatar','composerAvatar','myShareAvatar','mobileNavAvatar','modalMyPic'].forEach(x => { 
        let el = $(x); 
        if(el) el.src = p; 
    }); 
    
    let ab = $('adminBtn'); 
    if(ab){ 
        ab.style.display = window.isPlatformAdmin?.(u) ? 'flex' : 'none'; 
    } 
    
    try {
        let oRef = ref(db, `users/${u}/online`);
        // نمط الحضور الرسمي من Firebase: نعيد تسجيل onDisconnect كل مرة يُعاد الاتصال،
        // لأن الإشارة القديمة تضيع لو انقطع الاتصال وأعيد الاتصال (شائع في الموبايل)
        onValue(ref(db, '.info/connected'), (snap) => {
            if (snap.val() === true) {
                onDisconnect(oRef).set(false).then(() => {
                    set(oRef, true);
                });
            }
        });
        
        onValue(ref(db, `users/${u}/banned`), (snap) => {
            if (snap.val() === true) {
                get(ref(db, `users/${u}`)).then(s => {
                    if (!s.exists()) return;
                    let ud = s.val();
                    let now = Date.now();
                    let perm = !ud.banUntil || ud.banUntil === 0;
                    let expired = !perm && ud.banUntil < now;
                    if (!expired) {
                        set(ref(db, `users/${u}/online`), false);
                        localStorage.removeItem('savedUser');
                        window.showBanScreen(ud);
                    }
                });
            }
        });
    } catch(e) {
        console.error("Error setting online status:", e);
    }
    
    window.runOnboardingChecks && window.runOnboardingChecks(d);
    
    if(!window.usersListenerActive) { 
        window.usersListenerActive = true; 
        if(typeof listenToUsers === 'function') listenToUsers();
    }
    
    if(typeof window.startPrivateListeners === 'function') {
        window.startPrivateListeners();
    }
    
    if(typeof listenToReels === 'function') listenToReels();
    if(typeof listenToNewsBotPosts === 'function') listenToNewsBotPosts();
    listenToAds();
    
    setTimeout(() => { 
        if(typeof window.initRightSidebar === 'function') window.initRightSidebar();
    }, 1500);
    
    setTimeout(() => { 
        let nca = document.getElementById('newsChannelsArea'); 
        if(nca && typeof window.renderNewsChannels === 'function') window.renderNewsChannels(); 
    }, 1500);
    
    setTimeout(() => { 
        if (typeof window.initCallNotifications === 'function') window.initCallNotifications(); 
    }, 2000);
    
    if(!window.isInitialLoad) { 
        window.renderedPostIds = new Set((window.allPosts || []).map(p => p.id)); 
        window.feedLim = 5; 
        if(typeof renderFeed === 'function') renderFeed(); 
        if(typeof handleRouting === 'function') handleRouting();
    }
    
    setTimeout(() => {
        const errorOverlay = document.getElementById('dlg-overlay');
        if(errorOverlay && errorOverlay.classList.contains('dlg-show')) {
            const errorTitle = document.getElementById('dlg-title');
            if(errorTitle && errorTitle.innerText === 'خطأ في الاتصال') {
                errorOverlay.classList.remove('dlg-show');
            }
        }
    }, 500);
};

window.rU = function() { 
    window.isInitialNotifLoad = true; 
    window.alertedNotifs = new Set(); 
    localStorage.removeItem('savedUser'); 
    window.currentUser = null; 
    updateFeedFilterVisibility();
    
    let b = $('loginBtn'); 
    if(b){ 
        b.innerText = "دخول"; 
        b.disabled = false; 
    } 
    
    let hash = window.location.hash; 
    let isPublicPage = hash.startsWith('#/post/') || hash.startsWith('#/@');
    
    if(!isPublicPage) { 
        let s = $('hideLoginStyle'); 
        if(s) s.remove(); 
    }
    
    let l = $('initialLoader'); 
    if(l) l.style.display = 'none'; 
    
    let ab = $('adminBtn'); 
    if(ab) ab.style.display = 'none'; 
    
    let lw = $('loginModal'); 
    if(lw && isPublicPage) { 
        lw.style.opacity = '0'; 
        lw.style.pointerEvents = 'none'; 
        lw.style.display = 'none'; 
    } else if(lw) {
        lw.style.display = 'flex';
        lw.style.opacity = '1';
        lw.style.pointerEvents = 'auto';
    }
    
    let guestNav = $('guestNav'); 
    if(guestNav) guestNav.style.display = 'flex'; 
    
    let loggedInNav = $('loggedInNav'); 
    if(loggedInNav) loggedInNav.style.display = 'none';
    
    let cb = $('composerBox'); 
    if(cb) cb.style.display = 'none'; 
    
    let sidebarAreaContainer = $('sidebarAreaContainer'); 
    if(sidebarAreaContainer) sidebarAreaContainer.style.display = 'none';
    
    let bottomNav = $('bottomNav'); 
    if(bottomNav) bottomNav.style.display = 'none';
    
    if(hash === '' || hash === '#/') { 
        window.location.replace('#/login'); 
    }
    
    if(!window.usersListenerActive) { 
        window.usersListenerActive = true; 
        if(typeof listenToUsers === 'function') listenToUsers();
    }
};

// =============== دوال الريلز والمشاركة والإدارة ===============

window.generateReelsWidgetHTML = () => {
    if(!window.allReels || window.allReels.length === 0) return '';
    let h = '<div class="reels-widget" style="background:#fff;border:1px solid var(--border-color);border-radius:16px;padding:15px;margin-bottom:20px;overflow:hidden;"><div style="font-weight:800;font-size:15px;color:var(--primary);margin-bottom:12px;display:flex;align-items:center;gap:8px;"><i class="fas fa-film"></i> ريلز</div><div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:5px;">';
    window.allReels.slice(0, 6).forEach((r, idx) => {
        let globalIdx = window.allReels.findIndex(x => x.id === r.id);
        let vc = r.views ? Object.keys(r.views).length : 0;
        let ap = window.allUsersData[r.author]?.profilePic || dA;
        h += `<div class="reel-thumb" style="flex-shrink:0;width:100px;height:160px;position:relative;cursor:pointer;border-radius:12px;overflow:hidden;" onclick="window.openReelsViewer(${globalIdx})"><video src="${r.video}" autoplay loop muted playsinline preload="auto" style="width:100%;height:100%;object-fit:cover;pointer-events:none;background:#1e293b;"></video><div style="position:absolute;bottom:0;left:0;right:0;background:linear-gradient(transparent,rgba(0,0,0,0.7));padding:8px 6px;"><img src="${ap}" style="width:24px;height:24px;border-radius:50%;border:1px solid #fff;"><span style="color:#fff;font-size:10px;margin-right:4px;"><i class="fas fa-play"></i> ${vc}</span></div></div>`;
    });
    h += `</div></div>`;
    return h;
};

window.renderReelsTopBar = () => {
    let c = document.getElementById('reelsTopBar');
    const seen = new Set();
    const merged = [];
    [...(window._dedicatedReels || []), ...((window.allPosts || []).filter(p => p && p.video && !p.isNewsBot)), ...(window._communityReels || [])].forEach(r => {
        if (!r || !r.video) return;
        const key = r.id || r.video;
        if (seen.has(key) || seen.has(r.video)) return;
        seen.add(key);
        seen.add(r.video);
        merged.push(r);
    });
    merged.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    window.allReels = merged;
    if (!c) return;
    if (!window.currentUser && merged.length === 0) { c.style.display = 'none'; return; }
    c.style.removeProperty('display');
    const getReelPoster = (url) => {
        if (!url || typeof url !== 'string') return '';
        if (url.includes('res.cloudinary.com') && url.includes('/video/upload/')) {
            return url.replace('/video/upload/', '/video/upload/so_0.5,w_320,f_jpg,q_auto/').replace(/\.(mp4|mov|webm|m4v)(\?.*)?$/i, '.jpg');
        }
        return '';
    };
    let h = `<div class="reel-add-btn" onclick="var inp=document.getElementById('reelFileInput');if(inp){inp.click();}else{window.scrollTo({top:0,behavior:'smooth'});}"><i class="fas fa-plus"></i><span>أضف ريلز</span></div>`;
    merged.slice(0, 12).forEach((r, idx) => {
        let ap = window.getUserAvatar ? window.getUserAvatar(r.author) : ((window.allUsersData[r.author] && window.allUsersData[r.author].profilePic) ? window.allUsersData[r.author].profilePic : dA);
        let dn = window.getDisplayName(r.author);
        let vc = r.views ? Object.keys(r.views).length : 0;
        let poster = r.thumbnail || r.poster || getReelPoster(r.video);
        let vSrc = r.video.includes('#') ? r.video : (r.video + '#t=0.5');
        h += `<div class="reel-thumb" onclick="window.openReelsViewer(${idx})"><video src="${vSrc}"${poster ? ` poster="${poster}"` : ''} autoplay loop muted playsinline preload="auto" style="width:100%;height:100%;object-fit:cover;pointer-events:none;background:#0f172a;"></video><img src="${ap}" class="r-author-pic"><span class="r-views"><i class="fas fa-play"></i> ${vc}</span><span class="r-author-name">${dn}</span></div>`;
    });
    c.innerHTML = h;
    c.scrollLeft = 0;
    c.querySelectorAll('video').forEach(v => { try { v.muted = true; v.play().catch(() => {}); } catch (_) {} });
};

window.openReelsViewerByPostId = (post, videoUrl) => {
    if (!window.currentUser) return window.showRegisterModal();
    if (!post) return;
    const vid = videoUrl || post.video || (Array.isArray(post.videos) ? post.videos[0] : '');
    if (!vid) return;
    // التأكد من شمول كل فيديوهات اليوميات والمجتمعات في قائمة التقلب
    const seen = new Set();
    const list = [];
    const pushItem = (item) => {
        if (!item) return;
        const vUrl = item.video || (Array.isArray(item.videos) ? item.videos[0] : '');
        if (!vUrl || seen.has(vUrl)) return;
        seen.add(vUrl);
        list.push(item.video ? item : { ...item, video: vUrl });
    };
    [...(window._dedicatedReels || []), ...((window.allPosts || []).filter(p => p && !p.isNewsBot && (p.video || (p.videos && p.videos.length)))), ...(window._communityReels || [])].forEach(pushItem);
    let idx = list.findIndex(x => (post.id && x.id === post.id) || x.video === vid);
    if (idx === -1) {
        list.unshift({ ...post, video: vid });
        idx = 0;
    }
    window.allReels = list;
    window.openReelsViewer(idx);
};

window.toggleReelCaption = (btn) => {
    const wrap = btn?.closest('.reel-cap-wrap');
    const cap = wrap?.querySelector('.reel-caption');
    if (!cap) return;
    const expanded = cap.classList.toggle('expanded');
    wrap.classList.toggle('is-expanded', expanded);
    btn.innerText = expanded ? 'أقل' : 'المزيد..';
};

window.toggleReelMuteBtn = (btn) => {
    const screen = btn?.closest('.reel-screen');
    const vid = screen?.querySelector('video');
    if (!vid) return;
    vid.muted = !vid.muted;
    const ico = btn.querySelector('i');
    if (ico) ico.className = vid.muted ? 'fas fa-volume-mute' : 'fas fa-volume-up';
};

window.toggleReelPlayPause = (vid) => {
    if (!vid) return;
    if (vid.paused) {
        if (window.pauseAllOtherVideos) window.pauseAllOtherVideos(vid);
        vid.play().catch(() => {});
    } else {
        vid.pause();
    }
};

window.shuffleArray = (arr) => { let a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { let j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

let reelsSwipeBound = false;
function attachReelsSwipeHandlers(area) {
    if (reelsSwipeBound) return;
    reelsSwipeBound = true;
    let startY = 0, transitioning = false, ignoreSwipe = false;

    function getItems() { return area.querySelectorAll('.reel-screen'); }
    function currentIndex() {
        let idx = Math.round(area.scrollTop / area.clientHeight);
        return Math.max(0, Math.min(idx, getItems().length - 1));
    }
    function goTo(idx) {
        let items = getItems();
        idx = Math.max(0, Math.min(idx, items.length - 1));
        if (!items[idx]) return;
        transitioning = true;
        items[idx].scrollIntoView({ behavior: 'smooth', block: 'start' });
        window.currentReelIdx = idx;
        setTimeout(() => { transitioning = false; }, 420);
    }
    area.addEventListener('touchstart', (e) => {
        ignoreSwipe = !!e.target.closest('.reel-caption.expanded');
        startY = e.touches[0].clientY;
    }, { passive: true });
    area.addEventListener('touchmove', (e) => {
        if (ignoreSwipe) return;
        e.preventDefault();
    }, { passive: false });
    area.addEventListener('touchend', (e) => {
        if (transitioning || ignoreSwipe) return;
        let endY = e.changedTouches[0].clientY, delta = startY - endY;
        if (Math.abs(delta) < 40) return; // حركة بسيطة جدًا، تجاهلها
        goTo(currentIndex() + (delta > 0 ? 1 : -1)); // حركة واحدة = فيديو واحد فقط، بغض النظر عن قوة السحب
    });
    area.addEventListener('wheel', (e) => {
        if (e.target.closest('.reel-caption.expanded')) return;
        e.preventDefault();
        if (transitioning) return;
        goTo(currentIndex() + (e.deltaY > 0 ? 1 : -1));
    }, { passive: false });
}

window.openReelsLogic = (startIdx) => {
    let area = document.getElementById('reelsScrollArea');
    let modal = document.getElementById('reelsViewerModal');
    if (!area || !modal) return;
    if (window.stopAllReelsVideos) window.stopAllReelsVideos();
    if (window.pauseAllOtherVideos) window.pauseAllOtherVideos(null);
    let baseReels = (window.allReels && window.allReels.length > 0)
        ? window.allReels
        : (window.allPosts || []).filter(p => p && !p.isNewsBot && (p.video || (p.videos && p.videos.length))).map(p => p.video ? p : { ...p, video: p.videos[0] });
    if (baseReels.length === 0) {
        area.innerHTML = '<p style="text-align:center;color:#fff;padding:40px;font-size:16px;">لا يوجد فيديوهات حالياً.</p>';
        modal.classList.add('show');
        document.body.style.overflow = 'hidden';
        return;
    }
    // وضع الفيديو المضغوط عليه أولاً دائماً مع إمكانية التقلب لباقي الفيديوهات بالسحب لأعلى وأسفل
    let safeIdx = Math.max(0, Math.min(startIdx || 0, baseReels.length - 1));
    let clickedReel = baseReels[safeIdx];
    let others = window.shuffleArray(baseReels.filter((_, i) => i !== safeIdx));
    let reels = clickedReel ? [clickedReel, ...others] : others;
    reels.forEach((r, i) => {
        let ap = window.getUserAvatar ? window.getUserAvatar(r.author) : ((window.allUsersData[r.author] && window.allUsersData[r.author].profilePic) ? window.allUsersData[r.author].profilePic : dA);
        let dn = window.getDisplayName(r.author);
        let vc = r.views ? Object.keys(r.views).length : 0;
        let lc = r.likes ? Object.keys(r.likes).length : 0;
        let cc = (r.comments && typeof r.comments === 'object') ? Object.keys(r.comments).length : 0;
        let hl = window.currentUser && r.likes && r.likes[window.currentUser];
        let rawDesc = String(r.text || r.caption || r.description || r.title || '').trim();
        let formattedDesc = rawDesc ? (window.formatMentions ? window.formatMentions(rawDesc) : rawDesc) : '';
        let isLongDesc = rawDesc.length > 32 || rawDesc.includes('\n');
        let timeStr = r.timestamp && window.timeAgo ? window.timeAgo(r.timestamp) : '';
        let canFollow = window.currentUser && r.author && r.author !== window.currentUser && !window.currentFollowing?.[r.author] && !window.sentFollowRequests?.[r.author];
        let followPill = canFollow ? `<button type="button" class="reel-follow-pill" data-follow-target="${r.author}" onclick="event.stopPropagation();window.followUser('${r.author}',this)">متابعة</button>` : '';
        let div = document.createElement('div');
        div.className = 'reel-screen';
        div.setAttribute('data-id', r.id || '');
        div.innerHTML = `<video src="${r.video}" loop muted playsinline preload="${i === 0 ? 'auto' : 'metadata'}" onclick="window.toggleReelPlayPause(this)"></video>
            <div class="reel-overlay"></div>
            <div class="reel-side-actions">
                <button class="reel-action-btn" onclick="event.stopPropagation();window.toggleReelLike('${r.id}',this)"><i class="${hl ? 'fas' : 'far'} fa-heart" style="${hl ? 'color:#ef4444;' : ''}"></i><span>${lc}</span></button>
                ${r.id ? `<button class="reel-action-btn" onclick="event.stopPropagation();window.stopAllReelsVideos();$('reelsViewerModal')?.classList.remove('show');document.body.style.overflow='auto';window.openPostModal('${r.id}')"><i class="far fa-comment-dots"></i><span>${cc}</span></button>` : ''}
                ${r.id ? `<button class="reel-action-btn" onclick="event.stopPropagation();window.openShareModal('${r.id}')"><i class="fas fa-share"></i><span>مشاركة</span></button>` : ''}
                <div class="reel-action-btn"><i class="fas fa-eye"></i><span>${vc}</span></div>
                <button class="reel-action-btn" onclick="event.stopPropagation();window.toggleReelMuteBtn(this)" title="الصوت"><i class="fas fa-volume-up"></i></button>
            </div>
            <div class="reel-info">
                <div class="r-author-hdr" onclick="event.stopPropagation();window.stopAllReelsVideos();$('reelsViewerModal')?.classList.remove('show');document.body.style.overflow='auto';window.openProfile('${r.author}')">
                    <img src="${ap}" onerror="this.src='avatar-male.jpg'">
                    <div class="r-author-meta">
                        <h4>${dn}</h4>
                        ${timeStr ? `<span class="r-time">${timeStr}</span>` : ''}
                    </div>
                    ${followPill}
                </div>
                ${formattedDesc ? `<div class="reel-cap-wrap"><p class="reel-caption">${formattedDesc}</p>${isLongDesc ? `<button type="button" class="reel-cap-more" onclick="event.stopPropagation();window.toggleReelCaption(this)">المزيد..</button>` : ''}</div>` : ''}
            </div>`;
        area.appendChild(div);
    });
    modal.classList.add('show');
    document.body.style.overflow = 'hidden';
    area.scrollTop = 0;
    window.currentReelIdx = 0;
    attachReelsSwipeHandlers(area);
    setTimeout(() => {
        let items = area.querySelectorAll('.reel-screen');
        items.forEach(div => { if (reelsObserver) reelsObserver.observe(div); });
        let firstVid = items[0] ? items[0].querySelector('video') : null;
        if (firstVid) {
            if (window.pauseAllOtherVideos) window.pauseAllOtherVideos(firstVid);
            firstVid.muted = false;
            firstVid.play().catch(() => { firstVid.muted = true; firstVid.play().catch(() => {}); });
        }
    }, 60);
};

window.toggleReelLike = (id, btn) => {
    if(!window.currentUser) return window.showRegisterModal();
    let r = ref(db, `posts/${id}/likes/${window.currentUser}`);
    get(r).then(s => {
        if(s.exists()) { remove(r); if(btn){ let i=btn.querySelector('i'); if(i){i.className='far fa-heart';i.style.color='';} let sp=btn.querySelector('span'); if(sp&&!isNaN(parseInt(sp.innerText))) sp.innerText=parseInt(sp.innerText)-1; } }
        else { set(r, true); window.playLikeSound(); if(btn){ let i=btn.querySelector('i'); if(i){i.className='fas fa-heart';i.style.color='#ef4444'; i.style.animation='likePopAnim .45s ease'; setTimeout(()=>{if(i)i.style.animation='';},450);} let sp=btn.querySelector('span'); if(sp&&!isNaN(parseInt(sp.innerText))) sp.innerText=parseInt(sp.innerText)+1; } }
    });
};

window.openShareLogic = (id) => {
    if(!window.currentUser) return window.showRegisterModal();
    let p = window.postCache[id] || window.allPosts.find(x => x.id === id);
    let sharePostIdEl = document.getElementById('sharePostId');
    if(sharePostIdEl) sharePostIdEl.value = id;
    if(p) { window.executeShare(); } else {
        get(ref(db, `posts/${id}`)).then(s => { if(s.exists()){ let post=s.val(); post.id=id; window.postCache[id]=post; window.allPosts.push(post); window.executeShare(); } });
    }
};

window.checkFriendsBirthdays = () => {
    if(!window.currentUser || !window.myFriends) return;
    let today = new Date(), tm = today.getMonth()+1, td = today.getDate();
    window.myFriends.forEach(f => {
        let d = window.allUsersData[f]; if(!d || !d.birthdate) return;
        let parts = d.birthdate.split('-'); if(parts.length < 3) return;
        let bm = parseInt(parts[1]), bd = parseInt(parts[2]);
        if(bm === tm && bd === td) window.showToast('🎂 عيد ميلاد!', `اليوم عيد ميلاد ${window.getDisplayName(f)}`, d.profilePic || dA);
    });
};

window.warnUser = (uid) => {
    if(!window.currentUser || !window.isPlatformAdmin?.(window.currentUser)) return;
    window.dlgPrompt(`رسالة تحذير لـ ${window.getDisplayName(uid)}:`, '', 'اكتب رسالة التحذير...').then(msg => {
    if(msg) push(ref(db, `notifications/${uid}`), {type:'system', text:'⚠️ تحذير من الإدارة: ' + msg, timestamp:Date.now(), read:false}); });
};

window.adminDeletePost = (id) => {
    if(!window.currentUser || !window.isPlatformAdmin?.(window.currentUser)) return;
    window.dlgDanger('حذف هذا المنشور إدارياً؟', 'حذف إداري').then(ok => { if(ok) remove(ref(db, `posts/${id}`)); });
};

// =============== ربط الدوال الداخلية للنافذة لاستدعائها من auth.js ===============
window._listenToUsers = listenToUsers;
window._listenToReels = listenToReels;
window._listenToNewsBotPosts = listenToNewsBotPosts;
window._renderFeed = renderFeed;
window._handleRouting = handleRouting;

// =============== بدء التشغيل (من جلسة Firebase Auth الموثقة) ===============
(async () => {
    let b = $('loginBtn');
    if (b) { b.innerText = "جاري..."; b.disabled = true; }
    try {
        const session = typeof window.restoreSession === 'function' ? await window.restoreSession() : null;
        if (session && session.handle && session.data) {
            window.fL(session.handle, session.data);
        } else {
            window.rU();
        }
    } catch (err) {
        console.error("Startup error:", err);
        window.rU();
    }
})();

// ============================================================
// نظام عام وموحّد لزر الرجوع (الهاتف/المتصفح) لكل النوافذ المنبثقة
// اللي مش مربوطة أصلاً بنظام الـ hash (مثل: الشات، مشاركة منشور،
// تعديل منشور، القائمة الكاملة للموبايل، قوائم الإشعارات/المستخدم).
// الصفحات المربوطة بالفعل بـ hash (البروفايل، المنشور، المجتمعات،
// الريلز، الإحصائيات...) شغالة من قبل عن طريق نظام الراوتينج فوق
// ومش محتاجة تتكرر هنا حتى ما تتسجلش خطوتين في تاريخ المتصفح لكل فتحة.
(function () {
    const BACK_TARGETS = {
        chatBox: {
            isOpen: (el) => el.classList.contains('show'),
            close: () => { if (window.minimizeChat) window.minimizeChat({ stopPropagation() {} }); }
        },
        shareModal: {
            isOpen: (el) => el.classList.contains('show'),
            close: () => { let el = document.getElementById('shareModal'); if (el) el.classList.remove('show'); document.body.style.overflow = 'auto'; }
        },
        editPostModal: {
            isOpen: (el) => el.classList.contains('show'),
            close: () => { if (window.closeEditPostModal) window.closeEditPostModal(); }
        },
        notifDropdown: {
            isOpen: (el) => el.style.display === 'flex',
            close: () => { if (window.closeNotifPanel) window.closeNotifPanel(); }
        },
        userMenuDropdown: {
            isOpen: (el) => el.style.display && el.style.display !== 'none',
            close: () => { let el = document.getElementById('userMenuDropdown'); if (el) el.style.display = 'none'; }
        },
        mobileUserMenuDropdown: {
            isOpen: (el) => el.style.display && el.style.display !== 'none',
            close: () => { let el = document.getElementById('mobileUserMenuDropdown'); if (el) el.style.display = 'none'; }
        },
        fbCommentsSheet: {
            isOpen: (el) => el.classList.contains('open'),
            close: () => { if (window.closeMvCommentsSheet) window.closeMvCommentsSheet(); }
        }
    };

    window._backStack = window._backStack || [];

    function pushLayer(id) {
        if (window._backStack.includes(id)) return;
        window._backStack.push(id);
        try { history.pushState({ _uiLayer: id }, '', location.href); } catch (e) {}
    }
    function popLayer(id) {
        let i = window._backStack.indexOf(id);
        if (i !== -1) window._backStack.splice(i, 1);
    }

    function watch(id, cfg) {
        let el = document.getElementById(id);
        if (!el) return;
        let wasOpen = cfg.isOpen(el);
        new MutationObserver(() => {
            let open = cfg.isOpen(el);
            if (open && !wasOpen) pushLayer(id);
            else if (!open && wasOpen) popLayer(id);
            wasOpen = open;
        }).observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
    }

    function init() {
        Object.keys(BACK_TARGETS).forEach(id => watch(id, BACK_TARGETS[id]));
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    // زر الرجوع (فعلي من المتصفح/الهاتف) بيقفل آخر طبقة مفتوحة بس ولا يخرج من الصفحة نهائياً
    window.addEventListener('popstate', () => {
        if (!window._backStack.length) {
            if (typeof handleRouting === 'function') handleRouting();
            return;
        }
        let topId = window._backStack[window._backStack.length - 1];
        let cfg = BACK_TARGETS[topId];
        popLayer(topId);
        if (cfg) cfg.close();
        if (typeof handleRouting === 'function') handleRouting();
    });
})();



// دوال بسيطة للتوافق مع الأكواد القديمة
window.closeFbViewer = () => { window.closeMediaViewer?.(); };
window.fbNavMedia = (dir) => { window.mediaViewerNav?.(dir); };
window.fbToggleLike = () => { let p = window._fbCurrentPost; if(p) window.toggleLike(p.id, p.author, null); };
window.fbSharePost = () => { let p = window._fbCurrentPost; if(p) { window.closeMediaViewer?.(); setTimeout(() => window.openShareModal?.(p.id), 300); } };
window.fbOpenComments = () => { window.openMvCommentsSheet?.(true); };
window.fbCloseComments = () => { window.closeMvCommentsSheet?.(); };
window.fbSubmitComment = () => { window.mvAddComment?.(window._fbCurrentPost?.id, window._fbCurrentPost?.author); };


// ══ Telegram Proxy ══
window.getMediaUrl = async (url, fileId) => {
    if (!fileId) return url;
    try { const r = await fetch(url, {method:'HEAD'}); if(r.ok) return url; } catch(e) {}
    return window.MEDIA_WORKER_URL + '/media/' + fileId;
};
window.checkBrokenProfilePic = async () => {};
window.startBrokenPicWatcher = () => {};
document.addEventListener('error', e => {
    const img = e.target; if (img.tagName !== 'IMG') return;
    const fid = img.dataset?.fileId;
    if (fid && !img.dataset?.fixed) {
        // لو عندها file_id — جيبها من الـ Worker
        img.dataset.fixed = '1';
        img.src = (window.MEDIA_WORKER_URL||'') + '/media/' + fid;
    } else if (!img.dataset?.errHandled) {
        // صورة قديمة بدون file_id — أظهر placeholder بدل الأسود
        img.dataset.errHandled = '1';
        // التعرف على الصور الشخصية (دائرية أو بأسماء كلاسات خاصة بالصور الشخصية)
        let roundish = false;
        try { roundish = /50%|999px/.test(getComputedStyle(img).borderRadius || '') || /border-radius:\s*50%/.test(img.getAttribute('style') || ''); } catch (_) {}
        const isAvatar = (window.isDefaultAvatarUrl ? window.isDefaultAvatarUrl(img.src) : img.src?.includes('avatar-'))
            || /avatar|profile-pic|rs-user-pic|rs-channel-pic|r-author-pic|ad-owner-pic/i.test(img.className || '')
            || img.id === 'hc-avatar' || !!img.closest('#hc-mutual-pics, .suggested-card, .user-row, .mention-item, .mp-conv-row, .friend-card-enhanced, .comment, .post-header')
            || roundish;
        if (isAvatar) {
            // صورة شخصية فاشلة: نستبدلها بالصورة الافتراضية بدون أي تغيير في الأبعاد أو الشفافية
            img.style.minHeight = '';
            img.style.opacity = '';
            if (img.dataset.imageFallback !== '1') img.src = brokenImageFallback;
        } else {
            // placeholder رمادي بأيقونة صورة
            img.style.background = 'linear-gradient(135deg, #1e293b 0%, #334155 100%)';
            img.style.minHeight = img.style.minHeight || '120px';
            img.alt = '📷 الصورة غير متاحة';
            img.style.opacity = '0.4';
        }
    }
}, true);


// ═══════════════════════════════════════════════════════
//  تنظيف منشورات القنوات الإخبارية القديمة فقط (أكثر من 7 أيام)
//  منشورات الأعضاء العاديين لا تُحذف تلقائياً أبداً وتبقى مدى الحياة.
// ═══════════════════════════════════════════════════════
window.cleanOldBotPosts = async () => {
    if (!window.currentUser || !window.isPlatformAdmin?.(window.currentUser)) return;
    const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
    const cutoff = Date.now() - SEVEN_DAYS;

    try {
        const [newsSnap, legacySnap] = await Promise.all([
            get(query(ref(db, 'newsPosts'), orderByChild('timestamp'), limitToLast(500))),
            get(query(ref(db, 'posts'), orderByChild('timestamp'), limitToLast(500)))
        ]);
        const updates = {};
        if (newsSnap.exists()) newsSnap.forEach(child => { const post = child.val(); if (post.timestamp && post.timestamp < cutoff) updates[`newsPosts/${child.key}`] = null; });
        // يُحذف من posts فقط المنشورات القديمة الموسومة بـ isNewsBot === true؛ منشورات الأعضاء لا تُمسّ أبداً
        if (legacySnap.exists()) legacySnap.forEach(child => { const post = child.val(); if (post.isNewsBot === true && post.timestamp && post.timestamp < cutoff) updates[`posts/${child.key}`] = null; });
        const ids = Object.keys(updates);
        if (ids.length) { await update(ref(db), updates); console.log(`[BotCleanup] حُذف ${ids.length} مقال قناة أقدم من 7 أيام`); }
    } catch(e) {
        console.error('[BotCleanup] خطأ:', e);
    }
};

// تشغيل التنظيف مرة واحدة بعد 10 ثوان من تسجيل دخول الأدمن (بجانب التنظيف التلقائي على الخادم كل 30 دقيقة)
window.scheduleBotCleanup = () => {
    setTimeout(window.cleanOldBotPosts, 10000);
    setInterval(window.cleanOldBotPosts, 30 * 60 * 1000);
};
