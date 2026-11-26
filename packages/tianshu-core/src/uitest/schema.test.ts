// uitest 批 Task 1：core 步骤 schema 单测——三种常量值锚定、六种 kind
// 合法样例 serializeSteps→parseSteps 往返等值、非法输入（未知 kind /
// 空 locators 的 act / 第 201 步 / matcher 非法值）抛带原因 Error、
// expect 的 args 允许空对象（Record 语义）。样例显式注解 UitestStep：
// 字面量会拓宽 kind/action/matcher 为 string（严格 tsc 口径下 TS2345，
// 包 tsconfig 排除 *.test.ts 不拦——兄弟测试同口径均严格类型干净）。
import { describe, expect, it } from "vitest";

import {
  MAX_STEPS,
  RUN_BUDGET_MS,
  STEP_TIMEOUT_MS,
  parseSteps,
  serializeSteps,
} from "./schema";
import type { UitestStep } from "./schema";

describe("常量", () => {
  it("值锚定（后续 runner/driver 消费面）", () => {
    expect(STEP_TIMEOUT_MS).toBe(30_000);
    expect(MAX_STEPS).toBe(200);
    expect(RUN_BUDGET_MS).toBe(15 * 60_000);
  });
});

describe("serializeSteps→parseSteps 往返等值", () => {
  it.each<[string, UitestStep]>([
    ["goto", { kind: "goto", url: "https://example.com" }],
    [
      "goto+timeoutMs",
      { kind: "goto", url: "https://example.com", timeoutMs: 5_000 },
    ],
    [
      "act",
      {
        kind: "act",
        action: "fill",
        locators: [
          { by: "role", role: "textbox", name: "用户名" },
          { by: "text", text: "登录" },
          { by: "label", label: "搜索" },
          { by: "placeholder", text: "请输入" },
          { by: "testId", id: "submit-btn" },
          { by: "css", selector: "#app > form" },
        ],
        value: "hello",
        timeoutMs: 3_000,
      },
    ],
    [
      "extract",
      {
        kind: "extract",
        name: "title",
        schemaHint: "{ title: string }",
        locators: [{ by: "css", selector: "h1" }],
      },
    ],
    [
      "expect",
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "text", text: "欢迎" }],
        args: { expected: "欢迎回来", count: 2 },
        not: true,
        timeoutMs: 4_000,
      },
    ],
    [
      "wait",
      {
        kind: "wait",
        for: "url",
        url: "https://example.com/done",
        ms: 500,
        timeoutMs: 2_000,
      },
    ],
    [
      "wait.selector",
      {
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: ".ok" }],
      },
    ],
    ["wait.timeout", { kind: "wait", for: "timeout", ms: 1_000 }],
    ["screenshot", { kind: "screenshot", note: "首页快照" }],
    ["screenshot.无可选", { kind: "screenshot" }],
  ])("%s → 往返等值", (_label: string, step: UitestStep) => {
    const steps = [step];
    expect(parseSteps(serializeSteps(steps))).toEqual(steps);
  });

  it("多步混合数组往返等值", () => {
    const steps: UitestStep[] = [
      { kind: "goto", url: "https://example.com" },
      { kind: "act", action: "click", locators: [{ by: "testId", id: "btn" }] },
      { kind: "screenshot" },
    ];
    expect(parseSteps(serializeSteps(steps))).toEqual(steps);
  });
});

describe("parseSteps 非法输入抛带原因 Error", () => {
  it("未知 kind → 抛错且原因含 kind", () => {
    const json = JSON.stringify([{ kind: "nope" }]);
    expect(() => parseSteps(json)).toThrow(/kind/);
  });

  it("空 locators 的 act → 抛错且原因含 locators", () => {
    const json = JSON.stringify([
      { kind: "act", action: "click", locators: [] },
    ]);
    expect(() => parseSteps(json)).toThrow(/locators/);
  });

  it("第 201 步 → 抛错且原因含 200", () => {
    const steps = Array.from({ length: 201 }, () => ({
      kind: "goto",
      url: "https://example.com",
    }));
    expect(() => parseSteps(JSON.stringify(steps))).toThrow(/200/);
  });

  it("matcher 非法值 → 抛错且原因含 matcher", () => {
    const json = JSON.stringify([
      { kind: "expect", matcher: "nope", args: {} },
    ]);
    expect(() => parseSteps(json)).toThrow(/matcher/);
  });

  it("非 JSON 文本 → 抛错且原因含 JSON", () => {
    expect(() => parseSteps("not json")).toThrow(/JSON/);
  });
});

describe("expect 的 args 允许空对象", () => {
  it("args: {} 合法往返", () => {
    const steps: UitestStep[] = [
      { kind: "expect", matcher: "visible", args: {} },
    ];
    expect(parseSteps(serializeSteps(steps))).toEqual(steps);
  });
});
