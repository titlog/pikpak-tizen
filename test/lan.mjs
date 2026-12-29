/* 局域网里的假 PikPak，给电视走查用（zsh tools/deploy.sh --walk）。没有账号也能让电视上的真应用把登录、列表、播放、跳转、字幕走一遍。
 *   node test/lan.mjs            接口和 CDN 都在 :8094；电视按 CDN 的主机名分别开连接，主机名用 nip.io 指回这台电脑
 * 照欧洲到新加坡的样子拖慢：新连接多等一个 TCP + TLS 握手，每个请求首字节 RTT 毫秒，一条连接开头 128KB 快、之后 RATE 字节/秒。
 * 内容是 fake.mjs 的那个网盘再加几部真片子（Blender 的 Sintel，CC BY 3.0）。日志：每 10 秒一行 CDN 出去了多少、几条连接。 */
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import { api, add, cloudSub, thumb, knobs, seen, net, events, CORS, MEDIA, resetTokens } from './fake.mjs';

const PORT = Number(process.env.PORT || 8094), RTT = Number(process.env.RTT || 160), RATE = Number(process.env.RATE || 1.2 * 1048576);
const ip = process.env.HOST_IP || Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal).address;
net.cdn = h => `http://${h}.${ip}.nip.io:${PORT}`;
net.thumb = net.sub = `http://${ip}:${PORT}/static`;
const S = [['1080P', 'sintel1080.ts', 1920, 818, 3.2e6], ['480P', 'sintel480.ts', 854, 364, 8e5]];
/* id 前面带 W：走查按编号找 */
const dir = add('', 'Sintel (2010) 1080p', { id: 'Wdir', days: 0.2 });
add(dir, 'Sintel.2010.1080p.mkv', { id: 'Wsintel', path: 'tg/readme/sintel_part.mkv', dur: 62, w: 1920, h: 818, days: 0.2, coded: true, variants: S });
add(dir, 'Sintel.2010.1080p.chs.srt', { id: 'Wsub', sub: true, path: 'tg/readme/Sintel.2010.1080p.chs.srt', days: 0.2 });
add('', 'Sintel 4K HEVC 10bit EAC3.mkv', { id: 'W4k', path: 'hevc4k10.mkv', dur: 60, w: 3840, h: 1636, days: 0.3, coded: true, variants: S });
add('', '坏掉的文件.mkv', { id: 'Wbad', path: 'broken.mkv', dur: 600, w: 1920, h: 1080, days: 0.4 });
add('', 'EAC3 音轨.mkv', { id: 'Weac3', path: 'tg/mkv/m_eac3.mkv', dur: 60, w: 1280, h: 720, days: 0.5 });
/* 苹果写法：视频条目末尾补 4 个 0，原样进 init 段会被整段拒收（telegram-tizen/test/gen-extras.mjs 造的） */
add('', '苹果写法.mov', { id: 'Wqt', path: 'tg/q_qt_tail.mov', dur: 12, w: 640, h: 360, days: 0.52 });
/* DTS + AC-3 两条：电视放得了 AC-3，该放原画的那条，不该换转码 */
add('', 'DTS 加 AC3.mkv', { id: 'Wdtsac3', path: 'tg/mkv/m_dts.mkv', dur: 20, w: 1280, h: 720, days: 0.55, coded: true });
add('', '图形字幕 PGS.mkv', { id: 'Wpgs', path: 'tg/mkv/m_pgs.mkv', dur: 60, w: 1280, h: 720, days: 0.6 });
add('', '不给地址的 2.mkv', { id: 'Wnolink', path: 'ep1.mp4', dur: 12, w: 1280, h: 720, days: 0.45, nolink: true });

const fresh = events.map(e => ({ ...e }));        // 每轮走查开头还原播放记录，不用重启
const sleep = ms => new Promise(r => setTimeout(r, ms));
let conns = 0, out = 0, peak = 0, upload = '';
/* 新连接（socket）开了几个、按主机名分：看电视对一个主机名开几条 */
const byHost = {};
const live = {};
async function cdn(u, req, res) {
  const host = req.headers.host.split('.')[0];
  live[host] = (live[host] || 0) + 1; conns++; peak = Math.max(peak, conns);
  const hh = byHost[req.headers.host] = byHost[req.headers.host] || { now: 0, max: 0 }; hh.max = Math.max(hh.max, ++hh.now);
  let gone = false; res.on('close', () => { gone = true; });
  try {
    if (!req.socket.warm) { req.socket.warm = true; await sleep(RTT * 2); }      // 新连接：TCP + TLS
    if (knobs.dead === host) { while (!gone) await sleep(200); return; }
    await sleep(RTT);
    if (gone) return;
    if (live[host] > 8) { seen.s503++; res.writeHead(503, { ...CORS, 'x-xos-err-desc': '1' }).end(); return; }
    if (u.searchParams.get('sign') !== knobs.sig) { seen.s403++; res.writeHead(403, CORS).end(); return; }
    const f = MEDIA + u.searchParams.get('fid'), size = fs.statSync(f).size, m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const a = m ? +m[1] : 0, b = m && m[2] ? Math.min(+m[2], size - 1) : size - 1;
    res.writeHead(m ? 206 : 200, { ...CORS, 'content-type': 'application/octet-stream', 'content-length': b - a + 1, ...(m ? { 'content-range': `bytes ${a}-${b}/${size}` } : {}) });
    const fd = fs.openSync(f, 'r'), t0 = Date.now();
    for (let p = a, n = 0; p <= b && !gone;) {
      const buf = Buffer.alloc(Math.min(32768, b - p + 1));
      fs.readSync(fd, buf, 0, buf.length, p);
      p += buf.length; n += buf.length; out += buf.length;
      if (!res.write(buf)) await new Promise(r => { res.once('drain', r); res.once('close', r); });
      const due = Math.max(0, n - 131072) / RATE * 1000 - (Date.now() - t0);
      if (due > 0) await sleep(due);
    }
    fs.closeSync(fd);
    res.end();
  } finally { live[host]--; conns--; hh.now--; }
}
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, { ...CORS, 'access-control-allow-methods': '*' }).end(); return; }
  if (/^dl-/.test(req.headers.host || '')) { cdn(u, req, res); return; }
  let body = ''; for await (const c of req) body += c;
  let a;
  if (u.pathname === '/v1/upload') { upload = body; fs.writeFileSync(new URL('../logs/upload.json', import.meta.url), body); a = { status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'walk' + body.length }) }; }      // 诊断日志：冒充接收端，留一份看
  else if (u.pathname === '/knob') {        // 走查自己拧：/knob?sig=v2、/knob?dead=dl-z01a-0053、/knob?reset=1
    if (u.searchParams.get('reset')) { resetTokens(); events.splice(0, events.length, ...fresh.map(e => ({ ...e }))); Object.assign(knobs, { sig: 'v1', dead: null, confirmAfter: 2 }); Object.assign(seen, { plays: [], s403: 0, s503: 0, bad: [], refresh: 0 }); }
    for (const k of ['sig', 'dead']) if (u.searchParams.has(k)) knobs[k] = u.searchParams.get(k) || null;
    a = { status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ plays: seen.plays.slice(-5), s403: seen.s403, s503: seen.s503, bad: seen.bad, peak, upload }) };
  } else if (u.pathname === '/static/cloud.srt') a = cloudSub();
  else if (u.pathname.startsWith('/static/')) a = thumb(u);
  else {
    const m = /^\/(user|api-drive)(\/.*)$/.exec(u.pathname);
    if (!m) { res.writeHead(404, CORS).end(); return; }
    await sleep(RTT);
    let b = {}; try { b = JSON.parse(body || '{}'); } catch {}
    a = api(req.method, new URL('http://x' + m[2] + u.search), req.headers, b);
  }
  res.writeHead(a.status, a.headers).end(a.body);
}).listen(PORT, () => console.log(`假 PikPak http://${ip}:${PORT}  RTT=${RTT}ms 单连接 ${(RATE / 1048576).toFixed(1)}MB/s`));
let was = 0;
setInterval(() => { if (out !== was) { console.log(`${new Date().toTimeString().slice(0, 8)} CDN 出去 ${((out - was) / 1048576 / 10).toFixed(1)} MB/s，同时最多 ${peak} 条，一个主机名最多 ${Math.max(0, ...Object.values(byHost).map(h => h.max))} 条`); was = out; peak = conns; for (const h in byHost) if (!byHost[h].now) delete byHost[h]; else byHost[h].max = byHost[h].now; } }, 10000);
