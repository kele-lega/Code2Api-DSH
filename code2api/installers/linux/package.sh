#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 022
version=$(cat version.txt)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
asset=$(cat asset.txt)
# The x64 speech binding additionally requires GLIBC_2.32 and GLIBCXX_3.4.29.
case "$(cat platform.txt)" in
  linux-x64) arch=amd64; libc=2.32; libstd=11 ;;
  linux-arm64) arch=arm64; libc=2.28; libstd=6 ;;
  *) echo 'Invalid Debian platform.' >&2; exit 1 ;;
esac
[[ "$asset" == "Code2Api-DSH-$version-Linux-$arch.deb" && ! -e "$asset" ]]
[[ -x payload/node/bin/node && -f payload/app/desktop.mjs && -x payload/code2api-desktop && -f payload/resources/app.asar ]]
work=$(mktemp -d ./deb-build.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
root="$work/root"
mkdir -p "$root/DEBIAN" "$root/opt"
cp -a payload "$root/opt/code2api-dsh"
chmod -R u+rwX,go+rX,go-w "$root/opt"
# Chromium's setuid sandbox is used on systems that restrict unprivileged user namespaces.
chmod 4755 "$root/opt/code2api-dsh/chrome-sandbox"
install -Dm755 code2api-dsh "$root/usr/bin/code2api-dsh"
install -Dm644 code2api-dsh.desktop "$root/usr/share/applications/code2api-dsh.desktop"
install -Dm644 code2api-dsh.png "$root/usr/share/icons/hicolor/256x256/apps/code2api-dsh.png"
install -Dm644 payload/app/LICENSE "$root/usr/share/doc/code2api-dsh/copyright"
if command -v desktop-file-validate >/dev/null; then desktop-file-validate code2api-dsh.desktop; fi
size=$(du -ks --apparent-size "$root/opt" | cut -f1)
cat > "$root/DEBIAN/control" <<CONTROL
Package: code2api-dsh
Version: $version
Architecture: $arch
Section: devel
Priority: optional
Maintainer: kele-lega <176725912+kele-lega@users.noreply.github.com>
Homepage: https://github.com/kele-lega/Code2Api-DSH
Installed-Size: $((size + 40))
Depends: libc6 (>= $libc), libstdc++6 (>= $libstd), libsecret-1-0, libdbus-1-3, xdg-utils, dbus-user-session | dbus-x11, libgtk-3-0 | libgtk-3-0t64, libnss3, libxss1, libxtst6, libatspi2.0-0 | libatspi2.0-0t64, libasound2 | libasound2t64, libgbm1, libx11-xcb1, libdrm2, libxkbcommon0, libxshmfence1, libgl1, libegl1
Recommends: gnome-keyring | keepassxc, git, bubblewrap, fonts-noto-cjk
Description: Code2Api DSH local programming workbench
 AI coding assistant based on DeepSeek Harness with account sign-in,
 multiple model providers and a standalone desktop window.
 Includes its own Node.js runtime. Requires a desktop Secret Service.
CONTROL
# Root ownership is simulated by dpkg-deb. Building does not require sudo.
dpkg-deb --build --root-owner-group -Zxz -z5 "$root" "$work/app.deb"
test "$(dpkg-deb --field "$work/app.deb" Architecture)" = "$arch"
test "$(dpkg-deb --field "$work/app.deb" Version)" = "$version"
mv "$work/app.deb" "$asset"
