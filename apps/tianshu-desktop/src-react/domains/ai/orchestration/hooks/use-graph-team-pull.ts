// src-react/domains/ai/orchestration/hooks/use-graph-team-pull.ts
/**
 * 「从团队拉取」对话框的数据面（工作流团队共享批 Task 7，设计 §6.4 / §6.7；裁定 P-17）：
 * - useGraphTeamPull：拉取一个中心条目（编排口带引用闭包落地）。结局：{ pulled, rebind }
 *   → 记下结果由对话框呈现（摘要 + 重绑清单）；needOverwriteConfirm → 什么都没写，交给
 *   usePullOverwriteConfirm 开确认框（裁定 P-62）；blocked → 按码提示带名字；抛错 →
 *   「拉取失败：…」。除 blocked / 闸命中外都失效图列表与镜像状态（落地在中途抛错前可能
 *   已经写了行）。收尾走 settleGraphTeamWrite（与发布 / 同步 / 拉取更新共用）。
 * - useCentralDelete：删除中心条目（直通 server:graphLibraryDelete）。确认框的开合在
 *   这里；回执：成功 → 提示 + 中心列表重取；403 → 越权句；404 → 已不在；409
 *   GRAPH_LIB_IN_USE → 从已加载的中心列表按 refsJson 推导引用方名字（裁定 P-27：
 *   server 的信封不带明细）；其余 → 「删除失败：…」。关框后的焦点去向由 resolveCloseFocus
 *   决定（终审修复波 C10）：删成功了那一行已经不在——相邻条目的「删除」，列表空了 →
 *   对话框的第一个控件。
 * - usePullOverwriteConfirm（裁定 P-58 / P-62 / P-66）：某条中心条目的「拉取」先判本机有没有它的
 *   镜像、本地有没有未同步改动（api 的 mirrorStateOfEntry + needsPullConfirm，按列表页
 *   传进来的镜像状态行表）——有就记下来开确认框（快路径：不先发注定被拦的请求；关框后
 *   焦点还给那一行的「拉取」按钮），没有就直接拉。确认之后与直接拉一样都不带 confirmOverwrite
 *   （裁定 P-66：带了会把闭包成员的改动不点名地覆盖掉）；通道回 needOverwriteConfirm 时三
 *   个入口共用 lib/graph-team-overwrite 的规则——已确认过根图的把根图从名单里去掉，还有别的
 *   本机工作流才开点名确认框，只剩根图就直接带 confirmOverwrite: true 重发一次。
 *   点名确认框「确认」= 关框后带 confirmOverwrite: true 重发（请求不带 mirrorGraphId；结果
 *   仍由对话框自己的摘要 + 重绑清单呈现）；取消 / Esc 只关框、不调通道（Radix AlertDialog
 *   点遮罩是空操作）。
 * - 确认后的焦点回落（C8）：确认框关框那一刻「拉取」按钮在途禁用、focus() 无效，焦点落到
 *   body——等在途结束，焦点还在 body 上（用户没挪走）才聚焦记下的那一行「拉取」。自动重发
 *   那一次也重新记下目标（第一次在途结束时会先落一次焦点、随即又被禁用）。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { TFunction } from "i18next";
import type { GraphLibraryEntry } from "@tianshu/protocol";
import {
  focusTargetOf,
  type ReturnFocusTarget,
} from "@/domains/ai/uitest/hooks/use-return-focus";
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
  notifyDetached,
  teamConnIdOrToast,
  TEAM_KEYS,
} from "../lib/graph-team-messages";
import type { GraphTeamConn } from "./use-graph-team-conn";
import { settleGraphTeamWrite } from "./use-graph-team-library";
import {
  askedOverwriteNames,
  settleOverwriteGate,
} from "../lib/graph-team-overwrite";
import { useInFlight } from "./use-in-flight";

// ─── 拉取 ───

/** 一次拉取的结果：落地的行 + 重绑清单 */
export interface GraphPullDone {
  pulled: GraphTeamPulled[];
  rebind: GraphTeamRebindHit[];
}

/** 拉取请求的附带项：confirmOverwrite 只在覆盖确认之后给（裁定 P-62） */
export interface PullOptions {
  confirmOverwrite?: boolean;
}

export interface GraphTeamPull {
  /** 最近一次拉取的结果（对话框按开合条件挂载，关框即随组件卸掉） */
  result: GraphPullDone | null;
  /** 有一个拉取在途（所有「拉取」按钮禁用——守卫是全局的） */
  pulling: boolean;
  /** 在途的是哪一条（只有它的按钮转圈） */
  pullingId: string | null;
  /** 拉取一个中心条目。回通道的结局（被在途守卫挡下 / 没连接 / 抛错 → null）——覆盖闸
   *  点名的结局由 usePullOverwriteConfirm 据此开确认框 */
  pull: (
    centralId: string,
    options?: PullOptions,
  ) => Promise<GraphTeamPullResult | null>;
}

interface ActionContext {
  t: TFunction;
  queryClient: QueryClient;
}

/** 拉取结局的提示 / 记结果；回「有没有写过」（阻断 / 覆盖闸命中什么都没写） */
function reportPullOutcome(
  ctx: ActionContext,
  outcome: GraphTeamPullResult,
  onDone: (result: GraphPullDone) => void,
): boolean {
  if ("blocked" in outcome) {
    toast.error(blockedText(ctx.t, "pull", outcome.blocked));
    return false;
  }
  if ("needOverwriteConfirm" in outcome) {
    // 什么都不写：确认框由 usePullOverwriteConfirm 按回出去的结局开
    return false;
  }
  if ("detached" in outcome) {
    // 只有带了 mirrorGraphId 的拉取更新才会 detach（hooks/use-graph-team-pull-update）；
    // 这里的「拉取」不带它，正常拿不到这个结局——拿到了按同一句提示、照样失效
    notifyDetached(ctx.t);
    return true;
  }
  onDone({ pulled: outcome.pulled, rebind: outcome.rebind });
  return true;
}

/** 一次拉取：在途期间记下是哪一条（只让它转圈），最后失效（写过才失效）。回通道的结局 */
async function runPull(
  centralId: string,
  connId: string,
  confirmOverwrite: boolean,
  ctx: ActionContext,
  hooks: PullHooks,
): Promise<GraphTeamPullResult | null> {
  hooks.setPullingId(centralId);
  let outcome: GraphTeamPullResult | null = null;
  try {
    await settleGraphTeamWrite(
      ctx,
      `${TEAM_KEYS}.pull.pullFailed`,
      async () => {
        outcome = await GraphTeamLibraryApi.pull(
          centralId,
          connId,
          undefined,
          confirmOverwrite,
        );
        return reportPullOutcome(ctx, outcome, hooks.setResult);
      },
    );
  } finally {
    hooks.setPullingId(null);
  }
  return outcome;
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
async function pullEntry(
  centralId: string,
  options: PullOptions | undefined,
  deps: PullDeps,
): Promise<GraphTeamPullResult | null> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (connId === null) {
    return null;
  }
  let outcome: GraphTeamPullResult | null = null;
  await deps.wrap(async () => {
    outcome = await runPull(
      centralId,
      connId,
      options?.confirmOverwrite === true,
      deps,
      deps.hooks,
    );
  });
  return outcome;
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
    (centralId: string, options?: PullOptions) =>
      pullEntry(centralId, options, deps),
    [conn, t, queryClient, wrap],
  );
  return { result, pulling, pullingId, pull };
}

// ─── 删除中心条目 ───

/** 确认框的一次请求：删哪条、关框后焦点还给谁（那一行的「删除」按钮）、中心列表里与它
 *  相邻的那一条（删成功后焦点落给它的「删除」） */
export interface CentralDeleteRequest {
  entry: GraphLibraryEntry;
  returnFocusTo?: ReturnFocusTarget;
  /** 相邻条目：排在它后面的那一条，它是最后一条就前一条；只有它一条 undefined */
  neighbourId?: string;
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
  /** 确认框关框后焦点落给谁（对话框交给 use-return-focus）：取消 / 删除失败 → 那一行的
   *  「删除」（没给就按打开那一刻聚焦的元素）；删成功了那一行已经不在——相邻条目的「删除」，
   *  列表空了 → 对话框里的第一个控件（都没有 = null，不还） */
  resolveCloseFocus: (
    container: HTMLElement | null,
  ) => ReturnFocusTarget | undefined;
}

/** 相邻条目的 id：后面的那一条，它是最后一条就前一条 */
function neighbourIdOf(
  entries: readonly GraphLibraryEntry[] | undefined,
  centralId: string,
): string | undefined {
  if (entries === undefined) {
    return undefined;
  }
  const index = entries.findIndex((item) => item.id === centralId);
  return entries[index + 1]?.id ?? entries[index - 1]?.id;
}

/** 相邻条目那一行的「删除」按钮（行上有 data-central-delete） */
function deleteButtonOf(
  container: HTMLElement | null,
  centralId: string | undefined,
): HTMLElement | null {
  return centralId === undefined
    ? null
    : (container?.querySelector<HTMLElement>(
        `[data-central-delete="${centralId}"]`,
      ) ?? null);
}

/** 容器里第一个可聚焦的控件（对话框里只剩空态时就是右上角的关闭） */
function firstControlOf(container: HTMLElement | null): HTMLElement | null {
  return (
    container?.querySelector<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) ?? null
  );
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

/** 一次删除：直通 delete → 回执 → 成功才重取中心列表。回「删没删掉」（404 不算——那行还在
 *  列表里直到下次重取；焦点照常还给它） */
async function runDelete(
  entry: GraphLibraryEntry,
  connId: string,
  entries: readonly GraphLibraryEntry[] | undefined,
  ctx: ActionContext,
): Promise<boolean> {
  try {
    await GraphLibraryApi.delete(entry.id, connId);
  } catch (e) {
    toast.error(deleteFailureText(ctx.t, e, entry, entries));
    return false;
  }
  toast.success(ctx.t(`${TEAM_KEYS}.pull.deleted`, { name: entry.name }));
  await ctx.queryClient.invalidateQueries({
    queryKey: graphTeamCentralListKey(connId),
  });
  return true;
}

/** 删除的依赖：目标连接、文案、缓存、在途包装、确认框的开合 */
interface DeleteDeps extends ActionContext {
  conn: GraphTeamConn;
  entries: readonly GraphLibraryEntry[] | undefined;
  wrap: (task: () => Promise<void>) => Promise<void>;
  setPending: (pending: CentralDeleteRequest | null) => void;
  /** 最近一次记下的请求（关框那一拍 state 已清空，焦点去向要从这里读） */
  requestRef: RefObject<CentralDeleteRequest | null>;
  /** 最近一次真的删掉的条目（null = 上一次没删掉） */
  deletedRef: RefObject<string | null>;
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
  deps.deletedRef.current = null;
  await deps.wrap(async () => {
    const ok = await runDelete(pending.entry, connId, deps.entries, deps);
    deps.deletedRef.current = ok ? pending.entry.id : null;
  });
  deps.setPending(null);
}

/** 确认框的两个入口：记下要删的条目（关框后焦点还给谁、相邻条目是谁）、取消 */
function useDeleteRequest(setPending: SetPending, deps: DeleteDeps) {
  const request = useCallback(
    (
      entry: GraphLibraryEntry,
      options?: { returnFocusTo?: ReturnFocusTarget },
    ) => {
      deps.deletedRef.current = null;
      const next: CentralDeleteRequest = {
        entry,
        returnFocusTo: options?.returnFocusTo,
        neighbourId: neighbourIdOf(deps.entries, entry.id),
      };
      deps.requestRef.current = next;
      setPending(next);
    },
    [deps.entries, deps.deletedRef, deps.requestRef, setPending],
  );
  const cancel = useCallback(() => setPending(null), [setPending]);
  return { request, cancel };
}

/** 删除的数据面：确认框开合、在途标记、入口与确认、关框后的焦点去向 */
export function useCentralDelete(
  conn: GraphTeamConn,
  entries: readonly GraphLibraryEntry[] | undefined,
): GraphCentralDelete {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: deleting, wrap } = useInFlight();
  const [pending, setPending] = useState<CentralDeleteRequest | null>(null);
  const requestRef = useRef<CentralDeleteRequest | null>(null);
  const deletedRef = useRef<string | null>(null);
  const deps: DeleteDeps = {
    conn,
    entries,
    t,
    queryClient,
    wrap,
    setPending,
    requestRef,
    deletedRef,
  };
  const { request, cancel } = useDeleteRequest(setPending, deps);
  const confirm = useCallback(
    () => confirmDelete(pending, deps),
    [pending, conn, t, queryClient, entries, wrap],
  );
  const resolveCloseFocus = useCallback(
    (container: HTMLElement | null): ReturnFocusTarget | undefined => {
      const last = requestRef.current;
      if (last === null || last.entry.id !== deletedRef.current) {
        return last?.returnFocusTo;
      }
      // 删成功了：那一行已经不在——相邻条目的「删除」；列表空了 → 对话框的第一个控件
      return (
        deleteButtonOf(container, last.neighbourId) ?? firstControlOf(container)
      );
    },
    [],
  );
  return { pending, deleting, request, cancel, confirm, resolveCloseFocus };
}

// ─── 拉取前的覆盖确认（裁定 P-58 / P-62） ───

/** 覆盖确认框的一次请求：哪条中心条目、它在本机的镜像状态（定确认句）、主进程覆盖闸点名
 *  的本机镜像行（有它时确认句点名）、关框后焦点还给谁（那一行的「拉取」按钮） */
export interface PullOverwriteRequest {
  entry: GraphLibraryEntry;
  state: GraphTeamLibraryState;
  names?: string[];
  returnFocusTo?: ReturnFocusTarget;
}

export interface PullOverwriteConfirm {
  /** 非空 = 确认框开着 */
  pending: PullOverwriteRequest | null;
  /** 某条中心条目点了「拉取」：本机已有镜像且本地有未同步改动 → 记下来开确认框（快路径，
   *  不先发请求）；否则（未镜像 / 已同步 / 只有中心更新）直接拉——没有本地改动可丢。
   *  直接拉的那次若被主进程的覆盖闸拦下（闭包里别的本机镜像有未同步改动）→ 同样开确认框 */
  pullOrConfirm: (
    entry: GraphLibraryEntry,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => void;
  /** 确认框「取消」/ Esc（点遮罩是空操作）：只关框、不调通道 */
  cancel: () => void;
  /** 确认框「确认拉取更新」：关框后按记下的那条走原来的拉取——点名确认框（names 在）带
   *  confirmOverwrite: true；P-58 的确认不带标记发，闸点名后按裁定 P-66 处置 */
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

/** 确认后的焦点回落（C8）：记下关框后该聚焦的目标；在途从有到无那一刻，焦点还在「没人
 *  要它」的位置——body，或 Radix 发现焦点掉到 body 后自己聚焦的对话框容器——才聚焦它。
 *  确认框关框那一刻「拉取」按钮在途禁用、focus() 无效，焦点就是这么掉的；用户若把焦点
 *  挪到了别的控件上（activeElement 是别的东西）就不动 */
function useFocusAfterPull(
  pulling: boolean,
  dialogContainer: RefObject<HTMLElement | null>,
): (target: ReturnFocusTarget | undefined) => void {
  const armedRef = useRef<ReturnFocusTarget | undefined>(undefined);
  const wasPullingRef = useRef(false);
  useEffect(() => {
    const ended = wasPullingRef.current && !pulling;
    wasPullingRef.current = pulling;
    const target = armedRef.current;
    if (!ended || target === undefined) {
      return;
    }
    armedRef.current = undefined;
    const active = document.activeElement;
    if (active === document.body || active === dialogContainer.current) {
      focusTargetOf(target)?.focus();
    }
  }, [pulling, dialogContainer]);
  return useCallback((target: ReturnFocusTarget | undefined) => {
    armedRef.current = target;
  }, []);
}

/** 覆盖确认框的数据面：开合 + 「拉取」的前置判定 + 确认（组件只渲染）。dialogContainer 是
 *  拉取对话框的内容元素：确认后的焦点回落要把「焦点在它上面」也算作没人在用；
 *  mirrorNameOf 给某条中心条目在本机的镜像行名字（闸点名后去重用，裁定 P-66） */
export function usePullOverwriteConfirm(
  mirrorStatus: GraphTeamStatusResult | undefined,
  pull: GraphTeamPull["pull"],
  pulling: boolean,
  dialogContainer: RefObject<HTMLElement | null>,
  mirrorNameOf: (centralId: string) => string | undefined,
): PullOverwriteConfirm {
  const [pending, setPending] = useState<PullOverwriteRequest | null>(null);
  const armFocus = useFocusAfterPull(pulling, dialogContainer);
  const cancel = useCallback(() => setPending(null), []);
  /** 通道回覆盖闸（裁定 P-62）：开确认框点名还没确认过的本机工作流 */
  const askOverwrite = useCallback(
    (
      entry: GraphLibraryEntry,
      names: string[],
      returnFocusTo: ReturnFocusTarget | undefined,
    ) => {
      setPending({
        entry,
        state: mirrorStateOfEntry(mirrorStatus, entry) ?? "centralAhead",
        names,
        returnFocusTo,
      });
    },
    [mirrorStatus],
  );
  /** 发一次不带 confirmOverwrite 的拉取；回闸时按裁定 P-66 处置（lib/graph-team-overwrite）：
   *  已确认过根图的去掉根图，还有别的 → 点名确认；只剩根图 → 直接带 true 重发一次（重发前
   *  重新记下焦点目标——第一次在途结束时会先落一次焦点） */
  const pullThenGate = useCallback(
    (
      entry: GraphLibraryEntry,
      returnFocusTo: ReturnFocusTarget | undefined,
      rootConfirmed: boolean,
    ) => {
      void pull(entry.id).then((outcome) =>
        settleOverwriteGate(
          askedOverwriteNames(outcome),
          { confirmed: rootConfirmed, name: mirrorNameOf(entry.id) },
          {
            ask: (names) => askOverwrite(entry, names, returnFocusTo),
            resend: () => {
              armFocus(returnFocusTo);
              return pull(entry.id, { confirmOverwrite: true });
            },
          },
        ),
      );
    },
    [pull, mirrorNameOf, askOverwrite, armFocus],
  );
  const pullOrConfirm = useCallback(
    (
      entry: GraphLibraryEntry,
      options?: { returnFocusTo?: ReturnFocusTarget },
    ) => {
      const state = overwriteStateOf(mirrorStatus, entry);
      if (state !== null) {
        setPending({ entry, state, returnFocusTo: options?.returnFocusTo });
        return;
      }
      pullThenGate(entry, options?.returnFocusTo, false);
    },
    [mirrorStatus, pullThenGate],
  );
  const confirm = useCallback(() => {
    if (pending === null) {
      return;
    }
    setPending(null);
    armFocus(pending.returnFocusTo);
    if (pending.names !== undefined) {
      // 点名确认框：名单就是全部要覆盖的，带标记重发
      void pull(pending.entry.id, { confirmOverwrite: true });
      return;
    }
    // P-58 的确认只确认了根图：不带标记发，闭包里别的图有改动由闸点名再问
    pullThenGate(pending.entry, pending.returnFocusTo, true);
  }, [pending, pull, armFocus, pullThenGate]);
  return { pending, pullOrConfirm, cancel, confirm };
}
