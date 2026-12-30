-- 工作流团队共享 graphLibrary（设计 2026-12-28）移动端接入批（2026-12-30）：
-- GraphDefinition 加工作流库镜像三列（桌面 v23 同形态；主 schema 单源派生，
-- SQLite 端 20_graph_team_library_mirror 同语义——列名/nullable/索引名两端
-- 一致）。NULL = 纯本地，不做存量回填；(userId, centralId) 唯一索引防并发
-- 双拉（PG 唯一索引 NULL 互不相等——存量纯本地图不受影响）。
ALTER TABLE "graphDefinition" ADD COLUMN "centralId" TEXT;
ALTER TABLE "graphDefinition" ADD COLUMN "centralVersion" INTEGER;
ALTER TABLE "graphDefinition" ADD COLUMN "lastSyncedLocalVersion" INTEGER;
CREATE UNIQUE INDEX "graphDefinition_userId_centralId_key" ON "graphDefinition"("userId", "centralId");
