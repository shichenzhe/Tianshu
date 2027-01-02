// apps/tianshu-server/test/core/db-client-driver-missing.spec.ts
/**
 * db-client 失败码两条路径对称（LS 批，台账 P3-283）：驱动没装 / 连不上在
 * 单语句与批量两条路径上都报 DbError db_connect_failed——共享包数据库节点
 * 处理器只给 DbError 结构化失败码（node:db 系），其它错误走通用归因；改动
 * 前批量路径上各引擎的 import() / connect() 在自己的 try 之外，抛的是原始
 * 错误。处理器按 constructor.name === 'DbError' 分流，所以每条失败断言都带
 * name。驱动没装用「一读属性就抛的 Proxy」模拟 mysql2/promise（抛哪个错误由
 * mockDriverMissing 定、每条用例自设；await import() 编译后一读属性就抛），
 * 桌面 vitest 下同款（tests/ai/graph-db-driver-missing.test.ts）；pg 是能连、
 * 但语句可报错的桩。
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
import { runDatabaseQuery } from '../../src/core/graph/db-client';
import { pgParams } from '../helpers/db-client-fixtures';

/** 两支都命中的夹具：code 与文案各命中正则的一支 */
function missingBothBranches(): Error {
  const missing = new Error("Cannot find module 'mysql2/promise'");
  Object.assign(missing, { code: 'MODULE_NOT_FOUND' });
  return missing;
}

/** 生产形状（文件头）：只命中 code 支 */
function missingProductionShape(): Error {
  return Object.assign(
    new Error(
      "Cannot find package 'mysql2/promise' imported from /app/dist/src/main.js",
    ),
    { code: 'ERR_MODULE_NOT_FOUND' },
  );
}

/** 只有文案、不带 code（文件头）：只命中消息支 */
function missingMessageOnly(): Error {
  return new Error("Cannot find module 'mysql2/promise'");
}

/** Proxy 要抛的驱动缺席错误——jest.mock 工厂只许引用 mock 前缀的外层变量 */
let mockDriverMissing: Error = missingBothBranches();

jest.mock('pg', () => {
  const connect = jest.fn();
  const query = jest.fn();
  const end = jest.fn(async () => {});
  const Client = jest.fn(() => ({ connect, query, end }));
  return { Client, __connect: connect, __query: query, __end: end };
});

jest.mock('mysql2/promise', () => {
  return new Proxy(
    {},
    {
      get: () => {
        throw mockDriverMissing;
      },
    },
  );
});

interface PgMock {
  __connect: jest.Mock;
  __query: jest.Mock;
  __end: jest.Mock;
}

const CONNECT_FAILED = { code: 'db_connect_failed', name: 'DbError' };
const QUERY_FAILED = { code: 'db_query_failed', name: 'DbError' };

describe('runDatabaseQuery 失败码两条路径对称', () => {
  beforeEach(() => {
    mockDriverMissing = missingBothBranches();
    const pg = jest.requireMock<PgMock>('pg');
    pg.__connect.mockReset().mockResolvedValue(undefined);
    pg.__query
      .mockReset()
      .mockResolvedValue({ command: 'SELECT', rows: [], rowCount: 0 });
    pg.__end.mockReset().mockResolvedValue(undefined);
  });

  it('单语句：驱动没装 → DbError db_connect_failed，message 保留 Cannot find module', async () => {
    await expect(
      runDatabaseQuery(pgParams({ engine: 'mysql' })),
    ).rejects.toMatchObject({
      ...CONNECT_FAILED,
      message: expect.stringContaining(
        "Cannot find module 'mysql2/promise'",
      ) as string,
    });
  });

  it('批量：驱动没装 → 同样是 DbError db_connect_failed（改动前是没包装的原始错误）', async () => {
    await expect(
      runDatabaseQuery(
        pgParams({ engine: 'mysql', batchRows: [['1'], ['2']] }),
      ),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it('生产形状：ERR_MODULE_NOT_FOUND + Cannot find package（esbuild 保持 import() 原生）单语句 → db_connect_failed——只命中 code 支', async () => {
    mockDriverMissing = missingProductionShape();
    await expect(
      runDatabaseQuery(pgParams({ engine: 'mysql' })),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it('生产形状：ERR_MODULE_NOT_FOUND + Cannot find package 批量 → db_connect_failed——只命中 code 支', async () => {
    mockDriverMissing = missingProductionShape();
    await expect(
      runDatabaseQuery(
        pgParams({ engine: 'mysql', batchRows: [['1'], ['2']] }),
      ),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it('只有文案、不带 code：Cannot find module 单语句 → db_connect_failed——只命中消息支', async () => {
    mockDriverMissing = missingMessageOnly();
    await expect(
      runDatabaseQuery(pgParams({ engine: 'mysql' })),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it('只有文案、不带 code：Cannot find module 批量 → db_connect_failed——只命中消息支', async () => {
    mockDriverMissing = missingMessageOnly();
    await expect(
      runDatabaseQuery(
        pgParams({ engine: 'mysql', batchRows: [['1'], ['2']] }),
      ),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it('批量：连不上 → db_connect_failed（改动前同样是原始错误）', async () => {
    const pg = jest.requireMock<PgMock>('pg');
    pg.__connect.mockRejectedValueOnce(
      new Error('connect ECONNREFUSED 10.0.0.1:5432'),
    );
    await expect(
      runDatabaseQuery(pgParams({ batchRows: [['1'], ['2']] })),
    ).rejects.toMatchObject(CONNECT_FAILED);
  });

  it('批量：语句失败 → db_query_failed，finally 照旧关连接（包装只换错误的壳）', async () => {
    const pg = jest.requireMock<PgMock>('pg');
    pg.__query
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockRejectedValueOnce(new Error('relation "t" does not exist'));
    await expect(
      runDatabaseQuery(pgParams({ batchRows: [['1'], ['2']] })),
    ).rejects.toMatchObject(QUERY_FAILED);
    expect(pg.__end).toHaveBeenCalledTimes(1);
  });

  it('不误伤语句错误：文案中间出现 Cannot find module 仍是 db_query_failed', async () => {
    const pg = jest.requireMock<PgMock>('pg');
    pg.__query.mockRejectedValueOnce(
      new Error('relation "Cannot find module" does not exist'),
    );
    await expect(runDatabaseQuery(pgParams())).rejects.toMatchObject(
      QUERY_FAILED,
    );
  });
});
