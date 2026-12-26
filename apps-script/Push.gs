// =====================================================================
// Push.gs — חיבור PushCore לסביבת Apps Script (ספייק Web Push)
// מפתח VAPID ורשימת המכשירים: Script Properties (רק בעל ה־Drive רואה). תור התראות לכל מכשיר: CacheService (עד 6 שעות).
// =====================================================================
var PUSH_CHUNK_ = 8000; // מאפיין בודד מוגבל ל־9KB — רשימת המכשירים נשמרת בחלקים

function pushContext_() {
  var props = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  return {
    keys: function () { var v = props.getProperty('VAPID'); return v ? JSON.parse(v) : null; },
    saveKeys: function (k) { if (k) props.setProperty('VAPID', JSON.stringify(k)); else props.deleteProperty('VAPID'); },
    seed: function () {
      // 4 UUID אקראיים (SecureRandom של Java) + זמן — מגובבים בתוך Vapid.keyFromSeed
      var s = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Date.now() + ':' + Math.random();
      return Vapid.utf8(s);
    },
    devices: function () {
      var n = +props.getProperty('PUSH_DEVICES_N') || 0, s = '';
      for (var i = 0; i < n; i++) s += props.getProperty('PUSH_DEVICES_' + i) || '';
      try { return s ? JSON.parse(s) : []; } catch (e) { return []; }
    },
    saveDevices: function (list) {
      var s = JSON.stringify(list || []), old = +props.getProperty('PUSH_DEVICES_N') || 0, n = Math.ceil(s.length / PUSH_CHUNK_), set = {};
      for (var i = 0; i < n; i++) set['PUSH_DEVICES_' + i] = s.slice(i * PUSH_CHUNK_, (i + 1) * PUSH_CHUNK_);
      set.PUSH_DEVICES_N = String(n);
      props.setProperties(set);
      for (var j = n; j < old; j++) props.deleteProperty('PUSH_DEVICES_' + j);
    },
    queueGet: function (h) { var v = cache.get('pq_' + h.slice(0, 40)); return v ? JSON.parse(v) : []; },
    queuePut: function (h, q) { if (q && q.length) cache.put('pq_' + h.slice(0, 40), JSON.stringify(q), 21600); else cache.remove('pq_' + h.slice(0, 40)); },
    sha256: function (bytes) {
      var signed = bytes.map(function (b) { return b > 127 ? b - 256 : b; });
      return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, signed).map(function (b) { return (b + 256) % 256; });
    },
    sendRaw: pushSend_,
    rate: function (key, limit, sec) { return bump_('rl_' + key.slice(0, 40), sec) <= limit; }
  };
}

/** שליחה לשירות ה־Push. רק לכתובת שעברה את רשימת השירותים המותרים, בלי מעקב הפניות */
function pushSend_(endpoint, headers) {
  var t0 = Date.now();
  if (!PushCore.endpointOk(endpoint)) return { code: 0, ms: 0, error: 'כתובת לא מותרת' };
  try {
    var r = UrlFetchApp.fetch(endpoint, { method: 'post', headers: headers, payload: '', contentType: 'application/octet-stream', muteHttpExceptions: true, followRedirects: false });
    var code = r.getResponseCode();
    return { code: code, ms: Date.now() - t0, error: code >= 300 ? String(r.getContentText() || '').slice(0, 200) : '' };
  } catch (e) {
    return { code: 0, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 200) };
  }
}

/** בקשת service worker (אסימון מכשיר, בלי Google). נקרא מ־doPost לפני אימות Google */
function devicePull_(req) {
  if (authFlood_()) return { ok: false, code: 429, errorCode: 'rate', error: 'יותר מדי ניסיונות כושלים. נסה שוב בעוד דקה.' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, code: 503, error: 'השרת עסוק' };
  try {
    copyGuardCached_();
    var ctx = sheetContext_();
    ctx.push = pushContext_();
    var r = ServerCore.handleDevice(req, ctx);
    if (!r.ok && r.code === 401) noteAuthFail_();
    return r;
  } finally { lock.releaseLock(); }
}

/** מדידה לבדיקה העצמית: זמן חתימת ES256 בשרת הזה. לא יוצר מפתח קבוע — מפתח נוצר רק כשחבר מפעיל התראות */
function pushSelfCheck_() {
  var pc = pushContext_(), k = pc.keys(), saved = !!k;
  if (!k) k = Vapid.keyFromSeed(pc.seed(), pc.sha256); // מפתח זמני למדידה בלבד, לא נשמר
  var t0 = Date.now();
  Vapid.authHeader('https://fcm.googleapis.com/fcm/send/selftest-selftest-selftest', k, 'mailto:selftest@invalid', Math.floor(Date.now() / 1000), pc.sha256);
  return { signMs: Date.now() - t0, devices: pc.devices().length, keySaved: saved, keyCreated: saved ? (k.createdAt || '') : '' };
}
