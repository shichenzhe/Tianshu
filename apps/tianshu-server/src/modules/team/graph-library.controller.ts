import {
  BadRequestException,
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
import {
  ApiExtraModels,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type {
  GraphLibraryDetail,
  GraphLibraryEntry,
  GraphLibraryPublishResult,
  GraphLibraryPullResult,
  GraphLibraryVersionDetail,
  GraphLibraryVersionRow,
} from '@tianshu/protocol';
import { MemberAuth } from 'src/commons/auth/decorator/member-auth.decorator';
import { Public } from 'src/commons/auth/decorator/public.decorator';
import { TeamFace } from 'src/commons/auth/decorator/team-face.decorator';
import type { MemberContext } from 'src/commons/auth/guard/member.guard';
import { ApiWrappedOk } from 'src/commons/swagger/wrapped-response';
import { VersionConflictError, type MemberActor } from './central-case.service';
import {
  GraphClosureCycleError,
  GraphInUseError,
  GraphLibraryForbiddenError,
  GraphLibraryNotFoundError,
  GraphLibraryService,
  GraphNameTakenError,
  GraphRefsInvalidError,
} from './graph-library.service';
import { GraphLibraryPullService } from './graph-library-pull.service';
import { TeamMemberService } from './team-member.service';
import { TeamStatusFilter } from './team-status.filter';

/** 入参长度上限（终审修复 A7）：短字符串（名字 / clientKey / nodeId / id
 *  等）与 graph-save 的 name 同口径 255；描述 2000；graphJson 200 万字符
 *  （真正的硬顶是 Fastify bodyLimit 16 MiB——逐字段上限是纵深防御）；数组
 *  （发布批 / 引用边）200 项 */
const SHORT_TEXT_MAX = 255;
const DESCRIPTION_MAX = 2000;
const GRAPH_JSON_MAX = 2_000_000;
const ARRAY_MAX = 200;

/** 发布载荷的引用边（协议 GraphLibraryPublishRef 同形）：clientKey 与
 *  refCentralId 恰其一——批内新建的用 clientKey，已在中心的用 refCentralId
 *  （设计 §6.2.4；「恰其一」在 service 判，不合法是 400） */
export class GraphPublishRefDto {
  @ApiProperty({ description: '本图内引用节点（subflow / iterate）的节点 id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  nodeId: string;

  @ApiProperty({ description: '被引用工作流名（展示用冗余，随边落库）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  refName: string;

  @ApiPropertyOptional({
    description: '本批内新建条目的 clientKey（与 refCentralId 恰其一）',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_TEXT_MAX)
  clientKey?: string;

  @ApiPropertyOptional({
    description: '已在中心的条目 id（与 clientKey 恰其一）',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_TEXT_MAX)
  refCentralId?: string;
}

/** 发布批内单项（协议 GraphLibraryPublishEntry 同形） */
export class GraphPublishEntryDto {
  @ApiProperty({
    description: '发布方本地工作流 id 的字符串形式（回包按它对号；批内唯一）',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  clientKey: string;

  @ApiProperty({
    description: '工作流名（非空；不与中心既有条目同名，设计 §6.3）',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  name: string;

  @ApiPropertyOptional({
    description: '描述（可缺省/null）',
    type: String,
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  description?: string | null;

  @ApiProperty({ description: '图定义 JSON 文本（非空）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(GRAPH_JSON_MAX)
  graphJson: string;

  @ApiProperty({
    description: '引用边（可为空数组）',
    type: [GraphPublishRefDto],
  })
  @IsArray()
  @ArrayMaxSize(ARRAY_MAX)
  @ValidateNested({ each: true })
  @Type(() => GraphPublishRefDto)
  refs: GraphPublishRefDto[];
}

/** publish 入参：整批一个事务（全成或全不成，裁定 P-15） */
export class GraphPublishDto {
  @ApiProperty({
    description: '发布批（至少一条）',
    type: [GraphPublishEntryDto],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ARRAY_MAX)
  @ValidateNested({ each: true })
  @Type(() => GraphPublishEntryDto)
  entries: GraphPublishEntryDto[];
}

/** 同步载荷的引用边（协议 GraphLibraryStoredRef 同形——同步只认已在中心的目标） */
export class GraphSyncRefDto {
  @ApiProperty({ description: '本图内引用节点的节点 id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  nodeId: string;

  @ApiProperty({ description: '被引用的中心条目 id（必须已在中心）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  refCentralId: string;

  @ApiProperty({ description: '被引用工作流名（展示用冗余）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  refName: string;
}

/** sync 入参：baseVersion 为镜像所持中心版本（乐观锁；force 越过比对） */
export class GraphSyncDto {
  @ApiProperty({ description: '中心条目 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  centralId: string;

  @ApiProperty({ description: '镜像所持的中心版本（乐观锁基准）' })
  @IsInt()
  @Min(1)
  baseVersion: number;

  @ApiProperty({ description: '工作流名（非空）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  name: string;

  @ApiPropertyOptional({
    description: '描述（可缺省/null）',
    type: String,
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  description?: string | null;

  @ApiProperty({ description: '图定义 JSON 文本（非空）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(GRAPH_JSON_MAX)
  graphJson: string;

  @ApiProperty({ description: '引用边（可为空数组）', type: [GraphSyncRefDto] })
  @IsArray()
  @ArrayMaxSize(ARRAY_MAX)
  @ValidateNested({ each: true })
  @Type(() => GraphSyncRefDto)
  refs: GraphSyncRefDto[];

  @ApiPropertyOptional({
    description: '强制覆盖：跳过 baseVersion 比对（二次确认后，设计 §7.3）',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

/** delete 入参（权限在 service 判 actor.role：member 仅删自己创建的） */
export class GraphDeleteDto {
  @ApiProperty({ description: '中心条目 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  id: string;
}

/** rollback 入参：目标版快照内容为新 version 追加，乐观锁同 sync */
export class GraphRollbackDto {
  @ApiProperty({ description: '中心条目 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  graphId: string;

  @ApiProperty({ description: '目标版本号（历史只增，取既有快照）' })
  @IsInt()
  @Min(1)
  targetVersion: number;

  @ApiProperty({ description: '期望版本（乐观锁，竞态败者 409）' })
  @IsInt()
  @Min(1)
  expectedVersion: number;
}

/** pull 入参（2026-12-30 移动端接入批）：无头端拉取编排——confirmOverwrite
 *  只在确认覆盖本机镜像未同步改动后给（桌面 P-62 同语义） */
export class GraphPullDto {
  @ApiProperty({ description: '中心条目 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  centralId: string;

  @ApiPropertyOptional({
    description: '覆盖闸：闭包成员的本机镜像有未同步改动时，带了 true 才覆盖',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  confirmOverwrite?: boolean;
}

/** GET get 入参 */
export class GraphGetDto {
  @ApiProperty({ description: '中心条目 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  id: string;
}

/** GET versions 入参 */
export class GraphVersionsDto {
  @ApiProperty({ description: '中心条目 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  graphId: string;
}

/** GET version-get 入参 */
export class GraphVersionGetDto {
  @ApiProperty({ description: '中心条目 id（uuid）' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SHORT_TEXT_MAX)
  graphId: string;

  @ApiProperty({ description: '版本号' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version: number;
}

/** 列表行 / 详情共用的 OpenAPI 字段面（协议 GraphLibraryEntry：不含 graphJson） */
const ENTRY_PROPERTIES = {
  id: { type: 'string', format: 'uuid' },
  name: { type: 'string' },
  description: { type: 'string', nullable: true },
  tagsJson: { type: 'string', nullable: true },
  refsJson: {
    type: 'string',
    description: '引用边 JSON 文本 [{nodeId, refCentralId, refName}]',
  },
  version: { type: 'number' },
  createdBy: { type: 'string' },
  lastModifiedBy: { type: 'string' },
  lastModifiedAt: { type: 'string', format: 'date-time' },
};

/**
 * 中心工作流库通道控制器（工作流团队共享 spec 2026-12-28，Task 3）。鉴权
 * 分层照 caseLibrary 通道层惯例：@Public() 豁免 JWT（团队面凭静态 token +
 * 成员 AK 双凭证），全端点 @TeamFace()（任意成员可入——权限只有 delete 一处，
 * 判定在 service 按 actor.role）；403/404/409/400 经 TeamStatusFilter 直出
 * 真实状态码（类级绑定）：
 * - 404=条目 / 目标版本 / 引用目标不存在（信封 message 恰 GRAPH_LIB_NOT_FOUND
 *   ——桌面 sync / 拉取更新按 HTTP 404 判「中心已删」走 detach，设计 §7.4；
 *   与 caseLibrary 不同：本族**写面不存在同样 404**，sync 的 detach 依赖它）；
 * - 409=乐观锁败者（VersionConflictError → 载荷型 ConflictException，body 恰
 *   {success:false, version, lastModifiedBy} 三键）/ 同名（GRAPH_LIB_NAME_TAKEN，
 *   普通信封）/ 被引用拒删（GRAPH_LIB_IN_USE，普通信封）/ 自引用边
 *   （GRAPH_LIB_CLOSURE_CYCLE，普通信封——桌面先拦环，这里是纵深防御）——
 *   明细不随信封走（裁定 P-27），桌面从 list 的 refsJson 自行推导显示用的
 *   名字；
 * - 403=delete 越权（member 既非创建者亦非 owner）；
 * - 400=引用边形状不合法（客户端 bug 路径——闭包解析在桌面主进程）。
 * 无 publish 直通（发布必经桌面主进程编排口，设计 §5.2）。审计：publish /
 * sync / delete / rollback 由 service 落行，中心内容读取面（get / pull 落地）
 * 的 graphPull 审计分别由各端点补记。2026-12-30 移动端接入批增 pull 端点
 * （无头端拉取编排，GraphLibraryPullService——桌面拉取仍是主进程本地编排，
 * 两边编排宿主不同、纯函数单份在 @tianshu/core/dist/graph-team-library）。
 */
@ApiTags('团队-中心工作流库')
@Public()
@ApiExtraModels(GraphPublishEntryDto, GraphPublishRefDto, GraphSyncRefDto)
@UseFilters(TeamStatusFilter)
@Controller('graph-library')
export class GraphLibraryController {
  constructor(
    private readonly graphs: GraphLibraryService,
    private readonly pulls: GraphLibraryPullService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 列表（lastModifiedAt 倒序；不含 graphJson——列表面瘦身）。 */
  @Get('list')
  @TeamFace()
  @ApiOperation({ summary: '中心工作流列表（倒序，不含 graphJson）' })
  @ApiWrappedOk({
    type: 'array',
    items: { type: 'object', properties: ENTRY_PROPERTIES },
  })
  async list(): Promise<GraphLibraryEntry[]> {
    return this.graphs.list();
  }

  /**
   * 无头端拉取编排（2026-12-30 移动端接入批）：闭包 DFS 读自家 CentralGraph
   * 表 → 坏边体检 → 整组 validateGraph → 镜像预检（needOverwriteConfirm，
   * P-62）→ 后序落地（引用重写 + 建行/就地更新 + 镜像三列裸 UPDATE）→ 重绑
   * 清单。可预期结局一律 200 成功信封按 outcome 分臂（协议
   * GraphLibraryPullResult——桌面编排口「可预期结局是返回值」的线上形态，
   * R-M2）；意外失败才抛。审计 graphPull 对 landed 拉取 await 落行（与 get
   * 端点确定性口径一致）。
   */
  @Post('pull')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '无头端拉取编排（闭包落地自家图库；outcome 判别联合回包）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      outcome: {
        type: 'string',
        enum: [
          'pulled',
          'needOverwriteConfirm',
          'detached',
          'localChanged',
          'blocked',
        ],
      },
    },
    required: ['outcome'],
  })
  async pull(
    @MemberAuth() actor: MemberContext,
    @Body() dto: GraphPullDto,
  ): Promise<GraphLibraryPullResult> {
    try {
      const result = await this.pulls.pull(
        dto.centralId,
        dto.confirmOverwrite === true,
      );
      if (result.outcome === 'pulled') {
        await this.teamMembers.logAction(
          actor.memberId,
          'graphPull',
          `graphId=${dto.centralId} (pulled=${result.pulled.length})`,
        );
      }
      return result;
    } catch (e) {
      this.rethrow(e);
    }
  }

  /**
   * 详情全量（含 graphJson）——拉取的 server 面。graphPull 审计在此补记
   * （service 读面无 actor 上下文，detail 携 graphId）；await 落行（确定性）。
   */
  @Get('get')
  @TeamFace()
  @ApiOperation({ summary: '中心条目详情（含 graphJson，graphPull 审计）' })
  @ApiWrappedOk({
    type: 'object',
    properties: { ...ENTRY_PROPERTIES, graphJson: { type: 'string' } },
    required: ['id', 'name', 'version', 'graphJson'],
  })
  async get(
    @MemberAuth() actor: MemberContext,
    @Query() dto: GraphGetDto,
  ): Promise<GraphLibraryDetail> {
    try {
      const full = await this.graphs.get(dto.id);
      await this.teamMembers.logAction(
        actor.memberId,
        'graphPull',
        `graphId=${dto.id}`,
      );
      return full;
    } catch (e) {
      this.rethrow(e);
    }
  }

  /** 级联发布：闭包解析与密钥检测在桌面主进程；回 {items:[{clientKey,
   *  centralId, version:1}]}（按批序）。同名 / 引用目标缺失整批不写。 */
  @Post('publish')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '级联发布（整批一个事务，refs 的 clientKey→uuid 换算）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            clientKey: { type: 'string' },
            centralId: { type: 'string', format: 'uuid' },
            version: { type: 'number', enum: [1] },
          },
          required: ['clientKey', 'centralId', 'version'],
        },
      },
    },
    required: ['items'],
  })
  async publish(
    @MemberAuth() actor: MemberContext,
    @Body() dto: GraphPublishDto,
  ): Promise<GraphLibraryPublishResult> {
    try {
      return await this.graphs.publish(dto, this.actorOf(actor));
    } catch (e) {
      this.rethrow(e);
    }
  }

  /** 同步（乐观锁）：败者 409（载荷三键）归因刷新重试；force 越过比对。 */
  @Post('sync')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '镜像改动同步回中心（乐观锁，败者 409 恰三键 body）',
  })
  @ApiWrappedOk({
    type: 'object',
    properties: { version: { type: 'number' } },
    required: ['version'],
  })
  async sync(
    @MemberAuth() actor: MemberContext,
    @Body() dto: GraphSyncDto,
  ): Promise<{ version: number }> {
    try {
      return await this.graphs.sync(dto, this.actorOf(actor));
    } catch (e) {
      this.rethrow(e);
    }
  }

  /** 删除（创建者或 owner——判定在 service）；被引用拒删 409。 */
  @Post('delete')
  @TeamFace()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '删除中心条目（级联删版本行，越权 403，被引用 409）',
  })
  @ApiWrappedOk()
  async delete(
    @MemberAuth() actor: MemberContext,
    @Body() dto: GraphDeleteDto,
  ): Promise<void> {
    try {
      await this.graphs.deleteGraph(dto.id, this.actorOf(actor));
    } catch (e) {
      this.rethrow(e);
    }
  }

  /** 版本历史（倒序 append-only 快照链只读面，不含 graphJson）。 */
  @Get('versions')
  @TeamFace()
  @ApiOperation({ summary: '中心版本链（倒序，不含 graphJson）' })
  @ApiWrappedOk({
    type: 'array',
    items: {
      type: 'object',
      properties: {
        version: { type: 'number' },
        name: { type: 'string' },
        modifiedBy: { type: 'string' },
        modifiedAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  async versions(
    @Query() dto: GraphVersionsDto,
  ): Promise<GraphLibraryVersionRow[]> {
    try {
      return await this.graphs.versions(dto.graphId);
    } catch (e) {
      this.rethrow(e);
    }
  }

  /** 单版快照详情（回滚预览 / 两版对照的读取面）。 */
  @Get('version-get')
  @TeamFace()
  @ApiOperation({ summary: '中心单版快照详情（含 graphJson / refsJson）' })
  @ApiWrappedOk({
    type: 'object',
    properties: {
      version: { type: 'number' },
      name: { type: 'string' },
      description: { type: 'string', nullable: true },
      graphJson: { type: 'string' },
      refsJson: { type: 'string' },
      modifiedBy: { type: 'string' },
      modifiedAt: { type: 'string', format: 'date-time' },
    },
  })
  async versionGet(
    @Query() dto: GraphVersionGetDto,
  ): Promise<GraphLibraryVersionDetail> {
    try {
      return await this.graphs.versionGet(dto.graphId, dto.version);
    } catch (e) {
      this.rethrow(e);
    }
  }

  /** 回滚：目标版快照为新 version 追加，竞态败者 409 同 sync。 */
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
    @Body() dto: GraphRollbackDto,
  ): Promise<{ version: number }> {
    try {
      return await this.graphs.rollback(
        dto.graphId,
        dto.targetVersion,
        dto.expectedVersion,
        this.actorOf(actor),
      );
    } catch (e) {
      this.rethrow(e);
    }
  }

  /** 操作者身份（MemberContext → MemberActor：displayName 不进 service 面） */
  private actorOf(ctx: MemberContext): MemberActor {
    return { memberId: ctx.memberId, role: ctx.role };
  }

  /** 域错误翻译（全端点共用）：不存在→404（message 恰错误码）、乐观锁败者
   *  →载荷型 ConflictException（filter 直出恰三键 409）、同名 / 被引用 / 自
   *  引用边→409 普通信封（message 恰错误码）、删除越权→403、坏引用边→400；
   *  未知错误原样上抛落全局兜底。Graph*Error 的 message 即线上错误码，直接作
   *  HttpException 文案。 */
  private rethrow(e: unknown): never {
    if (e instanceof GraphLibraryNotFoundError) {
      throw new NotFoundException(e.message);
    }
    if (e instanceof VersionConflictError) {
      throw new ConflictException({
        version: e.currentVersion,
        lastModifiedBy: e.lastModifiedBy,
      });
    }
    if (
      e instanceof GraphNameTakenError ||
      e instanceof GraphInUseError ||
      e instanceof GraphClosureCycleError
    ) {
      throw new ConflictException(e.message);
    }
    if (e instanceof GraphLibraryForbiddenError) {
      throw new ForbiddenException(e.message);
    }
    if (e instanceof GraphRefsInvalidError) {
      throw new BadRequestException(e.message);
    }
    throw e;
  }
}
