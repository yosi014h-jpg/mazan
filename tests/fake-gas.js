/*
 * fake-gas.js — סביבת Google Apps Script מדומה, כדי להריץ את קוד השרת האמיתי (Sheets.gs וכו׳)
 * ב-Node מול "גיליון" בזיכרון. כך נבדקים גם המתאם לגיליונות, ההמרות, הנעילה ויומן הביקורת.
 * אסימוני Google מוחלפים כאן באסימוני בדיקה "test:<email>".
 */
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');

function chain() {
  var p = new Proxy(function () {}, { get: function (t, k) { if (k === 'build') return function () { return {}; }; return function () { return p; }; }, apply: function () { return p; } });
  return p;
}

function jerusalemOffsetMinutes(utcMs) {
  var d = new Date(utcMs);
  var parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d);
  var o = {}; parts.forEach(function (x) { o[x.type] = x.value; });
  var asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute);
  return Math.round((asUtc - Math.floor(utcMs / 60000) * 60000) / 60000);
}

function FakeSheet(name) {
  this.name = name; this.v = []; // מערך שורות
}
FakeSheet.prototype.ensure = function (r, c) {
  while (this.v.length < r) this.v.push([]);
  for (var i = 0; i < this.v.length; i++) while (this.v[i].length < c) this.v[i].push('');
};
FakeSheet.prototype.getLastRow = function () {
  for (var r = this.v.length; r >= 1; r--) if (this.v[r - 1].some(function (x) { return x !== '' && x !== false && x !== null; })) return r;
  return 0;
};
FakeSheet.prototype.getLastColumn = function () { return this.v.reduce(function (m, row) {
  var last = 0; row.forEach(function (x, i) { if (x !== '' && x !== null) last = i + 1; }); return Math.max(m, last); }, 0); };
FakeSheet.prototype.getMaxRows = function () { return 1000; };
FakeSheet.prototype.getName = function () { return this.name; };
var STATS = { cellsRead: 0, readCalls: 0, cellsWritten: 0, writeCalls: 0, failWriteAt: 0, writes: 0 };
FakeSheet.prototype.getRange = function (r, c, nr, nc) {
  var sh = this; nr = nr || 1; nc = nc || 1;
  var rng = {
    getValues: function () {
      STATS.cellsRead += nr * nc; STATS.readCalls++;
      sh.ensure(r + nr - 1, c + nc - 1);
      var out = [];
      for (var i = 0; i < nr; i++) out.push(sh.v[r - 1 + i].slice(c - 1, c - 1 + nc).map(function (x) { return x instanceof Date ? new Date(x.getTime()) : x; }));
      return out;
    },
    getValue: function () { return rng.getValues()[0][0]; },
    clearContent: function () {
      sh.ensure(r + nr - 1, c + nc - 1);
      for (var i = 0; i < nr; i++) for (var j = 0; j < nc; j++) sh.v[r - 1 + i][c - 1 + j] = '';
      return rng;
    },
    setValues: function (vals) {
      STATS.writes++;
      if (STATS.failWriteAt && STATS.writes === STATS.failWriteAt) throw new Error('כשל מדומה בכתיבה מספר ' + STATS.writes);
      STATS.cellsWritten += nr * nc; STATS.writeCalls++;
      if (vals.length !== nr || vals[0].length !== nc) throw new Error('setValues: גודל לא תואם ' + vals.length + 'x' + vals[0].length + ' מול ' + nr + 'x' + nc);
      sh.ensure(r + nr - 1, c + nc - 1);
      for (var i = 0; i < nr; i++) for (var j = 0; j < nc; j++) {
        var x = vals[i][j];
        if (typeof x === 'string' && x[0] === "'") x = x.slice(1); // כמו ב-Sheets: גרש מוביל = טקסט
        else if (typeof x === 'string' && /^=/.test(x)) throw new Error('נכתבה נוסחה: ' + x);
        sh.v[r - 1 + i][c - 1 + j] = x;
      }
      return rng;
    },
    setValue: function (x) { return rng.setValues([[x]]); },
    getA1Notation: function () { return 'R' + r + 'C' + c; },
    getSheet: function () { return sh; },
    getRow: function () { return r; },
    getLastRow: function () { return r + nr - 1; },
    getDataValidation: function () { return null; }
  };
  var px = new Proxy(rng, { get: function (t, k) { return k in t ? t[k] : function () { return px; }; } });
  ['setValues', 'setValue', 'clearContent'].forEach(function (k) { var f = rng[k]; rng[k] = function (v) { f(v); return px; }; });
  return px;
};
FakeSheet.prototype.getDataRange = function () { return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); };
FakeSheet.prototype.deleteRows = function (start, n) { this.v.splice(start - 1, n); };
FakeSheet.prototype.insertRowsBefore = function (at, n) { var w = (this.v[0] || []).length; for (var i = 0; i < n; i++) { var row = []; for (var j = 0; j < w; j++) row.push(''); this.v.splice(at - 1, 0, row); } };
FakeSheet.prototype.appendRow = function (row) { var r = this.getLastRow() + 1; this.getRange(r, 1, 1, row.length).setValues([row]); };
['setRightToLeft', 'setFrozenRows', 'setColumnWidth', 'setConditionalFormatRules'].forEach(function (k) { FakeSheet.prototype[k] = function () {}; });
FakeSheet.prototype.getFilter = function () { return this._f || null; };
// createFilter נקרא על range; מטופל דרך ה-Proxy

function createGasServer(opts) {
  opts = opts || {};
  var sheets = {}, order = [];
  var ss = {
    getSheetByName: function (n) { counters.sheetOpens++; return sheets[n] || null; },
    insertSheet: function (n) { sheets[n] = new FakeSheet(n); order.push(n); return sheets[n]; },
    getSheets: function () { return order.map(function (n) { return sheets[n]; }).filter(Boolean); },
    deleteSheet: function (s) { delete sheets[s.name]; order = order.filter(function (n) { return n !== s.name; }); },
    getId: function () { return ssId; }, getName: function () { return 'מאזן'; },
    copy: function (name) {
      var snap = {}; Object.keys(sheets).forEach(function (n) { snap[n] = JSON.parse(JSON.stringify(sheets[n].v)); });
      var id = 'copy-' + (backups.length + 1) + '-' + 'x'.repeat(30); backups.push(name); copies[id] = { name: name, snap: snap, trashed: false };
      if (opts.failBackup) throw new Error('כשל מדומה בגיבוי');
      return { getId: function () { return id; }, getUrl: function () { return 'https://docs.google.com/spreadsheets/d/' + id; } };
    },
    setSpreadsheetTimeZone: function () {}, setSpreadsheetLocale: function () {}
  };
  ss.insertSheet('Sheet1');
  var ssId = opts.ssId || 'fake-ss', triggers = [], pushSent = [];
  var props = {}, cache = {}, backups = [], copies = {}, counters = { locks: 0, sheetOpens: 0, urlFetch: 0 };
  function mkFolder(fid, fname) {
    return { getId: function () { return fid; }, getName: function () { return fname; },
      createFile: function (name, content) {
        if (opts.failBackup) throw new Error('כשל מדומה בגיבוי');
        if (opts.failMove) throw new Error('Access denied: DriveApp (מדומה)');
        var id = 'copy-' + (backups.length + 1) + '-' + 'x'.repeat(30); backups.push(name.replace(/\.json$/, ''));
        copies[id] = { name: name, snap: JSON.parse(content).sheets, trashed: false, folder: fname };
        return { getId: function () { return id; }, getUrl: function () { return 'https://drive.google.com/file/d/' + id; } };
      } };
  }
  var driveFolders = {};
  function resp(code, obj) { return { getResponseCode: function () { return code; }, getContentText: function () { return obj == null ? '' : JSON.stringify(obj); } }; }
  function fakeDrive(url, p) {
    if (!/^Bearer /.test((p.headers || {}).Authorization || '')) return resp(401, { error: 'no token' });
    var m = (p.method || 'get').toLowerCase(), idm = /\/files\/([^?]+)/.exec(url), id = idm && decodeURIComponent(idm[1]);
    if (/\/upload\//.test(url) && m === 'post') {
      if (opts.failBackup) throw new Error('כשל מדומה בגיבוי');
      if (opts.failMove) return resp(403, { error: 'insufficientPermissions (מדומה)' });
      var raw = Array.isArray(p.payload) ? Buffer.from(p.payload.map(function (b) { return (b + 256) % 256; })).toString('utf8') : String(p.payload);
      var parts = raw.split(/\r\n\r\n/), meta = JSON.parse(parts[1].split('\r\n--')[0]), content = parts[2].replace(/\r\n--[^\r\n]*--$/, '');
      var nid = 'copy-' + (backups.length + 1) + '-' + 'x'.repeat(30); backups.push(meta.name.replace(/\.json$/, ''));
      copies[nid] = { name: meta.name, snap: JSON.parse(content).sheets, trashed: false, parents: meta.parents, folder: driveFolders[meta.parents[0]] };
      return resp(200, { id: nid, name: meta.name, parents: meta.parents, webViewLink: 'https://drive.google.com/file/d/' + nid });
    }
    if (!id && m === 'post') { var b = JSON.parse(p.payload); var fid = 'folder-' + (Object.keys(driveFolders).length + 1); driveFolders[fid] = b.name; return resp(200, { id: fid }); }
    if (id && driveFolders[id] !== undefined && m === 'get') return resp(200, { id: id, trashed: false });
    var c = id && copies[id]; if (!c) return resp(404, { error: 'notFound' });
    if (m === 'get') return resp(200, { id: id, name: c.name, parents: c.parents, trashed: c.trashed });
    if (m === 'patch') { var pb = JSON.parse(p.payload); if (pb.trashed) c.trashed = true; return resp(200, { id: id }); }
    return resp(400, { error: 'bad' });
  }
  var g = {
    console: console, JSON: JSON, Math: Math, Date: Date, Object: Object, Array: Array, String: String, Number: Number,
    SpreadsheetApp: { getActive: function () { return ss; }, flush: function () {}, newDataValidation: chain, newConditionalFormatRule: chain, getUi: chain },
    PropertiesService: { getScriptProperties: function () { return { getProperty: function (k) { return k in props ? props[k] : null; }, setProperty: function (k, v) { props[k] = String(v); }, deleteProperty: function (k) { delete props[k]; }, setProperties: function (o) { Object.keys(o).forEach(function (k) { if (String(o[k]).length > 9216) throw new Error('Argument too large: value'); props[k] = String(o[k]); }); }, getKeys: function () { return Object.keys(props); } }; } },
    CacheService: { getScriptCache: function () { return { get: function (k) { return cache[k] || null; }, put: function (k, v) { cache[k] = v; }, remove: function (k) { delete cache[k]; } }; } },
    LockService: { getScriptLock: function () { return { tryLock: function () { counters.locks++; return true; }, releaseLock: function () {} }; } },
    Session: { getEffectiveUser: function () { return { getEmail: function () { return opts.ownerEmail || 'owner@example.com'; } }; } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: function (s) { return { content: s, setMimeType: function () { return this; }, getContent: function () { return s; } }; } },
    HtmlService: { createHtmlOutput: function (h) { return { setTitle: function () { return this; }, h: h }; } },
    ScriptApp: { getOAuthToken: function () { return 'fake-token'; }, getService: function () { return { getUrl: function () { return 'https://script.google.com/fake/exec'; } }; }, getProjectTriggers: function () { return triggers.map(function (h) { return { getHandlerFunction: function () { return h; } }; }); },
      newTrigger: function (h) { var c = { timeBased: function () { return c; }, everyWeeks: function () { return c; }, onWeekDay: function () { return c; }, atHour: function () { return c; }, forSpreadsheet: function () { return c; }, onEdit: function () { return c; }, create: function () { triggers.push(h); return {}; } }; return c; },
      WeekDay: { SUNDAY: 'SUNDAY' } },
    DriveApp: {
      getFileById: function (id) { var c = copies[id]; if (!c) throw new Error('No item with the given ID could be found'); return {
        moveTo: function (f) { if (opts.failMove) throw new Error('Access denied: DriveApp (מדומה)'); c.folder = f.getName(); },
        setTrashed: function (t) { c.trashed = t; }, getName: function () { return c.name; },
        getParents: function () { var done = false; return { hasNext: function () { return !done; }, next: function () { done = true; return { getName: function () { return c.folder || 'האחסון שלי'; } }; } }; }
      }; },
      getFolderById: function (id) { if (id !== 'folder-1') throw new Error('not found'); return mkFolder(id, 'מאזן — גיבויים'); },
      createFolder: function (n) { return mkFolder('folder-1', n); }
    },
    Utilities: {
      getUuid: function () { return crypto.randomUUID(); },
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: function (alg, s) { return Array.from(crypto.createHash('sha256').update(Array.isArray(s) ? Buffer.from(s.map(function (b) { return (b + 256) % 256; })) : Buffer.from(String(s), 'utf8')).digest()).map(function (b) { return b > 127 ? b - 256 : b; }); },
      base64DecodeWebSafe: function (s) { return Array.from(Buffer.from(s, 'base64url')).map(function (b) { return b > 127 ? b - 256 : b; }); },
      newBlob: function (bytes) { if (typeof bytes === 'string') { var str = bytes; return { getBytes: function () { return Array.from(Buffer.from(str, 'utf8')).map(function (b) { return b > 127 ? b - 256 : b; }); }, getDataAsString: function () { return str; } }; } return { getDataAsString: function () { return Buffer.from(bytes.map(function (b) { return (b + 256) % 256; })).toString('utf8'); } }; },
      parseDate: function (s, tz, fmt) {
        var p = s.split('-'), guess = Date.UTC(+p[0], +p[1] - 1, +p[2]);
        return new Date(guess - jerusalemOffsetMinutes(guess) * 60000);
      },
      formatDate: function (d, tz, fmt) {
        var o = {}; new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
          .formatToParts(d).forEach(function (x) { o[x.type] = x.value; });
        return fmt.replace('yyyy', o.year).replace('MM', o.month).replace('dd', o.day).replace('HH', o.hour).replace('mm', o.minute).replace('ss', o.second);
      }
    },
    UrlFetchApp: { fetch: function (url) {
      counters.urlFetch++;
      if (/^https:\/\/fcm\.googleapis\.com\//.test(url)) {
        var code = typeof opts.pushCode === 'function' ? opts.pushCode(url) : (opts.pushCode || 201);
        pushSent.push({ url: url, params: arguments[1] });
        return { getResponseCode: function () { return code; }, getContentText: function () { return code >= 300 ? 'error ' + code : ''; } };
      }
      if (/^https:\/\/www\.googleapis\.com\/(upload\/)?drive\/v3\/files/.test(url)) return fakeDrive(url, arguments[1] || {});
      if (opts.jwks && /oauth2\/v3\/certs/.test(url)) return { getResponseCode: function () { return 200; }, getContentText: function () { return JSON.stringify(opts.jwks); } };
      throw new Error('אין רשת בבדיקות');
    } },
    BigInt: BigInt, Buffer: Buffer
  };
  g.globalThis = g;
  var context = vm.createContext(g);
  var dir = path.join(__dirname, '..', 'apps-script');
  if (opts.clientId) props.GOOGLE_CLIENT_ID = opts.clientId;
  ['Config.gs', 'Schema.gs', 'Jwt.gs', 'Vapid.gs', 'PushCore.gs', 'ServerCore.gs', 'Sheets.gs', 'Push.gs'].forEach(function (f) {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), context, { filename: f });
  });
  // אימות בדיקה במקום Google (אלא אם נבדק האימות האמיתי עם מפתחות בדיקה)
  if (!opts.jwks) vm.runInContext('verifyIdToken_ = function (t) { var m = /^test:(.+)$/.exec(t || ""); if (!m) throw new Error("אסימון לא תקף"); return { email: m[1].toLowerCase(), name: m[1].split("@")[0] }; };', context);
  if (!opts.noSetup) vm.runInContext('ensureSchema_(true)', context);
  return {
    post: function (payload) {
      // בבדיקות Node: בקשה בלי גרסת פרוטוקול מקבלת את הנוכחית. שרת הפיתוח (e2e) לא מוסיף — הדפדפן שולח בעצמו.
      if (opts.defaultApi !== false && payload && payload.api === undefined) { payload = Object.assign({}, payload); payload.api = context.SCHEMA.API_VERSION; }
      var out = context.doPost({ postData: { contents: JSON.stringify(payload) } });
      return JSON.parse(out.getContent());
    },
    sheet: function (n) { return sheets[n]; },
    stats: STATS, counters: counters, copies: copies,
    resetStats: function () { STATS.cellsRead = STATS.readCalls = STATS.cellsWritten = STATS.writeCalls = STATS.writes = 0; STATS.failWriteAt = 0; counters.locks = counters.sheetOpens = counters.urlFetch = 0; },
    sheets: sheets, props: props, backups: backups, context: context, triggers: triggers, cache: cache, pushSent: pushSent,
    setSsId: function (id) { ssId = id; },
    run: function (code) { return vm.runInContext(code, context); },
    clearCache: function () { for (var k in cache) delete cache[k]; }
  };
}

module.exports = { createGasServer: createGasServer };
