/**
 * 消息 blocks（对齐 UIMessage 形态）——纯解析/序列化，零 LangChain 依赖：
 * 块类型（TextBlock/ThinkingBlock/UsageBlock/ToolCallBlock/ImageBlock/
 * MessageBlock）在 @tianshu/protocol；本模块与 blocks-to-messages.ts（历史
 * 回喂 LangChain 转换）于 2026-12-02 拆分——渲染层（desktop src-react）与
 * mobile 经薄壳消费本模块，勿在此引入 @langchain/* 或 node: 内建（RN
 * bundle/渲染进程零负担，mobile core-import-guard 守卫递归查依赖闭包）；
 * tool_call 块由 P1 agent loop 写入；状态词表与 ChatStreamChunk 的
 * tool-update.state 一致（六值），落库块恒为终态（done / denied / error）。
 */
import type { MessageBlock } from "@tianshu/protocol";

/**
 * blocks 序列化为 message.blocks 列文本
 */
export function serializeBlocks(blocks: MessageBlock[]): string {
  return JSON.stringify(blocks);
}

/**
 * 按 type 校验块形状，缺必备字段的畸形块丢弃（历史数据容错）
 */
function isValidBlock(block: unknown): block is MessageBlock {
  if (typeof block !== "object" || block === null) {
    return false;
  }
  const b = block as Record<string, unknown>;
  switch (b.type) {
    case "text":
    case "thinking":
      return typeof b.text === "string";
    case "usage":
      return typeof b.input === "number" && typeof b.output === "number";
    case "tool_call":
      return typeof b.toolCallId === "string" && typeof b.toolName === "string";
    case "image":
      return typeof b.imagePath === "string" && typeof b.mime === "string";
    case "skill_ref":
      return typeof b.name === "string";
    case "file_ref":
      return typeof b.path === "string" && typeof b.content === "string";
    case "memberReport":
      return (
        typeof b.memberName === "string" &&
        typeof b.task === "string" &&
        typeof b.content === "string" &&
        typeof b.round === "number" &&
        // A2 批 Task 2 运行态字段（可选）：在场才校验形状，老块零影响
        (b.state === undefined ||
          b.state === "running" ||
          b.state === "done" ||
          b.state === "error") &&
        (b.steps === undefined ||
          (Array.isArray(b.steps) &&
            b.steps.every((step) => typeof step === "string")))
      );
    default:
      return false;
  }
}

/**
 * 解析 message.blocks；畸形输入返回空数组（历史数据容错）
 */
export function parseBlocks(json: string): MessageBlock[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isValidBlock);
  } catch {
    return [];
  }
}
