/**
 * 运行抽屉的跟踪规则（工作流列表第 2 批）：抽屉怎么跟住一次运行的判定全收在这里，
 * 纯计算、零 React、零副作用，hook 与界面件只消费不重算。四条规则：
 * 1. 事件缓冲——节点状态事件按 runId 分组缓冲（首节点的推送常早于拿到 runId），
 *    最多留 6 个 runId，超出丢最早的；
 * 2. 能中断的运行——运行中、不带任务，且是手工试运行或它的续跑（manual / retry）；
 * 3. 进度清单两阶段——运行中按图的节点顺序（开始节点不列），打开之前就完成的取节点行、
 *    之后的取实时事件、其余未开始，事件里有、图里没有的排末尾；结束后取轨迹里每个节点的
 *    末次状态与耗时（环里的节点取末轮），图里没跑到的排「未执行」，没有轨迹不出行；
 * 4. 最终输出——取末个成功节点那一轮的节点行全文，没有节点行回落轨迹的输出预览。
 */
import type { RunRecord } from "@/domains/ai/automation/api/automation.api";
import { matchNodeRunRow } from "@/domains/ai/automation/lib/node-run-round";
import type { GraphLastRun, GraphRunNodeRow } from "../api/orchestration.api";
import type { TraceEntry } from "../components/GraphRunTraceView";
import { rowTone } from "./trace-degrade";

/** 单节点的运行状态（事件缓冲与进度行共用；降级由节点行的 fallbackJson 派生） */
export type NodeRunStatus = "running" | "success" | "failed" | "degraded";

/** 单个节点的状态事件（按 runId 缓冲的载荷） */
export interface RunNodeEvent {
  runId: number;
  nodeId: string;
  status: NodeRunStatus;
}

/** 事件缓冲：order 是 runId 的新旧序，runs 是各 runId 的节点状态表 */
export interface RunProgressState {
  order: number[];
  runs: Record<number, Record<string, NodeRunStatus>>;
}

export const EMPTY_RUN_PROGRESS: RunProgressState = { order: [], runs: {} };

/** 抽屉打开时的初始段：输入（跟着当前一次运行）或历史（运行记录） */
export type RunDrawerSection = "input" | "history";

/** 进度行的状态：节点四态之外，轨迹侧的跳过 / 中断，以及未开始 / 未执行 */
export type ProgressStatus =
  NodeRunStatus | "skipped" | "interrupted" | "pending" | "notRun";

/** 进度清单的一行（一个节点） */
export interface ProgressRow {
  id: string;
  name: string;
  status: ProgressStatus;
  durationMs?: number;
}

/** 进度清单的输入：图定义、实时事件、节点行、轨迹与结束标记 */
export interface ProgressArgs {
  graphJson: string;
  live: Record<string, NodeRunStatus>;
  /** 只在运行中阶段给进度清单用：打开之前就已完成的节点；结束后只由
   *  finalOutputOf 拿它取末个成功节点那一轮的全文 */
  nodeRows?: GraphRunNodeRow[];
  trace: TraceEntry[];
  finished: boolean;
}

/** isAbortableRun 只看这三个字段：运行列表的 RunRecord 与单次运行的 AutomationRunDetail
 *  形状略有出入（后者的 sessionId 可为 null，前者不行——两者不能互相顶替），所以按形状收 */
export interface AbortableRunView {
  status: string;
  triggerType: string;
  taskId: number | null;
}

/** 最多缓冲几个 runId：跟踪中的那一次，加上前后几次（续跑、并发的别的触发）足够 */
const RUN_BUFFER_LIMIT = 6;

export function applyNodeEvent(
  state: RunProgressState,
  event: RunNodeEvent,
): RunProgressState {
  const order = state.order.includes(event.runId)
    ? state.order
    : [...state.order, event.runId].slice(-RUN_BUFFER_LIMIT);
  const runs = Object.fromEntries(
    order.map((runId) => [
      runId,
      runId === event.runId
        ? { ...state.runs[runId], [event.nodeId]: event.status }
        : state.runs[runId],
    ]),
  );
  return { order, runs };
}

export function liveStatusOf(
  state: RunProgressState,
  runId: number | null,
): Record<string, NodeRunStatus> {
  if (runId === null) {
    return {};
  }
  return state.runs[runId] ?? {};
}

/** 能中断的运行：运行中、不带任务，且是手工运行（试运行）或续跑（retry）。能中断
 *  的判据是主进程的在途表（graphTestInflight，只收试运行与续跑），而没有任何 IPC
 *  暴露这张表，只能按运行记录的三个字段取保守子集：
 *  - 自动化页的「立即运行」也是 manual，但带任务，登记的是任务在途表，中断不了
 *    （cancelTestRun 对它报 GRAPH_NOT_RUNNING），它在途时主进程也接受发起试运行；
 *  - 带任务的 retry 两种来源分不开（带任务的续跑在图在途表里、调度重试不在）。
 *  所以只有不带任务的才算。带任务的续跑其实能被中断，这里不出按钮只是少一个入口 */
export function isAbortableRun(run: AbortableRunView | undefined): boolean {
  if (run?.status !== "running" || run.taskId !== null) {
    return false;
  }
  return run.triggerType === "manual" || run.triggerType === "retry";
}

export function trackOnOpen(
  lastRun: GraphLastRun | undefined,
  initialSection: RunDrawerSection,
): number | null {
  if (lastRun?.status === "running") {
    return lastRun.id;
  }
  return initialSection === "history" ? (lastRun?.id ?? null) : null;
}

export function newestTopLevelRun(
  page: { items: RunRecord[] } | undefined,
): RunRecord | undefined {
  return page?.items.find((run) => run.triggerType !== "subflow");
}

export function progressRowsOf(args: ProgressArgs): ProgressRow[] {
  const { nodes, ids } = nodesOf(args.graphJson);
  if (args.finished) {
    return finishedRows(args.trace, nodes);
  }
  const done = nodeRowStatus(args.nodeRows);
  const liveOnly = Object.keys(args.live)
    .filter((id) => !ids.has(id))
    .map((id) => ({ id, name: id }));
  return [...nodes, ...liveOnly].map((node) => ({
    id: node.id,
    name: node.name,
    status: args.live[node.id] ?? done[node.id] ?? "pending",
  }));
}

/** 库内 graphJson 的节点清单。开始节点不列：它是参数载体，执行核对它直通——不写
 *  轨迹条目与节点行，却照常推它的状态事件；它的 id 仍算「图里有」，事件才不会把它
 *  落进清单末尾 */
interface GraphNodes {
  /** 要列出的节点（开始节点除外），顺序即图内顺序 */
  nodes: GraphNodeRef[];
  /** 图里声明过的每个节点的 id（含开始节点） */
  ids: Set<string>;
}

const NO_NODES: GraphNodes = { nodes: [], ids: new Set() };

/** 库内 graphJson → 节点清单（开始节点的处理见 GraphNodes）；坏 JSON 按没有节点 */
function nodesOf(graphJson: string): GraphNodes {
  let nodes: unknown;
  try {
    nodes = (JSON.parse(graphJson) as { nodes?: unknown }).nodes;
  } catch {
    return NO_NODES;
  }
  if (!Array.isArray(nodes)) {
    return NO_NODES;
  }
  const refs = nodes.flatMap(toNodeRef);
  return {
    nodes: refs.filter((node) => !node.start),
    ids: new Set(refs.map((node) => node.id)),
  };
}

/** 单个节点声明 → 引用；不是对象的（含 null）、缺 id 的丢弃，缺名 / 空名用 id 顶 */
function toNodeRef(node: unknown): GraphNodeRef[] {
  if (node === null || typeof node !== "object") {
    return [];
  }
  const { id, name, kind } = node as NodeDeclaration;
  if (id === undefined || id === null) {
    return [];
  }
  return [
    {
      id: String(id),
      name: typeof name === "string" && name !== "" ? name : String(id),
      start: kind === "start",
    },
  ];
}

/** 节点行 → 每个节点的状态。行序是最新一轮在前（allRoundsLatestFirst），所以同一个
 *  节点取第一行；成功且带降级标记的是降级 */
function nodeRowStatus(
  rows: GraphRunNodeRow[] | undefined,
): Record<string, NodeRunStatus> {
  const result: Record<string, NodeRunStatus> = {};
  for (const row of rows ?? []) {
    if (row.nodeId in result) {
      continue;
    }
    result[row.nodeId] =
      row.status === "success" && row.fallbackJson
        ? "degraded"
        : (row.status as NodeRunStatus);
  }
  return result;
}

/** 结束后：轨迹里每个节点的末次状态与耗时（首次出现的顺序）。没有轨迹（老运行、
 *  或一开始就失败）不出行——全标成未执行是错的 */
function finishedRows(
  trace: TraceEntry[],
  nodes: GraphNodeRef[],
): ProgressRow[] {
  if (trace.length === 0) {
    return [];
  }
  const byId = new Map<string, ProgressRow>();
  for (const entry of trace) {
    byId.set(entry.id, {
      id: entry.id,
      name: entry.name,
      status: rowTone(entry),
      durationMs: entry.durationMs,
    });
  }
  const ran = [...byId.values()];
  return [...ran, ...notRunRows(nodes, ran)];
}

/** 图里没跑到的节点排「未执行」，追加在轨迹行之后 */
function notRunRows(nodes: GraphNodeRef[], ran: ProgressRow[]): ProgressRow[] {
  const seen = new Set(ran.map((row) => row.id));
  return nodes
    .filter((node) => !seen.has(node.id))
    .map((node) => ({
      id: node.id,
      name: node.name,
      status: "notRun" as const,
    }));
}

/** 最终输出：止于轨迹里末个成功节点（含降级）——同一轮有节点行取全文，没有回落
 *  200 字预览，都没有是 null；不往前找更早的节点——执行核取最终输出的口径也是
 *  末个成功节点 */
export function finalOutputOf(
  trace: TraceEntry[],
  nodeRows?: GraphRunNodeRow[],
): string | null {
  const index = lastSuccessIndex(trace);
  if (index < 0) {
    return null;
  }
  const entry = trace[index];
  const full = matchNodeRunRow(nodeRows, trace, index)?.output;
  return full || entry.outputPreview || null;
}

/** 轨迹里末个 success 条目的下标；没有成功条目是 -1 */
function lastSuccessIndex(trace: TraceEntry[]): number {
  for (let index = trace.length - 1; index >= 0; index -= 1) {
    if (trace[index].status === "success") {
      return index;
    }
  }
  return -1;
}

export function failedEntriesOf(trace: TraceEntry[]): TraceEntry[] {
  return trace.filter((entry) => entry.status === "failed");
}

/** 模块私有的节点引用：图 JSON 解析后的最小形状 */
interface GraphNodeRef {
  id: string;
  name: string;
  /** 开始节点（kind 为 start） */
  start: boolean;
}

/** 图 JSON 里的单个节点声明（只读这三个字段） */
interface NodeDeclaration {
  id?: unknown;
  name?: unknown;
  kind?: unknown;
}
