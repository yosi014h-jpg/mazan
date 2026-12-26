/*
 * dev-server.js — שרת מקומי לבדיקות ופיתוח:
 *   /           → קובצי האפליקציה (app/)
 *   /api/<x>    → קוד השרת האמיתי של Apps Script (Sheets.gs) מול גיליון מדומה. כל <x> = משק בית נפרד.
 * הבעלים של /api/<x> הוא owner-<x>@test.local (כמו "בעל ה-Drive" שפרס).
 * הרצה: node tests/dev-server.js [port]   ואז http://localhost:8080/?dev=1
 */
'use strict';
var http = require('http'), fs = require('fs'), path = require('path');
var G = require('./fake-gas.js');
var ROOT = path.join(__dirname, '..', 'app');
var servers = {};
var TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

function serverFor(name) {
  if (!servers[name]) servers[name] = G.createGasServer({ ownerEmail: 'owner-' + name + '@test.local', defaultApi: false });
  return servers[name];
}

function start(port) {
  var srv = http.createServer(function (req, res) {
    var u = new URL(req.url, 'http://x');
    var m = u.pathname.match(/^\/api\/([a-z0-9]+)\/exec$/);
    if (m) {
      if (req.method !== 'POST') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
      var body = '';
      req.on('data', function (c) { body += c; });
      req.on('end', function () {
        var out;
        try { out = serverFor(m[1]).post(JSON.parse(body)); } catch (e) { out = { ok: false, code: 500, error: e.message }; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      });
      return;
    }
    if (u.pathname === '/__servers') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(Object.keys(servers))); }
    var f = path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (f.indexOf(ROOT) !== 0) { res.writeHead(403); return res.end(); }
    fs.readFile(f, function (err, buf) {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
  return new Promise(function (resolve) { srv.listen(port, '127.0.0.1', function () { resolve(srv); }); });
}

module.exports = { start: start, servers: servers, serverFor: serverFor };
if (require.main === module) start(+process.argv[2] || 8080).then(function () { console.log('http://localhost:' + (+process.argv[2] || 8080) + '/?dev=1'); });
