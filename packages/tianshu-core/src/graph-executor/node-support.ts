/**
 * 节点执行共享设施（P1-6 第三阶段 2026-12-02 自 executor.ts 拆出）：
 * 执行上下文类型（TraceEntry/NodeContext/GraphRunResult 等）+ 跨节点
 * 复用设施（节点详情落库 writeNodeRecord/trace 追加/模型装载/重试/
 * token 用量提取/分支判定等）。被 ≥2 个节点域或编排层共用——单份于此，
 * node-handlers/* 与 executor.ts 都从这里取。引用是双向的：本文件取
 * executor.ts 的 `graphExecutor` / `runGraphToResult`，executor.ts 取
 * 这里的一切，中间还有 node-degrade.ts——靠函数声明提升与晚调用化解，
 * 不在模块顶层调用对方。
 */
import { classifyError } from "../error-classify";
import {
  compileStateGraph,
  type GraphRunState,
  type NodeResult,
} from "../graph-compiler";
import { GraphInputValue } from "../graph-inputs";
import { GraphTemplateError } from "../graph-prompt";
import {
  type CodeNode,
  type ConditionBranch,
  type GraphNode,
  type HttpKV,
  type VariableTransform,
} from "../graph-schema";
import { type FusedHit } from "../retrieval";
import { clipWithOverflow } from "./node-overflow";
import {
  AgentStreamOptions,
  AutomationTaskRow,
  GraphExecutorPorts,
  GraphRow,
  GraphRunFinishData,
  GraphRunNodeRecordData,
  ProviderRuntimeInfo,
  SkillInfo,
} from "./ports";
import { isDegradedTraceEntry } from "./trace-degraded";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { GraphInterrupt } from "@langchain/langgraph";
import { format as dateFnsFormat } from "date-fns";
import * as path from "node:path";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor, runGraphToResult } from "./executor";

export interface TraceEntry {
  id: string;
  name: string;
  status: "success" | "failed" | "skipped" | "interrupted";
  startedAt: string;
  durationMs: number;
  tokens?: { promptTokens: number; completionTokens: number };
  error?: { code: string; message: string; toolName?: string; detail?: string };
  toolCalls?: Array<{ name: string; ok: boolean; durationMs: number }>;
  outputPreview?: string;
  /** 生成图片（imageGen 节点产物，相对数据根路径）→ 轨迹内缩略图展示 */
  outputImage?: string;
  /** 检索类节点结构化候选预览（hybridSearch/rerank：fused hits JSON 截断
   * 2000，运行历史排查用） */
  hitsPreview?: string;
  /** 候选超限截断标注（rerank 250 上限，"原数→上限"形）——运行历史排查用 */
  hitsTruncated?: string;
  /** 循环节点死信（continue 模式失败项清单）——运行历史排查用 */
  errorOutput?: string;
  /** 降级继续标记（节点 onError=defaultValue）：实际执行失败但以
   * 默认输出继续，此处保留失败原因供运行历史展示 */
  fallback?: { code: string; message: string };
  /** notify 节点桌面通知未送达标注（改进项 9）：no_channel 无通道
   * （无头端未注入 notify 钩子，server 副本落）/ send_failed 发送失败；
   * 已送达缺省不落 */
  notifySkipped?: string;
  /** 断点续跑继承条目（A1 批 Task 3）：本条目复制自 resumeFromRunId 原
   * run 的断点前成功节点，非本 run 实际执行——监控埋点剔除防双计，
   * UI 可据此标注「断点前」 */
  inheritedRunId?: number;
  /** 挂起条目（A1 批 Task 4）：approve 节点 interrupt 挂起——payload 的
   * nodeId/summary（summary 已模板渲染），UI 审批卡据此展示 + 决议 */
  interrupt?: { nodeId: string; summary: string };
  /** 输出被长度上限截断（LLM 节点末轮被截断，节点仍 success）——轨迹视图与单节点测试弹窗据此提示；渲染层副本同构 */
  truncated?: boolean;
}

/** 降级判定住在叶子模块 trace-degraded.ts（零运行时依赖——桌面 uitest E2E 的
 *  core shim 只拷得进它；工作流列表第 3 批自本文件原样搬出）。这里原位再导出：
 *  executor 的再导出名单与既有引用方都不动 */
export { isDegradedTraceEntry } from "./trace-degraded";

export interface GraphRunParams {
  graph: GraphRow;
  task: AutomationTaskRow | null;
  inputs: Record<string, GraphInputValue>;
  triggerType:
    | "schedule"
    | "catchUp"
    | "retry"
    | "manual"
    | "event"
    | "subflow"
    | "webhook";
  attempt: number;
  abort: AbortSignal;
  workspace: { id: number; directoryPath: string | null };
  disabledTools?: () => string[];
  /** 子工作流调用链（图 id 链，防循环引用；顶层执行为空） */
  subflowStack?: string[];
  /** 显式覆盖代码/写节点授权（webhook 等外部触发传 false 对齐 default
   * 任务；缺省维持试运行 task=null 全权语义） */
  codeAuthorized?: boolean;
  /** run 行创建后即回调（webhook 异步响应在图完成前拿 runId 轮询） */
  onRunId?: (runId: number) => void;
  /** 调度相位重放基点（批3A 错过补跑）：advanceTask 按 replayAt 推进
   * 任务调度字段（automation-runner 同名注释）；缺省按 now */
  replayAt?: Date;
  /** 失败断点续跑（A1 批 Task 3）：按原 run 的 thread_id
   * （graph-{graphId}-run-{原runId}）重入 invoke——LangGraph 自最后
   * checkpoint 续跑、仅重试失败节点起的后段；新 run 行新 runId、
   * attempt=原行+1、triggerType=retry（分流权威派生，params 两值被
   * 覆盖）。checkpointer 缺席或续跑链 thread 无 checkpoint 时退化为全新
   * 执行（attempt+1 语义保留，不继承 trace 不误报断点；降级输入经
   * inputSchema 归一，required 缺失抛 resume_inputs_invalid）。前置校验
   * （原 run 存在/失败类终态/归属图一致）失败在 run 行创建前抛出（不落
   * 垃圾行）。调用方约定（review Minor-6）：须持 per-graph 互斥（通道
   * graphTestInflight 先例）——分流自身无并发防护，同 thread 并发 invoke
   * 存在 checkpoint 版本竞争 */
  resumeFromRunId?: number;
  /** 挂起恢复决议（A1 批 Task 4，与 resumeFromRunId 搭配）：在座 = 对
   * interrupted 原挂起 run 以 Command({resume}) 重入同 thread（approve
   * 节点 interrupt() 调用点返回该决议，true/false 路由 true/false 分支）
   * ——缺席 = T3 失败续跑语义（null 输入重入）不变。前置校验：原 run
   * 须为 interrupted（failed 带 payload / interrupted 缺 payload 均拒绝）；
   * 挂起 thread checkpoint 丢失（saver 更换/库清理）抛
   * resume_interrupt_missing（挂起决议不可降级为全新执行——无挂起点可回）
   */
  resumePayload?: boolean;
}

/** 依赖注入 seam：测试经模块 mock 替换三件，产线取 ports 注入的
 * 宿主实现（desktop 经装配层 mock 链继续生效）。toLangChainTools 的
 * defs 参数曾取宽松 unknown[]（宿主 ToolDefinition 与 core 投影存在
 * ToolResult/object 类型缝隙）——A1 批 Task 1 起 ExecutorToolDefinition.
 * execute 放宽为 Promise<ToolResult>（tool-result 单源），缝隙双向
 * 消除、收紧回 ports 形参类型；deps seam 仍是宿主注入面，server spec
 * 直注本厂适配器经方法双变零改动，运行时流经的即宿主原对象（装配层
 * collectTools 产出）零转换 */
export interface GraphExecutorDeps {
  createChatModel(
    ...args: Parameters<GraphExecutorPorts["createChatModel"]>
  ): ReturnType<GraphExecutorPorts["createChatModel"]>;
  toLangChainTools(
    defs: Parameters<GraphExecutorPorts["toLangChainTools"]>[0],
    agent: Parameters<GraphExecutorPorts["toLangChainTools"]>[1],
    opts: Parameters<GraphExecutorPorts["toLangChainTools"]>[2],
  ): ReturnType<GraphExecutorPorts["toLangChainTools"]>;
  compileStateGraph: typeof compileStateGraph;
}

export const defaultDeps: GraphExecutorDeps = {
  // options 缺席收拢为双参调用（A1 批 Task 1 自 desktop 装配层收编）：
  // 真函数第三参可选（内部 options ?? {} 收口），2/3 参运行时全等——
  // 条件仅恢复 vi.fn 严格实参个数匹配的原量纲（polishNodePrompt 两参
  // 直调；modelFor 恒传对象第三参不受影响）
  createChatModel: (provider, modelId, options) =>
    options === undefined
      ? graphExecutor().createChatModel(provider, modelId)
      : graphExecutor().createChatModel(provider, modelId, options),
  toLangChainTools: (defs, agent, opts) =>
    graphExecutor().toLangChainTools(defs, agent, opts),
  compileStateGraph,
};

/** 图级失败（无节点归属）：graph_invalid / graph_recursion_limit 等 */
export class GraphRunFailure extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "GraphRunFailure";
  }
}

/** 节点失败：run.error 聚合格式 node:<id> <code>: <msg> 的数据源 */
export class GraphNodeFailure extends Error {
  constructor(
    public nodeId: string,
    public code: string,
    message: string,
    /** 失败全貌（完整 stderr/响应体/堆栈，构造点已 clip）：落 trace
     * error.detail 与节点失败消息正文，message 仅为 200 字摘要 */
    public detail?: string,
  ) {
    super(message);
    this.name = "GraphNodeFailure";
  }
}

/** 失败详情上限：trace 落库与消息正文的 detail 防失控截断（stderr/
 * 响应体收集上限 64KB，透出取 4KB；超限留首尾各半——报错通常在末尾） */
export const ERROR_DETAIL_LIMIT = 4096;

export function clipDetail(
  text: string,
  limit: number = ERROR_DETAIL_LIMIT,
): string {
  if (text.length <= limit) {
    return text;
  }
  const head = Math.ceil(limit / 2);
  const tail = Math.floor(limit / 2);
  return `${text.slice(0, head)}…（已省略 ${text.length - limit} 字符）…${text.slice(text.length - tail)}`;
}

/** 未知异常 → detail（Error 取堆栈；GraphNodeFailure 自带 detail 优先） */
export function errorDetailOf(e: unknown): string | undefined {
  return e instanceof Error && e.stack ? clipDetail(e.stack) : undefined;
}

export interface RunError {
  code: string;
  message: string;
  nodeId?: string;
}

export interface NodeOutput {
  output: string;
  /** 循环节点死信（continue 模式失败项清单） */
  errorOutput?: string;
  /** notify 节点桌面通知未送达原因码（改进项 9，trace 透传） */
  notifySkipped?: string;
  /** 生成图片相对数据根路径（imageGen 专用，trace 透传） */
  outputImage?: string;
  /** 检索类节点候选序列化预览（hybridSearch，trace 透传） */
  hitsPreview?: string;
  /** 候选超限截断标注（rerank 250 上限，trace 透传） */
  hitsTruncated?: string;
  /** 检索类节点结构化候选（hybridSearch 产出 / rerank 消费回挂；经
   * toNodeUpdate 落 state 供下游检索系节点接力） */
  hits?: FusedHit[];
  route?: string;
  usage?: NodeResult["usage"];
  toolCalls?: TraceEntry["toolCalls"];
  /** 输出撞到长度上限（LLM 节点末轮被截断）：节点照常成功，只标注 */
  truncated?: boolean;
}

/** 节点失败行的定位标记（失败转降级据此原地改写失败行）：失败行落库
 *  后记下这一行的输入预览、开始时间与轮次——改写成成功行时原样带回 */
export interface NodeFailureMark {
  input: string;
  startedAt: number;
  round: number;
}

export interface NodeContext {
  /** 节点详情行归属 run（去会话化 2026-10-28）：null=单节点测试即席不落 */
  runId: number | null;
  abort: AbortSignal;
  workspacePath?: string;
  workspace: { id: number; directoryPath: string | null };
  /** 子工作流节点加载子图按 userId 隔离 */
  userId: number;
  /** C2 批 Task 2（per-step 事件链）：事件归属图 id（事件表 graphId 列
   * ——finishRun 收尾埋点同源取 params.graph.id） */
  graphId: number;
  /** C2 批 Task 2（per-step 事件链）：事件归属用户（finishRun 同口径
   * task?.userId ?? graph.userId ?? null——监控事件 userId 列可空） */
  monitorUserId: number | null;
  /** 代码节点授权：试运行（用户显式触发）或任务完全访问——default
   * 任务的代码节点拒执行（对齐 bash 的 write 审批语义） */
  codeAuthorized: boolean;
  disabledTools?: () => string[];
  /** 子工作流调用链（图 id），循环引用在此拦截 */
  subflowStack: string[];
  skills: SkillInfo[];
  agent: AgentStreamOptions;
  now: Date;
  trace: TraceEntry[];
  modelCache: Map<number, Promise<ModelRuntime>>;
  deps: GraphExecutorDeps;
  /** C4 tools 路由 run 级告警旗标（B2 批 Task 3）：tools:false 模型本 run
   *  已告警过（per-run ctx 共享可变态——同 run 多 llm 节点 warn 恰一次，
   *  跨 run/子工作流各自独立预算；图执行 sessionId null 去会话化，会话键
   *  不可用，run 级键由此落地） */
  toolsWarned?: boolean;
  /** 失败行的定位标记（键=节点 id，值见 NodeFailureMark）：
   *  writeNodeFailureRecord 写完失败行后登记，失败转降级据此原地改写
   *  失败行。按节点 id 存——并行的节点互不顶替 */
  failureMarks: Map<string, NodeFailureMark>;
  /** 在途节点：正在执行的节点的 promise（包装层登记、结束即注销）。
   *  一个节点失败时 invoke 立刻抛出、兄弟节点的任务被引擎提前结算，
   *  失败收尾等这张表清空再落 failed——否则兄弟节点的留痕会落在收尾
   *  之后，trace 被补成「跳过」 */
  inflight: Set<Promise<unknown>>;
  /** 正常返回（含降级）的节点的完整输出（键=节点 id，包装层登记）。
   *  失败收尾时带回结果：invoke 抛错时没有终态 state 可取，完整输出
   *  只能在这里留一份（trace 只存 200 字预览） */
  nodeOutputs: Record<string, string>;
}

export interface ModelRuntime {
  provider: ProviderRuntimeInfo;
  sdkId: string;
  /** 模型类型位（model.type：llm/embedding/reranker…）——rerank 节点判型
   * 用；行缺 type（历史桩/脏行）兜底 llm */
  modelType: string;
}

export interface FinishParams {
  runId: number;
  status: "success" | "failed" | "interrupted";
  trace: TraceEntry[];
  startedAt: number;
  task: AutomationTaskRow | null;
  triggerType: GraphRunParams["triggerType"];
  /** 监控埋点（spec §4.1 #4）：事件归属图 id */
  graphId: number;
  /** 监控埋点：事件归属用户（task 缺席时由调用方回退图归属） */
  userId?: number | null;
  error?: RunError;
  /** 终态 output（成功路径最后成功节点完整 output——graph.run.updated 终态
   * 投影源，server 独有消费面经 publishRunFinished port 跨边界） */
  finalOutput?: string;
  /** 调度相位重放基点（批3A）：advanceTaskAfterRun 透传 advanceTask */
  replayAt?: Date;
}

/** GraphInterrupt 判别（A1 批 Task 4）：interrupt() 的挂起控制流——任何
 * catch 面（重试循环/降级分支/节点包装）不得吞转，须原样重抛交
 * LangGraph checkpoint 挂起（plan Review Focus 3） */
export function isGraphInterrupt(e: unknown): boolean {
  return e instanceof GraphInterrupt;
}

/** llm 节点执行超时重试间隔（与 HTTP 节点同款固定间隔） */
export const LLM_RETRY_INTERVAL_MS = 500;

/** 易抖节点（code/database/email）失败重试：固定 0.5s 间隔（对齐 http/
 * llm 语义）；语义性失败（GraphNodeFailure）重试无益直接上抛；GraphInterrupt
 * 挂起控制流穿透不重试（A1 批 Task 4） */
export async function retryAsync<T>(
  fn: () => Promise<T>,
  retries: number,
): Promise<T> {
  const attempts = (retries ?? 0) + 1;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof GraphNodeFailure || isGraphInterrupt(e)) {
        throw e;
      }
      lastError = e;
      if (attempt < attempts) {
        await new Promise((resolve) =>
          setTimeout(resolve, LLM_RETRY_INTERVAL_MS),
        );
      }
    }
  }
  throw lastError;
}

export function toNodeUpdate(
  nodeId: string,
  done: NodeOutput,
): Partial<GraphRunState> {
  return {
    nodes: {
      [nodeId]: {
        output: done.output,
        ...(done.errorOutput !== undefined
          ? { errorOutput: done.errorOutput }
          : {}),
        usage: done.usage,
        ...(done.hits !== undefined ? { hits: done.hits } : {}),
      },
    },
    ...(done.route ? { route: done.route } : {}),
  };
}

/** branch 节点提示词后缀：约束模型输出可解析 JSON（给模型看，不进 i18n） */
export function branchPrompt(prompt: string, options: string[]): string {
  return `${prompt}\n\n请只输出一个 JSON 对象 {"branch": "<选项>"}，选项取值：${options.join(" | ")}，不要输出任何其他内容。`;
}

/** 子进程结果 → 错误码（纯函数，测试覆盖全分支）；成功返回 null */
export function classifyCodeFailure(outcome: {
  timedOut?: boolean;
  spawnErrorCode?: string;
  aborted?: boolean;
  exitCode?: number;
}): string | null {
  if (outcome.timedOut) {
    return "code_timeout";
  }
  if (outcome.spawnErrorCode === "ENOENT") {
    return "interpreter_missing";
  }
  if (outcome.aborted) {
    return "aborted";
  }
  if ((outcome.exitCode ?? 0) !== 0) {
    return "code_exit_nonzero";
  }
  return null;
}

/** code 分支节点终局解析：stdout 最后一个非空行须精确命中 branchOptions
 * （脚本输出可控，不做 LLM 式宽松解析——echo 标签即路由）；未命中 →
 * branch_parse_error 节点失败。output=标签，与 llm 分支节点同语义 */
export function codeBranchOutcome(
  node: Pick<CodeNode, "id" | "branchOptions">,
  stdout: string,
): NodeOutput {
  const options = node.branchOptions ?? [];
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const label = lines[lines.length - 1] ?? "";
  if (!options.includes(label)) {
    throw new GraphNodeFailure(
      node.id,
      "branch_parse_error",
      `stdout 末行不在分支选项内: ${label.slice(0, 100)}`,
    );
  }
  return { output: label, route: label };
}

/** query 键值对拼进 URL（保留原 query string，值做 URL 编码） */
export function withQueryParams(url: string, query: HttpKV[]): string {
  if (query.length === 0) {
    return url;
  }
  const qs = query
    .map(
      (kv) => `${encodeURIComponent(kv.key)}=${encodeURIComponent(kv.value)}`,
    )
    .join("&");
  return url.includes("?") ? `${url}&${qs}` : `${url}?${qs}`;
}

export async function modelFor(
  ctx: NodeContext,
  node: { modelId: number; temperature?: number; maxTokens?: number },
): Promise<{ model: BaseChatModel; anthropicCache: boolean; sdkId: string }> {
  const runtime = await resolveModelRuntime(ctx, node.modelId);
  return {
    model: ctx.deps.createChatModel(runtime.provider, runtime.sdkId, {
      temperature: node.temperature,
      // 输出 token 预算（llm 节点显式配置；缺席 undefined 由工厂
      // definedFields 省略——各 SDK 缺省生效，ChatAnthropic 4096）
      maxTokens: node.maxTokens,
    }),
    // 严格 provider.type 门控（builder check 七问裁定 1）：仅 type=
    // "anthropic" 注 cache_control（openai-compatible 网关跑 claude 不标
    // ——不享受但不 400）
    anthropicCache: runtime.provider.type === "anthropic",
    // C4 tools 路由（B2 批 Task 3）：模型名串（catalog 谓词判定输入）
    sdkId: runtime.sdkId,
  };
}

/** 节点模型解析缓存（同图多节点共模型只查一次；anthropic 空 apiKey
 * 构造即抛由 handler 的 toNodeFailure 兜住映射节点失败） */
export function resolveModelRuntime(
  ctx: NodeContext,
  modelId: number,
): Promise<ModelRuntime> {
  const cached = ctx.modelCache.get(modelId);
  if (cached) {
    return cached;
  }
  const promise = loadModelRuntime(modelId);
  ctx.modelCache.set(modelId, promise);
  return promise;
}

export async function loadModelRuntime(modelId: number): Promise<ModelRuntime> {
  const ports = graphExecutor();
  const modelRow = await ports.loadModelRow(modelId);
  const providerRow = modelRow
    ? await ports.loadProviderRow(modelRow.providerId)
    : null;
  if (!modelRow || !providerRow) {
    throw new GraphRunFailure(
      "model_missing",
      `节点模型或服务商不存在: ${modelId}`,
    );
  }
  // 凭证列解密（批1A 收口）：密文行解密后再喂 createChatModel
  const secrets = await ports.openProviderSecrets(providerRow);
  return {
    provider: {
      type: providerRow.type,
      baseUrl: providerRow.baseUrl,
      apiKey: secrets.apiKey,
      extraHeaders: secrets.extraHeaders,
    },
    sdkId: modelRow.modelId,
    modelType: modelRow.type ?? "llm",
  };
}

/** LangChain AIMessage usage_metadata（input_tokens/output_tokens）→
 * run/trace 口径；openai 兼容协议另读 response_metadata.usage 兜底，
 * 均缺席则省略（不硬造） */
export function extractTokenUsage(
  raw: unknown,
): NodeResult["usage"] | undefined {
  const meta = (
    raw as {
      usage_metadata?: { input_tokens: number; output_tokens: number };
    }
  )?.usage_metadata;
  if (meta && typeof meta.input_tokens === "number") {
    return {
      promptTokens: meta.input_tokens,
      completionTokens: meta.output_tokens,
    };
  }
  const usage = (
    raw as {
      response_metadata?: {
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
    }
  )?.response_metadata?.usage;
  if (usage && typeof usage.prompt_tokens === "number") {
    return {
      promptTokens: usage.prompt_tokens,
      completionTokens: usage.completion_tokens ?? 0,
    };
  }
  return undefined;
}

/** AIMessage content → 纯文本（string / 分块数组归并） */
export function extractText(raw: unknown): string {
  const content = contentOf(raw);
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map(textPartOf).filter(Boolean).join("\n");
  }
  return content == null ? "" : String(content);
}

export function contentOf(raw: unknown): unknown {
  return raw && typeof raw === "object" && "content" in raw
    ? (raw as { content: unknown }).content
    : raw;
}

export function textPartOf(part: unknown): string {
  if (typeof part === "string") {
    return part;
  }
  const text = (part as { text?: unknown })?.text;
  return typeof text === "string" ? text : "";
}

/** branch 结果 → 选项标签：兼容裸枚举串 / JSON 串 / 对象字段三种形态
 * （真实模型 content 为 JSON 串，结构化直返对象亦可）；全部不合 →
 * branch_parse_error */
export function extractBranchLabel(
  raw: unknown,
  options: string[],
  nodeId: string,
): string {
  for (const candidate of labelCandidates(raw)) {
    const label = matchLabel(candidate, options);
    if (label) {
      return label;
    }
  }
  throw new GraphNodeFailure(
    nodeId,
    "branch_parse_error",
    `结构化输出不合选项: ${previewOf(raw)}`,
  );
}

export function labelCandidates(raw: unknown): string[] {
  if (typeof raw === "string") {
    return [raw];
  }
  const own = Object.values((raw ?? {}) as Record<string, unknown>).filter(
    (v): v is string => typeof v === "string",
  );
  const content = contentOf(raw);
  return [
    ...own,
    ...(typeof content === "string" ? [content] : []),
    ...(Array.isArray(content) ? content.map(textPartOf) : []),
  ];
}

export function matchLabel(
  candidate: string,
  options: string[],
): string | null {
  const trimmed = candidate.trim();
  if (options.includes(trimmed)) {
    return trimmed;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "string" && options.includes(parsed)) {
      return parsed;
    }
    const hit = Object.values(parsed as Record<string, unknown>).find(
      (v) => typeof v === "string" && options.includes(v),
    );
    if (typeof hit === "string") {
      return hit;
    }
  } catch {
    // 非 JSON 候选：留待下一个
  }
  return options.length === 0 && trimmed ? trimmed : null;
}

export function previewOf(raw: unknown): string {
  try {
    return JSON.stringify(raw)?.slice(0, 200) ?? String(raw);
  } catch {
    return String(raw);
  }
}

/** 节点执行详情落库（去会话化 2026-10-28）：Coze 式运行记录——节点
 * 完整输入/输出落 graphRunNode（单节点测试 runId=null 不落，对齐 Coze
 * 即席试跑）；input/output/errorOutput 超 64KB 外置资产文件（C3-a，
 * clipWithOverflow——行内存 2048 前缀 + 外置路径标注，port 缺席/失败
 * 降级现状截断），常量与降级截断单份在 ./node-overflow；环图重入
 * 逐轮落新行（C3-b——round 递增，外置文件名同带轮次段） */

export interface NodeRecordExtra {
  usage?: { promptTokens: number; completionTokens: number };
  toolCalls?: Array<{ name: string; ok: boolean; durationMs: number }>;
  outputImage?: string;
  fallback?: { code: string; message: string };
  errorOutput?: string;
}

/** 环图重入下一轮轮次（C3-b）：现存行数 + 1（首轮无行 → 1；轮次连续
 * 无缺口不变式，行数即最大轮次）——经 port 查宿主行库，不依赖进程内
 * 状态（重启/多装配面下与库内真值一致） */
export async function nextNodeRound(
  runId: number,
  nodeId: string,
): Promise<number> {
  return (await graphExecutor().findNodeRounds(runId, nodeId)) + 1;
}

export async function nodeRecordData(
  ctx: NodeContext,
  node: GraphNode,
  status: "success" | "failed",
  input: string,
  output: string,
  startedAt: number,
  extra: NodeRecordExtra,
  round: number,
): Promise<GraphRunNodeRecordData> {
  const ports = graphExecutor();
  // 三字段同口径外置（C3-a）：field 名入外置文件名尾段，round 入轮次段
  // （C3-b——同节点逐轮各外置一份）；≤64KB 快路径与旧 clipNodeIo
  // 逐字节一致
  const clip = (field: string, value: string) =>
    clipWithOverflow(value, {
      runId: ctx.runId,
      nodeId: node.id,
      field,
      round,
      writeRunAsset: ports.writeRunAsset,
    });
  const inputText = (await clip("input", input)).text;
  const outputText = (await clip("output", output)).text;
  const errorOutputText = extra.errorOutput
    ? (await clip("errorOutput", extra.errorOutput)).text
    : null;
  return {
    runId: ctx.runId as number,
    nodeId: node.id,
    round,
    nodeName: node.name,
    status,
    input: inputText,
    output: outputText,
    toolCallsJson: extra.toolCalls ? JSON.stringify(extra.toolCalls) : null,
    promptTokens: extra.usage?.promptTokens,
    completionTokens: extra.usage?.completionTokens,
    durationMs: Date.now() - startedAt,
    startedAt: new Date(startedAt).toISOString(),
    outputImage: extra.outputImage,
    errorOutput: errorOutputText,
    fallbackJson: extra.fallback ? JSON.stringify(extra.fallback) : null,
  };
}

/** (runId, nodeId, round) 三列复合唯一键 upsert 载体（C3-b 环图重入
 * 逐轮落新行）：create/update 同 data 全量覆盖（失败行附加 errorJson）
 * ——A3 起经 ports.upsertNodeRecord 注入落库 */
export function upsertNodeRecord(
  data: GraphRunNodeRecordData,
): Promise<unknown> {
  return graphExecutor().upsertNodeRecord(data);
}

/** 节点成功详情落 graphRunNode；环图重入逐轮落新行（C3-b——每轮
 * round=现存量+1，首轮 1；validateGraph 不查回边，条件回边下同节点
 * 多轮执行各留一行不再覆盖），upsert 幂等仅在同轮重写时收敛 */
export async function writeNodeRecord(
  ctx: NodeContext,
  node: GraphNode,
  input: string,
  output: string,
  startedAt: number,
  extra: NodeRecordExtra = {},
): Promise<void> {
  if (ctx.runId === null) return; // 单节点测试即席，不留痕
  const round = await nextNodeRound(ctx.runId, node.id);
  await upsertNodeRecord(
    await nodeRecordData(
      ctx,
      node,
      "success",
      input,
      output,
      startedAt,
      extra,
      round,
    ),
  );
}

/** 节点失败落 graphRunNode：output=失败全貌（code: message + detail），
 * errorJson 同 trace error 形状（GraphNodeFailure 无 toolName 归属，
 * 该键缺省——trace error 同款可选字段）；环图重入逐轮落新行（C3-b），
 * 同 writeNodeRecord。写完在 ctx.failureMarks 记下这一行的定位标记
 * ——失败转降级据此把它原地改写成成功行 */
export async function writeNodeFailureRecord(
  ctx: NodeContext,
  node: GraphNode,
  input: string,
  failure: GraphNodeFailure,
  startedAt: number,
): Promise<void> {
  if (ctx.runId === null) return; // 单节点测试即席，不留痕
  const summary = `${failure.code}: ${failure.message}`;
  const output = failure.detail
    ? `${summary}\n【详情】\n${failure.detail}`
    : summary;
  const round = await nextNodeRound(ctx.runId, node.id);
  await upsertNodeRecord({
    ...(await nodeRecordData(
      ctx,
      node,
      "failed",
      input,
      output,
      startedAt,
      {},
      round,
    )),
    errorJson: JSON.stringify({
      code: failure.code,
      message: failure.message,
      detail: failure.detail,
    }),
  });
  ctx.failureMarks.set(node.id, { input, startedAt, round });
}

export function traceSuccess(
  node: GraphNode,
  startedAt: number,
  done: NodeOutput,
): TraceEntry {
  return {
    id: node.id,
    name: node.name,
    status: "success",
    startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    ...(done.usage ? { tokens: done.usage } : {}),
    ...(done.toolCalls?.length ? { toolCalls: done.toolCalls } : {}),
    outputPreview: done.output.slice(0, 200),
    ...(done.outputImage ? { outputImage: done.outputImage } : {}),
    ...(done.hitsPreview ? { hitsPreview: done.hitsPreview } : {}),
    ...(done.hitsTruncated ? { hitsTruncated: done.hitsTruncated } : {}),
    ...(done.errorOutput ? { errorOutput: done.errorOutput } : {}),
    ...(done.notifySkipped ? { notifySkipped: done.notifySkipped } : {}),
    ...(done.truncated ? { truncated: true } : {}),
  };
}

export function traceFailure(
  node: GraphNode,
  startedAt: number,
  failure: GraphNodeFailure,
): TraceEntry {
  return {
    id: node.id,
    name: node.name,
    status: "failed",
    startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    error: {
      code: failure.code,
      message: failure.message.slice(0, 200),
      ...(failure.detail ? { detail: failure.detail } : {}),
    },
  };
}

/** 节点内异常 → GraphNodeFailure（错误码映射：模板缺引用/结构化不合/
 * 模型缺失/LLM 网络分类码） */
export function toNodeFailure(node: GraphNode, e: unknown): GraphNodeFailure {
  if (e instanceof GraphNodeFailure) {
    return e;
  }
  if (e instanceof GraphTemplateError) {
    return new GraphNodeFailure(
      node.id,
      "template_ref_missing",
      `模板变量未定义: ${e.varName}`,
    );
  }
  if (e instanceof GraphRunFailure) {
    return new GraphNodeFailure(node.id, e.code, e.message);
  }
  return new GraphNodeFailure(
    node.id,
    classifyError(e),
    errorMessage(e),
    errorDetailOf(e),
  );
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** run 收尾载荷（finishRunRow port 的入参）：trace 序列化、error 聚合格式化、
 * 时长 / token 用量与收尾时刻；triggerType 供宿主区分子运行（不是列）。除
 * 读取当前时刻外只依赖入参——在 finishRun 的 try 内调用，构造抛错仍走原 catch */
function finishRowDataOf(
  p: FinishParams,
  tokens: ReturnType<typeof sumTokens>,
): GraphRunFinishData {
  return {
    runId: p.runId,
    triggerType: p.triggerType,
    status: p.status,
    graphTrace: JSON.stringify(p.trace),
    error: p.error ? formatRunError(p.error) : null,
    durationMs: Date.now() - p.startedAt,
    promptTokens: tokens?.promptTokens,
    completionTokens: tokens?.completionTokens,
    finishedAt: new Date(),
    degraded: p.trace.some(isDegradedTraceEntry),
  };
}

/** run 收尾（成功/失败同径）：graphTrace/durationMs/tokens/finishedAt
 * 全量落库，error 聚合 node:<id> <code>: <msg> 截 500（sessionId 列
 * 保留但 graph 路径不再写——去会话化 2026-10-28） */
export async function finishRun(
  p: FinishParams,
): Promise<"success" | "failed" | "interrupted"> {
  const ports = graphExecutor();
  const tokens = sumTokens(p.trace);
  // 监控埋点（run 尾派生录制）已退役（C2 批 Task 2，spec 设计决定 3）：
  // 图面事件链改为 executor per-step 直落（recordLlmStep/recordToolStep
  // ports——节点内逐轮逐工具带键落库），此处保留旧派生面（trace 摘要
  // → 每节点一条、modelId 恒 null、tokens 只取末消息 usage）即双计。
  // run 行 tokens 列仍含继承段（run 行口径=本逻辑 run 总消耗，A1 批
  // Task 3 语义不变——与监控事件面互不相干）
  try {
    await ports.finishRunRow(finishRowDataOf(p, tokens));
  } catch (e) {
    // run 行可能已被删除（在途删图先删 run）——收尾落库失败仅记日志，
    // 不向调用方抛（P2025 类预期冲突；外层兜底会把二次 finishRun 抛错
    // 误判为新失败）
    ports.log.warn("图运行收尾落库失败（run 行可能已删除）", p.runId, e);
  }
  // run 终态事件（server graph.run.updated 投影源）：位于 run 行收尾之后、
  // 任务调度推进之前（server 现位次逐字对齐）；desktop 不注入不发。
  // finalOutput 跨边界取完整值（不经 trace 预览重建）
  try {
    ports.publishRunFinished?.({
      runId: p.runId,
      graphId: p.graphId,
      status: p.status,
      ...(p.finalOutput !== undefined ? { finalOutput: p.finalOutput } : {}),
      ...(p.error
        ? { error: { code: p.error.code, formatted: formatRunError(p.error) } }
        : {}),
      promptTokens: tokens?.promptTokens,
      completionTokens: tokens?.completionTokens,
      durationMs: Date.now() - p.startedAt,
    });
  } catch {
    // 事件投影尽力而为（无事件出口/测试环境静默，绝不影响收尾链）
  }
  await advanceTaskAfterRun(p);
  ports.emitAutomationChanged?.(p.task?.id ?? 0);
  return p.status;
}

export function formatRunError(error: RunError): string {
  const text = error.nodeId
    ? `node:${error.nodeId} ${error.code}: ${error.message}`
    : `${error.code}: ${error.message}`;
  return text.slice(0, 500);
}

export function sumTokens(
  trace: TraceEntry[],
): { promptTokens: number; completionTokens: number } | undefined {
  const entries = trace.filter((t) => t.tokens);
  if (entries.length === 0) {
    return undefined;
  }
  return entries.reduce(
    (acc, t) => ({
      promptTokens: acc.promptTokens + (t.tokens?.promptTokens ?? 0),
      completionTokens:
        acc.completionTokens + (t.tokens?.completionTokens ?? 0),
    }),
    { promptTokens: 0, completionTokens: 0 },
  );
}

/** 任务推进：model_missing 标异常停调度（automation-runner failRun 先例，
 * 系统级配置缺失重试无益）；interrupted（A1 批 Task 4）不推进——挂起等
 * 待审批非终态，此处推进会与恢复 run 双计 nextRunAt；相位由决议恢复的
 * 新 run 收尾时按其终态推进一次（review NF-1 闭环：resume 通道对挂起原
 * 行反解任务行传入，failed 续跑/试运行挂起为 task:null 不推进）；
 * 其余复用 advanceTask（manual/event 内部直返） */
export async function advanceTaskAfterRun(p: FinishParams): Promise<void> {
  if (!p.task) {
    return;
  }
  if (p.status === "interrupted") {
    return;
  }
  if (p.error?.code === "model_missing") {
    await graphExecutor().markTaskModelMissing(p.task.id);
    return;
  }
  await graphExecutor().advanceTask(
    p.task,
    new Date(),
    p.status,
    // 子图执行 task 恒 null（上方早退），非空时必为任务级五类触发
    p.triggerType as Parameters<GraphExecutorPorts["advanceTask"]>[3],
    // 批3A 错过补跑：调度相位重放基点透传（缺省按 now 常规推进）
    p.replayAt,
  );
}

export async function runSubflowGraph(
  nodeId: string,
  graphId: number,
  ctx: NodeContext,
  inputs: Record<string, GraphInputValue>,
  outerAbort?: AbortSignal,
): Promise<string> {
  if (ctx.subflowStack.includes(String(graphId))) {
    throw new GraphNodeFailure(
      nodeId,
      "subflow_cycle",
      `子工作流循环引用: ${graphId}`,
    );
  }
  const row = await graphExecutor().findGraphRow(graphId, ctx.userId);
  if (!row) {
    throw new GraphNodeFailure(
      nodeId,
      "subflow_missing",
      `子工作流不存在或不归当前用户: ${graphId}`,
    );
  }
  const result = await runGraphToResult({
    graph: row,
    task: null, // 子图不推进父任务调度（advanceTask 由父图收尾一次）
    inputs,
    triggerType: "subflow",
    attempt: 1,
    abort: outerAbort ?? ctx.abort,
    workspace: ctx.workspace,
    disabledTools: ctx.disabledTools,
    subflowStack: [...ctx.subflowStack, String(row.id)],
  });
  if (result.status !== "success") {
    throw new GraphNodeFailure(
      nodeId,
      "subflow_failed",
      `子工作流执行失败（详见子工作流 #${graphId} 的运行记录）`,
    );
  }
  return result.output;
}

/** 列表拆分：JSON 字符串数组优先（解析失败按非空行），供循环节点 */
export function splitIterateItems(source: string): string[] {
  const trimmed = source.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const strings = parsed.map((item) => String(item));
        // 优先整串判定成功即用（含非字符串项时 String 化）
        if (parsed.every((item) => typeof item === "string")) {
          return strings;
        }
        if (parsed.length > 0) {
          return strings;
        }
      }
    } catch {
      // 非法 JSON：回落按行拆
    }
  }
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** 次数求值：正整数（含纯数字串）返回数值，其余返回 null */
export function parseIterateCount(raw: string): number | null {
  const value = Number(raw.trim());
  return Number.isInteger(value) && value >= 1 ? value : null;
}

/** JSON 点路径解析（a.b / a[0].b 混合；[n] 归一为 .n 段）：
 * root 处 walk，对象按 key、数组按下标；miss 返回 ok:false。导出供测试 */
export function resolveJsonPath(
  root: unknown,
  path: string,
): { ok: boolean; value?: unknown } {
  if (path.trim() === "") {
    return { ok: true, value: root };
  }
  let current: unknown = root;
  const segments = path
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter((seg) => seg !== "");
  for (const seg of segments) {
    if (current === null || typeof current !== "object") {
      return { ok: false };
    }
    if (Array.isArray(current)) {
      const index = Number(seg);
      if (!Number.isInteger(index) || index < 0) {
        return { ok: false };
      }
      current = current[index];
    } else {
      current = (current as Record<string, unknown>)[seg];
    }
    if (current === undefined) {
      return { ok: false };
    }
  }
  return { ok: true, value: current };
}

/** 条件求值：source 与 value 均已模板渲染为字符串后比较。
 * eq/neq/contains 系字符串比较；gt~lte 数字比较（NaN 视为不满足）；
 * isEmpty/notEmpty 不需要 value；regex 非法正则视为不满足 */
export function evalCondition(
  left: string,
  operator: ConditionBranch["conditions"][number]["operator"],
  right: string,
): boolean {
  switch (operator) {
    case "eq":
      return left === right;
    case "neq":
      return left !== right;
    case "contains":
      return left.includes(right);
    case "notContains":
      return !left.includes(right);
    case "isEmpty":
      return left.trim() === "";
    case "notEmpty":
      return left.trim() !== "";
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const a = Number(left);
      const b = Number(right);
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        return false;
      }
      if (operator === "gt") return a > b;
      if (operator === "gte") return a >= b;
      if (operator === "lt") return a < b;
      return a <= b;
    }
    case "regex":
      try {
        return new RegExp(right).test(left);
      } catch {
        return false;
      }
  }
}

/** 工作空间内路径归一（fileRead/fileWrite/docExtract 共用）：相对/绝对
 * 都 resolve 后校验前缀，越界抛 file_outside_workspace */
export function resolveWorkspaceFile(
  nodeId: string,
  rawPath: string,
  ctx: NodeContext,
): string {
  if (!ctx.workspacePath) {
    throw new GraphNodeFailure(
      nodeId,
      "file_workspace_missing",
      "未绑定工作空间目录，文件节点须在绑定了目录的工作空间下执行",
    );
  }
  const resolved = path.resolve(ctx.workspacePath, rawPath);
  const inside =
    resolved === ctx.workspacePath ||
    resolved.startsWith(`${ctx.workspacePath}${path.sep}`);
  if (!inside) {
    throw new GraphNodeFailure(
      nodeId,
      "file_outside_workspace",
      `路径越界（仅可访问工作空间内文件）: ${rawPath}`,
    );
  }
  return resolved;
}

/** 变量操作链求值（纯函数，导出受测）：toNumber 终态可为 number，其余
 * 保持 string；default 仅在当前为空串时兜底；日期算子以 now 为基准
 * （now 取执行时刻、dateAdd/dateFormat 解析当前值，非法日期保持原样） */
export function applyVariableTransforms(
  value: string,
  ops: VariableTransform[],
  now: Date,
): string | number {
  let current: string | number = value;
  for (const op of ops) {
    if (typeof current === "number") {
      break; // toNumber 为终态（后续无字符串语义可应用）
    }
    switch (op.type) {
      case "trim":
        current = current.trim();
        break;
      case "upper":
        current = current.toUpperCase();
        break;
      case "lower":
        current = current.toLowerCase();
        break;
      case "replace":
        current = current.split(op.find).join(op.replacement);
        break;
      case "slice":
        current =
          op.end === undefined
            ? current.slice(op.start)
            : current.slice(op.start, op.end);
        break;
      case "default":
        current = current === "" ? op.value : current;
        break;
      case "append":
        current = `${current}${op.text}`;
        break;
      case "toNumber": {
        const text = current.trim();
        const parsed: number = Number(text);
        current = Number.isFinite(parsed) && text !== "" ? parsed : current;
        break;
      }
      case "now":
        current = now.toISOString();
        break;
      case "dateAdd": {
        const date = new Date(current);
        if (Number.isNaN(date.getTime())) {
          break; // 非法日期串保持原样
        }
        const shifted: Date = new Date(date.getTime());
        if (op.unit === "minutes")
          shifted.setMinutes(shifted.getMinutes() + op.amount);
        else if (op.unit === "hours")
          shifted.setHours(shifted.getHours() + op.amount);
        else if (op.unit === "days")
          shifted.setDate(shifted.getDate() + op.amount);
        else shifted.setMonth(shifted.getMonth() + op.amount);
        current = shifted.toISOString();
        break;
      }
      case "dateFormat": {
        const date = new Date(current);
        if (Number.isNaN(date.getTime())) {
          break; // 非法日期串保持原样
        }
        current = dateFnsFormat(date, op.format);
        break;
      }
    }
  }
  return current;
}
