// src-react/domains/ai/uitest/components/runs-states.tsx
/**
 * 运行记录页的三个非就绪态（DR 批2 Task 8；修复轮 1 从 views/RunsView.tsx 搬出，
 * 纯搬运——行为、testid、文案键不变）：
 * - 读取中 runs-loading；
 * - 出错且没有数据 runs-error（原因 + 「重试」）；
 * - 两种空态：runs-empty「还没有运行记录」+ 一行提示；runs-empty-filtered「没有符合筛选
 *   条件的运行记录」+「清除筛选」（搜索词、状态格、触发方式、时间范围、页码一起清）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, History, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { EmptyState } from "./empty-state";
import { HOVER_CLASS } from "./runs-classes";

export function RunsLoading(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="runs-loading"
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t("uitest:runs.loading")}
    </div>
  );
}

export function RunsLoadError({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  return (
    <div
      data-testid="runs-error"
      className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">{t("uitest:runs.loadFailed")}</p>
      {error !== null && (
        <p className="text-xs text-muted-foreground">{mapIpcError(error)}</p>
      )}
      <Button
        data-testid="runs-retry"
        variant="outline"
        className={HOVER_CLASS}
        onClick={onRetry}
      >
        {t("common:retry")}
      </Button>
    </div>
  );
}

/** 一个工作空间都没有、或还没有运行记录 */
export function NoRunsState(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div data-testid="runs-empty" className="flex min-h-0 flex-1 flex-col">
      <EmptyState
        icon={<History className="h-12 w-12" aria-hidden="true" />}
        title={t("uitest:runs.empty")}
        description={t("uitest:runs.emptyHint")}
      />
    </div>
  );
}

/** 筛选把记录筛光了：清除筛选 */
export function NoMatchState({
  onClear,
}: {
  onClear: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="runs-empty-filtered"
      className="flex min-h-0 flex-1 flex-col"
    >
      <EmptyState
        icon={<Search className="h-12 w-12" aria-hidden="true" />}
        title={t("uitest:runs.emptyFiltered")}
        actions={
          <Button
            data-testid="runs-clear-filter"
            variant="outline"
            className={HOVER_CLASS}
            onClick={onClear}
          >
            {t("uitest:runs.clearFilter")}
          </Button>
        }
      />
    </div>
  );
}
