/**
 * OTel span 树导出器（C2 批 Task 4，trace 粒度）：graph run 的节点行 +
 * 两事件表行 → OTel 标准 span 数组（节点父 span + 节点内每步子 span）。
 * 纯函数零依赖（node:crypto 确定性哈希），desktop orchestration:exportTrace
 * 通道与 server automation/exportTrace 端点同源消费——落盘/返回载荷即本
 * 函数输出（双端镜像单源，spec 反目标「自研 span 方言」：字段集对齐
 * OTel SDK spans 数据模型最小可用子集——name/kind/timestamps/attributes/
 * status/parentSpanId 必备，resource/links 缺席合法）。
 *
 * id 派生（确定性，同输入同导出）：traceId = 32-hex sha256(graphRunId)
 * （graphRunId 为 Int 自增非 uuid，直填非法 OTel——spec 设计决定 2）；
 * spanId = sha256(traceId + 前缀 + 事件/节点行 id) 截 16-hex。T2 review
 * 修正：spec 原式 hash(runId+nodeId+round+stepIndex) 在环图重入下必撞
 * （事件表 nodeRound=节点内 agent 循环轮，重入逐次执行各自从头计，
 * (runId,nodeId,round) 跨执行不唯一且事件表无执行实例列）——并入两表
 * 自增行 id（天然唯一）即免碰撞且零 schema 变更；备选「补执行实例列」
 * 否决（T1 已收口，动表代价不匹配）。
 *
 * 步骤归属（两轮语义对齐，final review F-1 修正为 llm 锚切段）：
 * graphRunNode.round=环图执行轮（(runId,nodeId,round) 唯一）；事件
 * nodeRound=执行实例内 agent 循环轮（重入重置）。同 nodeId 两表事件
 * 合并按 (createdAt, llm 先, 行 id) 流序，llm 事件作实例边界锚（实例
 * 内 llm 轮值严格递增，轮值回落/恒等即重入切界——精确）；工具事件
 * 不触发切界（同轮 N 工具共用同一 nodeRound，见 segmentNodeEvents
 * 头注释），归当前段；段 k 挂该节点 round=k 行，段数多于行数（远端
 * skew 防御形态）多余段归最大 round 行。零 llm 锚退化轮值重置切界。
 * 已知近似边界（under-cut，维持披露）：前实例末轮小于后实例首批记录
 * 轮且后实例整段零 llm 锚时切界不触发，事件并入前实例（计量归属近似，
 * 结构闭合不受影响）。步骤 span 组内按 (createdAt, 表序 llm 先,
 * 行 id) 排序——两表 id 序列独立，跨表时序以 createdAt 近似重建。
 */

import { createHash } from "node:crypto";

/** 节点行结构投影（graphRunNode 表；desktop/server prisma 行天然满足，
 * startedAt 为 ISO string 列原样透传） */
export interface OtelNodeRow {
  id: number;
  runId: number;
  nodeId: string;
  /** 环图执行轮（C3-b）；缺席视为 1（旧远端/单轮缺省口径） */
  round?: number | null;
  nodeName: string | null;
  status: string;
  /** 失败结构化 JSON 序列（{ code, message, detail }）——status.message
   * 摘要来源（解析 message，非法/缺席省略） */
  errorJson: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  durationMs: number;
  startedAt: string;
}

/** llmCallEvent 行结构投影（graph 场景三键在场的行） */
export interface OtelLlmEventRow {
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

/** toolCallEvent 行结构投影（graph 场景三键在场的行） */
export interface OtelToolEventRow {
  id: number;
  graphRunId: number | null;
  graphNodeId: string | null;
  nodeRound: number | null;
  toolName: string;
  /** toolCallEvent.state done→true（denied/error→false） */
  ok: boolean;
  durationMs: number | null;
  createdAt: string | Date;
}

/** OTel span（JSON 导出形态：64-bit 时间戳按 OTLP-JSON 惯例为纳秒字符串） */
export interface OtelSpan {
  traceId: string;
  spanId: string;
  /** 根 span（节点）缺席该字段（步骤 span 恒挂节点） */
  parentSpanId?: string;
  name: string;
  /** SpanKind 数值：INTERNAL=1 / CLIENT=3（llm 步=CLIENT 外呼模型） */
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Record<string, string | number | boolean>;
  /** Span.Status：UNSET=0 / OK=1 / ERROR=2 */
  status: { code: number; message?: string };
}

const NANO_PER_MS = 1_000_000n;

/** 确定性 hex id：sha256(seed) 截前 bytes 字节 */
function hexId(seed: string, bytes: number): string {
  return createHash("sha256")
    .update(seed)
    .digest("hex")
    .slice(0, bytes * 2);
}

function toNano(ms: number): string {
  return (BigInt(Math.round(ms)) * NANO_PER_MS).toString();
}

/** 事件 createdAt 统一毫秒（Prisma Date / wire ISO string 双形态） */
function eventMs(createdAt: string | Date): number {
  const ms =
    typeof createdAt === "string" ? Date.parse(createdAt) : createdAt.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/** 失败节点 status.message：errorJson（{ code, message, detail }）解析
 * message——紧凑摘要（失败全貌在 output 列，不入 span）；非法/缺席省略 */
function statusMessageOf(node: OtelNodeRow): string | undefined {
  if (!node.errorJson) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(node.errorJson) as { message?: unknown };
    const message = parsed.message;
    return typeof message === "string" && message.length > 0
      ? message
      : undefined;
  } catch {
    return undefined;
  }
}

/** 单节点行 + 其步骤事件（切界分组后）→ 节点 span 与步骤 span 序列 */
function spansOfNode(
  node: OtelNodeRow,
  llm: OtelLlmEventRow[],
  tools: OtelToolEventRow[],
  traceId: string,
): OtelSpan[] {
  const spanId = hexId(`${traceId}:n:${node.id}`, 8);
  const round = node.round ?? 1;
  const startMs = Date.parse(node.startedAt);
  const nodeStart = Number.isNaN(startMs) ? 0 : startMs;
  const nodeSpan: OtelSpan = {
    traceId,
    spanId,
    name: node.nodeName || node.nodeId,
    kind: 1,
    startTimeUnixNano: toNano(nodeStart),
    endTimeUnixNano: toNano(nodeStart + node.durationMs),
    attributes: {
      nodeId: node.nodeId,
      name: node.nodeName || node.nodeId,
      status: node.status,
      durationMs: node.durationMs,
      round,
      ...(node.promptTokens !== null
        ? { promptTokens: node.promptTokens }
        : {}),
      ...(node.completionTokens !== null
        ? { completionTokens: node.completionTokens }
        : {}),
    },
    // success→OK(1)；failed→ERROR(2)+紧凑 message；其余状态 UNSET(0)
    status:
      node.status === "success"
        ? { code: 1 }
        : node.status === "failed"
          ? {
              code: 2,
              ...(statusMessageOf(node)
                ? { message: statusMessageOf(node) }
                : {}),
            }
          : { code: 0 },
  };
  // 步骤 span：组内 (createdAt, 表序 llm 先, 行 id) 排序——两表 id 序列
  // 独立，跨表时序以 createdAt 近似重建，平局键保证确定性
  const steps: Array<{
    rank: number;
    id: number;
    span: OtelSpan;
    at: number;
  }> = [];
  for (const e of llm) {
    const at = eventMs(e.createdAt);
    const duration = e.durationMs ?? 0;
    steps.push({
      rank: 0,
      id: e.id,
      at,
      span: {
        traceId,
        spanId: hexId(`${traceId}:l:${e.id}`, 8),
        parentSpanId: spanId,
        name: "llm",
        kind: 3,
        startTimeUnixNano: toNano(at - duration),
        endTimeUnixNano: toNano(at),
        // model 以事件行 modelId 透传（行上唯一模型标识；名称解析留
        // 消费端展示层——导出器不为纯函数引入 model 表连接）。null 时
        // 属性整体省略（final review F-4：哨兵 0 可与真实行 id 混淆；
        // per-step 链恒有值，此为防御形态）
        attributes: {
          promptTokens: e.inputTokens,
          completionTokens: e.outputTokens,
          ...(e.modelId !== null ? { modelId: e.modelId } : {}),
        },
        status: { code: 1 },
      },
    });
  }
  for (const e of tools) {
    const at = eventMs(e.createdAt);
    const duration = e.durationMs ?? 0;
    steps.push({
      rank: 1,
      id: e.id,
      at,
      span: {
        traceId,
        spanId: hexId(`${traceId}:t:${e.id}`, 8),
        parentSpanId: spanId,
        name: e.toolName,
        kind: 1,
        startTimeUnixNano: toNano(at - duration),
        endTimeUnixNano: toNano(at),
        attributes: {
          toolName: e.toolName,
          ok: e.ok,
          durationMs: duration,
        },
        status: { code: e.ok ? 1 : 2 },
      },
    });
  }
  steps.sort((a, b) => a.at - b.at || a.rank - b.rank || a.id - b.id);
  return [nodeSpan, ...steps.map((s) => s.span)];
}

/**
 * 双表事件按执行实例切段（llm 锚形态，final review F-1 修正）：agent
 * 循环恒 LLM→tools→LLM→…，每轮恰一条 llm 事件（usage 在场轮）——
 * llm 事件作实例边界锚；工具事件不触发切界（同一 agent 轮的 N 个工具
 * 共用同一 nodeRound，executor-steps 钉死形态 [t1,1],[t2,1]——轮值比较
 * 在工具流上伪切界）。合并流按 (createdAt, llm 先, 行 id) 排序（与 span
 * 组内排序同键，跨表时序以 createdAt 近似重建、平局键保证确定性）；
 * llm 轮值不大于前一 llm 轮值即执行实例切界（实例内 llm 轮值严格递增，
 * 恒等/回落不可能——切界精确）；同轮多工具夹在相邻锚界内天然免疫。
 * 首锚前工具（防御——产线工具必由 LLM 响应请求）与末锚后工具尾归当前
 * 段。节点零 llm 事件（usage 全缺席/纯工具节点）退化 groupByInstance
 * 轮值重置切界（信息论不可判，维持批内旧口径）。导出供 T5 展示面
 * （node-step-rows）复用——导出面与展示面单源，不另造冲突规则。
 */
export interface NodeEventSegment<L, T> {
  llm: L[];
  tools: T[];
}

export function segmentNodeEvents<
  L extends { id: number; nodeRound: number | null; createdAt: string | Date },
  T extends { id: number; nodeRound: number | null; createdAt: string | Date },
>(llm: readonly L[], tools: readonly T[]): NodeEventSegment<L, T>[] {
  if (llm.length === 0) {
    // 兜底：零 llm 锚——轮值重置切界（纯工具流形态不可判，旧口径）
    return groupByInstance([...tools]).map((tools) => ({
      llm: [],
      tools,
    }));
  }
  const merged: Array<{
    rank: number;
    id: number;
    at: number;
    isLlm: boolean;
    row: L | T;
  }> = [
    ...llm.map((row) => ({
      rank: 0,
      id: row.id,
      at: eventMs(row.createdAt),
      isLlm: true,
      row: row as L | T,
    })),
    ...tools.map((row) => ({
      rank: 1,
      id: row.id,
      at: eventMs(row.createdAt),
      isLlm: false,
      row: row as L | T,
    })),
  ];
  merged.sort((a, b) => a.at - b.at || a.rank - b.rank || a.id - b.id);
  const segments: NodeEventSegment<L, T>[] = [{ llm: [], tools: [] }];
  let lastLlmRound = 0;
  let seenLlm = false;
  for (const item of merged) {
    if (item.isLlm) {
      const round = item.row.nodeRound ?? 1;
      if (seenLlm && round <= lastLlmRound) {
        segments.push({ llm: [], tools: [] });
      }
      (segments[segments.length - 1] as NodeEventSegment<L, T>).llm.push(
        item.row as L,
      );
      lastLlmRound = round;
      seenLlm = true;
    } else {
      (segments[segments.length - 1] as NodeEventSegment<L, T>).tools.push(
        item.row as T,
      );
    }
  }
  return segments;
}

/**
 * 同 nodeId 事件按执行实例切界分组：实例内 nodeRound 严格递增，出现
 * 不大于组内已见最大值即新实例（重入重置）。返回按实例序排布的事件组
 * （组内保行 id 序）。零 llm 锚的纯工具流退化兜底（segmentNodeEvents
 * 内部消费）；保留导出为该兜底的单份实现。
 */
export function groupByInstance<E extends { nodeRound: number | null }>(
  rows: E[],
): E[][] {
  const groups: E[][] = [];
  let current: E[] = [];
  let maxRound = 0;
  for (const row of rows) {
    const round = row.nodeRound ?? 1;
    if (current.length > 0 && round <= maxRound) {
      groups.push(current);
      current = [];
      maxRound = 0;
    }
    maxRound = Math.max(maxRound, round);
    current.push(row);
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

/**
 * buildOtelSpanTree：graph run 三行集 → OTel span 数组（节点父 span +
 * 步骤子 span）。runId 取节点行（事件行防御过滤：graphRunId 不匹配/
 * 三键缺席/节点不存在的行跳过——不产出孤儿）。nodeRows 须按 id 升序
 * （执行序——通道/端点查询口径），输出节点 span 随输入序、步骤 span
 * 紧随其父。无节点行 → 空数组。
 */
export function buildOtelSpanTree(
  nodeRows: OtelNodeRow[],
  llmEvents: OtelLlmEventRow[],
  toolEvents: OtelToolEventRow[],
): OtelSpan[] {
  if (nodeRows.length === 0) {
    return [];
  }
  const runId = nodeRows[0]!.runId;
  const traceId = hexId(String(runId), 16);
  // 事件防御过滤 + 按 nodeId 分桶（行 id 升序 = 落库序 = 执行序）
  const nodeIds = new Set(nodeRows.map((n) => n.nodeId));
  const llmByNode = new Map<string, OtelLlmEventRow[]>();
  const toolByNode = new Map<string, OtelToolEventRow[]>();
  for (const e of llmEvents) {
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
  for (const e of toolEvents) {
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
  const spans: OtelSpan[] = [];
  // 节点行按 nodeId 分组（组内保输入序；round 归一缺席=1），实例组 k ↔
  // round=k 行；组数多于行数（防御形态）多余组归最大 round 行
  const rowsByNode = new Map<string, OtelNodeRow[]>();
  for (const row of nodeRows) {
    const bucket = rowsByNode.get(row.nodeId) ?? [];
    bucket.push(row);
    rowsByNode.set(row.nodeId, bucket);
  }
  for (const [nodeId, rows] of rowsByNode) {
    const sorted = [...rows].sort(
      (a, b) => (a.round ?? 1) - (b.round ?? 1) || a.id - b.id,
    );
    // llm 锚切段（F-1 修正：同轮多工具不伪切界）——段 g → round=g+1 行；
    // 越界（段数>行数，远端 skew 防御形态）回落最大 round 行——每行恰
    // 一个节点 span，步骤按行累积（无孤儿，不因多段复制节点 span）
    const segments = segmentNodeEvents(
      llmByNode.get(nodeId) ?? [],
      toolByNode.get(nodeId) ?? [],
    );
    const llmByRow = new Map<number, OtelLlmEventRow[]>();
    const toolByRow = new Map<number, OtelToolEventRow[]>();
    for (let g = 0; g < segments.length; g++) {
      const target = sorted[Math.min(g, sorted.length - 1)]!;
      if (segments[g].llm.length > 0) {
        const bucket = llmByRow.get(target.id) ?? [];
        bucket.push(...segments[g].llm);
        llmByRow.set(target.id, bucket);
      }
      if (segments[g].tools.length > 0) {
        const bucket = toolByRow.get(target.id) ?? [];
        bucket.push(...segments[g].tools);
        toolByRow.set(target.id, bucket);
      }
    }
    for (const row of sorted) {
      spans.push(
        ...spansOfNode(
          row,
          llmByRow.get(row.id) ?? [],
          toolByRow.get(row.id) ?? [],
          traceId,
        ),
      );
    }
  }
  return spans;
}
