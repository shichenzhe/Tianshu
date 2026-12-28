// src-react/domains/ai/orchestration/hooks/use-graph-central-versions.ts
/**
 * 中心版本链的数据面（工作流团队共享 Task 9，设计 §5.2 / §7.2；裁定 P-54 / P-55 / P-56）：
 * 版本链与某一版详情两个查询、选中项与对照基准、回滚。对话框
 * （components/graph-central-versions-dialog）只消费它。
 * - 只在对话框开着时取数：页面开着才挂这个 hook（卸了就不再取）。
 * - 版本链：键 ["graphTeamLibrary","centralVersions",connId,centralId]；某一版的详情键
 *   再带版本号（lib/graph-central-version-view）。基准就是选中版本时两者同一个键，不多取。
 * - 选中：缺省是列表第一行（当前版本）；点过某一行就停在那一行；另选的那一版不在链里了
 *   回到第一行。对照基准缺省是当前版本（选中的就是当前版本时是它的前一版，只有一版时
 *   是它自己），点过就停在那一版；换选中行时清掉另选的基准；另选的是「它自己」而链里
 *   后来长了别的版本 → 退回缺省（决议在 lib 的 resolveBaselineVersion）。
 * - 回滚 = 中心把目标版快照追加为新版本（乐观锁：expectedVersion = 中心当前版本）。
 *   只有选中的是非当前的一版才发（界面不出按钮，这里是第二道）。成功：toast 带新版本
 *   号、选中回到当前版本、失效版本链与中心列表（镜像行随之出「中心有更新」）；本地
 *   镜像列不动，不失效图列表与镜像状态。乐观锁败者（GraphLibraryVersionConflictError）：
 *   toast 带中心当前版本与修改人，同样重取。其它失败：「恢复失败：…」，不重取。在途
 *   一次只许一个（useInFlight）。
 *   成功后记一笔 lastRollback（带刷新完之后链里最高的那一版）：对话框据此把焦点移到
 *   新选中的「当前」行——恢复按钮在详情取数期间被卸载，确认框还回来的焦点会掉。
 */
import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient, UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { TFunction } from "i18next";
import type {
  GraphLibraryVersionDetail,
  GraphLibraryVersionRow,
} from "@tianshu/protocol";
import GraphLibraryApi, {
  GraphLibraryVersionConflictError,
  graphTeamCentralListKey,
} from "../api/graph-team-library.api";
import {
  centralVersionKey,
  centralVersionsKey,
  resolveBaselineVersion,
  sortVersionsDesc,
} from "../lib/graph-central-version-view";
import { failedText, TEAM_KEYS } from "../lib/graph-team-messages";
import { useInFlight, type InFlight } from "./use-in-flight";

/** 一次回滚成功的记录：刷新完之后链里最高的那一版（回滚产生的那一版；链没到位或空
 *  是 0）。每次成功都是一个新的对象——对话框按对象身份认出「新的一次」 */
export interface RollbackSuccess {
  currentVersion: number;
}

export interface GraphCentralVersionsState {
  /** 版本链（降序；读取中 / 失败 / 空三态从这里读） */
  versions: UseQueryResult<GraphLibraryVersionRow[]>;
  /** 选中的一行（链没到位时 undefined） */
  selected: GraphLibraryVersionRow | undefined;
  /** 中心当前版本（链里最高的那一版；链没到位 undefined） */
  currentVersion: number | undefined;
  /** 选中那一版的详情 */
  detail: UseQueryResult<GraphLibraryVersionDetail>;
  /** 对照基准的版本号（选中行定了才有） */
  baselineVersion: number | undefined;
  /** 基准那一版的详情（基准就是选中版本时与 detail 同一个查询） */
  baseline: UseQueryResult<GraphLibraryVersionDetail>;
  select: (version: number) => void;
  pickBaseline: (version: number) => void;
  /** 有一个回滚请求在途 */
  restoring: boolean;
  /** 回滚到选中那一版（没有选中行、或选中的是当前版本时不发请求；在途时再调直接返回） */
  rollback: () => Promise<void>;
  /** 最近一次回滚成功的记录（没回滚成过是 null） */
  lastRollback: RollbackSuccess | null;
}

// ---- 选中与基准 ----

/** 「另选」：用户点过的那一行与基准（null = 缺省） */
interface Picked {
  version: number | null;
  baseline: number | null;
}

const DEFAULT_PICKED: Picked = { version: null, baseline: null };

/** 选中的那一行：另选的那一行；没另选、或那一行已不在链里 → 第一行；链没到位 → undefined */
function resolveSelected(
  picked: number | null,
  list: GraphLibraryVersionRow[] | undefined,
): GraphLibraryVersionRow | undefined {
  return list?.find((row) => row.version === picked) ?? list?.[0];
}

/** 另选的状态：选中行与基准；换选中行时清掉另选的基准；三个入口引用稳定 */
function useSelection() {
  const [picked, setPicked] = useState<Picked>(DEFAULT_PICKED);
  const select = useCallback(
    (version: number) => setPicked({ version, baseline: null }),
    [],
  );
  const pickBaseline = useCallback(
    (version: number) => setPicked((prev) => ({ ...prev, baseline: version })),
    [],
  );
  const reset = useCallback(() => setPicked(DEFAULT_PICKED), []);
  return { picked, select, pickBaseline, reset };
}

// ---- 两个查询 ----

/** 版本链：按版本号降序（接口约定倒序，这里是兜底） */
function useVersionChain(
  centralId: string,
  connId: string,
): UseQueryResult<GraphLibraryVersionRow[]> {
  return useQuery({
    queryKey: centralVersionsKey(connId, centralId),
    queryFn: () => GraphLibraryApi.versions(centralId, connId),
    select: sortVersionsDesc,
  });
}

/** 某一版的详情；version 没有时不取（键的版本号位填 0） */
function useVersionDetail(
  centralId: string,
  connId: string,
  version: number | undefined,
): UseQueryResult<GraphLibraryVersionDetail> {
  const versionKey = version ?? 0;
  return useQuery({
    queryKey: centralVersionKey(connId, centralId, versionKey),
    queryFn: () => GraphLibraryApi.versionGet(centralId, versionKey, connId),
    enabled: version !== undefined,
  });
}

/** 版本链 + 选中项 + 两个详情查询（选中与基准都由「另选」现算） */
type ChainQueries = Pick<
  GraphCentralVersionsState,
  | "versions"
  | "selected"
  | "currentVersion"
  | "baselineVersion"
  | "detail"
  | "baseline"
>;

/** 由「另选」与链现算的三样：选中行、基准的版本号、中心当前版本（链里最高的） */
interface ResolvedChain {
  selected: GraphLibraryVersionRow | undefined;
  baselineVersion: number | undefined;
  currentVersion: number | undefined;
}

function resolveChain(
  picked: Picked,
  list: GraphLibraryVersionRow[] | undefined,
): ResolvedChain {
  const selected = resolveSelected(picked.version, list);
  return {
    selected,
    baselineVersion: resolveBaselineVersion(
      picked.baseline,
      selected?.version,
      list ?? [],
    ),
    currentVersion: list?.[0]?.version,
  };
}

function useChainQueries(
  centralId: string,
  connId: string,
  picked: Picked,
): ChainQueries {
  const versions = useVersionChain(centralId, connId);
  const resolved = resolveChain(picked, versions.data);
  const detail = useVersionDetail(
    centralId,
    connId,
    resolved.selected?.version,
  );
  const baseline = useVersionDetail(
    centralId,
    connId,
    resolved.baselineVersion,
  );
  return { versions, ...resolved, detail, baseline };
}

// ---- 回滚 ----

/** 一次回滚的目标：哪个中心条目、回到哪一版、带的乐观锁版本号、发往哪台无头端 */
interface RollbackTarget {
  centralId: string;
  connId: string;
  targetVersion: number;
  expectedVersion: number;
}

/** 回滚要用的：哪条链、选中那一版、中心当前版本，与成功后清「另选」的入口 */
type RollbackInput = {
  centralId: string;
  connId: string;
  selected: GraphLibraryVersionRow | undefined;
  currentVersion: number | undefined;
  resetSelection: () => void;
};

interface RollbackContext {
  t: TFunction;
  queryClient: QueryClient;
  resetSelection: () => void;
  /** 成功且刷新完之后记一笔（对话框据此把焦点移到新的「当前」行） */
  onRolledBack(currentVersion: number): void;
}

/** 选中的是非当前的一版才发（界面不出按钮，这里是第二道）：目标 = 选中那一版，乐观锁
 *  = 中心当前版本 */
function rollbackTarget(input: RollbackInput): RollbackTarget | null {
  const { selected, currentVersion } = input;
  if (!selected || currentVersion === undefined) {
    return null;
  }
  if (selected.version === currentVersion) {
    return null;
  }
  return {
    centralId: input.centralId,
    connId: input.connId,
    targetVersion: selected.version,
    expectedVersion: currentVersion,
  };
}

/** 回滚之后让界面重取：版本链（对话框里的列表）+ 中心列表（列表页判「中心有更新」用它）。
 *  本地镜像列没动，图列表与镜像状态不失效 */
async function refreshChain(
  target: RollbackTarget,
  queryClient: QueryClient,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: centralVersionsKey(target.connId, target.centralId),
    }),
    queryClient.invalidateQueries({
      queryKey: graphTeamCentralListKey(target.connId),
    }),
  ]);
}

/** 成功：toast 带新版本号、选中回到当前版本、重取 */
async function finishRollback(
  target: RollbackTarget,
  version: number,
  ctx: RollbackContext,
): Promise<void> {
  toast.success(
    ctx.t(`${TEAM_KEYS}.centralVersions.rollbackDone`, { version }),
  );
  ctx.resetSelection();
  await refreshChain(target, ctx.queryClient);
}

/** 刷新完之后链里最高的那一版（回滚产生的那一版；缓存里是接口原样，不假定次序）；
 *  链没到位或空是 0 */
function newestVersion(
  queryClient: QueryClient,
  target: RollbackTarget,
): number {
  const list = queryClient.getQueryData<GraphLibraryVersionRow[]>(
    centralVersionsKey(target.connId, target.centralId),
  );
  if (list === undefined || list.length === 0) {
    return 0;
  }
  return Math.max(...list.map((row) => row.version));
}

/** 失败：乐观锁败者 → 冲突句 + 重取；其余 → 「恢复失败：…」、不重取 */
async function reportRollbackFailure(
  e: unknown,
  target: RollbackTarget,
  ctx: RollbackContext,
): Promise<void> {
  if (e instanceof GraphLibraryVersionConflictError) {
    toast.error(
      ctx.t(`${TEAM_KEYS}.centralVersions.rollbackConflict`, {
        version: e.version,
        lastModifiedBy: e.lastModifiedBy,
      }),
    );
    await refreshChain(target, ctx.queryClient);
    return;
  }
  toast.error(
    failedText(ctx.t, `${TEAM_KEYS}.centralVersions.rollbackFailed`, e),
  );
}

/** 一次回滚：try 只罩着通道调用——成功后的收尾（提示、清另选、重取、记成功）若抛错
 *  向上传，不算回滚失败。成功记在重取等完之后：那时缓存里的版本链已是新的，记下的
 *  最高一版才是回滚产生的那一版 */
async function runRollback(
  target: RollbackTarget,
  ctx: RollbackContext,
): Promise<void> {
  let result: { version: number };
  try {
    result = await GraphLibraryApi.rollback(
      target.centralId,
      target.targetVersion,
      target.expectedVersion,
      target.connId,
    );
  } catch (e) {
    await reportRollbackFailure(e, target, ctx);
    return;
  }
  await finishRollback(target, result.version, ctx);
  ctx.onRolledBack(newestVersion(ctx.queryClient, target));
}

/** 包进在途标记要的：文案函数、查询缓存、记成功的入口、在途包装 */
type RollbackCall = Pick<
  RollbackContext,
  "t" | "queryClient" | "onRolledBack"
> &
  Pick<InFlight, "wrap">;

/** 包进在途标记：没有目标（没选中行 / 选中的是当前版本 / 中心当前版本不在手）不发
 *  请求；在途时再调直接返回 */
async function rollbackUnderGuard(
  input: RollbackInput,
  ctx: RollbackCall,
): Promise<void> {
  const target = rollbackTarget(input);
  if (target === null) {
    return;
  }
  const { t, queryClient, onRolledBack } = ctx;
  const resetSelection = input.resetSelection;
  await ctx.wrap(() =>
    runRollback(target, { t, queryClient, onRolledBack, resetSelection }),
  );
}

type RollbackActions = Pick<
  GraphCentralVersionsState,
  "restoring" | "rollback" | "lastRollback"
>;

/** 回滚动作、在途标记与成功记录 */
function useRollback(input: RollbackInput): RollbackActions {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: restoring, wrap } = useInFlight();
  const [lastRollback, setLastRollback] = useState<RollbackSuccess | null>(
    null,
  );
  const rollback = (): Promise<void> =>
    rollbackUnderGuard(input, {
      t,
      queryClient,
      wrap,
      onRolledBack: (currentVersion) => setLastRollback({ currentVersion }),
    });
  return { restoring, rollback, lastRollback };
}

/** 回滚的入参：哪条链 + 查询面里的选中行与中心当前版本 + 成功后清「另选」 */
function rollbackInputOf(
  centralId: string,
  connId: string,
  queries: ChainQueries,
  resetSelection: () => void,
): RollbackInput {
  const { selected, currentVersion } = queries;
  return { centralId, connId, selected, currentVersion, resetSelection };
}

/** 数据面本体只做组装：另选 → 查询 → 回滚，拼成对话框消费的一个对象 */
export function useGraphCentralVersions(
  centralId: string,
  connId: string,
): GraphCentralVersionsState {
  const selection = useSelection();
  const queries = useChainQueries(centralId, connId, selection.picked);
  const actions = useRollback(
    rollbackInputOf(centralId, connId, queries, selection.reset),
  );
  return {
    ...queries,
    select: selection.select,
    pickBaseline: selection.pickBaseline,
    ...actions,
  };
}
