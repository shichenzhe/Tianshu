/**
 * v23（工作流团队共享批，2026-12-28，设计 2026-12-28-graph-team-library-design §7.1）
 * 真库重放：graphDefinition 三镜像列（centralId / centralVersion /
 * lastSyncedLocalVersion——全可空无默认，NULL = 纯本地）与防并发双拉的唯一索引
 * graphDefinition_userId_centralId_key (userId, centralId)。只加列与索引、不回填
 * 存量图。mock 形态沿 migration-runner.test.ts（PrismaClient raw 面 + db_version
 * 模型面绑定真库）；本文件只钉 v22 → v23 这一步（不追终版——全新库 0 → 终版的
 * 全量重放在 migration-runner.test.ts）。
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataRoot = path.join(os.tmpdir(), `tianshu-mig-v23-${process.pid}`);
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
import type { Migration } from "../../electron/infrastructure/migrations/registry";

/** 本步的版本号与来路：只钉 v22 → v23（后面再追加版本时本文件不受牵连） */
const TARGET = 23;
const SOURCE = TARGET - 1;

/** 三个镜像列（设计 §7.1）与唯一索引名（Prisma 对 @@unique 的缺省名 <表>_<列串>_key） */
const MIRROR_COLUMNS = [
  "centralId",
  "centralVersion",
  "lastSyncedLocalVersion",
] as const;
const UNIQUE_INDEX = "graphDefinition_userId_centralId_key";

/** 可真跑注册表：v16（cleanupGraphRunSessions）走 prisma 模型面（本 mock
 *  仅 raw 面 + db_version），以同 id no-op 替身——同 migration-runner.test.ts；
 *  其余步骤（raw SQL 的 ensure 收编面）全部真跑。 */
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

interface TableColumn {
  name: string;
  type: string;
  notnull: number;
  dflt_value: unknown;
}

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

/** notnull 是 SQLite 的关键字——SELECT 列表里须当标识符引用（PRAGMA table_info 形态
 *  不经 SELECT 列表解析，故 migration-runner.test.ts 的写法没这个问题） */
const tableColumns = (table: string): TableColumn[] =>
  realDb.current
    .prepare(
      `SELECT name, type, "notnull", dflt_value FROM pragma_table_info('${table}')`,
    )
    .all() as TableColumn[];

const columnNames = (table: string): string[] =>
  tableColumns(table).map((c) => c.name);

const column = (table: string, name: string): TableColumn | undefined =>
  tableColumns(table).find((c) => c.name === name);

const currentVersion = (): number | null => {
  const rows = realDb.current
    .prepare("SELECT version FROM db_version ORDER BY id DESC LIMIT 1")
    .all() as Array<{ version: number }>;
  return rows.length ? rows[0]!.version : null;
};

const versionRowCount = (): number =>
  (
    realDb.current.prepare("SELECT COUNT(*) AS n FROM db_version").get() as {
      n: number;
    }
  ).n;

const indexNames = (table: string): string[] =>
  (
    realDb.current
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name",
      )
      .all(table) as Array<{ name: string }>
  ).map((i) => i.name);

/** 注册表里的 v23 步骤（id 钉死：graph-team-library） */
const v23Step = (): Migration => {
  const step = MIGRATIONS.find((m) => m.version === TARGET);
  expect(step, "注册表缺 v23 步骤").toBeDefined();
  expect(step!.id).toBe("graph-team-library");
  return step!;
};

/** 种一张升级前（v22 库）的图：只写 v22 已有的列——不碰镜像键（那时还没有）。
 *  version / enabled 走 v1 建表的列默认值 */
const seedLegacyGraph = (name: string, userId: number | null): number =>
  Number(
    realDb.current
      .prepare(
        "INSERT INTO graphDefinition (name, graphJson, userId, createdAt, updatedAt) VALUES (?, '{}', ?, '2026-12-28 09:00:00', '2026-12-28 09:00:00')",
      )
      .run(name, userId).lastInsertRowid,
  );

/** 种一张 v23 之后的图：归属与镜像键入参（NULL centralId = 纯本地图） */
const seedGraph = (
  name: string,
  userId: number | null,
  centralId: string | null,
): number =>
  Number(
    realDb.current
      .prepare(
        "INSERT INTO graphDefinition (name, graphJson, userId, centralId, createdAt, updatedAt) VALUES (?, '{}', ?, ?, '2026-12-28 09:00:00', '2026-12-28 09:00:00')",
      )
      .run(name, userId, centralId).lastInsertRowid,
  );

describe.skipIf(!Database)(
  "v23 迁移（工作流团队共享：graphDefinition 三镜像列与防并发双拉唯一索引，真库重放）",
  () => {
    it("v22 存量库升级恰一步（v23）：三列落库——可空、无默认、类型 TEXT / INTEGER / INTEGER", async () => {
      await openFreshDb("app-v23-columns");
      await runMigrations(SOURCE, RUNNABLE);
      // 取证前置：v22 库没有这三列（证明下面断言到的是 v23 的产物）
      for (const name of MIRROR_COLUMNS) {
        expect(columnNames("graphDefinition")).not.toContain(name);
      }

      const upgraded = await runMigrations(TARGET, RUNNABLE);

      // 先断结构再断落账——结构缺了时失败信息指向缺列，不指向步骤缺席
      for (const name of MIRROR_COLUMNS) {
        expect(
          column("graphDefinition", name),
          `v23 重放后 graphDefinition 缺 ${name} 列`,
        ).toMatchObject({ notnull: 0, dflt_value: null });
      }
      expect(column("graphDefinition", "centralId")?.type).toBe("TEXT");
      expect(column("graphDefinition", "centralVersion")?.type).toBe("INTEGER");
      expect(column("graphDefinition", "lastSyncedLocalVersion")?.type).toBe(
        "INTEGER",
      );
      // 落账：恰一步、id 钉死、版本行走到 23
      expect(upgraded).toEqual({
        from: SOURCE,
        to: TARGET,
        applied: ["graph-team-library"],
      });
      expect(currentVersion()).toBe(TARGET);
    });

    it("唯一索引 graphDefinition_userId_centralId_key 在位且确实唯一：同 (userId, centralId) 二次插入撞 UNIQUE；跨 userId 同 centralId 各持一份；NULL centralId 多行合法（SQLite 唯一索引里 NULL 互不相等）", async () => {
      await openFreshDb("app-v23-unique");
      await runMigrations(SOURCE, RUNNABLE);
      await runMigrations(TARGET, RUNNABLE);
      const db = realDb.current;
      const index = db
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name = ?",
        )
        .get(UNIQUE_INDEX) as { name: string; sql: string } | undefined;
      expect(index, `v23 重放后缺唯一索引 ${UNIQUE_INDEX}`).toBeDefined();
      expect(index!.sql).toContain("UNIQUE");
      expect(index!.sql).toContain("(userId, centralId)");
      // 索引的列序与唯一性以 PRAGMA 复核（sql 文本对得上不代表建对了）
      expect(
        (
          db.prepare(`PRAGMA index_info('${UNIQUE_INDEX}')`).all() as Array<{
            name: string;
          }>
        ).map((c) => c.name),
      ).toEqual(["userId", "centralId"]);
      expect(
        (
          db.prepare("PRAGMA index_list('graphDefinition')").all() as Array<{
            name: string;
            unique: number;
          }>
        ).find((i) => i.name === UNIQUE_INDEX)?.unique,
      ).toBe(1);

      seedGraph("甲的镜像", 7, "ct-1");
      // 同键二次插入炸（并发双拉的防线地基）——撞的是这条唯一索引，不是别的约束
      expect(() => seedGraph("甲的重复镜像", 7, "ct-1")).toThrow(
        /UNIQUE constraint failed: graphDefinition\.userId, graphDefinition\.centralId/,
      );
      // 索引键是两列：同一中心图在另一个用户名下各一份，合法
      expect(() => seedGraph("乙的镜像", 8, "ct-1")).not.toThrow();
      // NULL centralId（纯本地图）不参与唯一冲突：同一用户多行、无归属多行都合法
      expect(() => seedGraph("纯本地一", 7, null)).not.toThrow();
      expect(() => seedGraph("纯本地二", 7, null)).not.toThrow();
      expect(() => seedGraph("无归属的纯本地", null, null)).not.toThrow();
      // 撞键那次没有落行
      expect(
        db
          .prepare(
            "SELECT name, userId, centralId FROM graphDefinition ORDER BY id",
          )
          .all(),
      ).toEqual([
        { name: "甲的镜像", userId: 7, centralId: "ct-1" },
        { name: "乙的镜像", userId: 8, centralId: "ct-1" },
        { name: "纯本地一", userId: 7, centralId: null },
        { name: "纯本地二", userId: 7, centralId: null },
        { name: "无归属的纯本地", userId: null, centralId: null },
      ]);
    });

    it("存量图不回填：升级前已有的图三列保持 NULL、其余列原样、行数不变；重跑幂等（ensure 直跑不抛、列不重复、索引只一份；runner 再跑零步骤、版本行不多写）", async () => {
      await openFreshDb("app-v23-legacy");
      await runMigrations(SOURCE, RUNNABLE);
      const db = realDb.current;
      // 升级前的三张图：带归属 / 无归属 / 另一用户（存量库里本就没有镜像键）
      seedLegacyGraph("早报", 7);
      seedLegacyGraph("无归属的图", null);
      seedLegacyGraph("乙的图", 8);
      // 升级前没有唯一索引
      expect(indexNames("graphDefinition")).not.toContain(UNIQUE_INDEX);
      const shapeBefore = db
        .prepare(
          "SELECT id, name, graphJson, version, enabled, userId, createdAt, updatedAt FROM graphDefinition ORDER BY id",
        )
        .all();

      await runMigrations(TARGET, RUNNABLE);

      // 不回填：三列全 NULL（null = 纯本地），已有的列一个字节不动
      expect(
        db
          .prepare(
            "SELECT id, centralId, centralVersion, lastSyncedLocalVersion FROM graphDefinition ORDER BY id",
          )
          .all(),
      ).toEqual([
        {
          id: 1,
          centralId: null,
          centralVersion: null,
          lastSyncedLocalVersion: null,
        },
        {
          id: 2,
          centralId: null,
          centralVersion: null,
          lastSyncedLocalVersion: null,
        },
        {
          id: 3,
          centralId: null,
          centralVersion: null,
          lastSyncedLocalVersion: null,
        },
      ]);
      expect(
        db
          .prepare(
            "SELECT id, name, graphJson, version, enabled, userId, createdAt, updatedAt FROM graphDefinition ORDER BY id",
          )
          .all(),
      ).toEqual(shapeBefore);

      // 幂等：三列已在、索引已在——补列 pragma 短路、建索引 IF NOT EXISTS 不炸
      const columnsBefore = tableColumns("graphDefinition");
      const indexesBefore = indexNames("graphDefinition");
      await expect(v23Step().up()).resolves.toBeUndefined();
      expect(tableColumns("graphDefinition")).toEqual(columnsBefore);
      for (const name of MIRROR_COLUMNS) {
        expect(
          columnNames("graphDefinition").filter((n) => n === name),
        ).toEqual([name]);
      }
      expect(indexNames("graphDefinition")).toEqual(indexesBefore);
      expect(indexesBefore.filter((n) => n === UNIQUE_INDEX)).toEqual([
        UNIQUE_INDEX,
      ]);
      // runner 层：版本已是 23，再跑零步骤、不多写版本行
      const versionsBefore = versionRowCount();
      const again = await runMigrations(TARGET, RUNNABLE);
      expect(again).toEqual({ from: TARGET, to: TARGET, applied: [] });
      expect(currentVersion()).toBe(TARGET);
      expect(versionRowCount()).toBe(versionsBefore);
      expect(versionsBefore).toBe(TARGET);
    });

    it("全新库全量重放与存量升级殊途同归：graphDefinition 的列序、可空性、索引清单一致", async () => {
      await openFreshDb("app-v23-fresh");
      await runMigrations(TARGET, RUNNABLE);
      const freshColumns = tableColumns("graphDefinition");
      const freshIndexes = indexNames("graphDefinition");
      expect(freshColumns.map((c) => c.name)).toEqual([
        "id",
        "name",
        "description",
        "graphJson",
        "version",
        "enabled",
        "aiSessionId",
        "userId",
        "createdAt",
        "updatedAt",
        "runPresetsJson",
        "centralId",
        "centralVersion",
        "lastSyncedLocalVersion",
      ]);

      await openFreshDb("app-v23-upgraded");
      await runMigrations(SOURCE, RUNNABLE);
      seedLegacyGraph("存量图", 7);
      await runMigrations(TARGET, RUNNABLE);
      expect(tableColumns("graphDefinition")).toEqual(freshColumns);
      expect(indexNames("graphDefinition")).toEqual(freshIndexes);
    });
  },
);
