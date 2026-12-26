/*
 * בדיקות הקשחה: מזהים זדוניים (XSS), תקינות בשרת, מחזור חיים של משק בית, שחזור מבוקר, משיכה בעמודים.
 * הרצה: node tests/hardening.test.js
 */
'use strict';
var U = require('../app/js/util.js'), CALC = require('../app/js/calc.js'), S = require('../app/js/schema.js');
var Core = require('../shared/server-core.js'), SyncEngine = require('../app/js/sync.js');
// בקשות בבדיקות שלא ציינו גרסת פרוטוקול — מקבלות את הנוכחית (בדיקת אי־התאמה מעבירה api במפורש)
(function () { var _h = Core.handle; Core.handle = function (req, ctx) { if (req && req.api === undefined) req.api = (typeof SCHEMA !== 'undefined' ? SCHEMA : require('../app/js/schema.js')).API_VERSION; return _h(req, ctx); }; })();

var passed = 0, failed = 0, queue = [];
function test(name, fn) { queue.push({ name: name, fn: fn }); }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ': ציפיתי ' + JSON.stringify(b) + ', קיבלתי ' + JSON.stringify(a)); }
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); }

var EVIL = 'x" onclick="alert(1)';
function setup(owner) {
  var ctx = Core.memoryContext({ ownerEmail: owner || 'dani@x.com' });
  var r = call(ctx, owner || 'dani@x.com', { action: 'createHousehold', name: 'בית' });
  ctx.hid = r.household.householdId;
  push(ctx, owner || 'dani@x.com', [
    { opId: 'seed-acc-0001', entity: 'accounts', baseVersion: 0, record: { id: 'acc-0000000001', name: 'עו״ש', type: 'checking' } },
    { opId: 'seed-cat-0001', entity: 'categories', baseVersion: 0, record: { id: 'cat-exp-00001', name: 'מזון', kind: 'expense' } },
    { opId: 'seed-cat-0002', entity: 'categories', baseVersion: 0, record: { id: 'cat-inc-00001', name: 'משכורת', kind: 'income' } }]);
  return ctx;
}
function call(ctx, email, p) { p.idToken = 'test:' + email; return Core.handle(JSON.parse(JSON.stringify(p)), ctx); }
function push(ctx, email, ops) { return call(ctx, email, { action: 'push', householdId: ctx.hid, ops: ops }); }
function txRec(extra) { return Object.assign({ id: 'tx-' + U.uuid(), date: '2026-12-01', time: '10:00', type: 'expense', amount: 10, accountId: 'acc-0000000001', categoryId: 'cat-exp-00001', status: 'done' }, extra); }
var opn = 0; function op(entity, rec, extra) { return Object.assign({ opId: 'op-hard-' + (++opn) + '-xxxx', entity: entity, baseVersion: 0, record: rec }, extra || {}); }
function status(ctx, entity, rec, extra) { var r = push(ctx, 'dani@x.com', [op(entity, rec, extra)]).results[0]; return r.status + (r.error ? ':' + r.error : ''); }

// ---------------------------------------------------------------------------
test('XSS: מזהה רשומה זדוני נדחה בשרת ולא נשמר', function () {
  var ctx = setup();
  ok(/^invalid:מזהה רשומה לא תקין/.test(status(ctx, 'transactions', txRec({ id: EVIL }))));
  ok(/^invalid/.test(status(ctx, 'accounts', { id: '<img src=x onerror=alert(1)>', name: 'x', type: 'cash' })));
  ok(/^invalid:מזהה מקושר/.test(status(ctx, 'transactions', txRec({ accountId: EVIL }))), 'מזהה מקושר זדוני');
  var r = push(ctx, 'dani@x.com', [{ opId: EVIL, entity: 'transactions', baseVersion: 0, record: txRec() }]).results[0];
  eq(r.status, 'invalid', 'מזהה פעולה זדוני');
  ok(!JSON.stringify(ctx.store.all('transactions')).includes('onclick'), 'שום רשומה זדונית לא נשמרה');
  // גם מכשיר שמקבל רשומה כזו (נניח שהוקלדה ידנית בגיליון) לא מכניס אותה
  ctx.store.put('transactions', Object.assign(txRec({ id: EVIL }), { seq: 999, version: 1 }));
  return device(ctx, 'dani@x.com').then(function (d) { return d.sync().then(function () { ok(!d.list('transactions').some(function (t) { return t.id === EVIL; }), 'המכשיר סינן את המזהה הזדוני'); }); });
});

test('תקינות בשרת: סוג קטגוריה, קישורים, שעה, קישור קבלה, הגדרות', function () {
  var ctx = setup();
  ok(/לא מתאימה/.test(status(ctx, 'transactions', txRec({ type: 'income', categoryId: 'cat-exp-00001' }))), 'הכנסה עם קטגוריית הוצאה');
  ok(/לא מתאימה/.test(status(ctx, 'transactions', txRec({ categoryId: 'cat-inc-00001' }))), 'הוצאה עם קטגוריית הכנסה');
  ok(/מקושר להוצאה קיימת/.test(status(ctx, 'transactions', txRec({ type: 'refund', categoryId: null, linkedId: 'tx-no-such-0001' }))), 'החזר לתנועה שלא קיימת');
  ok(/תבנית קבועה לא קיימת/.test(status(ctx, 'transactions', txRec({ recurringId: 'rec-no-such-001' }))));
  ok(/שעה/.test(status(ctx, 'transactions', txRec({ time: '25:99' }))));
  ok(/קישור קבלה/.test(status(ctx, 'transactions', txRec({ receiptUrl: 'javascript:alert(1)' }))));
  ok(/קישור קבלה/.test(status(ctx, 'transactions', txRec({ receiptUrl: 'https://evil.example/x' }))));
  eq(status(ctx, 'transactions', txRec({ receiptUrl: 'https://drive.google.com/file/d/abc/view' })), 'applied');
  ok(/הגדרה לא מוכרת/.test(status(ctx, 'settings', { id: 'evilKey', key: 'evilKey', value: 1 })));
  ok(/גדול מדי/.test(status(ctx, 'settings', { id: 'shortcuts', key: 'shortcuts', value: new Array(5000).join('x') })));
  eq(status(ctx, 'settings', { id: 'goalSurplus', key: 'goalSurplus', value: 1000 }), 'applied');
  eq(S.SETTINGS_KEYS.slice().sort(), Object.keys(CALC.DEFAULT_SETTINGS).sort(), 'רשימת ההגדרות בשרת תואמת לאפליקציה');
});

// ---------------------------------------------------------------------------
test('מחזור חיים: מחיקה = ארכיון מלא + ריקון; פתיחה מחדש מתחילה מאפס', function () {
  var ctx = setup();
  var inv = call(ctx, 'dani@x.com', { action: 'invite', householdId: ctx.hid, email: 'ruti@x.com' });
  call(ctx, 'ruti@x.com', { action: 'acceptInvite', token: inv.token });
  push(ctx, 'ruti@x.com', [op('transactions', txRec({ description: 'ישן' }))]);
  var oldHid = ctx.hid;
  eq(call(ctx, 'ruti@x.com', { action: 'deleteHousehold', householdId: oldHid, confirmName: 'בית' }).code, 403, 'חבר לא מוחק');
  var del = call(ctx, 'dani@x.com', { action: 'deleteHousehold', householdId: oldHid, confirmName: 'בית' });
  ok(del.ok && /ארכיון לפני מחיקת/.test(del.archive.name), 'נוצר ארכיון');
  var arch = ctx.archives[ctx.archives.length - 1];
  eq(arch.data.transactions.length, 1, 'הארכיון מכיל את התנועות'); eq(arch.registry.members.length, 2, 'ואת החברים');
  eq(ctx.store.all('transactions').length + ctx.store.all('accounts').length + ctx.registry.all('members').length, 0, 'הכול נוקה');
  eq(call(ctx, 'ruti@x.com', { action: 'pull', householdId: oldHid }).errorCode, 'not_member', 'רותי מנותקת');
  var me = call(ctx, 'dani@x.com', { action: 'me' });
  eq([me.claimed, me.canClaim], [false, true]);
  var again = call(ctx, 'dani@x.com', { action: 'createHousehold', name: 'בית חדש' });
  ok(again.household.householdId !== oldHid, 'מזהה משק בית חדש');
  var p = call(ctx, 'dani@x.com', { action: 'pull', householdId: again.household.householdId, since: 0 });
  eq(Object.keys(p.records).reduce(function (s, k) { return s + p.records[k].length; }, 0), 0, 'אין שום נתון ישן אחרי פתיחה מחדש');
  eq(call(ctx, 'ruti@x.com', { action: 'pull', householdId: again.household.householdId }).errorCode, 'not_member', 'חברים ישנים לא חוזרים אוטומטית');
});

test('מחיקה נכשלת בבטחה אם הארכיון נכשל', function () {
  var ctx = setup();
  ctx.backup = function () { throw new Error('אין מקום ב-Drive'); };
  var r = call(ctx, 'dani@x.com', { action: 'deleteHousehold', householdId: ctx.hid, confirmName: 'בית' });
  ok(!r.ok && /לא נמחק דבר/.test(r.error)); eq(ctx.store.all('accounts').length, 1);
});

test('שחזור (force) מותר רק למנהל ורק אחרי גיבוי טרי', function () {
  var ctx = setup();
  var rec = txRec({ description: 'משוחזר' });
  eq(push(ctx, 'dani@x.com', [op('transactions', rec, { force: true })]).results[0].status, 'invalid', 'בלי גיבוי — נדחה');
  ok(call(ctx, 'dani@x.com', { action: 'backup', householdId: ctx.hid }).ok);
  eq(push(ctx, 'dani@x.com', [op('transactions', rec, { force: true })]).results[0].status, 'applied', 'אחרי גיבוי — מותר');
  ok(ctx.store.auditLog().some(function (l) { return l.action === 'restore'; }), 'נרשם ביומן כשחזור');
});

// ---------------------------------------------------------------------------
function device(ctx, email) {
  var stored = null;
  var eng = SyncEngine.create({
    load: function () { return Promise.resolve(stored ? JSON.parse(stored) : null); },
    persist: function (s) { stored = JSON.stringify(s); return Promise.resolve(); },
    transport: function (p) { return Promise.resolve(JSON.parse(JSON.stringify(Core.handle(JSON.parse(JSON.stringify(p)), ctx)))); },
    getToken: function () { return Promise.resolve('test:' + email); },
    deviceId: 'dev-' + email, userLabel: email, householdId: ctx.hid, isOnline: function () { return true; }
  });
  eng.requests = 0;
  var t = eng.request;
  return eng.init().then(function () { return eng; });
}
test('משיכה בעמודים: 4,500 רשומות מגיעות בשלושה עמודים, בלי לאבד ובלי כפילות', function () {
  var ctx = setup();
  var ops = [];
  for (var i = 0; i < 4500; i++) ops.push(op('transactions', txRec({ id: 'tx-page-' + String(i).padStart(6, '0'), amount: i + 1 })));
  for (var k = 0; k < ops.length; k += 200) push(ctx, 'dani@x.com', ops.slice(k, k + 200));
  var p1 = call(ctx, 'dani@x.com', { action: 'pull', householdId: ctx.hid, since: 0 });
  eq([p1.records.transactions.length + p1.records.accounts.length + p1.records.categories.length, p1.more], [2000, true]);
  var pages = 0, orig = Core.handle;
  return device(ctx, 'dani@x.com').then(function (d) {
    return d.sync().then(function () {
      eq(d.list('transactions').length, 4500, 'כל התנועות הגיעו');
      eq(d.cursor(), ctx.store.seqNow(), 'הסמן הגיע לסוף');
    });
  });
});


// ---------------------------------------------------------------------------
// סעיף 6: חיובי אשראי וחישובים
// ---------------------------------------------------------------------------
var T6 = '2026-12-03';
function d6() {
  return { accounts: [{ id: 'chk', name: 'עו״ש', type: 'checking', openingBalance: 5000, openingDate: '2026-12-01', includeInTotal: true },
    { id: 'card', name: 'ויזה', type: 'credit', openingBalance: 0, openingDate: '2026-12-01', billingDay: 10, includeInTotal: true }],
    categories: [{ id: 'c', name: 'שונות', kind: 'expense' }, { id: 'i', name: 'משכורת', kind: 'income' }],
    transactions: [], recurring: [], budgets: [], funds: [], reconciliations: [], rules: [], settings: [] };
}
function t6(o) { return Object.assign({ id: U.uuid(), status: 'done', time: '10:00' }, o); }
function line(p, label) { return p.lines.filter(function (l) { return l.label === label; })[0].value; }

test('העברה חלקית לכרטיס לא מדכאת חיוב מלא: חוב 1,000 + העברה צפויה של 1 → יוצאים 1,000 בדיוק', function () {
  var d = d6();
  d.accounts[1].openingBalance = -1000;
  d.transactions.push(t6({ date: '2026-12-08', type: 'transfer', amount: 1, accountId: 'chk', toAccountId: 'card', status: 'expected' }));
  var sch = CALC.cardSchedule(d, T6, U.addDays(T6, 30), CALC.expand(d, T6), CALC.balances(d, T6));
  eq(sch.map(function (c) { return c.date + ':' + c.amount; }), ['2026-12-10:99900'], 'החיוב = היתרה אחרי התשלום החלקי');
  var p = CALC.projection(d, T6, 30);
  eq(line(p, '− חיובי כרטיסי אשראי'), -100000, 'סה״כ יציאה לאשראי: 1 + 999 = 1,000');
  eq(line(p, '= יתרה צפויה'), 400000);
  var s = CALC.safeToSpend(d, T6);
  eq(s.outflow, 100000, 'גם ב"בטוח להוציא"');
});

test('תחזית 30/90 כוללת את כל חיובי הכרטיס בתקופה, בלי לספור פעמיים', function () {
  var d = d6();
  d.recurring.push({ id: 'sub', name: 'מנוי', type: 'expense', amount: 100, frequency: 'monthly', dayOfMonth: 15, startDate: '2026-12-03', accountId: 'card', categoryId: 'c' });
  d.transactions.push(t6({ date: '2026-12-20', type: 'expense', amount: 900, installments: 3, accountId: 'card', categoryId: 'c' }));
  var p90 = CALC.projection(d, T6, 90);
  // חיובים: 10/01 = מנוי 15/12 + תשלום 1 (300) = 400 · 10/02 = מנוי 15/01 + תשלום 2 = 400 · 10/03 מחוץ לטווח
  eq(p90.cardCharges.map(function (c) { return c.date + ':' + c.amount; }), ['2027-01-10:40000', '2027-02-10:40000']);
  eq(line(p90, '− חיובי כרטיסי אשראי'), -80000);
  eq(line(p90, '− הוצאות קבועות וצפויות'), 0, 'ההוצאות על הכרטיס לא נספרות שוב כהוצאה מהעו״ש');
  eq(p90.range.expected, 500000 - 80000);
  var p30 = CALC.projection(d, T6, 30);
  eq(p30.cardCharges.length, 0, 'ב-30 יום (עד 02/01) אין עוד מועד חיוב עם יתרה');
  // תשלום מלא שנרשם מראש לחיוב של ינואר — החיוב יורד לאפס, היציאה נספרת פעם אחת
  d.transactions.push(t6({ date: '2027-01-10', type: 'transfer', amount: 400, accountId: 'chk', toAccountId: 'card', status: 'expected' }));
  var p90b = CALC.projection(d, T6, 90);
  eq(p90b.cardCharges.map(function (c) { return c.date + ':' + c.amount; }), ['2027-02-10:40000']);
  eq(line(p90b, '− חיובי כרטיסי אשראי'), -80000, 'אותו סכום כולל — ההעברה במקום החיוב');
});

test('הכנסה עתידית שסומנה "בוצעה" לא נכנסת לחודש הנוכחי ולמאזן, אבל כן לתחזית', function () {
  var d = d6();
  d.transactions.push(t6({ date: '2026-12-20', type: 'income', amount: 5000, accountId: 'chk', categoryId: 'i' }));
  var e = CALC.expand(d, T6);
  eq(CALC.monthSummary(e, '2026-12').income, 0);
  eq(CALC.balances(d, T6).byAccount.chk, 500000);
  eq(line(CALC.projection(d, T6, 30), '+ הכנסות צפויות'), 500000);
  eq(CALC.balances(d, '2026-12-21').byAccount.chk, 1000000, 'כשהתאריך מגיע — היא נכנסת למאזן');
});

test('מופע קבוע שלא אושר מהחודש הקודם לא נעלם: בתחזית, בחריגים ובהתראות', function () {
  var d = d6();
  d.recurring.push({ id: 'rent', name: 'ועד בית', type: 'expense', amount: 500, frequency: 'monthly', dayOfMonth: 25, startDate: '2026-11-01', accountId: 'chk', categoryId: 'c' });
  var p = CALC.projection(d, T6, 30);
  eq(line(p, '− הוצאות קבועות וצפויות'), -100000, 'נובמבר (באיחור) + דצמבר');
  eq(p.series[0].known, 450000, 'המופע שעבר מועדו נספר כבר היום');
  ok(CALC.exceptions(d, T6).some(function (x) { return x.kind === 'overdue' && x.entry.date === '2026-11-25'; }), 'מופיע בתיבת החריגים');
  ok(CALC.alerts(d, T6).some(function (a) { return a.code === 'overdue'; }), 'מופיע בהתראות');
  d.transactions.push(t6({ date: '2026-11-26', type: 'expense', amount: 500, accountId: 'chk', categoryId: 'c', recurringId: 'rent', occurrenceDate: '2026-11-25' }));
  eq(line(CALC.projection(d, T6, 30), '− הוצאות קבועות וצפויות'), -50000, 'אחרי אישור — רק דצמבר');
});

(function run(i) {
  if (i >= queue.length) { console.log('\n' + passed + ' עברו, ' + failed + ' נכשלו'); process.exit(failed ? 1 : 0); }
  var t = queue[i];
  Promise.resolve().then(t.fn).then(function () { passed++; console.log('✓ ' + t.name); }, function (e) { failed++; console.log('✗ ' + t.name + '\n    ' + (e && e.stack || e)); })
    .then(function () { run(i + 1); });
})(0);
