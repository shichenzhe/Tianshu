import { engineOf, overriddenDbUrl, type DbEngine } from './db-url';

/**
 * 审批挂起表建表（A1 批 Task 5，消息级重建折中）：启动幂等补建——
 * ensureDatabase 的 migrate deploy 只覆盖「缺库/空壳首启」，存量部署升级库
 * 就绪即跳过（快路径），approvalPending 建表无路径（chat 审批落行 no such
 * table 100% 失败）。DDL 与 mirror electron/commons/prisma-client.ts 的
 * ensureApprovalPendingTable 逐字同源；schema.prisma 模型保留（新库走
 * 7_approval_pending 增量迁移建表）。须在 ensureDatabase 之后调用。
 */
/** 结构最小面：仅需执行原生 DDL（PrismaService / 测试桩同构满足） */
interface RawExecutor {
  $executeRawUnsafe(sql: string): Promise<number>;
}

export async function ensureApprovalPendingTable(
  db: RawExecutor,
  engine: DbEngine = engineOf(overriddenDbUrl()),
): Promise<void> {
  // PG 主库无「存量升级库」面：ensureDatabase 的 PG 分支每次启动都跑派生
  // schema migrate deploy（幂等，approvalPending 表/索引在 7_ 增量迁移内
  // 全覆盖）；本 DDL 是 SQLite 方言（AUTOINCREMENT 在 PG 解析期即语法错）
  if (engine === 'postgres') {
    return;
  }
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS approvalPending (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      toolCallId TEXT NOT NULL,
      sessionId INTEGER NOT NULL,
      userId INTEGER,
      toolName TEXT NOT NULL,
      argSummary TEXT NOT NULL,
      messageId INTEGER,
      createdAt DATETIME NOT NULL,
      CONSTRAINT approvalPending_toolCallId_key UNIQUE (toolCallId)
    )
  `);
  await db.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS approvalPending_sessionId_idx ON approvalPending (sessionId)',
  );
}
