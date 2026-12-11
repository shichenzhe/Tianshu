/**
 * uitest 展示单份 expect 摘要回归（spec R7，编辑器第一批 Task 2）：
 * - expect 摘要含断言参数关键值（审计 P2-3）：text 带引号（超 40 字符
 *   截断加省略号）、count=expected、url=contains、value=value、
 *   screenshot=maxDiffRatio——键约定与 playwright-driver 的 args 消费
 *   键一一对应；
 * - 空步骤数组合法性（spec R10 空壳用例前置）：parseStepsError("[]")
 *   为 null（core schema 无 min(1) 下限的实证）。
 * - frame 前缀摘要（PA 批 3）：stepSummaryText 对「确实按 frame 作用域
 *   执行」的步骤加 `frame: <路径>` 前缀——act/extract/expect 定位类与
 *   元素级 screenshot/wait(selector) 加；url/title 与无定位链 screenshot
 *   （locators 缺省或空数组）、wait 其余各态、frames 缺省/空数组不加。
 *   wait 的非 selector 态只断言「不加前缀」——其摘要正文的存量失真
 *   （networkidle / netMock 落 selector 尾分支）不在本文件钉（台账 P2-10）。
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

describe("frame 前缀摘要（PA 批 3）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });
  const frames = [[css("#outer")], [css("#nested")]];

  it("act 带 frames → 定位摘要前加 frame: 前缀（两层用 > 连接）", () => {
    expect(
      stepSummaryText({
        kind: "act",
        action: "click",
        locators: [css("#b")],
        frames,
      }),
    ).toBe("frame: #outer > #nested click css:#b");
  });

  it("expect 定位类 / extract / wait(selector) 带 frames 同样加前缀", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "text",
        locators: [css("#n")],
        args: { text: "1" },
        frames,
      }),
    ).toBe('frame: #outer > #nested text css:#n "1"');
    expect(
      stepSummaryText({
        kind: "extract",
        name: "段落",
        schemaHint: "string",
        locators: [css("#n")],
        frames,
      }),
    ).toBe("frame: #outer > #nested 段落 · string");
    expect(
      stepSummaryText({
        kind: "wait",
        for: "selector",
        locators: [css("#x")],
        frames,
      }),
    ).toBe("frame: #outer > #nested selector css:#x");
  });

  it("frames 被忽略的形态不加前缀；frames: [] 不加", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "url",
        args: { contains: "a" },
        frames,
      }),
    ).toBe("url contains=a");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "title",
        args: { text: "t" },
        frames,
      }),
    ).toBe("title");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: {},
        frames,
      }),
    ).toBe("screenshot");
    expect(
      stepSummaryText({ kind: "wait", for: "timeout", ms: 100, frames }),
    ).toBe("timeout 100ms");
    expect(
      stepSummaryText({
        kind: "act",
        action: "click",
        locators: [css("#b")],
        frames: [],
      }),
    ).toBe("click css:#b");
    // wait 非 selector 态：只钉「不加 frame 前缀」。networkidle / netMock 落
    // waitSummary 的 selector 尾分支（存量失真，台账 P2-10）——不断言正文，
    // 免得把失真钉成基线
    expect(
      stepSummaryText({ kind: "wait", for: "networkidle", frames }),
    ).not.toContain("frame: ");
    expect(
      stepSummaryText({ kind: "wait", for: "netMock", frames }),
    ).not.toContain("frame: ");
  });

  it("expect screenshot 带 locators: []（空数组同无定位——视口截图）→ 不加前缀", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: {},
        locators: [],
        frames,
      }),
    ).toBe("screenshot");
  });

  it("expect screenshot 带 locators（元素级截图）按 frame 作用域执行 → 加前缀", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: {},
        locators: [css("#card")],
        frames,
      }),
    ).toBe("frame: #outer > #nested screenshot css:#card");
  });
});
