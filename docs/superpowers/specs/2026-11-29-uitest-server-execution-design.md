# uitest 四期三线：server 执行（Docker chromium 重放/调度/run 台账）设计

- 日期：2026-11-29
- 状态：brainstorm 已收敛（用户裁定：Docker 部署；member 可建调度），待审定
- 参照：四期总纲（一线 spec §0）；二线 R61–R73、四线 R74–R85 续有效（本线兑现「团队 run 集中可见」与 vault server 侧消费）
- 前置：一线/二线/四线全部落地（main 至 5df5bf99）

## 0. 定位与已定形状

战线 3/5：server 7x24 跑**中心用例库**的重放——团队 run 集中可见、调度挂 server automation 域、执行核复用 @tianshu/core 单份。二线裁定 A「run 跟执行走」在此自然落位：server 建 run 镜像表**只收 server 自己跑的 run**，桌面 run 照旧落本地库——两个执行端各管各的台账，无同步无合并。本地私有用例/私有调度不涉（真本地裁定维持）。

## 1. 目标与非目标

**目标**：Docker 运行时镜像换 Playwright 官方 Debian 基座（chromium 内置，compose 数据根上卷持久化）+ dev 态浏览器解析链摘取（binary-resolver 零 electron 纯 node 可直摘，cached→downloaded→系统浏览器降级链同构）；server automationTask 挂 `targetKind=uitest`（列已存在缺省 `prompt`——本线只加 `uitest` 值+`uitestTargetJson`+`createdByMemberId`）+ server 版批语义（聚合落 automationRun、全缺硬停、零 LLM——镜像桌面二期语义）；server `TestRun`/`TestStepResult` 镜像表（迁移**写作 15_，实现时现场核对**）；调度/运行通道（member 可建、全员可读 run）；视觉基线 server 侧独立演进；团队 tab「调度」「运行」区；capability `uitestRun`。

**非目标**：通知分发（⑤ 主角——本线只交 run 台账+查询面）；桌面本地重放/私有调度零变化（反目标级）；基线双向同步（桌面缓存行本地重放仍用本地基线）；mobile；执行并发池/分片（v1 单浏览器顺序跑，YAGNI）。

**反目标**：既有 server automation（graph 调度）/team/vault/case-library 面零回归；桌面重放链零变化；vaultGet 通道语义不变（桌面拉取/同步对齐链仍在消费——R77「将来可关」指桌面全下线后）。

## 2. 部署与浏览器供给（R86）

- **生产（Docker-only，用户裁定）**：Dockerfile 多阶段 runtime 段 FROM 换 Playwright 官方镜像（`mcr.microsoft.com/playwright:v<x>-noble`，版本钉死与 server playwright 依赖一致）；builder 段（alpine+tsc+vendor 内嵌）不动；六坑处置文档（2026-10-31 server-docker-deploy-design.md）随基座变更补记第七坑（含数据根迁移，下条）。chromium 二进制随镜像内置，容器内零下载。
- **数据根持久化（R99）**：compose 设 `TIANSHU_DATA_ROOT=/app/data`——baselines/runs/截图是长寿命状态必须活过容器重建；既有子树位置随数据根整体迁移的影响注记进第七坑文档。专用 uitest 分卷不做（分裂数据根复杂度不配）。
- **dev/E2E 态（Windows 本机跑 jest/e2e）**：binary-resolver 摘取（零 electron 纯 node 已核实可直摘——落 server 侧单份引用）；E2E harness 复用 desktop `test:e2e:uitest` 的真浏览器先例。
- 执行器装配：`makePlaywrightDriver(page)`（core 单份）+ vault 团队钥就地解封（server 内部消费，明文不出进程）。

## 3. 数据模型（server 双方言迁移 15_——实现时现场核对）

- 新表 `TestRun`（镜像 desktop 形状+团队维度）：`id`（uuid）/ `centralCaseId` / `triggerType`（`manual | schedule`）/ `status`（`running | passed | failed | error`）/ `stepTotal`/`stepPassed`/`stepFailed` / `stepsSnapshotJson`（执行时步骤快照——照桌面 testRun 语义）/ `triggeredByMemberId` / `automationRunId?`（批跑关联）/ `startedAt`/`finishedAt`/`errorText?`；`@@index([centralCaseId, startedAt])`
- 新表 `TestStepResult`：`id` / `runId`（索引）/ `stepIndex` / `stepTitle`/`status`/`errorClass?`/`errorText?`/`screenshotRelPath?`/`diffImageRelPath?`/`durationMs?`
- `automationTask` +`uitestTargetJson?`（centralId 列表+参数）+`createdByMemberId String?`（**团队调度创建者**——R89 权限判定与列表显示的数据源；`targetKind` 列已存在缺省 `prompt`，本线只增 `uitest` 值）；member 建的行 `userId=null`（既有 companion-user REST automation 面保持不可见=零回归；scheduler 无 userId 过滤已核实能扫到）
- `automationRun` +`uitestResultJson?`（批聚合——镜像桌面 v3）
- 产物落 server 数据根 `uitest/` 子树（`runs/<runId>/` 截图与 diff、`baselines/<centralCaseId>/step-<n>.png`——基线按 centralId 键控，R90）

## 4. 通道与权限（capability 新键 `uitestRun`，R92）

- 调度面（渲染层直通）：`scheduleCreate {name, cronish scheduleJson, centralCaseIds}`（**member 可建** R89）/ `scheduleList` / `scheduleDelete` / `scheduleToggle {taskId, enabled}`（启用/暂停——v1 不做全量 scheduleUpdate，改名改 cron 重建代替）/ `scheduleRunNow`（手动触发批，triggerType=schedule 语义）——修改/删除/toggle=创建者或 owner（R65 同构）；调度执行照 automation scheduler 既有 30s tick（computeNextRun 单份）
- 运行面（全员可读 R95/R60 精神）：`caseRun {centralCaseId}`（**单用例立即跑**——member 可，triggerType=manual 无 automationRunId；UI 入口=团队用例列表行「运行」按钮）/ `runList ?centralCaseId=` / `runGet ?runId=`（含步骤结果）/ `runArtifact`（截图/diff 图像流——照 library readImage 通道先例，数据根相对路径白名单）
- 通知留 ⑤（R93）——本线 run 状态变化只落台账
- 审计 additive：`scheduleCreate/scheduleDelete/scheduleToggle/scheduleRunNow/caseRun`（detail 记 taskId/runId/centralCaseId）
- 批语义 server 版 uitest-batch：单份放 server（`modules/automation/uitest-batch.ts`——与桌面版语义镜像但实现分置：桌面版操作本地库/本机浏览器，server 版操作中心库/server 浏览器，无共享运行时；复用的是 @tianshu/core 的纯函数面）

## 5. 执行语义

- 单 run = 中心用例当前版 stepsJson + baseUrl + 凭据（有 credentialRef 则 vault 内部解封注入 storageState）；三线 visual 语义照搬（first-run 捕获基线=passed+「已捕获基线」；size mismatch=failed；截图失败=step error 防基线污染）
- 全缺硬停照桌面二期：调度批内全部用例失效（中心已删）→ 批 error + 审计，不空跑
- 并发（R97）：v1 **全局单浏览器 FIFO 排队**——撞锁不拒绝不报 busy：手动触发与调度 tick 都入队，浏览器释放即出队；**TestRun 行在锁获取后才开始落**（排队不进台账——避免僵尸 running 行，受理即返回、runList 见行为准）；同任务 inflight（含排队中）照既有 inflight 去重——同任务重触发跳过本 tick 不算 missed；跨任务排队不触发 catchUp（等执行完下个 tick 自然重估）。不并发多浏览器（YAGNI，⑤ 之后再议）

## 6. 桌面 UI（R96）

- 团队 tab 扩两区（门控沿所选连接 + `uitestRun` 能力键，无键隐藏零报错）：
  - 「调度」：列表（名称/进度/下次运行/启用态/创建者）+ 新建对话框（名称/scheduleJson 选择器照桌面 automation 先例/中心用例多选）+ 立即运行/暂停恢复（toggle）/删除（权限徽标——创建者或 owner）
  - 「运行」：runList（时间/用例/触发者/状态/步骤统计）+ runDetail（步骤时间线+截图/diff 内嵌图——runArtifact 流）
  - 团队用例列表行：「运行」按钮（caseRun 单用例立即跑——受理 toast，runList 刷新见行）
- 本地用例库/本地调度面零变化；i18n zh/en；capability 判定用连接运行时上报值

## 7. 测试策略

- server jest：解析链降级（dev 态）；调度 targetKind=uitest 触发形状与 computeNextRun 复用零回归；批语义（聚合/全缺硬停/部分缺照跑）；run 台账落行与步骤结果；基线 first-run/比对/diff 落盘（数据根子树）；vault 内部解封注入（明文不出进程断言）；权限矩阵（member 建/删他人 403/owner 全量）；runArtifact 路径白名单（逃逸拒绝）；审计落行；capability 含 `uitestRun`
- desktop vitest：团队 tab 两区五态门控/调度 CRUD 调用形状/运行列表与详情渲染/权限徽标；本地面零回归
- E2E：server 侧真浏览器冒烟（dev 态解析链）——发布中心用例→建调度→RunNow→runList 见 passed→runDetail 截图可读；`test:e2e:server` 扩链
- Docker：镜像构建冒烟（runtime 基座内置 chromium 启动自检——文档级验证步骤，CI 无 Docker 环境则记部署文档核对单）

## 8. Approaches（已裁）

| 件 | 方案 | 裁定 | 理由 |
|---|---|---|---|
| 部署形态 | Docker-only（Playwright 官方 Debian 基座） | **选定（用户）** | Alpine/musl 不在 Playwright 支持面，apk 补依赖不稳；官方镜像开箱 |
| | Alpine+apk 补依赖 | 否 | 不支持面，长期坑 |
| | bare node 系统浏览器（生产） | 否 | 用户部署形态已定 Docker |
| 调度模型 | 复用 automation 域扩 targetKind=uitest | **选定** | scheduler/runner/retention 全在+桌面二期先例；独立调度面=重复造轮 |
| | 独立 schedule 模块 | 否 | 同上 |
| run 台账 | server 镜像表只收 server run | **选定** | 裁定 A 落位；两执行端各管各库无同步 |
| | run 上报合并中心（二线 B 案复活） | 否 | 当时已否——双生产端上报链复杂度不因 ③ 改变 |
| 基线 | server 独立演进（centralId 键控） | **选定** | 双向同步=新同步面；runDetail 可见已满足协作 |
| 建调度权限 | member 可建 | **选定（用户确认）** | 贡献模式连续性；删改=创建者或 owner |
| 并发 | v1 单浏览器顺序 | **选定** | YAGNI；⑤ 后按需议池化 |

## Rulings（续 R74–R85）

- R86 部署：Docker-only；runtime 基座换 Playwright 官方镜像（版本钉死随 playwright 依赖）；dev 态走 binary-resolver server 版解析链；六坑文档补记基座变更
- R87 调度挂 automation 域：automationTask +targetKind/uitestTargetJson（镜像桌面 v3 增量）；批语义 server 版单份（实现分置无共享运行时，纯函数面复用 core）
- R88 run 台账=server 镜像表只收 server run（二线裁定 A 落位；桌面本地台账不动）
- R89 调度 member 可建；修改/删除=创建者或 owner；runList/runGet/runArtifact 全员可读（R60 精神）
- R90 视觉基线 server 独立演进（centralId 键控落 server 数据根）；不做双向同步；桌面缓存行本地重放用本地基线
- R91 vaultGet 通道维持现状（桌面拉取/同步对齐链仍消费）；server 执行器内部解封注入，明文不出进程
- R92 capability 新增 `uitestRun`（不搭便车，同 R70/R76 防护理）
- R93 通知分发留 ⑤（本线 run 状态变化只落台账）
- R94 runArtifact 图像流照 library readImage 先例（数据根相对路径白名单，逃逸拒绝）
- R95 迁移号现场核对（写作 15_——13_/14_ 已被并行批占用，实现时以实际下一空版为准）
- R96 团队 tab「调度」「运行」两区 + 用例列表行 caseRun 按钮；capability `uitestRun` 门控
- R97 单浏览器 FIFO 排队：撞锁入队不拒绝；TestRun 行锁后落（排队不进台账）；同任务 inflight 去重照旧；跨任务排队不触发 catchUp
- R98 `automationTask.createdByMemberId`（团队调度创建者——权限判定与列表显示数据源）；member 建的行 userId=null（既有 REST automation 面不可见=零回归，scheduler 无 userId 过滤可扫）
- R99 compose `TIANSHU_DATA_ROOT=/app/data`（baselines/runs 长寿命上卷；既有子树位置迁移注记进第七坑文档）
- R100 `caseRun`=单用例立即跑通道（member 可/manual）；`scheduleToggle`=启用暂停（v1 无全量 update——改名改 cron 重建代替）
