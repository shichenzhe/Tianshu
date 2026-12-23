// src-react/domains/ai/orchestration/hooks/use-graph-ai-retry.ts
/**
 * 图 AI 面板「让模型重做一轮」：回复没能应用（输出被截断 / JSON 不是变更单 /
 * 没过校验 / 应用报错）时，带上「为什么没应用、要怎么重做」的提示走
 * 「重新生成」——主进程截掉这条回复，把提示追加进被重做那一轮的回喂副本
 * （末条 user 消息尾部，不落库、界面不显示）。
 * requestContext 须是「每轮请求级上下文 + 提示」的全文：重做从库里的消息
 * 重建上下文，而每轮注入的编排指令与图快照不落库——只传提示的话，模型
 * 那一轮里既没有规则也没有图可改（拼装归面板，见 GraphAiPanel）。
 * - 只有会话最后一条回复能重做：重新生成会删掉它及其后全部消息
 * - 每回合至多自动重做一次。回合键 = 该轮 user 消息的 id——重做后回复的
 *   id 会变、回合键不变；手动重做不受这条限制
 * - AI 正在回复、或当前是远程主机（提示到不了被控端，重做只会原样再错
 *   一次）时不发起
 * - 通道报错：结束流式态 + 缓存失效重取（没应用的回复回到列表，卡片重新
 *   出现）+ toast；这一回合照记为重做过（不让卡片重挂载后再自动发起）
 * 流式态的收尾（finish）归 ChatPane 的流订阅，本 hook 成功路径不碰。
 */
import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { toast } from "sonner";

import type { MessagePage, MessageRecord } from "@/domains/ai/api/session.api";
import ChatApi from "@/domains/ai/api/chat.api";
import { activeHost } from "@/domains/ai/host-routing/host.store";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  readCachedMessages,
  truncateCachedMessages,
} from "@/domains/ai/chat/lib/message-cache";
import { useChatStore } from "@/domains/ai/chat/store/chat.store";
import { locateRetryTarget } from "../lib/graph-ai-retry";
import { markRetriedTurn, readRetriedTurns } from "../lib/graph-ai-receipts";

/** started = 重做已发起（轮次在飞，之后由新回复的回执卡片接手） */
export type GraphRetryOutcome =
  "started" | "limit" | "busy" | "stale" | "unavailable" | "failed";

/** 发起前的闸门：不满足条件返回原因，可以发起返回回合键 */
function admitRetry(
  sessionId: number,
  queryClient: ReturnType<typeof useQueryClient>,
  message: MessageRecord,
  manual: boolean,
  retriedTurns: ReadonlySet<number>,
): number | GraphRetryOutcome {
  if (activeHost().kind !== "local") return "unavailable";
  const target = locateRetryTarget(
    readCachedMessages(queryClient, sessionId),
    message.id,
  );
  if (!target.ok) return "stale";
  if (useChatStore.getState().isStreaming[sessionId]) return "busy";
  if (!manual && retriedTurns.has(target.turnKey)) return "limit";
  return target.turnKey;
}

export function useGraphAiRetry(sessionId: number): {
  retryTurn: (
    message: MessageRecord,
    requestContext: string,
    opts?: { manual?: boolean },
  ) => Promise<GraphRetryOutcome>;
  /** 已重做过的回合（键 = 该轮 user 消息 id）——回执卡片据此说明并停止自动重做 */
  retriedTurns: ReadonlySet<number>;
  /** 重做的这一轮是否还在生成 */
  retrying: boolean;
} {
  const queryClient = useQueryClient();
  const retriedRef = useRef(new Set<number>());
  // 初值取面板之外的记账：面板在 JSON 模式下卸载时上一轮重做可能还在飞
  const [retriedTurns, setRetriedTurns] = useState<ReadonlySet<number>>(
    () => new Set(readRetriedTurns(queryClient)),
  );
  const [retrying, setRetrying] = useState(false);

  const retryTurn = useCallback(
    async (
      message: MessageRecord,
      requestContext: string,
      opts: { manual?: boolean } = {},
    ): Promise<GraphRetryOutcome> => {
      const turnKey = admitRetry(
        sessionId,
        queryClient,
        message,
        Boolean(opts.manual),
        retriedRef.current,
      );
      if (typeof turnKey !== "number") return turnKey;
      // 先记账再发起：发起后这条回复从缓存消失、卡片卸载，重挂载时靠它
      // 不再自动发起。记到面板之外也是现在记——chat:regenerate 整轮结束才
      // 返回，等它返回再记的话，在飞期间面板重挂载（画布 ⇄ JSON）会让同一
      // 回合被第二次自动重做
      retriedRef.current.add(turnKey);
      markRetriedTurn(queryClient, turnKey);
      setRetriedTurns(new Set(retriedRef.current));
      queryClient.setQueryData<InfiniteData<MessagePage>>(
        ["messages", sessionId],
        (old) => truncateCachedMessages(old, message.id),
      );
      useChatStore.getState().startStream(sessionId);
      setRetrying(true);
      try {
        await ChatApi.regenerate(sessionId, message.id, requestContext);
        return "started";
      } catch (e) {
        useChatStore.getState().finishStream(sessionId);
        void queryClient.invalidateQueries({
          queryKey: ["messages", sessionId],
        });
        toast.error(mapIpcError(e));
        return "failed";
      } finally {
        setRetrying(false);
      }
    },
    [sessionId, queryClient],
  );

  return { retryTurn, retriedTurns, retrying };
}
