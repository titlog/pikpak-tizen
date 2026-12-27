/* deploy.sh 打包前写入、打包后改回空值：仓库里不存地址。 */
var REPORT_TO = "";
/* deploy.sh 在设了 PP_UPDATE_MANIFEST 时写入：开发构建去这里查更新。只有 REPORT_TO 非空的构建认它。 */
var UPDATE_MANIFEST = "";
/* 诊断日志传到哪：空着就用 diag.js 里的 ENDPOINT；"off" 不传；别的地址就传到那里。自测构建一律不传。 */
var DIAG_TO = "";
/* deploy.sh --probe 之类打包时写，跑 js/selftest.js 里对应的那一段。 */
var SELFTEST = "";
/* deploy.sh --walk 打包时写：局域网里假的 PikPak（test/lan.mjs）的地址，见 pikpak.js 的 FAKE。只有 REPORT_TO 非空的构建认它。 */
var PP_FAKE = "";
