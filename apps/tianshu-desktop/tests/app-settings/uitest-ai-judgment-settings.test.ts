/**
 * uitest AI 判定总闸纯函数（AJ4）：读侧归一（缺席/坏值回关）、写侧严格
 * （坏值拒绝不夹取）——RM 批 transcriptsRetention 的读宽写严分工同款。
 * 通道 wire 由 tests/commons/ipc-channels.test.ts 的 allowlist 反向钉守。
 */
import { describe, expect, it } from "vitest";

import {
  parseUitestAiJudgmentPatch,
  parseUitestAiJudgmentValue,
} from "../../electron/domains/app-settings/uitest-ai-judgment";

describe("parseUitestAiJudgmentValue（读侧归一）", () => {
  it("缺席回缺省关", () => {
    expect(parseUitestAiJudgmentValue(undefined)).toEqual({ enabled: false });
  });

  it("合法 JSON 透传 enabled", () => {
    expect(parseUitestAiJudgmentValue('{"enabled":true}')).toEqual({
      enabled: true,
    });
  });

  it("坏 JSON / 非对象 / enabled 非布尔一律归一为关（不外抛）", () => {
    expect(parseUitestAiJudgmentValue("{")).toEqual({ enabled: false });
    expect(parseUitestAiJudgmentValue('"on"')).toEqual({ enabled: false });
    expect(parseUitestAiJudgmentValue('{"enabled":"yes"}')).toEqual({
      enabled: false,
    });
  });
});

describe("parseUitestAiJudgmentPatch（写侧严格）", () => {
  it("合法布尔 patch 通过", () => {
    expect(parseUitestAiJudgmentPatch({ enabled: true })).toEqual({
      enabled: true,
    });
  });

  it("非对象 / enabled 缺席 / 非布尔 → null（坏值拒绝不夹取）", () => {
    expect(parseUitestAiJudgmentPatch(null)).toBeNull();
    expect(parseUitestAiJudgmentPatch("on")).toBeNull();
    expect(parseUitestAiJudgmentPatch({})).toBeNull();
    expect(parseUitestAiJudgmentPatch({ enabled: "yes" })).toBeNull();
  });
});
