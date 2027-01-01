/**
 * v24（uitest AI 判定批，2026-12-31，设计 2026-12-31-uitest-llm-judgment
 * §5.1 AJ7）真库重放：testStepResult 复核结论两列（reviewStatus /
 * reviewText——VLM 视觉复核三态 agrees/disagrees/undetermined 与
 * reason 原文，advisory 不翻 pass/fail）与 testRun 诊断文本一列
 * （diagnosisText——手动「AI 解释」的结论）。只加列、不回填存量行。
 * mock 形态沿 migration-runner.test.ts（PrismaClient raw 面 + db_version
 * 模型面绑定真库）；本文件只钉 v23 → v24 这一步（不追终版——全新库 0 →
 * 终版的全量重放在 migration-runner.test.ts）。
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataRoot = path.join(os.tmpdir(), `tianshu-mig-v24-${process.pid}`);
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

/** 本步的版本号与来路：只钉 v23 → v24（后面再追加版本时本文件不受牵连） */
const TARGET = 24;
const SOURCE = TARGET - 1;

/** AJ7 三列：复核结论两列（步级）+ 诊断文本一列（run 级） */
const REVIEW_COLUMNS = ["reviewStatus", "reviewText"] as const;
const DIAGNOSIS_COLUMN = "diagnosisText" as const;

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

describe.skipIf(!Database)(
  "v24 迁移（uitest AI 判定：复核结论两列 + 诊断一列，真库重放）",
  () => {
    it("v23 存量库升级恰一步（v24）：三列落库、存量行不回填、注册表 id 钉死", async () => {
      expect(MIGRATIONS.find((m) => m.version === TARGET)?.id).toBe(
        "uitest-ai-judgment",
      );
      await openFreshDb("app-v24-columns");
      // testStepResult / testRun 两表由 v18/v20 全量重放建成，无需手工建表
      await runMigrations(SOURCE, RUNNABLE);
      // 取证前置：v23 库没有这三列（证明下面断言到的是 v24 的产物）
      for (const name of REVIEW_COLUMNS) {
        expect(columnNames("testStepResult")).not.toContain(name);
      }
      expect(columnNames("testRun")).not.toContain(DIAGNOSIS_COLUMN);

      // 升级路径的存量数据：在 v24 步骤执行**前**种一行 testRun（NOT NULL
      // 必需列同第二个用例的 INSERT 形态）——升级后断言它的 diagnosisText
      // 保持 NULL。「只加列不回填」由此真实验证：第二个用例的种子行是达
      // v24 之后才插入的，v24 步骤不会再跑它、NULL 断言平凡成立；这里把
      // 种子挪到升级前，将来有人给 ensureUitestAiJudgment 加回填
      // UPDATE 时本断言会红
      realDb.current.exec(
        "INSERT INTO testRun (id, caseId, triggerType, status, stepsSnapshotJson) VALUES (1, 1, 'replay', 'failed', '[]')",
      );

      await runMigrations(TARGET, RUNNABLE);
      for (const name of REVIEW_COLUMNS) {
        expect(columnNames("testStepResult")).toContain(name);
      }
      expect(columnNames("testRun")).toContain(DIAGNOSIS_COLUMN);
      // 升级前就在的存量行：diagnosisText 不被回填（NULL = 无诊断）
      const legacy = realDb.current
        .prepare("SELECT diagnosisText FROM testRun WHERE id = 1")
        .get() as { diagnosisText: string | null };
      expect(legacy.diagnosisText).toBeNull();
      expect(currentVersion()).toBe(TARGET);
    });

    it("幂等：已达终版再跑零副作用；只加列不回填（存量行新列为 NULL）", async () => {
      await openFreshDb("app-v24-idempotent");
      await runMigrations(TARGET, RUNNABLE);
      // 种一行升级前就在的存量运行（testRun 的 NOT NULL 列须一并给值：
      // caseId / triggerType / stepsSnapshotJson 无默认值，只写 id/status
      // 会撞约束）——测的是「不回填」：新列 diagnosisText 保持 NULL
      realDb.current.exec(
        "INSERT INTO testRun (id, caseId, triggerType, status, stepsSnapshotJson) VALUES (1, 1, 'replay', 'failed', '[]')",
      );
      await runMigrations(TARGET, RUNNABLE);
      const row = realDb.current
        .prepare("SELECT diagnosisText FROM testRun WHERE id = 1")
        .get() as { diagnosisText: string | null };
      expect(row.diagnosisText).toBeNull();
      expect(versionRowCount()).toBeGreaterThan(0);
    });
  },
);
