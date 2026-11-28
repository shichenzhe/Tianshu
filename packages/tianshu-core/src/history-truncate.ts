import { parseBlocks } from "./blocks";
import { countTextTokens } from "./token-count";
import {
  trimHistoryToolOutputs,
  type HistoryMessage,
  type TrimmedHistoryMessage,
} from "./tool-output-trim";
import type { MessageBlock } from "@tianshu/protocol";

/**
 * token 估算：1 token ≈ 2 字符（P0 近似，中文场景够用）。B4 批 Task 2
 * 起定义单源在 token-estimate.ts（history-truncate 与 token-count 双侧
 * 消费不引环），此处 re-export 保持老 import 链与导出名不变
 */
export { estimateTokens } from "./token-estimate";

/** image 块 token 估算：视觉模型单图典型几百~两千 token，取保守中值 */
export const IMAGE_TOKEN_ESTIMATE = 1000;

/**
 * 单条消息 token 估算（text/thinking 块按文本计入；tool_call 块按
 * args JSON + 输出全文计入——blocksToModelMessages 会原样回喂工具调用，
 * 若按 0 计则工具密集会话会被截断误判为未超窗，导致下一次请求失败；
 * image 块按 IMAGE_TOKEN_ESTIMATE 计入——按 0 计则多图会话同样误判）。
 * 入参兼容 JSON 串与已解析数组：热路径预解析一次后复用，避免重复 JSON.parse。
 * B4 批 Task 2 换用校准计数（countTextTokens，签名不变内部升级）——
 * len/2 估算（±40%）→ tiktoken 基线；未 init/degraded 经 token-count
 * 单出口自动回退 estimateTokens 口径，行为兼容
 */
export function estimateMessageTokens(blocks: string | MessageBlock[]): number {
  const parsed = typeof blocks === "string" ? parseBlocks(blocks) : blocks;
  return parsed.reduce((sum, block) => {
    if (block.type === "text" || block.type === "thinking") {
      return sum + countTextTokens(block.text);
    }
    if (block.type === "image") {
      return sum + IMAGE_TOKEN_ESTIMATE;
    }
    if (block.type === "tool_call") {
      // args JSON + 输出全文按校准基线计数，另加结构开销常数
      const argsJson =
        block.args === undefined ? "" : JSON.stringify(block.args);
      const output = typeof block.output === "string" ? block.output : "";
      return sum + countTextTokens(argsJson) + countTextTokens(output) + 20;
    }
    return sum;
  }, 0);
}

export interface TruncateHistoryOptions {
  /** 输出 token 与 system/tools 等固定开销的预留 */
  reserveTokens?: number;
  /** 截断时额外留出的余量比例（滞回带），0~1，默认 0.2 */
  headroomRatio?: number;
}

const DEFAULT_HEADROOM_RATIO = 0.2;

/** maxTokens 未配置时的输出预留兜底，输入预算需为其让位 */
export const DEFAULT_RESERVE_OUTPUT_TOKENS = 4096;

/**
 * 输入预算预留：输出 token 上限（未配置按 4096 兜底）+ system 与工具
 * 定义的固定开销——截断预算扣除后才是不挤压输出的历史窗口。
 * B4 批 Task 2 换用校准计数（countTextTokens）
 */
export function estimateReserveTokens(
  maxTokens: number | undefined,
  system: string | undefined,
  toolDefinitions: unknown[],
): number {
  return (
    (maxTokens ?? DEFAULT_RESERVE_OUTPUT_TOKENS) +
    countTextTokens(system ?? "") +
    countTextTokens(JSON.stringify(toolDefinitions ?? []))
  );
}

/**
 * 滞回式窗口截断：未超预算时全量原样返回（前缀逐字节稳定，服务端
 * 前缀缓存持续命中）；超预算后不逐条滑动，而是一次截到预算的
 * (1 - headroom)，之后多轮只追加尾部、不再动头部，避免前缀缓存
 * 每轮失效。至少保留最近一条（keep-at-least-one）
 */
export function truncateHistory<T extends { blocks: string | MessageBlock[] }>(
  messages: T[],
  contextWindow?: number,
  options: TruncateHistoryOptions = {},
): T[] {
  if (!contextWindow || contextWindow <= 0) {
    return messages;
  }
  const budget = Math.max(1, contextWindow - (options.reserveTokens ?? 0));
  const totalCost = messages.reduce(
    (sum, m) => sum + estimateMessageTokens(m.blocks),
    0,
  );
  if (totalCost <= budget) {
    return messages;
  }
  const ratio = Math.min(
    Math.max(options.headroomRatio ?? DEFAULT_HEADROOM_RATIO, 0),
    0.9,
  );
  let remaining = budget * (1 - ratio);
  const kept: T[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const cost = estimateMessageTokens(messages[i].blocks);
    if (cost > remaining && kept.length > 0) {
      break;
    }
    remaining -= cost;
    kept.unshift(messages[i]);
  }
  return kept;
}

/**
 * 发送前请求基线计数（B4 批 Task 2，recordUsageSample 配对面）：与
 * runChatStream 组装同口径——旧轮工具输出瘦身 + 窗口截断后的实际回喂
 * 历史 + system + 工具定义，全部按**原始**基线计数（未乘校准比率——
 * 回灌已校准数会令 EMA 自指收敛到 1，token-count.recordUsageSample
 * 契约的 baseline 侧兑现）。actual 侧 uncached 口径与 emitter 接线由
 * T5 usage 管道补全。
 * 返回面同时携带 keptMessages（瘦身+截断后的实际回喂消息，blocks 已
 * 解析）——装配侧单次 trim+truncate 双消费（baseline 合成 + vision
 * 告警的 image 块扫描），不重复解析
 */
export function requestBaselineTokens(params: {
  system?: string;
  toolDefinitions: unknown[];
  history: HistoryMessage[];
  contextWindow?: number;
  maxTokens?: number;
  /** Anthropic 族缓存豁免（B4 批 Task 4）：与 runChatStream 实际回喂
   *  同口径——豁免在座时 baseline 按全文计（trim 跳过），否则基线与
   *  payload 口径劈叉（EMA 校准比率漂移） */
  skipForCache?: boolean;
}): {
  baseline: number;
  keptMessages: TrimmedHistoryMessage[];
} {
  const keptMessages = truncateHistory(
    trimHistoryToolOutputs(params.history, {
      skipForCache: params.skipForCache,
    }),
    params.contextWindow,
    {
      reserveTokens: estimateReserveTokens(
        params.maxTokens,
        params.system,
        params.toolDefinitions,
      ),
    },
  );
  const baseline =
    countTextTokens(params.system ?? "") +
    countTextTokens(JSON.stringify(params.toolDefinitions)) +
    keptMessages.reduce((sum, m) => sum + estimateMessageTokens(m.blocks), 0);
  return { baseline, keptMessages };
}
