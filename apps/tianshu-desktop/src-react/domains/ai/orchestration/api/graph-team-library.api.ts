// src-react/domains/ai/orchestration/api/graph-team-library.api.ts
/**
 * 工作流团队共享（设计 2026-12-28-graph-team-library-design.md §6 / §7.1 / §7.2）的
 * 渲染层 API：五个编排通道（主进程 graph-team-library-ipc.ts，通道名与结局形状
 * 逐字）+ 六条 server:graphLibrary* 直通（{status, body} 全信封——消费契约照
 * uitest 的 case-library.api.ts）。
 * - 编排通道的结局形状在渲染层手抄一份（渲染层不能 import electron 侧类型）：
 *   可预期结局是返回值（needSecretConfirm / needOverwriteConfirm / blocked / conflict /
 *   detached），意外失败才 reject——Electron 给 message 加 `Error invoking remote method '…':`
 *   前缀，按 includes 匹配、别用全等；展示走 lib/graph-team-messages 的 errorText
 *   （认识的码走文案，其余 mapIpcError 去壳）。
 * - 直通通道：成功信封拆 data；409 恰三键 body {success:false, version,
 *   lastModifiedBy} 是乐观锁败者（GraphLibraryVersionConflictError，机器可判）；
 *   其余失败是 GraphLibraryRequestError（status 原样、code 取 body.message——
 *   server 的错误码随 message 走：GRAPH_LIB_IN_USE / NAME_TAKEN / NOT_FOUND）。
 *   两个错误类都只抛码不抛文案：api 层不知道当前语言。
 * - 行状态判定 libraryRowState（裁定 P-46）：三列镜像 + 本地 version 推出五态，
 *   「中心有更新」要中心当前版本（来自中心列表，列表不在手就只判本地可判的）。
 *   mirrorStateOfEntry 反过来按中心条目找镜像行（拉取对话框用），needsPullConfirm 判
 *   「拉取前要不要先确认」（本地有未同步改动的两种状态，裁定 P-58）。
 * - 查询键：状态 ["graphTeamLibrary","status"]（键不带图 id，图 id 清单在查询
 *   函数里——图集合变了由 hook 重取）；中心列表 ["graphTeamLibrary","centralList",
 *   connId]（连接域缓存）。
 */
import type {
  GraphLibErrorCode,
  GraphLibraryDetail,
  GraphLibraryEntry,
  GraphLibraryStoredRef,
  GraphLibraryVersionDetail,
  GraphLibraryVersionRow,
} from "@tianshu/protocol";
import { invoke, type IPCChannel } from "@/lib/ipc";

// ─── 编排通道的结局形状（与主进程 GraphTeam* 逐字同形） ───

/** 阻断码：协议八码里编排口回成返回值的六个（冲突 / 被引用各有专门形状） */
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

/** 发布确认闸列出的一个密钥字段：清单规则命中 + 所在图 */
export interface GraphTeamSecretHit {
  graphId: number;
  graphName: string;
  nodeName: string;
  nodeKind: string;
  /** 节点下的字段路径（键值清单条目带下标，如 headers[2].value） */
  fieldPath: string;
  /** 命中的清单规则键（渲染层按它映射 i18n：chat:orchestration.team.secretRule.<rule>） */
  rule: string;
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
  /** true = 本地新建了行；false = 已有镜像行（就地更新，或本就对齐没动） */
  created: boolean;
  /** true = 本地对齐、这次什么都没写（内容与中心一致、镜像列也不用动）；false = 这次写了行 */
  aligned: boolean;
}

/** 一批落地行的新建 / 更新计数（拉取对话框的摘要与拉取更新的提示共用一处算法） */
export function pulledCounts(pulled: readonly GraphTeamPulled[]): {
  created: number;
  updated: number;
} {
  const created = pulled.filter((item) => item.created).length;
  return { created, updated: pulled.length - created };
}

export type GraphTeamRebindKind =
  "model" | "provider" | "dataSource" | "localPath";

/** 重绑清单的一项（设计 §6.7）：引用的本机资源 + 本地是否命中 */
export interface GraphTeamRebindHit {
  graphId: number;
  graphName: string;
  nodeName: string;
  nodeKind: string;
  kind: GraphTeamRebindKind;
  /** 引用的本地 id（localPath 项为 null） */
  refId: number | null;
  /** 本地是否命中（localPath 项恒 false）。命中 ≠ 语义正确——同号可能是别的模型 */
  hit: boolean;
}

/** 一次拉取的结局：落地的行 + 重绑清单；根条目在中心已删且指明了镜像行 → detach（§7.4）；
 *  闭包里有本机镜像带未同步改动、而请求没带 confirmOverwrite → 先确认（裁定 P-62，
 *  什么都不写；names 是这些本机镜像行的名字，根在前） */
export type GraphTeamPullResult =
  | { pulled: GraphTeamPulled[]; rebind: GraphTeamRebindHit[] }
  | { detached: true }
  | { needOverwriteConfirm: { names: string[] } }
  | GraphTeamBlocked;

export interface GraphTeamVersionConflict {
  conflict: {
    code: "GRAPH_LIB_VERSION_CONFLICT";
    version: number;
    lastModifiedBy: string;
  };
}

/** 同步的结局：成功 → 新的对齐点；冲突 → 冲突回执；中心条目已删 → detach；根图命中密钥
 *  而请求没带 confirmSecrets → 先确认（裁定 P-61，什么都不写；force 路径同样过闸） */
export type GraphTeamSyncResult =
  | { centralVersion: number; lastSyncedLocalVersion: number }
  | GraphTeamVersionConflict
  | { detached: true }
  | { needSecretConfirm: GraphTeamSecretHit[] }
  | GraphTeamBlocked;

export interface GraphTeamStatusRow {
  centralId: string | null;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
  localVersion: number;
}

/** 键是 graphId 的字符串形式（对象键只能是字符串） */
export type GraphTeamStatusResult = Record<string, GraphTeamStatusRow>;

// ─── 行状态（设计 §7.1；裁定 P-46） ───

export type GraphTeamLibraryState =
  "local" | "synced" | "localChanged" | "centralAhead" | "diverged";

/**
 * 列表行的镜像状态：
 * - local：没有状态行，或 centralId 为空（纯本地）；
 * - localChanged：lastSyncedLocalVersion !== 本地 version（出「同步到团队」）；
 * - centralAhead：中心当前版本比镜像记录的 centralVersion 新（出「拉取更新」）——
 *   centralVersionNow 不给（中心列表不可用）时永不成立；
 * - 两者都成立 diverged，都不成立 synced。
 */
export function libraryRowState(
  status: GraphTeamStatusRow | undefined,
  centralVersionNow?: number,
): GraphTeamLibraryState {
  if (!status || status.centralId === null) {
    return "local";
  }
  const localChanged = status.lastSyncedLocalVersion !== status.localVersion;
  const ahead = isCentralAhead(status, centralVersionNow);
  if (localChanged && ahead) {
    return "diverged";
  }
  return localChanged ? "localChanged" : ahead ? "centralAhead" : "synced";
}

/** 中心当前版本比镜像记录的新（中心当前版本不在手 → 不成立） */
function isCentralAhead(
  status: GraphTeamStatusRow,
  centralVersionNow: number | undefined,
): boolean {
  if (centralVersionNow === undefined) {
    return false;
  }
  return centralVersionNow > (status.centralVersion ?? 0);
}

/**
 * 某条中心条目在本机的镜像行是哪一张图（(userId, centralId) 唯一——至多一行）：状态行表
 * 里 centralId 对得上它的那一行的 graphId；本机没有它的镜像（表不在手也算）→ undefined。
 * 覆盖闸点名后去重要知道根图在本机叫什么（裁定 P-66，lib/graph-team-overwrite）
 */
export function mirrorGraphIdOf(
  status: GraphTeamStatusResult | undefined,
  centralId: string,
): number | undefined {
  const hit = Object.entries(status ?? {}).find(
    ([, row]) => row.centralId === centralId,
  );
  return hit === undefined ? undefined : Number(hit[0]);
}

/**
 * 某条中心条目在本机的镜像状态（裁定 P-58）：按 mirrorGraphIdOf 找到它的那一行，就按
 * libraryRowState 判（中心当前版本取列表里这一条的 version）；本机没有它的镜像 → null。
 */
export function mirrorStateOfEntry(
  status: GraphTeamStatusResult | undefined,
  entry: Pick<GraphLibraryEntry, "id" | "version">,
): GraphTeamLibraryState | null {
  const graphId = mirrorGraphIdOf(status, entry.id);
  const row = graphId === undefined ? undefined : status?.[String(graphId)];
  return row === undefined ? null : libraryRowState(row, entry.version);
}

/**
 * 拉取前要不要先确认（裁定 P-58）：本地有未同步改动的两种状态——localChanged（中心
 * 没动、本地改了）与 diverged（两边都改）——再拉就把本地改动盖掉了。确认框的警告句
 * 也按它分流（同一个集合：这些状态下拉取会丢本地改动）。没镜像（null）与其余状态不用
 * 确认：没有本地改动可丢。
 */
export function needsPullConfirm(state: GraphTeamLibraryState | null): boolean {
  return state === "localChanged" || state === "diverged";
}

/** 图列表查询键（与 GraphListView 的 useGraphs 同一个） */
export const GRAPHS_QUERY_KEY = ["orchestration", "graphs"] as const;

/** 镜像状态查询键（裁定 P-47：键固定，图 id 清单在查询函数里） */
export const GRAPH_TEAM_STATUS_KEY = ["graphTeamLibrary", "status"] as const;

/** 中心库列表查询键（按连接） */
export function graphTeamCentralListKey(connId: string) {
  return ["graphTeamLibrary", "centralList", connId] as const;
}

// ─── 阻断码文案 ───

/** 三个流各自的阻断文案键前缀（chat:orchestration.team.<scope>.blocked.<code>）；
 *  拉取更新复用 pull 的 */
export type GraphTeamBlockScope = "publish" | "pull" | "sync";

const BLOCKED_CODES: readonly string[] = [
  "GRAPH_LIB_CLOSURE_MISSING",
  "GRAPH_LIB_CLOSURE_CYCLE",
  "GRAPH_LIB_NAME_TAKEN",
  "GRAPH_LIB_SUBGRAPH_CONFLICT",
  "GRAPH_LIB_SUBGRAPH_UNPUBLISHED",
  "GRAPH_LIB_NOT_FOUND",
];

/** 阻断码 → 文案键（相对 chat 命名空间）；码不认识走各流的 unknown 兜底键 */
export function blockedMessageKey(
  scope: GraphTeamBlockScope,
  code: string,
): string {
  const base = `orchestration.team.${scope}.blocked`;
  return BLOCKED_CODES.includes(code) ? `${base}.${code}` : `${base}.unknown`;
}

// ─── 编排通道（本地主机；入参 connId 必填） ───

export class GraphTeamLibraryApi {
  /** 发布（级联子图）。密钥闸命中回 needSecretConfirm——确认后走 confirmPublish */
  static async publish(
    graphId: number,
    connId: string,
  ): Promise<GraphTeamPublishResult> {
    return invoke<GraphTeamPublishResult>("orchestration:graphLibraryPublish", {
      graphId,
      connId,
    });
  }

  /** 确认携带全部列出的密钥后发布（通道只收一个布尔：确认 = 全部携带） */
  static async confirmPublish(
    graphId: number,
    connId: string,
  ): Promise<GraphTeamPublishResult> {
    return invoke<GraphTeamPublishResult>(
      "orchestration:graphLibraryConfirmPublish",
      { graphId, connId, confirmSecrets: true },
    );
  }

  /** 从中心拉取（带引用闭包）；落地后回重绑清单。
   *  mirrorGraphId 只在拉取更新时给（这一行就是该中心条目的镜像）：根条目在中心已删时
   *  主进程据此清掉这一行的镜像列、回 { detached: true }（设计 §7.4）；不给则原样回
   *  NOT_FOUND 阻断。
   *  confirmOverwrite 只在用户确认过「覆盖本地未同步改动」后给（裁定 P-62）：不给时
   *  闭包里有本机镜像带未同步改动 → 回 { needOverwriteConfirm: { names } }、什么都不写 */
  static async pull(
    centralId: string,
    connId: string,
    mirrorGraphId?: number,
    confirmOverwrite?: boolean,
  ): Promise<GraphTeamPullResult> {
    return invoke<GraphTeamPullResult>("orchestration:graphLibraryPull", {
      centralId,
      connId,
      ...(mirrorGraphId === undefined ? {} : { mirrorGraphId }),
      ...(confirmOverwrite === true ? { confirmOverwrite: true } : {}),
    });
  }

  /** 镜像改动同步回中心（乐观锁；force 越过冲突——冲突对话框二次确认后用）。
   *  confirmSecrets 只在用户确认携带密钥后给（裁定 P-61）——不给时根图命中密钥回
   *  { needSecretConfirm }。同步流的界面在 hooks/use-graph-team-sync */
  static async sync(
    graphId: number,
    connId: string,
    force = false,
    confirmSecrets?: boolean,
  ): Promise<GraphTeamSyncResult> {
    return invoke<GraphTeamSyncResult>("orchestration:graphLibrarySync", {
      graphId,
      connId,
      force,
      ...(confirmSecrets === true ? { confirmSecrets: true } : {}),
    });
  }

  /** 一批图的镜像状态（纯本地数据，不带 connId）；不是本人的 / 不存在的 id 省略 */
  static async status(
    graphIds: readonly number[],
  ): Promise<GraphTeamStatusResult> {
    return invoke<GraphTeamStatusResult>("orchestration:graphLibraryStatus", {
      graphIds: [...graphIds],
    });
  }
}

// ─── 六条直通（{status, body} 全信封） ───

/** 直通回包不合协议（没有 body / body 不是对象 / 失败却没带 message）时的合成码 */
export const GRAPH_LIB_PROTOCOL_CODE = "PROTOCOL";

/** 直通失败：status 是被控端的真状态码，code 取 body.message（错误码随 message 走）。
 *  只抛码不抛文案（message 就是 code）——api 层不知道当前语言，码 → 文案的映射在
 *  渲染层（lib/graph-team-messages 的 errorText） */
export class GraphLibraryRequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.name = "GraphLibraryRequestError";
    this.status = status;
    this.code = code;
  }
}

/** 乐观锁败者（409 恰三键 body）：version 为中心当前版本、lastModifiedBy 为改它的人。
 *  只带结构化字段、不带文案（message 就是 code）：中心版本链对话框（Task 9）用这两个
 *  字段自己拼句子；落到通用失败提示时由 errorText 映射成
 *  chat:orchestration.team.error.versionConflict */
export class GraphLibraryVersionConflictError extends Error {
  readonly code = "GRAPH_LIB_VERSION_CONFLICT";
  readonly version: number;
  readonly lastModifiedBy: string;
  constructor(version: number, lastModifiedBy: string) {
    super("GRAPH_LIB_VERSION_CONFLICT");
    this.name = "GraphLibraryVersionConflictError";
    this.version = version;
    this.lastModifiedBy = lastModifiedBy;
  }
}

/** 直通回包的信封 */
export interface GraphLibraryEnvelope {
  status: number;
  body: unknown;
}

interface Wire {
  success?: unknown;
  data?: unknown;
  message?: unknown;
  version?: unknown;
  lastModifiedBy?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

/** 信封拆封：先按 {success:false, version} 判乐观锁败者，再按 success 判成败 */
export function unwrapGraphLibrary<T>(
  envelope: GraphLibraryEnvelope | undefined,
): T {
  const wire: Wire = isRecord(envelope?.body) ? (envelope.body as Wire) : {};
  if (wire.success === false && typeof wire.version === "number") {
    throw new GraphLibraryVersionConflictError(
      wire.version,
      typeof wire.lastModifiedBy === "string" ? wire.lastModifiedBy : "",
    );
  }
  if (wire.success !== true) {
    throw new GraphLibraryRequestError(
      envelope?.status ?? 0,
      typeof wire.message === "string" && wire.message !== ""
        ? wire.message
        : GRAPH_LIB_PROTOCOL_CODE,
    );
  }
  return wire.data as T;
}

async function requestGraphLibrary<T>(
  channel: IPCChannel,
  body: unknown,
  connId: string,
): Promise<T> {
  return unwrapGraphLibrary<T>(
    await invoke<GraphLibraryEnvelope>(channel, body, connId),
  );
}

/** refsJson 不是合法的边数组时回空（server 写入时按协议重建，坏数据不当图用） */
export function parseStoredRefs(
  refsJson: string | null | undefined,
): GraphLibraryStoredRef[] {
  if (!refsJson) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(refsJson);
    return Array.isArray(parsed) ? parsed.filter(isStoredRef) : [];
  } catch {
    return [];
  }
}

/** 三个字段都是字符串才算一条引用边 */
function isStoredRef(item: unknown): item is GraphLibraryStoredRef {
  return (
    isRecord(item) &&
    typeof item.nodeId === "string" &&
    typeof item.refCentralId === "string" &&
    typeof item.refName === "string"
  );
}

/** 引用着某个中心条目的条目名（P-27：IN_USE 的明细不随信封走，从列表的 refsJson 推导） */
export function referrerNamesOf(
  entries: readonly GraphLibraryEntry[],
  centralId: string,
): string[] {
  return entries
    .filter((entry) =>
      parseStoredRefs(entry.refsJson).some(
        (ref) => ref.refCentralId === centralId && entry.id !== centralId,
      ),
    )
    .map((entry) => entry.name);
}

/** 中心工作流库的读面与写面（线上类型来自 @tianshu/protocol） */
export default class GraphLibraryApi {
  /** 列表（lastModifiedAt 倒序；不含 graphJson） */
  static async list(connId: string): Promise<GraphLibraryEntry[]> {
    return requestGraphLibrary("server:graphLibraryList", {}, connId);
  }

  /** 详情（含 graphJson） */
  static async get(id: string, connId: string): Promise<GraphLibraryDetail> {
    return requestGraphLibrary("server:graphLibraryGet", { id }, connId);
  }

  /** 中心版本链（倒序） */
  static async versions(
    graphId: string,
    connId: string,
  ): Promise<GraphLibraryVersionRow[]> {
    return requestGraphLibrary(
      "server:graphLibraryVersions",
      { graphId },
      connId,
    );
  }

  /** 某一版的快照 */
  static async versionGet(
    graphId: string,
    version: number,
    connId: string,
  ): Promise<GraphLibraryVersionDetail> {
    return requestGraphLibrary(
      "server:graphLibraryVersionGet",
      { graphId, version },
      connId,
    );
  }

  /** 回滚（乐观锁：败者抛 GraphLibraryVersionConflictError）。中心版本链对话框用（Task 9） */
  static async rollback(
    graphId: string,
    targetVersion: number,
    expectedVersion: number,
    connId: string,
  ): Promise<{ version: number }> {
    return requestGraphLibrary(
      "server:graphLibraryRollback",
      { graphId, targetVersion, expectedVersion },
      connId,
    );
  }

  /** 删除中心条目（创建者或 owner；被引用 409 GRAPH_LIB_IN_USE、越权 403、不在 404） */
  static async delete(id: string, connId: string): Promise<void> {
    await requestGraphLibrary("server:graphLibraryDelete", { id }, connId);
  }
}
