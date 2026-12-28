-- 工作流团队共享 graphLibrary（设计 2026-12-28）Task 1：PG 方言变体（主
-- schema 单源派生；SQLite 端 19_graph_team_library 同语义——列名/nullable
-- 两端一致；索引名两端一致；uuid 由 client 侧 @default(uuid()) 生成，无 DB
-- 端默认值；无外键 relationMode=prisma，删除级联版本行在 service 层维护）。
CREATE TABLE "CentralGraph" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "graphJson" TEXT NOT NULL,
    "tagsJson" TEXT,
    "refsJson" TEXT NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByMemberId" TEXT NOT NULL,
    "lastModifiedByMemberId" TEXT NOT NULL,
    "lastModifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CentralGraph_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CentralGraph_lastModifiedAt_idx" ON "CentralGraph"("lastModifiedAt");

CREATE TABLE "CentralGraphVersion" (
    "id" TEXT NOT NULL,
    "graphId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "graphJson" TEXT NOT NULL,
    "refsJson" TEXT NOT NULL,
    "modifiedByMemberId" TEXT NOT NULL,
    "modifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CentralGraphVersion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CentralGraphVersion_graphId_version_idx" ON "CentralGraphVersion"("graphId", "version");
