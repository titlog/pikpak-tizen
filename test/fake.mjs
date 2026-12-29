/* 假的 PikPak：user / api-drive 两个接口主机和 CDN。桌面测试用 page.route 把 https 请求接到这里（ui.mjs），
 * 电视走查把它开成局域网服务（lan.mjs，改 net 里的地址）。
 * 回答的形状照真的来：HTTP 400 + error_code 9 要验证令牌、4050 还没确认、令牌续一次换一个、CDN 只认带对签名的地址、Range 回 206。
 * 可以造的毛病见 knobs。 */
import fs from 'node:fs';
import path from 'node:path';

const MEDIA = new URL('./media/', import.meta.url).pathname;
const DAY = 86400000;
export const knobs = {
  lat: 30,            // 每个 CDN 请求的延迟毫秒
  rate: 0,            // 每条连接的字节/秒，0 不限
  sig: 'v1',          // 现在认的签名；换掉它，旧地址就 403
  dead: null,         // 这台主机不出声（永远不回）
  cut: 0,             // 每 N 个 CDN 请求掐断一个（少给一半）
  confirmAfter: 1,    // 第几次轮询之后算手机上点了确认
  refreshDies: false, // 续期令牌被拒
  refreshNo: false,   // 续期一律 403（不是令牌的错）
  offline: false,
};
export const seen = { cdn: 0, cdnMax: 0, cdnNow: 0, s503: 0, s403: 0, captcha: 0, refresh: 0, plays: [], stars: [], trashed: [], added: [], hosts: {}, api: {}, bad: [] };

export const files = new Map();
/* 回答里给出去的地址长什么样 */
export const who = { name: '测试账号' };
export const net = { cdn: h => `https://${h}.mypikpak.com`, thumb: 'https://sg-thumbnail-drive.mypikpak.com', sub: 'https://sub.mypikpak.com' };

let n = 0;
export function add(parent, name, o = {}) {
  const id = o.id || 'F' + (++n);
  files.set(id, { id, parent, name, folder: !o.path && !o.other && !o.sub, created: Date.now() - (o.days || n) * DAY, ...o });
  return id;
}
/* ---------- 网盘里有什么 ---------- */
const movie = add('', 'The.Last.Emperor.1987.1080p.BluRay.x264', { days: 1 });
export const ids = { movie };
ids.mkv = add(movie, 'The.Last.Emperor.1987.1080p.BluRay.x264.mkv', { path: 'tg/mkv/m_multi.mkv', dur: 60, w: 1920, h: 1080, days: 1, coded: true });
add(movie, 'RARBG.txt', { other: true, size: 30, days: 1 });
add(movie, '最新地址.url', { other: true, size: 100, days: 1 });
const show = ids.show = add('', '测试剧 第一季', { days: 3 });
ids.ep1 = add(show, '测试剧.S01E01.1080p.mp4', { path: 'ep1.mp4', dur: 12, w: 1920, h: 1080, days: 3, coded: true });
ids.ep2 = add(show, '测试剧.S01E02.1080p.mp4', { path: 'ep2.mp4', dur: 12, w: 1920, h: 1080, days: 3, coded: true });
ids.ep10 = add(show, '测试剧.S01E10.1080p.mp4', { path: 'ep3.mp4', dur: 12, w: 1920, h: 1080, days: 3, coded: true });
add(show, '测试剧.S01E01.1080p.chs.srt', { sub: true, path: 'ep1.chs.srt', days: 3 });
ids.long = add('', '黑鹰坠落 国语 高清.mp4', { path: 'tg/e_long_2h.mp4', dur: 7200, w: 1280, h: 720, days: 2, coded: true });
ids.avi = add('', '很老的片子.avi', { path: 'old.avi', dur: 20, w: 640, h: 480, days: 6, coded: true });
ids.dts = add('', 'DTS.Only.2010.mkv', { path: 'dtsonly.mkv', dur: 20, w: 1280, h: 720, days: 5, coded: true });
ids.raw = add('', '没有转码的.mkv', { path: 'tg/mkv/m_h264_aac.mkv', dur: 60, w: 1920, h: 1080, days: 7 });
ids.hevc = add('', 'HEVC 10bit 片.mkv', { path: 'tg/mkv/m_hevc.mkv', dur: 30, w: 1920, h: 1080, days: 8 });
const many = ids.many = add('', '很多很多文件', { days: 9 });
for (let i = 1; i <= 700; i++) add(many, `Clip ${i}.mp4`, { path: 'ep1.mp4', dur: 12, w: 1280, h: 720, days: 20 + i });
ids.nolink = add('', '不给地址的.mkv', { path: 'ep1.mp4', dur: 12, w: 1280, h: 720, days: 9.5, nolink: true });
ids.empty = add('', '只有压缩包', { days: 10 });
add(ids.empty, 'a.zip', { other: true, size: 5e6 });

const sizeOf = f => f.path ? fs.statSync(MEDIA + f.path).size : f.size || 0;
const gcid = f => (Buffer.from(f.id + f.name).toString('hex') + '0'.repeat(40)).slice(0, 40).toUpperCase();
function stat(f) {
  return { kind: f.folder ? 'drive#folder' : 'drive#file', id: f.id, parent_id: f.parent, name: f.name, size: String(f.show || sizeOf(f)),
    mime_type: f.folder ? '' : f.sub ? 'application/x-subrip' : f.path ? 'video/' + path.extname(f.path).slice(1) : 'application/octet-stream',
    created_time: new Date(f.created).toISOString(), modified_time: new Date(f.created).toISOString(), hash: f.folder ? '' : gcid(f), phase: 'PHASE_TYPE_COMPLETE', trashed: !!f.trashed,
    thumbnail_link: f.path && !f.sub ? net.thumb + '/t.jpg?f=' + encodeURIComponent(f.thumb || 'thumb.jpg') : '',
    params: f.dur ? { duration: String(f.dur), width: String(f.w), height: String(f.h) } : {}, tags: f.star ? [{ name: 'STAR' }] : [] };
}
const link = (p, host, more = '') => ({ url: `${net.cdn(host)}/download/?fid=${encodeURIComponent(p)}&expire=${Math.floor(Date.now() / 1000) + 86400}&sign=${knobs.sig}${more}`, expire: '' });
function detail(f) {
  const j = stat(f);
  if (f.show) j.size = String(sizeOf(f));        // show：列表里写的大小（截图用），真放的时候要真的
  if (!f.path || f.nolink) return j;
  j.links = { 'application/octet-stream': link(f.path, 'dl-z01a-0041', '&t=0') };
  j.medias = [];
  if (!f.sub) j.medias.push({ media_id: 'o', media_name: 'Original', resolution_name: 'Original', is_origin: true, category: 'category_origin', link: link(f.path, 'dl-z01a-0053', '&category=original'),
    video: { width: f.w, height: f.h, duration: f.dur, bit_rate: Math.round((f.show || sizeOf(f)) * 8 / f.dur), video_codec: 'h264', audio_codec: 'aac', video_type: 'matroska,webm' } });
  if (f.coded) for (const [name, p, w, h, r] of f.variants || [['720P', 'coded720.ts', 1280, 720, 8e5], ['480P', 'coded480.ts', 854, 480, 4e5]])
    j.medias.push({ media_id: 'm' + name, media_name: name, resolution_name: name, is_origin: false, category: 'category_transcode', link: link(p, 'dl-z01a-0026', '&category=transcoded&t=1'),
      video: { width: w, height: h, duration: 60, bit_rate: r, video_codec: 'h264', audio_codec: 'aac', video_type: 'mpegts' } });
  return j;
}
export const events = [
  { id: 'E1', type: 'TYPE_PLAY', file: ids.long, t: 1800, d: 7200, at: Date.now() - 3600e3 },
  { id: 'E2', type: 'TYPE_PLAY', file: ids.ep1, t: 5, d: 12, at: Date.now() - DAY },
  { id: 'E3', type: 'TYPE_RESTORE', file: ids.movie, at: Date.now() - DAY },
  { id: 'E4', type: 'TYPE_RESTORE', file: ids.long, at: Date.now() - 2 * DAY },
  { id: 'E5', type: 'TYPE_UPLOAD', file: ids.avi, at: Date.now() - 6 * DAY },
];
export const tasks = [
  { id: 'T1', name: 'Big.Buck.Bunny.2160p', phase: 'PHASE_TYPE_RUNNING', progress: 42, file_size: '734003200' },
  { id: 'T2', name: '死种子', phase: 'PHASE_TYPE_ERROR', message: 'Save failed, retry please' },
  { id: 'T3', name: 'The.Last.Emperor.1987.1080p.BluRay.x264', phase: 'PHASE_TYPE_COMPLETE', progress: 100, file_id: ids.movie },
];

/* 换一套网盘内容（README 截图用）：清空，再自己 add */
export function clear() { files.clear(); events.length = 0; tasks.length = 0; }

/* ---------- 接口 ---------- */
let polls = 0, at = 0, rt = 0;
const tokens = () => { at++; rt++; return { access_token: 'AT' + at, refresh_token: 'RT' + rt, expires_in: 7200, sub: 'U1', token_type: 'Bearer' }; };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*' };
const json = (o, status = 200) => ({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(o) });
const fail = (status, code, error, d = '') => json({ error, error_code: code, error_description: d || error }, status);

export function api(method, u, h, body) {
  const p = u.pathname, q = u.searchParams;
  const k = method + ' ' + p.replace(/\/(files|tasks)\/[^/:]+$/, '/$1/…');
  seen.api[k] = (seen.api[k] || 0) + 1;
  if (h['x-client-id'] !== 'YNxT9w7GMdWvEOKa' || !/^[0-9a-f]{32}$/.test(h['x-device-id'] || '')) seen.bad.push('没带客户端或设备号：' + k);
  if (p === '/v1/auth/device/code') { polls = 0; return json({ device_code: 'DC', user_code: 'AbCdEf123456', expires_in: 300, interval: 2 }); }
  if (p === '/v1/auth/token') {
    if (body.grant_type === 'refresh_token') {
      seen.refresh++;
      /* 真的 PikPak（2026-12-29 用假令牌问过）：UA 是浏览器又带 client_secret 就 403，不看令牌 */
      if (body.client_secret || knobs.refreshNo) return fail(403, 7, 'permission_denied', '[Danger], Please Do Not Save Your client_secret in browser, it is NOT SAFE');
      if (knobs.refreshDies) return fail(400, 4126, 'invalid_grant');
      if (body.refresh_token !== 'RT' + rt) { seen.bad.push('拿旧的续期令牌来续'); return fail(400, 4126, 'invalid_grant'); }
      return json(tokens());
    }
    if (++polls <= knobs.confirmAfter) return fail(400, 4050, 'authorization_pending');
    return json(tokens());
  }
  if (p === '/v1/shield/captcha/init') {
    seen.captcha++;
    if (!/^1\.[0-9a-f]{32}$/.test(body.meta.captcha_sign) || !body.action) seen.bad.push('captcha 签名不像样');
    return json({ captcha_token: 'CAP' + seen.captcha, expires_in: 300 });
  }
  if (h.authorization !== 'Bearer AT' + at) return fail(401, 16, 'unauthenticated');
  if (p === '/v1/user/me') return json({ sub: 'U1', name: who.name });
  if (!/^CAP/.test(h['x-captcha-token'] || '')) return fail(400, 9, 'captcha_invalid', 'Verification code is invalid');
  if (p === '/drive/v1/about') return json({ quota: { limit: String(10 * 1099511627776), usage: String(3.2 * 1099511627776), usage_in_trash: '0' } });
  if (p === '/drive/v1/files' && method === 'GET') {
    const f = JSON.parse(q.get('filters') || '{}'), par = q.get('parent_id'), lim = 500, from = +(q.get('page_token') || 0);
    let l = [...files.values()].filter(x => !x.trashed && (par === '*' || x.parent === par));
    if (f.system_tag) l = l.filter(x => x.star);
    return json({ files: l.slice(from, from + lim).map(stat), next_page_token: l.length > from + lim ? String(from + lim) : '' });
  }
  if (p === '/drive/v1/files' && method === 'POST') { seen.added.push(body.url.url); tasks.unshift({ id: 'T' + Date.now(), name: 'magnet', phase: 'PHASE_TYPE_RUNNING', progress: 1 }); return json({ upload_type: 'UPLOAD_TYPE_URL', task: { id: tasks[0].id, name: 'magnet' } }); }
  let m;
  if ((m = /^\/drive\/v1\/files:(star|unstar|batchTrash)$/.exec(p))) {
    for (const id of body.ids) { const f = files.get(id); if (m[1] === 'batchTrash') { f.trashed = true; seen.trashed.push(id); } else { f.star = m[1] === 'star'; seen.stars.push(m[1] + ' ' + id); } }
    return json({});
  }
  if ((m = /^\/drive\/v1\/files\/([^/]+)$/.exec(p))) { const f = files.get(m[1]); return f ? json(detail(f)) : fail(404, 5, 'file_not_found'); }
  if (p === '/drive/v1/events' && method === 'GET') {
    const want = JSON.parse(q.get('filters') || '{}').type.in.split(',');
    const l = events.filter(e => want.includes(e.type)).sort((a, b) => b.at - a.at);
    return json({ events: l.map(e => ({ id: e.id, type: e.type, file_id: e.file, updated_time: new Date(e.at).toISOString(),
      params: e.type === 'TYPE_PLAY' ? { play_seconds: String(e.t), play_duration: String(e.d) } : {}, reference_resource: stat(files.get(e.file)) })), next_page_token: '' });
  }
  if (p === '/drive/v1/events' && method === 'POST') {
    const e = body.event; seen.plays.push([e.file_id, +e.params.play_seconds, +e.params.play_duration]);
    let x = events.find(y => y.type === 'TYPE_PLAY' && y.file === e.file_id);
    if (!x) events.push(x = { id: 'E' + (events.length + 1), type: 'TYPE_PLAY', file: e.file_id });
    Object.assign(x, { t: +e.params.play_seconds, d: +e.params.play_duration, at: Date.now() });
    return json({});
  }
  if (p === '/drive/v1/events:delete') { for (const id of body.ids) { const i = events.findIndex(e => e.id === id); if (i >= 0) events.splice(i, 1); } return json({}); }
  if (p === '/drive/v1/tasks' && method === 'GET') return json({ tasks: tasks.map(t => ({ ...t, type: 'offline', created_time: new Date().toISOString(), reference_resource: t.file_id ? stat(files.get(t.file_id)) : undefined })) });
  if (p === '/drive/v1/tasks' && method === 'DELETE') { for (const id of q.getAll('task_ids')) { const i = tasks.findIndex(t => t.id === id); if (i >= 0) tasks.splice(i, 1); } return json({}); }
  if (p === '/oracle/subtitle') return json({ code: 0, data: files.has(ids.long) && q.get('gcid') === gcid(files.get(ids.long)) ? [{ url: net.sub + '/cloud.srt', ext: 'srt', name: '', languages: ['zh-CN'], source: 1 }] : [] });
  seen.bad.push('没见过的接口 ' + k);
  return fail(404, 5, 'not_found');
}

/* ---------- CDN ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function cdn(u, h) {
  const host = u.hostname.split('.')[0];
  seen.cdn++;
  if (knobs.dead === host) { await sleep(60000); return null; }      // 不出声的主机：客户端早断开了，不占别的主机的名额
  seen.cdnNow++;
  const nth = seen.cdn;
  seen.cdnMax = Math.max(seen.cdnMax, seen.cdnNow);
  seen.hosts[host] = (seen.hosts[host] || 0) + 1;
  try {
    await sleep(knobs.lat);
    if (seen.cdnNow > 8) { seen.s503++; return { status: 503, headers: CORS, body: '' }; }
    if (u.searchParams.get('sign') !== knobs.sig) { seen.s403++; return { status: 403, headers: CORS, body: '' }; }
    const f = MEDIA + u.searchParams.get('fid'), size = fs.statSync(f).size, m = /bytes=(\d+)-(\d*)/.exec(h.range || '');
    const a = m ? +m[1] : 0, b = m && m[2] ? Math.min(+m[2], size - 1) : size - 1, buf = Buffer.alloc(b - a + 1);
    const fd = fs.openSync(f, 'r'); fs.readSync(fd, buf, 0, buf.length, a); fs.closeSync(fd);
    if (knobs.rate) await sleep(buf.length / knobs.rate * 1000);
    if (!m) return { status: 200, headers: { ...CORS, 'content-type': 'application/octet-stream' }, body: buf };
    const out = knobs.cut && nth % knobs.cut === 0 ? buf.subarray(0, buf.length >> 1) : buf;
    return { status: 206, headers: { ...CORS, 'content-type': 'application/octet-stream', 'content-range': `bytes ${a}-${b}/${size}` }, body: out };
  } finally { seen.cdnNow--; }
}

export function thumb(u) { return { status: 200, headers: { ...CORS, 'content-type': 'image/jpeg' }, body: fs.readFileSync(MEDIA + (u.searchParams.get('f') || 'thumb.jpg')) }; }
export const cloudSub = () => ({ status: 200, headers: CORS, body: fs.readFileSync(MEDIA + 'cloud.srt') });
export { CORS, MEDIA };

export async function handle(route) {
  const r = route.request(), u = new URL(r.url()), h = r.headers();
  if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-methods': '*' } });
  if (knobs.offline) return route.abort('internetdisconnected');
  const sub = u.hostname.split('.')[0];
  let a;
  if (sub === 'user' || sub === 'api-drive') { let b = {}; try { b = JSON.parse(r.postData() || '{}'); } catch {} a = api(r.method(), u, h, b); }
  else if (/^dl-/.test(sub)) a = await cdn(u, h);
  else if (sub === 'sub') a = cloudSub();
  else if (/thumbnail/.test(sub)) a = thumb(u);
  else a = { status: 404, headers: CORS, body: '' };
  if (!a) return route.abort().catch(() => {});
  return route.fulfill(a).catch(() => {});
}

/* 每段测试开头：页面里预置的登录是 RT0、过期的，对齐服务器这边 */
export function resetTokens() { at = 0; rt = 0; polls = 0; }
