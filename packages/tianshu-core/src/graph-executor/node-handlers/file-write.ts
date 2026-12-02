/** fileWrite 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type FileWriteNode } from "../../graph-schema";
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

/** 文件写入节点 handler：content 模板替换后写回工作空间（append 追加带
 * 换行 / overwrite 覆盖），目录自动创建；写操作走 codeAuthorized 门禁
 * （default 任务拒写，对齐 bash 语义） */
export function makeFileWriteNodeHandler(
  node: FileWriteNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      if (!ctx.codeAuthorized) {
        throw new GraphNodeFailure(
          node.id,
          "file_write_denied",
          "文件写入需要任务开启「允许完全访问」（试运行不受限）",
        );
      }
      const render = (text: string) =>
        renderNodePrompt(text, {
          inputs: state.inputs,
          nodes: state.nodes,
          now: ctx.now,
        });
      // path 与 content 都要渲染——曾用原始 path resolve，{{...}} 被当
      // 字面量文件名写盘（测试抓出）
      const target = resolveWorkspaceFile(node.id, render(node.path), ctx);
      const content = render(node.content);
      const dir = path.dirname(target);
      const { mkdir, appendFile, writeFile } = await import("node:fs/promises");
      await mkdir(dir, { recursive: true });
      if (node.mode === "overwrite") {
        await writeFile(target, content, "utf-8");
      } else {
        await appendFile(target, `${content}\n`, "utf-8");
      }
      const output = `${node.mode === "overwrite" ? "已覆盖" : "已追加"}: ${target}`;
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
