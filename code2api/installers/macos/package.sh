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
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
swiftc -O -target "$arch-apple-macos13.5" -framework AppKit Launcher.swift -o "$app/Contents/MacOS/Code2ApiDSH"
cp app.icns "$app/Contents/Resources/"
ditto --norsrc --noextattr --noacl payload "$app/Contents/Resources/runtime"
chmod -R u+rwX,go+rX,go-w "$app"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$id</string>
<key>CFBundleName</key><string>Code2Api DSH</string>
<key>CFBundleDisplayName</key><string>Code2Api DSH</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleExecutable</key><string>Code2ApiDSH</string>
<key>CFBundleIconFile</key><string>app.icns</string>
<key>LSMinimumSystemVersion</key><string>13.5</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
# Local code integrity only. This is not an Apple Developer ID signature.
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"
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
grep -Fq 'Code2Api DSH.app/Contents/MacOS/Code2ApiDSH' "$work/manifest"
mv "$work/product.pkg" "$asset"
