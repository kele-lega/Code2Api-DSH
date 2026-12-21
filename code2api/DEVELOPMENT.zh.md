# Code2Api DSH 二次开发

## 运行开发版

本分支基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 `0.3.0-rc.3`。保留 MIT 许可证、上游署名、品牌规范、第三方声明和安全说明。定制入口启动独立的 Electron 应用。CLI 和上游开发入口仍可单独使用。

从仓库根目录执行以下命令。开发环境使用 Node.js 24.24.0 和 pnpm 11.28.5。原生模块所需工具见[上游构建说明](../README.zh.md#run)。首次运行需要下载当前平台的 Electron。

```sh
pnpm install --frozen-lockfile
pnpm run build:code2api
pnpm run code2api
```

仅修改定制插件时执行 `pnpm --dir code2api run build` 后重启。使用 `CODE2API_HOME` 选择独立测试目录。未指定时，工作区根目录为用户目录下的 `Code2Api Projects`。指定后会在测试目录中创建同名工作区根目录。

## 模块与调用路径

| 位置 | 职责 |
| --- | --- |
| `desktop/main.mjs`、`desktop/policy.mjs` | 管理单实例、窗口、进程生命周期、导航和请求授权。窗口隔离上下文，启用沙箱，禁用 Node 集成。外部 HTTPS 链接在单独的临时会话打开 |
| `desktop.mjs`、`start.mjs`、`web.patch.yml` | 用内置 Node 启动仅监听 127.0.0.1 的上游 Host。`CODE2API_PORT` 默认 0，由系统选端口。开启中文、只读模式和安全存储，关闭上游账号入口、浏览器跳转和登录网址输出 |
| `src/desktop-auth.ts`、`src/index.ts` | 每次启动生成随机凭据并注册上游桌面认证插件，经私有进程通道交给主进程。主进程只向指定工作台和本次地址注入认证头。管理接口另查来源、地址、方法、内容类型、请求头和 32 KiB 大小限制 |
| `ui/src/client`、`public/panel.js`、`panel.css` | 在侧栏、输入区、模型菜单和设置插槽挂载入口。Shadow DOM 隔离面板样式，语言跟随原生设置。渠道快照不含已保存密钥 |
| `public/ink.css`、`src/assets.ts` | 工作台和弹窗共用 Code2Api 配色。安装包和需认证的 Host 共用本地图片及字体清单。打包时随 Lora 字体附带许可证 |
| `ui/src/client/background.ts`、`src/background.ts` | 在本机生成长边最多 2560 像素的静态 WebP。需认证的 `/code2api/background` 以独立文件 `code2api/background.v1` 原子保存显示选项和图片（最多 4 MiB）。默认背景不请求图片副本 |
| `src/domain.ts`、`manager.ts` | Zod 验证输入和持久化数据，串行处理账号、渠道、刷新、默认模型、子代理选择、恢复和撤销 |
| `src/hub.ts`、`http.ts` | 固定域名的成员 API、票据轮换、分组授权和用量查询，超时、取消、退避、响应大小和错误分类 |
| `src/providers.ts` | 解析目录，构造独立 PiAiAdapter，向 ctx.llm 注册随机渠道 ID，校验最终请求后注入渠道凭证 |
| `src/vault.ts`、`credentials.ts` | 系统密钥存储、独立加密文档、文件锁、摘要校验和原子替换 |
| `runtime/`、`pack.mjs`、`installers/` | 按清单复制编译产物，锁定 npm 运行时，校验 Node 和 Electron 归档，准备 ASAR、图标和系统安装程序 |

上游改动限于以下扩展点。Agent 循环、上下文压缩、工具、终端、审批、会话和插件沿用原生实现。

- `packages/llm/llm-pi-ai/src/adapter.ts` 增加配置快照和按渠道解析 Fetch 的可选扩展。未配置时上游仍使用原传输。
- `packages/credentials/credentials-local/src/index.ts` 在原子写入前和读取后增加编解码钩子。上游默认保持原文。定制子类单独指定文件，原生用户的凭证文件无需迁移。
- `packages/api/session-controller` 的 `saveSessionModelAsDefault` 默认保持开启。仅定制版关闭，在会话中切换模型不会写回新会话默认值。

## 中转站协议

侧栏与账号面板共用 `desktop/policy.mjs` 中固定的 `HUB_URL`。桌面主进程通过 HTTPS 链接处理器为中转站创建临时网页会话。重复点击同一入口会将原窗口带到前台，保留站内跳转和未提交的表单。注册、价格和其他链接使用另外的窗口与会话。关闭中转站后再次打开会创建新会话。网页没有工作台的预加载脚本、登录凭据或管理权限。

协议依据为 Code2Api 成员接入说明、正式版使用说明、服务端 `docs/authentication.md`、`router/api-router.go`、`controller/user.go`、`controller/auth_session.go`、`controller/hub.go`、`controller/hub_desktop.go` 和模型目录实现。成员服务固定为 `https://api.kelelega.top`。下列为实际使用的接口。账号后台接口和模型接口使用不同凭证。

| 操作 | 接口与约束 |
| --- | --- |
| 登录前检查 | GET `/api/status` 与 GET `/api/user/login/encryption-key`。网站要求人机验证时停止密码流程 |
| 账号登录 | POST `/api/user/login`。使用 HTTPS，站点开启密码加密时按公钥和 kid 封装 RSA-OAEP 或长密码混合加密 |
| 二次验证 | POST `/api/user/login/verify`，使用短期 flow_token 和 2fa。需要网页验证或仅通行密钥的账号可使用个人密钥方式 |
| 刷新、退出 | POST `/api/user/auth/refresh` 和 `/api/user/auth/logout`，仅这两处携带 hub_new_api_refresh Cookie 与 X-Auth-Session。核对新旧成员 ID 和会话 ID |
| 成员概览 | GET `/api/hub/self/overview?client=dsh`，核对成员身份，取当日用量、余额、限额和已授权且启用的号池。按站点 quota_per_unit 换算美元，limited 时标记部分记录 |
| 客户端授权 | 使用登录会话 POST `/api/hub/self/dsh`，提交 `group`。校验返回的账号、分组、到期时间与凭证格式。旧网关不支持时停止，禁止回退到个人密钥 |
| 模型与推理 | GET `/v1/models` 后使用 POST `/v1/responses`。新聊天默认模型交给 agentDefaultModel 保存。已开始的会话遵循上游选模规则 |

Host 仅在内存中保存访问令牌和每组最长五分钟的调用凭证。网关逐次验证签名、用途、登录会话及分组权限，只接受模型目录和 Responses 请求。请求记录中的 `source` 为 `dsh`。会员余额、订阅、并发及模型限制照常生效。应用不内置共享密钥。首次打开旧版加密配置时移除会员渠道的密钥和编号，保留手动渠道。退出会清除本机会员授权，再请求服务端撤销登录。

账号面板与宿主的 `login` 都默认启用 `quickStart`。取消勾选或传入 `false` 时手动配置。动态码验证保留初始选择和预检信息。授权后先保存会员会话，再读取一次成员概览。配置中断后可用 `quickStart` 重试。

部分旧目录把 OpenAI 家族标签记为不支持 Responses。仅当已登录会员的默认模型为已知 GPT 且带有该标记时，启动才会核对原分组的目录，网络限时六秒。宿主保留原选择，未核实的条目不能用于会话。刷新成功后替换旧目录，正常启动不再联网核对。

会员推理固定使用 `/v1/responses`，客户端不发送 `X-AIHub-Fallback`。网关沿用同一分组的普通请求逻辑，优先使用组内账号，缺号时按该组对当前模型的备用配置处理。会员概览和模型目录也使用普通分组的可用模型集合。已有的转发标记仍由网关用于防止循环。策略拒绝、已开始输出和不明确的传输失败都不能作为缺号处理。若渠道映射或参数覆盖改变了所选分组、模型或推理档位，网关会在发送前返回 HTTP 422 和 dsh_route_mismatch。收到 401 后只丢弃被拒的凭证，不重放对话。

登录期间仅注册本会员的渠道。手动配置留在加密存储中，过期、退出或升级旧回环配置后需要 `resumeManual` 才能恢复。已有渠道的子任务默认值及可选池按有效性清理。快捷栏连接分组使用 `connect` 的 `attachOnly` 参数，保留新会话默认模型。

自动配置要求余额大于零。优先恢复该设备和账号的上次选择。首次配置按账号分组、default、最低倍率确定基准，若基准未声明目标模型，可选明确提供目标且倍率不高于基准的分组。每次只获取所选分组的授权与目录，不发计费探测。

会话和访问令牌均有效且没有排队的配置变更时，聊天可在刷新用量期间直接校验本机渠道。校验包括成员、分组、协议和固定地址。令牌接近过期时，刷新仍按顺序执行。排队中的退出、移除渠道和切换配置优先于后续请求。

## 安全存储与请求边界

`CODE2API_HOME` 默认指向 `~/.code2api-harness`。请为测试指定独立目录。不要让两个正在运行的实例共享同一目录。系统钥匙串条目服务名为 `Code2Api Harness`，账户名按 channels.v1 的绝对路径取 SHA-256。密文依赖原系统用户和路径，单独复制配置文件不能迁移登录。

- 系统安全存储保存随机 32 字节主密钥。渠道地址、协议、凭证、成员会话和设备 ID 以 AES-256-GCM 共同封装在 `code2api/channels.v1`。原生凭证使用独立派生密钥，单独保存在 `code2api/native.v1`。文件损坏或主密钥丢失会拒绝读取。不会回退为明文。
- 读取与写入使用上游 withFileLock。写入前比较上次读取的密文摘要，发现并发写入后拒绝覆盖。恢复默认只重置定制账号与渠道。保留原生设置和会话。
- 仅允许 HTTPS 和本机回环 HTTP。第三方渠道更换地址或协议需再次输入密钥并创建新 ID。定制适配器关闭环境密钥回退，移除外来认证头和 Cookie，按目标协议注入渠道凭证。拒绝自动重定向。管理接口返回分类错误，推理 HTTP 错误不回传网关原始错误正文。
- 已授权的本机进程和插件拥有相应用户权限。导出诊断信息前检查临时调试信息、项目路径、模型内容和工具输出。不要记录 API Key、密码、Cookie、验证码或认证请求正文。

## 服务商拒绝与工具调用

桌面配置在宿主进程中加载 `code2api-safety`。pi-ai 适配器读取 Chat Completions、Responses 和 Messages 的明确拒绝字段。HTTP 传输层从限定大小的 JSON 错误或网关 403 响应头中提取已知的策略标记。适配器将这次尝试标记为 `CONTENT_REFUSED`，桌面错误处理器会终止自动重试和渠道回退，待执行的工具调用也会被丢弃。普通空回复、超时和限流继续使用原有恢复策略。

`ctx.tools.guard` 在主代理和子代理执行 `bash`、`pwsh` 和 `terminal_send` 前做最后一次检查。它只解析命令和参数中的字面值，不读文件、不查 DNS，也不展开环境变量的实际值。检查覆盖部分向远程主机传送凭据文件、批量尝试登录和发送洪泛流量的操作。回环地址沿用原有权限。拦截错误只报告类别，原始调用仍可能出现在正常会话记录中。

检查不增加模型调用，也不扫描聊天文本。动态脚本、自定义插件和修改过的客户端都可能绕过它。托管接口需要在服务端独立执行策略。配套 Code2Api 网关使用 `X-Code2Api-Policy` 响应头，值为 `refused` 表示明确拒绝，`repeated_refusal` 表示短暂暂停重复提交相同请求。其他服务商无需支持此响应头。

启用配套网关更新后，同一成员向同一 Chat Completions、Responses 或 Messages 接口提交字节完全相同的 POST 请求，在 60 秒内被明确拒绝 3 次，网关会暂停该请求 60 秒。暂停期间，网关在计费和转发前返回 403 和 `Retry-After`，重复提交不会延长暂停。计数器只在进程内存中保存成员编号、时间和带密钥的请求摘要，容量有上限，重启后清空，各实例独立计数。换接口或修改请求体会单独计数。

## 模型、限流与扩展

OpenAI Chat Completions 和 Responses 使用以 `/v1` 等版本路径结尾的 Base URL。Anthropic Messages 自动整理尾部的 `/v1` 并使用 x-api-key。DeepSeek 与 OpenRouter 有各自的预设。目录保留可用的对话模型，按 context_length、context_window、max_input_tokens、capabilities、architecture 和 supported_parameters 读取能力。未声明时显示未知。手动模型可绕过列表发现。

上下文预算优先采用用户覆盖值和目录数据。缺失时，Code2Api 账号渠道采用 262144、其他渠道采用 32768 的客户端预算，默认最大输出 8192。这些是压缩与生成所用的配置值，不能用作服务商能力承诺。若网关实际限制更小，请调低相应值。账号用量来自服务端，单轮 Token 统计沿用上游流事件和组装逻辑。

GPT Responses 的未指定输出预算由网关分配。会员 GPT 目录中的单个 `openai` 标签描述协议系列，明确的原生路径限制仍生效。仅为已核对的八个会员模型提供本地档位、图片和上下文参考值，服务端明确声明的限制优先。首次自动配置只接受 GPT-6.3 Astra Max，兼容别名和失效偏好要求确认。终帧缺失、回显不匹配或部分响应中断时丢弃待执行的工具调用。每个渠道只在内存中存放最近一次带工具请求的时间、请求模型、档位和校验状态。会话标题等无工具请求不覆盖该记录。

这八个会员模型在 Responses 请求中使用 `reasoning.context=all_turns`。账号面板仅记录终帧报告的上下文模式、未确认或历史推理被移除的状态。流中出现 `input_transformations` 报告移除推理条目时，优先显示移除提示。面板不保留条目标识、加密内容或原始原因。缺少该可选字段不触发重试，不影响对模型名和档位的严格校验。

- 模型目录的检测延迟只包含目录请求和解析。普通元数据请求默认 20 秒，目录使用渠道超时且最多 60 秒，响应最多 8 MiB。可重试的 GET 遇到 429 或临时故障使用 Retry-After 或指数退避，过长的等待直接反馈。登录、刷新和申请客户端授权不会自动重放。
- 推理使用 SSE，交由原生适配器处理工具参数、用量、推理内容、超时与重试。取消会传给上游。替换密钥、删除渠道会中断旧连接。仅调整模型参数不会打断已有流。WebSocket 会绕开本版本的 Fetch 校验，因此定制渠道不启用它。
- 增加兼容服务商时，先确认真实文档，再在 panel.js 的 presets 添加名称、基础地址和协议。新增协议还需更新 domain.ts、providers.ts 的路径、目录、鉴权和能力解析，并增加独立端点、重定向、取消、工具、流事件和用量测试。不要将真实密钥放进测试夹具。

## 高级设置

账号和分组偏好由本安装、成员与分组共同派生的摘要索引。另存不含分组的本机账号摘要，用于识别最后使用的分组已失效。旧记录只能识别仍可访问的分组。退出清除成员会话和相关渠道，只保留摘要、默认模型 ID 和可选的推理档位，最多 64 条。恢复默认会清除此表。再次连接会检查模型是否仍然存在。旧版本已保存的选择也能在退出时转入偏好表。

- 每个渠道的 `options` 包含连接参数和模型默认值。`overrides` 按模型 ID 保存独立参数。保存模型表单会单独记录整套模型参数，空项回到自动值。恢复渠道默认会删除单独记录。用户明确填写的温度只补入缺少 temperature 的请求。
- 服务声明的上下文和输出上限单独展示。估算输入预算是已知窗口减去填写的最大输出，包含系统消息、历史、工具和文件。服务声明的输出上限本身不会被写入推理请求。
- 子代理通过 `ctx.settings.describe` 和 `ctx.settings.mutate` 读写 `subagent-model-selection-settings`。写入携带修订号。`defaultModel` 只影响未明确选模的新独立子任务。分叉沿用原会话。开启 `enabled` 后，Agent 可从 `allowedModels` 选用模型。定制面板最多选 64 项，原生渠道混合池交给原生设置管理。删除渠道或刷新目录后清理失效的定制引用。
- 子模型和主模型可用不同渠道。分派的提示词、上下文及工具结果可能发送给不同供应商。调试时应验证目标模型收到的实际请求，并核对相应的额度消耗。

可参阅[模型设置](../docs/user/guide/providers.zh.md)、[插件市场](../docs/user/guide/plugin-market.zh.md)、[配置目录](../docs/config-catalog.zh.md)和[会话控制](../docs/user/session-control.zh.md)。上下文压缩沿用 compaction-basic 和工具结果裁剪。查看日志或会话轨迹前检查敏感信息。

首次启动自动创建 `profiles/web/cordis.patch.yml`。退出应用后可编辑该文件。上游按行 ID 替换完整 config，请对照 `packages/bundle/base/cordis.patch.yml` 和 `packages/bundle/web-app/cordis.patch.yml`。以下是系统提示词的一个配置行，合并时保留现有语言和工作区配置，注意统一使用 YAML 列表或 JSON 数组。

```yaml
- id: system-prompt
  config:
    personaPrefix: >-
      你是使用 {{model}} 的编程助手。修改代码前先了解项目约定，完成后报告验证结果。
```

## 验证与发布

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

桌面测试需要图形会话和可用的系统凭证存储。它在临时目录启动应用，使用独立测试条目和仅回环的调试连接，结束时清理。测试覆盖桌面授权边界、第三方渠道、参数校验、流式工具调用、独立子代理、会话切换和重启。也可执行 `node code2api/tests/desktop.mjs --installed "/path/to/executable"` 验证已安装可执行文件。`--emulated` 延长仿真环境的等待时间。常规启动无需调试端口。

测试模型只在测试中提供固定响应。平台检查仅解析六种目标依赖。发布前还要用隔离的成员测试环境核对密码加密、动态码、刷新轮换、退出撤销、额度、默认分组、首次选择及再次登录，并在目标系统验证安装、升级、启动及卸载。切勿将个人凭据或测试数据库打包。

## 构建系统安装程序

在 GitHub Actions 选择 [Package Code2Api DSH](../.github/workflows/code2api-package.yml) 和 `code2api` 分支。将 `release_tag` 留空即可只打包。三个系统并行构建。每个系统的产物包含 x64、ARM64 两份安装包和一份 `SHA256SUMS.txt`。请在七天内从该次运行页面下载。

要发布，在 `release_tag` 中填写带 `v` 前缀的 [package.json](package.json) 版本号，点击 **Run workflow**。在 macOS 上也可用有写权限的账号登录 GitHub CLI，双击 [publish.command](publish.command)。脚本提交远端分支的发布任务后即退出。在仓库根目录运行 `./code2api/publish.command --check` 可进行只读检查。

此工作流的发布功能仅限私有仓库 `kele-lega/Code2Api-DSH`，分支最新提交必须与打包时一致。脚本校验六个安装包，连同总校验表上传到草稿，逐一核对 GitHub 附件的大小和 SHA-256 后发布。上传中断时，请在产物有效期内从原任务选择 **Re-run failed jobs**。脚本会复用校验一致的文件。遇到冲突的版本、草稿或已上传文件时会停止发布。

在 macOS 或 Linux 准备 Bash、Git、curl、npm、tar、unzip 和仓库开发依赖。先运行上述源码构建。按系统选择目标，处理器可取 `x64` 或 `arm64`。

```sh
pnpm run installer:code2api --target darwin-arm64
pnpm run installer:code2api --target linux-x64
pnpm run installer:code2api --target win-x64
```

- macOS 需要 Xcode 命令行工具以及 ditto、plutil、codesign、pkgbuild 和 productbuild。构建过程生成本地临时签名。对外可信发布还需开发者证书、安装包签名和公证。
- Linux 需要 dpkg-deb 和 GNU coreutils。安装后 Chromium 沙箱辅助程序应由 root 拥有，权限 4755。桌面测试使用普通用户。
- Windows 安装程序可在 Linux 上通过 NSIS 3.11 构建。x64 安装器使用 amd64-unicode，ARM64 使用兼容的安装器并安装原生 ARM64 程序。支持 `/S` 静默安装。如需指定目录，请把不带引号的 `/D=D:\Code2Api DSH` 放在命令末尾。静默安装与图形向导使用相同的目录检查。分发前可另行添加发布者签名。

`installer:code2api` 默认写入 `dist/installers`，包含安装程序及其 SHA-256。`--out DIR` 可指定输出目录。`--cache DIR` 从本地读取对应的 Node 和 Electron 官方归档，依赖包仍需 npm 缓存或网络。校验值来自 `runtime/node.json` 和锁定版本 Electron 的 checksums.json。npm 按目标系统和架构安装，禁用安装脚本。`pack:code2api` 仅暂存 Host 文件。

跨机器打包时增加 `--prepare-only`。保留权限和符号链接传输生成的目标目录，再在对应的打包主机进入该目录执行 `bash package.sh`。将所有安装程序放到同一个新目录，核对版本并生成 `SHA256SUMS.txt`。

发布单个目标可在干净的 Git 提交上运行 `pnpm run release:code2api --target darwin-arm64 --out dist/release-mac-arm64`。省略目标会依次构建六个安装包，需要同一主机提供所有打包工具。`--preview` 用于本地试包。发布脚本拒绝覆盖已有目录，成功后一次性移入全部产物。推送对应提交和标签后，把安装程序和校验表附加到 GitHub Release 并下载校验。
