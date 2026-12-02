/** delay 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { type DelayNode } from "../../graph-schema";

import {
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 延时节点 handler：可中止的 sleep（轮询间隔/节流） */
export function makeDelayNodeHandler(
  node: DelayNode,
  ctx: NodeContext,
): NodeHandler {
  return async () => {
    const startedAt = Date.now();
    const seconds = node.seconds ?? 60;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, seconds * 1000);
        ctx.abort.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("延时被中止"));
          },
          { once: true },
        );
      });
      const output = `已等待 ${seconds}s`;
      await writeNodeRecord(ctx, node, output, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(
        ctx,
        node,
        `等待 ${seconds}s`,
        failure,
        startedAt,
      );
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
