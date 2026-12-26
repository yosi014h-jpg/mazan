/*
 * בדיקות אוטומטיות — חישובים, שרת, סנכרון, משקי בית והרשאות.
 * הרצה: node tests/unit.test.js
 */
'use strict';
var U = require('../app/js/util.js');
var CALC = require('../app/js/calc.js');
var SyncEngine = require('../app/js/sync.js');
var Core = require('../shared/server-core.js');
// בקשות בבדיקות שלא ציינו גרסת פרוטוקול — מקבלות את הנוכחית (בדיקת אי־התאמה מעבירה api במפורש)
(function () { var _h = Core.handle; Core.handle = function (req, ctx) { if (req && req.api === undefined) req.api = (typeof SCHEMA !== 'undefined' ? SCHEMA : require('../app/js/schema.js')).API_VERSION; return _h(req, ctx); }; })();


var passed = 0, failed = 0, queue = [];
function test(name, fn) { queue.push({ name: name, fn: fn }); }
function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || 'ערכים שונים') + ': ציפיתי ' + JSON.stringify(b) + ', קיבלתי ' + JSON.stringify(a));
}
function ok(c, msg) { if (!c) throw new Error(msg || 'התנאי לא התקיים'); }

// ---------- עזרי נתונים ----------
var T = '2026-12-01';
function acc(id, type, opening, extra) {
  return Object.assign({ id: id, name: id, type: type, openingBalance: opening, openingDate: '2026-11-01', includeInTotal: true, version: 1 }, extra || {});
}
function cat(id, kind) { return { id: id, name: id, kind: kind || 'expense', version: 1 }; }
function tx(o) { return Object.assign({ id: U.uuid(), status: 'done', version: 1 }, o); }
function baseData() {
  return { transactions: [], accounts: [], categories: [cat('food'), cat('salary', 'income'), cat('rent')], recurring: [], budgets: [], funds: [], reconciliations: [], settings: [] };
}

// =====================================================================
// חישובים — דוגמאות א–ד מהאפיון
// =====================================================================
test('א. עו״ש ‎-2,000 במסגרת 10,000 → חובה 2,000, מרחק 8,000', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', -2000, { creditLimit: 10000 }));
  var b = CALC.balances(d, T);
  eq(b.debt, 200000, 'חובה באגורות'); eq(b.limit, 1000000); eq(b.distanceToLimit, 800000);
});

test('ב. קנייה באשראי 300 ואז תשלום לכרטיס 300 → הוצאה 300, המאזן יורד ב־300 בלבד', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 5000), acc('card', 'credit', 0, { billingDay: 10 }));
  var before = CALC.balances(d, T).total;
  d.transactions.push(tx({ date: '2026-11-05', type: 'expense', amount: 300, accountId: 'card', categoryId: 'food' }));
  d.transactions.push(tx({ date: '2026-11-10', type: 'transfer', amount: 300, accountId: 'chk', toAccountId: 'card' }));
  var e = CALC.expand(d, T);
  eq(CALC.monthSummary(e, '2026-11').expense, 30000, 'הוצאות החודש');
  eq(CALC.monthSummary(e, '2026-11').income, 0);
  eq(CALC.balances(d, T, e).total - before, -30000, 'שינוי במאזן הכולל');
  eq(CALC.balances(d, T, e).byAccount.card, 0, 'הכרטיס סולק');
});

test('ג. העברה 500 מעו״ש לחיסכון → הכנסות 0, הוצאות 0, מאזן ללא שינוי', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 1000), acc('sav', 'savings', 0));
  var before = CALC.balances(d, T).total;
  d.transactions.push(tx({ date: '2026-11-12', type: 'transfer', amount: 500, accountId: 'chk', toAccountId: 'sav' }));
  var e = CALC.expand(d, T), m = CALC.monthSummary(e, '2026-11');
  eq(m.income, 0); eq(m.expense, 0);
  eq(CALC.balances(d, T, e).total, before);
  eq(CALC.balances(d, T, e).byAccount.sav, 50000);
});

test('ד. הכנסה צפויה 8,000, קבועות 5,000, הפרשה 1,000, ביטחון 500, יתרה ‎-2,000 → ‎-500 לתקופה, 0 ליום', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', -2000, { creditLimit: 10000, safetyBalance: 500 }));
  d.recurring.push({ id: 'r1', name: 'משכורת', type: 'income', amount: 8000, frequency: 'monthly', dayOfMonth: 10, startDate: '2026-12-01', accountId: 'chk', categoryId: 'salary', active: true });
  d.recurring.push({ id: 'r2', name: 'שכר דירה', type: 'expense', amount: 5000, frequency: 'monthly', dayOfMonth: 15, startDate: '2026-12-01', accountId: 'chk', categoryId: 'rent', active: true, essential: true });
  d.settings.push({ id: 'goalMode', key: 'goalMode', value: 'surplus' }, { id: 'goalSurplus', key: 'goalSurplus', value: 1000 });
  var s = CALC.safeToSpend(d, T);
  eq(s.period, -50000, 'בטוח לתקופה'); eq(s.today, 0, 'בטוח היום'); eq(s.shortfall, 50000, 'חוסר');
  ok(/חסרים/.test(s.explanation), 'הסבר על החוסר');
  ok(s.week === 0, 'שבוע לא שלילי');
});

test('חישוב באגורות — בלי שגיאות float (0.1+0.2)', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 0));
  d.transactions.push(tx({ date: '2026-11-02', type: 'expense', amount: 0.1, accountId: 'chk', categoryId: 'food' }));
  d.transactions.push(tx({ date: '2026-11-02', type: 'expense', amount: 0.2, accountId: 'chk', categoryId: 'food' }));
  eq(CALC.balances(d, T).byAccount.chk, -30);
  eq(U.toAg('12.345'), 1235); eq(U.toAg('-7.5'), -750); eq(U.toAg(19.99), 1999);
});

test('צפויה/ממתינה לא משנה מאזן נוכחי אבל נכנסת לתחזית', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 1000));
  d.transactions.push(tx({ date: '2026-12-05', type: 'expense', amount: 400, accountId: 'chk', categoryId: 'food', status: 'pending' }));
  eq(CALC.balances(d, T).total, 100000);
  var f = CALC.forecast(d, T, 10);
  eq(f.series[10].known, 60000);
});

test('החזר מקושר מקטין את ההוצאה המקורית; "החזר כהכנסה" נספר כהכנסה', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 0));
  var orig = tx({ date: '2026-11-03', type: 'expense', amount: 200, accountId: 'chk', categoryId: 'food' });
  d.transactions.push(orig, tx({ date: '2026-11-08', type: 'refund', amount: 50, accountId: 'chk', linkedId: orig.id }));
  var m = CALC.monthSummary(CALC.expand(d, T), '2026-11');
  eq(m.expense, 15000); eq(m.income, 0); eq(m.byCategory.food, 15000);
  d.transactions[1].refundAsIncome = true;
  m = CALC.monthSummary(CALC.expand(d, T), '2026-11');
  eq(m.expense, 20000); eq(m.income, 5000);
});

test('עסקה בתשלומים נפרסת לפי חודשי החיוב, יתרה עתידית כצפויה', function () {
  var d = baseData();
  d.accounts.push(acc('card', 'credit', 0));
  d.transactions.push(tx({ date: '2026-11-20', type: 'expense', amount: 1000, installments: 3, accountId: 'card', categoryId: 'food' }));
  var e = CALC.expand(d, T);
  eq(CALC.monthSummary(e, '2026-11').expense, 33333);
  eq(CALC.monthSummary(e, '2026-12').expense, 0, 'דצמבר עוד לא חויב (01/12 < 20/12)');
  var fut = e.filter(function (x) { return x.src === 'installment' && x.status === 'expected'; });
  eq(fut.length, 2); eq(fut[1].amount, 33334, 'התשלום האחרון סוגר עיגול');
});

test('תבנית קבועה: מופע מאושר/מדולג לא נספר פעמיים; מופע שלא אושר מחודשים קודמים נשאר צפוי', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 0));
  d.recurring.push({ id: 'r', name: 'חשמל', type: 'expense', amount: 300, frequency: 'monthly', dayOfMonth: 5, startDate: '2026-01-05', accountId: 'chk', categoryId: 'rent' });
  var e = CALC.expand(d, '2026-12-01', '2027-02-28').filter(function (x) { return x.recurringId === 'r'; });
  eq(e.map(function (x) { return x.date; }), ['2026-10-05', '2026-11-05', '2026-12-05', '2027-01-05', '2027-02-05'], 'כולל מופעים שלא אושרו בחודשיים הקודמים');
  ok(e[0].overdue && e[1].overdue, 'מסומנים "עבר מועד"');
  d.transactions.push(tx({ date: '2026-10-05', type: 'expense', amount: 300, accountId: 'chk', categoryId: 'rent', recurringId: 'r', occurrenceDate: '2026-10-05' }));
  d.transactions.push(tx({ date: '2026-11-05', type: 'expense', amount: 300, accountId: 'chk', categoryId: 'rent', recurringId: 'r', occurrenceDate: '2026-11-05', status: 'skipped' }));
  d.transactions.push(tx({ date: '2026-12-06', type: 'expense', amount: 320, accountId: 'chk', categoryId: 'rent', recurringId: 'r', occurrenceDate: '2026-12-05' }));
  d.transactions.push(tx({ date: '2027-01-05', type: 'expense', amount: 300, accountId: 'chk', categoryId: 'rent', recurringId: 'r', occurrenceDate: '2027-01-05', status: 'skipped' }));
  e = CALC.expand(d, '2026-12-01', '2027-02-28').filter(function (x) { return x.recurringId === 'r'; });
  eq(e.map(function (x) { return x.date + ':' + x.status + ':' + x.amount; }), ['2026-10-05:done:30000', '2026-12-06:expected:32000', '2027-02-05:expected:30000'], 'דצמבר עתידי ביחס ל-01/12 → צפוי');
  eq(CALC.priceChanges(d).length, 1, 'זוהתה התייקרות');
  eq(CALC.occurrences({ frequency: 'monthly', dayOfMonth: 31, startDate: '2026-01-31' }, '2026-02-01', '2026-04-30'), ['2026-02-28', '2026-03-31', '2026-04-30']);
});

test('אזור זמן: 23:30 UTC ב־31/12 הוא כבר 01/01 בירושלים', function () {
  eq(U.today(new Date('2026-12-31T23:30:00Z')), '2027-01-01');
  eq(U.nowTime(new Date('2026-07-01T21:15:00Z')), '00:15'); // שעון קיץ +3
});

test('תחזית סטטיסטית משלימה רק את מה שלא הוצא בקטגוריה החודש', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 10000, { openingDate: '2026-08-01' }));
  ['2026-09', '2026-10', '2026-11'].forEach(function (mk) { d.transactions.push(tx({ date: mk + '-10', type: 'expense', amount: 1000, accountId: 'chk', categoryId: 'food' })); });
  d.transactions.push(tx({ date: '2026-12-02', type: 'expense', amount: 600, accountId: 'chk', categoryId: 'food' }));
  var f = CALC.forecast(d, '2026-12-03', 28);
  var end = f.series.filter(function (p) { return p.date === '2026-12-31'; })[0];
  // 10,000 − 3,000 − 600 (בוצע) − 400 (השלמה בלבד) = 6,000
  eq(end.expected, 600000);
});

test('צפי יתרה לדוגמה מספרית — פירוק מלא, נקודה נמוכה ותאריך הגעה לאפס', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', -2000, { openingDate: '2026-12-01', creditLimit: 10000 }), acc('card', 'credit', 0, { openingDate: '2026-12-01', billingDay: 10 }));
  ['2026-09', '2026-10', '2026-11'].forEach(function (mk) { d.transactions.push(tx({ date: mk + '-10', type: 'expense', amount: 1000, accountId: 'chk', categoryId: 'food' })); });
  d.transactions.push(tx({ date: '2026-12-02', type: 'expense', amount: 600, accountId: 'chk', categoryId: 'food' }));
  d.transactions.push(tx({ date: '2026-12-02', type: 'expense', amount: 300, accountId: 'card', categoryId: 'food' }));
  d.recurring.push({ id: 'sal', name: 'משכורת', type: 'income', amount: 8000, frequency: 'monthly', dayOfMonth: 10, startDate: '2026-12-03', accountId: 'chk', categoryId: 'salary' });
  d.recurring.push({ id: 'rent', name: 'שכר דירה', type: 'expense', amount: 4900, frequency: 'monthly', dayOfMonth: 15, startDate: '2026-12-03', accountId: 'chk', categoryId: 'rent' });
  d.settings.push({ id: 'goalMode', key: 'goalMode', value: 'surplus' }, { id: 'goalSurplus', key: 'goalSurplus', value: 1000 });
  var p = CALC.projection(d, '2026-12-03', 28);
  var L = {}; p.lines.forEach(function (l) { L[l.label] = l.value; });
  // −2,600 + 8,000 − 4,900 − 300 (כרטיס) − 100 (השלמת מזון: חציון 1,000 פחות 900 שכבר הוצאו) = 100
  eq(L['יתרה נוכחית בעו״ש'], -260000); eq(L['+ הכנסות צפויות'], 800000); eq(L['− הוצאות קבועות וצפויות'], -490000);
  eq(L['− חיובי כרטיסי אשראי'], -30000); eq(L['− הוצאות משתנות (הערכה)'], -10000); eq(L['= יתרה צפויה'], 10000);
  eq(L['− הפרשה ליציאה מהחובה'], -Math.round(100000 * 28 / 30.44)); eq(L['= יתרה צפויה פנויה'], 10000 - 91984);
  eq(p.lowest.expected, { date: '2026-12-09', value: -262414 }, 'הנקודה הנמוכה — יום לפני המשכורת');
  eq(p.reachZero, '2026-12-10');
  eq(p.series[p.series.length - 1].date, '2026-12-31');
});

test('חודש תקציבי שמתחיל ביום המשכורת', function () {
  eq(CALC.periodOf('2026-12-03', 10), { start: '2026-11-10', end: '2026-12-09' });
  eq(CALC.periodOf('2026-12-10', 10), { start: '2026-12-10', end: '2027-01-09' });
  eq(CALC.periodOf('2026-12-03', 1), { start: '2026-12-01', end: '2026-12-31' });
});

test('סימולטור "מה אם": קנייה עתידית לא נרשמת ומשנה את התחזית', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 1000, { openingDate: '2026-12-01' }));
  var w = CALC.whatIf(d, '2026-12-03', { amount: 600, installments: 3, categoryId: 'food' }, 90);
  eq(w.monthly, 20000); eq(d.transactions.length, 0, 'לא נרשמה תנועה');
  eq(w.endBefore - w.endAfter, 60000, 'כל שלושת התשלומים בתוך 90 יום');
  ok(w.lowestDelta < 0);
});

test('תיבת חריגים: בלי קטגוריה, כפילות חשודה, פער מול הבנק', function () {
  var d = baseData();
  d.accounts.push(acc('chk', 'checking', 0));
  d.transactions.push(tx({ date: '2026-11-20', type: 'expense', amount: 50, accountId: 'chk' }));
  d.transactions.push(tx({ date: '2026-11-21', type: 'expense', amount: 99.9, accountId: 'chk', categoryId: 'food' }));
  d.transactions.push(tx({ date: '2026-11-22', type: 'expense', amount: 99.9, accountId: 'chk', categoryId: 'food' }));
  d.reconciliations.push({ id: 'rc', accountId: 'chk', date: '2026-11-30', actual: 100, computed: 0, gap: 100, resolution: 'open' });
  var k = CALC.exceptions(d, T).map(function (x) { return x.kind; }).sort();
  eq(k, ['duplicate', 'gap', 'noCategory']);
});

// =====================================================================
// שרת + סנכרון
// =====================================================================
function server(ownerEmail) { return Core.memoryContext({ ownerEmail: ownerEmail }); }
function call(ctx, email, payload) { payload.idToken = 'test:' + email; return Core.handle(JSON.parse(JSON.stringify(payload)), ctx); }

/** מכשיר מדומה: מנוע סנכרון אמיתי מול השרת בזיכרון, עם מתג רשת */
function device(ctx, email, householdId, name) {
  var stored = null, net = { online: true, dropResponse: false };
  var eng = SyncEngine.create({
    load: function () { return Promise.resolve(stored ? JSON.parse(stored) : null); },
    persist: function (s) { stored = JSON.stringify(s); return Promise.resolve(); },
    transport: function (p) {
      if (!net.online) return Promise.reject(new Error('אין רשת'));
      var res = Core.handle(JSON.parse(JSON.stringify(p)), ctx);
      if (net.dropResponse) { net.dropResponse = false; return Promise.reject(new Error('החיבור נקטע')); }
      return Promise.resolve(JSON.parse(JSON.stringify(res)));
    },
    getToken: function () { return Promise.resolve('test:' + email); },
    deviceId: name, userLabel: email, householdId: householdId,
    isOnline: function () { return net.online; }
  });
  eng.net = net;
  return eng.init().then(function () { return eng; });
}

function household(ownerEmail, name) {
  var ctx = server(ownerEmail);
  var r = call(ctx, ownerEmail, { action: 'createHousehold', name: name || 'בית', displayName: 'בעלים' });
  ok(r.ok, 'יצירת משק בית: ' + r.error);
  return { ctx: ctx, id: r.household.householdId };
}
function seedAccounts(eng) {
  return eng.upsert('accounts', { id: 'acc-checking-1', name: 'עו״ש', type: 'checking', openingBalance: 0, openingDate: '2026-11-01', includeInTotal: true })
    .then(function () { return eng.upsert('categories', { id: 'cat-food-0001', name: 'מזון', kind: 'expense' }); })
    .then(function () { return eng.sync(); });
}

test('ה. אותה פעולה נשלחת פעמיים (החיבור נקטע אחרי שהשרת שמר) → שורה אחת בלבד', function () {
  var H = household('dani@x.com');
  var a;
  return device(H.ctx, 'dani@x.com', H.id, 'phone').then(function (d) { a = d; return seedAccounts(a); })
    .then(function () { return a.upsert('transactions', { date: '2026-12-01', type: 'expense', amount: 42.5, accountId: 'acc-checking-1', categoryId: 'cat-food-0001', status: 'done' }); })
    .then(function () { a.net.dropResponse = true; return a.sync(); })
    .then(function (st) {
      eq(st.state, 'error', 'הסנכרון הראשון נכשל מבחינת המכשיר');
      eq(H.ctx.store.rowCount('transactions'), 1, 'השרת כבר שמר');
      eq(a.queue().length, 1, 'הפעולה נשארה בתור עם אותו מזהה');
      return a.sync();
    })
    .then(function (st) {
      eq(st.state, 'synced');
      eq(H.ctx.store.rowCount('transactions'), 1, 'אין כפילות בשרת');
      eq(a.list('transactions').length, 1);
      ok(H.ctx.store.auditLog().some(function (l) { return l.action === 'create'; }));
      // שליחה ידנית חוזרת של אותו opId
      var op = { opId: 'manual-op-12345', entity: 'transactions', baseVersion: 0, record: { id: 'tx-manual-0001', date: '2026-12-02', type: 'expense', amount: 10, accountId: 'acc-checking-1', categoryId: 'cat-food-0001', status: 'done' } };
      var r1 = call(H.ctx, 'dani@x.com', { action: 'push', householdId: H.id, ops: [op] });
      var r2 = call(H.ctx, 'dani@x.com', { action: 'push', householdId: H.id, ops: [op] });
      eq(r1.results[0].status, 'applied'); eq(r2.results[0].status, 'duplicate');
      eq(H.ctx.store.rowCount('transactions'), 2);
    });
});

test('ו. אותה תנועה נערכת בשני מכשירים במקביל → קונפליקט לבחירה, בלי דריסה', function () {
  var H = household('dani@x.com'), a, b, id;
  call(H.ctx, 'dani@x.com', { action: 'invite', householdId: H.id, email: 'ruti@x.com', role: 'member' });
  return device(H.ctx, 'dani@x.com', H.id, 'phone').then(function (d) { a = d; return seedAccounts(a); })
    .then(function () { return a.upsert('transactions', { date: '2026-12-01', type: 'expense', amount: 100, accountId: 'acc-checking-1', categoryId: 'cat-food-0001', status: 'done', description: 'מקור' }); })
    .then(function (r) { id = r.id; return a.sync(); })
    .then(function () { return device(H.ctx, 'dani@x.com', H.id, 'laptop'); })
    .then(function (d) { b = d; return b.sync(); })
    .then(function () {
      eq(b.get('transactions', id).description, 'מקור');
      return Promise.all([a.upsert('transactions', { id: id, amount: 120, description: 'עריכה בטלפון' }), b.upsert('transactions', { id: id, amount: 150, description: 'עריכה במחשב' })]);
    })
    .then(function () { return a.sync(); })
    .then(function () { return b.sync(); })
    .then(function (st) {
      eq(st.state, 'conflict', 'המכשיר השני רואה קונפליקט');
      var c = b.conflicts()[0];
      eq(c.mine.description, 'עריכה במחשב'); eq(c.server.description, 'עריכה בטלפון');
      eq(H.ctx.store.get('transactions', id).amount, 120, 'השרת לא נדרס');
      ok(H.ctx.store.auditLog().some(function (l) { return l.action === 'conflict'; }), 'נרשם ביומן');
      return b.resolveConflict('transactions', id, 'mine');
    })
    .then(function () { return a.sync(); })
    .then(function () {
      eq(H.ctx.store.get('transactions', id).amount, 150, 'אחרי בחירה מפורשת');
      eq(a.get('transactions', id).amount, 150, 'המכשיר הראשון קיבל את ההחלטה');
      eq(b.conflicts().length, 0);
    });
});

test('בדיקת קבלה: שני מכשירים מזינים בו־זמנית, אחד אופליין — בסוף הכול זהה ובלי כפילויות', function () {
  var H = household('dani@x.com'), a, b;
  call(H.ctx, 'dani@x.com', { action: 'invite', householdId: H.id, email: 'ruti@x.com', role: 'member' });
  var inv = Core.handle({ action: 'invite', idToken: 'test:dani@x.com', householdId: H.id, email: 'ruti@x.com', role: 'member' }, H.ctx);
  ok(call(H.ctx, 'ruti@x.com', { action: 'acceptInvite', token: inv.token }).ok, 'רותי הצטרפה');
  function add(eng, amount, desc) { return eng.upsert('transactions', { date: '2026-12-01', type: 'expense', amount: amount, accountId: 'acc-checking-1', categoryId: 'cat-food-0001', status: 'done', description: desc }); }
  return device(H.ctx, 'dani@x.com', H.id, 'dani-phone').then(function (d) { a = d; return seedAccounts(a); })
    .then(function () { return device(H.ctx, 'ruti@x.com', H.id, 'ruti-phone'); })
    .then(function (d) { b = d; return b.sync(); })
    .then(function () {
      b.net.online = false; // רותי בלי אינטרנט
      return Promise.all([add(a, 10, 'א1'), add(a, 20, 'א2'), add(b, 30, 'ב1'), add(b, 40, 'ב2'), add(b, 50, 'ב3')]);
    })
    .then(function () { return Promise.all([a.sync(), b.sync()]); })
    .then(function (st) {
      eq(st[1].state, 'offline'); eq(b.queue().length, 3, 'שלוש תנועות ממתינות בתור');
      eq(H.ctx.store.rowCount('transactions'), 2);
      b.net.online = true;
      return b.sync().then(function () { return b.sync(); });
    })
    .then(function () { return a.sync(); })
    .then(function () {
      var srv = H.ctx.store.all('transactions').map(function (t) { return t.description; }).sort();
      eq(srv, ['א1', 'א2', 'ב1', 'ב2', 'ב3']);
      var la = a.list('transactions').map(function (t) { return t.id + t.version; }).sort();
      var lb = b.list('transactions').map(function (t) { return t.id + t.version; }).sort();
      eq(la, lb, 'שני המכשירים זהים');
      eq(la.length, 5);
      eq(b.status().state, 'synced');
    });
});

test('תקינות בשרת: סכום שלילי, תאריך שגוי וקטגוריה לא קיימת נדחים', function () {
  var H = household('dani@x.com');
  return device(H.ctx, 'dani@x.com', H.id, 'p').then(function (a) {
    return seedAccounts(a).then(function () {
      var bad = [
        { amount: -5, date: '2026-12-01', categoryId: 'cat-food-0001' },
        { amount: 5.123, date: '2026-12-01', categoryId: 'cat-food-0001' },
        { amount: 5, date: '2026-02-30', categoryId: 'cat-food-0001' },
        { amount: 5, date: '2026-12-01', categoryId: 'no-such-category' }
      ];
      var r = call(H.ctx, 'dani@x.com', { action: 'push', householdId: H.id, ops: bad.map(function (b, i) {
        return { opId: 'bad-op-000' + i, entity: 'transactions', baseVersion: 0, record: Object.assign({ id: 'bad-tx-000' + i, type: 'expense', accountId: 'acc-checking-1', status: 'done' }, b) };
      }) });
      eq(r.results.map(function (x) { return x.status; }), ['invalid', 'invalid', 'invalid', 'invalid']);
      eq(H.ctx.store.rowCount('transactions'), 0);
    });
  });
});

// =====================================================================
// משקי בית, הרשאות ובידוד
// =====================================================================
test('רק בעל ה־Drive שפרס את השרת יכול לפתוח בו משק בית', function () {
  var ctx = server('owner@x.com');
  var r = call(ctx, 'stranger@x.com', { action: 'createHousehold', name: 'גניבה' });
  eq(r.ok, false); eq(r.errorCode, 'not_owner');
  var me = call(ctx, 'owner@x.com', { action: 'me' });
  eq(me.canClaim, true);
  ok(call(ctx, 'owner@x.com', { action: 'createHousehold', name: 'שלנו' }).ok);
  eq(call(ctx, 'owner@x.com', { action: 'createHousehold', name: 'שוב' }).errorCode, 'claimed');
});

test('בדיקת קבלה: משתמש ממשק בית א׳ לא ניגש לנתוני ב׳, גם בשינוי ידני של מזהים', function () {
  var A = household('dani@x.com', 'הנפלינג'), B = household('dan@y.com', 'כהן');
  ok(call(B.ctx, 'dan@y.com', { action: 'push', householdId: B.id, ops: [{ opId: 'seed-b-0001', entity: 'accounts', baseVersion: 0, record: { id: 'acc-b-000001', name: 'סודי', type: 'checking', openingBalance: 99999 } }] }).results[0].status === 'applied');
  // דני פונה לשרת של ב׳ עם המזהה של משק הבית שלו
  var r1 = call(B.ctx, 'dani@x.com', { action: 'pull', householdId: A.id, since: 0 });
  // דני פונה לשרת של ב׳ עם המזהה האמיתי של ב׳ (שהשיג איכשהו)
  var r2 = call(B.ctx, 'dani@x.com', { action: 'pull', householdId: B.id, since: 0 });
  var r3 = call(B.ctx, 'dani@x.com', { action: 'push', householdId: B.id, ops: [{ opId: 'evil-op-0001', entity: 'accounts', baseVersion: 1, record: { id: 'acc-b-000001', name: 'נפרץ', type: 'checking', openingBalance: 0 } }] });
  var r4 = call(B.ctx, 'dani@x.com', { action: 'members', householdId: B.id });
  [r1, r2, r3, r4].forEach(function (r, i) { eq(r.ok, false, 'בקשה ' + (i + 1)); eq(r.code, 403); eq(r.errorCode, 'not_member'); ok(!r.records && !r.members); });
  eq(B.ctx.store.get('accounts', 'acc-b-000001').name, 'סודי');
  // דן עם מזהה לא נכון בשרת של עצמו — גם נדחה (המזהה לא נותן הרשאה, רק בוחר שרת)
  eq(call(B.ctx, 'dan@y.com', { action: 'pull', householdId: A.id }).errorCode, 'not_member');
  // טוקן מזויף
  eq(Core.handle({ action: 'pull', idToken: 'forged', householdId: B.id }, B.ctx).code, 401);
});

test('בדיקת קבלה: אדם חדש רואה רק "פתח משק בית" או "בקש להצטרף", בלי שום נתון', function () {
  var A = household('dani@x.com', 'הנפלינג');
  call(A.ctx, 'dani@x.com', { action: 'push', householdId: A.id, ops: [{ opId: 'seed-a-0001', entity: 'accounts', baseVersion: 0, record: { id: 'acc-a-000001', name: 'עו״ש', type: 'checking' } }] });
  var me = call(A.ctx, 'new@z.com', { action: 'me' });
  eq(me.ok, true); eq(me.membership, null); eq(me.canClaim, false); eq(me.invites, []);
  var keys = Object.keys(me).sort();
  eq(keys, ['canClaim', 'claimed', 'householdId', 'invites', 'me', 'membership', 'ok', 'requests', 'server'].sort());
  ok(JSON.stringify(me).indexOf('הנפלינג') < 0, 'שם משק הבית לא נחשף');
  // בקשה עם קוד שגוי / נכון — אותה תשובה
  var code = call(A.ctx, 'dani@x.com', { action: 'members', householdId: A.id }).household.joinCode;
  var wrong = call(A.ctx, 'new@z.com', { action: 'requestJoin', code: 'AAAAA-BBBBB' });
  var right = call(A.ctx, 'new@z.com', { action: 'requestJoin', code: code, message: 'אני הגיס' });
  eq(wrong.message, right.message, 'אין הבדל בין קוד נכון לשגוי');
  // עדיין אין גישה לפני אישור
  eq(call(A.ctx, 'new@z.com', { action: 'pull', householdId: A.id }).errorCode, 'not_member');
  var reqs = call(A.ctx, 'dani@x.com', { action: 'members', householdId: A.id }).requests;
  eq(reqs.length, 1); eq(reqs[0].message, 'אני הגיס');
  ok(call(A.ctx, 'dani@x.com', { action: 'decideRequest', householdId: A.id, requestId: reqs[0].requestId, approve: true, role: 'viewer' }).ok);
  eq(call(A.ctx, 'new@z.com', { action: 'pull', householdId: A.id }).ok, true, 'אחרי אישור יש גישה');
});

test('הזמנה: חד־פעמית, קשורה למייל, פגת תוקף; קישור לבדו לא נותן גישה', function () {
  var now = new Date('2026-12-01T10:00:00Z');
  var ctx = Core.memoryContext({ ownerEmail: 'dani@x.com', clock: function () { return now.toISOString(); } });
  var hid = call(ctx, 'dani@x.com', { action: 'createHousehold', name: 'בית' }).household.householdId;
  var inv = call(ctx, 'dani@x.com', { action: 'invite', householdId: hid, email: 'Ruti@X.com', role: 'member' });
  ok(inv.ok && inv.token.length === 64);
  eq(call(ctx, 'thief@x.com', { action: 'acceptInvite', token: inv.token }).errorCode, 'bad_invite', 'מייל אחר');
  ok(call(ctx, 'ruti@x.com', { action: 'acceptInvite', token: inv.token }).ok, 'המייל המוזמן');
  eq(call(ctx, 'ruti@x.com', { action: 'acceptInvite', token: inv.token }).errorCode, 'bad_invite', 'שימוש שני');
  var inv2 = call(ctx, 'dani@x.com', { action: 'invite', householdId: hid, email: 'late@x.com' });
  now = new Date('2026-12-09T10:00:01Z');
  eq(call(ctx, 'late@x.com', { action: 'acceptInvite', token: inv2.token }).errorCode, 'bad_invite', 'פג תוקף');
  ok(!JSON.stringify(ctx.registry.all('invites')).includes(inv.token), 'הטוקן לא נשמר בשרת — רק טביעה');
});

test('תפקידים: צופה קורא בלבד, חבר רק תנועות, מנהל מזמין; בעלים = בעל ה-Drive בלבד', function () {
  var H = household('dani@x.com');
  function join(email, role) {
    var i = call(H.ctx, 'dani@x.com', { action: 'invite', householdId: H.id, email: email, role: role });
    ok(call(H.ctx, email, { action: 'acceptInvite', token: i.token }).ok);
  }
  join('viewer@x.com', 'viewer'); join('member@x.com', 'member'); join('mgr@x.com', 'manager');
  call(H.ctx, 'dani@x.com', { action: 'push', householdId: H.id, ops: [
    { opId: 'seed-role-01', entity: 'accounts', baseVersion: 0, record: { id: 'acc-role-0001', name: 'עו״ש', type: 'checking' } },
    { opId: 'seed-role-02', entity: 'categories', baseVersion: 0, record: { id: 'cat-role-0001', name: 'מזון', kind: 'expense' } }] });
  function txOp(id) { return { opId: 'op-' + id + '-xxxxxxx', entity: 'transactions', baseVersion: 0, record: { id: 'tx-' + id + '-xxxxxxx', date: '2026-12-01', type: 'expense', amount: 5, accountId: 'acc-role-0001', categoryId: 'cat-role-0001', status: 'done' } }; }
  eq(call(H.ctx, 'viewer@x.com', { action: 'push', householdId: H.id, ops: [txOp('v')] }).results[0].status, 'invalid');
  eq(call(H.ctx, 'viewer@x.com', { action: 'pull', householdId: H.id }).ok, true);
  eq(call(H.ctx, 'member@x.com', { action: 'push', householdId: H.id, ops: [txOp('m')] }).results[0].status, 'applied');
  eq(call(H.ctx, 'member@x.com', { action: 'push', householdId: H.id, ops: [{ opId: 'op-m-acc-xxxx', entity: 'accounts', baseVersion: 0, record: { id: 'acc-m-0000001', name: 'x', type: 'cash' } }] }).results[0].status, 'invalid');
  eq(call(H.ctx, 'member@x.com', { action: 'invite', householdId: H.id, email: 'a@b.com' }).code, 403);
  ok(call(H.ctx, 'mgr@x.com', { action: 'invite', householdId: H.id, email: 'a@b.com' }).ok);
  var list = call(H.ctx, 'mgr@x.com', { action: 'members', householdId: H.id }).members;
  var owner = list.filter(function (m) { return m.role === 'owner'; })[0], mem = list.filter(function (m) { return m.role === 'member'; })[0];
  eq(call(H.ctx, 'mgr@x.com', { action: 'removeMember', householdId: H.id, memberId: owner.id }).ok, false, 'מנהל לא מסיר את בעל ה-Drive');
  eq(call(H.ctx, 'dani@x.com', { action: 'removeMember', householdId: H.id, memberId: owner.id }).ok, false, 'בעל ה-Drive לא עוזב (רק מחיקה)');
  eq(call(H.ctx, 'dani@x.com', { action: 'transferOwnership', householdId: H.id, memberId: mem.id }).errorCode, 'use_export', 'העברת בעלות רק דרך ייצוא ושחזור');
  var mgrId = list.filter(function (m) { return m.role === 'manager'; })[0].id;
  eq(call(H.ctx, 'dani@x.com', { action: 'changeRole', householdId: H.id, memberId: mgrId, role: 'owner' }).ok, false, 'אי אפשר למנות "בעלים" נוסף');
  eq(call(H.ctx, 'mgr@x.com', { action: 'changeRole', householdId: H.id, memberId: owner.id, role: 'viewer' }).code, 403, 'אי אפשר להוריד את בעל ה-Drive');
  // בעלים "ישן" שהועבר בגרסה קודמת נחשב מנהל
  var legacy = H.ctx.registry.all('members').filter(function (m) { return m.email === 'mgr@x.com'; })[0]; legacy.role = 'owner'; H.ctx.registry.put('members', legacy);
  eq(call(H.ctx, 'mgr@x.com', { action: 'members', householdId: H.id }).household.role, 'manager');
  eq(call(H.ctx, 'mgr@x.com', { action: 'deleteHousehold', householdId: H.id, confirmName: 'בית' }).code, 403, 'רק בעל ה-Drive מוחק');
  var log = call(H.ctx, 'mgr@x.com', { action: 'audit', householdId: H.id }).log;
  ok(log.some(function (l) { return /הזמנה/.test(l.action); }) && log.some(function (l) { return l.action === 'create' && l.entity === 'transactions'; }), 'יומן כולל הזמנות ותנועות');
});

test('חבר שהוסר מאבד גישה מיד — והנתונים נמחקים מהמכשיר שלו בפנייה הבאה', function () {
  var H = household('dani@x.com'), n;
  var i = call(H.ctx, 'dani@x.com', { action: 'invite', householdId: H.id, email: 'ruti@x.com', role: 'member' });
  call(H.ctx, 'ruti@x.com', { action: 'acceptInvite', token: i.token });
  return device(H.ctx, 'dani@x.com', H.id, 'y').then(seedAccounts)
    .then(function () { return device(H.ctx, 'ruti@x.com', H.id, 'n'); })
    .then(function (d) { n = d; return n.sync(); })
    .then(function () {
      eq(n.list('accounts').length, 1);
      var mid = call(H.ctx, 'dani@x.com', { action: 'members', householdId: H.id }).members.filter(function (m) { return m.email === 'ruti@x.com'; })[0].id;
      ok(call(H.ctx, 'dani@x.com', { action: 'removeMember', householdId: H.id, memberId: mid }).ok);
      return n.sync();
    })
    .then(function (st) {
      eq(st.state, 'removed'); eq(n.list('accounts').length, 0, 'הנתונים נמחקו מהמכשיר');
    });
});

// ---------- הרצה ----------
(function run(i) {
  if (i >= queue.length) {
    console.log('\n' + passed + ' עברו, ' + failed + ' נכשלו');
    process.exit(failed ? 1 : 0);
  }
  var t = queue[i];
  Promise.resolve().then(t.fn).then(function () { passed++; console.log('✓ ' + t.name); },
    function (e) { failed++; console.log('✗ ' + t.name + '\n    ' + (e && e.stack || e)); })
    .then(function () { run(i + 1); });
})(0);
