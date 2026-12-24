/**
 * classic-theme.js — إدارة المظهر الكلاسيكي الهادئ (الكحلي والرمال / الليل الهادئ) + مكتب الكتابة
 */
(function () {
  const STORAGE_KEY = 'mogtam3_theme';

  function getSavedTheme() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return v === 'midnight' ? 'midnight' : 'navy';
    } catch (_) {
      return 'navy';
    }
  }

  function applyTheme(mode) {
    const isNight = mode === 'midnight';
    const cls = isNight ? 'theme-midnight' : 'theme-navy';
    const rm = isNight ? 'theme-navy' : 'theme-midnight';
    document.documentElement.classList.remove(rm);
    document.documentElement.classList.add(cls);
    if (document.body) {
      document.body.classList.remove(rm);
      document.body.classList.add(cls);
      document.body.classList.toggle('dark-mode', isNight);
    }
    try { localStorage.setItem(STORAGE_KEY, mode); } catch (_) {}
    syncThemeButtons(mode);
  }

  function syncThemeButtons(mode) {
    const isNight = mode === 'midnight';
    const nextLabel = isNight ? 'الكحلي والرمال' : 'الليل الهادئ';
    const curLabel = isNight ? 'الليل الهادئ 🌙' : 'الكحلي والرمال ⚓';
    const iconCls = isNight ? 'fas fa-sun' : 'fas fa-moon';

    const navLbl = document.getElementById('navThemeLabel');
    if (navLbl) navLbl.textContent = curLabel;
    const navIco = document.getElementById('navThemeIcon');
    if (navIco) navIco.className = iconCls;

    const mobLbl = document.getElementById('mobileThemeLabel');
    if (mobLbl) mobLbl.textContent = `المظهر: ${nextLabel}`;
    const mobIco = document.getElementById('mobileThemeIcon');
    if (mobIco) mobIco.className = iconCls;

    const fmTitle = document.getElementById('fmenuThemeTitle');
    if (fmTitle) fmTitle.textContent = `مظهر العرض: ${curLabel}`;
    const fmDesc = document.getElementById('fmenuThemeDesc');
    if (fmDesc) fmDesc.textContent = `اضغط للتبديل إلى ${nextLabel}`;
  }

  window.setClassicTheme = (mode) => applyTheme(mode === 'midnight' ? 'midnight' : 'navy');

  window.toggleClassicTheme = () => {
    const cur = getSavedTheme();
    const next = cur === 'midnight' ? 'navy' : 'midnight';
    applyTheme(next);
    // إغلاق القوائم المنسدلة بعد التبديل
    ['userMenuDropdown', 'mobileUserMenuDropdown'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
  };

  window.getClassicTheme = getSavedTheme;

  /* ───────────── تحسين الشعار الكلاسيكي بأيقونة هندسية مخصصة ───────────── */
  function enhanceBrand() {
    const brand = document.querySelector('.nav-brand');
    if (!brand || brand.dataset.ctBrand === '1') return;
    brand.dataset.ctBrand = '1';
    const emblem = document.createElement('span');
    emblem.className = 'ct-brand-emblem';
    emblem.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><circle cx="12" cy="12" r="2.6"/></svg>`;
    brand.prepend(emblem);
  }

  /* ───────────── مكتب الكتابة الكلاسيكي داخل صندوق النشر ───────────── */
  function enhanceComposer() {
    const box = document.getElementById('composerBox');
    const ta = document.getElementById('postContent');
    if (!box || !ta || box.dataset.ctDesk === '1') return;
    box.dataset.ctDesk = '1';

    const bar = document.createElement('div');
    bar.className = 'ct-desk-bar';
    bar.innerHTML = `
      <div class="ct-desk-tabs">
        <button type="button" class="ct-mode-tab active" data-ct-mode="thought">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>
          خاطرة
        </button>
        <button type="button" class="ct-mode-tab" data-ct-mode="article">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6h16M4 12h16M4 18h10"/></svg>
          مقال بعنوان
        </button>
        <button type="button" class="ct-mode-tab" data-ct-mode="link">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2"/></svg>
          رابط / يوتيوب
        </button>
      </div>
      <span style="font-size:11.5px;color:var(--text-muted);font-weight:600;">اسحب صورة أو الصق رابطاً</span>
    `;
    box.prepend(bar);

    const titleInput = document.createElement('input');
    titleInput.id = 'postTitleInput';
    titleInput.type = 'text';
    titleInput.maxLength = 140;
    titleInput.placeholder = 'عنوان المقال...';
    ta.parentNode.parentNode.insertBefore(titleInput, ta.parentNode);

    const placeholders = {
      thought: 'اكتب فكرة هادئة، تجربة مفيدة، أو أشر لصديق @ ...',
      article: 'اكتب تفاصيل مقالك بأسلوب أنيق...',
      link: 'الصق رابط موقع ويب أو فيديو يوتيوب لتظهر المعاينة فوراً...'
    };

    bar.querySelectorAll('.ct-mode-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        bar.querySelectorAll('.ct-mode-tab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const mode = btn.dataset.ctMode;
        titleInput.style.display = mode === 'article' ? 'block' : 'none';
        if (mode !== 'article') titleInput.value = '';
        ta.placeholder = placeholders[mode] || placeholders.thought;
        (mode === 'article' ? titleInput : ta).focus();
      });
    });

    // دمج عنوان المقال تلقائياً مع النص عند النشر ثم مسحه
    const origPublish = window.publishPost;
    if (typeof origPublish === 'function' && !origPublish._ctWrapped) {
      window.publishPost = async function (...args) {
        const ti = document.getElementById('postTitleInput');
        if (ti && ti.style.display === 'block' && ti.value.trim()) {
          const title = ti.value.trim();
          const body = ta.value.trim();
          ta.value = body ? `${title}\n\n${body}` : title;
          ti.value = '';
        }
        return origPublish.apply(this, args);
      };
      window.publishPost._ctWrapped = true;
    }
  }

  // تطبيق فوري قبل اكتمال التحميل لتفادي أي وميض
  applyTheme(getSavedTheme());

  function boot() {
    applyTheme(getSavedTheme());
    enhanceBrand();
    enhanceComposer();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // إعادة ربط زر النشر بعد تحميل app.js module
  window.addEventListener('load', () => {
    syncThemeButtons(getSavedTheme());
    enhanceBrand();
    enhanceComposer();
  });
})();
