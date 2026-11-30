import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseFilters,
} from '@nestjs/common';
import {
  ApiExtraModels,
  ApiOperation,
  ApiProperty,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import { ApiWrappedOk } from 'src/commons/swagger/wrapped-response';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { TeamFollowService, FollowView } from './team-follow.service';
import { TeamMemberService } from './team-member.service';
import { TeamStatusFilter } from './team-status.filter';

/** follow-toggle 入参（R106）：targetType 白名单两值 + targetId 非空串。
 *  targetId 存在性不校验（关注行独立于目标行存在——目标删除后关注行留存，
 *  未知 id 静默落关注，R106 最小面） */
export class FollowToggleDto {
  @ApiProperty({
    description: '关注目标粒度（case=中心用例 / schedule=回归调度）',
    enum: ['case', 'schedule'],
  })
  @IsIn(['case', 'schedule'])
  targetType: 'case' | 'schedule';

  @ApiProperty({
    description: '目标 id（centralCaseId 或 automationTask.id 字符串化）',
  })
  @IsString()
  @IsNotEmpty()
  targetId: string;
}

/**
 * 团队关注通道控制器（四期五线通知关注 spec 2026-11-30，Task 2，R106）。
 * 与 UitestRunController 同 `uitest-run` 前缀异路由（follow 两段不与既有
 * 九段冲突）；鉴权分层照团队通道惯例：@Public() 豁免 JWT（团队面凭静态
 * token + 成员 AK 双凭证），两端点 @TeamFace()（member 可——无 owner 门，
 * capability 沿 uitestRun 不新开，R105）。
 *
 * 审计 additive：followToggle 落 followToggle 审计（detail 记
 * targetType+targetId+动作 follow/unfollow——R106「轻审计可查」；写面 await
 * 落行确定性，照 uitest-run 通道先例）；followList 读面无审计。
 * 400=ValidationPipe 载荷不合法（targetType 白名单外/targetId 空串）经
 * TeamStatusFilter BadRequest 分支直出真实状态码；401=MemberGuard 无效
 * 成员凭据（Unauthorized 直出，不在本过滤器集）。
 */
@ApiTags('团队-关注')
@Public()
@ApiExtraModels(FollowView)
@UseFilters(TeamStatusFilter)
@Controller('uitest-run')
export class FollowController {
  constructor(
    private readonly follows: TeamFollowService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 关注切换（R106 幂等切换，member 可）：无则建（following:true）/有则
   *  删（取消 following:false）——切换语义在 service（唯一冲突重查收敛）；
   *  targetId 不存在不炸。 */
  @Post('follow-toggle')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '关注切换（member 可，幂等切换，followToggle 审计）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: { following: { type: 'boolean' } },
    required: ['following'],
  })
  async followToggle(
    @MemberAuth() actor: MemberContext,
    @Body() dto: FollowToggleDto,
  ): Promise<{ following: boolean }> {
    const result = await this.follows.toggle(
      actor.memberId,
      dto.targetType,
      dto.targetId,
    );
    await this.teamMembers.logAction(
      actor.memberId,
      'followToggle',
      `targetType=${dto.targetType};targetId=${dto.targetId};action=${
        result.following ? 'follow' : 'unfollow'
      }`,
    );
    return result;
  }

  /** 本人关注行列表（读面，无审计）：service 白名单三字段（memberId 由
   *  入参定位不回传），createdAt 升序（关注先后稳定序）。出参 $ref 具名
   *  FollowView schema（class 承载 @ApiProperty 元数据）。 */
  @Get('follow-list')
  @TeamFace()
  @ApiOperation({ summary: '本人关注行列表（白名单三字段，createdAt 升序）' })
  @ApiWrappedOk({
    type: 'array',
    items: { $ref: getSchemaPath(FollowView) },
  })
  async followList(@MemberAuth() actor: MemberContext): Promise<FollowView[]> {
    return this.follows.listMine(actor.memberId);
  }
}
