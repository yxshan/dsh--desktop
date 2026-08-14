# DESIGN: DSH Desktop 客户端详细设计

> 配套决策记录：[ADR-001](./ADR-001-desktop-client-architecture.md)
> 架构：Electron + 主进程连接 + 官方协议三件套复用 + React 自绘 UI + typed IPC

## 1. 目标与非目标

**目标**
- 跨平台（macOS / Windows / Linux）桌面窗口 App，真客户端体验（非 webview 套壳）
- 远程连接常驻的 `dsh web`（127.0.0.1:3080），协议面零自研
- 全功能：会话 CRUD、流式对话、工具审批、工作区浏览、子代理/Goal 状态、设置、模型选择
- 日常主力级可靠性：主进程持连接、断线重连、渲染崩溃不丢连接、原生通知、托盘

**非目标（第一版）**
- 不内嵌/管理 dsh 运行时（`dsh web` 由用户另行启动，客户端负责探测与引导）
- 不做认证层（沿用回环信任栅栏；`--host 0.0.0.0` 场景不在支持范围）
- 不重写官方协议（依赖官方 zod schema + 生成式 InvocationDescriptor）

## 2. 系统上下文

```
┌─ dsh-desktop (Electron App) ─────────────────────────────────────┐
│                                                                   │
│  Main Process (Node)                 Renderer (Chromium)          │
│  ┌─────────────────────────────┐     ┌────────────────────────┐   │
│  │ client-runtime (最小 Cordis) │     │ React + Zustand        │   │
│  │  ctx.typert (registry)      │◄────│  UI 组件树              │   │
│  │  ctx.connection (官方client)│ IPC │  store（事件投影）       │   │
│  │  ctx.remote (api-remotes)   │     │                        │   │
│  ├─────────────────────────────┤     └───────────┬────────────┘   │
│  │ DesktopConnection（子类化    │                 │ contextBridge  │
│  │  AbstractApiClient + ws 载波)│◄────────────────┘ + typed IPC   │
│  │ 重连状态机 / 事件扇出/环形缓冲│                                  │
│  │ 探测器 / 通知 / Tray / 单实例 │                                  │
│  └───────────────┬─────────────┘                                  │
└──────────────────┼────────────────────────────────────────────────┘
                   │ fetch POST /api（Typert 信封）+ WS /api/events.{mux,host}
                   ▼
        ┌──────────────────────────┐
        │ dsh web @ 127.0.0.1:3080 │  （独立 Node 进程，用户启动）
        └──────────────────────────┘
```

## 3. Monorepo 布局（pnpm workspace + electron-vite）

```
dsh-desktop/
├─ apps/
│  └─ desktop/            # Electron main + preload（薄壳，不做业务）
│     ├─ src/main/        # 窗口、托盘、通知、单实例、探测、IPC 宿主
│     ├─ src/preload/     # contextBridge 白名单暴露（窄门面）
│     └─ src/renderer/    # React 入口（引导页/主界面）
├─ packages/
│  ├─ client-runtime/     # ★ 核心深模块：Cordis 装配 + DesktopConnection
│  ├─ protocol/           # IPC channel 常量 + 全部请求/响应/事件 TS 类型
│  └─ ui-react/           # React 组件 + Zustand store（只依赖窄门面）
├─ docs/                  # ADR、设计文档
└─ package.json           # workspace 根
```

依赖策略：
- `client-runtime` 依赖官方包：`@deepseek-ai/cordis`、`@deepseek-ai/dsh-typert-registry`、
  `@deepseek-ai/dsh-client-connection`、`@deepseek-ai/dsh-api-gateway`(client 面)、
  `@deepseek-ai/dsh-api-remotes`(client 面)。
- **版本对齐**：这些依赖的版本必须与用户本机 dsh 安装版本一致（`host.describe` 返回的
  host 版本号需满足客户端声明的 semver 区间，否则引导页提示升级）。
- 不依赖（明确绕过）：`dsh-client-modules`、`AppWebEntry`、`dsh-client-runtime`（web 壳专属）。

## 4. 主进程连接层（client-runtime）

### 4.1 最小 Cordis 装配（`createClientRuntime.ts`，官方注入链的忠实复刻）

```ts
const ctx = new Context();
ctx.plugin(typertRegistry);            // 提供 ctx.typert
ctx.plugin(desktopConnectionPlugin);   // 提供 ctx.connection（自写薄体，见 4.2）
ctx.plugin(gatewayClient);             // inject: ['typert','connection'] → ctx.remote
ctx.plugin(remotesClient);             // inject: ['remote'] → $mount 官方贡献
await ctx.start();
// ctx.connection.start({ ... }) → 开双 WS → api.describe 握手 → onConnected(HostDescription)
```

### 4.2 DesktopConnection（唯一自写协议代码，全部集中于此）

关键适配点（A 方案源码核实 + 主进程语境修正）：

1. **子类化 `AbstractApiClient`**：`resolveBase()` 官方实现读 `location.origin`；
   主进程无 location，走其"fake authority"路径——显式提供
   `baseUrl = 'http://127.0.0.1:3080'`（或探测到的端口）。
2. **载波**：官方浏览器载波用全局 `WebSocket`；主进程用 `ws` 包实现等价的
   `readWebSocket(MUX_EVENTS_PATH/HOST_EVENTS_PATH)`，帧解析直接复用随包分发的
   `muxFrameSchema` / `hostFrameSchema`（zod）。
3. **RPC 上行**：按官方 `ClientConnectionRpc` 契约实现 `connection.rpc.call('/api', endpoint, args)`
   （POST + rpcId 信封，约 25 行），复用官方类型。
4. **连接生命周期**：官方 `ConnectionController` 语义——generation 切换、重连指数退避、
   旧代帧丢弃、dispose 链——用官方导出类型，薄体编排。
5. **事件扇出**：下行帧归一化后写入主进程侧环形缓冲（30s）+ 按 `seq` 去重，
   供渲染崩溃恢复时回放对齐。

### 4.3 主进程其余职责

- **探测器**：启动及运行中周期探测 `GET /api`（或 `host.describe`）；未运行 → 引导态，
  渲染进程展示"启动 dsh web"引导 UI（含命令提示），指数退避（2s 起）自动重探。
- **IPC 宿主**：实现 `protocol` 包定义的 channel；向所有窗口扇出 `event:push`。
- **原生能力**：通知（审批/任务完成，窗口失焦兜底）、Tray（常驻 + 快速入口）、
  单实例锁（二次启动聚焦已有窗口）、窗口状态记忆。

## 5. IPC 契约（packages/protocol）

所有 channel 用泛型 `createIpcInvoker<Channels>()` 封装，main 实现与 renderer 调用共享类型。

| Channel（invoke，双向） | 语义 |
|---|---|
| `connection:status` | 连接状态查询（disconnected/connecting/ready） |
| `connection:snapshot` | 全量快照（会话/Agent/Goal/设置），崩溃恢复与重连后对齐用 |
| `host:describe` | Host 描述（版本/能力），UI 能力集判定 |
| `session:list` / `create` / `rename` / `delete` | 会话 CRUD |
| `message:send` / `message:cancel` | 发消息 / 取消流式 |
| `approval:list` / `approval:respond` | 审批列表 / 通过·拒绝 |
| `fs:list` / `fs:openPath` / `host:pickDirectory` | 工作区浏览 |
| `goal:list` / `agent:list` / `settings:get` / `settings:set` / `model:list` / `model:select` | 其余业务透传 |
| **`event:push`（main→renderer，唯一下行）** | 载荷为带 `seq` 的类型化事件；token 级事件在 main 侧**批量合并**（≥N 字符或 50ms 节流）后发送 |

## 6. 渲染进程（packages/ui-react）

- **store**：Zustand。事件投影模式——`event:push` 增量更新，不重复全量拉取。
- **引导页**：`connection:status != ready` 时展示：dsh web 未运行引导 / 重连中。
- **主界面**（客户端风格，非 webview）：
  - 左侧：会话列表（新建/重命名/删除/搜索）+ Tray 入口
  - 中部：对话流（Markdown 渲染、流式增量、工具调用卡片）
  - 右侧/抽屉：子代理、Goal、Job 状态
  - 设置面板：模型选择、凭据（只读转发，写操作走 `host:pickDirectory` 类原生流程）
- **审批交互**：`approval:list` 弹审批卡片（含工具参数/工作区上下文）；窗口失焦时 main
  已弹原生通知兜底。

## 7. 关键流程

### 7.1 启动握手与"dsh web 未运行"引导
探测 `host.describe` → 成功：建连（双 WS + describe）→ `connection:status=ready` →
拉 `connection:snapshot`。失败：引导态 + 指数退避重探，成功自动切入。

### 7.2 会话列表
`session:list` → RPC unary → 渲染；此后靠 `event:push`（session.created/updated/deleted）增量。

### 7.3 发消息与流式渲染
`message:send` → RPC 发起 → 下行 mux 帧 → main 归一化 + 批量合并 →
`event:push` → store 追加 → React 渲染。`message:cancel` 走 respond 语义取消。

### 7.4 工具审批
下行审批事件 → main 登记 pending + 原生通知兜底 → `event:push` → 审批卡片 →
`approval:respond` → RPC respond → host 恢复挂起调用 → 状态经下行流回推关闭。

### 7.5 断线重连
WS close/心跳超时 → `DISCONNECTED → BACKOFF(指数+抖动) → HANDSHAKE → READY`。
重连成功：先 `connection:snapshot` 全量对齐，再回放环形缓冲（seq 去重）。
渲染崩溃：main 保持连接，仅重载 renderer；恢复时先快照后续订。

## 8. 版本对齐与契约测试（CI）

- **lockfile 对齐**：`client-runtime` 的官方依赖版本与 dsh 安装同版本（`pnpm approve` 流程）。
- **版本断言**：`host.describe` 返回的 host 版本必须落在客户端声明区间，否则引导页提示。
- **无壳冒烟测试**：纯 Node 环境跑"装配 + describe + session.list"（无 Electron、无 DOM），
  防官方包悄悄依赖 web 壳注入点。
- **golden 契约测试**：从官方 zod schema 提炼请求/响应 fixture，锁定协议行为，
  dsh 升级先跑回归。
- **升级策略**：宁可落后一个 minor，不跨 major；官方协议变更先验证再升级客户端。

## 9. 官方演进应对策略（GUI 与协议解耦）

核心认知：官方有两套**独立演进**的东西，必须分开对待——官方 GUI 与官方协议。

### 9.1 官方 GUI 改版 → 完全解耦（零影响）

本客户端**不使用官方 GUI**：自绘 React UI 直接对协议说话。官方 `dsh-web-frontend`
的任何改版（界面翻新、V2/V3 重设计）只改他们的 React 组件树，客户端**不需要任何改动**。
这是选 R 架构（而非 D 套壳方案）的核心收益之一。

### 9.2 官方协议改版 → 四道防线

协议是唯一耦合点，但客户端是官方协议的**消费者而非实现者**：

1. **升级依赖即适配**：协议变更由官方包承载（zod schema / `AbstractApiClient` /
   生成式 InvocationDescriptor），客户端升级依赖即可，无需重写任何解析/封包代码。
2. **`host.describe` 版本断言**：握手时校验 host 版本是否落在客户端声明区间；
   超区间 → 引导页提示"请更新 dsh-desktop"，**永不静默错乱**。
3. **契约测试**：golden fixtures 锁定协议行为，每次发布前回归——协议变更测试先红后绿。
4. **适配隔离 + fork 备选**：自写协议代码（~30 行）收敛在 `createClientRuntime.ts` 单文件；
   若官方包收紧为仅服务自家 web 壳，fork 三件套成本可控。

**最坏情况剧本**：官方 0.2.0 改动消息流帧格式 → 用户升级 dsh web 到 0.2.0 →
客户端握手断言拦截 → 提示升级 → 更新 dsh-desktop（官方依赖同步升 0.2.0）→
契约测试通过 → **UI 仍是自己的样子，零改动**。

### 9.3 加固措施（可选，按需引入）

- **能力协商**：不只比版本号，用 `describe` 返回的能力标志**逐项开关 UI 功能**——
  协议增量演进不破坏旧客户端。
- **未知类型降级渲染**：消息流出现不认识的新内容块 → 通用兜底渲染，不白屏。
- **自动更新通道**：接入 electron-updater，dsh web 升级后客户端自动检测/提示更新，
  避免手动装新版本。

## 10. 风险登记册

| 风险 | 等级 | 缓解 |
|---|---|---|
| 官方包某版本起依赖 web 壳注入点（location/`__DSH_BOOT__`/`__ModuleLoader__`） | 中 | 适配集中 `createClientRuntime.ts` 单文件；无壳冒烟 CI；保留 fork 三件套备选 |
| client/host 版本错位（生成式 remote 签名不匹配） | 中 | lockfile 对齐 + describe 版本断言 + 契约测试 |
| WS 只下行无重放游标，重连窗口丢事件 → UI 漂移 | 中 | 快照对齐 + 环形缓冲回放 + seq 去重；预留游标接口 |
| IPC 桥序列化成为流式渲染瓶颈 | 低 | token 级事件批量合并 + 节流 |
| 三平台差异（通知 API、单实例、窗口行为） | 低 | Electron 官方封装 + 平台分支收口在 main |
| 官方 GUI 改版（界面翻新/重设计） | 无 | 架构性隔离：客户端自绘 UI，不依赖官方 GUI（§9.1） |
| 官方协议改版（帧/信封/descriptor 变更） | 中 | 四道防线：升依赖 + describe 断言 + 契约测试 + 适配隔离（§9.2） |
| 消息流出现未知内容块 | 低 | 通用降级渲染，不白屏（§9.3） |

## 11. 里程碑

- **M0 脚手架**：pnpm workspace + electron-vite + TS 严格模式 + protocol 包骨架
- **M1 连接层**：`client-runtime` 装配 + DesktopConnection + 探测/引导态 + 无壳冒烟测试
  - ✅ 已完成（2026-08-14）：`DesktopConnection`（官方 `AbstractApiClient` 子类：`resolveBase`→真实 baseUrl、`doFetch`→global fetch、`openMux/openHost`→`ws` 载波，帧解析复用官方 zod schema）+ 自建薄 `ConnectionController`（官方类未从 client 入口导出）+ 状态/快照/事件扇出；冒烟测试对真实 dsh web 通过。
  - **范围偏差（已记录）**：M1 未引入 Cordis——最小 Cordis 装配与官方 `ctx.remote` 挂载（api-gateway/client + api-remotes client face）顺延至 M2（需要 remote namespace 与转发 host 事件时）。`ctx.remote` 仅依赖 `connection.rpc.call('/api', endpoint, {args}, signal)`，`DesktopConnection.rpc` 已按此契约实现，M2 可直接挂载官方插件。
- **M2 聊天主循环**：会话列表 + 流式对话 + 发送/取消 + 审批卡片
  - ✅ 已完成（2026-08-14）：会话 CRUD（list/create/rename；**delete 因 v1 API 无此端点而移除**，会话删除归入 M3 工作区面板）、发送（`session.prompt` mode=queue）、取消（`session.cancel`）、流式渲染（`assistant/chunk` text/reasoning-delta → `message.delta`；`assistant/message` → 完成态；`tool/call`+`tool/result` 卡片合并）、历史回读（`session.history` → `ChatItem[]` 折叠）、审批（`approval/requested` 帧 rpcId 回显 → `api.respond` 允许/拒绝；`approval/resolved` 关闭卡片）。渲染端 reducer 按 step(turn:step) 合并流式占位。
  - 冒烟验证：`SMOKE_SEND=1` 对真实 dsh web 创建会话 → 发送「只回复两个字：收到」→ 收到 15 个 delta + 1 个组装完成的 assistant 消息 → 历史回读 4 项（过滤注入上下文后为 2 项）。`user/message` 只透传 `source.kind === 'user'` 的人类消息，注入上下文（runtime context/技能清单）不进入聊天面。
  - **范围说明**：官方 `ctx.remote`/Cordis 挂载仍顺延——聊天面所需会话/消息/审批均由 `IApiClient`（官方 `AbstractApiClient` 域方法）直接覆盖；`ctx.remote` 留待 M3 需要转发 host 事件与 Goal/插件清单 namespace 时引入。
- **M3 全功能**：工作区浏览、Goal/子代理/Job 面板、设置、模型选择、通知/托盘
  - ✅ 已完成（2026-08-14）：**工作区**面板（`workspace.list`/`create`/`archiveSession` 切换归档，`host/workspace-*` 事件同步）、**模型选择**（`session.models` 目录 → `session.selectModel`，会话头部下拉）、**子代理**面板（`subagent.list` per 会话，activity 指示）、**Goal**（`goal.create` + `session/projection` key='goal' 投影帧实时显示状态/轮次）、**app 壳**（单实例锁、托盘常驻、审批原生通知——窗口失焦时兜底）。
  - 冒烟验证：workspace.list（1 个工作区含 1 会话）、subagent.list（4 个子代理）、session.models（deepseek-official/deepseek-v4-flash，catalog 2 模型）全部真实通过。
  - **范围说明**：设置面板（`settings.describe` 配置面）与 Job 面板（`session/jobs` 帧）顺延至 M4；官方 `ctx.remote`/Cordis 继续顺延——会话/工作区/Goal/子代理/模型均被 `IApiClient` 一元方法 + 投影帧覆盖，`ctx.remote` 的转发 host 事件（`$on`）暂无 UI 消费方，留待需要时引入。
- **M4 打磨发布**：三平台打包（electron-builder）、自动更新、契约测试 CI 完善
  - ✅ 已完成（2026-08-14）：**设置面板**（`settings.describe` 脱敏分层视图：11 个命名空间、即时/重启生效标记、密钥槽位、revision；`settings.openDocument` 打开宿主配置文件）、**Job 面板**（`session/jobs` 帧 → 状态/详情/时间，真实捕获了会话内全部后台任务）、**单元测试**（node:test + tsx：映射 8 例 + 聊天 reducer 6 例，CI 可跑，无需宿主；测试真实抓到 tool-result 嵌套文本提取 bug）、**打包**（electron-builder 配置 + `dist:mac/win/linux` 脚本）、**自动更新**（electron-updater，`DSH_UPDATE_FEED_URL` 驱动，打包态生效）、**CI**（GitHub Actions：install/build/typecheck/test）。
  - 冒烟验证：`settings.describe` → writable=true, hasDocument=true, namespaces=11。
  - **环境备注**：pnpm 11 默认忽略依赖的构建脚本（`electron`/`esbuild` 的 postinstall），会导致 `pnpm rebuild electron` 与 run 前依赖校验以 exit 1 失败——已在 `pnpm-workspace.yaml` 用 `allowBuilds: { electron: true, esbuild: true }` 显式批准（pnpm 11 的审批配置在 workspace 文件，package.json 的 `pnpm` 字段已废弃）。
  - **网络备注**：Electron 二进制默认从 GitHub Releases 下载，部分网络（如国内）不可达导致 `ETIMEDOUT`；`.npmrc` 已配置 `electron_mirror=https://npmmirror.com/mirrors/electron/`，安装前如已有失败残留先 `rm -rf ~/Library/Caches/electron`。
  - **范围说明**：设置**写**面板（schema 驱动表单 + mutate）未做——当前提供只读视图 + 打开配置文件；`ctx.remote`/Cordis 始终未引入（`IApiClient` 一元方法 + 帧流覆盖全部需求面），如未来需要转发 host 事件（`$on`）再评估。
- **M5 同步缺口补齐**：会话重命名、question 帧、历史分页、图片附件
  - ✅ 已完成（2026-08-14）：**会话重命名 UI**（双击标题内联编辑，Enter 提交/Esc 取消/失焦提交，走 `session.rename`）、**question 帧**（`question/requested` → 问答卡片：单选/多选/自由文本/plan-review 意图通用渲染；响应回显帧 rpcId → `api.respond`，`question/resolved` 关闭卡片）、**历史分页**（`session.history` `beforeSeq` 游标，"加载更早消息"前置追加，记录 oldestSeq）、**图片附件**（原生文件选择 → base64 → `session.prompt` image 块；粘贴预览 chips；mediaType 白名单 png/jpeg/webp/gif）。
  - 测试：question 帧映射 +2 例（共 16/16）；冒烟 PASS。
  - **范围说明**：设置写面板（`settings.mutate` schema 表单）仍顺延；`question/requested` 的"取消"语义依赖宿主侧 abort（客户端不主动取消）。
- **M6 本地功能拓展 · 插件化基础**：plugin-core + storage-local + 命令系统 + 快捷键 + 主题 + 状态栏
  - ✅ 已完成（2026-08-14）：**`@dsh-desktop/plugin-core`**（轻量插件核心，DSH 贡献点思想：commands/keybindings/settings/panels/statusItems + activate/deactivate 生命周期 + FeatureContext（typed IPC/事件/设置/命令）+ overlay 插槽）；**`storage-local`**（main 进程 userData JSON，`storage:get/set` IPC 通道，客户端设置不碰 dsh web）；**`feature-commands`**（Cmd+K 命令面板 + 斜杠命令建议）；**`feature-shortcuts`**（Cmd+K/N/Shift+L/Esc → 命令）；**`feature-theme`**（system/light/dark + 强调色，CSS 变量重构 styles.css 全部主题色）；**`feature-statusbar`**（连接/会话/模型/会话数状态栏）；壳集成：插件安装/激活、overlay 插槽渲染、设置页"本地设置"区（由各插件 settings schema 聚合）。
  - 架构要点：功能包零直接依赖、只经贡献点通信；shell 自身也是插件（`app` 插件注册 session.new 等命令）；新功能 = 新包 + manifest 注册，壳零改动。
  - 测试 16/16、typecheck 8/8、构建 9/9。
  - ✅ 已完成（2026-08-14）：**上下文面板**（`feature-context`：header-actions 插槽"上下文 ▸"下拉——contextPressure 压力条、contextBreakdown 构成、permissions 权限、用量汇总；`/context` 命令；数据来自投影帧 → `context.updated` 类型化事件）、**Plan 模式**（`feature-plan-mode`：`app.planMode` 设置 + `plan.toggle` 命令 + `Cmd+Shift+P` + 状态栏徽章 + 输入框占位提示）、**Markdown 增强**（`feature-markdown`：highlight.js 代码高亮（主题感知 token 色）、diff 块着色、行内代码、可点击文件引用 → `host.openPath`）、**会话恢复**（`app.lastSessionId` 本地持久化，启动时恢复上次会话）。
  - 验证：构建 12/12、typecheck 12/12、测试 16/16。
- **M8 会话管理与生态**：✅ 已完成（2026-08-14）：**fork UI**（会话行 `⑂` 按钮 → `session.fork`（atSeq 可选）→ 自动选中新会话）、**自定义命令**（设置页 JSON 配置 `commands.custom`：`[{name, title?, message?|commandId?}]`——`message` 为宏（发送到当前会话），`commandId` 复用既有命令；自动并入 Cmd+K 面板与 `/` 斜杠建议）、**插件生态雏形**（`PluginHost.getInstalled()` 插件清单 + 设置页"已安装插件"面板展示每个插件的贡献点统计；SettingKind 新增 `textarea` 支持 JSON 编辑）。
  - 验证：构建 12/12、typecheck 12/12、测试 16/16。
- **M8 余项**：用户脚本执行（需宿主侧执行器，安全面评估后做）、插件市场雏形——待后续。

---

*本文档随实现推进持续维护；与官方包交互的细节以源码为准（`node_modules` 编译产物）。*
