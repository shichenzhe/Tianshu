/**
 * hook 留痕落库（HK 批 3 Task 3，裁定 R77）：服务端无 securityAuditLog 表，
 * 团队面留痕的既有载体是 MemberActionLog。运行期两事件（hook 拦下工具调用 /
 * 用户消息、PermissionRequest 代批准）由门面的 auditSink 经此直写——无人
 * 归属（memberId 空串，同 authFail 口径），不进团队活动流。审阅决议
 * （hooks.approved / hooks.rejected）不在此写：由团队面控制器带操作者经
 * TeamMemberService.logAction 写入并进活动流。
 */
import { Injectable, Logger } from '@nestjs/common';
import type { HookAuditEvent } from '@tianshu/core/dist/hooks';
import { PrismaService } from 'src/commons/database/prisma.service';

/** 运行期留痕的事件 → MemberActionLog.action；null = 不在本层留痕 */
const RUNTIME_AUDIT_ACTIONS: Readonly<
  Record<HookAuditEvent['eventType'], string | null>
> = {
  'hooks.denied': 'hookDenied',
  'hooks.permissionApproved': 'hookPermissionApproved',
  'hooks.approved': null,
  'hooks.rejected': null,
};

function auditDetail(event: HookAuditEvent): string {
  return JSON.stringify({
    decision: event.decision,
    ...(event.sessionId === undefined || event.sessionId === null
      ? {}
      : { sessionId: event.sessionId }),
    ...(event.detail ?? {}),
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@Injectable()
export class HookAuditRecorder {
  private readonly logger = new Logger(HookAuditRecorder.name);
  constructor(private readonly prisma: PrismaService) {}

  /** 门面 auditSink 的落库端（观测面：落库失败只告警，不外抛） */
  record(event: HookAuditEvent): Promise<void> {
    const action = RUNTIME_AUDIT_ACTIONS[event.eventType];
    if (!action) {
      return Promise.resolve();
    }
    return this.prisma.memberActionLog
      .create({
        data: { memberId: '', action, detail: auditDetail(event) },
      })
      .then(
        () => undefined,
        (error: unknown) => {
          this.logger.warn(
            `hook 留痕落库失败（${action}）: ${messageOf(error)}`,
          );
        },
      );
  }
}
