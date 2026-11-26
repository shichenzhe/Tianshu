# UI 测试执行轨道（uitest 域）设计

- 日期：2026-11-26
- 状态：brainstorm 已收敛（用户裁定一期终点=用例库+手动一键重放），待审定
- 参照：browser-use spec 2026-10-14（交互轨道，保留不动）；2026-11-24/25 两轮评审（现状差距分析 → 对比成熟方案 → 双轨道裁定）
- 前置：browser_use 四工具已上线（`electron/domains/ai/agent/browser-tools.ts`）；`scripts/smoke/lib.mjs` 已验证 playwright-core 在本仓库环境可用

## 1. 背景与目标

用户要用天枢做「AI Agent 驱动的自动化 UI 测试用例执行」。评审结论：现有 browser_use（webview + executeJavaScript 合成事件）适合交互浏览围观，不适合测试执行——合成事件 `isTrusted=false`、无 actionability 等待、无断言/取证/隔离、无人值守链路 NO_TAB。业界成熟解是 Playwright（CDP 真实输入、locator 自动等待、ariaSnapshot、trace、BrowserContext 隔离）。

**双轨道裁定**：轨道一（browser_use 交互浏览）原样保留；轨道二（本 spec）新建 Playwright headless 测试域 `uitest`。

**一期终点（已对齐）**：用例库 + 手动一键确定性重放——AI 在会话里生成结构化用例入库；用户随时重放，**零 LLM、零 token**；结果与取证落库可回看；失败可一键唤 AI 自愈。

### 一期非目标

- automation 定时回归挂接（二期）
- graph browser 节点（二期）
- tianshu-server 端执行 / CI 出口（二期）
- 凭据 vault（三期；一期登录态经 storageState 文件手动导入）
- 视觉回归（截图像素对比，三期）
- 用例导出 Playwright spec（三期）
- 多模态视觉断言（截图理解，三期）

### 反目标

- 改动 browser_use 四工具任何语义（交互轨道零回归）
- 「每次回归都在线烧 LLM」的执行模式——重放必须完全确定性
- iframe 内嵌进会话面板——测试轨道独立窗口/headless，不进 DetailPanel

## 2. 架构总览

```
会话（AI 在线）                        用例库页（用户手动，零 LLM）
  uitest_* 工具组                        一键重放
  ├ open → BrowserContext + page    ┌──────────────────────────┘
  │ snapshot(aria) / act /          │
  │ extract / expect / screenshot   │
  └ save_case(steps) ──落库──→ testCase(stepsJson)
                                   │
                    uitest-replayer（@tianshu/core 纯函数，注入 driver）
                                   ↓
                 testRun + testStepResult + 失败截图 artifact
```

核心单份：**步骤 schema + 步骤执行器**放 `packages/tianshu-core/src/uitest/`——AI 在线执行与确定性重放共用同一执行核（`runTestSteps`），playwright-core 以 peer 依赖由消费方注入。desktop 域（`electron/domains/ai/uitest/`）负责 IPC、落库、浏览器生命周期与装配；二期 server 端复用 core 直跑。

## 3. 数据模型（v2）

`DATABASE_VERSION` 1→2 + `script/v2/upgrade-table.sql`（快照指纹守卫照常）；schema 同步 Prisma。

```prisma
model testCase {
  id                  Int       @id @default(autoincrement())
  userId              Int
  workspaceId         Int
  name                String
  description         String?
  baseUrl             String?   // 被测系统入口，goto 步骤相对地址的基准
  stepsJson           String    // 步骤数组（@tianshu-core zod schema 序列化）
  tagsJson            String?
  enabled             Boolean   @default(true)
  storageStateRelPath String?   // 登录态文件相对路径（数据根 uitest/ 下；内容不落库）
  createdBySessionId  Int?
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt
  lastRunAt           DateTime?
  @@index([userId, workspaceId])
}

model testRun {
  id                Int       @id @default(autoincrement())
  caseId            Int
  triggerType       String    // replay | ai | heal
  status            String    // running | passed | failed | error
  passedSteps       Int       @default(0)
  failedSteps       Int       @default(0)
  totalSteps        Int       @default(0)
  durationMs        Int?
  sessionId         Int?      // ai/heal 触发时的会话；replay 为空
  stepsSnapshotJson String    // 执行时步骤快照（自愈/审计依据，用例后续改动不覆盖）
  error             String?
  startedAt         DateTime  @default(now())
  finishedAt        DateTime?
  @@index([caseId])
  @@index([startedAt])
}

model testStepResult {
  id                  Int      @id @default(autoincrement())
  runId               Int
  stepIndex           Int
  stepKind            String   // goto | act | extract | expect | wait | screenshot
  action              String?  // act 细分：click/fill/select/press/hover/scroll
  status              String   // passed | failed | skipped
  detail              String?  // 断言 diff 摘要 / 错误分类与消息 / extract 步骤的抽取 JSON
  durationMs          Int?
  screenshotPath      String?  // 失败步强制截图；screenshot 步即产物。相对数据根
                              // uitest/runs/<runId>/step-<n>.png，专用预览 IPC
  startedAt           DateTime @default(now())
  @@index([runId])
}
```

业务表带 userId 隔离（IPC 层经 token 解出，前端不传）。

**取证存储裁定（R9）**：不复用既有 `artifact` 表——其 `sessionId NOT NULL` 且 `relPath` 绑 workspace 目录（replay run 无会话、uitest 数据在数据根），改表波及 artifacts 面板/session 记录/server-face 等全部既有消费方。截图等证据文件存数据根 `uitest/runs/<runId>/`，新增 uitest 专用预览 IPC（userId 隔离校验），前端运行详情直接消费。

## 4. 步骤 schema 与定位链（@tianshu/core）

```ts
step =
  | { kind: "goto", url: string }
  | { kind: "act", action: "click"|"fill"|"select"|"press"|"hover"|"scroll",
      locators: LocatorChain, value?: string }
  | { kind: "extract", name: string, schemaHint: string }   // AI 断言素材
  | { kind: "expect", matcher: "text"|"visible"|"url"|"value"|"count",
      locators?: LocatorChain, args: Record<string, string|number>, not?: boolean }
  | { kind: "wait", for: "selector"|"url"|"timeout",
      locators?: LocatorChain, url?: string, ms?: number }
  | { kind: "screenshot", note?: string }

// 定位链：持久化步骤禁用快照 ref/idx（跨快照不稳）；AI 保存用例时从
// ariaSnapshot 折算为语义定位链，重放按序回退
LocatorChain = Array<
  { by: "role", role: string, name?: string } |
  { by: "text", text: string } |
  { by: "label", label: string } |
  { by: "placeholder", text: string } |
  { by: "testId", id: string } |
  { by: "css", selector: string }   // 兜底，AI 最后手段
>
```

- schema 校验/默认值/序列化单份在 core；desktop 与 server 共用
- expect 全部确定性求值（Playwright expect 语义：自动等待+重试至超时），不依赖模型
- extract 步骤重放语义（R11）：零 LLM 重放时抽取结果 JSON 记入 `testStepResult.detail` 作证据，passed=抽取成功；一期不做步骤间变量引用/插值（`expect` 参数为字面量）
- 每步可选 `timeoutMs`（默认 30s）；run 级预算：步骤数 ≤200、总时长 ≤15min

## 5. AI 工具面（会话内，一期 8 个）

| 工具 | kind | 行为 |
|---|---|---|
| `uitest_open` | read | assertUrl 门禁 → 建独立 BrowserContext+page（临时 profile，与 webview/browser_use 完全隔离）；`storageState` 可选按名加载数据根 `uitest/` 下登录态文件（AI 不可读文件内容，只提供名字，R6 修订）；`observe` 可选启动 CDP screencast 观察流（R13） |
| `uitest_snapshot` | read | `ariaSnapshot()` 文本化（≤16KB 截断），元素带短 ref 供 act 即席引用 |
| `uitest_act` | **write** | 按 ref（即席）或 locators（持久语义）执行动作；CDP 真实输入；ref 失效提示重快照 |
| `uitest_extract` | read | 按自然语言 description + JSON schema 抽结构化数据回喂（AI 语义断言素材；底层 ariaSnapshot 定向片段 + 页内求值） |
| `uitest_expect` | read | 确定性断言，结构化 pass/fail 返回（含 diff 摘要），不抛错 |
| `uitest_screenshot` | read | 全页截图存 artifact，返回引用 |
| `uitest_save_case` | **write** | steps 省略时自动汇总本会话 uitest 动作轨迹（ref 折算定位链）为步骤草案；带 `caseId` 时为更新模式（自愈落点）。保存后**同步跑一次验证重放并把结果回喂模型**（AI 可迭代至绿；run 级预算内完成）。triggerType 判定：更新模式且该用例最近一次 run 为 failed → `heal`，否则 `ai`（业务规则可测，无需会话级标记） |
| `uitest_close` | read | 关 context 释放 |

- 审批：act/save_case 走既有 write 审批链+工作空间记忆豁免；其余 read
- SSRF：uitest_open 与执行核 goto 统一走 assertUrl 同款校验（core 注入校验函数，desktop 传实现——单份语义）
- 每会话同时最多 1 个活跃 uitest context（重开覆盖关闭）
- **观察窗（R13，替代有头独立窗口）**：全程 headless，无外部 OS 窗口、零抢焦点；`observe: true` 时经 CDP `Page.startScreencast` 推 JPEG 帧流 → IPC → DetailPanel「测试观察」tab 实时渲染（照 BrowserPanelTab 联动先例，ego-browser 观察窗同原理、自研实现）。重放实时观察二期；一期重放靠失败截图+步骤时间线回看
- **注入范围（R8）**：uitest_* 仅注入会话链路；automation `collectTools` 与 graph 工具注入**剔除**（照 plan_* 先例）——一期无人值守面不暴露浏览器驱动，二期随定时回归挂接解禁

## 6. 重放执行器与失败自愈

- 入口：用例页「重放」按钮 → IPC → desktop runner → `runTestSteps(driver, steps, opts)`
- context 每 run 新建（隔离）；storageStateRelPath 存在则加载登录态
- **失败即停**：失败步强制截图 + 记 detail，后续步骤标 skipped；run 状态 failed
- 全绿：run passed；run 级异常（浏览器起不来等）→ error
- **自愈（一期轻量）**：run 详情「让 AI 修复」→ 新建会话并预填失败报告 prompt（步骤 JSON/错误/截图路径），AI 在线复现（可载 storageState）→ 修正步骤 → `uitest_save_case(caseId)` 更新并同步验证（最近 run 为 failed → triggerType=heal）；不做版本表，历史以 run.stepsSnapshotJson 追溯
- **崩溃恢复（R12）**：启动清扫——Application 装配时把遗留 `running` 状态的 testRun 批量标 `error`（error="应用中断"），孤儿 chromium 进程随 context 清理；不做断点续跑（automation 可恢复审批先例之外的轻量口径）

## 7. 浏览器宿主与分发

- 依赖：`playwright-core` 进 tianshu-desktop 生产依赖 + @tianshu-core peerDependencies（不引 `playwright` 全包，避免 postinstall 全家桶下载）
- 二进制：首启按需下载 pinned chromium 到 `~/.tianshu/<分组>/browser/chromium-<rev>/`（目录解析走 `commons/paths.ts` 新增 `uitestBrowserDir()`；下载域进网络门禁放行清单）；下载失败降级 `channel: msedge|chrome` 系统浏览器；再失败回引导文案（含手动安装指引）
- 打包：主进程 rolldown external + asarUnpack（playwright-core 需 spawn 子进程，unpacked 稳妥）
- 版本锁定：chromium rev 跟随 playwright-core 版本锁死（package-lock），测试确定性优先

## 8. 前端 UI

- 路由：`/module/ai/uitest`（侧边栏一级入口，automation 同款模式）、`/module/ai/uitest/case/:id`（用例详情 + 运行历史 + 运行详情）
- 用例列表：名称/baseUrl/标签/最近结果徽标/重放/启停
- 用例详情：步骤时间线（只读渲染 stepsJson）+ 编辑入口（结构化步骤编辑器，一期从简：JSON 编辑器 + 校验）
- 运行详情：步骤执行时间线（状态/耗时/detail）、失败截图预览（uitest 专用预览 IPC，R9）、通过率
- 会话侧：uitest_* 走通用 ToolCallCard 渲染；save_case 成功卡带「查看用例」跳转；DetailPanel 新增「测试观察」tab（screencast 帧渲染，observe 流自动打开，照 BrowserPanelTab 联动先例）；i18n 新 namespace `uitest`（zh-CN/en-US 双语）
- 监控不扩：重放不经 LLM 无 toolCallEvent；运行统计直接聚合 testRun

## 9. 安全

- SSRF：open/goto 统一 assertUrl（协议+内网 metadata，复用 browser-tools 同款实现，单份进 core 注入）
- 审批：act/save_case write；重放=用户显式点击视为授权（同 automation fullAccess 语义，不逐步审批）
- 凭据：一期无 vault；storageState 文件用户自管（数据根 `uitest/` 目录），AI 不读其内容、不落库；**在线执行可按名加载**（2026-11-26 用户裁定：AI 可经 snapshot/extract 看到登录后页面，但不接触凭据文件本身）；二期「从内置浏览器（轨道一 partition）一键导出 storageState」承接 ego-lite 登录态共享理念
- 已知边界：Playwright 自带网络栈，不走 proxy-dispatcher/NetworkGate——被测页面流量不受天枢代理配置管辖；一期仅记录该边界（用例文档提示），二期评估 context.route 接 NetworkGate

## 10. 测试策略

- core：步骤 schema 校验、runTestSteps 逐步流转/失败即停/预算（driver 全 mock）、定位链回退——vitest（packages 测试面）
- desktop：工具组（playwright-core mock）、repo、runner——vitest；Windows 基线约 105 预存失败，验收以相关测试单跑为准
- E2E 冒烟：本地 http 测试页（含按钮/输入/select，照 browser-use Task 5 先例）——AI 工具循环冒烟 + 重放全绿冒烟 + 失败截图落库冒烟

## 11. 二/三期路线（非本期）

- 二期：automation 任务类型挂 uitest 重放（headless 已就绪，纯接线）；server 端执行（Docker + chromium 依赖）；context.route 接 NetworkGate；批跑
- 三期：graph browser 节点（包 runTestSteps）；凭据 vault + storageState 托管；视觉回归；导出 Playwright spec 融 CI；并行 worker

## 12. Approaches（已裁）

| 方案 | 裁定 | 理由 |
|---|---|---|
| A. webview+注入继续补齐 | 否 | trusted 事件/等待/trace 全要自研，等于重写一个更差的 Playwright |
| B. webview + CDP attach | 否 | 仍自建自动化层；debugger 与 devtools 互斥；投入产出差 |
| C. playwright-mcp 外挂 | 参照不采纳 | 审批/审计/UX 不受控、独立进程不进产品形态；其工具面形状（snapshot+ref/dialog/wait）作为 uitest_* 接口设计参照 |
| D. 内嵌 Playwright + 薄 AI 工具层 + core 执行核 | **选定** | 六个硬伤一次清零；TS 原生；无头打通 automation/server；trace/截图/隔离现成 |
| E. Stagehand / browser-use 引库 | 否 | 引黑盒层；其 act/extract/observe 语义吸收进工具面与步骤 schema 设计 |
| F. ego-lite / ego-browser 整合 | 否，吸收理念 | 「不打扰」两点直接采纳：零抢焦点（→R13 screencast 观察窗，同 ego-browser 观察窗原理）与登录态共享（→storageState 加载+二期内置浏览器导出）。整仓引入否决：其工具层为页内 JS 注入（正是本设计逃离的合成事件路线）、无确定性重放核、macOS-only（天枢 Windows 主战场未支持）、复用用户真实登录态与测试隔离（R 每 run 新 context）相悖 |

## Rulings

- R1 双轨道分流：browser_use 交互浏览原样保留，测试执行独立 Playwright 域
- R2 执行核单份在 @tianshu/core（AI 在线执行与确定性重放同核），playwright-core peer 注入
- R3 重放零 LLM；AI 仅在用例生成与失败自愈时在线
- R4 持久化定位用语义定位链（role/text/label/placeholder/testId/css 兜底），禁存快照 ref/idx
- R5 浏览器二进制首启按需下载至数据根，失败降级系统 channel；rev 随 playwright-core 锁定
- R6 一期无凭据 vault，storageState 文件手动导入（内容不落库、AI 不可读文件内容；在线执行可按名加载——AI 可见登录后页面）
- R7 失败即停 + 失败步强制截图 + run 存步骤快照 JSON（自愈与审计依据）
- R8 uitest_* 一期仅会话可用：automation/graph 注入剔除（照 plan_* 先例）；二期解禁
- R9 取证文件存数据根 uitest/runs/<runId>/ + 专用预览 IPC；不触碰既有 artifact 表及其消费方
- R10 save_case 带 caseId 为更新模式，保存后同步验证重放并回喂模型；triggerType：更新模式且该用例最近 run 为 failed → heal，否则 ai
- R11 extract 步骤重放=证据记录（detail 落抽取 JSON），无步骤间变量引用
- R12 启动清扫遗留 running run → error，不做断点续跑
- R13 全程 headless + CDP screencast 观察窗回传 DetailPanel——零抢焦点；不引入外部 AI 浏览器产品（ego-lite 整合否决，见 Approaches F）
