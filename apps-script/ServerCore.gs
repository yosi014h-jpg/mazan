// נוצר אוטומטית מ-shared/server-core.js — לא לערוך כאן
/*
 * server-core.js — לוגיקת השרת: אימות, בדיקת תקינות, מניעת כפילויות, זיהוי קונפליקטים, סנכרון.
 * בלי תלות ב-Google: מקבל "store" (גישה לנתונים) ו-"verify" (אימות זהות) מבחוץ.
 * ב-Apps Script הקובץ מועתק כ-ServerCore.gs; בבדיקות הוא רץ ב-Node מול MemoryStore.
 */
var ServerCore = (function () {
  'use strict';
  // ב-Apps Script סדר טעינת הקבצים לא מובטח — SCHEMA נטען בפעם הראשונה שצריך
  var S = (typeof SCHEMA !== 'undefined') ? SCHEMA : (typeof require !== 'undefined' ? require('../app/js/schema.js') : null);
  function ensureS() { if (!S) S = SCHEMA; return S; }
  var PC = (typeof PushCore !== 'undefined') ? PushCore : (typeof require !== 'undefined' ? require('./push-core.js') : null);
  function pc(ctx) {
    if (!PC) PC = PushCore;
    if (!ctx.push) throw new HttpError(501, 'התראות לא זמינות בשרת הזה', 'push_unavailable');
    return PC;
  }
  /** מריץ פעולת Push וממיר שגיאות שלה לשגיאת HTTP */
  function viaPush(ctx, fn) {
    var P = pc(ctx);
    try { return fn(P); } catch (e) { if (e instanceof P.Err) throw new HttpError(e.code, e.message, e.errorCode); throw e; }
  }

  var MAX_OPS = 200;

  function HttpError(code, msg, errorCode) { this.code = code; this.message = msg; this.errorCode = errorCode; }

  function isDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return d.getUTCFullYear() === +p[0] && d.getUTCMonth() === +p[1] - 1 && d.getUTCDate() === +p[2] && +p[0] >= 1990 && +p[0] <= 2100;
  }
  function isAmount(v, allowNeg) {
    if (typeof v !== 'number' || !isFinite(v)) return false;
    if (!allowNeg && v < 0) return false;
    if (Math.abs(v) > 100000000) return false;
    return Math.abs(Math.round(v * 100) - v * 100) < 1e-6; // עד שתי ספרות אחרי הנקודה
  }
  function optAmount(v, allowNeg) { return v === undefined || v === null || v === '' || isAmount(v, allowNeg); }
  function inEnum(v, name) { return Object.prototype.hasOwnProperty.call(S.ENUMS[name], v); }

  function isInt(v, lo, hi) { return typeof v === 'number' && v % 1 === 0 && v >= lo && v <= hi; }
  function optInt(v, lo, hi) { return v === undefined || v === null || v === '' || isInt(v, lo, hi); }
  function len(v, max) { return v == null || String(v).length <= max; }
  var TIME_RX = /^([01]\d|2[0-3]):[0-5]\d$/;
  var RECEIPT_RX = /^https:\/\/(drive|docs)\.google\.com\/[^\s"'<>\\]{1,400}$/;
  var COLOR_RX = /^#[0-9a-fA-F]{6}$/;

  /** בדיקת תקינות לפני כתיבה. מחזיר מחרוזת שגיאה או null */
  function validate(entity, r, store) {
    ensureS();
    if (!r) return 'רשומה חסרה';
    if (entity === 'settings') {
      if (typeof r.id !== 'string' || !S.SETTING_KEY_RX.test(r.id) || r.id !== r.key) return 'מפתח הגדרה לא תקין';
      if (r.key === 'schemaVersion') return 'גרסת סכימה מנוהלת בשרת בלבד';
      if (S.SETTINGS_KEYS.indexOf(r.key) < 0) return 'הגדרה לא מוכרת';
    } else if (!S.isId(r.id)) return 'מזהה רשומה לא תקין (מותרים רק אותיות לטיניות, ספרות, מקף וקו תחתון)';
    if (r.deleted) return null; // מחיקה רכה — מספיק מזהה תקין
    for (var i = 0; i < S.REF_FIELDS.length; i++) {
      var rf = r[S.REF_FIELDS[i]];
      if (rf != null && rf !== '' && !S.isId(rf)) return 'מזהה מקושר לא תקין';
    }
    function get(ent, id) { var x = id ? store.get(ent, id) : null; return x && !x.deleted ? x : null; }
    function exists(ent, id) { return !!get(ent, id); }
    switch (entity) {
      case 'transactions':
        if (!inEnum(r.type, 'txType')) return 'סוג תנועה לא תקין';
        if (!isAmount(r.amount) || r.amount === 0) return 'סכום חייב להיות חיובי, עד שתי ספרות אחרי הנקודה';
        if (!isDate(r.date)) return 'תאריך לא תקין';
        if (r.time && !TIME_RX.test(r.time)) return 'שעה לא תקינה';
        if (r.status && !inEnum(r.status, 'status')) return 'סטטוס לא תקין';
        if (!exists('accounts', r.accountId)) return 'חשבון לא קיים';
        if (r.type === 'transfer') {
          if (!exists('accounts', r.toAccountId)) return 'חשבון יעד לא קיים';
          if (r.toAccountId === r.accountId) return 'העברה חייבת להיות בין שני חשבונות שונים';
          if (r.categoryId) return 'להעברה אין קטגוריה';
        } else {
          if (r.toAccountId) return 'חשבון יעד מותר רק בהעברה';
          var needKind = r.type === 'income' ? 'income' : 'expense';
          if (r.type === 'refund' && r.linkedId) {
            var orig = get('transactions', r.linkedId);
            if (!orig || orig.type !== 'expense') return 'ההחזר חייב להיות מקושר להוצאה קיימת';
          } else if (!r.categoryId) return 'חסרה קטגוריה';
          if (r.categoryId) {
            var cat = get('categories', r.categoryId);
            if (!cat) return 'קטגוריה לא קיימת';
            if (cat.kind !== needKind) return 'הקטגוריה "' + cat.name + '" היא קטגוריית ' + S.ENUMS.catKind[cat.kind] + ' ולא מתאימה לתנועת ' + S.ENUMS.txType[r.type];
          }
        }
        if (r.linkedId && r.type !== 'refund') return 'קישור לתנועה מותר רק בהחזר';
        if (r.recurringId && !store.get('recurring', r.recurringId)) return 'תבנית קבועה לא קיימת';
        if (r.occurrenceDate && !isDate(r.occurrenceDate)) return 'תאריך מופע לא תקין';
        if (r.occurrenceDate && !r.recurringId) return 'תאריך מופע בלי תבנית';
        if (!optInt(r.installments, 1, 60)) return 'מספר תשלומים לא תקין';
        if (r.splitPercent != null && r.splitPercent !== '' && !(r.splitPercent >= 0 && r.splitPercent <= 100)) return 'אחוז חלוקה לא תקין';
        if (r.receiptUrl && !RECEIPT_RX.test(r.receiptUrl)) return 'קישור קבלה חייב להיות קישור https ל-Google Drive';
        if (!len(r.description, 120) || !len(r.notes, 500) || !len(r.subcategory, 40) || !len(r.paidBy, 30)) return 'טקסט ארוך מדי';
        return null;
      case 'accounts':
        if (!r.name || !len(r.name, 60)) return 'שם חשבון חסר או ארוך מדי';
        if (!inEnum(r.type, 'accountType')) return 'סוג חשבון לא תקין';
        if (!optAmount(r.openingBalance, true) || !optAmount(r.creditLimit) || !optAmount(r.safetyBalance, true)) return 'סכום לא תקין בחשבון';
        if (r.openingDate && !isDate(r.openingDate)) return 'תאריך פתיחה לא תקין';
        if (!optInt(r.billingDay, 1, 31)) return 'יום חיוב לא תקין';
        if (r.color && !COLOR_RX.test(r.color)) return 'צבע לא תקין';
        if (!len(r.icon, 8)) return 'אייקון ארוך מדי';
        return null;
      case 'categories':
        if (!r.name || !len(r.name, 40)) return 'שם קטגוריה חסר או ארוך מדי';
        if (!inEnum(r.kind, 'catKind')) return 'סוג קטגוריה לא תקין';
        if (!len(r.icon, 8)) return 'אייקון ארוך מדי';
        if (r.installmentPolicy && !inEnum(r.installmentPolicy, 'installmentPolicy')) return 'מדיניות תשלומים לא תקינה';
        if (!optInt(r.usefulLifeMonths, 1, 600)) return 'אורך חיים לא תקין';
        return null;
      case 'recurring':
        if (!r.name || !len(r.name, 60)) return 'שם תבנית חסר או ארוך מדי';
        if (!inEnum(r.type, 'recType')) return 'סוג תבנית לא תקין';
        if (!isAmount(r.amount) || r.amount === 0) return 'סכום תבנית לא תקין';
        if (!inEnum(r.frequency, 'frequency')) return 'תדירות לא תקינה';
        if (!optInt(r.interval, 1, 366) || !optInt(r.dayOfMonth, 1, 31)) return 'תדירות או יום לא תקינים';
        if (!isDate(r.startDate)) return 'תאריך התחלה לא תקין';
        if (r.endDate && (!isDate(r.endDate) || r.endDate < r.startDate)) return 'תאריך סיום לא תקין';
        if (!exists('accounts', r.accountId)) return 'חשבון לא קיים';
        if (r.type === 'transfer') {
          if (!exists('accounts', r.toAccountId) || r.toAccountId === r.accountId) return 'חשבון יעד לא תקין';
        } else {
          var rc = get('categories', r.categoryId);
          if (!rc) return 'קטגוריה לא קיימת';
          if (rc.kind !== r.type) return 'סוג הקטגוריה לא מתאים לסוג התבנית';
        }
        return null;
      case 'budgets':
        var bc = get('categories', r.categoryId);
        if (!bc || bc.kind !== 'expense') return 'תקציב רק לקטגוריית הוצאה קיימת';
        if (!isAmount(r.monthlyAmount)) return 'סכום תקציב לא תקין';
        return null;
      case 'funds':
        if (!r.name || !len(r.name, 60)) return 'שם קופה חסר';
        if (!optAmount(r.targetAmount) || !optAmount(r.saved) || !optAmount(r.monthlyOverride)) return 'סכום לא תקין בקופה';
        if (r.dueDate && !isDate(r.dueDate)) return 'תאריך יעד לא תקין';
        return null;
      case 'reconciliations':
        if (!exists('accounts', r.accountId)) return 'חשבון לא קיים';
        if (!isDate(r.date) || !optAmount(r.actual, true) || !optAmount(r.computed, true) || !optAmount(r.gap, true)) return 'נתוני התאמה לא תקינים';
        if (r.resolution && !inEnum(r.resolution, 'resolution')) return 'טיפול לא תקין';
        return null;
      case 'settings':
        var js;
        try { js = JSON.stringify(r.value === undefined ? null : r.value); } catch (e) { return 'ערך הגדרה לא תקין'; }
        if (js.length > S.SETTING_MAX_JSON) return 'ערך הגדרה גדול מדי';
        if (!len(r.label, 120)) return 'תיאור ארוך מדי';
        return null;
      case 'rules':
        if (!r.pattern || String(r.pattern).trim().length < 2 || !len(r.pattern, 60)) return 'כלל חסר טקסט לזיהוי';
        if (!exists('categories', r.categoryId)) return 'קטגוריה לא קיימת';
        if (r.source && !inEnum(r.source, 'ruleSource')) return 'מקור לא תקין';
        return null;
    }
    return 'ישות לא מוכרת';
  }

  /** משאיר רק שדות מוכרים, עם טיפוס נכון */
  function sanitize(entity, rec) {
    ensureS();
    var out = {};
    S.ENTITIES[entity].fields.forEach(function (f) {
      if (f.type === 'display') return;
      var v = rec[f.key];
      if (v === undefined || v === null || v === '') { out[f.key] = f.type === 'bool' ? false : f.type === 'list' ? [] : null; return; }
      if (f.type === 'number') out[f.key] = typeof v === 'number' ? v : (isFinite(+v) ? +v : null);
      else if (f.type === 'bool') out[f.key] = v === true || v === 'true';
      else if (f.type === 'list') out[f.key] = (Array.isArray(v) ? v : String(v).split(',')).map(function (x) { return String(x).trim().slice(0, 40); }).filter(Boolean).slice(0, 20);
      else if (f.type === 'json') out[f.key] = v;
      else out[f.key] = String(v).slice(0, 500);
    });
    return out;
  }

  // ==================================================================
  // זהות, משקי בית ותפקידים
  // ==================================================================
  var ROLES = { viewer: 1, member: 2, manager: 3, owner: 4 };
  var ROLE_HE = { viewer: 'צופה', member: 'חבר', manager: 'מנהל', owner: 'בעלים' };
  var INVITE_DAYS = 7;
  var LIMITS = { householdsPerUser: 3, pendingRequestsPerUser: 5, activeInvitesPerHousehold: 20 };
  /** מה כל תפקיד רשאי לכתוב */
  function canWrite(role, entity) {
    if (ROLES[role] >= ROLES.manager) return true;
    if (role === 'member') return entity === 'transactions' || entity === 'rules';
    return false;
  }

  function identify(req, ctx) {
    if (!req.idToken) throw new HttpError(401, 'נדרשת התחברות', 'auth');
    var ident;
    try { ident = ctx.verify(req.idToken); } catch (e) { throw new HttpError(401, 'האימות מול Google נכשל: ' + (e.message || e), 'auth'); }
    if (!ident || !ident.email) throw new HttpError(401, 'האימות נכשל', 'auth');
    return { email: String(ident.email).toLowerCase().trim(), name: ident.name || String(ident.email).split('@')[0] };
  }

  function reg(ctx) { return ctx.registry; }
  /** כל שרת = משק בית אחד, בגיליון של הבעלים. הרשומה שלו נשמרת בטבלה households עם המזהה הקבוע 'main' */
  function theHousehold(ctx) { var h = reg(ctx).get('households', 'main'); return h && !h.deleted ? h : null; }

  /**
   * בודק שהמשתמש המאומת חבר פעיל במשק הבית של השרת הזה.
   * מזהה משק הבית מהלקוח לא קובע הרשאה — רק משמש לוודא שהבקשה הגיעה לשרת הנכון.
   */
  function membership(me, householdId, ctx) {
    var hh = theHousehold(ctx);
    var m = hh && reg(ctx).all('members').filter(function (x) { return x.email === me.email && x.status === 'active'; })[0];
    // אותה תשובה כשהמשק לא קיים, כשהמזהה לא תואם וכשאין חברות — לא חושפים מידע
    if (!hh || !m || householdId !== hh.householdId) throw new HttpError(403, 'אין לך גישה למשק הבית הזה', 'not_member');
    return { household: hh, member: m, role: effectiveRole(m, ctx) };
  }
  /**
   * "בעלים" = בעל ה-Drive שפרס את השרת, ורק הוא. הוא שולט בפועל בגיליון, בסקריפט ובגיבויים,
   * ולכן אי אפשר להעביר את התפקיד באפליקציה. כל מי שסומן "בעלים" בעבר (העברה בגרסה קודמת) נחשב מנהל.
   */
  function effectiveRole(m, ctx) {
    if (ctx.ownerEmail && m.email === ctx.ownerEmail) return 'owner';
    return m.role === 'owner' ? 'manager' : m.role;
  }

  function need(acc, minRole) {
    if (ROLES[acc.role] < ROLES[minRole]) throw new HttpError(403, 'הפעולה דורשת הרשאת ' + ROLE_HE[minRole], 'forbidden');
  }

  /** אירועי חברות נרשמים ביומן הביקורת של משק הבית (Audit_Log) */
  function regAudit(ctx, householdId, actor, action, target, details) {
    ctx.store.audit({ time: ctx.now(), user: actor, deviceId: '', action: 'חברות: ' + action, entity: 'members', recordId: target || '', opId: '', version: null, details: details || '' });
  }

  function activeMembers(ctx) {
    return reg(ctx).all('members').filter(function (m) { return m.status === 'active'; });
  }
  function mirrorUsers() { /* החברים נשמרים ישירות בגיליון Users */ }
  function publicMember(m, full, ctx) {
    var role = effectiveRole(m, ctx);
    var o = { id: m.id, name: m.name, role: role, roleHe: ROLE_HE[role], status: m.status, joinedAt: m.joinedAt, isDriveOwner: m.email === ctx.ownerEmail };
    if (full) { o.email = m.email; o.invitedBy = m.invitedBy; o.approvedBy = m.approvedBy; o.removedBy = m.removedBy; o.removedAt = m.removedAt; }
    return o;
  }
  function joinCode(ctx) {
    var abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', t = ctx.randomToken(), s = '';
    for (var i = 0; i < 10; i++) s += abc[parseInt(t.substr(i * 2, 2), 16) % abc.length];
    return s.slice(0, 5) + '-' + s.slice(5);
  }
  function cleanName(s, max) { return String(s || '').replace(/[<>]/g, '').trim().slice(0, max || 40); }
  function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || ''); }

  // ------------------------------------------------------------------
  // פעולות ללא משק בית
  // ------------------------------------------------------------------
  function actMe(me, ctx) {
    var R = reg(ctx), now = ctx.now(), hh = theHousehold(ctx);
    var res = { ok: true, me: me, claimed: !!hh, canClaim: !hh && me.email === ctx.ownerEmail, membership: null, invites: [], requests: [] };
    if (!hh) return res;
    res.householdId = hh.householdId;
    var m = R.all('members').filter(function (x) { return x.email === me.email && x.status === 'active'; })[0];
    if (m) res.membership = { householdId: hh.householdId, name: hh.name, role: m.role, roleHe: ROLE_HE[m.role] };
    // הזמנות שמיועדות למייל שלי בלבד — בלי שום פרט על נתוני המשק
    res.invites = R.all('invites').filter(function (i) { return i.email === me.email && !i.usedAt && !i.revoked && i.expiresAt > now; })
      .map(function (i) { return { inviteId: i.id, householdName: hh.name, role: i.role, roleHe: ROLE_HE[i.role], invitedBy: i.createdByName, expiresAt: i.expiresAt }; });
    res.requests = R.all('requests').filter(function (q) { return q.email === me.email && q.status === 'pending'; })
      .map(function (q) { return { requestId: q.id, createdAt: q.createdAt }; });
    return res;
  }

  /** פתיחת משק הבית בשרת חדש — מותר רק לבעל ה-Drive שפרס את השרת */
  function actCreateHousehold(me, req, ctx) {
    var R = reg(ctx);
    if (theHousehold(ctx)) throw new HttpError(400, 'משק הבית בשרת הזה כבר נפתח', 'claimed');
    if (!ctx.ownerEmail || me.email !== ctx.ownerEmail) throw new HttpError(403, 'רק בעל ה־Drive שפרס את השרת יכול לפתוח בו משק בית', 'not_owner');
    var name = cleanName(req.name, 40);
    if (!name) throw new HttpError(400, 'חסר שם למשק הבית');
    var now = ctx.now();
    var old = R.get('households', 'main');
    var hh = { id: 'main', householdId: ctx.newId(), name: name, joinCode: joinCode(ctx), createdAt: now, createdBy: me.email, deleted: false };
    R.put('households', hh);
    var displayName = cleanName(req.displayName, 30) || me.name;
    var m = R.all('members').filter(function (x) { return x.email === me.email; })[0];
    if (m) { m.role = 'owner'; m.status = 'active'; m.name = displayName; m.joinedAt = now; m.updatedAt = now; m.removedAt = null; }
    else m = { id: ctx.newId(), email: me.email, name: displayName, role: 'owner', status: 'active', invitedBy: '', approvedBy: me.email, joinedAt: now, updatedAt: now };
    R.put('members', m);
    regAudit(ctx, hh.householdId, me.email, old ? 'פתיחה מחדש של משק בית' : 'יצירת משק בית', me.email, name);
    return { ok: true, household: { householdId: hh.householdId, name: name, role: 'owner', roleHe: ROLE_HE.owner } };
  }

  function actRequestJoin(me, req, ctx) {
    var R = reg(ctx), now = ctx.now(), hh = theHousehold(ctx);
    var code = String(req.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    var generic = { ok: true, message: 'הבקשה נשלחה. אם הקוד נכון, מנהל משק הבית יראה אותה ויוכל לאשר.' };
    var pending = R.all('requests').filter(function (q) { return q.email === me.email && q.status === 'pending'; });
    if (pending.length >= LIMITS.pendingRequestsPerUser) throw new HttpError(400, 'יש לך כבר בקשה ממתינה');
    if (!hh || hh.joinCode.replace(/-/g, '') !== code) return generic; // לא חושפים אם הקוד נכון
    if (R.all('members').some(function (m) { return m.email === me.email && m.status === 'active'; })) return generic;
    if (pending.length) return generic;
    var q = { id: ctx.newId(), email: me.email, name: cleanName(req.displayName, 30) || me.name, message: cleanName(req.message, 200), status: 'pending', createdAt: now };
    R.put('requests', q);
    regAudit(ctx, hh.householdId, me.email, 'בקשת הצטרפות', me.email, q.message);
    return generic;
  }

  function actAcceptInvite(me, req, ctx) {
    var R = reg(ctx), now = ctx.now(), inv, hh = theHousehold(ctx);
    var bad = new HttpError(400, 'ההזמנה אינה תקפה: ייתכן שפג תוקפה, שכבר נוצלה, שבוטלה, או שהיא מיועדת לחשבון Google אחר.', 'bad_invite');
    if (req.token) {
      var h = ctx.hash(String(req.token));
      inv = R.all('invites').filter(function (i) { return i.tokenHash === h; })[0];
    } else if (req.inviteId) inv = R.get('invites', req.inviteId);
    if (!hh || !inv || inv.usedAt || inv.revoked || inv.expiresAt <= now || inv.email !== me.email) {
      if (inv && hh) regAudit(ctx, hh.householdId, me.email, 'ניסיון כושל לממש הזמנה', inv.email, inv.email !== me.email ? 'מייל לא תואם' : 'לא תקפה');
      throw bad;
    }
    inv.usedAt = now; inv.usedBy = me.email; R.put('invites', inv);
    var m = R.all('members').filter(function (x) { return x.email === me.email; })[0];
    if (m) { m.status = 'active'; m.role = inv.role; m.invitedBy = inv.createdBy; m.approvedBy = inv.createdBy; m.joinedAt = now; m.updatedAt = now; m.removedAt = null; }
    else m = { id: ctx.newId(), email: me.email, name: cleanName(req.displayName, 30) || me.name, role: inv.role, status: 'active', invitedBy: inv.createdBy, approvedBy: inv.createdBy, joinedAt: now, updatedAt: now };
    R.put('members', m);
    R.all('requests').forEach(function (q) { if (q.email === me.email && q.status === 'pending') { q.status = 'approved'; q.decidedBy = inv.createdBy; q.decidedAt = now; R.put('requests', q); } });
    regAudit(ctx, hh.householdId, me.email, 'הצטרפות בהזמנה', me.email, 'הוזמן ע״י ' + inv.createdBy + ' כ' + ROLE_HE[inv.role]);
    return { ok: true, household: { householdId: hh.householdId, name: hh.name, role: m.role, roleHe: ROLE_HE[m.role] } };
  }

  function actCancelRequest(me, req, ctx) {
    var q = reg(ctx).get('requests', req.requestId);
    if (!q || q.email !== me.email || q.status !== 'pending') throw new HttpError(400, 'בקשה לא נמצאה');
    q.status = 'cancelled'; q.decidedAt = ctx.now(); reg(ctx).put('requests', q);
    return { ok: true };
  }

  // ------------------------------------------------------------------
  // ניהול חברים (בתוך משק בית)
  // ------------------------------------------------------------------
  function targetMember(acc, memberId, ctx) {
    var m = reg(ctx).get('members', memberId);
    // חייב להיות באותו משק בית — לא סומכים על מזהה מהלקוח
    if (!m) throw new HttpError(404, 'חבר לא נמצא במשק הבית הזה');
    return m;
  }
  function ownersLeft(ctx, hhId, exceptId) {
    return activeMembers(ctx).filter(function (m) { return m.role === 'owner' && m.id !== exceptId; }).length;
  }

  function actMembers(me, acc, ctx) {
    var R = reg(ctx), full = ROLES[acc.role] >= ROLES.manager, now = ctx.now(), hid = acc.household.householdId;
    var res = {
      ok: true, myMemberId: acc.member.id, household: { householdId: hid, name: acc.household.name, role: acc.role, roleHe: ROLE_HE[acc.role] },
      members: R.all('members').filter(function (m) { return full || m.status === 'active'; }).map(function (m) { return publicMember(m, full, ctx); })
    };
    if (full) {
      res.household.joinCode = acc.household.joinCode;
      res.invites = R.all('invites').map(function (i) {
        return { inviteId: i.id, email: i.email, role: i.role, roleHe: ROLE_HE[i.role], createdBy: i.createdBy, createdAt: i.createdAt, expiresAt: i.expiresAt,
          state: i.revoked ? 'בוטלה' : i.usedAt ? 'נוצלה ע״י ' + i.usedBy : i.expiresAt <= now ? 'פג תוקף' : 'ממתינה' };
      });
      res.requests = R.all('requests').map(function (q) {
        return { requestId: q.id, email: q.email, name: q.name, message: q.message, status: q.status, createdAt: q.createdAt, decidedBy: q.decidedBy };
      });
    }
    return res;
  }

  function actInvite(me, acc, req, ctx) {
    need(acc, 'manager');
    var R = reg(ctx), now = ctx.now(), email = String(req.email || '').toLowerCase().trim(), role = req.role || 'member';
    if (!validEmail(email)) throw new HttpError(400, 'כתובת מייל לא תקינה');
    if (!ROLES[role] || role === 'owner') throw new HttpError(400, 'תפקיד לא תקין להזמנה');
    if (role === 'manager' && acc.role !== 'owner' && acc.role !== 'manager') throw new HttpError(403, 'אין הרשאה');
    if (activeMembers(ctx).some(function (m) { return m.email === email; })) throw new HttpError(400, 'האדם כבר חבר במשק הבית');
    var active = R.all('invites').filter(function (i) { return !i.usedAt && !i.revoked && i.expiresAt > now; });
    if (active.length >= LIMITS.activeInvitesPerHousehold) throw new HttpError(400, 'יותר מדי הזמנות פתוחות');
    // הזמנה קודמת לאותו מייל מבוטלת
    active.forEach(function (i) { if (i.email === email) { i.revoked = true; R.put('invites', i); } });
    var token = ctx.randomToken();
    var inv = { id: ctx.newId(), email: email, role: role, tokenHash: ctx.hash(token), createdAt: now,
      expiresAt: new Date(new Date(now).getTime() + INVITE_DAYS * 86400000).toISOString(), createdBy: me.email, createdByName: acc.member.name, usedAt: null, revoked: false };
    R.put('invites', inv);
    regAudit(ctx, acc.household.householdId, me.email, 'הזמנה', email, 'תפקיד: ' + ROLE_HE[role] + ', בתוקף עד ' + inv.expiresAt.slice(0, 10));
    // הטוקן מוחזר פעם אחת בלבד, לשליחה לאדם המוזמן. בשרת נשמרת רק טביעה שלו.
    return { ok: true, inviteId: inv.id, token: token, expiresAt: inv.expiresAt, email: email };
  }

  function actRevokeInvite(me, acc, req, ctx) {
    need(acc, 'manager');
    var i = reg(ctx).get('invites', req.inviteId);
    if (!i) throw new HttpError(404, 'הזמנה לא נמצאה');
    i.revoked = true; reg(ctx).put('invites', i);
    regAudit(ctx, acc.household.householdId, me.email, 'ביטול הזמנה', i.email, '');
    return { ok: true };
  }

  function actDecideRequest(me, acc, req, ctx) {
    need(acc, 'manager');
    var R = reg(ctx), now = ctx.now();
    var q = R.get('requests', req.requestId);
    if (!q || q.status !== 'pending') throw new HttpError(404, 'בקשה לא נמצאה');
    if (req.approve) {
      var role = req.role || 'member';
      if (!ROLES[role] || role === 'owner') throw new HttpError(400, 'תפקיד לא תקין');
      var m = R.all('members').filter(function (x) { return x.email === q.email; })[0];
      if (m) { m.status = 'active'; m.role = role; m.approvedBy = me.email; m.joinedAt = now; m.updatedAt = now; m.removedAt = null; }
      else m = { id: ctx.newId(), email: q.email, name: q.name, role: role, status: 'active', invitedBy: '', approvedBy: me.email, joinedAt: now, updatedAt: now };
      R.put('members', m);
      q.status = 'approved';
      regAudit(ctx, acc.household.householdId, me.email, 'אישור בקשת הצטרפות', q.email, 'תפקיד: ' + ROLE_HE[role]);
      mirrorUsers(ctx, acc.household);
    } else {
      q.status = 'rejected';
      regAudit(ctx, acc.household.householdId, me.email, 'דחיית בקשת הצטרפות', q.email, '');
    }
    q.decidedBy = me.email; q.decidedAt = now; R.put('requests', q);
    return { ok: true };
  }

  function actChangeRole(me, acc, req, ctx) {
    need(acc, 'manager');
    var m = targetMember(acc, req.memberId, ctx), role = req.role;
    if (!ROLES[role] || role === 'owner') throw new HttpError(400, 'תפקיד לא תקין. "בעלים" שמור לבעל ה-Drive של משק הבית.');
    if (m.status !== 'active') throw new HttpError(400, 'החבר אינו פעיל');
    if (m.email === ctx.ownerEmail) throw new HttpError(403, 'אי אפשר לשנות את התפקיד של בעל ה-Drive');
    var old = effectiveRole(m, ctx); m.role = role; m.updatedAt = ctx.now(); reg(ctx).put('members', m);
    regAudit(ctx, acc.household.householdId, me.email, 'שינוי תפקיד', m.email, ROLE_HE[old] + ' → ' + ROLE_HE[role]);
    return { ok: true };
  }

  function actRemoveMember(me, acc, req, ctx) {
    var m = targetMember(acc, req.memberId, ctx), self = m.email === me.email;
    if (!self) need(acc, 'manager');
    if (m.status !== 'active') throw new HttpError(400, 'החבר כבר אינו פעיל');
    if (m.email === ctx.ownerEmail) throw new HttpError(400, self ? 'בעל ה-Drive לא יכול לעזוב את משק הבית. אפשר למחוק אותו, או להעביר את הנתונים לחשבון אחר (ייצוא ושחזור).' : 'אי אפשר להסיר את בעל ה-Drive');
    if (effectiveRole(m, ctx) === 'manager' && !self && acc.role !== 'owner') throw new HttpError(403, 'רק הבעלים יכול להסיר מנהל');
    m.status = self ? 'left' : 'removed'; m.removedAt = ctx.now(); m.removedBy = me.email; m.updatedAt = m.removedAt;
    reg(ctx).put('members', m);
    if (ctx.push) { if (!PC) PC = PushCore; PC.revokeEmail(m.email, ctx); } // התראות נעצרות מיד: המנויים והאסימונים נמחקים
    regAudit(ctx, acc.household.householdId, me.email, self ? 'עזיבת משק הבית' : 'הסרת חבר', m.email, '');
    return { ok: true };
  }

  /**
   * העברת בעלות לא מתבצעת בתוך השרת: הגיליון, הסקריפט והגיבויים שייכים לחשבון ה-Drive שלו.
   * המסלול: ייצוא מוצפן → פתיחת משק בית חדש ב-Drive של הבעלים החדש → שחזור → מחיקת הישן.
   */
  function actTransferOwnership() {
    throw new HttpError(400, 'העברת בעלות מתבצעת דרך ייצוא מוצפן ושחזור במשק בית חדש ב-Drive של הבעלים החדש. ראה "העברת משק הבית לחשבון אחר".', 'use_export');
  }

  function actRenameHousehold(me, acc, req, ctx) {
    need(acc, 'manager');
    var name = cleanName(req.name, 40);
    if (!name) throw new HttpError(400, 'חסר שם');
    acc.household.name = name; reg(ctx).put('households', acc.household);
    regAudit(ctx, acc.household.householdId, me.email, 'שינוי שם משק בית', '', name);
    return { ok: true };
  }

  function actNewJoinCode(me, acc, ctx) {
    need(acc, 'manager');
    acc.household.joinCode = joinCode(ctx); reg(ctx).put('households', acc.household);
    regAudit(ctx, acc.household.householdId, me.email, 'קוד הצטרפות חדש', '', '');
    return { ok: true, joinCode: acc.household.joinCode };
  }

  /**
   * מחיקת משק בית (בעלים בלבד): קודם עותק ארכיון מלא ב-Drive של הבעלים (אם הגיבוי נכשל — לא מוחקים),
   * ואז ריקון כל הנתונים, החברים, ההזמנות והבקשות. פתיחה מחדש באותו שרת מתחילה מאפס, עם מזהה משק בית חדש.
   * החזרה מכוונת: מהארכיון (פריסה שלו כשרת) או משחזור JSON למשק בית חדש.
   */
  function actDeleteHousehold(me, acc, req, ctx) {
    need(acc, 'owner');
    if (cleanName(req.confirmName, 40) !== acc.household.name) throw new HttpError(400, 'לאישור המחיקה יש להקליד את שם משק הבית בדיוק');
    if (!ctx.backup || !ctx.wipe) throw new HttpError(500, 'מחיקה לא זמינה בשרת הזה');
    var arch;
    try { arch = ctx.backup('ארכיון לפני מחיקת משק הבית'); } catch (e) { throw new HttpError(500, 'יצירת הארכיון נכשלה, ולכן לא נמחק דבר: ' + (e.message || e)); }
    var name = acc.household.name;
    ctx.wipe();
    if (ctx.push) { if (!PC) PC = PushCore; PC.revokeAll(ctx); }
    ctx.store.audit({ time: ctx.now(), user: me.email, deviceId: '', action: 'חברות: מחיקת משק בית', entity: 'members', recordId: '', opId: '', version: null,
      details: '"' + name + '" נמחק. כל הנתונים והחברים נוקו. ארכיון מלא: ' + (arch && arch.name || '') });
    return { ok: true, archive: arch };
  }

  function actAudit(me, acc, req, ctx) {
    need(acc, 'manager');
    var store = ctx.store;
    var log = store.auditLog ? store.auditLog(Math.min(+req.limit || 300, 1000)) : [];
    return { ok: true, log: log };
  }

  // ------------------------------------------------------------------
  // סנכרון נתונים (בתוך משק בית)
  // ------------------------------------------------------------------
  function audit(store, ctx, me, req, action, entity, rec, opId, details) {
    store.audit({
      time: ctx.now(), user: me.label, deviceId: String(req.deviceId || '').slice(0, 64),
      action: action, entity: entity, recordId: rec ? rec.id : '', opId: opId || '', version: rec ? rec.version : null,
      details: details ? String(details).slice(0, 1000) : ''
    });
  }

  function applyOp(op, me, acc, req, ctx, store) {
    if (!op || !S.isId(op.opId)) return { opId: op && typeof op.opId === 'string' ? op.opId.slice(0, 64) : null, status: 'invalid', error: 'מזהה פעולה לא תקין' };
    if (!op.record || typeof op.record !== 'object') return { opId: op.opId, status: 'invalid', error: 'רשומה חסרה' };
    var prev = store.opResult(op.opId);
    if (prev) {
      // אותה פעולה הגיעה שוב (שליחה חוזרת) — לא מבצעים שוב
      var cur = op.record && S.ENTITIES[op.entity] ? store.get(op.entity, op.record.id) : null;
      return { opId: op.opId, status: prev === 'applied' ? 'duplicate' : prev, record: cur };
    }
    if (!S.ENTITIES[op.entity]) return { opId: op.opId, status: 'invalid', error: 'ישות לא מוכרת' };
    if (!canWrite(acc.role, op.entity)) {
      audit(store, ctx, me, req, 'rejected', op.entity, { id: op.record && op.record.id }, op.opId, 'אין הרשאה (' + ROLE_HE[acc.role] + ')');
      return { opId: op.opId, status: 'invalid', error: 'לתפקיד ' + ROLE_HE[acc.role] + ' אין הרשאה לשנות ' + S.ENTITIES[op.entity].title };
    }
    if (op.force && ROLES[acc.role] < ROLES.manager) return { opId: op.opId, status: 'invalid', error: 'שחזור דורש הרשאת מנהל' };
    if (op.force && !(ctx.lastBackupAt && ctx.lastBackupAt() && Date.parse(ctx.now()) - Date.parse(ctx.lastBackupAt()) < 20 * 60000))
      return { opId: op.opId, status: 'invalid', error: 'שחזור מותר רק אחרי גיבוי שנעשה ב-20 הדקות האחרונות' };
    var incoming = op.record || {};
    var existing = store.get(op.entity, incoming.id);
    var base = +op.baseVersion || 0;

    if (existing && existing.version !== base && !op.force) {
      var merged = sanitize(op.entity, incoming); merged.deleted = !!incoming.deleted;
      if (S.sameContent(merged, existing, op.entity)) {
        audit(store, ctx, me, req, 'noop', op.entity, existing, op.opId, 'אותו תוכן כבר קיים');
        return { opId: op.opId, status: 'applied', record: existing };
      }
      audit(store, ctx, me, req, 'conflict', op.entity, existing, op.opId,
        'גרסת בסיס ' + base + ', גרסה בשרת ' + existing.version + '. השינוי של המכשיר לא נשמר — ממתין להחלטה. ' + JSON.stringify(merged));
      return { opId: op.opId, status: 'conflict', record: existing };
    }
    if (!existing && base > 0 && !op.force) {
      // הרשומה לא קיימת בשרת אבל המכשיר חושב שכן — לא ממציאים אותה מחדש בשקט
      audit(store, ctx, me, req, 'conflict', op.entity, { id: incoming.id }, op.opId, 'הרשומה לא קיימת בשרת');
      return { opId: op.opId, status: 'conflict', record: null };
    }

    var clean = sanitize(op.entity, incoming);
    clean.id = incoming.id;
    clean.deleted = !!incoming.deleted;
    var err = validate(op.entity, clean, store);
    if (err) {
      audit(store, ctx, me, req, 'rejected', op.entity, { id: incoming.id }, op.opId, err);
      return { opId: op.opId, status: 'invalid', error: err };
    }
    var now = ctx.now();
    var rec = clean;
    rec.createdAt = existing ? existing.createdAt : (incoming.createdAt && incoming.createdAt < now ? incoming.createdAt : now);
    rec.createdBy = existing ? existing.createdBy : me.label;
    rec.updatedAt = now;
    rec.updatedBy = me.label;
    rec.deviceId = String(req.deviceId || '').slice(0, 64);
    rec.version = (existing ? existing.version : 0) + 1;
    rec.seq = store.nextSeq();
    store.put(op.entity, rec);
    var action = op.force ? 'restore' : !existing ? 'create' : rec.deleted && !existing.deleted ? 'delete' : 'update';
    audit(store, ctx, me, req, action, op.entity, rec, op.opId, existing ? diff(existing, rec, op.entity) : '');
    return { opId: op.opId, status: 'applied', record: rec };
  }

  function diff(a, b, entity) {
    var parts = [];
    S.ENTITIES[entity].fields.forEach(function (f) {
      if (f.type === 'display') return;
      var x = JSON.stringify(a[f.key] == null ? null : a[f.key]), y = JSON.stringify(b[f.key] == null ? null : b[f.key]);
      if (x !== y) parts.push(f.he + ': ' + x + ' → ' + y);
    });
    if (!!a.deleted !== !!b.deleted) parts.push('נמחק: ' + !!b.deleted);
    return parts.join(' | ');
  }

  var PULL_PAGE = 2000;
  /** משיכה לפי רצף, בעמודים. cursor = הרצף של הרשומה האחרונה שהוחזרה; more = יש עוד */
  function actPull(req, store) {
    var since = Math.max(0, +req.since || 0), limit = Math.max(1, Math.min(+req.limit || PULL_PAGE, PULL_PAGE));
    if (store.changedSince) return store.changedSince(since, limit);
    var all = [];
    S.ENTITY_NAMES.forEach(function (e) { store.all(e).forEach(function (r) { if ((+r.seq || 0) > since) all.push({ e: e, r: r }); }); });
    all.sort(function (a, b) { return a.r.seq - b.r.seq; });
    var page = all.slice(0, limit), out = {};
    S.ENTITY_NAMES.forEach(function (e) { out[e] = []; });
    page.forEach(function (x) { out[x.e].push(x.r); });
    return { records: out, cursor: page.length ? page[page.length - 1].r.seq : since, more: all.length > limit };
  }

  // ==================================================================
  // נקודת הכניסה
  // ==================================================================
  /**
   * req: {action, idToken, deviceId, householdId?, ...}
   * ctx: {ownerEmail, verify(idToken)->{email,name}, now()->ISO, newId(), randomToken(), hash(str), lock(fn),
   *       registry: {all(table), get(table,id), put(table,rec)}  — households/members/invites/requests,
   *       store: נתוני משק הבית (all/get/put/nextSeq/opResult/audit/auditLog), flush(), backup()}
   */
  function handle(req, ctx) {
    ensureS();
    try {
      req = req || {};
      var vp = S.clientVersionProblem(req);
      if (vp) return { ok: false, code: vp.code, errorCode: vp.errorCode, error: vp.error, server: S.serverInfo() };
      var me = identify(req, ctx);
      var a = req.action;
      var out = ctx.lock(function () {
        if (a === 'me') return actMe(me, ctx);
        if (a === 'createHousehold') return actCreateHousehold(me, req, ctx);
        if (a === 'requestJoin') return actRequestJoin(me, req, ctx);
        if (a === 'acceptInvite') return actAcceptInvite(me, req, ctx);
        if (a === 'cancelRequest') return actCancelRequest(me, req, ctx);

        // מכאן — רק בתוך משק בית שהמשתמש חבר פעיל בו
        var acc = membership(me, req.householdId, ctx);
        me.label = acc.member.name || me.email;
        var info = { user: me.label, email: me.email, role: acc.role, roleHe: ROLE_HE[acc.role], householdId: acc.household.householdId,
          householdName: acc.household.name, serverTime: ctx.now() };
        switch (a) {
          case 'pull': {
            var store = ctx.store;
            var p = actPull(req, store);
            return { ok: true, info: info, records: p.records, cursor: p.cursor, more: !!p.more, people: activeMembers(ctx).map(function (m) { return m.name; }) };
          }
          case 'push': {
            var ops = req.ops || [];
            if (!Array.isArray(ops) || ops.length > MAX_OPS) throw new HttpError(400, 'יותר מדי פעולות בבקשה אחת');
            var st = ctx.store;
            var results = ops.map(function (op) {
              var r = applyOp(op, me, acc, req, ctx, st);
              // שינוי שנדחה: מחזירים את הגרסה שבשרת, כדי שהמכשיר יחזור אליה ולא יישאר עם תוכן שלא נשמר
              if (r.status === 'invalid' && !r.record && op && op.record && S.ENTITIES[op.entity] && S.isId(op.record.id)) r.record = st.get(op.entity, op.record.id);
              return r;
            });
            return { ok: true, info: info, results: results };
          }
          case 'members': return actMembers(me, acc, ctx);
          case 'invite': return actInvite(me, acc, req, ctx);
          case 'revokeInvite': return actRevokeInvite(me, acc, req, ctx);
          case 'decideRequest': return actDecideRequest(me, acc, req, ctx);
          case 'changeRole': return actChangeRole(me, acc, req, ctx);
          case 'removeMember': return actRemoveMember(me, acc, req, ctx);
          case 'transferOwnership': return actTransferOwnership(me, acc, req, ctx);
          case 'renameHousehold': return actRenameHousehold(me, acc, req, ctx);
          case 'newJoinCode': return actNewJoinCode(me, acc, ctx);
          case 'deleteHousehold': return actDeleteHousehold(me, acc, req, ctx);
          case 'audit': return actAudit(me, acc, req, ctx);
          case 'backup':
            need(acc, 'manager');
            if (!ctx.backup) throw new HttpError(400, 'גיבוי לא זמין');
            regAudit(ctx, acc.household.householdId, me.email, 'גיבוי ידני', '', '');
            return { ok: true, info: info, backup: ctx.backup('גיבוי ידני מהאפליקציה') };
          case 'ping': return { ok: true, info: info };
          case 'pushKey': return viaPush(ctx, function (P) { return { ok: true, info: info, publicKey: P.keys(ctx).publicKey }; });
          case 'pushSubscribe': return viaPush(ctx, function (P) { var r = P.subscribe(me, acc, req, ctx); regAudit(ctx, acc.household.householdId, me.email, 'הפעלת התראות במכשיר', String(req.deviceId || '').slice(0, 64), ''); r.info = info; return r; });
          case 'pushUnsubscribe': return viaPush(ctx, function (P) { var r = P.unsubscribe(me, req, ctx); r.info = info; return r; });
          case 'pushStatus': return viaPush(ctx, function (P) { var r = P.status(me, req, ctx); r.info = info; return r; });
          case 'pushTest': return viaPush(ctx, function (P) { var r = P.test(me, req, ctx); r.info = info; return r; });
          case 'pushRotate':
            need(acc, 'owner');
            return viaPush(ctx, function (P) { var r = P.rotate(ctx); regAudit(ctx, acc.household.householdId, me.email, 'החלפת מפתח התראות', '', 'כל המנויים בוטלו'); r.info = info; return r; });
        }
        throw new HttpError(400, 'פעולה לא מוכרת');
      });
      if (ctx.flush) ctx.flush();
      if (out && typeof out === 'object') out.server = S.serverInfo();
      return out;
    } catch (e) {
      if (e instanceof HttpError) return { ok: false, code: e.code, errorCode: e.errorCode || '', error: e.message, server: S.serverInfo() };
      return { ok: false, code: 500, error: String(e && e.message || e), server: S.serverInfo() };
    }
  }

  /**
   * בקשה של ה־service worker: אסימון מכשיר בלבד, בלי אסימון Google. מחזירה רק את ההתראות הממתינות של המכשיר.
   */
  function handleDevice(req, ctx) {
    ensureS();
    try {
      req = req || {};
      if (req.action !== 'notifPull') throw new HttpError(400, 'פעולה לא מוכרת');
      var vp = S.clientVersionProblem(req);
      if (vp) return { ok: false, code: vp.code, errorCode: vp.errorCode, error: vp.error, server: S.serverInfo() };
      var out = viaPush(ctx, function (P) {
        return P.devicePull(req, ctx, function (email) { return activeMembers(ctx).some(function (m) { return m.email === email; }); });
      });
      out.server = S.serverInfo();
      return out;
    } catch (e) {
      if (e instanceof HttpError) return { ok: false, code: e.code, errorCode: e.errorCode || '', error: e.message, server: S.serverInfo() };
      return { ok: false, code: 500, error: String(e && e.message || e), server: S.serverInfo() };
    }
  }

  // ==================================================================
  // מימוש בזיכרון — לבדיקות ולשרת הדמה המקומי
  // ==================================================================
  function MemoryTable() {
    var t = {};
    return {
      all: function () { return Object.keys(t).map(function (k) { return t[k]; }); },
      get: function (id) { return id && t[id] ? t[id] : null; },
      put: function (r) { t[r.id] = r; }
    };
  }
  function MemoryRegistry() {
    var tables = { households: MemoryTable(), members: MemoryTable(), invites: MemoryTable(), requests: MemoryTable() };
    return {
      all: function (n) { return JSON.parse(JSON.stringify(tables[n].all())); },
      get: function (n, id) { var r = tables[n].get(id); return r ? JSON.parse(JSON.stringify(r)) : null; },
      put: function (n, r) { tables[n].put(JSON.parse(JSON.stringify(r))); },
      wipe: function () { Object.keys(tables).forEach(function (n) { tables[n] = MemoryTable(); }); }
    };
  }
  function MemoryHousehold() {
    ensureS();
    var data = {}, seq = 0, ops = {}, log = [];
    S.ENTITY_NAMES.forEach(function (e) { data[e] = {}; });
    return {
      all: function (e) { return Object.keys(data[e]).map(function (k) { return JSON.parse(JSON.stringify(data[e][k])); }); },
      get: function (e, id) { return data[e] && id && data[e][id] ? JSON.parse(JSON.stringify(data[e][id])) : null; },
      put: function (e, r) { data[e][r.id] = JSON.parse(JSON.stringify(r)); },
      nextSeq: function () { return ++seq; },
      opResult: function (id) { return ops[id] || null; },
      audit: function (a) { log.push(a); if (a.opId) ops[a.opId] = a.action === 'conflict' ? 'conflict' : a.action === 'rejected' ? 'invalid' : 'applied'; },
      auditLog: function (n) { return log.slice(-(n || 300)).reverse(); },
      rowCount: function (e) { return Object.keys(data[e]).length; },
      wipe: function () { S.ENTITY_NAMES.forEach(function (e) { data[e] = {}; }); log = []; ops = {}; }, // הרצף לא מתאפס
      seqNow: function () { return seq; }
    };
  }
  /** שרת שלם בזיכרון (משק בית אחד, כמו עותק אחד של הגיליון). verify מקבל טוקן "test:<email>" */
  function memoryContext(opts) {
    opts = opts || {};
    var crypto = require('crypto');
    return {
      ownerEmail: (opts.ownerEmail || '').toLowerCase(),
      registry: MemoryRegistry(),
      store: MemoryHousehold(),
      now: opts.clock || function () { return new Date().toISOString(); },
      newId: function () { return crypto.randomUUID(); },
      randomToken: function () { return crypto.randomBytes(32).toString('hex'); },
      hash: function (s) { return crypto.createHash('sha256').update(s).digest('hex'); },
      verify: opts.verify || function (tok) {
        var m = /^test:(.+)$/.exec(tok || '');
        if (!m) throw new Error('טוקן לא תקין');
        return { email: m[1], name: m[1].split('@')[0] };
      },
      lock: function (fn) { return fn(); },
      archives: [],
      backup: function (label) {
        var self = this, snap = { label: label, data: {}, registry: {} };
        S.ENTITY_NAMES.forEach(function (e) { snap.data[e] = self.store.all(e); });
        ['households', 'members', 'invites', 'requests'].forEach(function (t) { snap.registry[t] = self.registry.all(t); });
        this.archives.push(snap); this._lastBackup = this.now();
        return { name: 'backup-mem-' + this.archives.length + ' ' + label, url: '' };
      },
      lastBackupAt: function () { return this._lastBackup || null; },
      push: opts.push === false ? null : memoryPush(opts),
      wipe: function () { this.store.wipe(); this.registry.wipe(); }
    };
  }

  /** Push בזיכרון: שליחה נרשמת ב־sent; sendCode קובע מה "שירות ה־Push" עונה */
  function memoryPush(opts) {
    var crypto = require('crypto'), keys = null, devices = [], queues = {}, rates = {};
    var mp = {
      sent: [], sendCode: 201,
      keys: function () { return keys; }, saveKeys: function (k) { keys = k ? JSON.parse(JSON.stringify(k)) : null; },
      seed: function () { return Array.from(crypto.randomBytes(48)); },
      devices: function () { return JSON.parse(JSON.stringify(devices)); }, saveDevices: function (l) { devices = JSON.parse(JSON.stringify(l)); },
      queueGet: function (h) { return queues[h] ? JSON.parse(JSON.stringify(queues[h])) : []; }, queuePut: function (h, q) { queues[h] = JSON.parse(JSON.stringify(q)); },
      sha256: function (b) { return Array.from(crypto.createHash('sha256').update(Buffer.from(b)).digest()); },
      sendRaw: function (endpoint, headers) { mp.sent.push({ endpoint: endpoint, headers: headers }); return { code: typeof mp.sendCode === 'function' ? mp.sendCode(endpoint) : mp.sendCode, ms: 1 }; },
      rate: function (key, limit) { rates[key] = (rates[key] || 0) + 1; return rates[key] <= limit; }
    };
    return mp;
  }

  return {
    handle: handle, handleDevice: handleDevice, validate: validate, sanitize: sanitize, canWrite: canWrite, ROLES: ROLES, ROLE_HE: ROLE_HE,
    MAX_OPS: MAX_OPS, MemoryRegistry: MemoryRegistry, MemoryHousehold: MemoryHousehold, memoryContext: memoryContext, LIMITS: LIMITS
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ServerCore;
