/*
 * idb.js — אחסון מקומי במכשיר (IndexedDB), עם גיבוי ל-localStorage אם IndexedDB חסום.
 * 'kv'  : הגדרות המכשיר ('meta') ומצב הסנכרון של כל משק בית ('hh:<id>' — תור, קונפליקטים, סמן; בלי הרשומות)
 * 'rec' : כל רשומה בנפרד, במפתח '<householdId>|<entity>|<id>' — כך שמירה של שינוי אחד כותבת רשומה אחת,
 *         גם כשיש עשרות אלפי תנועות.
 */
var LocalDB = (function () {
  'use strict';
  var DB = 'mazan', dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB, 2);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
          if (!db.objectStoreNames.contains('rec')) db.createObjectStore('rec');
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return dbp;
  }
  function tx(store, mode, fn) {
    return open().then(function (db) {
      if (!db) return fallback(store, mode, fn);
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode), result;
        result = fn(t.objectStore(store));
        t.oncomplete = function () { resolve(result && result.__value !== undefined ? result.__value : result); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error('השמירה במכשיר בוטלה (ייתכן שאין מקום)')); };
      });
    });
  }
  // גיבוי ל-localStorage (מוגבל בגודל — רק כשאין IndexedDB)
  function fallback(store, mode, fn) {
    var fake = {
      get: function (k) { var o = { __value: null }; try { var v = localStorage.getItem(DB + ':' + store + ':' + k); o.__value = v ? JSON.parse(v) : null; } catch (e) { /* */ } return o; },
      put: function (v, k) { localStorage.setItem(DB + ':' + store + ':' + k, JSON.stringify(v)); },
      delete: function (k) { localStorage.removeItem(DB + ':' + store + ':' + k); }
    };
    return Promise.resolve(fn(fake));
  }

  function get(key) {
    return tx('kv', 'readonly', function (s) {
      var holder = { __value: null };
      var r = s.get(key);
      if (r && r.__value !== undefined) return r;
      r.onsuccess = function () { holder.__value = r.result === undefined ? null : r.result; };
      return holder;
    });
  }
  function set(key, value) { return tx('kv', 'readwrite', function (s) { s.put(JSON.parse(JSON.stringify(value)), key); }); }
  function del(key) { return tx('kv', 'readwrite', function (s) { s.delete(key); }); }

  /** כל הרשומות של משק בית: {entity: {id: rec}} */
  function loadRecords(hid) {
    return open().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve, reject) {
        var out = {}, t = db.transaction('rec', 'readonly');
        var range = IDBKeyRange.bound(hid + '|', hid + '|\uffff');
        var req = t.objectStore('rec').openCursor(range);
        req.onsuccess = function () {
          var c = req.result;
          if (!c) return;
          var parts = String(c.key).split('|');
          (out[parts[1]] = out[parts[1]] || {})[parts[2]] = c.value;
          c.continue();
        };
        t.oncomplete = function () { resolve(out); };
        t.onerror = function () { reject(t.error); };
      });
    });
  }
  /** שמירה של רשומות שהשתנו (rec === null → מחיקה). full — מחליף את כל הרשומות של משק הבית */
  function saveRecords(hid, changes, all) {
    return open().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve, reject) {
        var t = db.transaction('rec', 'readwrite'), st = t.objectStore('rec');
        if (all) {
          st.delete(IDBKeyRange.bound(hid + '|', hid + '|\uffff'));
          Object.keys(all).forEach(function (e) { Object.keys(all[e]).forEach(function (id) { st.put(all[e][id], hid + '|' + e + '|' + id); }); });
        } else changes.forEach(function (c) {
          if (c[2]) st.put(c[2], hid + '|' + c[0] + '|' + c[1]); else st.delete(hid + '|' + c[0] + '|' + c[1]);
        });
        t.oncomplete = function () { resolve(); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error('השמירה במכשיר נכשלה (ייתכן שאין מקום)')); };
      });
    });
  }
  function clearHousehold(hid) {
    return Promise.all([del('hh:' + hid), open().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        var t = db.transaction('rec', 'readwrite');
        t.objectStore('rec').delete(IDBKeyRange.bound(hid + '|', hid + '|\uffff'));
        t.oncomplete = resolve; t.onerror = resolve;
      });
    })]);
  }
  function hasIDB() { return open().then(function (db) { return !!db; }); }

  function persist() {
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* */ }
  }

  return { get: get, set: set, del: del, loadRecords: loadRecords, saveRecords: saveRecords, clearHousehold: clearHousehold, hasIDB: hasIDB, persist: persist };
})();
