# 三星电视（Tizen）上的 PikPak 客户端

来由：telegram-tizen 的 issue #13（2026-12-25）—— 手机上把磁力丢进 PikPak，想在电视上直接点开看，不用投屏。

平台结论（设备、证书、部署、日志通道、MSE、CSP 的坑）看 `../tizen-tv-notes/README.zh-CN.md` 和 `../telegram-tizen/CLAUDE.md`，
这里不重复，只记 PikPak 自己的事。**只放结论和指针，不记流水账。**

```
app/js/app.js      界面和遥控器：扫码登录、左边一栏、网格、播放浮层、按住确认的菜单、字幕、下一集
app/js/pikpak.js   PikPak 接口：设备码登录、续期、验证令牌、列目录、播放地址、播放记录、云下载、云端字幕
app/js/cdn.js      CDN → 播放引擎的数据源：几条连接并发取、按顺序拼、过期重取地址、换主机
app/js/store.js    本地记录（看到哪、每部片子的选择）和文件头缓存（IndexedDB）
app/js/player.js   播放引擎（MSE），连同 mp4.js mkv.js ts.js frag.js subs.js 从 telegram-tizen 1.4.3 搬来，注释里的日期和电视编号是那边的
app/js/boot.js     这次跑哪份代码：安装包的，还是验过签名的更新包。公钥在这里，它和 config.js 永远不随更新下发；**新脚本加进它的 SCRIPTS**
app/js/update.js   查新版本、下载、验签名、存进 localStorage；醒来时换上
app/js/diag.js     诊断日志：每行去掉身份记进一圈，出事或手动时上传；接收端和几个兄弟项目共用（../bilibili-tizen/server）
app/js/i18n.js     中文 / 英文，中文原句当键
app/js/compat.js   Chromium 63（Tizen 5.0）缺的 AbortController
app/js/selftest.js 电视上的自测，deploy.sh --walk / --speed / --probe 才跑
test/fake.mjs      假的 PikPak（接口 + CDN），能造签名过期、掐线、主机不出声、限速
test/lan.mjs       同一个假 PikPak 开成局域网服务，电视上的应用连过来；按「往返 160ms、单连接 1.2MB/s」拖慢（RTT= RATE=）
test/desk.mjs      电视自测的脚本先在桌面上跑一遍
test/ui.mjs        桌面上走一遍整个应用（含自动更新从头到尾）；ONLY=<段> 只跑一段，LOG=1 看应用日志，截图在 logs/ui-*.png
test/cdn.mjs       数据源对着造出来的线路逐字节核对；test/live.mjs 不登录，对着真的 PikPak 核对登录码和签名
```

## 每次要用的

```bash
node test/ui.mjs                               # 改了界面、接口、数据源、引擎之后；测试片见下
node test/i18n.mjs                             # 改了界面上的字之后（deploy.sh 也卡着）
node tools/collect.mjs | tee -a logs/app.log   # 收集器 :8095，先开
zsh tools/deploy.sh                            # 检查、签名、装、启动；电视和证书的配置用 ~/.bilibili-tizen.conf
node test/lan.mjs & zsh tools/deploy.sh --walk # 不用账号的电视走查（约 3 分钟，56 步，2026-12-27 全过）；测完装回正常构建
zsh tools/deploy.sh --probe                    # 真账号：真 CDN 多快、原画和转码、AVPlay；要扫码登录；测完装回正常构建
```

- 测试片不进仓库：`test/media/tg` 是指到 `../telegram-tizen/test/media` 的链接，其余几个用 ffmpeg 从那里的 `a_h264_fast.mp4` 截、转（H.264 High、250 帧一个关键帧的 TS 就是 PikPak 转码档的样子）。
- **电视待机时装得上、启动得了，应用一秒后就被挂起**，日志断在开头。先看 `curl http://<电视>:8001/api/v2/` 的 `PowerState`。
- 测试构建不能留在电视上。提交信息用英文、不带 Claude 落款，用户说了才提交。
- 日志里不许出现令牌、登录码、签名地址、磁力；文件名和搜索词包 `Diag.priv()`。`test/ui.mjs` 卡着前三样。

## PikPak 的规矩

出处：rclone 的 pikpak 后端、NihilDigit/pikpak-kotlin 和它的 wiki（都是 MIT）。Piko 是 AGPL，**只看不抄**。
下面标「实测」的是我们自己量的，其余是那边写的。

- **登录走设备码**（RFC 8628）：`user…/v1/auth/device/code` 要码，手机打开 `mypikpak.com/drive/qr-login?…&user_code=…` 确认，电视轮询 `/v1/auth/token`。
  码 300 秒有效、2 秒问一次（实测）；没确认回 4050。身份用安卓客户端那组，设备码只有它走得通，而且不占「第三方应用」那 25% 流量。
- 续期令牌**用一次换一个**，续完马上存。真死了的回答（4126 / invalid_grant / 401）才回扫码页；断网、限流、5xx 留着登录；别的 4xx 连着三次也回扫码页。
- **续期不带 `client_secret`**（2026-12-29）：UA 是浏览器又带着它，一律 403 `permission_denied`。1.0.0 带了，登录约两小时后什么都放不了（NGMD-3MT4）。
- 设备号跟着登录走：要码、续期、验证令牌都用同一个。
- 接口回 `error_code 9` + `captcha_…`：按「方法:路径」要一个验证令牌（`captcha_sign` = 盐一轮轮 MD5），重发一次。9 也用在别的错误上，要看 `error` 是不是 captcha 开头。
- 四个根域名（mypikpak.com / .net、pikpak.me、pikpakdrive.com）是同一套服务，连不上就换。
- **没有按名字搜的接口**：取 `parent_id=*` 整个名单自己找。
- 播放记录在 `/drive/v1/events`（`TYPE_PLAY`），一个文件一条，和手机上同一份；5 秒以内的第二次上报会被丢掉。
- 播放地址约 24 小时有效，过期 CDN 回 403 空包。原画有两份（会员那份快得多），转码档是 MPEG-TS（H.264 + AAC）。

## CDN 和播放

- 接口和 CDN 都**不发 CORS 头**：widget 里 XHR 和 fetch 都读得到，CDN 的 403 也读得到状态码（2026-12-27 电视实测）。桌面测试要 `--disable-web-security`。
- 从荷兰过去往返约 160ms、TLS 握手约 0.35 秒（开发机实测），一条连接快不了 —— 所以 `cdn.js` 并发取，整部片子一共不超过 6 条（引擎有时两路一起读，各算各的会超）。
  CDN 只说 HTTP/1.1（实测），浏览器对一台主机最多 6 条；一个签名地址服务器最多让开 8 条，多了回 503。
- **并发的 Range 请求要带 `Cache-Control: no-cache`**（2026-12-27）：浏览器的 HTTP 缓存对同一个地址加锁，不带的话几条请求一个一个排队，
  6 条等于 1 条，首字节平均 1 秒全是在排队。桌面 Chrome 上 24 份 256KB：不带 3.7 秒、带了 0.6 秒；`no-store` 这个请求头不管用，`fetch` 的
  `cache: "no-store"` 管用。起先看服务器那头「同时最多 2 条」，以为是三星电视限制了连接数、想摊到四个根域名上绕 ——
  桌面 Chrome 上也是 2 条，才知道不是电视的事。`test/cdn.mjs` 卡着这个头。
- 电视上量的（2026-12-27，`--speed`，往返 160ms、单连接 1.2MB/s）：1 条 0.81 MB/s，6 条 × 256KB 3.8，6 条 × 1MB 6.05；4K 10 位 HEVC（16 Mbps）1.5–2.4 秒出画面、
  连放不丢帧。
- 一份多大自己试（`cdn.js` 的 tuner）：256KB 起，更大的确实更快才放大，最大 1MB。有的机器一个请求超过 256KB 就压到几十 KB/s（wiki 11-10）。
- `dl-z01a-*` 的地址换到同族别的主机照样能取；**`dl-a10b-*` 不能换**，回 206 但是空的。
- 放哪一份：上次选的 → 原画 → 引擎拆不了的容器（avi、wmv、rmvb…）、解不了的编码、只有 DTS / TrueHD 声音的，改放最大的转码档。

- `finish()` 认准是哪一部（2026-12-27）：上一部刚取完就换片，以前会把下一部的 MediaSource 结束掉。telegram-tizen 同一天也改了。

## 看到哪

本地每 5 秒记一次（`Store`，按内容编号 gcid，删了再存也认得），报给 PikPak 每 30 秒一次，暂停、退出时补一次。**太近的那次等够 6 秒再报**：
暂停完马上退出，最后那个位置以前被服务器一声不响地丢了（电视走查抓到的）。

## 发版

1. 改 `app/config.xml` 的版本号和 `app/js/boot.js` 的 `PACKAGED_FALLBACK`（要一致），提交（英文，末尾带「; x.y.z」）。
2. `node tools/update-release.mjs`，`git add update && git commit -m "Update bundle x.y.z" && git tag vx.y.z && git push origin master vx.y.z`
   —— tag 要一起推：清单从 master 取，更新包从 tag 取。
3. `zsh tools/release.sh` 出 `dist/pikpak-tizen-x.y.z.wgt`（先跑全部检查和桌面走查，签完读回核对），`gh release create`，说明先英文、`---`、再中文、最后 sha256。
4. 清 jsDelivr 的缓存，看三个更新地址是不是都到了新版本。
- 不用管 Apps2Samsung 的社区目录（2026-12-27 收进去了，README 里推荐的装法）：它每天按 `releases/latest` 自己取新的 wgt，按 `pikpak-tizen-.*[.]wgt$` 挑资产，所以 wgt 要一直叫 `pikpak-tizen-<版本>.wgt`。
- 签名的私钥和口令在 `~/.pikpak-tizen-update-key.pem`、`~/.pikpak-tizen-update-password`，**不进仓库**；丢了，装着的电视就再也收不到更新。
- 发布包不能用 `SamsungBili` 签（证书里有账号邮箱、真名、DUID），`release.sh` 用一次性的作者证书并读回核对。

## 还没弄清的

- 真账号：真 CDN 从电视上取有多快、签名地址里的限速参数、转码档齐不齐、云端字幕的内容（`--probe`）。
