/** jsonParse 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler, type NodeResult } from "../../graph-compiler";
import { GraphInputValue } from "../../graph-inputs";
import { renderNodePrompt } from "../../graph-prompt";
import { type JsonParseNode } from "../../graph-schema";

import {
  GraphNodeFailure,
  errorMessage,
  resolveJsonPath,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** jsonParse 节点 handler：解析+点路径提取。输出规则：path 空 → pretty
 * 规范 JSON；path 命中字符串 → 原样；arrayLines 且命中数组 → 每项一行
 * （字符串原样、其余紧凑 JSON，直连循环节点）；其余值 → 紧凑 JSON */
export function makeJsonParseNodeHandler(
  node: JsonParseNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const output = await runJsonParse(node, ctx, state);
      await writeNodeRecord(ctx, node, node.source, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, node.source, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

export async function runJsonParse(
  node: JsonParseNode,
  ctx: NodeContext,
  state: {
    inputs: Record<string, GraphInputValue>;
    nodes: Record<string, NodeResult>;
  },
): Promise<string> {
  const source = renderNodePrompt(node.source, {
    inputs: state.inputs,
    nodes: state.nodes,
    now: ctx.now,
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (e) {
    throw new GraphNodeFailure(
      node.id,
      "json_parse_error",
      `输入不是合法 JSON: ${errorMessage(e)}`,
    );
  }
  const path = node.path ?? "";
  const hit = resolveJsonPath(parsed, path);
  if (!hit.ok || hit.value === undefined) {
    throw new GraphNodeFailure(
      node.id,
      "json_path_missing",
      `路径不存在: ${path || "(根)"}`,
    );
  }
  const value = hit.value;
  if (node.arrayLines && Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
      .join("\n");
  }
  if (typeof value === "string") {
    return value;
  }
  return path === "" ? JSON.stringify(value, null, 2) : JSON.stringify(value);
}
