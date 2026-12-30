import { Injectable, Logger } from '@nestjs/common';
import type { CentralGraph } from '@prisma/client';
import {
  assertCentralGraphsValid,
  rewriteGraphRefs,
  scanRebindNeeded,
  type CentralGraphEntry,
  type RebindLookup,
} from '@tianshu/core/dist/graph-team-library';
import type {
  GraphLibraryPullBlockCode,
  GraphLibraryPullRebindHit,
  GraphLibraryPullResult,
  GraphLibraryPulledItem,
  GraphLibraryStoredRef,
} from '@tianshu/protocol';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import { PrismaService } from 'src/commons/database/prisma.service';
import {
  engineOf,
  overriddenDbUrl,
  type DbEngine,
} from 'src/commons/database/db-url';
import {
  GraphRepository,
  type GraphCreateParams,
  type GraphRecord,
} from 'src/modules/graph/graph.repository';

/**
 * 无头端工作流团队库拉取编排（2026-12-30 移动端接入批，设计
 * 2026-12-28-graph-team-library-design.md §6.4 / §6.7 / §7.4——桌面拉取是
 * 主进程本地编排（落桌面本地库，本批不动），本服务把同一套编排语义搬进
 * 无头端落自家的图库；核心纯函数单份在
 * @tianshu/core/dist/graph-team-library，桌面编排口、无头端与移动端共用）。
 *
 * 拉取全流程（语义对齐桌面编排口 pullFromTeam）：
 * 1. 中心闭包 DFS（读自家 CentralGraph 表）：回边 = 环（blocked
 *    GRAPH_LIB_CLOSURE_CYCLE）；根缺 → 见 fetchCentralClosure 的 detach
 *    分流；依赖缺 → blocked GRAPH_LIB_CLOSURE_MISSING（带引用边名字，边没
 *    名字退回 id）。
 * 2. 坏边体检（落任何行之前）：rewriteGraphRefs 用 () => 0 探测——refsJson
 *    边对不上图内的 subflow/iterate 节点即整组不落地（坏包不落地，§6.4.3）。
 * 3. assertCentralGraphsValid：整组过 validateGraph，落任何行之前查完
 *    （写入口 GraphRepository 的 parseGraphJson 也会拦，但那时前面的依赖
 *    已经落了）。
 * 4. 镜像预检（needOverwriteConfirm 闸，裁定 P-62 同语义）：闭包成员的
 *    本机镜像（(userId, centralId) 唯一）有未同步改动（lastSyncedLocalVersion
 *    ≠ 本地 version）且没带 confirmOverwrite → needOverwriteConfirm（什么
 *    都不写，names 根在前）；镜像行 version 记入预检，堵「拉取途中有保存」
 *    的窗口。
 * 5. 后序落地：依赖先于被引用方；逐图改写引用边（refCentralId → 本地 id
 *    映射）→ 经 GraphRepository 落库（createGraph / updateGraph 带乐观锁，
 *    保存期 validateGraph + normalizeGraph）→ 镜像三列裸 UPDATE（不翻新
 *    updatedAt / 不动乐观锁 version——拉取不是图内容的修改，桌面编排口同
 *    口径）。已对齐的镜像不动（P-40）；落地途中镜像被改（预检记的 version
 *    对不上 / 仓库乐观锁败者）→ localChanged，重试按新状态再来。
 * 6. 重绑扫描：落地行经 scanRebindNeeded 收集引用的本地 id，再查表定 hit
 *    （model 经 provider.userId 过滤——model 无 userId 列；provider 按
 *    userId；无头端没有 dataSourceConfig 表——dataSource 恒不命中，运行期
 *    「数据源不存在」，语义准确）。
 *
 * 可预期结局一律回 outcome 判别联合（协议 GraphLibraryPullResult），意外
 * 失败才抛（refsJson 坏数据按不变量违约抛——与桌面同口径）；操作者审计
 * graphPull 由控制器对 landed 拉取 await 落行。
 */
@Injectable()
export class GraphLibraryPullService {
  private readonly logger = new Logger(GraphLibraryPullService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly graphs: GraphRepository,
  ) {}

  /** 拉取入面（控制器消费）。confirmOverwrite 缺省 false（预检闸语义，
   *  调用方传 `dto.confirmOverwrite === true`）。 */
  async pull(
    centralId: string,
    confirmOverwrite: boolean,
  ): Promise<GraphLibraryPullResult> {
    const fetched = await this.fetchCentralClosure(centralId);
    if (!fetched.ok) {
      return this.settleFetchBlock(centralId, fetched.block);
    }
    const badEdges = this.badEdgesOf(fetched.closure.details);
    if (badEdges.length > 0) {
      return this.blocked('GRAPH_LIB_CLOSURE_MISSING', badEdges);
    }
    assertCentralGraphsValid(
      centralGraphsOf(fetched.closure).map(toCentralEntry),
    );
    const precheck = await this.precheckMirrors(
      fetched.closure,
      confirmOverwrite,
    );
    if ('outcome' in precheck) {
      return precheck;
    }
    const landed = await this.landClosure(fetched.closure, precheck.versions);
    if ('outcome' in landed) {
      return landed;
    }
    return {
      outcome: 'pulled',
      pulled: landed.pulled,
      rebind: await this.rebindOf(landed.landed),
    };
  }

  /** 中心闭包 DFS（读自家 CentralGraph 表）：details 取到的条目、order 取到
   *  次序（根在前）、postOrder 落地次序（依赖在前、根在最后） */
  private async fetchCentralClosure(
    rootId: string,
  ): Promise<
    { ok: true; closure: CentralClosure } | { ok: false; block: BlockResult }
  > {
    const closure: CentralClosure = {
      details: new Map(),
      order: [],
      postOrder: [],
    };
    const onPath = new Set<string>();
    const block = await this.visitCentral(
      { closure, onPath },
      { centralId: rootId, refName: '' },
      true,
    );
    return block ? { ok: false, block } : { ok: true, closure };
  }

  /** 回边 = 环；缺一条即中止。根缺 → NOT_FOUND 带 id（无可 detach 的镜像
   *  时）；依赖缺 → CLOSURE_MISSING 带引用边名字（§6.4.1——server 侧边名字
   *  就在 refsJson 里，直接带上） */
  private async visitCentral(
    walk: { closure: CentralClosure; onPath: Set<string> },
    target: { centralId: string; refName: string },
    isRoot: boolean,
  ): Promise<BlockResult | null> {
    const { centralId } = target;
    if (walk.onPath.has(centralId)) {
      return this.blocked(
        'GRAPH_LIB_CLOSURE_CYCLE',
        walk.closure.order.map((id) => this.detailName(walk.closure, id)),
      );
    }
    if (walk.closure.details.has(centralId)) {
      return null;
    }
    const row = await this.prisma.centralGraph.findUnique({
      where: { id: centralId },
    });
    if (!row) {
      return isRoot
        ? this.blocked('GRAPH_LIB_NOT_FOUND', [centralId])
        : this.blocked('GRAPH_LIB_CLOSURE_MISSING', [
            target.refName || centralId,
          ]);
    }
    walk.closure.details.set(centralId, row);
    walk.closure.order.push(centralId);
    walk.onPath.add(centralId);
    for (const ref of storedRefsOf(row)) {
      const block = await this.visitCentral(
        walk,
        { centralId: ref.refCentralId, refName: ref.refName },
        false,
      );
      if (block) {
        return block;
      }
    }
    walk.onPath.delete(centralId);
    walk.closure.postOrder.push(centralId);
    return null;
  }

  /** 根缺的分流（§7.4）：无头端确有这条中心条目的镜像 → 清镜像三列转回
   *  纯本地、回 detached（桌面拉取更新撞 404 同款——桌面要渲染层指明
   *  mirrorGraphId，server 自己查得到，不需要入参）；没有镜像（或三列清写
   *  因行已消失没命中）→ 原样 blocked NOT_FOUND */
  private async settleFetchBlock(
    centralId: string,
    block: BlockResult,
  ): Promise<GraphLibraryPullResult> {
    if (block.code !== 'GRAPH_LIB_NOT_FOUND') {
      return block;
    }
    const mirror = await this.findMirror(centralId);
    if (!mirror) {
      return block;
    }
    const affected = await this.clearMirrorRow(mirror.id);
    if (affected === 0) {
      return block;
    }
    this.logger.log(
      `graph-library/pull detach centralId=${centralId} mirror=${mirror.id}`,
    );
    return { outcome: 'detached' };
  }

  /** 闭包条目名（cycle 点名用；不在手回 id——防御性，实际都在手） */
  private detailName(closure: CentralClosure, id: string): string {
    return closure.details.get(id)?.name || id;
  }

  /** refsJson 边对不上图内 subflow/iterate 节点的指认清单（() => 0 探测
   *  结构，与桌面 badEdgesOf 同口径——引用目标在不在本地要落地时才知道，
   *  这里不查） */
  private badEdgesOf(details: Map<string, CentralGraph>): string[] {
    return [...details.values()].flatMap(
      (row) =>
        rewriteGraphRefs(row.graphJson, storedRefsOf(row), () => 0).unresolved,
    );
  }

  /** 镜像预检：needOverwriteConfirm 臂（没带 confirmOverwrite 且闭包里有
   *  未同步改动的本机镜像）或预检数据（每个镜像行当时的本地 version） */
  private async precheckMirrors(
    closure: CentralClosure,
    confirmOverwrite: boolean,
  ): Promise<
    | Extract<GraphLibraryPullResult, { outcome: 'needOverwriteConfirm' }>
    | { versions: Map<string, number> }
  > {
    const versions = new Map<string, number>();
    const changed: string[] = [];
    for (const centralId of closure.order) {
      const mirror = await this.findMirror(centralId);
      if (!mirror) {
        continue;
      }
      versions.set(centralId, mirror.version);
      if (mirror.lastSyncedLocalVersion !== mirror.version) {
        changed.push(mirror.name);
      }
    }
    if (changed.length > 0 && !confirmOverwrite) {
      return { outcome: 'needOverwriteConfirm', names: changed };
    }
    return { versions };
  }

  /** 后序落地：任一图的引用边对不上即整组按缺失阻断（此前已落地的闭包成员
   *  不回退——它们已是中心内容，重试时预检按新状态再问一次） */
  private async landClosure(
    closure: CentralClosure,
    prechecked: ReadonlyMap<string, number>,
  ): Promise<
    | BlockResult
    | Extract<GraphLibraryPullResult, { outcome: 'localChanged' }>
    | { pulled: GraphLibraryPulledItem[]; landed: Landed[] }
  > {
    const localOf = new Map<string, number>();
    const landed: Landed[] = [];
    for (const id of closure.postOrder) {
      const detail = closure.details.get(id) as CentralGraph;
      const rewritten = rewriteGraphRefs(
        detail.graphJson,
        storedRefsOf(detail),
        (cid) => localOf.get(cid) ?? null,
      );
      if (rewritten.unresolved.length > 0) {
        return this.blocked('GRAPH_LIB_CLOSURE_MISSING', rewritten.unresolved);
      }
      const record = await this.landOne(
        id,
        detail,
        rewritten.graphJson,
        prechecked,
      );
      if ('outcome' in record) {
        return record;
      }
      localOf.set(id, record.localId);
      landed.push({
        localId: record.localId,
        centralId: id,
        created: record.created,
        aligned: record.aligned,
        name: detail.name,
        graphJson: rewritten.graphJson,
      });
    }
    return {
      pulled: landed.map(({ localId, centralId, created, aligned }) => ({
        localId,
        centralId,
        created,
        aligned,
      })),
      landed,
    };
  }

  /** 落一张：无镜像 → 新建；有 → 预检后没被改过才动它（对齐就不动 P-40、
   *  否则就地更新，本地 id 不变） */
  private async landOne(
    centralId: string,
    detail: CentralGraph,
    graphJson: string,
    prechecked: ReadonlyMap<string, number>,
  ): Promise<
    Extract<GraphLibraryPullResult, { outcome: 'localChanged' }> | LandedRecord
  > {
    const existing = await this.findMirror(centralId);
    if (!existing) {
      return this.createMirrorGraph(centralId, detail, graphJson);
    }
    const precheckVersion = prechecked.get(centralId);
    if (precheckVersion !== undefined && precheckVersion !== existing.version) {
      return { outcome: 'localChanged' };
    }
    return this.updateOrKeep(existing, detail, graphJson);
  }

  /** 无镜像 → 新建行；镜像三列写撞唯一索引（并发双拉）交
   *  writeMirrorAfterCreate 处置 */
  private async createMirrorGraph(
    centralId: string,
    detail: CentralGraph,
    graphJson: string,
  ): Promise<
    Extract<GraphLibraryPullResult, { outcome: 'localChanged' }> | LandedRecord
  > {
    let record: GraphRecord;
    try {
      record = await this.graphs.createGraph(
        landParamsOf(detail, graphJson),
        COMPANION_USER_ID,
      );
    } catch (e) {
      // 建行撞 (userId, centralId) 唯一索引理论上可能（repo 建行本身还不带
      // centralId，今天不会命中）——重读后改走已有镜像；重读仍没有或不是
      // 唯一冲突 → 原样抛（桌面 landAfterRace 同口径）
      const raced = isUniqueViolation(e)
        ? await this.findMirror(centralId)
        : null;
      if (!raced) {
        throw e;
      }
      return this.updateOrKeep(raced, detail, graphJson);
    }
    return this.writeMirrorAfterCreate(centralId, detail, record, graphJson);
  }

  /** 镜像三列裸 UPDATE；撞唯一索引 = 并发双拉（另一路刚为同一条中心条目建
   *  行并先写了列）：删刚建的孤儿行、按已有镜像续走（对齐就不动、否则就地
   *  更新——桌面 landAfterMirrorRace 同口径）；镜像行消失（WHERE 不命中）
   *  = 行被人删了 → localChanged */
  private async writeMirrorAfterCreate(
    centralId: string,
    detail: CentralGraph,
    record: GraphRecord,
    graphJson: string,
  ): Promise<
    Extract<GraphLibraryPullResult, { outcome: 'localChanged' }> | LandedRecord
  > {
    try {
      const affected = await this.writeMirrorRow({
        centralId,
        centralVersion: detail.version,
        graphId: record.id,
        localVersion: record.version,
      });
      if (affected === 0) {
        return { outcome: 'localChanged' };
      }
    } catch (e) {
      if (!isUniqueViolation(e)) {
        throw e;
      }
      await this.prisma.graphDefinition.deleteMany({
        where: { id: record.id, userId: COMPANION_USER_ID },
      });
      const raced = await this.findMirror(centralId);
      if (!raced) {
        throw e;
      }
      return this.updateOrKeep(raced, detail, graphJson);
    }
    return {
      localId: record.id,
      centralId,
      created: true,
      aligned: false,
    };
  }

  /** 镜像三列裸 UPDATE（不翻新 updatedAt / 不动乐观锁 version——拉取不是
   *  图内容的修改）；回受影响行数（0 = 行已消失） */
  private async writeMirrorRow(args: {
    centralId: string;
    centralVersion: number;
    graphId: number;
    localVersion: number;
  }): Promise<number> {
    return this.prisma.$executeRawUnsafe(
      mirrorSql(this.engine()),
      args.centralId,
      args.centralVersion,
      args.localVersion,
      args.graphId,
      COMPANION_USER_ID,
    );
  }

  /** 镜像三列清写（detach，§7.4——三列置 NULL 转回纯本地，行本体保留） */
  private async clearMirrorRow(graphId: number): Promise<number> {
    return this.prisma.$executeRawUnsafe(
      mirrorSql(this.engine()),
      null,
      null,
      null,
      graphId,
      COMPANION_USER_ID,
    );
  }

  /** 已有镜像行（竞态重读路径）：对齐就不动（P-40）、否则就地更新（仓库
   *  乐观锁败者 → localChanged） */
  private async updateOrKeep(
    mirror: MirrorRow,
    detail: CentralGraph,
    graphJson: string,
  ): Promise<
    Extract<GraphLibraryPullResult, { outcome: 'localChanged' }> | LandedRecord
  > {
    if (isAligned(mirror, detail)) {
      return {
        localId: mirror.id,
        centralId: detail.id,
        created: false,
        aligned: true,
      };
    }
    let record: GraphRecord;
    try {
      record = await this.graphs.updateGraph(
        mirror.id,
        { ...landParamsOf(detail, graphJson), version: mirror.version },
        COMPANION_USER_ID,
      );
    } catch (e) {
      if (isVersionConflict(e)) {
        return { outcome: 'localChanged' };
      }
      throw e;
    }
    // 动了行的才写镜像列（中心 id / 中心版本 / 本地 version——桌面
    // landWithMirror 同口径）
    await this.writeMirrorRow({
      centralId: detail.id,
      centralVersion: detail.version,
      graphId: record.id,
      localVersion: record.version,
    });
    return {
      localId: record.id,
      centralId: detail.id,
      created: false,
      aligned: false,
    };
  }

  /** 无头端库里这条中心条目的镜像行（(userId, centralId) 唯一——至多一行；
   *  伴生用户口径，见 COMPANION_USER_ID） */
  private async findMirror(centralId: string): Promise<MirrorRow | null> {
    return this.prisma.graphDefinition.findFirst({
      where: { userId: COMPANION_USER_ID, centralId },
      select: {
        id: true,
        name: true,
        version: true,
        centralVersion: true,
        lastSyncedLocalVersion: true,
      },
    });
  }

  /** 重绑扫描：先拿「记录型」lookup 扫一遍收集全部被引用 id，再查表定 hit；
   *  每条命中带上所在图（graphId / graphName） */
  private async rebindOf(
    landed: Landed[],
  ): Promise<GraphLibraryPullRebindHit[]> {
    const refs: ReferencedIds = {
      model: new Set<number>(),
      provider: new Set<number>(),
      dataSource: new Set<number>(),
    };
    const recording = recordingLookup(refs);
    for (const graph of landed) {
      scanRebindNeeded(graph.graphJson, recording);
    }
    const lookup = await this.loadRebindLookup(refs);
    return landed.flatMap((graph) =>
      scanRebindNeeded(graph.graphJson, lookup).map((hit) => ({
        graphId: graph.localId,
        graphName: graph.name,
        ...hit,
      })),
    );
  }

  /** 被引用 id 一次问清「无头端本地有没有」：model 经 provider.userId 过滤
   *  （model 无 userId 列，desktop model.repo listAll 先例）；provider 按
   *  userId；无 dataSourceConfig 表——dataSource 恒不命中。空集不查询 */
  private async loadRebindLookup(refs: ReferencedIds): Promise<RebindLookup> {
    const providers = await this.prisma.provider.findMany({
      where: { userId: COMPANION_USER_ID },
      select: { id: true },
    });
    const providerIds = providers.map((p) => p.id);
    const [models, ownedProviders] = await Promise.all([
      refs.model.size === 0
        ? Promise.resolve<{ id: number }[]>([])
        : this.prisma.model.findMany({
            where: {
              id: { in: [...refs.model] },
              providerId: { in: providerIds },
            },
            select: { id: true },
          }),
      refs.provider.size === 0
        ? Promise.resolve<{ id: number }[]>([])
        : this.prisma.provider.findMany({
            where: {
              id: { in: [...refs.provider] },
              userId: COMPANION_USER_ID,
            },
            select: { id: true },
          }),
    ]);
    const modelIds = new Set(models.map((m) => m.id));
    const ownedProviderIds = new Set(ownedProviders.map((p) => p.id));
    return {
      hasModel: (id) => modelIds.has(id),
      hasProvider: (id) => ownedProviderIds.has(id),
      // 无头端没有 PG 凭据库：数据源引用必缺（运行期「数据源不存在」）——
      // 重绑清单如实报告 hit=false
      hasDataSource: () => false,
    };
  }

  /** 主库引擎（containsFilter 同款探测；每调用现读 env，测试可覆盖） */
  private engine(): DbEngine {
    return engineOf(overriddenDbUrl());
  }

  private blocked(
    code: GraphLibraryPullBlockCode,
    names: string[],
  ): BlockResult {
    return { outcome: 'blocked', code, names };
  }
}

// ─── 模块级类型与小件（纯函数，不碰注入） ───

/** 中心闭包行走状态 */
interface CentralClosure {
  details: Map<string, CentralGraph>;
  /** 取到的次序（根在前） */
  order: string[];
  /** 落地次序：依赖在前、根在最后 */
  postOrder: string[];
}

/** pull 可预期的阻断臂 */
type BlockResult = Extract<GraphLibraryPullResult, { outcome: 'blocked' }>;

/** 已有镜像行读取面 */
interface MirrorRow {
  id: number;
  name: string;
  version: number;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
}

/** 落地记录（landOne 臂；pulled 臂按前四字段投影即协议 GraphLibraryPulledItem） */
type LandedRecord = GraphLibraryPulledItem;

/** 落地后的一张图（重绑扫描的输入） */
interface Landed extends LandedRecord {
  name: string;
  graphJson: string;
}

/** 被引用的本地 id 全集（模型 / 服务商 / 数据源） */
interface ReferencedIds {
  model: Set<number>;
  provider: Set<number>;
  dataSource: Set<number>;
}

/** refsJson 逐条合规才认——引用改写不了就不落地（落了会跑错图）；不是合法
 *  JSON / 条目缺 nodeId 或 refCentralId 是不变量违约（server 写入时按协议
 *  键序重建）——带条目 id 抛（与桌面同口径：意外失败路径） */
function storedRefsOf(
  row: Pick<CentralGraph, 'id' | 'refsJson'>,
): GraphLibraryStoredRef[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.refsJson);
  } catch (e) {
    throw new Error(`中心条目 ${row.id} 的引用边（refsJson）不是合法 JSON`, {
      cause: e,
    });
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`中心条目 ${row.id} 的引用边（refsJson）不是数组`);
  }
  return parsed.map((item) => {
    if (
      typeof item !== 'object' ||
      item === null ||
      typeof (item as Record<string, unknown>).nodeId !== 'string' ||
      typeof (item as Record<string, unknown>).refCentralId !== 'string'
    ) {
      throw new Error(
        `中心条目 ${row.id} 的引用边（refsJson）有条目缺 nodeId / refCentralId`,
      );
    }
    return item as GraphLibraryStoredRef;
  });
}

/** 闭包条目 → 核心体检函数的输入面（id / name / graphJson 三样） */
function toCentralEntry(row: CentralGraph): CentralGraphEntry {
  return { id: row.id, name: row.name, graphJson: row.graphJson };
}

/** 闭包里要过体检的条目（根在前，取到的每个恰一次） */
function centralGraphsOf(closure: CentralClosure): CentralGraph[] {
  return closure.order.map((id) => closure.details.get(id) as CentralGraph);
}

/** 落地参数（GraphRepository 面；description null 归缺省——旧拉取方不带
 *  描述与显式 null 等价） */
function landParamsOf(
  detail: CentralGraph,
  graphJson: string,
): GraphCreateParams {
  return {
    name: detail.name,
    description: detail.description ?? undefined,
    graphJson,
  };
}

/** Prisma 的唯一约束冲突（P2002）；消息兜一层——适配器层的错误不一定带
 *  code（PG unique_violation 走 message 特征） */
function isUniqueViolation(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) {
    return false;
  }
  const code = (e as { code?: unknown }).code;
  return (
    code === 'P2002' ||
    /UNIQUE constraint failed|duplicate key value/i.test(
      String((e as Error).message),
    )
  );
}

/** 仓库乐观锁败者（GraphRepository.updateGraph 抛的裸 Error('VERSION_CONFLICT')） */
function isVersionConflict(e: unknown): boolean {
  return e instanceof Error && e.message === 'VERSION_CONFLICT';
}

/** 镜像已对齐（P-40）：中心版本就是镜像记的那一版，本地自那次同步后也没改过 */
function isAligned(mirror: MirrorRow, detail: CentralGraph): boolean {
  return (
    mirror.centralVersion === detail.version &&
    mirror.lastSyncedLocalVersion === mirror.version
  );
}

/** 镜像三列的裸 UPDATE（不翻新 updatedAt / 不动乐观锁 version——发布 /
 *  同步 / 拉取不是图内容的修改，桌面编排口 MIRROR_SQL 同口径）。占位符双
 *  引擎：SQLite `?` / PG `$n`（containsFilter 同款 engineOf 探测） */
function mirrorSql(engine: DbEngine): string {
  const ph = (i: number) => (engine === 'postgres' ? `$${i}` : '?');
  return [
    'UPDATE graphDefinition',
    `SET centralId = ${ph(1)}, centralVersion = ${ph(2)}, lastSyncedLocalVersion = ${ph(3)}`,
    `WHERE id = ${ph(4)} AND userId = ${ph(5)}`,
  ].join(' ');
}

/** 重绑扫描的「只记不查」lookup：把问到的 id 记进对应集合（规则表只有
 *  scanRebindNeeded 知道，这里不抄第二份） */
function recordingLookup(refs: ReferencedIds): RebindLookup {
  const record =
    (ids: Set<number>) =>
    (id: number): boolean => {
      ids.add(id);
      return false;
    };
  return {
    hasModel: record(refs.model),
    hasProvider: record(refs.provider),
    hasDataSource: record(refs.dataSource),
  };
}
