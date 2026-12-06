/**
 * uitest 展示单份 expect 摘要回归（spec R7，编辑器第一批 Task 2）：
 * - expect 摘要含断言参数关键值（审计 P2-3）：text 带引号（超 40 字符
 *   截断加省略号）、count=expected、url=contains、value=value、
 *   screenshot=maxDiffRatio——键约定与 playwright-driver 的 args 消费
 *   键一一对应；
 * - 空步骤数组合法性（spec R10 空壳用例前置）：parseStepsError("[]")
 *   为 null（core schema 无 min(1) 下限的实证）。
 * 纯函数测试，无 i18n / jsdom 依赖。
 */
import { describe, expect, it } from "vitest";
import {
  parseStepsError,
  stepSummaryText,
} from "../../src-react/domains/ai/uitest/lib/display";

describe("expect 摘要含断言参数（spec R7）", () => {
  it("text matcher 显示期望文本（超 40 字符截断加省略号）", () => {
    const summary = stepSummaryText({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: ".list" }],
      args: { text: "订单已提交" },
    });
    expect(summary).toContain('text css:.list "订单已提交"');
  });

  it("text 超 40 字符截断加省略号（第 41 字符起不进摘要）", () => {
    const summary = stepSummaryText({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: ".list" }],
      args: { text: "a".repeat(41) },
    });
    expect(summary).toContain(`"${"a".repeat(40)}…"`);
    expect(summary).not.toContain(`"${"a".repeat(41)}"`);
  });

  it("count 显示 expected；url 显示 contains；value 显示期望值", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "count",
        locators: [{ by: "role", role: "listitem" }],
        args: { expected: 3 },
      }),
    ).toContain("expected=3");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "url",
        args: { contains: "/orders" },
      }),
    ).toContain("contains=/orders");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "value",
        locators: [{ by: "label", label: "备注" }],
        args: { value: "abc" },
      }),
    ).toContain("value=abc");
  });

  it("screenshot 显示 maxDiffRatio 阈值", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: { maxDiffRatio: 0.05 },
      }),
    ).toContain("maxDiffRatio=0.05");
  });
});

describe("空步骤数组合法（spec R10 空壳用例）", () => {
  it("parseStepsError('[]') 为 null", () => {
    expect(parseStepsError("[]")).toBeNull();
  });
});
