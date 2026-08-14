# dsh-desktop

跨平台桌面客户端 for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)。
远程连接常驻的 `dsh web`（默认 `http://127.0.0.1:3080`），自绘 UI，协议面复用官方包。

架构决策与详细设计见 [docs/](./docs)（`ADR-001` + `DESIGN.md`，共 11 章）。

## 里程碑状态

| 里程碑 | 内容 | 状态 |
|---|---|---|
| M0 | workspace 脚手架 + electron-vite + protocol 包 + IPC 垂直切片 | ✅ 完成 |
| M1 | client-runtime 连接层（DesktopConnection + 控制器 + 冒烟测试） | ✅ 完成 |
| M2 | 聊天主循环（会话 CRUD/流式/取消/审批/历史） | ✅ 完成 |
| M3 | 全功能（工作区/Goal/子代理/模型选择/通知/托盘/单实例） | ✅ 完成 |
| M4 | 设置面板、Job 面板、单元测试、打包/自动更新/CI | ✅ 完成 |
| M5 | 同步缺口补齐（重命名/问答帧/历史分页/图片附件） | ✅ 完成（测试 16/16） |
| M6 | 本地拓展 · 插件化基础（plugin-core/命令面板/快捷键/主题/状态栏） | ✅ 完成（构建 9/9） |
| M7 | 上下文面板 · Plan 模式 · Markdown 增强 · 用量栏 · 会话恢复 | ✅ 完成（构建 12/12） |
| M8 | fork UI · 自定义命令（JSON 宏）· 插件清单 | ✅ 完成（构建 12/12） |

## 验证方式

```bash
pnpm build       # 全仓构建
pnpm typecheck   # 全仓类型检查
pnpm test        # 单元测试（映射 + 聊天 reducer，无需宿主）
# 真实协议冒烟（需要 dsh web 运行在 127.0.0.1:3080）：
pnpm --filter @dsh-desktop/client-runtime build
node packages/client-runtime/dist/smoke.js              # 只读
SMOKE_SEND=1 node packages/client-runtime/dist/smoke.js # + 一次真实发送
```

## 结构

```
apps/desktop           Electron 壳（main / preload / renderer）
packages/protocol      IPC 契约唯一事实源（channel 常量 + 类型 + typed invoker）
packages/client-runtime  主进程连接层（M1 实现，窄门面）
packages/ui-react      React UI（M2+ 实现）
docs/                  ADR + 设计文档
```

## 开发

```bash
pnpm install
pnpm dev              # electron-vite dev（需先启动 dsh web）
pnpm typecheck        # 全仓类型检查
pnpm build            # 构建
```

## 运行前置

客户端连接已运行的 `dsh web`：

```bash
dsh web               # 默认 127.0.0.1:3080
```

未运行时客户端会显示引导页（M1 起）。
