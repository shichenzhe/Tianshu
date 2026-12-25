/** iterate 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type GraphRunState, type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type IterateNode } from "../../graph-schema";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor } from "../executor";

import {
  GraphNodeFailure,
  clipDetail,
  evalCondition,
  parseIterateCount,
  runSubflowGraph,
  splitIterateItems,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 循环节点 handler（Coze 循环对齐）：loopMode=array/count/while 三模式
 * 逐项执行子工作流 → 各项输出按行 join。carryVariable 承接变量（Coze
 * 中间变量极简版）每轮注入上一轮子图输出。串行循环在 handler 内完成
 * （不进 LangGraph 状态机，天然绕开 recursionLimit） */
export function makeIterateNodeHandler(
  node: IterateNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    const label = `循环 × 子工作流 #${node.graphId}`;
    try {
      const { slots, failures } = await runIterateRounds(node, state, ctx);
      const outputs = slots.filter((slot): slot is string => slot !== null);
      if (outputs.length === 0) {
        throw allItemsFailed(node, failures);
      }
      const output = outputs.join("\n");
      // 死信输出（continue 模式失败项清单）：下游 {{nodes.<id>.errorOutput}}
      // 可引用（典型落侧文件/通知），trace 一并携带供运行历史排查
      const errorOutput = failures.length > 0 ? failures.join("\n") : undefined;
      await writeNodeRecord(ctx, node, label, output, startedAt, {
        errorOutput,
      });
      ctx.trace.push(traceSuccess(node, startedAt, { output, errorOutput }));
      return toNodeUpdate(node.id, { output, errorOutput });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, label, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

/** 全部项失败：各项原因（死信行）进 detail，trace 与弹窗的「错误详情」
 *  可查——全败时没有写死信输出，原先那句指引指向的东西并不存在 */
function allItemsFailed(
  node: IterateNode,
  failures: string[],
): GraphNodeFailure {
  return new GraphNodeFailure(
    node.id,
    "iterate_all_failed",
    "全部项执行失败（各项原因见错误详情）",
    clipDetail(failures.join("\n")),
  );
}

/** 单轮执行：item/index/carry 注入子工作流（carry=上一轮输出 trim 值，
 * 首轮用 carryInitial）；失败项在 continue 模式下落 null 槽位并记死信行 */
export async function runIterateRound(
  node: IterateNode,
  ctx: NodeContext,
  index: number,
  itemValue: string,
  carry: string | undefined,
  failures: string[],
): Promise<string | null> {
  try {
    const vars: Record<string, string> = {
      [node.itemVariable]: itemValue,
      [`${node.itemVariable}Index`]: String(index),
    };
    if (node.carryVariable) {
      vars[node.carryVariable] = carry ?? node.carryInitial ?? "";
    }
    return await runSubflowGraph(node.id, node.graphId, ctx, vars);
  } catch (e) {
    if ((node.onItemError ?? "abort") === "continue") {
      graphExecutor().log.warn(
        "循环单项失败（continue 模式跳过）",
        node.id,
        index,
        e,
      );
      const reason = e instanceof Error ? e.message : String(e);
      const preview =
        itemValue.length > 50 ? `${itemValue.slice(0, 50)}…` : itemValue;
      failures.push(`#${index} ${preview}: ${reason}`);
      return null;
    }
    throw e;
  }
}

/** array/count 模式：拆项 → 空列表/超上限拦截 → 串行或分批并发执行；
 * carry 在并发下为批间传递（中间变量本为串行语义） */
export async function runBoundedRounds(
  node: IterateNode,
  state: GraphRunState,
  ctx: NodeContext,
): Promise<{ slots: Array<string | null>; failures: string[] }> {
  const failures: string[] = [];
  const items = resolveIterateItems(node, state, ctx);
  if (items.length === 0) {
    throw new GraphNodeFailure(
      node.id,
      "iterate_empty_items",
      "列表为空（来源表达式未解析出任何项）",
    );
  }
  if (items.length > node.maxItems) {
    throw new GraphNodeFailure(
      node.id,
      "iterate_too_many_items",
      `列表 ${items.length} 项超过上限 ${node.maxItems}`,
    );
  }
  // 按序保持结果槽位（并发不乱序）；失败项在 continue 模式下记 null
  const slots: Array<string | null> = new Array(items.length).fill(null);
  let carry: string | undefined;
  const runItem = async (index: number) => {
    const output = await runIterateRound(
      node,
      ctx,
      index,
      items[index],
      carry,
      failures,
    );
    slots[index] = output;
    if (output !== null) {
      carry = output.trim();
    }
  };
  const concurrency = Math.min(node.concurrency ?? 1, 5);
  if (concurrency <= 1) {
    for (let i = 0; i < items.length; i += 1) {
      await runItem(i);
    }
  } else {
    // 分批 Promise.all：批内并发、批间串行（SQLite 写队列友好）
    for (let start = 0; start < items.length; start += concurrency) {
      const batch = items
        .slice(start, start + concurrency)
        .map((_, offset) => runItem(start + offset));
      await Promise.all(batch);
    }
  }
  return { slots, failures };
}

/** while 模式（Coze 无限循环）：串行逐轮执行子图（item=迭代序数可当
 * 计数器）→ 求值终止条件满足即跳出；maxItems 保险丝防失控；并发不
 * 适用（多轮循环严格串行，同 Coze） */
export async function runWhileRounds(
  node: IterateNode,
  state: GraphRunState,
  ctx: NodeContext,
): Promise<{ slots: Array<string | null>; failures: string[] }> {
  const slots: Array<string | null> = [];
  const failures: string[] = [];
  let carry: string | undefined;
  for (let round = 0; ; round += 1) {
    if (round >= node.maxItems) {
      throw new GraphNodeFailure(
        node.id,
        "iterate_too_many_items",
        `已达上限 ${node.maxItems} 轮仍未满足终止条件（防失控保险丝）`,
      );
    }
    const output = await runIterateRound(
      node,
      ctx,
      round,
      String(round + 1),
      carry,
      failures,
    );
    slots.push(output);
    if (output === null) {
      continue;
    }
    carry = output.trim();
    if (meetsIterateBreak(node, state, ctx, output)) {
      break;
    }
  }
  return { slots, failures };
}

export function runIterateRounds(
  node: IterateNode,
  state: GraphRunState,
  ctx: NodeContext,
): Promise<{ slots: Array<string | null>; failures: string[] }> {
  return node.loopMode === "while"
    ? runWhileRounds(node, state, ctx)
    : runBoundedRounds(node, state, ctx);
}

/** while 终止条件求值：source/value 模板渲染（nodes 上下文临时覆盖
 * 注入本轮子图输出 trim 值，{{nodes.<本节点>.output}} 可引用本轮结果）
 * 后复用 evalCondition 比较 */
export function meetsIterateBreak(
  node: IterateNode,
  state: GraphRunState,
  ctx: NodeContext,
  roundOutput: string,
): boolean {
  const cond = node.breakCondition;
  if (!cond) {
    return false;
  }
  const render = (text: string) =>
    renderNodePrompt(text, {
      inputs: state.inputs,
      nodes: { ...state.nodes, [node.id]: { output: roundOutput.trim() } },
      now: ctx.now,
    });
  return evalCondition(
    render(cond.source),
    cond.operator,
    cond.value === undefined ? "" : render(cond.value),
  );
}

/** 循环拆项统一出口：array 模式求值 itemsSource 拆列表；count 模式求值
 * countSource（{{}} 占位后须为正整数）生成 1..N 序数，超上限沿用
 * maxItems 保险丝拦截 */
export function resolveIterateItems(
  node: IterateNode,
  state: GraphRunState,
  ctx: NodeContext,
): string[] {
  const render = (source: string) =>
    renderNodePrompt(source, {
      inputs: state.inputs,
      nodes: state.nodes,
      now: ctx.now,
    });
  if (node.loopMode === "count") {
    const raw = render(node.countSource ?? "");
    const count = parseIterateCount(raw);
    if (count === null) {
      throw new GraphNodeFailure(
        node.id,
        "iterate_bad_count",
        `循环次数无效（须为正整数）：${raw.trim() || "空"}`,
      );
    }
    return Array.from({ length: count }, (_, index) => String(index + 1));
  }
  return splitIterateItems(render(node.itemsSource));
}
