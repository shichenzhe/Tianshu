// src-react/domains/ai/orchestration/lib/graph-ai-receipts.ts
/**
 * 图 AI 回复的处理记忆：记在 queryClient 上的一次性标记（不对应任何请求）。
 *
 * 为什么不放在卡片自己的 state 里：卡片按实例守卫「单次应用 / 单次自动
 * 重做」，而面板会重挂载（画布 ↔ JSON 模式切换、离开编辑器很快又回来），
 * 实例状态随之清零；「本轮新生成才应用」判的是消息时间（相对编辑器视图挂载的
 * 时刻），重挂载
 * 落在这扇窗里时同一条回复会被再应用一次——更新类变更单只是多存一遍，
 * 新增 / 删除类会被拒（对象已存在 / 已不在）而触发一次没人要的自动重做，
 * 撤销过的改动也会自己回来。所以把每条回复的处理进度记到 queryClient：
 * 重挂载后据此续上，不再应用、不再自动重做。
 *
 * 条目跟着 queryClient 走，登出 / 换号的 clear() 一并清掉。不设回收期：
 * 面板在 JSON 模式下整体卸载，卸载期间条目没人订阅——查询缓存对没人
 * 订阅的条目缺省闲置 5 分钟就回收，回收掉的话切回画布后回复相对编辑器
 * 视图的挂载时刻仍算「本轮新生成」，同一条回复会被再应用一次。所以两份
 * 记账的条目都由订阅者建出来并带 gcTime: Infinity（见 GraphAiPanel）。
 */
import type { QueryClient } from "@tanstack/react-query";
import type { GraphApplyAttempt } from "./graph-ai-apply";
import type { GraphApplyResult } from "./graph-ai-ops";

/** 自动重做没发起成时卡片上的说明；failed = 通道报错没发出去（错误
 *  toast 已由发起处弹过，卡片上不再加说明） */
export type RetryNote = "exhausted" | "busy" | "unavailable" | "failed";

/** 一条回复的处理进度 */
export interface GraphAiReplyMemo {
  /** 已经发起过应用判定（结果未落地时 attempt 为 null） */
  started: boolean;
  attempt: GraphApplyAttempt | null;
  /** 撤销的结果（撤销过才有） */
  undone: GraphApplyResult | null;
  retryNote: RetryNote | null;
  /** 这一回合已经自动重做过 */
  autoTried: boolean;
  /** 「没能应用」的 toast 弹过了（重挂载不重复弹） */
  notified: boolean;
  /** 这条回复的整图替换判过「要确认」：之后画布怎么变都不放宽（判过一次
   *  就记下，卡片重挂载不按当时的画布重判） */
  confirmRequired?: boolean;
}

export const EMPTY_REPLY_MEMO: GraphAiReplyMemo = Object.freeze({
  started: false,
  attempt: null,
  undone: null,
  retryNote: null,
  autoTried: false,
  notified: false,
});

// —— 键不带 graphId：消息 id 与回合键（user 消息 id）本就全局唯一；带上
// 的话，新建图首次保存后 graphId 从 0 变成新 id（编辑器视图实例不重挂，
// 回复相对它仍算本轮新生成），键跟着变、记忆断档，重挂载会把同一条回复
// 再应用一次 ——

/** 一条回复的处理记忆在查询缓存里的键（插槽按它订阅） */
export const replyMemoKey = (messageId: number) =>
  ["graph-ai-reply", messageId] as const;

/** 重做过的回合（键 = 该轮 user 消息 id）在查询缓存里的键 */
export const retriedTurnsKey = () => ["graph-ai-retried"] as const;

/** 重做过的回合清单（没记过 = 空） */
export function readRetriedTurns(queryClient: QueryClient): number[] {
  return queryClient.getQueryData<number[]>(retriedTurnsKey()) ?? [];
}

/** 读这条回复的处理记忆（没记过 = 空记忆） */
export function readReplyMemo(
  queryClient: QueryClient,
  messageId: number,
): GraphAiReplyMemo {
  return (
    queryClient.getQueryData<GraphAiReplyMemo>(replyMemoKey(messageId)) ??
    EMPTY_REPLY_MEMO
  );
}

/** 合并写入：只带变化的字段，先记的不丢 */
export function writeReplyMemo(
  queryClient: QueryClient,
  messageId: number,
  patch: Partial<GraphAiReplyMemo>,
): void {
  queryClient.setQueryData<GraphAiReplyMemo>(replyMemoKey(messageId), {
    ...readReplyMemo(queryClient, messageId),
    ...patch,
  });
}

/** 这一回合是否已经（自动）重做过 */
export function isRetriedTurn(
  queryClient: QueryClient,
  turnKey: number,
): boolean {
  const retried = queryClient.getQueryData<number[]>(retriedTurnsKey());
  return retried?.includes(turnKey) ?? false;
}

/** 记下这一回合重做过（重复记不重复存） */
export function markRetriedTurn(
  queryClient: QueryClient,
  turnKey: number,
): void {
  if (isRetriedTurn(queryClient, turnKey)) return;
  const retried = queryClient.getQueryData<number[]>(retriedTurnsKey());
  queryClient.setQueryData<number[]>(retriedTurnsKey(), [
    ...(retried ?? []),
    turnKey,
  ]);
}
