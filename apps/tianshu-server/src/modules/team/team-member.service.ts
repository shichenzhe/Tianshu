import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from 'src/commons/database/prisma.service';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';

/** 签发结果：AK 明文 `tsm-` + randomBytes hex——只在本返回值出现一次
 * （R45：库存只存 sha256，此后永不复现于任何列表/日志/库存行） */
export interface IssuedAk {
  memberId: string;
  ak: string;
}

/** 成员列表项（R45 Review Focus：字段白名单，无 akHash 透出） */
export interface TeamMemberView {
  id: string;
  displayName: string;
  role: string;
  status: string;
  note?: string;
  createdAt: Date;
  lastSeenAt?: Date;
}

/** 活动流条目（R60：id/memberId/action/detail?/createdAt） */
export interface TeamActivityView {
  id: string;
  memberId: string;
  action: string;
  detail?: string;
  createdAt: Date;
}

/** 邀请码缺省有效期（小时） */
const DEFAULT_INVITE_TTL_HOURS = 24;

/** 动态流动作白名单（I2 裁定版①）：teamActivity（R60 全员可读活动流）
 *  只回管理/成员动态与用例库动态——鉴权失败（authFail/forbidden）留审计表
 *  不进动态流（预鉴权行无界灌表不得污染活动流）；战线业务审计 additive
 *  扩枚举时在此补列即入流。四期二线中心用例库（spec 2026-11-28 §4）扩六：
 *  casePublish/casePull/caseCreate/caseUpdate/caseDelete/caseRollback；
 *  四期四线团队凭据 vault（spec 2026-11-29 §4）扩六：vaultUpload/
 *  vaultRollback/vaultDelete/vaultRestore/vaultRename/vaultPull；四期三线
 *  server 执行（spec 2026-11-29 §4）扩五：scheduleCreate/scheduleDelete/
 *  scheduleToggle/scheduleRunNow/caseRun（调度/运行通道写面——uitestHardStop
 *  等系统面审计不在此列不进流）；四期五线通知关注（spec 2026-11-30 §4）扩
 *  一：followToggle（关注切换写面，detail 记 targetType+targetId+动作——
 *  followList 读面无审计不在此列）；HK 批 3（2026-12-20）扩二：hookApprove /
 *  hookReject（owner 审阅决议写面——运行期留痕 hookDenied /
 *  hookPermissionApproved 无归属不进流，R77）；工作流团队共享批（spec
 *  2026-12-28 §5.2）扩五：graphPublish/graphPull/graphSync/graphDelete/
 *  graphRollback（中心工作流库读写面——get 端点补记 graphPull，命名照 case*
 *  先例，P-12b） */
export const TEAM_ACTIVITY_ACTIONS = [
  'claimOwner',
  'join',
  'inviteCreate',
  'inviteRevoke',
  'revoke',
  'rename',
  'casePublish',
  'casePull',
  'caseCreate',
  'caseUpdate',
  'caseDelete',
  'caseRollback',
  'vaultUpload',
  'vaultRollback',
  'vaultDelete',
  'vaultRestore',
  'vaultRename',
  'vaultPull',
  'scheduleCreate',
  'scheduleDelete',
  'scheduleToggle',
  'scheduleRunNow',
  'caseRun',
  'followToggle',
  'hookApprove',
  'hookReject',
  'graphPublish',
  'graphPull',
  'graphSync',
  'graphDelete',
  'graphRollback',
] as const;

/** sha256 hex 摘要（AK/邀请码库存形态——RaAccessKey 同构，spec R45/R59） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * 团队成员域服务（一线团队鉴权 spec 2026-11-28，Task 1 纯逻辑层——
 * 通道/守卫装配归 T2/T3）。一 server 一团队（R43 无 Team 表）：claim 空表
 * 才可（事务内再验空竞态防线）；AK/邀请码明文只在签发响应回显一次、库存
 * sha256（RaAccessKey 同构）；join 经条件更新原子验限次/限时/未吊销并扣
 * uses（并发不超发）；revoke 硬删行（R55，MemberActionLog 不删保审计链）；
 * lastSeenAt 走裸 UPDATE 单列写（R50 touchCredentialUsed 先例——本表虽无
 * @updatedAt，仍按 R50 钉死单列写面）。日志：member 可锚定的管理动作
 * （claimOwner/join/revoke/rename）本层落 MemberActionLog；invite 系与鉴权
 * 失败（authFail/forbidden）由通道/守卫层持操作者身份经 logAction 补记
 * （本层签名无 actor 上下文，brief 口径）。业务错误一律 BusinessException。
 */
@Injectable()
export class TeamMemberService {
  constructor(private readonly prisma: PrismaService) {}

  /** 首连 owner 认领（R47 一次性窗口）：表空才可，事务内再验空防并发双
   * owner。claim 审计与建行同事务——任何一步失败整体回滚、窗口保持可重试
   * （AK 明文只在本调用帧活一次：若建行已提交而审计失败，明文即永久丢失，
   * 只剩 R53 停服 DB 手术——故审计不得出事务）。TIANSHU_TOKEN 已设的前置
   * 校验归通道层（T2）——本层只管表态。 */
  async claimOwner(displayName: string): Promise<IssuedAk> {
    const ak = `tsm-${randomBytes(32).toString('hex')}`;
    const member = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.teamMember.findFirst({ select: { id: true } });
      if (existing) {
        throw BusinessException.of(
          '成员表非空，claim 窗口已关闭',
          ErrorCodeEnum.FORBIDDEN,
        );
      }
      const created = await tx.teamMember.create({
        data: {
          displayName,
          role: 'owner',
          akHash: sha256Hex(ak),
          status: 'active',
          createdBy: 'claim-owner',
        },
      });
      await tx.memberActionLog.create({
        data: {
          memberId: created.id,
          action: 'claimOwner',
          detail: `displayName=${displayName}`,
        },
      });
      return created;
    });
    return { memberId: member.id, ak };
  }

  /** 生成邀请码（R59）：明文只在本返回值回显一次（丢失即吊销重发——通道
     层 owner-only）；maxUses 缺省 1、限时缺省 24h。maxUses/ttlHours 的
     DTO 边界校验归通道层（T2）；本层对 <=0 值不特殊处理——0 次/即期邀请
     码自然不可用（join 恒拒），无害。createdBy 置空：本层无操作者上下文。
     返回键名 inviteCode（非 code）：请求日志拦截器 SENSITIVE_VALUE_KEYS
     按小写键精确匹配打码——`code` 与统一信封业务码同名漏打码（T3 评审
     Important-1），`invitecode` 已在打码集（join 请求体同键）。 */
  async createInviteCode(input: {
    maxUses?: number;
    ttlHours?: number;
  }): Promise<{ inviteId: string; inviteCode: string }> {
    const maxUses = input.maxUses ?? 1;
    const ttlHours = input.ttlHours ?? DEFAULT_INVITE_TTL_HOURS;
    const inviteCode = `tsi-${randomBytes(32).toString('hex')}`;
    const invite = await this.prisma.teamInvite.create({
      data: {
        codeHash: sha256Hex(inviteCode),
        maxUses,
        expiresAt: new Date(Date.now() + ttlHours * 60 * 60 * 1000),
        createdBy: '',
      },
    });
    return { inviteId: invite.id, inviteCode };
  }

  /** 吊销邀请码（R59 可吊销）：重复吊销幂等；未知 invite 拒 4040。 */
  async revokeInvite(inviteId: string): Promise<void> {
    const invite = await this.prisma.teamInvite.findUnique({
      where: { id: inviteId },
    });
    if (!invite) {
      throw new BusinessException('邀请码不存在', ErrorCodeEnum.NOT_FOUND);
    }
    if (invite.revokedAt) {
      return; // 幂等（aks.service disable 无前件先例）
    }
    await this.prisma.teamInvite.update({
      where: { id: inviteId },
      data: { revokedAt: new Date() },
    });
  }

  /** 邀请码激活加入（R59）：先按明文 hash 定位 invite（无效 4040）→ 精确
   * 预检（吊销/过期/超次各自语义化拒绝）→ 事务内三语句一体：条件更新原子
   * 扣减 uses（where 带全部守卫条件——事务包裹语义等价，并发败者 count=0
   * 按新值归因）→ 建 member → join 审计。任一步失败整体回滚：无「烧号」
   * （uses 扣了没成员）也无孤儿审计行。角色恒 member（R52 invite 仅发
   * member）；createdBy=invite:<id> 溯源。 */
  async joinByInvite(code: string, displayName: string): Promise<IssuedAk> {
    const invite = await this.prisma.teamInvite.findUnique({
      where: { codeHash: sha256Hex(code) },
    });
    if (!invite) {
      throw new BusinessException('邀请码无效', ErrorCodeEnum.NOT_FOUND);
    }
    this.rejectIfUnusable(invite);
    const { member, ak } = await this.prisma.$transaction(async (tx) => {
      // 原子扣减：where 携带限次+未吊销+未过期全部守卫，扣减即激活凭证
      const claimed = await tx.teamInvite.updateMany({
        where: {
          id: invite.id,
          uses: { lt: invite.maxUses },
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { uses: { increment: 1 } },
      });
      if (claimed.count === 0) {
        // 竞态败者（额度被并发取尽）或状态刚变——按现值精确归因
        const fresh = await tx.teamInvite.findUnique({
          where: { id: invite.id },
        });
        this.rejectIfUnusable(fresh);
        throw BusinessException.of(
          '邀请码使用次数已达上限',
          ErrorCodeEnum.FORBIDDEN,
        );
      }
      const issuedAk = `tsm-${randomBytes(32).toString('hex')}`;
      const created = await tx.teamMember.create({
        data: {
          displayName,
          role: 'member',
          akHash: sha256Hex(issuedAk),
          status: 'active',
          createdBy: `invite:${invite.id}`,
        },
      });
      await tx.memberActionLog.create({
        data: {
          memberId: created.id,
          action: 'join',
          detail: `displayName=${displayName};inviteId=${invite.id}`,
        },
      });
      return { member: created, ak: issuedAk };
    });
    return { memberId: member.id, ak };
  }

  /** 吊销成员（R55 硬删）：owner 自吊销拒绝归通道层（T3/R53）——本层纯硬删；
   * MemberActionLog 不删（无外键不级联），日志为删行后唯一留痕。 */
  async revoke(memberId: string): Promise<void> {
    const member = await this.prisma.teamMember.findUnique({
      where: { id: memberId },
    });
    if (!member) {
      throw new BusinessException('成员不存在', ErrorCodeEnum.NOT_FOUND);
    }
    await this.prisma.teamMember.delete({ where: { id: memberId } });
    await this.logAction(
      memberId,
      'revoke',
      `displayName=${member.displayName}`,
    );
  }

  /** 重命名成员：落 rename 审计（detail 记旧→新）。 */
  async rename(memberId: string, displayName: string): Promise<void> {
    const member = await this.prisma.teamMember.findUnique({
      where: { id: memberId },
    });
    if (!member) {
      throw new BusinessException('成员不存在', ErrorCodeEnum.NOT_FOUND);
    }
    await this.prisma.teamMember.update({
      where: { id: memberId },
      data: { displayName },
    });
    await this.logAction(
      memberId,
      'rename',
      `displayName=${member.displayName}->${displayName}`,
    );
  }

  /** 团队认领态查询（T3 info 通道，tab 状态机驱动面）：表非空即已认领
   *  （R47 claim 一次性窗口语义——空表=未认领，claim 窗口开）。 */
  async isClaimed(): Promise<boolean> {
    return (await this.prisma.teamMember.count()) > 0;
  }

  /** 成员列表（R45/R52 roster 只读基本面）：字段白名单，无 akHash 透出。 */
  async list(): Promise<TeamMemberView[]> {
    const rows = await this.prisma.teamMember.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      displayName: row.displayName,
      role: row.role,
      status: row.status,
      note: row.note ?? undefined,
      createdAt: row.createdAt,
      lastSeenAt: row.lastSeenAt ?? undefined,
    }));
  }

  /** 活动流（R60 全员可读）：近期 MemberActionLog 倒序，limit 由通道层钳
   * （缺省 20 上限 100），本层原样透传。只回动态流白名单动作
   * （TEAM_ACTIVITY_ACTIONS——authFail/forbidden 留审计表不进流，I2①）。 */
  async listActivity(limit: number): Promise<TeamActivityView[]> {
    const rows = await this.prisma.memberActionLog.findMany({
      where: { action: { in: [...TEAM_ACTIVITY_ACTIONS] } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      memberId: row.memberId,
      action: row.action,
      detail: row.detail ?? undefined,
      createdAt: row.createdAt,
    }));
  }

  /** AK 解析（R45）：sha256 查 active 行回身份；未知/revoked → null（守卫
     层 T2 映射 401）。revoked 存储态服务层从不产出（revoke=硬删，R55），
     此处兜住直插库等旁路行——纵深防御。 */
  async resolveByAk(
    ak: string,
  ): Promise<{ memberId: string; role: string; displayName: string } | null> {
    const member = await this.prisma.teamMember.findUnique({
      where: { akHash: sha256Hex(ak) },
    });
    if (!member || member.status !== 'active') {
      return null;
    }
    return {
      memberId: member.id,
      role: member.role,
      displayName: member.displayName,
    };
  }

  /** 心动更新（R50）：裸 UPDATE 只写 lastSeenAt 单列（touchCredentialUsed
     先例；$executeRaw 模板占位符双方言各自编译，标识符双引号两端合法）。 */
  async touchLastSeen(memberId: string): Promise<void> {
    const now = new Date();
    await this.prisma
      .$executeRaw`UPDATE "TeamMember" SET "lastSeenAt" = ${now} WHERE "id" = ${memberId}`;
  }

  /** 审计落库（R49）：member 可锚定动作本层自记；通道/守卫层经此补记
   * inviteCreate/inviteRevoke/authFail/forbidden（detail 可选自由文本，
   * AK 明文永不入日志）。 */
  async logAction(
    memberId: string,
    action: string,
    detail?: string,
  ): Promise<void> {
    await this.prisma.memberActionLog.create({
      data: { memberId, action, detail: detail ?? null },
    });
  }

  /** join 守卫归因：按 invite 现值抛语义化错误（吊销/过期/超次），可用
   * 则返回。预检与竞态败者归因共用（纯校验无 IO，同步即可）。 */
  private rejectIfUnusable(
    invite: {
      maxUses: number;
      uses: number;
      expiresAt: Date;
      revokedAt: Date | null;
    } | null,
  ): void {
    if (!invite) {
      throw new BusinessException('邀请码不存在', ErrorCodeEnum.NOT_FOUND);
    }
    if (invite.revokedAt) {
      throw BusinessException.of('邀请码已吊销', ErrorCodeEnum.FORBIDDEN);
    }
    if (invite.expiresAt.getTime() <= Date.now()) {
      throw BusinessException.of('邀请码已过期', ErrorCodeEnum.FORBIDDEN);
    }
    if (invite.uses >= invite.maxUses) {
      throw BusinessException.of(
        '邀请码使用次数已达上限',
        ErrorCodeEnum.FORBIDDEN,
      );
    }
  }
}
