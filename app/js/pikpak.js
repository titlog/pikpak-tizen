/* PikPak 这一层：扫码登录、令牌续期、验证令牌（captcha）、列目录、取播放地址、播放记录、云下载。
 *
 * 接口没有公开文档，字段和规矩参考 rclone 的 pikpak 后端（MIT）和 NihilDigit/pikpak-kotlin（MIT，它的 wiki 里有带日期的实测）。
 * 代码是自己写的，没有抄 Piko（AGPL）。
 *
 *   PP.login({onCode}) → {done: Promise, cancel()}      设备码授权（RFC 8628）：屏幕上出码，手机上确认，电视这边轮询
 *   PP.signedIn() / PP.logout() / PP.onExpired(fn)       登录彻底失效（续期令牌被拒）时叫 fn
 *   PP.list(parentId, pageToken, filters) → {items, next}
 *   PP.detail(id) → {item, original, variants}           带签名的播放地址，约 24 小时有效
 *   PP.history() / PP.reportPlay(id, t, d)               播放记录，和手机上的 PikPak 是同一份
 *   PP.recent() / PP.tasks() / PP.addUrl(url) / PP.star(ids, on) / PP.trash(ids) / PP.quota() / PP.me() / PP.cloudSubs(hash, dur)
 *
 * 身份用 PikPak 安卓客户端那一组（client id / salts，各家开源客户端里都是公开的）：设备码授权只有它走得通，
 * 而且不算「第三方应用」（那一类只分到 25% 流量）。
 *
 * 日志：令牌、设备码、签名地址一个字都不写；文件名包 Diag.priv()。 */
var PP = (function () {
    "use strict";

    var CLIENT_ID = "YNxT9w7GMdWvEOKa";
    var PACKAGE = "com.pikcloud.pikpak", VERSION = "1.21.0";
    /* captcha_sign 的盐，顺序不能动 */
    var SALTS = ["", "E32cSkYXC2bciKJGxRsE8ZgwmH/YwkvpD6/O9guSOa2irCwciH4xPHaH", "QtqgfMgHP2TFl", "zOKgHT56L7nIzFzDpUGhpWFrgP53m3G6ML", "S",
                 "THxpsktzfFXizUv7DK1y/N7NZ1WhayViluBEvAJJ8bA1Wr6", "y9PXH3xGUhG/zQI8CaapRw2LhldCaFM9CRlKpZXJvj+pifu",
                 "+RaaG7T8FRTI4cP019N5y9ofLyHE9ySFUr", "6Pf1l8UTeuzYldGtb/d"];
    var SCOPE = "user pan offline";

    /* 四个根域名指向同一套服务，令牌通用。连不上当前这个就换下一个（有的网络只封其中一两个） */
    var ROOTS = ["mypikpak.com", "mypikpak.net", "pikpak.me", "pikpakdrive.com"], root = 0;

    /* 开发构建可以指到局域网里假的 PikPak（deploy.sh --walk，test/lan.mjs）：没有账号也能在电视上把整个应用走一遍。
     * 只有 REPORT_TO 非空的构建认它，登录另存一份，不碰真的 */
    var FAKE = typeof PP_FAKE !== "undefined" && PP_FAKE && typeof REPORT_TO !== "undefined" && REPORT_TO ? PP_FAKE : "";

    var KEY = FAKE ? "pp.session.fake" : "pp.session.v1", DEV = "pp.device.v1";
    var SKEW = 300;            // 提前这么多秒续期

    function T(s) { return typeof I18n !== "undefined" ? I18n.t.apply(null, arguments) : s; }
    function R(s) { try { Log.report("pp", s); } catch (e) {} }
    function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function put(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
    function del(k) { try { localStorage.removeItem(k); } catch (e) {} }
    function now() { return Math.floor(Date.now() / 1000); }
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

    /* ---------- 身份 ---------- */

    function newDevice() {
        var a = new Uint8Array(16), s = "";
        try { crypto.getRandomValues(a); } catch (e) { for (var j = 0; j < 16; j++) { a[j] = Math.floor(Math.random() * 256); } }
        for (var i = 0; i < 16; i++) { s += (a[i] < 16 ? "0" : "") + a[i].toString(16); }
        return s;
    }
    /* 设备号跟着登录走：令牌是拿哪个设备号要来的，续期、验证令牌就都用哪个 */
    function device() {
        if (session && session.did) { return session.did; }
        var d = get(DEV);
        if (!d) { d = newDevice(); put(DEV, d); }
        return d;
    }

    var session = null;
    try { session = JSON.parse(get(KEY) || "null"); } catch (e) {}
    if (session && !session.rt) { session = null; }

    function jwtSub(t) {
        try {
            var p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
            return JSON.parse(atob(p + "===".slice(0, (4 - p.length % 4) % 4))).sub || "";
        } catch (e) { return ""; }
    }
    function keep(j, did) {
        session = {
            at: j.access_token, rt: j.refresh_token || (session && session.rt) || "",
            sub: j.sub || jwtSub(j.access_token) || (session && session.sub) || "",
            exp: now() + (+j.expires_in || 7200) - SKEW, did: did || device()
        };
        /* 续期令牌用一次换一个：存不下来，下次打开就要重新扫码 */
        if (!put(KEY, JSON.stringify(session))) { R("登录存不进本地存储：下次打开要重新扫码"); try { Diag.incident("登录存不进本地存储"); } catch (e) {} }
    }

    /* ---------- 请求 ---------- */

    function PPError(message, more) {
        var e = new Error(message);
        for (var k in more || {}) { e[k] = more[k]; }
        return e;
    }
    /* 桌面和电视都用 XHR：widget 里跨域不受限（config.xml 的 <access origin="*">），PikPak 的接口和 CDN 都不发 CORS 头 */
    function xhr(method, url, headers, body, ms) {
        return new Promise(function (ok, no) {
            var x = new XMLHttpRequest(), t0 = performance.now();
            x.open(method, url, true);
            for (var h in headers) { if (headers[h]) { x.setRequestHeader(h, headers[h]); } }
            x.timeout = ms || 20000;
            x.onload = function () {
                var j = null;
                try { j = JSON.parse(x.responseText); } catch (e) {}
                ok({ status: x.status, json: j, ms: Math.round(performance.now() - t0), type: x.getResponseHeader("content-type") || "" });
            };
            x.onerror = function () { no(PPError(T("连不上 PikPak"), { net: true, ms: Math.round(performance.now() - t0) })); };
            x.ontimeout = function () { no(PPError(T("PikPak 没有回应"), { net: true, timeout: true, ms: Math.round(performance.now() - t0) })); };
            x.send(body === undefined ? null : JSON.stringify(body));
        });
    }
    /* 出错的回答：HTTP 4xx 带 {error, error_code, error_description}；偶尔 200 里也带 */
    function envelope(r) {
        var j = r.json || {}, code = +j.error_code || 0;
        if (r.status >= 200 && r.status < 300 && !code) { return null; }
        return PPError(j.error_description || j.error || "HTTP " + r.status, { status: r.status, code: code, name2: String(j.error || "") });
    }
    /* host：user / api-drive。GET 连不上就换根域名再试；POST 只在肯定没送到（连不上，不是超时）时换 */
    async function call(host, method, path, headers, body, ms) {
        var last = null;
        for (var i = 0; i < ROOTS.length; i++) {
            var at = root;
            try { return await xhr(method, FAKE ? FAKE + "/" + host + path : "https://" + host + "." + ROOTS[at] + path, headers, body, ms); }
            catch (e) {
                last = e;
                if (method !== "GET" && e.timeout) { throw e; }
                if (navigator.onLine === false) { throw e; }
                if (root === at) {
                    root = (root + 1) % ROOTS.length;
                    R(method + " " + bare(path) + " 在 " + ROOTS[at] + " 上" + (e.timeout ? "超时" : "连不上") + "（" + e.ms + "ms），换 " + ROOTS[root]);
                }
                if (i >= 2) { break; }
            }
        }
        throw last;
    }
    /* 路径里的编号、参数不进日志 */
    function bare(p) { return p.split("?")[0].replace(/\/(files|tasks)\/[^/:]+$/, "/$1/…"); }

    function idHeaders() { return { "Content-Type": "application/json", "X-Client-Id": CLIENT_ID, "X-Client-Version": VERSION, "X-Device-Id": device() }; }

    /* ---------- 续期 ---------- */

    var refreshing = null, expiredFn = null, refused = 0;
    /* 续期令牌真的死了的那几种回答；断网、限流、5xx 不算，留着登录下次再试 */
    var DEAD = { refresh_token_invalid: 1, invalid_grant: 1, invalid_token: 1, token_expired: 1, expired_token: 1, unauthenticated: 1 };
    /* 不带 client_secret：UA 是浏览器（电视也是）又带着它，PikPak 一律回 403 permission_denied「Please Do Not Save Your client_secret in browser」。
     * 1.0.0 带了，登录约两小时后续不上，什么都放不了，也不回扫码页（2026-12-28 NGMD-3MT4，连着 81 次） */
    function refresh() {
        if (refreshing) { return refreshing; }
        var rt = session && session.rt;
        if (!rt) { return Promise.reject(PPError(T("还没有登录"), { signedOut: true })); }
        refreshing = (async function () {
            var r = await call("user", "POST", "/v1/auth/token", idHeaders(),
                               { client_id: CLIENT_ID, grant_type: "refresh_token", refresh_token: rt });
            var e = envelope(r);
            if (e) {
                /* 别的 4xx（验证令牌、超时、限流不算）连着三次：再试也是这样，回扫码页比一直放不了好 */
                var no = e.code !== 9 && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
                refused = no ? refused + 1 : 0;
                if (e.code !== 9 && (e.code === 4126 || DEAD[e.name2] || e.status === 401 || refused >= 3)) {
                    R("续期被拒（HTTP " + e.status + " " + e.code + " " + e.name2 + "，连着第 " + refused + " 次）：要重新扫码");
                    refused = 0;
                    dropSession();
                    e.signedOut = true;
                    if (expiredFn) { setTimeout(expiredFn, 0); }
                } else { R("续期没成（HTTP " + e.status + " " + e.code + " " + e.name2 + "）：登录留着，下次再试"); }
                throw e;
            }
            refused = 0;
            keep(r.json);
            R("续期成了，" + r.ms + "ms，有效 " + Math.round((session.exp - now()) / 60) + " 分钟");
        })();
        var done = function () { refreshing = null; };
        refreshing.then(done, done);
        return refreshing;
    }
    function dropSession() { session = null; captcha = ""; del(KEY); }

    /* ---------- 验证令牌 ---------- */

    var captcha = "", captchaing = null;
    function sign(did, ts) {
        var s = CLIENT_ID + VERSION + PACKAGE + did + ts;
        for (var i = 0; i < SALTS.length; i++) { s = MD5(s + SALTS[i]); }
        return "1." + s;
    }
    function newCaptcha(action, rejected) {
        if (captcha !== rejected) { return Promise.resolve(); }          // 别的请求已经换过了
        if (captchaing) { return captchaing; }
        var did = device(), ts = String(Date.now());
        captchaing = call("user", "POST", "/v1/shield/captcha/init?client_id=" + CLIENT_ID, idHeaders(), {
            action: action, captcha_token: captcha, client_id: CLIENT_ID, device_id: did,
            meta: { captcha_sign: sign(did, ts), user_id: session ? session.sub : "", package_name: PACKAGE, client_version: VERSION, timestamp: ts },
            redirect_uri: "https://api.mypikpak.com/v1/auth/callback"
        }).then(function (r) {
            var e = envelope(r);
            if (e) { R("验证令牌没拿到：HTTP " + e.status + " " + e.code + " " + e.name2); throw e; }
            if (!r.json.captcha_token) {
                var page = !!r.json.url;
                R("PikPak 要人工验证" + (page ? "（给了验证页）" : ""));
                throw PPError(T("PikPak 要求验证身份。在手机上打开 PikPak，用一下再回来试"), { verify: true });
            }
            captcha = r.json.captcha_token;
            R("换了验证令牌（" + action + "），" + r.ms + "ms");
        });
        var done = function () { captchaing = null; };
        captchaing.then(done, done);
        return captchaing;
    }

    /* 带登录的请求。action：验证令牌按「方法:路径」要，路径里的编号去掉 */
    async function api(method, path, body, opts) {
        opts = opts || {};
        var action = opts.action || method + ":" + path.split("?")[0], did401 = false, did9 = false, soft = 0;
        for (;;) {
            if (!session) { throw PPError(T("还没有登录"), { signedOut: true }); }
            if (session.exp <= now()) { await refresh(); }
            var tok = session.at, cap = captcha, h = idHeaders();
            h.Authorization = "Bearer " + tok;
            h["X-Captcha-Token"] = cap;
            var r = await call("api-drive", method, path, h, body, opts.ms);
            var e = envelope(r);
            if (!e) {
                if (r.ms > 4000) { R(method + " " + bare(path) + " 慢：" + r.ms + "ms"); }
                return r.json || {};
            }
            if (e.status === 401 && !did401) {
                did401 = true;
                if (session && session.at === tok) { session.exp = 0; }
                continue;
            }
            if (e.code === 9 && /^captcha/.test(e.name2) && !did9) { did9 = true; await newCaptcha(action, cap); continue; }
            if ((e.status === 429 || e.status === 503 || (method === "GET" && e.status >= 500)) && soft < 2) { soft++; await sleep(600 * soft); continue; }
            R(method + " " + bare(path) + " 出错：HTTP " + e.status + " " + e.code + " " + e.name2 + "，" + r.ms + "ms");
            throw e;
        }
    }
    function qs(o) { return Object.keys(o).filter(function (k) { return o[k] !== undefined && o[k] !== null; }).map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(o[k]); }).join("&"); }

    /* ---------- 扫码登录 ---------- */

    /* 码 5 分钟过期，过期就换一张接着等。onCode({url, code, left})：url 是二维码里的地址，手机上打开、登录过的话点一下确认 */
    function login(o) {
        var stop = false, timer = 0, wake = null;
        function wait(ms) { return new Promise(function (r) { wake = r; timer = setTimeout(r, ms); }); }
        var done = (async function () {
            var n = 0, fails = 0;
            while (!stop) {
                var did = newDevice(), h = idHeaders(), r, j, e;
                h["X-Device-Id"] = did;
                try {
                    r = await call("user", "POST", "/v1/auth/device/code", h, { client_id: CLIENT_ID, scope: SCOPE });
                    e = envelope(r);
                    if (e) { throw e; }
                } catch (x) {
                    fails++;
                    R("要登录码没成（第 " + fails + " 次）：" + (x.net ? "网络" : "HTTP " + x.status + " " + x.code + " " + x.name2));
                    if (o.onFail) { o.onFail(x, fails); }
                    await wait(Math.min(15000, 2000 * fails));
                    continue;
                }
                fails = 0;
                j = r.json;
                var left = +j.expires_in || 300, every = Math.max(2, +j.interval || 5), until = Date.now() + left * 1000;
                R("登录码第 " + (++n) + " 张，" + left + " 秒有效，" + every + " 秒问一次");
                o.onCode({ n: n, left: left, until: until, code: j.user_code,
                           url: "https://mypikpak.com/drive/qr-login?" + qs({ client_id: CLIENT_ID, scope: SCOPE, user_code: j.user_code, platform: "Samsung TV" }) });
                while (!stop && Date.now() < until - 3000) {
                    await wait(every * 1000);
                    if (stop) { break; }
                    var p;
                    try {
                        p = await call("user", "POST", "/v1/auth/token", h,
                                       { client_id: CLIENT_ID, grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: j.device_code }, 15000);
                    } catch (x2) { if (o.onFail) { o.onFail(x2, 1); } continue; }
                    e = envelope(p);
                    if (!e) {
                        if (!p.json || !p.json.access_token || !p.json.refresh_token) { R("登录回答里缺令牌"); continue; }
                        keep(p.json, did);
                        put(DEV, did);
                        R("登录成了（第 " + n + " 张码）");
                        return;
                    }
                    if (e.code === 4050 || e.name2 === "authorization_pending") { continue; }
                    if (e.name2 === "slow_down") { every += 5; continue; }
                    if (e.status === 429 || e.status >= 500) { every = Math.min(15, every + 2); continue; }
                    R("这张码作废：HTTP " + e.status + " " + e.code + " " + e.name2);
                    if (e.name2 === "access_denied" && o.onFail) { o.onFail(PPError(T("手机上点了拒绝，换一张码再来")), 1); }
                    break;
                }
            }
            throw PPError("cancelled", { cancelled: true });
        })();
        return { done: done, cancel: function () { stop = true; clearTimeout(timer); if (wake) { wake(); } } };
    }

    /* ---------- 文件 ---------- */

    var VIDEO_EXT = /\.(mp4|m4v|mov|mkv|webm|ts|m2ts|mts|avi|wmv|flv|rmvb|rm|mpg|mpeg|vob|3gp|asf|f4v|ogv|divx)$/i;
    var AUDIO_EXT = /\.(mp3|m4a|aac|flac|wav|ogg|opus|ape|wma|alac)$/i;
    var SUB_EXT = /\.(srt|ass|ssa|vtt)$/i;
    function kindOf(f) {
        if (f.kind === "drive#folder") { return "folder"; }
        var n = f.name || "", m = f.mime_type || "";
        if (SUB_EXT.test(n)) { return "sub"; }
        if (/^video\//.test(m) || VIDEO_EXT.test(n)) { return "video"; }
        if (/^audio\//.test(m) || AUDIO_EXT.test(n)) { return "audio"; }
        if (/^image\//.test(m)) { return "image"; }
        return "other";
    }
    function toItem(f) {
        var p = f.params || {};
        return {
            id: f.id, kind: kindOf(f), name: f.name || "", size: +f.size || 0, parent: f.parent_id || "", hash: f.hash || "",
            ext: (/\.([a-z0-9]{1,5})$/i.exec(f.name || "") || ["", ""])[1].toLowerCase(), mime: f.mime_type || "",
            thumb: f.thumbnail_link || "", created: Date.parse(f.created_time) || 0, modified: Date.parse(f.modified_time) || 0,
            duration: +p.duration || 0, width: +p.width || 0, height: +p.height || 0,
            star: (f.tags || []).some(function (t) { return t.name === "STAR"; }) || !!f.starred,
            trashed: !!f.trashed, phase: f.phase || ""
        };
    }
    var DONE = "PHASE_TYPE_COMPLETE";
    /* 一页。parent "" 是根目录，"*" 是整个网盘。服务器认的过滤只有 kind、trashed、system_tag 这几样，按名字搜没有接口 */
    async function list(parent, token, filters) {
        var f = { trashed: { eq: false }, phase: { eq: DONE } };
        for (var k in filters || {}) { f[k] = filters[k]; }
        var j = await api("GET", "/drive/v1/files?" + qs({ parent_id: parent || "", thumbnail_size: "SIZE_LARGE", limit: 500, with_audit: "false",
                                                          filters: JSON.stringify(f), page_token: token || undefined }));
        return { items: (j.files || []).map(toItem), next: j.next_page_token || "" };
    }
    async function listAll(parent, filters, max, onPage) {
        var out = [], tok = "", n = 0;
        do {
            var p = await list(parent, tok, filters);
            out = out.concat(p.items);
            tok = p.next;
            n++;
            if (onPage && onPage(p.items, !!tok) === false) { break; }
        } while (tok && n < (max || 10));
        out.more = !!tok;
        return out;
    }

    /* ---------- 播放地址 ---------- */

    function param(url, name) { var m = new RegExp("[?&]" + name + "=([^&]*)").exec(url || ""); return m ? decodeURIComponent(m[1]) : ""; }
    function pathOf(url) { return String(url || "").replace(/^https?:\/\/[^/]+/, "").split("?")[0]; }
    function until(l) {
        var x = l && (l.expire || param(l.url, "expire")), n = +x;
        if (!x) { return 0; }
        return n ? (n > 1e12 ? n : n * 1000) : (Date.parse(x) || 0);
    }
    function usable(l) { return !!(l && l.url); }
    function limited(l) { return /^(1|101)$/.test(param(l.url, "x_limited")); }

    /* 一个文件的签名地址。原画有两份：medias 里 is_origin 的（会员的，单连接上限高得多）和普通下载那份；都给出来，前一份优先。
     * is_origin 那份偶尔装的是转码流（大的 4K）：链接带 category=transcoded / t=1，或者和某个转码档是同一个对象，就不当原画。
     * 转码档是 MPEG-TS（H.264 + AAC），一样能按段读 */
    async function detail(id) {
        var j = await api("GET", "/drive/v1/files/" + encodeURIComponent(id) + "?" + qs({ thumbnail_size: "SIZE_LARGE" }), undefined, { action: "GET:/drive/v1/files", ms: 30000 });
        var medias = j.medias || [], raw = (j.links || {})["application/octet-stream"], links = [];
        if (!usable(raw) && j.web_content_link) { raw = { url: j.web_content_link }; }
        var coded = medias.filter(function (m) { return !m.is_origin && usable(m.link); });
        var origin = medias.filter(function (m) { return m.is_origin; })[0];
        if (origin && usable(origin.link)) {
            var ol = origin.link, fake = param(ol.url, "category") === "transcoded" || param(ol.url, "t") === "1" ||
                (pathOf(ol.url) !== pathOf(raw && raw.url) && pathOf(ol.url).length > 12 && coded.some(function (m) { return pathOf(m.link.url) === pathOf(ol.url); }));
            if (!fake) { links.push(ol); }
        }
        if (usable(raw)) { if (links.length && limited(links[0]) && !limited(raw)) { links.unshift(raw); } else { links.push(raw); } }
        var it = toItem(j);
        return {
            item: it,
            original: links.length ? { q: "", urls: links.map(function (l) { return l.url; }), size: it.size, until: until(links[0]), info: info(origin) } : null,
            variants: coded.map(function (m) {
                return { q: m.resolution_name || m.media_name || "", urls: [m.link.url], size: 0, until: until(m.link), info: info(m) };
            })
        };
    }
    function info(m) {
        var v = m && m.video;
        return v ? { w: +v.width || 0, h: +v.height || 0, dur: +v.duration || 0, rate: +v.bit_rate || 0, vc: v.video_codec || "", ac: v.audio_codec || "",
                     box: v.video_type || "", hdr: v.hdr_type || "" } : null;
    }

    /* ---------- 播放记录、最近添加 ---------- */

    async function events(types, max) {
        var out = [], tok = "";
        for (var n = 0; n < (max || 1); n++) {
            var q = { thumbnail_size: "SIZE_LARGE", limit: 100, page_token: tok || undefined };
            if (types) { q.filters = JSON.stringify({ type: { in: types } }); }
            var j = await api("GET", "/drive/v1/events?" + qs(q));
            out = out.concat(j.events || []);
            tok = j.next_page_token || "";
            if (!tok) { break; }
        }
        return out;
    }
    /* 一个文件一条，最近放的在前；t / d 是看到第几秒、总长几秒（手机上放的也在里面） */
    async function history() {
        return (await events("TYPE_PLAY", 2)).map(function (e) {
            var p = e.params || {}, f = e.reference_resource;
            return { eid: e.id, fileId: e.file_id, t: +p.play_seconds || 0, d: +p.play_duration || 0, at: Date.parse(e.updated_time) || 0,
                     item: f && f.id && !f.trashed ? toItem(f) : null };
        });
    }
    /* 云下载和上传带来的，最近的在前。文件夹也在里面（磁力多半是一个文件夹） */
    async function recent() {
        var seen = {};
        return (await events("TYPE_RESTORE,TYPE_UPLOAD", 2)).map(function (e) { return e.reference_resource; })
            .filter(function (f) { if (!f || !f.id || f.trashed || seen[f.id]) { return false; } seen[f.id] = 1; return true; }).map(toItem);
    }
    /* 报看到哪了。隔 5 秒以内的第二次会被服务器丢掉，所以由调用方控制节奏 */
    function reportPlay(id, t, d) {
        return api("POST", "/drive/v1/events", { event: { type: "TYPE_PLAY", file_id: id, params: { play_duration: String(Math.round(d)), play_seconds: String(Math.round(t)) } } });
    }
    function forget(eids) { return api("POST", "/drive/v1/events:delete", { ids: eids }); }

    /* ---------- 云下载 ---------- */

    async function tasks() {
        var j = await api("GET", "/drive/v1/tasks?" + qs({ type: "offline", thumbnail_size: "SIZE_LARGE", limit: 50, with: "reference_resource",
            filters: JSON.stringify({ phase: { in: "PHASE_TYPE_PENDING,PHASE_TYPE_RUNNING,PHASE_TYPE_ERROR,PHASE_TYPE_COMPLETE" } }) }));
        return (j.tasks || []).map(function (t) {
            return { id: t.id, name: t.name || t.file_name || "", phase: String(t.phase || "").replace("PHASE_TYPE_", "").toLowerCase(), pct: +t.progress || 0,
                     msg: t.message || "", size: +t.file_size || 0, fileId: t.file_id || "", created: Date.parse(t.created_time) || 0,
                     item: t.reference_resource && t.reference_resource.id ? toItem(t.reference_resource) : null };
        });
    }
    async function addUrl(url, parent) {
        var b = { kind: "drive#file", upload_type: "UPLOAD_TYPE_URL", url: { url: url } };
        if (parent) { b.parent_id = parent; } else { b.folder_type = "DOWNLOAD"; }
        var j = await api("POST", "/drive/v1/files", b, { ms: 30000 });
        return j.task ? { id: j.task.id, name: j.task.name || "" } : { id: "", name: (j.file && j.file.name) || "" };
    }
    function dropTasks(ids) { return api("DELETE", "/drive/v1/tasks?" + ids.map(function (i) { return "task_ids=" + encodeURIComponent(i); }).join("&") + "&delete_files=false"); }

    /* ---------- 其他 ---------- */

    function star(ids, on) { return api("POST", "/drive/v1/files:" + (on ? "star" : "unstar"), { ids: ids }); }
    function trash(ids) { return api("POST", "/drive/v1/files:batchTrash", { ids: ids }); }
    async function quota() {
        var j = await api("GET", "/drive/v1/about"), q = j.quota || {};
        return { limit: +q.limit || 0, used: +q.usage || 0, trash: +q.usage_in_trash || 0 };
    }
    async function me() {
        if (!session || session.exp <= now()) { await refresh(); }
        var h = idHeaders();
        h.Authorization = "Bearer " + session.at;
        var r = await call("user", "GET", "/v1/user/me", h), e = envelope(r);
        if (e) { throw e; }
        return { name: r.json.name || r.json.email || r.json.phone_number || "" };
    }
    async function vip() {
        var j = await api("GET", "/drive/v1/privilege/vip"), d = j.data || {};
        return { type: d.type || d.vip_type || "", status: d.status || "", until: Date.parse(d.expire) || 0 };
    }
    /* 云端字幕：别人传的、从片子里抽出来的、语音识别的。source：0 上传 1 抽出来的 2 语音识别 */
    async function cloudSubs(hash, dur) {
        if (!hash) { return []; }
        var j = await api("GET", "/oracle/subtitle?" + qs({ gcid: hash.toUpperCase(), duration: dur ? Math.round(dur) : undefined }), undefined, { ms: 12000 });
        return (Array.isArray(j.data) ? j.data : []).filter(function (x) { return x && x.url; }).map(function (x) {
            return { url: x.url, ext: (x.ext || "srt").toLowerCase(), name: x.name || "", langs: x.languages || [], source: +x.source || 0, score: +x.score || 0 };
        });
    }

    return {
        login: login, signedIn: function () { return !!session; }, onExpired: function (fn) { expiredFn = fn; },
        logout: function () { dropSession(); },
        list: list, listAll: listAll, detail: detail, toItem: toItem, kindOf: kindOf,
        history: history, reportPlay: reportPlay, forget: forget, recent: recent,
        tasks: tasks, addUrl: addUrl, dropTasks: dropTasks, star: star, trash: trash, quota: quota, me: me, vip: vip, cloudSubs: cloudSubs,
        param: param, rootName: function () { return ROOTS[root]; },
        /* 给测试的 */
        _sign: sign, _api: api, _refresh: refresh, _id: CLIENT_ID
    };
})();
