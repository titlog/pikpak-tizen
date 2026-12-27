/* 老引擎缺的几样。排在所有脚本最前面。Tizen 5.0 = Chromium 63：没有 AbortController / AbortSignal（66 才有），
 * 那代连 EventTarget 构造器都没有，所以自己记监听。这里的 signal 只给我们自己的代码听（cdn.js 自己掐 XHR），没有交给 fetch 的。 */
(function () {
    "use strict";
    if (typeof AbortController !== "undefined") { return; }
    function Signal() { this.aborted = false; this.fns = []; }
    Signal.prototype.addEventListener = function (t, fn) { if (t === "abort" && this.fns.indexOf(fn) < 0) { this.fns.push(fn); } };
    Signal.prototype.removeEventListener = function (t, fn) { this.fns = this.fns.filter(function (f) { return f !== fn; }); };
    window.AbortSignal = Signal;
    window.AbortController = function () { this.signal = new Signal(); };
    window.AbortController.prototype.abort = function () {
        var s = this.signal;
        if (s.aborted) { return; }
        s.aborted = true;
        s.fns.slice().forEach(function (fn) { try { fn({ type: "abort", target: s }); } catch (e) { setTimeout(function () { throw e; }, 0); } });
    };
})();
