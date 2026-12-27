// src-react/domains/ai/orchestration/components/graph-table.tsx
/**
 * 工作流列表表格（工作流列表第 1 批，设计 §5；取代退役的 GraphRow）。五列：名称 /
 * 节点 / 最近运行 / 启用 / 操作；批量管理模式下最左多一列复选框。
 * - 表头粘住：照 uitest 的 runs-table——裸 <table> + 表格基件的头 / 行 / 格。外框
 *   （TABLE_FRAME_CLASS）是真正的滚动容器（基件 <Table> 自带一层 overflow-auto
 *   包裹，粘住的表头要贴着真正的滚动容器，页面把高度链给到它）；粘住的表头要配
 *   分离边框模型，边框挂在单元格上。类名串都引 ui-classes 的常量。
 * - 平时整行不可点，只有名称进编辑器（按钮，键盘可达）；批量模式整行点击切换
 *   选中，名称退回文字，启用格与操作格是空格（列数不变）。
 * - 最近运行：状态徽标加开始时间；失败的原因挂在徽标的悬停上；最近一次成功且有节点
 *   降级过多一枚小标记（失败那次不出——与运行记录弹窗同口径）；没有还留着的运行记录
 *   显示「没有运行记录」（不说「未运行」——运行记录会被保留策略清掉）；远程主机显示
 *   「—」（服务端这次不返回最近运行）。
 * - 行 <tr data-testid="graph-row-<id>"> 是页面测试的钩子。
 * - 操作列的图标按钮常显（不做悬停才露出——触屏与键盘够不着）；远程主机不出
 *   「导出 JSON」（导出是本地文件系统能力，远程态门控）。
 */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Download, History, Play, Trash2 } from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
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
  localizeRunError,
} from "@/domains/ai/automation/lib/run-display";
import {
  BARE_TABLE_CLASS,
  STICKY_HEADER_CLASS,
  TABLE_BODY_ROW_BORDER_CLASS,
  TABLE_FRAME_CLASS,
  TABLE_HEAD_ROW_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";
import type { GraphLastRun, GraphRecord } from "../api/orchestration.api";
import { useGraphToggle } from "../hooks/use-graph-row-actions";
import { DegradedMarker, GraphRunStatusBadge } from "./graph-run-status";

/** 表格行的动作（页面给，全部以图为目标） */
export interface GraphRowActions {
  /** 名称 → 编辑器 */
  open: (graph: GraphRecord) => void;
  run: (graph: GraphRecord) => void;
  history: (graph: GraphRecord) => void;
  exportJson: (graph: GraphRecord) => void;
  remove: (graph: GraphRecord) => void;
}

export interface GraphTableProps {
  /** 已经过搜索过滤的图 */
  graphs: GraphRecord[];
  batchMode: boolean;
  selectedIds: Set<number>;
  /** 远程主机：最近运行一列显示「—」、不出「导出 JSON」 */
  remote: boolean;
  actions: GraphRowActions;
  onToggleSelect: (id: number) => void;
}

/** 行用到的那部分表格设置（GraphTableProps 去掉 graphs）：逐行原样传下去 */
type GraphTableSettings = Omit<GraphTableProps, "graphs">;

interface GraphTableRowProps {
  graph: GraphRecord;
  selected: boolean;
  table: GraphTableSettings;
}

/** 行里成组单元格的入参 */
interface GraphCellsProps {
  graph: GraphRecord;
  table: GraphTableSettings;
}

interface GraphSelectCellProps {
  graph: GraphRecord;
  selected: boolean;
  /** 切换这一行的选中（复选框与行点击共用） */
  onToggle: (id: number) => void;
}

interface GraphNameProps {
  graph: GraphRecord;
  /** 有它名称才是按钮（进编辑器）；批量模式下不给——整行点击是切换选中 */
  onOpen?: (graph: GraphRecord) => void;
}

interface GraphLastRunCellProps {
  lastRun?: GraphLastRun;
  remote: boolean;
}

interface GraphActionButtonProps {
  graph: GraphRecord;
  actions: GraphRowActions;
}

/** 随远程主机变化的按钮与格：「导出 JSON」只在本机出 */
interface GraphRemoteButtonProps extends GraphActionButtonProps {
  remote: boolean;
}

interface RowIconButtonProps {
  /** 悬停提示，同时是 aria-label */
  label: string;
  onClick: () => void;
  children: ReactNode;
}

/** 行内图标按钮的外观（自 GraphRow 原样搬来） */
const ROW_BUTTON_CLASS =
  "h-7 w-7 text-muted-foreground hover:bg-primary-subtle hover:text-primary";

/** 名称那一行的外观（按钮与文字同款：截断、左对齐） */
const NAME_TEXT_CLASS =
  "block max-w-full truncate text-left text-sm font-medium text-foreground";

/** 名称按钮多出来的：手型光标与「能点」的悬停提示——批量模式下名称只是文字，不给 */
const NAME_BUTTON_CLASS = `${NAME_TEXT_CLASS} cursor-pointer hover:text-primary hover:underline`;

/** 最近运行格在远程主机下的占位 */
const REMOTE_PLACEHOLDER = "—";

/** 表体行的类名：边框挂在单元格上；批量模式整行可点、选中的行有底色。非批量
 *  模式行不可点（只有名称能点）——压掉基件行的悬停底色（悬停高亮读作「能点」），
 *  修饰在前、常量在后，同凭据表 */
function rowClassName(batchMode: boolean, selected: boolean): string {
  if (!batchMode) {
    return cn("hover:bg-transparent", TABLE_BODY_ROW_BORDER_CLASS);
  }
  return cn(
    "cursor-pointer",
    selected && "bg-primary-subtle",
    TABLE_BODY_ROW_BORDER_CLASS,
  );
}

export default function GraphTable({ graphs, ...table }: GraphTableProps) {
  return (
    <div className={TABLE_FRAME_CLASS}>
      <table className={BARE_TABLE_CLASS}>
        <GraphTableHead batchMode={table.batchMode} />
        <TableBody>
          {graphs.map((graph) => (
            <GraphTableRow
              key={graph.id}
              graph={graph}
              selected={table.selectedIds.has(graph.id)}
              table={table}
            />
          ))}
        </TableBody>
      </table>
    </div>
  );
}

function GraphTableHead({ batchMode }: { batchMode: boolean }) {
  const { t } = useTranslation(["chat", "common"]);
  return (
    <TableHeader className={STICKY_HEADER_CLASS}>
      <TableRow className={TABLE_HEAD_ROW_CLASS}>
        {batchMode && <TableHead className="w-10" />}
        <TableHead>{t("chat:orchestration.list.colName")}</TableHead>
        <TableHead className="w-20">
          {t("chat:orchestration.list.colNodes")}
        </TableHead>
        <TableHead>{t("chat:orchestration.list.colLastRun")}</TableHead>
        <TableHead className="w-20">
          {t("chat:orchestration.list.colEnabled")}
        </TableHead>
        <TableHead className="w-36">{t("common:operation")}</TableHead>
      </TableRow>
    </TableHeader>
  );
}

function GraphTableRow({ graph, selected, table }: GraphTableRowProps) {
  const { batchMode } = table;
  return (
    <TableRow
      data-testid={`graph-row-${graph.id}`}
      className={rowClassName(batchMode, selected)}
      onClick={batchMode ? () => table.onToggleSelect(graph.id) : undefined}
    >
      {batchMode && (
        <GraphSelectCell
          graph={graph}
          selected={selected}
          onToggle={table.onToggleSelect}
        />
      )}
      <GraphInfoCells graph={graph} table={table} />
      <GraphControlCells graph={graph} table={table} />
    </TableRow>
  );
}

/** 批量模式的复选框格，整格都可点：停冒泡写在复选框自己身上（照退役的 GraphRow）
 *  ——点复选框只切换一次（不连行点击再切一次）；点格子其余的留白照常冒泡到行，
 *  由行点击切换选中 */
function GraphSelectCell({ graph, selected, onToggle }: GraphSelectCellProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <TableCell className="w-10">
      <Checkbox
        checked={selected}
        onCheckedChange={() => onToggle(graph.id)}
        onClick={(e) => e.stopPropagation()}
        aria-label={t("chat:orchestration.batchSelectRow", {
          name: graph.name,
        })}
      />
    </TableCell>
  );
}

/** 名称 / 节点 / 最近运行三格 */
function GraphInfoCells({ graph, table }: GraphCellsProps) {
  const onOpen = table.batchMode ? undefined : table.actions.open;
  return (
    <>
      <GraphTableNameCell graph={graph} onOpen={onOpen} />
      <GraphNodeCountCell graph={graph} />
      <GraphLastRunCell lastRun={graph.lastRun} remote={table.remote} />
    </>
  );
}

/** 启用格与操作格：批量模式下是两个空格（列数不变、行内操作不出） */
function GraphControlCells({ graph, table }: GraphCellsProps) {
  const { batchMode, remote, actions } = table;
  if (batchMode) {
    return (
      <>
        <TableCell />
        <TableCell />
      </>
    );
  }
  return (
    <>
      {/* 开关只是控件：落进表格必须包一层 <td>（直接挂在 <tr> 下是无效 HTML） */}
      <TableCell>
        <GraphEnableSwitch graph={graph} />
      </TableCell>
      <GraphActionsCell graph={graph} remote={remote} actions={actions} />
    </>
  );
}

/** 名称格：名称进编辑器；描述另起一行（没有描述不占行） */
function GraphTableNameCell({ graph, onOpen }: GraphNameProps) {
  return (
    <TableCell className="max-w-[360px]">
      <GraphNameText graph={graph} onOpen={onOpen} />
      {graph.description && (
        <p className="truncate text-xs text-muted-foreground">
          {graph.description}
        </p>
      )}
    </TableCell>
  );
}

/** 名称那一行：有 onOpen 是按钮（键盘可达，带「能点」的悬停提示），否则是纯文字 */
function GraphNameText({ graph, onOpen }: GraphNameProps) {
  if (!onOpen) {
    return <p className={NAME_TEXT_CLASS}>{graph.name}</p>;
  }
  return (
    <button
      type="button"
      className={NAME_BUTTON_CLASS}
      onClick={() => onOpen(graph)}
    >
      {graph.name}
    </button>
  );
}

function GraphNodeCountCell({ graph }: { graph: GraphRecord }) {
  const { t } = useTranslation(["chat"]);
  return (
    <TableCell className="text-muted-foreground tabular-nums">
      {t("chat:orchestration.nodeCount", { count: graph.nodeCount })}
    </TableCell>
  );
}

/** 最近运行格：远程「—」；没有还留着的运行记录「没有运行记录」；否则状态徽标加开始时间 */
function GraphLastRunCell({ lastRun, remote }: GraphLastRunCellProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <TableCell className="text-muted-foreground">
      {remote ? (
        REMOTE_PLACEHOLDER
      ) : lastRun ? (
        <div className="flex items-center gap-2">
          <LastRunBadges lastRun={lastRun} />
          <span className="whitespace-nowrap tabular-nums">
            {formatDateTime(lastRun.startedAt)}
          </span>
        </div>
      ) : (
        t("chat:orchestration.list.neverRun")
      )}
    </TableCell>
  );
}

/** 状态徽标（出错的原因挂在悬停上）与降级小标记（最近一次成功且有节点降级过才出
 *  ——与运行记录弹窗同口径：那边只在成功行的状态格里出，失败的那次看失败原因就够了） */
function LastRunBadges({ lastRun }: { lastRun: GraphLastRun }) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="flex items-center gap-1.5">
      <GraphRunStatusBadge
        status={lastRun.status}
        title={lastRun.error ? localizeRunError(lastRun.error, t) : undefined}
      />
      {lastRun.degraded && lastRun.status === "success" && (
        <DegradedMarker title={t("chat:orchestration.list.degradedHint")} />
      )}
    </div>
  );
}

/** 启用开关：checked 跟着库内值（切库成功后列表失效重取），不在本地先改 */
function GraphEnableSwitch({ graph }: { graph: GraphRecord }) {
  const { t } = useTranslation(["chat"]);
  const handleToggle = useGraphToggle(graph.id);
  return (
    <Switch
      checked={graph.enabled}
      onCheckedChange={handleToggle}
      aria-label={t("chat:orchestration.toggleEnabled")}
    />
  );
}

/** 操作格：右对齐一排常显的图标按钮 */
function GraphActionsCell({ graph, remote, actions }: GraphRemoteButtonProps) {
  return (
    <TableCell>
      <div className="flex items-center justify-end gap-0.5">
        <GraphRunButtons graph={graph} actions={actions} />
        <GraphExportButton graph={graph} remote={remote} actions={actions} />
        <GraphDeleteButton graph={graph} actions={actions} />
      </div>
    </TableCell>
  );
}

/** 运行与运行记录 */
function GraphRunButtons({ graph, actions }: GraphActionButtonProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <RowIconButton
        label={t("chat:orchestration.run")}
        onClick={() => actions.run(graph)}
      >
        <Play className="h-4 w-4" />
      </RowIconButton>
      <RowIconButton
        label={t("chat:orchestration.runHistory")}
        onClick={() => actions.history(graph)}
      >
        <History className="h-4 w-4" />
      </RowIconButton>
    </>
  );
}

/** 导出 JSON：远程主机不出（导出是本地文件系统能力） */
function GraphExportButton({ graph, remote, actions }: GraphRemoteButtonProps) {
  const { t } = useTranslation(["chat"]);
  if (remote) {
    return null;
  }
  return (
    <RowIconButton
      label={t("chat:orchestration.exportAction")}
      onClick={() => actions.exportJson(graph)}
    >
      <Download className="h-4 w-4" />
    </RowIconButton>
  );
}

/** 删除（确认框由页面出） */
function GraphDeleteButton({ graph, actions }: GraphActionButtonProps) {
  const { t } = useTranslation(["common"]);
  return (
    <RowIconButton
      label={t("common:delete")}
      onClick={() => actions.remove(graph)}
    >
      <Trash2 className="h-4 w-4" />
    </RowIconButton>
  );
}

/** 行内图标按钮：悬停提示包着图标按钮，可访问名即提示文案 */
function RowIconButton({ label, onClick, children }: RowIconButtonProps) {
  return (
    <IconTooltip label={label}>
      <Button
        variant="ghost"
        size="icon"
        className={ROW_BUTTON_CLASS}
        aria-label={label}
        onClick={onClick}
      >
        {children}
      </Button>
    </IconTooltip>
  );
}
