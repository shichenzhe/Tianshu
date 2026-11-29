-- llmCallEvent/toolCallEvent 图三关联键（C2 批 Task 1，trace 粒度）：graph
-- 场景 per-step 事件挂节点（graphRunId 对 automationRun.id / graphNodeId
-- 对 graphRunNode.nodeId / nodeRound 节点内第几轮 agent 循环，1 基）。
-- SQLite 存量升级库由桌面侧 ensureMonitorTables 启动幂等补建同款语义
-- （无桌面 ensure 面——server 迁移成对即本文件）；nullable：chat/
-- automation 场景恒 NULL（缺席不落，现状零变化）。
ALTER TABLE "llmCallEvent" ADD COLUMN "graphRunId" INTEGER;
ALTER TABLE "llmCallEvent" ADD COLUMN "graphNodeId" TEXT;
ALTER TABLE "llmCallEvent" ADD COLUMN "nodeRound" INTEGER;
ALTER TABLE "toolCallEvent" ADD COLUMN "graphRunId" INTEGER;
ALTER TABLE "toolCallEvent" ADD COLUMN "graphNodeId" TEXT;
ALTER TABLE "toolCallEvent" ADD COLUMN "nodeRound" INTEGER;
