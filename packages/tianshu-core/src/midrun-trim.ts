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
 */
import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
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
}

/** 预算面：budget 触发裁剪，limit 是第二步丢轮的落点（budget 扣掉滞回） */
interface Budget {
  budget: number;
  limit: number;
  ratio: number;
}

const identity: MidrunTrimmer = (messages) => messages as BaseMessage[];

/** 单个内容块的 token：text / reasoning 块按文本计、图片块按 IMAGE_TOKEN_ESTIMATE，其余不计 */
function blockTokens(block: ContentBlockLike, ratio: number): number {
  if (block.type === "text" && typeof block.text === "string") {
    return countTextTokens(block.text) * ratio;
  }
  if (block.type === "reasoning" && typeof block.reasoning === "string") {
    return countTextTokens(block.reasoning) * ratio;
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

const tokensOf = (messages: MessageList, ratio: number): number =>
  messages.reduce((sum, m) => sum + tokensOfMessage(m, ratio), 0);

/**
 * 单条 LangChain 消息的 token 估算（口径对齐 estimateMessageTokens：文本 ×
 * 比率、tool_calls 的 args JSON × 比率 + 20、图片按 IMAGE_TOKEN_ESTIMATE；
 * 无校准入参时对 blocksToModelMessages 产物逐条求和 === estimateMessageTokens）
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

/**
 * 第一步：从尾数工具轮，最近 TRIM_RECENT_ROUNDS 轮之外的 ToolMessage 交给
 * trimToolMessage 判定；返回新数组，只有被截的结果是新对象、其余同引用
 */
function trimOldToolOutputs(messages: MessageList): BaseMessage[] {
  const next = messages.slice();
  let newerToolRounds = 0;
  for (let i = next.length - 1; i >= 0; i--) {
    const message = next[i];
    const toolCalls =
      message instanceof AIMessage ? message.tool_calls : undefined;
    if (toolCalls !== undefined && toolCalls.length > 0) {
      newerToolRounds += 1;
    } else if (newerToolRounds >= TRIM_RECENT_ROUNDS) {
      next[i] = trimToolMessage(message);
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
function dropOldestRounds(messages: MessageList, plan: Budget): BaseMessage[] {
  let remaining = plan.limit;
  let roundCost = 0;
  let keepFrom = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    roundCost += tokensOfMessage(messages[i], plan.ratio);
    if (!startsRound(messages, i)) {
      continue;
    }
    if (roundCost > remaining && keepFrom < messages.length) {
      break;
    }
    remaining -= roundCost;
    roundCost = 0;
    keepFrom = i;
  }
  return messages.slice(keepFrom);
}

/** 裁剪主体：不超预算原样返回；超则先截旧工具结果，仍超再丢最旧轮；任何异常回落为原样 */
function trimToBudget(messages: MessageList, plan: Budget): BaseMessage[] {
  try {
    if (tokensOf(messages, plan.ratio) <= plan.budget) {
      return messages as BaseMessage[];
    }
    const trimmed = trimOldToolOutputs(messages);
    return tokensOf(trimmed, plan.ratio) <= plan.budget
      ? trimmed
      : dropOldestRounds(trimmed, plan);
  } catch {
    return messages as BaseMessage[];
  }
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
  const plan: Budget = {
    budget,
    limit: Math.floor(budget * (1 - DEFAULT_HEADROOM_RATIO)),
    ratio: calibrationOf(options.calibration),
  };
  return (messages) => trimToBudget(messages, plan);
}
