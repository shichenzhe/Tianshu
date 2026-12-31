/**
 * 审批恢复面（OM-S4d 三刀，自 chat-runner.service.ts 迁出——mirror
 * desktop chat-approval-resume.ts 同构）：重启扫行恢复、恢复行决议续跑
 * （消息级重建新流）、待审清单、审批决议（可选记忆——toolPermission 落行）、
 * full 授权会话清单/一键收回。运行态（ApprovalCoordinator 与
 * PermissionStore 实例）留在服务门面，经 deps 窄面下行——回调倒置，
 * 模块不反向 import 服务（this.run 续跑入口亦经 deps 回调）。
 */
import type { PrismaService } from 'src/commons/database/prisma.service';
import type { ChatStreamChunk, RestoredApprovalItem } from '@tianshu/protocol';
import type { PermissionStore } from '../tools/permission-mode';
import type { ApprovalCoordinator } from '../tools/approval';
import { approvalResumeDirective } from '../tools/approval';

/** 三刀依赖注入面：运行态窄面 + 续跑入口回调 + 续跑 chunk 出口 */
export interface ChatApprovalResumeDeps {
  prisma: PrismaService;
  logger: Pick<Console, 'log' | 'warn'>;
  permissions: PermissionStore;
  approvals: ApprovalCoordinator;
  run(params: {
    sessionId: number;
    content: string;
    userId: number;
    onChunk?: (chunk: ChatStreamChunk) => void;
  }): Promise<unknown>;
  onContinuationChunk?(sessionId: number, chunk: ChatStreamChunk): void;
}

/** A10 审批记忆批：当前 full 授权会话 id 列表（permission/listFullGrants
 *  数据源——运行态内存表，全局语义与桌面被控面同口径） */
export function listFullGrantSessionIds(
  deps: ChatApprovalResumeDeps,
): number[] {
  return deps.permissions.listFull();
}

/** A10 审批记忆批：一键收回全部 full 会话（收紧权限无泄露面），返回
 *  实际收回条数（permission/revokeAllFull 回 {revoked}）；空集 0 */
export function revokeAllFullGrants(deps: ChatApprovalResumeDeps): number {
  const ids = deps.permissions.listFull();
  for (const id of ids) {
    deps.permissions.set(id, 'default');
  }
  return ids.length;
}

/** 审批决议（T7 relay 转发控制端应答）；未知 id 返回 false */
export function approveApproval(
  toolCallId: string,
  approved: boolean,
  deps: ChatApprovalResumeDeps,
): boolean {
  return deps.approvals.respond(toolCallId, approved);
}

/** 扫 approvalPending 未决行重建内存表（失败仅记日志不阻断启动） */
export async function restorePendingApprovals(
  deps: ChatApprovalResumeDeps,
): Promise<void> {
  try {
    const restored = await deps.approvals.restore();
    if (restored.length > 0) {
      deps.logger.log(`审批挂起恢复 ${restored.length} 行（消息级重建待审）`);
    }
  } catch (e) {
    deps.logger.warn(`审批挂起恢复失败: ${String(e)}`);
  }
}

/** 会话最后一条 user 消息 id（审批挂起行锚定消息历史用）；查询失败 null */
export async function lastUserMessageId(
  sessionId: number,
  deps: Pick<ChatApprovalResumeDeps, 'prisma'>,
): Promise<number | null> {
  try {
    const row = await deps.prisma.messageRecord.findFirst({
      where: { sessionId, role: 'user' },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    return row?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * 恢复行决议续跑（审批消费批 T3 resume-first；mirror chat.service 同构）：
 * 决议续跑走消息级重建新流（resumeRestoredApproval 不接原流 null 重入
 * ——审批挂起的原流在 server 无 sender 面挂起形态，轮次恢复执行面由 T2
 * resumeTurn 端点承接；checkpoint 面 resumeTurn 远程化批 Task 1 起在座
 * ——装配注入见 streamAndPersist）：决议先 preseedDecision 预注入（一级
 * +二级键）再续新流——流内工具重触发审批即直通（同签名成员重跑的新
 * toolCallId 走二级命中，决议跨中断传递；异参异摘要不命中照常挂起），
 * 未消费残留由流收尾 voidAll 清（防跨轮泄漏）。指令明示模型按决议继续
 * （批准时如仍需该操作由模型重新发起——预注入后同签名重触发直通，语义
 * 即决议本意）。会话已删/归档：行已在决议时删除，静默放弃续跑；chunk
 * 经 onContinuationChunk 发布（在线控制端可见续跑新流）；run 失败（并发
 * 流等）APPROVAL_RESUME_FAILED error chunk 回传。
 * 一次发送一次终态（终审修复波 B1，裁定 P-8）：这条入口经 deps.run 带
 * 「调用方自己必发终态」标记进 run——续跑流在过界（Stop 续跑的
 * round-end）之后抛错逃逸时，包装层不补推 quiet error，下面的 catch 发的
 * APPROVAL_RESUME_FAILED 就是这次发送唯一的终态（它是这条入口唯一的失败
 * 提示：不经 SessionService、没有 session.error，压掉它等于失败静默）；
 * 过界之后被「停止」由包装层补推 finish 收场、run 正常 resolve，这里不发。
 * 所以 run 一旦拒绝，这个 catch 必须发终态 chunk，不得静默
 */
export async function resumeRestoredApproval(
  meta: {
    toolCallId: string;
    sessionId: number;
    userId: number | null;
    toolName: string;
    argSummary: string;
    /** T1 落行摘要（审批消费批 T3 二级键兜底注册用；旧行 null 仅一级） */
    argsDigest: string | null;
  },
  approved: boolean,
  deps: ChatApprovalResumeDeps,
): Promise<void> {
  try {
    const session = await deps.prisma.sessionRecord.findFirst({
      where: { id: meta.sessionId },
      select: { archivedAt: true, userId: true },
    });
    if (!session || session.archivedAt) {
      return;
    }
    const userId = session.userId ?? meta.userId;
    if (userId == null) {
      deps.logger.warn(`审批恢复续跑放弃：会话 ${meta.sessionId} 无归属用户`);
      return;
    }
    // 预注入先行（审批消费批 T3）：一级（toolCallId）+二级（签名）双注册
    // ——续流内同签名重触发直通，决议跨中断传递
    deps.approvals.preseedDecision(meta.toolCallId, approved, meta.sessionId, {
      toolName: meta.toolName,
      argsDigest: meta.argsDigest,
    });
    await deps.run({
      sessionId: meta.sessionId,
      content: approvalResumeDirective(meta, approved),
      userId,
      onChunk: (chunk) => deps.onContinuationChunk?.(meta.sessionId, chunk),
    });
  } catch (e) {
    deps.logger.warn(
      `审批恢复续跑失败 sessionId=${meta.sessionId}: ${String(e)}`,
    );
    deps.onContinuationChunk?.(meta.sessionId, {
      type: 'error',
      errorCode: 'APPROVAL_RESUME_FAILED',
      message: e instanceof Error ? e.message : String(e),
    });
  }
}

/**
 * 被控面待审清单数据源（审批消费批 T3，session/status 端点桥）：重启
 * 恢复的挂起行列表（core listRestored 从零调用方接线；desktop
 * server-face session/status 同形）——活流挂起由 approval-request chunk
 * 流态推送不进本清单（两源不重叠）。归属校验在路由层（会话 owner 门），
 * 行级不滤
 */
export function listPendingApprovals(
  sessionId: number,
  deps: Pick<ChatApprovalResumeDeps, 'approvals'>,
): RestoredApprovalItem[] {
  return deps.approvals.listRestored(sessionId).map((meta) => ({
    toolCallId: meta.toolCallId,
    toolName: meta.toolName,
    argSummary: meta.argSummary,
  }));
}

/** 审批决议（可选记住——审批记忆批）：remember 且批准且上送 toolName
 *  时，经会话行取 workspaceId 后先落 toolPermission 记忆（findFirst+
 *  create 幂等——复合唯一含可空 pattern，SQLite/PG NULL 互异不可用
 *  upsert；先落防竞速——本次放行后同工具再触发即命中免审），后 respond；
 *  会话归属校验由调用方（session.service approve）收口。
 *  pattern（参数级审批批批7）：控制端审批横幅下拉的参数前缀选项上送
 *  ——落参数级记忆行（ApproveParams.pattern）；缺席 = 整工具记忆 */
export async function approveRemember(
  sessionId: number,
  toolCallId: string,
  approved: boolean,
  remember: boolean,
  toolName: string | null,
  pattern: string | null | undefined,
  deps: ChatApprovalResumeDeps,
): Promise<{ hit: boolean; remembered: boolean }> {
  let remembered = false;
  if (remember && approved && toolName != null && toolName !== '') {
    const session = await deps.prisma.sessionRecord.findFirst({
      where: { id: sessionId },
      select: { workspaceId: true },
    });
    if (session != null) {
      const normalizedPattern =
        typeof pattern === 'string' && pattern.trim() !== ''
          ? pattern.trim()
          : null;
      const existing = await deps.prisma.toolPermission.findFirst({
        where: {
          workspaceId: session.workspaceId,
          toolName,
          pattern: normalizedPattern,
        },
        select: { id: true },
      });
      if (!existing) {
        await deps.prisma.toolPermission.create({
          data: {
            workspaceId: session.workspaceId,
            toolName,
            ...(normalizedPattern != null
              ? { pattern: normalizedPattern }
              : {}),
          },
        });
      }
      remembered = true;
    }
  }
  const hit = deps.approvals.respond(toolCallId, approved);
  return { hit, remembered };
}
