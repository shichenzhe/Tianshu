/**
 * 压缩指令（会话压缩加固批 2）：/compact 落库的指令原文，以及历史里识别
 * 指令行的判定。两处消费——压缩前置段把指令行剔出压缩计划的输入
 * （chat-runner.service），模型历史读取把保留窗口里的旧指令行剔出回喂
 * （chat-context-assembly，批 1 之前失败的压缩会把指令行留在历史里）——
 * 指令原文与判定在这个小模块里单份，两处都从这里取。无头端不移植自动
 * 压缩策略，但首步溢出的恢复（CH15）会走一次自动触发的压缩轮：手动与
 * 自动两种原文都认
 */
import type { MessageBlock } from '@tianshu/protocol';

/** /compact 摘要指令:让模型基于全量历史输出可独立携带的上下文摘要 */
export const COMPACT_DIRECTIVE =
  '请把以上对话压缩为一份简洁的上下文摘要,供后续对话直接引用:保留关键事实、已做的决定、未决事项、重要的文件路径/引用与代码要点,关键事项的发生日期与路径保留原样(供 search_history 检索回捞),舍弃寒暄与过程细节。直接输出摘要正文,不要任何前言。';

/**
 * 自动压缩指令（CH15）：COMPACT_DIRECTIVE 加「[自动压缩]」前缀落库——首步
 * 溢出的恢复自动触发时用户并未输入指令，前缀标明该轮来源（与桌面逐字节
 * 相同；中文常量风格同 COMPACT_DIRECTIVE，模型可见前缀无害）
 */
export const AUTO_COMPACT_DIRECTIVE = `[自动压缩] ${COMPACT_DIRECTIVE}`;

/** 压缩指令原文判定（手动与自动两种） */
export const isCompactDirective = (content: string): boolean =>
  content === COMPACT_DIRECTIVE || content === AUTO_COMPACT_DIRECTIVE;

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
