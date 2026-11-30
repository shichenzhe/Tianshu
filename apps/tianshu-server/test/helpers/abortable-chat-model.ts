// 可中断脚本模型（resumeTurn 远程化批 Task 2 测试支撑）：产出首块文本后
// 挂起直至 AbortSignal 触发时 reject——「真中断轮」夹具的模型面。abort
// 在模型节点执行中命中（checkpoint 停在节点边界），null 重入时该节点
// 重执行产出新文本；错误路径（脚本 error 步）不可用——错误会被 core
// 重试预算消费并 resetThreadForReattempt 清 thread（恢复面需要 thread
// 在座）。HangingChatModel（挂起直至外部 stop）同款 abort 协作形态。
import { AIMessageChunk, type BaseMessage } from '@langchain/core/messages';
import { ChatGenerationChunk, type ChatResult } from '@langchain/core/outputs';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';

/** runManager 最小面（scripted-chat-model 同款） */
interface NewTokenRunManager {
  handleLLMNewToken: (
    token: string,
    a?: unknown,
    b?: unknown,
    c?: unknown,
    d?: unknown,
    fields?: { chunk: ChatGenerationChunk },
  ) => Promise<unknown>;
}

interface AbortableOptions {
  signal?: AbortSignal;
}

export class AbortableChatModel extends BaseChatModel {
  /** 模型被调用次数（重执行断言面） */
  calls = 0;
  constructor(private readonly firstDelta: string) {
    super({});
  }
  _llmType(): string {
    return 'abortable-test';
  }
  bindTools(): this {
    return this;
  }
  async *_streamResponseChunks(
    _messages: BaseMessage[],
    options?: AbortableOptions,
    runManager?: NewTokenRunManager,
  ): AsyncGenerator<ChatGenerationChunk> {
    this.calls += 1;
    const generation = new ChatGenerationChunk({
      text: this.firstDelta,
      message: new AIMessageChunk({ content: this.firstDelta }),
    });
    yield generation;
    await runManager?.handleLLMNewToken(
      this.firstDelta,
      void 0,
      void 0,
      void 0,
      void 0,
      { chunk: generation },
    );
    // 首块后挂起直至 abort（真中断形态）
    await new Promise<never>((_, reject) => {
      if (options?.signal?.aborted) {
        reject(new Error('aborted'));
        return;
      }
      options?.signal?.addEventListener(
        'abort',
        () => reject(new Error('aborted')),
        { once: true },
      );
    });
    yield undefined as never;
  }
  _generate(): Promise<ChatResult> {
    this.calls += 1;
    return Promise.resolve({
      generations: [
        new ChatGenerationChunk({
          text: this.firstDelta,
          message: new AIMessageChunk({ content: this.firstDelta }),
        }),
      ],
    });
  }
}
