// C2（2026-10-28 终审）：存量部署升级库的 graphRunNode 建表路径——
// ensureGraphRunNodeTable 幂等 DDL。断言形态对齐 mirror tests/commons/
// ensure-graph-run-node.test.ts（真库在本机不可行的 Electron ABI 限制
// 不存在于 server 侧，但 mock $executeRawUnsafe 直证两跑 DDL 重放一致
// 即幂等语义由 IF NOT EXISTS 承担）；DDL 关键列与唯一约束须与 mirror
// 逐字同源（三列复合唯一键 (runId, nodeId, round) 是环图逐轮落新行的
// 前提——C3-b，A3 批 Task 5；round 存量库经 pragma 判缺 ALTER 补列）。
import { ensureGraphRunNodeTable } from 'src/commons/database/ensure-graph-run-node-table';

const executeRawCalls: string[] = [];
const db = {
  $executeRawUnsafe: jest.fn((sql: string): Promise<number> => {
    executeRawCalls.push(sql);
    return Promise.resolve(0);
  }),
  // 列探测桩：缺省空列集（= 无 round 旧库 → 补列分支必发）
  $queryRawUnsafe: jest.fn((): Promise<Array<{ name: string }>> =>
    Promise.resolve([]),
  ),
};

describe('ensureGraphRunNodeTable（存量库幂等补建）', () => {
  beforeEach(() => {
    executeRawCalls.length = 0;
    db.$executeRawUnsafe.mockClear();
    db.$queryRawUnsafe.mockClear();
  });

  it('两跑各发建表 + 补列 + 唯一键三列化 + runId 索引五条幂等 DDL（重放不抛）', async () => {
    await expect(ensureGraphRunNodeTable(db)).resolves.toBeUndefined();
    await expect(ensureGraphRunNodeTable(db)).resolves.toBeUndefined();

    const assertOneRunDdl = (sqls: string[]) => {
      const createTable = sqls.filter((s) =>
        s.includes('CREATE TABLE IF NOT EXISTS graphRunNode'),
      );
      expect(createTable).toHaveLength(1);
      // DDL 与 mirror electron/commons/prisma-client.ts 逐字同源（抽样
      // 关键列 + 三列复合唯一约束——C3-b 环图逐轮落新行的唯一键）
      const ddl = createTable[0];
      for (const col of [
        'runId INTEGER NOT NULL',
        'nodeId TEXT NOT NULL',
        'round INTEGER NOT NULL DEFAULT 1',
        'status TEXT NOT NULL',
        'durationMs INTEGER NOT NULL',
        'startedAt TEXT NOT NULL',
        'errorJson TEXT',
        'fallbackJson TEXT',
        'CONSTRAINT graphRunNode_runId_nodeId_round_key UNIQUE (runId, nodeId, round)',
      ]) {
        expect(ddl).toContain(col);
      }
      // 存量库补列：探测否定（桩返回空列集）→ ALTER 每跑必发
      expect(
        sqls.filter((s) =>
          s.includes(
            'ALTER TABLE graphRunNode ADD COLUMN round INTEGER NOT NULL DEFAULT 1',
          ),
        ),
      ).toHaveLength(1);
      // 旧二列唯一索引拆除 + 三列唯一索引幂等重建
      expect(
        sqls.filter((s) =>
          s.includes('DROP INDEX IF EXISTS graphRunNode_runId_nodeId_key'),
        ),
      ).toHaveLength(1);
      expect(
        sqls.filter((s) =>
          s.includes(
            'CREATE UNIQUE INDEX IF NOT EXISTS graphRunNode_runId_nodeId_round_key ON graphRunNode (runId, nodeId, round)',
          ),
        ),
      ).toHaveLength(1);
      expect(
        sqls.filter((s) =>
          s.includes(
            'CREATE INDEX IF NOT EXISTS graphRunNode_runId_idx ON graphRunNode (runId)',
          ),
        ),
      ).toHaveLength(1);
    };

    // 首跑五条 DDL（建表 + 补列 + 拆旧索引 + 三列唯一索引 + runId 索引；
    // 列探测走 $queryRawUnsafe 不入 executeRaw 捕获面）
    assertOneRunDdl(executeRawCalls.slice(0, 5));
    // 次跑再发五条（幂等重放，无失败即不抛）
    assertOneRunDdl(executeRawCalls.slice(5));
    expect(executeRawCalls).toHaveLength(10);
  });

  it('列探测命中 round（新结构库/已补列库）：不发 ALTER ADD COLUMN', async () => {
    db.$queryRawUnsafe.mockResolvedValueOnce([
      { name: 'id' },
      { name: 'runId' },
      { name: 'round' },
    ]);
    await expect(ensureGraphRunNodeTable(db)).resolves.toBeUndefined();
    expect(
      executeRawCalls.filter((s) =>
        s.includes('ALTER TABLE graphRunNode ADD COLUMN round'),
      ),
    ).toHaveLength(0);
  });

  it('PG 主库引擎早退：不发任何 $executeRawUnsafe（DDL 单源交给派生 schema migrate deploy）', async () => {
    // 双引擎 spec：postgres 态本 DDL 是 SQLite 方言（AUTOINCREMENT 解析期
    // 即语法错），必须跳过——早退零调用钉死（引擎由入参显式给定，不依赖
    // 测试环境 env）
    await expect(
      ensureGraphRunNodeTable(db, 'postgres'),
    ).resolves.toBeUndefined();
    expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
  });
});
