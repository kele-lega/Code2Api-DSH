#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 022
version=$(cat version.txt)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
asset=$(cat asset.txt)
case "$(tr -d '\r' < platform.txt)" in
  win-arm64) arch=arm64 ;;
  win-x64) arch=x64 ;;
  *) echo 'Invalid Windows platform.' >&2; exit 1 ;;
esac
[[ "$asset" == "Code2Api-DSH-$version-Windows-$arch.exe" && ! -e "$asset" ]]
[[ -f payload/node/node.exe && -f payload/app/desktop.mjs && -f payload/app/node_modules/.bin/pnpm.cmd ]]
work=$(mktemp -d ./nsis-build.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
[[ -f payload/Code2ApiDSH.exe && -f payload/resources/app.asar ]]
size=$(du -ks payload | cut -f1)
# Allow for both separators and the temporary directory (up to 11 characters).
longest=$(LC_ALL=C find payload -type f -printf '%P\n' | LC_ALL=C awk 'length > n {n=length} END {print n}')
max_root=$((259 - 13 - longest))
[[ "$max_root" -gt 3 ]]
makensis -V2 "-DMAX_ROOT=$max_root" "-DARCH=$arch" "-DVERSION=$version" "-DWORK=$work" "-DINSTALLED_SIZE=$size" setup.nsi
test -s "$work/Code2ApiPackage.exe"
mv "$work/Code2ApiPackage.exe" "$asset"
