# 工作流团队共享（graphLibrary）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 工作流中心库（uitest 模式）：级联发布 / 拉取（引用重写）/ 显式同步（乐观锁）/ 中心版本链，capability `graphLibrary` 门控降级。

**Architecture:** server 照 CentralTestCase 先例新增两表 + `graph-library/*` 八端点；桌面照 caseLibrary 惯例——publish/sync/pull 必经主进程编排口（闭包解析、密钥检测、引用重写、重绑清单都在主进程纯函数），list/get/versions/versionGet/rollback/delete 六通道直通；本地 `graphDefinition` 加三列镜像字段（迁移 v23）。

**Tech Stack:** NestJS + Prisma（server）、Electron 主进程 IPC + React + React Query（桌面）、`@tianshu/protocol`（契约）、Vitest / Jest（测试）。

**Spec:** `docs/superpowers/specs/2026-12-28-graph-team-library-design.md`（实现从它论证；执行者两份都读）。

## Global Constraints

- 2026-12-27 口径：所有改动直接提交在本地 `main`（不切功能分支）；只跑改动面的门；不推送；不为存量数据做回填。
- 每批的门：改动到的测试文件单跑（桌面 `apps/tianshu-desktop` 下 `npx vitest run <文件…>`；server `npm run test` 或 `npx jest <路径>`）→ 仓库根 `npm run typecheck`、`npm run lint`；改 `packages/tianshu-protocol` 后另跑 server `npm run sync:core`（会连 protocol 一起 build）或 `npm --prefix packages/tianshu-protocol run build`；本计划不改 `packages/tianshu-core` 源码（若实现中确需改，先停下来报控制器——密钥检测等纯函数定位在桌面主进程）。
- 模型分工（派单时用）：誊写型 haiku、判断型与任务评审 opus、整分支终审 fable；sonnet 403。
- 三个旧分支 `b1-mcp-oauth` / `b3-vector-upgrade` / `feat/windows-custom-titlebar` 别动。
- 环境坑（详见 memory `tianshu-e2e-environment`）：裸 `grep` 含双引号恒不命中（用 Grep 工具或 `/usr/bin/grep`）；仓库根 `"type": "module"` 临时脚本用 `.cjs`；Bash 内联长脚本会炸（Write/heredoc 落盘）；`rm -rf` 恒被拒（`rm -r <绝对路径>` 放行）；vitest 路径过滤是子串匹配；测试文件**不要从 `@tianshu/core` 主入口 import**；写测试先对未改代码预跑（RED 可能是别的原因）。
- 桌面迁移纪律：新 step 进 `apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts` 并登记 `registry.ts` 的 `MIGRATIONS`、`electron/Constants.ts` 版本常量 22→23、根 CLAUDE.md 数据库版本段——四件一次做全；DDL 照 v22 先例（`$executeRawUnsafe` + `IF NOT EXISTS`、不调模型面、不走 v1 快照；SQLite `ADD COLUMN` 无 `IF NOT EXISTS`，幂等用 PRAGMA table_info 判存在）。

## Review Focus

1. **内嵌密钥检测的覆盖面**：新增节点类型带敏感字段时清单常量漏更新 → Task 5 的检测规则测试钉住「已知四类节点字段全部命中 + 未知 kind 不误报」。
2. **引用重写的确定性**：同一图两个子图节点分引 X、Y → Task 5 的重写测试断言两个节点各自改到正确目标（refs 边 `nodeId` 定位）。
3. **并发双拉**：两人同时拉同一中心条目 → Task 4 的唯一索引测试（第二次落库撞 `UNIQUE` 走 update 路径不炸）。
4. **乐观锁冲突的呈现**：sync 撞 `GRAPH_LIB_VERSION_CONFLICT` → Task 8 的测试断言冲突回执带中心当前版本、本地三列不被污染。
5. **中心已删的 detach**：sync 撞 404 → Task 8 的测试断言三列被清、本地图行与版本历史原样保留、行菜单回到纯本地态。

---

### Task 1: server 迁移 19_graph_team_library（两表）

**Files:**
- Create: `apps/tianshu-server/prisma/migrations/19_graph_team_library/migration.sql`
- Modify: `apps/tianshu-server/prisma/schema.prisma`（`CentralTestCase` 附近追加两个模型）
- Modify: `apps/tianshu-server/prisma/pg/schema.prisma`（PG 变体，跑派生脚本或手工同步——照 `prisma/derive-pg.mjs` 惯例）
- Test: `apps/tianshu-server/test/graph-library/migration.spec.ts`

**Interfaces:**
- Produces: 表 `CentralGraph`（id/name/description/graphJson/tagsJson/refsJson/version/createdByMemberId/lastModifiedByMemberId/lastModifiedAt/createdAt/updatedAt + `@@index([lastModifiedAt])`）与 `CentralGraphVersion`（id/graphId/version/name/description/graphJson/refsJson/modifiedByMemberId/modifiedAt + `@@index([graphId, version])`）——设计 §5.1 的列清单逐列照抄。无外键（`relationMode="prisma"` 惯例）。

- [ ] **Step 1: 写迁移测试（失败）**

测试照 server 真库 spec 先例（`test/` 下现有 prisma 相关套件的写法）：对临时库跑迁移 SQL，断言两表存在、列齐全、唯一/普通索引在位、`CentralGraphVersion` 的 `(graphId, version)` 组合可重复插入不同 version。

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-server && npx jest test/graph-library/migration.spec.ts`
Expected: FAIL（表不存在）

- [ ] **Step 3: 写 migration.sql + schema.prisma 两模型 + PG 变体**

SQL 照 `12_team_credential_vault/migration.sql` 的风格（`CREATE TABLE IF NOT EXISTS` + 建索引）；schema.prisma 按设计 §5.1 的 prisma 块逐列抄（含字段注释）。PG 变体按仓库惯例派生。

- [ ] **Step 4: 跑绿 + prisma:generate**

Run: `cd apps/tianshu-server && npx jest test/graph-library/migration.spec.ts && npm run prisma:generate`
Expected: PASS、客户端生成无错

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-server/prisma apps/tianshu-server/test/graph-library
git commit -m "feat(server): 中心工作流库两表迁移——CentralGraph 与 CentralGraphVersion（引用边 refsJson、乐观锁 version、append-only 版本链）"
```

### Task 2: 协议契约与 capability（@tianshu/protocol）

**Files:**
- Modify: `packages/tianshu-protocol/src/server-event.ts`（capability 数组加 `"graphLibrary"`；`ENDPOINTS` 加 `graphLibrary` 八端点字典；通道名常量与载荷类型）
- Test: `packages/tianshu-protocol` 的既有类型测试形态（若无常测则 server jest 的契约测试钉）

**Interfaces:**
- Consumes: Task 1 的表名（注释引用）。
- Produces（后续任务全部依赖，名字逐字固定）：
  - capability 值 `"graphLibrary"`（进上报数组）
  - `ENDPOINTS.graphLibrary = { list, get, publish, sync, delete, versions, versionGet, rollback }`，端点路径 `graph-library/list` 等 8 个
  - 载荷类型：`GraphLibraryPublishPayload { entries: [{ clientKey: string, name, description, graphJson, refs: [{ nodeId: string, clientKey: string, refName: string }] }] }`、`GraphLibraryPublishResult { items: [{ clientKey, centralId, version }] }`、`GraphLibrarySyncPayload { centralId, baseVersion, name, description, graphJson, refs, force?: boolean }`、`GraphLibraryEntry`（list 行：不含 graphJson）、`GraphLibraryDetail`（get 回包：含 graphJson、refsJson）、`GRAPH_LIB_VERSION_CONFLICT` / `GRAPH_LIB_IN_USE` 错误码字符串
  - 通道名常量：`server:graphLibraryList/Get/Publish/Sync/Delete/Versions/VersionGet/Rollback`（桌面直通与编排口的命名基准）

- [ ] **Step 1: 按 server-event.ts 的 caseLibrary 段落形态追加 graphLibrary 段**（capability 数组一行、ENDPOINTS 八端点、类型与常量；对齐既有注释风格）
- [ ] **Step 2: 构建 + 消费方类型检查**

Run: `npm --prefix packages/tianshu-protocol run build && cd apps/tianshu-server && npm run build`
Expected: 两处 exit 0

- [ ] **Step 3: 提交**

```bash
git add packages/tianshu-protocol
git commit -m "feat(protocol): graphLibrary capability 与 graph-library/* 八端点契约（发布/同步载荷、refs 带 nodeId、错误码）"
```

### Task 3: server `graph-library.controller.ts` + service + jest（8 端点）

**Files:**
- Create: `apps/tianshu-server/src/modules/team/graph-library.controller.ts`
- Create: `apps/tianshu-server/src/modules/team/graph-library.service.ts`
- Modify: `apps/tianshu-server/src/modules/team/team.module.ts`（装配）
- Test: `apps/tianshu-server/test/graph-library/graph-library.controller.spec.ts`

**Interfaces:**
- Consumes: Task 1 两表（Prisma 客户端）、Task 2 的类型与错误码、既有 `@TeamFace()` 装饰器与团队鉴权（照 `case-library.controller.ts`）。
- Produces: 8 端点行为——
  - `list`：条目数组（不含 graphJson），带 refs 摘要 / version / 修改人；
  - `get`：单条详情（含 graphJson）；不存在 404（信封 message = 错误码，照 TeamStatusFilter 惯例）；
  - `publish`：逐条建 CentralGraph + Version v1，refs 的 clientKey→uuid 换算；**同名条目已存在**时回 `GRAPH_LIB_NAME_TAKEN`（带条目名——桌面据此走同指纹复用，见 Task 5）；
  - `sync`：`baseVersion` 不匹配回 `GRAPH_LIB_VERSION_CONFLICT`（data 带中心当前 version）；`force: true` 跳过比对；成功递增 version + 记版本链；
  - `delete`：创建者或 owner（照 `central-case.service.ts` 的判定先例）；`refsJson` 有入边回 `GRAPH_LIB_IN_USE`（带引用方名）；成功级联删版本行；
  - `versions` / `versionGet` / `rollback`：照 CentralTestCaseVersion 语义（rollback = 目标版快照追加新 version，乐观锁）。
  - 审计：写径动作进活动流（照 caseLibrary 的审计动作命名惯例）。

- [ ] **Step 1: 写 controller spec（失败）**——用例清单：list 空库 / 有条目；get 存在 / 不存在 404；publish 单条 / 级联多条（refs 换算落 refsJson）/ 同名拒；sync 版本匹配递增 / 不匹配 CONFLICT / force 覆盖；delete 创建者 / owner / 他人 403 / 被引用 IN_USE；rollback 追加新版。幂等字段（lastModifiedBy 等）按值断言。
- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-server && npx jest test/graph-library/graph-library.controller.spec.ts`
Expected: FAIL（controller 不存在）

- [ ] **Step 3: 实现 controller + service**（DTO 内联；service 照 `central-case.service.ts` 结构；全端点 `@TeamFace()`）
- [ ] **Step 4: 跑绿 + 全套件不回归**

Run: `cd apps/tianshu-server && npx jest test/graph-library && npm run test -- --silent 2>&1 | tail -5`
Expected: 新用例全过；对照 [[server-jest-local-full-suite-baseline]] 基线无新增失败（按 git stash 对照法）

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-server/src apps/tianshu-server/test
git commit -m "feat(server): graph-library/* 八端点——级联发布(条目数组+引用换算)、乐观锁同步、创建者/owner 删除、被引用拒删、版本链与回滚"
```

### Task 4: 桌面迁移 v23（三列 + 唯一索引）

**Files:**
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts`（新 step `ensureGraphTeamLibrary`，id `graph-team-library`）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts`（MIGRATIONS 登记 v23）
- Modify: `apps/tianshu-desktop/electron/Constants.ts`（版本常量 22→23）
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（graphDefinition 加三列）
- Modify: `CLAUDE.md`（数据库版本 23、v23 条目）
- Test: `apps/tianshu-desktop/tests/infrastructure/migration-v23.test.ts`（照 migration-runner 真库测试先例；句柄登记 + afterAll 清理——清欠批 Task 9 的先例）

**Interfaces:**
- Produces: `graphDefinition` 三列——`centralId TEXT NULL`、`centralVersion INTEGER NULL`、`lastSyncedLocalVersion INTEGER NULL`；唯一索引 `graphDefinition_userId_centralId_key (userId, centralId)`（防并发双拉，SQLite 的 UNIQUE 索引；建索引用 `CREATE UNIQUE INDEX IF NOT EXISTS`）。schema.prisma 同步三列与 `@@unique([userId, centralId])`。

- [ ] **Step 1: 写迁移真库测试（失败）**——断言：三列存在且可空；唯一索引在位（同 userId+centralId 二次插入撞错）；存量图（无映射）不受影响；重复跑迁移幂等（PRAGMA 判存在分支生效）。
- [ ] **Step 2: 跑红**（`cd apps/tianshu-desktop && npx vitest run tests/infrastructure/migration-v23.test.ts`——列不存在）
- [ ] **Step 3: 实现 step + schema + 版本号 23 + CLAUDE.md**（DDL 按 v22 先例；`ADD COLUMN` 幂等用 PRAGMA table_info；unique index 用 `CREATE UNIQUE INDEX IF NOT EXISTS`）
- [ ] **Step 4: 跑绿 + 既有迁移套件不回归**

Run: `cd apps/tianshu-desktop && npx vitest run tests/infrastructure/migration-runner.test.ts tests/infrastructure/migration-registry.test.ts tests/infrastructure/migration-v23.test.ts && cd .. && cd .. && npm run typecheck && npm run lint`
Expected: 全 PASS / 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/electron apps/tianshu-desktop/prisma apps/tianshu-desktop/tests CLAUDE.md
git commit -m "feat(graph): 迁移 v23——graphDefinition 三镜像列（centralId/centralVersion/lastSyncedLocalVersion）与防并发双拉唯一索引；只加列不回填"
```

### Task 5: 主进程纯函数（闭包解析 / 密钥检测 / 引用重写 / 重绑清单）

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-team-library.ts`
- Test: `apps/tianshu-desktop/tests/ai/graph-team-library.test.ts`

**Interfaces:**
- Consumes: `@tianshu/core` 的 `parseGraphJson`/`validateGraph`（子路径按现有 import 形态）、`graph-schema` 的节点类型。
- Produces（Task 6/7/8 依赖，签名逐字固定）:
  - `resolveGraphClosure(rootGraphId: number, fetchGraphById: (id: number) => Promise<{ id: number; name: string; graphJson: string } | null>): Promise<{ entries: LocalEntry[]; missing: string[]; cycle: boolean }>`——BFS 闭包；`LocalEntry = { localId, name, description, graphJson, refs: [{ nodeId, localRefId, refName }] }`；missing 带图名；环即 `cycle: true`。
  - `scanEmbeddedSecrets(graphJson: string): SecretHit[]`，`SecretHit = { nodeName: string; nodeKind: string; fieldPath: string }`——检测规则按字段清单常量 `SECRET_FIELD_PATHS`（http auth basic password / bearer token / headers 值 / acs3 accessKeySecret；email smtp password；database 直配 host/username/password——无 `dataSourceId` 才算；notify webhookUrl；非空即敏感）。
  - `rewriteGraphRefs(graphJson: string, resolve: (centralId: string) => number | null): { graphJson: string; unresolved: string[] }`——按 refs 边语义重写（实现按「解析 nodes、对 kind ∈ subflow/iterate 的节点用发布中心边 nodeId 匹配」的确定性重写）；`unresolved` 非空即整组失败。
  - `scanRebindNeeded(graphJson: string, lookup: { hasModel(id: number): boolean; hasProvider(id: number): boolean; hasDataSource(id: number): boolean }): RebindHit[]`，`RebindHit = { nodeName: string; nodeKind: string; kind: "model" | "provider" | "dataSource" | "localPath" }`——重绑清单（含 http 本机绝对路径提示 L5）。

- [ ] **Step 1: 写失败测试**——用例钉 Review Focus 1/2 + 闭包 BFS（链式 A→B→C、缺失带名、环中止）、密钥四类节点全命中 + llm 节点不误报 + `dataSourceId` 路径的 database 不算直配、重写后 `validateGraph` 过且两节点各指对目标、重绑清单含 model/provider/dataSource/localPath 四类。测试夹具用最小合法图（照 `tests/ai/graph-schema.test.ts` 的夹具形态）。
- [ ] **Step 2: 跑红**
- [ ] **Step 3: 实现四个纯函数**（单文件；函数 ≤20 行口径，超了拆 helper；密钥清单常量导出便于后续批次补字段）
- [ ] **Step 4: 跑绿 + 门**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/graph-team-library.test.ts && cd ../.. && npm run typecheck && npm run lint`
Expected: PASS / 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/orchestration/graph-team-library.ts apps/tianshu-desktop/tests/ai/graph-team-library.test.ts
git commit -m "feat(graph): 团队共享纯函数——闭包解析、内嵌密钥检测（字段清单常量）、按 nodeId 引用重写、模型重绑清单"
```

### Task 6: 桌面 IPC 编排口与直通

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-team-library-ipc.ts`
- Modify: `apps/tianshu-desktop/electron/domains/console/ipc.ts`（六直通：`server:graphLibraryList/Get/Versions/VersionGet/Rollback/Delete`——照 796 行 caseLibrary 直通形态；publish/sync/pull 不直通）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`（编排口通道白名单登记 + 守卫测试数据）
- Modify: `apps/tianshu-desktop/electron/Application.ts` 或 orchestration 装配处（注册编排口 handler）
- Test: `apps/tianshu-desktop/tests/ai/graph-team-library-ipc.test.ts` + 既有 ipc-channels 守卫测试自动覆盖

**Interfaces:**
- Consumes: Task 3 端点（经既有 server 调用设施）、Task 5 纯函数、Task 4 三列（经 prisma 客户端）。
- Produces（渲染层依赖的 IPC 通道，名字逐字固定）:
  - `orchestration:graphLibraryPublish { graphId }` → 编排：闭包解析 → 密钥检测（未确认即回 `{ needSecretConfirm: SecretHit[] }`，带图分组）→ 同名/同指纹对齐（§6.3）→ publish → 三列落库。回包 `{ published: [{ localId, centralId }], reused: [...] }` 或 `{ needSecretConfirm }` 或错误码。
  - `orchestration:graphLibraryConfirmPublish { graphId, confirmSecrets: true }` → 勾选确认后的真发布（同上路径跳过检测闸）。
  - `orchestration:graphLibraryPull { centralId }` → get 依赖闭包（循环 get，缺一条中止带名）→ 引用重写 → validateGraph → 落地（create/update）→ 三列落库 → 重绑清单。回包 `{ pulled: [{ localId, centralId }], rebind: RebindHit[] }`。
  - `orchestration:graphLibrarySync { graphId, force?: boolean }` → 读镜像三列 → sync → 成功刷新 `centralVersion/lastSyncedLocalVersion`；`GRAPH_LIB_VERSION_CONFLICT` 原样上抛（渲染层呈现）；404 → **detach**（清三列）并回 `{ detached: true }`。
  - `orchestration:graphLibraryStatus { graphIds: number[] }` → 批量回 `{ [graphId]: { centralId, centralVersion, lastSyncedLocalVersion, localVersion } }`（列表状态判定数据源）。
- 守卫：新 invoke 通道全部进 `IPC_INVOKE_ALLOWLIST`（既有守卫测试自动钉）。

- [ ] **Step 1: 写失败测试**——publish 闸（有密钥未确认回 needSecretConfirm / 确认后走通）、pull 的重写与清单、sync 冲突上抛不动三列、sync 404 detach 清三列、状态判定的四种组合。server 侧全部打桩（照既有 server:* 桩形态）。
- [ ] **Step 2: 跑红**
- [ ] **Step 3: 实现编排口 + 直通六通道 + 白名单登记**
- [ ] **Step 4: 跑绿 + 门**（含 ipc-channels 守卫测试）

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/graph-team-library-ipc.test.ts tests/commons/ipc-channels.test.ts && cd ../.. && npm run typecheck && npm run lint`
Expected: PASS / 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/electron apps/tianshu-desktop/tests/ai/graph-team-library-ipc.test.ts
git commit -m "feat(graph): 团队共享 IPC 编排口——发布闸(密钥确认)、拉取落地(重写+重绑清单)、同步/冲突/404 detach、状态判定通道；六直通"
```

### Task 7: 渲染层——api、发布对话框、列表入口

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/api/graph-team-library.api.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-publish-dialog.tsx`（密钥检测清单 + 勾选 + 提醒文案）
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-pull-dialog.tsx`（中心条目列表 + 拉取 + 重绑清单呈现）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-table.tsx`（镜像标记「来自中心」、行菜单「发布到团队 / 同步到团队 / 拉取更新 / 中心版本历史」、状态判定）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/`（React Query 键：`["graphTeamLibrary", "status", ...]` 等，对齐既有查询键惯例）
- Test: `apps/tianshu-desktop/tests/ai/graph-publish-dialog.test.tsx`、`graph-table-team-library.test.tsx`

**Interfaces:**
- Consumes: Task 6 的五个编排口通道 + 六直通通道（ipcRenderer 形态照既有 api 文件）。
- Produces: 列表行状态判定（照设计 §7.1 表格实现为纯函数 `libraryRowState(row, centralVersionNow?)`，放 api 文件导出，测试钉四态 + 纯本地）。
- capability 降级：`graphLibrary` 能力缺失（远程主机或远端未上报）时全部入口与小标记不出现——照 caseLibrary 在团队页的降级先例；本地主机恒可用（capability 只约束 server 侧，本地编排口不经能力协商——**实现注意**：本地主机无 server 连接时通道照常可用；入口的显隐判据在计划期对照 caseLibrary 团队页实况核对后定，方向是「本地图的共享入口不依赖能力，远程主机工作流不出入口」（设计 §8））。

- [ ] **Step 1: 写失败测试**——发布对话框：无密钥直接确认；有密钥列清单默认全不勾、文案含「全员可见并进版本快照」；不勾不放行（needSecretConfirm 回填）；行菜单状态四态显隐；镜像标记渲染。
- [ ] **Step 2: 跑红**
- [ ] **Step 3: 实现 api + 两对话框 + 列表接入**
- [ ] **Step 4: 跑绿 + 门**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/graph-publish-dialog.test.tsx tests/ai/graph-table-team-library.test.tsx && cd ../.. && npm run typecheck && npm run lint`
Expected: PASS / 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react apps/tianshu-desktop/tests/ai
git commit -m "feat(graph): 列表的团队共享入口——发布对话框(密钥勾选制)、拉取对话框(重绑清单)、镜像标记与四态行菜单"
```

### Task 8: 同步流、拉取更新与 detach（渲染层接线）

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/`（行菜单动作接线、冲突对话框、拉取更新确认、重绑清单复用）
- Test: `apps/tianshu-desktop/tests/ai/graph-sync-flow.test.tsx`

**Interfaces:**
- Consumes: Task 6 的 sync/状态通道、Task 7 的 api 与对话框组件。
- Produces: 完整同步闭环——同步成功刷新状态、`GRAPH_LIB_VERSION_CONFLICT` 出冲突对话框（列中心当前版本；「先拉取更新」/「强制覆盖」二次确认）、`detached: true` 回执出「已转回本地」提示并刷新列表。

- [ ] **Step 1: 写失败测试**——同步成功刷新、冲突对话框两选项的回执路径（force 带二次确认）、detach 提示与菜单回落纯本地态。
- [ ] **Step 2: 跑红**
- [ ] **Step 3: 实现接线**
- [ ] **Step 4: 跑绿 + 门**（同 Task 7 门）
- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react apps/tianshu-desktop/tests/ai/graph-sync-flow.test.tsx
git commit -m "feat(graph): 同步闭环——冲突对话框(拉取更新/强制覆盖)、404 转回本地、状态刷新"
```

### Task 9: 中心版本链对话框

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-central-versions-dialog.tsx`
- Modify: 列表行菜单「中心版本历史」接线
- Test: `apps/tianshu-desktop/tests/ai/graph-central-versions-dialog.test.tsx`

**Interfaces:**
- Consumes: 六直通的 versions/versionGet/rollback；展示形态复用 `GraphVersionsDialog` / `graph-version-diff-pane` 的组件（另接中心数据源；**中心链与本地 50 版不混排**——设计 §7.2）。
- Produces: 中心链只读浏览 + 回滚（乐观锁；回滚后中心版本递增，镜像行出「中心有更新」）。

- [ ] **Step 1: 写失败测试**——链渲染（版本号 / 修改人 / 时间）、版本详情展开、回滚调用与成功回执。
- [ ] **Step 2: 跑红**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑绿 + 门**
- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react apps/tianshu-desktop/tests/ai/graph-central-versions-dialog.test.tsx
git commit -m "feat(graph): 中心版本链对话框——只读浏览与回滚(与本地版本历史两条线不混排)"
```

### Task 10: 文档收尾

**Files:**
- Modify: `docs/user-manual.md`（§13 新小节「团队共享」：发布 / 拉取 / 同步 / 冲突 / 中心已删；密钥勾选说明）
- Modify: `docs/update-log.md`（`## Unreleased` 加条目：团队共享、密钥勾选制、重绑清单、能力门控降级）
- Modify: `CLAUDE.md`（路由行的能力与通道一句话、`server:graphLibrary*` 直通口径若与 caseLibrary 段落同处则并入）
- Modify: `docs/architecture/complexity-budget.md`（后手入册：provider+模型名映射法、团队 PG 凭据 vault、中心编辑租约、移动端入口）
- Test: 无（纯文档）

- [ ] **Step 1: 写四份文档**（手册措辞照既有 §13 风格；台账条目带来源批次与去向）
- [ ] **Step 2: 自查对照设计 §8 已知限制逐条落位**
- [ ] **Step 3: 提交**

```bash
git add docs CLAUDE.md
git commit -m "docs(graph): 团队共享收尾——手册团队共享节、更新日志、CLAUDE.md 能力与通道、复杂度台账后手入册"
```

## 执行期注意

- 计划里的测试代码写完先**对着未改代码预跑**（RED 的失败原因必须是「东西不存在/行为未实现」，不是夹具或类型错）。
- 每任务收尾对动过的文件跑 prettier + eslint（提交步前）。
- 派单提醒子代理：裸 `grep` 双引号坑、`@tianshu/core` 主入口 import 禁令、`/tmp` 的 cygpath、`rm -rf` 禁用。
- 整分支终审（fable，按 server / 桌面主进程 / 渲染层与文档拆三份并行）+ 一次修复波 + 范围化复审照既定流程；终审前把「新写的每句陈述对着代码核」逼进评审简报（清欠批任务 10 的教训）。
