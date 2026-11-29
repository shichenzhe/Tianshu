-- 四期四线团队凭据 vault（spec 2026-11-29）Task 1：PG 方言变体（主 schema
-- 单源派生；SQLite 端 12_team_credential_vault 同语义——列名/nullable 两端
-- 一致；索引名两端一致；uuid 由 client 侧 @default(uuid()) 生成，无 DB 端
-- 默认值；无外键 relationMode=prisma，删除级联在 service 层）。
CREATE TABLE "TeamCredential" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByMemberId" TEXT NOT NULL,
    "lastModifiedByMemberId" TEXT NOT NULL,
    "lastModifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastRefreshedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeamCredential_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TeamCredential_name_idx" ON "TeamCredential"("name");

CREATE TABLE "TeamCredentialVersion" (
    "id" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "sealedBlob" TEXT NOT NULL,
    "modifiedByMemberId" TEXT NOT NULL,
    "modifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamCredentialVersion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TeamCredentialVersion_credentialId_version_idx" ON "TeamCredentialVersion"("credentialId", "version");

ALTER TABLE "CentralTestCase" ADD COLUMN "credentialId" TEXT;
