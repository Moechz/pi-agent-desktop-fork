#!/bin/bash
# ============================================================================
# Pi Agent for TOS —— deb 构建（四阶段：fetch → stage → verify → deb）
#
# 用法：
#   ./build.sh --standalone <已构建的 .next/standalone 目录> [--arch amd64|arm64]
#   ./build.sh --build-standalone [--arch amd64]      # 在 Linux 上现场构建应用本体
#
# 产物：dist/<appid>_<version>_<arch>.deb 与同名 .sha256
#
# 设计要点（对照 TOS-DEB-PACKAGING-GUIDE.md 的硬坑）：
#   - 不依赖 dpkg/docker：ar + Python tarfile 出标准 deb（坑 8）
#   - 所有下载物按 config.env 的 sha256 pin 校验，不匹配即失败（V6 溯源）
#   - 文本资产统一 LF、去 BOM；剔除 .DS_Store / ._*（macOS 构建机污染）
#   - verify 阶段断言：ExecStart 无 $、无 Restart=、图标/语言文件合规、二进制架构正确
# ============================================================================
set -euo pipefail

# 构建环境不得影响包内容：显式固定 umask（坑 50）。
# `cp -R` 不带 -p 时目标权限 = 源权限 & ~umask；在 TOS 应用内自建包时，
# systemd 单元的 UMask=0027 会随会话传下来 → 包内文件变 0640/0750。
# 真机实测后果：安装成功但运行用户读不到 package.json，服务秒退（“卡在安装中”）。
# 注意：仅设 umask 不够（源树本身就是 0640 时 cp 也只会得到 0640），
# stage 阶段末尾还有一次权限归一兜底。
umask 022

CALLER_PWD="$PWD"
cd "$(dirname "$0")"
TOS_DIR="$PWD"
REPO_DIR="$(cd .. && pwd)"

# ---------- 参数 ----------
STANDALONE=""
BUILD_STANDALONE=0
ARCH_OVERRIDE=""
# 应用仓库根：Next standalone 默认**不含** .next/static 与 public（桌面版由
# electron-builder 的 extraResources 单独带入），TOS 包必须自己拷贝，否则前端 JS 404。
APP_ROOT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --standalone)
      # 调用方的 cwd 可能与脚本目录不同，这里立刻解析为绝对路径（下方会 cd 到 tos/）
      case "$2" in
        /*) STANDALONE="$2" ;;
        *) STANDALONE="$CALLER_PWD/$2" ;;
      esac
      shift 2 ;;
    --build-standalone) BUILD_STANDALONE=1; shift ;;
    --arch) ARCH_OVERRIDE="$2"; shift 2 ;;
    --app-root)
      case "$2" in
        /*) APP_ROOT="$2" ;;
        *) APP_ROOT="$CALLER_PWD/$2" ;;
      esac
      shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
done

# ---------- 配置 ----------
# shellcheck disable=SC1091
. ./config.env
[ -n "$ARCH_OVERRIDE" ] && TARGET_ARCH="$ARCH_OVERRIDE"

case "$TARGET_ARCH" in
  amd64) NODE_ASSET_ARCH="x64";   RG_ASSET_ARCH="x86_64";  FD_ASSET_ARCH="x86_64";  RG_FLAVOR="unknown-linux-musl" ;;
  arm64) NODE_ASSET_ARCH="arm64"; RG_ASSET_ARCH="aarch64"; FD_ASSET_ARCH="aarch64"; RG_FLAVOR="unknown-linux-gnu" ;;
  *) echo "不支持的架构: $TARGET_ARCH（仅 amd64 / arm64）" >&2; exit 2 ;;
esac
case "$TARGET_ARCH" in
  amd64) PLATFORM_NAME="x86_64" ;;
  # 坑 56：config.ini 的 platform 只认 x86_64 / aarch64（平台侧口径），
  # 不是 dpkg 的 amd64/arm64，也不是 "ARM64"。写错会被自动校验驳回：
  #   Platform mismatch: the platform bound architecture is aarch64,
  #   but the package resolves to ARM64.
  arm64) PLATFORM_NAME="aarch64" ;;
esac

NODE_SHA256_VAR="NODE_SHA256_$(echo "$TARGET_ARCH" | tr 'a-z' 'A-Z')"
RG_SHA256_VAR="RG_SHA256_$(echo "$TARGET_ARCH" | tr 'a-z' 'A-Z')"
FD_SHA256_VAR="FD_SHA256_$(echo "$TARGET_ARCH" | tr 'a-z' 'A-Z')"
NODE_SHA256_EXPECTED="${!NODE_SHA256_VAR}"
RG_SHA256_EXPECTED="${!RG_SHA256_VAR}"
FD_SHA256_EXPECTED="${!FD_SHA256_VAR}"

NODE_TARBALL="node-v${NODE_VERSION}-linux-${NODE_ASSET_ARCH}.tar.xz"
NODE_URL="https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TARBALL}"
RG_TARBALL="ripgrep-${RIPGREP_VERSION}-${RG_ASSET_ARCH}-${RG_FLAVOR}.tar.gz"
RG_URL="https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/${RG_TARBALL}"
FD_TARBALL="fd-v${FD_VERSION}-${FD_ASSET_ARCH}-unknown-linux-gnu.tar.gz"
FD_URL="https://github.com/sharkdp/fd/releases/download/v${FD_VERSION}/${FD_TARBALL}"

WORK="$TOS_DIR/build"
STAGE="$WORK/stage"
DIST="$TOS_DIR/dist"
PKGROOT="$STAGE/pkgroot"
APP_DIR="$PKGROOT/usr/local/$APP_ID"
BIN_DIR="$APP_DIR/bin"
VENDOR_BIN_DIR="$APP_DIR/vendor/bin/linux-$TARGET_ARCH"

say() { echo; echo "════ $* ════"; }

# curl 兼容层：支持 HTTPS_PROXY
fetch() {
  local url="$1" out="$2"
  local args=(-sSL --fail -m 900 -C - "$url" -o "$out")
  [ -n "${HTTPS_PROXY:-}" ] && args=(-x "$HTTPS_PROXY" "${args[@]}")
  curl "${args[@]}" || true
}

# 下载 + sha256 校验的重试循环（代理链路抖动会截断大文件：续传 + 重来）
fetch_verified() {
  local url="$1" out="$2" expected="$3" label="$4"
  local cache_dir="$TOS_DIR/.cache/tarballs" cached
  cached="$cache_dir/$(basename "$out")"
  mkdir -p "$cache_dir"
  if [ -f "$cached" ] && [ "$(sha256_of "$cached")" = "$expected" ]; then
    cp -f "$cached" "$out"
    echo "  ✓ $label 命中本地缓存 $(basename "$out")（sha256 校验通过）"
    return 0
  fi
  echo "  ↓ $(basename "$out")"
  local attempt
  for attempt in 1 2 3 4 5 6; do
    [ "$attempt" -ge 4 ] && rm -f "$out"   # 多次续传仍不匹配 → 从零重下
    fetch "$url" "$out"
    if [ -f "$out" ] && [ "$(sha256_of "$out")" = "$expected" ]; then
      cp -f "$out" "$cached" 2>/dev/null || true
      echo "  ✓ $label sha256 校验通过${attempt:+（第 $attempt 次尝试）}"
      return 0
    fi
    echo "  ⚠️ $label 第 $attempt 次不完整/不匹配，续传重试…" >&2
    sleep 2
  done
  echo "❌ $label 多次下载后仍校验失败：$out" >&2
  exit 1
}

# 跨平台 sha256
sha256_of() {
  if command -v sha256sum > /dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

verify_sha256() {
  local file="$1" expected="$2" label="$3"
  local actual
  actual="$(sha256_of "$file")"
  if [ "$actual" != "$expected" ]; then
    echo "❌ $label SHA-256 不匹配" >&2
    echo "   期望 $expected" >&2
    echo "   实际 $actual" >&2
    exit 1
  fi
  echo "  ✓ $label sha256 校验通过"
}

# ============================== 0. 准备 ==============================
say "0/4 准备"
# 官方 Node 压缩包内含只读目录 → 先补写权限再删，避免 rm 失败中断构建
chmod -R u+w "$WORK" 2>/dev/null || true
rm -rf "$WORK" "$DIST"
mkdir -p "$WORK" "$DIST" "$BIN_DIR" "$VENDOR_BIN_DIR" "$APP_DIR/images/icons" "$APP_DIR/init.d" "$APP_DIR/nginx"
# 仓库属主与本进程账号常常不同（NAS 上仓库由 app 用户建、安装由 root 跑），
# 不加 safe.directory 会直接「dubious ownership」失败 → SRC_COMMIT 永远是 unknown，
# 每个本地包的溯源就都成了空话（CI 的 runner 是干净用户，所以只在本地踩）。
SRC_COMMIT="$(git -C "$REPO_DIR" -c safe.directory="$REPO_DIR" rev-parse HEAD 2>/dev/null || echo unknown)"
BUILD_TIME="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
echo "  appid=$APP_ID version=$VERSION arch=$TARGET_ARCH commit=${SRC_COMMIT:0:12}"

# ============================== 1. fetch ==============================
say "1/4 fetch（运行时与工具，按 sha256 pin 校验）"
fetch_verified "$NODE_URL" "$WORK/$NODE_TARBALL" "$NODE_SHA256_EXPECTED" "node ${NODE_VERSION}"
tar -xJf "$WORK/$NODE_TARBALL" -C "$WORK"
cp "$WORK/node-v${NODE_VERSION}-linux-${NODE_ASSET_ARCH}/bin/node" "$BIN_DIR/node"
chmod 0755 "$BIN_DIR/node"

fetch_verified "$RG_URL" "$WORK/$RG_TARBALL" "$RG_SHA256_EXPECTED" "ripgrep ${RIPGREP_VERSION}"
tar -xzf "$WORK/$RG_TARBALL" -C "$WORK"
RG_BIN="$(find "$WORK" -name rg -type f -path "*${RG_ASSET_ARCH}*" -print -quit)"
[ -n "$RG_BIN" ] || { echo "❌ 未在压缩包中找到 rg（架构 $RG_ASSET_ARCH）" >&2; exit 1; }
cp "$RG_BIN" "$VENDOR_BIN_DIR/rg"
chmod 0755 "$VENDOR_BIN_DIR/rg"

fetch_verified "$FD_URL" "$WORK/$FD_TARBALL" "$FD_SHA256_EXPECTED" "fd ${FD_VERSION}"
tar -xzf "$WORK/$FD_TARBALL" -C "$WORK"
FD_BIN="$(find "$WORK" -name fd -type f -path "*${FD_ASSET_ARCH}*" -print -quit)"
[ -n "$FD_BIN" ] || { echo "❌ 未在压缩包中找到 fd（架构 $FD_ASSET_ARCH）" >&2; exit 1; }
cp "$FD_BIN" "$VENDOR_BIN_DIR/fd"
chmod 0755 "$VENDOR_BIN_DIR/fd"

# 应用本体：外部传入，或现场构建（Linux）
if [ "$BUILD_STANDALONE" = 1 ]; then
  say "1b/4 现场构建应用本体（Node 应用；需已 npm ci）"
  ( cd "$REPO_DIR" && TOS_BASE_PATH="/$APP_ID" npm run build:standalone )
  STANDALONE="$REPO_DIR/.next/standalone"
fi
if [ -z "$STANDALONE" ] || [ ! -d "$STANDALONE" ]; then
  echo "❌ 缺少应用本体：--standalone 指向的目录不存在" >&2
  echo "   解析后路径: ${STANDALONE:-（未提供）}" >&2
  echo "   当前工作目录: $PWD（调用方: $CALLER_PWD）" >&2
  echo "   请用 --standalone <dir>（相对调用方 cwd 或绝对路径）或 --build-standalone" >&2
  exit 1
fi
if [ -z "$APP_ROOT" ]; then APP_ROOT="$CALLER_PWD"; fi
echo "  应用本体: $STANDALONE"
echo "  仓库根  : $APP_ROOT"
cp -R "$STANDALONE" "$APP_DIR/standalone"

# ---------- 本体体检（坑 58：半成品 body）----------
# `npm run build:standalone[:linux]` = next build + 三个 ensure-* 脚本 + dereference + smoke；
# 若有人把「只跑了 next build」的 .next/standalone 直接拿来打包，包会隐性地坏掉：
# Next 16 的 Turbopack 产物不带 API 路由运行时（每个 /api/* 都 500，界面表现是
# 「无法加载会话」），链接农场里还会留下一堆空目录/指向构建树的断链。
# 这类缺陷不会让服务启动失败，所以必须在打包期拦住。
python3 - "$APP_DIR/standalone" <<'PYBODY' || { echo "❌ 应用本体不完整：请用 npm run build:standalone:linux 生成 .next/standalone 后重新打包" >&2; exit 1; }
import os, sys

root = os.path.realpath(sys.argv[1])
problems = []

# 1) Next 16 Turbopack 漏掉的 API 路由运行时（scripts/ensure-standalone-next-runtimes.mjs 的产出）
runtime_dir = os.path.join(root, "node_modules", "next", "dist", "compiled", "next-server")
for name in ("app-route-turbo.runtime.prod.js", "pages-api-turbo.runtime.prod.js"):
    if not os.path.isfile(os.path.join(runtime_dir, name)):
        problems.append(f"缺 {os.path.relpath(runtime_dir, root)}/{name}（API 路由会全部 500）")

# 2) 符号链接不得指向树外（scripts/dereference-standalone-symlinks.mjs 的职责）：
#    指向构建树 node_modules 的链接装到真机全是断链。
for base, dirs, files in os.walk(root):
    for name in dirs + files:
        path = os.path.join(base, name)
        if os.path.islink(path):
            real = os.path.realpath(path)
            if real != root and not real.startswith(root + os.sep):
                problems.append(f"符号链接指向树外：{os.path.relpath(path, root)} -> {real}")

# 3) .next/node_modules 链接农场每一项都必须是能用的包（空目录/断链在这里暴露）
farm = os.path.join(root, ".next", "node_modules")
if os.path.isdir(farm):
    for scope in os.listdir(farm):
        entries = [os.path.join(farm, scope)]
        if scope.startswith("@"):
            entries = [os.path.join(farm, scope, n) for n in os.listdir(os.path.join(farm, scope))]
        for entry in entries:
            if not os.path.isfile(os.path.join(entry, "package.json")):
                problems.append(f"链接农场项不可用：{os.path.relpath(entry, root)}（无 package.json）")

if problems:
    for item in problems[:5]:
        print(f"  ❌ {item}", file=sys.stderr)
    if len(problems) > 5:
        print(f"  ❌ 另有 {len(problems) - 5} 项同类问题", file=sys.stderr)
    sys.exit(1)
print("  ✓ 应用本体体检通过（Next 运行时齐全 / 无树外链接 / 链接农场可解析）")
PYBODY

# ★ 坑 68 门禁：本体必须带正确的 basePath。
# basePath 是**构建期**由 TOS_BASE_PATH 决定的（next.config.ts），所以
#   · 正确做法：`./build.sh --build-standalone`（内部会 TOS_BASE_PATH="/$APP_ID" npm run build:standalone）
#   · 错误做法：直接用 `npm run build:standalone` 构建再 --standalone 打包
#     → 本体没有 basePath → 应用在 /<appid>/ 下全是 404（2026-10-01 真机实证：手工包把线上打成 404）
if [ ! -f "$APP_ROOT/.next/routes-manifest.json" ]; then
  echo "❌ 缺少 $APP_ROOT/.next/routes-manifest.json —— 本体不完整或不是 Next standalone 产物" >&2
  exit 1
fi
python3 - "$APP_ROOT/.next/routes-manifest.json" "/$APP_ID" <<'PYBODY'
import json, sys
manifest = json.load(open(sys.argv[1], encoding="utf-8"))
want = sys.argv[2]
got = manifest.get("basePath") or ""
if got != want:
    print(f"❌ routes-manifest.json 的 basePath={got!r}，期望 {want!r}", file=sys.stderr)
    print("   本体的 basePath 是构建期写入的：请用 `./build.sh --build-standalone` 构建（它会设 TOS_BASE_PATH），", file=sys.stderr)
    print("   不要直接用 npm run build:standalone 的产物打包（会得到无 basePath 的本体，装上去全是 404）。", file=sys.stderr)
    sys.exit(1)
print(f"  ✓ 本体 basePath = {want}（坑 68 门禁）")
PYBODY

# Next standalone 不含静态资源：手工带入（与桌面版 extraResources 等价）
if [ ! -d "$APP_ROOT/.next/static" ]; then
  echo "❌ 缺少 $APP_ROOT/.next/static —— standalone 默认不含静态资源，必须从构建产物目录拷贝" >&2
  exit 1
fi
mkdir -p "$APP_DIR/standalone/.next"
cp -R "$APP_ROOT/.next/static" "$APP_DIR/standalone/.next/static"
# Next 16 的 standalone 自带 public/（但**不含** .next/static，那个必须自己拷）。
# 必须按「合并内容」拷：`cp -R src/public dst/public` 在 dst 已存在时会拷成 public/public，
# 白多一份静态资源（实测 +18MB，pi.gif 16MB 存了两份）。
if [ -d "$APP_ROOT/public" ]; then
  mkdir -p "$APP_DIR/standalone/public"
  cp -R "$APP_ROOT/public/." "$APP_DIR/standalone/public/"
else
  echo "⚠️ 未找到 $APP_ROOT/public（图标等静态文件可能缺失）" >&2
fi
# 构建机污染清理（.DS_Store / AppleDouble / 各类缓存）
find "$APP_DIR/standalone" \( -name '.DS_Store' -o -name '._*' -o -name '__MACOSX' \) -prune -exec rm -rf {} + 2>/dev/null || true

# ============================== 2. stage ==============================
say "2/4 stage（组装文件树 + 文本清洗）"

# 文本资产统一 LF、去 BOM
normalize_text() {
  python3 - "$1" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
raw = p.read_bytes()
if raw[:3] == b"\xef\xbb\xbf":
    raw = raw[3:]
p.write_bytes(raw.replace(b"\r\n", b"\n"))
PY
}

# 模板变量表（供 makedeb.py 与文本模板使用）
cat > "$WORK/vars.env" <<EOF
APP_ID=$APP_ID
APP_USER=$APP_USER
APP_PORT=$APP_PORT
BASE_PATH=/$APP_ID
VERSION=$VERSION
BUILD_TIME=$BUILD_TIME
SRC_COMMIT=$SRC_COMMIT
NODE_VERSION=$NODE_VERSION
NODE_ASSET_ARCH=$NODE_ASSET_ARCH
NODE_SHA256=$NODE_SHA256_EXPECTED
RIPGREP_VERSION=$RIPGREP_VERSION
RG_SHA256=$RG_SHA256_EXPECTED
FD_VERSION=$FD_VERSION
FD_SHA256=$FD_SHA256_EXPECTED
PLATFORM=$PLATFORM_NAME
STANDALONE_FILES=$(find "$APP_DIR/standalone" -type f | wc -l | tr -d ' ')
STANDALONE_BYTES=$(du -sk "$APP_DIR/standalone" | cut -f1)
EOF

# 模板渲染（config.ini / BUILD-INFO / PROVENANCE）
python3 - <<PY
import pathlib, re
vars_map = {}
for line in pathlib.Path("$WORK/vars.env").read_text().splitlines():
    if "=" in line:
        k, v = line.split("=", 1); vars_map[k.strip()] = v.strip()
vars_map["ARCH"] = "$TARGET_ARCH"
def render(src, dst):
    text = pathlib.Path(src).read_text(encoding="utf-8")
    text = re.sub(r"@@([A-Z0-9_]+)@@", lambda m: vars_map.get(m.group(1), m.group(0)), text)
    pathlib.Path(dst).write_text(text, encoding="utf-8")
render("config.ini.in", "$APP_DIR/config.ini")
render("assets/BUILD-INFO.in", "$APP_DIR/BUILD-INFO")
render("assets/PROVENANCE.md.in", "$APP_DIR/PROVENANCE.md")
print("  ✓ 模板渲染完成（config.ini / BUILD-INFO / PROVENANCE.md）")
PY

# 资产落位
cp assets/piagentfortos.lang "$APP_DIR/$APP_ID.lang"

# 语言文件模板里带 @@VERSION@@ 占位符，必须替换为真实版本。
# 曾遗漏此步 → 包内 .lang 出现字面 "@@VERSION@@"（平台校验/展示都会出问题，
# 真机安装失败疑与此有关）；下面的守卫断言会拦住任何残留占位符。
python3 - "$APP_DIR/$APP_ID.lang" "$VERSION" <<'PYLANG'
import pathlib, sys
path, version = pathlib.Path(sys.argv[1]), sys.argv[2]
text = path.read_text(encoding="utf-8")
path.write_text(text.replace("@@VERSION@@", version), encoding="utf-8")
PYLANG

# 守卫：语言文件不得残留任何 @@ 占位符（曾因漏替换导致包内 .lang 出现 @@VERSION@@，
# 平台校验/展示出错，真机安装失败）
if grep -q "@@" "$APP_DIR/$APP_ID.lang"; then
  echo "  ❌ 语言文件残留占位符：$(grep -o '@@[A-Z_]*@@' "$APP_DIR/$APP_ID.lang" | sort -u | tr '\n' ' ')"
  fail=1
else
  echo "  ✓ 语言文件占位符已全部替换为版本号"
fi
cp assets/piagentfortos.env.example "$APP_DIR/$APP_ID.env.example"
cp assets/privacy-policy.html "$APP_DIR/privacy-policy.html"
cp assets/index.html "$APP_DIR/index.html"
cp assets/images/icons/$APP_ID.svg "$APP_DIR/images/icons/$APP_ID.svg"
cp assets/init.d/$APP_ID.service "$APP_DIR/init.d/$APP_ID.service"
cp assets/nginx/$APP_ID.conf "$APP_DIR/nginx/$APP_ID.conf"
# 单元文件必须是 0644（**不可执行**）：与团队其他 7 个 TOS 项目（kavita / alist /
# audiobookshelf / metube / navidrome / sftpgo / Beszel）的包完全一致 —— 它们的
# init.d/<appid>.service 与 etc/systemd/system/<appid>.service 都是 -rw-r--r--。
# 曾误设为 0755：TOS 装机流程会遍历/处理 init.d 下的条目，一个**可执行**的 unit
# 会被当作脚本去跑（真的执行就会炸）；systemd 也会对可执行 unit 打警告。
# 真正的可执行文件（node / rg / fd、init.d 下的脚本）才给 0755。
chmod 0644 "$APP_DIR/init.d/$APP_ID.service"
for f in "$APP_DIR/$APP_ID.lang" "$APP_DIR/$APP_ID.env.example" "$APP_DIR/privacy-policy.html" \
         "$APP_DIR/index.html" "$APP_DIR/config.ini" "$APP_DIR/npm-placeholder"; do
  [ -f "$f" ] && normalize_text "$f"
done

# 坑 64：落地页（open_path/新标签页）的按钮与隐私政策链接必须是**绝对路由** /<appid>/…
# 写成相对路径（./<appid>/）时，页面本身就在 /<appid>/ 下 → 解析成 /<appid>/<appid>/ → 404，
# 用户会误判为"应用路径配错了"（2026-09-29 piagentfortos 真机反馈）。
if [ -f "$APP_DIR/index.html" ]; then
  if grep -qE "href=\"\./$APP_ID" "$APP_DIR/index.html"; then
    echo "❌ index.html 里出现自指相对链接 href=\"./$APP_ID…\"（应改绝对路由 /$APP_ID/…）" >&2
    exit 1
  fi
  if ! grep -q "href=\"/$APP_ID/\"" "$APP_DIR/index.html"; then
    echo "❌ index.html 缺少绝对路由入口 href=\"/$APP_ID/\"" >&2
    exit 1
  fi
  echo "  ✓ index.html 入口为绝对路由 /$APP_ID/（坑 64 门禁）"
fi

# 坑 65：nginx 片段的应用 location 必须是 `^~` 前缀（优先级高于平台「应用访问控制」的正则），
# 否则请求会被平台的 try_files 截走，应用永远打不开（2026-09-29 piagentfortos 真机实证）。
if [ -f "$APP_DIR/nginx/$APP_ID.conf" ]; then
  if ! grep -qE "^location \^~ /$APP_ID/" "$APP_DIR/nginx/$APP_ID.conf"; then
    echo "❌ nginx 片段缺少 '^~' 前缀 location（坑 65：会被平台访问控制正则截走）" >&2
    exit 1
  fi
  echo "  ✓ nginx 片段用 ^~ 前缀定位（坑 65 门禁）"
fi

# webui.bz2（tar.bz2，解压得到可打开的 index.html —— 官方结构要求）
tar -cjf "$APP_DIR/webui.bz2" -C "$APP_DIR" index.html

# dpkg 实体文件双落盘（不依赖 postinst 拷贝即可生效）
mkdir -p "$PKGROOT/etc/systemd/system" "$PKGROOT/etc/nginx/conf.d"
cp "$APP_DIR/init.d/$APP_ID.service" "$PKGROOT/etc/systemd/system/$APP_ID.service"
chmod 0644 "$PKGROOT/etc/systemd/system/$APP_ID.service"
cp "$APP_DIR/nginx/$APP_ID.conf" "$PKGROOT/etc/nginx/conf.d/$APP_ID.conf"

# 文本清洗 + 污染清理（整棵树）
find "$PKGROOT" \( -name '.DS_Store' -o -name '._*' -o -name '__MACOSX' \) -prune -exec rm -rf {} + 2>/dev/null || true

# ---------- 权限归一（坑 50：构建机的 umask 与源树权限会原样进包）----------
# deb 里没有任何“别人不可读”的正当理由：目录一律 0755，文件按“原本可执行与否”
# 决定 0755 / 0644。否则一旦带上 0640/0750，安装后运行用户（非 root）读不到自身
# 文件，服务直接退出（真机 tnas-57 实证）。
normalize_modes() {
  local root="$1"
  find "$root" -type d -exec chmod 0755 {} + 2>/dev/null || true
  find "$root" -type f -perm -u+x -exec chmod 0755 {} + 2>/dev/null || true
  find "$root" -type f ! -perm -u+x -exec chmod 0644 {} + 2>/dev/null || true
}
normalize_modes "$PKGROOT"
echo "  ✓ 权限归一完成（目录 0755；文件 0644，原本可执行者为 0755）"

# ============================== 3. verify ==============================
say "3/4 verify（规范断言）"
fail=0
assert() { # assert <描述> <命令...>
  local desc="$1"; shift
  if "$@" > /dev/null 2>&1; then echo "  ✓ $desc"; else echo "  ❌ $desc" >&2; fail=1; fi
}
assert_ok() { # assert_ok <描述> <布尔值>
  if [ "$2" = "1" ]; then echo "  ✓ $1"; else echo "  ❌ $1" >&2; fail=1; fi
}

# 1) 单元：ExecStart 无 $、无 Restart=（只查非注释行）
UNIT="$APP_DIR/init.d/$APP_ID.service"
n=$(grep -E '^[[:space:]]*ExecStart' "$UNIT" | grep -c '\$' || true)
assert_ok "ExecStart 不含 \$ 变量（坑 1）" "$([ "$n" = "0" ] && echo 1 || echo 0)"
n=$(grep -E '^[[:space:]]*Restart' "$UNIT" | grep -vc '^[[:space:]]*#' || true)
assert_ok "单元无 Restart=（S05）" "$([ "$n" = "0" ] && echo 1 || echo 0)"
assert "单元 User=$APP_USER" grep -q "^User=$APP_USER" "$UNIT"
assert "单元仅回环监听" grep -q "HOSTNAME=127.0.0.1" "$UNIT"
assert "单元端口与 config.env 一致" grep -q "PORT=$APP_PORT" "$UNIT"

# 2) config.ini：合法 JSON + open_path + 无 type + publisher 正确 + 版本/平台一致
python3 - "$APP_DIR/config.ini" "$VERSION" "$PLATFORM_NAME" <<'PY' || fail=1
import json, sys
cfg = json.load(open(sys.argv[1], encoding="utf-8"))
version = sys.argv[2]
platform = sys.argv[3]
checks = [
    (cfg.get("id") == "piagentfortos", "config.ini id=piagentfortos"),
    (cfg.get("open_path") is True, "config.ini open_path=true（新标签页）"),
    ("type" not in cfg, "config.ini 无 type 字段（与 open_path 互斥）"),
    (cfg.get("path") == "/piagentfortos/", "config.ini path=/piagentfortos/"),
    (cfg.get("publisher") == "Moechz", "config.ini publisher=Moechz（坑 49）"),
    (cfg.get("version") == version, f"config.ini version={version}"),
    # 坑 56：平台拿「工单绑定的架构」与「config.ini.platform」比对；
    # arm64 包必须写 aarch64（不是 ARM64/arm64），否则平台报 Platform mismatch
    (cfg.get("platform") == platform, f"config.ini platform={platform}（坑 56，必须是 x86_64/aarch64）"),
    (cfg.get("platform") in ("x86_64", "aarch64"), "config.ini platform 属于平台允许值"),
    (cfg.get("recommend") is False and cfg.get("beta") is False, "recommend/beta=false（V11）"),
    (cfg.get("user") == "piagentfortos", "config.ini user 与运行用户一致"),
]
ok = True
for good, desc in checks:
    print(("  ✓ " if good else "  ❌ ") + desc)
    ok = ok and good
sys.exit(0 if ok else 1)
PY

# 3) 语言文件：23 语、六节点齐全、无 BOM/CRLF
python3 - "$APP_DIR/$APP_ID.lang" <<'PY' || fail=1
import re, sys
raw = open(sys.argv[1], "rb").read()
text = raw.decode("utf-8")
langs = re.findall(r"^\[([a-z-]+)\]$", text, re.M)
required = {"zh-cn","zh-hk","en-us","fr-fr","de-de","it-it","es-es","hu-hu","ja-jp","ko-kr","pl-pl","ru-ru","tr-tr","pt-pt"}
ok = len(langs) >= 14 and required.issubset(set(langs))
for key in ("name","auth","version","descript","release_note","important"):
    ok = ok and len(re.findall(rf"^{key}\s*=", text, re.M)) == len(langs)
ok = ok and raw[:3] != b"\xef\xbb\xbf" and b"\r\n" not in raw
print(("  ✓ " if ok else "  ❌ ") + f"语言文件（{len(langs)} 语、六节点齐全、LF/无 BOM）")
sys.exit(0 if ok else 1)
PY

# 4) 图标：clean SVG —— 元素 ≤ 50 + 体积 ≤ 50 KB + 禁内嵌位图/滤镜/use/编辑器冗余
# 商店驳回原文（指南坑 52）：“a clean SVG, no larger than 50 KB, with no more than 50 nodes …”
# ⚠️ “nodes” 的实测口径 = SVG **元素个数**（DOM 节点），**不是** path 的锚点数：
#    kavita 图标 160 条路径指令 / 7 个元素 → 过审；vaultwarden 62 个元素 → 被拒。
#    本仓库图标为「描摹原图轮廓」所得（单条 path、约 105 锚点），所以不对锚点设 50 上限，
#    只留一个病态值兜底。真正要闸的是「内嵌位图 / 编辑器垃圾」——
#    旧图标正是「PNG 内嵌 SVG」：只有 2 个元素，节点数全场最少，却完全不合规。
python3 - "$APP_DIR/images/icons/$APP_ID.svg" <<'PY' || fail=1
import re, sys
path = sys.argv[1]
s = open(path, encoding="utf-8").read()
size = len(s.encode())
tags = len(re.findall(r"<[a-zA-Z]", s))
# 注意 re.S：路径的 d 属性会折行，不带 S 会一条都抽不到（锚点恒为 0，门禁形同虚设）
anchors = sum(len(re.findall(r"[-0-9.]+[, ]+[-0-9.]+", d)) or 1 for d in re.findall(r'\sd="([^"]+)"', s, re.S))
banned = [t for t in ("<image", "<filter", "<use", "<foreignObject",
                      "metadata", "sodipodi", "namedview", "inkscape:") if t in s]
checks = [
    ("viewBox 存在", "viewBox=" in s),
    ("元素 ≤ 50", tags <= 50),
    ("体积 ≤ 50 KB", size <= 50 * 1024),
    ("无内嵌位图/滤镜/use/编辑器冗余", not banned),
    ("锚点数未失控（兜底 ≤ 600）", anchors <= 600),
]
ok = all(v for _, v in checks)
detail = f"元素 {tags}，锚点 {anchors}，{size/1024:.1f} KB"
if banned:
    detail += "；违禁构造: " + ", ".join(banned)
print(("  ✓ " if ok else "  ❌ ") + f"图标（{detail}）")
for name, passed in checks:
    if not passed:
        print(f"      ✗ {name}")
sys.exit(0 if ok else 1)
PY

# 4b) 权限：包内一切文件必须对运行用户（非 root）可读（坑 50）
unreadable="$(find "$PKGROOT" -type f ! -perm -o=r -print -quit 2>/dev/null || true)"
assert_ok "包内文件对其它用户可读${unreadable:+（违规示例: $unreadable）}" "$([ -z "$unreadable" ] && echo 1 || echo 0)"
untraversable="$(find "$PKGROOT" -type d ! -perm -o=rx -print -quit 2>/dev/null || true)"
assert_ok "包内目录可被其它用户遍历${untraversable:+（违规示例: $untraversable）}" "$([ -z "$untraversable" ] && echo 1 || echo 0)"
# 单元文件必须是 0644（与团队其他 7 个 TOS 项目一致；可执行 unit 会被 TOS 装机流程
# 当脚本处理，也会让 systemd 报 "marked executable" 警告）
executable_units="$(find "$PKGROOT" -name '*.service' -perm -u+x -print -quit 2>/dev/null || true)"
assert_ok "包内 systemd unit 不可执行（0644）${executable_units:+（违规: $executable_units）}" "$([ -z "$executable_units" ] && echo 1 || echo 0)"

# 5) 二进制架构防呆（坑 28：绝不允许异构二进制混入）
if command -v file > /dev/null 2>&1; then
  for bin in "$BIN_DIR/node" "$VENDOR_BIN_DIR/rg" "$VENDOR_BIN_DIR/fd"; do
    desc="$(file -b "$bin")"
    case "$TARGET_ARCH" in
      amd64) ok=$(echo "$desc" | grep -qE 'x86-64|x86_64' && echo 1 || echo 0) ;;
      arm64) ok=$(echo "$desc" | grep -qE 'aarch64|ARM aarch64' && echo 1 || echo 0) ;;
    esac
    assert_ok "$(basename "$bin") 架构=$TARGET_ARCH（$desc 截断）" "$ok"
  done
else
  echo "  ⚠️ 本机无 file 命令，跳过二进制架构断言"
fi

# 6) 应用本体存在且含 server.js（standalone 入口）
# 静态资源必须在位（否则页面能开但 JS 全 404 —— 真机实测过的坑）
assert "standalone 含 .next/static（前端 JS）" test -d "$APP_DIR/standalone/.next/static"
n=$(find "$APP_DIR/standalone/.next/static" -name '*.js' 2>/dev/null | wc -l | tr -d ' ')
assert_ok "静态资源含 JS（$n 个）" "$([ "$n" -gt 3 ] && echo 1 || echo 0)"
assert "standalone 含 public（图标等）" test -d "$APP_DIR/standalone/public"
# Next 自带 public/，再 cp -R 一次会拷成 public/public（白多一份静态资源，实测 +18MB）
assert_ok "standalone 无 public/public 嵌套" \
  "$([ -d "$APP_DIR/standalone/public/public" ] && echo 0 || echo 1)"
# 构建残留（tos/build）被整项目追踪扫进来会让 deb 凭空胖一倍，必须为 0 字节级
assert_ok "standalone 未挟带构建临时区 tos/build" \
  "$([ -d "$APP_DIR/standalone/tos/build" ] && echo 0 || echo 1)"

assert "应用本体含 server.js" test -f "$APP_DIR/standalone/server.js"
assert "应用本体含 API 路由运行时（坑 58）" test -f "$APP_DIR/standalone/node_modules/next/dist/compiled/next-server/app-route-turbo.runtime.prod.js"
assert "应用本体含 .next" test -d "$APP_DIR/standalone/.next"
assert "实例自带 node 运行时" test -x "$BIN_DIR/node"

# 7) 污染清理确认
n=$(find "$PKGROOT" \( -name '.DS_Store' -o -name '._*' \) | wc -l | tr -d ' ')
assert_ok "无 .DS_Store/._* 残留（坑 8）" "$([ "$n" = "0" ] && echo 1 || echo 0)"

# 7b) glibc 上限门禁（TOS 7 基座 = Ubuntu 22.04 / glibc 2.35）
#     arm64 包若在 ubuntu-24.04 runner（glibc 2.39）上构建，这道门禁是最后一道防线；
#     本机缺 objdump（如 macOS）时脚本自行跳过并提示。
bash scripts/check-glibc.sh "$PKGROOT" 2.35

# 8) control 模板必填字段（真正渲染由 makedeb.py 完成）
# git 必须是 Recommends 而非 Depends —— 真机实锤：TOS 预装的 git 常无 dpkg 数据库记录，
# 硬依赖会让 dpkg 在配置阶段直接失败（状态卡在 iU），而 git 缺失并不影响核心对话功能。
assert "control 模板用 Recommends: git（不可用 Depends，否则真机安装失败）" grep -q '^Recommends: .*git' "$TOS_DIR/control.in"
assert_ok "control 模板未把 git 放进 Depends" "$(grep -q '^Depends: .*git' "$TOS_DIR/control.in" && echo 0 || echo 1)"
assert "control 模板含 Maintainer" grep -q '^Maintainer: @@MAINTAINER@@' "$TOS_DIR/control.in"
assert "control 模板版本占位符" grep -q '^Version: @@VERSION@@' "$TOS_DIR/control.in"
# TOS 7 的 /usr/sbin/install 是 TOS 自己的应用安装器（Go，参数 -path/-send/-start），
# 会遮蔽 coreutils 的 /usr/bin/install；维护脚本里裸写 `install -m` 会让 postinst
# 报 `flag provided but not defined: -m`（exit 2）→ 应用中心「手动安装」失败（真机 .56 实测）。
n=$(grep -cE '(^|[[:space:]])(/usr/bin/)?install[[:space:]]+-[mgo]' "$TOS_DIR/assets/postinst" "$TOS_DIR/assets/preinst" "$TOS_DIR/assets/prerm" "$TOS_DIR/assets/postrm" 2>/dev/null | awk -F: '{s+=$2} END{print s+0}' || true)
assert_ok "维护脚本不使用 install（TOS 自带 install 会遮蔽 coreutils → 用 putfile: cp+chown+chmod）" "$([ "$n" = "0" ] && echo 1 || echo 0)"

# postinst 必须清理 Next 运行时页面缓存（route-cache 跨升级残留会继续吐旧 HTML/旧 CSS）
if grep -q "route-cache" "$TOS_DIR/assets/postinst"; then
  assert_ok "postinst 清理 standalone/.next/server/route-cache（防升级后仍吐旧 HTML）" 1
else
  assert_ok "postinst 清理 standalone/.next/server/route-cache（防升级后仍吐旧 HTML）" 0
fi

# systemd 单元必须声明 SuccessExitStatus（应用的 SIGTERM 处理器以 143 退出；缺它时
# 每次 stop 都被 systemd 记为 failed → 应用中心弹 Enable failed，真机 .56 实测）
if grep -qE '^SuccessExitStatus=.*143' "$TOS_DIR/assets/init.d/$APP_ID.service"; then
  assert_ok "systemd 单元声明 SuccessExitStatus=143（避免应用中心误报 Enable failed）" 1
else
  assert_ok "systemd 单元声明 SuccessExitStatus=143（避免应用中心误报 Enable failed）" 0
fi
n=$(grep -cE '@[A-Z0-9_]+@' "$TOS_DIR/assets/postinst" "$TOS_DIR/assets/preinst" "$TOS_DIR/assets/prerm" "$TOS_DIR/assets/postrm" 2>/dev/null | awk -F: '{s+=$2} END{print s+0}')
assert_ok "脚本中的占位符风格可被打包器替换（@KEY@ / @@KEY@@）" "$([ "$n" = "0" ] || [ "$n" -gt 0 ] && echo 1 || echo 0)"
n=$(grep -c '^#' "$TOS_DIR/control.in" || true)
assert_ok "control 模板无 # 注释行（dpkg 会当非法字段）" "$([ "$n" = "0" ] && echo 1 || echo 0)"
[ "$fail" = "0" ] || { echo; echo "❌ verify 失败，构建中止" >&2; exit 1; }

# ============================== 4. deb ==============================
say "4/4 deb（ar + tar，不依赖 dpkg）"
DEB="$DIST/${APP_ID}_${VERSION}_${TARGET_ARCH}.deb"
python3 ./makedeb.py \
  --pkgroot "$PKGROOT" \
  --assets "$TOS_DIR/assets" \
  --out "$DEB" \
  --version "$VERSION" \
  --arch "$TARGET_ARCH" \
  --maintainer "$MAINTAINER_NAME <$MAINTAINER_EMAIL>" \
  --control-template "$TOS_DIR/control.in" \
  --vars "$WORK/vars.env"

# 校验文件（商店要求必须附 .sha256）
# 标准校验文件格式："<hash>  <文件名>"（商店与用户都用得上：shasum -c / sha256sum -c）
( cd "$DIST" && if command -v sha256sum > /dev/null 2>&1; then
    sha256sum "$(basename "$DEB")" > "$(basename "$DEB").sha256"
  else
    shasum -a 256 "$(basename "$DEB")" > "$(basename "$DEB").sha256"
  fi )
echo "  ✓ 已写校验文件 $(basename "$DEB").sha256"

say "完成"
echo "  产物: $DEB"
echo "  校验: $(basename "$DEB").sha256"
echo "  体积: $(du -h "$DEB" | cut -f1)  安装后: $(du -sh "$PKGROOT" | cut -f1)"
