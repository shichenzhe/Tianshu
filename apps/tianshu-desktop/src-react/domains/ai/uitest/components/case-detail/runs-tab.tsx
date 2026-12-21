// src-react/domains/ai/uitest/components/case-detail/runs-tab.tsx
/**
 * 用例详情页「运行记录」标签页（DR 批3 Task 12；规格 DR44，裁定 B3-15）：批 2 的
 * RunTable（showCase 关：七列、行内链接落在状态格）、分页与三个非就绪态
 * （components/runs-states）原样复用。
 * - 查询由页面持有（键 caseRunsKey(caseId, page)——标签栏的计数也用它的 total）；
 *   组件只照传入的 UseQueryResult 画，自己不取数、不翻页：重试与翻页都回调页面。
 * - 四态：读取中（还没有数据）/ 出错且没有数据（「重试」；有数据时后台重取失败
 *   不惊动用户）/ 空（「还没有运行记录」）/ 就绪（表格 + 分页）。
 * - 越界页回拨（批 2 的 R-23）：数据到手后这一页空着、页码却超出总页数 →
 *   onPageChange(总页数)；回拨在途显示读取态、不闪空态。占位数据本身是空的（翻页
 *   期间顶着的上一份——isPlaceholderData）同理，也不闪。
 * - 行点击与状态格里的链接都走 onOpenRun(runId)（RunTable 在 showCase 关时把链接的
 *   导航交给 onOpen）。「用例」列不渲染，目录名给空的。
 */
import { useEffect, useRef, type JSX } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { UitestRunListPage } from "../../api/uitest.api";
import { totalPages } from "../../lib/run-list";
import { RunTable, RunsPagination } from "../runs-table";
import { NoRunsState, RunsLoadError, RunsLoading } from "../runs-states";

export interface RunsTabProps {
  /** 用例的运行记录（键 caseRunsKey(caseId, page)）；页面持有，组件只画 */
  query: UseQueryResult<UitestRunListPage>;
  /** 当前页码，从 1 起 */
  pageNo: number;
  onRetry: () => void;
  onPageChange: (pageNo: number) => void;
  /** 进某次运行的结果页 */
  onOpenRun: (runId: number) => void;
}

/** 「用例」列不渲染，目录名用不到 */
const NO_FOLDERS: ReadonlyMap<number, string> = new Map();

export function RunsTab({
  query,
  pageNo,
  onRetry,
  onPageChange,
  onOpenRun,
}: RunsTabProps): JSX.Element {
  const last = query.data === undefined ? 1 : totalPages(query.data.total);
  const overshoot =
    query.data !== undefined && query.data.rows.length === 0 && pageNo > last;
  usePageFallback(overshoot, last, onPageChange);
  return (
    <div
      data-testid="case-runs-tab"
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      <RunsTabBody
        query={query}
        pageNo={pageNo}
        overshoot={overshoot}
        onRetry={onRetry}
        onPageChange={onPageChange}
        onOpenRun={onOpenRun}
      />
    </div>
  );
}

/** 越界页回拨（R-23）：这一页空着而页码超出总页数 → onPageChange(总页数，至少 1）。
 *  回调经 ref 取最新一份：页面的 onPageChange 多半是每次渲染新起的箭头函数，放进
 *  依赖的话回落在途每渲染一次就回拨一次 */
function usePageFallback(
  overshoot: boolean,
  last: number,
  onPageChange: (pageNo: number) => void,
): void {
  const latest = useRef(onPageChange);
  latest.current = onPageChange;
  useEffect(() => {
    if (overshoot) latest.current(last);
  }, [overshoot, last]);
}

/** 表格与分页，或读取态，或出错态，或空态 */
function RunsTabBody({
  query,
  pageNo,
  overshoot,
  onRetry,
  onPageChange,
  onOpenRun,
}: {
  query: UseQueryResult<UitestRunListPage>;
  pageNo: number;
  overshoot: boolean;
  onRetry: () => void;
  onPageChange: (pageNo: number) => void;
  onOpenRun: (runId: number) => void;
}): JSX.Element {
  if (query.isPending) return <RunsLoading />;
  const page = query.data;
  // 不是读取中却没有数据 = 首次读取就失败（有数据之后的失败 data 还在，不进这里）
  if (page === undefined) {
    return <RunsLoadError error={query.error} onRetry={onRetry} />;
  }
  if (page.rows.length === 0) {
    // 空着但还没落定（占位 / 回退在途）：读取态，不闪空态
    if (query.isPlaceholderData || overshoot) return <RunsLoading />;
    return <NoRunsState />;
  }
  return (
    <>
      <RunTable
        rows={page.rows}
        folderNames={NO_FOLDERS}
        showCase={false}
        onOpen={(row) => onOpenRun(row.id)}
      />
      <RunsPagination
        page={pageNo}
        pages={totalPages(page.total)}
        total={page.total}
        onPrev={() => onPageChange(pageNo - 1)}
        onNext={() => onPageChange(pageNo + 1)}
      />
    </>
  );
}
