-- 四期四线团队凭据 vault（spec 2026-11-29）Task 1：TeamCredential（R84
-- name 唯一含软删行——DB 层不建唯一索引，软删行共享名字语义，唯一性
-- service 层事务内查改保证，@@index([name]) 辅助查改；R78 lastRefreshedAt
-- 新鲜度基准；R80 deletedAt 软删标记）与 TeamCredentialVersion（团队钥
-- 密封 blob 版本快照，append-only 只留最新 5 版，截最旧在 service 层）；
-- CentralTestCase +credentialId（团队凭据引用——当前行属性不进版本快照，
-- 回滚不动凭据关联防悬空引用，R79）。无外键（relationMode=prisma），删除
-- 级联在 service 层维护；索引名与 prisma 生成形态一致（{table}_{field}_idx）；
-- uuid 由 client 侧 @default(uuid()) 生成，无 DB 端默认值。PG 端
-- 12_team_credential_vault 同语义，列名/nullable 两端一致。
CREATE TABLE "TeamCredential" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByMemberId" TEXT NOT NULL,
    "lastModifiedByMemberId" TEXT NOT NULL,
    "lastModifiedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastRefreshedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "TeamCredential_name_idx" ON "TeamCredential"("name");

CREATE TABLE "TeamCredentialVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "credentialId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "sealedBlob" TEXT NOT NULL,
    "modifiedByMemberId" TEXT NOT NULL,
    "modifiedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "TeamCredentialVersion_credentialId_version_idx" ON "TeamCredentialVersion"("credentialId", "version");

ALTER TABLE "CentralTestCase" ADD COLUMN "credentialId" TEXT;
