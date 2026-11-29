/**
 * 节点内 agent 步骤行装配（C2 批 Task 5，trace 粒度展示面）：T2 per-step
 * 事件（llmCallEvent/toolCallEvent 三键行）按 T4 切界归属规则挂
 * graphRunNode 行——desktop orchestration:runNodes 通道与 server
 * automation/runNodes 端点同源消费（mirror 单源，无 N+1：事件行由调用方
 * 一次批查传入，本函数纯内存装配）。
 *
 * 归属规则与 otel-export 同源（groupByInstance 直接复用）：同 nodeId 事件
 * 按行 id 序（落库序=执行序）扫描，nodeRound 不大于组内已见最大值即执行
 * 实例切界（实例内 agent 轮值严格递增，重入重置为界）；第 k 组挂该节点
 * round=k 行（round 缺席视为 1）；组数多于行数（远端 skew 防御形态）多余
 * 组归最大 round 行——展示侧与导出侧永不冲突（同一规则单源）。
 *
 * 步骤组内排序 (createdAt, 表序 llm 先, 行 id)——与 otel-export 同款平局
 * 键（两表 id 序列独立，跨表时序以 createdAt 近似重建）。
 *
 * wire 形状（GraphNodeStepRecord，protocol 单份）：llm 步 modelId/
 * modelName/promptTokens/completionTokens/durationMs；tool 步 toolName/ok/
 * durationMs——ok 由 toolCallEvent.state done→true 在本函数内映射（exportTrace
 * 通道边界同口径）；modelName 为调用方批查 model 表补位的 id→name 映射
 * （monitor.repo 同款先例），未命中 null（展示层回落 #id）。
 * 旧 run/chat 类/非 llm 节点零事件：steps 字段不透出（可选字段缺省，
 * 旧 UI 零感知、wire 无空数组占位）。
 */

import type { GraphNodeStepRecord } from "@tianshu/protocol";
import { groupByInstance } from "./otel-export";

/** llmCallEvent 行结构投影（graph 场景三键在场的行；createdAt 为组内
 * 排序键，Prisma Date / wire ISO string 双形态） */
export interface NodeStepLlmRow {
  id: number;
  graphRunId: number | null;
  graphNodeId: string | null;
  /** 节点内 agent 循环轮（1 基，执行实例内递增） */
  nodeRound: number | null;
  modelId: number | null;
  inputTokens: number;
  outputTokens: number;
  durationMs: number | null;
  createdAt: string | Date;
}

/** toolCallEvent 行结构投影（state 原样——done→true 映射在装配内） */
export interface NodeStepToolRow {
  id: number;
  graphRunId: number | null;
  graphNodeId: string | null;
  nodeRound: number | null;
  toolName: string;
  /** done | denied | error（toolCallEvent.state） */
  state: string;
  durationMs: number | null;
  createdAt: string | Date;
}

/** graphRunNode 行结构投影（round=环图执行轮，缺席视为 1） */
export interface NodeStepNodeRow {
  id: number;
  runId: number;
  nodeId: string;
  round?: number | null;
}

/** 事件 createdAt 统一毫秒（Prisma Date / wire ISO string 双形态，与
 * otel-export eventMs 同口径） */
function eventMs(createdAt: string | Date): number {
  const ms =
    typeof createdAt === "string" ? Date.parse(createdAt) : createdAt.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * attachNodeSteps：节点行集 + 两事件行集（调用方一次批查直传）→ 行序
 * 保持的节点行数组，每行可选挂 steps（该执行实例的步骤序列；零事件行
 * 字段整体缺席）。models 为 id→name 补位映射（通道层批查 model 表）。
 * 事件防御过滤与 otel-export 同款：graphRunId 不匹配/graphNodeId 缺席/
 * 未知节点事件跳过（不产孤儿步骤）。
 */
export function attachNodeSteps<R extends NodeStepNodeRow>(
  nodeRows: readonly R[],
  llmEvents?: readonly NodeStepLlmRow[],
  toolEvents?: readonly NodeStepToolRow[],
  models: readonly { id: number; name: string | null }[] = [],
): Array<R & { steps?: GraphNodeStepRecord[] }> {
  if (nodeRows.length === 0) {
    return [];
  }
  const runId = nodeRows[0]!.runId;
  const modelNameOf = new Map(models.map((m) => [m.id, m.name]));
  // 事件防御过滤 + 按 nodeId 分桶（行 id 升序 = 落库序 = 执行序）
  const nodeIds = new Set(nodeRows.map((n) => n.nodeId));
  const llmByNode = new Map<string, NodeStepLlmRow[]>();
  const toolByNode = new Map<string, NodeStepToolRow[]>();
  for (const e of llmEvents ?? []) {
    if (
      e.graphRunId !== runId ||
      e.graphNodeId === null ||
      !nodeIds.has(e.graphNodeId)
    ) {
      continue;
    }
    const bucket = llmByNode.get(e.graphNodeId) ?? [];
    bucket.push(e);
    llmByNode.set(e.graphNodeId, bucket);
  }
  for (const e of toolEvents ?? []) {
    if (
      e.graphRunId !== runId ||
      e.graphNodeId === null ||
      !nodeIds.has(e.graphNodeId)
    ) {
      continue;
    }
    const bucket = toolByNode.get(e.graphNodeId) ?? [];
    bucket.push(e);
    toolByNode.set(e.graphNodeId, bucket);
  }
  // 节点行按 nodeId 分组，组→行映射与 otel-export 同款（组 k ↔ round=k
  // 行；越界回落最大 round 行）；每行步骤按 (createdAt, llm 先, id) 排序
  const rowsByNode = new Map<string, NodeStepNodeRow[]>();
  for (const row of nodeRows) {
    const bucket = rowsByNode.get(row.nodeId) ?? [];
    bucket.push(row);
    rowsByNode.set(row.nodeId, bucket);
  }
  const stepsByRowId = new Map<
    number,
    Array<{
      rank: number;
      id: number;
      at: number;
      record: GraphNodeStepRecord;
    }>
  >();
  for (const [nodeId, rows] of rowsByNode) {
    const sorted = [...rows].sort(
      (a, b) => (a.round ?? 1) - (b.round ?? 1) || a.id - b.id,
    );
    const llmGroups = groupByInstance(llmByNode.get(nodeId) ?? []);
    const toolGroups = groupByInstance(toolByNode.get(nodeId) ?? []);
    const groupCount = Math.max(llmGroups.length, toolGroups.length);
    for (let g = 0; g < groupCount; g++) {
      const target = sorted[Math.min(g, sorted.length - 1)]!;
      const bucket = stepsByRowId.get(target.id) ?? [];
      for (const e of llmGroups[g] ?? []) {
        bucket.push({
          rank: 0,
          id: e.id,
          at: eventMs(e.createdAt),
          record: {
            kind: "llm",
            nodeRound: e.nodeRound ?? 1,
            modelId: e.modelId,
            modelName:
              e.modelId === null ? null : (modelNameOf.get(e.modelId) ?? null),
            promptTokens: e.inputTokens,
            completionTokens: e.outputTokens,
            durationMs: e.durationMs,
          },
        });
      }
      for (const e of toolGroups[g] ?? []) {
        bucket.push({
          rank: 1,
          id: e.id,
          at: eventMs(e.createdAt),
          record: {
            kind: "tool",
            nodeRound: e.nodeRound ?? 1,
            toolName: e.toolName,
            ok: e.state === "done",
            durationMs: e.durationMs,
          },
        });
      }
      stepsByRowId.set(target.id, bucket);
    }
  }
  return nodeRows.map((row) => {
    const bucket = stepsByRowId.get(row.id);
    if (!bucket || bucket.length === 0) {
      return row;
    }
    bucket.sort((a, b) => a.at - b.at || a.rank - b.rank || a.id - b.id);
    return { ...row, steps: bucket.map((s) => s.record) };
  });
}
