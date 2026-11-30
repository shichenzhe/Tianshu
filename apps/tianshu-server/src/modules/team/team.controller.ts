import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  UseFilters,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiWrappedOk } from 'src/commons/swagger/wrapped-response';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import {
  TeamMemberService,
  type IssuedAk,
  type TeamActivityView,
  type TeamMemberView,
} from './team-member.service';
import { TeamStatusFilter } from './team-status.filter';

/** 成员显示名上限（R47/R59 入参钳制：非空字符串，≤64 字符——中文名合法） */
const DISPLAY_NAME_MAX = 64;

/** 活动流缺省条数（R60：缺省 20） */
const DEFAULT_ACTIVITY_LIMIT = 20;

/** 活动流上限条数（R60：上限 100——写放大防线，与守卫节流同思想） */
const MAX_ACTIVITY_LIMIT = 100;

/** claim-owner 入参（R47 首连认领）：displayName 非空长度钳制 */
export class ClaimOwnerDto {
  @ApiProperty({ description: '成员显示名（非空，≤64 字符）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(DISPLAY_NAME_MAX)
  displayName: string;
}

/** join 入参（R59 自助激活）：邀请码格式钳制（tsi- + 64 位 hex，与生成
 *  算法同形——格式只挡明显垃圾，伪码由 service hash 定位时自拒） */
export class JoinDto {
  @ApiProperty({ description: '邀请码（tsi- 前缀 64 位 hex，明文只回显一次）' })
  @IsString()
  @Matches(/^tsi-[0-9a-f]{64}$/)
  inviteCode: string;

  @ApiProperty({ description: '成员显示名（非空，≤64 字符）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(DISPLAY_NAME_MAX)
  displayName: string;
}

/** 邀请码签发入参（R59 owner 通道）：可选边界值钳制 @IsInt+@Min(1)——0/
 *  负数/浮点在通道层拒绝（service 对 ≤0 的自然不可用兜底面照旧在座）；
 *  两值均缺省走 service 内置（1 次 / 24h） */
export class CreateInviteDto {
  @ApiProperty({ description: '最大使用次数（缺省 1）', required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxUses?: number;

  @ApiProperty({ description: '有效期小时数（缺省 24）', required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  ttlHours?: number;
}

/** 邀请码吊销入参：inviteId 为 teamInvite 行 id（未知 id service 拒 4040） */
export class InviteRevokeDto {
  @ApiProperty({ description: '邀请码行 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  inviteId: string;
}

/** 成员吊销入参：memberId 为 teamMember 行 id（自吊销 409 前置在通道层） */
export class MemberRevokeDto {
  @ApiProperty({ description: '成员行 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  memberId: string;
}

/** 成员重命名入参：displayName 钳制与 claim/join 同口径（非空 ≤64） */
export class MemberRenameDto {
  @ApiProperty({ description: '成员行 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  memberId: string;

  @ApiProperty({ description: '新显示名（非空，≤64 字符）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(DISPLAY_NAME_MAX)
  displayName: string;
}

/** info 端点请求头读取面（fastify header 名恒小写——MemberGuard 同款） */
interface TeamInfoRequest {
  headers: { 'x-tianshu-member'?: string | string[] };
}

/** GET /team/info 结果（tab 状态机驱动面）：claimed=false 恒无 role/memberId
 *  键（claim 窗口开）；claimed=true 时 role 与 memberId 仅在请求携有效成员
 *  AK 时携带（AK 缺失/无效 → 无 role 无 memberId 的 join 提示态）。四期五线
 *  R104 additive：memberId=AK 有效成员身份自识别（桌面主进程按连接
 *  memberAk 自取缓存消费）。 */
export interface TeamInfoResult {
  claimed: boolean;
  role?: 'owner' | 'member';
  memberId?: string;
}

/**
 * 团队通道控制器（一线团队鉴权 spec 2026-11-28）。鉴权分层（R54）：
 * - `@Public()` 豁免 JWT 守卫（团队面凭静态 token + 成员 AK 双凭证，不用
 *   JWT——provider/backup 同先例）；StaticTokenGuard 全局生效不豁免
 *   （TIANSHU_TOKEN 部署闸门，无效静态 token → 守卫层 401 现状）；
 * - claim/join 不标 @TeamFace（bootstrap/自助面——claim 先于任何成员存在，
 *   join 持有效邀请码即可，无需成员 AK，R59）；info 不标 @TeamFace（状态
 *   机探活面，未认领部署无成员无 AK，AK 可选解析在端点内自做）；其余
 *   读面标 @TeamFace()（任意成员可入，R52/R60），写径标 @TeamFace('owner')
 *   （owner 门禁经 MemberGuard memberContext.role 判定——非 owner 403 +
 *   forbidden 审计走既有守卫链，R52/R59）；
 * - 403/409 经 TeamStatusFilter 直出真实状态码（R54 分层，类级绑定）：
 *   403=守卫 role 门，409=owner 自吊销/claim 前置未满足；join/未知 id 等
 *   业务错（4040）走统一包装现状。
 */
@ApiTags('团队')
@Public()
@UseFilters(TeamStatusFilter)
@Controller('team')
export class TeamController {
  constructor(private readonly teamMemberService: TeamMemberService) {}

  /**
   * 首连 owner 认领（R47 一次性窗口）：member 表空且 TIANSHU_TOKEN 已设
   * 才可（未设 token 的部署不可 claim，防抢注——照 server-face「token 未
   * 配置不裸奔」先例）；AK 明文仅本响应回显一次，丢失只剩停服 DB 手术
   * （R53 文档口径）。
   */
  @Post('claim-owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '首连 owner 认领（一次性窗口，AK 仅此一次回显）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      memberId: { type: 'string', format: 'uuid' },
      ak: { type: 'string', description: '成员 AK 明文（不再回显）' },
    },
    required: ['memberId', 'ak'],
  })
  async claimOwner(@Body() dto: ClaimOwnerDto): Promise<IssuedAk> {
    // R47 前置：TIANSHU_TOKEN 未设 → 409（防抢注，逐请求读 env——配置
    // 热翻转即生效）
    if (!process.env.TIANSHU_TOKEN) {
      throw new ConflictException(
        '未设置 TIANSHU_TOKEN，不可认领 owner（防抢注）',
      );
    }
    try {
      return await this.teamMemberService.claimOwner(dto.displayName);
    } catch (e) {
      // R47/R54：claim 窗口已关闭（表非空）→ 409 直出；事务内再验空是
      // 权威判定（本翻译只改状态码面，service 唯一错误路径即 FORBIDDEN）
      if (
        e instanceof BusinessException &&
        e.getCode() === (ErrorCodeEnum.FORBIDDEN as string)
      ) {
        throw new ConflictException('成员表非空，claim 窗口已关闭');
      }
      throw e;
    }
  }

  /**
   * 邀请码激活加入（R59）：持有效静态 token + 邀请码 + 自取 displayName
   * 即可（无需成员 AK）；限次/限时/未吊销校验与原子扣减在 service。
   */
  @Post('join')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '邀请码激活加入（发 member AK，仅此一次回显）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      memberId: { type: 'string', format: 'uuid' },
      ak: { type: 'string', description: '成员 AK 明文（不再回显）' },
    },
    required: ['memberId', 'ak'],
  })
  async join(@Body() dto: JoinDto): Promise<IssuedAk> {
    return this.teamMemberService.joinByInvite(dto.inviteCode, dto.displayName);
  }

  /**
   * 团队状态面（tab 状态机驱动，spec §3 teamInfo）：一端点三态——未认领
   * （claimed:false 无 role/memberId，claim 窗口开）/ 已认领+本 AK 有效
   * （claimed +role +memberId——R104 身份自识别）/ 已认领+AK 缺失或无效
   * （claimed:true 无 role/memberId——join 提示态）。
   * 不标 @TeamFace：MemberGuard 对无标记路由零回归放行（未认领部署无成员
   * 无 AK，标了会把状态机探活 401），且守卫对无标记路由不挂 memberContext
   * （R57 契约面不动）——AK 可选解析在本端点内自做（resolveByAk；无效 AK
   * 静默归入无 role 态、不产 authFail 审计：探活面非鉴权裁决面）。
   */
  @Get('info')
  @ApiOperation({ summary: '团队认领态与自身角色（tab 状态机驱动）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      claimed: { type: 'boolean' },
      role: {
        type: 'string',
        enum: ['owner', 'member'],
        nullable: true,
        description: '仅已认领且请求携有效成员 AK 时携带',
      },
      memberId: {
        type: 'string',
        format: 'uuid',
        description:
          '仅已认领且请求携有效成员 AK 时携带（R104 成员身份自识别）',
      },
    },
    required: ['claimed'],
  })
  async info(@Req() request: TeamInfoRequest): Promise<TeamInfoResult> {
    if (!(await this.teamMemberService.isClaimed())) {
      return { claimed: false };
    }
    const raw = request.headers['x-tianshu-member'];
    const ak = Array.isArray(raw) ? raw[0] : raw;
    const resolved = ak ? await this.teamMemberService.resolveByAk(ak) : null;
    if (!resolved) return { claimed: true };
    return {
      claimed: true,
      role: resolved.role === 'owner' ? 'owner' : 'member',
      memberId: resolved.memberId,
    };
  }

  /** 成员名册（R52 roster 只读基本面——member 可读，协作信任基础）：
   *  @TeamFace() 任意成员身份即可；字段白名单无 akHash（T1 list）。 */
  @Get('members')
  @TeamFace()
  @ApiOperation({ summary: '成员名册（member 可读，无 AK hash 透出）' })
  @ApiWrappedOk({
    type: 'array',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        displayName: { type: 'string' },
        role: { type: 'string', enum: ['owner', 'member'] },
        status: { type: 'string' },
        note: { type: 'string', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
        lastSeenAt: { type: 'string', format: 'date-time', nullable: true },
      },
    },
  })
  async members(): Promise<TeamMemberView[]> {
    return this.teamMemberService.list();
  }

  /** 活动流（R60 全员可读）：近期 MemberActionLog 倒序。limit 钳制在
   *  通道层（T1 口径）：缺省 20、上限 100，非法值（负/0/NaN/非数）归
   *  缺省——钳制非拒绝（Prisma take 负值语义防线），全量 dump 防线。 */
  @Get('activity')
  @TeamFace()
  @ApiOperation({
    summary: '团队活动流（全员可读，倒序；limit 缺省 20 上限 100）',
  })
  @ApiWrappedOk({
    type: 'array',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        memberId: { type: 'string' },
        action: { type: 'string' },
        detail: { type: 'string', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  async activity(@Query('limit') limit?: string): Promise<TeamActivityView[]> {
    const parsed = Number(limit);
    const effective =
      limit !== undefined &&
      limit !== '' &&
      Number.isFinite(parsed) &&
      parsed >= 1
        ? Math.min(Math.trunc(parsed), MAX_ACTIVITY_LIMIT)
        : DEFAULT_ACTIVITY_LIMIT;
    return this.teamMemberService.listActivity(effective);
  }

  /** 邀请码签发（R59 owner-only）：明文仅本响应回显一次（库存 hash，
   *  丢失即吊销重发）。inviteCreate 审计经 logAction 通道层补记（操作者
   *  身份在守卫面，service 签名无 actor 上下文——T1 口径）。await 落行
   *  （非 fire-and-forget）：签发成功而审计失败时宁回错误信封（可重试
   *  新签发），不做静默丢弃——R49 append-only 链完整优先。响应键名
   *  inviteCode（非 code）：对齐请求日志拦截器 SENSITIVE_VALUE_KEYS
   *  小写键打码集（`code` 与统一信封业务码同名漏打码，T3 评审
   *  Important-1）。 */
  @Post('invites')
  @TeamFace('owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '签发邀请码（owner-only，明文仅此一次回显）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      inviteId: { type: 'string', format: 'uuid' },
      inviteCode: { type: 'string', description: '邀请码明文（不再回显）' },
    },
    required: ['inviteId', 'inviteCode'],
  })
  async createInvite(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CreateInviteDto,
  ): Promise<{ inviteId: string; inviteCode: string }> {
    const issued = await this.teamMemberService.createInviteCode({
      maxUses: dto.maxUses,
      ttlHours: dto.ttlHours,
    });
    await this.teamMemberService.logAction(
      actor.memberId,
      'inviteCreate',
      `inviteId=${issued.inviteId}`,
    );
    return issued;
  }

  /** 邀请码吊销（R59 可吊销，owner-only）：service 幂等（重复吊销仍
   *  200）；inviteRevoke 审计通道层补记（同签发口径 await 落行）。 */
  @Post('invites/revoke')
  @TeamFace('owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '吊销邀请码（owner-only，幂等）' })
  @ApiWrappedOk()
  async revokeInvite(
    @MemberAuth() actor: MemberContext,
    @Body() dto: InviteRevokeDto,
  ): Promise<void> {
    await this.teamMemberService.revokeInvite(dto.inviteId);
    await this.teamMemberService.logAction(
      actor.memberId,
      'inviteRevoke',
      `inviteId=${dto.inviteId}`,
    );
  }

  /** 吊销成员（R55 硬删，owner-only）：owner 自吊销 → 409 直出（R53 唯一
   *  owner 锁定防线——owner AK 明文丢失恢复=停服 DB 手术，锁定前置硬拦，
   *  TeamStatusFilter 承接）；revoke 审计由 service 内部落行（T1）。 */
  @Post('members/revoke')
  @TeamFace('owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '吊销成员（owner-only，自吊销 409，硬删）' })
  @ApiWrappedOk()
  async revokeMember(
    @MemberAuth() actor: MemberContext,
    @Body() dto: MemberRevokeDto,
  ): Promise<void> {
    if (actor.memberId === dto.memberId) {
      throw new ConflictException('不能吊销自己（唯一 owner 锁定防线）');
    }
    await this.teamMemberService.revoke(dto.memberId);
  }

  /** 重命名成员（owner-only）：rename 审计由 service 内部落行（detail 旧
   *  →新）。自改名允许（R53 锁定防线只针对吊销）。 */
  @Post('members/rename')
  @TeamFace('owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '重命名成员（owner-only）' })
  @ApiWrappedOk()
  async renameMember(@Body() dto: MemberRenameDto): Promise<void> {
    await this.teamMemberService.rename(dto.memberId, dto.displayName);
  }
}
