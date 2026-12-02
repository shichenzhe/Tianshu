/** docExtract 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type DocExtractNode } from "../../graph-schema";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor } from "../executor";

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

/** 文档提取节点 handler：PDF/docx/文本 → 纯文本（maxChars 截断） */
export function makeDocExtractNodeHandler(
  node: DocExtractNode,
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
      const extracted = await graphExecutor().extractDocumentText(resolved);
      if (!extracted.ok) {
        throw new GraphNodeFailure(node.id, extracted.code, extracted.message);
      }
      const text = extracted.text;
      const limit = node.maxChars ?? 64_000;
      const output =
        text.length > limit
          ? `${text.slice(0, limit)}\n…（已截断，共 ${text.length} 字符）`
          : text;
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
