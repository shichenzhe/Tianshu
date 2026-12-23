/**
 * 图 AI 的回合定位（纯函数）：一条 assistant 回复属于哪个回合、那个回合
 * 问了什么，以及它能不能让模型重做。重做走「重新生成」——会删掉这条回复
 * 及其后全部消息，所以只有会话里最后一条回复可以重做；回合键取它之前
 * 最后一条 user 消息的 id（重做后回复的 id 会变，回合键不变——「每回合至
 * 多自动重做一次」按它计数）
 */
import type { MessageRecord } from "@/domains/ai/api/session.api";
import { extractTextOfMessage } from "./graph-ai-context";

export type RetryTarget =
  { ok: true; turnKey: number } | { ok: false; reason: "missing" | "stale" };

/** index 之前（不含）最近的一条 user 消息——该回合的提问 */
function askingMessageBefore(
  messages: MessageRecord[],
  index: number,
): MessageRecord | undefined {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (messages[i].role === "user") return messages[i];
  }
  return undefined;
}

/** messages 须为时间升序（readCachedMessages 的口径） */
export function locateRetryTarget(
  messages: MessageRecord[],
  assistantMessageId: number,
): RetryTarget {
  const index = messages.findIndex(
    (message) => message.id === assistantMessageId,
  );
  if (index === -1) return { ok: false, reason: "missing" };
  if (index !== messages.length - 1) {
    return { ok: false, reason: "stale" };
  }
  const asking = askingMessageBefore(messages, index);
  return asking
    ? { ok: true, turnKey: asking.id }
    : { ok: false, reason: "missing" };
}

/** 这条回复所属回合的提问原文（只拼 text 块）；回复不在列表里、或它
 *  之前没有 user 消息时返回 null */
export function turnPromptOf(
  messages: MessageRecord[],
  assistantMessageId: number,
): string | null {
  const index = messages.findIndex(
    (message) => message.id === assistantMessageId,
  );
  const asking =
    index === -1 ? undefined : askingMessageBefore(messages, index);
  return asking ? extractTextOfMessage(asking.blocks) : null;
}

/** 这一回合的提问与某条只读指令一字不差（首尾空白不算）。面板内置的
 *  「解释当前图」「优化建议」这类回合本来就不该有改动——回复里纵然带着
 *  合规的变更单也不应用（问答里举例用的变更单会被直接应用并保存） */
export function isReadOnlyTurn(
  messages: MessageRecord[],
  assistantMessageId: number,
  readOnlyPrompts: readonly string[],
): boolean {
  const prompt = turnPromptOf(messages, assistantMessageId)?.trim();
  return Boolean(prompt) && readOnlyPrompts.includes(prompt as string);
}
