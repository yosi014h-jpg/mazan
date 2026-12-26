/*
 * תאימות גרסאות בין האפליקציה לשרת.
 * הרצה: node tests/compat.test.js
 */
'use strict';
var S = require('../app/js/schema.js');
var Core = require('../shared/server-core.js'), SyncEngine = require('../app/js/sync.js');
var G = require('./fake-gas.js');

var passed = 0, failed = 0, queue = [];
function test(name, fn) { queue.push({ name: name, fn: fn }); }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ': ציפיתי ' + JSON.stringify(b) + ', קיבלתי ' + JSON.stringify(a)); }
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); }

function household() {
  var ctx = Core.memoryContext({ ownerEmail: 'y@x.com' });
  var r = Core.handle({ action: 'createHousehold', idToken: 'test:y@x.com', name: 'בית', api: S.API_VERSION }, ctx);
  ok(r.ok, JSON.stringify(r));
  ctx.hid = r.household.householdId;
  return ctx;
}

test('שרת: אפליקציה בלי גרסת פרוטוקול או ישנה — 426 "client_old", בלי נתונים ובלי כתיבה', function () {
  var ctx = household();
  [undefined, 0, 1].forEach(function (api) {
    var req = { action: 'push', idToken: 'test:y@x.com', householdId: ctx.hid, ops: [{ opId: 'op-0000000001', entity: 'accounts', baseVersion: 0, record: { id: 'acc-000000001', name: 'א', type: 'checking' } }] };
    if (api !== undefined) req.api = api;
    var r = Core.handle(req, ctx);
    eq([r.ok, r.code, r.errorCode], [false, 426, 'client_old'], 'api=' + api);
    ok(/לרענן/.test(r.error) && !r.records && !r.results, 'הודעה ברורה, בלי נתונים');
    eq(r.server, S.serverInfo(), 'גם השגיאה מציינת את גרסת השרת');
  });
  var pull = Core.handle({ action: 'pull', idToken: 'test:y@x.com', householdId: ctx.hid, since: 0, api: S.API_VERSION }, ctx);
  eq((pull.records.accounts || []).length, 0, 'שום דבר לא נכתב');
});

test('שרת: אפליקציה חדשה מהשרת — 426 "server_old" עם הוראות עדכון שלא מוחקות נתונים', function () {
  var ctx = household();
  var r = Core.handle({ action: 'pull', idToken: 'test:y@x.com', householdId: ctx.hid, since: 0, api: S.API_VERSION + 1, appVersion: '9.0.0' }, ctx);
  eq([r.code, r.errorCode], [426, 'server_old']);
  ok(/New version/.test(r.error) && /הכתובת לא משתנה/.test(r.error) && /9\.0\.0/.test(r.error), r.error);
});

test('כל תשובה תקינה כוללת גרסת שרת, API ומבנה', function () {
  var ctx = household();
  var r = Core.handle({ action: 'ping', idToken: 'test:y@x.com', householdId: ctx.hid, api: S.API_VERSION }, ctx);
  eq(r.server, { version: S.APP_VERSION, api: S.API_VERSION, schema: S.SCHEMA_VERSION });
});

test('אפליקציה: מזהה שרת ישן (2.1 בלי פרטי גרסה), שרת חדש מדי ומבנה חדש מדי', function () {
  eq(S.serverVersionProblem({ ok: true }).errorCode, 'server_old', 'שרת 2.1');
  ok(/לפני 2\.2/.test(S.serverVersionProblem({ ok: true }).error));
  eq(S.serverVersionProblem({ ok: true, server: { version: '2.1.9', api: 1, schema: 2 } }).errorCode, 'server_old');
  eq(S.serverVersionProblem({ ok: true, server: { version: '3.0.0', api: S.API_VERSION + 1, schema: 2 } }).errorCode, 'client_old');
  eq(S.serverVersionProblem({ ok: true, server: { version: '2.3.0', api: S.API_VERSION, schema: S.SCHEMA_VERSION + 1 } }).errorCode, 'client_old', 'מבנה חדש');
  eq(S.serverVersionProblem({ ok: true, server: S.serverInfo() }), null, 'תואם');
});

test('מנוע הסנכרון מול שרת ישן: מצב "נדרש עדכון", השינויים נשמרים בתור; אחרי עדכון השרת — נשלחים פעם אחת', function () {
  var ctx = household(), stored = null, serverOld = true;
  var eng = SyncEngine.create({
    load: function () { return Promise.resolve(stored ? JSON.parse(stored) : null); },
    persist: function (s) { stored = JSON.stringify(s); return Promise.resolve(); },
    transport: function (p) {
      var res = JSON.parse(JSON.stringify(Core.handle(JSON.parse(JSON.stringify(p)), ctx)));
      if (serverOld) delete res.server; // מדמה שרת 2.1 שלא מחזיר פרטי גרסה
      return Promise.resolve(res);
    },
    getToken: function () { return Promise.resolve('test:y@x.com'); },
    deviceId: 'dev-1', userLabel: 'y', householdId: ctx.hid, isOnline: function () { return true; }
  });
  return eng.init().then(function () {
    return eng.upsert('accounts', { id: 'acc-000000001', name: 'עו״ש', type: 'checking' });
  }).then(function () { return eng.sync(); }).then(function (st) {
    eq(st.state, 'version', 'מצב');
    ok(/New version/.test(st.error.message), st.error.message);
    // השרת "הישן" כן שמר את הבקשה הראשונה (2.1 לא מסרב) — לכן הפעולה נשארת בתור ותישלח שוב עם אותו opId
    ok(eng.queue().length === 1, 'השינוי לא אבד');
    serverOld = false;
    return eng.sync();
  }).then(function (st) {
    eq(st.state, 'synced');
    var rows = Core.handle({ action: 'pull', idToken: 'test:y@x.com', householdId: ctx.hid, since: 0, api: S.API_VERSION }, ctx).records.accounts;
    eq(rows.length, 1, 'בדיוק שורה אחת — בלי כפילות');
    eq(eng.server().version, S.APP_VERSION, 'האפליקציה יודעת את גרסת השרת');
  });
});

test('Apps Script: גרסה לא תואמת נדחית אחרי האימות ולפני מנעול; גם 401 מציין גרסת שרת', function () {
  var srv = G.createGasServer({ ownerEmail: 'dani@x.com', defaultApi: false });
  var r0 = srv.post({ action: 'createHousehold', idToken: 'test:dani@x.com', name: 'בית', api: S.API_VERSION });
  ok(r0.ok, JSON.stringify(r0));
  srv.resetStats();
  var r = srv.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: r0.household.householdId, since: 0 });
  eq([r.code, r.errorCode], [426, 'client_old']);
  eq(srv.counters.locks, 0, 'לא ננעל');
  var bad = srv.post({ action: 'pull', idToken: 'garbage-token', api: S.API_VERSION });
  eq(bad.code, 401); eq(bad.server.version, S.APP_VERSION);
});

(function run(i) {
  if (i >= queue.length) { console.log('\n' + passed + ' עברו, ' + failed + ' נכשלו'); process.exit(failed ? 1 : 0); }
  var t = queue[i];
  Promise.resolve().then(t.fn).then(function () { passed++; console.log('✓ ' + t.name); }, function (e) { failed++; console.log('✗ ' + t.name + '\n    ' + (e && e.stack || e)); })
    .then(function () { run(i + 1); });
})(0);
