// src-react/domains/ai/orchestration/lib/graph-ai-apply.ts
/**
 * 图 AI 改动应用判定（纯逻辑，不依赖 React）：回复里解析出的改动落到画布
 * 之前，这一步的结果归类，以及没能应用时要不要让模型重做。
 * - attemptGraphEdit：当前画布 → 构造候选图 → normalizeGraph + validateGraph
 *   校验链 → 交给应用器（编辑器：应用进画布并保存）→ 归类
 *   - applied：已应用（带回应用前后的图与保存结果，供撤销与回执）
 *   - rejected：没过校验（卡片侧或编辑器侧），画布未动
 *   - failed：应用器报错（节点不存在等），画布未动
 *   - currentUnparseable：当前画布本身解析不了——让模型重做也救不了
 * - retryPlanOf：没应用成 → 让模型重做的原因，以及是否自动重做。只在模型
 *   明确是在改图时才自动重做——纯问答里举例用的 JSON 交给用户决定
 */
import {
  normalizeGraph,
  validateGraph,
  type GraphIssue,
  type GraphJson,
} from "@/domains/ai/orchestration/api/graph.schema";
import type {
  GraphEditExtraction,
  GraphEditFailure,
  GraphRetryReason,
  TFunc,
} from "./graph-ai-context";
import {
  localizeGraphIssue,
  parseOrKeep,
  serializeGraph,
} from "./graph-editor-model";
import {
  applyGraphOps,
  mergeSurvivingPositions,
  type GraphApplyResult,
  type GraphOp,
} from "./graph-ai-ops";

export type GraphApplyAttempt =
  | {
      kind: "applied";
      /** 应用前的画布（撤销入口回退到它） */
      beforeJson: string;
      /** 应用后的画布（撤销可用性比对） */
      appliedJson: string;
      save: GraphApplyResult;
    }
  | {
      kind: "rejected";
      issues: GraphIssue[];
      /** 没过校验全是画布上本来就有的问题，与这次改动无关——不该让模型重做 */
      preExisting?: boolean;
    }
  | { kind: "failed"; message: string }
  | { kind: "currentUnparseable" };

export interface GraphApplyHandlers {
  onApplyOps: (ops: GraphOp[]) => Promise<GraphApplyResult>;
  onApplyFull: (json: GraphJson) => Promise<GraphApplyResult>;
}

/** 提示里最多带几条校验问题 */
const MAX_ISSUES_IN_HINT = 5;

/** 应用器错误码 → i18n key（graph-ai-ops 抛 code:detail 形态；未识别码
 *  回落通用键，detail 原样带出） */
const OP_ERROR_KEYS: Record<string, string> = {
  "node-missing": "errNodeMissing",
  "node-exists": "errNodeExists",
  "id-kind-immutable": "errIdKindImmutable",
  "edge-self-loop": "errEdgeSelfLoop",
  "edge-duplicate": "errEdgeDuplicate",
  "edge-missing": "errEdgeMissing",
};

const AI_KEY = "chat:orchestration.editor.ai";

export function localizeApplyError(e: unknown, t: TFunc): string {
  const raw = e instanceof Error ? e.message : String(e);
  const sep = raw.indexOf(":");
  const code = sep > 0 ? raw.slice(0, sep) : "";
  const detail = sep > 0 ? raw.slice(sep + 1) : raw;
  const key = OP_ERROR_KEYS[code];
  return key
    ? t(`${AI_KEY}.${key}`, { detail })
    : t(`${AI_KEY}.errUnknown`, { detail: raw });
}

/** 当前草稿解析：新建图的占位节点尚未满足严格 schema（name/modelId/
 *  prompt 空），不能因此拒绝合法全量替换；宽松回退仅用于构造候选图，
 *  最终仍必须过 normalizeGraph + validateGraph */
export function currentGraphOf(graphJson: string): GraphJson | null {
  const strict = parseOrKeep(graphJson).parsed;
  if (strict) return strict;
  try {
    const raw = JSON.parse(graphJson) as { nodes?: unknown; edges?: unknown };
    return Array.isArray(raw.nodes) && Array.isArray(raw.edges)
      ? (raw as GraphJson)
      : null;
  } catch {
    return null;
  }
}

/** 候选图构造：ops 形态折叠到当前图；full 形态先做坐标合并 */
function candidateOf(
  extraction: NonNullable<GraphEditExtraction>,
  current: GraphJson,
): GraphJson {
  const raw =
    extraction.kind === "ops"
      ? applyGraphOps(current, extraction.changeSet.ops)
      : mergeSurvivingPositions(current, extraction.json);
  return normalizeGraph(raw);
}

function applyExtracted(
  extraction: NonNullable<GraphEditExtraction>,
  validated: GraphJson,
  handlers: GraphApplyHandlers,
): Promise<GraphApplyResult> {
  return extraction.kind === "ops"
    ? handlers.onApplyOps(extraction.changeSet.ops)
    : handlers.onApplyFull(validated);
}

function classifyApplied(
  current: GraphJson,
  validated: GraphJson,
  save: GraphApplyResult,
): GraphApplyAttempt {
  if (save.kind === "rejected") return { kind: "rejected", issues: [] };
  return {
    kind: "applied",
    beforeJson: serializeGraph(current),
    appliedJson: serializeGraph(validated),
    save,
  };
}

/** 校验问题的比对键：错误码 + 排序后的插值参数 */
function issueKey(issue: GraphIssue): string {
  const params = Object.entries(issue.params ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return JSON.stringify([issue.code, params]);
}

/** 候选图的校验问题里，算在这次改动头上的那些 */
function introducedIssues(
  issues: GraphIssue[],
  current: ReturnType<typeof validateGraph>,
): GraphIssue[] {
  if (current.ok) return issues;
  const existing = new Set(current.issues.map(issueKey));
  return issues.filter((issue) => !existing.has(issueKey(issue)));
}

/** 候选图没过校验：画布上本来就有的问题不算在这次改动头上——那是用户
 *  草稿里的问题，不是模型的错，让它重做也修不了 */
function rejectFor(
  issues: GraphIssue[],
  current: GraphJson,
): GraphApplyAttempt {
  const introduced = introducedIssues(issues, validateGraph(current));
  return introduced.length > 0
    ? { kind: "rejected", issues: introduced }
    : { kind: "rejected", issues, preExisting: true };
}

/** 整图替换要不要用户点一下确认。新建图怎么替换都行（只有画布、没有库
 *  行）；已有图上，替换后当前图至少一半的节点还在才算「带着改动的整图」
 *  直接应用——不然就是把流程大改甚至换成了别的图（问答里举例用的「最简
 *  工作流」就是这样），由用户确认 */
export function fullReplaceNeedsConfirm(
  current: GraphJson,
  next: GraphJson,
  isNew: boolean,
): boolean {
  if (isNew) return false;
  return fullReplaceKept(current, next) * 2 < current.nodes.length;
}

/** 整图替换后，当前图里还留着的节点数（确认卡片的说明要用） */
export function fullReplaceKept(current: GraphJson, next: GraphJson): number {
  const nextIds = new Set(next.nodes.map((node) => node.id));
  return current.nodes.filter((node) => nextIds.has(node.id)).length;
}

export async function attemptGraphEdit(
  extraction: NonNullable<GraphEditExtraction>,
  graphJson: string,
  handlers: GraphApplyHandlers,
  t: TFunc,
): Promise<GraphApplyAttempt> {
  const current = currentGraphOf(graphJson);
  if (!current) return { kind: "currentUnparseable" };
  try {
    const validated = validateGraph(candidateOf(extraction, current));
    if (!validated.ok) return rejectFor(validated.issues, current);
    const save = await applyExtracted(extraction, validated.value, handlers);
    return classifyApplied(current, validated.value, save);
  } catch (e) {
    return { kind: "failed", message: localizeApplyError(e, t) };
  }
}

/** 没应用成的结果（含回复里根本没有可识别变更单的情形） */
export type GraphApplyFailure =
  | Exclude<GraphApplyAttempt, { kind: "applied" }>
  | { kind: "unparsed"; failure: GraphEditFailure }
  /** 改动落了画布，保存时撞上版本冲突（工作流在别处改过） */
  | { kind: "conflict" };

export interface GraphRetryPlan {
  reason: GraphRetryReason;
  /** 已本地化的问题明细，随提示带给模型 */
  detail?: string;
  /** true = 回执卡片自动让模型重做一次；false = 只给手动入口 */
  auto: boolean;
}

function issueDetail(issues: GraphIssue[], t: TFunc): string | undefined {
  if (issues.length === 0) return undefined;
  return issues
    .slice(0, MAX_ISSUES_IN_HINT)
    .map((issue) => localizeGraphIssue(issue, t))
    .join("; ");
}

/** 没应用成 → 让模型重做的原因与方式；不该重做返回 null */
export function retryPlanOf(
  failure: GraphApplyFailure,
  t: TFunc,
): GraphRetryPlan | null {
  switch (failure.kind) {
    case "unparsed":
      return planForUnparsed(failure.failure);
    case "rejected": {
      if (failure.preExisting) return null;
      const detail = issueDetail(failure.issues, t);
      return { reason: "invalid", auto: true, ...(detail && { detail }) };
    }
    case "failed":
      return { reason: "applyError", auto: true, detail: failure.message };
    case "conflict":
      // 不自动：别处改了什么用户得先看一眼，重做会以最新的图为基准
      return { reason: "conflict", auto: false };
    default:
      return null;
  }
}

/** 回复里没有可识别的变更单：被截断 → 重做。JSON 完整但不对版 → 只在
 *  模型明确是在改图（变更单 / 整图的写法）时自动重做；举例用的 JSON 交给
 *  用户决定 */
function planForUnparsed(failure: GraphEditFailure): GraphRetryPlan {
  if (failure.reason === "truncated") {
    return { reason: "truncated", auto: true };
  }
  return { reason: "format", auto: failure.editIntent };
}
