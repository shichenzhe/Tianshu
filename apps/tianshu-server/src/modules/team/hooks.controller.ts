/**
 * 生命周期 hook 审阅端点（HK 批 3 Task 6，spec 2026-12-19 §5.11；裁定 R76 /
 * R77）。四端点全部 owner 专属：批准 / 拒绝是审阅的唯一写入面（模型没有
 * 任何工具能触达），因此必须锚定到人——审阅审计带操作者经
 * TeamMemberService.logAction 落 MemberActionLog 并进团队活动流；运行期
 * 留痕（hook 拦截 / 代批准）由 core 门面的 auditSink 另行直写，不在此。
 *
 * 错误码翻译：门面以 `HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 拒绝，
 * 控制器翻译成 NotFoundException——经 TeamStatusFilter 直出真实 404，信封
 * message 恰为错误码（控制端按码映射文案）；其余异常原样上抛（不把内部
 * 故障伪装成「不存在」）。
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  Query,
  UseFilters,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';
import type {
  HookListItem,
  HookRunRecord,
  HooksListView,
} from '@tianshu/core/dist/hooks';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import { ApiWrappedOk } from 'src/commons/swagger/wrapped-response';
import { HookService } from 'src/core/hooks/hook.service';
import { TeamMemberService } from './team-member.service';
import { TeamStatusFilter } from './team-status.filter';

/** hooks/list 入参：workspaceId 省略 = 只看用户级配置（数据根 settings.json） */
export class HooksListQueryDto {
  @ApiPropertyOptional({
    description: '工作空间 id；省略 = 只看用户级配置',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  workspaceId?: number;
}

/** approve / reject 入参：指纹须取自同一口径的 hooks/list（指纹含运行目录） */
export class HookDecisionDto {
  @ApiProperty({ description: '待审阅 hook 的指纹（hooks/list 给出）' })
  @IsString()
  @IsNotEmpty()
  fingerprint: string;

  @ApiPropertyOptional({
    description: '工作空间 id；须与 hooks/list 的审阅口径一致',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  workspaceId?: number;
}

/** approve / reject 出参 */
export interface HookDecisionView {
  fingerprint: string;
  approval: 'approved' | 'rejected';
}

/** 门面错误码 → 团队面 404 直出；不在表内的异常原样上抛 */
const FACE_NOT_FOUND_CODES: ReadonlySet<string> = new Set([
  'HOOK_NOT_FOUND',
  'HOOK_WORKSPACE_UNBOUND',
]);

function throwFaceNotFound(error: unknown): never {
  const code = error instanceof Error ? error.message : String(error);
  if (!FACE_NOT_FOUND_CODES.has(code)) {
    throw error;
  }
  throw new NotFoundException(code);
}

@ApiTags('团队-Hook 审阅')
@Public()
@UseFilters(TeamStatusFilter)
@Controller('hooks')
export class HooksController {
  constructor(
    private readonly hooks: HookService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 审阅清单（owner-only）：未选工作空间只看用户级配置 */
  @Get('list')
  @TeamFace('owner')
  @ApiOperation({ summary: 'hook 审阅清单（owner-only）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      enabled: { type: 'boolean' },
      files: { type: 'array', items: { type: 'object' } },
      hooks: { type: 'array', items: { type: 'object' } },
      pendingCount: { type: 'number' },
    },
    required: ['enabled', 'files', 'hooks', 'pendingCount'],
  })
  async list(@Query() query: HooksListQueryDto): Promise<HooksListView> {
    try {
      return await this.hooks.list(
        query.workspaceId ?? null,
        COMPANION_USER_ID,
      );
    } catch (error) {
      throwFaceNotFound(error);
    }
  }

  /** 批准（owner-only）：写面经门面，带操作者落 hookApprove 审计 */
  @Post('approve')
  @TeamFace('owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '批准 hook（owner-only）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      fingerprint: { type: 'string' },
      approval: { type: 'string', enum: ['approved'] },
    },
    required: ['fingerprint', 'approval'],
  })
  async approve(
    @MemberAuth() actor: MemberContext,
    @Body() dto: HookDecisionDto,
  ): Promise<HookDecisionView> {
    return this.decide(actor, dto, 'approved');
  }

  /** 拒绝（owner-only）：写面经门面，带操作者落 hookReject 审计 */
  @Post('reject')
  @TeamFace('owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '拒绝 hook（owner-only）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      fingerprint: { type: 'string' },
      approval: { type: 'string', enum: ['rejected'] },
    },
    required: ['fingerprint', 'approval'],
  })
  async reject(
    @MemberAuth() actor: MemberContext,
    @Body() dto: HookDecisionDto,
  ): Promise<HookDecisionView> {
    return this.decide(actor, dto, 'rejected');
  }

  /** 近期运行（owner-only）：进程内环形缓冲 */
  @Get('recent-runs')
  @TeamFace('owner')
  @ApiOperation({ summary: '近期 hook 运行记录（owner-only）' })
  @ApiWrappedOk({ type: 'array', items: { type: 'object' } })
  recentRuns(): HookRunRecord[] {
    return this.hooks.recentRuns();
  }

  /** 决议：按所选口径回读配置定位定义（写审计只记指纹与事件——目标原文不进
   *  全员可读的活动流，裁定 R110）→ 门面写入（唯一写入口，内部再定位一次——
   *  指纹可由公开配置算出，两次读取同为配置文件现值）→ 带操作者留痕 */
  private async decide(
    actor: MemberContext,
    dto: HookDecisionDto,
    decision: 'approved' | 'rejected',
  ): Promise<HookDecisionView> {
    const workspaceId = dto.workspaceId ?? null;
    const item = await this.reviewedItem(dto.fingerprint, workspaceId);
    await this.writeDecision(dto, workspaceId, decision);
    await this.teamMembers.logAction(
      actor.memberId,
      decision === 'approved' ? 'hookApprove' : 'hookReject',
      `fingerprint=${item.fingerprint};event=${item.event}`,
    );
    return { fingerprint: dto.fingerprint, approval: decision };
  }

  /** 门面写入（唯一写入口，内部再定位一次——指纹可由公开配置算出，两次
   *  读取同为配置文件现值）；两次读取之间配置被改的窗口里抛出的门面错误码
   *  同样翻译（落 404 而非全局兜底） */
  private async writeDecision(
    dto: HookDecisionDto,
    workspaceId: number | null,
    decision: 'approved' | 'rejected',
  ): Promise<void> {
    try {
      if (decision === 'approved') {
        await this.hooks.approve(
          dto.fingerprint,
          COMPANION_USER_ID,
          workspaceId,
        );
      } else {
        await this.hooks.reject(
          dto.fingerprint,
          COMPANION_USER_ID,
          workspaceId,
        );
      }
    } catch (error) {
      throwFaceNotFound(error);
    }
  }

  /** 按所选口径定位待审阅定义（审阅口径 = 列表口径；归属 / 绑定校验在门面） */
  private async reviewedItem(
    fingerprint: string,
    workspaceId: number | null,
  ): Promise<HookListItem> {
    try {
      const view = await this.hooks.list(workspaceId, COMPANION_USER_ID);
      const item = view.hooks.find((hook) => hook.fingerprint === fingerprint);
      if (!item) {
        throw new Error('HOOK_NOT_FOUND');
      }
      return item;
    } catch (error) {
      return throwFaceNotFound(error);
    }
  }
}
