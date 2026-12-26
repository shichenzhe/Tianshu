/**
 * 运行抽屉的节点事件订阅（工作流列表第 2 批）。本地与远程的节点状态推送形态不同，
 * 这里归成同一个回调——消费方（useGraphRun 的事件缓冲与改跟规则）只认
 * `{ runId, nodeId, status }`，不必区分当前主机。
 * - 本地：按图广播的 `orchestration:node-status`，载荷 `{ runId, graphId, nodeId,
 *   status }`——只认本图、带 runId 的事件（不带 runId 的来源成不了一次运行的进度）。
 *   IPC 没有 schema 校验，载荷按宽松的类型收，四个字段齐全且类型对才转；
 * - 远程：连接级的 `graph.run.updated`（`server:event:<connId>` 合并通道），带
 *   `progress` 的那一条就是一次节点状态变化，转成同形的事件；其余事件类型忽略。
 * 回调的引用要稳定：订阅只按 graphId 与当前主机建一次——回调每次渲染都换的话，
 * 订阅就跟着每次渲染退订重建，退订与重订之间到的事件会丢。
 */
import { useEffect } from "react";
import { on } from "@/lib/ipc";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import {
  onRemoteGraphEvent,
  type RemoteOrchestrationEvent,
} from "@/domains/ai/server/api/graph.api";
import { NODE_STATUS_EVENT } from "../api/orchestration.api";
import type { NodeRunStatus, RunNodeEvent } from "../lib/run-progress";

/** 本地 orchestration:node-status 的载荷（宽松收：IPC 没有 schema 校验） */
interface LocalNodeStatusPayload {
  runId?: number;
  graphId?: number;
  nodeId?: string;
  status?: string;
}

type NodeListener = (event: RunNodeEvent) => void;

/** 订阅本图的节点状态；onNode 的引用要稳定——订阅只按 graphId 与当前主机建一次 */
export function useGraphRunEvents(graphId: number, onNode: NodeListener): void {
  const host = useHostStore((s) => s.activeHost);
  const connId = host.kind === "remote" ? host.connId : null;
  useEffect(() => {
    return connId === null
      ? subscribeLocal(graphId, onNode)
      : subscribeRemote(connId, graphId, onNode);
  }, [graphId, connId, onNode]);
}

/** 本地：按图广播的 node-status——只认本图、带 runId 的事件 */
function subscribeLocal(graphId: number, onNode: NodeListener): () => void {
  return on(NODE_STATUS_EVENT, (_event, payload) => {
    const event = localNodeEventOf(payload, graphId);
    if (event) {
      onNode(event);
    }
  });
}

/** IPC 载荷 → 节点事件：不是本图的、字段不齐或类型不对的都算不上。status 的
 *  值域主进程只会发节点四态，收到什么记什么 */
function localNodeEventOf(
  payload: unknown,
  graphId: number,
): RunNodeEvent | null {
  if (!isNodeStatusPayload(payload) || payload.graphId !== graphId) {
    return null;
  }
  return {
    runId: payload.runId,
    nodeId: payload.nodeId,
    status: payload.status as NodeRunStatus,
  };
}

/** 四个字段齐全且类型对才算一条节点事件 */
function isNodeStatusPayload(
  payload: unknown,
): payload is Required<LocalNodeStatusPayload> {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  const { runId, graphId, nodeId, status } = payload as LocalNodeStatusPayload;
  return (
    typeof runId === "number" &&
    typeof graphId === "number" &&
    typeof nodeId === "string" &&
    typeof status === "string"
  );
}

/** 远程：连接级 graph.run.updated——本图且带 progress 的那一条转成节点事件 */
function subscribeRemote(
  connId: string,
  graphId: number,
  onNode: NodeListener,
): () => void {
  return onRemoteGraphEvent(connId, (event) => {
    const nodeEvent = remoteNodeEventOf(event, graphId);
    if (nodeEvent) {
      onNode(nodeEvent);
    }
  });
}

/** 远程事件 → 节点事件：不是 graph.run.updated、不是本图、不带 progress 的算不上 */
function remoteNodeEventOf(
  event: RemoteOrchestrationEvent,
  graphId: number,
): RunNodeEvent | null {
  if (event.type !== "graph.run.updated" || event.payload.graphId !== graphId) {
    return null;
  }
  const { runId, progress } = event.payload;
  return progress
    ? { runId, nodeId: progress.nodeId, status: progress.nodeStatus }
    : null;
}
