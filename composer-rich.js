/**
 * composer-rich.js — تحسين صندوق النشر بأسلوب فيسبوك لليوميات والمجتمعات
 * ----------------------------------------------------------------------
 * 1) سحب وإفلات الصور والفيديو (Drag & Drop) + لصق الصور مباشرة (Ctrl+V)
 * 2) معاينة فورية للروابط أثناء الكتابة أو اللصق (صورة + عنوان + وصف + نطاق)
 * 3) تضمين فيديوهات يوتيوب (العادية و Shorts و Live) و Vimeo بالكامل في المعاينة والمنشور
 */

(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');

  /* ───────────── 1. استخراج الروابط وتمييز يوتيوب / Vimeo / فيديو / مواقع ويب ───────────── */
  const URL_RE = /(?:^|[\s\n])((?:https?:\/\/|www\.)[^\s<>"'`)\]]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|eg|io|app|me|tv|co|edu|gov|site|online|store|ai|dev|info|news|sa|ae|ly|ma|dz|tn|jo|kw|qa|bh|om)(?:\/[^\s<>"'`)\]]*)?)/i;

  function extractFirstUrl(text) {
    const m = String(text || '').match(URL_RE);
    if (!m || !m[1]) return '';
    const raw = m[1].replace(/[.,،؛!?]+$/, '');
    return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  }

  function parseYouTube(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, '').replace(/^m\./, '').toLowerCase();
      let id = '', isShort = false;
      if (host === 'youtu.be') {
        id = u.pathname.split('/').filter(Boolean)[0] || '';
      } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
        else if (u.pathname.startsWith('/shorts/')) { id = u.pathname.split('/')[2] || ''; isShort = true; }
        else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2] || '';
        else if (u.pathname.startsWith('/live/')) id = u.pathname.split('/')[2] || '';
      }
      if (/^[a-zA-Z0-9_-]{11}$/.test(id)) return { id, isShort };
    } catch (_) {}
    return null;
  }

  function parseVimeo(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();
      if (host === 'vimeo.com' || host === 'player.vimeo.com') {
        const m = u.pathname.match(/\/(?:video\/)?(\d{6,12})/);
        if (m) return m[1];
      }
    } catch (_) {}
    return null;
  }

  function isDirectVideo(url) {
    return /^https?:\/\/.+\.(mp4|webm|ogg)(\?.*)?$/i.test(url);
  }

  function domainOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
  }

  const metaCache = new Map();

  async function resolveLinkPreview(url) {
    const clean = safeUrl(url);
    if (!clean) return null;
    if (metaCache.has(clean)) return metaCache.get(clean);

    const yt = parseYouTube(clean);
    if (yt) {
      const res = {
        type: 'youtube',
        videoId: yt.id,
        isShort: yt.isShort,
        url: clean,
        domain: 'youtube.com',
        thumbnail: `https://i.ytimg.com/vi/${yt.id}/hqdefault.jpg`
      };
      metaCache.set(clean, res);
      return res;
    }

    const vm = parseVimeo(clean);
    if (vm) {
      const res = { type: 'vimeo', videoId: vm, url: clean, domain: 'vimeo.com' };
      metaCache.set(clean, res);
      return res;
    }

    if (isDirectVideo(clean)) {
      const res = { type: 'video', url: clean, domain: domainOf(clean) };
      metaCache.set(clean, res);
      return res;
    }

    const fallback = {
      type: 'link',
      url: clean,
      domain: domainOf(clean),
      title: domainOf(clean),
      description: clean,
      image: ''
    };
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 5500);
      const r = await fetch(`https://api.microlink.io/?url=${encodeURIComponent(clean)}`, { signal: ctl.signal });
      clearTimeout(timer);
      if (r.ok) {
        const j = await r.json();
        const d = j?.data || {};
        const res = {
          type: 'link',
          url: clean,
          domain: domainOf(clean),
          siteName: String(d.publisher || domainOf(clean)).slice(0, 80),
          title: String(d.title || domainOf(clean)).slice(0, 160),
          description: String(d.description || '').slice(0, 260),
          image: safeUrl(d.image?.url || d.logo?.url || '')
        };
        metaCache.set(clean, res);
        return res;
      }
    } catch (_) {}
    metaCache.set(clean, fallback);
    return fallback;
  }

  /* ───────────── 2. التنسيق الموحّد (CSS) ───────────── */
  (function injectStyles() {
    if (document.getElementById('richComposerStyles')) return;
    const st = document.createElement('style');
    st.id = 'richComposerStyles';
    st.textContent = `
      .rc-drop-active{position:relative !important;outline:2.5px dashed #6366f1 !important;outline-offset:3px;background:rgba(99,102,241,0.06) !important;transition:.15s}
      .rc-drop-overlay{position:absolute;inset:0;z-index:25;background:rgba(99,102,241,0.12);backdrop-filter:blur(2px);border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;pointer-events:none;color:#4338ca;font-weight:900;font-size:15px}
      .rc-drop-overlay i{font-size:28px}
      .rc-preview-slot{margin:6px 0 12px}
      .rc-loading{display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:12px;background:var(--bg-secondary,#f8fafc);border:1px solid var(--border,#e2e8f0);font-size:13px;color:var(--text-muted,#64748b);font-weight:700}
      .rc-card-wrap{position:relative;border-radius:14px;overflow:hidden;border:1px solid var(--border,#e2e8f0);background:var(--bg-secondary,#f8fafc);margin:8px 0}
      .rc-dismiss{position:absolute;top:8px;left:8px;z-index:5;width:28px;height:28px;border-radius:50%;border:0;background:rgba(15,23,42,.72);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:13px}
      .rc-dismiss:hover{background:#ef4444}
      .rc-video-wrap{position:relative;width:100%;padding-top:56.25%;background:#000;border-radius:12px;overflow:hidden}
      .rc-video-wrap.short{max-width:340px;margin:0 auto;padding-top:min(177.77%,540px)}
      .rc-video-wrap iframe,.rc-video-wrap video{position:absolute;inset:0;width:100%;height:100%;border:0}
      .rc-yt-facade{position:absolute;inset:0;width:100%;height:100%;cursor:pointer;display:flex;align-items:center;justify-content:center;background:#0f172a;overflow:hidden}
      .rc-yt-facade img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform .25s ease,opacity .2s}
      .rc-yt-facade:hover img{transform:scale(1.03);opacity:.9}
      .rc-yt-play{position:relative;z-index:2;width:64px;height:46px;border-radius:12px;background:rgba(239,68,68,.92);color:#fff;display:flex;align-items:center;justify-content:center;font-size:22px;box-shadow:0 8px 24px rgba(0,0,0,.45);transition:transform .15s,background .15s}
      .rc-yt-facade:hover .rc-yt-play{transform:scale(1.08);background:#dc2626}
      .rc-yt-badge{position:absolute;bottom:10px;right:10px;z-index:2;background:rgba(15,23,42,.78);color:#fff;font-size:11.5px;font-weight:800;padding:4px 10px;border-radius:999px;display:flex;align-items:center;gap:5px}
      .rc-link-card{display:block;text-decoration:none;color:inherit;transition:background .15s}
      .rc-link-card:hover{background:rgba(99,102,241,0.04)}
      .rc-link-img{width:100%;max-height:260px;object-fit:cover;display:block;background:#e2e8f0}
      .rc-link-body{padding:11px 14px;text-align:right}
      .rc-link-domain{font-size:11.5px;color:var(--text-muted,#64748b);font-weight:700;text-transform:uppercase;letter-spacing:.3px;margin-bottom:3px;display:flex;align-items:center;gap:5px}
      .rc-link-title{font-size:14.5px;font-weight:800;color:var(--text-main,#0f172a);line-height:1.4;margin-bottom:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .rc-link-desc{font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    `;
    document.head.appendChild(st);
  })();

  /* ───────────── 3. إيقاف أي فيديو/يوتيوب شغال لمنع تداخل الأصوات ───────────── */
  function stopAllMedia(exceptEl) {
    document.querySelectorAll('.rc-video-wrap[data-playing="1"]').forEach((wrap) => {
      if (wrap === exceptEl) return;
      const facadeHtml = wrap.dataset.facade;
      if (facadeHtml) {
        wrap.innerHTML = facadeHtml;
        delete wrap.dataset.playing;
      } else {
        const ifr = wrap.querySelector('iframe');
        if (ifr) ifr.src = ifr.src;
      }
    });
    document.querySelectorAll('video').forEach((v) => {
      if (exceptEl && exceptEl.contains(v)) return;
      try { if (!v.paused) v.pause(); } catch (_) {}
    });
  }

  function playEmbed(facadeEl) {
    const wrap = facadeEl?.closest('.rc-video-wrap');
    if (!wrap) return;
    const embedUrl = wrap.dataset.embed;
    if (!embedUrl) return;
    stopAllMedia(wrap);
    if (!wrap.dataset.facade) wrap.dataset.facade = wrap.innerHTML;
    wrap.dataset.playing = '1';
    const sep = embedUrl.includes('?') ? '&' : '?';
    wrap.innerHTML = `<iframe src="${embedUrl}${sep}autoplay=1" title="Video player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`;
  }

  /* ───────────── 4. بناء HTML المعاينة / المنشور المنشور ───────────── */
  function renderPreviewCardHTML(lp, dismissScope = '') {
    if (!lp || typeof lp !== 'object') return '';
    const dismissBtn = dismissScope
      ? `<button type="button" class="rc-dismiss" title="إزالة المعاينة" onclick="event.stopPropagation();window.RichComposer.dismissPreview('${dismissScope}')"><i class="fas fa-times"></i></button>`
      : '';

    if (lp.type === 'youtube' && /^[a-zA-Z0-9_-]{11}$/.test(lp.videoId || '')) {
      const embedUrl = `https://www.youtube.com/embed/${lp.videoId}?rel=0&modestbranding=1`;
      const thumb = `https://i.ytimg.com/vi/${lp.videoId}/hqdefault.jpg`;
      return `<div class="rc-card-wrap" onclick="event.stopPropagation()">${dismissBtn}
        <div class="rc-video-wrap${lp.isShort ? ' short' : ''}" data-embed="${embedUrl}">
          <div class="rc-yt-facade" onclick="event.stopPropagation();window.RichComposer.playEmbed(this)">
            <img src="${thumb}" alt="YouTube" loading="lazy" />
            <div class="rc-yt-play"><i class="fas fa-play"></i></div>
            <div class="rc-yt-badge"><i class="fab fa-youtube" style="color:#ef4444;"></i> ${lp.isShort ? 'YouTube Shorts' : 'اضغط للتشغيل'}</div>
          </div>
        </div>
      </div>`;
    }

    if (lp.type === 'vimeo' && /^\d{6,12}$/.test(lp.videoId || '')) {
      const embedUrl = `https://player.vimeo.com/video/${lp.videoId}`;
      return `<div class="rc-card-wrap" onclick="event.stopPropagation()">${dismissBtn}
        <div class="rc-video-wrap" data-embed="${embedUrl}">
          <div class="rc-yt-facade" onclick="event.stopPropagation();window.RichComposer.playEmbed(this)">
            <div class="rc-yt-play" style="background:#0ea5e9;"><i class="fas fa-play"></i></div>
            <div class="rc-yt-badge"><i class="fab fa-vimeo-v"></i> اضغط لتشغيل الفيديو</div>
          </div>
        </div>
      </div>`;
    }

    if (lp.type === 'video' && safeUrl(lp.url)) {
      return `<div class="rc-card-wrap" onclick="event.stopPropagation()">${dismissBtn}
        <div class="rc-video-wrap">
          <video src="${esc(safeUrl(lp.url))}" controls playsinline preload="metadata" onplay="window.RichComposer.stopAllMedia(this.closest('.rc-video-wrap'))"></video>
        </div>
      </div>`;
    }

    if (lp.type === 'link' && safeUrl(lp.url)) {
      const url = safeUrl(lp.url);
      const dom = lp.domain || domainOf(url);
      const img = safeUrl(lp.image);
      const fav = dom ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(dom)}&sz=64` : '';
      return `<div class="rc-card-wrap" onclick="event.stopPropagation()">${dismissBtn}
        <a class="rc-link-card" href="${esc(url)}" target="_blank" rel="noopener noreferrer">
          ${img ? `<img class="rc-link-img" src="${esc(img)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}
          <div class="rc-link-body">
            <div class="rc-link-domain">
              ${fav ? `<img src="${fav}" alt="" style="width:16px;height:16px;border-radius:4px;object-fit:contain;flex-shrink:0;" onerror="this.style.display='none'">` : '<i class="fas fa-globe"></i>'}
              <span>${esc(lp.siteName || dom)}</span>
              <i class="fas fa-external-link-alt" style="margin-right:auto;font-size:11px;opacity:.7;"></i>
            </div>
            <div class="rc-link-title">${esc(lp.title || dom || url)}</div>
            ${lp.description && lp.description !== lp.title ? `<div class="rc-link-desc">${esc(lp.description)}</div>` : ''}
          </div>
        </a>
      </div>`;
    }
    return '';
  }

  /** يُستدعى داخل عرض المنشورات في اليوميات والمجتمعات */
  window.renderLinkPreviewHTML = function (post) {
    if (!post || post.isNewsBot) return '';
    if (post.linkPreview) return renderPreviewCardHTML(post.linkPreview, '');
    // دعم تلقائي لأي منشور يحتوي رابط يوتيوب أو Vimeo أو موقع ويب في نصه
    const url = extractFirstUrl(post.text || '');
    if (!url) return '';
    const yt = parseYouTube(url);
    if (yt) return renderPreviewCardHTML({ type: 'youtube', videoId: yt.id, isShort: yt.isShort, url }, '');
    const vm = parseVimeo(url);
    if (vm) return renderPreviewCardHTML({ type: 'vimeo', videoId: vm, url }, '');
    if (isDirectVideo(url)) return renderPreviewCardHTML({ type: 'video', url }, '');
    const dom = domainOf(url);
    return renderPreviewCardHTML({ type: 'link', url, domain: dom, title: dom, description: url, image: '' }, '');
  };

  /* ───────────── 4. إدارة حالة كل صندوق نشر (feed / community) ───────────── */
  const state = {
    feed: { preview: null, lastUrl: '', dismissedUrl: '', timer: null, slotId: 'rcPreview_feed' },
    community: { preview: null, lastUrl: '', dismissedUrl: '', timer: null, slotId: 'rcPreview_community' }
  };

  function getSlot(scope, boxEl) {
    const st = state[scope];
    let slot = document.getElementById(st.slotId);
    if (!slot && boxEl) {
      slot = document.createElement('div');
      slot.id = st.slotId;
      slot.className = 'rc-preview-slot';
      const anchor = boxEl.querySelector('#postMediaPreviewContainer, #cpPrev');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(slot, anchor);
      else boxEl.appendChild(slot);
    }
    return slot;
  }

  function paintSlot(scope, boxEl, html) {
    const slot = getSlot(scope, boxEl);
    if (slot) slot.innerHTML = html || '';
  }

  function handleTextChange(scope, textarea, boxEl) {
    const st = state[scope];
    clearTimeout(st.timer);
    const url = extractFirstUrl(textarea.value);
    if (!url) {
      st.preview = null; st.lastUrl = ''; st.dismissedUrl = '';
      paintSlot(scope, boxEl, '');
      return;
    }
    if (url === st.dismissedUrl) return;
    if (url === st.lastUrl && st.preview) return;

    st.lastUrl = url;
    // معاينة يوتيوب و Vimeo فورية بدون انتظار
    const isInstant = !!(parseYouTube(url) || parseVimeo(url) || isDirectVideo(url));
    if (!isInstant) {
      paintSlot(scope, boxEl, '<div class="rc-loading"><i class="fas fa-spinner fa-spin"></i> جاري جلب معاينة الرابط...</div>');
    }
    st.timer = setTimeout(async () => {
      const lp = await resolveLinkPreview(url);
      if (st.lastUrl !== url || st.dismissedUrl === url) return;
      st.preview = lp;
      paintSlot(scope, boxEl, renderPreviewCardHTML(lp, scope));
    }, isInstant ? 80 : 380);
  }

  function feedFilesToScope(scope, fileList) {
    const files = Array.from(fileList || []).filter(f => f && (/^image\//i.test(f.type) || /^video\//i.test(f.type)));
    if (!files.length) return;
    const imgs = files.filter(f => /^image\//i.test(f.type));
    const vids = files.filter(f => /^video\//i.test(f.type));
    const dispatch = (arr, kind) => {
      if (!arr.length) return;
      const fakeEvent = { target: { files: arr, value: '' } };
      if (scope === 'feed' && typeof window.previewMedia === 'function') {
        window.previewMedia(fakeEvent, kind);
      } else if (scope === 'community' && typeof window.cpPickMedia === 'function') {
        window.cpPickMedia(fakeEvent, kind);
      }
    };
    dispatch(imgs, 'image');
    dispatch(vids, 'video');
  }

  function bindComposer(scope, boxId, textareaId) {
    const box = document.getElementById(boxId);
    const ta = document.getElementById(textareaId);
    if (!box || !ta || box.dataset.rcBound === '1') return;
    box.dataset.rcBound = '1';

    let dragDepth = 0;
    const showOverlay = (on) => {
      box.classList.toggle('rc-drop-active', on);
      let ov = box.querySelector('.rc-drop-overlay');
      if (on && !ov) {
        ov = document.createElement('div');
        ov.className = 'rc-drop-overlay';
        ov.innerHTML = '<i class="fas fa-cloud-upload-alt"></i><span>أفلت الصور أو الفيديو هنا لإرفاقها</span>';
        box.appendChild(ov);
      } else if (!on && ov) {
        ov.remove();
      }
    };

    box.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragDepth++;
      showOverlay(true);
    });
    box.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    box.addEventListener('dragleave', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) showOverlay(false);
    });
    box.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      showOverlay(false);
      if (e.dataTransfer?.files?.length) {
        feedFilesToScope(scope, e.dataTransfer.files);
      }
    });

    // لصق الصور المباشر (Ctrl+V) أو لصق رابط لمعاينة فورية
    ta.addEventListener('paste', (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const mediaFiles = items.filter(it => it.kind === 'file' && (/^image\//i.test(it.type) || /^video\//i.test(it.type)))
        .map(it => it.getAsFile()).filter(Boolean);
      if (mediaFiles.length) {
        e.preventDefault();
        feedFilesToScope(scope, mediaFiles);
        return;
      }
      setTimeout(() => handleTextChange(scope, ta, box), 30);
    });

    ta.addEventListener('input', () => handleTextChange(scope, ta, box));
  }

  function bindAll() {
    bindComposer('feed', 'composerBox', 'postContent');
    bindComposer('community', 'cpComposer', 'communityPostContent');
  }

  window.RichComposer = {
    getPreview: (scope) => state[scope]?.preview || null,
    clearPreview: (scope) => {
      const st = state[scope]; if (!st) return;
      st.preview = null; st.lastUrl = ''; st.dismissedUrl = '';
      const slot = document.getElementById(st.slotId);
      if (slot) slot.innerHTML = '';
    },
    dismissPreview: (scope) => {
      const st = state[scope]; if (!st) return;
      st.dismissedUrl = st.lastUrl;
      st.preview = null;
      const slot = document.getElementById(st.slotId);
      if (slot) slot.innerHTML = '';
    },
    playEmbed,
    stopAllMedia,
    rebind: bindAll
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindAll);
  else bindAll();

  // مراقبة ظهور صندوق نشر المجتمعات + إيقاف أي فيديو في الخلفية عند فتح أو إغلاق نافذة البوست
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes' && m.attributeName === 'class' && m.target?.classList?.contains('modal')) {
        stopAllMedia();
      }
    }
    bindAll();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
})();
