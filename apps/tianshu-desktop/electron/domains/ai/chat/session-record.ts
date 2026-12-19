/**
 * 会话行共享面（TR-T6 fix）：SessionRepository 与会话记录门面共用的
 * 行形状 / 序列化 / 归属查询 / 新会话模型继承——单份实现防逐字分叉。
 * 无 repo 依赖（不得 import session.repo.ts / session-transcript.ts，
 * 防循环）；归属查询取非抛出形态，抛业务异常的断言面由调用方包装。
 */
import prisma from "../../../commons/prisma-client";
import type {
  SessionMode,
  SessionRecord,
} from "../../../../src-react/domains/ai/api/session.api";

/** 缺省会话标题：首条消息自动改名与导入去重的判定基准 */
export const DEFAULT_SESSION_TITLE = "新会话";

export type SessionRow = NonNullable<
  Awaited<ReturnType<typeof prisma.session.findFirst>>
>;

/** 会话行 → 前端记录形状（SessionRepository.toSession 同款映射） */
export function toSessionRecord(
  row: SessionRow,
  automationRunId?: number,
): SessionRecord {
  return {
    ...row,
    assistantId: row.assistantId ?? undefined,
    currentModelId: row.currentModelId ?? undefined,
    automationTaskId: row.automationTaskId ?? null,
    runGraphId: row.runGraphId ?? null,
    automationRunId,
    // 应用绑定（切片 C）：null 归一 undefined（普通会话）
    appId: row.appId ?? undefined,
    // P3：DB null（agent 缺省不落盘）归一为显式 "agent"
    mode: (row.mode as SessionMode | null) ?? "agent",
    lastMessageAt: row.lastMessageAt?.toISOString() ?? undefined,
    pinnedAt: row.pinnedAt?.toISOString() ?? undefined,
    archivedAt: row.archivedAt?.toISOString() ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 助手归属查询（非抛出形态）：不存在或不属于该用户返回 null */
export async function ownedAssistantId(
  db: Pick<typeof prisma, "assistant">,
  assistantId: number | null,
  userId: number,
): Promise<number | null> {
  if (assistantId === null) {
    return null;
  }
  const row = await db.assistant.findFirst({
    where: { id: assistantId, userId },
    select: { id: true },
  });
  return row?.id ?? null;
}

/** 工作空间归属查询（非抛出形态）：不存在或不属于该用户返回 null */
export async function ownedWorkspaceId(
  db: Pick<typeof prisma, "workspace">,
  workspaceId: number,
  userId: number,
): Promise<number | null> {
  const row = await db.workspace.findFirst({
    where: { id: workspaceId, userId },
    select: { id: true },
  });
  return row?.id ?? null;
}

/** 新会话继承同工作空间最近一次选择的模型（v12 隔离：继承源自本人会话） */
export async function inheritedModelId(
  db: Pick<typeof prisma, "session">,
  workspaceId: number,
  userId: number,
): Promise<number | undefined> {
  const latest = await db.session.findFirst({
    where: { workspaceId, currentModelId: { not: null }, userId },
    orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
    select: { currentModelId: true },
  });
  return latest?.currentModelId ?? undefined;
}
