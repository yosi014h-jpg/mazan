/*
 * crypto.js — הצפנת קובץ גיבוי בסיסמה (WebCrypto): PBKDF2-SHA256 (310,000 סבבים) → AES-GCM 256.
 * הסיסמה לא נשמרת בשום מקום. בלי הסיסמה אי אפשר לפתוח את הקובץ — גם לא אנחנו.
 */
var BackupCrypto = (function () {
  'use strict';
  var ITER = 310000;
  var subtle = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto.subtle : null;

  function b64(bytes) { var s = ''; bytes = new Uint8Array(bytes); for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
  function unb64(s) { var bin = atob(s), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }

  function key(password, salt, iter) {
    return subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']).then(function (k) {
      return subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iter, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }

  /** אובייקט → מחרוזת JSON מוצפנת (מעטפה עם מלח ו-IV) */
  function encrypt(obj, password) {
    if (!subtle) return Promise.reject(new Error('הדפדפן לא תומך בהצפנה (נדרש חיבור מאובטח https)'));
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    return key(password, salt, ITER).then(function (k) {
      return subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(JSON.stringify(obj)));
    }).then(function (ct) {
      return JSON.stringify({ app: 'mazan', enc: 'AES-GCM-256', kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(ct) });
    });
  }

  function isEncrypted(o) { return o && o.app === 'mazan' && o.enc === 'AES-GCM-256' && o.data; }

  /** מעטפה מוצפנת → אובייקט. סיסמה שגויה = שגיאה ברורה */
  function decrypt(env, password) {
    if (!subtle) return Promise.reject(new Error('הדפדפן לא תומך בפענוח'));
    if (+env.iter < 100000 || +env.iter > 5000000) return Promise.reject(new Error('קובץ לא תקין'));
    return key(password, unb64(env.salt), +env.iter).then(function (k) {
      return subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, k, unb64(env.data));
    }).then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); }, function () { throw new Error('הסיסמה שגויה או שהקובץ פגום'); });
  }

  return { encrypt: encrypt, decrypt: decrypt, isEncrypted: isEncrypted, ITER: ITER };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BackupCrypto;
