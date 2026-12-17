# Code2Api DSH 二次开发

## 基线与运行方式

本分支基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 `0.3.0-rc.3`。保留 MIT 许可证、原作者署名、品牌规范、第三方声明和安全说明。定制入口使用本机的 `dsh web`。CLI、Electron 和其他原生入口仍按上游方式使用。三端共用 Web 界面。推荐发布 Windows EXE、macOS PKG 和 Debian DEB 安装包。原有便携版继续保留。

从仓库根目录执行以下命令。开发环境使用 Node.js 24.24.0 和 pnpm 11.28.5。首次从源码构建还需上游原生模块的工具链，见[上游构建说明](../README.zh.md#run)。

```sh
pnpm install --frozen-lockfile
pnpm run build:code2api
pnpm run code2api
```

只改定制模块时执行 `pnpm --dir code2api run build` 后重启。开发原生功能可单独运行 `pnpm dsh web`。

## 模块与调用路径

| 位置 | 职责 |
| --- | --- |
| `start.mjs`、`web.patch.yml` | 在独立的 DSH_HOME 初始化中文、工作区、只读权限和安全存储，向 Web 组合挂入插件，默认保持浏览器启动凭证私密 |
| `src/index.ts` | Cordis 插件使用 webServer 注册受保护资源和本机管理请求。只接受已登录的回环访问，核对 Host、Origin、方法、内容类型和定制请求头，请求体上限 32 KiB |
| `public/panel.js`、`panel.css` | 通过 tapIndex 挂载顶栏及 Shadow DOM 对话框。面板语言偏好写入本地存储。账号、余额、模型来自后端，浏览器接收的渠道快照没有已保存密钥 |
| `src/domain.ts`、`manager.ts` | Zod 验证输入和持久化数据，串行处理账号和渠道变更、刷新、默认模型、恢复、撤销与错误码 |
| `src/hub.ts`、`http.ts` | 固定域名的成员 API、令牌轮换、个人密钥与用量查询，超时、取消、退避、响应大小和错误分类 |
| `src/providers.ts` | 解析模型目录，构建独立的 PiAiAdapter，向 ctx.llm 注册随机渠道 ID，校验最终请求后注入渠道密钥 |
| `src/vault.ts`、`credentials.ts` | 系统密钥存储、独立加密文档、文件锁、内容摘要校验和原子替换 |
| `runtime/`、`pack.mjs` | 复制编译产物、启动器和 npm 锁文件，加载固定版本的上游 CLI、Web 和依赖 |
| `installers/` | 准备各平台的运行时、原生启动窗口、图标及安装脚本，单独打包为系统安装程序 |

代码涉及上游两处扩展。其余 Agent 循环、上下文压缩、工具、终端、审批、会话和插件机制继续使用原实现。

- `packages/llm/llm-pi-ai/src/adapter.ts` 增加配置快照和按渠道解析 Fetch 的可选扩展。未配置时上游仍使用原传输。
- `packages/credentials/credentials-local/src/index.ts` 在原子写入前和读取后增加文档编码、解码钩子，默认保持原文。定制子类单独指定文件，原生用户的凭证文件无需迁移。

## 中转站协议

协议依据为 Code2Api 成员接入说明、正式版使用说明、服务端 `docs/authentication.md`、`router/api-router.go`、`controller/user.go`、`controller/auth_session.go`、`controller/hub.go`、`controller/token.go` 和模型目录实现。成员服务固定为 `https://api.kelelega.top`。下列为实际使用的接口。账号后台接口和模型接口使用不同凭证。

| 操作 | 接口与约束 |
| --- | --- |
| 登录前检查 | GET `/api/status` 与 GET `/api/user/login/encryption-key`。网站要求人机验证时停止密码流程 |
| 账号登录 | POST `/api/user/login`。使用 HTTPS，站点开启密码加密时按公钥和 kid 封装 RSA-OAEP 或长密码混合加密 |
| 二次验证 | POST `/api/user/login/verify`，使用短期 flow_token 和 2fa。需要网页验证或仅通行密钥的账号可使用个人密钥方式 |
| 刷新、退出 | POST `/api/user/auth/refresh` 和 `/api/user/auth/logout`，仅这两处携带 hub_new_api_refresh Cookie 与 X-Auth-Session。核对新旧成员 ID 和会话 ID |
| 成员概览 | GET `/api/hub/self/overview`，核对成员身份，取当日用量、余额、限额和已授权且启用的号池。按站点 quota_per_unit 换算美元，limited 时标记部分记录 |
| 个人密钥 | GET `/api/token/search` 按本安装和号池查找。用户选定号池并点击连接后，缺失时 POST `/api/token/`，再次查询并校验成员、分组、启用状态、有效期和剩余额度，再 POST `/api/token/{id}/key` |
| 模型与推理 | GET `/v1/models` 后使用 POST `/v1/responses`。新聊天默认模型交给 agentDefaultModel 保存。已开始的会话遵循上游选模规则 |

服务端提供网站登录会话。这里使用成员密码和动态码，未假设站点提供独立桌面 OAuth 客户端或设备码授权。Access Token 只在内存，刷新票据随服务端轮换。没有打包任何共享密钥。创建的个人密钥按成员额度消费，无独立限额和过期日，禁止以该密钥查询用户额度。创建响应不确定时只重新搜索。重名或归属不符会拒绝取密钥。退出时先清除本机登录和成员渠道，再尝试撤销会话。服务器个人密钥由用户在工作台单独管理。

## 安全存储与请求边界

`CODE2API_HOME` 默认指向 `~/.code2api-harness`。请为测试指定独立目录。不要让两个正在运行的实例共享同一目录。系统钥匙串条目服务名为 `Code2Api Harness`，账户名按 channels.v1 的绝对路径取 SHA-256。密文依赖原系统用户和路径，单独复制配置文件不能迁移登录。

- 系统安全存储保存随机 32 字节主密钥。渠道地址、协议、凭证、成员会话和设备 ID 以 AES-256-GCM 共同封装在 `code2api/channels.v1`。原生凭证使用独立派生密钥，单独保存在 `code2api/native.v1`。文件损坏或主密钥丢失会拒绝读取。不会回退为明文。
- 读取与写入使用上游 withFileLock。写入前比较上次读取的密文摘要，发现并发写入后拒绝覆盖。恢复默认只重置定制账号与渠道。保留原生设置和会话。
- 仅允许 HTTPS 和本机回环 HTTP。第三方渠道更换地址或协议需再次输入密钥并创建新 ID。定制适配器关闭环境密钥回退，移除外来认证头和 Cookie，按目标协议注入自己的密钥。拒绝自动重定向。管理接口返回分类错误，推理 HTTP 错误不回传网关原始错误正文。
- 已授权的本机进程和插件拥有相应用户权限。导出诊断信息前检查浏览器登录 URL、项目路径、模型内容和工具输出。不要记录 API Key、密码、Cookie、验证码或认证请求正文。

## 模型、限流与扩展

OpenAI Chat Completions 和 Responses 使用以 `/v1` 等版本路径结尾的 Base URL。Anthropic Messages 自动整理尾部的 `/v1` 并使用 x-api-key。DeepSeek 与 OpenRouter 有各自的预设。目录保留可用的对话模型，按 context_length、context_window、max_input_tokens、capabilities、architecture 和 supported_parameters 读取能力。未声明时显示未知。手动模型可绕过列表发现。

上下文预算优先采用用户覆盖值和目录数据。缺失时，中转渠道采用 262144、其他渠道采用 32768 的客户端预算，默认最大输出 8192。这些是压缩与生成所用的配置值，不能用作服务商能力承诺。若网关实际限制更小，请调低相应值。账号用量来自服务端，单轮 Token 统计沿用上游流事件和组装逻辑。

- 模型目录的检测延迟只包含目录请求和解析。普通元数据请求默认 20 秒，目录使用渠道超时且最多 60 秒，响应最多 8 MiB。可重试的 GET 遇到 429 或临时故障使用 Retry-After 或指数退避，过长的等待直接反馈。登录、刷新和创建密钥不会自动重放。
- 推理使用 SSE，交由原生适配器处理工具参数、用量、推理内容、超时与重试。取消会传给上游。删除或替换渠道会中断旧连接。WebSocket 会绕开本版本的 Fetch 校验，因此定制渠道不启用它。
- 增加兼容服务商时，先确认真实文档，再在 panel.js 的 presets 添加名称、基础地址和协议。新增协议还需更新 domain.ts、providers.ts 的路径、目录、鉴权和能力解析，并增加独立端点、重定向、取消、工具、流事件和用量测试。不要将真实密钥放进测试夹具。

## 高级设置

原生设置、插件和模型选择器仍在工作界面中。可参阅[模型设置](../docs/user/guide/providers.zh.md)、[插件市场](../docs/user/guide/plugin-market.zh.md)、[配置目录](../docs/config-catalog.zh.md)和[会话控制](../docs/user/session-control.zh.md)。工具审批使用原生权限模式。上下文压缩由 compaction-basic 及工具结果裁剪插件负责。需要排查时可从终端启动并查看原生运行日志和会话轨迹。

定制配置位于 `profiles/web/cordis.patch.yml`。只在首次启动创建。也可通过单独的 `--patch` 文件覆盖系统提示词。上游按行 ID 替换完整 config，修改时先查看 `packages/bundle/base/cordis.patch.yml` 和 `packages/bundle/web-app/cordis.patch.yml`。例如保存以下内容为 `persona.yml`，再运行 `node code2api/start.mjs --patch /绝对路径/persona.yml`。

```yaml
- id: system-prompt
  config:
    personaPrefix: >-
      你是使用 {{model}} 的编程助手。修改代码前先了解项目约定，完成后报告验证结果。
```

## 验证和发布

```sh
pnpm run test:code2api
pnpm exec vitest run packages/credentials/credentials-local/tests packages/llm/llm-pi-ai/tests packages/llm/llm-retry/tests packages/core/agent-default-model/tests
pnpm --dir code2api exec playwright install chromium
pnpm run test:code2api:browser
node code2api/tests/platforms.mjs
pnpm run lint
pnpm run test:docs
pnpm run doc-sync
pnpm run pack:code2api
```

便携版打包目录为 `dist/Code2Api-DSH`。分发前从干净的构建目录取产物，排除 node_modules 和个人配置。用户收到 ZIP 后运行对应系统的启动器。针对各平台的安装包内置对应 Node.js 原始压缩文件。通用版在首启时下载。启动器核验固定哈希，再用 npm ci 安装锁定版本。若要测试发布包，请在仓库外解压并启动一次，再从仓库运行 `node code2api/tests/browser.mjs ../Code2Api-DSH`。在 macOS 上可用 `node code2api/tests/browser.mjs ../Code2Api-DSH --installer` 测试从启动器到网页的完整流程。使用一次性解压目录，添加 `--rosetta` 可以在已安装 Rosetta 的 Apple 芯片 Mac 上运行 x64 版本。浏览器测试创建独立临时目录、系统密钥和本机 HTTP 测试服务，核对未认证和跨源拒绝、发现模型、选择模型、原生 Agent 读取临时文件、工具结果回传、流式回复和凭证文件。

已在 macOS ARM64 验证安装和浏览器流程。platforms.mjs 对 Windows、macOS、Linux 的 x64 和 ARM64 分别执行 npm 依赖解析，不能验证系统密钥服务、沙箱、终端程序或桌面交互。发布至其他系统前应在对应桌面复测，尤其是 Windows ACL 和 Linux Secret Service。测试服务仅存在于 tests 中。真实站点已检查公开的状态和登录加密配置。真实成员身份、创建个人密钥、真实推理费用、首 Token 延迟和长时并发负载尚未做线上验收。

升级上游时先核对两处扩展点、Web 插件行 ID、默认模型和鉴权协议。同步 runtime/package.json 的固定版本并在独立目录重新生成 package-lock.json。比较发布包的依赖树，确保共用相同的 Cordis 和 LLM 服务实例，再重新运行以上检查。


## 构建系统安装程序

先执行前面的源码构建与测试，确保 `code2api/package.json`、`runtime/package.json` 与锁文件版本一致。以下示例在对应构建机的仓库根目录执行。输出默认为 `dist/installers`。每个目标生成一个安装文件和相应的 `.sha256` 文件，同名文件存在时会停止。每个目标建议预留至少 3 GB 临时空间。

| 构建机 | 所需工具 | `--target` 可选值 |
| --- | --- | --- |
| macOS | Xcode 命令行工具、Swift、AppKit、codesign、pkgbuild、productbuild | `darwin-arm64`、`darwin-x64` |
| Debian / Ubuntu | dpkg-dev、desktop-file-utils、xz-utils | `linux-x64`、`linux-arm64` |
| Debian / Ubuntu 交叉制作 Windows 安装包 | nsis、mono-mcs、libmono-system-windows-forms4.0-cil、libmono-system-drawing4.0-cil | `win-x64`、`win-arm64` |

```sh
pnpm run installer:code2api --target darwin-arm64
pnpm run installer:code2api --target linux-x64
pnpm run installer:code2api --target win-x64
```

构建机还需 Bash、curl、npm、tar、unzip 和仓库已锁定的 sharp。`--cache /下载目录` 可复用同名 Node.js 发行文件。脚本对照便携版使用的 SHA-256 校验运行时，核对锁文件来源及完整性字段，使用目标系统和架构执行 `npm ci --ignore-scripts`，补齐 PTY 辅助文件和 Windows 命令包装器，检查关键原生模块和符号链接。安装阶段不再执行 npm。系统安装包会保留上游许可证和声明。

也可以在一台构建机上准备内容，再到另一台机器封装。使用 `pnpm run installer:code2api --target win-arm64 --prepare-only --out /临时输出目录`，将输出下的 `win-arm64` 目录完整复制到具备所需工具的机器，保留文件权限和符号链接。进入该目录执行 `bash package.sh`，按 `asset.txt` 指示的名字取出最终文件。此模式需自行计算校验值。只分发安装包和校验文件，暂存目录内的脚本和测试产物不得随包散发。

**Windows** 由 NSIS 安装到 `%LOCALAPPDATA%\C2ADSH\program`，支持静默参数 `/S`。macOS 安装至 `/Applications/Code2Api DSH.app`。两个原生窗口都用私有管道读取固定格式的本机入口地址，关闭输入管道时服务退出。启动失败时根据退出码提示缺少文件、写入失败、安全存储不可用或端口问题。Linux 的 `/usr/bin/code2api-dsh` 在前台运行 `/opt/code2api-dsh` 中的程序。三个版本都使用用户目录下的独立工作区。更新和卸载前退出工作台，验证项目和加密配置保留。

**验证安装结果时**，Windows 和 macOS 使用 `node code2api/tests/browser.mjs /运行时目录 --installed`。运行时目录分别是 `program` 和 `Code2Api DSH.app/Contents/Resources/runtime`。Linux 安装后运行 `node code2api/tests/browser.mjs / --installed`。可设置 `CODE2API_TEST_CHROMIUM` 指向测试浏览器。用 `--emulated` 调整模拟器中的操作时限。该测试通过安装后的运行时及独立的临时配置启动服务，检查浏览器与 Agent。原生窗口、系统安装与卸载、密钥服务要在对应系统另行验证。

macOS 的本地 ad hoc 签名用于检查文件完整性。若要以可验证的开发者身份分发，需在受保护的签名环境中另做 Windows 发布者签名、macOS Developer ID 签名和公证。签名材料应保存在构建机的安全存储中。汇总最终产物的 SHA-256 到 `SHA256SUMS.txt`，使用同一提交的 Git 标签发布。发布前及回下载后分别运行 `shasum -a 256 -c SHA256SUMS.txt`。

## 构建便携版 Release

在 macOS 或 Linux 准备 Git、curl、zip、unzip 和 tar。先执行构建和测试。运行 `pnpm run release:code2api --preview` 可在未提交的工作树中试打七种便携包。正式打包时工作树应干净，运行 `pnpm run release:code2api`。版本由 code2api/package.json 决定，必须和 runtime 下的清单及锁文件一致。通过 `--out /新的目录` 指定输出目录。已有发布目录会保留。

打包脚本读取启动器固定的六组 SHA-256，从 nodejs.org 下载 Node.js 原始发行包并校验，也可以用 `--cache /下载目录` 复用同名文件。平台包仅包含对应的启动器和 Node.js 发行包。Node.js 的许可证随原始发行包提供。通用版无需预先选择 CPU。正式包还会通过 git archive 导出当前提交的源码。发布时使用同一提交的 Git 标签，并将 SHA256SUMS.txt 一并上传。分别在发布前和回下载后运行 `shasum -a 256 -c SHA256SUMS.txt`。

平台验证分为依赖解析、归档内容核对和真实启动。应单独记录结果。分发目录不包含成员登录、开发者机器设置或本地测试服务。
