import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";

// ملاحظة أمنية: إعدادات Firebase للويب (apiKey وغيرها) ليست أسرارًا؛ الحماية الفعلية تأتي من
// Firebase Authentication + قواعد قاعدة البيانات (database.rules.json).
const app = initializeApp({
    apiKey: "AIzaSyAD5-oCqWmvrjKD24uSRNqqxoijQnsnqA4",
    authDomain: "mogtam3-1b98f.firebaseapp.com",
    projectId: "mogtam3-1b98f",
    storageBucket: "mogtam3-1b98f.firebasestorage.app",
    messagingSenderId: "948636671408",
    appId: "1:948636671408:web:501b87559ed12ff09a8a75",
    databaseURL: "https://mogtam3-1b98f-default-rtdb.firebaseio.com"
});

export const db = getDatabase(app);
export const auth = getAuth(app);

/**
 * يحوّل معرّف المستخدم (@handle) إلى بريد داخلي ثابت لاستخدامه مع Firebase Authentication.
 * نستخدم ترميز hex لبايتات UTF-8 حتى تعمل المعرّفات العربية وتبقى حالة الأحرف مميّزة
 * (Tarek ≠ tarek) كما كان النظام القديم.
 */
export function loginEmailFor(handle) {
    const bytes = new TextEncoder().encode(String(handle || '').trim());
    let hex = '';
    for (const b of bytes) hex += b.toString(16).padStart(2, '0');
    return `u${hex}@users.mogtam3.app`;
}
