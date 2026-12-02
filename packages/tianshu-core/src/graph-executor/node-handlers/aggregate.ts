/** aggregate 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type AggregateNode, type VariableNode } from "../../graph-schema";

import {
  GraphNodeFailure,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 聚合行形态：JSON 行数组（对象行）优先，否则按非空行字符串 */
export function aggregateRows(source: string): Array<Record<string, unknown>> {
  const trimmed = source.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is Record<string, unknown> =>
            item !== null && typeof item === "object" && !Array.isArray(item),
        );
      }
    } catch {
      // 非法 JSON：回落按行
    }
  }
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => ({ line }));
}

/** 数值字段提取：行值（string/number）Number 化，其余类型报错（键名带
 * 字段名，定位到列） */
export function numericField(
  node: VariableNode | AggregateNode,
  row: Record<string, unknown>,
  field: string,
): number {
  const raw = row[field];
  if (raw === undefined) {
    throw new GraphNodeFailure(
      node.id,
      "aggregate_bad_field",
      `字段不存在: ${field}`,
    );
  }
  const value = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (
    !Number.isFinite(value) ||
    (typeof raw !== "number" && String(raw).trim() === "")
  ) {
    throw new GraphNodeFailure(
      node.id,
      "aggregate_bad_field",
      `字段非数值: ${field}=${String(raw)}`,
    );
  }
  return value;
}

/** 聚合统计节点 handler：source → 各操作结果按键的 JSON 对象 */
export function makeAggregateNodeHandler(
  node: AggregateNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const source = renderNodePrompt(node.source, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      const rows = aggregateRows(source);
      const result: Record<string, unknown> = {};
      for (const op of node.ops) {
        const key =
          "field" in op && op.field ? `${op.type}:${op.field}` : op.type;
        switch (op.type) {
          case "count":
            result[key] = rows.length;
            break;
          case "sum":
          case "avg":
          case "min":
          case "max": {
            const values = rows.map((row) => numericField(node, row, op.field));
            const sum = values.reduce((acc, value) => acc + value, 0);
            result[key] =
              op.type === "sum"
                ? sum
                : op.type === "avg"
                  ? values.length === 0
                    ? 0
                    : sum / values.length
                  : op.type === "min"
                    ? Math.min(...values)
                    : Math.max(...values);
            break;
          }
          case "distinctCount": {
            const seen = new Set(
              rows.map((row) =>
                op.field ? String(row[op.field] ?? "") : JSON.stringify(row),
              ),
            );
            result[key] = seen.size;
            break;
          }
          case "groupByCount": {
            const groups: Record<string, number> = {};
            for (const row of rows) {
              const group = String(row[op.field] ?? "");
              groups[group] = (groups[group] ?? 0) + 1;
            }
            result[key] = groups;
            break;
          }
        }
      }
      const output = JSON.stringify(result);
      await writeNodeRecord(ctx, node, "聚合统计", output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, "聚合统计", failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
