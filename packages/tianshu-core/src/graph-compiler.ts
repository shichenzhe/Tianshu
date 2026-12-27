/** GraphJson → LangGraph StateGraph（spec §3）：nodes reducer merge、
 * nodeRoutes（按节点记）驱动条件边；recursionLimit 兜底环。同一步多个
 * 条件节点各写各的路由（nodeRoutes 按来源节点 id 记表、reducer merge），
 * 互不覆盖。
 * GA-T2 自 electron/domains/ai/orchestration/graph-compiler.ts 物理搬入
 * @tianshu/core，原位改 re-export，老 import 链不变。
 * API 以 @langchain/langgraph@1.6.0 d.ts 为准：
 * - addEdge(START, 入口) 直连合法（setEntryPoint 已废弃并推荐此法），无需 __entry__ 空节点
 * - recursionLimit 属 invoke 的 RunnableConfig，非 compile 选项——故返回 { graph, config }
 * - 图内 END 常量为 "__end__"，GraphJson 的 to 哨兵是 "END"，挂边时须翻译
 * - `nodeRoutes` 里没有或未映射（含运行期脏值）回落 __fallback__→END；
 *   `route` 通道停写、只留给升级前的检查点
 * - compile 口透出（A1 批 Task 1）：checkpointer/interruptBefore/
 *   interruptAfter 经 GraphCompileOptions 直落 StateGraph.compile()——
 *   仅已定义键透传，缺席/全空即无参调用（透传前行为逐字节一致）
 * - 勾了等齐的节点（`waitForAll`，并行汇合批 2）出边一律是条件边：跳过 / 空转不触发下游，真执行了才放行
 * - 条件边登记唤醒键（设计 §5.5，同批）：从这个节点可达的等齐汇合点，它的
 *   必等入边因这个节点的决定（相对上一次的决定）变少时，由这条条件边一并触发 */
import { END, START, StateGraph, Annotation } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import {
  ranOnLastTrigger,
  reachableFrom,
  wakeKey,
  wakesJoin,
  waitingJoinIds,
  waitsForAll,
} from "./graph-join";
import type { GraphJson } from "./graph-schema";
import type { FusedHit } from "./retrieval";
import type { GraphInputValue } from "./graph-inputs";

export const GRAPH_RECURSION_LIMIT = 25;

export interface NodeResult {
  output: string;
  /** 循环节点死信（onItemError=continue 的失败项清单），下游经
   * {{nodes.<id>.errorOutput}} 引用落侧文件 */
  errorOutput?: string;
  usage?: { promptTokens: number; completionTokens: number };
  /** 检索类节点结构化候选（GA 系 rerank 消费）；模板取值不受影响 */
  hits?: FusedHit[];
}

export interface GraphRunState {
  inputs: Record<string, GraphInputValue>;
  nodes: Record<string, NodeResult>;
  /** 停写（2026-12-24 并行批 1）：路由值改记 nodeRoutes；定义保留给升级前
   *  挂起的检查点续跑，加载不报错后可删 */
  route?: string;
  /** 按节点记的路由表（来源节点 id → 路由值）：同一步多个节点各写各的，
   *  执行了却没写路由的节点也读不到别人留下的值。有条件出边的节点没写
   *  路由时自己的键记成 undefined——不留上一轮的路由值（P2-19） */
  nodeRoutes?: Record<string, string | undefined>;
  /** 汇合等齐（2026-12-24 并行汇合设计，批次 2，§5.2）：等齐节点被提前
   *  触发而跳过的次数 */
  joinWait?: Record<string, number>;
  /** 其中已处理的次数（执行或空转）——收尾比对两者判饿死（§5.6） */
  joinHandled?: Record<string, number>;
}

export type NodeHandler = (
  state: GraphRunState,
) => Promise<Partial<GraphRunState>>;

export interface EdgePlan {
  direct: Array<{ from: string; to: string }>;
  conditional: Array<{ from: string; mapping: Record<string, string> }>;
}

/** 编译产物：compiled graph + invoke 所需 config（recursionLimit 属此层）；
 * graph 类型由 assembleGraph 推断（reducer 通道的 update 含 OverwriteValue，手写泛型对不上） */
export interface CompiledGraph {
  graph: ReturnType<typeof assembleGraph>;
  config: { recursionLimit: number };
}

/** compile 口透传项（A1 批 Task 1）：直落 StateGraph.compile() 参数——
 * checkpointer 挂 saver（断点续跑/interrupt 的持久化基座），interruptBefore/
 * After 为挂起节点名（HITL；compile 期 validate 不存在的节点名即抛）。
 * 类型源 @langchain/langgraph-checkpoint（langgraph 1.6.0 常规依赖，
 * BaseCheckpointSaver 官方契约位）；type-only import，emit 零影响 */
export interface GraphCompileOptions {
  checkpointer?: BaseCheckpointSaver;
  interruptBefore?: Array<string>;
  interruptAfter?: Array<string>;
}

const ROUTE_FALLBACK = "__fallback__";
const END_SENTINEL = "END";

/** 按键取最大值：同一个键一步里至多写一次，取最大值只是对并行写入的防御 */
const maxByKey = (
  prev: Record<string, number>,
  next: Record<string, number>,
) => {
  const merged = { ...prev };
  for (const [key, value] of Object.entries(next)) {
    merged[key] = Math.max(merged[key] ?? 0, value);
  }
  return merged;
};

const GraphState = Annotation.Root({
  inputs: Annotation<Record<string, GraphInputValue>>(),
  nodes: Annotation<Record<string, NodeResult>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({}),
  }),
  route: Annotation<string | undefined>(),
  nodeRoutes: Annotation<Record<string, string | undefined>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({}),
  }),
  joinWait: Annotation<Record<string, number>>({
    reducer: maxByKey,
    default: () => ({}),
  }),
  joinHandled: Annotation<Record<string, number>>({
    reducer: maxByKey,
    default: () => ({}),
  }),
});

/** handler 返回的 route（单个分支值）→ 按节点记的路由表更新。没写 route
 * 时：有条件出边的节点（branched）把自己的键写成 undefined——条件节点没
 * 命中又没配兜底、分支类节点降级都会执行了却没写路由，上一轮的路由值
 * 留着的话，环里不命中的那一轮会走回边直到递归上限（P2-19）；其余节点
 * 原样返回。`route` 通道已停写，它的键一律去掉 */
export function withNodeRoute(
  nodeId: string,
  update: Partial<GraphRunState>,
  branched = false,
): Partial<GraphRunState> {
  const { route, ...rest } = update;
  if (route !== undefined) return { ...rest, nodeRoutes: { [nodeId]: route } };
  return branched ? { ...rest, nodeRoutes: { [nodeId]: undefined } } : rest;
}

/** 纯函数：直连边原样保留；条件边按 from 聚合成 route 值 → 目标映射 */
export function buildEdgePlan(json: GraphJson): EdgePlan {
  const direct: EdgePlan["direct"] = [];
  const conditional = new Map<string, Record<string, string>>();
  for (const edge of json.edges) {
    if (edge.condition) {
      const mapping = conditional.get(edge.from) ?? {};
      mapping[edge.condition.value] = edge.to;
      conditional.set(edge.from, mapping);
    } else {
      direct.push({ from: edge.from, to: edge.to });
    }
  }
  return {
    direct,
    conditional: [...conditional.entries()].map(([from, mapping]) => ({
      from,
      mapping,
    })),
  };
}

/** "END" 哨兵翻译为 LangGraph 的 END（"__end__"），否则为节点 id */
function toDestination(to: string): string {
  return to === END_SENTINEL ? END : to;
}

/** 唯一入口 = 无入边节点恰 1 个（与 validateGraph 的保存期校验同规） */
function findEntryNode(json: GraphJson) {
  const noIncoming = json.nodes.filter(
    (n) => !json.edges.some((e) => e.to === n.id),
  );
  if (noIncoming.length !== 1) {
    throw new Error(
      `graph_invalid: 图须有唯一入口节点，当前无入边节点 ${noIncoming.length} 个`,
    );
  }
  return noIncoming[0];
}

/** 按节点登记 handler；handler 返回的 route 在这里挪进 nodeRoutes（并行
 * 批 1）——`route` 通道停写。`branched` 是有条件出边的节点：没写路由时
 * 清掉自己的键（见 `withNodeRoute`） */
function buildNodeActions(
  json: GraphJson,
  handlers: Record<string, NodeHandler>,
  branched: Set<string>,
) {
  const nodeActions: Record<string, NodeHandler> = {};
  for (const node of json.nodes) {
    const handler = handlers[node.id];
    if (!handler) {
      throw new Error(`graph_invalid: 节点缺执行器: ${node.id}`);
    }
    nodeActions[node.id] = async (state) =>
      withNodeRoute(node.id, await handler(state), branched.has(node.id));
  }
  return nodeActions;
}

/** 仅已定义键落 compile 参数对象；全空/缺席即无参调用（与透传前逐字节
 * 一致——未接 checkpointer 的路径行为零变化，A1 批不变量） */
function compileParamsOf(opts: GraphCompileOptions) {
  const params: GraphCompileOptions = {};
  if (opts.checkpointer !== undefined) {
    params.checkpointer = opts.checkpointer;
  }
  if (opts.interruptBefore !== undefined) {
    params.interruptBefore = opts.interruptBefore;
  }
  if (opts.interruptAfter !== undefined) {
    params.interruptAfter = opts.interruptAfter;
  }
  return Object.keys(params).length > 0 ? params : undefined;
}

/** 新建图构造器并登记全部节点。节点名泛型在这一步放宽成 string——连边函数
 *  按它的类型收参（直接写 `StateGraph<typeof GraphState>` 时泛型是缺省的
 *  `"__start__"`，连 string 的节点名都传不进来） */
const graphBuilderOf = (
  json: GraphJson,
  handlers: Record<string, NodeHandler>,
  branched: Set<string>,
) =>
  new StateGraph(GraphState).addNode(
    buildNodeActions(json, handlers, branched),
  );

type GraphBuilder = ReturnType<typeof graphBuilderOf>;

const outKey = (at: number) => `out:${at}`;

/** 直连边原样加；勾了等齐的节点的直连出边不在这里加（见 addJoinOutEdges） */
function addDirectEdges(graph: GraphBuilder, json: GraphJson): void {
  for (const edge of buildEdgePlan(json).direct) {
    if (!waitsForAll(json, edge.from)) {
      graph.addEdge(edge.from, toDestination(edge.to));
    }
  }
}

/** 勾了等齐的节点的直连出边：改成条件边，这次触发真执行了才把每条出边的
 *  目标一并放行——跳过 / 空转时不往下走（判定见 ranOnLastTrigger） */
function addJoinOutEdges(graph: GraphBuilder, json: GraphJson): void {
  for (const joinId of waitingJoinIds(json)) {
    const outs = json.edges.filter(
      (edge) => edge.from === joinId && edge.condition === undefined,
    );
    if (outs.length === 0) continue;
    const pathMap: Record<string, string> = {};
    outs.forEach((edge, at) => {
      pathMap[outKey(at)] = toDestination(edge.to);
    });
    graph.addConditionalEdges(
      joinId,
      (state: GraphRunState) =>
        ranOnLastTrigger(state, joinId) ? Object.keys(pathMap) : [],
      pathMap,
    );
  }
}

/** 条件边按来源聚合，一组一条路由函数 */
function addBranchEdges(graph: GraphBuilder, json: GraphJson): void {
  for (const { from, mapping } of buildEdgePlan(json).conditional) {
    const { pathMap, wakeable } = branchTargetsOf(json, from, mapping);
    graph.addConditionalEdges(
      from,
      branchRouter(json, from, pathMap, wakeable),
      pathMap,
    );
  }
}

/** 条件边的 pathMap：路由值 → 目标，外加从这个节点可达的等齐汇合点的
 *  唤醒键（设计 §5.5）——这次决定相对这个节点上一次的决定，让某个汇合点
 *  的必等入边变少了，路由函数就把唤醒键一并返回（判定见 wakesJoin） */
function branchTargetsOf(
  json: GraphJson,
  from: string,
  mapping: Record<string, string>,
) {
  const pathMap: Record<string, string> = { [ROUTE_FALLBACK]: END };
  for (const [value, to] of Object.entries(mapping)) {
    pathMap[value] = toDestination(to);
  }
  const reachable = reachableFrom(json, from);
  const wakeable = waitingJoinIds(json).filter((id) => {
    if (!reachable.has(id)) return false;
    const key = wakeKey(id);
    // 分支值撞了唤醒键名：让位给用户的分支——这个汇合点本次不唤醒
    if (!Object.hasOwn(pathMap, key)) pathMap[key] = id;
    return pathMap[key] === id;
  });
  return { pathMap, wakeable };
}

/** 条件边的路由函数：返回路由值对应的键；这次决定让某个等齐汇合点的必等
 *  入边相对这个节点上一次的决定变少了，就连同它的唤醒键一起返回（同一条
 *  条件边走向多个目标，判定见 wakesJoin）。闭包里记着这个节点上一次返回的
 *  键：编译产物每次运行现编译、不跨运行，它只活在一次运行里。
 *  `nodeRoutes` 里没有或未映射（含运行期脏值）回落 __fallback__→END：
 *  LangGraph 对 pathMap 查不到的返回值按「不存在节点名」报错会炸整图。
 *  「映射了」只认自有键：普通对象拿 `!== undefined` 判时，`toString` /
 *  `constructor` 这类运行期脏值会撞上继承属性——返回的键被 langgraph 拿去
 *  查目标，查到的是个函数，同样炸整图。
 *  没有可唤醒的汇合节点时照旧只返回单个值 */
function branchRouter(
  json: GraphJson,
  from: string,
  pathMap: Record<string, string>,
  wakeable: string[],
) {
  const gated = waitsForAll(json, from);
  let last: string | undefined; // 这个节点上一次返回的键（本次运行内）
  return (state: GraphRunState): string | string[] => {
    if (gated && !ranOnLastTrigger(state, from)) return [];
    const route = state.nodeRoutes?.[from] ?? ROUTE_FALLBACK;
    const key = Object.hasOwn(pathMap, route) ? route : ROUTE_FALLBACK;
    // 这次决定本来就走向那个汇合节点时不必再带唤醒键（同一个目标只列一次）
    const wakes = wakeable.filter(
      (id) => id !== pathMap[key] && wakesJoin(json, state, from, id, last),
    );
    last = key;
    return wakes.length === 0 ? key : [key, ...wakes.map(wakeKey)];
  };
}

function assembleGraph(
  json: GraphJson,
  handlers: Record<string, NodeHandler>,
  opts: GraphCompileOptions,
) {
  const entry = findEntryNode(json);
  const branched = new Set(
    buildEdgePlan(json).conditional.map((edge) => edge.from),
  );
  const graph = graphBuilderOf(json, handlers, branched).addEdge(
    START,
    entry.id,
  );
  addDirectEdges(graph, json);
  addBranchEdges(graph, json);
  addJoinOutEdges(graph, json);
  const params = compileParamsOf(opts);
  return params === undefined ? graph.compile() : graph.compile(params);
}

export function compileStateGraph(
  json: GraphJson,
  handlers: Record<string, NodeHandler>,
  opts?: GraphCompileOptions,
): CompiledGraph {
  return {
    graph: assembleGraph(json, handlers, opts ?? {}),
    config: { recursionLimit: GRAPH_RECURSION_LIMIT },
  };
}
