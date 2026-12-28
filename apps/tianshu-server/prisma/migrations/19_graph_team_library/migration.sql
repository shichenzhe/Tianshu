-- 工作流团队共享 graphLibrary（设计 2026-12-28）Task 1：CentralGraph
-- （中心工作流库条目主行——发布即搬家、中心库真源，本地退为镜像；
-- graphJson 发布时的图定义快照；refsJson 引用边 [{ nodeId, refCentralId,
-- refName }]——拉取方引用重写按 nodeId 定位；version 乐观锁 1 递增；
-- lastModifiedAt 列表倒序基准）与 CentralGraphVersion（中心版本链
-- append-only 只增不改，回滚=以目标版快照为新 version 追加；快照含
-- name/description/graphJson/refsJson）。无外键（relationMode=prisma），
-- 删除级联版本行在 service 层维护；索引名与 prisma 生成形态一致
-- （{table}_{field}_idx）；uuid 由 client 侧 @default(uuid()) 生成，无 DB
-- 端默认值。PG 端 19_graph_team_library 同语义，列名/nullable 两端一致。
CREATE TABLE "CentralGraph" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "graphJson" TEXT NOT NULL,
    "tagsJson" TEXT,
    "refsJson" TEXT NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByMemberId" TEXT NOT NULL,
    "lastModifiedByMemberId" TEXT NOT NULL,
    "lastModifiedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "CentralGraph_lastModifiedAt_idx" ON "CentralGraph"("lastModifiedAt");

CREATE TABLE "CentralGraphVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "graphId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "graphJson" TEXT NOT NULL,
    "refsJson" TEXT NOT NULL,
    "modifiedByMemberId" TEXT NOT NULL,
    "modifiedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "CentralGraphVersion_graphId_version_idx" ON "CentralGraphVersion"("graphId", "version");
