// נוצר אוטומטית מ-shared/push-core.js — לא לערוך כאן
/*
 * push-core.js — Web Push מה־Apps Script של משק הבית (ספייק). בלי שרת מרכזי ובלי סוד בקוד הלקוח.
 *
 * - מפתח VAPID נוצר בשרת של משק הבית ונשמר אצלו (Script Properties). המפתח הציבורי ניתן לחברים מאומתים.
 * - מנוי (endpoint) מתקבל רק משירות Push מוכר ב־HTTPS.
 * - לכל מכשיר "אסימון מכשיר" אקראי. בשרת נשמר רק הגיבוב שלו. הוא מאפשר דבר אחד: לקרוא את ההתראות הממתינות של אותו מכשיר.
 * - ה־Push עצמו ריק (בלי תוכן). המכשיר מקבל "דפיקה", שואל את השרת עם אסימון המכשיר, ומציג.
 * - סכומים ותיאורים לא נשלחים למסך הנעילה אלא אם המשתמש הפעיל במפורש — נאכף כאן, בשרת.
 *
 * ctx.push: {keys(), saveKeys(k), seed()->bytes, devices(), saveDevices(list), queueGet(h), queuePut(h, items),
 *            sendRaw(endpoint, headers)->{code, ms, error?}, sha256(bytes)->bytes, rate(key, limit, sec)->bool}
 */
var PushCore = (function () {
  'use strict';
  var V = (typeof Vapid !== 'undefined') ? Vapid : (typeof require !== 'undefined' ? require('./vapid.js') : null);
  function ensureV() { if (!V) V = Vapid; return V; }

  // שירותי Push מוכרים. אנדרואיד/כרום בלבד בשלב זה; אפל ומוזילה אפשר להוסיף כאן ובקובץ appsscript.json.
  var ENDPOINTS = [/^https:\/\/fcm\.googleapis\.com\/(fcm\/send|wp)\/[A-Za-z0-9_:%.\-]{20,700}$/];
  var TOKEN_RX = /^[A-Za-z0-9_-]{40,128}$/;
  var LIMITS = { devicesPerUser: 5, devicesTotal: 40, queuePerDevice: 20, tokenDays: 90, testsPerHour: 20, pullsPerMin: 30 };

  function Err(code, msg, errorCode) { this.code = code; this.message = msg; this.errorCode = errorCode; }
  function endpointOk(u) { return typeof u === 'string' && u.length < 800 && ENDPOINTS.some(function (rx) { return rx.test(u); }); }

  function keys(ctx) {
    var k = ctx.push.keys();
    if (k && k.privateKey && k.publicKey) return k;
    k = ensureV().keyFromSeed(ctx.push.seed(), ctx.push.sha256);
    k.createdAt = ctx.now();
    ctx.push.saveKeys(k);
    return k;
  }

  function subscribe(me, acc, req, ctx) {
    if (!endpointOk(req.endpoint)) throw new Err(400, 'כתובת מנוי לא מוכרת. נתמך כרגע: כרום באנדרואיד.', 'push_endpoint');
    var deviceId = String(req.deviceId || '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) throw new Err(400, 'מזהה מכשיר לא תקין');
    var k = keys(ctx);
    if (req.publicKey && req.publicKey !== k.publicKey) throw new Err(409, 'מפתח השרת הוחלף — רענן והפעל התראות מחדש', 'push_key_changed');
    var list = ctx.push.devices().filter(function (d) { return !(d.email === me.email && d.deviceId === deviceId) && d.endpoint !== req.endpoint; });
    if (list.filter(function (d) { return d.email === me.email; }).length >= LIMITS.devicesPerUser) throw new Err(429, 'יותר מדי מכשירים רשומים להתראות למשתמש הזה. בטל מכשיר ישן.');
    if (list.length >= LIMITS.devicesTotal) throw new Err(429, 'יותר מדי מכשירים רשומים להתראות במשק הבית');
    var token = ctx.randomToken();
    var exp = new Date(Date.parse(ctx.now()) + LIMITS.tokenDays * 864e5).toISOString();
    list.push({ h: ctx.hash(token), email: me.email, deviceId: deviceId, endpoint: req.endpoint, created: ctx.now(), exp: exp, showAmounts: !!req.showAmounts, fails: 0 });
    ctx.push.saveDevices(list);
    return { ok: true, deviceToken: token, expiresAt: exp, publicKey: k.publicKey };
  }
  function unsubscribe(me, req, ctx) {
    var before = ctx.push.devices(), after = before.filter(function (d) { return !(d.email === me.email && d.deviceId === req.deviceId); });
    ctx.push.saveDevices(after);
    return { ok: true, removed: before.length - after.length };
  }
  function revokeEmail(email, ctx) {
    if (!ctx.push) return 0;
    var before = ctx.push.devices(), after = before.filter(function (d) { return d.email !== email; });
    before.filter(function (d) { return d.email === email; }).forEach(function (d) { ctx.push.queuePut(d.h, []); });
    if (after.length !== before.length) ctx.push.saveDevices(after);
    return before.length - after.length;
  }
  function revokeAll(ctx) {
    if (!ctx.push) return;
    ctx.push.devices().forEach(function (d) { ctx.push.queuePut(d.h, []); });
    ctx.push.saveDevices([]);
  }
  /** החלפת מפתח VAPID: כל המנויים הקיימים בטלים (הם קשורים למפתח הישן) */
  function rotate(ctx) {
    revokeAll(ctx);
    ctx.push.saveKeys(null);
    var k = keys(ctx);
    return { ok: true, publicKey: k.publicKey };
  }

  /** מה מוצג במסך הנעילה: בלי סכומים ותיאורים, אלא אם המכשיר ביקש */
  function render(item, device) {
    var body = device.showAmounts && item.detail ? item.detail : item.body;
    return { id: item.id, title: String(item.title || 'מאזן').slice(0, 60), body: String(body || '').slice(0, 160), url: /^#[a-z]{2,20}$/.test(item.url || '') ? item.url : '#home', at: item.at };
  }

  function enqueue(device, item, ctx) {
    var q = (ctx.push.queueGet(device.h) || []).filter(function (x) { return x.id !== item.id; });
    q.push(item);
    ctx.push.queuePut(device.h, q.slice(-LIMITS.queuePerDevice));
  }

  /** שליחת "דפיקה" ריקה למכשיר. כשל לא זורק — מחזיר סטטוס ונרשם על המכשיר */
  function knock(device, ctx) {
    var t0 = Date.now(), k = keys(ctx), header;
    try { header = ensureV().authHeader(device.endpoint, k, 'mailto:' + (ctx.ownerEmail || 'owner@invalid'), Math.floor(Date.parse(ctx.now()) / 1000), ctx.push.sha256); }
    catch (e) { return { ok: false, stage: 'sign', error: String(e.message || e), signMs: Date.now() - t0 }; }
    var signMs = Date.now() - t0;
    var r = ctx.push.sendRaw(device.endpoint, { Authorization: header, TTL: '3600', Urgency: 'high' });
    var res = { ok: r.code === 201 || r.code === 200, code: r.code, signMs: signMs, sendMs: r.ms, error: r.error || '' };
    var list = ctx.push.devices(), d = list.filter(function (x) { return x.h === device.h; })[0];
    if (d) {
      if (r.code === 404 || r.code === 410) { list = list.filter(function (x) { return x.h !== device.h; }); res.removed = true; }
      else if (res.ok) { d.fails = 0; d.lastOk = ctx.now(); }
      else { d.fails = (d.fails || 0) + 1; d.lastError = String(r.code || '') + ' ' + res.error; d.lastErrorAt = ctx.now(); }
      ctx.push.saveDevices(list);
    }
    return res;
  }

  function test(me, req, ctx) {
    if (ctx.push.rate && !ctx.push.rate('pt_' + me.email, LIMITS.testsPerHour, 3600)) throw new Err(429, 'יותר מדי התראות בדיקה בשעה האחרונה');
    // allMine: לכל המכשירים של אותו משתמש — כך בודקים התראה לטלפון כשהאפליקציה בו סגורה, מהמחשב
    var mine = ctx.push.devices().filter(function (x) { return x.email === me.email && (req.allMine || x.deviceId === req.deviceId); });
    if (!mine.length) throw new Err(404, req.allMine ? 'אין לך מכשירים רשומים להתראות' : 'המכשיר הזה לא רשום להתראות. לחץ "הפעל התראות".', 'push_not_subscribed');
    var sentAt = ctx.now(), results = mine.map(function (d) {
      var item = { id: 'test-' + ctx.newId(), title: 'התראת בדיקה ממאזן', body: 'ההתראות עובדות במכשיר הזה.', detail: 'ההתראות עובדות במכשיר הזה. (נשלחה ב־' + sentAt.slice(11, 19) + ' UTC)', url: '#sync', at: sentAt, sev: 'test' };
      enqueue(d, item, ctx);
      var r = knock(d, ctx); r.deviceId = d.deviceId; return r;
    });
    return { ok: true, push: results.filter(function (r) { return r.deviceId === req.deviceId; })[0] || results[0], all: results, sentAt: sentAt };
  }

  function status(me, req, ctx) {
    var k = ctx.push.keys();
    var mine = ctx.push.devices().filter(function (x) { return x.email === me.email; }).map(function (d) {
      return { deviceId: d.deviceId, created: d.created, exp: d.exp, lastOk: d.lastOk || null, lastError: d.lastError || null, fails: d.fails || 0, showAmounts: !!d.showAmounts, thisDevice: d.deviceId === req.deviceId };
    });
    return { ok: true, publicKey: k && k.publicKey || null, devices: mine };
  }

  /**
   * בקשה מה־service worker, בלי אסימון Google: רק אסימון מכשיר.
   * מחזירה את ההתראות הממתינות של המכשיר הזה ומרוקנת את התור. לא נותנת שום נתון כספי אחר.
   * isActiveMember(email) -> bool מוזרק (בדיקה מול רשימת החברים)
   */
  function devicePull(req, ctx, isActiveMember) {
    var tok = req.deviceToken;
    if (typeof tok !== 'string' || !TOKEN_RX.test(tok)) throw new Err(401, 'אסימון מכשיר לא תקין', 'device_auth');
    var h = ctx.hash(tok);
    if (ctx.push.rate && !ctx.push.rate('pp_' + h.slice(0, 16), LIMITS.pullsPerMin, 60)) throw new Err(429, 'יותר מדי בקשות');
    var list = ctx.push.devices(), d = list.filter(function (x) { return x.h === h; })[0];
    if (!d) throw new Err(401, 'המכשיר לא רשום להתראות', 'device_auth');
    if (Date.parse(d.exp) < Date.parse(ctx.now())) { ctx.push.saveDevices(list.filter(function (x) { return x.h !== h; })); throw new Err(401, 'אסימון המכשיר פג. פתח את האפליקציה כדי לחדש.', 'device_expired'); }
    if (!isActiveMember(d.email)) { revokeEmail(d.email, ctx); throw new Err(401, 'אין גישה', 'device_auth'); }
    var q = ctx.push.queueGet(h) || [];
    ctx.push.queuePut(h, []);
    var now = Date.parse(ctx.now());
    var items = q.filter(function (x) { return !x.expiresAt || Date.parse(x.expiresAt) > now; }).map(function (x) { return render(x, d); });
    return { ok: true, items: items, renewAfter: d.exp };
  }

  return { subscribe: subscribe, unsubscribe: unsubscribe, revokeEmail: revokeEmail, revokeAll: revokeAll, rotate: rotate, test: test, status: status,
    devicePull: devicePull, knock: knock, enqueue: enqueue, render: render, keys: keys, endpointOk: endpointOk, Err: Err, LIMITS: LIMITS };
})();
if (typeof module !== 'undefined') module.exports = PushCore;
