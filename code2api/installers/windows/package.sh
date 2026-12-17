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
makensis -V2 "-DARCH=$arch" "-DVERSION=$version" "-DWORK=$work" "-DINSTALLED_SIZE=$size" setup.nsi
test -s "$work/Code2ApiPackage.exe"
mv "$work/Code2ApiPackage.exe" "$asset"
