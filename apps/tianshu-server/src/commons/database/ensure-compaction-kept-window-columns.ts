import { engineOf, overriddenDbUrl, type DbEngine } from './db-url';

/**
 * session 表保留窗口两列启动幂等补列（会话压缩加固设计 §6 CH11，先例
 * ensureModelCapabilityColumns）：compactedKeptFromId / compactedKeptToId——
 * 压缩后最近几轮原文回到模型历史的 id 区间两端。迁移 21 只覆盖新库与 PG
 * （PG 每 boot migrate deploy 幂等增量）；SQLite 存量升级库走快路径不跑
 * migrate deploy（ensureDatabase 就绪即跳过），而 Prisma 生成的会话行 select
 * 列出全列——缺列时读会话行即失败、聊天主链整体不可用。启动探测补列承担
 * 存量库路径（新库/PG 不经此处）。须在 ensureDatabase 之后、首个会话读之前
 * 调用（PrismaService.onModuleInit）。
 */
/** 结构最小面：仅需执行原生 DDL/探测（PrismaService / 测试桩同构满足） */
interface RawExecutor {
  $executeRawUnsafe(sql: string): Promise<number>;
  $queryRawUnsafe(sql: string): Promise<unknown>;
}

/** 逐列 DDL（列名 → SQLite 方言 ADD COLUMN 语句，与迁移 21 逐字一致：可空、
 *  无默认、不回填——存量会话两列为空即旧行为） */
const KEPT_WINDOW_DDL: Array<{ column: string; sql: string }> = [
  {
    column: 'compactedKeptFromId',
    sql: 'ALTER TABLE "session" ADD COLUMN "compactedKeptFromId" INTEGER',
  },
  {
    column: 'compactedKeptToId',
    sql: 'ALTER TABLE "session" ADD COLUMN "compactedKeptToId" INTEGER',
  },
];

export async function ensureCompactionKeptWindowColumns(
  db: RawExecutor,
  engine: DbEngine = engineOf(overriddenDbUrl()),
): Promise<void> {
  // PG 无存量快路径缺口（每 boot migrate deploy 跑 21 增量），且
  // pragma_table_info 是 SQLite 方言——postgres 态跳过
  if (engine === 'postgres') {
    return;
  }
  const columns = (await db.$queryRawUnsafe(
    "SELECT name FROM pragma_table_info('session')",
  )) as Array<{ name: string }>;
  const existing = new Set(columns.map((column) => column.name));
  for (const { column, sql } of KEPT_WINDOW_DDL) {
    if (!existing.has(column)) {
      await db.$executeRawUnsafe(sql);
    }
  }
}
