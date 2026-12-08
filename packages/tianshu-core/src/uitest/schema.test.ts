// uitest 批 Task 1：core 步骤 schema 单测——三种常量值锚定、六种 kind
// 合法样例 serializeSteps→parseSteps 往返等值、非法输入（未知 kind /
// 空 locators 的 act / 第 201 步 / matcher 非法值）抛带原因 Error、
// expect 的 args 允许空对象（Record 语义）。样例显式注解 UitestStep：
// 字面量会拓宽 kind/action/matcher 为 string（严格 tsc 口径下 TS2345，
// 包 tsconfig 排除 *.test.ts 不拦——兄弟测试同口径均严格类型干净）。
// 工程版批 1 Task 1 追加：parseCaseConfig/serializeCaseConfig 单测
// （EN1 用例级配置 + EN7 网络桩 schema 面——null/空串、全字段往返、
// respond/abort 二选一 refine、retryCount 越界、非法 JSON、未知键剥离）。
// 工程版批 1 Task 2 追加：loop/branch 受控 kind（EN3）——count/over 二
// 形态合法往返、over/count 二选一与 count 越界拒收、branch then/else 与
// 非法 op、嵌套 2 层合法/3 层拒收（parseSteps 内 schemaDepth 深度守卫）。
// 工程版批 1 Task 3 追加：matcher/wait 扩充（EN4）——五属性 matcher
// （attr/title/enabled/editable/checked）合法样例、wait netMock/
// networkidle 两新态（netMock urlPattern/times 透传，执行面批 2）。
// 工程版批 4 追加（EN12）：expect 臂 maskLocators 平级字段透传（涂黑
// 区域定位链——uitestStepSchema 模块私有未导出，经 parseSteps 校验）。
import { describe, expect, it } from "vitest";

import {
  MAX_STEPS,
  RUN_BUDGET_MS,
  STEP_TIMEOUT_MS,
  parseCaseConfig,
  parseSteps,
  serializeCaseConfig,
  serializeSteps,
} from "./schema";
import type { UitestCaseConfig, UitestStep } from "./schema";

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

describe("loop/branch schema（EN3）", () => {
  it("loop count 形态合法", () => {
    const steps = [{ kind: "loop", count: 3, steps: [{ kind: "screenshot" }] }];
    expect(parseSteps(JSON.stringify(steps))).toEqual(steps);
  });
  it("loop over 形态合法（as 透传）", () => {
    const steps = [
      { kind: "loop", over: "ids", as: "cur", steps: [{ kind: "screenshot" }] },
    ];
    expect(parseSteps(JSON.stringify(steps))).toEqual(steps);
  });
  it("over 与 count 同时存在拒收", () => {
    const steps = [{ kind: "loop", over: "ids", count: 2, steps: [] }];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow(/二选一/);
  });
  it("over 与 count 都缺拒收", () => {
    expect(() =>
      parseSteps(JSON.stringify([{ kind: "loop", steps: [] }])),
    ).toThrow(/二选一/);
  });
  it("count 越界拒收（1-100）", () => {
    const steps = [{ kind: "loop", count: 101, steps: [] }];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow();
  });
  it("branch then/else 合法", () => {
    const steps = [
      {
        kind: "branch",
        condition: { left: "${env}", op: "eq", right: "staging" },
        then: [{ kind: "screenshot" }],
        else: [{ kind: "screenshot" }],
      },
    ];
    expect(parseSteps(JSON.stringify(steps))).toEqual(steps);
  });
  it("branch 非法 op 拒收", () => {
    const steps = [
      {
        kind: "branch",
        condition: { left: "a", op: "gt", right: "b" },
        then: [],
      },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow();
  });
  it("branch 缺 then 拒收", () => {
    const steps = [
      { kind: "branch", condition: { left: "x", op: "eq", right: "y" } },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow(/then/);
  });
  it("嵌套 2 层合法", () => {
    const steps = [
      {
        kind: "loop",
        count: 2,
        steps: [{ kind: "loop", count: 2, steps: [{ kind: "screenshot" }] }],
      },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).not.toThrow();
  });
  it("嵌套 3 层拒收", () => {
    const steps = [
      {
        kind: "loop",
        count: 2,
        steps: [
          {
            kind: "loop",
            count: 2,
            steps: [
              { kind: "loop", count: 2, steps: [{ kind: "screenshot" }] },
            ],
          },
        ],
      },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow(/嵌套超限/);
  });
});

describe("parseCaseConfig", () => {
  it("null 与空串返回 null", () => {
    expect(parseCaseConfig(null)).toBeNull();
    expect(parseCaseConfig("")).toBeNull();
  });
  it("全字段往返等值", () => {
    const cfg: UitestCaseConfig = {
      vars: { env: "staging", ids: ["a", "b"] },
      datasets: [{ user: "u1", pass: "p1" }],
      netMocks: [
        {
          urlPattern: "https://api.example.com/**/list",
          method: "GET",
          respond: { status: 200, body: "{}" },
          times: 3,
        },
        { urlPattern: "https://api.example.com/flaky", abort: "timeout" },
      ],
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
      timezone: "Asia/Shanghai",
      stopOnFailure: false,
      retryCount: 2,
      harReplay: true,
    };
    expect(parseCaseConfig(serializeCaseConfig(cfg))).toEqual(cfg);
  });
  it("respond 与 abort 同时存在拒收", () => {
    const bad = JSON.stringify({
      netMocks: [
        { urlPattern: "/x", respond: { status: 200 }, abort: "timeout" },
      ],
    });
    expect(() => parseCaseConfig(bad)).toThrow(/二选一/);
  });
  it("netMock respond/abort 双缺拒收（批 1 挂账补锚）", () => {
    // netMockSchema 未导出——经既有导出面 parseCaseConfig 校验双缺 refine
    expect(() =>
      parseCaseConfig(
        JSON.stringify({ netMocks: [{ urlPattern: "https://x.com/a" }] }),
      ),
    ).toThrow(/二选一/);
  });
  it("retryCount 越界拒收（0-2）", () => {
    expect(() => parseCaseConfig(JSON.stringify({ retryCount: 3 }))).toThrow();
  });
  it("非法 JSON 抛带原因 Error", () => {
    expect(() => parseCaseConfig("{oops")).toThrow(/非合法 JSON/);
  });
  it("未知键剥离（优雅降级）", () => {
    const out = parseCaseConfig(
      JSON.stringify({ futureKey: 1, vars: { a: "b" } }),
    );
    expect(out).toEqual({ vars: { a: "b" } });
  });
});

describe("matcher/wait 扩充（EN4）", () => {
  it.each(["attr", "title", "enabled", "editable", "checked"] as const)(
    "matcher %s 合法",
    (matcher) => {
      const steps = [
        {
          kind: "expect",
          matcher,
          args: matcher === "attr" ? { name: "data-x" } : {},
        },
      ];
      expect(() => parseSteps(JSON.stringify(steps))).not.toThrow();
    },
  );
  it("wait for=networkidle 合法", () => {
    expect(() =>
      parseSteps(JSON.stringify([{ kind: "wait", for: "networkidle" }])),
    ).not.toThrow();
  });
  it("wait for=netMock 带 urlPattern/times 合法", () => {
    const steps = [
      {
        kind: "wait",
        for: "netMock",
        urlPattern: "https://api/**/save",
        times: 2,
      },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).not.toThrow();
  });
});

describe("expect maskLocators（EN12 批 4）", () => {
  // uitestStepSchema 模块私有未导出（Task 0 核查点 10）——经既有
  // parseSteps(JSON.stringify(step)) 形态校验（fix r1：链数组形态对齐
  // 类型 LocatorChain[] 与 runner 消费面，评审 P1-1——曾单链 zod 使
  // 两形态一拒一炸）
  it("链数组形态（LocatorChain[]）parseSteps 透传", () => {
    const steps = [
      {
        kind: "expect",
        matcher: "screenshot",
        args: {},
        maskLocators: [
          [{ by: "css", selector: ".timestamp" }],
          [{ by: "testId", id: "clock" }],
        ],
      },
    ];
    expect(parseSteps(JSON.stringify(steps))).toEqual(steps);
  });

  it("单链形态拒收（Invalid input——非链数组，真身 resolveLocator 收单链不可迭代）", () => {
    const steps = [
      {
        kind: "expect",
        matcher: "screenshot",
        args: {},
        maskLocators: [{ by: "css", selector: ".timestamp" }],
      },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow(/Invalid input/);
  });

  it("空外层 [] 与空内层 [[]] 均拒收（min(1) 双层语义）", () => {
    const emptyOuter = [
      { kind: "expect", matcher: "screenshot", args: {}, maskLocators: [] },
    ];
    expect(() => parseSteps(JSON.stringify(emptyOuter))).toThrow(
      /maskLocators/,
    );
    const emptyInner = [
      { kind: "expect", matcher: "screenshot", args: {}, maskLocators: [[]] },
    ];
    expect(() => parseSteps(JSON.stringify(emptyInner))).toThrow(
      /maskLocators/,
    );
  });
});
