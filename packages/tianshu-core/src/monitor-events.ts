/**
 * 监控埋点（token/工具监控 spec §4；MO 批 2026-10-27 收编 @tianshu/core
 * 自 mirror electron/domains/ai/monitor/monitor-events.ts——mirror 原位
 * re-export）：fire-and-forget 写入、静默吞错（埋点属可观测性，失败绝不
 * 影响主流程）、PrismaLike 缺席（纯函数测试/独立形态）静默跳过——
 * skill-stats 先例同款。
 */
import type { MessageBlock } from "@tianshu/protocol";

export type MonitorScene = "chat" | "graph" | "automation";

export interface LlmCallEventInput {
  userId?: number | null;
  scene: MonitorScene;
  modelId?: number | null;
  sessionId?: number | null;
  graphId?: number | null;
  inputTokens: number;
  outputTokens: number;
  /**
   * 缓存读命中 token（B4 批 Task 5）：usage 块 cacheReadTokens 透传——
   * 列由桌面 ensureMonitorTables 幂等补建 + server 迁移成对；缺席（旧
   * 块/非缓存族）不落（null）
   */
  cacheReadTokens?: number;
  /** 缓存写 token（anthropic cache_creation_input_tokens 等价面） */
  cacheCreationTokens?: number;
  /**
   * 图 run 关联键三列（C2 批 Task 1，trace 粒度）：graph 场景 per-step
   * 事件挂节点——graphRunId 对 automationRun.id、graphNodeId 对
   * graphRunNode.nodeId、nodeRound 节点内第几轮 agent 循环（1 基）。
   * 列由桌面 ensureMonitorTables 幂等补建 + server 迁移成对；chat/
   * automation 面调用点不传（缺席不落 null，现状零变化）
   */
  graphRunId?: number | null;
  /** 关联 graphRunNode.nodeId（executor 节点字符串 id） */
  graphNodeId?: string | null;
  /** 节点内第几轮 agent 循环（1 基；非循环节点恒 1） */
  nodeRound?: number | null;
  durationMs?: number | null;
  /** 元信息 JSON 串（专家团可观测性批 2026-11-05）：成员补全行携带
   *  {kind:"member", member, round}；列由桌面 ensureMonitorTables 幂等
   *  补建，server 侧 schema 无此列不传（可选字段缺席不落） */
  meta?: string;
}

export interface ToolCallEventInput {
  userId?: number | null;
  scene: MonitorScene;
  toolName: string;
  state: "done" | "denied" | "error";
  durationMs?: number | null;
  sessionId?: number | null;
  /**
   * 图 run 关联键三列（C2 批 Task 1，trace 粒度）：与 LlmCallEventInput
   * 同构——graph 场景 per-step 工具事件挂节点；chat/automation 面不传
   * （缺席不落 null，现状零变化）
   */
  graphRunId?: number | null;
  /** 关联 graphRunNode.nodeId（executor 节点字符串 id） */
  graphNodeId?: string | null;
  /** 节点内第几轮 agent 循环（1 基；非循环节点恒 1） */
  nodeRound?: number | null;
}

/** prisma delegate 结构子集（注入 stub/真实客户端均可，skill-stats 先例） */
export interface LlmCallPrismaLike {
  llmCallEvent: {
    create(args: {
      data: Omit<LlmCallEventInput, "scene"> & { scene: string };
    }): Promise<unknown>;
  };
}

export interface ToolCallPrismaLike {
  toolCallEvent: {
    create(args: {
      data: Omit<ToolCallEventInput, "scene"> & { scene: string };
    }): Promise<unknown>;
  };
}

/**
 * blocks 内 usage 块提取；缺失（错误轮次/中止）返回 null（spec §4.1 #1）。
 * B4 批 Task 5：缓存计量字段透传（可选——旧块无字段为 undefined，调用
 * 方按缺席处理；协议向后兼容）
 */
export function usageFromBlocks(blocks: MessageBlock[]): {
  input: number;
  output: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
} | null {
  const usage = blocks.find(
    (b): b is Extract<MessageBlock, { type: "usage" }> => b.type === "usage",
  );
  if (!usage) {
    return null;
  }
  return {
    input: usage.input,
    output: usage.output,
    ...(usage.cacheReadTokens !== undefined
      ? { cacheReadTokens: usage.cacheReadTokens }
      : {}),
    ...(usage.cacheCreationTokens !== undefined
      ? { cacheCreationTokens: usage.cacheCreationTokens }
      : {}),
  };
}

export async function recordLlmCall(
  prisma: LlmCallPrismaLike | undefined,
  event: LlmCallEventInput,
): Promise<void> {
  if (!prisma) {
    return;
  }
  try {
    await prisma.llmCallEvent.create({ data: event });
  } catch {
    // 埋点属可观测性，静默吞错（core 零依赖无 Log——失败绝不影响主流程）
  }
}

export async function recordToolCall(
  prisma: ToolCallPrismaLike | undefined,
  event: ToolCallEventInput,
): Promise<void> {
  if (!prisma) {
    return;
  }
  try {
    await prisma.toolCallEvent.create({ data: event });
  } catch {
    // 同上：静默吞错
  }
}

/** graph trace 行结构子集（TraceEntry 的聚合所需列） */
export interface GraphTraceLike {
  name: string;
  durationMs: number;
  tokens?: { promptTokens: number; completionTokens: number };
  toolCalls?: Array<{ name: string; ok: boolean; durationMs: number }>;
}

/** trace → 监控事件（纯函数，spec §4.1 #4）：带 tokens 节点逐个一行
 * llm 事件（modelId 恒 null：trace 无模型归属），toolCalls 逐条工具事件 */
export function buildGraphMonitorEvents(input: {
  graphId: number;
  userId?: number | null;
  sessionId?: number | null;
  trace: GraphTraceLike[];
}): { llm: LlmCallEventInput[]; tools: ToolCallEventInput[] } {
  const llm: LlmCallEventInput[] = [];
  const tools: ToolCallEventInput[] = [];
  for (const entry of input.trace) {
    if (entry.tokens) {
      llm.push({
        userId: input.userId,
        scene: "graph",
        modelId: null,
        sessionId: input.sessionId,
        graphId: input.graphId,
        inputTokens: entry.tokens.promptTokens,
        outputTokens: entry.tokens.completionTokens,
        durationMs: entry.durationMs,
      });
    }
    for (const call of entry.toolCalls ?? []) {
      tools.push({
        userId: input.userId,
        scene: "graph",
        toolName: call.name,
        state: call.ok ? "done" : "error",
        durationMs: call.durationMs,
        sessionId: input.sessionId,
      });
    }
  }
  return { llm, tools };
}

/** graph 收尾一次性写入（recordLlmCall/recordToolCall 已各自吞错） */
export async function recordGraphMonitorEvents(
  prisma: (LlmCallPrismaLike & ToolCallPrismaLike) | undefined,
  input: Parameters<typeof buildGraphMonitorEvents>[0],
): Promise<void> {
  if (!prisma) {
    return;
  }
  const { llm, tools } = buildGraphMonitorEvents(input);
  await Promise.all([
    ...llm.map((event) => recordLlmCall(prisma, event)),
    ...tools.map((event) => recordToolCall(prisma, event)),
  ]);
}
