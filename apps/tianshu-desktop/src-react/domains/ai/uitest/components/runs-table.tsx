// src-react/domains/ai/uitest/components/runs-table.tsx
/**
 * 运行记录表格与分页（DR 批2 Task 8，规格 DR36；修复轮 1 从 views/RunsView.tsx 搬出，
 * 纯搬运——行为、testid、文案键不变）。
 * - 八列：状态、用例（第二行是目录名；folderId 为 null、或目录已不在列表里 → 「未分
 *   组」）、触发、失败原因（类别文案，没有显示 —；运行级错误非空时挂在这一格的
 *   title 上）、通过步数、失败步数、耗时、开始时间。
 * - 行 <tr data-testid="run-row-<id>" data-status="<status>">：点击进这次运行的结果页
 *   （onOpen）。行内用例名是做同一件事的 Link（键盘可达）——行处理器忽略来自链接的
 *   点击，只导航一次。
 * - 表头粘住：照 CaseTable 用裸 <table> + 表格基件的头 / 行 / 格——基件 <Table> 自带
 *   一层 overflow-auto 包裹，粘住的表头要贴着真正的滚动容器；粘住的表头要配分离边框
 *   模型（基件的边框挂在 tr 上，粘住的 thead 的下边框会随滚动走掉），边框挪到单元格。
 * - 分页：上一页（第一页禁用）/ 下一页（最后一页禁用）/「第 N / M 页 · 共 T 条」。
 */
import type { JSX, MouseEvent } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import type { UitestRunListRow } from "../api/uitest.api";
import { triggerTypeKey } from "../lib/display";
import { HOVER_CLASS } from "./runs-classes";
import { StatusPill } from "./status-pill";

const RUNS_PATH = "/module/ai/uitest/runs";

/** 失败原因格的占位（没有原因） */
const EMPTY_CELL = "—";

/** 表头八列的文案键，按列序 */
const COLUMN_KEYS = [
  "colStatus",
  "colCase",
  "colTrigger",
  "colReason",
  "colPassed",
  "colFailed",
  "colDuration",
  "colStartedAt",
] as const;

/** 表体行的边框挂在单元格上（分离边框模型不看 tr 的边框——见表格处的说明）；
 *  末行的 td 不带下边框（CaseTable 同款） */
const BODY_ROW_BORDER_CLASS =
  "border-b-0 [&_td]:border-b [&_td]:border-primary/8 [&:last-child_td]:border-b-0";

export function RunTable({
  rows,
  folderNames,
  onOpen,
}: {
  rows: UitestRunListRow[];
  folderNames: ReadonlyMap<number, string>;
  onOpen: (row: UitestRunListRow) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border/50">
      {/* 粘住的表头要配分离边框模型（基件 <Table> 的边框挂在 tr 上，粘住的 thead 的
          下边框会随滚动走掉）：边框挪到单元格，照 CaseTable 的做法 */}
      <table className="w-full caption-bottom text-sm border-separate border-spacing-0">
        <TableHeader className="sticky top-0 z-10 bg-background [&_tr]:border-b-0 [&_th]:border-b [&_th]:border-primary/10">
          <TableRow className="border-b-0 hover:bg-transparent">
            {COLUMN_KEYS.map((key) => (
              <TableHead key={key}>{t(`uitest:runs.${key}`)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <RunTableRow
              key={row.id}
              row={row}
              folderNames={folderNames}
              onOpen={onOpen}
            />
          ))}
        </TableBody>
      </table>
    </div>
  );
}

/** 点击落在行内的链接上：链接自己导航（键盘也到得了），不再算「点行」——只导航一次 */
function isLinkClick(event: MouseEvent<HTMLElement>): boolean {
  return event.target instanceof Element && event.target.closest("a") !== null;
}

function RunTableRow({
  row,
  folderNames,
  onOpen,
}: {
  row: UitestRunListRow;
  folderNames: ReadonlyMap<number, string>;
  onOpen: (row: UitestRunListRow) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <TableRow
      data-testid={`run-row-${row.id}`}
      data-status={row.status}
      className={cn("cursor-pointer", BODY_ROW_BORDER_CLASS)}
      onClick={(event) => {
        if (!isLinkClick(event)) onOpen(row);
      }}
    >
      <TableCell>
        <StatusPill status={row.status} />
      </TableCell>
      <TableCell className="max-w-[280px]">
        <Link
          data-testid={`run-row-link-${row.id}`}
          to={`${RUNS_PATH}/${row.id}`}
          state={{ caseId: row.caseId }}
          className="block truncate font-medium text-foreground hover:text-primary hover:underline"
        >
          {row.caseName}
        </Link>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">
          {folderName(row.folderId, folderNames, t)}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground">
        {t(triggerTypeKey(row.triggerType))}
      </TableCell>
      <ReasonCell row={row} />
      <TableCell className="text-muted-foreground tabular-nums">
        {row.passedSteps}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {row.failedSteps}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDuration(row.durationMs ?? undefined)}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDateTime(row.startedAt)}
      </TableCell>
    </TableRow>
  );
}

/** 这一行的目录名：没目录、或目录已不在列表里（别处删了）都算「未分组」 */
function folderName(
  folderId: number | null,
  folderNames: ReadonlyMap<number, string>,
  t: TFunction,
): string {
  return (
    (folderId === null ? undefined : folderNames.get(folderId)) ??
    t("uitest:folder.ungrouped")
  );
}

/** 失败原因：类别文案；没有显示 —。运行级错误（error）非空时挂在这一格的 title 上 */
function ReasonCell({ row }: { row: UitestRunListRow }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <TableCell className="text-muted-foreground" title={row.error || undefined}>
      {row.failureCategory === null
        ? EMPTY_CELL
        : t(`uitest:failureHint_${row.failureCategory}`)}
    </TableCell>
  );
}

export function RunsPagination({
  page,
  pages,
  total,
  onPrev,
  onNext,
}: {
  page: number;
  pages: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex items-center justify-between gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="runs-prev"
        className={cn("h-7", HOVER_CLASS)}
        disabled={page <= 1}
        onClick={onPrev}
      >
        <ChevronLeft aria-hidden="true" />
        {t("uitest:runs.prev")}
      </Button>
      <span
        data-testid="runs-page-info"
        className="text-xs text-muted-foreground tabular-nums"
      >
        {t("uitest:runs.pageInfo", { page, pages, total })}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="runs-next"
        className={cn("h-7", HOVER_CLASS)}
        disabled={page >= pages}
        onClick={onNext}
      >
        {t("uitest:runs.next")}
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
}
