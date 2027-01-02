// tests/ai/graph-db-driver-missing.test.ts
/**
 * db-client 失败码两条路径对称（LS 批，台账 P3-283；服务端孪生
 * test/core/db-client-driver-missing.spec.ts）：驱动没装 / 连不上在单语句与
 * 批量两条路径上都报 DbError db_connect_failed——共享包数据库节点处理器只给
 * DbError 结构化失败码（node:db 系），其它错误走通用归因；改动前批量路径上
 * 各引擎的 import() / connect() 在自己的 try 之外，抛的是原始错误。处理器按
 * constructor.name === "DbError" 分流，所以每条失败断言都带 name。驱动没装用
 * 「一读属性就抛的 Proxy」模拟 mysql2/promise（vitest 下别用 async 工厂直接
 * reject——会被包成 [vitest] There was an error when mocking a module，错误码
 * 与文案都不是模块解析错误；抛哪个错误由 driverMissing 定、每条用例自设）；
 * pg 是能连、但语句可报错的桩。
 * 「驱动没装」的模块解析错误有三种形态、各走 DRIVER_MISSING 的不同支——单语句
 * 与批量各钉一遍（少钉一种时删掉正则的任一支测试仍是绿的）：
 *  - 两支都命中：code MODULE_NOT_FOUND + Cannot find module 文案（原有夹具）；
 *  - 生产形状（LS 批终审 Ruling 10）：esbuild 0.25.12 在 format: cjs / target:
 *    node20 下保持 await import() 原生，CJS 文件里原生 import() 缺包时 Node 抛
 *    ERR_MODULE_NOT_FOUND + "Cannot find package '…' imported from …"——只命中
 *    code 支（消息支认的是 Cannot find module）；
 *  - 只有文案、不带 code（桌面 rolldown 产物是两种形状之一，没在实物上核过）
 *    ——只命中消息支。
 */
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import * as pgModule from "pg";
import type { NodeContext } from "../../electron/domains/ai/orchestration/graph-executor";
import {
  runDatabaseQuery,
  type DbQueryParams,
} from "../../electron/domains/ai/orchestration/db-client";

vi.mock("pg", () => {
  const connect = vi.fn();
  const query = vi.fn();
  const end = vi.fn(async () => {});
  // 被 new 的桩在 vitest 下实现得是 function / class（箭头函数不可构造）
  const Client = vi.fn(function () {
    return { connect, query, end };
  });
  return { Client, __connect: connect, __query: query, __end: end };
});

/** Proxy 要抛的驱动缺席错误——vi.mock 工厂提升到了文件顶部，经 vi.hoisted 共享同一份 */
const driverMissing = vi.hoisted(() => ({
  error: undefined as Error | undefined,
}));

vi.mock("mysql2/promise", () => {
  return new Proxy(
    {},
    {
      get: () => {
        throw driverMissing.error;
      },
    },
  );
});

interface PgMock {
  __connect: Mock;
  __query: Mock;
  __end: Mock;
}

/** vi.mock 工厂登记的桩句柄（模块命名空间形态取出，按夹具形状收窄） */
const pg = pgModule as unknown as PgMock;

/** 最小 ctx 桩：postgres 引擎不触 workspacePath（SQLite 越界检查专属） */
const ctxStub = {
  runId: null,
  abort: new AbortController().signal,
} as unknown as NodeContext;

/** 两支都命中的夹具：code 与文案各命中正则的一支 */
function missingBothBranches(): Error {
  const missing = new Error("Cannot find module 'mysql2/promise'");
  Object.assign(missing, { code: "MODULE_NOT_FOUND" });
  return missing;
}

/** 生产形状（文件头）：只命中 code 支 */
function missingProductionShape(): Error {
  return Object.assign(
    new Error(
      "Cannot find package 'mysql2/promise' imported from /app/dist/src/main.js",
    ),
    { code: "ERR_MODULE_NOT_FOUND" },
  );
}

/** 只有文案、不带 code（文件头）：只命中消息支 */
function missingMessageOnly(): Error {
  return new Error("Cannot find module 'mysql2/promise'");
}

const CONNECT_FAILED = { code: "db_connect_failed", name: "DbError" };
const QUERY_FAILED = { code: "db_query_failed", name: "DbError" };

function pgParams(overrides: Partial<DbQueryParams> = {}): DbQueryParams {
  return {
    engine: "postgres",
    sqlitePath: "",
    host: "db.example.com",
    port: 5432,
    database: "app",
    username: "u",
    password: "p",
    sql: "SELECT id FROM t WHERE id = $1",
    params: ["7"],
    maxRows: 100,
    batchRows: null,
    ctx: ctxStub,
    ...overrides,
  };
}

describe("runDatabaseQuery 失败码两条路径对称", () => {
  beforeEach(() => {
    driverMissing.error = missingBothBranches();
    pg.__connect.mockReset().mockResolvedValue(undefined);
    pg.__query
      .mockReset()
      .mockResolvedValue({ command: "SELECT", rows: [], rowCount: 0 });
    pg.__end.mockReset().mockResolvedValue(undefined);
  });

  it("单语句：驱动没装 → DbError db_connect_failed，message 保留 Cannot find module", async () => {
    await expect(
      runDatabaseQuery(pgParams({ engine: "mysql" })),
    ).rejects.toMatchObject({
      ...CONNECT_FAILED,
      message: expect.stringContaining("Cannot find module 'mysql2/promise'"),
    });
  });

  it("批量：驱动没装 → 同样是 DbError db_connect_failed（改动前是没包装的原始错误）", async () => {
    await expect(
      runDatabaseQuery(
        pgParams({ engine: "mysql", batchRows: [["1"], ["2"]] }),
      ),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it("生产形状：ERR_MODULE_NOT_FOUND + Cannot find package（esbuild 保持 import() 原生）单语句 → db_connect_failed——只命中 code 支", async () => {
    driverMissing.error = missingProductionShape();
    await expect(
      runDatabaseQuery(pgParams({ engine: "mysql" })),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it("生产形状：ERR_MODULE_NOT_FOUND + Cannot find package 批量 → db_connect_failed——只命中 code 支", async () => {
    driverMissing.error = missingProductionShape();
    await expect(
      runDatabaseQuery(
        pgParams({ engine: "mysql", batchRows: [["1"], ["2"]] }),
      ),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it("只有文案、不带 code：Cannot find module 单语句 → db_connect_failed——只命中消息支", async () => {
    driverMissing.error = missingMessageOnly();
    await expect(
      runDatabaseQuery(pgParams({ engine: "mysql" })),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it("只有文案、不带 code：Cannot find module 批量 → db_connect_failed——只命中消息支", async () => {
    driverMissing.error = missingMessageOnly();
    await expect(
      runDatabaseQuery(
        pgParams({ engine: "mysql", batchRows: [["1"], ["2"]] }),
      ),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it("批量：连不上 → db_connect_failed（改动前同样是原始错误）", async () => {
    pg.__connect.mockRejectedValueOnce(
      new Error("connect ECONNREFUSED 10.0.0.1:5432"),
    );
    await expect(
      runDatabaseQuery(pgParams({ batchRows: [["1"], ["2"]] })),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it("批量：语句失败 → db_query_failed，finally 照旧关连接（包装只换错误的壳）", async () => {
    pg.__query
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockRejectedValueOnce(new Error('relation "t" does not exist'));
    await expect(
      runDatabaseQuery(pgParams({ batchRows: [["1"], ["2"]] })),
    ).rejects.toMatchObject(QUERY_FAILED);
    expect(pg.__end).toHaveBeenCalledTimes(1);
  });

  it("不误伤语句错误：文案中间出现 Cannot find module 仍是 db_query_failed", async () => {
    pg.__query.mockRejectedValueOnce(
      new Error('relation "Cannot find module" does not exist'),
    );
    await expect(runDatabaseQuery(pgParams())).rejects.toMatchObject(
      QUERY_FAILED,
    );
  });
});
