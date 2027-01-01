/**
 * 监控埋点（token/工具监控 spec §4；MO 批 2026-10-27 收编 @tianshu/core
 * 自 mirror electron/domains/ai/monitor/monitor-events.ts——mirror 原位
 * re-export）：fire-and-forget 写入、静默吞错（埋点属可观测性，失败绝不
 * 影响主流程）、PrismaLike 缺席（纯函数测试/独立形态）静默跳过——
 * skill-stats 先例同款。
 * C2 批 Task 2（trace 粒度 2026-11-29）：run 尾派生录制退役——
 * recordGraphMonitorEvents/buildGraphMonitorEvents（trace 摘要 → 事件：
 * 每带 tokens 节点一条 llm 事件、modelId 恒 null、tokens 只取末消息
 * usage 的低估口径）已删除，graph 面事件链改为 executor per-step 直落
 * （graph-executor recordLlmStep/recordToolStep ports——逐事件求和即
 * 图面聚合新口径，保留派生面即双计，spec 设计决定 3）。chat/automation
 * 面的 recordLlmCall/recordToolCall 调用零改动（三键缺席恒 null）。
 */
import type { MessageBlock } from "@tianshu/protocol";

/** 监控场景（AJ6 2026-12-31 uitest-llm-judgment spec 扩 uitest）：uitest
 *  面一次性调用（视觉复核 review / ai 断言 assert / 失败诊断 diagnose）
 *  经 meta JSON 携 { purpose, caseId, runId, stepIndex? } 区分用途 */
export type MonitorScene = "chat" | "graph" | "automation" | "uitest";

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
