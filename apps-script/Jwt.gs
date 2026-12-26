// נוצר אוטומטית מ-shared/jwt.js — לא לערוך כאן
/*
 * jwt.js — אימות מקומי של אסימון זהות של Google (RS256), בלי לפנות ל-Google בכל בקשה.
 * המפתחות הציבוריים של Google (JWKS) נטענים פעם בכמה שעות ונשמרים במטמון.
 * בודק: מבנה, אלגוריתם RS256 בלבד, מפתח קיים, חתימה (PKCS#1 v1.5 + SHA-256), למי הונפק (aud), מנפיק, תוקף, ומייל מאומת.
 * ב-Apps Script מועתק כ-Jwt.gs. עזרי בסיס (SHA-256, base64url) מוזרקים כדי שהקוד ירוץ גם ב-Node.
 */
var Jwt = (function () {
  'use strict';
  var ISS = { 'accounts.google.com': 1, 'https://accounts.google.com': 1 };
  // DigestInfo של SHA-256 לפי PKCS#1 v1.5
  var DI = [0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20];

  function fail(m) { var e = new Error(m); e.jwt = true; throw e; }
  function bytesToBig(b) { var h = '0x0'; for (var i = 0; i < b.length; i++) h += ((b[i] + 256) % 256).toString(16).padStart(2, '0'); return BigInt(h); }
  function modPow(base, exp, mod) {
    var r = BigInt(1); base %= mod;
    while (exp > BigInt(0)) { if (exp & BigInt(1)) r = r * base % mod; exp >>= BigInt(1); base = base * base % mod; }
    return r;
  }
  function bigToBytes(x, len) {
    var hex = x.toString(16); if (hex.length % 2) hex = '0' + hex;
    var out = []; for (var i = 0; i < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
    while (out.length < len) out.unshift(0);
    return out;
  }

  /**
   * token: מחרוזת JWT. opts: {aud, jwks:{keys:[{kid,n,e,kty}]}, nowSec, sha256(str)->bytes, b64url(str)->bytes, utf8(bytes)->str, skewSec}
   * מחזיר {email, name, sub} או זורק שגיאה.
   */
  function verify(token, opts) {
    if (typeof token !== 'string' || token.length > 4096) fail('אסימון לא תקין');
    var parts = token.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) fail('אסימון לא תקין');
    var header, payload;
    try { header = JSON.parse(opts.utf8(opts.b64url(parts[0]))); payload = JSON.parse(opts.utf8(opts.b64url(parts[1]))); } catch (e) { fail('אסימון לא קריא'); }
    if (header.alg !== 'RS256' || header.typ && header.typ !== 'JWT') fail('אלגוריתם לא נתמך');
    // בדיקות זולות לפני קריפטוגרפיה
    var now = opts.nowSec, skew = opts.skewSec || 60;
    if (!opts.aud || payload.aud !== opts.aud) fail('האסימון הונפק לאפליקציה אחרת');
    if (!ISS[payload.iss]) fail('מנפיק לא מוכר');
    if (!(+payload.exp > now - skew)) fail('פג תוקף ההתחברות');
    if (payload.iat && +payload.iat > now + 300) fail('זמן הנפקה לא תקין');
    if (payload.email_verified !== true && payload.email_verified !== 'true') fail('המייל לא מאומת ב-Google');
    if (!payload.email || String(payload.email).length > 254) fail('חסר מייל');
    var key = (opts.jwks && opts.jwks.keys || []).filter(function (k) { return k.kid === header.kid && k.kty === 'RSA'; })[0];
    if (!key) { var e = new Error('מפתח חתימה לא מוכר'); e.jwt = true; e.unknownKid = true; throw e; }
    var nB = opts.b64url(key.n), eB = opts.b64url(key.e), sB = opts.b64url(parts[2]);
    var k = nB.length;
    if (k < 256 || sB.length !== k) fail('חתימה לא תקינה');
    var n = bytesToBig(nB), em = bigToBytes(modPow(bytesToBig(sB), bytesToBig(eB), n), k);
    var hash = opts.sha256(parts[0] + '.' + parts[1]);
    // EM = 00 01 FF..FF 00 || DigestInfo || H
    var expectedLen = DI.length + 32;
    if (em[0] !== 0 || em[1] !== 1) fail('חתימה לא תקינה');
    var i = 2;
    for (; i < k - expectedLen - 1; i++) if (em[i] !== 0xff) fail('חתימה לא תקינה');
    if (em[i] !== 0) fail('חתימה לא תקינה');
    i++;
    for (var j = 0; j < DI.length; j++) if (em[i + j] !== DI[j]) fail('חתימה לא תקינה');
    i += DI.length;
    for (var h = 0; h < 32; h++) if (em[i + h] !== ((hash[h] + 256) % 256)) fail('חתימה לא תקינה');
    return { email: String(payload.email).toLowerCase().trim(), name: payload.name || payload.given_name || '', sub: payload.sub, exp: +payload.exp };
  }

  return { verify: verify };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Jwt;
