/**
 * 仅自适应思考的 Claude 不传采样参数（清欠批 4 补充修复，设计 §2 SP）：前缀表
 * 逐字钉死；判定是裸 startsWith（表外不命中、大小写不归一、空值判否）；
 * split 的三种结局（命中全丢 / 不命中原样 / 命中但没带采样参数不算丢）
 */
import { describe, expect, it } from "vitest";
import {
  ADAPTIVE_ONLY_CLAUDE_PREFIXES,
  isAdaptiveOnlyClaude,
  splitAnthropicSampling,
} from "./anthropic-sampling";

describe("ADAPTIVE_ONLY_CLAUDE_PREFIXES", () => {
  it("恰好七条，字面与顺序逐字取自 @langchain/anthropic 的 ADAPTIVE_ONLY_MODEL_PREFIXES", () => {
    expect(ADAPTIVE_ONLY_CLAUDE_PREFIXES).toEqual([
      "claude-opus-4-7",
      "claude-opus-4-8",
      "claude-opus-5",
      "claude-sonnet-5",
      "claude-fable-5",
      "claude-mythos-5",
      "claude-mythos-preview",
    ]);
  });
});

describe("isAdaptiveOnlyClaude", () => {
  it("七条前缀各自命中（前缀本身就是合法 id）", () => {
    for (const prefix of ADAPTIVE_ONLY_CLAUDE_PREFIXES) {
      expect(isAdaptiveOnlyClaude(prefix), prefix).toBe(true);
    }
  });

  it("现役 id 命中：带次版本号的、带快照日期后缀的都算", () => {
    expect(isAdaptiveOnlyClaude("claude-opus-5-5")).toBe(true);
    expect(isAdaptiveOnlyClaude("claude-opus-5-5-20261101")).toBe(true);
    expect(isAdaptiveOnlyClaude("claude-sonnet-5-5")).toBe(true);
  });

  it("表外不命中：前代表款、全部 Haiku、截短的词干、非 Claude 的 id", () => {
    expect(isAdaptiveOnlyClaude("claude-opus-4-6")).toBe(false);
    expect(isAdaptiveOnlyClaude("claude-sonnet-4-6")).toBe(false);
    expect(isAdaptiveOnlyClaude("claude-haiku-5-5")).toBe(false);
    // 词干本身不是前缀（表里是 claude-opus-5 / claude-sonnet-5 带版本号）
    expect(isAdaptiveOnlyClaude("claude-opus-4")).toBe(false);
    expect(isAdaptiveOnlyClaude("claude-opus")).toBe(false);
    expect(isAdaptiveOnlyClaude("gpt-4o")).toBe(false);
  });

  it("空串 / undefined 不命中（适配器同款：空值直接判否）", () => {
    expect(isAdaptiveOnlyClaude("")).toBe(false);
    expect(isAdaptiveOnlyClaude(undefined)).toBe(false);
  });

  it("裸 startsWith、大小写敏感：Claude-Opus-5-5 不命中（适配器也不认）", () => {
    expect(isAdaptiveOnlyClaude("Claude-Opus-5-5")).toBe(false);
  });
});

describe("splitAnthropicSampling", () => {
  it("命中：采样参数全部丢弃——kept 为空、dropped 按入参顺序列出键名，入参不被改写", () => {
    const sampled = { temperature: 0.7, topP: 0.9 };
    expect(splitAnthropicSampling("claude-opus-5-5", sampled)).toEqual({
      kept: {},
      dropped: ["temperature", "topP"],
    });
    // 键名顺序跟入参走
    expect(
      splitAnthropicSampling("claude-opus-5-5", {
        topP: 0.9,
        temperature: 0.7,
      }).dropped,
    ).toEqual(["topP", "temperature"]);
    expect(sampled).toEqual({ temperature: 0.7, topP: 0.9 });
  });

  it("不命中：kept 与入参深等、dropped 为空（表外 id / 空串 / undefined）", () => {
    for (const modelId of ["claude-opus-4-6", "gpt-4o", "", undefined]) {
      const sampled = { temperature: 0.7, topP: 0.9 };
      expect(splitAnthropicSampling(modelId, sampled), String(modelId)).toEqual(
        { kept: sampled, dropped: [] },
      );
    }
  });

  it("没带采样参数：dropped 为空——命中也不算丢", () => {
    expect(splitAnthropicSampling("claude-opus-5-5", {})).toEqual({
      kept: {},
      dropped: [],
    });
  });
});
