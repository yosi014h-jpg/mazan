/*
 * בדיקות הקשחה לקוד השרת האמיתי (Sheets.gs) מול גיליון מדומה:
 * אימות לפני כל עבודה, אימות JWT אמיתי עם מפתחות בדיקה, הגבלת קצב, שער מיגרציה,
 * כשל באמצע כתיבה, מחיקה = ארכיון + ניקוי, ועומס של 20,000 תנועות ו־100,000 שורות יומן.
 * הרצה: node tests/gas-hardening.test.js
 */
'use strict';
var crypto = require('crypto');
var G = require('./fake-gas.js');
var n = 0, bad = 0;
function t(name, fn) { try { fn(); n++; console.log('✓ ' + name); } catch (e) { bad++; console.log('✗ ' + name + '\n    ' + e.stack); } }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ': ציפיתי ' + JSON.stringify(b) + ', קיבלתי ' + JSON.stringify(a)); }
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); }

function setup(opts) {
  var srv = G.createGasServer(Object.assign({ ownerEmail: 'dani@x.com' }, opts || {}));
  var r = srv.post({ action: 'createHousehold', idToken: tok('dani@x.com', opts), name: 'בית' });
  ok(r.ok, JSON.stringify(r));
  srv.hid = r.household.householdId;
  srv.post({ action: 'push', idToken: tok('dani@x.com', opts), householdId: srv.hid, ops: [
    { opId: 'seed-acc-0001', entity: 'accounts', baseVersion: 0, record: { id: 'acc-0000000001', name: 'עו״ש', type: 'checking' } },
    { opId: 'seed-cat-0001', entity: 'categories', baseVersion: 0, record: { id: 'cat-0000000001', name: 'מזון', kind: 'expense' } }] });
  return srv;
}
function tok(email, opts) { return opts && opts.jwks ? signed({ email: email }) : 'test:' + email; }
function txRec(id, extra) { return Object.assign({ id: id, date: '2026-12-01', time: '10:00', type: 'expense', amount: 10, accountId: 'acc-0000000001', categoryId: 'cat-0000000001', status: 'done' }, extra || {}); }

// ---------------------------------------------------------------------------
// מפתחות בדיקה לאימות JWT אמיתי
// ---------------------------------------------------------------------------
var KP = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
var JWK = Object.assign(KP.publicKey.export({ format: 'jwk' }), { kid: 'test-kid-1', alg: 'RS256', use: 'sig' });
var JWKS = { keys: [JWK] }, CLIENT = '1234-test.apps.googleusercontent.com';
function b64u(o) { return Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url'); }
function signed(p, o) {
  o = o || {};
  var now = Math.floor(Date.now() / 1000);
  var header = Object.assign({ alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' }, o.header || {});
  var payload = Object.assign({ iss: 'https://accounts.google.com', aud: CLIENT, sub: '1', email_verified: true, iat: now, exp: now + 3600, name: 'בודק' }, p);
  var data = b64u(header) + '.' + b64u(payload);
  var sig = o.badSig ? Buffer.alloc(256, 7) : crypto.sign('RSA-SHA256', Buffer.from(data), (o.key || KP.privateKey));
  return data + '.' + (o.noSig ? '' : sig.toString('base64url'));
}

t('בקשה בלי אסימון תקף: 401 בלי מנעול ובלי לגעת בגיליון', function () {
  var S = setup();
  S.resetStats();
  ['', 'garbage', 'test-not-a-token', 'a.b.c'].forEach(function (bt) {
    var r = S.post({ action: 'pull', idToken: bt, householdId: S.hid });
    eq(r.code, 401, 'קוד');
  });
  eq([S.counters.locks, S.counters.sheetOpens, S.stats.readCalls], [0, 0, 0], 'מנעולים / פתיחת גיליונות / קריאות');
  eq(S.backups.length, 0, 'שום גיבוי לא הופעל');
});

t('הצפה של ניסיונות כושלים: אחרי הסף — דחייה מיידית לדקה (429)', function () {
  var S = setup();
  for (var i = 0; i < 305; i++) S.post({ action: 'pull', idToken: 'bad-' + i, householdId: S.hid });
  var r = S.post({ action: 'pull', idToken: 'bad-x', householdId: S.hid });
  eq(r.code, 429);
});

t('בזמן הצפה: משתמש שכבר אומת ממשיך לעבוד, אסימון חדש נדחה זמנית', function () {
  var S = setup({ jwks: JWKS, clientId: CLIENT });
  var tok = signed({ email: 'dani@x.com' });
  eq(S.post({ action: 'pull', idToken: tok, householdId: S.hid }).ok, true, 'לפני ההצפה');
  for (var i = 0; i < 305; i++) S.post({ action: 'pull', idToken: 'bad-' + i + '-xxxxxxxxxxxxxxxxxxxx', householdId: S.hid });
  eq(S.post({ action: 'pull', idToken: tok, householdId: S.hid }).ok, true, 'אסימון מאומת במטמון עובר');
  eq(S.post({ action: 'pull', idToken: signed({ email: 'dani@x.com', iat: Math.floor(Date.now() / 1000) - 5 }), householdId: S.hid }).code, 429, 'אסימון חדש נדחה');
});

t('הגבלת קצב למשתמש מאומת: 120 בקשות בדקה, ה־121 נדחית', function () {
  var S = setup();
  S.clearCache();
  var last;
  for (var i = 0; i < 121; i++) last = S.post({ action: 'ping', idToken: 'test:dani@x.com', householdId: S.hid });
  eq(last.code, 429); eq(last.errorCode, 'rate');
});

t('אימות JWT אמיתי (RS256) מול מפתחות בדיקה: תקין עובר, כל זיוף נדחה, JWKS נטען פעם אחת', function () {
  var S = setup({ jwks: JWKS, clientId: CLIENT });
  ok(S.hid, 'הבעלים פתח משק בית עם אסימון חתום');
  var good = S.post({ action: 'pull', idToken: signed({ email: 'dani@x.com' }), householdId: S.hid });
  eq(good.ok, true);
  var other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  var cases = {
    'חתימה שגויה': signed({ email: 'dani@x.com' }, { badSig: true }),
    'נחתם במפתח אחר': signed({ email: 'dani@x.com' }, { key: other.privateKey }),
    'aud של אפליקציה אחרת': signed({ email: 'dani@x.com', aud: 'evil.apps.googleusercontent.com' }),
    'פג תוקף': signed({ email: 'dani@x.com', exp: Math.floor(Date.now() / 1000) - 3600 }),
    'מייל לא מאומת': signed({ email: 'dani@x.com', email_verified: false }),
    'מנפיק זר': signed({ email: 'dani@x.com', iss: 'https://evil.example' }),
    'alg=none': b64u({ alg: 'none', kid: 'test-kid-1' }) + '.' + b64u({ iss: 'https://accounts.google.com', aud: CLIENT, email: 'dani@x.com', email_verified: true, exp: 9999999999 }) + '.',
    'אסימון פיתוח "test:" (קיים רק בשרת המקומי)': 'test:dani@x.com-padding-padding',
    'kid לא מוכר': signed({ email: 'dani@x.com' }, { header: { kid: 'nope' } }),
    'מייל שונה בגוף בלי חתימה מחדש': (function () { var s = signed({ email: 'ruti@x.com' }).split('.'); s[1] = b64u(Object.assign(JSON.parse(Buffer.from(s[1], 'base64url')), { email: 'dani@x.com' })); return s.join('.'); })()
  };
  Object.keys(cases).forEach(function (k) {
    var r = S.post({ action: 'pull', idToken: cases[k], householdId: S.hid });
    eq(r.code, 401, k);
  });
  ok(S.counters.urlFetch <= 2, 'מפתחות Google נטענו ' + S.counters.urlFetch + ' פעמים (מטמון + רענון אחד ל-kid לא מוכר)');
});

t('שער מבנה: משתמש מאומת שאינו מנהל לא מפעיל מיגרציה; הבעלים כן — עם גיבוי', function () {
  var S = setup();
  var inv = S.post({ action: 'invite', idToken: 'test:dani@x.com', householdId: S.hid, email: 'n@x.com', role: 'member' });
  S.post({ action: 'acceptInvite', idToken: 'test:n@x.com', token: inv.token });
  S.sheet('Settings').v.filter(function (r) { return r[0] === 'schemaVersion'; })[0][2] = '1';
  S.clearCache(); var b0 = S.backups.length;
  var r = S.post({ action: 'pull', idToken: 'test:n@x.com', householdId: S.hid });
  eq([r.code, r.errorCode], [503, 'needs_upgrade']); eq(S.backups.length, b0, 'בלי גיבוי ובלי מיגרציה');
  var stranger = S.post({ action: 'me', idToken: 'test:z@x.com' });
  eq(stranger.code, 503, 'גם זר מאומת לא מפעיל');
  var o = S.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid });
  eq(o.ok, true); ok(S.backups.length === b0 + 1 && /לפני מיגרציה 1→/.test(S.backups[S.backups.length - 1]), 'גיבוי לפני מיגרציה');
});

t('מחיקת משק בית בשרת האמיתי: ארכיון מלא, ניקוי, ופתיחה מחדש ריקה', function () {
  var S = setup();
  S.post({ action: 'push', idToken: 'test:dani@x.com', householdId: S.hid, ops: [{ opId: 'op-old-000001', entity: 'transactions', baseVersion: 0, record: txRec('tx-old-0000001', { description: 'ישן' }) }] });
  var d = S.post({ action: 'deleteHousehold', idToken: 'test:dani@x.com', householdId: S.hid, confirmName: 'בית' });
  ok(d.ok, JSON.stringify(d));
  var arch = S.copies[Object.keys(S.copies).pop()];
  ok(/ארכיון לפני מחיקת/.test(arch.name) && JSON.stringify(arch.snap.Transactions).includes('ישן'), 'הארכיון מכיל את הנתונים');
  eq(S.sheet('Transactions').getLastRow(), 1, 'התנועות נוקו'); eq(S.sheet('Users').getLastRow(), 1, 'החברים נוקו');
  var r = S.post({ action: 'createHousehold', idToken: 'test:dani@x.com', name: 'חדש' });
  var p = S.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: r.household.householdId, since: 0 });
  eq(Object.keys(p.records).reduce(function (s, k) { return s + p.records[k].length; }, 0), 0, 'פתיחה מחדש — ריק');
});

t('מחיקה כשהגיבוי נכשל: לא נמחק דבר', function () {
  var S = setup({ failBackup: true });
  var d = S.post({ action: 'deleteHousehold', idToken: 'test:dani@x.com', householdId: S.hid, confirmName: 'בית' });
  ok(!d.ok && /לא נמחק דבר/.test(d.error)); eq(S.sheet('Accounts').getLastRow(), 2);
});

// ---------------------------------------------------------------------------
// כשל באמצע כתיבה
// ---------------------------------------------------------------------------
function allSeqs(S) {
  var out = [];
  ['Transactions', 'Accounts', 'Categories'].forEach(function (n) {
    var sh = S.sheet(n), h = sh.v[0], c = h.indexOf('רצף סנכרון');
    sh.v.slice(1).forEach(function (r) { if (r[c] !== '' && r[c] != null) out.push(+r[c]); });
  });
  return out;
}
t('כשל באמצע כתיבה (בכל נקודה אפשרית): אין רצף כפול, שליחה חוזרת משלימה, ומכשיר אחר לא מפספס עדכון', function () {
  // כמה כתיבות יש בבקשת push טיפוסית? (רשומה חדשה + עריכה)
  var probe = setup();
  probe.post({ action: 'push', idToken: 'test:dani@x.com', householdId: probe.hid, ops: [{ opId: 'op-e0-000001', entity: 'transactions', baseVersion: 0, record: txRec('tx-edit-000001') }] });
  probe.resetStats();
  probe.post({ action: 'push', idToken: 'test:dani@x.com', householdId: probe.hid, ops: [
    { opId: 'op-new-000001', entity: 'transactions', baseVersion: 0, record: txRec('tx-new-0000001', { amount: 1 }) },
    { opId: 'op-edt-000001', entity: 'transactions', baseVersion: 1, record: txRec('tx-edit-000001', { amount: 99 }) }] });
  var writes = probe.stats.writes;
  ok(writes >= 2, 'יש ' + writes + ' כתיבות');
  for (var fail = 1; fail <= writes; fail++) {
    var S = setup();
    S.post({ action: 'push', idToken: 'test:dani@x.com', householdId: S.hid, ops: [{ opId: 'op-e0-000001', entity: 'transactions', baseVersion: 0, record: txRec('tx-edit-000001') }] });
    var before = S.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: 0 }).cursor; // מכשיר ב׳ מסונכרן עד כאן
    var ops = [
      { opId: 'op-new-000001', entity: 'transactions', baseVersion: 0, record: txRec('tx-new-0000001', { amount: 1 }) },
      { opId: 'op-edt-000001', entity: 'transactions', baseVersion: 1, record: txRec('tx-edit-000001', { amount: 99 }) }];
    S.resetStats(); S.stats.failWriteAt = fail;
    var r1 = S.post({ action: 'push', idToken: 'test:dani@x.com', householdId: S.hid, ops: ops });
    eq(r1.ok, false, 'כשל ' + fail + ': הבקשה נכשלה');
    S.stats.failWriteAt = 0; S.clearCache();
    var r2 = S.post({ action: 'push', idToken: 'test:dani@x.com', householdId: S.hid, ops: ops });
    ok(r2.ok && r2.results.every(function (x) { return x.status === 'applied' || x.status === 'duplicate'; }), 'כשל ' + fail + ': השליחה החוזרת הצליחה ' + JSON.stringify(r2.results || r2));
    var tx = S.sheet('Transactions'), ids = tx.v.slice(1).map(function (r) { return r[tx.v[0].indexOf('מזהה')]; }).filter(Boolean);
    eq(ids.sort(), ['tx-edit-000001', 'tx-new-0000001'], 'כשל ' + fail + ': בלי כפילויות');
    var seqs = allSeqs(S);
    eq(seqs.length, new Set(seqs).size, 'כשל ' + fail + ': כל ערכי הרצף ייחודיים');
    ok(+S.props.SEQ >= Math.max.apply(null, seqs), 'כשל ' + fail + ': הרצף השמור לא נמוך מהגיליון');
    var b = S.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: before });
    var got = b.records.transactions.map(function (x) { return x.id + ':' + x.amount; }).sort();
    eq(got, ['tx-edit-000001:99', 'tx-new-0000001:1'], 'כשל ' + fail + ': מכשיר ב׳ קיבל את שני העדכונים');
  }
});

// ---------------------------------------------------------------------------
// עומס
// ---------------------------------------------------------------------------
t('עומס: 20,000 תנועות ו־100,000 שורות יומן — סנכרון שוטף קורא רק עמודות, לא את כל הגיליון', function () {
  var S = setup();
  S.run('__fill = function (n, m) {' +
    ' var tx = SpreadsheetApp.getActive().getSheetByName("Transactions"), f = SCHEMA.allFields("transactions"), h = tx.getRange(1,1,1,tx.getLastColumn()).getValues()[0];' +
    ' var rows = []; for (var i = 0; i < n; i++) { var rec = { id: "tx-load-" + ("00000" + i).slice(-6), date: "2026-06-01", time: "10:00", type: "expense", amount: (i % 500) + 1, accountId: "acc-0000000001", categoryId: "cat-0000000001", status: "done", version: 1, seq: 100 + i, createdAt: "2026-06-01T08:00:00.000Z", updatedAt: "2026-06-01T08:00:00.000Z" };' +
    '   var row = h.map(function () { return ""; }); f.forEach(function (fd) { var c = h.indexOf(fd.he); if (c >= 0 && fd.type !== "display") row[c] = toCell_(fd, rec[fd.key]); }); rows.push(row); }' +
    ' tx.getRange(2, 1, n, h.length).setValues(rows);' +
    ' var a = SpreadsheetApp.getActive().getSheetByName("Audit_Log"), ar = []; for (var j = 0; j < m; j++) ar.push([new Date(), "u", "d", "create", "transactions", "x", "op-old-" + j, 1, ""]);' +
    ' a.getRange(a.getLastRow() + 1, 1, m, 9).setValues(ar);' +
    ' PropertiesService.getScriptProperties().setProperty("SEQ", String(100 + n)); }');
  S.run('__fill(20000, 100000)');
  S.clearCache();
  var cursor = 100 + 20000 - 6; // חמש הרשומות האחרונות: 20095–20099
  S.resetStats(); var t0 = Date.now();
  var inc = S.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: cursor });
  var incCells = S.stats.cellsRead, incMs = Date.now() - t0;
  eq(inc.records.transactions.length, 5); eq(inc.more, false);
  S.resetStats(); t0 = Date.now();
  var p = S.post({ action: 'push', idToken: 'test:dani@x.com', householdId: S.hid, ops: [{ opId: 'op-load-new01', entity: 'transactions', baseVersion: 0, record: txRec('tx-load-new0001') }] });
  var pushCells = S.stats.cellsRead, pushMs = Date.now() - t0;
  eq(p.results[0].status, 'applied');
  var fullSheetCells = 20000 * S.sheet('Transactions').v[0].length;
  ok(incCells < fullSheetCells / 10, 'משיכה שוטפת קראה ' + incCells + ' תאים (גיליון מלא: ' + fullSheetCells + ')');
  ok(pushCells < fullSheetCells / 10, 'שליחה קראה ' + pushCells + ' תאים');
  ok(pushCells < 100000 * 9 / 5, 'יומן הביקורת לא נסרק במלואו');
  // סנכרון ראשון של מכשיר חדש: בעמודים
  S.resetStats(); t0 = Date.now();
  var since = 0, pages = 0, total = 0, more = true;
  while (more && pages < 50) { var pg = S.post({ action: 'pull', idToken: 'test:dani@x.com', householdId: S.hid, since: since }); since = pg.cursor; more = pg.more; pages++; total += pg.records.transactions.length; }
  var initMs = Date.now() - t0;
  eq(total, 20001, 'כל התנועות הגיעו'); ok(pages >= 10, pages + ' עמודים');
  console.log('    מדידות (סביבה מדומה): משיכה שוטפת ' + incCells + ' תאים, ' + incMs + 'ms · שליחה ' + pushCells + ' תאים, ' + pushMs + 'ms · סנכרון ראשון ' + pages + ' עמודים, ' + S.stats.cellsRead + ' תאים, ' + initMs + 'ms');
  // סיבוב יומן
  var moved = S.run('rotateAudit_()');
  ok(moved > 0 && S.sheet('Audit_Log').getLastRow() - 1 <= 20001, 'היומן סובב: הועברו ' + moved + ' שורות לארכיון');
  ok(S.sheet('Audit_Archive').getLastRow() - 1 === moved, 'השורות נשמרו בארכיון');
});

console.log('\n' + n + ' עברו, ' + bad + ' נכשלו');
process.exit(bad ? 1 : 0);
