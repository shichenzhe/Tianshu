import { describe, expect, it } from "vitest";
import {
  interpolateStep,
  interpolateString,
  mergeVars,
  UitestVarError,
} from "./interpolate";

describe("interpolateString", () => {
  it("基本替换", () => {
    expect(interpolateString("hi ${name}", { name: "bob" })).toBe("hi bob");
  });
  it("未定义变量抛 UitestVarError 并指名", () => {
    expect(() => interpolateString("${nope}", {})).toThrow(UitestVarError);
    try {
      interpolateString("${nope}", {});
    } catch (e) {
      expect((e as UitestVarError).variable).toBe("nope");
    }
  });
  it("原型链键不命中：vars 为 {} 时 ${toString} 抛 UitestVarError", () => {
    expect(() => interpolateString("${toString}", {})).toThrow(UitestVarError);
  });
  it("数组变量 join 逗号", () => {
    expect(interpolateString("${ids}", { ids: ["a", "b"] })).toBe("a,b");
  });
  it("无占位符原样返回", () => {
    expect(interpolateString("plain", {})).toBe("plain");
  });
});

describe("interpolateStep", () => {
  it("goto.url 与 act.value/hint 字段插值", () => {
    const vars = { base: "https://x", q: "abc", label: "提交" };
    const step = interpolateStep(
      {
        kind: "act",
        action: "fill",
        locators: [{ by: "label", label: "${label}" }],
        value: "${q}",
      },
      vars,
    );
    expect(step).toEqual({
      kind: "act",
      action: "fill",
      locators: [{ by: "label", label: "提交" }],
      value: "abc",
    });
  });
  it("branch.condition 的 left/right 插值、数组值不插值", () => {
    const vars = { env: "staging", ids: ["a"] };
    const step = interpolateStep(
      {
        kind: "branch",
        condition: { left: "${env}", op: "eq", right: "${env}" },
        then: [],
      },
      vars,
    );
    expect((step as { condition: { left: string } }).condition.left).toBe(
      "staging",
    );
    const loop = interpolateStep(
      { kind: "loop", over: "ids", steps: [] },
      vars,
    );
    expect((loop as { over: string }).over).toBe("ids"); // over 是变量名非插值表达式
  });
});

describe("mergeVars", () => {
  it("右层覆盖左层，undefined 层跳过", () => {
    expect(mergeVars({ a: "1", b: "2" }, undefined, { b: "3" })).toEqual({
      a: "1",
      b: "3",
    });
  });
});
