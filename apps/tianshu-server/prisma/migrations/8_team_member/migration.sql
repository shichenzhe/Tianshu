-- 一线团队鉴权（spec 2026-11-28）Task 1：成员体系底座三表——TeamMember
-- （R43/R45 连接身份域，不复用 User 登录域）、TeamInvite（R59 邀请码：hash
-- 库存/限次/限时/可吊销）、MemberActionLog（R49 照 RaAuditLog 同构
-- append-only）。无 Team 表（R43）；无外键（relationMode=prisma），关联在
-- service 层维护；索引/唯一约束名与 prisma 生成形态一致
-- （{table}_{field}_key / {table}_{field}_idx）。
CREATE TABLE "TeamMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "displayName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "akHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME
);

-- AK 摘要唯一（resolveByAk 按 hash 唯一索引定位）
CREATE UNIQUE INDEX "TeamMember_akHash_key" ON "TeamMember"("akHash");
CREATE INDEX "TeamMember_status_idx" ON "TeamMember"("status");

CREATE TABLE "TeamInvite" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "codeHash" TEXT NOT NULL,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" DATETIME NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" DATETIME
);

-- 邀请码摘要唯一（join 按 hash 定位）
CREATE UNIQUE INDEX "TeamInvite_codeHash_key" ON "TeamInvite"("codeHash");

CREATE TABLE "MemberActionLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memberId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "MemberActionLog_createdAt_idx" ON "MemberActionLog"("createdAt" DESC);
CREATE INDEX "MemberActionLog_memberId_idx" ON "MemberActionLog"("memberId");
