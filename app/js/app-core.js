/*
 * app-core.js — שלד האפליקציה: מצב, אתחול, משקי בית במכשיר, חיבור לשרת, סנכרון, ניווט ורכיבי ממשק כלליים.
 * המסכים עצמם ב-app-screens.js, הטפסים ב-app-forms.js, ניהול משק הבית ב-app-household.js.
 */
var App = (function () {
  'use strict';
  var CFG = window.MAZAN_CONFIG || {};
  var A = {
    meta: null,        // {deviceId, deviceName, households:[{householdId,name,role,serverUrl}], current, theme, recentCats, lastAccount, clientId}
    engine: null,      // מנוע הסנכרון של משק הבית הנוכחי
    hh: null,          // משק הבית הנוכחי
    route: 'home',
    params: {},
    version: 0,        // מונה שינויים בנתונים (לזיכרון החישובים)
    memo: {},
    pendingLink: null, // קישור הזמנה/הצטרפות שהגיע בכתובת
    devMode: false
  };

  // ------------------------------------------------------------------
  // עזרים
  // ------------------------------------------------------------------
  var h = U.esc;
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function money(ag, opts) {
    opts = opts || {};
    var cls = 'num' + (ag < 0 ? ' neg' : ag > 0 && opts.sign ? ' pos' : '') + (opts.cls ? ' ' + opts.cls : '');
    return '<span class="' + h(cls) + '">' + h(U.fmtAg(ag, { sign: opts.sign })) + '</span>';
  }
  function today() { return U.today(); }
  function data() { return A.engine ? memo('data', function () { return A.engine.data(); }) : emptyData(); }
  function emptyData() { var d = {}; SCHEMA.ENTITY_NAMES.forEach(function (e) { d[e] = []; }); return d; }
  /** חישוב עם זיכרון עד לשינוי הבא בנתונים */
  function memo(key, fn) {
    var tag = A.version + '@' + today();
    if (A.memoTag !== tag) { A.memo = {}; A.memoTag = tag; } // הנתונים או היום השתנו — מחשבים מחדש
    if (!(key in A.memo)) A.memo[key] = fn();
    return A.memo[key];
  }
  function settings() { return memo('settings', function () { return CALC.settingsOf(data()); }); }
  function cats(kind) {
    return CALC.live(data().categories).filter(function (c) { return !c.archived && (!kind || c.kind === kind); })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0) || (a.name < b.name ? -1 : 1); });
  }
  function accounts(all) {
    return CALC.live(data().accounts).filter(function (a) { return all || !a.archived; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  }
  function catById(id) { return CALC.live(data().categories).filter(function (c) { return c.id === id; })[0] || null; }
  function accById(id) { return CALC.live(data().accounts).filter(function (a) { return a.id === id; })[0] || null; }
  function catName(id) { var c = catById(id); return c ? (c.icon ? c.icon + ' ' : '') + c.name : 'ללא קטגוריה'; }
  function accName(id) { var a = accById(id); return a ? a.name : '—'; }
  function role() { return A.hh ? A.hh.role : null; }
  function can(what) {
    var r = { viewer: 1, member: 2, manager: 3, owner: 4 }[role()] || 0;
    if (what === 'tx') return r >= 2;
    if (what === 'manage') return r >= 3;
    if (what === 'owner') return r >= 4;
    return r >= 1;
  }

  // ------------------------------------------------------------------
  // הודעות, חלונות ואישורים
  // ------------------------------------------------------------------
  var toastTimer = null;
  function toast(msg, actionLabel, action, kind) {
    var el = $('#toast');
    el.className = 'toast show ' + (kind || '');
    el.innerHTML = '<span>' + h(msg) + '</span>' + (actionLabel ? '<button class="toast-btn">' + h(actionLabel) + '</button>' : '');
    if (actionLabel) $('.toast-btn', el).onclick = function () { el.className = 'toast'; action(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, actionLabel ? 6000 : 3000);
  }

  var sheetStack = [];
  function openSheet(html, opts) {
    opts = opts || {};
    var wrap = document.createElement('div');
    wrap.className = 'sheet-wrap' + (opts.full ? ' full' : '') + (opts.cls ? ' ' + opts.cls : '');
    wrap.innerHTML = '<div class="sheet-backdrop"></div><div class="sheet" role="dialog" aria-modal="true">' +
      (opts.title ? '<div class="sheet-head"><h2>' + h(opts.title) + '</h2><button class="icon-btn" data-close aria-label="סגור">✕</button></div>' : '') +
      '<div class="sheet-body">' + html + '</div></div>';
    document.body.appendChild(wrap);
    sheetStack.push(wrap);
    requestAnimationFrame(function () { wrap.classList.add('open'); });
    $('.sheet-backdrop', wrap).onclick = function () { if (!opts.modal) closeSheet(); };
    $$('[data-close]', wrap).forEach(function (b) { b.onclick = function () { closeSheet(); }; });
    if (opts.onMount) opts.onMount(wrap);
    return wrap;
  }
  function closeSheet(all) {
    do {
      var w = sheetStack.pop();
      if (!w) return;
      w.classList.remove('open');
      (function (x) { setTimeout(function () { x.remove(); }, 180); })(w);
    } while (all && sheetStack.length);
  }
  function topSheet() { return sheetStack[sheetStack.length - 1] || null; }

  function confirmBox(title, body, okLabel, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var done = false;
      openSheet('<div class="confirm">' + (body || '') + '</div><div class="row-btns">' +
        '<button class="btn ' + (opts.danger ? 'danger' : 'primary') + '" data-ok>' + h(okLabel || 'אישור') + '</button>' +
        '<button class="btn ghost" data-cancel>' + h(opts.cancelLabel || 'ביטול') + '</button></div>', {
        title: title, modal: true,
        onMount: function (w) {
          $('[data-ok]', w).onclick = function () { done = true; closeSheet(); resolve(true); };
          $('[data-cancel]', w).onclick = function () { done = true; closeSheet(); resolve(false); };
          $$('[data-close]', w).forEach(function (b) { b.onclick = function () { if (!done) { closeSheet(); resolve(false); } }; });
        }
      });
    });
  }

  // ------------------------------------------------------------------
  // מטא־נתונים של המכשיר
  // ------------------------------------------------------------------
  function saveMeta() { return LocalDB.set('meta', A.meta); }
  function loadMeta() {
    return LocalDB.get('meta').then(function (m) {
      A.meta = m || {};
      if (!A.meta.deviceId) A.meta.deviceId = 'dev-' + U.uuid().slice(0, 8);
      if (!A.meta.deviceName) A.meta.deviceName = guessDeviceName();
      A.meta.households = A.meta.households || [];
      A.meta.recentCats = A.meta.recentCats || [];
      return saveMeta();
    });
  }
  function guessDeviceName() {
    var ua = navigator.userAgent;
    return /Android/.test(ua) ? 'אנדרואיד' : /iPhone|iPad/.test(ua) ? 'אייפון' : /Windows/.test(ua) ? 'מחשב Windows' : /Mac/.test(ua) ? 'מק' : 'מכשיר';
  }

  // ------------------------------------------------------------------
  // תקשורת עם השרת
  // ------------------------------------------------------------------
  function transportFor(url) {
    return function (payload) {
      return fetch(url, {
        method: 'POST', redirect: 'follow', cache: 'no-store',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // בלי preflight — כך Apps Script מקבל את הבקשה
        body: JSON.stringify(payload)
      }).then(function (r) {
        if (!r.ok) throw new Error('השרת החזיר ' + r.status);
        return r.json();
      });
    };
  }
  /** קריאה לשרת שלא דרך מנוע הסנכרון (ניהול חברים, הצטרפות וכו׳) */
  function api(url, payload) {
    return Auth.getToken().then(function (tok) {
      payload.idToken = tok;
      payload.deviceId = A.meta.deviceId;
      payload.api = SCHEMA.API_VERSION; payload.appVersion = SCHEMA.APP_VERSION;
      return transportFor(url)(payload);
    }).then(function (res) {
      var vp = SCHEMA.serverVersionProblem(res);
      if (vp) return { ok: false, code: 426, errorCode: vp.errorCode, error: vp.error, server: res && res.server };
      if (!res.ok && res.errorCode === 'not_member' && A.hh && url === A.hh.serverUrl) onRemoved();
      return res;
    });
  }
  function hhApi(payload) {
    payload.householdId = A.hh.householdId;
    return api(A.hh.serverUrl, payload);
  }

  // ------------------------------------------------------------------
  // משק הבית הנוכחי
  // ------------------------------------------------------------------
  function openHousehold(hh) {
    if (hh && typeof PushClient !== 'undefined') setTimeout(function () { PushClient.renewIfNeeded(); }, 8000); // חידוש אסימון מכשיר לפני שפג
    if (A.engineOff) { A.engineOff(); A.engineOff = null; }
    A.hh = hh;
    A.meta.current = hh ? hh.householdId : null;
    saveMeta();
    if (!hh) { A.engine = null; return Promise.resolve(); }
    var key = 'hh:' + hh.householdId, hid = hh.householdId, idb = true;
    var eng = SyncEngine.create({
      load: function () {
        return LocalDB.hasIDB().then(function (has) {
          idb = has;
          return LocalDB.get(key).then(function (meta) {
            if (!meta || !idb) return meta;
            var legacy = meta.records && Object.keys(meta.records).some(function (e) { return Object.keys(meta.records[e] || {}).length; });
            if (legacy) { // מעבר מגרסה קודמת ששמרה הכול במפתח אחד
              var recs = meta.records, m2 = {}; for (var k in meta) if (k !== 'records') m2[k] = meta[k];
              return LocalDB.saveRecords(hid, null, recs).then(function () { return LocalDB.set(key, m2); }).then(function () { return meta; });
            }
            return LocalDB.loadRecords(hid).then(function (recs) { meta.records = recs || {}; return meta; });
          });
        });
      },
      persist: function (s, ch) {
        if (!idb) return LocalDB.set(key, s);
        var meta = {}; for (var k in s) if (k !== 'records') meta[k] = s[k];
        // קודם הרשומות, אחר כך מצב הסנכרון — כך תור השליחה לא מצביע על רשומה שלא נשמרה
        var p = ch && ch.full ? LocalDB.saveRecords(hid, null, s.records)
          : (ch && ch.records && ch.records.length ? LocalDB.saveRecords(hid, ch.records.map(function (c) { return [c[0], c[1], (s.records[c[0]] || {})[c[1]] || null]; })) : Promise.resolve());
        return p.then(function () { return LocalDB.set(key, meta); });
      },
      transport: transportFor(hh.serverUrl),
      getToken: function () { return Auth.getToken(); },
      deviceId: A.meta.deviceId,
      userLabel: (Auth.user() || {}).name || '',
      householdId: hh.householdId,
      isOnline: function () { return navigator.onLine !== false; }
    });
    A.engine = eng;
    return eng.init().then(function () {
      A.engineOff = eng.on(function (what, st) {
        if (what === 'data') { A.version++; scheduleRender(); }
        if (what === 'status') { renderStatus(); if (st.info && st.info.role && A.hh && st.info.role !== A.hh.role) { A.hh.role = st.info.role; A.hh.name = st.info.householdName || A.hh.name; saveMeta(); scheduleRender(); } }
        if (what === 'purged') onRemoved();
      });
      A.version++;
    });
  }

  function onRemoved() {
    var hh = A.hh;
    if (!hh) return;
    LocalDB.clearHousehold(hh.householdId);
    A.meta.households = A.meta.households.filter(function (x) { return x.householdId !== hh.householdId; });
    saveMeta();
    var next = A.meta.households[0] || null;
    openHousehold(next).then(function () {
      go(next ? 'home' : 'welcome');
      toast('הגישה שלך למשק הבית "' + hh.name + '" הוסרה. הנתונים נמחקו מהמכשיר.', null, null, 'warn');
    });
  }

  function addHousehold(hh) {
    A.meta.households = A.meta.households.filter(function (x) { return x.householdId !== hh.householdId; });
    A.meta.households.push(hh);
    return saveMeta().then(function () { return openHousehold(hh); }).then(function () { return sync(); });
  }

  // ------------------------------------------------------------------
  // סנכרון
  // ------------------------------------------------------------------
  var syncTimer = null;
  function sync(o) {
    if (!A.engine || !Auth.signedIn()) { renderStatus(); return Promise.resolve(); }
    var eng = A.engine;
    return eng.sync(o).then(function (st) {
      renderStatus();
      if (eng !== A.engine) return st; // משק הבית התחלף/הוסר בזמן הסנכרון
      var rej = eng.rejected();
      if (rej.length && !A.shownRejected) {
        A.shownRejected = true;
        toast(rej.length + ' שינויים נדחו בשרת — פרטים בהגדרות › סנכרון', 'הצג', function () { go('sync'); }, 'warn');
      }
      return st;
    });
  }
  function syncSoon(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(function () { sync(); }, ms || 1200); }

  var STATUS_LABEL = {
    synced: ['מסונכרן', 'ok', 'check'], pending: ['ממתינות', 'warn', 'clock'], offline: ['אופליין', 'muted', 'cloudOff'], error: ['לא סונכרן', 'bad', 'alert'],
    syncing: ['מסנכרן…', 'busy', 'sync'], auth: ['נדרשת התחברות', 'bad', 'alert'], conflict: ['יש קונפליקט', 'bad', 'alert'], local: ['מקומי בלבד', 'muted', 'cloudOff'],
    removed: ['הגישה הוסרה', 'bad', 'alert'], version: ['נדרש עדכון גרסה', 'bad', 'alert'], idle: ['…', 'muted', 'sync']
  };
  function renderStatus() {
    var el = $('#sync-chip');
    if (!el) return;
    if (!A.engine) { el.style.display = 'none'; return; }
    el.style.display = '';
    var st = A.engine.status(), lab = STATUS_LABEL[st.state] || [st.state, 'muted'];
    var txt = st.state === 'pending' ? st.pending + ' ' + lab[0] : lab[0] + (st.state === 'conflict' ? ' (' + st.conflicts + ')' : '');
    if (st.state === 'offline' && st.pending) txt += ' · ' + st.pending;
    el.className = 'sync-chip st-' + lab[1];
    el.innerHTML = Icons.svg(lab[2] || 'sync', { size: 17 }) + '<span>' + h(txt) + '</span>';
    el.setAttribute('aria-label', 'מצב סנכרון: ' + txt);
    el.title = (st.error && st.error.message ? st.error.message + ' · ' : '') + (st.lastSync ? 'סנכרון אחרון: ' + U.fmtDateTime(st.lastSync) : '');
  }

  // ------------------------------------------------------------------
  // ניווט ורינדור
  // ------------------------------------------------------------------
  var renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(function () { renderQueued = false; render(); });
  }
  function go(route, params) {
    A.route = route; A.params = params || {};
    window.scrollTo(0, 0);
    render();
  }

  var NAV = [
    { r: 'home', icon: 'home', label: 'בית' },
    { r: 'tx', icon: 'list', label: 'תנועות' },
    { r: 'add', icon: 'plus', label: 'הוספת הוצאה', big: true },
    { r: 'forecast', icon: 'path', label: 'תחזית' },
    { r: 'more', icon: 'more', label: 'עוד' }
  ];

  function render() {
    var root = $('#app');
    var Screens = window.Screens;
    if (!Auth.signedIn()) A.route = 'login';
    else if (!A.hh && ['welcome', 'newHousehold', 'join', 'login'].indexOf(A.route) < 0) A.route = 'welcome';
    else if (A.route === 'login') A.route = A.hh ? 'home' : 'welcome';
    var fn = Screens[A.route] || Screens.home;
    var bare = ['login', 'welcome', 'newHousehold', 'join'].indexOf(A.route) >= 0;
    var body;
    try { body = fn(A.params); } catch (e) { console.error(e); body = '<div class="card bad">שגיאה בהצגת המסך: ' + h(e.message) + '</div>'; }
    var y = window.scrollY;
    root.innerHTML = (bare ? '' : header()) + '<main id="main" class="' + (bare ? 'bare' : '') + '">' + body + '</main>' + (bare ? '' : nav());
    if (fn.mount) fn.mount(root, A.params);
    bindAddLongPress(root);
    renderStatus();
    if (A.keepScroll) { window.scrollTo(0, y); A.keepScroll = false; }
  }

  function greeting() {
    var hr = new Date().getHours();
    var g = hr < 5 ? 'לילה טוב' : hr < 12 ? 'בוקר טוב' : hr < 17 ? 'צהריים טובים' : hr < 22 ? 'ערב טוב' : 'לילה טוב';
    var me = A.engine && A.engine.info && A.engine.info(), nm = (me && me.user) || ((Auth.user() || {}).name) || '';
    nm = String(nm).split(/[\s@]/)[0];
    return g + (nm ? ', ' + nm : '');
  }
  function header() {
    var multi = A.meta.households.length > 1, home = A.route === 'home';
    return '<header class="topbar"><button class="hh-name" data-act="switchHH" ' + (multi ? '' : 'data-single') + ' aria-label="משק הבית: ' + h(A.hh ? A.hh.name : '') + '">' +
      (home ? '<span class="greet">' + h(greeting()) + '</span><span class="hh-sub">' + h(A.hh ? A.hh.name : '') + (multi ? ' ▾' : '') + '</span>'
        : '<span class="greet">' + h(A.hh ? A.hh.name : '') + (multi ? ' ▾' : '') + '</span>') +
      '</button><button id="sync-chip" class="sync-chip" data-act="syncNow"></button></header>';
  }
  function nav() {
    return '<nav class="bottom-nav" aria-label="ניווט ראשי">' + NAV.map(function (n) {
      if (n.r === 'add' && !can('tx')) return '<span class="nav-item disabled"></span>';
      return '<button class="nav-item' + (n.big ? ' big' : '') + (A.route === n.r ? ' active' : '') + '" data-act="nav" data-r="' + h(n.r) + '" aria-label="' + h(n.label) + '"' +
        (A.route === n.r ? ' aria-current="page"' : '') + (n.big ? ' title="לחיצה: הוצאה · לחיצה ארוכה: הכנסה, העברה, קבועה, ייבוא"' : '') + '>' +
        '<span class="nav-ico">' + Icons.svg(n.icon) + '</span><span class="nav-lbl">' + h(n.label) + '</span></button>';
    }).join('') + '</nav>';
  }
  /** לחיצה ארוכה על +: הכנסה, העברה, קבועה, ייבוא. לחיצה רגילה — הוצאה, בלי תפריט ביניים */
  function bindAddLongPress(root) {
    var b = root.querySelector('.nav-item.big'); if (!b) return;
    var timer = null;
    function start() { delete b.dataset.long; timer = setTimeout(function () { timer = null; b.dataset.long = String(Date.now()); addMenu(); }, 480); }
    function stop() { if (timer) { clearTimeout(timer); timer = null; } }
    b.addEventListener('pointerdown', start); b.addEventListener('pointerup', stop); b.addEventListener('pointerleave', stop); b.addEventListener('pointercancel', stop);
    b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }
  function addMenu() {
    if (navigator.vibrate) try { navigator.vibrate(8); } catch (e) { /* */ }
    var items = [['income', 'income', 'הכנסה'], ['transfer', 'transfer', 'העברה בין חשבונות'], ['refund', 'refund', 'החזר'], ['recurring', 'repeat', 'קבועה חדשה'], ['import', 'upload', 'ייבוא מהבנק / אשראי']];
    openSheet('<div class="add-menu">' + items.map(function (x) {
      return '<button class="list-row" data-add="' + h(x[0]) + '"><span class="row-start">' + Icons.svg(x[1]) + '<span>' + h(x[2]) + '</span></span>' + Icons.svg('chevron', { size: 18 }) + '</button>';
    }).join('') + '</div>', { title: 'הוספה', onMount: function (w) {
      $$('[data-add]', w).forEach(function (el) {
        el.onclick = function () {
          var k = el.dataset.add; closeSheet();
          if (k === 'recurring') return go('recurring');
          if (k === 'import') return go('import');
          setTimeout(function () { Forms.quickAdd(null, { type: k }); }, 190);
        };
      });
    } });
  }

  // ------------------------------------------------------------------
  // פעולות כלליות (לחיצות)
  // ------------------------------------------------------------------
  var Actions = {
    nav: function (el) {
      if (el.dataset.r === 'add') { var lp = +el.dataset.long || 0; delete el.dataset.long; if (Date.now() - lp < 1500) return; return Forms.quickAdd(); }
      go(el.dataset.r);
    },
    go: function (el) { var p = el.dataset.p ? JSON.parse(el.dataset.p) : {}; go(el.dataset.r, p); },
    syncNow: function () {
      var st = A.engine && A.engine.status();
      if (st && st.state === 'auth') return go('login');
      sync().then(function (s) { if (s && s.state === 'synced') toast('מסונכרן ✓'); else if (s && s.error) toast(s.error.message, null, null, 'bad'); });
    },
    switchHH: function (el) {
      if (A.meta.households.length < 2) return;
      openSheet('<div class="list">' + A.meta.households.map(function (x) {
        return '<button class="list-row" data-hh="' + h(x.householdId) + '"><b>' + h(x.name) + '</b><span class="muted">' + h(x.roleHe || '') + '</span></button>';
      }).join('') + '</div>', {
        title: 'משקי הבית שלי', onMount: function (w) {
          $$('[data-hh]', w).forEach(function (b) {
            b.onclick = function () {
              var x = A.meta.households.filter(function (y) { return y.householdId === b.dataset.hh; })[0];
              closeSheet(); openHousehold(x).then(function () { go('home'); sync(); });
            };
          });
        }
      });
    }
  };

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    var fn = Actions[el.dataset.act] || (window.Screens && Screens.actions && Screens.actions[el.dataset.act]) ||
      (window.Forms && Forms.actions && Forms.actions[el.dataset.act]) || (window.HH && HH.actions && HH.actions[el.dataset.act]) ||
      (window.Stage2 && Stage2.actions && Stage2.actions[el.dataset.act]);
    if (fn) { e.preventDefault(); fn(el, e); }
  });

  // ------------------------------------------------------------------
  // קישורים נכנסים: הזמנה / בקשת הצטרפות / משק בית למכשיר נוסף
  // ------------------------------------------------------------------
  function b64urlEncode(obj) {
    var bytes = new TextEncoder().encode(JSON.stringify(obj)), bin = '';
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlDecode(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function appBase() { return location.origin + location.pathname; }
  function makeLink(kind, obj) { return appBase() + '#' + kind + '=' + b64urlEncode(obj); }
  function parseLink(str) {
    var m = String(str || '').match(/#(invite|join|hh)=([A-Za-z0-9_\-]+)/);
    if (!m) return null;
    try { var o = b64urlDecode(m[2]); o.kind = m[1]; return o; } catch (e) { return null; }
  }
  function readHashLink() {
    var l = parseLink(location.hash);
    if (l) { A.pendingLink = l; history.replaceState(null, '', location.pathname + location.search); }
  }

  // ------------------------------------------------------------------
  // אתחול
  // ------------------------------------------------------------------
  function applyTheme() {
    var t = A.meta.theme || 'auto';
    document.documentElement.dataset.theme = t;
  }

  function boot() {
    if ('ontouchstart' in window || navigator.maxTouchPoints > 0) document.documentElement.classList.add('touch');
    A.devMode = /[?&]dev=1/.test(location.search) && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    readHashLink();
    LocalDB.persist();
    Auth.init(CFG.googleClientId);
    Auth.on(function (u) {
      if (A.engine && u) A.engine.setUserLabel(u.name);
      if (u) { sync(); if (A.pendingLink) go('join'); else render(); } else render();
    });
    return loadMeta().then(function () {
      applyTheme();
      var cur = A.meta.households.filter(function (x) { return x.householdId === A.meta.current; })[0] || A.meta.households[0] || null;
      return openHousehold(cur);
    }).then(function () {
      A.route = A.pendingLink && Auth.signedIn() ? 'join' : A.hh ? 'home' : 'welcome';
      render();
      sync();
      window.addEventListener('hashchange', function () {
        if (/#add$/.test(location.hash)) { history.replaceState(null, '', location.pathname + location.search); if (A.hh) Forms.quickAdd(); return; }
        readHashLink();
        if (A.pendingLink) go(Auth.signedIn() ? 'join' : 'login');
      });
      if (/#add$/.test(location.hash) && A.hh) { history.replaceState(null, '', location.pathname + location.search); Forms.quickAdd(); }
      window.addEventListener('online', function () { renderStatus(); sync(); });
      window.addEventListener('offline', function () { renderStatus(); });
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') sync(); });
      setInterval(function () { if (document.visibilityState === 'visible') sync(); }, 60000);
      if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () { /* */ });
    });
  }

  return {
    A: A, CFG: CFG, h: h, $: $, $$: $$, money: money, today: today, data: data, memo: memo, settings: settings,
    cats: cats, accounts: accounts, catById: catById, accById: accById, catName: catName, accName: accName, role: role, can: can,
    toast: toast, openSheet: openSheet, closeSheet: closeSheet, topSheet: topSheet, confirmBox: confirmBox,
    saveMeta: saveMeta, api: api, hhApi: hhApi, openHousehold: openHousehold, addHousehold: addHousehold, onRemoved: onRemoved,
    sync: sync, syncSoon: syncSoon, go: go, render: render, scheduleRender: scheduleRender, renderStatus: renderStatus,
    STATUS_LABEL: STATUS_LABEL, makeLink: makeLink, parseLink: parseLink, appBase: appBase, boot: boot, applyTheme: applyTheme, Actions: Actions,
    transportFor: transportFor
  };
})();
