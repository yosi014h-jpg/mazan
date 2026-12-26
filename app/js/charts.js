/*
 * charts.js — גרפים קלים ב-SVG, בלי ספריות חיצוניות (עובד גם בלי אינטרנט).
 */
var Charts = (function () {
  'use strict';
  function esc(s) { return U.esc(s); }
  function short(ag) {
    var v = ag / 100, a = Math.abs(v);
    var s = a >= 1000 ? (a / 1000).toFixed(a >= 10000 ? 0 : 1) + 'K' : Math.round(a).toString();
    return (v < 0 ? '−' : '') + s;
  }

  /**
   * opts: {series:[{key,label,cls}], band:{lo,hi}, data:[{date,...}], refLines:[{value,label,cls}], marks:[{date,value,label}], height}
   */
  function line(opts) {
    var W = 640, H = opts.height || 220, P = { l: 46, r: 12, t: 14, b: 26 };
    var data = opts.data || [];
    if (data.length < 2) return '<div class="chart-empty">אין מספיק נתונים לגרף</div>';
    var vals = [];
    data.forEach(function (d) {
      opts.series.forEach(function (s) { if (d[s.key] != null) vals.push(d[s.key]); });
      if (opts.band) { vals.push(d[opts.band.lo]); vals.push(d[opts.band.hi]); }
    });
    (opts.refLines || []).forEach(function (r) { vals.push(r.value); });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (min === max) { min -= 100; max += 100; }
    var pad = (max - min) * 0.08; min -= pad; max += pad;
    var n = data.length;
    function x(i) { return P.l + (W - P.l - P.r) * i / (n - 1); }
    function y(v) { return P.t + (H - P.t - P.b) * (1 - (v - min) / (max - min)); }
    var out = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(opts.label || 'גרף') + '" preserveAspectRatio="none">';
    // רשת
    for (var g = 0; g <= 4; g++) {
      var v = min + (max - min) * g / 4, yy = y(v);
      out += '<line class="grid" x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + yy + '" y2="' + yy + '"/>';
      out += '<text class="axis" x="' + (P.l - 6) + '" y="' + (yy + 4) + '" text-anchor="end">' + short(v) + '</text>';
    }
    var step = Math.max(1, Math.round(n / 6));
    for (var i = 0; i < n; i += step) out += '<text class="axis" x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle">' + U.fmtDateShort(data[i].date) + '</text>';
    if (opts.band) {
      var top = data.map(function (d, i) { return x(i) + ',' + y(d[opts.band.hi]); }).join(' ');
      var bot = data.slice().reverse().map(function (d, i) { return x(n - 1 - i) + ',' + y(d[opts.band.lo]); }).join(' ');
      out += '<polygon class="band" points="' + top + ' ' + bot + '"/>';
    }
    (opts.refLines || []).forEach(function (r) {
      if (r.value < min || r.value > max) return;
      out += '<line class="ref ' + (r.cls || '') + '" x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y(r.value) + '" y2="' + y(r.value) + '"/>';
      out += '<text class="ref-label ' + (r.cls || '') + '" x="' + (W - P.r - 4) + '" y="' + (y(r.value) - 4) + '" text-anchor="end">' + esc(r.label) + '</text>';
    });
    opts.series.forEach(function (s) {
      var pts = [];
      data.forEach(function (d, i) { if (d[s.key] != null) pts.push(x(i) + ',' + y(d[s.key])); });
      out += '<polyline class="line ' + (s.cls || '') + '" points="' + pts.join(' ') + '"/>';
    });
    (opts.marks || []).forEach(function (m) {
      var idx = -1; data.forEach(function (d, i) { if (d.date === m.date) idx = i; });
      if (idx < 0) return;
      out += '<circle class="mark" cx="' + x(idx) + '" cy="' + y(m.value) + '" r="4.5"/>';
      out += '<text class="mark-label" x="' + x(idx) + '" y="' + (y(m.value) + 16) + '" text-anchor="middle">' + esc(m.label) + '</text>';
    });
    out += '</svg>';
    if (opts.legend !== false) {
      out += '<div class="legend">' + opts.series.map(function (s) { return '<span class="lg ' + (s.cls || '') + '">' + esc(s.label) + '</span>'; }).join('') +
        (opts.band ? '<span class="lg band">' + esc(opts.band.label || 'טווח') + '</span>' : '') + '</div>';
    }
    return out;
  }

  /** עמודות: items [{label, a, b}] — a/b בשני צבעים */
  function bars(items, opts) {
    opts = opts || {};
    var W = 640, H = opts.height || 200, P = { l: 46, r: 8, t: 10, b: 30 };
    if (!items.length) return '<div class="chart-empty">אין נתונים</div>';
    var max = Math.max.apply(null, items.map(function (i) { return Math.max(i.a || 0, i.b || 0); })) || 1;
    var bw = (W - P.l - P.r) / items.length, out = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">';
    for (var g = 0; g <= 3; g++) {
      var v = max * g / 3, yy = P.t + (H - P.t - P.b) * (1 - g / 3);
      out += '<line class="grid" x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + yy + '" y2="' + yy + '"/><text class="axis" x="' + (P.l - 6) + '" y="' + (yy + 4) + '" text-anchor="end">' + short(v) + '</text>';
    }
    items.forEach(function (it, i) {
      var x0 = P.l + bw * i, h = H - P.t - P.b;
      var ha = h * (it.a || 0) / max, hb = h * (it.b || 0) / max, w = bw * 0.36;
      out += '<rect class="bar-a" x="' + (x0 + bw * 0.12) + '" y="' + (P.t + h - ha) + '" width="' + w + '" height="' + ha + '"><title>' + esc(opts.aLabel || '') + ' ' + U.fmtAg(it.a || 0) + '</title></rect>';
      out += '<rect class="bar-b" x="' + (x0 + bw * 0.12 + w + 2) + '" y="' + (P.t + h - hb) + '" width="' + w + '" height="' + hb + '"><title>' + esc(opts.bLabel || '') + ' ' + U.fmtAg(it.b || 0) + '</title></rect>';
      out += '<text class="axis" x="' + (x0 + bw / 2) + '" y="' + (H - 10) + '" text-anchor="middle">' + esc(it.label) + '</text>';
    });
    out += '</svg><div class="legend"><span class="lg bar-a">' + esc(opts.aLabel || '') + '</span><span class="lg bar-b">' + esc(opts.bLabel || '') + '</span></div>';
    return out;
  }

  /** פס התקדמות עם סימון "היכן היינו אמורים להיות" */
  function pace(used, elapsed) {
    var u = Math.min(1.2, used), e = Math.min(1, elapsed);
    return '<div class="pace"><div class="pace-fill ' + (used >= 1 ? 'over' : used > elapsed + 0.15 ? 'fast' : '') + '" style="width:' + Math.min(100, u * 100) + '%"></div>' +
      '<div class="pace-mark" style="right:' + (e * 100) + '%" title="הימים שעברו"></div></div>';
  }

  return { line: line, bars: bars, pace: pace, short: short };
})();
