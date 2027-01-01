// src-react/domains/ai/orchestration/lib/graph-ai-context.ts
/**
 * 图 AI 对话上下文：注入前缀（指令 + 图快照）与 AI 回复解析。
 * - buildGraphAiInstruction：首条发送注入的固定指令（两种输出形态、
 *   变更单规则、modelId 目录约束）；模型行由代码按 `#${id} ${name}`
 *   格式化（不进 i18n——目录是数据不是文案）。
 * - buildGraphContextPrefix：每次发送注入的「当前图快照」；超 60k 字符
 *   降级为结构摘要（节点 id/kind/name + 边），避免大图爆上下文。
 * - extractGraphEdit：AI 回复解析——先按变更单 schema 试，再按全量
 *   graphJsonSchema；首个命中的 JSON 候选胜出（代码块内容或行首的块级
 *   裸 JSON，宽松解析），都不合法返回 null。
 * - diagnoseGraphEditFailure：没能应用时的原因（输出被截断 / 格式不是
 *   变更单），供回执卡片给出提示并决定是否让模型重做。
 * - buildRetryHint：让模型重做时随「重新生成」带上的提示。
 * - extractTextOfMessage：消息 blocks → 文本（只拼 text 块）。
 */
import {
  graphJsonSchema,
  type GraphJson,
} from "@/domains/ai/orchestration/api/graph.schema";
import { parseBlocks } from "@/domains/ai/chat/model/blocks";
import {
  graphChangeSetSchema,
  normalizeOpAlias,
  type GraphChangeSet,
} from "./graph-ai-ops";

export type TFunc = (key: string, opts?: Record<string, unknown>) => string;

const AI_KEY = "chat:orchestration.editor.ai";

export interface GraphAiModelRef {
  id: number;
  name: string;
}

/** 消息文本提取：只拼 text 块（thinking/工具块不进解析），blocks 非法
 *  JSON 返回空串（历史数据容错） */
export function extractTextOfMessage(blocksJson: string): string {
  try {
    return parseBlocks(blocksJson)
      .filter((block) => block.type === "text")
      .map((block) => (block as { text: string }).text)
      .join("\n");
  } catch {
    return "";
  }
}

function formatModelCatalog(models: GraphAiModelRef[]): string {
  return models.map((m) => `#${m.id} ${m.name}`).join("\n");
}

export function buildGraphAiInstruction(
  t: TFunc,
  models: GraphAiModelRef[],
): string {
  return t(`${AI_KEY}.instruction`, {
    models: formatModelCatalog(models),
  });
}

const INJECT_LIMIT = 60_000;

interface GraphLike {
  nodes: Array<{ id: string; kind: string; name: string }>;
  edges: Array<{ from: string; to: string }>;
}

function summaryOf(graph: GraphLike): string {
  const nodeLines = graph.nodes.map((n) =>
    `${n.id} (${n.kind}) ${n.name}`.trimEnd(),
  );
  const edgeLines = graph.edges.map((e) => `${e.from} -> ${e.to}`);
  return [...nodeLines, ...edgeLines].join("\n");
}

export function buildGraphContextPrefix(
  t: TFunc,
  p: {
    graphName: string;
    description?: string;
    graphJson: string;
    models: GraphAiModelRef[];
    selectedNodeIds?: string[];
  },
): string {
  const selected =
    p.selectedNodeIds && p.selectedNodeIds.length > 0
      ? p.selectedNodeIds.join(", ")
      : t(`${AI_KEY}.prefixSelectedNodes`);
  const base = {
    name: p.graphName,
    description: p.description ?? "",
    models: formatModelCatalog(p.models),
    selected,
  };
  if (p.graphJson.length <= INJECT_LIMIT) {
    return t(`${AI_KEY}.prefixFull`, { ...base, graph: p.graphJson });
  }
  let summary: string;
  let nodeCount = 0;
  let edgeCount = 0;
  try {
    const parsed = JSON.parse(p.graphJson) as GraphLike;
    nodeCount = parsed.nodes?.length ?? 0;
    edgeCount = parsed.edges?.length ?? 0;
    summary = summaryOf(parsed);
  } catch {
    summary = t(`${AI_KEY}.truncatedNote`);
  }
  return t(`${AI_KEY}.prefixSummary`, {
    ...base,
    summary,
    nodeCount,
    edgeCount,
  });
}

export type GraphEditExtraction =
  | { kind: "ops"; changeSet: GraphChangeSet }
  | { kind: "full"; json: GraphJson }
  | null;

/**
 * 回复里的 JSON 候选片段：真实模型的回复不总是严格的一个 json 代码块——
 * 围栏标记大小写不一、有不加围栏的块级裸 JSON、JSON 后面跟解释文字、输出
 * 被截断。解析与失败诊断共用同一份候选扫描，两个口径一致
 */
interface JsonCandidate {
  /** 宽松解析结果；解析不出为 undefined */
  value: unknown;
  /** 没写完：代码块没闭合，或括号到文末没配平 */
  incomplete: boolean;
  /** 看起来是想输出 JSON（围栏标记是 json，或内容以 { [ 开头） */
  jsonLike: boolean;
  fenced: boolean;
}

/** 回复里有改图的 JSON 却没能应用时的原因（仅在 extractGraphEdit 返回
 * null 时诊断）：truncated = 输出被截断；format = JSON 完整但既不是合规的
 * 变更单也不是合规的完整图。editIntent 区分模型是不是明确在改图（JSON
 * 值本身带 ops 键，或同时带 nodes / edges——让它重做是安全的）还是只在
 * 举例、解释格式（问答里常见，自动重做会把一次问答变成没人要求的改动）。
 * 只看解析出来的值、不看原文：解释格式时复述的 {"ops": [...]} 与真正写坏
 * 的变更单在原文上分不开，一律不算明确在改图 */
export type GraphEditFailure =
  { reason: "truncated" } | { reason: "format"; editIntent: boolean };

const FENCE = "```";

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** 从 start（{ 或 [）起做括号配平扫描（跳过字符串字面量），返回闭合处
 * 下标；到文末没配平返回 -1 */
function balancedEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 宽松解析时最多跳过几个「配平了却不是 JSON」的花括号 */
const MAX_LOOSE_SKIPS = 20;

/** 宽松解析：整体是 JSON 直接用；否则取其中第一个配平的 JSON 值（代码块
 * 内 JSON 后跟了解释文字、缺闭合围栏等的容错）。JSON 之前配平了却不是
 * 合法 JSON 的花括号（模板变量 {{input.x}}、方括号备注）跳过去接着找；
 * 没配平就是写到这里断了——不跳过它去找后面的内层对象，否则被截断的
 * 变更单会被误判成格式不对。解析不出返回 undefined */
function parseLoose(raw: string): unknown {
  const trimmed = raw.trim();
  const direct = tryParse(trimmed);
  if (direct !== undefined) return direct;
  let start = trimmed.search(/[{[]/);
  for (let skips = 0; start !== -1 && skips <= MAX_LOOSE_SKIPS; skips += 1) {
    const end = balancedEnd(trimmed, start);
    if (end === -1) return undefined;
    const parsed = tryParse(trimmed.slice(start, end + 1));
    if (parsed !== undefined) return parsed;
    const next = trimmed.slice(end + 1).search(/[{[]/);
    start = next === -1 ? -1 : end + 1 + next;
  }
  return undefined;
}

function makeCandidate(
  raw: string,
  fenced: boolean,
  incomplete: boolean,
  jsonLike: boolean,
): JsonCandidate {
  return { value: parseLoose(raw), incomplete, jsonLike, fenced };
}

function fencedCandidate(
  info: string,
  body: string,
  incomplete: boolean,
): JsonCandidate {
  const jsonLike =
    info.trim().toLowerCase().startsWith("json") || /^\s*[{[]/.test(body);
  return makeCandidate(body, true, incomplete, jsonLike);
}

/** 行首（允许缩进）起的块级裸 JSON；返回 JSON 值之后的下标，到文末没配平
 * 返回 null */
function pushBareCandidate(
  out: JsonCandidate[],
  text: string,
  start: number,
): number | null {
  const end = balancedEnd(text, start);
  const raw = end === -1 ? text.slice(start) : text.slice(start, end + 1);
  out.push(makeCandidate(raw, false, end === -1, true));
  return end === -1 ? null : end + 1;
}

function lineStartOffsets(lines: string[]): number[] {
  const starts = [0];
  for (const line of lines.slice(0, -1)) {
    starts.push(starts[starts.length - 1] + line.length + 1);
  }
  return starts;
}

/** 下标 pos 落在哪一行 */
function lineAt(starts: number[], pos: number): number {
  const next = starts.findIndex((start) => start > pos);
  return next === -1 ? starts.length - 1 : next - 1;
}

/** 围栏从 fence.from 到 to 行的内容作为一个候选 */
function fencedFrom(
  fence: { info: string; from: number },
  lines: string[],
  to: number,
  incomplete: boolean,
): JsonCandidate {
  return fencedCandidate(
    fence.info,
    lines.slice(fence.from, to).join("\n"),
    incomplete,
  );
}

/** 行首（允许缩进）起的块级裸 JSON：候选推进 out，返回接着扫描的行号；
 *  到文末没配平返回 null */
function scanBareLine(
  out: JsonCandidate[],
  text: string,
  lines: string[],
  starts: number[],
  index: number,
): number | null {
  const line = lines[index];
  const next = pushBareCandidate(
    out,
    text,
    starts[index] + line.length - line.trimStart().length,
  );
  return next === null ? null : lineAt(starts, next);
}

/** 候选扫描（按出现顺序）：代码块内容 + 行首起的块级裸 JSON */
function collectJsonCandidates(text: string): JsonCandidate[] {
  const out: JsonCandidate[] = [];
  const lines = text.split("\n");
  const starts = lineStartOffsets(lines);
  let fence: { info: string; from: number } | null = null;
  let index = 0;
  while (index < lines.length) {
    const trimmed = lines[index].trimStart();
    if (fence) {
      if (trimmed.startsWith(FENCE)) {
        out.push(fencedFrom(fence, lines, index, false));
        fence = null;
      }
    } else if (trimmed.startsWith(FENCE)) {
      fence = { info: trimmed.slice(FENCE.length), from: index + 1 };
    } else if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      const next = scanBareLine(out, text, lines, starts, index);
      if (next === null) break;
      index = next;
    }
    index += 1;
  }
  if (fence) out.push(fencedFrom(fence, lines, lines.length, true));
  return out;
}

/** 候选值对契约：先做 op 字段别名归一（模型常写成 type），变更单（顶层
 * 直接是 ops 数组也认）优先，其次完整图 */
function matchContract(value: unknown): GraphEditExtraction {
  const candidate = normalizeOpAlias(value);
  const ops = graphChangeSetSchema.safeParse(
    Array.isArray(candidate) ? { ops: candidate } : candidate,
  );
  if (ops.success) return { kind: "ops", changeSet: ops.data };
  const full = graphJsonSchema.safeParse(value);
  return full.success ? { kind: "full", json: full.data } : null;
}

/** 回复里的 JSON 像是在改图：顶层带 ops 键（变更单写坏了），或同时带
 * nodes / edges 数组（整图定义没过 schema） */
function looksLikeEdit(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if ("ops" in value) return true;
  return Array.isArray(value.nodes) && Array.isArray(value.edges);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractGraphEdit(text: string): GraphEditExtraction {
  for (const candidate of collectJsonCandidates(text)) {
    if (candidate.value === undefined) continue;
    const matched = matchContract(candidate.value);
    if (matched) return matched;
  }
  return null;
}

export function diagnoseGraphEditFailure(
  text: string,
): GraphEditFailure | null {
  const candidates = collectJsonCandidates(text).filter((c) => c.jsonLike);
  if (candidates.some((c) => c.incomplete && c.value === undefined)) {
    return { reason: "truncated" };
  }
  if (candidates.some((c) => looksLikeEdit(c.value))) {
    return { reason: "format", editIntent: true };
  }
  const readable = candidates.some((c) => c.value !== undefined);
  const unreadableFence = candidates.some(
    (c) => c.fenced && c.value === undefined,
  );
  return readable || unreadableFence
    ? { reason: "format", editIntent: false }
    : null;
}

/** 让模型重做的原因：输出被截断 / JSON 不是变更单 / 没过校验 / 应用报错 /
 *  保存撞上版本冲突（要以最新的图为基准重给） */
export type GraphRetryReason =
  "truncated" | "format" | "invalid" | "applyError" | "conflict";

/** 重做提示：随「重新生成」只进被重做那一轮的回喂副本（追加在末条 user
 * 消息尾部），告诉模型上一条回复为什么没被采纳、要它怎么重做。detail 是
 * 已本地化的问题明细（校验问题 / 应用错误），没有则留空 */
export function buildRetryHint(
  t: TFunc,
  reason: GraphRetryReason,
  detail?: string,
): string {
  return t(`${AI_KEY}.retry.${reason}`, { detail: detail ?? "" });
}
