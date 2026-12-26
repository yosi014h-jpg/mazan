/*
 * calc.js — כל החישובים הכספיים. פונקציות טהורות בלבד: מקבלות נתונים ותאריך "היום", מחזירות תוצאות.
 * אין כאן גישה לממשק, לרשת או לאחסון — כך אפשר לבדוק הכול בבדיקות אוטומטיות.
 *
 * עקרונות (סעיף 8 באפיון):
 *  - העברה בין חשבונות אינה הכנסה ואינה הוצאה.
 *  - קנייה באשראי = הוצאה בתאריך הקנייה. תשלום לכרטיס = העברה (עו״ש → כרטיס), לא הוצאה.
 *  - החזר מקושר מקטין את ההוצאה המקורית (בקטגוריה שלה), אלא אם סומן "החזר כהכנסה".
 *  - צפויה/ממתינה לא משנה מאזן נוכחי, אבל נכנסת לתחזית.
 *  - עסקה בתשלומים נפרסת לפי חודשי החיוב.
 */
var CALC = (function () {
  'use strict';
  var U = (typeof module !== 'undefined' && module.exports) ? require('./util.js') : this.U || globalThis.U;

  var DEFAULT_SETTINGS = {
    annualInterestRate: 12,      // ריבית שנתית משוערת על חריגה/מינוס (%)
    monthlyBankFees: 0,          // עמלות חודשיות משוערות
    goalMode: 'date',            // 'date' | 'surplus'
    goalDate: null,              // YYYY-MM-DD
    goalSurplus: 1000,           // עודף חודשי רצוי (במצב 'surplus')
    goalStartDate: null,         // מתי הוגדר היעד (לקו היעד בגרף)
    goalStartDebt: null,
    savingsTarget: 0,            // יעד חיסכון חודשי אחרי יציאה מהמינוס
    weeklyFlexBudget: 0,         // 0 = חישוב אוטומטי
    weeklyRollover: true,        // יתרה/חריגה מתגלגלת לשבוע הבא
    impactThreshold: 100,        // מעל סכום זה מוצגת השפעה לפני שמירה
    largeChargeThreshold: 1000,  // "חיוב גדול קרוב"
    largeChargeDays: 7,
    noEntryDays: 3,              // התראה אם לא הוזנה תנועה
    nearLimitPct: 85,            // התראה כשהחובה מגיעה ל-% מהמסגרת
    dupWindowMinutes: 10,        // אזהרת כפילות
    statsMonths: 3,              // חודשי היסטוריה לתחזית הוצאות משתנות
    excludedMonths: [],          // חודשים חריגים שלא נכנסים לממוצעים, 'YYYY-MM'
    bigOneOffThreshold: 0,       // 0 = כבוי; הוצאה חד־פעמית מעל סכום זה לא נכנסת לממוצעים
    people: [],                  // שמות לחלוקת הוצאות משותפות (ריק = לפי משתמשי המכשירים)
    shortcuts: [],               // כפתורי קיצור: [{label, amount, categoryId, accountId}]
    priceChangePct: 3,           // התראה על שינוי בסכום קבוע
    budgetMonthStartDay: 1,      // חודש תקציבי: 1 = חודש קלנדרי, אחרת יום המשכורת
    overdueLookbackMonths: 2,    // מופע קבוע שלא אושר נשאר "צפוי" עד כמה חודשים אחורה
    safeMethod: 'spec',          // 'spec' = נוסחת האפיון, 'flow' = שיטת תזרים
    safePeriod: 'month',         // 'month' = עד סוף החודש התקציבי, 'nextIncome' = עד ההכנסה הבאה
    partnerAlertThreshold: 0,    // (שלב 2) התראה הדדית על הוצאה גמישה מעל סכום זה
    budgetWarnPct: 80,
    fixedReviewed: false,        // המשתמש אישר שאין קבועות נוספות להגדיר (שער איכות הנתונים)
    irregularMode: 'none',       // הכנסה לא סדירה (למשל העברות ממשפחה): 'none' = לא לספור, 'fixed' = סכום זהיר קבוע, 'whenIn' = רק כשנכנסה
    irregularAmount: 0,          // הסכום הזהיר לחודש (במצב 'fixed')
    irregularDay: 15,            // באיזה יום בחודש להניח שהיא נכנסת
    irregularLabel: '',          // שם להצגה, למשל "העברות ממשפחה"
    importVerifiedAt: ''         // מתי המשתמש אישר את דוח הייבוא האחרון (שער איכות הנתונים)
  };

  /**
   * שער איכות נתונים: האם יש מספיק נתונים כדי להציג "בטוח להוציא" כמספר.
   * מחזיר {ok, items:[{code, text}]} — כל פריט הוא דבר שחסר, עם הסבר בשפה פשוטה. לא משנה שום חישוב.
   */
  function readiness(data, today) {
    var s = settingsOf(data), items = [];
    var accs = live(data.accounts).filter(function (a) { return !a.archived; });
    if (!accs.length) return { ok: false, items: [{ code: 'accounts', text: 'עוד לא הוגדר חשבון עו״ש.' }] };
    var hasSetting = function (k) { return (data.settings || []).some(function (r) { return !r.deleted && r.key === k; }); };
    if (!hasSetting('budgetMonthStartDay'))
      items.push({ code: 'period', text: 'לא נקבע מתי מתחיל החודש התקציבי. בדרך כלל זה יום המשכורת — כדי שהמשכורת והחיובים שהיא מכסה ייספרו באותה תקופה.' });
    var rec = live(data.recurring).filter(function (r) { return r.active !== false; });
    var inc = rec.some(function (r) { return r.type === 'income'; }), exp = rec.some(function (r) { return r.type === 'expense' || r.type === 'transfer'; });
    if (!s.fixedReviewed && (!inc || !exp))
      items.push({ code: 'fixed', text: (!inc && !exp ? 'לא הוגדרו הכנסות והוצאות קבועות' : !inc ? 'לא הוגדרה הכנסה קבועה (למשל משכורת)' : 'לא הוגדרו הוצאות קבועות (משכנתא, הלוואות, ביטוחים, חיובי כרטיס)') +
        '. בלעדיהן אי אפשר לדעת מה עוד ייכנס ויֵצא עד סוף התקופה.' });
    var ids = byId(accs);
    var orphans = live(data.transactions).filter(function (t) { return (t.accountId && !ids[t.accountId]) || (t.toAccountId && !ids[t.toAccountId]); });
    if (orphans.length) items.push({ code: 'orphans', count: orphans.length, text: orphans.length + ' תנועות משויכות לחשבון שכבר לא קיים (למשל ממשק בית שנמחק). הן לא נספרות בשום מקום.' });
    var latestImp = '';
    live(data.transactions).forEach(function (t) { if (t.importRef && t.createdAt && t.createdAt > latestImp) latestImp = t.createdAt; });
    if (latestImp && (!s.importVerifiedAt || String(s.importVerifiedAt) < latestImp))
      items.push({ code: 'import', text: 'הייבוא האחרון עוד לא אומת: צריך לעבור על הדוח (כמה שורות, טווח תאריכים, סכומים) ולאשר שהוא תואם לבנק.' });
    if (s.safeMethod === 'flow') {
      var p = periodOf(today, s.budgetMonthStartDay), txs = live(data.transactions);
      accs.filter(function (a) { return a.type === 'checking' && a.includeInTotal !== false; }).forEach(function (a) {
        if (!a.openingDate || a.openingDate <= p.start) return;
        var known = txs.some(function (t) { return t.status === 'done' && (t.accountId === a.id || t.toAccountId === a.id) && t.date >= p.start && t.date < a.openingDate; });
        if (!known) items.push({ code: 'monthStart', accountId: a.id, periodStart: p.start, openingDate: a.openingDate,
          text: 'יתרת "' + (a.name || 'עו״ש') + '" בתחילת החודש התקציבי (' + U.fmtDate(p.start) + ') לא ידועה: החשבון נפתח באפליקציה ב־' + U.fmtDate(a.openingDate) +
            ' ואין תנועות מיובאות מאז תחילת החודש. שיטת תזרים צריכה אותה.' });
      });
    }
    return { ok: !items.length, items: items };
  }

  /**
   * תצוגה מקדימה ליום תחילת חודש תקציבי: התקופה הנוכחית בתאריכים אמיתיים, אילו הכנסות וחיובים צפויים בתוכה,
   * ואזהרה כשהכנסה גדולה נכנסת ממש לפני סוף התקופה והחיובים שהיא מכסה יורדים ממש אחרי (או להפך).
   */
  function periodPreview(data, today, startDay) {
    var p = periodOf(today, startDay), next = periodOf(U.addDays(p.end, 1), startDay);
    var ent = expand(data, today, U.addDays(next.end, 1));
    function pick(from, to) {
      var inc = [], out = [];
      ent.forEach(function (e) {
        if (e.status !== 'expected' || e.date < from || e.date > to) return;
        var row = { date: e.date, desc: e.desc || '', amount: e.amount };
        if (e.kind === 'income') inc.push(row); else if (e.kind === 'expense' || e.kind === 'transfer') out.push(row);
      });
      var by = function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount; };
      return { incomes: inc.sort(by), charges: out.sort(by) };
    }
    var cur = pick(today, p.end), nxt = pick(next.start, next.end);
    var warn = null, big = function (r) { return r.amount >= 100000; }; // מעל 1,000 ₪
    var incEnd = cur.incomes.filter(function (r) { return big(r) && U.diffDays(r.date, p.end) <= 3; });
    var chgStart = nxt.charges.filter(function (r) { return big(r) && U.diffDays(next.start, r.date) <= 3; });
    if (incEnd.length && chgStart.length) {
      var sumC = chgStart.reduce(function (a, r) { return a + r.amount; }, 0);
      warn = 'ההכנסה ' + (incEnd[0].desc ? '"' + incEnd[0].desc + '" ' : '') + 'נכנסת ב־' + U.fmtDate(incEnd[0].date) + ', בסוף התקופה — אבל ' + U.fmtAg(sumC, { cents: false }) +
        ' של חיובים יורדים ב־' + U.fmtDate(chgStart[0].date) + ', בתחילת התקופה הבאה. "בטוח להוציא" יספור את ההכנסה בלי החיובים שהיא מכסה. כדאי שהתקופה תתחיל ביום ההכנסה.';
    }
    return { start: p.start, end: p.end, incomes: cur.incomes, charges: cur.charges, warning: warn };
  }

  /**
   * ההנחות שמאחורי "בטוח להוציא" והתחזית — להצגה ליד כל מספר: תקופה, מה נספר, ומה לא נספר.
   */
  function assumptions(data, today) {
    var s = settingsOf(data), p = periodOf(today, s.budgetMonthStartDay);
    var safeEnd = p.end;
    if (s.safePeriod === 'nextIncome') { var ni = nextIncomeDate(expand(data, today), today); if (ni) safeEnd = U.addDays(ni, -1); }
    var rec = live(data.recurring).filter(function (r) { return r.active !== false; });
    var names = function (types) { return rec.filter(function (r) { return types.indexOf(r.type) >= 0; }).map(function (r) { return r.name; }); };
    var irr = { mode: s.irregularMode || 'none', amount: U.toAg(s.irregularAmount || 0), label: s.irregularLabel || 'הכנסות לא סדירות (למשל העברות ממשפחה)' };
    var notCounted = [];
    if (irr.mode === 'fixed' && irr.amount > 0) irr.text = irr.label + ': נספר סכום זהיר של ' + U.fmtAg(irr.amount, { cents: false }) + ' בחודש, ב־' + (+s.irregularDay || 15) + ' לחודש.';
    else { irr.text = irr.label + ': לא נספרות בתחזית' + (irr.mode === 'whenIn' ? ' — רק כשהן נכנסות בפועל.' : '.'); notCounted.push(irr.text); }
    notCounted.push('הוצאות משתנות (סופר, דלק וכו׳) — לא נספרות ב"בטוח להוציא"; הוא מה שנשאר להן.');
    return { periodStart: p.start, periodEnd: p.end, safeEnd: safeEnd, method: s.safeMethod === 'flow' ? 'flow' : 'spec',
      income: names(['income']), fixed: names(['expense', 'transfer']), irregular: irr, notCounted: notCounted };
  }

  function settingsOf(data) {
    var s = {}, k;
    for (k in DEFAULT_SETTINGS) s[k] = DEFAULT_SETTINGS[k];
    (data.settings || []).forEach(function (r) { if (!r.deleted && r.key) s[r.key] = r.value; });
    return s;
  }

  /** "חודש תקציבי": מתחיל ביום budgetMonthStartDay (למשל יום המשכורת). 1 = חודש קלנדרי */
  function periodOf(today, startDay) {
    startDay = Math.min(28, Math.max(1, +startDay || 1));
    if (startDay === 1) return { start: U.monthStart(today), end: U.monthEnd(today) };
    var thisStart = today.slice(0, 8) + U.pad(startDay);
    var start = today >= thisStart ? thisStart : U.addMonths(thisStart, -1, startDay);
    return { start: start, end: U.addDays(U.addMonths(start, 1, startDay), -1) };
  }

  function live(arr) { return (arr || []).filter(function (r) { return !r.deleted; }); }
  function byId(arr) { var m = {}; (arr || []).forEach(function (r) { m[r.id] = r; }); return m; }

  // ------------------------------------------------------------------
  // תבניות קבועות: מופעים בטווח
  // ------------------------------------------------------------------
  function occurrences(t, from, to) {
    var out = [];
    if (!t || t.deleted || t.active === false) return out;
    var start = t.startDate || from;
    var end = t.endDate && t.endDate < to ? t.endDate : to;
    if (end < start) return out;
    var interval = Math.max(1, +t.interval || 1);
    var f = t.frequency || 'monthly';
    var guard = 0;
    if (f === 'weekly' || f === 'custom') {
      var step = f === 'weekly' ? 7 * interval : interval;
      var d = start;
      if (from > start) { // קפיצה קדימה בלי לולאה ארוכה
        var k = Math.floor(U.diffDays(start, from) / step);
        d = U.addDays(start, k * step);
      }
      while (d <= end && guard++ < 5000) { if (d >= from) out.push(d); d = U.addDays(d, step); }
    } else {
      var stepM = f === 'yearly' ? 12 * interval : f === 'bimonthly' ? 2 * interval : interval;
      var day = +t.dayOfMonth || +start.slice(8, 10);
      var base = start.slice(0, 7) + '-01', i = 0, dd;
      // דילוג לקרבת from
      if (from > start) {
        var months = (+from.slice(0, 4) - +start.slice(0, 4)) * 12 + (+from.slice(5, 7) - +start.slice(5, 7));
        i = Math.max(0, Math.floor(months / stepM) - 1);
      }
      while (guard++ < 2000) {
        dd = U.addMonths(base, i * stepM, day);
        if (dd > end) break;
        if (dd >= start && dd >= from) out.push(dd);
        i++;
      }
    }
    return out;
  }

  /** הסכום החודשי המנורמל של תבנית (לסך ההתחייבות החודשית) */
  function monthlyEquivalent(t) {
    var a = U.toAg(t.amount), n = Math.max(1, +t.interval || 1);
    switch (t.frequency) {
      case 'weekly': return a * 52 / 12 / n;
      case 'bimonthly': return a / (2 * n);
      case 'yearly': return a / (12 * n);
      case 'custom': return a * 30.44 / n;
      default: return a / n;
    }
  }

  // ------------------------------------------------------------------
  // פריסה לתנועות אפקטיביות (entries)
  // ------------------------------------------------------------------
  /**
   * מחזיר רשימת תנועות אפקטיביות:
   * {date, amount, kind:'income'|'expense'|'transfer', accountId, toAccountId, categoryId,
   *  status:'done'|'expected', src, txId, recurringId, essential, fixed, flexible, excludeStats, overdue, desc, tags}
   * amount חיובי תמיד, למעט החזר מקושר שהופך להוצאה שלילית.
   */
  function expand(data, today, until) {
    var txs = live(data.transactions), txMap = byId(txs);
    var out = [];
    until = until || U.addDays(today, 400);

    txs.forEach(function (t) {
      if (t.status === 'skipped') return;
      var amount = Math.abs(U.toAg(t.amount));
      if (!amount) return;
      var status = (t.status === 'done' || !t.status) ? 'done' : 'expected';
      // תנועה עתידית שסומנה "בוצעה" עוד לא קרתה: לא נכנסת למאזן ולסיכום החודש, רק לתחזית
      if (status === 'done' && t.date > today) status = 'expected';
      var base = {
        accountId: t.accountId, toAccountId: t.toAccountId || null, categoryId: t.categoryId,
        status: status, src: 'tx', txId: t.id, recurringId: t.recurringId || null,
        essential: !!t.essential, fixed: !!t.fixed || !!t.recurringId,
        excludeStats: !!t.excludeStats, desc: t.description || '', tags: t.tags || [],
        isAdjustment: !!t.isAdjustment, paidBy: t.paidBy, shared: !!t.shared, splitPercent: t.splitPercent
      };
      var kind;
      if (t.type === 'income') kind = 'income';
      else if (t.type === 'transfer') kind = 'transfer';
      else if (t.type === 'refund') {
        if (t.refundAsIncome) kind = 'income';
        else {
          kind = 'expense'; amount = -amount;
          var orig = t.linkedId && txMap[t.linkedId];
          if (orig) { base.categoryId = orig.categoryId || base.categoryId; base.essential = !!orig.essential; base.fixed = !!orig.fixed; }
        }
      } else kind = 'expense';
      base.kind = kind;
      base.flexible = kind === 'expense' && !base.essential && !base.fixed;

      var n = Math.floor(+t.installments || 1);
      if (kind === 'expense' && n > 1 && amount > 0) {
        var per = Math.floor(amount / n), acc = 0;
        for (var i = 0; i < n; i++) {
          var amt = i === n - 1 ? amount - acc : per; acc += per;
          var d = U.addMonths(t.date, i);
          var e = clone(base); e.date = d; e.amount = amt; e.src = 'installment'; e.installmentNo = i + 1; e.installments = n;
          // תשלום עתידי של עסקה שבוצעה הוא התחייבות צפויה
          if (status === 'done' && d > today) e.status = 'expected';
          out.push(e);
        }
      } else {
        var e1 = clone(base); e1.date = t.date; e1.amount = amount; out.push(e1);
      }
    });

    // מופעים של תבניות שלא אושרו/דולגו → צפויות (וירטואליות)
    var handled = {};
    txs.forEach(function (t) { if (t.recurringId && t.occurrenceDate) handled[t.recurringId + '|' + t.occurrenceDate] = true; });
    // מופע שלא אושר מחודשים קודמים לא נעלם: נשאר צפוי ("עבר מועד") עד שמאשרים או מדלגים
    var lookback = Math.max(0, Math.min(12, +settingsOf(data).overdueLookbackMonths || 0));
    var from = U.monthStart(U.addMonths(today, -lookback));
    live(data.recurring).forEach(function (r) {
      occurrences(r, from, until).forEach(function (d) {
        if (handled[r.id + '|' + d]) return;
        var kind = r.type === 'income' ? 'income' : r.type === 'transfer' ? 'transfer' : 'expense';
        out.push({
          date: d, amount: Math.abs(U.toAg(r.amount)), kind: kind, accountId: r.accountId, toAccountId: r.toAccountId || null,
          categoryId: r.categoryId, status: 'expected', src: 'recurring', txId: null, recurringId: r.id,
          essential: r.essential !== false, fixed: true, flexible: false, excludeStats: false, overdue: d < today,
          desc: r.name, tags: [], estimated: !!r.estimated
        });
      });
    });
    // הכנסה לא סדירה (למשל העברות ממשפחה): נספרת רק אם המשתמש בחר "סכום זהיר קבוע". ברירת המחדל — לא נספרת.
    var st = settingsOf(data), irrAmt = Math.abs(U.toAg(st.irregularAmount || 0));
    if (st.irregularMode === 'fixed' && irrAmt > 0) {
      var chk = live(data.accounts).filter(function (a) { return a.type === 'checking' && !a.archived; })[0];
      if (chk) {
        var irr = { id: '__irregular', frequency: 'monthly', interval: 1, dayOfMonth: Math.min(28, Math.max(1, +st.irregularDay || 15)), startDate: U.addDays(today, 1), active: true };
        occurrences(irr, U.addDays(today, 1), until).forEach(function (d) {
          out.push({ date: d, amount: irrAmt, kind: 'income', accountId: chk.id, toAccountId: null, categoryId: null, status: 'expected', src: 'irregular', txId: null, recurringId: null,
            essential: false, fixed: true, flexible: false, excludeStats: false, overdue: false, desc: st.irregularLabel || 'הכנסה לא סדירה (סכום זהיר)', tags: [], estimated: true });
        });
      }
    }
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return out;
  }
  function clone(o) { var c = {}; for (var k in o) c[k] = o[k]; return c; }

  /** השפעת תנועה אפקטיבית על חשבונות: {accountId: delta} */
  function effects(e) {
    var r = {};
    if (e.kind === 'income') r[e.accountId] = e.amount;
    else if (e.kind === 'expense') r[e.accountId] = -e.amount;
    else if (e.kind === 'transfer') {
      r[e.accountId] = (r[e.accountId] || 0) - e.amount;
      if (e.toAccountId) r[e.toAccountId] = (r[e.toAccountId] || 0) + e.amount;
    }
    return r;
  }

  // ------------------------------------------------------------------
  // יתרות
  // ------------------------------------------------------------------
  function balances(data, asOf, entries) {
    return balancesAt(data, [asOf], entries || expand(data, asOf))[0];
  }

  /** יתרות בכמה תאריכים במעבר אחד על התנועות (במקום מעבר לכל תאריך) */
  function balancesAt(data, dates, entries) {
    var accs = live(data.accounts), map = {}, info = byId(accs);
    accs.forEach(function (a) { map[a.id] = U.toAg(a.openingBalance); });
    var order = dates.map(function (d, i) { return { d: d, i: i }; }).sort(function (x, y) { return x.d < y.d ? -1 : x.d > y.d ? 1 : 0; });
    var done = entries.filter(function (e) { return e.status === 'done'; });
    if (!isSorted(done)) done = done.slice().sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
    // יתרת הפתיחה היא היתרה בתחילת יום הפתיחה. לתאריכים שלפניו מחשבים לאחור מהתנועות (למשל מייבוא):
    // מתחילים מ"יתרת פתיחה פחות כל מה שקרה לפני הפתיחה", ואז הצבירה הרגילה מחזירה בדיוק ליתרת הפתיחה ביום הפתיחה.
    done.forEach(function (e) {
      var ef = effects(e);
      for (var id in ef) { var a = info[id]; if (a && a.openingDate && e.date < a.openingDate) map[id] -= ef[id]; }
    });
    var out = new Array(dates.length), k = 0;
    order.forEach(function (o) {
      while (k < done.length && done[k].date <= o.d) {
        var e = done[k++], ef = effects(e);
        for (var id in ef) {
          var a = info[id];
          if (!a) continue;
          map[id] += ef[id];
        }
      }
      out[o.i] = summarize(accs, map);
    });
    return out;
  }
  function isSorted(arr) { for (var i = 1; i < arr.length; i++) if (arr[i].date < arr[i - 1].date) return false; return true; }
  function summarize(accs, src) {
    var map = {}, total = 0, debt = 0, limit = 0, floor = 0, checkingBal = 0, hasChecking = false;
    accs.forEach(function (a) {
      map[a.id] = Math.round(src[a.id]);
      if (a.includeInTotal !== false && !a.archived) total += map[a.id];
      if (a.type === 'checking' && a.includeInTotal !== false && !a.archived) {
        hasChecking = true;
        checkingBal += map[a.id];
        debt += Math.max(0, -map[a.id]);
        limit += Math.abs(U.toAg(a.creditLimit));
        floor += a.safetyBalance != null && a.safetyBalance !== '' ? U.toAg(a.safetyBalance) : 0;
      }
    });
    return {
      byAccount: map, total: Math.round(total), debt: Math.round(debt), limit: Math.round(limit),
      distanceToLimit: Math.round(limit - debt), floor: Math.round(floor), checking: Math.round(checkingBal), hasChecking: hasChecking
    };
  }

  /** יתרת אשראי: סכום לחיוב הקרוב ותאריך */
  function creditCardInfo(acc, bal, today) {
    var day = +acc.billingDay || 10;
    var next = today.slice(0, 8) + U.pad(Math.min(day, U.daysInMonth(+today.slice(0, 4), +today.slice(5, 7))));
    if (next < today) next = U.addMonths(today.slice(0, 7) + '-01', 1, day);
    return { nextChargeDate: next, nextChargeAmount: Math.round(Math.max(0, -bal)), limit: U.toAg(acc.creditLimit) };
  }

  // ------------------------------------------------------------------
  // סיכומי חודש
  // ------------------------------------------------------------------
  function monthSummary(entries, mk, opts) {
    opts = opts || {};
    var inc = 0, exp = 0, fixed = 0, variable = 0, essential = 0, flexible = 0, byCat = {};
    entries.forEach(function (e) {
      if (e.status !== 'done' || U.monthKey(e.date) !== mk) return;
      if (opts.forStats && e.excludeStats) return;
      if (e.kind === 'income') inc += e.amount;
      else if (e.kind === 'expense') {
        exp += e.amount;
        if (e.fixed) fixed += e.amount; else variable += e.amount;
        if (e.essential || e.fixed) essential += e.amount; else flexible += e.amount;
        byCat[e.categoryId || ''] = (byCat[e.categoryId || ''] || 0) + e.amount;
      }
    });
    return {
      month: mk, income: Math.round(inc), expense: Math.round(exp), net: Math.round(inc - exp),
      fixed: Math.round(fixed), variable: Math.round(variable), essential: Math.round(essential), flexible: Math.round(flexible),
      byCategory: byCat, savingsRate: inc > 0 ? (inc - exp) / inc : null
    };
  }

  /** הכנסות/הוצאות צפויות מהיום ועד סוף החודש (כולל מופעים שעבר מועדם ולא אושרו) */
  function expectedRest(entries, today, untilDate) {
    var inc = 0, exp = 0, list = [];
    entries.forEach(function (e) {
      if (e.status !== 'expected' || e.date > untilDate) return;
      if (e.kind === 'income') inc += e.amount;
      else if (e.kind === 'expense') exp += e.amount;
      list.push(e);
    });
    return { income: Math.round(inc), expense: Math.round(exp), list: list };
  }

  // ------------------------------------------------------------------
  // סטטיסטיקה על העבר
  // ------------------------------------------------------------------
  function fullMonthsBack(today, n) {
    var cur = U.monthKey(today), out = [];
    for (var i = n; i >= 1; i--) out.push(U.addMonthKey(cur, -i));
    return out;
  }

  /** חודשים שיש בהם נתונים (מאז התנועה הראשונה), לא מוחרגים */
  function usableMonths(data, entries, today, n, s) {
    var first = null;
    entries.forEach(function (e) { if (e.status === 'done' && (!first || e.date < first)) first = e.date; });
    live(data.accounts).forEach(function (a) { if (a.openingDate && (!first || a.openingDate < first)) first = a.openingDate; });
    var firstMk = first ? U.monthKey(first) : U.monthKey(today);
    return fullMonthsBack(today, n).filter(function (mk) {
      return mk >= firstMk && (s.excludedMonths || []).indexOf(mk) < 0;
    });
  }

  function isOutlier(e, s) {
    return U.toAg(s.bigOneOffThreshold) > 0 && e.kind === 'expense' && !e.fixed && e.amount >= U.toAg(s.bigOneOffThreshold);
  }

  /** ממוצע וחציון לכל קטגוריה ב-N החודשים המלאים האחרונים */
  function categoryStats(data, entries, today, n) {
    var s = settingsOf(data);
    var months = usableMonths(data, entries, today, n, s);
    var perCat = {};
    months.forEach(function (mk) {
      var tot = {};
      entries.forEach(function (e) {
        if (e.status !== 'done' || e.kind !== 'expense' || e.excludeStats || isOutlier(e, s)) return;
        if (U.monthKey(e.date) !== mk) return;
        tot[e.categoryId || ''] = (tot[e.categoryId || ''] || 0) + e.amount;
      });
      Object.keys(tot).forEach(function (c) { perCat[c] = perCat[c] || {}; perCat[c][mk] = tot[c]; });
    });
    var res = {};
    Object.keys(perCat).forEach(function (c) {
      var vals = months.map(function (mk) { return perCat[c][mk] || 0; });
      res[c] = { avg: Math.round(U.sum(vals) / (vals.length || 1)), median: Math.round(U.median(vals)), months: vals.length };
    });
    return { months: months, byCategory: res };
  }

  /** תחזית הוצאות משתנות לחודש: נמוך/צפוי/גבוה + הסבר */
  function variableForecast(data, entries, today) {
    var s = settingsOf(data);
    var n = +s.statsMonths || 3;
    var months = usableMonths(data, entries, today, n, s);
    var catMonth = {};
    var totals = months.map(function (mk) {
      var t = 0;
      entries.forEach(function (e) {
        if (e.status === 'done' && e.kind === 'expense' && !e.fixed && !e.excludeStats && !isOutlier(e, s) && U.monthKey(e.date) === mk) {
          t += e.amount;
          var c = e.categoryId || '';
          catMonth[c] = catMonth[c] || {}; catMonth[c][mk] = (catMonth[c][mk] || 0) + e.amount;
        }
      });
      return t;
    });
    var byCategory = {};
    Object.keys(catMonth).forEach(function (c) {
      byCategory[c] = Math.round(U.median(months.map(function (mk) { return catMonth[c][mk] || 0; })));
    });
    var basis, low, mid, high;
    if (totals.length >= 1) {
      if (totals.length <= 4) { low = Math.min.apply(null, totals); high = Math.max.apply(null, totals); }
      else { low = U.quantile(totals, 0.2); high = U.quantile(totals, 0.8); }
      mid = U.median(totals);
      basis = 'חציון ההוצאות המשתנות ב־' + totals.length + ' החודשים המלאים האחרונים' +
        (totals.length <= 4 ? ' (טווח: המינימום והמקסימום)' : ' (טווח: אחוזון 20–80)') +
        '. לא כולל תנועות קבועות, תנועות מוחרגות וחודשים מוחרגים.';
    } else {
      // אין חודש מלא: הערכה לפי הקצב של החודש הנוכחי
      var mk = U.monthKey(today), spent = 0;
      entries.forEach(function (e) {
        if (e.status === 'done' && e.kind === 'expense' && !e.fixed && !e.excludeStats && U.monthKey(e.date) === mk && e.date <= today) spent += e.amount;
      });
      var day = +today.slice(8, 10), dim = U.daysInMonth(+today.slice(0, 4), +today.slice(5, 7));
      mid = day >= 5 ? spent / day * dim : 0;
      low = mid * 0.8; high = mid * 1.3;
      basis = day >= 5 ? 'אין עדיין חודש מלא של נתונים — הערכה לפי קצב ההוצאות המשתנות בחודש הנוכחי (' + day + ' ימים). אמינות נמוכה.'
        : 'אין מספיק נתונים להערכת הוצאות משתנות. התחזית כוללת רק תנועות קבועות וצפויות.';
    }
    return { low: Math.round(low), expected: Math.round(mid), high: Math.round(high), months: months, totals: totals, basis: basis, byCategory: byCategory };
  }

  // ------------------------------------------------------------------
  // תחזית יומית
  // ------------------------------------------------------------------
  function forecast(data, today, days, entries) {
    entries = entries || expand(data, today, U.addDays(today, days + 31));
    var bal = balances(data, today, entries);
    var included = {};
    live(data.accounts).forEach(function (a) { included[a.id] = a.includeInTotal !== false && !a.archived; });
    var vf = variableForecast(data, entries, today);
    var end = U.addDays(today, days);

    // שינוי יומי ידוע
    var known = {};
    entries.forEach(function (e) {
      if (e.status !== 'expected') return;
      var d = e.date < today ? today : e.date;
      if (d > end) return;
      var ef = effects(e), delta = 0;
      for (var id in ef) if (included[id]) delta += ef[id];
      known[d] = (known[d] || 0) + delta;
    });

    // החודש הנוכחי: התחזית משלימה רק את מה שעוד לא הוצא בכל קטגוריה (לא סופרת פעמיים)
    var mk = U.monthKey(today), spentCat = {}, spentAll = 0;
    entries.forEach(function (e) {
      if (e.status === 'done' && e.kind === 'expense' && !e.fixed && !e.excludeStats && U.monthKey(e.date) === mk && e.date <= today) {
        spentCat[e.categoryId || ''] = (spentCat[e.categoryId || ''] || 0) + e.amount; spentAll += e.amount;
      }
    });
    var cats = Object.keys(vf.byCategory || {});
    function restOfMonth(monthly) {
      if (!cats.length) return Math.max(0, monthly - spentAll);
      var scale = vf.expected ? monthly / vf.expected : 1, r = 0;
      cats.forEach(function (c) { r += Math.max(0, vf.byCategory[c] * scale - (spentCat[c] || 0)); });
      return r;
    }
    var dimNow = U.daysInMonth(+today.slice(0, 4), +today.slice(5, 7)), daysLeftNow = dimNow - +today.slice(8, 10) + 1;
    var restNow = { low: restOfMonth(vf.low), expected: restOfMonth(vf.expected), high: restOfMonth(vf.high) };
    function dailyRate(which, monthly, d) {
      if (U.monthKey(d) === mk) return restNow[which] / daysLeftNow;
      return monthly / U.daysInMonth(+d.slice(0, 4), +d.slice(5, 7));
    }

    var series = [], k = bal.total, ex = bal.total, lo = bal.total, hi = bal.total, d = today;
    var firstBelowZero = null, firstBelowFloor = null, minExpected = { date: today, value: bal.total };
    for (var i = 0; i <= days; i++) {
      var kd = known[d] || 0;
      k += kd; ex += kd; lo += kd; hi += kd;
      ex -= dailyRate('expected', vf.expected, d);
      lo -= dailyRate('high', vf.high, d);  // תרחיש פסימי = הוצאה גבוהה
      hi -= dailyRate('low', vf.low, d);
      series.push({ date: d, known: Math.round(k), expected: Math.round(ex), low: Math.round(lo), high: Math.round(hi) });
      if (ex < 0 && !firstBelowZero && bal.total >= 0) firstBelowZero = d;
      if (bal.hasChecking && ex < bal.floor && bal.floor !== 0 && !firstBelowFloor) firstBelowFloor = d;
      if (ex < minExpected.value) minExpected = { date: d, value: Math.round(ex) };
      d = U.addDays(d, 1);
    }
    return {
      start: bal.total, series: series, variable: vf, firstBelowZero: firstBelowZero, firstBelowFloor: firstBelowFloor,
      floor: bal.floor, minExpected: minExpected,
      basis: 'קו "ידוע": יתרה נוכחית + תנועות צפויות/ממתינות + מופעי קבועות. קו "צפוי": בנוסף הערכת הוצאות משתנות — ' + vf.basis
    };
  }

  // ------------------------------------------------------------------
  // יציאה מהחובה
  // ------------------------------------------------------------------
  function monthsToZero(debt, monthlyPay, annualRatePct) {
    if (debt <= 0) return 0;
    var r = (+annualRatePct || 0) / 100 / 12;
    if (monthlyPay <= 0) return Infinity;
    if (r === 0) return debt / monthlyPay;
    if (monthlyPay <= debt * r) return Infinity;
    return -Math.log(1 - debt * r / monthlyPay) / Math.log(1 + r);
  }
  function requiredMonthly(debt, months, annualRatePct) {
    if (debt <= 0) return 0;
    months = Math.max(1, months);
    var r = (+annualRatePct || 0) / 100 / 12;
    if (r === 0) return debt / months;
    return debt * r / (1 - Math.pow(1 + r, -months));
  }
  function addMonthsFrac(date, months) {
    if (!isFinite(months)) return null;
    return U.addDays(date, Math.ceil(months * 30.44));
  }

  /** קצב נוכחי: ממוצע נטו חודשי בחודשים המלאים האחרונים */
  function currentPace(data, entries, today) {
    var s = settingsOf(data);
    var months = usableMonths(data, entries, today, 3, s);
    if (months.length) {
      var nets = months.map(function (mk) { return monthSummary(entries, mk).net; });
      return { value: Math.round(U.sum(nets) / nets.length), basis: 'ממוצע הנטו (הכנסות פחות הוצאות) ב־' + months.length + ' החודשים המלאים האחרונים', months: months };
    }
    // אין היסטוריה: נטו צפוי לחודש הנוכחי
    var mk = U.monthKey(today), sum = monthSummary(entries, mk), rest = expectedRest(entries, today, U.monthEnd(today));
    var vf = variableForecast(data, entries, today);
    var spentVar = sum.variable;
    var restVar = Math.max(0, vf.expected - spentVar);
    var v = sum.income + rest.income - sum.expense - rest.expense - restVar;
    return { value: Math.round(v), basis: 'אין עדיין חודש מלא — הנטו הצפוי לחודש הנוכחי (בוצע + צפוי + הערכת משתנות). אמינות נמוכה.', months: [] };
  }

  function debtPlan(data, today, entries) {
    entries = entries || expand(data, today);
    var s = settingsOf(data);
    var bal = balances(data, today, entries);
    var rate = +s.annualInterestRate || 0;
    var debt = bal.debt;
    var monthlyInterest = Math.round(debt * rate / 100 / 12 + U.toAg(s.monthlyBankFees));
    var pace = currentPace(data, entries, today);
    var target, targetDate, monthsTarget, mode = s.goalMode;
    if (mode === 'date' && s.goalDate && s.goalDate > today) {
      monthsTarget = U.diffDays(today, s.goalDate) / 30.44;
      target = Math.round(requiredMonthly(debt, monthsTarget, rate));
      targetDate = s.goalDate;
    } else {
      mode = 'surplus';
      target = U.toAg(s.goalSurplus);
      monthsTarget = monthsToZero(debt, target, rate);
      targetDate = addMonthsFrac(today, monthsTarget);
    }
    var mPace = monthsToZero(debt, pace.value, rate);
    // ההיסטוריה של גובה החובה בסוף כל חודש (12 חודשים)
    var hDates = [];
    for (var i = 12; i >= 1; i--) hDates.push(U.monthEnd(U.addMonthKey(U.monthKey(today), -i) + '-01'));
    var history = balancesAt(data, hDates, entries).map(function (b, j) { return { date: hDates[j], debt: b.debt }; });
    history.push({ date: today, debt: debt });
    // קו יעד: מתאריך הגדרת היעד עד האפס
    var gStart = s.goalStartDate || today, gDebt = s.goalStartDebt != null && s.goalStartDebt !== '' ? U.toAg(s.goalStartDebt) : debt;
    var goalLine = [];
    if (gDebt > 0) {
      var gEnd = mode === 'date' && s.goalDate ? s.goalDate : targetDate;
      if (gEnd) {
        var totalM = Math.max(1, U.diffDays(gStart, gEnd) / 30.44);
        var pay = requiredMonthly(gDebt, totalM, rate), r = rate / 100 / 12, dval = gDebt, dd = gStart;
        goalLine.push({ date: gStart, debt: Math.round(gDebt) });
        for (var m = 1; m <= Math.ceil(totalM) && m < 120; m++) {
          dval = Math.max(0, dval * (1 + r) - pay); dd = U.addMonths(gStart, m);
          goalLine.push({ date: dd, debt: Math.round(dval) });
          if (dval <= 0) break;
        }
      }
    }
    return {
      debt: debt, limit: bal.limit, distanceToLimit: bal.distanceToLimit, usedPct: bal.limit ? debt / bal.limit : null,
      annualRate: rate, monthlyInterest: monthlyInterest,
      pace: pace, paceMonths: mPace, paceZeroDate: debt > 0 ? addMonthsFrac(today, mPace) : today,
      mode: mode, targetMonthly: target, targetMonths: monthsTarget, targetZeroDate: debt > 0 ? targetDate : today,
      history: history, goalLine: goalLine,
      explanation: 'החישוב כולל ריבית משוערת של ' + rate + '% בשנה על יתרת החובה' + (+s.monthlyBankFees ? ' ועמלות של ' + U.fmtAg(U.toAg(s.monthlyBankFees)) + ' בחודש' : '') +
        '. "קצב נוכחי" = ' + pace.basis + '.'
    };
  }

  // ------------------------------------------------------------------
  // קופות
  // ------------------------------------------------------------------
  function fundsPlan(data, today) {
    return live(data.funds).map(function (f) {
      var remaining = Math.max(0, U.toAg(f.targetAmount) - U.toAg(f.saved));
      var monthsLeft = f.dueDate ? Math.max(1, Math.ceil(U.diffDays(today, f.dueDate) / 30.44)) : 12;
      var monthly = U.toAg(f.monthlyOverride) > 0 ? U.toAg(f.monthlyOverride) : Math.ceil(remaining / monthsLeft);
      return { fund: f, remaining: Math.round(remaining), monthsLeft: monthsLeft, monthly: Math.round(remaining > 0 ? monthly : 0),
        pct: U.toAg(f.targetAmount) ? Math.min(1, U.toAg(f.saved) / U.toAg(f.targetAmount)) : 0 };
    });
  }

  // ------------------------------------------------------------------
  // בטוח להוציא
  // ------------------------------------------------------------------
  /**
   * חיובי כרטיסי אשראי מהיום עד end — כל מועדי החיוב בתקופה, לא רק הקרוב.
   * חיוב k = (בראשון: היתרה שכבר נצברה בכרטיס) + הוצאות צפויות על הכרטיס שנופלות במחזור
   *          − תשלומים צפויים לכרטיס (העברות) שמתוזמנים למחזור הזה. מה שנשאר ≥ 0 הוא החיוב.
   * כך העברה חלקית לא "מבטלת" את החיוב, ואין ספירה כפולה: ההעברה עצמה נספרת כתנועה צפויה, והחיוב הוא רק היתרה.
   */
  function cardSchedule(data, today, end, entries, bal) {
    var out = [];
    live(data.accounts).forEach(function (a) {
      if (a.type !== 'credit' || a.archived || a.includeInTotal === false) return;
      var day = +a.billingDay || 10, dates = [];
      var d = creditCardInfo(a, bal.byAccount[a.id] || 0, today).nextChargeDate;
      for (var g = 0; d <= end && g < 60; g++) { dates.push(d); d = U.addMonths(d, 1, day); }
      dates.forEach(function (bd, k) {
        var prev = k ? dates[k - 1] : null;
        var owed = k === 0 ? Math.max(0, -(bal.byAccount[a.id] || 0)) : 0, charges = 0, payments = 0;
        entries.forEach(function (e) {
          if (e.status !== 'expected') return;
          var ed = e.date < today ? today : e.date;
          if (e.kind === 'expense' && e.accountId === a.id && ed < bd && (!prev || ed >= prev)) charges += e.amount;
          if (e.kind === 'transfer' && e.toAccountId === a.id && ed <= bd && (!prev || ed > prev)) payments += e.amount;
        });
        var amount = owed + charges - payments;
        if (amount > 0) out.push({ accountId: a.id, account: a, name: a.name, date: bd, amount: Math.round(amount), owed: owed, charges: charges, payments: payments });
      });
    });
    return out.sort(function (x, y) { return x.date < y.date ? -1 : 1; });
  }

  function flexSpent(entries, from, to) {
    var t = 0;
    entries.forEach(function (e) { if (e.status === 'done' && e.kind === 'expense' && e.flexible && e.date >= from && e.date <= to) t += e.amount; });
    return t;
  }

  /** תאריך ההכנסה הצפויה הבאה (לתקופה "עד ההכנסה הבאה") */
  function nextIncomeDate(entries, today) {
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (e.status === 'expected' && e.kind === 'income' && e.date > today) return e.date;
    }
    return null;
  }

  /**
   * בטוח להוציא — לפי תוספת האפיון, סעיף 3:
   *   בטוח לתקופה = יתרת עו״ש נוכחית + הכנסות צפויות עד סוף התקופה
   *                 − הוצאות קבועות וצפויות עד סוף התקופה − הפרשה ליציאה מהחובה − יתרת ביטחון
   *   ליום = בטוח לתקופה / ימים שנותרו. שלילי → 0, עם הצגת החוסר.
   * שיטה חלופית ('flow', בהגדרות): במקום לדרוש כיסוי של כל המינוס בתקופה,
   *   דורשת שהיתרה בסוף התקופה תהיה גבוהה מהיתרה בתחילת החודש בגובה ההפרשה.
   * כל הסכומים באגורות.
   */
  function safeToSpend(data, today, entries) {
    entries = entries || expand(data, today);
    var s = settingsOf(data);
    var method = s.safeMethod === 'flow' ? 'flow' : 'spec';
    var accs = live(data.accounts).filter(function (a) { return !a.archived && a.includeInTotal !== false; });
    var cashSet = {}, hasChecking = false;
    accs.forEach(function (a) { if (a.type === 'checking') { cashSet[a.id] = true; hasChecking = true; } });
    if (!hasChecking) accs.forEach(function (a) { if (a.type !== 'credit') cashSet[a.id] = true; });

    var mEnd = periodOf(today, s.budgetMonthStartDay).end, end = mEnd;
    if (s.safePeriod === 'nextIncome') { var ni = nextIncomeDate(entries, today); if (ni) end = U.addDays(ni, -1); }
    var daysLeft = U.diffDays(today, end) + 1;

    var bal = balances(data, today, entries);
    var cash = 0;
    Object.keys(cashSet).forEach(function (id) { cash += bal.byAccount[id] || 0; });

    // הכנסות והוצאות צפויות שנוגעות לעו״ש עד סוף התקופה
    var inc = 0, out = 0, items = [];
    entries.forEach(function (e) {
      if (e.status !== 'expected' || e.date > end) return;
      var ef = effects(e), delta = 0;
      for (var id in ef) if (cashSet[id]) delta += ef[id];
      if (delta > 0) inc += delta; else if (delta < 0) out += -delta;
      if (delta) items.push(e);
    });
    // כל חיובי האשראי בתקופה (יתרת החיוב אחרי תשלומים צפויים לכרטיס)
    var cardCharges = cardSchedule(data, today, end, entries, bal);
    cardCharges.forEach(function (c) { out += c.amount; });

    var plan = debtPlan(data, today, entries);
    var allocation = plan.debt > 0 ? Math.max(0, plan.targetMonthly) : U.toAg(s.savingsTarget);
    var fundsAlloc = 0;
    fundsPlan(data, today).forEach(function (f) { fundsAlloc += f.monthly; });
    var safety = bal.floor; // סכום יתרות הביטחון של חשבונות העו״ש

    var pool, monthStartCash = null;
    if (method === 'spec') {
      pool = cash + inc - out - allocation - fundsAlloc - safety;
    } else {
      var sb = balances(data, U.addDays(periodOf(today, s.budgetMonthStartDay).start, -1), entries);
      monthStartCash = 0;
      Object.keys(cashSet).forEach(function (id) { monthStartCash += sb.byAccount[id] || 0; });
      var liquidity = cash + inc - out + bal.limit - safety; // לא לחצות את המסגרת פחות כרית
      pool = Math.min(cash + inc - out - (monthStartCash + allocation + fundsAlloc), liquidity);
    }

    var spentToday = flexSpent(entries, today, today);
    var perDay = Math.floor((pool + spentToday) / daysLeft);
    var safeToday = Math.max(0, perDay - spentToday);
    var shortfall = pool < 0 ? -pool : 0;

    // שבוע: ראשון–שבת, בתוך התקופה
    var wStart = U.weekStart(today), wEnd = U.addDays(wStart, 6);
    var weekDaysLeft = U.diffDays(today, wEnd < end ? wEnd : end) + 1;
    var safeWeek = Math.max(0, perDay * weekDaysLeft - spentToday);
    var weeklyBudget = U.toAg(s.weeklyFlexBudget), weekRemaining = null, rollover = 0;
    var spentWeek = flexSpent(entries, wStart, today);
    if (weeklyBudget > 0) {
      if (s.weeklyRollover) {
        var pS = U.addDays(wStart, -7), pE = U.addDays(wStart, -1);
        var hasHistory = entries.some(function (e) { return e.status === 'done' && e.date <= pE; });
        if (hasHistory) rollover = weeklyBudget - flexSpent(entries, pS, pE);
      }
      weekRemaining = weeklyBudget + rollover - spentWeek;
      safeWeek = Math.max(0, Math.min(safeWeek, weekRemaining));
    }

    var lines = [
      ['יתרת עו״ש נוכחית', cash],
      ['+ הכנסות צפויות עד ' + U.fmtDate(end), inc],
      ['− הוצאות קבועות וצפויות עד ' + U.fmtDate(end), -out],
      ['− הפרשה ליציאה מהחובה' + (plan.debt > 0 ? '' : ' / חיסכון'), -allocation]
    ];
    if (fundsAlloc) lines.push(['− הפרשה לקופות', -fundsAlloc]);
    if (method === 'spec') lines.push(['− יתרת ביטחון', -safety]);
    else lines.push(['− יתרה בתחילת החודש (שיטת תזרים)', -monthStartCash]);
    lines.push(['= בטוח להוציא בתקופה', pool]);

    return {
      method: method, periodEnd: end, daysLeft: daysLeft,
      today: safeToday, week: safeWeek, period: pool, perDay: Math.max(0, perDay), shortfall: shortfall,
      cash: cash, income: inc, outflow: out, allocation: allocation, fundsAlloc: fundsAlloc, safety: safety,
      spentToday: spentToday, spentWeek: spentWeek, weeklyBudget: weeklyBudget, rollover: rollover,
      weekRemaining: weekRemaining, items: items, cardCharges: cardCharges, lines: lines,
      explanation: shortfall
        ? 'חסרים ' + U.fmtAg(shortfall) + ' כדי לעמוד בהתחייבויות, בהפרשה וביתרת הביטחון עד ' + U.fmtDate(end) + '. לכן הבטוח להוציא הוא 0.'
        : U.fmtAg(pool) + ' לחלוקה על ' + daysLeft + ' ימים עד ' + U.fmtDate(end) + ' — כ־' + U.fmtAg(Math.max(0, perDay)) + ' ליום.'
    };
  }

  /** השפעת הוצאה גמישה לפני שמירה */
  function expenseImpact(data, today, amount, categoryId, entries) {
    entries = entries || expand(data, today);
    var plan = debtPlan(data, today, entries), safe = safeToSpend(data, today, entries);
    var res = { delayDays: null, weekOver: null, budgetOver: null, todayOver: null };
    if (plan.debt > 0) {
      var pace = plan.pace.value > 0 ? plan.pace.value : plan.targetMonthly;
      if (pace > 0) res.delayDays = Math.max(1, Math.round(amount / (pace / 30.44)));
    }
    if (safe.weekRemaining != null && amount > safe.weekRemaining) res.weekOver = amount - Math.max(0, safe.weekRemaining);
    if (amount > safe.today) res.todayOver = amount - safe.today;
    if (categoryId) {
      var b = budgetStatus(data, today, entries).filter(function (x) { return x.categoryId === categoryId; })[0];
      if (b && b.spent + amount > b.budget) res.budgetOver = Math.round(b.spent + amount - b.budget);
    }
    return res;
  }

  // ------------------------------------------------------------------
  // תקציבים
  // ------------------------------------------------------------------
  function budgetStatus(data, today, entries) {
    entries = entries || expand(data, today);
    var s = settingsOf(data), mk = U.monthKey(today);
    var sum = monthSummary(entries, mk);
    var expectedByCat = {};
    entries.forEach(function (e) {
      if (e.status === 'expected' && e.kind === 'expense' && U.monthKey(e.date < today ? today : e.date) === mk)
        expectedByCat[e.categoryId] = (expectedByCat[e.categoryId] || 0) + e.amount;
    });
    return live(data.budgets).filter(function (b) { return U.toAg(b.monthlyAmount) > 0; }).map(function (b) {
      var spent = sum.byCategory[b.categoryId] || 0, budget = U.toAg(b.monthlyAmount), pct = spent / budget;
      return {
        id: b.id, categoryId: b.categoryId, budget: budget, spent: Math.round(spent), expected: Math.round(expectedByCat[b.categoryId] || 0),
        remaining: Math.round(budget - spent), pct: pct,
        state: pct >= 1 ? 'over' : pct >= (+s.budgetWarnPct || 80) / 100 ? 'warn' : 'ok'
      };
    });
  }

  function tagTotals(entries) {
    var t = {};
    entries.forEach(function (e) {
      if (e.status !== 'done' || e.kind !== 'expense') return;
      (e.tags || []).forEach(function (tag) {
        if (!tag) return;
        t[tag] = t[tag] || { tag: tag, total: 0, count: 0, first: e.date, last: e.date };
        t[tag].total += e.amount; t[tag].count++;
        if (e.date < t[tag].first) t[tag].first = e.date;
        if (e.date > t[tag].last) t[tag].last = e.date;
      });
    });
    return Object.keys(t).map(function (k) { t[k].total = Math.round(t[k].total); return t[k]; })
      .sort(function (a, b) { return b.total - a.total; });
  }

  // ------------------------------------------------------------------
  // קבועות: התחייבויות קרובות ושינויי מחיר
  // ------------------------------------------------------------------
  function upcoming(entries, today, days) {
    var end = U.addDays(today, days);
    return entries.filter(function (e) { return e.status === 'expected' && e.date <= end; });
  }

  function fixedMonthlyTotals(data) {
    var inc = 0, exp = 0;
    live(data.recurring).forEach(function (r) {
      if (r.active === false) return;
      var m = monthlyEquivalent(r);
      if (r.type === 'income') inc += m; else if (r.type === 'expense') exp += m;
    });
    return { income: Math.round(inc), expense: Math.round(exp) };
  }

  function priceChanges(data) {
    var s = settingsOf(data), out = [];
    var txs = live(data.transactions).filter(function (t) { return t.recurringId && t.status === 'done'; });
    var byR = U.groupBy(txs, function (t) { return t.recurringId; });
    live(data.recurring).forEach(function (r) {
      var list = (byR[r.id] || []).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
      if (!list.length) return;
      var last = Math.abs(U.toAg(list[0].amount)), tmpl = Math.abs(U.toAg(r.amount));
      if (!tmpl) return;
      var diff = (last - tmpl) / tmpl;
      if (Math.abs(diff) * 100 >= (+s.priceChangePct || 3) && Math.abs(last - tmpl) >= 100 && !r.estimated) {
        out.push({ recurring: r, last: last, template: tmpl, diff: diff, date: list[0].date });
      } else if (list.length >= 2) {
        var prev = Math.abs(U.toAg(list[1].amount));
        if (prev && Math.abs((last - prev) / prev) * 100 >= (+s.priceChangePct || 3) && Math.abs(last - prev) >= 100)
          out.push({ recurring: r, last: last, template: prev, diff: (last - prev) / prev, date: list[0].date, vsPrevious: true });
      }
    });
    return out;
  }

  // ------------------------------------------------------------------
  // יומן תזרים
  // ------------------------------------------------------------------
  function cashflowCalendar(entries, mk, today) {
    var days = {};
    entries.forEach(function (e) {
      var d = e.status === 'expected' && e.date < today ? today : e.date;
      if (U.monthKey(d) !== mk || e.kind === 'transfer') return;
      var x = days[d] = days[d] || { inDone: 0, outDone: 0, inExp: 0, outExp: 0, items: [] };
      var isIn = e.kind === 'income' || (e.kind === 'expense' && e.amount < 0);
      var a = Math.abs(e.amount);
      if (e.status === 'done') { if (isIn) x.inDone += a; else x.outDone += a; }
      else { if (isIn) x.inExp += a; else x.outExp += a; }
      x.items.push(e);
    });
    return days;
  }

  // ------------------------------------------------------------------
  // קטגוריות שעלו
  // ------------------------------------------------------------------
  function risingCategories(data, entries, today) {
    var lastFull = U.addMonthKey(U.monthKey(today), -1);
    var st = categoryStats(data, entries, U.addMonths(today, -1), 6); // הממוצע שלפני החודש האחרון
    var last = monthSummary(entries, lastFull, { forStats: true }).byCategory;
    var cur = monthSummary(entries, U.monthKey(today), { forStats: true }).byCategory;
    var out = [];
    Object.keys(st.byCategory).forEach(function (c) {
      var avg = st.byCategory[c].avg;
      if (avg <= 0) return;
      var v = last[c] || 0;
      if (v > avg * 1.25 && v - avg >= 10000) out.push({ categoryId: c, month: lastFull, value: Math.round(v), avg: avg, pct: v / avg - 1 });
      var vc = cur[c] || 0;
      if (vc > avg * 1.1 && vc - avg >= 10000) out.push({ categoryId: c, month: U.monthKey(today), value: Math.round(vc), avg: avg, pct: vc / avg - 1, current: true });
    });
    return out.sort(function (a, b) { return b.pct - a.pct; });
  }

  // ------------------------------------------------------------------
  // הוצאות משותפות — מי חייב למי
  // ------------------------------------------------------------------
  function sharedBalances(data, people) {
    var owe = {}; // owe[a][b] = a חייב ל-b
    live(data.transactions).forEach(function (t) {
      if (!t.shared || !t.paidBy || t.status !== 'done' || t.type !== 'expense') return;
      var others = people.filter(function (p) { return p !== t.paidBy; });
      if (!others.length) return;
      var payerPct = t.splitPercent != null && t.splitPercent !== '' ? +t.splitPercent : 100 / people.length;
      var each = Math.abs(U.toAg(t.amount)) * (100 - payerPct) / 100 / others.length;
      others.forEach(function (o) {
        owe[o] = owe[o] || {}; owe[o][t.paidBy] = (owe[o][t.paidBy] || 0) + each;
      });
    });
    var res = [];
    for (var i = 0; i < people.length; i++) for (var j = i + 1; j < people.length; j++) {
      var a = people[i], b = people[j];
      var net = ((owe[a] || {})[b] || 0) - ((owe[b] || {})[a] || 0);
      if (Math.abs(net) >= 50) res.push(net > 0 ? { from: a, to: b, amount: Math.round(net) } : { from: b, to: a, amount: Math.round(-net) });
    }
    return res;
  }

  // ------------------------------------------------------------------
  // כפילויות
  // ------------------------------------------------------------------
  /** תנועה דומה (סכום+סוג+קטגוריה) שנוצרה לאחרונה ממכשיר אחר */
  function findSimilarRecent(tx, all, nowIso, windowMin, deviceId) {
    var now = new Date(nowIso).getTime(), w = (windowMin || 10) * 60000;
    return live(all).filter(function (t) {
      if (t.id === tx.id || t.type !== tx.type) return false;
      if (Math.abs(U.toAg(t.amount)) !== Math.abs(U.toAg(tx.amount))) return false;
      if ((t.categoryId || '') !== (tx.categoryId || '')) return false;
      if (deviceId && t.deviceId === deviceId) return false;
      var c = new Date(t.createdAt || 0).getTime();
      return Math.abs(now - c) <= w;
    });
  }

  /** התאמת שורת ייבוא לתנועה קיימת */
  function matchImport(row, txs, accountId) {
    return live(txs).filter(function (t) {
      if (accountId && t.accountId !== accountId && t.toAccountId !== accountId) return false;
      if (Math.abs(U.toAg(t.amount)) !== Math.abs(U.toAg(row.amount))) return false;
      return Math.abs(U.diffDays(t.date, row.date)) <= 3;
    });
  }

  // ------------------------------------------------------------------
  // התראות
  // ------------------------------------------------------------------
  function alerts(data, today, entries, extra) {
    entries = entries || expand(data, today);
    extra = extra || {};
    var s = settingsOf(data), out = [];
    var plan = debtPlan(data, today, entries), safe = safeToSpend(data, today, entries);
    if (plan.limit > 0 && plan.debt / plan.limit * 100 >= +s.nearLimitPct)
      out.push({ level: 'danger', code: 'nearLimit', text: 'החובה הגיעה ל־' + Math.round(plan.debt / plan.limit * 100) + '% מהמסגרת. נשארו ' + U.fmtAg(plan.distanceToLimit) + '.' });
    var pj = projection(data, today, 30, entries), bf = null;
    if (pj.series.length && CALC_HAS_CHECKING(data)) pj.series.some(function (p) { if (p.expected < balances(data, today, entries).floor) { bf = p.date; return true; } return false; });
    var fc = { firstBelowFloor: bf };
    if (fc.firstBelowFloor) out.push({ level: 'danger', code: 'belowFloor', text: 'לפי התחזית, העו״ש יירד מתחת ליתרת הביטחון ב־' + U.fmtDate(fc.firstBelowFloor) + '.' });
    upcoming(entries, today, +s.largeChargeDays || 7).forEach(function (e) {
      if (e.kind === 'expense' && e.amount >= U.toAg(s.largeChargeThreshold))
        out.push({ level: 'warn', code: 'largeCharge', text: 'חיוב גדול צפוי: ' + (e.desc || 'ללא תיאור') + ' — ' + U.fmtAg(e.amount) + ' ב־' + U.fmtDate(e.date < today ? today : e.date) + '.' });
    });
    if (safe.weekRemaining != null && safe.weekRemaining < 0) out.push({ level: 'warn', code: 'weekOver', text: 'חריגה מהתקציב השבועי ב־' + U.fmtAg(-safe.weekRemaining) + '.' });
    var mk = U.monthKey(today), ms = monthSummary(entries, mk), rest = expectedRest(entries, today, U.monthEnd(today));
    var vf = variableForecast(data, entries, today);
    var projInc = ms.income + rest.income, projExp = ms.expense + rest.expense + Math.max(0, vf.expected - ms.variable);
    if (projExp > projInc && (projInc > 0 || projExp > 0))
      out.push({ level: 'warn', code: 'monthNegative', text: 'צפי לחודש הזה: ההוצאות (' + U.fmtAg(projExp) + ') גבוהות מההכנסות (' + U.fmtAg(projInc) + ').' });
    var lastEntry = null;
    live(data.transactions).forEach(function (t) { var c = (t.createdAt || '').slice(0, 10); if (c && (!lastEntry || c > lastEntry)) lastEntry = c; });
    if (lastEntry && U.diffDays(lastEntry, today) >= +s.noEntryDays)
      out.push({ level: 'info', code: 'noEntry', text: 'לא הוזנה תנועה כבר ' + U.diffDays(lastEntry, today) + ' ימים. שכחת משהו?' });
    budgetStatus(data, today, entries).forEach(function (b) {
      var cat = byId(data.categories)[b.categoryId];
      if (b.state === 'over') out.push({ level: 'warn', code: 'budgetOver', text: 'תקציב "' + (cat ? cat.name : '') + '" נוצל במלואו (' + Math.round(b.pct * 100) + '%).' });
      else if (b.state === 'warn') out.push({ level: 'info', code: 'budgetWarn', text: 'תקציב "' + (cat ? cat.name : '') + '" נוצל ב־' + Math.round(b.pct * 100) + '%.' });
    });
    priceChanges(data).forEach(function (p) {
      out.push({ level: 'info', code: 'priceChange', text: '"' + p.recurring.name + '" ' + (p.diff > 0 ? 'התייקר' : 'הוזל') + ': ' + U.fmtAg(p.last) + ' לעומת ' + U.fmtAg(p.template) + (p.vsPrevious ? ' בפעם הקודמת' : ' בתבנית') + '.' });
    });
    var overdue = entries.filter(function (e) { return e.src === 'recurring' && e.overdue; });
    if (overdue.length) out.push({ level: 'info', code: 'overdue', text: overdue.length + ' תנועות קבועות שמועדן עבר ממתינות לאישור.' });
    return out;
  }

  // ------------------------------------------------------------------
  // צפי יתרה מפורט (עו״ש) — תוספת לאפיון, סעיף 1
  // ------------------------------------------------------------------
  function cashSetOf(data) {
    var accs = live(data.accounts).filter(function (a) { return !a.archived && a.includeInTotal !== false; });
    var set = {}, has = false;
    accs.forEach(function (a) { if (a.type === 'checking') { set[a.id] = true; has = true; } });
    if (!has) accs.forEach(function (a) { if (a.type !== 'credit') set[a.id] = true; });
    return set;
  }

  /**
   * יתרה צפויה בתאריך horizon, עם פירוק מלא:
   * יתרה נוכחית + הכנסות צפויות − קבועות וצפויות − חיובי אשראי − הוצאות משתנות (סטטיסטיקה) = יתרה צפויה,
   * ואז − הפרשה ליציאה מהחובה = יתרה צפויה פנויה. שלושה תרחישים: זהיר / צפוי / אופטימי.
   */
  function projection(data, today, days, entries) {
    days = days || 30;
    var end = U.addDays(today, days);
    entries = entries || expand(data, today, U.addDays(end, 31));
    var s = settingsOf(data);
    var cash = cashSetOf(data), bal = balances(data, today, entries);
    var accs = byId(live(data.accounts));
    var start = 0; Object.keys(cash).forEach(function (id) { start += bal.byAccount[id] || 0; });
    var vf = variableForecast(data, entries, today);

    var events = {}; // date → {income, fixed, card}
    function ev(d) { return events[d] = events[d] || { income: 0, fixed: 0, card: 0, items: [] }; }
    entries.forEach(function (e) {
      if (e.status !== 'expected') return;
      var d = e.date < today ? today : e.date;
      if (d > end) return;
      var ef = effects(e), delta = 0;
      for (var id in ef) if (cash[id]) delta += ef[id];
      if (!delta) return;
      // תשלום לכרטיס אשראי (העברה מהעו״ש) — בשורת חיובי האשראי
      if (e.kind === 'transfer' && e.toAccountId && accs[e.toAccountId] && accs[e.toAccountId].type === 'credit') { ev(d).card += -delta; ev(d).items.push(e); return; }
      if (delta > 0) ev(d).income += delta; else ev(d).fixed += -delta;
      ev(d).items.push(e);
    });
    // כל מועדי החיוב בתקופה; כל חיוב = היתרה אחרי תשלומים צפויים לכרטיס באותו מחזור
    var cardCharges = cardSchedule(data, today, end, entries, bal);
    cardCharges.forEach(function (c) { ev(c.date).card += c.amount; });

    // הוצאות משתנות: החודש הנוכחי משלים רק מה שלא הוצא בכל קטגוריה; אחר כך קצב חודשי מלא
    var mk = U.monthKey(today), spentCat = {}, spentAll = 0;
    entries.forEach(function (e) {
      if (e.status === 'done' && e.kind === 'expense' && !e.fixed && !e.excludeStats && U.monthKey(e.date) === mk && e.date <= today) {
        spentCat[e.categoryId || ''] = (spentCat[e.categoryId || ''] || 0) + e.amount; spentAll += e.amount;
      }
    });
    var cats = Object.keys(vf.byCategory || {});
    function restOfMonth(monthly) {
      if (!cats.length) return Math.max(0, monthly - spentAll);
      var scale = vf.expected ? monthly / vf.expected : 1, r = 0;
      cats.forEach(function (c) { r += Math.max(0, vf.byCategory[c] * scale - (spentCat[c] || 0)); });
      return r;
    }
    var dimNow = U.daysInMonth(+today.slice(0, 4), +today.slice(5, 7)), daysLeftNow = dimNow - +today.slice(8, 10) + 1;
    var rest = { cautious: restOfMonth(vf.high), expected: restOfMonth(vf.expected), optimistic: restOfMonth(vf.low) };
    var monthly = { cautious: vf.high, expected: vf.expected, optimistic: vf.low };
    function varOn(which, d) {
      if (U.monthKey(d) === mk) return rest[which] / daysLeftNow;
      return monthly[which] / U.daysInMonth(+d.slice(0, 4), +d.slice(5, 7));
    }

    var series = [], run = { cautious: start, expected: start, optimistic: start, known: start };
    var tot = { income: 0, fixed: 0, card: 0, variable: { cautious: 0, expected: 0, optimistic: 0 } };
    var low = { cautious: null, expected: null, optimistic: null }, zero = null, below = null, d = today;
    for (var i = 0; i <= days; i++) {
      var x = events[d] || { income: 0, fixed: 0, card: 0 };
      var known = x.income - x.fixed - x.card;
      tot.income += x.income; tot.fixed += x.fixed; tot.card += x.card;
      run.known += known;
      ['cautious', 'expected', 'optimistic'].forEach(function (w) {
        var v = varOn(w, d); tot.variable[w] += v;
        run[w] += known - v;
        if (!low[w] || run[w] < low[w].value) low[w] = { date: d, value: Math.round(run[w]) };
      });
      series.push({ date: d, known: Math.round(run.known), cautious: Math.round(run.cautious), expected: Math.round(run.expected), optimistic: Math.round(run.optimistic), events: x.items || [] });
      if (start < 0 && zero === null && run.expected >= 0) zero = d;
      if (start >= 0 && below === null && run.expected < 0) below = d;
      d = U.addDays(d, 1);
    }
    var plan = debtPlan(data, today, entries);
    var allocation = Math.round((plan.debt > 0 ? Math.max(0, plan.targetMonthly) : U.toAg(s.savingsTarget)) * days / 30.44);
    function line(label, v, note) { return { label: label, value: Math.round(v), note: note || '' }; }
    var exp = Math.round(start + tot.income - tot.fixed - tot.card - tot.variable.expected);
    return {
      days: days, end: end, start: start, series: series, cardCharges: cardCharges,
      lines: [
        line('יתרה נוכחית בעו״ש', start),
        line('+ הכנסות צפויות', tot.income, 'משכורות ותנועות צפויות/ממתינות'),
        line('− הוצאות קבועות וצפויות', -tot.fixed, 'מופעי קבועות ותנועות ממתינות'),
        line('− חיובי כרטיסי אשראי', -tot.card, cardCharges.map(function (c) { return c.name + ' ' + U.fmtDate(c.date); }).join(', ')),
        line('− הוצאות משתנות (הערכה)', -tot.variable.expected, vf.basis),
        line('= יתרה צפויה', exp),
        line('− הפרשה ליציאה מהחובה', -allocation, 'יחסי ל־' + days + ' ימים'),
        line('= יתרה צפויה פנויה', exp - allocation)
      ],
      range: {
        cautious: Math.round(start + tot.income - tot.fixed - tot.card - tot.variable.cautious),
        expected: exp,
        optimistic: Math.round(start + tot.income - tot.fixed - tot.card - tot.variable.optimistic)
      },
      lowest: low, reachZero: zero, dropBelowZero: below, variable: vf,
      basis: 'הקו "ידוע" כולל רק תנועות צפויות, קבועות וחיובי אשראי. "צפוי/זהיר/אופטימי" מוסיפים הערכת הוצאות משתנות לפי ' + vf.basis
    };
  }

  // ------------------------------------------------------------------
  // קצב הוצאה מול תקציב (סעיף 4)
  // ------------------------------------------------------------------
  function budgetPace(data, today, entries) {
    entries = entries || expand(data, today);
    var s = settingsOf(data), per = periodOf(today, s.budgetMonthStartDay);
    var total = U.diffDays(per.start, per.end) + 1, elapsed = U.diffDays(per.start, today) + 1, frac = elapsed / total;
    var spent = {};
    entries.forEach(function (e) {
      if (e.status === 'done' && e.kind === 'expense' && e.date >= per.start && e.date <= today) spent[e.categoryId] = (spent[e.categoryId] || 0) + e.amount;
    });
    return {
      period: per, elapsedFrac: frac,
      items: live(data.budgets).filter(function (b) { return U.toAg(b.monthlyAmount) > 0; }).map(function (b) {
        var budget = U.toAg(b.monthlyAmount), sp = spent[b.categoryId] || 0, used = sp / budget;
        var projected = elapsed >= 3 ? Math.round(sp / frac) : null;
        return {
          categoryId: b.categoryId, budget: budget, spent: sp, used: used, elapsedFrac: frac,
          ahead: used - frac, projected: projected, remaining: budget - sp,
          state: used >= 1 ? 'over' : used - frac > 0.15 ? 'fast' : used >= (+s.budgetWarnPct || 80) / 100 ? 'warn' : 'ok'
        };
      })
    };
  }

  // ------------------------------------------------------------------
  // תיבת חריגים (סעיף 4)
  // ------------------------------------------------------------------
  function exceptions(data, today) {
    var out = [], cats = byId(live(data.categories)), accs = byId(live(data.accounts));
    var txs = live(data.transactions).filter(function (t) { return t.status !== 'skipped'; });
    txs.forEach(function (t) {
      if (t.type !== 'transfer' && !(t.type === 'refund' && t.linkedId) && (!t.categoryId || !cats[t.categoryId]))
        out.push({ kind: 'noCategory', tx: t, text: 'תנועה בלי קטגוריה' });
      if (!accs[t.accountId]) out.push({ kind: 'noAccount', tx: t, text: 'תנועה בלי חשבון קיים' });
    });
    // כפילויות חשודות: אותו סכום, סוג וחשבון, בהפרש של עד יומיים, ב-60 הימים האחרונים
    var recent = txs.filter(function (t) { return t.date >= U.addDays(today, -60) && !t.recurringId; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var seen = {};
    for (var i = 0; i < recent.length; i++) for (var j = i + 1; j < recent.length; j++) {
      var a = recent[i], b = recent[j];
      if (U.diffDays(a.date, b.date) > 2) break;
      if (a.type === b.type && U.toAg(a.amount) === U.toAg(b.amount) && a.accountId === b.accountId && !(a.notDuplicate || b.notDuplicate)) {
        var k = [a.id, b.id].sort().join('|');
        if (!seen[k]) { seen[k] = 1; out.push({ kind: 'duplicate', tx: b, other: a, text: 'כפילות חשודה: ' + U.fmtAg(U.toAg(a.amount)) + ' ב־' + U.fmtDate(a.date) + ' וב־' + U.fmtDate(b.date) }); }
      }
    }
    // פער מול יתרת הבנק שלא טופל
    var byAcc = U.groupBy(live(data.reconciliations), function (r) { return r.accountId; });
    Object.keys(byAcc).forEach(function (id) {
      var last = byAcc[id].sort(function (x, y) { return x.date < y.date ? 1 : -1; })[0];
      if (last && (!last.resolution || last.resolution === 'open') && Math.abs(U.toAg(last.gap)) >= 100)
        out.push({ kind: 'gap', recon: last, text: 'פער מול הבנק ב"' + ((accs[id] || {}).name || '') + '": ' + U.fmtAg(U.toAg(last.gap)) });
    });
    // מופעי קבועות שעבר מועדם ולא אושרו
    expand(data, today, today).forEach(function (e) {
      if (e.src === 'recurring' && e.overdue) out.push({ kind: 'overdue', entry: e, text: 'קבועה שלא אושרה: ' + e.desc + ' (' + U.fmtDate(e.date) + ')' });
    });
    return out;
  }

  // ------------------------------------------------------------------
  // סימולטור "מה אם" — קנייה עתידית בלי לרשום תנועה (סעיף 4)
  // ------------------------------------------------------------------
  /** purchase: {amount (₪), date, installments, accountId, categoryId, essential, monthlyInterestPct?} */
  function whatIf(data, today, purchase, days) {
    days = days || 90;
    var before = projection(data, today, days);
    var planBefore = debtPlan(data, today), safeBefore = safeToSpend(data, today);
    var clone = {}; for (var k in data) clone[k] = data[k];
    var acc = purchase.accountId || (live(data.accounts).filter(function (a) { return a.type === 'checking'; })[0] || {}).id;
    var n = Math.max(1, Math.floor(+purchase.installments || 1));
    var total = U.toAg(purchase.amount) + Math.round(U.toAg(purchase.amount) * (+purchase.totalInterestPct || 0) / 100);
    var t = { id: '__whatif__', date: purchase.date || today, type: 'expense', amount: U.fromAg(total), installments: n,
      accountId: acc, categoryId: purchase.categoryId, essential: !!purchase.essential, status: 'expected', description: 'סימולציה' };
    clone.transactions = (data.transactions || []).concat([t]);
    var after = projection(clone, today, days);
    var planAfter = debtPlan(clone, today), safeAfter = safeToSpend(clone, today);
    function zd(p) { return p.reachZero; }
    return {
      before: before, after: after, totalCost: total, monthly: Math.ceil(total / n),
      lowestDelta: after.lowest.expected.value - before.lowest.expected.value,
      lowestBefore: before.lowest.expected, lowestAfter: after.lowest.expected,
      zeroBefore: zd(before), zeroAfter: zd(after),
      zeroDelayDays: zd(before) && zd(after) ? U.diffDays(zd(before), zd(after)) : null,
      paceZeroBefore: planBefore.debt > 0 ? planBefore.paceZeroDate : null, paceZeroAfter: planAfter.debt > 0 ? planAfter.paceZeroDate : null,
      safeTodayBefore: safeBefore.today, safeTodayAfter: safeAfter.today,
      endBefore: before.range.expected, endAfter: after.range.expected
    };
  }

  function periodSummary(entries, from, to, today) {
    var inc = 0, exp = 0, incExp = 0, expExp = 0;
    entries.forEach(function (e) {
      if (e.date < from || e.date > to) return;
      if (e.status === 'done' && e.date <= today) { if (e.kind === 'income') inc += e.amount; else if (e.kind === 'expense') exp += e.amount; }
      else if (e.status === 'expected') { if (e.kind === 'income') incExp += e.amount; else if (e.kind === 'expense') expExp += e.amount; }
    });
    return { from: from, to: to, income: inc, expense: exp, net: inc - exp, expectedIncome: incExp, expectedExpense: expExp };
  }

  function CALC_HAS_CHECKING(data) { return live(data.accounts).some(function (a) { return a.type === 'checking' && !a.archived && a.includeInTotal !== false; }); }

  // ------------------------------------------------------------------
  // לוח מחוונים — הכול יחד
  // ------------------------------------------------------------------
  function dashboard(data, today) {
    var entries = expand(data, today, U.addDays(today, 400));
    var bal = balances(data, today, entries);
    var st = settingsOf(data), per = periodOf(today, st.budgetMonthStartDay);
    var mk = U.monthKey(today);
    var ms = monthSummary(entries, mk);
    var rest = expectedRest(entries, today, U.monthEnd(today));
    var vf = variableForecast(data, entries, today);
    var restVar = Math.max(0, vf.expected - ms.variable);
    var fc = forecast(data, today, 90, entries);
    var endOfMonth = fc.series.filter(function (p) { return p.date === U.monthEnd(today); })[0];
    var startMonthBal = balances(data, U.addDays(U.monthStart(today), -1), entries);
    return {
      entries: entries, balances: bal, month: ms, rest: rest, variable: vf, restVariable: Math.round(restVar),
      projectedMonthNet: Math.round(ms.net + rest.income - rest.expense - restVar),
      debtChangeThisMonth: Math.round(bal.debt - startMonthBal.debt),
      endOfMonth: endOfMonth, in30: fc.series[30], in90: fc.series[90], forecast: fc,
      plan: debtPlan(data, today, entries), safe: safeToSpend(data, today, entries),
      upcoming: upcoming(entries, today, 30), fixedTotals: fixedMonthlyTotals(data),
      alerts: alerts(data, today, entries),
      period: per, periodSummary: periodSummary(entries, per.start, per.end, today),
      projection30: projection(data, today, 30, entries), projection90: projection(data, today, 90, entries),
      pace: budgetPace(data, today, entries), exceptions: exceptions(data, today)
    };
  }

  return {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS, settingsOf: settingsOf, live: live, byId: byId, periodOf: periodOf,
    projection: projection, budgetPace: budgetPace, exceptions: exceptions, whatIf: whatIf, cashSetOf: cashSetOf,
    occurrences: occurrences, monthlyEquivalent: monthlyEquivalent, expand: expand, effects: effects,
    readiness: readiness, periodPreview: periodPreview, assumptions: assumptions, balances: balances, balancesAt: balancesAt, creditCardInfo: creditCardInfo, monthSummary: monthSummary, expectedRest: expectedRest,
    categoryStats: categoryStats, variableForecast: variableForecast, forecast: forecast,
    monthsToZero: monthsToZero, requiredMonthly: requiredMonthly, currentPace: currentPace, debtPlan: debtPlan,
    fundsPlan: fundsPlan, safeToSpend: safeToSpend, expenseImpact: expenseImpact, budgetStatus: budgetStatus,
    tagTotals: tagTotals, upcoming: upcoming, fixedMonthlyTotals: fixedMonthlyTotals, priceChanges: priceChanges,
    cashflowCalendar: cashflowCalendar, cardSchedule: cardSchedule, risingCategories: risingCategories, sharedBalances: sharedBalances,
    findSimilarRecent: findSimilarRecent, matchImport: matchImport, alerts: alerts, dashboard: dashboard
  };
}).call(typeof window !== 'undefined' ? window : this);

if (typeof module !== 'undefined' && module.exports) module.exports = CALC;
