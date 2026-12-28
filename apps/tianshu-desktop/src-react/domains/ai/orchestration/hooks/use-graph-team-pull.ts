// src-react/domains/ai/orchestration/hooks/use-graph-team-pull.ts
/**
 * 「从团队拉取」对话框的数据面（工作流团队共享批 Task 7，设计 §6.4 / §6.7；裁定 P-17）：
 * - useGraphTeamPull：拉取一个中心条目（编排口带引用闭包落地）。结局：{ pulled, rebind }
 *   → 记下结果由对话框呈现（摘要 + 重绑清单）；blocked → 按码提示带名字；抛错 →
 *   「拉取失败：…」。除 blocked 外都失效图列表与镜像状态（落地在中途抛错前可能
 *   已经写了行）。
 * - useCentralDelete：删除中心条目（直通 server:graphLibraryDelete）。确认框的开合在
 *   这里；回执：成功 → 提示 + 中心列表重取；403 → 越权句；404 → 已不在；409
 *   GRAPH_LIB_IN_USE → 从已加载的中心列表按 refsJson 推导引用方名字（裁定 P-27：
 *   server 的信封不带明细）；其余 → 「删除失败：…」。
 * - usePullOverwriteConfirm（裁定 P-58）：某条中心条目的「拉取」先判本机有没有它的镜像、
 *   本地有没有未同步改动（api 的 mirrorStateOfEntry + needsPullConfirm，按列表页传进来的
 *   镜像状态行表）——有就记下来开确认框（关框后焦点还给那一行的「拉取」按钮），没有
 *   就直接拉（没有本地改动可丢，Task 7 的行为原样）。确认 = 关框后走同一条
 *   useGraphTeamPull.pull（请求不带 mirrorGraphId；结果仍由对话框自己的摘要 + 重绑清单
 *   呈现）；取消只关框、不调通道。
 */
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { TFunction } from "i18next";
import type { GraphLibraryEntry } from "@tianshu/protocol";
import type { ReturnFocusTarget } from "@/domains/ai/uitest/hooks/use-return-focus";
import GraphLibraryApi, {
  GraphLibraryRequestError,
  GraphTeamLibraryApi,
  graphTeamCentralListKey,
  mirrorStateOfEntry,
  needsPullConfirm,
  referrerNamesOf,
  type GraphTeamLibraryState,
  type GraphTeamPulled,
  type GraphTeamPullResult,
  type GraphTeamRebindHit,
  type GraphTeamStatusResult,
} from "../api/graph-team-library.api";
import {
  blockedText,
  failedText,
  joinNames,
  teamConnIdOrToast,
  TEAM_KEYS,
} from "../lib/graph-team-messages";
import type { GraphTeamConn } from "./use-graph-team-conn";
import { invalidateGraphTeamWrites } from "./use-graph-team-library";
import { useInFlight } from "./use-in-flight";

// ─── 拉取 ───

/** 一次拉取的结果：落地的行 + 重绑清单 */
export interface GraphPullDone {
  pulled: GraphTeamPulled[];
  rebind: GraphTeamRebindHit[];
}

export interface GraphTeamPull {
  /** 最近一次拉取的结果（对话框按开合条件挂载，关框即随组件卸掉） */
  result: GraphPullDone | null;
  /** 有一个拉取在途（所有「拉取」按钮禁用——守卫是全局的） */
  pulling: boolean;
  /** 在途的是哪一条（只有它的按钮转圈） */
  pullingId: string | null;
  pull: (centralId: string) => Promise<void>;
}

interface ActionContext {
  t: TFunction;
  queryClient: QueryClient;
}

/** 拉取结局的提示 / 记结果；回「有没有写过」（阻断什么都没写） */
function reportPullOutcome(
  ctx: ActionContext,
  outcome: GraphTeamPullResult,
  onDone: (result: GraphPullDone) => void,
): boolean {
  if ("blocked" in outcome) {
    toast.error(blockedText(ctx.t, "pull", outcome.blocked));
    return false;
  }
  if ("detached" in outcome) {
    // 只有带了 mirrorGraphId 的拉取更新才会 detach（hooks/use-graph-team-pull-update）；
    // 这里的「拉取」不带它，正常拿不到这个结局——拿到了按同一句提示、照样失效
    toast.warning(ctx.t(`${TEAM_KEYS}.sync.detached`));
    return true;
  }
  onDone({ pulled: outcome.pulled, rebind: outcome.rebind });
  return true;
}

/** 发请求并处理结局；回「有没有写过」（落地在中途抛错之前可能已经发生：抛错照样算写过） */
async function pullAndReport(
  centralId: string,
  connId: string,
  ctx: ActionContext,
  hooks: PullHooks,
): Promise<boolean> {
  try {
    const outcome = await GraphTeamLibraryApi.pull(centralId, connId);
    return reportPullOutcome(ctx, outcome, hooks.setResult);
  } catch (e) {
    toast.error(failedText(ctx.t, `${TEAM_KEYS}.pull.pullFailed`, e));
    return true;
  }
}

/** 一次拉取：在途期间记下是哪一条（只让它转圈），最后失效（写过才失效） */
async function runPull(
  centralId: string,
  connId: string,
  ctx: ActionContext,
  hooks: PullHooks,
): Promise<void> {
  hooks.setPullingId(centralId);
  let wrote = false;
  try {
    wrote = await pullAndReport(centralId, connId, ctx, hooks);
  } finally {
    hooks.setPullingId(null);
    if (wrote) {
      await invalidateGraphTeamWrites(ctx.queryClient);
    }
  }
}

/** 拉取的数据面自己的两个 setState */
interface PullHooks {
  setResult: (result: GraphPullDone) => void;
  setPullingId: (centralId: string | null) => void;
}

/** 入口的依赖 */
interface PullDeps extends ActionContext {
  conn: GraphTeamConn;
  wrap: (task: () => Promise<void>) => Promise<void>;
  hooks: PullHooks;
}

/** 入口：前置 → 包在在途守卫里跑（被守卫挡下的那次不会把别的行标成在途） */
async function pullEntry(centralId: string, deps: PullDeps): Promise<void> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (connId === null) {
    return;
  }
  await deps.wrap(() => runPull(centralId, connId, deps, deps.hooks));
}

/** 拉取的数据面：结果、在途标记（全局 + 是哪一条）、入口 */
export function useGraphTeamPull(conn: GraphTeamConn): GraphTeamPull {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: pulling, wrap } = useInFlight();
  const [result, setResult] = useState<GraphPullDone | null>(null);
  const [pullingId, setPullingId] = useState<string | null>(null);
  const hooks: PullHooks = { setResult, setPullingId };
  const deps: PullDeps = { conn, t, queryClient, wrap, hooks };
  const pull = useCallback(
    (centralId: string) => pullEntry(centralId, deps),
    [conn, t, queryClient, wrap],
  );
  return { result, pulling, pullingId, pull };
}

// ─── 删除中心条目 ───

/** 确认框的一次请求：删哪条、关框后焦点还给谁（那一行的「删除」按钮） */
export interface CentralDeleteRequest {
  entry: GraphLibraryEntry;
  returnFocusTo?: ReturnFocusTarget;
}

type SetPending = (pending: CentralDeleteRequest | null) => void;

export interface GraphCentralDelete {
  /** 非空 = 确认框开着 */
  pending: CentralDeleteRequest | null;
  deleting: boolean;
  request: (
    entry: GraphLibraryEntry,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => void;
  cancel: () => void;
  confirm: () => Promise<void>;
}

/** 被引用拒删：从列表推导引用方；推不出名字（列表还没到 / 已过期）退回带码的失败句 */
function inUseText(
  t: TFunction,
  entries: readonly GraphLibraryEntry[] | undefined,
  centralId: string,
): string {
  const names = referrerNamesOf(entries ?? [], centralId);
  return names.length > 0
    ? t(`${TEAM_KEYS}.pull.deleteInUse`, { names: joinNames(t, names) })
    : t(`${TEAM_KEYS}.pull.deleteFailed`, { message: "GRAPH_LIB_IN_USE" });
}

/** 删除失败的回执：三个机器可判的状态各有专用句 */
function deleteFailureText(
  t: TFunction,
  e: unknown,
  entry: GraphLibraryEntry,
  entries: readonly GraphLibraryEntry[] | undefined,
): string {
  if (e instanceof GraphLibraryRequestError) {
    if (e.status === 403) {
      return t(`${TEAM_KEYS}.pull.deleteForbidden`);
    }
    if (e.status === 404) {
      return t(`${TEAM_KEYS}.pull.deleteGone`);
    }
    if (e.status === 409 && e.code === "GRAPH_LIB_IN_USE") {
      return inUseText(t, entries, entry.id);
    }
  }
  return failedText(t, `${TEAM_KEYS}.pull.deleteFailed`, e);
}

async function runDelete(
  entry: GraphLibraryEntry,
  connId: string,
  entries: readonly GraphLibraryEntry[] | undefined,
  ctx: ActionContext,
): Promise<void> {
  try {
    await GraphLibraryApi.delete(entry.id, connId);
  } catch (e) {
    toast.error(deleteFailureText(ctx.t, e, entry, entries));
    return;
  }
  toast.success(ctx.t(`${TEAM_KEYS}.pull.deleted`, { name: entry.name }));
  await ctx.queryClient.invalidateQueries({
    queryKey: graphTeamCentralListKey(connId),
  });
}

/** 删除的依赖：目标连接、文案、缓存、在途包装、确认框的开合 */
interface DeleteDeps extends ActionContext {
  conn: GraphTeamConn;
  entries: readonly GraphLibraryEntry[] | undefined;
  wrap: (task: () => Promise<void>) => Promise<void>;
  setPending: (pending: CentralDeleteRequest | null) => void;
}

/** 确认框的「删除」：前置 → 直通 delete → 回执 → 关框 */
async function confirmDelete(
  pending: CentralDeleteRequest | null,
  deps: DeleteDeps,
): Promise<void> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (pending === null || connId === null) {
    return;
  }
  await deps.wrap(() => runDelete(pending.entry, connId, deps.entries, deps));
  deps.setPending(null);
}

/** 确认框的两个入口：记下要删的条目（关框后焦点还给谁）、取消 */
function useDeleteRequest(setPending: SetPending) {
  const request = useCallback(
    (
      entry: GraphLibraryEntry,
      options?: { returnFocusTo?: ReturnFocusTarget },
    ) => setPending({ entry, returnFocusTo: options?.returnFocusTo }),
    [setPending],
  );
  const cancel = useCallback(() => setPending(null), [setPending]);
  return { request, cancel };
}

/** 删除的数据面：确认框开合、在途标记、入口与确认 */
export function useCentralDelete(
  conn: GraphTeamConn,
  entries: readonly GraphLibraryEntry[] | undefined,
): GraphCentralDelete {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: deleting, wrap } = useInFlight();
  const [pending, setPending] = useState<CentralDeleteRequest | null>(null);
  const { request, cancel } = useDeleteRequest(setPending);
  const deps: DeleteDeps = { conn, entries, t, queryClient, wrap, setPending };
  const confirm = useCallback(
    () => confirmDelete(pending, deps),
    [pending, conn, t, queryClient, entries, wrap],
  );
  return { pending, deleting, request, cancel, confirm };
}

// ─── 拉取前的覆盖确认（裁定 P-58） ───

/** 覆盖确认框的一次请求：哪条中心条目、它在本机的镜像状态（定确认句）、关框后焦点
 *  还给谁（那一行的「拉取」按钮） */
export interface PullOverwriteRequest {
  entry: GraphLibraryEntry;
  state: GraphTeamLibraryState;
  returnFocusTo?: ReturnFocusTarget;
}

export interface PullOverwriteConfirm {
  /** 非空 = 确认框开着 */
  pending: PullOverwriteRequest | null;
  /** 某条中心条目点了「拉取」：本机已有镜像且本地有未同步改动 → 记下来开确认框；
   *  否则（未镜像 / 已同步 / 只有中心更新）直接拉——没有本地改动可丢 */
  pullOrConfirm: (
    entry: GraphLibraryEntry,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => void;
  /** 确认框「取消」/ Esc / 点遮罩：只关框、不调通道 */
  cancel: () => void;
  /** 确认框「确认拉取更新」：关框后按记下的那条走原来的拉取 */
  confirm: () => void;
}

/** 这条中心条目拉取前要不要确认：本机已有它的镜像且本地有未同步改动 → 回它的镜像状态
 *  （确认框定确认句用）；否则 null（直接拉） */
function overwriteStateOf(
  mirrorStatus: GraphTeamStatusResult | undefined,
  entry: GraphLibraryEntry,
): GraphTeamLibraryState | null {
  const state = mirrorStateOfEntry(mirrorStatus, entry);
  return state !== null && needsPullConfirm(state) ? state : null;
}

/** 覆盖确认框的数据面：开合 + 「拉取」的前置判定 + 确认（组件只渲染） */
export function usePullOverwriteConfirm(
  mirrorStatus: GraphTeamStatusResult | undefined,
  pull: GraphTeamPull["pull"],
): PullOverwriteConfirm {
  const [pending, setPending] = useState<PullOverwriteRequest | null>(null);
  const cancel = useCallback(() => setPending(null), []);
  const pullOrConfirm = useCallback(
    (
      entry: GraphLibraryEntry,
      options?: { returnFocusTo?: ReturnFocusTarget },
    ) => {
      const state = overwriteStateOf(mirrorStatus, entry);
      if (state === null) {
        void pull(entry.id);
        return;
      }
      setPending({ entry, state, returnFocusTo: options?.returnFocusTo });
    },
    [mirrorStatus, pull],
  );
  const confirm = useCallback(() => {
    if (pending === null) {
      return;
    }
    setPending(null);
    void pull(pending.entry.id);
  }, [pending, pull]);
  return { pending, pullOrConfirm, cancel, confirm };
}
