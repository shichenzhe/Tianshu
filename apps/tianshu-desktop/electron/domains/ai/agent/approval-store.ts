/**
 * 审批挂起持久化适配器（A1 批 Task 5）：ApprovalCoordinator 的 prisma
 * 落库实现——协调器契约「实现自吞异常不 reject」，此处 catch + Log 收口
 * （落库失败降级为内存态，审批决议链不受影响）
 */
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import type { ApprovalPersistence } from "./approval";

/** prisma 适配单例（ChatService 装配消费；导出供测试直取） */
export function createPrismaApprovalStore(): ApprovalPersistence {
  return {
    insert: async (meta) => {
      try {
        await prisma.approvalPending.create({
          data: {
            toolCallId: meta.toolCallId,
            sessionId: meta.sessionId,
            userId: meta.userId ?? undefined,
            toolName: meta.toolName,
            argSummary: meta.argSummary,
            messageId: meta.messageId ?? undefined,
          },
        });
      } catch (e) {
        Log.warn("审批挂起落库失败（降级为内存态）", e);
      }
    },
    remove: async (toolCallId) => {
      try {
        await prisma.approvalPending.deleteMany({ where: { toolCallId } });
      } catch (e) {
        Log.warn("审批挂起删行失败", e);
      }
    },
    removeBySession: async (sessionId) => {
      try {
        await prisma.approvalPending.deleteMany({ where: { sessionId } });
      } catch (e) {
        Log.warn("审批挂起按会话删行失败", e);
      }
    },
    list: async () => {
      try {
        const rows = await prisma.approvalPending.findMany({
          orderBy: { id: "asc" },
        });
        return rows.map((row) => ({
          toolCallId: row.toolCallId,
          sessionId: row.sessionId,
          userId: row.userId ?? null,
          toolName: row.toolName,
          argSummary: row.argSummary,
          messageId: row.messageId ?? null,
        }));
      } catch (e) {
        Log.warn("审批挂起行扫描失败", e);
        return [];
      }
    },
  };
}
