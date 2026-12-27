# 工作流版本历史（方案 A：完整快照表）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每个工作流每变一次留一份完整快照（标来源、每图留 50 版）；编辑器里能看版本列表、看两版之间改了什么、恢复到任意一版。

**Architecture:** 新表 `graphDefinitionVersion`（迁移 v22：只建表与两个索引，不为存量图回填）。两个写入点——仓库的 `createGraph` / `updateGraph` 与 `workflow_write` 工具——落库后各调同一个 `recordGraphVersion`。恢复经 `updateGraph` 再保存一次（带乐观锁、来源 `rollback`），产生一个新版本、不删后面的版本。对比是共享包的纯函数，读取时现算。记录、三个通道、恢复的本体都在新文件 `graph-versions.ts`，仓库只留接线。

**Tech Stack:** Electron 主进程（Prisma + 裸 SQL 迁移步骤）、`@tianshu/core` 子路径模块（TypeScript，lib 是 ES2020）、React 19 + React Query + Radix Dialog / AlertDialog + react-i18next；测试 Vitest（替身库 + 真库）。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-version-history-design.md`

路径缩写：`DE/` = `apps/tianshu-desktop/electron/domains/ai/orchestration/`；`DR/` = `apps/tianshu-desktop/src-react/domains/ai/orchestration/`；`CORE/` = `packages/tianshu-core/src/`；`TESTS/` = `apps/tianshu-desktop/tests/ai/`；`CHAT_JSON` = `apps/tianshu-desktop/src-react/i18n/locales/{zh-CN,en-US}/chat.json`。

## Global Constraints

- 每个图留 `GRAPH_VERSION_KEEP = 50` 版。版本号 = 该图现有最大值 + 1，图内从 1 连续递增，**不是**乐观锁的 `graphDefinition.version`。
- 来源值集：`human | ai | tool | import | rollback`。渲染层只会带 `saveSource: "ai"`（AI 编排面板）；别的值一律按 `human`。
- **记版本失败不挡保存**：`recordGraphVersion` 永不抛，出错 `Log.warn`。
- **内容没变不记**：名称、描述、graphJson 三样与该图最新一版逐字节相同就跳过；这个图还没有版本时必记第 1 版。
- 记版本在保存路径里**等待**，不 fire-and-forget——连着两次保存（AI 面板连续应用）靠它排成先后，否则两次读到同一个最大值、撞唯一索引丢一版。
- **恢复 = 再保存一次**：经 `updateGraph`，带 `expectedVersion` 乐观锁、来源 `rollback`；不删后面的版本。快照先按现在的规则过 `validateGraph`，过不了抛 `GRAPH_VERSION_INVALID:<错误码，逗号连接>`。
- **远程主机不做**：三个通道 `rejectOnRemote("版本历史")`；编辑器在远程主机下不出入口按钮。
- 迁移 v22：`registry.ts` 里 `{ version: 22, id: "graph-version-history", up: steps.ensureGraphVersionHistory }`，`Constants.DATABASE_VERSION = 22`。只用不带绑定参数的裸 SQL（`$executeRawUnsafe`）、不调模型面（真库重放测试的 Prisma 替身只有 raw 面）；索引名照 Prisma 默认名。
- `CORE/` 新模块：不用 `enum`、不用构造参数属性；lib 是 ES2020——不用 `Array.at`、`Object.hasOwn`、`structuredClone`、`Object.groupBy`。新模块不进 uitest E2E 的模块图（`graph.repo.ts` 只被 `Application.ts` 引用）——任务 9 用守卫测试确认。
- 文案一律 `t()`；键放 `chat.json` 的 `orchestration.versions.*`，中英同时加；不用 `_one` / `_other` 后缀键；差异里的字段名原样显示（不做字段名的本地化）。
- 弹出层：`border border-border/50 rounded-lg shadow-lg`；不写硬编码主题色；对话框关框还焦点走 `useReturnFocus`（`@/domains/ai/uitest/hooks/use-return-focus`）。
- 新建或被改的函数从签名行数到收尾括号不超过 20 个物理行（含中间的注释行）。存量超长函数的处理见「计划期裁定」第 9 条。
- 文档文本不写内层的直双引号（用「」）；`docs/update-log.md` 是唯一例外（英文，界面文案用直双引号引）。
- 不改 `CLAUDE.md`（批次收尾后由控制器改）；不改 `apps/tianshu-server`、`apps/tianshu-mobile`。
- **直接在本地 `main` 上提交**（2026-12-27 用户约定：不切功能分支、不再合并）；**不推送**。
- 任何临时探针都要把 `TIANSHU_DATA_ROOT` 指到临时目录，绝不打开 `~/.tianshu`。
- 改了 `CORE/` 就跑共享包自己的构建 `npm --prefix packages/tianshu-core run build`——它的 tsc 是另一道门。
- 提交前对动过的 `.ts` / `.tsx` 在仓库根跑 `npx prettier --write <文件…>`；eslint 在 `apps/tianshu-desktop` 下跑 `npx eslint <文件…>`。

## Review Focus

设计提到、但各任务的测试没有自然覆盖、最可能咬到人的五种输入——每条都有一句期望，并钉在拥有那段代码的任务里：

1. **一次保存刚落库、版本还没记完时同一个图又保存一次**（AI 面板连续应用两次）。期望：两版都在；至多少一版，而两次保存都成功、有告警，绝不把错误报给用户。→ 任务 3 真库用例「并发两次记版本」。
2. **旧快照里的节点类型现在已不支持，恢复它**。期望：一句说得清的提示，图一点没动，没有半恢复的状态。→ 任务 4 用例「快照过不了校验」。
3. **记版本失败漏了一版，编号从 3 跳到 5**。期望：列表照常显示两版，第 5 版的摘要格是「没有可对照的上一版」，不报错、不显示错误的差异。→ 任务 4 用例「上一版不是紧邻的前一版」。
4. **对话框开着时对话里的助手改了这个图**。期望：列表自动多出一版、选中的那一版不变；恢复时带的是最新的乐观锁版本号。→ 任务 6 用例「列表刷新后选中不变」「恢复带最新的 expectedVersion」。
5. **JSON 模式下文本框里有没保存的修改时外部改动到来**（含在别处恢复）。期望：文本框换成重载后的内容——与画布同口径，不留下看着能保存、一保存写回旧内容的状态。→ 任务 8 用例。

## 计划期裁定（2026-12-27；设计是权威——这些出入由任务 9 回写设计文档）

1. **`diffGraphVersions` 的入参是「一版的内容」** `{ name, description, graph }`。设计 §5.4 写的是两个 `GraphJson`，但它的出参含名称与描述的变化——只给图比不出来。
2. **详情通道不回整份图**，只回元信息与差异。界面只画差异，差异条目已带改前改后的值；恢复在主进程按版本 id 取快照。
3. **连线的「条件变化」**：连线以起点、终点、分支端口三者配对之后，同一对起终点上一条被删、一条被加的配成一条 `changed`（带改前改后的连线）。设计既要「三者认」又要出「条件变化」——按端口认之后同一对端点的条件变化只会是一删一加，所以补这一步配对；配不上的仍是删除 / 新增。
4. **恢复时快照过不了校验**：主进程抛 `GRAPH_VERSION_INVALID:<错误码>`（与 `GRAPH_IN_USE:` 同款的前缀码），界面出一句说明、不逐条列原因——恢复的是历史快照，逐条修不了。
5. **对话框多一个入参 `expectedVersion`**（乐观锁的版本号，编辑器传 `record.version`）。设计 §5.5 只列了四个入参，但恢复通道要带它；用入参不用缓存，列表刷新时它跟着新。
6. **恢复成功后不关对话框，选中回到最新一版**——刚恢复完最想看的正是「上一版 → 恢复后的版本」（用例版本历史 DR 批 3 裁定 B3-20 同款）。
7. **`GraphApi.update` 的远程分支不把 `saveSource` 带给服务端**：远程分支改成逐字段组请求体，与改动前逐字段相同。
8. **解析不了的快照**（库里不该发生）：那一版的摘要与差异都是 `null`，界面按「无法对照」说明——不把它当空图，免得显成「全部节点被删」。
9. **存量超长函数只加接线的那几行，不拆**：`GraphRepository` 的构造函数与 `registerHandlers`、`importWorkflow`、`deleteGraph`、`makeWorkflowWriteTool` 的 `execute`、`GraphEditorView` 本体。本批要实质改动的两个函数拆到 20 行内——`updateGraph`（落库与读回抽成 `writeGraphUpdate`）、编辑器的装载 effect（「库内记录 → 装载态」与「JSON 文本框换不换」抽成模块级纯函数）。工具落库后的「记一版 + 广播」收成一个私有助手，替换两处 `deps.notify?.()`，不往 `execute` 里加行。
10. **新图未保存时入口按钮禁用**（与旁边的「运行历史」同一处理），不是不出。
11. **连线按节点 id 显示**（`collect → report`，终点显示 `END`）。差异条目只带 id；节点 id 是用户自己起的 kebab-case 名字，读得出来。
12. **对比模块进主 barrel**（`export * from "./graph-version-diff"`，与 `uitest/version-diff` 一致）；消费者都走子路径 `@tianshu/core/graph-version-diff`。
13. **不为存量图回填基线**（用户 2026-12-27：未对外发版，不做存量数据的迁移与回填）：迁移 v22 只建表与两个索引；升级前已有的图在下一次保存时才记第 1 版（内容是那次保存之后的），来源值集里没有 `baseline`。设计 §5.1 的「基线回填」、§7 批次 1 的「含基线回填」与 §8 验证 1 的后半句作废。

---

### Task 1: 迁移 v22——版本表与两个索引（只建表，不回填存量图）

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma:482-497`（`model graphDefinition` 之后加新 model）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts`（文件末尾）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts:108-115`
- Modify: `apps/tianshu-desktop/electron/Constants.ts:56-64`（版本说明与版本号）
- Regenerate: `apps/tianshu-desktop/electron/generated/prisma/`（产物入库，一并提交）
- Test: `apps/tianshu-desktop/tests/infrastructure/migration-runner.test.ts`、`apps/tianshu-desktop/tests/uitest/db-sql-consistency.test.ts`、`TESTS/graph-versions-realdb.test.ts`（新建）

**Interfaces:**
- Produces: 表 `graphDefinitionVersion`——`id`（自增主键）、`userId`（可空）、`graphId`、`version`、`source`、`name`、`description`（可空）、`graphJson`、`createdAt`；唯一索引 `graphDefinitionVersion_graphId_version_key (graphId, version)`；索引 `graphDefinitionVersion_userId_graphId_index (userId, graphId)`；模型面 `prisma.graphDefinitionVersion`；`steps.ensureGraphVersionHistory`；数据库版本 22。后续任务全靠这张表的模型面。

- [ ] **Step 1: 把既有用例里的字面量改成三步（RED）**

`migration-runner.test.ts`：v20 用例（`:289`）标题里的「两步（v20、v21）」改成「三步（v20–v22）」，`:371` 的字面量改成 `["uitest-desktop-ui", "run-input-memory", "graph-version-history"]`；v21 用例（`:476`）标题里的「恰一步」改成「两步（v21、v22）」，`expect(upgraded.applied).toEqual([MIGRATIONS[20]!.id])` 改成 `MIGRATIONS.slice(20).map((m) => m.id)`。

- [ ] **Step 2: 加 v22 用例（RED）**

在 v21 用例之后加：

```ts
  it("v22（工作流版本历史）：v21 存量库升级恰一步——只建版本表与两个索引，已有的图不产生版本行，重跑幂等", async () => {
    await openFreshDb("app-v22");
    await runMigrations(21, RUNNABLE);
    const db = realDb.current;
    expect(tableExists("graphDefinitionVersion")).toBe(false);
    const insertGraph = db.prepare(
      "INSERT INTO graphDefinition (name, description, graphJson, version, enabled, userId, createdAt, updatedAt) VALUES (?, ?, ?, 3, 1, ?, '2026-12-01 00:00:00', ?)",
    );
    insertGraph.run("早报", "每天早上", '{"nodes":[]}', 7, "2026-12-10 08:00:00");
    insertGraph.run("无描述", null, '{"nodes":[1]}', 8, "2026-12-11 09:00:00");

    const upgraded = await runMigrations(FINAL, RUNNABLE);

    expect(upgraded.from).toBe(21);
    expect(upgraded.applied).toEqual([MIGRATIONS[21]!.id]);
    expect(tableExists("graphDefinitionVersion")).toBe(true);
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='graphDefinitionVersion'")
      .all()
      .map((r) => (r as { name: string }).name)
      .sort();
    expect(indexes).toEqual([
      "graphDefinitionVersion_graphId_version_key",
      "graphDefinitionVersion_userId_graphId_index",
    ]);
    // 不回填（未对外发版）：升级前已有的图没有版本行——下一次保存时才记第 1 版
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM graphDefinitionVersion").get(),
    ).toEqual({ n: 0 });
    // 幂等：直跑第二遍不抛、仍没有版本行
    await MIGRATIONS[21]!.up();
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM graphDefinitionVersion").get(),
    ).toEqual({ n: 0 });
    expect(currentVersion()).toBe(FINAL);
  });
```

（这条用例的夹具已对着未改代码预跑过：红在 `MIGRATIONS[21]!.id` 那一行——注册表还没有 v22。）

- [ ] **Step 3: schema ↔ 代码步骤的对照（RED）**

`db-sql-consistency.test.ts` 的 v21 describe 之后加（`expectColumnsAligned` / `schemaUniqueColumns` / `schemaIndexColumns` / `stepsText` 都是本文件现成的助手；文件头注释的版本清单补一句 v22）：

```ts
describe("prisma schema ↔ v22 代码步骤（工作流版本历史：graphDefinitionVersion 表与两个索引）", () => {
  it("建表列逐列对齐（列名序列 / 类型 / 可空性 / 自增主键 / 默认值）；两个索引的列组与建索引语句对齐（prisma 默认名）", () => {
    expectColumnsAligned("graphDefinitionVersion", stepsText);
    expect(schemaUniqueColumns("graphDefinitionVersion")).toEqual([
      ["graphId", "version"],
    ]);
    expect(schemaIndexColumns("graphDefinitionVersion")).toEqual([
      ["userId", "graphId"],
    ]);
    for (const ddl of [
      "CREATE UNIQUE INDEX IF NOT EXISTS graphDefinitionVersion_graphId_version_key ON graphDefinitionVersion (graphId, version)",
      "CREATE INDEX IF NOT EXISTS graphDefinitionVersion_userId_graphId_index ON graphDefinitionVersion (userId, graphId)",
    ]) {
      expect(stepsText.includes(ddl), `steps.ts v22 缺：${ddl}`).toBe(true);
    }
  });
});
```

`expectColumnsAligned` 逐列比到默认值的有无——所以建表语句要照 Step 6 的样子写：可空列写 `NULL`、`createdAt` 带 `DEFAULT CURRENT_TIMESTAMP`（与 `@default(now())` 对上）。**建表语句必须以 `);` 收尾**：`sqlColumns` 的正则靠 `);` 截取建表段（steps.ts 里 v20 的两张表没有分号，所以那份对照用的是 `schemaFields` 而不是这个助手）；少了分号它会一路匹配到文件后面第一个 `);`、解析列行时报错。

- [ ] **Step 4: 真库上模型面写读（RED）**

新建 `TESTS/graph-versions-realdb.test.ts`，文件头（数据根闸、`electron` 与 `Log` 的替身、`beforeAll` 里 `runMigrations(Constants.DATABASE_VERSION)`、`afterAll` 断连）照 `TESTS/graph-run-input-memory-realdb.test.ts:1-49` 抄——**只抄闸、替身与 beforeAll / afterAll，不抄它第 40–41 行那两条 import**（本文件用不到；测试里不要从 `@tianshu/core` 主入口 import）。文件头注释照它写一段（钉住「生成的 Prisma 客户端已随 schema 重新生成」）。然后：

```ts
describe("v22 的版本表（真库）", () => {
  it("版本行经模型面写读；唯一索引 (graphId, version) 挡重复编号", async () => {
    const graph = await prisma.graphDefinition.create({
      data: { name: "甲", graphJson: "{}", userId: 3 },
    });
    const row = await prisma.graphDefinitionVersion.create({
      data: { userId: 3, graphId: graph.id, version: 1, source: "human", name: "甲", graphJson: "{}" },
    });
    expect(row).toMatchObject({ graphId: graph.id, version: 1, source: "human", description: null });
    await expect(
      prisma.graphDefinitionVersion.create({
        data: { userId: 3, graphId: graph.id, version: 1, source: "human", name: "乙", graphJson: "{}" },
      }),
    ).rejects.toThrow();
  });
});
```

- [ ] **Step 5: 跑一遍确认红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/infrastructure/migration-runner.test.ts tests/uitest/db-sql-consistency.test.ts tests/ai/graph-versions-realdb.test.ts`
Expected: FAIL——`applied` 少一步、`graphDefinitionVersion` 表不存在、`prisma.graphDefinitionVersion` 是 `undefined`。

- [ ] **Step 6: 实现**

`schema.prisma`（`model graphDefinition` 之后）：

```prisma
// 工作流版本历史（每变一次一份完整快照，每图留最近 50 版；version 是图内从 1 起的历史版本号，
// 不是乐观锁）。本地数据，不随团队同步。工作流版本历史批 v22
model graphDefinitionVersion {
  id          Int      @id @default(autoincrement())
  userId      Int?
  graphId     Int
  version     Int
  source      String // human | ai | tool | import | rollback
  name        String
  description String?
  graphJson   String
  createdAt   DateTime @default(now())

  @@unique([graphId, version])
  @@index([userId, graphId])
}
```

`steps.ts` 末尾加 `export async function ensureGraphVersionHistory(): Promise<void>`：三条 `$executeRawUnsafe`——建表（**以 `);` 收尾**，理由见 Step 3）：

```sql
CREATE TABLE IF NOT EXISTS graphDefinitionVersion (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  userId INTEGER NULL,
  graphId INTEGER NOT NULL,
  version INTEGER NOT NULL,
  source TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NULL,
  graphJson TEXT NOT NULL,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

唯一索引 `CREATE UNIQUE INDEX IF NOT EXISTS graphDefinitionVersion_graphId_version_key ON graphDefinitionVersion (graphId, version)`、索引 `CREATE INDEX IF NOT EXISTS graphDefinitionVersion_userId_graphId_index ON graphDefinitionVersion (userId, graphId)`。**不回填**：升级前已有的图不产生版本行（计划期裁定 13）。

头注释照 `ensureRunInputMemory` 的写法：写明 v22、设计文档 §5.1、全程幂等（`IF NOT EXISTS`）、只用不带绑定参数的裸 SQL、不回填存量图（未对外发版——已有的图在下一次保存时才记第 1 版）、表只在本地库。`registry.ts` 登记 `{ version: 22, id: "graph-version-history", up: steps.ensureGraphVersionHistory }`（带一行注释）。`Constants.ts` 在 v21 的说明后加 `// v22 = 工作流版本历史（…）` 两三行，`DATABASE_VERSION: number = 22`。

- [ ] **Step 7: 重新生成 Prisma 客户端**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx prisma generate`
Expected: `Generated Prisma Client`，`electron/generated/prisma/` 下多出 `models/GraphDefinitionVersion.ts` 等（入库）。

- [ ] **Step 8: 跑一遍确认绿**

Run: 同 Step 5，再加 `tests/infrastructure/migration-registry.test.ts`
Expected: PASS，输出干净。

- [ ] **Step 9: `npm run typecheck`（仓库根）**

Expected: 0 错误。

- [ ] **Step 10: Commit**

```bash
git add apps/tianshu-desktop/prisma/schema.prisma apps/tianshu-desktop/electron/infrastructure/migrations apps/tianshu-desktop/electron/Constants.ts apps/tianshu-desktop/electron/generated apps/tianshu-desktop/tests/infrastructure apps/tianshu-desktop/tests/uitest/db-sql-consistency.test.ts apps/tianshu-desktop/tests/ai/graph-versions-realdb.test.ts
git commit -m "feat(graph): 迁移 v22——工作流版本历史表 graphDefinitionVersion 与两个索引（只建表，不回填存量图）"
```

---

### Task 2: 共享包——两版的对比（纯函数）

**Files:**
- Create: `CORE/graph-version-diff.ts`
- Modify: `CORE/index.ts:176` 之后（`export * from "./uitest/version-diff";` 那一行之后，带同款的「目前没有消费者、都走子路径」注释，加 `export * from "./graph-version-diff";`）
- Test: `CORE/graph-version-diff.test.ts`（新建，与源码同目录——先例 `graph-join.test.ts`）

**Interfaces:**
- Consumes: `./graph-schema` 的 `normalizeGraph` 与 `GraphJson` / `GraphNode` / `GraphEdge` 类型。
- Produces（任务 4 的主进程与渲染层经子路径 `@tianshu/core/graph-version-diff` 用）:

```ts
export interface FieldChange {
  /** 字段名，原样（prompt、modelId、position、name、inputSchema…） */
  field: string;
  before: unknown;
  after: unknown;
}
export type NodeDiffEntry =
  | { op: "added"; after: GraphNode }
  | { op: "removed"; before: GraphNode }
  | { op: "changed"; id: string; name: string; fields: FieldChange[] };
export type EdgeDiffEntry = {
  op: "added" | "removed" | "changed";
  from: string;
  to: string;
  before?: GraphEdge;
  after?: GraphEdge;
};
export interface GraphVersionDiff {
  /** 图级的顶层字段：name / description / inputSchema / endPosition */
  graph: FieldChange[];
  nodes: NodeDiffEntry[];
  edges: EdgeDiffEntry[];
}
export interface GraphVersionSummary {
  nodesAdded: number;
  nodesRemoved: number;
  nodesChanged: number;
  edgesAdded: number;
  edgesRemoved: number;
  edgesChanged: number;
  graphChanged: boolean;
}
/** 一版的内容（版本行的名称、描述与解析后的图） */
export interface GraphVersionContent {
  name: string;
  description: string | null;
  graph: GraphJson;
}
/** prev 为空（第 1 版）返回 null。两份图先过 normalizeGraph 再比 */
export function diffGraphVersions(
  prev: GraphVersionContent | null,
  next: GraphVersionContent,
): GraphVersionDiff | null;
export function summarizeGraphVersionDiff(diff: GraphVersionDiff): GraphVersionSummary;
/** 值的 JSON 规范形：键按字典序、无空白、丢 undefined（比较用，不出界面） */
export function canonicalJsonValue(value: unknown): string;
```

规则（都由下面的用例钉住）：

- 图级：`name` 按字符串比；`description` 的 `null` 与空串等价；`inputSchema`、`endPosition` 按规范形比（缺键与 `undefined` 等价）。条目次序固定为 name、description、inputSchema、endPosition，只出变了的。
- 节点以 `id` 认：`changed` 的 `name` 取这一版（next）的节点名；`fields` 是顶层字段里规范形不同的那些，次序照 next 的键序、再跟只在 prev 里的键。
- 连线以起点、终点、分支端口（`condition.value`，没有条件就是空）三者配对；没配上的删除与新增里，同一对起终点的一删一加配成一条 `changed`（`before` 是被删的那条、`after` 是新加的那条）；配不上的照旧是 `removed` / `added`。
- 条目次序：新增与修改照 next 里的次序，删除跟在后面、照 prev 里的次序。

- [ ] **Step 1: 写失败的用例**

`CORE/graph-version-diff.test.ts`，用例名与断言：

- `加节点 / 删节点 / 改节点（一个字段、多个字段）/ 改 id（= 删一个加一个）`——`nodes` 的 `op` 序列与 `fields` 的字段名逐个断言；只换了节点次序时 `nodes` 为空。
- `加连线 / 删连线 / 条件变化`——`a → b` 的分支值由 `yes` 改成 `no` 是**一条** `changed`（`before.condition.value` 是 `yes`、`after.condition.value` 是 `no`）；同一对起终点两条被删、一条被加时是一条 `changed` 加一条 `removed`。
- `图信息：名称、描述、输入变量、END 节点位置各自的变化；描述的 null 与空串等价`。
- `两版只差序列化细节时没有差异`——同一份图分别经 `JSON.parse` 于键序不同的两个字符串，三段全空； prev 没有补 END 连线、next 补了，`edges` 仍为空。
- `第 1 版返回 null；摘要的计数与差异条目数一致`——一份加 2 节点、删 1 节点、改 1 节点、加 1 连线、删 1 连线、改 1 连线、改名称的差异，摘要逐项等于对应条目数、`graphChanged` 为真；全空的差异 `graphChanged` 为假。
- `canonicalJsonValue：键序无关、数组保序、undefined 丢弃`。

- [ ] **Step 2: 跑一遍确认红**

Run: `cd /d/workspace/Tianshu && npm run test:packages -- graph-version-diff`
Expected: FAIL——找不到模块 `./graph-version-diff`。

- [ ] **Step 3: 实现**（按上面的接口与规则；每个函数不超过 20 行——比对拆成图级、节点、连线三个私有函数）

- [ ] **Step 4: 跑一遍确认绿**

Run: 同 Step 2
Expected: PASS。

- [ ] **Step 5: 共享包构建**

Run: `cd /d/workspace/Tianshu && npm --prefix packages/tianshu-core run build`
Expected: 0 错误（它的 lib 是 ES2020——报 `Array.at` / `Object.hasOwn` 一类就是用了不该用的）。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/graph-version-diff.ts packages/tianshu-core/src/graph-version-diff.test.ts packages/tianshu-core/src/index.ts
git commit -m "feat(core): 工作流两版的对比——图信息、节点（按 id、逐字段）、连线（按起终点与分支端口）与摘要"
```

---

### Task 3: 主进程——记一版与六处调用点、删除级联

**Files:**
- Create: `DE/graph-versions.ts`（本任务只放来源类型、`saveSourceOf`、`recordGraphVersion`）
- Modify: `DE/graph.repo.ts:167-175`（`GraphCreateParams`）、`:205-247`（构造函数里工具的依赖）、`:602-609`（导入包）、`:724-738`（`createGraph`）、`:783-809`（`updateGraph`）、`:880-885`（删除事务）
- Modify: `DE/create-workflow.ts:414-423`（依赖）、`:474`、`:544`
- Modify: `DR/views/GraphEditorView.tsx:808-815`（`persistAiApplied` 的 update 参数带 `saveSource: "ai"`）
- Test: `TESTS/graph-versions.test.ts`（新建，替身库）、`TESTS/graph-versions-realdb.test.ts`（扩）、`TESTS/graph-repo.test.ts`（替身加表、加调用点用例、删除用例加断言）、`TESTS/create-workflow.test.ts`、`TESTS/graph-editor-view.test.tsx`

**Interfaces:**
- Consumes: 任务 1 的 `prisma.graphDefinitionVersion`。
- Produces:

```ts
// DE/graph-versions.ts
export type GraphVersionSource = "human" | "ai" | "tool" | "import" | "rollback";
/** 每个图留多少版 */
export const GRAPH_VERSION_KEEP = 50;
/** 渲染层带来的保存来源：只有 saveSource === "ai" 算 ai，其余（含不填）都是手工 */
export function saveSourceOf(p: GraphCreateParams): GraphVersionSource;
/** 给图记一版：读图当前这一行，与该图最新一版比较，名称 / 描述 / graphJson 有任一处不同才记；
 *  这个图还没有版本则必记第 1 版；随后清理超额的旧版。永不抛——出错 Log.warn */
export async function recordGraphVersion(graphId: number, userId: number, source: GraphVersionSource): Promise<void>;
// DE/graph.repo.ts
export interface GraphCreateParams { name: string; description?: string; graphJson: string; saveSource?: "ai" }
createGraph(p, userId, source: GraphVersionSource = saveSourceOf(p))
updateGraph(id, p, userId, source: GraphVersionSource = saveSourceOf(p))
// DE/create-workflow.ts
makeWorkflowWriteTool(deps: { …; onSaved?: (info: { id: number; userId: number }) => Promise<void> })
```

六处调用点与来源：

| 写入点 | 来源 |
|---|---|
| `createGraph`（编辑器新建） | `human` |
| `createGraph`（批量包导入那一处调用，`importWorkflow`） | `import` |
| `updateGraph`（保存按钮） | `human` |
| `updateGraph`（AI 面板的应用与撤销——`persistAiApplied` 带 `saveSource: "ai"`） | `ai` |
| `workflow_write` 工具的新建与修改（经 `onSaved`） | `tool` |
| 恢复（任务 4，显式传 `rollback`） | `rollback` |

- [ ] **Step 1: `recordGraphVersion` 的用例（RED）**

新建 `TESTS/graph-versions.test.ts`：`prisma-client` 与 `Log` 的替身照 `TESTS/graph-run-presets.test.ts:8-15`（`prisma.graphDefinition.findFirst`、`prisma.graphDefinitionVersion.findFirst / create / deleteMany`）。用例：

- `没有版本：记第 1 版`——`graphDefinitionVersion.create` 收到 `{ data: { userId, graphId, version: 1, source, name, description, graphJson } }`。
- `名称、描述、图三样里任一样变了才记；一样没变不记`——三种变化各记一版（版本号是最新一版加一）；三样都相同 `create` 不被调。
- `图不在本人名下（或已删）：不记、不抛`——`graphDefinition.findFirst` 回 `null`。
- `超过 50 版删最旧的`——最新一版是 50、这次记第 51 版后 `deleteMany` 收到 `{ where: { graphId, version: { lte: 1 } } }`；这次记的是第 50 版时不调 `deleteMany`。
- `读或写出错：不抛、有告警`——`findFirst` / `create` 各拒一次，`Log.warn` 被调、函数照常 resolve。

- [ ] **Step 2: 调用点的用例（RED）**

`TESTS/graph-repo.test.ts`：

- 替身加 `graphDefinitionVersion: { findFirst: vi.fn(), create: vi.fn(), deleteMany: vi.fn() }`（`$transaction` 把 `prisma` 自己当 `tx` 交回去，删除级联的 `tx.graphDefinitionVersion.deleteMany` 走的就是它）。
- `createGraph`：合法图落库后记第 1 版、来源 `human`；带 `saveSource: "ai"` 的参数来源是 `ai`；带别的值（`"tool"`）按 `human`。
- `updateGraph`：不传来源记 `human`；`saveSource: "ai"` 记 `ai`；显式传 `"rollback"` 记 `rollback`（恢复要用的那个口）。
- `VERSION_CONFLICT 与校验不过：不记版本`。
- `记版本出错不挡保存`——`graphDefinitionVersion.create` 拒绝，`createGraph` 照旧回记录、`Log.warn` 被调。
- `批量包导入的图记为 import`——照 `:911` 的导入用例写一个 bundle 文件（`buildWorkflowBundle([{ name, graphJson: validGraphJson })].kind` 是 `tianshu-workflow-bundle`）、`dialog.showOpenDialog` 指向它，断言 `graphDefinitionVersion.create` 的 `source` 是 `import`。
- 删除用例（`:330`「无引用 → 事务先删节点行…」）加一句：`graphDefinitionVersion.deleteMany` 收到 `{ where: { graphId: <被删的图 id> } }`。

`TESTS/create-workflow.test.ts`：

- `创建成功 → onSaved 恰一次带 { id, userId }，且先于 notify；失败路径（校验不过、重名）不调`。
- `更新成功 → onSaved 恰一次；版本冲突不调`。
- `没注入 onSaved：照常成功，不抛`。

`TESTS/graph-editor-view.test.tsx`：`:789` 的用例加断言 `expect(params.saveSource).toBe("ai")`；保存钮那条路径（`:634` 一带）加断言 `expect(params).not.toHaveProperty("saveSource")`。

- [ ] **Step 3: 真库用例（RED）**

`TESTS/graph-versions-realdb.test.ts` 加 describe「recordGraphVersion（真库）」：

- `编号从 1 连续递增；内容没变不记；唯一索引 (graphId, version) 在库上`——建图后连记三版（改名称两次、第三次数值没变），行是 `[1, 2]`。
- `留最近 50 版`——改名 52 次各记一版，剩 50 行、最小版本号是 3。
- `并发两次记版本：不抛，库里的版本号不重复`——`await Promise.all([record(…), record(…)])` 后函数都 resolve、`Log.warn` 可能被调也可能没有（落在哪一行取决于两次读最新版谁先谁后），行里 `version` 没有重复——保存路径里等它排成先后是 `createGraph` / `updateGraph` 里那两个 `await` 的事，由 `TESTS/graph-repo.test.ts` 的调用点用例钉「保存的回包在记版本之后」。

- [ ] **Step 4: 跑一遍确认红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-versions.test.ts tests/ai/graph-versions-realdb.test.ts tests/ai/graph-repo.test.ts tests/ai/create-workflow.test.ts tests/ai/graph-editor-view.test.tsx`
Expected: FAIL——`graph-versions` 模块不存在；调用点用例里 `graphDefinitionVersion.create` 没被调；`saveSource` 是 `undefined`。

- [ ] **Step 5: 实现**

`graph-versions.ts`：`recordGraphVersion` 是一层 try / catch 包着「读图行 → 读最新一版 → 不同才写 → 清理」，拆成三个各不超过 20 行的私有函数；告警文案带图 id 与来源（`记版本失败` 与「清理旧版失败」分得清）。

`graph.repo.ts`：

- `GraphCreateParams` 加 `saveSource?: "ai"`（带一句注释：只是版本历史里显示的来源标签）。
- `createGraph(p, userId, source = saveSourceOf(p))`：`create` 之后 `await recordGraphVersion(row.id, userId, source)`。
- `updateGraph` 拆两段——本体只剩「归属校验 → `writeGraphUpdate` → 记一版 → 返回」，`writeGraphUpdate(id, p, userId)` 是「校验并规范化 → 带乐观锁落库 → 读回」（`VERSION_CONFLICT` 的语义与注释原样跟过去）。
- 导入包那一处 `this.createGraph({…}, userId, "import")`。
- 构造函数里 `makeWorkflowWriteTool` 的依赖加 `onSaved: (info) => recordGraphVersion(info.id, info.userId, "tool")`。
- `deleteGraph` 的事务里、删图行之前加 `await tx.graphDefinitionVersion.deleteMany({ where: { graphId: id } })`；头注释的「手工级联」清单补上版本行。
- 文件头注释补一句：两个写入点落库后各记一版（`graph-versions.ts`）。

`create-workflow.ts`：依赖加 `onSaved`；`makeWorkflowWriteTool` 的参数类型抽成 `interface WorkflowWriteDeps`；两处 `deps.notify?.()` 换成 `await afterGraphWritten(deps, { id, userId })`——先 `await deps.onSaved?.(info)`、再 `deps.notify?.()`（次序不能反：广播会让界面来取版本列表）。

`GraphEditorView.tsx`：`persistAiApplied` 的 `GraphApi.update` 参数加 `saveSource: "ai"`。

类型单份放在渲染层（主进程 `import type`，先例 `graph-run-presets.ts` 对 `RunPresetsValue` 的做法）：本任务先在 `DR/api/orchestration.api.ts` 加 `export type GraphVersionSource = "human" | "ai" | "tool" | "import" | "rollback";` 与 `GraphCreateParams` 的 `saveSource?: "ai"`；`DE/graph-versions.ts` 里 `import type` 后再导出 `GraphVersionSource`（`graph.repo.ts` 与任务 4 从这里取）。

- [ ] **Step 6: 跑一遍确认绿**（命令同 Step 4；Expected: PASS）

- [ ] **Step 7: `npm run typecheck`（仓库根）**（Expected: 0 错误）

- [ ] **Step 8: Commit**

```bash
git add apps/tianshu-desktop/electron apps/tianshu-desktop/src-react apps/tianshu-desktop/tests/ai
git commit -m "feat(graph): 图每变一次记一版——两个写入点落库后记版本（手工 / AI 编排 / 对话中的助手 / 导入），每个图留 50 版，删图连带删版本"
```

---

### Task 4: 主进程——三个通道、恢复；渲染层 API

**Files:**
- Modify: `DE/graph-versions.ts`（列表、详情、恢复、登记函数）
- Modify: `DE/graph.repo.ts:205-247`（构造函数末尾调一次登记函数）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts:329-343`（`IPC_INVOKE_ALLOWLIST`）
- Modify: `DR/api/orchestration.api.ts:97-105`（类型）、`:202-211`（`update` 的远程分支）、`:249` 之后（三个方法）
- Test: `TESTS/graph-versions.test.ts`、`TESTS/graph-repo.test.ts`、`apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`、`TESTS/graph-api-save-source.test.ts`（新建）

**Interfaces:**
- Consumes: 任务 2 的 `diffGraphVersions` / `summarizeGraphVersionDiff` / 类型；任务 3 的 `updateGraph(id, p, userId, source)`。
- Produces:

```ts
// DR/api/orchestration.api.ts（类型单份；主进程 import type）
export type { GraphVersionDiff, GraphVersionSummary } from "@tianshu/core/graph-version-diff";
// GraphVersionSource 任务 3 已加在本文件；主进程 DE/graph-versions.ts 再导出它
/** 列表的一行（最新在前）。summary：相对前一版的变化摘要；第 1 版、上一版不是紧邻的前一版、
 *  或有一版解析不了时为 null */
export interface GraphVersionListItem {
  id: number;
  version: number;
  source: GraphVersionSource;
  name: string;
  description: string | null;
  createdAt: string; // ISO
  nodeCount: number;
  summary: GraphVersionSummary | null;
}
/** 某一版：元信息与相对前一版的完整差异（diff 为 null 的三种情况同上） */
export interface GraphVersionDetail {
  id: number;
  version: number;
  source: GraphVersionSource;
  name: string;
  description: string | null;
  createdAt: string;
  nodeCount: number;
  diff: GraphVersionDiff | null;
}
GraphApi.graphVersions(id: number): Promise<GraphVersionListItem[]>
GraphApi.graphVersionGet(id: number, versionId: number): Promise<GraphVersionDetail | null>
GraphApi.graphVersionRollback(id: number, versionId: number, expectedVersion: number): Promise<GraphRecord>
// DE/graph-versions.ts
export type GraphUpdater = (id: number, p: GraphUpdateParams, userId: number, source: GraphVersionSource) => Promise<GraphRecord>;
export async function listGraphVersions(graphId: number, userId: number): Promise<GraphVersionListItem[]>;
export async function getGraphVersion(graphId: number, versionId: number, userId: number): Promise<GraphVersionDetail | null>;
export async function rollbackGraphVersion(graphId: number, versionId: number, expectedVersion: number, userId: number, updateGraph: GraphUpdater): Promise<GraphRecord>;
/** 由仓库构造函数调一次：登记三个通道，把 updateGraph 交进来（恢复复用它的乐观锁） */
export function registerGraphVersionHandlers(deps: { updateGraph: GraphUpdater }): void;
```

通道（都是 `handleUser`，位置参数）：

| 通道 | 入参 | 行为 |
|---|---|---|
| `orchestration:graphVersions` | `graphId` | 先验图归属（不是本人的抛 `graph <id> not found`，与 `assertGraphOwned` 同一句），再取该图全部版本行、按 version 升序，逐条与上一行比出摘要，出参新的在前 |
| `orchestration:graphVersionGet` | `graphId`、`versionId` | 归属同上；版本行 `where: { id: versionId, graphId, userId }`；不在回 `null`；`diff` 是它与上一版（`version - 1`，不在就是 `null`）的完整差异 |
| `orchestration:graphVersionRollback` | `graphId`、`versionId`、`expectedVersion` | 归属同上 → 取版本行（不在抛 `GRAPH_VERSION_NOT_FOUND`）→ 快照过 `validateGraph`（不过抛 `GRAPH_VERSION_INVALID:<码>`）→ `updateGraph(graphId, { name, description: target.description ?? undefined, graphJson, version: expectedVersion }, userId, "rollback")` → 返回图记录 |

三个通道的数字入参都要是正整数，否则抛错、不碰库（本文件里一个小校验函数）。摘要与差异的算法：`graphJson` 解析成对象且 `nodes` / `edges` 都是数组才算解析得出；解析不出的那一版摘要与差异都是 `null`（计划期裁定 8）；`nodeCount` 取解析得出的节点数，解析不出是 0。

- [ ] **Step 1: 通道的用例（RED）**

`TESTS/graph-versions.test.ts` 的替身加 `handleUser` 的登记表（照 `TESTS/graph-repo.test.ts:72-80` 的 `channelHandlers`）与 `ipc-user` 的模块替身。用例：

- `列表新的在前、带摘要；第 1 版没有摘要；上一版不是紧邻的前一版（漏记过一版）时摘要为 null`
- `有一版的图解析不了：那一版的摘要与差异都是 null`
- `详情带完整差异；第 1 版的 diff 为 null；版本不存在或不是本人的回 null`
- `三个通道都校验归属——别人的图一律拒绝，同一个 not found，不泄露存在性`
- `恢复：经 updateGraph 带乐观锁版本号与来源 rollback，返回它给的图记录`
- `恢复：版本不在抛 GRAPH_VERSION_NOT_FOUND；快照过不了校验抛 GRAPH_VERSION_INVALID:<码>，且不调 updateGraph`
- `坏入参（0、负数、小数、字符串）抛错，不碰库`

`TESTS/graph-repo.test.ts`：`三个版本通道登记在案；恢复走仓库的 updateGraph（库里版本号过期时 VERSION_CONFLICT 原样上抛；成功时记一版来源 rollback）`——`new GraphRepository()` 后从 `channelHandlers` 取 `orchestration:graphVersionRollback` 的处理器直接调。

- [ ] **Step 2: 白名单与 API 的用例（RED）**

`tests/commons/ipc-channels.test.ts`：照 `:341-349` 加 `it("版本历史的三个通道放行（工作流版本历史批）", …)`，三个通道名断言 `isInvokeAllowed` 为真；既有的「主进程里用字面量登记的 invoke 通道都在白名单里」会自己红。

新建 `TESTS/graph-api-save-source.test.ts`（替身：`@/lib/ipc` 的 `invoke`、`@/domains/ai/host-routing/remote-catalog` 的 `remoteGraphSave`；主机用 `useHostStore.getState().switchHost` 切）：

- `本机：update 原样把 saveSource 交给主进程`——`invoke` 收到 `("orchestration:update", 5, { name, graphJson, version: 2, saveSource: "ai" })`。
- `远程：请求体不带 saveSource`——`remoteGraphSave` 收到的对象恰是 `{ name, graphJson, version: 2, id: 5 }`。
- `三个版本通道在本机放行、在远程主机下拒绝`——远程下三个方法都 reject，`invoke` 不被调。

- [ ] **Step 3: 跑一遍确认红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-versions.test.ts tests/ai/graph-repo.test.ts tests/ai/graph-api-save-source.test.ts tests/commons/ipc-channels.test.ts`
Expected: FAIL——函数不存在、通道没登记 / 不在白名单、`GraphApi.graphVersions` 不是函数。

- [ ] **Step 4: 实现**（按接口与表；`registerGraphVersionHandlers` 超过 20 行就按通道拆成三个登记小函数）

`graph.repo.ts` 构造函数里、`this.registerHandlers()` 之后：`registerGraphVersionHandlers({ updateGraph: (id, p, userId, source) => this.updateGraph(id, p, userId, source) })`（放在类里面才够得着私有的 `updateGraph`）。

`GraphApi.update` 的远程分支改成逐字段组请求体：`remoteGraphSave({ name: params.name, description: params.description, graphJson: params.graphJson, version: params.version, id }, connId)`。三个新方法各 `rejectOnRemote("版本历史")` 后 `invoke`。

- [ ] **Step 5: 跑一遍确认绿**（命令同 Step 3；Expected: PASS）

- [ ] **Step 6: `npm run typecheck`（仓库根）**（Expected: 0 错误）

- [ ] **Step 7: Commit**

```bash
git add apps/tianshu-desktop/electron apps/tianshu-desktop/src-react apps/tianshu-desktop/tests
git commit -m "feat(graph): 版本历史的三个通道——列表（带摘要）、详情（带差异）、恢复到某一版（带乐观锁、来源 rollback）"
```

---

### Task 5: 渲染层——纯函数与文案键

**Files:**
- Create: `DR/lib/graph-version-view.ts`
- Modify: `DR/lib/graph-editor-model.ts:506-510` 之后（加 `reloadedJsonText`）
- Modify: `CHAT_JSON`（`orchestration` 下加 `versions` 一整块——本批界面要用的键一次加齐）
- Test: `TESTS/graph-version-view.test.ts`（新建）、`TESTS/graph-editor-model.test.ts`

**Interfaces:**
- Consumes: 任务 4 的类型 `GraphVersionSource` / `GraphVersionSummary`；任务 2 的 `canonicalJsonValue`（`describeInputSchemaChange` 比输入变量用它）。
- Produces:

```ts
// DR/lib/graph-version-view.ts
export const graphVersionsKey = (graphId: number): readonly unknown[] => ["orchestration", "versions", graphId];
export const graphVersionKey = (graphId: number, versionId: number): readonly unknown[] => ["orchestration", "version", graphId, versionId];
/** 来源 → 文案 key（chat:orchestration.versions.source.<source>） */
export function versionSourceKey(source: GraphVersionSource): string;
/** 相对上一版的变化摘要（一句话）：节点三类 → 连线三类 → 图信息，只出非零的 */
export function describeVersionSummary(t: TFunction, summary: GraphVersionSummary): string;
/** 差异里一个值的显示文本：单行 JSON；超过 max 个字符留首尾、中间用省略号；undefined 显示「—」 */
export function clipDiffValue(value: unknown, max?: number): string;
/** 输入变量的变化：新增 / 删除 / 改动各是哪些键（规范形比） */
export function describeInputSchemaChange(prev: unknown, next: unknown): { added: string[]; removed: string[]; changed: string[] };
/** 恢复失败的文案：冲突 / 快照过不了校验 / 版本已不在各一句，其余交 mapIpcError */
export function mapRestoreError(e: unknown, t: TFunction): string;
/** 恢复失败之后要不要让图与版本的查询失效（冲突与版本已不在要） */
export function shouldRefreshAfterRestoreError(e: unknown): boolean;
// DR/lib/graph-editor-model.ts
/** 重载后 JSON 文本框该不该换：文本框的内容（按解析后的内容比，不看排版）与重载后的图不同
 *  才换，返回该换成的文本；相同回 null */
export function reloadedJsonText(loaded: GraphJson, jsonRaw: string): string | null;
```

`describeVersionSummary` 的次序与分隔符照 `DR` 旁边 uitest 的 `src-react/domains/ai/uitest/lib/version-diff-view.ts`（`sep` / `listSep` 随语言走；一段都没有出「没有变化」；带 `{{n}}` 的键不走复数形式）。

`reloadedJsonText`：`next = canonicalJson(JSON.stringify(loaded))`；`canonicalJson(jsonRaw) === next` 回 `null`（文本框解析不了时 `canonicalJson` 原样返回，自然算不同）。

文案键（zh-CN / en-US；放在 `orchestration` 下，与 `drawer` 平级）：

| 键 | zh-CN | en-US |
|---|---|---|
| `open` | 历史版本 | Version history |
| `title` | 历史版本 | Version history |
| `loading` | 正在读取版本历史… | Loading version history… |
| `loadFailed` | 版本历史读取失败：{{message}} | Failed to load version history: {{message}} |
| `empty` | 这个工作流还没有版本记录 | This workflow has no versions yet |
| `versionLabel` | 第 {{version}} 版 | Version {{version}} |
| `current` | 当前 | Current |
| `noSummary` | — | — |
| `first` | 这是第一个版本，没有可对照的上一版 | This is the first version — there is no earlier version to compare with |
| `noCompare` | 有一版的内容解析不了，无法对照 | One of the two versions cannot be parsed, so they cannot be compared |
| `detailFailed` | 这一版的差异读取失败：{{message}} | Failed to load this version: {{message}} |
| `versionGone` | 这一版已不在了，列表已刷新 | This version no longer exists; the list has been refreshed |
| `restore` | 恢复到此版本 | Restore this version |
| `restoreLatest` | 这就是当前内容 | This is the current content |
| `restoreSaveFirst` | 先保存或放弃当前修改 | Save or discard your changes first |
| `restoreTitle` | 恢复到第 {{version}} 版？ | Restore version {{version}}? |
| `restoreBody` | 当前内容会被第 {{version}} 版替换，并记为一个新版本；已有的版本记录都还在。 | The current content will be replaced by version {{version}} and saved as a new version. Earlier versions are kept. |
| `restoreConfirm` | 恢复 | Restore |
| `restored` | 已恢复到第 {{version}} 版 | Restored version {{version}} |
| `restoreInvalid` | 这一版的内容按现在的规则校验不通过，恢复不了 | This version no longer passes validation and cannot be restored |
| `changeRow` | {{field}}：{{before}} → {{after}} | {{field}}: {{before}} → {{after}} |
| `edgeLine` | {{from}} → {{to}} | {{from}} → {{to}} |
| `source.human` | 手工保存 | Saved |
| `source.ai` | AI 编排 | AI panel |
| `source.tool` | 对话中的助手 | Chat assistant |
| `source.import` | 导入 | Imported |
| `source.rollback` | 恢复 | Restored |
| `summary.nodesAdded` | 新增 {{n}} 个节点 | {{n}} nodes added |
| `summary.nodesRemoved` | 删除 {{n}} 个节点 | {{n}} nodes removed |
| `summary.nodesChanged` | 修改 {{n}} 个节点 | {{n}} nodes changed |
| `summary.edgesAdded` | 新增 {{n}} 条连线 | {{n}} connections added |
| `summary.edgesRemoved` | 删除 {{n}} 条连线 | {{n}} connections removed |
| `summary.edgesChanged` | {{n}} 条连线条件变化 | {{n}} connections re-routed |
| `summary.graph` | 改了{{fields}} | Changed: {{fields}} |
| `summary.none` | 没有变化 | No changes |
| `summary.sep` | ， | `, ` |
| `summary.listSep` | 、 | `, ` |
| `field.name` | 名称 | Name |
| `field.description` | 描述 | Description |
| `field.inputSchema` | 输入变量 | Input variables |
| `field.endPosition` | END 节点位置 | END node position |
| `diff.graphTitle` | 图信息 | Graph info |
| `diff.nodesTitle` | 节点变化 | Node changes |
| `diff.edgesTitle` | 连线变化 | Connection changes |
| `diff.added` | 新增 | Added |
| `diff.removed` | 删除 | Removed |
| `diff.changed` | 修改 | Changed |
| `diff.edgeAdded` | 新增 | Added |
| `diff.edgeRemoved` | 删除 | Removed |
| `diff.edgeChanged` | 条件 {{before}} → {{after}} | Condition {{before}} → {{after}} |
| `diff.inputsAdded` | 新增 {{names}} | Added: {{names}} |
| `diff.inputsRemoved` | 删除 {{names}} | Removed: {{names}} |
| `diff.inputsChanged` | 改动 {{names}} | Changed: {{names}} |
| `diff.none` | 没有变化 | No changes |

（重试与取消用现成的 `common:retry`、`common:cancel`。）

- [ ] **Step 1: 写失败的用例**

`TESTS/graph-version-view.test.ts`（真实 i18n——`import "../../src-react/i18n"`，先例 `TESTS/run-presets.test.ts` 的双语断言）：

- `两个查询键`——`graphVersionsKey(7)` 是 `["orchestration", "versions", 7]`、`graphVersionKey(7, 12)` 是 `["orchestration", "version", 7, 12]`。
- `摘要一句话：只出非零的，次序是节点、连线、图信息；全零是「没有变化」`——zh-CN 逐字断言（如「新增 2 个节点，修改 1 个节点，改了名称、输入变量」）、en-US 一条。
- `clipDiffValue：短值原样；长值留首尾；undefined 显示占位`。
- `describeInputSchemaChange：新增 / 删除 / 改动三组键`。
- `mapRestoreError：冲突、校验不通过、版本已不在各一句，其余是通用映射`；`shouldRefreshAfterRestoreError：冲突与版本已不在为真`。
- `文案键：表中每个键在 zh-CN 与 en-US 都是非空字符串，orchestration.versions 下两份语言的键集合相同`（深比较键集合）。

`TESTS/graph-editor-model.test.ts`：

- `reloadedJsonText：内容相同（排版不同）回 null；内容不同回重载后的图`；`文本框解析不了回重载后的图`。

- [ ] **Step 2: 跑一遍确认红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-version-view.test.ts tests/ai/graph-editor-model.test.ts`
Expected: FAIL——模块不存在、函数不是函数。

- [ ] **Step 3: 实现**

- [ ] **Step 4: 跑一遍确认绿**（命令同 Step 2；Expected: PASS）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react apps/tianshu-desktop/tests/ai/graph-version-view.test.ts apps/tianshu-desktop/tests/ai/graph-editor-model.test.ts
git commit -m "feat(graph): 版本历史的展示纯函数与文案——查询键、来源、摘要一句话、值截断、恢复失败的文案；重载时 JSON 文本框换不换"
```

---

### Task 6: 渲染层——取数、选中与恢复的 hook

**Files:**
- Create: `DR/hooks/use-graph-versions.ts`
- Test: `TESTS/use-graph-versions.test.tsx`（新建）

**Interfaces:**
- Consumes: `GraphApi.graphVersions / graphVersionGet / graphVersionRollback`、任务 5 的键与 `mapRestoreError` / `shouldRefreshAfterRestoreError`。
- Produces:

```ts
export interface GraphVersionsState {
  versions: UseQueryResult<GraphVersionListItem[]>;
  detail: UseQueryResult<GraphVersionDetail | null>;
  /** 选中的那一行（列表没到位时 undefined） */
  selected: GraphVersionListItem | undefined;
  /** 选中的是最新一版（列表的第一行） */
  selectedIsLatest: boolean;
  select: (id: number) => void;
  restoring: boolean;
  restore: () => Promise<void>;
}
export function useGraphVersions(graphId: number, open: boolean, expectedVersion: number): GraphVersionsState;
```

规则：

- 两个查询都 `enabled: open`（关着不取数）；键是 `graphVersionsKey(graphId)` 与 `graphVersionKey(graphId, 选中行的 id)`（没有选中行时 `enabled` 为假、id 位置填 0）。键挂在 `["orchestration"]` 前缀下——图变更的失效会带着刷新。
- 选中：缺省是列表第一行（最新一版）；点过某一行就停在那一行；另选的那一版不在列表里了（被清理）回到第一行。`open` 由假变真时清掉「另选」。
- `restore`：在途守卫（ref 守卫，`restoring` 交给按钮做 `aria-disabled`）；成功 → toast `versions.restored`（带选中行的 `version`）、清掉「另选」、`await queryClient.invalidateQueries({ queryKey: ["orchestration"] })`；失败 → toast `mapRestoreError`，`shouldRefreshAfterRestoreError` 为真时同样失效。收尾（清「另选」）在 try 之外——它抛了不算恢复失败。没有选中行时不发请求。

- [ ] **Step 1: 写失败的用例**

`TESTS/use-graph-versions.test.tsx`：`orchestration.api` 模块整体替身（三个 `vi.fn`）、`sonner` 替身、真实 `QueryClientProvider`、`renderHook`——装配照 `TESTS/use-run-presets.test.tsx`。用例：

- `关着不取数；打开后取列表，缺省选中最新一版`——`graphVersions` 在 `open` 为假时没被调；为真后被调一次，`selected.id` 是第一行的。
- `点另一行：选中它并取那一版的详情；详情查询键是 graphVersionKey(graphId, id)`。
- `列表刷新后选中不变`——先选中第 3 行，`graphVersions` 回一份多了一版的新列表并重取，`selected.id` 仍是第 3 行的。
- `另选的那一版不在列表里了：回到最新一版`。
- `恢复：调 graphVersionRollback(graphId, 选中行 id, expectedVersion)；成功后 toast、失效 ["orchestration"]、选中回到最新一版`。
- `恢复带最新的 expectedVersion`——列表被别处改过之后（`rerender` 换 `expectedVersion`），`restore` 用的是新值。
- `恢复失败：冲突文案 + 失效；快照校验不通过：只 toast、不失效；恢复途中连点只发一次`。
- `关闭再打开：回到最新一版`。

- [ ] **Step 2: 跑一遍确认红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-graph-versions.test.tsx`
Expected: FAIL——找不到模块 `use-graph-versions`。

- [ ] **Step 3: 实现**（hook 本体只做组装；查询、选中、恢复各是一个不超过 20 行的小 hook / 函数）

- [ ] **Step 4: 跑一遍确认绿**（命令同 Step 2；Expected: PASS）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-versions.ts apps/tianshu-desktop/tests/ai/use-graph-versions.test.tsx
git commit -m "feat(graph): 版本历史的取数与恢复——列表与详情两个查询、缺省选中最新一版、恢复后失效并回到最新一版"
```

---

### Task 7: 渲染层——版本对话框（列表 / 差异 / 恢复）

**Files:**
- Create: `DR/components/GraphVersionsDialog.tsx`
- Create: `DR/components/graph-version-diff-pane.tsx`
- Test: `TESTS/graph-versions-dialog.test.tsx`（新建）

**Interfaces:**
- Consumes: 任务 5 的纯函数与文案、任务 6 的 `useGraphVersions`。
- Produces:

```ts
// 默认导出
export default function GraphVersionsDialog(props: {
  graphId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 编辑器没有未保存的修改——假时「恢复」禁用并说明 */
  canRestore: boolean;
  /** 恢复带的乐观锁版本号（编辑器传 record.version） */
  expectedVersion: number;
}): JSX.Element;
```

界面（`DialogContent` 用 `max-w-4xl border border-border/50 rounded-lg shadow-lg`，主体左右两栏、高约 60vh，各自滚动；关框还焦点 `useReturnFocus(open)` 交给 `DialogContent` 的 `onCloseAutoFocus`）：

- 左栏：版本列表，每行是「第 N 版」+「当前」徽标（第一行）、时间（`formatDateTime`，`DR` 旁边 `automation/lib/run-display` 里有）、来源徽标（`Badge` + `versionSourceKey`）、摘要一句（`summary` 为 `null` 时显示 `noSummary`）。行是按钮，选中行底色更深、`aria-current`。
- 右栏四态照次序：取数中转圈 → 取数失败出原因与「重试」→ 这一版已不在（详情回 `null`）出 `versionGone` → 差异面板。`diff` 为 `null` 时面板位置出 `first`（第 1 版）或 `noCompare`（解析不了、或上一版不是紧邻的前一版）。
- 差异面板 `GraphVersionDiffPane({ diff })` 三段——图信息（`changeRow`；`inputSchema` 那一项换成 `describeInputSchemaChange` 的三组）、节点变化（新增 / 删除 / 修改，修改的下面每个字段一行 `changeRow`，字段名原样）、连线变化（`edgeLine` 加状态；条件变化出 `edgeChanged`）；三段都空出 `diff.none`。
- 「恢复到此版本」在右栏底部，禁用原因写在按钮旁（不用原生 `title`）：
  - 选中的是最新一版 → 禁用 + `restoreLatest`；
  - `canRestore` 为假 → 禁用 + `restoreSaveFirst`；
  - 详情没到位、或详情查询失败 → 不出按钮（看不见内容的版本不能发起恢复）；
  - 恢复途中 → `aria-disabled`（确认框关框后焦点还得还给它）。
- 点「恢复」先过确认框（`AlertDialog`，写法照 `DR/components/graph-run-preset-select.tsx:270-300`）：标题 `restoreTitle`、正文 `restoreBody`、取消 `common:cancel`、确定 `restoreConfirm`。取消不调通道；确认后 `restore()`。对话框不随恢复成功关闭。

- [ ] **Step 1: 写失败的用例**

`TESTS/graph-versions-dialog.test.tsx`：装配照 `TESTS/graph-run-drawer.test.tsx:28-96`（`orchestration.api` 整体替身、真实 `QueryClientProvider`、真实 i18n，据 zh-CN 文案断言）。夹具：三版的列表（第 3 版 `source: "ai"`、摘要有数；第 2 版 `source: "human"`；第 1 版 `summary: null`）与第 2 版的详情（差异含名称变化、一个新增节点、一个改了 `prompt` 的节点、一条条件变化的连线）。用例：

- `列表渲染版本号、时间、来源徽标、摘要；第 1 版的摘要格是「—」；第一行带「当前」`。
- `缺省选中最新一版；点第 2 版选中它，右栏出差异三段（图信息 / 节点变化 / 连线变化）与逐字段的改前改后`。
- `最新一版的恢复按钮禁用，旁边是「这就是当前内容」`。
- `canRestore 为假：按钮禁用，旁边是「先保存或放弃当前修改」`。
- `详情读取失败：右栏出原因与重试、不出恢复按钮；点重试再取一次`。
- `详情回 null：出「这一版已不在了」，不出恢复按钮`。
- `第 1 版：右栏出「这是第一个版本…」`。
- `列表首载失败出原因与重试；空列表出空态`。
- `恢复走确认框：取消不调通道；确认后调 graphVersionRollback(graphId, 选中行 id, expectedVersion)，成功后 toast「已恢复到第 2 版」、失效 ["orchestration"]、对话框还开着、选中回到最新一版`。
- `恢复撞上版本冲突：toast「工作流已在其他位置被修改…」；快照校验不通过：toast「这一版的内容按现在的规则校验不通过，恢复不了」`。
- `open 为假时不取数`。

- [ ] **Step 2: 跑一遍确认红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-versions-dialog.test.tsx`
Expected: FAIL——找不到模块 `GraphVersionsDialog`。

- [ ] **Step 3: 实现**（组件拆到每个函数不超过 20 行：对话框壳、列表行、右栏四态、差异面板三段、恢复栏、确认框各自一个函数）

- [ ] **Step 4: 跑一遍确认绿**（命令同 Step 2；Expected: PASS）

- [ ] **Step 5: `npm run typecheck`（仓库根）与 eslint**（动过的文件；Expected: 0 错误）

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphVersionsDialog.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-version-diff-pane.tsx apps/tianshu-desktop/tests/ai/graph-versions-dialog.test.tsx
git commit -m "feat(graph): 编辑器的「历史版本」对话框——版本列表、两版的差异（图信息 / 节点 / 连线）、恢复到此版本"
```

---

### Task 8: 编辑器——入口按钮、有没有未保存的修改、JSON 模式下跟着重载

**Files:**
- Modify: `DR/views/GraphEditorView.tsx:1-14`（文件头）、`:531-557`（装载 effect）、`:640-644`（`canSave` 旁）、`:1328-1337`（工具栏）、`:1606-1610` 附近（弹窗挂载处）
- Test: `TESTS/graph-editor-view.test.tsx`

**Interfaces:**
- Consumes: `GraphVersionsDialog`（任务 7）、`reloadedJsonText`（任务 5）、`useHostStore`（`@/domains/ai/host-routing/host.store`）。
- Produces（本文件内）:
  - 模块级纯函数 `loadedStateOf(record: GraphRecord): { healed: GraphJson; baseline: DraftSnapshot }`——「库内记录 → 装载态」（存量图自愈的归一在里面）。
  - 装载 effect 末尾：`mode === "json"` 时 `reloadedJsonText(healed, jsonRaw)` 不是 `null` 就 `setJsonRaw`。
  - `const draftDirty = draftChanged({ name, description, graphJson: currentJson }, baseline)`；`canSave = !saving && draftDirty`；对话框的 `canRestore={!draftDirty}`。

行为：

- 工具栏「运行历史」旁边多一颗「历史版本」（`GitBranch` 图标）：`disabled={isNew}`；远程主机（`useHostStore((s) => s.activeHost.kind === "remote")`）下整颗不出。
- 对话框：`graphId`、`open` / `onOpenChange`（新 state `versionsOpen`）、`canRestore={!draftDirty}`、`expectedVersion={record?.version ?? 0}`。
- 装载 effect 的依赖数组补 `mode` 与 `jsonRaw`——`initKeyRef` 的守卫让多跑的那几次直接返回。JSON 模式下文本框解析不了时同样被换成重载后的内容（与画布同口径：外部改动到来时未保存的草稿被重载覆盖）。

- [ ] **Step 1: 写失败的用例**

`TESTS/graph-editor-view.test.tsx` 里把 `GraphVersionsDialog` 换成捕获入参的替身（照 `:86-104` 的 `GraphAiPanel` 替身，`versionsDialogProps` 入 `vi.hoisted`；`afterEach` 清空），加 describe「GraphEditorView 历史版本入口」。用例：

- `已有图出「历史版本」按钮，点开把 open 交给对话框；新建图时按钮禁用`。
- `远程主机下不出这颗按钮`（`useHostStore.getState().switchHost({ kind: "remote", connId: "c1" })`，用例末切回 `{ kind: "local" }`）。
- `canRestore：没有未保存的修改为真；改了名称为假；保存成功后回到真`。
- `expectedVersion 是图记录的版本号`。
- `JSON 模式下外部改动到来（含恢复）：文本框换成重载后的内容，保存钮回到禁用`——路由到已有图、切到 JSON 模式，把 `graphsList.current` 换成内容不同、`version` 加一的记录后 `rerender`。
- `JSON 模式下自己保存成功后：重载不改文本框的排版`——保存的回包是紧凑的 JSON、随后列表记录里同一份图是两空格缩进的，文本框仍是保存回包的那一份。
- `JSON 模式下文本框有未保存的修改时来了外部改动：文本框被换成重载后的内容`。

- [ ] **Step 2: 跑一遍确认红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-editor-view.test.tsx`
Expected: FAIL——找不到「历史版本」按钮、`versionsDialogProps.current` 是 `null`、JSON 文本框没变。

- [ ] **Step 3: 实现**（装载 effect 改成「守卫 → `loadedStateOf` → 四个 setter → JSON 同步」，回到 20 行内；`loadedStateOf` 放在 `issueNodeId` 旁的模块级）

- [ ] **Step 4: 跑一遍确认绿**（命令同 Step 2；Expected: PASS——既有用例一个不动）

- [ ] **Step 5: `npm run typecheck`（仓库根）与 eslint**（Expected: 0 错误）

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphEditorView.tsx apps/tianshu-desktop/tests/ai/graph-editor-view.test.tsx
git commit -m "feat(graph): 编辑器加「历史版本」入口；有未保存的修改时不能恢复；JSON 模式下图重载时文本框跟着换"
```

---

### Task 9: 文档、漂移基线与整批收尾

**Files:**
- Modify: `docs/update-log.md`（`## Unreleased` 最上面加一条）
- Modify: `docs/user-manual.md:844-850`（§13.7 之后加一小节「历史版本」）
- Modify: `docs/superpowers/specs/2026-12-24-graph-version-history-design.md`（末尾新开一节「执行期补充」）
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（`graph-repository` 那一对的基线与备注）
- Modify: `docs/architecture/complexity-budget.md`（执行期新记的欠账——有才改）

**Interfaces:** 无（只动文档与基线）。

- [ ] **Step 1: 更新日志**

`## Unreleased` 最上面加一条英文条目：编辑器有了「历史版本」——每次保存（手工、AI 编排面板、对话里的助手、批量导入）留一份完整快照、每个工作流留最近 50 版；对话框里看每次改了什么、恢复到任意一版（恢复会记成一个新版本；有未保存的修改时要先保存或放弃）；升级前已有的工作流从下一次保存开始记版本；远程主机上的工作流暂不支持。界面文案用直双引号引。

- [ ] **Step 2: 用户手册**

§13.7 之后加「历史版本」一小节：入口在哪、列表每行是什么、差异怎么看、恢复会发生什么（新版本、旧记录都还在、有未保存修改时先处理）、每个工作流留 50 版、升级前已有的工作流从下一次保存开始有版本记录、只在本机。界面上的名字用「」引。

- [ ] **Step 3: 设计文档回写**

设计文档末尾新开「执行期补充（2026-12-27）」：把本计划「计划期裁定」十三条逐条写进去（各补一句为什么；第 13 条要明说设计 §5.1 的基线回填、§5.1 表里与 §5.2 类型里的 `baseline`、§7 批次 1 的「含基线回填」、§8 验证 1 的后半句都不再成立），另记：三个通道的入参出参最终形态、错误码 `GRAPH_VERSION_NOT_FOUND` / `GRAPH_VERSION_INVALID`、迁移步骤 id `graph-version-history` 是 v22、验证口径（按 2026-12-27 的约定只跑改动面的门：改动到的测试文件 + typecheck + lint、共享包的单测与 build、`check:drift`；不再跑桌面全量对照与真浏览器 E2E）。

- [ ] **Step 4: 漂移基线**

Run: `cd /d/workspace/Tianshu && npm run check:drift`
Expected: 只报 `graph-repository` 这一对超容差（`graph.repo.ts` 是这一对的桌面半边——本批是有意的桌面单侧增量，服务端没有版本历史）。逐行看完增量确实只是版本历史的接线（记版本的调用、`saveSource`、`writeGraphUpdate` 的拆分、`onSaved`、删除级联一行、登记函数一行调用）之后：

Run: `cd /d/workspace/Tianshu && npm run check:drift -- --rebase`
Expected: 退出码 0；`drift-manifest.json` 里 `graph-repository` 的 `baselineLines` 变成新值。在该对的 `note` 末尾追加一句（照前几批的写法）：日期、批名、增量是什么、desktop 单侧、逐行复核无逻辑漂移。

再跑 `npm run check:drift` 确认 0 告警。

- [ ] **Step 5: Commit**

```bash
git add docs packages/tianshu-core/scripts/drift-manifest.json
git commit -m "docs(graph): 工作流版本历史——更新日志、用户手册、设计文档的执行期补充；graph-repository 的漂移基线过账"
```

- [ ] **Step 6: 整批的门（改动面——2026-12-27 口径）**

```bash
cd /d/workspace/Tianshu && npm run typecheck
cd /d/workspace/Tianshu && npm run lint
cd /d/workspace/Tianshu && npm run check:drift
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/uitest/e2e-uitest-graph.test.ts
```

Expected: typecheck 0 错误、lint 0 错误、drift 0 告警；`e2e-uitest-graph.test.ts` 只允许那一条已知的 Windows 路径分隔符常红（闭包遍历自检）——其余条目全绿，说明新模块没进 uitest E2E 的模块图。守卫若报新模块进了模块图，按该测试头注释的规矩在 `tests/ai/uitest/e2e-uitest-smoke.ts` 的 `coreSubpaths` 登记，并在报告里写明。**不跑**桌面全量 vitest 对照与真浏览器 E2E。

---

## 收尾（控制器）

- 整分支终审（fable；包大就按领域拆）、一次修复波、范围化复审——照旧。
- 门（改动面，2026-12-27 口径）：各任务已各自跑过改动到的测试文件、`npm run typecheck`、`npm run lint`、共享包的单测与 `npm --prefix packages/tianshu-core run build`、`npm run check:drift`；修复波之后控制器把这几项对着最终树合并再跑一遍。**不再是固定动作**：桌面全量 vitest 对照、真浏览器 E2E、服务端 `sync:core` 与 tsc、移动端 typecheck、`vite build`（本批不改它们守的那一面）。
- 全部提交已在本地 `main` 上（不切功能分支、不合并）；**不推送**——用户只授权过那一次「推送 main」。
- 批次收尾后控制器改根 `CLAUDE.md`：数据库版本 21 → 22、v22 的说明、表总数 41 → 42 与 `graphDefinitionVersion` 一行；`orchestration` 域补一句版本历史的落点。再更新台账 `workflow-backlog-tracker.md`（6c 改 ✅、裁定与延后项的落盘位置、人眼清单）。

## 人眼清单（自动测试没覆盖的外观与手感；留给用户目视）

1. 编辑器工具栏：「历史版本」与「运行历史」并排的样子（中、英各看一次）；新建图时它是灰的。
2. 对话框：左列表、右差异的布局与各自滚动；长名称、长提示词在差异里的截断。
3. 恢复：确认框的文案；恢复后画布重载、对话框里选中回到最新一版、右栏是「上一版 → 恢复后的版本」。
4. JSON 模式下恢复：文本框换成恢复后的内容、保存钮是灰的。
5. 远程主机下编辑器没有「历史版本」。
6. 五种来源徽标各见一次（手工保存 / AI 编排 / 对话中的助手 / 导入 / 恢复）。
7. 只挪了节点位置的一版：摘要与差异里如实出现「position」。
8. 有未保存的修改时打开对话框：「恢复到此版本」是灰的、旁边写着先保存或放弃。
