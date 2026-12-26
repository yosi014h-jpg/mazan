/*
 * auth.js — התחברות עם Google (Google Identity Services).
 * מקבלים "אסימון זהות" (ID token) חתום על ידי Google, תקף לשעה. האסימון נשלח לשרת בכל בקשה,
 * והשרת מאמת אותו מול Google ובודק שהמייל חבר במשק הבית. אין באפליקציה סיסמה או מפתח סודי.
 */
var Auth = (function () {
  'use strict';
  var KEY = 'mazan:auth';
  var cur = null, clientId = '', listeners = [], waiters = [], gisInit = false;

  function b64urlDecode(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function load() {
    try { var v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (v && v.email) cur = v; } catch (e) { /* */ }
  }
  function save() { try { if (cur) localStorage.setItem(KEY, JSON.stringify(cur)); else localStorage.removeItem(KEY); } catch (e) { /* */ } }
  function emit() { listeners.forEach(function (f) { try { f(cur); } catch (e) { console.error(e); } }); }
  function valid() { return cur && cur.token && cur.exp * 1000 - Date.now() > 120000; }

  function onCredential(resp) {
    try {
      var p = JSON.parse(b64urlDecode(resp.credential.split('.')[1]));
      cur = { token: resp.credential, exp: p.exp, email: String(p.email).toLowerCase(), name: p.name || p.given_name || p.email, picture: p.picture || '' };
      save(); emit();
      var w = waiters; waiters = []; w.forEach(function (fn) { fn(); });
    } catch (e) { console.error('התחברות נכשלה', e); }
  }

  function gisLoaded() {
    return new Promise(function (resolve, reject) {
      var t0 = Date.now();
      (function check() {
        if (window.google && google.accounts && google.accounts.id) return resolve();
        if (Date.now() - t0 > 10000) return reject(new Error('שירות ההתחברות של Google לא נטען. אם יש סינון אינטרנט, יש לאשר את accounts.google.com.'));
        setTimeout(check, 150);
      })();
    });
  }

  function ensureGis() {
    if (!clientId) return Promise.reject(new Error('חסר מזהה לקוח Google בקובץ config.js'));
    return gisLoaded().then(function () {
      if (gisInit) return;
      google.accounts.id.initialize({
        client_id: clientId, callback: onCredential, auto_select: true, cancel_on_tap_outside: false,
        itp_support: true, use_fedcm_for_prompt: true, context: 'signin', ux_mode: 'popup'
      });
      gisInit = true;
    });
  }

  /** מציג כפתור "התחבר עם Google" בתוך אלמנט */
  function renderButton(el) {
    return ensureGis().then(function () {
      google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', locale: 'he', width: 280 });
    });
  }

  /** אסימון בתוקף. אם פג — מנסה חידוש שקט; אם לא מצליח — זורק שגיאת התחברות */
  function getToken() {
    if (valid()) return Promise.resolve(cur.token);
    if (cur && cur.dev) return Promise.resolve(cur.token);
    return ensureGis().then(function () {
      return new Promise(function (resolve, reject) {
        var done = false;
        waiters.push(function () { if (!done) { done = true; resolve(cur.token); } });
        try {
          google.accounts.id.prompt(function (n) {
            if (n && (n.isNotDisplayed && n.isNotDisplayed() || n.isSkippedMoment && n.isSkippedMoment())) {
              setTimeout(function () { if (!done) { done = true; reject(new SyncEngine.AuthError('ההתחברות פגה — לחץ "התחבר עם Google"')); } }, 300);
            }
          });
        } catch (e) { /* */ }
        setTimeout(function () { if (!done) { done = true; reject(new SyncEngine.AuthError('ההתחברות פגה — לחץ "התחבר עם Google"')); } }, 8000);
      });
    }, function (e) { throw new SyncEngine.AuthError(e.message); });
  }

  function signOut() {
    try { if (window.google && google.accounts) google.accounts.id.disableAutoSelect(); } catch (e) { /* */ }
    cur = null; save(); emit();
  }

  /** מצב פיתוח בלבד (שרת מקומי לבדיקות). שרת אמיתי דוחה אסימונים כאלה. */
  function devLogin(email) {
    cur = { token: 'test:' + email.toLowerCase(), exp: Math.floor(Date.now() / 1000) + 86400 * 365, email: email.toLowerCase(), name: email.split('@')[0], dev: true };
    save(); emit();
  }

  return {
    init: function (cid) { clientId = cid || ''; load(); },
    user: function () { return cur; },
    signedIn: function () { return !!(cur && cur.email); },
    getToken: getToken, renderButton: renderButton, signOut: signOut, devLogin: devLogin,
    on: function (fn) { listeners.push(fn); },
    clientId: function () { return clientId; }
  };
})();
