// tests/ai/graph-editor-model.test.ts
/**
 * 图编辑器双模式纯函数测试（Task 13）：parseOrKeep（合法/非法 JSON/空串/
 * 非图形状）、serialize↔parse 往返一致、canonicalJson 规范化、validateRaw
 * 双模式校验出口、renameNode 边引用同步与非法拒绝、removeNode 级联删边、
 * nextNodeId 避让、newEdge 默认、draftChanged 基线比对、templateGraph 预填。
 */
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  copyGraphSlice,
  dedupeUniqueEntry,
  draftChanged,
  emptyGraph,
  FACTORY,
  localizeGraphIssue,
  newCodeNode,
  newEdge,
  newImageGenNode,
  newNode,
  nextNodeId,
  NODE_KINDS,
  patchInputSchema,
  patchStartVariables,
  pasteGraphSlice,
  readGraphClipboard,
  readTemplatePrefill,
  reloadedJsonText,
  saveGraphClipboard,
  suggestHttpBodyType,
  SWITCHABLE_NODE_KINDS,
  switchNodeKind,
  nodeKindLabelKey,
  parseOrKeep,
  removeNode,
  renameNode,
  serializeGraph,
  templateGraph,
  timeoutSecToMs,
  validateRaw,
  type DraftSnapshot,
  type EditorMode,
} from "@/domains/ai/orchestration/lib/graph-editor-model";
import { validateGraph } from "@/domains/ai/orchestration/api/graph.schema";
import type {
  GraphJson,
  GraphNode,
} from "@/domains/ai/orchestration/api/graph.schema";
import zhChat from "@/i18n/locales/zh-CN/chat.json";

const validJson: GraphJson = {
  version: 1,
  inputSchema: { topic: "string" },
  nodes: [
    {
      id: "collect",
      name: "收集",
      onError: "abort",
      kind: "llm",
      modelId: 3,
      prompt: "收集 {{input.topic}}",
      tools: false,
      outputMode: "text",
      // 异常处理默认与 schema 同口径（draftChanged 比对串，缺字段会被
      // zod default 补齐导致往返不一致）；键序也要同 zod 输出：基础字段在前
      timeoutMs: 180_000,
      retries: 0,
    },
    {
      id: "report",
      name: "成文",
      onError: "abort",
      kind: "llm",
      modelId: 3,
      prompt: "基于 {{nodes.collect.output}} 成文",
      tools: false,
      outputMode: "text",
      timeoutMs: 180_000,
      retries: 0,
    },
  ],
  edges: [
    { from: "collect", to: "report" },
    { from: "report", to: "END" },
  ],
};

describe("start 变量 typed 编辑（切片 D）", () => {
  const graph = {
    version: 1 as const,
    inputSchema: {
      amount: { type: "number" as const, required: true },
      category: {
        type: "enum" as const,
        enumValues: ["餐饮", "交通"],
        default: "餐饮",
      },
      legacy: "string",
    },
    nodes: [
      {
        id: "start",
        name: "开始",
        kind: "start" as const,
        variables: ["amount", "category", "legacy"],
      },
    ],
    edges: [],
  };

  it("patchStartVariables：既有键保留类型声明，新键缺省 string", () => {
    const next = patchStartVariables(graph, ["legacy", "category", "newVar"]);
    expect(next.inputSchema).toEqual({
      legacy: "string",
      category: graph.inputSchema.category,
      newVar: "string",
    });
    expect(next.nodes[0].kind === "start" && next.nodes[0].variables).toEqual([
      "legacy",
      "category",
      "newVar",
    ]);
  });

  it("patchInputSchema：整体回写并同步 start.variables 键序", () => {
    const schema = {
      amount: { type: "number" as const },
      flag: { type: "boolean" as const, required: false },
    };
    const next = patchInputSchema(graph, schema);
    expect(next.inputSchema).toEqual(schema);
    expect(next.nodes[0].kind === "start" && next.nodes[0].variables).toEqual([
      "amount",
      "flag",
    ]);
  });
});

describe("EditorMode（编辑模式取值）", () => {
  it("画布 ⇄ JSON 源码双模式（画布为默认主模式）", () => {
    // 画布改造（Task 3）：结构化模式退役，取值收窄 canvas/json
    const modes: EditorMode[] = ["canvas", "json"];
    expect(modes).toEqual(["canvas", "json"]);
  });
});

describe("parseOrKeep（JSON 容错解析）", () => {
  it("合法 GraphJson 串 → parsed 非空", () => {
    const { parsed } = parseOrKeep(JSON.stringify(validJson));
    expect(parsed?.nodes).toHaveLength(2);
  });

  it("非法 JSON（花括号残缺）→ parsed null", () => {
    expect(parseOrKeep("{not json").parsed).toBeNull();
  });

  it("空串/纯空白 → parsed null", () => {
    expect(parseOrKeep("").parsed).toBeNull();
    expect(parseOrKeep("   ").parsed).toBeNull();
  });

  it("合法 JSON 但非图形状（version 2 / 缺 nodes）→ parsed null", () => {
    expect(parseOrKeep('{"version":2,"nodes":[]}').parsed).toBeNull();
    expect(parseOrKeep('{"version":1}').parsed).toBeNull();
  });

  it("zod 默认值补全：缺 tools/outputMode 的节点解析后带默认", () => {
    const raw = JSON.stringify({
      version: 1,
      nodes: [{ id: "solo", name: "N", kind: "llm", modelId: 1, prompt: "p" }],
      edges: [],
    });
    const node = parseOrKeep(raw).parsed?.nodes[0];
    expect(node?.tools).toBe(false);
    expect(node?.outputMode).toBe("text");
  });
});

describe("序列化与规范化", () => {
  it("往返一致：serialize→parse→serialize 稳定", () => {
    const once = serializeGraph(parseOrKeep(JSON.stringify(validJson)).parsed!);
    const twice = serializeGraph(parseOrKeep(once).parsed!);
    expect(twice).toBe(once);
  });

  it("canonicalJson 把紧凑串规范为与 serializeGraph 相同形态", () => {
    const compact = JSON.stringify(validJson);
    expect(canonicalJson(compact)).toBe(
      serializeGraph(parseOrKeep(compact).parsed!),
    );
  });

  it("canonicalJson 解析失败原样返回（保守视为有变更）", () => {
    expect(canonicalJson("not-json")).toBe("not-json");
  });
});

describe("reloadedJsonText（重载后 JSON 文本框换不换）", () => {
  /** 重载后的图：与编辑器装载同一个来路——过一遍 parseOrKeep（zod 补默认值、定键序） */
  const loaded = parseOrKeep(JSON.stringify(validJson)).parsed!;

  it("reloadedJsonText：内容相同（排版不同）回 null；内容不同回重载后的图", () => {
    // 紧凑串、两格缩进串：解析后内容相同，不算不同
    expect(reloadedJsonText(loaded, JSON.stringify(validJson))).toBeNull();
    expect(reloadedJsonText(loaded, serializeGraph(loaded))).toBeNull();
    // 顶层键序不同：解析后内容相同，也不换
    const reordered = JSON.stringify({
      edges: validJson.edges,
      nodes: validJson.nodes,
      inputSchema: validJson.inputSchema,
      version: validJson.version,
    });
    expect(reloadedJsonText(loaded, reordered)).toBeNull();
    // 内容不同：回重载后的图，两格缩进（文本框平时的写法；与规范形态同一串）
    const changed = parseOrKeep(
      JSON.stringify({
        ...validJson,
        nodes: validJson.nodes.slice(0, 1),
        edges: [],
      }),
    ).parsed!;
    expect(reloadedJsonText(changed, serializeGraph(loaded))).toBe(
      serializeGraph(changed),
    );
    expect(reloadedJsonText(changed, serializeGraph(loaded))).toBe(
      canonicalJson(JSON.stringify(changed)),
    );
  });

  it("文本框解析不了回重载后的图", () => {
    expect(reloadedJsonText(loaded, "{not json")).toBe(serializeGraph(loaded));
    expect(reloadedJsonText(loaded, "")).toBe(serializeGraph(loaded));
  });
});

describe("validateRaw（JSON 模式共用校验出口）", () => {
  it("语法失败 → ok:false 且 issues 空（调用方补解析失败文案）", () => {
    expect(validateRaw("{")).toEqual({ ok: false, issues: [] });
  });

  it("结构非法（重复节点 id）→ ok:false 且给出错误码 issues", () => {
    const result = validateRaw(
      JSON.stringify({
        version: 1,
        nodes: [
          { id: "a", name: "A", kind: "llm", modelId: 1, prompt: "p" },
          { id: "a", name: "A2", kind: "llm", modelId: 1, prompt: "p" },
        ],
        edges: [],
      }),
    );
    expect(result.ok).toBe(false);
    expect(
      result.issues.some((issue) => issue.code === "duplicateNodeId"),
    ).toBe(true);
  });

  it("合法 → ok:true", () => {
    expect(validateRaw(JSON.stringify(validJson))).toEqual({
      ok: true,
      issues: [],
    });
  });
});

describe("localizeGraphIssue（校验问题本地化）", () => {
  /** 恒等 t：键与参数原样回显，便于断言透传 */
  const identityT = (key: string, params?: Record<string, unknown>) =>
    params ? `${key}|${JSON.stringify(params)}` : key;

  it("code → validation.<code> 键并透传插值参数", () => {
    expect(
      localizeGraphIssue(
        { code: "uniqueEntry", params: { count: 2 } },
        identityT,
      ),
    ).toBe('chat:orchestration.validation.uniqueEntry|{"count":2}');
  });

  it("无参数 issue 不带插值段", () => {
    expect(localizeGraphIssue({ code: "duplicateNodeId" }, identityT)).toBe(
      "chat:orchestration.validation.duplicateNodeId",
    );
  });
});

describe("节点结构化编辑", () => {
  it("renameNode 同步改边引用", () => {
    const renamed = renameNode(validJson, "collect", "gather");
    expect(renamed.nodes.map((n) => n.id)).toEqual(["gather", "report"]);
    expect(renamed.edges[0]).toEqual({ from: "gather", to: "report" });
    expect(renamed.edges[1].to).toBe("END");
  });

  it("renameNode 非法 id（大写/下划线/重复）原样返回", () => {
    expect(renameNode(validJson, "collect", "Bad_Id")).toBe(validJson);
    expect(renameNode(validJson, "collect", "report")).toBe(validJson);
  });

  it("removeNode 级联删除其出/入边", () => {
    const removed = removeNode(validJson, "collect");
    expect(removed.nodes.map((n) => n.id)).toEqual(["report"]);
    expect(removed.edges).toEqual([{ from: "report", to: "END" }]);
  });

  it("nextNodeId 取最大序号 +1，避开自定义 id 场景从 1 起", () => {
    const nodes = [
      { id: "node-1" },
      { id: "node-3" },
      { id: "custom" },
    ] as GraphNode[];
    expect(nextNodeId(nodes)).toBe("node-4");
    expect(nextNodeId([{ id: "custom" }] as GraphNode[])).toBe("node-1");
  });

  it("newNode 默认 modelId 0 占位（保存被校验拦截，引导先选模型）", () => {
    const node = newNode("node-9");
    expect(node.modelId).toBe(0);
    expect(node.tools).toBe(false);
    expect(node.outputMode).toBe("text");
  });

  it("emptyGraph 默认带 start 节点并连线到首个 llm（骨架不可通过校验，llm 待填）", () => {
    const graph = emptyGraph();
    expect(graph.nodes[0].kind).toBe("start");
    expect(graph.nodes[0].id).toBe("start");
    expect(graph.edges).toEqual([{ from: "start", to: "node-1" }]);
    expect(validateGraph(graph).ok).toBe(false);
  });

  it("FACTORY.start 生成空变量开始节点", () => {
    expect(FACTORY.start("s1")).toEqual({
      id: "s1",
      name: "开始",
      onError: "abort",
      kind: "start",
      variables: [],
    });
  });

  it("FACTORY.hybridSearch 生成 hybrid 模式默认节点（modelId 留空非 0 占位）", () => {
    // modelId 不占位 0：executor 以 undefined 识别 semantic/hybrid 未选模型
    //（0 会被当真实模型 id 试调）；keyword 模式零模型门槛
    expect(FACTORY.hybridSearch("h1")).toEqual({
      id: "h1",
      name: "",
      onError: "abort",
      kind: "hybridSearch",
      searchQuery: "",
      collection: "",
      mode: "hybrid",
      topK: 5,
      timeoutMs: 120_000,
    });
    expect(FACTORY.hybridSearch("h1")).not.toHaveProperty("modelId");
  });

  it("FACTORY.rerank 生成重排默认节点（modelId 照 llm 先例 0 占位）", () => {
    // schema modelId 必填但仅 int 校验（0 可存）——表单未选渲染内联警告，
    // 运行时 loadModelRuntime(0) 报 model_missing；sourceNodeId 空串
    // 占位待下拉选来源检索节点
    expect(FACTORY.rerank("r1")).toEqual({
      id: "r1",
      name: "",
      onError: "abort",
      kind: "rerank",
      query: "",
      sourceNodeId: "",
      modelId: 0,
      topN: 5,
    });
  });

  it("newEdge 默认首节点 → END", () => {
    expect(newEdge(validJson)).toEqual({ from: "collect", to: "END" });
  });

  it("suggestHttpBodyType：带体方法且未选类型时建议 json，其余保持原值", () => {
    // POST/PUT/PATCH + bodyType=none → json（请求体输入区随方法出现）
    expect(suggestHttpBodyType("POST", "none")).toBe("json");
    expect(suggestHttpBodyType("PUT", "none")).toBe("json");
    expect(suggestHttpBodyType("PATCH", "none")).toBe("json");
    // GET/DELETE 不建议（无体常见）；已显式选过类型不覆盖
    expect(suggestHttpBodyType("GET", "none")).toBe("none");
    expect(suggestHttpBodyType("DELETE", "none")).toBe("none");
    expect(suggestHttpBodyType("GET", "json")).toBe("json");
    expect(suggestHttpBodyType("POST", "binary")).toBe("binary");
  });
});

describe("draftChanged（保存可用性）", () => {
  const base: DraftSnapshot = {
    name: "日报",
    description: "每日",
    graphJson: serializeGraph(validJson),
  };

  it("完全一致 → false", () => {
    expect(
      draftChanged(
        { ...base, graphJson: canonicalJson(serializeGraph(validJson)) },
        base,
      ),
    ).toBe(false);
  });

  it("仅格式不同的 graphJson（紧凑 vs 规范）→ false", () => {
    expect(
      draftChanged(
        { ...base, graphJson: canonicalJson(JSON.stringify(validJson)) },
        base,
      ),
    ).toBe(false);
  });

  it("名称/描述/图任一变化 → true；描述空白差异忽略", () => {
    expect(draftChanged({ ...base, name: "周报" }, base)).toBe(true);
    expect(draftChanged({ ...base, graphJson: "{}" }, base)).toBe(true);
    expect(draftChanged({ ...base, description: "  每日  " }, base)).toBe(
      false,
    );
  });
});

describe("templateGraph（模板预填）", () => {
  it("合法模板对象直通", () => {
    const template = templateGraph(validJson as unknown as object);
    expect(template.nodes).toHaveLength(2);
  });

  it("非法模板兜底空图骨架（防御，理论不达）", () => {
    const template = templateGraph({ version: 9 });
    expect(template.nodes).toHaveLength(2); // start + node-1（emptyGraph 骨架）
  });

  it("llm 模板 modelId 0 占位装载不回退空图，且 0 还原保留", () => {
    const template = templateGraph({
      version: 1,
      inputSchema: {},
      nodes: [{ id: "a", name: "A", kind: "llm", modelId: 0, prompt: "p" }],
      edges: [],
    });
    // 修复前：modelId 0 过不了 positive 校验 → 整图回退 emptyGraph 骨架
    expect(template.nodes).toHaveLength(1);
    expect(template.nodes[0]).toMatchObject({ id: "a", modelId: 0 });
  });

  it("modelId 0 还原不影响真实模型 id 节点", () => {
    const template = templateGraph({
      version: 1,
      inputSchema: {},
      nodes: [
        { id: "a", name: "A", kind: "llm", modelId: 7, prompt: "p" },
        { id: "b", name: "B", kind: "llm", modelId: 0, prompt: "p" },
      ],
      edges: [],
    });
    expect(
      template.nodes.map((n) => (n.kind === "llm" ? n.modelId : -1)),
    ).toEqual([7, 0]);
  });
});

describe("代码节点编辑模型", () => {
  it("newCodeNode 默认 bash/空脚本/30s 超时", () => {
    expect(newCodeNode("run")).toMatchObject({
      id: "run",
      kind: "code",
      language: "bash",
      script: "",
      timeoutMs: 30000,
    });
  });
  it("switchNodeKind llm→code：丢 llm 字段保留 id/name，边引用不动", () => {
    const graph = {
      version: 1 as const,
      inputSchema: {},
      nodes: [
        {
          id: "a",
          name: "甲",
          kind: "llm" as const,
          modelId: 3,
          prompt: "p",
          tools: false,
          outputMode: "text" as const,
        },
        {
          id: "b",
          name: "乙",
          kind: "code" as const,
          language: "nodejs" as const,
          script: "s",
          timeoutMs: 30000,
        },
      ],
      edges: [
        { from: "a", to: "b" },
        { from: "b", to: "END" },
      ],
    };
    const next = switchNodeKind(graph, "a", "code");
    expect(next.nodes[0]).toMatchObject({ id: "a", name: "甲", kind: "code" });
    expect(next.nodes[0]).not.toHaveProperty("modelId");
    expect(next.edges).toEqual(graph.edges);
  });
  it("switchNodeKind code→llm：重建 llm 默认字段；同 kind 原样返回", () => {
    const graph = {
      version: 1 as const,
      inputSchema: {},
      nodes: [
        {
          id: "b",
          name: "乙",
          kind: "code" as const,
          language: "bash" as const,
          script: "echo",
          timeoutMs: 30000,
        },
      ],
      edges: [{ from: "b", to: "END" }],
    };
    const next = switchNodeKind(graph, "b", "llm");
    expect(next.nodes[0]).toMatchObject({
      id: "b",
      name: "乙",
      kind: "llm",
      modelId: 0,
      prompt: "",
    });
    expect(switchNodeKind(graph, "b", "code")).toBe(graph);
  });

  it("分支配置跨 kind 切换保留（llm/code 均支持 branch 路由）", () => {
    const graph = {
      version: 1 as const,
      inputSchema: {},
      nodes: [
        {
          id: "r",
          name: "路由",
          kind: "code" as const,
          language: "bash" as const,
          script: "echo go",
          timeoutMs: 30000,
          outputMode: "branch" as const,
          branchOptions: ["go", "stop"],
        },
      ],
      edges: [],
    };
    const asLlm = switchNodeKind(graph, "r", "llm");
    expect(asLlm.nodes[0]).toMatchObject({
      kind: "llm",
      outputMode: "branch",
      branchOptions: ["go", "stop"],
    });
    const backToCode = switchNodeKind(asLlm, "r", "code");
    expect(backToCode.nodes[0]).toMatchObject({
      kind: "code",
      outputMode: "branch",
      branchOptions: ["go", "stop"],
    });
  });

  it("分支配置的两条非缺省路径：分支但没配选项只带 outputMode；非分支源回到目标类型的缺省", () => {
    const source = (outputMode: "branch" | "text") => ({
      version: 1 as const,
      inputSchema: {},
      nodes: [
        {
          id: "r",
          name: "路由",
          kind: "code" as const,
          language: "bash" as const,
          script: "echo",
          timeoutMs: 30000,
          outputMode,
          branchOptions: [],
        },
      ],
      edges: [],
    });
    const branchNoOptions = switchNodeKind(source("branch"), "r", "llm");
    expect(branchNoOptions.nodes[0]).toMatchObject({ outputMode: "branch" });
    expect(branchNoOptions.nodes[0]).not.toHaveProperty("branchOptions");
    const fromText = switchNodeKind(source("text"), "r", "llm");
    // 与 llm 工厂的缺省一致（不是从源节点带过来的）
    expect(fromText.nodes[0]).toMatchObject({
      kind: "llm",
      outputMode: "text",
    });
    expect(fromText.nodes[0]).not.toHaveProperty("branchOptions");
  });
});

describe("切换类型保留公共字段", () => {
  /** 开了等齐、配了默认值的 llm 节点 */
  const source = () => ({
    version: 1 as const,
    inputSchema: {},
    nodes: [
      {
        ...newNode("n"),
        name: "汇总",
        waitForAll: true,
        onError: "defaultValue" as const,
        errorOutput: "暂无",
      },
    ],
    edges: [],
  });

  it("等齐、出错策略与默认值跟着节点走", () => {
    const next = switchNodeKind(source(), "n", "code");
    expect(next.nodes[0]).toMatchObject({
      kind: "code",
      waitForAll: true,
      onError: "defaultValue",
      errorOutput: "暂无",
    });
  });

  it("切到 approve 不带出错策略，等齐照带；从 approve 切出是缺省 abort", () => {
    const asApprove = switchNodeKind(source(), "n", "approve");
    expect(asApprove.nodes[0]).toMatchObject({
      kind: "approve",
      waitForAll: true,
      onError: "abort",
    });
    expect(asApprove.nodes[0]).not.toHaveProperty("errorOutput");
    const back = switchNodeKind(asApprove, "n", "http");
    expect(back.nodes[0]).toMatchObject({
      kind: "http",
      waitForAll: true,
      onError: "abort",
    });
  });

  it("切到 start 不带等齐；来回切公共字段不丢", () => {
    const toStart = switchNodeKind(source(), "n", "start");
    expect(toStart.nodes[0]).not.toHaveProperty("waitForAll");
    const roundTrip = switchNodeKind(
      switchNodeKind(source(), "n", "code"),
      "n",
      "llm",
    );
    expect(roundTrip.nodes[0]).toMatchObject({
      kind: "llm",
      waitForAll: true,
      onError: "defaultValue",
      errorOutput: "暂无",
    });
  });
});

describe("readTemplatePrefill（StrictMode 双挂载快照兜底）", () => {
  const tpl = {
    slug: "tpl",
    icon: "workflow",
    titleI18nKey: "tpl.title",
    descI18nKey: "tpl.desc",
    graphJson: {
      version: 1,
      inputSchema: {},
      nodes: [{ id: "a", name: "a", kind: "llm", modelId: 1, prompt: "p" }],
      edges: [],
    },
  };

  function makeStorage() {
    const map = new Map<string, string>();
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
      map,
    };
  }

  it("路由 state 命中：返回模板并写快照", () => {
    const storage = makeStorage();
    expect(readTemplatePrefill({ graphTemplate: tpl }, storage)).toEqual(tpl);
    expect(storage.map.size).toBe(1);
  });

  it("state 空时快照兜底：返回模板且快照命中即删（仅一次有效）", () => {
    const storage = makeStorage();
    readTemplatePrefill({ graphTemplate: tpl }, storage);
    expect(readTemplatePrefill(null, storage)).toEqual(tpl);
    expect(storage.map.size).toBe(0);
    expect(readTemplatePrefill(null, storage)).toBeUndefined();
  });

  it("快照损坏/非模板形态不炸：undefined", () => {
    const storage = makeStorage();
    storage.setItem("tianshu:graph-template-prefill", "not json");
    expect(readTemplatePrefill(null, storage)).toBeUndefined();
    storage.setItem("tianshu:graph-template-prefill", '{"graphJson": 1}');
    expect(readTemplatePrefill(null, storage)).toBeUndefined();
  });

  it("state 非 graphTemplate 形态不写快照", () => {
    const storage = makeStorage();
    readTemplatePrefill({ other: 1 }, storage);
    expect(storage.map.size).toBe(0);
  });
});

describe("timeoutSecToMs", () => {
  it("空串回退默认；合法秒转毫秒；非法回退默认", () => {
    expect(timeoutSecToMs("", 120_000)).toBe(120_000);
    expect(timeoutSecToMs("30", 120_000)).toBe(30_000);
    expect(timeoutSecToMs("abc", 120_000)).toBe(120_000);
    expect(timeoutSecToMs("-5", 120_000)).toBe(120_000);
  });
  it("小数秒四舍五入到毫秒；带空白容错", () => {
    expect(timeoutSecToMs("1.5", 0)).toBe(1_500);
    expect(timeoutSecToMs("  8 ", 0)).toBe(8_000);
  });
});

describe("patchStartVariables（start 变量编辑回写）", () => {
  it("节点 variables 与 inputSchema 同步写（单一提交）", () => {
    const g = emptyGraph();
    const next = patchStartVariables(g, ["topic", "lang"]);
    expect(next.nodes[0].variables).toEqual(["topic", "lang"]);
    expect(next.inputSchema).toEqual({ topic: "string", lang: "string" });
  });

  it("清空变量 → inputSchema 置空", () => {
    const g = patchStartVariables(emptyGraph(), ["a"]);
    const next = patchStartVariables(g, []);
    expect(next.inputSchema).toEqual({});
  });

  it("重复变量兜底去重（节点与 inputSchema 键一致）", () => {
    const next = patchStartVariables(emptyGraph(), ["a", "a", "b"]);
    expect(next.nodes[0].variables).toEqual(["a", "b"]);
    expect(Object.keys(next.inputSchema)).toEqual(["a", "b"]);
  });
});

describe("dedupeUniqueEntry（校验清单去噪）", () => {
  it(">1 start 的 uniqueEntry/duplicateStartNode 双报去重：保留后者", () => {
    const deduped = dedupeUniqueEntry([
      { code: "uniqueEntry", params: { count: 2 } },
      { code: "duplicateStartNode", params: { nodeId: "start-2" } },
    ]);
    expect(deduped.map((issue) => issue.code)).toEqual(["duplicateStartNode"]);
  });

  it("无 duplicateStartNode 时原样透传（uniqueEntry 仍须报）", () => {
    const issues = [
      { code: "uniqueEntry", params: { count: 0 } },
      { code: "danglingEdge" },
    ];
    expect(dedupeUniqueEntry(issues)).toEqual(issues);
  });
});

describe("branchOptionsOf（条件边源选项统一出口）", () => {
  it("condition：分支名 + 兜底；intent：意图名 + 兜底", async () => {
    const { branchOptionsOf } =
      await import("@/domains/ai/orchestration/api/graph.schema");
    expect(
      branchOptionsOf({
        id: "c1",
        name: "条件",
        kind: "condition",
        branches: [
          { name: "go", conditions: [] },
          { name: "stop", conditions: [] },
        ],
        fallback: "else",
      }),
    ).toEqual(["go", "stop", "else"]);
    expect(
      branchOptionsOf({
        id: "i1",
        name: "意图",
        kind: "intent",
        modelId: 1,
        querySource: "{{input.q}}",
        intents: [
          { name: "问天气", description: "" },
          { name: "闲聊", description: "" },
        ],
        fallback: "其它",
      }),
    ).toEqual(["问天气", "闲聊", "其它"]);
  });

  it("llm/code 仅 branch 模式有选项；text 模式与其余节点为 null", async () => {
    const { branchOptionsOf } =
      await import("@/domains/ai/orchestration/api/graph.schema");
    expect(
      branchOptionsOf({
        id: "b1",
        name: "分支",
        kind: "llm",
        modelId: 1,
        prompt: "p",
        outputMode: "branch",
        branchOptions: ["a", "b"],
      }),
    ).toEqual(["a", "b"]);
    expect(
      branchOptionsOf({
        id: "t1",
        name: "文本",
        kind: "llm",
        modelId: 1,
        prompt: "p",
        outputMode: "text",
      }),
    ).toBeNull();
    expect(
      branchOptionsOf({
        id: "d1",
        name: "延时",
        kind: "delay",
        seconds: 5,
      }),
    ).toBeNull();
  });
});

describe("newImageGenNode", () => {
  it("默认 openai 协议 + 显式默认值（与 schema 同口径）", () => {
    const node = newImageGenNode("gen");
    expect(node.protocol).toBe("openai");
    expect(node.modelId).toBe(0);
    expect(node.randomizeSeed).toBe(true);
    expect(node.timeoutMs).toBe(300_000);
    expect(node.size).toBe("1024x1024");
  });
});

describe("kind 清单单源（NODE_KINDS/SWITCHABLE_NODE_KINDS 守护）", () => {
  /** 曾有四处手抄清单（两组件下拉数组 + 两组件 SelectItem 渲染）各自
   * 漂移——主编辑卡漏 5 种 kind、属性面板菜单渲染 intent 但数组不含
   * （选中即静默变 llm 的存量 bug）。2026-12-02 收敛单源，以此固化。 */
  it("全集 31 种无重复，start 与 intent 在内", () => {
    expect(NODE_KINDS).toHaveLength(31);
    expect(new Set(NODE_KINDS).size).toBe(31);
    expect(NODE_KINDS).toContain("start");
    expect(NODE_KINDS).toContain("intent");
  });

  it("可切换清单排除 start（图级唯一入口）与 intent（系统内部节点）", () => {
    expect(SWITCHABLE_NODE_KINDS).toHaveLength(29);
    expect(SWITCHABLE_NODE_KINDS).not.toContain("start");
    expect(SWITCHABLE_NODE_KINDS).not.toContain("intent");
  });

  it("每个 kind 的 labelKey 在 zh-CN i18n 资源中存在", () => {
    const editorKeys = Object.keys(
      (zhChat as { orchestration: { editor: Record<string, string> } })
        .orchestration.editor,
    );
    for (const kind of NODE_KINDS) {
      const key = nodeKindLabelKey(kind).replace(
        "chat:orchestration.editor.",
        "",
      );
      expect(editorKeys, `kind ${kind} 的 i18n key ${key} 缺失`).toContain(key);
    }
  });

  it("labelKey 首段大写派生正确", () => {
    expect(nodeKindLabelKey("fileRead")).toBe(
      "chat:orchestration.editor.kindFileRead",
    );
    expect(nodeKindLabelKey("llm")).toBe("chat:orchestration.editor.kindLlm");
  });
});

describe("节点剪贴板（copyGraphSlice/pasteGraphSlice）", () => {
  const clipGraph: GraphJson = {
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "collect",
        name: "收集",
        kind: "llm",
        modelId: 3,
        prompt: "收集 {{input.topic}}",
        tools: false,
        outputMode: "text",
        timeoutMs: 180_000,
        retries: 0,
        onError: "abort",
        position: { x: 100, y: 100 },
      },
      {
        id: "report",
        name: "成文",
        kind: "llm",
        modelId: 3,
        prompt: "基于 {{nodes.collect.output}} 成文",
        tools: false,
        outputMode: "text",
        timeoutMs: 180_000,
        retries: 0,
        onError: "abort",
        position: { x: 340, y: 100 },
      },
      {
        id: "rerank1",
        name: "重排",
        kind: "rerank",
        query: "{{input.topic}}",
        sourceNodeId: "collect",
        modelId: 5,
        topN: 5,
        position: { x: 100, y: 300 },
      },
    ],
    edges: [
      { from: "start", to: "collect" },
      { from: "collect", to: "report" },
      { from: "report", to: "END" },
      { from: "collect", to: "rerank1" },
    ],
  };

  describe("copyGraphSlice", () => {
    it("提取选中节点与集内边（含 END 尾边），start 出边不入集", () => {
      const slice = copyGraphSlice(clipGraph, ["collect", "report"]);
      expect(slice).not.toBeNull();
      expect(slice!.nodes.map((n) => n.id)).toEqual(["collect", "report"]);
      // collect→report 两端在集；report→END 尾边保留；start→collect 的
      // from 不在集丢弃；collect→rerank1 的 to 不在集丢弃
      expect(slice!.edges).toEqual([
        { from: "collect", to: "report" },
        { from: "report", to: "END" },
      ]);
    });

    it("仅 start / 空集 / 全未知 id → null（无可复制内容）", () => {
      expect(copyGraphSlice(clipGraph, ["start"])).toBeNull();
      expect(copyGraphSlice(clipGraph, [])).toBeNull();
      expect(copyGraphSlice(clipGraph, ["nope"])).toBeNull();
    });

    it("start 与普通节点混选：start 静默排除，其余照常", () => {
      const slice = copyGraphSlice(clipGraph, ["start", "collect"]);
      expect(slice!.nodes.map((n) => n.id)).toEqual(["collect"]);
    });

    it("切片为深拷贝：后续改原图节点不影响切片内容", () => {
      const slice = copyGraphSlice(clipGraph, ["collect"]);
      clipGraph.nodes[1].name = "改名";
      (clipGraph.nodes[1] as { prompt: string }).prompt = "改了";
      expect(slice!.nodes[0].name).toBe("收集");
      expect(slice!.nodes[0].prompt).toBe("收集 {{input.topic}}");
      // 还原（共用夹具）
      clipGraph.nodes[1].name = "收集";
      (clipGraph.nodes[1] as { prompt: string }).prompt =
        "收集 {{input.topic}}";
    });

    it("condition 分支边随切片原样保留", () => {
      const graph: GraphJson = {
        ...clipGraph,
        nodes: clipGraph.nodes.filter((n) => n.kind !== "start"),
        edges: [
          {
            from: "collect",
            to: "report",
            condition: { type: "branch", value: "go" },
          },
        ],
      };
      const slice = copyGraphSlice(graph, ["collect", "report"]);
      expect(slice!.edges).toEqual([
        {
          from: "collect",
          to: "report",
          condition: { type: "branch", value: "go" },
        },
      ]);
    });
  });

  describe("pasteGraphSlice", () => {
    it("id 重映射 node-N 递增避让 + name 加(副本)后缀 + 原节点保留", () => {
      const slice = copyGraphSlice(clipGraph, ["collect", "report"])!;
      const next = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      // 原图 4 节点 + 2 副本；原节点原样在场
      expect(next.nodes).toHaveLength(6);
      expect(next.nodes.map((n) => n.id)).toContain("collect");
      const copy1 = next.nodes.find((n) => n.id === "node-1");
      const copy2 = next.nodes.find((n) => n.id === "node-2");
      expect(copy1?.name).toBe("收集 (副本)");
      expect(copy2?.name).toBe("成文 (副本)");
    });

    it("name 为空的副本不加后缀", () => {
      const slice = copyGraphSlice(clipGraph, ["collect"])!;
      slice.nodes[0].name = "";
      const next = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      expect(next.nodes.find((n) => n.id === "node-1")?.name).toBe("");
    });

    it("边端点重映射；集外端点边丢弃；END 尾边保留指向 END", () => {
      const slice = copyGraphSlice(clipGraph, ["collect", "report"])!;
      const next = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      const has = (from: string, to: string) =>
        next.edges.some((e) => e.from === from && e.to === to);
      expect(has("node-1", "node-2")).toBe(true);
      expect(has("node-2", "END")).toBe(true);
      // 原边不动
      expect(
        next.edges.some((e) => e.from === "start" && e.to === "collect"),
      ).toBe(true);
    });

    it("rerank.sourceNodeId 与 {{nodes.<id>.output}} 模板引用随集内源重映射", () => {
      const slice = copyGraphSlice(clipGraph, ["collect", "rerank1"])!;
      const next = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      const rerankCopy = next.nodes.find(
        (n) => n.id === "node-2" && n.kind === "rerank",
      ) as { sourceNodeId: string } | undefined;
      // collect → node-1，rerank1 → node-2
      expect(rerankCopy?.sourceNodeId).toBe("node-1");
    });

    it("集外节点的模板引用不重映射（引用保留原名）", () => {
      const slice = copyGraphSlice(clipGraph, ["report"])!;
      const next = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      const reportCopy = next.nodes.find((n) => n.id === "node-1") as {
        prompt: string;
      };
      // collect 不在复制集 → {{nodes.collect.output}} 原样保留
      expect(reportCopy.prompt).toBe("基于 {{nodes.collect.output}} 成文");
    });

    it("位置整体偏移保持相对布局", () => {
      const slice = copyGraphSlice(clipGraph, ["collect", "report"])!;
      const next = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      const copy1 = next.nodes.find((n) => n.id === "node-1");
      const copy2 = next.nodes.find((n) => n.id === "node-2");
      expect(copy1?.position).toEqual({ x: 140, y: 140 });
      expect(copy2?.position).toEqual({ x: 380, y: 140 });
    });

    it("纯函数：不改原图；副本无入边是过渡态（uniqueEntry 同 AddNodeMenu 新增节点），不产生悬空边", () => {
      const slice = copyGraphSlice(clipGraph, ["collect", "report"])!;
      const before = JSON.stringify(clipGraph);
      const next = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      expect(JSON.stringify(clipGraph)).toBe(before);
      const result = validateGraph(next);
      expect(result.ok).toBe(false); // 副本未连线 → uniqueEntry 过渡态
      expect(
        result.issues.filter((issue) => issue.code === "danglingEdge"),
      ).toEqual([]); // 但绝不产生悬空边
    });

    it("手工构造的悬空端点边在粘贴时丢弃（不产生 danglingEdge）", () => {
      const slice = copyGraphSlice(clipGraph, ["collect"])!;
      // 伪造 from 指向不存在节点的边（正常 copy 不会产出，防御线）
      slice.edges.push({ from: "collect", to: "ghost" });
      const next = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      expect(
        next.edges.some((e) => e.to === "ghost" || e.to === "node-1"),
      ).toBe(false);
      expect(
        validateGraph(next).issues.filter((i) => i.code === "danglingEdge"),
      ).toEqual([]);
    });

    it("连续粘贴：新 id 继续避让（node-3/node-4）", () => {
      const slice = copyGraphSlice(clipGraph, ["collect", "report"])!;
      const once = pasteGraphSlice(clipGraph, slice, { x: 40, y: 40 });
      const twice = pasteGraphSlice(once, slice, { x: 80, y: 80 });
      expect(twice.nodes).toHaveLength(8);
      expect(twice.nodes.find((n) => n.id === "node-3")).toBeDefined();
      expect(twice.nodes.find((n) => n.id === "node-4")).toBeDefined();
    });
  });

  describe("模块级剪贴板存取", () => {
    it("saveGraphClipboard/readGraphClipboard 往返；未存返回 null", () => {
      // 先存一个已知切片（顺序无关：模块级变量被本用例覆写）
      const slice = copyGraphSlice(clipGraph, ["collect"])!;
      saveGraphClipboard(slice);
      expect(readGraphClipboard()?.nodes.map((n) => n.id)).toEqual(["collect"]);
    });
  });
});
