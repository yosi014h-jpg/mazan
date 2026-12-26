/*
 * בדיקות ייצוא מוצפן, שחזור מבוקר וגבולות ייבוא.
 * הרצה: node tests/export-import.test.js
 */
'use strict';
var zlib = require('zlib');
var U = require('../app/js/util.js'), BC = require('../app/js/crypto.js'), R = require('../app/js/restore.js'), IMP = require('../app/js/importers.js');
var Core = require('../shared/server-core.js'), SyncEngine = require('../app/js/sync.js');
// בקשות בבדיקות שלא ציינו גרסת פרוטוקול — מקבלות את הנוכחית (בדיקת אי־התאמה מעבירה api במפורש)
(function () { var _h = Core.handle; Core.handle = function (req, ctx) { if (req && req.api === undefined) req.api = (typeof SCHEMA !== 'undefined' ? SCHEMA : require('../app/js/schema.js')).API_VERSION; return _h(req, ctx); }; })();

var passed = 0, failed = 0, queue = [];
function test(name, fn) { queue.push({ name: name, fn: fn }); }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ': ציפיתי ' + JSON.stringify(b) + ', קיבלתי ' + JSON.stringify(a)); }
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); }
function rejects(p, rx, m) { return p.then(function () { throw new Error((m || '') + ': היה צריך להיכשל'); }, function (e) { ok(rx.test(e.message), (m || '') + ': ' + e.message); }); }

// ---------------------------------------------------------------------------
test('גיבוי מוצפן: מתפענח רק עם הסיסמה, ואין בקובץ טקסט גלוי', function () {
  var dump = { app: 'mazan', schemaVersion: 2, exportedAt: '2026-12-18T00:00:00Z', data: { transactions: [{ id: 'tx-secret-0001', description: 'סוד משפחתי', amount: 1234.56 }] } };
  return BC.encrypt(dump, 'סיסמה-ארוכה-123').then(function (txt) {
    ok(!/סוד|1234\.56|tx-secret/.test(txt), 'אין טקסט גלוי');
    var env = JSON.parse(txt);
    ok(BC.isEncrypted(env) && env.iter >= 300000, 'מעטפה תקינה');
    return BC.decrypt(env, 'סיסמה-ארוכה-123').then(function (back) {
      eq(back, dump, 'פענוח מלא');
      var tampered = Object.assign({}, env, { data: env.data.slice(0, -4) + 'AAAA' });
      return Promise.all([
        rejects(BC.decrypt(env, 'סיסמה-שגויה'), /הסיסמה שגויה/, 'סיסמה שגויה'),
        rejects(BC.decrypt(tampered, 'סיסמה-ארוכה-123'), /הסיסמה שגויה או שהקובץ פגום/, 'קובץ ששונה')
      ]);
    });
  });
});

// ---------------------------------------------------------------------------
test('בדיקת קובץ שחזור: גרסה חדשה מדי נדחית, מזהים זדוניים מדולגים', function () {
  eq(R.validateDump({ app: 'other' }).ok, false);
  eq(R.validateDump({ app: 'mazan', schemaVersion: 99, data: {} }).ok, false);
  var v = R.validateDump({ app: 'mazan', schemaVersion: 1, data: { transactions: [{ id: 'x" onclick="a' }, { id: 'tx-good-000001' }], settings: [{ id: 'goalMode', key: 'goalMode' }] } });
  eq([v.ok, v.skipped, v.data.transactions.length, v.data.settings.length], [true, 1, 1, 1]);
});

test('תצוגה מקדימה: חדשות / זהות / שונות (עם השדות), והסדר חשבונות→קטגוריות→תנועות', function () {
  var cur = { accounts: [{ id: 'acc-000000001', name: 'עו״ש', type: 'checking' }], categories: [], transactions: [
    { id: 'tx-same-00001', amount: 10, description: 'א' }, { id: 'tx-diff-00001', amount: 20, description: 'ב' }] };
  var dump = { accounts: [{ id: 'acc-000000001', name: 'עו״ש', type: 'checking' }], categories: [{ id: 'cat-new-00001', name: 'חדשה', kind: 'expense' }],
    transactions: [{ id: 'tx-same-00001', amount: 10, description: 'א' }, { id: 'tx-diff-00001', amount: 25, description: 'ב' }, { id: 'tx-new-000001', amount: 5 }] };
  var p = R.plan(dump, cur);
  eq([p.add, p.same, p.differ], [2, 2, 1]);
  eq(p.entities.transactions.differ[0].fields, ['amount']);
  var addOnly = R.toEnginePlan(p, false), all = R.toEnginePlan(p, true);
  eq([addOnly.add.length, addOnly.overwrite.length, all.overwrite.length], [2, 0, 1]);
  eq(addOnly.add.map(function (x) { return x.entity; }), ['categories', 'transactions'], 'קטגוריות לפני תנועות');
});

function device(ctx, email) {
  var stored = null;
  var eng = SyncEngine.create({
    load: function () { return Promise.resolve(stored ? JSON.parse(stored) : null); },
    persist: function (s) { stored = JSON.stringify(s); return Promise.resolve(); },
    transport: function (p) { return Promise.resolve(JSON.parse(JSON.stringify(Core.handle(JSON.parse(JSON.stringify(p)), ctx)))); },
    getToken: function () { return Promise.resolve('test:' + email); },
    deviceId: 'dev-1', userLabel: email, householdId: ctx.hid, isOnline: function () { return true; }
  });
  return eng.init().then(function () { return eng; });
}
test('שחזור דרך המנוע: "רק חסרות" לא נוגע בקיים; דריסה נדחית בשרת בלי גיבוי טרי ועוברת אחריו', function () {
  var ctx = Core.memoryContext({ ownerEmail: 'y@x.com' });
  ctx.hid = Core.handle({ action: 'createHousehold', idToken: 'test:y@x.com', name: 'בית' }, ctx).household.householdId;
  var d;
  return device(ctx, 'y@x.com').then(function (x) {
    d = x;
    return d.upsert('accounts', { id: 'acc-000000001', name: 'עו״ש', type: 'checking' })
      .then(function () { return d.upsert('categories', { id: 'cat-000000001', name: 'מזון', kind: 'expense' }); })
      .then(function () { return d.upsert('transactions', { id: 'tx-keep-00001', date: '2026-12-01', type: 'expense', amount: 50, accountId: 'acc-000000001', categoryId: 'cat-000000001', status: 'done', description: 'עדכני' }); })
      .then(function () { return d.sync(); });
  }).then(function () {
    var cur = {}; ['accounts', 'categories', 'transactions'].forEach(function (e) { cur[e] = d.list(e, true); });
    var old = { transactions: [{ id: 'tx-keep-00001', date: '2026-12-01', type: 'expense', amount: 40, accountId: 'acc-000000001', categoryId: 'cat-000000001', status: 'done', description: 'ישן' },
      { id: 'tx-lost-00001', date: '2026-11-01', type: 'expense', amount: 9, accountId: 'acc-000000001', categoryId: 'cat-000000001', status: 'done' }] };
    var p = R.plan(old, cur);
    return d.restore(R.toEnginePlan(p, false)).then(function () { return d.sync(); }).then(function () {
      eq(ctx.store.get('transactions', 'tx-keep-00001').description, 'עדכני', 'הקיימת לא נדרסה');
      ok(ctx.store.get('transactions', 'tx-lost-00001'), 'החסרה נוספה');
      return d.restore(R.toEnginePlan(R.plan(old, cur), true)).then(function () { return d.sync(); });
    }).then(function () {
      eq(ctx.store.get('transactions', 'tx-keep-00001').description, 'עדכני', 'בלי גיבוי טרי — הדריסה נדחתה');
      ok(d.rejected().some(function (r) { return /גיבוי/.test(r.error); }), 'המשתמש רואה למה');
      Core.handle({ action: 'backup', idToken: 'test:y@x.com', householdId: ctx.hid }, ctx);
      return d.restore(R.toEnginePlan(R.plan(old, (function () { var c = {}; ['transactions'].forEach(function (e) { c[e] = d.list(e, true); }); return c; })()), true)).then(function () { return d.sync(); });
    }).then(function () {
      eq(ctx.store.get('transactions', 'tx-keep-00001').description, 'ישן', 'אחרי גיבוי ואישור מפורש — נדרס');
    });
  });
});

// ---------------------------------------------------------------------------
// גבולות ייבוא
// ---------------------------------------------------------------------------
function ab(buf) { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); }
function zip(name, content, lieSize) {
  var data = zlib.deflateRawSync(content), nameB = Buffer.from(name);
  var local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(lieSize != null ? lieSize : content.length, 22); local.writeUInt16LE(nameB.length, 26);
  var cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(lieSize != null ? lieSize : content.length, 24); cd.writeUInt16LE(nameB.length, 28); cd.writeUInt32LE(0, 42);
  var localPart = Buffer.concat([local, nameB, data]), cdPart = Buffer.concat([cd, nameB]);
  var eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(cdPart.length, 12); eocd.writeUInt32LE(localPart.length, 16);
  return Buffer.concat([localPart, cdPart, eocd]);
}
test('ייבוא: קובץ מעל 5MB נדחה', function () {
  return rejects(IMP.parseFile(ab(Buffer.alloc(6 * 1024 * 1024, 65)), 'big.csv'), /גדול מדי/);
});
test('ייבוא: יותר מ־20,000 שורות נדחה', function () {
  var lines = ['תאריך,תיאור,סכום']; for (var i = 0; i < 20100; i++) lines.push('01/11/2026,x,1');
  return rejects(IMP.parseFile(ab(Buffer.from(lines.join('\n'))), 'many.csv'), /יותר מדי שורות/);
});
test('ייבוא: "פצצת zip" — גודל מוצהר גדול נדחה בלי לפתוח', function () {
  var bomb = zip('xl/worksheets/sheet1.xml', Buffer.alloc(40 * 1024 * 1024, 0));
  ok(bomb.length < 200000, 'הקובץ הדחוס קטן: ' + bomb.length);
  return rejects(IMP.parseFile(ab(bomb), 'bomb.xlsx'), /גדול מדי אחרי פתיחה/);
});
test('ייבוא: "פצצת zip" שמשקרת על הגודל — נעצרת באמצע הפתיחה', function () {
  var liar = zip('xl/worksheets/sheet1.xml', Buffer.alloc(40 * 1024 * 1024, 0), 1000);
  return rejects(IMP.parseFile(ab(liar), 'liar.xlsx'), /גדול מדי אחרי פתיחה/);
});

(function run(i) {
  if (i >= queue.length) { console.log('\n' + passed + ' עברו, ' + failed + ' נכשלו'); process.exit(failed ? 1 : 0); }
  var t = queue[i];
  Promise.resolve().then(t.fn).then(function () { passed++; console.log('✓ ' + t.name); }, function (e) { failed++; console.log('✗ ' + t.name + '\n    ' + (e && e.stack || e)); })
    .then(function () { run(i + 1); });
})(0);
