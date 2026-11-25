-- 审批挂起表（A1 批 Task 5，消息级重建折中）：PG 方言变体（主 schema 单源
-- 派生；SQLite 端 7_approval_pending 同语义——索引/唯一约束名两端一致）
CREATE TABLE "approvalPending" (
    "id" SERIAL PRIMARY KEY NOT NULL,
    "toolCallId" TEXT NOT NULL,
    "sessionId" INTEGER NOT NULL,
    "userId" INTEGER,
    "toolName" TEXT NOT NULL,
    "argSummary" TEXT NOT NULL,
    "messageId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "approvalPending_toolCallId_key" ON "approvalPending"("toolCallId");
CREATE INDEX "approvalPending_sessionId_idx" ON "approvalPending"("sessionId");
