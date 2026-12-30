/*
 * community-pro.js — تطوير المجتمعات (مجتمعنا)
 * ------------------------------------------------------------------
 * 1) صندوق نشر مطابق لصندوق اليوميات (نفس الشكل: avatar + textarea + أزرار pills)
 *    مع اختيار نوع المنشور وصور متعددة وفيديو وشريط تقدم.
 * 2) بطاقات منشورات بنفس هيكل وأنماط الصفحة الرئيسية (.post) مع مزايا حصرية:
 *    - تثبيت المنشورات (للمشرف) + فلاتر حسب النوع (نقاش/سؤال/إعلان/درس/مثبّت)
 *    - «أفضل إجابة» على الأسئلة
 *    - شارة مالك المجتمع، عرض أحدث تعليقين مع «عرض الكل»، عارض وسائط داخلي
 * لا تغيير في مسارات البيانات: communityPosts/{commId}/{postId}
 *   الحقول: author, text, timestamp, postType, images[], videos[], image, video,
 *           pinned, pinnedAt, bestComment, likes{}, comments{}
 */
import { ref, set, update, push } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { db } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const dA = "avatar-male.jpg";
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
const getComm = (id) => window.allCommunities?.[id] || {};
const isMember = (c) => !!(c.members && c.members[window.currentUser]) || c.admin === window.currentUser;

const TYPES = {
  discussion:   { label: 'نقاش',         icon: 'fa-comments',        color: '#6366f1' },
  question:     { label: 'سؤال',         icon: 'fa-circle-question', color: '#0ea5e9' },
  announcement: { label: 'إعلان مهم',    icon: 'fa-bullhorn',        color: '#ef4444' },
  lesson:       { label: 'درس / نصيحة',  icon: 'fa-graduation-cap',  color: '#10b981' },
  poll:         { label: 'استطلاع',      icon: 'fa-chart-simple',    color: '#f59e0b' }
};
const LEGACY_PREFIX = { announcement: '📢 إعلان مهم\n', lesson: '🎓 درس ونصيحة\n' };
const LIMITS = { images: 10, videos: 3, imageMB: 15, videoMB: 50 };

const S = { images: [], videos: [], data: {}, filter: {}, open: new Set() };

/* ═════════════════════ الأنماط ═════════════════════ */
function styles() {
  if ($('cpStyle')) return;
  const s = document.createElement('style'); s.id = 'cpStyle';
  s.textContent = `
  #cpComposer{padding:20px}
  .cp-types{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px;direction:rtl}
  .cp-type{display:inline-flex;align-items:center;gap:6px;border:1.5px solid var(--border-color,#e2e8f0);background:transparent;color:#64748b;border-radius:999px;padding:6px 12px;font:700 12px 'Cairo',sans-serif;cursor:pointer;transition:.18s;white-space:nowrap}
  .cp-type:hover{border-color:var(--cp-c);color:var(--cp-c)}
  .cp-type.active{background:var(--cp-c);border-color:var(--cp-c);color:#fff}
  .cp-bar{border-top:1px solid #e2e8f0;padding-top:12px;margin-top:4px;display:flex;align-items:center;justify-content:space-between;gap:8px}
  .cp-pills{display:flex;gap:6px;align-items:center;min-width:0}
  .cp-pill{display:inline-flex;align-items:center;gap:5px;border-radius:999px;padding:7px 12px;cursor:pointer;font:700 13px 'Cairo',sans-serif;white-space:nowrap;flex-shrink:0}
  .cp-pill.img{color:#6366f1;background:#eef2ff;border:1.5px solid #c7d2fe}
  .cp-pill.vid{color:#ca8a04;background:#fefce8;border:1.5px solid #fde68a}
  .cp-publish{flex-shrink:0;background:linear-gradient(135deg,#6366f1,#2a5298);color:#fff;border:0;padding:10px 20px;border-radius:999px;font:800 14px 'Cairo',sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:7px;box-shadow:0 2px 10px rgba(99,102,241,.3)}
  .cp-publish:disabled{opacity:.7;cursor:wait}
  .cp-prev{display:none;margin-bottom:12px}
  .cp-prev-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(90px,1fr));gap:8px}
  .cp-thumb{position:relative;border-radius:10px;overflow:hidden;aspect-ratio:1;background:#0f172a}
  .cp-thumb img,.cp-thumb video{width:100%;height:100%;object-fit:cover;display:block}
  .cp-thumb button{position:absolute;top:4px;left:4px;width:24px;height:24px;border-radius:50%;border:0;background:rgba(15,23,42,.75);color:#fff;cursor:pointer;font-size:12px}
  .cp-thumb i.vi{position:absolute;inset:0;margin:auto;width:28px;height:28px;color:#fff;font-size:22px;text-align:center;line-height:28px;pointer-events:none}
  .cp-prog{display:none;margin-bottom:10px}
  .cp-prog-track{background:#e2e8f0;border-radius:999px;overflow:hidden;height:8px}
  .cp-prog-bar{background:linear-gradient(135deg,#6366f1,#0ea5e9);height:100%;width:0;transition:width .2s}
  .cp-prog-txt{font-size:12px;color:#64748b;margin-top:5px;text-align:center;font-weight:700}
  @media(max-width:560px){.cp-pill span.t{display:none}.cp-publish{padding:10px 16px}}

  .cp-filters{display:flex;gap:6px;overflow-x:auto;padding:2px 2px 12px;direction:rtl;scrollbar-width:none}
  .cp-filters::-webkit-scrollbar{display:none}
  .cp-chip{flex-shrink:0;display:inline-flex;align-items:center;gap:6px;border:1px solid var(--border-color,#e2e8f0);background:var(--card-bg,#fff);color:#475569;border-radius:999px;padding:6px 13px;font:700 12px 'Cairo',sans-serif;cursor:pointer;transition:.18s}
  .cp-chip b{font-size:11px;background:#f1f5f9;color:#64748b;border-radius:999px;padding:1px 7px}
  .cp-chip.active{background:#191721;border-color:#191721;color:#fff}
  .cp-chip.active b{background:rgba(255,255,255,.2);color:#fff}
  .cp-post{margin-bottom:16px;position:relative}
  .cp-post.typed{border-right:4px solid var(--cp-c)!important}
  .cp-pin{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:800;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:5px 10px;margin:-6px 0 12px;width:fit-content}
  .cp-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:800;white-space:nowrap}
  .cp-badge.owner{background:#fef3c7;color:#b45309}
  .cp-badge.type{background:color-mix(in srgb,var(--cp-c) 14%,transparent);color:var(--cp-c)}
  .cp-ctrl{display:flex;flex-direction:column;gap:8px;margin-top:10px;border-top:1px dashed #e2e8f0;padding-top:10px}
  .cp-comment{display:flex;gap:8px;align-items:flex-start}
  .cp-comment img{width:32px!important;height:32px!important;border-radius:50%;object-fit:cover;flex-shrink:0}
  .cp-bubble{background:#f1f5f9;border-radius:14px;padding:8px 12px;max-width:100%;min-width:0;flex:1}
  .cp-comment.best .cp-bubble{background:#ecfdf5;border:1px solid #6ee7b7}
  .cp-bubble strong{font-size:13px;color:var(--text-main)}
  .cp-bubble .t{font-size:14px;line-height:1.7;word-break:break-word}
  .cp-cmeta{display:flex;gap:12px;font-size:11px;color:#94a3b8;margin-top:3px;font-weight:700;align-items:center;flex-wrap:wrap}
  .cp-cmeta span[onclick]{cursor:pointer}
  .cp-cmeta span[onclick]:hover{color:var(--primary,#6366f1)}
  .cp-best-tag{color:#059669;font-weight:800;font-size:11px;display:inline-flex;align-items:center;gap:4px}
  .cp-empty{text-align:center;padding:38px 16px;color:#64748b}
  .cp-empty i{font-size:34px;margin-bottom:10px;color:#a5b4fc}
  .cp-skel{height:130px;border-radius:16px;margin-bottom:14px;background:linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 37%,#f1f5f9 63%);background-size:400% 100%;animation:cpsk 1.3s ease infinite}
  @keyframes cpsk{0%{background-position:100% 50%}100%{background-position:0 50%}}
  .cp-more{display:block;margin:6px auto 0;border:1.5px solid #c7d2fe;background:#eef2ff;color:#4f46e5;border-radius:999px;padding:9px 22px;font:800 13px 'Cairo',sans-serif;cursor:pointer}
  #cpLightbox{position:fixed;inset:0;background:rgba(2,6,23,.94);z-index:2147483500;display:flex;align-items:center;justify-content:center}
  #cpLightbox .stage{max-width:94vw;max-height:88vh;display:flex}
  #cpLightbox img,#cpLightbox video{max-width:94vw;max-height:88vh;border-radius:10px;object-fit:contain}
  #cpLightbox button{position:absolute;background:rgba(255,255,255,.14);color:#fff;border:0;width:44px;height:44px;border-radius:50%;font-size:18px;cursor:pointer}
  #cpLightbox .x{top:16px;left:16px}#cpLightbox .p{right:14px;top:50%}#cpLightbox .n{left:14px;top:50%}
  #cpLightbox .c{position:absolute;bottom:18px;color:#fff;font:700 13px 'Cairo',sans-serif}
  .cp-poll-box{display:none;margin:0 0 12px;direction:rtl}
  .cp-poll-box .opt{display:flex;gap:6px;margin-bottom:6px}
  .cp-poll-box input{flex:1;border:1.5px solid var(--border-color,#e2e8f0);border-radius:12px;padding:9px 12px;font:600 14px 'Cairo',sans-serif;background:transparent;color:var(--text-main);outline:0}
  .cp-poll-box input:focus{border-color:#f59e0b}
  .cp-poll-box button.rm{border:0;background:#fef2f2;color:#ef4444;border-radius:10px;width:36px;cursor:pointer}
  .cp-poll-add{border:1.5px dashed #fcd34d;background:#fffbeb;color:#b45309;border-radius:12px;padding:7px 14px;font:800 12px 'Cairo',sans-serif;cursor:pointer}
  .cp-sched{display:none;align-items:center;gap:8px;margin:0 0 12px;direction:rtl;font:700 13px 'Cairo',sans-serif;color:#4338ca;background:#eef2ff;border:1.5px solid #c7d2fe;border-radius:12px;padding:8px 12px;flex-wrap:wrap}
  .cp-sched input{border:1px solid #c7d2fe;border-radius:8px;padding:5px 8px;font:600 13px 'Cairo',sans-serif;background:#fff;color:#1e293b}
  .cp-pill.sch{color:#4338ca;background:#eef2ff;border:1.5px solid #c7d2fe}
  .cp-pill.sch.on{background:#4338ca;color:#fff;border-color:#4338ca}
  .cp-poll{margin:10px 0;display:flex;flex-direction:column;gap:7px}
  .cp-opt{position:relative;overflow:hidden;border:1.5px solid var(--border-color,#e2e8f0);border-radius:12px;padding:10px 14px;cursor:pointer;display:flex;justify-content:space-between;gap:10px;font:700 14px 'Cairo',sans-serif;background:var(--card-bg,#fff);color:var(--text-main);text-align:right;width:100%}
  .cp-opt i.bar{position:absolute;inset:0 auto 0 0;background:rgba(245,158,11,.16);width:0;transition:width .35s;pointer-events:none;right:0;left:auto}
  .cp-opt.mine{border-color:#f59e0b}
  .cp-opt.mine i.bar{background:rgba(245,158,11,.32)}
  .cp-opt span{position:relative}
  .cp-poll-meta{font-size:12px;color:#94a3b8;font-weight:700}
  .cp-top{background:var(--card-bg,#fff);border:1px solid var(--border-color,#e2e8f0);border-radius:16px;padding:12px 14px;margin-bottom:14px}
  .cp-top-h{display:flex;align-items:center;gap:8px;font-weight:800;font-size:13px;margin-bottom:10px;color:var(--text-main)}
  .cp-top-h i{color:#f59e0b}.cp-top-h small{color:#94a3b8;font-weight:700;margin-right:auto;font-size:11px}
  .cp-top-list{display:flex;gap:12px;overflow-x:auto;scrollbar-width:none;direction:rtl}
  .cp-top-list::-webkit-scrollbar{display:none}
  .cp-top-i{flex:0 0 auto;text-align:center;width:66px;text-decoration:none;color:inherit;position:relative}
  .cp-top-i img{width:46px!important;height:46px!important;border-radius:50%;object-fit:cover;border:2px solid #e2e8f0}
  .cp-top-i.r1 img{border-color:#f59e0b}.cp-top-i.r2 img{border-color:#94a3b8}.cp-top-i.r3 img{border-color:#b45309}
  .cp-top-i em{position:absolute;top:-4px;right:6px;font-style:normal;font-size:10px;font-weight:900;background:#191721;color:#fff;border-radius:999px;min-width:18px;height:18px;line-height:18px}
  .cp-top-i b{display:block;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:4px}
  .cp-top-i span{font-size:10px;color:#94a3b8;font-weight:700}
  body.dark-mode .cp-opt,body.dark-mode .cp-top{background:#161a26;border-color:#2a2d3e}
  body.dark-mode .cp-chip{background:#161a26;border-color:#2a2d3e;color:#cbd5e1}
  body.dark-mode .cp-chip b{background:#232738;color:#94a3b8}
  body.dark-mode .cp-bubble{background:#1c2030}
  body.dark-mode .cp-comment.best .cp-bubble{background:#0f2a22;border-color:#065f46}
  body.dark-mode .cp-bar,body.dark-mode .cp-ctrl{border-color:#2a2d3e}
  `;
  document.head.appendChild(s);
}

/* ═════════════════════ صندوق النشر ═════════════════════ */
const toast = (t, b = '') => window.showToast?.(t, b, '');
const alertMsg = (m, t = 'تنبيه') => window.dlgAlert?.(m, 'warning', t);

window.cpSetType = (t, btn) => {
  const h = $('communityPostType'); if (h) h.value = t;
  const pb = $('cpPollBox'); if (pb) { pb.style.display = t === 'poll' ? 'block' : 'none'; if (t === 'poll' && !pb.querySelector('.opt')) { window.cpPollAdd(); window.cpPollAdd(); } }
  document.querySelectorAll('#cpTypes .cp-type').forEach(b => b.classList.toggle('active', b.dataset.t === t));
  const ph = { discussion: 'شارك نقاشاً مع أعضاء المجتمع... @', question: 'اكتب سؤالك بوضوح ليجيبك الأعضاء...', announcement: 'اكتب إعلاناً مهماً لكل الأعضاء...', lesson: 'شارك درساً أو نصيحة مفيدة...', poll: 'اكتب سؤال الاستطلاع...' }[t];
  const ta = $('communityPostContent'); if (ta && ph) ta.placeholder = ph;
};

window.cpPollAdd = () => {
  const pb = $('cpPollList'); if (!pb) return;
  if (pb.querySelectorAll('.opt').length >= 6) return alertMsg('الحد الأقصى 6 خيارات.');
  const d = document.createElement('div'); d.className = 'opt';
  d.innerHTML = `<input type="text" maxlength="80" placeholder="الخيار ${pb.querySelectorAll('.opt').length + 1}"><button type="button" class="rm" onclick="window.cpPollRemove(this)"><i class="fas fa-times"></i></button>`;
  pb.appendChild(d);
};
window.cpPollRemove = (b) => { const pb = $('cpPollList'); if (pb.querySelectorAll('.opt').length <= 2) return; b.closest('.opt').remove(); };
window.cpToggleSched = () => {
  const row = $('cpSched'), on = row.style.display !== 'flex';
  row.style.display = on ? 'flex' : 'none'; $('cpSchedBtn')?.classList.toggle('on', on);
  if (on) { const d = new Date(Date.now() + 3600000); d.setMinutes(0, 0, 0); const z = (n) => String(n).padStart(2, '0'); $('cpSchedAt').value = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; }
  else $('cpSchedAt').value = '';
};

function renderPreview() {
  const box = $('cpPrev'), grid = $('cpPrevGrid'); if (!box || !grid) return;
  const items = [...S.images.map((f, i) => ({ f, i, k: 'images' })), ...S.videos.map((f, i) => ({ f, i, k: 'videos' }))];
  box.style.display = items.length ? 'block' : 'none';
  grid.innerHTML = items.map(({ f, i, k }) => {
    const u = URL.createObjectURL(f);
    return `<div class="cp-thumb">${k === 'images' ? `<img src="${u}">` : `<video src="${u}" muted playsinline preload="metadata"></video><i class="fas fa-play vi"></i>`}<button type="button" onclick="window.cpRemoveMedia('${k}',${i})"><i class="fas fa-times"></i></button></div>`;
  }).join('');
}
window.cpPickMedia = (e, kind) => {
  const files = Array.from(e.target.files || []); e.target.value = '';
  const k = kind === 'video' ? 'videos' : 'images';
  for (const f of files) {
    if (S[k].length >= LIMITS[k]) { alertMsg(`الحد الأقصى ${LIMITS[k]} ${k === 'images' ? 'صور' : 'فيديوهات'} للمنشور الواحد.`); break; }
    const mb = f.size / 1048576, max = k === 'images' ? LIMITS.imageMB : LIMITS.videoMB;
    if (mb > max) { alertMsg(`الملف «${f.name}» أكبر من ${max} ميجابايت.`, 'ملف كبير'); continue; }
    S[k].push(f);
  }
  renderPreview();
};
window.cpRemoveMedia = (k, i) => { S[k].splice(i, 1); renderPreview(); };
window.selectCommunityPostMedia = (e, type) => window.cpPickMedia(e, type);       // توافق مع community-experience.js
window.clearCommunityPostMedia = () => { S.images = []; S.videos = []; renderPreview(); };

function progress(done, total) {
  const w = $('cpProg'); if (!w) return;
  w.style.display = total ? 'block' : 'none';
  $('cpProgBar').style.width = total ? Math.round(done / total * 100) + '%' : '0%';
  $('cpProgTxt').textContent = total ? `جاري رفع الملفات ${done} من ${total}...` : '';
}

window.publishCommunityPost = async () => {
  const id = window.currentCommunityId, c = getComm(id), me = window.currentUser;
  if (!me) return window.showRegisterModal?.();
  if (!id) return;
  if (!isMember(c)) return window.openPaidJoinModal?.(id);
  const txt = ($('communityPostContent')?.value || '').trim(), type = $('communityPostType')?.value || 'discussion';
  let poll = null;
  if (type === 'poll') {
    const opts = Array.from(document.querySelectorAll('#cpPollList input')).map(i => i.value.trim()).filter(Boolean);
    if (!txt) return alertMsg('اكتب سؤال الاستطلاع أولاً.');
    if (opts.length < 2) return alertMsg('أضف خيارين على الأقل للاستطلاع.');
    poll = { options: [...new Set(opts)] };
  }
  let when = 0; const sv = $('cpSchedAt')?.value;
  if ($('cpSched')?.style.display === 'flex' && sv) {
    when = new Date(sv).getTime();
    if (!(when > Date.now() + 60000)) return alertMsg('اختر وقتاً في المستقبل (بعد دقيقة على الأقل).', 'وقت غير صالح');
  }
  if (!txt && !S.images.length && !S.videos.length) return;
  const btn = $('publishCommBtn'), old = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري النشر...';
  try {
    const total = S.images.length + S.videos.length; let done = 0; progress(0, total);
    const up = async (f, k) => { const u = await window.uploadToCloudinary(f, k); progress(++done, total); return u; };
    const imgs = await Promise.all(S.images.map(f => up(f, 'image')));
    const vids = await Promise.all(S.videos.map(f => up(f, 'video')));
    const data = { author: me, text: txt, timestamp: when || Date.now(), postType: type };
    const lp = window.RichComposer?.getPreview('community');
    if (lp) data.linkPreview = lp;
    if (poll) data.poll = poll;
    if (when) data.scheduled = true;
    if (imgs.length) { data.images = imgs; data.image = imgs[0]; }
    if (vids.length) { data.videos = vids; data.video = vids[0]; }
    const pr = push(ref(db, `communityPosts/${id}`));
    await set(pr, data);
    if (!when) Object.keys(c.members || {}).filter(u => u !== me).slice(0, 200).forEach(u =>
      push(ref(db, `notifications/${u}`), { type: 'community_post', from: me, communityId: id, communityName: c.name || '', postId: pr.key, timestamp: Date.now(), read: false }).catch(() => {}));
    $('communityPostContent').value = ''; window.cpSetType('discussion'); window.clearCommunityPostMedia(); window.RichComposer?.clearPreview('community'); progress(0, 0);
    if (poll) { const l = $('cpPollList'); if (l) l.innerHTML = ''; }
    if (when) { window.cpToggleSched(); toast('تمت جدولة المنشور', 'سيظهر للأعضاء في الموعد المحدد'); }
    else toast('تم نشر المنشور', 'ظهر لأعضاء المجتمع');
  } catch (e) {
    console.error('[CommunityPro] publish', e); progress(0, 0);
    window.dlgAlert?.('تعذر نشر المنشور أو رفع المرفقات. حاول مرة أخرى.', 'danger', 'خطأ');
  } finally { btn.disabled = false; btn.innerHTML = old; }
};

/* ═════════════════════ عرض المنشورات ═════════════════════ */
const cleanText = (p) => {
  let t = p.text || ''; const pre = LEGACY_PREFIX[p.postType];
  return pre && t.startsWith(pre) ? t.slice(pre.length) : t;
};
const ago = (ts) => window.timeAgo?.(ts) || new Date(ts).toLocaleString('ar-EG');

function commentHTML(cm, p, commId, isAdmin) {
  const me = window.currentUser, pic = window.allUsersData?.[cm.author]?.profilePic || dA, name = window.getDisplayName?.(cm.author) || cm.author;
  const isBest = p.bestComment === cm.id;
  const canBest = p.postType === 'question' && me && (isAdmin || p.author === me);
  const canDel = me && (isAdmin || cm.author === me);
  return `<div class="cp-comment ${isBest ? 'best' : ''}"><a href="#/@${esc(cm.author)}"><img src="${esc(pic)}" onerror="this.src='${dA}'"></a><div style="flex:1;min-width:0"><div class="cp-bubble"><strong class="post-author" data-hc="${esc(cm.author)}">${esc(name)}</strong>${isBest ? ' <span class="cp-best-tag"><i class="fas fa-circle-check"></i> أفضل إجابة</span>' : ''}<div class="t">${window.formatMentions ? window.formatMentions(cm.text) : esc(cm.text)}</div>${window.cmtImgHTML ? window.cmtImgHTML(cm.image) : ''}</div><div class="cp-cmeta"><span>${ago(cm.timestamp)}</span>${canBest ? `<span onclick="window.cpMarkBest('${commId}','${p.id}','${cm.id}')">${isBest ? 'إلغاء أفضل إجابة' : 'اختيار كأفضل إجابة'}</span>` : ''}${canDel ? `<span onclick="window.cpDeleteComment('${commId}','${p.id}','${cm.id}')" style="color:#ef4444">حذف</span>` : ''}</div></div></div>`;
}

function pollHTML(p, commId) {
  if (!p.poll || !Array.isArray(p.poll.options)) return '';
  const me = window.currentUser, votes = p.votes || {}, total = Object.keys(votes).length, mine = me ? votes[me] : undefined;
  const cnt = p.poll.options.map((_, i) => Object.values(votes).filter(v => v === i).length);
  return `<div class="cp-poll">${p.poll.options.map((o, i) => {
    const pct = total ? Math.round(cnt[i] / total * 100) : 0;
    return `<button type="button" class="cp-opt ${mine === i ? 'mine' : ''}" onclick="event.stopPropagation();window.cpVote('${commId}','${p.id}',${i})"><i class="bar" style="width:${pct}%"></i><span>${mine === i ? '<i class="fas fa-circle-check" style="color:#f59e0b"></i> ' : ''}${esc(o)}</span><span>${total ? pct + '%' : ''}</span></button>`;
  }).join('')}<div class="cp-poll-meta">${total ? total + ' صوت' : 'كن أول من يصوّت'}${mine !== undefined ? ' · اضغط على اختيارك مرة أخرى لسحب صوتك' : ''}</div></div>`;
}
window.cpVote = async (commId, postId, idx) => {
  const me = window.currentUser; if (!me) return window.showRegisterModal?.();
  if (!isMember(getComm(commId))) return alertMsg('انضم للمجتمع أولاً لتصوّت.');
  const cur = S.data[commId]?.posts.find(p => p.id === postId)?.votes?.[me];
  try { await update(ref(db, `communityPosts/${commId}/${postId}/votes`), { [me]: cur === idx ? null : idx }); }
  catch (e) { console.error(e); alertMsg('تعذر تسجيل صوتك.'); }
};

function cardHTML(p, commId, c, isAdmin) {
  const me = window.currentUser, t = TYPES[p.postType] || null, typed = t && p.postType !== 'discussion';
  const pic = window.allUsersData?.[p.author]?.profilePic || dA, name = window.getDisplayName?.(p.author) || p.author;
  const owner = c.admin === p.author, platformAdmin = window.isPlatformAdmin?.(p.author);
  const likes = p.likes ? Object.keys(p.likes).length : 0, liked = !!(me && p.likes && p.likes[me]);
  const txt = cleanText(p), long = txt.length > 200 || txt.split('\n').length > 3;
  const canDel = isAdmin || p.author === me;
  const menu = `<div onclick="event.stopPropagation();window.closeAllPostOptMenus?.();window.cpCopyLink('${commId}')"><i class="fas fa-link"></i> نسخ رابط المجتمع</div>`
    + (isAdmin ? `<div onclick="event.stopPropagation();window.closeAllPostOptMenus?.();window.cpTogglePin('${commId}','${p.id}',${p.pinned ? 'false' : 'true'})"><i class="fas fa-thumbtack"></i> ${p.pinned ? 'إلغاء التثبيت' : 'تثبيت المنشور'}</div>` : '')
    + (canDel ? `<div onclick="event.stopPropagation();window.closeAllPostOptMenus?.();window.deleteCommPost('${commId}','${p.id}')"><i class="fas fa-trash"></i> حذف المنشور</div>` : '');
  const all = p.comments ? Object.entries(p.comments).map(([id, v]) => ({ id, ...v })).sort((a, b) => a.timestamp - b.timestamp) : [];
  if (p.bestComment) all.sort((a, b) => (b.id === p.bestComment) - (a.id === p.bestComment));
  const expanded = S.open.has(p.id), shown = expanded ? all : all.slice(p.bestComment ? 0 : -2, p.bestComment ? 2 : undefined);
  const hidden = all.length - shown.length;
  const media = (window.renderMediaGallery?.(p) || '').replace(/window\.openMediaViewerFor\('([^']*)'/g, `window.cpOpenMedia('${commId}','$1'`);
  const myPic = window.allUsersData?.[me]?.profilePic || dA;
  return `<div class="post cp-post ${typed ? 'typed' : ''}" data-post-id="${p.id}" style="--cp-c:${t ? t.color : '#6366f1'}">
    ${p.timestamp > Date.now() ? `<div class="cp-pin" style="color:#4338ca;background:#eef2ff;border-color:#c7d2fe"><i class="fas fa-clock"></i> مجدول للنشر ${new Date(p.timestamp).toLocaleString('ar-EG')} — لا يراه الأعضاء قبل ذلك</div>` : ''}
    ${p.pinned ? '<div class="cp-pin"><i class="fas fa-thumbtack"></i> منشور مثبّت من مشرف المجتمع</div>' : ''}
    <div class="post-header"><div style="display:flex;gap:10px;align-items:center"><a href="#/@${esc(p.author)}"><img src="${esc(pic)}" class="avatar-small" onerror="this.src='${dA}'"></a>
      <div style="display:flex;flex-direction:column;line-height:1.2"><div style="display:flex;align-items:center;flex-wrap:wrap;gap:5px"><a href="#/@${esc(p.author)}" class="post-author" data-hc="${esc(p.author)}" style="color:inherit;text-decoration:none">${esc(name)}</a><span style="font-size:12px;color:var(--text-muted);font-weight:normal">@${esc(p.author)}</span>${owner ? '<span class="cp-badge owner"><i class="fas fa-crown"></i> مالك المجتمع</span>' : ''}${platformAdmin ? '<span style="background:#7c3aed;color:#fff;padding:2px 6px;border-radius:6px;font-size:10px;font-weight:bold">إدارة</span>' : ''}${typed ? `<span class="cp-badge type"><i class="fas ${t.icon}"></i> ${t.label}</span>` : ''}</div><span class="post-time" title="${new Date(p.timestamp).toLocaleString('ar-EG')}" style="margin-top:3px">${ago(p.timestamp)}</span></div></div>
      <div class="post-options-wrap"><button class="post-options-btn" onclick="event.stopPropagation();window.togglePostOptionsMenu('cp_${p.id}')"><i class="fas fa-ellipsis-h"></i></button><div class="post-options-menu" id="postOptMenu_cp_${p.id}">${menu}</div></div></div>
    ${txt ? `<div class="post-content ${long ? 'collapsed' : ''}" id="cptxt_${p.id}">${window.formatMentions ? window.formatMentions(txt) : esc(txt)}</div>${long ? `<div class="show-more-btn" onclick="document.getElementById('cptxt_${p.id}').classList.remove('collapsed');this.style.display='none'">عرض المزيد</div>` : ''}` : ''}
    ${pollHTML(p, commId)}
    ${window.renderLinkPreviewHTML ? window.renderLinkPreviewHTML(p) : ''}
    ${media}
    <div class="post-actions-bar pro-actions-bar"><button class="pro-react-pill pro-like-pill${liked ? ' is-liked' : ''}" onclick="window.toggleCommPostLike('${commId}','${p.id}')"><svg width="16" height="16" viewBox="0 0 24 24" fill="${liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg><span class="lc-count">${likes > 0 ? likes : 'تقدير'}</span></button>
      <button class="pro-react-pill" onclick="var i=document.getElementById('commComment_${p.id}');if(i){i.scrollIntoView({block:'center',behavior:'smooth'});i.focus()}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.8-.9L3 20.5l1.4-5.1A8.5 8.5 0 1 1 21 11.5z"/></svg><span>${p.postType === 'question' ? 'أجب' : 'نقاش'}${all.length ? ' · ' + all.length : ''}</span></button>
      <button class="pro-react-pill pro-copy-pill" title="نسخ رابط المجتمع" onclick="window.cpCopyLink('${commId}')"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2"/></svg></button></div>
    <div class="comments-section"><div class="cp-ctrl" style="border:0;margin:0;padding:0">${shown.map(cm => commentHTML(cm, p, commId, isAdmin)).join('')}${hidden > 0 ? `<div class="show-more-btn" onclick="window.cpShowAll('${commId}','${p.id}')">عرض كل التعليقات (${all.length})</div>` : ''}</div>
      ${me ? `<div class="comment-input-area" data-cmt-area="1"><div class="cmt-prev"></div><img src="${esc(myPic)}" class="avatar-small" style="width:32px;height:32px" onerror="this.src='${dA}'"><input type="text" oninput="window.handleMentionInput?.(this)" id="commComment_${p.id}" class="comment-input" placeholder="${p.postType === 'question' ? 'اكتب إجابتك...' : 'اكتب تعليقاً...'}" onkeypress="if(event.key==='Enter')window.addCommPostComment('${commId}','${p.id}')">${window.cmtAttachHTML ? window.cmtAttachHTML() : ''}<button class="btn-primary" style="padding:8px 15px;border-radius:20px" onclick="window.addCommPostComment('${commId}','${p.id}')"><i class="fas fa-paper-plane"></i></button></div>` : ''}</div></div>`;
}

function topHTML(posts) {
  const st = {}; const add = (u, k, n = 1) => { if (!u) return; (st[u] = st[u] || { p: 0, c: 0, l: 0 })[k] += n; };
  posts.filter(p => p.timestamp <= Date.now()).forEach(p => {
    add(p.author, 'p'); add(p.author, 'l', p.likes ? Object.keys(p.likes).length : 0);
    Object.values(p.comments || {}).forEach(cm => add(cm.author, 'c'));
  });
  const top = Object.entries(st).map(([u, v]) => ({ u, score: v.p * 5 + v.c * 2 + v.l })).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 6);
  if (top.length < 2) return '';
  return `<div class="cp-top"><div class="cp-top-h"><i class="fas fa-trophy"></i> أنشط الأعضاء <small>حسب المنشورات والتعليقات والإعجابات</small></div><div class="cp-top-list">${top.map((x, i) => `<a class="cp-top-i r${i + 1}" href="#/@${esc(x.u)}" data-hc="${esc(x.u)}"><em>${i + 1}</em><img src="${esc(window.allUsersData?.[x.u]?.profilePic || dA)}" onerror="this.src='${dA}'"><b>${esc(window.getDisplayName?.(x.u) || x.u)}</b><span>${x.score} نقطة</span></a>`).join('')}</div></div>`;
}

function paint(commId) {
  const area = $('communityFeedArea'), d = S.data[commId]; if (!area || !d) return;
  const c = getComm(commId), isAdmin = c.admin === window.currentUser, f = S.filter[commId] || 'all';
  const posts = d.posts;
  const count = { all: posts.length, pinned: posts.filter(p => p.pinned).length };
  Object.keys(TYPES).forEach(k => count[k] = posts.filter(p => (p.postType || 'discussion') === k).length);
  const chips = [['all', 'fa-layer-group', 'الكل'], ['pinned', 'fa-thumbtack', 'المثبّت'], ['question', 'fa-circle-question', 'أسئلة'], ['poll', 'fa-chart-simple', 'استطلاعات'], ['announcement', 'fa-bullhorn', 'إعلانات'], ['lesson', 'fa-graduation-cap', 'دروس'], ['discussion', 'fa-comments', 'نقاشات']]
    .filter(([k]) => k === 'all' || count[k] > 0)
    .map(([k, ic, lb]) => `<button class="cp-chip ${f === k ? 'active' : ''}" onclick="window.cpFilter('${commId}','${k}')"><i class="fas ${ic}"></i> ${lb} <b>${count[k]}</b></button>`).join('');
  const list = posts.filter(p => f === 'all' ? true : f === 'pinned' ? p.pinned : (p.postType || 'discussion') === f);
  const more = d.raw >= d.limit ? `<button class="cp-more" onclick="window.cpLoadMore('${commId}')">تحميل منشورات أقدم</button>` : '';
  area.innerHTML = topHTML(posts) + (posts.length ? `<div class="cp-filters">${chips}</div>` : '')
    + (list.length ? list.map(p => cardHTML(p, commId, c, isAdmin)).join('') + more
      : `<div class="cp-empty"><i class="fas fa-seedling"></i><div style="font-weight:800;color:var(--text-main);margin-bottom:4px">${posts.length ? 'لا توجد منشورات في هذا القسم' : 'ابدأ أول نقاش في المجتمع'}</div><div style="font-size:13px">${posts.length ? 'جرّب قسماً آخر من الأعلى.' : 'اكتب منشوراً أو سؤالاً أو شارك درساً من الصندوق بالأعلى.'}</div></div>`);
}

/* تستدعيها communities.js داخل مستمع Firebase */
window.renderCommunityPostsPro = (commId, snap) => {
  styles();
  const all = []; if (snap && snap.exists()) snap.forEach(x => { all.push({ ...x.val(), id: x.key }); });
  buildFeed(commId, all);
};
function buildFeed(commId, all) {
  const cm0 = getComm(commId), me0 = window.currentUser, now = Date.now();
  const raw = all.filter(p => !(p.timestamp > now) || cm0.admin === me0 || p.author === me0);
  const next = all.map(p => p.timestamp).filter(t => t > now).sort((a, b) => a - b)[0] || 0;
  const posts = raw.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.pinned ? (b.pinnedAt || 0) - (a.pinnedAt || 0) : 0) || b.timestamp - a.timestamp);
  S.data[commId] = { posts, all, next, raw: all.length, limit: window._cpLimit?.[commId] || 30 };
  if (window._cmTab && window._cmTab !== 'posts') return;   // المستخدم يعرض تبويب الأعضاء/الطلبات: نحدّث البيانات فقط
  const c = getComm(commId), me = window.currentUser, box = $('cpComposer');
  if (box) {
    box.style.display = isMember(c) ? '' : 'none';
    const av = $('cpComposerAvatar'); if (av) av.src = window.allUsersData?.[me]?.profilePic || dA;
  }
  paint(commId);
}
setInterval(() => { const id = window.currentCommunityId, d = id && S.data[id]; if (d && d.next && Date.now() >= d.next && $('communityFeedArea')) buildFeed(id, d.all); }, 20000);
window.cpSkeleton = () => { styles(); return '<div class="cp-skel"></div><div class="cp-skel"></div>'; };
window.cpFilter = (commId, k) => { S.filter[commId] = k; paint(commId); };
window.cpLoadMore = (commId) => { window._cpLimit = window._cpLimit || {}; window._cpLimit[commId] = (window._cpLimit[commId] || 30) + 30; window.renderCommunityFeed?.(commId); };
window.cpShowAll = (commId, postId) => { S.open.add(postId); paint(commId); };

/* تعليق في المجتمع: نص و/أو صورة (تُرفع عبر مركز الرفع) + إشعارات صاحب المنشور والمذكورين */
window.addCommPostComment = async (commId, postId) => {
  const inp = $(`commComment_${postId}`); if (!inp || !window.currentUser) return;
  const area = inp.closest('[data-cmt-area]'), file = area && area._cmtFile, txt = inp.value.trim();
  if (!txt && !file) return;
  const btn = area && area.querySelector('button.btn-primary'), restore = () => { if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-paper-plane"></i>'; } };
  let image = null;
  if (file) {
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>'; }
    try { image = await window.cmtUpload(file); } catch (e) { console.error(e); restore(); return window.dlgAlert?.('تعذر رفع الصورة. حاول مرة أخرى.', 'danger', 'خطأ'); }
    window.cmtClear(area); restore();
  }
  inp.value = '';
  const data = { author: window.currentUser, text: txt, timestamp: Date.now() }; if (image) data.image = image;
  try { await push(ref(db, `communityPosts/${commId}/${postId}/comments`), data); }
  catch (e) { console.error(e); inp.value = txt; return window.dlgAlert?.('تعذر نشر التعليق.', 'danger', 'خطأ'); }
  const c = getComm(commId), post = S.data[commId]?.posts.find(x => x.id === postId) || {};
  const notify = (uid, extra) => { if (uid && uid !== window.currentUser) push(ref(db, `notifications/${uid}`), { ...extra, from: window.currentUser, communityId: commId, communityName: c.name || '', postId, timestamp: Date.now(), read: false }).catch(() => { }); };
  notify(post.author, { type: 'community_comment' });
  Object.keys(window.allUsersData || {}).forEach(uid => {
    if (uid !== window.currentUser && txt && new RegExp(`(^|\\s)@${uid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'i').test(txt)) notify(uid, { type: 'mention' });
  });
};

/* ═════════════════════ إجراءات المشرف والأعضاء ═════════════════════ */
window.cpTogglePin = async (commId, postId, pin) => {
  try { await update(ref(db, `communityPosts/${commId}/${postId}`), { pinned: pin ? true : null, pinnedAt: pin ? Date.now() : null }); toast(pin ? 'تم تثبيت المنشور' : 'أُلغي التثبيت'); }
  catch (e) { console.error(e); alertMsg('تعذر تنفيذ العملية.'); }
};
window.cpMarkBest = async (commId, postId, cid) => {
  const cur = S.data[commId]?.posts.find(p => p.id === postId)?.bestComment;
  try { await update(ref(db, `communityPosts/${commId}/${postId}`), { bestComment: cur === cid ? null : cid }); } catch (e) { console.error(e); alertMsg('تعذر تنفيذ العملية.'); }
};
window.cpDeleteComment = async (commId, postId, cid) => {
  const ok = await window.dlgDanger?.('هل تريد حذف هذا التعليق؟'); if (ok === false) return;
  try { const u = { [`communityPosts/${commId}/${postId}/comments/${cid}`]: null }; if (S.data[commId]?.posts.find(p => p.id === postId)?.bestComment === cid) u[`communityPosts/${commId}/${postId}/bestComment`] = null; await update(ref(db), u); }
  catch (e) { console.error(e); alertMsg('تعذر حذف التعليق.'); }
};
window.cpCopyLink = (commId) => {
  const url = `${location.origin}${location.pathname}#/community/${commId}`;
  (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => toast('تم نسخ الرابط', 'رابط المجتمع جاهز للمشاركة'))
    .catch(() => window.dlgAlert?.(url, 'info', 'رابط المجتمع'));
};

/* ═════════════════════ عارض الوسائط ═════════════════════ */
window.cpOpenMedia = (commId, postId, idx) => {
  const p = S.data[commId]?.posts.find(x => x.id === postId); if (!p) return;
  const imgs = (p.images && p.images.length) ? p.images : (p.image ? [p.image] : []), vids = (p.videos && p.videos.length) ? p.videos : (p.video ? [p.video] : []);
  const items = [...imgs.map(u => ({ t: 'i', u })), ...vids.map(u => ({ t: 'v', u }))]; if (!items.length) return;
  let i = Math.min(Math.max(0, idx || 0), items.length - 1);
  $('cpLightbox')?.remove(); document.body.style.overflow = 'hidden';
  const box = document.createElement('div'); box.id = 'cpLightbox';
  const close = () => { box.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', key); };
  const show = () => {
    const it = items[i];
    box.innerHTML = `<div class="stage">${it.t === 'i' ? `<img src="${esc(it.u)}">` : `<video src="${esc(it.u)}" controls autoplay playsinline></video>`}</div><button class="x" title="إغلاق"><i class="fas fa-times"></i></button><button class="dl" title="تحميل" style="top:16px;right:16px;width:auto;padding:0 14px;border-radius:999px;font-size:13px;font-weight:700;font-family:Cairo,sans-serif;display:inline-flex;align-items:center;gap:6px;"><i class="fas fa-download"></i> تحميل</button>${items.length > 1 ? '<button class="p"><i class="fas fa-chevron-right"></i></button><button class="n"><i class="fas fa-chevron-left"></i></button>' : ''}<div class="c">${i + 1} / ${items.length}</div>`;
    box.querySelector('.x').onclick = close;
    const dl = box.querySelector('.dl');
    if (dl) dl.onclick = (e) => { e.stopPropagation(); window.downloadMediaFile?.(it.u, `mogtam3-community-${Date.now()}`); };
    const pr = box.querySelector('.p'), nx = box.querySelector('.n');
    if (pr) pr.onclick = (e) => { e.stopPropagation(); i = (i - 1 + items.length) % items.length; show(); };
    if (nx) nx.onclick = (e) => { e.stopPropagation(); i = (i + 1) % items.length; show(); };
  };
  const key = (e) => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') { i = (i - 1 + items.length) % items.length; show(); } else if (e.key === 'ArrowLeft') { i = (i + 1) % items.length; show(); } };
  box.addEventListener('click', (e) => { if (e.target === box || e.target.classList.contains('stage')) close(); });
  document.addEventListener('keydown', key); document.body.appendChild(box); show();
};

styles();
