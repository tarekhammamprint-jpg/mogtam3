import { ref, get, set, update, push, onValue, increment } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { db } from "./firebase-config.js";

const DEFAULT_AVATAR = "avatar-male.jpg";
const MAX_CHAT_IMAGES_BATCH = 10;
const escChat = v => String(v ?? '').replace(/[&<>\"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#039;'}[c]));
let chatUnsubscribe = null;
let chatTypingUnsubscribe = null;
let chatTypingTimer = null;

function roomWith(uid) { return [window.currentUser, uid].sort().join('_'); }
function userName(uid) { return window.getDisplayName ? window.getDisplayName(uid) : uid; }

// ── عارض ألبوم صور الرسائل الخاصة (بالتنقل والسحب والتحميل) ──
window._chatGalleryState = { urls: [], idx: 0 };
window.downloadCurrentChatImage = () => {
    const st = window._chatGalleryState;
    const cur = st?.urls?.[st.idx] || st?.urls?.[0];
    if (cur && typeof window.downloadMediaFile === 'function') {
        window.downloadMediaFile(cur, `mogtam3-chat-${Date.now()}`);
    }
};

window.openChatImageGallery = (urls, startIdx = 0) => {
    const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
    if (!list.length) return;
    window._chatGalleryState = { urls: list, idx: Math.max(0, Math.min(startIdx, list.length - 1)) };
    document.getElementById('chatImgLightbox')?.remove();
    const ov = document.createElement('div');
    ov.id = 'chatImgLightbox';
    ov.className = 'chat-img-lightbox';
    ov.innerHTML = `
        <div class="chat-lb-top">
            <span class="chat-lb-cnt" id="chatLbCnt"></span>
            <div class="chat-lb-acts">
                <button type="button" id="chatLbDownload" class="chat-lb-dl-btn" onclick="event.stopPropagation();window.downloadCurrentChatImage()" title="تحميل الصورة"><i class="fas fa-download"></i><span>تحميل</span></button>
                <a id="chatLbOpen" target="_blank" rel="noopener" title="فتح بالحجم الكامل"><i class="fas fa-external-link-alt"></i></a>
                <button type="button" onclick="window.closeChatImageGallery()" title="إغلاق"><i class="fas fa-times"></i></button>
            </div>
        </div>
        <div class="chat-lb-stage" id="chatLbStage">
            ${list.length > 1 ? `<button type="button" class="chat-lb-nav chat-lb-prev" onclick="event.stopPropagation();window.navChatImageGallery(-1)"><i class="fas fa-chevron-right"></i></button>` : ''}
            <img id="chatLbImg" src="" alt="صورة" onclick="event.stopPropagation()">
            ${list.length > 1 ? `<button type="button" class="chat-lb-nav chat-lb-next" onclick="event.stopPropagation();window.navChatImageGallery(1)"><i class="fas fa-chevron-left"></i></button>` : ''}
        </div>`;
    ov.onclick = (e) => { if (e.target === ov || e.target.id === 'chatLbStage') window.closeChatImageGallery(); };
    let sx = 0;
    ov.addEventListener('touchstart', e => { if (e.touches?.[0]) sx = e.touches[0].clientX; }, { passive: true });
    ov.addEventListener('touchend', e => {
        if (!e.changedTouches?.[0] || list.length <= 1) return;
        const dx = e.changedTouches[0].clientX - sx;
        if (Math.abs(dx) > 45) window.navChatImageGallery(dx > 0 ? -1 : 1);
    }, { passive: true });
    document.body.appendChild(ov);
    window._renderChatGalleryFrame();
};

window._renderChatGalleryFrame = () => {
    const st = window._chatGalleryState;
    const img = document.getElementById('chatLbImg');
    const cnt = document.getElementById('chatLbCnt');
    const open = document.getElementById('chatLbOpen');
    if (!img || !st.urls.length) return;
    const cur = st.urls[st.idx] || st.urls[0];
    img.src = cur;
    if (cnt) cnt.textContent = st.urls.length > 1 ? `${st.idx + 1} / ${st.urls.length}` : 'صورة';
    if (open) open.href = cur;
};

window.navChatImageGallery = (dir) => {
    const st = window._chatGalleryState;
    if (!st.urls.length) return;
    st.idx = (st.idx + dir + st.urls.length) % st.urls.length;
    window._renderChatGalleryFrame();
};

window.closeChatImageGallery = () => {
    document.getElementById('chatImgLightbox')?.remove();
};

// ── بناء شبكة صور الرسالة (صورة واحدة أو ألبوم صور متناسق) ──
window._chatAlbumsMap = window._chatAlbumsMap || {};
let _chatAlbumSeq = 0;
window.renderChatMediaImagesHTML = (m) => {
    const imgs = (Array.isArray(m?.images) && m.images.length > 0)
        ? m.images.filter(Boolean)
        : (m?.image ? [m.image] : []);
    if (!imgs.length) return '';
    const aid = 'ca_' + (++_chatAlbumSeq);
    window._chatAlbumsMap[aid] = imgs;
    if (imgs.length === 1) {
        return `<img src="${escChat(imgs[0])}" class="chat-media chat-single-img" alt="صورة" onclick="window.openChatImageGallery(window._chatAlbumsMap['${aid}'],0)">`;
    }
    const maxShow = 4;
    const extra = imgs.length - maxShow;
    const cls = imgs.length === 2 ? 'count-2' : (imgs.length === 3 ? 'count-3' : 'count-many');
    const cells = imgs.slice(0, maxShow).map((u, i) => {
        const moreOverlay = (i === maxShow - 1 && extra > 0) ? `<span class="chat-img-more">+${extra}</span>` : '';
        return `<div class="chat-img-cell" onclick="window.openChatImageGallery(window._chatAlbumsMap['${aid}'],${i})"><img src="${escChat(u)}" alt="صورة ${i + 1}" loading="lazy">${moreOverlay}</div>`;
    }).join('');
    return `<div class="chat-img-grid ${cls}">${cells}</div>`;
};

function touchConversation(uid, timestamp, pushBody) {
    if (!uid || !window.currentUser) return Promise.resolve();
    if (typeof window.sendMobilePush === 'function') {
        const body = pushBody || `أرسل ${userName(window.currentUser)} رسالة إليك`;
        window.sendMobilePush(uid, 'رسالة جديدة — مجتمعنا', body, '/#/messages', `chat-${window.currentUser}`);
    }
    return Promise.all([
        update(ref(db, `recentChats/${window.currentUser}`), {[uid]: timestamp}).catch(() => {}),
        update(ref(db, `recentChats/${uid}`), {[window.currentUser]: timestamp}).catch(() => {}),
        set(ref(db, `unreadChats/${uid}/${window.currentUser}`), increment(1)).catch(() => {})
    ]);
}

function renderFloatingMessages(snap, uid) {
    const box = document.getElementById('chatMessages'); if (!box) return;
    let html = '', unread = {}, mark = false;
    const online = !!window.allUsersData?.[uid]?.online;
    if (snap.exists()) snap.forEach(child => {
        const m = child.val() || {}, mine = m.sender === window.currentUser;
        if (!mine && !m.read) { unread[`${child.key}/read`] = true; mark = true; }
        const time = m.timestamp ? new Date(m.timestamp).toLocaleTimeString('ar-EG', {hour:'2-digit', minute:'2-digit'}) : '';
        let textPart = escChat(m.text || '');
        let mediaPart = window.renderChatMediaImagesHTML(m);
        if (m.video) mediaPart += `<video src="${escChat(m.video)}" class="chat-media" controls></video>`;
        const body = mediaPart ? `${mediaPart}${textPart ? `<div class="chat-media-caption">${textPart}</div>` : ''}` : textPart;
        const ticks = mine ? `<span class="chat-ticks">${m.read ? '✓✓' : (online ? '✓✓' : '✓')}</span>` : '';
        html += `<div class="chat-bubble-row ${mine ? 'mine' : 'theirs'}"><div class="chat-bubble">${body}<div class="chat-meta">${ticks}<span>${time}</span></div></div></div>`;
    });
    box.innerHTML = html || `<div class="chat-empty-state"><i class="fas fa-comments"></i><span>ابدأ المحادثة مع ${escChat(userName(uid))}</span></div>`;
    if (mark) update(ref(db, `chats/${roomWith(uid)}`), unread);
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}

window.openChat = (uid) => {
    if (!window.currentUser) return window.showRegisterModal?.();
    if (!uid || uid === window.currentUser) return;
    if (window.canMessageUser && !window.canMessageUser(uid)) {
        const dn = userName(uid);
        if (window.isEitherBlocked && window.isEitherBlocked(uid)) {
            return window.dlgAlert?.('لا يمكنك مراسلة هذا الحساب لأنه محظور ⚠️', 'warning', 'حساب محظور');
        }
        return window.dlgAlert?.(`هذا العضو (${dn}) يقبل الرسائل من <b>المتابعين المتبادلين فقط</b>.<br>قم بمتابعته وانتظر متابعته لك لبدء المحادثة.`, 'info', 'خصوصية الرسائل');
    }
    if (document.getElementById('messagesPageModal')?.classList.contains('show')) return window.openMessagesPageChat?.(uid);
    window.currentChatTarget = uid; window.isChatBoxVisible = true;
    const data = window.allUsersData?.[uid] || {};
    const box = document.getElementById('chatBox');
    document.getElementById('chatTargetName').textContent = userName(uid);
    document.getElementById('chatHeaderAvatar').src = data.profilePic || DEFAULT_AVATAR;
    box?.classList.add('show'); document.getElementById('floatingChat')?.style.setProperty('display','none');
    if (chatUnsubscribe) chatUnsubscribe();
    chatUnsubscribe = onValue(ref(db, `chats/${roomWith(uid)}`), snap => renderFloatingMessages(snap, uid));
    document.getElementById('chatInput')?.focus();
};
window.closeChat = (event) => { event?.stopPropagation(); window.isChatBoxVisible = false; document.getElementById('chatBox')?.classList.remove('show'); if (chatUnsubscribe) { chatUnsubscribe(); chatUnsubscribe = null; } };
window.minimizeChat = (event) => { event?.stopPropagation(); window.isChatBoxVisible = false; document.getElementById('chatBox')?.classList.remove('show'); const f = document.getElementById('floatingChat'); if (f) { f.style.display = 'flex'; const d = window.allUsersData?.[window.currentChatTarget] || {}; document.getElementById('floatingChatAvatar').src = d.profilePic || DEFAULT_AVATAR; } };
window.restoreChat = () => { if (window.currentChatTarget) window.openChat(window.currentChatTarget); };
window.handleChatInput = () => { const uid = window.currentChatTarget; if (!uid) return; const room = roomWith(uid); set(ref(db, `chats_typing/${room}/${window.currentUser}`), true); clearTimeout(chatTypingTimer); chatTypingTimer = setTimeout(() => set(ref(db, `chats_typing/${room}/${window.currentUser}`), false), 1500); };
window.sendMessage = () => { const input = document.getElementById('chatInput'), text = input?.value.trim(), uid = window.currentChatTarget; if (!text || !uid) return; const now = Date.now(), room = roomWith(uid); set(ref(db, `chats_typing/${room}/${window.currentUser}`), false); push(ref(db, `chats/${room}`), {sender:window.currentUser, text, timestamp:now, read:false}).then(() => { input.value=''; return touchConversation(uid, now, `${userName(window.currentUser)}: ${text.slice(0, 90)}`); }); };

// ── رفع وإرسال صورة واحدة أو عدة صور دفعة واحدة (مع مؤشر تقدّم حي) ──
window._uploadAndSendChatMedia = async (files, type, uid, containerId, inputId) => {
    if (!files?.length || !uid || !window.currentUser) return;
    if (type === 'video') {
        const f = files[0];
        if (f.size > 50 * 1024 * 1024) return window.dlgAlert?.('الفيديو كبير جدًا، الحد الأقصى 50 ميجابايت.', 'warning', 'الملف كبير');
        const box = document.getElementById(containerId);
        const statusEl = document.createElement('div');
        statusEl.className = 'chat-uploading-pill';
        statusEl.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري رفع الفيديو...';
        if (box) { box.appendChild(statusEl); box.scrollTop = box.scrollHeight; }
        let messageSent = false;
        try {
            const url = await window.uploadToCloudinary(f, 'video');
            const now = Date.now();
            const capInp = inputId ? document.getElementById(inputId) : null;
            const caption = capInp?.value?.trim() || '';
            const data = { sender: window.currentUser, video: url, timestamp: now, read: false };
            if (caption) data.text = caption;
            await push(ref(db, `chats/${roomWith(uid)}`), data);
            messageSent = true;
            if (capInp && caption) capInp.value = '';
            touchConversation(uid, now, `أرسل ${userName(window.currentUser)} فيديو 🎬`).catch(() => {});
        } catch (e) {
            console.error(e);
            if (!messageSent) window.dlgAlert?.('تعذر إرسال الفيديو، حاول مجدداً.', 'danger', 'خطأ');
        } finally {
            statusEl.remove();
        }
        return;
    }

    // صور متعددة (حتى 10 صور في الدفعة الواحدة)
    let imgFiles = files.filter(f => f && (f.type?.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name || '')));
    if (!imgFiles.length) return;
    if (imgFiles.length > MAX_CHAT_IMAGES_BATCH) {
        window.showToast?.('تنبيه', `سيتم إرسال أول ${MAX_CHAT_IMAGES_BATCH} صور فقط في الدفعة الواحدة`, 'icons/icon-192.png');
        imgFiles = imgFiles.slice(0, MAX_CHAT_IMAGES_BATCH);
    }

    const box = document.getElementById(containerId);
    const statusEl = document.createElement('div');
    statusEl.className = 'chat-uploading-pill';
    statusEl.innerHTML = `<i class="fas fa-spinner fa-spin"></i> جاري رفع الصور (1/${imgFiles.length})...`;
    if (box) { box.appendChild(statusEl); box.scrollTop = box.scrollHeight; }

    let messageSent = false;
    try {
        const uploadedUrls = [];
        for (let i = 0; i < imgFiles.length; i++) {
            statusEl.innerHTML = `<i class="fas fa-spinner fa-spin"></i> جاري رفع الصور (${i + 1}/${imgFiles.length})...`;
            try {
                const url = await window.uploadToCloudinary(imgFiles[i], 'image');
                if (url) uploadedUrls.push(url);
            } catch (uploadErr) {
                console.warn(`Image ${i + 1} upload failed:`, uploadErr);
            }
        }
        if (!uploadedUrls.length) throw new Error('لم يتم رفع أي صورة');
        const now = Date.now();
        const capInp = inputId ? document.getElementById(inputId) : null;
        const caption = capInp?.value?.trim() || '';
        const data = {
            sender: window.currentUser,
            image: uploadedUrls[0],
            timestamp: now,
            read: false
        };
        if (uploadedUrls.length > 1) data.images = uploadedUrls;
        if (caption) data.text = caption;
        await push(ref(db, `chats/${roomWith(uid)}`), data);
        messageSent = true;
        if (capInp && caption) capInp.value = '';
        const pushTxt = uploadedUrls.length > 1
            ? `أرسل ${userName(window.currentUser)} ${uploadedUrls.length} صور 📷`
            : `أرسل ${userName(window.currentUser)} صورة 📷`;
        touchConversation(uid, now, pushTxt).catch(() => {});
    } catch (e) {
        console.error('sendChatMedia error:', e);
        if (!messageSent) window.dlgAlert?.('تعذر إرسال الصور، حاول مجدداً.', 'danger', 'خطأ');
    } finally {
        statusEl.remove();
    }
};

window.sendChatMedia = async (event, type) => {
    const files = Array.from(event.target?.files || []);
    const uid = window.currentChatTarget;
    if (event.target) event.target.value = '';
    if (!files.length || !uid) return;
    await window._uploadAndSendChatMedia(files, type, uid, 'chatMessages', 'chatInput');
};

function startTypingListener() {
    if (chatTypingUnsubscribe || !window.currentUser) return;
    const check = () => { const uid = window.currentChatTarget; if (!uid) return; if (chatTypingUnsubscribe) chatTypingUnsubscribe(); chatTypingUnsubscribe = onValue(ref(db, `chats_typing/${roomWith(uid)}/${uid}`), s => { const el = document.getElementById('chatTypingStatus'); if (el) el.style.display = s.val() ? 'flex' : 'none'; }); };
    setInterval(check, 1000);
}
window.addEventListener('load', startTypingListener);
