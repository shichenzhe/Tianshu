-- approvalPending argsDigest（审批消费批 Task 1，成员决议稳定键）：参数摘要
-- sha256(toolName\n+JSON.stringify(args)) 截 16 hex——成员审批决议跨中断
-- 传递按 (sessionId, toolName, argsDigest) 匹配挂起行。nullable：缺席参数/
-- 旧行恒 NULL。SQLite 存量升级库由桌面侧 ensureApprovalPendingTable 启动
-- 幂等补列同款语义（无桌面 ensure 面——server 迁移成对即本文件）。
ALTER TABLE "approvalPending" ADD COLUMN "argsDigest" TEXT;

-- 成员稳定键查询索引（T2 查表用）；既有 sessionId 单列索引保留不动
CREATE INDEX IF NOT EXISTS "approvalPending_sessionId_toolName_argsDigest_idx" ON "approvalPending" ("sessionId", "toolName", "argsDigest");
