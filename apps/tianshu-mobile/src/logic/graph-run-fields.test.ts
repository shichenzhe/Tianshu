/**
 * 图试运行输入面纯函数（输入记忆批）：字段清单解析（core parseInputSchema
 * 单源）、回填初值（上次输入 > default，date "today" 按本地日历日展开）、
 * 提交载荷构造（boolean 恒送；json 须可 parse 容器否则按没填）、提交前
 * 校验。桌面蓝本 graph-run-input.ts 同语义，移动端各留一份（值模型为
 * 表单文本串 Record<string,string>，wire 照旧全串）。
 */
import { describe, expect, it, vi } from "vitest";

import {
  fieldsOfGraphJson,
  firstIssueOf,
  initialValueOf,
  runPayloadOf,
  type InputField,
} from "./graph-run-fields";

// 执行日 "today" 的非 UTC 钉法（桌面同款）：进程 TZ 钉东八区 + 假时钟，
// 2026-12-29T16:30Z = 上海 12-30 00:30——UTC 日历日是 29，本地是 30
vi.hoisted(() => {
  process.env.TZ = "Asia/Shanghai";
});

describe("fieldsOfGraphJson", () => {
  it("graphJson 的 inputSchema → 归一字段清单（core parseInputSchema 单源）", () => {
    const graphJson = JSON.stringify({
      inputSchema: {
        city: "string",
        limit: { type: "number" },
        ok: { type: "boolean", default: true },
        when: { type: "date", default: "today" },
        kind: {
          type: "enum",
          enumValues: ["a", "b"],
          required: false,
          description: "种类",
        },
        "field-name": "string",
      },
    });
    const fields = fieldsOfGraphJson(graphJson);
    expect(fields.map((f) => f.key)).toEqual([
      "city",
      "limit",
      "ok",
      "when",
      "kind",
      "field-name",
    ]);
    expect(fields[0]).toEqual({ key: "city", type: "string", required: true });
    const kind = fields[4];
    expect(kind.required).toBe(false);
    expect(kind.enumValues).toEqual(["a", "b"]);
    expect(kind.description).toBe("种类");
  });

  it("JSON 坏档 / 缺 inputSchema → 空清单（不抛）", () => {
    expect(fieldsOfGraphJson("{oops")).toEqual([]);
    expect(
      fieldsOfGraphJson(JSON.stringify({ nodes: [] })).map((f) => f.key),
    ).toEqual([]);
  });
});

describe("initialValueOf", () => {
  it("上次输入优先于 default（原样字符串，含 json 文本）", () => {
    const field: InputField = { key: "city", type: "string", required: true };
    expect(initialValueOf(field, { city: "上海" })).toBe("上海");
    const json: InputField = { key: "data", type: "json", required: true };
    expect(initialValueOf(json, { data: '{"x":1}' })).toBe('{"x":1}');
  });

  it("default 展开：number/boolean 转串；json 容器 → 紧凑 JSON 文本", () => {
    expect(
      initialValueOf({ key: "n", type: "number", required: true, default: 42 }),
    ).toBe("42");
    expect(
      initialValueOf({
        key: "b",
        type: "boolean",
        required: true,
        default: true,
      }),
    ).toBe("true");
    expect(
      initialValueOf({
        key: "d",
        type: "json",
        required: true,
        default: { a: 1 },
      }),
    ).toBe('{"a":1}');
    expect(initialValueOf({ key: "s", type: "string", required: true })).toBe(
      "",
    );
    expect(initialValueOf({ key: "b2", type: "boolean", required: true })).toBe(
      "false",
    );
    // 标量 json default 与桌面同款按没配处理
    expect(
      initialValueOf({ key: "j2", type: "json", required: true, default: 3 }),
    ).toBe("");
  });
});

describe("initialValueOf 执行日 today（非 UTC 钉）", () => {
  it("date default today → 本地（进程时区）日历日，不是 UTC 日", () => {
    vi.setSystemTime(new Date("2026-12-29T16:30:00Z"));
    try {
      expect(
        initialValueOf({
          key: "when",
          type: "date",
          required: true,
          default: "today",
        }),
      ).toBe("2026-12-30");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("runPayloadOf", () => {
  const fields: InputField[] = [
    { key: "city", type: "string", required: true },
    { key: "limit", type: "number", required: true },
    { key: "ok", type: "boolean", required: true },
    { key: "kind", type: "enum", required: false, enumValues: ["a", "b"] },
    { key: "data", type: "json", required: true },
  ];

  it("有值字段入载荷（裁空白）；空串不入", () => {
    expect(
      runPayloadOf(fields, {
        city: "  北京  ",
        limit: "",
        ok: "false",
        kind: "",
        data: "",
      }),
    ).toEqual({ city: "北京", ok: "false" });
  });

  it("boolean 恒送（桌面 fieldFilled 同语义）；number 可载数值串才送", () => {
    expect(
      runPayloadOf(fields, {
        city: "",
        limit: "3.14",
        ok: "true",
        kind: "",
        data: "",
      }),
    ).toEqual({ limit: "3.14", ok: "true" });
    expect(
      runPayloadOf(fields, {
        city: "",
        limit: "abc",
        ok: "false",
        kind: "",
        data: "",
      }),
    ).toEqual({ ok: "false" });
  });

  it("json：可 parse 为容器才送（原样文本）；标量/非法按没填", () => {
    expect(
      runPayloadOf(fields, {
        city: "",
        limit: "",
        ok: "false",
        kind: "",
        data: ' {"x":[1,2]} ',
      }),
    ).toEqual({ ok: "false", data: '{"x":[1,2]}' });
    expect(
      runPayloadOf(fields, {
        city: "",
        limit: "",
        ok: "false",
        kind: "",
        data: "3",
      }),
    ).toEqual({ ok: "false" });
    expect(
      runPayloadOf(fields, {
        city: "",
        limit: "",
        ok: "false",
        kind: "",
        data: "{oops",
      }),
    ).toEqual({ ok: "false" });
  });
});

describe("firstIssueOf", () => {
  // required 经 parseInputSchema 物化（缺省 true），手写夹具须显式带
  const fields: InputField[] = [
    { key: "city", type: "string", required: true },
    { key: "kind", type: "enum", required: false, enumValues: ["a", "b"] },
    { key: "data", type: "json", required: false },
  ];

  it("必填缺值报首项（字段声明序）；选填缺值不报", () => {
    expect(firstIssueOf(fields, { city: "", kind: "", data: "" })).toEqual({
      key: "city",
      code: "required",
    });
    expect(firstIssueOf(fields, { city: "x", kind: "", data: "" })).toBeNull();
  });

  it("json 文本非容器报 invalidJson（选填也报——用户填了就有值意图）", () => {
    expect(
      firstIssueOf(fields, { city: "x", kind: "", data: "{oops" }),
    ).toEqual({
      key: "data",
      code: "invalidJson",
    });
  });

  it("boolean 恒有值；date 可解析串不算缺", () => {
    expect(
      firstIssueOf(
        [
          { key: "ok", type: "boolean", required: true },
          { key: "when", type: "date", required: true },
        ],
        { ok: "false", when: "2026-12-30" },
      ),
    ).toBeNull();
  });
});
