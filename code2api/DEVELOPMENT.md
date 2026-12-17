# Developing Code2Api DSH

See [the Chinese development guide](DEVELOPMENT.zh.md) for the API contract, privacy boundaries and upgrade checklist. The extension targets DeepSeek Harness 0.3.0-rc.3. Native Web, CLI and desktop launch commands remain available.

## Local build

Use Node.js 24.24.0 and pnpm 11.28.5. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm run build:code2api
pnpm run code2api
```

Set `CODE2API_HOME` for a separate test profile. Set `CODE2API_PORT=0` to let the OS allocate a loopback port. Launching with `--no-open` prints a private browser entry URL. Keep it out of logs.

## Integration boundaries

- `start.mjs` mounts the additional Cordis plugins from `web.patch.yml`. The panel uses the existing Web login, checks the caller's origin and host, and keeps the browser separate from the persistent credentials.
- `src/manager.ts` serializes changes to the signed-in member, pool and providers. `src/hub.ts` uses the documented member login, 2FA and rotating refresh session. Personal model keys are scoped to the signed-in member, installation and pool.
- `src/providers.ts` discovers catalogs and registers independent pi-ai profiles. Fetch verifies the final destination before attaching the key. Credentials from the shell and other providers are excluded. Use SSE for these profiles. A transport that bypasses Fetch would bypass that check.
- `src/vault.ts` and `src/credentials.ts` protect separate channel and native settings files with keys backed by the platform credential store. Check the two small extension points in llm-pi-ai and credentials-local whenever you update upstream.
- Configure the system prompt, tools, permissions, plugins and conversation management using the original Web profile. See [model configuration](../docs/user/guide/providers.md) and [the configuration catalog](../docs/config-catalog.md).

## Tests and release

```sh
pnpm run test:code2api
pnpm --dir code2api exec playwright install chromium
pnpm run test:code2api:browser
node code2api/tests/platforms.mjs
pnpm run pack:code2api
pnpm run release:code2api --preview
```

The browser test uses a temporary profile and a local SSE fixture. It checks authentication, model selection and the real Agent's read tool. The platform check resolves six npm dependency sets. Test actual launches on each desktop OS separately.

## System installers

After the source build and tests, select an OS and CPU. Run one of the following commands on a host with the corresponding packaging tools. Both `x64` and `arm64` are available for each target. Reserve at least 3 GB per target. Keep the workbench version, runtime version and npm lockfile version in sync.

```sh
pnpm run installer:code2api --target darwin-arm64
pnpm run installer:code2api --target linux-x64
pnpm run installer:code2api --target win-x64
```

Use a macOS or Linux workspace with Bash, curl, npm, tar, unzip and the workspace version of sharp. Build macOS packages on a Mac with the Xcode command line tools, Swift, AppKit, codesign, pkgbuild and productbuild. Install dpkg-dev, desktop-file-utils and xz-utils on Debian or Ubuntu for DEB. Cross-build Windows on Debian or Ubuntu with nsis, mono-mcs, libmono-system-windows-forms4.0-cil and libmono-system-drawing4.0-cil.

The default output is `dist/installers`. Set `--out DIR` to change it. A full build writes one installer with its SHA-256 and refuses to replace an existing output. The optional `--cache DIR` selects unmodified Node.js distributions verified against the portable launcher's pins. The builder checks the npm sources and integrity values, runs `npm ci --ignore-scripts` for the target, prepares native PTY helpers and Windows command shims and checks symlinks. Installation requires no npm step.

To split the build across machines, add `--prepare-only`, transfer the target directory keeping symlinks and permissions, then run `bash package.sh` there. Read the filename in `asset.txt` and compute the hash independently. Publish only the final installers and checksum manifest. Protect signing credentials separately. A macOS ad hoc signature checks integrity locally. Developer ID signing, notarization and Windows publisher signing are separate release steps when signing credentials are available.

The WinForms and AppKit launchers communicate over private pipes. Closing the input pipe stops the local service. NSIS supports `/S` for silent installation. Linux runs in the foreground. Run `node code2api/tests/browser.mjs RUNTIME --installed` against the installed Windows `program` directory, macOS `Code2Api DSH.app/Contents/Resources/runtime` or `/` on Linux. Override `CODE2API_TEST_CHROMIUM` for a local browser binary and use `--emulated` for slower emulators. Check the native windows, credential store, shortcuts, upgrades, removal and preservation of user data separately. Publish from a tagged commit and verify the six hashes before upload and after download.

## Portable archives

On a clean commit, run `pnpm run release:code2api` on macOS or Linux with Git, curl, zip, unzip and tar installed. The builder can use a local directory of unmodified Node archives via `--cache`. Specify an unused directory with `--out`. It validates launcher pins, produces six platform packages plus the universal bootstrap and exports the source from the same Git commit. The Node archives include their upstream licenses. Verify `SHA256SUMS.txt` locally and again after downloading the release. Portable archives require internet access for npm dependencies on first launch.
