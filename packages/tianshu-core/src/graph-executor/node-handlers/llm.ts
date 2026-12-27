/** llm 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { anthropicSystemBreakpoint } from "../../cache-breakpoint";
import { type NodeHandler, type NodeResult } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type LlmNode } from "../../graph-schema";
import {
  firstGenerationSource,
  isOutputTruncated,
} from "../../llm-stop-reason";
import { modelSupportsTools } from "../../model-catalog";
import {
  GraphExecutorPorts,
  GraphLlmStepEvent,
  GraphToolStepEvent,
} from "../ports";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { LLMResult } from "@langchain/core/outputs";
import { createReactAgent } from "@langchain/langgraph/prebuilt";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor } from "../executor";

import {
  GraphNodeFailure,
  GraphRunFailure,
  LLM_RETRY_INTERVAL_MS,
  branchPrompt,
  extractBranchLabel,
  extractText,
  extractTokenUsage,
  isGraphInterrupt,
  modelFor,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
  type NodeOutput,
  type TraceEntry,
} from "../node-support";

/** tools 节点 agent 循环步数保险丝（recursionLimit 形态，spec §3 maxSteps） */
export const DEFAULT_AGENT_STEPS = 10;

/** llm 节点包装层：渲染 → runNodeWithRetry（超时/重试执行层）→ 节点
 * 详情落 graphRunNode + trace；GraphInterrupt 穿透（A1 批 Task 4）语义
 * 在此。失败转降级在包装层（`node-degrade.ts`），这里只留痕并重抛 */
export function makeLlmNodeHandler(
  node: LlmNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    let prompt = node.prompt;
    try {
      prompt = renderNodePrompt(node.prompt, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      const done = await runNodeWithRetry(node, ctx, prompt);
      await writeNodeRecord(ctx, node, prompt, done.output, startedAt, done);
      ctx.trace.push(traceSuccess(node, startedAt, done));
      return toNodeUpdate(node.id, done);
    } catch (e) {
      // GraphInterrupt 穿透（A1 批 Task 4）：挂起控制流先于失败归因与
      // 降级（降级即静默吞掉人工审批门——probe 实证吞掉即节点照常成功；
      // 包装层 node-degrade 同样先判穿透）
      if (isGraphInterrupt(e)) {
        throw e;
      }
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, prompt, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

/** llm 节点调用：整体执行超时（含重试全程，对照 Coze「整体执行超时」）
 * + 失败重试（调用/超时/解析失败；GraphRunFailure 配置类错误重试无益
 * 直接上抛；GraphInterrupt 挂起控制流穿透不重试——A1 批 Task 4）。
 * 超时（signal 触发且非图中止）归一为 llm_timeout */
export async function runNodeWithRetry(
  node: LlmNode,
  ctx: NodeContext,
  prompt: string,
): Promise<NodeOutput> {
  const signal = AbortSignal.any([
    ctx.abort,
    AbortSignal.timeout(node.timeoutMs ?? 180_000),
  ]);
  const attempts = (node.retries ?? 0) + 1;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await runNode(node, ctx, prompt, signal);
    } catch (e) {
      if (e instanceof GraphRunFailure || isGraphInterrupt(e)) {
        throw e;
      }
      if (signal.aborted && !ctx.abort.aborted) {
        throw new GraphNodeFailure(
          node.id,
          "llm_timeout",
          `模型调用超时（${Math.round((node.timeoutMs ?? 180_000) / 1000)}s）`,
        );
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

export async function runNode(
  node: LlmNode,
  ctx: NodeContext,
  prompt: string,
  signal: AbortSignal,
): Promise<NodeOutput> {
  // Anthropic 族缓存断点（B4 批 Task 4，严格 provider.type 门控）：
  // 家族信息经 ports loadProviderRow → resolveModelRuntime 链透出（brief
  // 装配面口径），graph 面只落 system 静态前缀断点（spec 设计决定 2，
  // 无 conversation 断点——inputs 模板渲染每 run 不同）
  const { model, anthropicCache, sdkId } = await modelFor(ctx, node);
  // C4 tools 路由（B2 批 Task 3）：catalog 显式 tools === false 模型的
  // llm 节点零工具注入——tools 节点降级纯聊天跑（runPlainNode，不经
  // createReactAgent 工具面）+ run 级 warn 恰一次；undefined（已收录
  // 未声明）/未收录零拦截零变化——谓词单源 @tianshu/core
  // modelSupportsTools（本包内直引）
  if (node.tools && !modelSupportsTools(sdkId)) {
    if (!ctx.toolsWarned) {
      ctx.toolsWarned = true;
      // 日志走 ports log（desktop commons/Log / server Logger 包装——
      // defaultDeps 不含 log，graphExecutor() 单例为唯一日志出口）
      graphExecutor().log.warn(
        `模型 ${sdkId} 目录声明不支持工具调用（catalog tools: false），节点不注入工具组——按纯聊天执行（B2 C4 tools 路由）`,
      );
    }
    return await runPlainNode(node, ctx, model, prompt, signal, anthropicCache);
  }
  if (node.tools) {
    return await runToolNode(node, ctx, model, prompt, signal, anthropicCache);
  }
  return await runPlainNode(node, ctx, model, prompt, signal, anthropicCache);
}

/** 输出撞到长度上限时带 truncated（设计 §5.5）——节点照常成功，只标注 */
function withTruncated(
  output: NodeOutput,
  recorder: ReturnType<typeof makeStepRecorder>,
): NodeOutput {
  return recorder.truncated ? { ...output, truncated: true } : output;
}

/** 无工具节点：branch 走 JSON 提示词 + 响应解析（单一受测路径——
 * withStructuredOutput 依赖模型实例方法形态，协议差异大且 mock 不可覆盖）。
 * C2 批 Task 2：单轮 LLM 调用经 per-step 采集器落一条 llm 事件（round 1
 * ——聚合迁移不丢无工具节点计量） */
export async function runPlainNode(
  node: LlmNode,
  ctx: NodeContext,
  model: BaseChatModel,
  prompt: string,
  signal: AbortSignal,
  anthropicCache = false,
): Promise<NodeOutput> {
  const options = node.branchOptions ?? [];
  const recorder = makeStepRecorder(node, ctx);
  const raw = await model.invoke(
    nodeMessages(node, promptWithBranch(node, prompt, options), anthropicCache),
    { signal, callbacks: [recorder.handler] },
  );
  const usage = extractTokenUsage(raw);
  if (node.outputMode !== "branch") {
    return withTruncated({ output: extractText(raw), usage }, recorder);
  }
  return branchOutcome(node, raw, options, usage);
}

/** 节点提示词终稿：branch 模式追加选项约束（tools/plain 两类节点同款拼装） */
export function promptWithBranch(
  node: LlmNode,
  prompt: string,
  options: string[],
): string {
  return node.outputMode === "branch" ? branchPrompt(prompt, options) : prompt;
}

/** branch 节点终局解析（tools/plain 共用失败语义）：不合选项 →
 * branch_parse_error 节点失败；命中则 output=route=标签 */
export function branchOutcome(
  node: LlmNode,
  raw: unknown,
  options: string[],
  usage: NodeResult["usage"] | undefined,
): NodeOutput {
  const label = extractBranchLabel(raw, options, node.id);
  return { output: label, route: label, usage };
}

export function nodeMessages(
  node: LlmNode,
  prompt: string,
  anthropicCache = false,
) {
  const system = node.systemPrompt;
  return [
    // anthropic 族缓存断点（B4 批 Task 4）：system 静态前缀单文本块标
    // ephemeral（覆盖 tools+system 前缀，文本逐字节保真）；其余族原样
    // SystemMessage 字符串（请求体零 cache_control 污染）
    ...(system
      ? [
          anthropicCache
            ? anthropicSystemBreakpoint(system)
            : new SystemMessage(system),
        ]
      : []),
    new HumanMessage(prompt),
  ];
}

/** tools 节点（spec §4 失败语义）：工具软失败经 onToolCall 记摘要，
 * 节点失败仅限 LLM 调用失败/达 maxSteps（recursionLimit 兜底）。
 * outputMode=branch 与无工具节点同款：提示词追加选项约束，终局
 * AIMessage 经 extractBranchLabel 解标签、返回 `route`，由编译层记进
 * `nodeRoutes`（工具步产出不参与分支判定）；不合选项 →
 * branch_parse_error 节点失败 */
export async function runToolNode(
  node: LlmNode,
  ctx: NodeContext,
  model: BaseChatModel,
  prompt: string,
  signal: AbortSignal,
  anthropicCache = false,
): Promise<NodeOutput> {
  const toolCalls: NonNullable<TraceEntry["toolCalls"]> = [];
  const mark = { at: Date.now() };
  // C2 批 Task 2 per-step 事件链：agent 循环逐轮 LLM 事件（回调面）+
  // 工具步事件（adapter 完成回调点）
  const recorder = makeStepRecorder(node, ctx);
  const defs = filterNodeTools(
    await graphExecutor().collectTools(
      ctx.workspacePath,
      ctx.skills,
      ctx.disabledTools,
    ),
    node.tools,
  );
  const tools = ctx.deps.toLangChainTools(defs, ctx.agent, {
    // 工具步同样受节点超时约束（正在执行的工具随 signal 中断），
    // 与 LLM 调用同口径
    abortSignal: AbortSignal.any([ctx.abort, signal]),
    onToolCall: (call) => {
      const entry = trackToolCall(toolCalls, call, mark);
      recorder.recordToolStep(call, entry.durationMs);
    },
  });
  const options = node.branchOptions ?? [];
  const agent = createReactAgent({
    llm: model,
    tools,
    ...(node.systemPrompt
      ? {
          // anthropic 族合并断点（B4 批 Task 4）：system 尾块标记覆盖
          // tools+system 前缀（Anthropic 前缀序 tools 在 system 之前）
          prompt: anthropicCache
            ? anthropicSystemBreakpoint(node.systemPrompt)
            : node.systemPrompt,
        }
      : {}),
  });
  const result = await agent.invoke(
    {
      messages: nodeMessages(
        node,
        promptWithBranch(node, prompt, options),
        anthropicCache,
      ),
    },
    {
      recursionLimit: node.maxSteps ?? DEFAULT_AGENT_STEPS,
      signal,
      // per-step 事件链（C2 批 Task 2）：回调传播进 agent 循环逐轮 LLM 调用
      callbacks: [recorder.handler],
    },
  );
  const final = lastAgentMessage(result);
  const usage = extractTokenUsage(final);
  if (node.outputMode !== "branch") {
    return withTruncated(
      { output: extractText(final), usage, toolCalls },
      recorder,
    );
  }
  return { ...branchOutcome(node, final, options, usage), toolCalls };
}

/** node.tools 白名单（true=全部注入工具；数组=按名过滤） */
export function filterNodeTools(
  defs: Awaited<ReturnType<GraphExecutorPorts["collectTools"]>>,
  tools: LlmNode["tools"],
) {
  return tools === true
    ? defs
    : defs.filter((def) => (tools as string[]).includes(def.name));
}

/** 适配器只回调完成时刻，durationMs 为上次事件以来的近似值
 * （首次含模型思考间隔）——工具级精度需适配器补 start 事件，v1 从简 */
export function trackToolCall(
  toolCalls: NonNullable<TraceEntry["toolCalls"]>,
  call: { name: string; ok: boolean },
  mark: { at: number },
): { name: string; ok: boolean; durationMs: number } {
  const durationMs = Date.now() - mark.at;
  mark.at = Date.now();
  const entry = { name: call.name, ok: call.ok, durationMs };
  toolCalls.push(entry);
  return entry;
}

// ---------------------------------------------------------------------------
// 图面 per-step 事件链（C2 批 Task 2，trace 粒度）：节点内每轮 LLM 调用
// 一条 llm 事件（三键+modelId+逐轮 usage）、每工具步一条工具事件——经
// ports recordLlmStep/recordToolStep 直落（宿主装配 recordLlmCall/
// recordToolCall 写事件表）。run 尾派生录制（原 finishRun →
// recordMonitorEvents → recordGraphMonitorEvents）随之退役——per-step
// 链就位后保留即双计（spec 设计决定 3），monitor 图面聚合口径迁移为
// 逐事件求和（修「只计末消息 usage」低估缺陷）。
// ---------------------------------------------------------------------------

/** 本轮 LLM 结果（LangChain 回调 handleLLMEnd 载荷——chat 模型
 * generations[0][0].message 即该轮 AIMessage，usage_metadata 在消息上） */
export interface LlmRoundOutput {
  generations?: Array<Array<{ message?: unknown }>>;
}

/** 单节点执行的 per-step 事件采集器：LangChain 回调（agent.invoke/
 * model.invoke config 传播，与产线真模型回调管理器同机制——plain object
 * 测试替身不进回调属替身形态限制）逐轮捕获 usage 落事件；工具事件在
 * adapter 完成回调点随发（归属轮=当前 LLM 轮）。usage 缺席的轮次整条
 * 不落（不硬造，旧派生面同口径——无计量面不计数）；recording 全程
 * fire-and-forget 吞错，绝不炸 run */
export function makeStepRecorder(node: LlmNode, ctx: NodeContext) {
  let round = 0;
  let llmStartAt = Date.now();
  let truncated = false;
  const emitLlmStep = (event: GraphLlmStepEvent): void => {
    try {
      void graphExecutor().recordLlmStep?.(event);
    } catch {
      // 埋点尽力而为（宿主实现同步抛错吞掉——绝不炸 run）
    }
  };
  const emitToolStep = (event: GraphToolStepEvent): void => {
    try {
      void graphExecutor().recordToolStep?.(event);
    } catch {
      // 同上
    }
  };
  const handler = new (class extends BaseCallbackHandler {
    name = "graph-step-recorder";
    handleLLMStart(): void {
      llmStartAt = Date.now();
    }
    handleLLMEnd(output: LLMResult): void {
      // 末轮说了算（设计 §5.5）：OpenAI 兼容与 Gemini 的信号只在回调的 generationInfo 里，智能体节点的末条消息上没有——两条路径都从这里取
      truncated = isOutputTruncated(firstGenerationSource(output));
      round += 1;
      // 结构读取（ChatGeneration.message）——usage_metadata 在该轮
      // AIMessage 上，extractTokenUsage 与节点末消息同款提取口径
      const raw = (
        output.generations as unknown as LlmRoundOutput["generations"]
      )?.[0]?.[0]?.message;
      const usage = extractTokenUsage(raw);
      // usage 缺席不硬造不落（旧派生面同口径——无计量面不计数）
      if (!usage) {
        return;
      }
      if (ctx.runId === null) {
        return; // 单节点测试即席不留痕（与节点详情行同口径）
      }
      // 缓存计量补读（B4 F-1 终修）：两源皆缺为空对象，可选字段
      // spread 缺席不落（列 null = 无缓存计量面）
      const cache = cacheTokensOf(raw);
      emitLlmStep({
        graphId: ctx.graphId,
        userId: ctx.monitorUserId,
        graphRunId: ctx.runId,
        graphNodeId: node.id,
        nodeRound: round,
        modelId: node.modelId,
        inputTokens: usage.promptTokens,
        outputTokens: usage.completionTokens,
        ...cache,
        durationMs: Date.now() - llmStartAt,
      });
    }
  })();
  return {
    /** LangChain 回调处理器（agent.invoke / model.invoke config 传播） */
    handler,
    get truncated(): boolean {
      return truncated;
    },
    /** 工具步事件（onToolCall 完成回调点调用；durationMs 为近似值）。
     * 归属轮=请求该工具的 LLM 响应轮——响应完成即轮次就位（round 在
     * handleLLMEnd 自增），工具执行先于下一轮 LLM 开始，时序单调 */
    recordToolStep(call: { name: string; ok: boolean }, durationMs: number) {
      if (ctx.runId === null) {
        return;
      }
      emitToolStep({
        graphId: ctx.graphId,
        userId: ctx.monitorUserId,
        graphRunId: ctx.runId,
        graphNodeId: node.id,
        nodeRound: Math.max(round, 1),
        toolName: call.name,
        ok: call.ok,
        durationMs,
      });
    },
  };
}

export function lastAgentMessage(result: unknown): unknown {
  const messages = (result as { messages?: unknown[] })?.messages;
  return Array.isArray(messages) && messages.length > 0
    ? messages[messages.length - 1]
    : result;
}

/** additional_kwargs.usage 只读子集（anthropic 原始 usage 面——缓存字段
 * 在此，B4 T4 probe 实证；agent-chunk-emitter RawUsageKwargs 同源同语义） */
export interface RawUsageKwargs {
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

/**
 * 缓存 token 补读（卫生批 Task 3，B4 F-1 终修）：照抄 B4 批 Task 5
 * emitter cacheTokensOf 已审口径——additional_kwargs.usage（anthropic
 * 原始 usage）优先，usage_metadata.input_token_details.cache_read
 * （openai 系标准面）兜底；键在座即采信不双计（0 为合法值）。形态差：
 * emitter 恒 0 形态属其 settleRun 累加器，per-step 事件面为可选字段——
 * 两源皆缺省略（缺席 ≠ 合法零值，落库 null = 无缓存计量面，
 * LlmCallEventInput「缺席不落」同口径）
 */
export function cacheTokensOf(raw: unknown): {
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
} {
  const kwargs = (raw as { additional_kwargs?: { usage?: RawUsageKwargs } })
    ?.additional_kwargs?.usage;
  const read = kwargs?.cache_read_input_tokens;
  const creation = kwargs?.cache_creation_input_tokens;
  const readPresent = typeof read === "number" && Number.isFinite(read);
  const creationPresent =
    typeof creation === "number" && Number.isFinite(creation);
  const detailsRead = (
    raw as {
      usage_metadata?: { input_token_details?: { cache_read?: number } };
    }
  )?.usage_metadata?.input_token_details?.cache_read;
  const detailsPresent =
    typeof detailsRead === "number" && Number.isFinite(detailsRead);
  return {
    ...(readPresent
      ? { cacheReadTokens: Math.max(0, read) }
      : detailsPresent
        ? { cacheReadTokens: Math.max(0, detailsRead) }
        : {}),
    ...(creationPresent ? { cacheCreationTokens: Math.max(0, creation) } : {}),
  };
}
