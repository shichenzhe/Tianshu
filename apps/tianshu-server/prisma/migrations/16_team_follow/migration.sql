-- 四期五线通知分发与关注（spec 2026-11-30）Task 1：关注制通知订阅表
-- TeamFollow——run 终态受众计算（R101/R102）的订阅源。targetType
-- "case"|"schedule"，targetId=centralCaseId 或 automationTask.id 字符串化；
-- 唯一 (memberId, targetType, targetId) 直接建 DB 层唯一索引（无软删/共享
-- 名语义，R104——与 TeamCredential 名字唯一性有意不同）。无外键
-- （relationMode=prisma），成员吊销/目标删除不级联（受众查询按具体
-- targetId 定位，幽灵行不命中）；索引名与 prisma 生成形态一致
-- （{table}_{field...}_key）；uuid 由 client 侧 @default(uuid()) 生成，无
-- DB 端默认值。PG 端 16_team_follow 同语义，列名/nullable 两端一致。
CREATE TABLE "TeamFollow" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memberId" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "TeamFollow_memberId_targetType_targetId_key" ON "TeamFollow"("memberId", "targetType", "targetId");
