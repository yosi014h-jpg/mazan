/*
 * ספייק Web Push: חתימת ES256 מול וקטור בדיקה ידוע ומול Node crypto, ו־PushCore (מנויים, אסימון מכשיר, הרשאות, פרטיות).
 * הרצה: node tests/push.test.js
 */
'use strict';
var crypto = require('crypto');
var V = require('../shared/vapid.js'), PC = require('../shared/push-core.js'), Core = require('../shared/server-core.js'), S = require('../app/js/schema.js');
var G = require('./fake-gas.js');
(function () { var _h = Core.handle; Core.handle = function (req, ctx) { if (req && req.api === undefined) req.api = S.API_VERSION; return _h(req, ctx); }; })();

var passed = 0, failed = 0;
function t(name, fn) { try { fn(); passed++; console.log('✓ ' + name); } catch (e) { failed++; console.log('✗ ' + name + '\n    ' + (e && e.stack || e)); } }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ': ציפיתי ' + JSON.stringify(b) + ', קיבלתי ' + JSON.stringify(a)); }
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); }
var sha = function (b) { return Array.from(crypto.createHash('sha256').update(Buffer.from(b)).digest()); };
var hex = function (b) { return Buffer.from(b).toString('hex').toUpperCase(); };
function nodeKey(pubB64u) {
  var b = Buffer.from(V.unb64u(pubB64u));
  return crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b.slice(1, 33).toString('base64url'), y: b.slice(33).toString('base64url') }, format: 'jwk' });
}
function nodeVerifyJwt(token, pubB64u) {
  var p = token.split('.');
  return crypto.verify('sha256', Buffer.from(p[0] + '.' + p[1]), { key: nodeKey(pubB64u), dsaEncoding: 'ieee-p1363' }, Buffer.from(p[2], 'base64url'));
}
var FCM = 'https://fcm.googleapis.com/fcm/send/dA1b2C3d4E5f6G7h8I9j:APA91bHk-abcdefghijklmnopqrstuvwxyz_0123456789';

// ---------------------------------------------------------------- ES256
t('RFC 6979 נספח A.2.5 (P-256, SHA-256, "sample"): מפתח ציבורי, r ו־s זהים בדיוק', function () {
  var kp = V.keyFromPrivate(Array.from(Buffer.from('C9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721', 'hex')));
  var pub = V.unb64u(kp.publicKey);
  eq(hex(pub.slice(1, 33)), '60FED4BA255A9D31C961EB74C6356D68C049B8923B61FA6CE669622E60F29FB6', 'Ux');
  eq(hex(pub.slice(33)), '7903FE1008B8BC99A41AE9E95628BC64F2F1B20C2D7E9F5177A3C294D4462299', 'Uy');
  var sig = V.sign(V.utf8('sample'), kp.privateKey, sha);
  eq(hex(sig.slice(0, 32)), 'EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716', 'r');
  eq(hex(sig.slice(32)), 'F7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8', 's');
});

t('200 מפתחות והודעות אקראיים: Node crypto מאמת כל חתימה, ודוחה חתימה ששונתה', function () {
  for (var i = 0; i < 200; i++) {
    var kp = V.keyFromSeed(Array.from(crypto.randomBytes(40)), sha);
    ok(V.publicKeyValid(kp.publicKey), 'מפתח על העקומה');
    var msg = Array.from(crypto.randomBytes(1 + (i % 97)));
    var sig = V.sign(msg, kp.privateKey, sha);
    ok(crypto.verify('sha256', Buffer.from(msg), { key: nodeKey(kp.publicKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig)), 'אימות ' + i);
    if (i % 20 === 0) { sig[5] ^= 1; ok(!crypto.verify('sha256', Buffer.from(msg), { key: nodeKey(kp.publicKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig)), 'שינוי נדחה'); }
  }
});

t('כותרת VAPID לפי RFC 8292: aud = מקור השירות, תוקף ≤ 24 שעות, k = המפתח הציבורי, וחתימה תקפה', function () {
  var kp = V.keyFromSeed(Array.from(crypto.randomBytes(40)), sha), now = 1797580000;
  var h = V.authHeader(FCM, kp, 'mailto:owner@x.com', now, sha);
  var m = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(h);
  ok(m, h);
  eq(m[2], kp.publicKey);
  var p = m[1].split('.');
  eq(JSON.parse(Buffer.from(p[0], 'base64url')), { typ: 'JWT', alg: 'ES256' });
  var c = JSON.parse(Buffer.from(p[1], 'base64url'));
  eq([c.aud, c.sub], ['https://fcm.googleapis.com', 'mailto:owner@x.com']);
  ok(c.exp > now && c.exp - now <= 86400, 'תוקף');
  ok(nodeVerifyJwt(m[1], kp.publicKey), 'Node מאמת את ה־JWT');
});

t('קלט לא תקין: מפתח פרטי 0 או ≥ n, זרע קצר, base64url פגום', function () {
  var bad = [function () { V.keyFromPrivate(new Array(32).fill(0)); }, function () { V.keyFromPrivate(new Array(32).fill(255)); }, function () { V.keyFromSeed([1, 2, 3], sha); }, function () { V.unb64u('a+b/'); }];
  bad.forEach(function (f, i) { var threw = false; try { f(); } catch (e) { threw = true; } ok(threw, 'מקרה ' + i); });
  ok(!V.publicKeyValid(V.b64u([4].concat(new Array(64).fill(1)))), 'נקודה לא על העקומה');
});

// ---------------------------------------------------------------- PushCore
function hh() {
  var ctx = Core.memoryContext({ ownerEmail: 'y@x.com' });
  var r = Core.handle({ action: 'createHousehold', idToken: 'test:y@x.com', name: 'בית' }, ctx);
  ctx.hid = r.household.householdId;
  return ctx;
}
function call(ctx, email, p) { p.idToken = 'test:' + email; p.householdId = p.householdId || ctx.hid; return Core.handle(p, ctx); }
function addMember(ctx, email, role) {
  var inv = call(ctx, 'y@x.com', { action: 'invite', email: email, role: role || 'member' });
  ok(inv.ok, JSON.stringify(inv));
  var a = Core.handle({ action: 'acceptInvite', idToken: 'test:' + email, token: inv.token }, ctx);
  ok(a.ok, JSON.stringify(a));
}
function sub(ctx, email, dev, endpoint) { return call(ctx, email, { action: 'pushSubscribe', deviceId: dev || 'device-0001', endpoint: endpoint || FCM }); }

t('הרשמה: רק שירות Push מוכר ב־HTTPS; מזהה מכשיר תקין; האסימון לא נשמר בשרת — רק גיבוב', function () {
  var ctx = hh();
  ['http://fcm.googleapis.com/fcm/send/abcdefghijklmnopqrstuvwxyz', 'https://evil.example/fcm/send/abcdefghijklmnopqrstuvwxyz', 'https://fcm.googleapis.com.evil.example/fcm/send/abcdefghijklmnopqrstuv',
    'https://fcm.googleapis.com/fcm/send/../../redirect?u=https://evil', 'javascript:alert(1)', 'https://fcm.googleapis.com/fcm/send/short'].forEach(function (u) {
    var r = sub(ctx, 'y@x.com', 'device-0001', u); eq([r.ok, r.errorCode], [false, 'push_endpoint'], u);
  });
  eq(sub(ctx, 'y@x.com', 'x"><img', FCM).code, 400, 'מזהה מכשיר');
  var r = sub(ctx, 'y@x.com');
  ok(r.ok && /^[A-Za-z0-9_-]{40,}$/.test(r.deviceToken) && V.publicKeyValid(r.publicKey), JSON.stringify(r));
  var stored = JSON.stringify(ctx.push.devices());
  ok(stored.indexOf(r.deviceToken) < 0 && stored.indexOf(ctx.hash(r.deviceToken)) >= 0, 'רק גיבוב');
  eq(ctx.push.keys().publicKey, r.publicKey);
});

t('התראת בדיקה: "דפיקה" ריקה עם כותרות VAPID תקפות; המכשיר מושך את התוכן עם האסימון שלו, פעם אחת', function () {
  var ctx = hh(), s = sub(ctx, 'y@x.com');
  var r = call(ctx, 'y@x.com', { action: 'pushTest', deviceId: 'device-0001' });
  ok(r.ok && r.push.ok && r.push.code === 201, JSON.stringify(r));
  var sent = ctx.push.sent[0];
  eq(sent.endpoint, FCM);
  eq([sent.headers.TTL, sent.headers.Urgency], ['3600', 'high']);
  ok(!('body' in sent) && !('payload' in sent), 'אין תוכן ב־Push');
  ok(nodeVerifyJwt(/t=([^,]+)/.exec(sent.headers.Authorization)[1], s.publicKey), 'חתימה תקפה');
  var p1 = Core.handleDevice({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION }, ctx);
  ok(p1.ok && p1.items.length === 1 && p1.items[0].title === 'התראת בדיקה ממאזן' && p1.items[0].url === '#sync', JSON.stringify(p1));
  eq(Core.handleDevice({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION }, ctx).items, [], 'התור התרוקן');
});

t('מסך נעילה: בלי פרטים כברירת מחדל — נאכף בשרת; עם הסכמה מפורשת למכשיר — מוצגים', function () {
  var ctx = hh(), s = sub(ctx, 'y@x.com');
  var d = ctx.push.devices()[0];
  PC.enqueue(d, { id: 'n1', title: 'חיוב גדול מחר', body: 'פתח לפרטים', detail: 'ויזה 3,250 ₪ מחר', url: '#home', at: ctx.now() }, ctx);
  var it = Core.handleDevice({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION }, ctx).items[0];
  eq(it.body, 'פתח לפרטים'); ok(JSON.stringify(it).indexOf('3,250') < 0, 'אין סכום');
  var s2 = call(ctx, 'y@x.com', { action: 'pushSubscribe', deviceId: 'device-0001', endpoint: FCM, showAmounts: true });
  PC.enqueue(ctx.push.devices()[0], { id: 'n2', title: 'חיוב גדול מחר', body: 'פתח לפרטים', detail: 'ויזה 3,250 ₪ מחר', url: 'javascript:x', at: ctx.now() }, ctx);
  var it2 = Core.handleDevice({ action: 'notifPull', deviceToken: s2.deviceToken, api: S.API_VERSION }, ctx).items[0];
  eq([it2.body, it2.url], ['ויזה 3,250 ₪ מחר', '#home'], 'פרטים בהסכמה; קישור לא תקין → מסך הבית');
  eq(Core.handleDevice({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION }, ctx).code, 401, 'הרשמה מחדש מחליפה את האסימון הישן');
});

t('אסימון מכשיר שגוי / מנוחש / פג תוקף → 401 בלי שום נתון', function () {
  var now = Date.parse('2026-12-18T10:00:00Z');
  var ctx = Core.memoryContext({ ownerEmail: 'y@x.com', clock: function () { return new Date(now).toISOString(); } });
  ctx.hid = Core.handle({ action: 'createHousehold', idToken: 'test:y@x.com', name: 'בית', api: 2 }, ctx).household.householdId;
  var s = sub(ctx, 'y@x.com');
  [undefined, '', 'short', 'x'.repeat(64), s.deviceToken.slice(0, -1) + (s.deviceToken.slice(-1) === 'a' ? 'b' : 'a')].forEach(function (tok) {
    var r = Core.handleDevice({ action: 'notifPull', deviceToken: tok, api: S.API_VERSION }, ctx);
    eq([r.ok, r.code], [false, 401], String(tok)); ok(!r.items);
  });
  now += 91 * 864e5;
  var r = Core.handleDevice({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION }, ctx);
  eq([r.code, r.errorCode], [401, 'device_expired']);
  eq(ctx.push.devices().length, 0, 'מכשיר שפג נמחק');
});

t('חבר שהוסר: המנויים והאסימונים שלו נמחקים מיד, והתראה לא נמשכת', function () {
  var ctx = hh();
  addMember(ctx, 'n@x.com');
  var s = sub(ctx, 'n@x.com', 'device-ruti');
  PC.enqueue(ctx.push.devices()[0], { id: 'q', title: 'x', body: 'y', at: ctx.now() }, ctx);
  var mid = call(ctx, 'y@x.com', { action: 'members' }).members.filter(function (m) { return m.email === 'n@x.com'; })[0].id;
  ok(call(ctx, 'y@x.com', { action: 'removeMember', memberId: mid }).ok);
  eq(ctx.push.devices().length, 0);
  eq(Core.handleDevice({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION }, ctx).code, 401);
  eq(call(ctx, 'n@x.com', { action: 'pushTest', deviceId: 'device-ruti' }).code, 403, 'גם שליחת בדיקה נחסמת');
});

t('משק בית אחר לא יכול לשלוח או למשוך: מנוי/אסימון ממשק בית A לא קיים ב־B, וזר לא יכול להירשם', function () {
  var A = hh(), B = hh();
  var sA = sub(A, 'y@x.com');
  eq(Core.handleDevice({ action: 'notifPull', deviceToken: sA.deviceToken, api: S.API_VERSION }, B).code, 401, 'אסימון של A מול B');
  eq(sub(A, 'stranger@x.com').code, 403, 'זר לא נרשם');
  eq(call(A, 'stranger@x.com', { action: 'pushTest', deviceId: 'device-0001' }).code, 403, 'זר לא שולח');
  eq(call(A, 'y@x.com', { action: 'pushTest', deviceId: 'device-9999' }).errorCode, 'push_not_subscribed', 'רק למכשיר שלי');
});

t('בדיקה לכל המכשירים שלי (מהמחשב לטלפון סגור): כל מכשיר מקבל דפיקה ופריט משלו; מכשירים של אחרים לא', function () {
  var ctx = hh(); addMember(ctx, 'n@x.com');
  var a = sub(ctx, 'y@x.com', 'device-phone', FCM + 'phone'), b = sub(ctx, 'y@x.com', 'device-pc01', FCM + 'pc'), c = sub(ctx, 'n@x.com', 'device-ruti', FCM + 'ruti');
  var r = call(ctx, 'y@x.com', { action: 'pushTest', deviceId: 'device-pc01', allMine: true });
  eq(r.all.map(function (x) { return x.deviceId; }).sort(), ['device-pc01', 'device-phone']);
  eq(ctx.push.sent.map(function (s) { return s.endpoint; }).sort(), [FCM + 'pc', FCM + 'phone']);
  [a, b].forEach(function (s) { eq(Core.handleDevice({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION }, ctx).items.length, 1); });
  eq(Core.handleDevice({ action: 'notifPull', deviceToken: c.deviceToken, api: S.API_VERSION }, ctx).items.length, 0, 'רותי לא קיבלה');
});

t('תשובות שירות ה־Push: 404/410 מוחקים מנוי; 500 נשמר עם סיבה גלויה בסטטוס', function () {
  var ctx = hh(); sub(ctx, 'y@x.com');
  ctx.push.sendCode = 500;
  var r = call(ctx, 'y@x.com', { action: 'pushTest', deviceId: 'device-0001' });
  ok(r.ok && !r.push.ok && r.push.code === 500);
  var st = call(ctx, 'y@x.com', { action: 'pushStatus', deviceId: 'device-0001' });
  ok(st.devices[0].fails === 1 && /500/.test(st.devices[0].lastError) && st.devices[0].thisDevice, JSON.stringify(st));
  ctx.push.sendCode = 410;
  r = call(ctx, 'y@x.com', { action: 'pushTest', deviceId: 'device-0001' });
  ok(r.push.removed && ctx.push.devices().length === 0, 'נמחק');
});

t('החלפת מפתח: רק הבעלים; כל המנויים מבוטלים והמפתח חדש', function () {
  var ctx = hh(); addMember(ctx, 'm@x.com', 'manager');
  var s = sub(ctx, 'y@x.com'); sub(ctx, 'm@x.com', 'device-m001');
  eq(call(ctx, 'm@x.com', { action: 'pushRotate' }).code, 403, 'מנהל לא');
  var r = call(ctx, 'y@x.com', { action: 'pushRotate' });
  ok(r.ok && r.publicKey !== s.publicKey && ctx.push.devices().length === 0);
  eq(call(ctx, 'y@x.com', { action: 'pushSubscribe', deviceId: 'device-0001', endpoint: FCM, publicKey: s.publicKey }).errorCode, 'push_key_changed', 'מכשיר עם מפתח ישן מתבקש להירשם מחדש');
});

t('מחיקת משק הבית מבטלת את כל המנויים; הגבלות: 5 מכשירים למשתמש, 20 בדיקות בשעה', function () {
  var ctx = hh();
  for (var i = 1; i <= 5; i++) ok(sub(ctx, 'y@x.com', 'device-000' + i, FCM + i).ok);
  eq(sub(ctx, 'y@x.com', 'device-0006', FCM + 6).code, 429);
  for (var j = 0; j < 20; j++) call(ctx, 'y@x.com', { action: 'pushTest', deviceId: 'device-0001' });
  eq(call(ctx, 'y@x.com', { action: 'pushTest', deviceId: 'device-0001' }).code, 429);
  ok(call(ctx, 'y@x.com', { action: 'deleteHousehold', confirmName: 'בית' }).ok);
  eq(ctx.push.devices().length, 0);
});

// ---------------------------------------------------------------- Apps Script
t('Apps Script: אותה חתימה בדיוק כמו ב־Node (SHA-256 של Utilities), הרשמה → בדיקה → "דפיקה" ל־FCM → משיכה בלי אסימון Google', function () {
  var srv = G.createGasServer({ ownerEmail: 'dani@x.com' });
  var c = srv.context;
  var gasSig = c.Vapid.sign(c.Vapid.utf8('sample'), V.keyFromPrivate(Array.from(Buffer.from('C9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721', 'hex'))).privateKey, c.pushContext_().sha256);
  eq(hex(gasSig.slice(0, 32)), 'EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716', 'r ב־Apps Script');
  var h = srv.post({ action: 'createHousehold', idToken: 'test:dani@x.com', name: 'בית' });
  var s = srv.post({ action: 'pushSubscribe', idToken: 'test:dani@x.com', householdId: h.household.householdId, deviceId: 'device-0001', endpoint: FCM });
  ok(s.ok, JSON.stringify(s));
  ok(srv.props.VAPID && JSON.parse(srv.props.VAPID).publicKey === s.publicKey, 'מפתח ב־Script Properties');
  var tst = srv.post({ action: 'pushTest', idToken: 'test:dani@x.com', householdId: h.household.householdId, deviceId: 'device-0001' });
  ok(tst.ok && tst.push.ok, JSON.stringify(tst));
  eq(srv.pushSent.length, 1);
  var prm = srv.pushSent[0].params;
  eq([prm.method, prm.followRedirects, prm.payload, prm.headers.Urgency], ['post', false, '', 'high']);
  ok(nodeVerifyJwt(/t=([^,]+)/.exec(prm.headers.Authorization)[1], s.publicKey), 'Node מאמת חתימה מ־Apps Script');
  srv.resetStats();
  var pull = srv.post({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION });
  ok(pull.ok && pull.items.length === 1, JSON.stringify(pull));
  eq(srv.counters.urlFetch, 0, 'בלי פנייה ל־Google לאימות');
  var bad = srv.post({ action: 'notifPull', deviceToken: 'z'.repeat(64), api: S.API_VERSION });
  eq(bad.code, 401);
});

t('Apps Script: 40 מכשירים עם כתובות ארוכות נשמרים בכמה מאפיינים (מגבלת 9KB) ונקראים שלמים', function () {
  var srv = G.createGasServer({ ownerEmail: 'dani@x.com' }), pc = srv.context.pushContext_();
  var list = []; for (var i = 0; i < 40; i++) list.push({ h: 'h' + i, email: 'u' + (i % 8) + '@x.com', deviceId: 'device-' + i, endpoint: FCM + 'x'.repeat(300) + i, created: 'c', exp: 'e' });
  pc.saveDevices(list);
  ok(+srv.props.PUSH_DEVICES_N > 1, 'כמה חלקים');
  eq(pc.devices(), list);
  pc.saveDevices(list.slice(0, 1));
  eq(srv.props.PUSH_DEVICES_N, '1'); ok(!srv.props.PUSH_DEVICES_1, 'חלקים ישנים נמחקו');
});

t('בדיקה עצמית: שורת התראות עם זמן חתימה', function () {
  var srv = G.createGasServer({ ownerEmail: 'dani@x.com', clientId: 'x.apps.googleusercontent.com' });
  srv.context.getJwks_ = function () { return { keys: [{}] }; };
  var res = srv.context.selfTest();
  var l = res.lines.filter(function (x) { return /Web Push/.test(x[1]); })[0];
  ok(l && l[0] === '✓' && /חתימת ES256: \d+ms/.test(l[2]), JSON.stringify(l));
});

console.log('\n' + passed + ' עברו, ' + failed + ' נכשלו');
process.exit(failed ? 1 : 0);
