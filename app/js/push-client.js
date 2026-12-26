/*
 * push-client.js — הפעלת התראות Web Push במכשיר הזה (ספייק).
 * - בקשת הרשאה רק אחרי לחיצה מפורשת.
 * - המנוי נרשם בשרת של משק הבית; מתקבל "אסימון מכשיר" שנשמר במסד נפרד (mazan-push) כדי שה־service worker יוכל לקרוא אותו.
 * - האסימון מאפשר רק למשוך את ההתראות של המכשיר הזה. הוא לא נותן גישה לנתונים.
 */
var PushClient = (function () {
  'use strict';
  var DB = 'mazan-push';

  function supported() { return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function permission() { return supported() ? Notification.permission : 'unsupported'; }

  // ---------- מסד קטן משותף לאפליקציה ול־service worker ----------
  function db() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('cfg'); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
  }
  function cfgGet() { return db().then(function (d) { return new Promise(function (res) { var q = d.transaction('cfg').objectStore('cfg').get('push'); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }); }); }
  function cfgSet(v) { return db().then(function (d) { return new Promise(function (res, rej) { var tx = d.transaction('cfg', 'readwrite'); if (v) tx.objectStore('cfg').put(v, 'push'); else tx.objectStore('cfg').delete('push'); tx.oncomplete = function () { res(); }; tx.onerror = function () { rej(tx.error); }; }); }); }

  function keyBytes(b64u) {
    var s = b64u.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
    var raw = atob(s), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function err(res) { return new Error(res && (res.error || res.errorCode) || 'שגיאה בשרת'); }

  /** הפעלה: הרשאה → מפתח השרת → מנוי בדפדפן → רישום בשרת → שמירת אסימון המכשיר */
  function enable(showAmounts) {
    if (!supported()) return Promise.reject(new Error('הדפדפן הזה לא תומך בהתראות Push. בטלפון: כרום באנדרואיד, מהאפליקציה המותקנת.'));
    var A = App.A, reg, pk;
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error(p === 'denied' ? 'ההרשאה להתראות נדחתה. כדי לשנות: הגדרות האתר בכרום › התראות › לאפשר.' : 'לא ניתנה הרשאה להתראות.');
      return navigator.serviceWorker.ready;
    }).then(function (r) {
      reg = r;
      return App.hhApi({ action: 'pushKey' });
    }).then(function (res) {
      if (!res.ok) throw err(res);
      pk = res.publicKey;
      return reg.pushManager.getSubscription();
    }).then(function (old) {
      // מנוי ישן שנוצר עם מפתח אחר — מבטלים ונרשמים מחדש
      if (old && old.options && old.options.applicationServerKey) {
        var a = new Uint8Array(old.options.applicationServerKey), b = keyBytes(pk), same = a.length === b.length;
        for (var i = 0; same && i < a.length; i++) if (a[i] !== b[i]) same = false;
        if (same) return old;
        return old.unsubscribe().then(function () { return null; });
      }
      return old;
    }).then(function (s) {
      return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pk) });
    }).then(function (s) {
      return App.hhApi({ action: 'pushSubscribe', deviceId: A.meta.deviceId, endpoint: s.endpoint, publicKey: pk, showAmounts: !!showAmounts });
    }).then(function (res) {
      if (!res.ok) throw err(res);
      return cfgSet({ serverUrl: A.hh.serverUrl, householdId: A.hh.householdId, deviceToken: res.deviceToken, expiresAt: res.expiresAt, publicKey: pk, at: new Date().toISOString() });
    });
  }
  function test(allMine) {
    var t0 = Date.now();
    return App.hhApi({ action: 'pushTest', deviceId: App.A.meta.deviceId, allMine: !!allMine }).then(function (res) {
      if (!res.ok) throw err(res);
      res.roundTripMs = Date.now() - t0;
      return res;
    });
  }
  function disable() {
    return (supported() ? navigator.serviceWorker.ready.then(function (r) { return r.pushManager.getSubscription(); }).then(function (s) { return s && s.unsubscribe(); }) : Promise.resolve())
      .then(function () { return App.hhApi({ action: 'pushUnsubscribe', deviceId: App.A.meta.deviceId }); })
      .then(function () { return cfgSet(null); });
  }
  /** בכל פתיחה: אם האסימון יפוג בעוד פחות מ־30 יום — נרשמים מחדש בשקט (אסימון חדש) */
  function renewIfNeeded() {
    if (!supported() || Notification.permission !== 'granted' || !App.A.hh) return Promise.resolve(false);
    return cfgGet().then(function (c) {
      if (!c || c.householdId !== App.A.hh.householdId) return false;
      if (Date.parse(c.expiresAt) - Date.now() > 30 * 864e5) return false;
      return enable().then(function () { return true; });
    }).catch(function () { return false; });
  }

  // ---------- תיבה במסך הסנכרון ----------
  function renderBox(box) {
    if (!box) return;
    var h = U.esc || function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
    var perm = permission();
    var permHe = { unsupported: 'לא נתמך בדפדפן הזה', 'default': 'עוד לא התבקשה', granted: 'אושרה', denied: 'נדחתה' }[perm];
    Promise.all([cfgGet().catch(function () { return null; }), App.hhApi({ action: 'pushStatus', deviceId: App.A.meta.deviceId }).catch(function () { return null; })]).then(function (r) {
      var c = r[0], st = r[1], mine = st && st.ok ? st.devices.filter(function (d) { return d.thisDevice; })[0] : null;
      var on = !!(c && mine && perm === 'granted');
      box.innerHTML = '<p class="small">הרשאה: <b>' + h(permHe) + '</b> · במכשיר הזה: <b>' + (on ? 'פעיל' : 'כבוי') + '</b>' +
        (mine && mine.lastError ? ' · <span class="bad">שגיאה אחרונה: ' + h(mine.lastError) + '</span>' : '') +
        (mine && mine.lastOk ? ' · נשלח בהצלחה לאחרונה: ' + h(U.fmtDateTime(mine.lastOk)) : '') + '</p>' +
        (perm === 'denied' ? '<p class="small bad">כדי לאפשר: בכרום › ⋮ › הגדרות › הגדרות אתר › התראות › לאפשר לאתר הזה.</p>' : '') +
        '<div class="row-wrap">' + (perm !== 'unsupported' ? (on ? '<button class="btn small" id="push-test">שלח התראת בדיקה למכשיר הזה</button><button class="btn small ghost" id="push-off">כבה במכשיר הזה</button>'
          : '<button class="btn small primary" id="push-on">הפעל התראות במכשיר הזה</button>') : '') +
        (st && st.ok && st.devices.length ? '<button class="btn small ghost" id="push-all">שלח בדיקה לכל המכשירים שלי (' + st.devices.length + ')</button>' : '') + '</div><p id="push-out" class="small"></p>';
      var out = box.querySelector('#push-out');
      function run(p, label) {
        out.textContent = label + '…';
        p.then(function (x) {
          if (x && x.all && x.all.length > 1) out.textContent = 'נשלח ל־' + x.all.filter(function (r) { return r.ok; }).length + ' מתוך ' + x.all.length + ' מכשירים, ב־' + new Date(x.sentAt).toLocaleTimeString('he-IL') + '. ' + x.all.filter(function (r) { return !r.ok; }).map(function (r) { return r.deviceId + ': ' + (r.code || '') + ' ' + (r.error || ''); }).join(' · ');
          else if (x && x.push) out.textContent = x.push.ok ? 'נשלח ✓ — ההתראה אמורה להופיע תוך כמה שניות, גם כשהאפליקציה סגורה. (חתימה ' + x.push.signMs + 'ms · שליחה ' + x.push.sendMs + 'ms · סה"כ ' + x.roundTripMs + 'ms)'
            : 'השליחה נכשלה: ' + (x.push.code || '') + ' ' + (x.push.error || x.push.stage || '');
          else { out.textContent = 'בוצע'; renderBox(box); }
        }, function (e) { out.textContent = e.message; out.className = 'small bad'; });
      }
      var b;
      if ((b = box.querySelector('#push-on'))) b.onclick = function () { run(enable(false), 'מפעיל'); };
      if ((b = box.querySelector('#push-test'))) b.onclick = function () { run(test(false), 'שולח'); };
      if ((b = box.querySelector('#push-all'))) b.onclick = function () { run(test(true), 'שולח לכל המכשירים'); };
      if ((b = box.querySelector('#push-off'))) b.onclick = function () { run(disable(), 'מכבה'); };
    });
  }

  return { supported: supported, permission: permission, enable: enable, test: test, disable: disable, renewIfNeeded: renewIfNeeded, renderBox: renderBox, _cfgGet: cfgGet, _cfgSet: cfgSet };
})();
