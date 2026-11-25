-- 审批挂起表（A1 批 Task 5，消息级重建折中）：聊天面 write 工具挂起审批
-- 落行——request 落行、决议/超时/会话收尾删行；服务重启扫行恢复待审列表，
-- 决议以新输入续跑新流。SQLite 存量升级库（migrate deploy 快路径跳过）由
-- ensureApprovalPendingTable 启动幂等补建（ensureGraphRunNodeTable 先例）。
CREATE TABLE "approvalPending" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    "toolCallId" TEXT NOT NULL,
    "sessionId" INTEGER NOT NULL,
    "userId" INTEGER,
    "toolName" TEXT NOT NULL,
    "argSummary" TEXT NOT NULL,
    "messageId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 决议/超时删行主路径（toolCallId 定位）；会话删除联动按 sessionId
CREATE UNIQUE INDEX "approvalPending_toolCallId_key" ON "approvalPending"("toolCallId");
CREATE INDEX "approvalPending_sessionId_idx" ON "approvalPending"("sessionId");
