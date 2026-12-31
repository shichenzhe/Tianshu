/**
 * 旧轮工具输出回喂瘦身（spec §18 项 1）：非最近轮且超阈值的 tool_call
 * output 替换为「头 + 截断标注 + 尾」，只作用于**发给模型的回喂副本**——
 * DB blocks、编辑重发（truncateAfterAndStream）、MessageItem 回看全量不动。
 * 截断判定与 token 估算（estimateMessageTokens/truncateHistory）消费瘦身后
 * 副本：调用方在 truncateHistory 之前先跑本模块即可（trim 在前即达成）。
 * 「轮」按消息计：最近 N 个含 tool_call 的消息（工具轮）整条豁免——
 * 多步 agent 一轮多工具，轮内输出模型常需整段回看；豁免之外的轮内
 * 逐块判断超限并截断。
 */
import { parseBlocks } from "./blocks";
import { countTextTokens } from "./token-count";
import type { MessageBlock, ToolCallBlock } from "@tianshu/protocol";

/**
 * 瘦身预算（token 口径，B4 批 Task 2 token 化）：[触发阈值, 保留头,
 * 保留尾]，旧字符口径 6000/3000/1000 按 1token≈2 字符换算——degraded
 * 回退（未 init/加载失败）时 countTextTokens = ceil(len/2)，三档恰等
 * 价旧字符行为（语义不变量：同输入确定性）。
 * 头/尾按 token 预算等比折算字符窗切片（密度 = 全文 token/字符），采样
 * 密度下的切片长度 ±密度局部波动，预算面语义不受影响
 */
export const TOOL_OUTPUT_TOKEN_BUDGETS = [3000, 1500, 500] as const;

/** 触发瘦身的 output token 阈值（超过才截）——回合中途裁剪（midrun-trim）同阈值 */
export const TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS = TOOL_OUTPUT_TOKEN_BUDGETS[0];
/** 瘦身保留头部 token 预算 */
const TRIM_HEAD_TOKENS = TOOL_OUTPUT_TOKEN_BUDGETS[1];
/** 瘦身保留尾部 token 预算 */
const TRIM_TAIL_TOKENS = TOOL_OUTPUT_TOKEN_BUDGETS[2];

/** 最近 N 个工具轮（含 tool_call 的消息）整条豁免 */
export const TRIM_RECENT_ROUNDS = 2;

export interface TrimToolOutputsOptions {
  /**
   * 本条消息之后（更新轮次）历史中含 tool_call 的消息数——跨消息
   * 「最近 N 轮」判定：从尾数工具轮，前 N 轮整条豁免。单条消息独立
   * 调用（如单测）缺省 0，即本消息即最新工具轮
   */
  newerToolCallRounds?: number;
}

/** trimHistoryToolOutputs 整段接线选项 */
export interface TrimHistoryOptions {
  /**
   * Anthropic 族缓存豁免（B4 批 Task 4，spec 设计 4）：true 跳过旧轮
   * 瘦身——缓存读 0.1× 便宜于改写历史前缀重付 1×，瘦身改写即打掉
   * messages 缓存；blocks 仍解析（truncateHistory/estimateMessageTokens
   * 消费面口径不变）。**豁免 ≠ 不截断**：超窗历史仍由调用方
   * truncateHistory 兜底裁剪。缺席/false = 现状逐字节等价
   */
  skipForCache?: boolean;
}

/**
 * 截断标注：被移除字符数动态计算。中文常量——这是给模型看的提示而非
 * UI 文案，不适用 i18n；不提示「原文见历史」（DB 原文对模型不可达，
 * 防误导）。回合中途裁剪（midrun-trim，设计 CH16）对 LangChain ToolMessage
 * 用同一函数——比例与标注同一套
 */
export function trimToolOutputText(output: string): string {
  const total = countTextTokens(output);
  const head = sliceTokenPortion(output, total, TRIM_HEAD_TOKENS, false);
  const tail = sliceTokenPortion(output, total, TRIM_TAIL_TOKENS, true);
  const removed = output.length - head.length - tail.length;
  return `${head}\n\n[已截断 ${removed} 字符]\n\n${tail}`;
}

/**
 * 按 token 预算等比折算字符窗切片：density = total/len（token/字符），
 * 字符窗 = budget/density = len×budget/total。fromEnd 取尾部窗；
 * clamp 保证非空且不越界（total > 触发阈值 ≥ head+tail 预算时
 * head/tail 窗互不重叠）
 */
function sliceTokenPortion(
  output: string,
  total: number,
  budgetTokens: number,
  fromEnd: boolean,
): string {
  const chars = Math.min(
    output.length,
    Math.max(1, Math.round((output.length * budgetTokens) / total)),
  );
  return fromEnd ? output.slice(output.length - chars) : output.slice(0, chars);
}

const isToolCall = (block: MessageBlock): block is ToolCallBlock =>
  block.type === "tool_call";

/**
 * 单条消息工具输出瘦身（纯函数，入参不可变）：本消息属「最近 N 轮」
 * （含 tool_call 且其后工具轮数 < N）→ 整条豁免原样返回；否则全部
 * output 为 string 且超阈值的 tool_call 块，output 替换为头 + 截断
 * 标注 + 尾。返回浅拷贝新数组，仅目标块替换为新对象，其余块保留原引用
 */
export function trimToolOutputs(
  blocks: MessageBlock[],
  opts: TrimToolOutputsOptions = {},
): MessageBlock[] {
  const isRecentRound =
    blocks.some(isToolCall) &&
    (opts.newerToolCallRounds ?? 0) < TRIM_RECENT_ROUNDS;
  if (isRecentRound) {
    return [...blocks];
  }
  return blocks.map((block) =>
    isToolCall(block) &&
    typeof block.output === "string" &&
    countTextTokens(block.output) > TOOL_OUTPUT_TRIM_THRESHOLD_TOKENS
      ? { ...block, output: trimToolOutputText(block.output) }
      : block,
  );
}

/** 历史消息（JSON blocks 形态，assembleContext/runChatStream 入参口径） */
export interface HistoryMessage {
  role: "user" | "assistant";
  blocks: string;
}

/** 瘦身后的回喂消息（blocks 已解析并截断） */
export interface TrimmedHistoryMessage {
  role: "user" | "assistant";
  blocks: MessageBlock[];
}

/**
 * 整段历史回喂瘦身（接线辅助，runChatStream 与 computeUsageBreakdown
 * 同口径共用）：JSON blocks 逐条 parse + trimToolOutputs，倒序遍历使
 * 处理每条消息时恰好持有其后所有消息的工具轮计数（跨消息「最近 N 轮」
 * 判定；不含 tool_call 的消息不计轮）。返回新数组新消息对象，入参不可变
 */
export function trimHistoryToolOutputs(
  history: HistoryMessage[],
  opts: TrimHistoryOptions = {},
): TrimmedHistoryMessage[] {
  const parsed: TrimmedHistoryMessage[] = history.map((m) => ({
    ...m,
    blocks: parseBlocks(m.blocks),
  }));
  // Anthropic 族缓存豁免（B4 批 Task 4）：只解析不截断（块解析面与
  // 现状同构，后续 truncateHistory 消费零改动）
  if (opts.skipForCache) {
    return parsed;
  }
  let newerToolCallRounds = 0;
  for (let i = parsed.length - 1; i >= 0; i--) {
    parsed[i] = {
      ...parsed[i],
      blocks: trimToolOutputs(parsed[i].blocks, { newerToolCallRounds }),
    };
    // trim 不移除 tool_call 块：瘦身后计数与原文一致
    if (parsed[i].blocks.some(isToolCall)) {
      newerToolCallRounds++;
    }
  }
  return parsed;
}
