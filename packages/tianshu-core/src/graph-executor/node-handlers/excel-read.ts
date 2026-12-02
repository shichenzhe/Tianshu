/** excelRead 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type ExcelReadNode } from "../../graph-schema";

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

/** Excel 读取节点 handler：xlsx → sheet 行数组 JSON（首行为键） */
export function makeExcelReadNodeHandler(
  node: ExcelReadNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const raw = renderNodePrompt(node.path, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      const resolved = resolveWorkspaceFile(node.id, raw, ctx);
      const ExcelJS = await import("exceljs");
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(resolved);
      const sheet = node.sheet ? wb.getWorksheet(node.sheet) : wb.worksheets[0];
      if (!sheet) {
        throw new GraphNodeFailure(
          node.id,
          "excel_sheet_missing",
          `工作表不存在: ${node.sheet || "(第一个)"}`,
        );
      }
      const header: string[] = [];
      sheet.getRow(1).eachCell((cell, col) => {
        header[col - 1] = String(cell.value ?? `col${col}`);
      });
      const maxRows = node.maxRows ?? 1_000;
      const rows: Array<Record<string, unknown>> = [];
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) {
          return;
        }
        // 熔断（csvRead 同款）：超限即失败，不静默截断行数组
        if (rows.length >= maxRows) {
          throw new GraphNodeFailure(
            node.id,
            "excel_too_many_rows",
            `Excel 数据超过上限 ${maxRows} 行（防失控熔断，可调大 maxRows 或分片处理）`,
          );
        }
        const record: Record<string, unknown> = {};
        header.forEach((key, index) => {
          const cell = row.getCell(index + 1);
          const value = cell.value;
          record[key] =
            value instanceof Object && "result" in (value as object)
              ? (value as { result?: unknown }).result
              : value;
        });
        rows.push(record);
      });
      const output = JSON.stringify(rows);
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
