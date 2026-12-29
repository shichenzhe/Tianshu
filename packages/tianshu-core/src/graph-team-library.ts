/**
 * 工作流团队共享的纯函数单份（设计 2026-12-28-graph-team-library-design.md：
 * §6.1 闭包解析 / §6.4.3 引用重写与落地前体检 / §6.6 内嵌密钥 / §6.7 重绑清单 /
 * §8 L5 / §7.1 五态判定——2026-12-30 移动端接入批自桌面主进程原样上收，
 * 桌面编排口与渲染层、移动端消费面（@tianshu/core/dist 深路径）共用）。
 * 只吃 graphJson 字符串与注入的取数 / 查表闭包，不碰 Prisma / IPC / Electron
 * ——发布与拉取的编排留在各自宿主（桌面主进程编排口 / 无头端 pull 端点）。三条口径贯穿全文件：
 * - 落库的图恒为合法 JSON（保存口校验过才落库），「不是合法 JSON」是不变量
 *   违约：一律抛带码的 Error，不猜不吞（密钥扫描宁可抛也不放行——反目标 A2）。
 * - 闭包解析走 validateGraph：过不了校验的图发上去，拉取方落地前同样过不了
 *   校验（§6.4.3），等于往中心库放毒，发布前就拦。
 * - 两个扫描与引用重写吃裸数据（JSON.parse 后鸭子类型读字段）：未知 kind、
 *   畸变字段不当命中、不动。
 */
import { validateGraph, type GraphNode } from "./graph-schema";

// ─── 公共：带码错误与裸节点 ───

const CLOSURE_INVALID = "GRAPH_LIB_CLOSURE_INVALID_GRAPH";
const REWRITE_INVALID = "GRAPH_LIB_REWRITE_INVALID_GRAPH";
const SCAN_INVALID = "GRAPH_LIB_SCAN_INVALID_GRAPH";

/** 不变量违约的带码错误：消息 = 码 + 定位（哪张图）+ 原因 */
function invalidGraph(code: string, where: string, reason: unknown): Error {
  const detail = reason instanceof Error ? reason.message : String(reason);
  return new Error(`${code}: ${where}: ${detail}`, { cause: reason });
}

/** JSON.parse 的带码包装 */
function parseJson(text: string, code: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw invalidGraph(code, where, e);
  }
}

/** graphJson 里的节点裸形状（扫描 / 重写不经 zod：未知 kind、畸变字段不当命中） */
interface RawNode {
  [field: string]: unknown;
}

function isRawNode(value: unknown): value is RawNode {
  return typeof value === "object" && value !== null;
}

/** 节点名 / kind 取成字符串（畸变数据回空串，不炸） */
function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

interface ParsedGraph {
  /** 顶层对象本体——重写后原样序列化回去 */
  raw: Record<string, unknown>;
  nodes: RawNode[];
}

/** graphJson → 顶层对象本体 + 节点数组。不是合法 JSON、或顶层不是带 nodes 数组
 *  的对象 → 抛带码的 Error（落库的图恒合法）；节点数组里的非对象项跳过 */
function parseGraph(graphJson: string, code: string): ParsedGraph {
  const raw = parseJson(graphJson, code, "graphJson");
  const nodes = isRawNode(raw) ? raw.nodes : undefined;
  if (!Array.isArray(nodes)) {
    throw invalidGraph(code, "graphJson", "顶层不是带 nodes 数组的对象");
  }
  return {
    raw: raw as Record<string, unknown>,
    nodes: nodes.filter(isRawNode),
  };
}

// ─── 闭包解析（设计 §6.1，发布前）───

/** 闭包取数：按本地 id 取图行；图已不在本地（删了）回 null */
export interface ClosureGraphRecord {
  id: number;
  name: string;
  /** 库列可空 */
  description: string | null;
  /** 落库的那一串——原样进发布载荷，不重新序列化 */
  graphJson: string;
}

export type FetchGraphById = (id: number) => Promise<ClosureGraphRecord | null>;

/** 本图里的一条子图引用边：哪个节点引用了哪个本地图 */
export interface LocalRef {
  nodeId: string;
  localRefId: number;
  /** 被引图的名字（取数回的名字）；被引图缺失时留空——报错由 missing 负责 */
  refName: string;
}

/** 闭包里的一个成员 */
export interface LocalEntry {
  localId: number;
  name: string;
  description: string | null;
  graphJson: string;
  refs: LocalRef[];
}

export interface GraphClosure {
  /** 发现序（深度优先），根图在前；每个成员恰一份 */
  entries: LocalEntry[];
  /** 本地已不存在的被引图，每个缺失 id 一条：`「引用方图名」 › 「节点名」——被引
   *  图自己的名字无从得知（行已不在），指给用户该去哪张图的哪个节点处理；根图
   *  自己缺失时没有引用方，退回 `#<id>` */
  missing: string[];
  /** 有环——某条引用边指回当前路径上的图（菱形汇合不算）；发布中止 */
  cycle: boolean;
}

/** 图内的引用边（节点名也带上：被引图缺失时拿它报名） */
interface SubgraphEdge {
  nodeId: string;
  nodeName: string;
  localRefId: number;
}

/** 引用方的定位：哪张图的哪个节点指向了它（根图没有引用方） */
interface Referrer {
  graphName: string;
  nodeName: string;
}

/** 一次闭包行走的全部状态 */
interface Walk {
  fetchById: FetchGraphById;
  /** 取数缓存：每个本地 id 至多取一次 */
  rows: Map<number, ClosureGraphRecord | null>;
  entries: LocalEntry[];
  missing: string[];
  missingIds: Set<number>;
  /** 灰集：当前深度优先路径上的图 */
  onPath: Set<number>;
  /** 黑集：子树已走完的图 */
  finished: Set<number>;
  cycle: boolean;
}

/** 从根图出发收齐子图引用闭包（深度优先）。闭包之外的事都不管：中心映射 /
 *  同名对齐 / 密钥闸在编排口。发现环后不中断遍历——entries / missing 照给全，
 *  编排口按 cycle 优先阻断。取数自己抛错原样上抛（意外失败才抛） */
export async function resolveGraphClosure(
  rootGraphId: number,
  fetchGraphById: FetchGraphById,
): Promise<GraphClosure> {
  const walk = createWalk(fetchGraphById);
  await visitGraph(walk, rootGraphId, null);
  return { entries: walk.entries, missing: walk.missing, cycle: walk.cycle };
}

function createWalk(fetchById: FetchGraphById): Walk {
  return {
    fetchById,
    rows: new Map(),
    entries: [],
    missing: [],
    missingIds: new Set(),
    onPath: new Set(),
    finished: new Set(),
    cycle: false,
  };
}

/** 走一张图：在当前路径上 = 回边（记环，§6.1.3）；子树已走完 = 菱形汇合
 *  （不是环）；本地缺失记名后返回，其余分支照常走完 */
async function visitGraph(
  walk: Walk,
  graphId: number,
  referrer: Referrer | null,
): Promise<void> {
  if (walk.onPath.has(graphId)) {
    walk.cycle = true;
    return;
  }
  if (walk.finished.has(graphId)) {
    return;
  }
  const row = await loadGraph(walk, graphId);
  if (row === null) {
    noteMissing(walk, graphId, referrer);
    return;
  }
  await enterGraph(walk, graphId, row);
}

/** 走进一张取到了的图：入灰集、登记闭包成员（先把各条边的被引图名取齐）、
 *  逐条引用边下钻、出灰集入黑集。路径集合按请求 id 记（取数回的行 id 相同） */
async function enterGraph(
  walk: Walk,
  graphId: number,
  row: ClosureGraphRecord,
): Promise<void> {
  const edges = subgraphEdgesOf(row);
  walk.onPath.add(graphId);
  walk.entries.push(await toLocalEntry(walk, row, edges));
  for (const edge of edges) {
    await visitGraph(walk, edge.localRefId, {
      graphName: row.name,
      nodeName: edge.nodeName,
    });
  }
  walk.onPath.delete(graphId);
  walk.finished.add(graphId);
}

/** 闭包成员：图行 + 引用边（边的 refName 取被引图的名字，被引图缺失留空） */
async function toLocalEntry(
  walk: Walk,
  row: ClosureGraphRecord,
  edges: SubgraphEdge[],
): Promise<LocalEntry> {
  const refs: LocalRef[] = [];
  for (const edge of edges) {
    refs.push(toLocalRef(edge, await loadGraph(walk, edge.localRefId)));
  }
  return {
    localId: row.id,
    name: row.name,
    description: row.description,
    graphJson: row.graphJson,
    refs,
  };
}

function toLocalRef(
  edge: SubgraphEdge,
  target: ClosureGraphRecord | null,
): LocalRef {
  return {
    nodeId: edge.nodeId,
    localRefId: edge.localRefId,
    refName: target === null ? "" : target.name,
  };
}

/** 取一行（带缓存：每个本地 id 至多取一次）；不在了回 null */
async function loadGraph(
  walk: Walk,
  graphId: number,
): Promise<ClosureGraphRecord | null> {
  if (!walk.rows.has(graphId)) {
    walk.rows.set(graphId, await walk.fetchById(graphId));
  }
  return walk.rows.get(graphId) ?? null;
}

/** 缺失的本地图记名，每个缺失 id 只记一次（先看到的那条引用边） */
function noteMissing(
  walk: Walk,
  graphId: number,
  referrer: Referrer | null,
): void {
  if (walk.missingIds.has(graphId)) {
    return;
  }
  walk.missingIds.add(graphId);
  walk.missing.push(referrer === null ? `#${graphId}` : locatorOf(referrer));
}

/** 「引用方图名」 › 「节点名」（› 是 U+203A） */
function locatorOf(referrer: Referrer): string {
  return `「${referrer.graphName}」 › 「${referrer.nodeName}」`;
}

/** 图里的子图引用边（subflow / iterate 的 graphId，按节点顺序）。图不是合法
 *  JSON、或过不了 validateGraph → 抛（落库图恒合法；过不了校验的图发上去，
 *  拉取方落地前同样过不了校验，等于往中心库放毒） */
function subgraphEdgesOf(row: ClosureGraphRecord): SubgraphEdge[] {
  const where = `graph ${row.id}`;
  const validated = validateGraph(
    parseJson(row.graphJson, CLOSURE_INVALID, where),
  );
  if (!validated.ok) {
    const codes = validated.issues.map((issue) => issue.code).join("; ");
    throw invalidGraph(CLOSURE_INVALID, where, codes);
  }
  return validated.value.nodes.flatMap(subgraphEdgeOf);
}

/** 单节点 → 引用边（subflow / iterate 之外回空） */
function subgraphEdgeOf(node: GraphNode): SubgraphEdge[] {
  if (node.kind !== "subflow" && node.kind !== "iterate") {
    return [];
  }
  return [{ nodeId: node.id, nodeName: node.name, localRefId: node.graphId }];
}

// ─── 拉取落地前的体检（设计 §6.4.3「坏包不落地」，落任何行之前）───

/** 要体检的中心条目：中心 id + 名字 + 图原文（GraphLibraryDetail 结构上即满足） */
export interface CentralGraphEntry {
  id: string;
  name: string;
  graphJson: string;
}

/** 拉取落地前逐条过 validateGraph（终审 B4）：中心库里的图过不了本机校验 = 不变量
 *  违约，抛带码 GRAPH_LIB_CLOSURE_INVALID_GRAPH（与发布侧 subgraphEdgesOf 同码同形）。
 *  写入口（仓库的 parseGraphJson）也会拦，但那时前面的依赖已经落了——所以整组在
 *  落任何行之前查完。对改写前的原文校验：引用重写只把 subflow / iterate 节点的
 *  graphId 换成本地正整数 id，validateGraph 对它只有 int().positive() 一条，改写前
 *  合法即改写后合法 */
export function assertCentralGraphsValid(
  entries: ReadonlyArray<CentralGraphEntry>,
): void {
  for (const entry of entries) {
    const where = `中心条目 ${entry.name}（${entry.id}）`;
    const validated = validateGraph(
      parseJson(entry.graphJson, CLOSURE_INVALID, where),
    );
    if (!validated.ok) {
      const codes = validated.issues.map((issue) => issue.code).join("; ");
      throw invalidGraph(CLOSURE_INVALID, where, codes);
    }
  }
}

// ─── 引用重写（设计 §6.4.3，拉取落地前）───

/** 中心条目上的一条引用边（refsJson 的形状）；refName 可缺省——指认时退回中心 id */
export interface GraphRefEdge {
  nodeId: string;
  refCentralId: string;
  refName?: string;
}

export type ResolveCentral = (centralId: string) => number | null;

export interface RewriteResult {
  /** 改写后的图（JSON.stringify 回写；除被改写节点的 graphId 外逐值不变）。
   *  改写后仍须由调用方过 validateGraph——不过不落地（§6.4.3「坏包不落地」） */
  graphJson: string;
  /** 没能落地的引用边，每条一句给人看的指认；非空 = 调用方整组失败 */
  unresolved: string[];
}

/** 按引用边改写：边按 nodeId 定位本图的 subflow / iterate 节点，把它的 graphId
 *  改成「refCentralId → 拉取方本地 id」。三类边进 unresolved——目标不在本地
 *  （resolve 回 null 或非整数：用引用名指认）、节点不在图里、节点不是 subflow /
 *  iterate（坏边：引用名加节点 id）。图里没有边对应的 subflow / iterate 节点
 *  原样留着、不报——编排口保证每个引用节点都有边。同一 nodeId 出现多条边时
 *  后者覆盖前者 */
export function rewriteGraphRefs(
  graphJson: string,
  refs: ReadonlyArray<GraphRefEdge>,
  resolve: ResolveCentral,
): RewriteResult {
  const { raw, nodes } = parseGraph(graphJson, REWRITE_INVALID);
  const byId = indexById(nodes);
  const unresolved: string[] = [];
  for (const ref of refs) {
    const problem = rewriteRef(byId.get(ref.nodeId), ref, resolve);
    if (problem !== null) {
      unresolved.push(problem);
    }
  }
  return { graphJson: JSON.stringify(raw), unresolved };
}

function indexById(nodes: RawNode[]): Map<string, RawNode> {
  const byId = new Map<string, RawNode>();
  for (const node of nodes) {
    if (typeof node.id === "string") {
      byId.set(node.id, node);
    }
  }
  return byId;
}

/** 改写一条边：节点得在、得是 subflow / iterate、目标得是本地的整数 id——否则
 *  回一句指认（进 unresolved），图不动。整数 0 算已解析：编排口的坏边体检用
 *  () => 0 探测结构，别在这里收紧成正整数 */
function rewriteRef(
  node: RawNode | undefined,
  ref: GraphRefEdge,
  resolve: ResolveCentral,
): string | null {
  if (!node || !isSubgraphNode(node)) {
    return `${refLabel(ref)} (${ref.nodeId})`;
  }
  const localId = resolve(ref.refCentralId);
  if (!Number.isInteger(localId)) {
    return refLabel(ref);
  }
  node.graphId = localId;
  return null;
}

function isSubgraphNode(node: RawNode): boolean {
  return node.kind === "subflow" || node.kind === "iterate";
}

function refLabel(ref: GraphRefEdge): string {
  return ref.refName ? ref.refName : ref.refCentralId;
}

// ─── 内嵌密钥检测（设计 §6.6；反目标 A2）───

/** 敏感名称模式（不分大小写）——请求头与查询参数的键共用：鉴权 / 各种 key /
 *  token / secret / cookie / 口令 / 签名 / 凭据。宁可多报，不可漏报（auth 只认
 *  分隔出来的词，Author… 不算） */
export const SENSITIVE_HEADER_KEY_PATTERN =
  /authorization|(?:^|[-_])auth(?:$|[-_])|api[-_]?key|access[-_]?key|private[-_]?key|token|secret|cookie|password|passwd|signature|credential/i;

/** URL 里内嵌账号口令（scheme://user:pass@host）：只看 userinfo 段，路径 /
 *  查询串里的 @ 不算 */
export const URL_USERINFO_PATTERN = /^[a-z][a-z0-9+.-]*:\/\/[^/?#\s]+@/i;

/** 内嵌密钥字段清单的一行——「非空即视为敏感」，不做占位符豁免、不做字段级
 *  白名单。取值形状由字段决定：
 *  - path 写成 headers[].value / query[].value：键值清单规则——键名敏感且值
 *    非空的条目命中，fieldPath 带下标（headers[2].value）；
 *  - 带 pattern：字段值是字符串且匹配才命中；
 *  - 其余：字段非空即命中，fieldPath 就是 path */
export interface SecretFieldRule {
  /** 稳定键：渲染层按它映射 i18n 文案（fieldPath 带下标，当不了键） */
  rule: string;
  nodeKind: string;
  /** 节点下的字段路径 */
  path: string;
  /** 给发布确认对话框用的中文短标签 */
  label: string;
  /** 只在该字段缺席时才算 */
  onlyWithout?: string;
  pattern?: RegExp;
}

/** 内嵌密钥字段清单（设计 §6.6）。后续批次补字段只改这里——新行要有唯一的
 *  rule 键。database 直配三字段里 password 不设门：挂了 dataSourceId 之后残留
 *  的口令照样要发到团队库（反目标 A2） */
export const SECRET_FIELD_PATHS = [
  {
    rule: "http.auth.basic.password",
    nodeKind: "http",
    path: "auth.password",
    label: "basic 密码",
  },
  {
    rule: "http.auth.bearer.token",
    nodeKind: "http",
    path: "auth.token",
    label: "bearer token",
  },
  {
    rule: "http.auth.header.value",
    nodeKind: "http",
    path: "auth.value",
    label: "自定义鉴权头值",
  },
  {
    rule: "http.auth.acs3.accessKeySecret",
    nodeKind: "http",
    path: "auth.accessKeySecret",
    label: "ACS3 AccessKeySecret",
  },
  {
    rule: "http.headers.value",
    nodeKind: "http",
    path: "headers[].value",
    label: "敏感请求头",
  },
  {
    rule: "http.query.value",
    nodeKind: "http",
    path: "query[].value",
    label: "敏感查询参数",
  },
  {
    rule: "http.url.userinfo",
    nodeKind: "http",
    path: "url",
    label: "URL 内嵌账号口令",
    pattern: URL_USERINFO_PATTERN,
  },
  {
    rule: "email.password",
    nodeKind: "email",
    path: "password",
    label: "SMTP 密码",
  },
  {
    rule: "notify.webhookUrl",
    nodeKind: "notify",
    path: "webhookUrl",
    label: "webhook 地址",
  },
  {
    rule: "database.direct.host",
    nodeKind: "database",
    path: "host",
    label: "数据库主机（直配）",
    onlyWithout: "dataSourceId",
  },
  {
    rule: "database.direct.username",
    nodeKind: "database",
    path: "username",
    label: "数据库用户名（直配）",
    onlyWithout: "dataSourceId",
  },
  {
    rule: "database.direct.password",
    nodeKind: "database",
    path: "password",
    label: "数据库密码（直配）",
  },
] as const satisfies readonly SecretFieldRule[];

/** 清单里的全部 rule 键（字面量联合：渲染层做 i18n 映射表时可拿它查漏） */
export type SecretRuleId = (typeof SECRET_FIELD_PATHS)[number]["rule"];

/** 键值清单规则的路径写法（headers[].value）→ 清单字段名；其它路径回 null */
function kvListFieldOf(path: string): string | null {
  const matched = /^(.+)\[\]\.value$/.exec(path);
  return matched === null ? null : matched[1];
}

export interface SecretHit {
  nodeName: string;
  nodeKind: string;
  /** 节点下的字段路径（清单里的 path；键值清单条目带下标） */
  fieldPath: string;
  /** 命中的清单规则键（SECRET_FIELD_PATHS 里的 rule；同一条规则对不同下标同值） */
  rule: string;
}

/** 扫一张图的 graphJson（发布前对闭包里的每张图各调一次）：非空即命中，未知
 *  kind 零命中 */
export function scanEmbeddedSecrets(graphJson: string): SecretHit[] {
  const { nodes } = parseGraph(graphJson, SCAN_INVALID);
  return nodes.flatMap(secretHitsOf);
}

/** 这个节点上的全部命中：只看清单里同 kind 的规则（未知 kind 零命中），按清单次序 */
function secretHitsOf(node: RawNode): SecretHit[] {
  return SECRET_FIELD_PATHS.filter(
    (rule) => rule.nodeKind === node.kind,
  ).flatMap((rule) =>
    hitPathsOf(node, rule).map((fieldPath) =>
      secretHit(node, fieldPath, rule.rule),
    ),
  );
}

function secretHit(node: RawNode, fieldPath: string, rule: string): SecretHit {
  return {
    nodeName: textOf(node.name),
    nodeKind: textOf(node.kind),
    fieldPath,
    rule,
  };
}

/** 一条规则在本节点上的命中路径。onlyWithout 指的引用字段在场时整条规则不
 *  生效：database 直配的 host / username 走元库不算直配；残留的 password 不设
 *  门——死字段也是要发到团队库的口令（反目标 A2） */
function hitPathsOf(node: RawNode, rule: SecretFieldRule): string[] {
  if (rule.onlyWithout !== undefined && isPresent(node[rule.onlyWithout])) {
    return [];
  }
  const listField = kvListFieldOf(rule.path);
  if (listField !== null) {
    return sensitiveKvPaths(node, listField);
  }
  const value = readPath(node, rule.path);
  if (rule.pattern !== undefined) {
    return typeof value === "string" && rule.pattern.test(value)
      ? [rule.path]
      : [];
  }
  return isSecretValue(value) ? [rule.path] : [];
}

/** 点路径取值（auth.password）：中途不是对象回 undefined */
function readPath(node: RawNode, path: string): unknown {
  let cur: unknown = node;
  for (const key of path.split(".")) {
    cur = isRawNode(cur) ? cur[key] : undefined;
  }
  return cur;
}

/** 有值（不是 undefined / null） */
function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/** 非空即敏感：字符串看非空；其它有值的（畸变数据）同样算 */
function isSecretValue(value: unknown): boolean {
  return isPresent(value) && value !== "";
}

/** 键值清单（headers / query）里键名敏感且值非空的条目 → 带下标的路径 */
function sensitiveKvPaths(node: RawNode, field: string): string[] {
  const entries = node[field];
  if (!Array.isArray(entries)) {
    return [];
  }
  return entries.flatMap((entry, index) => {
    const sensitive =
      isRawNode(entry) &&
      typeof entry.key === "string" &&
      SENSITIVE_HEADER_KEY_PATTERN.test(entry.key) &&
      isSecretValue(entry.value);
    return sensitive ? [`${field}[${index}].value`] : [];
  });
}

// ─── 模型引用重绑清单（设计 §6.7；§8 L4 / L5）───

/** 本地三类表的存在性查询（编排口按本地 model / provider / dataSourceConfig 装配） */
export interface RebindLookup {
  hasModel(id: number): boolean;
  hasProvider(id: number): boolean;
  hasDataSource(id: number): boolean;
}

export interface RebindHit {
  nodeName: string;
  nodeKind: string;
  kind: "model" | "provider" | "dataSource" | "localPath";
  /** 引用的本地 id（localPath 项为 null） */
  refId: number | null;
  /** 本地是否命中（localPath 项恒 false——无 id 可查，只提示）。命中 ≠ 语义
   *  正确：同号可能是别的模型，清单只提示核对（§8 L4） */
  hit: boolean;
}

/** 带 modelId 的节点（graph-schema：llm / intent / imageGen / vectorize /
 *  vectorSearch / hybridSearch / rerank） */
const MODEL_REF_KINDS: ReadonlySet<unknown> = new Set([
  "llm",
  "intent",
  "imageGen",
  "vectorize",
  "vectorSearch",
  "hybridSearch",
  "rerank",
]);
/** 带 providerId 的节点（只有 imageGen） */
const PROVIDER_REF_KINDS: ReadonlySet<unknown> = new Set(["imageGen"]);
/** 带 dataSourceId 的节点（只有 database） */
const DATA_SOURCE_REF_KINDS: ReadonlySet<unknown> = new Set(["database"]);
/** 本机绝对路径：Windows 盘符 / UNC / POSIX——不分平台判（发布方与拉取方平台
 *  可以不同）；纯模板（{{input.path}}）不以这些开头，自然不算 */
const ABSOLUTE_PATH_PATTERN = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/;

/** 本地引用规则：字段 → 清单 kind、带这个字段的节点 kind、查哪张表。新增带
 *  这些 id 的节点种类时同步 nodeKinds（漂移守卫在单测里对着 graph-schema 核） */
export const REFERENCE_RULES = [
  {
    field: "modelId",
    kind: "model",
    nodeKinds: MODEL_REF_KINDS,
    exists: "hasModel",
  },
  {
    field: "providerId",
    kind: "provider",
    nodeKinds: PROVIDER_REF_KINDS,
    exists: "hasProvider",
  },
  {
    field: "dataSourceId",
    kind: "dataSource",
    nodeKinds: DATA_SOURCE_REF_KINDS,
    exists: "hasDataSource",
  },
] as const;

/** 拉取落地后扫出「需核对 / 重绑」清单（§6.7）：节点上的本地引用（模型在前、
 *  服务商次之、数据源最后）与 http 节点的本机绝对路径（L5） */
export function scanRebindNeeded(
  graphJson: string,
  lookup: RebindLookup,
): RebindHit[] {
  const { nodes } = parseGraph(graphJson, SCAN_INVALID);
  return nodes.flatMap((node) => rebindHitsOf(node, lookup));
}

function rebindHitsOf(node: RawNode, lookup: RebindLookup): RebindHit[] {
  const localPath = node.kind === "http" && isLocalAbsolutePath(node);
  return [
    ...referenceHitsOf(node, lookup),
    ...(localPath ? [rebindHit(node, "localPath", null, false)] : []),
  ];
}

/** 字段是数字、节点 kind 在规则的清单里才算（未知 kind 不算）；查表经 lookup
 *  的方法调用（保留 this） */
function referenceHitsOf(node: RawNode, lookup: RebindLookup): RebindHit[] {
  return REFERENCE_RULES.flatMap((rule) => {
    const refId = node[rule.field];
    if (!rule.nodeKinds.has(node.kind) || typeof refId !== "number") {
      return [];
    }
    return [rebindHit(node, rule.kind, refId, lookup[rule.exists](refId))];
  });
}

function rebindHit(
  node: RawNode,
  kind: RebindHit["kind"],
  refId: number | null,
  hit: boolean,
): RebindHit {
  return {
    nodeName: textOf(node.name),
    nodeKind: textOf(node.kind),
    kind,
    refId,
    hit,
  };
}

/** http 节点的 binary 请求体是本机绝对路径（§8 L5：跨机器无意义，只提示不改写） */
function isLocalAbsolutePath(node: RawNode): boolean {
  return (
    node.bodyType === "binary" &&
    typeof node.body === "string" &&
    ABSOLUTE_PATH_PATTERN.test(node.body)
  );
}

// ─── 镜像五态判定（设计 §7.1；桌面渲染层裁定 P-46 / P-58 / P-66，
// 2026-12-30 移动端接入批上收——桌面渲染层与移动端消费面共用）───

/** 镜像三列 + 本地 version（编排口状态通道的一行；字段面与宿主无关） */
export interface GraphTeamStatusRow {
  centralId: string | null;
  centralVersion: number | null;
  lastSyncedLocalVersion: number | null;
  localVersion: number;
}

/** 本地图 ↔ 中心条目的关联（发布 / 拉取回执行的基础） */
export interface GraphTeamLink {
  localId: number;
  centralId: string;
}

/** 一次拉取落地的一行（pulledCounts / 拉取摘要的输入） */
export interface GraphTeamPulled extends GraphTeamLink {
  /** true = 本地新建了行；false = 已有镜像行（就地更新，或本就对齐没动） */
  created: boolean;
  /** true = 本地对齐、这次什么都没写；false = 这次写了行 */
  aligned: boolean;
}

export type GraphTeamLibraryState =
  "local" | "synced" | "localChanged" | "centralAhead" | "diverged";

/**
 * 列表行的镜像状态（§7.1，P-46）：
 * - local：没有状态行，或 centralId 为空（纯本地）；
 * - localChanged：lastSyncedLocalVersion !== 本地 version（出「同步到团队」）；
 * - centralAhead：中心当前版本比镜像记录的 centralVersion 新（出「拉取更新」）——
 *   centralVersionNow 不给（中心列表不在手）时永不成立；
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

/** 状态行的最小读取面（mirrorStateOfEntry 的入参） */
type StatusIndex = Record<string, GraphTeamStatusRow>;

/**
 * 某条中心条目在本机的镜像行是哪一张图（(userId, centralId) 唯一——至多一行）：
 * 状态行表里 centralId 对得上它的那一行的键（本地图 id 字符串）；本机没有它的
 * 镜像（表不在手也算）→ undefined（P-66：覆盖闸点名后去重要知道根图在本机叫什么）
 */
export function mirrorGraphIdOf(
  status: StatusIndex | undefined,
  centralId: string,
): number | undefined {
  const hit = Object.entries(status ?? {}).find(
    ([, row]) => row.centralId === centralId,
  );
  return hit === undefined ? undefined : Number(hit[0]);
}

/** 中心条目的最小读取面（mirrorStateOfEntry 的入参） */
interface CentralEntryVersion {
  id: string;
  version: number;
}

/**
 * 某条中心条目在本机的镜像状态（P-58）：按 mirrorGraphIdOf 找到它的那一行，就按
 * libraryRowState 判（中心当前版本取列表里这一条的 version）；本机没有它的镜像 → null。
 */
export function mirrorStateOfEntry(
  status: StatusIndex | undefined,
  entry: CentralEntryVersion,
): GraphTeamLibraryState | null {
  const graphId = mirrorGraphIdOf(status, entry.id);
  const row = graphId === undefined ? undefined : status?.[String(graphId)];
  return row === undefined ? null : libraryRowState(row, entry.version);
}

/**
 * 拉取前要不要先确认（P-58）：本地有未同步改动的两种状态——localChanged（中心
 * 没动、本地改了）与 diverged（两边都改）——再拉就把本地改动盖掉了。确认框的警告句
 * 也按它分流（同一个集合：这些状态下拉取会丢本地改动）。没镜像（null）与其余状态
 * 不用确认：没有本地改动可丢。
 */
export function needsPullConfirm(state: GraphTeamLibraryState | null): boolean {
  return state === "localChanged" || state === "diverged";
}

/** 一批落地行的新建 / 更新计数（拉取对话框的摘要与拉取更新的提示共用一处算法） */
export function pulledCounts(pulled: readonly GraphTeamPulled[]): {
  created: number;
  updated: number;
} {
  const created = pulled.filter((item) => item.created).length;
  return { created, updated: pulled.length - created };
}
