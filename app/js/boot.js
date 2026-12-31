/* 这次启动跑哪份代码：安装包里的，还是 update.js 之前下载、验过签名的新版本。也是自动更新的信任根 ——
 * 下面那把公钥是唯一能让这个应用跑「不是装进来的代码」的东西，这个文件永远不随更新下发。
 *
 * 照搬 telegram-tizen 的 boot.js（来龙去脉在那边的 docs/updates-and-diagnostics.md），这边没有不随更新下发的大库，所以更新包就是全部代码。
 * 选中的脚本用 document.write 写进去：解析器按顺序执行，每个都在 load 之前跑完，和原来的 <script> 标签时机一样。
 *
 * 签名在下载时验（update.js），不在这里：更新包来自这个应用自己的 localStorage，能写那里的东西本来就能在这个应用里跑代码。
 * 走不到首页的更新包，连着两次就标坏、改跑安装包：写脚本之前记 booting，只有 Boot.ok()（app.js 启动两秒没出 js 错误时调）清掉它。 */
var Boot = (function () {
    "use strict";

    /* 这个文件实现的更新包约定：body、按顺序的样式、按顺序的脚本。boot.js 对更新包的期待变了就加一；
     * SHELL 更老的电视跳过那一版，要重装 */
    var SHELL = 1;

    /* 安装包的版本，给没有 tizen.application 的引擎（桌面浏览器）用。tools/update-verify.mjs 卡着它和 config.xml 一致。 */
    var PACKAGED_FALLBACK = "1.0.1";

    /* ECDSA P-256 公钥，SPKI，base64。tools/update-key.mjs 写进来；私钥永远不进仓库。 */
    var PUBKEY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENuDKkA0cj24A4vEp/sDYdxveMG5h8mi/w6PkZaCcqRqs3fd6cdRXgCkq9jcqv8a3ED/WzvRfGZKVl0aVvBiNrw==";

    /* 安装包的加载顺序，排在 config.js（它有自己的标签：deploy.sh 改写它）和这个文件之后。更新包带着自己的一份，所以一个版本可以加文件 */
    var SCRIPTS = ["compat.js", "diag.js", "log.js", "i18n.js", "md5.js", "qr.js", "mp4.js", "mkv.js", "ts.js", "frag.js", "player.js",
                   "pikpak.js", "cdn.js", "store.js", "subs.js", "update.js", "app.js", "selftest.js"];

    var K_BUNDLE = "pp.update.bundle", K_META = "pp.update.meta",
        K_BOOTING = "pp.update.booting", K_BAD = "pp.update.bad";

    function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function put(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
    function del(k) { try { localStorage.removeItem(k); } catch (e) {} }
    function parse(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }

    function packagedVersion() {
        try {
            var v = tizen.application.getCurrentApplication().appInfo.version;
            if (v) { return String(v); }
        } catch (e) {}
        return PACKAGED_FALLBACK;
    }

    /* 点分数字逐段比较；缺的段算 0。 */
    function cmp(a, b) {
        var x = String(a || "").split("."), y = String(b || "").split(".");
        for (var i = 0; i < Math.max(x.length, y.length); i++) {
            var p = parseInt(x[i] || "0", 10) || 0, q = parseInt(y[i] || "0", 10) || 0;
            if (p !== q) { return p > q ? 1 : -1; }
        }
        return 0;
    }

    function badList() { return parse(get(K_BAD)) || {}; }
    function markBad(version) {
        var bad = badList();
        bad[version] = new Date().getTime();
        put(K_BAD, JSON.stringify(bad));
    }
    function drop() { del(K_BUNDLE); del(K_META); del(K_BOOTING); }

    /* booting 记成「版本#次数」：连着几次启动没走到 Boot.ok()，「!」是那次启动自己看见了失败。光版本号是 1.2.8 以前的 boot.js
     * 写的，算一次（照 bilibili-tizen 1.5.1） */
    function bootingOf(s) {
        var m = /^(.*?)(?:#(\d+|!))?$/.exec(String(s || ""));
        if (!s || !m) { return { version: "", tries: 0, failed: false }; }
        return { version: m[1], tries: m[2] === "!" ? 0 : (parseInt(m[2] || "1", 10) || 1), failed: m[2] === "!" };
    }
    var tries = 0;   /* 选中的更新包之前连着几次没说 Boot.ok() */

    /* 这次启动决定了什么，给 update.js 报 —— 这个文件自己没有日志通道，没人读得到的决定就是
     * 「退回安装包」变成悬案的方式。 */
    var info = { packaged: packagedVersion(), running: "", note: "" };
    var names = {};   /* blob 地址 → 文件名，给 onerror 那行用 */

    function choose() {
        var meta = parse(get(K_META));
        if (!meta || !meta.version) { return null; }
        if (cmp(meta.version, info.packaged) <= 0) {
            /* 下载之后又手动装了更新的安装包。 */
            drop();
            info.note = "下载过的 " + meta.version + " 不比安装包 " + info.packaged + " 新，删掉了";
            return null;
        }
        if ((meta.shell || 1) > SHELL) {
            drop();
            info.note = meta.version + " 要更新的安装包（shell " + meta.shell + "，这台 " + SHELL + "），删掉了";
            return null;
        }
        if (badList()[meta.version]) {
            drop();
            info.note = meta.version + " 在这台电视上启动失败过，用安装包";
            return null;
        }
        /* 一次没走到首页不算数：bilibili 那边 11-07、11-14 两台电视都是同一版正常启动过很多次之后，一次一行日志都没留下的启动
         * （几秒内就没了，多半是开机时被打断）就把它标坏，退回老安装包直到下一版；这边 11-08 一台巴西的电视也是这样丢了 1.1.5。
         * 自己看见了失败的照旧下次就退回；什么都没说就没了的再给一次，连着两次才标坏 */
        var bt = bootingOf(get(K_BOOTING));
        if (bt.version === meta.version && (bt.failed || bt.tries >= 2)) {
            markBad(meta.version);
            drop();
            info.note = "上次用 " + meta.version + " 启动没走到首页（" +
                (bt.failed ? "启动时出了错" : "连着 " + bt.tries + " 次") + "），标坏，退回安装包 " + info.packaged;
            return null;
        }
        tries = bt.version === meta.version ? bt.tries : 0;
        if (tries) { info.note = "上次用 " + meta.version + " 启动没走到首页就没了（没出错，多半是被打断），再试一次"; }
        var b = parse(get(K_BUNDLE));
        if (!b || b.version !== meta.version || !b.files || !b.scripts || !b.scripts.length) {
            drop();
            info.note = "本地的 " + meta.version + " 更新包读不出来（存了一半？），删掉了";
            return null;
        }
        return b;
    }

    function tag(src) { document.write('<script src="' + src + '"><\/script>'); }

    function blobUrl(text, type) {
        return URL.createObjectURL(new Blob([text], { type: type }));
    }

    /* 先换更新包的界面和样式，再写它的脚本。更新包有毛病时会抛异常的步骤都在碰页面之前。 */
    function run(b) {
        var urls = [], sheets = [];
        for (var i = 0; i < b.scripts.length; i++) {
            var name = b.scripts[i], text = b.files["js/" + name];
            var u = text != null ? blobUrl(text, "application/javascript") : "js/" + name;
            names[u] = name;
            urls.push(u);
        }
        var styles = b.styles || [];
        for (var s = 0; s < styles.length; s++) {
            var css = b.files[styles[s]];
            sheets.push(css != null ? blobUrl(css, "text/css") : styles[s]);
        }

        if (typeof b.files.body === "string") {
            var body = document.body, kids = body.childNodes;
            for (var j = kids.length - 1; j >= 0; j--) {
                if (kids[j].nodeName !== "SCRIPT") { body.removeChild(kids[j]); }
            }
            body.insertAdjacentHTML("afterbegin", b.files.body);
        }
        if (sheets.length) {
            var links = document.querySelectorAll('link[rel="stylesheet"]');
            for (var k = 0; k < links.length; k++) { links[k].parentNode.removeChild(links[k]); }
            for (var n = 0; n < sheets.length; n++) {
                var node = document.createElement("link");
                node.rel = "stylesheet";
                node.href = sheets[n];
                document.head.appendChild(node);
            }
        }

        put(K_BOOTING, b.version + "#" + (tries + 1));
        /* 启动时的 js 错误是这份代码坏，不是被打断：app.js 的错误计数管不到它前面的脚本、也管不到解析不了的 app.js */
        try {
            window.addEventListener("error", function () {
                if (get(K_BOOTING)) { put(K_BOOTING, b.version + "#!"); }
            });
        } catch (e) {}
        for (var m = 0; m < urls.length; m++) { tag(urls[m]); }
    }

    function packaged() {
        info.running = info.packaged;
        for (var i = 0; i < SCRIPTS.length; i++) { tag("js/" + SCRIPTS[i]); }
    }

    /* Tizen 4.0 及更早（Chromium 56）：没有 async 生成器，播放引擎和 cdn.js 解析不了。什么都不加载，直接说电视太老 */
    var TOO_OLD = false;
    try { new Function("return async function* () {}"); } catch (e) { TOO_OLD = true; }
    function tooOld() {
        var zh = /^zh/i.test(navigator.language || ""), tz = (/Tizen ([\d.]+)/.exec(navigator.userAgent) || [])[1] || "?";
        var t = zh ? ["这台电视太老了，这个应用放不了",
                      "要 Tizen 5.0 以上的三星电视（大约 2019 年以后的型号），这台是 Tizen " + tz + "。",
                      "按返回键退出"]
                   : ["This TV is too old for this app",
                      "It needs a Samsung TV with Tizen 5.0 or newer (roughly 2019 models onward). This one runs Tizen " + tz + ".",
                      "Press Back to exit"];
        document.write('<div style="position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;background:#000;color:#eee;' +
                       'font-family:sans-serif;padding:300px 200px">' +
                       '<div style="font-size:56px">' + t[0] + '</div><div style="font-size:34px;color:#aaa;margin-top:30px">' + t[1] +
                       '</div><div style="font-size:30px;color:#777;margin-top:60px">' + t[2] + '</div></div>');
        document.addEventListener("keydown", function (e) {
            if (e.keyCode === 10009) { try { tizen.application.getCurrentApplication().exit(); } catch (x) {} }
        });
    }

    if (typeof document !== "undefined" && document.write && TOO_OLD) {
        info.note = "电视太老（没有 async 生成器），什么都没加载";
        tooOld();
    } else if (typeof document !== "undefined" && document.write) {
        var chosen = null;
        try { chosen = choose(); }
        catch (e) { info.note = "选代码时出错：" + (e && e.message) + "，用安装包"; }
        if (chosen) {
            try {
                run(chosen);
                info.running = chosen.version;
            } catch (e2) {
                /* 页面可能已经换了一半；重新加载从头开始，版本已经标坏，会走安装包。 */
                markBad(chosen.version);
                drop();
                try { location.reload(); } catch (e3) { packaged(); }
            }
        } else {
            packaged();
        }
    }

    return {
        SHELL: SHELL,
        PUBKEY: PUBKEY,
        cmp: cmp,
        keys: { bundle: K_BUNDLE, meta: K_META, booting: K_BOOTING, bad: K_BAD },
        isBad: function (version) { return !!badList()[version]; },
        /* {packaged, running, note}：这次选了什么、为什么。 */
        info: function () { return { packaged: info.packaged, running: info.running, note: info.note }; },
        /* 应用起来了：这次启动的代码是好的。 */
        ok: function () { del(K_BOOTING); },
        /* 这次启动的代码不行（app.js 两秒时看见了 js 错误）：下次直接用安装包 */
        fail: function () { if (get(K_BOOTING)) { put(K_BOOTING, info.running + "#!"); } },
        /* 更新包的脚本在 onerror 里是 blob: 地址，一串 uuid 说不出是哪个文件；这里换回文件名。 */
        scriptName: function (src) { return names[src] || String(src || "").split("/").pop(); }
    };
})();
