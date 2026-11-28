-- 四期二线中心用例库（spec 2026-11-28）Task 1：团队共享用例两表——PG 方言
-- 变体（主 schema 单源派生；SQLite 端 10_central_case_library 同语义——
-- 列名/nullable 两端一致；索引名两端一致；uuid 由 client 侧 @default(uuid())
-- 生成，无 DB 端默认值；无外键 relationMode=prisma，删除级联在 service 层）。
CREATE TABLE "CentralTestCase" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "description" TEXT,
    "stepsJson" TEXT NOT NULL,
    "tagsJson" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByMemberId" TEXT NOT NULL,
    "lastModifiedByMemberId" TEXT NOT NULL,
    "lastModifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editingMemberId" TEXT,
    "editingSince" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CentralTestCase_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CentralTestCase_lastModifiedAt_idx" ON "CentralTestCase"("lastModifiedAt");

CREATE TABLE "CentralTestCaseVersion" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "stepsJson" TEXT NOT NULL,
    "modifiedByMemberId" TEXT NOT NULL,
    "modifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CentralTestCaseVersion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CentralTestCaseVersion_caseId_version_idx" ON "CentralTestCaseVersion"("caseId", "version");
