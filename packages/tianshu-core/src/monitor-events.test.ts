import { describe, expect, it, vi } from "vitest";
import { recordLlmCall, recordToolCall } from "./monitor-events";

describe("recordLlmCall meta 透传（专家团可观测性批）", () => {
  it("meta 字段随事件原样落 llmCallEvent.create（成员名/轮次承载）", async () => {
    const create = vi.fn(async () => ({}));
    await recordLlmCall(
      { llmCallEvent: { create } },
      {
        userId: 1,
        scene: "chat",
        modelId: 2,
        sessionId: 3,
        inputTokens: 100,
        outputTokens: 50,
        durationMs: 1200,
        meta: JSON.stringify({ kind: "member", member: "顾大局", round: 1 }),
      },
    );
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scene: "chat",
        meta: '{"kind":"member","member":"顾大局","round":1}',
      }),
    });
  });

  it("meta 缺席不携带键（server 侧无列 schema 依赖此形态）", async () => {
    const create = vi.fn(async () => ({}));
    await recordLlmCall(
      { llmCallEvent: { create } },
      {
        scene: "chat",
        inputTokens: 1,
        outputTokens: 1,
      },
    );
    const data = create.mock.calls[0][0].data as Record<string, unknown>;
    expect("meta" in data).toBe(false);
  });

  it("prisma 缺席静默跳过（纯函数测试形态）", async () => {
    await expect(
      recordLlmCall(undefined, {
        scene: "chat",
        inputTokens: 1,
        outputTokens: 1,
      }),
    ).resolves.toBeUndefined();
  });
});

describe("recordToolCall 静默吞错", () => {
  it("create 抛错不外泄（埋点失败不影响主流程）", async () => {
    const create = vi.fn(async () => {
      throw new Error("db down");
    });
    await expect(
      recordToolCall(
        { toolCallEvent: { create } },
        { scene: "chat", toolName: "dispatch", state: "done" },
      ),
    ).resolves.toBeUndefined();
  });
});

describe("recordLlmCall/recordToolCall 图三关联键（C2 批 Task 1）", () => {
  const keys = { graphRunId: 7, graphNodeId: "node-1", nodeRound: 2 };

  it("llm 事件带三键透传落 create（graph 场景 per-step 挂节点）", async () => {
    const create = vi.fn(async () => ({}));
    await recordLlmCall(
      { llmCallEvent: { create } },
      {
        userId: 1,
        scene: "graph",
        modelId: 3,
        sessionId: 4,
        graphId: 5,
        inputTokens: 10,
        outputTokens: 2,
        // 三键直接写字面量（spread 绕过 excess property 检查——类型面红于此）
        graphRunId: 7,
        graphNodeId: "node-1",
        nodeRound: 2,
      },
    );
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining(keys),
    });
  });

  it("llm 事件三键缺席不携带键（chat/automation 面现状 NULL，零行为变化）", async () => {
    const create = vi.fn(async () => ({}));
    await recordLlmCall(
      { llmCallEvent: { create } },
      { scene: "chat", inputTokens: 1, outputTokens: 1 },
    );
    const data = create.mock.calls[0][0].data as Record<string, unknown>;
    expect("graphRunId" in data).toBe(false);
    expect("graphNodeId" in data).toBe(false);
    expect("nodeRound" in data).toBe(false);
  });

  it("tool 事件带三键透传落 create", async () => {
    const create = vi.fn(async () => ({}));
    await recordToolCall(
      { toolCallEvent: { create } },
      {
        scene: "graph",
        toolName: "web_search",
        state: "done",
        durationMs: 800,
        graphRunId: 7,
        graphNodeId: "node-1",
        nodeRound: 2,
      },
    );
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining(keys),
    });
  });

  it("tool 事件三键缺席不携带键（chat 面现状 NULL，零行为变化）", async () => {
    const create = vi.fn(async () => ({}));
    await recordToolCall(
      { toolCallEvent: { create } },
      { scene: "chat", toolName: "dispatch", state: "done" },
    );
    const data = create.mock.calls[0][0].data as Record<string, unknown>;
    expect("graphRunId" in data).toBe(false);
    expect("graphNodeId" in data).toBe(false);
    expect("nodeRound" in data).toBe(false);
  });
});

describe("MonitorScene 扩 uitest（AJ6，uitest-llm-judgment 批 1）", () => {
  it("scene 扩 uitest（AJ6）：复核/断言/诊断事件可落（fire-and-forget 静默吞错口径不变）", async () => {
    const create = vi.fn(async () => null);
    await recordLlmCall(
      { llmCallEvent: { create } },
      { scene: "uitest", inputTokens: 1, outputTokens: 2 },
    );
    expect(create.mock.calls[0]?.[0]?.data?.scene).toBe("uitest");
  });
});
