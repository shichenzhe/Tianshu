// 审批恢复面（AR-T5 第三刀，spec 2026-12-05-audit-remediation §5）：
// 重启扫行恢复（restorePendingApprovals）+ 恢复行决议续跑
// （resumeRestoredApproval——先试 resume 原流、RESUME_THREAD_LOST 降级
// 续新流）+ 远控审批应答记住（respondApprovalRemember）+ 挂起行渲染映射
// （restoredApprovalItemOf）+ 挂起行消息锚定（lastUserMessageId），自
// chat.service 整体迁出。**回调倒置**是本刀形态：续跑依赖服务核心流方法
// （send/resumeTurn）与会话状态判定（findResumableTurn/emit），经
// ResumeDeps 显式注入——模块不反向依赖服务（构造器 onRestoredDecision
// → 服务薄委托 → 本模块，箭头单向下行）。行为与迁出前逐行等价。
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import {
  approvalResumeDirective,
  type ApprovalPendingMeta,
} from "../agent/approval";
import type { SessionRow } from "./session.repo";
import type {
  ChatSendParams,
  ChatStreamChunk,
  RestoredApprovalItem,
} from "../../../../src-react/domains/ai/api/chat.api";

/**
 * 挂起行 → 待审卡渲染载荷（A2 批 Task 6 提取单份：chat:status 与
 * server-face session/status 清单同源同形）
 */
export function restoredApprovalItemOf(meta: {
  toolCallId: string;
  toolName: string;
  argSummary: string;
}): RestoredApprovalItem {
  return {
    toolCallId: meta.toolCallId,
    toolName: meta.toolName,
    argSummary: meta.argSummary,
  };
}

/** 会话最后一条 user 消息 id（审批挂起行锚定消息历史用）；查询失败 null */
export async function lastUserMessageId(
  sessionId: number,
): Promise<number | null> {
  try {
    const row = await prisma.message.findFirst({
      where: { sessionId, role: "user" },
      orderBy: { id: "desc" },
      select: { id: true },
    });
    return row?.id ?? null;
  } catch {
    return null;
  }
}

/** 重启恢复装配依赖 */
export interface ApprovalRestoreDeps {
  /** 协调器扫行重建内存表 */
  restore(): Promise<ApprovalPendingMeta[]>;
}

/**
 * 重启恢复入口（A1 批 Task 5）：Application 启动时扫 approvalPending
 * 未决行重建内存表（ensureApprovalPendingTable 之后调用——建表先行，
 * 否则 list 查询 no such table）。恢复行无活流等待者，待审卡经
 * chat:status.pendingApprovals 透出渲染
 */
export async function restorePendingApprovals(
  deps: ApprovalRestoreDeps,
): Promise<void> {
  try {
    const restored = await deps.restore();
    if (restored.length > 0) {
      Log.info(`审批挂起恢复 ${restored.length} 行（消息级重建待审）`);
    }
  } catch (e) {
    Log.warn("审批挂起恢复失败", e instanceof Error ? e.message : e);
  }
}

/** 恢复续跑装配依赖（服务核心流能力的显式注入——回调倒置面） */
export interface ApprovalResumeDeps {
  getSession(sessionId: number): Promise<SessionRow | null>;
  /** 可恢复轮判定（服务侧持有：aborts 在飞门 + 孤儿 thread 就地清扫） */
  findResumableTurn(session: {
    id: number;
    createdAt?: Date | string | null;
  }): Promise<{ turnKey: string; interruptedAt: string | null } | null>;
  /** 决议预注入（一级 toolCallId + 二级 toolName/argsDigest 签名键） */
  preseedDecision(
    toolCallId: string,
    approved: boolean,
    sessionId: number,
    secondary?: { toolName: string; argsDigest: string | null },
  ): void;
  /** resume 原流（pending thread null 重入） */
  resumeTurn(sessionId: number, turnKey: string, userId: number): Promise<void>;
  /** 降级/常规续新流 */
  send(params: ChatSendParams, userId: number): Promise<void>;
  emit(sessionId: number, chunk: ChatStreamChunk): void;
}

/**
 * 恢复行决议续跑（A2 批 Task 4 切换：决议即 resume 原流）。原路径 = 消息
 * 级重建续新流（T5）——本路径**先试 resume**：会话存在可恢复轮时决议值
 * 预注入协调器，resumeTurn 对 pending thread null 重入，重放的工具节点
 * 重触发审批命中预注入立即放行（工具以决议结果继续）；checkpoint 丢失
 * （RESUME_THREAD_LOST）降级续新流（T5 既有路径，指令明示模型按决议
 * 继续——批准时如仍需该操作由模型重新发起，重新过审批门，语义诚实不越
 * 权）。会话已删/归档/归属不可解：行已在决议时删除，静默放弃续跑；
 * send/resume 失败（并发流等）toast 级错误 chunk 回传本会话视图
 */
export async function resumeRestoredApproval(
  deps: ApprovalResumeDeps,
  meta: ApprovalPendingMeta,
  approved: boolean,
): Promise<void> {
  try {
    const session = await deps.getSession(meta.sessionId);
    if (!session || session.archivedAt) {
      return;
    }
    const userId = session.userId ?? meta.userId;
    if (userId == null) {
      Log.warn(`审批恢复续跑放弃：会话 ${meta.sessionId} 无归属用户`);
      return;
    }
    // 先试 resume 原流：预注入 + null 重入（T5 行消费已由 respond→settle
    // 完成，预注入只登记重放直通值；未消费残留由轮收尾 voidAll 清）。
    // 二级键同注册（审批消费批 T2）：成员循环不在主 checkpoint 内——resume
    // 重跑成员重新生成新 toolCallId，一级 miss 时按 (sessionId, toolName,
    // argsDigest) 二级命中直通，决议跨中断传递
    const turn = await deps.findResumableTurn(session);
    if (turn) {
      deps.preseedDecision(meta.toolCallId, approved, meta.sessionId, {
        toolName: meta.toolName,
        argsDigest: meta.argsDigest,
      });
      try {
        await deps.resumeTurn(meta.sessionId, turn.turnKey, userId);
        return;
      } catch (e) {
        // checkpoint 丢失（探测到 resume 间的窄竞态）→ 降级续新流；
        // 其余错误上抛走既有 APPROVAL_RESUME_FAILED 面
        if (
          (e instanceof Error ? e.message : String(e)) !== "RESUME_THREAD_LOST"
        ) {
          throw e;
        }
        Log.warn(
          `审批恢复 resume 降级续新流 sessionId=${meta.sessionId}`,
          e instanceof Error ? e.message : e,
        );
      }
    }
    // 降级链：checkpoint 丢失/无可恢复轮 → 续新流（T5 既有路径）
    await deps.send(
      {
        sessionId: meta.sessionId,
        content: approvalResumeDirective(meta, approved),
      },
      userId,
    );
  } catch (e) {
    Log.warn(
      `审批恢复续跑失败 sessionId=${meta.sessionId}`,
      e instanceof Error ? e.message : e,
    );
    deps.emit(meta.sessionId, {
      type: "error",
      errorCode: "APPROVAL_RESUME_FAILED",
      message: e instanceof Error ? e.message : String(e),
    });
  }
}

/** 远控应答记住装配依赖 */
export interface ApprovalRespondDeps {
  assertSessionOwned(sessionId: number, userId: number): Promise<void>;
  getSession(sessionId: number): Promise<SessionRow | null>;
  /** 工作空间级工具记忆写（chat-permission-center 薄委托） */
  rememberTool(
    workspaceId: number,
    toolName: string,
    userId: number,
    pattern?: string | null,
  ): Promise<void>;
  /** 协调器决议（不匹配 pending 返 false） */
  respond(toolCallId: string, approved: boolean): boolean;
}

/**
 * 远控审批应答（可选记住——审批记住批）：approve+remember 且控制端
 * 上送 toolName 时，先落工作空间工具记忆（会话归属校验同 IPC 口径；
 * 记忆先落防竞速——本次放行后同工具再触发即命中直执行），后 respond；
 * toolName 未上送 / 会话无工作空间时 remembered=false 只应答。
 * pattern（参数级审批批）：控制端审批横幅「始终允许」下拉的参数前缀
 * 选项上送——落 pattern 行（session/approve 契约 ApproveParams.pattern）
 */
export async function respondApprovalRemember(
  deps: ApprovalRespondDeps,
  args: {
    sessionId: number;
    toolCallId: string;
    approved: boolean;
    userId: number;
    remember: boolean;
    toolName: string | null;
    pattern?: string | null;
  },
): Promise<{ hit: boolean; remembered: boolean }> {
  let remembered = false;
  if (
    args.remember &&
    args.approved &&
    args.toolName != null &&
    args.toolName !== ""
  ) {
    await deps.assertSessionOwned(args.sessionId, args.userId);
    const session = await deps.getSession(args.sessionId);
    if (session?.workspaceId != null) {
      await deps.rememberTool(
        session.workspaceId,
        args.toolName,
        args.userId,
        args.pattern ?? null,
      );
      remembered = true;
    }
  }
  const hit = deps.respond(args.toolCallId, args.approved);
  return { hit, remembered };
}
