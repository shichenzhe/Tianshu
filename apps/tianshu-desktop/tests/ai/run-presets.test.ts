/**
 * 运行输入记忆的纯函数（工作流列表第 3 批）：上送载荷 → 表单态、运行行 inputJson 的
 * 防御性解析、预设 id、错误映射、两处常量与文案键。不渲染组件。
 * 执行日开关（第 3 批终审修复）：带出上次输入与载入预设时，默认值是 today 的日期字段
 * 取当天而不是载荷里的。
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
import type { NormalizedInputField } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import { initialValuesOf } from "../../src-react/domains/ai/orchestration/lib/graph-run-input";
import {
  PRESET_LIMIT,
  PRESET_NAME_LIMIT,
  formValuesOf,
  mapRunPresetError,
  newPresetId,
  parseRunInputs,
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
