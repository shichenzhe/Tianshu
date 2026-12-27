/**
 * 运行输入记忆的纯函数（工作流列表第 3 批）：上送载荷 → 表单态、运行行 inputJson 的
 * 防御性解析、预设 id、错误映射、两处常量与文案键。不渲染组件。
 * 执行日开关（第 3 批终审修复）：带出上次输入与载入预设时，默认值是 today 的日期字段
 * 取当天而不是载荷里的。
 * rerunInputsOf（合并后补充修复，2026-12-27）：「用相同输入再跑一次」出不出——这一行的
 * 输入里至少有一个当前声明的字段带着值才算带着输入。第二轮：声明字段的值先按入口归一的
 * 规则转回类型（webhook 触发的运行把非字符串值 JSON 化成字符串存）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../electron/commons/prisma-client", () => ({ default: {} }));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import zh from "../../src-react/i18n/locales/zh-CN/chat.json";
import en from "../../src-react/i18n/locales/en-US/chat.json";
import {
  PRESET_LIMIT as MAIN_LIMIT,
  PRESET_NAME_LIMIT as MAIN_NAME_LIMIT,
} from "../../electron/domains/ai/orchestration/graph-run-presets";
import {
  normalizeGraphInputs,
  type NormalizedInputField,
} from "../../src-react/domains/ai/orchestration/api/graph.schema";
import {
  initialFieldValue,
  initialValuesOf,
} from "../../src-react/domains/ai/orchestration/lib/graph-run-input";
import {
  PRESET_LIMIT,
  PRESET_NAME_LIMIT,
  formValuesOf,
  mapRunPresetError,
  newPresetId,
  parseRunInputs,
  rerunInputsOf,
} from "../../src-react/domains/ai/orchestration/lib/run-presets";

const fields: NormalizedInputField[] = [
  { key: "q", type: "string", required: true },
  { key: "n", type: "number", required: false, default: 1 },
  { key: "flag", type: "boolean", required: false },
  {
    key: "mode",
    type: "enum",
    required: false,
    enumValues: ["a", "b"],
    default: "a",
  },
  { key: "obj", type: "json", required: false, default: { k: 1 } },
];
const DEFAULTS = { q: "", n: 1, flag: false, mode: "a", obj: '{"k":1}' };

describe("formValuesOf", () => {
  it("载荷里的值回到表单态：json 字段的容器转成 JSON 文本，其余原样", () => {
    expect(
      formValuesOf(fields, {
        q: "你好",
        n: 2,
        flag: true,
        mode: "b",
        obj: { k: [1, 2] },
      }),
    ).toEqual({ q: "你好", n: 2, flag: true, mode: "b", obj: '{"k":[1,2]}' });
  });

  it("载荷里没有的键取缺省；有、清单里没有的键丢掉", () => {
    expect(formValuesOf(fields, { q: "x", gone: "y" })).toEqual({
      ...DEFAULTS,
      q: "x",
    });
    expect(formValuesOf(fields, undefined)).toEqual(initialValuesOf(fields));
  });

  it("类型对不上的取缺省（字段后来换过类型）", () => {
    expect(
      formValuesOf(fields, {
        q: 123,
        n: "不是数",
        flag: "是",
        mode: true,
        obj: "标量",
      }),
    ).toEqual(DEFAULTS);
  });

  it("载荷里没有的键不下标读（__proto__ 作键名时 json 字段回缺省）", () => {
    const proto: NormalizedInputField = {
      key: "__proto__",
      type: "json",
      required: false,
    };
    const values = formValuesOf([proto], {});
    expect(Object.hasOwn(values, "__proto__")).toBe(true);
    // 此前 {}["__proto__"] 读到 Object.prototype，json 字段被填成 "{}"
    expect(values["__proto__"]).toBe(initialFieldValue(proto));
  });

  it("enum 候选值改过之后，存值不在候选里就不回填", () => {
    const mode: NormalizedInputField = {
      key: "mode",
      type: "enum",
      required: false,
      enumValues: ["a", "b"],
      default: "a",
    };
    expect(formValuesOf([mode], { mode: "c" })).toEqual({ mode: "a" });
    // 在候选里的照常回填
    expect(formValuesOf([mode], { mode: "b" })).toEqual({ mode: "b" });
  });
});

describe("formValuesOf 的执行日开关（默认值是 today 的日期字段）", () => {
  const dateFields: NormalizedInputField[] = [
    { key: "spent_at", type: "date", required: false, default: "today" },
    { key: "since", type: "date", required: false, default: "2026-01-01" },
  ];
  const stored = { spent_at: "2026-12-25", since: "2026-02-02" };
  /** 「今天」定成与存下的日期不同的另一天 */
  const NOW = new Date("2026-12-27T04:00:00Z");
  const localDate = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate(),
    ).padStart(2, "0")}`;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("开关打开：执行日的日期字段取当天；固定默认值的日期字段照常回填", () => {
    expect(formValuesOf(dateFields, stored, { execDateAsToday: true })).toEqual(
      { spent_at: localDate(NOW), since: "2026-02-02" },
    );
  });

  it("开关关闭（缺省）：照常回填那次的日期；载荷里没有的键仍取缺省", () => {
    expect(formValuesOf(dateFields, stored)).toEqual(stored);
    expect(
      formValuesOf(dateFields, stored, { execDateAsToday: false }),
    ).toEqual(stored);
    expect(formValuesOf(dateFields, {}, { execDateAsToday: true })).toEqual({
      spent_at: localDate(NOW),
      since: "2026-01-01",
    });
  });
});

describe("parseRunInputs", () => {
  it("非空对象才返回；空串 / 坏 JSON / 空对象 / 数组 / 标量都是 null", () => {
    expect(parseRunInputs('{"q":"x"}')).toEqual({ q: "x" });
    for (const raw of [
      null,
      undefined,
      "",
      "{截断的",
      "{}",
      "[]",
      "null",
      "1",
    ]) {
      expect(parseRunInputs(raw)).toBeNull();
    }
  });
});

describe("rerunInputsOf（这一行算不算带着输入）", () => {
  /** 清单里按 key 取一个字段（夹具见文件头） */
  const field = (key: string): NormalizedInputField => {
    const found = fields.find((f) => f.key === key);
    if (!found) {
      throw new Error(`夹具里没有字段 ${key}`);
    }
    return found;
  };
  const q = field("q");

  it("事件载荷对不上声明的字段 → null；至少一个字段对得上就回整个对象（多出来的键留给回填去挑）", () => {
    expect(rerunInputsOf([q], '{"outcome":"success"}')).toBeNull();
    expect(rerunInputsOf([q], '{"body":"x","q":"早报"}')).toEqual({
      body: "x",
      q: "早报",
    });
  });

  it("转不回的不算（与入口归一的结论相同）", () => {
    expect(rerunInputsOf([field("n")], '{"n":"不是数"}')).toBeNull();
    expect(rerunInputsOf([field("flag")], '{"flag":"是"}')).toBeNull();
    expect(rerunInputsOf([field("obj")], '{"obj":"标量"}')).toBeNull();
    // 枚举不在值域
    expect(rerunInputsOf([field("mode")], '{"mode":"zzz"}')).toBeNull();
    // 载荷里是 null：哪种类型都收不下
    expect(rerunInputsOf([q], '{"q":null}')).toBeNull();
  });

  it("空串不算（回填时空串照收，判「带着输入」时不算）；同一行里别的字段带着值仍算", () => {
    expect(rerunInputsOf([q], '{"q":""}')).toBeNull();
    const topic: NormalizedInputField = {
      key: "topic",
      type: "string",
      required: false,
    };
    expect(rerunInputsOf([q, topic], '{"q":"","topic":"x"}')).toEqual({
      q: "",
      topic: "x",
    });
  });

  it("布尔 / 数字 / json（对象或数组）各类型对得上 → 回对象（false 也算带着值）", () => {
    expect(rerunInputsOf([field("flag")], '{"flag":false}')).toEqual({
      flag: false,
    });
    expect(rerunInputsOf([field("n")], '{"n":2.5}')).toEqual({ n: 2.5 });
    expect(rerunInputsOf([field("obj")], '{"obj":{"k":1}}')).toEqual({
      obj: { k: 1 },
    });
    expect(rerunInputsOf([field("obj")], '{"obj":[1,2]}')).toEqual({
      obj: [1, 2],
    });
  });

  it("没有声明字段（清单为空）→ null", () => {
    expect(rerunInputsOf([], '{"q":"早报"}')).toBeNull();
  });

  it("坏 JSON、null、空对象 → null", () => {
    for (const raw of [null, undefined, "", "{截断的", "{}", "[]", "null"]) {
      expect(rerunInputsOf([q], raw)).toBeNull();
    }
  });

  it("只认载荷的自有属性：字段键是 __proto__ 而载荷里没有 → null（不读到继承属性）", () => {
    const proto: NormalizedInputField = {
      key: "__proto__",
      type: "json",
      required: false,
    };
    expect(rerunInputsOf([proto], '{"outcome":"success"}')).toBeNull();
  });

  // —— 第二轮（2026-12-27）：webhook 触发的运行存的值是 JSON 化过的字符串，读回来按入口归一的规则转回 ——

  /** webhook-server 的 parseInputs 存下来的形状：非字符串值 JSON 化成字符串 */
  const WEBHOOK_ROW = JSON.stringify({
    n: "1",
    flag: "true",
    data: JSON.stringify({ a: 1 }),
    d: "2026-12-27",
    q: "x",
  });
  const DECLARED: NormalizedInputField[] = [
    { key: "n", type: "number", required: false },
    { key: "flag", type: "boolean", required: false },
    { key: "data", type: "json", required: false },
    { key: "d", type: "date", required: false },
    q,
  ];

  it("webhook 形态的值按入口归一的规则转回：数字串 → 数字、true 串 → 布尔、容器文本 → 容器、日期串 → 归一后的日期、字符串照旧", () => {
    expect(rerunInputsOf(DECLARED, WEBHOOK_ROW)).toEqual({
      n: 1,
      flag: true,
      data: { a: 1 },
      d: "2026-12-27",
      q: "x",
    });
  });

  it("只声明数字字段、行是 {n: 1 的文本}：出（回对象，n 是数字 1）", () => {
    expect(rerunInputsOf([field("n")], '{"n":"1"}')).toEqual({ n: 1 });
  });

  it("转不回的不算：{n: abc} → null；{flag: 1} → null", () => {
    expect(rerunInputsOf([field("n")], '{"n":"abc"}')).toBeNull();
    expect(rerunInputsOf([field("flag")], '{"flag":"1"}')).toBeNull();
  });

  it("空串不算、不被默认值顶上：字段 n 的 default 是 7、行是 {n: 空串} → null", () => {
    const n7: NormalizedInputField = {
      key: "n",
      type: "number",
      required: false,
      default: 7,
    };
    expect(rerunInputsOf([n7], '{"n":""}')).toBeNull();
  });

  it("没在载荷里的声明字段不补默认值：行是 {q: x}、另声明带默认值的 n，回的对象里没有 n 这个键", () => {
    expect(rerunInputsOf([q, field("n")], '{"q":"x"}')).toEqual({ q: "x" });
  });

  it("字符串字段遇上数字值（旧运行行）：与 normalizeGraphInputs 的结论相同（规则单份，不在测试里另猜）", () => {
    const expected = normalizeGraphInputs([q], { q: 123 });
    const actual = rerunInputsOf([q], '{"q":123}');
    if (!expected.ok) {
      expect(actual).toBeNull();
      return;
    }
    expect(actual?.q).toBe(expected.inputs.q);
  });
});

describe("newPresetId", () => {
  it("p_ 加 12 位十六进制，两次不同", () => {
    const first = newPresetId();
    expect(first).toMatch(/^p_[0-9a-f]{12}$/);
    expect(newPresetId()).not.toBe(first);
  });
});

describe("mapRunPresetError", () => {
  const t = (key: string, opts?: Record<string, unknown>) =>
    `${key}${opts ? `:${JSON.stringify(opts)}` : ""}`;

  it("两个业务码各有文案（去壳后匹配）；其余走 mapIpcError", () => {
    expect(
      mapRunPresetError(
        new Error(
          "Error invoking remote method 'x': Error: GRAPH_PRESET_LIMIT",
        ),
        t,
      ),
    ).toBe('chat:orchestration.drawer.presetLimit:{"limit":20}');
    expect(mapRunPresetError(new Error("GRAPH_PRESET_INVALID"), t)).toBe(
      "chat:orchestration.drawer.presetInvalid",
    );
    expect(mapRunPresetError(new Error("graph 7 not found"), t)).toBe(
      "graph 7 not found",
    );
  });
});

describe("两处常量与文案键", () => {
  it("预设上限与名称上限：两处字面量相等", () => {
    expect(PRESET_LIMIT).toBe(MAIN_LIMIT);
    expect(PRESET_NAME_LIMIT).toBe(MAIN_NAME_LIMIT);
  });

  it("输入记忆的文案键两份语言包都有、不是空串", () => {
    for (const key of [
      "presetLimit",
      "presetInvalid",
      "presetSaved",
      "presetDeleted",
      "presetLabel",
      "presetPlaceholder",
      "presetLastInput",
      "presetSave",
      "presetDelete",
      "presetLimitHint",
      "presetSaveTitle",
      "presetNameLabel",
      "presetNamePlaceholder",
      "presetDeleteTitle",
      "presetDeleteDesc",
      "rerunWithInput",
      "inputLoaded",
      "resumeSent",
    ] as const) {
      expect(zh.orchestration.drawer[key]).toBeTruthy();
      expect(en.orchestration.drawer[key]).toBeTruthy();
    }
    // 续跑失败那一句在 orchestration.resumeRun 下（与 drawer 同级；终审修复加的键）
    expect(zh.orchestration.resumeRun.failed).toBeTruthy();
    expect(en.orchestration.resumeRun.failed).toBeTruthy();
  });
});
