/** notify 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type NotifyNode } from "../../graph-schema";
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

/** 通知节点 handler：title/body 模板替换后发系统桌面通知（发送失败仅
 * 记日志不炸节点——通知是尽力而为的提醒通道）；output 为标题+正文。
 * 发送失败 trace 标注 notifySkipped=send_failed（改进项 9，与 server
 * 无头端 no_channel 标注同构） */
export function makeNotifyNodeHandler(
  node: NotifyNode,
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
      const title = render(node.title);
      const body = node.body ? render(node.body) : "";
      let notifySkipped: string | undefined;
      try {
        // 通知通道 port：desktop=Electron Notification（shown/send_failed）；
        // 无头端可报 no_channel——trace 标注让图作者可见（改进项 9）
        const outcome = await graphExecutor().notify(
          title,
          body === "" ? undefined : body,
        );
        if (outcome !== "shown") {
          notifySkipped = outcome;
        }
      } catch (e) {
        graphExecutor().log.warn("桌面通知发送失败（节点继续）", node.id, e);
        notifySkipped = "send_failed";
      }
      if (node.webhookProvider !== "none" && node.webhookUrl.trim() !== "") {
        // IM webhook：失败仅记日志不炸节点（通知尽力而为，与桌面通知同语义）
        try {
          await sendNotifyWebhook(
            node.webhookProvider,
            render(node.webhookUrl),
            title,
            body,
            ctx.abort,
          );
        } catch (e) {
          graphExecutor().log.warn(
            "IM webhook 发送失败（节点继续）",
            node.id,
            e,
          );
        }
      }
      const output = body ? `${title}\n${body}` : title;
      await writeNodeRecord(ctx, node, title, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output, notifySkipped }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, node.title, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

/** IM webhook 消息体（飞书/钉钉/企微文本格式；custom 发标准
 * {title, body} JSON 供自建服务解析） */
export function notifyWebhookPayload(
  provider: "feishu" | "dingtalk" | "wecom" | "custom",
  title: string,
  body: string,
): Record<string, unknown> {
  const text = body ? `${title}\n${body}` : title;
  switch (provider) {
    case "feishu":
      return { msg_type: "text", content: { text } };
    case "dingtalk":
      return { msgtype: "text", text: { content: text } };
    case "wecom":
      return { msgtype: "text", text: { content: text } };
    case "custom":
      return { title, body };
  }
}

/** POST IM webhook（30s 超时；非 2xx 抛错由调用方记日志） */
export async function sendNotifyWebhook(
  provider: "feishu" | "dingtalk" | "wecom" | "custom",
  url: string,
  title: string,
  body: string,
  abort: AbortSignal,
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(notifyWebhookPayload(provider, title, body)),
    signal: AbortSignal.any([abort, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok) {
    throw new Error(`webhook HTTP ${response.status}`);
  }
}
