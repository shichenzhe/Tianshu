/**
 * 消息 blocks（对齐 UIMessage 形态）——mobile 薄壳（2026-12-02 收敛）：
 * 块类型自 @tianshu/protocol，实现（parseBlocks/serializeBlocks）自
 * @tianshu/core 纯解析模块深路径（dist/blocks——零 LangChain、零 node:
 * 内建，core-import-guard 守卫递归校验依赖闭包）；此前为本地手抄副本，
 * 8 种块形状校验须与 core/desktop 两处人工同步，已收敛单源。
 * tool_call 块由 P1 agent loop 写入；状态词表与 ChatStreamChunk 的
 * tool-update.state 一致（六值），落库块恒为终态（done / denied / error）。
 */
export type {
  ImageBlock,
  MemberReportBlock,
  MessageBlock,
  FileRefBlock,
  SkillRefBlock,
  TextBlock,
  ThinkingBlock,
  ToolCallBlock,
  UsageBlock,
} from "@tianshu/protocol";

export {
  parseBlocks,
  serializeBlocks,
} from "@tianshu/core/dist/blocks";
