/**
 * 输出截断的标记读取与提示方案（输出长度上限设计 §5.4）：标记记在内容块上
 * （随消息落库）；提示的文案与链接去向在显示时按模型 / 助手当前的设置判断
 */
import {
  parseBlocks,
  type MessageBlock,
  type TextBlock,
  type ThinkingBlock,
  type ToolCallBlock,
} from "../model/blocks";

/** 被截断的那一块内容：outputLimit = 当时生效的上限（模型没设上限时缺席） */
export interface TruncatedMark {
  outputLimit?: number;
}

/** 带截断标记的内容块（文本 / 思考 / 工具调用）——类型守卫，认出来即已收窄 */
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

/** 消息的块里第一块带 truncated 的文本 / 思考 / 工具调用块；没有就 undefined */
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

/** 同上，入参是消息的 blocks JSON 字符串（解析失败按没有标记） */
export function truncatedMarkOfJson(
  blocksJson: string,
): TruncatedMark | undefined {
  return truncatedMarkOf(parseBlocks(blocksJson));
}

export interface TruncatedNoticeInput {
  /** 当前是远程主机（消息里的模型编号是远端的，不能跳本机设置） */
  remote: boolean;
  /** 消息带了助手、但助手清单还没回包——生效的上限是谁的还不知道，先只出
   *  文字（免得链接闪现又消失） */
  assistantPending?: boolean;
  outputLimit: number | undefined;
  modelMaxTokens: number | undefined;
  assistantMaxTokens: number | undefined;
}

export interface TruncatedNoticePlan {
  /** limited = 当时生效的上限有值；unlimited = 当时没设上限 */
  text: "limited" | "unlimited";
  /** adjust = 上限对得上模型设置；setup = 当时没设上限、助手也没设；
   *  none = 只出文字（助手设了上限时恒为 none） */
  link: "adjust" | "setup" | "none";
  /** 上限对得上助手设置（文案补一句来源） */
  fromAssistant: boolean;
}

/** 提示方案（设计 §5.4「链接去哪，在显示时判断」）：参数按 [model, assistant,
 *  overrides] 逐字段合并、后一层盖前一层——助手设了上限时生效的就是助手的，
 *  改模型设置不生效，所以助手层优先于模型层，模型链接只在助手没设上限时出 */
export function planTruncatedNotice(
  input: TruncatedNoticeInput,
): TruncatedNoticePlan {
  const { remote, assistantPending, outputLimit } = input;
  const { assistantMaxTokens: assistantMax, modelMaxTokens } = input;
  const text = outputLimit === undefined ? "unlimited" : "limited";
  if (remote || assistantPending) {
    return { text, link: "none", fromAssistant: false };
  }
  if (outputLimit === undefined) {
    const link = assistantMax === undefined ? "setup" : "none";
    return { text, link, fromAssistant: false };
  }
  if (assistantMax !== undefined) {
    return { text, link: "none", fromAssistant: assistantMax === outputLimit };
  }
  const link = modelMaxTokens === outputLimit ? "adjust" : "none";
  return { text, link, fromAssistant: false };
}

/** 提示上的链接：方案给了链接、且消息记了模型才有（没记模型只出文字）——
 *  种类与模型编号一起返回，类型一起收窄 */
export function truncatedNoticeLink(
  plan: TruncatedNoticePlan,
  modelId: number | undefined,
): { kind: "adjust" | "setup"; modelId: number } | null {
  if (plan.link === "none" || modelId === undefined) {
    return null;
  }
  return { kind: plan.link, modelId };
}
