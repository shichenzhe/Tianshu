/**
 * 输出截断的标记读取（对齐桌面 chat/lib/truncated-notice.ts 同名函数）：
 * 标记记在内容块上（core run-chat-stream markTruncated 随消息落库）——
 * text/thinking/tool_call 三类块带 truncated === true 即命中，outputLimit
 * 为当时生效的上限（模型没设上限时缺席）。纯函数、不碰 React。
 */
import type {
  MessageBlock,
  TextBlock,
  ThinkingBlock,
  ToolCallBlock,
} from "./blocks";

/** 被截断内容的数据面：outputLimit = 当时生效的上限（没设上限时缺席） */
export interface TruncatedMark {
  outputLimit?: number;
}

/** 带截断标记的内容块——类型守卫，认出来即已收窄 */
function isMarked(
  block: MessageBlock,
): block is TextBlock | ThinkingBlock | ToolCallBlock {
  return (
    (block.type === "text" ||
      block.type === "thinking" ||
      block.type === "tool_call") &&
    block.truncated === true
  );
}

/** 消息块里第一个带截断标记的内容块 → 提示数据；没有则 undefined */
export function truncatedMarkOf(
  blocks: MessageBlock[],
): TruncatedMark | undefined {
  const marked = blocks.find(isMarked);
  if (!marked) {
    return undefined;
  }
  return {
    ...(marked.outputLimit !== undefined
      ? { outputLimit: marked.outputLimit }
      : {}),
  };
}
