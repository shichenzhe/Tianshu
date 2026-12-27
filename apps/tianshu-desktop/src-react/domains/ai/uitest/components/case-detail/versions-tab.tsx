// src-react/domains/ai/uitest/components/case-detail/versions-tab.tsx
/**
 * 用例详情页「版本历史」标签页（DR 批3 Task 12；规格 DR47、DR61、DR63、DR64，裁定
 * B3-11、B3-20）：左边版本列表，右边「上一版 → 这一版」的差异（version-diff-pane）
 * 与「回滚到这一版」。列表、两个版本的查询、回滚的确认都在组件里。
 * - 列表：uitest:caseVersions（键 caseVersionsKey；瘦身行，变化摘要由主进程算好）。
 *   最新在前，当前版本标「当前」；每行是版本号、来源徽标、变化摘要、相对时间。
 *   summary 为 null 的行（第 1 版、上一版已被裁剪）摘要格显示「—」，原因在选中
 *   它时由右栏说明。
 * - 选中（B3-20）：缺省跟着当前版本（看「上一版 → 当前」的改动，最常见的查看
 *   目的）；点过某一行就停在那一行；没另选过时当前版本变了跟着走。另选的那一版不在
 *   列表里了（被裁剪）回到跟着当前版本；回滚成功也清掉「另选」（控制器裁定）——刚
 *   做完一次回滚最想看的正是「上一版 → 新的当前版本」，停在旧的一版只有一句 toast。
 * - 差异：选中的版本与它的上一版各一个 uitest:caseVersionGet 查询（键 caseVersionKey），
 *   经 core 的 diffCaseVersions 现算（DR63，不落库）；上一版不在列表里（已裁剪）
 *   就不取，交「无法对照」的说明。右栏四态照 RunsTabBody 的次序：取数中转圈 →
 *   取数失败出「读取失败」+ 重试（失败不说成「已清理」；手里有数据时后台重取
 *   失败不进出错态——差异照旧显示，终审修复波 V-02）→ 这一版已不在（通道回
 *   null）出说明 → 才画面板。「回滚到这一版」只在选中那一版的内容已在手、且
 *   右栏没有失败的详情查询时出——看不见内容的版本不能发起回滚，右栏是出错框
 *   时底下也不出（V-03；「上一版已裁剪」的说明态是正常态、照旧出）。
 * - 回滚（DR61 / B3-11）：先确认（useConfirm；正文写明替换范围与清基线），确认后
 *   uitest:caseRollback(caseId, version, expectedUpdatedAt)——产生来源 rollback 的新
 *   版本。三段：确认 / 执行 + 失效 / 收尾。成功：toast、失效版本列表与用例
 *   （invalidateAfterCaseWrite——用例行的 version / updatedAt 跟着刷新）、收尾清掉
 *   「另选」、onRolledBack 收到更新后的用例行（收尾在 try 之后——它抛了不会被
 *   当成回滚失败再弹「操作失败」，V-04）。
 *   冲突
 *   （CaseStaleConflictError）：toast 冲突提示并同样失效（页面的乐观锁基准随后
 *   刷新，旧页保存冲突的口径）；其余失败 toast 操作失败、不失效。当前版本与
 *   canRollback 为假不出按钮（口径在页面：编辑态、团队只读行为假；查看态的私有行
 *   都为真——步骤解析不了的行也靠它回到能解析的旧版，不绑在「可编辑」上）。在途防重
 *   照 useCaseActions：ref 守卫 + 按钮 aria-disabled（不用原生 disabled——确认框关框
 *   后要把焦点还给它）。
 * 四态：读取中 / 读取失败（重试）/ 没有版本行 / 就绪。
 */
import { useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { CircleAlert, History, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { diffCaseVersions } from "@tianshu/core/uitest/version-diff";
import {
  CaseStaleConflictError,
  UitestApi,
  type UitestCaseRow,
  type UitestCaseVersionDetail,
  type UitestCaseVersionRow,
} from "../../api/uitest.api";
import { invalidateAfterCaseWrite } from "../../hooks/invalidate-after-case-write";
import { caseVersionKey, caseVersionsKey } from "../../lib/case-detail-route";
import { relativeTimeKey } from "../../lib/relative-time";
import {
  describeVersionSummary,
  versionSourceKey,
} from "../../lib/version-diff-view";
import { useConfirm } from "../confirm-dialog";
import { EmptyState } from "../empty-state";
import { HOVER_CLASS } from "../ui-classes";
import { VersionDiffPane } from "./version-diff-pane";

export interface VersionsTabProps {
  caseId: number;
  /** 当前版本号（用例行的 version） */
  currentVersion: number;
  /** false = 不出「回滚」。页面的口径：团队只读行与编辑态为假；查看态的私有行都为
   *  真——不绑在「可编辑」上，步骤解析不了的行靠它回到能解析的旧版 */
  canRollback: boolean;
  /** 回滚的乐观锁基准：用例行的 updatedAt */
  expectedUpdatedAt: string;
  /** 回滚成功：更新后的用例行（页面据此刷新乐观锁基准等） */
  onRolledBack: (row: UitestCaseRow) => void;
}

const KEYS = "uitest:detail.versions";

/** 摘要格的占位（summary 为 null：第 1 版、上一版已裁剪） */
const NO_SUMMARY = "—";

/** 列表行的外观；选中行底色更深一档 */
const ROW_CLASS =
  "w-full rounded-md px-2 py-1.5 text-left hover:bg-primary-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
const ROW_SELECTED_CLASS = "bg-primary/10 hover:bg-primary/10";

type VersionsResult = UseQueryResult<UitestCaseVersionRow[]>;
type DetailResult = UseQueryResult<UitestCaseVersionDetail | null>;

export function VersionsTab({
  caseId,
  currentVersion,
  canRollback,
  expectedUpdatedAt,
  onRolledBack,
}: VersionsTabProps): JSX.Element {
  const state = useVersionsTab({
    caseId,
    currentVersion,
    canRollback,
    expectedUpdatedAt,
    onRolledBack,
  });
  const rows = state.versions.data;
  return (
    <div data-testid="versions-tab" className="flex min-h-0 flex-1 flex-col">
      {state.versions.isPending ? (
        <VersionsLoading testId="versions-loading" className="flex-1" />
      ) : rows === undefined ? (
        // 不是读取中却没有数据 = 首次读取就失败（有数据之后的失败 data 还在，不进这里）
        <VersionsLoadError
          area="list"
          error={state.versions.error}
          onRetry={() => void state.versions.refetch()}
        />
      ) : rows.length === 0 ? (
        <VersionsEmpty />
      ) : (
        <VersionsPane
          state={state}
          rows={rows}
          currentVersion={currentVersion}
          canRollback={canRollback}
        />
      )}
    </div>
  );
}

// —— 取数、选中、回滚 ——

interface VersionsTabState {
  versions: VersionsResult;
  /** 选中的版本号 */
  selected: number;
  select: (version: number) => void;
  thisVersion: DetailResult;
  prevVersion: DetailResult;
  /** 上一版（selected - 1）在列表里——才取它、才对照 */
  prevInList: boolean;
  /** 选中那一版的内容已在手（取数成功、不是 null）——「回滚」只在这时出 */
  selectedLoaded: boolean;
  rolling: boolean;
  requestRollback: (version: number) => Promise<void>;
  confirmDialog: ReactNode;
}

function useVersionsTab({
  caseId,
  currentVersion,
  expectedUpdatedAt,
  onRolledBack,
}: VersionsTabProps): VersionsTabState {
  const versions = useVersions(caseId);
  const selection = useSelection(versions.data, currentVersion);
  const selected = selection.selected;
  const prevNumber = selected > 1 ? selected - 1 : null;
  const prevInList =
    prevNumber !== null &&
    (versions.data ?? []).some((row) => row.version === prevNumber);
  // 列表里有版本行才取（列表为空时右栏不画，不必取）；上一版不在列表里（已裁剪）就不取
  const listReady = (versions.data?.length ?? 0) > 0;
  const thisVersion = useVersionDetail(caseId, selected, listReady);
  const prevVersion = useVersionDetail(caseId, prevNumber ?? 0, prevInList);
  const rollback = useRollback(
    caseId,
    expectedUpdatedAt,
    onRolledBack,
    selection.reset,
  );
  return {
    versions,
    selected,
    select: selection.select,
    thisVersion,
    prevVersion,
    prevInList,
    selectedLoaded: thisVersion.data !== undefined && thisVersion.data !== null,
    ...rollback,
  };
}

function useVersions(caseId: number): VersionsResult {
  return useQuery({
    queryKey: caseVersionsKey(caseId),
    queryFn: () => UitestApi.caseVersions(caseId),
  });
}

/** 某一版的整行（键 caseVersionKey）；enabled 为假时不取 */
function useVersionDetail(
  caseId: number,
  version: number,
  enabled: boolean,
): DetailResult {
  return useQuery({
    queryKey: caseVersionKey(caseId, version),
    queryFn: () => UitestApi.caseVersionGet(caseId, version),
    enabled,
  });
}

/** 选中版本：缺省跟着当前版本；点过某一行就停在那儿——另选的那一版已不在列表里
 *  （被裁剪）就当作没另选过，回到跟着当前版本。reset 清掉「另选」（回滚成功时用） */
interface Selection {
  selected: number;
  select: (version: number) => void;
  reset: () => void;
}

function useSelection(
  rows: UitestCaseVersionRow[] | undefined,
  currentVersion: number,
): Selection {
  const [pinned, setPinned] = useState<number | null>(null);
  const stillListed =
    pinned !== null && (rows ?? []).some((row) => row.version === pinned);
  return {
    selected: stillListed ? pinned : currentVersion,
    select: setPinned,
    reset: () => setPinned(null),
  };
}

// —— 就绪：左列表 + 右差异 + 回滚 ——

function VersionsPane({
  state,
  rows,
  currentVersion,
  canRollback,
}: {
  state: VersionsTabState;
  rows: UitestCaseVersionRow[];
  currentVersion: number;
  canRollback: boolean;
}): JSX.Element {
  const failed = failedDetails(state);
  return (
    <div className="flex min-h-0 flex-1 gap-3">
      <VersionList
        rows={rows}
        selected={state.selected}
        currentVersion={currentVersion}
        onSelect={state.select}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="min-h-0 flex-1 overflow-auto">
          <DiffArea state={state} failed={failed} />
        </div>
        {canRollback &&
          state.selected !== currentVersion &&
          state.selectedLoaded &&
          // 与右栏同源：右栏是出错框时不出（终审修复波 V-03）
          failed.length === 0 && (
            <RollbackBar
              rolling={state.rolling}
              onClick={() => void state.requestRollback(state.selected)}
            />
          )}
      </div>
      {state.confirmDialog}
    </div>
  );
}

/** 右栏的差异，四态照 RunsTabBody 的次序：取数中转圈 → 取数失败出说明与重试 →
 *  这一版已不在出说明 → 才画面板。两个 `?? null` 只是为了喂 useMemo（取数中是
 *  undefined），不拿它做提前返回——先判 isPending / isError 才不会把「取数中 / 失败」
 *  与「已不在」归成同一个 null（评审修复轮 1）。failed 由 VersionsPane 算好交进来
 *  （回滚栏与这里是同一个判据） */
function DiffArea({
  state,
  failed,
}: {
  state: VersionsTabState;
  failed: DetailResult[];
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const current = state.thisVersion.data ?? null;
  const before = state.prevInList ? state.prevVersion.data : undefined;
  const prev = before ?? null;
  const diff = useMemo(
    () =>
      prev === null || current === null
        ? null
        : diffCaseVersions(prev, current),
    [prev, current],
  );
  if (
    state.thisVersion.isPending ||
    (state.prevInList && state.prevVersion.isPending)
  ) {
    return (
      <VersionsLoading testId="versions-diff-loading" className="h-full" />
    );
  }
  if (failed.length > 0) {
    return (
      <VersionsLoadError
        area="diff"
        error={failed[0]!.error}
        onRetry={() => void Promise.all(failed.map((query) => query.refetch()))}
        className="h-full"
      />
    );
  }
  if (current === null) {
    return (
      <p
        data-testid="versions-notice"
        className="text-sm text-muted-foreground"
      >
        {t(`${KEYS}.versionGone`)}
      </p>
    );
  }
  // 按选中的版本号重挂（复审补修 S-4）：条目级只挡住「同位不同条」，两版的差异里
  // 都有 changed:1:1 这种同 key 的条目时实例仍被复用、「查看 JSON」的展开态会串过去
  return (
    <VersionDiffPane
      key={state.selected}
      diff={diff}
      prevVersion={prev?.version ?? null}
      thisVersion={current.version}
      prev={prev}
      next={current}
    />
  );
}

/** 取数失败的那几个详情查询（这一版，或列表里有的上一版）；重试重拉它们。
 *  只算手里没有数据的（终审修复波 V-02）：有数据时后台重取失败，手里的差异
 *  照旧显示——与列表层同一个判据 */
function failedDetails(state: VersionsTabState): DetailResult[] {
  const queries = state.prevInList
    ? [state.thisVersion, state.prevVersion]
    : [state.thisVersion];
  return queries.filter((query) => query.isError && query.data === undefined);
}

function VersionList({
  rows,
  selected,
  currentVersion,
  onSelect,
}: {
  rows: UitestCaseVersionRow[];
  selected: number;
  currentVersion: number;
  onSelect: (version: number) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <ul
      data-testid="versions-list"
      className="w-64 shrink-0 space-y-0.5 overflow-auto"
    >
      {rows.map((row) => (
        <li key={row.version}>
          <VersionRow
            row={row}
            selected={row.version === selected}
            current={row.version === currentVersion}
            onSelect={onSelect}
            t={t}
          />
        </li>
      ))}
    </ul>
  );
}

/** 列表的一行（按钮：键盘可达）：版本号、「当前」、来源徽标、相对时间；第二行摘要 */
function VersionRow({
  row,
  selected,
  current,
  onSelect,
  t,
}: {
  row: UitestCaseVersionRow;
  selected: boolean;
  current: boolean;
  onSelect: (version: number) => void;
  t: TFunction;
}): JSX.Element {
  const relative = relativeTimeKey(row.createdAt);
  return (
    <button
      type="button"
      data-testid={`version-row-${row.version}`}
      aria-current={selected ? "true" : undefined}
      className={cn(ROW_CLASS, selected && ROW_SELECTED_CLASS)}
      onClick={() => onSelect(row.version)}
    >
      <span className="flex items-center gap-1.5">
        <span className="text-sm font-medium text-foreground">
          {t(`${KEYS}.versionLabel`, { version: row.version })}
        </span>
        {current && (
          <Badge data-testid={`version-current-${row.version}`}>
            {t(`${KEYS}.current`)}
          </Badge>
        )}
        <Badge
          variant="secondary"
          className="font-normal"
          data-testid={`version-source-${row.version}`}
        >
          {t(versionSourceKey(row.source))}
        </Badge>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
          {t(relative.key, relative.params)}
        </span>
      </span>
      <span
        data-testid="version-row-summary"
        className="mt-0.5 block truncate text-xs text-muted-foreground"
      >
        {row.summary === null
          ? NO_SUMMARY
          : describeVersionSummary(t, row.summary)}
      </span>
    </button>
  );
}

// —— 回滚 ——

function useRollback(
  caseId: number,
  expectedUpdatedAt: string,
  onRolledBack: (row: UitestCaseRow) => void,
  resetSelection: () => void,
): {
  rolling: boolean;
  requestRollback: (version: number) => Promise<void>;
  confirmDialog: ReactNode;
} {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const busyRef = useRef(false);
  const [rolling, setRolling] = useState(false);

  /** 确认：对话框关了就关了，在途窗口里没有留驻的闸——关框后再守一次 */
  async function confirmRollback(version: number): Promise<boolean> {
    const confirmed = await confirm({
      title: t(`${KEYS}.rollbackTitle`, { version }),
      description: t(`${KEYS}.rollbackBody`, { version }),
      confirmLabel: t(`${KEYS}.rollbackConfirm`),
    });
    return confirmed && !busyRef.current;
  }

  /** 失败的提示与失效：冲突 toast 冲突提示并同样失效（页面的乐观锁基准随后
   *  刷新，旧页保存冲突的口径）；其余失败 toast 操作失败、不失效 */
  async function reportRollbackFailure(e: unknown): Promise<void> {
    if (e instanceof CaseStaleConflictError) {
      toast.error(t("uitest:detail.staleConflict"));
      await invalidateAfterCaseWrite(queryClient);
    } else {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  }

  /** 执行 + 失效：成功 toast、失效版本列表与用例，回更新后的用例行；失败回 null */
  async function runRollback(version: number): Promise<UitestCaseRow | null> {
    busyRef.current = true;
    setRolling(true);
    try {
      const row = await UitestApi.caseRollback(
        caseId,
        version,
        expectedUpdatedAt,
      );
      toast.success(t(`${KEYS}.rollbackDone`, { version }));
      await invalidateAfterCaseWrite(queryClient);
      return row;
    } catch (e) {
      await reportRollbackFailure(e);
      return null;
    } finally {
      busyRef.current = false;
      setRolling(false);
    }
  }

  async function requestRollback(version: number): Promise<void> {
    if (busyRef.current) return;
    if (!(await confirmRollback(version))) return;
    const row = await runRollback(version);
    // 收尾（在 try 之后：它抛了不会被当成回滚失败再弹「操作失败」，终审修复波
    // V-04）：回滚成功就清掉「另选」——选中跟着当前版本走到新产生的那一版，右栏
    // 随即是「上一版 → 这一版」，这次回滚到底改了什么（控制器裁定）
    if (row !== null) {
      resetSelection();
      onRolledBack(row);
    }
  }
  return { rolling, requestRollback, confirmDialog: dialog };
}

/** 右栏底部的「回滚到这一版」；在途时看着禁用、转圈，但仍然可聚焦（关框后焦点还给它）。
 *  aria-disabled / aria-busy 只在途时挂——空闲时整个属性不出（不渲染 "false"，照
 *  GraphVersionsDialog 的恢复按钮） */
function RollbackBar({
  rolling,
  onClick,
}: {
  rolling: boolean;
  onClick: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex items-center justify-end border-t border-border/50 pt-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="versions-rollback"
        aria-disabled={rolling || undefined}
        aria-busy={rolling || undefined}
        className={cn(
          "h-7",
          HOVER_CLASS,
          "aria-disabled:pointer-events-none aria-disabled:opacity-50",
        )}
        onClick={onClick}
      >
        {rolling && <Loader2 className="animate-spin" aria-hidden="true" />}
        {t(`${KEYS}.rollback`)}
      </Button>
    </div>
  );
}

// —— 三个非就绪态（列表与右栏差异共用：testid 按 area 区分）——

/** 读取中：列表整体（versions-loading）或右栏差异（versions-diff-loading） */
function VersionsLoading({
  testId,
  className,
}: {
  testId: string;
  /** 占位方式由调用方给：列表里 flex-1、右栏滚动区里 h-full */
  className: string;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid={testId}
      className={cn(
        "flex items-center justify-center gap-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t(`${KEYS}.loading`)}
    </div>
  );
}

/** 读取失败 + 重试：列表（versions-error / versions-retry）或右栏差异
 *  （versions-diff-error / versions-diff-retry）。占位方式同转圈那个：列表里
 *  flex-1、右栏滚动区里 h-full（否则贴着顶、不居中；终审修复波 V-06） */
function VersionsLoadError({
  error,
  onRetry,
  area,
  className,
}: {
  error: Error | null;
  onRetry: () => void;
  area: "list" | "diff";
  className?: string;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  const prefix = area === "list" ? "versions" : "versions-diff";
  return (
    <div
      data-testid={`${prefix}-error`}
      className={cn(
        "flex flex-col items-center justify-center gap-3 p-8 text-center",
        className ?? "flex-1",
      )}
    >
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">{t(`${KEYS}.loadFailed`)}</p>
      {error !== null && (
        <p className="text-xs text-muted-foreground">{mapIpcError(error)}</p>
      )}
      <Button
        data-testid={`${prefix}-retry`}
        variant="outline"
        className={HOVER_CLASS}
        onClick={onRetry}
      >
        {t("common:retry")}
      </Button>
    </div>
  );
}

function VersionsEmpty(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div data-testid="versions-empty" className="flex min-h-0 flex-1 flex-col">
      <EmptyState
        icon={<History className="h-12 w-12" aria-hidden="true" />}
        title={t(`${KEYS}.empty`)}
      />
    </div>
  );
}
