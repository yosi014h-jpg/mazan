/*
 * restore.js — בדיקת קובץ גיבוי ותצוגה מקדימה של שחזור: מה חדש, מה זהה, ומה יידרס (עם השדות שמשתנים).
 * פונקציות טהורות — נבדקות אוטומטית.
 */
var RESTORE = (function () {
  'use strict';
  var S = (typeof module !== 'undefined' && module.exports) ? require('./schema.js') : globalThis.SCHEMA;

  /** בדיקת מבנה הקובץ. מחזיר {ok, error, data, skipped} */
  function validateDump(dump) {
    if (!dump || dump.app !== 'mazan' || typeof dump.data !== 'object') return { ok: false, error: 'הקובץ אינו גיבוי של מאזן' };
    if (+dump.schemaVersion > S.SCHEMA_VERSION) return { ok: false, error: 'הגיבוי מגרסה חדשה יותר של האפליקציה — עדכן קודם את האפליקציה' };
    var data = {}, skipped = 0, total = 0;
    S.ENTITY_NAMES.forEach(function (e) {
      var arr = Array.isArray(dump.data[e]) ? dump.data[e] : [];
      data[e] = arr.filter(function (r) {
        var good = r && typeof r === 'object' && (e === 'settings' ? S.SETTING_KEY_RX.test(r.id || '') : S.isId(r.id));
        if (!good) skipped++;
        return good;
      });
      total += data[e].length;
    });
    if (total > 200000) return { ok: false, error: 'הקובץ גדול מדי' };
    return { ok: true, data: data, skipped: skipped, total: total, exportedAt: dump.exportedAt, household: dump.household };
  }

  function contentKeys(e) { return S.ENTITIES[e].fields.filter(function (f) { return f.type !== 'display'; }).map(function (f) { return f.key; }).concat(['deleted']); }
  function norm(v) { return v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) ? null : v; }

  /**
   * current: {entity: [records]} (כולל מחוקים). מחזיר לכל ישות: add (לא קיימות), same (זהות), differ (קיימות ושונות + אילו שדות).
   * deletedLocally: רשומות שבגיבוי קיימות אבל אצלנו מחוקות — נחשבות "שונות" (השחזור יחזיר אותן רק אם בוחרים לדרוס).
   */
  function plan(data, current) {
    var out = { entities: {}, add: 0, same: 0, differ: 0 };
    S.ENTITY_NAMES.forEach(function (e) {
      var cur = {}; (current[e] || []).forEach(function (r) { cur[r.id] = r; });
      var res = { add: [], same: [], differ: [] };
      (data[e] || []).forEach(function (r) {
        var c = cur[r.id];
        if (!c) { if (!r.deleted) res.add.push(r); return; }
        var fields = contentKeys(e).filter(function (k) { return JSON.stringify(norm(r[k])) !== JSON.stringify(norm(c[k])); });
        if (!fields.length) res.same.push(r);
        else res.differ.push({ rec: r, current: c, fields: fields });
      });
      out.entities[e] = res;
      out.add += res.add.length; out.same += res.same.length; out.differ += res.differ.length;
    });
    return out;
  }

  /** מה נשלח בפועל: overwrite=false — רק חדשות; true — גם דריסת השונות */
  function toEnginePlan(p, overwrite) {
    var add = [], ow = [];
    Object.keys(p.entities).forEach(function (e) {
      p.entities[e].add.forEach(function (r) { add.push({ entity: e, rec: r }); });
      if (overwrite) p.entities[e].differ.forEach(function (d) { ow.push({ entity: e, rec: d.rec }); });
    });
    // סדר תלויות: חשבונות וקטגוריות לפני תנועות
    var order = ['accounts', 'categories', 'recurring', 'rules', 'budgets', 'funds', 'settings', 'reconciliations', 'transactions'];
    function byOrder(a, b) { return order.indexOf(a.entity) - order.indexOf(b.entity); }
    return { add: add.sort(byOrder), overwrite: ow.sort(byOrder) };
  }

  return { validateDump: validateDump, plan: plan, toEnginePlan: toEnginePlan };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = RESTORE;
