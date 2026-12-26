/*
 * app-household.js — כניסה, פתיחת משק בית (ב-Drive של הפותח), הצטרפות, ניהול חברים ויומן ביקורת.
 */
var HH = (function () {
  'use strict';
  var h = App.h, $ = App.$, $$ = App.$$, A = App.A;
  var ERR = {
    not_owner: 'הכתובת שייכת לשרת שנפרס בחשבון Google אחר. אפשר לפתוח משק בית רק בשרת שפרסת בחשבון שלך — כך הנתונים נשמרים ב־Drive שלך.',
    claimed: 'בשרת הזה כבר נפתח משק בית.',
    not_member: 'אין לך גישה למשק הבית הזה.',
    bad_invite: 'ההזמנה אינה תקפה: ייתכן שפג תוקפה (7 ימים), שכבר נוצלה, שבוטלה, או שהיא נשלחה לחשבון Google אחר.'
  };
  function errText(res) { return ERR[res.errorCode] || res.error || 'שגיאה לא צפויה'; }
  function validServerUrl(u) { return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_\-]+\/exec$/.test(u) || (A.devMode && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u)); }
  function copy(text) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { App.toast('הועתק'); }, function () {
      prompt('העתק:', text);
    });
  }
  function share(title, text, url) {
    if (navigator.share) navigator.share({ title: title, text: text, url: url }).catch(function () { /* */ });
    else copy(text + '\n' + url);
  }
  function busy(btn, on) { if (!btn) return; btn.disabled = on; btn.classList.toggle('loading', on); }

  // ------------------------------------------------------------------
  // כניסה
  // ------------------------------------------------------------------
  function login() {
    var cid = Auth.clientId();
    return '<div class="hero"><img class="logo" src="icons/icon-192.png" alt="" width="72" height="72"><h1>מאזן</h1><p class="lead">מעקב הכנסות והוצאות, יציאה מהמינוס ושמירה על איזון — יחד, מכמה מכשירים.</p></div>' +
      '<div class="card center">' +
      (cid ? '<p>כדי להתחיל, התחבר עם חשבון Google. ההתחברות משמשת רק לזיהוי שלך מול משק הבית.</p><div id="gbtn" class="gbtn"></div><p id="gerr" class="bad small"></p>'
        : '<p class="bad">האפליקציה עוד לא הוגדרה: חסר מזהה לקוח Google בקובץ <code>config.js</code>. ראה בהוראות ההתקנה, שלב 2.</p>') +
      (A.devMode ? '<hr><p class="small muted">מצב פיתוח (שרת מקומי בלבד):</p><form id="devlogin" class="row"><input name="email" type="email" placeholder="מייל לבדיקה" required><button class="btn">כניסה</button></form>' : '') +
      '</div><p class="small muted center">הנתונים נשמרים בגיליון Google של מי שפתח את משק הבית, ובמכשירים של החברים בו. אין שרת חיצוני נוסף.</p>';
  }
  login.mount = function (root) {
    var el = $('#gbtn', root);
    if (el) Auth.renderButton(el).catch(function (e) { var ge = $('#gerr', root); if (ge) ge.textContent = e.message; });
    var f = $('#devlogin', root);
    if (f) f.onsubmit = function (e) { e.preventDefault(); Auth.devLogin(f.email.value); };
  };

  // ------------------------------------------------------------------
  // ברוכים הבאים (מחובר, אין משק בית או מוסיף עוד אחד)
  // ------------------------------------------------------------------
  function welcome() {
    var u = Auth.user() || {};
    var pend = (A.meta.pendingJoins || []);
    return '<div class="hero small"><img class="logo" src="icons/icon-192.png" alt="" width="72" height="72"><h1>שלום ' + h(u.name || '') + '</h1><p class="muted small">מחובר כ־' + h(u.email || '') +
      ' · <button class="link" data-act="signOut">החלף חשבון</button></p></div>' +
      (pend.length ? '<div class="card"><h3>בקשות הצטרפות ששלחת</h3>' + pend.map(function (p, i) {
        return '<div class="row-between"><span>' + h(p.label || 'משק בית') + ' · נשלחה ' + U.fmtDate(p.at.slice(0, 10)) + '</span><button class="btn small" data-act="checkJoin" data-i="' + h(i) + '">בדוק אם אושרתי</button></div>';
      }).join('') + '</div>' : '') +
      '<div class="choice-grid">' +
      '<button class="choice" data-act="go" data-r="newHousehold"><span class="choice-ico">🏠</span><b>פתיחת משק בית חדש</b><span>הנתונים יישמרו בגיליון ב־Google Drive שלך. אתה הבעלים ומזמין את מי שתרצה.</span></button>' +
      '<button class="choice" data-act="go" data-r="join"><span class="choice-ico">🔑</span><b>הצטרפות למשק בית קיים</b><span>קיבלת קישור הזמנה או קישור בקשת הצטרפות? הדבק אותו כאן. גישה ניתנת רק באישור מנהל.</span></button>' +
      '</div>' +
      (A.hh ? '<p class="center"><button class="btn ghost" data-act="go" data-r="home">חזרה ל"' + h(A.hh.name) + '"</button></p>' : '');
  }

  // ------------------------------------------------------------------
  // פתיחת משק בית חדש — אשף
  // ------------------------------------------------------------------
  function newHousehold() {
    var cid = Auth.clientId(), tpl = App.CFG.templateCopyUrl, email = (Auth.user() || {}).email;
    return '<div class="wizard"><button class="link" data-act="go" data-r="welcome">→ חזרה</button><h1>פתיחת משק בית חדש</h1>' +
      '<p class="lead small">משק הבית יישב בגיליון Google ב־Drive שלך (' + h(email) + '), עם שרת קטן בתוך הגיליון שרץ בהרשאות שלך. ' +
      'חברים שתזמין ייכנסו רק דרך האפליקציה — הם לא מקבלים גישה ישירה לגיליון ולא יכולים לשתף אותו הלאה. פעם אחת, כ־5 דקות.</p>' +
      '<ol class="steps">' +
      '<li><b>יצירת הגיליון.</b> ' + (tpl ? '<a class="btn" href="' + h(tpl) + '" target="_blank" rel="noopener">צור עותק של התבנית ב־Drive שלי</a> ואשר "יצירת עותק".'
        : 'צור גיליון Google חדש, פתח <i>תוספים › Apps Script</i>, והדבק את קובצי השרת מהתיקייה <code>apps-script</code> (מפורט בהוראות ההתקנה).') + '</li>' +
      '<li><b>הקמה.</b> בגיליון, רענן את הדף, ובתפריט <i>מאזן › 1. הקמה</i> אשר את ההרשאות. כשתתבקש, הדבק את מזהה הלקוח:' +
      '<div class="copybox"><code>' + h(cid) + '</code><button class="btn small" data-act="copyText" data-t="' + h(cid) + '">העתק</button></div></li>' +
      '<li><b>פריסה.</b> בעורך Apps Script: <i>Deploy › New deployment</i> › סוג <i>Web app</i> · Execute as: <b>Me</b> · Who has access: <b>Anyone</b> › Deploy › העתק את ה־Web app URL.' +
      '<p class="small muted">"Anyone" נדרש כדי שהאפליקציה תוכל לפנות לשרת. זה לא חושף נתונים: השרת דוחה כל בקשה בלי התחברות Google מאומתת של חבר במשק הבית.</p></li>' +
      '<li><b>חיבור.</b><form id="nhform" class="form">' +
      '<label>כתובת השרת (Web app URL)<input name="url" dir="ltr" required placeholder="https://script.google.com/macros/s/…/exec"></label>' +
      '<label>שם משק הבית<input name="name" required maxlength="40" placeholder="למשל: משפחת כהן"></label>' +
      '<label>השם שלך כפי שיוצג לחברים<input name="displayName" maxlength="30" value="' + h(((Auth.user() || {}).name || '').split(' ')[0]) + '"></label>' +
      '<button class="btn primary">בדוק וחבר</button><p id="nherr" class="bad small"></p></form></li></ol></div>';
  }
  newHousehold.mount = function (root) {
    var f = $('#nhform', root);
    f.onsubmit = function (e) {
      e.preventDefault();
      var url = f.url.value.trim(), btn = $('button.primary', f), err = $('#nherr', root);
      err.textContent = '';
      if (!validServerUrl(url)) { err.textContent = 'הכתובת צריכה להיות בצורה https://script.google.com/macros/s/…/exec'; return; }
      busy(btn, true);
      App.api(url, { action: 'me' }).then(function (me) {
        if (!me.ok) throw new Error(errText(me));
        if (me.membership) return me.membership; // כבר קיים — מחברים
        if (!me.canClaim) throw new Error(me.claimed ? ERR.claimed + ' אם אתה חבר בו, בקש מהמנהל הזמנה.' : ERR.not_owner);
        return App.api(url, { action: 'createHousehold', name: f.name.value, displayName: f.displayName.value }).then(function (r) {
          if (!r.ok) throw new Error(errText(r));
          r.household.fresh = true;
          return r.household;
        });
      }).then(function (hh) {
        var fresh = hh.fresh; delete hh.fresh;
        hh.serverUrl = url;
        return App.addHousehold(hh).then(function () {
          if (fresh) return Forms.seedNewHousehold().then(function () { App.go('firstSetup'); });
          App.go('home');
        });
      }).catch(function (e2) { err.textContent = e2.message === 'Failed to fetch' ? 'לא הצלחתי להגיע לשרת. בדוק את הכתובת ושהפריסה היא Web app עם גישה Anyone.' : e2.message; })
        .then(function () { busy(btn, false); });
    };
  };

  // ------------------------------------------------------------------
  // הצטרפות
  // ------------------------------------------------------------------
  function join() {
    var l = A.pendingLink;
    var kindText = !l ? '' : l.kind === 'invite' ? 'קיבלת הזמנה למשק בית.' : l.kind === 'join' ? 'זה קישור לבקשת הצטרפות. מנהל משק הבית יצטרך לאשר אותך.' : 'זה קישור למשק בית — מתאים למכשיר נוסף של חבר קיים.';
    return '<div class="wizard"><button class="link" data-act="go" data-r="welcome">→ חזרה</button><h1>הצטרפות למשק בית</h1>' +
      '<p class="muted small">מחובר כ־' + h((Auth.user() || {}).email) + '. הגישה ניתנת רק לחשבון הזה, ורק באישור מנהל.</p>' +
      '<form id="jform" class="form">' +
      (l ? '<div class="card info">' + h(kindText) + '</div><input type="hidden" name="link" value="' + h(App.makeLink(l.kind, linkObj(l))) + '">'
        : '<label>קישור שקיבלת<input name="link" dir="ltr" required placeholder="הדבק כאן את הקישור"></label>') +
      '<div id="jextra"></div><label>השם שלך כפי שיוצג לחברים<input name="displayName" maxlength="30" value="' + h(((Auth.user() || {}).name || '').split(' ')[0]) + '"></label>' +
      (!l || l.kind === 'join' ? '<label>הודעה למנהל (לא חובה)<input name="message" maxlength="200"></label>' : '') +
      '<button class="btn primary">' + (l && l.kind === 'invite' ? 'קבל את ההזמנה' : 'המשך') + '</button><p id="jerr" class="bad small"></p><p id="jok" class="ok small"></p></form></div>';
  }
  function linkObj(l) { var o = {}; for (var k in l) if (k !== 'kind') o[k] = l[k]; return o; }
  join.mount = function (root) {
    var f = $('#jform', root);
    f.onsubmit = function (e) {
      e.preventDefault();
      var err = $('#jerr', root), okEl = $('#jok', root), btn = $('button.primary', f);
      err.textContent = ''; okEl.textContent = '';
      var l = App.parseLink(f.link.value);
      if (!l || !l.s || !validServerUrl(l.s)) { err.textContent = 'הקישור לא תקין. בקש מהמנהל לשלוח אותו שוב.'; return; }
      busy(btn, true);
      var p;
      if (l.kind === 'invite') {
        p = App.api(l.s, { action: 'acceptInvite', token: l.t, displayName: f.displayName.value }).then(function (r) {
          if (!r.ok) throw new Error(errText(r) + ' (מחובר כ־' + (Auth.user() || {}).email + ')');
          r.household.serverUrl = l.s; A.pendingLink = null;
          return App.addHousehold(r.household).then(function () { App.go('home'); App.toast('הצטרפת ל"' + r.household.name + '"'); });
        });
      } else if (l.kind === 'join') {
        p = App.api(l.s, { action: 'me' }).then(function (me) {
          if (me.ok && me.membership) { me.membership.serverUrl = l.s; A.pendingLink = null; return App.addHousehold(me.membership).then(function () { App.go('home'); }); }
          return App.api(l.s, { action: 'requestJoin', code: l.c, displayName: f.displayName.value, message: f.message ? f.message.value : '' }).then(function (r) {
            if (!r.ok) throw new Error(errText(r));
            A.meta.pendingJoins = (A.meta.pendingJoins || []).filter(function (x) { return x.s !== l.s; });
            A.meta.pendingJoins.push({ s: l.s, label: l.n || 'משק בית', at: new Date().toISOString() });
            A.pendingLink = null;
            App.saveMeta();
            okEl.textContent = r.message + ' אחרי האישור, פתח את האפליקציה ולחץ "בדוק אם אושרתי".';
          });
        });
      } else {
        p = App.api(l.s, { action: 'me' }).then(function (me) {
          if (!me.ok) throw new Error(errText(me));
          if (!me.membership) throw new Error('לחשבון ' + (Auth.user() || {}).email + ' אין גישה למשק הבית הזה. בקש הזמנה מהמנהל.');
          me.membership.serverUrl = l.s; A.pendingLink = null;
          return App.addHousehold(me.membership).then(function () { App.go('home'); });
        });
      }
      p.catch(function (e2) { err.textContent = e2.message === 'Failed to fetch' ? 'לא הצלחתי להגיע לשרת של משק הבית. בדוק חיבור לאינטרנט.' : e2.message; })
        .then(function () { busy(btn, false); });
    };
  };

  // ------------------------------------------------------------------
  // ניהול משק הבית והחברים
  // ------------------------------------------------------------------
  var ROLE_OPTS = [['viewer', 'צופה — קריאה בלבד'], ['member', 'חבר — הוספה ועריכת תנועות'], ['manager', 'מנהל — הכול + ניהול חברים']];
  function roleSelect(name, cur, allowOwner) {
    var opts = ROLE_OPTS.concat(allowOwner ? [['owner', 'בעלים']] : []);
    return '<select name="' + h(name) + '">' + opts.map(function (o) { return '<option value="' + h(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
  }

  function members() {
    return '<h1>משק הבית והחברים</h1><div id="mbody"><div class="card"><div class="spinner"></div> טוען…</div></div>';
  }
  members.mount = function (root) { loadMembers(root); };

  function loadMembers(root) {
    var box = $('#mbody', root || document);
    App.hhApi({ action: 'members' }).then(function (r) {
      if (!r.ok) { box.innerHTML = '<div class="card bad">' + h(errText(r)) + '</div>'; return; }
      A.hh.role = r.household.role; A.hh.name = r.household.name; App.saveMeta();
      box.innerHTML = renderMembers(r);
      bindMembers(box, r);
    }, function (e) { box.innerHTML = '<div class="card bad">' + h(e.message) + ' — ניהול חברים דורש חיבור לאינטרנט.</div>'; });
  }

  function renderMembers(r) {
    var mgr = App.can('manage'), own = App.can('owner'), me = (Auth.user() || {}).email;
    var hh = r.household, out = '';
    out += '<div class="card"><div class="row-between"><div><h2>' + h(hh.name) + '</h2><span class="muted small">התפקיד שלך: ' + h(hh.roleHe) + '</span></div>' +
      (mgr ? '<button class="btn small ghost" data-act="renameHH">שינוי שם</button>' : '') + '</div>' +
      '<p class="small">קישור משק הבית למכשיר נוסף שלך (לא נותן גישה לאחרים):</p>' +
      '<div class="copybox"><code>' + h(App.makeLink('hh', { s: A.hh.serverUrl })) + '</code><button class="btn small" data-act="copyText" data-t="' + h(App.makeLink('hh', { s: A.hh.serverUrl })) + '">העתק</button></div></div>';

    out += '<div class="card"><h3>חברים</h3><div class="list">' + r.members.map(function (m) {
      var isMe = m.id === r.myMemberId;
      var line = '<div class="member' + (m.status !== 'active' ? ' inactive' : '') + '"><div><b>' + h(m.name) + (isMe ? ' (את/ה)' : '') + '</b> · ' + h(m.roleHe) + (m.isDriveOwner ? ' · בעל הגיליון' : '') +
        (m.status !== 'active' ? ' · <span class="muted">' + (m.status === 'removed' ? 'הוסר' : 'עזב') + (m.removedBy ? ' ע״י ' + h(m.removedBy) : '') + '</span>' : '') +
        (m.email ? '<div class="small muted">' + h(m.email) + (m.approvedBy ? ' · אושר ע״י ' + h(m.approvedBy) : '') + (m.invitedBy ? ' · הוזמן ע״י ' + h(m.invitedBy) : '') + '</div>' : '') + '</div>';
      if (mgr && m.status === 'active' && !isMe && !m.isDriveOwner) {
        line += '<div class="member-actions">' + roleSelect('role-' + m.id, m.role, false) +
          '<button class="btn small ghost" data-mact="role" data-id="' + h(m.id) + '">עדכן</button>' +
          '<button class="btn small danger ghost" data-mact="remove" data-id="' + h(m.id) + '" data-name="' + h(m.name) + '">הסר</button>' +
          '</div>';
      }
      return line + '</div>';
    }).join('') + '</div></div>';

    if (mgr) {
      out += '<div class="card"><h3>הזמנת חבר לפי מייל</h3><form id="invform" class="form row-wrap">' +
        '<input name="email" type="email" required placeholder="כתובת Gmail / Google של המוזמן" dir="ltr">' + roleSelect('role', 'member', false) +
        '<button class="btn primary">צור הזמנה</button></form><div id="invres"></div>' +
        '<p class="small muted">הקישור חד־פעמי, תקף 7 ימים, ועובד רק כשנכנסים עם חשבון Google של המייל שהוזמן.</p>';
      var inv = (r.invites || []).slice().reverse();
      if (inv.length) out += '<div class="list small">' + inv.map(function (i) {
        return '<div class="row-between"><span>' + h(i.email) + ' · ' + h(i.roleHe) + ' · ' + h(i.state) + ' · ע״י ' + h(i.createdBy) + '</span>' +
          (i.state === 'ממתינה' ? '<button class="btn small ghost" data-mact="revoke" data-id="' + h(i.inviteId) + '">בטל</button>' : '') + '</div>';
      }).join('') + '</div>';
      out += '</div>';

      var reqs = (r.requests || []).filter(function (q) { return q.status === 'pending'; });
      var joinLink = App.makeLink('join', { s: A.hh.serverUrl, c: hh.joinCode, n: hh.name });
      out += '<div class="card"><h3>בקשות הצטרפות' + (reqs.length ? ' <span class="badge">' + reqs.length + '</span>' : '') + '</h3>' +
        (reqs.length ? reqs.map(function (q) {
          return '<div class="request"><div><b>' + h(q.name) + '</b> · ' + h(q.email) + (q.message ? '<div class="small">"' + h(q.message) + '"</div>' : '') + '</div>' +
            '<div class="member-actions">' + roleSelect('qrole-' + q.requestId, 'member', false) + '<button class="btn small primary" data-mact="approve" data-id="' + h(q.requestId) + '">אשר</button>' +
            '<button class="btn small ghost" data-mact="reject" data-id="' + h(q.requestId) + '">דחה</button></div></div>';
        }).join('') : '<p class="muted small">אין בקשות ממתינות.</p>') +
        '<p class="small">קישור לבקשת הצטרפות (נותן רק אפשרות <i>לבקש</i> — לא גישה):</p><div class="copybox"><code>' + h(joinLink) + '</code>' +
        '<button class="btn small" data-act="copyText" data-t="' + h(joinLink) + '">העתק</button></div>' +
        '<p class="small muted">קוד: <b dir="ltr">' + h(hh.joinCode) + '</b> · <button class="link" data-mact="newcode">החלף קוד</button> (הקישור הישן יפסיק לעבוד)</p></div>';
    }
    out += '<div class="card"><div class="row-wrap">' + (mgr ? '<button class="btn ghost" data-act="go" data-r="audit">יומן ביקורת</button>' : '') +
      (own ? '<button class="btn ghost" data-act="transferInfo">העברה לחשבון Google אחר</button><button class="btn danger ghost" data-mact="deleteHH">מחיקת משק הבית</button>'
        : '<button class="btn ghost" data-mact="leave">עזיבת משק הבית</button>') +
      '<button class="btn ghost" data-act="go" data-r="welcome">משק בית נוסף</button></div></div>';
    return out;
  }

  function bindMembers(box, r) {
    var f = $('#invform', box);
    if (f) f.onsubmit = function (e) {
      e.preventDefault();
      var btn = $('button', f); busy(btn, true);
      App.hhApi({ action: 'invite', email: f.email.value, role: f.role.value }).then(function (res) {
        busy(btn, false);
        if (!res.ok) return App.toast(errText(res), null, null, 'bad');
        var link = App.makeLink('invite', { s: A.hh.serverUrl, t: res.token });
        $('#invres', box).innerHTML = '<div class="card info"><p>ההזמנה ל־' + h(res.email) + ' מוכנה. שלח את הקישור (וואטסאפ/מייל). הוא מופיע רק עכשיו.</p>' +
          '<div class="copybox"><code>' + h(link) + '</code></div><div class="row-wrap"><button class="btn small" data-act="copyText" data-t="' + h(link) + '">העתק</button>' +
          '<button class="btn small primary" data-share="' + h(link) + '">שתף</button></div></div>';
        $('[data-share]', box).onclick = function () { share('הזמנה ל' + A.hh.name, 'הוזמנת למשק הבית "' + A.hh.name + '" באפליקציית מאזן. היכנס עם חשבון Google ' + res.email + ':', link); };
        f.reset();
      });
    };
    $$('[data-mact]', box).forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.id, act = b.dataset.mact, p;
        if (act === 'role') p = App.hhApi({ action: 'changeRole', memberId: id, role: $('[name="role-' + id + '"]', box).value });
        else if (act === 'remove') p = App.confirmBox('הסרת חבר', '<p>להסיר את ' + h(b.dataset.name) + '? הגישה תיחסם מיד, גם אם האפליקציה פתוחה אצלו, והנתונים יימחקו מהמכשיר שלו בפנייה הבאה.</p>', 'הסר', { danger: true })
          .then(function (ok) { return ok && App.hhApi({ action: 'removeMember', memberId: id }); });
        else if (act === 'revoke') p = App.hhApi({ action: 'revokeInvite', inviteId: id });
        else if (act === 'approve') p = App.hhApi({ action: 'decideRequest', requestId: id, approve: true, role: $('[name="qrole-' + id + '"]', box).value });
        else if (act === 'reject') p = App.hhApi({ action: 'decideRequest', requestId: id, approve: false });
        else if (act === 'newcode') p = App.confirmBox('קוד חדש', '<p>קישורי בקשת ההצטרפות הקודמים יפסיקו לעבוד.</p>', 'החלף').then(function (ok) { return ok && App.hhApi({ action: 'newJoinCode' }); });
        else if (act === 'leave') {
          var meM = { id: r.myMemberId };
          p = App.confirmBox('עזיבת משק הבית', '<p>לעזוב את "' + h(A.hh.name) + '"? הנתונים יימחקו מהמכשיר הזה. כדי לחזור תצטרך הזמנה חדשה.</p>', 'עזוב', { danger: true })
            .then(function (ok) { if (!ok) return; if (!meM) throw new Error('לא נמצא'); return App.hhApi({ action: 'removeMember', memberId: meM.id }).then(function (res) { if (res.ok) App.onRemoved(); return res; }); });
        } else if (act === 'deleteHH') {
          p = new Promise(function (resolve) {
            App.openSheet('<p>לפני המחיקה ייווצר <b>עותק ארכיון מלא</b> של הגיליון בתיקיית הגיבויים ב־Drive שלך. אחר כך <b>כל הנתונים, החברים, ההזמנות והבקשות יימחקו</b> מהגיליון, וכל החברים ינותקו מיד.</p>' +
              '<p class="small">פתיחה מחדש באותו שרת מתחילה מאפס. החזרה מכוונת: שחזור מגיבוי מוצפן, או פריסה של עותק הארכיון כשרת.</p><form class="form" id="delf"><label>הקלד את שם משק הבית לאישור<input name="n" required></label><button class="btn danger">מחק</button></form>', {
              title: 'מחיקת משק הבית', onMount: function (w) {
                $('#delf', w).onsubmit = function (e) { e.preventDefault(); var n = this.n.value; App.closeSheet(); resolve(App.hhApi({ action: 'deleteHousehold', confirmName: n }).then(function (res) { if (res.ok) App.onRemoved(); return res; })); };
              }
            });
          });
        }
        Promise.resolve(p).then(function (res) {
          if (!res) return;
          if (!res.ok) App.toast(errText(res), null, null, 'bad');
          else { App.toast('בוצע'); loadMembers(); }
        }, function (e) { App.toast(e.message, null, null, 'bad'); });
      };
    });
  }

  function audit() { return '<h1>יומן ביקורת</h1><p class="muted small">מי הוזמן, מי אישר, ומי הוסיף או ערך כל רשומה. 300 האירועים האחרונים.</p><div id="abody"><div class="spinner"></div></div>'; }
  audit.mount = function (root) {
    App.hhApi({ action: 'audit', limit: 300 }).then(function (r) {
      var box = $('#abody', root);
      if (!r.ok) { box.innerHTML = '<div class="card bad">' + h(errText(r)) + '</div>'; return; }
      var ACT = { create: 'יצירה', update: 'עריכה', 'delete': 'מחיקה', conflict: 'קונפליקט', rejected: 'נדחה', noop: 'ללא שינוי', restore: 'שחזור', 'manual-edit': 'עריכה ידנית בגיליון' };
      box.innerHTML = '<div class="audit">' + r.log.map(function (l) {
        var ent = SCHEMA.ENTITIES[l.entity] ? SCHEMA.ENTITIES[l.entity].title : l.entity === 'members' ? 'חברות' : l.entity;
        return '<div class="audit-row' + (l.action === 'conflict' || l.action === 'rejected' ? ' warn' : '') + '"><div class="small muted">' + U.fmtDateTime(l.time) + ' · ' + h(l.user) + (l.deviceId ? ' · ' + h(l.deviceId) : '') + '</div>' +
          '<div><b>' + h(ACT[l.action] || l.action) + '</b> · ' + h(ent || '') + (l.version ? ' · גרסה ' + l.version : '') + '</div>' + (l.details ? '<div class="small">' + h(l.details) + '</div>' : '') + '</div>';
      }).join('') + '</div>';
    }, function (e) { $('#abody', root).innerHTML = '<div class="card bad">' + h(e.message) + '</div>'; });
  };

  var actions = {
    transferInfo: function () {
      App.openSheet('<p><b>הבעלים של משק הבית הוא תמיד מי שהגיליון והשרת נמצאים ב־Drive שלו</b> — כי הוא שולט בפועל בקובץ, בסקריפט ובגיבויים. לכן אין "העברת בעלות" בלחיצה.</p>' +
        '<ol class="small"><li>כאן: עוד › ייצוא וגיבוי › <b>גיבוי מלא מוצפן</b>, ושלח את הקובץ והסיסמה (בנפרד) לבעלים החדש.</li>' +
        '<li>הבעלים החדש: <b>פתיחת משק בית חדש</b> ב־Drive שלו (עותק תבנית + פריסה), ואז <b>שחזור מגיבוי</b> של הקובץ.</li>' +
        '<li>הבעלים החדש מזמין את בני הבית מחדש.</li><li>כאן: <b>מחיקת משק הבית</b> (נוצר ארכיון אצלך, והנתונים נמחקים מהגיליון שלך).</li></ol>' +
        '<p class="hint">הגיבויים הישנים שנשארים ב־Drive שלך שייכים לך — אפשר למחוק אותם ידנית מהתיקייה "מאזן — גיבויים".</p>', { title: 'העברת משק הבית לחשבון אחר' });
    },
    copyText: function (el) { copy(el.dataset.t); },
    signOut: function () { Auth.signOut(); App.go('login'); },
    renameHH: function () {
      var n = prompt('שם חדש למשק הבית', A.hh.name);
      if (!n) return;
      App.hhApi({ action: 'renameHousehold', name: n }).then(function (r) { if (r.ok) { A.hh.name = n; App.saveMeta(); App.render(); } else App.toast(errText(r), null, null, 'bad'); });
    },
    checkJoin: function (el) {
      var p = A.meta.pendingJoins[+el.dataset.i];
      App.api(p.s, { action: 'me' }).then(function (me) {
        if (me.ok && me.membership) {
          A.meta.pendingJoins.splice(+el.dataset.i, 1);
          me.membership.serverUrl = p.s;
          App.addHousehold(me.membership).then(function () { App.go('home'); App.toast('אושרת! ברוך הבא ל"' + me.membership.name + '"'); });
        } else App.toast(me.ok && me.requests && me.requests.length ? 'הבקשה עדיין ממתינה לאישור' : 'הבקשה לא אושרה או שאינה קיימת עוד');
      }, function (e) { App.toast(e.message, null, null, 'bad'); });
    }
  };

  return { login: login, welcome: welcome, newHousehold: newHousehold, join: join, members: members, audit: audit, actions: actions, errText: errText };
})();
