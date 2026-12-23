/**
 * ["messages", sessionId] 无限查询缓存的读写助手（InfiniteData<MessagePage>
 * 分页形状）。页序：首页是最新一页，往后是更早的页（MessageList「滚到顶
 * 向上翻页」）——直接摊平各页得到的不是时间顺序，跨页定位须先倒页序。
 * - readCachedMessages：时间升序的消息列表（末尾是最新一条）；无缓存空数组
 * - truncateCachedMessages：截掉目标消息及其后全部（与后端
 *   truncateAfterAndStream / editAndResend 删尾同口径）——目标所在的页
 *   按给定的页内截法处理（缺省去掉目标；编辑重发换成「保留目标、改写
 *   文本」），比它新的页清空；目标不在缓存 / 无缓存时原样返回
 */
import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import type { MessagePage, MessageRecord } from "../../api/session.api";
import { truncateMessagesForRegenerate } from "./truncate-messages-for-edit";

/** 页内截法：对目标消息所在的页，怎么处理目标及其后的消息 */
type PageTruncator = (
  messages: MessageRecord[],
  messageId: number,
) => MessageRecord[];

export function readCachedMessages(
  queryClient: QueryClient,
  sessionId: number,
): MessageRecord[] {
  const data = queryClient.getQueryData<InfiniteData<MessagePage>>([
    "messages",
    sessionId,
  ]);
  return [...(data?.pages ?? [])].reverse().flatMap((page) => page.items);
}

export function truncateCachedMessages(
  data: InfiniteData<MessagePage> | undefined,
  messageId: number,
  truncatePage: PageTruncator = truncateMessagesForRegenerate,
): InfiniteData<MessagePage> | undefined {
  if (!data) return data;
  const oldestFirst = [...data.pages].reverse();
  const targetPage = oldestFirst.findIndex((page) =>
    page.items.some((message) => message.id === messageId),
  );
  if (targetPage === -1) return data;
  const truncated = oldestFirst.map((page, index) => {
    if (index < targetPage) return page;
    if (index > targetPage) return { ...page, items: [] };
    return {
      ...page,
      items: truncatePage(page.items, messageId),
    };
  });
  return { ...data, pages: truncated.reverse() };
}
