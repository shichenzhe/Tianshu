/**
 * 聊天流的结束原因追踪器（设计 §5.2）：挂在 streamEvents 配置的 callbacks
 * 上，四家适配器的模型调用结束都看得到（OpenAI 兼容与 Gemini 的信号只在
 * 回调里——事件流只带消息本身）。只读、不改事件流本身。
 * - 按嵌套标签跳过是防线（口径同执行核的 filterNestedEvents）：内层
 *   runChatStream 自带 callbacks，LangChain 让显式 callbacks 覆盖异步上下文
 *   继承来的管理器（2026-12-27 实证），嵌套调用实际到不了外层追踪器；本轮
 *   自己就是嵌套循环时不过滤——本轮的模型调用自带嵌套标签，一过滤就全被跳过。
 *   工具体内的模型调用同样到不了这里（`@langchain/core` 1.3.2 探针：直接调
 *   模型不隐式继承外层回调，当前也没有工具在体内等一次模型调用）；将来若有
 *   工具把 config 转发给直接调用的模型，那个调用会到达这里——末尾的工具调用块
 *   会带上不属于本轮模型输出的标记（清欠批 2026-12-28 起末块是工具调用块时
 *   也承载标记，P3-197——判据在 run-chat-stream 的 markTruncated）；
 * - 新一轮模型调用开始即清零（用户中途停止不会留下上一轮的旧标记），最后
 *   一次调用说了算（中间轮被截断而末轮正常不算这次回复被截断——设计 §6
 *   裁定 5）。
 */
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { LLMResult } from "@langchain/core/outputs";
import { firstGenerationSource, isOutputTruncated } from "./llm-stop-reason";

export interface StopReasonTrackerOptions {
  /** 本轮的事件标签（streamEvents config.tags）——含嵌套标签时自己是嵌套循环 */
  ownTags?: string[];
  /** 嵌套循环的事件标签（由调用方传入，避免与 run-chat-stream 循环依赖） */
  nestedTag: string;
}

export class StopReasonTracker extends BaseCallbackHandler {
  readonly name = "tianshu-stop-reason-tracker";
  private readonly ownTags: string[] | undefined;
  private readonly nestedTag: string;
  private marked = false;

  constructor(options: StopReasonTrackerOptions) {
    super();
    this.ownTags = options.ownTags;
    this.nestedTag = options.nestedTag;
  }

  /** 末次模型调用是否撞到输出长度上限 */
  get truncated(): boolean {
    return this.marked;
  }

  handleLLMStart(
    _llm: unknown,
    _prompts: string[],
    _runId: string,
    _parentRunId?: string,
    _extraParams?: Record<string, unknown>,
    tags?: string[],
  ): void {
    if (this.isNested(tags)) return;
    this.marked = false;
  }

  handleLLMEnd(
    output: LLMResult,
    _runId?: string,
    _parentRunId?: string,
    tags?: string[],
  ): void {
    if (this.isNested(tags)) return;
    this.marked = isOutputTruncated(firstGenerationSource(output));
  }

  /** 嵌套循环的调用不归本轮；本轮自己是嵌套循环时不过滤 */
  private isNested(tags: string[] | undefined): boolean {
    const own = this.ownTags ?? [];
    return (
      !own.includes(this.nestedTag) && (tags ?? []).includes(this.nestedTag)
    );
  }
}
