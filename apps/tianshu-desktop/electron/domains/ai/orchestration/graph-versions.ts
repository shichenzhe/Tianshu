/**
 * 工作流版本历史（工作流版本历史批，设计 §5.2）：图每变一次记一版——完整快照
 * （名称 / 描述 / 整份图），标来源，每个图留最近 GRAPH_VERSION_KEEP 版。版本号是
 * 这个图自己的流水号（现有最大值加一），不是乐观锁的 graphDefinition.version。
 * 两个写入点（仓库的 createGraph / updateGraph、对话里的 workflow_write 工具）落库
 * 后各调一次 recordGraphVersion，并且等它兑现才回包 / 广播——连着两次保存靠它
 * 排成先后，否则两次读到同一个最大值、撞唯一索引丢一版。
 */
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import type {
  GraphCreateParams,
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

/** 三样逐字节相同 */
function sameContent(a: VersionContent, b: VersionContent): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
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
  if (latest !== null && sameContent(latest, row)) {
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
