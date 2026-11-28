-- 一线团队鉴权（spec 2026-11-28）Task 1：成员体系底座三表——PG 方言变体
-- （主 schema 单源派生；SQLite 端 8_team_member 同语义——索引/唯一约束名
-- 两端一致；uuid 由 client 侧 @default(uuid()) 生成，无 DB 端默认值）。
CREATE TABLE "TeamMember" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "akHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),

    CONSTRAINT "TeamMember_pkey" PRIMARY KEY ("id")
);

-- AK 摘要唯一（resolveByAk 按 hash 唯一索引定位）
CREATE UNIQUE INDEX "TeamMember_akHash_key" ON "TeamMember"("akHash");
CREATE INDEX "TeamMember_status_idx" ON "TeamMember"("status");

CREATE TABLE "TeamInvite" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "TeamInvite_pkey" PRIMARY KEY ("id")
);

-- 邀请码摘要唯一（join 按 hash 定位）
CREATE UNIQUE INDEX "TeamInvite_codeHash_key" ON "TeamInvite"("codeHash");

CREATE TABLE "MemberActionLog" (
    "id" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberActionLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MemberActionLog_createdAt_idx" ON "MemberActionLog"("createdAt" DESC);
CREATE INDEX "MemberActionLog_memberId_idx" ON "MemberActionLog"("memberId");
