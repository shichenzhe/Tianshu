// src-react/domains/ai/orchestration/components/graph-run-drawer-history.tsx
/**
 * 运行抽屉的「最近运行」表（工作流列表第 2 批，设计 §6）：一张紧凑表格——时间 /
 * 触发方式 / 耗时 / 状态 / 查看。点一行（或行里的「查看」）把那次运行交给抽屉
 * 载入上面的进度与结果；正在跟踪的那一行标出来；记录超过一页才出翻页条。
 * - 自己取数：GraphApi.runs 按页取，查询键与运行记录弹窗相同（缓存共用，两处看
 *   到的是同一份）；页号自持、从 1 起，每页条数与主进程的 RUN_PAGE_SIZE 同值。
 *   翻页时保留上一页的数据到新一页到位（不闪空白），同 run-board 的分页查询。
 * - 不复用运行记录弹窗那张带展开与行内按钮的表（那个弹窗继续服务编辑器与自动化
 *   页，一行不动）：这里每行都有「查看」，而且它只是行点击的另一个入口——按钮
 *   自己不带 onClick，点它（或键盘触发）冒泡到行的点击，onPick 只触发一次；行不
 *   在 Tab 序里，这个按钮就是这一行的键盘入口。
 * - 带着输入的行末列多一个「用相同输入再跑一次」——只把输入交给抽屉载入左栏，不发起
 *   运行，也不改跟踪的那一次（点它不冒泡到行点击）。「带着输入」看这一行的输入里有没有
 *   当前声明的字段带着可载入的值（lib/run-presets 的 rerunInputsOf）：执行核给每次运行
 *   都存输入，事件 / webhook 触发的运行存的往往不是工作流的变量，这样的行不出按钮。
 *   共享的运行记录弹窗没有这个按钮——它没有可载入的表单。
 * - 状态格同运行记录弹窗：失败的原因、挂起的说明挂在徽标的悬停上；轨迹里有节点
 *   降级过多一枚小标记（数据现算；远程主机的运行列表不带轨迹，就没有这枚标记）。
 * - 查询还没回来时什么都不出（不先闪一句空态）；没有记录出一句空态、不出表。
 * - 手头没有任何数据时取数失败，出一句原因（红字），不出表、不出空态句、不出翻页条；
 *   页码大于 1 时原因下面留一个「上一页」。已经有一页数据时后台重取失败不换界面——
 *   表留在屏幕上（右栏是实时的跟踪视图，那里错误优先，口径不同）。
 * - 行 <tr data-testid="drawer-run-<id>" data-selected> 是页面测试的钩子。
 */
import type { JSX, MouseEventHandler, ReactNode } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import type { RunRecord } from "@/domains/ai/automation/api/automation.api";
import {
  formatDateTime,
  formatDuration,
  localizeRunError,
  triggerTypeKey,
} from "@/domains/ai/automation/lib/run-display";
import {
  BARE_TABLE_CLASS,
  HOVER_CLASS,
  TABLE_BODY_ROW_BORDER_CLASS,
  TABLE_FRAME_CLASS,
  TABLE_HEAD_ROW_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";
import { GraphApi, type GraphRunPage } from "../api/orchestration.api";
import type { NormalizedInputField } from "../api/graph.schema";
import { rerunInputsOf } from "../lib/run-presets";
import { degradedNodes, degradedTooltip } from "../lib/trace-degrade";
import { DegradedMarker, GraphRunStatusBadge } from "./graph-run-status";
import { parseTrace } from "./GraphRunTraceView";

export interface GraphRunDrawerHistoryProps {
  graphId: number;
  /** 当前工作流声明的输入字段：这一行的输入里至少有一个字段带着可载入的值，才算
   *  「带着输入」而出「用相同输入再跑一次」（lib/run-presets 的 rerunInputsOf） */
  fields: readonly NormalizedInputField[];
  /** 当前跟踪的运行：对应的那一行标出来 */
  selectedRunId: number | null;
  /** 点行（或行里的「查看」） */
  onPick: (runId: number) => void;
  /** 点行里的「用相同输入再跑一次」：把那次运行的输入与工作空间交给抽屉载入左栏。
   *  不给（调用方不要这个入口）时带输入的行也不出按钮 */
  onRerunInputs?: (
    inputs: Record<string, unknown>,
    workspaceId: number | null,
  ) => void;
}

/** 每页条数——与主进程图运行列表的 RUN_PAGE_SIZE 同值（翻页条按它算页数） */
const PAGE_SIZE = 20;

/** 格内不折行：时间在空格处断成两行不好看；放不下时由外框横向滚动 */
const NO_WRAP_CLASS = "[&_td]:whitespace-nowrap";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function GraphRunDrawerHistory(
  props: GraphRunDrawerHistoryProps,
): JSX.Element {
  const { graphId, ...pick } = props;
  const { data, loadError, page, onPage } = useRunPages(graphId);
  if (loadError) {
    return <HistoryLoadError message={loadError} page={page} onPage={onPage} />;
  }
  if (!data) {
    return <></>;
  }
  return <HistorySection data={data} page={page} onPage={onPage} {...pick} />;
}

/** 取数与页号：页号自持、从 1 起；换一页按键重取，新一页到位前保留上一页的数据。
 *  只有手头没有任何数据时，取数失败才算读不出来（原因经 mapIpcError 映射）；已经有
 *  一页数据时的后台重取失败不换界面——表留在屏幕上 */
function useRunPages(graphId: number) {
  const [page, onPage] = useState(1);
  const { data, error } = useQuery({
    queryKey: ["orchestration", "runs", graphId, page],
    queryFn: () => GraphApi.runs(graphId, page),
    placeholderData: keepPreviousData,
  });
  const loadError = error && !data ? mapIpcError(error) : undefined;
  return { data, loadError, page, onPage };
}

interface HistoryLoadErrorProps {
  message: string;
  page: number;
  onPage: (page: number) => void;
}

/** 手头没有数据时取数失败：一句原因，不出表、不出空态句、不出翻页条。页码大于 1
 *  时原因下面留一个「上一页」——翻到没取过的那一页失败后，回得去有缓存的那一页；
 *  第 1 页出错没有上一页可回，不出 */
function HistoryLoadError({ message, page, onPage }: HistoryLoadErrorProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-destructive">
        {t("chat:orchestration.drawer.historyLoadFailed", { message })}
      </p>
      {page > 1 && (
        <PagerButton onClick={() => onPage(page - 1)}>
          {t("chat:orchestration.drawer.prevPage")}
        </PagerButton>
      )}
    </div>
  );
}

interface HistorySectionProps {
  data: GraphRunPage;
  page: number;
  onPage: (page: number) => void;
  fields: readonly NormalizedInputField[];
  selectedRunId: number | null;
  onPick: (runId: number) => void;
  onRerunInputs?: GraphRunDrawerHistoryProps["onRerunInputs"];
}

/** 有一页数据在手：没有记录是一句空态、不出表；否则是表，记录超过一页时下面多
 *  一条翻页 */
function HistorySection({ data, page, onPage, ...pick }: HistorySectionProps) {
  if (data.total === 0) {
    return <HistoryEmpty />;
  }
  const totalPages = Math.ceil(data.total / PAGE_SIZE);
  return (
    <div className="space-y-2">
      <HistoryTable items={data.items} {...pick} />
      {data.total > PAGE_SIZE && (
        <HistoryPager page={page} totalPages={totalPages} onPage={onPage} />
      )}
    </div>
  );
}

/** 没有记录：一句空态，不出表 */
function HistoryEmpty() {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="text-sm text-muted-foreground">
      {t("chat:orchestration.runs.empty")}
    </p>
  );
}

interface HistoryTableProps {
  items: RunRecord[];
  fields: readonly NormalizedInputField[];
  selectedRunId: number | null;
  onPick: (runId: number) => void;
  onRerunInputs?: GraphRunDrawerHistoryProps["onRerunInputs"];
}

/** 外框是真正的滚动容器（同工作流列表表格），表头 / 行 / 格用表格基件。其余入参
 *  原样交给每一行；表头末列的宽度看这一页有没有可再跑的行——带着输入（rerunInputsOf）
 *  且调用方要这个入口 */
function HistoryTable({ items, ...rowProps }: HistoryTableProps) {
  const { fields, onRerunInputs } = rowProps;
  const rerunnable =
    onRerunInputs !== undefined &&
    items.some((run) => rerunInputsOf(fields, run.inputJson) !== null);
  return (
    <div className={TABLE_FRAME_CLASS}>
      <table className={cn(NO_WRAP_CLASS, BARE_TABLE_CLASS)}>
        <HistoryHead wide={rerunnable} />
        <TableBody>
          {items.map((run) => (
            <HistoryRow key={run.id} run={run} {...rowProps} />
          ))}
        </TableBody>
      </table>
    </div>
  );
}

/** 表头四列的文案键照运行记录弹窗；末列（查看、用相同输入再跑一次）不写表头，宽度
 *  随这一页有没有可再跑的行变——两个按钮并排放不进窄的那一列 */
function HistoryHead({ wide }: { wide: boolean }) {
  const { t } = useTranslation(["chat"]);
  return (
    <TableHeader>
      <TableRow className={TABLE_HEAD_ROW_CLASS}>
        <TableHead>{t("chat:automation.runs.colTime")}</TableHead>
        <TableHead>{t("chat:automation.runs.colTrigger")}</TableHead>
        <TableHead>{t("chat:automation.runs.colDuration")}</TableHead>
        <TableHead>{t("chat:automation.runs.colStatus")}</TableHead>
        <TableHead className={wide ? "w-64" : "w-20"} />
      </TableRow>
    </TableHeader>
  );
}

interface HistoryRowProps {
  run: RunRecord;
  /** 当前工作流声明的输入字段：判这一行带着不带输入（rerunClickOf） */
  fields: readonly NormalizedInputField[];
  /** 当前跟踪的运行：是这一行就标出来 */
  selectedRunId: number | null;
  onPick: (runId: number) => void;
  onRerunInputs?: GraphRunDrawerHistoryProps["onRerunInputs"];
}

/** 表体行的类名：手型光标；选中的行有底色，悬停时也是它（基件行的悬停底色更淡，
 *  不压住的话鼠标一放上去选中底色就没了） */
function rowClassName(selected: boolean): string {
  return cn(
    "cursor-pointer",
    selected && "bg-primary-subtle hover:bg-primary-subtle",
    TABLE_BODY_ROW_BORDER_CLASS,
  );
}

/** 一行：整行可点（把这次运行交给抽屉）；跟踪着的那一行标出来 */
function HistoryRow(props: HistoryRowProps) {
  const { run, fields, selectedRunId, onPick, onRerunInputs } = props;
  const selected = run.id === selectedRunId;
  return (
    <TableRow
      data-testid={`drawer-run-${run.id}`}
      data-selected={selected}
      className={rowClassName(selected)}
      onClick={() => onPick(run.id)}
    >
      <HistoryCells run={run} />
      <HistoryActionsCell
        run={run}
        fields={fields}
        onRerunInputs={onRerunInputs}
      />
    </TableRow>
  );
}

/** 时间 / 触发方式 / 耗时 / 状态四格 */
function HistoryCells({ run }: { run: RunRecord }) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDateTime(run.startedAt)}
      </TableCell>
      <TableCell>{t(triggerTypeKey(run.triggerType))}</TableCell>
      <TableCell className="tabular-nums">
        {formatDuration(run.durationMs)}
      </TableCell>
      <TableCell>
        <HistoryStatus run={run} />
      </TableCell>
    </>
  );
}

/** 状态格里的内容：状态徽标（失败的原因、挂起的说明挂在悬停上）；这次运行里有
 *  节点降级过多一枚小标记（数据从轨迹现算） */
function HistoryStatus({ run }: { run: RunRecord }) {
  const { t } = useTranslation(["chat"]);
  const degraded = degradedNodes(parseTrace(run.graphTrace));
  return (
    <span className="flex items-center gap-1.5">
      <GraphRunStatusBadge status={run.status} title={statusTitle(run, t)} />
      {degraded.length > 0 && (
        <DegradedMarker title={degradedTooltip(degraded, t)} />
      )}
    </span>
  );
}

/** 徽标的悬停文字：失败是原因，挂起是说明（同运行记录弹窗），其余状态没有 */
function statusTitle(run: RunRecord, t: Translate): string | undefined {
  if (run.status === "failed") {
    return localizeRunError(run.error, t);
  }
  if (run.status === "interrupted") {
    return t("chat:orchestration.trace.awaitApproval");
  }
  return undefined;
}

type HistoryActionsCellProps = Pick<
  HistoryRowProps,
  "run" | "fields" | "onRerunInputs"
>;

/** 末格：靠右的一行按钮。「查看」自己不带 onClick——点它（或键盘触发）冒泡到行的
 *  点击，onPick 只触发一次；这一行带着输入、能「用相同输入再跑一次」（rerunClickOf）
 *  时，「查看」之前多一个 */
function HistoryActionsCell({
  run,
  fields,
  onRerunInputs,
}: HistoryActionsCellProps) {
  const { t } = useTranslation(["chat"]);
  const rerun = rerunClickOf(run, fields, onRerunInputs);
  return (
    <TableCell className="text-right">
      <div className="flex items-center justify-end gap-1">
        {rerun && <RerunButton onClick={rerun} />}
        <Button variant="ghost" size="sm" className="h-6">
          {t("chat:orchestration.drawer.viewRun")}
        </Button>
      </div>
    </TableCell>
  );
}

/** 这一行的「用相同输入再跑一次」点了做什么：不冒泡到行点击（不改跟踪的那一次），
 *  把输入与工作空间交给抽屉。这一行的输入里没有一个当前声明的字段带着可载入的值
 *  （rerunInputsOf——事件 / webhook 触发的运行存的不是工作流的变量时就是如此）、或
 *  调用方不要这个入口时是 null（按钮不出） */
function rerunClickOf(
  run: RunRecord,
  fields: readonly NormalizedInputField[],
  onRerunInputs: GraphRunDrawerHistoryProps["onRerunInputs"],
): MouseEventHandler<HTMLButtonElement> | null {
  const inputs = onRerunInputs && rerunInputsOf(fields, run.inputJson);
  if (!inputs || !onRerunInputs) {
    return null;
  }
  return (event) => {
    event.stopPropagation();
    onRerunInputs(inputs, run.workspaceId ?? null);
  };
}

interface RerunButtonProps {
  onClick: MouseEventHandler<HTMLButtonElement>;
}

/** 「用相同输入再跑一次」：样式同「查看」；点了做什么见 rerunClickOf */
function RerunButton({ onClick }: RerunButtonProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <Button variant="ghost" size="sm" className="h-6" onClick={onClick}>
      {t("chat:orchestration.drawer.rerunWithInput")}
    </Button>
  );
}

interface HistoryPagerProps {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
}

/** 翻页条：上一页 / 页码 / 下一页；到头的按钮禁用 */
function HistoryPager({ page, totalPages, onPage }: HistoryPagerProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="flex items-center justify-end gap-2">
      <PagerButton disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t("chat:orchestration.drawer.prevPage")}
      </PagerButton>
      <PageIndicator page={page} totalPages={totalPages} />
      <PagerButton
        disabled={page >= totalPages}
        onClick={() => onPage(page + 1)}
      >
        {t("chat:orchestration.drawer.nextPage")}
      </PagerButton>
    </div>
  );
}

/** 页码：第几页 / 共几页 */
function PageIndicator({
  page,
  totalPages,
}: {
  page: number;
  totalPages: number;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <span className="text-xs text-muted-foreground tabular-nums">
      {t("chat:orchestration.drawer.pageIndicator", {
        page,
        total: totalPages,
      })}
    </span>
  );
}

interface PagerButtonProps {
  /** 到头的翻页按钮禁用；出错态里的「上一页」总能点，不传 */
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

/** 翻页按钮：可访问名就是显示文字；悬停跟随主题 */
function PagerButton({ disabled, onClick, children }: PagerButtonProps) {
  return (
    <Button
      variant="outline"
      size="sm"
      className={HOVER_CLASS}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
