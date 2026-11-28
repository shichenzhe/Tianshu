import { beforeAll, describe, expect, it } from "vitest";
import {
  countTextTokens,
  ensureTokenCounting,
  resetTokenCountingForTests,
} from "@tianshu/core";
import {
  computeUsageBreakdown,
  summarizeMemberUsage,
} from "../../electron/domains/ai/chat/context-usage";
import { buildSystemPrompt } from "../../electron/domains/ai/agent/skill-prompt";
import type { SkillInfo } from "../../electron/domains/ai/agent/skill-loader";
import type { ToolDefinition } from "../../electron/domains/ai/agent/file-tools";

const def = (name: string): ToolDefinition =>
  ({
    name,
    description: `${name} tool`,
    parameters: [],
  }) as unknown as ToolDefinition;

const msg = (text: string) => ({
  role: "user" as const,
  blocks: JSON.stringify([{ type: "text", text }]),
});

const skills: SkillInfo[] = [
  {
    name: "demo-skill",
    description: "演示技能描述",
    dir: "/skills/demo-skill",
    bodyPath: "/skills/demo-skill/SKILL.md",
    source: "user",
  },
];

describe("上下文用量拆解", () => {
  // B4 批 Task 2：计量换 countTextTokens 校准基线——钉校准态（真
  // js-tiktoken），len/2 手算断言按新基线更新（改写清单见任务报告）
  beforeAll(async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  it("五类拆分：system 去技能段、tools/mcp 按前缀、messages 全量", () => {
    // 技能段用真实 buildSystemPrompt 输出拼接，与 SKILL_SECTION_HEADER 文案解耦
    const skillsSection = buildSystemPrompt(undefined, skills) ?? "";
    const wholeSystem = `基础人设\n\n${skillsSection}`;
    const result = computeUsageBreakdown({
      systemWithSummary: wholeSystem,
      skills,
      toolDefinitions: [def("read"), def("mcp__github__issue")],
      history: [msg("a"), msg("b")],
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

  it("无技能无 MCP 时对应项为 0 且 system 为全量", () => {
    const result = computeUsageBreakdown({
      systemWithSummary: "人设",
      skills: [],
      toolDefinitions: [def("read")],
      history: [msg("a")],
      contextWindow: 8192,
      params: {},
    });
    expect(result.skills).toBe(0);
    expect(result.mcp).toBe(0);
    expect(result.system).toBe(countTextTokens("人设"));
  });

  it("超窗时 messages 按截断后（含 reserve）计算而非全量", () => {
    const longHistory = Array.from({ length: 20 }, () => msg("t".repeat(200)));
    const result = computeUsageBreakdown({
      systemWithSummary: undefined,
      skills: [],
      toolDefinitions: [],
      history: longHistory,
      // 't'×200 tiktoken 25 token/条 → total 500 贴预算线内；断言保持
      // 不等式形态（「截断后少于全量估算」两口径皆成立）
      contextWindow: 500,
      params: {},
    });
    expect(result.messages).toBeLessThan(2000);
    expect(result.messages).toBeGreaterThan(0);
  });

  it("截断丢失提示（chat-core §6 项 5）：超窗硬截时 truncated 为真并给出被裁条数", () => {
    const longHistory = Array.from({ length: 20 }, () => msg("t".repeat(200)));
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
  });

  it("未超窗/未配置窗口时 truncated 为假（前缀稳定零裁）", () => {
    const within = computeUsageBreakdown({
      systemWithSummary: "x",
      skills: [],
      toolDefinitions: [],
      history: [msg("a"), msg("b")],
      contextWindow: 131072,
      params: {},
    });
    expect(within.truncated).toBe(false);
    expect(within.truncatedMessages).toBe(0);
    const noWindow = computeUsageBreakdown({
      systemWithSummary: "x",
      skills: [],
      toolDefinitions: [],
      history: [msg("a")],
      contextWindow: null,
      params: {},
    });
    expect(noWindow.truncated).toBe(false);
  });

  it("summarizeMemberUsage（成员调度累计聚合）：空集零值、多行累加", () => {
    expect(summarizeMemberUsage([])).toEqual({
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
    });
    expect(
      summarizeMemberUsage([
        { inputTokens: 100, outputTokens: 40 },
        { inputTokens: 30, outputTokens: 10 },
      ]),
    ).toEqual({ calls: 2, inputTokens: 130, outputTokens: 50 });
  });

  it("contextWindow 未配置时返回 null 分母且不截断", () => {
    // CJK 夹具（1 字符 1 token）：50 条 × 200 token = 10000，新基线手算
    const history = Array.from({ length: 50 }, () => msg("字".repeat(200)));
    const result = computeUsageBreakdown({
      systemWithSummary: "x",
      skills: [],
      toolDefinitions: [],
      history,
      contextWindow: null,
      params: {},
    });
    expect(result.contextWindow).toBeNull();
    expect(result.messages).toBe(10000);
  });
});
