// ============================================================
//  Service Worker — sw.js (مجتمعنا PWA)
//  يدعم العمل السريع، صفحة عدم الاتصال، وإشعارات Push بالخلفية
// ============================================================
const CACHE_NAME = 'mogtam3-shell-v1';
const OFFLINE_ASSETS = [
    '/manifest.json',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/logo-mark.png'
];

self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(OFFLINE_ASSETS).catch(() => {}))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// Network-first للموقع لضمان أحدث نسخة دائماً مع fallback آمن عند انقطاع الإنترنت
self.addEventListener('fetch', (e) => {
    const req = e.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    if (req.mode === 'navigate') {
        e.respondWith(
            fetch(req).catch(() => new Response(
                '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>مجتمعنا — لا يوجد اتصال</title><style>body{font-family:Cairo,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f8fafc;color:#0f172a;text-align:center;padding:20px}.box{background:#fff;padding:28px;border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.08);max-width:340px}button{margin-top:14px;background:#0B1F3A;color:#fff;border:0;padding:10px 22px;border-radius:999px;font-weight:700;cursor:pointer}</style></head><body><div class="box"><h2>لا يوجد اتصال بالإنترنت</h2><p>تحقق من اتصالك ثم أعد المحاولة.</p><button onclick="location.reload()">إعادة المحاولة</button></div></body></html>',
                { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            ))
        );
        return;
    }

    if (OFFLINE_ASSETS.includes(url.pathname)) {
        e.respondWith(
            caches.match(req).then((cached) => cached || fetch(req).then((res) => {
                if (res && res.ok) {
                    const clone = res.clone();
                    caches.open(CACHE_NAME).then((c) => c.put(req, clone));
                }
                return res;
            }))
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
