# uitest 桌面端界面重做 · 批 1「用例库」Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付 DR 战线批 1：数据库迁移 v20（四批共用，一次做全）、新的用例页（目录树、统计条、可筛选排序的表格、多选批量操作、新建与复制）、模块壳与路由，以及它们依赖的主进程通道。

**Architecture:** 桌面端 Electron 主进程（Prisma + SQLite 仓储，`handleUser` 注册的 IPC 通道）和渲染层（React Query 取数、React Router 嵌套路由）。版本历史从本批起在仓储层记录，界面留到批 3。新通道的处理器放进新的小文件，不再往 1800 行的 `uitest-ipc.ts` 里堆；新模块用到的 `replayCase` 由 `uitest-ipc.ts` 以参数注入，模块之间不互相引用。

**Tech Stack:** TypeScript、Electron 44、Prisma 7 + better-sqlite3、React 19、React Router 7、React Query、zustand、shadcn/Radix、Tailwind 4、react-i18next、Vitest。

**Spec:** `docs/superpowers/specs/2026-12-19-uitest-desktop-ui-redesign-design.md`（下文的 DR 编号都指它；批 1 的范围见它 §12 表格的第一行）

## Global Constraints

- 只做桌面端。批 1 不改 `packages/`，不需要重建 core 的 `dist`。
- 迁移不碰 `script/v1` 快照。v20 是 `electron/infrastructure/migrations/steps.ts` 里的代码步骤 `ensureUitestDesktopUi`，**只用不带绑定参数的裸 SQL**（`$queryRawUnsafe` / `$executeRawUnsafe`）——真库重放测试的 Prisma 替身只收 SQL 字符串，绑定参数会被丢掉。
- `Constants.DATABASE_VERSION` 改为 20。
- 改了 `prisma/schema.prisma` 之后，在 `apps/tianshu-desktop` 下跑 `npx prisma generate`；生成物 `electron/generated/prisma` 是入库的，随提交一起走。
- IPC：新通道一律用 `handleUser` 注册、入参手写校验、归属按 `userId`（和 `workspaceId`）过滤，并登记进 `electron/commons/ipc-channels.ts` 的 `IPC_INVOKE_ALLOWLIST` 或 `IPC_EVENT_ALLOWLIST`。
- 通道总数在 `tests/uitest/uitest-ipc.test.ts:363` 被钉死（`toHaveLength(25)`），每加一个、删一个都要改：Task 4 后 32，Task 5 后 33，Task 7 一删一加仍是 33，Task 8 后 35。
- 不刷新 `updatedAt` 的三类写入（最近结果三个字段、目录、优先级）只走原生 SQL，全部参数化（DR59）。
- 主题色只用主题变量。状态色沿用先例：通过 `emerald`、失败和异常 `destructive`、运行中 `primary`。
- 文案一律 `t()`，`zh-CN` 与 `en-US` 的 `uitest.json` 同步；禁止在 JSX 里写死中英文。计划里写「加文案键」的地方给的是键名和 zh-CN 原文，en-US 自己写对应译文。
- 文件名 kebab-case，组件名 PascalCase，CSS 类名 kebab-case。
- 测试文件不在类型检查门内（`npm run typecheck` 只管 `src-react/` 和 `electron/`），手工构造的夹具缺字段不会被工具发现——计划里点到哪个夹具就补哪个。
- 所有命令在 `apps/tianshu-desktop` 下执行。单测用 `npx vitest run <文件>`。本机全量 vitest 有约 115 个 Windows 环境基线失败，验收以改动相关的测试文件单跑为准。
- 提交信息沿用仓库风格：`feat(uitest): DR 批1 Task N——<摘要>`（测试与文档用 `test(uitest)` / `docs(uitest)`），一句话中文摘要。
- `CLAUDE.md` 由控制器本人改，不派给子代理。
- 批 1 的最低测试线见设计文档 DR81：每个新页面至少覆盖加载、空、出错、就绪四态；每个新通道都要有归属校验的测试（别人的 id 一律拒绝）；`npm run test:e2e:uitest` 全绿才算完。

## Review Focus

规格文档隐含、但各任务的测试不一定碰得到的五种情况。右边是钉住它的任务。

| # | 情况 | 一个正常的人会期望什么 | 钉在 |
|---|---|---|---|
| 1 | 打开用例页时有用例正在跑（含后台的定时回归） | 统计条「运行中」计数正确，那一行显示转圈；「最近结果」仍是上一次跑完的结果，不把「运行中」当成最近结果 | Task 13 |
| 2 | 一次选中 500 行以上再做批量操作 | 通道明确报错而不是崩溃；批量条在超过 500 时就禁用按钮并写明上限 | Task 4、Task 14 |
| 3 | 用例的目录已经不存在（另一个窗口删了目录，或数据异常） | 这一行出现在「未分组」里，不丢、不崩 | Task 9 |
| 4 | 批量操作里混着团队只读行 | 启用、停用、删除跳过它们并提示跳过了几个；移动、优先级照常生效 | Task 14 |
| 5 | 搜索框里有首尾空格或大小写不同的词 | 去掉首尾空格后不分大小写地匹配名称、入口地址、标签、描述 | Task 9 |

---

### Task 1: 迁移 v20——两张新表、八个新列、三类回填

规格：DR56、DR57。迁移一次做全（四批共用 v20），后面三批不再动表。

**Files:**
- Modify: `prisma/schema.prisma:611-651`（`testCase`、`testRun` 加列；文件末尾加两个 model）
- Modify: `electron/infrastructure/migrations/steps.ts`（文件末尾新增 `ensureUitestDesktopUi`）
- Modify: `electron/infrastructure/migrations/registry.ts:95-101`（登记 v20）
- Modify: `electron/Constants.ts:49-53`（版本注释与数值）
- Modify: `tests/infrastructure/migration-runner.test.ts`（v19 用例之后新增一个用例）
- Modify: `tests/uitest/db-sql-consistency.test.ts:246-249`（`POST_V2_ADDED_COLUMNS`）与文件末尾（新增一个 describe）
- Modify: `tests/uitest/uitest-repo.test.ts:98-138`、`tests/uitest/uitest-ipc.test.ts`（`makeCaseRow` / `makeRunRow` 夹具补新列）
- Generate: `electron/generated/prisma/*`

**Interfaces:**
- Produces: `steps.ensureUitestDesktopUi(): Promise<void>`（注册表 v20 的 `up`）
- Produces: Prisma model `testFolder`、`testCaseVersion`
- Produces: `testCase` 新列 `folderId Int?`、`priority Int?`、`lastRunId Int?`、`lastRunStatus String?`、`version Int @default(1)`；`testRun` 新列 `failureCategory String?`、`datasetIndex Int?`、`attempt Int?`

- [ ] **Step 1: 写失败的迁移重放测试**（加在 `migration-runner.test.ts` 的 v19 用例之后）

```ts
it("v20（DR 批1）：v19 库升级恰一步——两张新表、八个新列、三类回填，重跑幂等", async () => {
  await openFreshDb("app-v20");
  await runMigrations(19, RUNNABLE);
  const db = realDb.current;
  const insertCase = db.prepare(
    "INSERT INTO testCase (userId, workspaceId, name, stepsJson, updatedAt) VALUES (?, ?, ?, '[]', ?)",
  );
  const caseA = Number(insertCase.run(3, 7, "A", "2026-12-01 00:00:00").lastInsertRowid);
  const caseB = Number(insertCase.run(3, 7, "B", "2026-12-01 00:00:00").lastInsertRowid);
  const insertRun = db.prepare(
    "INSERT INTO testRun (caseId, triggerType, status, stepsSnapshotJson, finishedAt) VALUES (?, 'replay', ?, '[]', ?)",
  );
  const runA1 = Number(insertRun.run(caseA, "failed", "2026-12-02 00:00:00").lastInsertRowid);
  const runA2 = Number(insertRun.run(caseA, "passed", "2026-12-03 00:00:00").lastInsertRowid);
  db.prepare(
    "INSERT INTO testStepResult (runId, stepIndex, stepKind, status, detail) VALUES (?, 1, 'expect', 'failed', ?)",
  ).run(runA1, "Timeout 30000ms exceeded waiting for locator");
  // 升级前这些列还不存在（证明下面断言到的是 v20 回填的产物）
  expect(
    db.prepare("SELECT name FROM pragma_table_info('testCase')").all().map((r) => (r as { name: string }).name),
  ).not.toContain("lastRunId");

  const upgraded = await runMigrations(FINAL, RUNNABLE);

  expect(upgraded.from).toBe(19);
  expect(upgraded.applied).toEqual(MIGRATIONS.slice(19).map((m) => m.id));
  expect(upgraded.applied).toEqual(["uitest-desktop-ui"]);
  const col = (table: string, name: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string; notnull: number; dflt_value: unknown;
    }>).find((c) => c.name === name);
  for (const name of ["folderId", "priority", "lastRunId", "lastRunStatus"]) {
    expect(col("testCase", name), `testCase 缺 ${name}`).toMatchObject({ notnull: 0, dflt_value: null });
  }
  expect(col("testCase", "version")).toMatchObject({ notnull: 1, dflt_value: "1" });
  for (const name of ["failureCategory", "datasetIndex", "attempt"]) {
    expect(col("testRun", name), `testRun 缺 ${name}`).toMatchObject({ notnull: 0, dflt_value: null });
  }
  expect(tableExists("testFolder")).toBe(true);
  expect(tableExists("testCaseVersion")).toBe(true);
  const indexNames = (table: string) =>
    (db.prepare(`PRAGMA index_list(${table})`).all() as Array<{ name: string }>).map((i) => i.name);
  expect(indexNames("testFolder")).toEqual(
    expect.arrayContaining(["testFolder_userId_workspaceId_parentId_name_key", "testFolder_userId_workspaceId_index"]),
  );
  expect(indexNames("testCaseVersion")).toEqual(
    expect.arrayContaining(["testCaseVersion_caseId_version_key", "testCaseVersion_userId_caseId_index"]),
  );
  // 回填一：最近结果两列（取运行 id 最大的那条）
  expect(db.prepare("SELECT lastRunId, lastRunStatus, version FROM testCase WHERE id = ?").get(caseA))
    .toEqual({ lastRunId: runA2, lastRunStatus: "passed", version: 1 });
  expect(db.prepare("SELECT lastRunId, lastRunStatus FROM testCase WHERE id = ?").get(caseB))
    .toEqual({ lastRunId: null, lastRunStatus: null });
  // 回填二：每个现有用例一个第 1 版
  expect(db.prepare("SELECT caseId, version, source, name, stepsJson FROM testCaseVersion ORDER BY caseId").all())
    .toEqual([
      { caseId: caseA, version: 1, source: "human", name: "A", stepsJson: "[]" },
      { caseId: caseB, version: 1, source: "human", name: "B", stepsJson: "[]" },
    ]);
  // 回填三：已有失败运行的归类
  expect(db.prepare("SELECT id, failureCategory FROM testRun ORDER BY id").all()).toEqual([
    { id: runA1, failureCategory: "timeout" },
    { id: runA2, failureCategory: null },
  ]);
  // 幂等：直跑第二遍不抛、不多写
  await expect(MIGRATIONS[19]!.up()).resolves.toBeUndefined();
  expect(db.prepare("SELECT COUNT(*) AS n FROM testCaseVersion").get()).toEqual({ n: 2 });
  expect(currentVersion()).toBe(FINAL);
});
```

- [ ] **Step 2: 写失败的 schema 对照测试**（`db-sql-consistency.test.ts`）

`POST_V2_ADDED_COLUMNS` 改成：

```ts
const POST_V2_ADDED_COLUMNS: Record<string, string[]> = {
  testCase: ["credentialId", "centralId", "configJson", "folderId", "priority", "lastRunId", "lastRunStatus", "version"],
  testStepResult: ["diffImageRelPath"],
  testRun: ["failureCategory", "datasetIndex", "attempt"],
};
```

文件末尾加：

```ts
describe("prisma schema ↔ v20 代码步骤（DR 批1：目录、版本历史两表与八列）", () => {
  const added: Array<[table: string, name: string, type: string, nullable: boolean, ddl: string]> = [
    ["testCase", "folderId", "Int", true, "ALTER TABLE testCase ADD COLUMN folderId INTEGER"],
    ["testCase", "priority", "Int", true, "ALTER TABLE testCase ADD COLUMN priority INTEGER"],
    ["testCase", "lastRunId", "Int", true, "ALTER TABLE testCase ADD COLUMN lastRunId INTEGER"],
    ["testCase", "lastRunStatus", "String", true, "ALTER TABLE testCase ADD COLUMN lastRunStatus TEXT"],
    ["testCase", "version", "Int", false, "ALTER TABLE testCase ADD COLUMN version INTEGER NOT NULL DEFAULT 1"],
    ["testRun", "failureCategory", "String", true, "ALTER TABLE testRun ADD COLUMN failureCategory TEXT"],
    ["testRun", "datasetIndex", "Int", true, "ALTER TABLE testRun ADD COLUMN datasetIndex INTEGER"],
    ["testRun", "attempt", "Int", true, "ALTER TABLE testRun ADD COLUMN attempt INTEGER"],
  ];

  it("八个新列：schema 字段（类型/可空/默认值）↔ steps.ts 的 ALTER 语句；两张表补列前都有 pragma 守卫", () => {
    for (const [table, name, type, nullable, ddl] of added) {
      const field = schemaFields(table).find((f) => f.name === name);
      expect(field, `${table} 缺 ${name}`).toBeDefined();
      expect(field!.type).toBe(type);
      expect(field!.nullable).toBe(nullable);
      expect(field!.attrs.includes("@default("), `${name} 的 @default 有无`).toBe(ddl.includes(" DEFAULT "));
      expect(stepsText.includes(ddl), `steps.ts v20 缺：${ddl}`).toBe(true);
    }
    for (const table of ["testCase", "testRun"]) {
      expect(stepsText.includes(`SELECT name FROM pragma_table_info('${table}')`), `steps.ts 缺 ${table} 的 pragma 列守卫`).toBe(true);
    }
  });

  it("testFolder / testCaseVersion：建表列序列与唯一索引、索引对齐（本仓脚本命名约定 <表>_<列>_key / _index）", () => {
    expect(schemaFields("testFolder").map((f) => f.name)).toEqual(["id", "userId", "workspaceId", "parentId", "name", "createdAt", "updatedAt"]);
    expect(schemaFields("testCaseVersion").map((f) => f.name)).toEqual(["id", "userId", "caseId", "version", "source", "name", "baseUrl", "description", "tagsJson", "stepsJson", "configJson", "createdAt"]);
    expect(schemaUniqueColumns("testFolder")).toEqual([["userId", "workspaceId", "parentId", "name"]]);
    expect(schemaUniqueColumns("testCaseVersion")).toEqual([["caseId", "version"]]);
    expect(schemaIndexColumns("testFolder")).toEqual([["userId", "workspaceId"]]);
    expect(schemaIndexColumns("testCaseVersion")).toEqual([["userId", "caseId"]]);
    for (const ddl of [
      "CREATE TABLE IF NOT EXISTS testFolder (",
      "CREATE UNIQUE INDEX IF NOT EXISTS testFolder_userId_workspaceId_parentId_name_key ON testFolder (userId, workspaceId, parentId, name)",
      "CREATE INDEX IF NOT EXISTS testFolder_userId_workspaceId_index ON testFolder (userId, workspaceId)",
      "CREATE TABLE IF NOT EXISTS testCaseVersion (",
      "CREATE UNIQUE INDEX IF NOT EXISTS testCaseVersion_caseId_version_key ON testCaseVersion (caseId, version)",
      "CREATE INDEX IF NOT EXISTS testCaseVersion_userId_caseId_index ON testCaseVersion (userId, caseId)",
    ]) {
      expect(stepsText.includes(ddl), `steps.ts v20 缺：${ddl}`).toBe(true);
    }
  });
});
```

- [ ] **Step 3: 跑这两个测试确认失败**

Run: `npx vitest run tests/infrastructure/migration-runner.test.ts tests/uitest/db-sql-consistency.test.ts`
Expected: 新增的三个用例 FAIL（`MIGRATIONS.slice(19)` 为空；schema 里找不到 `testFolder`）；其余旧用例照旧 PASS

- [ ] **Step 4: 改 schema**

`testCase` 在 `lastRunAt` 之后加：

```prisma
  folderId     Int? // 目录（testFolder 行 id，DR 批1 v20）；null=未分组。本地字段，不随团队同步
  priority     Int? // 0–3 对应 P0–P3；null=未设置。本地字段
  lastRunId    Int? // 最近一次跑完的运行 id（冗余列，finishRun 原生 SQL 写）
  lastRunStatus String? // passed | failed | error（冗余列）
  version      Int       @default(1) // 当前版本号（testCaseVersion 里最大的 version）
```

`testRun` 在 `finishedAt` 之后加：

```prisma
  failureCategory String? // assertion | timeout | network | navigation | selector | credential | unknown（DR60）
  datasetIndex    Int? // 数据集第几组（从 1 起）
  attempt         Int? // 第几次尝试（从 1 起，失败重试每轮加一）
```

文件末尾加：

```prisma
// 用例目录（DR 批1 v20，spec 2026-12-19 §6）：可嵌套，parentId=0 为根；
// 同一父目录下不重名。只存在于桌面端，不随团队同步
model testFolder {
  id          Int      @id @default(autoincrement())
  userId      Int
  workspaceId Int
  parentId    Int      @default(0)
  name        String
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@unique([userId, workspaceId, parentId, name])
  @@index([userId, workspaceId])
}

// 用例版本历史（DR 批1 v20）：每次内容字段（名称/入口地址/描述/标签/步骤/配置）
// 变化存一份完整快照；每个用例最多留 100 版
model testCaseVersion {
  id          Int      @id @default(autoincrement())
  userId      Int
  caseId      Int
  version     Int
  source      String // human | ai | heal | team | rollback
  name        String
  baseUrl     String?
  description String?
  tagsJson    String?
  stepsJson   String
  configJson  String?
  createdAt   DateTime @default(now())

  @@unique([caseId, version])
  @@index([userId, caseId])
}
```

- [ ] **Step 5: 实现 `ensureUitestDesktopUi`**（`steps.ts` 末尾；文件头部的 import 处加 `import { classifyUitestFailure } from "@tianshu/core";`）

执行顺序与语句如下，SQL 原文就是测试里断言的那些，不要改写。

1. 建表两条（`$executeRawUnsafe`）：

```sql
CREATE TABLE IF NOT EXISTS testFolder (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  userId INTEGER NOT NULL,
  workspaceId INTEGER NOT NULL,
  parentId INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  createdAt DATETIME NOT NULL,
  updatedAt DATETIME NOT NULL
)
```

```sql
CREATE TABLE IF NOT EXISTS testCaseVersion (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  userId INTEGER NOT NULL,
  caseId INTEGER NOT NULL,
  version INTEGER NOT NULL,
  source TEXT NOT NULL,
  name TEXT NOT NULL,
  baseUrl TEXT,
  description TEXT,
  tagsJson TEXT,
  stepsJson TEXT NOT NULL,
  configJson TEXT,
  createdAt DATETIME NOT NULL
)
```

2. 索引四条、补列八条（`ALTER TABLE … ADD COLUMN …`）：原文见 Step 2 测试里的列表。补列照 v19 的做法，先 `SELECT name FROM pragma_table_info('<表>')`，缺哪列才执行哪条。
3. 回填最近结果（只处理还没填的行）：

```sql
UPDATE testCase SET
  lastRunId = (SELECT r.id FROM testRun r WHERE r.caseId = testCase.id ORDER BY r.id DESC LIMIT 1),
  lastRunStatus = (SELECT r.status FROM testRun r WHERE r.caseId = testCase.id ORDER BY r.id DESC LIMIT 1)
WHERE lastRunId IS NULL
```

4. 回填第 1 版（只给还没有版本行的用例）：

```sql
INSERT INTO testCaseVersion (userId, caseId, version, source, name, baseUrl, description, tagsJson, stepsJson, configJson, createdAt)
SELECT t.userId, t.id, 1, 'human', t.name, t.baseUrl, t.description, t.tagsJson, t.stepsJson, t.configJson, t.updatedAt
FROM testCase t
WHERE NOT EXISTS (SELECT 1 FROM testCaseVersion v WHERE v.caseId = t.id)
```

5. 回填失败归类（私有辅助函数 `backfillRunFailureCategory`）：一条不带参数的 `$queryRawUnsafe` 取 `status IN ('failed','error') AND failureCategory IS NULL` 的运行的 `id`、`error`，以及它第一条失败或异常步的 `detail`（按 `s.id` 升序取一条）；在 JS 里对 `error ?? detail ?? ""` 调 `classifyUitestFailure`；按类别分组，每 500 个 id 一批写回：

```ts
await prisma.$executeRawUnsafe(
  `UPDATE testRun SET failureCategory = '${category}' WHERE id IN (${ids.join(", ")})`,
);
```

类别是那七个固定字符串，id 入组前过 `Number.isInteger`，所以拼进 SQL 是安全的。迁移步骤里不调用模型面（重放测试的替身没有）。

- [ ] **Step 6: 登记版本号**

`registry.ts` 的 `MIGRATIONS` 末尾加 `{ version: 20, id: "uitest-desktop-ui", up: steps.ensureUitestDesktopUi }`，带两行注释（照 v19 的写法）。`Constants.ts`：`DATABASE_VERSION = 20`，上面补一段 `// v20 = …` 注释。

- [ ] **Step 7: 重新生成 Prisma 客户端并补夹具**

Run: `npx prisma generate`
Expected: 输出里写明生成到 `electron/generated/prisma`，且 `electron/generated/prisma/models/` 下出现 `testFolder.ts`、`testCaseVersion.ts`。

`uitest-repo.test.ts` 的 `makeCaseRow` 加 `folderId: null, priority: null, lastRunId: null, lastRunStatus: null, version: 1`；`makeRunRow` 加 `failureCategory: null, datasetIndex: null, attempt: null`。`uitest-ipc.test.ts` 里同名的两个夹具函数同样处理。

- [ ] **Step 8: 跑迁移与仓储相关测试**

Run: `npx vitest run tests/infrastructure/migration-runner.test.ts tests/infrastructure/migration-registry.test.ts tests/uitest/db-sql-consistency.test.ts tests/uitest/migration-replay.test.ts tests/uitest/uitest-repo.test.ts`
Expected: 全部 PASS。v18、v19 两个旧用例和「存量库升级」用例的 `MIGRATIONS.slice(...)` 都是按下标动态算的，不用改；`migration-replay.test.ts` 只断言脚本目录不越 `DATABASE_VERSION`，也不用改。

- [ ] **Step 9: 类型检查**

Run: `npm run typecheck`
Expected: 无错误

- [ ] **Step 10: Commit**

```bash
git add prisma/schema.prisma electron/generated/prisma electron/infrastructure/migrations/steps.ts electron/infrastructure/migrations/registry.ts electron/Constants.ts tests/infrastructure/migration-runner.test.ts tests/uitest/db-sql-consistency.test.ts tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts
git commit -m "feat(uitest): DR 批1 Task 1——迁移 v20：目录与版本历史两表、八列、三类回填"
```

---

### Task 2: 运行收尾改造——最近结果三个字段、失败归类、数据集与重试序号

规格：DR59、DR60。`finishRun` 不再用 Prisma 的 `update` 写用例行（那会连带刷新 `updatedAt`）。

**Files:**
- Modify: `electron/domains/ai/uitest/uitest.repo.ts:242-265`（`createRun`）、`:297-325`（`finishRun`）、`:374-380`（`markOrphanRunsError`）
- Modify: `electron/domains/ai/uitest/uitest-tools.ts`（`persistUitestOutcomes` 之后加 `failureCategoryOf`；`save_case` 两处 `finishRun` 调用在 `:1976`、`:2054`）
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts:717-724`（`executeOnce` 签名）、`:725-733`（`createRun` 与 `runStarted`）、`:860-869`、`:918-924`（两处 `finishRun`）、`:948-960`（数据集与重试循环）
- Test: `tests/uitest/uitest-repo.test.ts`、`tests/uitest/uitest-tools.test.ts`、`tests/uitest/uitest-ipc.test.ts`

**Interfaces:**
- Produces: `UitestRepo.createRun(input: { caseId: number; triggerType: "replay" | "ai" | "heal" | "schedule"; stepsSnapshotJson: string; sessionId?: number; datasetIndex?: number; attempt?: number }): Promise<{ id: number }>`
- Produces: `UitestRepo.finishRun(runId: number, o: { status: "passed" | "failed" | "error"; passedSteps: number; failedSteps: number; totalSteps: number; durationMs: number; error?: string; failureCategory?: UitestFailureHint }): Promise<void>`（`UitestFailureHint` 是 `@tianshu/core` 导出的类型）
- Produces: `UitestRepo.recomputeLastRun(caseIds: number[]): Promise<void>`（本批由启动清扫调；批 2 的「清理旧记录」复用）
- Produces（`uitest-tools.ts`）: `failureCategoryOf(status: "passed" | "failed" | "error", error: string | undefined, outcomes: readonly StepOutcome[]): UitestFailureHint | undefined`

- [ ] **Step 1: 写失败的仓储测试**（`uitest-repo.test.ts`）

把 `:447` 的 `finishRun` 用例改名并改断言，另加四个：

```ts
it("finishRun：终态字段落库后用原生 SQL 写用例三个「最近」字段，不再 update 用例行；只在新运行更新时写（DR59）", async () => {
  prismaStub.testRun.update.mockResolvedValue(makeRunRow({ id: 11, caseId: 1 }));
  await UitestRepo.finishRun(11, {
    status: "failed", passedSteps: 2, failedSteps: 1, totalSteps: 3,
    durationMs: 4500, error: "步骤 3 断言失败", failureCategory: "assertion",
  });
  expect(prismaStub.testRun.update).toHaveBeenCalledWith({
    where: { id: 11 },
    data: {
      status: "failed", passedSteps: 2, failedSteps: 1, totalSteps: 3,
      durationMs: 4500, error: "步骤 3 断言失败", failureCategory: "assertion",
      finishedAt: expect.any(Date),
    },
    select: { caseId: true },
  });
  expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
    expect.stringContaining("UPDATE testCase SET lastRunAt = ?, lastRunId = ?, lastRunStatus = ?"),
    expect.any(Date), 11, "failed", 11, 11,
  );
  const sql = prismaStub.$executeRawUnsafe.mock.calls[0]![0] as string;
  expect(sql).toContain("AND (lastRunId IS NULL OR lastRunId < ?)");
  expect(sql).not.toContain("updatedAt");
});

it("finishRun：通过的运行不带 failureCategory 键", async () => {
  prismaStub.testRun.update.mockResolvedValue(makeRunRow({ id: 11, caseId: 1 }));
  await UitestRepo.finishRun(11, { status: "passed", passedSteps: 3, failedSteps: 0, totalSteps: 3, durationMs: 3000 });
  const data = prismaStub.testRun.update.mock.calls[0]![0].data as Record<string, unknown>;
  expect("failureCategory" in data).toBe(false);
  expect(data.error).toBeNull();
  expect(prismaStub.$executeRawUnsafe).toHaveBeenLastCalledWith(expect.any(String), expect.any(Date), 11, "passed", 11, 11);
});

it("markOrphanRunsError：标 error 并归 unknown，随后重算受影响用例的三个「最近」字段", async () => {
  prismaStub.testRun.findMany.mockResolvedValue([{ caseId: 1 }, { caseId: 5 }, { caseId: 1 }]);
  prismaStub.testRun.updateMany.mockResolvedValue({ count: 3 });
  expect(await UitestRepo.markOrphanRunsError()).toBe(3);
  expect(prismaStub.testRun.updateMany).toHaveBeenCalledWith({
    where: { status: "running" },
    data: { status: "error", error: "应用中断", failureCategory: "unknown" },
  });
  expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
    expect.stringContaining("lastRunAt = (SELECT COALESCE(r.finishedAt, r.startedAt) FROM testRun r"),
    1, 5,
  );
});

it("markOrphanRunsError：没有遗留运行时不重算", async () => {
  prismaStub.testRun.findMany.mockResolvedValue([]);
  expect(await UitestRepo.markOrphanRunsError()).toBe(0);
  expect(prismaStub.testRun.updateMany).not.toHaveBeenCalled();
  expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
});

it("recomputeLastRun：空数组直接返回", async () => {
  await UitestRepo.recomputeLastRun([]);
  expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
});

it("createRun：datasetIndex / attempt 给了才落键", async () => {
  prismaStub.testRun.create.mockResolvedValue({ id: 11 });
  await UitestRepo.createRun({ caseId: 1, triggerType: "replay", stepsSnapshotJson: "[]", datasetIndex: 2, attempt: 1 });
  expect(prismaStub.testRun.create.mock.calls[0]![0].data).toMatchObject({ datasetIndex: 2, attempt: 1 });
  await UitestRepo.createRun({ caseId: 1, triggerType: "replay", stepsSnapshotJson: "[]" });
  expect(prismaStub.testRun.create.mock.calls[1]![0].data).not.toHaveProperty("datasetIndex");
});
```

- [ ] **Step 2: 写失败的 `failureCategoryOf` 测试**（`uitest-tools.test.ts` 新增一个 describe；测试串用 core 词表里确定命中的原文）

```ts
describe("failureCategoryOf（DR60）", () => {
  const failed = { index: 1, kind: "expect", status: "failed", durationMs: 10, detail: "断言失败：期望 5 实际 3" } as StepOutcome;
  it("通过的运行 → undefined", () => {
    expect(failureCategoryOf("passed", undefined, [failed])).toBeUndefined();
  });
  it("有运行级错误文本时以它为准", () => {
    expect(failureCategoryOf("error", "Timeout 30000ms exceeded waiting for locator", [])).toBe("timeout");
  });
  it("没有运行级错误时取第一个失败或异常步的 detail", () => {
    expect(failureCategoryOf("failed", undefined, [{ ...failed, index: 0, status: "passed" }, failed])).toBe("assertion");
  });
  it("两处都没有 → unknown", () => {
    expect(failureCategoryOf("failed", undefined, [])).toBe("unknown");
  });
});
```

（`StepOutcome` 从 `@tianshu/core` 引；必填字段以它的定义为准，夹具缺的补齐。）

- [ ] **Step 3: 写失败的 IPC 测试**（`uitest-ipc.test.ts`）

- 把 `:2832-2839` 的断言改成：`expect(prismaStub.testCase.update).not.toHaveBeenCalled()`，并且 `prismaStub.$executeRawUnsafe` 被调用时第一个参数含 `UPDATE testCase SET lastRunAt = ?, lastRunId = ?, lastRunStatus = ?`。
- `:1052`、`:1067`、`:1091` 三处 `expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled()` 先不动——这三个用例都在 `createRun` 之前就抛错，走不到 `finishRun`。跑完若变红，再改成 `not.toHaveBeenCalledWith(expect.stringContaining("UPDATE testCase SET"), ...)`。
- 在「replayCase 工程版参数化」describe 里新增三条（替身用该 describe 现成的 `stubRuns`，写法照 `:2481` 的重试用例）：

```ts
it("失败归类落库：失败步 detail 含超时文案 → finishRun 收到 failureCategory: timeout", async () => {
  const { pages } = stubRuns({ stepsJson: '[{"kind":"goto","url":"/"}]' }, [{ id: 9, gotoRejects: true }]);
  pages[0]!.goto.mockRejectedValue(new Error("Timeout 30000ms exceeded"));
  await replayCase(UID, 5);
  expect(prismaStub.testRun.update.mock.calls[0]![0].data.failureCategory).toBe("timeout");
});

it("datasetIndex / attempt 落列：两组数据集、第二组首跑失败重试通过 → 三条运行依次 1/1、2/1、2/2", async () => {
  stubRuns(
    {
      stepsJson: '[{"kind":"goto","url":"/${u}"}]',
      configJson: JSON.stringify({ datasets: [{ u: "alice" }, { u: "bob" }], retryCount: 1 }),
    },
    [{ id: 9 }, { id: 10, gotoRejects: true }, { id: 11 }],
  );
  await replayCase(UID, 5);
  expect(prismaStub.testRun.create.mock.calls.map((c) => c[0].data)).toEqual([
    expect.objectContaining({ datasetIndex: 1, attempt: 1 }),
    expect.objectContaining({ datasetIndex: 2, attempt: 1 }),
    expect.objectContaining({ datasetIndex: 2, attempt: 2 }),
  ]);
});

it("没有数据集：datasetIndex 不落键，attempt 恒为 1", async () => {
  stubRuns({ stepsJson: '[{"kind":"goto","url":"/"}]' }, [{ id: 9 }]);
  await replayCase(UID, 5);
  const data = prismaStub.testRun.create.mock.calls[0]![0].data;
  expect(data).toMatchObject({ attempt: 1 });
  expect(data).not.toHaveProperty("datasetIndex");
});
```

- [ ] **Step 4: 跑这三个文件确认新用例失败**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-tools.test.ts tests/uitest/uitest-ipc.test.ts`
Expected: 新增与改写的用例 FAIL

- [ ] **Step 5: 实现仓储**

`createRun`：`datasetIndex`、`attempt` 有值才展开进 `data`。

`finishRun`：`testRun.update` 的 `data` 加 `...(o.failureCategory !== undefined ? { failureCategory: o.failureCategory } : {})`；之后删掉 `prisma.testCase.update` 那一段，换成：

```ts
await prisma.$executeRawUnsafe(
  "UPDATE testCase SET lastRunAt = ?, lastRunId = ?, lastRunStatus = ? " +
    "WHERE id = (SELECT caseId FROM testRun WHERE id = ?) AND (lastRunId IS NULL OR lastRunId < ?)",
  new Date(),
  runId,
  o.status,
  runId,
  runId,
);
```

`recomputeLastRun(caseIds)`：空数组直接返回；否则一条语句，占位符按 id 个数生成：

```ts
await prisma.$executeRawUnsafe(
  "UPDATE testCase SET " +
    "lastRunId = (SELECT r.id FROM testRun r WHERE r.caseId = testCase.id ORDER BY r.id DESC LIMIT 1), " +
    "lastRunStatus = (SELECT r.status FROM testRun r WHERE r.caseId = testCase.id ORDER BY r.id DESC LIMIT 1), " +
    "lastRunAt = (SELECT COALESCE(r.finishedAt, r.startedAt) FROM testRun r WHERE r.caseId = testCase.id ORDER BY r.id DESC LIMIT 1) " +
    `WHERE id IN (${caseIds.map(() => "?").join(", ")})`,
  ...caseIds,
);
```

（清扫出来的遗留运行没有 `finishedAt`，`lastRunAt` 退到它的 `startedAt`；一条运行都不剩时三个子查询都是 NULL，字段被清空。）

`markOrphanRunsError`：先 `findMany({ where: { status: "running" }, select: { caseId: true } })`；没有就返回 0；有则 `updateMany`（`data` 加 `failureCategory: "unknown"`），再对去重后的 `caseId` 调 `recomputeLastRun`，返回 `result.count`。

- [ ] **Step 6: 实现 `failureCategoryOf` 与调用方**

`uitest-tools.ts`：

```ts
export function failureCategoryOf(
  status: "passed" | "failed" | "error",
  error: string | undefined,
  outcomes: readonly StepOutcome[],
): UitestFailureHint | undefined {
  if (status === "passed") return undefined;
  const firstBad = outcomes.find((o) => o.status === "failed" || o.status === "error");
  return classifyUitestFailure(error ?? firstBad?.detail ?? "");
}
```

`save_case`：成功路径的 `finishRun` 加 `failureCategory: failureCategoryOf(results.status, results.error, results.outcomes)`；`catch` 里的那处加 `failureCategory: failureCategoryOf("error", describeCause(cause), [])`。

`replayCase`：`executeOnce` 改成 `(datasetRow: Record<string, string> | undefined, datasetIndex: number | undefined, attempt: number)`；`createRun` 传 `attempt`，`datasetIndex` 有值才传；外层循环改成 `for (const [i, datasetRow] of rows.entries())`，`rows` 来自 `cfg?.datasets` 时 `datasetIndex = i + 1`，否则 `undefined`；`attempt` 取内层循环变量加一。两处 `finishRun` 同样带上 `failureCategory`。

- [ ] **Step 7: 跑测试**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-tools.test.ts tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-ipc-central.test.ts tests/uitest/uitest-ipc-vault.test.ts`
Expected: 全部 PASS

- [ ] **Step 8: Commit**

```bash
git add electron/domains/ai/uitest/uitest.repo.ts electron/domains/ai/uitest/uitest-tools.ts electron/domains/ai/uitest/uitest-ipc.ts tests/uitest/uitest-repo.test.ts tests/uitest/uitest-tools.test.ts tests/uitest/uitest-ipc.test.ts
git commit -m "feat(uitest): DR 批1 Task 2——finishRun 原生 SQL 写最近结果三字段；失败归类、数据集与重试序号落列"
```

---

### Task 3: `uitest:runStarted` 改为恒发，渲染层接上失效

规格：DR68。

**Files:**
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts:630-634`（`replayCase` 头注释里「createRun 后先推 runStarted」一段）、`:731-733`
- Modify: `src-react/lib/query-invalidate-events.ts:60-62`
- Test: `tests/uitest/uitest-ipc.test.ts:1-8`（文件头注释）、`:1211-1300`（observe 那组用例）、`tests/ai/query-invalidate-events.test.ts`

- [ ] **Step 1: 改写两条现有用例并新增一条**

`uitest-ipc.test.ts`「uitest:runCase observe 观察流」describe 里，两条断言「false 零事件」的用例改名改断言：

```ts
it("observe=false：仍推 runStarted（DR68），但零 CDP——帧流只在 observe 时开", async () => {
  const sends = captureBroadcast();
  const { page } = stubHappyPath();

  await handler("uitest:runCase")(undefined, UID, 5, false);

  expect(sends).toEqual([
    { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
    { channel: "uitest:runFinished", payload: { runId: 9, caseId: 5, status: "passed" } },
  ]);
  expect(page.newCDPSession).not.toHaveBeenCalled();
  expect(page.__cdp.send).not.toHaveBeenCalled();
});

it("replayCase 直调不传 observe（automation 缺省面）：runStarted 与 runFinished 都推，零 CDP", async () => {
  const sends = captureBroadcast();
  const { page } = stubHappyPath();

  await replayCase(UID, 5);

  expect(sends).toEqual([
    { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
    { channel: "uitest:runFinished", payload: { runId: 9, caseId: 5, status: "passed" } },
  ]);
  expect(page.newCDPSession).not.toHaveBeenCalled();
});
```

文件头注释第 8 行的「false 零 CDP 零事件」改成「false 零 CDP；runStarted 自 DR 批1 起恒发」。

`query-invalidate-events.test.ts` 的「uitest 跨域失效」describe 里加：

```ts
it("uitest:runStarted → 只失效 runStats 与 runs 两个前缀，不动 cases（DR68）", () => {
  const client = new QueryClient();
  registerQueryInvalidation(client);
  const keys = [["uitest", "runStats", 7], ["uitest", "runs", 1, {}], ["uitest", "cases", 7]] as const;
  for (const key of keys) client.setQueryData([...key], { stale: false });

  emit("uitest:runStarted", { runId: 99, caseId: 1 });

  expect(client.getQueryState(["uitest", "runStats", 7])?.isInvalidated).toBe(true);
  expect(client.getQueryState(["uitest", "runs", 1, {}])?.isInvalidated).toBe(true);
  expect(client.getQueryState(["uitest", "cases", 7])?.isInvalidated).toBe(false);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/uitest-ipc.test.ts tests/ai/query-invalidate-events.test.ts`
Expected: 改写的两条和新加的一条 FAIL

- [ ] **Step 3: 实现**

`uitest-ipc.ts`：把 `if (observe) { sendScreencastFrame("uitest:runStarted", …) }` 的条件去掉；头注释里「只在 observe 时推」的说法同步改掉。帧流 `startScreencast` 仍然只在 `observe` 时开（那一段不动）。

`query-invalidate-events.ts` 在 `uitest:runFinished` 那段后面加：

```ts
on("uitest:runStarted", () => {
  void client.invalidateQueries({ queryKey: ["uitest", "runStats"] });
  void client.invalidateQueries({ queryKey: ["uitest", "runs"] });
});
```

- [ ] **Step 4: 跑测试**

Run: `npx vitest run tests/uitest/uitest-ipc.test.ts tests/ai/query-invalidate-events.test.ts tests/uitest/case-detail-view.test.tsx tests/uitest/run-detail.test.tsx`
Expected: 全部 PASS（后两个文件是渲染层订阅 `runStarted` 的地方，只是确认没被牵连）

- [ ] **Step 5: Commit**

```bash
git add electron/domains/ai/uitest/uitest-ipc.ts src-react/lib/query-invalidate-events.ts tests/uitest/uitest-ipc.test.ts tests/ai/query-invalidate-events.test.ts
git commit -m "feat(uitest): DR 批1 Task 3——runStarted 恒发；渲染层接到 runStats 与 runs 的失效"
```

---

### Task 4: 目录与本地字段——仓储、通道、校验助手

规格：DR10、DR11、DR12、DR66、DR70。目录名最长 50 个字符，深度上限 4 层（根下的目录是第 1 层）。

**Files:**
- Create: `electron/domains/ai/uitest/ipc-args.ts`
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts`（三个校验助手改为从 `./ipc-args` 导入；`registerUitestIpc` 末尾调用 `registerUitestOrganizeIpc()`）
- Modify: `electron/domains/ai/uitest/uitest.repo.ts`（新增目录一组方法、本地字段两个方法）
- Create: `electron/domains/ai/uitest/uitest-ipc-organize.ts`
- Modify: `electron/commons/ipc-channels.ts:201-247`
- Test: `tests/uitest/uitest-repo.test.ts`、`tests/uitest/uitest-ipc.test.ts`、`tests/commons/ipc-channels.test.ts:129-160`

**Interfaces:**
- Produces（`ipc-args.ts`）: `requireIntId(value: unknown, label: string): number`、`requireNonEmptyString(value: unknown, label: string): string`、`optionalString(value: unknown, label: string): string | undefined`（三个现有助手原样搬过来导出，`uitest-ipc.ts` 里删掉本地定义改 import），外加 `requireCaseIds(value: unknown): number[]`（非空整数数组，去重保序，超过 500 个抛 `一次最多操作 500 个用例`）
- Produces（`uitest.repo.ts`）:
  - `export type TestFolderRow`（`NonNullable<Awaited<ReturnType<typeof prisma.testFolder.findFirst>>>`，写法照 `TestCaseRow`）
  - `export const FOLDER_MAX_DEPTH = 4`、`export const FOLDER_NAME_MAX_LENGTH = 50`
  - `listFolders(userId: number, workspaceId: number): Promise<TestFolderRow[]>`（`parentId` 升序、`name` 升序）
  - `getFolder(id: number, userId: number): Promise<TestFolderRow | null>`
  - `createFolder(input: { userId: number; workspaceId: number; parentId: number; name: string }): Promise<TestFolderRow>`
  - `renameFolder(id: number, userId: number, name: string): Promise<TestFolderRow>`
  - `deleteFolder(id: number, userId: number): Promise<{ movedCases: number; movedFolders: number }>`
  - `setCasesFolder(userId: number, workspaceId: number, caseIds: number[], folderId: number | null): Promise<number>`（返回实际更新的行数）
  - `setCasesPriority(userId: number, caseIds: number[], priority: number | null): Promise<number>`
- Produces: `registerUitestOrganizeIpc(): void`（由 `registerUitestIpc` 末尾调用）

仓储与通道共用的错误文案（渲染层原样 toast，测试也按它断言）：`目录名称不能为空`、`目录名称不能超过 50 个字符`、`同一目录下已有同名目录`、`上级目录不存在`、`上级目录不属于当前工作空间`、`目录层级不能超过 4 层`、`目录不存在或无权访问`。

- [ ] **Step 1: 写失败的仓储测试**（`uitest-repo.test.ts` 新增 describe「目录与本地字段」；先给 `prismaStub` 补 `testFolder: { findFirst, findMany, create, update, updateMany, deleteMany }`、`testCaseVersion: { create, deleteMany }`、`$queryRawUnsafe`）

```ts
/** 目录行夹具（testFolder，DR 批1 v20） */
function folderRow(overrides: Partial<TestFolderRow> = {}): TestFolderRow {
  return {
    id: 3, userId: UID, workspaceId: 7, parentId: 0, name: "登录流程",
    createdAt: new Date("2026-12-19T00:00:00Z"), updatedAt: new Date("2026-12-19T00:00:00Z"),
    ...overrides,
  };
}

it("createFolder：根下建目录；同层重名（P2002）转成可读错误", async () => {
  prismaStub.testFolder.create.mockResolvedValue(folderRow());
  expect(await UitestRepo.createFolder({ userId: UID, workspaceId: 7, parentId: 0, name: "登录流程" })).toMatchObject({ id: 3 });
  expect(prismaStub.testFolder.create).toHaveBeenCalledWith({ data: { userId: UID, workspaceId: 7, parentId: 0, name: "登录流程" } });
  prismaStub.testFolder.create.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
  await expect(UitestRepo.createFolder({ userId: UID, workspaceId: 7, parentId: 0, name: "登录流程" })).rejects.toThrow("同一目录下已有同名目录");
});

it("createFolder：上级目录不存在、或不属于当前工作空间 → 拒绝", async () => {
  prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
  await expect(UitestRepo.createFolder({ userId: UID, workspaceId: 7, parentId: 9, name: "子" })).rejects.toThrow("上级目录不存在");
  prismaStub.testFolder.findFirst.mockResolvedValueOnce(folderRow({ id: 9, workspaceId: 8 }));
  await expect(UitestRepo.createFolder({ userId: UID, workspaceId: 7, parentId: 9, name: "子" })).rejects.toThrow("上级目录不属于当前工作空间");
  expect(prismaStub.testFolder.create).not.toHaveBeenCalled();
});

it("createFolder：第 4 层下再建子目录被拒；第 3 层下可以", async () => {
  prismaStub.testFolder.findFirst
    .mockResolvedValueOnce(folderRow({ id: 4, parentId: 3 }))
    .mockResolvedValueOnce(folderRow({ id: 3, parentId: 2 }))
    .mockResolvedValueOnce(folderRow({ id: 2, parentId: 1 }))
    .mockResolvedValueOnce(folderRow({ id: 1, parentId: 0 }));
  await expect(UitestRepo.createFolder({ userId: UID, workspaceId: 7, parentId: 4, name: "太深" })).rejects.toThrow("目录层级不能超过 4 层");
  expect(prismaStub.testFolder.create).not.toHaveBeenCalled();
  prismaStub.testFolder.findFirst
    .mockResolvedValueOnce(folderRow({ id: 3, parentId: 2 }))
    .mockResolvedValueOnce(folderRow({ id: 2, parentId: 1 }))
    .mockResolvedValueOnce(folderRow({ id: 1, parentId: 0 }));
  prismaStub.testFolder.create.mockResolvedValue(folderRow());
  await UitestRepo.createFolder({ userId: UID, workspaceId: 7, parentId: 3, name: "第四层" });
  expect(prismaStub.testFolder.create).toHaveBeenCalledTimes(1);
});

it("renameFolder：归属校验；同层已有同名 → 报重名；正常改名", async () => {
  prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
  await expect(UitestRepo.renameFolder(9, UID, "新名")).rejects.toThrow("目录不存在或无权访问");
  prismaStub.testFolder.findFirst
    .mockResolvedValueOnce(folderRow({ id: 9, name: "旧名" }))
    .mockResolvedValueOnce(folderRow({ id: 8, name: "新名" }));
  await expect(UitestRepo.renameFolder(9, UID, "新名")).rejects.toThrow("同一目录下已有同名目录");
  prismaStub.testFolder.findFirst
    .mockResolvedValueOnce(folderRow({ id: 9, name: "旧名" }))
    .mockResolvedValueOnce(null);
  prismaStub.testFolder.update.mockResolvedValue(folderRow({ id: 9, name: "新名" }));
  expect(await UitestRepo.renameFolder(9, UID, "新名")).toMatchObject({ name: "新名" });
  expect(prismaStub.testFolder.update).toHaveBeenCalledWith({ where: { id: 9 }, data: { name: "新名" } });
});

it("deleteFolder：目录下用例移到未分组（原生 SQL，不刷新 updatedAt）、子目录上移、删目录；目录不存在返回两个 0", async () => {
  prismaStub.testFolder.findFirst.mockResolvedValue(folderRow({ id: 9, parentId: 4 }));
  prismaStub.$executeRawUnsafe.mockResolvedValue(3);
  prismaStub.testFolder.updateMany.mockResolvedValue({ count: 2 });
  expect(await UitestRepo.deleteFolder(9, UID)).toEqual({ movedCases: 3, movedFolders: 2 });
  expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith("UPDATE testCase SET folderId = NULL WHERE folderId = ?", 9);
  expect(prismaStub.testFolder.updateMany).toHaveBeenCalledWith({ where: { parentId: 9 }, data: { parentId: 4 } });
  expect(prismaStub.testFolder.deleteMany).toHaveBeenCalledWith({ where: { id: 9 } });
  expect(prismaStub.testCase.updateMany).not.toHaveBeenCalled();
  prismaStub.testFolder.findFirst.mockResolvedValue(null);
  expect(await UitestRepo.deleteFolder(99, UID)).toEqual({ movedCases: 0, movedFolders: 0 });
  expect(prismaStub.$transaction).toHaveBeenCalledTimes(1);
});

it("setCasesFolder / setCasesPriority：一条原生 SQL，按 userId 过滤，返回更新行数", async () => {
  prismaStub.testFolder.findFirst.mockResolvedValue(folderRow({ id: 9 }));
  prismaStub.$executeRawUnsafe.mockResolvedValue(2);
  expect(await UitestRepo.setCasesFolder(UID, 7, [1, 2, 3], 9)).toBe(2);
  expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
    "UPDATE testCase SET folderId = ? WHERE userId = ? AND id IN (?, ?, ?)", 9, UID, 1, 2, 3,
  );
  expect(await UitestRepo.setCasesPriority(UID, [1], 2)).toBe(2);
  expect(prismaStub.$executeRawUnsafe).toHaveBeenLastCalledWith(
    "UPDATE testCase SET priority = ? WHERE userId = ? AND id IN (?)", 2, UID, 1,
  );
  // 移到未分组（folderId=null）不校验目录
  expect(await UitestRepo.setCasesFolder(UID, 7, [1], null)).toBe(2);
  expect(prismaStub.$executeRawUnsafe.mock.calls.at(-1)!.slice(1)).toEqual([null, UID, 1]);
});

it("setCasesFolder：目标目录不存在或不属于该工作空间 → 抛错，不写", async () => {
  prismaStub.testFolder.findFirst.mockResolvedValue(null);
  await expect(UitestRepo.setCasesFolder(UID, 7, [1], 99)).rejects.toThrow("目录不存在或无权访问");
  expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: 写失败的通道与白名单测试**

`uitest-ipc.test.ts`（先给 `prismaStub` 补 `testFolder`、`$queryRawUnsafe`）：「二十五通道全注册」用例改名为「三十二通道全注册」，清单加 `uitest:folderList`、`uitest:folderCreate`、`uitest:folderRename`、`uitest:folderDelete`、`uitest:caseSetFolder`、`uitest:caseSetPriority`、`uitest:caseSetEnabled`，`toHaveLength(25)` 改 32。新增：

```ts
it("caseSetFolder：caseIds 去重保序，skipped = 去重后个数 − updated；空数组、非整数、超过 500 个都拒绝", async () => {
  prismaStub.$executeRawUnsafe.mockResolvedValue(1);
  expect(await handler("uitest:caseSetFolder")(undefined, UID, { workspaceId: 7, caseIds: [4, 4, 5], folderId: null })).toEqual({ updated: 1, skipped: 1 });
  await expect(handler("uitest:caseSetFolder")(undefined, UID, { workspaceId: 7, caseIds: [], folderId: null })).rejects.toThrow();
  await expect(handler("uitest:caseSetFolder")(undefined, UID, { workspaceId: 7, caseIds: [1.5], folderId: null })).rejects.toThrow();
  await expect(handler("uitest:caseSetFolder")(undefined, UID, { workspaceId: 7, caseIds: Array.from({ length: 501 }, (_, i) => i + 1), folderId: null })).rejects.toThrow("一次最多操作 500 个用例");
});

it("caseSetEnabled：团队只读行抛错计入 skipped，其余照改", async () => {
  const owned = (id: number, centralId: string | null) => ({ id, stepsJson: "[]", centralId, name: "a", baseUrl: null, description: null, tagsJson: null, configJson: null });
  prismaStub.testCase.findFirst.mockResolvedValueOnce(owned(1, null)).mockResolvedValueOnce(owned(2, "c-1"));
  prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 1 }));
  expect(await handler("uitest:caseSetEnabled")(undefined, UID, { caseIds: [1, 2], enabled: false })).toEqual({ updated: 1, skipped: 1 });
  expect(prismaStub.testCase.update).toHaveBeenCalledTimes(1);
});

it("folderCreate：名称去首尾空格后非空、不超过 50 字；parentId 缺省 0", async () => {
  prismaStub.testFolder.create.mockResolvedValue({ id: 3 });
  await handler("uitest:folderCreate")(undefined, UID, { workspaceId: 7, name: "  登录流程  " });
  expect(prismaStub.testFolder.create.mock.calls[0]![0].data).toMatchObject({ parentId: 0, name: "登录流程" });
  await expect(handler("uitest:folderCreate")(undefined, UID, { workspaceId: 7, name: "   " })).rejects.toThrow("目录名称不能为空");
  await expect(handler("uitest:folderCreate")(undefined, UID, { workspaceId: 7, name: "长".repeat(51) })).rejects.toThrow("目录名称不能超过 50 个字符");
});

it("caseSetPriority：priority 只收 null 或 0–3 的整数", async () => {
  await expect(handler("uitest:caseSetPriority")(undefined, UID, { workspaceId: 7, caseIds: [1], priority: 4 })).rejects.toThrow("priority 必须为 0–3 或 null");
});

it("归属：拿别人的目录 id 改名 → 报「目录不存在或无权访问」，不写", async () => {
  prismaStub.testFolder.findFirst.mockResolvedValue(null);
  await expect(handler("uitest:folderRename")(undefined, UID, 9, "新名")).rejects.toThrow("目录不存在或无权访问");
  expect(prismaStub.testFolder.update).not.toHaveBeenCalled();
});
```

`tests/commons/ipc-channels.test.ts`：`UITEST_INVOKE` 数组加本任务的七个通道（`uitest:flakeSummary` 此时还在，Task 7 再换），用例名里的「十八通道」改成「二十五通道」。

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
Expected: 新用例 FAIL；通道计数用例 FAIL（还是 25）

- [ ] **Step 4: 实现**

`ipc-args.ts`：三个助手原样搬入；`requireCaseIds` 按上面的规则实现，上限 500。

`uitest.repo.ts`：

- `createFolder`：`parentId !== 0` 时先 `getFolder(parentId, userId)`（为空抛 `上级目录不存在`；`workspaceId` 不同抛 `上级目录不属于当前工作空间`）；沿 `parentId` 往上数层数（逐级 `findFirst`），`层数 + 1 > FOLDER_MAX_DEPTH` 抛 `目录层级不能超过 4 层`；`create` 捕获 `code === "P2002"` 转 `同一目录下已有同名目录`。
- `renameFolder`：`getFolder` 为空抛 `目录不存在或无权访问`；`findFirst` 查同用户、同工作空间、同父目录、同名但 id 不同的行，有就抛重名；再 `update`，同样兜 `P2002`。
- `deleteFolder`：`getFolder` 为空返回两个 0；`$transaction` 里依次 `tx.$executeRawUnsafe("UPDATE testCase SET folderId = NULL WHERE folderId = ?", id)`、`tx.testFolder.updateMany`、`tx.testFolder.deleteMany`。
- `setCasesFolder`：`folderId` 非空时先校验目录（`findFirst({ where: { id: folderId, userId, workspaceId } })`，为空抛 `目录不存在或无权访问`）；再执行上面测试里那条 SQL，把返回值直接返回。`setCasesPriority` 同形。

`uitest-ipc-organize.ts`：`registerUitestOrganizeIpc()` 用 `handleUser`（import 照 `uitest-ipc.ts`）注册七个通道。纯查询传 `workspaceId` 数字，写操作传一个 `input` 对象：

| 通道 | 入参 | 出参 |
|---|---|---|
| `uitest:folderList` | `workspaceId` | 目录行数组 |
| `uitest:folderCreate` | `{ workspaceId, name, parentId? }` | 目录行 |
| `uitest:folderRename` | `(id, name)` | 目录行 |
| `uitest:folderDelete` | `(id)` | `{ movedCases, movedFolders }` |
| `uitest:caseSetFolder` | `{ workspaceId, caseIds, folderId: number \| null }` | `{ updated, skipped }` |
| `uitest:caseSetPriority` | `{ workspaceId, caseIds, priority: 0–3 \| null }` | `{ updated, skipped }` |
| `uitest:caseSetEnabled` | `{ caseIds, enabled }` | `{ updated, skipped }`（逐个 `updateCase`，抛错就 `skipped + 1`） |

目录名的校验两处共用一个本地小函数：`trim` 后为空抛 `目录名称不能为空`，超过 `FOLDER_NAME_MAX_LENGTH` 抛 `目录名称不能超过 50 个字符`。

`uitest-ipc.ts`：从 `./ipc-args` 导入三个助手，删掉本地定义；`registerUitestIpc` 末尾调用 `registerUitestOrganizeIpc()`；头注释里的「二十五通道」改成「通道数照实况数（目录与本地字段七个在 uitest-ipc-organize.ts）」。

`ipc-channels.ts`：uitest 段加七个通道并各带一行注释。

- [ ] **Step 5: 跑测试**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
Expected: 全部 PASS

- [ ] **Step 6: Commit**

```bash
git add electron/domains/ai/uitest/ipc-args.ts electron/domains/ai/uitest/uitest-ipc-organize.ts electron/domains/ai/uitest/uitest-ipc.ts electron/domains/ai/uitest/uitest.repo.ts electron/commons/ipc-channels.ts tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts
git commit -m "feat(uitest): DR 批1 Task 4——目录与本地字段：仓储方法、七个通道、入参校验助手"
```

---

### Task 5: 新建用例带目录与优先级、复制用例

规格：DR24、DR25、DR26、DR67。

**Files:**
- Modify: `electron/domains/ai/uitest/uitest.repo.ts`（`createCase` 入参；新增 `duplicateCase`，放在 `deleteCase` 之后）
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts:995-1031`（`uitest:caseCreate`）
- Modify: `electron/domains/ai/uitest/uitest-ipc-organize.ts`（加 `uitest:caseDuplicate`）
- Modify: `electron/commons/ipc-channels.ts`
- Test: `tests/uitest/uitest-repo.test.ts`、`tests/uitest/uitest-ipc.test.ts`、`tests/commons/ipc-channels.test.ts`

**Interfaces:**
- Produces: `createCase` 的 `input` 多两个可选键 `folderId?: number`、`priority?: number`
- Produces: `UitestRepo.duplicateCase(id: number, userId: number, input: { name: string; folderId?: number }): Promise<TestCaseRow>`
- Produces: 通道 `uitest:caseDuplicate`，入参 `(id, { name, folderId? })`，出参用例行

- [ ] **Step 1: 写失败的测试**

```ts
// uitest-repo.test.ts
it("createCase：folderId / priority 有值才落键", async () => {
  prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
  await UitestRepo.createCase({ userId: UID, workspaceId: 7, name: "a", stepsJson: "[]", folderId: 4, priority: 2 });
  expect(prismaStub.testCase.create.mock.calls[0]![0].data).toMatchObject({ folderId: 4, priority: 2 });
  await UitestRepo.createCase({ userId: UID, workspaceId: 7, name: "b", stepsJson: "[]" });
  expect(prismaStub.testCase.create.mock.calls[1]![0].data).not.toHaveProperty("folderId");
});

it("duplicateCase：照抄内容、凭据、目录、优先级，用新名字，不带 centralId；源用例不存在时报错", async () => {
  prismaStub.testCase.findFirst.mockResolvedValue(
    makeCaseRow({ id: 1, name: "登录冒烟", folderId: 4, priority: 1, credentialId: 5, tagsJson: '["冒烟"]', configJson: '{"vars":{"u":"a"}}' }),
  );
  prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
  await UitestRepo.duplicateCase(1, UID, { name: "登录冒烟 (副本)" });
  expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({ where: { id: 1, userId: UID } });
  const data = prismaStub.testCase.create.mock.calls[0]![0].data;
  expect(data).toMatchObject({
    userId: UID, workspaceId: 7, name: "登录冒烟 (副本)", stepsJson: "[]", folderId: 4, priority: 1, credentialId: 5, tagsJson: '["冒烟"]', configJson: '{"vars":{"u":"a"}}',
  });
  expect(data).not.toHaveProperty("centralId");
  prismaStub.testCase.findFirst.mockResolvedValue(null);
  await expect(UitestRepo.duplicateCase(9, UID, { name: "x" })).rejects.toThrow("uitest case 9 not found");
});
```

```ts
// uitest-ipc.test.ts（通道计数 32 → 33）
it("caseCreate：folderId 给了就校验归属；priority 只收 0–3；没给的键不透传", async () => {
  prismaStub.testFolder.findFirst.mockResolvedValue(null);
  await expect(handler("uitest:caseCreate")(undefined, UID, { workspaceId: 7, name: "a", folderId: 4 })).rejects.toThrow("目录不存在或无权访问");
  prismaStub.testFolder.findFirst.mockResolvedValue({ id: 4, userId: UID, workspaceId: 8, parentId: 0, name: "别的空间" });
  await expect(handler("uitest:caseCreate")(undefined, UID, { workspaceId: 7, name: "a", folderId: 4 })).rejects.toThrow("目录不存在或无权访问");
  await expect(handler("uitest:caseCreate")(undefined, UID, { workspaceId: 7, name: "a", priority: 7 })).rejects.toThrow("priority 必须为 0–3");
  prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
  await handler("uitest:caseCreate")(undefined, UID, { workspaceId: 7, name: "a" });
  const data = prismaStub.testCase.create.mock.calls[0]![0].data;
  expect(data).not.toHaveProperty("folderId");
  expect(data).not.toHaveProperty("priority");
});

it("caseDuplicate：name 去首尾空格后必须非空；透传 (id, userId, { name, folderId? })", async () => {
  await expect(handler("uitest:caseDuplicate")(undefined, UID, 1, { name: "  " })).rejects.toThrow("name 必须为非空字符串");
  prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow({ id: 1 }));
  prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
  await handler("uitest:caseDuplicate")(undefined, UID, 1, { name: " 副本 ", folderId: 4 });
  expect(prismaStub.testCase.create.mock.calls[0]![0].data).toMatchObject({ name: "副本", folderId: 4 });
  await expect(handler("uitest:caseDuplicate")(undefined, UID, 1, { name: "x", folderId: "4" })).rejects.toThrow();
});
```

`tests/commons/ipc-channels.test.ts`：`UITEST_INVOKE` 加 `uitest:caseDuplicate`，用例名里的「二十五通道」改「二十六通道」。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
Expected: 新用例 FAIL

- [ ] **Step 3: 实现**

`createCase`：两个键有值才展开进 `data`。

`duplicateCase`：`getCase(id, userId)`，为空抛 `uitest case ${id} not found`；然后调 `createCase`，内容字段取自源行，`folderId` 取 `input.folderId ?? row.folderId ?? undefined`，`priority` 取 `row.priority ?? undefined`，凭据取 `row.credentialId ?? undefined`。

`uitest:caseCreate`：`input` 多收 `folderId`、`priority`；`priority` 给了就必须是 0–3 的整数，否则抛 `priority 必须为 0–3`；`folderId` 给了就 `UitestRepo.getFolder(folderId, userId)`，为空或 `workspaceId` 不同抛 `目录不存在或无权访问`。

`uitest:caseDuplicate`：`id` 过 `requireIntId`；`name` `trim` 后为空抛 `name 必须为非空字符串`；`folderId` 可选正整数；透传给 `UitestRepo.duplicateCase`。

- [ ] **Step 4: 跑测试**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add electron/domains/ai/uitest/uitest.repo.ts electron/domains/ai/uitest/uitest-ipc.ts electron/domains/ai/uitest/uitest-ipc-organize.ts electron/commons/ipc-channels.ts tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts
git commit -m "feat(uitest): DR 批1 Task 5——新建用例带目录与优先级；复制用例"
```

---

### Task 6: 版本记录进仓储层

规格：DR57、DR61、DR62、DR64、DR65。版本写入失败只记日志，不让保存失败（和清基线失败同一个口径）。五个来源里 `rollback` 的写入点（`rollbackCase`）在批 3 才出现，本批只把类型和存储备好。

**Files:**
- Modify: `electron/domains/ai/uitest/uitest.repo.ts:75-105`（`createCase`）、`:130-186`（`updateCase`）、`:205-240`（`deleteCase`）、`:692-745`（`upsertCentralCache`）；新增 `contentChanged`、`recordVersion`
- Modify: `electron/domains/ai/uitest/uitest-tools.ts:1788`、`:1831`（`save_case` 两处调用传入来源）
- Test: `tests/uitest/uitest-repo.test.ts`、`tests/uitest/uitest-ipc-central.test.ts`、`tests/uitest/uitest-ipc-vault.test.ts`、`tests/uitest/uitest-ipc.test.ts`（后三个是补桩）

**Interfaces:**
- Produces: `export type CaseVersionSource = "human" | "ai" | "heal" | "team" | "rollback"`、`export const CASE_VERSION_KEEP = 100`
- Produces: `createCase(input, opts?: { versionSource?: CaseVersionSource })`；`updateCase(id, userId, patch, opts?: { expectedUpdatedAt?: string; versionSource?: CaseVersionSource })`（来源缺省 `human`）
- 行为契约：内容字段（`name`、`baseUrl`、`description`、`stepsJson`、`configJson`、`tagsJson`）有变化才产生版本；产生版本时 `testCase.version` 加一，版本行的 `version` 等于加一后的值

- [ ] **Step 1: 给四个测试文件的 `prismaStub` 补桩**

`uitest-repo.test.ts`、`uitest-ipc.test.ts`、`uitest-ipc-central.test.ts`、`uitest-ipc-vault.test.ts` 的 `prismaStub` 都加 `testCaseVersion: { create: vi.fn(), deleteMany: vi.fn() }`。这一步必须先做：版本写入失败会被吞成一条 warn 日志，桩不存在时测试照样绿，但根本没有走到版本记录。

- [ ] **Step 2: 写失败的测试**（`uitest-repo.test.ts` 新增 describe「版本记录」）

```ts
const CONTENT = { id: 1, stepsJson: "[]", centralId: null, name: "登录冒烟", baseUrl: null, description: null, tagsJson: null, configJson: null };

it("createCase：落第 1 版，来源缺省 human，可指定 ai", async () => {
  prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
  await UitestRepo.createCase({ userId: UID, workspaceId: 7, name: "登录冒烟", stepsJson: "[]" });
  expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({ data: {
    userId: UID, caseId: 1, version: 1, source: "human", name: "登录冒烟",
    baseUrl: null, description: null, tagsJson: null, stepsJson: "[]", configJson: null,
  } });
  await UitestRepo.createCase({ userId: UID, workspaceId: 7, name: "登录冒烟", stepsJson: "[]" }, { versionSource: "ai" });
  expect(prismaStub.testCaseVersion.create.mock.calls[1]![0].data.source).toBe("ai");
});

it("updateCase：内容变了 → version 加一并落一版；只改启停、或内容没变 → 不动版本", async () => {
  prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
  prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ version: 2 }));
  await UitestRepo.updateCase(1, UID, { name: "改名" });
  expect(prismaStub.testCase.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { name: "改名", version: { increment: 1 } } });
  expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({ data: expect.objectContaining({ version: 2, source: "human", name: "改名" }) });
  await UitestRepo.updateCase(1, UID, { enabled: false });
  expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({ where: { id: 1 }, data: { enabled: false } });
  await UitestRepo.updateCase(1, UID, { name: "登录冒烟", configJson: null });
  expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({ where: { id: 1 }, data: { name: "登录冒烟", configJson: null } });
  expect(prismaStub.testCaseVersion.create).toHaveBeenCalledTimes(1);
});

it("updateCase：来源可指定 heal；版本超过 100 时删最旧的", async () => {
  prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
  prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ version: 101 }));
  await UitestRepo.updateCase(1, UID, { name: "改名" }, { versionSource: "heal" });
  expect(prismaStub.testCaseVersion.create.mock.calls[0]![0].data.source).toBe("heal");
  expect(prismaStub.testCaseVersion.deleteMany).toHaveBeenCalledWith({ where: { caseId: 1, version: { lte: 1 } } });
});

it("版本行写失败：只记 warn，update 照常返回", async () => {
  prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
  const row = makeCaseRow({ version: 2 });
  prismaStub.testCase.update.mockResolvedValue(row);
  prismaStub.testCaseVersion.create.mockRejectedValue(new Error("disk full"));
  await expect(UitestRepo.updateCase(1, UID, { name: "改名" })).resolves.toBe(row);
  expect(logMock.warn).toHaveBeenCalled();
});

it("deleteCase：事务里一并删版本行", async () => {
  prismaStub.testCase.findFirst.mockResolvedValue({ id: 1, centralId: null });
  prismaStub.testRun.findMany.mockResolvedValue([]);
  await UitestRepo.deleteCase(1, UID);
  expect(prismaStub.testCaseVersion.deleteMany).toHaveBeenCalledWith({ where: { caseId: 1 } });
});
```

`uitest-ipc-central.test.ts` 加一条（桩照本文件既有的拉取、同步用例搭）：

```ts
it("版本来源 team：拉取建行落第 1 版；同步内容没变不产生版本；同步改了步骤产生一版", async () => {
  // 1) 经 uitest:casePullFromTeam 建缓存行
  expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({ data: expect.objectContaining({ version: 1, source: "team" }) });
  // 2) 经 uitest:caseSyncFromTeam 同步完全相同的内容
  expect(prismaStub.testCaseVersion.create).toHaveBeenCalledTimes(1);
  // 3) 再同步一次，步骤内容不同
  expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({ where: { id: 1 }, data: expect.objectContaining({ version: { increment: 1 } }) });
  expect(prismaStub.testCaseVersion.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ version: 2, source: "team" }) });
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc-central.test.ts`
Expected: 新用例 FAIL

- [ ] **Step 4: 实现**

`updateCase`：归属查询的 `select` 多取 `name`、`baseUrl`、`description`、`tagsJson`、`configJson`；算 `changed = UitestRepo.contentChanged(owned, patch)`；`data` 为 `{ ...patch, ...(changed ? { version: { increment: 1 } } : {}) }`；`changed` 为真才把更新后的行交给 `recordVersion(next, opts?.versionSource ?? "human")`。

`contentChanged(before, patch)`：对 `patch` 里出现且不是 `undefined` 的内容字段，比较 `(patch 值 ?? null) !== (before 值 ?? null)`。

`recordVersion(row, source)`：`try` 里先 `prisma.testCaseVersion.create`（快照取自 `row` 的六个内容字段加 `userId`、`caseId`、`version`、`source`），`row.version > CASE_VERSION_KEEP` 时再 `deleteMany({ where: { caseId, version: { lte: row.version - CASE_VERSION_KEEP } } })`；`catch` 里 `Log.warn`。

`createCase`：`create` 之后 `recordVersion(row, opts?.versionSource ?? "human")`（新行的 `version` 就是 1）。

`upsertCentralCache`：建行后用 `sixFields` 拼快照记第 1 版（来源 `team`）；刷新路径算 `contentChanged(existing, sixFields)`，`data` 同 `updateCase` 的写法，变了才记一版（来源 `team`）。`findExisting` 取回的是整行，六个内容字段都在。

`deleteCase`：事务里加 `tx.testCaseVersion.deleteMany({ where: { caseId: id } })`。

`uitest-tools.ts`：`save_case` 里 `triggerType` 已经按那个谓词算好了（`"ai" | "heal"`），直接复用——更新模式的 `repo.updateCase(..., { ...patch }, { versionSource: triggerType })`；新建模式的 `repo.createCase({ ... }, { versionSource: "ai" })`。

- [ ] **Step 5: 跑测试并清点被牵连的旧断言**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc-central.test.ts tests/uitest/uitest-ipc-vault.test.ts tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-tools.test.ts`
Expected: 新用例 PASS。被牵连变红的旧断言逐类处理：
- 钉着 `updateCase` 归属查询 `select: { id: true, stepsJson: true, centralId: true }` 的（`uitest-repo.test.ts` 四处），补上新增的五个字段。
- 精确断言 `prismaStub.testCase.update` 的 `data`、且那次更新改了内容字段的（仓储测试与 central 测试里若干处），补上 `version: { increment: 1 }`。
- `uitest-ipc.test.ts` 里走 `uitest:caseDelete` 且自己造事务替身的用例，给替身补 `testCaseVersion: { deleteMany: vi.fn() }`。

全部 PASS 之后才能提交。

- [ ] **Step 6: Commit**

```bash
git add electron/domains/ai/uitest/uitest.repo.ts electron/domains/ai/uitest/uitest-tools.ts tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc-central.test.ts tests/uitest/uitest-ipc-vault.test.ts tests/uitest/uitest-ipc.test.ts
git commit -m "feat(uitest): DR 批1 Task 6——版本记录进仓储层：内容变了才记，来源 human/ai/heal/team"
```

---

### Task 7: `uitest:caseRunStats` 取代 `uitest:flakeSummary`

规格：DR28、DR72。查询次数固定为两次，不随用例数增长。

**Files:**
- Modify: `electron/domains/ai/uitest/uitest.repo.ts:24-30`（import）、`:385-412`（删 `flakeSummaries`）；新增 `caseRunStats`
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts:370-374`（删 `flakeSummaryInputSchema`）、`:1216-1237`（删处理器）；`z` 的 import 若再无人用一并删
- Modify: `electron/domains/ai/uitest/uitest-ipc-organize.ts`（加 `uitest:caseRunStats`）
- Modify: `electron/commons/ipc-channels.ts`
- Modify: `tests/ai/uitest/e2e-uitest-smoke.ts:3887`（`PathMFlakeRow`）、`:4238-4352`（路径 M 场景 3）
- Test: `tests/uitest/uitest-repo.test.ts`、`tests/uitest/uitest-ipc.test.ts`、`tests/commons/ipc-channels.test.ts`

**Interfaces:**
- Produces: `export type UitestRunStatus = "running" | "passed" | "failed" | "error"`（`uitest.repo.ts`；与渲染层 `uitest.api.ts` 的同名类型同值）
- Produces: `export interface CaseRunStat { caseId: number; statuses: UitestRunStatus[]; lastDurationMs: number | null; flaky: boolean }`（`statuses` 新到旧，只含跑完的运行，最多 10 个）
- Produces: `UitestRepo.caseRunStats(userId: number, workspaceId: number): Promise<{ stats: CaseRunStat[]; runningCaseIds: number[] }>`
- Produces: 通道 `uitest:caseRunStats`，入参 `workspaceId`，出参同上

- [ ] **Step 1: 写失败的测试**

```ts
// uitest-repo.test.ts（删掉 flakeSummaries 那组用例）
it("caseRunStats：恒两次原生查询——近 10 次终态新到旧 + 正在运行的用例", async () => {
  prismaStub.$queryRawUnsafe
    .mockResolvedValueOnce([{ caseId: 1, status: "passed", durationMs: 120 }, { caseId: 1, status: "failed", durationMs: 900 }, { caseId: 2, status: "error", durationMs: null }])
    .mockResolvedValueOnce([{ caseId: 3 }]);
  expect(await UitestRepo.caseRunStats(UID, 7)).toEqual({
    stats: [
      { caseId: 1, statuses: ["passed", "failed"], lastDurationMs: 120, flaky: true },
      { caseId: 2, statuses: ["error"], lastDurationMs: null, flaky: false },
    ],
    runningCaseIds: [3],
  });
  expect(prismaStub.$queryRawUnsafe).toHaveBeenCalledTimes(2);
  expect(prismaStub.$queryRawUnsafe.mock.calls[0]![0]).toContain("ROW_NUMBER() OVER (PARTITION BY r.caseId ORDER BY r.id DESC)");
  expect(prismaStub.$queryRawUnsafe.mock.calls[0]!.slice(1)).toEqual([UID, 7]);
  expect(prismaStub.$queryRawUnsafe.mock.calls[1]![0]).toContain("r.status = 'running'");
  expect(prismaStub.$queryRawUnsafe.mock.calls[1]!.slice(1)).toEqual([UID, 7]);
});

it("caseRunStats：返回 300 个用例的行，也还是两次查询", async () => {
  prismaStub.$queryRawUnsafe
    .mockResolvedValueOnce(Array.from({ length: 300 }, (_, i) => ({ caseId: i + 1, status: "passed", durationMs: 1 })))
    .mockResolvedValueOnce([]);
  const result = await UitestRepo.caseRunStats(UID, 7);
  expect(result.stats).toHaveLength(300);
  expect(prismaStub.$queryRawUnsafe).toHaveBeenCalledTimes(2);
});
```

```ts
// uitest-ipc.test.ts（删掉 :3117 起的 flakeSummary 整组；通道总数一删一加，仍是 33）
it("caseRunStats：透传 (userId, workspaceId)；workspaceId 非整数被拒", async () => {
  prismaStub.$queryRawUnsafe.mockResolvedValue([]);
  await handler("uitest:caseRunStats")(undefined, UID, 7);
  expect(prismaStub.$queryRawUnsafe.mock.calls[0]!.slice(1)).toEqual([UID, 7]);
  await expect(handler("uitest:caseRunStats")(undefined, UID, "7")).rejects.toThrow("workspaceId 必须为整数");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts`
Expected: 新用例 FAIL

- [ ] **Step 3: 实现仓储**

```ts
const runs = await prisma.$queryRawUnsafe<Array<{ caseId: number; status: UitestRunStatus; durationMs: number | null }>>(
  "WITH ranked AS (" +
    "SELECT r.caseId, r.status, r.durationMs, ROW_NUMBER() OVER (PARTITION BY r.caseId ORDER BY r.id DESC) AS rn " +
    "FROM testRun r " +
    "WHERE r.status <> 'running' AND r.caseId IN (SELECT id FROM testCase WHERE userId = ? AND workspaceId = ?)" +
    ") SELECT caseId, status, durationMs FROM ranked WHERE rn <= 10 ORDER BY caseId ASC, rn ASC",
  userId,
  workspaceId,
);
const running = await prisma.$queryRawUnsafe<Array<{ caseId: number }>>(
  "SELECT DISTINCT r.caseId FROM testRun r JOIN testCase c ON c.id = r.caseId WHERE c.userId = ? AND c.workspaceId = ? AND r.status = 'running'",
  userId,
  workspaceId,
);
```

按 `caseId` 分组：`statuses` 依查询顺序（新到旧），`lastDurationMs` 取第一行，`flaky` 用 core 的 `flakeSummaryOf(statuses).flaky`。仓储文件头部不再用到的 `FLAKE_WINDOW`、`type FlakeSummary` 从 import 里去掉。

- [ ] **Step 4: 删除旧通道、登记新通道**

`uitest-ipc.ts`：删 `flakeSummaryInputSchema` 与 `uitest:flakeSummary` 处理器及其注释。`uitest.repo.ts`：删 `flakeSummaries`。`uitest-ipc-organize.ts`：加 `uitest:caseRunStats`（`requireIntId` 校验后透传）。`ipc-channels.ts`：`uitest:flakeSummary` 换成 `uitest:caseRunStats`。`tests/commons/ipc-channels.test.ts`：同样换，用例名里的计数不变。渲染层的 `UitestApi.flakeSummary` 留到 Task 13 重写用例页时一起删（在那之前它还有一处引用）。

- [ ] **Step 5: 改端到端测试的路径 M**（`e2e-uitest-smoke.ts`）

场景 3：标题与说明改成「caseRunStats 通道」；删掉 `PathMFlakeRow`；`__handlers.get("uitest:flakeSummary")` 改成 `__handlers.get("uitest:caseRunStats")`，调用改成 `caseRunStatsHandler(null, workspaceId, ownerToken)`（`uitest:caseRunStats` 的入参是 `workspaceId`，同作用域里现成）；旧的两段 `deepStrictEqual` 换成：

```ts
const stats = (await caseRunStatsHandler(null, workspaceId, ownerToken)) as {
  stats: Array<{ caseId: number; statuses: string[]; lastDurationMs: number | null; flaky: boolean }>;
  runningCaseIds: number[];
};
const byId = new Map(stats.stats.map((s) => [s.caseId, s]));
deepStrictEqual(byId.get(flakyCase.id), { caseId: flakyCase.id, statuses: ["passed", "failed"], lastDurationMs: flakyRun2.durationMs, flaky: true }, "抖动用例近窗统计");
deepStrictEqual(byId.get(zeroCase.id), { caseId: zeroCase.id, statuses: [], lastDurationMs: null, flaky: false }, "零 run 用例零值行");
if (byId.has(otherCase.id)) fail("路径M 场景3 剔除语义", "他人归属用例不得出现在结果集");
deepStrictEqual(stats.runningCaseIds, [], "此刻没有运行中的用例");
```

紧接着加场景 4（`/flip` 页面首载是失败版、之后每次都翻转，所以第三次重放确定通过）：

```ts
// —— 场景 4（DR 批1）：最近结果列与运行新列在真库上的行为 ——
const before = await prisma.testCase.findUnique({ where: { id: flakyCase.id } });
const scene4 = await replayCase(PATH_D_UID, flakyCase.id);
const after = await prisma.testCase.findUnique({ where: { id: flakyCase.id } });
if (scene4.status !== "passed") fail("路径M 场景4 第三次重放", `期望 passed 实为 ${scene4.status}（error=${scene4.error ?? "-"}）`);
if (after!.lastRunId !== scene4.id) fail("路径M 场景4 lastRunId", `应为本次运行 ${scene4.id}，实为 ${after!.lastRunId}`);
if (after!.lastRunStatus !== "passed") fail("路径M 场景4 lastRunStatus", `应为 passed，实为 ${after!.lastRunStatus}`);
if (after!.updatedAt.getTime() !== before!.updatedAt.getTime()) fail("路径M 场景4 updatedAt", "跑完一个用例不应刷新 updatedAt（DR59）");
const scene4Run = await prisma.testRun.findUnique({ where: { id: scene4.id } });
deepStrictEqual(
  { failureCategory: scene4Run!.failureCategory, datasetIndex: scene4Run!.datasetIndex, attempt: scene4Run!.attempt },
  { failureCategory: null, datasetIndex: null, attempt: 1 },
  "通过的运行：归类与数据集序号为空、尝试序号为 1",
);
const firstFlakyRun = await prisma.testRun.findUnique({ where: { id: flakyRun1.id } });
if (firstFlakyRun!.failureCategory === null) fail("路径M 场景4 失败归类", "失败的运行应带失败归类");
const statsAfter = await UitestRepo.caseRunStats(PATH_D_UID, workspaceId);
deepStrictEqual(statsAfter.stats.find((s) => s.caseId === flakyCase.id)?.statuses, ["passed", "passed", "failed"], "近窗新到旧");
pass("路径M 场景4 最近结果列", `第三次重放 ${scene4.id}：lastRunId/lastRunStatus 跟到本次、updatedAt 未动、failureCategory=${scene4Run!.failureCategory}、首跑归类=${firstFlakyRun!.failureCategory}`);
```

- [ ] **Step 6: 跑测试**

Run: `npx vitest run tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
Expected: 全部 PASS（E2E 到 Task 16 整体跑）

- [ ] **Step 7: Commit**

```bash
git add electron/domains/ai/uitest/uitest.repo.ts electron/domains/ai/uitest/uitest-ipc.ts electron/domains/ai/uitest/uitest-ipc-organize.ts electron/commons/ipc-channels.ts tests/uitest/uitest-repo.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "feat(uitest): DR 批1 Task 7——caseRunStats 两次查询取全列表统计，删除 flakeSummary；E2E 路径 M 换通道并加最近结果列场景"
```

---

### Task 8: 批量运行 `uitest:runMany` 与进度事件

规格：DR23、DR69。

**Files:**
- Create: `electron/domains/ai/uitest/case-batch-run.ts`
- Create: `electron/domains/ai/uitest/uitest-ipc-batch.ts`
- Modify: `electron/domains/ai/uitest/uitest-ipc.ts:219-236`（`sendScreencastFrame` 的联合类型）、`registerUitestIpc` 末尾
- Modify: `electron/commons/ipc-channels.ts:201-247`、`:677-695`
- Test: `tests/uitest/case-batch-run.test.ts`（新建）、`tests/uitest/uitest-ipc.test.ts`、`tests/commons/ipc-channels.test.ts`

**Interfaces:**
- Produces（`case-batch-run.ts`，零 Electron 依赖）:
  - `export interface BatchRunItem { caseId: number; status: "passed" | "failed" | "error" | "skipped"; error?: string }`
  - `export interface BatchProgressEvent { phase: "started" | "finished" | "done"; index: number; total: number; caseId?: number; runId?: number; status?: BatchRunItem["status"]; cancelled?: boolean }`
  - `runCasesInBatch(userId: number, caseIds: number[], deps: { replay: (caseId: number) => Promise<BatchReplayResult>; emit: (event: BatchProgressEvent) => void }): Promise<BatchRunItem[]>`，其中 `export interface BatchReplayResult { id: number; status: "passed" | "failed" | "error"; error: string | null }`
  - `cancelCaseBatch(): boolean`、`isCaseBatchRunning(): boolean`
- Produces（`uitest-ipc-batch.ts`）: `registerUitestBatchIpc(deps: { replay: (userId: number, caseId: number) => Promise<BatchReplayResult>; emit: (event: BatchProgressEvent) => void }): void`——通道 `uitest:runMany`（入参 `{ caseIds }`，出参 `BatchRunItem[]`）与 `uitest:runManyCancel`（出参 `{ cancelled: boolean }`）。这个模块不 import `uitest-ipc.ts`，`replayCase` 由 `uitest-ipc.ts` 在调用时注入。
- Produces: 事件 `uitest:batchProgress`，载荷 `BatchProgressEvent`

- [ ] **Step 1: 写失败的测试**（新建 `tests/uitest/case-batch-run.test.ts`）

```ts
const okRun = (id: number): BatchReplayResult => ({ id, status: "passed", error: null });

it("按输入顺序逐个执行；每个用例前后各发一条事件；结束发 done", async () => {
  const order: number[] = [];
  const events: BatchProgressEvent[] = [];
  const items = await runCasesInBatch(3, [1, 2], {
    replay: async (id) => { order.push(id); return id === 1 ? okRun(10) : { id: 20, status: "failed", error: "断言失败" }; },
    emit: (e) => events.push(e),
  });
  expect(order).toEqual([1, 2]);
  expect(items).toEqual([{ caseId: 1, status: "passed" }, { caseId: 2, status: "failed", error: "断言失败" }]);
  expect(events).toEqual([
    { phase: "started", index: 1, total: 2, caseId: 1 },
    { phase: "finished", index: 1, total: 2, caseId: 1, runId: 10, status: "passed" },
    { phase: "started", index: 2, total: 2, caseId: 2 },
    { phase: "finished", index: 2, total: 2, caseId: 2, runId: 20, status: "failed" },
    { phase: "done", index: 2, total: 2, cancelled: false },
  ]);
});

it("某个用例抛错不影响后面的；结果里记 error 和原因", async () => {
  const items = await runCasesInBatch(3, [1, 2], {
    replay: async (id) => { if (id === 1) throw new Error("用例不存在或无权访问"); return okRun(9); },
    emit: () => {},
  });
  expect(items).toEqual([{ caseId: 1, status: "error", error: "用例不存在或无权访问" }, { caseId: 2, status: "passed" }]);
});

it("取消：跑完手里这个就停，余下的记 skipped，done 带 cancelled:true", async () => {
  const events: BatchProgressEvent[] = [];
  const items = await runCasesInBatch(3, [1, 2, 3], {
    replay: async () => { cancelCaseBatch(); return okRun(9); },
    emit: (e) => events.push(e),
  });
  expect(items.map((i) => i.status)).toEqual(["passed", "skipped", "skipped"]);
  expect(events.at(-1)).toEqual({ phase: "done", index: 3, total: 3, cancelled: true });
});

it("同一时间只允许一个批量；没有批量时取消返回 false", async () => {
  let release: () => void = () => {};
  const first = runCasesInBatch(3, [1, 2], {
    replay: () => new Promise((resolve) => { release = () => resolve(okRun(9)); }),
    emit: () => {},
  });
  await expect(runCasesInBatch(3, [5], { replay: async () => okRun(1), emit: () => {} })).rejects.toThrow("已有批量运行在进行中");
  expect(isCaseBatchRunning()).toBe(true);
  release();
  await first;
  expect(isCaseBatchRunning()).toBe(false);
  expect(cancelCaseBatch()).toBe(false);
});

it("重复 id 去重保序", async () => {
  const seen: number[] = [];
  await runCasesInBatch(3, [1, 1, 2], { replay: async (id) => { seen.push(id); return okRun(9); }, emit: () => {} });
  expect(seen).toEqual([1, 2]);
});

it("批量抛出（不会发生的中断）后槽位也释放", async () => {
  const emit = () => { throw new Error("boom"); };
  await expect(runCasesInBatch(3, [1], { replay: async () => okRun(9), emit })).rejects.toThrow("boom");
  expect(isCaseBatchRunning()).toBe(false);
});
```

`uitest-ipc.test.ts`（通道总数 33 → 35）：

```ts
it("runMany：两个用例顺序跑、observe=false（零 CDP）；batchProgress 五条；入参非法被拒", async () => {
  const sends = captureBroadcast();
  const { pages } = stubRuns({ stepsJson: '[{"kind":"goto","url":"/"}]' }, [{ id: 9 }, { id: 10 }]);
  const items = await handler("uitest:runMany")(undefined, UID, { caseIds: [5, 6] });
  expect(items).toEqual([{ caseId: 5, status: "passed" }, { caseId: 6, status: "passed" }]);
  expect(sends.filter((s) => s.channel === "uitest:batchProgress").map((s) => s.payload)).toEqual([
    { phase: "started", index: 1, total: 2, caseId: 5 },
    { phase: "finished", index: 1, total: 2, caseId: 5, runId: 9, status: "passed" },
    { phase: "started", index: 2, total: 2, caseId: 6 },
    { phase: "finished", index: 2, total: 2, caseId: 6, runId: 10, status: "passed" },
    { phase: "done", index: 2, total: 2, cancelled: false },
  ]);
  expect(pages.every((p) => p.newCDPSession.mock.calls.length === 0)).toBe(true);
  await expect(handler("uitest:runMany")(undefined, UID, { caseIds: [] })).rejects.toThrow();
  await expect(handler("uitest:runMany")(undefined, UID, { caseIds: ["5"] })).rejects.toThrow();
  expect(await handler("uitest:runManyCancel")(undefined, UID)).toEqual({ cancelled: false });
});
```

`tests/commons/ipc-channels.test.ts`：`UITEST_INVOKE` 加 `uitest:runMany`、`uitest:runManyCancel`（计数「二十六」改「二十八」）；事件用例加 `expect(isEventAllowed("uitest:batchProgress")).toBe(true)`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/case-batch-run.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `case-batch-run.ts`**

模块级一个槽位 `let currentBatch: { cancelled: boolean } | null = null`。`runCasesInBatch`：槽位被占就抛 `已有批量运行在进行中`；占用槽位后 `try` 里逐个处理——开跑前看 `cancelled`，为真就把当前和后面的都记成 `{ caseId, status: "skipped" }`；否则发 `started`、`await deps.replay(caseId)`（成功取 `status` 与 `error`，抛错记 `error: describeCause`），再发 `finished`。`finally` 里清槽位并发 `done`（`index`、`total` 取全量，`cancelled` 取标志）。`cancelCaseBatch`：没有批量返回 `false`，否则置标志返回 `true`。`isCaseBatchRunning`：槽位非空。`userId` 参数本批不参与逻辑，留给日志行（`Log.info` 一条开始、一条结束）。

- [ ] **Step 4: 实现通道与事件登记**

`uitest-ipc-batch.ts`：

```ts
export function registerUitestBatchIpc(deps: {
  replay: (userId: number, caseId: number) => Promise<BatchReplayResult>;
  emit: (event: BatchProgressEvent) => void;
}): void {
  handleUser("uitest:runMany", async (_event, userId, input: { caseIds?: unknown }) =>
    runCasesInBatch(userId, requireCaseIds(input?.caseIds), { replay: (caseId) => deps.replay(userId, caseId), emit: deps.emit }),
  );
  handleUser("uitest:runManyCancel", async () => ({ cancelled: cancelCaseBatch() }));
}
```

`uitest-ipc.ts`：`sendScreencastFrame` 的 channel 联合加 `"uitest:batchProgress"`，payload 联合加 `BatchProgressEvent`（`import type` 自 `./case-batch-run`）；`registerUitestIpc` 末尾：

```ts
registerUitestBatchIpc({
  replay: (userId, caseId) => replayCase(userId, caseId, { observe: false }),
  emit: (event) => sendScreencastFrame("uitest:batchProgress", event),
});
```

`ipc-channels.ts`：`IPC_INVOKE_ALLOWLIST` 加 `uitest:runMany`、`uitest:runManyCancel`；`IPC_EVENT_ALLOWLIST` 加 `uitest:batchProgress`，各带一行注释。

- [ ] **Step 5: 跑测试**

Run: `npx vitest run tests/uitest/case-batch-run.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts`
Expected: 全部 PASS

- [ ] **Step 6: Commit**

```bash
git add electron/domains/ai/uitest/case-batch-run.ts electron/domains/ai/uitest/uitest-ipc-batch.ts electron/domains/ai/uitest/uitest-ipc.ts electron/commons/ipc-channels.ts tests/uitest/case-batch-run.test.ts tests/uitest/uitest-ipc.test.ts tests/commons/ipc-channels.test.ts
git commit -m "feat(uitest): DR 批1 Task 8——批量运行顺序执行、可停止，进度经 batchProgress 事件推送"
```

---

### Task 9: 渲染层接口、纯函数库、共用小组件

**Files:**
- Modify: `src-react/domains/ai/uitest/api/uitest.api.ts`（`CaseWireRow`、`toCaseRow`、`UitestCaseRow`、`UitestRunRow`、`UitestCaseCreateParams`、`UitestApi`）
- Create: `src-react/domains/ai/uitest/lib/case-table.ts`
- Create: `src-react/domains/ai/uitest/components/status-pill.tsx`、`last-runs-bar.tsx`、`stat-chips.tsx`、`confirm-dialog.tsx`、`empty-state.tsx`
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: `tests/uitest/case-table-lib.test.ts`（新建）、`tests/uitest/status-parts.test.tsx`（新建）、`tests/uitest/confirm-dialog.test.tsx`（新建）

**Interfaces:**
- Produces（`uitest.api.ts`）:
  - `export type UitestPriority = 0 | 1 | 2 | 3`、`export type UitestUpdateCount = { updated: number; skipped: number }`
  - `UitestCaseRow` 多五个必填字段：`folderId: number | null`、`priority: number | null`、`lastRunId: number | null`、`lastRunStatus: UitestRunStatus | null`、`version: number`（`CaseWireRow` 同步加，`toCaseRow` 原样带过）
  - `UitestRunRow` 多三个必填字段：`failureCategory: UitestFailureHint | null`、`datasetIndex: number | null`、`attempt: number | null`（`UitestFailureHint` 以 `import type` 自 `@tianshu/core/uitest/failure-classify` 引入）
  - `export interface UitestFolderRow { id: number; userId: number; workspaceId: number; parentId: number; name: string; createdAt: string; updatedAt: string }`
  - `UitestCaseCreateParams` 多 `folderId?: number`、`priority?: number`
  - `export interface UitestCaseRunStat { caseId: number; statuses: UitestRunStatus[]; lastDurationMs: number | null; flaky: boolean }`、`export interface UitestCaseRunStats { stats: UitestCaseRunStat[]; runningCaseIds: number[] }`
  - `export interface UitestBatchRunItem { caseId: number; status: "passed" | "failed" | "error" | "skipped"; error?: string }`、`export interface UitestBatchProgress { phase: "started" | "finished" | "done"; index: number; total: number; caseId?: number; runId?: number; status?: UitestBatchRunItem["status"]; cancelled?: boolean }`
  - `UitestApi` 新方法（都是 `invoke` 的薄封装，日期字段照现有的 `iso()` 归一）: `folderList(workspaceId): Promise<UitestFolderRow[]>`、`folderCreate({ workspaceId, name, parentId? }): Promise<UitestFolderRow>`、`folderRename(id, name): Promise<UitestFolderRow>`、`folderDelete(id): Promise<{ movedCases: number; movedFolders: number }>`、`caseSetFolder({ workspaceId, caseIds, folderId }): Promise<UitestUpdateCount>`、`caseSetPriority({ workspaceId, caseIds, priority }): Promise<UitestUpdateCount>`、`caseSetEnabled({ caseIds, enabled }): Promise<UitestUpdateCount>`、`caseDuplicate(id, { name, folderId? }): Promise<UitestCaseRow>`、`caseRunStats(workspaceId): Promise<UitestCaseRunStats>`、`runMany(caseIds): Promise<UitestBatchRunItem[]>`、`runManyCancel(): Promise<{ cancelled: boolean }>`
  - `UitestApi.flakeSummary`、`UitestFlakeSummaryRow`、`FlakeSummary` 再导出**本任务不动**，Task 13 删
- Produces（`lib/case-table.ts`，全部是纯函数）:

```ts
export type FolderScope = "all" | "none" | number; // "none" = 未分组
export type HealthChip = "all" | "passed" | "failed" | "running" | "never" | "flaky";
export interface CaseFilter { search: string; priorities: UitestPriority[]; tags: string[]; onlyTeam: boolean; onlyPrivate: boolean }
export const EMPTY_CASE_FILTER: CaseFilter;
export type CaseSortKey = "default" | "name" | "priority" | "steps" | "lastStatus" | "lastRunAt";
export interface CaseSort { key: CaseSortKey; dir: "asc" | "desc" }
export const DEFAULT_CASE_SORT: CaseSort = { key: "default", dir: "desc" };
export interface FolderNode { folder: UitestFolderRow; children: FolderNode[] }
export interface CaseSummary { total: number; passed: number; failed: number; running: number; never: number; flaky: number }
export const PRIORITY_OPTIONS: readonly UitestPriority[] = [0, 1, 2, 3];
export function buildFolderTree(folders: UitestFolderRow[]): FolderNode[];
export function folderAndDescendantIds(folders: UitestFolderRow[], folderId: number): number[];
export function scopeCases(cases: UitestCaseRow[], folders: UitestFolderRow[], scope: FolderScope): UitestCaseRow[];
export function filterCases(cases: UitestCaseRow[], filter: CaseFilter): UitestCaseRow[];
export function sortCases(cases: UitestCaseRow[], sort: CaseSort, statsById: ReadonlyMap<number, UitestCaseRunStat>): UitestCaseRow[];
export function summarizeCases(cases: UitestCaseRow[], statsById: ReadonlyMap<number, UitestCaseRunStat>, runningCaseIds: readonly number[]): CaseSummary;
export function matchesChip(row: UitestCaseRow, chip: HealthChip, statsById: ReadonlyMap<number, UitestCaseRunStat>, runningCaseIds: readonly number[]): boolean;
export function allTags(cases: UitestCaseRow[]): string[];
```

- Produces（组件）: `StatusPill({ status: StatusPillStatus })`，`type StatusPillStatus = "passed" | "failed" | "error" | "running" | "never" | "skipped" | "flaky"`；`LastRunsBar({ statuses: UitestRunStatus[] })`；`StatChips({ chips: Chip[]; active: string | null; onChange: (key: string | null) => void })`，`interface Chip { key: string; label: string; count: number }`；`EmptyState({ icon: ReactNode; title: string; description?: ReactNode; actions?: ReactNode })`；

```ts
export interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmLabel?: string; // 缺省 t("common:confirm")
  cancelLabel?: string;  // 缺省 t("common:cancel")
  destructive?: boolean; // 确认按钮用红色
}
export function useConfirm(): { confirm: (options: ConfirmOptions) => Promise<boolean>; dialog: ReactNode };
```

- [ ] **Step 1: 写 `case-table.ts` 的失败测试**（`tests/uitest/case-table-lib.test.ts`；两个本地小夹具 `folder(id, parentId, name)`、`row(id, folderId, overrides)`，`row` 的缺省值照 `tests/uitest/case-list-central.test.tsx:108-130` 的 `caseRow` 再补 Task 9 新加的五个字段，`ids` 是取 `id` 列的小助手）

```ts
it("scopeCases：选中目录含子目录；「未分组」含目录已不存在的用例", () => {
  const folders = [folder(1, 0, "A"), folder(2, 1, "A1"), folder(3, 2, "A1a")];
  const rows = [row(1, 1), row(2, 2), row(3, 3), row(4, null), row(5, 99)];
  expect(ids(scopeCases(rows, folders, 1))).toEqual([1, 2, 3]);
  expect(ids(scopeCases(rows, folders, "none"))).toEqual([4, 5]);
  expect(ids(scopeCases(rows, folders, "all"))).toEqual([1, 2, 3, 4, 5]);
});

it("filterCases：搜索去首尾空格、不分大小写，匹配名称/入口地址/标签/描述", () => {
  const rows = [
    row(1, null, { name: "Login 冒烟", baseUrl: "https://a.test", tagsJson: '["Smoke"]', description: "登录后检查" }),
    row(2, null, { name: "表单", baseUrl: "https://b.test" }),
  ];
  expect(ids(filterCases(rows, { ...EMPTY_CASE_FILTER, search: "  login " }))).toEqual([1]);
  expect(ids(filterCases(rows, { ...EMPTY_CASE_FILTER, search: "A.TEST" }))).toEqual([1]);
  expect(ids(filterCases(rows, { ...EMPTY_CASE_FILTER, search: "smoke" }))).toEqual([1]);
  expect(ids(filterCases(rows, { ...EMPTY_CASE_FILTER, search: "检查" }))).toEqual([1]);
});

it("filterCases：优先级、标签、仅团队只读、仅私有四个条件", () => {
  const rows = [
    row(1, null, { priority: 0, tagsJson: '["冒烟"]' }),
    row(2, null, { priority: null, centralId: "c-1", tagsJson: '["回归"]' }),
    row(3, null, { priority: 2 }),
  ];
  expect(ids(filterCases(rows, { ...EMPTY_CASE_FILTER, priorities: [0, 2] }))).toEqual([1, 3]);
  expect(ids(filterCases(rows, { ...EMPTY_CASE_FILTER, tags: ["回归"] }))).toEqual([2]);
  expect(ids(filterCases(rows, { ...EMPTY_CASE_FILTER, onlyTeam: true }))).toEqual([2]);
  expect(ids(filterCases(rows, { ...EMPTY_CASE_FILTER, onlyPrivate: true }))).toEqual([1, 3]);
});

it("sortCases：名称、优先级（P0 在前、未设置最后）、步骤数、最近结果（失败在前、未运行最后）、最近运行（新的在前）；空值恒在最后", () => {
  // 五个排序键各一条断言；优先级与最近结果两处各放一行空值，断言它排在最后；再各切一次 dir，断言非空部分顺序翻转、空值仍在最后
});

it("summarizeCases / matchesChip：通过、失败含异常、运行中、未运行、不稳定", () => {
  const rows = [row(1, null, { lastRunStatus: "passed" }), row(2, null, { lastRunStatus: "failed" }), row(3, null, { lastRunStatus: "error" }), row(4, null), row(5, null, { lastRunStatus: "passed" })];
  const stats = new Map([[5, { caseId: 5, statuses: ["passed", "failed"], lastDurationMs: null, flaky: true }]]);
  expect(summarizeCases(rows, stats, [1])).toEqual({ total: 5, passed: 2, failed: 2, running: 1, never: 1, flaky: 1 });
  expect(ids(rows.filter((r) => matchesChip(r, "failed", stats, [1])))).toEqual([2, 3]);
  expect(ids(rows.filter((r) => matchesChip(r, "never", stats, [1])))).toEqual([4]);
  expect(ids(rows.filter((r) => matchesChip(r, "flaky", stats, [1])))).toEqual([5]);
});

it("buildFolderTree / folderAndDescendantIds / allTags", () => {
  const folders = [folder(2, 1, "B"), folder(1, 0, "A"), folder(3, 0, "C"), folder(4, 1, "A2"), folder(5, 99, "孤儿")];
  const tree = buildFolderTree(folders);
  expect(tree.map((n) => n.folder.id)).toEqual([1, 3]);           // 根按名称排序；父目录不存在的目录当根处理
  expect(tree[0]!.children.map((n) => n.folder.id)).toEqual([4, 2]);
  expect(folderAndDescendantIds(folders, 1)).toEqual([1, 2, 4]);   // 含自身
  expect(allTags([row(1, null, { tagsJson: '["b","a"]' }), row(2, null, { tagsJson: '["a"," c "]' })])).toEqual(["a", "b", "c"]);
});
```

- [ ] **Step 2: 写组件的失败测试**（`status-parts.test.tsx` 与 `confirm-dialog.test.tsx` 都是 jsdom 测试，`import "../../src-react/i18n"` 用真实 zh-CN 资源照文案断言；Radix 需要的 `hasPointerCapture` / `scrollIntoView` 交互桩照 `tests/uitest/create-case-dialog.test.tsx:31-43`）

```ts
it("StatusPill：七种状态的文案与配色", () => {
  for (const status of ["passed", "failed", "error", "running", "never", "skipped", "flaky"] as const) {
    const { container } = render(<StatusPill status={status} />);
    pillByStatus[status] = container.firstElementChild as HTMLElement;
  }
  expect(pillByStatus.passed!.className).toContain("emerald");
  expect(pillByStatus.failed!.className).toContain("destructive");
  expect(pillByStatus.error!.className).toContain("destructive");
  expect(pillByStatus.running!.querySelector("svg")).not.toBeNull();
  expect(pillByStatus.never!.className).toContain("bg-secondary");
  expect(pillByStatus.flaky!.className).toContain("amber");
  // 文案：通过 / 失败 / 异常 / 运行中 / 未运行 / 已跳过 / 不稳定
});

it("LastRunsBar：十个格子，左旧右新，通过绿、失败红、异常红、没有灰；aria-label 汇总", () => {
  render(<LastRunsBar statuses={["passed", "failed", "error"]} />);
  const cells = screen.getAllByTestId("last-runs-cell");
  expect(cells).toHaveLength(10);
  expect(cells[0]!.className).toContain("bg-secondary");   // 最旧七格是空的
  expect(cells[7]!.className).toContain("emerald");
  expect(cells[8]!.className).toContain("destructive");    // 最新的「异常」在最右
  expect(cells[9]!.className).toContain("destructive");
  expect(screen.getByRole("img")).toHaveAttribute("aria-label", "近 3 次：1 次通过，1 次失败");
});

it("StatChips：点一项回调它的 key；点已点亮的回调 null", () => {
  const onChange = vi.fn();
  render(<StatChips chips={[{ key: "all", label: "全部", count: 3 }, { key: "failed", label: "失败", count: 1 }]} active="failed" onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: /全部/ }));
  expect(onChange).toHaveBeenLastCalledWith("all");
  fireEvent.click(screen.getByRole("button", { name: /失败/ }));
  expect(onChange).toHaveBeenLastCalledWith(null);
});
```

`confirm-dialog.test.tsx`（用一个探针组件调用 `useConfirm`，把 `confirm` 与 `dialog` 暴露给测试）：

```ts
it("点确定 resolve true，点取消 resolve false；destructive 时确定按钮是红色；文案缺省为「确定」「取消」", async () => {
  render(<Probe />);
  act(() => { void exposed.confirm({ title: "删除用例", destructive: true }); });
  fireEvent.click(await screen.findByRole("button", { name: "取消" }));
  await waitFor(() => expect(resolved).toBe(false));
  act(() => { void exposed.confirm({ title: "删除用例", destructive: true }); });
  const confirmButton = await screen.findByRole("button", { name: "确定" });
  expect(confirmButton.className).toContain("bg-destructive");
  fireEvent.click(confirmButton);
  await waitFor(() => expect(resolved).toBe(true));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/uitest/case-table-lib.test.ts tests/uitest/status-parts.test.tsx tests/uitest/confirm-dialog.test.tsx`
Expected: FAIL（模块不存在）

- [ ] **Step 4: 加文案键**（两个语言文件同步；下面是 zh-CN。都是新的顶层键，与现有键不重名）

```json
"status": { "passed": "通过", "failed": "失败", "error": "异常", "running": "运行中", "never": "未运行", "skipped": "已跳过", "flaky": "不稳定" },
"chips": { "all": "全部", "passed": "通过", "failed": "失败", "running": "运行中", "never": "未运行", "flaky": "不稳定" },
"lastRuns": { "label": "近 10 次", "summary": "近 {{total}} 次：{{passed}} 次通过，{{failed}} 次失败" }
```

后面几个任务要用的既有键（已存在，不要重复添加）：`detail.leaveDirtyTitle` / `leaveDirtyBody` / `leaveConfirm`、`detail.deleteConfirmTitle` / `deleteConfirmBody`、`detail.deleteCase`、`detail.editCase`、`detail.back`、`list.deleteTitle` / `list.deleteBody`、`list.createButton`、`list.loadFailed`、`list.retry`、`list.refreshButton`、`list.actionFailed`、`list.toastRunDone`、`list.teamReadonlyBadge`、`tabs.cases` / `tabs.credentials` / `tabs.team` / `tabs.label`。

- [ ] **Step 5: 实现**

`uitest.api.ts`：类型与方法按 Interfaces 加。`case-table.ts`：纯函数；排序时空值恒排最后，升序时也如此（翻转非空部分的顺序）；「未分组」的判定是 `folderId == null` 或者 `folderId` 不在目录列表里。`StatusPill`：`running` 带一个 `animate-spin` 的 `Loader2`；通过用 `bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300`（`RunStatusBadge.tsx:16` 的现成写法），失败和异常用 `variant="destructive"`，不稳定用 amber（`bg-amber-100 text-amber-700`），其余 `variant="secondary"`。`LastRunsBar`：十个小方块，`statuses` 右对齐填充（最新的在最右），每个方块 `data-testid="last-runs-cell"`，容器 `role="img"`。`useConfirm`：`useState` 存待决的选项和它的 `resolve`，返回的 `dialog` 是一个 `<ConfirmDialog>`（基于现有的 alert-dialog 基件），确定或关闭后 resolve；前一个还没答复就又来一个时，先把前一个按「取消」结掉。

- [ ] **Step 6: 跑测试与类型检查**

Run: `npx vitest run tests/uitest/case-table-lib.test.ts tests/uitest/status-parts.test.tsx tests/uitest/confirm-dialog.test.tsx && npm run typecheck`
Expected: PASS；类型检查无错误。`src-react/` 里若有手工构造 `UitestCaseRow` / `UitestRunRow` 的地方因缺字段报错，就地补字段；`tests/ai/automation-uitest-form.test.tsx:141-158` 的 `caseRowFixture` 也补上五个字段（测试不在类型检查门内，要手工改）。

- [ ] **Step 7: Commit**

```bash
git add src-react/domains/ai/uitest/api/uitest.api.ts src-react/domains/ai/uitest/lib/case-table.ts src-react/domains/ai/uitest/components/status-pill.tsx src-react/domains/ai/uitest/components/last-runs-bar.tsx src-react/domains/ai/uitest/components/stat-chips.tsx src-react/domains/ai/uitest/components/confirm-dialog.tsx src-react/domains/ai/uitest/components/empty-state.tsx src-react/i18n/locales tests/uitest/case-table-lib.test.ts tests/uitest/status-parts.test.tsx tests/uitest/confirm-dialog.test.tsx tests/ai/automation-uitest-form.test.tsx
git commit -m "feat(uitest): DR 批1 Task 9——渲染层接口与新类型、表格纯函数库、状态徽标与确认框"
```

---

### Task 10: 模块壳与路由

规格：DR1、DR2、DR3（批 1 的根路径重定向到 `/cases`）、DR4、DR6（全局侧栏入口指模块根，不改）、DR7、DR8。用例详情路由 `uitest/case/:id` 本批**不**挂到壳下：旧 `CaseDetailView` 自己调 `usePageHeader` 注册返回按钮和标题，两处注册会互相覆盖。等批 3 重建详情页时再并进去（DR1 里「`/case/:id` 高亮用例」届时生效）。

**Files:**
- Modify: `src-react/routes/index.tsx:59-64`（懒加载声明）、`:268-284`（路由）
- Modify: `src-react/domains/ai/uitest/views/UitestView.tsx`（重写）
- Create: `src-react/domains/ai/uitest/views/CredentialsView.tsx`、`TeamView.tsx`
- Modify: `src-react/domains/ai/automation/components/UitestTargetFields.tsx:152`
- Test: `tests/uitest/uitest-view.test.tsx`（新建）

**Interfaces:**
- Produces: 路由 `uitest`（壳，渲染 `<Outlet />`）下的 `index`（`<Navigate to="cases" replace />`）、`cases`、`credentials`、`team`；`uitest/case/:id` 仍是与 `uitest` 平级的路由
- Produces: `UitestView` 默认导出，不接收属性，也不再 import 三个面板；`CaseListView` 的 `onOpenInTeam` 属性此后不再有人传（Task 13 去掉）
- Consumes: `TeamLibraryPanel` 的 `focusCaseId?: string | null; onFocusConsumed?: () => void`

- [ ] **Step 1: 写失败的测试**（`tests/uitest/uitest-view.test.tsx`；`TeamLibraryPanel` 用 `vi.mock` 换成带 `data-testid="team-stub"`、`data-focus`、内部一个 `data-testid="consume-focus"` 按钮的桩；`useNavigate` 的替身写法：`vi.mock("react-router-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-router-dom")>()), useNavigate: () => mockNavigate }))`；每个用例前 `usePageHeaderStore.getState().setPageHeader(null)`）

```tsx
it("顶栏注册三个分段标签，都是链接；当前路径的标签为选中态；子页经 Outlet 渲染", () => {
  render(
    <MemoryRouter initialEntries={["/module/ai/uitest/credentials"]}>
      <Routes>
        <Route path="/module/ai/uitest" element={<UitestView />}>
          <Route path="credentials" element={<div data-testid="credentials-stub" />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByTestId("credentials-stub")).toBeTruthy();
  const title = usePageHeaderStore.getState().slot?.title;
  const header = render(<MemoryRouter initialEntries={["/module/ai/uitest/credentials"]}>{title}</MemoryRouter>);
  const tabs = within(header.container).getAllByRole("tab");
  expect(tabs.map((a) => a.getAttribute("href"))).toEqual([
    "/module/ai/uitest/cases", "/module/ai/uitest/credentials", "/module/ai/uitest/team",
  ]);
  expect(tabs.map((a) => a.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
});

it("TeamView：URL 带 focus 时把它交给团队面板，消费后清掉这个参数", () => {
  render(
    <MemoryRouter initialEntries={["/module/ai/uitest/team?focus=cc-9"]}>
      <Routes>
        <Route path="/module/ai/uitest/team" element={<TeamView />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByTestId("team-stub").getAttribute("data-focus")).toBe("cc-9");
  fireEvent.click(screen.getByTestId("consume-focus"));
  expect(mockNavigate).toHaveBeenCalledWith("/module/ai/uitest/team", { replace: true });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/uitest-view.test.tsx`
Expected: FAIL（`TeamView` 不存在）

- [ ] **Step 3: 实现**

`routes/index.tsx`：`Navigate`、`Outlet` 已经 import 了。加三个懒加载声明（照 `UitestView` 那两行的写法）：`CaseListView`、`CredentialsView`、`TeamView`。路由改成：

```tsx
{
  path: "uitest",
  element: (<LazyWrapper><UitestView /></LazyWrapper>),
  children: [
    { index: true, element: <Navigate to="cases" replace /> },
    { path: "cases", element: (<LazyWrapper><CaseListView /></LazyWrapper>) },
    { path: "credentials", element: (<LazyWrapper><CredentialsView /></LazyWrapper>) },
    { path: "team", element: (<LazyWrapper><TeamView /></LazyWrapper>) },
  ],
},
{
  // 用例详情（批 3 重建时并入壳下——届时 DR1 的「/case/:id 高亮用例」生效）
  path: "uitest/case/:id",
  element: (<LazyWrapper><CaseDetailView /></LazyWrapper>),
},
```

`UitestView.tsx`：用 `useLocation` 判断当前标签（路径以 `/module/ai/uitest/cases` 开头为 `cases`，`/credentials`、`/team` 同理）；`usePageHeader({ title: <分段标签组 /> })`，标签是 `<Link role="tab" aria-selected … to="cases">`（相对路径），文案沿用 `uitest:tabs.*`，样式照 `AutomationView.tsx:74-91` 的分段控件；组件只返回 `<Outlet />`。

`CredentialsView.tsx`：默认导出一个只渲染 `<CredentialPanel />` 的组件（视觉统一在批 4）。

`TeamView.tsx`：

```tsx
export default function TeamView() {
  const [params, setParams] = useSearchParams();
  return (
    <TeamLibraryPanel
      focusCaseId={params.get("focus")}
      onFocusConsumed={() => { params.delete("focus"); setParams(params, { replace: true }); }}
    />
  );
}
```

`UitestTargetFields.tsx:152`：`navigate("/module/ai/uitest/cases")`。全局侧栏 `GlobalSidebar.tsx:87` 指向模块根，不用改（根会重定向）。

- [ ] **Step 4: 跑测试**

Run: `npx vitest run tests/uitest/uitest-view.test.tsx tests/ai/automation-uitest-form.test.tsx tests/ai/automation-uitest-detail.test.tsx`
Expected: PASS（后两个文件若钉着旧的跳转地址，按新地址改）

- [ ] **Step 5: Commit**

```bash
git add src-react/routes/index.tsx src-react/domains/ai/uitest/views/UitestView.tsx src-react/domains/ai/uitest/views/CredentialsView.tsx src-react/domains/ai/uitest/views/TeamView.tsx src-react/domains/ai/automation/components/UitestTargetFields.tsx tests/uitest/uitest-view.test.tsx
git commit -m "feat(uitest): DR 批1 Task 10——模块壳改嵌套路由：顶栏分段标签，根路径落到用例页"
```

---

### Task 11: 目录树与目录管理

规格：DR10、DR11、DR12、DR13。

**Files:**
- Create: `src-react/domains/ai/uitest/components/case-table/folder-tree.tsx`、`folder-form-dialog.tsx`
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: `tests/uitest/folder-tree.test.tsx`（新建）

**Interfaces:**
- Produces:
  - `FolderTree({ workspaceId, folders, cases, selected, onSelect, collapsed, onCollapsedChange }: { workspaceId: number; folders: UitestFolderRow[]; cases: UitestCaseRow[]; selected: FolderScope; onSelect: (scope: FolderScope) => void; collapsed: boolean; onCollapsedChange: (collapsed: boolean) => void })`
  - `useFolderTreeCollapsed(): [boolean, (next: boolean) => void]`（同文件导出；存 `localStorage` 键 `uitest-folder-tree-collapsed`；没有存值且窗口宽度不大于 1100px 时缺省为收起）
  - `FolderFormDialog({ open, onOpenChange, title, initialName, onSubmit }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; initialName: string; onSubmit: (name: string) => Promise<void> })`
- Consumes: `buildFolderTree`、`folderAndDescendantIds`、`FolderScope`（Task 9）；`UitestApi.folderCreate / folderRename / folderDelete`（Task 9）；`useConfirm`（Task 9）；`mapIpcError`（`@/domains/ai/chat/lib/error-message`，旧用例页就是这么引的）

- [ ] **Step 1: 写失败的测试**（`UitestApi` 整体 `vi.mock`、`sonner` 替身，写法照 `tests/uitest/case-list-central.test.tsx:51-95`。用真实的 `QueryClient`，测试里对它 `vi.spyOn(queryClient, "invalidateQueries")` 来断言失效的键。目录行夹具 `folder(id, parentId, name)` 的日期字段给 ISO 字符串）

```ts
it("渲染：全部用例、未分组、两层目录（子目录缩进），行尾是直接放在该目录下的用例数", () => {
  renderTree({ folders: [folder(1, 0, "登录"), folder(2, 1, "扫码")], cases: [row(1, 1), row(2, 2), row(3, null)] });
  expect(screen.getByText("全部用例")).toBeTruthy();
  expect(screen.getByText("未分组")).toBeTruthy();
  expect(screen.getByText("登录").closest("[data-depth='0']")).toBeTruthy();
  expect(screen.getByText("扫码").closest("[data-depth='1']")).toBeTruthy();
  expect(screen.getByTestId("folder-count-1")!.textContent).toBe("1");
  expect(screen.getByTestId("folder-count-2")!.textContent).toBe("1");
});

it("选中目录含子目录：点击「登录」后 onSelect(1)；点「未分组」后 onSelect('none')", () => {
  const onSelect = vi.fn();
  renderTree({ onSelect });
  fireEvent.click(screen.getByText("登录"));
  fireEvent.click(screen.getByText("未分组"));
  expect(onSelect.mock.calls).toEqual([[1], ["none"]]);
});

it("新建目录：提交后调 folderCreate({ workspaceId: 7, parentId: 0, name: '支付' }) 并失效 folders 查询；对话框关闭、出成功提示", async () => {
  vi.mocked(UitestApi.folderCreate).mockResolvedValue(folder(9, 0, "支付"));
  fireEvent.click(screen.getByRole("button", { name: "新建目录" }));
  fireEvent.change(await screen.findByLabelText("目录名称"), { target: { value: "支付" } });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(UitestApi.folderCreate).toHaveBeenCalledWith({ workspaceId: 7, parentId: 0, name: "支付" }));
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["uitest", "folders", 7] });
  expect(toast.success).toHaveBeenCalledWith("目录已创建");
});

it("重命名与新建子目录", async () => {
  vi.mocked(UitestApi.folderRename).mockResolvedValue(folder(1, 0, "登录流程"));
  fireEvent.click(within(screen.getByTestId("folder-row-1")).getByRole("button", { name: "重命名" }));
  fireEvent.change(await screen.findByLabelText("目录名称"), { target: { value: "登录流程" } });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(UitestApi.folderRename).toHaveBeenCalledWith(1, "登录流程"));
  fireEvent.click(within(screen.getByTestId("folder-row-1")).getByRole("button", { name: "新建子目录" }));
  fireEvent.change(await screen.findByLabelText("目录名称"), { target: { value: "扫码" } });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(UitestApi.folderCreate).toHaveBeenCalledWith({ workspaceId: 7, parentId: 1, name: "扫码" }));
});

it("删除目录：确认框写明用例与子目录的去向；确认后调 folderDelete 并失效 folders 与 cases", async () => {
  vi.mocked(UitestApi.folderDelete).mockResolvedValue({ movedCases: 1, movedFolders: 1 });
  renderTree({ folders: [folder(1, 0, "登录"), folder(2, 1, "扫码")], cases: [row(1, 1), row(2, 2)] });
  fireEvent.click(within(screen.getByTestId("folder-row-1")).getByRole("button", { name: "删除" }));
  expect((await screen.findByRole("alertdialog")).textContent).toContain("目录「登录」下 1 个用例将移到「未分组」，1 个子目录将上移一级");
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(UitestApi.folderDelete).toHaveBeenCalledWith(1));
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["uitest", "folders", 7] });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["uitest", "cases", 7] });
});

it("主进程报错（如重名）：原样 toast，不关对话框", async () => {
  vi.mocked(UitestApi.folderCreate).mockRejectedValue(new Error("同一目录下已有同名目录"));
  fireEvent.click(screen.getByRole("button", { name: "新建目录" }));
  fireEvent.change(await screen.findByLabelText("目录名称"), { target: { value: "支付" } });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("同一目录下已有同名目录"));
  expect(screen.getByRole("dialog")).toBeTruthy();
});

it("收起与展开：点击切换；窄窗口且没存过状态时缺省收起", () => {
  window.matchMedia = ((query: string) => ({ matches: query.includes("1100"), addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  localStorage.removeItem("uitest-folder-tree-collapsed");
  renderTree({});
  expect(screen.queryByText("全部用例")).toBeNull();          // 收起态只剩一个展开按钮
  fireEvent.click(screen.getByRole("button", { name: "展开目录" }));
  expect(screen.getByText("全部用例")).toBeTruthy();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/folder-tree.test.tsx`
Expected: FAIL

- [ ] **Step 3: 加文案键**（zh-CN；`folder.*`、`priority.*`、`table.*`、`rowMenu.*`、`list.noMatch` 一次加齐，Task 12–14 直接用）

```json
"folder": {
  "all": "全部用例", "ungrouped": "未分组", "newButton": "新建目录", "newChild": "新建子目录", "rename": "重命名", "delete": "删除",
  "createTitle": "新建目录", "renameTitle": "重命名目录", "nameLabel": "目录名称", "namePlaceholder": "如：登录流程",
  "deleteTitle": "删除目录",
  "deleteBody": "目录「{{name}}」下 {{cases}} 个用例将移到「未分组」，{{folders}} 个子目录将上移一级",
  "toastCreated": "目录已创建", "toastRenamed": "目录已重命名", "toastDeleted": "目录已删除",
  "moveTo": "移动到…", "moveToTitle": "移动 {{count}} 个用例到", "toastMoved": "已移动 {{count}} 个用例",
  "collapse": "收起目录", "expand": "展开目录"
},
"priority": { "label": "优先级", "none": "未设置", "p0": "P0", "p1": "P1", "p2": "P2", "p3": "P3" },
"table": {
  "columnCase": "用例", "columnFolder": "目录", "columnPriority": "优先级", "columnSteps": "步骤", "columnLastResult": "最近结果",
  "columnLastRuns": "近 10 次", "columnDuration": "耗时", "columnLastRunAt": "最近运行", "rowMenu": "更多操作",
  "stepsCount": "{{count}} 步", "disabledBadge": "已停用", "searchPlaceholder": "搜索名称、入口地址、标签、描述",
  "filterPriority": "优先级", "filterTags": "标签", "filterOther": "其它", "onlyTeam": "仅团队只读", "onlyPrivate": "仅私有", "clearFilters": "清除筛选",
  "count": "共 {{count}} 条", "selectAll": "全选", "loading": "正在加载用例…", "newMenu": "新建用例", "blankCase": "空白用例", "duplicateCase": "复制用例…"
},
"rowMenu": { "open": "打开", "run": "运行", "duplicate": "复制一份", "delete": "删除用例", "enable": "启用", "disable": "停用" }
```

`list` 里加 `"noMatch": "没有符合条件的用例"`。

- [ ] **Step 4: 实现**

`folder-tree.tsx`：顶部两个固定项（全部用例、未分组，行尾也带计数），下面是 `buildFolderTree` 的结果（每行带 `data-depth`、`data-testid="folder-row-<id>"`、`data-testid="folder-count-<id>"`）；行尾计数是 `cases` 里 `folderId` 等于该目录的数量；悬停显示「新建子目录 / 重命名 / 删除」三个行内按钮；底部「新建目录」。收起时只显示一个展开按钮。新建与重命名共用 `FolderFormDialog`，名称为空时确定按钮禁用。删除走 `useConfirm`（`title` 用 `folder.deleteTitle`，`description` 用 `folder.deleteBody`，红色确定按钮），确认后调 `folderDelete`，再失效 `["uitest","folders",workspaceId]` 与 `["uitest","cases",workspaceId]`。所有失败 `toast.error(mapIpcError(e))`。

- [ ] **Step 5: 跑测试**

Run: `npx vitest run tests/uitest/folder-tree.test.tsx`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src-react/domains/ai/uitest/components/case-table/folder-tree.tsx src-react/domains/ai/uitest/components/case-table/folder-form-dialog.tsx src-react/i18n/locales tests/uitest/folder-tree.test.tsx
git commit -m "feat(uitest): DR 批1 Task 11——目录树：嵌套显示、新建、重命名、删除"
```

---

### Task 12: 新建与复制对话框

规格：DR24、DR25、DR26。新建后跳到详情页并带 `?edit=1`（详情页接这个参数在 Task 15）。

**Files:**
- Create: `src-react/domains/ai/uitest/components/case-table/create-case-dialog.tsx`、`duplicate-case-dialog.tsx`
- Modify: `src-react/i18n/locales/zh-CN/uitest.json`、`src-react/i18n/locales/en-US/uitest.json`
- Test: `tests/uitest/create-case-dialog.test.tsx`（重写）、`tests/uitest/duplicate-case-dialog.test.tsx`（新建）

（旧的 `components/CreateCaseDialog.tsx` 本任务先不删——它唯一的引用者是旧用例页，Task 13 替换旧用例页时一起删。）

**Interfaces:**
- Produces:
  - `CreateCaseDialog({ open, onOpenChange, workspaceId, defaultFolderId }: { open: boolean; onOpenChange: (open: boolean) => void; workspaceId: number; defaultFolderId: number | null })`
  - `DuplicateCaseDialog({ open, onOpenChange, source, cases, workspaceId }: { open: boolean; onOpenChange: (open: boolean) => void; source: UitestCaseRow | null; cases: UitestCaseRow[]; workspaceId: number })`
  - 两个对话框内部的「目录」「优先级」下拉各是一个本地小组件：`FolderSelect({ value, onChange, folders, allowUngrouped })` 与 `PrioritySelect({ value, onChange })`，同文件 `case-table/selects.tsx` 导出——Task 15 的旧详情页也用它们
- Consumes: `UitestApi.caseCreate / caseDuplicate / folderList`、`UitestPriority`（Task 9）

- [ ] **Step 1: 写失败的测试**

`create-case-dialog.test.tsx` 整体重写（`MemoryRouter`；`useNavigate` 用 Task 10 里那个部分替身写法换成 `navigateMock`；真实 `QueryClient` 加 `vi.spyOn(…, "invalidateQueries")`）：

```ts
it("表单：名称、目录、优先级、入口地址、描述、标签；没有步骤 JSON 输入框", () => {
  renderDialog();
  expect(screen.queryByText("步骤 JSON")).toBeNull();
  expect(screen.getByLabelText("名称")).toBeTruthy();
  expect(screen.getByLabelText("目录")).toBeTruthy();
  expect(screen.getByLabelText("优先级")).toBeTruthy();
  expect(screen.getByLabelText("入口地址")).toBeTruthy();
  expect(screen.getByLabelText("描述")).toBeTruthy();
  expect(screen.getByLabelText("标签")).toBeTruthy();
});

it("名称必填；目录缺省取 defaultFolderId；空的可选字段不传键", async () => {
  vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
  renderDialog({ defaultFolderId: 4 });
  expect(screen.getByRole("button", { name: "确定" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "支付回调" } });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1));
  expect(vi.mocked(UitestApi.caseCreate).mock.calls[0]![0]).toEqual({ workspaceId: 7, name: "支付回调", folderId: 4 });
});

it("创建成功后跳到 /module/ai/uitest/case/9?edit=1 并失效用例列表", async () => {
  vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
  renderDialog();
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "支付回调" } });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/case/9?edit=1"));
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["uitest", "cases"] });
});

it("创建失败：toast 原因，对话框不关", async () => {
  vi.mocked(UitestApi.caseCreate).mockRejectedValue(new Error("名称已存在"));
  renderDialog();
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "支付回调" } });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("名称已存在"));
  expect(screen.getByRole("dialog")).toBeTruthy();
});
```

（表单各输入的现有文案键沿用 `create.*`；`createdRow()`、`renderDialog()` 是测试里的本地夹具。）

`duplicate-case-dialog.test.tsx`：

```ts
it("名称缺省「原名 (副本)」，目录缺省源用例的目录；确认后调 caseDuplicate(id, { name, folderId }) 并出成功提示", async () => {
  vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
  renderDialog({ source: caseRow({ id: 1, name: "登录冒烟", folderId: 4 }) });
  expect((await screen.findByDisplayValue("登录冒烟 (副本)") as HTMLInputElement).value).toBe("登录冒烟 (副本)");
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(1, { name: "登录冒烟 (副本)", folderId: 4 }));
  expect(toast.success).toHaveBeenCalledWith("用例已复制");
});

it("团队只读行也能复制——源用例下拉里列得出它，产物是私有行", async () => {
  vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
  renderDialog({ source: caseRow({ id: 2, name: "团队用例", centralId: "cc-9", folderId: null }) });
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(2, { name: "团队用例 (副本)" }));
  // 源用例下拉里两行都在
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/create-case-dialog.test.tsx tests/uitest/duplicate-case-dialog.test.tsx`
Expected: FAIL（新对话框不存在；旧 `create-case-dialog.test.tsx` 的 4 条已被重写）

- [ ] **Step 3: 改文案键**（zh-CN）

`create.*`：删掉 `steps`、`stepsPlaceholder`、`stepsInvalid`；加 `"folder": "目录"`、`"priority": "优先级"`；其余（`title`、`name`、`namePlaceholder`、`baseUrl`、`baseUrlPlaceholder`、`description`、`tags`、`created`）保留。新增顶层键：

```json
"duplicate": { "title": "复制用例", "source": "源用例", "name": "新用例名称", "folder": "目录", "toastCreated": "用例已复制" }
```

- [ ] **Step 4: 实现**

`case-table/selects.tsx`：`FolderSelect`（选项：`allowUngrouped` 时的「未分组」+ 按 `buildFolderTree` 层序带缩进的目录）与 `PrioritySelect`（「未设置」+ P0–P3），都基于现有的 select 基件。

`create-case-dialog.tsx`：字段与校验沿用旧 `CreateCaseDialog` 的做法（空字段不传键、标签逗号分隔去空）；目录下拉的初值是 `defaultFolderId`（没有就「未分组」）。目录列表用 `useQuery(["uitest","folders",workspaceId], …)` 取。提交成功后 `invalidateQueries({ queryKey: ["uitest","cases"] })`，再 `navigate(\`/module/ai/uitest/case/${row.id}?edit=1\`)`。

`duplicate-case-dialog.tsx`：源用例下拉（`cases` 全部行，含团队只读行）、名称输入框（初值「`${source.name} (副本)`」，可改）、目录下拉（初值取源用例的目录）。

- [ ] **Step 5: 跑测试**

Run: `npx vitest run tests/uitest/create-case-dialog.test.tsx tests/uitest/duplicate-case-dialog.test.tsx`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src-react/domains/ai/uitest/components/case-table/create-case-dialog.tsx src-react/domains/ai/uitest/components/case-table/duplicate-case-dialog.tsx src-react/domains/ai/uitest/components/case-table/selects.tsx src-react/i18n/locales tests/uitest/create-case-dialog.test.tsx tests/uitest/duplicate-case-dialog.test.tsx
git commit -m "feat(uitest): DR 批1 Task 12——新建用例对话框（不填步骤 JSON）与复制用例对话框"
```

---

### Task 13: 新用例页——目录、统计、筛选、排序、表格与行菜单

规格：DR14–DR21、DR24、DR27、DR28、DR71（本批起不再写 `uitest.store`；store 文件本身批 3 整个删除，这里不动它）。

**Files:**
- Delete: `src-react/domains/ai/uitest/views/CaseListView.tsx`、`src-react/domains/ai/uitest/components/CreateCaseDialog.tsx`
- Create: `src-react/domains/ai/uitest/views/CaseListView.tsx`、`hooks/use-row-selection.ts`、`hooks/use-case-table.ts`、`components/case-table/case-toolbar.tsx`、`case-table.tsx`、`case-row-menu.tsx`、`publish-carry-dialog.tsx`、`move-to-dialog.tsx`
- Modify: `src-react/domains/ai/uitest/api/uitest.api.ts`（删 `flakeSummary`、`UitestFlakeSummaryRow`、`FlakeSummary` 再导出——`components/FlakeBadge.tsx` 自己引 core 的类型，不受影响）
- Modify: `src-react/i18n/locales/{zh-CN,en-US}/uitest.json`
- Test: `tests/uitest/case-list.test.tsx`（重写）、`tests/uitest/case-list-central.test.tsx`（重写）

**Interfaces:**
- Produces:
  - `useRowSelection(): { selected: number[]; isSelected: (id: number) => boolean; toggle: (id: number) => void; toggleAll: (ids: number[]) => void; setSelected: (ids: number[]) => void; clear: () => void }`
  - `useCaseTable({ workspaceId }: { workspaceId: number | undefined })` 返回 `{ cases, folders, stats, runningCaseIds, statsById, loading, error, refetch, scope, setScope, filter, setFilter, chip, setChip, sort, toggleSort, rows, summary, selection }`——`statsById` 是 `ReadonlyMap<number, UitestCaseRunStat>`；`rows` 是经过目录范围、筛选、统计条、排序之后的行；`summary` 按目录范围内的全部行算（不受筛选和统计条影响）；`filter`、`scope`、`chip` 任一变化时自动 `selection.clear()`
  - `CaseRowMenu({ row, onDuplicate, children })`、`MoveToDialog({ open, onOpenChange, workspaceId, folders, caseIds })`
- Consumes: Task 9–12 的全部产物

- [ ] **Step 1: 重写 `case-list.test.tsx`**

替身与夹具照 `tests/uitest/case-list-central.test.tsx:51-130` 的写法，`UitestApi` 的替身对象补上新方法（`folderList`、`caseRunStats`、`caseSetFolder`、`caseSetPriority`、`caseDuplicate`、`runMany`、`runManyCancel`），`caseRow` 夹具补五个新字段；`useNavigate` 用部分替身换成 `navigateMock`。

先把旧文件里的行为逐条搬到新交互上：

| 旧行为 | 新交互 |
|---|---|
| 行渲染名称与标签 | 表格里名称格（第二行是标签徽标） |
| 最近结果徽标：通过绿、失败红、未运行灰 | 「最近结果」格里的 `StatusPill` |
| 每行一个「运行」按钮，调用 `runCase(id, { observe: false })` | 行尾悬停的「运行」（`aria-label="运行"`），调用形状不变 |
| 行内启停开关 | 「⋯」菜单里的停用 / 启用 → `caseUpdate(id, { enabled })` |
| 删除 | 菜单「删除用例」→ `ConfirmDialog`（`list.deleteTitle` / `list.deleteBody`）→ `caseDelete(id)` → 提示「用例已删除」 |
| 空态有「刷新」，点击重拉 | 新空态（DR27）里保留「刷新」 |
| 加载失败 | 「用例加载失败：…」加「重试」 |

再加新的：

```ts
it("加载中：出加载文案，不出空态", async () => { /* caseList 悬而未决时两条 expect */ });

it("统计条：全部 3 / 通过 1 / 失败 1 / 未运行 1；运行中为 0 时不显示这一格", async () => {
  // caseRunStats 桩：stats 对 1 → ["passed"]，2 → ["failed"]；runningCaseIds: []
  expect(screen.getByTestId("chip-all").textContent).toBe("全部 3");
  expect(screen.getByTestId("chip-passed").textContent).toBe("通过 1");
  expect(screen.getByTestId("chip-failed").textContent).toBe("失败 1");
  expect(screen.getByTestId("chip-never").textContent).toBe("未运行 1");
  expect(screen.queryByTestId("chip-running")).toBeNull();
});

it("有正在运行的用例：统计条出现「运行中 1」，那一行在最近结果旁转圈，最近结果仍是上一次的结果", async () => {
  // runningCaseIds: [1]；用例 1 的 lastRunStatus 是 "failed"
  expect(screen.getByTestId("chip-running").textContent).toBe("运行中 1");
  const resultCell = screen.getByTestId("last-result-1");
  expect(resultCell.textContent).toContain("失败");
  expect(resultCell.querySelector(".animate-spin")).not.toBeNull();
});

it("近 10 次：格子来自 caseRunStats 的 statuses，不再逐行查询运行历史", async () => {
  expect(UitestApi.runList).not.toHaveBeenCalled();
  expect(vi.mocked(UitestApi.caseRunStats)).toHaveBeenCalledWith(7);
  expect(screen.getAllByTestId("last-runs-cell")).toHaveLength(30);   // 3 行 × 10
});

it("搜索即过滤；筛选或搜索变化后清空已选", async () => { /* 勾两行 → 批量条在 → 输入搜索词 → 只剩匹配行、批量条消失 */ });

it("排序：点「名称」表头切换升降序，空值恒在最后", async () => { /* 三条 expect，含 aria-sort */ });

it("点统计条的「失败」只留失败的行，再点一次回到全部", async () => { /* 两条 expect */ });

it("点行进详情；团队只读行也能点进去", async () => {
  expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/case/1");
  expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/case/2");
});

it("目录树选中目录后只剩该目录及子目录下的用例", async () => { /* 一条 expect */ });

it("筛选无结果：「没有符合条件的用例」加「清除筛选」；点清除后恢复", async () => { /* 三条 expect */ });

it("空态：「还没有用例」、「新建用例」按钮、提示文案、指向 /module/ai/new 的「去新建任务」链接，外加「刷新」", async () => {
  expect(screen.getByText("还没有用例")).toBeTruthy();
  expect(screen.getByText("也可以在对话里让 AI 录制生成")).toBeTruthy();
  expect(screen.getByRole("button", { name: "新建用例" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "刷新" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "去新建任务" }).getAttribute("href")).toBe("/module/ai/new");
});
```

- [ ] **Step 2: 重写 `case-list-central.test.tsx`**

15 条行为的断言全部保留，触发改成：发布、同步、在团队区打开从行内按钮改成行尾「⋯」菜单项。打开菜单的写法（Radix 下拉菜单在 jsdom 里的先例见 `tests/ai/expert-sub-menu.test.tsx:64-68`）抽成测试里的本地助手：

```ts
function openRowMenu(rowId: number) {
  const trigger = within(screen.getByTestId(`case-row-${rowId}`)).getByRole("button", { name: "更多操作" });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
}
```

相应地改掉两条：

```ts
it("发布成功后菜单只剩只读项（DR18）", async () => {
  openRowMenu(1);
  for (const name of ["打开", "运行", "从团队同步", "在团队区打开", "移动到…", "优先级…"]) {
    expect(await screen.findByRole("menuitem", { name })).toBeTruthy();
  }
  for (const name of ["发布到团队", "复制一份", "停用", "启用", "删除用例"]) {
    expect(screen.queryByRole("menuitem", { name })).toBeNull();
  }
});

it("「在团队区打开」→ navigate('/module/ai/uitest/team?focus=cc-9')", async () => {
  openRowMenu(1);
  fireEvent.click(await screen.findByRole("menuitem", { name: "在团队区打开" }));
  expect(navigateMock).toHaveBeenCalledWith("/module/ai/uitest/team?focus=cc-9");
});
```

（按 DR18，团队只读行的菜单是：打开、运行、从团队同步、在团队区打开、移动到…、优先级…。）

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/uitest/case-list.test.tsx tests/uitest/case-list-central.test.tsx`
Expected: FAIL

- [ ] **Step 4: 实现 hooks**

`use-row-selection.ts`：`Set<number>` 状态加五个操作。

`use-case-table.ts`：四个查询并行——`["uitest","cases",workspaceId]`、`["uitest","folders",workspaceId]`、`["uitest","runStats",workspaceId]`、工作空间列表（照旧 `["workspaces"]` + `WorkspaceApi.list()` 取第一个）；`statsById` 由 `stats.stats` 建 `Map`；`rows = sortCases(filterCases(scopeCases(cases, …)).filter(统计条), sort, statsById)`；`summary = summarizeCases(scopeCases(cases, …), …)`；`filter`、`scope`、`chip` 任一变化时清空选择（`useEffect`，依赖这三个值的序列化键）。

- [ ] **Step 5: 实现组件**

`case-toolbar.tsx`：搜索框、三个筛选（优先级与标签是多选，用 `DropdownMenu` 加 `Checkbox`；「其它」是两个开关项）、「共 N 条」、右侧「新建用例 ▾」（空白用例 / 复制用例…）。

`case-table.tsx`：`<table>` 语义，行 `data-testid="case-row-<id>"`，「最近结果」格 `data-testid="last-result-<id>"`。列按 DR16；表头复选框全选当前过滤结果；可排序表头点击调 `toggleSort`，并带 `aria-sort`。名称格第二行是标签徽标与「团队只读」「不稳定」「已停用」徽标；已停用的行名称变灰。最近结果格：`StatusPill(row.lastRunStatus ?? "never")`，正在运行时旁边再加一个 `StatusPill status="running"`。近 10 次格是 `LastRunsBar`。行点击 `navigate` 到详情；行尾悬停出现「运行」（`runCase(row.id, { observe: false })`，跑完的提示沿用 `list.toastRunDone`）与「⋯」。批量条的位置留在表格上方（Task 14 填）。

`case-row-menu.tsx`：菜单项按 DR18（私有行：打开、运行、复制一份、移动到…、优先级…、停用或启用、发布到团队、删除用例）。发布相关的分流逻辑（预检、携带对话框、同步的三种提示）从旧 `CaseRow` **原样搬过来**，`PublishCarryDialog` 抽成独立文件，逻辑不改。「优先级…」是一个子菜单或一个小对话框，选「未设置 / P0–P3」后调 `caseSetPriority`。

`move-to-dialog.tsx`：目录列表加「未分组」，选中后调 `UitestApi.caseSetFolder`，成功 `toast.success(t("uitest:folder.toastMoved", { count: updated }))` 并失效 `["uitest","cases",workspaceId]`。

`CaseListView.tsx`：组合以上，外加加载态、错误态、空态（DR27，同时保留「刷新」）。不再 import、也不再写 `useUitestStore`。

- [ ] **Step 6: 跑测试**

Run: `npx vitest run tests/uitest/case-list.test.tsx tests/uitest/case-list-central.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/case-detail-export.test.tsx tests/uitest/create-case-dialog.test.tsx`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add -A src-react/domains/ai/uitest src-react/i18n/locales tests/uitest/case-list.test.tsx tests/uitest/case-list-central.test.tsx
git commit -m "feat(uitest): DR 批1 Task 13——新用例页：目录范围、统计条、搜索筛选排序、表格与行菜单"
```

---

### Task 14: 批量操作与批量运行进度

规格：DR21、DR22、DR23、DR69。

**Files:**
- Create: `src-react/domains/ai/uitest/store/batch-run.store.ts`、`components/case-table/batch-bar.tsx`、`batch-progress-bar.tsx`
- Modify: `src-react/domains/ai/uitest/views/CaseListView.tsx`
- Modify: `src-react/i18n/locales/{zh-CN,en-US}/uitest.json`
- Test: `tests/uitest/batch-run-store.test.ts`（新建）、`tests/uitest/case-list-batch.test.tsx`（新建）

**Interfaces:**
- Produces（`batch-run.store.ts`）:
  - `export interface BatchCounts { passed: number; failed: number; error: number; skipped: number }`、`export const EMPTY_BATCH_COUNTS: BatchCounts`
  - `export interface BatchResultSummary extends BatchCounts { total: number; cancelled: boolean }`
  - `export interface BatchProgressState { index: number; total: number; caseId?: number; phase: "started" | "finished"; stopping: boolean }`
  - `reduceBatchProgress(progress: BatchProgressState | null, counts: BatchCounts, event: UitestBatchProgress): { progress: BatchProgressState | null; counts: BatchCounts; summary: BatchResultSummary | null }`（纯函数）
  - `useBatchRunStore`（zustand）：状态 `{ progress: BatchProgressState | null; result: BatchResultSummary | null; counts: BatchCounts }`，action `onBatchProgress(event): BatchResultSummary | null`、`markStopping()`、`clearResult()`
  - 模块加载时订阅一次 `uitest:batchProgress`（`window.ipcRenderer` 不存在就跳过）；事件到达时调 `onBatchProgress`，返回了摘要就弹结果提示（`i18n.t` 取文案）
- Produces: `BatchBar({ count, hasTeamRows, onRun, onMove, onEnable, onDisable, onDelete, onClear })`（各按钮 `data-testid`：`batch-run`、`batch-move`、`batch-enable`、`batch-disable`、`batch-delete`、`batch-clear`）、`BatchProgressBar()`（容器 `data-testid="batch-progress"`）

- [ ] **Step 1: 写失败的测试**

`batch-run-store.test.ts`：

```ts
it("started 设当前用例；finished 累计状态计数；done 清进度并给出结果摘要（未跑完的记 skipped）", () => {
  const s1 = reduceBatchProgress(null, EMPTY_BATCH_COUNTS, { phase: "started", index: 1, total: 3, caseId: 10 });
  expect(s1).toEqual({ progress: { index: 1, total: 3, caseId: 10, phase: "started", stopping: false }, counts: EMPTY_BATCH_COUNTS, summary: null });
  const s2 = reduceBatchProgress(s1.progress, s1.counts, { phase: "finished", index: 1, total: 3, caseId: 10, status: "passed" });
  expect(s2.counts).toEqual({ passed: 1, failed: 0, error: 0, skipped: 0 });
  const s3 = reduceBatchProgress(s2.progress, s2.counts, { phase: "finished", index: 2, total: 3, caseId: 11, status: "error" });
  const s4 = reduceBatchProgress(s3.progress, s3.counts, { phase: "done", index: 3, total: 3, cancelled: true });
  expect(s4).toEqual({
    progress: null,
    counts: { passed: 1, failed: 0, error: 1, skipped: 0 },
    summary: { total: 3, passed: 1, failed: 0, error: 1, skipped: 1, cancelled: true },
  });
});

it("一批结束后再来 index=1 的 started：计数从头算", () => {
  useBatchRunStore.setState({ progress: null, result: null, counts: { passed: 5, failed: 5, error: 0, skipped: 0 } });
  useBatchRunStore.getState().onBatchProgress({ phase: "started", index: 1, total: 1, caseId: 1 });
  expect(useBatchRunStore.getState().counts).toEqual(EMPTY_BATCH_COUNTS);
});

it("markStopping 只改标志；clearResult 清结果摘要", () => { /* 三条 expect */ });
```

`case-list-batch.test.tsx`（夹具与替身照 Task 13 重写后的 `case-list.test.tsx`，三行，其中一行是团队只读）：

```ts
it("勾选两行 → 批量条「已选 2 项」；取消选择后消失", async () => { /* 三条 expect */ });

it("批量运行：调 runMany([1, 2])；进度条显示「1 / 2：登录冒烟」；停止调 runManyCancel 并显示「正在停止…」", async () => {
  fireEvent.click(screen.getByTestId("batch-run"));
  expect(UitestApi.runMany).toHaveBeenCalledWith([1, 2]);
  act(() => useBatchRunStore.getState().onBatchProgress({ phase: "started", index: 1, total: 2, caseId: 1 }));
  expect(screen.getByTestId("batch-progress").textContent).toContain("1 / 2：登录冒烟");
  fireEvent.click(screen.getByRole("button", { name: "停止" }));
  expect(UitestApi.runManyCancel).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "正在停止…" })).toBeTruthy();
});

it("启用、停用、删除：团队只读行被跳过并提示「已跳过 1 个团队只读用例」", async () => {
  vi.mocked(UitestApi.caseSetEnabled).mockResolvedValue({ updated: 2, skipped: 1 });
  fireEvent.click(screen.getByTestId("batch-disable"));
  await waitFor(() => expect(toast.info).toHaveBeenCalledWith("已跳过 1 个团队只读用例"));
  // 删除：先出确认框（batch.deleteTitle / deleteBody），确认后只对两行私有用例各调一次 caseDelete，并出同样的跳过提示
});

it("移动与优先级：团队只读行照常生效，不出现跳过提示", async () => { /* 三条 expect，含 not.toHaveBeenCalled("…已跳过…") */ });

it("一次选中超过 500 行：批量条按钮全部禁用并写明上限，runMany 没被调", async () => {
  // 501 行夹具，点表头全选
  expect(screen.getByTestId("batch-run")).toBeDisabled();
  expect(screen.getByText("单次最多操作 500 个用例")).toBeTruthy();
});

it("已有批量在跑时再点运行：主进程报错，原样 toast", async () => {
  vi.mocked(UitestApi.runMany).mockRejectedValue(new Error("已有批量运行在进行中"));
  expect(toast.error).toHaveBeenCalledWith("已有批量运行在进行中");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/batch-run-store.test.ts tests/uitest/case-list-batch.test.tsx`
Expected: FAIL

- [ ] **Step 3: 加文案键**（zh-CN）

```json
"batch": {
  "selected": "已选 {{count}} 项", "run": "运行", "moveTo": "移动到…", "enable": "启用", "disable": "停用", "delete": "删除", "clear": "取消选择",
  "skippedTeam": "已跳过 {{count}} 个团队只读用例", "limit": "单次最多操作 500 个用例",
  "progress": "{{index}} / {{total}}：{{name}}", "stop": "停止", "stopping": "正在停止…",
  "result": "{{total}} 个用例运行完：{{passed}} 个通过、{{failed}} 个失败、{{error}} 个异常",
  "deleteTitle": "删除 {{count}} 个用例", "deleteBody": "确定删除这 {{count}} 个用例？它们的全部运行历史将一并删除",
  "toastDeleted": "已删除 {{count}} 个用例"
}
```

- [ ] **Step 4: 实现**

`batch-run.store.ts`：zustand store；`onBatchProgress` 用 `reduceBatchProgress` 算下一状态（`index === 1` 且 `phase === "started"` 时计数归零），返回摘要或 `null`；模块顶层订阅事件，拿到摘要就弹提示（有失败或异常用 `toast.error`，否则 `toast.success`）。

`batch-progress-bar.tsx`：读 store，`progress` 非空才渲染；文案用 `cases` 里对应 `caseId` 的名称。

`batch-bar.tsx`：`count > 500` 时按钮全禁用并显示上限文案。

`CaseListView.tsx`：表格上方渲染 `BatchProgressBar` 与 `BatchBar`。各按钮的行为：

- 运行：`UitestApi.runMany(selected)`，失败（含「已有批量运行在进行中」）`toast.error(mapIpcError(e))`。
- 移动到…：`MoveToDialog`，确认后 `caseSetFolder({ workspaceId, caseIds, folderId })`。
- 启用、停用：`caseSetEnabled`，`skipped > 0` 时 `toast.info`。
- 删除：`useConfirm`（`batch.deleteTitle` / `deleteBody`，红色确定按钮），确认后只对私有行逐个调 `caseDelete`；选中的团队只读行数大于 0 时出跳过提示。
- 每个操作结束后失效 `["uitest","cases",workspaceId]` 并清空选择。
- 「停止」：`markStopping()` 后调 `runManyCancel()`。

- [ ] **Step 5: 跑测试**

Run: `npx vitest run tests/uitest/batch-run-store.test.ts tests/uitest/case-list-batch.test.tsx tests/uitest/case-list.test.tsx tests/uitest/case-list-central.test.tsx`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src-react/domains/ai/uitest src-react/i18n/locales tests/uitest/batch-run-store.test.ts tests/uitest/case-list-batch.test.tsx
git commit -m "feat(uitest): DR 批1 Task 14——批量条与批量运行进度：运行、移动、启停、删除"
```

---

### Task 15: 旧详情页的最小改动

规格：DR25（接住 `?edit=1`）、DR5（本批只做 `?edit=1` 进入编辑态；`?tab=` 与 `&step=N` 是批 3 的事）、DR4、DR58（编辑表单里的目录与优先级）。详情页的整体重建在批 3，这里只做四件事：两个系统确认框换成 `useConfirm`；编辑表单加目录与优先级；接住 `?edit=1`；返回与「查无此用例」跳到 `/cases`。

**Files:**
- Modify: `src-react/domains/ai/uitest/views/CaseDetailView.tsx:788-797`（脏守卫）、`:828`、`:900-959`（`handleSaveEdit`）、`:961-975`（删除）、`:1013`、编辑表单（`:1196` 一带）
- Modify: `src-react/i18n/locales/{zh-CN,en-US}/uitest.json`
- Test: `tests/uitest/case-detail-view.test.tsx:256-276`（路由壳与 `renderCaseView`）、`:660-700`（两条 confirm 用例）

**Interfaces:**
- Consumes: `useConfirm`（Task 9）；`FolderSelect`、`PrioritySelect`（Task 12）；`UitestApi.caseSetFolder / caseSetPriority / folderList`（Task 9）

- [ ] **Step 1: 改写并新增测试**（`case-detail-view.test.tsx`）

先改两处脚手架：`renderCaseView` 加一个可选的路径参数（缺省 `"/module/ai/uitest/case/12"`，传进 `initialEntries`）；路由壳加一条 `/module/ai/uitest/cases` 指向同一个列表桩。`UitestApi` 的替身对象补 `caseSetFolder`、`caseSetPriority`、`folderList` 三个桩。

两条旧用例改写：

```ts
it("脏编辑路由拦截：确认框点「取消」留在编辑态；点「离开」放行回列表", async () => {
  renderCaseView();
  await screen.findByText("登录冒烟");
  fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
  fireEvent.change(screen.getByLabelText(/编辑.*名称/), { target: { value: "改名" } });
  fireEvent.click(screen.getByRole("button", { name: "返回" }));
  fireEvent.click(await screen.findByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByLabelText(/编辑.*名称/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "返回" }));
  fireEvent.click(await screen.findByRole("button", { name: "离开" }));
  await waitFor(() => expect(screen.getByTestId("uitest-list-stub")).toBeTruthy());
});

it("删除入口：确认框写明用例名；点「确定」→ caseDelete + toast + 回列表", async () => {
  renderCaseView();
  await screen.findByText("登录冒烟");
  fireEvent.click(screen.getByRole("button", { name: "删除用例" }));
  expect((await screen.findByRole("alertdialog")).textContent).toContain("登录冒烟");
  fireEvent.click(screen.getByRole("button", { name: "确定" }));
  await waitFor(() => expect(vi.mocked(UitestApi.caseDelete)).toHaveBeenCalledWith(12));
  await waitFor(() => expect(screen.getByTestId("uitest-list-stub")).toBeTruthy());
});
```

新增三条（Radix Select 的选项切换用该文件现成的 `selectOption` 助手）：

```ts
it("编辑信息里改目录和优先级 → 保存成功后各调一次专用通道（不带 expectedUpdatedAt）", async () => {
  vi.mocked(UitestApi.folderList).mockResolvedValue([folderRow({ id: 1, name: "登录" })]);
  renderCaseView();
  await screen.findByText("登录冒烟");
  fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
  await selectOption(screen.getByLabelText(/编辑.*目录/), "登录");
  await selectOption(screen.getByLabelText(/编辑.*优先级/), "P1");
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(UitestApi.caseSetFolder).toHaveBeenCalledWith({ workspaceId: 7, caseIds: [12], folderId: 1 }));
  expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({ workspaceId: 7, caseIds: [12], priority: 1 });
});

it("目录和优先级没改 → 不调专用通道", async () => {
  expect(UitestApi.caseSetFolder).not.toHaveBeenCalled();
  expect(UitestApi.caseSetPriority).not.toHaveBeenCalled();
});

it("带 ?edit=1 进入页面：加载完直接是编辑态", async () => {
  renderCaseView("/module/ai/uitest/case/12?edit=1");
  expect(await screen.findByLabelText(/编辑.*名称/)).toBeTruthy();
});
```

（`folderRow` 是测试里的本地夹具，照 `UitestFolderRow` 给齐字段。保存按钮的现有文案键是 `detail.save`，选择器照该文件 `:544` 那条编辑用例的写法。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/uitest/case-detail-view.test.tsx`
Expected: 改写的两条和新增的三条 FAIL，其余用例仍 PASS

- [ ] **Step 3: 加两个文案键**（`detail` 下，zh-CN）：`"editFolder": "编辑目录"`、`"editPriority": "编辑优先级"`。选项文案复用 `folder.ungrouped` 与 `priority.none` / `priority.p0`–`p3`。

- [ ] **Step 4: 实现**

- 脏守卫：`const { confirm, dialog } = useConfirm()`；`useEffect` 里 `blocker.state === "blocked"` 时 `confirm({ title: t("uitest:detail.leaveDirtyTitle"), description: t("uitest:detail.leaveDirtyBody"), confirmLabel: t("uitest:detail.leaveConfirm"), destructive: true })`，按结果 `proceed()` 或 `reset()`。加一个 ref，保证同一次拦截只问一次。渲染处放上 `{dialog}`。
- 删除：`const ok = await confirm({ title: t("uitest:detail.deleteConfirmTitle"), description: t("uitest:detail.deleteConfirmBody", { name: caseRow.name }), destructive: true })`，`ok` 为假直接返回。
- 编辑表单：入口地址之后加「编辑目录」「编辑优先级」两个下拉（`FolderSelect`、`PrioritySelect`）。两个本地状态在进入编辑态那一刻按 `caseRow.folderId`、`caseRow.priority` 初始化。目录列表用 `useQuery(["uitest","folders", caseRow.workspaceId], () => UitestApi.folderList(caseRow.workspaceId), { enabled: draft !== null })`。`handleSaveEdit` 在 `caseUpdate` 成功之后，比较进入编辑态时的初值，变了才各调一次专用通道（`caseIds: [caseRow.id]`），然后照旧失效缓存。
- `?edit=1`：`useSearchParams`；一个 effect 在用例加载完、`draft === null`、参数为 `"1"` 时调 `draftState.beginEdit()`，随后 `setSearchParams({}, { replace: true })` 清掉参数。
- `:828`、`:972`、`:1013` 三处 `navigate("/module/ai/uitest", …)` 改成 `/module/ai/uitest/cases`。

- [ ] **Step 5: 跑测试**

Run: `npx vitest run tests/uitest/case-detail-view.test.tsx tests/uitest/case-detail-export.test.tsx`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src-react/domains/ai/uitest/views/CaseDetailView.tsx src-react/i18n/locales tests/uitest/case-detail-view.test.tsx
git commit -m "feat(uitest): DR 批1 Task 15——旧详情页过渡：确认框替换系统弹窗、编辑表单加目录与优先级、接住 ?edit=1"
```

---

### Task 16: 收尾——全量验证与文档同步

**Files:**
- Modify: `CLAUDE.md`（控制器本人改，不派给子代理）、`docs/architecture/glossary.md`、`docs/superpowers/specs/README.md`、`docs/architecture/complexity-budget.md`、`docs/update-log.md`、`docs/superpowers/specs/2026-12-19-uitest-desktop-ui-redesign-design.md`（把执行期确认的勘正写回去）

- [ ] **Step 1: 类型与规范**

Run: `npm run typecheck && npm run lint`
Expected: 无错误（lint 的范围含 `src-react/` 与 `electron/`）

- [ ] **Step 2: 本批相关的单测**

Run: `npx vitest run tests/uitest tests/infrastructure/migration-runner.test.ts tests/infrastructure/migration-registry.test.ts tests/commons/ipc-channels.test.ts tests/ai/query-invalidate-events.test.ts tests/ai/automation-uitest-detail.test.tsx tests/ai/automation-uitest-form.test.tsx`
Expected: 与本批有关的文件全部 PASS。若有失败，先 `git stash` 跑同一个文件对照，确认它是不是本机环境基线里的旧失败，再决定是否处理。

- [ ] **Step 3: 真浏览器端到端**

Run: `npm run test:e2e:uitest`
Expected: 汇总行全绿；条数比执行前多 1（路径 M 多了场景 4）。

- [ ] **Step 4: 文档同步**

- `CLAUDE.md`：路由一览加 `/module/ai/uitest/cases`、`/credentials`、`/team`；数据库版本 19 改 20 并补一句 v20 的说明（新表 `testFolder`、`testCaseVersion`，`testCase` 五列、`testRun` 三列，三类回填）；表数 39 改 41；uitest 域段落末尾补一句 DR 批 1 的交付。
- `docs/architecture/glossary.md`：加「目录」「版本历史」两条，并写明「本地字段」（目录、优先级、版本历史，不随团队同步）与「中心库同步字段」（原有六个）的区分。
- `docs/superpowers/specs/README.md`：批次前缀表加 `DR`。
- `docs/architecture/complexity-budget.md`：入册两条存量问题——DOM 快照只在失败的步骤保存；`npm run test:e2e:ui` 的 include 路径指向已搬走的 `tests/ai/server/e2e-ui-smoke.ts`，实际一条测试都没跑（2026-12-19 确认，不在本战线修）。
- `docs/update-log.md`：按现有格式记一条。
- 设计文档：把执行期确认的新勘正写回去（提交时已知的三处——v20 真库重放断言的归属文件、v20 只用无参数 SQL、详情路由本批不入壳——已经写回，不必重复）。

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md docs
git commit -m "docs(uitest): DR 批1——文档同步：路由、数据库版本与表数、术语表、台账、更新日志"
```

---

## 附：任务依赖

```
Task 1（迁移）
  └─ Task 2（运行收尾）─ Task 3（runStarted）
  └─ Task 4（目录、本地字段）─ Task 5（新建、复制）─ Task 6（版本记录）─ Task 7（caseRunStats）─ Task 8（批量运行）
Task 9（渲染层接口、库、组件）─ Task 10（壳与路由）
                              └─ Task 11（目录树）─ Task 12（两个对话框）─ Task 13（用例页）─ Task 14（批量操作）─ Task 15（旧详情页）
Task 16（收尾）依赖以上全部
```

后端（Task 1–8）与前端（Task 9–12）在 Task 13 之前互不依赖，可以并行；Task 13 起需要后端全部就位，因为渲染层的类型照主进程的出参写。

---

## 执行期勘误（2026-12-20）

> 批 1 的 Task 1–15 已全部实现并逐个过审（分支 `uitest-dr-batch1`），本节是 Task 16 收尾时追加的。计划正文保持原样（历史文档），这里只记「原计划怎么写 → 实际应该怎样 → 为什么」，读者是写批 2–4 计划的人。`F\d+` 是执行期台账（`.superpowers/sdd/2026-12-19-uitest-desktop-ui-redesign-batch1/progress.md`）里的裁定号。规格文档的同类勘误见它的 §15。

### 1. Global Constraints 的订正

- **类型检查门**：原文「测试文件不在类型检查门内（`npm run typecheck` 只管 `src-react/` 和 `electron/`），手工构造的夹具缺字段不会被工具发现」只对 `.ts` 测试成立。`npm run typecheck` 是三段：`tsc --noEmit`（`src-react/` 与 `electron/`）、`tsconfig.witness.json`（include 含 `tests/uitest/**/*.tsx`）、`tsconfig.e2e.json`（两个 E2E 入口 `tests/ai/uitest/e2e-uitest-smoke.ts` 与 `tests/ai/console/e2e-smoke.ts`）。**`.tsx` 测试与 E2E 脚本在门内、必须类型干净；`.ts` 测试不在。** 夹具缺字段：`.tsx` 里的会被 tsc 发现（`UitestCaseRow` 多必填列时，`.tsx` 测试里手工构造的夹具要逐个补字段，否则 tsc 会红），`.ts` 里的不会。
- **jest-dom**：仓库没装 `@testing-library/jest-dom`，`toHaveAttribute` / `toBeDisabled` / `toHaveTextContent` / `toBeInTheDocument` 都没有。断言直读 DOM：`getAttribute(...)`、`(el as HTMLButtonElement).disabled`、`textContent`。
- **通道计数**：原文「Task 4 后 32，Task 5 后 33，Task 7 一删一加仍是 33，Task 8 后 35」是 `tests/uitest/uitest-ipc.test.ts` 的 `toHaveLength`，最终 35。另一处计数在 `tests/commons/ipc-channels.test.ts` 的 `UITEST_INVOKE`：Task 13 删掉 `uitest:flakeSummary` 孤儿项后是 28 项，用例名里的「二十八通道」与 `toHaveLength(28)` 要一起改。**删 IPC 通道前先查渲染层**——通道名的类型取自白名单（`src-react/lib/ipc.ts` 的 `IPCChannel` 就是 `IpcInvokeChannel`），先删白名单项会让 `src-react/` 编译期红；做法是白名单留孤儿项，等删调用方时连带删。

### 2. 逐任务的勘误

**Task 1（迁移）**

- 提交时已知的三处（v20 真库重放断言的归属文件、v20 只用无参数 SQL、详情路由本批不入壳）已写回原文，不重复。
- ~~回填一不按状态过滤：原文的 SQL 取「运行 id 最大的一条」，不看状态——迁移时若有遗留的 `running` 行，会回填成 `lastRunStatus='running'`；靠启动清扫（`markOrphanRunsError`）之后的 `recomputeLastRun` 覆盖（它只看已收口的运行）。~~ **已于终审修复波修掉（2026-12-20）**：两个相关子查询加了 `AND r.status <> 'running'`，与 `recomputeLastRun` 同口径——有遗留运行的用例回填到它之前最近的一条已收口运行，只有 running 运行的用例两列保持 NULL；`migration-runner.test.ts` 有真库用例，规格 §15 的 DR57 勘误同步。
- 原文 Step 7 说「`uitest-ipc.test.ts` 的两个夹具」，文件里只有 `makeCaseRow`，没有 `makeRunRow`（**F7**）——给它补用例的五个新字段即可。

**Task 2（运行收尾）**

- `finishRun` 里 `finishedAt` 只取一次 `new Date()`，`finishedAt` 与用例的 `lastRunAt` 共用同一时刻（各取一次会让 `lastRunAt` 晚于 `finishedAt` 一个库往返的毫秒数）。
- E2E 路径 M 多了场景 3b（启动清扫与最近结果重算）：原文只有单测钉裸 SQL 的语句形状，真库上清扫之后三个「最近」字段的重算没有用例。

**Task 4（目录与本地字段）**

- 批量写的归属：原文的 SQL 是 `UPDATE testCase SET folderId = ? WHERE userId = ? AND id IN (…)`，漏了 `workspaceId`——规格 DR66 是「按 userId（和 workspaceId）」，目录的校验本来就按两键，用例这一半漏了。实际是 `WHERE userId = ? AND workspaceId = ? AND id IN (…)`，单点在 `updateCaseLocalField`。
- 删目录时子目录上移会撞「叔目录」同名（根下有「登录」与「支付/登录」，删「支付」时「登录」上移撞根下的「登录」）。原文没有预检这一步——照原文实现会撞唯一索引、事务回滚，渲染层只能 toast Prisma 的英文报错。实际先预检并报可读错误——`子目录「X」「Y」上移后与上级目录下的目录重名，请先重命名`，不自动改名（与 DR11 一致）。
- `deleteFolder` 事务内的顺序：原文是「用例移未分组 → 子目录上移（`updateMany`）→ 删目录行（`deleteMany`）」；实际是「用例移未分组 → 删目录行 → 子目录上移」。唯一索引 `(userId, workspaceId, parentId, name)` 按语句执行当时的行判定——被删目录自己的那行还在时，与它同名的子目录上移就撞它，删掉后那个名字才空出来。
- E2E 多了路径 T（真 prisma + 真 SQLite 上走目录、本地字段、复制与版本记录）：单测的 prisma 是桩，证不了唯一索引真触发与 P2002 转译、null 绑定、事务回滚、裸 UPDATE 不翻新 `updatedAt`、版本裁剪真删行。

**Task 5（新建、复制）**

- `uitest:caseDuplicate` 的 `folderId` 是三态：不传 = 照抄源目录、`null` = 副本放到未分组、数字 = 指定目录（校验归属：须为本人、且与源用例同一工作空间）。原文的类型是 `folderId?: number`，没有定 `null` 的含义；渲染层的 `toEqual` 忽略 `undefined` 但不忽略 `null`，三态必须定清。
- 「凭据照抄」要连旧的登录态文件路径 `storageStateRelPath` 一起抄：读侧按 `credentialId ?? relPath` 取登录态，vault 之前的老用例只有后者——只抄 `credentialId`，这类用例的副本不带登录态。

**Task 6（版本记录）**

- 版本来源的判定复用 `uitest-tools.ts` 里算好的 `triggerType`（`"ai" | "heal"`），与原文一致；规格 DR61 写的「把谓词抽成一个小函数，两处共用」不需要——勘误记在规格 §15。

**Task 7（`caseRunStats`）**

- **F8**：近窗 SQL 要从 `testCase` 出发 `LEFT JOIN testRun`。原文的 SQL 从 `testRun` 出发再按用例过滤，只产出有终态运行的用例——与同一任务 E2E 场景 3 的断言（零 run 用例有零值行）和规格 DR28「每个用例」都矛盾，照原文实现 E2E 必红。
- **F1**：E2E 场景 3 的 `lastDurationMs` 要从 `testRun` 行读（`prisma.testRun.findUnique(...)`）；原文写 `flakyRun2.durationMs`，而 `runCase` 的返回值 `ReplayRunSummary` 没有 `durationMs`。
- 真 Prisma 的 `$queryRawUnsafe` 对没有声明类型的整数返回 `bigint`，出参一律 `Number()` 归一（渲染层按 `number` 比对）；近窗的大小取 core 的 `FLAKE_WINDOW`，SQL 里不另写数字。
- E2E 多了场景 4（最近结果列与运行新列在真库上的行为）。

**Task 9（渲染层接口、纯函数库、共用小组件）**

- `buildFolderTree` 用例的期望值是 `[1, 3, 5]`：原文写 `[1, 3]`，注释却说「父目录不存在的目录当根处理」，期望值与注释对不上——上级不在列表里的目录当根处理。
- `LastRunsBar` 的 `statuses` 入参是**新到旧**，与主进程 `caseRunStats` 同向，渲染左旧右新。原文的用例把入参当旧到新用（`["passed","failed","error"]` 期望「最旧七格是空的」），照原文会让小格子左右颠倒。
- 标签多选是**命中任一**（OR），与优先级多选同向。
- `StatusPill` 的运行中徽标用 `primary`：原文「其余 `variant="secondary"`」把它一并归了进去，是笔误（规格 C1 是「运行中用 primary」）。
- `StatChips` 每格带 `data-testid="chip-<key>"`（**F2**）——Task 13 的用例按它取元素。

**Task 10（模块壳与路由）**

- **F9**：分段标签的 `to` 要用绝对路径（`/module/ai/uitest/<key>`）。标签经 page-header store 在 TopBar 位置渲染，那里没有 uitest 的路由上下文，相对路径 `to="cases"` 解析出来是 `/cases`。
- **F10**：`TeamView` 清参的用例不能断言 `useNavigate` 替身——`setSearchParams` 内部走 react-router 的私有 navigate，模块替身拦不到；要观察 URL（位置探针）。
- **F11**：壳不能只返回裸 `<Outlet />`，要包 `<div className="flex h-full flex-col">`——三个子页根节点的 `flex-1` 依赖它（裸 Outlet 下加载 / 空 / 出错态贴顶，面板的 `overflow-y-auto` 失去高度约束）。这个容器来自改造前的旧壳；`AiLayout.tsx` 是薄壳先例（它包的是 `<div className="h-full min-w-0 flex-1">`）。

**Task 11（目录树）**

- `useFolderTreeCollapsed` 必须对 `window.matchMedia` 做存在性守卫：`tests/setup.ts` 没给 jsdom 装 `matchMedia`，原文只有「窄窗口缺省收起」一条用例自己装了桩，其余直接渲染的用例会抛错。
- 读不了 `localStorage` 时当作「没存值」、继续按窗口宽度定。
- 行尾计数：「未分组」= `scopeCases(cases, folders, "none").length`，含目录已不存在的行（另一个窗口删了目录，或数据异常——Review Focus #3）。
- 删除目录后若选中的是被删目录或其子孙，要 `onSelect("all")`，否则目录范围指向一个不存在的目录。

**Task 12（新建与复制对话框）**

- **F5**：用例的选择器用既有文案取值——`create.name` 是「用例名称」、`create.tags` 是「标签（逗号分隔）」（原文按「名称」「标签」取）；不为一个用例改既有文案。
- `create.steps` / `stepsPlaceholder` / `stepsInvalid` 三个键本任务不删（旧 `components/CreateCaseDialog.tsx` 还在用，提前删会让批 1 中间态显示裸键），Task 13 连带删——现状是三个键与旧对话框都已不在。
- 两个下拉的接口补 `id?: string`，透传给 `SelectTrigger`，调用方用 `<Label htmlFor={id}>` 关联。
- 复制对话框的 `folderId` 按「目录有没有改动」分支：没改且源目录是数字 → 传那个数字；没改且源目录是 `null` → 不传键；改了 → 传新值。
- **F12**：文案键补 `duplicate.defaultName`、`duplicate.sourcePlaceholder`、`folder.selectPlaceholder`。

**Task 13（新用例页）**

- Files 漏了 `electron/commons/ipc-channels.ts` 与 `tests/commons/ipc-channels.test.ts`：删 `uitest:flakeSummary` 孤儿项，`toHaveLength(29)` 改 28，删「待删的孤儿项」那条用例。
- **F3**：文案键补 `list.emptyTitle` / `emptyHint` / `goNewTask`（取自 DR27 的空态文案）。
- **F4**：「筛选变化清空已选」用例改用复选框状态断言（行 `data-testid="case-check-<id>"`、表头 `case-check-all`）——批量条是 Task 14 的产物，本任务断言不了它。
- `useCaseTable()` 实际**无参**：原文写 `useCaseTable({ workspaceId })`，又让 hook 自己查工作空间列表，自相矛盾。返回值多 `workspaceId` / `fetching` / `tagOptions` / `backgroundError`。
- `CaseRowMenu` 的 props 是 `{ row, run, workspaceId, teamConnId, onDuplicate, onMove, children }`（原文 `{ row, onDuplicate, children }`）。
- 标签筛选的选项按**全部用例**的并集算（规格 DR15 的字面）：按目录范围算的话，切到一个没有该标签的目录后筛选仍在生效、下拉里却没有可取消的那一项。
- 「刷新 / 重试」只重拉启用中的查询：React Query 的 `refetch()` 对 `enabled: false` 的查询照样发请求——一个工作空间都没有时后三个查询不启用，重拉它们拿不到工作空间 id、只会被主进程拒掉，页面翻成出错态。
- 旧测试 8 条里：「刷新在途 animate-spin」保留；「201 行 / 恰 200 行 flakeSummary 降级」随通道消失（由「`caseRunStats` 恒两次查询」取代）；「入口地址」的断言不搬（DR16 没有这一列，它只参与搜索）。

**Task 14（批量操作与批量运行进度）**

- 批量条多一个「优先级…」按钮（`data-testid="batch-priority"`），与行菜单共用 `PriorityDialog`（规格 DR22 的按钮清单要补一项，见规格 §15）。
- 进度**不能读 `done` 事件的 `index`**（恒等于 `total`），要数 `finished` 事件。
- `UitestApi.runMany` 的 invoke 挂到整批结束才返回——界面走 `uitest:batchProgress` 事件，reject 只处理「没能发起」（如「已有批量运行在进行中」）。
- 原文的用例有两处笔误：「已有批量在跑时再点运行」缺「点 `batch-run`」与 `await waitFor`（不点运行就没有 toast 可断言）；「一次选中超过 500 行」里的 `toBeDisabled()` 按「没装 jest-dom」改直读 `disabled`。
- **F13**：被停止的批量的结果提示要带「其余 N 个未运行」、级别是 warning 而不是 success；文案键补 `batch.priority` / `stoppingHint` / `progressIndex` / `priorityMixed` / `resultSkipped`。
- `BatchProgressBar` 接 `cases` prop 并挂在右栏顶部（挂在表格上方会随空目录分支卸载）。
- 批量改优先级时各行不一致 → 不预选、「确定」禁用。

**Task 15（旧详情页）**

- **F14**：「目录和优先级没改 → 不调专用通道」这条用例的正文是空断言（不渲染、不进编辑态，任何实现下都通过）——正文要进编辑态、只改别的字段保存后再断言。
- 接 `?edit=1` 要加「同一次只处理一次」的 ref：路由器清参后 React 侧还会短暂读到旧参数，否则点「取消」会被拉回编辑态。对没有编辑入口的行（已发布行、步骤解析不了的行）与盘上有未保存草稿时只清参、不进编辑态。

**Task 16（收尾）**

- E2E 现为 **64 条**（基线 61 + Task 2 场景 3b + Task 4 路径 T + Task 7 场景 4），不是原文的「条数比执行前多 1」。

### 3. 后续批次会引用的接口形状（与计划字面不同的，以代码为准）

- `hooks/use-case-table.ts`：`useCaseTable()` 无参。
- `components/case-table/batch-bar.tsx`：`BatchBar` 的 props 比 Task 14 的计划多 `busy` / `running` / `onPriority`。
- `components/case-table/priority-dialog.tsx`：共享的「优先级…」对话框（行菜单与批量条共用），`{ open, onOpenChange, workspaceId, caseIds, initial, onApplied? }`。
- `components/case-table/selects.tsx`：`FolderSelect` / `PrioritySelect` / `FormField` / `FormFooter`；`PrioritySelect` 的 `value` 可为 `undefined`（未选）、可选 `placeholder`。
- `components/case-table/move-to-dialog.tsx`：`MoveToDialog` 比 Task 13 的计划多一个可选的 `onMoved?`。
- `store/batch-run.store.ts`：`reduceBatchProgress` / `useBatchRunStore` / `notifyBatchResult`。
- 测试工具：`tests/uitest/case-table-test-utils.ts`（`folder()`、`ISO`、`installRadixStubs` / `removeRadixStubs`、`MOUSE_POINTER_DOWN`、`selectOption`、`deferred`、`openRowMenu`）——写批 2–4 的测试先用它，不要再抄一份。
- 测试环境事实：`tests/setup.ts` 没给 jsdom 装 `window.matchMedia`；`useSearchParams` 的 setter 不经可替身的 `useNavigate`，断言 URL 用位置探针；测试里的 `selectOption(trigger, optionName)` 是本仓的本地辅助（展开 Radix Select），不是 Testing Library 的 `fireEvent.selectOptions`。
