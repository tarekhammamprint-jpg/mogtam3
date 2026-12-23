'use strict';

const crypto = require('crypto');
const admin = require('firebase-admin');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');

admin.initializeApp();
const db = admin.database();

const CPX_SECRET_KEY = defineSecret('CPX_SECRET_KEY');
const METERED_SECRET_KEY = defineSecret('METERED_SECRET_KEY');

const CPX_APP_ID = process.env.CPX_APP_ID || '35568';
const METERED_DOMAIN = process.env.METERED_DOMAIN || 'eslam.metered.live';
const REWARDS_USER_SHARE = Math.min(1, Math.max(0.1, Number(process.env.REWARDS_USER_SHARE || '0.70')));
const COMMUNITY_FEE_RATE = Math.min(0.5, Math.max(0, Number(process.env.COMMUNITY_FEE_RATE || '0.10')));

const r2 = (n) => Math.round((Number(n) || 0) * 100 + Number.EPSILON) / 100;
const safeKey = (s) => String(s ?? '').replace(/[.#$\[\]\/\s]/g, '_');

async function requireHandle(auth) {
  if (!auth || !auth.uid) {
    throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول أولاً.');
  }
  const snap = await db.ref(`uidNames/${auth.uid}`).once('value');
  if (!snap.exists()) {
    throw new HttpsError('permission-denied', 'لم يتم العثور على معرّف الحساب.');
  }
  return snap.val();
}

/* ───────────────── 1. CPX Research Offerwall (Signed Server-Side) ───────────────── */
exports.cpxOfferwall = onCall({ secrets: [CPX_SECRET_KEY], cors: true }, async (req) => {
  const handle = await requireHandle(req.auth);
  const secret = CPX_SECRET_KEY.value();
  if (!secret) throw new HttpsError('failed-precondition', 'CPX secret is not configured.');

  const secureHash = crypto.createHash('md5').update(`${handle}-${secret}`).digest('hex');
  const params = new URLSearchParams({
    app_id: CPX_APP_ID,
    ext_user_id: handle,
    secure_hash: secureHash,
    username: handle
  });
  return { url: `https://offers.cpx-research.com/index.php?${params.toString()}` };
});

/* ───────────────── 2. CPX Postback (Atomic Idempotency) ───────────────── */
exports.cpxPostback = onRequest({ secrets: [CPX_SECRET_KEY] }, async (req, res) => {
  try {
    const q = { ...req.query, ...(req.body || {}) };
    const status = String(q.status || '');
    const transId = safeKey(q.trans_id || '');
    const userId = String(q.user_id || '').trim();
    const amountLocal = Number(q.amount_local || 0);
    const receivedHash = String(q.hash || '').toLowerCase();

    if (!transId || !userId || !receivedHash) {
      return res.status(400).send('missing_params');
    }

    const secret = CPX_SECRET_KEY.value();
    const expectedHash = crypto.createHash('md5').update(`${transId}-${secret}`).digest('hex');
    if (receivedHash.length !== expectedHash.length ||
        !crypto.timingSafeEqual(Buffer.from(receivedHash), Buffer.from(expectedHash))) {
      return res.status(403).send('invalid_hash');
    }

    const userSnap = await db.ref(`users/${userId}`).once('value');
    if (!userSnap.exists()) return res.status(404).send('unknown_user');

    const points = Math.max(0, Math.round(amountLocal * REWARDS_USER_SHARE));
    const txRef = db.ref(`rewardTransactions/${transId}`);

    // Atomic idempotency check prevents duplicate/concurrent postback credits
    const txRes = await txRef.transaction((cur) => {
      if (status === '1') {
        if (cur !== null) return; // already processed
        return {
          transId,
          userId,
          status: 'confirmed',
          amountLocal,
          points,
          createdAt: Date.now()
        };
      }
      if (status === '2') {
        if (!cur || cur.status === 'reversed') return;
        return { ...cur, status: 'reversed', reversedAt: Date.now() };
      }
      return;
    });

    if (!txRes.committed) {
      return res.status(200).send('already_processed');
    }

    if (status === '1' && points > 0) {
      await db.ref(`users/${userId}/points`).transaction((cur) => (Number(cur) || 0) + points);
      await db.ref(`notifications/${userId}`).push({
        type: 'system',
        text: `🎉 تمت إضافة ${points} نقطة إلى حسابك من المكافآت!`,
        timestamp: Date.now(),
        read: false
      });
    } else if (status === '2') {
      const prevPoints = Number(txRes.snapshot.val()?.points || points);
      if (prevPoints > 0) {
        await db.ref(`users/${userId}/points`).transaction((cur) => Math.max(0, (Number(cur) || 0) - prevPoints));
      }
    }

    return res.status(200).send('ok');
  } catch (err) {
    console.error('cpxPostback error:', err);
    return res.status(500).send('error');
  }
});

/* ───────────────── 3. Metered Video Room Creation (Server-Side) ───────────────── */
exports.createMeteredRoom = onCall({ secrets: [METERED_SECRET_KEY], cors: true }, async (req) => {
  const handle = await requireHandle(req.auth);
  const commId = String(req.data?.commId || '').trim();
  if (!commId) throw new HttpsError('invalid-argument', 'معرّف المجتمع مطلوب.');

  const commSnap = await db.ref(`communities/${commId}`).once('value');
  if (!commSnap.exists()) throw new HttpsError('not-found', 'المجتمع غير موجود.');
  const comm = commSnap.val();
  const isMember = comm.admin === handle || !!(comm.members && comm.members[handle]) || req.auth.token.admin === true;
  if (!isMember) {
    throw new HttpsError('permission-denied', 'يجب أن تكون عضوًا في المجتمع لبدء مكالمة فيديو.');
  }

  const secretKey = METERED_SECRET_KEY.value();
  if (!secretKey) throw new HttpsError('failed-precondition', 'Metered key is not configured.');

  const roomName = `mogtam3-${safeKey(commId).slice(0, 24)}-${Date.now().toString(36)}`;
  const resp = await fetch(`https://${METERED_DOMAIN}/api/v1/room?secretKey=${encodeURIComponent(secretKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomName, autoJoin: true, maxParticipants: 50 })
  });
  if (!resp.ok) {
    throw new HttpsError('internal', 'تعذر إنشاء غرفة الفيديو حاليًا.');
  }
  const data = await resp.json();
  return { roomName: data.roomName || roomName, roomUrl: `https://${METERED_DOMAIN}/${data.roomName || roomName}` };
});

/* ───────────────── 4. Paid Community Subscription Approval (Atomic Server-Side) ───────────────── */
exports.approvePaidSubscription = onCall({ cors: true }, async (req) => {
  const actor = await requireHandle(req.auth);
  const commId = String(req.data?.commId || '').trim();
  const memberId = String(req.data?.memberId || '').trim();
  if (!commId || !memberId) throw new HttpsError('invalid-argument', 'بيانات غير مكتملة.');

  const commSnap = await db.ref(`communities/${commId}`).once('value');
  if (!commSnap.exists()) throw new HttpsError('not-found', 'المجتمع غير موجود.');
  const comm = commSnap.val();
  if (comm.admin !== actor && req.auth.token.admin !== true) {
    throw new HttpsError('permission-denied', 'ليست لديك صلاحية قبول الاشتراكات لهذا المجتمع.');
  }

  const reqRef = db.ref(`communities/${commId}/requests/${memberId}`);
  const reqSnap = await reqRef.once('value');
  if (!reqSnap.exists()) throw new HttpsError('not-found', 'الطلب غير موجود أو تمت معالجته.');
  const subReq = reqSnap.val();

  const amount = r2(subReq.amount);
  const currency = subReq.currency || 'EGP';
  const now = Date.now();

  if (amount > 0) {
    const holdKey = subReq.holdLedgerId;
    if (!holdKey) throw new HttpsError('failed-precondition', 'لا يوجد حجز مالي مرتبط بهذا الطلب.');
    const holdTx = await db.ref(`wallets/${memberId}/ledger/${holdKey}`).transaction((cur) => {
      if (!cur || cur.status !== 'held') return;
      return { ...cur, status: 'confirmed', confirmedAt: now, paymentStatus: 'paid' };
    });
    if (!holdTx.committed) {
      throw new HttpsError('failed-precondition', 'المبلغ المحجوز لهذا الطلب لم يعد متاحًا.');
    }

    const fee = r2(amount * COMMUNITY_FEE_RATE);
    const net = r2(amount - fee);
    const incomeKey = `subinc_${safeKey(commId)}_${safeKey(memberId)}_${subReq.createdAt || now}`;

    await db.ref(`wallets/${comm.admin}/ledger/${incomeKey}`).transaction((cur) => {
      if (cur !== null) return;
      return {
        amount: net,
        currency,
        direction: 'credit',
        bucket: 'earnings',
        status: 'confirmed',
        kind: 'subscription_income',
        title: `اشتراك عضو في ${comm.name || 'مجتمعك'}`,
        communityId: commId,
        memberId,
        gross: amount,
        fee,
        createdAt: now
      };
    });

    if (fee > 0) {
      await db.ref(`platformLedger/${incomeKey}`).set({ amount: fee, currency, communityId: commId, memberId, createdAt: now });
    }
  }

  await db.ref().update({
    [`communities/${commId}/members/${memberId}`]: true,
    [`communities/${commId}/requests/${memberId}`]: null,
    [`communitySubscriptionHistory/${commId}/${memberId}`]: {
      ...subReq,
      status: 'approved',
      approvedBy: actor,
      approvedAt: now,
      paymentStatus: amount > 0 ? 'paid' : 'free'
    }
  });

  return { ok: true, amount, currency };
});
