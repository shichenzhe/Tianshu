/**
 * 全新执行入口统一归一（automation/webhook 通道 default 填充修复）：
 * 通道归一职责此前按「通道各自负责」裁定分散——runTest（graph.repo
 * normalizeInputsFor）与 run_workflow 工具归一在通道层，automation
 * （inputs 恒 {}）与 webhook（POST body 直通）漏归一：非必填变量的
 * default 不填充 → 模板渲染期炸「模板变量未定义」（事实必填）。
 * 本套锁定 runGraph 全新执行路径的兜底归一（幂等——已归一通道二次
 * 归一无害）：
 * - 非必填 + default + inputs 缺值 → default 填充后渲染（success）
 * - required 缺失 → 结构化 inputs_invalid 落 failed run（可读报错
 *   取代模板渲染期 GraphTemplateError）
 * - 已填值经二次归一原样保留（runTest 通道幂等回归锁）
 */
import { afterEach, describe, expect, it } from "vitest";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseMessage } from "@langchain/core/messages";
import { AIMessageChunk } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import {
  executeGraphRun,
  installGraphExecutor,
  resetGraphExecutor,
  type GraphExecutorPorts,
  type GraphRow,
} from "./index";

/** 回显 prompt 替身：_generate 把收到的消息全文回显——断言模板渲染
 *  产物（default 填充是否生效）的最短路径 */
class EchoPromptModel extends BaseChatModel {
  seenPrompts: string[] = [];
  constructor() {
    super({});
  }
  _llmType(): string {
    return "echo-prompt";
  }
  async _generate(
    messages: BaseMessage[],
  ): Promise<{ generations: ChatGenerationChunk[] }> {
    const text = messages
      .map((m) => (typeof m.content === "string" ? m.content : ""))
      .join("\n");
    this.seenPrompts.push(text);
    const chunk = new AIMessageChunk({ content: text });
    return {
      generations: [new ChatGenerationChunk({ text, message: chunk })],
    };
  }
}

/** 最小内存 ports：run 行捕获（断言 failed 收尾 error）+ 单模型装载 */
function makePorts(model: EchoPromptModel) {
  const finishedRuns: Array<Record<string, unknown>> = [];
  const ports: GraphExecutorPorts = {
    createRunRow: async () => 9,
    finishRunRow: async (p) => {
      finishedRuns.push({ ...p });
    },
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
      type: "openai-compatible",
      baseUrl: "http://localhost:9",
      apiKey: "k",
      extraHeaders: null,
    }),
    listLibraryFileRows: async () => [],
    markTaskModelMissing: async () => {},
    pushNodeStatus: () => {},
    notify: () => "shown",
    recordLlmStep: () => {},
    recordToolStep: () => {},
    emitAutomationChanged: () => {},
    skillsDir: () => "/tmp/tianshu-core-input-norm/skills",
    libraryDir: () => "/tmp/tianshu-core-input-norm/library",
    workflowAssetsDir: () => "/tmp/tianshu-core-input-norm/workflow-assets",
    createChatModel: () => model as unknown as BaseChatModel,
    openProviderSecrets: async (row) => ({
      apiKey: row.apiKey ?? undefined,
      extraHeaders: row.extraHeaders ?? undefined,
    }),
    signAcs3: () => ({ headers: {}, authorization: "" }),
    commandGate: () => "allow",
    fileGate: () => "allow",
    normalizeWorkspacePath: (directoryPath) => directoryPath,
    loadSkills: () => [],
    collectTools: async () => [],
    resolveAutomationPermissions: () => ({
      fullAccess: () => true,
      isToolAllowed: async () => true,
      requestApproval: async () => true,
    }),
    rememberedToolOf: () => async () => false,
    advanceTask: async () => {},
    extractDocumentText: async () => ({ ok: true, text: "" }),
    upsertChunks: async () => {},
    searchChunks: async () => [],
    searchFts: async () => [],
    runDatabaseQuery: async () => ({}),
    formatDbResult: () => "",
    log: { warn: () => {}, error: () => {}, info: () => {} },
  };
  return { ports, finishedRuns };
}

/** start → llm 双节点图：prompt 引用 {{input.topic}}（模板渲染必经） */
function graphOf(inputSchema: Record<string, unknown>): GraphRow {
  return {
    id: 5,
    userId: 1,
    graphJson: JSON.stringify({
      version: 1,
      inputSchema,
      nodes: [
        { id: "start", name: "开始", kind: "start", variables: ["topic"] },
        {
          id: "writer",
          name: "写作",
          kind: "llm",
          modelId: 1,
          prompt: "就 {{input.topic}} 写一句",
        },
      ],
      edges: [
        { from: "start", to: "writer" },
        { from: "writer", to: "END" },
      ],
    }),
  };
}

const runParams = (graph: GraphRow, inputs: Record<string, unknown>) => ({
  graph,
  task: null,
  inputs,
  triggerType: "manual" as const,
  attempt: 1,
  abort: new AbortController().signal,
  workspace: { id: 9, directoryPath: null },
});

afterEach(() => {
  resetGraphExecutor();
});

describe("全新执行入口统一归一（automation/webhook 兜底）", () => {
  it("非必填变量 + default + inputs 缺值 → default 填充渲染（不再炸「模板变量未定义」）", async () => {
    const model = new EchoPromptModel();
    const { ports, finishedRuns } = makePorts(model);
    installGraphExecutor(ports);
    const status = await executeGraphRun(
      runParams(
        graphOf({
          topic: { type: "string", required: false, default: "默认主题" },
        }),
        {},
      ),
    );
    expect(status).toBe("success");
    expect(model.seenPrompts.join("\n")).toContain("默认主题");
    expect(finishedRuns[0]?.status).toBe("success");
  });

  it("required 缺失 → 结构化 inputs_invalid 落 failed run（可读报错）", async () => {
    const model = new EchoPromptModel();
    const { ports, finishedRuns } = makePorts(model);
    installGraphExecutor(ports);
    const status = await executeGraphRun(
      runParams(graphOf({ topic: { type: "string", required: true } }), {}),
    );
    expect(status).toBe("failed");
    // finishRunRow 的 error 为 formatRunError 聚合串（<code>: <message>）
    expect(String(finishedRuns[0]?.error)).toContain("inputs_invalid");
    expect(String(finishedRuns[0]?.error)).toContain("缺少必填输入");
  });

  it("已填值二次归一幂等（runTest 通道语义回归锁）", async () => {
    const model = new EchoPromptModel();
    const { ports } = makePorts(model);
    installGraphExecutor(ports);
    const status = await executeGraphRun(
      runParams(graphOf({ topic: "string" }), { topic: "已填主题" }),
    );
    expect(status).toBe("success");
    expect(model.seenPrompts.join("\n")).toContain("已填主题");
  });
});
