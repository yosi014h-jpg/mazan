/*
 * sync.js — מנוע הנתונים המקומי והסנכרון.
 * - כל שינוי נשמר מיד במכשיר ונכנס לתור שליחה (עובד גם בלי אינטרנט).
 * - לכל שינוי מזהה פעולה ייחודי (opId). שליחה חוזרת של אותה פעולה לא יוצרת כפילות בשרת.
 * - כל רשומה נושאת את גרסת השרת שעליה נערכה. אם בשרת יש גרסה אחרת — קונפליקט שמוצג לבחירה, בלי דריסה.
 * - משיכה מהשרת לפי מונה רצף (seq) — לא לפי שעון המכשיר.
 * המנוע לא מכיר את הדפדפן: אחסון (persist/load), תעבורה (transport) וזהות (getToken) מוזרקים מבחוץ.
 */
var SyncEngine = (function () {
  'use strict';
  var S = (typeof SCHEMA !== 'undefined') ? SCHEMA : require('./schema.js');
  var U = (typeof module !== 'undefined' && module.exports) ? require('./util.js') : globalThis.U;

  var BATCH = 100;

  function AuthError(msg) { this.message = msg || 'נדרשת התחברות'; this.auth = true; }

  /**
   * opts: {
   *   load(): Promise<state|null>, persist(state): Promise,
   *   transport(payload): Promise<json>  — null כשאין שרת מחובר,
   *   getToken(interactive?): Promise<string>  — זורק AuthError כשצריך להתחבר,
   *   deviceId, userLabel, householdId, isOnline(): bool, now(): Date
   * }
   */
  function create(opts) {
    var state = null, listeners = [], syncing = null;
    var status = { state: 'idle', error: null, lastSync: null };
    var now = opts.now || function () { return new Date(); };

    function emptyState() {
      var r = {};
      S.ENTITY_NAMES.forEach(function (e) { r[e] = {}; });
      return { records: r, queue: [], conflicts: [], rejected: [], cursor: 0, lastSync: null, people: [], info: null };
    }

    function emit(what) { listeners.forEach(function (fn) { try { fn(what, status); } catch (e) { if (typeof console !== 'undefined') console.error(e); } }); }
    // שמירה מקומית: רק הרשומות שהשתנו (ולא כל הנתונים בכל שינוי) — חשוב כשיש עשרות אלפי תנועות
    var dirty = {}, fullSave = false;
    function setRec(e, id, r) { state.records[e][id] = r; dirty[e + '|' + id] = [e, id]; }
    function delRec(e, id) { delete state.records[e][id]; dirty[e + '|' + id] = [e, id]; }
    function save() {
      var ch = { full: fullSave, records: Object.keys(dirty).map(function (k) { return dirty[k]; }) };
      dirty = {}; fullSave = false;
      return opts.persist(state, ch);
    }

    function computeState() {
      if (!opts.transport) return 'local';
      if (status.state === 'syncing') return 'syncing';
      if (status.error && status.error.auth) return 'auth';
      if (status.error && status.error.notMember) return 'removed';
      if (status.error && status.error.version) return 'version';
      if (opts.isOnline && !opts.isOnline()) return 'offline';
      if (status.error) return 'error';
      if (state.conflicts.length) return 'conflict';
      return state.queue.length ? 'pending' : 'synced';
    }
    function setStatus(patch) {
      for (var k in patch) status[k] = patch[k];
      if (!patch.state) status.state = null;
      status.state = patch.state || computeState();
      status.pending = state ? state.queue.length : 0;
      status.conflicts = state ? state.conflicts.length : 0;
      emit('status');
    }

    // ---------------- קריאה ----------------
    function list(entity, includeDeleted) {
      var m = state.records[entity] || {}, out = [];
      for (var id in m) if (includeDeleted || !m[id].deleted) out.push(m[id]);
      return out;
    }
    function get(entity, id) { return (state.records[entity] || {})[id] || null; }
    function data() {
      var d = {};
      S.ENTITY_NAMES.forEach(function (e) { d[e] = list(e); });
      return d;
    }

    // ---------------- כתיבה מקומית ----------------
    function pendingFor(entity, id) {
      return state.queue.filter(function (q) { return q.entity === entity && q.id === id; });
    }

    /** שמירת רשומה (חדשה או עריכה). מחזיר את הרשומה המקומית */
    function upsert(entity, rec) {
      if (!S.ENTITIES[entity]) throw new Error('ישות לא מוכרת: ' + entity);
      var t = now().toISOString();
      var cur = rec.id ? get(entity, rec.id) : null;
      var r = {};
      if (cur) for (var k in cur) r[k] = cur[k];
      for (var k2 in rec) r[k2] = rec[k2];
      r.id = r.id || U.uuid();
      if (!cur) { r.createdAt = r.createdAt || t; r.createdBy = r.createdBy || opts.userLabel || ''; r.version = 0; r.seq = 0; r.deleted = !!r.deleted; }
      r.updatedAt = t; r.updatedBy = opts.userLabel || ''; r.deviceId = opts.deviceId;
      setRec(entity, r.id, r);
      enqueue(entity, r);
      return save().then(function () { setStatus({}); emit('data'); return r; });
    }

    function enqueue(entity, r) {
      var q = pendingFor(entity, r.id), last = q[q.length - 1];
      var payload = strip(entity, r);
      if (last && !last.sent) {
        // עדיין לא נשלח — מעדכנים את אותה פעולה (אותו opId)
        last.record = payload; last.ts = now().toISOString();
        return;
      }
      state.queue.push({
        opId: U.uuid(), entity: entity, id: r.id,
        // אם יש פעולה קודמת שנשלחה ואולי בוצעה — הפעולה הבאה נבנית על הגרסה שתיווצר ממנה
        baseVersion: last ? last.baseVersion + 1 : (+r.version || 0),
        record: payload, ts: now().toISOString(), sent: false
      });
    }
    function strip(entity, r) {
      var o = {};
      S.dataKeys(entity).forEach(function (k) { if (r[k] !== undefined) o[k] = r[k]; });
      o.id = r.id; o.deleted = !!r.deleted; o.createdAt = r.createdAt;
      return o;
    }

    function remove(entity, id) {
      var cur = get(entity, id);
      if (!cur) return Promise.resolve(null);
      return upsert(entity, { id: id, deleted: true });
    }

    // ---------------- סנכרון ----------------
    function request(payload, interactive) {
      return Promise.resolve(opts.getToken(interactive)).then(function (tok) {
        payload.idToken = tok;
        payload.deviceId = opts.deviceId;
        payload.householdId = opts.householdId;
        payload.api = S.API_VERSION; payload.appVersion = S.APP_VERSION;
        return opts.transport(payload);
      }).then(function (res) {
        if (!res || typeof res !== 'object') throw new Error('תשובה לא תקינה מהשרת');
        if (res.server) state.server = res.server;
        var vp = S.serverVersionProblem(res);
        if (vp) { var ve = new Error(vp.error); ve.version = vp.errorCode; ve.errorCode = vp.errorCode; throw ve; }
        if (!res.ok) {
          if (res.code === 401) throw new AuthError(res.error);
          var e = new Error(res.error || 'שגיאת שרת'); e.code = res.code; e.errorCode = res.errorCode;
          if (res.errorCode === 'not_member') e.notMember = true;
          throw e;
        }
        if (res.info) { state.info = res.info; }
        return res;
      });
    }

    function handleResult(res) {
      var op = null, idx = -1;
      for (var i = 0; i < state.queue.length; i++) if (state.queue[i].opId === res.opId) { op = state.queue[i]; idx = i; break; }
      if (!op) return;
      state.queue.splice(idx, 1);
      var later = pendingFor(op.entity, op.id);
      if (res.status === 'applied' || res.status === 'duplicate') {
        if (res.record) {
          if (!later.length) setRec(op.entity, op.id, res.record);
          else {
            // יש עריכות נוספות בתור — שומרים את התוכן המקומי, מעדכנים רק את הגרסה הידועה
            var loc = state.records[op.entity][op.id];
            if (loc) { loc.version = res.record.version; loc.seq = res.record.seq; loc.createdAt = res.record.createdAt; loc.createdBy = res.record.createdBy; setRec(op.entity, op.id, loc); }
            later.forEach(function (l) { if (!l.sent) l.baseVersion = res.record.version; });
          }
        }
      } else if (res.status === 'conflict') {
        // הפעולות הבאות על אותה רשומה תלויות בזו — נכנסות לאותו קונפליקט
        state.queue = state.queue.filter(function (q) { return !(q.entity === op.entity && q.id === op.id); });
        var mine = state.records[op.entity][op.id];
        state.conflicts = state.conflicts.filter(function (c) { return !(c.entity === op.entity && c.id === op.id); });
        state.conflicts.push({ entity: op.entity, id: op.id, mine: mine, server: res.record, at: now().toISOString() });
      } else {
        // נדחה בשרת (תקינות/הרשאה) — מחזירים את גרסת השרת ומודיעים
        state.queue = state.queue.filter(function (q) { return !(q.entity === op.entity && q.id === op.id); });
        state.rejected.push({ entity: op.entity, id: op.id, record: op.record, error: res.error, at: now().toISOString() });
        if (state.rejected.length > 50) state.rejected.shift();
        var srv = res.record;
        if (srv) setRec(op.entity, op.id, srv);
        else if (!(state.records[op.entity][op.id] || {}).seq) delRec(op.entity, op.id);
      }
    }

    function push() {
      if (!state.queue.length) return Promise.resolve();
      var batch = state.queue.slice(0, BATCH);
      batch.forEach(function (q) { q.sent = true; });
      return save().then(function () {
        return request({ action: 'push', ops: batch.map(function (q) { return { opId: q.opId, entity: q.entity, baseVersion: q.baseVersion, record: q.record, force: !!q.force }; }) });
      }).then(function (res) {
        (res.results || []).forEach(handleResult);
        return save();
      }).then(function () {
        var stillSent = state.queue.filter(function (q) { return q.sent && batch.indexOf(q) >= 0; });
        if (stillSent.length) throw new Error('השרת לא החזיר תשובה לחלק מהפעולות');
        if (state.queue.length && state.queue[0].sent === false) return push();
      });
    }

    var pages = 0;
    function pull() { pages = 0; return pullPage(); }
    function pullPage() {
      return request({ action: 'pull', since: state.cursor }).then(function (res) {
        var recs = res.records || {}, changed = false;
        Object.keys(recs).forEach(function (e) {
          if (!state.records[e]) return;
          recs[e].forEach(function (r) {
            // הגנה נוספת: רשומה עם מזהה לא בטוח (למשל שהוקלדה ידנית בגיליון) לא נכנסת למכשיר
            if (!r || !(e === 'settings' ? S.SETTING_KEY_RX.test(r.id || '') : S.isId(r.id))) return;
            var hasPending = pendingFor(e, r.id).length || state.conflicts.some(function (c) { return c.entity === e && c.id === r.id; });
            if (hasPending) return; // השינוי המקומי יישלח; אם השרת השתנה בינתיים — יתגלה כקונפליקט
            setRec(e, r.id, r); changed = true;
          });
        });
        state.cursor = Math.max(state.cursor, +res.cursor || 0);
        if (res.people) state.people = res.people;
        state.lastSync = now().toISOString();
        // עמוד אחר עמוד: הסמן נשמר אחרי כל עמוד, כך שהתקדמות לא הולכת לאיבוד אם החיבור נופל באמצע
        return save().then(function () { if (changed) emit('data'); if (res.more && ++pages < 500) return pullPage(); });
      });
    }

    /** סנכרון מלא: שליחה ואז משיכה. בטוח לקרוא כמה פעמים — ריצה אחת בכל רגע */
    function sync(o) {
      o = o || {};
      if (!opts.transport) { setStatus({ state: 'local' }); return Promise.resolve(status); }
      if (opts.isOnline && !opts.isOnline()) { setStatus({ error: null }); return Promise.resolve(status); }
      if (syncing) return syncing;
      if (o.full) state.cursor = 0;
      setStatus({ state: 'syncing', error: null });
      syncing = push().then(pull).then(function () {
        syncing = null;
        setStatus({ error: null, lastSync: state.lastSync });
        return status;
      }, function (err) {
        syncing = null;
        // פעולות שסומנו כנשלחו נשארות בתור עם אותו opId — בשליחה הבאה השרת יזהה כפילות
        if (err && err.notMember) return purge().then(function () { setStatus({ error: err }); return status; });
        setStatus({ error: err && (err.auth || err.version) ? err : { message: (err && err.message) || String(err) } });
        return status;
      });
      return syncing;
    }

    /** הוסרתי ממשק הבית: מוחקים את הנתונים מהמכשיר */
    function purge() {
      state = emptyState(); fullSave = true;
      return save().then(function () { emit('data'); emit('purged'); });
    }

    // ---------------- קונפליקטים ----------------
    function resolveConflict(entity, id, choice) {
      var c = state.conflicts.filter(function (x) { return x.entity === entity && x.id === id; })[0];
      if (!c) return Promise.resolve();
      state.conflicts = state.conflicts.filter(function (x) { return x !== c; });
      if (choice === 'server') {
        if (c.server) setRec(entity, id, c.server); else delRec(entity, id);
        return save().then(function () { setStatus({}); emit('data'); });
      }
      // 'mine' — שולחים את הגרסה שלי מחדש, על בסיס הגרסה שבשרת (החלטה מפורשת של המשתמש)
      var mine = choice && typeof choice === 'object' ? choice : c.mine;
      var r = {}; for (var k in mine) r[k] = mine[k];
      r.version = c.server ? c.server.version : 0;
      setRec(entity, id, r);
      state.queue.push({ opId: U.uuid(), entity: entity, id: id, baseVersion: r.version, record: strip(entity, r), ts: now().toISOString(), sent: false, force: !c.server });
      return save().then(function () { setStatus({}); emit('data'); return sync(); });
    }

    /**
     * שחזור מבוקר מגיבוי. plan = {add:[{entity, rec}], overwrite:[{entity, rec}]}
     * add — רשומות שאינן קיימות: נשלחות כיצירה רגילה (אם בינתיים נוצרו בשרת — יתגלה קונפליקט, לא דריסה).
     * overwrite — רק מה שהמשתמש בחר במפורש לדרוס: נשלח כשחזור מכוון (force), והשרת דורש גיבוי טרי לפני כן.
     */
    function restore(plan) {
      (plan.add || []).forEach(function (x) {
        var r = JSON.parse(JSON.stringify(x.rec)); r.version = 0; r.seq = 0;
        setRec(x.entity, r.id, r);
        state.queue = state.queue.filter(function (q) { return !(q.entity === x.entity && q.id === r.id); });
        state.queue.push({ opId: U.uuid(), entity: x.entity, id: r.id, baseVersion: 0, record: strip(x.entity, r), ts: now().toISOString(), sent: false });
      });
      (plan.overwrite || []).forEach(function (x) {
        var cur = get(x.entity, x.rec.id), r = JSON.parse(JSON.stringify(x.rec));
        r.version = cur ? cur.version : 0; r.seq = cur ? cur.seq : 0;
        setRec(x.entity, r.id, r);
        state.queue = state.queue.filter(function (q) { return !(q.entity === x.entity && q.id === r.id); });
        state.queue.push({ opId: U.uuid(), entity: x.entity, id: r.id, baseVersion: r.version, record: strip(x.entity, r), ts: now().toISOString(), sent: false, force: true });
      });
      return save().then(function () { setStatus({}); emit('data'); });
    }

    function dismissRejected() { state.rejected = []; return save().then(function () { emit('status'); }); }

    function init() {
      return Promise.resolve(opts.load()).then(function (s) {
        state = s || emptyState();
        S.ENTITY_NAMES.forEach(function (e) { state.records[e] = state.records[e] || {}; });
        state.rejected = state.rejected || [];
        setStatus({});
        return api;
      });
    }

    var api = {
      init: init, list: list, get: get, data: data, upsert: upsert, remove: remove, sync: sync, request: request,
      resolveConflict: resolveConflict, restore: restore, purge: purge, dismissRejected: dismissRejected,
      on: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (x) { return x !== fn; }); }; },
      status: function () { if (syncing) status.state = 'syncing'; else { status.state = null; status.state = computeState(); } return status; },
      conflicts: function () { return state.conflicts; },
      rejected: function () { return state.rejected; },
      queue: function () { return state.queue; },
      people: function () { return state.people; },
      info: function () { return state.info; },
      server: function () { return state.server || null; },
      cursor: function () { return state.cursor; },
      setUserLabel: function (l) { opts.userLabel = l; }
    };
    return api;
  }

  return { create: create, AuthError: AuthError };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SyncEngine;
