/* 本地记录：看到哪、每部片子的选择（清晰度 / 音轨 / 字幕）、播放速度、画面、排序、搜过的词、文件头缓存。
 * 看到哪同时也报给 PikPak（和手机上是同一份），这里这份是断网、还没报上去时用的，也比服务器那份新。
 * 键用内容的编号（gcid，PikPak 给每个文件都有）：同一部片子删了再存、换个文件夹都还认得。 */
var Store = (function () {
    "use strict";

    function read(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v === null || v === undefined ? d : v; } catch (e) { return d; } }
    function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
    function key(it) { return it.hash || it.id; }

    /* 只留最近的 n 条（按 at） */
    function trim(o, n) {
        var ks = Object.keys(o);
        if (ks.length <= n) { return; }
        ks.sort(function (a, b) { return (o[a].at || 0) - (o[b].at || 0); }).slice(0, ks.length - n).forEach(function (k) { delete o[k]; });
    }

    var PKEY = "pp.progress.v1", prog = read(PKEY, {});
    function setProgress(it, t, d, at) {
        prog[key(it)] = { t: Math.round(t), d: Math.round(d), at: at || Date.now() };
        trim(prog, 500);
        write(PKEY, prog);
    }
    /* done：看到只剩最后一点（片尾字幕）就算看完，下次从头放 */
    function getProgress(it) {
        var p = prog[key(it)];
        if (!p) { return null; }
        return { t: p.t, d: p.d, at: p.at, done: p.d > 0 && p.d - p.t < Math.max(20, Math.min(180, p.d * 0.03)) };
    }
    function dropProgress(it) { delete prog[key(it)]; write(PKEY, prog); }
    /* 服务器上的播放记录（手机上看的）比本地新才用。两边的钟可能差一点，差 10 秒以内的当成同一次 */
    function mergeHistory(list) {
        var n = 0;
        list.forEach(function (h) {
            if (!h.item || h.t < 1) { return; }
            var p = prog[key(h.item)];
            if (p && h.at < p.at + 10000) { return; }
            prog[key(h.item)] = { t: h.t, d: h.d || (p && p.d) || h.item.duration || 0, at: h.at };
            n++;
        });
        if (n) { trim(prog, 500); write(PKEY, prog); }
        return n;
    }

    /* 每部片子的选择：{alt 清晰度, audio 音轨, sub 字幕, off 字幕时间, noAudio} */
    var RKEY = "pp.prefs.v1", prefs = read(RKEY, {});
    function getPrefs(it) { return prefs[key(it)] || {}; }
    function setPrefs(it, o) {
        var p = prefs[key(it)] || {};
        for (var k in o) { p[k] = o[k]; }
        p.at = Date.now();
        prefs[key(it)] = p;
        trim(prefs, 300);
        write(RKEY, prefs);
    }

    function one(k, d) { return { get: function () { return read(k, d); }, set: function (v) { write(k, v); } }; }
    var rate = one("pp.rate.v1", 1), fit = one("pp.fit.v1", "fit"), sort = one("pp.sort.v1", "auto"), last = one("pp.lastView.v1", null), who = one("pp.who.v1", null);

    var QKEY = "pp.searches.v1";
    function searches() { return read(QKEY, []); }
    function addSearch(q) { write(QKEY, [q].concat(searches().filter(function (x) { return x !== q; })).slice(0, 8)); }

    /* 退出登录：换了人不能还看得到上一个人的 */
    function wipe() {
        ["pp.progress.v1", "pp.prefs.v1", "pp.lastView.v1", "pp.who.v1", QKEY].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
        prog = {}; prefs = {};
        try { indexedDB.deleteDatabase("pp-head"); } catch (e) {}
    }

    /* ---------- 文件头缓存（IndexedDB）：MP4 的 moov、MKV 的头和 Cues、TS 的头。再打开同一部片子少跑几趟 ---------- */

    var dbp = null;
    function db() {
        if (!dbp) {
            dbp = new Promise(function (ok, no) {
                var r = indexedDB.open("pp-head", 1);
                r.onupgradeneeded = function () { r.result.createObjectStore("head"); };
                r.onsuccess = function () { ok(r.result); };
                r.onerror = function () { no(r.error); };
            });
        }
        return dbp;
    }
    function store(mode, fn) {
        return db().then(function (d) {
            return new Promise(function (ok, no) {
                var t = d.transaction("head", mode), out = fn(t.objectStore("head"));
                t.oncomplete = function () { ok(out instanceof IDBRequest ? out.result : out); };
                t.onerror = function () { no(t.error); };
            });
        });
    }
    function getHead(k) { return store("readonly", function (s) { return s.get(k); }).then(function (v) { return v || null; }).catch(function () { return null; }); }
    function putHead(k, m) {
        var v = m.mkv ? { mkv: m.mkv } : m.ts ? { ts: m.ts } : { start: m.start, bytes: m.bytes };
        v.at = Date.now();
        return store("readwrite", function (s) { s.put(v, k); }).then(function () {
            return Promise.all([store("readonly", function (s) { return s.getAll(); }), store("readonly", function (s) { return s.getAllKeys(); })]);
        }).then(function (r) {
            var order = r[1].map(function (k2, i) { return { k: k2, at: r[0][i].at || 0 }; }).sort(function (a, b) { return a.at - b.at; });
            if (order.length <= 16) { return; }
            return store("readwrite", function (s) { order.slice(0, order.length - 16).forEach(function (o) { s.delete(o.k); }); });
        }).catch(function () {});
    }

    return { key: key, setProgress: setProgress, getProgress: getProgress, dropProgress: dropProgress, mergeHistory: mergeHistory, getPrefs: getPrefs, setPrefs: setPrefs,
             rate: rate, fit: fit, sort: sort, last: last, who: who, searches: searches, addSearch: addSearch, wipe: wipe, getHead: getHead, putHead: putHead };
})();
