// tests/ai/graph-db-driver-missing.test.ts
/**
 * db-client 失败码两条路径对称（LS 批，台账 P3-283；服务端孪生
 * test/core/db-client-driver-missing.spec.ts）：驱动没装 / 连不上在单语句与
 * 批量两条路径上都报 DbError db_connect_failed——共享包数据库节点处理器只给
 * DbError 结构化失败码（node:db 系），其它错误走通用归因；改动前批量路径上
 * 各引擎的 import() / connect() 在自己的 try 之外，抛的是原始错误。驱动
 * 没装用「一读属性就抛的 Proxy」模拟 mysql2/promise（vitest 下别用 async
 * 工厂直接 reject——会被包成 [vitest] There was an error when mocking a
 * module，错误码与文案都不是模块解析错误）；pg 是能连、但语句可报错的桩。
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

vi.mock("mysql2/promise", () => {
  const missing = new Error("Cannot find module 'mysql2/promise'");
  Object.assign(missing, { code: "MODULE_NOT_FOUND" });
  return new Proxy(
    {},
    {
      get: () => {
        throw missing;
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
    pg.__connect.mockReset().mockResolvedValue(undefined);
    pg.__query
      .mockReset()
      .mockResolvedValue({ command: "SELECT", rows: [], rowCount: 0 });
    pg.__end.mockReset().mockResolvedValue(undefined);
  });

  it("单语句：驱动没装 → db_connect_failed，message 保留 Cannot find module", async () => {
    await expect(
      runDatabaseQuery(pgParams({ engine: "mysql" })),
    ).rejects.toMatchObject({
      code: "db_connect_failed",
      message: expect.stringContaining("Cannot find module 'mysql2/promise'"),
    });
  });

  it("批量：驱动没装 → 同样是 db_connect_failed（改动前是没包装的原始错误）", async () => {
    await expect(
      runDatabaseQuery(
        pgParams({ engine: "mysql", batchRows: [["1"], ["2"]] }),
      ),
    ).rejects.toMatchObject({ code: "db_connect_failed" });
  });

  it("批量：连不上 → db_connect_failed（改动前同样是原始错误）", async () => {
    pg.__connect.mockRejectedValueOnce(
      new Error("connect ECONNREFUSED 10.0.0.1:5432"),
    );
    await expect(
      runDatabaseQuery(pgParams({ batchRows: [["1"], ["2"]] })),
    ).rejects.toMatchObject({ code: "db_connect_failed" });
  });

  it("批量：语句失败 → db_query_failed，finally 照旧关连接（包装只换错误的壳）", async () => {
    pg.__query
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockRejectedValueOnce(new Error('relation "t" does not exist'));
    await expect(
      runDatabaseQuery(pgParams({ batchRows: [["1"], ["2"]] })),
    ).rejects.toMatchObject({ code: "db_query_failed" });
    expect(pg.__end).toHaveBeenCalledTimes(1);
  });

  it("不误伤语句错误：文案中间出现 Cannot find module 仍是 db_query_failed", async () => {
    pg.__query.mockRejectedValueOnce(
      new Error('relation "Cannot find module" does not exist'),
    );
    await expect(runDatabaseQuery(pgParams())).rejects.toMatchObject({
      code: "db_query_failed",
    });
  });
});
