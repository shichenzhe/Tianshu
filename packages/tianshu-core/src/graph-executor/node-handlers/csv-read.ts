/** csvRead 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type CsvReadNode } from "../../graph-schema";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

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

/** CSV 分隔符语义枚举 → 字符（schema 语义值，前端下拉友好） */
export const CSV_DELIMITERS: Record<CsvReadNode["delimiter"], string> = {
  comma: ",",
  semicolon: ";",
  tab: "\t",
};

/** RFC4180 字符级状态机：分块喂入，逐记录收集（跨行引号内容、引号内
 * "" 转义自然支持——pendingQuote 两字符判定兼容 chunk 边界切割）；记
 * 录数达 hardLimit 即抛（提前熔断不读尽大文件） */
export class CsvParser {
  private field = "";
  private row: string[] = [];
  private inQuotes = false;
  /** 引号态下已见一个 "：下一字符是 " 则为转义，否则关闭引号 */
  private pendingQuote = false;

  constructor(
    private readonly delimiter: string,
    private readonly hardLimit: number,
    readonly records: string[][] = [],
  ) {}

  feed(chunk: string): void {
    for (const ch of chunk) {
      if (this.inQuotes) {
        if (this.pendingQuote) {
          if (ch === '"') {
            this.field += '"';
            this.pendingQuote = false;
            continue;
          }
          this.inQuotes = false;
          this.pendingQuote = false;
          // 引号关闭，当前字符交由下方非引号态处理
        } else if (ch === '"') {
          this.pendingQuote = true;
          continue;
        } else {
          this.field += ch;
          continue;
        }
      }
      if (ch === '"' && this.field === "") {
        this.inQuotes = true;
        continue;
      }
      if (ch === this.delimiter) {
        this.row.push(this.field);
        this.field = "";
        continue;
      }
      if (ch === "\n") {
        this.endRow();
        continue;
      }
      if (ch === "\r") {
        continue; // CRLF 容错（引号态的 \r 走上面分支保真）
      }
      this.field += ch;
    }
  }

  private endRow(): void {
    this.row.push(this.field);
    // 全空行（常见尾随换行产生的单空字段）跳过
    if (!(this.row.length === 1 && this.row[0] === "")) {
      this.records.push(this.row);
      if (this.records.length >= this.hardLimit) {
        throw new Error("csv-too-many-records");
      }
    }
    this.row = [];
    this.field = "";
  }

  /** 末行无换行时的收尾（悬空 pendingQuote 视为引号关闭） */
  flush(): void {
    this.pendingQuote = false;
    this.inQuotes = false;
    if (this.field !== "" || this.row.length > 0) {
      this.endRow();
    }
  }
}

/** 流式解析 CSV（createReadStream 分块喂状态机，源文件不全量驻留内存）；
 * hardLimit = 表头 + maxRows + 1 超额哨兵：达到即证明数据行必超上限 */
export async function parseCsvStream(
  filePath: string,
  delimiter: string,
  hardLimit: number,
): Promise<string[][]> {
  const parser = new CsvParser(delimiter, hardLimit);
  const stream = createReadStream(filePath, "utf8");
  try {
    for await (const chunk of stream) {
      parser.feed(String(chunk));
    }
    parser.flush();
  } catch (e) {
    stream.destroy();
    if (e instanceof Error && e.message === "csv-too-many-records") {
      throw e;
    }
    throw new Error(`csv-read-error: ${e instanceof Error ? e.message : e}`, {
      cause: e,
    });
  }
  return parser.records;
}

/** CSV 读取节点 handler：流式解析 → 首行为键的 JSON 行数组（excelRead
 * 同款输出形态）；maxRows 熔断（哨兵提前停读） */
export function makeCsvReadNodeHandler(
  node: CsvReadNode,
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
      try {
        await stat(resolved);
      } catch {
        throw new GraphNodeFailure(
          node.id,
          "file_missing",
          `文件不存在: ${raw}`,
        );
      }
      const delimiter = CSV_DELIMITERS[node.delimiter];
      let records: string[][];
      try {
        records = await parseCsvStream(resolved, delimiter, node.maxRows + 2);
      } catch (e) {
        if (e instanceof Error && e.message === "csv-too-many-records") {
          throw new GraphNodeFailure(
            node.id,
            "csv_too_many_rows",
            `CSV 数据超过上限 ${node.maxRows} 行（防失控熔断，可调大 maxRows 或分片处理）`,
          );
        }
        throw new GraphNodeFailure(
          node.id,
          "csv_read_failed",
          `CSV 读取失败: ${e instanceof Error ? e.message : e}`,
        );
      }
      const header = (records[0] ?? []).map((key, index) =>
        key.trim() !== "" ? key : `col${index + 1}`,
      );
      const rows = records.slice(1).map((record) => {
        const item: Record<string, unknown> = {};
        header.forEach((key, index) => {
          item[key] = record[index] ?? "";
        });
        return item;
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
