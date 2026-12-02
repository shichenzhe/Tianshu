/** intent 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type IntentNode } from "../../graph-schema";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";

import {
  GraphNodeFailure,
  extractTokenUsage,
  labelCandidates,
  matchLabel,
  modelFor,
  previewOf,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 意图识别节点 handler（Coze Intent 式）：内置分类提示词（意图清单 +
 * query），模型只输出意图名（复用 branch 的候选标签解析）；命中清单 →
 * route=output=意图名，未命中且有 fallback → 兜底，否则 intent_no_match
 * 节点失败（模型调用失败沿用 llm 系错误码归因） */
export function makeIntentNodeHandler(
  node: IntentNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    const query = renderNodePrompt(node.querySource, {
      inputs: state.inputs,
      nodes: state.nodes,
      now: ctx.now,
    });
    try {
      // 意图识别为一次性分类调用（无静态高频前缀收益），不落缓存断点
      const { model } = await modelFor(ctx, node);
      const raw = await model.invoke(
        [
          new SystemMessage(
            "你是意图识别助手，只输出意图名对应的 JSON，不输出其他内容。",
          ),
          new HumanMessage(intentPrompt(query, node.intents)),
        ],
        {
          signal: AbortSignal.any([
            ctx.abort,
            AbortSignal.timeout(node.timeoutMs),
          ]),
        },
      );
      const usage = extractTokenUsage(raw);
      const names = node.intents.map((intent) => intent.name);
      const matched = matchIntentLabel(raw, names) ?? node.fallback ?? null;
      if (!matched) {
        throw new GraphNodeFailure(
          node.id,
          "intent_no_match",
          `模型输出不合任何意图且无兜底: ${previewOf(raw)}`,
        );
      }
      const output = matched;
      await writeNodeRecord(ctx, node, query, output, startedAt, { usage });
      ctx.trace.push(traceSuccess(node, startedAt, { output, usage }));
      return toNodeUpdate(node.id, { output, usage, route: output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, query, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

/** 意图分类提示词（给模型看，不进 i18n）：意图清单（描述辅助分类）+
 * 输入内容 + 只输出意图名 JSON 的约束（branchPrompt 同形） */
export function intentPrompt(
  query: string,
  intents: IntentNode["intents"],
): string {
  const list = intents
    .map((intent) => `- ${intent.name}: ${intent.description || "（无描述）"}`)
    .join("\n");
  const names = intents.map((intent) => intent.name).join(" | ");
  return [
    "根据以下意图清单，判断输入内容最匹配的意图：",
    list,
    "",
    `输入内容：${query}`,
    "",
    `请只输出一个 JSON 对象 {"intent": "<意图名>"}，意图名取值：${names}，不要输出任何其他内容。`,
  ].join("\n");
}

/** 模型输出 → 意图名（不抛错版 extractBranchLabel：候选标签宽松匹配，
 * 全不中返回 null 由调用方走 fallback/失败语义） */
export function matchIntentLabel(raw: unknown, names: string[]): string | null {
  for (const candidate of labelCandidates(raw)) {
    const label = matchLabel(candidate, names);
    if (label) {
      return label;
    }
  }
  return null;
}
