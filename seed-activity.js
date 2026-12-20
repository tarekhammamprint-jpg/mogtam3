/**
 * seed-activity.js
 * طبقة محاكاة وتفاعل للحسابات التجريبية (20 حساب: 80% إناث، 20% ذكور)
 * جاهزة للربط مع Firestore أو Realtime DB في منصة مجتمعنا.
 */

const SEED_CONFIG = {
  ALLOW_REAL_FOLLOW_REQUESTS: false, // غيّرها إلى true فقط عند الرغبة في إرسال طلبات محدودة لحسابات حقيقية
  MAX_REAL_REQUESTS_PER_RUN: 3,
  MIN_DELAY_MS: 1500,
  MAX_DELAY_MS: 4500,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

function pickSample(arr, count, excludeId) {
  const pool = arr.filter((x) => x.id !== excludeId);
  return pool.sort(() => Math.random() - 0.5).slice(0, count);
}

/**
 * تشغيل شبكة المتابعة والتفاعل المتبادل بين الحسابات
 * @param {Array} accounts - مصفوفة الحسابات من seed-accounts.json
 * @param {Object} dbAdapter - كائن يحتوي على الدوال: sendFollowRequest, addReaction, createPost
 * @param {Array<string>} realUserIds - قائمة معرفات الحسابات الحقيقية (اختياري)
 */
async function simulateSeedNetwork(accounts, dbAdapter, realUserIds = []) {
  for (const acc of accounts) {
    // 1. متابعة وتفاعل متبادل بين حسابات البذور
    const peers = pickSample(accounts, rand(2, 4), acc.id);
    for (const peer of peers) {
      if (typeof dbAdapter.sendFollowRequest === 'function') {
        await dbAdapter.sendFollowRequest(acc.id, peer.id, { status: 'accepted', isSeed: true });
      }
      if (typeof dbAdapter.addReaction === 'function') {
        await dbAdapter.addReaction(acc.id, peer.id, { type: 'like', isSeed: true });
      }
      await sleep(rand(SEED_CONFIG.MIN_DELAY_MS, SEED_CONFIG.MAX_DELAY_MS));
    }

    // 2. طلبات متابعة محدودة جداً للأعضاء الحقيقيين (معطلة افتراضياً لحماية السمعة)
    if (SEED_CONFIG.ALLOW_REAL_FOLLOW_REQUESTS && realUserIds.length > 0 && typeof dbAdapter.sendFollowRequest === 'function') {
      const targets = pickSample(
        realUserIds.map((id) => ({ id })),
        Math.min(SEED_CONFIG.MAX_REAL_REQUESTS_PER_RUN, realUserIds.length),
        acc.id
      );
      for (const target of targets) {
        await dbAdapter.sendFollowRequest(acc.id, target.id, { status: 'pending', isSeed: true });
        await sleep(rand(SEED_CONFIG.MIN_DELAY_MS, SEED_CONFIG.MAX_DELAY_MS));
      }
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SEED_CONFIG, simulateSeedNetwork };
} else if (typeof window !== 'undefined') {
  window.Mogtam3SeedActivity = { SEED_CONFIG, simulateSeedNetwork };
}
