/*
 * importers.js — קריאת קובצי בנק וכרטיסי אשראי: CSV (UTF-8 או Windows-1255), Excel ‏(.xlsx), וגם "xls" שהוא בעצם טבלת HTML
 * (נפוץ בבנקים בישראל). בלי ספריות חיצוניות. מיפוי עמודות, זיהוי כפילויות, וזיהוי חיוב מרוכז של כרטיס בדף הבנק.
 * לא מבקשים סיסמת בנק ולא שומרים מספרי חשבון/כרטיס מלאים (נשארות 4 ספרות אחרונות בלבד).
 */
var IMPORT = (function () {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var U = isNode ? require('./util.js') : globalThis.U;
  var CALC = isNode ? require('./calc.js') : globalThis.CALC;
  var INS = isNode ? require('./insights.js') : globalThis.INSIGHTS;

  // גבולות — הודעה ברורה במקום קריסה או תקיעה של הדפדפן
  var LIMITS = { fileBytes: 5 * 1024 * 1024, rows: 20000, zipEntries: 200, entryBytes: 30 * 1024 * 1024, totalBytes: 60 * 1024 * 1024 };
  function limitErr(msg) { var e = new Error(msg); e.limit = true; return e; }
  function mb(n) { return Math.round(n / 1024 / 1024) + ' MB'; }

  // ---------------- פענוח טקסט ----------------
  function decodeText(buf) {
    var bytes = new Uint8Array(buf);
    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return new TextDecoder('utf-8').decode(bytes.subarray(3));
    var utf = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    var bad = (utf.match(/\uFFFD/g) || []).length;
    if (bad > 2) { try { return new TextDecoder('windows-1255').decode(bytes); } catch (e) { /* */ } }
    return utf;
  }

  function parseCSV(text) {
    var first = text.split(/\r?\n/).slice(0, 5).join('\n');
    var delim = [',', ';', '\t'].map(function (d) { return [d, first.split(d).length]; }).sort(function (a, b) { return b[1] - a[1]; })[0][0];
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') {
          var nx = text[i + 1];
          if (nx === '"') { cell += '"'; i++; }
          // מרכאה שלא אחריה מפריד/סוף שורה היא חלק מהטקסט (נפוץ בבנקים: "חברה בע" חיוב")
          else if (nx === undefined || nx === delim || nx === '\n' || nx === '\r') q = false;
          else cell += '"';
        }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.map(function (r) { return r.map(function (c) { return c.trim(); }); }).filter(function (r) { return r.some(Boolean); });
  }

  function parseHTMLTable(text) {
    var rows = [];
    var trs = text.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    trs.forEach(function (tr) {
      var cells = (tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(function (td) {
        return td.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); }).replace(/\s+/g, ' ').trim();
      });
      if (cells.some(Boolean)) rows.push(cells);
    });
    return rows;
  }

  // ---------------- xlsx (zip + XML) ----------------
  /** פתיחת דחיסה עם תקרה: עוצרים ברגע שהפלט עובר את הגבול (הגנה מ"פצצת zip") */
  function inflateRaw(bytes, cap) {
    var ds = new DecompressionStream('deflate-raw');
    var reader = new Blob([bytes]).stream().pipeThrough(ds).getReader(), chunks = [], total = 0;
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) {
          var out = new Uint8Array(total), o = 0;
          chunks.forEach(function (c) { out.set(c, o); o += c.length; });
          return out;
        }
        total += r.value.length;
        if (total > cap) { try { reader.cancel(); } catch (e) { /* */ } throw limitErr('הקובץ גדול מדי אחרי פתיחה (מעל ' + mb(cap) + '). ייצא תקופה קצרה יותר.'); }
        chunks.push(r.value);
        return pump();
      });
    }
    return pump();
  }
  function readZip(buf) {
    var b = new Uint8Array(buf), dv = new DataView(buf), eocd = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('הקובץ אינו xlsx תקין');
    var n = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true), files = {}, declared = 0;
    if (n > LIMITS.zipEntries) throw limitErr('קובץ ה־xlsx מכיל יותר מדי חלקים (' + n + ')');
    for (var k = 0; k < n; k++) {
      if (off + 46 > b.length || dv.getUint32(off, true) !== 0x02014b50) throw new Error('הקובץ אינו xlsx תקין');
      var usize = dv.getUint32(off + 24, true);
      declared += usize;
      if (usize > LIMITS.entryBytes || declared > LIMITS.totalBytes) throw limitErr('קובץ ה־xlsx גדול מדי אחרי פתיחה (מעל ' + mb(LIMITS.entryBytes) + '). ייצא תקופה קצרה יותר.');
      var method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), nlen = dv.getUint16(off + 28, true),
        elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), loff = dv.getUint32(off + 42, true);
      var name = new TextDecoder().decode(b.subarray(off + 46, off + 46 + nlen));
      var lnlen = dv.getUint16(loff + 26, true), lelen = dv.getUint16(loff + 28, true), start = loff + 30 + lnlen + lelen;
      if (start + csize > b.length) throw new Error('הקובץ אינו xlsx תקין');
      files[name] = { method: method, data: b.subarray(start, start + csize) };
      off += 46 + nlen + elen + clen;
    }
    return files;
  }
  function unxml(s) { return s.replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); }).replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(+d); }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
  function colIndex(ref) { var m = ref.match(/^[A-Z]+/)[0], n = 0; for (var i = 0; i < m.length; i++) n = n * 26 + (m.charCodeAt(i) - 64); return n - 1; }
  function parseXLSX(buf) {
    var files = readZip(buf);
    function text(name) {
      var f = files[name]; if (!f) return Promise.resolve(null);
      if (f.method !== 8 && f.method !== 0) return Promise.reject(new Error('שיטת דחיסה לא נתמכת'));
      return (f.method === 8 ? inflateRaw(f.data, LIMITS.entryBytes) : Promise.resolve(f.data)).then(function (u) { return new TextDecoder().decode(u); });
    }
    var sheetName = Object.keys(files).filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); }).sort()[0];
    if (!sheetName) throw new Error('לא נמצא גיליון בקובץ');
    return Promise.all([text('xl/sharedStrings.xml'), text(sheetName)]).then(function (res) {
      var ss = [];
      if (res[0]) (res[0].match(/<si>[\s\S]*?<\/si>/g) || []).forEach(function (si) {
        ss.push(unxml((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(function (t) { return t.replace(/<[^>]+>/g, ''); }).join('')));
      });
      var rows = [];
      (res[1].match(/<row[\s\S]*?<\/row>/g) || []).forEach(function (r) {
        var row = [];
        (r.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []).forEach(function (c) {
          var ref = (c.match(/ r="([A-Z]+\d+)"/) || [])[1], t = (c.match(/ t="(\w+)"/) || [])[1];
          var v = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1], is = (c.match(/<is>[\s\S]*?<\/is>/) || [])[0];
          var val = t === 's' ? ss[+v] : t === 'inlineStr' ? unxml((is || '').replace(/<[^>]+>/g, '')) : v != null ? unxml(v) : '';
          var idx = ref ? colIndex(ref) : row.length;
          while (row.length < idx) row.push('');
          row[idx] = val == null ? '' : String(val).trim();
        });
        if (row.some(Boolean)) rows.push(row);
      });
      return rows;
    });
  }

  /** קובץ → שורות. buf: ArrayBuffer, name: שם הקובץ */
  function parseFile(buf, name) {
    if (buf.byteLength > LIMITS.fileBytes) return Promise.reject(limitErr('הקובץ גדול מדי (' + mb(buf.byteLength) + '). המקסימום ' + mb(LIMITS.fileBytes) + ' — ייצא מהבנק תקופה קצרה יותר.'));
    return Promise.resolve().then(function () { return parseFileInner(buf, name); }).then(function (rows) {
      if (rows.length > LIMITS.rows + 50) throw limitErr('יותר מדי שורות בקובץ (' + rows.length + '). המקסימום ' + LIMITS.rows + ' — ייצא תקופה קצרה יותר.');
      return rows;
    });
  }
  function parseFileInner(buf, name) {
    var b = new Uint8Array(buf);
    if (b[0] === 0x50 && b[1] === 0x4B) return parseXLSX(buf);
    if (b[0] === 0xD0 && b[1] === 0xCF) return Promise.reject(new Error('קובץ Excel ישן (.xls) לא נתמך. פתח אותו ב־Excel ושמור כ־.xlsx או כ־CSV.'));
    var text = decodeText(buf);
    if (/^\s*</.test(text) && /<table/i.test(text)) return Promise.resolve(parseHTMLTable(text));
    return Promise.resolve(parseCSV(text));
  }

  // ---------------- זיהוי כותרות ועמודות ----------------
  function parseDateCell(v) {
    if (v == null || v === '') return null;
    var s = String(v).trim();
    if (/^\d{4,5}(\.\d+)?$/.test(s) && +s > 20000 && +s < 80000) { // תאריך סידורי של Excel
      var d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000);
      return d.getUTCFullYear() + '-' + U.pad(d.getUTCMonth() + 1) + '-' + U.pad(d.getUTCDate());
    }
    var x = U.parseUserDate(s);
    if (!x) return null;
    var y = +x.slice(0, 4), m = +x.slice(5, 7), dd = +x.slice(8, 10);
    if (m < 1 || m > 12 || dd < 1 || dd > 31 || y < 2000 || y > 2100) return null;
    return x;
  }
  function parseAmountCell(v) {
    if (v == null) return null;
    var s = String(v).replace(/[₪$€\s\u200f\u200e]/g, '').replace(/ש"ח|שח|ils|nis/gi, '');
    if (!s) return null;
    var neg = false;
    if (/^-/.test(s) || /-$/.test(s)) { neg = true; s = s.replace(/-/g, ''); }
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/,/g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    var ag = U.toAg(s);
    return neg ? -ag : ag;
  }

  var KEYS = {
    date: [/תאריך\s*(ה)?עסקה/, /תאריך\s*(ה)?רכישה/, /תאריך\s*(ה)?פעולה/, /^תאריך$/, /תאריך/, /date/i],
    chargeDate: [/תאריך\s*חיוב/, /מועד\s*חיוב/],
    desc: [/שם\s*בית\s*(ה)?עסק/, /בית\s*(ה)?עסק/, /תיאור/, /פרטים/, /הפעולה/, /פירוט/, /description/i, /merchant/i],
    amount: [/סכום\s*(ה)?חיוב/, /סכום\s*בש"?ח/, /^סכום$/, /סכום/, /amount/i],
    debit: [/^חובה$/, /בחובה/, /חובה/, /משיכה/, /debit/i],
    credit: [/^זכות$/, /בזכות/, /זכות/, /הפקדה/, /credit/i]
  };
  function guessHeaderRow(rows) {
    var best = 0, bestScore = -1;
    for (var i = 0; i < Math.min(rows.length, 25); i++) {
      var r = rows[i], score = 0;
      r.forEach(function (c) { Object.keys(KEYS).forEach(function (k) { if (KEYS[k].some(function (rx) { return rx.test(c); })) score++; }); });
      var next = rows[i + 1] || [];
      if (next.some(function (c) { return parseDateCell(c); })) score += 2;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    return best;
  }
  function guessMapping(header) {
    var used = {}, m = {};
    ['chargeDate', 'date', 'desc', 'amount', 'debit', 'credit'].forEach(function (k) {
      for (var p = 0; p < KEYS[k].length && m[k] == null; p++) {
        for (var i = 0; i < header.length; i++) {
          if (used[i]) continue;
          if (k === 'date' && /חיוב|ערך/.test(header[i]) && header.some(function (h, j) { return j !== i && /תאריך/.test(h) && !/חיוב|ערך/.test(h); })) continue;
          if (KEYS[k][p].test(header[i] || '')) { m[k] = i; used[i] = 1; break; }
        }
      }
    });
    if (m.amount != null && (m.debit != null || m.credit != null) && /יתרה/.test(header[m.amount] || '')) delete m.amount;
    // עמודה אחת "זכות/חובה" עם סימן (+ זכות, − חובה) היא סכום, לא עמודת חובה
    ['debit', 'credit'].forEach(function (k) {
      var hd = m[k] != null ? header[m[k]] || '' : '';
      if (hd && /זכות/.test(hd) && /חובה/.test(hd)) {
        var other = k === 'debit' ? 'credit' : 'debit';
        if (m.amount == null && m[other] == null) m.amount = m[k];
        delete m[k];
      }
    });
    return m;
  }

  /**
   * שורות גולמיות → תנועות מנורמלות.
   * opts.source: 'bank' (סכום חיובי = זכות/הכנסה, שלילי = חובה) או 'card' (סכום חיובי = הוצאה). opts.flip הופך סימן.
   */
  function normalize(rows, headerIdx, map, opts) {
    var out = [], skipped = 0;
    for (var i = headerIdx + 1; i < rows.length; i++) {
      var r = rows[i], date = parseDateCell(r[map.date]);
      if (!date) { skipped++; continue; }
      var signed = null;
      if (map.debit != null || map.credit != null) {
        var d = map.debit != null ? parseAmountCell(r[map.debit]) : null, c = map.credit != null ? parseAmountCell(r[map.credit]) : null;
        if (d) signed = -Math.abs(d); else if (c) signed = Math.abs(c);
      } else if (map.amount != null) {
        var a = parseAmountCell(r[map.amount]);
        if (a != null) signed = opts.source === 'card' ? -a : a;
      }
      if (!signed) { skipped++; continue; }
      if (opts.flip) signed = -signed;
      var desc = INS.maskNumbers(String(r[map.desc] || '').trim()).slice(0, 120);
      out.push({ line: i + 1, date: date, chargeDate: map.chargeDate != null ? parseDateCell(r[map.chargeDate]) : null, description: desc,
        amount: Math.abs(signed), type: signed < 0 ? 'expense' : 'income' });
    }
    return { rows: out, skipped: skipped };
  }

  // ---------------- ניתוח מול הנתונים הקיימים ----------------
  var CARD_RX = /ישראכרט|isracard|כאל|כ\.א\.ל|cal\b|ויזה|visa|מקס|max\b|לאומי\s*קארד|אמריקן|אמקס|amex|דיינרס|diners|כרטיס\s*אשראי|כ\.?אשראי|מסטרקארד|mastercard/i;

  var INTERNAL_RX = /לח\.\s*נוסף|לחשבון\s*נוסף|בין\s*חשבונות|העברה\s*עצמית/;
  var NON_LIVING_RX = /ני"?ע|ניירות\s*ערך|הקמת\s*הלוואה|ע\.\s*אשראי\s*ובטחונות|פיקדון|פקדון/;

  // שיוך חיוב מרוכז בדף הבנק לכרטיס הנכון: קודם לפי 4 ספרות ששמורות בשם הכרטיס, אחר כך לפי שם החברה. אם לא חד־משמעי — לא משייכים.
  var ISSUER_RX = [/ישראכרט|isracard/i, /כאל|כ\.א\.ל|cal\b/i, /מקס|max\b/i, /אמריקן|אמקס|amex/i, /דיינרס|diners/i, /לאומי\s*קארד/i, /ויזה|visa/i, /מאסטר|מסטר|mastercard/i];
  function matchCard(desc, cards) {
    if (!cards || !cards.length) return null;
    var nums = String(desc).match(/\d{4}(?!\d)/g) || [];
    var byNum = cards.filter(function (c) { return (String(c.name || '').match(/\d{4}/g) || []).some(function (n) { return nums.indexOf(n) >= 0; }); });
    if (byNum.length === 1) return byNum[0].id;
    if (byNum.length > 1) return null;
    var iss = ISSUER_RX.filter(function (rx) { return rx.test(desc); });
    if (!iss.length) return null;
    var byIss = cards.filter(function (c) { return iss.some(function (rx) { return rx.test(c.name || ''); }); });
    return byIss.length === 1 ? byIss[0].id : null;
  }

  function hashRef(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return 'imp-' + h.toString(16); }

  /**
   * opts: {accountId, source:'bank'|'card', cardAccountId?, today}
   * לכל שורה: כפילות מול קיים, חיוב מרוכז של כרטיס (בקובץ בנק), הצעת קטגוריה, וברירת מחדל לכלול/לא.
   */
  function analyze(norm, data, opts) {
    var txs = CALC.live(data.transactions), refs = {}, seen = {};
    txs.forEach(function (t) { if (t.importRef) refs[t.importRef] = t; });
    var accs = CALC.byId(CALC.live(data.accounts));
    return norm.map(function (r) {
      var base = r.date + '|' + r.amount + '|' + INS.normalizeMerchant(r.description) + '|' + opts.accountId;
      seen[base] = (seen[base] || 0) + 1;
      var ref = hashRef(base + '|' + seen[base]);
      var x = { line: r.line, date: r.date, description: r.description, amount: r.amount, type: r.type, importRef: ref, include: true, flags: [] };
      // כפילות: אותו מזהה ייבוא, או אותו סכום באותו חשבון בהפרש של עד 3 ימים
      var dup = refs[ref] || CALC.matchImport({ date: r.date, amount: U.fromAg(r.amount) }, txs, opts.accountId)[0];
      if (dup) { x.duplicateOf = dup; x.include = false; x.flags.push('dup'); return x; }
      // חיוב מרוכז של כרטיס אשראי בדף הבנק → העברה לכרטיס, לא הוצאה (כדי לא לספור פעמיים)
      if (opts.source === 'bank' && r.type === 'expense' && CARD_RX.test(r.description)) {
        x.cardAggregate = true; x.flags.push('card');
        var cards = opts.cardAccounts || (opts.cardAccountId ? [{ id: opts.cardAccountId, name: '' }] : []);
        x.toAccountId = matchCard(r.description, cards) || (cards.length === 1 && opts.cardAccountId ? opts.cardAccountId : null);
        if (x.toAccountId && accs[x.toAccountId]) {
          var a = accs[x.toAccountId], day = +a.billingDay || +r.date.slice(8, 10);
          var to = r.date, from = U.addMonths(r.date, -1, day);
          var sum = 0;
          txs.forEach(function (t) { if (t.accountId === a.id && t.type === 'expense' && t.status === 'done' && t.date >= U.addDays(from, -3) && t.date < to) sum += U.toAg(t.amount); });
          x.cardCheck = { cardSum: sum, diff: r.amount - sum, matches: sum > 0 && Math.abs(r.amount - sum) <= Math.max(100, r.amount * 0.01) };
        }
        // בלי חשבון כרטיס (רק דף בנק): החיוב הוא ההוצאה האמיתית שיצאה מהעו״ש — נרשם כהוצאה, כדי שהתחזית לא תפספס אותו
        if (!x.toAccountId) { x.cardAsExpense = true; var cs = INS.suggestCategory(r.description, data); if (cs) { x.categoryId = cs.categoryId; x.catSource = cs.source; } }
      } else {
        // השקעות והלוואות (קנייה/מכירה של ני"ע, הקמת הלוואה) — תנועות כסף אמיתיות, אבל לא הוצאה/הכנסה של משק הבית: לא נכנסות לממוצעים ולתחזית
        if (NON_LIVING_RX.test(r.description)) { x.excludeStats = true; x.flags.push('nonliving'); }
        // העברה בין חשבונות של אותו משק בית (לפי ניסוח הבנק) — כסף שעובר, לא הכנסה/הוצאה רגילה בממוצעים
        else if (INTERNAL_RX.test(r.description)) { x.excludeStats = true; x.flags.push('internal'); }
        var sug = INS.suggestCategory(r.description, data);
        if (sug) { x.categoryId = sug.categoryId; x.subcategory = sug.subcategory; x.essential = sug.essential; x.catSource = sug.source; }
        else x.flags.push('nocat');
      }
      return x;
    });
  }

  /**
   * דוח הייבוא האחרון מתוך הנתונים עצמם: כל התנועות המיובאות שנוצרו עד 30 דקות לפני האחרונה שבהן.
   * {count, from, to, income, expense, transfers, excluded, createdAt, ids}
   */
  function lastBatch(data) {
    var imp = CALC.live(data.transactions).filter(function (t) { return t.importRef && t.createdAt; });
    if (!imp.length) return null;
    var latest = imp.reduce(function (m, t) { return t.createdAt > m ? t.createdAt : m; }, '');
    var cut = new Date(new Date(latest).getTime() - 30 * 60000).toISOString();
    var b = imp.filter(function (t) { return t.createdAt >= cut; });
    var out = { count: b.length, from: null, to: null, income: 0, expense: 0, transfers: 0, transferSum: 0, excluded: 0, createdAt: latest, ids: b.map(function (t) { return t.id; }) };
    b.forEach(function (t) {
      if (!out.from || t.date < out.from) out.from = t.date; if (!out.to || t.date > out.to) out.to = t.date;
      var ag = U.toAg(t.amount);
      if (t.type === 'income') out.income += ag; else if (t.type === 'expense') out.expense += ag; else if (t.type === 'transfer') { out.transfers++; out.transferSum += ag; }
      if (t.excludeStats) out.excluded++;
    });
    return out;
  }

  /** שורות מנותחות (מסומנות לכלול) → רשומות תנועה */
  function buildTransactions(analyzed, opts) {
    return analyzed.filter(function (x) { return x.include; }).map(function (x) {
      var t = { date: x.date, time: '00:00', amount: U.fromAg(x.amount), accountId: opts.accountId, description: x.description, status: 'done', importRef: x.importRef,
        tags: opts.tag ? [opts.tag] : [] };
      if (x.cardAggregate && x.toAccountId) { t.type = 'transfer'; t.toAccountId = x.toAccountId; t.description = x.description || 'חיוב כרטיס אשראי'; }
      else { t.type = x.type; t.categoryId = x.categoryId || null; t.subcategory = x.subcategory || null; t.essential = !!x.essential; if (x.excludeStats) t.excludeStats = true; }
      return t;
    });
  }

  return {
    decodeText: decodeText, parseCSV: parseCSV, parseHTMLTable: parseHTMLTable, parseXLSX: parseXLSX, parseFile: parseFile,
    parseDateCell: parseDateCell, parseAmountCell: parseAmountCell, guessHeaderRow: guessHeaderRow, guessMapping: guessMapping,
    normalize: normalize, analyze: analyze, buildTransactions: buildTransactions, lastBatch: lastBatch, CARD_RX: CARD_RX, matchCard: matchCard, LIMITS: LIMITS
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = IMPORT;
