// B2 批 Task 6（B4 批间发现补装）：server 面 anthropicCacheControl 装配辅助
// 验收——①ChatAnthropic → SystemMessage 单文本块携 ephemeral cache_control
// （文本逐字节保真）；②openai-compatible/gemini/ollama 三族字符串原样透传
// （B4 Review Focus 4 零污染同款）；③system 缺席/空串原样返回。
// 形态对齐 mirror tests/ai/langchain-model-factory.test.ts B4 T4 段。
import { SystemMessage } from '@langchain/core/messages';
import {
  anthropicCacheControl,
  createChatModel,
} from 'src/core/provider/model-factory';

const SYS = '稳定 system 字节';

describe('anthropicCacheControl（factory 装配辅助，B2 T6）', () => {
  it('ChatAnthropic → SystemMessage 单文本块携 ephemeral cache_control，文本保真', () => {
    const anthropic = createChatModel(
      { type: 'anthropic', baseUrl: 'http://y', apiKey: 'k' },
      'claude-x',
    );
    const marked = anthropicCacheControl(anthropic, SYS);
    expect(marked).toBeInstanceOf(SystemMessage);
    expect((marked as SystemMessage).content).toEqual([
      {
        type: 'text',
        text: SYS,
        cache_control: { type: 'ephemeral' },
      },
    ]);
  });

  it('openai/gemini/ollama 族 → 字符串原样透传（结构上零污染源）', () => {
    const sys = anthropicCacheControl(
      createChatModel(
        { type: 'openai-compatible', baseUrl: 'http://x', apiKey: 'k' },
        'gpt-x',
      ),
      SYS,
    );
    expect(sys).toBe(SYS);
    expect(sys).not.toBeInstanceOf(SystemMessage);
    expect(
      anthropicCacheControl(
        createChatModel({ type: 'gemini', baseUrl: '', apiKey: 'k' }, 'gem-x'),
        SYS,
      ),
    ).toBe(SYS);
    expect(
      anthropicCacheControl(
        createChatModel({ type: 'ollama', baseUrl: 'http://z' }, 'qwen-x'),
        SYS,
      ),
    ).toBe(SYS);
  });

  it("system 缺席/空串：原样返回（undefined→undefined、''→''）", () => {
    const anthropic = createChatModel(
      { type: 'anthropic', baseUrl: 'http://y', apiKey: 'k' },
      'claude-x',
    );
    expect(anthropicCacheControl(anthropic, undefined)).toBeUndefined();
    expect(anthropicCacheControl(anthropic, '')).toBe('');
  });
});
