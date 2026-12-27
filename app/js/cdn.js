/* PikPak 的 CDN → 播放引擎（player.js）要的数据源：{size, stream(offset, signal, throttle) → {start, iter}, recover(step), stats()}。
 *
 * 为什么要并发：CDN 在新加坡一带，一条连接的速度大约是「窗口 64KB ÷ 往返时间」，欧洲往返 160ms 就只有几百 KB/s
 * （pikpak-kotlin 的 wiki：德国单连接普通下载 0.18 MiB/s、原画 1.7，四条 5.1；宽的 Range 开头 128–256KB 很快、后面被限）。
 * 所以把要读的那段切成小份、几条连接一起要，按顺序拼好交出去。一个签名地址服务器最多让开 8 条，第 9 条回 503。
 *
 * 光一起要还不够：浏览器的 HTTP 缓存对同一个地址加锁，同时发的几个 Range 请求会一个一个排队，6 条连接等于 1 条（2026-12-27：本机的服务器
 * 从头到尾只看到 1 条，首字节平均 1 秒，都花在排队上）。请求带上 Cache-Control: no-cache 就不经过那把锁，真的 6 条一起跑，
 * 24 份 256KB 从 3.7 秒变 0.6 秒。顺带片子的数据也不往电视的缓存里写。no-store 这个请求头不管用，别换。
 *
 * 签名管的是路径和参数，不管主机：dl-z01a-00xx 这一族的地址换到同族别的主机照样能取（wiki 09-28 核对过字节）。
 * dl-a10b-xxxx 不行，那一族每台只存自己那份，换了主机回 206 但是空的。 */
var Cdn = (function () {
    "use strict";

    var CH = 512 * 1024;             // 交给播放引擎的一块（起点按它对齐，引擎的窗口靠这个接得上）
    var CONNS = 6;                   // 一次几条连接（浏览器对一台主机最多也就 6 条）
    var FIRST = 128 * 1024;          // 刚开始读（打开、跳转）的份：小，先到先放
    var PARTS = [256 * 1024, 512 * 1024, 1024 * 1024];       // 之后的份：从 256KB 起自己试，见 tuner
    var STALL = 8000;                // 一份这么久没有新字节就掐掉重要
    var STALL_NEW = 4500;            // 这台主机还一个字节都没给过、又有别的地址可换：不等那么久（打开时撞上死主机，差的就是这几秒）
    var TRIES = 4;

    function tx(s) { return typeof I18n !== "undefined" ? I18n.t.apply(null, arguments) : s; }
    function R(s) { try { Log.report("cdn", s); } catch (e) {} }
    function sleep(ms, signal) {
        return new Promise(function (r) { var t = setTimeout(r, ms); if (signal) { signal.addEventListener("abort", function () { clearTimeout(t); r(); }); } });
    }
    function hostOf(u) { return (/^https?:\/\/([^/?#]+)/.exec(u || "") || ["", ""])[1]; }
    /* 日志里写的：dl-z01a-0042 这样的机器名，不带签名 */
    function node(u) { return hostOf(u).split(".")[0]; }
    /* 一档的几份地址各在哪台机器上 */
    function nodes(x) { return x.urls.map(node).join(" / "); }
    function onHost(u, host) { return u.replace(/^(https?:\/\/)[^/?#]+/, "$1" + host); }

    function err(msg, more) { var e = new Error(msg); for (var k in more || {}) { e[k] = more[k]; } return e; }

    /* 一份 [a, b)。核对过才算数：206、Content-Range 对得上、字节数对得上（CDN 掐断的连接在浏览器里会被当成正常结束） */
    function part(url, a, b, signal, onBytes, stall) {
        return new Promise(function (ok, no) {
            var x = new XMLHttpRequest(), t0 = performance.now(), last = t0, got = 0, tick = 0, over = false, ttfb = 0;
            function end(fn, v) { if (over) { return; } over = true; clearInterval(tick); if (signal) { signal.removeEventListener("abort", stop); } fn(v); }
            function stop() { try { x.abort(); } catch (e) {} end(no, err("aborted", { aborted: true })); }
            if (signal && signal.aborted) { no(err("aborted", { aborted: true })); return; }
            x.open("GET", url, true);
            x.responseType = "arraybuffer";
            x.setRequestHeader("Range", "bytes=" + a + "-" + (b - 1));
            x.setRequestHeader("Cache-Control", "no-cache");        // 不能去掉，见文件头：没有它，几条连接会排成一条
            x.onreadystatechange = function () { if (x.readyState === 2) { ttfb = performance.now() - t0; last = performance.now(); } };
            x.onprogress = function (e) { last = performance.now(); if (e.loaded > got) { if (onBytes) { onBytes(e.loaded - got); } got = e.loaded; } };
            x.onload = function () {
                var st = x.status, buf = x.response, why = "";
                try { why = x.getResponseHeader("x-xos-err-desc") || ""; } catch (e) {}
                if (st !== 206) { end(no, err("HTTP " + st, { status: st, why: why })); return; }
                var cr = /bytes (\d+)-(\d+)\/(\d+|\*)/.exec(x.getResponseHeader("content-range") || "");
                if (cr && +cr[1] !== a) { end(no, err(tx("服务器给错了位置"), { status: st, bad: true })); return; }
                var n = buf ? buf.byteLength : 0;
                if (n > got && onBytes) { onBytes(n - got); }
                if (n !== b - a && !(cr && +cr[3] < b && n === +cr[3] - a)) { end(no, err("短了：要 " + (b - a) + " 来 " + n, { status: st, bad: true })); return; }
                end(ok, { buf: new Uint8Array(buf), total: cr && cr[3] !== "*" ? +cr[3] : 0, ms: performance.now() - t0, ttfb: ttfb });
            };
            x.onerror = function () { end(no, err("network", { net: true })); };
            tick = setInterval(function () {
                if (performance.now() - last > (stall || STALL)) { try { x.abort(); } catch (e) {} end(no, err("stall", { stall: true })); }
            }, 500);
            if (signal) { signal.addEventListener("abort", stop); }
            x.send();
        });
    }

    /* 文件多大。转码档的接口里不给大小，问 CDN 要一个字节，看 Content-Range */
    async function sizeOf(url) {
        var p = await part(url, 0, 1, null, null);
        if (!p.total) { throw err(tx("不知道文件多大")); }
        return p.total;
    }

    /* 一份多大。份越大，花在「等首字节」上的比例越小（往返 160ms 时 1MB 比 256KB 快一半）；可有的机器一个请求超过 256KB 之后
     * 压到几十 KB/s（pikpak-kotlin 11-10 实测），大了反而慢。所以试：每档收满 N 份，算一条连接的速度，比上一档快 8% 以上就再大一档，
     * 不然退回去、一分钟内不再试。换了主机从头来 */
    function tuner(sizes) {
        var N = 12, i = 0, got = [], hold = 0;
        function clear() { got = sizes.map(function () { return { n: 0, b: 0, ms: 0, rate: 0 }; }); }
        clear();
        return {
            size: function () { return sizes[i]; },
            reset: function () { i = 0; hold = 0; clear(); },
            add: function (len, ms, now) {
                var k = sizes.indexOf(len);
                if (k !== i) { return; }
                var g = got[k];
                g.n++; g.b += len; g.ms += ms;
                if (g.n < N) { return; }
                g.rate = g.b / g.ms; g.n = g.b = g.ms = 0;
                if (i > 0 && g.rate < got[i - 1].rate * 1.08) { i--; hold = now + 60000; got[i].n = got[i].b = got[i].ms = 0; }
                else if (i < sizes.length - 1 && now >= hold) { i++; got[i].n = got[i].b = got[i].ms = 0; }
            }
        };
    }

    /* o：{urls, size, until, again() → Promise<{urls, until}>（签名过期时重新要）, conns, first, part} */
    function source(o) {
        var urls = o.urls.slice(), pick = 0, until = o.until || 0, renewing = null, gen = 0;
        var conns = o.conns || CONNS, first = o.first || FIRST, tune = tuner(o.parts || PARTS);
        var st = { bytes: 0, reqs: 0, fails: 0, renew: 0, moved: 0, ttfb: 0, ttfbN: 0, max: 0 };

        /* 整部片子一起算，最多 conns 条在路上：引擎有时两路一起读（音视频在文件里隔得远的 MP4、跳转时旧的一路还没停干净），
         * 各开各的就会撞上服务器 8 条的上限。排着队的里面，作废了的直接出列 */
        var active = 0, line = [], gave = {};
        function next1() {
            while (active < conns && line.length) {
                var w = line.shift();
                if (w.signal && w.signal.aborted) { w.no(err("aborted", { aborted: true })); continue; }
                active++;
                st.max = Math.max(st.max, active);
                w.ok();
            }
        }
        function enter(signal) {
            return new Promise(function (ok, no) {
                line.push({ signal: signal, ok: ok, no: no });
                next1();
            });
        }
        function leave() { active--; next1(); }
        function url() { return urls[pick % urls.length]; }

        function renew(why) {
            if (renewing) { return renewing; }
            if (!o.again) { return Promise.reject(err(tx("播放地址过期了"))); }
            R("重新取播放地址（" + why + "）");
            renewing = o.again().then(function (n) {
                urls = n.urls.slice(); until = n.until || 0; pick = 0; gen++; st.renew++;
                R("拿到新的播放地址：" + nodes({ urls: urls }));
            });
            var done = function () { renewing = null; };
            renewing.then(done, done);
            return renewing;
        }
        /* 换一条路：先换另一份地址；没有就在同族里换一台主机（只有 dl-z01a 这一族能换） */
        function move(from, why) {
            if (url() !== from) { return; }              // 别的连接已经换过了
            if (urls.length > 1 && pick + 1 < urls.length) { pick++; }
            else if (/^dl-z01a-\d+$/.test(node(from)) && o.hosts && o.hosts.length) {
                var h = o.hosts.shift();
                if (h === hostOf(from)) { h = o.hosts.shift(); }
                if (!h) { return; }
                urls = urls.concat([onHost(from, h)]);
                pick = urls.length - 1;
            } else { return; }
            st.moved++;
            tune.reset();
            R("换主机 " + node(from) + " → " + node(url()) + "（" + why + "）");
        }

        async function fetchPart(a, b, signal) {
            for (var i = 0; ; i++) {
                if (until && Date.now() > until - 60000) { try { await renew("快到期了"); } catch (e) {} }
                await enter(signal);
                /* 排到了再看地址：等的时候别的连接可能已经换了主机、换了签名 */
                var u = url(), g = gen, got = 0;
                st.reqs++;
                try {
                    var p;
                    try {
                        p = await part(u, a, b, signal, function (n) { st.bytes += n; got += n; }, !gave[node(u)] && pick + 1 < urls.length ? STALL_NEW : 0);
                        gave[node(u)] = 1;
                    } finally { leave(); }
                    st.ttfb += p.ttfb; st.ttfbN++;
                    tune.add(b - a, p.ms, performance.now());
                    return p.buf;
                } catch (e) {
                    if (e.aborted || (signal && signal.aborted)) { throw e; }
                    st.fails++;
                    if (st.fails <= 12 || st.fails % 20 === 0) {
                        R("第 " + st.fails + " 次没取到（" + node(u) + "，" + (a / 1048576).toFixed(1) + "MB 处 " + ((b - a) >> 10) + "KB）：" + e.message + (e.why ? " 说明 " + e.why : ""));
                    }
                    if (i >= TRIES - 1) { throw e; }
                    if (e.status === 401 || e.status === 403) {
                        if (g === gen) { try { await renew("HTTP " + e.status); } catch (e2) { throw e2; } }
                    } else if (e.status === 503 || e.status === 429) {
                        await sleep(400 + 400 * i, signal);        // 连接开多了，等一下
                    } else {
                        /* 一个字节都没给的（不出声、连不上）当场换；给了一半断的先在原处再要一次 */
                        if (i >= 1 || !got) { move(u, e.message); }
                        await sleep(200 * (i + 1), signal);
                    }
                }
            }
        }

        return {
            size: o.size,
            node: function () { return node(url()); },
            /* 从 offset 所在的那一块起按顺序吐 512KB 一块。conns 份同时在路上，前面的到了才交后面的；throttle 不放行就不要新的 */
            stream: function (offset, signal, throttle) {
                var start = Math.floor(offset / CH) * CH;
                async function* gen1() {
                    var ac = new AbortController(), off = function () { ac.abort(); }, q = [], next = start, sent = 0;
                    if (signal) { if (signal.aborted) { return; } signal.addEventListener("abort", off); }
                    function fill() {
                        while (q.length < conns && next < o.size) {
                            var len = sent < 8 ? first : tune.size(), a = next, b = Math.min(o.size, a + len);
                            next = b; sent++;
                            var p = fetchPart(a, b, ac.signal);
                            p.catch(function () {});             // 前面的先出错、后面的没人等：不算未处理的异常
                            q.push(p);
                        }
                    }
                    try {
                        var buf = new Uint8Array(CH), n = 0;
                        fill();
                        while (q.length) {
                            var d = await q[0];
                            q.shift();
                            for (var i = 0; i < d.length;) {
                                var take = Math.min(CH - n, d.length - i);
                                buf.set(d.subarray(i, i + take), n);
                                n += take; i += take;
                                if (n === CH) { if (throttle) { await throttle(); } fill(); yield buf; buf = new Uint8Array(CH); n = 0; }
                            }
                            fill();
                        }
                        if (n) { if (throttle) { await throttle(); } yield buf.subarray(0, n); }
                    } finally {
                        ac.abort();
                        if (signal) { signal.removeEventListener("abort", off); }
                    }
                }
                return { start: start, iter: gen1() };
            },
            /* 播放引擎卡住时一级级叫（player.js 的 stalled）：1 重新取播放地址，2 换主机 */
            recover: function (step) {
                if (step === 1) { return renew("卡住了").then(function () { return "现在从 " + node(url()) + " 取"; }); }
                var from = url();
                move(from, "卡住了");
                return Promise.resolve(url() === from ? "没有别的主机可换" : "换到 " + node(url()));
            },
            stats: function () { return { bytes: st.bytes, reqs: st.reqs, fails: st.fails, renew: st.renew, moved: st.moved, max: st.max, part: tune.size() >> 10, ttfb: st.ttfbN ? Math.round(st.ttfb / st.ttfbN) : 0 }; }
        };
    }

    return { source: source, sizeOf: sizeOf, part: part, node: node, nodes: nodes, hostOf: hostOf,  CONNS: CONNS, CH: CH, _tuner: tuner };
})();
