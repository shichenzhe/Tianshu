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
  referrerNamesOf,
  type GraphTeamPulled,
  type GraphTeamPullResult,
  type GraphTeamRebindHit,
} from "../api/graph-team-library.api";
import {
  blockedText,
  failedText,
  joinNames,
  teamConnIdOrToast,
} from "../lib/graph-team-messages";
import type { GraphTeamConn } from "./use-graph-team-conn";
import { invalidateGraphTeamWrites } from "./use-graph-team-library";
import { useInFlight } from "./use-in-flight";

const KEYS = "chat:orchestration.team";

// ─── 拉取 ───

/** 一次拉取的结果：落地的行 + 重绑清单 */
export interface GraphPullDone {
  pulled: GraphTeamPulled[];
  rebind: GraphTeamRebindHit[];
}

export interface GraphTeamPull {
  /** 最近一次拉取的结果（对话框按开合条件挂载，关框即随组件卸掉） */
  result: GraphPullDone | null;
  pulling: boolean;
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
    toast.warning(ctx.t(`${KEYS}.sync.detached`));
    return true;
  }
  onDone({ pulled: outcome.pulled, rebind: outcome.rebind });
  return true;
}

/** 一次拉取：结局处理，最后失效（写过才失效） */
async function runPull(
  centralId: string,
  connId: string,
  ctx: ActionContext,
  onDone: (result: GraphPullDone) => void,
): Promise<void> {
  let wrote = false;
  try {
    const outcome = await GraphTeamLibraryApi.pull(centralId, connId);
    wrote = reportPullOutcome(ctx, outcome, onDone);
  } catch (e) {
    // 落地（建行 / 改行）在中途抛错之前可能已经发生：照样失效
    wrote = true;
    toast.error(failedText(ctx.t, `${KEYS}.pull.pullFailed`, e));
  } finally {
    if (wrote) {
      await invalidateGraphTeamWrites(ctx.queryClient);
    }
  }
}

/** 拉取的数据面：结果、在途标记、入口 */
export function useGraphTeamPull(conn: GraphTeamConn): GraphTeamPull {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: pulling, wrap } = useInFlight();
  const [result, setResult] = useState<GraphPullDone | null>(null);
  const pull = useCallback(
    async (centralId: string) => {
      const connId = teamConnIdOrToast(conn, t);
      if (connId === null) {
        return;
      }
      await wrap(() =>
        runPull(centralId, connId, { t, queryClient }, setResult),
      );
    },
    [conn, t, queryClient, wrap],
  );
  return { result, pulling, pull };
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
    ? t(`${KEYS}.pull.deleteInUse`, { names: joinNames(t, names) })
    : t(`${KEYS}.pull.deleteFailed`, { message: "GRAPH_LIB_IN_USE" });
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
      return t(`${KEYS}.pull.deleteForbidden`);
    }
    if (e.status === 404) {
      return t(`${KEYS}.pull.deleteGone`);
    }
    if (e.status === 409 && e.code === "GRAPH_LIB_IN_USE") {
      return inUseText(t, entries, entry.id);
    }
  }
  return failedText(t, `${KEYS}.pull.deleteFailed`, e);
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
  toast.success(ctx.t(`${KEYS}.pull.deleted`, { name: entry.name }));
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
