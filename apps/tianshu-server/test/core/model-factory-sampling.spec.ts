// 清欠批 4 补充修复（设计 2027-01-01-chat-single-terminal-followup §2 SP）：仅
// 自适应思考的 Claude 不传采样参数——@langchain/anthropic 1.5.12 对
// ADAPTIVE_ONLY_MODEL_PREFIXES 里的模型，带了 temperature ≠ 1 / topP ≠ 1 /
// topK 就在组装请求体时抛错、请求发不出去；server 面 createChatModel 的
// anthropic 分支构造前经 @tianshu/core splitAnthropicSampling 摘掉采样参数。
// ① claude-opus-5-5：invocationParams() 不抛、采样参数不进请求体、max_tokens
// 照传；② 表外的 claude-haiku-5-5 照传；③ 丢了参数时 warn 一次（每个模型 id
// 每进程一次，文案含模型 id 与被丢的键名）。形态对齐 mirror
// tests/ai/langchain-model-factory.test.ts 的 SP 段（只构造 + 组装请求体，
// 不发请求）。
import { Logger } from '@nestjs/common';
import { ChatAnthropic } from '@langchain/anthropic';
import { createChatModel } from 'src/core/provider/model-factory';

const PROVIDER = {
  type: 'anthropic',
  baseUrl: 'http://x',
  apiKey: 'k',
} as const;
const SAMPLED = { temperature: 0.7, topP: 0.9, maxTokens: 64 };

let warnSpy: jest.SpyInstance;

// 工厂的提示走 Nest Logger（① 会真触发一次）：整份 spec 静音，③ 另行计数
beforeAll(() => {
  warnSpy = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);
});

afterAll(() => {
  warnSpy.mockRestore();
});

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

  it('③ 丢了参数时 warn 一次：同一模型构造两次只提示一次，文案含模型 id 与被丢的键名；没丢参数不提示', () => {
    // ① 已经替 claude-opus-5-5 提示过一次——计数前清掉
    warnSpy.mockClear();
    // 「每模型 id 每进程一次」是模块级状态——这里用一个别的用例不构造的 id
    createChatModel(PROVIDER, 'claude-opus-4-8', SAMPLED);
    createChatModel(PROVIDER, 'claude-opus-4-8', SAMPLED);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const message = String((warnSpy.mock.calls[0] as unknown[])[0]);
    expect(message).toContain('claude-opus-4-8');
    expect(message).toContain('temperature');
    expect(message).toContain('topP');

    // 表外模型照传、不提示；命中但没带采样参数也不提示
    createChatModel(PROVIDER, 'claude-haiku-5-5', SAMPLED);
    createChatModel(PROVIDER, 'claude-opus-4-8', { maxTokens: 64 });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
