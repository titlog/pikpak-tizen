/* 对着真的 PikPak、不登录就能核对的几样。真的 app/js/pikpak.js 放进 node 里跑，XHR 用 fetch 顶。
 *   node test/live.mjs
 * 核对：要得到登录码、没确认时回 4050；验证令牌的签名（盐、版本号）它认；乱签的不认（说明上一条不是碰巧）；四个根域名都通。
 * 不登录、不建东西，一轮十来个请求。发版前跑一次；哪天全应用都说「要验证身份」，先跑它 */
import fs from 'node:fs';
import vm from 'node:vm';
const root = new URL('../app/js/', import.meta.url).pathname, store = {}, logs = [];
class XHR {
  open(m, u) { this.m = m; this.u = u; this.h = {}; }
  setRequestHeader(k, v) { this.h[k] = v; }
  getResponseHeader(k) { return this.r.headers.get(k); }
  send(b) { fetch(this.u, { method: this.m, headers: this.h, body: b || undefined, signal: AbortSignal.timeout(this.timeout || 20000) })
    .then(async r => { this.r = r; this.status = r.status; this.responseText = await r.text(); this.onload(); }, () => this.onerror()); }
}
const ctx = { console, performance, setTimeout, clearTimeout, Promise, Date, URL, JSON, Math, crypto, atob, navigator: { onLine: true }, XMLHttpRequest: XHR,
  localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } }, Log: { report: (k, s) => logs.push(k + ': ' + s) } };
vm.createContext(ctx);
vm.runInContext(['md5.js', 'pikpak.js'].map(f => fs.readFileSync(root + f, 'utf8')).join('\n') + '\nthis.PP=PP;this.MD5=MD5;', ctx);
const { PP } = ctx;
let bad = 0;
const ok = (c, s, more) => { console.log((c ? '  ✓ ' : '  ✗ ') + s + (more ? '：' + more : '')); if (!c) bad++; };

/* 登录码 + 一次「还没确认」 */
const code = await new Promise(done => { const j = PP.login({ onCode: c => done({ c, j }), onFail: e => done({ e }) }); });
ok(code.c && /^https:\/\/mypikpak\.com\/drive\/qr-login\?/.test(code.c.url) && code.c.left >= 60, '要得到登录码', code.c ? code.c.left + ' 秒有效' : code.e.message);
await new Promise(r => setTimeout(r, 5000));
ok(!logs.some(l => /作废|没成/.test(l)), '没确认时一直等（4050），不当成出错', logs.slice(1).join(' | '));
if (code.j) { code.j.cancel(); code.j.done.catch(() => {}); }

/* 验证令牌：照 newCaptcha 的样子发，签名用应用里那份 */
const did = 'c'.repeat(8) + Date.now().toString(16).padStart(24, '0');
async function captcha(sign, ts, rootName = 'mypikpak.com') {
  const src = fs.readFileSync(root + 'pikpak.js', 'utf8'), get = n => new RegExp(n + ' = "([^"]+)"').exec(src)[1];
  const r = await fetch(`https://user.${rootName}/v1/shield/captcha/init?client_id=${get('CLIENT_ID')}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': get('CLIENT_ID'), 'X-Device-Id': did },
    body: JSON.stringify({ action: 'GET:/drive/v1/share', captcha_token: '', client_id: get('CLIENT_ID'), device_id: did, redirect_uri: 'https://api.mypikpak.com/v1/auth/callback',
      meta: { captcha_sign: sign, user_id: '', package_name: get('PACKAGE'), client_version: get('VERSION'), timestamp: ts } }) });
  return r.json();
}
const ts = String(Date.now()), good = await captcha(PP._sign(did, ts), ts), wrong = await captcha('1.' + '0'.repeat(32), ts);
ok(!!good.captcha_token && !good.url, '验证令牌的签名它认', good.captcha_token ? '拿到令牌，' + good.expires_in + ' 秒有效' : JSON.stringify(good).slice(0, 160));
ok(!wrong.captcha_token || !!wrong.url, '乱签的它不认', wrong.captcha_token ? '也给了令牌' : wrong.error || '');

/* 带着令牌问一个不存在的分享：令牌管用的话回的是业务上的「没有这个分享」，不是 captcha 出错 */
if (good.captcha_token) {
  const r = await fetch('https://api-drive.mypikpak.com/drive/v1/share?share_id=VNnotexistnotexist&thumbnail_size=SIZE_LARGE', { headers: { 'X-Client-Id': 'YNxT9w7GMdWvEOKa', 'X-Device-Id': did, 'X-Captcha-Token': good.captcha_token } });
  const j = await r.json();
  ok(!/captcha/.test(j.error || ''), '令牌拿去问接口管用', `HTTP ${r.status} ${j.share_status || j.error || ''}`);
}
/* 续期（2026-12-29）：拿假令牌、电视的 UA 去续，要答「令牌不对」；带 client_secret 的话不看令牌就 403（1.0.0 的毛病） */
{
  const r = await fetch('https://user.mypikpak.com/v1/auth/token', { method: 'POST', headers: { 'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 9.0) AppleWebKit/537.36 (KHTML, like Gecko) 120.0.6099.5/9.0 TV Safari/537.36' },
    body: JSON.stringify({ client_id: PP._id, grant_type: 'refresh_token', refresh_token: 'os.live-test-not-a-token' }) });
  const j = await r.json();
  ok(r.status === 400 && j.error_code === 4126, '电视的 UA 续期，它肯看令牌', `HTTP ${r.status} ${j.error_code} ${j.error}`);
}
for (const d of ['mypikpak.com', 'mypikpak.net', 'pikpak.me', 'pikpakdrive.com']) {
  const r = await fetch(`https://api-drive.${d}/drive/v1/about`).catch(e => ({ status: e.message }));
  ok(r.status === 401, '根域名 ' + d + ' 通', 'HTTP ' + r.status);
}
console.log(bad ? bad + ' 项不对' : '全部通过');
process.exit(bad ? 1 : 0);
