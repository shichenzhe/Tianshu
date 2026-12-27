/**
 * 输出截断的标记读取与提示方案（输出长度上限设计 §5.4）：标记记在内容块上
 * （随消息落库）；提示的文案与链接去向在显示时按模型 / 助手当前的设置判断
 */
import { parseBlocks, type MessageBlock } from "../model/blocks";

/** 被截断的那一块内容：outputLimit = 当时生效的上限（模型没设上限时缺席） */
export interface TruncatedMark {
  outputLimit?: number;
}

function isMarked(block: MessageBlock): boolean {
  return (
    (block.type === "text" || block.type === "thinking") &&
    block.truncated === true
  );
}

/** 消息的块里第一块带 truncated 的文本 / 思考块；没有就 undefined */
export function truncatedMarkOf(
  blocks: MessageBlock[],
): TruncatedMark | undefined {
  const marked = blocks.find(isMarked);
  if (!marked || (marked.type !== "text" && marked.type !== "thinking")) {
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
  outputLimit: number | undefined;
  modelMaxTokens: number | undefined;
  assistantMaxTokens: number | undefined;
}

export interface TruncatedNoticePlan {
  /** limited = 当时生效的上限有值；unlimited = 当时没设上限 */
  text: "limited" | "unlimited";
  /** adjust = 上限对得上模型设置；setup = 当时没设上限；none = 只出文字 */
  link: "adjust" | "setup" | "none";
  /** 上限对得上助手设置（文案补一句来源） */
  fromAssistant: boolean;
}

/** 提示方案（设计 §5.4「链接去哪，在显示时判断」）：模型优先于助手 */
export function planTruncatedNotice(
  input: TruncatedNoticeInput,
): TruncatedNoticePlan {
  const { remote, outputLimit } = input;
  if (outputLimit === undefined) {
    return {
      text: "unlimited",
      link: remote ? "none" : "setup",
      fromAssistant: false,
    };
  }
  if (!remote && input.modelMaxTokens === outputLimit) {
    return { text: "limited", link: "adjust", fromAssistant: false };
  }
  return {
    text: "limited",
    link: "none",
    fromAssistant: !remote && input.assistantMaxTokens === outputLimit,
  };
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
