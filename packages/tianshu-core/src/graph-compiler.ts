/** GraphJson → LangGraph StateGraph（spec §3）：nodes reducer merge、
 * nodeRoutes（按节点记）驱动条件边；recursionLimit 兜底环。同一步多个
 * 条件节点各写各的路由（nodeRoutes 按来源节点 id 记表、reducer merge），
 * 互不覆盖。
 * GA-T2 自 electron/domains/ai/orchestration/graph-compiler.ts 物理搬入
 * @tianshu/core，原位改 re-export，老 import 链不变。
 * API 以 @langchain/langgraph@1.4.18 d.ts 为准：
 * - addEdge(START, 入口) 直连合法（setEntryPoint 已废弃并推荐此法），无需 __entry__ 空节点
 * - recursionLimit 属 invoke 的 RunnableConfig，非 compile 选项——故返回 { graph, config }
 * - 图内 END 常量为 "__end__"，GraphJson 的 to 哨兵是 "END"，挂边时须翻译
 * - `nodeRoutes` 里没有或未映射（含运行期脏值）回落 __fallback__→END；
 *   `route` 通道停写、只留给升级前的检查点
 * - compile 口透出（A1 批 Task 1）：checkpointer/interruptBefore/
 *   interruptAfter 经 GraphCompileOptions 直落 StateGraph.compile()——
 *   仅已定义键透传，缺席/全空即无参调用（透传前行为逐字节一致） */
import { END, START, StateGraph, Annotation } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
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
 * 批 1）——`route` 通道停写 */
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

function assembleGraph(
  json: GraphJson,
  handlers: Record<string, NodeHandler>,
  opts: GraphCompileOptions,
) {
  const entry = findEntryNode(json);
  const { direct, conditional } = buildEdgePlan(json);
  const graph = new StateGraph(GraphState)
    .addNode(
      buildNodeActions(json, handlers, new Set(conditional.map((c) => c.from))),
    )
    .addEdge(START, entry.id);
  for (const edge of direct) {
    graph.addEdge(edge.from, toDestination(edge.to));
  }
  for (const { from, mapping } of conditional) {
    const pathMap: Record<string, string> = { [ROUTE_FALLBACK]: END };
    for (const [value, to] of Object.entries(mapping)) {
      pathMap[value] = toDestination(to);
    }
    graph.addConditionalEdges(
      from,
      // `nodeRoutes` 里没有或未映射（含运行期脏值）回落 __fallback__→END：
      // LangGraph 对 pathMap 查不到的返回值按「不存在节点名」报错会炸整图，
      // 兜底走 END
      (state: GraphRunState) => {
        const route = state.nodeRoutes?.[from] ?? ROUTE_FALLBACK;
        return pathMap[route] !== undefined ? route : ROUTE_FALLBACK;
      },
      pathMap,
    );
  }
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
