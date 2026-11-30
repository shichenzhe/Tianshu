import { engineOf, overriddenDbUrl, type DbEngine } from './db-url';

/**
 * 校准 EMA 状态表建表（校准持久化批 Task 3，spec 2026-11-30 §3）：
 * 启动幂等补建——ensureDatabase 的 migrate deploy 只覆盖「缺库/空壳
 * 首启」，存量部署升级库就绪即跳过（快路径），llmCalibration 建表无路径
 * （校准即写 100% upsert 失败、回灌 findMany no such table）。DDL 与
 * mirror electron/commons/prisma-client.ts 的 ensureLlmCalibrationTable
 * 逐字同源；schema.prisma 模型保留（新库 migrate deploy 经 17_llm_calibration
 * 增量迁移建表用；PG 态基线 migrate deploy 全覆盖）。须在 ensureDatabase
 * 之后调用。
 */
/** 结构最小面：仅需执行原生 DDL（PrismaService / 测试桩同构满足） */
interface RawExecutor {
  $executeRawUnsafe(sql: string): Promise<number>;
}

export async function ensureLlmCalibrationTable(
  db: RawExecutor,
  engine: DbEngine = engineOf(overriddenDbUrl()),
): Promise<void> {
  // PG 主库无「存量升级库」面：ensureDatabase 的 PG 分支每次启动都跑派生
  // schema migrate deploy（幂等，17_llm_calibration 在迁移链内全覆盖）；
  // 本 DDL 是 SQLite 方言（AUTOINCREMENT 在 PG 解析期即语法错——表已存在
  // 也躲不过 IF NOT EXISTS 的解析），postgres 态跳过，DDL 单源交给迁移链。
  if (engine === 'postgres') {
    return;
  }
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS llmCalibration (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      familyKey TEXT NOT NULL,
      providerType TEXT NOT NULL,
      modelName TEXT NOT NULL,
      samples INTEGER NOT NULL,
      ratio REAL NOT NULL,
      updatedAt DATETIME NOT NULL
    )
  `);
  await db.$executeRawUnsafe(
    'CREATE UNIQUE INDEX IF NOT EXISTS llmCalibration_familyKey_key ON llmCalibration (familyKey)',
  );
}
