/*
 * Sheets.gs — השרת של משק הבית, בתוך הגיליון של הבעלים.
 *
 * סדר הטיפול בכל בקשה (doPost) — אימות לפני כל עבודה:
 *   1. גודל הבקשה ותקינות JSON (בלי גישה לגיליון, בלי מנעול)
 *   2. אימות אסימון Google מקומית (חתימה RS256 מול מפתחות Google השמורים במטמון) — בלי גישה לגיליון
 *   3. הגבלת קצב לפי משתמש מאומת, וחסימה זמנית כשיש הצפה של ניסיונות כושלים
 *   4. רק אז: מנעול, בדיקת מבנה (מיגרציה רק לבעלים/מנהל), ופעולה
 * בקשה בלי אסימון תקף לא נוגעת בגיליון, לא תופסת את המנעול ולא מפעילה הקמה, מיגרציה או גיבוי.
 *
 * הקבצים Schema.gs, ServerCore.gs ו-Jwt.gs נוצרים אוטומטית מקוד האפליקציה (build.sh) — לא לערוך אותם ידנית.
 */

var TZ = 'Asia/Jerusalem';
var BACKUP_FOLDER = 'מאזן — גיבויים';
var BACKUPS_TO_KEEP = 12;
// מאפייני סקריפט שהם "מצב" של גיליון מסוים — לא עוברים לעותק. GOOGLE_CLIENT_ID (מזהה האפליקציה) כן נשאר.
var COPY_STATE_RX_ = /^(SEQ|SEQ_CHECKED|BACKUP_FOLDER_ID|BACKUP_IDS|LAST_BACKUP|VAPID|PUSH_DEVICES_N|PUSH_DEVICES_\d+)$/;
var LIMITS_ = {
  bodyChars: 1000000,      // גודל בקשה מקסימלי
  perUserPerMin: 120,      // בקשות לדקה למשתמש מאומת
  authFailPerMin: 300,     // מעל זה — חוסמים לדקה את כל הבקשות שלא עברו אימות קודם
  auditWindow: 5000,       // מניעת כפילויות: בודקים את 5,000 הפעולות האחרונות ביומן (ומעבר לזה — השוואת תוכן)
  auditRotateAt: 50000,    // מעל זה — שורות ישנות עוברות ל-Audit_Archive (בטריגר השבועי)
  auditKeep: 20000,
  fullReadRows: 200,       // מעל כמות כזו של שורות לקריאה — קוראים בלוק אחד
  seqRecheckHours: 6
};

// =====================================================================
// נקודות כניסה
// =====================================================================
function doPost(e) {
  var out;
  try {
    var body = e && e.postData && e.postData.contents || '';
    if (body.length > LIMITS_.bodyChars) return json_({ ok: false, code: 413, error: 'הבקשה גדולה מדי' });
    var req;
    try { req = JSON.parse(body || '{}'); } catch (x) { return json_({ ok: false, code: 400, error: 'בקשה לא תקינה' }); }
    if (!req || typeof req !== 'object') return json_({ ok: false, code: 400, error: 'בקשה לא תקינה' });

    // 1א. service worker שואל אילו התראות להציג — אסימון מכשיר במקום אסימון Google (Push.gs)
    if (req.action === 'notifPull') return json_(devicePull_(req));

    // 2. אימות — לפני כל גישה לגיליון
    // בזמן הצפה: אסימון שכבר אומת (נמצא במטמון) ממשיך לעבוד, כדי שמשתמשים פעילים לא יינעלו בחוץ.
    // אסימון חדש שעוד לא אומת נדחה זמנית בלי לבצע אימות יקר.
    var flooded = authFlood_(), ident;
    if (flooded && !cachedIdent_(req.idToken)) return json_({ ok: false, code: 429, errorCode: 'rate', error: 'יותר מדי ניסיונות כושלים לשרת. נסה שוב בעוד דקה.' });
    try { ident = verifyIdToken_(req.idToken); }
    catch (err) { noteAuthFail_(); return json_({ ok: false, code: 401, errorCode: 'auth', error: 'האימות מול Google נכשל: ' + (err && err.message || err) }); }

    // 3. הגבלת קצב למשתמש
    if (!rateOk_(ident.email)) return json_({ ok: false, code: 429, errorCode: 'rate', error: 'יותר מדי בקשות בדקה האחרונה. הסנכרון ימשיך אוטומטית.' });

    // 3ב. עותק של גיליון אחר? מאפסים את המצב שהגיע מהמקור (רצף, גיבויים, מפתח ומכשירי Push)
    copyGuardCached_();

    // 3א. תאימות גרסאות — לפני מנעול ולפני מבנה, כדי שאפליקציה ישנה/חדשה לא תכתוב בפורמט לא מוכר
    var vp = SCHEMA.clientVersionProblem(req);
    if (vp) return json_({ ok: false, code: vp.code, errorCode: vp.errorCode, error: vp.error });
    try { CacheService.getScriptCache().put('last_client', JSON.stringify({ v: String(req.appVersion || '').slice(0, 20), at: new Date().toISOString() }), 21600); } catch (e) { /* לא קריטי */ }

    // 4. מנעול, מבנה, פעולה
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) return json_({ ok: false, code: 503, error: 'השרת עסוק, נסה שוב בעוד רגע' });
    try {
      out = schemaGate_(ident);
      if (!out) {
        var ctx = sheetContext_();
        ctx.push = pushContext_();
        ctx.verify = function () { return ident; }; // כבר אומת
        out = ServerCore.handle(req, ctx);
        ctx.flush();
      }
    } finally { try { lock.releaseLock(); } catch (x2) { /* */ } }
  } catch (err) {
    out = { ok: false, code: 500, error: 'שגיאת שרת: ' + (err && err.message || err) };
  }
  return json_(out);
}

function doGet() {
  return HtmlService.createHtmlOutput(
    '<div dir="rtl" style="font-family:Arial;padding:24px;line-height:1.6">' +
    '<h2>שרת "מאזן" פעיל ✓</h2><p>זו כתובת השרת של משק הבית. מדביקים אותה באפליקציה במסך "פתיחת משק בית".</p>' +
    '<p>הדף הזה לא מציג נתונים. הגישה לנתונים היא רק דרך האפליקציה, אחרי התחברות עם חשבון Google מורשה.</p></div>'
  ).setTitle('שרת מאזן');
}

function json_(o) {
  if (o && typeof o === 'object' && !o.server) o.server = SCHEMA.serverInfo(); // כל תשובה מציינת גרסת שרת, גם שגיאה
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// =====================================================================
// אימות זהות
// =====================================================================
/**
 * אימות אסימון הזהות של Google. ברירת מחדל: אימות מקומי (חתימה RS256 מול JWKS של Google במטמון),
 * כך שבקשה מזויפת לא עולה קריאה חיצונית. אם סביבת הריצה בלי BigInt — אימות דרך tokeninfo של Google.
 */
function cachedIdent_(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) return null;
  var hit = CacheService.getScriptCache().get('tok_' + hash_(token).slice(0, 40));
  return hit ? JSON.parse(hit) : null;
}
function verifyIdToken_(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) throw new Error('חסר אסימון');
  var clientId = getClientId_();
  if (!clientId) throw new Error('השרת לא הוגדר: חסר מזהה לקוח (הרץ "הקמה" מתפריט מאזן)');
  var cache = CacheService.getScriptCache();
  var key = 'tok_' + hash_(token).slice(0, 40);
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var ident, now = Math.floor(Date.now() / 1000);
  if (typeof BigInt === 'function') {
    var opts = jwtOpts_(clientId, getJwks_(false), now);
    try { ident = Jwt.verify(token, opts); }
    catch (e) {
      if (!e.unknownKid) throw e;
      var fresh = getJwks_(true); // Google החליפה מפתחות — טוענים מחדש (לכל היותר פעם ב-10 דקות)
      if (!fresh) throw e;
      opts.jwks = fresh; ident = Jwt.verify(token, opts);
    }
  } else ident = verifyViaTokeninfo_(token, clientId);
  var ttl = Math.min((ident.exp || now + 600) - now - 30, 3000);
  if (ttl > 60) cache.put(key, JSON.stringify(ident), ttl);
  return ident;
}
function jwtOpts_(clientId, jwks, now) {
  return {
    aud: clientId, jwks: jwks, nowSec: now,
    sha256: function (s) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8); },
    b64url: function (s) { s = String(s); while (s.length % 4) s += '='; return Utilities.base64DecodeWebSafe(s); },
    utf8: function (b) { return Utilities.newBlob(b).getDataAsString('UTF-8'); }
  };
}
function getJwks_(force) {
  var cache = CacheService.getScriptCache();
  if (!force) { var c = cache.get('jwks'); if (c) return JSON.parse(c); }
  if (force && cache.get('jwks_refetch')) return null;
  var res = UrlFetchApp.fetch('https://www.googleapis.com/oauth2/v3/certs', { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('לא ניתן לטעון את מפתחות Google');
  var txt = res.getContentText();
  cache.put('jwks', txt, 21600);
  if (force) cache.put('jwks_refetch', '1', 600);
  return JSON.parse(txt);
}
function verifyViaTokeninfo_(token, clientId) {
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('אסימון לא תקף');
  var info = JSON.parse(res.getContentText());
  if (info.aud !== clientId) throw new Error('האסימון הונפק לאפליקציה אחרת');
  if (info.iss !== 'accounts.google.com' && info.iss !== 'https://accounts.google.com') throw new Error('מנפיק לא מוכר');
  if (String(info.email_verified) !== 'true') throw new Error('כתובת המייל לא מאומתת ב-Google');
  if (!(+info.exp > Math.floor(Date.now() / 1000))) throw new Error('פג תוקף ההתחברות');
  return { email: String(info.email).toLowerCase(), name: info.name || '', exp: +info.exp };
}

function getClientId_() {
  return PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID') || (typeof APP_CLIENT_ID !== 'undefined' ? APP_CLIENT_ID : '');
}
function ownerEmail_() { return String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); }

function hash_(s) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return raw.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

// ---------- הגבלת קצב (מטמון בלבד, בלי גיליון) ----------
function minuteKey_() { return Math.floor(Date.now() / 60000); }
function bump_(key, ttl) {
  var c = CacheService.getScriptCache(), v = (+c.get(key) || 0) + 1;
  c.put(key, String(v), ttl || 120);
  return v;
}
function authFlood_() { return (+CacheService.getScriptCache().get('af_' + minuteKey_()) || 0) > LIMITS_.authFailPerMin; }
function noteAuthFail_() { bump_('af_' + minuteKey_()); }
function rateOk_(email) { return bump_('rl_' + hash_(email).slice(0, 16) + '_' + minuteKey_()) <= LIMITS_.perUserPerMin; }

// ---------- שער מבנה: הקמה ומיגרציה רק לבעלים או למנהל מאומת ----------
function schemaGate_(ident) {
  var cache = CacheService.getScriptCache();
  if (cache.get('schema_ok') === String(SCHEMA.SCHEMA_VERSION)) return null;
  var ss = SpreadsheetApp.getActive();
  var stored = readSchemaVersion_(ss);
  if (stored === SCHEMA.SCHEMA_VERSION && allSheetsExist_(ss)) { cache.put('schema_ok', String(stored), 600); return null; }
  if (stored !== null && stored > SCHEMA.SCHEMA_VERSION) return { ok: false, code: 503, error: 'הגיליון מגרסה חדשה יותר מקוד השרת. עדכן את קוד השרת.' };
  var allowed = ident.email === ownerEmail_() || isActiveManager_(ss, ident.email);
  if (!allowed) return { ok: false, code: 503, errorCode: 'needs_upgrade', error: 'השרת ממתין להקמה או לעדכון מבנה. הבעלים או מנהל צריכים לפתוח את האפליקציה, או להריץ "הקמה" בגיליון.' };
  ensureSchema_(true);
  return null;
}
function allSheetsExist_(ss) {
  return SCHEMA.ENTITY_NAMES.every(function (e) { return ss.getSheetByName(SCHEMA.ENTITIES[e].sheet); }) &&
    Object.keys(SCHEMA.SYSTEM_SHEETS).every(function (k) { return ss.getSheetByName(SCHEMA.SYSTEM_SHEETS[k].sheet); });
}
function isActiveManager_(ss, email) {
  var sh = ss.getSheetByName('Users');
  if (!sh || sh.getLastRow() < 2) return false;
  var v = sh.getDataRange().getValues(), h = v[0], ec = h.indexOf('מייל Google'), rc = h.indexOf('תפקיד'), sc = h.indexOf('מצב');
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][ec]).toLowerCase() === email && (v[i][sc] === 'פעיל' || v[i][sc] === 'active') && (v[i][rc] === 'מנהל' || v[i][rc] === 'manager')) return true;
  }
  return false;
}

// =====================================================================
// מתאם גיליונות
// =====================================================================
var SMALL_TABLES_ = { accounts: 1, categories: 1, recurring: 1, budgets: 1, funds: 1, reconciliations: 1, settings: 1, rules: 1,
  households: 1, members: 1, invites: 1, requests: 1 };

function sheetContext_() {
  var ss = SpreadsheetApp.getActive();
  var tables = {};
  function table(name) {
    var def = SCHEMA.ENTITIES[name] || SCHEMA.SYSTEM_SHEETS[name];
    if (!tables[name]) tables[name] = new SheetTable_(ss, name, def, table, !!SMALL_TABLES_[name]);
    return tables[name];
  }
  var props = PropertiesService.getScriptProperties();
  var seq = +props.getProperty('SEQ') || 0, seqDirty = false;
  // בדיקת עקביות תקופתית: הרצף ב-Properties לא יכול להיות נמוך מהרצף הגבוה בגיליון
  var checked = +props.getProperty('SEQ_CHECKED') || 0;
  if (!seq || Date.now() - checked > LIMITS_.seqRecheckHours * 3600000) {
    var mx = maxSeq_(table);
    if (mx > seq) { seq = mx; seqDirty = true; }
    props.setProperty('SEQ_CHECKED', String(Date.now()));
  }
  var audit = new AuditLog_(ss);

  var store = {
    all: function (e) { return table(e).all(); },
    get: function (e, id) { return table(e).get(id); },
    put: function (e, r) { table(e).put(r); },
    nextSeq: function () { seqDirty = true; return ++seq; },
    opResult: function (opId) { return audit.opResult(opId); },
    audit: function (a) { audit.append(a); },
    auditLog: function (n) { return audit.last(n); },
    changedSince: function (since, limit) { return changedSince_(table, since, limit); },
    wipe: function () { SCHEMA.ENTITY_NAMES.forEach(function (e) { table(e).wipe(); }); audit.wipe(); }
  };
  var registry = {
    all: function (t) { return table(t).all(); },
    get: function (t, id) { return table(t).get(id); },
    put: function (t, r) { table(t).put(r); },
    wipe: function () { ['households', 'members', 'invites', 'requests'].forEach(function (t) { table(t).wipe(); }); }
  };
  return {
    ownerEmail: ownerEmail_(),
    registry: registry,
    store: store,
    now: function () { return new Date().toISOString(); },
    newId: function () { return Utilities.getUuid(); },
    randomToken: function () { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); },
    hash: hash_,
    lock: function (fn) { return fn(); }, // doPost כבר מחזיק את המנעול
    backup: function (label) { return backupNow_(label || 'גיבוי'); },
    lastBackupAt: function () { return props.getProperty('LAST_BACKUP') || null; },
    wipe: function () { store.wipe(); registry.wipe(); },
    /**
     * סדר כתיבה שמונע אובדן עדכונים:
     *  1. הרצף נשמר (שמור מראש) לפני השורות — אם נופלים אחרי זה, נשאר "חור" ברצף ולא רצף כפול.
     *  2. השורות נכתבות.
     *  3. היומן (עם מזהי הפעולות) נכתב אחרון — אם נופלים לפני, המכשיר שולח שוב, והשרת מזהה שהתוכן כבר קיים.
     */
    flush: function () {
      if (seqDirty) { props.setProperty('SEQ', String(seq)); seqDirty = false; }
      Object.keys(tables).forEach(function (k) { tables[k].flush(); });
      audit.flush();
      SpreadsheetApp.flush();
    }
  };
}

/** הרצף הגבוה ביותר בגיליונות — קורא רק את עמודת הרצף */
function maxSeq_(table) {
  var m = 0;
  SCHEMA.ENTITY_NAMES.forEach(function (e) { table(e).seqList().forEach(function (x) { if (x.seq > m) m = x.seq; }); });
  return m;
}

/** משיכה לפי רצף, בעמודים, בלי לקרוא את כל הגיליון כשאין צורך */
function changedSince_(table, since, limit) {
  var cands = [];
  SCHEMA.ENTITY_NAMES.forEach(function (e) {
    table(e).seqList().forEach(function (x) { if (x.seq > since) cands.push({ e: e, row: x.row, seq: x.seq }); });
  });
  cands.sort(function (a, b) { return a.seq - b.seq; });
  var page = cands.slice(0, limit);
  // לא חותכים באמצע רצף זהה
  while (page.length < cands.length && page.length && cands[page.length].seq === page[page.length - 1].seq) page.push(cands[page.length]);
  var out = {};
  SCHEMA.ENTITY_NAMES.forEach(function (e) { out[e] = []; });
  var byE = {};
  page.forEach(function (x) { (byE[x.e] = byE[x.e] || []).push(x.row); });
  Object.keys(byE).forEach(function (e) { out[e] = table(e).readRows(byE[e]); });
  return { records: out, cursor: page.length ? page[page.length - 1].seq : since, more: cands.length > page.length };
}

/**
 * טבלה בגיליון: שורה 1 = כותרות בעברית. העמודות מזוהות לפי הכותרת, לא לפי מיקום.
 * טבלאות קטנות נטענות במלואן. טבלאות גדולות (תנועות) — רק עמודת המזהה, ושורות נקראות לפי הצורך.
 */
function SheetTable_(ss, name, def, tableFn, full) {
  this.name = name; this.def = def; this.tableFn = tableFn; this.full = full;
  this.sheet = ss.getSheetByName(def.sheet);
  if (!this.sheet) throw new Error('חסר גיליון ' + def.sheet + ' — הרץ "הקמה" מתפריט מאזן');
  this.fields = SCHEMA.ENTITIES[name] ? SCHEMA.allFields(name) : def.fields;
  var lastCol = this.sheet.getLastColumn();
  var header = lastCol ? this.sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  this.col = {};
  var self = this;
  this.fields.forEach(function (f) { var i = header.indexOf(f.he); if (i >= 0) self.col[f.key] = i; });
  this.width = header.length;
  this.lastRow = this.sheet.getLastRow();
  this.rows = {}; this.order = []; this.dirty = {}; this.appended = [];
  if (full) this.loadAll();
  else if (this.lastRow > 1 && this.col.id !== undefined) {
    var ids = this.sheet.getRange(2, this.col.id + 1, this.lastRow - 1, 1).getValues();
    for (var r = 0; r < ids.length; r++) {
      var id = String(ids[r][0] || '');
      if (id) { this.rows[id] = { row: r + 2, rec: null }; this.order.push(id); }
    }
  }
}
SheetTable_.prototype.loadAll = function () {
  this.rows = {}; this.order = [];
  if (this.lastRow < 2) { this.loaded = true; return; }
  var values = this.sheet.getRange(2, 1, this.lastRow - 1, this.width).getValues();
  for (var r = 0; r < values.length; r++) {
    var rec = this.fromRow(values[r]);
    if (!rec.id) continue;
    this.rows[rec.id] = { row: r + 2, rec: rec };
    this.order.push(rec.id);
  }
  this.loaded = true;
};
SheetTable_.prototype.fromRow = function (row) {
  var rec = {}, self = this;
  this.fields.forEach(function (f) {
    if (f.type === 'display' || self.col[f.key] === undefined) return;
    rec[f.key] = fromCell_(f, row[self.col[f.key]]);
  });
  return rec;
};
SheetTable_.prototype.ensureRec_ = function (x) {
  if (!x.rec && x.row) x.rec = this.fromRow(this.sheet.getRange(x.row, 1, 1, this.width).getValues()[0]);
  return x.rec;
};
SheetTable_.prototype.all = function () {
  if (!this.full && !this.loaded) {
    var pending = this.rows; this.loadAll();
    for (var id in pending) if (!pending[id].row && pending[id].rec) { this.rows[id] = pending[id]; this.order.push(id); }
  }
  var self = this;
  return this.order.map(function (id) { return JSON.parse(JSON.stringify(self.ensureRec_(self.rows[id]))); });
};
SheetTable_.prototype.get = function (id) {
  var x = id && this.rows[id];
  return x ? JSON.parse(JSON.stringify(this.ensureRec_(x))) : null;
};
SheetTable_.prototype.put = function (rec) {
  var copy = JSON.parse(JSON.stringify(rec));
  var x = this.rows[rec.id];
  if (x) { x.rec = copy; if (x.row) this.dirty[rec.id] = true; }
  else { this.rows[rec.id] = { row: 0, rec: copy }; this.order.push(rec.id); this.appended.push(rec.id); }
};
/** רצף ושורה לכל רשומה — קורא שתי עמודות בלבד */
SheetTable_.prototype.seqList = function () {
  var out = [], self = this;
  if (this.full || this.loaded) {
    this.order.forEach(function (id) { var x = self.rows[id]; if (x.row) out.push({ row: x.row, seq: +(x.rec && x.rec.seq) || 0 }); });
    return out;
  }
  if (this.lastRow < 2 || this.col.seq === undefined) return out;
  var seqs = this.sheet.getRange(2, this.col.seq + 1, this.lastRow - 1, 1).getValues();
  for (var r = 0; r < seqs.length; r++) if (+seqs[r][0]) out.push({ row: r + 2, seq: +seqs[r][0] });
  return out;
};
/** קריאת שורות מסוימות: מעט שורות — אחת אחת; הרבה — בלוק אחד */
SheetTable_.prototype.readRows = function (rows) {
  var self = this, out = [];
  if (this.full || this.loaded) {
    var byRow = {}; this.order.forEach(function (id) { var x = self.rows[id]; if (x.row) byRow[x.row] = x.rec; });
    rows.forEach(function (r) { if (byRow[r]) out.push(JSON.parse(JSON.stringify(byRow[r]))); });
    return out;
  }
  if (rows.length > LIMITS_.fullReadRows) {
    var min = Math.min.apply(null, rows), max = Math.max.apply(null, rows), want = {};
    rows.forEach(function (r) { want[r] = 1; });
    var block = this.sheet.getRange(min, 1, max - min + 1, this.width).getValues();
    block.forEach(function (row, i) { if (want[min + i]) { var rec = self.fromRow(row); if (rec.id) out.push(rec); } });
    return out;
  }
  rows.forEach(function (r) { var rec = self.fromRow(self.sheet.getRange(r, 1, 1, self.width).getValues()[0]); if (rec.id) out.push(rec); });
  return out;
};
SheetTable_.prototype.toRow = function (rec) {
  var row = [], self = this;
  for (var i = 0; i < this.width; i++) row.push('');
  this.fields.forEach(function (f) {
    var c = self.col[f.key];
    if (c === undefined) return;
    if (f.type === 'display') {
      var ref = rec[f.from] ? self.tableFn(f.entity).get(rec[f.from]) : null;
      row[c] = ref ? safeText_(ref.name || '') : '';
    } else row[c] = toCell_(f, rec[f.key]);
  });
  return row;
};
SheetTable_.prototype.flush = function () {
  var self = this;
  Object.keys(this.dirty).forEach(function (id) {
    var x = self.rows[id];
    self.sheet.getRange(x.row, 1, 1, self.width).setValues([self.toRow(x.rec)]);
  });
  this.dirty = {};
  if (this.appended.length) {
    var start = this.sheet.getLastRow() + 1;
    var data = this.appended.map(function (id) { return self.toRow(self.rows[id].rec); });
    this.sheet.getRange(start, 1, data.length, this.width).setValues(data);
    this.appended.forEach(function (id, i) { self.rows[id].row = start + i; });
    this.lastRow = start + data.length - 1;
    this.appended = [];
  }
};
/** מחיקת כל השורות (הכותרות, העיצוב ותיבות הסימון נשארים) */
SheetTable_.prototype.wipe = function () {
  var n = this.sheet.getLastRow() - 1;
  if (n > 0) this.sheet.getRange(2, 1, n, Math.max(this.width, 1)).clearContent();
  this.rows = {}; this.order = []; this.dirty = {}; this.appended = []; this.lastRow = 1; this.loaded = true;
};

/** יומן ביקורת: הוספה בלבד. מזהי הפעולות האחרונים משמשים למניעת כפילות בשליחה חוזרת. */
function AuditLog_(ss) {
  this.sheet = ss.getSheetByName('Audit_Log');
  this.fields = SCHEMA.SYSTEM_SHEETS.audit.fields;
  this.pending = [];
  this.ops = null;
}
AuditLog_.prototype.loadOps = function () {
  if (this.ops) return;
  this.ops = {};
  var last = this.sheet.getLastRow();
  if (last < 2) return;
  var from = Math.max(2, last - LIMITS_.auditWindow + 1), n = last - from + 1;
  var opCol = 7, actCol = 4; // "מזהה פעולה", "פעולה"
  var ops = this.sheet.getRange(from, opCol, n, 1).getValues(), acts = this.sheet.getRange(from, actCol, n, 1).getValues();
  for (var i = 0; i < n; i++) if (ops[i][0]) this.ops[ops[i][0]] = actionToResult_(acts[i][0]);
};
AuditLog_.prototype.opResult = function (opId) { this.loadOps(); return this.ops[opId] || null; };
AuditLog_.prototype.append = function (a) {
  this.loadOps();
  if (a.opId) this.ops[a.opId] = actionToResult_(a.action);
  this.pending.push(this.fields.map(function (f) { return toCell_(f, a[f.key]); }));
};
AuditLog_.prototype.flush = function () {
  if (!this.pending.length) return;
  this.sheet.getRange(this.sheet.getLastRow() + 1, 1, this.pending.length, this.fields.length).setValues(this.pending);
  this.pending = [];
};
AuditLog_.prototype.last = function (n) {
  this.flush();
  var total = this.sheet.getLastRow() - 1;
  if (total <= 0) return [];
  n = Math.min(n || 300, total);
  var vals = this.sheet.getRange(total - n + 2, 1, n, this.fields.length).getValues(), self = this;
  return vals.reverse().map(function (row) {
    var o = {}; self.fields.forEach(function (f, i) { o[f.key] = fromCell_(f, row[i]); }); return o;
  });
};
AuditLog_.prototype.wipe = function () {
  var n = this.sheet.getLastRow() - 1;
  if (n > 0) this.sheet.getRange(2, 1, n, this.fields.length).clearContent();
  this.pending = []; this.ops = {};
};
function actionToResult_(action) { return action === 'conflict' ? 'conflict' : action === 'rejected' ? 'invalid' : 'applied'; }

// ---------- המרות תא ↔ ערך ----------
function safeText_(s) {
  s = String(s);
  return /^[=+\-@]/.test(s) ? "'" + s : s; // מניעת הזרקת נוסחאות
}
function toCell_(f, v) {
  if (v === undefined || v === null || v === '') return f.type === 'bool' ? false : '';
  switch (f.type) {
    case 'number': return typeof v === 'number' ? v : (isFinite(+v) ? +v : '');
    case 'bool': return v === true;
    case 'date': return Utilities.parseDate(v, TZ, 'yyyy-MM-dd');
    case 'datetime': return new Date(v);
    case 'enum': return SCHEMA.ENUMS[f.enumName][v] || safeText_(v);
    case 'list': return safeText_((v || []).join(', '));
    case 'json': return safeText_(JSON.stringify(v));
    default: return safeText_(v);
  }
}
function fromCell_(f, c) {
  if (c === '' || c === null || c === undefined) return f.type === 'bool' ? false : f.type === 'list' ? [] : null;
  switch (f.type) {
    case 'number': return typeof c === 'number' ? c : (isFinite(+c) ? +c : null);
    case 'bool': return c === true || c === 'TRUE' || c === 'כן';
    case 'date':
      if (c instanceof Date) return Utilities.formatDate(c, TZ, 'yyyy-MM-dd');
      var m = String(c).match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/);
      return m ? m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : String(c);
    case 'datetime': return c instanceof Date ? c.toISOString() : String(c);
    case 'enum':
      var map = SCHEMA.ENUMS[f.enumName], s = String(c).trim();
      if (map[s]) return s;
      for (var k in map) if (map[k] === s) return k;
      return s;
    case 'list': return String(c).split(',').map(function (x) { return x.trim(); }).filter(String);
    case 'json': try { return JSON.parse(c); } catch (e) { return c; }
    default: return String(c);
  }
}

// =====================================================================
// הקמה, מבנה ומיגרציות
// =====================================================================
function onOpen() {
  SpreadsheetApp.getUi().createMenu('מאזן')
    .addItem('1. הקמה / עדכון מבנה', 'setup')
    .addItem('2. הצג פרטים לחיבור האפליקציה', 'showConnectionInfo')
    .addSeparator()
    .addItem('בדיקה עצמית (דוח ראיות)', 'selfTest')
    .addItem('בדיקת תבנית ריקה (לפני שיתוף)', 'templateCheck')
    .addItem('גיבוי עכשיו', 'backupNowMenu')
    .addItem('הגדר מזהה לקוח Google', 'promptClientId')
    .addToUi();
}

/** הקמה ראשונה ועדכון מבנה. בטוח להריץ שוב — לא מוחק ולא מזיז נתונים */
function setup() {
  var ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(TZ);
  ss.setSpreadsheetLocale('iw_IL');
  if (!getClientId_()) promptClientId();
  copyGuard_();
  ensureSchema_(true);
  installTriggers_();
  var ui = SpreadsheetApp.getUi();
  ui.alert('ההקמה הושלמה ✓',
    'כל הגיליונות קיימים ומעוצבים, גיבוי שבועי ותיעוד עריכות ידניות הופעלו.\n\n' +
    'השלב הבא: פריסה (Deploy → New deployment → Web app). פרטים בתפריט "מאזן" → "הצג פרטים לחיבור האפליקציה".\n' +
    'אחרי הפריסה מומלץ להריץ "בדיקה עצמית".',
    ui.ButtonSet.OK);
}

/** וידוא מבנה. אם גרסת המבנה בגיליון ישנה — גיבוי עם תאריך ואז מיגרציה שמוסיפה בלבד */
function ensureSchema_(force) {
  var cache = CacheService.getScriptCache();
  if (!force && cache.get('schema_ok') === String(SCHEMA.SCHEMA_VERSION)) return;
  var ss = SpreadsheetApp.getActive();
  var stored = readSchemaVersion_(ss);
  var isNew = stored === null;
  if (!isNew && stored > SCHEMA.SCHEMA_VERSION) throw new Error('הגיליון מגרסה חדשה יותר (' + stored + ') מהשרת (' + SCHEMA.SCHEMA_VERSION + '). עדכן את קוד השרת.');
  if (!isNew && stored < SCHEMA.SCHEMA_VERSION) backupNow_('לפני מיגרציה ' + stored + '→' + SCHEMA.SCHEMA_VERSION);
  var defs = [];
  SCHEMA.ENTITY_NAMES.forEach(function (e) { defs.push({ def: SCHEMA.ENTITIES[e], fields: SCHEMA.allFields(e) }); });
  Object.keys(SCHEMA.SYSTEM_SHEETS).forEach(function (k) { defs.push({ def: SCHEMA.SYSTEM_SHEETS[k], fields: SCHEMA.SYSTEM_SHEETS[k].fields }); });
  defs.forEach(function (d) { ensureSheet_(ss, d.def, d.fields); });
  runMigrations_(ss, isNew ? SCHEMA.SCHEMA_VERSION : stored);
  writeSchemaVersion_(ss, SCHEMA.SCHEMA_VERSION);
  var def = ss.getSheetByName('Sheet1') || ss.getSheetByName('גיליון1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  cache.put('schema_ok', String(SCHEMA.SCHEMA_VERSION), 600);
}

/** כאן נכתבות מיגרציות עתידיות. כל מיגרציה מוסיפה/ממירה — לעולם לא מוחקת שורות */
function runMigrations_(ss, from) {
  // 1→2: גיליון Rules ועמודות חדשות נוספו ע"י ensureSheet_. כאן: ברירת מחדל למדיניות תשלומים בקטגוריות קיימות.
  if (from < 2) {
    var sh = ss.getSheetByName('Categories'), vals = sh.getDataRange().getValues(), h = vals[0];
    var pc = h.indexOf('מדיניות תשלומים'), nc = h.indexOf('שם'), kc = h.indexOf('סוג');
    for (var r = 1; r < vals.length; r++) {
      if (vals[r][pc] || vals[r][kc] !== 'הוצאה') continue;
      var single = /מזון|סופר|אוכל|מסעד|חשבונות|שבת|תקשורת|ריבית|צדקה/.test(String(vals[r][nc]));
      sh.getRange(r + 1, pc + 1).setValue(single ? 'תשלום אחד' : 'פריסה אפשרית');
    }
  }
}

function ensureSheet_(ss, def, fields) {
  var sh = ss.getSheetByName(def.sheet), created = false;
  if (!sh) { sh = ss.insertSheet(def.sheet); created = true; }
  sh.setRightToLeft(true);
  var lastCol = sh.getLastColumn();
  var header = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  // עמודות חסרות נוספות בסוף — עמודות קיימות לא זזות ולא נמחקות
  fields.forEach(function (f) {
    if (header.indexOf(f.he) < 0) { header.push(f.he); sh.getRange(1, header.length).setValue(f.he); }
  });
  sh.setFrozenRows(1);
  var hr = sh.getRange(1, 1, 1, header.length);
  hr.setFontWeight('bold').setBackground('#1f3b57').setFontColor('#ffffff').setWrap(true).setVerticalAlignment('middle');
  var rows = Math.max(sh.getMaxRows() - 1, 1);
  fields.forEach(function (f) {
    var c = header.indexOf(f.he) + 1;
    var rng = sh.getRange(2, c, rows, 1);
    if (f.type === 'date') rng.setNumberFormat('dd/mm/yyyy');
    else if (f.type === 'datetime') rng.setNumberFormat('dd/mm/yyyy HH:mm');
    else if (f.type === 'number') rng.setNumberFormat(/amount|Balance|Limit|Amount|saved|actual|computed|gap/i.test(f.key) ? '#,##0.00' : '0');
    else if (f.type === 'bool') { if (created || rng.getDataValidation() === null) rng.insertCheckboxes(); }
    else rng.setNumberFormat('@');
    if (f.type === 'enum') {
      var labels = Object.keys(SCHEMA.ENUMS[f.enumName]).map(function (k) { return SCHEMA.ENUMS[f.enumName][k]; });
      rng.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(labels, true).setAllowInvalid(true).build());
    }
    // עמודות טכניות — צרות ובאפור
    if (/^(id|seq|deviceId|tokenHash|opId|recordId|categoryId|accountId|toAccountId|recurringId|linkedId|householdId)$/.test(f.key)) {
      sh.setColumnWidth(c, 70); sh.getRange(1, c).setBackground('#6b7c8f');
    }
  });
  if (!sh.getFilter() && sh.getLastRow() >= 1) sh.getRange(1, 1, Math.max(sh.getLastRow(), 2), header.length).createFilter();
  if (created) conditionalFormats_(sh, def, header);
  return sh;
}

function conditionalFormats_(sh, def, header) {
  var rules = [], rows = sh.getMaxRows();
  function colLetter(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  var full = sh.getRange(2, 1, rows - 1, header.length);
  var del = header.indexOf('נמחק') + 1;
  if (del) rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + colLetter(del) + '2=TRUE').setFontColor('#9aa5b1').setStrikethrough(true).setRanges([full]).build());
  if (def.sheet === 'Transactions') {
    var t = header.indexOf('סוג') + 1, a = header.indexOf('סכום') + 1, st = header.indexOf('סטטוס') + 1;
    var amt = sh.getRange(2, a, rows - 1, 1);
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + colLetter(t) + '2="הוצאה"').setFontColor('#b3261e').setRanges([amt]).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + colLetter(t) + '2="הכנסה"').setFontColor('#1b7f3b').setRanges([amt]).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=OR($' + colLetter(st) + '2="צפויה",$' + colLetter(st) + '2="ממתינה")').setBackground('#fff8e1').setRanges([full]).build());
  }
  if (def.sheet === 'Accounts') {
    var ob = header.indexOf('יתרת פתיחה') + 1;
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenNumberLessThan(0).setFontColor('#b3261e').setRanges([sh.getRange(2, ob, rows - 1, 1)]).build());
  }
  if (def.sheet === 'Users') {
    var stc = header.indexOf('מצב') + 1;
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + colLetter(stc) + '2<>"פעיל"').setFontColor('#9aa5b1').setRanges([full]).build());
  }
  if (def.sheet === 'Audit_Log') {
    var ac = header.indexOf('פעולה') + 1;
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('conflict').setBackground('#fde7e9').setRanges([sh.getRange(2, ac, rows - 1, 1)]).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('rejected').setBackground('#fff3cd').setRanges([sh.getRange(2, ac, rows - 1, 1)]).build());
  }
  sh.setConditionalFormatRules(rules);
}

function readSchemaVersion_(ss) {
  var sh = ss.getSheetByName('Settings');
  if (!sh || sh.getLastRow() < 2) return null;
  var vals = sh.getDataRange().getValues(), h = vals[0], k = h.indexOf('מפתח'), v = h.indexOf('ערך (JSON)');
  for (var i = 1; i < vals.length; i++) if (vals[i][k] === 'schemaVersion') return +vals[i][v];
  return null;
}
function writeSchemaVersion_(ss, ver) {
  var sh = ss.getSheetByName('Settings'), vals = sh.getDataRange().getValues(), h = vals[0];
  var k = h.indexOf('מפתח'), v = h.indexOf('ערך (JSON)'), l = h.indexOf('תיאור'), id = h.indexOf('מזהה');
  for (var i = 1; i < vals.length; i++) if (vals[i][k] === 'schemaVersion') { sh.getRange(i + 1, v + 1).setValue(String(ver)); return; }
  var row = []; for (var j = 0; j < h.length; j++) row.push('');
  row[k] = 'schemaVersion'; row[v] = String(ver); row[l] = 'גרסת מבנה הנתונים — מנוהל אוטומטית, לא לשנות'; if (id >= 0) row[id] = 'schemaVersion';
  sh.appendRow(row);
}

function promptClientId() {
  var ui = SpreadsheetApp.getUi();
  var cur = getClientId_();
  var r = ui.prompt('מזהה לקוח Google (Client ID)',
    'הדבק את ה-Client ID של האפליקציה (מסתיים ב-.apps.googleusercontent.com).\nהוא מופיע במסך "פתיחת משק בית" באפליקציה. הוא לא סוד.' + (cur ? '\n\nכרגע: ' + cur : ''),
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var v = r.getResponseText().trim();
  if (!/\.apps\.googleusercontent\.com$/.test(v)) { ui.alert('המזהה לא נראה תקין. לא נשמר.'); return; }
  PropertiesService.getScriptProperties().setProperty('GOOGLE_CLIENT_ID', v);
  CacheService.getScriptCache().remove('schema_ok');
}

function showConnectionInfo() {
  var url = ScriptApp.getService().getUrl();
  var ui = SpreadsheetApp.getUi();
  ui.alert('חיבור האפליקציה',
    (url ? 'כתובת השרת:\n' + url + '\n\nמעתיקים את הכתובת ומדביקים באפליקציה במסך "פתיחת משק בית".'
      : 'השרת עוד לא נפרס. בעורך הסקריפט: Deploy → New deployment → סוג Web app,\nExecute as: Me, Who has access: Anyone. אחר כך חוזרים לכאן.') +
    '\n\nבעל משק הבית: ' + Session.getEffectiveUser().getEmail() +
    '\nמזהה לקוח: ' + (getClientId_() || 'לא הוגדר'), ui.ButtonSet.OK);
}

// =====================================================================
// גיבוי — עותק של הגיליון. משתמש בהרשאת "הגיליון הנוכחי" + drive.file (רק קבצים שהסקריפט עצמו יצר)
// =====================================================================
function backupNowMenu() {
  var b = backupNow_('גיבוי ידני');
  SpreadsheetApp.getUi().alert('נוצר גיבוי: ' + b.name + (b.note ? '\n' + b.note : ''));
}
function weeklyBackup() { backupNow_('גיבוי שבועי'); rotateAudit_(); }

/**
 * גיבוי: קובץ JSON עם כל הגיליונות (ערכים), בתיקייה "מאזן — גיבויים" שהסקריפט יצר ב־Drive.
 * עובד בהרשאות המצומצמות (גיליון נוכחי + drive.file): שכפול גיליון ו־DriveApp דורשים גישה לכל ה־Drive,
 * ולכן הגישה ל־Drive היא ישירות דרך Drive API עם האסימון של הסקריפט — רק לקבצים שהסקריפט עצמו יצר.
 * גיבויים רגילים: נשמרים 12 האחרונים. ארכיון לפני מחיקה ולפני מיגרציה: לא נמחקים אוטומטית.
 */
var DRIVE_API_ = 'https://www.googleapis.com/drive/v3/files', DRIVE_UPLOAD_ = 'https://www.googleapis.com/upload/drive/v3/files';
function drive_(method, url, payload, contentType) {
  var p = { method: method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true, followRedirects: false };
  if (payload != null) { p.payload = payload; p.contentType = contentType || 'application/json; charset=UTF-8'; }
  var r = UrlFetchApp.fetch(url, p), code = r.getResponseCode(), txt = r.getContentText();
  if (code < 200 || code >= 300) throw new Error('Drive ' + code + ': ' + String(txt).slice(0, 200));
  return txt ? JSON.parse(txt) : {};
}
function backupFolderId_(props) {
  var fid = props.getProperty('BACKUP_FOLDER_ID');
  if (fid) {
    try { var f = drive_('get', DRIVE_API_ + '/' + encodeURIComponent(fid) + '?fields=id,trashed'); if (f && f.id && !f.trashed) return fid; } catch (e) { /* נמחקה — ניצור חדשה */ }
  }
  var nf = drive_('post', DRIVE_API_ + '?fields=id', JSON.stringify({ name: BACKUP_FOLDER, mimeType: 'application/vnd.google-apps.folder' }));
  props.setProperty('BACKUP_FOLDER_ID', nf.id);
  return nf.id;
}
function driveCreateJson_(name, folderId, content) {
  var bnd = 'mazan' + Utilities.getUuid().replace(/-/g, '');
  var body = '--' + bnd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify({ name: name, parents: [folderId], mimeType: 'application/json' }) +
    '\r\n--' + bnd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + content + '\r\n--' + bnd + '--';
  var ct = 'multipart/related; boundary=' + bnd;
  return drive_('post', DRIVE_UPLOAD_ + '?uploadType=multipart&fields=id,name,parents,webViewLink', Utilities.newBlob(body, ct).getBytes(), ct); // בתים ב־UTF-8: עברית נשמרת נכון
}
function driveTrash_(id) { drive_('patch', DRIVE_API_ + '/' + encodeURIComponent(id) + '?fields=id', JSON.stringify({ trashed: true })); }
function driveInfo_(id) { return drive_('get', DRIVE_API_ + '/' + encodeURIComponent(id) + '?fields=id,name,parents,trashed'); }
function backupNow_(label) {
  var ss = SpreadsheetApp.getActive(), props = PropertiesService.getScriptProperties();
  var name = ss.getName() + ' — ' + label + ' — ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH-mm');
  var data = { app: 'mazan', kind: 'backup', label: label, at: new Date().toISOString(), schema: SCHEMA.SCHEMA_VERSION, spreadsheet: ss.getName(), sheets: {} };
  ss.getSheets().forEach(function (sh) { data.sheets[sh.getName()] = sh.getDataRange().getValues(); });
  var file;
  try { file = driveCreateJson_(name + '.json', backupFolderId_(props), JSON.stringify(data)); }
  catch (e) { throw new Error('הגיבוי לא נשמר בתיקייה "' + BACKUP_FOLDER + '": ' + (e.message || e)); }
  var id = file.id, keep = /ארכיון|מיגרציה/.test(label);
  var list = JSON.parse(props.getProperty('BACKUP_IDS') || '[]');
  list.push({ id: id, name: name, at: data.at, keep: keep });
  var regular = list.filter(function (b) { return !b.keep; });
  while (regular.length > BACKUPS_TO_KEEP) {
    var old = regular.shift();
    try { driveTrash_(old.id); } catch (e) { /* כבר נמחק */ }
    list = list.filter(function (b) { return b.id !== old.id; });
  }
  props.setProperty('BACKUP_IDS', JSON.stringify(list.slice(-100)));
  props.setProperty('LAST_BACKUP', data.at);
  return { name: name, url: file.webViewLink || '', id: id, note: '', moved: true };
}

/** יומן ביקורת גדול: שורות ישנות עוברות לגיליון Audit_Archive (לא נמחקות) */
function rotateAudit_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName('Audit_Log');
  var rows = sh.getLastRow() - 1;
  if (rows <= LIMITS_.auditRotateAt) return 0;
  var move = rows - LIMITS_.auditKeep, width = SCHEMA.SYSTEM_SHEETS.audit.fields.length;
  var arch = ss.getSheetByName('Audit_Archive');
  if (!arch) { arch = ss.insertSheet('Audit_Archive'); arch.setRightToLeft(true); arch.getRange(1, 1, 1, width).setValues([SCHEMA.SYSTEM_SHEETS.audit.fields.map(function (f) { return f.he; })]); arch.setFrozenRows(1); }
  var vals = sh.getRange(2, 1, move, width).getValues();
  arch.getRange(arch.getLastRow() + 1, 1, move, width).setValues(vals);
  sh.deleteRows(2, move);
  return move;
}

// =====================================================================
// טריגרים: גיבוי שבועי ותיעוד עריכות ידניות בגיליון
// =====================================================================
function installTriggers_() {
  var ss = SpreadsheetApp.getActive();
  var have = {};
  ScriptApp.getProjectTriggers().forEach(function (t) { have[t.getHandlerFunction()] = true; });
  if (!have.weeklyBackup) ScriptApp.newTrigger('weeklyBackup').timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
  if (!have.onSheetEdit) ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(ss).onEdit().create();
}

/**
 * עריכה ידנית בגיליון נתונים: מעדכנים גרסה, רצף וזמן, כדי שהמכשירים יקבלו את השינוי
 * וכדי שעריכה מקבילה מהאפליקציה תזוהה כקונפליקט ולא תדרוס. הרצף נשמר לפני הכתיבה לשורות.
 */
function onSheetEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet(), name = sh.getName();
  var entity = null;
  SCHEMA.ENTITY_NAMES.forEach(function (k) { if (SCHEMA.ENTITIES[k].sheet === name) entity = k; });
  if (!entity || e.range.getRow() < 2) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    function col(he) { return header.indexOf(he) + 1; }
    var props = PropertiesService.getScriptProperties();
    var first = e.range.getRow(), last = e.range.getLastRow(), count = last - first + 1;
    var base = +props.getProperty('SEQ') || 0;
    props.setProperty('SEQ', String(base + count)); // רזרבה לפני כתיבה
    var editor = (e.user && e.user.getEmail && e.user.getEmail()) || 'עריכה ידנית בגיליון';
    var auditRows = [], seq = base;
    for (var r = first; r <= last; r++) {
      var idC = col('מזהה'), verC = col('גרסה'), seqC = col('רצף סנכרון'), updC = col('עודכן'), byC = col('עודכן ע״י'), crC = col('נוצר');
      var id = sh.getRange(r, idC).getValue();
      if (!id) {
        var nonEmpty = sh.getRange(r, 1, 1, header.length).getValues()[0].some(function (v) { return v !== '' && v !== false; });
        if (!nonEmpty) continue;
        id = Utilities.getUuid();
        sh.getRange(r, idC).setValue(id);
        sh.getRange(r, crC).setValue(new Date());
      }
      var ver = (+sh.getRange(r, verC).getValue() || 0) + 1;
      seq++;
      sh.getRange(r, verC).setValue(ver);
      sh.getRange(r, seqC).setValue(seq);
      sh.getRange(r, updC).setValue(new Date());
      sh.getRange(r, byC).setValue(editor);
      auditRows.push([new Date(), editor, 'גיליון', 'manual-edit', entity, safeText_(String(id)), '', ver, 'עריכה ידנית בגיליון, תא ' + e.range.getA1Notation()]);
    }
    if (auditRows.length) {
      var a = SpreadsheetApp.getActive().getSheetByName('Audit_Log');
      a.getRange(a.getLastRow() + 1, 1, auditRows.length, auditRows[0].length).setValues(auditRows);
    }
  } finally { lock.releaseLock(); }
}

// =====================================================================
// בדיקה עצמית — דוח ראיות לבדיקה מול Google אמיתי
// =====================================================================
/**
 * גיליון שהועתק (מהתבנית או מגיליון אחר) עלול לשאת מאפייני סקריפט של המקור.
 * מזהים לפי מזהה הגיליון ומאפסים את מה ששייך למקור. מזהה הלקוח נשמר.
 */
function copyGuard_() {
  var ss = SpreadsheetApp.getActive(), props = PropertiesService.getScriptProperties();
  var mine = ss.getId(), stored = props.getProperty('SHEET_ID');
  if (stored === mine) return false;
  var keys = props.getKeys(), state = keys.filter(function (k) { return COPY_STATE_RX_.test(k); });
  // עותק: מזהה גיליון של גיליון אחר, או מצב (רצף/גיבוי/Push) בלי מזהה גיליון — כנראה הגיע מהמקור
  var inherited = !!stored || state.length > 0;
  if (inherited) state.forEach(function (k) { props.deleteProperty(k); }); // GOOGLE_CLIENT_ID לא נוגעים
  props.setProperty('SHEET_ID', mine);
  try { CacheService.getScriptCache().remove('copy_ok'); } catch (e) { /* */ }
  return inherited;
}
/** בכל בקשה (זול: נבדק פעם ב־10 דקות) — כדי שעותק לא ישתמש במצב של המקור גם אם לא הורצה "הקמה" */
function copyGuardCached_() {
  var c = CacheService.getScriptCache(), id = SpreadsheetApp.getActive().getId();
  if (c.get('copy_ok') === id) return;
  copyGuard_();
  c.put('copy_ok', id, 600);
}

/**
 * בדיקה עצמית — דוח ראיות עם תשובה חד־משמעית.
 * כל שורה: ✓ תקין · ⚠ אזהרה (אפשר להמשיך, לקרוא) · ✗ כשל (לא להמשיך) — ובכשל/אזהרה: הצעד הבא לתיקון.
 */
function selfTest() {
  var ss = SpreadsheetApp.getActive(), props = PropertiesService.getScriptProperties(), lines = [], fails = 0, warns = 0;
  function WARN(msg) { var w = new Error(msg); w.warn = true; return w; }
  function check(name, fn, fix) {
    var t0 = Date.now();
    try { lines.push(['✓', name, String(fn() || ''), '', (Date.now() - t0) + 'ms']); }
    catch (e) {
      if (e && e.warn) { warns++; lines.push(['⚠ אזהרה', name, String(e.message), fix || '', (Date.now() - t0) + 'ms']); }
      else { fails++; lines.push(['✗ כשל', name, String(e && e.message || e), fix || '', (Date.now() - t0) + 'ms']); }
    }
  }
  var copied = false;
  check('גיליון זה (לא עותק עם הגדרות של גיליון אחר)', function () { copied = copyGuard_(); return copied ? 'זוהה עותק — אופסו רצף, תיקיית גיבוי, גיבוי אחרון, מפתח ההתראות ומכשירי ההתראות של המקור' : 'מזהה ' + ss.getId().slice(0, 8) + '…'; });
  check('גרסאות', function () {
    var lc = CacheService.getScriptCache().get('last_client'), c = lc ? JSON.parse(lc) : null;
    return 'שרת ' + SCHEMA.APP_VERSION + ' · פרוטוקול ' + SCHEMA.API_VERSION + ' (מקבל אפליקציות ' + SCHEMA.MIN_CLIENT_API + '–' + SCHEMA.API_VERSION + ') · מבנה ' + SCHEMA.SCHEMA_VERSION +
      ' · אפליקציה אחרונה שפנתה: ' + (c ? (c.v || 'ללא גרסה') + ' ב־' + Utilities.formatDate(new Date(c.at), TZ, 'dd/MM HH:mm') : 'אין ב־6 השעות האחרונות');
  });
  check('התראות (Web Push): מפתח וחתימה', function () {
    var r = pushSelfCheck_();
    if (r.signMs > 5000) throw WARN('חתימת ES256 לקחה ' + r.signMs + 'ms — איטי; כל התראה תתעכב בהתאם');
    return 'חתימת ES256: ' + r.signMs + 'ms · מכשירים רשומים: ' + r.devices + ' · ' + (r.keySaved ? 'מפתח מ־' + String(r.keyCreated).slice(0, 10) : 'מפתח עוד לא נוצר (ייווצר כשחבר מפעיל התראות)');
  }, 'אם יש שגיאה — לשלוח לקלוד את הדוח. אם איטי — עדיין עובד, רק לאט.');
  check('מזהה לקוח Google מוגדר', function () { var c = getClientId_(); if (!c) throw new Error('חסר'); if (!/\.apps\.googleusercontent\.com$/.test(c)) throw new Error('לא נראה כמו מזהה לקוח: ' + c); return c; },
    'בתפריט מאזן › "הגדר מזהה לקוח Google" — להדביק את ה־Client ID מ־Google Cloud (מסתיים ב־.apps.googleusercontent.com).');
  check('בעל ה-Drive (בעלים יחיד של משק הבית)', function () { var o = ownerEmail_(); if (!o) throw new Error('לא ידוע'); return o; });
  check('השרת פרוס (Web app)', function () { var u = ScriptApp.getService().getUrl(); if (!u) throw new Error('השרת לא נפרס'); return u; },
    'בעורך Apps Script: Deploy › New deployment › Web app · Execute as: Me · Who has access: Anyone › Deploy. ואז להריץ שוב.');
  check('אימות מקומי (BigInt זמין)', function () { if (typeof BigInt !== 'function') throw WARN('אין BigInt — האימות ייעשה דרך שרת tokeninfo של Google (איטי יותר)'); return 'כן'; },
    'לוודא ב־Project Settings שהסקריפט רץ ב־V8 (appsscript.json: "runtimeVersion": "V8").');
  check('טעינת מפתחות Google (JWKS)', function () { var j = getJwks_(false); if (!j || !(j.keys || []).length) throw new Error('לא נטענו מפתחות'); return j.keys.length + ' מפתחות'; },
    'לוודא שהקובץ appsscript.json הודבק במלואו (כולל urlFetchWhitelist) ושהסקריפט אושר עם הרשאת "שירות חיצוני".');
  check('אסימון מזויף נדחה', function () {
    try { verifyIdToken_('eyJhbGciOiJSUzI1NiIsImtpZCI6Inh4In0.eyJhdWQiOiJ4In0.c2ln'); } catch (e) { return 'נדחה: ' + e.message; }
    throw new Error('אסימון מזויף התקבל!');
  }, 'לא להמשיך. לשלוח לקלוד את דוח הבדיקה — זו תקלת אבטחה.');
  check('גרסת מבנה וגיליונות', function () { var v = readSchemaVersion_(ss); if (v !== SCHEMA.SCHEMA_VERSION || !allSheetsExist_(ss)) throw new Error('גרסה ' + v + ', צריך ' + SCHEMA.SCHEMA_VERSION + ', או שחסר גיליון'); return 'גרסה ' + v; },
    'בתפריט מאזן › "1. הקמה / עדכון מבנה". לא מוחק נתונים.');
  check('טריגרים', function () {
    var h = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
    var miss = ['weeklyBackup', 'onSheetEdit'].filter(function (x) { return h.indexOf(x) < 0; });
    if (miss.length) throw new Error('חסר: ' + miss.join(', ') + (h.length ? ' (קיימים: ' + h.join(', ') + ')' : ''));
    var dup = h.filter(function (x, i) { return h.indexOf(x) !== i; });
    if (dup.length) throw WARN('טריגר כפול: ' + dup.join(', '));
    return 'גיבוי שבועי (ראשון 03:00) · תיעוד עריכה ידנית';
  }, 'בתפריט מאזן › "1. הקמה / עדכון מבנה" — יוצר את הטריגרים החסרים. טריגר כפול: למחוק אחד בעורך › Triggers.');
  check('גיבוי: יצירה בהרשאות המצומצמות', function () {
    var b = backupNow_('בדיקה עצמית');
    var f = driveInfo_(b.id), fid = props.getProperty('BACKUP_FOLDER_ID');
    var where = (f.parents || []).indexOf(fid) >= 0 ? BACKUP_FOLDER : '?';
    var nm = f.name; driveTrash_(b.id);
    var list = JSON.parse(props.getProperty('BACKUP_IDS') || '[]').filter(function (x) { return x.id !== b.id; });
    props.setProperty('BACKUP_IDS', JSON.stringify(list));
    if (!b.moved) throw new Error('הגיבוי נוצר אבל לא עבר לתיקייה "' + BACKUP_FOLDER + '" (נשאר ב"' + where + '"). ' + b.note);
    if (where !== BACKUP_FOLDER) throw new Error('הגיבוי נמצא ב"' + where + '" ולא ב"' + BACKUP_FOLDER + '"');
    return 'נוצר בתיקייה "' + where + '", ונמחק (לאשפה): ' + nm;
  }, 'לא להמשיך לנתונים אמיתיים. לשלוח לקלוד את הדוח: הגיבוי לא נשמר בתיקיית הגיבויים.');
  check('גיבוי אחרון', function () {
    var lb = props.getProperty('LAST_BACKUP');
    if (!lb) throw WARN('עדיין לא נוצר גיבוי');
    var days = (Date.now() - new Date(lb).getTime()) / 864e5;
    var txt = Utilities.formatDate(new Date(lb), TZ, 'dd/MM/yyyy HH:mm');
    if (days > 8) throw WARN('לפני ' + Math.floor(days) + ' ימים (' + txt + ') — הגיבוי השבועי לא רץ');
    return txt;
  }, 'בתפריט מאזן › "גיבוי עכשיו", ולבדוק שהטריגר weeklyBackup קיים.');
  var tables = {};
  function table(n) { var d = SCHEMA.ENTITIES[n] || SCHEMA.SYSTEM_SHEETS[n]; return tables[n] = tables[n] || new SheetTable_(ss, n, d, table, !!SMALL_TABLES_[n]); }
  check('רצף סנכרון', function () {
    var mx = maxSeq_(table), p = +props.getProperty('SEQ') || 0;
    if (p < mx) throw new Error('הרצף השמור ' + p + ' נמוך מהרצף בגיליון ' + mx);
    return 'שמור ' + p + ' · מקסימום בגיליון ' + mx;
  }, 'לפתוח את האפליקציה פעם אחת כבעלים (הפנייה מתקנת), ולהריץ שוב. אם חוזר — לשלוח לקלוד.');
  check('מספר שורות', function () {
    var parts = [], total = 0;
    SCHEMA.ENTITY_NAMES.concat(Object.keys(SCHEMA.SYSTEM_SHEETS)).forEach(function (k) {
      var d = SCHEMA.ENTITIES[k] || SCHEMA.SYSTEM_SHEETS[k], sh = ss.getSheetByName(d.sheet);
      var n = sh ? Math.max(0, sh.getLastRow() - 1) : 0; total += n; parts.push(d.sheet + ' ' + n);
    });
    return parts.join(' · ');
  });
  check('משק בית וחברים', function () {
    var reg = ss.getSheetByName(SCHEMA.SYSTEM_SHEETS.households.sheet), mem = ss.getSheetByName(SCHEMA.SYSTEM_SHEETS.members.sheet);
    var hh = reg ? Math.max(0, reg.getLastRow() - 1) : 0, mm = mem ? Math.max(0, mem.getLastRow() - 1) : 0;
    if (!hh) throw WARN('עוד לא נפתח משק בית בשרת הזה');
    return hh + ' משק בית · ' + mm + ' שורות חברים (כולל מוסרים)';
  }, 'באפליקציה: "פתיחת משק בית חדש" עם כתובת השרת (מאזן › "2. הצג פרטים לחיבור האפליקציה").');

  var verdict = fails ? '✗ ' + fails + ' כשלים — לא להמשיך לנתונים אמיתיים לפני תיקון' : warns ? '⚠ עבר עם ' + warns + ' אזהרות — לקרוא את עמודת "מה לעשות"' : '✓ הכול תקין';
  var sh = ss.getSheetByName('SelfTest') || ss.insertSheet('SelfTest');
  sh.setRightToLeft(true);
  var stamp = Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy HH:mm:ss');
  var rows = [['בדיקה עצמית ' + stamp, verdict, 'שרת ' + SCHEMA.APP_VERSION, '', ''], ['תוצאה', 'בדיקה', 'פרטים', 'מה לעשות', 'זמן']].concat(lines).concat([['', '', '', '', '']]);
  sh.insertRowsBefore(1, rows.length);
  sh.getRange(1, 1, rows.length, 5).setValues(rows);
  try {
    sh.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground(fails ? '#f4c7c3' : warns ? '#fce8b2' : '#b7e1cd');
    lines.forEach(function (l, i) { if (l[0] !== '✓') sh.getRange(i + 3, 1, 1, 5).setBackground(l[0].indexOf('✗') === 0 ? '#f4c7c3' : '#fce8b2'); });
  } catch (e) { /* עיצוב בלבד */ }
  try {
    SpreadsheetApp.getUi().alert('בדיקה עצמית — ' + verdict, lines.filter(function (l) { return l[0] !== '✓'; }).map(function (l) { return l[0] + ' ' + l[1] + ': ' + l[2] + (l[3] ? '\n   ← ' + l[3] : ''); }).join('\n') || 'כל ' + lines.length + ' הבדיקות עברו. התוצאות בגיליון SelfTest.', SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) { /* בלי ממשק */ }
  return { ok: !fails, fails: fails, warns: warns, verdict: verdict, lines: lines };
}

/** לפני שיתוף התבנית: מוודא שאין בה שום נתון, חבר, טריגר או הגדרה של משק בית */
function templateCheck() {
  var ss = SpreadsheetApp.getActive(), props = PropertiesService.getScriptProperties(), issues = [];
  ss.getSheets().forEach(function (sh) {
    var n = sh.getName();
    if (n === 'SelfTest') { issues.push('קיים גיליון SelfTest — למחוק אותו'); return; }
    var data = Math.max(0, sh.getLastRow() - 1);
    if (data > 0) issues.push('בגיליון ' + n + ' יש ' + data + ' שורות נתונים');
  });
  if (props.getProperty('VAPID')) issues.push('בתבנית קיים מפתח התראות (VAPID) — כל עותק היה יורש אותו. אסור לשתף');
  if (+props.getProperty('PUSH_DEVICES_N')) issues.push('בתבנית רשומים מכשירים להתראות — אסור לשתף');
  var keys = props.getKeys().filter(function (k) { return k !== 'GOOGLE_CLIENT_ID'; });
  if (keys.length) issues.push('מאפייני סקריפט שנשארו: ' + keys.join(', ') + ' — הגיליון הזה כבר שימש כשרת');
  var trig = ScriptApp.getProjectTriggers();
  if (trig.length) issues.push(trig.length + ' טריגרים מותקנים (בתבנית לא צריך — כל בעלים מתקין בהקמה אצלו)');
  var ok = !issues.length;
  var msg = ok ? '✓ התבנית ריקה: אין נתונים, אין חברים, אין טריגרים ואין הגדרות של משק בית.\nמותר לשתף אותה כ"צופה" ולהפיק קישור /copy.'
    : '✗ התבנית לא ריקה — לא לשתף:\n• ' + issues.join('\n• ') + '\n\nהפתרון הפשוט: ליצור תבנית חדשה מגיליון ריק לפי ההוראות, ולא להריץ בה "הקמה".';
  try { SpreadsheetApp.getUi().alert('בדיקת תבנית', msg, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { /* */ }
  return { ok: ok, issues: issues };
}
