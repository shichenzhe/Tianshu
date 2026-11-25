/**
 * 审批挂起持久化适配器（A1 批 Task 5；自 mirror electron/domains/ai/agent/
 * approval-store.ts 同构移植）：ApprovalCoordinator 的 prisma 落库实现——
 * 协调器契约「实现自吞异常不 reject」，此处 catch + Logger 收口（落库失败
 * 降级为内存态，审批决议链不受影响）
 */
import { Logger } from '@nestjs/common';
import type { ApprovalPersistence } from './approval';

/** 结构最小面：approvalPending 模型代理（PrismaService / 测试桩同构满足） */
interface ApprovalPendingClient {
  approvalPending: {
    create(args: { data: Record<string, unknown> }): Promise<unknown>;
    deleteMany(args: {
      where: { toolCallId?: string; sessionId?: number };
    }): Promise<{ count: number }>;
    findMany(args?: { orderBy?: { id: 'asc' | 'desc' } }): Promise<
      Array<{
        toolCallId: string;
        sessionId: number;
        userId: number | null;
        toolName: string;
        argSummary: string;
        messageId: number | null;
      }>
    >;
  };
}

const logger = new Logger('ApprovalStore');

/** prisma 适配工厂（chat-runner 构造消费；测试可注入桩 client） */
export function createPrismaApprovalStore(
  client: ApprovalPendingClient,
): ApprovalPersistence {
  return {
    insert: async (meta) => {
      try {
        await client.approvalPending.create({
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
        logger.warn(`审批挂起落库失败（降级为内存态）: ${String(e)}`);
      }
    },
    remove: async (toolCallId) => {
      try {
        await client.approvalPending.deleteMany({
          where: { toolCallId },
        });
      } catch (e) {
        logger.warn(`审批挂起删行失败: ${String(e)}`);
      }
    },
    removeBySession: async (sessionId) => {
      try {
        await client.approvalPending.deleteMany({ where: { sessionId } });
      } catch (e) {
        logger.warn(`审批挂起按会话删行失败: ${String(e)}`);
      }
    },
    list: async () => {
      try {
        const rows = await client.approvalPending.findMany({
          orderBy: { id: 'asc' },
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
        logger.warn(`审批挂起行扫描失败: ${String(e)}`);
        return [];
      }
    },
  };
}
