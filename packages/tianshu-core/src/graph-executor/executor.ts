/**
 * 图执行编排（spec §4）：run 落库 → 逐节点（模板渲染 → LangChain 模型/
 * agent → 节点详情落 graphRunNode → trace 追加）→ 收尾（run/task/
 * usage）。全部异常吞掉落库返回 "failed"，绝不向调用方抛。
 * checkpointer 解封（A1 批 Task 1）：compileStateGraph 透出
 * checkpointer/interruptBefore/interruptAfter compile 口（T7 冻结的
 * 「接入即换」兑现），经可选 port graphCompileOptions 注入——缺席即
 * 两参调用（未接 saver 路径行为零变化）；invoke 既有 thread_id 供
 * 断点续跑同 thread 重入。
 *
 * P1-6 第三阶段（2026-12-02）：31 kind 执行器拆居 node-handlers/（每
 * kind 一文件，与前端 node-fields/ 对称——新增 kind = 新文件 + 注册表
 * 一键）；跨域共享设施拆居 node-support.ts。本文件留守编排层（run 生命
 * 周期/resume/收尾/单节点测试/ports 装配）+ NODE_HANDLER_MAKERS 注册表
 * （映射类型编译期穷尽）。公共 API 面经文件尾 re-export 逐字不变。
 */
import { classifyError } from "../error-classify";
import {
  type GraphRunState,
  type NodeHandler,
  type NodeResult,
} from "../graph-compiler";
import {
  GraphInputValue,
  normalizeGraphInputs,
  parseInputSchema,
} from "../graph-inputs";
import { validateGraph, type GraphJson, type GraphNode } from "../graph-schema";
import { joinVerdict, starvedJoins, waitsForAll } from "../graph-join";
import { clipNodeIo } from "./node-overflow";
import { AgentStreamOptions, GraphExecutorPorts, SkillInfo } from "./ports";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  Command,
  GraphRecursionError,
  isNodeError,
} from "@langchain/langgraph";
import * as path from "node:path";
import {
  GraphNodeFailure,
  GraphRunFailure,
  applyVariableTransforms,
  classifyCodeFailure,
  codeBranchOutcome,
  defaultDeps,
  errorMessage,
  evalCondition,
  extractText,
  finishRun,
  isGraphInterrupt,
  loadModelRuntime,
  parseIterateCount,
  previewOf,
  resolveJsonPath,
  splitIterateItems,
  toNodeFailure,
  traceFailure,
  withQueryParams,
  type FinishParams,
  type GraphExecutorDeps,
  type GraphRunParams,
  type NodeContext,
  type RunError,
  type TraceEntry,
} from "./node-support";
import { degradeToDefault, singleNodeOutcome } from "./node-degrade";
import {
  makeLlmNodeHandler,
  makeCodeNodeHandler,
  makeHttpNodeHandler,
  makeFileReadNodeHandler,
  makeNotifyNodeHandler,
  makeSubflowNodeHandler,
  makeIterateNodeHandler,
  makeLibrarySearchNodeHandler,
  makeJsonParseNodeHandler,
  makeJsonStringifyNodeHandler,
  makeConditionNodeHandler,
  makeApproveNodeHandler,
  makeIntentNodeHandler,
  makeFileWriteNodeHandler,
  makeDocExtractNodeHandler,
  makeDelayNodeHandler,
  makeImageGenNodeHandler,
  makeVectorizeNodeHandler,
  makeVectorSearchNodeHandler,
  makeHybridSearchNodeHandler,
  makeRerankNodeHandler,
  makeDatabaseNodeHandler,
  makeExcelReadNodeHandler,
  makeExcelWriteNodeHandler,
  makeCsvReadNodeHandler,
  makeCsvWriteNodeHandler,
  makeVariableNodeHandler,
  makeAggregateNodeHandler,
  makeEmailNodeHandler,
  makeMergeNodeHandler,
} from "./node-handlers";

/** 图执行结果：status + 终点节点完整 output（子工作流节点消费）。
 * interrupted（A1 批 Task 4）= approve 挂起等待人工决议（resumePayload
 * 恢复后另起新 run）——非终态失败 */
export interface GraphRunResult {
  status: "success" | "failed" | "interrupted";
  /** 最后一个成功节点的完整 output；失败/无成功节点为空串 */
  output: string;
  /** 各节点完整 output（webhook 自定义响应模板渲染 {{nodes.x.output}}）：
   *  成功取终态 state；失败取已正常返回（含降级）的节点，没有的键不在 */
  nodeOutputs?: Record<string, string>;
  /** 本次运行的 runId（异步 job 状态查询定位） */
  runId?: number;
}

/**
 * 单图执行（所有异常吞掉落库，绝不向调度器抛出）。
 * 返回值仅用于测试断言与调用方记账：最终 run.status。
 */
export async function executeGraphRun(
  params: GraphRunParams,
  deps: GraphExecutorDeps = defaultDeps,
): Promise<"success" | "failed" | "interrupted"> {
  return (await runGraphToResult(params, deps)).status;
}

/** 子工作流/循环节点复用的执行内核：完整跑一遍图并返回终点 output */
export async function runGraphToResult(
  params: GraphRunParams,
  deps: GraphExecutorDeps = defaultDeps,
): Promise<GraphRunResult> {
  const startedAt = Date.now();
  // 断点续跑预处理（A1 批 Task 3）：置前于 run 行创建——前置校验失败即
  // 抛出（可读错误回传调用方，不落垃圾 run 行；执行期异常仍走下方吞错
  // 落库收尾）
  const resume =
    params.resumeFromRunId != null ? await planResume(params) : null;
  const runId = await createRunRow(
    resume
      ? { ...params, attempt: resume.attempt, triggerType: "retry" }
      : params,
  );
  params.onRunId?.(runId);
  try {
    const json = parseGraphJson(params.graph.graphJson);
    return await runGraph(params, deps, json, runId, startedAt, resume);
  } catch (e) {
    graphExecutor().log.error("图执行异常", params.graph.id, e);
    await finishRun({
      runId,
      status: "failed",
      trace: [],
      startedAt,
      task: params.task,
      triggerType: params.triggerType,
      // 监控埋点（spec §4.1 #4）：收尾事件归属图/用户（task 缺席回退图归属）
      graphId: params.graph.id,
      userId: params.task?.userId ?? params.graph.userId ?? null,
      error: toRunError(e),
      replayAt: params.replayAt,
    });
    return { status: "failed", output: "" };
  }
}

/** 可续跑的原 run 终态（run 行 status 值域 running|success|failed|skipped
 * |interrupted——可续跑=failed（T3 断点续跑，含 user_aborted/调度 stop 等
 * 一切 failed 收尾，其 checkpoint 停在最后成功节点，重入语义成立）+
 * interrupted（A1 批 Task 4 挂起恢复，须带 resumePayload） */
const RESUMABLE_RUN_STATUSES = new Set(["failed", "interrupted"]);

/** 挂起恢复的 Command resume 载荷（A1 批 Task 4）：langgraph 1.6.0 对
 * Command 判空走 truthiness——resume:false 即 EmptyInputError（probe 实
 * 证），拒绝决议经 truthy 哨兵 "reject" 承载；approve handler 判
 * `decision === true` 收窄（非 true 即拒绝，哨兵/异常值一律落拒绝
 * 安全侧） */
const RESUME_REJECT_SENTINEL = "reject";

/** 断点续跑分流计划（A1 批 Task 3）：原 run 行校验 + 语义派生 */
interface ResumePlan {
  /** 续跑链候选 run id 序列（自身在前，祖先按 trace inheritedRunId 回溯
   * ——review I-2）：探测取首个有 checkpoint 的 thread 重入 */
  candidateRunIds: number[];
  /** 断点前成功节点 trace（原序复制 + inheritedRunId 标注；仅重入路径
   * 预植新 run 视图——降级全新执行不继承） */
  inheritedTrace: TraceEntry[];
  /** 新 run 行 attempt（原行 +1，分流唯一权威——params.attempt 被覆盖） */
  attempt: number;
  /** 挂起恢复（A1 批 Task 4）：原 run 为 interrupted 且 resumePayload 在座
   * ——invoke 输入为 Command({resume}) 而非 null 重入 */
  interruptResume: boolean;
}

/** 断点续跑前置校验与计划派生：原 run 存在、归属图一致、失败/挂起类终态；
 * attempt+1 与继承 trace 单源于此（通道层无需自行推算）。挂起恢复
 * （A1 批 Task 4）分流：interrupted 须带 resumePayload、failed 不得带
 * （决议只对挂起点有意义） */
async function planResume(params: GraphRunParams): Promise<ResumePlan> {
  const ports = graphExecutor();
  if (!ports.findRunRow) {
    throw new GraphRunFailure(
      "resume_unsupported",
      "断点续跑未装配（findRunRow port 缺席）",
    );
  }
  const row = await ports.findRunRow(params.resumeFromRunId!);
  if (!row) {
    throw new GraphRunFailure(
      "run_not_found",
      `原 run 不存在: ${params.resumeFromRunId}`,
    );
  }
  if (row.graphId !== params.graph.id) {
    throw new GraphRunFailure(
      "run_graph_mismatch",
      `原 run ${row.id} 不归属图 ${params.graph.id}（graphId=${row.graphId}）`,
    );
  }
  if (!RESUMABLE_RUN_STATUSES.has(row.status)) {
    throw new GraphRunFailure(
      "run_not_failed",
      `原 run ${row.id} 状态为 ${row.status}，仅失败 run 可断点续跑`,
    );
  }
  const interruptResume = params.resumePayload !== undefined;
  if (row.status === "interrupted" && !interruptResume) {
    throw new GraphRunFailure(
      "run_resume_payload_required",
      `原 run ${row.id} 为挂起态，恢复须携带审批决议（resumePayload）`,
    );
  }
  if (row.status === "failed" && interruptResume) {
    throw new GraphRunFailure(
      "run_not_interrupted",
      `原 run ${row.id} 为失败态而非挂起态，仅挂起 run 可带审批决议（resumePayload）`,
    );
  }
  return {
    candidateRunIds: await resumeChainRunIds(row.id),
    inheritedTrace: inheritedTraceOf(row.graphTrace, row.id),
    attempt: row.attempt + 1,
    interruptResume,
  };
}

/** 续跑链回溯上限（review I-2）：链深=已续跑次数，正常 2-3；病态环/
 * 超长链在此截断（探测全 miss 即降级，不会误挂） */
const RESUME_CHAIN_LIMIT = 16;

/** 续跑链 run id 序列（review Important-2）：checkpoint 续跑 run 的
 * checkpoint 落**原** thread——自身 thread 恒空，对其再续跑须沿 trace
 * inheritedRunId 回溯到有 checkpoint 的祖先 thread。自身在最前（新鲜
 * run 自身 thread 即命中，语义不变）；祖先按发现序（BFS 单链即链序）。
 * 行删除/坏 trace 跳过展开（其 id 仍参与探测——run 删除面已连带清
 * thread，探测自然 miss，无需额外校验） */
async function resumeChainRunIds(selfId: number): Promise<number[]> {
  const ports = graphExecutor();
  const seen = new Set<number>([selfId]);
  const ordered = [selfId];
  const queue = [selfId];
  while (queue.length > 0 && ordered.length < RESUME_CHAIN_LIMIT) {
    const row = await ports.findRunRow!(queue.shift()!);
    if (!row?.graphTrace) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.graphTrace);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) {
      continue;
    }
    for (const entry of parsed) {
      const source = (entry as TraceEntry).inheritedRunId;
      if (typeof source === "number" && !seen.has(source)) {
        seen.add(source);
        ordered.push(source);
        queue.push(source);
      }
    }
  }
  return ordered;
}

/** 原 run graphTrace → 断点前成功节点条目：失败节点由重入重试产出新
 * 条目（不继承），skipped 由 appendSkippedEntries 按新 run 执行面重算
 * （不继承）；坏 JSON/非数组容错空集（老 run 无 trace 时继承面为空，
 * 重入仍成立——checkpoint 是执行面事实源，trace 只是视图） */
function inheritedTraceOf(
  graphTrace: string | null,
  runId: number,
): TraceEntry[] {
  if (!graphTrace) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(graphTrace);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed
    .filter(
      (entry): entry is TraceEntry =>
        entry !== null &&
        typeof entry === "object" &&
        (entry as TraceEntry).status === "success",
    )
    .map((entry) => ({ ...entry, inheritedRunId: runId }));
}

/** 重入决策（A1 批 Task 3，review I-2 链化）：checkpointer 在座且续跑链
 * 上任一 thread 已有 checkpoint（getTuple 逐候选探测，自身在前）→ 返回
 * 该 thread（null 输入重入，LangGraph 自最后 checkpoint 续跑失败节点）；
 * 全 miss → null=退化为全新执行（新 run 自有 thread + 常规输入，attempt+1
 * 语义保留不误报断点）。单候选探测抛错吞掉继续（saver 抖动按 miss，
 * 退化为全新执行绝不炸 run） */
async function resumableThreadId(
  compileOpts:
    | ReturnType<NonNullable<GraphExecutorPorts["graphCompileOptions"]>>
    | undefined,
  candidateRunIds: number[],
  graphId: number,
): Promise<string | null> {
  const saver = compileOpts?.checkpointer;
  if (!saver) {
    return null;
  }
  for (const runId of candidateRunIds) {
    const threadId = `graph-${graphId}-run-${runId}`;
    try {
      const tuple = await saver.getTuple({
        configurable: { thread_id: threadId },
      });
      if (tuple) {
        return threadId;
      }
    } catch {
      // 单候选探测失败按 miss 继续
    }
  }
  return null;
}

/** 降级全新执行的输入归一（review Important-1）：resume 通道传 {}——
 * 原 run 输入只存在于 checkpoint 态，无 saver 即不可复原，default 填充
 * 是唯一兜底（normalizeGraphInputs 为唯一归一位置，通道与 core 此前均
 * 未调）。required 缺失即抛 resume_inputs_invalid（runGraphToResult 兜底
 * 收尾为 failed run 行，错误可读——不静默以空输入秒败于模板渲染） */
function degradeResumeInputs(
  json: GraphJson,
  raw: Record<string, GraphInputValue>,
): Record<string, GraphInputValue> {
  const result = normalizeGraphInputs(parseInputSchema(json.inputSchema), raw);
  if (!result.ok) {
    throw new GraphRunFailure(
      "resume_inputs_invalid",
      `降级续跑输入无法复原（原 run 无 checkpoint，输入只存在于 checkpoint 态）: ${result.issues.map((issue) => issue.message).join("; ")}`,
    );
  }
  return result.inputs;
}

/** 全新执行入口归一（automation/webhook 通道修复，与通道层归一同源
 *  normalizeGraphInputs）：非必填缺值 default 填充、required 缺失抛
 *  inputs_invalid（runGraphToResult catch 收尾 failed run，结构化可读
 *  报错取代模板渲染期「模板变量未定义」）；空声明直通语义不变 */
function normalizeFreshInputs(
  json: GraphJson,
  raw: Record<string, GraphInputValue>,
): Record<string, GraphInputValue> {
  const result = normalizeGraphInputs(parseInputSchema(json.inputSchema), raw);
  if (!result.ok) {
    throw new GraphRunFailure(
      "inputs_invalid",
      `输入参数无效: ${result.issues.map((issue) => issue.message).join("; ")}`,
    );
  }
  return result.inputs;
}

/** 断点续跑目标 graphJson（A1 批 Task 3，通道层消费）：run 行快照可解
 * （validateGraph 过）即用快照——checkpoint 状态由快照结构产生，图改后
 * 按现行版本续跑会结构错位；截断坏 JSON（>64KB snapshot 裸截断）/校验
 * 不过回落现行版本 */
export function resumeGraphJsonOf(
  currentGraphJson: string,
  snapshot: string | null | undefined,
): string {
  if (typeof snapshot !== "string" || snapshot.trim() === "") {
    return currentGraphJson;
  }
  try {
    const validated = validateGraph(JSON.parse(snapshot));
    if (validated.ok) {
      return snapshot;
    }
  } catch {
    // 坏快照（截断/损坏）回落现行版本
  }
  return currentGraphJson;
}

async function createRunRow(params: GraphRunParams): Promise<number> {
  return graphExecutor().createRunRow({
    taskId: params.task?.id ?? null,
    graphId: params.graph.id,
    workspaceId: params.workspace.id,
    attempt: params.attempt,
    triggerType: params.triggerType,
    status: "running",
    startedAt: new Date(),
    // 执行时 graphJson 快照（改进项 3）：图改后历史轨迹/节点行仍可
    // 对照当时结构（nodeName 可漂移）；截 64KB 对齐 graphRunNode 上限
    graphJsonSnapshot: clipNodeIo(params.graph.graphJson),
    ...runInputJson(params.inputs),
  });
}

/** 运行行的当次输入：原始 inputs 非空才存，JSON 截 64KB（与 graphJsonSnapshot
 *  同一把尺——截断后可能不再是合法 JSON，读的一侧防御性解析）。
 *  序列化抛错时不向调用方抛：本函数在执行器的吞错区之前被调用（createRunRow），
 *  序列化抛出（循环引用等）会让整次运行连 run 行都没有——记一条告警、当次运行
 *  不带 inputJson。兜底只管序列化这一步：inputs 在运行期不是对象是调用方的
 *  契约违反、不在兜底范围（现有调用点都传对象）——例如传了 undefined 时
 *  JSON.stringify 不抛而回 undefined，随后的 clipNodeIo 在 try 之外抛 TypeError */
function runInputJson(inputs: Record<string, GraphInputValue>): {
  inputJson?: string;
} {
  let text: string;
  try {
    text = JSON.stringify(inputs);
  } catch (e) {
    graphExecutor().log.warn("当次输入序列化失败，运行行不带 inputJson", e);
    return {};
  }
  return text === "{}" ? {} : { inputJson: clipNodeIo(text) };
}

/** 用户主动中断标记（cancelTestRun 以 abort(reason) 传入）：aborted 且
 * reason 为 USER_CANCELLED 才归一 user_aborted——webhook 同步超时
 * （SYNC_TIMEOUT_MS）/ 调度器 stop 等其它 abort 来源不携带该标记 */
function isUserCancelled(signal: AbortSignal | undefined): boolean {
  return (
    signal?.aborted === true &&
    signal.reason instanceof Error &&
    signal.reason.message === "USER_CANCELLED"
  );
}

/** 编译图并驱动 LangGraph；节点异常已在 handler 落 trace，这里只收口
 * （成败都自行 finishRun 落库，返回结果对象；终点 output 为最后成功
 * 节点在终态 state 的完整值——trace 仅存 200 字预览）。断点续跑
 * （A1 批 Task 3）：resume 计划在座且 saver 探测命中 → null 输入以原
 * thread 重入（LangGraph 自最后 checkpoint 续跑失败节点，断点前节点不
 * 重执行，trace 预植继承条目）；否则退化全新执行（常规输入 + 本 run
 * 自有 thread） */
async function runGraph(
  params: GraphRunParams,
  deps: GraphExecutorDeps,
  json: GraphJson,
  runId: number,
  startedAt: number,
  resume?: ResumePlan | null,
): Promise<GraphRunResult> {
  const ctx = buildNodeContext(params, deps, runId);
  // 编译口透传（A1 批 Task 1）：port 注入即带第三参（checkpointer/
  // interrupt 编排），缺席即两参——deps mock 量纲与 A3 前一致
  const compileOpts = graphExecutor().graphCompileOptions?.();
  // 降级裁定（A1 批 Task 4）：无 checkpointer 时 interrupt() 抛
  // GraphValueError 逃逸、handler catch 吞掉即静默直通（probe 实证）——
  // 审批挂起语义（人工决议门）不允许静默绕过，含 approve 节点的图在
  // 执行面前置显式报错（任何节点都未执行）
  if (json.nodes.some((node) => node.kind === "approve")) {
    if (!compileOpts?.checkpointer) {
      throw new GraphRunFailure(
        "approve_requires_checkpointer",
        "审批（approve）节点需要 checkpoint 持久化支持，当前环境未装配 checkpointer（挂起将无法恢复）——为避免静默绕过人工审批，图执行被拒绝",
      );
    }
  }
  // 重入决策先于 trace 预植：仅真重入路径继承断点前条目（降级全新执行
  // 会全量重跑，继承只会造成条目重复——不误报断点）
  const resumeThreadId = resume
    ? await resumableThreadId(
        compileOpts,
        resume.candidateRunIds,
        params.graph.id,
      )
    : null;
  // 挂起恢复的 thread 硬约束（A1 批 Task 4）：决议（Command resume）只对
  // 挂起 checkpoint 有意义——thread 丢失（saver 更换/清理）时降级全新执行
  // 会把「带决议重跑全图」当成功，显式可读失败
  if (resume?.interruptResume && resumeThreadId === null) {
    throw new GraphRunFailure(
      "resume_interrupt_missing",
      `原挂起 run 的 checkpoint 不存在（checkpointer 已更换或 thread 已清理），审批决议无处恢复: run ${params.resumeFromRunId}`,
    );
  }
  if (resumeThreadId !== null && resume) {
    ctx.trace.push(...resume.inheritedTrace);
  }
  // 全新执行入口统一归一（automation/webhook 通道修复）：按图 inputSchema
  // 做 default 填充 + required 校验 + 类型归一。归一职责此前按「通道各自
  // 负责」裁定分散——runTest/run_workflow 通道在通道层归一，automation
  // （inputs 恒 {}）与 webhook（body 直通）漏归一：非必填变量的 default
  // 不填充，模板渲染期炸「模板变量未定义」（default 形同虚设）。此处
  // 兜底归一对已归一通道幂等（值类型正确二次归一同值，未声明键首次已
  // 丢弃）；required 缺失抛 inputs_invalid（runGraphToResult catch 兜底
  // 收尾 failed run 行，错误可读）。重入路径不归一——invokeInput 为
  // Command/null，params.inputs 不消费（输入事实源在 checkpoint 态）
  const degrade = resume !== null && resumeThreadId === null;
  const invokeInputs = degrade
    ? degradeResumeInputs(json, params.inputs)
    : resumeThreadId === null
      ? normalizeFreshInputs(json, params.inputs)
      : params.inputs;
  const handlers = Object.fromEntries(
    json.nodes.map((node) => [
      node.id,
      wrapNodeHandler(
        node,
        makeNodeHandler(node, ctx),
        ctx,
        runId,
        params.graph.id,
        json,
      ),
    ]),
  );
  const compiled = compileOpts
    ? deps.compileStateGraph(json, handlers, compileOpts)
    : deps.compileStateGraph(json, handlers);
  const base = {
    runId,
    startedAt,
    trace: ctx.trace,
    task: params.task,
    triggerType: params.triggerType,
    // 监控埋点（spec §4.1 #4）：收尾事件归属图/用户（task 缺席回退图归属）
    graphId: params.graph.id,
    userId: params.task?.userId ?? params.graph.userId ?? null,
    replayAt: params.replayAt,
  };
  try {
    // 断点续跑重入（A1 批 Task 3）：null 输入 = 不写 __start__ 通道、自
    // 最后 checkpoint 续跑 pending 任务（失败节点重试；传输入会重排
    // 入口节点把断点前节点全量重跑）；全新执行（含降级——降级输入经
    // degradeResumeInputs 归一）常规输入 + 本 run 自有 thread。
    // 挂起恢复（A1 批 Task 4）：interruptResume 时输入为 Command({resume})
    // ——approve 节点 handler 自顶重执行、interrupt() 调用点返回决议值
    // （langgraph probe 实证；false 经 RESUME_REJECT_SENTINEL 承载）
    const invokeInput =
      resumeThreadId !== null
        ? resume!.interruptResume
          ? new Command({
              resume:
                params.resumePayload === true ? true : RESUME_REJECT_SENTINEL,
            })
          : null
        : { inputs: invokeInputs, nodes: {} };
    const result = await compiled.graph.invoke(invokeInput, {
      ...compiled.config,
      configurable: {
        thread_id: resumeThreadId ?? `graph-${params.graph.id}-run-${runId}`,
      },
    });
    // 挂起收尾（A1 批 Task 4）：invoke 正常返回但带 __interrupt__ 键
    // （数组，元素含 interrupt payload）——run 行 interrupted 落库、trace
    // 记挂起条目，非失败非成功；恢复经 resumePayload 通道另起新 run
    const interruptHit = interruptPayloadOf(result);
    if (interruptHit) {
      ctx.trace.push(traceInterrupted(json, interruptHit));
      appendSkippedEntries(json, ctx.trace);
      const output = finalOutputOf(ctx.trace, result);
      await finishRun({ ...base, status: "interrupted", finalOutput: output });
      return {
        status: "interrupted",
        output,
        nodeOutputs: nodeOutputsOf(result),
        runId,
      };
    }
    // 饿死兜底（设计 §5.6）：只查正常跑完的运行，挂起路径上面已经返回
    const starved = await finishStarvedJoins(json, ctx, result, base, runId);
    if (starved !== null) return starved;
    appendSkippedEntries(json, ctx.trace);
    const output = finalOutputOf(ctx.trace, result);
    await finishRun({ ...base, status: "success", finalOutput: output });
    return {
      status: "success",
      output,
      nodeOutputs: nodeOutputsOf(result),
      runId,
    };
  } catch (e) {
    graphExecutor().log.error(
      "图节点执行失败",
      params.graph.id,
      `run=${runId}`,
      e,
    );
    // 先等同一步里还在途的兄弟节点跑完再收尾（设计 §6.4）：一个节点失败
    // 时 invoke 立刻抛出，兄弟节点的任务被引擎提前结算、函数却还在后台
    // 跑——不等的话它们的留痕落在收尾之后，trace 被补成「跳过」。运行被
    // 中止时不再等
    await settleInflight(ctx);
    appendSkippedEntries(json, ctx.trace);
    // 图中止（cancelTestRun，reason=USER_CANCELLED）→ error 归一
    // user_aborted；webhook 同步超时/调度 stop 等无标记 abort 与节点
    // 超时路径（ctx.abort 未触发）不受影响，走 toRunError
    const userAborted = isUserCancelled(params.abort);
    await finishRun({
      ...base,
      status: "failed",
      error: userAborted
        ? { code: "user_aborted", message: "已被用户中断" }
        : toRunError(e),
    });
    // invoke 抛出时没有终态 state 可取——nodeOutputs 取包装层在节点正常
    // 返回（含降级）时记在 ctx 上的完整输出；output 仍为空串
    return {
      status: "failed",
      output: "",
      nodeOutputs: { ...ctx.nodeOutputs },
      runId,
    };
  }
}

/** 闸门（设计 §5.4）：勾了等齐的节点被提前触发（还有必等的入边）就跳过
 *  并记一次「在等」；被唤醒却没有任何上游到达就空转。两种都不执行
 *  handler、不推状态、不留痕。其余情况返回 null（照常执行）。谁算等齐
 *  节点见 waitsForAll——没有入边的节点带了 waitForAll 也不设闸门 */
function gateUpdate(
  node: GraphNode,
  json: GraphJson,
  state: GraphRunState,
): Partial<GraphRunState> | null {
  if (!waitsForAll(json, node.id)) return null;
  const verdict = joinVerdict(json, state, node.id);
  if (verdict === "run") return null;
  const waited = state.joinWait?.[node.id] ?? 0;
  return verdict === "skip"
    ? { joinWait: { [node.id]: waited + 1 } }
    : { joinHandled: { [node.id]: waited } };
}

/** 执行过的等齐节点把「已处理」记到与「在等」相同——收尾据此判饿死 */
function withJoinHandled(
  node: GraphNode,
  json: GraphJson,
  state: GraphRunState,
  update: Partial<GraphRunState>,
): Partial<GraphRunState> {
  if (!waitsForAll(json, node.id)) return update;
  const waited = state.joinWait?.[node.id] ?? 0;
  return { ...update, joinHandled: { [node.id]: waited } };
}

/** 节点包装层：闸门（设计 §5.4）+ 把这次执行登记到在途表上（失败收尾等
 *  它，设计 §6.4） */
function wrapNodeHandler(
  node: GraphNode,
  inner: NodeHandler,
  ctx: NodeContext,
  runId: number,
  graphId: number,
  json: GraphJson,
): NodeHandler {
  return async (state) => {
    const gated = gateUpdate(node, json, state);
    if (gated !== null) return gated;
    const run = runWrapped(node, inner, ctx, runId, graphId, state);
    ctx.inflight.add(run);
    try {
      return withJoinHandled(node, json, state, await run);
    } finally {
      ctx.inflight.delete(run);
    }
  };
}

/** 包装层的主体：状态推送 + 失败转降级（设计 §6.2 / §6.3）；正常返回
 *  （含降级）时把完整输出记到 ctx 上，失败收尾带回结果（设计 §6.4） */
async function runWrapped(
  node: GraphNode,
  inner: NodeHandler,
  ctx: NodeContext,
  runId: number,
  graphId: number,
  state: GraphRunState,
): Promise<Partial<GraphRunState>> {
  notifyNodeStatus(runId, graphId, node.id, "running");
  const traceFrom = ctx.trace.length;
  try {
    const result = await inner(state);
    notifyNodeStatus(runId, graphId, node.id, "success");
    recordOutput(ctx, node.id, result);
    return result;
  } catch (e) {
    return handleNodeFailure(node, e, ctx, runId, graphId, traceFrom);
  }
}

/** 包装层的失败分支。GraphInterrupt 是挂起控制流不是节点失败——原样
 *  重抛（LangGraph checkpoint 接住）；配了默认值且运行没被中止 → 转降级 */
async function handleNodeFailure(
  node: GraphNode,
  e: unknown,
  ctx: NodeContext,
  runId: number,
  graphId: number,
  traceFrom: number,
): Promise<Partial<GraphRunState>> {
  if (isGraphInterrupt(e)) throw e;
  const failure = toNodeFailure(node, e);
  const update = await degradeToDefault(node, failure, ctx, traceFrom);
  if (update === null) {
    notifyNodeStatus(runId, graphId, node.id, "failed");
    throw e;
  }
  notifyNodeStatus(runId, graphId, node.id, "degraded");
  recordOutput(ctx, node.id, update);
  return update;
}

/** 正常返回（含降级）的节点把完整输出记在 ctx 上——失败收尾时带回。
 *  失败路径的 nodeOutputs 与成功路径不对称：只收正常返回（含降级）的节点、
 *  只记字符串输出、同一节点再次返回时后一次覆盖前一次、从不清除；成功
 *  路径取的是终态 state 的全量。保持这样——失败路径拿不到终态，够用 */
function recordOutput(
  ctx: NodeContext,
  nodeId: string,
  update: Partial<GraphRunState>,
): void {
  const output = update.nodes?.[nodeId]?.output;
  if (typeof output === "string") ctx.nodeOutputs[nodeId] = output;
}

/** 饿死兜底的错误码：trace 条目与运行错误共用这一处，不会漂 */
const JOIN_STARVED = "join_starved";

/** 饿死的汇合节点在 trace 上记 failed；返回运行错误的正文（点名列出全部节点） */
function traceStarved(
  json: GraphJson,
  ctx: NodeContext,
  starved: string[],
): string {
  const message = `汇合节点等不到上游、也没有被触发执行: ${starved.join(", ")}`;
  for (const id of starved) {
    const node = json.nodes.find((candidate) => candidate.id === id);
    if (node === undefined) continue;
    ctx.trace.push(
      traceFailure(
        node,
        Date.now(),
        new GraphNodeFailure(id, JOIN_STARVED, message),
      ),
    );
  }
  return message;
}

/** 饿死兜底（设计 §5.6）：正常跑完却还有「跳过过、没被处理」的等齐节点，
 *  说明判定有漏洞。不按成功收尾——补 skipped、这些节点记 failed、运行落
 *  failed。没有饿死的节点返回 null（照常成功收尾） */
async function finishStarvedJoins(
  json: GraphJson,
  ctx: NodeContext,
  result: unknown,
  base: Omit<FinishParams, "status">,
  runId: number,
): Promise<GraphRunResult | null> {
  const starved = starvedJoins(json, result as GraphRunState);
  if (starved.length === 0) return null;
  const message = traceStarved(json, ctx, starved);
  appendSkippedEntries(json, ctx.trace);
  const error = { code: JOIN_STARVED, message };
  await finishRun({ ...base, status: "failed", error });
  return {
    status: "failed",
    output: "",
    nodeOutputs: nodeOutputsOf(result),
    runId,
  };
}

/** 等在途节点结束（设计 §6.4）：不设等待上限——每个节点有自己的超时；
 *  运行被中止时不再等，用户随时可以中断。等完把中止信号的监听摘掉 */
async function settleInflight(ctx: NodeContext): Promise<void> {
  if (ctx.inflight.size === 0) return;
  const wait = aborted(ctx.abort);
  try {
    await Promise.race([Promise.allSettled([...ctx.inflight]), wait.promise]);
  } finally {
    wait.dispose();
  }
}

/** 等信号的中止。dispose 摘掉监听——用完即摘，不在信号上留监听器 */
function aborted(signal: AbortSignal): {
  promise: Promise<void>;
  dispose: () => void;
} {
  let dispose = () => {};
  const promise = new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => resolve();
    signal.addEventListener("abort", onAbort, { once: true });
    dispose = () => signal.removeEventListener("abort", onAbort);
  });
  return { promise, dispose };
}

/** 终点 output：trace 最后一个 success 节点在终态 state 的完整值
 * （trace 仅存 200 字预览，完整值从 invoke 返回的 state 取） */
/** 终态 state.nodes → 各节点完整 output 映射（webhook 响应模板消费） */
function nodeOutputsOf(result: unknown): Record<string, string> {
  const nodes = (
    result as {
      nodes?: Record<string, { output?: string }>;
    }
  )?.nodes;
  if (!nodes) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [id, entry] of Object.entries(nodes)) {
    out[id] = entry?.output ?? "";
  }
  return out;
}

/** invoke 返回的 __interrupt__ 键（A1 批 Task 4）→ 挂起 payload 投影：
 * 无键/空数组 = 未挂起 null；元素 value 形如 {nodeId, summary}（approve
 * handler 构造），异常形态（注入式 GraphInterrupt 逃逸等）容错降级为
 * 预览串（nodeId 缺省由 traceInterrupted 反查兜底）。只取 arr[0]
 * （review NF-7 备案）：并行分支多 approve 同时挂起时 langgraph 会给
 * 多元素——决议仍会同时送达全部 interrupt 点（行为正确），trace 仅显
 * 第一个挂起条目、其余 approve 落 skipped 标注（视图不全的边缘形态，
 * 单挂起点为主流形态，不展开多挂起 UI） */
function interruptPayloadOf(
  result: unknown,
): { nodeId?: string; summary: string } | null {
  const arr = (result as { __interrupt__?: unknown }).__interrupt__;
  if (!Array.isArray(arr) || arr.length === 0) {
    return null;
  }
  const value = (arr[0] as { value?: unknown }).value;
  if (value !== null && typeof value === "object") {
    const v = value as { nodeId?: unknown; summary?: unknown };
    return {
      nodeId: typeof v.nodeId === "string" ? v.nodeId : undefined,
      summary: typeof v.summary === "string" ? v.summary : previewOf(value),
    };
  }
  return { summary: previewOf(value) };
}

/** 挂起 trace 条目（A1 批 Task 4）：nodeId 反查节点名（payload 缺失时
 * 兜底「挂起」名）；durationMs 0（挂起非执行耗时），startedAt 取收尾时 */
function traceInterrupted(
  json: GraphJson,
  payload: { nodeId?: string; summary: string },
): TraceEntry {
  const node = payload.nodeId
    ? json.nodes.find((n) => n.id === payload.nodeId)
    : undefined;
  const nodeId = payload.nodeId ?? node?.id ?? "interrupted";
  return {
    id: nodeId,
    name: node?.name ?? nodeId,
    status: "interrupted",
    startedAt: new Date().toISOString(),
    durationMs: 0,
    interrupt: { nodeId, summary: payload.summary },
  };
}

function finalOutputOf(trace: TraceEntry[], result: unknown): string {
  const last = [...trace].reverse().find((entry) => entry.status === "success");
  if (!last) {
    return "";
  }
  const nodes = (result as { nodes?: Record<string, { output?: string }> })
    ?.nodes;
  return nodes?.[last.id]?.output ?? "";
}

function parseGraphJson(raw: string): GraphJson {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new GraphRunFailure(
      "graph_invalid",
      `graphJson 不是合法 JSON: ${errorMessage(e)}`,
    );
  }
  const validated = validateGraph(parsed);
  if (!validated.ok) {
    throw new GraphRunFailure(
      "graph_invalid",
      validated.issues.map((issue) => issue.code).join("; "),
    );
  }
  return validated.value;
}

function buildNodeContext(
  params: GraphRunParams,
  deps: GraphExecutorDeps,
  runId: number | null,
): NodeContext {
  const workspacePath = params.workspace.directoryPath?.trim()
    ? graphExecutor().normalizeWorkspacePath(params.workspace.directoryPath)
    : undefined;
  return {
    runId,
    abort: params.abort,
    workspacePath,
    workspace: params.workspace,
    // 历史 graph 行 userId 可空：0 永不匹配子图查询 → subflow_missing 兜底
    userId: params.graph.userId ?? 0,
    // per-step 事件归属（C2 批 Task 2）：图 id + 监控 userId（finishRun
    // 同口径——task 优先，缺席回退图归属）
    graphId: params.graph.id,
    monitorUserId: params.task?.userId ?? params.graph.userId ?? null,
    // 试运行（用户显式触发）或任务完全访问——default 任务的代码节点
    // 拒执行（对齐 bash 的 write 审批语义）；webhook 等外部触发
    // 显式传 false 对齐 default 无人值守语义（params.codeAuthorized 覆盖）
    codeAuthorized:
      params.codeAuthorized ??
      (params.task === null || params.task.accessMode === "full"),
    disabledTools: params.disabledTools,
    // 顶层执行以自身 id 起栈：直接自引用（子图=本图）第一层即拦
    subflowStack: params.subflowStack ?? [String(params.graph.id)],
    skills: loadRunSkills(workspacePath),
    agent: buildAgentContext(params, workspacePath),
    now: new Date(),
    trace: [],
    modelCache: new Map(),
    failureMarks: new Map(),
    inflight: new Set(),
    nodeOutputs: {},
    deps,
  };
}

/** 工具执行上下文：无人值守权限分流 + 命令/文件判定门（接线先例
 * automation-runner streamAndRecord）；图执行无会话归属（去会话化
 * 2026-10-28），sessionId 恒 null */
function buildAgentContext(
  params: GraphRunParams,
  workspacePath?: string,
): AgentStreamOptions {
  const ports = graphExecutor();
  return {
    sessionId: null,
    workspacePath,
    projectId: params.task?.projectId ?? null,
    ...ports.resolveAutomationPermissions(
      params.task?.accessMode === "full" ? "full" : "default",
      // 审批记忆查表（审查批 F3 收口）：调度/试运行挂任务时按任务工作
      // 空间查已记忆工具——chat 链同语义；无任务（纯试运行）恒 false
      ports.rememberedToolOf(params.task?.workspaceId),
    ),
    decideCommand: ports.commandGate,
    decideFileAccess: ports.fileGate,
    unattended: true,
  };
}

/** 技能目录（对齐 resolve-attachments：用户级在前优先） */
function loadRunSkills(workspacePath?: string): SkillInfo[] {
  const dirs: Array<{ dir: string; source: "user" | "workspace" }> = [
    { dir: graphExecutor().skillsDir(), source: "user" },
  ];
  if (workspacePath) {
    dirs.push({
      dir: path.join(workspacePath, ".tianshu", "skills"),
      source: "workspace",
    });
  }
  return graphExecutor().loadSkills(dirs);
}

/**
 * 节点执行器分发注册表（P1-6 注册表化 2026-12-02）：以 GraphNode 判别
 * 联合 kind 为键的映射类型——编译期强制穷尽（新增 kind 不登记即编译红），
 * 取代此前 29 连 if 字符串比较链 + code 隐式兜底（漏分支的新 kind 曾
 * 静默落入 code handler 在运行时炸）。各 maker 为 function 声明（提升），
 * 注册表模块初始化期引用安全。
 */
const NODE_HANDLER_MAKERS: {
  [K in GraphNode["kind"]]: (
    node: Extract<GraphNode, { kind: K }>,
    ctx: NodeContext,
  ) => NodeHandler;
} = {
  // start 无执行语义：直通（不写 state.nodes，引用其 output 的
  // 模板会抛未定义——正确引导从 input 取值）
  start: () => async () => ({ nodes: {} }),
  llm: makeLlmNodeHandler,
  code: makeCodeNodeHandler,
  http: makeHttpNodeHandler,
  fileRead: makeFileReadNodeHandler,
  notify: makeNotifyNodeHandler,
  subflow: makeSubflowNodeHandler,
  iterate: makeIterateNodeHandler,
  librarySearch: makeLibrarySearchNodeHandler,
  jsonParse: makeJsonParseNodeHandler,
  jsonStringify: makeJsonStringifyNodeHandler,
  condition: makeConditionNodeHandler,
  approve: makeApproveNodeHandler,
  intent: makeIntentNodeHandler,
  fileWrite: makeFileWriteNodeHandler,
  docExtract: makeDocExtractNodeHandler,
  delay: makeDelayNodeHandler,
  imageGen: makeImageGenNodeHandler,
  vectorize: makeVectorizeNodeHandler,
  vectorSearch: makeVectorSearchNodeHandler,
  hybridSearch: makeHybridSearchNodeHandler,
  rerank: makeRerankNodeHandler,
  database: makeDatabaseNodeHandler,
  excelRead: makeExcelReadNodeHandler,
  excelWrite: makeExcelWriteNodeHandler,
  csvRead: makeCsvReadNodeHandler,
  csvWrite: makeCsvWriteNodeHandler,
  variable: makeVariableNodeHandler,
  aggregate: makeAggregateNodeHandler,
  email: makeEmailNodeHandler,
  merge: makeMergeNodeHandler,
};

/** 节点执行器（spec §4 步骤3）：kind 查表分发（穷尽性由上方映射类型
 * 保证）；as 断言安全——注册表键与 node.kind 同源判别，运行时必然窄匹配 */
function makeNodeHandler(node: GraphNode, ctx: NodeContext): NodeHandler {
  const make = NODE_HANDLER_MAKERS[node.kind] as (
    n: GraphNode,
    c: NodeContext,
  ) => NodeHandler;
  return make(node, ctx);
}

/** AI 润色提示词（编辑器「润色」钮，spec 外轻量能力）：用指定模型改写，
 * 硬约束 {{...}} 变量占位符逐字保留（运行期替换依赖）；异常原样上抛
 * （IPC 层转 message，前端 toast）；只返回润色文本，采用与否前端裁定 */
export async function polishNodePrompt(
  modelId: number,
  prompt: string,
): Promise<string> {
  const runtime = await loadModelRuntime(modelId);
  const model = defaultDeps.createChatModel(runtime.provider, runtime.sdkId);
  const raw = await model.invoke([
    new SystemMessage(
      "你是提示词工程师。改写用户的提示词，保持原意与原语言（中文），" +
        "指令更清晰、结构更完整、任务要求更具体可执行。" +
        "其中的 {{...}} 变量占位符必须逐字保留、不得增删改。" +
        "只输出改写后的提示词本身，不要任何解释或前后缀。",
    ),
    new HumanMessage(prompt),
  ]);
  return extractText(raw).trim();
}

/** GraphInterrupt 逃逸 invoke 时的 run 级错误——防御映射（A1 批 Task 4）。
 *  GraphInterrupt 逃逸 invoke 仅发生在无 checkpointer 环境（在座时 pregel
 *  接住转 __interrupt__ 返回）；正常路径已被 runGraph 前置的
 *  approve_requires_checkpointer 拦截——toRunError 里只是兜底注入式逃逸
 *  （runGraph catch 面穿透守卫） */
const APPROVE_REQUIRES_CHECKPOINTER_ERROR: RunError = {
  code: "approve_requires_checkpointer",
  message: "图挂起（interrupt）在无 checkpointer 环境不可持久化，执行被拒绝",
};

/** invoke 逃逸异常 → run 级错误（LangGraph 包 NodeError 时解包还原） */
function toRunError(e: unknown): RunError {
  if (isGraphInterrupt(e)) {
    // 防御映射（来由见常量 APPROVE_REQUIRES_CHECKPOINTER_ERROR）
    return APPROVE_REQUIRES_CHECKPOINTER_ERROR;
  }
  if (e instanceof GraphRecursionError) {
    return { code: "graph_recursion_limit", message: errorMessage(e) };
  }
  const inner = isNodeError(e) ? e.error : e;
  // 同一步多节点失败的 AggregateError：errors 按引擎观察到失败的先后，取第一个
  const aggregated = aggregateErrorsOf(inner);
  if (aggregated !== null) return toRunError(aggregated[0]);
  if (inner instanceof GraphNodeFailure) {
    return { code: inner.code, message: inner.message, nodeId: inner.nodeId };
  }
  if (inner instanceof GraphRunFailure) {
    return { code: inner.code, message: inner.message };
  }
  return { code: classifyError(inner), message: errorMessage(inner) };
}

/** AggregateError 里的各个错误；不是这种形状返回 null */
function aggregateErrorsOf(e: unknown): unknown[] | null {
  const errors = (e as { errors?: unknown } | null)?.errors;
  return e instanceof Error && Array.isArray(errors) && errors.length > 0
    ? errors
    : null;
}

/** 未执行节点补 skipped（spec §4：失败截断后剩余节点显式落 skipped；
 * 成功但被分支绕开的节点同样标注。start 是参数载体非执行节点，
 * 不补 skipped 条目（否则每张带 start 的图恒显一条噪音） */
function appendSkippedEntries(json: GraphJson, trace: TraceEntry[]): void {
  const executed = new Set(
    trace.filter((t) => t.status !== "skipped").map((t) => t.id),
  );
  const skippedAt = new Date().toISOString();
  for (const node of json.nodes) {
    if (node.kind === "start") {
      continue;
    }
    if (!executed.has(node.id)) {
      trace.push({
        id: node.id,
        name: node.name,
        status: "skipped",
        startedAt: skippedAt,
        durationMs: 0,
      });
    }
  }
}

/** 节点状态实时推送（试运行画布高亮）：容错（测试环境无通道时不炸），
 * 事件 payload {runId, graphId, nodeId, status}——runId 归属执行中的 run
 * （子图执行即子图自身 run，Task 3 前置 ruling 贯通） */
function notifyNodeStatus(
  runId: number,
  graphId: number,
  nodeId: string,
  status: "running" | "success" | "failed" | "degraded",
): void {
  try {
    // 推送通道 port：desktop=BrowserWindow 广播 orchestration:node-status；
    // server=graph.run.updated progress 投影——装配层接线
    graphExecutor().pushNodeStatus({ runId, graphId, nodeId, status });
  } catch {
    // 推送尽力而为（无窗口/测试环境静默）
  }
}

/** 单节点测试的结果：失败分支的 detail 是失败详情（代码节点 stderr / 模型
 *  报错堆栈 / HTTP 响应体），有才带；成功分支带 fallback = 节点失败后按
 *  出错策略用了默认值；带 truncated = 末轮被长度上限截断，节点仍成功；
 *  带 errorOutput = 循环节点有跳过的失败项（死信清单），有才带 */
export type TestSingleNodeResult =
  | {
      ok: true;
      output: string;
      fallback?: { code: string; message: string };
      truncated?: boolean;
      errorOutput?: string;
    }
  | { ok: false; code: string; message: string; detail?: string };

/** 单节点测试（Coze 式）：轻量构造 ctx 单跑该节点 handler——不落 run
 * 记录；即席执行不留痕（Coze 式，节点详情行 runId=null 不落）；nodeStatus
 * 不推（无图运行态）；配了默认值的节点失败时转降级，与整图运行走同
 * 一条路。inputs/nodes 由前端从占位符表单构造 */
export async function testSingleNode(params: {
  node: GraphNode;
  inputs: Record<string, GraphInputValue>;
  nodes: Record<string, { output: string }>;
  workspace: { id: number; directoryPath: string | null };
  userId: number;
}): Promise<TestSingleNodeResult> {
  const abort = new AbortController().signal;
  // approve 节点前置拒绝（A1 批 Task 4）：即席执行无 checkpointer/无挂起
  // 恢复语义（interrupt() 无 saver 抛错、吞掉即静默直通）——显式可读
  if (params.node.kind === "approve") {
    return {
      ok: false,
      code: "approve_requires_checkpointer",
      message:
        "审批节点是图级挂起点（依赖 checkpoint 挂起/恢复），不支持单节点测试",
    };
  }
  // 伪图行：buildNodeContext 只消费 id/userId/graphJson 等少数字段
  const fakeGraph = {
    id: 0,
    name: "单节点测试",
    graphJson: "{}",
    version: 1,
    enabled: false,
    userId: params.userId,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as never;
  const ctx = buildNodeContext(
    {
      graph: fakeGraph,
      task: null,
      inputs: params.inputs,
      triggerType: "manual",
      attempt: 1,
      abort,
      workspace: params.workspace,
    },
    defaultDeps,
    null, // 即席执行：无 run 归属，节点详情不落库
  );
  const handler = makeNodeHandler(params.node, ctx);
  const traceFrom = ctx.trace.length;
  try {
    const update = await handler({
      inputs: params.inputs,
      nodes: params.nodes as Record<string, NodeResult>,
    });
    return singleNodeOutcome(params.node.id, update, ctx.trace);
  } catch (e) {
    const failure = toNodeFailure(params.node, e);
    // GraphInterrupt 是挂起控制流不是节点失败——不降级，照旧按失败返回
    const update = isGraphInterrupt(e)
      ? null
      : await degradeToDefault(params.node, failure, ctx, traceFrom);
    if (update !== null) {
      return singleNodeOutcome(params.node.id, update, ctx.trace);
    }
    return {
      ok: false,
      code: failure.code,
      message: failure.message,
      ...(failure.detail ? { detail: failure.detail } : {}),
    };
  }
}

/** embeddings 批量上限（OpenAI 兼容接口单请求 input 数组稳妥值） */
const EMBED_BATCH_SIZE = 16;

/** OpenAI 兼容 /embeddings 批量向量化（复用模型运行时解析；分批串行
 * 防限流）；signal 供节点级超时/取消接入（AbortSignal.any 组装）；
 * 导出供测试 */
export async function embedTexts(
  modelId: number,
  texts: string[],
  signal?: AbortSignal,
): Promise<number[][]> {
  const runtime = await loadModelRuntime(modelId);
  const extraHeaders = parseExtraHeaders(runtime.provider.extraHeaders);
  const base = runtime.provider.baseUrl.replace(/\/+$/, "");
  const vectors: number[][] = [];
  for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
    const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
    let response: Response;
    try {
      response = await fetch(`${base}/embeddings`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(runtime.provider.apiKey
            ? { Authorization: `Bearer ${runtime.provider.apiKey}` }
            : {}),
          ...extraHeaders,
        },
        body: JSON.stringify({ model: runtime.sdkId, input: batch }),
        signal,
      });
    } catch (e) {
      throw new GraphRunFailure(
        "embed_request_failed",
        `向量化请求失败: ${errorMessage(e)}`,
      );
    }
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new GraphRunFailure(
        "embed_api_error",
        `向量化接口返回 HTTP ${response.status}: ${JSON.stringify(payload)?.slice(0, 200)}`,
      );
    }
    const data = (
      payload as {
        data?: Array<{ index?: number; embedding?: number[] }>;
      }
    )?.data;
    if (!Array.isArray(data) || data.length !== batch.length) {
      throw new GraphRunFailure(
        "embed_api_error",
        `向量化接口返回条目数不符（期望 ${batch.length} 实得 ${data?.length ?? 0}）`,
      );
    }
    // 按 index 归位（规范允许乱序）
    const ordered: number[][] = new Array(batch.length);
    data.forEach((entry, i) => {
      const at = typeof entry.index === "number" ? entry.index : i;
      ordered[at] = entry.embedding ?? [];
    });
    vectors.push(...ordered);
  }
  return vectors;
}

/** ================= A3 注入面运行时（对齐 server executor-runtime 习惯）
 * ================= 进程级单例：desktop/server 装配层在模块加载时安装
 * （createBoundExecutor 一并取 bound 集）；未安装即取用抛可读错误
 * （防静默错库）。 */
let installedPorts: GraphExecutorPorts | undefined;

/** 安装进程级 ports（装配层/测试各装一次；后装覆盖） */
export function installGraphExecutor(ports: GraphExecutorPorts): void {
  installedPorts = ports;
}

/** 撤销安装（测试隔离用） */
export function resetGraphExecutor(): void {
  installedPorts = undefined;
}

/** 取已装 ports；未安装抛错（先 installGraphExecutor） */
export function graphExecutor(): GraphExecutorPorts {
  if (!installedPorts) {
    throw new Error(
      "graph-executor ports 未安装：先 installGraphExecutor / createBoundExecutor（装配层/测试装配）",
    );
  }
  return installedPorts;
}

/** 全部导出函数的 bound 集（desktop/server 薄装配层 re-export 用；
 * 调用即顺带安装进程级单例——装配层免二次 install） */
export function createBoundExecutor(ports: GraphExecutorPorts): {
  executeGraphRun: typeof executeGraphRun;
  runGraphToResult: typeof runGraphToResult;
  classifyCodeFailure: typeof classifyCodeFailure;
  codeBranchOutcome: typeof codeBranchOutcome;
  withQueryParams: typeof withQueryParams;
  polishNodePrompt: typeof polishNodePrompt;
  splitIterateItems: typeof splitIterateItems;
  parseIterateCount: typeof parseIterateCount;
  resolveJsonPath: typeof resolveJsonPath;
  evalCondition: typeof evalCondition;
  testSingleNode: typeof testSingleNode;
  embedTexts: typeof embedTexts;
  makeHybridSearchNodeHandler: typeof makeHybridSearchNodeHandler;
  makeRerankNodeHandler: typeof makeRerankNodeHandler;
  applyVariableTransforms: typeof applyVariableTransforms;
} {
  installGraphExecutor(ports);
  return {
    executeGraphRun,
    runGraphToResult,
    classifyCodeFailure,
    codeBranchOutcome,
    withQueryParams,
    polishNodePrompt,
    splitIterateItems,
    parseIterateCount,
    resolveJsonPath,
    evalCondition,
    testSingleNode,
    embedTexts,
    makeHybridSearchNodeHandler,
    makeRerankNodeHandler,
    applyVariableTransforms,
  };
}

/** provider.extraHeaders JSON 解析（畸形返回空对象）——原 desktop
 * provider-runtime 同名纯函数原位内联（A3 Task 1：纯 JSON 解析零宿主
 * 依赖，宿主侧原函数与消费面不动） */
export function parseExtraHeaders(
  json?: string | null,
): Record<string, string> {
  if (!json) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed === "object" && parsed !== null) {
      return parsed as Record<string, string>;
    }
    return {};
  } catch {
    return {};
  }
}

// —— 拆出文件的公共 API 面 re-export（装配层符号清单不变） ——
export {
  applyVariableTransforms,
  classifyCodeFailure,
  codeBranchOutcome,
  evalCondition,
  isDegradedTraceEntry,
  parseIterateCount,
  resolveJsonPath,
  splitIterateItems,
  withQueryParams,
} from "./node-support";
export type {
  GraphExecutorDeps,
  GraphRunParams,
  NodeContext,
  TraceEntry,
} from "./node-support";
export { makeHybridSearchNodeHandler } from "./node-handlers/hybrid-search";
export { makeRerankNodeHandler } from "./node-handlers/rerank";
