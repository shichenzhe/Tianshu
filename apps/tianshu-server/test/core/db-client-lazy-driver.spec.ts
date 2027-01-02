// SQLite 驱动按需加载（LD 批，台账 P2-2；spec 2027-01-02-server-typed-lint-suppressions
// §5.8）：镜像 runner 只装 bundle 白名单、没有 better-sqlite3——本模块的加载不得
// 依赖它，驱动缺席时 sqlite 引擎节点报 db 系失败码而不是进程启动即崩。
// 驱动缺席用 isolateModulesAsync + doMock 模拟：Jest 的 isolateModules（含 Async
// 版）只隔离模块登记表、不隔离 doMock 的登记——假驱动的登记会留到隔离区之外，
// 所以撤登记统一放在 afterEach（谁登记谁清），后来者加用例不会踩到它。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DbQueryParams, runDatabaseQuery } from 'src/core/graph/db-client';

/** 驱动未安装时 Node 的 require 抛的错 */
const DRIVER_MISSING = Object.assign(
  new Error("Cannot find module 'better-sqlite3'"),
  { code: 'MODULE_NOT_FOUND' },
);

function sqliteParams(
  dir: string,
  sql: string,
  params: DbQueryParams['params'] = [],
  batchRows: string[][] | null = null,
): DbQueryParams {
  return {
    engine: 'sqlite',
    sqlitePath: 'probe.db',
    host: '',
    port: 0,
    database: '',
    username: '',
    password: '',
    sql,
    params,
    maxRows: 10,
    batchRows,
    ctx: { workspacePath: dir } as never,
  };
}

describe('db-client：SQLite 驱动按需加载', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'db-client-lazy-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    // 撤掉上面用例在 isolateModulesAsync 里 doMock 的登记（见文件头注）
    jest.dontMock('better-sqlite3');
  });

  it('驱动缺席时模块仍可加载（镜像 runner 不装 sqlite 驱动）', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('better-sqlite3', () => {
        throw DRIVER_MISSING;
      });
      await expect(import('src/core/graph/db-client')).resolves.toBeDefined();
    });
  });

  it('驱动缺席时 sqlite 引擎报 db_connect_failed，而不是加载期崩溃', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('better-sqlite3', () => {
        throw DRIVER_MISSING;
      });
      const mod = await import('src/core/graph/db-client');
      await expect(
        mod.runDatabaseQuery(sqliteParams(dir, 'SELECT 1')),
      ).rejects.toMatchObject({
        name: 'DbError',
        code: 'db_connect_failed',
        message: expect.stringContaining('打开 SQLite 失败') as string,
      });
    });
  });

  it('路径校验先于驱动加载：驱动缺席 + 路径越界 → db_outside_workspace，不是 db_connect_failed', async () => {
    await jest.isolateModulesAsync(async () => {
      let driverLoaded = false;
      jest.doMock('better-sqlite3', () => {
        driverLoaded = true;
        throw DRIVER_MISSING;
      });
      const mod = await import('src/core/graph/db-client');
      const attempt = mod.runDatabaseQuery({
        ...sqliteParams(dir, 'SELECT 1'),
        sqlitePath: '../outside.db',
      });
      const failure: unknown = await attempt.catch((e: unknown) => e);
      expect(failure).toMatchObject({ code: 'db_outside_workspace' });
      expect(failure).not.toMatchObject({ code: 'db_connect_failed' });
      // 驱动根本没被碰：假登记若被加载会先记一笔再抛
      expect(driverLoaded).toBe(false);
    });
  });

  it('驱动在场：单语句与批量两条路径照常', async () => {
    expect(
      await runDatabaseQuery(sqliteParams(dir, 'CREATE TABLE t (id INTEGER)')),
    ).toEqual({ rowCount: 0 });
    expect(
      await runDatabaseQuery(
        sqliteParams(dir, 'INSERT INTO t (id) VALUES (?)', [7]),
      ),
    ).toEqual({ rowCount: 1 });
    expect(
      await runDatabaseQuery(
        sqliteParams(
          dir,
          'INSERT INTO t (id) VALUES (?)',
          [],
          [['1'], ['2'], ['3']],
        ),
      ),
    ).toEqual({ rowCount: 3 });
    expect(
      await runDatabaseQuery(sqliteParams(dir, 'SELECT id FROM t ORDER BY id')),
    ).toEqual({ rows: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 7 }] });
  });
});
