/**
 * Anthropic prompt caching 断点装配（B4 批 Task 4，spec 设计决定 2）：
 * system 尾块断点（覆盖 tools+system——Anthropic 前缀序 tools→system→
 * messages，尾块标记即缓存全部前缀；@langchain/anthropic 1.5.12 的工具级
 * cache_control 经 bindTools 转换剥除、additional_kwargs 形态不透传，
 * content-block 逐字透传为唯一可用形态，实现期 probe 实证并记入
 * task-4-report）+ conversation 最后 user turn 断点。
 *
 * 前提（B4 批 Task 3）：system 字节恒定（requestContext 已后移消息尾部），
 * 断点前缀跨轮稳定。严格 provider.type 门控（builder check 七问裁定 1）：
 * 仅 anthropic 族注标记——引擎侧二次门控 isAnthropicFamily（_llmType 探针
 * 口径，免 import @langchain/anthropic 保 core peer 面不扩）防误传
 * cacheControl 的调用方把标记漏进非 anthropic 族请求体。
 *
 * 断点预算 4：本批显式 2（system 尾块 + conversation 最后 user turn），
 * 预留 2。TTL 5min ephemeral 默认（agent 循环 <5min 间隔严格更省）。
 * 纯装配（不改写任何文本字节——T3 system 恒定与 trim 豁免两前提的兜底）。
 */
import {
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

/** cacheControl 族标记（ChatStreamOptions.cacheControl 值域，严格门控入参） */
export interface AnthropicCacheControl {
  kind: "anthropic";
}

/** 含 cache_control 扩展列的文本块（@langchain/core MessageContentText
 * 超集——透传字段在 core 类型面无登记，本模块单源；运行时逐字透传进
 * Anthropic API payload） */
export interface CacheControlTextBlock {
  type: "text";
  text: string;
  cache_control: { type: "ephemeral" };
}

/** ephemeral 断点标记（5min TTL 默认） */
const EPHEMERAL: { type: "ephemeral" } = { type: "ephemeral" };

/**
 * system 尾块断点：单文本块承载全量 system 文本并标 ephemeral——单块即
 * 尾块（T3 后 system 字节恒定，无需拆稳定段），标记覆盖 tools+system
 * 前缀。文本逐字节保真（只包装不改写）。
 */
export function anthropicSystemBreakpoint(system: string): SystemMessage {
  const block: CacheControlTextBlock = {
    type: "text",
    text: system,
    cache_control: { ...EPHEMERAL },
  };
  return new SystemMessage({
    content: [block] as unknown as SystemMessage["content"],
  });
}

/**
 * conversation 最后 user turn 断点：末条 HumanMessage content 块化并标
 * ephemeral。字符串 content → 单文本块；块数组 → 最后**文本**块被标
 * （image_url part 的透传字段经 anthropic 转换层不保真，纯图片 turn 不标
 * 防误标）。非目标消息保留原引用（新数组仅替换目标消息），无可标目标
 * （无 user/纯图片）原数组原样返回。
 */
export function annotateLastUserTurn(messages: BaseMessage[]): BaseMessage[] {
  let target = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i] instanceof HumanMessage) {
      target = i;
      break;
    }
  }
  if (target < 0) {
    return messages;
  }
  const message = messages[target];
  const annotated = annotateContent(message.content);
  if (annotated === message.content) {
    return messages;
  }
  const next = messages.slice();
  next[target] = new HumanMessage({
    content: annotated,
    ...(message.name ? { name: message.name } : {}),
    additional_kwargs: message.additional_kwargs,
    response_metadata: message.response_metadata,
  });
  return next;
}

/** 单条消息 content 断点标注（无可标目标返回原引用） */
function annotateContent(
  content: BaseMessage["content"],
): BaseMessage["content"] {
  if (typeof content === "string") {
    const block: CacheControlTextBlock = {
      type: "text",
      text: content,
      cache_control: { ...EPHEMERAL },
    };
    return [block] as unknown as BaseMessage["content"];
  }
  if (Array.isArray(content)) {
    for (let i = content.length - 1; i >= 0; i--) {
      const part = content[i] as { type?: unknown } | string | null;
      if (
        part &&
        typeof part === "object" &&
        (part as { type?: unknown }).type === "text"
      ) {
        const next: unknown[] = content.slice();
        next[i] = {
          ...(part as Record<string, unknown>),
          cache_control: { ...EPHEMERAL },
        };
        return next as BaseMessage["content"];
      }
    }
  }
  return content;
}

/**
 * 引擎侧二次门控（防御深度）：模型实例是否 anthropic 族。探针口径
 * BaseChatModel._llmType()——ChatAnthropic 返回 "anthropic"（probe 实证），
 * core 不 import @langchain/anthropic（peer 面不扩）；缺方法/抛错一律判假
 * （标记缺席只是不缓存，误标才是事故面）。
 */
export function isAnthropicFamily(model: BaseChatModel): boolean {
  try {
    const llmType = (model as unknown as { _llmType?: () => string })._llmType;
    return typeof llmType === "function" && llmType.call(model) === "anthropic";
  } catch {
    return false;
  }
}
