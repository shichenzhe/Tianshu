/** email 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type EmailNode } from "../../graph-schema";

import {
  GraphNodeFailure,
  retryAsync,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 邮件节点 handler：nodemailer SMTP 直连；from/to/subject/body 渲染后
 * 发送（30s 超时），失败归因 email_send_failed */
export function makeEmailNodeHandler(
  node: EmailNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    const render = (text: string) =>
      renderNodePrompt(text, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
    try {
      // nodemailer 懒加载（A3：core 不持该运行时依赖——宿主已装时才加载，
      // server 副本先例：静态导入会令未装驱动的宿主模块加载即崩）
      const mod = await import("nodemailer");
      // CJS interop 双形态（core tsc 无 esModuleDefault：类型面无 default；
      // desktop 打包/ESM 运行时有）——经 unknown 闸口双收，保真返回类型
      const nodemailer = ((mod as { default?: unknown }).default ??
        mod) as typeof mod;
      const transport = nodemailer.createTransport({
        host: node.host,
        port: node.port,
        secure: node.secure,
        ...(node.username !== ""
          ? { auth: { user: node.username, pass: node.password } }
          : {}),
        connectionTimeout: 30_000,
      });
      const info = await retryAsync(
        () =>
          transport.sendMail({
            from: render(node.from),
            to: render(node.to),
            subject: render(node.subject),
            text: render(node.body),
          }),
        node.retries,
      );
      const output = `邮件已发送: ${render(node.to)} (#${info.messageId ?? "-"})`;
      await writeNodeRecord(ctx, node, node.subject, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(
        node,
        new GraphNodeFailure(
          node.id,
          "email_send_failed",
          `邮件发送失败: ${e instanceof Error ? e.message : e}`,
        ),
      );
      await writeNodeFailureRecord(ctx, node, node.subject, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
