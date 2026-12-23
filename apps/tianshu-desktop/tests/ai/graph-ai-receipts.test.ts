// 图 AI 回复的处理记忆（lib/graph-ai-receipts）：记在 queryClient 上、面板
// 重挂载不清空——同一条回复不得被应用第二次、同一回合不得自动重做第二次
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EMPTY_REPLY_MEMO,
  isRetriedTurn,
  markRetriedTurn,
  readReplyMemo,
  readRetriedTurns,
  replyMemoKey,
  retriedTurnsKey,
  writeReplyMemo,
} from "@/domains/ai/orchestration/lib/graph-ai-receipts";
import type { GraphApplyAttempt } from "@/domains/ai/orchestration/lib/graph-ai-apply";

const applied: GraphApplyAttempt = {
  kind: "applied",
  beforeJson: '{"nodes":[],"edges":[]}',
  appliedJson: '{"nodes":[{"id":"a"}],"edges":[]}',
  save: { kind: "saved" },
};

describe("graph-ai-receipts：回复处理记忆", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  it("没记过：读到的是空记忆（没发起过应用、没有结果）", () => {
    expect(readReplyMemo(queryClient, 11)).toEqual(EMPTY_REPLY_MEMO);
    expect(readReplyMemo(queryClient, 11).started).toBe(false);
    expect(readReplyMemo(queryClient, 11).attempt).toBeNull();
  });

  it("写入是合并：先记「已发起」，结果落地后补上，先记的不丢", () => {
    writeReplyMemo(queryClient, 11, { started: true });
    expect(readReplyMemo(queryClient, 11)).toEqual({
      ...EMPTY_REPLY_MEMO,
      started: true,
    });

    writeReplyMemo(queryClient, 11, { attempt: applied });
    expect(readReplyMemo(queryClient, 11)).toEqual({
      ...EMPTY_REPLY_MEMO,
      started: true,
      attempt: applied,
    });
  });

  it("按回复各记各的", () => {
    writeReplyMemo(queryClient, 11, { started: true, attempt: applied });

    expect(readReplyMemo(queryClient, 12).started).toBe(false);
    expect(readReplyMemo(queryClient, 11).attempt).toEqual(applied);
  });

  it("键只按消息 id：新建图首次保存前后（面板拿到的 graphId 变了）读写的是同一份记忆", () => {
    // 消息 id 全局唯一，键里不带 graphId——带了的话 graphId 从 0 换成新 id
    // 后读到的是空的，重挂载会把同一条回复再应用一次
    expect(replyMemoKey(11)).toEqual(["graph-ai-reply", 11]);
  });
});

describe("graph-ai-receipts：回合的重做记忆", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  it("没记过的回合不算重做过", () => {
    expect(isRetriedTurn(queryClient, 77)).toBe(false);
  });

  it("记过就算，重复记不重复存", () => {
    markRetriedTurn(queryClient, 77);
    markRetriedTurn(queryClient, 77);

    expect(isRetriedTurn(queryClient, 77)).toBe(true);
    markRetriedTurn(queryClient, 78);
    expect(isRetriedTurn(queryClient, 78)).toBe(true);
    expect(queryClient.getQueryData(retriedTurnsKey())).toEqual([77, 78]);
  });

  it("读回全部重做过的回合（没记过是空清单）", () => {
    expect(readRetriedTurns(queryClient)).toEqual([]);
    markRetriedTurn(queryClient, 77);
    markRetriedTurn(queryClient, 78);
    expect(readRetriedTurns(queryClient)).toEqual([77, 78]);
  });
  it("按回合各记各的", () => {
    markRetriedTurn(queryClient, 77);

    expect(isRetriedTurn(queryClient, 79)).toBe(false);
  });
});
