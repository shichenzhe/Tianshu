-- 四期三线 server 执行（spec 2026-11-29）Task 1：run 台账镜像表——
-- TestRun（只收 server run，R88；行由执行器锁获取后才落，R97 数据面）与
-- TestStepResult（步骤级结果 append-only）。调度挂接列：automationTask
-- +uitestTargetJson（targetKind=uitest 批目标 {centralCaseIds: string[]}
-- 序列化）+createdByMemberId（团队调度创建者——R98 权限判定与列表显示
-- 数据源，member 建的行 userId=null）；automationRun +uitestResultJson
-- （批聚合——镜像桌面 v3）。无外键（relationMode=prisma），删除级联在
-- service 层维护；索引名与 prisma 生成形态一致（{table}_{field...}_idx）；
-- uuid 由 client 侧 @default(uuid()) 生成，无 DB 端默认值。PG 端
-- 15_uitest_run 同语义，列名/nullable 两端一致。
CREATE TABLE "TestRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "centralCaseId" TEXT NOT NULL,
    "triggerType" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "stepTotal" INTEGER NOT NULL DEFAULT 0,
    "stepPassed" INTEGER NOT NULL DEFAULT 0,
    "stepFailed" INTEGER NOT NULL DEFAULT 0,
    "stepsSnapshotJson" TEXT NOT NULL,
    "triggeredByMemberId" TEXT NOT NULL,
    "automationRunId" INTEGER,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "errorText" TEXT
);

CREATE INDEX "TestRun_centralCaseId_startedAt_idx" ON "TestRun"("centralCaseId", "startedAt");

CREATE TABLE "TestStepResult" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "stepIndex" INTEGER NOT NULL,
    "stepTitle" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "errorClass" TEXT,
    "errorText" TEXT,
    "screenshotRelPath" TEXT,
    "diffImageRelPath" TEXT,
    "durationMs" INTEGER
);

CREATE INDEX "TestStepResult_runId_idx" ON "TestStepResult"("runId");

ALTER TABLE "automationTask" ADD COLUMN "uitestTargetJson" TEXT;
ALTER TABLE "automationTask" ADD COLUMN "createdByMemberId" TEXT;
ALTER TABLE "automationRun" ADD COLUMN "uitestResultJson" TEXT;
