/**
 * 配置草稿纯函数（DR 批3 Task 8，lib/case-config.ts；规格 DR45、DR73，裁定
 * B3-12）：库里的 configJson 文本 ↔ 宽松形态的草稿（数值字段是字符串、表格
 * 行带稳定 id）。往返与「没动过不发」的断言都落在归一后的 JSON 文本上
 * （normalizeConfigJson——键序不同算相同），不钉键序。
 * 夹具是手写的（.ts 测试不在类型检查门内，缺字段工具不会报）。
 */ import { describe, expect, it } from "vitest";
import {
  VIEWPORT_PRESETS,
  aiReviewEnabled,
  configDraftFromJson,
  configDraftToJson,
  configJsonToWire,
  emptyConfigDraft,
  harReplayEnabled,
  newRowId,
  normalizeConfigJson,
  stepScreenshotsEnabled,
  validateConfigDraft,
  type CaseConfigDraft,
  type ConfigNetMockRow,
  type ConfigVarRow,
} from "../../src-react/domains/ai/uitest/lib/case-config";

/** 九键全量（core schema.test.ts「全字段往返等值」的样例，含 stepScreenshots） */
const FULL_JSON = JSON.stringify({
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
});

/** 表单新加的变量行同款：名称空、一个空值框、单值形态（isArray false） */
const varRow = (patch: Partial<ConfigVarRow> = {}): ConfigVarRow => ({
  id: newRowId(),
  name: "",
  values: [""],
  isArray: false,
  ...patch,
});

/** 表单「添加规则」的新行同款：行为「返回」、状态码缺省 200 */
const mockRow = (patch: Partial<ConfigNetMockRow> = {}): ConfigNetMockRow => ({
  id: newRowId(),
  urlPattern: "",
  method: "",
  mode: "respond",
  status: "200",
  body: "",
  delayMs: "",
  abortMode: "connectionrefused",
  times: "",
  extra: {},
  ...patch,
});

/** 读出再写回，归一后的文本 */
const roundTrip = (json: string) =>
  normalizeConfigJson(configDraftToJson(configDraftFromJson(json)));

describe("configDraftFromJson（读）", () => {
  it("行 id 是确定的：同一份 JSON 解两次深等（变量行按名称、规则行按下标）", () => {
    expect(configDraftFromJson(FULL_JSON)).toEqual(
      configDraftFromJson(FULL_JSON),
    );
    const draft = configDraftFromJson(FULL_JSON);
    expect(draft.vars.map((row) => row.id)).toEqual(["var:env", "var:ids"]);
    expect(draft.netMocks.map((row) => row.id)).toEqual(["mock:0", "mock:1"]);
  });

  it("没有配置：null 与空串都等于空草稿；空草稿写回归一后是 null", () => {
    expect(configDraftFromJson(null)).toEqual(emptyConfigDraft());
    expect(configDraftFromJson("")).toEqual(emptyConfigDraft());
    expect(
      normalizeConfigJson(configDraftToJson(emptyConfigDraft())),
    ).toBeNull();
  });

  it("往返：九键全量归一后等于原 JSON；读出的草稿各字段对得上", () => {
    expect(roundTrip(FULL_JSON)).toBe(normalizeConfigJson(FULL_JSON));
    const draft = configDraftFromJson(FULL_JSON);
    expect(draft).toMatchObject({
      stopOnFailure: false,
      retryCount: "2",
      stepScreenshots: true,
      harReplay: true,
      viewportPreset: "1440x900",
      viewportWidth: "1440",
      viewportHeight: "900",
      locale: "en-US",
      timezone: "Asia/Shanghai",
      extra: {},
      brokenRaw: null,
    });
    expect(
      draft.vars.map((row) => [row.name, row.values, row.isArray]),
    ).toEqual([
      ["env", ["staging"], false],
      ["ids", ["a", "b"], true],
    ]);
    expect(draft.datasets).toEqual({
      columns: ["user", "pass"],
      rows: [["u1", "p1"]],
    });
    expect(draft.netMocks).toEqual([
      {
        id: "mock:0",
        urlPattern: "https://api.example.com/**/list",
        method: "GET",
        mode: "respond",
        status: "200",
        body: "{}",
        delayMs: "",
        abortMode: "connectionrefused",
        times: "3",
        extra: {},
      },
      {
        id: "mock:1",
        urlPattern: "https://api.example.com/flaky",
        method: "",
        mode: "abort",
        status: "",
        body: "",
        delayMs: "",
        abortMode: "timeout",
        times: "",
        extra: {},
      },
    ]);
  });

  it("未知键透传：extra.futureKey 在；往返后还在", () => {
    const json = '{"futureKey":{"a":1},"retryCount":1}';
    const draft = configDraftFromJson(json);
    expect(draft.extra).toEqual({ futureKey: { a: 1 } });
    expect(draft.retryCount).toBe("1");
    expect(roundTrip(json)).toBe(normalizeConfigJson(json));
  });

  it("坏输入一：不是 JSON——brokenRaw 是原文，其余字段同空草稿", () => {
    const draft = configDraftFromJson("{oops");
    expect(draft.brokenRaw).toBe("{oops");
    expect({ ...draft, brokenRaw: null }).toEqual(emptyConfigDraft());
  });

  it("坏输入二：schema 不合法——brokenRaw 是原文", () => {
    const draft = configDraftFromJson('{"retryCount":9}');
    expect(draft.brokenRaw).toBe('{"retryCount":9}');
    expect({ ...draft, brokenRaw: null }).toEqual(emptyConfigDraft());
  });

  it("坏输入三：顶层不是对象——同上", () => {
    const draft = configDraftFromJson("[1]");
    expect(draft.brokenRaw).toBe("[1]");
    expect({ ...draft, brokenRaw: null }).toEqual(emptyConfigDraft());
  });

  it("值是数组的变量：list 行两个值、one 行一个值；往返一致", () => {
    const json = '{"vars":{"list":["a","b"],"one":"x"}}';
    const draft = configDraftFromJson(json);
    const byName = Object.fromEntries(
      draft.vars.map((row) => [row.name, [row.values, row.isArray]]),
    );
    expect(byName).toEqual({
      list: [["a", "b"], true],
      one: [["x"], false],
    });
    expect(roundTrip(json)).toBe(normalizeConfigJson(json));
  });

  it("单元素数组的变量原样往返：isArray 记住「这是数组」；没动过不发", () => {
    const json = '{"vars":{"ids":["only"],"one":"x"}}';
    const draft = configDraftFromJson(json);
    expect(draft.vars.map((row) => [row.name, row.isArray])).toEqual([
      ["ids", true],
      ["one", false],
    ]);
    expect(roundTrip(json)).toBe(normalizeConfigJson(json));
    expect(configJsonToWire(draft, json)).toBeUndefined();
  });

  it("规则行里表单不出的子键透传：往返等值、没动过不发", () => {
    const json =
      '{"netMocks":[{"urlPattern":"**/x","method":"GET","respond":{"status":200,"headers":{"a":"b"},"body":"eHg=","bodyBase64":true,"future":1},"note":"keep"}]}';
    expect(roundTrip(json)).toBe(normalizeConfigJson(json));
    expect(configJsonToWire(configDraftFromJson(json), json)).toBeUndefined();
  });

  it('规则行的延时读路径（终审修复波 C-07）：respond.delayMs 150 读进草稿是 "150"，往返等值、没动过不发', () => {
    const json =
      '{"netMocks":[{"urlPattern":"**/x","respond":{"status":200,"delayMs":150,"body":"{}"}}]}';
    const draft = configDraftFromJson(json);
    expect(draft.netMocks[0]).toMatchObject({
      id: "mock:0",
      mode: "respond",
      status: "200",
      delayMs: "150",
      body: "{}",
    });
    expect(roundTrip(json)).toBe(normalizeConfigJson(json));
    expect(configJsonToWire(draft, json)).toBeUndefined();
  });

  it("数据集的列：按首次出现的顺序收齐，源里缺的格是 undefined；往返一致", () => {
    const json = '{"datasets":[{"b":"1","a":"2"},{"a":"3"}]}';
    const draft = configDraftFromJson(json);
    expect(draft.datasets).toEqual({
      columns: ["b", "a"],
      rows: [
        ["1", "2"],
        [undefined, "3"],
      ],
    });
    expect(roundTrip(json)).toBe(normalizeConfigJson(json));
  });

  it("视口预设：命中预设给 <宽>x<高>，不命中给 custom 并带宽高；两种都往返等值", () => {
    const presetJson = '{"viewport":{"width":1280,"height":720}}';
    const preset = configDraftFromJson(presetJson);
    expect(preset.viewportPreset).toBe("1280x720");
    expect(roundTrip(presetJson)).toBe(normalizeConfigJson(presetJson));
    const customJson = '{"viewport":{"width":1000,"height":700}}';
    const custom = configDraftFromJson(customJson);
    expect(custom.viewportPreset).toBe("custom");
    expect(custom.viewportWidth).toBe("1000");
    expect(custom.viewportHeight).toBe("700");
    expect(roundTrip(customJson)).toBe(normalizeConfigJson(customJson));
  });
});

describe("normalizeConfigJson（归一）", () => {
  it("null、空串、{}、纯空白回 null", () => {
    expect(normalizeConfigJson(null)).toBeNull();
    expect(normalizeConfigJson("")).toBeNull();
    expect(normalizeConfigJson("{}")).toBeNull();
    expect(normalizeConfigJson("  ")).toBeNull();
  });

  it("已知键的空容器当没设置：vars {}、datasets []、netMocks [] 归一后与 {} 等价", () => {
    expect(normalizeConfigJson('{"vars":{}}')).toBeNull();
    expect(normalizeConfigJson('{"datasets":[]}')).toBeNull();
    expect(normalizeConfigJson('{"netMocks":[]}')).toBeNull();
    expect(
      normalizeConfigJson('{"vars":{},"datasets":[],"netMocks":[]}'),
    ).toBeNull();
    expect(normalizeConfigJson('{"vars":{},"retryCount":1}')).toBe(
      normalizeConfigJson('{"retryCount":1}'),
    );
    // 未知键的空容器不剥——它不归这个表单管
    expect(normalizeConfigJson('{"future":{}}')).toBe('{"future":{}}');
  });

  it("键序不同算相同：归一后相等", () => {
    expect(normalizeConfigJson('{"a":1,"b":2}')).toBe(
      normalizeConfigJson('{"b":2,"a":1}'),
    );
  });

  it("解析不了的回原文", () => {
    expect(normalizeConfigJson("{oops")).toBe("{oops");
  });
});

describe("configDraftToJson（写）", () => {
  it("全空的行丢弃：名称与值都空的变量行、地址与其余都空的规则行不进 JSON，也不报错", () => {
    const draft = emptyConfigDraft();
    draft.vars = [
      varRow({ values: ["", ""] }),
      varRow({ values: [] }),
      varRow({ name: "keep", values: ["v"] }),
    ];
    draft.netMocks = [
      mockRow(),
      mockRow({ mode: "abort", status: "" }),
      mockRow({ urlPattern: "**/x" }),
    ];
    expect(validateConfigDraft(draft)).toEqual([]);
    expect(normalizeConfigJson(configDraftToJson(draft))).toBe(
      normalizeConfigJson(
        '{"vars":{"keep":"v"},"netMocks":[{"urlPattern":"**/x","respond":{"status":200}}]}',
      ),
    );
  });

  it("只选了中断方式的规则不算空行（终审修复波 C-02）：地址空 → 校验报 mockUrlRequired、写回不被静默丢；中断方式是缺省值的仍算空行", () => {
    const draft = emptyConfigDraft();
    const chosen = mockRow({ mode: "abort", abortMode: "timeout" });
    draft.netMocks = [chosen, mockRow({ mode: "abort", status: "" })];
    expect(validateConfigDraft(draft)).toEqual([
      { rowId: chosen.id, messageKey: "uitest:config.issue.mockUrlRequired" },
    ]);
    expect(JSON.parse(configDraftToJson(draft))).toEqual({
      netMocks: [{ urlPattern: "", abort: "timeout" }],
    });
  });

  it("空草稿写回是 {}；未设置不落键——写了才落", () => {
    expect(configDraftToJson(emptyConfigDraft())).toBe("{}");
    const draft = emptyConfigDraft();
    draft.stopOnFailure = false;
    draft.retryCount = "2";
    draft.harReplay = true;
    draft.stepScreenshots = true;
    draft.locale = " en-US ";
    draft.timezone = "Asia/Shanghai";
    expect(normalizeConfigJson(configDraftToJson(draft))).toBe(
      normalizeConfigJson(
        '{"stopOnFailure":false,"retryCount":2,"harReplay":true,"stepScreenshots":true,"locale":"en-US","timezone":"Asia/Shanghai"}',
      ),
    );
    const blank = emptyConfigDraft();
    blank.retryCount = "";
    blank.locale = "   ";
    expect(configDraftToJson(blank)).toBe("{}");
  });

  it("视口：default 不落；预设落预设的尺寸（宽高字段不参与）；自定义落宽高", () => {
    const draft = emptyConfigDraft();
    draft.viewportPreset = "1440x900";
    expect(JSON.parse(configDraftToJson(draft))).toEqual({
      viewport: { width: 1440, height: 900 },
    });
    draft.viewportPreset = "custom";
    draft.viewportWidth = "1000";
    draft.viewportHeight = "700";
    expect(JSON.parse(configDraftToJson(draft))).toEqual({
      viewport: { width: 1000, height: 700 },
    });
  });

  it("变量：isArray 或填了多个值落非空值组成的数组，否则落第一个非空值的字符串；没填的空框不写", () => {
    const draft = emptyConfigDraft();
    draft.vars = [
      varRow({ name: "one", values: ["x", ""] }),
      varRow({ name: "many", values: ["", "a", "b"], isArray: true }),
      varRow({ name: "single", values: ["only"], isArray: true }),
      // isArray 没置上却填了两个值（终审修复波 C-11）：落数组，不再只落第一个——
      // 只落第一个等于静默丢一个值
      varRow({ name: "forgot", values: ["a", "b"] }),
      // isArray 没置上、非空值只有一个（另一个是没填的空框）：落字符串
      varRow({ name: "padded", values: ["", "c"] }),
    ];
    expect(JSON.parse(configDraftToJson(draft))).toEqual({
      vars: {
        one: "x",
        many: ["a", "b"],
        single: ["only"],
        forgot: ["a", "b"],
        padded: "c",
      },
    });
  });

  it("数据集：空名列去掉；缺的格（undefined）写回时省略这个键，表单清空的格（空串）照写", () => {
    const draft = emptyConfigDraft();
    draft.datasets = {
      columns: ["b", "", "a"],
      rows: [["1"], ["2", "3", "4"], ["", undefined, "5"]],
    };
    expect(JSON.parse(configDraftToJson(draft))).toEqual({
      datasets: [{ b: "1" }, { b: "2", a: "4" }, { b: "", a: "5" }],
    });
    draft.datasets = { columns: ["", ""], rows: [["x"]] };
    expect(configDraftToJson(draft)).toBe("{}");
  });

  it("数据集全空的行（每格都是 undefined）写回时丢掉；有一格是空串或别的值的行照旧保留；只剩全空的行时 datasets 不落键", () => {
    const draft = emptyConfigDraft();
    draft.datasets = {
      columns: ["a", "b"],
      rows: [
        [undefined, undefined],
        ["", undefined],
        [undefined, "x"],
      ],
    };
    expect(JSON.parse(configDraftToJson(draft))).toEqual({
      datasets: [{ a: "" }, { b: "x" }],
    });
    // 表单「添加一行」后没填就保存：不会写出一个让用例多跑一遍的 {}
    draft.datasets = { columns: ["a"], rows: [[undefined]] };
    expect(configDraftToJson(draft)).toBe("{}");
    // 值只填在没起名的列下：那一列写回时本就去掉，这一行同样一个键都不剩
    draft.datasets = { columns: ["", "a"], rows: [["x", undefined]] };
    expect(configDraftToJson(draft)).toBe("{}");
  });

  it("规则行：方法任意不落、响应体空不落；延时 0、次数 1 照落", () => {
    const draft = emptyConfigDraft();
    draft.netMocks = [
      mockRow({ urlPattern: "**/x", delayMs: "0", times: "1" }),
      mockRow({ urlPattern: "**/y", method: "POST", mode: "abort" }),
    ];
    expect(JSON.parse(configDraftToJson(draft))).toEqual({
      netMocks: [
        { urlPattern: "**/x", respond: { status: 200, delayMs: 0 }, times: 1 },
        { urlPattern: "**/y", method: "POST", abort: "connectionrefused" },
      ],
    });
  });

  it('键名是 "__proto__" 的未知键 / 变量 / 列照常落（只对 lib 成立——写回的文本里有它；运行时 core 的 zod 会把这个键剥掉，C-03 的格式校验 ^\\w+$ 对下划线放行）', () => {
    const draft = emptyConfigDraft();
    draft.extra = JSON.parse('{"__proto__":{"x":1}}');
    draft.vars = [varRow({ name: "__proto__", values: ["p"] })];
    draft.datasets = { columns: ["__proto__"], rows: [["c"]] };
    expect(JSON.parse(configDraftToJson(draft))).toEqual(
      JSON.parse(
        '{"__proto__":{"x":1},"vars":{"__proto__":"p"},"datasets":[{"__proto__":"c"}]}',
      ),
    );
    expect(Object.getPrototypeOf(draft.extra)).toBe(Object.prototype);
  });
});

describe("configJsonToWire（保存时发不发）", () => {
  it("坏输入下保存不清配置：三种坏草稿都不发", () => {
    for (const raw of ["{oops", '{"retryCount":9}', "[1]"]) {
      expect(configJsonToWire(configDraftFromJson(raw), raw)).toBeUndefined();
    }
  });

  it("没动过不发：库内值解出的草稿、库内 null 配空草稿，都是 undefined", () => {
    const saved = '{"retryCount":1}';
    expect(configJsonToWire(configDraftFromJson(saved), saved)).toBeUndefined();
    expect(configJsonToWire(emptyConfigDraft(), null)).toBeUndefined();
  });

  it("库内是只有空容器的配置（草稿表达不了的形态）：没动过也不发", () => {
    const saved = '{"vars":{},"datasets":[],"netMocks":[]}';
    expect(configJsonToWire(configDraftFromJson(saved), saved)).toBeUndefined();
    expect(
      configJsonToWire(emptyConfigDraft(), '{"netMocks":[]}'),
    ).toBeUndefined();
  });

  it("比较基准是库内值的草稿往返文本：显式写了缺省值的键，没动过不发", () => {
    for (const saved of [
      '{"harReplay":false,"retryCount":0,"locale":""}',
      '{"stopOnFailure":true}',
      '{"stepScreenshots":false,"timezone":""}',
      '{"locale":" en-US "}',
      '{"datasets":[{"a":"1"},{}]}',
    ]) {
      expect(
        configJsonToWire(configDraftFromJson(saved), saved),
      ).toBeUndefined();
    }
  });

  it('库内写了缺省值、草稿改了才发：{"harReplay":false} 打开开关发 {"harReplay":true}；{"retryCount":0} 改成 "1" 发 {"retryCount":1}', () => {
    const off = configDraftFromJson('{"harReplay":false}');
    off.harReplay = true;
    expect(configJsonToWire(off, '{"harReplay":false}')).toBe(
      '{"harReplay":true}',
    );
    const zero = configDraftFromJson('{"retryCount":0}');
    zero.retryCount = "1";
    expect(configJsonToWire(zero, '{"retryCount":0}')).toBe('{"retryCount":1}');
  });

  it("库内混着缺省键与真配置、草稿清空：发 null（清掉缺省键本身不算动）", () => {
    const saved = '{"harReplay":false,"retryCount":1}';
    expect(configJsonToWire(configDraftFromJson(saved), saved)).toBeUndefined();
    const draft = configDraftFromJson(saved);
    draft.retryCount = "0";
    expect(configJsonToWire(draft, saved)).toBeNull();
  });

  it("库内值解析不了时比较基准是原文：粘贴导入替换它要发；导入成空的发 null", () => {
    const saved = "{oops";
    expect(
      configJsonToWire(configDraftFromJson('{"retryCount":1}'), saved),
    ).toBe('{"retryCount":1}');
    expect(configJsonToWire(emptyConfigDraft(), saved)).toBeNull();
  });

  it('改了才发：retryCount 改成 "1" 发 {"retryCount":1}；清回 "0" 发 null', () => {
    const draft = emptyConfigDraft();
    draft.retryCount = "1";
    expect(configJsonToWire(draft, null)).toBe('{"retryCount":1}');
    const cleared = configDraftFromJson('{"retryCount":1}');
    cleared.retryCount = "0";
    expect(configJsonToWire(cleared, '{"retryCount":1}')).toBeNull();
  });

  it("只改状态码也发，表单不出的子键都还在", () => {
    const saved =
      '{"netMocks":[{"urlPattern":"**/x","method":"GET","respond":{"status":200,"headers":{"a":"b"},"body":"eHg=","bodyBase64":true,"future":1},"note":"keep"}]}';
    const draft = configDraftFromJson(saved);
    const [row] = draft.netMocks;
    const wire = configJsonToWire(
      { ...draft, netMocks: [{ ...row, status: "201" }] },
      saved,
    );
    expect(wire).not.toBeUndefined();
    const mock = JSON.parse(wire as string).netMocks[0];
    expect(mock.respond).toEqual({
      headers: { a: "b" },
      bodyBase64: true,
      future: 1,
      status: 201,
      body: "eHg=",
    });
    expect(mock.note).toBe("keep");
  });

  it("规则行切到「中断」再切回「返回」：中断时不落 respond，切回后与库内值等价、不发", () => {
    const saved =
      '{"netMocks":[{"urlPattern":"**/x","respond":{"status":200,"body":"eHg=","bodyBase64":true}}]}';
    const [row] = configDraftFromJson(saved).netMocks;
    const aborted: CaseConfigDraft = {
      ...emptyConfigDraft(),
      netMocks: [{ ...row, mode: "abort", abortMode: "timeout" }],
    };
    expect(JSON.parse(configDraftToJson(aborted))).toEqual({
      netMocks: [{ urlPattern: "**/x", abort: "timeout" }],
    });
    expect(configJsonToWire(aborted, saved)).not.toBeUndefined();
    const back: CaseConfigDraft = {
      ...aborted,
      netMocks: [{ ...aborted.netMocks[0], mode: "respond" }],
    };
    expect(normalizeConfigJson(configDraftToJson(back))).toBe(
      normalizeConfigJson(saved),
    );
    expect(configJsonToWire(back, saved)).toBeUndefined();
  });
});

describe("validateConfigDraft（校验）", () => {
  it("空草稿与合法草稿都没有 issue", () => {
    expect(validateConfigDraft(emptyConfigDraft())).toEqual([]);
    expect(validateConfigDraft(configDraftFromJson(FULL_JSON))).toEqual([]);
  });

  it("变量填了名称、没有值 → varValueRequired（指该行）", () => {
    const row = varRow({ name: "base", values: ["", ""] });
    expect(validateConfigDraft({ ...emptyConfigDraft(), vars: [row] })).toEqual(
      [{ rowId: row.id, messageKey: "uitest:config.issue.varValueRequired" }],
    );
  });

  it("变量填了值、没有名称 → varNameRequired（指该行）；名称与值都空的行照旧不报", () => {
    const row = varRow({ values: ["v"] });
    expect(validateConfigDraft({ ...emptyConfigDraft(), vars: [row] })).toEqual(
      [{ rowId: row.id, messageKey: "uitest:config.issue.varNameRequired" }],
    );
    expect(
      validateConfigDraft({
        ...emptyConfigDraft(),
        vars: [varRow(), varRow({ values: ["", ""] })],
      }),
    ).toEqual([]);
  });

  it("两个变量同名 → varNameDuplicate（指第二个）", () => {
    const first = varRow({ name: "a", values: ["1"] });
    const second = varRow({ name: "a", values: ["2"] });
    expect(
      validateConfigDraft({
        ...emptyConfigDraft(),
        vars: [first, second],
      }),
    ).toEqual([
      { rowId: second.id, messageKey: "uitest:config.issue.varNameDuplicate" },
    ]);
  });

  it("两个数据集列同名 → datasetColumnDuplicate（列没有 id）", () => {
    const issues = validateConfigDraft({
      ...emptyConfigDraft(),
      datasets: { columns: ["a", "a"], rows: [] },
    });
    expect(issues).toEqual([
      { messageKey: "uitest:config.issue.datasetColumnDuplicate" },
    ]);
    expect(issues[0]).not.toHaveProperty("rowId");
  });

  it("有值的列没起名 → datasetColumnNameRequired（每个这样的列一条、不带 rowId），排在列名重复之后；没值的空列不报", () => {
    const issues = validateConfigDraft({
      ...emptyConfigDraft(),
      datasets: {
        columns: ["", "a", "", "a", ""],
        rows: [
          ["x", "1", undefined, "2", undefined],
          [undefined, "3", "", "4", undefined],
        ],
      },
    });
    // 第 1 列有值、第 3 列有一格空串（库内原文的空串是带一个空值，算有值）→ 报；
    // 第 5 列格全是 undefined（刚「添加列」）→ 不报
    expect(issues).toEqual([
      { messageKey: "uitest:config.issue.datasetColumnDuplicate" },
      { messageKey: "uitest:config.issue.datasetColumnNameRequired" },
      { messageKey: "uitest:config.issue.datasetColumnNameRequired" },
    ]);
    expect(issues[1]).not.toHaveProperty("rowId");
    expect(
      validateConfigDraft({
        ...emptyConfigDraft(),
        datasets: { columns: [""], rows: [[undefined]] },
      }),
    ).toEqual([]);
  });

  it("规则行填了别的、地址是空 → mockUrlRequired", () => {
    const row = mockRow({ body: "{}" });
    expect(
      validateConfigDraft({ ...emptyConfigDraft(), netMocks: [row] }),
    ).toEqual([
      { rowId: row.id, messageKey: "uitest:config.issue.mockUrlRequired" },
    ]);
  });

  it.each(["99", "600", "abc", ""])("状态码 %j → mockStatusRange", (status) => {
    const row = mockRow({ urlPattern: "**/x", status });
    expect(
      validateConfigDraft({ ...emptyConfigDraft(), netMocks: [row] }),
    ).toEqual([
      { rowId: row.id, messageKey: "uitest:config.issue.mockStatusRange" },
    ]);
  });

  it("状态码 100 / 599 合法（边界）", () => {
    for (const status of ["100", "599"]) {
      const row = mockRow({ urlPattern: "**/x", status });
      expect(
        validateConfigDraft({ ...emptyConfigDraft(), netMocks: [row] }),
      ).toEqual([]);
    }
  });

  it.each(["-1", "1.5"])("延时 %j → mockDelayInvalid", (delayMs) => {
    const row = mockRow({ urlPattern: "**/x", delayMs });
    expect(
      validateConfigDraft({ ...emptyConfigDraft(), netMocks: [row] }),
    ).toEqual([
      { rowId: row.id, messageKey: "uitest:config.issue.mockDelayInvalid" },
    ]);
  });

  it("延时 0 合法", () => {
    const row = mockRow({ urlPattern: "**/x", delayMs: "0" });
    expect(
      validateConfigDraft({ ...emptyConfigDraft(), netMocks: [row] }),
    ).toEqual([]);
  });

  it.each(["0", "x"])("次数 %j → mockTimesInvalid", (times) => {
    const row = mockRow({ urlPattern: "**/x", times });
    expect(
      validateConfigDraft({ ...emptyConfigDraft(), netMocks: [row] }),
    ).toEqual([
      { rowId: row.id, messageKey: "uitest:config.issue.mockTimesInvalid" },
    ]);
  });

  it("中断方式的行不校验状态码与延时（写回也不落）", () => {
    const row = mockRow({
      urlPattern: "**/x",
      mode: "abort",
      status: "abc",
      delayMs: "-1",
    });
    expect(
      validateConfigDraft({ ...emptyConfigDraft(), netMocks: [row] }),
    ).toEqual([]);
    expect(
      JSON.parse(configDraftToJson({ ...emptyConfigDraft(), netMocks: [row] }))
        .netMocks,
    ).toEqual([{ urlPattern: "**/x", abort: "connectionrefused" }]);
  });

  it("自定义视口宽高不是正整数 → viewportInvalid", () => {
    for (const [viewportWidth, viewportHeight] of [
      ["abc", "700"],
      ["1000", "0"],
      ["", "700"],
      ["1000", ""],
      ["-5", "700"],
      ["1000", "1.5"],
    ]) {
      expect(
        validateConfigDraft({
          ...emptyConfigDraft(),
          viewportPreset: "custom",
          viewportWidth,
          viewportHeight,
        }),
      ).toEqual([{ messageKey: "uitest:config.issue.viewportInvalid" }]);
    }
    expect(
      validateConfigDraft({
        ...emptyConfigDraft(),
        viewportPreset: "custom",
        viewportWidth: "1000",
        viewportHeight: "700",
      }),
    ).toEqual([]);
  });

  it('retryCount 只能是 "0" / "1" / "2"（空串按 "0"）："7" → retryInvalid', () => {
    const issue = { messageKey: "uitest:config.issue.retryInvalid" };
    expect(
      validateConfigDraft({ ...emptyConfigDraft(), retryCount: "7" }),
    ).toEqual([issue]);
    for (const retryCount of ["", "0", "1", "2"]) {
      expect(
        validateConfigDraft({ ...emptyConfigDraft(), retryCount }),
      ).toEqual([]);
    }
  });

  it("变量名 / 数据集列名的格式（终审修复波 C-03）：只认 ^\\w+$——my-var、带空格、中文都报 nameInvalid；字母数字下划线不报", () => {
    const bad = varRow({ name: "my-var", values: ["1"] });
    expect(validateConfigDraft({ ...emptyConfigDraft(), vars: [bad] })).toEqual(
      [{ rowId: bad.id, messageKey: "uitest:config.issue.nameInvalid" }],
    );
    for (const name of ["a b", "我的变量", "a.b"]) {
      const row = varRow({ name, values: ["1"] });
      expect(
        validateConfigDraft({ ...emptyConfigDraft(), vars: [row] }),
      ).toEqual([
        { rowId: row.id, messageKey: "uitest:config.issue.nameInvalid" },
      ]);
    }
    expect(
      validateConfigDraft({
        ...emptyConfigDraft(),
        vars: [varRow({ name: "ok_1", values: ["1"] })],
      }),
    ).toEqual([]);
    // 列：没有 id，rowId 是 "column:<下标>"；空名列不报格式（它报的是 datasetColumnNameRequired）
    expect(
      validateConfigDraft({
        ...emptyConfigDraft(),
        datasets: { columns: ["ok_1", "my-col"], rows: [["1", "2"]] },
      }),
    ).toEqual([
      { rowId: "column:1", messageKey: "uitest:config.issue.nameInvalid" },
    ]);
    expect(
      validateConfigDraft({
        ...emptyConfigDraft(),
        datasets: { columns: ["我的列"], rows: [] },
      }),
    ).toEqual([
      { rowId: "column:0", messageKey: "uitest:config.issue.nameInvalid" },
    ]);
    // 一行至多一条：没起名又没值的行仍只报格式（先名称后值），不叠加
    const nameOnly = varRow({ name: "a-b" });
    expect(
      validateConfigDraft({ ...emptyConfigDraft(), vars: [nameOnly] }),
    ).toEqual([
      { rowId: nameOnly.id, messageKey: "uitest:config.issue.nameInvalid" },
    ]);
  });

  it('带基准的校验（终审修复波 C-01）：库内合法的空值形态（{"a":""}、{"a":[]}、{"":"x"}）读出草稿、没碰过的行不报——只改别的键也不拦', () => {
    const draft = configDraftFromJson('{"vars":{"a":"","b":[],"":"x"}}');
    // 不给基准：照旧报（表单新加的行就是这种形态）
    expect(validateConfigDraft(draft).map((i) => i.messageKey)).toEqual([
      "uitest:config.issue.varValueRequired",
      "uitest:config.issue.varValueRequired",
      "uitest:config.issue.varNameRequired",
    ]);
    expect(validateConfigDraft(draft, draft)).toEqual([]);
    const changed = { ...draft, retryCount: "1" as const };
    expect(validateConfigDraft(changed, draft)).toEqual([]);
    // 基准给的是同一份 JSON 解出的另一份草稿也行（深等，不要求同一引用）
    expect(
      validateConfigDraft(
        changed,
        configDraftFromJson('{"vars":{"a":"","b":[],"":"x"}}'),
      ),
    ).toEqual([]);
  });

  it("带基准的校验：同一行改了值又清空 → 照报；空值行与新增的同名行 → 重名照报；没起名的列照报", () => {
    const baseline = configDraftFromJson('{"vars":{"a":"x","b":""}}');
    const emptied = {
      ...baseline,
      vars: baseline.vars.map((row) =>
        row.name === "a" ? { ...row, values: [""] } : row,
      ),
    };
    expect(validateConfigDraft(emptied, baseline)).toEqual([
      { rowId: "var:a", messageKey: "uitest:config.issue.varValueRequired" },
    ]);
    const twin = {
      ...baseline,
      vars: [...baseline.vars, varRow({ name: "b", values: ["y"] })],
    };
    const twinIssues = validateConfigDraft(twin, baseline);
    expect(twinIssues).toHaveLength(1);
    expect(twinIssues[0]!.messageKey).toBe(
      "uitest:config.issue.varNameDuplicate",
    );
    expect(twinIssues[0]!.rowId).not.toBe("var:b");
    // 列：datasetColumnNameRequired 不滤
    const unnamed = {
      ...baseline,
      datasets: { columns: [""], rows: [["v"]] },
    };
    expect(validateConfigDraft(unnamed, baseline)).toEqual([
      { messageKey: "uitest:config.issue.datasetColumnNameRequired" },
    ]);
  });

  it("带基准的校验：列的格式（C-03）只对改动过的列报——下标相同且列名与基准相同算没动过", () => {
    const baseline = configDraftFromJson(
      '{"datasets":[{"my-col":"1","ok":"2"}]}',
    );
    expect(baseline.datasets.columns).toEqual(["my-col", "ok"]);
    expect(validateConfigDraft(baseline)).toEqual([
      { rowId: "column:0", messageKey: "uitest:config.issue.nameInvalid" },
    ]);
    expect(validateConfigDraft(baseline, baseline)).toEqual([]);
    // 改了那一列的格（列名没动）→ 仍不报；改了列名成不合法的 → 报；改成合法的 → 不报
    const cellChanged = {
      ...baseline,
      datasets: { columns: ["my-col", "ok"], rows: [["9", "2"]] },
    };
    expect(validateConfigDraft(cellChanged, baseline)).toEqual([]);
    const renamedBad = {
      ...baseline,
      datasets: { columns: ["my-col", "a b"], rows: [["1", "2"]] },
    };
    expect(validateConfigDraft(renamedBad, baseline)).toEqual([
      { rowId: "column:1", messageKey: "uitest:config.issue.nameInvalid" },
    ]);
    const renamedOk = {
      ...baseline,
      datasets: { columns: ["my-col", "ok_2"], rows: [["1", "2"]] },
    };
    expect(validateConfigDraft(renamedOk, baseline)).toEqual([]);
  });
});

describe("两个开关的读取", () => {
  it("harReplayEnabled：true 才是 true；null、false、坏 JSON 都是 false", () => {
    expect(harReplayEnabled('{"harReplay":true}')).toBe(true);
    expect(harReplayEnabled(null)).toBe(false);
    expect(harReplayEnabled('{"harReplay":false}')).toBe(false);
    expect(harReplayEnabled("{oops")).toBe(false);
  });

  it("stepScreenshotsEnabled：同上", () => {
    expect(stepScreenshotsEnabled('{"stepScreenshots":true}')).toBe(true);
    expect(stepScreenshotsEnabled(null)).toBe(false);
    expect(stepScreenshotsEnabled('{"stepScreenshots":false}')).toBe(false);
    expect(stepScreenshotsEnabled("{oops")).toBe(false);
  });
});

describe("VIEWPORT_PRESETS / newRowId", () => {
  it("预设是 default 之外的六个，key 是 <宽>x<高>", () => {
    expect(VIEWPORT_PRESETS.map((preset) => preset.key)).toEqual([
      "1280x720",
      "1366x768",
      "1440x900",
      "1920x1080",
      "390x844",
      "768x1024",
    ]);
    for (const preset of VIEWPORT_PRESETS) {
      expect(preset.key).toBe(`${preset.width}x${preset.height}`);
    }
  });

  it("newRowId 每次给不同的非空字符串", () => {
    const first = newRowId();
    expect(first).not.toBe("");
    expect(newRowId()).not.toBe(first);
  });
});

/** AI 判定批 4（AJ1 编辑组 / AJ27，spec 2026-12-31-uitest-llm-judgment）：
 *  ai 段的读 / 写 / 校验——modelId 是 model 表行 id（null=跟随全局默认，
 *  写回不落键）；reviewEnabled 只有显式 true 才落 ai.review.enabled；
 *  判读单份 aiReviewEnabled（批 2 遗留补落，草稿读侧消费）。 */
describe("ai 段（AI 判定批 4：读 / 写 / 校验 / 判读）", () => {
  /** ai 段草稿：缺省全「未设置」（reviewEnabled 关、两个模型 null） */
  const aiDraft = (ai: Partial<CaseConfigDraft["ai"]>): CaseConfigDraft => ({
    ...emptyConfigDraft(),
    ai: {
      reviewEnabled: false,
      reviewModelId: null,
      assertModelId: null,
      ...ai,
    },
  });

  it("读：ai 段映射进草稿；无 ai 段与 null 是全缺省；ai 不进 extra（KNOWN_KEYS 登记）", () => {
    expect(
      configDraftFromJson(
        JSON.stringify({
          ai: { review: { enabled: true, modelId: 9 }, assertModelId: 21 },
        }),
      ).ai,
    ).toEqual({ reviewEnabled: true, reviewModelId: 9, assertModelId: 21 });
    expect(configDraftFromJson(null).ai).toEqual({
      reviewEnabled: false,
      reviewModelId: null,
      assertModelId: null,
    });
    // enabled 非 true（缺段 / 显式 false / 只给模型）——只有显式 true 是开
    expect(
      configDraftFromJson(JSON.stringify({ ai: { review: { modelId: 9 } } }))
        .ai,
    ).toEqual({ reviewEnabled: false, reviewModelId: 9, assertModelId: null });
    expect(configDraftFromJson(JSON.stringify({ ai: {} })).ai).toEqual({
      reviewEnabled: false,
      reviewModelId: null,
      assertModelId: null,
    });
    // ai 段整体进草稿、不进 extra（KNOWN_KEYS 加了 ai——透传键只剩未知的）
    expect(configDraftFromJson(JSON.stringify({ ai: {} })).extra).toEqual({});
  });

  it("写：reviewEnabled 才落 ai.review.enabled；modelId 非 null 才落键——全缺省时 ai 键整个不落", () => {
    // 全缺省 → {}（与空草稿等价）
    expect(configDraftToJson(aiDraft({}))).toBe("{}");
    // 只开复核
    expect(
      JSON.parse(configDraftToJson(aiDraft({ reviewEnabled: true }))),
    ).toEqual({ ai: { review: { enabled: true } } });
    // 复核 + 两个模型（review.modelId 落在 review 段、assertModelId 平级）
    expect(
      JSON.parse(
        configDraftToJson(
          aiDraft({ reviewEnabled: true, reviewModelId: 9, assertModelId: 21 }),
        ),
      ),
    ).toEqual({
      ai: { review: { enabled: true, modelId: 9 }, assertModelId: 21 },
    });
    // 开关关着、复核模型给了 → 只有 review.modelId 落（enabled 不落）
    expect(
      JSON.parse(configDraftToJson(aiDraft({ reviewModelId: 9 }))),
    ).toEqual({ ai: { review: { modelId: 9 } } });
    // 只给断言模型
    expect(
      JSON.parse(configDraftToJson(aiDraft({ assertModelId: 21 }))),
    ).toEqual({ ai: { assertModelId: 21 } });
  });

  it("往返：读出的草稿写回等值；没动过不发（configJsonToWire）", () => {
    const json = JSON.stringify({
      ai: { review: { enabled: true, modelId: 9 }, assertModelId: 21 },
    });
    const draft = configDraftFromJson(json);
    expect(JSON.parse(configDraftToJson(draft))).toEqual(JSON.parse(json));
    expect(configJsonToWire(draft, json)).toBeUndefined();
    // 改了才发：清掉断言模型 → 发清后的文本
    expect(
      configJsonToWire(
        { ...draft, ai: { ...draft.ai, assertModelId: null } },
        json,
      ),
    ).toBe(JSON.stringify({ ai: { review: { enabled: true, modelId: 9 } } }));
    // 全空草稿 vs 库内 ai 配置 → 发 null（清掉 ai 段本身算动）
    expect(configJsonToWire(emptyConfigDraft(), json)).toBeNull();
  });

  it("校验：modelId 非负整数或 null——0.5 / 负数各报一条 issue；null 与非负整数合法", () => {
    expect(validateConfigDraft(aiDraft({}))).toEqual([]);
    expect(validateConfigDraft(aiDraft({ reviewModelId: 9 }))).toEqual([]);
    expect(validateConfigDraft(aiDraft({ assertModelId: 9 }))).toEqual([]);
    expect(validateConfigDraft(aiDraft({ reviewModelId: 0 }))).toEqual([]);
    expect(
      validateConfigDraft(aiDraft({ reviewModelId: 0.5, assertModelId: -1 })),
    ).toEqual([
      { messageKey: "uitest:config.issue.aiReviewModelInvalid" },
      { messageKey: "uitest:config.issue.aiAssertModelInvalid" },
    ]);
  });

  it("aiReviewEnabled（批 2 遗留判读，草稿读侧消费）：只有显式 true 为开", () => {
    expect(aiReviewEnabled(null)).toBe(false);
    expect(aiReviewEnabled({})).toBe(false);
    expect(aiReviewEnabled({ ai: {} })).toBe(false);
    expect(aiReviewEnabled({ ai: { review: { enabled: true } } })).toBe(true);
    expect(aiReviewEnabled({ ai: { review: { enabled: false } } })).toBe(false);
    expect(aiReviewEnabled({ ai: { review: { modelId: 9 } } })).toBe(false);
    expect(aiReviewEnabled({ ai: { assertModelId: 21 } })).toBe(false);
  });
});
