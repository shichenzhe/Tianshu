// src-react/domains/ai/orchestration/hooks/use-graph-team-pull-update.ts
/**
 * 「拉取更新」的数据面（工作流团队共享批 Task 8，设计 §6.5 / §7.4；裁定 P-52）：
 * 中心 → 镜像，把本地行内容换成团队里的当前版本。两个入口共用一条路径：
 * - 行菜单「拉取更新」：先开确认框（components/graph-pull-update-confirm；两边都改时
 *   确认句带「本地未同步的改动会丢失」）→「确认拉取更新」；
 * - 冲突对话框「先拉取更新」：框内已经二次确认过，直接走 pullUpdate()。
 * - 前置：没有团队连接 / 旧服务端 → toast、不调通道；这一行的中心条目取镜像状态行。
 * - 请求：Pull 带 mirrorGraphId（这一行就是该中心条目的镜像）——根条目在中心已删时
 *   主进程据此清掉镜像列、回 { detached: true }（§7.4）。
 * - 结局：{ pulled, rebind } → toast（新建 / 更新计数，清单为空时明说）；重绑清单非空再开
 *   只看结果对话框（拉取对话框的 resultOnly 模式——A4：清单就是免责说明，必须看得见）；
 *   detached → 「中心条目已删除，已转回本地工作流」；blocked → 按码提示带名字；
 *   抛错 → 「拉取更新失败：…」。
 * - 失效：写过才失效（成功 / detach / 抛错）图列表与镜像状态；阻断什么都没写。
 * - 在途：一次只许一个拉取更新请求（useInFlight）。
 * - 还焦点：两个入口都把「⋯」触发器经 returnFocusTo 带到对话框。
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
  type GraphTeamLibraryState,
  type GraphTeamPulled,
  type GraphTeamPullResult,
  type GraphTeamStatusRow,
} from "../api/graph-team-library.api";
import {
  blockedText,
  failedText,
  teamConnIdOrToast,
  TEAM_KEYS,
} from "../lib/graph-team-messages";
import type { GraphTeamConn } from "./use-graph-team-conn";
import type { GraphPullDone } from "./use-graph-team-pull";
import { invalidateGraphTeamWrites } from "./use-graph-team-library";
import { useInFlight } from "./use-in-flight";

/** 确认框的一次请求：哪张图、行状态（两边都改时确认句带丢改动的警告）、关框后焦点还给谁 */
export interface GraphPullUpdateRequest {
  graph: GraphRecord;
  state: GraphTeamLibraryState;
  returnFocusTo?: ReturnFocusTarget;
}

/** 只看结果对话框的数据（拉取对话框的 resultOnly 模式吃这个形状） */
export interface GraphPullResultOnly {
  result: GraphPullDone;
  title: string;
  returnFocusTo?: ReturnFocusTarget;
}

export interface GraphTeamPullUpdate {
  /** 非空 = 确认框开着（行菜单进来先确认） */
  pending: GraphPullUpdateRequest | null;
  /** 非空 = 只看结果对话框开着（重绑清单非空才开） */
  result: GraphPullResultOnly | null;
  /** 有一个拉取更新请求在途 */
  pulling: boolean;
  /** 行菜单「拉取更新」：开确认框 */
  request: (
    graph: GraphRecord,
    state: GraphTeamLibraryState,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => void;
  /** 确认框「取消」 */
  cancel: () => void;
  /** 确认框「确认拉取更新」 */
  confirm: () => Promise<void>;
  /** 直接拉取更新（冲突对话框的「先拉取更新」在框内已经二次确认过） */
  pullUpdate: (
    graph: GraphRecord,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => Promise<void>;
  /** 只看结果对话框关框 */
  dismissResult: () => void;
}

interface PullUpdateDeps {
  conn: GraphTeamConn;
  t: TFunction;
  queryClient: QueryClient;
  /** 某一行的镜像状态行（取它关联的中心条目） */
  statusOf: (graphId: number) => GraphTeamStatusRow | undefined;
  wrap: (task: () => Promise<void>) => Promise<void>;
  setResult: (result: GraphPullResultOnly | null) => void;
}

/** 成功那一句：新建 / 更新计数；没有要重绑的节点时明说 */
function pullUpdateDoneText(
  t: TFunction,
  pulled: GraphTeamPulled[],
  rebindCount: number,
): string {
  const created = pulled.filter((item) => item.created).length;
  const params = { created, updated: pulled.length - created };
  return rebindCount === 0
    ? t(`${TEAM_KEYS}.pullUpdate.doneNoRebind`, params)
    : t(`${TEAM_KEYS}.pullUpdate.done`, params);
}

/** 记下结果（只看结果对话框）：标题 + 关框后的焦点去向 */
function showRebindList(
  deps: PullUpdateDeps,
  result: GraphPullDone,
  returnFocusTo: ReturnFocusTarget | undefined,
): void {
  deps.setResult({
    result,
    title: deps.t(`${TEAM_KEYS}.pullUpdate.resultTitle`),
    returnFocusTo,
  });
}

/** 落地结局：toast；重绑清单非空再开只看结果对话框（A4：清单就是免责说明，必须看得见） */
function reportLanded(
  deps: PullUpdateDeps,
  landed: GraphPullDone,
  returnFocusTo: ReturnFocusTarget | undefined,
): void {
  toast.success(
    pullUpdateDoneText(deps.t, landed.pulled, landed.rebind.length),
  );
  if (landed.rebind.length > 0) {
    showRebindList(deps, landed, returnFocusTo);
  }
}

/** 结局的提示 / 记结果；回「有没有写过」（阻断什么都没写） */
function reportPullUpdate(
  deps: PullUpdateDeps,
  outcome: GraphTeamPullResult,
  returnFocusTo: ReturnFocusTarget | undefined,
): boolean {
  if ("blocked" in outcome) {
    toast.error(blockedText(deps.t, "pull", outcome.blocked));
    return false;
  }
  if ("detached" in outcome) {
    toast.warning(deps.t(`${TEAM_KEYS}.sync.detached`));
    return true;
  }
  reportLanded(deps, outcome, returnFocusTo);
  return true;
}

/** 一次拉取更新的目标：哪张图、它关联的中心条目、发往哪台无头端 */
interface PullTarget {
  graph: GraphRecord;
  centralId: string;
  connId: string;
}

/** 入口的前置：没有连接 / 这一行没有关联的中心条目 → null（各自已 toast） */
function targetOf(graph: GraphRecord, deps: PullUpdateDeps): PullTarget | null {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (connId === null) {
    return null;
  }
  const centralId = deps.statusOf(graph.id)?.centralId ?? null;
  if (centralId === null) {
    toast.error(deps.t(`${TEAM_KEYS}.pullUpdate.notMirror`));
    return null;
  }
  return { graph, centralId, connId };
}

/** 写过才失效（图列表 + 镜像状态） */
async function settleWrites(
  wrote: boolean,
  deps: PullUpdateDeps,
): Promise<void> {
  if (wrote) {
    await invalidateGraphTeamWrites(deps.queryClient);
  }
}

/** 一次拉取更新：Pull（带 mirrorGraphId）→ 结局处理 → 失效（写过才失效） */
async function runPullUpdate(
  target: PullTarget,
  deps: PullUpdateDeps,
  returnFocusTo: ReturnFocusTarget | undefined,
): Promise<void> {
  const { graph, centralId, connId } = target;
  let wrote = false;
  try {
    const request = GraphTeamLibraryApi.pull(centralId, connId, graph.id);
    wrote = reportPullUpdate(deps, await request, returnFocusTo);
  } catch (e) {
    // 落地（改行 / detach）在中途抛错之前可能已经发生：照样失效
    wrote = true;
    toast.error(failedText(deps.t, `${TEAM_KEYS}.pullUpdate.failed`, e));
  } finally {
    await settleWrites(wrote, deps);
  }
}

/** 拉取更新的入口：前置 → Pull（带 mirrorGraphId）→ 结局处理 */
async function pullUpdateGraph(
  graph: GraphRecord,
  options: { returnFocusTo?: ReturnFocusTarget },
  deps: PullUpdateDeps,
): Promise<void> {
  const target = targetOf(graph, deps);
  if (target !== null) {
    await deps.wrap(() => runPullUpdate(target, deps, options.returnFocusTo));
  }
}

/** 确认框「确认拉取更新」：按记下的那一行直接走 */
async function confirmPullUpdate(
  pending: GraphPullUpdateRequest | null,
  deps: PullUpdateDeps,
): Promise<void> {
  if (pending === null) {
    return;
  }
  await pullUpdateGraph(
    pending.graph,
    { returnFocusTo: pending.returnFocusTo },
    deps,
  );
}

type SetPending = (pending: GraphPullUpdateRequest | null) => void;

/** 确认框的两个入口：「拉取更新」记下那一行（行状态定确认句、关框后焦点还给谁）、取消 */
function useConfirmRequest(setPending: SetPending) {
  const request = useCallback(
    (
      graph: GraphRecord,
      state: GraphTeamLibraryState,
      options?: { returnFocusTo?: ReturnFocusTarget },
    ) => setPending({ graph, state, returnFocusTo: options?.returnFocusTo }),
    [setPending],
  );
  const cancel = useCallback(() => setPending(null), [setPending]);
  return { request, cancel };
}

/** 两个对话框的开合：确认框（记下哪一行）与只看结果对话框 */
function useDialogs() {
  const [pending, setPending] = useState<GraphPullUpdateRequest | null>(null);
  const [result, setResult] = useState<GraphPullResultOnly | null>(null);
  const { request, cancel } = useConfirmRequest(setPending);
  const dismissResult = useCallback(() => setResult(null), []);
  return { pending, request, cancel, result, setResult, dismissResult };
}

/** 确认框的「确认拉取更新」：按记下的那一行走 */
function useConfirmAction(
  pending: GraphPullUpdateRequest | null,
  deps: PullUpdateDeps,
) {
  const { conn, t, queryClient, statusOf, wrap } = deps;
  return useCallback(
    () => confirmPullUpdate(pending, deps),
    [pending, conn, t, queryClient, statusOf, wrap],
  );
}

/** 直接拉取更新（冲突对话框的「先拉取更新」在框内已经二次确认过） */
function usePullUpdateAction(deps: PullUpdateDeps) {
  const { conn, t, queryClient, statusOf, wrap } = deps;
  return useCallback(
    (graph: GraphRecord, options?: { returnFocusTo?: ReturnFocusTarget }) =>
      pullUpdateGraph(graph, options ?? {}, deps),
    [conn, t, queryClient, statusOf, wrap],
  );
}

/** 拉取更新的数据面：确认框与只看结果对话框的开合、在途标记、三个入口 */
export function useGraphTeamPullUpdate(
  conn: GraphTeamConn,
  statusOf: (graphId: number) => GraphTeamStatusRow | undefined,
): GraphTeamPullUpdate {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: pulling, wrap } = useInFlight();
  const { setResult, ...dialogs } = useDialogs();
  const deps = { conn, t, queryClient, statusOf, wrap, setResult };
  const confirm = useConfirmAction(dialogs.pending, deps);
  const pullUpdate = usePullUpdateAction(deps);
  return { ...dialogs, pulling, confirm, pullUpdate };
}
