// src-react/domains/ai/orchestration/hooks/use-graph-team-sync.ts
/**
 * 「同步到团队」的数据面（工作流团队共享批 Task 8，设计 §7.3 / §7.4；裁定 P-49 / P-51）：
 * 行菜单的入口 sync() 与冲突对话框的「确认强制覆盖」forceSync() 共用一套结局处理。
 * - 前置：没有团队连接 / 旧服务端 → toast、不调通道（lib/graph-team-messages）。
 * - 结局：成功 → 提示带中心版本（强制覆盖另有一句）；conflict → 第一次打开冲突对话框
 *   （components/graph-sync-conflict-dialog，带关框后的焦点去向）、强制之后再撞 →
 *   提示刷新重试；detached → 「中心条目已删除，已转回本地工作流」；blocked → 按码提示
 *   带名字；抛错 → 「同步失败：…」。
 * - 失效：写过才失效（成功 / detach / 抛错）图列表与镜像状态——同步可能已经写了镜像列
 *   （对齐 / detach），界面不信回包、只信重取。第一次撞冲突与阻断什么都没写；第一次撞
 *   冲突只重取中心列表（让行状态跟上中心的新版本，「拉取更新」才会出现）。
 * - 在途：一次只许一个同步请求（useInFlight），在途时冲突对话框的按钮禁用。
 * - 还焦点：经菜单项打开的对话框要显式把「⋯」触发器作为关框后的焦点去向
 *   （options.returnFocusTo，uitest 的 use-return-focus 口径）。
 */
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { TFunction } from "i18next";
import type { ReturnFocusTarget } from "@/domains/ai/uitest/hooks/use-return-focus";
import type { GraphRecord } from "../api/orchestration.api";
import {
  GraphTeamLibraryApi,
  graphTeamCentralListKey,
  type GraphTeamSyncResult,
  type GraphTeamVersionConflict,
} from "../api/graph-team-library.api";
import {
  blockedText,
  failedText,
  teamConnIdOrToast,
  TEAM_KEYS,
} from "../lib/graph-team-messages";
import type { GraphTeamConn } from "./use-graph-team-conn";
import { invalidateGraphTeamWrites } from "./use-graph-team-library";
import { useInFlight } from "./use-in-flight";

/** 冲突对话框的一次请求：哪张图、中心当前版本与修改人、关框后焦点还给谁 */
export interface GraphSyncConflict {
  graph: GraphRecord;
  version: number;
  lastModifiedBy: string;
  returnFocusTo?: ReturnFocusTarget;
}

export interface GraphTeamSync {
  /** 非空 = 冲突对话框开着 */
  conflict: GraphSyncConflict | null;
  /** 有一个同步请求在途 */
  syncing: boolean;
  /** 行菜单「同步到团队」 */
  sync: (
    graph: GraphRecord,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => Promise<void>;
  /** 冲突对话框「确认强制覆盖」（force 重发） */
  forceSync: () => Promise<void>;
  /** 冲突对话框关框 */
  dismissConflict: () => void;
}

interface SyncDeps {
  conn: GraphTeamConn;
  t: TFunction;
  queryClient: QueryClient;
  wrap: (task: () => Promise<void>) => Promise<void>;
  setConflict: (conflict: GraphSyncConflict | null) => void;
}

/** 一次同步的上下文：哪张图、是不是强制、撞冲突时焦点还给谁 */
interface SyncCall {
  graph: GraphRecord;
  force: boolean;
  returnFocusTo?: ReturnFocusTarget;
}

const callOf = (
  graph: GraphRecord,
  force: boolean,
  returnFocusTo: ReturnFocusTarget | undefined,
): SyncCall => ({ graph, force, returnFocusTo });

/** 成功那一句：强制覆盖与普通同步各一句，都带中心版本 */
function syncDoneText(t: TFunction, version: number, force: boolean): string {
  return t(force ? `${TEAM_KEYS}.sync.forced` : `${TEAM_KEYS}.sync.done`, {
    version,
  });
}

/** 第一次撞冲突：打开冲突对话框（带焦点去向）+ 重取中心列表——行状态要跟上中心的新
 *  版本，「拉取更新」那一项才会出现 */
function openConflict(
  deps: SyncDeps,
  result: GraphTeamVersionConflict,
  connId: string,
  call: SyncCall,
): void {
  const { version, lastModifiedBy } = result.conflict;
  deps.setConflict({
    graph: call.graph,
    version,
    lastModifiedBy,
    returnFocusTo: call.returnFocusTo,
  });
  void deps.queryClient.invalidateQueries({
    queryKey: graphTeamCentralListKey(connId),
  });
}

/** 撞冲突：强制之后再撞 → 提示刷新重试（照样失效）；第一次 → 开冲突对话框（回「没写」
 *  ——什么都没写，只重取中心列表） */
function reportConflict(
  deps: SyncDeps,
  result: GraphTeamVersionConflict,
  connId: string,
  call: SyncCall,
): boolean {
  if (call.force) {
    toast.error(deps.t(`${TEAM_KEYS}.sync.forceFailed`));
    return true;
  }
  openConflict(deps, result, connId, call);
  return false;
}

/** 回包的结局处理：提示（或开框）。回「要不要失效」（第一次撞冲突与阻断什么都没写） */
function reportSyncResult(
  deps: SyncDeps,
  result: GraphTeamSyncResult,
  connId: string,
  call: SyncCall,
): boolean {
  if ("conflict" in result) {
    return reportConflict(deps, result, connId, call);
  }
  if ("detached" in result) {
    toast.warning(deps.t(`${TEAM_KEYS}.sync.detached`));
    return true;
  }
  if ("blocked" in result) {
    toast.error(blockedText(deps.t, "sync", result.blocked));
    return false;
  }
  toast.success(syncDoneText(deps.t, result.centralVersion, call.force));
  return true;
}

/** 一次同步：结局处理，最后失效（写过才失效——成功 / detach / 抛错） */
async function settleSync(
  request: Promise<GraphTeamSyncResult>,
  connId: string,
  deps: SyncDeps,
  call: SyncCall,
): Promise<void> {
  let wrote = true;
  try {
    wrote = reportSyncResult(deps, await request, connId, call);
  } catch (e) {
    toast.error(failedText(deps.t, `${TEAM_KEYS}.sync.failed`, e));
  } finally {
    if (wrote) {
      await invalidateGraphTeamWrites(deps.queryClient);
    }
  }
}

/** 行菜单「同步到团队」：前置 → 发请求（force=false）→ 结局处理 */
async function syncGraph(
  graph: GraphRecord,
  options: { returnFocusTo?: ReturnFocusTarget },
  deps: SyncDeps,
): Promise<void> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (connId === null) {
    return;
  }
  const call = callOf(graph, false, options.returnFocusTo);
  await deps.wrap(() =>
    settleSync(GraphTeamLibraryApi.sync(graph.id, connId), connId, deps, call),
  );
}

/** 冲突对话框「确认强制覆盖」：前置 → force 重发 → 结局处理 → 关框 */
async function forceGraph(
  conflict: GraphSyncConflict | null,
  deps: SyncDeps,
): Promise<void> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (conflict === null || connId === null) {
    return;
  }
  const call = callOf(conflict.graph, true, conflict.returnFocusTo);
  await deps.wrap(() =>
    settleSync(
      GraphTeamLibraryApi.sync(conflict.graph.id, connId, true),
      connId,
      deps,
      call,
    ),
  );
  deps.setConflict(null);
}

/** 同步的数据面：入口 + 强制覆盖两个动作、冲突对话框的开合、在途标记 */
export function useGraphTeamSync(conn: GraphTeamConn): GraphTeamSync {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: syncing, wrap } = useInFlight();
  const [conflict, setConflict] = useState<GraphSyncConflict | null>(null);
  const deps: SyncDeps = { conn, t, queryClient, wrap, setConflict };
  const sync = useCallback(
    (graph: GraphRecord, options?: { returnFocusTo?: ReturnFocusTarget }) =>
      syncGraph(graph, options ?? {}, deps),
    [conn, t, queryClient, wrap],
  );
  const forceSync = useCallback(
    () => forceGraph(conflict, deps),
    [conflict, conn, t, queryClient, wrap],
  );
  const dismissConflict = useCallback(() => setConflict(null), []);
  return { conflict, syncing, sync, forceSync, dismissConflict };
}
