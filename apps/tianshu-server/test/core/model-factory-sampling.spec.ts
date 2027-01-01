// 清欠批 4 补充修复（设计 2027-01-01-chat-single-terminal-followup §2 SP）：仅
// 自适应思考的 Claude 不传采样参数——@langchain/anthropic 1.5.12 对
// ADAPTIVE_ONLY_MODEL_PREFIXES 里的模型，带了 temperature ≠ 1 / topP ≠ 1 /
// topK 就在组装请求体时抛错、请求发不出去；server 面 createChatModel 的
// anthropic 分支构造前经 @tianshu/core splitAnthropicSampling 摘掉采样参数，
// 被丢的键经 noteAnthropicSamplingDrop 报给宿主注册的提示口（工厂不持日志器，
// 与 mirror 逐行同形）。① claude-opus-5-5：invocationParams() 不抛、采样参数
// 不进请求体、max_tokens 照传；② 表外的 claude-haiku-5-5 照传；③ 工厂把被丢
// 的键报给提示口；④ 宿主装配函数把 Nest Logger 接到提示口。形态对齐 mirror
// tests/ai/langchain-model-factory.test.ts 的 SP 段（只构造 + 组装请求体，
// 不发请求）。
import { ChatAnthropic } from '@langchain/anthropic';
import {
  noteAnthropicSamplingDrop,
  setAnthropicSamplingDropSink,
} from '@tianshu/core';
import { installAnthropicSamplingDropSink } from 'src/core/chat-core.module';
import { createChatModel } from 'src/core/provider/model-factory';

const PROVIDER = {
  type: 'anthropic',
  baseUrl: 'http://x',
  apiKey: 'k',
} as const;
const SAMPLED = { temperature: 0.7, topP: 0.9, maxTokens: 64 };

describe('createChatModel × 仅自适应思考的 Claude（SP2 / SP3）', () => {
  it('① claude-opus-5-5：invocationParams() 不抛，temperature / top_p 不进请求体，max_tokens 照传', () => {
    const anthropic = createChatModel(
      PROVIDER,
      'claude-opus-5-5',
      SAMPLED,
    ) as ChatAnthropic;
    const params = anthropic.invocationParams();
    expect(params.temperature).toBeUndefined();
    expect(params.top_p).toBeUndefined();
    expect(params.max_tokens).toBe(64);
    // 构造时就没收到采样参数（不是收到后再被抹掉）
    expect(anthropic.temperature).toBeUndefined();
    expect(anthropic.topP).toBeUndefined();
    expect(anthropic.maxTokens).toBe(64);
  });

  it('② 表外的 claude-haiku-5-5：temperature / top_p 照传', () => {
    const anthropic = createChatModel(
      PROVIDER,
      'claude-haiku-5-5',
      SAMPLED,
    ) as ChatAnthropic;
    const params = anthropic.invocationParams();
    expect(params.temperature).toBe(0.7);
    expect(params.top_p).toBe(0.9);
    expect(params.max_tokens).toBe(64);
  });

  it('③ 工厂把被丢的参数报给提示口：同一模型构造两次只报一次 (id, 键名)；表外模型与「命中但没带采样参数」都不报', () => {
    const sink = jest.fn<void, [string, readonly string[]]>();
    setAnthropicSamplingDropSink(sink);
    try {
      // 「每模型 id 每进程一次」是模块级状态——用一个别的用例不经工厂构造的 id
      createChatModel(PROVIDER, 'claude-opus-4-8', SAMPLED);
      createChatModel(PROVIDER, 'claude-opus-4-8', SAMPLED);
      expect(sink).toHaveBeenCalledTimes(1);
      expect(sink).toHaveBeenCalledWith('claude-opus-4-8', [
        'temperature',
        'topP',
      ]);

      // 表外模型照传、不报
      createChatModel(PROVIDER, 'claude-haiku-5-5', SAMPLED);
      expect(sink).toHaveBeenCalledTimes(1);

      // 命中但没带采样参数：不报。要用没进过去重集合的命中 id——拿上面已
      // 报过的 id 来断言「不报」是必然成立的，验不出行为
      createChatModel(PROVIDER, 'claude-sonnet-5-5', { maxTokens: 64 });
      expect(sink).toHaveBeenCalledTimes(1);
    } finally {
      setAnthropicSamplingDropSink(undefined);
    }
  });
});

describe('installAnthropicSamplingDropSink（宿主提示口装配，SP3）', () => {
  it('把 Nest Logger 接到提示口：提示一次，文案含模型 id 与被丢的键名', () => {
    const logger = { warn: jest.fn() };
    installAnthropicSamplingDropSink(logger);
    try {
      noteAnthropicSamplingDrop('claude-mythos-5-1', ['temperature', 'topP']);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      const message = String((logger.warn.mock.calls[0] as unknown[])[0]);
      expect(message).toContain('claude-mythos-5-1');
      expect(message).toContain('temperature');
      expect(message).toContain('topP');
    } finally {
      setAnthropicSamplingDropSink(undefined);
    }
  });
});
