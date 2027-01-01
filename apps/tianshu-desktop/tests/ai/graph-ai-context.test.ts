// 图 AI 上下文构建与回复解析单测
import { describe, expect, it } from "vitest";
import {
  buildGraphAiInstruction,
  buildGraphContextPrefix,
  buildRetryHint,
  diagnoseGraphEditFailure,
  extractGraphEdit,
  extractTextOfMessage,
} from "@/domains/ai/orchestration/lib/graph-ai-context";
import {
  emptyGraph,
  serializeGraph,
  newCodeNode,
} from "@/domains/ai/orchestration/lib/graph-editor-model";

describe("extractTextOfMessage", () => {
  it("拼接 text 块并忽略其他块", () => {
    const blocks = JSON.stringify([
      { type: "thinking", text: "想" },
      { type: "text", text: "第一" },
      { type: "tool_call", text: "工具" },
      { type: "text", text: "第二" },
    ]);
    expect(extractTextOfMessage(blocks)).toBe("第一\n第二");
  });

  it("blocks 非法 JSON 返回空串", () => {
    expect(extractTextOfMessage("{oops")).toBe("");
  });
});

// 仿 i18next 插值的最小 t：返回 key + opts JSON（断言内容在 opts 中）
const stubT = (key: string, opts?: Record<string, unknown>): string =>
  key + "\n" + JSON.stringify(opts ?? {});

const MODELS = [
  { id: 1, name: "GPT-4o" },
  { id: 2, name: "Claude 4.5" },
];

const validNode = { ...newCodeNode("code-1"), name: "代码", script: "echo hi" };

// emptyGraph 的 node-1 是占位节点（name/modelId/prompt 空），不满足
// graphJsonSchema——补齐为合法全量图
function validGraph() {
  const g = emptyGraph();
  return {
    ...g,
    nodes: g.nodes.map((n) =>
      n.id === "node-1"
        ? { ...n, name: "首节点", modelId: 1, prompt: "你好" }
        : n,
    ),
  };
}

const opsBlock =
  "```json\n" +
  JSON.stringify({ ops: [{ op: "addNode", node: validNode }] }) +
  "\n```";

describe("extractGraphEdit", () => {
  it("操作判别字段写成 type 时仍解析为 ops（真实失败案例：模型惯例用 type）", () => {
    // 2026-12-28 编排失败取证（app 库 message 227）：AI 输出的判别字段是
    // "type" 而非契约的 "op"，patch 内变量定义自带的 type 是业务字段
    const real = [
      "```json",
      "{",
      '  "ops": [',
      "    {",
      '      "type": "updateNode",',
      '      "id": "start",',
      '      "patch": {',
      '        "variables": [',
      '          { "name": "maxDepth", "type": "number", "required": false, "default": 10 }',
      "        ]",
      "      }",
      "    }",
      "  ]",
      "}",
      "```",
      "",
      "改动说明：升级 start 的 variables 为对象定义。",
    ].join("\n");
    const r = extractGraphEdit(real);
    expect(r?.kind).toBe("ops");
    if (r?.kind === "ops") {
      expect(r.changeSet.ops[0]).toMatchObject({
        op: "updateNode",
        id: "start",
      });
    }
  });

  it("解析变更单块为 ops 形态", () => {
    const r = extractGraphEdit(`好的，已加节点。\n${opsBlock}`);
    expect(r?.kind).toBe("ops");
    if (r?.kind === "ops") expect(r.changeSet.ops).toHaveLength(1);
  });

  it("解析全量图块为 full 形态", () => {
    const block = "```json\n" + serializeGraph(validGraph()) + "\n```";
    const r = extractGraphEdit(block);
    expect(r?.kind).toBe("full");
    if (r?.kind === "full") expect(r.json.nodes.length).toBeGreaterThan(0);
  });

  it("同时存在时优先变更单", () => {
    const fullBlock = "```json\n" + serializeGraph(validGraph()) + "\n```";
    const r = extractGraphEdit(`${opsBlock}\n${fullBlock}`);
    expect(r?.kind).toBe("ops");
  });

  it("跳过非法块取后续合法块", () => {
    const bad = "```json\n{not json}\n```";
    const fullBlock = "```json\n" + serializeGraph(validGraph()) + "\n```";
    const r = extractGraphEdit(`${bad}\n${fullBlock}`);
    expect(r?.kind).toBe("full");
  });

  it("无可解析块返回 null", () => {
    expect(extractGraphEdit("普通回答")).toBeNull();
    expect(extractGraphEdit("```text\n{}\n```")).toBeNull();
  });

  // ---- 放宽解析（AI 编排面板改动不生效修复：真实模型回复的近似形态）----

  it("围栏标记大写（```JSON）照常解析", () => {
    const upper = opsBlock.replace("```json", "```JSON");
    const r = extractGraphEdit(`改好了：\n${upper}`);
    expect(r?.kind).toBe("ops");
  });

  it("没包在代码块里的块级裸 JSON 照常解析", () => {
    const bare = JSON.stringify({ ops: [{ op: "addNode", node: validNode }] });
    const r = extractGraphEdit(`改好了，变更单：\n${bare}\n以上。`);
    expect(r?.kind).toBe("ops");
  });

  it("围栏内 JSON 后面跟了解释文字照常解析", () => {
    const fenced =
      "```json\n" +
      JSON.stringify({ ops: [{ op: "addNode", node: validNode }] }) +
      "\n以上是本次改动\n```";
    const r = extractGraphEdit(fenced);
    expect(r?.kind).toBe("ops");
  });

  it("顶层直接是 ops 数组照常解析", () => {
    const array = JSON.stringify([{ op: "addNode", node: validNode }]);
    const r = extractGraphEdit("```json\n" + array + "\n```");
    expect(r?.kind).toBe("ops");
  });

  it("JSON 被截断时不应用（不猜后半段）", () => {
    const cut = '```json\n{"ops": [{"op": "updateNode", "id": "node-1", "pat';
    expect(extractGraphEdit(cut)).toBeNull();
  });

  it("行内举例的 JSON（非块级）不当作改动", () => {
    const r = extractGraphEdit(
      'llm 节点的提示词形如 {"prompt": "你好"} 这样配置即可。',
    );
    expect(r).toBeNull();
  });

  it("围栏里 JSON 之前有花括号占位（模板变量之类）：跳过它取到真正的变更单", () => {
    const ops = { ops: [{ op: "addNode", node: validNode }] };
    const fenced =
      "```json\n{{input.topic}} 的处理：\n" + JSON.stringify(ops) + "\n```";
    expect(extractGraphEdit(fenced)).toEqual({ kind: "ops", changeSet: ops });
  });

  it("围栏里 JSON 之前有方括号备注：跳过它取到真正的变更单", () => {
    const ops = { ops: [{ op: "addNode", node: validNode }] };
    const fenced =
      "```json\n[注意] 只列改动：\n" + JSON.stringify(ops) + "\n```";
    expect(extractGraphEdit(fenced)).toEqual({ kind: "ops", changeSet: ops });
  });
});

describe("diagnoseGraphEditFailure", () => {
  it("代码块没闭合（输出被截断）→ truncated", () => {
    const cut =
      '改好了：\n```json\n{"ops": [{"op": "updateNode", "id": "node-1"';
    expect(diagnoseGraphEditFailure(cut)).toEqual({ reason: "truncated" });
  });

  it("没包代码块的 JSON 在结尾断掉 → truncated", () => {
    const cut =
      '变更单：\n{"ops": [{"op": "updateNode", "id": "node-1", "patch": {';
    expect(diagnoseGraphEditFailure(cut)).toEqual({ reason: "truncated" });
  });

  it("JSON 完整但变更单操作不合规 → format，且改动意图明确", () => {
    const bad = '```json\n{"ops": [{"op": "deleteEverything"}]}\n```';
    expect(diagnoseGraphEditFailure(bad)).toEqual({
      reason: "format",
      editIntent: true,
    });
  });

  it("JSON 完整但既不是变更单也不是完整图 → format，改动意图不明确", () => {
    const node =
      '```json\n{"id": "node-1", "kind": "llm", "prompt": "你好"}\n```';
    expect(diagnoseGraphEditFailure(node)).toEqual({
      reason: "format",
      editIntent: false,
    });
  });

  it("整图定义但节点不合规 → format，且改动意图明确（让模型重做是安全的）", () => {
    const graph =
      '```json\n{"nodes": [{"id": "node-1", "kind": "llm"}], "edges": []}\n```';
    expect(diagnoseGraphEditFailure(graph)).toEqual({
      reason: "format",
      editIntent: true,
    });
  });

  it('解释格式时的占位写法（{"ops": [...]}）→ 改动意图不明确，不自动重做', () => {
    const explain =
      '变更单的格式是：\n```json\n{"ops": [...]}\n```\n每个元素是一个操作。';
    expect(diagnoseGraphEditFailure(explain)).toEqual({
      reason: "format",
      editIntent: false,
    });
  });

  it("变更单本身有语法错误（解析不出）→ 不算明确在改图，交给用户决定", () => {
    const broken =
      '```json\n{"ops": [{"op": "addNode", "node": {"id": "a",},}]}\n```';
    expect(diagnoseGraphEditFailure(broken)).toEqual({
      reason: "format",
      editIntent: false,
    });
  });

  it("纯问答、行内举例、非 JSON 代码块 → 不算失败", () => {
    expect(
      diagnoseGraphEditFailure("这个图先收集再成文，没有问题。"),
    ).toBeNull();
    expect(
      diagnoseGraphEditFailure("提示词里可以写 {{input.topic}} 取输入变量。"),
    ).toBeNull();
    expect(
      diagnoseGraphEditFailure("```text\nstart -> collect\n```"),
    ).toBeNull();
  });
});

describe("buildRetryHint", () => {
  it("每种失败原因各用自己的提示键，明细经 detail 插值", () => {
    const reasons = ["truncated", "format", "invalid", "applyError"] as const;
    for (const reason of reasons) {
      const text = buildRetryHint(stubT, reason, "节点不存在：ghost");
      expect(text).toContain(`ai.retry.${reason}`);
      expect(JSON.parse(text.slice(text.indexOf("\n") + 1))).toEqual({
        detail: "节点不存在：ghost",
      });
    }
  });

  it("没有明细时 detail 为空串（不留未插值的占位符）", () => {
    const text = buildRetryHint(stubT, "truncated");
    expect(JSON.parse(text.slice(text.indexOf("\n") + 1))).toEqual({
      detail: "",
    });
  });
});

describe("buildGraphAiInstruction", () => {
  it("包含全部模型目录条目（#id name 形态）", () => {
    const text = buildGraphAiInstruction(stubT, MODELS);
    expect(text).toContain("#1 GPT-4o");
    expect(text).toContain("#2 Claude 4.5");
  });

  it("包含指令模板与 modelId 约束文案", () => {
    const text = buildGraphAiInstruction(stubT, MODELS);
    expect(text).toContain("ai.instruction");
  });
});

describe("buildGraphContextPrefix", () => {
  it("全量注入含图名/描述/图 JSON/选中节点/模型目录", () => {
    const graph = emptyGraph();
    const raw = buildGraphContextPrefix(stubT, {
      graphName: "每日简报",
      description: "抓取并发送",
      graphJson: serializeGraph(graph),
      models: MODELS,
      selectedNodeIds: ["node-1"],
    });
    // stub 输出 key + opts JSON，解析 opts 逐项断言
    const opts = JSON.parse(raw.slice(raw.indexOf("\n") + 1));
    expect(opts.name).toBe("每日简报");
    expect(opts.description).toBe("抓取并发送");
    expect(opts.graph).toBe(serializeGraph(graph));
    expect(opts.selected).toBe("node-1");
    expect(opts.models).toContain("#1 GPT-4o");
    expect(opts.models).toContain("#2 Claude 4.5");
  });

  it("图 JSON 超 60k 降级为结构摘要不含完整 JSON", () => {
    const huge = JSON.stringify({
      ...emptyGraph(),
      nodes: emptyGraph().nodes.map((n) => ({
        ...n,
        script: "x".repeat(70_000),
      })),
    });
    expect(huge.length).toBeGreaterThan(60_000);
    const raw = buildGraphContextPrefix(stubT, {
      graphName: "大图",
      graphJson: huge,
      models: MODELS,
    });
    const opts = JSON.parse(raw.slice(raw.indexOf("\n") + 1));
    expect(raw).not.toContain("x".repeat(70_000));
    expect(raw).toContain("ai.prefixSummary");
    // 摘要含节点 id 行
    expect(opts.summary).toContain("start");
    expect(opts.summary).toContain("node-1");
    expect(opts.summary).toContain("start -> node-1");
    expect(opts.nodeCount).toBe(2);
    expect(opts.edgeCount).toBe(1);
    // 未选中时回退文案
    expect(opts.selected).toContain("ai.prefixSelectedNodes");
  });
});
