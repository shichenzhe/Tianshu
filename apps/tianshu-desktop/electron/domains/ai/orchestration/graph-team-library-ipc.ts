/**
 * 工作流团队共享的主进程编排口（设计 2026-12-28-graph-team-library-design.md
 * §6 / §7；计划任务 6）。五个通道——名字逐字固定，渲染层照此封装：
 * - orchestration:graphLibraryPublish / graphLibraryConfirmPublish
 *   { graphId, connId[, confirmSecrets: true] }
 * - orchestration:graphLibraryPull { centralId, connId, mirrorGraphId?,
 *   confirmOverwrite? }
 *   （根条目在中心已删且 mirrorGraphId 指向本人名下这条中心条目的镜像行 → 清三列、
 *   回 { detached: true }，设计 §7.4；闭包成员的本机镜像有未同步改动且没带
 *   confirmOverwrite: true → 回 { needOverwriteConfirm: { names } }，P-62）
 * - orchestration:graphLibrarySync { graphId, connId, force?, confirmSecrets? }
 *   （根图命中密钥且没带 confirmSecrets: true → 回 { needSecretConfirm }，P-61）
 * - orchestration:graphLibraryStatus { graphIds }
 * 可预期结局一律回返回值（阻断 { blocked: { code, names } } / needSecretConfirm /
 * needOverwriteConfirm / 冲突回执 / detach），意外失败才抛（网络 / 5xx / 信封不合
 * ——照 uitest requireCentralData 先例：消息取 server 的 message，缺省一句中文）。
 * 抛给渲染层的码消息（渲染层按码映射文案，P-64）：GRAPH_LIB_ALREADY_MIRRORED /
 * GRAPH_LIB_NOT_MIRROR / GRAPH_LIB_LOCAL_CHANGED_DURING_PULL。
 * 三条口径贯穿全文件：
 * - 闭包解析 / 密钥扫描 / 引用重写 / 重绑清单是纯函数（graph-team-library.ts）；
 *   这里只做取数、对齐、落库与结局判定。
 * - 镜像三列（centralId / centralVersion / lastSyncedLocalVersion）只经裸 SQL 写
 *   （graph-run-presets 先例）：不翻新 updatedAt、不动乐观锁 version、不记本地
 *   版本——发布 / 同步 / 拉取本身不是图内容的修改。
 * - 中心写成功后立刻落镜像列：任何一步失败后重试都能收敛（发布重试时已落列的
 *   成员按「已映射」对齐；uitest 发布回填失败缓解的同款教训）。
 * GraphRepository 构造函数调一次 registerGraphTeamLibraryHandlers，把私有的
 * createGraph / updateGraph 交进来（graph-versions 先例）；连接注册表缺省进程
 * 单例 serverConnections（uitest-ipc 先例），测试注入替身。
 */
import { createHash } from "node:crypto";
import prisma from "../../../commons/prisma-client";
import { handleUser } from "../../../commons/ipc-user";
import {
  ENDPOINTS,
  type GraphLibraryDetail,
  type GraphLibraryEntry,
  type GraphLibraryPublishEntry,
  type GraphLibraryPublishPayload,
  type GraphLibraryPublishRef,
  type GraphLibraryPublishResult,
  type GraphLibraryStoredRef,
  type GraphLibrarySyncPayload,
  type GraphLibErrorCode,
} from "@tianshu/protocol";
import {
  serverConnections,
  type ConnectionRegistry,
} from "../../console/connections";
import { notifyGraphsChanged } from "./graph-change-bus";
import type {
  GraphCreateParams,
  GraphRecord,
  GraphUpdateParams,
} from "./graph.repo";
// 单份纯函数在 @tianshu/core/graph-team-library 子路径（2026-12-30 移动端
// 接入批自本仓上收——闭包解析 / 引用重写 / 密钥扫描 / 重绑扫描 / 五态判定
// 桌面与无头端、移动端共用）
import {
  assertCentralGraphsValid,
  resolveGraphClosure,
  rewriteGraphRefs,
  scanEmbeddedSecrets,
  scanRebindNeeded,
  type FetchGraphById,
  type GraphClosure,
  type LocalEntry,
  type LocalRef,
  type RebindHit,
  type RebindLookup,
  type SecretHit,
} from "@tianshu/core/graph-team-library";

// ─── 通道面：结局形状（渲染层契约） ───

/** 阻断码：协议八码里编排口回成返回值的六个（冲突 / 被引用各自有专门形状） */
export type GraphTeamBlockCode = Extract<
  GraphLibErrorCode,
  | "GRAPH_LIB_CLOSURE_MISSING"
  | "GRAPH_LIB_CLOSURE_CYCLE"
  | "GRAPH_LIB_NAME_TAKEN"
  | "GRAPH_LIB_SUBGRAPH_CONFLICT"
  | "GRAPH_LIB_SUBGRAPH_UNPUBLISHED"
  | "GRAPH_LIB_NOT_FOUND"
>;

export interface GraphTeamBlocked {
  blocked: { code: GraphTeamBlockCode; names: string[] };
}

/** 发布确认闸列出的一个密钥字段：SecretHit 原样 + 所在图 */
export interface GraphTeamSecretHit extends SecretHit {
  graphId: number;
  graphName: string;
}

/** 本地图 ↔ 中心条目的关联 */
export interface GraphTeamLink {
  localId: number;
  centralId: string;
}

export type GraphTeamPublishOutcome =
  | { needSecretConfirm: GraphTeamSecretHit[] }
  | { published: GraphTeamLink[]; reused: GraphTeamLink[] };

export type GraphTeamPublishResult = GraphTeamPublishOutcome | GraphTeamBlocked;

export interface GraphTeamPulled extends GraphTeamLink {
  /** true = 本地新建了行；false = 已有镜像行（就地更新，或本就对齐没动——本地 id 都不变） */
  created: boolean;
  /** true = 镜像本就对齐、这一行没动（P-40）；false = 新建或就地更新了 */
  aligned: boolean;
}

/** 拉取覆盖闸（P-62）：闭包成员的本机镜像有未同步改动（lastSyncedLocalVersion ≠
 *  本地 version），没带 confirmOverwrite 就不写——名字是这些本机镜像行的，根在前 */
export interface GraphTeamOverwriteConfirm {
  needOverwriteConfirm: { names: string[] };
}

/** 重绑清单的一项：RebindHit 原样 + 所在图 */
export interface GraphTeamRebindHit extends RebindHit {
  graphId: number;
  graphName: string;
}

/** 根条目在中心已删、调用方指明的镜像行三列已清（设计 §7.4：拉取更新遇 404 同样 detach） */
export interface GraphTeamPullDetached {
  detached: true;
}

export type GraphTeamPullResult =
  | { pulled: GraphTeamPulled[]; rebind: GraphTeamRebindHit[] }
  | GraphTeamOverwriteConfirm
  | GraphTeamPullDetached
  | GraphTeamBlocked;

export interface GraphTeamVersionConflict {
  conflict: {
    code: "GRAPH_LIB_VERSION_CONFLICT";
    version: number;
    lastModifiedBy: string;
  };
}

/** 同步的落点。needSecretConfirm（P-61）：根图自身命中密钥且没带 confirmSecrets，
 *  不写；force 路径同样过闸 */
export type GraphTeamSyncResult =
  | { centralVersion: number; lastSyncedLocalVersion: number }
  | { needSecretConfirm: GraphTeamSecretHit[] }
  | GraphTeamVersionConflict
  | { detached: true }
  | GraphTeamBlocked;

export interface GraphTeamStatusRow {
  centralId: string | null;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
  localVersion: number;
}

/** 键是 graphId 的字符串形式（对象键只能是字符串） */
export type GraphTeamStatusResult = Record<string, GraphTeamStatusRow>;

// ─── 入参 ───

/** 通道入参的一个字段（入参整体按不可信处理） */
function field(input: unknown, key: string): unknown {
  return typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)[key]
    : undefined;
}

function requirePositiveInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} 必须为正整数`);
  }
  return value;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function requireText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} 必须为非空字符串`);
  }
  return value;
}

function optionalBoolean(value: unknown, label: string): boolean {
  if (value === undefined) {
    return false;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${label} 必须为布尔值`);
  }
  return value;
}

/** 可选的正整数入参：没带就是没带；带了不合规照样抛 */
function optionalPositiveInt(
  value: unknown,
  label: string,
): number | undefined {
  return value === undefined ? undefined : requirePositiveInt(value, label);
}

// ─── 中心信封 ───

interface Envelope {
  status: number;
  body: unknown;
}

/** 编排口只消费连接注册表的 request 面（uitest 编排同款单一入口） */
type Remote = Pick<ConnectionRegistry, "request">;

interface Wire {
  success?: unknown;
  data?: unknown;
  message?: unknown;
  version?: unknown;
  lastModifiedBy?: unknown;
}

function wireOf(envelope: Envelope): Wire {
  const { body } = envelope;
  return body !== null && typeof body === "object" ? (body as Wire) : {};
}

/** 意外失败：消息取 server 的 message，缺省一句中文（requireCentralData 先例） */
function centralFailure(envelope: Envelope, action: string): Error {
  const { message } = wireOf(envelope);
  return new Error(
    typeof message === "string" && message
      ? message
      : `团队工作流库${action}失败`,
  );
}

/** 成功信封的 data；success 不是 true 即意外失败（可预期的 404 / 409 由调用方先分流） */
function requireData<T>(envelope: Envelope, action: string): T {
  if (wireOf(envelope).success !== true) {
    throw centralFailure(envelope, action);
  }
  return wireOf(envelope).data as T;
}

/** 乐观锁败者：HTTP 409 且 body 带 version 键（恰三键，P-3 ②） */
function isVersionConflict(envelope: Envelope): boolean {
  return (
    envelope.status === 409 && typeof wireOf(envelope).version === "number"
  );
}

/** 同名：HTTP 409 + 普通信封，message = 错误码（P-3 ③ / P-27） */
function isNameTaken(envelope: Envelope): boolean {
  return (
    envelope.status === 409 &&
    wireOf(envelope).message === "GRAPH_LIB_NAME_TAKEN"
  );
}

/** 中心条目不存在：HTTP 404 + 信封 message 恰 GRAPH_LIB_NOT_FOUND（P-3 ①）。路由级
 *  404（无头端没升级到带这一族端点的版本）body 不是这个形状——按意外失败抛，
 *  不当成「中心已删」去清镜像列 */
function isCentralNotFound(envelope: Envelope): boolean {
  return (
    envelope.status === 404 &&
    wireOf(envelope).message === "GRAPH_LIB_NOT_FOUND"
  );
}

function blockOf(code: GraphTeamBlockCode, names: string[]): GraphTeamBlocked {
  return { blocked: { code, names } };
}

async function getCentral(
  remote: Remote,
  connId: string,
  centralId: string,
): Promise<Envelope> {
  const path = `${ENDPOINTS.graphLibrary.get}?id=${encodeURIComponent(centralId)}`;
  return remote.request(connId, "GET", path);
}

/** 中心条目列表（不含 graphJson）——名字是对齐键（§6.3） */
async function listCentral(
  remote: Remote,
  connId: string,
): Promise<GraphLibraryEntry[]> {
  const envelope = await remote.request(
    connId,
    "GET",
    ENDPOINTS.graphLibrary.list,
  );
  const entries = requireData<GraphLibraryEntry[]>(envelope, "列表");
  if (!Array.isArray(entries)) {
    throw new Error("团队工作流库列表回包不是数组");
  }
  return entries;
}

// ─── 本地图行与镜像三列 ───

const GRAPH_ROW_SELECT = {
  id: true,
  name: true,
  description: true,
  graphJson: true,
  version: true,
  centralId: true,
  centralVersion: true,
  lastSyncedLocalVersion: true,
} as const;

/** 状态通道只要镜像三列 + 本地 version（不取 graphJson） */
const STATUS_SELECT = {
  id: true,
  version: true,
  centralId: true,
  centralVersion: true,
  lastSyncedLocalVersion: true,
} as const;

type GraphRow = {
  id: number;
  name: string;
  description: string | null;
  graphJson: string;
  version: number;
  centralId: string | null;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
};

/** 本人名下的图行（归属校验就在读里：不在本人名下回 null） */
async function readOwnedGraph(
  graphId: number,
  userId: number,
): Promise<GraphRow | null> {
  return prisma.graphDefinition.findFirst({
    where: { id: graphId, userId },
    select: GRAPH_ROW_SELECT,
  });
}

function notFoundError(): Error {
  return new Error("工作流不存在或无权访问");
}

/** 镜像三列的值；全 null = 纯本地（detach 之后） */
interface Mirror {
  centralId: string | null;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
}

const PURE_LOCAL: Mirror = {
  centralId: null,
  centralVersion: null,
  lastSyncedLocalVersion: null,
};

/** 只写三列的裸 UPDATE；WHERE 带归属——模型面会翻新 updatedAt、version 又是图内容的
 *  乐观锁，镜像对齐不该让图标成刚改过 */
const MIRROR_SQL =
  "UPDATE graphDefinition SET centralId = ?, centralVersion = ?, lastSyncedLocalVersion = ? WHERE id = ? AND userId = ?";

/** 镜像三列的写面：写过即记一笔——调用方据此决定要不要广播图清单变了 */
class MirrorSink {
  private readonly userId: number;
  touched = false;

  constructor(userId: number) {
    this.userId = userId;
  }

  async set(graphId: number, value: Mirror): Promise<void> {
    const affected = await prisma.$executeRawUnsafe(
      MIRROR_SQL,
      value.centralId,
      value.centralVersion,
      value.lastSyncedLocalVersion,
      graphId,
      this.userId,
    );
    if (affected === 0) {
      throw notFoundError();
    }
    this.touched = true;
  }

  /** 没写镜像列、但图行集合变了（竞态兜底删了刚建的孤儿行）：同样要广播 */
  noteChanged(): void {
    this.touched = true;
  }
}

/** 对齐点：中心版本 + 本地当前 version（§7.1） */
function alignedAt(row: GraphRow, centralVersion: number): Mirror {
  return {
    centralId: row.centralId,
    centralVersion,
    lastSyncedLocalVersion: row.version,
  };
}

// ─── 本地闭包 ───

type RowCache = Map<number, GraphRow | null>;

/** 从根图收齐子图引用闭包；图行顺手留在 rows 里（编排口要读镜像三列与 version），
 *  rows 里已有的行沿用（调用方通常已读过根图行） */
async function loadLocalClosure(
  rootGraphId: number,
  userId: number,
  rows: RowCache,
): Promise<GraphClosure> {
  const fetchById: FetchGraphById = async (id) => {
    if (!rows.has(id)) {
      rows.set(id, await readOwnedGraph(id, userId));
    }
    const row = rows.get(id) ?? null;
    return row && closureRecordOf(row);
  };
  return resolveGraphClosure(rootGraphId, fetchById);
}

/** 闭包取数只要四样（纯函数的 ClosureGraphRecord） */
function closureRecordOf(row: GraphRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    graphJson: row.graphJson,
  };
}

/** 闭包成员的图行（闭包里有它就取得到；取不到是不变量违约） */
function rowOfEntry(rows: RowCache, entry: LocalEntry): GraphRow {
  const row = rows.get(entry.localId);
  if (!row) {
    throw new Error(`闭包成员 ${entry.localId} 没有图行`);
  }
  return row;
}

/** 闭包不闭合的阻断：成环优先（Task 5 的约定——发现环后遍历不中断，编排口按 cycle 优先） */
function closureBlock(closure: GraphClosure): GraphTeamBlocked | null {
  if (closure.cycle) {
    return blockOf(
      "GRAPH_LIB_CLOSURE_CYCLE",
      closure.entries.map((entry) => entry.name),
    );
  }
  return closure.missing.length > 0
    ? blockOf("GRAPH_LIB_CLOSURE_MISSING", closure.missing)
    : null;
}

/** 根图自己的闭包成员项（发现序根图在前） */
function rootEntryOf(closure: GraphClosure, rootId: number): LocalEntry {
  const root = closure.entries.find((entry) => entry.localId === rootId);
  if (!root) {
    throw new Error(`闭包里没有根图 ${rootId}`);
  }
  return root;
}

// ─── 同步请求（发布里的子图同步与同步通道共用） ───

type SyncOutcome =
  | { type: "ok"; version: number }
  | { type: "conflict"; version: number; lastModifiedBy: string }
  | { type: "notFound" }
  | { type: "nameTaken" };

/** 引用边指向的中心条目：本地被引图必须已映射（sync 不级联发布，P-11） */
function centralIdOfRef(
  ref: LocalRef,
  centralOf: (localId: number) => string | null,
): string {
  const centralId = centralOf(ref.localRefId);
  if (centralId === null) {
    throw new Error(`被引图 ${ref.localRefId} 未发布到团队，无法构造引用边`);
  }
  return centralId;
}

function storedRefsOf(
  refs: readonly LocalRef[],
  centralOf: (localId: number) => string | null,
): GraphLibraryStoredRef[] {
  return refs.map((ref) => ({
    nodeId: ref.nodeId,
    refCentralId: centralIdOfRef(ref, centralOf),
    refName: ref.refName,
  }));
}

function syncPayloadOf(
  row: GraphRow,
  refs: readonly LocalRef[],
  centralOf: (localId: number) => string | null,
): GraphLibrarySyncPayload {
  if (row.centralId === null) {
    throw new Error(`图 ${row.id} 未关联中心条目，无法构造同步载荷`);
  }
  return {
    centralId: row.centralId,
    baseVersion: row.centralVersion ?? 0,
    name: row.name,
    description: row.description,
    graphJson: row.graphJson,
    refs: storedRefsOf(refs, centralOf),
  };
}

function describeSyncFailure(
  outcome: Exclude<SyncOutcome, { type: "ok" }>,
): string {
  switch (outcome.type) {
    case "conflict":
      return `团队里已有更新的版本 v${outcome.version}`;
    case "notFound":
      return "中心条目已不存在";
    default:
      return "名称已被中心别的条目占用";
  }
}

/** sync 回包的四种结局里除 404 外的三种（404 由调用方先分流） */
type SyncReply = Exclude<SyncOutcome, { type: "notFound" }>;

function interpretSync(envelope: Envelope): SyncReply {
  if (isVersionConflict(envelope)) {
    const { version, lastModifiedBy } = wireOf(envelope);
    const by = typeof lastModifiedBy === "string" ? lastModifiedBy : "";
    return { type: "conflict", version: version as number, lastModifiedBy: by };
  }
  if (isNameTaken(envelope)) {
    return { type: "nameTaken" };
  }
  const data = requireData<{ version?: unknown }>(envelope, "同步");
  if (typeof data?.version !== "number") {
    throw new Error("同步回包缺少 version");
  }
  return { type: "ok", version: data.version };
}

async function requestSync(
  remote: Remote,
  connId: string,
  payload: GraphLibrarySyncPayload,
): Promise<SyncOutcome> {
  const envelope = await remote.request(
    connId,
    "POST",
    ENDPOINTS.graphLibrary.sync,
    payload,
  );
  return isCentralNotFound(envelope)
    ? { type: "notFound" }
    : interpretSync(envelope);
}

// ─── 发布：计划 ───

type Plan =
  /** 已映射、本地没改：不进载荷，被引用时用 refCentralId */
  | { kind: "reference" }
  /** 已映射、本地改过：发布前替它 sync，再被引用 */
  | { kind: "sync" }
  /** 未映射、中心有同内容条目：落映射复用，不进载荷 */
  | { kind: "reuse" }
  /** 进 publish 载荷 */
  | { kind: "publish" };

interface Planned {
  entry: LocalEntry;
  row: GraphRow;
  plan: Plan;
}

interface PublishContext {
  userId: number;
  connId: string;
  remote: Remote;
  sink: MirrorSink;
  rows: RowCache;
  planOf: Map<number, Planned>;
}

interface CentralIndex {
  byId: Map<string, GraphLibraryEntry>;
  byName: Map<string, GraphLibraryEntry>;
}

/** 一张图的密钥命中（每条带上所在图——按图分组的数据源） */
function secretHitsOfGraph(
  graphId: number,
  graph: { name: string; graphJson: string },
): GraphTeamSecretHit[] {
  return scanEmbeddedSecrets(graph.graphJson).map((hit) => ({
    graphId,
    graphName: graph.name,
    ...hit,
  }));
}

/** 密钥闸列出的全部检测项：闭包里的图各扫一次，每条命中带上所在图 */
function secretHitsOf(closure: GraphClosure): GraphTeamSecretHit[] {
  return closure.entries.flatMap((entry) =>
    secretHitsOfGraph(entry.localId, entry),
  );
}

function indexBy(entries: GraphLibraryEntry[]): CentralIndex {
  const byId = new Map(entries.map((entry) => [entry.id, entry] as const));
  const byName = new Map<string, GraphLibraryEntry>();
  for (const entry of entries) {
    if (!byName.has(entry.name)) {
      byName.set(entry.name, entry);
    }
  }
  return { byId, byName };
}

/** 一张图的指纹：落库的 graphJson 原文的 sha256（§6.3 同内容即同图） */
function fingerprintOf(graphJson: string): string {
  return createHash("sha256").update(graphJson).digest("hex");
}

/** 镜像三列落库，并同步内存行（同一次编排里后面的步骤读到的是新值） */
async function mirror(
  ctx: PublishContext,
  row: GraphRow,
  value: Mirror,
): Promise<void> {
  await ctx.sink.set(row.id, value);
  Object.assign(row, value);
}

/** 未映射的图撞上中心同名条目：图原文指纹相同 → 复用中心 id 落映射；不同 → 阻断。
 *  同内容但本机已有另一行镜像了这条中心条目（导出镜像行再导入后发布会走到这里）
 *  → 同样阻断：再落映射就撞 (userId, centralId) 唯一索引，别让裸 UNIQUE 错上抛 */
async function reuseOrBlock(
  ctx: PublishContext,
  row: GraphRow,
  sameName: GraphLibraryEntry,
): Promise<Plan | GraphTeamBlocked> {
  const envelope = await getCentral(ctx.remote, ctx.connId, sameName.id);
  const detail = requireData<GraphLibraryDetail>(envelope, "读取");
  if (fingerprintOf(detail.graphJson) !== fingerprintOf(row.graphJson)) {
    return blockOf("GRAPH_LIB_NAME_TAKEN", [sameName.name]);
  }
  const mirrored = await findMirror(ctx.userId, detail.id);
  if (mirrored) {
    return blockOf("GRAPH_LIB_NAME_TAKEN", [sameName.name]);
  }
  await mirror(ctx, row, {
    centralId: detail.id,
    centralVersion: detail.version,
    lastSyncedLocalVersion: row.version,
  });
  return { kind: "reuse" };
}

/** 已映射的图怎么对齐（§6.1.4）：本地没改原样引用；本地改过先 sync；中心版本已不是
 *  镜像记的那一版 → sync 必冲突，不必发请求 */
function mappedPlan(
  row: GraphRow,
  name: string,
  central: GraphLibraryEntry,
): Plan | GraphTeamBlocked {
  if (row.lastSyncedLocalVersion === row.version) {
    return { kind: "reference" };
  }
  return central.version !== row.centralVersion
    ? blockOf("GRAPH_LIB_SUBGRAPH_CONFLICT", [name])
    : { kind: "sync" };
}

/** 给一个闭包成员定计划（P-9）；可预期阻断先到先报。已映射但中心已删的
 *  → 清三列转回纯本地（§7.4），按未发布处理 */
async function planEntry(
  ctx: PublishContext,
  entry: LocalEntry,
  index: CentralIndex,
): Promise<Plan | GraphTeamBlocked> {
  const row = rowOfEntry(ctx.rows, entry);
  const central = row.centralId ? index.byId.get(row.centralId) : undefined;
  if (central) {
    return mappedPlan(row, entry.name, central);
  }
  if (row.centralId !== null) {
    await mirror(ctx, row, PURE_LOCAL);
  }
  const sameName = index.byName.get(entry.name);
  return sameName ? reuseOrBlock(ctx, row, sameName) : { kind: "publish" };
}

function plannedOf(
  ctx: PublishContext,
  entry: LocalEntry,
  plan: Plan,
): Planned {
  return { entry, row: rowOfEntry(ctx.rows, entry), plan };
}

async function planAll(
  ctx: PublishContext,
  closure: GraphClosure,
  index: CentralIndex,
): Promise<Planned[] | GraphTeamBlocked> {
  const plans: Planned[] = [];
  for (const entry of closure.entries) {
    const plan = await planEntry(ctx, entry, index);
    if ("blocked" in plan) {
      return plan;
    }
    plans.push(plannedOf(ctx, entry, plan));
  }
  return plans;
}

/** 载荷里重名的本地图（两张同名图同批发出去 server 必拒）：发布前就拦 */
function duplicatedNames(plans: Planned[]): string[] {
  const names = plans
    .filter((p) => p.plan.kind === "publish")
    .map((p) => p.entry.name);
  return [...new Set(names.filter((name, i) => names.indexOf(name) !== i))];
}

// ─── 发布：执行 ───

/** 引用边：批内新发布的用 clientKey，已在中心的用 refCentralId（P-12） */
function publishRefOf(
  ref: LocalRef,
  centralOf: (localId: number) => string | null,
): GraphLibraryPublishRef {
  const refCentralId = centralOf(ref.localRefId);
  return refCentralId
    ? { nodeId: ref.nodeId, refName: ref.refName, refCentralId }
    : {
        nodeId: ref.nodeId,
        refName: ref.refName,
        clientKey: String(ref.localRefId),
      };
}

/** 本地 id → 它映射的中心条目 id（没映射回 null）：引用边与同步载荷都按它换算 */
function rowCentralOf(rows: RowCache): (localId: number) => string | null {
  return (localId) => rows.get(localId)?.centralId ?? null;
}

/** 载荷条目：落库的图原文原样进载荷，不重新序列化 */
function publishEntryOf(
  ctx: PublishContext,
  p: Planned,
): GraphLibraryPublishEntry {
  const centralOf = rowCentralOf(ctx.rows);
  const { entry } = p;
  return {
    clientKey: String(entry.localId),
    name: entry.name,
    description: entry.description,
    graphJson: entry.graphJson,
    refs: entry.refs.map((ref) => publishRefOf(ref, centralOf)),
  };
}

/** server 回 NAME_TAKEN 只当竞态兜底：再 list 一次，报载荷里撞名的条目 */
async function nameTakenBackstop(
  ctx: PublishContext,
  batch: Planned[],
): Promise<GraphTeamBlocked> {
  const taken = new Set(
    (await listCentral(ctx.remote, ctx.connId)).map((entry) => entry.name),
  );
  const names = batch.map((p) => p.entry.name).filter((n) => taken.has(n));
  if (names.length === 0) {
    throw new Error(
      "团队工作流库发布失败：名称已被占用（GRAPH_LIB_NAME_TAKEN）",
    );
  }
  return blockOf("GRAPH_LIB_NAME_TAKEN", names);
}

async function landPublishedOne(
  ctx: PublishContext,
  p: Planned,
  item: { centralId: string; version: number },
): Promise<GraphTeamLink> {
  await mirror(ctx, p.row, {
    centralId: item.centralId,
    centralVersion: item.version,
    lastSyncedLocalVersion: p.row.version,
  });
  return { localId: p.row.id, centralId: item.centralId };
}

/** 发布回包的条目清单：data 不是 { items: [] } 形状按远端失败抛（照 listCentral 守 list） */
function publishItemsOf(
  envelope: Envelope,
): GraphLibraryPublishResult["items"] {
  const result = requireData<GraphLibraryPublishResult>(envelope, "发布");
  if (!Array.isArray(result?.items)) {
    throw new Error("团队工作流库发布回包不是条目清单");
  }
  return result.items;
}

/** 回包逐条落镜像列（中心 id / 中心版本 / 本地 version）；回包缺条目即意外失败 */
async function landPublished(
  ctx: PublishContext,
  batch: Planned[],
  items: GraphLibraryPublishResult["items"],
): Promise<GraphTeamLink[]> {
  const byKey = new Map(items.map((item) => [item.clientKey, item]));
  const links: GraphTeamLink[] = [];
  for (const p of batch) {
    const item = byKey.get(String(p.row.id));
    if (!item) {
      throw new Error(`发布回包缺少条目 ${p.row.id}`);
    }
    links.push(await landPublishedOne(ctx, p, item));
  }
  return links;
}

function requestPublish(
  ctx: PublishContext,
  payload: GraphLibraryPublishPayload,
): Promise<Envelope> {
  return ctx.remote.request(
    ctx.connId,
    "POST",
    ENDPOINTS.graphLibrary.publish,
    payload,
  );
}

/** 一批载荷发 publish；NAME_TAKEN 走竞态兜底；成功后逐条落镜像列 */
async function publishBatch(
  ctx: PublishContext,
  plans: Planned[],
): Promise<{ published: GraphTeamLink[] } | GraphTeamBlocked> {
  const batch = plans.filter((p) => p.plan.kind === "publish");
  if (batch.length === 0) {
    return { published: [] };
  }
  const entries = batch.map((p) => publishEntryOf(ctx, p));
  const envelope = await requestPublish(ctx, { entries });
  if (isNameTaken(envelope)) {
    return nameTakenBackstop(ctx, batch);
  }
  return {
    published: await landPublished(ctx, batch, publishItemsOf(envelope)),
  };
}

/** 子图 sync 的两种可预期失败各对应一个阻断码 */
function syncBlockCode(
  outcome: Exclude<SyncOutcome, { type: "ok" | "notFound" }>,
): GraphTeamBlockCode {
  return outcome.type === "conflict"
    ? "GRAPH_LIB_SUBGRAPH_CONFLICT"
    : "GRAPH_LIB_NAME_TAKEN";
}

/** sync 撞 404 后的分流（发布前的子图 sync 与同步通道共用，终审 B8）：先重列中心
 *  列表——这张图自己的中心条目确实没了 → { detached: true }（调用方清三列，§7.4）；
 *  还在就是它引用的子图在中心没了 → 按本地图名报缺；自己与被引用的都还在 list 里
 *  （解释不通的 404）→ 当意外失败抛。不把「被引用的目标没了」误当「自己被删」去 detach */
async function settleSyncNotFound(
  call: { remote: Remote; connId: string },
  row: GraphRow,
  refs: readonly LocalRef[],
  rows: RowCache,
): Promise<{ detached: true } | GraphTeamBlocked> {
  const listed = new Set(
    (await listCentral(call.remote, call.connId)).map((entry) => entry.id),
  );
  if (!listed.has(row.centralId as string)) {
    return { detached: true };
  }
  const missing = missingSubNames(refs, rows, listed);
  if (missing.length === 0) {
    throw new Error("团队工作流库条目不存在（GRAPH_LIB_NOT_FOUND）");
  }
  return blockOf("GRAPH_LIB_CLOSURE_MISSING", missing);
}

/** 这张图引用的、中心条目已不在的被引图（名字用本地图名） */
function missingSubNames(
  refs: readonly LocalRef[],
  rows: RowCache,
  listed: Set<string>,
): string[] {
  return refs.flatMap((ref) => {
    const target = rows.get(ref.localRefId) ?? null;
    return target?.centralId && !listed.has(target.centralId)
      ? [target.name]
      : [];
  });
}

/** 发布前替一张改过的已映射子图 sync：成功 → 对齐；冲突 / 同名 → 整次发布阻断；
 *  404 → 重列分流（settleSyncNotFound）：它的中心条目确实没了才 detach、转按未发布
 *  进载荷；还在就是它引用的子图在中心没了——按名阻断，这一行不动 */
async function syncBeforePublish(
  ctx: PublishContext,
  p: Planned,
): Promise<GraphTeamBlocked | null> {
  const { row, entry } = p;
  const payload = syncPayloadOf(row, entry.refs, rowCentralOf(ctx.rows));
  const outcome = await requestSync(ctx.remote, ctx.connId, payload);
  if (outcome.type === "ok") {
    await mirror(ctx, row, alignedAt(row, outcome.version));
    return null;
  }
  if (outcome.type === "notFound") {
    const settled = await settleSyncNotFound(ctx, row, entry.refs, ctx.rows);
    if ("detached" in settled) {
      await mirror(ctx, row, PURE_LOCAL);
      p.plan = { kind: "publish" };
      return null;
    }
    return settled;
  }
  return blockOf(syncBlockCode(outcome), [entry.name]);
}

/** 这张要 sync 的图引用了同批待发布的图（它的 sync 只能排到 publish 之后） */
function dependsOnBatch(ctx: PublishContext, p: Planned): boolean {
  return p.entry.refs.some(
    (ref) => ctx.planOf.get(ref.localRefId)?.plan.kind === "publish",
  );
}

/** 改过的已映射子图又引用同批待发布的图：它的 sync 得等 publish 之后——图已在
 *  中心、本地已落列，这一步失败只能抛（带子图名），不吞成「发布成功」 */
async function syncAfterPublish(
  ctx: PublishContext,
  p: Planned,
): Promise<void> {
  const payload = syncPayloadOf(p.row, p.entry.refs, rowCentralOf(ctx.rows));
  const outcome = await requestSync(ctx.remote, ctx.connId, payload);
  if (outcome.type !== "ok") {
    const why = describeSyncFailure(outcome);
    throw new Error(
      `子工作流「${p.entry.name}」同步失败（${why}），请单独执行「同步到团队」`,
    );
  }
  await mirror(ctx, p.row, alignedAt(p.row, outcome.version));
}

/** 改过的已映射子图分两拨：不依赖同批待发布条目的排在 publish 之前（撞冲突 /
 *  同名时整次发布零写入）；引用了同批待发布条目的只能等 publish 之后 */
async function syncPlannedEntries(
  ctx: PublishContext,
  plans: Planned[],
  afterPublish: boolean,
): Promise<GraphTeamBlocked | null> {
  for (const p of plans) {
    if (p.plan.kind !== "sync" || dependsOnBatch(ctx, p) !== afterPublish) {
      continue;
    }
    if (afterPublish) {
      await syncAfterPublish(ctx, p);
    } else {
      const block = await syncBeforePublish(ctx, p);
      if (block) {
        return block;
      }
    }
  }
  return null;
}

/** 复用中心既有条目的那些成员（进 reused，不进载荷） */
function reusedOf(plans: Planned[]): GraphTeamLink[] {
  return plans
    .filter((p) => p.plan.kind === "reuse")
    .map((p) => ({ localId: p.row.id, centralId: p.row.centralId as string }));
}

/** 执行发布。常规次序：子图 sync 排在 publish 之前（撞冲突时整次发布零写入）；
 *  引用了同批待发布条目的 sync 只能 publish 在前、sync 在后（分拨见 syncPlannedEntries） */
async function runPublish(
  ctx: PublishContext,
  plans: Planned[],
): Promise<GraphTeamPublishOutcome | GraphTeamBlocked> {
  const block = await syncPlannedEntries(ctx, plans, false);
  if (block) {
    return block;
  }
  const batch = await publishBatch(ctx, plans);
  if ("blocked" in batch) {
    return batch;
  }
  await syncPlannedEntries(ctx, plans, true);
  return { published: batch.published, reused: reusedOf(plans) };
}

/** list 恰一次（P-9；NAME_TAKEN 兜底那一次另算）→ 逐成员定计划 → 批内重名先拦 → 执行 */
async function alignAndPublish(
  ctx: PublishContext,
  closure: GraphClosure,
): Promise<GraphTeamPublishResult> {
  const index = indexBy(await listCentral(ctx.remote, ctx.connId));
  const planned = await planAll(ctx, closure, index);
  if ("blocked" in planned) {
    return planned;
  }
  const duplicated = duplicatedNames(planned);
  if (duplicated.length > 0) {
    return blockOf("GRAPH_LIB_NAME_TAKEN", duplicated);
  }
  ctx.planOf = new Map(planned.map((p) => [p.row.id, p]));
  return runPublish(ctx, planned);
}

/** 根图未关联 → 闭包（不闭合即阻断）→ 密钥闸（只在未确认的那一调上）→ 对齐并发布 */
async function publishFlow(
  ctx: PublishContext,
  graphId: number,
  confirmed: boolean,
): Promise<GraphTeamPublishResult> {
  const closure = await loadLocalClosure(graphId, ctx.userId, ctx.rows);
  const block = closureBlock(closure);
  if (block) {
    return block;
  }
  const hits = confirmed ? [] : secretHitsOf(closure);
  return hits.length > 0
    ? { needSecretConfirm: hits }
    : alignAndPublish(ctx, closure);
}

/** 根图须是本人名下且未关联（已关联的走同步）；码消息，渲染层按码映射文案（P-64） */
async function requireUnmappedRoot(
  graphId: number,
  userId: number,
): Promise<GraphRow> {
  const root = await readOwnedGraph(graphId, userId);
  if (!root) {
    throw notFoundError();
  }
  if (root.centralId !== null) {
    throw new Error("GRAPH_LIB_ALREADY_MIRRORED");
  }
  return root;
}

function publishContextOf(
  userId: number,
  connId: string,
  remote: Remote,
  root: GraphRow,
): PublishContext {
  return {
    userId,
    connId,
    remote,
    sink: new MirrorSink(userId),
    rows: new Map([[root.id, root]]),
    planOf: new Map(),
  };
}

/** 编排期间镜像列写过就广播图清单变了（阻断 / 失败路径上落过的列同样要刷新） */
async function withGraphsChanged<T>(
  sink: MirrorSink,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } finally {
    if (sink.touched) {
      notifyGraphsChanged();
    }
  }
}

async function publishToTeam(
  userId: number,
  input: unknown,
  remote: Remote,
  confirmed: boolean,
): Promise<GraphTeamPublishResult> {
  const graphId = requirePositiveInt(field(input, "graphId"), "graphId");
  const connId = requireText(field(input, "connId"), "connId");
  const root = await requireUnmappedRoot(graphId, userId);
  const ctx = publishContextOf(userId, connId, remote, root);
  return withGraphsChanged(ctx.sink, () =>
    publishFlow(ctx, graphId, confirmed),
  );
}

// ─── 拉取 ───

interface CentralClosure {
  details: Map<string, GraphLibraryDetail>;
  /** 取到的次序（根在前） */
  order: string[];
  /** 落地次序：依赖在前、根在最后 */
  postOrder: string[];
}

type CentralFetch =
  | { ok: true; closure: CentralClosure }
  | { ok: false; block: GraphTeamBlocked };

/** 深度优先取依赖闭包时的行走状态 */
interface CentralWalk {
  remote: Remote;
  connId: string;
  state: CentralClosure;
  /** 灰集：当前路径上的条目 */
  onPath: Set<string>;
}

/** refsJson 逐条合规才认——引用改写不了就不落地（落了会跑错图） */
function storedCentralRefsOf(
  detail: GraphLibraryDetail,
): GraphLibraryStoredRef[] {
  const parsed = parseRefsJson(detail);
  if (!Array.isArray(parsed)) {
    throw new Error(`中心条目 ${detail.id} 的引用边（refsJson）不是数组`);
  }
  return parsed.map((item) => {
    if (!isStoredRef(item)) {
      throw new Error(
        `中心条目 ${detail.id} 的引用边（refsJson）有条目缺 nodeId / refCentralId`,
      );
    }
    return item;
  });
}

/** refsJson 不是合法 JSON 是不变量违约（server 写入时按协议键序重建）——带条目 id 抛 */
function parseRefsJson(detail: GraphLibraryDetail): unknown {
  try {
    return JSON.parse(detail.refsJson);
  } catch (e) {
    throw new Error(`中心条目 ${detail.id} 的引用边（refsJson）不是合法 JSON`, {
      cause: e,
    });
  }
}

function isStoredRef(item: unknown): item is GraphLibraryStoredRef {
  if (typeof item !== "object" || item === null) {
    return false;
  }
  const { nodeId, refCentralId } = item as Record<string, unknown>;
  return typeof nodeId === "string" && typeof refCentralId === "string";
}

function namesInOrder(state: CentralClosure): string[] {
  return state.order.map(
    (id) => (state.details.get(id) as GraphLibraryDetail).name,
  );
}

/** 一次访问的目标：中心条目 id + 指向它的那条引用边的名字（根图没有入边，refName 为空） */
interface CentralTarget {
  centralId: string;
  refName: string;
}

/** 取不到的条目：根缺是 NOT_FOUND 带 id；依赖缺是 CLOSURE_MISSING 带引用边的名字
 *  （设计 §6.4.1「带中心条目名」——server 不给名，用引用方给这条边起的 refName；边没名字才退回 id） */
function centralMissingBlock(
  target: CentralTarget,
  isRoot: boolean,
): GraphTeamBlocked {
  if (isRoot) {
    return blockOf("GRAPH_LIB_NOT_FOUND", [target.centralId]);
  }
  return blockOf("GRAPH_LIB_CLOSURE_MISSING", [
    target.refName || target.centralId,
  ]);
}

/** 深度优先取依赖闭包：回边（指回当前路径上的条目）= 环；缺一条即中止 */
async function visitCentral(
  walk: CentralWalk,
  target: CentralTarget,
  isRoot: boolean,
): Promise<GraphTeamBlocked | null> {
  const { centralId } = target;
  const { state } = walk;
  if (walk.onPath.has(centralId)) {
    return blockOf("GRAPH_LIB_CLOSURE_CYCLE", namesInOrder(state));
  }
  if (state.details.has(centralId)) {
    return null;
  }
  const envelope = await getCentral(walk.remote, walk.connId, centralId);
  return isCentralNotFound(envelope)
    ? centralMissingBlock(target, isRoot)
    : enterCentral(walk, centralId, envelope);
}

/** 逐条引用边往下走（依赖先于被引用方入 postOrder）；任一条带回阻断即整组中止 */
async function visitDeps(
  walk: CentralWalk,
  detail: GraphLibraryDetail,
): Promise<GraphTeamBlocked | null> {
  for (const ref of storedCentralRefsOf(detail)) {
    const block = await visitCentral(
      walk,
      { centralId: ref.refCentralId, refName: ref.refName },
      false,
    );
    if (block) {
      return block;
    }
  }
  return null;
}

async function enterCentral(
  walk: CentralWalk,
  centralId: string,
  envelope: Envelope,
): Promise<GraphTeamBlocked | null> {
  const detail = requireData<GraphLibraryDetail>(envelope, "读取");
  const { state } = walk;
  state.details.set(centralId, detail);
  state.order.push(centralId);
  walk.onPath.add(centralId);
  const block = await visitDeps(walk, detail);
  if (block) {
    return block;
  }
  walk.onPath.delete(centralId);
  state.postOrder.push(centralId);
  return null;
}

async function fetchCentralClosure(
  remote: Remote,
  connId: string,
  rootId: string,
): Promise<CentralFetch> {
  const walk: CentralWalk = {
    remote,
    connId,
    state: { details: new Map(), order: [], postOrder: [] },
    onPath: new Set(),
  };
  const block = await visitCentral(
    walk,
    { centralId: rootId, refName: "" },
    true,
  );
  return block ? { ok: false, block } : { ok: true, closure: walk.state };
}

/** 落地前的体检：引用边得对得上图里的 subflow / iterate 节点——对不上的整组不
 *  落地（坏包不落地，§6.4.3）。引用目标在不在本地要落地时才知道，这里不查 */
function badEdgesOf(closure: CentralClosure): string[] {
  return [...closure.details.values()].flatMap(
    (detail) =>
      rewriteGraphRefs(detail.graphJson, storedCentralRefsOf(detail), () => 0)
        .unresolved,
  );
}

/** 体检结论：有对不上的边 → 回 CLOSURE_MISSING 带指认；没有 → null，照常落地 */
function badEdgeBlock(closure: CentralClosure): GraphTeamBlocked | null {
  const badEdges = badEdgesOf(closure);
  return badEdges.length > 0
    ? blockOf("GRAPH_LIB_CLOSURE_MISSING", badEdges)
    : null;
}

/** 落地后的一张图（重绑清单的输入） */
interface Landed {
  localId: number;
  created: boolean;
  aligned: boolean;
  centralId: string;
  name: string;
  graphJson: string;
}

interface TeamLibraryDeps {
  createGraph(
    p: GraphCreateParams,
    userId: number,
    source: "import",
  ): Promise<GraphRecord>;
  updateGraph(
    id: number,
    p: GraphUpdateParams,
    userId: number,
    source: "import",
  ): Promise<GraphRecord>;
}

type LandedRecord = {
  id: number;
  version: number;
  created: boolean;
  /** true = 镜像本就对齐、这一行没动（P-40：不写行、不写镜像列） */
  aligned: boolean;
};

/** 落地一张图的输入：归谁、中心条目、改写后的图原文 */
interface LandingInput {
  userId: number;
  detail: GraphLibraryDetail;
  graphJson: string;
}

/** 已有镜像行：除 id / version 外还要看镜像记的两版（P-40 的对齐判定）；name 给
 *  覆盖闸预检报名字用（本机行名） */
interface MirrorRow {
  id: number;
  name: string;
  version: number;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
}

function landParamsOf(
  detail: GraphLibraryDetail,
  graphJson: string,
): GraphCreateParams {
  return {
    name: detail.name,
    description: detail.description ?? undefined,
    graphJson,
  };
}

/** 本地有没有这条中心条目的镜像行（v23 唯一索引 (userId, centralId)） */
function findMirror(
  userId: number,
  centralId: string,
): Promise<MirrorRow | null> {
  return prisma.graphDefinition.findUnique({
    where: { userId_centralId: { userId, centralId } },
    select: {
      id: true,
      name: true,
      version: true,
      centralVersion: true,
      lastSyncedLocalVersion: true,
    },
  });
}

/** 覆盖闸预检（P-62）的结论：闭包成员（根在前）里本地有未同步改动的镜像行名字，
 *  以及每个镜像行当时的本地 version（落地前重读对号） */
interface MirrorPrecheck {
  changed: string[];
  versions: Map<string, number>;
}

/** 预检闭包成员在本机的镜像行：lastSyncedLocalVersion ≠ version 即「本地有未同步
 *  改动」（与渲染层的 localChanged 同一判定）——名字进 changed；记下每个镜像行的
 *  version，堵「拉取途中有保存」的窗口 */
async function precheckMirrors(
  userId: number,
  closure: CentralClosure,
): Promise<MirrorPrecheck> {
  const precheck: MirrorPrecheck = { changed: [], versions: new Map() };
  for (const centralId of closure.order) {
    const mirror = await findMirror(userId, centralId);
    if (!mirror) {
      continue;
    }
    precheck.versions.set(centralId, mirror.version);
    if (mirror.lastSyncedLocalVersion !== mirror.version) {
      precheck.changed.push(mirror.name);
    }
  }
  return precheck;
}

/** 落地前重读到的镜像行与预检记的 version 不一致 = 预检之后、落地之前有人保存了
 *  这张图：抛码不覆盖。之前已落地的闭包成员不回退（它们的行已是中心内容、镜像列
 *  也写了）——用户重试时预检会按新状态再问一次 */
function assertUnchangedSincePrecheck(
  ctx: PullContext,
  centralId: string,
  mirror: { version: number },
): void {
  const prechecked = ctx.prechecked.get(centralId);
  if (prechecked !== undefined && prechecked !== mirror.version) {
    throw new Error("GRAPH_LIB_LOCAL_CHANGED_DURING_PULL");
  }
}

/** 镜像已对齐（P-40）：中心版本就是镜像记的那一版，本地自那次同步后也没改过 */
function isAligned(mirror: MirrorRow, detail: GraphLibraryDetail): boolean {
  return (
    mirror.centralVersion === detail.version &&
    mirror.lastSyncedLocalVersion === mirror.version
  );
}

/** 已有镜像：本就对齐就不动它（不重写行、不刷镜像列）；否则就地更新 */
async function landExisting(
  landing: LandingInput,
  mirror: MirrorRow,
  deps: TeamLibraryDeps,
): Promise<LandedRecord> {
  if (isAligned(mirror, landing.detail)) {
    return {
      id: mirror.id,
      version: mirror.version,
      created: false,
      aligned: true,
    };
  }
  return updateMirrorGraph(landing, mirror, deps);
}

/** 已有镜像：经仓库的 updateGraph 就地更新（带乐观锁 version，来源 import） */
async function updateMirrorGraph(
  landing: LandingInput,
  mirror: { id: number; version: number },
  deps: TeamLibraryDeps,
): Promise<LandedRecord> {
  const { userId, detail, graphJson } = landing;
  const record = await deps.updateGraph(
    mirror.id,
    { ...landParamsOf(detail, graphJson), version: mirror.version },
    userId,
    "import",
  );
  return {
    id: record.id,
    version: record.version,
    created: false,
    aligned: false,
  };
}

/** Prisma 的唯一约束冲突（P2002）；消息兜一层——适配器层的错误不一定带 code */
function isUniqueViolation(e: unknown): boolean {
  if (typeof e !== "object" || e === null) {
    return false;
  }
  const code = (e as { code?: unknown }).code;
  return (
    code === "P2002" ||
    /UNIQUE constraint failed/i.test(String((e as Error).message))
  );
}

/** 建行撞 (userId, centralId) 唯一索引（P-22）：重读后改走已有镜像；重读仍没有或
 *  不是唯一冲突 → 原样抛。注意 createGraph 那一刻还不带 centralId，今天这条索引
 *  不会在建行时命中——真正会撞的是随后写镜像列那一步（landAfterMirrorRace） */
async function landAfterRace(
  e: unknown,
  landing: LandingInput,
  ctx: PullContext,
): Promise<LandedRecord> {
  const raced = isUniqueViolation(e)
    ? await findMirror(landing.userId, landing.detail.id)
    : null;
  if (!raced) {
    throw e;
  }
  return landExisting(landing, raced, ctx.deps);
}

/** 新建行的落地记录 */
function freshRecord(record: GraphRecord): LandedRecord {
  return {
    id: record.id,
    version: record.version,
    created: true,
    aligned: false,
  };
}

/** 没有镜像 → 新建本地行（来源 import）；撞唯一索引交 landAfterRace */
async function createMirrorGraph(
  landing: LandingInput,
  ctx: PullContext,
): Promise<LandedRecord> {
  const { userId, detail, graphJson } = landing;
  try {
    const record = await ctx.deps.createGraph(
      landParamsOf(detail, graphJson),
      userId,
      "import",
    );
    return freshRecord(record);
  } catch (e) {
    return landAfterRace(e, landing, ctx);
  }
}

/** 落一张图：本地没有这条中心条目的镜像 → 新建；已有 → 预检后没被改过才动它
 *  （对齐就不动、否则就地更新，本地 id 不变） */
async function landEntry(
  landing: LandingInput,
  ctx: PullContext,
): Promise<LandedRecord> {
  const existing = await findMirror(landing.userId, landing.detail.id);
  if (!existing) {
    return createMirrorGraph(landing, ctx);
  }
  assertUnchangedSincePrecheck(ctx, landing.detail.id, existing);
  return landExisting(landing, existing, ctx.deps);
}

/** 删掉这一路刚建、还没写镜像列就撞了唯一索引的孤儿行：连它那第 1 版版本行一起
 *  （createGraph 落库后记的；SQLite 无外键，级联清单照 graph.repo 的 deleteGraph——
 *  但这张行刚建，没有 run / webhook / 任务引用，不必走那套引用检查） */
async function discardOrphanGraph(
  userId: number,
  graphId: number,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.graphDefinitionVersion.deleteMany({ where: { graphId } });
    await tx.graphDefinition.deleteMany({ where: { id: graphId, userId } });
  });
}

/** 写镜像列撞 (userId, centralId) 唯一索引 = 另一路并发拉取刚为同一条中心条目建了
 *  行并先写了列（P-22 / 终审 B5：唯一索引在这一步命中，不在建行时）：删掉刚建的
 *  孤儿行，重读后改走已有镜像（对齐就不动、否则就地更新）。重读仍没有 → 原样抛 */
async function landAfterMirrorRace(
  e: unknown,
  landing: LandingInput,
  orphan: LandedRecord,
  ctx: PullContext,
): Promise<LandedRecord> {
  await discardOrphanGraph(landing.userId, orphan.id);
  ctx.sink.noteChanged();
  const raced = await findMirror(landing.userId, landing.detail.id);
  if (!raced) {
    throw e;
  }
  return landWithMirror(
    landing,
    await landExisting(landing, raced, ctx.deps),
    ctx,
  );
}

/** 动了行的才写镜像列（中心 id / 中心版本 / 本地 version）；新建行的写列撞唯一索引
 *  交 landAfterMirrorRace */
async function landWithMirror(
  landing: LandingInput,
  record: LandedRecord,
  ctx: PullContext,
): Promise<LandedRecord> {
  if (record.aligned) {
    return record;
  }
  try {
    await ctx.sink.set(
      record.id,
      pulledMirrorOf(landing.detail, record.version),
    );
  } catch (e) {
    if (!record.created || !isUniqueViolation(e)) {
      throw e;
    }
    return landAfterMirrorRace(e, landing, record, ctx);
  }
  return record;
}

type OneLanding =
  { ok: true; landed: Landed } | { ok: false; unresolved: string[] };

/** 落地后的镜像三列：中心 id / 中心版本 / 本地 version */
function pulledMirrorOf(
  detail: GraphLibraryDetail,
  localVersion: number,
): Mirror {
  return {
    centralId: detail.id,
    centralVersion: detail.version,
    lastSyncedLocalVersion: localVersion,
  };
}

function landedOf(
  detail: GraphLibraryDetail,
  record: LandedRecord,
  graphJson: string,
): Landed {
  return {
    localId: record.id,
    created: record.created,
    aligned: record.aligned,
    centralId: detail.id,
    name: detail.name,
    graphJson,
  };
}

/** 拉取落地期间的共享状态 */
interface PullContext {
  userId: number;
  deps: TeamLibraryDeps;
  sink: MirrorSink;
  /** refCentralId → 本地 id（此前落下的依赖） */
  localOf: Map<string, number>;
  /** 覆盖闸预检记下的每个镜像行当时的本地 version（centralId → version，P-62） */
  prechecked: ReadonlyMap<string, number>;
}

/** 把中心条目的 graphJson 按「refCentralId → 本地 id」改写引用边；对不上的边原样回传 */
function rewriteOne(ctx: PullContext, detail: GraphLibraryDetail) {
  return rewriteGraphRefs(
    detail.graphJson,
    storedCentralRefsOf(detail),
    (id) => ctx.localOf.get(id) ?? null,
  );
}

/** 落地一张：改写引用边（映射表是此前落下的依赖）→ 经写入口落库 + 写镜像列
 *  （已对齐的镜像不重写，P-40）→ 映射表记下它的本地 id（被引用方改写要用） */
async function landOne(
  ctx: PullContext,
  detail: GraphLibraryDetail,
): Promise<OneLanding> {
  const rewritten = rewriteOne(ctx, detail);
  if (rewritten.unresolved.length > 0) {
    return { ok: false, unresolved: rewritten.unresolved };
  }
  const landing = {
    userId: ctx.userId,
    detail,
    graphJson: rewritten.graphJson,
  };
  const record = await landWithMirror(
    landing,
    await landEntry(landing, ctx),
    ctx,
  );
  ctx.localOf.set(detail.id, record.id);
  return { ok: true, landed: landedOf(detail, record, rewritten.graphJson) };
}

type Landing =
  { ok: true; landed: Landed[] } | { ok: false; block: GraphTeamBlocked };

/** 后序落地：依赖先于被引用方；任一张的引用边对不上即整组按缺失阻断 */
async function landClosure(
  ctx: PullContext,
  closure: CentralClosure,
): Promise<Landing> {
  const landed: Landed[] = [];
  for (const id of closure.postOrder) {
    const detail = closure.details.get(id) as GraphLibraryDetail;
    const one = await landOne(ctx, detail);
    if (!one.ok) {
      return {
        ok: false,
        block: blockOf("GRAPH_LIB_CLOSURE_MISSING", one.unresolved),
      };
    }
    landed.push(one.landed);
  }
  return { ok: true, landed };
}

/** 被引用的本地 id 全集（模型 / 服务商 / 数据源） */
interface ReferencedIds {
  model: Set<number>;
  provider: Set<number>;
  dataSource: Set<number>;
}

/** 只记不查的 lookup：把问到的 id 记进对应的集合 */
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

/** 先拿「记录型」lookup 扫一遍，收集落地图引用到的全部本地 id——规则表只有
 *  scanRebindNeeded 知道，这里不抄第二份 */
function collectReferences(landed: Landed[]): ReferencedIds {
  const refs: ReferencedIds = {
    model: new Set(),
    provider: new Set(),
    dataSource: new Set(),
  };
  const recording = recordingLookup(refs);
  for (const graph of landed) {
    scanRebindNeeded(graph.graphJson, recording);
  }
  return refs;
}

const idsOf = (rows: Array<{ id: number }>) => new Set(rows.map((r) => r.id));

/** model 没有 userId 列，经所属 provider 过滤（model.repo listAll 先例） */
async function existingModelIds(
  userId: number,
  ids: Set<number>,
): Promise<Set<number>> {
  if (ids.size === 0) {
    return new Set();
  }
  const providers = await prisma.provider.findMany({
    where: { userId },
    select: { id: true },
  });
  const models = await prisma.model.findMany({
    where: {
      id: { in: [...ids] },
      providerId: { in: providers.map((p) => p.id) },
    },
    select: { id: true },
  });
  return idsOf(models);
}

type IdRows = Array<{ id: number }>;
type OwnedIdArgs = {
  where: { id: { in: number[] }; userId: number };
  select: { id: true };
};

/** provider / dataSourceConfig 同形：被引用 id 里本人名下存在的那些（空集不查询） */
async function ownedIds(
  userId: number,
  ids: Set<number>,
  findMany: (args: OwnedIdArgs) => Promise<IdRows>,
): Promise<Set<number>> {
  if (ids.size === 0) {
    return new Set();
  }
  return idsOf(
    await findMany({
      where: { id: { in: [...ids] }, userId },
      select: { id: true },
    }),
  );
}

/** 被引用的 id 一次问清「本人名下有没有」（三张表各至多一次查询） */
async function loadRebindLookup(
  userId: number,
  refs: ReferencedIds,
): Promise<RebindLookup> {
  const [models, providers, dataSources] = await Promise.all([
    existingModelIds(userId, refs.model),
    ownedIds(userId, refs.provider, (a) => prisma.provider.findMany(a)),
    ownedIds(userId, refs.dataSource, (a) =>
      prisma.dataSourceConfig.findMany(a),
    ),
  ]);
  return {
    hasModel: (id) => models.has(id),
    hasProvider: (id) => providers.has(id),
    hasDataSource: (id) => dataSources.has(id),
  };
}

function rebindHitsOf(
  landed: Landed[],
  lookup: RebindLookup,
): GraphTeamRebindHit[] {
  return landed.flatMap((graph) =>
    scanRebindNeeded(graph.graphJson, lookup).map((hit) => ({
      graphId: graph.localId,
      graphName: graph.name,
      ...hit,
    })),
  );
}

function pulledOf(landed: Landed[]): GraphTeamPulled[] {
  return landed.map((g) => ({
    localId: g.localId,
    centralId: g.centralId,
    created: g.created,
    aligned: g.aligned,
  }));
}

/** 落地闭包 → 扫重绑清单；镜像列写过就广播 */
async function landAndScan(
  ctx: PullContext,
  closure: CentralClosure,
): Promise<GraphTeamPullResult> {
  return withGraphsChanged(ctx.sink, async () => {
    const landing = await landClosure(ctx, closure);
    if (!landing.ok) {
      return landing.block;
    }
    const lookup = await loadRebindLookup(
      ctx.userId,
      collectReferences(landing.landed),
    );
    return {
      pulled: pulledOf(landing.landed),
      rebind: rebindHitsOf(landing.landed, lookup),
    };
  });
}

function pullContextOf(
  userId: number,
  deps: TeamLibraryDeps,
  prechecked: ReadonlyMap<string, number>,
): PullContext {
  return {
    userId,
    deps,
    sink: new MirrorSink(userId),
    localOf: new Map(),
    prechecked,
  };
}

/** 闭包里要过 validateGraph 的条目（根在前，取到的每个恰一次） */
function centralGraphsOf(closure: CentralClosure): GraphLibraryDetail[] {
  return closure.order.map(
    (id) => closure.details.get(id) as GraphLibraryDetail,
  );
}

/** 拉取入参：mirrorGraphId 可选——根条目在中心已删时，用它指明要 detach 的本地镜像行；
 *  confirmOverwrite 可选——闭包成员的本机镜像有未同步改动时，带了 true 才覆盖（P-62） */
interface PullRequest {
  centralId: string;
  connId: string;
  mirrorGraphId?: number;
  confirmOverwrite: boolean;
}

function pullRequestOf(input: unknown): PullRequest {
  return {
    centralId: requireText(field(input, "centralId"), "centralId"),
    connId: requireText(field(input, "connId"), "connId"),
    mirrorGraphId: optionalPositiveInt(
      field(input, "mirrorGraphId"),
      "mirrorGraphId",
    ),
    confirmOverwrite: optionalBoolean(
      field(input, "confirmOverwrite"),
      "confirmOverwrite",
    ),
  };
}

/** 根条目不在中心了（只有根缺才回 NOT_FOUND）：调用方指明了镜像行、且它确是本人名下这条
 *  中心条目的镜像 → 清三列 detach（§7.4，与同步撞 404 同款）；其余情形一律原样回
 *  NOT_FOUND、什么都不写（依赖缺失的 CLOSURE_MISSING 也不走这里） */
async function settleMissingRoot(
  userId: number,
  block: GraphTeamBlocked,
  request: PullRequest,
): Promise<GraphTeamPullResult> {
  if (
    block.blocked.code !== "GRAPH_LIB_NOT_FOUND" ||
    request.mirrorGraphId === undefined
  ) {
    return block;
  }
  const mirror = await readOwnedGraph(request.mirrorGraphId, userId);
  if (!mirror || mirror.centralId !== request.centralId) {
    return block;
  }
  const sink = new MirrorSink(userId);
  await withGraphsChanged(sink, () => sink.set(mirror.id, PURE_LOCAL));
  return { detached: true };
}

/** 拉取：取中心闭包 → 坏边体检 → 整组过 validateGraph（落任何行之前）→ 覆盖闸预检
 *  （本机镜像有未同步改动且没带 confirmOverwrite 就回 needOverwriteConfirm，什么都不
 *  写）→ 后序落地 → 重绑清单 */
async function pullFromTeam(
  userId: number,
  input: unknown,
  remote: Remote,
  deps: TeamLibraryDeps,
): Promise<GraphTeamPullResult> {
  const request = pullRequestOf(input);
  const { connId, centralId } = request;
  const fetched = await fetchCentralClosure(remote, connId, centralId);
  if (!fetched.ok) {
    return settleMissingRoot(userId, fetched.block, request);
  }
  const badEdges = badEdgeBlock(fetched.closure);
  if (badEdges) {
    return badEdges;
  }
  assertCentralGraphsValid(centralGraphsOf(fetched.closure));
  const precheck = await precheckMirrors(userId, fetched.closure);
  if (precheck.changed.length > 0 && !request.confirmOverwrite) {
    return { needOverwriteConfirm: { names: precheck.changed } };
  }
  return landAndScan(
    pullContextOf(userId, deps, precheck.versions),
    fetched.closure,
  );
}

// ─── 同步 ───

interface SyncContext {
  userId: number;
  connId: string;
  remote: Remote;
  sink: MirrorSink;
  root: GraphRow;
  closure: GraphClosure;
  rootEntry: LocalEntry;
  rows: RowCache;
}

/** 根图引用的本地图里没发布的（P-11：sync 不级联发布） */
function unpublishedSubNames(ctx: SyncContext): string[] {
  return ctx.rootEntry.refs.flatMap((ref) => {
    const target = ctx.rows.get(ref.localRefId) ?? null;
    return target && target.centralId === null ? [target.name] : [];
  });
}

/** sync 撞 404：分流交给 settleSyncNotFound——自己的中心条目确实没了才清三列
 *  detach（§7.4）；还在（list 里有）就是被引用的子图在中心没了——报缺，不把这张图误 detach */
async function detachOrReport(ctx: SyncContext): Promise<GraphTeamSyncResult> {
  const settled = await settleSyncNotFound(
    ctx,
    ctx.root,
    ctx.rootEntry.refs,
    ctx.rows,
  );
  if ("detached" in settled) {
    await ctx.sink.set(ctx.root.id, PURE_LOCAL);
  }
  return settled;
}

function syncConflictOf(outcome: {
  version: number;
  lastModifiedBy: string;
}): GraphTeamVersionConflict {
  return {
    conflict: {
      code: "GRAPH_LIB_VERSION_CONFLICT",
      version: outcome.version,
      lastModifiedBy: outcome.lastModifiedBy,
    },
  };
}

/** 同步一次的落点。P-20：lastSyncedLocalVersion 取同步开始时读到的本地 version
 *  （实际推上去的那一版）——同步期间图再被改也不跟着走 */
async function settleSync(
  ctx: SyncContext,
  envelope: Envelope,
): Promise<GraphTeamSyncResult> {
  if (isCentralNotFound(envelope)) {
    return detachOrReport(ctx);
  }
  const outcome = interpretSync(envelope);
  if (outcome.type === "conflict") {
    return syncConflictOf(outcome);
  }
  if (outcome.type === "nameTaken") {
    return blockOf("GRAPH_LIB_NAME_TAKEN", [ctx.root.name]);
  }
  await ctx.sink.set(ctx.root.id, alignedAt(ctx.root, outcome.version));
  return {
    centralVersion: outcome.version,
    lastSyncedLocalVersion: ctx.root.version,
  };
}

/** 根图须是本人名下且已关联（未关联的走发布）；码消息，渲染层按码映射文案（P-64） */
async function requireMappedRoot(
  graphId: number,
  userId: number,
): Promise<GraphRow> {
  const root = await readOwnedGraph(graphId, userId);
  if (!root) {
    throw notFoundError();
  }
  if (root.centralId === null) {
    throw new Error("GRAPH_LIB_NOT_MIRROR");
  }
  return root;
}

function syncContextOf(
  call: { userId: number; connId: string; remote: Remote },
  root: GraphRow,
  closure: GraphClosure,
  rows: RowCache,
): SyncContext {
  return {
    ...call,
    sink: new MirrorSink(call.userId),
    root,
    closure,
    rootEntry: rootEntryOf(closure, root.id),
    rows,
  };
}

/** 同步前的本地准备：读根图 → 收齐闭包（图行留在 rows 里） */
async function prepareSync(
  userId: number,
  input: unknown,
  remote: Remote,
): Promise<SyncContext> {
  const graphId = requirePositiveInt(field(input, "graphId"), "graphId");
  const connId = requireText(field(input, "connId"), "connId");
  const root = await requireMappedRoot(graphId, userId);
  const rows: RowCache = new Map([[graphId, root]]);
  const closure = await loadLocalClosure(graphId, userId, rows);
  return syncContextOf({ userId, connId, remote }, root, closure, rows);
}

/** 同步的前置阻断：闭包不闭合优先，其次是根图引用了未发布的本地图（P-11） */
function syncPreconditionBlock(ctx: SyncContext): GraphTeamBlocked | null {
  const unpublished = unpublishedSubNames(ctx);
  const unpublishedBlock =
    unpublished.length > 0
      ? blockOf("GRAPH_LIB_SUBGRAPH_UNPUBLISHED", unpublished)
      : null;
  return closureBlock(ctx.closure) ?? unpublishedBlock;
}

async function syncGraph(
  ctx: SyncContext,
  force: boolean,
): Promise<GraphTeamSyncResult> {
  const payload = syncPayloadOf(
    ctx.root,
    ctx.rootEntry.refs,
    rowCentralOf(ctx.rows),
  );
  const envelope = await ctx.remote.request(
    ctx.connId,
    "POST",
    ENDPOINTS.graphLibrary.sync,
    force ? { ...payload, force: true } : payload,
  );
  return settleSync(ctx, envelope);
}

/** 同步的密钥闸（P-61）：只扫根图自身（同步不级联，闭包里的子图不重发），命中且
 *  没带 confirmSecrets: true → 回 needSecretConfirm、什么都不写；force 路径同样过闸 */
function secretGateOf(
  ctx: SyncContext,
  confirmed: boolean,
): GraphTeamSyncResult | null {
  if (confirmed) {
    return null;
  }
  const hits = secretHitsOfGraph(ctx.root.id, ctx.root);
  return hits.length > 0 ? { needSecretConfirm: hits } : null;
}

/** 同步：前置阻断 → 密钥闸 → 发 sync（force 带进载荷）；镜像列写过就广播 */
async function syncToTeam(
  userId: number,
  input: unknown,
  remote: Remote,
): Promise<GraphTeamSyncResult> {
  const force = optionalBoolean(field(input, "force"), "force");
  const confirmed = optionalBoolean(
    field(input, "confirmSecrets"),
    "confirmSecrets",
  );
  const ctx = await prepareSync(userId, input, remote);
  const block = syncPreconditionBlock(ctx);
  if (block) {
    return block;
  }
  const gate = secretGateOf(ctx, confirmed);
  if (gate) {
    return gate;
  }
  return withGraphsChanged(ctx.sink, () => syncGraph(ctx, force));
}

// ─── 状态 ───

/** 列表状态判定的数据源（§7.1）：一次查询回全部请求的图；不是本人的 / 不存在的
 *  id 省略（不泄露存在性）；纯本地图也在（三列 null） */
async function statusOf(
  userId: number,
  input: unknown,
): Promise<GraphTeamStatusResult> {
  const graphIds = field(input, "graphIds");
  if (!Array.isArray(graphIds)) {
    throw new Error("graphIds 必须是数组");
  }
  const ids = [...new Set(graphIds.filter(isPositiveInt))];
  if (ids.length === 0) {
    return {};
  }
  const rows = await prisma.graphDefinition.findMany({
    where: { id: { in: ids }, userId },
    select: STATUS_SELECT,
  });
  return Object.fromEntries(rows.map(statusEntryOf));
}

/** 一行 → `[graphId, 四元组]`（本地 version 在回包里叫 localVersion） */
function statusEntryOf(row: {
  id: number;
  version: number;
  centralId: string | null;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
}): [string, GraphTeamStatusRow] {
  return [
    String(row.id),
    {
      centralId: row.centralId,
      centralVersion: row.centralVersion,
      lastSyncedLocalVersion: row.lastSyncedLocalVersion,
      localVersion: row.version,
    },
  ];
}

// ─── 通道登记 ───

export interface GraphTeamLibraryDeps extends TeamLibraryDeps {
  /** 连接注册表（缺省进程单例；测试注入替身） */
  registry?: Remote;
}

/** 由仓库构造函数调一次：登记五个通道，把 createGraph / updateGraph 交进来
 *  （拉取落地复用它们的校验、规范化与本地版本记录，来源 import） */
export function registerGraphTeamLibraryHandlers(
  deps: GraphTeamLibraryDeps,
): void {
  const remote = deps.registry ?? serverConnections;
  registerPublishChannels(remote);
  handleUser("orchestration:graphLibraryPull", (_, userId, input: unknown) =>
    pullFromTeam(userId, input, remote, deps),
  );
  handleUser("orchestration:graphLibrarySync", (_, userId, input: unknown) =>
    syncToTeam(userId, input, remote),
  );
  handleUser("orchestration:graphLibraryStatus", (_, userId, input: unknown) =>
    statusOf(userId, input),
  );
}

/** 发布两通道：同一套编排，确认发布只多一道「密钥已确认」 */
function registerPublishChannels(remote: Remote): void {
  handleUser("orchestration:graphLibraryPublish", (_, userId, input: unknown) =>
    publishToTeam(userId, input, remote, false),
  );
  handleUser(
    "orchestration:graphLibraryConfirmPublish",
    (_, userId, input: unknown) => confirmPublish(userId, input, remote),
  );
}

/** 确认发布：只认 confirmSecrets === true（密钥闸由渲染层对话框保证全部勾选） */
async function confirmPublish(
  userId: number,
  input: unknown,
  remote: Remote,
): Promise<GraphTeamPublishResult> {
  if (field(input, "confirmSecrets") !== true) {
    throw new Error("confirmSecrets 必须为 true");
  }
  return publishToTeam(userId, input, remote, true);
}
