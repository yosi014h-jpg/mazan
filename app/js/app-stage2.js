/*
 * app-stage2.js — מסכי שלב 2: דוחות, מחשבון תשלומים, אשף ייבוא עם למידה, קופות, סטטיסטיקה, כללי סיווג.
 */
var Stage2 = (function () {
  'use strict';
  var h = App.h, $ = App.$, $$ = App.$$, A = App.A, money = App.money, opt = Forms.opt;

  function periodOpts(cur) {
    return opt('month', 'החודש', cur) + opt('prev', 'החודש הקודם', cur) + opt('3m', '3 חודשים מלאים', cur) + opt('6m', '6 חודשים מלאים', cur) +
      opt('year', 'השנה', cur) + opt('12m', '12 חודשים', cur) + opt('custom', 'טווח…', cur);
  }
  function rangeOf(p, from, to) {
    var t = App.today(), per = CALC.periodOf(t, App.settings().budgetMonthStartDay);
    switch (p) {
      case 'prev': var pp = CALC.periodOf(U.addDays(per.start, -1), App.settings().budgetMonthStartDay); return [pp.start, pp.end];
      case '3m': return [U.monthStart(U.addMonths(t, -3)), U.addDays(U.monthStart(t), -1)];
      case '6m': return [U.monthStart(U.addMonths(t, -6)), U.addDays(U.monthStart(t), -1)];
      case 'year': return [t.slice(0, 4) + '-01-01', t];
      case '12m': return [U.monthStart(U.addMonths(t, -11)), t];
      case 'custom': return [from || U.monthStart(t), to || t];
      default: return [per.start, per.end];
    }
  }
  function download(name, content, type) {
    var blob = new Blob([content], { type: type }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function csvCell(v) { v = v == null ? '' : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

  // ==================================================================
  // דוחות לפי סיווגים
  // ==================================================================
  var R = { period: 'month', kind: 'expense', groupBy: 'category', from: '', to: '', accountId: '', payer: '', excl: true };
  function currentReport() {
    var r = rangeOf(R.period, R.from, R.to);
    return INSIGHTS.report(App.data(), App.today(), { from: r[0], to: r[1], kind: R.kind, groupBy: R.groupBy, accountId: R.accountId || null, payer: R.payer || null, includeExcluded: R.excl });
  }
  function reports() {
    var rep = currentReport();
    var max = rep.rows.length ? rep.rows[0].total : 1;
    if (R.groupBy === 'month') max = Math.max.apply(null, rep.rows.map(function (x) { return x.total; }).concat([1]));
    var people = {}; CALC.live(App.data().transactions).forEach(function (t) { if (t.paidBy) people[t.paidBy] = 1; if (t.createdBy) people[t.createdBy] = 1; });
    return '<h1>דוחות</h1><div class="filters no-print"><div class="filter-row">' +
      '<select id="r-period">' + periodOpts(R.period) + '</select>' +
      '<select id="r-kind">' + opt('expense', 'הוצאות', R.kind) + opt('income', 'הכנסות', R.kind) + '</select>' +
      '<select id="r-group">' + Object.keys(INSIGHTS.GROUPS).map(function (k) { return opt(k, 'לפי ' + INSIGHTS.GROUPS[k], R.groupBy); }).join('') + '</select>' +
      '<select id="r-acc">' + opt('', 'כל החשבונות', R.accountId) + App.accounts(true).map(function (a) { return opt(a.id, a.name, R.accountId); }).join('') + '</select>' +
      '<select id="r-payer">' + opt('', 'כל המשלמים', R.payer) + Object.keys(people).map(function (p) { return opt(p, p, R.payer); }).join('') + '</select></div>' +
      (R.period === 'custom' ? '<div class="filter-row"><input type="date" id="r-from" value="' + h(rangeOf('custom', R.from, R.to)[0]) + '"><input type="date" id="r-to" value="' + h(rangeOf('custom', R.from, R.to)[1]) + '"></div>' : '') +
      '<label class="check small"><input type="checkbox" id="r-excl"' + (R.excl ? ' checked' : '') + '> לכלול תנועות שסומנו "מוחרגות מהתחזית"</label></div>' +
      '<section class="card report"><div class="card-head"><h3>' + (R.kind === 'expense' ? 'הוצאות' : 'הכנסות') + ' לפי ' + h(rep.groupLabel) + '</h3><span class="small muted">' + U.fmtDate(rep.from) + '–' + U.fmtDate(rep.to) + '</span></div>' +
      (rep.rows.length ? '<table class="rep"><thead><tr><th>' + h(rep.groupLabel) + '</th><th>סכום</th><th>%</th><th>תנועות</th></tr></thead><tbody>' + rep.rows.map(function (x, i) {
        return '<tr data-act="drill" data-i="' + h(i) + '"><td><div>' + h(x.label) + '</div><div class="repbar"><span style="width:' + Math.max(2, x.total / max * 100) + '%"></span></div></td><td class="num">' + h(U.fmtAg(x.total)) + '</td><td>' + Math.round(x.pct * 100) + '%</td><td>' + x.count + '</td></tr>';
      }).join('') + '</tbody><tfoot><tr><td>סה״כ</td><td class="num">' + h(U.fmtAg(rep.total)) + '</td><td>100%</td><td>' + rep.count + '</td></tr></tfoot></table>' +
        (rep.reconciled === true ? '<p class="small ok">✓ סכום השורות תואם בדיוק לסך התנועות בדוח (' + rep.count + ' תנועות).</p>' : rep.reconciled === false ? '<p class="small bad">✗ אי־התאמה בין השורות לסך — דווח על באג.</p>' : '<p class="hint">' + h(rep.note) + '</p>') +
        '<p class="hint">תשלומים נספרים לפי חודש החיוב, החזר מקושר מקטין את ההוצאה המקורית, והעברות בין חשבונות לא נספרות. לחיצה על שורה מציגה את התנועות שלה.</p>'
        : '<p class="muted">אין תנועות בתקופה.</p>') + '</section>' +
      '<div class="row-wrap no-print"><button class="btn" data-act="repCsv">ייצוא CSV</button><button class="btn" data-act="repPrint">PDF / הדפסה</button></div>';
  }
  reports.mount = function (root) {
    function upd() {
      R.period = $('#r-period', root).value; R.kind = $('#r-kind', root).value; R.groupBy = $('#r-group', root).value;
      R.accountId = $('#r-acc', root).value; R.payer = $('#r-payer', root).value; R.excl = $('#r-excl', root).checked;
      if ($('#r-from', root)) { R.from = $('#r-from', root).value; R.to = $('#r-to', root).value; }
      App.render();
    }
    $$('.filters select, .filters input', root).forEach(function (el) { el.onchange = upd; });
  };
  function drill(i) {
    var rep = currentReport(), row = rep.rows[+i];
    var items = rep.items.filter(function (it) { return row.txIds.indexOf(it.entry.txId) >= 0 || (!it.entry.txId && false); })
      .filter(function (it) { return rowMatches(rep, row, it); });
    var sum = items.reduce(function (s, it) { return s + it.entry.amount; }, 0);
    App.openSheet('<p class="small muted">' + U.fmtDate(rep.from) + '–' + U.fmtDate(rep.to) + '</p>' + items.map(function (it) {
      var e = it.entry, t = it.tx;
      return '<div class="tx-row" data-act="editTx" data-id="' + h(e.txId) + '"><div class="tx-main"><div class="tx-title">' + h(t.description || App.catName(e.categoryId)) + '</div>' +
        '<div class="tx-sub">' + U.fmtDate(e.date) + ' · ' + h(App.accName(e.accountId)) + (e.installments ? ' · תשלום ' + e.installmentNo + '/' + e.installments : '') + (t.type === 'refund' ? ' · החזר' : '') + '</div></div>' +
        '<div class="tx-amt">' + money(-e.amount) + '</div></div>';
    }).join('') + '<div class="row-between total-line"><b>סה״כ</b>' + money(-sum) + '</div>' +
      (sum === row.total ? '<p class="small ok">✓ תואם לשורת הדוח</p>' : '<p class="small bad">אי־התאמה</p>'), { title: row.label + ' · ' + U.fmtAg(row.total) });
  }
  function rowMatches(rep, row, it) {
    var e = it.entry;
    if (rep.groupBy === 'month') return U.monthKey(e.date) === row.key;
    if (rep.groupBy === 'tag') return row.key ? (e.tags || []).indexOf(row.key) >= 0 : !(e.tags || []).length;
    if (rep.groupBy === 'category') return (e.categoryId || '') === row.key;
    if (rep.groupBy === 'account') return (e.accountId || '') === row.key;
    if (rep.groupBy === 'fixed') return (e.fixed ? 'fixed' : 'oneoff') === row.key;
    if (rep.groupBy === 'essential') return (e.essential || e.fixed ? 'essential' : 'flexible') === row.key;
    return true;
  }

  // ==================================================================
  // מחשבון תשלומים חכם
  // ==================================================================
  var IC = { amount: '', categoryId: '', description: '', mode: 'merchant', rate: '12', fee: '0' };
  function installments() {
    var cats = App.cats('expense');
    return '<h1>מחשבון תשלומים</h1><p class="muted small">לפני קנייה גדולה: כמה תשלומים, מה העלות, ואיך זה משפיע על היתרה ועל היציאה מהמינוס.</p>' +
      '<form id="icf" class="form card"><div class="grid2"><label class="field">סכום (₪)<input name="amount" inputmode="decimal" required value="' + h(IC.amount) + '" placeholder="3600"></label>' +
      '<label class="field">קטגוריה<select name="cat">' + cats.map(function (c) { return opt(c.id, (c.icon ? c.icon + ' ' : '') + c.name, IC.categoryId || (cats.filter(function (x) { return /חשמל|ריהוט/.test(x.name); })[0] || {}).id); }).join('') + '</select></label>' +
      '<label class="field full">מה קונים (לא חובה)<input name="desc" value="' + h(IC.description) + '" placeholder="מקרר"></label>' +
      '<label class="field">סוג<select name="mode">' + opt('merchant', 'תשלומי בית עסק (בלי ריבית)', IC.mode) + opt('credit', 'קרדיט (עם ריבית)', IC.mode) + '</select></label>' +
      '<label class="field">ריבית שנתית בקרדיט (%)<input name="rate" inputmode="decimal" value="' + h(IC.rate) + '"></label>' +
      '<label class="field">עמלה לכל תשלום (₪)<input name="fee" inputmode="decimal" value="' + h(IC.fee) + '"></label></div>' +
      '<button class="btn primary">חשב</button></form><div id="icres"></div>';
  }
  installments.mount = function (root) {
    var f = $('#icf', root);
    function run() {
      IC = { amount: f.amount.value, categoryId: f.cat.value, description: f.desc.value, mode: f.mode.value, rate: f.rate.value, fee: f.fee.value };
      if (!(U.toAg(IC.amount) > 0)) return;
      var a = INSIGHTS.installmentAdvisor(App.data(), App.today(), { amount: IC.amount, categoryId: IC.categoryId, description: IC.description, mode: IC.mode, annualRatePct: IC.rate, feePerPayment: IC.fee });
      $('#icres', root).innerHTML = '<section class="card ' + (a.recommendation ? 'info' : 'warn') + '"><h3>' + (a.recommendation ? 'ההמלצה: ' + (a.recommendation.n === 1 ? 'תשלום אחד' : a.recommendation.n + ' תשלומים') : 'ההמלצה: לחסוך מראש') + '</h3><p>' + h(a.text) + '</p>' +
        '<p class="small">' + h(a.modeNote) + ' ' + (a.policy === 'single' ? 'לקטגוריה הזו מומלץ תשלום אחד.' : 'פריסה עד ' + a.life + ' חודשים (אורך חיים סביר).') + '</p></section>' +
        '<section class="card"><h3>הסכום הבטוח לחודש: ' + U.fmtAg(a.safe) + '</h3><p class="small muted">הנמוך מבין:</p>' + a.limits.map(function (l) {
          return '<div class="row-between' + (a.binding && l.key === a.binding.key ? ' bold' : '') + '"><span>' + h(l.label) + (l.detail ? '<div class="small muted">' + h(l.detail) + '</div>' : '') + '</span>' + money(l.value) + '</div>';
        }).join('') + '</section>' +
        '<section class="card"><table class="rep"><thead><tr><th>תשלומים</th><th>לחודש</th><th>עלות כוללת</th><th>נקודה נמוכה</th><th>צמיחה בקצב</th></tr></thead><tbody>' + a.options.map(function (o) {
          var cls = a.recommendation && o.n === a.recommendation.n ? 'rec' : !o.allowed ? 'na' : '';
          return '<tr class="' + h(cls) + '"><td>' + o.n + (o.fits ? ' ✓' : '') + (!o.allowed ? '<div class="small muted">' + h(o.whyNot) + '</div>' : '') + '</td><td class="num">' + U.fmtAg(o.monthly) + '</td>' +
            '<td class="num">' + U.fmtAg(o.total) + (o.extraCost > 0 ? '<div class="small bad">+' + U.fmtAg(o.extraCost) + '</div>' : '') + '</td>' +
            '<td class="num">' + U.fmtAg(o.lowest.value, { cents: false }) + '<div class="small muted">' + U.fmtDate(o.lowest.date) + '</div></td>' +
            '<td>' + (o.zeroAfter ? U.fmtDate(o.zeroAfter) : '—') + (o.zeroDelayDays ? '<div class="small muted">+' + o.zeroDelayDays + ' ימים</div>' : '') + '</td></tr>';
        }).join('') + '</tbody></table><p class="hint">✓ = התשלום החודשי נכנס בסכום הבטוח. "נקודה נמוכה" = היתרה הצפויה הנמוכה ביותר בעו״ש אחרי הקנייה.</p></section>' +
        (a.saving ? '<section class="card"><h3>חלופה: לחסוך מראש</h3><p>להפריש <b>' + U.fmtAg(a.saving.perMonth) + '</b> בחודש במשך <b>' + a.saving.months + '</b> חודשים, ולקנות במזומן בלי ריבית ובלי להעמיס על החודשים הבאים.</p>' +
          (App.can('manage') ? '<button class="btn small" data-act="fundFromCalc" data-amt="' + U.fromAg(a.amount) + '" data-m="' + h(a.saving.months) + '" data-d="' + h(IC.description || 'קנייה מתוכננת') + '">פתח קופה לזה</button>' : '') + '</section>' : '') +
        (App.can('tx') && a.recommendation ? '<button class="btn primary" data-act="buyWith" data-n="' + h(a.recommendation.n) + '">רשום את הקנייה ב־' + a.recommendation.n + ' תשלומים</button>' : '');
    }
    f.onsubmit = function (e) { e.preventDefault(); run(); };
    if (IC.amount) run();
  };

  // ==================================================================
  // אשף ייבוא
  // ==================================================================
  var IM = null; // מצב האשף
  function importScreen() {
    if (!App.can('tx')) return '<div class="card">ייבוא דורש הרשאת חבר או מנהל.</div>';
    var accs = App.accounts();
    if (!accs.length) { IM = null; return '<h1>ייבוא מהבנק / מכרטיס אשראי</h1><section class="card"><p>לפני ייבוא צריך להגדיר את החשבונות (עו״ש וכרטיסים), כדי שהתנועות ישויכו אליהם.</p><button class="btn primary" data-act="go" data-r="firstSetup">להגדרה ראשונה</button></section>'; }
    // מצב אשף ממשק בית אחר / חשבון שנמחק — מתחילים מחדש
    var accIds = accs.map(function (a) { return a.id; });
    if (IM && (accIds.indexOf(IM.accountId) < 0 || (IM.cardAccountId && accIds.indexOf(IM.cardAccountId) < 0))) IM = null;
    if (!IM) IM = { step: 1, accountId: (accs[0] || {}).id, cardAccountId: (accs.filter(function (a) { return a.type === 'credit'; })[0] || {}).id || '', tag: '' };
    var out = '<h1>ייבוא מהבנק / מכרטיס אשראי</h1><p class="muted small">כלי עזר לבדיקה ולמילוי היסטוריה — לא תחליף להזנה שוטפת. לא צריך ולא מבקשים סיסמת בנק. ' +
      'מספרי חשבון/כרטיס בתיאורים מוסתרים (נשארות 4 ספרות).</p>';
    if (IM.step === 1) {
      out += '<section class="card form"><label class="field">לאיזה חשבון שייך הקובץ<select id="im-acc">' + accs.map(function (a) { return opt(a.id, a.name + ' (' + SCHEMA.ENUMS.accountType[a.type] + ')', IM.accountId); }).join('') + '</select></label>' +
        '<label class="field">כרטיס ברירת מחדל לחיובים המרוכזים (כשיש רק כרטיס אחד)<select id="im-card">' + opt('', '— אין —', IM.cardAccountId) + accs.filter(function (a) { return a.type === 'credit'; }).map(function (a) { return opt(a.id, a.name, IM.cardAccountId); }).join('') + '</select>' +
        '<span class="hint">חיוב של חברת אשראי בדף הבנק משויך לכרטיס לפי 4 הספרות או שם החברה שבשם הכרטיס באפליקציה (למשל "מקס", "כאל 1234"), ונרשם כהעברה לכרטיס — כדי לא לספור פעמיים כשמייבאים גם את פירוט הכרטיס. חיוב בלי כרטיס מתאים נרשם כהוצאה. אפשר לשנות לכל שורה בתצוגה המקדימה.</span></label>' +
        '<label class="field">תגית לכל השורות (לא חובה)<input id="im-tag" value="' + h(IM.tag) + '" placeholder="ייבוא נובמבר"></label>' +
        '<div id="im-ver" class="small muted">בודק שהאפליקציה מעודכנת…</div>' +
        '<label class="field">קובץ (CSV, xlsx, או xls מהבנק)<input type="file" id="im-file" accept=".csv,.xlsx,.xls,.txt,.html" disabled></label><p id="im-err" class="bad small"></p></section>';
    } else if (IM.step === 2) {
      var hdr = IM.rows[IM.header] || [];
      var cols = opt('', '—', '') + hdr.map(function (c, i) { return opt(i, (c || 'עמודה ' + (i + 1)), ''); }).join('');
      function sel(k, label) { return '<label class="field">' + label + '<select data-map="' + h(k) + '">' + cols.replace('value="' + h(IM.map[k]) + '"', 'value="' + h(IM.map[k]) + '" selected') + '</select></label>'; }
      var norm = IMPORT.normalize(IM.rows, IM.header, IM.map, { source: IM.source, flip: IM.flip });
      out += '<section class="card form"><h3>מיפוי עמודות — ' + h(IM.fileName) + '</h3><p class="small muted">זיהיתי אוטומטית; אפשר לתקן.</p>' +
        '<label class="field">שורת הכותרות<select id="im-header">' + IM.rows.slice(0, 25).map(function (r, i) { return opt(i, (i + 1) + ': ' + r.slice(0, 4).join(' | ').slice(0, 60), IM.header); }).join('') + '</select></label>' +
        '<div class="grid2">' + sel('date', 'תאריך העסקה') + sel('desc', 'תיאור / בית עסק') + sel('amount', 'סכום (עמודה אחת)') + sel('debit', 'חובה (אם נפרד)') + sel('credit', 'זכות (אם נפרד)') + sel('chargeDate', 'תאריך חיוב (לא חובה)') + '</div>' +
        '<label class="field">סוג הקובץ<select id="im-src">' + opt('bank', 'דף בנק (שלילי/חובה = הוצאה)', IM.source) + opt('card', 'פירוט כרטיס (חיובי = הוצאה)', IM.source) + '</select></label>' +
        '<label class="check"><input type="checkbox" id="im-flip"' + (IM.flip ? ' checked' : '') + '> להפוך סימן (אם ההוצאות יצאו הכנסות)</label>' +
        '<p class="small">' + norm.rows.length + ' שורות תקינות' + (norm.skipped ? ', ' + norm.skipped + ' דולגו (סיכומים/שורות ריקות)' : '') + '</p>' +
        '<table class="rep small"><tr><th>תאריך</th><th>תיאור</th><th>סכום</th></tr>' + norm.rows.slice(0, 6).map(function (r) {
          return '<tr><td>' + U.fmtDate(r.date) + '</td><td>' + h(r.description) + '</td><td>' + money(r.type === 'expense' ? -r.amount : r.amount) + '</td></tr>';
        }).join('') + '</table><div class="row-btns"><button class="btn primary" data-act="imAnalyze"' + (norm.rows.length ? '' : ' disabled') + '>המשך</button><button class="btn ghost" data-act="imReset">התחל מחדש</button></div></section>';
    } else if (IM.step === 3) {
      var a = IM.analyzed, inc = a.filter(function (x) { return x.include; }).length;
      var exCats = App.cats('expense'), inCats = App.cats('income');
      var cardAccs = App.accounts().filter(function (c) { return c.type === 'credit'; });
      out += '<section class="card"><h3>תצוגה מקדימה</h3><p class="small">' + a.length + ' שורות · ' + inc + ' ייובאו · ' +
        a.filter(function (x) { return x.flags.indexOf('dup') >= 0; }).length + ' כפילויות (לא ייובאו) · ' + a.filter(function (x) { return x.cardAggregate; }).length + ' חיובי כרטיס מרוכזים</p>' +
        '<div class="imp-list">' + a.map(function (x, i) {
          var cardSel = x.cardAggregate && x.flags.indexOf('dup') < 0 && cardAccs.length ? '<select data-imcardsel="' + h(i) + '">' + opt('', 'הוצאה (בלי כרטיס)', x.toAccountId || '') + cardAccs.map(function (c) { return opt(c.id, 'העברה לכרטיס ' + c.name, x.toAccountId || ''); }).join('') + '</select>' : '';
          var badge = x.flags.indexOf('dup') >= 0 ? '<span class="tag warn">כבר קיים</span>' : x.cardAggregate ? '<span class="tag">' + (x.toAccountId ? 'העברה לכרטיס ' + h(App.accName(x.toAccountId)) : 'חיוב כרטיס — נרשם כהוצאה') + (x.cardCheck ? (x.cardCheck.matches ? ' · ✓ תואם לעסקאות הכרטיס' : ' · עסקאות הכרטיס: ' + U.fmtAg(x.cardCheck.cardSum)) : '') + '</span>' : x.flags.indexOf('nonliving') >= 0 ? '<span class="tag">השקעה/הלוואה — לא נכנס לממוצעים</span>' : x.flags.indexOf('internal') >= 0 ? '<span class="tag">העברה בין חשבונות — לא נכנס לממוצעים</span>' : x.catSource === 'rule' ? '<span class="tag">לפי כלל</span>' : x.catSource === 'history' ? '<span class="tag">לפי עבר</span>' : '';
          var catSel = (x.cardAggregate && x.toAccountId) || x.flags.indexOf('dup') >= 0 ? '' : '<select data-imcat="' + h(i) + '">' + opt('', '— קטגוריה —', x.categoryId) + (x.type === 'income' ? inCats : exCats).map(function (c) { return opt(c.id, c.name, x.categoryId); }).join('') + '</select>';
          return '<div class="imp-row' + (x.include ? '' : ' off') + '"><label class="check"><input type="checkbox" data-iminc="' + h(i) + '"' + (x.include ? ' checked' : '') + '></label>' +
            '<div class="imp-main"><div><b>' + h(x.description || '—') + '</b> ' + badge + '</div><div class="small muted">' + U.fmtDate(x.date) + ' · שורה ' + x.line + '</div>' + cardSel + catSel + '</div>' +
            '<div>' + money(x.type === 'expense' ? -x.amount : x.amount) + '</div></div>';
        }).join('') + '</div>' +
        '<p class="hint">שורה בלי קטגוריה תסווג ל"שונות". קטגוריה שתשנה כאן תישמר ככלל בגיליון Rules ותופעל אוטומטית בייבוא הבא.</p>' +
        '<div class="row-btns sticky"><button class="btn primary" data-act="imImport">ייבא ' + inc + ' שורות</button><button class="btn ghost" data-act="imBack">חזרה</button></div></section>';
    } else if (IM.step === 4) {
      var sug = INSIGHTS.detectRecurring(App.data(), App.today());
      out += importReportBlock(IM.fileStats) + '<p class="small muted">' + IM.rulesLearned + ' כללי סיווג נשמרו.</p>' +
        '<section class="card"><h3>הוצאות והכנסות קבועות שזיהיתי</h3><p class="small muted">רק הצעות — שום תבנית לא נוצרת בלי אישורך.</p>' +
        (sug.length ? sug.map(function (s, i) {
          return '<div class="inbox-row"><div><b>' + h(s.label) + '</b> · ' + (s.type === 'income' ? 'הכנסה' : 'הוצאה') + ' · ' + money(s.type === 'income' ? s.amount : -s.amount) +
            '<div class="small muted">' + h(SCHEMA.ENUMS.frequency[s.frequency]) + ' · בסביבות ה־' + s.dayOfMonth + ' · ' + s.months + ' חודשים · ביטחון ' + h(s.confidence) + '</div>' + (s.note ? '<div class="small muted">' + h(s.note) + '</div>' : '') + '</div>' +
            (App.can('manage') ? '<button class="btn small" data-act="imMakeRec" data-i="' + h(i) + '">צור תבנית</button>' : '') + '</div>';
        }).join('') : '<p class="muted small">לא זוהו קבועות חדשות. צריך לפחות 3 חודשים של היסטוריה.</p>') + '</section>' +
        '<div class="row-wrap"><button class="btn" data-act="go" data-r="stats">לבסיס הסטטיסטי</button><button class="btn ghost" data-act="imReset">ייבוא נוסף</button></div>';
      IM.suggestions = sug;
    }
    return out;
  }
  // דוח ייבוא: מה נקלט בפועל, כדי לבדוק מול הבנק לפני שהמספרים נכנסים לחישוב
  function importReportBlock(fs) {
    var b = IMPORT.lastBatch(App.data());
    if (!b) return '<section class="card"><p class="muted small">אין ייבוא לבדיקה.</p></section>';
    var verified = String(App.settings().importVerifiedAt || '') >= b.createdAt;
    var rows = [];
    if (fs) rows.push(['שורות בקובץ', fs.rows + (fs.skipped ? ' (ועוד ' + fs.skipped + ' שורות סיכום/ריקות שדולגו)' : '')], ['כבר היו באפליקציה (לא יובאו שוב)', fs.dup], ['סימנת לא לייבא', fs.unchecked]);
    rows.push(['נקלטו', b.count + ' תנועות'], ['טווח תאריכים', U.fmtDate(b.from) + ' – ' + U.fmtDate(b.to)], ['הכנסות', U.fmtAg(b.income)], ['הוצאות', U.fmtAg(b.expense)]);
    if (b.transfers) rows.push(['העברות לכרטיסים', b.transfers + ' · ' + U.fmtAg(b.transferSum)]);
    if (b.excluded) rows.push(['לא נכנסות לממוצעים (השקעות/הלוואות)', b.excluded]);
    return '<section class="card' + (verified ? '' : ' warn') + '"><h3>דוח הייבוא' + (verified ? ' ✓ אומת' : '') + '</h3>' +
      '<table class="rep small">' + rows.map(function (r) { return '<tr><td>' + h(r[0]) + '</td><td><b>' + h(String(r[1])) + '</b></td></tr>'; }).join('') + '</table>' +
      (verified ? '' : '<p class="small">השווה לדף הבנק: מספר השורות, התאריכים, וסך ההכנסות וההוצאות. עד שתאשר, "בטוח להוציא" לא מוצג כמספר.</p>' +
        '<div class="row-wrap"><button class="btn primary" data-act="importVerify">הנתונים תואמים לבנק — לאשר</button><button class="btn danger ghost" data-act="importUndo">מחיקת הייבוא הזה</button></div>') + '</section>';
  }
  function importReport() { return '<h1>דוח הייבוא האחרון</h1>' + importReportBlock(null) + '<div class="row-wrap"><button class="btn ghost" data-act="go" data-r="import">ייבוא נוסף</button></div>'; }

  // הצעות לקבועות מההיסטוריה — מסך עצמאי (גם בלי לעבור דרך הייבוא)
  var RS = [];
  function recSuggest() {
    RS = INSIGHTS.detectRecurring(App.data(), App.today());
    var out = '<h1>קבועות שזיהיתי בהיסטוריה</h1><p class="muted small">הכנסות והוצאות שחוזרות כל חודש בתנועות שלכם. רק הצעות — שום קבועה לא נוצרת בלי אישור. ' +
      'אחרי שמגדירים קבועה, "בטוח להוציא" והתחזית יודעים שהיא תגיע שוב.</p>';
    out += '<section class="card">' + (RS.length ? RS.map(function (s, i) {
      return '<div class="inbox-row"><div><b>' + h(s.label) + '</b> · ' + (s.type === 'income' ? 'הכנסה' : 'הוצאה') + ' · ' + money(s.type === 'income' ? s.amount : -s.amount) +
        '<div class="small muted">' + h(SCHEMA.ENUMS.frequency[s.frequency]) + ' · בסביבות ה־' + s.dayOfMonth + ' · ' + s.months + ' חודשים · ביטחון ' + h(s.confidence) + '</div>' + (s.note ? '<div class="small muted">' + h(s.note) + '</div>' : '') + '</div>' +
        (App.can('manage') ? '<button class="btn small" data-act="recMake" data-i="' + h(i) + '">להפוך לקבועה</button>' : '') + '</div>';
    }).join('') : '<p class="muted small">אין כרגע הצעות. צריך לפחות 3 חודשים של היסטוריה, או שכל מה שחוזר כבר מוגדר כקבועה.</p>') + '</section>' +
      '<div class="row-wrap"><button class="btn ghost" data-act="go" data-r="recurring">לרשימת הקבועות</button></div>';
    return out;
  }

  function checkVersion() {
    if (typeof fetch === 'undefined') return Promise.resolve({ ok: true });
    return fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); })
      .then(function (j) { return { ok: !j.build || j.build === window.MAZAN_BUILD, server: j.build }; })
      .catch(function () { return { ok: false, offline: true }; });
  }
  importScreen.mount = function (root) {
    if (!IM) return;
    var acc = $('#im-acc', root);
    if (acc) { acc.onchange = function () { IM.accountId = acc.value; }; $('#im-card', root).onchange = function () { IM.cardAccountId = this.value; }; $('#im-tag', root).onchange = function () { IM.tag = this.value; }; }
    var fileIn = $('#im-file', root);
    // לפני ייבוא: מוודאים שהקוד שרץ הוא הגרסה שבשרת (ייבוא בגרסה ישנה שנשארה במטמון יצר בעבר נתונים שגויים)
    if (fileIn) checkVersion().then(function (r) {
      var v = $('#im-ver', root); if (!v) return;
      if (r.ok) { v.textContent = ''; fileIn.disabled = false; return; }
      v.className = 'card warn small';
      v.innerHTML = r.offline ? 'אין חיבור, אז אי אפשר לוודא שהאפליקציה מעודכנת. הייבוא ייפתח כשיהיה חיבור.'
        : 'יש גרסה חדשה של האפליקציה. לפני ייבוא צריך לרענן, כדי שהקובץ ייקרא בגרסה המתוקנת. <button class="btn small" data-act="appReload">רענון עכשיו</button>';
    });
    if (fileIn) fileIn.onchange = function () {
      var file = fileIn.files[0]; if (!file) return;
      IM.accountId = acc.value; IM.cardAccountId = $('#im-card', root).value; IM.tag = $('#im-tag', root).value;
      file.arrayBuffer().then(function (buf) { return IMPORT.parseFile(buf, file.name); }).then(function (rows) {
        if (!rows.length) throw new Error('הקובץ ריק');
        IM.rows = rows; IM.fileName = file.name; IM.header = IMPORT.guessHeaderRow(rows); IM.map = IMPORT.guessMapping(rows[IM.header]);
        var a = App.accById(IM.accountId); IM.source = a && a.type === 'credit' ? 'card' : 'bank'; IM.flip = false; IM.step = 2; App.render();
      }).catch(function (e) { $('#im-err', root).textContent = e.message; });
    };
    var hs = $('#im-header', root);
    if (hs) {
      hs.onchange = function () { IM.header = +hs.value; IM.map = IMPORT.guessMapping(IM.rows[IM.header]); App.render(); };
      $$('[data-map]', root).forEach(function (s) { s.onchange = function () { if (s.value === '') delete IM.map[s.dataset.map]; else IM.map[s.dataset.map] = +s.value; App.render(); }; });
      $('#im-src', root).onchange = function () { IM.source = this.value; App.render(); };
      $('#im-flip', root).onchange = function () { IM.flip = this.checked; App.render(); };
    }
    $$('[data-imcardsel]', root).forEach(function (c) { c.onchange = function () { var x = IM.analyzed[+c.dataset.imcardsel]; x.toAccountId = c.value || null; x.cardAsExpense = !c.value; x.cardCheck = null; x.include = true; A.keepScroll = true; App.render(); }; });
    $$('[data-iminc]', root).forEach(function (c) { c.onchange = function () { IM.analyzed[+c.dataset.iminc].include = c.checked; A.keepScroll = true; App.render(); }; });
    $$('[data-imcat]', root).forEach(function (s) { s.onchange = function () { var x = IM.analyzed[+s.dataset.imcat]; x.categoryId = s.value || null; x.userSetCat = true; }; });
  };
  function imAnalyze() {
    var norm = IMPORT.normalize(IM.rows, IM.header, IM.map, { source: IM.source, flip: IM.flip });
    IM.analyzed = IMPORT.analyze(norm.rows, App.data(), { accountId: IM.accountId, source: IM.source, cardAccountId: IM.cardAccountId || null, cardAccounts: App.accounts().filter(function (a) { return a.type === 'credit'; }).map(function (a) { return { id: a.id, name: a.name }; }), today: App.today() });
    IM.skipped = norm.skipped || 0; IM.step = 3; App.render();
  }
  function imImport() {
    var misc = App.cats('expense').filter(function (c) { return /שונות/.test(c.name); })[0] || App.cats('expense')[0];
    var incMisc = App.cats('income').filter(function (c) { return /נוספת|אחר/.test(c.name); })[0] || App.cats('income')[0];
    var txs = IMPORT.buildTransactions(IM.analyzed, { accountId: IM.accountId, tag: IM.tag });
    txs.forEach(function (t) { if (t.type !== 'transfer' && !t.categoryId) t.categoryId = t.type === 'income' ? incMisc && incMisc.id : misc && misc.id; });
    // כללים: מכל שורה שבה המשתמש קבע קטגוריה (תיקון או השלמה)
    var rules = [], seen = {};
    IM.analyzed.forEach(function (x) {
      if (!x.include || !x.userSetCat || !x.categoryId) return;
      var r = INSIGHTS.learnRule(x.description, x.categoryId, null, App.data().rules.concat(rules), App.today());
      if (r && !seen[r.pattern]) { seen[r.pattern] = 1; r.source = 'learned'; rules.push(r); }
    });
    var p = Promise.resolve();
    txs.forEach(function (t) { p = p.then(function () { return A.engine.upsert('transactions', t); }); });
    rules.forEach(function (r) { p = p.then(function () { return A.engine.upsert('rules', r); }); });
    IM.fileStats = { rows: IM.analyzed.length, dup: IM.analyzed.filter(function (x) { return x.flags.indexOf('dup') >= 0; }).length,
      unchecked: IM.analyzed.filter(function (x) { return !x.include && x.flags.indexOf('dup') < 0; }).length, skipped: IM.skipped || 0 };
    p.then(function () { IM.imported = txs.length; IM.rulesLearned = rules.length; IM.step = 4; App.sync(); App.render(); });
  }

  // ==================================================================
  // קופות להוצאות לא סדירות
  // ==================================================================
  function funds() {
    var list = CALC.fundsPlan(App.data(), App.today()), total = list.reduce(function (s, f) { return s + f.monthly; }, 0);
    return '<h1>קופות</h1><p class="muted small">הוצאות שנתיות לא סדירות (ביטוח רכב, טסט, חגים, חופשה): מפרישים כל חודש, וההוצאה לא מפתיעה. ההפרשה נכנסת לחישוב "בטוח להוציא".</p>' +
      '<div class="kpis card"><div><span>הפרשה חודשית לכל הקופות</span>' + money(total) + '</div></div>' +
      (App.can('manage') ? '<button class="btn primary" data-act="fundEdit">+ קופה</button>' : '') +
      (list.length ? list.map(function (x) {
        var f = x.fund;
        return '<section class="card"><div class="row-between"><h3>' + h(f.name) + '</h3>' + (App.can('manage') ? '<button class="link small" data-act="fundEdit" data-id="' + h(f.id) + '">עריכה</button>' : '') + '</div>' +
          '<div class="limitbar ok"><div style="width:' + Math.round(x.pct * 100) + '%"></div></div>' +
          '<div class="small">' + U.fmtAg(U.toAg(f.saved)) + ' מתוך ' + U.fmtAg(U.toAg(f.targetAmount)) + (f.dueDate ? ' · עד ' + U.fmtDate(f.dueDate) : '') + ' · להפריש <b>' + U.fmtAg(x.monthly) + '</b> בחודש (' + x.monthsLeft + ' חודשים)</div>' +
          (App.can('manage') ? '<div class="row-wrap"><button class="btn tiny" data-act="fundMove" data-id="' + h(f.id) + '" data-dir="1">+ הפרשתי</button><button class="btn tiny ghost" data-act="fundMove" data-id="' + h(f.id) + '" data-dir="-1">− השתמשתי</button></div>' : '') + '</section>';
      }).join('') : '<div class="empty">אין קופות עדיין.</div>');
  }
  function fundEdit(f) {
    f = f || {};
    Forms.recordForm(f.id ? 'עריכת קופה' : 'קופה חדשה', [
      { k: 'name', l: 'שם', req: true, ph: 'ביטוח רכב' }, { k: 'targetAmount', l: 'סכום יעד (₪)', t: 'money', req: true },
      { k: 'dueDate', l: 'תאריך יעד', t: 'date' }, { k: 'saved', l: 'כבר נצבר (₪)', t: 'money', def: 0 },
      { k: 'monthlyOverride', l: 'הפרשה חודשית קבועה (₪, ריק = חישוב אוטומטי)', t: 'money' }, { k: 'notes', l: 'הערות' }
    ], f, function (out) { out.id = f.id; out.saved = out.saved || 0; return Forms.save('funds', out).then(function () { App.toast('נשמר'); }); },
      f.id ? '<button type="button" class="btn danger ghost" data-act="fundDel" data-id="' + h(f.id) + '">מחק</button>' : '');
  }

  // ==================================================================
  // סטטיסטיקה ולמידה מהעבר
  // ==================================================================
  var ST = { months: 6 };
  function stats() {
    var d = App.data(), t = App.today();
    var series = INSIGHTS.monthlySeries(d, t, 12), cmp = INSIGHTS.monthComparisons(d, t);
    var base = INSIGHTS.categoryBaseline(d, t, ST.months), rising = CALC.risingCategories(d, CALC.expand(d, t), t);
    var leaks = INSIGHTS.leaks(d, t), subs = INSIGHTS.subscriptions(d, t), tags = CALC.tagTotals(CALC.expand(d, t));
    var lastFull = series[series.length - 2] || series[series.length - 1];
    function pct(a, b) { if (!b) return ''; var p = Math.round((a - b) / b * 100); return '<small class="' + (p > 0 ? 'bad' : 'ok') + '">' + (p > 0 ? '+' : '') + p + '%</small>'; }
    var out = '<h1>סטטיסטיקה</h1>';
    out += '<section class="card"><h3>הכנסות מול הוצאות — 12 חודשים</h3>' + Charts.bars(series.map(function (m) { return { label: U.MONTHS[+m.month.slice(5) - 1].slice(0, 3), a: m.income, b: m.expense }; }), { aLabel: 'הכנסות', bLabel: 'הוצאות' }) + '</section>';
    out += '<section class="card"><h3>החודש בהשוואה</h3><div class="kpis"><div><span>הוצאות החודש (עד היום)</span>' + money(-cmp.current.expense) + '</div>' +
      '<div><span>החודש הקודם</span>' + money(-cmp.previous.expense) + '</div><div><span>אותו חודש אשתקד</span>' + money(-cmp.lastYear.expense) + '</div></div>' +
      '<div class="kpis"><div><span>הוצאה יומית ממוצעת</span>' + money(-cmp.avgDailyNow) + pct(cmp.avgDailyNow, cmp.avgDailyPrev) + '</div><div><span>בחודש הקודם</span>' + money(-cmp.avgDailyPrev) + '</div>' +
      '<div><span>שיעור חיסכון (חודש קודם)</span><b>' + (lastFull.savingsRate == null ? '—' : Math.round(lastFull.savingsRate * 100) + '%') + '</b></div></div>' +
      '<div class="kpis"><div><span>קבוע / משתנה (חודש קודם)</span><b>' + U.fmtAg(lastFull.fixed) + ' / ' + U.fmtAg(lastFull.variable) + '</b></div><div><span>חיוני / גמיש</span><b>' + U.fmtAg(lastFull.essential) + ' / ' + U.fmtAg(lastFull.flexible) + '</b></div></div></section>';
    if (rising.length) out += '<section class="card warn"><h3>קטגוריות שעלו</h3>' + rising.slice(0, 5).map(function (r) {
      return '<div class="row-between"><span>' + h(App.catName(r.categoryId)) + ' · ' + (r.current ? 'החודש עד כה' : U.fmtMonth(r.month)) + '</span><span>' + U.fmtAg(r.value) + ' <small>(ממוצע ' + U.fmtAg(r.avg) + ', +' + Math.round(r.pct * 100) + '%)</small></span></div>';
    }).join('') + '</section>';
    out += '<section class="card"><h3>שלוש הדליפות הגדולות</h3><p class="small muted">הקטגוריות הגמישות הגדולות, ממוצע ל־3 החודשים המלאים האחרונים.</p>' +
      (leaks.top.length ? leaks.top.map(function (l, i) { return '<div class="row-between"><span>' + (i + 1) + '. ' + h(App.catName(l.categoryId)) + '</span>' + money(-l.monthly) + '</div>'; }).join('') : '<p class="muted small">אין מספיק נתונים.</p>') +
      (leaks.small.count ? '<p class="small">רכישות קטנות (עד 50 ₪): כ־' + leaks.small.count + ' בחודש, יחד ' + U.fmtAg(leaks.small.monthly) + '.</p>' : '') + '</section>';
    out += '<section class="card"><div class="card-head"><h3>בסיס סטטיסטי לקטגוריות</h3><select id="st-m">' + [3, 6, 12].map(function (n) { return opt(n, n + ' חודשים', ST.months); }).join('') + '</select></div>' +
      '<table class="rep small"><thead><tr><th>קטגוריה</th><th>חציון</th><th>ממוצע</th><th>טווח</th><th>חריגים</th></tr></thead><tbody>' +
      Object.keys(base.byCategory).sort(function (a, b) { return base.byCategory[b].median - base.byCategory[a].median; }).map(function (c) {
        var x = base.byCategory[c];
        return '<tr><td>' + h(App.catName(c)) + '</td><td class="num">' + U.fmtAg(x.median) + '</td><td class="num">' + U.fmtAg(x.mean) + '</td><td class="num">' + U.fmtAg(x.min) + '–' + U.fmtAg(x.max) + '</td><td>' +
          x.outliers.map(function (o) { return U.fmtMonth(o.month) + ' (' + U.fmtAg(o.value) + ')'; }).join(', ') + '</td></tr>';
      }).join('') + '</tbody></table><p class="hint">מבוסס על ' + base.months.length + ' חודשים מלאים. חודשים חריגים אפשר להחריג בהגדרות › תחזית סטטיסטית, ותנועה בודדת — בסימון "להחריג מהתחזית".</p></section>';
    out += '<section class="card"><h3>ביקורת מנויים</h3>' + (subs.items.length ? subs.items.map(function (s) {
      return '<div class="row-between"><span>' + h(s.recurring.name) + (s.change ? ' <span class="tag warn">' + (s.change.diff > 0 ? 'התייקר' : 'הוזל') + ' ' + Math.round(Math.abs(s.change.diff) * 100) + '%</span>' : '') + '</span><span>' + U.fmtAg(s.monthly) + ' <small>(' + U.fmtAg(s.yearly) + ' בשנה)</small></span></div>';
    }).join('') + '<p class="small">סה״כ ' + U.fmtAg(subs.total) + ' בחודש.</p>' : '<p class="muted small">לא הוגדרו קבועות מסוג מנוי/תקשורת.</p>') + '</section>';
    if (tags.length) out += '<section class="card"><h3>פרויקטים ואירועים (תגיות)</h3>' + tags.map(function (g) {
      return '<button class="list-row" data-act="tagTx" data-t="' + h(g.tag) + '"><span>' + h(g.tag) + ' <small class="muted">' + g.count + ' תנועות · ' + U.fmtDate(g.first) + '–' + U.fmtDate(g.last) + '</small></span>' + money(-g.total) + '</button>';
    }).join('') + '</section>';
    return out;
  }
  stats.mount = function (root) { var s = $('#st-m', root); if (s) s.onchange = function () { ST.months = +s.value; App.render(); }; };

  // ==================================================================
  // כללי סיווג
  // ==================================================================
  function rules() {
    var list = CALC.live(App.data().rules).sort(function (a, b) { return (b.hits || 0) - (a.hits || 0); });
    return '<h1>כללי סיווג</h1><p class="muted small">"כשהתיאור מכיל… → קטגוריה". נלמדים אוטומטית מתיקונים שלך (בייבוא ובעריכת תנועה), ונשמרים בגיליון Rules.</p>' +
      (App.can('tx') ? '<button class="btn primary" data-act="ruleEdit">+ כלל</button>' : '') +
      '<section class="card">' + (list.length ? list.map(function (r) {
        return '<button class="list-row" data-act="ruleEdit" data-id="' + h(r.id) + '"><span><b>' + h(r.pattern) + '</b> → ' + h(App.catName(r.categoryId)) + (r.subcategory ? ' › ' + h(r.subcategory) : '') +
          '<br><span class="small muted">' + h(SCHEMA.ENUMS.ruleSource[r.source] || '') + ' · ' + (r.hits || 0) + ' שימושים</span></span></button>';
      }).join('') : '<p class="muted small">אין עדיין כללים.</p>') + '</section>';
  }
  function ruleEdit(r) {
    r = r || {};
    Forms.recordForm(r.id ? 'עריכת כלל' : 'כלל חדש', [
      { k: 'pattern', l: 'כשהתיאור מכיל', req: true, ph: 'שופרסל' },
      { k: 'categoryId', l: 'קטגוריה', t: 'select', o: Forms.catOptions(null, r.categoryId) },
      { k: 'subcategory', l: 'תת־קטגוריה (לא חובה)' }
    ], r, function (out) { out.id = r.id; out.source = r.source || 'manual'; out.hits = r.hits || 0; return Forms.save('rules', out).then(function () { App.toast('נשמר'); }); },
      r.id ? '<button type="button" class="btn danger ghost" data-act="ruleDel" data-id="' + h(r.id) + '">מחק</button>' : '');
  }

  var actions = {
    drill: function (el) { drill(el.dataset.i); },
    repCsv: function () {
      var rep = currentReport(), lines = [[rep.groupLabel, 'סכום', 'אחוז', 'תנועות']];
      rep.rows.forEach(function (r) { lines.push([r.label, U.fromAg(r.total), Math.round(r.pct * 1000) / 10, r.count]); });
      lines.push(['סה״כ', U.fromAg(rep.total), 100, rep.count], [], ['תאריך', 'תיאור', 'קטגוריה', 'חשבון', 'סכום בדוח', 'תשלום']);
      rep.items.forEach(function (it) { var e = it.entry; lines.push([U.fmtDate(e.date), it.tx.description || '', App.catName(e.categoryId).replace(/^\S+\s/, ''), App.accName(e.accountId), U.fromAg(e.amount), e.installments ? e.installmentNo + '/' + e.installments : '']); });
      download('מאזן-דוח-' + rep.groupBy + '-' + rep.from + '.csv', '\ufeff' + lines.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'), 'text/csv;charset=utf-8');
    },
    repPrint: function () { window.print(); },
    buyWith: function (el) {
      var cat = IC.categoryId;
      Forms.quickAdd({ type: 'expense', amount: U.fromAg(U.toAg(IC.amount)), categoryId: cat, description: IC.description, installments: +el.dataset.n, status: 'done', essential: false, accountId: (App.accounts().filter(function (a) { return a.type === 'credit'; })[0] || App.accounts()[0]).id });
    },
    fundFromCalc: function (el) {
      fundEdit({ name: el.dataset.d, targetAmount: +el.dataset.amt, dueDate: U.addMonths(App.today(), +el.dataset.m), saved: 0 });
    },
    fundEdit: function (el) { fundEdit(el.dataset.id ? A.engine.get('funds', el.dataset.id) : null); },
    fundDel: function (el) { A.engine.remove('funds', el.dataset.id).then(function () { App.syncSoon(); App.closeSheet(true); }); },
    fundMove: function (el) {
      var f = A.engine.get('funds', el.dataset.id), plan = CALC.fundsPlan(App.data(), App.today()).filter(function (x) { return x.fund.id === f.id; })[0];
      var v = prompt(el.dataset.dir === '1' ? 'כמה הפרשת? (₪)' : 'כמה השתמשת? (₪)', U.fromAg(plan ? plan.monthly : 0));
      if (v == null) return;
      var nv = U.toAg(f.saved) + (+el.dataset.dir) * U.toAg(v);
      Forms.save('funds', { id: f.id, saved: U.fromAg(Math.max(0, nv)) }).then(function () { App.toast('עודכן'); });
    },
    importVerify: function () { Forms.setSettings([['importVerifiedAt', new Date().toISOString()]]).then(function () { App.syncSoon(); App.toast('הייבוא אומת'); App.render(); }); },
    importUndo: function () {
      var b = IMPORT.lastBatch(App.data()); if (!b) return;
      App.confirmBox('מחיקת הייבוא', '<p>למחוק את ' + b.count + ' התנועות שנקלטו בייבוא האחרון (' + U.fmtDate(b.from) + ' – ' + U.fmtDate(b.to) + ')? המחיקה נרשמת ביומן.</p>', 'מחק', { danger: true }).then(function (ok) {
        if (!ok) return;
        b.ids.reduce(function (q, id) { return q.then(function () { return A.engine.remove('transactions', id); }); }, Promise.resolve()).then(function () { App.syncSoon(); App.toast('הייבוא נמחק'); IM = null; App.render(); });
      });
    },
    appReload: function () {
      var done = function () { location.reload(); };
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }).then(done, done); else done();
    },
    imAnalyze: imAnalyze, imImport: imImport,
    imBack: function () { IM.step = 2; App.render(); },
    imReset: function () { IM = null; App.render(); },
    recMake: function (el) {
      var s = RS[+el.dataset.i]; if (!s) return;
      Forms.recurringForm({ name: s.label, type: s.type, amount: U.fromAg(s.amount), estimated: s.estimated, frequency: s.frequency, interval: 1, dayOfMonth: s.dayOfMonth,
        startDate: U.addDays(s.lastDate, s.frequency === 'bimonthly' ? 20 : 10), accountId: s.accountId, categoryId: s.categoryId, essential: true, active: true });
    },
    imMakeRec: function (el) {
      var s = IM.suggestions[+el.dataset.i];
      Forms.recurringForm({ name: s.label, type: s.type, amount: U.fromAg(s.amount), estimated: s.estimated, frequency: s.frequency, interval: 1, dayOfMonth: s.dayOfMonth,
        startDate: U.addDays(s.lastDate, s.frequency === 'bimonthly' ? 20 : 10), accountId: s.accountId, categoryId: s.categoryId, essential: true, active: true });
    },
    tagTx: function (el) { Screens.F.tag = el.dataset.t; Screens.F.period = 'all'; App.go('tx'); },
    ruleEdit: function (el) { ruleEdit(el.dataset.id ? A.engine.get('rules', el.dataset.id) : null); },
    ruleDel: function (el) { A.engine.remove('rules', el.dataset.id).then(function () { App.syncSoon(); App.closeSheet(true); }); }
  };

  return { reports: reports, installments: installments, 'import': importScreen, funds: funds, stats: stats, rules: rules, recSuggest: recSuggest, importReport: importReport, actions: actions };
})();
