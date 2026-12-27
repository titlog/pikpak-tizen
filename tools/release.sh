#!/bin/zsh
# 给陌生人的 .wgt：zsh tools/release.sh → dist/pikpak-tizen-<版本>.wgt
#
# 照搬 telegram-tizen 的 release.sh。不是部署：不碰电视，装的人（Apps2Samsung，或者自己的 tizen 签名档）会用他那台电视的三星证书
# 重新签。所以要紧的是包里有什么、不能有什么：
#
#   - 没有上报地址，没有测试用的假 PikPak 地址。deploy.sh 把这台电脑的局域网地址写进 config.js；带着它的包会让每台电视往别人网里的一台电脑报日志。
#   - 没有个人证书。SamsungBili 签名档的证书里有账号邮箱、真名和客厅那台电视的 DUID，签进去就在 signature1.xml /
#     author-signature.xml 里公开了。用几个兄弟项目发布包同一个一次性签名档（BiliRelease，作者 CN=bilibili-tizen）
#     和 Tizen SDK 自带的分发证书，签完读回检查。
#   - 只有提交了的东西。app/ 取自 `git archive HEAD`。
set -e

ROOT="${0:A:h:h}"
cd "$ROOT"

export PATH="$HOME/tizen-studio/tools:$HOME/tizen-studio/tools/ide/bin:$PATH"

PROFILES="$HOME/tizen-studio-data/profile/profiles.xml"
PROFILE="BiliRelease"
AUTHOR_NAME="bilibili-tizen"
AUTHOR_P12="$HOME/tizen-studio-data/keystore/author/bilibili-tizen-release.p12"
PW_FILE="$HOME/.bilibili-tizen-release-password"

VERSION=$(python3 -I -c '
import re, sys
s = open(sys.argv[1]).read()
m = re.search(r"<widget\b[^>]*?\bversion=\"([^\"]+)\"", s, re.S)
print(m.group(1) if m else "")
' app/config.xml)
[ -n "$VERSION" ] || { echo "config.xml 里读不到 <widget version>"; exit 1; }
OUT="$ROOT/dist/pikpak-tizen-$VERSION.wgt"

echo "== release $VERSION =="

# 包取自 HEAD：没提交的改动不会进去，看起来就像「修好了却没发出去」。
if [ -n "$(git status --porcelain -- app)" ]; then
  echo "  app/ 有未提交的改动 —— 发布包取自 HEAD，这些改动不会进去。先提交或还原："
  git status --short -- app | sed 's/^/    /'
  exit 1
fi

# 提交了的源码必须已经是公开的样子。deploy.sh 每次打完包都改回去，但中途崩掉的一次会留下地址，那段时间里的提交就带着它。
for v in REPORT_TO UPDATE_MANIFEST DIAG_TO SELFTEST PP_FAKE; do
  git show HEAD:app/js/config.js | grep -q "^var $v = \"\";" || { echo "  HEAD 的 config.js 里 $v 不是空的 —— 拒绝发布"; exit 1; }
done
# 没有接收地址，这一版要带回来的诊断日志就无处可去。
git show HEAD:app/js/diag.js | grep -q '^    var ENDPOINT = "https://[^"]*";' \
  || { echo "  HEAD 的 diag.js 里 ENDPOINT 不是 https 地址 —— 拒绝发布"; exit 1; }

echo "== checking =="
for f in app/js/*.js; do node --check "$f" >/dev/null || { echo "  syntax error in $f"; exit 1; }; done
for t in tools/syntax-verify.mjs test/i18n.mjs tools/update-verify.mjs tools/diag-verify.mjs test/cdn.mjs test/live.mjs; do
  node "$t" >/dev/null || { node "$t" | grep '✗'; echo "  refuse to release（$t）"; exit 1; }
done
# 整个应用在桌面上走一遍（约 2 分钟）。SKIP_UI=1 跳过：刚跑过、什么都没改的时候
[ -n "$SKIP_UI" ] || { node test/ui.mjs > logs/release-ui.log 2>&1 || { grep '✗' logs/release-ui.log; echo "  refuse to release（test/ui.mjs）"; exit 1; }; }

echo "== signing profile =="
if [ ! -f "$PW_FILE" ]; then
  (umask 077; openssl rand -hex 16 > "$PW_FILE")
  echo "  generated $PW_FILE"
fi
PW=$(cat "$PW_FILE")
if [ ! -f "$AUTHOR_P12" ]; then
  # 只写名字：没有邮箱、组织、地点。这里填的东西会印在每一个发布包里。
  tizen certificate -a "$AUTHOR_NAME" -p "$PW" -n "$AUTHOR_NAME" \
    -f "${AUTHOR_P12:t:r}" >/dev/null
  [ -f "$AUTHOR_P12" ] || { echo "  tizen certificate did not produce $AUTHOR_P12"; exit 1; }
  echo "  author certificate created"
fi
if ! grep -q "profile name=\"$PROFILE\"" "$PROFILES" 2>/dev/null; then
  # 不加 -A（当前签名档保持开发者自己设的）、不加 -d（用 SDK 自带的分发证书，装的时候反正会被换掉）。见 bilibili-tizen 的 release.sh。
  tizen security-profiles add -n "$PROFILE" -a "$AUTHOR_P12" -p "$PW" >/dev/null
  echo "  profile $PROFILE created"
else
  echo "  profile $PROFILE already present"
fi
tizen cli-config "profiles.path=$PROFILES" >/dev/null

echo "== staging =="
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
git archive HEAD app | tar -x -C "$STAGE"
echo "== packaging =="
tizen package -t wgt -s "$PROFILE" -- "$STAGE/app" 2>&1 | grep -E "Package File Location|error" || true
WGTS=("$STAGE"/app/*.wgt(N))
[ -n "${WGTS[1]}" ] || { echo "  packaging produced no wgt"; exit 1; }
mkdir -p "$ROOT/dist"
mv "${WGTS[1]}" "$OUT"

# 读回实际写进去的东西，不信上面的步骤。
echo "== verifying package =="
git ls-files app | sed 's|^app/||' > "$STAGE/expected.txt"
python3 -I - "$OUT" "$STAGE/expected.txt" "$AUTHOR_NAME" <<'PY'
import base64, re, subprocess, sys, zipfile

wgt, expected_path, author_name = sys.argv[1:4]
z = zipfile.ZipFile(wgt)
names = set(z.namelist())
problems = []

# 正好是提交了的文件 + 两个签名，多一个就是混进来的。
expected = set(open(expected_path).read().split("\n")) - {""}
signatures = {"author-signature.xml", "signature1.xml"}
for n in sorted(names - expected - signatures):
    if not n.endswith("/"):
        problems.append("unexpected file in package: " + n)
for n in sorted(expected - names):
    problems.append("missing from package: " + n)
for n in sorted(signatures - names):
    problems.append("package is not signed: no " + n)

cfg = z.read("js/config.js").decode("utf-8")
for v in ("REPORT_TO", "UPDATE_MANIFEST", "DIAG_TO", "SELFTEST", "PP_FAKE"):
    if not re.search(r'^var %s = "";$' % v, cfg, re.M):
        problems.append("config.js: %s is not empty" % v)
# 局域网地址不许出现在任何一个文件里（不止 config.js）。
for n in names:
    if re.search(rb"(?<![\d.])(?:192\.168|10\.\d+)\.\d+\.\d+", z.read(n)):
        problems.append("a LAN address appears in " + n)

def certs(xml):
    for b64 in re.findall(r"<X509Certificate>\s*(.*?)\s*</X509Certificate>", xml, re.S):
        der = base64.b64decode(re.sub(r"\s", "", b64))
        out = subprocess.run(
            ["openssl", "x509", "-inform", "DER", "-noout", "-subject", "-issuer", "-ext", "subjectAltName"],
            input=der, capture_output=True).stdout.decode()
        yield out

for sig in sorted(signatures & names):
    for i, text in enumerate(certs(z.read(sig).decode("utf-8"))):
        subject = re.search(r"^subject=(.*)$", text, re.M)
        subject = subject.group(1).strip() if subject else "?"
        print("  %s #%d %s" % (sig, i, subject))
        # 三星签发的证书是按人发的：写着账号、绑着一台电视的 DUID，哪一张都不该进公开的包。
        if "Samsung" in text or "deviceid=" in text or "emailAddress" in text:
            problems.append("%s carries a personal certificate: %s" % (sig, subject))
    if sig == "author-signature.xml":
        leaf = next(certs(z.read(sig).decode("utf-8")), "")
        if not re.search(r"^subject=\s*CN\s*=\s*%s\s*$" % re.escape(author_name), leaf, re.M):
            problems.append("author certificate is not the release one (CN=%s)" % author_name)

if problems:
    for p in problems:
        print("  !! " + p)
    sys.exit(1)
print("  %d files, REPORT_TO / UPDATE_MANIFEST / DIAG_TO / SELFTEST / PP_FAKE empty, no LAN address, no personal certificate" % len(names - signatures))
PY

echo "== done =="
echo "  $OUT"
echo "  $(wc -c < "$OUT" | tr -d ' ') bytes  sha256 $(shasum -a 256 "$OUT" | cut -d' ' -f1)"
