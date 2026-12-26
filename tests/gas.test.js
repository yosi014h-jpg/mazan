/*
 * בדיקות לקוד השרת האמיתי של Apps Script (Sheets.gs) מול גיליון מדומה.
 * הרצה: node tests/gas.test.js
 */
'use strict';
var G = require('./fake-gas.js');
var n = 0, bad = 0;
function t(name, fn) { try { fn(); n++; console.log('✓ ' + name); } catch (e) { bad++; console.log('✗ ' + name + '\n    ' + e.stack); } }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ' ציפיתי ' + JSON.stringify(b) + ' קיבלתי ' + JSON.stringify(a)); }
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); }

function setup() {
  var srv = G.createGasServer({ ownerEmail: 'dani@x.com' });
  var r = srv.post({ action: 'createHousehold', idToken: 'test:dani@x.com', name: 'הנפלינג', displayName: 'דני' });
  ok(r.ok, JSON.stringify(r));
  return { srv: srv, hid: r.household.householdId };
}
function push(S, email, ops) { return S.srv.post({ action: 'push', idToken: 'test:' + email, householdId: S.hid, deviceId: 'dev1', ops: ops }); }
var seed = [
  { opId: 'op-acc-000001', entity: 'accounts', baseVersion: 0, record: { id: 'acc-000000001', name: 'עו״ש לאומי', type: 'checking', openingBalance: -2000, openingDate: '2026-11-01', creditLimit: 10000, includeInTotal: true } },
  { opId: 'op-cat-000001', entity: 'categories', baseVersion: 0, record: { id: 'cat-000000001', name: 'מזון וסופר', kind: 'expense', subcategories: ['סופר', 'ירקן'] } },
  { opId: 'op-tx-0000001', entity: 'transactions', baseVersion: 0, record: { id: 'tx-0000000001', date: '2026-12-17', time: '08:05', type: 'expense', amount: 123.45, accountId: 'acc-000000001', categoryId: 'cat-000000001', status: 'done', tags: ['שבת'], description: '=HYPERLINK("x")' } }
];

t('הקמה: כל הגיליונות עם כותרות בעברית וגרסת מבנה', function () {
  var S = setup();
  ['Transactions', 'Accounts', 'Categories', 'Recurring', 'Budgets', 'Settings', 'Users', 'Audit_Log', 'Household', 'Invites', 'JoinRequests', 'Funds', 'Reconciliations']
    .forEach(function (n) { ok(S.srv.sheet(n), 'חסר ' + n); });
  eq(S.srv.sheet('Transactions').v[0].slice(0, 4), ['תאריך', 'שעה', 'סוג', 'סכום']);
  ok(!S.srv.sheet('Sheet1'), 'גיליון ברירת המחדל הוסר');
  var set = S.srv.sheet('Settings').v.filter(function (r) { return r[0] === 'schemaVersion'; })[0];
  ok(set, 'גרסת מבנה נשמרה ב-Settings');
  var users = S.srv.sheet('Users').v;
  eq(users[1].slice(0, 4), ['דני', 'dani@x.com', 'בעלים', 'פעיל']);
});

t('כתיבה וקריאה: ערכים נשמרים קריאים (תאריך, סוג בעברית, שם קטגוריה) וחוזרים זהים', function () {
  var S = setup();
  var r = push(S, 'dani@x.com', seed);
  eq(r.results.map(function (x) { return x.status; }), ['applied', 'applied', 'applied']);
  var sh = S.srv.sheet('Transactions'), h = sh.v[0], row = sh.v[1];
  ok(row[h.indexOf('תאריך')] instanceof Date, 'תאריך נשמר כתאריך');
  eq(row[h.indexOf('סוג')], 'הוצאה'); eq(row[h.indexOf('קטגוריה')], 'מזון וסופר'); eq(row[h.indexOf('חשבון')], 'עו״ש לאומי');
  eq(row[h.indexOf('שעה')], '08:05'); eq(row[h.indexOf('תיאור')], '=HYPERLINK("x")', 'נשמר כטקסט, לא כנוסחה');
  var p = S.srv.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: 0 });
  var tx = p.records.transactions[0];
  eq([tx.date, tx.time, tx.type, tx.amount, tx.status, tx.tags, tx.description, tx.version], ['2026-12-17', '08:05', 'expense', 123.45, 'done', ['שבת'], '=HYPERLINK("x")', 1]);
  eq(p.records.categories[0].subcategories, ['סופר', 'ירקן']);
  eq(p.records.accounts[0].openingBalance, -2000);
  ok(p.cursor >= 3);
  var again = S.srv.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: p.cursor });
  eq(again.records.transactions.length, 0, 'משיכה לפי רצף מחזירה רק חדשים');
});

t('ה. שליחה חוזרת של אותו מזהה פעולה → שורה אחת בגיליון', function () {
  var S = setup();
  push(S, 'dani@x.com', seed);
  var r2 = push(S, 'dani@x.com', [seed[2]]);
  S.srv.clearCache();
  var r3 = push(S, 'dani@x.com', [seed[2]]); // גם אחרי ניקוי מטמון — היומן בגיליון הוא המקור
  eq(r2.results[0].status, 'duplicate'); eq(r3.results[0].status, 'duplicate');
  eq(S.srv.sheet('Transactions').getLastRow(), 2, 'כותרת + שורה אחת');
});

t('ו. עריכה מקבילה → קונפליקט; השורה לא נדרסת ונרשם ביומן', function () {
  var S = setup();
  push(S, 'dani@x.com', seed);
  var rec = JSON.parse(JSON.stringify(seed[2].record));
  rec.amount = 200;
  eq(push(S, 'dani@x.com', [{ opId: 'op-edit-a-001', entity: 'transactions', baseVersion: 1, record: rec }]).results[0].status, 'applied');
  rec.amount = 300;
  var c = push(S, 'dani@x.com', [{ opId: 'op-edit-b-001', entity: 'transactions', baseVersion: 1, record: rec }]).results[0];
  eq(c.status, 'conflict'); eq(c.record.amount, 200);
  var log = S.srv.sheet('Audit_Log').v.map(function (r) { return r[3]; });
  ok(log.indexOf('conflict') > 0);
});

t('עריכה ידנית בגיליון מעלה גרסה ורצף ומגיעה למכשירים', function () {
  var S = setup();
  push(S, 'dani@x.com', seed);
  var p0 = S.srv.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: 0 });
  var sh = S.srv.sheet('Transactions'), h = sh.v[0];
  sh.v[1][h.indexOf('סכום')] = 130;
  S.srv.context.__e = { range: sh.getRange(2, h.indexOf('סכום') + 1), user: null };
  S.srv.run('onSheetEdit(__e)');
  var p1 = S.srv.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: p0.cursor });
  eq(p1.records.transactions.length, 1); eq(p1.records.transactions[0].amount, 130); eq(p1.records.transactions[0].version, 2);
});

t('בידוד: משתמש שאינו חבר נדחה בכל פעולה, ולא כותב לגיליון', function () {
  var S = setup();
  push(S, 'dani@x.com', seed);
  ['pull', 'push', 'members', 'audit'].forEach(function (a) {
    var r = S.srv.post({ action: a, idToken: 'test:evil@z.com', householdId: S.hid, ops: [seed[2]] });
    eq(r.code, 403, a);
  });
  eq(S.srv.post({ action: 'pull', idToken: 'bad', householdId: S.hid }).code, 401);
  eq(S.srv.sheet('Transactions').getLastRow(), 2);
});

t('הזמנה, הצטרפות והסרה דרך הגיליון האמיתי', function () {
  var S = setup();
  var inv = S.srv.post({ action: 'invite', idToken: 'test:dani@x.com', householdId: S.hid, email: 'ruti@x.com', role: 'member' });
  ok(inv.ok && inv.token);
  ok(S.srv.post({ action: 'acceptInvite', idToken: 'test:ruti@x.com', token: inv.token, displayName: 'רותי' }).ok);
  eq(S.srv.post({ action: 'acceptInvite', idToken: 'test:ruti@x.com', token: inv.token }).errorCode, 'bad_invite');
  eq(S.srv.post({ action: 'pull', idToken: 'test:ruti@x.com', householdId: S.hid }).ok, true);
  var mem = S.srv.post({ action: 'members', idToken: 'test:dani@x.com', householdId: S.hid }).members.filter(function (m) { return m.email === 'ruti@x.com'; })[0];
  ok(S.srv.post({ action: 'removeMember', idToken: 'test:dani@x.com', householdId: S.hid, memberId: mem.id }).ok);
  eq(S.srv.post({ action: 'pull', idToken: 'test:ruti@x.com', householdId: S.hid }).errorCode, 'not_member', 'הגישה נחסמה מיד');
  var users = S.srv.sheet('Users').v.map(function (r) { return r[1] + ':' + r[3]; });
  ok(users.indexOf('ruti@x.com:הוסר') > 0);
  ok(!JSON.stringify(S.srv.sheet('Invites').v).includes(inv.token), 'בגיליון רק טביעה של קוד ההזמנה');
});

t('מיגרציה: גרסה ישנה בגיליון → גיבוי עם תאריך לפני העדכון, ובלי לאבד שורות', function () {
  var S = setup();
  push(S, 'dani@x.com', seed);
  var st = S.srv.sheet('Settings'), row = st.v.filter(function (r) { return r[0] === 'schemaVersion'; })[0];
  row[2] = '0';
  // עמודה שנמחקה בטעות תתווסף בחזרה בסוף
  var tr = S.srv.sheet('Transactions'), i = tr.v[0].indexOf('הערות'); tr.v[0][i] = 'הערות-ישן';
  S.srv.clearCache();
  S.srv.run('ensureSchema_(true)');
  ok(S.srv.backups.some(function (b) { return /לפני מיגרציה 0→2 — \d{4}-\d{2}-\d{2}/.test(b); }), 'נוצר גיבוי: ' + S.srv.backups);
  eq(tr.v[0].indexOf('הערות-ישן'), i, 'העמודה הישנה לא נמחקה');
  ok(tr.v[0].indexOf('הערות') > i, 'נוספה עמודה חדשה בסוף');
  eq(tr.getLastRow(), 2, 'השורות נשמרו');
  var p = S.srv.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: 0 });
  eq(p.records.transactions[0].amount, 123.45);
});

t('מיגרציה 1→2: נוסף גיליון Rules, מדיניות תשלומים לקטגוריות קיימות, בלי לגעת בשורות', function () {
  var S = setup();
  push(S, 'dani@x.com', seed);
  push(S, 'dani@x.com', [{ opId: 'op-cat-elec01', entity: 'categories', baseVersion: 0, record: { id: 'cat-000000002', name: 'מכשירי חשמל', kind: 'expense' } }]);
  // מדמים גיליון מגרסה 1: בלי Rules ובלי עמודות v2, עם ערך ריק במדיניות
  delete S.srv.sheets.Rules;
  var cat = S.srv.sheet('Categories'), pc = cat.v[0].indexOf('מדיניות תשלומים');
  cat.v.forEach(function (r, i) { if (i) r[pc] = ''; });
  S.srv.sheet('Settings').v.filter(function (r) { return r[0] === 'schemaVersion'; })[0][2] = '1';
  S.srv.clearCache();
  S.srv.run('ensureSchema_(true)');
  ok(S.srv.sheet('Rules'), 'נוצר גיליון Rules');
  ok(S.srv.backups.some(function (b) { return /לפני מיגרציה 1→2/.test(b); }), 'גיבוי לפני מיגרציה');
  var p = S.srv.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: 0 });
  var pol = {}; p.records.categories.forEach(function (c) { pol[c.name] = c.installmentPolicy; });
  eq(pol['מזון וסופר'], 'single'); eq(pol['מכשירי חשמל'], 'allowed');
  eq(p.records.transactions.length, 1);
  var r = push(S, 'dani@x.com', [{ opId: 'op-rule-00001', entity: 'rules', baseVersion: 0, record: { id: 'rule-00000001', pattern: 'שופרסל', categoryId: 'cat-000000001', source: 'learned', hits: 1 } }]);
  eq(r.results[0].status, 'applied');
  eq(S.srv.sheet('Rules').v[1][S.srv.sheet('Rules').v[0].indexOf('קטגוריה')], 'מזון וסופר');
});

console.log('\n' + n + ' עברו, ' + bad + ' נכשלו');
process.exit(bad ? 1 : 0);
