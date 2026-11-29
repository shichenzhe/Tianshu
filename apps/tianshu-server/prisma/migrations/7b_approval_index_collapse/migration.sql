-- 目录名 7b_（原 14_）：同 7a_ 字典序依赖（本文件 DROP 的索引由 7_ 建），
-- 2026-11-30 随 7a_ 一并改名。
-- approvalPending sessionId 单列索引收编（审批消费批 Task 2 强制输入，T1
-- 复合索引 (sessionId, toolName, argsDigest) 落位后的冗余拆除）：最左前缀
-- 被复合索引覆盖，单列成对 DROP。IF EXISTS 幂等——新建库（7_ 起索引均由
-- 复合直建或本迁移已拆）与既有库均不炸。
DROP INDEX IF EXISTS "approvalPending_sessionId_idx";
