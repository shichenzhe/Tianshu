/**
 * 压缩指令（会话压缩加固批 2）：/compact 落库的指令原文，以及历史里识别
 * 指令行的判定。两处消费——压缩前置段把指令行剔出压缩计划的输入
 * （chat-runner.service），模型历史读取把保留窗口里的旧指令行剔出回喂
 * （chat-context-assembly，批 1 之前失败的压缩会把指令行留在历史里）——
 * 指令原文与判定在这个小模块里单份，两处都从这里取。无头端没有自动
 * 压缩，只有手动一种原文
 */
import type { MessageBlock } from '@tianshu/protocol';

/** /compact 摘要指令:让模型基于全量历史输出可独立携带的上下文摘要 */
export const COMPACT_DIRECTIVE =
  '请把以上对话压缩为一份简洁的上下文摘要,供后续对话直接引用:保留关键事实、已做的决定、未决事项、重要的文件路径/引用与代码要点,关键事项的发生日期与路径保留原样(供 search_history 检索回捞),舍弃寒暄与过程细节。直接输出摘要正文,不要任何前言。';

/** 压缩指令原文判定（只认手动——无头端没有自动压缩） */
export const isCompactDirective = (content: string): boolean =>
  content === COMPACT_DIRECTIVE;

/** 历史里的压缩指令行（落库形态）：user 行、恰一个 text 块、文本是指令原文 */
export const isCompactDirectiveRow = (row: {
  role: string;
  blocks: MessageBlock[];
}): boolean => {
  const [block] = row.blocks;
  return (
    row.role === 'user' &&
    row.blocks.length === 1 &&
    block.type === 'text' &&
    isCompactDirective(block.text)
  );
};
