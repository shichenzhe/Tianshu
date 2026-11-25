-- C3-b（A3 批 Task 5，2026-11-25）：环图重入轮次保真——graphRunNode 加
-- round 列（DEFAULT 1 回填旧行即首轮）+ 唯一键三列化 (runId, nodeId,
-- round)：同节点多轮执行逐轮落新行不再覆盖（旧二列唯一键下第二轮 create
-- 撞约束，靠 upsert 聚合一行末轮为准）。
-- SQLite 存量升级库快路径不跑迁移，由 ensureGraphRunNodeTable 启动幂等
-- 补列 + 重建唯一索引（ensureRunSessionColumns 先例）。
ALTER TABLE "graphRunNode" ADD COLUMN "round" INTEGER NOT NULL DEFAULT 1;
DROP INDEX IF EXISTS "graphRunNode_runId_nodeId_key";
CREATE UNIQUE INDEX "graphRunNode_runId_nodeId_round_key" ON "graphRunNode"("runId", "nodeId", "round");
