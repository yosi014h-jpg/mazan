/*
 * בדיקות שלב 2: מחשבון תשלומים (מקרר 3,600 ₪), דוחות לפי סיווגים, ייבוא קבצים, זיהוי קבועות, כללי סיווג.
 * הרצה: node tests/stage2.test.js
 */
'use strict';
var fs = require('fs'), path = require('path');
var U = require('../app/js/util.js'), CALC = require('../app/js/calc.js'), INS = require('../app/js/insights.js'), IMP = require('../app/js/importers.js');
var passed = 0, failed = 0, queue = [];
function test(name, fn) { queue.push({ name: name, fn: fn }); }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ': ציפיתי ' + JSON.stringify(b) + ', קיבלתי ' + JSON.stringify(a)); }
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); }
var T = '2026-12-03';
function tx(o) { return Object.assign({ id: U.uuid(), status: 'done', version: 1, time: '12:00' }, o); }
function base() {
  return {
    accounts: [{ id: 'chk', name: 'עו״ש', type: 'checking', openingBalance: 2000, openingDate: T, includeInTotal: true },
      { id: 'card', name: 'ויזה', type: 'credit', openingBalance: 0, openingDate: '2026-08-01', billingDay: 10, includeInTotal: true }],
    categories: [{ id: 'food', name: 'מזון וסופר', kind: 'expense', installmentPolicy: 'single' }, { id: 'elec', name: 'מכשירי חשמל וריהוט', kind: 'expense', installmentPolicy: 'allowed', usefulLifeMonths: 84 },
      { id: 'rent', name: 'דיור', kind: 'expense' }, { id: 'sal', name: 'משכורת', kind: 'income' }, { id: 'tel', name: 'תקשורת ומנויים', kind: 'expense' }],
    transactions: [], recurring: [], budgets: [], funds: [], reconciliations: [], rules: [], settings: []
  };
}

// =====================================================================
// מחשבון תשלומים — המקרה מהאפיון: מקרר ב־3,600 ₪
// =====================================================================
function fridgeData() {
  var d = base();
  d.recurring.push({ id: 'r-sal', name: 'משכורת', type: 'income', amount: 10000, frequency: 'monthly', dayOfMonth: 10, startDate: T, accountId: 'chk', categoryId: 'sal' });
  d.recurring.push({ id: 'r-rent', name: 'שכר דירה', type: 'expense', amount: 6000, frequency: 'monthly', dayOfMonth: 12, startDate: T, accountId: 'chk', categoryId: 'rent', essential: true });
  ['2026-09', '2026-10', '2026-11'].forEach(function (mk) { d.transactions.push(tx({ date: mk + '-15', type: 'expense', amount: 2000, accountId: 'chk', categoryId: 'food' })); });
  d.settings.push({ id: 'savingsTarget', key: 'savingsTarget', value: 1300 });
  return d;
}
test('מקרר 3,600 ₪: המלצה = המספר המינימלי של תשלומים שנכנס בסכום הבטוח', function () {
  var a = INS.installmentAdvisor(fridgeData(), T, { amount: 3600, categoryId: 'elec', mode: 'merchant' });
  // עודף חודשי: 10,000 − 6,000 − 2,000 (חציון משתנות) − 1,300 (יעד חיסכון) = 700 ₪
  var sur = a.limits.filter(function (l) { return l.key === 'surplus'; })[0];
  eq(sur.value, 70000, 'עודף אחרי הפרשה');
  eq(a.safe, 70000, 'הסכום הבטוח = הנמוך מבין הגבולות');
  eq(a.options.map(function (o) { return o.n + ':' + o.monthly; }), ['1:360000', '3:120000', '6:60000', '12:30000']);
  eq(a.recommendation.n, 6, 'ההמלצה'); eq(a.recommendation.monthly, 60000);
  eq(a.options[2].total, 360000, 'תשלומי בית עסק — בלי ריבית');
  eq(a.saving, { months: 6, perMonth: 60000 }, 'חלופת חיסכון מראש: 600 ₪ × 6 חודשים');
  ok(a.options[0].lowestDelta < a.options[2].lowestDelta, 'תשלום אחד מוריד את הנקודה הנמוכה יותר מ־6 תשלומים');
  ok(/6 תשלומים של 600/.test(a.text.replace(/[^\d א-ת]/g, ' ').replace(/\s+/g, ' ')) || /6 תשלומים/.test(a.text), a.text);
});

test('קרדיט עם ריבית מול תשלומי בית עסק', function () {
  var a = INS.installmentAdvisor(fridgeData(), T, { amount: 3600, categoryId: 'elec', mode: 'credit', annualRatePct: 12 });
  var o12 = a.options.filter(function (o) { return o.n === 12; })[0];
  ok(o12.total > 360000 && o12.extraCost > 0, 'בקרדיט העלות הכוללת גבוהה מהמחיר: ' + o12.total);
  eq(o12.monthly, Math.ceil(INS.creditPayment(360000, 12, 12)));
  ok(a.options.some(function (o) { return o.n === 36; }), 'בקרדיט מוצגות גם 24/36');
});

test('כללי קטגוריה: סופר — תשלום אחד בלבד; אורך חיים מגביל פריסה', function () {
  var a = INS.installmentAdvisor(fridgeData(), T, { amount: 3600, categoryId: 'food', mode: 'merchant' });
  ok(a.options.filter(function (o) { return o.n > 1; }).every(function (o) { return !o.allowed; }), 'פריסה לא מותרת לסופר');
  eq(a.recommendation, null); ok(/חסוך|לחסוך/.test(a.text), a.text);
  var d = fridgeData(); d.categories[1].usefulLifeMonths = 6;
  var b = INS.installmentAdvisor(d, T, { amount: 3600, categoryId: 'elec' });
  eq(b.options.filter(function (o) { return o.n === 12; })[0].allowed, false, '12 תשלומים מעבר לאורך החיים');
});

test('גבול תקציב הקטגוריה נכנס לחישוב הסכום הבטוח', function () {
  var d = fridgeData();
  d.budgets.push({ id: 'b', categoryId: 'elec', monthlyAmount: 400 });
  var a = INS.installmentAdvisor(d, T, { amount: 3600, categoryId: 'elec' });
  eq(a.safe, 40000); eq(a.binding.key, 'budget'); eq(a.recommendation.n, 12);
});

// =====================================================================
// דוחות
// =====================================================================
function reportData() {
  var d = base();
  d.transactions.push(
    tx({ date: '2026-11-02', type: 'expense', amount: 412.3, accountId: 'card', categoryId: 'food', subcategory: 'סופר', paidBy: 'דני', tags: ['שבת'] }),
    tx({ date: '2026-11-05', type: 'expense', amount: 99.9, accountId: 'chk', categoryId: 'food', subcategory: 'ירקן', paidBy: 'רותי' }),
    tx({ date: '2026-11-20', type: 'expense', amount: 1200, installments: 3, accountId: 'card', categoryId: 'elec', paidBy: 'דני' }),
    tx({ date: '2026-11-21', type: 'transfer', amount: 500, accountId: 'chk', toAccountId: 'card' }),
    tx({ date: '2026-11-22', type: 'income', amount: 9000, accountId: 'chk', categoryId: 'sal' })
  );
  var orig = d.transactions[0];
  d.transactions.push(tx({ date: '2026-11-25', type: 'refund', amount: 12.3, accountId: 'card', linkedId: orig.id }));
  return d;
}
test('דוח לפי קטגוריה: סכום השורות = סך הדוח = סכום התנועות', function () {
  var d = reportData(), r = INS.report(d, T, { from: '2026-11-01', to: '2026-11-30', kind: 'expense', groupBy: 'category' });
  // מזון: 412.30 + 99.90 − 12.30 (החזר) = 499.90 · חשמל: תשלום 1 מתוך 3 = 400 · העברה לא נספרת
  eq(r.rows.map(function (x) { return x.key + ':' + x.total; }), ['food:49990', 'elec:40000']);
  eq(r.total, 89990); eq(r.reconciled, true);
  // ההתאמה לסכום התנועות במסך התנועות (אותו חודש, אותו בסיס)
  var direct = CALC.monthSummary(CALC.expand(d, T), '2026-11').expense;
  eq(direct, r.total, 'תואם לסך ההוצאות של החודש');
  // ירידה לתנועות: המזהים בשורה מובילים לתנועות שסכומן = שורת הדוח
  var food = r.rows[0], txs = d.transactions.filter(function (t) { return food.txIds.indexOf(t.id) >= 0; });
  eq(txs.length, 3);
  eq(txs.reduce(function (s, t) { return s + (t.type === 'refund' ? -1 : 1) * U.toAg(t.amount); }, 0), food.total, 'הירידה לתנועות מסתכמת לשורה');
});
test('דוח לפי תת־קטגוריה, מי שילם, חשבון, חיוני/גמיש ותגית', function () {
  var d = reportData(), q = { from: '2026-11-01', to: '2026-11-30', kind: 'expense' };
  function rep(g) { q.groupBy = g; return INS.report(d, T, q); }
  eq(rep('subcategory').rows.map(function (x) { return x.label; }).sort(), ['מזון וסופר › סופר', 'מזון וסופר › ירקן', 'מכשירי חשמל וריהוט'].sort());
  eq(rep('payer').rows.map(function (x) { return x.key + ':' + x.total; }), ['דני:80000', 'רותי:9990']);
  eq(rep('account').rows.map(function (x) { return x.key + ':' + x.total; }), ['card:80000', 'chk:9990']);
  ok(rep('essential').reconciled && rep('fixed').reconciled && rep('month').reconciled);
  var tag = rep('tag');
  eq(tag.reconciled, null); ok(tag.rows.some(function (x) { return x.key === 'שבת' && x.total === 41230; }));
});
test('"מוחרג מהתחזית" נשאר במאזן ובדוח אבל לא בממוצעים', function () {
  var d = base();
  ['2026-09', '2026-10', '2026-11'].forEach(function (mk) { d.transactions.push(tx({ date: mk + '-15', type: 'expense', amount: 1000, accountId: 'chk', categoryId: 'food' })); });
  d.transactions.push(tx({ date: '2026-11-16', type: 'expense', amount: 5000, accountId: 'chk', categoryId: 'food', excludeStats: true, description: 'הוצאת עבודה שתוחזר' }));
  d.accounts[0].openingDate = '2026-08-01';
  eq(CALC.variableForecast(d, CALC.expand(d, T), T).expected, 100000, 'הממוצע לא הושפע');
  eq(CALC.balances(d, T).byAccount.chk, 200000 - 800000, 'המאזן כולל אותה');
  eq(INS.report(d, T, { from: '2026-11-01', to: '2026-11-30', groupBy: 'category' }).total, 600000, 'הדוח כולל אותה');
});

// =====================================================================
// ייבוא
// =====================================================================
function file(n) { var b = fs.readFileSync(path.join(__dirname, 'fixtures', n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
test('ייבוא דף בנק CSV ב־Windows-1255: כותרת, חובה/זכות, הסתרת מספרי חשבון', function () {
  return IMP.parseFile(file('bank-1255.csv'), 'bank.csv').then(function (rows) {
    var hi = IMP.guessHeaderRow(rows), map = IMP.guessMapping(rows[hi]);
    eq(rows[hi][0], 'תאריך'); eq([map.date, map.desc, map.debit, map.credit], [0, 2, 4, 5]); eq(map.amount, undefined, 'עמודת יתרה לא נבחרה כסכום');
    var n = IMP.normalize(rows, hi, map, { source: 'bank' });
    eq(n.rows.length, 5);
    eq(n.rows.map(function (r) { return r.type + ':' + r.amount; }), ['expense:430000', 'expense:42000', 'income:920000', 'expense:78000', 'expense:15000']);
    ok(n.rows[4].description.indexOf('1234567') < 0 && /••••4567/.test(n.rows[4].description), 'מספר חשבון הוסתר: ' + n.rows[4].description);
    ok(JSON.stringify(n).indexOf('678901') < 0, 'אין מספר חשבון מלא בשום שדה');
  });
});
test('ייבוא בנק עם עמודה אחת "זכות/חובה" עם סימן, ומרכאה בתוך שם עסק', function () {
  var csv = 'תאריך,יום ערך,תיאור התנועה,זכות/חובה ₪, יתרה ₪, אסמכתה\n' +
    '"05/03/26","05/03/26","חנות לדוגמה","-12.5","-100","1",\n' +
    '"04/03/26","04/03/26","הכנסה לדוגמה","1,234.56","-87.5","2",\n' +
    '"03/03/26","03/03/26","חברה בע" חיוב","-50","-1,322.06","3",\n' +
    '"02/03/26","02/03/26","החזר לדוגמה","100","-1,272.06","4",\n';
  var rows = IMP.parseCSV(csv), hi = IMP.guessHeaderRow(rows), map = IMP.guessMapping(rows[hi]);
  eq([map.date, map.desc, map.amount, map.debit, map.credit], [0, 2, 3, undefined, undefined], 'זכות/חובה = עמודת סכום');
  var n = IMP.normalize(rows, hi, map, { source: 'bank' });
  eq(n.rows.map(function (r) { return r.description + ':' + r.type + ':' + r.amount; }), ['חנות לדוגמה:expense:1250', 'הכנסה לדוגמה:income:123456', 'חברה בע" חיוב:expense:5000', 'החזר לדוגמה:income:10000']);
});
test('ייבוא: קנייה/מכירה של ני"ע והקמת הלוואה מסומנות "לא נכנס לממוצעים", ומשכורת לא', function () {
  var d = base();
  var rows = [{ line: 2, date: '2026-09-11', description: 'קניית ני"ע קרן לדוגמה', amount: 5000000, type: 'expense' },
    { line: 3, date: '2026-09-09', description: 'הקמת הלוואה ••••1234', amount: 9000000, type: 'income' },
    { line: 4, date: '2026-09-09', description: 'משכורת לדוגמה', amount: 900000, type: 'income' }];
  var a = IMP.analyze(rows, d, { accountId: 'chk', source: 'bank', today: T });
  eq(a.map(function (x) { return !!x.excludeStats; }), [true, true, false]);
  var b = IMP.buildTransactions(a, { accountId: 'chk' });
  eq(b.map(function (t) { return !!t.excludeStats; }), [true, true, false]);
});
test('יתרות לפני תאריך הפתיחה מחושבות לאחור מהתנועות; ביום הפתיחה ואחריו — כרגיל', function () {
  var d = base();
  d.accounts[0].openingBalance = -1000; d.accounts[0].openingDate = '2026-12-26';
  d.transactions.push(tx({ date: '2026-12-09', type: 'income', amount: 2000, accountId: 'chk' }));
  d.transactions.push(tx({ date: '2026-12-10', type: 'expense', amount: 500, accountId: 'chk' }));
  d.transactions.push(tx({ date: '2026-12-26', type: 'expense', amount: 100, accountId: 'chk' }));
  var e = CALC.expand(d, '2026-12-27');
  var at = CALC.balancesAt(d, ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-25', '2026-12-26', '2026-12-27'], e).map(function (b) { return b.byAccount.chk; });
  eq(at, [-250000, -50000, -100000, -100000, -110000, -110000], 'לפני: ‎-1000 פחות (2000−500); ביום הפתיחה: ‎-1000 ואז תנועת היום');
});
test('ייבוא: חיוב כרטיס בדף בנק משויך לכרטיס הנכון לפי 4 ספרות או שם חברה; לא חד־משמעי — הוצאה', function () {
  var cards = [{ id: 'mx', name: 'מקס' }, { id: 'c1', name: 'כאל 1111' }, { id: 'c2', name: 'כאל 2222' }, { id: 'dn', name: 'דיינרס' }];
  eq(IMP.matchCard('מקס איט פי חיוב', cards), 'mx');
  eq(IMP.matchCard('חיוב לכרטיס מאסטרכארד 2222', cards), 'c2', 'לפי 4 ספרות');
  eq(IMP.matchCard('כ.א.ל חיוב', cards), null, 'שני כרטיסי כאל בלי ספרות — לא מנחשים');
  eq(IMP.matchCard('דיינרס קלו חיוב', cards), 'dn');
  eq(IMP.matchCard('ישראכרט חיוב', cards), null);
  var d = base();
  var rows = [{ line: 2, date: '2026-12-10', description: 'מקס איט פי חיוב', amount: 500000, type: 'expense' },
    { line: 3, date: '2026-12-10', description: 'כ.א.ל חיוב', amount: 10000, type: 'expense' }];
  var a = IMP.analyze(rows, d, { accountId: 'chk', source: 'bank', cardAccounts: cards, today: T });
  eq([a[0].toAccountId, a[1].toAccountId, a[1].cardAsExpense], ['mx', null, true]);
  var b = IMP.buildTransactions(a, { accountId: 'chk' });
  eq([b[0].type, b[0].toAccountId, b[1].type], ['transfer', 'mx', 'expense']);
});
test('שער איכות נתונים: חוסר ביום תקציבי, בקבועות, תנועות יתומות ויתרת תחילת חודש לא ידועה — כל אחד מדווח; כשהכול קיים — ok', function () {
  var d = base();
  var r = CALC.readiness(d, T);
  eq(r.ok, false); eq(r.items.map(function (x) { return x.code; }), ['period', 'fixed']);
  d.settings.push({ id: 'budgetMonthStartDay', key: 'budgetMonthStartDay', value: 9 });
  d.recurring.push({ id: 'r1', name: 'משכורת', type: 'income', amount: 9000, frequency: 'monthly', interval: 1, dayOfMonth: 9, startDate: '2026-01-01', accountId: 'chk', active: true });
  eq(CALC.readiness(d, T).items.map(function (x) { return x.code; }), ['fixed'], 'יש הכנסה, אין הוצאה קבועה');
  d.settings.push({ id: 'fixedReviewed', key: 'fixedReviewed', value: true });
  eq(CALC.readiness(d, T).ok, true, 'המשתמש אישר שאין קבועות נוספות');
  d.transactions.push(tx({ date: '2026-11-01', type: 'expense', amount: 10, accountId: 'gone' }));
  eq(CALC.readiness(d, T).items.map(function (x) { return x.code + ':' + (x.count || ''); }), ['orphans:1']);
  d.transactions.pop();
  // שיטת תזרים: חשבון שנפתח באמצע התקופה בלי תנועות מתחילת התקופה — יתרת תחילת חודש לא ידועה
  d.settings.push({ id: 'safeMethod', key: 'safeMethod', value: 'flow' });
  d.accounts[0].openingDate = '2026-11-20';
  var today = '2026-11-25';
  eq(CALC.readiness(d, today).items.map(function (x) { return x.code; }), ['monthStart']);
  d.transactions.push(tx({ date: '2026-11-10', type: 'expense', amount: 50, accountId: 'chk' }));
  eq(CALC.readiness(d, today).ok, true, 'עם תנועה מיובאת מתחילת התקופה — אפשר לחשב לאחור');
});
test('תצוגה מקדימה ליום תקציבי: תאריכים אמיתיים, ואזהרה כשמשכורת בסוף התקופה והחיובים בתחילת הבאה', function () {
  var d = base(), today = '2026-12-27';
  d.recurring.push({ id: 'r1', name: 'משכורת', type: 'income', amount: 9000, frequency: 'monthly', interval: 1, dayOfMonth: 9, startDate: '2027-01-01', accountId: 'chk', active: true });
  d.recurring.push({ id: 'r2', name: 'משכנתא', type: 'expense', amount: 4000, frequency: 'monthly', interval: 1, dayOfMonth: 10, startDate: '2027-01-01', accountId: 'chk', active: true });
  var p10 = CALC.periodPreview(d, today, 10);
  eq([p10.start, p10.end], ['2026-12-10', '2027-01-09']);
  eq(p10.incomes.map(function (r) { return r.date; }), ['2027-01-09']); eq(p10.charges.length, 0);
  ok(/בסוף התקופה/.test(p10.warning || ''), p10.warning);
  var p9 = CALC.periodPreview(d, today, 9);
  eq([p9.start, p9.end, p9.incomes.length, p9.warning], ['2026-12-09', '2027-01-08', 0, null]);
});
test('ייבוא: דוח הייבוא האחרון (ספירה, טווח, סכומים); שער הנתונים דורש לאשר אותו; ייבוא חוזר של אותו קובץ לא מכפיל', function () {
  var d = base();
  d.settings.push({ id: 'budgetMonthStartDay', key: 'budgetMonthStartDay', value: 1 }, { id: 'fixedReviewed', key: 'fixedReviewed', value: true });
  var rows = [{ line: 2, date: '2026-10-05', description: 'חנות לדוגמה', amount: 1000, type: 'expense' },
    { line: 3, date: '2026-10-09', description: 'הכנסה לדוגמה', amount: 900000, type: 'income' },
    { line: 4, date: '2026-10-10', description: 'קניית ני"ע לדוגמה', amount: 500000, type: 'expense' }];
  var a = IMP.analyze(rows, d, { accountId: 'chk', source: 'bank', today: T });
  IMP.buildTransactions(a, { accountId: 'chk' }).forEach(function (t, i) { d.transactions.push(tx(Object.assign(t, { createdAt: '2026-11-01T10:0' + i + ':00Z' }))); });
  var b = IMP.lastBatch(d);
  eq([b.count, b.from, b.to, b.income, b.expense, b.excluded], [3, '2026-10-05', '2026-10-10', 900000, 501000, 1]);
  eq(CALC.readiness(d, T).items.map(function (x) { return x.code; }), ['import'], 'ייבוא שלא אומת חוסם את המספר');
  d.settings.push({ id: 'importVerifiedAt', key: 'importVerifiedAt', value: '2026-11-01T11:00:00Z' });
  eq(CALC.readiness(d, T).ok, true, 'אחרי אישור הדוח');
  var again = IMP.analyze(rows, d, { accountId: 'chk', source: 'bank', today: T });
  eq(again.filter(function (x) { return x.include; }).length, 0, 'אותו קובץ פעמיים: הכול "כבר קיים"');
});
test('הכנסה לא סדירה: ברירת מחדל — לא נספרת ומוצג במפורש שלא נספרה; "סכום זהיר" — נספרת, כתרחיש נפרד', function () {
  var d = base(), today = '2026-12-27';
  d.settings.push({ id: 'budgetMonthStartDay', key: 'budgetMonthStartDay', value: 1 });
  var a0 = CALC.assumptions(d, today);
  eq(a0.irregular.mode, 'none'); ok(/לא נספרות/.test(a0.notCounted[0]), a0.notCounted[0]);
  var s0 = CALC.safeToSpend(d, today), f0 = CALC.forecast(d, today, 40);
  ok(!CALC.expand(d, today).some(function (e) { return e.src === 'irregular'; }), 'בלי בחירה — אין רשומות הכנסה לא סדירה');
  d.settings.push({ id: 'irregularMode', key: 'irregularMode', value: 'fixed' }, { id: 'irregularAmount', key: 'irregularAmount', value: 5000 }, { id: 'irregularDay', key: 'irregularDay', value: 28 });
  var s1 = CALC.safeToSpend(d, today), f1 = CALC.forecast(d, today, 40);
  eq(s1.income - s0.income, 500000, 'נכנס ב־28/12, בתוך התקופה');
  var end = function (f) { return f.series.filter(function (p) { return p.date === '2027-01-31'; })[0].expected; };
  eq(end(f1) - end(f0), 1000000, 'בתחזית: 28/12 ו־28/1');
  ok(/סכום זהיר/.test(CALC.assumptions(d, today).irregular.text));
});
test('ייבוא פירוט כרטיס xlsx: תאריך עסקה (ולא חיוב), סכום חיוב, תאריכים סידוריים', function () {
  return IMP.parseFile(file('card.xlsx'), 'card.xlsx').then(function (rows) {
    var hi = IMP.guessHeaderRow(rows), map = IMP.guessMapping(rows[hi]);
    eq(rows[hi][1], 'שם בית העסק'); eq(map.date, 0); eq(map.chargeDate, 4); eq(map.amount, 3, '"סכום חיוב" עדיף על "סכום עסקה"');
    var n = IMP.normalize(rows, hi, map, { source: 'card' });
    eq(n.rows.map(function (r) { return r.date + ':' + r.type + ':' + r.amount; }), ['2026-10-12:expense:41230', '2026-10-20:expense:22000', '2026-10-28:expense:14770']);
  });
});
test('ייבוא "xls" שהוא טבלת HTML (נפוץ בבנקים)', function () {
  return IMP.parseFile(file('bank-html.xls'), 'b.xls').then(function (rows) {
    var hi = IMP.guessHeaderRow(rows), map = IMP.guessMapping(rows[hi]);
    var n = IMP.normalize(rows, hi, map, { source: 'bank' });
    eq(n.rows.map(function (r) { return r.description + ':' + r.type + ':' + r.amount; }), ['בזק בע"מ:expense:8990', 'החזר מס:income:35000']);
  });
});
test('ניתוח ייבוא: כפילויות, חיוב מרוכז של כרטיס הופך להעברה ומאומת מול עסקאות הכרטיס, הצעת קטגוריה מכלל', function () {
  var d = base();
  d.transactions.push(tx({ date: '2026-11-04', type: 'expense', amount: 420, accountId: 'chk', categoryId: 'rent', description: 'חשמל' }));
  // עסקאות הכרטיס שכבר יובאו: 412.30 + 220 + 147.70 = 780 = החיוב המרוכז
  [['2026-10-12', 412.3], ['2026-10-20', 220], ['2026-10-28', 147.7]].forEach(function (x) { d.transactions.push(tx({ date: x[0], type: 'expense', amount: x[1], accountId: 'card', categoryId: 'food' })); });
  d.rules.push({ id: 'ru', pattern: 'שכר דירה', categoryId: 'rent', source: 'learned' });
  return IMP.parseFile(file('bank-1255.csv')).then(function (rows) {
    var hi = IMP.guessHeaderRow(rows), n = IMP.normalize(rows, hi, IMP.guessMapping(rows[hi]), { source: 'bank' }).rows;
    var a = IMP.analyze(n, d, { accountId: 'chk', source: 'bank', cardAccountId: 'card', today: T });
    eq(a[1].flags, ['dup'], 'חשמל 420 כבר קיים (הפרש יום)'); eq(a[1].include, false);
    eq(a[3].cardAggregate, true); eq(a[3].toAccountId, 'card'); eq(a[3].cardCheck.matches, true, 'החיוב המרוכז = סכום עסקאות הכרטיס');
    eq(a[0].categoryId, 'rent'); eq(a[0].catSource, 'rule');
    var built = IMP.buildTransactions(a, { accountId: 'chk' });
    var agg = built.filter(function (t) { return t.type === 'transfer'; })[0];
    ok(agg && agg.toAccountId === 'card', 'נבנתה העברה לכרטיס');
    // אחרי הייבוא: ההוצאות של נובמבר לא כוללות את 780 פעמיים
    d.transactions = d.transactions.concat(built.map(function (t) { return Object.assign({ id: U.uuid() }, t); }));
    var nov = CALC.monthSummary(CALC.expand(d, T), '2026-11');
    eq(nov.expense, 430000 + 42000 + 15000, 'הוצאות נובמבר: שכ״ד + חשמל + העברה לחשבון אחר — בלי החיוב המרוכז');
    // ייבוא שני של אותו קובץ — הכול כפול
    var again = IMP.analyze(n, d, { accountId: 'chk', source: 'bank', cardAccountId: 'card', today: T });
    ok(again.every(function (x) { return !x.include; }), 'ייבוא חוזר לא יוצר כפילויות');
  });
});

// =====================================================================
// למידה מהעבר
// =====================================================================
test('זיהוי קבועות מההיסטוריה: מנוי קבוע מוצע עם ביטחון; קניות בסופר לא', function () {
  var d = base();
  ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].forEach(function (mk, i) {
    d.transactions.push(tx({ date: mk + '-0' + (2 + (i % 2)), type: 'expense', amount: 89.9, accountId: 'chk', categoryId: 'tel', description: 'בזק בע"מ הוראת קבע' }));
    d.transactions.push(tx({ date: mk + '-10', type: 'expense', amount: 300 + i * 90, accountId: 'card', categoryId: 'food', description: 'שופרסל דיל' }));
    d.transactions.push(tx({ date: mk + '-20', type: 'expense', amount: 150 + (i % 3) * 120, accountId: 'card', categoryId: 'food', description: 'שופרסל דיל' }));
  });
  var s = INS.detectRecurring(d, T);
  eq(s.length, 1, JSON.stringify(s.map(function (x) { return x.merchant; })));
  eq([s[0].merchant, s[0].amount, s[0].frequency, s[0].confidence, s[0].categoryId], ['בזק', 8990, 'monthly', 'גבוהה', 'tel']);
  ok(s[0].dayOfMonth >= 2 && s[0].dayOfMonth <= 3);
  d.recurring.push({ id: 'rb', name: 'בזק', type: 'expense', amount: 89.9, frequency: 'monthly', dayOfMonth: 2, startDate: '2026-06-02', accountId: 'chk', categoryId: 'tel' });
  eq(INS.detectRecurring(d, T).length, 0, 'כשכבר יש תבנית — לא מציעים שוב');
});
test('זיהוי קבועות: שני חיובים קבועים באותו שם בכל חודש (כמו שני מסלולי משכנתא) — שתי הצעות נפרדות', function () {
  var d = base();
  ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].forEach(function (mk) {
    d.transactions.push(tx({ date: mk + '-10', type: 'expense', amount: 1000, accountId: 'chk', description: 'בנק למשכנתאות חיוב' }));
    d.transactions.push(tx({ date: mk + '-10', type: 'expense', amount: 2500, accountId: 'chk', description: 'בנק למשכנתאות חיוב' }));
    d.transactions.push(tx({ date: mk + '-09', type: 'income', amount: 9000, accountId: 'chk', description: 'משכורת לדוגמה' }));
  });
  var s = INS.detectRecurring(d, T);
  eq(s.map(function (x) { return x.type + ':' + x.amount; }).sort(), ['expense:100000', 'expense:250000', 'income:900000']);
});
test('זיהוי קבועות: סכום שהשתנה (מוצע הסכום החדש), וחיוב גדול בין חיובים קטנים באותו שם — עם הסבר', function () {
  var d = base();
  [['2026-07', 1100], ['2026-08', 1600], ['2026-09', 1600], ['2026-10', 1600]].forEach(function (x) {
    d.transactions.push(tx({ date: x[0] + '-10', type: 'expense', amount: x[1], accountId: 'chk', description: 'פירעון הלוואה לדוגמה' }));
  });
  ['2026-07', '2026-08', '2026-09', '2026-10'].forEach(function (mk, i) {
    d.transactions.push(tx({ date: mk + '-10', type: 'expense', amount: 8000 + i * 300, accountId: 'chk', description: 'חברת אשראי חיוב' }));
    d.transactions.push(tx({ date: mk + '-03', type: 'expense', amount: 40, accountId: 'chk', description: 'חברת אשראי חיוב' }));
    if (i % 2) d.transactions.push(tx({ date: mk + '-20', type: 'expense', amount: 25, accountId: 'chk', description: 'חברת אשראי חיוב' }));
  });
  var s = INS.detectRecurring(d, '2026-11-01');
  var loan = s.filter(function (x) { return /הלוואה/.test(x.label); })[0], card = s.filter(function (x) { return /אשראי/.test(x.label); })[0];
  ok(loan && loan.amount === 160000 && /השתנה/.test(loan.note), JSON.stringify(loan));
  ok(card && card.amount >= 800000 && /הגדול/.test(card.note), JSON.stringify(card));
});
test('ייבוא: העברה לחשבון נוסף מסומנת "בין חשבונות" ולא נכנסת לממוצעים', function () {
  var a = IMP.analyze([{ line: 2, date: '2026-10-14', description: 'העברה מחשבון לדוגמה העברה לח.נוסף', amount: 100000, type: 'income' }], base(), { accountId: 'chk', source: 'bank', today: T });
  eq([a[0].excludeStats, a[0].flags.indexOf('internal') >= 0], [true, true]);
});
test('כללי סיווג: לומדים מתיקון, הכלל הארוך גובר, וההיסטוריה משמשת כשאין כלל', function () {
  var d = base();
  var r = INS.learnRule('שופרסל דיל סניף 77', 'food', 'סופר', d.rules, T);
  eq([r.pattern, r.categoryId, r.source, r.hits], ['שופרסל דיל', 'food', 'learned', 1]);
  d.rules.push(Object.assign({ id: 'r1' }, r), { id: 'r2', pattern: 'שופרסל', categoryId: 'elec' });
  eq(INS.suggestCategory('שופרסל דיל סניף 12', d).categoryId, 'food', 'הכלל הספציפי גובר');
  eq(INS.suggestCategory('שופרסל אקספרס', d).categoryId, 'elec');
  eq(INS.learnRule('שופרסל דיל 99', 'food', 'סופר', d.rules, T), null, 'אותו כלל — אין מה לשמור');
  d.transactions.push(tx({ date: '2026-11-01', type: 'expense', amount: 50, categoryId: 'tel', description: 'פרטנר תקשורת', accountId: 'chk' }));
  eq(INS.suggestCategory('פרטנר תקשורת 05/12', d).source, 'history');
});
test('בסיס סטטיסטי לקטגוריה: חציון, ממוצע, טווח וחריגים', function () {
  var d = base();
  var vals = [1000, 1050, 980, 1020, 4000, 1010];
  ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].forEach(function (mk, i) { d.transactions.push(tx({ date: mk + '-10', type: 'expense', amount: vals[i], accountId: 'chk', categoryId: 'food' })); });
  var b = INS.categoryBaseline(d, T, 6).byCategory.food;
  eq([b.median, b.min, b.max, b.mean], [101500, 98000, 400000, Math.round(906000 / 6 * 100) / 100 * 100 / 100]);
  eq(b.outliers.map(function (o) { return o.month; }), ['2026-10']);
});

(function run(i) {
  if (i >= queue.length) { console.log('\n' + passed + ' עברו, ' + failed + ' נכשלו'); process.exit(failed ? 1 : 0); }
  var t = queue[i];
  Promise.resolve().then(t.fn).then(function () { passed++; console.log('✓ ' + t.name); }, function (e) { failed++; console.log('✗ ' + t.name + '\n    ' + (e && e.stack || e)); })
    .then(function () { run(i + 1); });
})(0);
