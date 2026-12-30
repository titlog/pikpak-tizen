# 三星电视上的 PikPak

**[English](README.md) · 中文**

三星 Tizen 电视上的非官方 PikPak 客户端：手机扫码登录，用遥控器翻自己的网盘，点开就放。边下边播，几个 GB 的片子也是几秒就出画面，
想跳到哪就跳到哪。电视直接连 PikPak，不经过别的服务器，登录只存在电视上。

平常的用法：手机上把磁力链接丢进 PikPak，下好了在电视上点开。不用投屏，手机该干嘛干嘛。看到哪和 PikPak 是同一份记录：手机上看一半，
电视上接着看，反过来也行。

> **和 PikPak、三星都没有关系。** 个人项目，MIT 协议。
> 兄弟项目：[telegram-tizen](https://github.com/titlog/telegram-tizen)、[bilibili-tizen](https://github.com/titlog/bilibili-tizen)、
> [douyin-tizen](https://github.com/titlog/douyin-tizen)。

![全部文件](docs/screenshots/01-files.jpg)

*全部文件：文件夹和视频，一排三个；看过的带进度条。*

| | |
|---|---|
| ![左边的菜单](docs/screenshots/02-menu-bar.jpg) | ![播放](docs/screenshots/03-player.jpg) |
| 按左键打开菜单：继续观看、最近添加、全部文件、星标、云下载、搜索 | 1080p 的 MKV，中文字幕是同一个文件夹里的 `.srt`（GBK 编码） |
| ![按住确认的菜单](docs/screenshots/04-options.jpg) | ![云下载](docs/screenshots/05-cloud.jpg) |
| 播放时按住确认：清晰度、字幕、音轨、速度、画面 | 云下载的进度；第一格可以添加磁力链接 |

> 截图里的账号、文件名、大小和日期是编的（`test/readme-shots.mjs` 换掉了 PikPak），播放的是从片子里截的一段。片子是 Blender 的开源电影，
> © Blender Foundation / Blender Studio，CC BY 2.5–4.0：[Sintel](https://durian.blender.org/)、Big Buck Bunny、Tears of Steel、Spring、
> Sprite Fright、Charge、Elephants Dream、Coffee Run、Caminandes 3。各片的协议见 `test/readme-shots.mjs`。

## 能做的

- **扫码登录**：码打开的是 PikPak 自己的确认页，电视上不用输密码。
- **继续观看**就是 PikPak 的播放记录，和手机上看到的是同一份；**最近添加**是云下载、上传刚带进来的东西。
- **全部文件**像文件管理器一样进文件夹：最外层新的在前，文件夹里按名字排（设置里能改）。只列文件夹和视频，种子里夹带的 `.txt`、`.url` 不列。
- **云下载**：PikPak 正在下的看得到进度，开着会自己刷新。电视上也能粘贴磁力链接或网址，不过手机上添加更方便。
- **放原画**：MP4、MKV、WebM、MPEG-TS；H.264、HEVC（含 10 位）、VP9、AV1；AAC、AC-3、E-AC-3、MP3、Opus。
- **原画电视放不了，就换 PikPak 转码的**：AVI、WMV、RMVB、FLV 这些格式，还有只有 DTS、TrueHD 声音的片子（三星电视解不了）。也可以自己选低一档的
  清晰度；老是卡的时候会提示换哪一档。
- **几条连接一起取**：PikPak 的服务器离很多地方都远，一条连接跑不快。每部片子最多用六条连接同时取、按顺序拼好，哪台服务器不出声就换一台。
- **字幕**从三个地方找：片子里带的（MKV 的 SRT、ASS、PGS 图形字幕，MP4 的 mov_text）、同一个文件夹里的 `.srt` / `.ass` / `.vtt`、PikPak 云端的。
  文件按名字或集数配对，UTF-8、UTF-16、GBK、Big5 自动认。对白不是界面语言时自动打开，时间对不上可以每 0.5 秒一格地调。
- 按住确认的菜单里还有**音轨**、**播放速度**（0.5 到 2 倍）、**画面**（原样、放大铺满、拉伸）。清晰度、音轨、字幕按片子记着。
- **一集接一集**：放完有 8 秒倒计时，接着放下一集。认得 `S01E03`、`EP03`、`[03]`、`剧名 - 03`、`03.mp4`、`第3集` 这些写法。
- **搜索**：按名字找整个网盘。
- **在文件上按住确认**：加星标、从头放、删除（进 PikPak 的回收站，能恢复）。
- **自动更新**：新版本在后台下载、验过签名，下次打开就是新的。
- **诊断日志**：出了问题时把查原因要用的信息传给开发者，认得出你的一概不传：没有文件名、没有账号、没有链接。设置里能关。报错的画面和设置页有一个码，
  扫了就是开好的 GitHub issue，电视编号已经填上，和日志对得上。

## 遥控器

| 在哪 | 按键 | 做什么 |
|---|---|---|
| 网格 | 方向键、确认 | 移动，打开或播放 |
| 网格 | 第一列按左 | 打开左边的菜单 |
| 网格 | **按住确认** | 加星标、从头放、删除、排序 |
| 网格 | 频道 + / − | 一次跳四排 |
| 网格 | 返回 | 上一层；在最外层按两下退出 |
| 播放 | 确认，或播放/暂停键 | 暂停、接着放 |
| 播放 | **按住确认** | 菜单：清晰度、字幕、字幕时间、音轨、速度、画面、下一集 |
| 播放 | 左 / 右 | 退 / 进 15 秒；按住越走越快，最多一下 5 分钟 |
| 播放 | 上 / 下，或快进快退键 | 进 / 退 1 分钟；按住最多一下 15 分钟 |
| 播放 | 频道 + | 下一集 |
| 播放 | 返回 | 回列表（看到哪记着） |

停手 0.7 秒之后才真的跳，所以可以连按几下，只下一次。

## 我的电视能用吗

| | |
|---|---|
| **开发用的** | 三星 2023 年 65 寸 **CU7090**，固件 Tizen 9.0（Chromium 120） |
| **最低** | Tizen 5.0（大约 2019 年以后的型号）；更老的电视打开时会直接说 |
| **你的型号** | 能用不能用，都欢迎开个 issue 说一声型号和固件版本（设置 → 支持 → 关于此电视） |

PikPak 不是每个地区都能用。你的网络上打不开它的 App 或网站的话，这个也连不上。

## 安装

三星的商店不收第三方客户端，所以要旁加载。**只用装一次**，之后和别的应用一样从电视上打开，新版本自己更新。

**先在电视上**打开开发者模式：在「应用」界面用遥控器输入 `12345`，打开开关，Host PC IP 填你用来安装的电脑或手机的地址，然后**拔电源重启电视**。
还要一个三星账号（免费）：第一次安装时要登录，给这台电视签一张证书。

### 装发布包

1. 装好 [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/releases)（Windows、macOS、Linux、Android 都有），打开。
2. 选你的电视，或者填它的 IP。
3. 在它的应用列表（社区目录）里找到 **PikPak**，安装。
4. 电视上打开 PikPak，用手机相机扫码。

社区目录每天从这里同步一次最新的发布包。想装目录还没同步到的新版本，或者某个指定版本：到
[Releases](https://github.com/titlog/pikpak-tizen/releases/latest) 下载 `pikpak-tizen-<版本>.wgt`，第 3 步改选自定义 `.wgt`，选这个文件。

**只有 iPhone？** Apps2Samsung 没有 iOS 版，借台电脑装一次就行，之后用不着了。

### 从源码装

要 macOS、Node 和 [Tizen Studio](https://developer.tizen.org/development/tizen-studio/download) 的命令行工具。电视的设置和三星证书与
[bilibili-tizen](https://github.com/titlog/bilibili-tizen) 共用：照它的[从源码安装](https://github.com/titlog/bilibili-tizen#从源码装)做一次，
到跑完 `zsh tools/setup.sh` 为止。然后：

```bash
git clone https://github.com/titlog/pikpak-tizen.git && cd pikpak-tizen
(cd tools && npm install)
zsh tools/deploy.sh          # 检查、签名、安装、启动
```

> **两种装法别换着用。** 签名的证书不一样，电视不让一个覆盖另一个。要换就先在电视上删掉应用，登录也会跟着清掉。

## 账号和隐私

- 登录存在电视上，只发给 PikPak。设置里「退出登录」会把它和看过什么的记录一起删掉。
- 应用读你的网盘和播放记录。只有你要它改的时候才改：加星标、删除、添加链接。看到哪会报给 PikPak，和官方 App 一样。
- 拿着遥控器的人都能在这台电视上打开你的网盘。
- 从源码装的和发布包一样会传诊断日志。设置里能关；或者在 `~/.pikpak-tizen.conf` 里写一行 `PP_DIAG_TO=off`，这台电脑打的包就什么都不传。

## 调试和测试

```bash
node tools/collect.mjs       # 终端 1：在 8095 端口收电视的日志
zsh tools/deploy.sh          # 终端 2
```

改代码不需要 PikPak 账号：`test/fake.mjs` 是一个假的 PikPak，连同它的服务器，能造出链接过期、连接被掐断、服务器不出声、离得远这些情况。

| | |
|---|---|
| `test/ui.mjs` | 整个应用在 Chromium 里对着假的 PikPak 走一遍，用按键驱动，带截图（`ONLY=play` 只跑一段） |
| `test/cdn.mjs` | 几条连接一起取的那一层：逐字节核对，各种线路 |
| `test/live.mjs` | 登录码和请求签名对着真的 PikPak 核对，不用账号 |
| `test/lan.mjs` + `deploy.sh --walk` | 同样的走查在真电视上跑，走家里的网络 |
| `test/i18n.mjs` | 界面上每句话都有英文 |
| `tools/update-verify.mjs`、`tools/diag-verify.mjs` | 自动更新；诊断日志里能有什么 |
| `test/readme-shots.mjs` | 重拍上面的截图（`UILANG=en` 拍英文的） |

测试要 Playwright 和 ffmpeg。结论和排查方法在 [`CLAUDE.md`](CLAUDE.md)。

## 目录

```
app/js/app.js       界面和遥控器：登录、网格、播放、菜单、字幕、下一集
app/js/pikpak.js    PikPak 接口：扫码登录、续期、列目录、播放地址、播放记录、云下载
app/js/cdn.js       几条连接一起取一个文件；链接过期、服务器不出声
app/js/player.js    播放引擎（Media Source）；mp4.js、mkv.js、ts.js、frag.js 拆各种容器
app/js/subs.js      字幕：文件、片子里的文字、PGS、画到屏幕上
app/js/store.js     电视记得的：看到哪、每部片子的选择
app/js/boot.js      这次跑哪份代码：安装包里的，还是验过签名的新版本
app/js/update.js    自动更新：检查、下载、验签名
app/js/diag.js      诊断日志：去掉身份的一圈
tools/              部署、发布包、自动更新、日志收集
test/               桌面测试和假的 PikPak
update/             自动更新的签名清单和更新包
```

## 致谢

PikPak 没有公开的接口文档。这里知道的来自 [rclone](https://github.com/rclone/rclone) 的 PikPak 后端，和
[pikpak-kotlin](https://github.com/NihilDigit/pikpak-kotlin) 以及它带日期的实测 wiki，都是 MIT 协议。点子来自 telegram-tizen 的
[一个 issue](https://github.com/titlog/telegram-tizen/issues/13)。

## 协议

MIT。PikPak 是其所有者的商标，本项目与其无关。
