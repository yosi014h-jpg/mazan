/*
 * app-screens.js — המסכים: בית, תנועות, קבועות, תחזית, תקציבים, חריגים, עוד, הגדרות, סנכרון.
 */
var Screens = (function () {
  'use strict';
  var h = App.h, $ = App.$, $$ = App.$$, A = App.A, money = App.money;

  function dash() { return App.memo('dash', function () { return CALC.dashboard(App.data(), App.today()); }); }
  function empty(msg, btn) { return '<div class="empty">' + h(msg) + (btn || '') + '</div>'; }
  function entryRow(e, actions) {
    var d = e.date < App.today() ? App.today() : e.date;
    return '<div class="up-row"><div class="up-date">' + U.fmtDateShort(e.date) + (e.overdue ? '<span class="tag warn">עבר מועד</span>' : '') + '</div>' +
      '<div class="up-desc">' + h(e.desc || App.catName(e.categoryId)) + (e.estimated ? ' <span class="muted small">(משוער)</span>' : '') +
      (e.src === 'installment' ? ' <span class="muted small">תשלום ' + e.installmentNo + '/' + e.installments + '</span>' : '') + '</div>' +
      '<div class="up-amt">' + money(e.kind === 'income' ? e.amount : -e.amount, { sign: true }) + '</div>' +
      (actions && e.recurringId && App.can('tx') ? '<div class="up-act"><button class="btn tiny" data-act="occ" data-mode="confirm" data-e="' + h(JSON.stringify({ recurringId: e.recurringId, date: e.date, amount: e.amount })) + '">✓ בוצע</button>' +
        '<button class="btn tiny ghost" data-act="occ" data-mode="amount" data-e="' + h(JSON.stringify({ recurringId: e.recurringId, date: e.date, amount: e.amount })) + '">סכום</button>' +
        '<button class="btn tiny ghost" data-act="occ" data-mode="skip" data-e="' + h(JSON.stringify({ recurringId: e.recurringId, date: e.date, amount: e.amount })) + '">דלג</button></div>' : '') + '</div>';
  }

  // ==================================================================
  // בית
  // ==================================================================
  // ---------- עזרי תצוגה של מסך הבית (רק עיצוב — כל המספרים מהחישובים הקיימים) ----------
  var DAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  /** ₪ בלי אגורות, מפרידי אלפים, מינוס ברור */
  function nis(ag, o) {
    o = o || {};
    var n = Math.round(Math.abs(ag) / 100), sgn = ag < 0 ? '−' : o.plus && ag > 0 ? '+' : '';
    return '<span class="num' + (o.cls ? ' ' + o.cls : '') + '">' + sgn + '₪' + n.toLocaleString('en-US') + '</span>';
  }
  function dayWord(date) {
    var t = App.today(), dd = U.diffDays(t, date);
    if (dd <= 0) return 'היום';
    if (dd === 1) return 'מחר';
    if (dd < 7) return 'ביום ' + DAYS_HE[new Date(date + 'T12:00:00').getDay()];
    return 'ב־' + U.fmtDateShort(date);
  }
  function monthWord(date) { return U.fmtMonth(date.slice(0, 7)); }

  function soonItems(d) {
    var t = App.today(), items = [], safe = d.safe;
    d.alerts.filter(function (a) { return a.level === 'danger'; }).slice(0, 1).forEach(function (a) {
      items.push({ cls: 'risk', ico: 'alert', t: a.code === 'belowFloor' ? 'התחזית יורדת מתחת ליתרת הביטחון' : 'קרוב למסגרת', d: a.text, act: '<button class="btn ghost" data-act="go" data-r="forecast">צפייה</button>' });
    });
    if (App.can('manage')) {
      var recSug = INSIGHTS.detectRecurring(App.data(), t).filter(function (x) { return x.confidence !== 'נמוכה'; }), recInc = recSug.filter(function (x) { return x.type === 'income'; }).length;
      if (recSug.length) items.push({ cls: 'attn', ico: 'clock', t: 'זיהיתי ' + recSug.length + ' תנועות שחוזרות כל חודש', d: (recInc ? 'כולל ' + (recInc === 1 ? 'הכנסה אחת' : recInc + ' הכנסות') + '. ' : '') + 'כשהן מוגדרות כקבועות, "בטוח להוציא" יודע שהן יגיעו.',
        act: '<button class="btn" data-act="go" data-r="recSuggest">לבדיקה</button>' });
    }
    d.upcoming.filter(function (e) { return e.overdue && e.recurringId; }).slice(0, 2).forEach(function (e) {
      var payload = h(JSON.stringify({ recurringId: e.recurringId, date: e.date, amount: e.amount }));
      items.push({ cls: 'attn', ico: 'clock', t: (e.desc || App.catName(e.categoryId)) + ' — עבר המועד', d: (e.kind === 'income' ? 'הכנסה של ' : 'חיוב של ') + U.fmtAg(e.amount, { cents: false }) + ' מ־' + U.fmtDateShort(e.date) + '. קרה?',
        act: App.can('tx') ? '<button class="btn" data-act="occ" data-mode="confirm" data-e="' + payload + '">אישור</button>' : '' });
    });
    (safe.cardCharges || []).filter(function (c) { return U.diffDays(t, c.date) <= 3; }).slice(0, 1).forEach(function (c) {
      items.push({ cls: 'attn', ico: 'card', t: dayWord(c.date) + ' יורד חיוב ' + c.name, d: 'בערך ' + U.fmtAg(c.amount, { cents: false }) + ' מהעו״ש', act: '<button class="btn ghost" data-act="go" data-r="forecast">צפייה</button>' });
    });
    d.pace.items.filter(function (x) { return x.state !== 'ok'; }).sort(function (a, b) { return b.used - a.used; }).slice(0, 1).forEach(function (x) {
      var over = x.state === 'over';
      items.push({ cls: over ? 'risk' : 'attn', ico: 'flag', t: App.catName(x.categoryId) + (over ? ' — עברנו את התקציב' : ' — מתקרבים לגבול'), d: U.fmtAg(x.spent, { cents: false }) + ' מתוך ' + U.fmtAg(x.budget, { cents: false }) + ' החודש',
        act: '<button class="btn ghost" data-act="go" data-r="budgets">צפייה</button>' });
    });
    d.upcoming.filter(function (e) { return e.kind === 'income' && !e.overdue && U.diffDays(t, e.date) <= 7; }).slice(0, 1).forEach(function (e) {
      items.push({ cls: 'good', ico: 'income', t: dayWord(e.date) + ' צפויה הכנסה', d: (e.desc || App.catName(e.categoryId)) + ' · ' + U.fmtAg(e.amount, { cents: false }), act: '' });
    });
    if (d.exceptions.length) items.push({ cls: 'attn', ico: 'info', t: d.exceptions.length + ' תנועות לבדיקה', d: 'כפילויות אפשריות, סיווג חסר או חריגים', act: '<button class="btn ghost" data-act="go" data-r="inbox">בדיקה</button>' });
    return items.slice(0, 3);
  }

  // ==================================================================
  // בית — החלטה אחת: כמה בטוח להוציא היום, מה דחוף, מה הפעולה הבאה
  // ==================================================================
  function gateHero(rd) {
    var mgr = App.can('manage');
    function btns(x) {
      if (!mgr) return '';
      if (x.code === 'period') return '<button class="btn small" data-act="periodSetup">קביעת יום</button>';
      if (x.code === 'fixed') return '<button class="btn small" data-act="go" data-r="recSuggest">הצעות מההיסטוריה</button><button class="btn small ghost" data-act="newRecurring">+ קבועה</button><button class="btn small ghost" data-act="fixedDone">אין לנו נוספות</button>';
      if (x.code === 'orphans') return '<button class="btn small danger ghost" data-act="fixOrphans">מחיקת התנועות האלה</button>';
      if (x.code === 'monthStart') return '<button class="btn small" data-act="go" data-r="import">ייבוא דף בנק</button><button class="btn small ghost" data-act="setSpecMethod">שיטה רגילה עד החודש הבא</button>';
      if (x.code === 'import') return '<button class="btn small" data-act="go" data-r="importReport">לדוח הייבוא</button>';
      if (x.code === 'accounts') return '<button class="btn small" data-act="go" data-r="firstSetup">להגדרה ראשונה</button>';
      return '';
    }
    return '<section class="home-hero gate"><div class="label">בטוח להוציא היום</div><div class="stop-title">עוד חסר מידע</div>' +
      '<p class="sub">כדי לא להציג מספר מטעה, קודם משלימים ' + (rd.items.length === 1 ? 'דבר אחד' : rd.items.length + ' דברים') + ':</p>' +
      '<ol class="gate-list">' + rd.items.map(function (x) { return '<li><span>' + h(x.text) + '</span><div class="row-wrap">' + btns(x) + '</div></li>'; }).join('') + '</ol>' +
      (mgr ? '' : '<p class="small muted">את ההגדרות האלה משלים מנהל משק הבית.</p>') + '</section>';
  }

  function home() {
    if (!App.accounts().length) {
      return '<section class="home-hero"><div class="label">ברוכים הבאים ל"' + h(A.hh.name) + '"</div>' +
        (App.can('manage') ? '<p class="sub">עוד לא הוגדרו חשבונות. שלוש דקות של הגדרה, ואז מופיע כאן כמה בטוח להוציא היום.</p><button class="btn primary big" data-act="go" data-r="firstSetup">להגדרה ראשונה</button>'
          : '<p class="sub">מנהל משק הבית עוד לא הגדיר חשבונות. הנתונים יופיעו כאן אחרי הסנכרון.</p>') + '</section>';
    }
    var d = dash(), b = d.balances, plan = d.plan, safe = d.safe, ps = d.periodSummary, t = App.today();
    var st = A.engine.status(), out = '';
    if (st.state === 'offline') out += '<div class="offline-bar">' + Icons.svg('cloudOff') + '<span>אין חיבור כרגע. אפשר להמשיך להזין — הכול נשמר במכשיר ויסונכרן בהמשך.</span></div>';

    // ---- שער איכות נתונים: בלי מספיק נתונים לא מציגים מספר אופטימי, אלא מה חסר ומה לעשות ----
    var rd = CALC.readiness(App.data(), t);
    if (!rd.ok) out += gateHero(rd);
    // ---- היום שלנו ----
    var stop = safe.today <= 0;
    var nextOut = d.upcoming.filter(function (e) { return e.kind === 'expense' && e.date >= t; }).sort(function (a, b2) { return a.date < b2.date ? -1 : a.date > b2.date ? 1 : b2.amount - a.amount; });
    var nextCard = (safe.cardCharges || [])[0];
    var bigNext = nextOut.filter(function (e) { return U.diffDays(t, e.date) <= 7; }).sort(function (a, b2) { return b2.amount - a.amount; })[0];
    var chargeSt = nextCard && (!bigNext || nextCard.amount >= bigNext.amount) ? { date: nextCard.date, amount: nextCard.amount } : bigNext ? { date: bigNext.date, amount: bigNext.amount } : null;
    var nextInc = d.upcoming.filter(function (e) { return e.kind === 'income' && e.date >= t; })[0];
    if (rd.ok) {
    out += '<section class="home-hero hero-card' + (stop ? ' stop' : '') + '" data-act="safeDetails" role="button" tabindex="0" aria-label="בטוח להוציא היום — לחיצה לפירוט החישוב">';
    if (!stop) {
      out += '<div class="label">בטוח להוציא היום</div><div class="big" data-count="' + h(Math.round(safe.today / 100)) + '"><span class="cur">₪</span><span class="v">' + Math.round(safe.today / 100).toLocaleString('en-US') + '</span></div>' +
        '<p class="sub">עד סוף השבוע ' + nis(safe.week) + ' · אחרי כל החיובים הקרובים</p>';
    } else {
      out += '<div class="label">בטוח להוציא היום</div><div class="stop-title">היום עוצרים כאן</div>' +
        '<p class="sub">' + (chargeSt ? h(dayWord(chargeSt.date)) + ' יורד חיוב של ' + nis(chargeSt.amount) + '. ' : '') + (nextInc ? h(dayWord(nextInc.date)) + ' צפויה הכנסה.' : '') +
        (!chargeSt && !nextInc ? h(safe.explanation) : '') + '</p>';
    }
    var asm = CALC.assumptions(App.data(), t);
    out += '<p class="assume">תקופה ' + U.fmtDateShort(asm.periodStart) + '–' + U.fmtDateShort(asm.safeEnd) + ' · נספרו: ' + h(asm.income.concat(asm.fixed).slice(0, 4).join(', ') || 'אין קבועות') + (asm.income.length + asm.fixed.length > 4 ? ' ועוד' : '') +
      (asm.irregular.mode === 'fixed' && asm.irregular.amount > 0 ? ' · ' + h(asm.irregular.label) + ' (סכום זהיר)' : ' · לא נספרו: הכנסות לא סדירות') + '</p>';
    out += '<span class="why">' + Icons.svg('info') + 'איך חושב?</span>';
    // שביל: היום ← חיוב קרוב ← סוף חודש ← צמיחה
    var eom = d.endOfMonth, zeroTxt = plan.debt > 0 ? (plan.paceZeroDate ? monthWord(plan.paceZeroDate) : 'לא בקצב הזה') : 'כבר שם';
    out += '<div class="trail" aria-label="השביל לצמיחה">' +
      '<div class="st on"><i></i><b>היום</b><span>' + nis(b.total) + '</span></div>' +
      '<div class="st charge"><i></i><b>' + (chargeSt ? h(dayWord(chargeSt.date).replace('ביום ', '')) : 'חיוב קרוב') + '</b><span>' + (chargeSt ? nis(-chargeSt.amount) : '—') + '</span></div>' +
      '<div class="st"><i></i><b>' + U.fmtDateShort(U.monthEnd(t)) + ' · תחזית</b><span>' + (eom ? nis(eom.expected) : '—') + '</span></div>' +
      '<div class="st zero' + (plan.debt > 0 ? '' : ' on') + '"><i></i><b>צמיחה</b><span>' + h(zeroTxt) + '</span></div></div>';
    out += '</section>';
    }

    // ---- מה קורה בקרוב ----
    var soon = soonItems(d);
    out += '<div class="sec-title"><h3>מה קורה בקרוב</h3></div>';
    if (soon.length) out += '<div class="soon">' + soon.map(function (x) {
      return '<div class="soon-row ' + x.cls + '"><span class="s-ico">' + Icons.svg(x.ico) + '</span><div class="s-main"><div class="s-t">' + h(x.t) + '</div><div class="s-d">' + h(x.d) + '</div></div>' + x.act + '</div>';
    }).join('') + '</div>';
    else {
      var nx = nextOut[0];
      out += '<div class="soon soon-calm">' + Icons.svg('check') + '<span>הכול רגוע.' + (nx ? ' החיוב הבא ' + h(dayWord(nx.date)) + '.' : '') + '</span></div>';
    }

    // ---- החודש עד עכשיו ----
    var debtCh = d.debtChangeThisMonth, third;
    if (b.hasChecking && (plan.debt > 0 || debtCh)) third = '<div><span>שינוי בחובה</span>' + nis(debtCh, { plus: true }) + '</div>';
    else third = '<div><span>נשאר לנו</span>' + nis(ps.net) + '</div>';
    out += '<div class="sec-title"><h3>החודש עד עכשיו <span class="muted small">' + U.fmtDateShort(CALC.periodOf(t, App.settings().budgetMonthStartDay).start) + '–היום · בפועל</span></h3><button class="link" data-act="go" data-r="stats">פירוט</button></div>' +
      '<div class="month-line"><div><span>נכנס</span>' + nis(ps.income) + '</div><div><span>יצא</span>' + nis(ps.expense) + '</div>' + third + '</div>' +
      '<p class="month-note">' + (b.hasChecking && debtCh < 0 ? 'החובה ירדה החודש ב־' + nis(-debtCh) + '.' : b.hasChecking && debtCh > 0 ? 'החובה עלתה החודש ב־' + nis(debtCh) + '.' : ps.net >= 0 ? 'עד עכשיו נכנס יותר ממה שיצא.' : 'עד עכשיו יצא יותר ממה שנכנס.') + '</p>';

    // ---- אחרונות ----
    var pendingIds = {};
    A.engine.queue().forEach(function (q) { if (q.entity === 'transactions') pendingIds[q.id] = true; });
    var recent = CALC.live(App.data().transactions).filter(function (x) { return x.status !== 'skipped' && x.date <= t; })
      .sort(function (a, b2) { return (b2.date + (b2.time || '')).localeCompare(a.date + (a.time || '')) || String(b2.createdAt || '').localeCompare(String(a.createdAt || '')); }).slice(0, 5);
    out += '<div class="sec-title"><h3>אחרונות</h3><button class="link" data-act="nav" data-r="tx">כל התנועות</button></div>';
    out += recent.length ? '<div class="recent">' + recent.map(function (x) {
      var cat = App.catById(x.categoryId), inc = x.type === 'income' || x.type === 'refund', tr = x.type === 'transfer';
      var ico = tr ? '<span class="cat-ico hue-sand">' + Icons.svg('transfer') + '</span>' : Icons.forCategory(cat);
      var title = x.description || (tr ? 'העברה' : App.catName(x.categoryId));
      var sub = [tr ? (App.accById(x.accountId) || {}).name + ' ← ' + (App.accById(x.toAccountId) || {}).name : App.catName(x.categoryId), x.paidBy, x.date === t ? 'היום' : U.fmtDateShort(x.date)].filter(Boolean).join(' · ');
      return '<div class="r-row" data-act="editTx" data-id="' + h(x.id) + '" role="button" tabindex="0">' + ico + '<div class="r-main"><div class="r-t">' + h(title) +
        (pendingIds[x.id] ? ' <span class="r-pend" title="נשמר במכשיר, עוד לא סונכרן">' + Icons.svg('clock') + '</span>' : '') + (x.status !== 'done' ? ' <span class="tag">צפוי</span>' : '') +
        '</div><div class="r-d">' + h(sub) + '</div></div>' + nis(inc ? U.toAg(x.amount) : tr ? U.toAg(x.amount) : -U.toAg(x.amount), { plus: inc, cls: 'r-amt' + (inc ? ' in' : '') }) + '</div>';
    }).join('') + '</div>' : '<div class="soon soon-calm">' + Icons.svg('list') + '<span>עוד לא רשמנו כלום. לחיצה על + למטה — וזה בפנים.</span></div>';
    return out;
  }
  home.mount = function (root) {
    // ספירה קצרה של המספר הראשי (בלי קפיצת layout; לא כשמבקשים פחות תנועה)
    var el = root.querySelector('.home-hero .big .v'); if (!el) return;
    var to = +el.parentNode.dataset.count, from = A._lastSafeShown;
    A._lastSafeShown = to;
    if (from == null || from === to || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    var t0 = performance.now(), dur = 420;
    el.parentNode.style.minWidth = el.parentNode.offsetWidth + 'px';
    (function step(now) {
      var k = Math.min(1, (now - t0) / dur), v = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      el.textContent = v.toLocaleString('en-US');
      if (k < 1) requestAnimationFrame(step);
    })(t0);
  };

  // ==================================================================
  // תנועות
  // ==================================================================
  var F = { q: '', period: 'month', type: '', cat: '', acc: '', user: '', status: '', from: '', to: '', sel: null, tag: '', flag: '' };
  function periodRange(p) {
    var t = App.today(), st = App.settings(), per = CALC.periodOf(t, st.budgetMonthStartDay);
    switch (p) {
      case 'month': return [per.start, per.end];
      case 'prev': var pp = CALC.periodOf(U.addDays(per.start, -1), st.budgetMonthStartDay); return [pp.start, pp.end];
      case '30': return [U.addDays(t, -30), t];
      case 'year': return [t.slice(0, 4) + '-01-01', t.slice(0, 4) + '-12-31'];
      case 'custom': return [F.from || '1900-01-01', F.to || '2999-12-31'];
      default: return ['1900-01-01', '2999-12-31'];
    }
  }
  function filteredTx() {
    var r = periodRange(F.period), q = F.q.trim().toLowerCase();
    return CALC.live(App.data().transactions).filter(function (t) {
      if (t.date < r[0] || t.date > r[1]) return false;
      if (F.type && t.type !== F.type) return false;
      if (F.cat && t.categoryId !== F.cat) return false;
      if (F.acc && t.accountId !== F.acc && t.toAccountId !== F.acc) return false;
      if (F.user && t.createdBy !== F.user && t.paidBy !== F.user) return false;
      if (F.status && t.status !== F.status) return false;
      if (F.tag && (t.tags || []).indexOf(F.tag) < 0) return false;
      if (F.flag === 'essential' && !t.essential) return false;
      if (F.flag === 'flexible' && (t.essential || t.fixed || t.type !== 'expense')) return false;
      if (F.flag === 'fixed' && !(t.fixed || t.recurringId)) return false;
      if (F.flag === 'excluded' && !t.excludeStats) return false;
      if (q) {
        var hay = [t.description, t.notes, App.catName(t.categoryId), App.accName(t.accountId), t.subcategory, (t.tags || []).join(' '), String(t.amount)].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.time || '') < (b.time || '') ? 1 : -1; });
  }
  function txRow(t) {
    var sign = t.type === 'income' || (t.type === 'refund') ? 1 : t.type === 'transfer' ? 0 : -1;
    var amount = U.toAg(t.amount);
    var title = t.type === 'transfer' ? App.accName(t.accountId) + ' ← ' + App.accName(t.toAccountId) : (t.description || App.catName(t.categoryId));
    var sel = F.sel ? '<input type="checkbox" class="sel" data-id="' + h(t.id) + '"' + (F.sel[t.id] ? ' checked' : '') + ' aria-label="בחירה">' : '';
    return '<div class="tx-row ' + t.type + (t.status !== 'done' ? ' pending' : '') + '" data-act="' + (F.sel ? 'toggleSel' : 'editTx') + '" data-id="' + h(t.id) + '">' + sel +
      '<div class="tx-main"><div class="tx-title">' + h(title) + '</div><div class="tx-sub">' + h(t.type === 'transfer' ? 'העברה' : App.catName(t.categoryId)) +
      (t.subcategory ? ' › ' + h(t.subcategory) : '') + ' · ' + h(App.accName(t.accountId)) + (t.installments > 1 ? ' · ' + t.installments + ' תשלומים' : '') +
      (t.status !== 'done' ? ' · <span class="tag">' + h(SCHEMA.ENUMS.status[t.status]) + '</span>' : '') +
      (t.excludeStats ? ' · <span class="tag">מוחרגת</span>' : '') + (t.isAdjustment ? ' · <span class="tag">התאמה</span>' : '') + (t.createdBy ? ' · ' + h(t.createdBy) : '') + '</div></div>' +
      '<div class="tx-amt">' + (sign === 0 ? '<span class="num">' + h(U.fmtAg(amount)) + '</span>' : money(sign * amount, { sign: true })) + '</div></div>';
  }
  function tx() {
    var list = filteredTx(), shown = list.slice(0, 300);
    var people = {}; CALC.live(App.data().transactions).forEach(function (t) { if (t.createdBy) people[t.createdBy] = 1; if (t.paidBy) people[t.paidBy] = 1; });
    var e = list.reduce(function (s, t) { var a = U.toAg(t.amount); if (t.type === 'expense') s.e += a; else if (t.type === 'income') s.i += a; return s; }, { e: 0, i: 0 });
    var groups = U.groupBy(shown, function (t) { return t.date; });
    var opt = Forms.opt;
    return '<h1>תנועות</h1><div class="filters">' +
      '<input type="search" id="f-q" placeholder="חיפוש: תיאור, קטגוריה, סכום…" value="' + h(F.q) + '">' +
      '<div class="filter-row"><select id="f-period">' + opt('month', 'החודש', F.period) + opt('prev', 'החודש הקודם', F.period) + opt('30', '30 יום', F.period) +
      opt('year', 'השנה', F.period) + opt('all', 'הכול', F.period) + opt('custom', 'טווח…', F.period) + '</select>' +
      '<select id="f-type">' + opt('', 'כל הסוגים', F.type) + Object.keys(SCHEMA.ENUMS.txType).map(function (k) { return opt(k, SCHEMA.ENUMS.txType[k], F.type); }).join('') + '</select>' +
      '<select id="f-cat">' + opt('', 'כל הקטגוריות', F.cat) + App.cats().map(function (c) { return opt(c.id, c.name, F.cat); }).join('') + '</select>' +
      '<select id="f-acc">' + opt('', 'כל החשבונות', F.acc) + App.accounts(true).map(function (a) { return opt(a.id, a.name, F.acc); }).join('') + '</select>' +
      '<select id="f-user">' + opt('', 'כל המשתמשים', F.user) + Object.keys(people).map(function (p) { return opt(p, p, F.user); }).join('') + '</select>' +
      '<select id="f-status">' + opt('', 'כל הסטטוסים', F.status) + opt('done', 'בוצעה', F.status) + opt('pending', 'ממתינה', F.status) + opt('expected', 'צפויה', F.status) + opt('skipped', 'דולגה', F.status) + '</select>' +
      '<select id="f-flag">' + opt('', 'הכול', F.flag) + opt('essential', 'חיוניות', F.flag) + opt('flexible', 'גמישות', F.flag) + opt('fixed', 'קבועות', F.flag) + opt('excluded', 'מוחרגות', F.flag) + '</select></div>' +
      (F.period === 'custom' ? '<div class="filter-row"><input type="date" id="f-from" value="' + h(F.from) + '"><input type="date" id="f-to" value="' + h(F.to) + '"></div>' : '') +
      (F.tag ? '<div class="chips"><span class="chip on">תגית: ' + h(F.tag) + ' <button class="link" data-act="clearTag">✕</button></span></div>' : '') +
      '</div><div class="tx-summary">' + list.length + ' תנועות · הוצאות ' + money(-e.e) + ' · הכנסות ' + money(e.i) +
      '<span class="spacer"></span>' + (App.can('tx') ? '<button class="btn tiny ghost" data-act="selMode">' + (F.sel ? 'סיום בחירה' : 'בחירה מרובה') + '</button>' : '') + '</div>' +
      (F.sel ? '<div class="bulk"><span>' + Object.keys(F.sel).length + ' נבחרו</span><button class="btn tiny" data-act="bulk" data-op="all">בחר הכול</button>' +
        '<button class="btn tiny" data-act="bulk" data-op="cat">שנה קטגוריה</button><button class="btn tiny" data-act="bulk" data-op="dup">שכפל להיום</button>' +
        '<button class="btn tiny" data-act="bulk" data-op="excl">החרג/בטל החרגה</button><button class="btn tiny danger" data-act="bulk" data-op="del">מחק</button></div>' : '') +
      (shown.length ? Object.keys(groups).map(function (d) {
        var dayTotal = groups[d].reduce(function (s, t) { return s + (t.type === 'expense' ? -U.toAg(t.amount) : t.type === 'income' ? U.toAg(t.amount) : 0); }, 0);
        return '<div class="day-head"><span>' + U.DAYS[U.dayOfWeek(d)] + ' ' + U.fmtDate(d) + '</span>' + money(dayTotal, { sign: true }) + '</div>' + groups[d].map(txRow).join('');
      }).join('') + (list.length > 300 ? '<p class="muted center small">מוצגות 300 הראשונות. צמצם את הסינון.</p>' : '')
        : empty('אין תנועות בסינון הזה.'));
  }
  tx.mount = function (root) {
    var deb;
    function upd() {
      F.q = $('#f-q', root).value; F.period = $('#f-period', root).value; F.type = $('#f-type', root).value; F.cat = $('#f-cat', root).value;
      F.acc = $('#f-acc', root).value; F.user = $('#f-user', root).value; F.status = $('#f-status', root).value; F.flag = $('#f-flag', root).value;
      if ($('#f-from', root)) { F.from = $('#f-from', root).value; F.to = $('#f-to', root).value; }
      App.render();
      var q = $('#f-q'); if (q && document.activeElement !== q && F.q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    }
    $$('.filters select, .filters input[type=date]', root).forEach(function (s) { s.onchange = upd; });
    $('#f-q', root).oninput = function () { clearTimeout(deb); deb = setTimeout(upd, 300); };
    $$('.sel', root).forEach(function (c) { c.onclick = function (e) { e.stopPropagation(); if (c.checked) F.sel[c.dataset.id] = 1; else delete F.sel[c.dataset.id]; A.keepScroll = true; App.render(); }; });
  };

  // ==================================================================
  // קבועות וצפויות
  // ==================================================================
  function recurring() {
    var d = dash(), recs = CALC.live(App.data().recurring).sort(function (a, b) { return (a.type > b.type ? 1 : -1) || (a.name < b.name ? -1 : 1); });
    var up = d.upcoming.filter(function (e) { return e.date <= U.addDays(App.today(), 45); });
    var t = App.today();
    return '<h1>קבועות וצפויות</h1><div class="kpis card"><div><span>התחייבות חודשית קבועה</span>' + money(-d.fixedTotals.expense) + '</div><div><span>הכנסה חודשית קבועה</span>' + money(d.fixedTotals.income) + '</div></div>' +
      '<section class="card"><div class="card-head"><h3>צפויות ב־45 הימים הקרובים</h3></div>' + (up.length ? up.map(function (e) { return entryRow(e, true); }).join('') : '<p class="muted small">אין.</p>') +
      '<p class="hint">"בוצע" רושם את המופע כתנועה אמיתית. "סכום" משנה רק את המופע הזה. "דלג" מדלג עליו — התבנית לא נמחקת.</p></section>' +
      '<section class="card"><div class="card-head"><h3>תבניות</h3>' + (App.can('manage') ? '<span class="row-wrap"><button class="btn small ghost" data-act="go" data-r="recSuggest">הצעות מההיסטוריה</button><button class="btn small primary" data-act="newRecurring">+ קבועה</button></span>' : '') + '</div>' +
      (recs.length ? recs.map(function (r) {
        var next = CALC.occurrences(r, t, U.addDays(t, 400))[0];
        return '<button class="list-row" data-act="editRecurring" data-id="' + h(r.id) + '"><span><b>' + h(r.name) + '</b>' + (r.active === false ? ' <span class="tag">לא פעילה</span>' : '') +
          '<br><span class="muted small">' + h(SCHEMA.ENUMS.frequency[r.frequency] || '') + (r.interval > 1 ? ' ×' + r.interval : '') + (r.dayOfMonth ? ' · ביום ' + r.dayOfMonth : '') +
          ' · ' + h(App.accName(r.accountId)) + (next ? ' · הבא: ' + U.fmtDate(next) : '') + '</span></span>' +
          money((r.type === 'income' ? 1 : -1) * U.toAg(r.amount)) + '</button>';
      }).join('') : empty('אין עדיין קבועות. הוסף משכורת, שכר דירה, חשבונות ומנויים כדי שהתחזית תהיה מדויקת.')) + '</section>';
  }

  // ==================================================================
  // תחזית וצפי יתרה
  // ==================================================================
  var FC = { days: 30 };
  function forecast() {
    var data = App.data(), t = App.today();
    var p = App.memo('proj' + FC.days, function () { return CALC.projection(data, t, FC.days); });
    var plan = dash().plan;
    var out = '<h1>תחזית וצפי יתרה</h1><div class="seg">' + [30, 90, 365].map(function (n) {
      return '<button class="seg-btn' + (FC.days === n ? ' on' : '') + '" data-act="fcDays" data-n="' + h(n) + '">' + n + ' יום</button>';
    }).join('') + '</div>';
    out += '<section class="card"><h3>פירוק עד ' + U.fmtDate(p.end) + '</h3><table class="breakdown">' + p.lines.map(function (l) {
      var total = l.label.indexOf('=') === 0;
      return '<tr class="' + (total ? 'total' : '') + '"><td>' + h(l.label) + (l.note ? '<div class="small muted">' + h(l.note) + '</div>' : '') + '</td><td>' + money(l.value) + '</td></tr>';
    }).join('') + '</table>' +
      '<div class="kpis three"><div><span>זהיר</span>' + money(p.range.cautious) + '</div><div><span>צפוי</span>' + money(p.range.expected) + '</div><div><span>אופטימי</span>' + money(p.range.optimistic) + '</div></div></section>';
    var asmF = CALC.assumptions(data, t);
    if (asmF.irregular.mode === 'fixed' && asmF.irregular.amount > 0) {
      var dNo = {}; Object.keys(data).forEach(function (k) { dNo[k] = data[k]; });
      dNo.settings = (data.settings || []).filter(function (r) { return r.key !== 'irregularMode'; }).concat([{ id: 'irregularMode', key: 'irregularMode', value: 'none' }]);
      var pNo = App.memo('projNo' + FC.days, function () { return CALC.projection(dNo, t, FC.days); });
      out += '<section class="card"><h3>שני תרחישים עד ' + U.fmtDate(p.end) + '</h3><div class="kpis"><div><span>בלי ' + h(asmF.irregular.label) + '</span>' + money(pNo.range.expected) + '</div>' +
        '<div><span>עם סכום זהיר (' + U.fmtAg(asmF.irregular.amount, { cents: false }) + ' לחודש)</span>' + money(p.range.expected) + '</div></div><p class="small muted">התחזית למטה היא התרחיש השני, לפי הבחירה שלך.</p></section>';
    } else out += '<p class="small muted">' + h(asmF.irregular.text) + (App.can('manage') ? ' <button class="link" data-act="irregularSetup">לבחור איך לספור</button>' : '') + '</p>';
    out += '<section class="card"><h3>יתרה יומית צפויה</h3>' + Charts.line({
      data: p.series, series: [{ key: 'known', label: 'ידוע בלבד', cls: 's2' }, { key: 'expected', label: 'צפוי', cls: 's1' }],
      band: { lo: 'cautious', hi: 'optimistic', label: 'טווח זהיר–אופטימי' },
      refLines: [{ value: 0, label: 'אפס' }].concat(dash().balances.floor ? [{ value: dash().balances.floor, label: 'יתרת ביטחון', cls: 'warn' }] : []),
      marks: [{ date: p.lowest.expected.date, value: p.lowest.expected.value, label: 'הנמוכה' }], height: 240
    }) +
      '<div class="kpis"><div><span>הנקודה הנמוכה ביותר</span>' + money(p.lowest.expected.value) + '<small>' + U.fmtDate(p.lowest.expected.date) + ' · בזהיר: ' + U.fmtAg(p.lowest.cautious.value) + '</small></div>' +
      '<div><span>כניסה לצמיחה בעו״ש</span><b>' + (p.start >= 0 ? 'כבר בצמיחה' : p.reachZero ? U.fmtDate(p.reachZero) : 'לא בטווח הזה') + '</b></div></div>' +
      '<p class="hint">' + h(p.basis) + '</p></section>';
    out += '<section class="card"><h3>יציאה מהחובה</h3><div class="kpis"><div><span>קצב נוכחי</span>' + money(plan.pace.value, { sign: true }) + '<small>לחודש</small></div>' +
      '<div><span>נדרש ליעד</span>' + money(plan.targetMonthly) + '<small>לחודש</small></div></div>' +
      '<div class="kpis"><div><span>צמיחה בקצב הנוכחי</span><b>' + (plan.debt <= 0 ? '—' : plan.paceZeroDate ? U.fmtDate(plan.paceZeroDate) : 'לא בקצב הזה') + '</b></div><div><span>צמיחה בקצב היעד</span><b>' + (plan.debt <= 0 ? '—' : plan.targetZeroDate ? U.fmtDate(plan.targetZeroDate) : '—') + '</b></div></div>' +
      Charts.line({ data: mergeDebt(plan), series: [{ key: 'debt', label: 'חובה בפועל', cls: 's3' }, { key: 'goal', label: 'קו היעד', cls: 's2' }], height: 170 }) +
      '<p class="hint">' + h(plan.explanation) + '</p></section>';
    out += whatIfCard();
    return out;
  }
  function mergeDebt(plan) {
    var m = {};
    plan.history.forEach(function (x) { m[x.date] = m[x.date] || { date: x.date }; m[x.date].debt = -x.debt; });
    plan.goalLine.forEach(function (x) { m[x.date] = m[x.date] || { date: x.date }; m[x.date].goal = -x.debt; });
    return Object.keys(m).sort().map(function (k) { return m[k]; });
  }
  function whatIfCard() {
    return '<section class="card"><h3>מה אם… (סימולציה בלי לרשום תנועה)</h3><form id="wi" class="form grid2">' +
      '<label class="field">סכום (₪)<input name="amount" inputmode="decimal" required placeholder="3600"></label>' +
      '<label class="field">תאריך<input type="date" name="date" value="' + App.today() + '"></label>' +
      '<label class="field">תשלומים<input type="number" name="inst" min="1" max="36" value="1"></label>' +
      '<label class="field">קטגוריה<select name="cat">' + Forms.catOptions('expense', '', true) + '</select></label>' +
      '<label class="field">ריבית/עמלת "קרדיט" כוללת (%)<input name="interest" inputmode="decimal" value="0"></label>' +
      '<button class="btn primary">חשב</button></form><div id="wires"></div></section>';
  }
  forecast.mount = function (root) {
    var f = $('#wi', root);
    f.onsubmit = function (e) {
      e.preventDefault();
      var w = CALC.whatIf(App.data(), App.today(), { amount: f.amount.value, date: f.date.value, installments: f.inst.value, categoryId: f.cat.value, totalInterestPct: f.interest.value }, FC.days);
      $('#wires', root).innerHTML = '<table class="breakdown"><tr><td>תשלום חודשי</td><td>' + U.fmtAg(w.monthly) + '</td></tr><tr><td>עלות כוללת</td><td>' + U.fmtAg(w.totalCost) + '</td></tr>' +
        '<tr><td>הנקודה הנמוכה</td><td>' + U.fmtAg(w.lowestBefore.value) + ' → <b>' + U.fmtAg(w.lowestAfter.value) + '</b> (' + U.fmtDate(w.lowestAfter.date) + ')</td></tr>' +
        '<tr><td>יתרה צפויה בעוד ' + FC.days + ' יום</td><td>' + U.fmtAg(w.endBefore) + ' → <b>' + U.fmtAg(w.endAfter) + '</b></td></tr>' +
        '<tr><td>כניסה לצמיחה (תחזית)</td><td>' + (w.zeroBefore ? U.fmtDate(w.zeroBefore) : '—') + ' → <b>' + (w.zeroAfter ? U.fmtDate(w.zeroAfter) : 'לא בטווח') + '</b></td></tr>' +
        '<tr><td>צמיחה בקצב הנוכחי</td><td>' + (w.paceZeroBefore ? U.fmtDate(w.paceZeroBefore) : '—') + ' → <b>' + (w.paceZeroAfter ? U.fmtDate(w.paceZeroAfter) : '—') + '</b></td></tr>' +
        '<tr><td>בטוח להוציא היום</td><td>' + U.fmtAg(w.safeTodayBefore) + ' → <b>' + U.fmtAg(w.safeTodayAfter) + '</b></td></tr></table><p class="hint">לא נרשמה שום תנועה.</p>';
    };
  };

  // ==================================================================
  // תקציבים (קצב מול תקציב)
  // ==================================================================
  function budgets() {
    var pace = CALC.budgetPace(App.data(), App.today());
    var byCat = {}; pace.items.forEach(function (x) { byCat[x.categoryId] = x; });
    var bud = {}; CALC.live(App.data().budgets).forEach(function (b) { bud[b.categoryId] = b; });
    return '<h1>תקציבים</h1><p class="muted small">' + U.fmtDate(pace.period.start) + '–' + U.fmtDate(pace.period.end) + ' · עברו ' + Math.round(pace.elapsedFrac * 100) + '% מהחודש. הקו האנכי = איפה "אמורים" להיות.</p>' +
      '<section class="card">' + App.cats('expense').map(function (c) {
        var x = byCat[c.id], b = bud[c.id];
        return '<div class="budget-row"><div class="row-between"><span>' + h((c.icon || '') + ' ' + c.name) + '</span>' +
          (App.can('manage') ? '<input class="budget-in" inputmode="decimal" data-cat="' + h(c.id) + '" data-bid="' + (b ? b.id : '') + '" value="' + (b ? h(b.monthlyAmount) : '') + '" placeholder="ללא" aria-label="תקציב ל' + h(c.name) + '">' : (b ? U.fmtAg(U.toAg(b.monthlyAmount)) : '')) + '</div>' +
          (x ? Charts.pace(x.used, x.elapsedFrac) + '<div class="small muted">' + U.fmtAg(x.spent) + ' מתוך ' + U.fmtAg(x.budget) + ' (' + Math.round(x.used * 100) + '%)' +
            (x.projected != null ? ' · בקצב הזה: ' + U.fmtAg(x.projected) : '') + (x.state === 'fast' ? ' · <span class="bad">מהר מהקצב</span>' : x.state === 'over' ? ' · <span class="bad">חריגה</span>' : x.state === 'warn' ? ' · <span class="warn-t">80%+</span>' : '') + '</div>' : '') + '</div>';
      }).join('') + '</section>';
  }
  budgets.mount = function (root) {
    $$('.budget-in', root).forEach(function (inp) {
      inp.onchange = function () {
        var v = inp.value.trim(), amount = v ? U.fromAg(U.toAg(v)) : 0;
        var rec = { categoryId: inp.dataset.cat, monthlyAmount: amount };
        if (inp.dataset.bid) rec.id = inp.dataset.bid;
        (amount ? Forms.save('budgets', rec) : inp.dataset.bid ? A.engine.remove('budgets', inp.dataset.bid) : Promise.resolve()).then(function () { App.toast('התקציב עודכן'); });
      };
    });
  };

  // ==================================================================
  // תיבת חריגים
  // ==================================================================
  function inbox() {
    var ex = CALC.exceptions(App.data(), App.today());
    var conf = A.engine.conflicts(), rej = A.engine.rejected();
    var out = '<h1>תיבת חריגים</h1><p class="muted small">לטיפול שבועי קצר: תנועות בלי קטגוריה, כפילויות חשודות, פער מול הבנק, קבועות שלא אושרו ובעיות סנכרון.</p>';
    if (conf.length || rej.length) out += '<section class="card warn"><b>סנכרון:</b> ' + (conf.length ? conf.length + ' קונפליקטים ' : '') + (rej.length ? rej.length + ' שינויים שנדחו' : '') +
      ' <button class="btn small" data-act="go" data-r="sync">לטיפול</button></section>';
    if (!ex.length && !conf.length && !rej.length) return out + empty('הכול נקי ✓');
    out += '<section class="card">' + ex.map(function (x) {
      var act = '';
      if (x.tx) act = '<button class="btn tiny" data-act="editTx" data-id="' + h(x.tx.id) + '">פתח</button>';
      if (x.kind === 'duplicate') act += '<button class="btn tiny ghost" data-act="notDup" data-id="' + h(x.tx.id) + '">לא כפילות</button>';
      if (x.kind === 'gap') act = '<button class="btn tiny" data-act="reconcile" data-id="' + h(x.recon.accountId) + '">התאמה מחדש</button><button class="btn tiny ghost" data-act="ignoreGap" data-id="' + h(x.recon.id) + '">התעלם</button>';
      if (x.kind === 'overdue') { var j = h(JSON.stringify({ recurringId: x.entry.recurringId, date: x.entry.date, amount: x.entry.amount })); act = '<button class="btn tiny" data-act="occ" data-mode="confirm" data-e="' + h(j) + '">בוצע</button><button class="btn tiny ghost" data-act="occ" data-mode="skip" data-e="' + h(j) + '">דלג</button>'; }
      var detail = x.tx ? U.fmtDate(x.tx.date) + ' · ' + U.fmtAg(U.toAg(x.tx.amount)) + (x.tx.description ? ' · ' + h(x.tx.description) : '') : '';
      return '<div class="inbox-row"><div><b>' + h(x.text) + '</b><div class="small muted">' + detail + '</div></div><div class="row-wrap">' + act + '</div></div>';
    }).join('') + '</section>';
    return out;
  }

  // ==================================================================
  // עוד / הגדרות
  // ==================================================================
  function more() {
    var items = [
      ['recurring', '🔁', 'קבועות וצפויות'], ['budgets', '📊', 'תקציבים וקצב הוצאה'], ['inbox', '📥', 'תיבת חריגים'],
      ['reports', '🧾', 'דוחות לפי סיווגים'], ['stats', '📈', 'סטטיסטיקה ודליפות'], ['installments', '🧮', 'מחשבון תשלומים'],
      ['import', '📂', 'ייבוא מהבנק / אשראי'], ['funds', '🏺', 'קופות להוצאות שנתיות'], ['rules', '🔖', 'כללי סיווג'],
      ['members', '👥', 'משק הבית והחברים'], ['accounts', '🏦', 'חשבונות והתאמה לבנק'], ['categories', '🏷️', 'קטגוריות'],
      ['settings', '⚙️', 'הגדרות חישוב ויעד'], ['data', '💾', 'ייצוא, גיבוי ונתוני דוגמה'], ['sync', '🔄', 'סנכרון וקונפליקטים'], ['help', '❓', 'מדריך קצר']
    ];
    return '<h1>עוד</h1><div class="menu-grid">' + items.map(function (i) {
      return '<button class="menu-item" data-act="go" data-r="' + h(i[0]) + '"><span>' + i[1] + '</span>' + h(i[2]) + '</button>';
    }).join('') + '</div><p class="muted small center">מחובר כ־' + h((Auth.user() || {}).email) + ' · ' + h(A.hh.roleHe || '') + ' · <button class="link" data-act="signOut">התנתקות</button></p>' +
      '<p class="muted small center">מכשיר: ' + h(A.meta.deviceName) + ' (' + h(A.meta.deviceId) + ')</p>';
  }

  function accountsScreen() {
    var b = CALC.balances(App.data(), App.today());
    return '<h1>חשבונות</h1>' + (App.can('manage') ? '<button class="btn primary" data-act="newAccount">+ חשבון</button>' : '') +
      '<section class="card">' + App.accounts(true).map(function (a) {
        return '<div class="list-row"><span><b>' + h((a.icon || '') + ' ' + a.name) + '</b> <span class="muted small">' + h(SCHEMA.ENUMS.accountType[a.type]) + (a.archived ? ' · בארכיון' : '') + '</span>' +
          '<br><span class="small muted">' + (a.creditLimit ? 'מסגרת ' + U.fmtAg(U.toAg(a.creditLimit)) + ' · ' : '') + (a.safetyBalance ? 'ביטחון ' + U.fmtAg(U.toAg(a.safetyBalance)) + ' · ' : '') + 'פתיחה ' + U.fmtDate(a.openingDate) + '</span></span>' +
          '<span class="col-end">' + money(b.byAccount[a.id] || 0) + '<span class="row-wrap">' + (App.can('tx') ? '<button class="btn tiny ghost" data-act="reconcile" data-id="' + h(a.id) + '">התאמה לבנק</button>' : '') +
          (App.can('manage') ? '<button class="btn tiny ghost" data-act="editAccount" data-id="' + h(a.id) + '">עריכה</button>' : '') + '</span></span></div>';
      }).join('') + '</section><p class="hint">התאמה לבנק: מזינים את היתרה האמיתית מהבנק, ורואים פער. שום נתון לא משתנה אוטומטית.</p>';
  }

  function categoriesScreen() {
    return '<h1>קטגוריות</h1>' + (App.can('manage') ? '<button class="btn primary" data-act="newCategory">+ קטגוריה</button>' : '') +
      ['expense', 'income'].map(function (k) {
        return '<section class="card"><h3>' + (k === 'expense' ? 'הוצאות' : 'הכנסות') + '</h3>' + CALC.live(App.data().categories).filter(function (c) { return c.kind === k; })
          .sort(function (a, b) { return (a.order || 0) - (b.order || 0); }).map(function (c) {
            return '<button class="list-row" data-act="editCategory" data-id="' + h(c.id) + '"><span>' + h((c.icon || '') + ' ' + c.name) + (c.archived ? ' <span class="tag">בארכיון</span>' : '') +
              (c.essentialDefault ? ' <span class="tag">חיונית</span>' : '') + '<br><span class="small muted">' + h((c.subcategories || []).join(' · ')) + '</span></span></button>';
          }).join('') + '</section>';
      }).join('');
  }

  function settingsScreen() {
    var s = App.settings(), ro = !App.can('manage');
    function row(k, type, extra) {
      var v = s[k];
      if (type === 'bool') return '<label class="check"><input type="checkbox" data-set="' + h(k) + '"' + (v ? ' checked' : '') + (ro ? ' disabled' : '') + '> ' + h(Forms.SETTING_LABELS[k]) + '</label>';
      if (type === 'select') return '<label class="field">' + h(Forms.SETTING_LABELS[k]) + '<select data-set="' + h(k) + '"' + (ro ? ' disabled' : '') + '>' + extra.map(function (o) { return Forms.opt(o[0], o[1], v); }).join('') + '</select></label>';
      if (type === 'list') return '<label class="field">' + h(Forms.SETTING_LABELS[k]) + '<input data-set="' + h(k) + '" data-type="list" value="' + h((v || []).join(', ')) + '"' + (ro ? ' disabled' : '') + (extra ? ' placeholder="' + h(extra) + '"' : '') + '></label>';
      return '<label class="field">' + h(Forms.SETTING_LABELS[k]) + '<input data-set="' + h(k) + '" data-type="' + h(type) + '" type="' + (type === 'date' ? 'date' : 'text') + '" ' + (type === 'num' ? 'inputmode="decimal"' : '') + ' value="' + h(v == null ? '' : v) + '"' + (ro ? ' disabled' : '') + '></label>';
    }
    return '<h1>הגדרות חישוב ויעד</h1>' + (ro ? '<p class="card info">רק מנהל יכול לשנות הגדרות.</p>' : '') +
      '<section class="card"><h3>יעד היציאה מהחובה</h3>' + row('goalMode', 'select', [['date', 'תאריך יעד'], ['surplus', 'עודף חודשי קבוע']]) + row('goalDate', 'date') + row('goalSurplus', 'num') +
      row('annualInterestRate', 'num') + row('monthlyBankFees', 'num') + row('savingsTarget', 'num') + row('goalStartDate', 'date') + row('goalStartDebt', 'num') + '</section>' +
      '<section class="card"><h3>"בטוח להוציא" ותקציב</h3>' +
      row('safeMethod', 'select', [['spec', 'לפי האפיון: יתרה + הכנסות − קבועות − הפרשה − ביטחון'], ['flow', 'תזרים: דורש רק את ההפרשה החודשית, לא את כל המינוס בבת אחת']]) +
      '<p class="hint">בשיטת האפיון, כשהמינוס גדול מהעודף של חודש אחד, "בטוח להוציא" יהיה 0 עד שהמינוס יכוסה. שיטת התזרים מחלקת את היציאה מהמינוס לפי היעד החודשי.</p>' +
      row('safePeriod', 'select', [['month', 'עד סוף החודש התקציבי'], ['nextIncome', 'עד ההכנסה הצפויה הבאה']]) +
      row('budgetMonthStartDay', 'num') + '<p class="hint">1 = חודש קלנדרי. בדרך כלל: יום המשכורת. <button type="button" class="link" data-act="periodSetup">תצוגה מקדימה עם תאריכים אמיתיים</button></p>' +
      '<p class="hint"><b>הכנסות לא סדירות</b> (למשל העברות ממשפחה): ' + h(CALC.assumptions(App.data(), App.today()).irregular.text) + ' <button type="button" class="link" data-act="irregularSetup">לבחור איך לספור</button></p>' +
      row('weeklyFlexBudget', 'num') + row('weeklyRollover', 'bool') + row('budgetWarnPct', 'num') + '</section>' +
      '<section class="card"><h3>התראות ובקרה</h3>' + row('impactThreshold', 'num') + row('largeChargeThreshold', 'num') + row('largeChargeDays', 'num') + row('noEntryDays', 'num') +
      row('nearLimitPct', 'num') + row('dupWindowMinutes', 'num') + row('priceChangePct', 'num') + '</section>' +
      '<section class="card"><h3>תחזית סטטיסטית</h3>' + row('statsMonths', 'num') + row('excludedMonths', 'list', '2026-08, 2026-09') + row('bigOneOffThreshold', 'num') + '</section>' +
      '<section class="card"><h3>כפתורי קיצור בהוספה מהירה</h3><div id="shortcuts">' + shortcutsEditor(s) + '</div></section>' +
      '<section class="card"><h3>תצוגה (במכשיר הזה)</h3><div class="seg">' + [['auto', 'אוטומטי'], ['light', 'בהיר'], ['dark', 'כהה']].map(function (x) {
        return '<button class="seg-btn' + ((A.meta.theme || 'auto') === x[0] ? ' on' : '') + '" data-act="theme" data-t="' + h(x[0]) + '">' + x[1] + '</button>';
      }).join('') + '</div></section>';
  }
  function shortcutsEditor(s) {
    var list = (s.shortcuts || []).concat([{}]);
    return list.map(function (x, i) {
      return '<div class="short-row" data-i="' + h(i) + '"><input data-sk="label" placeholder="שם (למשל סופר)" value="' + h(x.label || '') + '"><input data-sk="amount" inputmode="decimal" placeholder="סכום" value="' + h(x.amount || '') + '">' +
        '<select data-sk="categoryId">' + Forms.catOptions('expense', x.categoryId, true) + '</select></div>';
    }).join('') + (App.can('manage') ? '<button class="btn small" data-act="saveShortcuts">שמור קיצורים</button>' : '');
  }
  settingsScreen.mount = function (root) {
    $$('[data-set]', root).forEach(function (el) {
      el.onchange = function () {
        var k = el.dataset.set, t = el.dataset.type, v;
        if (el.type === 'checkbox') v = el.checked;
        else if (t === 'num') v = el.value === '' ? null : U.fromAg(U.toAg(el.value));
        else if (t === 'list') v = el.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
        else v = el.value || null;
        var pairs = [[k, v]];
        if (k === 'goalDate' || k === 'goalSurplus' || k === 'goalMode') { pairs.push(['goalStartDate', App.today()], ['goalStartDebt', U.fromAg(dash().plan.debt)]); }
        Forms.setSettings(pairs).then(function () { App.toast('נשמר'); });
      };
    });
  };

  // ==================================================================
  // נתונים: ייצוא, שחזור, דוגמה, גיבוי
  // ==================================================================
  function dataScreen() {
    var mgr = App.can('manage');
    return '<h1>ייצוא, גיבוי ונתוני דוגמה</h1>' +
      '<section class="card"><h3>ייצוא</h3><p class="small">הנתונים שלך — תמיד אפשר להוציא אותם. הגיבוי המלא מוצפן בסיסמה שתבחר; קובץ CSV לאקסל אינו מוצפן.</p><div class="row-wrap">' +
      '<button class="btn primary" data-act="exportJson">גיבוי מלא מוצפן</button><button class="btn" data-act="exportCsv">תנועות ל־CSV (לא מוצפן)</button></div></section>' +
      (mgr ? '<section class="card"><h3>גיבוי בגיליון</h3><p class="small">גיבוי אוטומטי נוצר כל שבוע בתיקייה "מאזן — גיבויים" ב־Drive של הבעלים (12 אחרונים נשמרים).</p>' +
        '<button class="btn" data-act="backupNow">צור גיבוי עכשיו</button></section>' +
        '<section class="card"><h3>שחזור מגיבוי</h3><p class="small">לפני השחזור: בדיקת הקובץ, תצוגה של מה חדש ומה יידרס, גיבוי אוטומטי של הגיליון, ואישור מפורש. רשומות שלא בקובץ לא נמחקות. השחזור נרשם ביומן.</p>' +
        '<input type="file" id="restoreFile" accept=".json,application/json"></section>' +
        '<section class="card"><h3>נתוני דוגמה</h3><div class="row-wrap"><button class="btn" data-act="loadSample">טען נתוני דוגמה</button><button class="btn danger ghost" data-act="deleteSample">מחק את כל נתוני הדוגמה</button></div></section>' : '');
  }
  dataScreen.mount = function (root) {
    var inp = $('#restoreFile', root);
    if (inp) inp.onchange = function () {
      var file = inp.files[0]; if (!file) return;
      if (file.size > 50 * 1024 * 1024) { App.toast('הקובץ גדול מדי', null, null, 'bad'); return; }
      file.text().then(function (txt) {
        var obj; try { obj = JSON.parse(txt); } catch (e) { throw new Error('הקובץ אינו JSON תקין'); }
        if (BackupCrypto.isEncrypted(obj)) return askPassword('פענוח הגיבוי', false).then(function (pw) { return pw && BackupCrypto.decrypt(obj, pw); });
        return obj;
      }).then(function (dump) { if (dump) restorePreview(dump); }).catch(function (e) { App.toast(e.message, null, null, 'bad'); }).then(function () { inp.value = ''; });
    };
  };

  /** בקשת סיסמה. confirm=true — פעמיים + אזהרה שאין שחזור לסיסמה */
  function askPassword(title, confirm) {
    return new Promise(function (resolve) {
      App.openSheet('<form id="pwf" class="form"><label class="field">סיסמה<input type="password" name="p1" autocomplete="new-password" minlength="' + (confirm ? 8 : 1) + '" required></label>' +
        (confirm ? '<label class="field">שוב<input type="password" name="p2" autocomplete="new-password" required></label><p class="hint">לפחות 8 תווים. אין דרך לשחזר סיסמה שנשכחה — בלעדיה אי אפשר לפתוח את הקובץ.</p>' : '') +
        '<p id="pwerr" class="bad small"></p><div class="row-btns"><button class="btn primary">המשך</button><button type="button" class="btn ghost" data-close>ביטול</button></div></form>', {
        title: title, onMount: function (w) {
          var f = $('#pwf', w);
          $$('[data-close]', w).forEach(function (b) { b.onclick = function () { App.closeSheet(); resolve(null); }; });
          f.onsubmit = function (e) {
            e.preventDefault();
            if (confirm && f.p1.value !== f.p2.value) { $('#pwerr', w).textContent = 'הסיסמאות לא זהות'; return; }
            var v = f.p1.value; App.closeSheet(); resolve(v);
          };
        }
      });
    });
  }

  function restorePreview(dump) {
    var v = RESTORE.validateDump(dump);
    if (!v.ok) { App.toast(v.error, null, null, 'bad'); return; }
    var cur = {}; SCHEMA.ENTITY_NAMES.forEach(function (e) { cur[e] = A.engine.list(e, true); });
    var p = RESTORE.plan(v.data, cur);
    var rows = SCHEMA.ENTITY_NAMES.filter(function (e) { var x = p.entities[e]; return x.add.length || x.differ.length || x.same.length; }).map(function (e) {
      var x = p.entities[e];
      return '<tr><td>' + h(SCHEMA.ENTITIES[e].title) + '</td><td>' + x.add.length + '</td><td>' + x.differ.length + '</td><td>' + x.same.length + '</td></tr>';
    }).join('');
    var samples = [];
    SCHEMA.ENTITY_NAMES.forEach(function (e) {
      p.entities[e].differ.slice(0, 5).forEach(function (d) {
        var lbl = d.current.description || d.current.name || d.current.key || d.rec.id;
        samples.push('<div class="small"><b>' + h(SCHEMA.ENTITIES[e].title) + ' · ' + h(lbl) + '</b>: ' + d.fields.map(function (k) {
          var f = SCHEMA.ENTITIES[e].fields.filter(function (x) { return x.key === k; })[0];
          return h(f ? f.he : k) + ' ' + h(fmtVal(d.current[k])) + ' ← ' + h(fmtVal(d.rec[k]));
        }).join(' · ') + '</div>');
      });
    });
    App.openSheet('<p class="small">גיבוי מ־' + h(U.fmtDateTime(v.exportedAt)) + (v.household ? ' · "' + h(v.household) + '"' : '') + ' · ' + v.total + ' רשומות' + (v.skipped ? ' · ' + v.skipped + ' רשומות לא תקינות דולגו' : '') + '</p>' +
      '<table class="rep small"><thead><tr><th></th><th>חדשות</th><th>שונות (יידרסו?)</th><th>זהות</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      (samples.length ? '<details><summary class="small">דוגמאות למה שישתנה בדריסה</summary>' + samples.slice(0, 20).join('') + '</details>' : '') +
      '<form id="rsf" class="form"><label class="check"><input type="radio" name="mode" value="add" checked> להוסיף רק את החסרות (' + p.add + ') — בלי לדרוס כלום</label>' +
      '<label class="check"><input type="radio" name="mode" value="all"' + (p.differ ? '' : ' disabled') + '> להוסיף וגם לדרוס ' + p.differ + ' רשומות שונות בגרסה מהגיבוי</label>' +
      '<label class="check"><input type="checkbox" name="ack" required> הבנתי. לפני השחזור ייווצר גיבוי של הגיליון ב־Drive של הבעלים.</label>' +
      '<div class="row-btns"><button class="btn primary">שחזר</button><button type="button" class="btn ghost" data-close>ביטול</button></div></form>', {
      title: 'תצוגה מקדימה של השחזור', onMount: function (w) {
        $('#rsf', w).onsubmit = function (e) {
          e.preventDefault();
          var overwrite = this.mode.value === 'all';
          var ep = RESTORE.toEnginePlan(p, overwrite);
          if (!ep.add.length && !ep.overwrite.length) { App.closeSheet(); App.toast('אין מה לשחזר — הכול כבר קיים'); return; }
          var btn = $('button.btn.primary', w); btn.disabled = true; btn.textContent = 'מגבה…';
          App.hhApi({ action: 'backup' }).then(function (r) {
            if (!r.ok) throw new Error('הגיבוי לפני השחזור נכשל, ולכן לא שוחזר דבר: ' + HH.errText(r));
            return A.engine.restore(ep).then(function () { return App.sync(); }).then(function () {
              App.closeSheet(); App.toast('שוחזרו ' + (ep.add.length + ep.overwrite.length) + ' רשומות. גיבוי קודם: ' + r.backup.name);
            });
          }).catch(function (err) { btn.disabled = false; btn.textContent = 'שחזר'; App.toast(err.message, null, null, 'bad'); });
        };
      }
    });
  }

  function download(name, content, type) {
    var blob = new Blob([content], { type: type }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function csvCell(v) { v = v == null ? '' : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

  // ==================================================================
  // סנכרון וקונפליקטים
  // ==================================================================
  function syncScreen() {
    var st = A.engine.status(), conf = A.engine.conflicts(), rej = A.engine.rejected(), q = A.engine.queue();
    var out = '<h1>סנכרון</h1><section class="card"><div class="kpis"><div><span>מצב</span><b>' + h((App.STATUS_LABEL[st.state] || [st.state])[0]) + '</b></div><div><span>ממתינים לשליחה</span><b>' + q.length + '</b></div>' +
      '<div><span>סנכרון אחרון</span><b>' + (st.lastSync ? U.fmtDateTime(st.lastSync) : '—') + '</b></div></div>' +
      (st.error ? '<p class="bad small">' + h(st.error.message) + '</p>' : '') +
      '<div class="row-wrap"><button class="btn primary" data-act="syncNow">סנכרן עכשיו</button><button class="btn ghost" data-act="fullResync">סנכרון מלא מחדש</button>' +
      (st.state === 'auth' ? '<button class="btn" data-act="relogin">התחבר מחדש</button>' : '') + '</div>' +
      '<p class="hint">כל שינוי נשמר קודם במכשיר ונשלח כשיש חיבור. אותו שינוי לעולם לא נרשם פעמיים, גם אם נשלח שוב.</p>' +
      (function () { var sv = A.engine.server && A.engine.server(); return '<p class="small muted">גרסאות — אפליקציה: ' + h(SCHEMA.APP_VERSION) + ' · שרת: ' + h(sv ? sv.version : 'לא ידוע עדיין') + ' · מבנה הגיליון: ' + h(sv ? sv.schema : '—') + ' (האפליקציה מצפה ל־' + h(SCHEMA.SCHEMA_VERSION) + ')</p>' +
        '<p class="small muted">לבדיקות: מזהה משק הבית <code dir="ltr">' + h(A.hh.householdId) + '</code> · שרת <code dir="ltr">' + h(A.hh.serverUrl) + '</code></p>'; })() +
      '</section>' +
      '<section class="card"><h3>התראות במכשיר הזה (ניסוי)</h3><p class="small muted">ההתראה עצמה לא מכילה סכומים או תיאורים. המכשיר מבקש מהשרת של משק הבית מה להציג.</p><div id="pushbox"><p class="small muted">טוען…</p></div></section>';
    if (conf.length) out += '<section class="card warn"><h3>קונפליקטים — אותה רשומה נערכה בשני מכשירים</h3>' + conf.map(function (c, i) {
      var ent = SCHEMA.ENTITIES[c.entity], fields = ent.fields.filter(function (f) { return f.type !== 'display'; });
      var diffs = fields.filter(function (f) { return JSON.stringify(c.mine && c.mine[f.key]) !== JSON.stringify(c.server && c.server[f.key]); });
      return '<div class="conflict"><b>' + h(ent.title) + '</b>' + (c.server ? ' · נערך בשרת ע״י ' + h(c.server.updatedBy || '') + ' ב־' + U.fmtDateTime(c.server.updatedAt) : ' · נמחק בשרת') +
        '<table class="diff"><tr><th></th><th>שלי</th><th>בשרת</th></tr>' + diffs.map(function (f) {
          return '<tr><td>' + h(f.he) + '</td><td>' + h(fmtVal(c.mine && c.mine[f.key])) + '</td><td>' + h(fmtVal(c.server && c.server[f.key])) + '</td></tr>';
        }).join('') + '</table><div class="row-wrap"><button class="btn small primary" data-act="resolve" data-i="' + h(i) + '" data-c="mine">השאר את שלי</button>' +
        '<button class="btn small" data-act="resolve" data-i="' + h(i) + '" data-c="server">קח מהשרת</button></div></div>';
    }).join('') + '</section>';
    if (rej.length) out += '<section class="card"><h3>שינויים שנדחו בשרת</h3>' + rej.map(function (r) {
      return '<div class="small"><b>' + h(SCHEMA.ENTITIES[r.entity].title) + '</b>: ' + h(r.error) + ' (' + U.fmtDateTime(r.at) + ')</div>';
    }).join('') + '<button class="btn small ghost" data-act="dismissRejected">נקה</button></section>';
    return out;
  }
  syncScreen.mount = function (root) { if (typeof PushClient !== 'undefined') PushClient.renderBox($('#pushbox', root)); };
  function fmtVal(v) { if (v == null || v === '') return '—'; if (Array.isArray(v)) return v.join(', '); if (typeof v === 'boolean') return v ? 'כן' : 'לא'; return String(v); }

  // ==================================================================
  // מדריך קצר (הדרכה מובנית)
  // ==================================================================
  var TOUR = [
    ['➕ הוספה מהירה', 'לחיצה על הפלוס, סכום, קטגוריה — ושמירה. פחות מ־10 שניות. כפתורי קיצור אפשר להגדיר בהגדרות.'],
    ['💡 בטוח להוציא', 'כמה אפשר להוציא היום בלי לפגוע ביעד. לחיצה על הכרטיס מראה בדיוק איך זה חושב.'],
    ['🔁 קבועות', 'משכורת, שכר דירה, חשבונות ומנויים. כשהם יורדים — "✓ בוצע" (או "סכום" אם השתנה).'],
    ['📈 תחזית', 'היתרה הצפויה יום־יום, הנקודה הנמוכה, ומתי נכנסים לצמיחה. "מה אם" בודק קנייה לפני שעושים אותה.'],
    ['📥 חריגים', 'פעם בשבוע: תנועות בלי קטגוריה, כפילויות חשודות ופער מול הבנק.'],
    ['👥 חברים', 'מזמינים בן/בת זוג לפי מייל. הגישה רק דרך האפליקציה, והכול נרשם ביומן.'],
    ['🔄 סנכרון', 'עובד גם בלי אינטרנט. הכפתור למעלה מראה את המצב; לחיצה עליו מסנכרנת.']
  ];
  function help() {
    return '<h1>מדריך קצר</h1>' + TOUR.map(function (t) { return '<section class="card"><h3>' + h(t[0]) + '</h3><p>' + h(t[1]) + '</p></section>'; }).join('') +
      '<p class="hint">הנתונים נשמרים בגיליון Google של בעל משק הבית. אפשר לערוך גם ישירות בגיליון — כדי למחוק שורה, סמן "נמחק" ולא מוחקים את השורה.</p>';
  }
  function tour() {
    var i = 0;
    function show() {
      App.openSheet('<div class="tour"><h2>' + h(TOUR[i][0]) + '</h2><p>' + h(TOUR[i][1]) + '</p><div class="row-btns"><button class="btn primary" data-n>' + (i < TOUR.length - 1 ? 'הבא' : 'סיום') + '</button>' +
        '<button class="btn ghost" data-close>דלג</button></div><div class="dots">' + TOUR.map(function (_, j) { return '<span class="' + (j === i ? 'on' : '') + '"></span>'; }).join('') + '</div></div>', {
        onMount: function (w) { $('[data-n]', w).onclick = function () { App.closeSheet(); if (++i < TOUR.length) setTimeout(show, 200); }; }
      });
    }
    show();
  }

  // ==================================================================
  // פעולות
  // ==================================================================
  var actions = {
    fixedDone: function () {
      App.confirmBox('אין קבועות נוספות?', '<p>"בטוח להוציא" יחושב רק לפי הקבועות שכבר מוגדרות. הכנסה או חיוב קבוע שלא הוגדרו — לא ייספרו. אפשר להוסיף בכל זמן ב"קבועות".</p>', 'כן, להמשיך').then(function (ok) {
        if (ok) Forms.setSettings([['fixedReviewed', true]]).then(function () { App.syncSoon(); App.render(); });
      });
    },
    fixOrphans: function () {
      var ids = {}; App.accounts(true).forEach(function (a) { ids[a.id] = 1; });
      var list = CALC.live(App.data().transactions).filter(function (t) { return (t.accountId && !ids[t.accountId]) || (t.toAccountId && !ids[t.toAccountId]); });
      App.confirmBox('מחיקת תנועות יתומות', '<p>למחוק ' + list.length + ' תנועות שמשויכות לחשבון שכבר לא קיים? המחיקה נרשמת ביומן.</p>', 'מחק', { danger: true }).then(function (ok) {
        if (!ok) return;
        list.reduce(function (q, t) { return q.then(function () { return A.engine.remove('transactions', t.id); }); }, Promise.resolve()).then(function () { App.syncSoon(); App.toast('נמחקו ' + list.length); App.render(); });
      });
    },
    setSpecMethod: function () { Forms.setSettings([['safeMethod', 'spec']]).then(function () { App.syncSoon(); App.toast('עברנו לשיטה הרגילה. אפשר לחזור לתזרים בהגדרות.'); App.render(); }); },
    periodSetup: function () { Forms.periodSetup(); },
    irregularSetup: function () { App.closeSheet(true); Forms.irregularSetup(); },
    editTx: function (el) { var t = A.engine.get('transactions', el.dataset.id); if (t) Forms.quickAdd(t); },
    toggleSel: function (el) { if (F.sel[el.dataset.id]) delete F.sel[el.dataset.id]; else F.sel[el.dataset.id] = 1; A.keepScroll = true; App.render(); },
    selMode: function () { F.sel = F.sel ? null : {}; App.render(); },
    clearTag: function () { F.tag = ''; App.render(); },
    bulk: function (el) {
      var ids = Object.keys(F.sel), op = el.dataset.op;
      if (op === 'all') { filteredTx().forEach(function (t) { F.sel[t.id] = 1; }); return App.render(); }
      if (!ids.length) return App.toast('לא נבחרו תנועות');
      var p;
      if (op === 'del') p = App.confirmBox('מחיקה', '<p>למחוק ' + ids.length + ' תנועות?</p>', 'מחק', { danger: true }).then(function (ok) {
        if (!ok) return; return ids.reduce(function (q, id) { return q.then(function () { return A.engine.remove('transactions', id); }); }, Promise.resolve());
      });
      else if (op === 'dup') p = ids.reduce(function (q, id) {
        return q.then(function () { var t = JSON.parse(JSON.stringify(A.engine.get('transactions', id))); ['id', 'version', 'seq', 'createdAt', 'createdBy', 'recurringId', 'occurrenceDate'].forEach(function (k) { delete t[k]; }); t.date = App.today(); return A.engine.upsert('transactions', t); });
      }, Promise.resolve());
      else if (op === 'excl') p = ids.reduce(function (q, id) { return q.then(function () { var t = A.engine.get('transactions', id); return A.engine.upsert('transactions', { id: id, excludeStats: !t.excludeStats }); }); }, Promise.resolve());
      else if (op === 'cat') p = new Promise(function (resolve) {
        App.openSheet('<div class="chips wrap">' + App.cats().map(function (c) { return '<button class="chip" data-c="' + h(c.id) + '">' + h((c.icon || '') + ' ' + c.name) + '</button>'; }).join('') + '</div>', {
          title: 'קטגוריה ל־' + ids.length + ' תנועות', onMount: function (w) {
            $$('[data-c]', w).forEach(function (b) {
              b.onclick = function () {
                App.closeSheet();
                resolve(ids.reduce(function (q, id) { return q.then(function () { var t = A.engine.get('transactions', id); if (t.type === 'transfer') return; return A.engine.upsert('transactions', { id: id, categoryId: b.dataset.c }); }); }, Promise.resolve()));
              };
            });
          }
        });
      });
      Promise.resolve(p).then(function () { F.sel = {}; App.syncSoon(); App.render(); });
    },
    occ: function (el) { Forms.occurrence(JSON.parse(el.dataset.e), el.dataset.mode); },
    safeDetails: function () {
      var s = dash().safe;
      App.openSheet('<table class="breakdown">' + s.lines.map(function (l) { return '<tr class="' + (l[0].indexOf('=') === 0 ? 'total' : '') + '"><td>' + h(l[0]) + '</td><td>' + money(l[1]) + '</td></tr>'; }).join('') +
        '<tr><td>÷ ימים שנותרו</td><td>' + s.daysLeft + '</td></tr><tr class="total"><td>ליום</td><td>' + money(s.perDay) + '</td></tr>' +
        (s.spentToday ? '<tr><td>− הוצאות גמישות היום</td><td>' + money(-s.spentToday) + '</td></tr>' : '') + '</table>' +
        (s.shortfall ? '<div class="card warn">חסרים ' + U.fmtAg(s.shortfall) + ' כדי לעמוד בכל ההתחייבויות, בהפרשה וביתרת הביטחון עד ' + U.fmtDate(s.periodEnd) + '. לכן מוצג 0.</div>' : '') +
        (s.cardCharges.length ? '<p class="small">כולל חיובי אשראי: ' + s.cardCharges.map(function (c) { return h(c.account.name) + ' ' + U.fmtAg(c.amount) + ' ב־' + U.fmtDate(c.date); }).join(', ') + '</p>' : '') +
        (function () {
          var a = CALC.assumptions(App.data(), App.today());
          return '<div class="card"><h3>ההנחות</h3><p class="small"><b>תקופה:</b> ' + U.fmtDate(a.periodStart) + ' – ' + U.fmtDate(a.safeEnd) + '</p>' +
            '<p class="small"><b>הכנסות קבועות שנספרו:</b> ' + h(a.income.join(', ') || 'אין') + '</p><p class="small"><b>הוצאות קבועות שנספרו:</b> ' + h(a.fixed.join(', ') || 'אין') + '</p>' +
            '<p class="small"><b>' + (a.irregular.mode === 'fixed' && a.irregular.amount > 0 ? 'נספר' : 'לא נספר') + ':</b> ' + h(a.irregular.text) + (App.can('manage') ? ' <button class="link" data-act="irregularSetup">לבחור איך לספור</button>' : '') + '</p>' +
            '<p class="small muted">' + h(a.notCounted[a.notCounted.length - 1]) + '</p></div>';
        })() +
        '<p class="hint">שיטה: ' + (s.method === 'spec' ? 'לפי האפיון' : 'תזרים') + '. אפשר לשנות בהגדרות › "בטוח להוציא".</p>', { title: 'איך מחושב "בטוח להוציא"' });
    },
    allAlerts: function () { App.openSheet(dash().alerts.map(function (x) { return '<div class="alert ' + x.level + '">' + h(x.text) + '</div>'; }).join(''), { title: 'התראות' }); },
    fcDays: function (el) { FC.days = +el.dataset.n; App.render(); },
    newRecurring: function () { Forms.recurringForm(); },
    editRecurring: function (el) { Forms.recurringForm(A.engine.get('recurring', el.dataset.id)); },
    newAccount: function () { Forms.accountForm(); },
    editAccount: function (el) { Forms.accountForm(A.engine.get('accounts', el.dataset.id)); },
    newCategory: function () { Forms.categoryForm(); },
    editCategory: function (el) { Forms.categoryForm(A.engine.get('categories', el.dataset.id)); },
    notDup: function (el) { Forms.save('transactions', { id: el.dataset.id, notDuplicate: true }).then(function () { App.toast('סומן'); }); },
    ignoreGap: function (el) { Forms.save('reconciliations', { id: el.dataset.id, resolution: 'ignored' }); },
    theme: function (el) { A.meta.theme = el.dataset.t; App.saveMeta(); App.applyTheme(); App.render(); },
    saveShortcuts: function () {
      var list = [];
      $$('.short-row').forEach(function (r) {
        var o = {}; $$('[data-sk]', r).forEach(function (i) { o[i.dataset.sk] = i.value; });
        if (o.label && o.amount) list.push({ label: o.label, amount: U.fromAg(U.toAg(o.amount)), categoryId: o.categoryId || null });
      });
      Forms.setSettings([['shortcuts', list]]).then(function () { App.toast('נשמר'); App.render(); });
    },
    exportCsv: function () {
      App.confirmBox('קובץ לא מוצפן', '<p><b>קובץ ה־CSV לא מוצפן.</b> הוא מכיל את כל התנועות, הסכומים והתיאורים. כל מי שיקבל את הקובץ או יגיע למכשיר שבו הוא שמור — יוכל לקרוא אותו.</p>' +
        '<p class="small">לגיבוי, השתמש ב"גיבוי מלא מוצפן". אחרי השימוש בקובץ — מחק אותו מתיקיית ההורדות.</p>', 'הורד בכל זאת').then(function (ok) { if (ok) exportCsvNow(); });
    },
    exportJson: function () {
      askPassword('סיסמה לגיבוי המוצפן', true).then(function (pw) {
        if (!pw) return;
        var d = {}; SCHEMA.ENTITY_NAMES.forEach(function (e) { d[e] = A.engine.list(e, true); });
        return BackupCrypto.encrypt({ app: 'mazan', schemaVersion: SCHEMA.SCHEMA_VERSION, household: A.hh.name, exportedAt: new Date().toISOString(), data: d }, pw).then(function (txt) {
          download('מאזן-גיבוי-מוצפן-' + App.today() + '.json', txt, 'application/json');
          App.toast('הגיבוי המוצפן הורד. שמור את הסיסמה במקום בטוח.');
        });
      }).catch(function (e) { App.toast(e.message, null, null, 'bad'); });
    },
    backupNow: function () { App.hhApi({ action: 'backup' }).then(function (r) { App.toast(r.ok ? 'נוצר גיבוי: ' + r.backup.name : HH.errText(r), null, null, r.ok ? '' : 'bad'); }, function (e) { App.toast(e.message, null, null, 'bad'); }); },
    deleteSample: function () { App.confirmBox('מחיקת נתוני דוגמה', '<p>כל הרשומות שסומנו כדוגמה יימחקו (מחיקה רכה).</p>', 'מחק', { danger: true }).then(function (ok) { if (ok) Forms.deleteSample(); }); },
    fullResync: function () { App.sync({ full: true }).then(function () { App.toast('סונכרן מחדש'); App.render(); }); },
    relogin: function () { App.go('login'); },
    resolve: function (el) {
      var c = A.engine.conflicts()[+el.dataset.i];
      A.engine.resolveConflict(c.entity, c.id, el.dataset.c).then(function () { App.toast('הקונפליקט נפתר'); App.render(); });
    },
    dismissRejected: function () { A.engine.dismissRejected().then(App.render); }
  };


  function exportCsvNow() {
    var cols = ['תאריך', 'שעה', 'סוג', 'סכום', 'קטגוריה', 'תת־קטגוריה', 'חשבון', 'לחשבון', 'תיאור', 'סטטוס', 'חיונית', 'קבועה', 'תגיות', 'מי שילם', 'הוזן ע״י', 'מוחרגת', 'הערות'];
    var rows = CALC.live(App.data().transactions).sort(function (a, b) { return a.date < b.date ? -1 : 1; }).map(function (t) {
      return [U.fmtDate(t.date), t.time, SCHEMA.ENUMS.txType[t.type], t.amount, t.categoryId ? (App.catById(t.categoryId) || {}).name : '', t.subcategory, App.accName(t.accountId),
        t.toAccountId ? App.accName(t.toAccountId) : '', t.description, SCHEMA.ENUMS.status[t.status], t.essential ? 'כן' : '', t.fixed ? 'כן' : '', (t.tags || []).join(', '), t.paidBy, t.createdBy, t.excludeStats ? 'כן' : '', t.notes];
    });
    download('מאזן-תנועות-' + App.today() + '.csv', '\ufeff' + [cols].concat(rows).map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'), 'text/csv;charset=utf-8');
  }

  var S = {
    home: home, tx: tx, recurring: recurring, forecast: forecast, budgets: budgets, inbox: inbox, more: more,
    accounts: accountsScreen, categories: categoriesScreen, settings: settingsScreen, data: dataScreen, sync: syncScreen, help: help,
    login: HH.login, welcome: HH.welcome, newHousehold: HH.newHousehold, join: HH.join, members: HH.members, audit: HH.audit,
    firstSetup: Forms.firstSetup, actions: actions, tour: tour, F: F, filteredTx: filteredTx
  };
  return S;
})();
