/** fileRead 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler, type NodeResult } from "../../graph-compiler";
import { GraphInputValue } from "../../graph-inputs";
import { renderNodePrompt } from "../../graph-prompt";
import { type FileReadNode } from "../../graph-schema";
import { readFile } from "node:fs/promises";
import * as path from "node:path";

import {
  GraphNodeFailure,
  errorMessage,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 文件读取上限：下游 prompt/输出皆文本，1MB 足够且防撑爆 DB/渲染层 */
export const FILE_READ_LIMIT = 1024 * 1024;

/** 文件读取节点 handler：path 模板替换 → 限工作空间目录内（授权边界，
 * 相对/绝对都 resolve 后校验前缀，防 ../ 越界）→ utf-8 文本即 output */
export function makeFileReadNodeHandler(
  node: FileReadNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const output = await runFileRead(node, ctx, state);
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

export async function runFileRead(
  node: FileReadNode,
  ctx: NodeContext,
  state: {
    inputs: Record<string, GraphInputValue>;
    nodes: Record<string, NodeResult>;
  },
): Promise<string> {
  const raw = renderNodePrompt(node.path, {
    inputs: state.inputs,
    nodes: state.nodes,
    now: ctx.now,
  });
  if (!ctx.workspacePath) {
    throw new GraphNodeFailure(
      node.id,
      "file_workspace_missing",
      "未绑定工作空间目录，文件读取节点须在绑定了目录的工作空间下执行",
    );
  }
  const resolved = path.resolve(ctx.workspacePath, raw);
  const inside =
    resolved === ctx.workspacePath ||
    resolved.startsWith(`${ctx.workspacePath}${path.sep}`);
  if (!inside) {
    throw new GraphNodeFailure(
      node.id,
      "file_outside_workspace",
      `路径越界（仅可读工作空间内文件）: ${raw}`,
    );
  }
  let content: string;
  try {
    content = await readFile(resolved, "utf-8");
  } catch (e) {
    throw new GraphNodeFailure(
      node.id,
      "file_missing",
      `文件不可读: ${resolved} (${errorMessage(e)})`,
    );
  }
  if (Buffer.byteLength(content, "utf-8") > FILE_READ_LIMIT) {
    throw new GraphNodeFailure(
      node.id,
      "file_too_large",
      `文件超过 1MB 上限: ${resolved}`,
    );
  }
  return content;
}
