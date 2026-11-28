import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { TEAM_FACE_KEY } from '../decorator/team-face.decorator';
import { TeamMemberService } from 'src/modules/team/team-member.service';

/** R57 下游契约（spec 2026-11-28）：`request.memberContext` 形状——战线 2
 * （中心用例库）只消费本类型不再定义；role 强类型在此收敛（T1 评审 M6）。 */
export interface MemberContext {
  memberId: string;
  role: 'owner' | 'member';
  displayName: string;
}

/** MemberGuard 读取/写入的请求字段（fastify 形状：header 名恒小写） */
interface MemberRequest {
  headers: { 'x-tianshu-member'?: string | string[] };
  ip?: string;
  memberContext?: MemberContext;
}

/** sha256 hex 摘要（审计 hash 前缀锚点——AK 明文永不入日志，R45） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * 成员身份守卫（一线团队鉴权 spec 2026-11-28，R46/R54/R57）
 *
 * **叠加不替换**：APP_GUARD 注册序在 StaticTokenGuard 之后（app.module.ts，
 * R54——StaticTokenGuard 先=部署闸门，无效静态 token 在本守卫前已 401）。
 * 仅 @TeamFace 标记的团队面路由强制成员身份：无标记路由零回归放行（R46
 * Review Focus——无 AK 连接照旧工作，成员 AK 不放大权限面）。
 *
 * 团队面状态码分层（R54）：
 * - 无第二头 / AK 无效 / revoked → **401**（未鉴权；resolveByAk 对未知与
 *   revoked/非 active 一律 null——revoked 兜底直插库旁路行，硬删 revoke
 *   行天然不命中），入 MemberActionLog 审计（action=authFail）；
 * - memberContext 在场但 role 不足（@TeamFace('owner') 打 member）→
 *   **403**（已鉴权权限不足），入审计（action=forbidden）。
 *
 * 审计锚定：无成员可锚定（无头/无效 AK）memberId 落空串（NOT NULL 列无
 * actor 上下文的务实解，照 TeamInvite.createdBy 空串先例）；detail 只落
 * sha256 前 16 位——**AK 明文永不入日志**（R45）。
 *
 * lastSeenAt 心动（R50）：fire-and-forget 单列裸 UPDATE（TouchLastSeen
 * 语义在 T1 service），不阻塞请求、失败静默（无从属影响）。
 */
@Injectable()
export class MemberGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly teamMemberService: TeamMemberService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<string | boolean>(
      TEAM_FACE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) return true; // 非团队面：零回归放行（R46）

    const request = context.switchToHttp().getRequest<MemberRequest>();
    const raw = request?.headers?.['x-tianshu-member'];
    const ak = Array.isArray(raw) ? raw[0] : raw;
    const resolved = ak ? await this.teamMemberService.resolveByAk(ak) : null;
    if (!resolved) {
      await this.logAuthFail(request, ak);
      throw new UnauthorizedException('成员凭据缺失或无效');
    }
    const memberContext: MemberContext = {
      memberId: resolved.memberId,
      // R57 强类型收敛：库内 role 仅 owner/member 两值（R43/R52）
      role: resolved.role === 'owner' ? 'owner' : 'member',
      displayName: resolved.displayName,
    };
    request.memberContext = memberContext;
    // R50 心动 fire-and-forget：单列写无从属影响，失败静默
    void this.teamMemberService
      .touchLastSeen(memberContext.memberId)
      .catch(() => undefined);

    const requiredRole = typeof required === 'string' ? required : undefined;
    if (requiredRole && memberContext.role !== requiredRole) {
      await this.teamMemberService.logAction(
        memberContext.memberId,
        'forbidden',
        `required=${requiredRole};role=${memberContext.role};ip=${this.ipOf(request)}`,
      );
      throw new ForbiddenException('权限不足');
    }
    return true;
  }

  /** 鉴权失败审计（R49/R54）：action=authFail；无成员可锚定 → memberId
   *  空串锚；detail 带原因 + AK 的 sha256 前 16 位（无效 AK 取证）+ ip
   *  （R49 来源标记直连记 IP——relay 注入视角恒 127.0.0.1 无害，R51 落地
   *  后由 relay 面补标记）——**明文 AK 任何形态不入日志** */
  private async logAuthFail(
    request: MemberRequest,
    ak?: string,
  ): Promise<void> {
    const parts = [`reason=${ak ? 'invalid' : 'missing'}`];
    if (ak) {
      parts.push(`ak=${sha256Hex(ak).slice(0, 16)}`);
    }
    parts.push(`ip=${this.ipOf(request)}`);
    await this.teamMemberService.logAction('', 'authFail', parts.join(';'));
  }

  /** fastify req.ip 直连为真实来源；缺失兜底 unknown */
  private ipOf(request: MemberRequest): string {
    return request?.ip ?? 'unknown';
  }
}
