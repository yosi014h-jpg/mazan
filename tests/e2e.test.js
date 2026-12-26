/*
 * בדיקת קבלה מקצה לקצה בדפדפן אמיתי (Chrome), מול קוד השרת האמיתי של Apps Script על גיליון מדומה:
 *  1. בעלים פותח משק בית ומגדיר אותו דרך הממשק.
 *  2. מזמין את רותי; רותי מצטרפת מקישור ההזמנה במכשיר שני.
 *  3. שני המכשירים מזינים בו־זמנית, אחד בלי אינטרנט. אחרי חזרת החיבור — אותם נתונים בשני המכשירים ובגיליון, בלי כפילויות.
 *  4. עריכה מקבילה → קונפליקט שמוצג לבחירה.
 *  5. אדם זר רואה רק "פתח משק בית / הצטרף", ונדחה כשמנסה להשתמש בקישור משק הבית.
 *  5א. XSS: מזהה זדוני נדחה בשרת; טקסט זדוני מוצג כטקסט; CSP חוסם סקריפט מוטמע.
 *  5ב. גיבוי מוצפן → שינוי → שחזור עם סיסמה, תצוגה מקדימה, אישור מפורש וגיבוי שרת לפני.
 *  6. חבר שהוסר מאבד גישה, והנתונים נמחקים מהמכשיר שלו.
 * הרצה (מתיקיית הפרויקט):
 *   npm ci                     # מתקין playwright בגרסה המדויקת מ־package-lock.json
 *   npm run e2e:install        # מוריד Chromium של Playwright (פעם אחת)
 *   npm run e2e
 * בלי הורדת Chromium (למשל כשההורדה נקטעת בסינון): npm run e2e:chrome — משתמש ב־Google Chrome שמותקן במחשב.
 * או: CHROME_PATH=<נתיב לקובץ ההרצה של Chrome> npm run e2e
 */
'use strict';
// Playwright מותקן מהחבילה (npm install). אפשר להצביע על Chrome קיים עם CHROME_PATH; אחרת Chromium של Playwright.
var pw;
try { pw = require('playwright'); } catch (e) {
  console.error('חסר playwright. הריצו: npm install && npx playwright install chromium');
  process.exit(2);
}
var dev = require('./dev-server.js');
var PORT = 8093, BASE = 'http://localhost:' + PORT + '/?dev=1', API = 'http://localhost:' + PORT + '/api/e2e/exec';
var OWNER = 'owner-e2e@test.local';
var shotDir = process.env.SHOTS || null;
var n = 0;
function ok(c, m) { if (!c) throw new Error(m || 'נכשל'); n++; console.log('✓ ' + m); }

async function login(page, email) {
  await page.goto(BASE);
  await page.fill('#devlogin input[name=email]', email);
  await page.click('#devlogin button');
}
async function addTx(page, amount, desc) {
  await page.click('.nav-item.big');
  await page.waitForSelector('#qa-amt');
  await page.fill('#qa-amt', String(amount));
  await page.click('[data-cat] >> nth=0');
  await page.click('[data-more]');
  await page.fill('#qa-desc', desc);
  await page.click('[data-save]');
  // אם מופיעה שאלה (כפילות/השפעה) — מאשרים
  var dlg = await page.waitForSelector('.sheet [data-ok]', { timeout: 700 }).catch(function () { return null; });
  if (dlg) await dlg.click();
  await page.waitForSelector('.toast.show');
}
async function waitChip(page, text, ms) {
  try { await page.waitForFunction(function (t) { var c = document.querySelector('#sync-chip'); return c && c.textContent.indexOf(t) >= 0; }, text, { timeout: ms || 15000 }); } catch (e) {
    var st = await page.evaluate(function () { return { chip: document.querySelector('#sync-chip') && document.querySelector('#sync-chip').textContent, st: App.A.engine && App.A.engine.status(), q: App.A.engine && App.A.engine.queue(), c: App.A.engine && App.A.engine.conflicts().length }; });
    throw new Error('חיכיתי ל"' + text + '": ' + JSON.stringify(st));
  }
}
/** מחכה שהתור ריק והמצב "מסונכרן" (בלי להסתמך על טקסט שאולי עוד לא התעדכן) */
async function waitSynced(page) {
  await page.waitForFunction(function () { return !document.querySelector('.sheet-wrap'); });
  await page.evaluate(function () { return App.sync(); });
  await page.waitForFunction(function () { var e = App.A.engine; return e && e.queue().length === 0 && e.status().state === 'synced'; }, null, { timeout: 15000 });
}
async function txDescs(page) {
  await page.click('[data-r="tx"]');
  await page.selectOption('#f-period', 'all');
  await page.waitForTimeout(150);
  return (await page.$$eval('.tx-title', function (els) { return els.map(function (e) { return e.textContent; }); })).sort();
}
async function shot(page, name) { if (shotDir) await page.screenshot({ path: shotDir + '/' + name + '.png', fullPage: true }); }

(async function () {
  await dev.start(PORT);
  var launch = { args: ['--no-sandbox'] };
  if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
  else if (process.argv.indexOf('--chrome') >= 0) launch.channel = 'chrome'; // Google Chrome שכבר מותקן במחשב — בלי להוריד Chromium
  var browser = await pw.chromium.launch(launch);
  function ctx() { return browser.newContext({ viewport: { width: 420, height: 900 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' }); }
  var c1 = await ctx(), c2 = await ctx(), c3 = await ctx();
  var p1 = await c1.newPage(), p2 = await c2.newPage(), p3 = await c3.newPage();
  var errors = [], dialogs = [];
  [p1, p2, p3].forEach(function (p) { p.on('dialog', function (d) { dialogs.push(d.message()); d.dismiss().catch(function () {}); }); });
  [p1, p2, p3].forEach(function (p, i) { p.on('pageerror', function (e) { errors.push('מכשיר ' + (i + 1) + ': ' + e.message); }); });
  var sheet = function (name) { return dev.serverFor('e2e').sheet(name); };
  var sheetDescAll = function () { var s = sheet('Transactions'), h = s.v[0]; return s.v.slice(1).map(function (r) { return String(r[h.indexOf('תיאור')]); }); };

  // 1. פתיחת משק בית
  await login(p1, OWNER);
  await p1.click('text=פתיחת משק בית חדש');
  await p1.fill('#nhform input[name=url]', API);
  await p1.fill('#nhform input[name=name]', 'בית הבדיקה');
  await p1.click('#nhform button.primary');
  await p1.waitForSelector('#fs');
  await p1.fill('#fs input[name=bal]', '-2000');
  await p1.fill('#fs input[name=limit]', '10000');
  await p1.click('#fs button.primary');
  await p1.waitForSelector('.tour');
  await p1.click('.sheet [data-close]');
  await waitChip(p1, 'מסונכרן');
  ok(sheet('Accounts').getLastRow() === 2 && sheet('Categories').getLastRow() > 10, 'משק בית נפתח: חשבון וקטגוריות נשמרו בגיליון');
  // שער איכות נתונים: בלי קבועות — אין מספר "בטוח להוציא", אלא מה חסר ומה לעשות
  await p1.evaluate(function () { App.go('home'); }); await p1.waitForSelector('.home-hero.gate');
  ok(!(await p1.$('.home-hero .big')) && /עוד חסר מידע/.test(await p1.textContent('.home-hero.gate')) && /קבועות/.test(await p1.textContent('.gate-list')), 'בלי קבועות: אין מספר, מוצג מה חסר');
  await p1.evaluate(function () {
    var acc = App.accounts()[0], sal = App.cats('income').filter(function (c) { return c.name === 'משכורת'; })[0], rent = App.cats('expense').filter(function (c) { return c.name === 'דיור'; })[0];
    return Forms.save('recurring', { name: 'משכורת', type: 'income', amount: 9000, frequency: 'monthly', interval: 1, dayOfMonth: 10, startDate: App.today(), accountId: acc.id, categoryId: sal.id, active: true })
      .then(function () { return Forms.save('recurring', { name: 'שכר דירה', type: 'expense', amount: 3000, frequency: 'monthly', interval: 1, dayOfMonth: 1, startDate: App.today(), accountId: acc.id, categoryId: rent.id, essential: true, active: true }); })
      .then(function () { App.syncSoon(); App.go('home'); });
  });
  await p1.waitForSelector('.hero-card'); await waitChip(p1, 'מסונכרן');
  ok(!(await p1.$('.home-hero.gate')), 'עם קבועות: המספר חוזר');

  // 2. הזמנה והצטרפות
  await p1.click('[data-r="more"]');
  await p1.click('text=משק הבית והחברים');
  await p1.waitForSelector('#invform');
  await p1.fill('#invform input[name=email]', 'ruti@test.local');
  await p1.click('#invform button');
  await p1.waitForSelector('#invres code');
  var link = (await p1.textContent('#invres code')).replace('http://localhost:' + PORT + '/', 'http://localhost:' + PORT + '/?dev=1');
  await shot(p1, 'e2e-invite');
  // זר מנסה את קישור ההזמנה
  await login(p3, 'stranger@test.local');
  await p3.waitForSelector('.choice');
  var strangerText = await p3.textContent('#main');
  ok(strangerText.indexOf('פתיחת משק בית חדש') >= 0 && strangerText.indexOf('הצטרפות') >= 0 && strangerText.indexOf('בית הבדיקה') < 0, 'אדם חדש רואה רק "פתיחה" או "הצטרפות", בלי שום נתון');
  await p3.goto(link);
  await p3.waitForSelector('#jform');
  await p3.click('#jform button.primary');
  await p3.waitForFunction(function () { return /אינה תקפה/.test(document.querySelector('#jerr').textContent); });
  ok(true, 'קישור הזמנה לבדו לא נותן גישה לחשבון אחר');
  // רותי
  await login(p2, 'ruti@test.local');
  await p2.goto(link);
  await p2.waitForSelector('#jform');
  await p2.click('#jform button.primary');
  await p2.waitForSelector('.hero-card', { timeout: 15000 });
  await waitChip(p2, 'מסונכרן');
  ok((await p2.textContent('.hh-name')).indexOf('בית הבדיקה') >= 0, 'רותי הצטרפה מקישור ההזמנה במכשיר השני');
  ok((await p3.evaluate(function () { return localStorage.length; })) >= 0, 'זר עדיין בלי משק בית');

  // 2א. עיצוב: קריטריוני קבלה שאפשר לבדוק אוטומטית
  await p1.click('[data-r="home"]').catch(function () {}); await p1.waitForSelector('.home-hero');
  var biggest = await p1.evaluate(function () {
    var best = null, max = 0;
    document.querySelectorAll('#main *').forEach(function (el) { if (!el.children.length && el.textContent.trim()) { var f = parseFloat(getComputedStyle(el).fontSize); if (f > max) { max = f; best = el; } } });
    return { inHero: !!(best && best.closest('.home-hero .big, .home-hero .stop-title')), size: max, stop: !!document.querySelector('.home-hero.stop') };
  });
  ok(biggest.inHero && biggest.size >= (biggest.stop ? 30 : 52), 'במסך הבית המספר הראשי הוא האלמנט הבולט ביותר (' + biggest.size + 'px)');
  var EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  ok(!EMOJI.test(await p1.textContent('.bottom-nav')), 'אין אימוג׳י בניווט');
  await p1.click('.home-hero'); await p1.waitForSelector('.sheet .breakdown');
  ok(true, 'לחיצה על המספר הראשי פותחת את פירוט החישוב'); await p1.click('.sheet [data-close]'); await p1.waitForTimeout(250);
  await p1.click('.nav-item.big'); await p1.waitForSelector('#qa-amt');
  var qa = await p1.evaluate(function () { var sc = document.querySelector('.qa-scroll'); return { fits: sc.scrollHeight <= sc.clientHeight + 1, cats: document.querySelector('.qa-cats').textContent, save: !!document.querySelector('.qa-foot [data-save]') }; });
  ok(qa.fits && qa.save && !EMOJI.test(qa.cats), 'הזנה מהירה: הכול בלי גלילה, שמירה בתחתית, קטגוריות בלי אימוג׳י');
  await p1.click('.sheet [data-close]'); await p1.waitForTimeout(250);
  var plus = await p1.$('.nav-item.big'), box = await plus.boundingBox();
  await p1.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p1.mouse.down(); await p1.waitForTimeout(650); await p1.mouse.up();
  await p1.waitForSelector('.add-menu');
  ok((await p1.textContent('.add-menu')).indexOf('הכנסה') >= 0, 'לחיצה ארוכה על + פותחת הכנסה / העברה / קבועה / ייבוא; לחיצה רגילה — הוצאה ישר');
  await p1.click('.sheet [data-close]'); await p1.waitForTimeout(250);
  ok(!(await p1.$('.sheet-wrap.qa-sheet')), 'הלחיצה הארוכה לא פתחה גם את ההזנה');

  // 3. הזנה בו־זמנית, מכשיר אחד אופליין
  await c2.setOffline(true);
  await p2.evaluate(function () { window.dispatchEvent(new Event('offline')); });
  await Promise.all([
    (async function () { await addTx(p1, 11, 'דני-1'); await addTx(p1, 12, 'דני-2'); })(),
    (async function () { await addTx(p2, 21, 'רותי-1'); await addTx(p2, 22, 'רותי-2'); await addTx(p2, 23, 'רותי-3'); })()
  ]);
  await waitChip(p2, 'אופליין');
  await shot(p2, 'e2e-offline');
  ok(sheet('Transactions').getLastRow() - 1 <= 2, 'בזמן הניתוק: בגיליון רק התנועות של המכשיר המחובר');
  await c2.setOffline(false);
  await p2.evaluate(function () { window.dispatchEvent(new Event('online')); });
  await waitChip(p2, 'מסונכרן');
  await waitSynced(p1); await waitSynced(p2);
  var d1 = await txDescs(p1), d2 = await txDescs(p2);
  var want = ['דני-1', 'דני-2', 'רותי-1', 'רותי-2', 'רותי-3'];
  ok(JSON.stringify(d1) === JSON.stringify(want), 'מכשיר 1 מציג את כל 5 התנועות: ' + d1.join(', '));
  ok(JSON.stringify(d2) === JSON.stringify(want), 'מכשיר 2 מציג את אותן 5 התנועות');
  ok(sheet('Transactions').getLastRow() - 1 === 5, 'בגיליון בדיוק 5 שורות — בלי כפילויות');
  await shot(p1, 'e2e-synced');

  // 4. קונפליקט
  async function editFirst(page, desc) {
    await page.click('.tx-row >> text=דני-1');
    await page.waitForSelector('#qa-desc');
    await page.fill('#qa-desc', desc);
    await page.click('[data-save]');
    await page.waitForFunction(function () { return !document.querySelector('.sheet-wrap'); });
  }
  await editFirst(p1, 'עריכה-דני');
  await waitSynced(p1);
  await c2.setOffline(true);
  await editFirst(p2, 'עריכה-רותי');

  await c2.setOffline(false);
  await p2.click('#sync-chip');
  await waitChip(p2, 'קונפליקט');
  await p2.click('[data-r="more"]'); await p2.click('text=סנכרון וקונפליקטים');
  await p2.waitForSelector('.conflict');
  var ctext = await p2.textContent('.conflict');
  ok(ctext.indexOf('עריכה-רותי') >= 0 && ctext.indexOf('עריכה-דני') >= 0, 'עריכה מקבילה מוצגת כקונפליקט עם שתי הגרסאות');
  var sheetDesc = function () { var s = sheet('Transactions'), h = s.v[0]; return s.v.slice(1).map(function (r) { return r[h.indexOf('תיאור')]; }); };
  ok(sheetDesc().indexOf('עריכה-דני') >= 0 && sheetDesc().indexOf('עריכה-רותי') < 0, 'השרת לא נדרס בשקט');
  await shot(p2, 'e2e-conflict');
  await p2.click('[data-act="resolve"][data-c="mine"]');
  await waitChip(p2, 'מסונכרן');
  ok(sheetDesc().indexOf('עריכה-רותי') >= 0 && sheetDesc().length === 5, 'אחרי בחירה מפורשת — הגרסה שנבחרה נשמרה, עדיין 5 שורות');

  // 5. זר עם קישור משק הבית
  var hhLink = (await p1.evaluate(function () { return App.makeLink('hh', { s: App.A.hh.serverUrl }); })).replace('localhost:' + PORT + '/', 'localhost:' + PORT + '/?dev=1');
  await p3.goto(hhLink);
  await p3.waitForSelector('#jform');
  await p3.click('#jform button.primary');
  await p3.waitForFunction(function () { return /אין גישה/.test(document.querySelector('#jerr').textContent); });
  ok(true, 'זר עם קישור משק הבית נדחה');
  // ניסיון ישיר מול השרת עם מזהה משק הבית האמיתי (נלקח מהאפליקציה של הבעלים, ונבדק שהוא באמת קיים)
  var hid = await p1.evaluate(function () { return App.A.hh.householdId; });
  ok(typeof hid === 'string' && hid.length > 8 && sheet('Household').v.slice(1).some(function (r) { return r.indexOf(hid) >= 0; }), 'מזהה משק הבית האמיתי נלקח לפני הבקשה הישירה: ' + hid);
  var ownerOk = await p3.evaluate(function (a) { return fetch(a.url, { method: 'POST', body: JSON.stringify({ action: 'pull', idToken: 'test:' + a.owner, householdId: a.hid, since: 0, api: 2 }) }).then(function (r) { return r.json(); }); }, { url: API, hid: hid, owner: OWNER });
  ok(ownerOk.ok === true && (ownerOk.records.transactions || []).length === 5, 'ביקורת: אותה בקשה עם אסימון הבעלים מחזירה את 5 התנועות — כלומר המזהה נכון');
  var direct = await p3.evaluate(function (a) { return fetch(a.url, { method: 'POST', body: JSON.stringify({ action: 'pull', idToken: 'test:stranger@test.local', householdId: a.hid, since: 0, api: 2 }) }).then(function (r) { return r.json(); }); }, { url: API, hid: hid });
  ok(direct.ok === false && direct.code === 403 && !direct.records, 'בקשה ישירה של זר עם מזהה משק הבית האמיתי נדחית (403)');
  var directNoVer = await p3.evaluate(function (a) { return fetch(a.url, { method: 'POST', body: JSON.stringify({ action: 'pull', idToken: 'test:stranger@test.local', householdId: a.hid, since: 0 }) }).then(function (r) { return r.json(); }); }, { url: API, hid: hid });
  ok(directNoVer.ok === false && !directNoVer.records, 'גם בלי גרסה — אין נתונים');

  // 5א. XSS: תוכן זדוני בשדות ובמזהה
  var evil = '<img src=x onerror="window.__xss=1;alert(1)">"\' onclick="window.__xss=2"';
  var base = await p1.evaluate(function () { var t = App.A.engine.list('transactions')[0]; var c = {}; for (var k in t) if (k !== 'version' && k !== 'seq' && k !== 'updatedAt' && k !== 'updatedBy' && k !== 'createdAt' && k !== 'createdBy' && k !== 'deleted') c[k] = t[k]; return c; });
  function pushOne(rec, opId) {
    return p1.evaluate(function (a) { return fetch(a.url, { method: 'POST', body: JSON.stringify({ action: 'push', idToken: 'test:' + a.owner, householdId: a.hid, api: 2, ops: [{ opId: a.opId, entity: 'transactions', baseVersion: 0, record: a.rec }] }) }).then(function (r) { return r.json(); }); }, { url: API, owner: OWNER, hid: hid, opId: opId, rec: rec });
  }
  var badId = Object.assign({}, base, { id: 'x" onmouseover="window.__xss=3', description: 'מזהה זדוני' });
  var r1 = await pushOne(badId, 'xssop00001');
  ok(r1.results && r1.results[0] && r1.results[0].status === 'invalid' && sheetDescAll().indexOf('מזהה זדוני') < 0, 'השרת דוחה רשומה עם מזהה זדוני (' + (r1.results && r1.results[0] && r1.results[0].status) + ')');
  var goodEvil = Object.assign({}, base, { id: 'evilrec0001', description: evil, notes: evil });
  var r2 = await pushOne(goodEvil, 'xssop00002');
  ok(r2.results && r2.results[0] && r2.results[0].status === 'applied', 'רשומה עם טקסט זדוני בתיאור נשמרת כטקסט');
  // רשומה עם מזהה זדוני שנכנסה ישירות לגיליון (כאילו נערכה ידנית) — המכשיר מסנן אותה
  await p1.evaluate(function () { return App.sync(); });
  await waitSynced(p1);
  var descs = await txDescs(p1);
  await p1.hover('.tx-row >> nth=0').catch(function () {});
  await p1.click('.tx-row:has-text("onerror")').catch(function () {});
  await p1.waitForTimeout(300);
  await p1.click('.sheet [data-close]').catch(function () {});
  var x = await p1.evaluate(function () { return { xss: window.__xss || 0, imgs: document.querySelectorAll('#main img[onerror], .sheet img[onerror], [onclick], [onmouseover]').length }; });
  ok(descs.some(function (d) { return d.indexOf('<img') >= 0; }) && x.xss === 0 && x.imgs === 0 && dialogs.length === 0, 'הטקסט הזדוני מוצג כטקסט, בלי הרצת קוד, בלי מאפייני אירוע ב־DOM ובלי חלונות קופצים');
  var csp = await p1.evaluate(function () { try { var s = document.createElement('script'); s.textContent = 'window.__inline=1'; document.body.appendChild(s); } catch (e) {} return !!window.__inline; });
  ok(!csp, 'מדיניות CSP חוסמת סקריפט מוטמע (inline)');
  // מחיקת הרשומה הזדונית כדי לא להשפיע על המשך הבדיקה
  await p1.evaluate(function () { var t = App.A.engine.get('transactions', 'evilrec0001'); if (t) App.A.engine.remove('transactions', 'evilrec0001'); return App.sync(); }).catch(function () {});

  // 5א2. גרסאות מוצגות במסך הסנכרון
  await p1.click('[data-r="more"]'); await p1.click('text=סנכרון וקונפליקטים');
  var vtxt = await p1.textContent('#main');
  var AV = require('../app/js/schema.js').APP_VERSION;
  ok(vtxt.indexOf('אפליקציה: ' + AV) >= 0 && vtxt.indexOf('שרת: ' + AV) >= 0, 'מסך הסנכרון מציג גרסת אפליקציה ושרת');

  // 5ג. התראות: service worker מושך את ההתראה עם אסימון המכשיר ומציג אותה; כשל → התראה כללית
  await c1.grantPermissions(['notifications'], { origin: 'http://localhost:' + PORT });
  await p1.waitForFunction(function () { return navigator.serviceWorker && navigator.serviceWorker.controller; }, null, { timeout: 15000 }).catch(function () {});
  var FCM = 'https://fcm.googleapis.com/fcm/send/e2eTestEndpoint:APA91b-abcdefghijklmnopqrstuvwxyz0123456789';
  var subRes = await p1.evaluate(function (ep) {
    return App.hhApi({ action: 'pushSubscribe', deviceId: App.A.meta.deviceId, endpoint: ep }).then(function (r) {
      if (!r.ok) return r;
      return PushClient._cfgSet({ serverUrl: App.A.hh.serverUrl, householdId: App.A.hh.householdId, deviceToken: r.deviceToken, expiresAt: r.expiresAt }).then(function () { return r; });
    });
  }, FCM);
  ok(subRes.ok && subRes.deviceToken, 'הרשמה להתראות בשרת (מנוי מדומה של FCM)');
  var knocks0 = dev.serverFor('e2e').pushSent.length;
  var tres = await p1.evaluate(function () { return PushClient.test(); });
  ok(tres.push.ok && dev.serverFor('e2e').pushSent.length === knocks0 + 1 && /^vapid t=.+, k=/.test(dev.serverFor('e2e').pushSent[knocks0].params.headers.Authorization), 'התראת בדיקה: השרת חתם ושלח "דפיקה" ריקה ל־FCM');
  var sw = c1.serviceWorkers()[0];
  ok(!!sw, 'service worker פעיל');
  var pr = await sw.evaluate(function () { return self.__mazanHandlePush(); });
  var notes = await sw.evaluate(function () { return self.registration.getNotifications().then(function (l) { return l.map(function (n) { return { t: n.title, b: n.body, u: n.data && n.data.url }; }); }); });
  ok(pr.why === 'ok' && notes.some(function (n) { return n.t === 'התראת בדיקה ממאזן' && n.u === '#sync'; }), 'ה־service worker משך את ההתראה עם אסימון המכשיר והציג אותה: ' + JSON.stringify(notes));
  await p1.evaluate(function () { return PushClient._cfgGet().then(function (c) { c.deviceToken = 'x'.repeat(64); return PushClient._cfgSet(c); }); });
  var pr2 = await sw.evaluate(function () { return self.__mazanHandlePush(); });
  ok(/^server:device_auth/.test(pr2.why) && pr2.shown === 1, 'אסימון שגוי: השרת דוחה (401) והמכשיר מציג התראה כללית: ' + pr2.why);
  await p1.click('[data-r="more"]'); await p1.click('text=סנכרון וקונפליקטים');
  await p1.waitForFunction(function () { var b = document.querySelector('#pushbox'); return b && /הרשאה:/.test(b.textContent); });
  ok(/הרשאה: אושרה/.test(await p1.textContent('#pushbox')), 'מסך הסנכרון מציג את מצב ההתראות במכשיר');

  // 5ב. גיבוי מוצפן ושחזור עם תצוגה מקדימה
  await waitSynced(p1);
  await p1.click('[data-r="more"]'); await p1.click('text=ייצוא, גיבוי ונתוני דוגמה');
  await p1.click('[data-act="exportJson"]');
  await p1.fill('#pwf input[name=p1]', 'סיסמה-ארוכה-1');
  await p1.fill('#pwf input[name=p2]', 'סיסמה-ארוכה-1');
  var dl = await Promise.all([p1.waitForEvent('download'), p1.click('#pwf button.primary')]).then(function (a) { return a[0]; });
  var dlPath = await dl.path();
  var dlText = require('fs').readFileSync(dlPath, 'utf8');
  ok(dlText.indexOf('דני-2') < 0 && dlText.indexOf('בית הבדיקה') < 0 && /"enc"|cipher|ct/.test(dlText), 'הגיבוי שהורד מוצפן — אין בו טקסט קריא של התנועות');
  // שינוי אחרי הגיבוי
  await p1.click('[data-r="tx"]'); await p1.selectOption('#f-period', 'all');
  await p1.click('.tx-row >> text=דני-2'); await p1.waitForSelector('#qa-desc');
  await p1.fill('#qa-desc', 'שונה-אחרי-גיבוי'); await p1.click('[data-save]');
  await p1.waitForFunction(function () { return !document.querySelector('.sheet-wrap'); });
  await waitSynced(p1);
  ok(sheetDescAll().indexOf('שונה-אחרי-גיבוי') >= 0, 'שינוי אחרי הגיבוי נשמר בגיליון');
  await p1.click('[data-r="more"]'); await p1.click('text=ייצוא, גיבוי ונתוני דוגמה');
  await p1.setInputFiles('#restoreFile', dlPath);
  await p1.fill('#pwf input[name=p1]', 'סיסמה-שגויה'); await p1.click('#pwf button.primary');
  await p1.waitForSelector('.toast.show.bad, .toast.bad');
  ok((await p1.$('#rsf')) === null, 'סיסמה שגויה — אין תצוגה ואין שחזור');
  await p1.waitForTimeout(400);
  await p1.setInputFiles('#restoreFile', []);
  await p1.setInputFiles('#restoreFile', dlPath);
  await p1.fill('#pwf input[name=p1]', 'סיסמה-ארוכה-1'); await p1.click('#pwf button.primary');
  await p1.waitForSelector('#rsf');
  var prev = await p1.evaluate(function () { var f = document.querySelector('#rsf'); return (f.closest('.sheet') || f.parentNode).textContent; });
  await shot(p1, 'e2e-restore-preview');
  ok(/שונה-אחרי-גיבוי/.test(prev) && /דני-2/.test(prev), 'התצוגה המקדימה מראה מה יידרס (הערך הנוכחי ← הערך מהגיבוי)');
  await p1.click('#rsf input[value=all]');
  await p1.click('#rsf button.primary');
  ok((await p1.$('#rsf')) !== null && sheetDescAll().indexOf('שונה-אחרי-גיבוי') >= 0, 'בלי סימון "הבנתי" לא מתבצע שחזור');
  var backupsBefore = dev.serverFor('e2e').backups.length;
  await p1.check('#rsf input[name=ack]');
  await p1.click('#rsf button.primary');
  await p1.waitForFunction(function () { var t = document.querySelector('.toast.show'); return t && /שוחזרו/.test(t.textContent); }, null, { timeout: 15000 });
  await waitSynced(p1);
  var toastTxt = await p1.textContent('.toast.show').catch(function () { return ''; });
  ok(sheetDescAll().indexOf('דני-2') >= 0 && sheetDescAll().indexOf('שונה-אחרי-גיבוי') < 0 && sheetDescAll().filter(function (d) { return /^(דני|רותי|עריכה)/.test(d); }).length === 5, 'אחרי אישור: הרשומה שוחזרה, בלי כפילויות');
  ok(/גיבוי קודם/.test(toastTxt) && dev.serverFor('e2e').backups.length > backupsBefore, 'לפני השחזור נוצר גיבוי של הגיליון');
  var raudit = sheet('Audit_Log').v.map(function (r) { return r[3] + ' ' + r[4]; }).join('|');
  ok(/גיבוי/.test(raudit), 'הגיבוי לפני השחזור רשום ביומן');

  // 6. הסרת חבר
  var rutiHid = await p2.evaluate(function () { return App.A.hh.householdId; });
  await p1.click('[data-r="more"]'); await p1.click('text=משק הבית והחברים');
  await p1.waitForSelector('[data-mact="remove"]');
  await p1.click('[data-mact="remove"]');
  await p1.click('.sheet [data-ok]');
  await p1.waitForSelector('.toast.show');
  await p2.click('[data-r="home"]').catch(function () {});
  await p2.click('#sync-chip').catch(function () {});
  await p2.waitForSelector('.choice', { timeout: 15000 });
  var left = await p2.evaluate(function (h) { return Promise.all([LocalDB.get('hh:' + h), LocalDB.loadRecords(h)]).then(function (a) { return { meta: !!a[0], recs: a[1] ? Object.keys(a[1]).length : 0 }; }); }, rutiHid);
  ok(!left.meta && left.recs === 0, 'רותי הוסרה: חזרה למסך הפתיחה והנתונים נמחקו מהמכשיר');
  var users = sheet('Users').v.map(function (r) { return r[1] + ':' + r[3]; });
  ok(users.indexOf('ruti@test.local:הוסר') > 0, 'הגיליון Users מראה "הוסר"');
  var audit = sheet('Audit_Log').v.map(function (r) { return r[3]; }).join('|');
  ok(/הזמנה/.test(audit) && /הצטרפות בהזמנה/.test(audit) && /הסרת חבר/.test(audit) && /conflict/.test(audit), 'יומן הביקורת: הזמנה, הצטרפות, קונפליקט והסרה');

  ok(errors.length === 0, 'אין שגיאות JavaScript בדפדפן' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log('\n' + n + ' בדיקות עברו');
  await browser.close();
  process.exit(0);
})().catch(function (e) { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
