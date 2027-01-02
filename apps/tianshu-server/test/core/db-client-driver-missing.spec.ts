// apps/tianshu-server/test/core/db-client-driver-missing.spec.ts
/**
 * db-client 失败码两条路径对称（LS 批，台账 P3-283）：驱动没装 / 连不上在
 * 单语句与批量两条路径上都报 DbError db_connect_failed——共享包数据库节点
 * 处理器只给 DbError 结构化失败码（node:db 系），其它错误走通用归因；改动
 * 前批量路径上各引擎的 import() / connect() 在自己的 try 之外，抛的是原始
 * 错误。驱动没装用「一读属性就抛的 Proxy」模拟 mysql2/promise：await
 * import() 编译后一读属性就抛 Node 的模块解析错误（桌面 vitest 下同款，
 * tests/ai/graph-db-driver-missing.test.ts）；pg 是能连、但语句可报错的桩。
 */
import { runDatabaseQuery } from '../../src/core/graph/db-client';
import { pgParams } from '../helpers/db-client-fixtures';

jest.mock('pg', () => {
  const connect = jest.fn();
  const query = jest.fn();
  const end = jest.fn(async () => {});
  const Client = jest.fn(() => ({ connect, query, end }));
  return { Client, __connect: connect, __query: query, __end: end };
});

jest.mock('mysql2/promise', () => {
  const missing = new Error("Cannot find module 'mysql2/promise'");
  Object.assign(missing, { code: 'MODULE_NOT_FOUND' });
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
  __connect: jest.Mock;
  __query: jest.Mock;
  __end: jest.Mock;
}

describe('runDatabaseQuery 失败码两条路径对称', () => {
  beforeEach(() => {
    const pg = jest.requireMock<PgMock>('pg');
    pg.__connect.mockReset().mockResolvedValue(undefined);
    pg.__query
      .mockReset()
      .mockResolvedValue({ command: 'SELECT', rows: [], rowCount: 0 });
    pg.__end.mockReset().mockResolvedValue(undefined);
  });

  it('单语句：驱动没装 → db_connect_failed，message 保留 Cannot find module', async () => {
    await expect(
      runDatabaseQuery(pgParams({ engine: 'mysql' })),
    ).rejects.toMatchObject({
      code: 'db_connect_failed',
      message: expect.stringContaining(
        "Cannot find module 'mysql2/promise'",
      ) as string,
    });
  });

  it('批量：驱动没装 → 同样是 db_connect_failed（改动前是没包装的原始错误）', async () => {
    await expect(
      runDatabaseQuery(
        pgParams({ engine: 'mysql', batchRows: [['1'], ['2']] }),
      ),
    ).rejects.toMatchObject({ code: 'db_connect_failed' });
  });

  it('批量：连不上 → db_connect_failed（改动前同样是原始错误）', async () => {
    const pg = jest.requireMock<PgMock>('pg');
    pg.__connect.mockRejectedValueOnce(
      new Error('connect ECONNREFUSED 10.0.0.1:5432'),
    );
    await expect(
      runDatabaseQuery(pgParams({ batchRows: [['1'], ['2']] })),
    ).rejects.toMatchObject({ code: 'db_connect_failed' });
  });

  it('批量：语句失败 → db_query_failed，finally 照旧关连接（包装只换错误的壳）', async () => {
    const pg = jest.requireMock<PgMock>('pg');
    pg.__query
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockRejectedValueOnce(new Error('relation "t" does not exist'));
    await expect(
      runDatabaseQuery(pgParams({ batchRows: [['1'], ['2']] })),
    ).rejects.toMatchObject({ code: 'db_query_failed' });
    expect(pg.__end).toHaveBeenCalledTimes(1);
  });

  it('不误伤语句错误：文案中间出现 Cannot find module 仍是 db_query_failed', async () => {
    const pg = jest.requireMock<PgMock>('pg');
    pg.__query.mockRejectedValueOnce(
      new Error('relation "Cannot find module" does not exist'),
    );
    await expect(runDatabaseQuery(pgParams())).rejects.toMatchObject({
      code: 'db_query_failed',
    });
  });
});
