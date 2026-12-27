/**
 * 工作流版本历史的数据面（工作流版本历史批）：版本列表与选中那一版的详情两个查询、
 * 选中项、恢复到某一版。对话框（GraphVersionsDialog）只消费它。规则：
 * - 两个查询都只在对话框开着时取数；键挂在 ["orchestration"] 前缀下——图变更的失效会
 *   带着刷新：对话框开着的时候别处改了这个图，列表自动多出一版、选中的那一版不变。
 * - 选中：缺省是列表第一行（最新一版）；点过某一行就停在那一行；另选的那一版不在列表
 *   里了（被清理）回到第一行；关了再打开回到第一行。
 * - 恢复 = 再保存一次（主进程带乐观锁 expectedVersion、来源 rollback，产生新的一版、
 *   不删后面的版本）。成功后提示、选中回到最新一版（刚恢复完最想看的正是「上一版 →
 *   恢复后的版本」）、失效 ["orchestration"]（图与版本的查询都跟着刷新；对话框不关）。
 *   失败按 mapRestoreError 提示，冲突 / 版本已不在时同样失效（界面要重新加载）。
 *   成功后记一笔 lastRestore（带刷新完之后列表的第一行）：对话框据此把焦点移到新选中
 *   的「当前」行——恢复按钮在详情取数期间被卸载，确认框还回来的焦点会掉。
 * - expectedVersion 用入参不用缓存：编辑器传图记录的版本号，图重载后它跟着新。
 */
import { useCallback, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient, UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { GraphApi } from "../api/orchestration.api";
import type {
  GraphVersionDetail,
  GraphVersionListItem,
} from "../api/orchestration.api";
import {
  graphVersionKey,
  graphVersionsKey,
  mapRestoreError,
  shouldRefreshAfterRestoreError,
} from "../lib/graph-version-view";

/** 一次恢复成功的记录：刷新完之后列表的第一行（恢复产生的那一版；列表没到位或空是 0）。
 *  每次成功都是一个新的对象——对话框按对象身份认出「新的一次」 */
export interface RestoreSuccess {
  newestId: number;
}

export interface GraphVersionsState {
  versions: UseQueryResult<GraphVersionListItem[]>;
  detail: UseQueryResult<GraphVersionDetail | null>;
  /** 选中的那一行（列表没到位时 undefined） */
  selected: GraphVersionListItem | undefined;
  /** 选中的是最新一版（列表的第一行） */
  selectedIsLatest: boolean;
  select: (id: number) => void;
  restoring: boolean;
  restore: () => Promise<void>;
  /** 最近一次恢复成功的记录（没恢复成过是 null） */
  lastRestore: RestoreSuccess | null;
}

// ---- 选中项 ----

/** 「另选」：用户点过的那一行的 id（null = 没另选，跟第一行走）。open 是它上次对齐过的
 *  对话框开合——认出「关了又开」用 */
interface Picked {
  id: number | null;
  open: boolean;
}

/** 选中项的状态部分：另选的 id 与两个入口 */
interface VersionSelection {
  pickedId: number | null;
  select(id: number): void;
  clearPicked(): void;
}

/** 选中的那一行：另选的那一行；没另选、或那一行已不在列表里（被清理）→ 第一行；
 *  列表没到位 → undefined */
function resolveSelected(
  pickedId: number | null,
  list: GraphVersionListItem[] | undefined,
): GraphVersionListItem | undefined {
  return list?.find((item) => item.id === pickedId) ?? list?.[0];
}

/** 另选的状态：缺省没有；关了又开清掉。两个入口引用稳定 */
function useVersionSelection(open: boolean): VersionSelection {
  const [picked, setPicked] = useState<Picked>({ id: null, open });
  // open 由假变真：清掉「另选」。在渲染期改 state——React 丢掉这一帧立刻重渲染，不多提交
  // 一次：关框的退出动画期间选中行不跳，重开的第一帧就是最新一版
  if (picked.open !== open) {
    setPicked({ id: open ? null : picked.id, open });
  }
  const select = useCallback(
    (id: number) => setPicked((prev) => ({ ...prev, id })),
    [],
  );
  const clearPicked = useCallback(
    () => setPicked((prev) => ({ ...prev, id: null })),
    [],
  );
  return { pickedId: picked.id, select, clearPicked };
}

// ---- 两个查询 ----

/** 版本列表、选中那一版的详情，与由两者现算出的选中项 */
type VersionQueries = Pick<
  GraphVersionsState,
  "versions" | "detail" | "selected"
>;

/** 版本列表，与选中那一版的详情。都只在 open 时取数；详情的键带选中行的 id——没有
 *  选中行（列表没到位）时不取、id 位填 0。选中项由列表与另选现算（resolveSelected） */
function useVersionQueries(
  graphId: number,
  open: boolean,
  pickedId: number | null,
): VersionQueries {
  const versions = useQuery({
    queryKey: graphVersionsKey(graphId),
    queryFn: () => GraphApi.graphVersions(graphId),
    enabled: open,
  });
  const selected = resolveSelected(pickedId, versions.data);
  const versionId = selected?.id ?? 0;
  const detail = useQuery({
    queryKey: graphVersionKey(graphId, versionId),
    queryFn: () => GraphApi.graphVersionGet(graphId, versionId),
    enabled: open && selected !== undefined,
  });
  return { versions, detail, selected };
}

/** 选中的是最新一版（列表的第一行） */
function isLatestSelected(
  selected: GraphVersionListItem | undefined,
  list: GraphVersionListItem[] | undefined,
): boolean {
  return selected !== undefined && selected.id === list?.[0]?.id;
}

/** 数据面：对话框消费的那五个成员，加一个只给恢复用的入口（清「另选」，不对外） */
interface VersionData extends Pick<
  GraphVersionsState,
  "versions" | "detail" | "selected" | "selectedIsLatest" | "select"
> {
  clearPicked(): void;
}

/** 数据面：另选 → 两个查询 → 选中是不是最新一版 */
function useVersionData(graphId: number, open: boolean): VersionData {
  const { pickedId, select, clearPicked } = useVersionSelection(open);
  const queries = useVersionQueries(graphId, open, pickedId);
  const selectedIsLatest = isLatestSelected(
    queries.selected,
    queries.versions.data,
  );
  return { ...queries, selectedIsLatest, select, clearPicked };
}

// ---- 恢复 ----

/** 一次恢复的上下文：恢复通道的三个入参、文案函数、查询缓存、清「另选」与记成功的入口 */
interface RestoreContext {
  graphId: number;
  expectedVersion: number;
  selected: GraphVersionListItem;
  t: TFunction;
  queryClient: QueryClient;
  clearPicked(): void;
  onRestored(newestId: number): void;
}

/** 恢复被拒：按 mapRestoreError 提示；冲突 / 版本已不在时同样失效（界面要重新加载） */
async function reportRestoreFailure(
  e: unknown,
  ctx: RestoreContext,
): Promise<void> {
  toast.error(mapRestoreError(e, ctx.t));
  if (shouldRefreshAfterRestoreError(e)) {
    await ctx.queryClient.invalidateQueries({ queryKey: ["orchestration"] });
  }
}

/** 恢复成功之后：提示、清「另选」（选中回到最新一版）、失效 ["orchestration"] */
function finishRestore(ctx: RestoreContext): Promise<void> {
  toast.success(
    ctx.t("chat:orchestration.versions.restored", {
      version: ctx.selected.version,
    }),
  );
  ctx.clearPicked();
  return ctx.queryClient.invalidateQueries({ queryKey: ["orchestration"] });
}

/** 刷新完之后列表的第一行（恢复产生的那一版）；列表没到位或空是 0 */
function newestRowId(client: QueryClient, graphId: number): number {
  const list = client.getQueryData<GraphVersionListItem[]>(
    graphVersionsKey(graphId),
  );
  return list?.[0]?.id ?? 0;
}

/** 一次恢复：try 只罩着通道调用——成功后的收尾（提示、清「另选」、失效、记成功）在 try
 *  之外，它若抛错向上传，不算恢复失败。成功记在失效等完之后：那时缓存里的列表已是
 *  新的，记下的第一行才是恢复产生的那一版（记早了会落在旧列表的第一行上） */
async function runRestore(ctx: RestoreContext): Promise<void> {
  try {
    await GraphApi.graphVersionRollback(
      ctx.graphId,
      ctx.selected.id,
      ctx.expectedVersion,
    );
  } catch (e) {
    await reportRestoreFailure(e, ctx);
    return;
  }
  await finishRestore(ctx);
  ctx.onRestored(newestRowId(ctx.queryClient, ctx.graphId));
}

/** 在途标记（use-graph-run 里发起 / 中断 / 续跑用的那个同款；那边不导出，这里各留一份） */
interface InFlight {
  /** 在途中（给渲染用：按钮的 aria-disabled） */
  value: boolean;
  /** 把 task 包进在途标记：已在途就直接返回（不发第二个请求）；task 不论成败
   *  结束都落回不在途 */
  wrap: (task: () => Promise<void>) => Promise<void>;
}

/** 在途标记：ref 同步可读——同一轮渲染里连点两次也挡得住；value 给渲染用 */
function useInFlight(): InFlight {
  const [value, setValue] = useState(false);
  const inFlight = useRef(false);
  const wrap = useCallback(async (task: () => Promise<void>) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setValue(true);
    try {
      await task();
    } finally {
      inFlight.current = false;
      setValue(false);
    }
  }, []);
  return { value, wrap };
}

/** 恢复的目标：恢复哪个图的哪一版、带哪个乐观锁版本号、成功后清「另选」与记成功的入口 */
interface RestoreTarget {
  graphId: number;
  expectedVersion: number;
  selected: GraphVersionListItem | undefined;
  clearPicked(): void;
  onRestored(newestId: number): void;
}

/** 恢复动作与在途标记：没有选中行不发请求；在途时再调直接返回（防连点） */
function useVersionRestore(
  target: RestoreTarget,
): Pick<GraphVersionsState, "restoring" | "restore"> {
  const { t } = useTranslation("chat");
  const queryClient = useQueryClient();
  const { value, wrap } = useInFlight();
  const { selected } = target;
  const restore = () =>
    selected
      ? wrap(() => runRestore({ ...target, selected, t, queryClient }))
      : Promise.resolve();
  return { restoring: value, restore };
}

/** 版本历史的 hook 本体只做组装：数据面 + 恢复，拼成对话框消费的一个对象 */
export function useGraphVersions(
  graphId: number,
  open: boolean,
  expectedVersion: number,
): GraphVersionsState {
  const { clearPicked, ...data } = useVersionData(graphId, open);
  const [lastRestore, setLastRestore] = useState<RestoreSuccess | null>(null);
  const actions = useVersionRestore({
    graphId,
    expectedVersion,
    selected: data.selected,
    clearPicked,
    onRestored: (newestId) => setLastRestore({ newestId }),
  });
  return { ...data, ...actions, lastRestore };
}
