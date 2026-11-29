-- 四期三线 server 执行（spec 2026-11-29）Task 1：run 台账镜像表——PG 方言
-- 变体（主 schema 单源派生；SQLite 端 15_uitest_run 同语义——列名/nullable
-- 两端一致；索引名两端一致；uuid 由 client 侧 @default(uuid()) 生成，无 DB
-- 端默认值；无外键 relationMode=prisma，删除级联在 service 层维护）。
CREATE TABLE "TestRun" (
    "id" TEXT NOT NULL,
    "centralCaseId" TEXT NOT NULL,
    "triggerType" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "stepTotal" INTEGER NOT NULL DEFAULT 0,
    "stepPassed" INTEGER NOT NULL DEFAULT 0,
    "stepFailed" INTEGER NOT NULL DEFAULT 0,
    "stepsSnapshotJson" TEXT NOT NULL,
    "triggeredByMemberId" TEXT NOT NULL,
    "automationRunId" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "errorText" TEXT,

    CONSTRAINT "TestRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TestRun_centralCaseId_startedAt_idx" ON "TestRun"("centralCaseId", "startedAt");

CREATE TABLE "TestStepResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "stepIndex" INTEGER NOT NULL,
    "stepTitle" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "errorClass" TEXT,
    "errorText" TEXT,
    "screenshotRelPath" TEXT,
    "diffImageRelPath" TEXT,
    "durationMs" INTEGER,

    CONSTRAINT "TestStepResult_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TestStepResult_runId_idx" ON "TestStepResult"("runId");

ALTER TABLE "automationTask" ADD COLUMN "uitestTargetJson" TEXT;
ALTER TABLE "automationTask" ADD COLUMN "createdByMemberId" TEXT;
ALTER TABLE "automationRun" ADD COLUMN "uitestResultJson" TEXT;
