import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import type { MessagePage, MessageRecord } from "../../api/session.api";
import { serializeBlocks } from "../model/blocks";

/**
 * 乐观用户消息（负数临时 id 占位）：发送瞬间插入 ["messages"] 缓存，
 * 流结束（finish/error）的 invalidate 重取拿回服务器真值（正 id）替换。
 * 图片附件不乐观——MessageImage 经 IPC 按相对数据根路径读盘，乐观阶段
 * 的绝对路径无法解析；输入区粘贴预览已覆盖输入期体验，图片随重取出现。
 * skillRefs（skill_ref 批）：与真实落库同构前置 SkillRefBlock（乐观
 * 卡片即时可见）。
 */
export function buildOptimisticUserMessage(
  sessionId: number,
  content: string,
  skillRefs?: string[],
  contentRefs?: Array<{ path: string; content: string }>,
): MessageRecord {
  return {
    id: -Date.now(),
    sessionId,
    role: "user",
    blocks: serializeBlocks([
      ...(skillRefs ?? []).map((name) => ({
        type: "skill_ref" as const,
        name,
      })),
      ...(contentRefs ?? []).map((ref) => ({
        type: "file_ref" as const,
        path: ref.path,
        content: ref.content,
      })),
      ...(content ? [{ type: "text" as const, text: content }] : []),
    ]),
    createdAt: new Date().toISOString(),
  };
}

/**
 * 在途乐观用户消息登记（会话压缩战线清欠批 4，ST7）：模块级、按会话的记号
 * ——本端这次发送的乐观消息已插入、真终态还没到。发送进行中的消息失效
 * （压缩过界 / notice）据此只标脏不重取：用户消息要等发送前自动压缩之后才
 * 落库，重取会把它抹掉。登记收在插入助手里（两个插入点——会话页 send()、
 * 新任务页哨兵直发——自动登记；实际插入了乐观行才登记，见
 * appendOptimisticMessage），endStream 与发送失败时清除；只是记号，不做
 * 内容比对
 */
const pendingOptimisticSessions = new Set<number>();

/** 本会话是否有在途的乐观用户消息 */
export function hasPendingOptimistic(sessionId: number): boolean {
  return pendingOptimisticSessions.has(sessionId);
}

/** 清除登记（真终态收尾 / 发送失败） */
export function clearPendingOptimistic(sessionId: number): void {
  pendingOptimisticSessions.delete(sessionId);
}

/**
 * 清空全部登记（切换主机——清欠批 4 补充修复 CW5）：登记按会话 id 记、
 * 渲染层模块级，会话 id 跨主机可能撞号。切换主机时随流式缓冲一起清掉——
 * 旧主机在途的登记不该让新主机同号会话的压缩过界 / notice 被判成「有在途
 * 乐观消息」而只标脏不重取。旧主机那条流随后收尾时按会话清除，查无即无事
 */
export function clearAllPendingOptimistic(): void {
  pendingOptimisticSessions.clear();
}

/**
 * 追加乐观消息到 ["messages", sessionId] 无限查询缓存末页尾部，并登记在途
 * （ST7）——**只在实际插入时登记**：无缓存（会话页未挂载/未加载、哨兵宿主
 * 换绑前后——两个插入点在发送那一刻常常还没有消息缓存）时跳过插入，也就
 * 不登记：此时没有乐观行可保护，登记反而让发送进行中的压缩过界 /
 * notice 只标脏、不重取（压缩指令行 / 摘要行要到终态才出现）。无缓存时
 * 观察者不存在则乐观不可见，流结束 invalidate 拿回全量真值，行为回退为发送
 * 前现状。插入与否以 setQueryData 的返回值为准（更新函数返回 undefined =
 * 没有写入）
 */
export function appendOptimisticMessage(
  queryClient: QueryClient,
  sessionId: number,
  message: MessageRecord,
): void {
  const inserted = queryClient.setQueryData<InfiniteData<MessagePage>>(
    ["messages", sessionId],
    (existing) => {
      if (!existing?.pages.length) return undefined;
      const pages = existing.pages.map((page, index) =>
        index === existing.pages.length - 1
          ? { ...page, items: [...page.items, message] }
          : page,
      );
      return { ...existing, pages };
    },
  );
  if (inserted) pendingOptimisticSessions.add(sessionId);
}
