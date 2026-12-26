/* sw.js — עבודה בלי אינטרנט: קובצי האפליקציה נשמרים במכשיר. נתונים לא עוברים כאן (הם ב-IndexedDB ובתור השליחה). */
var VERSION = 'mazan-v21';
var SHELL = ['./', 'index.html', 'js/build.js', 'config.js', 'manifest.webmanifest', 'css/app.css', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/util.js', 'js/schema.js', 'js/calc.js', 'js/insights.js', 'js/importers.js', 'js/restore.js', 'js/crypto.js', 'js/app-stage2.js', 'js/sync.js', 'js/idb.js', 'js/auth.js', 'js/charts.js',
  'js/icons.js', 'js/app-core.js', 'js/push-client.js', 'js/main.js', 'js/app-household.js', 'js/app-forms.js', 'js/app-screens.js'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // שרת ו-Google — תמיד מהרשת
  // קודם רשת (כדי לקבל עדכונים), ובלי רשת — מהמטמון
  if (/\/version\.json$/.test(url.pathname)) return; // בדיקת גרסה — תמיד מהשרת, בלי מטמון
  // no-cache: הדפדפן בודק מול השרת בכל פעם (ETag) ולא מגיש קובץ ישן מהמטמון שלו למשך 10 דקות אחרי עדכון
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
    if (res.ok) { var copy = res.clone(); caches.open(VERSION).then(function (c) { c.put(e.request, copy); }); }
    return res;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (m) { return m || caches.match('index.html'); });
  }));
});

// =====================================================================
// התראות Push (ספייק). ה־Push שמגיע ריק — שואלים את השרת של משק הבית מה להציג, עם אסימון המכשיר.
// אם השאלה נכשלת או האסימון פג — מציגים התראה כללית (כרום דורש להציג התראה על כל Push; אחרת עלול לבטל את ההרשאה).
// =====================================================================
var GENERIC = { title: 'מאזן', body: 'יש עדכון במאזן. פתח לפרטים.', url: '#home', id: 'generic' };
function pushCfg() {
  return new Promise(function (res) {
    var r = indexedDB.open('mazan-push', 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('cfg'); };
    r.onerror = function () { res(null); };
    r.onsuccess = function () {
      try { var q = r.result.transaction('cfg').objectStore('cfg').get('push'); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }
      catch (e) { res(null); }
    };
  });
}
function withTimeout(p, ms) { return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); })]); }
function show(item) {
  return self.registration.showNotification(item.title || 'מאזן', {
    body: item.body || '', tag: 'mazan-' + (item.id || 'x'), lang: 'he', dir: 'rtl',
    icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: item.url || '#home' }
  });
}
function handlePush() {
  var t0 = Date.now();
  return pushCfg().then(function (c) {
    if (!c || !c.deviceToken || !c.serverUrl) return { items: [GENERIC], why: 'no-config' };
    return withTimeout(fetch(c.serverUrl, {
      method: 'POST', redirect: 'follow', cache: 'no-store', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'notifPull', deviceToken: c.deviceToken, api: 2, appVersion: VERSION })
    }).then(function (r) { return r.json(); }), 8000).then(function (res) {
      if (!res || !res.ok) return { items: [GENERIC], why: 'server:' + (res && (res.errorCode || res.code)) };
      return { items: res.items && res.items.length ? res.items : [GENERIC], why: res.items && res.items.length ? 'ok' : 'empty' };
    }, function (e) { return { items: [GENERIC], why: 'fetch:' + e.message }; });
  }).then(function (r) {
    var items = r.items.length > 3 ? [{ title: 'מאזן', body: r.items.length + ' עדכונים ממתינים. פתח לפרטים.', url: '#home', id: 'many' }] : r.items;
    return Promise.all(items.map(show)).then(function () { r.ms = Date.now() - t0; r.shown = items.length; return r; });
  });
}
self.__mazanHandlePush = handlePush; // לבדיקות
self.addEventListener('push', function (e) { e.waitUntil(handlePush()); });
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var hash = (e.notification.data && e.notification.data.url) || '#home';
  if (!/^#[a-z]{2,20}$/.test(hash)) hash = '#home';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (new URL(c.url).origin === location.origin) { return c.focus().then(function (w) { return (w || c).navigate ? (w || c).navigate(new URL(hash, self.registration.scope).href) : null; }); }
    }
    return self.clients.openWindow(new URL(hash, self.registration.scope).href);
  }));
});
