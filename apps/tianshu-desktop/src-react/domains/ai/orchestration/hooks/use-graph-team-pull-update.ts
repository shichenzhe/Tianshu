// src-react/domains/ai/orchestration/hooks/use-graph-team-pull-update.ts
/**
 * 「拉取更新」的数据面（工作流团队共享 Task 8，设计 §6.5 / §7.4；裁定 P-52 / P-62）：
 * 中心 → 镜像，把本地行内容换成团队里的当前版本。两个入口共用一条路径：
 * - 行菜单「拉取更新」：先开确认框（components/graph-pull-update-confirm；两边都改时
 *   确认句带「本地未同步的改动会丢失」）→「确认拉取更新」；
 * - 冲突对话框「先拉取更新」：框内已经二次确认过，直接走 pullUpdate()。
 * - 前置：没有团队连接 / 旧服务端 → toast、不调通道；这一行的中心条目取镜像状态行。
 * - 请求：Pull 带 mirrorGraphId（这一行就是该中心条目的镜像）——根条目在中心已删时
 *   主进程据此清掉镜像列、回 { detached: true }（§7.4）。
 * - 覆盖闸（裁定 P-62）：两个入口的请求都不带 confirmOverwrite；闭包里有本机镜像带未同步
 *   改动时主进程回 { needOverwriteConfirm: { names } }、什么都不写——开同一个确认框点名这些
 *   本机工作流，确认后带 confirmOverwrite: true 重发（框内两句都只提了根图，闭包成员的改动
 *   要靠这一步点名）；取消 / Esc 不重发。
 * - 结局：{ pulled, rebind } → toast（新建 / 更新计数，清单为空时明说）；重绑清单非空再开
 *   只看结果对话框（拉取对话框的 resultOnly 模式——A4：清单就是免责说明，必须看得见）；
 *   detached → 「中心条目已删除，已转回本地工作流」；blocked → 按码提示带名字；
 *   抛错 → 「拉取更新失败：…」。
 * - 失效：写过才失效（成功 / detach / 抛错）图列表与镜像状态；阻断 / 闸命中什么都没写。
 *   收尾走 settleGraphTeamWrite（与发布 / 同步 / 拉取共用）。
 * - 在途：一次只许一个拉取更新请求（useInFlight）；在途的是哪一张图暴露给表格
 *   （pullingGraphId——那一行的「⋯」转圈，Task 8 a11y ⑤）。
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
  libraryRowState,
  pulledCounts,
  type GraphTeamLibraryState,
  type GraphTeamPullResult,
  type GraphTeamStatusRow,
} from "../api/graph-team-library.api";
import {
  blockedText,
  notifyDetached,
  teamConnIdOrToast,
  TEAM_KEYS,
} from "../lib/graph-team-messages";
import type { GraphTeamConn } from "./use-graph-team-conn";
import type { GraphPullDone } from "./use-graph-team-pull";
import { settleGraphTeamWrite } from "./use-graph-team-library";
import { useInFlight } from "./use-in-flight";

/** 确认框的一次请求：哪张图、行状态（两边都改时确认句带丢改动的警告）、主进程覆盖闸点名
 *  的本机镜像行（有它时确认句点名这些工作流、确认后带 confirmOverwrite 重发）、关框后
 *  焦点还给谁 */
export interface GraphPullUpdateRequest {
  graph: GraphRecord;
  state: GraphTeamLibraryState;
  names?: string[];
  returnFocusTo?: ReturnFocusTarget;
}

/** 只看结果对话框的数据（拉取对话框的 resultOnly 模式吃这个形状） */
export interface GraphPullResultOnly {
  result: GraphPullDone;
  title: string;
  returnFocusTo?: ReturnFocusTarget;
}

/** 一次拉取更新请求的附带项：关框后焦点还给谁；confirmOverwrite 只在覆盖确认之后给 */
interface PullUpdateOptions {
  returnFocusTo?: ReturnFocusTarget;
  confirmOverwrite?: boolean;
}

export interface GraphTeamPullUpdate {
  /** 非空 = 确认框开着（行菜单进来先确认；主进程覆盖闸命中时点名） */
  pending: GraphPullUpdateRequest | null;
  /** 非空 = 只看结果对话框开着（重绑清单非空才开） */
  result: GraphPullResultOnly | null;
  /** 有一个拉取更新请求在途 */
  pulling: boolean;
  /** 在途的是哪一张图（只有它的「⋯」转圈）；没有在途 null */
  pullingGraphId: number | null;
  /** 行菜单「拉取更新」：开确认框 */
  request: (
    graph: GraphRecord,
    state: GraphTeamLibraryState,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => void;
  /** 确认框「取消」 */
  cancel: () => void;
  /** 确认框「确认拉取更新」：按记下的那一行发请求（覆盖闸点名过的带 confirmOverwrite） */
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
  setPending: (pending: GraphPullUpdateRequest | null) => void;
  setPullingGraphId: (graphId: number | null) => void;
}

/** 成功那一句：新建 / 更新计数；没有要重绑的节点时明说 */
function pullUpdateDoneText(t: TFunction, landed: GraphPullDone): string {
  const params = pulledCounts(landed.pulled);
  return landed.rebind.length === 0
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
  toast.success(pullUpdateDoneText(deps.t, landed));
  if (landed.rebind.length > 0) {
    showRebindList(deps, landed, returnFocusTo);
  }
}

/** 结局的提示 / 记结果；回「有没有写过」（阻断 / 覆盖闸命中什么都没写）。覆盖闸点名了
 *  交给 onOverwriteConfirm（调用方开确认框点名） */
function reportPullUpdate(
  deps: PullUpdateDeps,
  outcome: GraphTeamPullResult,
  returnFocusTo: ReturnFocusTarget | undefined,
  onOverwriteConfirm: (names: string[]) => void,
): boolean {
  if ("blocked" in outcome) {
    toast.error(blockedText(deps.t, "pull", outcome.blocked));
    return false;
  }
  if ("detached" in outcome) {
    notifyDetached(deps.t);
    return true;
  }
  if ("needOverwriteConfirm" in outcome) {
    onOverwriteConfirm(outcome.needOverwriteConfirm.names);
    return false;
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

/** 发请求并做结局处理（收尾：写过才失效）。回主进程覆盖闸点名了的本机镜像行（没点名
 *  = null，裁定 P-62） */
async function runPullUpdate(
  target: PullTarget,
  deps: PullUpdateDeps,
  options: PullUpdateOptions,
): Promise<string[] | null> {
  let askedNames: string[] | null = null;
  await settleGraphTeamWrite(
    deps,
    `${TEAM_KEYS}.pullUpdate.failed`,
    async () => {
      const outcome = await GraphTeamLibraryApi.pull(
        target.centralId,
        target.connId,
        target.graph.id,
        options.confirmOverwrite,
      );
      return reportPullUpdate(deps, outcome, options.returnFocusTo, (names) => {
        askedNames = names;
      });
    },
  );
  return askedNames;
}

/** 两个入口的公共尾部：前置 → Pull（带 mirrorGraphId）→ 结局处理；覆盖闸点名了 → 开确认框
 *  点名（关框后焦点沿用这一次给的） */
async function pullUpdateGraph(
  graph: GraphRecord,
  options: PullUpdateOptions,
  deps: PullUpdateDeps,
): Promise<void> {
  const target = targetOf(graph, deps);
  if (target === null) {
    return;
  }
  deps.setPullingGraphId(graph.id);
  let askedNames: string[] | null = null;
  try {
    await deps.wrap(async () => {
      askedNames = await runPullUpdate(target, deps, options);
    });
  } finally {
    deps.setPullingGraphId(null);
  }
  if (askedNames !== null) {
    deps.setPending({
      graph,
      state: libraryRowState(deps.statusOf(graph.id)),
      names: askedNames,
      returnFocusTo: options.returnFocusTo,
    });
  }
}

/** 确认框「确认拉取更新」：按记下的那一行走——主进程点名过的（names 在）带 confirmOverwrite */
async function confirmPullUpdate(
  pending: GraphPullUpdateRequest | null,
  deps: PullUpdateDeps,
): Promise<void> {
  if (pending === null) {
    return;
  }
  await pullUpdateGraph(
    pending.graph,
    {
      returnFocusTo: pending.returnFocusTo,
      confirmOverwrite: pending.names !== undefined,
    },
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

/** 三个状态：确认框（记下哪一行 / 点名了哪些）、只看结果对话框、在途的是哪张图 */
function useDialogs() {
  const [pending, setPending] = useState<GraphPullUpdateRequest | null>(null);
  const [result, setResult] = useState<GraphPullResultOnly | null>(null);
  const [pullingGraphId, setPullingGraphId] = useState<number | null>(null);
  const { request, cancel } = useConfirmRequest(setPending);
  const dismissResult = useCallback(() => setResult(null), []);
  return {
    pending,
    request,
    cancel,
    result,
    setResult,
    dismissResult,
    pullingGraphId,
    setPullingGraphId,
    setPending,
  };
}

/** 确认框的「确认拉取更新」：按记下的那一行走 */
function useConfirmAction(
  pending: GraphPullUpdateRequest | null,
  deps: PullUpdateDeps,
) {
  const {
    conn,
    t,
    queryClient,
    statusOf,
    wrap,
    setResult,
    setPending,
    setPullingGraphId,
  } = deps;
  return useCallback(
    () => confirmPullUpdate(pending, deps),
    [
      pending,
      conn,
      t,
      queryClient,
      statusOf,
      wrap,
      setResult,
      setPending,
      setPullingGraphId,
    ],
  );
}

/** 直接拉取更新（冲突对话框的「先拉取更新」在框内已经二次确认过） */
function usePullUpdateAction(deps: PullUpdateDeps) {
  const {
    conn,
    t,
    queryClient,
    statusOf,
    wrap,
    setResult,
    setPending,
    setPullingGraphId,
  } = deps;
  return useCallback(
    (graph: GraphRecord, options?: { returnFocusTo?: ReturnFocusTarget }) =>
      pullUpdateGraph(graph, options ?? {}, deps),
    [
      conn,
      t,
      queryClient,
      statusOf,
      wrap,
      setResult,
      setPending,
      setPullingGraphId,
    ],
  );
}

/** 拉取更新的数据面：确认框与只看结果对话框的开合、在途标记（含哪一行）、三个入口 */
export function useGraphTeamPullUpdate(
  conn: GraphTeamConn,
  statusOf: (graphId: number) => GraphTeamStatusRow | undefined,
): GraphTeamPullUpdate {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: pulling, wrap } = useInFlight();
  const {
    setResult,
    setPending,
    setPullingGraphId,
    pullingGraphId,
    ...dialogs
  } = useDialogs();
  const deps: PullUpdateDeps = {
    conn,
    t,
    queryClient,
    statusOf,
    wrap,
    setResult,
    setPending,
    setPullingGraphId,
  };
  const confirm = useConfirmAction(dialogs.pending, deps);
  const pullUpdate = usePullUpdateAction(deps);
  return { ...dialogs, pulling, pullingGraphId, confirm, pullUpdate };
}
