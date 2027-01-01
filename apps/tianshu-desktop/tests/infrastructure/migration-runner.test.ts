/**
 * AR-T2 S1（spec 2026-12-05-audit-remediation §2）：迁移 runner 真库重放
 * ——全新库全量 / 幂等重跑零步骤 / 失败中止落账断点续跑。mock 形态沿
 * migration-registry.test.ts（PrismaClient raw 面 + db_version 模型面
 * 绑定真库——db_version 表由 runner 的 initTable 落，与 v1 快照职责
 * 分界一致）。
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataRoot = path.join(os.tmpdir(), `tianshu-mig-runner-${process.pid}`);
process.env.TIANSHU_DATA_ROOT = dataRoot;

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => dataRoot),
    getAppPath: vi.fn(() => dataRoot),
    isPackaged: true,
  },
}));

vi.mock("../../electron/commons/sqlite-stmt-cache", () => ({}));
vi.mock("@prisma/adapter-better-sqlite3", () => ({
  PrismaBetterSqlite3: class MockPrismaBetterSqlite3 {
    constructor(public url: string) {}
  },
}));

let Database: typeof import("better-sqlite3").default;
try {
  const mod = await import("better-sqlite3");
  Database = ((mod as { default?: unknown }).default ??
    mod) as typeof import("better-sqlite3").default;
  const probe = new Database(":memory:");
  probe.close();
} catch {
  Database = undefined as unknown as typeof import("better-sqlite3").default;
}

const realDb = vi.hoisted(() => ({
  current: null as unknown as import("better-sqlite3").Database,
}));

vi.mock("../../electron/generated/prisma/client", () => ({
  PrismaClient: class MockPrismaClient {
    $queryRawUnsafe = vi.fn(async (sql: string) =>
      realDb.current.prepare(sql).all(),
    );
    $executeRawUnsafe = vi.fn(async (sql: string) => {
      realDb.current.prepare(sql).run();
      return 0;
    });
    db_version = {
      findFirst: vi.fn(async () => {
        const rows = realDb.current
          .prepare("SELECT version FROM db_version ORDER BY id DESC LIMIT 1")
          .all() as Array<{ version: number }>;
        return rows.length ? rows[0] : null;
      }),
      create: vi.fn(async ({ data }: { data: { version: number } }) => {
        realDb.current
          .prepare("INSERT INTO db_version (version) VALUES (?)")
          .run(data.version);
        return data;
      }),
    };
  },
}));

const { runMigrations } =
  await import("../../electron/infrastructure/migrations/runner");
const { MIGRATIONS } =
  await import("../../electron/infrastructure/migrations/registry");
import { TESTCASE_CENTRAL_UNIQUE_INDEX } from "../../electron/infrastructure/migrations/constants";
import type { Migration } from "../../electron/infrastructure/migrations/registry";

const FINAL = MIGRATIONS[MIGRATIONS.length - 1]!.version;

/** 可真跑注册表：v16（cleanupGraphRunSessions）走 prisma 模型面（本 mock
 *  仅 raw 面 + db_version），以同 id no-op 替身——其语义由
 *  tests/commons/cleanup-graph-run-sessions.test.ts 专属分守；其余步骤
 *  （raw SQL 的 ensure 收编面）全部真跑。 */
const RUNNABLE: readonly Migration[] = MIGRATIONS.map((m) =>
  m.version === 16
    ? {
        ...m,
        up: async () => {
          /* stub：模型面步骤，见上注 */
        },
      }
    : m,
);

const tableExists = (name: string): boolean =>
  (
    realDb.current
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
      .all(name) as Array<{ name: string }>
  ).length > 0;

const currentVersion = (): number | null => {
  const rows = realDb.current
    .prepare("SELECT version FROM db_version ORDER BY id DESC LIMIT 1")
    .all() as Array<{ version: number }>;
  return rows.length ? rows[0]!.version : null;
};

/** 本文件开过的真库句柄。openFreshDb 每次换一个新库、不关旧的（用例只认
 *  realDb.current）——都记在这里，收尾时逐个关 */
const openedDbs: Array<import("better-sqlite3").Database> = [];

const openFreshDb = async (suffix: string): Promise<void> => {
  const dbFile = path.join(dataRoot, suffix, "database", "local.db");
  await fs.mkdir(path.dirname(dbFile), { recursive: true });
  realDb.current = new Database(dbFile);
  openedDbs.push(realDb.current);
};

// 本文件的 dataRoot 压过了全局 setup 的隔离根，而 setup 的 afterAll 只删它自己
// 那一个——这里不删，每跑一轮就漏一个目录。删之前先关真库句柄：Windows 上
// SQLite 打开的文件不许删（EBUSY），不关的话 rm 整个目录被拒、目录照漏。挂在
// describe 外：describe 被 skipIf 跳过时数据根仍由 import 链的 ensureTianshuData
// 建了出来，一样要删
afterAll(async () => {
  for (const db of openedDbs) {
    db.close();
  }
  // 删不掉只是多留一个临时目录，不该让测试文件报红
  await fs
    .rm(dataRoot, { recursive: true, force: true })
    .catch(() => undefined);
});

describe.skipIf(!Database)("AR-T2 迁移 runner（真库重放）", () => {
  it("全新库：0 → 终版全量重放，逐步落账、v2 产物在场", async () => {
    await openFreshDb("app");
    const result = await runMigrations(FINAL, RUNNABLE);
    expect(result.from).toBe(0);
    expect(result.to).toBe(FINAL);
    expect(result.applied).toEqual(MIGRATIONS.map((m) => m.id));
    // v1 基表 + v2 testCase（步骤职责边界复核）+ initTable 的 db_version
    expect(tableExists("session")).toBe(true);
    expect(tableExists("testCase")).toBe(true);
    expect(currentVersion()).toBe(FINAL);
    // 逐步落账形态：db_version 行数 = 步骤数（非单行终值）
    const rows = realDb.current
      .prepare("SELECT version FROM db_version ORDER BY id")
      .all() as Array<{ version: number }>;
    expect(rows.map((r) => r.version)).toEqual(
      MIGRATIONS.map((m) => m.version),
    );
  });

  it("幂等重跑：已达终版再跑零步骤零副作用", async () => {
    const again = await runMigrations(FINAL, RUNNABLE);
    expect(again.applied).toEqual([]);
    expect(again.from).toBe(FINAL);
    expect(again.to).toBe(FINAL);
    expect(currentVersion()).toBe(FINAL);
  });

  it("存量库升级路径（AR-T2 S2 核心）：先跑 v1..v7 模拟 db_version=7 存量库 → v8+ 幂等补跑无伤到达", async () => {
    await openFreshDb("app-3");
    await runMigrations(7, RUNNABLE);
    expect(currentVersion()).toBe(7);
    const upgraded = await runMigrations(FINAL, RUNNABLE);
    expect(upgraded.from).toBe(7);
    expect(upgraded.applied).toEqual(MIGRATIONS.slice(7).map((m) => m.id));
    expect(currentVersion()).toBe(FINAL);
    // ensure 收编步骤对存量库真实生效抽查：v10 mcpServer.oauthToken 落列
    const cols = realDb.current
      .prepare("SELECT name FROM pragma_table_info('mcpServer')")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(cols).toContain("oauthToken");
  });

  it("v18 testCase 中心缓存唯一索引（P2-2）：存量竞态双行升级清重保新 + 同键重复插入炸 + NULL centralId 多行合法（SQLite 唯一索引 NULL 语义）", async () => {
    await openFreshDb("app-v18");
    // v17 库 + 竞态存量：同 (userId, workspaceId, centralId) 双行（陈旧/新）
    // + 跨 workspace 副本（评审 I2 合法形态，不得被清）+ 私有行 NULL
    await runMigrations(17, RUNNABLE);
    const insert = realDb.current.prepare(
      "INSERT INTO testCase (userId, workspaceId, name, stepsJson, updatedAt, centralId) VALUES (?, ?, ?, '[]', ?, ?)",
    );
    const staleId = Number(
      insert.run(3, 7, "stale", "2026-12-01 00:00:00", "ct-9").lastInsertRowid,
    );
    const freshId = Number(
      insert.run(3, 7, "fresh", "2026-12-05 00:00:00", "ct-9").lastInsertRowid,
    );
    insert.run(3, 8, "cross-ws", "2026-12-02 00:00:00", "ct-9");
    const privateId = Number(
      insert.run(3, 7, "private-1", "2026-12-01 00:00:00", null)
        .lastInsertRowid,
    );
    insert.run(3, 7, "private-2", "2026-12-01 00:00:00", null);
    // 被删陈旧行的运行史（第三批 Task 3 补排）：run + 步骤结果各一，
    // 另备幸存行/私有行引用对照（不得被误动）
    const insertRun = realDb.current.prepare(
      "INSERT INTO testRun (caseId, triggerType, status, stepsSnapshotJson) VALUES (?, 'replay', 'passed', '[]')",
    );
    const staleRunId = Number(insertRun.run(staleId).lastInsertRowid);
    const freshRunId = Number(insertRun.run(freshId).lastInsertRowid);
    const privateRunId = Number(insertRun.run(privateId).lastInsertRowid);
    realDb.current
      .prepare(
        "INSERT INTO testStepResult (runId, stepIndex, stepKind, status) VALUES (?, 0, 'goto', 'passed')",
      )
      .run(staleRunId);
    // 升级到 v18：清重（保 updatedAt 最新）→ 唯一索引落库
    const upgraded = await runMigrations(FINAL, RUNNABLE);
    expect(upgraded.applied).toEqual(MIGRATIONS.slice(17).map((m) => m.id));
    const survivors = realDb.current
      .prepare(
        "SELECT name FROM testCase WHERE centralId = 'ct-9' ORDER BY workspaceId",
      )
      .all()
      .map((r) => (r as { name: string }).name);
    // 陈旧行被清、新行与跨 workspace 副本保留；私有行不动
    expect(survivors).toEqual(["fresh", "cross-ws"]);
    expect(
      realDb.current
        .prepare("SELECT COUNT(*) AS n FROM testCase WHERE centralId IS NULL")
        .get(),
    ).toEqual({ n: 2 });
    // 悬挂引用收口（Ruling：caseId NOT NULL → 改挂同键幸存行，不丢运行
    // 史；幸存/私有行引用原位不动）
    const runCaseIds = realDb.current
      .prepare("SELECT id, caseId FROM testRun ORDER BY id")
      .all() as Array<{ id: number; caseId: number }>;
    expect(runCaseIds).toEqual([
      { id: staleRunId, caseId: freshId },
      { id: freshRunId, caseId: freshId },
      { id: privateRunId, caseId: privateId },
    ]);
    expect(
      realDb.current.prepare("SELECT COUNT(*) AS n FROM testStepResult").get(),
    ).toEqual({ n: 1 });
    const indexes = (
      realDb.current.prepare("PRAGMA index_list(testCase)").all() as Array<{
        name: string;
      }>
    ).map((i) => i.name);
    expect(indexes).toContain(TESTCASE_CENTRAL_UNIQUE_INDEX);
    // 同键重复插入炸（upsertCentralCache 的 P2002 防线地基）
    expect(() =>
      insert.run(3, 7, "dup", "2026-12-06 00:00:00", "ct-9"),
    ).toThrow();
    // NULL centralId 不参与唯一冲突：私有行多行合法
    expect(() =>
      insert.run(3, 7, "private-3", "2026-12-06 00:00:00", null),
    ).not.toThrow();
  });

  it("v19 testCase.configJson 用例级配置列（EN1 工程版批 1）：v18 存量库升级后补列（TEXT 可空无默认）+ 列可写 + ensure 幂等重跑 no-op（pragma 判列短路）", async () => {
    await openFreshDb("app-v19");
    await runMigrations(18, RUNNABLE);
    // v18 库无 configJson 列（v19 起引入——EN1 存储地基）
    expect(
      realDb.current
        .prepare("SELECT name FROM pragma_table_info('testCase')")
        .all()
        .map((r) => (r as { name: string }).name),
    ).not.toContain("configJson");
    // 升级到终版（v19、v20、v21、v22、v23、v24、v25）
    const upgraded = await runMigrations(FINAL, RUNNABLE);
    expect(upgraded.applied).toEqual(MIGRATIONS.slice(18).map((m) => m.id));
    const col = (
      realDb.current.prepare("PRAGMA table_info(testCase)").all() as Array<{
        name: string;
        notnull: number;
        dflt_value: unknown;
      }>
    ).find((c) => c.name === "configJson");
    expect(col, "v19 重放后 testCase 缺 configJson 列").toBeDefined();
    // 可空无默认（null=全缺省与现状等值——schema 注释口径）
    expect(col?.notnull).toBe(0);
    expect(col?.dflt_value).toBeNull();
    // 列可写可读：配置串透传 + 缺省 NULL
    const insert = realDb.current.prepare(
      "INSERT INTO testCase (userId, workspaceId, name, stepsJson, updatedAt, configJson) VALUES (3, 7, '带配置', '[]', '2026-12-07 00:00:00', ?)",
    );
    const withCfg = Number(insert.run('{"vars":{"u":"a"}}').lastInsertRowid);
    expect(
      realDb.current
        .prepare("SELECT configJson FROM testCase WHERE id = ?")
        .get(withCfg),
    ).toEqual({ configJson: '{"vars":{"u":"a"}}' });
    const plain = Number(
      realDb.current
        .prepare(
          "INSERT INTO testCase (userId, workspaceId, name, stepsJson, updatedAt) VALUES (3, 7, '无配置', '[]', '2026-12-07 00:00:00')",
        )
        .run().lastInsertRowid,
    );
    expect(
      realDb.current
        .prepare("SELECT configJson FROM testCase WHERE id = ?")
        .get(plain),
    ).toEqual({ configJson: null });
    // 幂等：ensure 直跑第二遍（pragma 判列在场短路，ALTER 不重放不炸）
    await expect(MIGRATIONS[18]!.up()).resolves.toBeUndefined();
    expect(currentVersion()).toBe(FINAL);
  });

  it("v20（DR 批1）：v19 库升级六步（v20–v25）——两张新表、八个新列、三类回填，重跑幂等", async () => {
    await openFreshDb("app-v20");
    await runMigrations(19, RUNNABLE);
    const db = realDb.current;
    // 种子用例内容：可空内容列全给非空且随 name 取值——回填二的逐列断言
    // 才能发现可空列之间的错位（种子全 NULL 时错位查不出来）
    const caseContent = (name: string) => ({
      name,
      baseUrl: `http://${name.toLowerCase()}.example.com`,
      description: `描述 ${name}`,
      tagsJson: `["tag-${name}"]`,
      stepsJson: `[{"kind":"goto","url":"/${name}"}]`,
      configJson: `{"vars":{"who":"${name}"}}`,
    });
    const insertCase = db.prepare(
      "INSERT INTO testCase (userId, workspaceId, name, baseUrl, description, tagsJson, stepsJson, configJson, updatedAt) VALUES (@userId, 7, @name, @baseUrl, @description, @tagsJson, @stepsJson, @configJson, @updatedAt)",
    );
    const seedCase = (
      userId: number,
      name: string,
      updatedAt: string,
    ): number =>
      Number(
        insertCase.run({ userId, ...caseContent(name), updatedAt })
          .lastInsertRowid,
      );
    const caseA = seedCase(3, "A", "2026-12-01 00:00:00");
    const caseB = seedCase(4, "B", "2026-12-02 00:00:00");
    const caseC = seedCase(5, "C", "2026-12-03 00:00:00");
    const insertRun = db.prepare(
      "INSERT INTO testRun (caseId, triggerType, status, stepsSnapshotJson, finishedAt, error) VALUES (?, 'replay', ?, '[]', ?, ?)",
    );
    const runA1 = Number(
      insertRun.run(caseA, "failed", "2026-12-04 00:00:00", null)
        .lastInsertRowid,
    );
    const runA2 = Number(
      insertRun.run(caseA, "passed", "2026-12-05 00:00:00", null)
        .lastInsertRowid,
    );
    // 回填三的另两条路径挂在用例 C 上（A 的回填一断言不受扰动）：
    // 运行级 error 优先于步 detail（C1）/ 两者皆空归 unknown（C2）
    const runC1 = Number(
      insertRun.run(
        caseC,
        "error",
        "2026-12-04 00:00:00",
        "net::ERR_CONNECTION_REFUSED at http://localhost",
      ).lastInsertRowid,
    );
    const runC2 = Number(
      insertRun.run(caseC, "failed", "2026-12-05 00:00:00", null)
        .lastInsertRowid,
    );
    const insertStep = db.prepare(
      "INSERT INTO testStepResult (runId, stepIndex, stepKind, status, detail) VALUES (?, 1, 'expect', ?, ?)",
    );
    insertStep.run(
      runA1,
      "failed",
      "Timeout 30000ms exceeded waiting for locator",
    );
    // C1 的步 detail 是选择器文本——运行级 error（网络）必须优先
    insertStep.run(
      runC1,
      "failed",
      'waiting for locator "#submit" to be visible',
    );
    // C2 只有通过步——运行级 error 与失败步 detail 皆空
    insertStep.run(runC2, "passed", "ok");
    // 升级前这些列还不存在（证明下面断言到的是 v20 回填的产物）
    expect(
      db
        .prepare("SELECT name FROM pragma_table_info('testCase')")
        .all()
        .map((r) => (r as { name: string }).name),
    ).not.toContain("lastRunId");

    const upgraded = await runMigrations(FINAL, RUNNABLE);

    expect(upgraded.from).toBe(19);
    expect(upgraded.applied).toEqual(MIGRATIONS.slice(19).map((m) => m.id));
    expect(upgraded.applied).toEqual([
      "uitest-desktop-ui",
      "run-input-memory",
      "graph-version-history",
      "graph-team-library",
      "uitest-ai-judgment",
      "compaction-kept-window",
    ]);
    const col = (table: string, name: string) =>
      (
        db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
          name: string;
          notnull: number;
          dflt_value: unknown;
        }>
      ).find((c) => c.name === name);
    for (const name of ["folderId", "priority", "lastRunId", "lastRunStatus"]) {
      expect(col("testCase", name), `testCase 缺 ${name}`).toMatchObject({
        notnull: 0,
        dflt_value: null,
      });
    }
    expect(col("testCase", "version")).toMatchObject({
      notnull: 1,
      dflt_value: "1",
    });
    for (const name of ["failureCategory", "datasetIndex", "attempt"]) {
      expect(col("testRun", name), `testRun 缺 ${name}`).toMatchObject({
        notnull: 0,
        dflt_value: null,
      });
    }
    expect(tableExists("testFolder")).toBe(true);
    expect(tableExists("testCaseVersion")).toBe(true);
    const indexNames = (table: string) =>
      (
        db.prepare(`PRAGMA index_list(${table})`).all() as Array<{
          name: string;
        }>
      ).map((i) => i.name);
    expect(indexNames("testFolder")).toEqual(
      expect.arrayContaining([
        "testFolder_userId_workspaceId_parentId_name_key",
        "testFolder_userId_workspaceId_index",
      ]),
    );
    expect(indexNames("testCaseVersion")).toEqual(
      expect.arrayContaining([
        "testCaseVersion_caseId_version_key",
        "testCaseVersion_userId_caseId_index",
      ]),
    );
    // 回填一：最近结果两列（取运行 id 最大的那条已收口运行——running 不占位，
    // 过滤的专测在下一条用例）
    expect(
      db
        .prepare(
          "SELECT lastRunId, lastRunStatus, version FROM testCase WHERE id = ?",
        )
        .get(caseA),
    ).toEqual({ lastRunId: runA2, lastRunStatus: "passed", version: 1 });
    expect(
      db
        .prepare("SELECT lastRunId, lastRunStatus FROM testCase WHERE id = ?")
        .get(caseB),
    ).toEqual({ lastRunId: null, lastRunStatus: null });
    // 回填二：每个现有用例一个第 1 版——除自增 id 外 11 列逐列对照：内容
    // 六列与 userId 取自用例当前状态，createdAt 取该用例的 updatedAt（DR57）
    const expectedVersionRow = (
      caseId: number,
      userId: number,
      name: string,
      updatedAt: string,
    ) => ({
      userId,
      caseId,
      version: 1,
      source: "human",
      ...caseContent(name),
      createdAt: updatedAt,
    });
    expect(
      db
        .prepare(
          "SELECT userId, caseId, version, source, name, baseUrl, description, tagsJson, stepsJson, configJson, createdAt FROM testCaseVersion ORDER BY caseId",
        )
        .all(),
    ).toEqual([
      expectedVersionRow(caseA, 3, "A", "2026-12-01 00:00:00"),
      expectedVersionRow(caseB, 4, "B", "2026-12-02 00:00:00"),
      expectedVersionRow(caseC, 5, "C", "2026-12-03 00:00:00"),
    ]);
    // 回填三：已有失败/异常运行的归类——error 为空取第一条失败步 detail
    //（A1 → timeout）、通过运行为空（A2）、status=error 在取数面且运行级
    // error 优先于步 detail（C1 → network，不因步 detail 归 selector）、
    // 两者皆空归 unknown（C2）
    expect(
      db.prepare("SELECT id, failureCategory FROM testRun ORDER BY id").all(),
    ).toEqual([
      { id: runA1, failureCategory: "timeout" },
      { id: runA2, failureCategory: null },
      { id: runC1, failureCategory: "network" },
      { id: runC2, failureCategory: "unknown" },
    ]);
    // 幂等：直跑第二遍不抛、不多写
    await expect(MIGRATIONS[19]!.up()).resolves.toBeUndefined();
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM testCaseVersion").get(),
    ).toEqual({ n: 3 });
    expect(currentVersion()).toBe(FINAL);
  });

  it("v21（工作流列表第 3 批）：v20 存量库升级五步（v21–v25）——三列、两条只扫索引的索引、降级标记回填，重跑幂等", async () => {
    await openFreshDb("app-v21");
    await runMigrations(20, RUNNABLE);
    const db = realDb.current;
    const columns = (table: string) =>
      db
        .prepare(`SELECT name FROM pragma_table_info('${table}')`)
        .all()
        .map((r) => (r as { name: string }).name);
    // 升级前三列都不在
    expect(columns("automationRun")).not.toContain("inputJson");
    expect(columns("automationRun")).not.toContain("degraded");
    expect(columns("graphDefinition")).not.toContain("runPresetsJson");

    // 种数据：图 1 更早的一次运行没有降级节点、最新的一次有；图 2 最新的一次是
    // 失败轮（轨迹里有 fallback 字段但状态不是 success——不算降级），另有一次没有轨迹
    const insertGraph = db.prepare(
      "INSERT INTO graphDefinition (name, graphJson, version, enabled, createdAt, updatedAt) VALUES (?, '{}', 1, 1, '2026-12-01 00:00:00', '2026-12-01 00:00:00')",
    );
    insertGraph.run("有降级的图");
    insertGraph.run("失败的图");
    const insertRun = db.prepare(
      "INSERT INTO automationRun (graphId, triggerType, status, startedAt, graphTrace) VALUES (?, 'manual', ?, ?, ?)",
    );
    const entry = (status: string, withFallback: boolean) =>
      JSON.stringify([
        {
          id: "a",
          name: "A",
          status,
          startedAt: "2026-12-20T00:00:00.000Z",
          durationMs: 1,
          ...(withFallback
            ? { fallback: { code: "timeout", message: "超时" } }
            : {}),
        },
      ]);
    insertRun.run(1, "success", "2026-12-20 10:00:00", entry("success", false));
    insertRun.run(2, "failed", "2026-12-20 10:05:00", entry("failed", true));
    insertRun.run(1, "success", "2026-12-21 10:00:00", entry("success", true));
    insertRun.run(2, "success", "2026-12-21 10:00:00", null);

    const upgraded = await runMigrations(FINAL, RUNNABLE);

    expect(upgraded.from).toBe(20);
    expect(upgraded.applied).toEqual(MIGRATIONS.slice(20).map((m) => m.id));
    // 三列：inputJson / runPresetsJson 可空无默认；degraded 非空、默认 0
    const col = (table: string, name: string) =>
      (
        db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
          name: string;
          notnull: number;
          dflt_value: unknown;
        }>
      ).find((c) => c.name === name);
    expect(col("automationRun", "inputJson")).toMatchObject({
      notnull: 0,
      dflt_value: null,
    });
    expect(col("automationRun", "degraded")).toMatchObject({
      notnull: 1,
      dflt_value: "0",
    });
    expect(col("graphDefinition", "runPresetsJson")).toMatchObject({
      notnull: 0,
      dflt_value: null,
    });
    // 两条索引的列
    const indexColumns = (name: string) =>
      (
        db.prepare(`PRAGMA index_info('${name}')`).all() as Array<{
          name: string;
        }>
      ).map((c) => c.name);
    expect(
      indexColumns("automationRun_graphId_taskId_triggerType_startedAt_idx"),
    ).toEqual(["graphId", "taskId", "triggerType", "startedAt"]);
    expect(indexColumns("automationRun_taskId_startedAt_idx")).toEqual([
      "taskId",
      "startedAt",
    ]);
    // 三条取数都只扫索引、不回表：工作流列表取「每个图的最近一次运行」、
    // 自动化页运行入口分组取「每个图的最近一次运行」（筛 taskId 为空——
    // taskId 在索引里排第二位，这个等值条件落进前缀）与「每个任务的最近一次运行」
    const plan = (sql: string) =>
      db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all()
        .map((r) => (r as { detail: string }).detail)
        .join(" | ");
    expect(
      plan(
        "SELECT graphId, MAX(startedAt) FROM automationRun WHERE graphId IN (1, 2) AND triggerType <> 'subflow' GROUP BY graphId",
      ),
    ).toContain(
      "USING COVERING INDEX automationRun_graphId_taskId_triggerType_startedAt_idx",
    );
    const grouped = plan(
      "SELECT graphId, MAX(startedAt) FROM automationRun WHERE taskId IS NULL AND graphId IN (1, 2) AND triggerType != 'subflow' GROUP BY graphId",
    );
    expect(grouped).toContain(
      "USING COVERING INDEX automationRun_graphId_taskId_triggerType_startedAt_idx",
    );
    expect(grouped).toContain("graphId=? AND taskId=?");
    expect(grouped).not.toContain("TEMP B-TREE");
    expect(
      plan(
        "SELECT taskId, MAX(startedAt) FROM automationRun WHERE taskId IN (7, 8) GROUP BY taskId",
      ),
    ).toContain("USING COVERING INDEX automationRun_taskId_startedAt_idx");
    // 回填：只有轨迹里确有降级条目的行被标上
    const degradedOf = (id: number) =>
      (
        db
          .prepare("SELECT degraded FROM automationRun WHERE id = ?")
          .get(id) as {
          degraded: number;
        }
      ).degraded;
    expect(degradedOf(1)).toBe(0);
    expect(degradedOf(2)).toBe(0);
    expect(degradedOf(3)).toBe(1);
    expect(degradedOf(4)).toBe(0);
    // 新列可写可读
    db.prepare(
      "UPDATE graphDefinition SET runPresetsJson = ? WHERE id = 1",
    ).run('{"lastInput":null,"presets":[]}');
    expect(
      db
        .prepare("SELECT runPresetsJson FROM graphDefinition WHERE id = 1")
        .get(),
    ).toEqual({
      runPresetsJson: '{"lastInput":null,"presets":[]}',
    });
    // 幂等：第二遍不抛、结果不变
    await expect(MIGRATIONS[20]!.up()).resolves.toBeUndefined();
    expect(degradedOf(3)).toBe(1);
    expect(degradedOf(1)).toBe(0);
    expect(currentVersion()).toBe(FINAL);
  });

  it("v22（工作流版本历史）：v21 存量库升级四步（v22、v23、v24、v25）——只建版本表与两个索引，已有的图不产生版本行，重跑幂等", async () => {
    await openFreshDb("app-v22");
    await runMigrations(21, RUNNABLE);
    const db = realDb.current;
    expect(tableExists("graphDefinitionVersion")).toBe(false);
    const insertGraph = db.prepare(
      "INSERT INTO graphDefinition (name, description, graphJson, version, enabled, userId, createdAt, updatedAt) VALUES (?, ?, ?, 3, 1, ?, '2026-12-01 00:00:00', ?)",
    );
    insertGraph.run(
      "早报",
      "每天早上",
      '{"nodes":[]}',
      7,
      "2026-12-10 08:00:00",
    );
    insertGraph.run("无描述", null, '{"nodes":[1]}', 8, "2026-12-11 09:00:00");

    const upgraded = await runMigrations(FINAL, RUNNABLE);

    expect(upgraded.from).toBe(21);
    expect(upgraded.applied).toEqual(MIGRATIONS.slice(21).map((m) => m.id));
    expect(tableExists("graphDefinitionVersion")).toBe(true);
    const indexes = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='graphDefinitionVersion'",
      )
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

  it("v20 回填一只看已收口的运行（DR 批1 终审修复）：最新一条运行在跑的用例回填到它之前最近的一条已收口运行；只有 running 运行的用例两列保持 NULL；重跑幂等", async () => {
    await openFreshDb("app-v20-running");
    await runMigrations(19, RUNNABLE);
    const db = realDb.current;
    const insertCase = db.prepare(
      "INSERT INTO testCase (userId, workspaceId, name, stepsJson, updatedAt) VALUES (3, 7, ?, '[]', ?)",
    );
    const mixedCase = Number(
      insertCase.run("先跑完后在跑", "2026-12-01 00:00:00").lastInsertRowid,
    );
    const runningOnlyCase = Number(
      insertCase.run("只在跑", "2026-12-01 00:00:00").lastInsertRowid,
    );
    const insertRun = db.prepare(
      "INSERT INTO testRun (caseId, triggerType, status, stepsSnapshotJson, finishedAt) VALUES (?, 'replay', ?, '[]', ?)",
    );
    // 应用中断遗留的 running 行（启动清扫之前跑迁移——升级那次启动的实况）：
    // 一条已收口 + 一条更大的 running；另一用例只有 running
    const closedRun = Number(
      insertRun.run(mixedCase, "failed", "2026-12-04 00:00:00").lastInsertRowid,
    );
    const runningRun = Number(
      insertRun.run(mixedCase, "running", null).lastInsertRowid,
    );
    const onlyRunningRun = Number(
      insertRun.run(runningOnlyCase, "running", null).lastInsertRowid,
    );
    // 取证前置：遗留 running 行的 id 确实更大——否则「没占位」的断言空真
    expect(runningRun).toBeGreaterThan(closedRun);

    await runMigrations(FINAL, RUNNABLE);

    const lastRun = (caseId: number) =>
      db
        .prepare("SELECT lastRunId, lastRunStatus FROM testCase WHERE id = ?")
        .get(caseId);
    // 与 recomputeLastRun「只看已收口的运行」同口径：遗留的 running 运行不
    // 占位——升级那次启动在清扫跑完之前，所在用例的「最近结果」不会是
    // running；回填到它之前最近的一条已收口运行
    expect(lastRun(mixedCase)).toEqual({
      lastRunId: closedRun,
      lastRunStatus: "failed",
    });
    // 只有 running 运行的用例：两个子查询都是 NULL，两列保持 NULL（清扫把
    // 遗留运行改成 error 之后由 recomputeLastRun 写入）
    expect(lastRun(runningOnlyCase)).toEqual({
      lastRunId: null,
      lastRunStatus: null,
    });
    // 重跑幂等：两列不被更大的 running 行改写
    await expect(MIGRATIONS[19]!.up()).resolves.toBeUndefined();
    expect(lastRun(mixedCase)).toEqual({
      lastRunId: closedRun,
      lastRunStatus: "failed",
    });
    expect(lastRun(runningOnlyCase)).toEqual({
      lastRunId: null,
      lastRunStatus: null,
    });
    expect(currentVersion()).toBe(FINAL);
    // 遗留的 running 行自己没被迁移动过（清扫是运行期的事）
    const untouched = db
      .prepare("SELECT id, status FROM testRun WHERE id IN (?, ?)")
      .all(runningRun, onlyRunningRun);
    expect(untouched).toEqual([
      { id: runningRun, status: "running" },
      { id: onlyRunningRun, status: "running" },
    ]);
  });

  it("失败中止与断点续跑：坏步 throw 且版本停在失败前一步；干净 registry 续跑到终版", async () => {
    await openFreshDb("app-2");
    const bad: readonly Migration[] = [
      ...MIGRATIONS.slice(0, 2),
      {
        version: 3,
        id: "injected-boom",
        up: async () => {
          throw new Error("注入失败：步骤事务性验证");
        },
      },
    ];
    await expect(runMigrations(3, bad)).rejects.toThrow("注入失败");
    // v1/v2 已落账、坏步 v3 未落账——断点即失败前一步
    expect(currentVersion()).toBe(2);
    // 干净 registry 续跑：v3..终版补齐（幂等重放安全性）
    const resumed = await runMigrations(FINAL, RUNNABLE);
    expect(resumed.from).toBe(2);
    expect(resumed.to).toBe(FINAL);
    expect(resumed.applied).toEqual(MIGRATIONS.slice(2).map((m) => m.id));
    expect(currentVersion()).toBe(FINAL);
  });
});
