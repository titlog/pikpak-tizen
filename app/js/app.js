/* 界面和遥控器：扫码登录、主页（左边一栏、右边网格）、播放器。
 *
 * 用法：手机上把磁力丢进 PikPak，电视上点开就放。所以打开应用先到「继续观看」，没有就到「最近添加」；看到哪和手机上是同一份。
 * 平台的坑（硬件视频层、遥控器自动重复、挂起醒来）照 ../../telegram-tizen 和 ../../tizen-tv-notes，没在这里重写一遍。 */
(function () {
    "use strict";

    var $ = function (id) { return document.getElementById(id); };
    var video = $("v");
    var COLS = 3, CARD_W = 576, GAP_X = 36, PITCH = 470, LEFT = 60, TOP = 10, VIEW_H = 960;
    var OK = 13, BACK = 10009, UP = 38, DOWN = 40, LEFTK = 37, RIGHT = 39, LONG_MS = 650;

    var S = { screen: "boot", zone: "grid", view: null, path: [], railAt: 0,
              playing: null, playGen: 0, alt: null, altAuto: false, shown: false, startAt: 0, pending: null, pendTimer: 0, ovTimer: 0,
              det: null, tracks: null, subs: null, subR: null, menu: null, upnext: null, panel: null, ask: null, backAt: 0, enterArmed: true, okSwallow: false };

    function R(s) { Log.report("app", s); }
    Diag.init({ report: Log.report });
    I18n.apply();
    function errStr(e) { return (e && (e.message || e.name)) || String(e); }

    ["MediaPlayPause", "MediaPlay", "MediaPause", "MediaStop", "MediaFastForward", "MediaRewind", "ChannelUp", "ChannelDown"].forEach(function (k) {
        try { tizen.tvinputdevice.registerKey(k); } catch (e) {}
    });

    /* ---------- 小工具 ---------- */

    function fmtTime(s) {
        s = Math.max(0, Math.floor(s || 0));
        var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
        return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (x < 10 ? "0" : "") + x;
    }
    function fmtSize(b) {
        return b >= 1099511627776 ? (b / 1099511627776).toFixed(1) + " TB" : b >= 1073741824 ? (b / 1073741824).toFixed(1) + " GB" :
               b >= 1048576 ? Math.round(b / 1048576) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
    }
    function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]; }); }
    function paren(x) { return I18n.lang === "zh" ? "（" + x + "）" : " (" + x + ")"; }
    var toastTimer = 0;
    function toast(msg, ms) {
        $("toast").innerHTML = "<span>" + esc(msg) + "</span>";
        $("toast").style.display = "block";
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { $("toast").style.display = "none"; }, ms || 2500);
    }
    /* 片名：去掉扩展名 */
    function titleOf(it) { return it.kind === "video" ? it.name.replace(/\.[a-z0-9]{2,5}$/i, "") : it.name; }
    var coll = null;
    try { coll = new Intl.Collator(["zh", "en"], { numeric: true, sensitivity: "base" }); } catch (e) {}
    function byName(a, b) { return coll ? coll.compare(a.name, b.name) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0; }

    /* ---------- 扫码登录 ---------- */

    var loginJob = null, loginTick = 0;
    function showLogin(note) {
        S.screen = "login";
        $("home").classList.add("hide");
        $("login").classList.add("on");
        $("login-note").textContent = note || "";
        $("qr").innerHTML = "";
        $("qr-left").textContent = T("正在要登录码…");
        loginJob = PP.login({
            onCode: function (c) {
                $("qr").innerHTML = qrSvg(c.url);
                clearInterval(loginTick);
                var draw = function () {
                    var s = Math.max(0, Math.round((c.until - Date.now()) / 1000));
                    $("qr-left").textContent = s > 5 ? T("{0} 后换一张", fmtTime(s)) : T("正在换一张…");
                };
                draw();
                loginTick = setInterval(draw, 1000);
            },
            onFail: function (e, n) { $("qr-left").textContent = e.net ? T("连不上 PikPak，正在重试（第 {0} 次）…", n) : errStr(e); }
        });
        loginJob.done.then(function () {
            clearInterval(loginTick);
            $("login").classList.remove("on");
            toast(T("登录成功"));
            enterHome();
        }, function (e) { clearInterval(loginTick); if (!e.cancelled) { R("登录出错 " + errStr(e)); $("qr-left").textContent = errStr(e); } });
    }
    function qrSvg(text) {
        var q = QR.encode(text), n = q.size, d = "";
        for (var y = 0; y < n; y++) { for (var x = 0; x < n; x++) { if (q.modules[y][x]) { d += "M" + (x + 4) + " " + (y + 4) + "h1v1h-1z"; } } }
        return "<svg viewBox='0 0 " + (n + 8) + " " + (n + 8) + "' shape-rendering='crispEdges'><rect width='100%' height='100%' fill='#fff'/><path d='" + d + "' fill='#000'/></svg>";
    }

    /* 出错的地方都告诉观众可以到 GitHub 报：只看到一句报错，观众多半就不用了。码里是开好的新 issue，正文填着电视编号和版本；
     * 出了什么错不填：诊断日志开着时那份已经自动传了，按编号找得到。码也要短，长了一格太小，沙发上扫不出来 */
    function issueUrl() {
        var b = Boot.info(), tz = /Tizen (\d+(\.\d+)?)/.exec(navigator.userAgent);
        return "https://github.com/titlog/pikpak-tizen/issues/new?body=" + encodeURIComponent("TV code: " + Diag.status().device + " (" + b.running + (tz ? ", Tizen " + tz[1] : "") + ")\n\nWhat happened:\n");
    }
    function reportHtml() {
        var st = Diag.status();
        return "<div class='report'><div class='rq'>" + qrSvg(issueUrl()) + "</div><div class='rt'>" + esc(T("反复出现的话，用手机扫这个码到 GitHub 留个 issue，开发者会尽快想办法解决。")) +
               (st.enabled && st.configured ? "<br>" + esc(T("诊断日志会自动传给开发者，issue 里带着这台电视的编号 {0}，对得上。", st.device)) : "") + "</div></div>";
    }

    /* ---------- 左边一栏 ---------- */

    /* 图标自己画：电视的字体里 ⌕ ⚙ 这类符号大小不一、有的没有 */
    function icon(d) { return "<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>" + d + "</svg>"; }
    var ICON = {
        play: icon("<path d='M7 4.5v15l12-7.5z' fill='currentColor'/>"), plus: icon("<circle cx='12' cy='12' r='9'/><path d='M12 8v8M8 12h8'/>"),
        folder: icon("<path d='M3 6.5a1.5 1.5 0 0 1 1.5-1.5h4.6l2 2.5h8.4A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z'/>"),
        star: icon("<path d='M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z'/>"), down: icon("<path d='M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14'/>"),
        search: icon("<circle cx='10.5' cy='10.5' r='6.5'/><path d='M15.5 15.5L21 21'/>"),
        gear: icon("<path d='M4 7h9M17 7h3M4 17h3M11 17h9'/><circle cx='15' cy='7' r='2'/><circle cx='9' cy='17' r='2'/>")
    };
    function rail() {
        return [
            { id: "continue", icon: ICON.play, title: T("继续观看") },
            { id: "recent", icon: ICON.plus, title: T("最近添加") },
            { id: "folder", icon: ICON.folder, title: T("全部文件") },
            { id: "star", icon: ICON.star, title: T("星标") },
            { id: "tasks", icon: ICON.down, title: T("云下载") },
            { id: "search", icon: ICON.search, title: T("搜索") },
            { id: "opts", icon: ICON.gear, title: T("设置") }
        ];
    }
    function drawRail() {
        var open = S.zone === "rail", cur = S.path[0] ? S.path[0].kind : "";
        $("home").classList.toggle("railopen", open);
        $("rail-list").innerHTML = rail().map(function (r, i) {
            return "<div class='src" + (r.id === cur ? " cur" : "") + (open && i === S.railAt ? " focus" : "") + "'><span class='k'>" + r.icon + "</span>" + esc(r.title) + "</div>";
        }).join("");
    }
    function toRail() {
        var cur = S.path[0] ? S.path[0].kind : "", i = rail().findIndex(function (r) { return r.id === cur; });
        S.zone = "rail";
        S.railAt = Math.max(0, i);
        drawRail();
        drawFocus();
        account();
    }
    var acct = { at: 0 };
    function account() {
        if (Date.now() - acct.at < 5 * 60000) { return; }
        acct.at = Date.now();
        Promise.all([PP.quota().catch(function () { return null; }), PP.me().catch(function () { return null; })]).then(function (r) {
            acct.q = r[0]; acct.me = r[1];
            if (!acct.q && !acct.me) { acct.at = 0; return; }
            $("rail-who").innerHTML = (acct.me ? "<div>" + esc(acct.me.name) + "</div>" : "") +
                (acct.q && acct.q.limit ? "<div class='bar'><i style='width:" + Math.min(100, acct.q.used / acct.q.limit * 100).toFixed(1) + "%'></i></div><div>" +
                 esc(T("用了 {0}，共 {1}", fmtSize(acct.q.used), fmtSize(acct.q.limit))) + "</div>" : "");
        });
    }
    function pickRail() {
        var r = rail()[S.railAt];
        if (r.id === "search") { S.zone = "grid"; drawRail(); askSearch(); return; }
        if (r.id === "opts") { S.zone = "grid"; drawRail(); drawFocus(); openOpts(); return; }
        S.zone = "grid";
        openRoot(r.id);
    }

    /* ---------- 视图：每一层（一栏里的一项、一个文件夹）自己留着列表和光标，返回时原样还在 ---------- */

    function newView(kind, id, title) {
        return { kind: kind, id: id || "", title: title, all: [], items: [], subs: [], other: 0, focus: 0, gen: 0, loading: false, err: "", at: 0 };
    }
    function openRoot(kind) {
        var r = rail().filter(function (x) { return x.id === kind; })[0];
        S.path = [newView(kind, "", r.title)];
        Store.last.set({ kind: kind });
        showView(true);
    }
    function openFolder(it) {
        S.path.push(newView("folder", it.id, it.name));
        showView(true);
    }
    function showView(fresh) {
        S.view = S.path[S.path.length - 1];
        drawRail();
        redraw();
        if (fresh || Date.now() - S.view.at > 60000) { load(S.view); }
    }

    function fetchView(v, onPart) {
        if (v.kind === "continue") {
            return PP.history().then(function (h) {
                Store.mergeHistory(h);
                S.histAt = Date.now();
                return h.filter(function (x) { return x.item && x.item.kind === "video"; }).map(function (x) { x.item.eid = x.eid; return x.item; });
            });
        }
        if (v.kind === "recent") { return PP.recent(); }
        if (v.kind === "folder") { return PP.listAll(v.id, null, 20, onPart); }
        if (v.kind === "star") { return PP.listAll("*", { system_tag: { "in": "STAR" } }, 4); }
        if (v.kind === "tasks") { return PP.tasks(); }
        if (v.kind === "search") { return searchAll(v, onPart); }
        return Promise.resolve([]);
    }
    /* quiet：背地里刷新，不转圈、出错不改画面 */
    async function load(v, quiet) {
        if (v.loading) { return; }
        var g = ++v.gen, t0 = performance.now(), got = [];
        v.loading = true;
        if (!quiet) { v.err = ""; }
        if (v === S.view) { drawBusy(); }
        try {
            /* 没有内容时来一页画一页；已经有了就等齐了再换，免得列表一截一截地跳 */
            var part = function (items) { got = got.concat(items); if (v.gen === g && !quiet && !v.at) { setItems(v, got); } return v.gen === g; };
            var list = await fetchView(v, part);
            if (v.gen !== g) { return; }
            v.at = Date.now();
            v.err = "";
            setItems(v, list);
            R("「" + Diag.priv(v.title) + "」" + v.kind + " " + list.length + " 项（列出 " + v.items.length + "，字幕 " + v.subs.length + "，放不了的 " + v.other + "）" + Math.round(performance.now() - t0) + "ms" + (quiet ? "，背地里刷新" : ""));
        } catch (e) {
            R("取「" + Diag.priv(v.title) + "」" + v.kind + " 出错：" + errStr(e) + (e.signedOut ? "（登录失效）" : ""));
            if (v.gen === g && !quiet && !e.signedOut) { v.err = errStr(e); }
        } finally {
            if (v.gen === g) { v.loading = false; }
            if (v === S.view) { drawBusy(); drawEmpty(); }
        }
    }

    /* 排序：auto = 根目录新的在前（刚下好的要一眼看到），文件夹里按名字（剧集） */
    function sortOf(v) { var s = Store.sort.get(); return s !== "auto" ? s : v.id ? "name" : "time"; }
    function arrange(v, list) {
        if (v.kind !== "folder") { return list; }
        var how = sortOf(v), out = list.slice();
        var dir = function (a, b) { return (a.kind === "folder" ? 0 : 1) - (b.kind === "folder" ? 0 : 1); };
        out.sort(how === "time" ? function (a, b) { return b.created - a.created || byName(a, b); }
               : how === "size" ? function (a, b) { return dir(a, b) || b.size - a.size; }
               : function (a, b) { return dir(a, b) || byName(a, b); });
        return out;
    }
    function setItems(v, list) {
        var keep = v.items[v.focus];
        v.all = list;
        if (v.kind === "tasks") { v.items = [{ id: "+", kind: "add", name: T("添加链接") }].concat(list.map(function (t) { t.kind = "task"; return t; })); v.subs = []; v.other = 0; }
        else {
            v.subs = list.filter(function (x) { return x.kind === "sub"; });
            v.items = arrange(v, list.filter(function (x) { return x.kind === "folder" || x.kind === "video"; }));
            v.other = list.length - v.items.length - v.subs.length;
        }
        /* 光标跟着原来那一项走；它没了就停在原来的位置 */
        var i = keep ? v.items.findIndex(function (x) { return x.id === keep.id; }) : -1;
        v.focus = v.touched && i >= 0 ? i : v.touched ? Math.min(v.focus, Math.max(0, v.items.length - 1)) : 0;
        if (v === S.view) { redraw(); }
        if (v.kind === "tasks") { armTasks(v); }
    }

    /* ---------- 网格：只画光标上下几排，几千个文件的文件夹也不卡 ---------- */

    var FOLDER = "<svg viewBox='0 0 64 52'><path d='M4 8a6 6 0 0 1 6-6h14l7 8h23a6 6 0 0 1 6 6v28a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z' fill='#3b5fd0'/><path d='M4 20h56v24a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z' fill='#5b84ff'/></svg>";
    /* 清晰度按宽和高里大的那边算：1920x818 的宽银幕也是 1080p。竖的（手机拍的）反过来 */
    function resName(w, h) {
        if (!w || !h) { return h ? h + "p" : ""; }
        var eq = Math.max(Math.min(w, h), Math.round(Math.max(w, h) * 9 / 16)), t = [[2000, "4K"], [1400, "1440p"], [1000, "1080p"], [700, "720p"], [540, "576p"], [460, "480p"], [340, "360p"]];
        for (var i = 0; i < t.length; i++) { if (eq >= t[i][0]) { return t[i][1]; } }
        return eq + "p";
    }
    function meta(it) {
        if (it.kind === "folder") { return it.created ? I18n.date(new Date(it.created)) : ""; }
        var res = resName(it.width, it.height);
        return [fmtSize(it.size), res, it.created ? I18n.date(new Date(it.created)) : ""].filter(Boolean).join(" · ");
    }
    function taskText(t) {
        if (t.phase === "complete") { return T("下好了"); }
        if (t.phase === "error") { return T("没下成") + (t.msg ? T("：") + t.msg : ""); }
        return t.phase === "pending" ? T("排队中") : T("正在下 {0}%", t.pct);
    }
    function cardHtml(it, i) {
        var x = LEFT + (i % COLS) * (CARD_W + GAP_X), y = TOP + Math.floor(i / COLS) * PITCH, foc = S.view.focus === i && S.zone === "grid";
        var src = it.kind === "task" ? it.item : it, inner, t = it.kind === "task" ? (src ? titleOf(src) : it.name) : titleOf(it), sub = it.kind === "task" ? taskText(it) + (it.size ? " · " + fmtSize(it.size) : "") : it.kind === "add" ? T("磁力、网址") : meta(it);
        if (it.kind === "add") { inner = "<div class='ph plus'>＋</div>"; }
        else if (src && src.kind === "folder") { inner = "<div class='ph fold'>" + FOLDER + "</div>"; }
        else { inner = "<div class='ph'><span>" + esc(t) + "</span></div>"; }
        if (src && src.thumb && src.kind !== "folder") { inner += "<img src='" + esc(src.thumb) + "' onerror='this.remove()'>"; }
        if (src && src.kind === "video") {
            var p = Store.getProgress(src), d = src.duration || (p && p.d) || 0;
            if (d) { inner += "<div class='dur'>" + fmtTime(d) + "</div>"; }
            if (p && p.d && (p.t > 20 || p.done)) { inner += "<div class='prog' style='width:" + (p.done ? 100 : Math.min(100, p.t / p.d * 100)).toFixed(1) + "%'></div>"; }
            if (src.star) { inner += "<div class='star'>★</div>"; }
        }
        if (it.kind === "task" && (it.phase === "running" || it.phase === "pending")) { inner += "<div class='prog' style='width:" + it.pct + "%'></div>"; }
        return "<div class='card" + (foc ? " focus" : "") + "' id='c" + i + "' style='left:" + x + "px;top:" + y + "px'><div class='thumb'>" + inner + "</div><div class='title'>" + esc(t) + "</div><div class='meta'>" + esc(sub) + "</div></div>";
    }
    var drawn = { v: null, a: -1, b: -1 };
    function drawWindow(force) {
        var v = S.view, row = Math.floor(v.focus / COLS), rows = Math.ceil(v.items.length / COLS);
        var a = Math.max(0, row - 3) * COLS, b = Math.min(rows, row + 5) * COLS;
        b = Math.min(b, v.items.length);
        if (force || drawn.v !== v) {
            var h = "";
            for (var i = a; i < b; i++) { h += cardHtml(v.items[i], i); }
            $("grid").innerHTML = h;
        } else if (a !== drawn.a || b !== drawn.b) {
            for (var j = drawn.a; j < drawn.b; j++) { if (j < a || j >= b) { var el = $("c" + j); if (el) { el.remove(); } } }
            var add = "";
            for (var k = a; k < b; k++) { if (k < drawn.a || k >= drawn.b) { add += cardHtml(v.items[k], k); } }
            $("grid").insertAdjacentHTML("beforeend", add);
        }
        drawn = { v: v, a: a, b: b };
    }
    function redraw() {
        var v = S.view;
        if (!v) { return; }
        drawWindow(true);
        drawFocus();
        $("crumb").textContent = S.path.map(function (x) { return x.title; }).join(" / ");
        drawBusy();
        drawEmpty();
    }
    function redrawCard(it) {
        var v = S.view, i = v ? v.items.findIndex(function (x) { return x.id === it.id; }) : -1, el = i >= 0 && $("c" + i);
        if (el) { el.outerHTML = cardHtml(v.items[i], i); }
    }
    function drawFocus() {
        var v = S.view;
        if (!v) { return; }
        drawWindow(false);
        var old = document.querySelectorAll("#grid .card.focus");
        for (var i = 0; i < old.length; i++) { old[i].classList.remove("focus"); }
        var el = $("c" + v.focus);
        if (el && S.zone === "grid") { el.classList.add("focus"); }
        var row = Math.floor(v.focus / COLS), rows = Math.ceil(v.items.length / COLS), y = Math.max(0, Math.min(row, rows - 2)) * PITCH;
        $("grid").style.transform = "translateY(" + (-y) + "px)";
        $("count").textContent = v.items.length && v.kind !== "tasks" ? (v.focus + 1) + " / " + v.items.length : "";
    }
    function drawBusy() { var v = S.view; $("busy").classList.toggle("on", !!(v && v.loading && !v.items.length)); }
    function drawEmpty() {
        var v = S.view, t = "";
        if (v && !v.items.length && !v.loading) {
            if (v.err) { t = "<b>" + esc(T("没取到：{0}", v.err)) + "</b><br>" + T("按确认再试一次"); }
            else if (v.kind === "continue") { t = T("还没看过什么。按左键打开菜单，去「最近添加」或「全部文件」里挑一部。"); }
            else if (v.kind === "recent") { t = T("还没有东西。手机上打开 PikPak 添加磁力链接，下好了会出现在这里。"); }
            else if (v.kind === "star") { t = T("还没有星标。在文件上按住确认键就能加。"); }
            else if (v.kind === "search") { t = T("没有找到名字里带「{0}」的视频或文件夹", esc(v.q)); }
            else { t = T("这个文件夹里没有视频"); }
            if (v.other) { t += "<br><span>" + T("另外有 {0} 个电视上放不了的文件没有列出来", v.other) + "</span>"; }
        }
        $("empty").innerHTML = t;
    }

    /* 开着的那一层自己跟上手机上的变化：云下载在跑时 5 秒一次，别的一分钟一次。只在主页上、没在放片子时 */
    var taskTimer = 0;
    function armTasks(v) {
        clearTimeout(taskTimer);
        if (v !== S.view) { return; }
        var busy = v.items.some(function (t) { return t.phase === "running" || t.phase === "pending"; });
        taskTimer = setTimeout(function () { if (S.view === v && S.screen === "home" && !document.hidden) { load(v, true); } }, busy ? 5000 : 30000);
    }
    setInterval(function () {
        var v = S.view;
        if (S.screen !== "home" || document.hidden || !v || v.loading || Date.now() - v.at < 55000) { return; }
        if (v.kind === "tasks" || v.kind === "recent" || v.kind === "continue") { load(v, true); }
    }, 15000);

    /* ---------- 搜索：PikPak 没有按名字搜的接口（传了也不理），把整个网盘的名单取来自己找，十分钟内再搜不用重取 ---------- */

    var index = { at: 0, list: [] };
    async function searchAll(v, onPart) {
        var words = v.q.toLowerCase().split(/\s+/).filter(Boolean);
        var hit = function (x) { var n = x.name.toLowerCase(); return (x.kind === "folder" || x.kind === "video") && words.every(function (w) { return n.indexOf(w) >= 0; }); };
        if (Date.now() - index.at > 10 * 60000) {
            var list = [];
            await PP.listAll("*", null, 60, function (items) { list = list.concat(items); return onPart(items.filter(hit)); });
            if (v !== S.view) { return []; }
            index = { at: Date.now(), list: list };
            R("搜索：取了整个网盘的名单 " + list.length + " 项");
        }
        return index.list.filter(hit).sort(function (a, b) { return (a.kind === "folder" ? 0 : 1) - (b.kind === "folder" ? 0 : 1) || byName(a, b); });
    }
    function askSearch() {
        openAsk({ h: T("搜索"), sub: T("在整个网盘里按名字找，几个词用空格隔开"), recent: Store.searches(), done: function (q) {
            Store.addSearch(q);
            closeAsk();
            var v = newView("search", "", T("搜索「{0}」", q));
            v.q = q;
            S.path = [v];
            showView(true);
        } });
    }
    function askLink() {
        openAsk({ h: T("添加链接"), sub: T("磁力链接或网址。手机上添加更方便：PikPak 里加好，这里会自己出现。"), recent: [], done: function (q) {
            if (!/^(magnet:\?|https?:\/\/|ed2k:\/\/)/i.test(q)) { $("ask-msg").textContent = T("要 magnet: 或 http 开头的地址"); return; }
            $("ask-msg").textContent = T("正在添加…");
            PP.addUrl(q).then(function () { closeAsk(); toast(T("加上了，PikPak 正在下")); load(S.view, true); },
                              function (e) { R("添加链接出错 " + errStr(e)); $("ask-msg").textContent = T("没加上：{0}", errStr(e)); });
        } });
    }
    function openAsk(o) {
        S.ask = { o: o, at: -1 };
        S.screen = "ask";
        $("ask-h").textContent = o.h;
        $("ask-sub").textContent = o.sub;
        $("ask-msg").textContent = "";
        $("ask-in").value = "";
        $("ask").classList.add("on");
        drawAsk();
        setTimeout(function () { $("ask-in").focus(); }, 50);
    }
    function closeAsk() { S.ask = null; S.screen = "home"; $("ask-in").blur(); $("ask").classList.remove("on"); }
    function drawAsk() { $("ask-recent").innerHTML = S.ask.o.recent.map(function (q, i) { return "<span class='q" + (i === S.ask.at ? " focus" : "") + "'>" + esc(q) + "</span>"; }).join(""); }
    /* 三星的屏幕键盘：「完成」是 65376，「取消」是 65385 */
    function askKey(k, e) {
        var a = S.ask, n = a.o.recent.length;
        if (k === BACK) { e.preventDefault(); if (a.at >= 0) { a.at = -1; drawAsk(); $("ask-in").focus(); } else { closeAsk(); } return; }
        if (k === 65385) { $("ask-in").blur(); return; }
        if (a.at >= 0) {
            e.preventDefault();
            if (k === LEFTK && a.at > 0) { a.at--; } else if (k === RIGHT && a.at < n - 1) { a.at++; }
            else if (k === UP) { a.at = -1; $("ask-in").focus(); }
            else if (k === OK) { a.o.done(a.o.recent[a.at]); return; }
            drawAsk();
            return;
        }
        if (k === OK || k === 65376) { var q = $("ask-in").value.trim(); if (q) { a.o.done(q); } else { $("ask-in").focus(); } return; }
        if (k === DOWN && n) { e.preventDefault(); a.at = 0; $("ask-in").blur(); drawAsk(); }
    }

    /* ---------- 一列选项的面板：{h, sub, foot, rows: [{label, ck, dis, right, act}], back}；
     * 设置页另外给 make()（每次重画现做这几行）、status()（下面几行字）、side（右边那块） ---------- */

    function openPanel(p) {
        S.panel = p;
        S.screen = "panel";
        if (p.make) { p.rows = p.make(); }
        p.at = p.at !== undefined ? p.at : Math.max(0, p.rows.findIndex(function (r) { return !r.dis; }));
        $("panel").classList.add("on");
        drawPanel();
    }
    function closePanel() { S.panel = null; S.screen = "home"; $("panel").classList.remove("on"); }
    function drawPanel() {
        var p = S.panel;
        if (p.make) { p.rows = p.make(); }
        $("panel").classList.toggle("wide", !!p.side);
        $("panel-side").innerHTML = p.side || "";
        $("panel-status").innerHTML = p.status ? p.status().map(function (x) { return "<div>" + esc(x) + "</div>"; }).join("") : "";
        $("panel-h").textContent = p.h;
        $("panel-sub").textContent = p.sub || "";
        $("panel-foot").textContent = p.foot || T("确认 · 返回 关掉");
        $("panel-list").innerHTML = p.rows.map(function (r, i) {
            return "<div class='ai" + (r.dis ? " dis" : "") + (i === p.at ? " focus" : "") + "'>" + (r.right ? "<span class='k'>" + esc(r.right) + "</span>" : "") +
                   (r.ck !== undefined ? "<span class='ck'>" + (r.ck ? "✓" : "") + "</span>" : "") + esc(r.label) + "</div>";
        }).join("");
        $("panel-list").style.transform = "translateY(" + (-Math.max(0, p.at - 6) * 84) + "px)";
    }
    function panelKey(k) {
        var p = S.panel, i = p.at;
        if (k === BACK) { if (p.back) { p.back(); } else { closePanel(); } return; }
        if (k === UP || k === DOWN) {
            for (i += k === DOWN ? 1 : -1; i >= 0 && i < p.rows.length; i += k === DOWN ? 1 : -1) { if (!p.rows[i].dis) { p.at = i; break; } }
            drawPanel();
            return;
        }
        if (k === OK && p.rows[p.at] && p.rows[p.at].act) { S.okSwallow = true; p.rows[p.at].act(); }
    }

    /* ---------- 按住确认：对这一个文件能做的事 ---------- */

    function openItemMenu(it) {
        var v = S.view, rows = [], src = it.kind === "task" ? it.item : it;
        if (it.kind === "add") { return; }
        if (src && src.kind === "video") {
            var p = Store.getProgress(src);
            if (p && !p.done && p.t > 20) { rows.push({ label: T("从头放"), act: function () { closePanel(); play(src, { startAt: 0 }); } }); }
        }
        if (src) {
            rows.push({ label: src.star ? T("取消星标") : T("加星标"), act: function () {
                closePanel();
                PP.star([src.id], !src.star).then(function () { src.star = !src.star; toast(src.star ? T("加了星标") : T("取消了星标")); redrawCard(it); if (v.kind === "star") { load(v, true); } },
                                                   function (e) { toast(T("没成：{0}", errStr(e))); });
            } });
        }
        if (v.kind === "continue") {
            rows.push({ label: T("从播放记录里去掉"), act: function () {
                closePanel();
                PP.forget([it.eid]).then(function () { Store.dropProgress(it); remove(v, it); toast(T("去掉了")); }, function (e) { toast(T("没成：{0}", errStr(e))); });
            } });
        }
        if (it.kind === "task") {
            rows.push({ label: T("删掉这条记录（文件留着）"), act: function () {
                closePanel();
                PP.dropTasks([it.id]).then(function () { remove(v, it); }, function (e) { toast(T("没成：{0}", errStr(e))); });
            } });
        }
        if (src) { rows.push({ label: T("删除"), act: function () { confirmTrash(it, src); } }); }
        if (v.kind === "folder") {
            rows.push({ label: T("排序"), right: sortName(Store.sort.get()), act: function () { openSort(); } });
        }
        openPanel({ h: titleOf(src || it), sub: src ? [src.kind === "folder" ? T("文件夹") : fmtSize(src.size), src.width ? src.width + "x" + src.height : ""].filter(Boolean).join(" · ") : taskText(it), rows: rows });
    }
    function remove(v, it) {
        v.all = v.all.filter(function (x) { return x.id !== it.id; });
        v.items = v.items.filter(function (x) { return x.id !== it.id; });
        v.focus = Math.max(0, Math.min(v.focus, v.items.length - 1));
        if (v === S.view) { redraw(); }
    }
    function confirmTrash(it, src) {
        openPanel({ h: T("删除「{0}」？", titleOf(src)), sub: src.kind === "folder" ? T("整个文件夹放进回收站，手机上的 PikPak 里可以恢复。") : T("放进回收站，手机上的 PikPak 里可以恢复。"), rows: [
            { label: T("不删"), act: closePanel },
            { label: T("删除"), act: function () {
                var v = S.view;
                closePanel();
                PP.trash([src.id]).then(function () { index.at = 0; acct.at = 0; remove(v, it); toast(T("放进回收站了")); R("删除了一个" + (src.kind === "folder" ? "文件夹" : "文件")); },
                                        function (e) { toast(T("没删成：{0}", errStr(e)), 5000); });
            } }
        ] });
    }
    function sortName(s) { return s === "name" ? T("按名字") : s === "time" ? T("新的在前") : s === "size" ? T("大的在前") : T("自动"); }
    function openSort(back) {
        var cur = Store.sort.get(), leave = back || closePanel;
        openPanel({ h: T("排序"), sub: T("自动：最外层新的在前，文件夹里按名字"), back: leave, rows: ["auto", "name", "time", "size"].map(function (s) {
            return { label: sortName(s), ck: s === cur, act: function () {
                Store.sort.set(s);
                S.path.forEach(function (v) { if (v.kind === "folder") { v.items = arrange(v, v.items); v.focus = 0; } });
                redraw();
                leave();
            } };
        }) });
    }

    /* ---------- 设置 ---------- */

    /* 诊断日志、自动更新属于这台电视。按下去的回答是下面那两行字变了，不弹提示 */
    var optNote = "";
    function hhmm(t) { var d = new Date(t), h = d.getHours(), m = d.getMinutes(); return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m; }
    function diagLine() {
        if (optNote) { return optNote; }
        var st = Diag.status();
        if (!st.enabled) { return T("诊断日志关着：什么都不记录，也不上传"); }
        var parts = [T("这台电视的编号 {0}", st.device)];
        if (!st.configured) { parts.push(T("这个版本没有接收地址，不会上传")); }
        if (st.sending) { parts.push(T("正在上传…")); }
        else if (st.last) { parts.push(st.last.ok ? T("{0} 已上传（编号 {1}）", hhmm(st.last.at), st.last.id) : T("{0} 没传上：{1}", hhmm(st.last.at), T(st.last.why))); }
        return parts.join(" · ");
    }
    function updateLine() {
        var u = Update.status(), parts = [u.running === u.packaged ? T("正在运行 {0}", u.running) : T("正在运行 {0}（装的是 {1}）", u.running, u.packaged)];
        if (!u.supported) { parts.push(T("这台电视验不了签名，不能自动更新")); }
        else if (u.checking) { parts.push(T("正在检查…")); }
        else if (u.downloaded) { parts.push(T("{0} 已下载，下次打开生效", u.downloaded)); }
        else if (u.lastCheck) { parts.push(u.lastError ? T("{0} 查过，没查成", hhmm(u.lastCheck)) : T("{0} 查过，没有新版本", hhmm(u.lastCheck))); }
        return parts.join(" · ");
    }
    function openOpts(at) {
        account();
        optNote = "";
        var again = function () { if (S.panel && S.panel.opts) { drawPanel(); } }, back = function (i) { return function () { openOpts(i); }; };
        openPanel({ opts: true, h: T("设置"), at: at, side: "<div class='rq'>" + qrSvg(issueUrl()) + "</div><div class='rt'>" + esc(T("遇到问题或者想要什么功能，扫码到 GitHub 说一声。")) + "</div>",
            sub: [acct.me && acct.me.name, acct.q && acct.q.limit ? T("用了 {0}，共 {1}", fmtSize(acct.q.used), fmtSize(acct.q.limit)) : ""].filter(Boolean).join("　"),
            status: function () { return [diagLine(), updateLine()]; },
            foot: "PikPak for Samsung TV · " + T("非官方客户端"),
            make: function () { return [
                { label: T("语言"), right: I18n.NAMES[I18n.lang], act: function () {
                    openPanel({ h: T("语言"), back: back(0), rows: I18n.LANGS.map(function (l) { return { label: I18n.NAMES[l], ck: l === I18n.lang, act: function () { I18n.set(l); location.reload(); } }; }) });
                } },
                { label: T("文件排序"), right: sortName(Store.sort.get()), act: function () { openSort(back(1)); } },
                { label: T("诊断日志"), right: Diag.enabled() ? T("开") : T("关"), act: function () { optNote = ""; Diag.setEnabled(!Diag.enabled()); R("诊断日志=" + (Diag.enabled() ? "开" : "关")); drawPanel(); } },
                { label: T("上传诊断日志"), act: function () {
                    optNote = "";
                    if (!Diag.enabled()) { optNote = T("诊断日志关着，先把它打开"); drawPanel(); return; }
                    Diag.upload(again);
                    drawPanel();
                } },
                { label: T("检查更新"), act: function () { Update.check(again); drawPanel(); } },
                { label: T("退出登录"), act: function () {
                    openPanel({ h: T("退出登录？"), sub: T("网盘里的东西不动，下次要重新扫码。"), back: back(5), rows: [
                        { label: T("不退"), act: back(5) },
                        { label: T("退出登录"), act: function () { R("退出登录"); PP.logout(); Store.wipe(); location.reload(); } }
                    ] });
                } }
            ]; } });
    }

    /* ---------- 播放 ---------- */

    var player = Player.create(video, function (s) { Log.report("player", s); }, onPlayerState);
    var saveTimer = 0, ovTick = 0, subTimer = 0, src = null;

    /* 一个文件的播放地址。签名约 24 小时有效，留一小时的余量 */
    var dets = {};
    function detail(it, force) {
        var c = dets[it.id];
        if (!force && c && Date.now() - c.at < 30 * 60000 && (!c.d.original || !c.d.original.until || c.d.original.until > Date.now() + 3600000)) { return Promise.resolve(c.d); }
        var t0 = performance.now();
        return PP.detail(it.id).then(function (d) {
            dets[it.id] = { at: Date.now(), d: d };
            R("播放地址 " + Math.round(performance.now() - t0) + "ms：原画 " + (d.original ? Cdn.nodes(d.original) + (d.original.info ? " " + infoLog(d.original.info) : "") : "没有") +
              "；转码 " + (d.variants.length ? d.variants.map(function (v) { return v.q + " " + Cdn.nodes(v) + (v.info ? " " + infoLog(v.info) : ""); }).join("，") : "没有"));
            return d;
        });
    }
    function infoLog(i) { return i.w + "x" + i.h + " " + i.vc + "/" + i.ac + " " + (i.rate / 1e6).toFixed(1) + "Mbps" + (i.hdr ? " " + i.hdr : ""); }

    function variants(d) { return (d ? d.variants : []).filter(function (v) { return v.urls.length && v.info; }).sort(function (a, b) { return b.info.h * b.info.w - a.info.h * a.info.w; }); }
    function altLabel(a) { return a.q + (a.info && a.info.rate ? " · " + (a.info.rate / 1e6).toFixed(1) + " Mbps" : ""); }

    /* 引擎自己拆得了的容器（mp4 / mkv / ts）之外的，不用下头来试，直接放转码档 */
    var NOT_OURS = /^(avi|wmv|asf|flv|f4v|rmvb|rm|mpg|mpeg|vob|ogv|divx|3gp)$/;

    async function play(it, opts) {
        opts = opts || {};
        var again = !!opts.reopen && S.playing === it, g = ++S.playGen;
        S.screen = "player";
        S.playing = it;
        S.pending = null;
        S.enterArmed = S.enterArmed && !holding();
        hideUpnext();
        closeMenu();
        $("home").classList.add("hide");
        $("player").classList.add("on");
        $("perr").style.display = "none";
        $("seekhint").style.display = "none";
        $("ov-title").textContent = titleOf(it);
        showOverlay();
        spin(true, again ? (opts.alt !== undefined ? T("换清晰度…") : opts.audio ? T("换音轨…") : T("正在打开…")) : T("正在打开…"));
        if (!again) {
            resetSubs(it);
            S.det = null; S.muteTry = null; S.freshAt = 0; S.freshShown = false; S.slowHinted = false; S.alt = null; S.altAuto = false;
            if (S.rate !== Store.rate.get()) { S.rate = Store.rate.get(); applyRate(""); }
        }
        var p = Store.getProgress(it), startAt = opts.startAt !== undefined ? opts.startAt : p && !p.done && p.t > 20 ? Math.max(0, p.t - 3) : 0;
        S.startAt = startAt;
        S.shown = false;
        try {
            var d = await detail(it);
            if (S.playGen !== g) { return; }
            S.det = d;
            if (!again) { findSubFiles(it); }
            var list = variants(d), pref = Store.getPrefs(it);
            if (opts.alt !== undefined) { S.alt = opts.alt; }
            else if (!again) {
                S.alt = (pref.alt && list.filter(function (v) { return v.q === pref.alt; })[0]) || null;
                if (!S.alt && NOT_OURS.test(it.ext) && list.length) { S.alt = best(list); S.altAuto = true; R("原画是 ." + it.ext + "，直接放转码的 " + S.alt.q); }
            } else if (S.alt) { S.alt = list.filter(function (v) { return v.q === S.alt.q; })[0] || S.alt; }
            var from = S.alt || d.original;
            if (!from) { if (!list.length) { throw new Error(T("PikPak 没给播放地址，过一会儿再试")); } from = S.alt = best(list); S.altAuto = true; }
            var size = from.size;
            if (!size) { size = from.size = await Cdn.sizeOf(from.urls[0]).catch(async function (e) {
                R("问转码档多大没成（" + errStr(e) + "），重新取地址再问");
                d = S.det = await detail(it, true);
                from = variants(d).filter(function (v) { return v.q === from.q; })[0] || from;
                S.alt = from;
                return Cdn.sizeOf(from.urls[0]);
            }); }
            if (S.playGen !== g) { return; }
            var q = S.alt ? S.alt.q : "", hkey = Store.key(it) + "|" + q + "|" + size + "|" + I18n.lang;      // 头里带着「电视放不了 DTS」这样的话，换了语言要重读
            src = Cdn.source({ urls: from.urls, size: size, until: from.until, hosts: spare(d), again: function () {
                return detail(it, true).then(function (n) {
                    S.det = n;
                    var f = q ? n.variants.filter(function (v) { return v.q === q; })[0] : n.original;
                    if (!f) { throw new Error(T("PikPak 没给播放地址，过一会儿再试")); }
                    return f;
                });
            } });
            var head = await Store.getHead(hkey);
            if (S.playGen !== g) { return; }
            R((again ? "重开「" : "播放「") + Diag.priv(it.name) + "」" + (S.alt ? "转码 " + S.alt.q + "，" : "原画，") + fmtSize(size) + " " + fmtTime(it.duration) + "，." + it.ext + "，从 " + src.node() + " 取" +
              (startAt ? "，从 " + fmtTime(startAt) : "") + (head ? "，头有缓存" : "") + (opts.audio || pref.audio ? "，音轨 " + (opts.audio || pref.audio) : ""));
            if (startAt && !again) { toast(T("从 {0} 接着放", fmtTime(startAt))); }
            startTimers();
            var t0 = performance.now();
            await player.open(src, {
                startAt: startAt, exact: again, moov: head, audio: opts.audio || pref.audio,
                noAudio: !S.alt && (!!opts.noAudio || (!opts.audio && !!pref.noAudio)),
                durationHint: it.duration || (from.info && from.info.dur) || 0,
                onMoov: function (m) { Store.putHead(hkey, m); },
                onTracks: function (tr) { if (S.playGen === g) { gotTracks(it, tr); } },
                onFreeze: function (f) { if (S.playGen === g) { freezeAtRate(f); } },
                onSub: function (key, pts, dur, data, extra) {
                    var e = S.subs && S.subs.it === it && S.subs.emb[key];
                    /* 图形字幕一部片几十 MB：定下显示哪条之后只存那一条（换过去时让引擎重读）。文字的都存 */
                    if (e && (e.track.kind !== "image" || !S.subs.decided || S.subs.on === key)) { e.track.add(pts, dur, data, extra); }
                }
            });
            if (S.playGen !== g) { return; }
            S.shown = true;
            S.freshShown = false;
            var st = src.stats();
            R("出画面 " + Math.round(performance.now() - t0) + "ms（" + (st.bytes / 1048576).toFixed(1) + "MB，" + st.reqs + " 个请求，平均首字节 " + st.ttfb + "ms）");
            if (S.muteTry) { Store.setPrefs(it, { noAudio: true }); R("不带声音放出来了：是声音（" + S.muteTry.audio + "）的问题，这部片子以后直接这样放"); S.muteTry = null; }
            if (!it.duration && player.duration()) { it.duration = player.duration(); }
            spin(false);
            hideOverlaySoon();
        } catch (e) {
            if (S.playGen !== g || S.screen !== "player") { return; }
            if (e.signedOut) { finishPlayback(false); return; }
            showError(errStr(e));
        }
    }
    /* 自动挑转码档：最大的；这台电视没放成过高过 1088 的 H.264 就挑不高过它的 */
    function best(list) { var l = player.tallOk() ? list : list.filter(function (v) { return v.info.h <= 1088; }); return l[0] || list[list.length - 1]; }
    /* 换主机时的备选：这个文件别的地址落在哪几台上（只有 dl-z01a 一族能互换，cdn.js 卡着） */
    function spare(d) {
        var seen = {}, out = [];
        [d.original].concat(d.variants).forEach(function (x) { (x ? x.urls : []).forEach(function (u) { var h = Cdn.hostOf(u); if (/^dl-z01a-\d+$/.test(Cdn.node(u)) && !seen[h]) { seen[h] = 1; out.push(h); } }); });
        return out;
    }
    function startTimers() {
        clearInterval(saveTimer); saveTimer = setInterval(function () { saveProgress(false); }, 5000);
        clearInterval(ovTick); ovTick = setInterval(drawOverlay, 250);
        clearInterval(subTimer); subTimer = setInterval(function () { if (S.subR) { S.subR.tick(video.currentTime); } }, 100);
    }

    function onPlayerState(phase, msg, known, cause) {
        if (S.screen !== "player") { return; }
        if (phase === "loading") { spin(true, T("正在打开…")); }
        else if (phase === "buffering") { spin(true, T("缓冲中…")); }
        else if (phase === "stall") { noteStall(msg); }
        else if (phase === "playing") { spin(false); }
        else if (phase === "note") { toast(msg, 5000); }
        else if (phase === "ended") { onEnded(); }
        else if (phase === "error") {
            R("引擎报错（" + (cause || "没说原因") + "）：" + msg);
            if ((cause === "stuck" || cause === "stale") && tryFresh(cause)) { return; }
            if (cause === "stuck" || cause === "stale" || S.freshShown) { showError(msg, known); return; }
            if (!tryAlt(msg) && !tryMute(cause, msg)) { showError(msg, known); }
        }
    }
    /* 电视把解码管线收走了（页面冻过、从后台回来）或者卡死了：在原处原样重开，五分钟里只一次 */
    function tryFresh(cause) {
        var it = S.playing;
        if (!it || (S.freshAt && Date.now() - S.freshAt < 5 * 60000)) { return false; }
        var at = S.shown ? video.currentTime || S.startAt : S.startAt;
        S.freshAt = Date.now();
        S.freshShown = S.shown;
        R("在 " + fmtTime(at) + " 原样重开（" + cause + "）");
        if (cause === "stuck") { toast(T("画面停住了，正在重新打开…"), 4000); }
        play(it, { reopen: true, startAt: at, fresh: true });
        return true;
    }
    /* 原画出画面之前就放不了（容器、编码、解码器）、PikPak 又有转码的：改放转码的，只换一次 */
    function tryAlt(why) {
        var it = S.playing, list = variants(S.det);
        if (!it || S.alt || S.shown || !list.length) { return false; }
        var a = best(list);
        S.altAuto = true;
        R("原画放不了（" + why + "），改放转码的 " + a.q);
        toast(T("这台电视放不了原画，改放转码的 {0}", a.q), 5000);
        play(it, { reopen: true, startAt: S.startAt || 0, alt: a });
        return true;
    }
    function tryMute(cause, msg) {
        var it = S.playing;
        if (!it || S.shown || S.alt || cause !== "decode" || S.muteTry) { return false; }
        var cur = (S.tracks && S.tracks.audio || []).filter(function (a) { return a.current; })[0];
        if (!cur) { return false; }
        S.muteTry = { audio: cur.codec || "", msg: msg };
        R("出画面前解码出错（" + msg + "），也没有转码的：不带声音再开一次");
        play(it, { reopen: true, startAt: S.startAt || 0, noAudio: true });
        return true;
    }
    function switchAlt(a) {
        var it = S.playing, t = S.shown ? video.currentTime : S.startAt;
        if (!it || (a ? S.alt && S.alt.q === a.q : !S.alt)) { return; }
        Store.setPrefs(it, { alt: a ? a.q : "" });
        S.altAuto = false;
        saveProgress(true);
        R("换清晰度：" + (a ? a.q : "原画"));
        play(it, { reopen: true, startAt: t, alt: a });
    }
    function switchAudio(key) {
        var it = S.playing, t = video.currentTime;
        if (!it || (S.tracks && S.tracks.audio.some(function (a) { return a.current && a.key === key; }))) { return; }
        Store.setPrefs(it, { audio: key, noAudio: false });
        saveProgress(true);
        play(it, { reopen: true, startAt: t, audio: key });
    }

    /* 转圈超过 3 秒写上下了多少、多快；字节停了就说网络没数据，分得开「慢」和「断」 */
    var spinS = { base: "", at: 0, timer: 0, lastBytes: -1, lastT: 0, rate: -1 };
    function spin(on, text) {
        var was = $("spin").classList.contains("on");
        $("spin").classList.toggle("on", !!on);
        if (on && was && spinS.base === (text || "")) { return; }
        $("spin-text").textContent = text || "";
        clearInterval(spinS.timer);
        spinS.base = text || ""; spinS.at = on ? performance.now() : 0; spinS.lastBytes = -1; spinS.rate = -1;
        if (on) { spinS.timer = setInterval(spinNote, 1000); }
    }
    function spinNote() {
        if (!spinS.at || !src) { return; }
        /* 字节数按 CDN 那边的算：引擎的数要一整块 512KB 到了才跳，慢的时候看着像没在下 */
        var now = performance.now(), b = src.stats().bytes, p = player.progress();
        if (spinS.lastBytes >= 0) {
            var r = Math.max(0, b - spinS.lastBytes) / 1048576 / ((now - spinS.lastT) / 1000);
            spinS.rate = spinS.rate < 0 ? r : spinS.rate * 0.6 + r * 0.4;
        }
        spinS.lastBytes = b; spinS.lastT = now;
        if (now - spinS.at < 3000) { return; }
        var note = p && p.idle > 10000 && p.ahead < 10 && spinS.rate < 0.02 ? T("网络没有数据（{0} 秒）", Math.round(p.idle / 1000))
                 : (b / 1048576).toFixed(1) + " MB" + (spinS.rate >= 0 ? " · " + spinS.rate.toFixed(1) + " MB/s" : "");
        $("spin-text").innerHTML = esc(spinS.base) + "<div class='sub'>" + esc(note) + "</div>";
    }
    /* 真卡了第二次、或者一次卡了 8 秒：告诉观众可以换小一档（清晰度藏在长按确认里，不说不知道有） */
    function noteStall(n) {
        if (!S.playing || !S.shown || S.slowHinted || !(n === "long" || +n >= 2)) { return; }
        var cur = S.alt ? S.alt.info.rate : S.playing.duration ? S.playing.size * 8 / S.playing.duration : 0;
        var a = variants(S.det).filter(function (x) { return x.info.rate && x.info.rate < cur * 0.7; })[0];
        if (!a) { return; }
        S.slowHinted = true;
        R("卡了（" + n + "），提示可以换小一档：" + a.q);
        toast(T("网速跟不上：按住确认键可以换成 {0}", a.q), 8000);
    }

    /* 看到哪：本地每 5 秒记一次，报给 PikPak 每 30 秒一次（它 5 秒以内的第二次会丢掉），停下、换片时补一次 */
    function saveProgress(now) {
        var it = S.playing, d = player.duration(), t = video.currentTime;
        if (!it || !S.shown || !d || t < 5) { return; }
        Store.setProgress(it, t, d);
        if (now || Date.now() - rep.at >= 30000) { reportAt(it.id, t, d); }
    }
    /* PikPak 收下一次之后 5 秒以内的下一次会一声不响地丢掉：暂停完马上退出，最后那个位置就没了。太近的等够 6 秒再报，
     * 等的时候又有新的就只报最新的（换了片子的，前一部的先报出去）；应用这时候被关掉也不要紧，本地记着，下次打开比服务器新 */
    var rep = { at: 0, timer: 0, next: null };
    function reportAt(id, t, d) {
        var left = rep.at + 6000 - Date.now();
        if (rep.next && rep.next.id !== id) { sendRep(); left = 0; }
        rep.next = { id: id, t: t, d: d };
        clearTimeout(rep.timer);
        if (left <= 0) { sendRep(); } else { rep.timer = setTimeout(sendRep, left); }
    }
    function sendRep() {
        var n = rep.next;
        if (!n) { return; }
        clearTimeout(rep.timer);
        rep.next = null;
        rep.at = Date.now();
        PP.reportPlay(n.id, n.t, n.d).catch(function (e) { R("报看到哪没成 " + errStr(e)); });
    }
    function stopPlayback(ended) {
        var it = S.playing;
        if (!it) { return null; }
        if (ended) {
            var d = player.duration() || it.duration;
            Store.setProgress(it, d, d);
            reportAt(it.id, d, d);
        } else { saveProgress(true); }
        if (src) { var st = src.stats(); R("停下，看到 " + fmtTime(video.currentTime) + "；取了 " + (st.bytes / 1048576).toFixed(0) + "MB，" + st.reqs + " 个请求，没取到 " + st.fails + "，重取地址 " + st.renew + "，换主机 " + st.moved + "，首字节 " + st.ttfb + "ms，一份 " + st.part + "KB"); }
        clearInterval(saveTimer); clearInterval(ovTick); clearInterval(subTimer); clearTimeout(S.pendTimer);
        hideUpnext();
        closeMenu();
        if (S.subR) { S.subR.set(null); }
        S.playing = null;
        S.pending = null;
        S.playGen++;
        player.close();
        src = null;
        spin(false);
        ovShow(false);
        return it;
    }
    function finishPlayback(ended) {
        var it = stopPlayback(ended);
        $("player").classList.remove("on");
        $("home").classList.remove("hide");
        S.screen = "home";
        if (!it) { return; }
        /* 一集接一集放过去的：光标落在最后放的那集上 */
        var i = S.view.items.findIndex(function (x) { return x.id === it.id; });
        if (i >= 0) { S.view.focus = i; }
        redraw();
        if (S.view.kind === "continue") { setTimeout(function () { if (S.view.kind === "continue" && S.screen === "home") { load(S.view, true); } }, 1500); }
        if (owedUpdate && restful()) { owedUpdate = false; takeUpdate("退出播放，挂起前下好的版本这时换上", 3000); }
        if (ended) { toast(T("看完了")); }
    }
    function showError(msg, known) {
        if ($("perr").style.display === "block") { return; }
        spin(false);
        ovShow(false);
        $("perr").innerHTML = esc(T("放不了：{0}", msg || T("未知错误"))) + "<div class='sub'>" + T("按返回键回到列表") + "</div>" + (known ? "" : reportHtml());
        $("perr").style.display = "block";
        R("放不了：" + msg);
        if (!known) { Diag.incident("放不了：" + msg); hurryUpdate("放不了"); }
    }

    /* ---------- 进度条浮层 ---------- */

    function ovShow(on) { $("ov").classList.toggle("on", on); $("player").classList.toggle("ovon", on); }
    function showOverlay() { ovShow(true); drawOverlay(); clearTimeout(S.ovTimer); }
    function hideOverlaySoon() {
        clearTimeout(S.ovTimer);
        S.ovTimer = setTimeout(function () { if (!video.paused && S.pending === null) { ovShow(false); } }, 4000);
    }
    function drawOverlay() {
        if (!$("ov").classList.contains("on")) { return; }
        var d = player.duration(), t = S.pending !== null ? S.pending : video.currentTime;
        if (!d) { $("ov-time").textContent = T("正在打开…"); $("ov-fill").style.width = $("ov-buf").style.width = "0"; $("ov-dot").style.left = "0"; return; }
        var pct = Math.min(100, t / d * 100), b = video.buffered, end = 0;
        $("ov-fill").style.width = pct + "%";
        $("ov-dot").style.left = pct + "%";
        for (var i = 0; i < b.length; i++) { if (b.start(i) <= video.currentTime + 0.5 && b.end(i) > video.currentTime) { end = b.end(i); } }
        $("ov-buf").style.width = Math.min(100, end / d * 100) + "%";
        $("ov-time").textContent = fmtTime(t) + " / " + fmtTime(d) + (S.rate !== 1 ? "　" + S.rate + "x" : "") + (S.alt ? "　" + S.alt.q : "") +
            (video.paused && S.pending === null && S.shown ? "　" + T("已暂停") : "");
    }

    /* ---------- 音轨、字幕 ---------- */

    var LANG = { chi: "中文", zho: "中文", zh: "中文", cmn: "国语", yue: "粤语", eng: "英语", en: "英语", jpn: "日语", ja: "日语", kor: "韩语", ko: "韩语",
                 fre: "法语", fra: "法语", fr: "法语", ger: "德语", deu: "德语", de: "德语", spa: "西班牙语", es: "西班牙语", ita: "意大利语", it: "意大利语",
                 rus: "俄语", ru: "俄语", tha: "泰语", th: "泰语", por: "葡萄牙语", pt: "葡萄牙语", vie: "越南语", vi: "越南语", ind: "印尼语", id: "印尼语",
                 ara: "阿拉伯语", ar: "阿拉伯语", hin: "印地语", dut: "荷兰语", nld: "荷兰语", nl: "荷兰语", pol: "波兰语", pl: "波兰语", tur: "土耳其语", tr: "土耳其语" };
    function langName(l) {
        l = String(l || "").toLowerCase();
        if (/^(zh-?(hans|cn|sg)|chs)/.test(l)) { return T("简体中文"); }
        if (/^(zh-?(hant|tw|hk|mo)|cht)/.test(l)) { return T("繁体中文"); }
        var n = LANG[l] || LANG[l.split(/[-_]/)[0]];
        return n ? T(n) : "";
    }
    var MINE = {
        zh: function (x) { return /^(chi|zho|zh|cmn|yue|chs|cht)\b/i.test(x.lang || "") || /中|国语|國語|普通话|粤|简|繁|chs|cht|chinese|mandarin|cantonese/i.test(x.name || ""); },
        en: function (x) { return /^(eng|en)\b/i.test(x.lang || "") || /english|英文|英语/i.test(x.name || ""); }
    };
    function isMine(x) { return MINE[I18n.lang](x); }
    var CODEC = { "ac-3": "Dolby AC-3", "ec-3": "Dolby E-AC-3", opus: "Opus", flac: "FLAC", "mp4a.6B": "MP3", "mp4a.69": "MP3" };
    function codecName(c) { c = String(c || ""); return CODEC[c] || (/^mp4a\.40/.test(c) ? "AAC" : c.replace(/^A_/, "")); }
    function chName(n) { return n === 1 ? T("单声道") : n === 2 ? T("立体声") : n === 6 ? "5.1" : n === 8 ? "7.1" : n ? T("{0} 声道", n) : ""; }
    /* 轨道名是压制的人写的，进日志要包起来 */
    function audioLabel(a, i, log) {
        var l = langName(a.lang), nm = a.name && a.name !== l ? a.name : "";
        if (log && nm) { nm = Diag.priv(nm); }
        return [l || nm || T("音轨 {0}", i + 1), l && nm ? nm : "", codecName(a.codec), chName(a.channels)].filter(Boolean).join(" · ");
    }
    function subLabel(t, i, log) {
        var l = langName(t.lang), nm = t.name && t.name !== l ? t.name : "";
        if (log && nm) { nm = Diag.priv(nm); }
        return [l || nm || T("字幕 {0}", i + 1), l && nm ? nm : "", /PGS/.test(t.codec) ? T("图形") : ""].filter(Boolean).join(" · ");
    }

    function audioLog(a, i) { return audioLabel(a, i, true); }
    function subLog(t, i) { return subLabel(t, i, true); }

    /* S.subs：emb = 片子里的轨；files = 同一个文件夹里的字幕文件和 PikPak 云端的（{key, name, lang, load() → 字节}）；on = 正在显示的 */
    function resetSubs(it) {
        if (!S.subR) { S.subR = Subs.renderer($("sub"), $("subtop"), $("subpic")); }
        S.subs = { it: it, emb: {}, embList: [], files: [], tracks: {}, on: "", gotTracks: false, gotFiles: false, decided: false, off: Store.getPrefs(it).off || 0 };
        S.tracks = null;
        S.subR.set(null);
        S.subR.offset(S.subs.off);
    }
    function gotTracks(it, tr) {
        var ss = S.subs;
        S.tracks = tr;
        /* 换过清晰度：原画里的字幕轨在转码档里没有，留着也没数据 */
        ss.embList = [];
        tr.subs.forEach(function (t, i) {
            if (!ss.emb[t.key]) { ss.emb[t.key] = { info: t, track: Subs.track(t.codec, t.codecPrivate), label: subLabel(t, i), log: subLog(t, i) }; }
            ss.embList.push(t.key);
        });
        ss.gotTracks = true;
        if (tr.audio.length) { R("音轨：" + tr.audio.map(function (a, i) { return (a.current ? "▶" : "") + audioLog(a, i) + (a.ok ? "" : "（" + a.why + "）"); }).join("，")); }
        if (tr.subs.length) { R("片子里的字幕：" + tr.subs.map(function (t, i) { return subLog(t, i) + " " + t.codec + (t.isDefault ? " 默认" : "") + (t.isForced ? " 强制" : ""); }).join("，")); }
        /* 原画的声音一条都放不了（DTS、TrueHD），转码的是 AAC：换过去，比没声音强 */
        if (!S.alt && tr.audio.length && !tr.audio.some(function (a) { return a.ok; }) && variants(S.det).length && Store.getPrefs(it).alt === undefined) {
            var a = best(variants(S.det)), why = tr.audio[0].why || codecName(tr.audio[0].codec);
            R("原画没有放得了的声音（" + why + "），换转码的 " + a.q);
            toast(T("原画的声音这台电视放不了，改放转码的 {0}", a.q), 6000);
            S.altAuto = true;
            setTimeout(function () { if (S.playing === it && !S.alt) { play(it, { reopen: true, startAt: S.startAt || 0, alt: a }); } }, 0);
            return;
        }
        decideSubs();
    }

    /* 同一个文件夹里的视频和字幕。从「继续观看」「最近添加」点进来的，那个文件夹没开过，现取一次 */
    var folders = {};
    function siblings(it) {
        var v = S.view;
        if (v && v.kind === "folder" && v.at && v.items.some(function (x) { return x.id === it.id; })) { return Promise.resolve({ videos: v.all.filter(isVideo), subs: v.subs, dirs: v.all.filter(isDir) }); }
        var c = folders[it.parent];
        if (c && Date.now() - c.at < 5 * 60000) { return c.p; }
        c = folders[it.parent] = { at: Date.now(), p: PP.listAll(it.parent, null, 3).then(function (l) {
            return { videos: l.filter(isVideo), subs: l.filter(function (x) { return x.kind === "sub"; }), dirs: l.filter(isDir) };
        }) };
        c.p.catch(function () { delete folders[it.parent]; });
        return c.p;
    }
    function isVideo(x) { return x.kind === "video"; }
    function isDir(x) { return x.kind === "folder"; }
    function stem(n) { return n.replace(/\.[a-z0-9]{2,5}$/i, "").toLowerCase().replace(/[\s._\-\[\]()【】]+/g, " ").trim(); }
    var SUB_LANG = [["zh-hans", /(^|[ ._\-&\[(])(chs|sc|gb|zh-?hans|zh-?cn|简体?|简中|简英)([ ._\-&\])]|$)/i], ["zh-hant", /(^|[ ._\-&\[(])(cht|tc|big5|zh-?hant|zh-?tw|zh-?hk|繁体?|繁體|繁中|繁英)([ ._\-&\])]|$)/i],
                    ["zh", /(^|[ ._\-&\[(])(chi|zho|zh|chinese|中文|中字|中英|双语)([ ._\-&\])]|$)/i], ["en", /(^|[ ._\-&\[(])(eng?|english|英文)([ ._\-&\])]|$)/i],
                    ["ja", /(^|[ ._\-\[(])(jpn?|ja|japanese|日文|日语)([ ._\-\])]|$)/i], ["ko", /(^|[ ._\-\[(])(kor?|korean|韩文)([ ._\-\])]|$)/i]];
    function langOfName(n) { n = n.replace(/\.[a-z0-9]{2,4}$/i, ""); for (var i = 0; i < SUB_LANG.length; i++) { if (SUB_LANG[i][1].test(n)) { return SUB_LANG[i][0]; } } return ""; }
    /* 字幕文件对不对得上这部片子：文件名开头一样 → 同一集 → 文件夹里只有这一部 */
    function fits(sub, it, only) {
        var a = stem(sub.name), b = stem(it.name);
        if (a.indexOf(b) === 0 || b.indexOf(a) === 0) { return 3; }
        var x = episodeOf(sub), y = episodeOf(it);
        if (x && y) { return x.ep === y.ep ? 2 : 0; }
        return only ? 1 : 0;
    }
    async function findSubFiles(it) {
        var ss = S.subs, out = [], t0 = performance.now();
        var near = siblings(it).then(async function (f) {
            var subs = f.subs, dir = f.dirs.filter(function (d) { return /^(subs?|subtitles?|字幕)$/i.test(d.name.trim()); })[0];
            if (dir) { subs = subs.concat((await PP.listAll(dir.id, null, 1)).filter(function (x) { return x.kind === "sub"; })); }
            subs.forEach(function (x) {
                var n = fits(x, it, f.videos.length === 1);
                if (n) { out.push({ key: "f:" + x.id, name: x.name, lang: langOfName(x.name), fit: n, load: function () { return detail(x).then(function (d) { if (!d.original) { throw new Error(T("没有下载地址")); } return grab(d.original.urls[0]); }); } }); }
            });
        }).catch(function (e) { R("找同一个文件夹里的字幕出错 " + errStr(e)); });
        var cloud = PP.cloudSubs(it.hash, it.duration).then(function (l) {
            l.slice(0, 12).forEach(function (x, i) {
                var nm = x.name || "";
                out.push({ key: "c:" + i + ":" + nm, name: nm || T("云端字幕 {0}", i + 1), lang: x.langs[0] || langOfName(nm + "." + x.ext), cloud: true, source: x.source, ext: x.ext, fit: x.source === 2 ? 0.5 : 1.5, load: function () { return grab(x.url); } });
            });
        }).catch(function (e) { R("云端字幕没取到 " + errStr(e)); });
        await Promise.all([near, cloud]);
        if (S.subs !== ss) { return; }
        out.sort(function (a, b) { return b.fit - a.fit; });
        ss.files = out;
        ss.gotFiles = true;
        R("找字幕 " + Math.round(performance.now() - t0) + "ms：" + (out.length ? out.map(function (f) { return Diag.priv(f.name) + (f.cloud ? "（云端" + f.source + "）" : "（文件）") + (f.lang || "?"); }).join("，") : "没有"));
        decideSubs();
    }
    function grab(url) {
        return new Promise(function (ok, no) {
            var x = new XMLHttpRequest();
            x.open("GET", url, true);
            x.responseType = "arraybuffer";
            x.timeout = 20000;
            x.onload = function () { if (x.status >= 200 && x.status < 300 && x.response) { ok(new Uint8Array(x.response)); } else { no(new Error("HTTP " + x.status)); } };
            x.onerror = x.ontimeout = function () { no(new Error(T("网络出错"))); };
            x.send();
        });
    }
    /* 默认开哪个：上次选过的 → 强制字幕 → 对白不是看得懂的语言时，看得懂的字幕（片子里的 → 文件夹里的 → 云端的，语音识别的不自动开） */
    function decideSubs() {
        var ss = S.subs;
        if (!ss || ss.decided || !ss.gotTracks || !ss.gotFiles) { return; }
        ss.decided = true;
        var pref = Store.getPrefs(ss.it).sub;
        if (pref === "") { return; }
        if (pref && (ss.embList.indexOf(pref) >= 0 || ss.files.some(function (f) { return f.key === pref; }))) { applySub(pref, "上次选的"); return; }
        var emb = ss.embList.map(function (k) { return ss.emb[k].info; }), forced = emb.filter(function (t) { return t.isForced; })[0];
        var cur = S.tracks && S.tracks.audio.filter(function (a) { return a.current; })[0];
        if (cur && isMine(cur)) { if (forced) { applySub(forced.key, "强制字幕"); } return; }
        var mine = emb.filter(function (t) { return isMine(t) && !t.isForced; }), pick = mine.filter(function (t) { return t.isDefault; })[0] || mine[0];
        if (pick) { applySub(pick.key, "看得懂的，片子里的"); return; }
        var f = ss.files.filter(function (x) { return x.source !== 2 && (isMine(x) || (!x.lang && x.fit >= 2)); })[0];
        if (f) { applySub(f.key, f.cloud ? "看得懂的，云端的" : "看得懂的，文件夹里的"); return; }
        if (forced) { applySub(forced.key, "强制字幕"); return; }
        if (emb.length || ss.files.length) { toast(T("有字幕，按住确认键可以选"), 4000); }
    }
    /* why 有值 = 自动选的，不记 */
    function applySub(key, why) {
        var ss = S.subs, it = ss.it;
        if (!why) { Store.setPrefs(it, { sub: key }); }
        ss.on = key;
        if (!key) { S.subR.set(null); if (!why) { toast(T("字幕关了")); } return; }
        if (ss.emb[key]) {
            var e = ss.emb[key];
            S.subR.set(e.track);
            R("字幕 → " + e.log + (why ? "（" + why + "）" : ""));
            if (e.track.kind === "image" && !why) { player.refetch("换图形字幕，重读"); }
            toast(T("字幕：{0}", e.label));
            return;
        }
        var f = ss.files.filter(function (x) { return x.key === key; })[0];
        if (!f) { ss.on = ""; return; }
        if (ss.tracks[key]) { S.subR.set(ss.tracks[key]); toast(T("字幕：{0}", f.name)); return; }
        f.load().then(function (bytes) {
            var ev = Subs.parse(Subs.decode(bytes), Subs.isSubFile(f.name) ? f.name : "x." + (f.ext || "srt")), tr = Subs.track("file", null);
            tr.addEvents(ev);
            ss.tracks[key] = tr;
            R("字幕 " + (f.cloud ? "云端的" : "文件") + "「" + Diag.priv(f.name) + "」" + Math.round(bytes.length / 1024) + "KB " + ev.length + " 条" + (why ? "（" + why + "）" : ""));
            if (S.subs !== ss || ss.on !== key) { return; }
            if (!ev.length) { ss.on = ""; toast(T("这份字幕读不出来")); return; }
            S.subR.set(tr);
            toast(T("字幕：{0}", (langName(f.lang) ? langName(f.lang) + " · " : "") + f.name));
        }).catch(function (e2) {
            R("字幕「" + Diag.priv(f.name) + "」没取到 " + errStr(e2));
            if (S.subs === ss && ss.on === key) { ss.on = ""; toast(T("字幕没取到：{0}", errStr(e2))); }
        });
    }
    function setSubOffset(d) {
        var ss = S.subs;
        ss.off = Math.round((ss.off + d) * 10) / 10;
        S.subR.offset(ss.off);
        Store.setPrefs(ss.it, { off: ss.off });
    }

    /* ---------- 播放速度、画面 ---------- */

    var RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    S.rate = Store.rate.get();
    /* 换 src 之后电视可能把速度改回 1：有了元数据、放起来时各再设一次 */
    function applyRate(why) {
        try {
            if (video.defaultPlaybackRate !== S.rate) { video.defaultPlaybackRate = S.rate; }
            if (video.playbackRate !== S.rate && video.playbackRate !== 0) { if (why) { R("播放速度是 " + video.playbackRate + "x（" + why + "），设回 " + S.rate + "x"); } video.playbackRate = S.rate; }
        } catch (e) { R("播放速度设不上：" + errStr(e)); }
    }
    applyRate("");
    video.addEventListener("loadedmetadata", function () { applyRate("有了元数据"); applyFit(); });
    video.addEventListener("playing", function () { applyRate("放起来"); });
    video.addEventListener("resize", applyFit);
    /* 倍速下页面冻住过：这部片子改回 1 倍，存的不动 */
    function freezeAtRate(f) {
        if (!f.fg || f.gap > 60000 || S.rate === 1) { return; }
        var old = S.rate;
        S.rate = 1;
        applyRate("");
        R("页面冻了 " + (f.gap / 1000).toFixed(1) + " 秒，速度是 " + old + "x：这部片子改回 1 倍");
        toast(T("这部片子开 {0} 时电视卡住了，已改回正常速度", old + "x"), 6000);
    }
    function stepRate(dir) {
        var i = RATES.indexOf(S.rate) + dir;
        if (i < 0 || i >= RATES.length) { return; }
        S.rate = RATES[i];
        Store.rate.set(S.rate);
        applyRate("");
    }
    var FITS = ["fit", "zoom", "fill"];
    S.fit = Store.fit.get();
    function fitText(f) { return f === "zoom" ? T("放大铺满") : f === "fill" ? T("拉伸") : T("原样"); }
    /* 放大铺满：把 <video> 的框按片子比例摆得比屏幕大、居中（三星的硬件视频层只认框，不认 cover） */
    function applyFit() {
        var st = video.style, vw = video.videoWidth, vh = video.videoHeight;
        st.left = st.top = st.width = st.height = st.objectFit = "";
        if (S.fit === "fill") { st.objectFit = "fill"; return; }
        if (S.fit !== "zoom" || !vw || !vh) { return; }
        var sc = Math.max(1920 / vw, 1080 / vh), W = Math.round(vw * sc), H = Math.round(vh * sc);
        st.left = Math.round((1920 - W) / 2) + "px"; st.top = Math.round((1080 - H) / 2) + "px";
        st.width = W + "px"; st.height = H + "px"; st.objectFit = "fill";
    }
    function stepFit(dir) {
        var i = FITS.indexOf(S.fit) + dir;
        if (i < 0 || i >= FITS.length) { return; }
        S.fit = FITS[i];
        Store.fit.set(S.fit);
        applyFit();
    }

    /* ---------- 播放时的菜单（按住确认） ---------- */

    function menuRows() {
        var rows = [], tr = S.tracks || { audio: [], subs: [] }, ss = S.subs, it = S.playing, list = variants(S.det), nx = S.next && S.next.of === it ? S.next.it : null;
        if (list.length) {
            var o = S.det.original;
            rows.push({ h: T("清晰度") });
            if (o) {
                var rate = o.info && o.info.rate || (it.duration ? it.size * 8 / it.duration : 0);
                rows.push({ label: T("原画") + (o.info && o.info.h ? " · " + o.info.w + "x" + o.info.h : it.height ? " · " + it.width + "x" + it.height : "") + (rate ? " · " + (rate / 1e6).toFixed(1) + " Mbps" : ""), ck: !S.alt, act: function () { closeMenu(); switchAlt(null); } });
            }
            list.forEach(function (a) { rows.push({ label: altLabel(a), ck: !!S.alt && S.alt.q === a.q, act: function () { closeMenu(); switchAlt(a); } }); });
        }
        rows.push({ h: T("字幕") });
        rows.push({ label: T("关"), ck: !ss.on, act: function () { applySub(""); closeMenu(); } });
        ss.embList.forEach(function (k) { rows.push({ label: ss.emb[k].label + T("（片子里）"), ck: ss.on === k, act: function () { applySub(k); closeMenu(); } }); });
        ss.files.forEach(function (f) {
            var where = !f.cloud ? T("（文件夹里）") : f.source === 2 ? T("（云端，语音识别）") : T("（云端）"), l = langName(f.lang);
            rows.push({ label: (l ? l + " · " : "") + f.name + where, ck: ss.on === f.key, act: function () { applySub(f.key); closeMenu(); } });
        });
        if (!ss.embList.length && !ss.files.length) { rows.push({ label: ss.gotFiles ? T("没有找到字幕") : T("正在找字幕…"), dis: true }); }
        if (ss.on) {
            rows.push({ h: T("字幕时间（和对白对不上时调）") });
            rows.push({ label: ss.off > 0 ? T("← 推迟 {0} 秒 →", ss.off.toFixed(1)) : ss.off < 0 ? T("← 提前 {0} 秒 →", (-ss.off).toFixed(1)) : T("← 不调 →"), step: function (d) { setSubOffset(d * 0.5); } });
        }
        if (tr.audio.length > 1) {
            rows.push({ h: T("音轨") });
            tr.audio.forEach(function (a, i) { rows.push({ label: audioLabel(a, i) + (a.ok ? "" : paren(a.why)), ck: a.current, dis: !a.ok, act: function () { closeMenu(); switchAudio(a.key); } }); });
        }
        rows.push({ h: T("播放速度") });
        rows.push({ label: "← " + S.rate + "x" + (S.rate === 1 ? paren(T("正常")) : "") + " →", step: stepRate });
        rows.push({ h: T("画面") });
        rows.push({ label: "← " + fitText(S.fit) + " →", step: stepFit });
        if (nx) { rows.push({ h: T("下一集") }); rows.push({ label: titleOf(nx), act: function () { closeMenu(); playNext(nx); } }); }
        return rows;
    }
    function openMenu() {
        if (!S.subs || $("perr").style.display === "block") { return; }
        findNext(S.playing);
        S.menu = { rows: menuRows(), at: 0 };
        var r = S.menu.rows, cur = r.findIndex(function (x) { return x.ck && !x.dis; });
        S.menu.at = cur >= 0 ? cur : r.findIndex(function (x) { return !x.h && !x.dis; });
        $("menu").classList.add("on");
        $("player").classList.add("menuon");
        $("toast").style.display = "none";
        drawMenu();
    }
    function closeMenu() { S.menu = null; $("menu").classList.remove("on"); $("player").classList.remove("menuon"); }
    function drawMenu() {
        var m = S.menu;
        $("menu-list").innerHTML = m.rows.map(function (x, i) {
            return x.h ? "<div class='mh'>" + esc(x.h) + "</div>" : "<div class='mi" + (x.dis ? " dis" : "") + (i === m.at ? " focus" : "") + "' id='mi" + i + "'><span class='ck'>" + (x.ck ? "✓" : "") + "</span>" + esc(x.label) + "</div>";
        }).join("");
        var el = $("mi" + m.at);
        $("menu-list").style.transform = "translateY(" + (-Math.max(0, (el ? el.offsetTop : 0) - 700)) + "px)";
    }
    function menuKey(k) {
        var m = S.menu, r = m.rows, i;
        if (k === BACK) { closeMenu(); return; }
        if (k === UP || k === DOWN) {
            for (i = m.at + (k === DOWN ? 1 : -1); i >= 0 && i < r.length; i += k === DOWN ? 1 : -1) { if (!r[i].h && !r[i].dis) { m.at = i; break; } }
            drawMenu();
            return;
        }
        var x = r[m.at];
        if (!x) { return; }
        if (x.step && (k === LEFTK || k === RIGHT)) { x.step(k === RIGHT ? 1 : -1); m.rows = menuRows(); drawMenu(); return; }
        if (k === OK) { if (x.act) { x.act(); } else { closeMenu(); } }
    }

    /* ---------- 下一集：同一个文件夹里、同一部剧、集数大一点的那个 ---------- */

    var CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    function cnNum(s) {
        if (/^\d+$/.test(s)) { return +s; }
        var n = 0, cur = 0;
        for (var i = 0; i < s.length; i++) {
            if (s[i] === "百") { n += (cur || 1) * 100; cur = 0; } else if (s[i] === "十") { n += (cur || 1) * 10; cur = 0; }
            else if (CN[s[i]] !== undefined) { cur = CN[s[i]]; } else { return NaN; }
        }
        return n + cur;
    }
    var EPS = [
        [/s(\d{1,2})[\s._]*e(\d{1,3})/i, function (m) { return +m[1] * 1000 + +m[2]; }],
        [/第\s*([0-9零一二两三四五六七八九十百]+)\s*[集话話回期]/, function (m) { return cnNum(m[1]); }],
        [/\bep?\.?\s*(\d{1,3})\b/i, function (m) { return +m[1]; }],
        [/[\[【]\s*(\d{1,3})(?:v\d)?\s*[\]】]/i, function (m) { return +m[1]; }],
        [/\s-\s(\d{1,3})(?=\s|$|\[|\.)/, function (m) { return +m[1]; }],
        [/^(\d{1,3})(?=$|[\s._\-])/, function (m) { return +m[1]; }]
    ];
    function episodeOf(it) {
        var n = it.name.replace(/\.[a-z0-9]{2,5}$/i, "");
        for (var i = 0; i < EPS.length; i++) {
            var m = EPS[i][0].exec(n), ep = m ? EPS[i][1](m) : NaN;
            if (isNaN(ep)) { continue; }
            var series = (n.slice(0, m.index) + " " + (i === 0 ? "" : n.slice(m.index + m[0].length))).replace(/\[[^\]]*\]|【[^】]*】|\([^)]*\)/g, " ")
                .replace(/\b(2160p|1080[pi]|720p|480p|4k|web-?dl|webrip|blu-?ray|hdtv|x26[45]|h\.?26[45]|hevc|aac|中字|国语|高清)\b/gi, " ").replace(/[\s._\-–·|｜:：,，]+/g, "").toLowerCase();
            return { series: series, ep: ep, how: i };
        }
        return null;
    }
    function nextOf(it, videos) {
        var me = episodeOf(it), top = null, topEp = Infinity;
        if (!me) { return null; }
        videos.forEach(function (x) {
            var e = x.id !== it.id && episodeOf(x);
            /* 光是数字开头的（01.mp4）没有剧名，同一个文件夹里的就算一部 */
            if (e && (e.series === me.series || (e.how === 5 && me.how === 5) || (e.how === 0 && me.how === 0 && e.series.slice(0, 4) === me.series.slice(0, 4))) && e.ep > me.ep && e.ep < topEp) { top = x; topEp = e.ep; }
        });
        return top;
    }
    S.next = null;
    function findNext(it) {
        if (S.next && S.next.of === it) { return Promise.resolve(S.next.it); }
        return siblings(it).then(function (f) {
            var nx = nextOf(it, f.videos);
            S.next = { of: it, it: nx };
            if (S.menu && nx) { S.menu.rows = menuRows(); drawMenu(); }
            return nx;
        }).catch(function (e) { R("找下一集出错 " + errStr(e)); return null; });
    }
    function onEnded() {
        var it = S.playing;
        if (!it) { return; }
        findNext(it).then(function (nx) {
            if (S.playing !== it) { return; }
            if (!nx) { finishPlayback(true); return; }
            showUpnext(nx);
        });
    }
    function showUpnext(nx) {
        closeMenu();
        var u = S.upnext = { it: nx, left: 8 };
        $("upnext-t").textContent = titleOf(nx);
        var draw = function () { $("upnext-k").textContent = T("{0} 秒后开始　·　确认 现在放　·　返回 不放了", u.left); };
        draw();
        $("upnext").classList.add("on");
        clearTimeout(S.ovTimer);
        ovShow(false);
        u.timer = setInterval(function () {
            if (S.upnext !== u) { clearInterval(u.timer); return; }
            if (--u.left <= 0) { clearInterval(u.timer); playNext(nx); return; }
            draw();
        }, 1000);
    }
    function hideUpnext() { if (S.upnext) { clearInterval(S.upnext.timer); } S.upnext = null; $("upnext").classList.remove("on"); }
    function playNext(nx) {
        var d = player.duration();
        stopPlayback(!!(d && video.currentTime > d - 90));
        play(nx);
    }

    /* ---------- 快进快退：连按累加，停手 0.7 秒才真的跳；按住越走越快 ---------- */

    var STEPS = { small: { at: [0, 1, 2, 3, 5], step: [15, 30, 60, 120, 300] }, big: { at: [0, 1, 2, 3, 5], step: [60, 120, 300, 600, 900] } };
    var hold = { key: 0, start: 0, last: 0 };
    function stepFor(k, table) {
        var now = Date.now();
        if (hold.key !== k || now - hold.last > 400) { hold.key = k; hold.start = now; }
        hold.last = now;
        var h = (now - hold.start) / 1000, t = STEPS[table], i = 0;
        while (i + 1 < t.at.length && h >= t.at[i + 1]) { i++; }
        return t.step[i];
    }
    function nudge(delta) {
        var d = player.duration();
        if (!d || !S.shown) { return; }
        S.pending = Math.max(0, Math.min(d - 3, (S.pending !== null ? S.pending : video.currentTime) + delta));
        var diff = S.pending - video.currentTime, h = $("seekhint"), a = Math.abs(delta);
        h.innerHTML = esc((diff >= 0 ? "+" : "−") + fmtTime(Math.abs(diff)) + "　→ " + fmtTime(S.pending)) + "<div class='sub'>" + (a >= 60 ? T("每下 {0} 分钟", a / 60) : T("每下 {0} 秒", a)) + "</div>";
        h.style.display = "block";
        showOverlay();
        clearTimeout(S.pendTimer);
        S.pendTimer = setTimeout(function () {
            var target = S.pending;
            S.pending = null;
            h.style.display = "none";
            if (target === null) { return; }
            player.seek(target, target >= video.currentTime ? 1 : -1);
            hideOverlaySoon();
        }, 700);
    }
    function togglePlay() {
        if (!S.shown) { return; }
        player.toggle();
        showOverlay();
        if (!video.paused) { hideOverlaySoon(); } else { saveProgress(true); }
    }

    /* ---------- 按键 ---------- */

    function exitApp() { try { Diag.bye(); } catch (e) {} try { tizen.application.getCurrentApplication().exit(); } catch (e) { window.close(); } }

    /* 确认键：松开才算短按，按住 650ms 是长按。遥控器按住会一直重复 keydown，重复的不算新的一下；
     * 卡片上那一下开始播放之后，它的重复和松开都落在播放器里，等松开了（enterArmed）才认下一下 */
    var ok = null;
    function holding() { return !!ok; }
    function okDown(short, long) {
        if (ok || !S.enterArmed) { return; }
        var h = ok = { at: Date.now(), short: short, fired: false, screen: S.screen };
        h.timer = setTimeout(function () { if (ok === h && S.screen === h.screen) { h.fired = true; S.okSwallow = true; long(); } }, LONG_MS);
    }
    function okCancel() { if (ok) { clearTimeout(ok.timer); ok = null; } }
    document.addEventListener("keyup", function (e) {
        if (e.keyCode !== OK) { return; }
        S.okSwallow = false;
        var h = ok;
        ok = null;
        if (!h) { S.enterArmed = true; return; }
        clearTimeout(h.timer);
        if (!h.fired && S.screen === h.screen) { h.short(); }
    });
    window.addEventListener("blur", okCancel);

    function openItem(it) {
        if (it.kind === "add") { askLink(); return; }
        if (it.kind === "folder") { openFolder(it); return; }
        if (it.kind === "video") { play(it); return; }
        if (it.kind === "task") {
            if (it.item && it.phase === "complete") { openItem(it.item); return; }
            toast(taskText(it), 4000);
        }
    }
    function goBack() {
        if (S.path.length > 1) { S.path.pop(); showView(false); return; }
        if (Date.now() - S.backAt < 2000) { exitApp(); return; }
        S.backAt = Date.now();
        toast(T("再按一次返回键退出"));
    }
    function homeKey(k) {
        var v = S.view;
        if (S.zone === "rail") {
            if (k === UP) { S.railAt = Math.max(0, S.railAt - 1); drawRail(); }
            else if (k === DOWN) { S.railAt = Math.min(rail().length - 1, S.railAt + 1); drawRail(); }
            else if (k === OK) { S.okSwallow = true; pickRail(); }
            else if (k === RIGHT || k === BACK) { S.zone = "grid"; drawRail(); drawFocus(); }
            return;
        }
        var n = v.items.length, f = v.focus;
        if (k === BACK) { goBack(); return; }
        if (k === LEFTK) { if (f % COLS === 0 || !n) { toRail(); return; } f--; }
        else if (k === RIGHT) { if (f % COLS < COLS - 1 && f + 1 < n) { f++; } }
        else if (k === UP) { if (f - COLS >= 0) { f -= COLS; } }
        else if (k === DOWN) { if (f + COLS < n) { f += COLS; } else if (Math.floor(f / COLS) < Math.floor((n - 1) / COLS)) { f = n - 1; } }
        else if (k === 427) { f = Math.max(0, f - COLS * 4); }
        else if (k === 428) { f = Math.min(n - 1, f + COLS * 4); }
        else if (k === OK) {
            if (!n) { if (v.err) { load(v); } return; }
            var it = v.items[f];
            okDown(function () { openItem(it); }, function () { openItemMenu(it); });
            return;
        }
        else if (k === 415 || k === 10252) { if (n && v.items[f].kind === "video") { play(v.items[f]); } return; }
        v.touched = true;
        if (f !== v.focus && n) { v.focus = f; drawFocus(); }
    }
    function playerKey(k) {
        if (k !== OK) { okCancel(); }
        if (S.upnext) {
            if (k === OK) { S.okSwallow = true; playNext(S.upnext.it); } else if (k === BACK || k === 413) { finishPlayback(true); }
            return;
        }
        if (S.menu) { menuKey(k); return; }
        if (k === BACK || k === 413) {
            if (S.pending !== null) { clearTimeout(S.pendTimer); S.pending = null; $("seekhint").style.display = "none"; hideOverlaySoon(); return; }
            finishPlayback(false);
            return;
        }
        if ($("perr").style.display === "block") { return; }
        if (k === OK) { okDown(togglePlay, openMenu); return; }
        if (k === 10252 || (k === 415 && video.paused) || (k === 19 && !video.paused)) { togglePlay(); }
        else if (k === LEFTK) { nudge(-stepFor(k, "small")); }
        else if (k === RIGHT) { nudge(stepFor(k, "small")); }
        else if (k === UP || k === 417) { nudge(stepFor(k, "big")); }
        else if (k === DOWN || k === 412) { nudge(-stepFor(k, "big")); }
        else if (k === 427) { findNext(S.playing).then(function (nx) { if (nx && S.screen === "player") { playNext(nx); } else { toast(T("没有下一集了")); } }); }
        else { showOverlay(); hideOverlaySoon(); }
    }
    document.addEventListener("keydown", function (e) {
        var k = e.keyCode;
        if (S.okSwallow) { if (k === OK) { e.preventDefault(); return; } S.okSwallow = false; }
        if (S.screen === "ask") { askKey(k, e); return; }
        if (S.screen === "login") { if (k === BACK) { exitApp(); } }
        else if (S.screen === "panel") { panelKey(k); }
        else if (S.screen === "home" && S.view) { homeKey(k); }
        else if (S.screen === "player") { playerKey(k); }
        else if (k === BACK) { exitApp(); }
        e.preventDefault();
    });

    /* 切到别的应用：停下、报一次看到哪；回来：刷新开着的那一层（手机上刚添的要看得到） */
    document.addEventListener("visibilitychange", function () {
        if (document.hidden) { okCancel(); if (S.screen === "player" && S.playing) { saveProgress(true); video.pause(); } return; }
        if (S.view && S.screen !== "player") { load(S.view, true); }
    });

    /* ---------- 自动更新（update.js）----------
     * 睡了半小时以上醒来、有下好的新版本：停在主页就等网络通了重新加载换上；在放片子就等退出播放那一刻。搜索结果、打字、面板是观众
     * 正在用的，不动，等下次醒来或打开 */
    var owedUpdate = false;
    function restful() { return S.screen === "home" && !!S.view && S.view.kind !== "search"; }
    function takeUpdate(why, grace) {
        try { Update.applyWhenOnline(why, { grace: grace || 0, ok: restful, gaveUp: function () { owedUpdate = true; } }); } catch (e) {}
    }
    /* 出了事：这次开机的更新检查别等那一分钟 */
    function hurryUpdate(why) { try { Update.soon(why); } catch (e) {} }

    /* ---------- 启动 ---------- */

    function enterHome() {
        $("home").classList.remove("hide");
        S.screen = "home";
        S.zone = "grid";
        var last = Store.last.get(), kind = last && /^(continue|recent|folder|star|tasks)$/.test(last.kind) ? last.kind : "continue";
        openRoot(kind);
        /* 第一次用、什么都没看过：直接到「最近添加」。看到哪也顺便取一次，别的页的进度条要用 */
        if (kind === "continue") {
            var v = S.view, t = setInterval(function () {
                if (S.view !== v) { clearInterval(t); return; }
                if (v.at) { clearInterval(t); if (!v.items.length && !last) { openRoot("recent"); } }
            }, 100);
        } else { PP.history().then(function (h) { S.histAt = Date.now(); if (Store.mergeHistory(h) && S.screen === "home") { redraw(); } }).catch(function () {}); }
    }
    PP.onExpired(function () {
        R("登录失效，回扫码页");
        if (S.screen === "player") { stopPlayback(false); $("player").classList.remove("on"); }
        if (S.panel) { closePanel(); }
        if (S.ask) { closeAsk(); }
        showLogin(T("登录过期了，重新扫一次就好。"));
    });
    R("启动 " + Boot.info().running + "，" + (navigator.userAgent.match(/Tizen [\d.]+|Chrom(e|ium)\/[\d.]+/g) || []).join(" ") + "，" + (PP.signedIn() ? "登录过" : "没登录"));
    if (PP.signedIn()) { enterHome(); } else { showLogin(""); }
    /* 先报这次跑的是哪份代码、为什么；开机一分钟后查一次，之后每六小时；第一次跑一个新下载的版本时提示一次 */
    try { Update.init({ report: Log.report, notice: function () { toast(T("已更新到 {0}", Boot.info().running), 4000); } }); }
    catch (e) { R("Update.init 抛异常：" + errStr(e)); }
    try {
        Update.onWake(function (away) {
            var v = away >= Update.RELOAD_AWAY ? Update.pending() : "", mins = Math.round(away / 60000);
            if (!v) { return; }
            if (restful()) { takeUpdate("醒来（离开了 " + mins + " 分钟）", 0); return; }
            if (S.screen === "player") { owedUpdate = true; }
            Log.report("update", "醒来（离开了 " + mins + " 分钟）时在 " + S.screen + "，下好的 " + v + (owedUpdate ? " 等退出播放再换上" : " 等下次醒来或打开"));
        });
    } catch (e) { R("Update.onWake 抛异常：" + errStr(e)); }
    try { var bootNote = Boot.info().note || ""; if (/标坏|选代码时出错/.test(bootNote)) { Diag.incident("更新包启动失败：" + bootNote); } } catch (e) {}

    /* 给自测和桌面测试读的 */
    window.__app = { screen: function () { return S.screen; }, view: function () { return S.view; }, path: function () { return S.path; }, zone: function () { return S.zone; },
                     playing: function () { return S.playing; }, shown: function () { return S.shown; }, alt: function () { return S.alt; }, det: function () { return S.det; },
                     tracks: function () { return S.tracks; }, subs: function () { return S.subs; }, menu: function () { return S.menu; }, panel: function () { return S.panel; },
                     play: play, stop: function () { finishPlayback(false); }, seek: function (t) { player.seek(t, 0); }, stats: function () { return src && src.stats(); },
                     open: openRoot, issue: reportHtml, episodeOf: episodeOf, nextOf: nextOf, resName: resName, langOfName: langOfName, fits: fits };

    setTimeout(function () {
        if (Log.errors()) { R("启动后两秒内出过 " + Log.errors() + " 次 js 错误"); try { if (Boot.fail) { Boot.fail(); } } catch (e) {} return; }
        try { Boot.ok(); } catch (e) {}
    }, 2000);
})();
