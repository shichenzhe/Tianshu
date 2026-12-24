/**
 * 汇合等齐的判定（2026-12-24 并行汇合与出错隔离设计，批次 2，§5.3）：
 * 纯函数，只读图与状态——编译层据此登记唤醒（§5.5），执行核的包装层据此
 * 设闸门（§5.4），收尾据此判饿死（§5.6）。约定每个节点至多执行一次：环上
 * 的等齐节点保存期由 validateGraph 拦下。不进 index.ts 的导出面。
 */
import type { GraphRunState } from "./graph-compiler";
import type { GraphJson } from "./graph-schema";

type Edge = GraphJson["edges"][number];

/** 勾了「等所有上游分支完成」的节点 id */
export function waitingJoinIds(json: GraphJson): string[] {
  return json.nodes
    .filter((node) => node.waitForAll === true)
    .map((node) => node.id);
}

/** 唤醒键（登记在条件边的 pathMap 里，形如 `__wake__:<汇合节点 id>`，
 *  不与分支值撞名） */
export function wakeKey(joinId: string): string {
  return `__wake__:${joinId}`;
}

/** 从 from 沿边可达的节点（条件边一律算通——登记唤醒时要覆盖所有可能） */
export function reachableFrom(json: GraphJson, from: string): Set<string> {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    for (const edge of json.edges) {
      if (edge.from === current && edge.to !== "END" && !seen.has(edge.to)) {
        seen.add(edge.to);
        stack.push(edge.to);
      }
    }
  }
  return seen;
}

/** 节点是否执行过（状态里有它的记录）。编译层据此决定等齐节点的出边放行
 *  与否（任务 5） */
export function hasRun(state: GraphRunState, id: string): boolean {
  return id in state.nodes;
}

/** 这次触发真的执行了（设计 §5.4，出边放行的条件）：执行过，且最近一次
 *  触发没有被闸门跳过——跳过会让「在等」比「已处理」多一次，执行把「已处理」
 *  记到与「在等」相同。只看「执行过」不够：环下游的等齐节点每轮重新触发，
 *  跳过的那一轮它上一轮的输出还在 */
export function ranOnLastTrigger(state: GraphRunState, id: string): boolean {
  return (
    hasRun(state, id) &&
    (state.joinWait?.[id] ?? 0) === (state.joinHandled?.[id] ?? 0)
  );
}

/** 条件边被来源的决定堵死：来源执行过，且没走这条边——走了另一边，或
 *  执行了却没写路由（分支类节点降级；条件节点没命中又没配兜底） */
function edgeClosed(
  state: GraphRunState,
  from: string,
  value: string,
  deciding: string | undefined,
): boolean {
  if (from === deciding || !hasRun(state, from)) return false;
  return state.nodeRoutes?.[from] !== value;
}

/** 这条边现在走得过去：正是从 from 出发、不是去 END、目标还没算进活集，
 *  且（条件边）没被来源的决定堵死 */
function edgeOpen(
  state: GraphRunState,
  edge: Edge,
  from: string,
  deciding: string | undefined,
  live: Set<string>,
): boolean {
  if (edge.from !== from || edge.to === "END" || live.has(edge.to)) {
    return false;
  }
  return (
    edge.condition === undefined ||
    !edgeClosed(state, edge.from, edge.condition.value, deciding)
  );
}

/** 入口节点：唯一无入边的节点（有 start 时即 start） */
const entryId = (json: GraphJson): string | undefined =>
  json.nodes.find((node) => !json.edges.some((edge) => edge.to === node.id))
    ?.id;

/** 还可能运行的节点：从入口沿边做闭包。无条件边恒算通；条件边被来源的
 *  决定堵死才不算（见 edgeClosed）。deciding 指定时假装它还没执行——
 *  用于「决定前」的比较 */
export function liveNodes(
  json: GraphJson,
  state: GraphRunState,
  deciding?: string,
): Set<string> {
  const entry = entryId(json);
  const live = new Set<string>(entry === undefined ? [] : [entry]);
  const queue = [...live];
  while (queue.length > 0) {
    const from = queue.pop() as string;
    for (const edge of json.edges) {
      if (!edgeOpen(state, edge, from, deciding, live)) continue;
      live.add(edge.to);
      queue.push(edge.to);
    }
  }
  return live;
}

const startIds = (json: GraphJson): Set<string> =>
  new Set(
    json.nodes.filter((node) => node.kind === "start").map((node) => node.id),
  );

/** 这条入边的来源算跑完了——正在决定的节点算没跑完 */
const sourceDone = (
  state: GraphRunState,
  from: string,
  deciding: string | undefined,
): boolean => from !== deciding && hasRun(state, from);

/** 来源跑完了，且（条件边）走了这条边 */
const walked = (state: GraphRunState, edge: Edge): boolean =>
  edge.condition === undefined ||
  state.nodeRoutes?.[edge.from] === edge.condition.value;

export interface JoinInbound {
  /** 必等：来源没跑完、且还可能运行 */
  pending: string[];
  /** 到达：来源跑完了，且（条件边）走了这条边 */
  arrived: number;
}

/** 汇合节点入边的三种状态（设计 §5.3）：到达 / 必等 / 豁免（其余情况）。
 *  start 的入边恒算到达 */
export function joinInbound(
  json: GraphJson,
  state: GraphRunState,
  joinId: string,
  deciding?: string,
): JoinInbound {
  const live = liveNodes(json, state, deciding);
  const starts = startIds(json);
  const inbound: JoinInbound = { pending: [], arrived: 0 };
  for (const edge of json.edges) {
    if (edge.to !== joinId) continue;
    if (starts.has(edge.from)) inbound.arrived += 1;
    else if (!sourceDone(state, edge.from, deciding)) {
      if (live.has(edge.from)) inbound.pending.push(edge.from);
    } else if (walked(state, edge)) inbound.arrived += 1;
  }
  return inbound;
}

/** 闸门判定（设计 §5.4）：有必等的入边 → 跳过；没有必等也没有到达 →
 *  空转；否则执行 */
export function joinVerdict(
  json: GraphJson,
  state: GraphRunState,
  joinId: string,
): "skip" | "idle" | "run" {
  const { pending, arrived } = joinInbound(json, state, joinId);
  if (pending.length > 0) return "skip";
  return arrived > 0 ? "run" : "idle";
}

/** 唤醒判定（设计 §5.5）：decider 的这次决定判死了 join 的至少一条必等
 *  入边（决定前后比较，决定前把 decider 算作未执行）。join 执行过就不
 *  唤醒——它的入边都落定了 */
export function wakesJoin(
  json: GraphJson,
  state: GraphRunState,
  deciderId: string,
  joinId: string,
): boolean {
  if (hasRun(state, joinId)) return false;
  const before = joinInbound(json, state, joinId, deciderId).pending.length;
  return joinInbound(json, state, joinId).pending.length < before;
}

/** 饿死的等齐节点（设计 §5.6）：跳过过（joinWait）、却没被处理（没有
 *  把 joinHandled 记到与 joinWait 相同） */
export function starvedJoins(json: GraphJson, state: GraphRunState): string[] {
  return waitingJoinIds(json).filter(
    (id) => (state.joinWait?.[id] ?? 0) > (state.joinHandled?.[id] ?? 0),
  );
}
