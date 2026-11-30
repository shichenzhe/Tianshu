// 校准持久化批 Task 3：ensureLlmCalibrationTable 幂等 DDL 与校准持久化链。
// ensure 断言形态对齐 ensure-graph-run-node-table.spec.ts（mock raw 面直证
// 两跑 DDL 重放一致——幂等语义由 IF NOT EXISTS 承担）；DDL 关键列与具名
// 唯一索引须与 mirror electron/commons/prisma-client.ts 的
// ensureLlmCalibrationTable 逐字同源（mirror 成对纪律）。持久化链三锚走
// 真库（createTestDb——schema db push 以 schema.prisma 为单一事实源覆盖建
// 表面，test-db.ts 头注释口径）：回灌存续锚（写行→重置内存 EMA→load→比率
// 生效，门槛/无效行拒收口径钉）+ 即写真库锚（族行 upsert 同行刷新）+ DB
// 层唯一约束锚。
import { ensureLlmCalibrationTable } from 'src/commons/database/ensure-llm-calibration-table';
import {
  loadCalibrationStateFromDb,
  saveCalibrationState,
} from 'src/core/calibration-store';
import {
  calibrationRatio,
  modelFamilyKey,
  recordUsageSample,
  resetTokenCountingForTests,
} from '@tianshu/core';
import { createTestDb, type TestDb } from '../support/test-db';

const executeRawCalls: string[] = [];
const dbStub = {
  $executeRawUnsafe: jest.fn((sql: string) => {
    executeRawCalls.push(sql);
    return Promise.resolve(0);
  }),
  $queryRawUnsafe: jest.fn(() =>
    Promise.resolve([] as Array<{ name: string }>),
  ),
};

describe('ensureLlmCalibrationTable（存量库幂等补建）', () => {
  beforeEach(() => {
    executeRawCalls.length = 0;
    dbStub.$executeRawUnsafe.mockClear();
    dbStub.$queryRawUnsafe.mockClear();
  });

  it('两跑各发建表 + 族键唯一索引两条幂等 DDL（重放不抛）', async () => {
    await expect(ensureLlmCalibrationTable(dbStub)).resolves.toBeUndefined();
    await expect(ensureLlmCalibrationTable(dbStub)).resolves.toBeUndefined();

    const assertOneRunDdl = (sqls: string[]) => {
      const createTable = sqls.filter((s) =>
        s.includes('CREATE TABLE IF NOT EXISTS llmCalibration'),
      );
      expect(createTable).toHaveLength(1);
      // DDL 与 mirror electron/commons/prisma-client.ts 逐字同源（抽样
      // 关键列——七字段全列 + AUTOINCREMENT 主键形态）
      const ddl = createTable[0];
      for (const col of [
        'id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL',
        'familyKey TEXT NOT NULL',
        'providerType TEXT NOT NULL',
        'modelName TEXT NOT NULL',
        'samples INTEGER NOT NULL',
        'ratio REAL NOT NULL',
        'updatedAt DATETIME NOT NULL',
      ]) {
        expect(ddl).toContain(col);
      }
      // 族键唯一索引（prisma @unique 默认名）：每族恰一行，即写 upsert 幂等
      expect(
        sqls.filter((s) =>
          s.includes(
            'CREATE UNIQUE INDEX IF NOT EXISTS llmCalibration_familyKey_key ON llmCalibration (familyKey)',
          ),
        ),
      ).toHaveLength(1);
    };

    // 首跑两条 DDL（建表 + 具名唯一索引）
    assertOneRunDdl(executeRawCalls.slice(0, 2));
    // 次跑再发两条（幂等重放，无失败即不抛）
    assertOneRunDdl(executeRawCalls.slice(2));
    expect(executeRawCalls).toHaveLength(4);
  });

  it('PG 主库引擎早退：不发任何 raw 调用（DDL 单源交给派生 schema migrate deploy）', async () => {
    // 双引擎 spec：postgres 态本 DDL 是 SQLite 方言（AUTOINCREMENT 解析期
    // 即语法错），必须跳过——早退零调用钉死（引擎由入参显式给定，不依赖
    // 测试环境 env）
    await expect(
      ensureLlmCalibrationTable(dbStub, 'postgres'),
    ).resolves.toBeUndefined();
    expect(dbStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(dbStub.$queryRawUnsafe).not.toHaveBeenCalled();
  });
});

describe('llmCalibration 校准持久化链（真库）', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  beforeEach(() => {
    // EMA 内存态复位：持久化链必须从干净内存态观测回灌/即写
    resetTokenCountingForTests();
  });

  it('回灌存续锚：写行 → 重置内存 EMA → loadCalibrationStateFromDb → 比率生效（门槛/无效行口径不变）', async () => {
    // 三行构造（desktop T2 回灌锚同款）：≥3 直效 / 无效拒收 / <3 门槛恒 1
    for (const [modelName, samples, ratio] of [
      ['cal-a', 3, 0.5],
      ['cal-b', 0, 9],
      ['cal-c', 2, 0.9],
    ] as Array<[string, number, number]>) {
      await db.prisma.llmCalibration.create({
        data: {
          familyKey: modelFamilyKey('openai-compatible', modelName),
          providerType: 'openai-compatible',
          modelName,
          samples,
          ratio,
          updatedAt: new Date(),
        },
      });
    }
    await loadCalibrationStateFromDb(db.prisma);
    // samples≥3：比率立即生效（3 样本门槛存续——回灌语义=状态恢复）
    expect(calibrationRatio('openai-compatible/cal-a')).toBe(0.5);
    // 无效行（samples=0）：core loadCalibrationState 拒收，比率恒 1
    expect(calibrationRatio('openai-compatible/cal-b')).toBe(1);
    // samples<3：门槛口径不变，比率恒 1
    expect(calibrationRatio('openai-compatible/cal-c')).toBe(1);
  });

  it('即写锚：采样后 saveCalibrationState 落族行；重复采样 upsert 同一行（samples 递增）', async () => {
    const FAM = modelFamilyKey('openai-compatible', 'cal-w');
    // 3 样本 → 比率 0.5（recordUsageSample 100→50）
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAM, 100, 50);
    }
    saveCalibrationState(db.prisma, 'openai-compatible', 'cal-w');
    const row = () =>
      db.prisma.llmCalibration.findUnique({ where: { familyKey: FAM } });
    // saveCalibrationState fire-and-forget（void 不 await）：轮询等行落库
    let first: {
      id: number;
      familyKey: string;
      providerType: string;
      modelName: string;
      samples: number;
      ratio: number;
    } | null = null;
    for (let i = 0; i < 200 && !first; i++) {
      first = await row();
      if (!first) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    expect(first).toMatchObject({
      familyKey: FAM,
      providerType: 'openai-compatible',
      modelName: 'cal-w',
      samples: 3,
      ratio: 0.5,
    });
    // 再采样（100→200，样本比率 2 在 clamp 域内不截）→ EMA
    // 0.5×0.7+2×0.3=0.95 → 同一行 upsert 刷新（familyKey 唯一，非新行）
    recordUsageSample(FAM, 100, 200);
    saveCalibrationState(db.prisma, 'openai-compatible', 'cal-w');
    let second: { id: number; samples: number; ratio: number } | null = null;
    for (let i = 0; i < 200; i++) {
      second = await row();
      if (second && second.samples === 4) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(second).not.toBeNull();
    expect(second!.id).toBe(first!.id);
    const rowCount = await db.prisma.llmCalibration.count({
      where: { familyKey: FAM },
    });
    expect(rowCount).toBe(1);
    expect(second!.samples).toBe(4);
    expect(second!.ratio).toBeCloseTo(0.95, 10);
    // 内存态与落库行一致（重启回灌闭环的读侧同源）
    expect(calibrationRatio(FAM)).toBeCloseTo(0.95, 10);
  });

  it('DB 层唯一约束锚：同族键双行 create 炸唯一索引', async () => {
    const dup = {
      familyKey: 'openai-compatible/dup',
      providerType: 'openai-compatible',
      modelName: 'dup',
      samples: 1,
      ratio: 1,
      updatedAt: new Date(),
    };
    await db.prisma.llmCalibration.create({ data: dup });
    await expect(
      db.prisma.llmCalibration.create({ data: dup }),
    ).rejects.toThrow();
  });
});
