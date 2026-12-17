#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 022
version=$(cat version.txt)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
asset=$(cat asset.txt)
case "$(cat platform.txt)" in
  darwin-arm64) arch=arm64; cpu=arm64 ;;
  darwin-x64) arch=x86_64; cpu=x64 ;;
  *) echo 'Invalid macOS platform.' >&2; exit 1 ;;
esac
[[ "$asset" == "Code2Api-DSH-$version-macOS-$cpu.pkg" && ! -e "$asset" ]]
[[ -x payload/node/bin/node && -f payload/app/desktop.mjs ]]
work=$(mktemp -d ./pkg-build.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
app="$work/root/Code2Api DSH.app"
id=top.kelelega.code2api.dsh
[[ -f Electron.app/Contents/Resources/app.asar ]]
ditto --norsrc --noextattr --noacl Electron.app "$app"
contents="$app/Contents"
name='Code2Api DSH'
plist="$contents/Info.plist"
lipo "$contents/MacOS/Electron" -verify_arch "$arch"
mv "$contents/MacOS/Electron" "$contents/MacOS/$name"
cp app.icns "$contents/Resources/electron.icns"
plutil -replace CFBundleIdentifier -string "$id" "$plist"
plutil -replace CFBundleName -string "$name" "$plist"
plutil -replace CFBundleDisplayName -string "$name" "$plist"
plutil -replace CFBundleExecutable -string "$name" "$plist"
plutil -replace CFBundleVersion -string "$version" "$plist"
plutil -replace CFBundleShortVersionString -string "$version" "$plist"
plutil -replace LSMinimumSystemVersion -string 13.5 "$plist"
plutil -lint "$plist"
# Electron resolves each helper via CFBundleName. Keep their bundle IDs distinct.
for helper in "$contents/Frameworks/Electron Helper"*.app; do
  original=$(basename "$helper" .app)
  renamed="$name${original#Electron}"
  helper_plist="$helper/Contents/Info.plist"
  case "$original" in
    *Renderer*) suffix=renderer ;;
    *GPU*) suffix=gpu ;;
    *Plugin*) suffix=plugin ;;
    *) suffix=main ;;
  esac
  mv "$helper/Contents/MacOS/$original" "$helper/Contents/MacOS/$renamed"
  plutil -replace CFBundleIdentifier -string "$id.helper.$suffix" "$helper_plist"
  plutil -replace CFBundleName -string "$renamed" "$helper_plist"
  plutil -replace CFBundleExecutable -string "$renamed" "$helper_plist"
  mv "$helper" "$contents/Frameworks/$renamed.app"
done
ditto --norsrc --noextattr --noacl payload "$contents/Resources/runtime"
chmod -R u+rwX,go+rX,go-w "$app"
# Ad-hoc local code integrity. Developer ID signing and notarization require a release identity.
sign() { codesign --force --sign - --timestamp=none "$1"; }
for library in "$contents/Frameworks/Electron Framework.framework"/{Helpers/*,Libraries/*.dylib}; do
  [[ -f "$library" ]] && sign "$library"
done
for nested in "$contents/Frameworks"/*.framework "$contents/Frameworks"/*.app; do sign "$nested"; done
sign "$app"
codesign --verify --deep --strict "$app"
cat > "$work/components.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><array><dict>
<key>RootRelativeBundlePath</key><string>Code2Api DSH.app</string>
<key>BundleIsRelocatable</key><false/>
<key>BundleIsVersionChecked</key><true/>
<key>BundleHasStrictIdentifier</key><true/>
<key>BundleOverwriteAction</key><string>upgrade</string>
</dict></array></plist>
PLIST
pkgbuild --root "$work/root" --identifier "$id" --version "$version" --ownership recommended \
  --install-location /Applications --component-plist "$work/components.plist" "$work/workbench.pkg"
cat > "$work/distribution.xml" <<XML
<installer-gui-script minSpecVersion="2">
  <title>Code2Api DSH $version</title>
  <options customize="never" require-scripts="false" hostArchitectures="$arch"/>
  <volume-check><allowed-os-versions><os-version min="13.5"/></allowed-os-versions></volume-check>
  <domains enable_anywhere="false" enable_currentUserHome="false" enable_localSystem="true"/>
  <choices-outline><line choice="app"/></choices-outline>
  <choice id="app" visible="false"><pkg-ref id="$id"/></choice>
  <pkg-ref id="$id" version="$version">workbench.pkg</pkg-ref>
</installer-gui-script>
XML
productbuild --distribution "$work/distribution.xml" --package-path "$work" "$work/product.pkg"
pkgutil --payload-files "$work/product.pkg" > "$work/manifest"
grep -Fq 'Code2Api DSH.app/Contents/MacOS/Code2Api DSH' "$work/manifest"
mv "$work/product.pkg" "$asset"
