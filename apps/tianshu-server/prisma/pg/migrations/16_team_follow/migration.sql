-- 四期五线通知分发与关注（spec 2026-11-30）Task 1：关注制通知订阅表
-- TeamFollow——PG 方言变体（主 schema 单源派生；SQLite 端 16_team_follow
-- 同语义——列名/nullable 两端一致；唯一索引名两端一致；uuid 由 client 侧
-- @default(uuid()) 生成，无 DB 端默认值；无外键 relationMode=prisma，
-- 成员吊销/目标删除不级联，受众查询按具体 targetId 定位幽灵行不命中）。
CREATE TABLE "TeamFollow" (
    "id" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamFollow_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TeamFollow_memberId_targetType_targetId_key" ON "TeamFollow"("memberId", "targetType", "targetId");
