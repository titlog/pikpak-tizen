/* 电视上的自动走查（deploy.sh --walk / --probe 打包时写进 SELFTEST 才跑）。结果一行行报到开发机的收集器：st: PASS / FAIL …
 *
 * walk：不用账号。应用连到局域网里假的 PikPak（test/lan.mjs，先开着），只用遥控器按键走一遍：扫码、列表、文件夹、续播、快进、暂停、
 *   换清晰度、字幕、4K HEVC、AVI / DTS 换转码、签名过期、主机不出声、下一集、坏文件、搜索、设置。
 * probe：第一次在电视上要弄清的事。没登录也能测的先测（跨域、请求头）；扫码登录之后接着测：
 *   列目录、取播放地址；CDN 一条 / 几条连接各多快、一份多大合适；原画、转码档在播放引擎里放、跳转；AVPlay 同一个地址放不放得了。
 * 文件名一律包 Diag.priv()。测完装回正常构建。 */
(function () {
    "use strict";
    if (typeof SELFTEST === "undefined" || !SELFTEST) { return; }
    function R(s) { Log.report("st", s); }
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    var fails = 0;
    function check(ok, what, more) { if (!ok) { fails++; } R((ok ? "PASS " : "FAIL ") + what + (more !== undefined ? "：" + more : "")); return ok; }
    async function until(f, ms) { var t = Date.now(), v; while (Date.now() - t < ms) { try { v = f(); } catch (e) { v = null; } if (v) { return v; } await sleep(200); } return null; }
    var video = document.getElementById("v"), app = window.__app;
    async function moving(ms) {
        var t = Date.now(), last = -1;
        while (Date.now() - t < ms) {
            if (app.shown() && !video.paused && last >= 0 && video.currentTime > last + 0.05) { return Date.now() - t; }
            last = video.currentTime;
            await sleep(100);
        }
        return 0;
    }

    /* 没登录就能问的：接口不发 CORS 头，widget 里读不读得到回答；自定义头带没带出去 */
    async function open1() {
        var did = "0123456789abcdef0123456789abcdef";
        await new Promise(function (done) {
            var x = new XMLHttpRequest();
            x.open("GET", "https://api-drive.mypikpak.com/drive/v1/about");
            x.setRequestHeader("X-Device-Id", did);
            x.onload = function () { check(x.status === 401 && /error_code/.test(x.responseText), "XHR 跨域读得到 PikPak 的回答", "HTTP " + x.status); done(); };
            x.onerror = function () { check(false, "XHR 跨域读得到 PikPak 的回答", "network error"); done(); };
            x.send();
        });
        try { var r = await fetch("https://api-drive.mypikpak.com/drive/v1/about", { headers: { "X-Device-Id": did } }); R("fetch 跨域：HTTP " + r.status + "，" + (await r.text()).length + " 字"); }
        catch (e) { R("fetch 跨域不行：" + e.message + "（只用 XHR）"); }
        /* CDN 的 403 也读得到状态码才分得开「签名过期」和「断网」 */
        try { await Cdn.part("https://dl-z01a-0044.mypikpak.com/download/?fid=x", 0, 1024, null, null); R("CDN 居然给了"); }
        catch (e2) { check(e2.status === 403, "CDN 的 403 读得到状态码", e2.message); }
        var va = typeof webapis !== "undefined" && webapis.avplay;
        R("AVPlay " + (va ? "有" : "没有") + "；MSE：" + ["video/mp4; codecs=\"avc1.640028\"", "video/mp4; codecs=\"hvc1.2.4.L153.B0\"", "video/mp4; codecs=\"av01.0.12M.10\"", "audio/mp4; codecs=\"ec-3\"", "audio/mp4; codecs=\"ac-3\"", "audio/mp4; codecs=\"opus\""]
            .map(function (m) { return /"(.*)"/.exec(m)[1].split(".")[0] + (MediaSource.isTypeSupported(m) ? "✓" : "✗"); }).join(" "));
    }

    /* 一段 total 字节，conns 条连接、每份 len：多快 */
    async function speed(url, from, total, conns, len) {
        var next = from, end = from + total, bytes = 0, t0 = performance.now(), bad = 0, ttfb = 0, n = 0;
        async function worker() {
            while (next < end) {
                var a = next;
                next += len;
                try { var p = await Cdn.part(url, a, a + len, null, null); bytes += p.buf.length; ttfb += p.ttfb; n++; } catch (e) { bad++; if (bad > 6) { return; } }
            }
        }
        var w = [];
        for (var i = 0; i < conns; i++) { w.push(worker()); }
        await Promise.all(w);
        var s = (performance.now() - t0) / 1000;
        return { rate: bytes / 1048576 / s, bad: bad, ttfb: n ? Math.round(ttfb / n) : 0 };
    }

    /* 签名地址里和速度有关的几个参数（不含签名） */
    function limits(x) {
        return x.urls.map(function (u) { return Cdn.node(u) + " ms=" + PP.param(u, "ms") + " th=" + PP.param(u, "th") + " cat=" + PP.param(u, "category") + " t=" + PP.param(u, "t") + " 限=" + (PP.param(u, "x_limited") || "-"); }).join(" | ");
    }

    async function avplay(url, what) {
        if (typeof webapis === "undefined" || !webapis.avplay) { return; }
        var av = webapis.avplay, o = document.createElement("object"), t0 = performance.now(), got = null, err = "";
        o.type = "application/avplayer";
        o.style.cssText = "position:absolute;left:0;top:0;width:1920px;height:1080px;z-index:99";
        document.body.appendChild(o);
        try {
            av.open(url);
            av.setListener({ onerror: function (e) { err = String(e); }, oncurrentplaytime: function (ms) { if (ms > 300 && got === null) { got = performance.now() - t0; } },
                             onbufferingstart: function () {}, onbufferingcomplete: function () {}, onstreamcompleted: function () {} });
            av.setDisplayRect(0, 0, 1920, 1080);
            await new Promise(function (ok, no) { av.prepareAsync(ok, function (e) { no(new Error(e && (e.message || e.name) || String(e))); }); });
            var pre = Math.round(performance.now() - t0);
            av.play();
            await until(function () { return got !== null || err; }, 20000);
            var tr = [];
            try { tr = av.getTotalTrackInfo().map(function (t) { return t.type + (t.extra_info ? " " + String(t.extra_info).replace(/\s+/g, "").slice(0, 120) : ""); }); } catch (e) {}
            R("AVPlay " + what + "：准备 " + pre + "ms，走起来 " + (got === null ? "没有" : Math.round(got) + "ms") + (err ? "，出错 " + err : "") + "；轨道 " + tr.length + "：" + Diag.priv(tr.join(" | ")));
            if (got !== null) {
                var t1 = performance.now(), d = av.getDuration();
                await new Promise(function (ok) { try { av.seekTo(Math.round(d / 2), ok, function (e) { R("AVPlay 跳转出错 " + (e && e.message)); ok(); }); } catch (e) { R("AVPlay 跳转抛 " + e.message); ok(); } });
                R("AVPlay " + what + "：跳到一半 " + Math.round(performance.now() - t1) + "ms");
                await sleep(3000);
            }
        } catch (e) { R("AVPlay " + what + " 没成：" + e.message + (err ? "，" + err : "")); }
        try { av.stop(); } catch (e) {}
        try { av.close(); } catch (e) {}
        o.remove();
    }

    async function probe() {
        await sleep(1500);
        await open1();
        if (!PP.signedIn()) { R("等扫码登录…（屏幕上的码，手机扫）"); await until(function () { return PP.signedIn(); }, 30 * 60000); }
        if (!check(PP.signedIn(), "登录")) { return; }
        await sleep(1500);
        try { var q = await PP.quota(), v = await PP.vip().catch(function (e) { return { type: "问不到 " + e.message }; }); R("用量 " + (q.used / 1073741824).toFixed(1) + " / " + (q.limit / 1073741824).toFixed(0) + " GB，会员 " + (v.type || "?") + " " + (v.status || "")); }
        catch (e) { check(false, "用量", e.message); }
        var t0 = performance.now(), root = await PP.list("");
        check(true, "根目录 " + root.items.length + " 项", Math.round(performance.now() - t0) + "ms，下一页 " + (root.next ? "有" : "没有"));
        try { var h = await PP.history(); R("播放记录 " + h.length + " 条，带文件的 " + h.filter(function (x) { return x.item; }).length + "，有进度的 " + h.filter(function (x) { return x.t; }).length); } catch (e) { check(false, "播放记录", e.message); }
        try { var rc = await PP.recent(); R("最近添加 " + rc.length + " 条"); } catch (e) { check(false, "最近添加", e.message); }
        try { var tk = await PP.tasks(); R("云下载 " + tk.length + " 条：" + tk.slice(0, 5).map(function (t) { return t.phase + " " + t.pct + "%"; }).join("，")); } catch (e) { check(false, "云下载", e.message); }
        /* 全盘挑：最大的几部里各种容器、各种大小 */
        t0 = performance.now();
        var all = (await PP.listAll("*", null, 6)).filter(function (x) { return x.kind === "video"; });
        R("整个网盘前几页里的视频 " + all.length + " 部，" + Math.round(performance.now() - t0) + "ms；容器 " + JSON.stringify(all.reduce(function (o, x) { o[x.ext] = (o[x.ext] || 0) + 1; return o; }, {})));
        if (!check(all.length > 0, "网盘里有视频")) { return; }
        all.sort(function (a, b) { return b.size - a.size; });
        var picks = [all[0], all[Math.floor(all.length / 2)]].concat(all.filter(function (x) { return x.ext === "mkv"; }).slice(0, 1), all.filter(function (x) { return x.ext === "mp4"; }).slice(0, 1), all.filter(function (x) { return !/^(mkv|mp4|ts|webm|mov|m4v)$/.test(x.ext); }).slice(0, 1));
        picks = picks.filter(function (x, i) { return x && picks.indexOf(x) === i; });
        for (var i = 0; i < picks.length; i++) {
            var it = picks[i];
            R("== 第 " + (i + 1) + " 部「" + Diag.priv(it.name) + "」." + it.ext + " " + (it.size / 1048576).toFixed(0) + "MB " + it.width + "x" + it.height + " " + it.duration + "s");
            t0 = performance.now();
            var d;
            try { d = await PP.detail(it.id); } catch (e) { check(false, "取播放地址", e.message); continue; }
            R("取播放地址 " + Math.round(performance.now() - t0) + "ms");
            [d.original].concat(d.variants).forEach(function (x) {
                if (!x) { return; }
                R("  " + (x.q || "原画") + "：" + limits(x) +
                  "，" + (x.info ? x.info.w + "x" + x.info.h + " " + x.info.vc + "/" + x.info.ac + " " + (x.info.rate / 1e6).toFixed(2) + "Mbps " + x.info.box + " " + x.info.hdr : "没有编码信息") + "，过期 " + (x.until ? Math.round((x.until - Date.now()) / 3600000) + " 小时后" : "?"));
            });
            if (i === 0 && d.original) {
                var u = d.original.urls[0], base = Math.floor(it.size * 0.3 / 1048576) * 1048576, KB = 1024;
                var plan = [[1, 256], [4, 256], [6, 256], [6, 512], [6, 1024], [6, 128], [1, 4096], [6, 256]];
                for (var k = 0; k < plan.length; k++) {
                    var n = plan[k][0] === 1 ? 4 : 16, s = await speed(u, base + k * 20 * 1048576, n * 1048576, plan[k][0], plan[k][1] * KB);
                    R("速度 " + plan[k][0] + " 条 × " + plan[k][1] + "KB：" + s.rate.toFixed(2) + " MB/s，平均首字节 " + s.ttfb + "ms" + (s.bad ? "，失败 " + s.bad : ""));
                }
                if (d.original.urls[1]) { var s2 = await speed(d.original.urls[1], base + 200 * 1048576, 16 * 1048576, 6, 256 * KB); R("另一份原画地址 6 条 × 256KB：" + s2.rate.toFixed(2) + " MB/s，失败 " + s2.bad); }
            }
            if (d.variants[0]) { var s3 = await speed(d.variants[0].urls[0], 0, 6 * 1048576, 6, 256 * 1024); R("转码 " + d.variants[0].q + " 6 条 × 256KB：" + s3.rate.toFixed(2) + " MB/s，失败 " + s3.bad); }
            /* 播放引擎：原画（放不了会自己换转码的） */
            app.play(it, { startAt: 0 });
            var ms = await moving(60000);
            check(!!ms, "播放引擎放起来了", ms + "ms，" + (app.alt() ? "转码 " + app.alt().q : "原画") + "，" + video.videoWidth + "x" + video.videoHeight);
            if (ms) {
                var dur = it.duration || video.duration;
                for (var j = 1; j <= 3; j++) {
                    app.seek(dur * j / 4);
                    await sleep(400);
                    var b = await moving(40000);
                    check(!!b, "跳到 " + j + "/4", b + "ms，t=" + video.currentTime.toFixed(1));
                }
                await sleep(12000);
                var st = app.stats(), q2 = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : {};
                R("放了一会儿：" + (st.bytes / 1048576).toFixed(0) + "MB，" + st.reqs + " 个请求，没取到 " + st.fails + "，首字节 " + st.ttfb + "ms，丢帧 " + (q2.droppedVideoFrames || 0) + "/" + (q2.totalVideoFrames || 0) + "，字幕 " + (app.subs() ? app.subs().embList.length + " 条片子里的、" + app.subs().files.length + " 个外面的" : "?"));
            }
            var err = document.getElementById("perr").style.display === "block" ? document.getElementById("perr").textContent : "";
            if (err) { R("屏幕上：" + err); }
            app.stop();
            await sleep(1500);
            if (i < 3 && d.original) { await avplay(d.original.urls[0], "原画"); await sleep(1000); }
        }
        R("结束，" + (fails ? fails + " 步失败" : "全部通过"));
    }

    /* ---------------- walk ---------------- */

    var $ = function (id) { return document.getElementById(id); };
    var TV = /Tizen/.test(navigator.userAgent);      // 桌面 Chrome 没有 10 位 HEVC、E-AC-3
    var K = { ok: 13, back: 10009, up: 38, down: 40, left: 37, right: 39 };
    function key(type, k, rep) { document.dispatchEvent(new KeyboardEvent(type, { keyCode: k, repeat: !!rep, bubbles: true })); }
    async function press(k, n) { for (var i = 0; i < (n || 1); i++) { key("keydown", k); await sleep(60); key("keyup", k); await sleep(90); } }
    async function hold(k, ms) { for (var t = 0; t < ms; t += 110) { key("keydown", k, t > 0); await sleep(110); } key("keyup", k); await sleep(80); }
    function knob(q) { return new Promise(function (ok, no) { var x = new XMLHttpRequest(); x.open("GET", PP_FAKE + "/knob?" + q); x.onload = function () { ok(JSON.parse(x.responseText)); }; x.onerror = no; x.send(); }); }
    function loaded(kind) { return until(function () { var v = app.view(); return v && v.kind === kind && v.at && !v.loading; }, 15000); }
    /* 在开着的列表里把光标走到某一项上：真的按方向键 */
    async function goTo(id) {
        var v = app.view(), want = v.items.findIndex(function (x) { return x.id === id; }), n = 0;
        if (want < 0) { return false; }
        while (v.focus !== want && n++ < 400) {
            var r = Math.floor(v.focus / 3), w = Math.floor(want / 3);
            await press(r < w ? K.down : r > w ? K.up : v.focus < want ? K.right : K.left);
        }
        return v.focus === want;
    }
    async function rail(n) { while (app.view().focus % 3) { await press(K.left); } await press(K.left); await press(K.up, 8); await press(K.down, n); await press(K.ok); }
    async function files() { while (app.path().length > 1) { await press(K.back); } await rail(2); await loaded("folder"); }
    /* 按确认放一部，等画面真的在走。回 {ms, …} */
    async function watch(what, ms) {
        var t0 = performance.now();
        await press(K.ok);
        var got = await moving(ms || 40000), st = app.stats() || {};
        check(!!got, what + " 放起来了", Math.round(performance.now() - t0) + "ms，" + (app.alt() ? "转码 " + app.alt().q : "原画") + "，" + video.videoWidth + "x" + video.videoHeight + "，取了 " + ((st.bytes || 0) / 1048576).toFixed(1) + "MB" + (got ? "" : "；屏幕上：" + $("perr").textContent + $("spin-text").textContent));
        return !!got;
    }
    async function leave() { await press(K.back); await until(function () { return app.screen() === "home"; }, 5000); await sleep(600); }
    function shownSub() { return ($("sub").textContent + $("subtop").textContent).trim(); }

    async function walk() {
        try { await knob("reset=1"); } catch (e) { check(false, "连得上假的 PikPak（" + "先开 node test/lan.mjs）"); return; }
        ["pp.session.fake", "pp.progress.v1", "pp.prefs.v1", "pp.lastView.v1", "pp.sort.v1"].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
        if (!sessionStorage.getItem("walk")) { sessionStorage.setItem("walk", localStorage.getItem("pp.lang.v1") || "-"); localStorage.setItem("pp.lang.v1", "zh"); location.reload(); return; }
        var lang0 = sessionStorage.getItem("walk");
        if (!Diag.enabled()) { Diag.setEnabled(true); }          // 上一次走查断在「关掉」那一步的话
        sessionStorage.removeItem("walk");
        if (lang0 === "-") { localStorage.removeItem("pp.lang.v1"); } else { localStorage.setItem("pp.lang.v1", lang0); }

        check(app.screen() === "login" && await until(function () { return document.querySelector("#qr svg"); }, 10000), "没登录：扫码页有码");
        var q = document.querySelector("#qr").getBoundingClientRect();
        check(q.width > 500 && q.right <= 1920, "码够大、在屏幕里", Math.round(q.width) + "px");
        check(await until(function () { return app.screen() === "home"; }, 20000), "手机确认之后自己进主页");
        await loaded("continue");
        check(app.view().items.length === 2, "继续观看：手机上看过的两部", app.view().items.length);
        check(await until(function () { var i = document.querySelector("#c0 img"); return i && i.naturalWidth > 0; }, 8000), "封面出来了");

        /* 续期（2026-12-29）：假的 PikPak 和真的一样，浏览器带 client_secret 来续就 403 */
        var was = JSON.parse(localStorage.getItem("pp.session.fake")), rerr = "";
        try { await PP._refresh(); } catch (e) { rerr = e.message; }
        var fresh = JSON.parse(localStorage.getItem("pp.session.fake") || "null");
        check(!rerr && fresh && fresh.at !== was.at && fresh.rt !== was.rt, "令牌续得上、新的存下来了", rerr);
        /* 真的 PikPak 从电视上怎么答：拿一个假令牌去续，要说「令牌不对」（4126），不能是 403「不要把 client_secret 放在浏览器里」 */
        if (TV) {
            var real = await new Promise(function (ok) {
                var x = new XMLHttpRequest();
                x.open("POST", "https://user.mypikpak.com/v1/auth/token"); x.timeout = 15000;
                x.setRequestHeader("Content-Type", "application/json");
                x.onload = function () { ok("HTTP " + x.status + " " + ((/"error_code":\s*(\d+)/.exec(x.responseText) || [])[1] || "")); };
                x.onerror = x.ontimeout = function () { ok("连不上"); };
                x.send(JSON.stringify({ client_id: PP._id, grant_type: "refresh_token", refresh_token: "os.selftest-not-a-token" }));
            });
            check(real === "HTTP 400 4126", "真的 PikPak 肯看电视发去的续期（假令牌）", real);
        }

        /* 续播、快进、暂停、菜单 */
        if (await watch("续播两小时的 MP4")) {
            check(Math.abs(video.currentTime - 1800) < 25, "从手机上看到的 30:00 接着放", video.currentTime.toFixed(1));
            var t1 = video.currentTime;
            await press(K.right, 2);
            await sleep(900);
            var s1 = performance.now(), m = await moving(20000);
            check(m && video.currentTime > t1 + 20, "右键两下快进", Math.round(performance.now() - s1) + "ms，到 " + video.currentTime.toFixed(1));
            await press(K.up, 3); await sleep(900); s1 = performance.now(); m = await moving(20000);
            check(m && video.currentTime > t1 + 150, "上键三下快进三分钟（没缓冲的地方）", Math.round(performance.now() - s1) + "ms，到 " + video.currentTime.toFixed(1));
            await press(K.ok); await sleep(400);
            check(video.paused, "确认暂停");
            await press(K.ok); check(await moving(5000), "再按接着放");
            await hold(K.ok, 1000);
            check(!!app.menu() && $("menu").classList.contains("on"), "按住确认出菜单，自动重复没误按");
            await press(K.back); check(!app.menu() && app.screen() === "player", "返回只关菜单");
            await leave();
            await sleep(7000);          // 刚暂停过：等够 6 秒才补报
            var kn = await knob("");
            check(kn.plays.length && kn.plays[kn.plays.length - 1][1] > 1900, "看到哪报给 PikPak 了", JSON.stringify(kn.plays[kn.plays.length - 1] || null));
        } else { await leave(); }

        /* 文件夹 → 1080p MKV：字幕、换清晰度 */
        await files();
        check(app.view().items[0].id === "Wdir", "全部文件：新的在前", app.view().items.length + " 项");
        await goTo("Wdir"); await press(K.ok); await until(function () { return app.view().id === "Wdir" && app.view().at; }, 8000);
        if (await watch("1080p MKV")) {
            check(await until(function () { return app.subs().decided; }, 15000), "字幕找完了", app.subs().embList.length + " 条片子里的、" + app.subs().files.length + " 个文件");
            check(!!app.subs().on, "看得懂的字幕自动开了", app.subs().on ? "开了一条" : "没开");
            var seenSub = await until(shownSub, 30000);
            check(!!seenSub, "字幕画到屏幕上了", seenSub ? seenSub.length + " 个字" : "");
            await hold(K.ok, 1000);
            var rows = app.menu() ? app.menu().rows : [], want = rows.findIndex(function (r) { return /^480P/.test(r.label || ""); });
            check(want > 0, "菜单里有清晰度");
            for (var i = 0; want > 0 && app.menu() && app.menu().at !== want && i < 40; i++) { await press(app.menu().at < want ? K.down : K.up); }
            var at = video.currentTime;
            await press(K.ok);
            check(await until(function () { return app.alt() && app.alt().q === "480P" && app.shown(); }, 20000) && await moving(10000) && Math.abs(video.currentTime - at) < 12, "换到 480P，在原处接着放", at.toFixed(1) + " → " + video.currentTime.toFixed(1));
        }
        await leave(); await press(K.back);

        /* 4K HEVC 10 位 + E-AC-3 */
        await files(); await goTo("W4k");
        if (await watch("4K HEVC 10 位")) {
            check(video.videoWidth === 3840 || !TV, "是原画 4K，没降档", video.videoWidth + "x" + video.videoHeight);
            var q0 = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : {}, a0 = video.currentTime;
            await sleep(15000);
            var q1 = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : {}, st = app.stats();
            check(video.currentTime - a0 > 13.5, "连放 15 秒不卡", (video.currentTime - a0).toFixed(1) + " 秒，丢帧 " + ((q1.droppedVideoFrames || 0) - (q0.droppedVideoFrames || 0)) + "，首字节 " + st.ttfb + "ms，最多 " + st.max + " 条连接，没取到 " + st.fails);
            await press(K.right, 2); await sleep(900); var s4 = performance.now();
            check(await moving(20000), "4K 里快进", Math.round(performance.now() - s4) + "ms");
        }
        await leave();
        await goTo("Weac3"); await watch("E-AC-3 音轨的 MKV"); check(!TV || (app.tracks() || { audio: [] }).audio.some(function (a) { return a.ok && a.current; }), "E-AC-3 当放得了的放"); await leave();
        await goTo("Wqt"); await watch("苹果写法的 MOV（视频条目末尾补 4 个 0）"); check(!app.alt(), "放的是原画，不是转码"); await leave();
        await goTo("Wpgs"); await watch("PGS 图形字幕的 MKV"); await leave();

        /* 电视放不了的：换转码 */
        var avi = app.view().items.filter(function (x) { return x.ext === "avi"; })[0], dts = app.view().items.filter(function (x) { return /DTS\.Only/.test(x.name); })[0];
        await goTo(avi.id); await watch("AVI"); check(app.alt() && !app.tracks().audio.some(function (a) { return !a.ok; }), "AVI 放的是转码档"); await leave();
        await goTo(dts.id); await watch("只有 DTS 声音的 MKV"); check(!!app.alt() && app.tracks().audio.some(function (a) { return a.current; }), "换了有声音的转码档"); await leave();
        await goTo("Wdtsac3"); await watch("DTS + AC-3 两条音轨的 MKV"); check(!TV || (!app.alt() && app.tracks().audio.some(function (a) { return a.current && a.codec === "ac-3"; })), "放原画，自动用放得了的 AC-3"); await leave();

        /* 坏文件：说清楚、带留 issue 的码 */
        await goTo("Wbad"); await press(K.ok);
        check(await until(function () { return $("perr").style.display === "block"; }, 30000), "坏掉的文件：说放不了", $("perr").textContent.slice(0, 60));
        await leave();
        await goTo("Wnolink"); await press(K.ok);
        check(await until(function () { return $("perr").style.display === "block"; }, 30000) && document.querySelector("#perr svg"), "不该放不了的：有扫码报问题", $("perr").textContent.slice(0, 40));
        await leave();

        /* 签名过期、主机不出声 */
        var long = app.view().items.filter(function (x) { return x.duration === 7200; })[0];
        await goTo(long.id);
        if (await watch("长片")) {
            await knob("sig=v2");
            await press(K.up, 8); await sleep(900); var s5 = performance.now();
            check(await moving(25000) && app.stats().renew === 1, "签名过期后快进：重新取地址接着放", Math.round(performance.now() - s5) + "ms，重取 " + app.stats().renew + " 次");
        }
        await leave();
        await knob("dead=dl-z01a-0053");
        var raw = app.view().items.filter(function (x) { return x.ext === "mkv" && x.duration === 60 && !/PGS|EAC3|4K/.test(x.name); })[0];
        await goTo(raw.id); await watch("有一台主机不出声", 60000); check((app.stats() || {}).moved >= 1, "换了主机");
        await knob("dead="); await leave();

        /* 一集接一集 */
        var show = app.view().items.filter(function (x) { return x.kind === "folder" && /第一季/.test(x.name); })[0];
        await goTo(show.id); await press(K.ok); await until(function () { return app.view().id === show.id && app.view().at; }, 8000);
        if (await watch("第 1 集")) {
            check(await until(function () { return $("upnext").classList.contains("on"); }, 30000), "放完问要不要接着放下一集");
            await press(K.ok);
            check(await moving(20000) && /E02/.test(app.playing().name), "接着放第 2 集");
        }
        await leave();
        check(/E02/.test(app.view().items[app.view().focus].name), "回来时光标在第 2 集上");
        await press(K.back);

        /* 搜索、设置 */
        await rail(5);
        check(await until(function () { return app.screen() === "ask"; }, 3000), "搜索框打开");
        $("ask-in").value = "sintel"; key("keydown", K.ok); key("keyup", K.ok);
        await loaded("search"); check(app.view().items.length === 3, "搜得到整个网盘里的", app.view().items.length + " 项");
        await rail(6);
        check(app.screen() === "panel" && document.querySelector("#panel-side svg"), "设置页打开，有扫码的地方");
        var bottom = $("panel-foot").getBoundingClientRect().bottom;
        check(bottom <= 1080, "设置页没有掉出屏幕", Math.round(bottom));
        /* 上传诊断日志（传到 lan.mjs）：收得到，里面没有片名、账号、地址。排在「关掉」前面：关掉会把记下的清空，之后就没东西可传 */
        await press(K.down, 3);
        if (TV) {           // 桌面浏览器一律不传（diag.js）
        await press(K.ok);
        check(await until(function () { return /已上传/.test($("panel-status").textContent); }, 15000), "上传诊断日志", $("panel-status").textContent.slice(0, 40));
        var up = {}; try { up = JSON.parse((await knob("")).upload); } catch (e) {}
        var leak = /Sintel|黑鹰|测试剧|DTS\.Only|测试账号|sign=|fid=|https?:\/\/|AT\d|RT\d|AbCdEf/.exec(JSON.stringify(up.lines || ""));
        check(up.app === "pikpak-tizen" && up.lines && up.lines.length > 100, "接收端收到整份", (up.lines || []).length + " 行");
        check(!leak, "里面没有片名、账号、地址", leak ? leak[0] : "");
        }
        await press(K.up); await press(K.ok); check(!Diag.enabled(), "诊断日志关得掉"); await press(K.ok); check(Diag.enabled(), "再开");
        await press(K.back); check(app.screen() === "home", "返回关掉设置");
        var end = await knob("");
        check(end.bad.length === 0, "发出去的请求都像样", end.bad.join("；"));
        check(Log.errors() === 0, "全程没有 js 错误", Log.errors());
        R("内存 " + (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) + "MB" : "?"));
        R("结束，" + (fails ? fails + " 步失败" : "全部通过"));
    }

    R("自测 " + SELFTEST);
    /* ---------------- speed：电视的 HTTP 栈一条 / 几条连接、一份多大各跑多快（对着 lan.mjs，RTT、限速在那边设） ---------------- */
    async function speedRun() {
        var base = PP_FAKE.replace(/^http:\/\/([^:]+):(\d+)$/, "http://HOST.$1.nip.io:$2"), n = 0;
        var url = function () { return base.replace("HOST", "dl-z01a-" + (1000 + n++)) + "/download/?fid=" + encodeURIComponent("hevc4k10.mkv") + "&sign=v1"; };
        var plan = [[1, 256], [2, 256], [4, 256], [6, 128], [6, 256], [8, 256], [6, 512], [6, 1024], [3, 1024], [6, 256]];
        for (var i = 0; i < plan.length; i++) {
            var c = plan[i][0], kb = plan[i][1], total = Math.max(4, Math.min(24, c * kb / 1024 * 4)) * 1048576, r = await speed(url(), i * 4194304, total, c, kb * 1024);
            R("速度 " + c + " 条 × " + kb + "KB：" + r.rate.toFixed(2) + " MB/s，平均首字节 " + r.ttfb + "ms" + (r.bad ? "，失败 " + r.bad : ""));
        }
        R("结束");
    }
    if (SELFTEST === "speed") { setTimeout(function () { speedRun().catch(function (e) { R("FAIL 自测自己抛了：" + e.message); }); }, 1500); }
    if (SELFTEST === "walk") { setTimeout(function () { walk().catch(function (e) { R("FAIL 自测自己抛了：" + e.message + " " + String(e.stack || "").split("\n").slice(1, 3).join(" ")); }); }, 1500); }
    if (SELFTEST === "probe") { probe().catch(function (e) { R("FAIL 自测自己抛了：" + e.message + " " + String(e.stack || "").split("\n")[1]); }); }
})();
