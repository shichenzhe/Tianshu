/** csvWrite 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type CsvWriteNode } from "../../graph-schema";
import { writeFile } from "node:fs/promises";
import * as path from "node:path";

import {
  GraphNodeFailure,
  resolveWorkspaceFile,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** CSV 字段转义（RFC4180）：含分隔符/引号/换行的值引号包裹 + 双引号
 * 翻倍；空串输出 ""（读回语义明确） */
export function csvEscape(value: unknown): string {
  const s = value == null ? "" : String(value);
  return s === "" || /[",;\n\r\t]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** 行数组 → CSV 文本（表头 = 各行键的并集，保持首现顺序） */
export function rowsToCsv(rows: Array<Record<string, unknown>>): string {
  const headers: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!headers.includes(key)) {
        headers.push(key);
      }
    }
  }
  return [
    headers.map(csvEscape).join(","),
    ...rows.map((row) => headers.map((key) => csvEscape(row[key])).join(",")),
  ].join("\n");
}

/** CSV 写入节点 handler：JSON 行数组 → 转义序列化写回工作空间（写授权
 * 与目录自建同 excelWrite）；输出回执 */
export function makeCsvWriteNodeHandler(
  node: CsvWriteNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      if (!ctx.codeAuthorized) {
        throw new GraphNodeFailure(
          node.id,
          "file_write_denied",
          "CSV 写入需要任务开启「允许完全访问」（试运行不受限）",
        );
      }
      const render = (text: string) =>
        renderNodePrompt(text, {
          inputs: state.inputs,
          nodes: state.nodes,
          now: ctx.now,
        });
      const target = resolveWorkspaceFile(node.id, render(node.path), ctx);
      const source = render(node.rowsSource);
      let rows: Array<Record<string, unknown>>;
      try {
        const parsed: unknown = JSON.parse(source);
        if (!Array.isArray(parsed)) {
          throw new Error("不是 JSON 数组");
        }
        rows = parsed as Array<Record<string, unknown>>;
      } catch (e) {
        throw new GraphNodeFailure(
          node.id,
          "csv_rows_invalid",
          `行数据解析失败（须为 JSON 数组）: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      const dir = path.dirname(target);
      const { mkdir } = await import("node:fs/promises");
      await mkdir(dir, { recursive: true });
      await writeFile(target, rowsToCsv(rows), "utf8");
      const output = `已写入 ${rows.length} 行: ${target}`;
      await writeNodeRecord(ctx, node, node.path, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, node.path, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
