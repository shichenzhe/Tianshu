import { computeUsageBreakdown } from 'src/core/context-usage';
import { buildSystemPrompt, type SkillSummary } from 'src/core/skill-prompt';
import type { ToolDefinitionLike } from 'src/core/context-usage';
import {
  calibrationRatio,
  countTextTokens,
  ensureTokenCounting,
  modelFamilyKey,
  recordUsageSample,
  resetTokenCountingForTests,
} from '@tianshu/core';

// 移植自 mirror tests/ai/context-usage.test.ts（ae83c03）：
// SkillInfo/ToolDefinition 引 mirror 工具层类型，服务端此处以结构
// 兼容的最小形状（SkillSummary/ToolDefinitionLike）代之。
// B4 批 Task 2：计量换 countTextTokens 校准基线——钉校准态（真
// js-tiktoken），len/2 手算断言按新基线更新（改写清单见任务报告）

const def = (name: string): ToolDefinitionLike => ({
  name,
  description: `${name} tool`,
  parameters: [],
});

const msg = (text: string) => ({
  role: 'user' as const,
  blocks: JSON.stringify([{ type: 'text', text }]),
});

const skills: SkillSummary[] = [
  {
    name: 'demo-skill',
    description: '演示技能描述',
  },
];

describe('上下文用量拆解', () => {
  beforeAll(async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  it('五类拆分：system 去技能段、tools/mcp 按前缀、messages 全量', () => {
    // 技能段用真实 buildSystemPrompt 输出拼接，与 SKILL_SECTION_HEADER 文案解耦
    const skillsSection = buildSystemPrompt(undefined, skills) ?? '';
    const wholeSystem = `基础人设\n\n${skillsSection}`;
    const result = computeUsageBreakdown({
      systemWithSummary: wholeSystem,
      skills,
      toolDefinitions: [def('read'), def('mcp__github__issue')],
      history: [msg('a'), msg('b')],
      contextWindow: 131072,
      params: {},
    });
    expect(result.system).toBeGreaterThan(0);
    expect(result.skills).toBeGreaterThan(0);
    expect(result.system + result.skills).toBe(countTextTokens(wholeSystem));
    expect(result.tools).toBeGreaterThan(0);
    expect(result.mcp).toBeGreaterThan(0);
    expect(result.messages).toBe(2);
    expect(result.total).toBe(
      result.system +
        result.skills +
        result.tools +
        result.mcp +
        result.messages,
    );
  });

  it('无技能无 MCP 时对应项为 0 且 system 为全量', () => {
    const result = computeUsageBreakdown({
      systemWithSummary: '人设',
      skills: [],
      toolDefinitions: [def('read')],
      history: [msg('a')],
      contextWindow: 8192,
      params: {},
    });
    expect(result.skills).toBe(0);
    expect(result.mcp).toBe(0);
    expect(result.system).toBe(countTextTokens('人设'));
  });

  it('超窗时 messages 按截断后（含 reserve）计算而非全量', () => {
    const longHistory = Array.from({ length: 20 }, () => msg('t'.repeat(200)));
    const result = computeUsageBreakdown({
      systemWithSummary: undefined,
      skills: [],
      toolDefinitions: [],
      history: longHistory,
      // budget = max(1, 500 - 0) → total 2000 超窗 → 滞回截到 400
      contextWindow: 500,
      params: {},
    });
    expect(result.messages).toBeLessThan(2000);
    expect(result.messages).toBeGreaterThan(0);
  });

  it('截断丢失提示（chat-core §6 项 5，mirror 同构）：超窗硬截 truncated 为真并给出被裁条数', () => {
    const longHistory = Array.from({ length: 20 }, () => msg('t'.repeat(200)));
    const result = computeUsageBreakdown({
      systemWithSummary: undefined,
      skills: [],
      toolDefinitions: [],
      history: longHistory,
      contextWindow: 500,
      params: {},
    });
    expect(result.truncated).toBe(true);
    // reserve 4096 > 窗口 500 → budget=1，keep-at-least-one 仅保末条 → 裁 19
    expect(result.truncatedMessages).toBe(19);
    // 未超窗对照：前缀稳定零裁
    const within = computeUsageBreakdown({
      systemWithSummary: 'x',
      skills: [],
      toolDefinitions: [],
      history: [msg('a'), msg('b')],
      contextWindow: 131072,
      params: {},
    });
    expect(within.truncated).toBe(false);
    expect(within.truncatedMessages).toBe(0);
  });

  it('contextWindow 未配置时返回 null 分母且不截断', () => {
    const history = Array.from({ length: 50 }, () => msg('t'.repeat(200)));
    const result = computeUsageBreakdown({
      systemWithSummary: 'x',
      skills: [],
      toolDefinitions: [],
      history,
      contextWindow: null,
      params: {},
    });
    expect(result.contextWindow).toBeNull();
    // 全量不截：messages = 50 条的校准基线合成（'t'×200 = 25 token/条
    // ——合成钉法对计数口径中性）
    expect(result.messages).toBe(countTextTokens('t'.repeat(200)) * 50);
  });

  it('校准比率（B4 T5 mirror 同构，B2 T6）：3 样本后比率≠1，五类估算随比率移动', async () => {
    // 本仓 EMA 是模块级单例：复位后钉「样本前比率 1（现状）→ 样本后 2」
    resetTokenCountingForTests();
    await ensureTokenCounting();
    const family = modelFamilyKey('openai-compatible', 'test-model');
    const common = {
      systemWithSummary: '基础人设',
      skills,
      toolDefinitions: [def('read'), def('mcp__github__issue')],
      history: [msg('a'), msg('b')],
      contextWindow: 131072,
      params: {},
    };
    const base = computeUsageBreakdown(common);
    // 3 样本 ×2 倍（actual/baseline = 200/100，clamp 内）→ EMA 恒 2
    for (let i = 0; i < 3; i++) {
      recordUsageSample(family, 100, 200);
    }
    expect(calibrationRatio(family)).toBe(2);

    const calibrated = computeUsageBreakdown({
      ...common,
      calibration: {
        providerType: 'openai-compatible',
        modelName: 'test-model',
      },
    });
    // 五类计数逐类翻倍（ratio=2 整数倍乘、取整无漂移——与缺席路径可辨）
    expect(calibrated.system).toBe(base.system * 2);
    expect(calibrated.skills).toBe(base.skills * 2);
    expect(calibrated.tools).toBe(base.tools * 2);
    expect(calibrated.mcp).toBe(base.mcp * 2);
    expect(calibrated.messages).toBe(base.messages * 2);
    expect(calibrated.total).toBe(base.total * 2);
  });
});
