/*
 * "בדיקה עצמית" ו"בדיקת תבנית ריקה" — על קוד Apps Script האמיתי מול סביבה מדומה.
 * הרצה: node tests/selftest.test.js
 */
'use strict';
var G = require('./fake-gas.js'), S = require('../app/js/schema.js');
var passed = 0, failed = 0;
function t(name, fn) { try { fn(); passed++; console.log('✓ ' + name); } catch (e) { failed++; console.log('✗ ' + name + '\n    ' + (e && e.stack || e)); } }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ': ציפיתי ' + JSON.stringify(b) + ', קיבלתי ' + JSON.stringify(a)); }
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); }
var CID = 'test-1234.apps.googleusercontent.com';

function ready(opts) {
  var srv = G.createGasServer(Object.assign({ ownerEmail: 'dani@x.com', clientId: CID }, opts || {}));
  srv.context.getJwks_ = function () { return { keys: [{ kid: 'a' }, { kid: 'b' }] }; };
  srv.context.installTriggers_();
  var r = srv.post({ action: 'createHousehold', idToken: 'test:dani@x.com', name: 'בית', appVersion: S.APP_VERSION });
  ok(r.ok, JSON.stringify(r));
  return srv;
}
function line(res, name) { return res.lines.filter(function (l) { return l[1].indexOf(name) === 0; })[0]; }

t('מצב תקין: פסק דין "✓ הכול תקין", עם גרסאות, גיבוי אחרון, טריגרים, שורות ורצף', function () {
  var srv = ready();
  var res = srv.context.selfTest();
  eq([res.fails, res.warns], [0, 0], JSON.stringify(res.lines.filter(function (l) { return l[0] !== '✓'; })));
  eq(res.verdict, '✓ הכול תקין');
  ok(line(res, 'גרסאות')[2].indexOf('שרת ' + S.APP_VERSION) >= 0 && /מבנה 2/.test(line(res, 'גרסאות')[2]) && new RegExp('אפליקציה אחרונה שפנתה: ' + S.APP_VERSION.replace(/\./g, '\\.')).test(line(res, 'גרסאות')[2]), line(res, 'גרסאות')[2]);
  ok(/מאזן — גיבויים/.test(line(res, 'גיבוי: יצירה')[2]), 'הגיבוי נמצא בתיקייה');
  ok(/\d\d\/\d\d\/\d{4}/.test(line(res, 'גיבוי אחרון')[2]), 'זמן גיבוי אחרון');
  ok(/גיבוי שבועי/.test(line(res, 'טריגרים')[2]));
  ok(/Transactions 0/.test(line(res, 'מספר שורות')[2]) && /Users 1/.test(line(res, 'מספר שורות')[2]), line(res, 'מספר שורות')[2]);
  ok(/שמור \d+ · מקסימום בגיליון \d+/.test(line(res, 'רצף סנכרון')[2]));
  var sheet = srv.sheet('SelfTest').v;
  eq([sheet[0][1], sheet[1][3]], ['✓ הכול תקין', 'מה לעשות'], 'גיליון SelfTest');
  ok(srv.backups.length >= 1 && Object.keys(srv.copies).every(function (k) { return srv.copies[k].trashed; }), 'גיבוי הבדיקה הועבר לאשפה');
});

t('גיבוי שנוצר אבל לא עבר לתיקייה = ✗ כשל עם צעד הבא, לא ✓', function () {
  var srv = ready({ failMove: true });
  var res = srv.context.selfTest();
  var l = line(res, 'גיבוי: יצירה');
  eq(l[0], '✗ כשל');
  ok(/לא עבר לתיקייה/.test(l[2]) && /לשלוח לקלוד/.test(l[3]), l.join(' | '));
  ok(/^✗ 1 כשלים — לא להמשיך/.test(res.verdict), res.verdict);
  eq(srv.sheet('SelfTest').v[0][1], res.verdict);
});

t('טריגר חסר, מזהה לקוח חסר ושרת לא פרוס — כל אחד ✗ עם הוראת תיקון', function () {
  var srv = ready({ clientId: null });
  srv.triggers.length = 0;
  srv.context.ScriptApp.getService = function () { return { getUrl: function () { return null; } }; };
  var res = srv.context.selfTest();
  ['טריגרים', 'מזהה לקוח', 'השרת פרוס'].forEach(function (n) {
    var l = line(res, n); eq(l[0], '✗ כשל', n); ok(l[3].length > 20, n + ': אין הוראת תיקון');
  });
  eq(res.fails, 3);
});

t('אזהרות: אין גיבוי אחרון / עוד לא נפתח משק בית → ⚠ ולא ✓', function () {
  var srv = G.createGasServer({ ownerEmail: 'dani@x.com', clientId: CID });
  srv.context.getJwks_ = function () { return { keys: [{ kid: 'a' }] }; };
  srv.context.installTriggers_();
  srv.context.backupNow_ = (function (orig) { return function (l) { var b = orig(l); delete srv.props.LAST_BACKUP; return b; }; })(srv.context.backupNow_);
  var res = srv.context.selfTest();
  eq(line(res, 'גיבוי אחרון')[0], '⚠ אזהרה');
  eq(line(res, 'משק בית וחברים')[0], '⚠ אזהרה');
  ok(/^⚠ עבר עם 2 אזהרות/.test(res.verdict), res.verdict);
});

t('גיליון שהועתק עם מאפיינים של גיליון אחר: זיהוי ואיפוס (מזהה הלקוח נשמר)', function () {
  var srv = ready();
  srv.context.copyGuard_();
  srv.props.BACKUP_FOLDER_ID = 'folder-of-someone-else'; srv.props.LAST_BACKUP = '2020-01-01T00:00:00Z';
  srv.setSsId('another-sheet');
  var res = srv.context.selfTest();
  ok(/זוהה עותק/.test(line(res, 'גיליון זה')[2]));
  eq(srv.props.SHEET_ID, 'another-sheet'); eq(srv.props.GOOGLE_CLIENT_ID, CID);
  ok(srv.props.BACKUP_FOLDER_ID === 'folder-1', 'נוצרה תיקיית גיבוי חדשה משלו');
});

t('בדיקת תבנית: תבנית ריקה עוברת; אחרי הקמה ונתונים — נכשלת עם הסבר', function () {
  var tpl = G.createGasServer({ ownerEmail: 'dani@x.com', noSetup: true });
  var r = tpl.context.templateCheck();
  eq(r, { ok: true, issues: [] });
  var used = ready();
  var r2 = used.context.templateCheck();
  ok(!r2.ok && r2.issues.some(function (x) { return /Users/.test(x); }) && r2.issues.some(function (x) { return /טריגרים/.test(x); }) && r2.issues.some(function (x) { return /מאפייני סקריפט/.test(x); }), JSON.stringify(r2.issues));
});

t('עותק שירש מפתח התראות (VAPID) ומכשירים מהמקור: מזוהה כבר בבקשה הראשונה, והכול נמחק לפני שימוש; מזהה הלקוח נשמר', function () {
  var src = ready();
  var s = src.post({ action: 'pushSubscribe', idToken: 'test:dani@x.com', householdId: src.post({ action: 'me', idToken: 'test:dani@x.com' }).householdId, deviceId: 'device-0001', endpoint: 'https://fcm.googleapis.com/fcm/send/source-device-endpoint-0123456789' });
  ok(s.ok, JSON.stringify(s));
  var inherited = JSON.parse(JSON.stringify(src.props));
  ok(inherited.VAPID && inherited.PUSH_DEVICES_N === '1' && inherited.SHEET_ID === 'fake-ss', 'במקור יש מפתח, מכשיר ומזהה גיליון');
  // "עותק": גיליון חדש שקיבל את כל מאפייני הסקריפט של המקור
  var copy = G.createGasServer({ ownerEmail: 'other@x.com', clientId: CID, ssId: 'copy-sheet' });
  Object.keys(inherited).forEach(function (k) { copy.props[k] = inherited[k]; });
  var r = copy.post({ action: 'me', idToken: 'test:other@x.com' });
  ok(r.ok, JSON.stringify(r));
  ok(!copy.props.VAPID && !copy.props.PUSH_DEVICES_N && !copy.props.PUSH_DEVICES_0 && !copy.props.SEQ && !copy.props.BACKUP_IDS, 'הכול נמחק: ' + Object.keys(copy.props).join(','));
  eq([copy.props.SHEET_ID, copy.props.GOOGLE_CLIENT_ID], ['copy-sheet', CID]);
  var h2 = copy.post({ action: 'createHousehold', idToken: 'test:other@x.com', name: 'בית אחר' });
  var k2 = copy.post({ action: 'pushKey', idToken: 'test:other@x.com', householdId: h2.household.householdId });
  ok(k2.ok && k2.publicKey !== JSON.parse(inherited.VAPID).publicKey, 'מפתח חדש משלו');
  eq(copy.post({ action: 'notifPull', deviceToken: s.deviceToken, api: S.API_VERSION }).code, 401, 'אסימון מכשיר של המקור לא עובד בעותק');
});

t('עותק בלי מזהה גיליון אבל עם מצב של המקור (למשל תבנית שבה נוצר מפתח) — גם הוא מאופס', function () {
  var copy = G.createGasServer({ ownerEmail: 'other@x.com', clientId: CID, ssId: 'copy-2' });
  copy.props.VAPID = JSON.stringify({ privateKey: 'x', publicKey: 'y' }); copy.props.PUSH_DEVICES_N = '1'; copy.props.PUSH_DEVICES_0 = '[]';
  ok(copy.context.copyGuard_() === true, 'זוהה כעותק');
  ok(!copy.props.VAPID && !copy.props.PUSH_DEVICES_N && !copy.props.PUSH_DEVICES_0 && copy.props.SHEET_ID === 'copy-2');
});

t('הגיליון המקורי שומר את המפתח שלו בין בקשות (אין איפוס שווא)', function () {
  var srv = ready();
  var hid = srv.post({ action: 'me', idToken: 'test:dani@x.com' }).householdId;
  var k1 = srv.post({ action: 'pushKey', idToken: 'test:dani@x.com', householdId: hid }).publicKey;
  srv.cache.copy_ok = undefined; delete srv.cache.copy_ok; // גם אחרי שהמטמון פג
  srv.context.selfTest();
  eq(srv.post({ action: 'pushKey', idToken: 'test:dani@x.com', householdId: hid }).publicKey, k1);
});

t('בדיקה עצמית לא יוצרת מפתח התראות; בדיקת תבנית נכשלת אם יש בתבנית מפתח או מכשירים', function () {
  var srv = ready();
  var res = srv.context.selfTest();
  ok(!srv.props.VAPID, 'לא נוצר מפתח');
  ok(/מפתח עוד לא נוצר/.test(line(res, 'התראות (Web Push)')[2]), line(res, 'התראות (Web Push)')[2]);
  var tpl = G.createGasServer({ ownerEmail: 'dani@x.com', noSetup: true });
  tpl.props.VAPID = '{"privateKey":"a","publicKey":"b"}'; tpl.props.PUSH_DEVICES_N = '1';
  var r = tpl.context.templateCheck();
  ok(!r.ok && r.issues.some(function (x) { return /VAPID/.test(x); }) && r.issues.some(function (x) { return /מכשירים להתראות/.test(x); }), JSON.stringify(r.issues));
});

console.log('\n' + passed + ' עברו, ' + failed + ' נכשלו');
process.exit(failed ? 1 : 0);
