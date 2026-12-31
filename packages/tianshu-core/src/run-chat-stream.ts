/**
 * 流式执行核心 runChatStream（RC-T4 自 mirror chat.service 剥出入包，以
 * mirror 实现为准——服务端仓 T6 改造版仅参考不照搬）。
 * - T3-3 换引擎：createReactAgent + streamEvents(v2)，事件经
 *   consumeAgentStream（./agent-chunk-emitter）归一为 onChunk 协议（前端
 *   零改动）；传入 toolDefinitions + agent + toTools 时启用 langgraph
 *   多步工具循环（recursionLimit 保险丝），tool-result 自动回喂下一步；
 *   否则与 P0 行为一致（纯对话）；
 * - 工具适配（toLangChainTools——runToolCall 安全门/审批/审计链，electron
 *   域闭包）不入包，经 options.toTools 参数注入；mirror 侧 chat.service
 *   薄包装固定注入，既有调用方（streamAndPersist/automation-runner/注入
 *   fake model 的单测）签名与行为不变；
 * - toolDefinitions/agent 对本函数近乎不透明（estimateReserveTokens 按
 *   unknown[] JSON 体积估算，其余整包透传 toTools），故以最小结构
 *   ToolDefinitionLike + 泛型 TAgent 约束（server 仓 ToolDefinitionLike
 *   先例）——宿主包装层可收窄回域内真身类型。
 */
import { createReactAgent, ToolNode } from "@langchain/langgraph/prebuilt";
import { GraphRecursionError } from "@langchain/langgraph";
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import type { CreateReactAgentParams } from "@langchain/langgraph/prebuilt";
import type { Command } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import type { ToolCall } from "@langchain/core/messages/tool";
import { SystemMessage, type ToolMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { StreamEvent } from "@langchain/core/tracers/log_stream";
import type {
  ChatModelParams,
  ChatStreamChunk,
  MessageBlock,
  TextBlock,
  ThinkingBlock,
  ToolCallBlock,
} from "@tianshu/protocol";
import {
  blocksToModelMessages,
  type ImageDataUrlLoader,
  type SkillBodyLoader,
} from "./blocks-to-messages";
import { estimateReserveTokens, truncateHistory } from "./history-truncate";
import type { TokenModelRef } from "./token-count";
import { createMidrunTrimmer, type MidrunTrimmerOptions } from "./midrun-trim";
import { trimHistoryToolOutputs } from "./tool-output-trim";
import {
  anthropicSystemBreakpoint,
  annotateLastUserTurn,
  isAnthropicFamily,
  type AnthropicCacheControl,
} from "./cache-breakpoint";
import { classifyError, type ChatErrorCode } from "./error-classify";
import { StopReasonTracker } from "./agent-stop-reason";
import { consumeAgentStream, type EmitterUsage } from "./agent-chunk-emitter";
import { canonicalToolName } from "./tool-alias";

/** 步数上限保险丝（spec 决策 #3：宽上限，上下文截断为自然限界） */
export const DEFAULT_MAX_STEPS = 50;

/**
 * 嵌套 agent 事件 tag（A2 批 Task 2）：嵌套 agent 循环（成员循环在
 * dispatch 工具执行内经 runChatStream 再入）在 streamEvents config.tags
 * 自标——内层不传 callbacks 时 LangChain 回调管理器经 async 上下文继承把
 * 嵌套模型/工具事件挂进外层 trace，外层消费不滤则嵌套产出漏进外层流
 * （文本串流/工具卡重复/usage 双计）。外层 runChatStream 对带本 tag 的事件
 * 全部丢弃（自标者除外——嵌套循环自身照常消费自己的事件）。输出长度上限批
 * （2026-12-27）起每层 runChatStream 都向 streamEvents 传显式 callbacks，
 * 显式数组覆盖继承的管理器——「runChatStream 套 runChatStream」这条路径上
 * 嵌套事件实际不再漏出，filterNestedEvents 留作防线
 */
export const NESTED_AGENT_EVENT_TAG = "tianshu-nested-agent";

/**
 * 瞬态错误码重试面（chat-core §6 项 2，Task 9 批 5）：限流/网络/超时
 * 退避后可同模型重试；配置类（AUTH_FAILED/MODEL_NOT_FOUND/
 * IMAGE_UNSUPPORTED/CONTEXT_OVERFLOW）与 UNKNOWN 不重试直报（UNKNOWN 面
 * 太杂——上游 4xx 未收录形态、provider 包装错误等，盲目重试放大副作用；
 * 溢出是确定性失败，重试只会原样再超窗——首步溢出的恢复由两端回合编排
 * 压缩后重跑，不经这里）。与 automation-retry 的 isRetryableErrorCode
 * 口径不同（那边 UNKNOWN 默认可重试：定时任务无交互者在场；聊天有人在
 * 场，直报换取确定性）。
 */
const TRANSIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  "RATE_LIMITED",
  "NETWORK",
  "TIMEOUT",
]);

/** 错误码是否瞬态（可重试面）判定 */
export function isTransientChatErrorCode(
  code: string | ChatErrorCode | undefined,
): boolean {
  return code !== undefined && TRANSIENT_ERROR_CODES.has(code);
}

/** 瞬态重试退避缺省（交互在场：短退避即可，非定时任务的长退避口径） */
export const DEFAULT_TRANSIENT_RETRY_DELAY_MS = 1_200;

/**
 * 别名 ToolNode（2026-10-29 工具名精简批次）：模型模仿历史 blocks 发出
 * 老名 tool_call（编辑重发场景）时在 runTool 入口归一为新名分发。绑定面
 * 不受影响——createReactAgent 收 ToolNode 形参时取 node.tools 绑定模型
 * （react_agent_executor.js 非 Array 分支），新名 schema 单列可见、老名
 * 不双列。老名无映射时 canonicalToolName 原样透传（mcp__ 等）。
 */
class AliasToolNode extends ToolNode {
  protected override async runTool(
    call: ToolCall,
    config: LangGraphRunnableConfig,
    state: unknown,
  ): Promise<ToolMessage | Command> {
    const canonical = canonicalToolName(call.name);
    // 新名工具存在才归一分发；不存在按原名原样（过渡期老名注册项/
    // 测试替身兜底，终态生产面 def 恒新名不达此分支）
    const hasCanonical = this.tools.some((tool) => tool.name === canonical);
    return super.runTool(
      hasCanonical ? { ...call, name: canonical } : call,
      config,
      state,
    );
  }
}

/**
 * 最小结构工具定义（server 仓 ToolDefinitionLike 先例）：runChatStream 对
 * 工具定义只做估算与透传——estimateReserveTokens 按 unknown[] JSON 体积
 * 计入预留、装配经注入的 toTools；zod schema/JSON Schema/execute/kind 等
 * agent 域细节对包不透明，宿主泛型收窄
 */
export interface ToolDefinitionLike {
  name: string;
  description: string;
}

/** toTools 注入点载荷（mirror 侧 toLangChainTools 的 ToolAdapterOptions 同构） */
export interface ToolBindOptions {
  abortSignal?: AbortSignal;
  /** 工具执行 chunk 出口（审批卡等不经引擎事件流的工具态必须透传） */
  onChunk?: (chunk: ChatStreamChunk) => void;
  /** 拒绝/中止终态记录（拒绝块 state=denied 等落库判定用，键 = toolCallId） */
  finalStates?: Map<string, ToolCallBlock["state"]>;
}

/**
 * 工具适配器（参数注入）：宿主域 ToolDefinition[] + agent 上下文 → LangChain
 * 工具集。泛型随 ChatStreamOptions 推断，宿主实现（mirror toLangChainTools）
 * 即收窄回真身类型——包内不 import electron 域适配器
 */
export type ToolBinder<
  TToolDef extends ToolDefinitionLike = ToolDefinitionLike,
  TAgent = unknown,
> = (
  defs: TToolDef[],
  agent: TAgent,
  opts: ToolBindOptions,
) => StructuredToolInterface[];

export interface ChatStreamOptions<
  TToolDef extends ToolDefinitionLike = ToolDefinitionLike,
  TAgent = unknown,
> {
  model: BaseChatModel;
  system?: string;
  /** 历史消息（含本次用户消息；函数内部截断并转换为 LangChain 消息） */
  history: Array<{ role: "user" | "assistant"; blocks: string }>;
  /** 采样参数口径（终审 T9c）：temperature/topP 经 langchain-model-factory
   * 构造注入，runChatStream 内不再消费下发模型；仅 maxTokens 仍供
   * estimateReserveTokens 截断预算——勿误以为 params 直接下发模型 */
  params: ChatModelParams;
  /**
   * 上下文窗口：在场时起跑截断按它算预算，并另启用回合中途的确定性
   * 裁剪（CH16，midrunPrompt）——每次模型调用前超预算先截旧工具结果、
   * 再丢最旧整轮，只影响喂给模型的那一份；缺席 = 两者都不做（现状）
   */
  contextWindow?: number;
  abortSignal?: AbortSignal;
  onChunk?: (chunk: ChatStreamChunk) => void;
  /**
   * 注入的工具定义（P2：service 组装——read_skill 常驻 + registry 注册工具，
   * 未绑定目录时不含文件四件；runChatStream 侧要求与 agent 同时在场才启用工具）
   */
  toolDefinitions?: TToolDef[];
  /** 工具执行/审批上下文；缺省时不注入工具（纯对话） */
  agent?: TAgent;
  /**
   * 工具适配器（宿主注入，RC-T4 参数化）：toolDefinitions 与 agent 同时
   * 在场时经它装配 LangChain 工具集；缺省（或 agent 缺席）不启用工具循环
   * ——mirror 由 chat.service 包装层固定注入 toLangChainTools，老调用
   * 零改动
   */
  toTools?: ToolBinder<TToolDef, TAgent>;
  /** SDK 多步循环步数上限（保险丝），默认 50 */
  maxSteps?: number;
  /**
   * 本轮事件 tag（streamEvents config.tags 随根 run 下传子 run）：嵌套
   * agent 循环标注 NESTED_AGENT_EVENT_TAG 供外层过滤（见常量注释）；
   * 缺省不标不过滤，既有调用方行为零变化。输出长度上限批起每层
   * runChatStream 自带 callbacks，这条路径上嵌套事件实际不再漏出，过滤
   * 留作防线；`StopReasonTracker` 按同一标签跳过
   */
  eventTags?: string[];
  /** 历史图片块 → dataUrl 读取器（多模态回喂）；缺省时 image 块降级占位 */
  loadImage?: ImageDataUrlLoader;
  /** skill_ref 块 → 技能全文读取器（组装侧展开注入）；缺省时降级行 */
  loadSkill?: SkillBodyLoader;
  /**
   * 备用模型（provider-model §6 项 3，Task 9 批 5）：主模型瞬态重试后
   * 仍失败（或配置类错误）且流未产出任何可见块时，切它再试 1 次；全部
   * 失败报最后一次错误（ChatStreamResult.fallbackUsed 标注走了备选）。
   *
   * 两种形态（修复环 Round 1）：
   * - 裸 BaseChatModel（简式）：备选 attempt 沿用主 attempt 的
   *   contextWindow/params（截断预算与预留不换算）——测试/简单场景兼容；
   * - FallbackAttemptPlan（完整形态，生产装配）：备选按自身行参数构造、
   *   截断预算按备选自己的 contextWindow/params 计算——「64K maxTokens
   *   主模型 fallback 8K 窗口本地模型」类降级组合不再以备选 400 收场。
   */
  fallbackModel?: BaseChatModel | FallbackAttemptPlan;
  /** 瞬态重试退避毫秒（缺省 1.2s；测试注入 0/短值） */
  transientRetryDelayMs?: number;
  /**
   * checkpointer 注入口（A2 批 Task 3，2026-11-26，A1 T1 graphCompileOptions
   * port 的 chat 面等价）：在座时经 createReactAgent 构造与 streamEvents
   * config（configurable.thread_id = threadId）两点透传，聊天 agent 循环
   * 每轮状态可落 checkpoints.db 供意外中断恢复；缺席路径逐字节等价
   * （compile 与 config 均不增键，既有调用方行为零变化）
   */
  checkpointer?: BaseCheckpointSaver;
  /**
   * checkpoint thread id（与 checkpointer 同时在场才生效）：调用方命名
   * 空间建议每轮独立 thread（chat-{sessionId}-turn-{turnKey} 形）且输入
   * 仍全量历史——add_messages 累积语义下 thread 复用会把全量历史再追加
   * 一遍（双份历史回喂模型）
   */
  threadId?: string;
  /**
   * resume 语义（A2 批 Task 4，2026-11-26 裁定 2/3）：null 重入——图输入
   * 传 null（而非 { messages }），从 checkpoint 续跑未完成节点（已完成
   * 节点不重执行、已生成内容不重喂；A1 探针实证：恢复 thread invoke(null)
   * 重试失败任务，已完成 thread 零执行零产出）。与 checkpointer+threadId
   * 同时在场才生效（缺任一按普通形态走，输入形态不变）。恢复面配套：
   * 瞬态重试/fallback 重入**不清底**（resetThreadForReattempt 跳过——
   * thread 即恢复面；null 输入无新消息，重试天然无双份历史问题）
   */
  resumeThread?: boolean;
  /**
   * Anthropic 前缀缓存断点（B4 批 Task 4，spec 设计决定 2/3）：在座且
   * attempt 模型为 anthropic 族（引擎侧 isAnthropicFamily 二次门控）时
   * ——①system 尾块断点（单文本块标 ephemeral，覆盖 tools+system 前缀，
   * 文本逐字节保真）；②conversation 最后 user turn 断点；③旧轮工具输出
   * 瘦身豁免（trimHistoryToolOutputs skipForCache，缓存读 0.1× 便宜于
   * 改写前缀重付 1×）。**缺席 = 现状逐字节等价**（非 anthropic 族调用方
   * 不传，既有调用方零变化）；豁免 ≠ 不截断——超窗仍由 truncateHistory
   * 兜底裁剪
   */
  cacheControl?: AnthropicCacheControl;
  /**
   * 校准模型引用（B4 批 Task 5，I-2 路由的截断消费面）：在座时截断
   * 预算/预留计数乘 calibrationRatio(modelFamilyKey(...))（EMA 比率，
   * 3 样本前恒 1 = 现状）——比率只在响应后经 recordUsageSample 更新，
   * 请求前计数确定性不破坏（同输入同截断）。缺席 = 原始基线口径
   * （既有调用方零变化）。fallback attempt 的族引用随 FallbackAttemptPlan
   * 单独携带（跨族备选按备选族校准，缺席不校准）
   */
  calibrationModel?: TokenModelRef;
}

/**
 * 备选 attempt 完整形态（修复环 Round 1）：备选的窗口与采样/预留参数
 * 来自备选模型行（调用方 loadFallbackModel 组装），core 按它重算备选
 * attempt 的截断——主 attempt 预算零变化。
 */
export interface FallbackAttemptPlan {
  /** 备选 ChatModel（调用方按备选行参数构造） */
  chatModel: BaseChatModel;
  /** 备选的截断窗口；缺省沿用主 attempt 的 contextWindow（简式兼容） */
  contextWindow?: number;
  /** 备选的采样/预留参数（maxTokens 参与截断预留）；缺省沿用主 params */
  params?: ChatModelParams;
  /** 备选族的校准引用（B4 T5）：备选 attempt 截断按备选族校准；缺席 =
   *  备选不校准（跨族备选沿用主族引用会比率错配，宁缺勿错） */
  calibrationModel?: TokenModelRef;
}

export interface ChatStreamResult {
  blocks: MessageBlock[];
  errorCode?: string;
  errorMessage?: string;
  /** 瞬态错误发生过同模型重试（无论成败） */
  retried?: boolean;
  /** 走过 fallback 备用模型尝试（无论成败） */
  fallbackUsed?: boolean;
}

/**
 * createReactAgent 的函数形 prompt（安装版 d.ts 的 Prompt 函数分支：入参
 * (state, config)，返回喂给模型的消息列表；Prompt 本体未从 prebuilt 导出，
 * 经 CreateReactAgentParams["prompt"] 取，不用 any）
 */
type PromptFunction = Extract<
  NonNullable<CreateReactAgentParams["prompt"]>,
  (...args: never[]) => unknown
>;
type PromptState = Parameters<PromptFunction>[0];

/** 函数形 prompt 的预算输入：裁剪器的入参（MidrunTrimmerOptions）同形、窗口在
 *  这条路径上必填——与本次 attempt 的起跑截断同一份窗口 / 预留 / 校准 */
type MidrunBudget = Omit<MidrunTrimmerOptions, "contextWindow"> & {
  contextWindow: number;
};

/**
 * 函数形 prompt（会话压缩加固批 3，设计 §7 CH16 回合中途的确定性裁剪）：
 * 窗口在场时 createReactAgent 的 prompt 用函数形——每次模型调用前拿到将要
 * 发送的消息列表（state.messages = 起跑历史 + 循环中追加的 AI / Tool 消息）
 * 做预算检查，超出时先截旧工具结果、再丢最旧的整轮（createMidrunTrimmer）。
 * - 返回值整体替换喂给模型的消息列表，不写回图状态 / checkpoint / 事件流
 *   （LangGraph 1.6.0：函数 → RunnableLambda，与模型同一个超步——
 *   promptRunnable.pipe(model) 在模型节点内部，recursionLimit 保险丝语义不变）；
 * - 函数形不自动前置 system，所以这里自己拼：字符串 → SystemMessage（空串
 *   也前置内容为空的 SystemMessage，与字符串形态逐字节一致）、anthropic 族
 *   断点的 SystemMessage 原样前置、缺席不前置；不超预算时返回的列表与
 *   字符串 / SystemMessage 形态逐字节相同；
 * - 裁剪真改动列表时，喂给模型的副本另把 AIMessage 的思考块摘掉（裁剪器内
 *   做、本次尝试内粘性；现役 Claude 模型的思考块签名绑定前缀，改写更早的
 *   消息后原样回喂会被拒）——图状态 / checkpoint / 事件流与落库块都不动。
 */
function midrunPrompt(
  budget: MidrunBudget,
  systemPrompt: string | SystemMessage | undefined,
): PromptFunction {
  const trim = createMidrunTrimmer(budget);
  const systemMessage =
    typeof systemPrompt === "string"
      ? new SystemMessage(systemPrompt)
      : systemPrompt;
  return (state: PromptState) => {
    const messages = trim(state.messages ?? []);
    return systemMessage === undefined
      ? messages
      : [systemMessage, ...messages];
  };
}

/**
 * 输出撞到长度上限（设计 §5.2）：标记挂在本轮最后一块内容上（文本 / 思考 /
 * 工具调用——末轮截在工具调用的参数里时挂在工具调用块上，P3-197）。
 * 上限有值时再记 outputLimit（模型没设上限时不带这个键）
 */
function markTruncated(
  blocks: MessageBlock[],
  truncated: boolean,
  outputLimit: number | undefined,
): void {
  if (!truncated) return;
  const last = blocks[blocks.length - 1];
  if (
    last?.type !== "text" &&
    last?.type !== "thinking" &&
    last?.type !== "tool_call"
  ) {
    return;
  }
  last.truncated = true;
  if (outputLimit !== undefined) {
    last.outputLimit = outputLimit;
  }
}

/** text/thinking 增量：无开放块则新起一块（工具调用后的文本另起新块，保序） */
function appendDelta<T extends TextBlock | ThinkingBlock>(
  blocks: MessageBlock[],
  open: T | null,
  type: T["type"],
  delta: string,
  onChunk?: (chunk: ChatStreamChunk) => void,
): T {
  if (!open) {
    open = { type, text: "" } as T;
    blocks.push(open);
  }
  open.text += delta;
  onChunk?.(
    type === "text"
      ? { type: "text-delta", text: delta }
      : { type: "reasoning-delta", text: delta },
  );
  return open;
}

function asArgs(input: unknown): Record<string, unknown> {
  // MCP 字符串入参工具：模型按 description 内嵌 schema 生成 JSON 字符串，
  // 解析为对象展示（对齐旧 SDK 解析后进 part.input 的口径；解析失败空对象）
  if (typeof input === "string") {
    try {
      return asArgs(JSON.parse(input));
    } catch {
      return {};
    }
  }
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

/** tool-call（映射层 onToolCall 通用形状）：关闭开放块语义由调用方处理，
 * 此处落块并推 ready chunk */
function handleToolCallPart(
  blocks: MessageBlock[],
  toolBlocks: Map<string, ToolCallBlock>,
  part: { toolCallId: string; toolName: string; args: unknown },
  onChunk?: (chunk: ChatStreamChunk) => void,
): void {
  const block: ToolCallBlock = {
    type: "tool_call",
    toolCallId: part.toolCallId,
    toolName: part.toolName,
    args: asArgs(part.args),
    state: "ready",
  };
  blocks.push(block);
  toolBlocks.set(block.toolCallId, block);
  onChunk?.({
    type: "tool-update",
    toolCallId: block.toolCallId,
    toolName: block.toolName,
    args: block.args,
    state: "ready",
  });
}

/** tool-result part：落终态——error/denied 唯一来源 finalStates（execute
 * 包装器登记），缺席一律 done（C1 批 Task 4 裁定：删除「错误:」前缀
 * fallback——成功直返文案恰含前缀不再误判 error） */
function finalizeToolBlock(
  block: ToolCallBlock | undefined,
  output: string,
  finalStates: Map<string, ToolCallBlock["state"]>,
): void {
  if (!block) {
    return;
  }
  block.output = output;
  block.state = finalStates.get(block.toolCallId) ?? "done";
}

function markToolError(block: ToolCallBlock | undefined, error: unknown): void {
  if (!block) {
    return;
  }
  block.state = "error";
  block.output = `错误: ${error instanceof Error ? error.message : String(error)}`;
}

/** 中断/异常时未到达终态的工具块记 error("已中断")（spec §1 持久化决策） */
function finalizeInterruptedToolBlocks(
  toolBlocks: Map<string, ToolCallBlock>,
): void {
  const nonTerminal = new Set(["ready", "awaiting-approval", "running"]);
  for (const block of toolBlocks.values()) {
    if (nonTerminal.has(block.state)) {
      block.state = "error";
      block.output = "已中断";
    }
  }
}

/** 嵌套事件过滤（NESTED_AGENT_EVENT_TAG 注释）：自标者透传，其余丢弃带标事件 */
async function* filterNestedEvents(
  events: AsyncIterable<StreamEvent>,
  ownTags: string[] | undefined,
): AsyncIterable<StreamEvent> {
  if (ownTags?.includes(NESTED_AGENT_EVENT_TAG)) {
    yield* events;
    return;
  }
  for await (const event of events) {
    if (event.tags?.includes(NESTED_AGENT_EVENT_TAG)) {
      continue;
    }
    yield event;
  }
}

/**
 * 流式执行核心（可注入 model 与工具，供单测）。T3-3 换引擎：
 * createReactAgent + streamEvents(v2)，事件经 consumeAgentStream 归一为
 * onChunk 协议（前端零改动）。传入 toolDefinitions + agent（+ toTools）时
 * 启用 langgraph 多步工具循环（recursionLimit 保险丝），tool-result 自动
 * 回喂下一步；否则与 P0 行为一致。
 *
 * 瞬态重试与 fallback（Task 9 批 5）：**仅在「流建立前失败」（本次尝试
 * 零可见块产出）时重试**——流中途失败已把 delta 推给用户，重试会重复
 * 内容，一律直报。序：主模型 →（瞬态且零产出）退避后同模型 1 次 →
 * （仍失败或配置类失败，且 fallbackModel 在场且零产出）备选 1 次；
 * 全部失败报最后一次错误。
 */
export async function runChatStream<
  TToolDef extends ToolDefinitionLike = ToolDefinitionLike,
  TAgent = unknown,
>(options: ChatStreamOptions<TToolDef, TAgent>): Promise<ChatStreamResult> {
  // 截断 + 转换按 attempt 各自预算计算（修复环 Round 1）：主 attempt 用
  // options.contextWindow/params；备选 plan 携带自身窗口/参数时按备选算
  // ——token 估算与模型消息转换共享同一 parse 结果，避免长会话下同一批
  // blocks 被 JSON.parse 两遍；旧轮工具输出先瘦身（spec §18 项 1）——
  // 只影响回喂副本（DB blocks/编辑重发/回看不动）；anthropic 族缓存
  // 豁免按 attempt 模型族门控（skipForCache，B4 批 Task 4）；
  // blocksToModelMessages 读图转 image_url content block 为 async，逐消息
  // 并行后拍平
  /** 预留（输出上限 + system + 工具定义）：起跑截断与函数形 prompt 的裁剪器
   *  同一公式——两处都从这里取，不分叉 */
  const reserveOf = (
    maxTokens: number | undefined,
    calibration?: TokenModelRef,
  ): number =>
    estimateReserveTokens(
      maxTokens,
      options.system,
      options.toolDefinitions ?? [],
      calibration,
    );
  const buildAttemptMessages = async (
    contextWindow: number | undefined,
    params: ChatModelParams,
    skipForCache = false,
    calibration?: TokenModelRef,
  ) =>
    (
      await Promise.all(
        truncateHistory(
          trimHistoryToolOutputs(options.history, { skipForCache }),
          contextWindow,
          {
            reserveTokens: reserveOf(params.maxTokens, calibration),
            calibration,
          },
        ).map((m) =>
          blocksToModelMessages(
            m.blocks,
            m.role,
            options.loadImage,
            options.loadSkill,
          ),
        ),
      )
    ).flat();

  /** 单次尝试：fresh 状态跑一遍 agent 流，返回产出与错误 */
  const attemptOnce = async (
    model: BaseChatModel,
    messages: Awaited<ReturnType<typeof buildAttemptMessages>>,
    annotateBreakpoints = false,
    /** 调用方声明的输出上限（主模型或备用模型各自的合并结果——与构造模型时的上限同源，由调用方保证一致）；没配置为 undefined */
    outputLimit: number | undefined,
    /** 本次 attempt 的上下文窗口（与 buildAttemptMessages 同一实参）；缺席 = 不启用回合中途裁剪 */
    contextWindow: number | undefined,
    /** 本次 attempt 的校准引用（与 buildAttemptMessages 同一实参），函数形 prompt 的预算计数同一份 */
    calibration?: TokenModelRef,
  ): Promise<ChatStreamResult> => {
    // resume 形态（A2 批 Task 4）：null 重入三件齐备才生效——缺任一按
    // 普通形态走（输入形态不变，既有调用方零变化）
    const nullReentry = Boolean(
      options.resumeThread && options.checkpointer && options.threadId,
    );
    const blocks: MessageBlock[] = [];
    const toolBlocks = new Map<string, ToolCallBlock>();
    const finalStates = new Map<string, ToolCallBlock["state"]>();
    let openText: TextBlock | null = null;
    let openThinking: ThinkingBlock | null = null;
    let usage: EmitterUsage | undefined;
    let errorCode: string | undefined;
    let errorMessage: string | undefined;
    // 输出撞到长度上限（设计 §5.2）：只读追踪器挂在回调上，四家适配器的
    // 结束原因都看得到；嵌套成员循环的调用实际到不了这里（内层自带
    // callbacks 不继承外层管理器），按标签跳过是防线
    const stopReason = new StopReasonTracker({
      ownTags: options.eventTags,
      nestedTag: NESTED_AGENT_EVENT_TAG,
    });

    const { agent, toolDefinitions, toTools } = options;
    // d.ts 核对：createReactAgent 的 tools 为必填（undefined 不可），空集传 []。
    // ⚠ toTools 缺省且 agent+toolDefinitions 存在时静默纯聊（无错误信号）——
    // 消费方（mirror chat.service 薄包装/server chat-runner）必须注入 toTools
    const tools =
      agent && toolDefinitions?.length && toTools
        ? toTools(toolDefinitions, agent, {
            abortSignal: options.abortSignal,
            // 工具执行层 chunk（running/审批卡/终态）与拒绝终态记录经
            // runToolCall 产出——approval-request 不走引擎事件流，必须透传
            onChunk: options.onChunk,
            finalStates,
          })
        : [];

    // langgraph prebuilt 系统提示注入参数名为 prompt（安装版 d.ts 核对：
    // string | SystemMessage | fn | Runnable；string 即前置 SystemMessage）
    // anthropic 族缓存断点（B4 批 Task 4）：system 尾块单文本块标
    // ephemeral（覆盖 tools+system 前缀，文本逐字节保真）；缺席/非
    // anthropic 族原字符串透传（零行为变化）。两种形态共用这一求法
    const systemPrompt =
      annotateBreakpoints && options.system
        ? anthropicSystemBreakpoint(options.system)
        : options.system;
    // 回合中途裁剪（CH16）：窗口在场用函数形（midrunPrompt 头注释），预算
    // 与本次 attempt 的起跑截断同一公式（窗口 − reserveOf 的预留，同一份
    // 校准）；窗口缺席保持字符串 / SystemMessage 形态不动
    const prompt =
      contextWindow === undefined
        ? systemPrompt
        : midrunPrompt(
            {
              contextWindow,
              reserveTokens: reserveOf(outputLimit, calibration),
              calibration,
            },
            systemPrompt,
          );

    const agentExecutor = createReactAgent({
      llm: model,
      // ToolNode 形参：绑定面（node.tools=新名集）与执行面（runTool 归一）
      // 分离——老名分发经 AliasToolNode 兑现，见类注释
      tools: new AliasToolNode(tools),
      prompt,
      // checkpointer 透传（A2 批 Task 3）：缺席不增键（缺席路径零变化）
      ...(options.checkpointer ? { checkpointer: options.checkpointer } : {}),
    });

    const eventStream = filterNestedEvents(
      agentExecutor.streamEvents(
        // resume（A2 批 Task 4）：null 重入——checkpoint 续跑，输入消息
        // 不重喂（已完成节点不重执行）；普通形态输入形态不变；anthropic
        // 族 conversation 最后 user turn 断点（annotateLastUserTurn 原引用
        // 保留非目标消息，B4 批 Task 4）
        nullReentry
          ? null
          : {
              messages: annotateBreakpoints
                ? annotateLastUserTurn(messages)
                : messages,
            },
        {
          version: "v2",
          // stepCountIs(n) 的 n 步模型 ↔ langgraph recursionLimit：一步 agent =
          // 模型 + 工具两个 super-step。T3-3 实测（langgraph 1.5.0）：limit=2n
          // 恰好 n 次模型调用（limit 触顶抛 GraphRecursionError，onError 侧按
          // 保险丝语义吞掉，对齐旧 stopWhen 无错截断）；2n+2 会多调一次
          recursionLimit: (options.maxSteps ?? DEFAULT_MAX_STEPS) * 2,
          signal: options.abortSignal,
          // 本轮事件 tag（根 run 下传子 run；嵌套自标见 NESTED_AGENT_EVENT_TAG）
          tags: options.eventTags,
          callbacks: [stopReason],
          // thread_id 透传（A2 批 Task 3）：checkpointer 在座才挂——无 saver
          // 的 thread_id 无意义（带 saver 的图按 thread 读写 checkpoint）
          ...(options.checkpointer && options.threadId
            ? { configurable: { thread_id: options.threadId } }
            : {}),
        },
      ),
      options.eventTags,
    );

    await consumeAgentStream(
      eventStream,
      {
        onTextDelta: (text) => {
          openText = appendDelta(
            blocks,
            openText,
            "text",
            text,
            options.onChunk,
          );
        },
        onReasoningDelta: (text) => {
          openThinking = appendDelta(
            blocks,
            openThinking,
            "thinking",
            text,
            options.onChunk,
          );
        },
        onToolCall: (call) => {
          // 工具调用打断文本流：关闭开放块，后续文本另起新块
          openText = null;
          openThinking = null;
          handleToolCallPart(blocks, toolBlocks, call, options.onChunk);
        },
        onToolResult: (call) =>
          finalizeToolBlock(
            toolBlocks.get(call.toolCallId),
            call.output,
            finalStates,
          ),
        onToolError: (call) =>
          // tracer stringifyError = message + "\n\n" + stack：截首段只显 message
          markToolError(
            toolBlocks.get(call.toolCallId),
            call.error.split("\n")[0],
          ),
        onFinish: (u) => {
          openText = null;
          openThinking = null;
          usage = u;
        },
        onError: (error) => {
          // 用户主动中止不是错误：不记录错误码、不推送错误 chunk（已生成部分照常保留）
          if (options.abortSignal?.aborted) {
            return;
          }
          // 保险丝触顶（旧 stopWhen 语义）：无错截断，已生成内容照常保留。
          // instanceof 为主判据（T3-3 探针实证经 streamEvents 表面保留类身份），
          // message 前缀兜底多节点并发失败的 AggregateError 包装情形
          if (
            error instanceof GraphRecursionError ||
            (error instanceof Error &&
              error.message.startsWith("Recursion limit of"))
          ) {
            return;
          }
          errorCode = classifyError(error);
          errorMessage = error instanceof Error ? error.message : String(error);
        },
      },
      () => options.abortSignal?.aborted === true,
    );
    finalizeInterruptedToolBlocks(toolBlocks);
    markTruncated(blocks, stopReason.truncated, outputLimit);

    if (usage) {
      // 缓存计量面（B4 T5）：任一缓存字段 > 0 才携带新可选字段——旧块
      // 形状（无字段）在非缓存族/零命中轮保持逐字节等价（协议向后兼容）
      // 首步三值（校准持久化批 F-2 首步配对）：仅与总量不一致（工具循环
      // 多轮）才携带——单轮/纯聊天场景首步=总量，字段缺席即回退总量口径
      // （消费方零变化），旧块形状逐字节等价
      blocks.push({
        type: "usage",
        input: usage.input,
        output: usage.output,
        ...(usage.cacheRead > 0 || usage.cacheCreation > 0
          ? {
              cacheReadTokens: usage.cacheRead,
              cacheCreationTokens: usage.cacheCreation,
            }
          : {}),
        ...(usage.firstRun &&
        (usage.firstRun.input !== usage.input ||
          usage.firstRun.cacheRead !== usage.cacheRead ||
          usage.firstRun.cacheCreation !== usage.cacheCreation)
          ? {
              firstRunInputTokens: usage.firstRun.input,
              firstRunCacheReadTokens: usage.firstRun.cacheRead,
              firstRunCacheCreationTokens: usage.firstRun.cacheCreation,
            }
          : {}),
      });
    }
    return { blocks, errorCode, errorMessage };
  };

  /** 重试安全点：本次尝试零可见块（text/thinking/tool_call 均无）——
   *  重试不会向用户重复推送内容 */
  const emittedNothing = (result: ChatStreamResult): boolean =>
    result.blocks.length === 0;

  /** 重试/备选重入前的 thread 清底（A2 批 Task 3）：首试虽零可见块，
   *  输入 checkpoint 可能已落库——同 thread add_messages 累积语义会把
   *  全量历史再追加一遍（重试模型收到双份历史），删 thread 保每次尝试
   *  从零起跑（对齐无 saver 路径行为）。清底失败不挡重试本身 */
  const resetThreadForReattempt = async (): Promise<void> => {
    if (!options.checkpointer || !options.threadId) {
      return;
    }
    // resume 轮永不清底（A2 批 Task 4）：thread 即恢复面，删除即毁恢复
    // 状态；null 输入无新消息，重试/备选重入天然无双份历史问题
    if (options.resumeThread) {
      return;
    }
    try {
      await options.checkpointer.deleteThread(options.threadId);
    } catch {
      // 最坏情形：重试输入携带重复历史——仍优于放弃重试直报
    }
  };

  // 主 attempt 预算（窗口/参数）——主链路行为零变化。anthropic 族缓存
  // 面按主模型族门控（cacheControl 在座 × 引擎侧 family 二次门控，B4
  // 批 Task 4）：断点标注与瘦身豁免同一门控值（payload 口径一致）
  const cacheControlOn = options.cacheControl?.kind === "anthropic";
  const mainCacheFamily = cacheControlOn && isAnthropicFamily(options.model);
  const mainMessages = await buildAttemptMessages(
    options.contextWindow,
    options.params,
    mainCacheFamily,
    options.calibrationModel,
  );
  let retried = false;
  let result = await attemptOnce(
    options.model,
    mainMessages,
    mainCacheFamily,
    options.params.maxTokens,
    options.contextWindow,
    options.calibrationModel,
  );

  // —— 瞬态同模型重试 1 次（流建立前失败；同模型沿用主预算）——
  if (
    result.errorCode !== undefined &&
    !options.abortSignal?.aborted &&
    isTransientChatErrorCode(result.errorCode) &&
    emittedNothing(result)
  ) {
    await sleep(
      options.transientRetryDelayMs ?? DEFAULT_TRANSIENT_RETRY_DELAY_MS,
    );
    // 退避期间用户中止：不再发起（防浪费请求；返回原错误——错误真实发生过）
    if (!options.abortSignal?.aborted) {
      retried = true;
      await resetThreadForReattempt();
      result = await attemptOnce(
        options.model,
        mainMessages,
        mainCacheFamily,
        options.params.maxTokens,
        options.contextWindow,
        options.calibrationModel,
      );
    }
  }

  // —— fallback 备选 1 次（主模型仍失败/配置类失败，且流未产出内容）——
  // plan 形态按备选自身窗口/参数重算截断（修复环 Round 1）；简式（裸
  // 模型）沿用主预算。备选族门控独立计算：跨族备选（anthropic 主 →
  // openai 备选等）不标不豁免，payload 与备选协议一致
  let fallbackUsed = false;
  if (
    result.errorCode !== undefined &&
    options.fallbackModel !== undefined &&
    !options.abortSignal?.aborted &&
    emittedNothing(result)
  ) {
    fallbackUsed = true;
    await resetThreadForReattempt();
    const plan = isFallbackAttemptPlan(options.fallbackModel)
      ? options.fallbackModel
      : { chatModel: options.fallbackModel };
    const fallbackCacheFamily =
      cacheControlOn && isAnthropicFamily(plan.chatModel);
    const fallbackMessages = await buildAttemptMessages(
      plan.contextWindow ?? options.contextWindow,
      plan.params ?? options.params,
      fallbackCacheFamily,
      plan.calibrationModel,
    );
    result = await attemptOnce(
      plan.chatModel,
      fallbackMessages,
      fallbackCacheFamily,
      (plan.params ?? options.params).maxTokens,
      plan.contextWindow ?? options.contextWindow,
      plan.calibrationModel,
    );
  }

  return {
    ...result,
    ...(retried ? { retried } : {}),
    ...(fallbackUsed ? { fallbackUsed } : {}),
  };
}

/** fallbackModel 形态判定：plan 携带 chatModel 键（BaseChatModel 子类
 *  可能自有 model 字段——ChatOpenAI 等，勿以 model 键判别） */
function isFallbackAttemptPlan(
  value: BaseChatModel | FallbackAttemptPlan,
): value is FallbackAttemptPlan {
  return (
    typeof value === "object" &&
    value !== null &&
    "chatModel" in value &&
    typeof (value as FallbackAttemptPlan).chatModel === "object"
  );
}

/** 可注入退避（测试 0/短值；AbortSignal 不可注入计时器——保持极简） */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
