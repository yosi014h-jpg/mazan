/*
 * util.js — עזרים: תאריכים (מחרוזות YYYY-MM-DD בזמן מקומי), מזהים, עיצוב סכומים.
 * משותף לדפדפן ול-Node.
 */
var U = (function () {
  'use strict';

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function uuid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    var s = '', hex = '0123456789abcdef';
    for (var i = 0; i < 36; i++) {
      if (i === 8 || i === 13 || i === 18 || i === 23) s += '-';
      else if (i === 14) s += '4';
      else s += hex[Math.floor(Math.random() * 16)];
    }
    return s;
  }

  // ---- תאריכים: עובדים עם מחרוזת 'YYYY-MM-DD' כדי להימנע מבעיות אזור זמן ----
  // כל התאריכים לפי Asia/Jerusalem, בלי קשר לאזור הזמן של המכשיר
  var TZ = 'Asia/Jerusalem';
  var _fmt = null;
  function tzParts(d) {
    if (!_fmt) _fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    var o = {};
    _fmt.formatToParts(d).forEach(function (p) { o[p.type] = p.value; });
    return o;
  }
  function toISODate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  /** התאריך הנוכחי בירושלים (או של חותמת זמן נתונה) */
  function today(now) { var p = tzParts(now || new Date()); return p.year + '-' + p.month + '-' + p.day; }
  function nowTime(now) { var p = tzParts(now || new Date()); return p.hour + ':' + p.minute; }
  /** חותמת זמן ISO מלאה → תאריך מקומי ירושלים */
  function localDateOf(iso) { return iso ? today(new Date(iso)) : ''; }
  function fmtDateTime(iso) { if (!iso) return ''; var d = new Date(iso); return fmtDate(today(d)) + ' ' + nowTime(d); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return toISODate(d); }
  function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); } // m 1-12
  /** מוסיף חודשים ושומר על יום בחודש (נצמד לסוף החודש אם צריך) */
  function addMonths(s, n, preferDay) {
    var p = s.split('-'), y = +p[0], m = +p[1] + n, day = preferDay || +p[2];
    while (m > 12) { m -= 12; y++; }
    while (m < 1) { m += 12; y--; }
    var dim = daysInMonth(y, m);
    return y + '-' + pad(m) + '-' + pad(Math.min(day, dim));
  }
  function diffDays(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); } // b - a
  function monthKey(s) { return s.slice(0, 7); }
  function monthStart(s) { return s.slice(0, 7) + '-01'; }
  function monthEnd(s) { var p = s.split('-'); return s.slice(0, 7) + '-' + pad(daysInMonth(+p[0], +p[1])); }
  function weekStart(s) { var d = parse(s); d.setDate(d.getDate() - d.getDay()); return toISODate(d); } // ראשון
  function addMonthKey(mk, n) { return addMonths(mk + '-01', n).slice(0, 7); }
  function dayOfWeek(s) { return parse(s).getDay(); }

  var MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  var DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

  function fmtDate(s) { if (!s) return ''; var p = s.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
  function fmtDateShort(s) { if (!s) return ''; var p = s.split('-'); return p[2] + '/' + p[1]; }
  function fmtMonth(mk) { var p = mk.split('-'); return MONTHS[+p[1] - 1] + ' ' + p[0]; }
  /** קלט DD/MM/YYYY או YYYY-MM-DD → YYYY-MM-DD */
  function parseUserDate(str) {
    if (!str) return null;
    str = String(str).trim();
    var m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
    m = str.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (m) { var y = +m[3]; if (y < 100) y += 2000; return y + '-' + pad(+m[2]) + '-' + pad(+m[1]); }
    return null;
  }

  // ---- כסף: כל החישובים באגורות (מספר שלם). שקלים מופיעים רק ברשומות ובהצגה ----
  /** שקלים (מספר או מחרוזת "12.50") → אגורות שלמות, בלי שגיאות float */
  function toAg(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return Math.round(v * 100);
    var s = String(v).replace(/[₪,\s]/g, '').replace(/[−–]/g, '-');
    var m = s.match(/^(-?)(\d*)(?:\.(\d*))?$/);
    if (!m) return Math.round(parseFloat(s) * 100) || 0;
    var frac = ((m[3] || '') + '00').slice(0, 2), extra = (m[3] || '').slice(2);
    var ag = (+(m[2] || 0)) * 100 + (+frac) + (extra && +extra[0] >= 5 ? 1 : 0);
    return m[1] ? -ag : ag;
  }
  /** אגורות → שקלים (לשמירה ברשומה) */
  function fromAg(ag) { return Math.round(ag) / 100; }
  function fmtAg(ag, opts) { return fmtMoney(Math.round(ag) / 100, opts); }
  function round2(n) { return Math.round((+n || 0) * 100) / 100; }
  function fmtMoney(n, opts) {
    opts = opts || {};
    var v = round2(n), neg = v < 0, a = Math.abs(v);
    var s = a.toLocaleString('he-IL', { minimumFractionDigits: opts.cents ? 2 : 0, maximumFractionDigits: opts.cents === false ? 0 : 2 });
    if (opts.cents === false) s = Math.round(a).toLocaleString('he-IL');
    return (neg ? '−' : (opts.sign && v > 0 ? '+' : '')) + s + ' ₪';
  }
  function parseAmount(s) {
    if (typeof s === 'number') return s;
    if (s == null) return NaN;
    s = String(s).replace(/[₪,\s]/g, '').replace(/[−–]/g, '-');
    var neg = /^\(.*\)$/.test(s); if (neg) s = s.slice(1, -1);
    var n = parseFloat(s);
    return neg ? -n : n;
  }

  function sum(arr, fn) { var t = 0; for (var i = 0; i < arr.length; i++) t += fn ? fn(arr[i]) : arr[i]; return t; }
  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; }), mid = Math.floor(a.length / 2);
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  }
  function quantile(arr, q) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; }), pos = (a.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return a[lo] + (a[hi] - a[lo]) * (pos - lo);
  }
  function groupBy(arr, fn) { var o = {}; arr.forEach(function (x) { var k = fn(x); (o[k] = o[k] || []).push(x); }); return o; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  return {
    TZ: TZ, localDateOf: localDateOf, fmtDateTime: fmtDateTime, toAg: toAg, fromAg: fromAg, fmtAg: fmtAg,
    uuid: uuid, pad: pad, toISODate: toISODate, today: today, nowTime: nowTime, parse: parse, addDays: addDays,
    addMonths: addMonths, diffDays: diffDays, daysInMonth: daysInMonth, monthKey: monthKey, monthStart: monthStart,
    monthEnd: monthEnd, weekStart: weekStart, addMonthKey: addMonthKey, dayOfWeek: dayOfWeek, MONTHS: MONTHS, DAYS: DAYS,
    fmtDate: fmtDate, fmtDateShort: fmtDateShort, fmtMonth: fmtMonth, parseUserDate: parseUserDate,
    round2: round2, fmtMoney: fmtMoney, parseAmount: parseAmount, sum: sum, median: median, quantile: quantile,
    groupBy: groupBy, esc: esc
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = U;
