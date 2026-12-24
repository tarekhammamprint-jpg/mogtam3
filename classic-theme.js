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
      document.body.classList.remove(rm, 'dark-mode');
      document.body.classList.add(cls);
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

  /* ───────────── صندوق النشر الموحد (بدون خيارات زائدة + تمدد تلقائي ناعم) ───────────── */
  function enhanceComposer() {
    const ta = document.getElementById('postContent');
    if (!ta || ta.dataset.ctAuto === '1') return;
    ta.dataset.ctAuto = '1';
    ta.placeholder = 'شارك فكرة، صورة، فيديو، أو رابط مع مجتمعنا... @';
    ta.addEventListener('input', () => {
      ta.style.height = 'auto';
      ta.style.height = Math.min(260, Math.max(68, ta.scrollHeight)) + 'px';
    });
  }

  /* ───────────── الصور الشخصية الكارتونية الاحترافية (ذكر / أنثى) ───────────── */
  window.AVATAR_MALE = 'avatar-male.jpg';
  window.AVATAR_FEMALE = 'avatar-female.jpg';

  window.isDefaultAvatarUrl = function (url) {
    if (!url || typeof url !== 'string') return true;
    const u = url.trim().toLowerCase();
    return !u || u.includes('149071') || u.includes('flaticon.com') || u.endsWith('avatar-male.jpg') || u.endsWith('avatar-female.jpg');
  };

  window.getDefaultAvatar = function (userOrGender) {
    let g = '';
    if (typeof userOrGender === 'string') {
      const uObj = window.allUsersData && window.allUsersData[userOrGender];
      g = (uObj && uObj.gender) ? uObj.gender : userOrGender;
    } else if (userOrGender && typeof userOrGender === 'object') {
      g = userOrGender.gender || '';
    }
    const norm = String(g || '').trim().toLowerCase();
    if (norm === 'female' || norm === 'أنثى' || norm === 'انثى' || norm === 'f') {
      return window.AVATAR_FEMALE;
    }
    return window.AVATAR_MALE;
  };

  window.getUserAvatar = function (userOrUsername) {
    let u = null;
    if (typeof userOrUsername === 'string') {
      u = (window.allUsersData && window.allUsersData[userOrUsername]) || null;
    } else if (userOrUsername && typeof userOrUsername === 'object') {
      u = userOrUsername;
    }
    if (u && u.profilePic && !window.isDefaultAvatarUrl(u.profilePic)) {
      return u.profilePic;
    }
    return window.getDefaultAvatar(u || userOrUsername);
  };

  window.onEditGenderChange = function (val) {
    const inp = document.getElementById('editPicBase64');
    const prev = document.getElementById('editModalPicPreview');
    if (prev && (!inp || window.isDefaultAvatarUrl(inp.value))) {
      prev.src = window.getDefaultAvatar(val);
    }
  };

  window.useDefaultCartoonAvatar = function () {
    const inp = document.getElementById('editPicBase64');
    const sel = document.getElementById('editGender');
    const prev = document.getElementById('editModalPicPreview');
    if (inp) inp.value = '';
    if (prev) prev.src = window.getDefaultAvatar(sel ? sel.value : 'male');
  };

  function bindEditGenderAvatarPreview() {
    const sel = document.getElementById('editGender');
    if (!sel || sel.dataset.ctGenderBound === '1') return;
    sel.dataset.ctGenderBound = '1';
    sel.addEventListener('change', () => window.onEditGenderChange(sel.value));
  }

  applyTheme(getSavedTheme());

  function boot() {
    applyTheme(getSavedTheme());
    enhanceBrand();
    enhanceComposer();
    bindEditGenderAvatarPreview();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.addEventListener('load', () => {
    syncThemeButtons(getSavedTheme());
    enhanceBrand();
    enhanceComposer();
    bindEditGenderAvatarPreview();
  });
})();

