// ============================================================
//  Service Worker — sw.js (مجتمعنا PWA)
//  يدعم الفتح الفوري على بيانات الهاتف، التخزين المؤقت الذكي، وإشعارات Push بالخلفية
// ============================================================
const CACHE_NAME = 'mogtam3-shell-v2';
const CDN_CACHE_NAME = 'mogtam3-cdn-v1';
const OFFLINE_ASSETS = [
    '/manifest.json',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/logo-mark.png',
    '/logo.png'
];

const IMMUTABLE_CDN_PREFIXES = [
    'https://www.gstatic.com/firebasejs/10.8.1/',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/',
    'https://fonts.gstatic.com/'
];

self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(OFFLINE_ASSETS).catch(() => {}))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (e) => {
    const keep = new Set([CACHE_NAME, CDN_CACHE_NAME]);
    e.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// تنظيف النسخ القديمة لنفس الملف عند تغيّر ?v=... حتى لا يتضخم الكاش
function pruneOldVersions(cache, currentUrl) {
    try {
        const target = new URL(currentUrl);
        return cache.keys().then((keys) => {
            const deletions = [];
            for (const k of keys) {
                try {
                    const u = new URL(k.url);
                    if (u.origin === target.origin && u.pathname === target.pathname && u.search !== target.search) {
                        deletions.push(cache.delete(k));
                    }
                } catch (_) {}
            }
            return Promise.all(deletions);
        }).catch(() => {});
    } catch (_) {
        return Promise.resolve();
    }
}

function offlineHtmlResponse() {
    return new Response(
        '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>مجتمعنا — لا يوجد اتصال</title><style>body{font-family:Cairo,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f8fafc;color:#0f172a;text-align:center;padding:20px}.box{background:#fff;padding:28px;border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.08);max-width:340px}button{margin-top:14px;background:#0B1F3A;color:#fff;border:0;padding:10px 22px;border-radius:999px;font-weight:700;cursor:pointer;font-size:14px}</style></head><body><div class="box"><h2>لا يوجد اتصال بالإنترنت</h2><p>تحقق من اتصال البيانات أو الواي فاي ثم أعد المحاولة.</p><button onclick="location.reload()">إعادة المحاولة</button></div></body></html>',
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
}

// استراتيجية الفتح السريع:
// 1) ملفات المكتبات الثابتة (Firebase SDK / FontAwesome / Fonts): Cache-First لتوفير البيانات والزمن
// 2) صفحة الموقع الرئيسية: شبكة بمهلة 2.5 ثانية مع رجوع فوري للنسخة المخبأة عند بطء الداتا + تحديث بالخلفية
// 3) ملفات المنصة ذات الإصدار (?v=...): Cache-First فوري
self.addEventListener('fetch', (e) => {
    const req = e.request;
    if (req.method !== 'GET') return;

    const urlStr = req.url;

    // 1. مكتبات CDN الثابتة والمصنّفة برقم إصدار (Firebase 10.8.1 / FontAwesome 6.4.0 / Google Fonts files)
    if (IMMUTABLE_CDN_PREFIXES.some((p) => urlStr.startsWith(p))) {
        e.respondWith(
            caches.open(CDN_CACHE_NAME).then((cache) =>
                cache.match(req).then((cached) => {
                    if (cached) return cached;
                    return fetch(req).then((res) => {
                        if (res && res.ok) {
                            cache.put(req, res.clone()).catch(() => {});
                        }
                        return res;
                    });
                })
            )
        );
        return;
    }

    const url = new URL(urlStr);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/')) return;

    // 2. التنقل الرئيسي (index.html): محاولة الشبكة السريعة (2.5 ثانية) ثم فتح النسخة المخبأة فوراً على الداتا البطيئة
    if (req.mode === 'navigate') {
        const shellKey = new Request('/');
        e.respondWith(
            caches.open(CACHE_NAME).then((cache) =>
                cache.match(shellKey).then((cached) => {
                    const networkFetch = fetch(req).then((res) => {
                        if (res && res.ok && (res.headers.get('content-type') || '').includes('text/html')) {
                            cache.put(shellKey, res.clone()).catch(() => {});
                        }
                        return res;
                    });

                    if (!cached) {
                        return networkFetch.catch(() => offlineHtmlResponse());
                    }

                    // إذا كانت لدينا نسخة مخبأة: ننتظر الشبكة بحد أقصى 2.5 ثانية فقط، وإلا نفتح فوراً ونحدّث بالخلفية
                    return new Promise((resolve) => {
                        let settled = false;
                        const finish = (res) => {
                            if (!settled) {
                                settled = true;
                                resolve(res);
                            }
                        };
                        const timer = setTimeout(() => finish(cached), 2500);
                        networkFetch.then((res) => {
                            clearTimeout(timer);
                            finish(res || cached);
                        }).catch(() => {
                            clearTimeout(timer);
                            finish(cached);
                        });
                    });
                })
            )
        );
        return;
    }

    // 3. الملفات الثابتة وملفات JS/CSS ذات الإصدار (?v=...): Cache-First فوري بدون إعادة تحميل كل مرة
    const isVersionedAsset = url.searchParams.has('v') && /\.(js|css)$/i.test(url.pathname);
    const isCoreStatic = OFFLINE_ASSETS.includes(url.pathname) ||
        url.pathname.startsWith('/icons/') ||
        url.pathname === '/avatar-male.jpg' ||
        url.pathname === '/avatar-female.jpg';

    if (isVersionedAsset || isCoreStatic) {
        e.respondWith(
            caches.open(CACHE_NAME).then((cache) =>
                cache.match(req).then((cached) => {
                    if (cached) return cached;
                    return fetch(req).then((res) => {
                        if (res && res.ok) {
                            cache.put(req, res.clone()).catch(() => {});
                            if (isVersionedAsset) pruneOldVersions(cache, urlStr);
                        }
                        return res;
                    });
                })
            )
        );
        return;
    }

    // 4. صور القنوات وبقية الصور المحلية: Stale-While-Revalidate
    if (url.pathname.startsWith('/channels/') || /\.(png|jpe?g|webp|svg)$/i.test(url.pathname)) {
        e.respondWith(
            caches.open(CACHE_NAME).then((cache) =>
                cache.match(req).then((cached) => {
                    const bgFetch = fetch(req).then((res) => {
                        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
                        return res;
                    }).catch(() => cached);
                    return cached || bgFetch;
                })
            )
        );
    }
});

// استقبال Push من الخادم حتى لو التطبيق مغلق
self.addEventListener('push', (e) => {
    let data = {};
    try { data = e.data.json(); } catch (_) { data = { title: 'مجتمعنا', body: e.data?.text() || 'لديك إشعار جديد' }; }

    const origin = self.location.origin;
    const iconUrl = (data.icon && /^https?:\/\//i.test(data.icon)) ? data.icon : (origin + '/icons/icon-192.png');
    const badgeUrl = origin + '/icons/badge-96.png';

    e.waitUntil(
        self.registration.showNotification(data.title || 'مجتمعنا', {
            body: data.body || 'لديك إشعار جديد',
            icon: iconUrl,
            badge: badgeUrl,
            image: data.image || undefined,
            tag: data.tag || ('mogtam3-' + Date.now()),
            renotify: true,
            silent: false,
            vibrate: [200, 100, 200],
            timestamp: Date.now(),
            data: { url: data.url || '/' }
        })
    );
});

// النقر على الإشعار يفتح التطبيق مباشرةً
self.addEventListener('notificationclick', (e) => {
    e.notification.close();
    const targetUrl = e.notification.data?.url || '/';
    e.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if ('focus' in client) {
                    if (targetUrl && targetUrl !== '/' && 'navigate' in client) {
                        client.navigate(targetUrl).catch(() => {});
                    }
                    return client.focus();
                }
            }
            if (clients.openWindow) return clients.openWindow(targetUrl);
        })
    );
});

// رسائل من الصفحة الرئيسية
self.addEventListener('message', (e) => {
    if (e.data?.type === 'SHOW_NOTIFICATION') {
        self.registration.showNotification(e.data.title || 'مجتمعنا', {
            body: e.data.body || '',
            icon: e.data.icon || '/icons/icon-192.png',
            tag: 'mogtam3-' + Date.now(),
            renotify: true,
            vibrate: [150, 50, 150],
            data: { url: e.data.url || '/' }
        });
    }
});
