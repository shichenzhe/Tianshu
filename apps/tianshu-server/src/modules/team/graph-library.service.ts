import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CentralGraph, CentralGraphVersion } from '@prisma/client';
import type {
  GraphLibraryDetail,
  GraphLibraryEntry,
  GraphLibraryPublishEntry,
  GraphLibraryPublishItem,
  GraphLibraryPublishRef,
  GraphLibraryPublishResult,
  GraphLibraryStoredRef,
  GraphLibrarySyncPayload,
  GraphLibraryVersionDetail,
  GraphLibraryVersionRow,
} from '@tianshu/protocol';
import { PrismaService } from 'src/commons/database/prisma.service';
import { VersionConflictError, type MemberActor } from './central-case.service';
import { REMOVED_MEMBER_NAME, fetchDisplayNameMap } from './member-display';
import { TeamMemberService } from './team-member.service';

/** service 入参面：协议载荷放宽 description 可缺省——通道 DTO 用 @IsOptional
 *  容缺（省缺省 / 旧端发布不带字段与 null 等价，caseLibrary configJson 同款
 *  口径）；出参仍严格是协议线上形状 */
type OptionalDescription<T> = Omit<T, 'description'> & {
  description?: string | null;
};
type PublishEntryInput = OptionalDescription<GraphLibraryPublishEntry>;
type PublishInput = { entries: PublishEntryInput[] };
type SyncInput = OptionalDescription<GraphLibrarySyncPayload>;

/** 条目 / 目标版本 / 引用目标不存在（通道层映射 404，信封 message 恰
 *  GRAPH_LIB_NOT_FOUND——桌面 sync / 拉取更新据此判「中心已删」走 detach，
 *  设计 §7.4）。message 即错误码：桌面按码比对 */
export class GraphLibraryNotFoundError extends Error {
  constructor() {
    super('GRAPH_LIB_NOT_FOUND');
    this.name = 'GraphLibraryNotFoundError';
  }
}

/** 同名（发布撞既有条目 / 批内重名 / 同步改名撞他人）→ 409
 *  GRAPH_LIB_NAME_TAKEN。明细不随信封走（裁定 P-27：TeamStatusFilter 普通分支
 *  恒 data:null）——names 只留服务端归因，桌面显示用的名字从 list 自行推导 */
export class GraphNameTakenError extends Error {
  constructor(readonly names: string[]) {
    super('GRAPH_LIB_NAME_TAKEN');
    this.name = 'GraphNameTakenError';
  }
}

/** 被引用拒删（其他条目的引用边指向它）→ 409 GRAPH_LIB_IN_USE（对齐本地
 *  GRAPH_IN_USE 先例）；referrerNames 同上不进信封 */
export class GraphInUseError extends Error {
  constructor(readonly referrerNames: string[]) {
    super('GRAPH_LIB_IN_USE');
    this.name = 'GraphInUseError';
  }
}

/** 删除越权（member 仅删自己创建的，owner 任意删；通道层映射 403）——照
 *  CentralCaseForbiddenError 先例 */
export class GraphLibraryForbiddenError extends Error {
  constructor(message = '无权删除该工作流（仅创建者本人或 owner）') {
    super(message);
    this.name = 'GraphLibraryForbiddenError';
  }
}

/** 引用边形状不合法（两者都给 / 都不给 / clientKey 不在本批 / 批内
 *  clientKey 重复）——闭包解析在桌面主进程，到这里即客户端 bug，通道层映射
 *  400 */
export class GraphRefsInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphRefsInvalidError';
  }
}

/** 自引用边（publish 的 clientKey 指回自己那条 / sync 的边指向自己）→ 409
 *  GRAPH_LIB_CLOSURE_CYCLE。桌面编排口在闭包解析时先拦环（设计 §6.1.3），
 *  这里是纵深防御——自环落库后拉取方的引用重写会把节点指回自己那张图 */
export class GraphClosureCycleError extends Error {
  constructor() {
    super('GRAPH_LIB_CLOSURE_CYCLE');
    this.name = 'GraphClosureCycleError';
  }
}

/** 写径审计动作（全部已入 TEAM_ACTIVITY_ACTIONS 白名单，P-12b） */
export type GraphAuditAction =
  'graphPublish' | 'graphSync' | 'graphDelete' | 'graphRollback';

/** 列表行读取面：主行去掉 graphJson 的投影（list 的 omit 产物；get 的整行
 *  可直接传入——结构子类型） */
type GraphListRow = Omit<CentralGraph, 'graphJson'>;

/** 版本化内容面：主行与版本快照同形的四字段（publish 建 v1 / sync 整份换 /
 *  rollback 从目标版快照还原都走这一个形状） */
interface GraphContent {
  name: string;
  description: string | null;
  graphJson: string;
  refsJson: string;
}

/** 发布批内一项（已过形状校验、已换算引用边、已预分配中心 id） */
interface PlannedEntry extends GraphContent {
  clientKey: string;
  id: string;
}

/** 乐观锁条件更新的写入面：版本化内容 + 新版本号 + 修改人与时间 */
interface BumpData extends GraphContent {
  version: number;
  lastModifiedByMemberId: string;
  lastModifiedAt: Date;
}

/** 发布计划（纯函数产物）：事务内照它落行，不做二次判断 */
interface PublishPlan {
  entries: PlannedEntry[];
  /** 批外引用目标（refCentralId 给的）——事务内验存在 */
  externalRefIds: string[];
  /** 批序中心 id 逗号串（审计 detail 用） */
  graphIds: string;
  items: GraphLibraryPublishItem[];
}

/** 引用边 → 中心边的目标：clientKey 换成本批新建条目的 uuid，refCentralId
 *  原样；两者恰给其一，否则客户端 bug 拒 400 */
function resolveRefTarget(
  ref: GraphLibraryPublishRef,
  keyToId: Map<string, string>,
): string {
  if (ref.clientKey != null && ref.refCentralId == null) {
    const target = keyToId.get(ref.clientKey);
    if (!target) {
      throw new GraphRefsInvalidError('引用边的 clientKey 不在本批条目中');
    }
    return target;
  }
  if (ref.refCentralId != null && ref.clientKey == null) {
    return ref.refCentralId;
  }
  throw new GraphRefsInvalidError(
    '引用边的 clientKey 与 refCentralId 必须恰给其一',
  );
}

/** 批内 clientKey 唯一 → 每个 clientKey 预分配中心 uuid（server 建 uuid；
 *  引用边换算要先有全批 id 映射——批内排在后面的条目也可被前面的引用） */
function assignBatchIds(entries: PublishEntryInput[]): Map<string, string> {
  const keyToId = new Map<string, string>();
  for (const entry of entries) {
    if (keyToId.has(entry.clientKey)) {
      throw new GraphRefsInvalidError('批次内 clientKey 重复');
    }
    keyToId.set(entry.clientKey, randomUUID());
  }
  return keyToId;
}

/** 批内重名拒（§6.3 同名不自动对齐——批内两条同名同样拒，先于落库） */
function rejectDuplicateNames(entries: PublishEntryInput[]): void {
  const names = entries.map((entry) => entry.name);
  const duplicated = names.filter(
    (name, index) => names.indexOf(name) !== index,
  );
  if (duplicated.length > 0) throw new GraphNameTakenError(duplicated);
}

/** 批内单项 → 计划项：引用边换算成中心边并按协议键序序列化为 refsJson；
 *  自引用边与形状不合法在此拒 */
function planEntry(
  entry: PublishEntryInput,
  keyToId: Map<string, string>,
): PlannedEntry {
  return {
    clientKey: entry.clientKey,
    id: keyToId.get(entry.clientKey) as string,
    name: entry.name,
    description: entry.description ?? null,
    graphJson: entry.graphJson,
    refsJson: JSON.stringify(
      entry.refs.map((ref) => storedRefOf(entry.clientKey, ref, keyToId)),
    ),
  };
}

/** 批内单项的一条引用边 → 中心边：自引用先拒（终审修复 A8，纵深防御——桌面
 *  闭包解析先拦环；ref 的 clientKey 指回本条即自环。refCentralId 形在
 *  publish 拿不到自己的 uuid，无需判，sync 的自指在 checkSync 另判），再
 *  clientKey → uuid / refCentralId 原样（形状不合法在此抛 400） */
function storedRefOf(
  entryKey: string,
  ref: GraphLibraryPublishRef,
  keyToId: Map<string, string>,
): GraphLibraryStoredRef {
  if (ref.clientKey === entryKey) throw new GraphClosureCycleError();
  return {
    nodeId: ref.nodeId,
    refCentralId: resolveRefTarget(ref, keyToId),
    refName: ref.refName,
  };
}

/** 批外引用目标（refCentralId 给的）——事务内验存在；调用时引用边形状已
 *  经 planEntry 全量校验，只需按 refCentralId 有无收集 */
function externalRefIdsOf(entries: PublishEntryInput[]): string[] {
  return entries.flatMap((entry) =>
    entry.refs.flatMap((ref) =>
      ref.refCentralId != null ? [ref.refCentralId] : [],
    ),
  );
}

/** 发布计划（纯函数，事务外）：批内重名 / clientKey 重复 / 引用边形状三道
 *  校验全过才出计划——任一道抛出时库里一行未动 */
function planPublish(entries: PublishEntryInput[]): PublishPlan {
  rejectDuplicateNames(entries);
  const keyToId = assignBatchIds(entries);
  const planned = entries.map((entry) => planEntry(entry, keyToId));
  return {
    entries: planned,
    externalRefIds: externalRefIdsOf(entries),
    graphIds: planned.map((entry) => entry.id).join(','),
    items: planned.map((entry) => ({
      clientKey: entry.clientKey,
      centralId: entry.id,
      version: 1,
    })),
  };
}

/** refsJson 容错解析：坏 JSON / 非数组 / 缺 refCentralId 的项一律当无引用边
 *  （读面不因一条脏数据炸掉；只有本服务写入的行才有合法形状） */
function parseRefs(refsJson: string): GraphLibraryStoredRef[] {
  try {
    const parsed: unknown = JSON.parse(refsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is GraphLibraryStoredRef =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as GraphLibraryStoredRef).refCentralId === 'string',
    );
  } catch {
    return [];
  }
}

/** refsJson 里的引用目标清单（回滚前的闭合校验面——容错解析同读面） */
function refIdsOf(refsJson: string): string[] {
  return parseRefs(refsJson).map((ref) => ref.refCentralId);
}

/** 同步载荷的 refs → refsJson：按协议键序（nodeId / refCentralId / refName）
 *  重建，不透传 DTO 实例上的多余键 */
function storedRefsJson(refs: GraphLibraryStoredRef[]): string {
  return JSON.stringify(
    refs.map((ref) => ({
      nodeId: ref.nodeId,
      refCentralId: ref.refCentralId,
      refName: ref.refName,
    })),
  );
}

/** 版本快照行 → 版本化内容面 */
function contentOf(row: GraphContent): GraphContent {
  return {
    name: row.name,
    description: row.description,
    graphJson: row.graphJson,
    refsJson: row.refsJson,
  };
}

/**
 * 中心工作流库域服务（工作流团队共享 spec 2026-12-28，Task 3 纯逻辑层——
 * 通道 / capability 归控制器与协议包；结构照 CentralCaseService）。乐观锁=
 * version 条件更新恰一行，count=0 按现值抛 VersionConflictError（displayName
 * 归因，复用 central-case 的错误类——通道层同一套翻译）；主写径（建行+快照 /
 * 升版+快照 / 删行+版本级联——删除的鉴权读与 IN_USE 读同在事务内）事务一体；
 * publish 整批一个事务（全成或全不成，裁定 P-15）；审计经
 * TeamMemberService.logAction 落活动流；displayName 经
 * member-display 批量取回（防 N+1，硬删成员回落占位名）。
 *
 * 与 CentralCaseService 的差异：无软租约（编辑发生在本地镜像，设计 §5.1）；
 * 无 credential 引用（PG 凭据不随发布）；refsJson 是引用边（拉取方按 nodeId
 * 重写本地 graphId，设计 §6.4）；回包即协议线上形状（时间为 ISO 字符串）。
 */
@Injectable()
export class GraphLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 列表（lastModifiedAt 倒序，同值按 id 倒序——同批发布的时间戳相同，
   *  次键让次序确定，裁定 P-29）：不含 graphJson（列表面瘦身——查询面
   *  omit 不取整列，图体远大于列表所需，终审修复 A5）；refsJson 原样
   *  带出——桌面据它推导引用方 / 被引用方（裁定 P-27） */
  async list(): Promise<GraphLibraryEntry[]> {
    const rows = await this.prisma.centralGraph.findMany({
      orderBy: [{ lastModifiedAt: 'desc' }, { id: 'desc' }],
      omit: { graphJson: true },
    });
    const names = await this.nameMapOf(rows);
    return rows.map((row) => this.toEntry(row, names));
  }

  /** 详情全量（拉取的 server 面）：列表行 + graphJson；不存在 404 */
  async get(id: string): Promise<GraphLibraryDetail> {
    const row = await this.prisma.centralGraph.findUnique({ where: { id } });
    if (!row) throw new GraphLibraryNotFoundError();
    const entry = this.toEntry(row, await this.nameMapOf([row]));
    return { ...entry, graphJson: row.graphJson };
  }

  /** 级联发布：形状校验与 id 预分配在事务外（planPublish），事务内同名校验
   *  → 批外引用目标存在性 → 逐条建主行 + v1 快照；任一步抛出整批回滚。
   *  审计 graphPublish 一次（detail 记批序 graphIds） */
  async publish(
    payload: PublishInput,
    by: MemberActor,
  ): Promise<GraphLibraryPublishResult> {
    const plan = planPublish(payload.entries);
    await this.prisma.$transaction((tx) =>
      this.createBatch(tx, payload, plan, by),
    );
    await this.logAudit(by, 'graphPublish', `graphIds=${plan.graphIds}`);
    return { items: plan.items };
  }

  /** 同步（镜像改动回传）：事务内——行在（404）→ 前置校验（改名不撞他人、
   *  引用目标都在、baseVersion 比对）→ 条件升版 + 新版本快照。force 只跳过
   *  比对，条件更新照旧，并发写者仍被串行化 */
  async sync(
    payload: SyncInput,
    by: MemberActor,
  ): Promise<{ version: number }> {
    const version = await this.prisma.$transaction(async (tx) => {
      const current = await this.requireRow(tx, payload.centralId);
      await this.checkSync(tx, payload, current);
      const content = this.contentOfSync(payload);
      return this.bumpVersion(tx, current.id, current.version, content, by);
    });
    await this.logAudit(
      by,
      'graphSync',
      `graphId=${payload.centralId};version=${version}`,
    );
    return { version };
  }

  /** 同步前置校验（事务内定序）：改名不撞他人（排除自身，409 NAME_TAKEN）→
   *  边不指向自己（409 CLOSURE_CYCLE，终审修复 A8）→ 引用目标都在（404）→
   *  baseVersion 落后即冲突（三键 409；force 只跳过这一道） */
  private async checkSync(
    tx: Prisma.TransactionClient,
    payload: SyncInput,
    current: CentralGraph,
  ): Promise<void> {
    await this.rejectTakenNames(tx, [payload.name], payload.centralId);
    this.rejectSelfRefs(payload);
    await this.rejectDanglingRefs(
      tx,
      payload.refs.map((ref) => ref.refCentralId),
    );
    if (payload.force !== true && payload.baseVersion !== current.version) {
      throw await this.conflictOf(
        current.lastModifiedByMemberId,
        current.version,
      );
    }
  }

  /** 同步的自引用边：refs 里有边指回自己这条即自环（桌面先拦，纵深防御） */
  private rejectSelfRefs(payload: SyncInput): void {
    if (payload.refs.some((ref) => ref.refCentralId === payload.centralId)) {
      throw new GraphClosureCycleError();
    }
  }

  /** 删除（member 仅删自己创建的，owner 任意）：未知 404 → 越权 403 → 被引用
   *  （其他条目的引用边指向它）409 IN_USE；鉴权读 + IN_USE 读 + 删除同一事务
   *  （终审修复 A2：IN_USE 读在事务外时，并发 sync 能让父图的引用边指向已删
   *  条目）；主行 + 版本快照事务级联硬删（无外键，手动清）；并发双删的败者
   *  deleteMany count=0 → 404；审计 graphDelete 在事务后（detail 记删除时的
   *  版本号） */
  async deleteGraph(id: string, by: MemberActor): Promise<void> {
    const row = await this.prisma.$transaction((tx) =>
      this.deleteInTx(tx, id, by),
    );
    await this.logAudit(
      by,
      'graphDelete',
      `graphId=${id};version=${row.version}`,
    );
  }

  /** 删除事务体：行在（404）→ 越权（403）→ 被引用（409）→ 主行 deleteMany
   *  （count=0 即并发双删的败者，404）→ 版本快照级联 */
  private async deleteInTx(
    tx: Prisma.TransactionClient,
    id: string,
    by: MemberActor,
  ): Promise<CentralGraph> {
    const row = await this.requireRow(tx, id);
    if (by.role !== 'owner' && row.createdByMemberId !== by.memberId) {
      throw new GraphLibraryForbiddenError();
    }
    await this.rejectInUse(tx, id);
    const deleted = await tx.centralGraph.deleteMany({ where: { id } });
    if (deleted.count === 0) throw new GraphLibraryNotFoundError();
    await tx.centralGraphVersion.deleteMany({ where: { graphId: id } });
    return row;
  }

  /** 版本链（倒序，append-only 快照只读面）：不含 graphJson；图不存在 404 */
  async versions(graphId: string): Promise<GraphLibraryVersionRow[]> {
    await this.requireGraph(graphId);
    const rows = await this.prisma.centralGraphVersion.findMany({
      where: { graphId },
      orderBy: { version: 'desc' },
    });
    const names = await fetchDisplayNameMap(
      this.prisma,
      rows.map((row) => row.modifiedByMemberId),
    );
    return rows.map((row) => ({
      version: row.version,
      name: row.name,
      modifiedBy: names.get(row.modifiedByMemberId) ?? REMOVED_MEMBER_NAME,
      modifiedAt: row.modifiedAt.toISOString(),
    }));
  }

  /** 单版快照详情（回滚预览 / 两版对照的读取面）：图或该版本不存在 404 */
  async versionGet(
    graphId: string,
    version: number,
  ): Promise<GraphLibraryVersionDetail> {
    await this.requireGraph(graphId);
    const row = await this.prisma.centralGraphVersion.findFirst({
      where: { graphId, version },
    });
    if (!row) throw new GraphLibraryNotFoundError();
    return {
      version: row.version,
      name: row.name,
      description: row.description,
      graphJson: row.graphJson,
      refsJson: row.refsJson,
      modifiedBy: await this.displayNameOf(row.modifiedByMemberId),
      modifiedAt: row.modifiedAt.toISOString(),
    };
  }

  /** 回滚：以目标版快照内容为新 version 追加（历史只增不改），乐观锁同 sync
   *  （expectedVersion 条件更新恰一行，竞态败者 409 归因）；图或目标版不存在 404 */
  async rollback(
    graphId: string,
    targetVersion: number,
    expectedVersion: number,
    by: MemberActor,
  ): Promise<{ version: number }> {
    const version = await this.prisma.$transaction((tx) =>
      this.restoreVersion(tx, graphId, targetVersion, expectedVersion, by),
    );
    await this.logAudit(
      by,
      'graphRollback',
      `graphId=${graphId};version=${version}`,
    );
    return { version };
  }

  /** 回滚事务体：图与目标版快照都必须在场（404）→ 恢复目标版的名字不撞
   *  他人（409 NAME_TAKEN，终审修复 A3——回滚会把名字一起恢复，别人占了
   *  同名时不写；设计 §6.3「名字是对齐键」）→ 目标版的引用目标也都还在
   *  （404，裁定 P-28——闭包必须保持闭合，与 publish / sync 同一不变量）→
   *  以目标版内容条件升版；任一道拒时一行未写、不落审计 */
  private async restoreVersion(
    tx: Prisma.TransactionClient,
    graphId: string,
    targetVersion: number,
    expectedVersion: number,
    by: MemberActor,
  ): Promise<number> {
    await this.requireRow(tx, graphId);
    const target = await this.requireVersion(tx, graphId, targetVersion);
    await this.rejectTakenNames(tx, [target.name], graphId);
    await this.rejectDanglingRefs(tx, refIdsOf(target.refsJson));
    return this.bumpVersion(
      tx,
      graphId,
      expectedVersion,
      contentOf(target),
      by,
    );
  }

  /** 发布事务体：同名校验（本批名字集撞既有行即拒）→ 批外引用目标都在 →
   *  逐条建主行 + v1 快照（同一 now——同批条目 lastModifiedAt 同值） */
  private async createBatch(
    tx: Prisma.TransactionClient,
    payload: PublishInput,
    plan: PublishPlan,
    by: MemberActor,
  ): Promise<void> {
    await this.rejectTakenNames(
      tx,
      payload.entries.map((e) => e.name),
    );
    await this.rejectDanglingRefs(tx, plan.externalRefIds);
    const now = new Date();
    for (const entry of plan.entries) {
      await this.createGraph(tx, entry, by, now);
    }
  }

  /** 建主行（version=1；tagsJson 恒 null——本批载荷不带标签）+ v1 快照 */
  private async createGraph(
    tx: Prisma.TransactionClient,
    entry: PlannedEntry,
    by: MemberActor,
    now: Date,
  ): Promise<void> {
    await tx.centralGraph.create({
      data: {
        id: entry.id,
        ...contentOf(entry),
        tagsJson: null,
        version: 1,
        createdByMemberId: by.memberId,
        lastModifiedByMemberId: by.memberId,
        lastModifiedAt: now,
      },
    });
    await this.appendSnapshot(tx, entry.id, 1, contentOf(entry), by, now);
  }

  /** 乐观锁升版：version 条件更新恰一行（sync 以事务内读到的现值为期望、
   *  rollback 以调用方的 expectedVersion 为期望）；count=0 按现值归因抛
   *  VersionConflictError（行已删则 404）；成功后追加新版本快照 */
  private async bumpVersion(
    tx: Prisma.TransactionClient,
    id: string,
    expectedVersion: number,
    content: GraphContent,
    by: MemberActor,
  ): Promise<number> {
    const now = new Date();
    const bumped = expectedVersion + 1;
    const claimed = await tx.centralGraph.updateMany({
      where: { id, version: expectedVersion },
      data: this.bumpData(content, bumped, by, now),
    });
    if (claimed.count === 0) await this.rejectConflict(tx, id);
    await this.appendSnapshot(tx, id, bumped, content, by, now);
    return bumped;
  }

  /** 升版写入面：版本化内容 + 新版本号 + 修改人与时间（条件更新的 data） */
  private bumpData(
    content: GraphContent,
    version: number,
    by: MemberActor,
    now: Date,
  ): BumpData {
    return {
      ...content,
      version,
      lastModifiedByMemberId: by.memberId,
      lastModifiedAt: now,
    };
  }

  /** 追加版本快照（append-only：publish 记 v1、sync / rollback 记新版本） */
  private appendSnapshot(
    tx: Prisma.TransactionClient,
    graphId: string,
    version: number,
    content: GraphContent,
    by: MemberActor,
    now: Date,
  ): Promise<CentralGraphVersion> {
    return tx.centralGraphVersion.create({
      data: {
        graphId,
        version,
        ...content,
        modifiedByMemberId: by.memberId,
        modifiedAt: now,
      },
    });
  }

  /** 被引用拒删：引用边是 JSON 列（无索引可走），取全部其他条目解析后判
   *  refCentralId 命中——中心库条目量级小，全表扫即可。必须走删除事务的
   *  tx（终审修复 A2：与删除同事务，读到的引用边与删除之间插不进并发 sync） */
  private async rejectInUse(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<void> {
    const others = await tx.centralGraph.findMany({
      where: { id: { not: id } },
      select: { name: true, refsJson: true },
    });
    const referrers = others
      .filter((other) =>
        parseRefs(other.refsJson).some((ref) => ref.refCentralId === id),
      )
      .map((other) => other.name);
    if (referrers.length > 0) throw new GraphInUseError(referrers);
  }

  /** 乐观锁败者归因：按现值抛 VersionConflictError（displayName 非 memberId）；
   *  行在竞态窗口内被删则按 404 归因 */
  private async rejectConflict(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<never> {
    const fresh = await tx.centralGraph.findUnique({ where: { id } });
    if (!fresh) throw new GraphLibraryNotFoundError();
    throw await this.conflictOf(fresh.lastModifiedByMemberId, fresh.version);
  }

  /** 乐观锁冲突错误：携现值版本与最近修改人 displayName（通道层翻译三键 409） */
  private async conflictOf(
    lastModifiedByMemberId: string,
    currentVersion: number,
  ): Promise<VersionConflictError> {
    return new VersionConflictError(
      currentVersion,
      await this.displayNameOf(lastModifiedByMemberId),
    );
  }

  /** 同名校验（§6.3 不自动对齐——撞既有活行即拒）；excludeId=同步改名的自身 */
  private async rejectTakenNames(
    tx: Prisma.TransactionClient,
    names: string[],
    excludeId?: string,
  ): Promise<void> {
    const taken = await tx.centralGraph.findMany({
      where: {
        name: { in: names },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { name: true },
    });
    if (taken.length > 0) {
      throw new GraphNameTakenError(taken.map((row) => row.name));
    }
  }

  /** 引用目标必须都在（缺一条即 404——publish 整批不写 / sync·rollback 一行
   *  未写：闭包必须保持闭合，拉取方不得撞缺图） */
  private async rejectDanglingRefs(
    tx: Prisma.TransactionClient,
    refIds: string[],
  ): Promise<void> {
    const unique = [...new Set(refIds)];
    if (unique.length === 0) return;
    const found = await tx.centralGraph.findMany({
      where: { id: { in: unique } },
      select: { id: true },
    });
    if (found.length < unique.length) throw new GraphLibraryNotFoundError();
  }

  /** 同步载荷 → 版本化内容面（refs 按协议键序重建 refsJson） */
  private contentOfSync(payload: SyncInput): GraphContent {
    return {
      name: payload.name,
      description: payload.description ?? null,
      graphJson: payload.graphJson,
      refsJson: storedRefsJson(payload.refs),
    };
  }

  /** 主行必须在场（事务内读；缺即 404——桌面 detach 据此） */
  private async requireRow(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<CentralGraph> {
    const row = await tx.centralGraph.findUnique({ where: { id } });
    if (!row) throw new GraphLibraryNotFoundError();
    return row;
  }

  /** 目标版快照必须在场（事务内读；缺即 404——回滚事务体的读取面） */
  private async requireVersion(
    tx: Prisma.TransactionClient,
    graphId: string,
    version: number,
  ): Promise<CentralGraphVersion> {
    const row = await tx.centralGraphVersion.findFirst({
      where: { graphId, version },
    });
    if (!row) throw new GraphLibraryNotFoundError();
    return row;
  }

  /** 条目必须在场（非事务读面：versions / version-get 的前置） */
  private async requireGraph(id: string): Promise<void> {
    const row = await this.prisma.centralGraph.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!row) throw new GraphLibraryNotFoundError();
  }

  /** 写径审计落行（await——确定性：审计失败即整体失败，不静默） */
  private async logAudit(
    by: MemberActor,
    action: GraphAuditAction,
    detail: string,
  ): Promise<void> {
    await this.teamMembers.logAction(by.memberId, action, detail);
  }

  /** 单成员 displayName（409 归因 / 单版详情面） */
  private async displayNameOf(memberId: string): Promise<string> {
    const row = await this.prisma.teamMember.findUnique({
      where: { id: memberId },
      select: { displayName: true },
    });
    return row?.displayName ?? REMOVED_MEMBER_NAME;
  }

  /** 创建人 + 修改人 displayName 批量取回（一次 where id in 防 N+1） */
  private nameMapOf(rows: GraphListRow[]): Promise<Map<string, string>> {
    return fetchDisplayNameMap(
      this.prisma,
      rows.flatMap((row) => [
        row.createdByMemberId,
        row.lastModifiedByMemberId,
      ]),
    );
  }

  /** 主行 → 列表行（时间转 ISO 字符串——协议 GraphLibraryEntry 的线上形状；
   *  成员硬删后回落占位名）。入参是去掉 graphJson 的投影——列表行本就不带图体 */
  private toEntry(
    row: GraphListRow,
    names: Map<string, string>,
  ): GraphLibraryEntry {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      tagsJson: row.tagsJson,
      refsJson: row.refsJson,
      version: row.version,
      createdBy: names.get(row.createdByMemberId) ?? REMOVED_MEMBER_NAME,
      lastModifiedBy:
        names.get(row.lastModifiedByMemberId) ?? REMOVED_MEMBER_NAME,
      lastModifiedAt: row.lastModifiedAt.toISOString(),
    };
  }
}
