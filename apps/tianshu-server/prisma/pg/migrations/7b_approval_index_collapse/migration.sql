-- 目录名 7b_（原 14_）：同 7a_ 字典序依赖，2026-11-30 随 SQLite 端一并改名。
-- approvalPending sessionId 单列索引收编（审批消费批 Task 2 强制输入，T1
-- 复合索引 (sessionId, toolName, argsDigest) 落位后的冗余拆除）：PG 方言
-- 变体（主 schema 单源派生；SQLite 端 7b_approval_index_collapse 同语义
-- ——索引名/拆除行为两端一致）。IF EXISTS 幂等。
DROP INDEX IF EXISTS "approvalPending_sessionId_idx";
