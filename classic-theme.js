/**
 * classic-theme.js — إدارة النظام الاحترافي العصري (النهار الاحترافي / الليل الاحترافي) + الشعار الرسمي + صندوق النشر المطوّر
 */
(function () {
  const STORAGE_KEY = 'mogtam3_theme';

  function getSavedTheme() {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'midnight' ? 'midnight' : 'navy';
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
    const nextLabel = isNight ? 'الوضع النهاري' : 'الوضع الليلي';
    const curLabel = isNight ? 'الليلي 🌙' : 'النهاري ☀️';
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
    const next = getSavedTheme() === 'midnight' ? 'navy' : 'midnight';
    applyTheme(next);
    ['userMenuDropdown', 'mobileUserMenuDropdown'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
  };

  window.getClassicTheme = getSavedTheme;

  /* ───────────── عرض الشعار الرسمي للمنصة ───────────── */
  function enhanceBrand() {
    const brand = document.querySelector('.nav-brand');
    if (brand && brand.dataset.ctBrand !== '1') {
      brand.dataset.ctBrand = '1';
      const oldEmblem = brand.querySelector('.ct-brand-emblem');
      if (oldEmblem) oldEmblem.remove();
      const img = document.createElement('img');
      img.src = 'logo-mark.png';
      img.alt = 'مجتمعنا';
      img.className = 'ct-brand-logo';
      brand.prepend(img);
    }
    // شاشة الدخول: إضافة الشعار الرسمي فوق النموذج
    document.querySelectorAll('.login-brand').forEach(el => {
      if (el.dataset.ctLogo === '1') return;
      el.dataset.ctLogo = '1';
      const img = document.createElement('img');
      img.src = 'logo.png';
      img.alt = 'مجتمعنا — منصة تواصل اجتماعي';
      img.className = 'ct-login-logo';
      el.textContent = '';
      el.appendChild(img);
    });
  }

  /* ───────────── صندوق النشر الاحترافي المطوّر ───────────── */
  function enhanceComposer() {
    const box = document.getElementById('composerBox');
    const ta = document.getElementById('postContent');
    if (!box || !ta || box.dataset.ctDesk === '1') return;
    box.dataset.ctDesk = '1';

    const bar = document.createElement('div');
    bar.className = 'ct-desk-bar';
    bar.innerHTML = `
      <div class="ct-desk-tabs">
        <button type="button" class="ct-mode-tab active" data-ct-mode="post">
          <i class="fas fa-pen-nib"></i> منشور
        </button>
        <button type="button" class="ct-mode-tab" data-ct-mode="article">
          <i class="fas fa-heading"></i> مقال بعنوان
        </button>
        <button type="button" class="ct-mode-tab" data-ct-mode="link">
          <i class="fas fa-link"></i> رابط / يوتيوب
        </button>
      </div>
      <span class="ct-desk-hint"><i class="fas fa-cloud-upload-alt"></i> اسحب صورة أو الصق رابطاً</span>
    `;
    box.prepend(bar);

    const titleInput = document.createElement('input');
    titleInput.id = 'postTitleInput';
    titleInput.type = 'text';
    titleInput.maxLength = 140;
    titleInput.placeholder = 'اكتب عنوان المقال هنا...';
    ta.parentNode.parentNode.insertBefore(titleInput, ta.parentNode);

    const placeholders = {
      post: 'شارك فكرة، خبر، صورة، أو أشر لصديق @ ...',
      article: 'اكتب تفاصيل مقالك بالكامل هنا...',
      link: 'الصق أي رابط موقع ويب أو فيديو يوتيوب لتظهر المعاينة فوراً...'
    };
    ta.placeholder = placeholders.post;

    // تمدد تلقائي ناعم لخانة الكتابة أثناء الكتابة
    ta.addEventListener('input', () => {
      ta.style.height = 'auto';
      ta.style.height = Math.min(280, Math.max(76, ta.scrollHeight)) + 'px';
    });

    bar.querySelectorAll('.ct-mode-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        bar.querySelectorAll('.ct-mode-tab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const mode = btn.dataset.ctMode;
        titleInput.style.display = mode === 'article' ? 'block' : 'none';
        if (mode !== 'article') titleInput.value = '';
        ta.placeholder = placeholders[mode] || placeholders.post;
        (mode === 'article' ? titleInput : ta).focus();
      });
    });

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
        const res = await origPublish.apply(this, args);
        ta.style.height = '76px';
        return res;
      };
      window.publishPost._ctWrapped = true;
    }
  }

  applyTheme(getSavedTheme());

  function boot() {
    applyTheme(getSavedTheme());
    enhanceBrand();
    enhanceComposer();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.addEventListener('load', () => {
    syncThemeButtons(getSavedTheme());
    enhanceBrand();
    enhanceComposer();
  });
})();
