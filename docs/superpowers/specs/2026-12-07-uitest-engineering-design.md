# uitest 工程版（Engineering）战线设计——执行核能力对齐主流

- 日期：2026-12-07
- 状态：brainstorm 收敛，待审定
- 前置：uitest 审计五批收官；复杂度预算台账 P0 全清零（`docs/architecture/complexity-budget.md`，冻结条件满足）
- 业界参照：Playwright（soft assertions / viewport / retry / actionability）、Cypress（intercept+wait / networkidle）、mabl（environment / flaky detection / 视觉多档）、Testim（failure clustering）、Stagehand（自然语言步骤——**明确不借鉴**，见 §10）
- 编号约定：本 spec 需求/裁定用 **EN 系**（EN1、EN2…）。uitest 系既有 R 编号（一期~四期，至 R62+）不再延续，避免跨 spec 二义

## 0. 背景与版本选型

差距分析（2026-12-07 对话）：执行核为 Playwright 完整能力的受控子集（约四到六成），方向（AI-native）不落后。三版候选（守卫版/工程版/平台版）经裁定选**工程版**：硬门槛（网络 mock/并行/参数化）+ AI 差异化（HAR 推导/自愈升级）做透，多引擎/trace 完整形态/HTML 报告三项降级为平台版预留位。

四条用户裁定约束（全批次共同底座）：

1. **整体演进路线**（非单点）
2. **AI 与人工分层兼顾**：schema 层完整能力先行，AI 通道（生成/自愈/推导）先落地，人工编辑 UI 全部后置批 7
3. **严格向后兼容**：schema 只加可选字段，老用例零迁移，中心库新旧端互通
4. **开新战线多批分线**：批 0 台账核查先行

## 1. 战线结构与批次

```
批0 台账核查+契约核查 ──→ 批1 schema+执行核（EN1-EN6）
                              ├─→ 批2 网络执行面+HAR+网络记录（EN7-EN9）
                              │       └─→ 批3 AI推导+自愈升级（EN10-EN11）
                              ├─→ 批4 视觉增强（EN12，独立）
                              ├─→ 批5 trace 轻量版（EN13，独立）
                              └─→ 批6 批并发+聚合增强（EN14-EN16，独立）
批7 人工编辑 UI（后置收尾）
```

- **批 0**：台账复核登记（P0 已全清，本战线新欠账按台账纪律入册）+ §9 契约核查清单逐项核实
- 批 2 顺带产出网络记录面（EN9），批 3 自愈与批 5 trace 共同消费——driver 面一次到位不二次开工
- 批 4/5/6 相互独立可穿插

## 2. Schema 增量（严格向后兼容）

### EN1 用例级配置单列 `configJson`（设计变更）

`testCase` 表加**一列** `configJson TEXT NULL`（ensure 幂等补列，走 `migrations/steps.ts` 新版本——不碰 v1 快照，v0.1.1 事故教训）。brainstorm 阶段曾提三列（varsJson/netMocksJson/datasetsJson），收敛为单列，理由：零 SQL 查询需求、避免迁移碎片化、中心库载荷单字段透传最简。**此项为对已讨论方案的设计变更，审阅时重点确认。**

```ts
// packages/tianshu-core/src/uitest/schema.ts 新增（zod 校验，null=全缺省）
export interface UitestCaseConfig {
  vars?: Record<string, string | string[]>;   // 静态变量（数组值供 loop.over）
  datasets?: Record<string, string>[];        // 数据驱动行
  netMocks?: UitestNetMock[];                 // 网络桩规则（§4）
  viewport?: { width: number; height: number };
  locale?: string;                            // contextOptions 白名单两字段，
  timezone?: string;                          // 不透传任意 contextOptions
  stopOnFailure?: boolean;                    // 缺省 true（保持失败即停根基）
  retryCount?: number;                        // 0–2，缺省 0
  harReplay?: boolean;                        // HAR 录制开关（批2）
}
```

导出 `parseCaseConfig(json: string | null): UitestCaseConfig | null`（容 null/空，非法抛错）、`serializeCaseConfig`。desktop `uitest.repo.ts` 与 server 侧 DTO/service 两侧显式类型面同步加可选 `configJson`（批 0 契约核查定案：`@tianshu/protocol` 无用例载荷类型面，零改动——见 §9）。server `CentralTestCaseVersion` 同列 `configJson`（版本快照含配置，回滚全量恢复——不加则回滚丢 vars/netMocks）。

### EN2 vars 两层 + 调用级覆盖

三层合并优先级：**varsOverride（调用级）> datasets 行 > 静态 vars**。

- 插值时机：`runStep` 入口对当前步骤逐步插值（extract 之后的运行时变量才存在），插值纯函数 `interpolateStep(step, vars)` 落 core
- 插值面：goto.url、act.value、各 hint 的 text/label/placeholder/name/id/selector、expect args、wait.url——`${name}` 语法；引用未定义变量该步 failed 并指名，不做转义机制（字面 `${` 场景报错即发现）
- **extract 产出注入运行时 vars**（打通 extract → 后续 fill 数据流，参数化核心价值）；extract 的 name 即变量名
- **varsOverride**：replayCase 入参扩展可选字段；schedule 触发与手动重放通道同步透传（挂点＝`uitestTargetJson` 目标快照加可选位——批 0 已核实，schedule-schema 是纯时间语义零参数位，见 §9）

### EN3 loop / branch 两个受控新 kind

```ts
| { kind: "loop"; over?: string; count?: number; as?: string;  // as 缺省 "item"
    steps: UitestStep[] }
| { kind: "branch"; condition: { left: string; op: "eq" | "neq" | "contains" | "exists";
    right?: string }; then: UitestStep[]; else?: UitestStep[] }
```

- loop：`over`（变量名，值须字符串数组，每轮将当前元素注入 `${as}`）与 `count`（固定次数 ≤100）二选一（zod refine）
- branch：left 经插值后与 right 按 op 求值；exists = 变量已定义（含空串）；不做任意表达式、**不做 while**
- 嵌套深度 ≤2（zod 用 `z.lazy` 递归 + 深度校验函数）；loop/branch 体内每层数组仍受 `.max(MAX_STEPS)` 约束；**动态展开总时长由 RUN_BUDGET_MS 预算闸兜底（既有双闸不动），不另设动态步数上限**（count/数组长度已限，预算闸是最后防线）

### EN4 matcher 扩充与 wait 扩展

- expect matcher 加 **attr**（args.name + args.value）/ **title** / **enabled** / **editable** / **checked** 五种 → 合计 11 定向 + screenshot；url matcher 支持 `re:` 前缀正则。不凑 20：hasText/class 等被现有 matcher + css 定位覆盖
- wait 增两态：`for: "netMock"`（EN9，批 2）/ `for: "networkidle"`（`PlaywrightPageLike` 加可选 `waitForLoadState`，结构化测试替身不实现时步 failed「驱动不支持 networkidle」）

### EN5 datasets 数据驱动

- 重放宿主按 `datasets.length` 展开为多条顺序 run（每行 vars 叠加静态层），一条逻辑用例落多条 testRun；聚合项带 dataset 标签（`UitestResultItem` 加可选 `datasetLabel?: string`），testRun 侧落点批内定（既有列或加列）
- 聚合口径不合并（通过率按 run 级）；dataset run 各自独立 RUN_BUDGET_MS 与 retry

### EN6 retryCount（宿主层）

- 落点在 replayCase 外围（runner 不动）：run status=failed → 重跑至 retryCount 次；**error 不重试**（基建故障重试烧资源，且 heal 链依赖 error/failed 区分）；重试轮次随 testRun 留痕（复用既有列或加列，批内定）；上限 2（防百用例批时长指数放大）

## 3. 执行核语义（runner 改动面）

- 失败即停根基不变；`stopOnFailure: false` 时 failed 步继续、收集全部失败（error 步仍停——基建故障无继续意义；预算闸不变）。块语义：loop 单轮失败标该轮 failed 并停整块继续外层；branch 的 then/else 块同 loop 处理。run status：任一 failed 即 failed
- loop/branch 在 `runStep` switch 加两分支：内部维护子步骤循环，子步 outcome 平铺进 outcomes（kind 标 loop/branch、detail 带轮次前缀 `[item=xxx] step#2`）
- 插值/条件求值失败 = 该步 failed（非 error，可进自愈面）

## 4. 网络执行面（批 2）

### EN7 netMocks

```ts
export interface UitestNetMock {
  urlPattern: string;            // 精确 url 或 ** / * glob 简版（自实现转 RegExp，零依赖）
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  respond?: { status: number; headers?: Record<string, string>;
              body?: string; bodyBase64?: boolean; delayMs?: number };
  abort?: "connectionrefused" | "connectionreset" | "notfound" | "timeout";
  times?: number;                // 命中 N 次后失效，缺省无限
}
```

- respond/abort 二选一（zod refine）；body ≤1MB
- **执行面**：`UitestDriver` 加可选方法 `applyNetMocks?(mocks): Promise<void>`；真身在 playwright 装配层经 `page.route` 注册（`PlaywrightPageLike` 加可选 route 能力面）；桌面 `uitest-browser.ts` 与 server executor 经 `RunTestStepsOptions.netMocks` 同源消费
- 安全面：mock 拦截请求不出网，无新 SSRF 面；goto 安检不动

### EN8 HAR 录制回放

- `harReplay: true` 时 context 装配开 `recordHar`，落数据根 `uitest/har/<caseId>/<ts>.har`
- 回放语义 = **HAR 条目转临时 netMocks**（不采用 Playwright 原生 fromHar——控制抽象面；body 超 1MB 条目跳过并留标注）；临时注入不写回用例，写回走批 3 AI 推导通道

### EN9 网络记录面 + wait netMock

- 装配层挂 `page.on('request'/'requestfinished'/'requestfailed')` 环形缓冲（500 条）；core 类型 `NetworkEntry { ts; url; method; status?; resourceType?; durationMs? }`；`UitestDriver` 可选 `network?: () => NetworkEntry[]`
- `wait.for: "netMock"`：等匹配 urlPattern 的**响应到达**达 times 次（缺省 1，timeoutMs 兜底）——只看真实流量，不要求该 pattern 有 mock 规则（Cypress intercept+wait 语义）

## 5. AI 通道（批 3）

### EN10 HAR → netMocks 推导

- 会话工具组新工具：输入录制 HAR → LLM 提炼 mock 规则草案（识别 API 模式、挑稳定响应、标 TODO）→ 产出 configJson.netMocks 草案走既有 save_case 通道，人审后生效

### EN11 自愈 prompt 升级

- 失败步自愈上下文注入该步 NetworkEntry（请求发出没有、什么状态码）+ aria snapshot——区分「元素没了」vs「接口挂了」，自愈成功率主要提升点；不依赖批 5 trace 落盘（EN9 记录面已够）

### EN12 视觉增强（批 4）

- **元素级**：expect screenshot 带 locators → `UitestDriver.locatorScreenshot(chain)`；基线路径不变（`step-<n>.png`，一步一断言），png 尺寸差由 size_mismatch 语义兜底
- **mask**：`args.maskLocators?: LocatorChain[]`，比对前涂纯色（pngjs 像素操作，core 纯函数）
- **多 viewport 基线**：文件名 `step-<n>@<w>x<h>.png`，loadBaseline 按 EN1 viewport 查找、**回退旧文件名**（老基线零迁移）；core 接口零改动，落点全在宿主

### EN13 trace 轻量版（批 5）

- 宿主经既有 `onStep` 钩子组装 trace JSON：每步 outcome + NetworkEntry + aria snapshot 摘要（截断），落数据根 `uitest/runs/<runId>/trace.json`
- 消费两路：前端 RunDetail 回放面板（时间轴 + 步骤选中看网络/DOM）；不做 trace.zip 格式（平台版预留）

## 8. 批并发与聚合增强（批 6）

### EN14 批并发

- `runUitestBatch` 顺序 for → 工作池信号量并发，并发度参数化（全局 option `uitestBatchConcurrency` 缺省 2——每 headless Chromium 200-400MB）；`concurrency=1` 即现行为（向后兼容）
- **failFast 重定义**：在途跑完、未启动跳过（worker 取下一个 caseId 前查 failedSeen）
- 聚合输出按 caseIds 序稳定排列（并发完成序不外泄）；R19「并行 worker 留三期」由本批兑现
- 跨容器 sharding **降级不做**（多执行器池需 relay 编排面扩展，YAGNI，接口位也不预留——待真实需求开 spec）

### EN15 flake 率统计

- testRun 按 caseId 近 N 次聚合 flakeRate（桌面 uitest.repo 与 server 同构）；用例列表「抖动」徽章；与 retryCount 联动（高抖动用例建议开重试）——照 monitor-events 聚合先例

### EN16 批失败聚类摘要

- 聚合项加可选 `failureHint`（复用 `error-classify.ts` 归类）；通知文案按类聚合计数（「27 条疑因接口 500」），零 LLM

## 9. 中心用例库与协议兼容（批 0 契约核查清单——2026-12-07 Task 0 全项已核实）

1. **publish/pull 载荷＝显式类型面（非整包透传）**——已核实：桌面发布组装为显式字段对象字面量（`uitest-ipc.ts` publish 编排 :1115，五字段 name/baseUrl/description/stepsJson/tagsJson + 可选 credentialRef），拉取消费走 `CentralCacheInput` 五字段白名单（`uitest.repo.ts:41`）与 `upsertCentralCache` fiveFields（`uitest.repo.ts:656`）；server 面 `CaseUpsertDto`/`CasePatchDto` 显式 class-validator DTO（`case-library.controller.ts:47-112`）。故 configJson 须在桌面组装/拉取白名单与 server DTO/service 显式加位，不存在「JSON 列透传自动兼容」路径。兼容行为实证：server ValidationPipe（`main.ts:48`，transform 开、无 whitelist/forbidNonWhitelisted）对未知字段不拒收不剥离、service 不读即静默丢——旧 server 收新端 publish 带 configJson＝发布成功但配置丢弃（无错误面）；新端拉旧 server＝字段缺席容 null 全缺省。互通降级已知、零炸点。
2. **`@tianshu/protocol` 零改动**——已核实：协议包无用例载荷类型面（全包零 stepsJson/用例字段类型；`server-event.ts:683` ENDPOINTS.caseLibrary 仅 11 路径字符串常量，transport.request body 形参 unknown）。原「protocol 用例类型面加 configJson?: string」假设不成立；Task 10 定案＝protocol 不动，类型面改动全落 desktop/server 两端。
3. **server prisma 列同步**——已核实：`CentralTestCase`（server schema.prisma:602，现无 configJson）加列与桌面 testCase 同构（桌面走 `migrations/steps.ts` 新版本 step、server 走本仓 prisma 迁移纪律）；**`CentralTestCaseVersion` 快照表（:625，现仅 name/baseUrl/stepsJson）须同加 configJson**——createCase 快照写入（`central-case.service.ts:122-132`）与 rollbackCase 回填（:352-376，注释自证「快照只含三字段故仅还原三字段」）同步扩面，否则回滚丢 vars/netMocks（§2 EN1 补遗）。
4. **varsOverride 挂点＝uitestTargetJson 目标快照（非 schedule-schema）**——已核实：`schedule-schema.ts`（core）为纯时间语义——z.discriminatedUnion("mode")：periodic 六 kind（once/daily/weekly/biweekly/monthly/yearly）+ interval，**零 target 参数位**；触发参数真身是 `automationTask.uitestTargetJson` 的 zod schema：桌面 `electron/domains/ai/automation/uitest-batch.ts:73`（{caseIds, failFast/observe 均 .default(false)}——可选字段带缺省的向后兼容先例已在）、server `modules/automation/uitest-batch.ts:74`（{centralCaseIds}）。透传链四处连带：两份 `UitestBatchDeps.replay` opts、桌面 replayCase opts（`uitest-ipc.ts:554`）、server `ExecuteRequest`（`uitest-executor.service.ts:76`）、server scheduleCreate 写入点（`uitest-run.controller.ts:352`）。EN2 原表述「schedule-schema 加可选位」据此修正为「uitestTargetJson 加可选位」。附注：双份 uitest-batch.ts **不在 drift manifest**（仅 binary-resolver/browser-supply 对在册）——镜像纪律人工保障。
5. **旧端对新 kind（loop/branch）明确拒收**——已核实（主树 dist node 实证）：`uitestStepSchema` 为 z.discriminatedUnion("kind") 六 literal（`core uitest/schema.ts:87-128`），未知 kind safeParse 必败 → parseSteps 抛「uitest 步骤校验失败：0.kind: Invalid discriminator value. Expected 'goto' | 'act' | 'extract' | 'expect' | 'wait' | 'screenshot'」。拒收面四处：桌面重放（`uitest-ipc.ts:567`）/自愈快照（:929）/save_case（`uitest-tools.ts:690`）/server runOnce（`uitest-executor.service.ts:314`，快照坏不落行上抛）；透传面：中心库 publish/get 的 stepsJson 为纯字符串（DTO 只 @IsString 不解析）＋桌面拉取 upsertCentralCache 直写不校验——含新 kind 用例可在旧端落库（列表可见），但重放/保存/自愈第一步即明确报错，不会静默错乱 runner；已知 kind 对照组解析不受影响。
6. **E2E 冒烟与 save_case 接线面**——已核实：E2E 单文件 `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（npm `test:e2e:uitest` → `node tests/ai/uitest/e2e-uitest-smoke.ts`，package.json:18；brief 预期的 `tests/e2e/` 目录不存在）；save_case 同步验证重放在 `uitest-tools.ts:839-896`（openEphemeral :855 → `runTestSteps(driver, steps, {baseUrl?, assertUrl, visual})` :874 → `persistUitestOutcomes` :896），save_case args 现无 config 位——Task 11 接线须覆盖：save_case 参数面加 config、验证重放注入 vars、core `RunTestStepsOptions`（`runner.ts:89`，现 baseUrl/assertUrl/onStep/onDispose/visual 五面）扩 vars/netMocks 位。server 执行链定案：单用例重放＝`UitestExecutorService.runOnce`（`uitest-executor.service.ts:293` 公共入口 / `runOnceLocked` :307，parseSteps :314）；调度批＝`executeUitestTask`（`automation-runner.ts:708`，:722 parseUitestTarget → :723 runUitestBatch）。

## 10. 非目标与边界

**平台版预留（本战线不做）**：Firefox/WebKit 多引擎、trace.zip 完整形态、HTML 静态报告/CI webhook 出口、axe-core 无障碍 matcher、组件级测试。

**明确不借鉴**：

- **运行时自然语言步骤**（Stagehand 式 act("点击登录")）——每次执行需 LLM 翻译，与零 LLM 定时回归根本冲突；AI 编译期（生成/自愈产出确定性步骤）已覆盖
- 用例间依赖/执行顺序耦合——主流反模式
- 跨用例共享浏览器会话——隔离反模式，并发设计（每用例独立 context）天然正确

**后续与可选（本战线不排期）**：setup/teardown 步骤块、用例片段引用（include/keyword，限深 1 层）、trace 记录「为什么在等」（actionability log）、SSIM/布局比对。

## 11. 风险与回退 + 复杂度预算登记

- **回退面**：全部新字段可选、缺省行为与现状逐字节等值（configJson=null、concurrency=1、stopOnFailure 缺省 true）——任一批独立可回退
- **已知风险**：zod 递归 schema（loop/branch）复杂度；`runUitestBatch` 并发改造触碰批语义纯函数（单测全盖后改）；binary-resolver 不动（无引擎变更）
- **台账登记**：本战线新增欠账暂无 P0 级；EN 裁定如产生新债（如批 3 推导工具的 prompt 债）随批入册
- 批语义改动须跑 `npm run test:packages` + 桌面端 vitest 真库轨道；合并含 packages/ 变更分支后主树 `npm --prefix packages/tianshu-core run build`（server jest 解析依赖）

## 12. 测试策略

- **core 纯函数**（插值/loop-branch 展开/netMock glob 转正则/mask 涂色/聚类）：vitest 全盖，零浏览器依赖（执行核单份优势）
- **driver 假身轨道**：playwright-driver 既有结构化 mock 同位注入模式扩展（route/waitForLoadState/locatorScreenshot 假实现断言调用形状）
- **真浏览器轨道**：`npm run test:e2e:uitest` 扩展——netMocks 拦截/命中、loop/branch 执行、元素级视觉、批并发
- **三端接线**：server executor 与桌面装配同构消费核查（单 UI 多主机铁律：capability 判定用连接运行时上报值）
