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
 *   就不取，交「无法对照」的说明。
 * - 回滚（DR61 / B3-11）：先确认（useConfirm；正文写明替换范围与清基线），确认后
 *   uitest:caseRollback(caseId, version, expectedUpdatedAt)——产生来源 rollback 的新
 *   版本。成功：toast、失效版本列表与用例（invalidateAfterCaseWrite——用例行的
 *   version / updatedAt 跟着刷新）、清掉「另选」、onRolledBack 收到更新后的用例行。
 *   冲突
 *   （CaseStaleConflictError）：toast 冲突提示并同样失效（页面的乐观锁基准随后
 *   刷新，旧页保存冲突的口径）；其余失败 toast 操作失败、不失效。当前版本与
 *   canRollback 为假（编辑态、团队只读行）不出按钮。在途防重照 useCaseActions：ref
 *   守卫 + 按钮 aria-disabled（不用原生 disabled——确认框关框后要把焦点还给它）。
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
import { HOVER_CLASS } from "../runs-classes";
import { VersionDiffPane } from "./version-diff-pane";

export interface VersionsTabProps {
  caseId: number;
  /** 当前版本号（用例行的 version） */
  currentVersion: number;
  /** false = 不出「回滚」（编辑态、团队只读行） */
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
        <VersionsLoading />
      ) : rows === undefined ? (
        // 不是读取中却没有数据 = 首次读取就失败（有数据之后的失败 data 还在，不进这里）
        <VersionsLoadError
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
          <DiffArea state={state} />
        </div>
        {canRollback && state.selected !== currentVersion && (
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

/** 右栏的差异：两个版本都到了画面板；取数中转圈；上一版不在列表里就只有「这一版」 */
function DiffArea({ state }: { state: VersionsTabState }): JSX.Element | null {
  const { t } = useTranslation(["uitest"]);
  // 取数中是 undefined：一并归成 null（只判 null 会让 undefined 漏进 diffCaseVersions）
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
  // 这一版不在了（被裁剪）：选中随后会回到当前版本，这里先什么都不画
  if (current === null) return null;
  if (
    state.thisVersion.isPending ||
    (state.prevInList && state.prevVersion.isPending)
  ) {
    return (
      <div
        data-testid="versions-diff-loading"
        className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <Loader2
          className="h-4 w-4 animate-spin text-primary"
          aria-hidden="true"
        />
        {t(`${KEYS}.loading`)}
      </div>
    );
  }
  return (
    <VersionDiffPane
      diff={diff}
      prevVersion={prev?.version ?? null}
      thisVersion={current.version}
      prev={prev}
      next={current}
    />
  );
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

  async function requestRollback(version: number): Promise<void> {
    if (busyRef.current) return;
    const confirmed = await confirm({
      title: t(`${KEYS}.rollbackTitle`, { version }),
      description: t(`${KEYS}.rollbackBody`, { version }),
      confirmLabel: t(`${KEYS}.rollbackConfirm`),
    });
    // 一确认框就关了，在途窗口里没有留驻的闸：这里再守一次
    if (!confirmed || busyRef.current) return;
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
      // 回滚成功就清掉「另选」：选中跟着当前版本走到新产生的那一版，右栏随即是
      // 「上一版 → 这一版」——这次回滚到底改了什么（控制器裁定）
      resetSelection();
      onRolledBack(row);
    } catch (e) {
      if (e instanceof CaseStaleConflictError) {
        toast.error(t("uitest:detail.staleConflict"));
        await invalidateAfterCaseWrite(queryClient);
      } else {
        toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
      }
    } finally {
      busyRef.current = false;
      setRolling(false);
    }
  }
  return { rolling, requestRollback, confirmDialog: dialog };
}

/** 右栏底部的「回滚到这一版」；在途时看着禁用、转圈，但仍然可聚焦（关框后焦点还给它） */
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
        aria-disabled={rolling}
        aria-busy={rolling}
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

// —— 三个非就绪态 ——

function VersionsLoading(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="versions-loading"
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t(`${KEYS}.loading`)}
    </div>
  );
}

function VersionsLoadError({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  return (
    <div
      data-testid="versions-error"
      className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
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
        data-testid="versions-retry"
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
