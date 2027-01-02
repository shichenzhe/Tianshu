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
// PA 批 2 Task 1 追加：act/extract/expect/wait 四臂可选 frames（FramePath
// frame 路径）——四臂与 loop 子步往返等值（空数组 = 主 frame）、层数
// 上限/空链层/层内非法 hint 拒收、expect frames×maskLocators 互斥、goto
// 与 screenshot 臂静默剥离、framesOf 四臂取值口径与层数常量值锚定。
// PA 批 2 终审修复追加（2026-12-11）：frames 空数组不触发 maskLocators
// 互斥（[] = 主 frame）、四臂带 frames 的产物键序等于 schema 登记序
// （frames 紧随 locators 之后）、恰 3 层合法、frames 本身/某一层不是数组
// 的中文文案与 issue 路径（单条定位链直写进 frames 的常见误写）。
// PA 批 4c Task 2 追加：对话框与下载的契约——act 的可选 dialog（枚举单份
// ACT_DIALOGS，登记序 files 之后、value 之前）、expect 的 dialog / download
// 两个 matcher 往返、matcher 枚举全集的拒收文案。
// DR 批 3 Task 1 追加（2026-12-21）：用例级配置的 stepScreenshots（每步截图
// 开关，DR73）——全字段往返带上、true 原样回且缺省不带键。
// AJ 批 4 追加（2027-01-01，2026-12-31 uitest-llm-judgment spec 战线收官）：
// expect matcher=ai（AI 断言——无定位无探测，判定端口由宿主注入 runner，
// 必需 args.prompt 照三处守口径不在 schema 守）——含 ai 步的 JSON 解析与
// 往返、matcher 枚举拒收文案补列到 ai。
// FG 批追加（2027-01-02，台账 P2-9）：stepsUseFrames——步骤数组里是否有
// 一步带非空 frames（frame 定位）的判据：四臂 / 块子步三键下钻 / 原始对象
// 不依赖 schema / 不按 kind（goto 带 frames 也算）/ 深嵌套迭代不栈溢出 /
// 非对象元素与空入参。
import { describe, expect, it } from "vitest";

import {
  ACT_ACTIONS,
  ACT_DIALOGS,
  FRAME_PATH_MAX_DEPTH,
  MAX_STEPS,
  RUN_BUDGET_MS,
  STEP_SCREENSHOT_TIMEOUT_MS,
  STEP_TIMEOUT_MS,
  framesOf,
  parseCaseConfig,
  parseSteps,
  serializeCaseConfig,
  serializeSteps,
  stepsUseFrames,
} from "./schema";
import type {
  FramePath,
  LocatorChain,
  UitestCaseConfig,
  UitestStep,
} from "./schema";
import {
  UPLOAD_FILE_CONTENT_MAX,
  UPLOAD_MAX_FILES,
  UPLOAD_STEP_CONTENT_MAX,
} from "./upload";

describe("常量", () => {
  it("值锚定（后续 runner/driver 消费面）", () => {
    expect(STEP_TIMEOUT_MS).toBe(30_000);
    expect(STEP_SCREENSHOT_TIMEOUT_MS).toBe(5_000);
    expect(MAX_STEPS).toBe(200);
    expect(RUN_BUDGET_MS).toBe(15 * 60_000);
    expect(FRAME_PATH_MAX_DEPTH).toBe(3);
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
      stepScreenshots: true,
    };
    expect(parseCaseConfig(serializeCaseConfig(cfg))).toEqual(cfg);
  });
  it("认 stepScreenshots 键（DR73）：true 原样回，缺省不带键", () => {
    expect(parseCaseConfig('{"stepScreenshots":true}')).toEqual({
      stepScreenshots: true,
    });
    expect(parseCaseConfig("{}")).toEqual({});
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

describe("frames frame 路径（PA2 批 2）", () => {
  const outer = [{ by: "css" as const, selector: "iframe#outer" }];
  const nested = [outer, [{ by: "role" as const, role: "complementary" }]];
  const single: FramePath = [outer];

  it.each<[string, UitestStep]>([
    [
      "act",
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#b" }],
        frames: nested,
      },
    ],
    [
      "extract",
      {
        kind: "extract",
        name: "t",
        schemaHint: "string",
        locators: [{ by: "css", selector: "#i" }],
        frames: [outer],
      },
    ],
    [
      "expect",
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#i" }],
        args: { text: "x" },
        frames: [outer],
      },
    ],
    [
      "wait",
      {
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: "#i" }],
        frames: [outer],
      },
    ],
    [
      "act.空数组=主 frame",
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#b" }],
        frames: [],
      },
    ],
  ])("%s 带 frames 往返等值", (_label: string, step: UitestStep) => {
    expect(parseSteps(serializeSteps([step]))).toEqual([step]);
  });

  it("loop 体内的子步同样保留 frames", () => {
    const steps: UitestStep[] = [
      {
        kind: "loop",
        count: 2,
        steps: [
          {
            kind: "act",
            action: "click",
            locators: [{ by: "css", selector: "#b" }],
            frames: [outer],
          },
        ],
      },
    ];
    expect(parseSteps(serializeSteps(steps))).toEqual(steps);
  });

  it("第 4 层拒收，原因含层数上限", () => {
    const json = JSON.stringify({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
      frames: [outer, outer, outer, outer],
    });
    expect(() => parseSteps(`[${json}]`)).toThrow("frame 路径最多 3 层");
  });

  it("某一层为空链拒收，原因路径指明层号", () => {
    const json = JSON.stringify({
      kind: "wait",
      for: "selector",
      locators: [{ by: "css", selector: "#i" }],
      frames: [outer, []],
    });
    expect(() => parseSteps(`[${json}]`)).toThrow(
      /1: frame 路径每一层须至少一条定位 hint/,
    );
  });

  it("层内 hint 非法（by 未知）拒收，原因路径落在 frames 内", () => {
    const json = JSON.stringify({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
      frames: [[{ by: "xpath", selector: "//x" }]],
    });
    expect(() => parseSteps(`[${json}]`)).toThrow(/frames\.0\.0/);
  });

  it("expect 同时带 frames 与 maskLocators 拒收；只带 maskLocators 照旧合法", () => {
    const both = {
      kind: "expect",
      matcher: "screenshot",
      locators: [{ by: "css", selector: "#card" }],
      frames: [outer],
      maskLocators: [[{ by: "css", selector: "#clock" }]],
      args: {},
    };
    expect(() => parseSteps(JSON.stringify([both]))).toThrow(
      "带 frames 的断言不支持 maskLocators",
    );
    expect(() =>
      parseSteps(JSON.stringify([{ ...both, frames: undefined }])),
    ).not.toThrow();
    // 终审修复 A：frames: [] = 主 frame（与缺省同义）——不得触发互斥
    // （谓词曾只判 === undefined，空数组连带着 maskLocators 被拒）
    const emptyFrames = { ...both, frames: [] };
    expect(() => parseSteps(JSON.stringify([emptyFrames]))).not.toThrow();
    expect(parseSteps(JSON.stringify([emptyFrames]))).toEqual([emptyFrames]);
  });

  it("四臂带 frames：parseSteps 产物键序等于 schema 登记序（frames 紧随 locators 之后），入参键序乱写也被归一", () => {
    // 键序成立的路径是 serializeSteps(parseSteps(...))（桌面 uitest_save_case
    // 显式 steps）；frames 落在 locators 之后是登记序，入参怎么写都不改产物
    // ——入参对象字面量刻意乱序（JSON.stringify 保留字面量键序）
    const lvl = [[{ by: "css", selector: "iframe#outer" }]];
    const chain = [{ by: "css", selector: "#b" }];
    const cases: Array<[string, string, string[]]> = [
      [
        "act",
        JSON.stringify({
          kind: "act",
          frames: lvl,
          action: "click",
          timeoutMs: 1000,
          value: "v",
          locators: chain,
        }),
        ["kind", "action", "locators", "frames", "value", "timeoutMs"],
      ],
      [
        "extract",
        JSON.stringify({
          frames: lvl,
          kind: "extract",
          locators: chain,
          schemaHint: "string",
          name: "t",
        }),
        ["kind", "name", "schemaHint", "locators", "frames"],
      ],
      [
        "expect",
        JSON.stringify({
          not: true,
          kind: "expect",
          args: { text: "x" },
          frames: lvl,
          timeoutMs: 1000,
          locators: chain,
          matcher: "text",
        }),
        ["kind", "matcher", "locators", "frames", "args", "not", "timeoutMs"],
      ],
      [
        "wait",
        JSON.stringify({
          ms: 500,
          kind: "wait",
          timeoutMs: 1000,
          frames: lvl,
          locators: chain,
          for: "selector",
          url: "https://example.com",
        }),
        ["kind", "for", "locators", "frames", "url", "ms", "timeoutMs"],
      ],
    ];
    for (const [label, json, registered] of cases) {
      const [parsed] = parseSteps(`[${json}]`);
      expect(Object.keys(parsed), label).toEqual(registered);
    }
  });

  it("恰 3 层合法（FRAME_PATH_MAX_DEPTH 含上界），往返等值", () => {
    const steps: UitestStep[] = [
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#b" }],
        frames: [outer, outer, outer],
      },
    ];
    expect(() => parseSteps(serializeSteps(steps))).not.toThrow();
    expect(parseSteps(serializeSteps(steps))).toEqual(steps);
  });

  it("frames 本身不是数组 / 某一层不是数组 → 中文文案（不用 zod 英文默认），issue 路径分别落 frames 与 frames.0", () => {
    // 把单条 hint 对象或单条定位链直写进 frames 是常见误写——两条文案都
    // 点明「单层也要写成数组的数组」
    const act = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
    };
    const hint = { by: "css", selector: "iframe#outer" };
    expect(() =>
      parseSteps(JSON.stringify([{ ...act, frames: hint }])),
    ).toThrow(
      "0.frames: frames 须是 frame 路径数组（每层一条定位链；单层也要写成数组的数组）",
    );
    expect(() =>
      parseSteps(JSON.stringify([{ ...act, frames: [hint] }])),
    ).toThrow(
      "0.frames.0: frame 路径每一层须是定位链数组（单层也要写成数组的数组）",
    );
  });

  it("goto/screenshot 臂不识别 frames——静默剥离不抛错（与旧端同形）", () => {
    const parsed = parseSteps(
      JSON.stringify([
        { kind: "goto", url: "https://example.com", frames: [outer] },
        { kind: "screenshot", frames: [outer] },
      ]),
    );
    expect(parsed).toEqual([
      { kind: "goto", url: "https://example.com" },
      { kind: "screenshot" },
    ]);
  });

  it("framesOf：四臂取 frames，其余 kind 恒 undefined", () => {
    const act: UitestStep = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
      frames: single,
    };
    expect(framesOf(act)).toBe(single);
    expect(
      framesOf({
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "css", selector: "#b" }],
        frames: nested,
        args: {},
      }),
    ).toBe(nested);
    expect(
      framesOf({
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#b" }],
      }),
    ).toBeUndefined();
    expect(
      framesOf({ kind: "goto", url: "https://example.com" }),
    ).toBeUndefined();
    expect(framesOf({ kind: "screenshot" })).toBeUndefined();
    expect(framesOf({ kind: "loop", count: 1, steps: [] })).toBeUndefined();
    const typed: FramePath | undefined = framesOf(act);
    expect(typed).toBe(single);
  });
});

// PA 批 4a Task 1 追加：act 的五个新动作（dblclick / rightclick / check /
// uncheck / drag）与 drag 的目标定位链 to——枚举单份 ACT_ACTIONS、drag 必带
// to、非 drag 不得带 to、to 空链拒收、drag 产物键序（to 紧随 locators）。
describe("act 新动作与 drag 目标（PA 批 4a）", () => {
  const item: LocatorChain = [{ by: "css", selector: "#item" }];
  const bin: LocatorChain = [{ by: "css", selector: "#bin" }];

  it("ACT_ACTIONS 共 12 项，前 6 项与既有枚举同序", () => {
    expect([...ACT_ACTIONS]).toEqual([
      "click",
      "fill",
      "select",
      "press",
      "hover",
      "scroll",
      "dblclick",
      "rightclick",
      "check",
      "uncheck",
      "drag",
      "upload",
    ]);
  });

  it("四个无目标的新动作各自往返等值", () => {
    for (const action of [
      "dblclick",
      "rightclick",
      "check",
      "uncheck",
    ] as const) {
      const step: UitestStep = { kind: "act", action, locators: item };
      expect(parseSteps(serializeSteps([step]))).toEqual([step]);
    }
  });

  it("drag 带 to 往返等值；产物键序为登记序（to 紧随 locators、frames 其后），入参键序乱写也被归一", () => {
    const out = parseSteps(
      JSON.stringify([
        {
          kind: "act",
          action: "drag",
          frames: [[{ by: "css", selector: "#outer" }]],
          to: bin,
          locators: item,
        },
      ]),
    );
    expect(out).toEqual([
      {
        kind: "act",
        action: "drag",
        locators: item,
        to: bin,
        frames: [[{ by: "css", selector: "#outer" }]],
      },
    ]);
    expect(Object.keys(out[0])).toEqual([
      "kind",
      "action",
      "locators",
      "to",
      "frames",
    ]);
  });

  it("drag 缺 to 拒收，原因指明 to", () => {
    expect(() =>
      parseSteps(
        JSON.stringify([{ kind: "act", action: "drag", locators: item }]),
      ),
    ).toThrow("0.to: drag 动作必须提供 to（拖拽目标定位链）");
  });

  it("非 drag 动作带 to 拒收（不留到运行期静默忽略）", () => {
    expect(() =>
      parseSteps(
        JSON.stringify([
          { kind: "act", action: "click", locators: item, to: bin },
        ]),
      ),
    ).toThrow("0.to: 只有 drag 动作可以带 to（拖拽目标）");
  });

  it("to 为空链拒收，文案指明 to", () => {
    expect(() =>
      parseSteps(
        JSON.stringify([
          { kind: "act", action: "drag", locators: item, to: [] },
        ]),
      ),
    ).toThrow("0.to: 拖拽目标 to 须至少一条定位 hint");
  });
});

// PA 批 4b Task 1 追加：act 的 upload 与文件列表 files——upload 必带 files、
// 非 upload 不得带、个数与内容上限、文件名形态、base64 合法性、录制占位放行。
describe("act upload 与文件列表（PA 批 4b）", () => {
  const item: LocatorChain = [{ by: "css", selector: "#files" }];
  const upload = (files: unknown, extra: Record<string, unknown> = {}) =>
    JSON.stringify([
      { kind: "act", action: "upload", locators: item, files, ...extra },
    ]);
  const csv = { name: "a.csv", mimeType: "text/csv", content: "x,y\n" };

  it("upload 带 files 往返等值；产物键序为登记序（files 在 frames 之后），文件键序 name/mimeType/content/contentBase64", () => {
    const file = {
      name: "a.csv",
      mimeType: "text/csv",
      content: "x,y\n",
      contentBase64: false,
    };
    const level = [[{ by: "css", selector: "#outer" }]];
    // 入参带 value：files 排在 value 之前也钉得住（不带 value 时两种登记序
    // 的产物键序相同，分不出）
    const out = parseSteps(
      upload([file], { value: "v", timeoutMs: 3000, frames: level }),
    );
    expect(out).toEqual([
      {
        kind: "act",
        action: "upload",
        locators: item,
        frames: level,
        files: [file],
        value: "v",
        timeoutMs: 3000,
      },
    ]);
    expect(Object.keys(out[0])).toEqual([
      "kind",
      "action",
      "locators",
      "frames",
      "files",
      "value",
      "timeoutMs",
    ]);
    const files = (out[0] as Extract<UitestStep, { kind: "act" }>).files ?? [];
    expect(Object.keys(files[0] as object)).toEqual([
      "name",
      "mimeType",
      "content",
      "contentBase64",
    ]);
  });

  it("upload 不带 files 拒收，原因指明 files", () => {
    expect(() => parseSteps(upload(undefined))).toThrow(
      "0.files: upload 动作必须提供 files（上传文件列表）",
    );
  });

  it("非 upload 动作带 files 拒收（不留到运行期静默忽略）", () => {
    expect(() =>
      parseSteps(
        JSON.stringify([
          { kind: "act", action: "click", locators: item, files: [csv] },
        ]),
      ),
    ).toThrow("0.files: 只有 upload 动作可以带 files（上传文件）");
  });

  it("files 为空数组拒收", () => {
    expect(() => parseSteps(upload([]))).toThrow(
      "0.files: upload 至少要有一个文件",
    );
  });

  it("11 个文件拒收", () => {
    const files = Array.from({ length: UPLOAD_MAX_FILES + 1 }, (_, i) => ({
      name: `f${i}.txt`,
      content: "x",
    }));
    expect(() => parseSteps(upload(files))).toThrow(
      `0.files: upload 每步最多 ${UPLOAD_MAX_FILES} 个文件`,
    );
  });

  it("文件恰 10 个通过", () => {
    const files = Array.from({ length: UPLOAD_MAX_FILES }, (_, i) => ({
      name: `f${i}.txt`,
      content: "x",
    }));
    expect(parseSteps(upload(files))).toEqual([
      { kind: "act", action: "upload", locators: item, files },
    ]);
  });

  it("单个文件 content 超 128,000 字符拒收；恰好 128,000 通过", () => {
    const full = {
      name: "full.txt",
      content: "x".repeat(UPLOAD_FILE_CONTENT_MAX),
    };
    expect(() =>
      parseSteps(upload([{ ...full, content: `${full.content}x` }])),
    ).toThrow(
      `0.files.0.content: 单个上传文件的内容不能超过 ${UPLOAD_FILE_CONTENT_MAX} 字符`,
    );
    expect(parseSteps(upload([full]))).toEqual([
      { kind: "act", action: "upload", locators: item, files: [full] },
    ]);
  });

  it("两个 128,000 加一个字符：合计超限拒收", () => {
    const full = {
      name: "a.txt",
      content: "x".repeat(UPLOAD_FILE_CONTENT_MAX),
    };
    const files = [
      full,
      { ...full, name: "b.txt" },
      { name: "c.txt", content: "x" },
    ];
    expect(() => parseSteps(upload(files))).toThrow(
      `0.files: upload 一步的内容合计不能超过 ${UPLOAD_STEP_CONTENT_MAX} 字符`,
    );
  });

  it("合计恰 256,000 通过（两个各 128,000 字符的文件）", () => {
    const full = {
      name: "a.txt",
      content: "x".repeat(UPLOAD_FILE_CONTENT_MAX),
    };
    const files = [full, { ...full, name: "b.txt" }];
    expect(parseSteps(upload(files))).toEqual([
      { kind: "act", action: "upload", locators: item, files },
    ]);
  });

  it("文件名含 / 或 \\ 拒收", () => {
    expect(() =>
      parseSteps(upload([{ name: "dir/a.csv", content: "x" }])),
    ).toThrow("0.files.0.name: 上传文件的 name 须是纯文件名（不含 / 与 \\）");
    expect(() =>
      parseSteps(upload([{ name: "dir\\a.csv", content: "x" }])),
    ).toThrow("0.files.0.name: 上传文件的 name 须是纯文件名（不含 / 与 \\）");
  });

  it("空文件名拒收", () => {
    expect(() => parseSteps(upload([{ name: "", content: "x" }]))).toThrow(
      "0.files.0.name: 上传文件的 name 不能为空",
    );
  });

  it("contentBase64 为 true 而 content 不是 base64 → 拒收；合法 base64 通过", () => {
    expect(() =>
      parseSteps(
        upload([
          { name: "p.png", content: "不是 base64", contentBase64: true },
        ]),
      ),
    ).toThrow(
      "0.files.0.content: contentBase64 为 true 时 content 须是合法 base64",
    );
    const png = { name: "p.png", content: "iVBORw==", contentBase64: true };
    expect(parseSteps(upload([png]))).toEqual([
      { kind: "act", action: "upload", locators: item, files: [png] },
    ]);
  });

  it("content 空串放行（录制占位，完整性交给编辑器与驱动）", () => {
    const empty = { name: "a.csv", content: "" };
    expect(parseSteps(upload([empty]))).toEqual([
      { kind: "act", action: "upload", locators: item, files: [empty] },
    ]);
  });
});

// PA 批 4c Task 2 追加：act 的 dialog（对话框处理方式）与 expect 的两个事件
// matcher（dialog / download）——契约层：往返逐键等值、登记序、非法值拒收；
// 必需 args 键不在 schema 里守（驱动 / 编辑器闸 / 导出三处守）。
describe("对话框与下载的契约（PA 批 4c）", () => {
  const item: LocatorChain = [{ by: "css", selector: "#n" }];

  it('ACT_DIALOGS 是 ["accept", "dismiss"]', () => {
    expect([...ACT_DIALOGS]).toEqual(["accept", "dismiss"]);
  });

  it("act 带 dialog 往返逐键等值，键序为登记序——files 之后、value 之前", () => {
    const parsed = parseSteps(
      JSON.stringify([
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "css", selector: "#n" }],
          value: "x",
          timeoutMs: 1000,
          dialog: "accept",
        },
      ]),
    );
    expect(parsed[0]).toEqual({
      kind: "act",
      action: "fill",
      locators: [{ by: "css", selector: "#n" }],
      value: "x",
      timeoutMs: 1000,
      dialog: "accept",
    });
    expect(Object.keys(parsed[0])).toEqual([
      "kind",
      "action",
      "locators",
      "dialog",
      "value",
      "timeoutMs",
    ]);
    // 「files 之后」只有带 files 的 upload 步分得出（value 在场才分得出
    // files / dialog / value 三者的相对次序）
    const upload = parseSteps(
      JSON.stringify([
        {
          kind: "act",
          action: "upload",
          locators: item,
          files: [{ name: "a.csv", content: "x" }],
          dialog: "dismiss",
          value: "v",
        },
      ]),
    );
    expect(Object.keys(upload[0])).toEqual([
      "kind",
      "action",
      "locators",
      "files",
      "dialog",
      "value",
    ]);
  });

  it("不带 dialog 的 act 步往返不落键（既有形状不变）", () => {
    const step: UitestStep = {
      kind: "act",
      action: "fill",
      locators: item,
      value: "x",
      timeoutMs: 1000,
    };
    const parsed = parseSteps(serializeSteps([step]));
    expect(parsed).toEqual([step]);
    expect(Object.keys(parsed[0])).not.toContain("dialog");
    expect(Object.keys(parsed[0])).toEqual([
      "kind",
      "action",
      "locators",
      "value",
      "timeoutMs",
    ]);
  });

  it("dialog 取值非法 → 拒收，issue 路径 0.dialog", () => {
    expect(() =>
      parseSteps(
        JSON.stringify([
          { kind: "act", action: "click", locators: item, dialog: "maybe" },
        ]),
      ),
    ).toThrow(
      'uitest 步骤校验失败：0.dialog: Invalid option: expected one of "accept"|"dismiss"',
    );
  });

  it("expect 的两个新 matcher 往返", () => {
    const steps: UitestStep[] = [
      { kind: "expect", matcher: "dialog", args: { text: "确定删除" } },
      { kind: "expect", matcher: "download", args: {} },
      { kind: "expect", matcher: "download", args: { name: "*.csv" } },
    ];
    for (const step of steps) {
      expect(parseSteps(serializeSteps([step]))).toEqual([step]);
    }
  });

  it("matcher 非法值的拒收文案列到 ai 为止", () => {
    expect(() =>
      parseSteps(
        JSON.stringify([{ kind: "expect", matcher: "dialogs", args: {} }]),
      ),
    ).toThrow(
      'uitest 步骤校验失败：0.matcher: Invalid option: expected one of "text"|"visible"|"url"|"value"|"count"|"attr"|"title"|"enabled"|"editable"|"checked"|"screenshot"|"dialog"|"download"|"ai"',
    );
  });
});

describe("caseConfig ai 段（AJ1，2026-12-31 uitest-llm-judgment spec）", () => {
  it("解析 ai 段：review.enabled/modelId 与 assertModelId（model 表行 id，正整数）", () => {
    const config = parseCaseConfig(
      '{"ai":{"review":{"enabled":true,"modelId":7},"assertModelId":9}}',
    );
    expect(config?.ai).toEqual({
      review: { enabled: true, modelId: 7 },
      assertModelId: 9,
    });
  });

  it("review.enabled/modelId 缺省按关处理（undefined 不报错）", () => {
    const config = parseCaseConfig('{"ai":{"review":{"enabled":true}}}');
    expect(config?.ai?.review?.enabled).toBe(true);
    expect(config?.ai?.review?.modelId).toBeUndefined();
  });

  it("无 ai 段的旧配置读不炸、ai 为 undefined；null 配置仍回 null（C5）", () => {
    expect(parseCaseConfig('{"vars":{"a":"b"}}')?.ai).toBeUndefined();
    expect(parseCaseConfig(null)).toBeNull();
  });

  it("未知键 strip：ai 段内未来键优雅剥离（C5）", () => {
    const config = parseCaseConfig(
      '{"ai":{"review":{"enabled":true,"future":1},"future2":2}}',
    );
    expect(config?.ai).toEqual({ review: { enabled: true } });
  });

  it("enabled 非布尔拒绝；modelId 非正整数拒绝", () => {
    expect(() =>
      parseCaseConfig('{"ai":{"review":{"enabled":"yes"}}}'),
    ).toThrow(/configJson 校验失败/);
    expect(() => parseCaseConfig('{"ai":{"assertModelId":"x"}}')).toThrow(
      /configJson 校验失败/,
    );
    expect(() => parseCaseConfig('{"ai":{"assertModelId":0}}')).toThrow(
      /configJson 校验失败/,
    );
  });
});

// AJ 批 4（2026-12-31 uitest-llm-judgment spec，2027-01-01 战线收官）：
// expect matcher=ai（AI 断言）——无定位无探测（判定端口由宿主注入
// runner），必需 args.prompt 照三处守口径不在 schema 守（驱动侧在
// runner 的 runAiExpect——执行核行为盖在 runner.test.ts 的
// AJ22-AJ26 describe）。
describe("expect matcher=ai（AJ22，AI 判定批 4）", () => {
  it("parseSteps 解析含 ai 步的 JSON 不炸且 matcher 保留", () => {
    const step: UitestStep = {
      kind: "expect",
      matcher: "ai",
      args: { prompt: "页面包含登录按钮" },
      not: true,
    };
    const parsed = parseSteps(serializeSteps([step]));
    expect(parsed).toEqual([step]);
    expect(parsed[0].matcher).toBe("ai");
  });

  it("无 prompt 的 ai 步同样过 schema（必需键不在此守——三处守口径）", () => {
    const step: UitestStep = {
      kind: "expect",
      matcher: "ai",
      args: {},
    };
    const parsed = parseSteps(serializeSteps([step]));
    expect(parsed).toEqual([step]);
    expect(parsed[0].matcher).toBe("ai");
  });
});

// FG 批（2027-01-02，混版本能力门控，台账 P2-9）：stepsUseFrames——桌面
// 发布口与渲染层团队面据此决定要不要问目标服务端认不认得 frames。入参
// 不依赖 schema（parseSteps 产物与 JSON.parse 的原始对象都行），块子步经
// steps / then / else 三键下钻，迭代不递归。
describe("stepsUseFrames（FG 批，混版本能力门控，台账 P2-9）", () => {
  const FRAMES = [[{ by: "css", selector: "iframe" }]];
  const locators = [{ by: "css", selector: "#a" }];
  const act = (extra: Record<string, unknown> = {}) => ({
    kind: "act",
    action: "click",
    locators: [{ by: "css", selector: "#a" }],
    ...extra,
  });

  it("四臂带非空 frames → true；不带 → false；空数组（= 主 frame）→ false", () => {
    expect(
      stepsUseFrames(parseSteps(JSON.stringify([act({ frames: FRAMES })]))),
    ).toBe(true);
    // extract / expect / wait 三臂同断言（expect 带 args: { text: "x" }，wait 带 for: "selector"）
    expect(
      stepsUseFrames(
        parseSteps(
          JSON.stringify([
            {
              kind: "extract",
              name: "t",
              schemaHint: "string",
              locators,
              frames: FRAMES,
            },
          ]),
        ),
      ),
    ).toBe(true);
    expect(
      stepsUseFrames(
        parseSteps(
          JSON.stringify([
            {
              kind: "expect",
              matcher: "text",
              locators,
              args: { text: "x" },
              frames: FRAMES,
            },
          ]),
        ),
      ),
    ).toBe(true);
    expect(
      stepsUseFrames(
        parseSteps(
          JSON.stringify([
            { kind: "wait", for: "selector", locators, frames: FRAMES },
          ]),
        ),
      ),
    ).toBe(true);
    expect(stepsUseFrames(parseSteps(JSON.stringify([act()])))).toBe(false);
    expect(
      stepsUseFrames(parseSteps(JSON.stringify([act({ frames: [] })]))),
    ).toBe(false);
  });

  it("loop 子步与 branch then / else 两臂里的步骤带 frames → true（三层嵌套也算）；同结构的块不带 → false", () => {
    const nested = [
      {
        kind: "loop",
        count: 1,
        steps: [
          {
            kind: "branch",
            left: "x",
            op: "exists",
            then: [act({ frames: FRAMES })],
            else: [act()],
          },
        ],
      },
    ];
    expect(stepsUseFrames(nested as unknown[])).toBe(true);
    expect(
      stepsUseFrames([
        {
          kind: "loop",
          count: 1,
          steps: [
            {
              kind: "branch",
              left: "x",
              op: "exists",
              then: [act()],
              else: [act()],
            },
          ],
        },
      ] as unknown[]),
    ).toBe(false);
  });

  it("frames 只在 else 臂里（then 臂不带）→ true——三个下钻键各有只有自己带 frames 的正向用例（整批终审 M-1：else 原先只有反向用例，从键表里删掉 else 全绿）", () => {
    const elseOnly = [
      {
        kind: "loop",
        count: 1,
        steps: [
          {
            kind: "branch",
            left: "x",
            op: "exists",
            then: [act()],
            else: [act({ frames: FRAMES })],
          },
        ],
      },
    ];
    expect(stepsUseFrames(elseOnly as unknown[])).toBe(true);
    // 对照：同一结构 else 臂也不带 → false（判的确实是 else 臂那一步）
    elseOnly[0].steps[0].else = [act()];
    expect(stepsUseFrames(elseOnly as unknown[])).toBe(false);
  });

  it("原始对象也认（不依赖 schema）：JSON.parse 出来的数组同样判真；frames 不是数组 → false", () => {
    expect(
      stepsUseFrames(JSON.parse(JSON.stringify([act({ frames: FRAMES })]))),
    ).toBe(true);
    expect(stepsUseFrames([act({ frames: "iframe" })])).toBe(false);
  });

  it("不按 kind 区分：原始对象上 goto 带 frames → true；同一份经 parseSteps（goto 臂剥离）后 → false", () => {
    const raw = [{ kind: "goto", url: "/", frames: FRAMES }];
    expect(stepsUseFrames(raw)).toBe(true);
    expect(stepsUseFrames(parseSteps(JSON.stringify(raw)))).toBe(false);
  });

  it("深嵌套不栈溢出：两万层 loop 包裹的原始对象不抛 RangeError（迭代实现）", () => {
    let deep: unknown = act();
    for (let i = 0; i < 20_000; i++)
      deep = { kind: "loop", count: 1, steps: [deep] };
    expect(stepsUseFrames([deep])).toBe(false);
  });

  it("非对象元素与空入参 → false", () => {
    expect(stepsUseFrames([])).toBe(false);
    expect(
      stepsUseFrames([null, 1, "x", { frames: [] }, { steps: "nope" }]),
    ).toBe(false);
  });
});
