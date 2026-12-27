/* 电视走查先在桌面上跑一遍（同一份 selftest.js，对着 lan.mjs），脚本自己的毛病不用占着电视查。
 *   node test/lan.mjs &   node test/desk.mjs walk|speed */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromePath } from './chrome.mjs';
const { chromium } = createRequire(os.homedir() + '/code/tizen/douyin-tizen/spike/desktop-harness/package.json')('playwright-core');
const mode = process.argv[2] || 'walk', ROOT = new URL('..', import.meta.url).pathname;
const ip = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal).address;
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const srv = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname, f = path.join(ROOT, 'app', p);
  if (p === '/report') { r.writeHead(200).end('ok'); return; }
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404).end(); return; }
  let b = fs.readFileSync(f);
  if (p === '/js/config.js') b = `var REPORT_TO = location.origin, UPDATE_MANIFEST = "", DIAG_TO = "http://${ip}:8094/v1/upload", SELFTEST = "${mode}", PP_FAKE = "http://${ip}:8094";`;
  r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }).end(b);
}).listen(0);
await new Promise(r => srv.once('listening', r));
const br = await chromium.launch({ executablePath: chromePath(), args: ['--autoplay-policy=no-user-gesture-required', '--disable-web-security'] });
const page = await br.newPage({ viewport: { width: 1920, height: 1080 } });
let done; const end = new Promise(r => { done = r; }), t = setTimeout(() => { console.log('超时'); done(1); }, +(process.env.MAX || 420000));
let fails = 0;
page.on('console', m => { const s = m.text(); if (process.env.LOG || /^(st|onerror):/.test(s)) console.log(s.slice(0, 240)); if (/st: FAIL/.test(s)) fails++; if (/st: (结束|FAIL 自测自己抛了|FAIL 连得上)/.test(s)) done(fails); });
page.on('pageerror', e => { console.log('pageerror ' + e.message); fails++; });
await page.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
const n = await end; clearTimeout(t); await br.close(); srv.close(); process.exit(n ? 1 : 0);
