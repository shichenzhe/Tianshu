// src-react/domains/ai/orchestration/hooks/use-graph-team-sync.ts
/**
 * 「同步到团队」的数据面（工作流团队共享 Task 8，设计 §7.3 / §7.4；裁定 P-49 / P-51 / P-61）：
 * 行菜单的入口 sync() 与冲突对话框的「确认强制覆盖」forceSync() 共用一套结局处理。
 * - 前置：没有团队连接 / 旧服务端 → toast、不调通道（lib/graph-team-messages）。
 * - 结局：成功 → 提示带中心版本（强制覆盖另有一句），中心列表一起重取（「中心当前版本」
 *   不再陈旧——终审修复波 C15）；conflict → 第一次打开冲突对话框
 *   （components/graph-sync-conflict-dialog，带关框后的焦点去向）、强制之后再撞 →
 *   提示刷新重试；needSecretConfirm → 打开密钥确认对话框（裁定 P-61：根图命中密钥、
 *   通道什么都没写——确认后带 confirmSecrets: true 重发，取消不重发；普通与强制两条路径
 *   都可能收到）；detached → 「中心条目已删除，已转回本地工作流」；blocked → 按码提示
 *   带名字；抛错 → 「同步失败：…」。
 * - 强制路径撞上密钥闸时冲突对话框不关（密钥确认框叠在它上面，取消回来还在「确认强制
 *   覆盖」这一步）；确认后重发，再把冲突框关掉。
 * - 失效：写过才失效（成功 / detach / 抛错）图列表与镜像状态——同步可能已经写了镜像列
 *   （对齐 / detach），界面不信回包、只信重取。第一次撞冲突、密钥闸命中与阻断什么都没写；
 *   第一次撞冲突只重取中心列表（让行状态跟上中心的新版本，「拉取更新」才会出现）。
 *   收尾走 settleGraphTeamWrite（与发布 / 拉取共用）。
 * - 在途：一次只许一个同步请求（useInFlight），在途时两个对话框的按钮禁用。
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
  type GraphTeamSecretHit,
  type GraphTeamSyncResult,
  type GraphTeamVersionConflict,
} from "../api/graph-team-library.api";
import {
  blockedText,
  notifyDetached,
  teamConnIdOrToast,
  TEAM_KEYS,
} from "../lib/graph-team-messages";
import type { GraphTeamConn } from "./use-graph-team-conn";
import { settleGraphTeamWrite } from "./use-graph-team-library";
import { useInFlight } from "./use-in-flight";

/** 冲突对话框的一次请求：哪张图、中心当前版本与修改人、关框后焦点还给谁 */
export interface GraphSyncConflict {
  graph: GraphRecord;
  version: number;
  lastModifiedBy: string;
  returnFocusTo?: ReturnFocusTarget;
}

/** 密钥确认对话框的一次请求（裁定 P-61）：哪张图、闸列出的密钥、这次是不是强制（确认后
 *  按它重发）、关框后焦点还给谁 */
export interface GraphSyncSecretConfirm {
  graph: GraphRecord;
  hits: GraphTeamSecretHit[];
  force: boolean;
  returnFocusTo?: ReturnFocusTarget;
}

export interface GraphTeamSync {
  /** 非空 = 冲突对话框开着 */
  conflict: GraphSyncConflict | null;
  /** 非空 = 密钥确认对话框开着（同步闸命中） */
  secretConfirm: GraphSyncSecretConfirm | null;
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
  /** 密钥确认对话框「确认并同步」：带 confirmSecrets: true 重发（沿用记下的 force） */
  confirmSecretSync: () => Promise<void>;
  /** 密钥确认对话框关框（取消 / Esc）：不重发 */
  dismissSecretConfirm: () => void;
}

interface SyncDeps {
  conn: GraphTeamConn;
  t: TFunction;
  queryClient: QueryClient;
  wrap: (task: () => Promise<void>) => Promise<void>;
  setConflict: (conflict: GraphSyncConflict | null) => void;
  setSecretConfirm: (confirm: GraphSyncSecretConfirm | null) => void;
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

/** 重取中心列表：「中心当前版本」跟上中心的新版本（成功之后；第一次撞冲突也要——行状态
 *  要跟上，「拉取更新」那一项才会出现） */
function refetchCentralList(deps: SyncDeps, connId: string): void {
  void deps.queryClient.invalidateQueries({
    queryKey: graphTeamCentralListKey(connId),
  });
}

/** 第一次撞冲突：打开冲突对话框（带焦点去向）+ 重取中心列表 */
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
  refetchCentralList(deps, connId);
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

/** 回包的结局处理：提示（或开框）。回「要不要失效」（第一次撞冲突 / 密钥闸命中 / 阻断
 *  什么都没写）。密钥闸命中交给 onSecretConfirm（正常入口记下请求开密钥确认框；确认后的
 *  重发再撞闸没有第二次——忽略） */
function reportSyncResult(
  deps: SyncDeps,
  result: GraphTeamSyncResult,
  connId: string,
  call: SyncCall,
  onSecretConfirm: (hits: GraphTeamSecretHit[]) => void,
): boolean {
  if ("conflict" in result) {
    return reportConflict(deps, result, connId, call);
  }
  if ("needSecretConfirm" in result) {
    onSecretConfirm(result.needSecretConfirm);
    return false;
  }
  if ("detached" in result) {
    notifyDetached(deps.t);
    return true;
  }
  if ("blocked" in result) {
    toast.error(blockedText(deps.t, "sync", result.blocked));
    return false;
  }
  toast.success(syncDoneText(deps.t, result.centralVersion, call.force));
  refetchCentralList(deps, connId);
  return true;
}

/** 发一次同步并做结局处理（收尾：写过才失效）。onSecretConfirm 记闸命中；
 *  回「这次是不是撞上了密钥闸」 */
async function runSync(
  deps: SyncDeps,
  request: Promise<GraphTeamSyncResult>,
  connId: string,
  call: SyncCall,
  onSecretConfirm: (hits: GraphTeamSecretHit[]) => void = () => {},
): Promise<boolean> {
  let askedSecrets = false;
  await settleGraphTeamWrite(deps, `${TEAM_KEYS}.sync.failed`, async () => {
    const result = await request;
    askedSecrets = "needSecretConfirm" in result;
    return reportSyncResult(deps, result, connId, call, onSecretConfirm);
  });
  return askedSecrets;
}

/** 密钥闸命中时记下的请求（force 沿这一次的） */
function secretConfirmOf(
  hits: GraphTeamSecretHit[],
  call: SyncCall,
): GraphSyncSecretConfirm {
  return {
    graph: call.graph,
    hits,
    force: call.force,
    returnFocusTo: call.returnFocusTo,
  };
}

/** 行菜单「同步到团队」：前置 → 发请求（force=false）→ 结局处理；密钥闸命中 → 开密钥
 *  确认框 */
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
  await deps.wrap(async () => {
    await runSync(
      deps,
      GraphTeamLibraryApi.sync(graph.id, connId),
      connId,
      call,
      (hits) => deps.setSecretConfirm(secretConfirmOf(hits, call)),
    );
  });
}

/** 冲突对话框「确认强制覆盖」：前置 → force 重发 → 结局处理 → 关框。撞上密钥闸时冲突框
 *  不关（密钥确认框叠在它上面；取消回来还在这一步），确认后由 confirmSecretGraph 收尾 */
async function forceGraph(
  conflict: GraphSyncConflict | null,
  deps: SyncDeps,
): Promise<void> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (conflict === null || connId === null) {
    return;
  }
  const call = callOf(conflict.graph, true, conflict.returnFocusTo);
  let askedSecrets = false;
  await deps.wrap(async () => {
    askedSecrets = await runSync(
      deps,
      GraphTeamLibraryApi.sync(conflict.graph.id, connId, true),
      connId,
      call,
      (hits) => deps.setSecretConfirm(secretConfirmOf(hits, call)),
    );
  });
  if (!askedSecrets) {
    deps.setConflict(null);
  }
}

/** 密钥确认对话框「确认并同步」：前置 → 带-confirmSecrets 重发（沿用记下的 force）→ 结局
 *  处理 → 关框；强制路径顺带把留着的冲突框关掉 */
async function confirmSecretGraph(
  secretConfirm: GraphSyncSecretConfirm | null,
  deps: SyncDeps,
): Promise<void> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (secretConfirm === null || connId === null) {
    return;
  }
  const { graph, force, returnFocusTo } = secretConfirm;
  await deps.wrap(async () => {
    await runSync(
      deps,
      GraphTeamLibraryApi.sync(graph.id, connId, force, true),
      connId,
      callOf(graph, force, returnFocusTo),
    );
  });
  deps.setSecretConfirm(null);
  if (force) {
    deps.setConflict(null);
  }
}

/** 同步的数据面：入口 + 强制覆盖 + 密钥确认三个动作、两个对话框的开合、在途标记 */
export function useGraphTeamSync(conn: GraphTeamConn): GraphTeamSync {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: syncing, wrap } = useInFlight();
  const [conflict, setConflict] = useState<GraphSyncConflict | null>(null);
  const [secretConfirm, setSecretConfirm] =
    useState<GraphSyncSecretConfirm | null>(null);
  const deps: SyncDeps = {
    conn,
    t,
    queryClient,
    wrap,
    setConflict,
    setSecretConfirm,
  };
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
  const confirmSecretSync = useCallback(
    () => confirmSecretGraph(secretConfirm, deps),
    [secretConfirm, conn, t, queryClient, wrap],
  );
  const dismissSecretConfirm = useCallback(() => setSecretConfirm(null), []);
  return {
    conflict,
    secretConfirm,
    syncing,
    sync,
    forceSync,
    dismissConflict,
    confirmSecretSync,
    dismissSecretConfirm,
  };
}
