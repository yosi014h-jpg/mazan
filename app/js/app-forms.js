/*
 * app-forms.js — טפסים: הוספה מהירה, עריכת תנועה, חשבונות, קטגוריות, קבועות, מופעים, התאמה לבנק,
 * הקמה ראשונה של משק בית ונתוני דוגמה.
 */
var Forms = (function () {
  'use strict';
  var h = App.h, $ = App.$, $$ = App.$$, A = App.A;

  function opt(v, label, cur) { return '<option value="' + h(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + h(label) + '</option>'; }
  function accOptions(cur, filter) { return App.accounts().filter(filter || function () { return true; }).map(function (a) { return opt(a.id, a.name, cur); }).join(''); }
  function catOptions(kind, cur, allowEmpty) { return (allowEmpty ? opt('', '— ללא —', cur) : '') + App.cats(kind).map(function (c) { return opt(c.id, (c.icon ? c.icon + ' ' : '') + c.name, cur); }).join(''); }
  /** ₪ בלי אגורות, כמו במסך הבית */
  function nisTxt(ag) { var n = Math.round(Math.abs(ag) / 100); return (ag < 0 ? '−' : '') + '₪' + n.toLocaleString('en-US'); }
  function num(v) { var n = U.parseAmount(v); return isFinite(n) ? n : null; }
  function amt2(v) { var n = U.toAg(v); return U.fromAg(n); }
  function save(entity, rec) {
    return A.engine.upsert(entity, rec).then(function (r) { App.syncSoon(); return r; });
  }

  // ==================================================================
  // הוספה מהירה / עריכת תנועה
  // ==================================================================
  function quickAdd(existing, preset) {
    if (!App.can('tx')) { App.toast('לתפקיד צופה אין הרשאה להוסיף תנועות'); return; }
    if (!App.accounts().length) { App.toast('קודם צריך להגדיר חשבון'); App.go('firstSetup'); return; }
    var st = App.settings();
    var t = existing ? JSON.parse(JSON.stringify(existing)) : {};
    var q = {
      id: t.id || null,
      type: t.type || (preset && preset.type) || 'expense',
      amount: t.amount != null ? String(t.amount) : (preset && preset.amount ? String(preset.amount) : ''),
      categoryId: t.categoryId || (preset && preset.categoryId) || null,
      accountId: t.accountId || (preset && preset.accountId) || A.meta.lastAccount || (App.accounts()[0] || {}).id,
      toAccountId: t.toAccountId || null,
      date: t.date || App.today(), time: t.time || U.nowTime(),
      description: t.description || (preset && preset.label) || '', notes: t.notes || '', subcategory: t.subcategory || '',
      status: t.status || 'done', essential: t.essential != null ? !!t.essential : null, fixed: !!t.fixed,
      installments: t.installments || 1, tags: (t.tags || []).join(', '), paidBy: t.paidBy || ((Auth.user() || {}).name || '').split(' ')[0],
      shared: !!t.shared, splitPercent: t.splitPercent != null ? t.splitPercent : 50, linkedId: t.linkedId || '', refundAsIncome: !!t.refundAsIncome,
      excludeStats: !!t.excludeStats, receiptUrl: t.receiptUrl || '', recurringId: t.recurringId || null, occurrenceDate: t.occurrenceDate || null,
      more: !!existing
    };
    if (A.meta.lastAccount && !accExists(q.accountId)) q.accountId = (App.accounts()[0] || {}).id;
    var wrap = App.openSheet('<div id="qa"></div>', { full: true, cls: 'qa-sheet' });
    var box = $('#qa', wrap);

    function accExists(id) { return !!App.accById(id); }
    function kindOf() { return q.type === 'income' ? 'income' : 'expense'; }
    function catChips() {
      var list = App.cats(kindOf()), recent = (A.meta.recentCats || []).filter(function (id) { return list.some(function (c) { return c.id === id; }); });
      var ordered = recent.map(function (id) { return list.filter(function (c) { return c.id === id; })[0]; }).concat(list.filter(function (c) { return recent.indexOf(c.id) < 0; }));
      // הקטגוריה שנבחרה תמיד גלויה (ראשונה), גם אם היא לא בשתי השורות הראשונות
      if (q.categoryId && !q.allCats) ordered = ordered.filter(function (c) { return c.id === q.categoryId; }).concat(ordered.filter(function (c) { return c.id !== q.categoryId; }));
      return ordered.map(function (c) {
        return '<button type="button" class="chip' + (q.categoryId === c.id ? ' on' : '') + '" data-cat="' + h(c.id) + '" aria-pressed="' + (q.categoryId === c.id) + '">' + Icons.forCategory(c) + '<span>' + h(c.name) + '</span></button>';
      }).join('');
    }
    function accChips(field, exclude) {
      return App.accounts().filter(function (a) { return a.id !== exclude; }).map(function (a) {
        return '<button type="button" class="chip acc' + (q[field] === a.id ? ' on' : '') + '" data-acc="' + h(a.id) + '" data-field="' + h(field) + '">' + h(a.name) + '</button>';
      }).join('');
    }
    function meName() { return ((Auth.user() || {}).name || '').split(' ')[0]; }
    function ctxLine() {
      var acc = App.accById(q.accountId), d = q.date === App.today() ? 'היום' : U.fmtDateShort(q.date);
      var who = !q.paidBy || q.paidBy === meName() ? 'אני' : q.paidBy;
      return [acc ? acc.name : 'בחר חשבון', d, who].join(' · ');
    }
    function draw() {
      var people = A.engine.people().length ? A.engine.people() : (st.people || []);
      var shortcuts = (st.shortcuts || []).filter(function (s) { return s && s.amount; });
      var TYPES = [['expense', 'הוצאה'], ['income', 'הכנסה'], ['transfer', 'העברה'], ['refund', 'החזר']];
      box.innerHTML =
        '<div class="sheet-head qa-head"><div class="qa-type" role="tablist" aria-label="סוג התנועה">' + TYPES.map(function (x) {
          return '<button type="button" role="tab" aria-selected="' + (q.type === x[0]) + '" class="' + (q.type === x[0] ? 'on' : '') + '" data-type="' + h(x[0]) + '">' + x[1] + '</button>';
        }).join('') + '</div><button type="button" class="icon-btn" data-qa-close data-close aria-label="סגירה">' + Icons.svg('plus', { cls: 'x45' }) + '</button></div>' +
        '<div class="qa-scroll">' +
        '<div class="qa-amount ' + q.type + '"><input id="qa-amt" inputmode="decimal" autocomplete="off" value="' + h(q.amount) + '" placeholder="0" aria-label="סכום בשקלים"><span class="cur">₪</span></div>' +
        '<div class="qa-ctx"><button type="button" data-ctx aria-label="חשבון, תאריך ומי שילם — לחיצה לשינוי">' + Icons.svg(q.type === 'transfer' ? 'transfer' : 'wallet') + '<span>' + h(ctxLine()) + '</span></button></div>' +
        '<div id="qa-impact"></div>' +
        (shortcuts.length && !existing ? '<div class="chips scroll">' + shortcuts.map(function (s, i) { return '<button type="button" class="chip short" data-short="' + h(i) + '">' + h(s.label) + ' ₪' + h(s.amount) + '</button>'; }).join('') + '</div>' : '') +
        (q.type === 'transfer' ? '<div class="lbl">מחשבון</div><div class="chips scroll">' + accChips('accountId') + '</div><div class="lbl">אל חשבון</div><div class="chips scroll">' + accChips('toAccountId', q.accountId) + '</div>' +
          '<p class="hint">תשלום לכרטיס אשראי או העברה לחיסכון — לא הוצאה ולא הכנסה.</p>'
          : q.type === 'refund' ? refundBlock()
          : '<div class="row-between"><span class="lbl">קטגוריה</span>' + (!q.allCats ? '<button type="button" class="link small" data-allcats hidden>כל הקטגוריות</button>' : '') + '</div>' +
            '<div class="qa-cats' + (q.allCats ? ' all' : '') + '" id="qa-cats">' + catChips() + '</div><div id="qa-suggest"></div>') +
        '<div class="qa-desc"><input id="qa-desc" value="' + h(q.description) + '" maxlength="120" placeholder="איפה? למשל סופר" aria-label="תיאור (לא חובה)"></div>' +
        '<div class="qa-more-link"><button type="button" class="link" data-more aria-expanded="' + !!q.more + '">' + (q.more ? 'פחות פרטים' : 'עוד פרטים') + Icons.svg('down', { size: 16 }) + '</button></div>' +
        (q.more ? moreFields(people) : '') +
        '</div>' +
        '<div class="qa-foot"><div class="keypad">' + ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map(function (k) { return '<button type="button" data-key="' + h(k) + '" aria-label="' + (k === '⌫' ? 'מחיקה' : k === '.' ? 'נקודה' : k) + '">' + k + '</button>'; }).join('') + '</div>' +
        '<div class="qa-save"><button type="button" class="btn primary big" data-save>' + (existing ? 'שמירת שינויים' : 'שמירה') + '</button>' +
        (existing ? (App.can('manage') && !existing.recurringId && (existing.type === 'income' || existing.type === 'expense') ? '<button type="button" class="btn ghost" data-mkrec>להפוך לקבועה</button>' : '') +
          '<button type="button" class="btn ghost" data-dup>שכפול</button><button type="button" class="btn danger ghost" data-del>מחיקה</button>' : '') + '</div></div>';
      bind();
      var cats = $('#qa-cats', box), all = $('[data-allcats]', box);
      if (cats && all && cats.scrollHeight > cats.clientHeight + 2) all.hidden = false;
      showSuggest(); impactSoon();
    }
    // הצעת קטגוריה לפי התיאור — מוצגת כהצעה, לא נבחרת בשקט
    function showSuggest() {
      var el = $('#qa-suggest', box); if (!el) return;
      var sg = q.description && !q.id ? INSIGHTS.suggestCategory(q.description, App.data()) : null;
      if (!sg || sg.categoryId === q.categoryId || !App.catById(sg.categoryId)) { el.innerHTML = ''; return; }
      q.suggested = sg.categoryId;
      el.innerHTML = '<div class="qa-suggest"><span class="muted">הצעה:</span><button type="button" class="chip" data-sugg="' + h(sg.categoryId) + '">' + h(App.catName(sg.categoryId)) + '</button></div>';
      $('[data-sugg]', el).onclick = function () { readMore(); q.categoryId = sg.categoryId; q.subcategory = sg.subcategory || q.subcategory; q.essential = null; draw(); };
    }
    // השפעה לפני שמירה: מהחישובים הקיימים (expenseImpact ו"בטוח להוציא" על הנתונים עם ההוצאה הזו) — מידע, לא חסימה
    var impT = null;
    function impactSoon() { clearTimeout(impT); impT = setTimeout(impact, 220); }
    function impact() {
      var el = $('#qa-impact', box); if (!el) return;
      var ag = U.toAg(q.amount || 0);
      if (q.type !== 'expense' || q.id || !(ag > 0) || q.status !== 'done' || !q.accountId) { el.innerHTML = ''; return; }
      var d = App.data(), today = App.today();
      if (!CALC.readiness(d, today).ok) { el.innerHTML = ''; return; } // בלי נתונים מלאים לא מציגים השפעה מספרית
      var safeNow = CALC.safeToSpend(d, today).today;
      if (ag < U.toAg(st.impactThreshold) && ag <= safeNow) { el.innerHTML = ''; return; }
      var preview = { id: '__preview', date: q.date, time: q.time, type: 'expense', amount: U.fromAg(ag), accountId: q.accountId, categoryId: q.categoryId, status: 'done', essential: isEssential(), fixed: !!q.fixed };
      var d2 = {}; Object.keys(d).forEach(function (k) { d2[k] = d[k]; }); d2.transactions = d.transactions.concat([preview]);
      var after = CALC.safeToSpend(d2, today).today, imp = CALC.expenseImpact(d, today, ag, q.categoryId);
      var parts = ['אחרי ההוצאה יישאר בטוח להוציא היום ' + nisTxt(after) + '.'];
      if (imp.delayDays) parts.push('זה דוחה את הצמיחה בכ־' + imp.delayDays + ' ימים.');
      if (imp.budgetOver) parts.push('עובר את תקציב הקטגוריה ב־' + nisTxt(imp.budgetOver) + '.');
      el.innerHTML = '<div class="qa-impact" role="status">' + Icons.svg('info') + '<span>' + h(parts.join(' ')) + '</span></div>';
    }
    function isEssential() {
      if (q.essential != null) return q.essential;
      var c = App.catById(q.categoryId); return !!(c && c.essentialDefault);
    }
    function statusLabel(s) { return SCHEMA.ENUMS.status[s] || s; }
    function refundBlock() {
      var recentExp = CALC.live(App.data().transactions).filter(function (t) { return t.type === 'expense' && t.status === 'done'; })
        .sort(function (a, b) { return a.date < b.date ? 1 : -1; }).slice(0, 40);
      return '<label class="field">החזר על ההוצאה<select id="qa-link">' + opt('', '— בחר הוצאה מקורית —', q.linkedId) + recentExp.map(function (t) {
        return opt(t.id, U.fmtDate(t.date) + ' · ' + (t.description || App.catName(t.categoryId)) + ' · ' + U.fmtAg(U.toAg(t.amount)), q.linkedId);
      }).join('') + '</select></label><label class="check"><input type="checkbox" id="qa-rai"' + (q.refundAsIncome ? ' checked' : '') + '> לספור כהכנסה (ולא כהקטנת ההוצאה)</label>' +
        (!q.linkedId ? '<div class="lbl">קטגוריה (אם אין הוצאה מקורית)</div><div class="chips wrap">' + catChips() + '</div>' : '');
    }
    function moreFields(people) {
      var cat = App.catById(q.categoryId), subs = cat && cat.subcategories || [];
      return (q.type !== 'transfer' ? '<div class="lbl">' + (q.type === 'income' || q.type === 'refund' ? 'לחשבון' : 'שולם מ') + '</div><div class="chips scroll">' + accChips('accountId') + '</div>' : '') +
        '<div class="grid2">' +
        '<label class="field">תאריך<input type="date" id="qa-date" value="' + h(q.date) + '"></label>' +
        '<label class="field">שעה<input type="time" id="qa-time" value="' + h(q.time) + '"></label>' +
        (q.type !== 'transfer' ? '<label class="field">תת־קטגוריה<input id="qa-sub" list="qa-subs" value="' + h(q.subcategory) + '"><datalist id="qa-subs">' + subs.map(function (s) { return '<option value="' + h(s) + '">'; }).join('') + '</datalist></label>' : '') +
        '<label class="field">סטטוס<select id="qa-status">' + opt('done', 'בוצעה', q.status) + opt('pending', 'ממתינה', q.status) + opt('expected', 'צפויה', q.status) + '</select></label>' +
        (q.type === 'expense' ? '<label class="check"><input type="checkbox" id="qa-ess"' + (isEssential() ? ' checked' : '') + '> חיונית (לא גמישה)</label>' +
          '<label class="check"><input type="checkbox" id="qa-fixed"' + (q.fixed ? ' checked' : '') + '> קבועה</label>' +
          '<label class="field">מספר תשלומים<input type="number" id="qa-inst" min="1" max="60" value="' + h(q.installments) + '"></label>' : '') +
        '<label class="field full">תגיות (מופרדות בפסיק)<input id="qa-tags" value="' + h(q.tags) + '" placeholder="למשל: חופשה, שיפוץ"></label>' +
        '<label class="field">מי שילם<input id="qa-paid" list="qa-people" value="' + h(q.paidBy) + '"><datalist id="qa-people">' + people.map(function (p) { return '<option value="' + h(p) + '">'; }).join('') + '</datalist></label>' +
        (q.type === 'expense' ? '<label class="check"><input type="checkbox" id="qa-shared"' + (q.shared ? ' checked' : '') + '> הוצאה משותפת</label>' +
          '<label class="field">% חלק המשלם<input type="number" id="qa-split" min="0" max="100" value="' + h(q.splitPercent) + '"></label>' : '') +
        '<label class="check full"><input type="checkbox" id="qa-excl"' + (q.excludeStats ? ' checked' : '') + '> להחריג מהתחזית ומהממוצעים (נשאר במאזן) — למשל הוצאת עבודה שתוחזר</label>' +
        '<label class="field full">קישור לקבלה (Drive)<input id="qa-rcpt" dir="ltr" value="' + h(q.receiptUrl) + '" placeholder="https://drive.google.com/…"></label>' +
        '<label class="field full">הערות<textarea id="qa-notes" rows="2">' + h(q.notes) + '</textarea></label></div>';
    }
    function readMore() {
      function v(id) { var el = $('#' + id, box); return el ? (el.type === 'checkbox' ? el.checked : el.value) : undefined; }
      var x;
      if ((x = v('qa-amt')) !== undefined) q.amount = x;
      if ((x = v('qa-date')) !== undefined) q.date = x;
      if ((x = v('qa-time')) !== undefined) q.time = x;
      if ((x = v('qa-desc')) !== undefined) q.description = x;
      if ((x = v('qa-sub')) !== undefined) q.subcategory = x;
      if ((x = v('qa-status')) !== undefined) q.status = x;
      if ((x = v('qa-ess')) !== undefined) q.essential = x;
      if ((x = v('qa-fixed')) !== undefined) q.fixed = x;
      if ((x = v('qa-inst')) !== undefined) q.installments = Math.max(1, +x || 1);
      if ((x = v('qa-tags')) !== undefined) q.tags = x;
      if ((x = v('qa-paid')) !== undefined) q.paidBy = x;
      if ((x = v('qa-shared')) !== undefined) q.shared = x;
      if ((x = v('qa-split')) !== undefined) q.splitPercent = +x;
      if ((x = v('qa-excl')) !== undefined) q.excludeStats = x;
      if ((x = v('qa-rcpt')) !== undefined) q.receiptUrl = x;
      if ((x = v('qa-notes')) !== undefined) q.notes = x;
      if ((x = v('qa-link')) !== undefined) q.linkedId = x;
      if ((x = v('qa-rai')) !== undefined) q.refundAsIncome = x;
    }
    function bind() {
      var amt = $('#qa-amt', box);
      if (!existing && !q.more && !document.documentElement.classList.contains('touch')) amt.focus();
      else if (document.documentElement.classList.contains('touch')) amt.setAttribute('inputmode', 'none');
      $$('[data-type]', box).forEach(function (b) { b.onclick = function () { readMore(); q.type = b.dataset.type; q.categoryId = null; draw(); }; });
      $$('[data-cat]', box).forEach(function (b) { b.onclick = function () { readMore(); q.categoryId = b.dataset.cat; q.essential = null; draw(); }; });
      $$('[data-acc]', box).forEach(function (b) { b.onclick = function () { readMore(); q[b.dataset.field] = b.dataset.acc; if (q.toAccountId === q.accountId) q.toAccountId = null; draw(); }; });
      $$('[data-short]', box).forEach(function (b) {
        b.onclick = function () { var s = (st.shortcuts || [])[+b.dataset.short]; q.amount = String(s.amount); if (s.categoryId) q.categoryId = s.categoryId; if (s.accountId) q.accountId = s.accountId; q.description = s.label; draw(); };
      });
      $('[data-more]', box).onclick = function () { readMore(); q.more = !q.more; draw(); };
      $('[data-ctx]', box).onclick = function () { readMore(); q.more = true; draw(); var m = $('.qa-more-link', box); if (m) m.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
      $('[data-qa-close]', box).onclick = function () { App.closeSheet(); };
      var allc = $('[data-allcats]', box); if (allc) allc.onclick = function () { readMore(); q.allCats = true; draw(); };
      $$('[data-key]', box).forEach(function (b) {
        b.onclick = function () {
          var k = b.dataset.key, s = amt.value;
          if (k === '⌫') s = s.slice(0, -1);
          else if (k === '.') { if (s.indexOf('.') < 0) s = (s || '0') + '.'; }
          else if (!/\.\d\d$/.test(s)) s = s === '0' ? k : s + k;
          amt.value = s; q.amount = s; impactSoon();
        };
      });
      amt.oninput = function () { amt.value = amt.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').replace(/(\.\d\d)\d+$/, '$1'); q.amount = amt.value; impactSoon(); };
      amt.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); $('[data-save]', box).click(); } };
      $('[data-save]', box).onclick = function () { readMore(); trySave(); };
      var dEl = $('#qa-desc', box), sgT = null;
      if (dEl && !q.id) dEl.oninput = function () { q.description = dEl.value; clearTimeout(sgT); sgT = setTimeout(showSuggest, 300); };
      var dup = $('[data-dup]', box);
      if (dup) dup.onclick = function () {
        readMore();
        var c = buildTx(); if (!c) return;
        delete c.id; c.date = App.today(); c.time = U.nowTime(); c.recurringId = null; c.occurrenceDate = null;
        save('transactions', c).then(function () { App.closeSheet(); App.toast('שוכפל לתאריך היום'); });
      };
      var mk = $('[data-mkrec]', box);
      if (mk) mk.onclick = function () {
        readMore();
        var c = buildTx(); if (!c) return;
        App.closeSheet();
        setTimeout(function () { // אחרי סגירת חלון התנועה
        // מציעים קבועה חודשית מהתנועה: אותו סכום, חשבון וקטגוריה, באותו יום בחודש, החל מהחודש הבא. נשמרת רק באישור בטופס.
        recurringForm({ name: c.description || App.catName(c.categoryId) || (c.type === 'income' ? 'הכנסה קבועה' : 'הוצאה קבועה'), type: c.type, amount: c.amount, estimated: false,
          frequency: 'monthly', interval: 1, dayOfMonth: +c.date.slice(8, 10), startDate: U.addMonths(c.date, 1), accountId: c.accountId, categoryId: c.categoryId || null,
          essential: c.type === 'expense' ? !!c.essential : true, active: true });
        }, 250);
      };
      var del = $('[data-del]', box);
      if (del) del.onclick = function () {
        App.confirmBox('מחיקת תנועה', '<p>למחוק את התנועה? המחיקה נרשמת ביומן ואפשר לשחזר מגיבוי.</p>', 'מחק', { danger: true }).then(function (ok) {
          if (!ok) return;
          A.engine.remove('transactions', q.id).then(function () { App.syncSoon(); App.closeSheet(); App.toast('נמחקה'); });
        });
      };
    }
    function buildTx() {
      var amount = num(q.amount);
      if (!amount || amount <= 0) { App.toast('הזן סכום', null, null, 'bad'); return null; }
      if (Math.abs(U.toAg(q.amount) / 100 - amount) > 0.001 && /\.\d{3,}/.test(q.amount)) { App.toast('עד שתי ספרות אחרי הנקודה', null, null, 'bad'); return null; }
      if (!q.accountId) { App.toast('בחר חשבון', null, null, 'bad'); return null; }
      if (q.type === 'transfer' && (!q.toAccountId || q.toAccountId === q.accountId)) { App.toast('בחר חשבון יעד אחר', null, null, 'bad'); return null; }
      if ((q.type === 'expense' || q.type === 'income' || (q.type === 'refund' && !q.linkedId)) && !q.categoryId) { App.toast('בחר קטגוריה', null, null, 'bad'); return null; }
      var r = {
        date: q.date, time: q.time, type: q.type, amount: amt2(q.amount), accountId: q.accountId,
        toAccountId: q.type === 'transfer' ? q.toAccountId : null,
        categoryId: q.type === 'transfer' ? null : q.categoryId, subcategory: q.subcategory || null,
        description: q.description.trim(), notes: q.notes.trim() || null, status: q.status,
        essential: q.type === 'expense' ? isEssential() : false, fixed: q.type === 'expense' ? !!q.fixed : false,
        installments: q.type === 'expense' && q.installments > 1 ? q.installments : null,
        tags: q.tags.split(',').map(function (x) { return x.trim(); }).filter(Boolean),
        paidBy: q.paidBy || null, shared: q.type === 'expense' && q.shared, splitPercent: q.shared ? q.splitPercent : null,
        linkedId: q.type === 'refund' ? q.linkedId || null : null, refundAsIncome: q.type === 'refund' && q.refundAsIncome,
        excludeStats: q.excludeStats, receiptUrl: q.receiptUrl || null, recurringId: q.recurringId, occurrenceDate: q.occurrenceDate
      };
      if (q.id) r.id = q.id;
      return r;
    }
    function trySave() {
      var r = buildTx(); if (!r) return;
      var d = App.data();
      var checks = Promise.resolve(true);
      // אזהרת כפילות: תנועה דומה ממכשיר אחר בזמן קצר
      if (!q.id) {
        var sim = CALC.findSimilarRecent(r, d.transactions, new Date().toISOString(), st.dupWindowMinutes, A.meta.deviceId);
        if (sim.length) checks = checks.then(function () {
          var s0 = sim[0];
          return App.confirmBox('ייתכן שזו כפילות', '<p>' + h(s0.createdBy || 'מישהו') + ' הזין לפני ' + Math.max(1, Math.round((Date.now() - new Date(s0.createdAt)) / 60000)) +
            ' דקות תנועה זהה: ' + U.fmtAg(U.toAg(s0.amount)) + ' · ' + h(App.catName(s0.categoryId)) + (s0.description ? ' · ' + h(s0.description) : '') + '.</p><p>לשמור בכל זאת?</p>', 'שמור בכל זאת', { cancelLabel: 'לא, זו אותה הוצאה' });
        });
      }
      // ההשפעה מוצגת לפני השמירה בפס הענבר (impact) — בלי חלון נוסף ובלי חסימה
      checks.then(function (ok) {
        if (!ok) return;
        var learn = null;
        if (r.description && r.categoryId && r.type !== 'transfer' && (q.id ? existing.categoryId !== r.categoryId : (q.suggested && q.suggested !== r.categoryId))) {
          learn = INSIGHTS.learnRule(r.description, r.categoryId, r.subcategory, App.data().rules, App.today());
        }
        save('transactions', r).then(function (saved) {
          if (learn) A.engine.upsert('rules', learn);
          if (r.categoryId) { A.meta.recentCats = [r.categoryId].concat((A.meta.recentCats || []).filter(function (x) { return x !== r.categoryId; })).slice(0, 8); }
          A.meta.lastAccount = r.accountId; App.saveMeta();
          App.closeSheet(true);
          var offline = (navigator.onLine === false) || A.engine.status().state === 'offline';
          var msg = offline ? 'נשמר במכשיר ויסונכרן בהמשך.'
            : r.type === 'expense' && r.status === 'done' && CALC.readiness(A.engine.data(), App.today()).ok ? 'נשמר. נשאר בטוח להוציא היום ' + nisTxt(CALC.safeToSpend(A.engine.data(), App.today()).today) + '.'
            : 'נשמר.';
          if (!q.id) App.toast(msg, 'ביטול', function () {
            A.engine.remove('transactions', saved.id).then(function () { App.syncSoon(); App.toast('בוטל. התנועה נמחקה.'); });
          });
          else App.toast(offline ? msg : 'השינויים נשמרו.');
        }, function (e) { App.toast(e.message, null, null, 'bad'); });
      });
    }
    draw();
  }

  // ==================================================================
  // טופס כללי לרשומה (חשבון / קטגוריה / קבועה)
  // ==================================================================
  function recordForm(title, fields, rec, onSave, extraButtons) {
    var html = '<form class="form" id="rf">' + fields.map(function (f) {
      if (f.html) return f.html;
      var v = rec[f.k] != null ? rec[f.k] : f.def != null ? f.def : '';
      if (f.t === 'check') return '<label class="check"><input type="checkbox" name="' + h(f.k) + '"' + (v ? ' checked' : '') + '> ' + h(f.l) + '</label>';
      if (f.t === 'select') return '<label class="field">' + h(f.l) + '<select name="' + h(f.k) + '">' + f.o + '</select></label>';
      return '<label class="field">' + h(f.l) + '<input name="' + h(f.k) + '" type="' + (f.t || 'text') + '"' + (f.step ? ' step="' + h(f.step) + '"' : '') + (f.req ? ' required' : '') +
        (f.ph ? ' placeholder="' + h(f.ph) + '"' : '') + (f.ltr ? ' dir="ltr"' : '') + ' value="' + h(Array.isArray(v) ? v.join(', ') : v) + '"></label>' + (f.hint ? '<p class="hint">' + h(f.hint) + '</p>' : '');
    }).join('') + '<div class="row-btns"><button class="btn primary">שמור</button>' + (extraButtons || '') + '</div></form>';
    App.openSheet(html, {
      title: title, onMount: function (w) {
        var f = $('#rf', w);
        f.onsubmit = function (e) {
          e.preventDefault();
          var out = {};
          fields.forEach(function (fd) {
            if (!fd.k || fd.html) return;
            var el = f.elements[fd.k];
            if (fd.t === 'check') out[fd.k] = el.checked;
            else if (fd.t === 'number' || fd.t === 'money') out[fd.k] = el.value === '' ? null : (fd.t === 'money' ? amt2(el.value) : +el.value);
            else if (fd.t === 'list') out[fd.k] = el.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
            else out[fd.k] = el.value === '' ? null : el.value;
          });
          Promise.resolve(onSave(out, f)).then(function (ok) { if (ok !== false) App.closeSheet(); });
        };
        if (rec.__mount) rec.__mount(w);
      }
    });
  }

  function accountForm(acc) {
    if (!App.can('manage')) return App.toast('עריכת חשבונות דורשת הרשאת מנהל');
    acc = acc || {};
    var types = Object.keys(SCHEMA.ENUMS.accountType).map(function (k) { return opt(k, SCHEMA.ENUMS.accountType[k], acc.type || 'checking'); }).join('');
    recordForm(acc.id ? 'עריכת חשבון' : 'חשבון חדש', [
      { k: 'name', l: 'שם', req: true, ph: 'למשל: עו״ש לאומי' },
      { k: 'type', l: 'סוג', t: 'select', o: types },
      { k: 'openingBalance', l: 'יתרת פתיחה (₪, מינוס עם סימן −)', t: 'money', def: 0, hint: 'היתרה בבוקר של תאריך הפתיחה. תנועות לפני התאריך לא משנות את היתרה.' },
      { k: 'openingDate', l: 'תאריך פתיחה', t: 'date', def: App.today() },
      { k: 'creditLimit', l: 'מסגרת אשראי (עו״ש) / מסגרת כרטיס (₪)', t: 'money' },
      { k: 'safetyBalance', l: 'יתרת ביטחון רצויה (עו״ש, ₪)', t: 'money', hint: 'הסכום שלא רוצים לרדת ממנו. נכנס לחישוב "בטוח להוציא".' },
      { k: 'billingDay', l: 'יום חיוב (כרטיס אשראי)', t: 'number' },
      { k: 'icon', l: 'אייקון (אימוג׳י)', ph: '🏦' },
      { k: 'includeInTotal', l: 'נכלל במאזן הכולל', t: 'check', def: true },
      { k: 'archived', l: 'בארכיון (מוסתר)', t: 'check' }
    ], acc, function (out) {
      out.id = acc.id; out.openingBalance = out.openingBalance || 0;
      return save('accounts', out).then(function () { App.toast('נשמר'); });
    }, acc.id ? '<button type="button" class="btn ghost" data-act="reconcile" data-id="' + h(acc.id) + '">התאמה לבנק</button>' : '');
  }

  function categoryForm(c) {
    if (!App.can('manage')) return App.toast('עריכת קטגוריות דורשת הרשאת מנהל');
    c = c || {};
    recordForm(c.id ? 'עריכת קטגוריה' : 'קטגוריה חדשה', [
      { k: 'name', l: 'שם', req: true },
      { k: 'kind', l: 'סוג', t: 'select', o: opt('expense', 'הוצאה', c.kind || 'expense') + opt('income', 'הכנסה', c.kind) },
      { k: 'icon', l: 'אייקון (אימוג׳י)', ph: '🛒' },
      { k: 'essentialDefault', l: 'חיונית כברירת מחדל', t: 'check' },
      { k: 'subcategories', l: 'תתי־קטגוריות (מופרדות בפסיק)', t: 'list' },
      { k: 'installmentPolicy', l: 'תשלומים (למחשבון)', t: 'select', o: opt('', 'לפי השם', c.installmentPolicy) + opt('single', 'תשלום אחד (סופר, חשבונות…)', c.installmentPolicy) + opt('allowed', 'פריסה אפשרית (מכשירים, ריהוט…)', c.installmentPolicy) },
      { k: 'usefulLifeMonths', l: 'אורך חיים סביר של מוצר (חודשים) — תקרת פריסה', t: 'number' },
      { k: 'order', l: 'סדר', t: 'number' },
      { k: 'archived', l: 'בארכיון', t: 'check' }
    ], c, function (out) { out.id = c.id; return save('categories', out).then(function () { App.toast('נשמר'); }); });
  }

  function recurringForm(r) {
    if (!App.can('manage')) return App.toast('עריכת קבועות דורשת הרשאת מנהל');
    r = r || {};
    var fr = Object.keys(SCHEMA.ENUMS.frequency).map(function (k) { return opt(k, SCHEMA.ENUMS.frequency[k], r.frequency || 'monthly'); }).join('');
    var ty = opt('expense', 'הוצאה', r.type || 'expense') + opt('income', 'הכנסה', r.type) + opt('transfer', 'העברה', r.type);
    recordForm(r.id ? 'עריכת קבועה' : 'קבועה חדשה', [
      { k: 'name', l: 'שם', req: true, ph: 'משכורת / שכר דירה / חשמל' },
      { k: 'type', l: 'סוג', t: 'select', o: ty },
      { k: 'amount', l: 'סכום (₪)', t: 'money', req: true },
      { k: 'estimated', l: 'הסכום משוער (משתנה מעט)', t: 'check' },
      { k: 'frequency', l: 'תדירות', t: 'select', o: fr },
      { k: 'interval', l: 'כל כמה (1 = כל פעם; ב"כל X ימים" = מספר הימים)', t: 'number', def: 1 },
      { k: 'dayOfMonth', l: 'יום בחודש', t: 'number', hint: 'אם החודש קצר יותר — היום האחרון בחודש.' },
      { k: 'startDate', l: 'התחלה', t: 'date', def: App.today(), req: true },
      { k: 'endDate', l: 'סיום (לא חובה)', t: 'date' },
      { k: 'accountId', l: 'חשבון', t: 'select', o: accOptions(r.accountId) },
      { k: 'toAccountId', l: 'לחשבון (בהעברה)', t: 'select', o: opt('', '—', r.toAccountId) + accOptions(r.toAccountId) },
      { k: 'categoryId', l: 'קטגוריה', t: 'select', o: catOptions(null, r.categoryId, true) },
      { k: 'essential', l: 'חיונית', t: 'check', def: true },
      { k: 'active', l: 'פעילה', t: 'check', def: true },
      { k: 'notes', l: 'הערות' }
    ], r, function (out) {
      out.id = r.id;
      if (out.type !== 'transfer' && !out.categoryId) { App.toast('בחר קטגוריה', null, null, 'bad'); return false; }
      if (out.type === 'transfer') out.categoryId = null;
      if (out.frequency === 'bimonthly' && (!out.interval || out.interval < 1)) out.interval = 1;
      return save('recurring', out).then(function () { App.toast('נשמר'); });
    }, r.id ? '<button type="button" class="btn danger ghost" data-act="delRecurring" data-id="' + h(r.id) + '">מחק</button>' : '');
  }

  // ==================================================================
  // מופע של קבועה: אישור / שינוי סכום / דילוג
  // ==================================================================
  function occurrence(e, mode) {
    if (!App.can('tx')) return App.toast('אין הרשאה');
    var existing = CALC.live(App.data().transactions).filter(function (t) { return t.recurringId === e.recurringId && t.occurrenceDate === (e.occurrenceDate || e.date); })[0];
    var tmpl = CALC.live(App.data().recurring).filter(function (r) { return r.id === e.recurringId; })[0] || {};
    var occDate = existing ? existing.occurrenceDate : e.date;
    var base = existing || {
      type: tmpl.type, amount: U.fromAg(e.amount), accountId: tmpl.accountId, toAccountId: tmpl.toAccountId, categoryId: tmpl.categoryId,
      description: tmpl.name, essential: tmpl.essential !== false, fixed: true, recurringId: tmpl.id, occurrenceDate: occDate, subcategory: tmpl.subcategory
    };
    if (mode === 'skip') {
      var r0 = JSON.parse(JSON.stringify(base)); r0.status = 'skipped'; r0.date = occDate;
      return save('transactions', r0).then(function () { App.toast('המופע דולג. התבנית נשארת.'); });
    }
    App.openSheet('<form class="form" id="occ"><p><b>' + h(tmpl.name || base.description) + '</b> · מועד ' + U.fmtDate(occDate) + '</p>' +
      '<label class="field">סכום (₪)<input name="amount" inputmode="decimal" value="' + h(base.amount) + '"></label>' +
      '<label class="field">תאריך ' + (mode === 'confirm' ? 'הביצוע' : 'הצפוי') + '<input type="date" name="date" value="' + h(mode === 'confirm' ? (occDate > App.today() ? App.today() : occDate) : occDate) + '"></label>' +
      '<div class="row-btns"><button class="btn primary">' + (mode === 'confirm' ? 'אשר כבוצע' : 'עדכן סכום למופע הזה') + '</button></div></form>', {
      title: mode === 'confirm' ? 'אישור תנועה קבועה' : 'שינוי סכום למופע אחד', onMount: function (w) {
        $('#occ', w).onsubmit = function (ev) {
          ev.preventDefault();
          var r = JSON.parse(JSON.stringify(base));
          r.amount = amt2(this.amount.value); r.date = this.date.value; r.status = mode === 'confirm' ? 'done' : 'expected';
          if (!(r.amount > 0)) return App.toast('סכום לא תקין', null, null, 'bad');
          save('transactions', r).then(function () { App.closeSheet(); App.toast(mode === 'confirm' ? 'אושר' : 'עודכן — התבנית לא השתנתה'); });
        };
      }
    });
  }

  // ==================================================================
  // התאמה ליתרת הבנק
  // ==================================================================
  function reconcile(accountId) {
    var acc = App.accById(accountId); if (!acc) return;
    var computed = CALC.balances(App.data(), App.today()).byAccount[accountId] || 0;
    App.openSheet('<form class="form" id="rec"><p>היתרה המחושבת ב"' + h(acc.name) + '" היום: <b>' + U.fmtAg(computed) + '</b></p>' +
      '<label class="field">היתרה האמיתית לפי הבנק (₪)<input name="actual" inputmode="decimal" required placeholder="למשל -2350.40"></label>' +
      '<div id="recres"></div><div class="row-btns"><button class="btn primary">השווה</button></div></form>', {
      title: 'התאמה לבנק', onMount: function (w) {
        var f = $('#rec', w);
        f.onsubmit = function (e) {
          e.preventDefault();
          var actual = U.toAg(f.actual.value), gap = actual - computed;
          var rec = { accountId: accountId, date: App.today(), actual: U.fromAg(actual), computed: U.fromAg(computed), gap: U.fromAg(gap), resolution: gap === 0 ? 'fixed' : 'open' };
          save('reconciliations', rec).then(function (saved) {
            if (gap === 0) { App.closeSheet(); App.toast('מתאים בדיוק ✓'); return; }
            $('#recres', w).innerHTML = '<div class="card warn"><p>פער של <b>' + U.fmtAg(gap) + '</b> (' + (gap < 0 ? 'בבנק פחות — אולי הוצאה שנשכחה' : 'בבנק יותר — אולי הכנסה שלא נרשמה') + ').</p>' +
              '<p class="small">לא שינינו שום נתון. אפשר לחפש את התנועה החסרה ולהוסיף אותה, או ליצור תנועת התאמה מסומנת.</p><div class="row-wrap">' +
              '<button type="button" class="btn small primary" data-adj>צור תנועת התאמה</button><button type="button" class="btn small ghost" data-later>אטפל בזה בהמשך</button></div></div>';
            $('[data-later]', w).onclick = function () { App.closeSheet(); };
            $('[data-adj]', w).onclick = function () {
              var cat = App.cats(gap < 0 ? 'expense' : 'income').filter(function (c) { return /שונות|אחר/.test(c.name); })[0] || App.cats(gap < 0 ? 'expense' : 'income')[0];
              save('transactions', { date: App.today(), time: U.nowTime(), type: gap < 0 ? 'expense' : 'income', amount: U.fromAg(Math.abs(gap)), accountId: accountId,
                categoryId: cat && cat.id, status: 'done', isAdjustment: true, excludeStats: true, description: 'תנועת התאמה ליתרת הבנק' })
                .then(function () { saved.resolution = 'adjusted'; return save('reconciliations', saved); })
                .then(function () { App.closeSheet(); App.toast('נוצרה תנועת התאמה (מוחרגת מהממוצעים)'); });
            };
          });
        };
      }
    });
  }

  // ==================================================================
  // הקמה ראשונה
  // ==================================================================
  var DEFAULT_CATS = [
    ['expense', '🛒', 'מזון וסופר', true, ['סופר', 'ירקן', 'מאפייה', 'בשר ודגים']],
    ['expense', '🏠', 'דיור', true, ['שכר דירה', 'משכנתה', 'ועד בית', 'ארנונה']],
    ['expense', '💡', 'חשבונות ובית', true, ['חשמל', 'מים', 'גז', 'תיקונים']],
    ['expense', '🚌', 'תחבורה ורכב', false, ['דלק', 'תחבורה ציבורית', 'ביטוח רכב', 'טסט']],
    ['expense', '🧒', 'ילדים וחינוך', true, ['שכר לימוד', 'צהרון', 'ספרים']],
    ['expense', '🩺', 'בריאות', true, ['קופת חולים', 'תרופות', 'רופא שיניים']],
    ['expense', '👕', 'ביגוד והנעלה', false, []],
    ['expense', '📱', 'תקשורת ומנויים', true, ['סלולר', 'אינטרנט']],
    ['expense', '🕯️', 'שבת וחג', false, []],
    ['expense', '🎁', 'שמחות ומתנות', false, []],
    ['expense', '💝', 'צדקה ומעשרות', true, []],
    ['expense', '🏦', 'ריבית ועמלות בנק', true, []],
    ['expense', '🔌', 'מכשירי חשמל וריהוט', false, ['מכשירי חשמל', 'רהיטים', 'תיקונים']],
    ['expense', '📦', 'שונות', false, []],
    ['income', '💼', 'משכורת', false, []],
    ['income', '➕', 'הכנסה נוספת', false, []],
    ['income', '🎁', 'מתנות והחזרים', false, []]
  ];
  function seedNewHousehold() {
    var p = Promise.resolve();
    if (App.cats().length) return p;
    DEFAULT_CATS.forEach(function (c, i) {
      var single = c[0] === 'expense' && /מזון|חשבונות|שבת|תקשורת|ריבית|צדקה/.test(c[2]);
      p = p.then(function () { return A.engine.upsert('categories', { kind: c[0], icon: c[1], name: c[2], essentialDefault: c[3], subcategories: c[4], order: i,
        installmentPolicy: c[0] === 'expense' ? (single ? 'single' : 'allowed') : null, usefulLifeMonths: /חשמל/.test(c[2]) ? 84 : null }); });
    });
    return p.then(function () { return App.sync(); });
  }

  function firstSetup() {
    var hasAcc = App.accounts().length;
    return '<div class="wizard"><h1>הגדרה ראשונה</h1><p class="lead small">שלוש דקות, ואז האפליקציה כבר יודעת לחשב מאזן, "בטוח להוציא" ותחזית. הכול ניתן לשינוי אחר כך בהגדרות.</p>' +
      (hasAcc ? '<div class="card info">יש כבר חשבונות במשק הבית. <button class="link" data-act="go" data-r="home">לדף הבית</button></div>' : '') +
      '<form id="fs" class="form"><h3>1. חשבון העו״ש</h3>' +
      '<label class="field">שם<input name="accName" value="עו״ש" required></label>' +
      '<label class="field">היתרה עכשיו (₪, במינוס עם −)<input name="bal" inputmode="decimal" required placeholder="-2000"></label>' +
      '<label class="field">מסגרת אשראי (₪)<input name="limit" inputmode="decimal" placeholder="10000"></label>' +
      '<label class="field">יתרת ביטחון רצויה (₪)<input name="safety" inputmode="decimal" placeholder="500"><span class="hint">כמה להשאיר תמיד בצד כרית. נכנס ל"בטוח להוציא".</span></label>' +
      '<h3>2. כרטיס אשראי (לא חובה)</h3>' +
      '<label class="field">שם הכרטיס<input name="card" placeholder="ויזה"></label>' +
      '<label class="field">יום חיוב<input name="billing" type="number" min="1" max="31" placeholder="10"></label>' +
      '<label class="field">כמה כבר הוצאת בכרטיס ועוד לא חויב (₪)<input name="cardOwed" inputmode="decimal" placeholder="0"></label>' +
      '<h3>3. הכנסה והוצאה קבועות עיקריות</h3><p class="hint">היתרה שהזנת כבר כוללת את מה שירד החודש; התבניות יתחילו מהמועד הבא.</p>' +
      '<div class="grid2"><label class="field">משכורת חודשית (₪)<input name="salary" inputmode="decimal"></label><label class="field">ביום<input name="salaryDay" type="number" min="1" max="31" value="10"></label>' +
      '<label class="field">שכר דירה / משכנתה (₪)<input name="rent" inputmode="decimal"></label><label class="field">ביום<input name="rentDay" type="number" min="1" max="31" value="1"></label></div>' +
      '<h3>4. היעד</h3><label class="field">להגיע לצמיחה עד<input name="goalDate" type="date"></label><p class="hint">או השאר ריק והגדר עודף חודשי קבוע:</p>' +
      '<label class="field">עודף חודשי רצוי (₪)<input name="goalSurplus" inputmode="decimal" value="1000"></label>' +
      '<label class="check"><input type="checkbox" name="budgetMonth"> החודש התקציבי מתחיל ביום המשכורת (ולא ב־1 לחודש)</label>' +
      '<div class="row-btns"><button class="btn primary big">סיום</button><button type="button" class="btn ghost" data-act="loadSample">רק להסתכל — טען נתוני דוגמה</button></div></form></div>';
  }
  firstSetup.mount = function (root) {
    var f = $('#fs', root);
    f.onsubmit = function (e) {
      e.preventDefault();
      var t = App.today(), salCat = App.cats('income').filter(function (c) { return c.name === 'משכורת'; })[0];
      var housing = App.cats('expense').filter(function (c) { return c.name === 'דיור'; })[0];
      var acc;
      save('accounts', { name: f.accName.value, type: 'checking', openingBalance: amt2(f.bal.value || 0), openingDate: t, includeInTotal: true, icon: '🏦',
        creditLimit: f.limit.value ? amt2(f.limit.value) : null, safetyBalance: f.safety.value ? amt2(f.safety.value) : 0, order: 0 })
        .then(function (a) {
          acc = a;
          if (!f.card.value) return;
          return save('accounts', { name: f.card.value, type: 'credit', openingBalance: f.cardOwed.value ? -Math.abs(amt2(f.cardOwed.value)) : 0, openingDate: t, includeInTotal: true, icon: '💳', billingDay: +f.billing.value || 10, order: 1 });
        })
        .then(function () {
          if (f.salary.value && salCat) return save('recurring', { name: 'משכורת', type: 'income', amount: amt2(f.salary.value), frequency: 'monthly', interval: 1, dayOfMonth: +f.salaryDay.value || 10, startDate: t, accountId: acc.id, categoryId: salCat.id, active: true, estimated: true });
        })
        .then(function () {
          if (f.rent.value && housing) return save('recurring', { name: 'שכר דירה / משכנתה', type: 'expense', amount: amt2(f.rent.value), frequency: 'monthly', interval: 1, dayOfMonth: +f.rentDay.value || 1, startDate: t, accountId: acc.id, categoryId: housing.id, essential: true, active: true });
        })
        .then(function () {
          var s = [['goalStartDate', t], ['goalStartDebt', Math.max(0, -amt2(f.bal.value || 0))]];
          if (f.goalDate.value) s.push(['goalMode', 'date'], ['goalDate', f.goalDate.value]);
          else s.push(['goalMode', 'surplus'], ['goalSurplus', amt2(f.goalSurplus.value || 0)]);
          s.push(['budgetMonthStartDay', f.budgetMonth.checked ? Math.min(28, +f.salaryDay.value || 1) : 1]); // נשמר תמיד במפורש (שער איכות הנתונים)
          return setSettings(s);
        })
        .then(function () { App.go('home'); Screens.tour(); });
    };
  };

  // קביעת יום תחילת החודש התקציבי — עם תצוגה מקדימה בתאריכים אמיתיים לפני שמירה
  function periodSetup() {
    if (!App.can('manage')) return App.toast('דורש הרשאת מנהל');
    var d = App.data(), t = App.today(), st = App.settings();
    var sal = CALC.live(d.recurring).filter(function (r) { return r.type === 'income' && r.active !== false; }).sort(function (a, b) { return b.amount - a.amount; })[0];
    var hasSet = (d.settings || []).some(function (r) { return !r.deleted && r.key === 'budgetMonthStartDay'; });
    var day = hasSet ? +st.budgetMonthStartDay : (sal ? Math.min(28, +sal.dayOfMonth || 1) : 1);
    function withDay(n) { var d2 = {}; Object.keys(d).forEach(function (k) { d2[k] = d[k]; }); d2.settings = (d.settings || []).filter(function (r) { return r.key !== 'budgetMonthStartDay'; }).concat([{ id: 'budgetMonthStartDay', key: 'budgetMonthStartDay', value: n }]); return d2; }
    function list(rows) { return rows.length ? rows.slice(0, 6).map(function (r) { return '<div class="row-between small"><span>' + U.fmtDateShort(r.date) + ' · ' + h(r.desc || '—') + '</span><b>' + nisTxt(r.amount) + '</b></div>'; }).join('') + (rows.length > 6 ? '<div class="small muted">ועוד ' + (rows.length - 6) + '</div>' : '') : '<div class="small muted">אין</div>'; }
    function preview(n) {
      var pv = CALC.periodPreview(d, t, n), out = '<p><b>התקופה הנוכחית:</b> ' + U.fmtDate(pv.start) + ' – ' + U.fmtDate(pv.end) + '</p>' +
        '<p class="small"><b>הכנסות צפויות מהיום ועד סוף התקופה</b> (לפי הקבועות):</p>' + list(pv.incomes) +
        '<p class="small"><b>חיובים צפויים מהיום ועד סוף התקופה:</b></p>' + list(pv.charges);
      if (pv.warning) out += '<div class="card warn small">' + h(pv.warning) + '</div>';
      var d2 = withDay(n), rd = CALC.readiness(d2, t);
      if (rd.ok) {
        var before = CALC.readiness(d, t).ok ? CALC.safeToSpend(d, t).today : null, after = CALC.safeToSpend(d2, t).today;
        out += '<p class="small"><b>"בטוח להוציא היום":</b> ' + (before == null ? '' : nisTxt(before) + ' ← ') + nisTxt(after) + '</p>';
      } else out += '<p class="small muted">"בטוח להוציא" יוצג אחרי שישלמו גם: ' + h(rd.items.map(function (x) { return x.code === 'fixed' ? 'קבועות' : x.code === 'orphans' ? 'ניקוי תנועות יתומות' : x.code === 'monthStart' ? 'יתרת תחילת חודש' : x.code; }).join(', ')) + '.</p>';
      return out;
    }
    App.openSheet('<form class="form" id="psf"><p class="small">החודש התקציבי הוא התקופה שבה "בטוח להוציא" מחושב. כדאי שיתחיל ביום שבו נכנסת ההכנסה העיקרית, כדי שהיא והחיובים שהיא מכסה ייספרו יחד.' +
      (sal ? ' ההכנסה הקבועה הגדולה: "' + h(sal.name) + '" ב־' + (+sal.dayOfMonth) + ' לחודש.' : '') + '</p>' +
      '<label class="field">היום בחודש (1 = חודש קלנדרי)<input id="ps-day" type="number" min="1" max="28" value="' + day + '"></label>' +
      '<div id="ps-prev"></div><div class="row-btns"><button class="btn primary big">שמירה</button><button type="button" class="btn ghost" data-close>ביטול</button></div></form>', {
      title: 'מתי מתחיל החודש התקציבי?', onMount: function (w) {
        var inp = $('#ps-day', w), box = $('#ps-prev', w);
        function upd() { var n = Math.min(28, Math.max(1, +inp.value || 1)); box.innerHTML = preview(n); }
        inp.oninput = upd; upd();
        $('#psf', w).onsubmit = function (e) {
          e.preventDefault(); var n = Math.min(28, Math.max(1, +inp.value || 1));
          setSettings([['budgetMonthStartDay', n]]).then(function () { App.syncSoon(); App.closeSheet(); App.toast('נשמר: החודש התקציבי מתחיל ב־' + n); App.render(); });
        };
      }
    });
  }

  // הכנסה לא סדירה (למשל העברות ממשפחה): הבחירה של המשתמש בלבד. ברירת המחדל — לא לספור.
  function irregularSetup() {
    if (!App.can('manage')) return App.toast('דורש הרשאת מנהל');
    var st = App.settings(), mode = st.irregularMode || 'none';
    var r = function (v, t, d) { return '<label class="check"><input type="radio" name="irm" value="' + v + '"' + (mode === v ? ' checked' : '') + '> <span><b>' + t + '</b><br><span class="small muted">' + d + '</span></span></label>'; };
    App.openSheet('<form class="form" id="irf"><p class="small">הכנסה שנכנסת בסכומים ובתאריכים משתנים — למשל העברות מבן/בת זוג או ממשפחה — לא מזוהה כקבועה. איך לספור אותה בתחזית וב"בטוח להוציא"?</p>' +
      r('none', 'לא לספור', 'הכי זהיר. כשהיא נכנסת — היא מופיעה כרגיל ביתרה, אבל לא מתוכננת מראש.') +
      r('fixed', 'לספור סכום זהיר קבוע', 'סכום שאפשר לסמוך עליו כל חודש. בתחזית יוצגו שני תרחישים: בלעדיה ואיתה.') +
      r('whenIn', 'לספור רק כשנכנסה', 'כמו "לא לספור" בתכנון, עם תזכורת שהיא קיימת.') +
      '<div id="ir-fixed"><label class="field">שם להצגה<input id="ir-label" value="' + h(st.irregularLabel || '') + '" placeholder="העברות ממשפחה"></label>' +
      '<div class="grid2"><label class="field">סכום זהיר לחודש (₪)<input id="ir-amt" inputmode="decimal" value="' + h(st.irregularAmount || '') + '"></label>' +
      '<label class="field">בערך ביום<input id="ir-day" type="number" min="1" max="28" value="' + h(st.irregularDay || 15) + '"></label></div></div>' +
      '<div class="row-btns"><button class="btn primary big">שמירה</button><button type="button" class="btn ghost" data-close>ביטול</button></div></form>', {
      title: 'הכנסות לא סדירות', onMount: function (w) {
        var f = $('#irf', w), fx = $('#ir-fixed', w);
        function sync() { var m = (f.querySelector('input[name=irm]:checked') || {}).value; fx.style.display = m === 'fixed' ? '' : 'none'; }
        $$('input[name=irm]', w).forEach(function (i) { i.onchange = sync; }); sync();
        f.onsubmit = function (e) {
          e.preventDefault();
          var m = (f.querySelector('input[name=irm]:checked') || {}).value || 'none', amt = amt2($('#ir-amt', w).value || 0);
          if (m === 'fixed' && !(amt > 0)) { App.toast('צריך סכום זהיר גדול מאפס'); return; }
          setSettings([['irregularMode', m], ['irregularAmount', m === 'fixed' ? amt : 0], ['irregularDay', Math.min(28, Math.max(1, +$('#ir-day', w).value || 15))], ['irregularLabel', $('#ir-label', w).value.trim().slice(0, 40)]])
            .then(function () { App.syncSoon(); App.closeSheet(); App.toast('נשמר'); App.render(); });
        };
      }
    });
  }

  var SETTING_LABELS = {
    annualInterestRate: 'ריבית שנתית משוערת על המינוס (%)', monthlyBankFees: 'עמלות בנק חודשיות (₪)', goalMode: 'סוג היעד', goalDate: 'תאריך יעד לצמיחה',
    goalSurplus: 'עודף חודשי רצוי (₪)', goalStartDate: 'תחילת היעד', goalStartDebt: 'החובה בתחילת היעד', savingsTarget: 'יעד חיסכון חודשי אחרי המינוס (₪)',
    weeklyFlexBudget: 'תקציב שבועי להוצאות גמישות (₪, 0 = לפי החישוב)', weeklyRollover: 'יתרה/חריגה שבועית מתגלגלת', impactThreshold: 'סף להצגת השפעת הוצאה (₪)',
    largeChargeThreshold: 'סף "חיוב גדול" (₪)', largeChargeDays: 'כמה ימים מראש להתריע על חיוב גדול', noEntryDays: 'התראה אם לא הוזנה תנועה (ימים)',
    nearLimitPct: 'התראה כשהחובה מגיעה ל־% מהמסגרת', dupWindowMinutes: 'חלון לאזהרת כפילות (דקות)', statsMonths: 'חודשי היסטוריה לתחזית',
    excludedMonths: 'חודשים חריגים שלא נכנסים לממוצעים', bigOneOffThreshold: 'הוצאה חד־פעמית מעל סכום זה לא נכנסת לממוצעים (₪, 0 = כבוי)',
    people: 'שמות לחלוקת הוצאות', shortcuts: 'כפתורי קיצור', priceChangePct: 'סף התראה על שינוי בסכום קבוע (%)', budgetWarnPct: 'התראת תקציב ב־%',
    fixedReviewed: 'אין קבועות נוספות', irregularMode: 'הכנסה לא סדירה — אופן ספירה', irregularAmount: 'הכנסה לא סדירה — סכום זהיר', irregularDay: 'הכנסה לא סדירה — יום', irregularLabel: 'הכנסה לא סדירה — שם', importVerifiedAt: 'אימות ייבוא אחרון',
    budgetMonthStartDay: 'יום תחילת החודש התקציבי', safeMethod: 'שיטת "בטוח להוציא"', safePeriod: 'תקופת "בטוח להוציא"', partnerAlertThreshold: 'התראה הדדית מעל (₪)'
  };
  function setSettings(pairs) {
    var p = Promise.resolve();
    pairs.forEach(function (kv) {
      p = p.then(function () { return A.engine.upsert('settings', { id: kv[0], key: kv[0], label: SETTING_LABELS[kv[0]] || kv[0], value: kv[1] }); });
    });
    return p.then(function () { App.syncSoon(); });
  }

  // ==================================================================
  // נתוני דוגמה
  // ==================================================================
  function loadSample() {
    if (!App.can('manage')) return App.toast('טעינת נתוני דוגמה דורשת הרשאת מנהל');
    var t = App.today(), start = U.addMonths(U.monthStart(t), -4);
    var c = {}; App.cats().forEach(function (x) { c[x.name] = x.id; });
    var chk, card, p;
    p = save('accounts', { name: 'עו״ש (דוגמה)', type: 'checking', openingBalance: -1500, openingDate: start, creditLimit: 10000, safetyBalance: 300, includeInTotal: true, icon: '🏦', isSample: true })
      .then(function (a) { chk = a; return save('accounts', { name: 'ויזה (דוגמה)', type: 'credit', openingBalance: 0, openingDate: start, billingDay: 10, creditLimit: 8000, includeInTotal: true, icon: '💳', isSample: true }); })
      .then(function (a) { card = a; return save('recurring', { name: 'משכורת (דוגמה)', type: 'income', amount: 9200, frequency: 'monthly', interval: 1, dayOfMonth: 10, startDate: start, accountId: chk.id, categoryId: c['משכורת'], estimated: true, active: true, isSample: true }); })
      .then(function () { return save('recurring', { name: 'שכר דירה (דוגמה)', type: 'expense', amount: 4300, frequency: 'monthly', interval: 1, dayOfMonth: 1, startDate: start, accountId: chk.id, categoryId: c['דיור'], essential: true, active: true, isSample: true }); })
      .then(function () { return save('recurring', { name: 'חיוב ויזה (דוגמה)', type: 'transfer', amount: 2600, frequency: 'monthly', interval: 1, dayOfMonth: 10, startDate: start, accountId: chk.id, toAccountId: card.id, active: true, estimated: true, isSample: true }); });
    var seed = 7; function rnd() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
    var list = [];
    for (var d = start; d <= t; d = U.addDays(d, 1)) {
      var dow = U.dayOfWeek(d);
      if (dow === 4) list.push({ date: d, amount: Math.round(380 + rnd() * 220), cat: 'מזון וסופר', acc: 'card', desc: 'סופר' });
      if (dow === 5) list.push({ date: d, amount: Math.round(120 + rnd() * 120), cat: 'שבת וחג', acc: 'card', desc: 'קניות לשבת' });
      if (rnd() < 0.12) list.push({ date: d, amount: Math.round(40 + rnd() * 160), cat: 'תחבורה ורכב', acc: 'chk', desc: 'דלק / נסיעות' });
      if (rnd() < 0.05) list.push({ date: d, amount: Math.round(80 + rnd() * 400), cat: 'ביגוד והנעלה', acc: 'card', desc: 'ביגוד' });
      if (d.slice(8) === '05') list.push({ date: d, amount: 420, cat: 'חשבונות ובית', acc: 'chk', desc: 'חשמל ומים', ess: true });
      if (d.slice(8) === '10' && d < t) list.push({ type: 'income', date: d, amount: 9200, cat: 'משכורת', acc: 'chk', desc: 'משכורת', rec: 'משכורת (דוגמה)' });
    }
    return p.then(function () {
      var recs = {}; CALC.live(App.data().recurring).forEach(function (r) { recs[r.name] = r.id; });
      var q = Promise.resolve();
      list.forEach(function (x) {
        q = q.then(function () {
          return A.engine.upsert('transactions', { date: x.date, time: '12:00', type: x.type || 'expense', amount: x.amount, accountId: x.acc === 'card' ? card.id : chk.id,
            categoryId: c[x.cat], description: x.desc, status: 'done', essential: !!x.ess, isSample: true,
            recurringId: x.rec ? recs[x.rec] : null, occurrenceDate: x.rec ? x.date : null, fixed: !!x.rec });
        });
      });
      // תשלומי הכרטיס וההוצאות הקבועות שעברו — מאושרים
      ['שכר דירה (דוגמה)', 'חיוב ויזה (דוגמה)'].forEach(function (name) {
        var r = CALC.live(App.data().recurring).filter(function (x) { return x.name === name; })[0];
        CALC.occurrences(r, start, U.addDays(t, -1)).forEach(function (od) {
          q = q.then(function () {
            return A.engine.upsert('transactions', { date: od, time: '08:00', type: r.type, amount: r.amount, accountId: r.accountId, toAccountId: r.toAccountId, categoryId: r.categoryId,
              description: r.name, status: 'done', essential: true, fixed: true, recurringId: r.id, occurrenceDate: od, isSample: true });
          });
        });
      });
      return q;
    }).then(function () { return setSettings([['budgetMonthStartDay', 1]]); }).then(function () { App.syncSoon(); App.go('home'); App.toast('נטענו נתוני דוגמה. למחיקה: הגדרות › נתונים.'); });
  }
  function deleteSample() {
    var p = Promise.resolve(), n = 0;
    SCHEMA.ENTITY_NAMES.forEach(function (e) {
      A.engine.list(e).filter(function (r) { return r.isSample; }).forEach(function (r) { n++; p = p.then(function () { return A.engine.remove(e, r.id); }); });
    });
    return p.then(function () { App.syncSoon(); App.toast(n + ' רשומות דוגמה נמחקו'); });
  }

  var actions = {
    reconcile: function (el) { App.closeSheet(); reconcile(el.dataset.id); },
    loadSample: function () { loadSample(); },
    delRecurring: function (el) {
      App.confirmBox('מחיקת קבועה', '<p>למחוק את התבנית? תנועות שכבר אושרו נשארות.</p>', 'מחק', { danger: true }).then(function (ok) {
        if (ok) A.engine.remove('recurring', el.dataset.id).then(function () { App.syncSoon(); App.closeSheet(true); });
      });
    }
  };

  return {
    quickAdd: quickAdd, accountForm: accountForm, categoryForm: categoryForm, recurringForm: recurringForm, occurrence: occurrence,
    reconcile: reconcile, seedNewHousehold: seedNewHousehold, firstSetup: firstSetup, setSettings: setSettings, periodSetup: periodSetup, irregularSetup: irregularSetup, SETTING_LABELS: SETTING_LABELS,
    loadSample: loadSample, deleteSample: deleteSample, recordForm: recordForm, actions: actions, save: save, opt: opt, catOptions: catOptions, accOptions: accOptions
  };
})();
