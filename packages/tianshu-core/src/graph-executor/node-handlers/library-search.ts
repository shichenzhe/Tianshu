/** librarySearch 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type LibrarySearchNode } from "../../graph-schema";
import { readFile, stat } from "node:fs/promises";
import * as path from "node:path";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor } from "../executor";

import {
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 资料库文本文件扩展名白名单（跳过二进制/超大，读取失败静默跳过） */
export const LIBRARY_TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "csv",
  "log",
  "yml",
  "yaml",
  "toml",
  "html",
  "xml",
  "ts",
  "js",
  "py",
  "sh",
]);

/** 资料库检索单文件读取上限 */
export const LIBRARY_SCAN_LIMIT = 1024 * 1024;

/** 片段长度：关键词命中位置前后各取半 */
export const LIBRARY_SNIPPET_RADIUS = 120;

/** 资料库检索 handler：query 空格分词 AND 匹配资料库文本文件内容，
 * 输出「【文件名】片段」（≤maxResults）；无命中输出空串（节点成功，
 * 空召回不算错，下游可据此走分支/降级） */
export function makeLibrarySearchNodeHandler(
  node: LibrarySearchNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const keywords = renderNodePrompt(node.keywords, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      const output = await searchLibrary(
        keywords,
        node.maxResults ?? 5,
        ctx.userId,
      );
      await writeNodeRecord(ctx, node, keywords, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(
        ctx,
        node,
        node.keywords,
        failure,
        startedAt,
      );
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

export async function searchLibrary(
  query: string,
  maxResults: number,
  userId: number,
): Promise<string> {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== "");
  if (terms.length === 0) {
    return "";
  }
  const rows = await graphExecutor().listLibraryFileRows(userId);
  const root = graphExecutor().libraryDir();
  const hits: string[] = [];
  for (const row of rows) {
    if (hits.length >= maxResults) {
      break;
    }
    const ext = path.extname(row.name).slice(1).toLowerCase();
    if (!LIBRARY_TEXT_EXTENSIONS.has(ext)) {
      continue;
    }
    const filePath = path.join(root, String(row.id), row.name);
    let content: string;
    try {
      const info = await stat(filePath);
      if (info.size > LIBRARY_SCAN_LIMIT) {
        continue;
      }
      content = await readFile(filePath, "utf-8");
    } catch {
      continue; // 坏行/缺文件静默跳过（检索尽力而为）
    }
    const lowered = content.toLowerCase();
    const at = terms.findIndex((term) => !lowered.includes(term));
    if (at !== -1) {
      continue; // 任一词未命中 → AND 不满足
    }
    const first = lowered.indexOf(terms[0]);
    const start = Math.max(0, first - LIBRARY_SNIPPET_RADIUS);
    const snippet = content
      .slice(start, first + LIBRARY_SNIPPET_RADIUS)
      .replace(/\s+/g, " ")
      .trim();
    hits.push(`【${row.name}】${snippet}`);
  }
  return hits.join("\n\n");
}
