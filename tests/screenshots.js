/*
 * צילומי מסך לבדיקה חזותית (לא חלק מ־npm test).
 * הרצה: node tests/screenshots.js <תיקיית יעד> [--chrome]
 * מצלם ב־360×800 וב־320×700, בהיר וכהה, עם נתוני דוגמה: בית, בית בסיכון, הזנה, השפעת הוצאה גדולה, אחרי שמירה, אופליין, תנועות, תחזית, עוד.
 */
'use strict';
var pw = require('playwright'), fs = require('fs'), path = require('path');
var dev = require('./dev-server.js');
var OUT = process.argv[2] || 'shots';
var PORT = 8097, BASE = 'http://localhost:' + PORT + '/?dev=1', API = 'http://localhost:' + PORT + '/api/shots/exec';
fs.mkdirSync(OUT, { recursive: true });

async function setup(page) {
  await page.goto(BASE);
  await page.fill('#devlogin input[name=email]', 'owner-shots@test.local');
  await page.click('#devlogin button');
  await page.click('text=פתיחת משק בית חדש');
  await page.fill('#nhform input[name=url]', API);
  await page.fill('#nhform input[name=name]', 'בית כהן');
  await page.click('#nhform button.primary');
  await page.waitForSelector('#fs');
  await page.click('[data-act="loadSample"]');
  await page.waitForTimeout(2500);
  await page.evaluate(function () { return App.sync(); });
  await page.evaluate(function () { var c = document.querySelector('.sheet [data-close]'); if (c) c.click(); });
  await page.evaluate(function () { App.go('home'); });
  await page.waitForTimeout(400);
}
async function closeSheets(page) { await page.evaluate(function () { if (App.closeSheet) App.closeSheet(); }); await page.waitForTimeout(250); }

(async function () {
  await dev.start(PORT);
  var launch = { args: ['--no-sandbox'] };
  if (process.argv.indexOf('--chrome') >= 0) launch.channel = 'chrome';
  var browser = await pw.chromium.launch(launch);
  var sizes = [[360, 800], [320, 700]], schemes = ['light', 'dark'];
  var first = true;
  for (var si = 0; si < sizes.length; si++) for (var ci = 0; ci < schemes.length; ci++) {
    var w = sizes[si][0], hgt = sizes[si][1], sc = schemes[ci], tag = w + 'x' + hgt + '-' + sc;
    var ctx = await browser.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: 1, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', colorScheme: sc, hasTouch: true });
    var page = await ctx.newPage();
    var errs = []; page.on('pageerror', function (e) { errs.push(e.message); });
    if (first) { await setup(page); first = false; global.__state = await ctx.storageState({ indexedDB: true }); }
    else {
      await ctx.close();
      ctx = await browser.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: 1, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', colorScheme: sc, hasTouch: true, storageState: global.__state });
      page = await ctx.newPage(); page.on('pageerror', function (e) { errs.push(e.message); });
      await page.goto(BASE); await page.waitForTimeout(1200);
    }
    
    async function shot(name) { await page.screenshot({ path: path.join(OUT, tag + '-' + name + '.png') }); }
    async function hscroll() { return page.evaluate(function () { return document.documentElement.scrollWidth > window.innerWidth + 1; }); }
    var report = [];
    await page.evaluate(function () { App.go('home'); }); await page.waitForTimeout(500);
    await shot('01-home'); report.push('home hscroll=' + await hscroll());
    await page.evaluate(function () { window.scrollTo(0, 99999); }); await page.waitForTimeout(150); await shot('01b-home-bottom'); await page.evaluate(function () { window.scrollTo(0, 0); });
    // הזנה
    await page.click('.nav-item.big'); await page.waitForSelector('#qa-amt'); await page.waitForTimeout(250);
    await shot('02-add'); report.push('add hscroll=' + await hscroll());
    report.push('add fits=' + await page.evaluate(function () { var s = document.querySelector('.sheet'); return s ? s.scrollHeight <= s.clientHeight + 1 : null; }));
    for (var k of ['2', '4', '0', '0']) await page.click('[data-key="' + k + '"]');
    await page.waitForTimeout(600); await shot('03-add-big');
    await closeSheets(page);
    // אחרי שמירה (מחובר): הוצאה רגילה קטנה → הודעה "נשמר. נשאר בטוח להוציא היום…" + ביטול
    await page.click('.nav-item.big'); await page.waitForSelector('#qa-amt');
    for (var k3 of ['4', '2']) await page.click('[data-key="' + k3 + '"]');
    await page.click('[data-cat] >> nth=0'); await page.click('[data-save]');
    var dlg0 = await page.waitForSelector('.sheet [data-ok]', { timeout: 600 }).catch(function () { return null; }); if (dlg0) await dlg0.click();
    await page.waitForSelector('.toast.show'); await page.waitForTimeout(350); await shot('03b-after-save');
    await page.click('.toast-btn').catch(function () {}); await page.waitForTimeout(400);
    // תנועות, תחזית, עוד
    await page.click('[data-r="tx"]'); await page.waitForTimeout(300); await shot('05-tx');
    await page.click('[data-r="forecast"]'); await page.waitForTimeout(400); await shot('06-forecast');
    await page.click('[data-r="more"]'); await page.waitForTimeout(300); await shot('07-more');
    // אופליין + שמירה
    await page.click('[data-r="home"]'); await page.waitForTimeout(300);
    await ctx.setOffline(true); await page.evaluate(function () { window.dispatchEvent(new Event('offline')); });
    await page.click('.nav-item.big'); await page.waitForSelector('#qa-amt');
    for (var k2 of ['3', '5']) await page.click('[data-key="' + k2 + '"]');
    await page.click('[data-cat] >> nth=0'); await page.click('[data-save]');
    var dlg = await page.waitForSelector('.sheet [data-ok]', { timeout: 600 }).catch(function () { return null; }); if (dlg) await dlg.click();
    await page.waitForTimeout(500); await shot('08-offline-saved');
    await ctx.setOffline(false); await page.evaluate(function () { window.dispatchEvent(new Event('online')); });
    // סיכון: הוצאה גדולה שמאפסת את "בטוח להוציא"
    await page.evaluate(function () {
      var acc = App.accounts().filter(function (a) { return a.type === 'checking'; })[0], cat = App.cats('expense')[0];
      return App.A.engine.upsert('transactions', { date: App.today(), time: '09:00', type: 'expense', amount: 9000, accountId: acc.id, categoryId: cat.id, description: 'הוצאה גדולה לבדיקה', status: 'done' });
    }).catch(function () {});
    await page.evaluate(function () { document.getElementById('toast').className = 'toast'; App.go('home'); }); await page.waitForTimeout(500);
    await shot('04-home-risk');
    if (w === 320 && sc === 'light') {
      // גופן מוגדל 130% (כמו הגדלת טקסט במערכת): זום 1.3 על 320px
      await page.evaluate(function () { document.documentElement.style.zoom = '1.3'; App.go('home'); }); await page.waitForTimeout(400);
      await shot('09-home-130'); report.push('home130 hscroll=' + await hscroll());
      await page.click('.nav-item.big'); await page.waitForSelector('#qa-amt'); await page.waitForTimeout(300);
      await shot('10-add-130'); report.push('add130 hscroll=' + await hscroll());
      report.push('add130 overflow-x=' + await page.evaluate(function () { var s = document.querySelector('.sheet'); return s.scrollWidth > s.clientWidth + 1; }));
      await closeSheets(page); await page.evaluate(function () { document.documentElement.style.zoom = ''; });
    }
    fs.writeFileSync(path.join(OUT, tag + '-report.txt'), report.concat(['errors=' + JSON.stringify(errs)]).join('\n'));
    // מחזירים את המצב לתמונות הבאות
    await page.evaluate(function () { var t = App.data().transactions.filter(function (x) { return x.description === 'הוצאה גדולה לבדיקה'; })[0]; if (t) return App.A.engine.remove('transactions', t.id); });
    await page.evaluate(function () { return App.sync(); }).catch(function () {});
    global.__state = await ctx.storageState({ indexedDB: true });
    await ctx.close();
  }
  await browser.close();
  process.exit(0);
})().catch(function (e) { console.error(e); process.exit(1); });
