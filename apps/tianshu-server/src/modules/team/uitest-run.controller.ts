import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Optional,
  Post,
  Query,
  UseFilters,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Type } from 'class-transformer';
import { z } from 'zod';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import {
  computeNextRun,
  parseCaseConfig,
  scheduleSchema,
  type FlakeSummary,
  type ScheduleConfig,
} from '@tianshu/core';
import type { UitestTrace } from '@tianshu/core';
import { ApiWrappedOk } from 'src/commons/swagger/wrapped-response';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { PrismaService } from 'src/commons/database/prisma.service';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import { tianshuDataRoot } from 'src/commons/config/tianshu-data-root';
import { resolveDataRoot } from 'src/commons/util/path.util';
import { executeTask } from 'src/modules/automation/automation-runner';
import { inflight } from 'src/modules/automation/automation-inflight';
import {
  parseUitestTarget,
  type UitestTarget,
} from 'src/modules/automation/uitest-batch';
import { REMOVED_MEMBER_NAME, fetchDisplayNameMap } from './member-display';
import { TeamMemberService } from './team-member.service';
import { TeamStatusFilter } from './team-status.filter';
import { CentralCaseService } from './central-case.service';
import { UitestRunRepository, type RunSummary } from './uitest-run.repository';
import { UitestExecutorService } from './uitest-executor.service';

/** 团队 uitest 调度行（scheduleList 读面）：centralCaseIds 为目标快照解析
 *  面（快照坏兜底空数组不炸列表）；createdBy 为 displayName（硬删兜底
 *  REMOVED_MEMBER_NAME——member-display 单源）。mine 为行归属自证
 *  （createdByMemberId === 本机 memberId——创建者自管理显示面，@MemberAuth
 *  守卫面解 memberId 比对，四期五线起 team/info 亦回 memberId（R104），
 *  靠此标志在 UI 侧放行创建者三操作）。 */
interface ScheduleView {
  taskId: number;
  name: string;
  scheduleJson: string;
  scheduleText: string;
  centralCaseIds: string[];
  enabled: boolean;
  status: string;
  statusNote: string | null;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
  createdBy: string;
  mine: boolean;
}

/** run-artifact 图像读结果（library readImage 通道先例同形状——mime +
 *  base64，统一包装信封承载；remote transport JSON 帧友好） */
interface RunArtifactResult {
  mime: string;
  dataBase64: string;
}

/** 建调度入参（R89 member 可建）：scheduleJson 为 ScheduleConfig JSON
 *  串（保存期 zod 深校验+规范化重序列化）；centralCaseIds 目标快照（
 *  建面不验中心存在性——批语义 case_missing 兜运行时删除，照桌面 R20）；
 *  varsOverride（工程版批 1 EN2）=调度触发面变量覆盖层（值域与执行面
 *  uitestTargetSchema 同源深校验——非字符串值 400） */
export class ScheduleCreateDto {
  @ApiProperty({ description: '调度名（非空）' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ description: '调度配置 JSON 串（ScheduleConfig）' })
  @IsString()
  @IsNotEmpty()
  scheduleJson: string;

  @ApiProperty({ description: '中心用例 id 列表（非空）', type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  centralCaseIds: string[];

  @ApiProperty({
    description:
      '变量覆盖（可选，EN2：调度触发面注入 configJson.vars 之上的调用级变量，字符串键值）',
    required: false,
  })
  @IsOptional()
  @IsObject()
  varsOverride?: Record<string, string>;
}

/** 团队调度 taskId 入参（delete/toggle/run-now 公共；仅命中
 *  targetKind=uitest 行——团队通道不触 prompt/graph 任务） */
export class UitestTaskIdDto {
  @ApiProperty({ description: '团队调度任务 id' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  taskId: number;
}

/** 启停入参（R100 v1 无全量 update——改名改 cron 重建代替） */
export class ScheduleToggleDto extends UitestTaskIdDto {
  @ApiProperty({ description: '目标启用态' })
  @IsBoolean()
  enabled: boolean;
}

/** caseRun 入参（R100：单用例立即跑，member 可，受理 202 语义） */
export class CaseRunDto {
  @ApiProperty({ description: '中心用例 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  centralCaseId: string;
}

/** run-list 入参（R95 全员可读；limit 通道层钳制——缺省 50 上限 200，
 *  T1 minor 收口） */
export class RunListQueryDto {
  @ApiProperty({
    description: '中心用例 id（缺省=全员 run 面）',
    required: false,
  })
  @IsOptional()
  @IsString()
  centralCaseId?: string;

  @ApiProperty({
    description: '条数上限（缺省 50，钳 1–200）',
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  limit?: number;
}

/** run-get 入参（详情含步骤快照与步骤结果行） */
export class RunGetDto {
  @ApiProperty({ description: 'run id（uuid）' })
  @IsString()
  @IsNotEmpty()
  runId: string;
}

/** run-artifact 入参（R94：数据根相对路径白名单） */
export class RunArtifactDto {
  @ApiProperty({
    description: '数据根相对路径（uitest/runs/ 或 uitest/baselines/ 前缀）',
  })
  @IsString()
  @IsNotEmpty()
  relPath: string;
}

/** flake-summary 入参（R95 全员可读；1–200 条钳制在 controller zod——
 *  DTO 仅供 OpenAPI/sdk 请求 schema 生成，形状照 ScheduleCreateDto
 *  centralCaseIds 邻位） */
export class FlakeSummaryDto {
  @ApiProperty({ description: '中心用例 id 列表（1–200 条）', type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  centralCaseIds: string[];
}

/** flake-summary 出参行（工程版批 6 EN15）：FlakeSummary（@tianshu/core
 *  单源聚合形状）+ centralCaseId 键控（桌面通道出参同构）+ retryCount 附带
 *  （TeamLibraryPanel 徽章 tooltip 联动数据源——列表面瘦身现款裁定不动
 *  case-library list，由本端点随行携带） */
interface FlakeSummaryRow extends FlakeSummary {
  centralCaseId: string;
  retryCount: number;
}

/** flake-summary 入参 zod（工程版批 6 EN15）：centralCaseIds 为当前列表
 *  可见行 id（min 1 max 200——列表量级防守；varsOverride 同源 400 直出
 *  先例，坏入参 BadRequest 由 TeamStatusFilter 直出真实状态码） */
const flakeSummaryQuerySchema = z.object({
  centralCaseIds: z.array(z.string()).min(1).max(200),
});

/** configJson → retryCount（宽容 0：缺席/坏档/超域回 0——聚合读面不为单行
 *  配置缺陷 500，徽章 tooltip 静默降级） */
function retryCountOf(configJson: string | null): number {
  try {
    return parseCaseConfig(configJson)?.retryCount ?? 0;
  } catch {
    return 0;
  }
}

/** 调度 JSON 解析（zod 深校验——非法 400 直出：TeamStatusFilter 扩
 *  BadRequest 分支；规范化重序列化落库与 buildTaskData 同口径） */
function parseScheduleJson(raw: string): ScheduleConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException('调度配置不是合法 JSON');
  }
  const result = scheduleSchema.safeParse(parsed);
  if (!result.success) {
    throw new BadRequestException('调度配置不合法');
  }
  return result.data;
}

/** 调度文案（server 侧最小推导——桌面 describeSchedule 的 headless 面；
 *  固定中文，automation 执行链不跟 i18n 先例） */
const WEEKDAY_ZH = ['一', '二', '三', '四', '五', '六', '日'];
function scheduleTextOf(config: ScheduleConfig): string {
  if (config.mode === 'interval') {
    return `每 ${config.value} ${config.unit === 'hour' ? '小时' : '分钟'}`;
  }
  switch (config.kind) {
    case 'once':
      return `一次性 ${config.runAt}`;
    case 'daily':
      return `每天 ${config.time}`;
    case 'weekly':
      return `每周${config.weekdays
        .map((day) => WEEKDAY_ZH[day - 1])
        .join('、')} ${config.time}`;
    case 'biweekly':
      return `双周（${config.anchorDate} 起）每${WEEKDAY_ZH[config.weekday - 1]} ${config.time}`;
    case 'monthly':
      return `每月 ${config.dayOfMonth} 日 ${config.time}`;
    case 'yearly':
      return `每年 ${config.month} 月 ${config.day} 日 ${config.time}`;
  }
}

/** 目标快照 id 解析（列表读面——坏快照兜底空数组不炸列表） */
function parseTargetIds(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as { centralCaseIds?: unknown };
    return Array.isArray(parsed.centralCaseIds)
      ? parsed.centralCaseIds.filter(
          (id): id is string => typeof id === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

/** 目标快照组装+深校验（工程版批 1 EN2）：与执行面 parseUitestTarget
 *  同源 zod——varsOverride 值域（字符串键值）在建面即拒（非法 400 直出，
 *  照 parseScheduleJson 先例），规范化重序列化落库（centralCaseIds 已有
 *  class-validator 浅校验，此处双保险兜非 HTTP 来源） */
function buildUitestTargetJson(
  centralCaseIds: string[],
  varsOverride: Record<string, string> | undefined,
): string {
  let target: UitestTarget;
  try {
    target = parseUitestTarget(
      JSON.stringify({
        centralCaseIds,
        ...(varsOverride !== undefined ? { varsOverride } : {}),
      }),
    );
  } catch {
    throw new BadRequestException('调度目标参数不合法');
  }
  return JSON.stringify(target);
}

/** run-artifact 白名单（R94/Review Focus 1 + 终审 I1 收口）：relPath 必须
 *  以 uitest/runs/ 或 uitest/baselines/ 开头（字符串关）、resolve 后仍在
 *  数据根内（数据根关）**且落在两白名单子树之一内**（子树 containment 关
 *  ——仅前两关拦不住 `uitest/runs/../../library/x.png`：前缀过、数据根内
 *  也过，可读宿主 library/attachments 图像；resolve 后与子树根比对才钉死
 *  子树限定）。白名单外路径一律 400（TeamStatusFilter BadRequest 分支
 *  直出真实状态码）。反斜杠归一（Windows 直传分隔符同判）。 */
const ARTIFACT_PREFIXES = ['uitest/runs/', 'uitest/baselines/'];
function resolveArtifactPath(dataRoot: string, relPath: string): string {
  const normalized = relPath.replaceAll('\\', '/');
  const allowed = ARTIFACT_PREFIXES.some((prefix) =>
    normalized.startsWith(prefix),
  );
  const resolved = path.resolve(dataRoot, normalized);
  const contained =
    resolved === dataRoot || resolved.startsWith(dataRoot + path.sep);
  // 子树 containment（resolve 后判——`..` 已归零，比未 resolve 字符串可靠）
  const inSubtree = ARTIFACT_PREFIXES.some((prefix) => {
    const subtreeRoot = path.resolve(dataRoot, prefix);
    return (
      resolved === subtreeRoot || resolved.startsWith(subtreeRoot + path.sep)
    );
  });
  if (!allowed || !contained || !inSubtree) {
    throw new BadRequestException('产物路径不在白名单内');
  }
  return resolved;
}

/** 产物 mime 白名单（照 library readImage IMAGE_MIME_BY_EXT 口径收敛——
 *  uitest 产物现实只有 png（截图/diff/基线），其余常见图型顺手收） */
const ARTIFACT_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/** run-list 条数钳制（缺省 50 上限 200——通道层防守，T1 minor 收口） */
const RUN_LIST_DEFAULT_LIMIT = 50;
const RUN_LIST_MAX_LIMIT = 200;
function clampRunListLimit(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return RUN_LIST_DEFAULT_LIMIT;
  }
  return Math.min(Math.max(Math.round(raw), 1), RUN_LIST_MAX_LIMIT);
}

/**
 * 团队 uitest-run 通道控制器（四期三线 server 执行 spec 2026-11-29，
 * Task 3，R89–R100）。鉴权分层照二线 case-library 通道惯例：@Public()
 * 豁免 JWT（团队面凭静态 token + 成员 AK 双凭证），全端点 @TeamFace()；
 * 403/400/404 经 TeamStatusFilter 直出真实状态码（类级绑定）：
 * - 403=scheduleDelete/Toggle/RunNow 越权（R89 创建者或 owner，判定在本
 *   控制器——非 MemberGuard role 门，越权补 forbidden 审计）；
 * - 400=run-artifact 白名单（R94 逃逸/前缀外）与 schedule-create 调度
 *   配置不合法（本批扩 filter BadRequest 分支）；
 * - 404=run-get/run-artifact 读面（T1 getRun null / 产物文件缺失）；
 *   写面不存在照 team 先例走统一包装（BusinessException code 4040）。
 *
 * 审计五 action（spec §4，TEAM_ACTIVITY_ACTIONS 同批扩）：scheduleCreate/
 * scheduleDelete/scheduleToggle/scheduleRunNow/caseRun（detail 记 taskId/
 * centralCaseId）——写面 await 落行（确定性）；全缺硬停审计（uitestHardStop）
 * 在执行器侧，audit-only 不进活动流。
 *
 * scheduleRunNow 手动批（R100）：经既有 inflight 互斥（同任务在途真
 * HTTP 409 直出，批 8 F4）+ executeTask fire-and-forget
 * （triggerType=manual 不消耗调度字段——repo.runNow 同口径；批成员恒
 * schedule 语义挂 automationRunId，spec §4）。
 */
@ApiTags('团队-UI 测试运行')
@Public()
@UseFilters(TeamStatusFilter)
@Controller('uitest-run')
export class UitestRunController {
  private readonly logger = new Logger('UitestRunController');
  private readonly dataRoot: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly teamMembers: TeamMemberService,
    private readonly runRepo: UitestRunRepository,
    private readonly executor: UitestExecutorService,
    private readonly centralCases: CentralCaseService,
    // ConfigService 可选（四线 vault OnModuleInit 预热 spec 以裸
    // TeamModule 装配）——缺席时 dataRoot 走 env > ~/.tianshu-server
    // 缺省链（team.module 执行器工厂同款）
    @Optional() configService?: ConfigService,
  ) {
    this.dataRoot = configService
      ? tianshuDataRoot(configService)
      : resolveDataRoot('~/.tianshu-server');
  }

  /** 建调度（R89 member 可）：zod 校验+规范化 → automationTask 落行
   *  （targetKind=uitest + uitestTargetJson 快照 + createdByMemberId +
   *  userId=null——REST automation 面不可见，R98；workspaceId/modelId 0
   *  占位——批面零 LLM 零工作空间，runner uitest 分支不解析）；nextRunAt
   *  首点即算（buildTaskData 同口径）。 */
  @Post('schedule-create')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '建团队回归调度（member 可建，scheduleCreate 审计）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: { taskId: { type: 'number' } },
    required: ['taskId'],
  })
  async scheduleCreate(
    @MemberAuth() actor: MemberContext,
    @Body() dto: ScheduleCreateDto,
  ): Promise<{ taskId: number }> {
    const schedule = parseScheduleJson(dto.scheduleJson);
    const row = await this.prisma.automationTask.create({
      data: {
        name: dto.name,
        prompt: '',
        workspaceId: 0,
        modelId: 0,
        scheduleJson: JSON.stringify(schedule),
        scheduleText: scheduleTextOf(schedule),
        missedPolicy: 'skip',
        accessMode: 'default',
        enabled: true,
        status: 'active',
        targetKind: 'uitest',
        uitestTargetJson: buildUitestTargetJson(
          dto.centralCaseIds,
          dto.varsOverride,
        ),
        createdByMemberId: actor.memberId,
        userId: null,
        nextRunAt: computeNextRun(schedule, new Date()),
      },
    });
    await this.teamMembers.logAction(
      actor.memberId,
      'scheduleCreate',
      `taskId=${row.id}`,
    );
    return { taskId: row.id };
  }

  /** 调度列表（全员可读，R95 精神）：createdAt 倒序，displayName 批量
   *  取回一次 where id in 防 N+1；行级 mine 自证（@MemberAuth 解 memberId
   *  比对 createdByMemberId——创建者自管理显示面，T5 fix F1）。 */
  @Get('schedule-list')
  @TeamFace()
  @ApiOperation({
    summary: '团队回归调度列表（含 createdBy 显示名/nextRunAt/mine 归属）',
  })
  @ApiWrappedOk({ type: 'array', items: { type: 'object' } })
  async scheduleList(
    @MemberAuth() actor: MemberContext,
  ): Promise<ScheduleView[]> {
    const rows = await this.prisma.automationTask.findMany({
      where: { targetKind: 'uitest' },
      orderBy: { createdAt: 'desc' },
    });
    const names = await fetchDisplayNameMap(
      this.prisma,
      rows.map((row) => row.createdByMemberId ?? ''),
    );
    return rows.map((row) => ({
      taskId: row.id,
      name: row.name,
      scheduleJson: row.scheduleJson,
      scheduleText: row.scheduleText,
      centralCaseIds: parseTargetIds(row.uitestTargetJson),
      enabled: row.enabled,
      status: row.status,
      statusNote: row.statusNote ?? null,
      lastRunAt: row.lastRunAt,
      nextRunAt: row.nextRunAt,
      createdBy: names.get(row.createdByMemberId ?? '') ?? REMOVED_MEMBER_NAME,
      mine: row.createdByMemberId === actor.memberId,
    }));
  }

  /** 删调度（R89 创建者或 owner）：run 行级联（事务三删照 repo deleteTasks
   *  应用层级联——TestRun 台账不级联，历史留痕）。 */
  @Post('schedule-delete')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '删团队调度（创建者或 owner，越权 403+审计）' })
  @ApiWrappedOk()
  async scheduleDelete(
    @MemberAuth() actor: MemberContext,
    @Body() dto: UitestTaskIdDto,
  ): Promise<void> {
    const task = await this.mustUitestTask(dto.taskId);
    await this.assertCanManage(task, actor);
    const runIds = await this.prisma.automationRun.findMany({
      where: { taskId: task.id },
      select: { id: true },
    });
    await this.prisma.$transaction([
      this.prisma.graphRunNode.deleteMany({
        where: { runId: { in: runIds.map((row) => row.id) } },
      }),
      this.prisma.automationRun.deleteMany({ where: { taskId: task.id } }),
      this.prisma.automationTask.delete({ where: { id: task.id } }),
    ]);
    await this.teamMembers.logAction(
      actor.memberId,
      'scheduleDelete',
      `taskId=${task.id}`,
    );
  }

  /** 启停（R89/R100）：重新启用=给异常任务恢复路径（repo toggleTask 镜像
   *  ——清 statusNote，status 回 active）。 */
  @Post('schedule-toggle')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '启停团队调度（创建者或 owner，越权 403+审计）' })
  @ApiWrappedOk()
  async scheduleToggle(
    @MemberAuth() actor: MemberContext,
    @Body() dto: ScheduleToggleDto,
  ): Promise<void> {
    const task = await this.mustUitestTask(dto.taskId);
    await this.assertCanManage(task, actor);
    await this.prisma.automationTask.update({
      where: { id: task.id },
      data: {
        enabled: dto.enabled,
        ...(dto.enabled && { status: 'active', statusNote: null }),
      },
    });
    await this.teamMembers.logAction(
      actor.memberId,
      'scheduleToggle',
      `taskId=${task.id};enabled=${dto.enabled}`,
    );
  }

  /** 手动触发批（R100「scheduleRunNow 手动触发批」）：triggerType=manual
   *  不消耗调度字段（repo.runNow 同口径）；批成员经批运行时恒 schedule
   *  语义并挂 automationRunId。同任务在途受理面显式 409（共享 automation
   *  inflight——调度 tick 与本通道互斥；ConflictException 经
   *  TeamStatusFilter 直出真 HTTP 409 + 信封 code 4090，机器可判——批 8
   *  F4 与 caseRun 批 7 语义对齐）。 */
  @Post('schedule-run-now')
  @TeamFace()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: '手动触发团队回归批（202 受理，不消耗调度字段）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: { accepted: { type: 'boolean', enum: [true] } },
    required: ['accepted'],
  })
  async scheduleRunNow(
    @MemberAuth() actor: MemberContext,
    @Body() dto: UitestTaskIdDto,
  ): Promise<{ accepted: true }> {
    const task = await this.mustUitestTask(dto.taskId);
    await this.assertCanManage(task, actor);
    if (inflight.has(task.id)) {
      throw new ConflictException('任务正在执行中');
    }
    const abort = new AbortController();
    inflight.set(task.id, abort);
    // 不 await：单批可达分钟级，触发即返回（repo.runNow fire-and-forget
    // 同口径）；inflight 收口防调度器对同任务重复决策
    void executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: abort.signal,
    })
      .catch((e: unknown) =>
        this.logger.warn(`uitest 手动批执行失败 ${task.id} ${String(e)}`),
      )
      .finally(() => {
        inflight.delete(task.id);
      });
    await this.teamMembers.logAction(
      actor.memberId,
      'scheduleRunNow',
      `taskId=${task.id}`,
    );
    return { accepted: true };
  }

  /** 单用例立即跑（R100 member 可）：存在性预检（不空受理——中心已删
   *  4040；executor pump 面仍兜并发删除竞态）→ enqueue 受理即返回（202
   *  语义，R97 撞锁入队）+ caseRun 审计；同任务在途（含排队中）受理面
   *  显式 409（批 7 竞态修复——enqueue 返回 false；ConflictException 经
   *  TeamStatusFilter 直出真 HTTP 409 + 信封 code 4090，机器可判）。 */
  @Post('case-run')
  @TeamFace()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: '单用例立即跑（member 可，202 受理，在途 409，caseRun 审计）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: { accepted: { type: 'boolean', enum: [true] } },
    required: ['accepted'],
  })
  async caseRun(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseRunDto,
  ): Promise<{ accepted: true }> {
    await this.centralCases.getCase(dto.centralCaseId);
    const accepted = this.executor.enqueue({
      centralCaseId: dto.centralCaseId,
      triggeredByMemberId: actor.memberId,
      triggerType: 'manual',
    });
    if (!accepted) {
      throw new ConflictException('用例正在执行中，请稍后再试');
    }
    await this.teamMembers.logAction(
      actor.memberId,
      'caseRun',
      `centralCaseId=${dto.centralCaseId}`,
    );
    return { accepted: true };
  }

  /** run 列表（R95 全员可读）：centralCaseId 过滤 + limit 钳制（缺省 50
   *  上限 200）。 */
  @Get('run-list')
  @TeamFace()
  @ApiOperation({ summary: 'run 列表（倒序，全员可读，limit 钳 1–200）' })
  @ApiWrappedOk({ type: 'array', items: { type: 'object' } })
  async runList(@Query() dto: RunListQueryDto): Promise<RunSummary[]> {
    return this.runRepo.listRuns(
      dto.centralCaseId || undefined,
      clampRunListLimit(dto.limit),
    );
  }

  /** run 详情（R95 全员可读）：摘要 + 执行时步骤快照 + 步骤结果行；
   *  未知 id 404 直出（T1 null 契约）。 */
  @Get('run-get')
  @TeamFace()
  @ApiOperation({ summary: 'run 详情（含步骤快照与步骤结果行）' })
  @ApiWrappedOk({ type: 'object' })
  async runGet(@Query() dto: RunGetDto) {
    const detail = await this.runRepo.getRun(dto.runId);
    if (!detail) {
      throw new NotFoundException('run 不存在');
    }
    return detail;
  }

  /** 产物图像读（R94 照 library readImage 通道先例）：数据根相对路径
   *  白名单（前缀 + resolve 含数据根守卫）→ {mime, dataBase64} 信封；
   *  文件缺失 404 直出。 */
  @Get('run-artifact')
  @TeamFace()
  @ApiOperation({
    summary: 'run 产物图像读（数据根相对路径白名单，逃逸 400）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      mime: { type: 'string' },
      dataBase64: { type: 'string' },
    },
    required: ['mime', 'dataBase64'],
  })
  async runArtifact(@Query() dto: RunArtifactDto): Promise<RunArtifactResult> {
    const abs = resolveArtifactPath(this.dataRoot, dto.relPath);
    const mime = ARTIFACT_MIME_BY_EXT[path.extname(abs).toLowerCase()];
    if (!mime) {
      throw new BadRequestException('不是受支持的图片格式');
    }
    try {
      const buf = await fs.readFile(abs);
      return { mime, dataBase64: buf.toString('base64') };
    } catch {
      throw new NotFoundException('产物文件不存在');
    }
  }

  /** run 终态 trace 读（工程版批 5 EN13，照 runGet/runArtifact 读面形态）：
   *  runs 域固定文件名 trace.json 零路径参数——不走 runArtifact（其 mime
   *  表仅五图片扩展名，.json 必 400，Task 0 C1 故独立端点）；先 getRun 验
   *  run 存在（未知 id 404 直出照 runGet——亦封死 runId 形路径拼接面），
   *  后读 uitest/runs/<runId>/trace.json：旧 run（批 5 前创建）无档/档
   *  损坏宽容 {trace: null} 非 404（桌面 uitest:traceRead 同语义——前端
   *  段隐藏不报错）。 */
  @Get('run-trace-read')
  @TeamFace()
  @ApiOperation({
    summary: 'run 终态 trace 读（旧 run 无档 → {trace: null}）',
  })
  @ApiWrappedOk({ type: 'object' })
  async runTraceRead(
    @Query() dto: RunGetDto,
  ): Promise<{ trace: UitestTrace | null }> {
    const detail = await this.runRepo.getRun(dto.runId);
    if (!detail) {
      throw new NotFoundException('run 不存在');
    }
    try {
      const raw = await fs.readFile(
        path.join(this.dataRoot, 'uitest', 'runs', dto.runId, 'trace.json'),
        'utf8',
      );
      return { trace: JSON.parse(raw) as UitestTrace };
    } catch {
      // 旧 run 无 trace.json 或档损坏——宽容 null（前端段隐藏）
      return { trace: null };
    }
  }

  /** 用例列表抖动率聚合（工程版批 6 EN15——桌面 uitest:flakeSummary 通道
   *  同构）：POST 带体读面（centralCaseIds 批量入参——照 schedule-toggle/
   *  schedule-create 带体邻位形：@HttpCode(OK) + zod 400 直出；GET query
   *  无 body 不适用）。全员可读（R95）；未知 id 结果集剔除（不泄露存在性
   *  ——桌面 getCase 归属剔除同语义，server 单团队全员可读故存在性即唯一
   *  剔除维度）；存在但零 runs → 零值行（flaky:false, total:0,
   *  flakeRate:null——flakeSummaryOf 空窗零值）。 */
  @Post('flake-summary')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '用例抖动率聚合（近 10 次终态，centralCaseId 键控 + retryCount）',
  })
  @ApiWrappedOk({ type: 'array', items: { type: 'object' } })
  async flakeSummary(@Body() dto: FlakeSummaryDto): Promise<FlakeSummaryRow[]> {
    const parsed = flakeSummaryQuerySchema.safeParse(dto);
    if (!parsed.success) {
      throw new BadRequestException('centralCaseIds 不合法');
    }
    // 中心行存在性 + configJson 一次取回（单团队全员可读——无归属过滤面，
    //  未命中即剔除）
    const centralRows = await this.prisma.centralTestCase.findMany({
      where: { id: { in: parsed.data.centralCaseIds } },
      select: { id: true, configJson: true },
    });
    const configById = new Map(
      centralRows.map((row) => [row.id, row.configJson] as const),
    );
    const knownIds = parsed.data.centralCaseIds.filter((id) =>
      configById.has(id),
    );
    const map = await this.runRepo.flakeSummaries(knownIds);
    // repo 契约：请求键全量落 Map（零行 id 亦有零值项）——get 必中
    return knownIds.map((centralCaseId) => ({
      centralCaseId,
      ...(map.get(centralCaseId) as FlakeSummary),
      retryCount: retryCountOf(configById.get(centralCaseId) ?? null),
    }));
  }

  /** 团队调度行定位（仅 targetKind=uitest——团队通道不触 prompt/graph
   *  任务；不存在统一包装 code 4040，写面不存在照 team 先例） */
  private async mustUitestTask(taskId: number) {
    const row = await this.prisma.automationTask.findFirst({
      where: { id: taskId, targetKind: 'uitest' },
    });
    if (!row) {
      throw BusinessException.of('团队调度不存在', ErrorCodeEnum.NOT_FOUND);
    }
    return row;
  }

  /** 修改面权限（R89 创建者或 owner）：越权补 forbidden 审计（fail-open
   *  ——MemberGuard 同款；audit-only 不进活动流）后 403 直出。 */
  private async assertCanManage(
    row: { id: number; createdByMemberId: string | null },
    actor: MemberContext,
  ): Promise<void> {
    if (actor.role === 'owner' || row.createdByMemberId === actor.memberId) {
      return;
    }
    await this.teamMembers
      .logAction(
        actor.memberId,
        'forbidden',
        `taskId=${row.id};role=${actor.role}`,
      )
      .catch(() => {});
    throw new ForbiddenException('仅创建者本人或 owner 可操作');
  }
}
