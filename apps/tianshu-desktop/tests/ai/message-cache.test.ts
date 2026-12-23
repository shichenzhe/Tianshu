/**
 * ["messages", sessionId] 无限查询缓存读写助手测试（页序：首页是最新一页，
 * 往后是更早的页——MessageList「滚到顶向上翻页」）：
 * - readCachedMessages：倒页序摊平成时间升序的消息列表；无缓存返回空数组
 * - truncateCachedMessages：从缓存截掉目标消息及其后全部（与后端
 *   truncateAfterAndStream 删尾对齐）——目标所在的页截尾，比它新的页清空；
 *   目标不在缓存原样返回；不改动入参
 */
import { describe, expect, it } from "vitest";
import { QueryClient, type InfiniteData } from "@tanstack/react-query";

import type {
  MessagePage,
  MessageRecord,
} from "../../src-react/domains/ai/api/session.api";
import {
  readCachedMessages,
  truncateCachedMessages,
} from "../../src-react/domains/ai/chat/lib/message-cache";
import { truncateMessagesForEdit } from "../../src-react/domains/ai/chat/lib/truncate-messages-for-edit";

function message(id: number, role: MessageRecord["role"]): MessageRecord {
  return {
    id,
    sessionId: 1,
    role,
    blocks: JSON.stringify([{ type: "text", text: `消息 ${id}` }]),
    createdAt: `2026-09-08T10:0${id}:00.000Z`,
  };
}

/** 两页缓存：首页（最新）两条，次页（更早）两条 */
function twoPages(): InfiniteData<MessagePage> {
  return {
    pages: [
      {
        items: [message(3, "user"), message(4, "assistant")],
        hasMore: true,
        nextBeforeId: 3,
      },
      {
        items: [message(1, "user"), message(2, "assistant")],
        hasMore: false,
        nextBeforeId: null,
      },
    ],
    pageParams: [undefined, 3],
  };
}

const idsOf = (data: InfiniteData<MessagePage> | undefined): number[][] =>
  (data?.pages ?? []).map((page) => page.items.map((m) => m.id));

describe("readCachedMessages", () => {
  it("倒页序摊平成时间升序的消息列表（末尾是最新一条）", () => {
    const client = new QueryClient();
    client.setQueryData(["messages", 1], twoPages());
    expect(readCachedMessages(client, 1).map((m) => m.id)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it("无缓存返回空数组", () => {
    expect(readCachedMessages(new QueryClient(), 404)).toEqual([]);
  });
});

describe("truncateCachedMessages", () => {
  it("目标是最新一条：只去掉它，更早的页原样", () => {
    const result = truncateCachedMessages(twoPages(), 4);
    expect(idsOf(result)).toEqual([[3], [1, 2]]);
  });

  it("目标在最新页中部：该页截尾，更早的页原样", () => {
    const result = truncateCachedMessages(twoPages(), 3);
    expect(idsOf(result)).toEqual([[], [1, 2]]);
  });

  it("目标在更早的页：该页截尾，比它新的页全部清空", () => {
    const result = truncateCachedMessages(twoPages(), 2);
    expect(idsOf(result)).toEqual([[], [1]]);
  });

  it("目标不在缓存：同一引用原样返回", () => {
    const original = twoPages();
    expect(truncateCachedMessages(original, 99)).toBe(original);
  });

  it("无缓存返回 undefined；不改动入参", () => {
    expect(truncateCachedMessages(undefined, 4)).toBeUndefined();
    const original = twoPages();
    truncateCachedMessages(original, 4);
    expect(idsOf(original)).toEqual([
      [3, 4],
      [1, 2],
    ]);
  });
});

describe("truncateCachedMessages 的页内截法可换（编辑重发：目标保留、改写文本）", () => {
  const editFrom = (items: MessageRecord[], messageId: number) =>
    truncateMessagesForEdit(items, messageId, "改过的提问");
  const textsOf = (data: InfiniteData<MessagePage> | undefined): string[] =>
    (data?.pages ?? []).flatMap((page) =>
      page.items.map((m) => JSON.parse(m.blocks)[0].text as string),
    );

  it("目标在更早的页：该页改写并截尾，比它新的页全部清空", () => {
    const result = truncateCachedMessages(twoPages(), 1, editFrom);
    expect(idsOf(result)).toEqual([[], [1]]);
    expect(textsOf(result)).toEqual(["改过的提问"]);
  });

  it("目标在最新页：只动这一页，更早的页原样", () => {
    const result = truncateCachedMessages(twoPages(), 3, editFrom);
    expect(idsOf(result)).toEqual([[3], [1, 2]]);
    expect(textsOf(result)).toEqual(["改过的提问", "消息 1", "消息 2"]);
  });
});
