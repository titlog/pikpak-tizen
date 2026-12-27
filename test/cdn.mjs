/* 数据源（app/js/cdn.js）在 node 里对着造出来的线路跑：字节对不对、几条连接、份多大、出错怎么救。
 * 时间按 20 倍快放，线路模型：首字节 rtt 毫秒，之后每条连接 rate 字节/毫秒；cliff = 一个请求超过这么多字节之后掉到 slow。
 *   node test/cdn.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const FAST = 20, KB = 1024, MB = 1048576;
const src = fs.readFileSync(new URL('../app/js/cdn.js', import.meta.url), 'utf8');
/* 内容：第 i 个字节 = i 的几位搅一搅，错位一个字节都看得出来 */
const byte = i => (i * 31 + (i >>> 8) * 7 + (i >>> 16)) & 255;

function world(line) {
  const logs = [], w = { now: 0, max: 0, reqs: [], line, hosts: {} };
  class XHR {
    constructor() { this.h = {}; this.readyState = 0; this.status = 0; }
    open(m, u) { this.u = u; } setRequestHeader(k, v) { this.h[k] = v; } abort() { this.dead = true; if (this.live) { this.live = false; w.now--; } }
    getResponseHeader(k) { return k === 'content-range' ? this.cr : null; }
    send() {
      const [, a, b] = /bytes=(\d+)-(\d+)/.exec(this.h.Range).map(Number), n = b - a + 1, host = /\/\/([^/]+)/.exec(this.u)[1], l = w.line(host, this.u, w.reqs.length);
      assert.equal(this.h['Cache-Control'], 'no-cache', '没带 no-cache：浏览器会让几条连接排成一条');
      w.reqs.push({ a, n, host }); w.now++; w.max = Math.max(w.max, w.now); this.live = true;
      if (l.silent) return;
      const done = f => { if (this.dead) return; this.live = false; w.now--; f(); };
      if (l.net) { setTimeout(() => done(() => this.onerror()), 5); return; }
      const body = Math.min(n, l.cliff || n) / l.rate + Math.max(0, n - (l.cliff || n)) / (l.slow || l.rate);
      setTimeout(() => { if (this.dead) return; this.status = l.status || 206; this.readyState = 2; this.onreadystatechange(); }, l.rtt / FAST);
      setTimeout(() => done(() => {
        this.readyState = 4; this.cr = `bytes ${a}-${b}/${w.size}`;
        const len = l.short ? n >> 1 : n, u8 = new Uint8Array(this.status === 206 ? len : 0);
        for (let i = 0; i < u8.length; i++) u8[i] = byte(a + i);
        this.response = u8.buffer; this.onprogress({ loaded: u8.length }); this.onload();
      }), (l.rtt + body) / FAST);
    }
  }
  const ctx = { console, Promise, Uint8Array, Error, Math, AbortController, XMLHttpRequest: XHR, Date, Log: { report: (k, s) => logs.push(s) },
    performance: { now: () => performance.now() * FAST }, setTimeout: (f, ms) => setTimeout(f, ms / FAST), clearTimeout, setInterval: (f, ms) => setInterval(f, ms / FAST), clearInterval };
  vm.createContext(ctx); vm.runInContext(src + ';this.Cdn=Cdn;', ctx);
  return Object.assign(w, { Cdn: ctx.Cdn, logs });
}
const U = h => `https://${h}.mypikpak.com/download/?fid=x&sign=v1`;
/* 从 offset 读 total 字节，逐字节核对 */
async function read(w, s, offset, total, throttle) {
  const st = s.stream(offset, new AbortController().signal, throttle || (async () => {})); let pos = st.start;
  for await (const c of st.iter) { for (let i = 0; i < c.length; i += 997) assert.equal(c[i], byte(pos + i), '第 ' + (pos + i) + ' 个字节不对'); pos += c.length; if (pos - st.start >= total) break; }
  return pos - st.start;
}
const t = async (name, f) => { try { await f(); console.log('  ✓ ' + name); } catch (e) { console.log('  ✗ ' + name + '：' + e.message); process.exitCode = 1; } };
const good = { rtt: 160, rate: 1200 }, size = 200 * MB + 12345;
const make = (line, o = {}) => { const w = world(line); w.size = size; return [w, w.Cdn.source({ urls: [U('dl-z01a-0053'), U('dl-z01a-0041')], size, until: 0, hosts: [], ...o })]; };

await t('顺序、内容都对，从中间开始也对；一共不超过 6 条', async () => { const [w, s] = make(() => good); await read(w, s, 0, 8 * MB); await read(w, s, 77 * MB + 333, 8 * MB); assert.ok(w.max <= 6, w.max); assert.equal(s.stats().max, 6); });
await t('读到文件尾：最后一份短的，不多要', async () => { const [w, s] = make(() => good); const n = await read(w, s, size - 3 * MB, Infinity); assert.equal((size - n) % (512 * KB), 0); assert.ok(w.reqs.every(r => r.a + r.n <= size)); });
/* 份多大：直接喂给 tuner 造出来的耗时，不看真的时钟（按时钟测，机器一忙就误报，2026-12-27）。jit：每份的耗时随机上下浮动这么多 */
function tuned(model, parts, jit = 0) {
  const tn = world(() => good).Cdn._tuner([256 * KB, 512 * KB, 1024 * KB]); let now = 0, big = 0, seed = 7;
  for (let i = 0; i < parts; i++) { const n = tn.size(); if (n > 256 * KB) big++; seed = (seed * 16807) % 2147483647; const ms = model(n) * (1 + jit * (seed / 2147483647 * 2 - 1)); now += ms / 6; tn.add(n, ms, now); }
  return { size: tn.size() / KB, big };
}
const plain = n => 160 + n / 1200, cliff = n => 160 + Math.min(n, 256 * KB) / 1200 + Math.max(0, n - 256 * KB) / 90;
await t('好机器：份自己放大到 1MB，耗时上下浮动 30% 也一样', async () => { assert.equal(tuned(plain, 60).size, 1024); assert.equal(tuned(plain, 200, 0.3).size, 1024); });
await t('超过 256KB 就压速的机器：试一轮就退回 256KB', async () => { const r = tuned(cliff, 60); assert.equal(r.size, 256); assert.ok(r.big <= 12, '试探花了 ' + r.big + ' 份'); assert.equal(tuned(cliff, 60, 0.2).size, 256); });
await t('放大之后取出来的字节还是对的', async () => { const [w, s] = make(() => good); await read(w, s, 0, 48 * MB); });
await t('刚开始的几份小：先到先放', async () => { const [w, s] = make(() => good); await read(w, s, 10 * MB, MB); assert.ok(w.reqs.slice(0, 6).every(r => r.n === 128 * KB)); });
await t('不放行（throttle）就不接着要', async () => { const [w, s] = make(() => good); let n = 0; const p = read(w, s, 0, 50 * MB, async () => { if (++n > 4) await new Promise(() => {}); }); p.catch(() => {}); await new Promise(r => setTimeout(r, 300)); const c = w.reqs.length; await new Promise(r => setTimeout(r, 300)); assert.equal(w.reqs.length, c); });
await t('签名过期：几条一起 403，只重取一次地址，读出来的还是对的', async () => {
  let cut = false; const [w, s] = make((h, u) => (cut && /sign=v1/.test(u) ? { rtt: 160, rate: 1200, status: 403 } : good), { again: async () => ({ urls: [U('dl-z01a-0053').replace('v1', 'v2')], until: 0 }) });
  await read(w, s, 0, 2 * MB); cut = true; await read(w, s, 20 * MB, 6 * MB); assert.equal(s.stats().renew, 1); });
await t('掐短的份不交出去，重要', async () => { const [w, s] = make((h, u, n) => ({ ...good, short: n % 9 === 5 })); await read(w, s, 0, 12 * MB); assert.ok(s.stats().fails > 2); });
await t('主机不出声：换另一份地址', async () => { const [w, s] = make(h => (h.startsWith('dl-z01a-0053') ? { silent: true } : good)); await read(w, s, 0, 3 * MB); assert.equal(s.stats().moved, 1); assert.equal(s.node(), 'dl-z01a-0041'); });
await t('dl-a10b 只有一份地址：不乱换同族的主机（换了是空的）', async () => { const [w, s] = make((h, u, n) => (n < 3 ? { net: true } : good), { urls: [U('dl-a10b-0860')], hosts: ['dl-z01a-0041.mypikpak.com'] }); await read(w, s, 0, 2 * MB); assert.ok(w.reqs.every(r => r.host.startsWith('dl-a10b-0860'))); });
await t('503（连接开多了）：等一下再要，不换主机、不重取地址', async () => { const [w, s] = make((h, u, n) => (n < 4 ? { rtt: 160, rate: 1200, status: 503 } : good)); await read(w, s, 0, 2 * MB); assert.equal(s.stats().moved + s.stats().renew, 0); });
await t('一直取不到：抛出来给播放引擎，不闷着', async () => { const [w, s] = make(() => ({ net: true })); await assert.rejects(read(w, s, 0, MB)); });
await t('日志里没有签名', async () => { const [w, s] = make((h, u, n) => (n % 3 ? good : { net: true })); await read(w, s, 0, 4 * MB); assert.ok(w.logs.length && !/sign=|fid=|https?:/.test(w.logs.join())); });
console.log(process.exitCode ? '✗ 有不对的' : '✓ 数据源全部通过');
process.exit(process.exitCode || 0);
