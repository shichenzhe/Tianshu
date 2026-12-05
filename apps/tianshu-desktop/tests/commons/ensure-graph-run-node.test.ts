/**
 * 图运行节点详情表（图执行留痕去会话化 2026-10-28）：ensureGraphRunNodeTable
 * 启动幂等建表 + runId 索引（不走 v1 快照，同 artifact/monitor 先例——指纹
 * 变化会触发旧库 drop 重建）。C3-b（A3 批 Task 5）：round 列 + 唯一键
 * 三列化 (runId, nodeId, round)——建表 DDL 直含，存量库经列探测 ALTER 补列
 * + 旧二列唯一索引拆除重建。
 * 真库经 .native-node node-ABI 副本可跑（2026-11-04 双 ABI 根治）；本文件
 * 按 brief 预案沿用替身：mock $executeRawUnsafe 断言两跑各发五条幂等 DDL
 * 且不抛；列探测正/负两分支经 $queryRawUnsafe 动态改写钉形。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  dialog: { showSaveDialog: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() },
  // prisma-client 顶层读取 app.getPath/getAppPath 计算库文件目录
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

// 副作用导入会 require 原生 better-sqlite3，测试环境替换为空模块解除依赖
vi.mock("../../electron/commons/sqlite-stmt-cache", () => ({}));

// adapter 仅被构造不真正连库：库操作全部落在下方 mock 的 PrismaClient 上
vi.mock("@prisma/adapter-better-sqlite3", () => ({
  PrismaBetterSqlite3: class MockPrismaBetterSqlite3 {
    constructor(public url: string) {}
  },
}));

// $executeRawUnsafe 捕获数组（模块工厂提升，须经 vi.hoisted 先于工厂创建）
const executeRawCalls = vi.hoisted(() => [] as unknown[]);

vi.mock("../../electron/generated/prisma/client", () => ({
  PrismaClient: class MockPrismaClient {
    // 顶层 WAL/NORMAL PRAGMA 调用的空实现
    $queryRawUnsafe = vi.fn(async () => []);
    $executeRawUnsafe = vi.fn(async (sql: string) => {
      executeRawCalls.push(sql);
      return 0;
    });
  },
}));

beforeEach(() => {
  executeRawCalls.length = 0;
});

describe("ensureGraphRunNodeTable", () => {
  it("幂等建表：两跑均成功，各发建表 + 补列探测 + 唯一键三列化 + runId 索引 DDL", async () => {
    const { ensureGraphRunNodeTable } =
      await import("../../electron/infrastructure/migrations/steps");
    // 两跑均不抛（幂等语义由 IF NOT EXISTS / pragma 判缺承担）
    await expect(ensureGraphRunNodeTable()).resolves.toBeUndefined();
    await expect(ensureGraphRunNodeTable()).resolves.toBeUndefined();

    const assertOneRunDdl = (sqls: string[]) => {
      const createTable = sqls.filter((s) =>
        s.includes("CREATE TABLE IF NOT EXISTS graphRunNode"),
      );
      expect(createTable).toHaveLength(1);
      // DDL 字段与 schema.prisma 一一对应（抽样关键列 + 唯一约束——
      // C3-b 起三列复合唯一键，环图重入逐轮落新行）
      const ddl = createTable[0]!;
      for (const col of [
        "runId INTEGER NOT NULL",
        "nodeId TEXT NOT NULL",
        "round INTEGER NOT NULL DEFAULT 1",
        "status TEXT NOT NULL",
        "durationMs INTEGER NOT NULL",
        "startedAt TEXT NOT NULL",
        "errorJson TEXT",
        "fallbackJson TEXT",
        "CONSTRAINT graphRunNode_runId_nodeId_round_key UNIQUE (runId, nodeId, round)",
      ]) {
        expect(ddl).toContain(col);
      }
      // C3-b 存量库补列：列探测走 $queryRawUnsafe（不经 executeRaw 捕获
      // 面），探测否定（mock 返回空列集）→ ALTER ADD COLUMN 每跑必发
      expect(
        sqls.filter((s) =>
          s.includes(
            "ALTER TABLE graphRunNode ADD COLUMN round INTEGER NOT NULL DEFAULT 1",
          ),
        ),
      ).toHaveLength(1);
      // 旧二列唯一索引拆除 + 三列唯一索引幂等重建（新建库 DDL 内联约束
      // 即同名索引，IF NOT EXISTS 短路）
      expect(
        sqls.filter((s) =>
          s.includes("DROP INDEX IF EXISTS graphRunNode_runId_nodeId_key"),
        ),
      ).toHaveLength(1);
      expect(
        sqls.filter((s) =>
          s.includes(
            "CREATE UNIQUE INDEX IF NOT EXISTS graphRunNode_runId_nodeId_round_key ON graphRunNode (runId, nodeId, round)",
          ),
        ),
      ).toHaveLength(1);
      expect(
        sqls.filter((s) =>
          s.includes(
            "CREATE INDEX IF NOT EXISTS graphRunNode_runId_idx ON graphRunNode (runId)",
          ),
        ),
      ).toHaveLength(1);
    };

    // 首跑五条 executeRaw DDL（建表 + 补列 + 拆旧索引 + 三列唯一索引 +
    // runId 索引；列探测走 $queryRawUnsafe 不入捕获面）
    assertOneRunDdl(executeRawCalls.slice(0, 5).map((s: unknown) => String(s)));
    // 次跑再发五条（幂等重放，无失败即不抛）
    assertOneRunDdl(executeRawCalls.slice(5).map((s: unknown) => String(s)));
  });

  it("列探测命中 round（新结构库/已补列库）：不发 ALTER ADD COLUMN", async () => {
    executeRawCalls.length = 0;
    // AR-T2 S2：函数自 steps 导入、prisma 单例自 prisma-client 导入
    // （steps 无默认导出——迁移函数与单例装配分家后的新布局）
    const { ensureGraphRunNodeTable } = await import(
      "../../electron/infrastructure/migrations/steps"
    );
    const { default: prisma } = await import(
      "../../electron/commons/prisma-client"
    );
    // 列探测动态改写：列清单含 round → 补列分支短路（幂等重跑不发 ALTER）
    const client = prisma as unknown as {
      $queryRawUnsafe: ReturnType<typeof vi.fn>;
    };
    const original = client.$queryRawUnsafe;
    client.$queryRawUnsafe = vi.fn(async () => [
      { name: "id" },
      { name: "runId" },
      { name: "round" },
    ]);
    try {
      await expect(ensureGraphRunNodeTable()).resolves.toBeUndefined();
    } finally {
      client.$queryRawUnsafe = original;
    }
    expect(
      executeRawCalls.filter((s: unknown) =>
        String(s).includes("ALTER TABLE graphRunNode ADD COLUMN round"),
      ),
    ).toHaveLength(0);
  });
});
