/*
 * icons.js — אייקוני קו (SVG), עובי 1.8, קצוות מעוגלים. בלי אימוג׳י בממשק.
 * Icons.svg(name, {size, cls}) מחזיר מחרוזת SVG. Icons.forCategory(cat) — אייקון וגוון רך לקטגוריה
 * (לפי האימוג׳י או השם שנשמרו בה; הנתונים עצמם לא משתנים).
 */
var Icons = (function () {
  'use strict';
  var P = {
    home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v10.5h13V9"/><path d="M10 19.5v-5h4v5"/>',
    list: '<path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11"/><circle cx="4.75" cy="6.5" r=".9"/><circle cx="4.75" cy="12" r=".9"/><circle cx="4.75" cy="17.5" r=".9"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    path: '<path d="M4 18c3.5 0 4-6 8-6s4.5-6 8-6"/><circle cx="4" cy="18" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="20" cy="6" r="1.6"/>',
    more: '<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>',
    wallet: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v2.5"/><rect x="4" y="7.5" width="16" height="11.5" rx="2.5"/><path d="M15.5 13.25h2"/>',
    card: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 15h3"/>',
    food: '<path d="M3.5 5h2.2l2 10h10l2-7H7"/><circle cx="9.5" cy="19" r="1.3"/><circle cx="16.5" cy="19" r="1.3"/>',
    house: '<path d="M4 11 12 4.5 20 11"/><path d="M6 9.5V19.5h12V9.5"/><rect x="10" y="13" width="4" height="6.5"/>',
    bills: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z"/>',
    transport: '<rect x="4.5" y="4" width="15" height="13" rx="3"/><path d="M4.5 11.5h15M8 20l1-3M16 20l-1-3"/><circle cx="8.5" cy="14.3" r=".8"/><circle cx="15.5" cy="14.3" r=".8"/>',
    kids: '<circle cx="12" cy="7" r="3"/><path d="M6.5 20.5v-3a5.5 5.5 0 0 1 11 0v3"/><path d="M10.5 6.5h.01M13.5 6.5h.01"/>',
    health: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10Z"/><path d="M12 10.5v4M10 12.5h4"/>',
    shabbat: '<path d="M8 10.5h3v9.5H8zM13 10.5h3v9.5h-3z"/><path d="M9.5 7.8c-.9-.7-.9-1.9 0-3.3.9 1.4.9 2.6 0 3.3ZM14.5 7.8c-.9-.7-.9-1.9 0-3.3.9 1.4.9 2.6 0 3.3Z"/><path d="M5.5 20h13"/>',
    clothing: '<path d="M9 4 4 6.5l1.8 4L8 9.8V20h8V9.8l2.2.7 1.8-4L15 4c-.5 1.4-1.6 2.2-3 2.2S9.5 5.4 9 4Z"/>',
    phone: '<rect x="7" y="2.75" width="10" height="18.5" rx="2.5"/><path d="M11 18h2"/>',
    gift: '<rect x="4" y="9" width="16" height="4" rx="1"/><path d="M5.5 13v7h13v-7M12 9v11"/><path d="M12 9c-1.5-3-5-3.5-5-1.2C7 9 9 9 12 9Zm0 0c1.5-3 5-3.5 5-1.2C17 9 15 9 12 9Z"/>',
    charity: '<path d="M3.5 14.5h3l4 2.2c.8.4 1.8.2 2.3-.5l.3-.4-3.3-1.6"/><path d="M6.5 13v7l5 1.5 8-3.5c.7-.3 1-1.1.6-1.8-.3-.6-1-.9-1.7-.6l-4.4 1.8"/><path d="M15.5 4.5c-1-1-2.5-.6-2.7.6-.2 1.3 1.3 2.4 2.7 3.4 1.4-1 2.9-2.1 2.7-3.4-.2-1.2-1.7-1.6-2.7-.6Z"/>',
    bank: '<path d="M3.5 9.5 12 4.5l8.5 5"/><path d="M5.5 10v7M9.8 10v7M14.2 10v7M18.5 10v7M3.5 19.5h17"/>',
    appliance: '<path d="M9 3.5v4M15 3.5v4"/><path d="M6.5 7.5h11v3a5.5 5.5 0 0 1-11 0z"/><path d="M12 16v4.5"/>',
    box: '<path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4z"/><path d="M3.5 7.5 12 11.5l8.5-4M12 11.5v9"/>',
    salary: '<rect x="3.5" y="7" width="17" height="12" rx="2.5"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17"/>',
    income: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>',
    savings: '<path d="M5 11.5C5 8 8 6 12 6s7.5 2 7.5 5.5c0 2-1 3.4-2.5 4.3V19h-2.5v-1.6a10 10 0 0 1-5 0V19H7v-3.2A5 5 0 0 1 5 11.5Z"/><path d="M5 11H3.5M10.5 6.2c.3-1.6 1.6-2.7 3.2-2.7"/><circle cx="15.5" cy="10.5" r=".8"/>',
    bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    sync: '<path d="M19.5 9A8 8 0 0 0 5 7.5M4.5 15A8 8 0 0 0 19 16.5"/><path d="M5 3.5v4h4M19 20.5v-4h-4"/>',
    check: '<path d="M5 12.5 10 17.5 19.5 7"/>',
    cloudOff: '<path d="M7.5 18.5h9.5a3.5 3.5 0 0 0 1-6.85A6 6 0 0 0 8 9M6.5 11A4 4 0 0 0 7.5 18.5"/><path d="M3.5 3.5l17 17"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
    filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
    back: '<path d="m9 5 7 7-7 7"/>',
    chevron: '<path d="m15 5-7 7 7 7"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/>',
    alert: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.2v.2"/>',
    transfer: '<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>',
    repeat: '<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19l-3-3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5l3 3"/>',
    upload: '<path d="M12 15V4.5M7.5 9 12 4.5 16.5 9"/><path d="M4.5 15v4.5h15V15"/>',
    refund: '<path d="M9 14 4.5 9.5 9 5"/><path d="M4.5 9.5H15a4.5 4.5 0 0 1 0 9h-3"/>',
    flag: '<path d="M5.5 21V4M5.5 4.5h11l-2 4 2 4h-11"/>'
  };
  // קטגוריה → אייקון: לפי האימוג׳י שנשמר, ואם אין — לפי מילים בשם
  var BY_EMOJI = { '🛒': 'food', '🏠': 'house', '💡': 'bills', '🚌': 'transport', '🚗': 'transport', '🧒': 'kids', '🩺': 'health', '👕': 'clothing', '📱': 'phone',
    '🕯️': 'shabbat', '🕯': 'shabbat', '🎁': 'gift', '💝': 'charity', '🏦': 'bank', '🔌': 'appliance', '📦': 'box', '💼': 'salary', '➕': 'income', '💳': 'card', '🐷': 'savings' };
  var BY_WORD = [[/מזון|סופר|אוכל|מכולת/, 'food'], [/דיור|שכר דירה|משכנת|דירה/, 'house'], [/חשבון|חשמל|מים|גז/, 'bills'], [/תחבור|רכב|דלק|נסיע/, 'transport'],
    [/ילד|חינוך|גן|בית ספר|ת"ת/, 'kids'], [/בריאות|רופא|תרופ/, 'health'], [/שבת|חג/, 'shabbat'], [/ביגוד|הנעלה|בגד/, 'clothing'], [/תקשורת|סלולר|מנוי|אינטרנט/, 'phone'],
    [/מתנ|שמח/, 'gift'], [/צדקה|מעשר/, 'charity'], [/ריבית|עמל|בנק/, 'bank'], [/מכשיר|ריהוט|רהיט/, 'appliance'], [/משכורת|שכר/, 'salary'], [/חיסכון|קופ/, 'savings'], [/הכנסה/, 'income']];
  var HUES = ['green', 'amber', 'sand', 'teal', 'clay', 'olive']; // עד שישה גוונים רכים, חוזרים
  function key(cat) {
    if (!cat) return 'box';
    var e = String(cat.icon || '').trim();
    if (BY_EMOJI[e]) return BY_EMOJI[e];
    for (var i = 0; i < BY_WORD.length; i++) if (BY_WORD[i][0].test(cat.name || '')) return BY_WORD[i][1];
    return cat.kind === 'income' ? 'income' : 'box';
  }
  function hue(cat) {
    if (!cat) return HUES[0];
    var s = String(cat.id || cat.name || ''), n = 0;
    for (var i = 0; i < s.length; i++) n = (n * 31 + s.charCodeAt(i)) >>> 0;
    return HUES[(cat.order != null ? cat.order : n) % HUES.length];
  }
  function svg(name, o) {
    o = o || {};
    var s = o.size || 22;
    return '<svg class="ico' + (o.cls ? ' ' + o.cls : '') + '" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (P[name] || P.box) + '</svg>';
  }
  function forCategory(cat, o) { return '<span class="cat-ico hue-' + hue(cat) + '">' + svg(key(cat), o) + '</span>'; }
  return { svg: svg, forCategory: forCategory, key: key, hue: hue, names: Object.keys(P) };
})();
if (typeof module !== 'undefined') module.exports = Icons;
