// 会话压缩加固批 2（设计 2026-12-30-session-compaction-hardening §6 CH11）：session
// 表保留窗口两列存量库幂等补列——ensureCompactionKeptWindowColumns。SQLite 存量
// 升级库走快路径不跑 migrate deploy（db-url.ts ensureDatabase 就绪即跳过），迁移
// 21 只覆盖新库与 PG（每 boot migrate deploy）；Prisma 生成的会话行 select 列出
// 全列，缺列时读会话行即失败——聊天主链整体不可用。启动探测补列承担存量库
// 路径。mock $queryRawUnsafe/$executeRawUnsafe 直证探测-补列两段语义
// （ensure-model-capability-columns.spec.ts 先例）。
import { ensureCompactionKeptWindowColumns } from 'src/commons/database/ensure-compaction-kept-window-columns';

const executeRawCalls: string[] = [];
let columns: Array<{ name: string }>;
const db = {
  $executeRawUnsafe: jest.fn((sql: string): Promise<number> => {
    executeRawCalls.push(sql);
    return Promise.resolve(0);
  }),
  $queryRawUnsafe: jest.fn((): Promise<Array<{ name: string }>> =>
    Promise.resolve(columns),
  ),
};

/** 迁移 21 的两条 ADD COLUMN（与迁移 SQL 逐字一致——存量库补出来的列同形） */
const KEPT_WINDOW_DDL = [
  'ALTER TABLE "session" ADD COLUMN "compactedKeptFromId" INTEGER',
  'ALTER TABLE "session" ADD COLUMN "compactedKeptToId" INTEGER',
];

describe('ensureCompactionKeptWindowColumns（存量库幂等补列）', () => {
  beforeEach(() => {
    executeRawCalls.length = 0;
    db.$executeRawUnsafe.mockClear();
    db.$queryRawUnsafe.mockClear();
  });

  it('缺列：探测 session 表的 pragma 后逐列 ALTER；两列在场：二次执行零 ALTER（幂等）', async () => {
    // 存量库形态（迁移 21 之前建的库）：session 表没有保留窗口两列
    columns = [
      { name: 'id' },
      { name: 'summary' },
      { name: 'compactedUpToId' },
    ];
    await expect(
      ensureCompactionKeptWindowColumns(db),
    ).resolves.toBeUndefined();
    expect(db.$queryRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining("pragma_table_info('session')"),
    );
    expect(executeRawCalls).toEqual(KEPT_WINDOW_DDL);

    // 补列后再跑：探测已见全列，零 ALTER
    columns = [
      ...columns,
      { name: 'compactedKeptFromId' },
      { name: 'compactedKeptToId' },
    ];
    await expect(
      ensureCompactionKeptWindowColumns(db),
    ).resolves.toBeUndefined();
    expect(executeRawCalls).toEqual(KEPT_WINDOW_DDL);
  });

  it('部分列在场：仅补缺席列（半升级态自愈）', async () => {
    columns = [{ name: 'id' }, { name: 'compactedKeptFromId' }];
    await expect(
      ensureCompactionKeptWindowColumns(db),
    ).resolves.toBeUndefined();
    expect(executeRawCalls).toEqual([KEPT_WINDOW_DDL[1]]);
  });

  it('PG 主库引擎早退：不发任何 raw 调用（列由 21 增量迁移覆盖，每 boot migrate deploy）', async () => {
    await expect(
      ensureCompactionKeptWindowColumns(db, 'postgres'),
    ).resolves.toBeUndefined();
    expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
  });
});
