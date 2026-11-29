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
import { IsInt, IsNotEmpty, IsString, Min } from 'class-validator';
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
  CentralCaseForbiddenError,
  type MemberActor,
} from './central-case.service';
import { VaultService, type VaultSummary } from './vault.service';

/** GET get 入参（blob 面服务端点——query 驱动；desktop 仅主进程编排
 *  transport 直调消费，R77/R82） */
export class VaultGetDto {
  @ApiProperty({ description: '团队凭据 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  id: string;
}

/** 上传入参（blob 面服务端点——desktop 编排 vaultUploadFromLocal 的远端
 *  侧；渲染层不直接携带明文调用本通道，R77） */
export class VaultUploadDto {
  @ApiProperty({ description: '凭据名（团队内唯一含软删行——撞名即追版）' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    description: '登录态 blob 明文（enc:v1 密封落库；明文不入日志/审计）',
  })
  @IsString()
  @IsNotEmpty()
  plaintext: string;
}

/** 回滚入参（R80：以目标版密文为新版追加；软删行拒——引导先 restore） */
export class VaultRollbackDto {
  @ApiProperty({ description: '团队凭据 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: '目标版本号（被截/不存在 → 404）' })
  @IsInt()
  @Min(1)
  targetVersion: number;
}

/** 软删/恢复公共入参（R75：软删=创建者或 owner；恢复=任意 member） */
export class VaultIdDto {
  @ApiProperty({ description: '团队凭据 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  id: string;
}

/** 改名入参（权限同软删；撞名 → 409——唯一含软删行，R84） */
export class VaultRenameDto {
  @ApiProperty({ description: '团队凭据 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: '新凭据名（非空）' })
  @IsString()
  @IsNotEmpty()
  name: string;
}

/**
 * 团队凭据 vault 通道控制器（四期四线 spec 2026-11-29，Task 2）。鉴权
 * 分层照二线 case-library 通道惯例：@Public() 豁免 JWT（团队面凭静态
 * token + 成员 AK 双凭证），全端点 @TeamFace()（R75 权限只有软删/改名
 * 两处，判定在 service 按 actor，无 owner 门禁端点）；403/409/404 经
 * TeamStatusFilter 直出真实状态码（类级绑定）：
 * - 404 仅 get/rollback（R80 软删行 vaultGet 拒读 + 目标版不存在/被截/
 *   软删行拒回滚——desktop 对齐链按 HTTP 404 判「凭据已删/已截」走「跳过
 *   保留」分支，R83；case-library get 404 同构先例）；其余写面不存在照
 *   team 先例走统一包装（code 4040）；
 * - 403=软删/改名越权（CentralCaseForbiddenError → ForbiddenException，
 *   R75 创建者或 owner）；
 * - 409=rename 撞名（唯一含软删行，R84）。
 * VaultKeyMismatchError（换钥/密文损坏）原样上抛落全局兜底信封——HTTP
 * 200 + code 5000（500 语义）+ message 明示「团队密钥不匹配，凭据需重
 * 录」，机器可判非静默换钥（desktop 据此引导重录）。
 *
 * blob 明文面（R77/R81）：upload/get 为服务端点存在但 desktop **不注册
 * 渲染层通道**——仅主进程编排 transport 直调；明文只在内存流转，本控制
 * 器不落日志（request-logger 对 plaintext 键打码）、不落审计（detail 只
 * 记 id+version）、错误响应不回显。
 *
 * 审计：vaultUpload/vaultRollback/vaultDelete/vaultRestore/vaultRename 由
 * service 内部落行（T1 口径），vaultPull 由本控制器 get 端点补记（detail
 * 携 id+version）——六 action 恰好覆盖（R57 白名单）。
 */
@ApiTags('团队-凭据 vault')
@Public()
@UseFilters(TeamStatusFilter)
@Controller('vault')
export class VaultController {
  constructor(
    private readonly vault: VaultService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 凭据列表（R82 纯元数据面——含软删行与版本链，无 blob）。 */
  @Get('list')
  @TeamFace()
  @ApiOperation({ summary: '团队凭据列表（元数据面，含软删行/版本链/stale）' })
  @ApiWrappedOk({
    type: 'array',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        name: { type: 'string' },
        version: { type: 'number' },
        createdBy: { type: 'string' },
        lastModifiedBy: { type: 'string' },
        lastModifiedAt: { type: 'string', format: 'date-time' },
        lastRefreshedAt: { type: 'string', format: 'date-time' },
        deletedAt: { type: 'string', format: 'date-time', nullable: true },
        versions: { type: 'array', items: { type: 'object' } },
        stale: { type: 'boolean' },
        byteSize: { type: 'number' },
      },
    },
  })
  async list(): Promise<VaultSummary[]> {
    return this.vault.list();
  }

  /**
   * 当前版解封读（blob 面服务端点——desktop 仅主进程编排直调，不注册渲染
   * 层通道，R77/R82）。vaultPull 审计在此补记（service 读面无 actor 上下
   * 文，detail 携 id+version）；await 落行（确定性）——读面审计失败宁回
   * 错误信封也不静默（casePull 同先例）。软删行/未知 id → 404（对齐链
   * 跳过保留分支锚点，R80/R83）。
   */
  @Get('get')
  @TeamFace()
  @ApiOperation({
    summary: '团队凭据当前版解封（blob 面——仅编排直调，vaultPull 审计）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      plaintext: { type: 'string', description: '登录态明文（日志面打码）' },
      version: { type: 'number' },
      lastRefreshedAt: { type: 'string', format: 'date-time' },
    },
    required: ['plaintext', 'version', 'lastRefreshedAt'],
  })
  async get(
    @MemberAuth() actor: MemberContext,
    @Query() dto: VaultGetDto,
  ): Promise<{ plaintext: string; version: number; lastRefreshedAt: Date }> {
    try {
      const full = await this.vault.get(dto.id);
      await this.teamMembers.logAction(
        actor.memberId,
        'vaultPull',
        `credentialId=${dto.id};version=${full.version}`,
      );
      return full;
    } catch (e) {
      this.rethrowNotFound(e);
    }
  }

  /**
   * 上传（blob 面服务端点——desktop 编排 vaultUploadFromLocal 的远端侧，
   * R77/R82）：按名 upsert 三分支（新建 v1/活跃追版/软删同名隐式恢复
   * restored=true，R84）在 service 同事务完成 + vaultUpload 审计（隐式
   * 恢复补 vaultRestore 双行）。任意 member 可上传（R75 贡献模式）。
   */
  @Post('upload')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '上传凭据（按名 upsert，隐式恢复 restored=true）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      version: { type: 'number' },
      restored: { type: 'boolean' },
    },
    required: ['id', 'version', 'restored'],
  })
  async upload(
    @MemberAuth() actor: MemberContext,
    @Body() dto: VaultUploadDto,
  ): Promise<{ id: string; version: number; restored: boolean }> {
    return this.vault.upload(dto, this.actorOf(actor));
  }

  /** 版本回滚（R80）：任意 member；目标版不存在/被截/软删行 → 404（引导
   *  先 restore——T1 评审裁定③）。 */
  @Post('rollback')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '回滚到目标版本（密文拷贝追加，软删行 404）' })
  @ApiWrappedOk({
    type: 'object',
    properties: { version: { type: 'number' } },
    required: ['version'],
  })
  async rollback(
    @MemberAuth() actor: MemberContext,
    @Body() dto: VaultRollbackDto,
  ): Promise<{ version: number }> {
    try {
      return await this.vault.rollback(
        dto.id,
        dto.targetVersion,
        this.actorOf(actor),
      );
    } catch (e) {
      this.rethrowNotFound(e);
    }
  }

  /** 恢复软删（undelete 语义——任意 member，R75；活跃行无操作）。 */
  @Post('restore')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '恢复软删凭据（undelete，任意 member）' })
  @ApiWrappedOk()
  async restore(
    @MemberAuth() actor: MemberContext,
    @Body() dto: VaultIdDto,
  ): Promise<void> {
    return this.vault.restore(dto.id, this.actorOf(actor));
  }

  /** 软删（R75 创建者或 owner——越权 403；幂等）。 */
  @Post('delete')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '软删凭据（创建者或 owner，越权 403）' })
  @ApiWrappedOk()
  async delete(
    @MemberAuth() actor: MemberContext,
    @Body() dto: VaultIdDto,
  ): Promise<void> {
    try {
      await this.vault.softDelete(dto.id, this.actorOf(actor));
    } catch (e) {
      this.rethrowDomainError(e);
    }
  }

  /** 改名（权限同软删——越权 403；撞名 409，R84 唯一含软删行）。 */
  @Post('rename')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '凭据改名（创建者或 owner，撞名 409）' })
  @ApiWrappedOk()
  async rename(
    @MemberAuth() actor: MemberContext,
    @Body() dto: VaultRenameDto,
  ): Promise<void> {
    try {
      await this.vault.rename(dto.id, dto.name, this.actorOf(actor));
    } catch (e) {
      this.rethrowDomainError(e);
    }
  }

  /** 操作者身份（MemberContext → MemberActor：displayName 不进 service 面） */
  private actorOf(ctx: MemberContext): MemberActor {
    return { memberId: ctx.memberId, role: ctx.role };
  }

  /** 读/回滚面不存在翻译（get/rollback 专用）：对齐链按 HTTP 404 判「凭据
   *  已删/目标版已截」走跳过保留分支（R80/R83，case-library get 同构先
   *  例）；其余错误（含 VaultKeyMismatchError 落全局信封 code 5000 + message
   *  明示密钥不匹配）原样上抛。 */
  private rethrowNotFound(e: unknown): never {
    if (
      e instanceof BusinessException &&
      e.getCode() === (ErrorCodeEnum.NOT_FOUND as string)
    ) {
      throw new NotFoundException(e.message);
    }
    throw e;
  }

  /** 写面域错误翻译（delete/rename 共用）：软删/改名越权→403（R75）、
   *  rename 撞名→409（R84）；未知/业务错（含写面 NOT_FOUND=统一包装
   *  code 4040）原样上抛落全局兜底（case-library 写面同构先例）。 */
  private rethrowDomainError(e: unknown): never {
    if (e instanceof CentralCaseForbiddenError) {
      throw new ForbiddenException(e.message);
    }
    if (
      e instanceof BusinessException &&
      e.getCode() === (ErrorCodeEnum.CONFLICT as string)
    ) {
      throw new ConflictException(e.message);
    }
    throw e;
  }
}
