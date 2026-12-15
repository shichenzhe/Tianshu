// PA 批 2 Task 2 追加：interpolateStep 的 frames——act/extract/expect/wait
// 四臂 frames 各层定位链与 locators 同口径插值、未定义变量抛
// UitestVarError 并指名、空数组原样保留（空=主 frame）、无 frames 步骤
// 返回值不落 frames 键。
import { describe, expect, it } from "vitest";
import {
  interpolateStep,
  interpolateString,
  mergeVars,
  UitestVarError,
} from "./interpolate";
import type { FramePath, UitestStep } from "./schema";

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

describe("interpolateStep 的 frames（PA2 批 2）", () => {
  const vars = { frameId: "outer", region: "main", sel: "#btn" };
  const frames: FramePath = [
    [{ by: "css", selector: "#${frameId}" }],
    [{ by: "role", role: "${region}" }],
  ];
  const expected: FramePath = [
    [{ by: "css", selector: "#outer" }],
    [{ by: "role", role: "main" }],
  ];

  it.each<[string, UitestStep]>([
    [
      "act",
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "${sel}" }],
        frames,
      },
    ],
    [
      "extract",
      {
        kind: "extract",
        name: "t",
        schemaHint: "string",
        locators: [{ by: "css", selector: "${sel}" }],
        frames,
      },
    ],
    [
      "expect",
      {
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "css", selector: "${sel}" }],
        frames,
        args: {},
      },
    ],
    [
      "wait",
      {
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: "${sel}" }],
        frames,
      },
    ],
  ])("%s：frames 各层 hint 字符串字段与 locators 一并插值", (_label, step) => {
    // 整步 toEqual——interpolateStep 返回 UitestStep 联合，直接取 .frames /
    // .locators 过不了严格 tsc
    expect(interpolateStep(step, vars)).toEqual({
      ...step,
      locators: [{ by: "css", selector: "#btn" }],
      frames: expected,
    });
  });

  it("frames 引用未定义变量 → 抛 UitestVarError 并指名", () => {
    const step: UitestStep = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
      frames: [[{ by: "css", selector: "#${nope}" }]],
    };
    expect(() => interpolateStep(step, {})).toThrow(UitestVarError);
    expect(() => interpolateStep(step, {})).toThrow("引用了未定义变量「nope」");
  });

  it("frames 空数组原样保留（空=主 frame）", () => {
    expect(
      interpolateStep(
        {
          kind: "wait",
          for: "selector",
          locators: [{ by: "css", selector: "#a" }],
          frames: [],
        },
        {},
      ),
    ).toEqual({
      kind: "wait",
      for: "selector",
      locators: [{ by: "css", selector: "#a" }],
      frames: [],
    });
  });

  it("无 frames 的步骤插值后不落 frames 键", () => {
    const out = interpolateStep(
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#a" }],
      },
      {},
    );
    expect(Object.hasOwn(out, "frames")).toBe(false);
  });
});

// P2-8 存量修复（2026-12-11）：expect.maskLocators 此前不在插值面——各
// 涂色区域的 hint 字符串字段原样到驱动，引用未定义变量也不报错。修后与
// locators / frames 同口径；不带遮罩的断言插值后不落 maskLocators 键。
describe("interpolateStep 的 maskLocators（P2-8 存量修复）", () => {
  const step: UitestStep = {
    kind: "expect",
    matcher: "screenshot",
    locators: [{ by: "css", selector: "#card" }],
    maskLocators: [
      [{ by: "css", selector: ".${name}" }],
      [{ by: "testId", id: "${prefix}-clock" }],
    ],
    args: {},
  };

  it("各涂色区域的 hint 字符串字段参与插值（与 locators 同口径）", () => {
    expect(interpolateStep(step, { name: "ts", prefix: "top" })).toEqual({
      kind: "expect",
      matcher: "screenshot",
      locators: [{ by: "css", selector: "#card" }],
      maskLocators: [
        [{ by: "css", selector: ".ts" }],
        [{ by: "testId", id: "top-clock" }],
      ],
      args: {},
    });
  });

  it("引用未定义变量抛 UitestVarError 并指名（不再静默按字面量定位）", () => {
    expect(() => interpolateStep(step, {})).toThrow(UitestVarError);
    expect(() => interpolateStep(step, {})).toThrow("引用了未定义变量「name」");
  });

  it("不带 maskLocators 的断言插值后不落 maskLocators 键", () => {
    const out = interpolateStep(
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#a" }],
        args: { text: "${x}" },
      },
      { x: "y" },
    );
    expect(out).toMatchObject({ args: { text: "y" } });
    expect(Object.hasOwn(out, "maskLocators")).toBe(false);
  });
});

// PA 批 4a Task 1 追加：drag 的目标定位链与 locators 同口径插值（spec §4 把
// 这一条划给批 4）；不带 to 的步骤插值后仍不落 to 键。
describe("interpolateStep 的 to（PA 批 4a）", () => {
  it("drag 的 to 链与 locators 同口径插值；不带 to 的 click 步不落 to 键", () => {
    const drag: UitestStep = {
      kind: "act",
      action: "drag",
      locators: [{ by: "css", selector: "#${item}" }],
      to: [{ by: "role", role: "button", name: "移到 ${target}" }],
    };
    expect(interpolateStep(drag, { item: "a", target: "回收站" })).toEqual({
      kind: "act",
      action: "drag",
      locators: [{ by: "css", selector: "#a" }],
      to: [{ by: "role", role: "button", name: "移到 回收站" }],
    });
    const click: UitestStep = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#${item}" }],
    };
    expect(Object.hasOwn(interpolateStep(click, { item: "a" }), "to")).toBe(
      false,
    );
  });

  it("to 链引用未定义变量同样抛 UitestVarError", () => {
    const drag: UitestStep = {
      kind: "act",
      action: "drag",
      locators: [{ by: "css", selector: "#item" }],
      to: [{ by: "css", selector: "#${nope}" }],
    };
    expect(() => interpolateStep(drag, {})).toThrow(UitestVarError);
    expect(() => interpolateStep(drag, {})).toThrow("引用了未定义变量「nope」");
  });
});

// PA 批 4b Task 1 追加：upload 的 files 整体不在插值面——name / mimeType /
// content 里的 ${x} 原样保留（文件内容不是模板），locators 照插；files 原对象
// 逐键等值带过（含 contentBase64）。
describe("interpolateStep 的 files（PA 批 4b）", () => {
  it("upload 的 files 整体不插值：name / mimeType / content 里的 ${who} 原样保留；locators 照插", () => {
    const step: UitestStep = {
      kind: "act",
      action: "upload",
      locators: [{ by: "css", selector: "#${who}" }],
      files: [
        { name: "${who}.csv", mimeType: "text/csv", content: "hi ${who}\n" },
      ],
    };
    expect(interpolateStep(step, { who: "张三" })).toEqual({
      kind: "act",
      action: "upload",
      locators: [{ by: "css", selector: "#张三" }],
      files: [
        { name: "${who}.csv", mimeType: "text/csv", content: "hi ${who}\n" },
      ],
    });
  });

  it("upload 的 files 原对象逐键等值带过（含 contentBase64）", () => {
    const step: UitestStep = {
      kind: "act",
      action: "upload",
      locators: [{ by: "css", selector: "#files" }],
      files: [
        { name: "a.csv", mimeType: "text/csv", content: "x,y\n" },
        { name: "p.png", content: "iVBORw==", contentBase64: true },
      ],
    };
    expect(interpolateStep(step, {})).toEqual({
      kind: "act",
      action: "upload",
      locators: [{ by: "css", selector: "#files" }],
      files: [
        { name: "a.csv", mimeType: "text/csv", content: "x,y\n" },
        { name: "p.png", content: "iVBORw==", contentBase64: true },
      ],
    });
  });
});

// PA 批 4c Task 2 追加：act 的 dialog 是枚举值，不在插值面（经展开原样带
// 过）；expect 的两个事件 matcher 的 args 与其余 matcher 同口径插值。
describe("interpolateStep 的 dialog 与事件 matcher（PA 批 4c）", () => {
  it("act 的 dialog 经插值保留；expect 的 args.text / args.name 照常插值", () => {
    const act: UitestStep = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#${id}" }],
      dialog: "accept",
    };
    expect(interpolateStep(act, { id: "del" })).toEqual({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#del" }],
      dialog: "accept",
    });
    expect(
      interpolateStep(
        {
          kind: "expect",
          matcher: "dialog",
          args: { text: "删除 ${name}" },
        },
        { name: "订单" },
      ),
    ).toEqual({
      kind: "expect",
      matcher: "dialog",
      args: { text: "删除 订单" },
    });
    expect(
      interpolateStep(
        {
          kind: "expect",
          matcher: "download",
          args: { name: "${kind}.csv" },
        },
        { kind: "r" },
      ),
    ).toEqual({ kind: "expect", matcher: "download", args: { name: "r.csv" } });
  });
});
