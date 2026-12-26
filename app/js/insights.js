/*
 * insights.js — שלב 2: דוחות לפי סיווגים, בסיס סטטיסטי לקטגוריות, מחשבון תשלומים חכם,
 * זיהוי הוצאות קבועות מהיסטוריה, כללי סיווג, "דליפות" ומנויים. פונקציות טהורות, סכומים באגורות.
 */
var INSIGHTS = (function () {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var U = isNode ? require('./util.js') : globalThis.U;
  var CALC = isNode ? require('./calc.js') : globalThis.CALC;

  // ==================================================================
  // בית עסק מנורמל + כללי סיווג
  // ==================================================================
  // מילים שלא מזהות בית עסק (Hebrew אינו "word char" ב-RegExp, לכן מסננים לפי מילים)
  var NOISE = { 'בעמ': 1, 'בע': 1, 'מ': 1, 'ltd': 1, 'inc': 1, 'קופה': 1, 'סניף': 1, 'תשלום': 1, 'תשלומים': 1, 'הוראת': 1, 'קבע': 1, 'הוק': 1, 'חיוב': 1, 'זיכוי': 1, 'העברה': 1, 'מתוך': 1 };
  /** "שופרסל דיל   סניף 123 ב.ב" → "שופרסל דיל" */
  function normalizeMerchant(desc) {
    var s = String(desc || '').toLowerCase()
      .replace(/[•*#]+\d*/g, ' ').replace(/\d+/g, ' ')
      .replace(/["'`׳״]/g, '').replace(/[.,\-_/\\()[\]:;|+]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.split(' ').filter(function (w) { return w.length > 1 && !NOISE[w]; }).slice(0, 3).join(' ');
  }

  /** מספרי חשבון/כרטיס בתיאור → רק 4 ספרות אחרונות */
  function maskNumbers(text) {
    return String(text || '').replace(/\d[\d\- ]{6,}\d/g, function (m) {
      var digits = m.replace(/\D/g, '');
      return digits.length >= 8 ? '\u200e••••' + digits.slice(-4) : m; // LRM: כדי שיוצג נכון בתוך טקסט עברי
    });
  }

  /** הכלל המתאים ביותר (הארוך ביותר שמוכל בתיאור) */
  function matchRule(desc, rules) {
    var n = normalizeMerchant(desc), best = null;
    if (!n) return null;
    (rules || []).forEach(function (r) {
      if (r.deleted || !r.pattern) return;
      var p = normalizeMerchant(r.pattern) || String(r.pattern).toLowerCase();
      if (p && n.indexOf(p) >= 0 && (!best || p.length > normalizeMerchant(best.pattern).length)) best = r;
    });
    return best;
  }

  /** הצעת קטגוריה: כלל → תנועה קודמת מאותו בית עסק → כלום */
  function suggestCategory(desc, data) {
    var r = matchRule(desc, CALC.live(data.rules));
    if (r) return { categoryId: r.categoryId, subcategory: r.subcategory || null, essential: r.essential, source: 'rule', rule: r };
    var n = normalizeMerchant(desc);
    if (!n) return null;
    var prev = CALC.live(data.transactions).filter(function (t) { return t.categoryId && normalizeMerchant(t.description) === n; })
      .sort(function (a, b) { return a.date < b.date ? 1 : -1; })[0];
    return prev ? { categoryId: prev.categoryId, subcategory: prev.subcategory || null, essential: prev.essential, source: 'history' } : null;
  }

  /** כלל חדש/מעודכן אחרי תיקון של המשתמש. מחזיר רשומה לשמירה, או null */
  function learnRule(desc, categoryId, subcategory, rules, today) {
    var pattern = normalizeMerchant(desc);
    if (!pattern || pattern.length < 2 || !categoryId) return null;
    var ex = CALC.live(rules).filter(function (r) { return normalizeMerchant(r.pattern) === pattern; })[0];
    if (ex && ex.categoryId === categoryId && (ex.subcategory || null) === (subcategory || null)) return null;
    return { id: ex ? ex.id : undefined, pattern: pattern, categoryId: categoryId, subcategory: subcategory || null, source: 'learned', hits: (ex ? +ex.hits || 0 : 0) + 1, lastUsed: today };
  }

  // ==================================================================
  // דוחות לפי סיווגים (סעיף 2)
  // ==================================================================
  var GROUPS = {
    category: 'קטגוריה', subcategory: 'תת־קטגוריה', payer: 'מי שילם', account: 'חשבון / כרטיס',
    fixed: 'קבוע / חד־פעמי', essential: 'חיוני / גמיש', tag: 'תגית', month: 'חודש'
  };
  /**
   * opts: {from, to, kind:'expense'|'income', groupBy, categoryId?, accountId?, payer?, tag?, includeExcluded=true}
   * מבוסס על אותן תנועות אפקטיביות כמו כל האפליקציה: תשלומים נפרסים לפי חודש החיוב, החזר מקושר מקטין הוצאה,
   * העברות לא נספרות. סכום השורות = סך הדוח (למעט קיבוץ לפי תגית, שבו תנועה עם כמה תגיות מופיעה בכל אחת).
   */
  function report(data, today, opts) {
    var entries = CALC.expand(data, today, opts.to > today ? opts.to : today);
    var txMap = CALC.byId(CALC.live(data.transactions)), cats = CALC.byId(CALC.live(data.categories)), accs = CALC.byId(CALC.live(data.accounts));
    var kind = opts.kind || 'expense', gb = opts.groupBy || 'category';
    var rows = {}, total = 0, list = [];
    entries.forEach(function (e) {
      if (e.status !== 'done' || e.kind !== kind || e.date < opts.from || e.date > opts.to) return;
      if (opts.includeExcluded === false && e.excludeStats) return;
      var t0 = txMap[e.txId] || {};
      // החזר מקושר "שייך" להוצאה המקורית: אותה תת־קטגוריה ואותו משלם
      var t = t0.type === 'refund' && t0.linkedId && txMap[t0.linkedId] ? txMap[t0.linkedId] : t0;
      if (opts.categoryId && e.categoryId !== opts.categoryId) return;
      if (opts.accountId && e.accountId !== opts.accountId) return;
      var payer = t.paidBy || t.createdBy || 'לא צוין';
      if (opts.payer && payer !== opts.payer) return;
      if (opts.tag && (e.tags || []).indexOf(opts.tag) < 0) return;
      var keys;
      switch (gb) {
        case 'subcategory': keys = [(e.categoryId || '') + '|' + (t.subcategory || '')]; break;
        case 'payer': keys = [payer]; break;
        case 'account': keys = [e.accountId || '']; break;
        case 'fixed': keys = [e.fixed ? 'fixed' : 'oneoff']; break;
        case 'essential': keys = [e.essential || e.fixed ? 'essential' : 'flexible']; break;
        case 'tag': keys = (e.tags && e.tags.length) ? e.tags : ['']; break;
        case 'month': keys = [U.monthKey(e.date)]; break;
        default: keys = [e.categoryId || ''];
      }
      total += e.amount;
      list.push({ entry: e, tx: t0 });
      keys.forEach(function (k) {
        var r = rows[k] = rows[k] || { key: k, total: 0, count: 0, txIds: {} };
        r.total += e.amount; r.count++; if (e.txId) r.txIds[e.txId] = 1;
      });
    });
    function label(k) {
      switch (gb) {
        case 'subcategory': var p = k.split('|'), c = cats[p[0]]; return (c ? c.name : 'ללא קטגוריה') + (p[1] ? ' › ' + p[1] : '');
        case 'account': return accs[k] ? accs[k].name : '—';
        case 'fixed': return k === 'fixed' ? 'קבוע' : 'חד־פעמי';
        case 'essential': return k === 'essential' ? 'חיוני' : 'גמיש';
        case 'tag': return k || 'ללא תגית';
        case 'month': return U.fmtMonth(k);
        case 'payer': return k;
        default: var cc = cats[k]; return cc ? (cc.icon ? cc.icon + ' ' : '') + cc.name : 'ללא קטגוריה';
      }
    }
    var out = Object.keys(rows).map(function (k) {
      var r = rows[k];
      return { key: k, label: label(k), total: r.total, count: r.count, txIds: Object.keys(r.txIds), pct: total ? r.total / total : 0 };
    }).sort(function (a, b) { return gb === 'month' ? (a.key < b.key ? -1 : 1) : b.total - a.total; });
    var sumRows = out.reduce(function (s, r) { return s + r.total; }, 0);
    return {
      rows: out, total: total, count: list.length, items: list, groupBy: gb, groupLabel: GROUPS[gb], from: opts.from, to: opts.to, kind: kind,
      reconciled: gb === 'tag' ? null : sumRows === total,
      note: gb === 'tag' ? 'תנועה עם כמה תגיות נספרת בכל אחת מהן, ולכן סכום השורות יכול לעלות על הסך.' : ''
    };
  }

  // ==================================================================
  // בסיס סטטיסטי לקטגוריות (חציון, ממוצע, טווח, חריגים)
  // ==================================================================
  function categoryBaseline(data, today, months) {
    months = months || 12;
    var s = CALC.settingsOf(data), entries = CALC.expand(data, today);
    var cur = U.monthKey(today), mks = [];
    for (var i = months; i >= 1; i--) mks.push(U.addMonthKey(cur, -i));
    var first = null;
    entries.forEach(function (e) { if (e.status === 'done' && (!first || e.date < first)) first = e.date; });
    mks = mks.filter(function (mk) { return first && mk >= U.monthKey(first) && (s.excludedMonths || []).indexOf(mk) < 0; });
    var per = {};
    entries.forEach(function (e) {
      if (e.status !== 'done' || e.kind !== 'expense' || e.excludeStats) return;
      var mk = U.monthKey(e.date);
      if (mks.indexOf(mk) < 0) return;
      per[e.categoryId || ''] = per[e.categoryId || ''] || {};
      per[e.categoryId || ''][mk] = (per[e.categoryId || ''][mk] || 0) + e.amount;
    });
    var res = {};
    Object.keys(per).forEach(function (c) {
      var vals = mks.map(function (mk) { return per[c][mk] || 0; });
      var med = U.median(vals), mad = U.median(vals.map(function (v) { return Math.abs(v - med); }));
      var outliers = mks.filter(function (mk, i) { return mad > 0 && Math.abs(vals[i] - med) > 3 * mad && Math.abs(vals[i] - med) >= 10000; })
        .map(function (mk) { return { month: mk, value: per[c][mk] || 0 }; });
      res[c] = {
        months: mks.length, mean: Math.round(U.sum(vals) / (vals.length || 1)), median: Math.round(med),
        min: Math.min.apply(null, vals), max: Math.max.apply(null, vals), outliers: outliers, series: vals
      };
    });
    return { months: mks, byCategory: res };
  }

  // ==================================================================
  // מחשבון תשלומים חכם (סעיף 3)
  // ==================================================================
  var SINGLE_RX = /מזון|סופר|אוכל|מסעד|חשבונות|שבת|תקשורת|מנוי|ריבית|צדקה|דלק/;
  var LIFE_DEFAULTS = [[/מקרר|מכונ|מכשיר|חשמל|מזגן|תנור/, 84], [/רהיט|ספה|מיטה|ארון|ריהוט/, 120], [/תיקון|שיפוץ/, 36], [/מחשב|טלפון|סלולר/, 36]];
  function categoryPolicy(cat, desc) {
    var name = (cat && cat.name || '') + ' ' + (desc || '');
    var policy = cat && cat.installmentPolicy || (SINGLE_RX.test(name) ? 'single' : 'allowed');
    var life = cat && +cat.usefulLifeMonths || null;
    if (!life) LIFE_DEFAULTS.forEach(function (d) { if (!life && d[0].test(name)) life = d[1]; });
    return { policy: policy, life: life || 24 };
  }
  /** סך תשלום חודשי בהלוואה/קרדיט (שפיצר) */
  function creditPayment(principal, n, annualPct) {
    var r = (+annualPct || 0) / 100 / 12;
    if (!r) return principal / n;
    return principal * r / (1 - Math.pow(1 + r, -n));
  }

  /**
   * input: {amount (₪), categoryId, description, mode:'merchant'|'credit', annualRatePct, feePerPayment (₪), date}
   * מחזיר: אפשרויות 1/3/6/12(+24/36 בקרדיט), גבולות "סכום בטוח לחודש", המלצה וחלופת חיסכון.
   */
  function installmentAdvisor(data, today, input) {
    var s = CALC.settingsOf(data), amount = U.toAg(input.amount);
    var cat = CALC.live(data.categories).filter(function (c) { return c.id === input.categoryId; })[0] || null;
    var pol = categoryPolicy(cat, input.description);
    var mode = input.mode === 'credit' ? 'credit' : 'merchant';
    var fee = U.toAg(input.feePerPayment);

    // --- הסכום הבטוח לחודש: הנמוך מבין שלושה ---
    var entries = CALC.expand(data, today, U.addDays(today, 400));
    var limits = [];
    // א. יתרת תקציב הקטגוריה
    var bud = CALC.budgetStatus(data, today, entries).filter(function (b) { return b.categoryId === input.categoryId; })[0];
    if (bud) limits.push({ key: 'budget', label: 'יתרת תקציב הקטגוריה החודש', value: Math.max(0, bud.remaining) });
    // ב. העודף החודשי אחרי ההפרשה ליציאה מהחובה
    var fixed = CALC.fixedMonthlyTotals(data), vf = CALC.variableForecast(data, entries, today), plan = CALC.debtPlan(data, today, entries);
    var allocation = plan.debt > 0 ? Math.max(0, plan.targetMonthly) : U.toAg(s.savingsTarget);
    var surplus = fixed.income - fixed.expense - vf.expected - allocation;
    limits.push({ key: 'surplus', label: 'עודף חודשי צפוי אחרי ההפרשה ליציאה מהחובה', value: Math.max(0, Math.round(surplus)),
      detail: 'הכנסות קבועות ' + U.fmtAg(fixed.income) + ' − קבועות ' + U.fmtAg(fixed.expense) + ' − משתנות (חציון) ' + U.fmtAg(vf.expected) + ' − הפרשה ' + U.fmtAg(allocation) });
    // ג. המרווח בחודש הצפוף בתחזית (12 חודשים)
    var proj = CALC.projection(data, today, 365, entries), floor = CALC.balances(data, today, entries).floor;
    var monthMin = {};
    proj.series.forEach(function (p) { var mk = U.monthKey(p.date); if (monthMin[mk] == null || p.expected < monthMin[mk]) monthMin[mk] = p.expected; });
    var tight = null;
    Object.keys(monthMin).forEach(function (mk) { var m = monthMin[mk] - floor; if (!tight || m < tight.margin) tight = { month: mk, margin: m }; });
    if (tight) limits.push({ key: 'tight', label: 'המרווח בחודש הצפוף בתחזית (' + U.fmtMonth(tight.month) + ')', value: Math.max(0, Math.round(tight.margin)) });
    var safe = Math.min.apply(null, limits.map(function (l) { return l.value; }));
    var binding = limits.filter(function (l) { return l.value === safe; })[0];

    // --- אפשרויות ---
    var ns = [1, 3, 6, 12].concat(mode === 'credit' ? [24, 36] : []);
    var base = CALC.projection(data, today, 400, entries), basePlan = plan;
    var options = ns.map(function (n) {
      var monthly, total;
      if (n === 1) { monthly = amount + fee; total = monthly; }
      else if (mode === 'credit') { monthly = Math.ceil(creditPayment(amount, n, input.annualRatePct) + fee); total = monthly * n; }
      else { monthly = Math.ceil(amount / n) + fee; total = amount + fee * n; }
      var allowedByLife = n === 1 || n <= pol.life;
      var allowed = n === 1 || (pol.policy === 'allowed' && allowedByLife);
      var w = CALC.whatIf(data, today, { amount: U.fromAg(amount), installments: n, categoryId: input.categoryId, date: input.date || today,
        totalInterestPct: amount ? (total - amount - fee * n) / amount * 100 : 0 }, Math.max(120, n * 31 + 31));
      return {
        n: n, monthly: monthly, total: total, extraCost: total - amount, allowed: allowed,
        whyNot: allowed ? '' : pol.policy === 'single' ? 'לקטגוריה הזו מומלץ תשלום אחד' : 'מעבר לאורך החיים הסביר (' + pol.life + ' חודשים)',
        fits: monthly <= safe, lowest: w.lowestAfter, lowestDelta: w.lowestDelta, zeroAfter: w.paceZeroAfter, zeroBefore: w.paceZeroBefore,
        zeroDelayDays: w.paceZeroBefore && w.paceZeroAfter ? U.diffDays(w.paceZeroBefore, w.paceZeroAfter) : null
      };
    });
    var rec = options.filter(function (o) { return o.allowed && o.fits; })[0] || null;

    // --- חלופת חיסכון מראש ---
    var capacity = Math.max(0, Math.min(safe, Math.round(surplus)));
    var saving = capacity > 0 ? { months: Math.ceil(amount / capacity), perMonth: Math.ceil(amount / Math.ceil(amount / capacity)) } : null;

    var text;
    if (rec) text = rec.n === 1 ? 'תשלום אחד: הסכום נכנס בבטחה במרווח החודשי.'
      : rec.n + ' תשלומים של ' + U.fmtAg(rec.monthly) + ' — המספר הקטן ביותר שהתשלום החודשי בו נמוך מהסכום הבטוח (' + U.fmtAg(safe) + ').' +
        (mode === 'credit' ? ' עלות הקרדיט: ' + U.fmtAg(rec.extraCost) + '.' : ' תשלומי בית עסק — בלי ריבית.');
    else if (pol.policy === 'single') text = 'לקטגוריה הזו מומלץ תשלום אחד, והסכום גבוה מהמרווח הבטוח החודש. עדיף לחסוך מראש' + (saving ? ': ' + U.fmtAg(saving.perMonth) + ' בחודש במשך ' + saving.months + ' חודשים.' : '.');
    else text = 'אף אפשרות לא נכנסת במרווח הבטוח (' + U.fmtAg(safe) + ' בחודש). עדיף לדחות ולחסוך מראש' + (saving ? ': ' + U.fmtAg(saving.perMonth) + ' בחודש, ' + saving.months + ' חודשים עד קנייה במזומן.' : ' — כרגע אין עודף חודשי פנוי.');

    return { amount: amount, mode: mode, policy: pol.policy, life: pol.life, category: cat, limits: limits, safe: safe, binding: binding,
      options: options, recommendation: rec, saving: saving, text: text,
      modeNote: mode === 'credit' ? 'קרדיט = הלוואה מחברת האשראי עם ריבית. העלות הכוללת גבוהה מהמחיר.' : 'תשלומי בית עסק = בלי ריבית (לפעמים עם עמלה קטנה לתשלום).' };
  }

  // ==================================================================
  // זיהוי הוצאות קבועות מההיסטוריה — הצעות לאישור בלבד
  // ==================================================================
  function detectRecurring(data, today) {
    var since = U.addMonths(today, -13);
    var txs = CALC.live(data.transactions).filter(function (t) {
      return t.status === 'done' && !t.recurringId && (t.type === 'expense' || t.type === 'income') && t.date >= since && t.date <= today;
    });
    var groups = U.groupBy(txs, function (t) { return t.type + '|' + normalizeMerchant(t.description); });
    var existing = CALC.live(data.recurring);
    var out = [];
    function evalGroup(merchant, list, split, note) {
      list = list.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      var byMonth = {};
      list.forEach(function (t) { var mk = U.monthKey(t.date); (byMonth[mk] = byMonth[mk] || []).push(t); });
      var mks = Object.keys(byMonth).sort();
      if (mks.length < 3) return;
      if (list.length > mks.length * 1.5) {
        if (split) return;
        // חיוב גדול אחד בחודש שמעורבב עם חיובים קטנים באותו שם (למשל חיוב כרטיס חודשי בין חיובים מיידיים קטנים)
        var maxes = mks.map(function (mk) { var arr = byMonth[mk].slice().sort(function (x, y) { return U.toAg(y.amount) - U.toAg(x.amount); }); return { top: arr[0], second: arr[1] }; });
        // חודש חלקי בקצה התדפיס (רק חיובים קטנים) לא מבטל את הזיהוי: משאירים חודשים שהחיוב הגדול בהם לפחות חצי מהחציון
        var medTop = U.median(maxes.map(function (m) { return U.toAg(m.top.amount); }));
        var kept = maxes.filter(function (m) { return U.toAg(m.top.amount) >= medTop * 0.5; });
        if (kept.length >= 3 && kept.every(function (m) { return !m.second || U.toAg(m.top.amount) >= 3 * U.toAg(m.second.amount); })) {
          evalGroup(merchant, kept.map(function (m) { return m.top; }), true, 'החיוב הגדול בכל חודש, מתוך כמה חיובים באותו שם');
          return;
        }
        // כמה חיובים קבועים באותו שם בכל חודש (למשל שני מסלולי משכנתא): מפצלים לפי גובה הסכום
        var n = byMonth[mks[0]].length;
        if (n < 2 || n > 4 || !mks.every(function (mk) { return byMonth[mk].length === n; })) return;
        for (var j = 0; j < n; j++) {
          evalGroup(merchant, mks.map(function (mk) { return byMonth[mk].slice().sort(function (x, y) { return U.toAg(x.amount) - U.toAg(y.amount); })[j]; }), true, 'אחד מ־' + n + ' חיובים קבועים באותו שם בכל חודש');
        }
        return;
      }
      var amounts = mks.map(function (mk) { return U.sum(byMonth[mk], function (t) { return U.toAg(t.amount); }); });
      var mean = U.sum(amounts) / amounts.length;
      var sd = Math.sqrt(U.sum(amounts, function (a) { return (a - mean) * (a - mean); }) / amounts.length);
      var cv = mean ? sd / mean : 1;
      var recentAmt = null;
      if (cv > (split ? 0.12 : 0.3)) {
        // סכום שהשתנה: אם 3 החודשים האחרונים כמעט זהים — מציעים לפי הסכום החדש
        if (amounts.length >= 4) {
          var last3 = amounts.slice(-3), m3 = U.sum(last3) / 3, sd3 = Math.sqrt(U.sum(last3, function (a) { return (a - m3) * (a - m3); }) / 3);
          if (m3 && sd3 / m3 < 0.05) { recentAmt = Math.round(U.median(last3)); note = (note ? note + '; ' : '') + 'הסכום השתנה — מוצע הסכום של 3 החודשים האחרונים'; cv = sd3 / m3; }
        }
        if (recentAmt == null) return; // בפיצול רק סכומים כמעט קבועים (משכנתא, ביטוח), לא קניות
      }
      // מרווחים בין חודשים
      var gaps = [];
      for (var i = 1; i < mks.length; i++) gaps.push((+mks[i].slice(0, 4) - +mks[i - 1].slice(0, 4)) * 12 + (+mks[i].slice(5) - +mks[i - 1].slice(5)));
      var g = U.median(gaps);
      var frequency = g <= 1.2 ? 'monthly' : g <= 2.4 ? 'bimonthly' : null;
      if (!frequency) return;
      var regular = gaps.filter(function (x) { return Math.abs(x - g) < 0.6; }).length / gaps.length;
      var lastMk = mks[mks.length - 1];
      var monthsSinceLast = (+today.slice(0, 4) - +lastMk.slice(0, 4)) * 12 + (+today.slice(5, 7) - +lastMk.slice(5));
      if (monthsSinceLast > g + 1.5) return; // הפסיק
      var day = Math.round(U.median(list.map(function (t) { return +t.date.slice(8, 10); })));
      var amount = recentAmt != null ? recentAmt : Math.round(U.median(amounts));
      if (recentAmt == null && amounts.length >= 4) { // הסכום השתנה אבל עדיין בטווח — מציעים את החדש ומסבירים
        var l3 = amounts.slice(-3), md3 = Math.round(U.median(l3)), mn3 = U.sum(l3) / 3, sdv3 = Math.sqrt(U.sum(l3, function (a) { return (a - mn3) * (a - mn3); }) / 3);
        if (mn3 && sdv3 / mn3 < 0.05 && Math.abs(amounts[0] - md3) > md3 * 0.05) { amount = md3; note = (note ? note + '; ' : '') + 'הסכום השתנה — מוצע הסכום של 3 החודשים האחרונים'; }
      }
      var conf = mks.length >= 5 && cv < 0.05 && regular > 0.9 ? 'גבוהה' : cv < 0.15 && regular >= 0.75 ? 'בינונית' : 'נמוכה';
      var covered = existing.some(function (r) {
        var byAmount = Math.abs(U.toAg(r.amount) - amount) <= amount * 0.05 && Math.abs((+r.dayOfMonth || 0) - day) <= 3 && r.type === list[0].type;
        if (split) return byAmount; // בפיצול: אותו שם משותף לכמה חיובים, מזהים לפי סכום
        var rn = normalizeMerchant(r.name);
        return (rn && (rn.indexOf(merchant) >= 0 || merchant.indexOf(rn) >= 0)) || byAmount;
      });
      if (covered) return;
      var catCount = {}, accCount = {}, descCount = {};
      list.forEach(function (t) { catCount[t.categoryId] = (catCount[t.categoryId] || 0) + 1; accCount[t.accountId] = (accCount[t.accountId] || 0) + 1; descCount[t.description] = (descCount[t.description] || 0) + 1; });
      function top(o) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; })[0]; }
      out.push({
        merchant: merchant, label: top(descCount) + (split ? ' (' + U.fmtAg(amount) + ')' : ''), type: list[0].type, amount: amount, estimated: cv >= 0.02, frequency: frequency, dayOfMonth: day,
        months: mks.length, cv: cv, confidence: conf, categoryId: top(catCount), accountId: top(accCount), lastDate: list[list.length - 1].date,
        basis: mks.length + ' חודשים, סכום אופייני ' + U.fmtAg(amount) + ' (סטייה ' + Math.round(cv * 100) + '%), בסביבות ה־' + day + ' לחודש' + (note ? '. ' + note : ''), note: note || ''
      });
    }
    Object.keys(groups).forEach(function (k) {
      var merchant = k.split('|')[1];
      if (!merchant || merchant.length < 2) return;
      evalGroup(merchant, groups[k], false);
    });
    var rank = { 'גבוהה': 0, 'בינונית': 1, 'נמוכה': 2 };
    return out.sort(function (a, b) { return rank[a.confidence] - rank[b.confidence] || b.amount - a.amount; });
  }

  // ==================================================================
  // דליפות, מנויים, השוואות
  // ==================================================================
  /** שלוש הקטגוריות הגמישות הגדולות (ממוצע 3 חודשים) + רכישות קטנות תכופות */
  function leaks(data, today) {
    var entries = CALC.expand(data, today), from = U.monthStart(U.addMonths(today, -3)), to = U.addDays(U.monthStart(today), -1);
    var byCat = {}, small = { count: 0, total: 0 };
    entries.forEach(function (e) {
      if (e.status !== 'done' || e.kind !== 'expense' || !e.flexible || e.excludeStats || e.date < from || e.date > to) return;
      byCat[e.categoryId || ''] = (byCat[e.categoryId || ''] || 0) + e.amount;
      if (e.amount < 5000) { small.count++; small.total += e.amount; }
    });
    var top = Object.keys(byCat).map(function (c) { return { categoryId: c, monthly: Math.round(byCat[c] / 3) }; })
      .sort(function (a, b) { return b.monthly - a.monthly; }).slice(0, 3);
    return { top: top, small: { count: Math.round(small.count / 3), monthly: Math.round(small.total / 3) }, from: from, to: to };
  }

  function subscriptions(data, today) {
    var rx = /מנוי|תקשורת|סלולר|אינטרנט|טלוויזיה|ענן|אפליקצ/;
    var cats = CALC.byId(CALC.live(data.categories));
    var recs = CALC.live(data.recurring).filter(function (r) { return r.type === 'expense' && r.active !== false && (rx.test(r.name) || rx.test((cats[r.categoryId] || {}).name || '')); });
    var changes = CALC.priceChanges(data);
    return {
      items: recs.map(function (r) {
        var ch = changes.filter(function (c) { return c.recurring.id === r.id; })[0];
        return { recurring: r, monthly: Math.round(CALC.monthlyEquivalent(r)), yearly: Math.round(CALC.monthlyEquivalent(r) * 12), change: ch || null };
      }).sort(function (a, b) { return b.monthly - a.monthly; }),
      total: recs.reduce(function (s, r) { return s + Math.round(CALC.monthlyEquivalent(r)); }, 0)
    };
  }

  /** החודש מול החודש הקודם ומול אותו חודש בשנה שעברה */
  function monthComparisons(data, today) {
    var entries = CALC.expand(data, today), mk = U.monthKey(today);
    var cur = CALC.monthSummary(entries, mk), prev = CALC.monthSummary(entries, U.addMonthKey(mk, -1)), ly = CALC.monthSummary(entries, U.addMonthKey(mk, -12));
    var day = +today.slice(8, 10), dim = U.daysInMonth(+today.slice(0, 4), +today.slice(5, 7));
    var prevDim = U.daysInMonth(+U.addMonthKey(mk, -1).slice(0, 4), +U.addMonthKey(mk, -1).slice(5));
    return { current: cur, previous: prev, lastYear: ly, avgDailyNow: Math.round(cur.expense / day), avgDailyPrev: Math.round(prev.expense / prevDim), dayOfMonth: day, daysInMonth: dim };
  }

  function monthlySeries(data, today, n) {
    var entries = CALC.expand(data, today), mk = U.monthKey(today), out = [];
    for (var i = n - 1; i >= 0; i--) { var m = U.addMonthKey(mk, -i); out.push(CALC.monthSummary(entries, m)); }
    return out;
  }

  return {
    normalizeMerchant: normalizeMerchant, maskNumbers: maskNumbers, matchRule: matchRule, suggestCategory: suggestCategory, learnRule: learnRule,
    GROUPS: GROUPS, report: report, categoryBaseline: categoryBaseline, categoryPolicy: categoryPolicy, creditPayment: creditPayment,
    installmentAdvisor: installmentAdvisor, detectRecurring: detectRecurring, leaks: leaks, subscriptions: subscriptions,
    monthComparisons: monthComparisons, monthlySeries: monthlySeries
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = INSIGHTS;
