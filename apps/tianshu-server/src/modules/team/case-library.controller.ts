import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  Query,
  UseFilters,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiWrappedOk } from 'src/commons/swagger/wrapped-response';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { BusinessException } from 'src/commons/exception/bussiness-exception';
import { ErrorCodeEnum } from 'src/commons/exception/error-code.enum';
import { TeamMemberService } from './team-member.service';
import { TeamStatusFilter } from './team-status.filter';
import {
  CentralCaseService,
  CentralCaseForbiddenError,
  VersionConflictError,
  type CentralCaseSummary,
  type MemberActor,
} from './central-case.service';

/** 发布/新建入参（R61/R62 载荷面）：stepsJson 非空 JSON 文本；description/
 *  tagsJson/configJson 可缺省（@IsOptional 对 null 同样放行——update patch
 *  显式 null 即清空的语义在 service，发布面 null 与缺省等价）。configJson
 *  为 EN1 工程版批 1 执行配置（vars/datasets/viewport 等，透传存储不解析
 *  ——消费在执行链 12b）。credentialRef 为四期
 *  四线解禁面（R79）：团队凭据 vault 引用挂中心行——desktop 编排在上传
 *  blob 后随发布载荷携带（载荷顺序 vaultUpload→publish，明文不经本通道），
 *  缺省/null=不挂。 */
export class CaseUpsertDto {
  @ApiProperty({ description: '用例名（非空）' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ description: '目标站点 base URL（非空）' })
  @IsString()
  @IsNotEmpty()
  baseUrl: string;

  @ApiProperty({ description: '描述（可缺省/null）', required: false })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiProperty({ description: '步骤 JSON 文本（非空）' })
  @IsString()
  @IsNotEmpty()
  stepsJson: string;

  @ApiProperty({
    description: '标签 JSON 文本（可缺省/null）',
    required: false,
  })
  @IsOptional()
  @IsString()
  tagsJson?: string | null;

  @ApiProperty({
    description:
      '用例级配置 JSON 文本（EN1 工程版批 1：vars/datasets/viewport 等，' +
      '可缺省/null=全缺省——旧客户端发布不带字段静默等价）',
    required: false,
  })
  @IsOptional()
  @IsString()
  configJson?: string | null;

  @ApiProperty({
    description: '团队凭据引用（TeamCredential.id，可缺省——四期四线 R79）',
    required: false,
  })
  @IsOptional()
  @IsString()
  credentialRef?: string | null;
}

/** 局部更新 patch（缺省字段不连带；description/tagsJson 显式 null 即清空
 *  ——service 的 Prisma undefined 语义=不动该列；credentialRef 显式 null
 *  解除凭据关联，字符串挂新引用——引用是当前行属性不进版本快照） */
export class CasePatchDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  baseUrl?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  stepsJson?: string;

  @IsOptional()
  @IsString()
  tagsJson?: string | null;

  @IsOptional()
  @IsString()
  configJson?: string | null;

  @IsOptional()
  @IsString()
  credentialRef?: string | null;
}

/** 更新入参（乐观锁）：expectedVersion 为写者所持现值版本——不匹配 409
 *  （body 恰 {success:false, version, lastModifiedBy}，R63/R71） */
export class CaseUpdateDto {
  @ApiProperty({ description: '中心用例 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: '期望版本（乐观锁）' })
  @IsInt()
  @Min(1)
  expectedVersion: number;

  @ApiProperty({ description: '局部更新载荷' })
  @ValidateNested()
  @Type(() => CasePatchDto)
  patch: CasePatchDto;
}

/** 删除入参（R65 权限在 service 判 actor.role：member 仅删自己创建的） */
export class CaseDeleteDto {
  @ApiProperty({ description: '中心用例 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  id: string;
}

/** 回滚入参（R66/R71）：目标版快照内容为新 version 追加，乐观锁同 update */
export class CaseRollbackDto {
  @ApiProperty({ description: '中心用例 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  caseId: string;

  @ApiProperty({ description: '目标版本号（历史只增，取既有快照）' })
  @IsInt()
  @Min(1)
  targetVersion: number;

  @ApiProperty({ description: '期望版本（乐观锁，竞态败者 409）' })
  @IsInt()
  @Min(1)
  expectedVersion: number;
}

/** 软租约三端点公共入参（R63 非排他：仅提示不阻断，乐观锁才是一致性防线） */
export class CaseLeaseDto {
  @ApiProperty({ description: '中心用例 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  caseId: string;
}

/** GET get 入参（casePull 的 server 面——query 驱动） */
export class CaseGetDto {
  @ApiProperty({ description: '中心用例 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  id: string;
}

/** GET versions 入参（版本历史只读面） */
export class CaseVersionsDto {
  @ApiProperty({ description: '中心用例 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  caseId: string;
}

/**
 * 中心共享用例库通道控制器（uitest 四期二线 spec 2026-11-28，Task 2）。
 * 鉴权分层照一线 R54 通道层惯例：@Public() 豁免 JWT（团队面凭静态 token
 * + 成员 AK 双凭证），全端点 @TeamFace()（任意成员可入——R65 权限只有
 * delete 一处，且判定在 service 按 actor.role，无 owner 门禁端点）；
 * 403/409/404 经 TeamStatusFilter 直出真实状态码（类级绑定）：
 * - 409=乐观锁败者（VersionConflictError 翻译成携 {version, lastModifiedBy}
 *   载荷的 ConflictException——body 恰三键，控制端提示刷新重试）；
 * - 403=delete 越权（CentralCaseForbiddenError → ForbiddenException）与
 *   守卫 role 门（本控制器无 owner 端点，403 面即 delete 越权）；
 * - 404 仅 get/versions（pull/sync 消费面按 HTTP 404 判「中心已删」，
 *   preflight 裁定）；其余写面不存在照 team 先例走统一包装（code 4040）。
 * 审计：casePublish/caseCreate/caseUpdate/caseDelete/caseRollback 由
 * service 内部落行（T1 口径），casePull 由本控制器 get 端点补记（detail
 * 携 caseId）——六 action 恰好覆盖（R57）。
 */
@ApiTags('团队-中心用例库')
@Public()
@UseFilters(TeamStatusFilter)
@Controller('case-library')
export class CaseLibraryController {
  constructor(
    private readonly centralCases: CentralCaseService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /**
   * 发布到团队（R61 本地发布流）：桌面编排通道在主进程完成拒发前置
   * （登录态用例/空 baseUrl）后调用——通道面不再重复前置；审计走
   * createCase 缺省动作 casePublish。
   */
  @Post('publish')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '发布本地用例到团队（建 v1，casePublish 审计）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      version: { type: 'number', enum: [1] },
    },
    required: ['id', 'version'],
  })
  async publish(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseUpsertDto,
  ): Promise<{ id: string; version: number }> {
    return this.centralCases.createCase(dto, this.actorOf(actor));
  }

  /** 团队区新建草稿：同 createCase 壳，审计显式走 caseCreate（可区分）。 */
  @Post('create')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '团队区新建草稿用例（建 v1，caseCreate 审计）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      version: { type: 'number', enum: [1] },
    },
    required: ['id', 'version'],
  })
  async create(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseUpsertDto,
  ): Promise<{ id: string; version: number }> {
    return this.centralCases.createCase(dto, this.actorOf(actor), 'caseCreate');
  }

  /** 列表（lastModifiedAt 倒序；不含 stepsJson——列表面瘦身）。 */
  @Get('list')
  @TeamFace()
  @ApiOperation({ summary: '中心用例列表（倒序，不含 stepsJson）' })
  @ApiWrappedOk({
    type: 'array',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        name: { type: 'string' },
        baseUrl: { type: 'string' },
        description: { type: 'string', nullable: true },
        tagsJson: { type: 'string', nullable: true },
        version: { type: 'number' },
        createdBy: { type: 'string' },
        lastModifiedBy: { type: 'string' },
        lastModifiedAt: { type: 'string', format: 'date-time' },
        editing: {
          type: 'object',
          nullable: true,
          properties: {
            displayName: { type: 'string' },
            since: { type: 'string', format: 'date-time' },
          },
        },
        credential: {
          type: 'object',
          nullable: true,
          description: '团队凭据元数据（无关联/悬空 null——R83 对齐链）',
          properties: {
            ref: { type: 'string', format: 'uuid' },
            version: { type: 'number' },
            lastRefreshedAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  })
  async list(): Promise<CentralCaseSummary[]> {
    return this.centralCases.listCases();
  }

  /**
   * 详情全量（含 stepsJson）——casePull 的 server 面（不另设 pull 端点，
   * preflight 裁定）。casePull 审计在此补记（service 读面无 actor 上下文，
   * detail 携 caseId）；await 落行（确定性）——读面审计失败宁回错误信封
   * 也不静默（R49 append-only 链完整优先，inviteCreate 同先例）。
   */
  @Get('get')
  @TeamFace()
  @ApiOperation({ summary: '中心用例详情（含 stepsJson，casePull 审计）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string' },
      baseUrl: { type: 'string' },
      description: { type: 'string', nullable: true },
      tagsJson: { type: 'string', nullable: true },
      version: { type: 'number' },
      stepsJson: { type: 'string' },
      configJson: {
        type: 'string',
        nullable: true,
        description: '用例级配置 JSON 文本（EN1 工程版批 1，null=全缺省）',
      },
      createdBy: { type: 'string' },
      lastModifiedBy: { type: 'string' },
      lastModifiedAt: { type: 'string', format: 'date-time' },
      editing: {
        type: 'object',
        nullable: true,
        properties: {
          displayName: { type: 'string' },
          since: { type: 'string', format: 'date-time' },
        },
      },
      credential: {
        type: 'object',
        nullable: true,
        description: '团队凭据元数据（无关联/悬空 null——R83 对齐链）',
        properties: {
          ref: { type: 'string', format: 'uuid' },
          version: { type: 'number' },
          lastRefreshedAt: { type: 'string', format: 'date-time' },
        },
      },
    },
    required: ['id', 'name', 'baseUrl', 'version', 'stepsJson'],
  })
  async get(
    @MemberAuth() actor: MemberContext,
    @Query() dto: CaseGetDto,
  ): Promise<
    CentralCaseSummary & { stepsJson: string; configJson: string | null }
  > {
    try {
      const full = await this.centralCases.getCase(dto.id);
      await this.teamMembers.logAction(
        actor.memberId,
        'casePull',
        `caseId=${dto.id}`,
      );
      return full;
    } catch (e) {
      this.rethrowNotFound(e);
    }
  }

  /** 更新（乐观锁）：败者 409（载荷三键）归因刷新重试。 */
  @Post('update')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '更新中心用例（乐观锁，败者 409 恰三键 body）' })
  @ApiWrappedOk({
    type: 'object',
    properties: { version: { type: 'number' } },
    required: ['version'],
  })
  async update(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseUpdateDto,
  ): Promise<{ version: number }> {
    try {
      return await this.centralCases.updateCase(
        dto.id,
        dto.expectedVersion,
        dto.patch,
        this.actorOf(actor),
      );
    } catch (e) {
      this.rethrowDomainError(e);
    }
  }

  /** 删除（R65：member 仅删自己创建的，owner 任意——判定在 service）。 */
  @Post('delete')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '删除中心用例（R65 权限，越权 403）' })
  @ApiWrappedOk()
  async delete(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseDeleteDto,
  ): Promise<void> {
    try {
      await this.centralCases.deleteCase(dto.id, this.actorOf(actor));
    } catch (e) {
      this.rethrowDomainError(e);
    }
  }

  /** 版本历史（倒序 append-only 快照链只读面）。 */
  @Get('versions')
  @TeamFace()
  @ApiOperation({ summary: '版本历史（倒序，不含 stepsJson）' })
  @ApiWrappedOk({
    type: 'array',
    items: {
      type: 'object',
      properties: {
        version: { type: 'number' },
        name: { type: 'string' },
        baseUrl: { type: 'string' },
        modifiedBy: { type: 'string' },
        modifiedAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  async versions(@Query() dto: CaseVersionsDto): Promise<
    Array<{
      version: number;
      name: string;
      baseUrl: string;
      modifiedBy: string;
      modifiedAt: Date;
    }>
  > {
    try {
      return await this.centralCases.versionList(dto.caseId);
    } catch (e) {
      this.rethrowNotFound(e);
    }
  }

  /** 回滚（R66/R71）：目标版快照为新 version 追加，竞态败者 409 同 update。 */
  @Post('rollback')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '回滚到目标版本（乐观锁，竞态败者 409）' })
  @ApiWrappedOk({
    type: 'object',
    properties: { version: { type: 'number' } },
    required: ['version'],
  })
  async rollback(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseRollbackDto,
  ): Promise<{ version: number }> {
    try {
      return await this.centralCases.rollbackCase(
        dto.caseId,
        dto.targetVersion,
        dto.expectedVersion,
        this.actorOf(actor),
      );
    } catch (e) {
      this.rethrowDomainError(e);
    }
  }

  /** 取软锁（R63 非排他）：他人有效租约在场→不抢占仅返回 occupant。 */
  @Post('lease')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '取软锁（非排他，他人持有时返 occupant）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      occupant: {
        type: 'object',
        nullable: true,
        properties: {
          displayName: { type: 'string' },
          since: { type: 'string', format: 'date-time' },
        },
      },
    },
    required: ['occupant'],
  })
  async lease(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseLeaseDto,
  ): Promise<{ occupant: { displayName: string; since: Date } | null }> {
    return this.centralCases.acquireLease(dto.caseId, this.actorOf(actor));
  }

  /** 心跳续租（仅本人有效租约在场时续期——静默无操作语义）。 */
  @Post('lease/heartbeat')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '软锁心跳续期（仅本人有效租约续期）' })
  @ApiWrappedOk()
  async leaseHeartbeat(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseLeaseDto,
  ): Promise<void> {
    return this.centralCases.heartbeatLease(dto.caseId, this.actorOf(actor));
  }

  /** 释放租约（仅清本人租约——他人/不在场静默无操作）。 */
  @Post('lease/release')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '释放软锁（仅清本人租约）' })
  @ApiWrappedOk()
  async leaseRelease(
    @MemberAuth() actor: MemberContext,
    @Body() dto: CaseLeaseDto,
  ): Promise<void> {
    return this.centralCases.releaseLease(dto.caseId, this.actorOf(actor));
  }

  /** 操作者身份（MemberContext → MemberActor：displayName 不进 service 面） */
  private actorOf(ctx: MemberContext): MemberActor {
    return { memberId: ctx.memberId, role: ctx.role };
  }

  /** 读面不存在翻译（get/versions 专用——pull/sync 消费按 HTTP 404 判
   *  「中心已删」，preflight 裁定；其余错误原样上抛落全局兜底）。 */
  private rethrowNotFound(e: unknown): never {
    if (
      e instanceof BusinessException &&
      e.getCode() === (ErrorCodeEnum.NOT_FOUND as string)
    ) {
      throw new NotFoundException(e.message);
    }
    throw e;
  }

  /** 写面域错误翻译（update/rollback/delete 共用）：乐观锁败者→载荷型
   *  ConflictException（filter 直出恰三键 409）、delete 越权→403；
   *  未知/业务错（含写面 NOT_FOUND=统一包装 code 4040）原样上抛。 */
  private rethrowDomainError(e: unknown): never {
    if (e instanceof VersionConflictError) {
      throw new ConflictException({
        version: e.currentVersion,
        lastModifiedBy: e.lastModifiedBy,
      });
    }
    if (e instanceof CentralCaseForbiddenError) {
      throw new ForbiddenException(e.message);
    }
    throw e;
  }
}
