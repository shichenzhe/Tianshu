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
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { Logger } from 'src/commons/log/logger';
import { TeamMemberService } from 'src/modules/team/team-member.service';

/** R57 下游契约（spec 2026-11-28）：`request.memberContext` 形状——战线 2
 * （中心用例库）只消费本类型不再定义；role 强类型在此收敛（T1 评审 M6）。 */
export interface MemberContext {
  memberId: string;
  role: 'owner' | 'member';
  displayName: string;
}

/** authFail 审计节流上限（I2 裁定版②）：同来源（IP）同分钟至多记 10 条，
 *  超量静默丢弃——预鉴权行无界写放大设防（dev 态无 token 前置时端口可达
 *  源可无限灌行），鉴权裁决不受节流影响 */
export const AUTH_FAIL_AUDIT_MAX_PER_MINUTE = 10;

/** 节流表清理阈值：超过即清扫过期分钟桶（防长尾 IP 撑大内存） */
const THROTTLE_MAP_PRUNE_SIZE = 512;

/** 节流分钟桶（同 IP 同分钟计数） */
interface ThrottleBucket {
  minute: number;
  count: number;
}

/** MemberGuard 读取/写入的请求字段（fastify 形状：header 名恒小写） */
interface MemberRequest {
  headers: {
    'x-tianshu-member'?: string | string[];
    /** R49 来源标记（R51/T4 落地面）：relay-client inject 恒附 `relay`——
     *  直连无此头；白名单外值视同无标记（伪造降级直连口径） */
    'x-tianshu-via'?: string | string[];
  };
  ip?: string;
  memberContext?: MemberContext;
}

/** relay 来源标记头与白名单值（R49 来源标记）：被控端 inject 视角恒
 *  127.0.0.1，直记 IP 无来源区分度——inject 恒附本头（成员凭据在场与否
 *  不影响），guard 审计据白名单值记 `via=relay`，无头记 `ip=<实值>` */
const RELAY_VIA_HEADER = 'x-tianshu-via';
const RELAY_VIA_TRUSTED = 'relay';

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
 *   行天然不命中），入 MemberActionLog 审计（action=authFail，同 IP 同
 *   分钟节流 ≤10 条防写放大，I2）；
 * - memberContext 在场但 role 不足（@TeamFace('owner') 打 member）→
 *   **403**（已鉴权权限不足），入审计（action=forbidden）。
 *
 * 审计是 best-effort 从属面（I1）：落行 fail-open try/catch——审计写失败
 * 吞错记内部 warn 日志，鉴权裁决照常抛出（401/403 不得被翻成 500/200 信
 * 封，内部错误原文不得外泄）。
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
  private readonly logger: Logger;
  /** 节流表：ip → 分钟桶（进程内即可——单实例部署，重启清零无害） */
  private readonly authFailThrottle = new Map<string, ThrottleBucket>();

  constructor(
    private readonly reflector: Reflector,
    private readonly teamMemberService: TeamMemberService,
    loggerFactory: LoggerFactory,
  ) {
    this.logger = loggerFactory.create('MemberGuard');
  }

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
      this.auditAuthFail(request, ak);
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
      this.auditForbidden(memberContext, requiredRole, request);
      throw new ForbiddenException('权限不足');
    }
    return true;
  }

  /** 审计来源端记法（R49 来源标记 relay 半边落地）：请求携白名单 via 头
   *  （relay-client inject 恒附）→ `via=relay`；直连（无头/白名单外值，
   *  伪造降级直连口径）→ `ip=<实值>`。authFail/forbidden 两审计共用。 */
  private sourceMark(request: MemberRequest): string {
    const raw = request?.headers?.[RELAY_VIA_HEADER];
    const via = Array.isArray(raw) ? raw[0] : raw;
    return via === RELAY_VIA_TRUSTED ? 'via=relay' : `ip=${this.ipOf(request)}`;
  }

  /** 鉴权失败审计（R49/R54）：action=authFail；无成员可锚定 → memberId
   *  空串锚；detail 带原因 + AK 的 sha256 前 16 位（无效 AK 取证）+ 来源
   *  端标记（R49：relay 腿经 inject 恒附 x-tianshu-via: relay 记 via=relay，
   *  直连记 ip=<实值>）——**明文 AK 任何形态不入日志**。
   *  fail-open（I1）：写失败吞错记内部 warn，鉴权 401 照常抛出。 */
  private auditAuthFail(request: MemberRequest, ak?: string): void {
    if (!this.authFailAllowed(request)) return; // I2 节流：超量静默丢弃
    const parts = [`reason=${ak ? 'invalid' : 'missing'}`];
    if (ak) {
      parts.push(`ak=${sha256Hex(ak).slice(0, 16)}`);
    }
    parts.push(this.sourceMark(request));
    this.teamMemberService
      .logAction('', 'authFail', parts.join(';'))
      .catch((e: unknown) =>
        this.logger.warn(`鉴权审计落行失败: ${String(e)}`),
      );
  }

  /** 越权审计（R54）：action=forbidden，锚真实 memberContext；不节流
   *  （持有有效 AK 的行为审计，量级自限）；来源端标记同 authFail 口径
   *  （sourceMark，R49 relay 半边）。fail-open（I1）同上。 */
  private auditForbidden(
    memberContext: MemberContext,
    requiredRole: string,
    request: MemberRequest,
  ): void {
    this.teamMemberService
      .logAction(
        memberContext.memberId,
        'forbidden',
        `required=${requiredRole};role=${memberContext.role};${this.sourceMark(request)}`,
      )
      .catch((e: unknown) =>
        this.logger.warn(`鉴权审计落行失败: ${String(e)}`),
      );
  }

  /** 同 IP 同分钟 authFail 节流（I2 裁定版②）：桶内计数 < 上限放行并
   *  计数；换分钟/新 IP 建桶；超限静默拒绝。桶表超阈值时清扫过期分钟。 */
  private authFailAllowed(request: MemberRequest): boolean {
    const ip = this.ipOf(request);
    const minute = Math.floor(Date.now() / 60_000);
    if (this.authFailThrottle.size > THROTTLE_MAP_PRUNE_SIZE) {
      for (const [key, bucket] of this.authFailThrottle) {
        if (bucket.minute !== minute) this.authFailThrottle.delete(key);
      }
    }
    const bucket = this.authFailThrottle.get(ip);
    if (!bucket || bucket.minute !== minute) {
      this.authFailThrottle.set(ip, { minute, count: 1 });
      return true;
    }
    if (bucket.count >= AUTH_FAIL_AUDIT_MAX_PER_MINUTE) return false;
    bucket.count++;
    return true;
  }

  /** fastify req.ip 直连为真实来源；缺失兜底 unknown */
  private ipOf(request: MemberRequest): string {
    return request?.ip ?? 'unknown';
  }
}
