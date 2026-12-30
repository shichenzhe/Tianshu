-- 工作流团队共享 graphLibrary（设计 2026-12-28）移动端接入批（2026-12-30）：
-- GraphDefinition 加工作流库镜像三列（桌面 v23 同形态）——centralId 中心
-- 条目 id（uuid）/ centralVersion 上次拉取或同步时的中心版本 /
-- lastSyncedLocalVersion 上次对齐时本地乐观锁 version（「本地有改」判定
-- 基线）。NULL = 纯本地，不做存量回填；(userId, centralId) 唯一索引防
-- 并发双拉（SQLite 唯一索引 NULL 互不相等——存量纯本地图不受影响）。索
-- 引名与 schema 显式 map 一致（桌面 v23 同名）。PG 端
-- 20_graph_team_library_mirror 同语义，列名/nullable 两端一致。
ALTER TABLE "graphDefinition" ADD COLUMN "centralId" TEXT;
ALTER TABLE "graphDefinition" ADD COLUMN "centralVersion" INTEGER;
ALTER TABLE "graphDefinition" ADD COLUMN "lastSyncedLocalVersion" INTEGER;
CREATE UNIQUE INDEX "graphDefinition_userId_centralId_key" ON "graphDefinition"("userId", "centralId");
