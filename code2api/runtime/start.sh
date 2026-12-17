#!/usr/bin/env bash
set -euo pipefail
umask 077
base="$(cd "$(dirname "$0")" && pwd)"
cd "$base"
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) target=darwin-arm64; digest=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  Darwin-x86_64) target=darwin-x64; digest=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  Linux-aarch64|Linux-arm64) target=linux-arm64; digest=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
  Linux-x86_64) target=linux-x64; digest=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
  *) echo '此安装包支持 macOS、Linux 的 x64 和 ARM64。Windows 请使用 start.cmd。'; exit 1 ;;
esac
version=v24.24.0
runtime="${XDG_DATA_HOME:-$HOME/.local/share}/code2api-dsh/node-$version-$target"
archive="$base/node-$version-$target.tar.gz"
if [[ -f "$base/platform.txt" && "$(cat "$base/platform.txt")" != "$target" ]]; then
  echo "当前系统需要 $target，请下载与系统匹配的版本或通用版。"
  exit 1
fi
if [ ! -x "$runtime/bin/node" ]; then
  for util in tar mktemp; do
    command -v "$util" >/dev/null || { echo "缺少 $util，请先安装后重试。"; exit 1; }
  done
  mkdir -p "$(dirname "$runtime")"
  temp="$(mktemp -d "$(dirname "$runtime")/download.XXXXXXXX")"
  trap 'rm -rf "$temp"' EXIT
  if [[ ! -f "$archive" ]]; then
    command -v curl >/dev/null || { echo '下载运行环境需要 curl。'; exit 1; }
    echo '正在下载 Node.js，首次启动需要联网。'
    archive="$temp/node.tgz"
    curl --proto '=https' --proto-redir '=https' -fSL --retry 2 "https://nodejs.org/dist/$version/node-$version-$target.tar.gz" -o "$archive"
  fi
  echo '正在校验 Node.js。'
  if command -v shasum >/dev/null; then
    actual="$(shasum -a 256 < "$archive")"
  else
    actual="$(sha256sum < "$archive")"
  fi
  if [[ "${actual%% *}" != "$digest" ]]; then
    echo 'Node.js 校验失败，已停止安装。请从发布页重新下载安装包。'
    exit 1
  fi
  mkdir "$temp/node"
  tar -xzf "$archive" -C "$temp/node" --strip-components=1
  mv "$temp/node" "$runtime"
  rm -rf "$temp"
  trap - EXIT
fi
export PATH="$runtime/bin:$PATH"
node -v || { echo '无法运行 Node.js。Linux 需要兼容 glibc 的桌面系统。'; exit 1; }
if ! node ready.mjs; then
  echo '正在安装已锁定版本的依赖，请保持网络连接。'
  npm ci --no-audit --no-fund --fetch-retries=2
  node ready.mjs --record
fi
if ! command -v git >/dev/null; then echo '未检测到 Git，版本管理功能可能受限。'; fi
if [[ "$target" == linux-* ]] && [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]; then
  echo 'Linux 需要已解锁的 Secret Service 和用户会话总线。'
fi
mkdir -p "$HOME/Code2Api Projects"
cd "$HOME/Code2Api Projects"
echo '启动 Code2Api DSH。保持此窗口开启，按 Ctrl+C 停止服务。'
exec node "$base/start.mjs" "$@"
