// src-react/domains/ai/uitest/components/overview/overview-states.tsx
/**
 * 概览页的两个非就绪态（DR 批4 Task 7；规格 DR3；裁定 B4-21）：
 * - 读取中 overview-loading：「正在读取概览…」（工作空间未到，或启用中的概览查询还没有
 *   任何数据可显示）；
 * - 出错且没有数据 overview-error（原因 + 「重试」，按钮 overview-retry）：只算首次读取
 *   就失败的查询。
 * 两个都是 components/load-states 基件的薄包装（DR 批4 Task 7 修复轮 1 起与运行记录页的
 * RunsLoading / RunsLoadError 共用一份——此前两处逐字相同、只差 testid 与文案键）；
 * 导出名、testid、文案键、类名与行为都没变，调用点（views/OverviewView）与测试照旧
 * 认这里。
 * 另外两个形态不在这一页自己的件里：一个用例都没有 → 用例页的引导空态
 * （components/no-cases-state.tsx）；就绪 → views/OverviewView 的 OverviewPane。
 */
import type { JSX } from "react";
import { LoadErrorState, LoadingState } from "../load-states";

export function OverviewLoading(): JSX.Element {
  return (
    <LoadingState
      testId="overview-loading"
      messageKey="uitest:overview.loading"
    />
  );
}

export function OverviewLoadError({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  return (
    <LoadErrorState
      testId="overview-error"
      retryTestId="overview-retry"
      titleKey="uitest:overview.loadFailed"
      error={error}
      onRetry={onRetry}
    />
  );
}
