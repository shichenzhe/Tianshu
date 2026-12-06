# 天枢新人上手指南（Onboarding）

> 你在维护一个 AI 助手桌面应用及其三端生态。本篇是从 clone 到改出第一个 bug 的最短路径——写给第一次接触本仓库的开发者。
>
> 查术语去 [glossary](architecture/glossary.md)，查注释代号去 [specs 导读](superpowers/specs/README.md)。本篇只管上手，不追求全。

## 1. 你在维护什么

**四端角色**（最易混淆的地基，详见 glossary §一）：

| 角色 | 物理位置 | 一句话 |
|---|---|---|
| 桌面端（控制端 UI） | `apps/tianshu-desktop` | Electron 应用，单 UI 可切换本地/远程主机 |
| 无头端（被控端 A） | `apps/tianshu-server` | NestJS 服务端，独立部署，接受遥控执行 chat/graph |
| 桌面被控面（被控端 B） | 桌面端内 `electron/domains/face/` | 桌面开出的 HTTP/WS 面，供另一台桌面/移动端遥控本机 |
| 中继 relay | `apps/tianshu-server/src/relay/` | WS 中继 + 运营控制平面，多租户 |

monorepo 布局：`apps/tianshu-desktop`（主战场）、`apps/tianshu-mobile`（Expo 遥控端）、`packages/tianshu-protocol` + `packages/tianshu-core`（三端共享）。npm workspaces 管理。

## 2. 环境与安装

- **Node 22**（CI 钉死的版本）、npm workspaces
- 先全局安装 node-gyp（better-sqlite3 原生编译需要）：`npm i -g node-gyp`
- 仓库根 `npm install`：根 `allowScripts` 白名单会自动跑 14 个包的 postinstall（含原生自愈）
- 安装失败或缺原生件：`npm run setup:native`（三件套一次验齐/修好：主树 Electron ABI、node-ABI 副本、mobile nativewind，分级报告）
- 用户数据根：`~/.tianshu`（开发态 `dev/` 分组、生产 `app/` 分组；环境变量 `TIANSHU_DATA_ROOT` 可覆盖——测试即靠它隔离）

## 3. 跑起来

```bash
npm run dev                 # 桌面端（根委托 apps/tianshu-desktop）
```

首启会要求注册账号（本地 SQLite，`~/.tianshu/dev/database/local.db`）。

```bash
npm run start:dev -w apps/tianshu-server    # 无头服务端（NestJS watch）
npm run start -w apps/tianshu-mobile        # 移动端（Expo，android/ios 子命令挂模拟器）
```

## 4. 五分钟代码地图

### apps/tianshu-desktop（主战场）

```
electron/            主进程（后端）
  Application.ts     应用装配入口——各域 IPC 注册的调用点
  main.ts / preload.ts
  domains/           业务域后端（entity + repo 仓储模式；每域文件头有注释导读）
  commons/           公共工具（日志、Prisma 客户端、ipc-channels 白名单、路径解析）
  infrastructure/    Prisma、迁移注册表 v1..v17、版本管理
src-react/           渲染端（前端 React）
  routes/            React Router（Hash 模式，JWT 认证守卫）
  domains/<域>/       api/ + components/ + views/ + store/ 四件套
  lib/ipc.ts         统一 IPC 出口（自动附登录 token）
  i18n/locales/      zh-CN + en-US 双语
prisma/schema.prisma 38 张表
tests/               单测 + E2E 冒烟（console/ 下 e2e-*.ts）
```

### packages/tianshu-protocol —— 三端契约单源

纯类型 + 常量（chunk/blocks/send 契约、中继帧、事件与能力常量），零运行时依赖。

### packages/tianshu-core —— 三端共享核心逻辑

chat 纯函数（blocks 序列化、历史截断、runChatStream 工具循环）、图引擎（`graph-schema` → `graph-executor/node-support` → `executor` → `node-handlers/` 四层）、uitest 执行核、专家市场数据（`expert-market/`）。peer 依赖 @langchain/*。

### apps/tianshu-server —— 无头被控端

`src/modules/`（21 个业务域，controller+service+repository+entity 四件套）、`src/core/`（chat 引擎域：chat-runner、graph、tools）、`src/relay/` + `src/relay-admin/`（中继与运营面，独立进程独立库）。

### apps/tianshu-mobile —— 遥控端

`src/app/`（expo-router 路由即 screens）、`src/logic/`（纯函数+测试）、`src/store/`（zustand）、`src/transport/`（direct/relay 双模传输）。

## 5. 一条消息的旅程（10 层实勘链路）

```
src-react/domains/ai/chat/components/ChatInput.tsx        用户输入（1592 行，引用 token 解析）
→ chat/hooks/use-chat-send.ts                             invoke chat:send + 订阅 chat:stream
→ domains/ai/api/chat.api.ts  ChatApi.send                通道封装
→ src-react/lib/ipc.ts  invoke()                          统一出口，自动附 token
→ preload.ts 白名单校验                                    ipc-channels.ts 三数组单一事实源
→ electron chat.service.ts  handleUser("chat:send")       编排门面
→ send → sendRound → streamAndPersist                     streamAndPersist 在五模块之一
   （chat-stream-orchestrator.ts，Deps 注入）
→ 回程事件 chat:stream:<sessionId>                        双源：本地 / 远端 server:chunk:
→ chat.api.ts  onChatStream → store/stream-buffer.ts      节流缓冲
→ chat.store.ts（zustand）
→ ChatView → ChatPane → MessageItem → WidgetRenderer     分发 MarkdownView/ToolCallCard 等十余种卡片
```

**阅读提示**：`chat.service.ts` 是编排门面（2066 行，AR-T5 五刀拆分后终态）。上下文组装 / 辅助补全 / 审批恢复 / 流式落库 / 工具集分别在 `chat-context-assembly` / `chat-aux-completions` / `chat-approval-resume` / `chat-stream-orchestrator` / `chat-toolset` 五模块——文件头有导读与委托关系图。server 端同构五模块在 `apps/tianshu-server/src/core/chat/`（OM 批 S4 拆出，同名可对照）。

## 6. 改东西的三条模板路径

### 6.1 加一条 IPC 通道（四步）

1. `electron/commons/ipc-channels.ts` 白名单加通道名（`IpcInvokeChannel` 类型自动推导）
2. 域内注册 handler——各域 `registerXxxIpc()` 由 Application.ts 装配调用，或 service/repo 构造器内注册。**反查一个通道的实现在哪**：全局 grep 通道名字符串
3. 前端 `src-react/domains/<域>/api/*.api.ts` 加方法（一律走 `lib/ipc.ts` 的 invoke，禁裸 `window.ipcRenderer`）
4. 若涉及新的主进程事件推送给远程端：主进程 `server:event` 转发白名单必须同步补（remote 场景极易漏，有事故前科）

### 6.2 加一张表 / 一列

1. `prisma/schema.prisma` 加模型或列
2. `electron/infrastructure/migrations/` 注册表加 version step（幂等 SQL；**发布后禁改既有步骤**，只新增）
3. `electron/Constants.ts` `DB_VERSION` +1
4. 域内 entity / repo 跟进；涉及双份文件（desktop ↔ server 同构仓储）先跑 `npm run check:drift` 看基线
5. 测试用 `TIANSHU_DATA_ROOT` 隔离（tests/setup.ts 已全局设）

### 6.3 加一条 i18n 文案

1. `src-react/i18n/locales/zh-CN/<ns>.json` 与 `en-US/<ns>.json` **两份同任务内加**（禁止硬编码用户可见文本）
2. 组件里 `t("ns:key")`；`useCallback`/`useMemo` 内用 `t` 必须把 `t` 加入依赖数组
3. 公共文本（确定/取消/删除）放 `common` 命名空间

## 7. 验证你的改动

| 改动面 | 命令（仓库根执行） |
|---|---|
| 桌面端 | `npm run test`（先 desktop 后 packages） |
| 共享包 | `npm run test:packages` |
| server | `npm run test -w apps/tianshu-server` |
| 全仓静态 | `npm run lint && npm run typecheck` |
| 双份文件巡检 | `npm run check:drift`（改 desktop/server 任一侧**前后**都要跑） |
| E2E | `npm run test:e2e:server / graph / bridge / ui / uitest / relayE2E`（server 冒烟 / graph 通道 / 桥路 / 真浏览器 / relay 四链路抓帧） |

CI：push 后三 OS 矩阵（mac/ubuntu/windows）+ server/mobile 独立 job 自动跑（`.github/workflows/ci.yml`）。

## 8. 常见坑（每条都有事故前科）

- **双 ABI**：主 node_modules 的 better-sqlite3 是 Electron ABI，`apps/tianshu-desktop/.native-node/` 是 node-ABI 副本（vitest 用）。**永远不要手动 `npm rebuild better-sqlite3`**——会毁掉另一端。坏了跑 `npm run setup:native`
- **根目录裸跑 `npx vitest` / `npx jest` = 全仓假红**：根守卫配置会直接 throw 并给出正确命令（`npm run test` / `npm run test -w apps/tianshu-server`）
- **packages/*/src 改动后**：desktop 经 alias 直引源码即时生效；server/mobile 经 workspace 链接消费 **dist**——必须重建（`npm --prefix packages/tianshu-core run build`，或 server 侧 `npm run sync:core`）。合并含 packages 变更的分支后同理（post-merge hook 会自动刷，失败大声看输出）
- **desktop ↔ server 双份仓储（57 对）**：改任一侧先跑 `check:drift`；有意分叉用 `npm run check:drift -- --rebase` 重置基线并人工复核
- **Windows 跨平台**：禁 chmod 权限位 / SIGTERM / 路径分隔符假设（存量 54 用例平台假设是已知测试债）
- **子进程收割**：macOS 上 exec() 丢 detached 的坑已入 memory；新起长驻进程须 `spawn("/bin/sh", ["-c", ...])` 自建
- **未经允许不启动长驻服务**（expo/dev server 等）是本仓协作纪律；杀进程同样先征得同意

## 9. 求助地图

| 困惑 | 去处 |
|---|---|
| 术语混淆（server 七义 / graph 五名 / approval 七名…） | [docs/architecture/glossary.md](architecture/glossary.md) |
| 注释里的代号（R62 / T15 / HD-T3 / AR-T5…） | [docs/superpowers/specs/README.md](superpowers/specs/README.md) |
| 欠账与冻结规则（开新批前 P0 须清零） | [docs/architecture/complexity-budget.md](architecture/complexity-budget.md) |
| 模块技术方案（13 篇基线快照 + 索引） | [docs/design/README.md](design/README.md) |
| 本指南没覆盖的 | [docs/README.md](README.md) 文档地图 |

---

*本指南是活文档：踩到新坑、发现新入口，请随手增补——你上个月踩的坑就是下个新人的第 8 节。*
