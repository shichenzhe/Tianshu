// electron/infrastructure/migrations/constants.ts
/**
 * 迁移域共享常量（第三批 Task 3 补排：索引名字面量互钉单源）：唯一
 * 索引名原本散落四处字面量（steps.ts 的 DDL 与在场检查、
 * db-sql-consistency 文本对照、migration-runner 真库断言）——改名只动
 * 此处，四处经 import/推导互钉。零依赖纯常量模块（测试直引安全，不拉
 * prisma/electron 链——与 steps.ts 的重导入面分界）。
 */

/**
 * testCase 中心缓存并发防重唯一索引（v18，uitest P2 清账批 P2-2）：
 * (userId, workspaceId, centralId) 三列。命名跟随 prisma @@unique 默认
 * 索引名 <table>_<列串>_key（schema.prisma 的 @@unique 与本索引的对照
 * 由 db-sql-consistency 测试按该规则推导钉住）。
 */
export const TESTCASE_CENTRAL_UNIQUE_INDEX =
  "testCase_userId_workspaceId_centralId_key";
