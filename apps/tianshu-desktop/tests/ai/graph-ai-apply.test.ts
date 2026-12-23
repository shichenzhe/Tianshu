// 图 AI 改动应用判定（纯逻辑）单测：候选图 → 校验 → 应用 → 结果归类 →
// 要不要让模型重做
import { describe, expect, it, vi } from "vitest";

import {
  attemptGraphEdit,
  fullReplaceNeedsConfirm,
  retryPlanOf,
} from "@/domains/ai/orchestration/lib/graph-ai-apply";
import {
  emptyGraph,
  newCodeNode,
  serializeGraph,
} from "@/domains/ai/orchestration/lib/graph-editor-model";

const stubT = (key: string, opts?: Record<string, unknown>): string =>
  key + JSON.stringify(opts ?? {});

const validNode = { ...newCodeNode("code-1"), name: "代码", script: "echo hi" };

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

const addNodeOps = [
  { op: "addNode", node: validNode },
  { op: "addEdge", edge: { from: "node-1", to: "code-1" } },
] as never;

describe("attemptGraphEdit", () => {
  it("合法变更单：交给应用器，带回应用前后的图与保存结果", async () => {
    const onApplyOps = vi.fn(async () => ({ kind: "saved" as const }));
    const before = serializeGraph(validGraph());
    const result = await attemptGraphEdit(
      { kind: "ops", changeSet: { ops: addNodeOps } },
      before,
      { onApplyOps, onApplyFull: async () => ({ kind: "saved" }) },
      stubT,
    );
    expect(onApplyOps).toHaveBeenCalledWith(addNodeOps);
    expect(result).toMatchObject({ kind: "applied", beforeJson: before });
    if (result.kind === "applied") {
      expect(result.save).toEqual({ kind: "saved" });
      expect(result.appliedJson).toContain("code-1");
    }
  });

  it("全量形态：交给应用器的是校验通过的图（节点集合不变）", async () => {
    const onApplyFull = vi.fn(async () => ({ kind: "unsaved" as const }));
    const result = await attemptGraphEdit(
      { kind: "full", json: validGraph() },
      serializeGraph(emptyGraph()),
      { onApplyOps: async () => ({ kind: "saved" }), onApplyFull },
      stubT,
    );
    // 交给应用器的是归一化 + 校验之后的图（补齐缺省字段），节点集合不变
    const applied = onApplyFull.mock.calls[0][0] as never as {
      nodes: Array<{ id: string }>;
    };
    expect(applied.nodes.map((n) => n.id)).toEqual(
      validGraph().nodes.map((n) => n.id),
    );
    expect(result).toMatchObject({
      kind: "applied",
      save: { kind: "unsaved" },
    });
  });

  it("候选图没过校验：不交给应用器，带回问题清单", async () => {
    const onApplyOps = vi.fn(async () => ({ kind: "saved" as const }));
    // 孤立节点（复制首节点换个 id、不连线）→ 过得了应用器、过不了校验
    const orphan = {
      ...validGraph().nodes.find((n) => n.id === "node-1")!,
      id: "orphan",
    };
    const result = await attemptGraphEdit(
      { kind: "ops", changeSet: { ops: [{ op: "addNode", node: orphan }] } },
      serializeGraph(validGraph()),
      { onApplyOps, onApplyFull: async () => ({ kind: "saved" }) },
      stubT,
    );
    expect(onApplyOps).not.toHaveBeenCalled();
    expect(result.kind).toBe("rejected");
    if (result.kind === "rejected") {
      expect(result.issues.length).toBeGreaterThan(0);
    }
  });

  it("应用器抛错：归为 failed，文案是本地化错误键（不裸抛中文串）", async () => {
    const onApplyOps = vi.fn(() => {
      throw new Error("node-missing:ghost");
    });
    const result = await attemptGraphEdit(
      {
        kind: "ops",
        changeSet: {
          ops: [{ op: "updateNode", id: "ghost", patch: { name: "x" } }],
        },
      },
      serializeGraph(validGraph()),
      { onApplyOps, onApplyFull: async () => ({ kind: "saved" }) },
      stubT,
    );
    expect(result).toEqual({
      kind: "failed",
      message: 'chat:orchestration.editor.ai.errNodeMissing{"detail":"ghost"}',
    });
  });

  it("编辑器一侧没应用（rejected）：归为未通过校验", async () => {
    const result = await attemptGraphEdit(
      { kind: "ops", changeSet: { ops: addNodeOps } },
      serializeGraph(validGraph()),
      {
        onApplyOps: async () => ({ kind: "rejected" }),
        onApplyFull: async () => ({ kind: "rejected" }),
      },
      stubT,
    );
    expect(result).toEqual({ kind: "rejected", issues: [] });
  });

  it("当前画布解析不了：不构造候选、不交给应用器", async () => {
    const onApplyOps = vi.fn(async () => ({ kind: "saved" as const }));
    const result = await attemptGraphEdit(
      { kind: "ops", changeSet: { ops: addNodeOps } },
      "not json",
      { onApplyOps, onApplyFull: async () => ({ kind: "saved" }) },
      stubT,
    );
    expect(onApplyOps).not.toHaveBeenCalled();
    expect(result).toEqual({ kind: "currentUnparseable" });
  });

  // emptyGraph 的 node-1 是没配置完的占位节点——画布上本来就有的校验问题
  it("没过校验是因为画布上本来就有问题：不算在这次改动头上", async () => {
    const onApplyOps = vi.fn(async () => ({ kind: "saved" as const }));
    const result = await attemptGraphEdit(
      { kind: "ops", changeSet: { ops: addNodeOps } },
      serializeGraph(emptyGraph()),
      { onApplyOps, onApplyFull: async () => ({ kind: "saved" }) },
      stubT,
    );
    expect(onApplyOps).not.toHaveBeenCalled();
    expect(result).toMatchObject({ kind: "rejected", preExisting: true });
    expect(retryPlanOf(result, stubT)).toBeNull();
  });

  it("画布上本来就有问题、这次改动又带来新问题：只把新问题算在改动头上", async () => {
    // 这次改动加进来的又是一个没配置完的节点
    const result = await attemptGraphEdit(
      {
        kind: "ops",
        changeSet: { ops: [{ op: "addNode", node: newCodeNode("bad") }] },
      },
      serializeGraph(emptyGraph()),
      {
        onApplyOps: async () => ({ kind: "saved" }),
        onApplyFull: async () => ({ kind: "saved" }),
      },
      stubT,
    );
    expect(result.kind).toBe("rejected");
    const plan = retryPlanOf(result, stubT);
    expect(plan).toMatchObject({ reason: "invalid", auto: true });
    expect(plan?.detail).not.toContain("node-1");
  });
});

describe("fullReplaceNeedsConfirm", () => {
  const three = {
    ...validGraph(),
    nodes: [...validGraph().nodes, validNode],
    edges: [...validGraph().edges, { from: "node-1", to: "code-1" }],
  };

  it("新建图：怎么替换都不用确认（只有画布，撤销栈就够）", () => {
    expect(fullReplaceNeedsConfirm(three, validGraph(), true)).toBe(false);
  });

  it("已有图、替换后一半以上节点还在（带着改动的整图）：直接应用", () => {
    expect(fullReplaceNeedsConfirm(three, validGraph(), false)).toBe(false);
  });

  it("已有图、替换后丢了一半以上节点（举例用的最简流程、推倒重来）：要确认", () => {
    const minimal = {
      ...validGraph(),
      nodes: validGraph().nodes.slice(0, 1),
      edges: [],
    };
    expect(fullReplaceNeedsConfirm(three, minimal, false)).toBe(true);
  });

  it("刚好留下一半：直接应用", () => {
    const keepStartOnly = {
      ...validGraph(),
      nodes: validGraph().nodes.slice(0, 1),
      edges: [],
    };
    expect(fullReplaceNeedsConfirm(validGraph(), keepStartOnly, false)).toBe(
      false,
    );
  });
});

describe("retryPlanOf", () => {
  it("输出被截断：自动让模型重做", () => {
    expect(
      retryPlanOf(
        { kind: "unparsed", failure: { reason: "truncated" } },
        stubT,
      ),
    ).toEqual({ reason: "truncated", auto: true });
  });

  it("JSON 是变更单的写法但不合规：自动重做", () => {
    expect(
      retryPlanOf(
        {
          kind: "unparsed",
          failure: { reason: "format", editIntent: true },
        },
        stubT,
      ),
    ).toEqual({ reason: "format", auto: true });
  });

  it("JSON 只是举例（不是在写变更单）：不自动重做，留给用户决定", () => {
    expect(
      retryPlanOf(
        {
          kind: "unparsed",
          failure: { reason: "format", editIntent: false },
        },
        stubT,
      ),
    ).toEqual({ reason: "format", auto: false });
  });

  it("没过校验：自动重做，问题清单的本地化文案随提示带给模型", () => {
    const plan = retryPlanOf(
      {
        kind: "rejected",
        issues: [
          { code: "duplicateStartNode" },
          { code: "edgeMissing", params: { id: "node-9" } },
        ],
      },
      stubT,
    );
    expect(plan).toEqual({
      reason: "invalid",
      auto: true,
      detail:
        'chat:orchestration.validation.duplicateStartNode{}; chat:orchestration.validation.edgeMissing{"id":"node-9"}',
    });
  });

  it("没过校验但问题清单为空（编辑器一侧拒绝）：仍自动重做，不带明细", () => {
    expect(retryPlanOf({ kind: "rejected", issues: [] }, stubT)).toEqual({
      reason: "invalid",
      auto: true,
    });
  });

  it("问题很多时提示里只带前 5 条（不让提示吞掉上下文）", () => {
    const plan = retryPlanOf(
      {
        kind: "rejected",
        issues: Array.from({ length: 9 }, (_, i) => ({ code: `issue${i}` })),
      },
      stubT,
    );
    expect(plan?.detail?.split("; ")).toHaveLength(5);
    expect(plan?.detail).toContain("validation.issue0");
    expect(plan?.detail).not.toContain("issue5");
  });

  it("应用报错：自动重做，错误文案随提示带给模型", () => {
    expect(
      retryPlanOf({ kind: "failed", message: "节点不存在：ghost" }, stubT),
    ).toEqual({
      reason: "applyError",
      auto: true,
      detail: "节点不存在：ghost",
    });
  });

  it("应用成功、或当前画布本身解析不了：不重做", () => {
    expect(
      retryPlanOf(
        {
          kind: "applied",
          beforeJson: "",
          appliedJson: "",
          save: { kind: "saved" },
        },
        stubT,
      ),
    ).toBeNull();
    expect(retryPlanOf({ kind: "currentUnparseable" }, stubT)).toBeNull();
  });

  it("保存撞上版本冲突：可以基于最新的图重做，但不自动——先让用户看看别处改了什么", () => {
    expect(retryPlanOf({ kind: "conflict" }, stubT)).toEqual({
      reason: "conflict",
      auto: false,
    });
  });
});
