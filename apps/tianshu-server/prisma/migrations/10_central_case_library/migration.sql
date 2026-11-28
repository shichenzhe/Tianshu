-- 四期二线中心用例库（spec 2026-11-28）Task 1：团队共享用例两表——
-- CentralTestCase（R73 必带 baseUrl、R63 软锁租约两列、乐观锁 version）
-- 与 CentralTestCaseVersion（R66 全量快照：回滚=以目标版为新 version 追加，
-- 历史只增不改）。无外键（relationMode=prisma），删除级联在 service 层维护；
-- 索引名与 prisma 生成形态一致（{table}_{field...}_idx）；uuid 由 client 侧
-- @default(uuid()) 生成，无 DB 端默认值。PG 端 10_central_case_library 同
-- 语义，列名/nullable 两端一致。
CREATE TABLE "CentralTestCase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "description" TEXT,
    "stepsJson" TEXT NOT NULL,
    "tagsJson" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByMemberId" TEXT NOT NULL,
    "lastModifiedByMemberId" TEXT NOT NULL,
    "lastModifiedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editingMemberId" TEXT,
    "editingSince" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "CentralTestCase_lastModifiedAt_idx" ON "CentralTestCase"("lastModifiedAt");

CREATE TABLE "CentralTestCaseVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "caseId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "stepsJson" TEXT NOT NULL,
    "modifiedByMemberId" TEXT NOT NULL,
    "modifiedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "CentralTestCaseVersion_caseId_version_idx" ON "CentralTestCaseVersion"("caseId", "version");
