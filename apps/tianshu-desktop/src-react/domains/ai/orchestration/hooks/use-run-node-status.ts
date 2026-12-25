/**
 * 试运行实时高亮（并行汇合批 4 从 GraphEditorView 抽出）：订阅节点状态
 * 推送、按图过滤，给出「运行中」与「降级」两组节点 id。载荷带 runId——换了
 * runId 就是新一轮运行（不论从哪里触发），上一轮的状态整组清掉：否则上一轮
 * 降级过的节点、或被中断时还亮着的节点，会一直亮到它自己重新执行；上一轮
 * 迟到的事件（runId 更小）整条忽略。
 * 换图（`graphId` 变了）或停用（`enabled` 变 false）同样整组清空——路由
 * 复用同一个视图实例。
 */
import { useEffect, useMemo, useState } from "react";
import { NODE_STATUS_EVENT } from "../api/orchestration.api";
import { on } from "@/lib/ipc";

interface NodeStatusEvent {
  runId?: number;
  graphId: number;
  nodeId: string;
  status: string;
}

interface RunStatusState {
  runId: number | undefined;
  statuses: Record<string, string>;
}

/** useRunNodeStatus 的返回值 */
export interface RunNodeStatus {
  /** 执行中的节点（描边脉冲） */
  runningNodeIds: string[];
  /** 这一轮里降级过的节点（降级色描边） */
  degradedNodeIds: string[];
}

const EMPTY: RunStatusState = { runId: undefined, statuses: {} };

/** 收到一条状态：换了 runId 整组重来（不带 runId 的来源按同一轮累加），
 *  否则同一轮里按节点累加、后到的覆盖先到的 */
function reduceStatus(
  current: RunStatusState,
  event: NodeStatusEvent,
): RunStatusState {
  // 上一轮的迟到事件（runId 更小）整条忽略，不把新一轮的状态重置回上一轮
  if (
    event.runId !== undefined &&
    (current.runId ?? event.runId) > event.runId
  ) {
    return current;
  }
  if (event.runId !== undefined && current.runId !== event.runId) {
    return { runId: event.runId, statuses: { [event.nodeId]: event.status } };
  }
  return {
    runId: current.runId ?? event.runId,
    statuses: { ...current.statuses, [event.nodeId]: event.status },
  };
}

/** 状态表 → 两组节点 id（保持登记先后） */
function statusesOf(statuses: Record<string, string>): RunNodeStatus {
  const idsOf = (wanted: string) =>
    Object.entries(statuses)
      .filter(([, nodeStatus]) => nodeStatus === wanted)
      .map(([nodeId]) => nodeId);
  return {
    runningNodeIds: idsOf("running"),
    degradedNodeIds: idsOf("degraded"),
  };
}

export function useRunNodeStatus(
  graphId: number,
  enabled: boolean,
): RunNodeStatus {
  const [state, setState] = useState<RunStatusState>(EMPTY);
  useEffect(() => {
    // 换图或停用都整组清空：路由复用同一个视图实例（没有 key），上一张图的
    // 高亮不该留到这一张图上
    setState(EMPTY);
    if (!enabled) return;
    return on(NODE_STATUS_EVENT, (_event, payload) => {
      const event = payload as NodeStatusEvent;
      if (event.graphId !== graphId) {
        return;
      }
      setState((current) => reduceStatus(current, event));
    });
  }, [graphId, enabled]);
  return useMemo(() => statusesOf(state.statuses), [state.statuses]);
}
