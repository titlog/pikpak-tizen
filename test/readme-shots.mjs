/* README 的截图：真的 app/，网盘是假的（fake.mjs），不碰任何账号。片子都能合法分享 —— Blender Foundation / Blender Studio 的开源电影（CC BY）：
 *   Sintel（CC BY 3.0，真能放的那部，正片里截一分钟，做法见 ../telegram-tizen/test/readme-shots.mjs 头）、Big Buck Bunny（3.0）、Tears of Steel（3.0）、
 *   Spring（4.0）、Sprite Fright（4.0）、Charge（4.0）、Elephants Dream（2.5）、Coffee Run（4.0）、Caminandes 3（3.0）。
 * 封面是片中的画面（test/media/tg/thumbs，取自 Wikimedia Commons 上的正片）。文件名、大小、日期、用量是编的。
 *   node test/readme-shots.mjs           → docs/screenshots/*.jpg（中文，README.zh.md 用）
 *   UILANG=en node test/readme-shots.mjs → docs/screenshots/en-*.jpg（README.md 用）   1600×900，macOS 的 sips 转 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { chromePath } from './chrome.mjs';
import { handle, add, clear, events, tasks, who, resetTokens } from './fake.mjs';
const { chromium } = createRequire(os.homedir() + '/code/tizen/douyin-tizen/spike/desktop-harness/package.json')('playwright-core');
const EN = process.env.UILANG === 'en', PRE = EN ? 'en-' : '', ROOT = new URL('..', import.meta.url).pathname, OUT = ROOT + 'docs/screenshots/';
fs.mkdirSync(OUT, { recursive: true });
const GB = 1073741824, T = n => `tg/thumbs/${n}.jpg`;
clear();
who.name = EN ? 'My PikPak' : '我的 PikPak';
const film = (parent, name, thumb, dur, gb, days, o = {}) => add(parent, name, { path: 'ep1.mp4', dur, w: 1920, h: 1080, show: gb * GB, days, thumb: T(thumb), coded: true, ...o });
const sintel = film('', 'Sintel.2010.1080p.BluRay.x264.mkv', 'sintel_33', 888, 1.1, 0.3, { path: 'tg/readme/sintel_part.mkv', h: 818,
  variants: [['1080P', 'sintel1080.ts', 1920, 818, 3.2e6], ['720P', 'coded720.ts', 1280, 546, 1.4e6], ['480P', 'sintel480.ts', 854, 364, 7e5]] });
add('', 'Sintel.2010.1080p.BluRay.x264.chs.srt', { sub: true, path: 'tg/readme/Sintel.2010.1080p.chs.srt', days: 0.3 });
const open = add('', 'Blender Open Movies', { days: 1 });
film('', 'Big.Buck.Bunny.2008.4K.60fps.mp4', 'bbb_200', 635, 0.6, 1.2, { w: 3840, h: 2160 });
film('', 'Tears.of.Steel.2012.1080p.mkv', 'tos_250', 734, 0.7, 2);
const cam = add('', 'Caminandes S01', { days: 3 });
const spring = film('', 'Spring.2019.2160p.HEVC.mkv', 'spring_70', 464, 1.9, 4, { w: 3840, h: 1608 });
film('', 'Sprite.Fright.2021.1080p.mp4', 'sprite_90', 630, 0.8, 5);
film('', 'Charge.2022.2160p.mkv', 'charge_110', 263, 1.2, 6, { w: 3840, h: 1608 });
film('', 'Elephants.Dream.2006.1080p.mkv', 'ed_120', 658, 0.8, 7);
film('', 'Coffee.Run.2020.1080p.mp4', 'coffee_25', 185, 0.2, 8);
film(cam, 'Caminandes.S01E03.Llamigos.mp4', 'cami_55', 150, 0.2, 3);
events.push({ id: 'E1', type: 'TYPE_PLAY', file: sintel, t: 402, d: 888, at: Date.now() - 3e6 }, { id: 'E2', type: 'TYPE_PLAY', file: spring, t: 101, d: 464, at: Date.now() - 9e7 });
tasks.push({ id: 'T1', name: 'Sprite.Fright.2021.2160p', phase: 'PHASE_TYPE_RUNNING', progress: 64, file_size: String(3.4 * GB) },
  { id: 'T2', name: 'Cosmos.Laundromat.2015.1080p', phase: 'PHASE_TYPE_PENDING', progress: 0, file_size: String(1.6 * GB) },
  { id: 'T3', name: 'Sintel.2010.1080p.BluRay.x264.mkv', phase: 'PHASE_TYPE_COMPLETE', progress: 100, file_id: sintel, file_size: String(1.1 * GB) },
  { id: 'T4', name: 'Tears.of.Steel.2012.1080p.mkv', phase: 'PHASE_TYPE_COMPLETE', progress: 100, file_id: [...(await import('./fake.mjs')).files.values()].find(f => /Tears/.test(f.name)).id, file_size: String(0.7 * GB) },
  { id: 'T5', name: 'Caminandes S01', phase: 'PHASE_TYPE_COMPLETE', progress: 100, file_id: cam, file_size: String(0.6 * GB) });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, 'app', new URL(q.url, 'http://x').pathname); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f)); }).listen(0);
await new Promise(r => srv.once('listening', r));
const br = await chromium.launch({ executablePath: chromePath(), args: ['--autoplay-policy=no-user-gesture-required', '--disable-web-security'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function start(login) {
  resetTokens();
  const ctx = await br.newContext({ viewport: { width: 1920, height: 1080 }, locale: EN ? 'en-GB' : 'zh-CN' }), page = await ctx.newPage();
  page.on('pageerror', e => { console.log('!! ' + e.message); process.exitCode = 1; });
  await page.route(/^https:\/\//, handle);
  if (login) await page.addInitScript(() => localStorage.setItem('pp.session.v1', JSON.stringify({ at: 'OLD', rt: 'RT0', sub: 'U1', exp: 0, did: 'a'.repeat(32) })));
  await page.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
  return page;
}
const key = async (p, k, ms = 60) => { await p.evaluate(k => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: k })), k); await sleep(ms); await p.evaluate(k => document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: k })), k); await sleep(120); };
const hold = async (p, k) => { for (let t = 0; t < 900; t += 100) { await p.evaluate(k => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: k, repeat: true })), k); await sleep(100); } await p.evaluate(k => document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: k })), k); };
const at = (p, f, a) => p.waitForFunction(f, a, { timeout: 20000 });
async function shot(p, n) {
  await sleep(500);
  const png = os.tmpdir() + '/pp-shot.png';
  await p.screenshot({ path: png });
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '86', '-z', '900', '1600', png, '--out', OUT + PRE + n + '.jpg'], { stdio: 'ignore' });
  console.log('  ' + PRE + n + '.jpg');
}
let p = await start(false);
await at(p, () => document.querySelector('#qr svg')); await shot(p, '06-login'); await p.close();

p = await start(true);
await at(p, () => __app.view() && __app.view().at);
await p.evaluate(() => __app.open('folder')); await at(p, () => __app.view().kind === 'folder' && __app.view().at && !__app.view().loading);
await at(p, () => [...document.querySelectorAll('.card img')].slice(0, 5).every(i => i.naturalWidth)); await shot(p, '01-files');
await key(p, 37); await sleep(900); await shot(p, '02-menu-bar'); await key(p, 39);
/* 字幕选看得懂的那种：中文界面是文件夹里的中文字幕，英文界面是片子里的英文字幕 */
await p.evaluate(([id, en]) => { const it = __app.view().items.find(x => x.id === id); __app.play(it, { startAt: 0 }); }, [sintel, EN]);
await at(p, () => __app.shown() && __app.subs().decided);
if (EN) { await hold(p, 13); await sleep(200); await p.evaluate(() => { const m = __app.menu(); m.at = m.rows.findIndex(r => /^English \(in the video\)/.test(r.label || '')); }); await key(p, 13); }
await p.evaluate(() => __app.seek(9)); await sleep(1500);
await at(p, () => document.getElementById('sub').textContent.trim() && document.getElementById('v').currentTime > 9);
await key(p, 13); await sleep(2700); await p.evaluate(() => { document.getElementById('toast').style.display = 'none'; });
await shot(p, '03-player'); await hold(p, 13); await sleep(300); await shot(p, '04-options');
await key(p, 10009); await key(p, 10009); await sleep(500);
await p.evaluate(() => __app.open('tasks')); await at(p, () => __app.view().kind === 'tasks' && __app.view().at); await sleep(600); await shot(p, '05-cloud');
await br.close(); srv.close();
