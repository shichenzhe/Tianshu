-- /electron/infrastructure/script/v2/upgrade-table.sql
-- v2 增量建表（uitest 域 spec 2026-11-26 §3）：测试用例/运行/步骤结果三表。
-- v1 为发布前全量快照不再回写；本文件只含 v2 增量，IF NOT EXISTS 幂等，
-- 新装库（v1 建全量后逐版到 v2）与旧库升级同走本脚本

--/p 新建测试用例表（uitest）：stepsJson 为 @tianshu-core 步骤 zod 序列化
--/p （三期 R33 起新增 credentialId 凭据引用列——增量在 script/v4/
--/p upgrade-table.sql ALTER，本建表保持 v2 形态不回写）
CREATE TABLE IF NOT EXISTS testCase (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    userId INTEGER NOT NULL,
    workspaceId INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NULL,
    baseUrl TEXT NULL,
    stepsJson TEXT NOT NULL,
    tagsJson TEXT NULL,
    enabled BOOLEAN NOT NULL DEFAULT 1,
    storageStateRelPath TEXT NULL,
    createdBySessionId INTEGER NULL,
    createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt DATETIME NOT NULL,
    lastRunAt DATETIME NULL
);

--/p 用例列表按用户+工作空间过滤
--/ignore
CREATE INDEX IF NOT EXISTS testCase_userId_workspaceId_index ON testCase (userId, workspaceId);

--/p 新建测试运行表（uitest）：triggerType replay|ai|heal|schedule（schedule
--/p = automation 定时回归批触发，uitest 二期 T2 参数化）；status running|passed|failed|error；
--/p stepsSnapshotJson 为执行时步骤快照（自愈/审计依据，用例后续改动不覆盖）
CREATE TABLE IF NOT EXISTS testRun (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    caseId INTEGER NOT NULL,
    triggerType TEXT NOT NULL,
    status TEXT NOT NULL,
    passedSteps INTEGER NOT NULL DEFAULT 0,
    failedSteps INTEGER NOT NULL DEFAULT 0,
    totalSteps INTEGER NOT NULL DEFAULT 0,
    durationMs INTEGER NULL,
    sessionId INTEGER NULL,
    stepsSnapshotJson TEXT NOT NULL,
    error TEXT NULL,
    startedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finishedAt DATETIME NULL
);

--/ignore
CREATE INDEX IF NOT EXISTS testRun_caseId_index ON testRun (caseId);
--/ignore
CREATE INDEX IF NOT EXISTS testRun_startedAt_index ON testRun (startedAt);

--/p 新建测试步骤结果表（uitest）：失败步强制截图，screenshotPath 相对数据根
--/p （三期 R27 起新增 diffImageRelPath 视觉 diff 图列——增量在 script/
--/p v4/upgrade-table.sql ALTER，本建表保持 v2 形态不回写）
CREATE TABLE IF NOT EXISTS testStepResult (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    runId INTEGER NOT NULL,
    stepIndex INTEGER NOT NULL,
    stepKind TEXT NOT NULL,
    action TEXT NULL,
    status TEXT NOT NULL,
    detail TEXT NULL,
    durationMs INTEGER NULL,
    screenshotPath TEXT NULL,
    startedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

--/ignore
CREATE INDEX IF NOT EXISTS testStepResult_runId_index ON testStepResult (runId);
