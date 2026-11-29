-- approvalPending sessionId 单列索引收编（审批消费批 Task 2 强制输入，T1
-- 复合索引 (sessionId, toolName, argsDigest) 落位后的冗余拆除）：最左前缀
-- 被复合索引覆盖，单列成对 DROP。IF EXISTS 幂等——新建库（7_ 起索引均由
-- 复合直建或本迁移已拆）与既有库均不炸。
DROP INDEX IF EXISTS "approvalPending_sessionId_idx";
