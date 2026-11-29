-- llmCallEvent/toolCallEvent 图三关联键（C2 批 Task 1，trace 粒度）：PG
-- 方言变体（主 schema 单源派生；SQLite 端 11_monitor_graph_keys 同语义
-- ——列名/nullable 两端一致）。chat/automation 场景恒 NULL。
ALTER TABLE "llmCallEvent" ADD COLUMN "graphRunId" INTEGER;
ALTER TABLE "llmCallEvent" ADD COLUMN "graphNodeId" TEXT;
ALTER TABLE "llmCallEvent" ADD COLUMN "nodeRound" INTEGER;
ALTER TABLE "toolCallEvent" ADD COLUMN "graphRunId" INTEGER;
ALTER TABLE "toolCallEvent" ADD COLUMN "graphNodeId" TEXT;
ALTER TABLE "toolCallEvent" ADD COLUMN "nodeRound" INTEGER;
