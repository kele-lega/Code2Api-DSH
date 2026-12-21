# Developing Code2Api DSH

## Run a development build

This branch is based on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) `0.3.0-rc.3`. Preserve its MIT license, attribution, brand guidelines, third-party notices and safety notes. The custom entry launches a standalone Electron app. The CLI and upstream development entries remain available separately.

Run these commands from the repository root with Node.js 24.24.0 and pnpm 11.28.5. See the [upstream build instructions](../README.md#run) for native tooling. First launch downloads the platform build of Electron.

```sh
pnpm install --frozen-lockfile
pnpm run build:code2api
pnpm run code2api
```

After changing only the custom plugins, run `pnpm --dir code2api run build` and restart. Use `CODE2API_HOME` to select an isolated test directory. The default workspace root is `Code2Api Projects` under your home directory. With a custom home the root moves under that directory.

## Components and execution flow

| Location | Responsibility |
| --- | --- |
| `desktop/main.mjs` and `desktop/policy.mjs` | Single instance, windows, process lifetime, navigation and authorization. Renderers use sandboxing and context isolation with Node integration disabled. External HTTPS links use separate temporary sessions |
| `desktop.mjs`, `start.mjs` and `web.patch.yml` | Run the upstream Host on 127.0.0.1 via the bundled Node. `CODE2API_PORT` defaults to 0 for OS allocation. Configure Chinese, read-only permissions and secure storage. Disable the upstream account flow, browser launch and URL output |
| `src/desktop-auth.ts` and `src/index.ts` | Generate a per-launch random credential, register the upstream desktop authentication plugin and signal readiness over private IPC. The main process attaches authentication only to the owning workbench and its assigned origin. Management requests also check origin, host, method, content type, headers and a 32 KiB size limit |
| `ui/src/client`, `public/panel.js` and `panel.css` | Register sidebar, composer, model menu and settings slots. Shadow DOM isolates dialog styles. Language follows native settings. Provider snapshots omit stored keys |
| `public/ink.css` and `src/assets.ts` | Share the Code2Api palette between the workspace and dialog. The installer and authenticated Host use the same list of local artwork and fonts. Include the Lora license with the font |
| `ui/src/client/background.ts` and `src/background.ts` | Generate a static WebP locally with a maximum edge of 2560 pixels. The authenticated `/code2api/background` route atomically saves preferences and the image (up to 4 MiB) in `code2api/background.v1`. The default theme skips this request |
| `src/domain.ts` and `manager.ts` | Validate commands and state with Zod. Serialize account, provider, refresh, default model, subagent, reset and revocation operations |
| `src/hub.ts` and `http.ts` | Fixed-origin member API, session rotation, group authorization and usage with timeouts, cancellation, backoff, response limits and classified errors |
| `src/providers.ts` | Parse catalogs, construct an independent PiAiAdapter, register random provider IDs with ctx.llm and authenticate requests after checking the destination |
| `src/vault.ts` and `credentials.ts` | OS key storage, separate encrypted documents, file locking, digest checks and atomic replacement |
| `runtime/`, `pack.mjs` and `installers/` | Stage listed outputs only, lock npm runtime dependencies, verify Node and Electron archives, and prepare ASAR, icons and installers |

Upstream changes are limited to these extension points. The agent loop, compaction, tools, terminal, approvals, sessions and plugins retain their native implementations.

- `packages/llm/llm-pi-ai/src/adapter.ts` adds optional profile snapshots and per-provider Fetch resolution. Without configuration, upstream transport stays unchanged.
- `packages/credentials/credentials-local/src/index.ts` adds encoding and decoding hooks around atomic writes and reads. The default preserves the original bytes. The custom subclass uses a separate file so existing upstream users need no credential migration.
- `saveSessionModelAsDefault` in `packages/api/session-controller` stays enabled by default. Only the custom edition disables it so a session switch leaves the default for new chats intact.

## Relay protocol

The sidebar and account panel share the fixed `HUB_URL` in `desktop/policy.mjs`. The HTTPS handler opens a temporary session for the hub. Selecting the entry again focuses that window and preserves navigation and form drafts. Registration, pricing and other links use a separate window and session. Closing the hub and reopening it creates a fresh session. The site has no workbench preload script, credentials or management access.

The member integration follows the Code2Api member and production guides, the service's `docs/authentication.md`, `router/api-router.go`, `controller/user.go`, `controller/auth_session.go`, `controller/hub.go`, `controller/hub_desktop.go` and its model listing. The member origin is fixed at `https://api.kelelega.top`. Member and inference operations use different credentials.

| Operation | Endpoints and checks |
| --- | --- |
| Preflight | GET `/api/status` and GET `/api/user/login/encryption-key`. A required web challenge stops password login |
| Sign-in | POST `/api/user/login` over HTTPS. Where required, use the returned public key and kid with RSA-OAEP or hybrid encryption for long passwords |
| Second factor | POST `/api/user/login/verify` with a short-lived flow_token and 2fa. Accounts requiring web verification or a passkey can use a personal key |
| Refresh and sign-out | POST `/api/user/auth/refresh` and `/api/user/auth/logout`. Only these requests carry the hub_new_api_refresh cookie and X-Auth-Session. Check member and session IDs across rotation |
| Member summary | GET `/api/hub/self/overview?client=dsh`. Verify member identity and read daily usage, balance, limits and authorized active groups. Use quota_per_unit for USD. Mark limited results as partial |
| Client authorization | POST `/api/hub/self/dsh` with the login session and `group`. Validate the returned user, group, expiry and ticket format. Stop on unsupported gateways without creating a personal key |
| Catalog and inference | GET `/v1/models` and POST `/v1/responses`. agentDefaultModel stores the default for new chats. Active conversations use upstream session selection |

The Host keeps access tokens and five-minute group tickets in memory. The gateway verifies signatures, purpose, session and group access on every request. Tickets authorize only the model list and Responses. History records `source` as `dsh`. Member funding, subscriptions, concurrency and model limits still apply. The app bundles no shared key. On first read, encrypted legacy profiles discard member keys and key IDs while retaining manual providers. Sign-out clears local member credentials before requesting session revocation.

Both the account panel and Host default `login` to `quickStart: true`. Explicit false selects manual setup. The Host retains the choice and site settings through a second factor, saves the session and reads one member overview. Use `quickStart` to resume interrupted setup.

Some legacy catalogs record the OpenAI family tag as a denial of Responses support. At startup, a signed-in member with this flag on a recognized default GPT gets one catalog check for the saved group. The network deadline is six seconds. The Host retains the saved choice and keeps unverified entries out of chat. A successful refresh replaces the cached catalog. Normal startup requires no remote check.

Member inference uses `/v1/responses` without an `X-AIHub-Fallback` header. The gateway shares the ordinary group catalog and route selection. It tries eligible accounts first and honors the selected group’s backup configuration for the requested model when accounts are exhausted. Existing hop markers still prevent loops. Policy refusals, a started response and ambiguous transport errors do not indicate account exhaustion. If a mapping or override changes the chosen group, model or reasoning effort, the gateway rejects the request with HTTP 422 and dsh_route_mismatch before sending it upstream. A 401 discards only the rejected ticket and never replays the chat.

While signed in, only this member’s providers are registered. Manual configurations stay encrypted. Sign-out, expiry and migration from a legacy loopback profile leave manual providers paused until `resumeManual`. Invalid child defaults and pool entries are pruned. The composer connects additional groups with `attachOnly` to preserve new chat defaults.

Automatic setup requires positive credit. Restore the last selection for this account and device first. On first use, the account group, default group and lowest multiplier determine the baseline in that order. If it omits the target, an explicitly matching group at or below the baseline multiplier can be used. Setup requests a ticket for at most one group and sends no inference probes.

While the session and access token are valid and no changes are queued, inference can validate the local provider during a usage refresh. Checks cover the member, group, protocol and fixed destination. Expiring grants still refresh serially. Queued sign-out, removals and configuration changes take precedence over later requests.

## Secure storage and request boundaries

`CODE2API_HOME` defaults to `~/.code2api-harness`. Give tests a separate directory. Avoid sharing a directory between running instances. The credential service is `Code2Api Harness` and the account is SHA-256 of the absolute channels.v1 path. Ciphertext depends on both OS user and path. Copying the file alone cannot transfer a login.

- The OS stores a random 32-byte master key. AES-256-GCM protects provider addresses, protocols, credentials, member sessions and a device ID in `code2api/channels.v1`. Native credentials use a separately derived key and `code2api/native.v1`. Missing keys and corrupt ciphertext fail closed.
- Upstream withFileLock guards reads and writes. Before replacing the file, compare its ciphertext digest with the last read to reject concurrent changes. Reset preserves native settings and conversations.
- Only HTTPS and loopback HTTP endpoints are allowed. A changed endpoint or protocol requires a new provider ID and a freshly supplied key. The adapter disables environment-key fallback, removes incoming authentication and cookies, adds protocol-specific credentials and refuses redirects. Management errors are classified. Inference HTTP errors omit raw gateway error bodies.
- Authorized local processes and plugins have user-level privileges. Review temporary debugging data, project paths, model content and tool output before sharing diagnostics. Never log API keys, passwords, cookies, one-time codes or authentication payloads.

## Refusals and tool calls

The desktop profile loads `code2api-safety` for the host. The pi-ai adapter reads explicit Chat Completions, Responses and Messages refusal fields. The HTTP transport keeps only recognized policy codes from bounded JSON errors or the gateway's 403 policy header. The adapter reports `CONTENT_REFUSED` for this attempt. The desktop request-error handler stops retries and fallback before pending tools can run. A normal empty reply, timeout or rate limit retains the configured recovery policy.

The final `ctx.tools.guard` check applies to main and delegated calls to `bash`, `pwsh` and `terminal_send`. It checks literal commands and arguments without reading files, resolving DNS or expanding environment values. It recognizes specific remote credential transfers, batch login attempts and flood modes. Loopback destinations retain the existing permissions. A denial reports a category without copying arguments into the error. Normal session history can still contain the original call.

The check adds no model calls and does not inspect chat text. Dynamic scripts, custom plugins and modified clients can bypass it. Keep enforcement for hosted endpoints on the server. The optional Code2Api gateway signals explicit refusals and short pauses for repeated identical requests with `X-Code2Api-Policy` values `refused` and `repeated_refusal`. Other providers work without that header.

With the matching gateway update, three explicit refusals within 60 seconds pause the same member's byte-identical POST to the same Chat Completions, Responses or Messages endpoint for 60 seconds. Requests during the pause return 403 and `Retry-After` before billing or upstream dispatch. They do not extend the pause. The bounded counter keeps member IDs, timestamps and keyed request digests in process memory. It resets on restart and runs independently on each instance. A change to the endpoint or body starts a separate count.

## Models, throttling and extensions

OpenAI Chat Completions and Responses expect a base URL including a version prefix such as `/v1`. Anthropic Messages normalizes a trailing `/v1` and uses x-api-key. DeepSeek and OpenRouter have their own presets. The catalog filters for conversational models and reads context_length, context_window, max_input_tokens, capabilities, architecture and supported_parameters. Undeclared capabilities remain unknown. A manual model ID can bypass catalog discovery.

The context budget uses overrides and catalog metadata first. Fallbacks are 262144 tokens for member providers and 32768 for others with an 8192 default output budget. These client settings guide compaction and generation. Lower them if the service has tighter limits. The service reports account usage. Per-turn accounting uses native stream events and aggregation.

For reasoning GPT Responses an omitted output budget leaves allocation to the gateway. The single `openai` family tag on member GPT rows permits discovery. Explicit native path restrictions still apply. Only eight known member IDs receive deployment defaults for effort, image input and context. Explicit service restrictions take precedence. Initial automatic setup requires GPT-6.3 Astra Max. Compatibility aliases and unavailable preferences require confirmation. A missing final event, mismatched echo or interrupted partial stream discards pending tools. Each registration keeps only the time, requested model and effort, and outcome of the latest tool-enabled check in memory. Title calls without tools leave this record intact.

The eight member models request `reasoning.context=all_turns` on Responses. The account panel records the final context mode or an unconfirmed state. An explicit reasoning removal in `input_transformations` anywhere in the stream takes precedence. The panel retains no item IDs, encrypted data or raw reasons. Missing context metadata allows the response to finish without a retry. Model and effort checks still apply.

- Discovery latency covers catalog requests and parsing. Metadata defaults to 20 seconds. Discovery uses the provider timeout capped at 60 seconds. Responses are limited to 8 MiB. Eligible GET requests honor Retry-After or exponential backoff on 429 and transient failures. Long waits surface as errors. Sign-in, refresh and ticket requests never replay automatically.
- Inference uses SSE with native tool argument handling, usage, reasoning, timeouts, retries and cancellation. Key changes and removal abort old connections. Tuning alone preserves existing streams. Custom providers disable WebSocket inference because it would bypass Fetch validation.
- To add a compatible provider, verify its documentation before adding a name, base URL and protocol in panel.js presets. A new protocol also needs domain.ts and providers.ts support for paths, catalog parsing, authentication and capabilities. Test separate targets, redirects, cancellation, tools, streams and usage with synthetic keys.

## Advanced settings

Preferences use a digest derived from the installation, member and group. A second digest scoped to the installation and member detects lost access to the most recent group. Older entries only match accessible groups. Sign-out removes the member session and providers, retaining up to 64 preferences containing the digests, model ID and optional effort. Reset clears these entries. Reconnection checks model availability. Sign-out also captures an existing selection from an earlier version.

- Each provider's `options` contains connection settings and model defaults. `overrides` stores independent parameter sets by model ID. Saving a model stores the complete set, with blanks using automatic values. Restoring provider defaults removes the override. An explicit temperature fills requests only when they omit temperature.
- The panel reports advertised context and output capacities separately. The input budget subtracts the specified output size from a known window. This input includes system instructions, history, tools and files. An advertised output capacity alone never sets request size.
- The subagent controls use `ctx.settings.describe` and `ctx.settings.mutate` with the `subagent-model-selection-settings` namespace and revision checks. `defaultModel` applies only to new independent tasks with no explicit model. Forks follow the original session. When `enabled` is on, the agent may choose from `allowedModels`. The custom panel supports up to 64 entries. Mixed pools containing native providers stay under native settings. Provider removal and catalog refresh prune invalid custom references.
- Subagents can use different providers. Assigned prompts, context and tool output may go to another service. Verify actual routing and corresponding usage when testing.

See [provider settings](../docs/user/guide/providers.md), [plugin market](../docs/user/guide/plugin-market.md), [configuration catalog](../docs/config-catalog.md) and [session controls](../docs/user/session-control.md). Native compaction-basic and tool-result trimming handle context. Check logs and traces for sensitive data before sharing.

The first launch initializes `profiles/web/cordis.patch.yml`. Quit the app before editing. Upstream replaces the entire config for a row ID. Check `packages/bundle/base/cordis.patch.yml` and `packages/bundle/web-app/cordis.patch.yml` first. Merge this example system prompt row alongside existing locale and workspace settings, using a consistent YAML list or JSON array.

```yaml
- id: system-prompt
  config:
    personaPrefix: >-
      You are a coding assistant using {{model}}. Check project conventions before editing and report verification results.
```

## Tests and release

```sh
pnpm run test:code2api
pnpm run test:code2api:desktop
pnpm run test:snapshot -t 'code2api-safety|deepseek-content-refusal'
node code2api/tests/platforms.mjs
pnpm exec vitest run packages/credentials/credentials-local/tests packages/llm/llm-pi-ai/tests packages/llm/llm-retry/tests packages/core/agent-default-model/tests packages/api/session-controller/tests/session-models.host.spec.ts
pnpm run typecheck
pnpm run lint
pnpm run hygiene
pnpm run doc-sync
```

The desktop test needs a graphical session and OS credential storage. It uses a temporary directory, isolated credential entry and loopback debugging connection, then cleans up. It exercises desktop authentication, provider setup, validation, streamed tool calls, independent subagents, session switching and restart. Use `node code2api/tests/desktop.mjs --installed "/path/to/executable"` to exercise an installed binary. `--emulated` allows longer waits. Normal launches require no debugging port.

Test models return fixed responses only during tests. Platform checks resolve dependencies for six targets. Before release, verify password encryption, one-time codes, refresh rotation, revocation, credit, default group, first selection and repeat login in an isolated member environment. Exercise installation, upgrade, startup and removal on target systems. Exclude personal credentials and test databases.

## System installers

In GitHub Actions, select [Package Code2Api DSH](../.github/workflows/code2api-package.yml) on the `code2api` branch. Leave `release_tag` empty to build without publishing. The three jobs run in parallel. Each platform artifact contains x64 and ARM64 installers and a `SHA256SUMS.txt` file. Download the artifacts from the workflow run within seven days.

To publish, enter the version from [package.json](package.json) prefixed with `v` in `release_tag` and select **Run workflow**. On macOS, you can also sign in to GitHub CLI with write access and double-click [publish.command](publish.command). It submits the remote branch for release and returns immediately. Use `./code2api/publish.command --check` from the repository root for a read-only check.

Publishing through this workflow requires the private `kele-lega/Code2Api-DSH` repository and the same branch head used for the build. The release job verifies the six installers, uploads them and a combined checksum file to a draft, then checks the size and SHA-256 of each GitHub asset before publishing. If an upload fails, use **Re-run failed jobs** on the same run while the artifacts are available. The job reuses matching files. A conflicting release, draft or completed asset stops publication.

Prepare Bash, Git, curl, npm, tar, unzip and development dependencies on macOS or Linux. Build from source first. Choose the platform and either `x64` or `arm64`.

```sh
pnpm run installer:code2api --target darwin-arm64
pnpm run installer:code2api --target linux-x64
pnpm run installer:code2api --target win-x64
```

- On macOS install the Xcode command line tools, ditto, plutil, codesign, pkgbuild and productbuild. Builds use ad hoc signing. Trusted distribution also requires appropriate developer certificates, package signing and notarization.
- On Linux use dpkg-deb and GNU coreutils. The installed Chromium sandbox helper must be root-owned with mode 4755. Run desktop tests as an ordinary user.
- Build Windows installers on Linux with NSIS 3.11. x64 uses amd64-unicode. The ARM64 installer uses a compatible stub and installs native ARM64 binaries. Use `/S` for silent installation. To choose a directory, pass an unquoted `/D=D:\Code2Api DSH` as the last argument. Silent installs and the wizard use the same directory checks. A publisher can sign the installer separately.

`installer:code2api` writes an installer and its SHA-256 to `dist/installers`. Choose another directory with `--out DIR`. Use `--cache DIR` for local Node and Electron archives. npm dependencies still require a populated cache or network. Pins come from `runtime/node.json` and the locked Electron package's checksums.json. npm uses the target platform and CPU with installation scripts disabled. `pack:code2api` only stages Host files.

For a split build, add `--prepare-only` and transfer the target directory preserving permissions and symlinks. Run `bash package.sh` inside that directory on the packaging host. Collect the installers in one new directory, check versions and generate `SHA256SUMS.txt`.

For one target, run `pnpm run release:code2api --target darwin-arm64 --out dist/release-mac-arm64` on a clean Git commit. Omitting the target builds all six in sequence and requires every packaging tool on one host. Use `--preview` for a local trial. The script refuses existing destinations and publishes the directory atomically after success. Push the matching commit and tag, attach installers and checksums to the GitHub release, then download and verify each asset.
