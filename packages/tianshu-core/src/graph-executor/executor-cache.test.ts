/**
 * B4 批 Task 4：graph llm 节点面 cache_control 断点（brief 测试清单 ③）。
 * 严格 provider.type 门控经 ports loadProviderRow 链——runtime.provider.type
 * = "anthropic" 时 system 静态前缀注 ephemeral 断点（graph 面无 conversation
 * 断点，spec 设计决定 2）；openai-compatible 等其余族 SystemMessage 原样
 * 字符串（请求面零 cache_control 污染，Review Focus 4）。
 * 骨架同 executor-ports.test.ts（fake ports 内存 run 库 + fake 模型捕获
 * invoke 入参）。
 */
import { describe, expect, it, vi } from "vitest";
import { SystemMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  type GraphExecutorPorts,
  type GraphRow,
} from "./index";

/** 捕获 invoke 入参的 fake 模型（文本回复，usage 缺省不牵连记账面） */
const capturingModel = () => {
  const seen: Array<{ messages: Array<{ content: unknown }> }> = [];
  const model = {
    invoke: vi.fn(async (messages: Array<{ content: unknown }>) => {
      seen.push({ messages });
      return { content: "节点产出" };
    }),
  };
  return { model, seen };
};

const makePorts = (model: object, providerType: string): GraphExecutorPorts =>
  ({
    createRunRow: async () => 9,
    finishRunRow: async () => {},
    findNodeRounds: async () => 0,
    upsertNodeRecord: async () => ({}),
    findGraphRow: async () => null,
    loadModelRow: async () => ({
      id: 1,
      providerId: 2,
      modelId: "test-model",
      type: "llm",
    }),
    loadProviderRow: async () => ({
      type: providerType,
      baseUrl: "http://localhost:9",
      apiKey: "k",
      extraHeaders: null,
    }),
    listLibraryFileRows: async () => [],
    markTaskModelMissing: async () => {},
    pushNodeStatus: () => "shown" as never,
    notify: () => "shown" as never,
    recordMonitorEvents: () => {},
    skillsDir: () => "/tmp/tianshu-core-cache/skills",
    libraryDir: () => "/tmp/tianshu-core-cache/library",
    workflowAssetsDir: () => "/tmp/tianshu-core-cache/workflow-assets",
    createChatModel: () => model as unknown as BaseChatModel,
    toLangChainTools: () => [],
    openProviderSecrets: async (row) => ({
      apiKey: row.apiKey ?? undefined,
      extraHeaders: row.extraHeaders ?? undefined,
    }),
    signAcs3: () => ({ headers: {}, authorization: "" }),
    commandGate: () => "allow" as never,
    fileGate: () => "allow" as never,
    normalizeWorkspacePath: (directoryPath: string) => directoryPath,
    loadSkills: () => [],
    collectTools: async () => [],
    resolveAutomationPermissions: (accessMode: string) => ({
      fullAccess: () => accessMode === "full",
      isToolAllowed: async () => accessMode === "full",
      requestApproval: async () => accessMode === "full",
    }),
    rememberedToolOf: () => async () => false,
    advanceTask: async () => {},
    extractDocumentText: async () => ({ ok: true, text: "" }),
    upsertChunks: async () => {},
    searchChunks: async () => [],
    searchFts: async () => [],
    runDatabaseQuery: async () => ({}),
    formatDbResult: () => "",
    log: { info: () => {}, warn: () => {}, error: () => {} },
  }) as unknown as GraphExecutorPorts;

/** 单 llm 节点图：systemPrompt 静态前缀 + start→llm→END */
const systemNodeGraph: GraphRow = {
  id: 5,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "llm",
        name: "生成",
        kind: "llm",
        modelId: 1,
        systemPrompt: "静态前缀字节",
        prompt: "就 {{input.topic}} 写一句问候",
        tools: false,
        outputMode: "text",
      },
    ],
    edges: [
      { from: "start", to: "llm" },
      { from: "llm", to: "END" },
    ],
  }),
};

const runOnce = async (): Promise<"success" | "failed" | "interrupted"> =>
  executeGraphRun({
    graph: systemNodeGraph,
    task: null,
    inputs: { topic: "天枢" },
    triggerType: "manual",
    attempt: 1,
    abort: new AbortController().signal,
    workspace: { id: 9, directoryPath: null },
  });

describe("graph llm 节点面 cache_control 断点（严格 type 门控）", () => {
  it("anthropic 族：SystemMessage content 为单文本块携 ephemeral cache_control，文本逐字节保真；human 不标（graph 面无 conversation 断点）", async () => {
    const { model, seen } = capturingModel();
    installGraphExecutor(makePorts(model, "anthropic"));
    try {
      expect(await runOnce()).toBe("success");
      expect(seen).toHaveLength(1);
      const [system, human] = seen[0].messages;
      expect(system).toBeInstanceOf(SystemMessage);
      expect(system.content).toEqual([
        {
          type: "text",
          text: "静态前缀字节",
          cache_control: { type: "ephemeral" },
        },
      ]);
      // conversation 断点不落 graph 面（spec 设计决定 2）
      expect(human.content).toBe("就 天枢 写一句问候");
      expect(JSON.stringify(human.content)).not.toContain("cache_control");
    } finally {
      resetGraphExecutor();
    }
  });

  it("openai-compatible 族：SystemMessage 原样字符串，请求面零 cache_control", async () => {
    const { model, seen } = capturingModel();
    installGraphExecutor(makePorts(model, "openai-compatible"));
    try {
      expect(await runOnce()).toBe("success");
      const [system, human] = seen[0].messages;
      expect(system).toBeInstanceOf(SystemMessage);
      expect(system.content).toBe("静态前缀字节");
      expect(human.content).toBe("就 天枢 写一句问候");
      expect(JSON.stringify(seen[0].messages)).not.toContain("cache_control");
    } finally {
      resetGraphExecutor();
    }
  });
});
