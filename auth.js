import { ref, get, set, update, onDisconnect, onValue } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";
import { db, auth, loginEmailFor } from "./firebase-config.js?v=20261223-sec6";

const $ = (id) => document.getElementById(id);
const dA = "avatar-male.jpg";

const PLATFORM_INTERESTS = [
    "أخبار وسياسة", "رياضة وكرة قدم", "طبخ ووصفات", "دين وإسلاميات", 
    "تكنولوجيا وتقنية", "سيارات ومحركات", "كوميديا ومقالب", "صحة وطب", 
    "فنون وتصميم", "تعليم وثقافة", "موضة وتجميل", "سفر وسياحة", 
    "ألعاب فيديو", "تاريخ وحضارات", "علوم وطبيعة", "اقتصاد وأعمال", 
    "عقارات واستثمار", "أدب وشعر", "تنمية بشرية", "حيوانات أليفة"
];
window.PLATFORM_INTERESTS = PLATFORM_INTERESTS;

const cN = {"اسلام":"eslam","إسلام":"eslam","همام":"hammam","ابو":"abu","أبو":"abu","عاطف":"atef","محمد":"mohamed","محمود":"mahmoud","احمد":"ahmed","أحمد":"ahmed","مصطفى":"mostafa","علي":"ali","خالد":"khaled","يوسف":"yousef","ابراهيم":"ibrahim","حسن":"hassan","حسين":"hussein","عبد":"abdel","طارق":"tareq","فهد":"fahad","ياسين":"yassin","سيف":"saif","ماجد":"majed","حازم":"hazem","وليد":"waleed","سامر":"samer","رامي":"rami","كريم":"karim","زياد":"ziad","بهاء":"bahaa","صالح":"saleh","عادل":"adel","سعد":"saad","فيصل":"faisal","سليمان":"soliman","هشام":"hesham","عصام":"essam"};
const a2e = {"أ":"a","إ":"e","ا":"a","آ":"a","ب":"b","ت":"t","ث":"th","ج":"j","ح":"h","خ":"kh","د":"d","ذ":"z","ر":"r","ز":"z","س":"s","ش":"sh","ص":"s","ض":"d","ط":"t","ظ":"z","ع":"a","غ":"gh","ف":"f","ق":"q","ك":"k","ل":"l","م":"m","ن":"n","ه":"h","و":"w","ي":"y","ى":"a","ة":"a"," ":"_"};

function tr(a) { 
    let w = a.trim().split(" "), r = []; 
    for(let x of w) { 
        if(cN[x]) r.push(cN[x]); 
        else { 
            let e = ""; 
            for(let i=0; i<x.length; i++) e += a2e[x[i]] || x[i]; 
            e = e.replace(/aa+/g,'a').replace(/ee+/g,'e').replace(/uu+/g,'u').replace(/oo+/g,'o').replace(/yy+/g,'y'); 
            r.push(e); 
        } 
    } 
    return r.join("_").replace(/[^a-zA-Z0-9_]/g,'').toLowerCase() || "user"; 
}

// =============== دوال واجهة تسجيل الدخول ===============

window.toggleLoginMode = (m) => { 
    $('loginFormContent').style.display = m === 'register' ? 'none' : 'block'; 
    $('registerFormContent').style.display = m === 'register' ? 'block' : 'none'; 
};

window.generateHandles = (n) => { 
    let c = $('handleSuggestions'); 
    if(!n.trim()) { 
        c.innerHTML = ""; 
        return; 
    } 
    let b = tr(n.trim().split(" ")[0]), 
        h = '<div style="font-size:13px;margin-bottom:5px;">اختر المعرف:</div>', 
        o = [b + Math.floor(Math.random()*99+10), b + "_" + Math.floor(Math.random()*999+100), b + new Date().getFullYear()]; 
    o.forEach((x, i) => { 
        h += `<label class="handle-radio-label"><input type="radio" name="selectedHandle" value="${x}" ${i===0?"checked":""}> @${x}</label>`; 
    }); 
    c.innerHTML = h; 
};

window.showRegisterModal = () => { 
    // احفظ الصفحة الحالية للرجوع إليها بعد تسجيل الدخول
    let currentHash = window.location.hash;
    if (currentHash && currentHash !== '#/login' && currentHash !== '#/' && currentHash !== '') {
        window._returnAfterLogin = currentHash;
    }
    let s = document.getElementById('hideLoginStyle'); 
    if(s) s.remove();
    let lw = document.getElementById('loginModal');
    if(lw) { 
        lw.style.display = 'flex'; 
        setTimeout(() => { 
            lw.style.opacity = '1'; 
            lw.style.pointerEvents = 'auto'; 
        }, 10); 
    }
    let closeBtn = document.getElementById('loginModalCloseBtn'); 
    if(closeBtn) closeBtn.style.display = 'flex'; 
    let guestBtn = document.getElementById('guestBrowseBtn'); 
    if(guestBtn) guestBtn.style.display = 'block';
    window.toggleLoginMode('register'); 
};

window.closeRegisterModal = () => { 
    window._returnAfterLogin = null; // إلغاء الرجوع التلقائي لو أغلق بدون تسجيل
    let lw = $('loginModal'); 
    if(lw) { 
        lw.style.opacity = '0'; 
        lw.style.pointerEvents = 'none'; 
        setTimeout(() => { 
            lw.style.display = 'none'; 
        }, 400); 
    } 
};

// =============== المصادقة عبر Firebase Authentication ===============
// لم تعد كلمات المرور تُخزّن أو تُقارن في قاعدة البيانات إطلاقًا.
// المعرّف (@handle) يتحول إلى بريد داخلي ثابت (loginEmailFor) وتتحقق Firebase من كلمة المرور على خوادمها.

const AUTH_ERRORS = {
    'auth/invalid-credential': ["اسم المستخدم أو كلمة المرور غير صحيحة.", "خطأ في الدخول"],
    'auth/wrong-password': ["اسم المستخدم أو كلمة المرور غير صحيحة.", "خطأ في الدخول"],
    'auth/user-not-found': ["اسم المستخدم أو كلمة المرور غير صحيحة.", "خطأ في الدخول"],
    'auth/invalid-email': ["اسم المستخدم غير صالح.", "خطأ في الدخول"],
    'auth/too-many-requests': ["محاولات كثيرة خاطئة. تم إيقاف الدخول مؤقتًا لحماية الحساب، حاول بعد قليل.", "محاولات كثيرة"],
    'auth/user-disabled': ["هذا الحساب موقوف.", "حساب موقوف"],
    'auth/network-request-failed': ["فشل الاتصال بالخادم، يرجى التحقق من الإنترنت.", "خطأ في الاتصال"],
    'auth/email-already-in-use': ["هذا المعرف محجوز، يرجى اختيار معرف آخر.", "المعرف محجوز"],
    'auth/weak-password': ["كلمة المرور ضعيفة، استخدم 8 أحرف على الأقل.", "كلمة مرور ضعيفة"]
};
function showAuthError(err) {
    console.error("Auth error:", err?.code || err);
    const known = AUTH_ERRORS[err?.code];
    if (known) return window.dlgAlert(known[0], "danger", known[1]);
    const detail = err?.code || err?.message || '';
    const msg = detail
        ? `تعذر تسجيل الدخول (${detail}). يرجى المحاولة مجدداً.`
        : "حدث خطأ غير متوقع، يرجى المحاولة مجدداً.";
    window.dlgAlert(msg, "danger", "خطأ في الدخول");
}

const DB_REST_BASE = "https://mogtam3-1b98f-default-rtdb.firebaseio.com";

function withTimeout(promise, ms, code) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject({ code }), ms))
    ]);
}

/** بديل متوافق مع كل نسخ Android WebView لـ Promise.any */
function firstFulfilled(promises) {
    return new Promise((resolve, reject) => {
        let pending = promises.length, lastErr = null, settled = false;
        if (!pending) return reject({ code: 'auth/network-request-failed' });
        promises.forEach(p => {
            Promise.resolve(p).then(val => {
                if (!settled) { settled = true; resolve(val); }
            }).catch(err => {
                lastErr = err;
                if (--pending === 0 && !settled) reject(lastErr || { code: 'auth/network-request-failed' });
            });
        });
    });
}

/** قراءة فائقة السرعة من RTDB: تُطلق WebSocket وHTTPS REST بالتوازي وتأخذ الأسرع فوراً (متوافقة مع كل WebView) */
async function rtdbReadFast(path, idToken) {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    const q = idToken ? `?auth=${encodeURIComponent(idToken)}` : '';
    const restPromise = withTimeout(fetch(`${DB_REST_BASE}/${encoded}.json${q}`), 9000, 'auth/network-request-failed')
        .then(res => {
            if (!res.ok) throw { code: `rtdb-http-${res.status}` };
            return res.json();
        });
    const sdkPromise = withTimeout(get(ref(db, path)), 3500, 'rtdb-slow')
        .then(snap => {
            if (snap.exists()) return snap.val();
            throw { code: 'rtdb-empty-sdk' };
        });
    return firstFulfilled([sdkPromise, restPromise]);
}

/** يقرأ معرّف المستخدم المرتبط بحساب Firebase الحالي. */
async function handleForUid(uid, idToken) {
    return rtdbReadFast(`uidNames/${uid}`, idToken);
}
window.handleForUid = handleForUid;

/** تسجيل الدخول: يرجع { handle, data } أو يرمي خطأ Firebase. */
async function signInHandle(u, p) {
    const cred = await withTimeout(
        signInWithEmailAndPassword(auth, loginEmailFor(u), p),
        12000,
        'auth/network-request-failed'
    );
    let idToken = '';
    try { idToken = await withTimeout(cred.user.getIdToken(), 4000, 'token-timeout'); } catch (_) {}
    const [resolvedHandle, guessedData] = await Promise.all([
        handleForUid(cred.user.uid, idToken).catch(() => null),
        rtdbReadFast(`users/${u}`, idToken).catch(() => null)
    ]);
    const handle = resolvedHandle || u;
    const data = (handle === u && guessedData) ? guessedData : await rtdbReadFast(`users/${handle}`, idToken);
    if (!data) { try { await signOut(auth); } catch (_) {} throw { code: 'auth/user-not-found' }; }
    return { handle, data };
}

function afterLoginRedirect() {
    if (window._returnAfterLogin) {
        setTimeout(() => {
            window.location.hash = window._returnAfterLogin;
            window._returnAfterLogin = null;
        }, 400);
    }
}

// =============== دالة تسجيل الدخول العلوية (في النافبار) ===============

window.topLogin = async () => {
    let u = $('topLoginUser').value.trim();
    if(u.startsWith('@')) u = u.substring(1);
    let p = $('topLoginPass').value;
    if(!u || !p) return window.dlgAlert("الرجاء إدخال اسم المستخدم وكلمة المرور.", "warning", "بيانات ناقصة");

    let btn = $('topLoginBtn');
    let originalText = btn ? btn.innerHTML : '';
    if(btn) { btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>'; btn.disabled = true; }
    try {
        const { handle, data } = await signInHandle(u, p);
        window.closeRegisterModal();
        window.fL(handle, data);
        afterLoginRedirect();
    } catch (err) {
        showAuthError(err);
    } finally {
        if(btn) { btn.innerHTML = originalText; btn.disabled = false; }
    }
};

// =============== دالة تسجيل الدخول الرئيسية ===============

window.login = async () => {
    try { if("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch (_) {}

    let u = $('usernameInput').value.trim();
    if(u.startsWith('@')) u = u.substring(1);
    let p = $('passwordInput').value;

    if(!u || !p) return window.dlgAlert("الرجاء إدخال اسم المستخدم وكلمة المرور.", "warning", "بيانات ناقصة");

    let b = $('loginBtn'), ot = b.innerText;
    b.innerText = "جاري...";
    b.disabled = true;
    try {
        const { handle, data } = await signInHandle(u, p);
        window.closeRegisterModal();
        window.fL(handle, data);
        afterLoginRedirect();
    } catch (err) {
        showAuthError(err);
        b.innerText = ot;
        b.disabled = false;
    }
};

// =============== دالة تسجيل مستخدم جديد ===============

window.registerUser = () => {
    let d = $('regDisplayName').value.trim();
    let dbv = $('regDob').value;
    let p = $('regPassword').value;
    let r = document.getElementsByName('selectedHandle'), sh = null;

    for(let i=0; i<r.length; i++) {
        if(r[i].checked) {
            sh = r[i].value;
            break;
        }
    }

    if(!d || !dbv || !p || !sh) return window.dlgAlert("الرجاء إكمال جميع البيانات المطلوبة.", "warning", "بيانات ناقصة");
    if(!/^[a-zA-Z0-9_]{3,30}$/.test(sh)) return window.dlgAlert("المعرف يجب أن يحتوي على حروف إنجليزية وأرقام و _ فقط.", "warning", "معرف غير صالح");
    if(d.length > 60) return window.dlgAlert("الاسم طويل جدًا.", "warning", "اسم غير صالح");
    if(p.length < 8) return window.dlgAlert("كلمة المرور يجب أن تكون 8 أحرف على الأقل.", "warning", "كلمة مرور ضعيفة");

    let regAge = window.calcAge ? window.calcAge(dbv) : null;
    if(regAge == null || isNaN(regAge)) return window.dlgAlert("تاريخ الميلاد غير صحيح.", "warning", "تاريخ ميلاد غير صالح");
    if(regAge < 13) return window.dlgAlert("يجب أن يكون عمرك 13 سنة على الأقل لإنشاء حساب.", "warning", "العمر غير كافٍ");
    if(regAge > 100) return window.dlgAlert("تاريخ الميلاد المُدخل غير منطقي، يرجى التأكد منه.", "warning", "تاريخ ميلاد غير صالح");

    let btn = $('regBtn'), ot = btn.innerText;
    btn.innerText = "جاري...";
    btn.disabled = true;

    async function getLoc() {
        return new Promise(resolve => {
            let isResolved = false;
            let finish = (loc) => {
                if(!isResolved){
                    isResolved=true;
                    resolve(String(loc || "غير محدد").slice(0, 100));
                }
            };
            setTimeout(() => finish("غير محدد"), 6000);

            async function fallback() {
                try {
                    let res = await fetch('https://ipapi.co/json/');
                    let data = await res.json();
                    finish(data.country_name ? (data.country_name + (data.city ? " - "+data.city : "")) : "غير محدد");
                } catch(e) {
                    finish("غير محدد");
                }
            }

            if(navigator.geolocation) {
                navigator.geolocation.getCurrentPosition(async pos => {
                    try {
                        let res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&accept-language=ar`);
                        let l = await res.json();
                        let c = l.address.city || l.address.town || l.address.state || "";
                        finish((l.address.country||"") + (c ? " - "+c : ""));
                    } catch(e) {
                        fallback();
                    }
                }, fallback, {timeout:4000});
            } else fallback();
        });
    }

    (async () => {
        let createdUser = null;
        try {
            const loc = await getLoc();
            if ((await get(ref(db, `usernames/${sh}`))).exists()) {
                throw { code: 'auth/email-already-in-use' };
            }
            const cred = await createUserWithEmailAndPassword(auth, loginEmailFor(sh), p);
            createdUser = cred.user;
            const uid = cred.user.uid;
            // 1) حجز المعرّف لهذا الحساب (القواعد تمنع حجزه مرتين)
            await set(ref(db, `usernames/${sh}`), uid);
            // 2) ربط الحساب بالمعرّف
            await set(ref(db, `uidNames/${uid}`), sh);
            // 3) إنشاء الملف الشخصي — بدون أي كلمة مرور
            const regGender = ($('regGender') && $('regGender').value) || 'male';
            const userData = {
                displayName: d,
                birthdate: dbv,
                gender: regGender,
                online: true,
                profilePic: window.getDefaultAvatar ? window.getDefaultAvatar(regGender) : dA,
                bio: "مستخدم جديد",
                location: loc,
                job: "",
                education: "",
                hobbies: "",
                joinDate: Date.now()
            };
            await update(ref(db, `users/${sh}`), userData);
            window.closeRegisterModal();
            window.fL(sh, userData);
        } catch (err) {
            // لو فشل إنشاء الملف بعد إنشاء الحساب، نحذف الحساب حتى لا يبقى معلّقًا
            if (createdUser && err?.code !== 'auth/email-already-in-use') { try { await createdUser.delete(); } catch (_) {} }
            showAuthError(err);
            btn.innerText = ot;
            btn.disabled = false;
        }
    })();
};

// =============== دالة تسجيل الخروج ===============

const SESSION_CACHE_KEY = 'mogtam3_session_cache_v2';
function readSessionCache() {
    try { const r = localStorage.getItem(SESSION_CACHE_KEY); return r ? JSON.parse(r) : null; } catch (_) { return null; }
}
function writeSessionCache(uid, handle, d) {
    try {
        if (!handle || !d) return;
        const lite = {
            displayName: d.displayName || handle,
            profilePic: d.profilePic || '',
            gender: d.gender || '',
            bio: d.bio || '',
            location: d.location || '',
            locationPrecise: !!d.locationPrecise,
            birthdate: d.birthdate || '',
            interests: Array.isArray(d.interests) ? d.interests : [],
            accountPrivacy: d.accountPrivacy || 'public',
            banned: !!d.banned,
            banUntil: d.banUntil || 0
        };
        localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify({ uid: uid || '', handle, data: lite, ts: Date.now() }));
    } catch (_) {}
}
window.updateSessionCache = (handle, d) => writeSessionCache(auth.currentUser && auth.currentUser.uid, handle, d);

window.logoutUser = () => {
    if(window.currentUser) {
        window.dlgConfirm("هل تريد تسجيل الخروج؟", "تسجيل الخروج", "question", "خروج").then(async ok => {
            if(!ok) return;
            let user = window.currentUser;
            try {
                await Promise.race([
                    Promise.all([
                        set(ref(db, `users/${user}/online`), false).catch(() => {}),
                        window.unregisterCurrentDevicePush ? window.unregisterCurrentDevicePush(user) : Promise.resolve()
                    ]),
                    new Promise(r => setTimeout(r, 2500))
                ]);
            } catch (_) {}
            try { await signOut(auth); } catch (_) {}
            localStorage.removeItem('savedUser');
            localStorage.removeItem(SESSION_CACHE_KEY);
            window.location.replace(window.location.pathname + '#/login');
            setTimeout(() => window.location.reload(), 100);
        });
    }
};

/** يُستدعى عند فتح الصفحة: يستعيد الجلسة فوراً من Firebase Auth + الكاش المحلي بدون تسجيل خروج خاطئ. */
window.restoreSession = () => new Promise(resolve => {
    let settled = false;
    const done = (val) => { if (!settled) { settled = true; clearTimeout(timer); resolve(val); } };
    const timer = setTimeout(() => {
        try { unsub(); } catch (_) {}
        const cache = readSessionCache();
        if (cache && cache.handle && cache.data && !cache.data.banned) {
            return done({ handle: cache.handle, data: cache.data });
        }
        done(null);
    }, 4500);
    const unsub = onAuthStateChanged(auth, async (user) => {
        try { unsub(); } catch (_) {}
        if (!user) {
            localStorage.removeItem('savedUser');
            localStorage.removeItem(SESSION_CACHE_KEY);
            return done(null);
        }
        // استعادة فورية (0ms) إذا كان هناك كاش مطابق لنفس حساب Firebase الموثّق
        const cache = readSessionCache();
        if (cache && cache.handle && cache.data && (!cache.uid || cache.uid === user.uid) && !cache.data.banned) {
            return done({ handle: cache.handle, data: cache.data });
        }
        try {
            let idToken = '';
            try { idToken = await withTimeout(user.getIdToken(), 4000, 'token-timeout'); } catch (_) {}
            const hint = (cache && cache.handle) || localStorage.getItem('savedUser') || '';
            const [handle, hintData] = await Promise.all([
                handleForUid(user.uid, idToken).catch(() => null),
                hint ? rtdbReadFast(`users/${hint}`, idToken).catch(() => null) : Promise.resolve(null)
            ]);
            const finalHandle = handle || hint;
            if (!finalHandle) return done(null);
            const data = (finalHandle === hint && hintData)
                ? hintData
                : await rtdbReadFast(`users/${finalHandle}`, idToken).catch(() => null);
            if (data) {
                writeSessionCache(user.uid, finalHandle, data);
                return done({ handle: finalHandle, data });
            }
            // عند ضعف الشبكة المؤقت: ندخل بالبيانات المتاحة ولا نطرد المستخدم من حسابه
            return done({ handle: finalHandle, data: (cache && cache.data) || { displayName: finalHandle } });
        } catch (e) {
            console.error("Session restore error:", e);
            const fallbackHandle = (cache && cache.handle) || localStorage.getItem('savedUser');
            if (fallbackHandle) return done({ handle: fallbackHandle, data: (cache && cache.data) || { displayName: fallbackHandle } });
            done(null);
        }
    });
});

// =============== الدالة الرئيسية لتسجيل الدخول وإعداد الجلسة ===============

window.fL = function(u, d) {
    // التحقق من الحظر أولاً
    if (d.banned) {
        let now = Date.now();
        let perm = !d.banUntil || d.banUntil === 0;
        let expired = !perm && d.banUntil < now;
        if (!expired) {
            localStorage.removeItem('savedUser');
            localStorage.removeItem(SESSION_CACHE_KEY);
            window.showBanScreen(d);
            return;
        } else {
            // رفع الحظر إذا انتهت المدة
            import("https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js").then(({update, ref}) => {
                update(ref(db, `users/${u}`), { banned: false, banUntil: null, banReason: null });
            });
        }
    }
    
    // حفظ المستخدم وكاش الجلسة في localStorage لاستعادة فورية عند إعادة فتح التطبيق
    window.currentUser = u;
    localStorage.setItem('savedUser', u);
    writeSessionCache(auth.currentUser && auth.currentUser.uid, u, d);
    window.isInitialNotifLoad = true;
    window.alertedNotifs = new Set();
    
    // إخفاء شاشة التحميل
    let il = $('initialLoader'); 
    if(il){ 
        il.classList.add('hidden'); 
        setTimeout(() => il.style.display = 'none', 400); 
    } 
    
    // إخفاء نافذة تسجيل الدخول
    let lw = $('loginModal'); 
    if(lw){ 
        lw.style.opacity = '0'; 
        lw.style.pointerEvents = 'none'; 
        setTimeout(() => lw.style.display = 'none', 400); 
    } 
    
    // تبديل واجهات المستخدم
    let guestNav = $('guestNav'); 
    if(guestNav) guestNav.style.display = 'none'; 
    
    let loggedInNav = $('loggedInNav'); 
    if(loggedInNav) loggedInNav.style.display = 'flex';
    
    let cb = $('composerBox'); 
    if(cb) cb.style.display = 'block'; 
    
    let sidebarAreaContainer = $('sidebarAreaContainer'); 
    if(sidebarAreaContainer) sidebarAreaContainer.style.display = 'block';
    
    let bottomNav = $('bottomNav'); 
    if(bottomNav) bottomNav.style.display = '';
    
    // تحديث الصورة والاسم
    let n = d.displayName || u; 
    $('currentUserDisplay').innerText = n; 
    let p = window.getUserAvatar ? window.getUserAvatar(d) : (d.profilePic || dA); 
    
    ['myNavAvatar','composerAvatar','cpComposerAvatar','myShareAvatar','mobileNavAvatar','modalMyPic'].forEach(x => { 
        let el = $(x); 
        if(el) el.src = p; 
    }); 
    
    // زر الأدمن
    let ab = $('adminBtn'); 
    if(ab){ 
        ab.style.display = window.isPlatformAdmin?.(u) ? 'flex' : 'none'; 
    } 
    
    // تعيين الحالة اونلاين
    try {
        let oRef = ref(db, `users/${u}/online`); 
        set(oRef, true); 
        onDisconnect(oRef).set(false);
        
        // الاستماع لحالة الحظر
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
    
    // عرض خطوات الإعداد المطلوبة (الاهتمامات ثم تحديد الموقع الجغرافي) إذا لزم الأمر
    if(window.runOnboardingChecks) window.runOnboardingChecks(d);
    
    // بدء المستمعين - نستخدم setTimeout للتأكد من تحميل كل شيء
    setTimeout(() => {
        if(!window.usersListenerActive) { 
            window.usersListenerActive = true; 
            // استدعاء listenToUsers من app.js
            if(typeof window._listenToUsers === 'function') {
                window._listenToUsers();
            }
        }
        
        if(typeof window.startPrivateListeners === 'function') {
            window.startPrivateListeners();
        }
        
        if(typeof window._listenToReels === 'function') window._listenToReels();
        if(typeof window._listenToNewsBotPosts === 'function') window._listenToNewsBotPosts();
    }, 100);
    
    // تأخير التحميلات الثانوية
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
    
    // تحميل المحتوى
    if(!window.isInitialLoad) { 
        window.renderedPostIds = new Set((window.allPosts || []).map(p => p.id)); 
        window.feedLim = 5; 
        if(typeof window._renderFeed === 'function') window._renderFeed(); 
        if(typeof window._handleRouting === 'function') window._handleRouting();
    }
    
    // إخفاء أي رسائل خطأ متبقية
    setTimeout(() => {
        const errorOverlay = document.getElementById('dlg-overlay');
        if(errorOverlay && errorOverlay.classList.contains('dlg-show')) {
            // نتحقق إذا كانت رسالة الخطأ لا تزال ظاهرة بشكل غير صحيح
            const errorTitle = document.getElementById('dlg-title');
            if(errorTitle && errorTitle.innerText === 'خطأ في الاتصال') {
                errorOverlay.classList.remove('dlg-show');
            }
        }
    }, 500);
};

// =============== دالة تسجيل الخروج وإعادة تعيين الحالة ===============

window.rU = function() { 
    window.isInitialNotifLoad = true; 
    window.alertedNotifs = new Set(); 
    localStorage.removeItem('savedUser'); 
    window.currentUser = null; 
    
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
        if(typeof window._listenToUsers === 'function') window._listenToUsers();
    }
};

// =============== دوال إضافية لشاشة الحظر ===============

window.escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
window.forceSignOutAndReload = async () => {
    try { await signOut(auth); } catch (_) {}
    localStorage.removeItem('savedUser');
    location.reload();
};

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
    let reason = window.escHtml(d.banReason || 'مخالفة سياسة المنصة');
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
                    <div style="color:#e2e8f0;font-size:15px;font-weight:600;">${reason}</div>
                </div>
                ${perm ? '' : `<div style="background:#f59e0b15;border:1px solid #f59e0b40;border-radius:12px;padding:14px;margin-bottom:20px;color:#fbbf24;font-size:13px;">
                    <i class="fas fa-clock"></i> سيُرفع الإيقاف تلقائياً عند انتهاء المدة
                </div>`}
                <button onclick="window.forceSignOutAndReload()" 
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

// =============== ربط الدوال بالنافذة ===============
// التأكد من أن جميع الدوال متاحة بشكل عام
window.tr = tr;
window.cN = cN;
window.a2e = a2e;
