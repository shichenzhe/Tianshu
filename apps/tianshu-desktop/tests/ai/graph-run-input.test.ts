/**
 * 试运行输入表单的纯函数（工作流列表第 2 批，自试运行弹窗原样挪出）：字段清单、
 * 缺省值、判满、载荷构造。
 */
import { describe, expect, it } from "vitest";
import { parseInputSchema } from "../../src-react/domains/ai/orchestration/api/graph.schema";
import {
  fieldFilled,
  fieldsOfGraphJson,
  initialValuesOf,
  inputsComplete,
  parseJsonContainer,
  resolvedFieldsOf,
  runInputsOf,
} from "../../src-react/domains/ai/orchestration/lib/graph-run-input";

/** 原始 inputSchema → 字段（与弹窗、抽屉走同一个归一入口） */
const fieldsOf = (raw: Record<string, unknown>) => parseInputSchema(raw);

describe("runInputsOf 载荷构造", () => {
  it("只带填了的字段：可选的空串不上送，0 与 false 照送", () => {
    const fields = fieldsOf({
      q: { type: "string", required: false },
      n: { type: "number", required: false },
      b: { type: "boolean", required: false },
    });
    expect(runInputsOf(fields, { q: "", n: 0, b: false })).toEqual({
      n: 0,
      b: false,
    });
  });

  it("json 字段 parse 成容器上送；非法 JSON 文本按没填处理，不上送", () => {
    const [field] = fieldsOf({ p: { type: "json", required: true } });
    expect(runInputsOf([field], { p: '{"a":1,"l":[1,2]}' })).toEqual({
      p: { a: 1, l: [1, 2] },
    });
    expect(runInputsOf([field], { p: "{a:1}" })).toEqual({});
  });
});

describe("inputsComplete 判满", () => {
  it("工作空间没选 → 不满；必填缺值 → 不满；都齐了 → 满", () => {
    const fields = fieldsOf({ q: { type: "string", required: true } });
    expect(inputsComplete(fields, { q: "hi" }, null)).toBe(false);
    expect(inputsComplete(fields, { q: "  " }, 3)).toBe(false);
    expect(inputsComplete(fields, { q: "hi" }, 3)).toBe(true);
  });
});

describe("缺省值", () => {
  it("布尔缺省 false；json 容器缺省预填为紧凑 JSON 文本；date 的 today 展开为当天", () => {
    const today = new Date().toISOString().slice(0, 10);
    const fields = fieldsOf({
      b: { type: "boolean", required: false },
      p: { type: "json", required: false, default: { a: 1 } },
      d: { type: "date", required: false, default: "today" },
      s: { type: "string", required: false },
    });
    expect(initialValuesOf(fields)).toEqual({
      b: false,
      p: '{"a":1}',
      d: today,
      s: "",
    });
  });
});

describe("fieldsOfGraphJson / resolvedFieldsOf / parseJsonContainer / fieldFilled", () => {
  it("库内 graphJson → 字段清单；没有 inputSchema 或 JSON 坏了按无变量", () => {
    expect(fieldsOfGraphJson('{"inputSchema":{"q":"x"},"nodes":[]}')).toEqual([
      { key: "q", type: "string", required: true },
    ]);
    expect(fieldsOfGraphJson('{"nodes":[]}')).toEqual([]);
    expect(fieldsOfGraphJson("not json")).toEqual([]);
  });

  it("给了 fields 原样返回（同一个引用）；只给 variables 按必填 string 字段兜底", () => {
    const fields = fieldsOf({ q: { type: "string", required: false } });
    expect(resolvedFieldsOf(fields)).toBe(fields);
    expect(resolvedFieldsOf(undefined, ["a", "b"])).toEqual([
      { key: "a", type: "string", required: true },
      { key: "b", type: "string", required: true },
    ]);
  });

  it("parseJsonContainer：空串 / 标量 / 非法 → null；对象与数组 → 容器", () => {
    expect(parseJsonContainer("  ")).toBeNull();
    expect(parseJsonContainer("42")).toBeNull();
    expect(parseJsonContainer("true")).toBeNull();
    expect(parseJsonContainer("{a:1}")).toBeNull();
    expect(parseJsonContainer('[1,{"k":"v"}]')).toEqual([1, { k: "v" }]);
  });

  it("fieldFilled：boolean 恒有值；number 接受数值或可转的数字串；json 须可 parse 为容器", () => {
    const [b, n, j] = fieldsOf({
      b: { type: "boolean", required: true },
      n: { type: "number", required: true },
      j: { type: "json", required: true },
    });
    expect(fieldFilled(b, false)).toBe(true);
    expect(fieldFilled(n, "12")).toBe(true);
    expect(fieldFilled(n, "x")).toBe(false);
    expect(fieldFilled(n, "")).toBe(false);
    expect(fieldFilled(j, "[1]")).toBe(true);
    expect(fieldFilled(j, "1")).toBe(false);
  });
});
