// postgres / C-S 引擎的 db-client 测试共用（LS 批，台账 P3-283）：最小 ctx
// 桩与 postgres 引擎的缺省参数——只换 engine / batchRows 就能覆盖其余 C-S
// 引擎的失败路径；ctx 仅 SQLite 引擎消费（openSqlite 越界检查）。
import type { NodeContext } from '../../src/core/graph/graph-executor';
import type { DbQueryParams } from '../../src/core/graph/db-client';

/** 最小 ctx 桩：postgres 引擎不触 workspacePath（SQLite 越界检查专属） */
export const ctxStub = {
  runId: null,
  abort: new AbortController().signal,
} as unknown as NodeContext;

export function pgParams(
  overrides: Partial<DbQueryParams> = {},
): DbQueryParams {
  return {
    engine: 'postgres',
    sqlitePath: '',
    host: 'db.example.com',
    port: 5432,
    database: 'app',
    username: 'u',
    password: 'p',
    sql: 'SELECT id FROM t WHERE id = $1',
    params: ['7'],
    maxRows: 100,
    batchRows: null,
    ctx: ctxStub,
    ...overrides,
  };
}
