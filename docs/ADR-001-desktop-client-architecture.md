# ADR-001: 跨平台桌面客户端架构选型

- 状态：**已接受**（2026-08-14）
- 决策人：用户 + 主智能体
- 关联文档：[DESIGN.md](./DESIGN.md)

## 背景（Context）

DeepSeek Harness (DSH) 是 DeepSeek 开源的插件化 Agent 运行时。本机已运行 `dsh web`，监听
`http://127.0.0.1:3080`，通过 Typert RPC 网关（`/api`，HTTP POST unary）加两条只下行的
WebSocket 流（`/api/events.mux`、`/api/events.host`）与客户端通信；信任栅栏 = 回环地址，
当前无认证层。

用户需求（已逐项确认）：

| 维度 | 结论 |
|---|---|
| 形态 | 桌面窗口 App（dock 图标、Cmd+Tab），不要"每次开浏览器" |
| 耦合 | **远程客户端**：独立进程连接常驻的 `dsh web` (127.0.0.1:3080) |
| 技术栈 | TypeScript |
| 范围 | 全功能：会话 CRUD、流式对话、工具审批、工作区浏览、子代理/Goal 状态、设置、模型选择 |
| 平台 | 跨平台（macOS / Windows / Linux） |
| 定位 | 日常主力工具（可靠性优先） |

## 备选方案（候选架构 A/B/C/D）

按 Design It Twice 方法论，4 个并行设计各带强制约束产生，随后经主智能体交叉验证：

- **A** Electron + 渲染进程直连 + 最小 Cordis 挂官方协议三件套（最大化复用）
- **B** Tauri 2.x + Rust 核心 + 协议全自研（轻量原生）
- **C** Electron + 主进程持连接 + 精简自研 Typert 客户端（稳健工程化）
- **D** Electron + WebContentsView 嵌入官方 UI + 原生壳增强（混合壳）

交叉验证的关键事实（直接读本机 `node_modules` 编译产物）：

1. `@deepseek-ai/dsh-client-connection` 的 `AbstractApiClient` 是**同构纯类**：
   零 Node 依赖、浏览器可 import，且显式支持 Node 无浏览器环境（"no-location env (Node) =
   fake authority"）。协议不变量（rpcId 铸造、四象限信封、zod 解析）全部收口其中。
2. 两条下行流的**帧 schema 以 zod 形式随包分发**（`muxFrameSchema` / `hostFrameSchema`），
   不存在"私有协议需逆向"的问题。
3. `@deepseek-ai/dsh-api-remotes` README 明言：客户端 face 不依赖 React，
   "Web 或未来的 TUI 只要提供同一份不依赖 React 的 `ctx.remote` 约定，均可复用"。
4. 官方 UI 无 CSP / X-Frame-Options / frame-ancestors 响应头（D 方案无嵌入障碍，
   但 D 本质是"套壳浏览器"，与用户核心诉求冲突，被否决）。

## 决策（Decision）

**采纳架构 R：C 的进程骨架 + A 的协议复用策略**

> Electron + 主进程（Node）持全部连接 + 复用官方协议三件套（最小 Cordis 运行时）+
> React 自绘 UI + typed IPC 桥。

- 连接归属：**主进程**。渲染进程崩溃不丢连接，无窗口时通知/托盘仍可用（C 的可靠性论点）。
- 协议实现：**零自研**。主进程内以最小 Cordis 运行时挂载官方
  `dsh-typert-registry` + `dsh-client-connection`（子类化 `AbstractApiClient`，
  覆盖 `resolveBase()`）+ `dsh-api-gateway/client` + `dsh-api-remotes`(client face)
  （A 的复用论点 + 交叉验证 1/2/3）。
- UI：自写 React + Zustand，经 `contextBridge` + typed IPC 与主进程通信。
- 项目位置：**独立目录** `~/Desktop/dsh-desktop`（与 DSH 安装解耦）。

## 后果（Consequences）

正向：

- 协议面最小化，版本契约由官方 zod schema + 生成式 InvocationDescriptor 承载
- 可靠性满足"日常主力"定位（主进程连接、重连状态机、崩溃恢复）
- 真客户端体验（自绘 UI，非 webview 套壳）

负向 / 需接受：

- Electron 安装包 ~100MB 级（对比 B 的 ~10MB，换来自研成本与三平台 WebView 兼容矩阵的免除）
- `dsh web` 必须常驻（启动引导页处理未运行场景）
- **版本对齐要求**：官方 remote 是生成式的，client/host 版本错位即 `$mount` 签名不匹配
  → lockfile 与 dsh 安装同版本对齐 + `host.describe` 版本断言 + CI 契约测试
- 官方包"壳依赖收紧"风险（`location` 推断、`__DSH_BOOT__` 注入点等）
  → 适配集中单文件 + 无壳冒烟测试 + 保留 fork 三件套备用路线

## 明确的否决项

- **B（Tauri/Rust 自研）**：交叉验证表明协议可复用，自研风险收益比不成立；
  且系统 WebView 三平台碎片化对"日常主力"不友好。
- **D（嵌入官方 UI）**：功能最快但违背"不要浏览器体验"的核心诉求。
