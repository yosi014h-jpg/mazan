// נוצר אוטומטית מ-shared/vapid.js — לא לערוך כאן
/*
 * vapid.js — חתימת ES256 (ECDSA על P-256 עם SHA-256) ומפתחות VAPID ל־Web Push, בלי ספריות.
 * Apps Script לא מספק ECDSA, ולכן המימוש כאן ב־BigInt. אותו קובץ רץ ב־Node (בדיקות) וב־Apps Script (Vapid.gs).
 * - nonce דטרמיניסטי לפי RFC 6979: החתימה לא תלויה במחולל אקראי.
 * - יצירת מפתח פרטי: מזרע אקראי שמוזרק מבחוץ (ב־Apps Script: כמה UUID אקראיים + זמן, מגובבים).
 * עזר מוזרק: sha256(bytes[]) -> bytes[] (מספרים 0..255).
 */
var Vapid = (function () {
  'use strict';
  var B = function (h) { return BigInt('0x' + h); };
  var P = B('ffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  var N = B('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  var CB = B('5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b');
  var GX = B('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296');
  var GY = B('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5');
  var ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), THREE = BigInt(3), FOUR = BigInt(4), EIGHT = BigInt(8);

  function mod(a, m) { var r = a % m; return r < ZERO ? r + m : r; }
  function inv(a, m) { // אוקלידס מורחב
    var t = ZERO, nt = ONE, r = m, nr = mod(a, m), q, tmp;
    while (nr !== ZERO) { q = r / nr; tmp = t - q * nt; t = nt; nt = tmp; tmp = r - q * nr; r = nr; nr = tmp; }
    if (r !== ONE) throw new Error('אין הופכי');
    return mod(t, m);
  }
  // ---------- נקודות בקואורדינטות יעקוביות ----------
  function dbl(p) {
    if (!p || p[1] === ZERO) return null;
    var X = p[0], Y = p[1], Z = p[2];
    var delta = Z * Z % P, gamma = Y * Y % P, beta = X * gamma % P;
    var alpha = THREE * mod(X - delta, P) * (X + delta) % P;
    var X3 = mod(alpha * alpha - EIGHT * beta, P);
    var Z3 = mod((Y + Z) * (Y + Z) - gamma - delta, P);
    var Y3 = mod(alpha * mod(FOUR * beta - X3, P) - EIGHT * (gamma * gamma % P), P);
    return [X3, Y3, Z3];
  }
  function addAffine(p, q) { // p יעקובי (או null), q אפיני [x,y]
    if (!p) return [q[0], q[1], ONE];
    var X1 = p[0], Y1 = p[1], Z1 = p[2];
    var Z1Z1 = Z1 * Z1 % P, U2 = q[0] * Z1Z1 % P, S2 = q[1] * Z1 % P * Z1Z1 % P;
    var H = mod(U2 - X1, P), r = mod(TWO * (S2 - Y1), P);
    if (H === ZERO) return r === ZERO ? dbl(p) : null;
    var HH = H * H % P, I = FOUR * HH % P, J = H * I % P, V = X1 * I % P;
    var X3 = mod(r * r - J - TWO * V, P);
    var Y3 = mod(r * mod(V - X3, P) - TWO * Y1 * J, P);
    var Z3 = mod((Z1 + H) * (Z1 + H) - Z1Z1 - HH, P);
    return [X3, Y3, Z3];
  }
  function toAffine(p) {
    if (!p) throw new Error('נקודה באינסוף');
    var zi = inv(p[2], P), zi2 = zi * zi % P;
    return [p[0] * zi2 % P, p[1] * zi2 % P * zi % P];
  }
  // חלון של 4 ביטים על נקודת הבסיס: 1G..15G מחושבים פעם אחת
  var TABLE = null;
  function table() {
    if (TABLE) return TABLE;
    TABLE = [null, [GX, GY]];
    var acc = [GX, GY, ONE];
    for (var i = 2; i < 16; i++) { acc = addAffine(acc, [GX, GY]); TABLE.push(toAffine(acc)); }
    return TABLE;
  }
  function mulG(k) {
    var t = table(), hex = k.toString(16).padStart(64, '0'), R = null;
    for (var i = 0; i < 64; i++) {
      if (R) { R = dbl(R); R = dbl(R); R = dbl(R); R = dbl(R); }
      var w = parseInt(hex[i], 16);
      if (w) R = addAffine(R, t[w]);
    }
    return toAffine(R);
  }
  function onCurve(x, y) { return mod(y * y - (x * x * x - THREE * x + CB), P) === ZERO; }

  // ---------- המרות ----------
  function toBig(b) { var h = ''; for (var i = 0; i < b.length; i++) h += ((b[i] + 256) % 256).toString(16).padStart(2, '0'); return h ? BigInt('0x' + h) : ZERO; }
  function toBytes(x, len) {
    var h = x.toString(16).padStart(len * 2, '0'), out = [];
    for (var i = 0; i < len * 2; i += 2) out.push(parseInt(h.substr(i, 2), 16));
    return out;
  }
  function utf8(s) { var out = [], e = unescape(encodeURIComponent(s)); for (var i = 0; i < e.length; i++) out.push(e.charCodeAt(i)); return out; }
  var A64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function b64u(bytes) {
    var s = '', i;
    for (i = 0; i + 2 < bytes.length; i += 3) { var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]; s += A64[n >> 18 & 63] + A64[n >> 12 & 63] + A64[n >> 6 & 63] + A64[n & 63]; }
    if (bytes.length - i === 1) { var a = bytes[i] << 16; s += A64[a >> 18 & 63] + A64[a >> 12 & 63]; }
    else if (bytes.length - i === 2) { var c = (bytes[i] << 16) | (bytes[i + 1] << 8); s += A64[c >> 18 & 63] + A64[c >> 12 & 63] + A64[c >> 6 & 63]; }
    return s;
  }
  function unb64u(s) {
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var v = A64.indexOf(s[i]); if (v < 0) throw new Error('base64url לא תקין');
      buf = (buf << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
    }
    return out;
  }

  // ---------- HMAC ו־RFC 6979 ----------
  function hmac(sha256, key, msg) {
    if (key.length > 64) key = sha256(key);
    var k = key.concat(new Array(64 - key.length).fill(0));
    var ip = k.map(function (b) { return b ^ 0x36; }), op = k.map(function (b) { return b ^ 0x5c; });
    return sha256(op.concat(sha256(ip.concat(msg))));
  }
  function rfc6979k(sha256, d, h1) {
    var x = toBytes(d, 32), h = toBytes(mod(toBig(h1), N), 32);
    var V = new Array(32).fill(1), K = new Array(32).fill(0);
    K = hmac(sha256, K, V.concat([0], x, h)); V = hmac(sha256, K, V);
    K = hmac(sha256, K, V.concat([1], x, h)); V = hmac(sha256, K, V);
    for (;;) {
      V = hmac(sha256, K, V);
      var k = toBig(V);
      if (k >= ONE && k < N) return k;
      K = hmac(sha256, K, V.concat([0])); V = hmac(sha256, K, V);
    }
  }

  // ---------- API ----------
  /** מפתח פרטי (32 בתים) מזרע אקראי של 32 בתים לפחות */
  function keyFromSeed(seedBytes, sha256) {
    if (!seedBytes || seedBytes.length < 32) throw new Error('זרע קצר מדי');
    var d = mod(toBig(sha256(seedBytes)), N - ONE) + ONE;
    return keyFromPrivate(toBytes(d, 32));
  }
  /** {privateKey: b64url 32 בתים, publicKey: b64url 65 בתים (0x04|X|Y)} */
  function keyFromPrivate(dBytes) {
    var d = toBig(dBytes);
    if (d <= ZERO || d >= N) throw new Error('מפתח פרטי לא תקין');
    var Q = mulG(d);
    return { privateKey: b64u(toBytes(d, 32)), publicKey: b64u([4].concat(toBytes(Q[0], 32), toBytes(Q[1], 32))) };
  }
  /** חתימה על הודעה (בתים). מחזיר 64 בתים r||s */
  function sign(msgBytes, privateKeyB64u, sha256) {
    var d = toBig(unb64u(privateKeyB64u)), h1 = sha256(msgBytes), z = toBig(h1);
    var k = rfc6979k(sha256, d, h1), R = mulG(k), r = mod(R[0], N);
    var s = mod(inv(k, N) * (z + r * d), N);
    if (r === ZERO || s === ZERO) throw new Error('חתימה לא תקינה — נסה שוב');
    return toBytes(r, 32).concat(toBytes(s, 32));
  }
  /** JWT חתום ES256 */
  function jwt(claims, privateKeyB64u, sha256) {
    var data = b64u(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' + b64u(utf8(JSON.stringify(claims)));
    return data + '.' + b64u(sign(utf8(data), privateKeyB64u, sha256));
  }
  /** כותרת Authorization ל־Web Push לפי RFC 8292 */
  function authHeader(endpoint, keys, subject, nowSec, sha256) {
    var origin = endpoint.match(/^(https:\/\/[^/]+)\//)[1];
    var t = jwt({ aud: origin, exp: nowSec + 12 * 3600, sub: subject }, keys.privateKey, sha256);
    return 'vapid t=' + t + ', k=' + keys.publicKey;
  }
  function publicKeyValid(pubB64u) {
    var b = unb64u(pubB64u);
    return b.length === 65 && b[0] === 4 && onCurve(toBig(b.slice(1, 33)), toBig(b.slice(33)));
  }

  return { keyFromSeed: keyFromSeed, keyFromPrivate: keyFromPrivate, sign: sign, jwt: jwt, authHeader: authHeader, publicKeyValid: publicKeyValid, b64u: b64u, unb64u: unb64u, utf8: utf8, _hmac: hmac, _k: rfc6979k };
})();
if (typeof module !== 'undefined') module.exports = Vapid;
