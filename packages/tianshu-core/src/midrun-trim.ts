/**
 * 回合中途的确定性裁剪（会话压缩加固批 3，设计 §7 CH16）：createReactAgent
 * 的 prompt 换函数形后，每次模型调用前拿到将要发送的消息列表做预算检查，
 * 超出预算时依次：
 * ① 最近 TRIM_RECENT_ROUNDS 个工具轮（tool_calls 非空的 AIMessage 各算一轮）
 *    之外、字符串内容超 TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS 的工具结果换成
 *    「头 + 标注 + 尾」的瘦身副本（trimToolOutputText——与旧轮工具输出瘦身
 *    同一套比例与阈值；tool_call_id / name / status 照带）；
 * ② 仍超预算，则从最早的整轮起丢弃（以 HumanMessage 为界，开头不足一轮
 *    的残余算一轮），至少保留最后一轮，裁到预算的 (1 − DEFAULT_HEADROOM_RATIO)
 *    ——与 truncateHistory 同款滞回。
 * 只影响发给模型的那一份副本：返回新数组 / 新 ToolMessage、入参不动，调用方
 * （runChatStream 的 prompt 函数）不把它写回图状态 / checkpoint。预算与起跑
 * 截断同源：contextWindow − estimateReserveTokens(...)，计数乘同一份校准比率。
 * 整体自兜不抛——函数内抛错会变成模型节点的错误，任何异常回落为原样返回入参。
 * 粘性置位之前，返回入参引用 ⟺ 列表没被改动。
 * 列表被改动之后（本次尝试内粘性），喂给模型的副本另把 AIMessage.content 里的
 * thinking / redacted_thinking 块摘掉（此后每次调用都回逐项同引用或剥过的
 * 新数组——哪怕这次没改动列表，引用不变量不再成立）：现役 Claude 模型缺省
 * 自适应思考，思考块的签名绑定它之前的整段前缀——回合内改写更早的消息会使
 * 其后的思考块失效、被厂商拒收；厂商给的修法就是摘掉思考块、text 与 tool_use
 * 留着。本仓跨轮次回喂本就不带思考块（blocksToModelMessages），暴露面只有这
 * 一次尝试内的改写。
 * 计数按消息对象记忆（闭包内 WeakMap）：图状态里的消息对象在一次尝试内不变，
 * 各次调用是同一前缀加新增两条——数过的不再数；瘦身 / 剥块的产物按原对象缓存。
 */
import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
  type MessageContent,
} from "@langchain/core/messages";
import {
  DEFAULT_HEADROOM_RATIO,
  IMAGE_TOKEN_ESTIMATE,
  calibrationOf,
} from "./history-truncate";
import { countTextTokens, type TokenModelRef } from "./token-count";
import {
  TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS,
  TRIM_RECENT_ROUNDS,
  trimToolOutputText,
} from "./tool-output-trim";

export interface MidrunTrimmerOptions {
  /** 模型上下文窗口；缺席 = 不启用（恒等） */
  contextWindow?: number;
  /** 输出上限 + system + 工具定义的预留（estimateReserveTokens 的产物，与起跑截断同一份） */
  reserveTokens: number;
  /** 校准模型引用（与起跑截断同一份；缺席 = 原始基线口径） */
  calibration?: TokenModelRef;
}

/** 只读消息列表（裁剪函数的入参形态：入参不动，返回新数组） */
type MessageList = readonly BaseMessage[];

/** 裁剪函数：入参是即将喂给模型的消息列表，返回值整体替换它 */
export type MidrunTrimmer = (messages: MessageList) => BaseMessage[];

/** 内容块的最小结构面：只看 type 与文本字段（LangChain 的块联合会随版本加种类，这里不耦合） */
interface ContentBlockLike {
  type?: unknown;
  text?: unknown;
  reasoning?: unknown;
  thinking?: unknown;
}

/** 预算面：budget 触发裁剪，limit 是第二步丢轮的落点（budget 扣掉滞回） */
interface Budget {
  budget: number;
  limit: number;
  ratio: number;
}

/**
 * 裁剪器闭包内的记忆（按消息对象）：原消息的 token 数；第一步瘦身 / 剥块的
 * 产物各按原对象缓存（同一消息在一次尝试内只判定、只处理一次；两张表分开
 * ——第一步对不带工具调用的 AIMessage 也记「原样」，与剥块的副本不能混用）。
 * 对象换新实例时自然退回重新计数——正确性不依赖记忆
 */
interface TrimMemo {
  tokens: WeakMap<BaseMessage, number>;
  trimmed: WeakMap<BaseMessage, BaseMessage>;
  stripped: WeakMap<BaseMessage, AIMessage>;
}

/** 裁剪步骤的上下文：预算面 + 闭包内记忆（同一裁剪器内不变） */
interface TrimContext {
  plan: Budget;
  memo: TrimMemo;
}

const identity: MidrunTrimmer = (messages) => messages as BaseMessage[];

/** 思考块（anthropic 的 thinking / redacted_thinking 内容块）：签名绑定前缀，列表被改写后必须摘掉 */
const isThinkingBlock = (block: ContentBlockLike): boolean =>
  block.type === "thinking" || block.type === "redacted_thinking";

/** 单个内容块的 token：text / reasoning / thinking 块按文本计、图片块按 IMAGE_TOKEN_ESTIMATE，其余不计 */
function blockTokens(block: ContentBlockLike, ratio: number): number {
  if (block.type === "text" && typeof block.text === "string") {
    return countTextTokens(block.text) * ratio;
  }
  if (block.type === "reasoning" && typeof block.reasoning === "string") {
    return countTextTokens(block.reasoning) * ratio;
  }
  if (block.type === "thinking" && typeof block.thinking === "string") {
    return countTextTokens(block.thinking) * ratio;
  }
  return block.type === "image_url" || block.type === "image"
    ? IMAGE_TOKEN_ESTIMATE
    : 0;
}

/** 消息内容的 token：字符串按文本；ToolMessage 的块数组内容 JSON 化后计；其余消息逐块计。
 *  内容缺席（null / undefined）计 0、非字符串非数组的内容按 JSON 文本计——畸形
 *  消息只算错自己这一条，不让整回合的裁剪回落为不裁（trimToBudget 的兜底是整表原样返回） */
function contentTokens(message: BaseMessage, ratio: number): number {
  const content = message.content;
  if (typeof content === "string") {
    return countTextTokens(content) * ratio;
  }
  if (content === null || content === undefined) {
    return 0;
  }
  if (message instanceof ToolMessage || !Array.isArray(content)) {
    return countTextTokens(JSON.stringify(content) ?? "") * ratio;
  }
  const blocks = content as readonly ContentBlockLike[];
  return blocks.reduce((sum, block) => sum + blockTokens(block, ratio), 0);
}

/** AIMessage.tool_calls 每个调用 args JSON × 比率 + 20（与 estimateMessageTokens 的 tool_call 块同口径） */
function toolCallTokens(message: BaseMessage, ratio: number): number {
  if (!(message instanceof AIMessage)) {
    return 0;
  }
  return (message.tool_calls ?? []).reduce((sum, call) => {
    const argsJson = call.args === undefined ? "" : JSON.stringify(call.args);
    return sum + countTextTokens(argsJson) * ratio + 20;
  }, 0);
}

/** 单条消息 token（消息级取整，同 estimateMessageTokens） */
function tokensOfMessage(message: BaseMessage, ratio: number): number {
  return Math.round(
    contentTokens(message, ratio) + toolCallTokens(message, ratio),
  );
}

/** 单条消息的 token，按对象记忆：同一消息对象只数一次（图状态里的对象在一次尝试内不变） */
function memoizedTokens(message: BaseMessage, ctx: TrimContext): number {
  const hit = ctx.memo.tokens.get(message);
  if (hit !== undefined) {
    return hit;
  }
  const count = tokensOfMessage(message, ctx.plan.ratio);
  ctx.memo.tokens.set(message, count);
  return count;
}

const tokensOf = (messages: MessageList, ctx: TrimContext): number =>
  messages.reduce((sum, m) => sum + memoizedTokens(m, ctx), 0);

/** 两个列表是否逐项同一对象（长度相同且每项同引用） */
const sameList = (a: MessageList, b: readonly BaseMessage[]): boolean =>
  a.length === b.length && b.every((m, i) => m === a[i]);

/**
 * 单条 LangChain 消息的 token 估算（口径对齐 estimateMessageTokens：文本 ×
 * 比率、tool_calls 的 args JSON × 比率 + 20、图片按 IMAGE_TOKEN_ESTIMATE；
 * 无校准入参时对 blocksToModelMessages 产物逐条求和 === estimateMessageTokens）。
 * 直接计数、不走裁剪器的对象记忆
 */
export function countMessageTokens(
  message: BaseMessage,
  calibration?: TokenModelRef,
): number {
  return tokensOfMessage(message, calibrationOf(calibration));
}

/** 超阈值的字符串工具结果 → 瘦身副本（tool_call_id / name / status 照带）；其余原引用 */
function trimToolMessage(message: BaseMessage): BaseMessage {
  if (
    !(message instanceof ToolMessage) ||
    typeof message.content !== "string" ||
    countTextTokens(message.content) <= TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS
  ) {
    return message;
  }
  return new ToolMessage({
    tool_call_id: message.tool_call_id,
    content: trimToolOutputText(message.content),
    ...(message.name !== undefined ? { name: message.name } : {}),
    ...(message.status !== undefined ? { status: message.status } : {}),
  });
}

/** 第一步的判定 + 副本按原对象缓存：同一消息在一次尝试内只判定 / 截一次（不必截的也记住） */
function trimmedToolMessage(message: BaseMessage, memo: TrimMemo): BaseMessage {
  const cached = memo.trimmed.get(message);
  if (cached !== undefined) {
    return cached;
  }
  const result = trimToolMessage(message);
  memo.trimmed.set(message, result);
  return result;
}

/**
 * 第一步：从尾数工具轮，最近 TRIM_RECENT_ROUNDS 轮之外的 ToolMessage 交给
 * trimmedToolMessage 判定；返回新数组，只有被截的结果是新对象、其余同引用
 */
function trimOldToolOutputs(
  messages: MessageList,
  memo: TrimMemo,
): BaseMessage[] {
  const next = messages.slice();
  let newerToolRounds = 0;
  for (let i = next.length - 1; i >= 0; i--) {
    const message = next[i];
    const toolCalls =
      message instanceof AIMessage ? message.tool_calls : undefined;
    if (toolCalls !== undefined && toolCalls.length > 0) {
      newerToolRounds += 1;
    } else if (newerToolRounds >= TRIM_RECENT_ROUNDS) {
      next[i] = trimmedToolMessage(message, memo);
    }
  }
  return next;
}

/** 轮的起点：首条，或 HumanMessage（开头不足一轮的残余按一轮算） */
const startsRound = (messages: MessageList, i: number): boolean =>
  i === 0 || messages[i] instanceof HumanMessage;

/**
 * 第二步：从最早的整轮起丢弃，直到总量 ≤ limit 或只剩最后一轮。
 * 返回后缀切片，消息对象同引用
 */
function dropOldestRounds(list: MessageList, ctx: TrimContext): BaseMessage[] {
  let remaining = ctx.plan.limit;
  let roundCost = 0;
  let keepFrom = list.length;
  for (let i = list.length - 1; i >= 0; i--) {
    roundCost += memoizedTokens(list[i], ctx);
    if (!startsRound(list, i)) {
      continue;
    }
    if (roundCost > remaining && keepFrom < list.length) {
      break;
    }
    remaining -= roundCost;
    roundCost = 0;
    keepFrom = i;
  }
  return list.slice(keepFrom);
}

/**
 * 裁剪主体：不超预算原样返回；超则先截旧工具结果，仍超再丢最旧轮；两步下来
 * 列表实际没变（只有一轮、工具结果都低于阈值）也原样返回——不算改动；任何
 * 异常回落为原样
 */
function trimToBudget(messages: MessageList, ctx: TrimContext): BaseMessage[] {
  try {
    if (tokensOf(messages, ctx) <= ctx.plan.budget) {
      return messages as BaseMessage[];
    }
    const trimmed = trimOldToolOutputs(messages, ctx.memo);
    const result =
      tokensOf(trimmed, ctx) <= ctx.plan.budget
        ? trimmed
        : dropOldestRounds(trimmed, ctx);
    return sameList(messages, result) ? (messages as BaseMessage[]) : result;
  } catch {
    return messages as BaseMessage[];
  }
}

/** 新建一条只差 content 的 AIMessage：其余字段原样带到副本上 */
function aiMessageWithContent(
  source: AIMessage,
  content: MessageContent,
): AIMessage {
  return new AIMessage({
    content,
    id: source.id,
    name: source.name,
    tool_calls: source.tool_calls,
    invalid_tool_calls: source.invalid_tool_calls,
    additional_kwargs: source.additional_kwargs,
    response_metadata: source.response_metadata,
    usage_metadata: source.usage_metadata,
  });
}

/**
 * 剥掉 AIMessage.content 里的思考块：不是 AIMessage / 内容不是数组 / 不含思考
 * 块 → 原引用；含则换成新 AIMessage（其余块保持顺序与引用），按原对象缓存。
 * 入参对象不动（图状态仍含思考块）
 */
function stripThinking(message: BaseMessage, memo: TrimMemo): BaseMessage {
  if (!(message instanceof AIMessage) || !Array.isArray(message.content)) {
    return message;
  }
  const cached = memo.stripped.get(message);
  if (cached !== undefined) {
    return cached;
  }
  if (!message.content.some(isThinkingBlock)) {
    return message;
  }
  const copy = aiMessageWithContent(
    message,
    message.content.filter((block) => !isThinkingBlock(block)),
  );
  memo.stripped.set(message, copy);
  return copy;
}

/**
 * 带粘性剥块的裁剪函数：本次尝试内只要有一次调用真改动列表（返回值不是入参
 * 引用），之后每次调用的返回值都剥掉思考块——避免「去掉的块又放回来」破坏前驱链
 */
function stickyTrimmer(ctx: TrimContext): MidrunTrimmer {
  let rewrote = false;
  return (messages) => {
    const result = trimToBudget(messages, ctx);
    rewrote = rewrote || result !== messages;
    return rewrote
      ? result.map((message) => stripThinking(message, ctx.memo))
      : result;
  };
}

/**
 * 构造裁剪函数：预算 = contextWindow − reserveTokens；窗口缺席或预算非正
 * （含非有限数）返回恒等函数。limit = floor(预算 × (1 − DEFAULT_HEADROOM_RATIO))
 */
export function createMidrunTrimmer(
  options: MidrunTrimmerOptions,
): MidrunTrimmer {
  const budget = (options.contextWindow ?? 0) - options.reserveTokens;
  if (!Number.isFinite(budget) || budget <= 0) {
    return identity;
  }
  return stickyTrimmer({
    plan: {
      budget,
      limit: Math.floor(budget * (1 - DEFAULT_HEADROOM_RATIO)),
      ratio: calibrationOf(options.calibration),
    },
    memo: {
      tokens: new WeakMap(),
      trimmed: new WeakMap(),
      stripped: new WeakMap(),
    },
  });
}
