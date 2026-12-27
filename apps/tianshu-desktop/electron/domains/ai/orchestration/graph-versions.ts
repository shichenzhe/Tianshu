/**
 * 工作流版本历史（工作流版本历史批，设计 §5.2）：图每变一次记一版——完整快照
 * （名称 / 描述 / 整份图），标来源，每个图留最近 GRAPH_VERSION_KEEP 版。版本号是
 * 这个图自己的流水号（现有最大值加一），不是乐观锁的 graphDefinition.version。
 * 两个写入点（仓库的 createGraph / updateGraph、对话里的 workflow_write 工具）落库
 * 后各调一次 recordGraphVersion，并且等它兑现才回包 / 广播——连着两次保存靠它
 * 排成先后，否则两次读到同一个最大值、撞唯一索引丢一版。
 * 读取的三个通道（列表 / 某一版 / 恢复）都在这里，仓库构造函数调一次
 * registerGraphVersionHandlers 登记、把 updateGraph 交进来：恢复 = 经它再保存
 * 一次（带乐观锁、来源 rollback），不删后面的版本。摘要与差异读取时现算。
 */
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import { handleUser } from "../../../commons/ipc-user";
import {
  diffGraphVersions,
  summarizeGraphVersionDiff,
  type GraphVersionContent,
  type GraphVersionDiff,
} from "@tianshu/core/graph-version-diff";
import {
  validateGraph,
  type GraphJson,
} from "../../../../src-react/domains/ai/orchestration/api/graph.schema";
import type {
  GraphCreateParams,
  GraphRecord,
  GraphUpdateParams,
  GraphVersionDetail,
  GraphVersionListItem,
  GraphVersionSource,
} from "../../../../src-react/domains/ai/orchestration/api/orchestration.api";

/** 版本的来源——类型单份在渲染层 orchestration.api.ts，这里转一手给主进程的消费者 */
export type { GraphVersionSource };

/** 每个图留多少版 */
export const GRAPH_VERSION_KEEP = 50;

/** 渲染层带来的保存来源：只有 saveSource === "ai" 算 ai，其余（含不填）都是手工 */
export function saveSourceOf(p: GraphCreateParams): GraphVersionSource {
  return p.saveSource === "ai" ? "ai" : "human";
}

/** 记进版本的三样——图行与版本行上都有 */
interface VersionContent {
  name: string;
  description: string | null;
  graphJson: string;
}

/** 图当前这一行，与这个图最新的一版（没有版本时 latest 为 null） */
interface GraphSnapshot {
  row: VersionContent;
  latest: ({ version: number } & VersionContent) | null;
}

/** 读图当前这一行与最新一版。归属校验就在读图行里：不在本人名下（或刚被删）
 *  回 null——不记、不告警（图没了没什么可记的） */
async function readSnapshot(
  graphId: number,
  userId: number,
): Promise<GraphSnapshot | null> {
  const row = await prisma.graphDefinition.findFirst({
    where: { id: graphId, userId },
    // 只选记进版本的三样——appendVersion 把这一行展开在版本行的字面量之后，
    // 图行自己的 version / userId 若被选进来会盖掉算出来的那两个键
    select: { name: true, description: true, graphJson: true },
  });
  if (!row) {
    return null;
  }
  const latest = await prisma.graphDefinitionVersion.findFirst({
    where: { graphId },
    orderBy: { version: "desc" },
    select: { version: true, name: true, description: true, graphJson: true },
  });
  return { row, latest };
}

/** 名称与 graphJson 逐字节相同；描述按语义比——workflow_write 与恢复会存空串、
 *  编辑器存 null，字节比会让一次什么都没改的保存记出一个「没有变化」的版本 */
function sameContent(a: VersionContent, b: VersionContent): boolean {
  return (
    a.name === b.name &&
    (a.description ?? "") === (b.description ?? "") &&
    a.graphJson === b.graphJson
  );
}

/** 与最新一版不同才写版本行（这个图还没有版本则必记第 1 版）：返回新记的版本号，
 *  没记回 null（图不在本人名下，或三样都没变） */
async function appendVersion(
  graphId: number,
  userId: number,
  source: GraphVersionSource,
  snapshot: GraphSnapshot | null,
): Promise<number | null> {
  if (!snapshot) {
    return null;
  }
  const { row, latest } = snapshot;
  // 替身库可能回 undefined：与 null 同样当作「还没有版本」（不走告警分支）
  if (latest != null && sameContent(latest, row)) {
    return null;
  }
  const version = (latest?.version ?? 0) + 1;
  await prisma.graphDefinitionVersion.create({
    data: { userId, graphId, version, source, ...row },
  });
  return version;
}

/** 只留最近 GRAPH_VERSION_KEEP 版：记完第 version 版后，编号 ≤ version − KEEP 的删掉 */
async function pruneVersions(graphId: number, version: number): Promise<void> {
  const cutoff = version - GRAPH_VERSION_KEEP;
  if (cutoff < 1) {
    return;
  }
  await prisma.graphDefinitionVersion.deleteMany({
    where: { graphId, version: { lte: cutoff } },
  });
}

/** 给图记一版：读图当前这一行，与该图最新一版比较，名称 / 描述 / graphJson 有任一处
 *  不同才记；这个图还没有版本则必记第 1 版；随后清理超额的旧版。永不抛——出错
 *  Log.warn（记版本失败不挡保存：调用方的图行此时已经落库） */
export async function recordGraphVersion(
  graphId: number,
  userId: number,
  source: GraphVersionSource,
): Promise<void> {
  let step = "记版本";
  try {
    const snapshot = await readSnapshot(graphId, userId);
    const version = await appendVersion(graphId, userId, source, snapshot);
    if (version !== null) {
      step = "清理旧版";
      await pruneVersions(graphId, version);
    }
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    Log.warn(
      `图 ${graphId} ${step}失败（来源 ${source}；图已保存，不影响保存结果）: ${reason}`,
    );
  }
}

// ─── 读取：三个通道的本体（列表 / 某一版 / 恢复） ───

/** 恢复时复用的仓库写入口（GraphRepository.updateGraph）：校验并规范化 → 带乐观锁
 *  落库 → 记一版；来源由调用方给——恢复传 rollback */
export type GraphUpdater = (
  id: number,
  p: GraphUpdateParams,
  userId: number,
  source: GraphVersionSource,
) => Promise<GraphRecord>;

/** 版本行上读出来的列 */
interface VersionRow {
  id: number;
  graphId: number;
  version: number;
  source: GraphVersionSource;
  name: string;
  description: string | null;
  graphJson: string;
  createdAt: Date;
}

/** 一行版本解析好：nodeCount 取自快照（解析不出是 0）；content 是参与对比的内容
 *  （名称、描述、图），解析不出为 null */
interface LoadedVersion {
  row: VersionRow;
  nodeCount: number;
  content: GraphVersionContent | null;
}

/** 读版本行只选用得到的几列（列表 / 详情 / 恢复共用） */
const VERSION_COLUMNS = {
  id: true,
  graphId: true,
  version: true,
  source: true,
  name: true,
  description: true,
  graphJson: true,
  createdAt: true,
} as const;

/** 定位一行版本：按 id，或按这个图自己的版本号；都限定在本人名下 */
type VersionWhere =
  | { id: number; graphId: number; userId: number }
  | { graphId: number; version: number; userId: number };

/** 读一行版本（不在回 null） */
async function findVersionRow(where: VersionWhere): Promise<VersionRow | null> {
  const row = await prisma.graphDefinitionVersion.findFirst({
    where,
    select: VERSION_COLUMNS,
  });
  return (row as VersionRow | null) ?? null;
}

/** 通道的数字入参都要是正整数：不是就抛错——在碰库之前 */
function requirePositiveInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} 必须是正整数`);
  }
  return value;
}

/** 校验图归当前用户（与 graph.repo 的 assertGraphOwned 同一句话：不存在与他人所有
 *  同报错，不泄露存在性） */
async function assertGraphOwned(
  graphId: number,
  userId: number,
): Promise<void> {
  const row = await prisma.graphDefinition.findFirst({
    where: { id: graphId, userId },
    select: { id: true },
  });
  if (!row) {
    throw new Error(`graph ${graphId} not found`);
  }
}

/** 快照 → 解析结果；解析不出回 undefined（交给后面的判形 / 校验去拒） */
function parseJsonLoose(graphJson: string): unknown {
  try {
    return JSON.parse(graphJson);
  } catch {
    return undefined;
  }
}

/** 快照里的图：解析成对象且 nodes / edges 都是数组才算解析得出；解析不出回 null——
 *  不把它当空图，免得显成「全部节点被删」（计划期裁定 8） */
function parseSnapshot(graphJson: string): GraphJson | null {
  const parsed = parseJsonLoose(graphJson);
  if (parsed === null || typeof parsed !== "object") {
    return null;
  }
  const { nodes, edges } = parsed as { nodes?: unknown; edges?: unknown };
  return Array.isArray(nodes) && Array.isArray(edges)
    ? (parsed as GraphJson)
    : null;
}

/** 一行版本解析好：节点数取自快照（解析不出是 0），内容是名称、描述与图 */
function loadVersion(row: VersionRow): LoadedVersion {
  const graph = parseSnapshot(row.graphJson);
  return {
    row,
    nodeCount: graph ? graph.nodes.length : 0,
    content: graph
      ? { name: row.name, description: row.description, graph }
      : null,
  };
}

/** 算得出就给；算的过程里抛错回 null——两版的对比与摘要都走它：数组的 nodes /
 *  edges 里有非对象条目（如 null）的快照能过 parseSnapshot 的判形，但 core 的
 *  normalizeGraph 会抛 TypeError。契约是「解析不出 → null」，那一版的摘要与
 *  差异都是 null，列表与详情照常返回 */
function computeOrNull<T>(compute: () => T): T | null {
  try {
    return compute();
  } catch {
    return null;
  }
}

/** 这一版相对上一版的差异：没有上一版、上一版不是紧邻的前一版（漏记过一版）、
 *  任一版解析不出（含对比时抛错） → null */
function diffAgainstPrev(
  prev: LoadedVersion | null,
  cur: LoadedVersion,
): GraphVersionDiff | null {
  if (!prev || !prev.content || !cur.content) {
    return null;
  }
  if (prev.row.version !== cur.row.version - 1) {
    return null;
  }
  const before = prev.content;
  const after = cur.content;
  return computeOrNull(() => diffGraphVersions(before, after));
}

/** 这一版的元信息（列表行与详情共用） */
function versionMeta(v: LoadedVersion) {
  return {
    id: v.row.id,
    version: v.row.version,
    source: v.row.source,
    name: v.row.name,
    description: v.row.description,
    createdAt: v.row.createdAt.toISOString(),
    nodeCount: v.nodeCount,
  };
}

/** 某个图的全部版本行，按 version 升序，各自解析好（图已验过归属） */
async function loadVersionsAsc(
  graphId: number,
  userId: number,
): Promise<LoadedVersion[]> {
  const rows = await prisma.graphDefinitionVersion.findMany({
    where: { graphId, userId },
    orderBy: { version: "asc" },
    select: VERSION_COLUMNS,
  });
  return (rows as VersionRow[]).map(loadVersion);
}

/** 这一版相对它上一版（version − 1，不在就是 null）的差异 */
async function diffFromPrevVersion(
  cur: LoadedVersion,
  userId: number,
): Promise<GraphVersionDiff | null> {
  const prevRow = await findVersionRow({
    graphId: cur.row.graphId,
    version: cur.row.version - 1,
    userId,
  });
  return diffAgainstPrev(prevRow && loadVersion(prevRow), cur);
}

/** 列表的一行：摘要是相对上一版的（没有可对照的上一版为 null） */
function toListItem(
  v: LoadedVersion,
  diff: GraphVersionDiff | null,
): GraphVersionListItem {
  if (!diff) {
    return { ...versionMeta(v), summary: null };
  }
  const summary = computeOrNull(() => summarizeGraphVersionDiff(diff));
  return { ...versionMeta(v), summary };
}

/** 某个图的版本列表，新的在前；每行带相对上一版的摘要（通道
 *  orchestration:graphVersions 的处理器本体） */
export async function listGraphVersions(
  graphId: number,
  userId: number,
): Promise<GraphVersionListItem[]> {
  requirePositiveInt(graphId, "graphId");
  await assertGraphOwned(graphId, userId);
  const versions = await loadVersionsAsc(graphId, userId);
  return versions
    .map((cur, index) =>
      toListItem(cur, diffAgainstPrev(versions[index - 1] ?? null, cur)),
    )
    .reverse();
}

/** 某一版：元信息与相对上一版的完整差异（通道 orchestration:graphVersionGet 的
 *  处理器本体）；不在本人名下回 null */
export async function getGraphVersion(
  graphId: number,
  versionId: number,
  userId: number,
): Promise<GraphVersionDetail | null> {
  requirePositiveInt(graphId, "graphId");
  requirePositiveInt(versionId, "versionId");
  await assertGraphOwned(graphId, userId);
  const row = await findVersionRow({ id: versionId, graphId, userId });
  if (!row) {
    return null;
  }
  const cur = loadVersion(row);
  return { ...versionMeta(cur), diff: await diffFromPrevVersion(cur, userId) };
}

/** 要恢复到的那一版：不在本人名下抛 GRAPH_VERSION_NOT_FOUND */
async function requireVersionRow(
  graphId: number,
  versionId: number,
  userId: number,
): Promise<VersionRow> {
  const row = await findVersionRow({ id: versionId, graphId, userId });
  if (!row) {
    throw new Error("GRAPH_VERSION_NOT_FOUND");
  }
  return row;
}

/** 快照按现在的规则过校验：过不了抛 GRAPH_VERSION_INVALID:<错误码，逗号连接>
 *  （恢复的是历史快照，逐条修不了——界面只出一句说明）。解析不出的快照同样交给
 *  validateGraph 判，一样过不了。通过回原样的快照串 */
function validatedSnapshot(graphJson: string): string {
  const validated = validateGraph(parseJsonLoose(graphJson));
  if (!validated.ok) {
    throw new Error(
      `GRAPH_VERSION_INVALID:${validated.issues.map((issue) => issue.code).join(",")}`,
    );
  }
  return graphJson;
}

/** 恢复时交给 updateGraph 的参数：名称与描述取那一版，图是那一版存下来的快照串
 *  （落库前仓库会再校验并规范化），乐观锁版本号是调用方给的 */
function rollbackParams(
  row: VersionRow,
  expectedVersion: number,
): GraphUpdateParams {
  return {
    name: row.name,
    description: row.description ?? undefined,
    graphJson: validatedSnapshot(row.graphJson),
    version: expectedVersion,
  };
}

/** 恢复到某一版 = 再保存一次（通道 orchestration:graphVersionRollback 的处理器
 *  本体）：经仓库的 updateGraph 带乐观锁版本号落库、来源 rollback，不删后面的
 *  版本。版本不在抛 GRAPH_VERSION_NOT_FOUND；快照过不了校验抛
 *  GRAPH_VERSION_INVALID:<码>——这两种都不碰图。图记录由 updateGraph 给，
 *  VERSION_CONFLICT 也由它原样抛出 */
export async function rollbackGraphVersion(
  graphId: number,
  versionId: number,
  expectedVersion: number,
  userId: number,
  updateGraph: GraphUpdater,
): Promise<GraphRecord> {
  requirePositiveInt(graphId, "graphId");
  requirePositiveInt(versionId, "versionId");
  requirePositiveInt(expectedVersion, "expectedVersion");
  await assertGraphOwned(graphId, userId);
  const target = await requireVersionRow(graphId, versionId, userId);
  return updateGraph(
    graphId,
    rollbackParams(target, expectedVersion),
    userId,
    "rollback",
  );
}

function registerListChannel(): void {
  handleUser("orchestration:graphVersions", (_, userId, graphId: number) =>
    listGraphVersions(graphId, userId),
  );
}

function registerDetailChannel(): void {
  handleUser(
    "orchestration:graphVersionGet",
    (_, userId, graphId: number, versionId: number) =>
      getGraphVersion(graphId, versionId, userId),
  );
}

function registerRollbackChannel(updateGraph: GraphUpdater): void {
  handleUser(
    "orchestration:graphVersionRollback",
    (_, userId, graphId: number, versionId: number, expectedVersion: number) =>
      rollbackGraphVersion(
        graphId,
        versionId,
        expectedVersion,
        userId,
        updateGraph,
      ),
  );
}

/** 由仓库构造函数调一次：登记三个通道，把 updateGraph 交进来（恢复复用它的乐观锁） */
export function registerGraphVersionHandlers(deps: {
  updateGraph: GraphUpdater;
}): void {
  registerListChannel();
  registerDetailChannel();
  registerRollbackChannel(deps.updateGraph);
}
