/** excelWrite 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type ExcelWriteNode } from "../../graph-schema";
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

/** Excel 写入节点 handler：JSON 行数组 → xlsx 写回工作空间（写授权） */
export function makeExcelWriteNodeHandler(
  node: ExcelWriteNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      if (!ctx.codeAuthorized) {
        throw new GraphNodeFailure(
          node.id,
          "file_write_denied",
          "Excel 写入需要任务开启「允许完全访问」（试运行不受限）",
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
          "excel_rows_invalid",
          `行数据解析失败（须为 JSON 数组）: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      const ExcelJS = await import("exceljs");
      const wb = new ExcelJS.Workbook();
      const sheet = wb.addWorksheet(node.sheet || "Sheet1");
      if (rows.length > 0) {
        sheet.columns = Object.keys(rows[0]).map((key) => ({
          header: key,
          key,
        }));
        rows.forEach((row) => sheet.addRow(row));
      }
      const dir = path.dirname(target);
      const { mkdir } = await import("node:fs/promises");
      await mkdir(dir, { recursive: true });
      await wb.xlsx.writeFile(target);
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
