/**
 * 降级判定与清单（并行汇合批 4，设计 §8）：节点失败后按出错策略以默认值
 * 继续，在 trace 里的形态是 success + fallback。运行拓扑画布、轨迹视图、
 * 运行记录列表共用这一份判定，不各自再写一遍；轨迹视图与步骤日志的圆点
 * 取色表（按色调 RowTone）也放在这里。
 */
import type { TraceEntry } from "../components/GraphRunTraceView";

/** success 且带 fallback 才是降级（失败轮、跳过轮都不算） */
export function isDegradedEntry(
  entry: Pick<TraceEntry, "status" | "fallback">,
): boolean {
  return entry.status === "success" && Boolean(entry.fallback);
}

/** 一次运行里的一个降级节点 */
export interface DegradedNode {
  id: string;
  /** 节点名称（取末次降级那一轮的） */
  name: string;
  /** 末次降级的原因：`code: message` */
  reason: string;
  /** 降级的轮数（环里同一节点可能多轮降级） */
  count: number;
}

/** 降级节点清单：按节点聚合，顺序是首次降级的先后 */
export function degradedNodes(trace: TraceEntry[]): DegradedNode[] {
  const byId = new Map<string, DegradedNode>();
  for (const entry of trace) {
    if (!isDegradedEntry(entry) || !entry.fallback) continue;
    const reason = `${entry.fallback.code}: ${entry.fallback.message}`;
    const found = byId.get(entry.id);
    if (found) {
      found.name = entry.name;
      found.reason = reason;
      found.count += 1;
    } else {
      byId.set(entry.id, { id: entry.id, name: entry.name, reason, count: 1 });
    }
  }
  return [...byId.values()];
}

/** 轨迹行的色调：状态四态之外，「降级」单独一色 */
export type RowTone = TraceEntry["status"] | "degraded";

/** 轨迹行按色调取色：降级条目用降级色，其余按状态 */
export function rowTone(entry: TraceEntry): RowTone {
  return isDegradedEntry(entry) ? "degraded" : entry.status;
}

/** 状态圆点的取色（轨迹视图与运行详情的步骤日志共用） */
export const DOT_CLASSES: Record<RowTone, string> = {
  success: "bg-primary",
  failed: "bg-destructive",
  skipped: "bg-muted-foreground/40",
  interrupted: "bg-primary-active",
  degraded: "bg-degraded",
};
/** 节点名文字的取色（轨迹视图） */
export const TEXT_CLASSES: Record<RowTone, string> = {
  success: "text-primary",
  failed: "text-destructive",
  skipped: "text-muted-foreground",
  interrupted: "text-primary-active",
  degraded: "text-degraded",
};

/** 运行记录「含降级节点」的悬停清单：一行一个节点——名称（多轮降级标出
 *  次数）、原因；行里的分隔符走文案键（中英文的冒号不一样） */
export function degradedTooltip(
  nodes: DegradedNode[],
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  return nodes
    .map((node) =>
      t("chat:orchestration.runs.degradedLine", {
        name: node.name,
        times: node.count > 1 ? ` ×${node.count}` : "",
        reason: node.reason,
      }),
    )
    .join("\n");
}
