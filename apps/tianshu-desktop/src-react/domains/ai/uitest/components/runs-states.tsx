// src-react/domains/ai/uitest/components/runs-states.tsx
/**
 * 运行记录页的三个非就绪态（DR 批2 Task 8；修复轮 1 从 views/RunsView.tsx 搬出，
 * 纯搬运——行为、testid、文案键不变）：
 * - 读取中 runs-loading；
 * - 出错且没有数据 runs-error（原因 + 「重试」，按钮 runs-retry）；
 * - 两种空态：runs-empty「还没有运行记录」+ 一行提示；runs-empty-filtered「没有符合筛选
 *   条件的运行记录」+「清除筛选」（搜索词、状态格、触发方式、时间范围、页码一起清）。
 * DR 批4 Task 7 修复轮 1 起读取中 / 出错两个是 components/load-states 基件的薄包装
 * （概览页的同款状态也从那里来）——导出名、testid、文案键、类名与行为都没变；调用点
 * （RunsView、用例详情的运行记录标签页、概览「最近运行」卡）与测试照旧认这里。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { History, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "./empty-state";
import { LoadErrorState, LoadingState } from "./load-states";
import { HOVER_CLASS } from "./runs-classes";

export function RunsLoading(): JSX.Element {
  return (
    <LoadingState testId="runs-loading" messageKey="uitest:runs.loading" />
  );
}

export function RunsLoadError({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  return (
    <LoadErrorState
      testId="runs-error"
      retryTestId="runs-retry"
      titleKey="uitest:runs.loadFailed"
      error={error}
      onRetry={onRetry}
    />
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
