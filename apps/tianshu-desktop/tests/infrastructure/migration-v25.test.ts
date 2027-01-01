/**
 * v25（会话压缩加固批 2，2026-12-31，设计 2026-12-30-session-compaction-hardening
 * §6 CH11）真库重放：session 的两个保留窗口列（compactedKeptFromId /
 * compactedKeptToId，可空无默认——压缩后仍回到模型历史的最近几轮原文，范围
 * (from, to]；只加列、不回填存量会话）。
 *
 * 这一步开发期原编号 v24，与同日合入的 uitest AI 判定批（现 v24）撞号后顺移为
 * v25。迁移执行器只按版本号记账（runner.ts），所以 v25 的 up 连同 v24 的补列
 * 一起重跑（registry.ts 改号说明）。本文件钉三种库的来路：
 *   ① v23 存量库：v24、v25 各一步，五个新列齐全；
 *   ② 按旧编号跑过本地 v24 的开发库（有保留窗口两列、没有 uitest 三列）：只跑
 *      v25，uitest 三列补齐；
 *   ③ 按新编号到过 v24 的库（有 uitest 三列、没有保留窗口两列）：只跑 v25，
 *      保留窗口两列补齐。
 * mock 形态沿 migration-v24.test.ts（PrismaClient raw 面 + db_version 模型面
 * 绑定真库）；只钉 v23 → v25（后面再追加版本时本文件不受牵连）。
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataRoot = path.join(os.tmpdir(), `tianshu-mig-v25-${process.pid}`);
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
const steps = await import("../../electron/infrastructure/migrations/steps");
import type { Migration } from "../../electron/infrastructure/migrations/registry";

/** 本步的版本号与来路：v23 → v25（v24 = uitest AI 判定批） */
const TARGET = 25;
const UITEST_STEP = TARGET - 1;
const SOURCE = TARGET - 2;

/** 保留窗口两列（本步） */
const KEPT_COLUMNS = ["compactedKeptFromId", "compactedKeptToId"] as const;

/** v24 的三列：复核结论两列（步级）+ 诊断文本一列（run 级） */
const UITEST_COLUMNS: ReadonlyArray<readonly [table: string, column: string]> =
  [
    ["testStepResult", "reviewStatus"],
    ["testStepResult", "reviewText"],
    ["testRun", "diagnosisText"],
  ];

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

/** 合并前本地注册表的形状（旧编号）：v24 = 保留窗口两列——用来复现「按旧编号
 *  跑过 v24 的开发库」：有保留窗口两列、账记到 24、没有 uitest 三列 */
const OLD_NUMBERING: readonly Migration[] = [
  ...RUNNABLE.filter((m) => m.version < UITEST_STEP),
  {
    version: UITEST_STEP,
    id: "compaction-kept-window",
    up: steps.ensureCompactionKeptWindow,
  },
];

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

/** notnull 是 SQLite 的关键字——SELECT 列表里须当标识符引用（同
 *  migration-v24.test.ts） */
const tableColumns = (table: string): TableColumn[] =>
  realDb.current
    .prepare(
      `SELECT name, type, "notnull", dflt_value FROM pragma_table_info('${table}')`,
    )
    .all() as TableColumn[];

const columnNames = (table: string): string[] =>
  tableColumns(table).map((c) => c.name);

const hasColumn = (table: string, column: string): boolean =>
  columnNames(table).includes(column);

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

const expectKeptColumns = (present: boolean): void => {
  for (const name of KEPT_COLUMNS) {
    expect(hasColumn("session", name), `session.${name}`).toBe(present);
  }
};

const expectUitestColumns = (present: boolean): void => {
  for (const [table, column] of UITEST_COLUMNS) {
    expect(hasColumn(table, column), `${table}.${column}`).toBe(present);
  }
};

describe.skipIf(!Database)(
  "v25 迁移（会话压缩加固批 2：保留窗口两列；改号后连同 v24 的补列重跑，真库重放）",
  () => {
    it("注册表：v24 是 uitest-ai-judgment、v25 是 compaction-kept-window", () => {
      expect(
        MIGRATIONS.filter((m) => m.version > SOURCE).map((m) => [
          m.version,
          m.id,
        ]),
      ).toEqual([
        [UITEST_STEP, "uitest-ai-judgment"],
        [TARGET, "compaction-kept-window"],
      ]);
    });

    it("① v23 存量库升级两步（v24、v25）：五个新列齐全、存量会话行两列为 NULL、重跑零副作用", async () => {
      await openFreshDb("app-v25-from-v23");
      await runMigrations(SOURCE, RUNNABLE);
      // 取证前置：v23 库没有这五列（证明下面断言到的是 v24 / v25 的产物）
      expectKeptColumns(false);
      expectUitestColumns(false);
      // 升级路径的存量数据：在 v25 步骤执行前种一行会话（updatedAt 无默认，
      // 须给值）——将来有人给 ensureCompactionKeptWindow 加回填 UPDATE 时
      // 下面的 NULL 断言会红
      realDb.current.exec(
        "INSERT INTO session (workspaceId, updatedAt) VALUES (1, '2026-12-01 00:00:00')",
      );

      const upgraded = await runMigrations(TARGET, RUNNABLE);
      expect(upgraded.applied).toEqual([
        "uitest-ai-judgment",
        "compaction-kept-window",
      ]);
      expectKeptColumns(true);
      expectUitestColumns(true);
      expect(currentVersion()).toBe(TARGET);
    });

    it("① 续：保留窗口两列的类型与可空性、存量行不回填、重跑零副作用", async () => {
      for (const name of KEPT_COLUMNS) {
        expect(
          tableColumns("session").find((c) => c.name === name),
        ).toMatchObject({ type: "INTEGER", notnull: 0, dflt_value: null });
      }
      // 升级前就在的存量行：两列不被回填（NULL = 旧行为，只取压缩点之后）
      const legacy = realDb.current
        .prepare(
          "SELECT compactedKeptFromId, compactedKeptToId FROM session WHERE id = 1",
        )
        .get() as {
        compactedKeptFromId: number | null;
        compactedKeptToId: number | null;
      };
      expect(legacy).toEqual({
        compactedKeptFromId: null,
        compactedKeptToId: null,
      });
      // 已达终版再跑：零步骤、账不长
      const rows = versionRowCount();
      expect((await runMigrations(TARGET, RUNNABLE)).applied).toEqual([]);
      expect(versionRowCount()).toBe(rows);
    });

    it("② 按旧编号跑过本地 v24 的开发库（有保留窗口两列、没有 uitest 三列）：只跑 v25，uitest 三列补齐", async () => {
      await openFreshDb("app-v25-old-numbering");
      await runMigrations(UITEST_STEP, OLD_NUMBERING);
      expect(currentVersion()).toBe(UITEST_STEP);
      expectKeptColumns(true);
      expectUitestColumns(false);

      const upgraded = await runMigrations(TARGET, RUNNABLE);
      expect(upgraded.applied).toEqual(["compaction-kept-window"]);
      expectKeptColumns(true);
      expectUitestColumns(true);
      expect(currentVersion()).toBe(TARGET);
    });

    it("③ 按新编号到过 v24 的库（有 uitest 三列、没有保留窗口两列）：只跑 v25，保留窗口两列补齐", async () => {
      await openFreshDb("app-v25-new-numbering");
      await runMigrations(UITEST_STEP, RUNNABLE);
      expectKeptColumns(false);
      expectUitestColumns(true);

      const upgraded = await runMigrations(TARGET, RUNNABLE);
      expect(upgraded.applied).toEqual(["compaction-kept-window"]);
      expectKeptColumns(true);
      expectUitestColumns(true);
    });
  },
);
