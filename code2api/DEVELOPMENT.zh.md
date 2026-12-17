# Code2Api DSH 二次开发

## 基线与运行方式

本分支基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 `0.3.0-rc.3`。保留 MIT 许可证、原作者署名、品牌规范、第三方声明和安全说明。定制入口使用本机的 `dsh web`。CLI、Electron 和其他原生入口仍按上游方式使用。三端共用 Web 界面，发布目录包含 Windows、macOS 和 Linux 的联网启动器。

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

打包目录为 `dist/Code2Api-DSH`。分发前从干净的构建目录取产物，排除 node_modules 和个人配置。用户收到 ZIP 后运行对应系统的启动器。针对各平台的安装包内置对应 Node.js 原始压缩文件。通用版在首启时下载。启动器核验固定哈希，再用 npm ci 安装锁定版本。若要测试发布包，请在仓库外解压并启动一次，再从仓库运行 `node code2api/tests/browser.mjs ../Code2Api-DSH`。在 macOS 上可用 `node code2api/tests/browser.mjs ../Code2Api-DSH --installer` 测试从启动器到网页的完整流程。使用一次性解压目录，添加 `--rosetta` 可以在已安装 Rosetta 的 Apple 芯片 Mac 上运行 x64 版本。浏览器测试创建独立临时目录、系统密钥和本机 HTTP 测试服务，核对未认证和跨源拒绝、发现模型、选择模型、原生 Agent 读取临时文件、工具结果回传、流式回复和凭证文件。

已在 macOS ARM64 验证安装和浏览器流程。platforms.mjs 对 Windows、macOS、Linux 的 x64 和 ARM64 分别执行 npm 依赖解析，不能验证系统密钥服务、沙箱、终端程序或桌面交互。发布至其他系统前应在对应桌面复测，尤其是 Windows ACL 和 Linux Secret Service。测试服务仅存在于 tests 中。真实站点已检查公开的状态和登录加密配置。真实成员身份、创建个人密钥、真实推理费用、首 Token 延迟和长时并发负载尚未做线上验收。

升级上游时先核对两处扩展点、Web 插件行 ID、默认模型和鉴权协议。同步 runtime/package.json 的固定版本并在独立目录重新生成 package-lock.json。比较发布包的依赖树，确保共用相同的 Cordis 和 LLM 服务实例，再重新运行以上检查。


## 制作分平台 Release

在 macOS 或 Linux 准备 Git、curl、zip、unzip 和 tar。先执行构建和测试。运行 `pnpm run release:code2api --preview` 可在未提交的工作树中试打七种安装包。正式打包时工作树应干净，运行 `pnpm run release:code2api`。版本由 code2api/package.json 决定，必须和 runtime 下的清单及锁文件一致。通过 `--out /新的目录` 指定输出目录。已有发布目录会保留。

打包脚本读取启动器固定的六组 SHA-256，从 nodejs.org 下载 Node.js 原始发行包并校验，也可以用 `--cache /下载目录` 复用同名文件。平台包仅包含对应的启动器和 Node.js 发行包。Node.js 的许可证随原始发行包提供。通用版无需预先选择 CPU。正式包还会通过 git archive 导出当前提交的源码。发布时使用同一提交的 Git 标签，并将 SHA256SUMS.txt 一并上传。分别在发布前和回下载后运行 `shasum -a 256 -c SHA256SUMS.txt`。

平台验证分为依赖解析、归档内容核对和真实启动。应单独记录结果。分发目录不包含成员登录、开发者机器设置或本地测试服务。
