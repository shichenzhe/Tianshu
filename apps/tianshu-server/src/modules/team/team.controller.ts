import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseFilters,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { ApiWrappedOk } from 'src/commons/swagger/wrapped-response';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import { TeamMemberService, type IssuedAk } from './team-member.service';
import { TeamStatusFilter } from './team-status.filter';

/** 成员显示名上限（R47/R59 入参钳制：非空字符串，≤64 字符——中文名合法） */
const DISPLAY_NAME_MAX = 64;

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

/**
 * 团队通道控制器（一线团队鉴权 spec 2026-11-28）：claim-owner 首连引导
 * 与 join 自助激活两端点（成员管理面 info/members/invites 等通道 T3 扩展
 * 本控制器）。鉴权分层（R54）：
 * - `@Public()` 豁免 JWT 守卫（团队面凭静态 token + 成员 AK 双凭证，不用
 *   JWT——provider/backup 同先例）；StaticTokenGuard 全局生效不豁免
 *   （TIANSHU_TOKEN 部署闸门，无效静态 token → 守卫层 401 现状）；
 * - claim/join 均不标 @TeamFace（bootstrap/自助面——claim 先于任何成员
 *   存在，join 持有效邀请码即可，无需成员 AK，R59）；
 * - 403/409 经 TeamStatusFilter 直出真实状态码（R54 分层，类级绑定）；
 *   join 业务错（未知码 4040）走统一包装现状。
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
}
