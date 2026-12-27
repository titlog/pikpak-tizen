#!/bin/zsh
# 检查 → 写入上报地址 → 签名 → 安装 → 启动。
# 电视、证书、签名档沿用 bilibili-tizen 的（~/.bilibili-tizen.conf、签名档 SamsungBili）：同一台电视、同一张分发证书。
#   zsh tools/deploy.sh
#   zsh tools/deploy.sh --walk     不用账号：电视上的应用连到这台电脑上假的 PikPak，用按键走一遍（js/selftest.js，约 6 分钟）。先开 node test/lan.mjs；
#                                  测完装回正常构建
#   zsh tools/deploy.sh --speed    电视几条连接、一份多大跑多快（对着 test/lan.mjs，1 分钟）
#   zsh tools/deploy.sh --probe    第一次在电视上要弄清的事：跨域、CDN 快慢、播放引擎和 AVPlay（js/selftest.js）。要先扫码登录；测完装回正常构建
# 先开收集器：node tools/collect.mjs | tee -a logs/app.log
set -e
SELFTEST=""
for a in "$@"; do
  case "$a" in
    --probe) SELFTEST="probe" ;;
    --walk) SELFTEST="walk" ;;
    --speed) SELFTEST="speed" ;;
    *) echo "不认识的参数 $a"; exit 1 ;;
  esac
done

ROOT="${0:A:h:h}"
APP="$ROOT/app"
APP_ID=$(sed -n 's/.*<tizen:application id="\([^"]*\)".*/\1/p' "$APP/config.xml")
[ -n "$APP_ID" ] || { echo "config.xml 里读不到应用 id"; exit 1; }
PORT="${PP_REPORT_PORT:-8095}"

export PATH="$HOME/tizen-studio/tools:$HOME/tizen-studio/tools/ide/bin:$PATH"
CONF="${BILI_TIZEN_CONF:-$HOME/.bilibili-tizen.conf}"
[ -f "$CONF" ] || { echo "没有 $CONF —— 先在 bilibili-tizen 里跑 zsh tools/setup.sh"; exit 1; }
source "$CONF"
PROFILE="${BILI_PROFILE:-SamsungBili}"
TV_IP="${BILI_TV_IP:?}"
TARGET="${BILI_TV_TARGET:?}"
TV="$TV_IP:26101"
tizen cli-config "profiles.path=$HOME/tizen-studio-data/profile/profiles.xml" >/dev/null
HOST_IP=$(ipconfig getifaddr "${BILI_NET_IF:-en0}")
[ -n "$HOST_IP" ] || { echo "拿不到 ${BILI_NET_IF:-en0} 的地址"; exit 1; }

echo "== checking =="
for f in "$APP"/js/*.js; do node --check "$f" >/dev/null || { echo "  syntax error in $f"; exit 1; }; done
for t in tools/syntax-verify.mjs test/i18n.mjs tools/update-verify.mjs tools/diag-verify.mjs test/cdn.mjs; do node "$ROOT/$t" >/dev/null || { node "$ROOT/$t"; echo "  refuse to deploy"; exit 1; }; done

echo "== report -> http://$HOST_IP:$PORT =="
CFG="$APP/js/config.js"
restore() {
  sed -i '' -E -e 's#^var REPORT_TO = "[^"]*";#var REPORT_TO = "";#' -e 's#^var UPDATE_MANIFEST = "[^"]*";#var UPDATE_MANIFEST = "";#' \
    -e 's#^var DIAG_TO = "[^"]*";#var DIAG_TO = "";#' -e 's#^var SELFTEST = "[^"]*";#var SELFTEST = "";#' \
    -e 's#^var PP_FAKE = "[^"]*";#var PP_FAKE = "";#' "$CFG"
}
trap restore EXIT
sed -i '' -E "s#^var REPORT_TO = \"[^\"]*\";#var REPORT_TO = \"http://$HOST_IP:$PORT\";#" "$CFG"
[ -n "$SELFTEST" ] && { sed -i '' -E "s#^var SELFTEST = \"[^\"]*\";#var SELFTEST = \"$SELFTEST\";#" "$CFG"; echo "  selftest=$SELFTEST"; }

if [ "$SELFTEST" = walk ] || [ "$SELFTEST" = speed ]; then
  FAKE="http://$HOST_IP:${PP_FAKE_PORT:-8094}"
  curl -sf -m 5 "$FAKE/knob" >/dev/null || { echo "$FAKE 没人答 —— 先开 node test/lan.mjs"; exit 1; }
  sed -i '' -E "s#^var PP_FAKE = \"[^\"]*\";#var PP_FAKE = \"$FAKE\";#" "$CFG"; echo "  fake PikPak=$FAKE"
fi
[ -n "$PP_UPDATE_MANIFEST" ] && { sed -i '' -E "s#^var UPDATE_MANIFEST = \"[^\"]*\";#var UPDATE_MANIFEST = \"$PP_UPDATE_MANIFEST\";#" "$CFG"; echo "  update manifest=$PP_UPDATE_MANIFEST"; }
# 从源码装的和发布包一样传诊断日志；这个项目自己的电脑上收集器什么都有，~/.pikpak-tizen.conf 里写着 PP_DIAG_TO=off
[ -f "$HOME/.pikpak-tizen.conf" ] && source "$HOME/.pikpak-tizen.conf"
[ "$SELFTEST" = walk ] && PP_DIAG_TO="$FAKE/v1/upload"
[ -n "$PP_DIAG_TO" ] && { sed -i '' -E "s#^var DIAG_TO = \"[^\"]*\";#var DIAG_TO = \"$PP_DIAG_TO\";#" "$CFG"; echo "  diag -> $PP_DIAG_TO"; }

echo "== packaging =="
cd "$APP"
rm -f ./*.wgt(N)
tizen package -t wgt -s "$PROFILE" -- . 2>&1 | grep -E "Package File Location|error" || true
restore
WGTS=(./*.wgt(N)); WGT=${WGTS[1]}
[ -n "$WGT" ] || { echo "packaging produced no wgt"; exit 1; }
echo "  built $WGT"

# sdb 的后台服务活不过一次命令：连接和安装必须在同一个脚本里。
echo "== connecting =="
for i in $(seq 1 6); do
  sdb connect "$TV" >/dev/null 2>&1 || true
  if sdb devices 2>/dev/null | grep -q "$TV_IP.*device"; then echo "  connected"; break; fi
  sleep 5
done
sdb devices | grep -q "$TV_IP" || { echo "TV not reachable at $TV_IP（醒着吗？开发者模式登记的还是这台电脑吗？）"; exit 1; }
# 设备列表里是 device，通道却可能早就卡死了（telegram-tizen 2026-10-02）：先试一下，不通就重启服务再连。
if ! perl -e 'alarm 15; exec @ARGV' sdb -s "$TV" shell echo ok >/dev/null 2>&1; then
  echo "  sdb 通道不通，重启 sdb 服务"
  sdb kill-server >/dev/null 2>&1 || true
  sdb connect "$TV" >/dev/null 2>&1 || true
fi

echo "== installing =="
perl -e 'alarm 240; exec @ARGV' tizen install -n "$(basename "$WGT")" -t "$TARGET" 2>&1 | grep -E "install completed|successfully|failed|error" \
  || { echo "  install produced no recognisable result"; exit 1; }

echo "== launching =="
tizen run -p "$APP_ID" -t "$TARGET" 2>&1 | grep -E "successfully|failed" || true
echo "== done =="
[ -z "$SELFTEST" ] || { echo; echo "!! 电视上现在是自测构建。看完结果装回正常构建： zsh tools/deploy.sh"; }
