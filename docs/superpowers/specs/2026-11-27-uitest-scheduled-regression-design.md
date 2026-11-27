# uitest 二期：定时回归（automation 挂接）设计

- 日期：2026-11-27
- 状态：brainstorm 已收敛（用户裁定：方案 A 挂接 / 纯桌面闭环 / server 端执行独立后续 spec），待审定
- 参照：一期 spec `2026-11-26-uitest-design.md`（R1–R13 续有效）；automation 模块设计 `2026-09-06-ai-automation-module-design.md`
- 前置：一期全部落地（重放执行核/UitestHost/八工具/用例库 UI/E2E，20+3 提交在 main）

## 1. 目标与非目标

**目标**：`automationTask` 新类型 `uitest`——定时/事件触发跑**一组用例的确定性重放**（零 LLM、零 token），结果聚合落 automationRun，任一失败发系统桌面通知；uitest 运行详情页内嵌重放实时观察。

**非目标**：server 端执行（独立 spec：server 库三表/用例同步/Docker chromium/遥控 vs 迁移路线）；graph browser 节点（三期）；凭据 vault、视觉回归、导出 Playwright spec（三期）；邮件/webhook 通知；单用例级重试。

**反目标**：定时回归不得引入 LLM 环节（零 token 铁律，R3 延续）；既有 prompt/graph 任务任何行为零变化。

## 2. 数据模型（v3）

- `automationTask`：`targetKind` 枚举扩 `"uitest"`（既有 `prompt | graph` 判别链旁加分支）；新列 `uitestTargetJson String?`——`{ caseIds: number[]; failFast: boolean }`（显式快照，R15）。**`prompt`/`modelId` NOT NULL 维持**（SQLite 改列约束需重建表，收益不值）：uitest 任务 prompt 存自动描述串（「UI 测试回归：<name>」），modelId 存哨兵 `0`（执行路径不读；UI 对 uitest kind 不显示模型列）
- `automationRun`：新列 `uitestResultJson String?`——聚合数组 `[{ caseId, caseName, runId?, status, passedSteps?, totalSteps?, durationMs? }]`（截 64KB，照 `graphJsonSnapshot` 先例）；项 `status` 枚举 `passed | failed | error | case_missing | skipped`（runId 仅 passed/failed/error 有值——case_missing/skipped/failFast 短路项无 run）
- `script/v3/upgrade-table.sql`：两处 `ALTER TABLE ... ADD COLUMN` + schema 同步 + `DATABASE_VERSION: 3`；既有 v2-SQL 漂移回归测试扩两表两列

## 3. 执行路径 executeUitestTask

- **分流点**：`automation-runner.ts` `executeTask` 内 `targetKind === "uitest"` 分支（graph 分流旁，213 行附近）
- **流程**：读 `uitestTargetJson` → caseIds 逐个 resolve → 每用例走一期 `runCase` 同款重放链（`openEphemeral` → `runTestSteps` → testRun/testStepResult 落库，testRun.**triggerType 用新值 `"schedule"`**——来源可辨且不混入手动重放史）→ **批内顺序执行**（R19）→ 聚合落 automationRun → 通知（§3.1）
- **用例缺失/停用语义（R20）**：
  - 用例已删 → 聚合项 `case_missing`（无 runId），**不中断批、不参与批 status 判定**（批 status 只由实际执行的用例决定）；但**计入通知条件**——body 注明「N 条用例已删除」，防回归集静默缩水
  - **全部**用例 missing → run `failed` + error=`case_missing_all` + **任务标 error 并 enabled=false**（照 `graph_missing` 先例：确定性缺陷重试无益，硬停防三连无意义重跑与通知轰炸）
  - `testCase.enabled=false` → 聚合项 `skipped`（无 runId），不执行不计通知——用户主动停用是有意行为
  - `failFast=true` 时首 failed 后剩余项标 `skipped`
- **批 status**：实际执行项全 passed（skipped/case_missing 不算）→ `success`；含 failed → `failed`；批整体异常 → `failed` + error 分类（attempt/triggerType/durationMs 照既有语义）
- **通知条件**：批含 failed、error **或** 含 case_missing，且任务 enabled → `new Notification({title: 任务名, body: 通过率 + 首失败/首 error 用例名 / 缺失计数})`（graph-executor.ts:118 先例）；全绿且无缺失不通知
- **重试**：既有 retry 扫描天然覆盖（failed run attempt<3 时**整批重跑**，R17——不做单用例重试）
- `automationRun.sessionId` 保持 null（无会话）；workspaceId 照任务归属
- **并发**：不新造锁——automation 既有 inflight 串行化 + UitestHost 单 browser 进程即容量上限；与手动重放并发时顺序化由 browser 实例天然承担（观察项，非保证）

## 4. 重放实时观察（automation + 手动重放双场景，R21）

- screencast 事件 payload 扩 `runId?: number`（会话帧 sessionId 维度不变；同通道分流）
- **automation 任务**：任务级开关 `observe`（`uitestTargetJson` 内布尔，缺省 false 省流，R18）——true 时 executeUitestTask 每用例重放启动 screencast 推 runId 帧（主窗存在才推）
- **手动重放（一期「重放实时观察」欠账全额兑现，R21）**：`uitest:runCase` 增可选 `observe`（缺省 **true**——用户在场按了按钮）；执行改为**runId 先行**：createRun 落行 → 经事件 `uitest:runStarted {runId, caseId}` 通知渲染层 → screencast 推帧 → 完成后既有刷新链路；RunDetail 观察区按 runId 订阅（重放中即挂载，历史 run 无帧不显示区块）

## 5. 前端

- **automation 页**：创建任务弹窗类型三选（prompt/graph/uitest，照 graph 表单先例）；uitest 表单=名称 + 用例多选（`testCase` 列表 + tag 筛选辅助，选择固化为 caseIds 快照）+ schedule 既有组件 + failFast 开关 + observe 开关；列表行 uitest kind 徽标、模型列对该 kind 置「—」；任务详情运行历史行展开=聚合渲染（每用例状态/通过率/跳转 testRun 详情）
- **uitest 页**：RunDetail 内嵌观察区（§4）
- i18n：`automation` ns 增类型/表单/聚合词条 + `uitest` ns 增观察词条（zh/en 双语）

## 6. 安全与权限

- 重放=用户显式创建的定时任务，执行不再逐步审批（同一期 runCase 语义）；`accessMode`/`fullAccess` 对 uitest kind 无意义（无 LLM 无工具），表单隐藏该控件
- 通知内容只含任务名/通过率/用例名，不含被测页面内容
- R8 **维持不解除**（R14）：无人值守 prompt 任务仍剔除 uitest_* 工具——定时回归零 LLM 后，往 prompt 任务放浏览器工具只剩不确定性与 token 消耗

## 7. 测试策略

- executeUitestTask 纯逻辑 vitest（repo/host/Notification 全注入 mock）：分流/聚合/case_missing 不中断/失败触发通知/全绿不通知/failFast 短路/observe 帧
- ipc/前端：类型切换表单/列表徽标/聚合渲染/RunDetail 观察区 tests
- v3 迁移：漂移回归测试扩 automationTask/automationRun 两列
- E2E：`e2e-uitest-smoke` 增第四路径——executeUitestTask 真跑两用例批（一绿一红）断言聚合落库与通知调用（Notification 注入 mock）
- 验证基线照 [[desktop-vitest-windows-baseline]]（相关测试单跑为准）

## 8. Approaches（已裁，用户选 A）

| 方案 | 裁定 | 理由 |
|---|---|---|
| A. 复用 automationTask `targetKind` 判别 + executeUitestTask 新路径 | **选定** | 调度/重试/错过补跑/启停/运行史/前端列表全套白拿；判别字段现成；改动面=一分支+一执行路径+聚合列 |
| B. 独立 uitestSchedule 表 | 否 | scheduler/missedPolicy/run 历史/stats/change-bus/前端全要重造，违背 DRY |
| C. 经 graph 编排（uitest 重放节点包定时） | 否 | 绕远且 UI 面向编排者；graph browser 节点本就是三期路线 |

## Rulings（续一期 R1–R13）

- R14 R8 维持不解除：定时回归零 LLM；无人值守 prompt 任务不放 uitest_* 工具
- R15 用例集=显式 caseIds 快照（tag 仅选择辅助不绑活）；failFast 可配（缺省 false 跑全量取证）
- R16 prompt/modelId NOT NULL 维持（SQLite 重建表不值）：自动描述串 + 哨兵 0
- R17 重试粒度=整批；批 status 只由实际执行用例判定（case_missing/skipped 不参与）
- R18 重放 screencast 任务级开关 observe（缺省 false 省流）
- R19 批内顺序执行，并行 worker 留三期
- R20 用例缺失/停用语义：已删=case_missing 项（不中断、不进 status、进通知）；全缺=failed+case_missing_all+任务硬停（照 graph_missing）；enabled=false=skipped 项（不执行不通知）
- R21 手动重放同享 runId 观察流（runCase observe 缺省 true，runId 先行 + runStarted 事件）——一期「重放实时观察」欠账全额兑现
- R22 定时批的 testRun.triggerType 用新值 `"schedule"`（与手动 replay 区分；R10 heal 判定语义不变——schedule 失败同样使下次 save_case 更新标 heal）
- R23 聚合项 status 枚举 `passed|failed|error|case_missing|skipped`，runId 仅执行项有值
