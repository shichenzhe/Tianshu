-- approvalPending argsDigest（审批消费批 Task 1，成员决议稳定键）：PG
-- 方言变体（主 schema 单源派生；SQLite 端 13_approval_args_digest 同语义
-- ——列名/nullable/索引两端一致）。缺席参数/旧行恒 NULL。
ALTER TABLE "approvalPending" ADD COLUMN "argsDigest" TEXT;

CREATE INDEX IF NOT EXISTS "approvalPending_sessionId_toolName_argsDigest_idx" ON "approvalPending" ("sessionId", "toolName", "argsDigest");
