import { engineOf, overriddenDbUrl, type DbEngine } from './db-url';

/**
 * 审批挂起表建表（A1 批 Task 5，消息级重建折中）：启动幂等补建——
 * ensureDatabase 的 migrate deploy 只覆盖「缺库/空壳首启」，存量部署升级库
 * 就绪即跳过（快路径），approvalPending 建表无路径（chat 审批落行 no such
 * table 100% 失败）。DDL 与 mirror electron/commons/prisma-client.ts 的
 * ensureApprovalPendingTable 逐字同源；schema.prisma 模型保留（新库走
 * 7_approval_pending 增量迁移建表）。须在 ensureDatabase 之后调用。
 * argsDigest 补列/复合索引（审批消费批 Task 1，mirror 同款 pragma 判缺
 * ALTER 惯例——migrate deploy 已升级库走 13_ 迁移，ensure 快路径库走此处）；
 * sessionId 单列索引收编（审批消费批 Task 2 强制输入）迁移走 14_，ensure
 * 快路径库走此处 DROP IF EXISTS 同款幂等。
 */
/** 结构最小面：仅需执行原生 DDL（PrismaService / 测试桩同构满足） */
interface RawExecutor {
  $executeRawUnsafe(sql: string): Promise<number>;
  $queryRawUnsafe<T>(sql: string): Promise<T>;
}

export async function ensureApprovalPendingTable(
  db: RawExecutor,
  engine: DbEngine = engineOf(overriddenDbUrl()),
): Promise<void> {
  // PG 主库无「存量升级库」面：ensureDatabase 的 PG 分支每次启动都跑派生
  // schema migrate deploy（幂等，approvalPending 表/索引在 7_ 与 13_ 增量
  // 迁移内全覆盖）；本 DDL 是 SQLite 方言（AUTOINCREMENT 在 PG 解析期即
  // 语法错）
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
  // 旧库补列（mirror ensureApprovalPendingTable 同款）：CREATE TABLE IF NOT
  // EXISTS 不补列，pragma 判缺席后 ALTER——argsDigest（审批消费批 T1）
  const approvalColumns = await db.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('approvalPending')",
  );
  if (!approvalColumns.some((col) => col.name === 'argsDigest')) {
    await db.$executeRawUnsafe(
      'ALTER TABLE approvalPending ADD COLUMN argsDigest TEXT',
    );
  }
  // sessionId 单列索引收编（审批消费批 T2 强制输入，mirror 同款）：最左前缀
  // 被复合索引覆盖成对 DROP IF EXISTS——幂等容新建库（本 ensure 建表路径
  // 不再建单列）与既有库
  await db.$executeRawUnsafe(
    'DROP INDEX IF EXISTS approvalPending_sessionId_idx',
  );
  // 成员决议稳定键查询索引（审批消费批 T1，T2 二级键查表用）
  await db.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS approvalPending_sessionId_toolName_argsDigest_idx ON approvalPending (sessionId, toolName, argsDigest)',
  );
}
