/* 桌面上走一遍整个应用：真的 app/，PikPak 换成 fake.mjs。按键和遥控器一样派发，截图在 logs/ui-*.png。
 *   node test/ui.mjs            全部
 *   ONLY=play node test/ui.mjs  只跑一段：login browse play subs alt dts error opts cdn old next tasks search update expire lang
 *   SHOW=1 看着跑 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { chromePath } from './chrome.mjs';
import { handle, knobs, seen, ids, resetTokens } from './fake.mjs';
const { chromium } = createRequire(os.homedir() + '/code/tizen/douyin-tizen/spike/desktop-harness/package.json')('playwright-core');

const ROOT = new URL('..', import.meta.url).pathname, only = process.env.ONLY;
fs.mkdirSync(ROOT + 'logs', { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const serve = {};           // 顶替 app/ 里的某个文件，或者多给一个
const srv = http.createServer((q, r) => {
  const p0 = new URL(q.url, 'http://x').pathname, f = path.join(ROOT, 'app', decodeURIComponent(p0));
  if (serve[p0]) { r.writeHead(200, { 'content-type': TYPES[path.extname(p0)] || 'application/octet-stream' }).end(typeof serve[p0] === 'function' ? serve[p0]() : serve[p0]); return; }
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404).end(); return; }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
}).listen(0);
await new Promise(r => srv.once('listening', r));
const URL0 = `http://127.0.0.1:${srv.address().port}/index.html`;
const browser = await chromium.launch({ executablePath: chromePath(), headless: !process.env.SHOW, args: ['--autoplay-policy=no-user-gesture-required', '--disable-web-security'] });

let good = 0, bad = 0;
const ok = (c, what, more) => { if (c) { good++; console.log('  ✓ ' + what); } else { bad++; console.log('  ✗ ' + what + (more !== undefined ? '：' + (typeof more === 'string' ? more : JSON.stringify(more)) : '')); } return !!c; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const K = { ok: 13, back: 10009, up: 38, down: 40, left: 37, right: 39 };

let ctx, page, logs = [];
async function open(o = {}) {
  if (ctx && !o.keep) { await ctx.close(); ctx = null; }
  if (!ctx) { resetTokens(); await sleep(300); seen.cdnNow = 0; ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: o.lang || 'zh-CN' }); }
  logs = [];
  page = await ctx.newPage();
  page.on('console', m => { logs.push(m.text()); if (process.env.LOG) console.log('    ' + m.text()); });
  page.on('pageerror', e => { logs.push('pageerror ' + e.message); console.log('  !! ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 3).join('\n')); });
  await page.route(/^https:\/\//, handle);
  if (o.session !== false && !o.keep) await page.addInitScript(() => { if (!sessionStorage.x) { sessionStorage.x = 1; localStorage.setItem('pp.session.v1', JSON.stringify({ at: 'OLD', rt: 'RT0', sub: 'U1', exp: 0, did: 'a'.repeat(32) })); } });
  if (o.init) await page.addInitScript(o.init);
  await page.goto(URL0);
}
const has = re => logs.some(l => re.test(l));
const app = (f, a) => page.evaluate(([s, x]) => (0, eval)('(' + s + ')')(window.__app, x), [f.toString(), a]);
const press = async (k, ms = 60) => { await page.evaluate(k => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: k, bubbles: true })), k); await sleep(ms); await page.evaluate(k => document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: k, bubbles: true })), k); await sleep(40); };
/* 按住：遥控器每 100ms 重复一次 keydown */
const holdKey = async (k, ms) => { for (let t = 0; t < ms; t += 100) { await page.evaluate(k => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: k, repeat: true, bubbles: true })), k); await sleep(100); } await page.evaluate(k => document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: k, bubbles: true })), k); await sleep(40); };
async function until(f, ms = 10000, a) { const t = Date.now(); let v; while (Date.now() - t < ms) { try { v = await app(f, a); } catch (e) { v = null; } if (v) return v; await sleep(80); } return v; }
const text = s => page.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent.trim() : null; }, s);
const shot = n => page.screenshot({ path: `${ROOT}logs/ui-${n}.png` });
const names = () => app(a => a.view().items.map(x => x.name));
const loaded = kind => until((a, k) => a.view() && a.view().kind === k && a.view().at && !a.view().loading, 8000, kind);
/* 播放头真的在走才算放出来了 */
async function playing(ms = 15000) {
  const t = Date.now(); let last = -1;
  while (Date.now() - t < ms) {
    const s = await page.evaluate(() => ({ t: document.getElementById('v').currentTime, p: document.getElementById('v').paused, s: window.__app.shown() }));
    if (s.s && !s.p && last >= 0 && s.t > last + 0.05) return s.t;
    last = s.t; await sleep(150);
  }
  return 0;
}
const at = () => page.evaluate(() => document.getElementById('v').currentTime);
const openFile = id => app((a, id) => { const go = (l) => l.find(x => x.id === id); a.play(go(a.view().items)); }, id);
async function folder(id) {       // 从根目录点进一个文件夹
  await app(a => a.open('folder')); await loaded('folder');
  await app((a, id) => { const v = a.view(); v.touched = true; v.focus = v.items.findIndex(x => x.id === id); }, id);
  await press(K.ok); await until((a, id) => a.view().id === id && a.view().at, 8000, id);
}

const parts = {
  async login() {
    knobs.confirmAfter = 1;
    await open({ session: false });
    ok(await until(a => a.screen() === 'login'), '没登录：停在扫码页');
    await page.waitForSelector('#qr svg', { timeout: 8000 });
    await shot('login');
    ok(/后换一张/.test(await text('#qr-left')), '码下面有倒计时', await text('#qr-left'));
    ok(await until(a => a.screen() === 'home', 12000), '手机上确认之后自己进主页');
    ok(await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('pp.session.v1')); return !!s.rt && s.sub === 'U1' && s.did.length === 32; }), '登录存下来了');
    ok(!logs.some(l => /AT\d|RT\d|AbCdEf|DC"/.test(l)), '日志里没有令牌、登录码');
    await loaded('continue');
    await page.close();
    await open({ keep: true });
    ok(await until(a => a.screen() === 'home'), '再打开不用再扫');
  },
  async browse() {
    await open();
    await loaded('continue');
    ok(await app(a => [[1920, 818, '1080p'], [1920, 1080, '1080p'], [3840, 1608, '4K'], [1280, 536, '720p'], [1440, 1080, '1080p'], [1080, 1920, '1080p'], [854, 364, '480p'], [640, 480, '480p'], [2560, 1440, '1440p']].every(([w, h, r]) => a.resName(w, h) === r)), '清晰度叫得对（宽银幕、竖屏、4:3）', await app(a => [[1920, 818], [1920, 1080], [3840, 1608], [1280, 536], [1440, 1080], [1080, 1920], [854, 364], [640, 480], [2560, 1440]].map(x => a.resName(...x))));
    ok(seen.refresh > 0 && seen.captcha > 0, '令牌过期先续、要验证令牌就去换', { refresh: seen.refresh, captcha: seen.captcha });
    ok((await names()).join() === '黑鹰坠落 国语 高清.mp4,测试剧.S01E01.1080p.mp4', '继续观看：最近放的在前', await names());
    ok(await page.evaluate(() => { const p = document.querySelector('#c0 .prog'); return p && Math.abs(parseFloat(p.style.width) - 25) < 1; }), '进度条是手机上看到的 25%');
    await sleep(300); await shot('continue');
    await press(K.left); await sleep(400);
    ok(await app(a => a.zone()) === 'rail', '第一列按左打开左边一栏');
    ok(/3\.2 TB/.test(await text('#rail-who') || ''), '栏里有用量', await text('#rail-who'));
    await shot('rail');
    await press(K.down); await press(K.down); await press(K.ok);
    await loaded('folder');
    const root = await names();
    ok(root[0] === 'The.Last.Emperor.1987.1080p.BluRay.x264' && root[1] === '黑鹰坠落 国语 高清.mp4', '全部文件：新的在前', root);
    await sleep(300); await shot('files');
    await press(K.ok); await until(a => a.path().length === 2 && a.view().at);
    ok((await names()).join() === 'The.Last.Emperor.1987.1080p.BluRay.x264.mkv', '进文件夹：只列放得了的', await names());
    ok(await app(a => a.view().other) === 2, '广告文件数着、不列出来');
    ok(await text('#crumb') === '全部文件 / The.Last.Emperor.1987.1080p.BluRay.x264', '标题是路径', await text('#crumb'));
    await press(K.back);
    ok(await app(a => a.path().length === 1 && a.view().focus === 0), '返回到上一层');
    await folder(ids.show);
    ok((await names()).map(x => x.slice(4, 10)).join() === 'S01E01,S01E02,S01E10', '文件夹里按名字、数字按大小', await names());
    ok(await app(a => a.view().subs.length) === 1, '字幕文件不占格子');
    await folder(ids.many);
    ok(await app(a => a.view().items.length) === 700, '700 个文件翻页取全');
    for (let i = 0; i < 12; i++) await press(K.down, 5);
    await sleep(250);          // 滚动有 0.12 秒的动画
    ok(await page.evaluate(() => document.querySelectorAll('.card').length) <= 30 && await app(a => a.view().focus) === 36, '只画附近几排', await page.evaluate(() => document.querySelectorAll('.card').length));
    ok(await page.evaluate(() => { const r = document.querySelector('.card.focus').getBoundingClientRect(); return r.top >= 100 && r.bottom <= 1080; }), '光标那格整个在屏幕里');
    await folder(ids.empty);
    await until(() => !!document.getElementById('empty').textContent, 3000);
    ok(/没有视频/.test(await text('#empty')) && /1 个/.test(await text('#empty')), '空的说清楚', await text('#empty'));
    await shot('empty');
    // 长按：加星标、删除
    await app(a => a.open('folder')); await loaded('folder');
    await holdKey(K.ok, 1200);
    ok(await app(a => a.screen()) === 'panel', '按住确认出菜单，自动重复没有误按', await app(a => a.screen()));
    await shot('itemmenu');
    await press(K.ok); await sleep(300);
    ok(seen.stars.length === 1 && /^star/.test(seen.stars[0]), '加星标', seen.stars);
    await app(a => { const v = a.view(); v.focus = v.items.findIndex(x => /只有压缩包/.test(x.name)); });
    await holdKey(K.ok, 900); await press(K.down); await press(K.ok);
    ok(/删除/.test(await text('#panel-h')), '删除先问', await text('#panel-h'));
    await press(K.ok); ok(seen.trashed.length === 0 && await app(a => a.screen()) === 'home', '默认停在「不删」');
    await holdKey(K.ok, 900); await press(K.down); await press(K.ok); await press(K.down); await press(K.ok); await sleep(300);
    ok(seen.trashed[0] === ids.empty && !(await names()).includes('只有压缩包'), '删了就从列表里去掉');
  },
  async play() {
    await open();
    await app(a => a.open('folder')); await loaded('folder');
    const p0 = seen.plays.length;
    await app((a, id) => { const v = a.view(); v.focus = v.items.findIndex(x => x.id === id); }, ids.long);
    await press(K.ok);
    ok(await app(a => a.screen()) === 'player', '按确认开始放');
    const t = await playing();
    ok(t > 1790 && t < 1805, '从手机上看到的 30:00 接着放', t);
    const mx = await app(a => a.stats().max); ok(mx === 6, '几条连接一起取，一共不超过 6 条', mx);
    await sleep(500); await shot('play');
    await press(K.right); await press(K.right); await sleep(1500);
    const t2 = await playing();
    ok(t2 > t + 20 && t2 < t + 50, '右键两下快进 30 秒', [t, t2]);
    await press(K.ok); await sleep(200);
    ok(await page.evaluate(() => document.getElementById('v').paused), '确认暂停');
    await press(K.ok); ok(await playing() > 0, '再按接着放');
    await holdKey(K.ok, 900);
    ok(await app(a => !!a.menu()), '按住确认出菜单');
    await shot('menu');
    await press(K.back);
    await press(K.back); await sleep(300);
    ok(await app(a => a.screen()) === 'home', '返回回列表');
    ok(seen.plays.length > p0 && seen.plays.at(-1)[0] === ids.long && seen.plays.at(-1)[1] > 1800 && seen.plays.at(-1)[2] === 7200, '看到哪报给 PikPak 了', seen.plays.at(-1));
    ok(!logs.some(l => /sign=|fid=|https:\/\/dl-/.test(l)), '日志里没有签名地址');
    // 同一部再打开：头有缓存
    logs.length = 0; await press(K.ok); await playing();
    ok(has(/头有缓存/), '再打开用缓存的头');
    await press(K.back);
  },
  async subs() {
    await open();
    await folder(ids.show);
    await app((a, id) => a.play(a.view().items.find(x => x.id === id), { startAt: 0 }), ids.ep1); await playing();
    ok(await until(a => /^f:/.test(a.subs().on), 5000), '同一集的字幕文件自动开', await app(a => a.subs().files.map(f => f.name)));
    await sleep(1500); ok(/文件夹里的字幕/.test(await text('#sub')), '字幕画出来了', await text('#sub')); await shot('subs');
    await press(K.back);
    await app(a => a.open('continue')); await loaded('continue');
    await app((a, id) => a.play(a.view().items.find(x => x.id === id), { startAt: 0 }), ids.long); await playing();
    ok(await until(a => /^c:/.test(a.subs().on), 5000), '没有别的就用云端的中文字幕', await app(a => a.subs().files.length));
    await sleep(1000); ok(/云端字幕第一句/.test(await text('#sub')), '云端字幕画出来了', await text('#sub'));
    await press(K.back);
    await folder(ids.movie); await press(K.ok); await playing();
    await until(a => a.subs().decided);
    ok((await app(a => a.subs().embList.length)) > 0, 'MKV 里带的字幕认出来了', await app(a => a.subs().embList));
    ok((await app(a => a.tracks().audio.length)) > 1, '几条音轨都在', await app(a => a.tracks().audio.map(x => x.lang)));
    await holdKey(K.ok, 900); await shot('menu-mkv'); await press(K.back); await press(K.back);
  },
  async alt() {
    await open();
    await app(a => a.open('folder')); await loaded('folder');
    await openFile(ids.avi);
    ok(await playing() > 0, 'AVI：直接放转码的'); ok(await app(a => a.alt() && a.alt().q) === '720P', '挑最大的转码档');
    ok(!seen.hosts['dl-z01a-0041'] || !logs.some(l => /原画，/.test(l)), '没去碰原画');
    await press(K.back);
    await openFile(ids.long); const t = await playing();
    await holdKey(K.ok, 900);
    const i = await app(a => a.menu().rows.findIndex(r => /480P/.test(r.label || '')));
    ok(i > 0, '菜单里有 480P');
    await app((a, i) => { a.menu().at = i; }, i); await press(K.ok);
    ok(await until(a => a.alt() && a.alt().q === '480P'), '换到 480P');
    await press(K.back);
  },
  async dts() {
    await open();
    await app(a => a.open('folder')); await loaded('folder');
    await openFile(ids.dts);
    ok(await until(a => a.alt() && a.shown(), 15000) && await playing() > 0, '只有 DTS 的：换转码的，有声音', logs.slice(-6));
    ok(has(/没有放得了的声音/), '日志说了为什么换');
    await press(K.back);
    await openFile(ids.raw); ok(await playing() > 0, '没有转码的 MKV 照放原画'); await press(K.back);
    /* 上一部刚下完、还在等缓冲排空时换片（播放引擎的 finish）：以前会把下一部的流结束掉 */
    let n = 0;
    for (let i = 0; i < 6; i++) { await openFile(ids.avi); await playing(); await sleep(100 + i * 90); await press(K.back, 5); await openFile(ids.raw); if (await playing(6000) > 0) n++; await press(K.back); }
    ok(n === 6, '下完一部马上换片，来回六次都放得出来', n);
  },
  async error() {
    await open();
    await app(a => a.open('folder')); await loaded('folder');
    await openFile(ids.nolink);
    await page.waitForFunction(() => document.getElementById('perr').style.display === 'block', null, { timeout: 8000 });
    ok(/没给播放地址/.test(await text('#perr')) && await page.evaluate(() => !!document.querySelector('#perr svg')), '放不了：说原因，给一个留 issue 的码', await text('#perr')); await shot('error');
    ok(/^https:\/\/github\.com\/titlog\/pikpak-tizen\/issues\/new\?body=TV%20code/.test(await page.evaluate(() => { let t; const q = QR.encode; QR.encode = x => { t = x; return q(x); }; __app.issue(); QR.encode = q; return t; })), '码里是开好的 issue，带着电视编号');
    await press(K.back); ok(await app(a => a.screen()) === 'home', '返回回列表');
  },
  async opts() {
    await open(); await loaded('continue');
    await press(K.left); for (let i = 0; i < 6; i++) await press(K.down); await press(K.ok); await sleep(300);
    ok(await app(a => a.screen()) === 'panel' && /正在运行/.test(await text('#panel-status')) && /编号/.test(await text('#panel-status')), '设置：下面写着版本和电视编号', await text('#panel-status')); await shot('opts');
    for (let i = 0; i < 2; i++) await press(K.down);
    await press(K.ok); ok(/关着/.test(await text('#panel-status')) && await page.evaluate(() => localStorage.getItem('pp.diag.off') === '1'), '诊断日志关得掉', await text('#panel-status'));
    await press(K.down); await press(K.ok); ok(/先把它打开/.test(await text('#panel-status')), '关着时按上传：说清楚');
    await press(K.up); await press(K.ok); ok(await page.evaluate(() => localStorage.getItem('pp.diag.off') === null), '再打开');
    await press(K.up); await press(K.ok); ok(/排序/.test(await text('#panel-h')), '文件排序'); await press(K.down); await press(K.ok);
    ok(await app(a => a.panel() && a.panel().at) === 1 && /按名字/.test(await text('#panel-list')), '选完回到设置那一行', await text('#panel-list'));
    for (let i = 0; i < 4; i++) await press(K.down);
    await press(K.ok); ok(/退出登录/.test(await text('#panel-h')), '退出先问'); await press(K.down);
    await Promise.all([page.waitForNavigation({ timeout: 8000 }), press(K.ok)]).catch(() => {});
    ok(await until(a => a.screen() === 'login', 8000), '退出登录：回扫码页');
    ok(await page.evaluate(() => !localStorage.getItem('pp.session.v1') && !localStorage.getItem('pp.progress.v1')), '本地的登录、看到哪都清了');
  },
  async cdn() {
    await open();
    await app(a => a.open('folder')); await loaded('folder');
    await openFile(ids.long); await playing();
    const r0 = seen.s403;
    knobs.sig = 'v2';                                       // 签名作废：下一个请求 403，重新取地址接着放
    await app(a => a.seek(5000)); await sleep(500);
    ok(await playing() > 4900, '签名过期：重新取地址，跳转照样放', [await at(), seen.s403 - r0]);
    ok((await app(a => a.stats().renew)) === 1, '几条连接一起 403，只重取一次地址', await app(a => a.stats()));
    knobs.cut = 7; await app(a => a.seek(6000)); await sleep(500);
    ok(await playing() > 5900, '被掐短的份重取，不喂坏数据'); ok(!has(/解码出错|code=/), '没有解码错误');
    knobs.cut = 0; await press(K.back);
    knobs.dead = 'dl-z01a-0053'; seen.hosts = {};
    await openFile(ids.raw);
    ok(await playing(40000) > 0, '主机不出声：换一台接着放', await app(a => a.stats()));
    knobs.dead = null; await press(K.back);
    knobs.rate = 300 * 1024; knobs.lat = 160;               // 像欧洲到新加坡：一条连接 300KB/s
    const t0 = Date.now(); await app((a, id) => a.play(a.view().items.find(x => x.id === id), { startAt: 0 }), ids.raw); await playing(30000);
    console.log(`    单连接 300KB/s、延迟 160ms：${((Date.now() - t0) / 1000).toFixed(1)} 秒出画面`);
    await sleep(6000); const st = await app(a => a.stats());
    ok(st.bytes / (Date.now() - t0) * 1000 > 900 * 1024, '几条连接合起来远快过一条', Math.round(st.bytes / (Date.now() - t0) * 1000 / 1024) + 'KB/s');
    knobs.rate = 0; knobs.lat = 30; await press(K.back);
  },
  async old() {
    /* Tizen 5.0（Chromium 63）没有 AbortController：compat.js 顶上 */
    await open({ init: () => { delete window.AbortController; delete window.AbortSignal; } });
    await app(a => a.open('folder')); await loaded('folder'); await openFile(ids.raw);
    ok(await page.evaluate(() => !/native/.test(window.AbortController.toString())) && await playing() > 0, '没有 AbortController 的引擎照样放');
    await app(a => a.seek(40)); ok(await playing() > 39, '也能跳转'); await press(K.back);
  },
  async next() {
    await open();
    ok(await app(a => [['测试剧.S01E02.1080p.mp4', 1002], ['[组] Show - 05 [1080p].mkv', 5], ['第十二集.mp4', 12], ['Movie.2019.1080p.mkv', null], ['03.mp4', 3]].every(([n, e]) => { const r = a.episodeOf({ name: n }); return e === null ? !r : r && r.ep === e; })), '集数认得对',
       await app(a => ['测试剧.S01E02.1080p.mp4', '[组] Show - 05 [1080p].mkv', '第十二集.mp4', 'Movie.2019.1080p.mkv', '03.mp4'].map(n => a.episodeOf({ name: n }))));
    await folder(ids.show);
    await app((a, id) => a.play(a.view().items.find(x => x.id === id), { startAt: 0 }), ids.ep1); await playing();
    await app(a => a.seek(11)); await page.waitForSelector('#upnext.on', { timeout: 15000 }).catch(() => {});
    ok(/S01E02/.test(await text('#upnext-t') || ''), '放完问要不要接着放第 2 集', await text('#upnext-t')); await shot('upnext');
    await press(K.ok); ok(await until((a, id) => a.playing() && a.playing().id === id, 5000, ids.ep2) && await playing() > 0, '确认：放第 2 集');
    await press(K.back); await sleep(200);
    ok(await app((a, id) => a.view().items[a.view().focus].id === id, ids.ep2), '回列表时光标在第 2 集上');
    ok(await page.evaluate(() => document.querySelector('#c0 .prog').style.width === '100%'), '第 1 集标成看完了');
  },
  async tasks() {
    await open();
    await app(a => a.open('tasks')); await loaded('tasks'); await sleep(300); await shot('tasks');
    ok(/42%/.test(await text('#c1 .meta')) && /没下成/.test(await text('#c2 .meta')), '正在下的有进度、没下成的说原因', [await text('#c1 .meta'), await text('#c2 .meta')]);
    await press(K.ok); ok(await app(a => a.screen()) === 'ask', '第一格是添加链接'); await sleep(100);
    await page.keyboard.type('hello'); await press(K.ok); ok(/magnet/.test(await text('#ask-msg')), '不是链接的说清楚');
    await page.evaluate(() => { document.getElementById('ask-in').value = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567'; });
    await shot('addlink'); await press(K.ok); await sleep(600);
    ok(seen.added.length === 1 && await app(a => a.screen()) === 'home', '磁力加上了', seen.added);
    ok(!logs.some(l => /btih/.test(l)), '磁力不进日志');
  },
  async search() {
    await open(); await loaded('continue');
    await press(K.left); for (let i = 0; i < 5; i++) await press(K.down); await press(K.ok); await sleep(150);
    ok(await app(a => a.screen()) === 'ask', '搜索框打开'); await page.keyboard.type('emperor 1987'); await press(K.ok);
    await loaded('search'); ok((await names()).length === 2, '整个网盘里按名字找，几个词都要有', await names()); await sleep(200); await shot('search');
  },
  /* 自动更新从头到尾：查到 → 下载 → 验签 → 下次打开跑的就是新代码；坏的更新包退得回来。钥匙是临时的，boot.js 里的公钥跟着换 */
  async update() {
    const dir = fs.mkdtempSync(os.tmpdir() + '/pp-up-'), base = `http://127.0.0.1:${srv.address().port}/up/`;
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1', publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'x' } });
    fs.writeFileSync(dir + '/k', privateKey, { mode: 0o600 }); fs.writeFileSync(dir + '/p', 'x');
    const make = v => { execFileSync('node', [ROOT + 'tools/update-release.mjs', '--worktree', '--version', v, '--base', base, '--out', dir, '--key', dir + '/k', '--pass', dir + '/p']); };
    make('9.0.0');
    serve['/js/boot.js'] = fs.readFileSync(ROOT + 'app/js/boot.js', 'utf8').replace(/var PUBKEY = "[^"]+"/, `var PUBKEY = "${publicKey.toString('base64')}"`);
    serve['/js/config.js'] = `var REPORT_TO = "http://127.0.0.1:9", UPDATE_MANIFEST = "${base}manifest.json", DIAG_TO = "off", SELFTEST = "", PP_FAKE = "";`;
    serve['/up/manifest.json'] = () => fs.readFileSync(dir + '/manifest.json');
    serve['/up/bundle-9.0.0.json'] = () => fs.readFileSync(dir + '/bundle-9.0.0.json');
    await open(); await loaded('continue');
    ok(await page.evaluate(() => Boot.info().running) === (/version="([\d.]+)"\s+viewmodes/.exec(fs.readFileSync(ROOT + 'app/config.xml', 'utf8')) || [])[1], '先跑的是安装包');
    ok(/已下载 9\.0\.0/.test(await page.evaluate(() => new Promise(r => Update.check(r)))), '查到 9.0.0，下载好了');
    await page.close(); await open({ keep: true });
    ok(await until(() => Boot.info().running === '9.0.0', 8000), '再打开跑的是 9.0.0'); await loaded('continue');
    ok(await page.evaluate(() => [...document.scripts].filter(s => /^blob:/.test(s.src)).length) > 10 && (await names()).length >= 2, '代码从更新包来，界面照常');
    ok(/已更新到 9\.0\.0/.test(await text('#toast')) || has(/已更新到|更新 9\.0\.0/), '提示已更新'); await sleep(2300);
    ok(await page.evaluate(() => localStorage.getItem('pp.update.booting') === null), '走到主页：这一版记成好的');
    /* 别的钥匙签的：不收 */
    const real = fs.readFileSync(dir + '/manifest.json', 'utf8');
    make('9.1.0'); const m = JSON.parse(fs.readFileSync(dir + '/manifest.json', 'utf8')); m.sig = JSON.parse(real).sig; fs.writeFileSync(dir + '/manifest.json', JSON.stringify(m));
    ok(/签名不对/.test(await page.evaluate(() => new Promise(r => Update.check(r)))), '签名对不上的：不收');
    /* 一打开就出错的更新：退回安装包、标坏 */
    await page.evaluate(() => { const k = 'pp.update.bundle', b = JSON.parse(localStorage.getItem(k)); b.files['js/app.js'] = 'throw new Error("坏的更新")'; localStorage.setItem(k, JSON.stringify(b)); });
    const was = logs; await page.close(); await open({ keep: true }); await sleep(600); logs = logs.filter(l => !/坏的更新/.test(l));
    await page.close(); await open({ keep: true });
    ok(await until(() => Boot.info().running !== '9.0.0' && Boot.isBad('9.0.0'), 8000) && await until(a => a.screen() === 'home'), '启动就坏的更新：下次打开退回安装包，照常能用');
    for (const k in serve) delete serve[k]; fs.rmSync(dir, { recursive: true });
  },
  async expire() {
    await open(); await loaded('continue');
    knobs.refreshDies = true; await page.evaluate(() => { const k = 'pp.session.v1', s = JSON.parse(localStorage.getItem(k)); s.exp = 0; localStorage.setItem(k, JSON.stringify(s)); });
    await page.close(); await open({ keep: true });
    ok(await until(a => a.screen() === 'login', 8000), '续期令牌被拒：回扫码页'); ok(/过期/.test(await text('#login-note')), '说清楚要重扫', await text('#login-note'));
    knobs.refreshDies = false;
    /* 续期被 403（不是令牌的错）：头两次留着登录，第三次回扫码页 —— 1.0.0 就卡在这里，什么都放不了也不说 */
    await open(); await loaded('continue'); knobs.refreshNo = true;
    const tries = await page.evaluate(async () => { const out = []; for (let i = 0; i < 3; i++) { await PP._refresh().catch(() => {}); out.push(PP.signedIn()); } return out; });
    ok(tries.join() === 'true,true,false' && await until(a => a.screen() === 'login', 5000), '续期连着三次 403：回扫码页', tries);
    knobs.refreshNo = false;
    knobs.offline = true; await open(); await sleep(4000);
    ok(await app(a => a.screen()) === 'home' && /没取到/.test(await text('#empty')), '断网：留在主页、登录不丢', await text('#empty')); await shot('offline');
    knobs.offline = false; await press(K.ok); ok(await loaded('continue') && (await names()).length > 0, '网回来按确认就好');
  },
  async lang() {
    await open({ lang: 'en-GB' }); await loaded('continue'); await press(K.left); await sleep(300); await shot('en-rail');
    ok(/Continue watching/.test(await text('#rail-list')), '英文系统是英文界面');
    for (let i = 0; i < 6; i++) await press(K.down); await press(K.ok); await sleep(200); await shot('en-opts');
    ok(!/[\u4e00-\u9fff]/.test((await text('#panel .box')).replace('中文', '').replace('测试账号', '')), '设置页没有漏翻的', await text('#panel .box'));
  },
};
for (const [name, f] of Object.entries(parts)) {
  if (only && !only.split(',').includes(name)) continue;
  console.log('— ' + name);
  Object.assign(knobs, { lat: 30, rate: 0, sig: 'v1', dead: null, cut: 0, refreshDies: false, refreshNo: false, offline: false });
  seen.cdnMax = 0;
  try { await f(); } catch (e) { ok(false, name + ' 抛了', e.message.split('\n')[0]); console.log(logs.slice(-8).map(l => '    ' + l).join('\n')); }
  const js = logs.filter(l => /onerror|pageerror/.test(l));
  if (js.length) ok(false, '页面有 js 错误', js.slice(0, 3));
}
ok(seen.bad.length === 0, '发给 PikPak 的请求都像样', [...new Set(seen.bad)]);
console.log(`${good} 过，${bad} 不过`);
await browser.close(); srv.close();
process.exit(bad ? 1 : 0);
