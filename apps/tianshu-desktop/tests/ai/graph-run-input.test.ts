/**
 * 试运行输入表单的纯函数（工作流列表第 2 批，自试运行弹窗原样挪出）：字段清单、
 * 缺省值、判满、载荷构造。
 * 执行日（工作流列表第 3 批终审修复）：date 的 today 按本地日期算；与共享包入口
 * 归一的缺省值对同一个时刻给出同一个日期（渲染层与主进程代码各留一份实现，这里
 * 钉住两份相等）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeGraphInputs,
  parseInputSchema,
} from "../../src-react/domains/ai/orchestration/api/graph.schema";
import {
  fieldFilled,
  fieldsOfGraphJson,
  initialValuesOf,
  inputsComplete,
  parseJsonContainer,
  resolvedFieldsOf,
  runInputsOf,
} from "../../src-react/domains/ai/orchestration/lib/graph-run-input";

// 「执行日」用例要把时区定在东八区：用的是一个 UTC 日期与本地日期不是同一天的
// 时刻，定住时区才在任意时区的机器上都有判别力。Node 认运行时赋值的 TZ（赋值
// 之后 new Date() 即按新时区换算）；vitest 缺省 forks 池每个测试文件一个新进程，
// 不会外泄到别的文件。放在 vi.hoisted 里是为了先于 import 求值
vi.hoisted(() => {
  process.env.TZ = "Asia/Shanghai";
});

/** 原始 inputSchema → 字段（与弹窗、抽屉走同一个归一入口） */
const fieldsOf = (raw: Record<string, unknown>) => parseInputSchema(raw);

/** 本地日历日 yyyy-MM-dd（与实现同一口径的期望值） */
const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;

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
  afterEach(() => {
    vi.useRealTimers();
  });

  it("布尔缺省 false；json 容器缺省预填为紧凑 JSON 文本；date 的 today 展开为当天", () => {
    const today = localDate(new Date());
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

  it("date 的 today 按本地日期算：东八区零点半 UTC 日期还是昨天，缺省值已是今天", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T16:30:00Z"));
    const fields = fieldsOf({
      d: { type: "date", required: false, default: "today" },
    });
    expect(initialValuesOf(fields)).toEqual({ d: "2026-12-27" });
  });

  it("两份执行日对同一个时刻给出同一个日期：渲染层缺省值与共享包入口归一（跨日边界前后各两个时刻）", () => {
    vi.useFakeTimers();
    for (const instant of [
      "2026-12-26T15:59:00Z",
      "2026-12-26T16:00:00Z",
      "2026-12-27T02:30:00Z",
      "2026-12-27T23:30:00Z",
    ]) {
      vi.setSystemTime(new Date(instant));
      const fields = fieldsOf({
        d: { type: "date", required: false, default: "today" },
      });
      const expected = localDate(new Date(instant));
      expect(initialValuesOf(fields), instant).toEqual({ d: expected });
      expect(normalizeGraphInputs(fields, {}), instant).toEqual({
        ok: true,
        inputs: { d: expected },
      });
    }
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
