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
 * - 团队共享面（工作流团队共享批 Task 7，设计 §7.2；裁定 P-14）：页面给了 team 且不在
 *   远程主机时——镜像行（有 centralId）的名称旁出「来自中心」小标记；操作格多一颗
 *   「团队共享」下拉（⋯），菜单项按行的镜像状态显隐：纯本地只有「发布到团队」；
 *   镜像行有「中心版本历史」，本地有改加「同步到团队」、中心有更新加「拉取更新」。
 *   四个处理函数都是可选的（Task 9 起页面经 hooks/use-graph-team-face 全部接上：中心
 *   版本历史接到中心版本链对话框）；没给时菜单项禁用。
 *   状态是本地数据（三列镜像 + 本地 version），标记与菜单的显隐
 *   不依赖连接与能力；没连接 / 旧服务端只在动作那一刻由页面 toast。镜像状态行表不可用时
 *   （裁定 P-59）「发布到团队」禁用并说明原因；某一行的拉取更新在途时它的「⋯」转圈。
 */
import { useRef, type JSX, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import {
  CloudDownload,
  CloudUpload,
  Download,
  History,
  Loader2,
  MoreHorizontal,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import type { ReturnFocusTarget } from "@/domains/ai/uitest/hooks/use-return-focus";
import { POPOVER_CLASS } from "@/domains/ai/uitest/components/ui-classes";
import {
  BARE_TABLE_CLASS,
  STICKY_HEADER_CLASS,
  TABLE_BODY_ROW_BORDER_CLASS,
  TABLE_FRAME_CLASS,
  TABLE_HEAD_ROW_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";
import type { GraphLastRun, GraphRecord } from "../api/orchestration.api";
import type { GraphTeamLibraryState } from "../api/graph-team-library.api";
import { useGraphToggle } from "../hooks/use-graph-row-actions";
import { DegradedMarker, GraphRunStatusBadge } from "./graph-run-status";
import { TEAM_KEYS } from "../lib/graph-team-messages";

/** 表格行的动作（页面给，全部以图为目标） */
export interface GraphRowActions {
  /** 名称 → 编辑器 */
  open: (graph: GraphRecord) => void;
  run: (graph: GraphRecord) => void;
  history: (graph: GraphRecord) => void;
  exportJson: (graph: GraphRecord) => void;
  remove: (graph: GraphRecord) => void;
}

/** 行菜单打开对话框时的附带项：关框后焦点还给谁（经菜单项打开的对话框要显式给「⋯」触发器） */
export interface GraphRowMenuOpenOptions {
  returnFocusTo?: ReturnFocusTarget;
}

/** 团队共享面（本地主机才给，页面经 GraphTableProps.team 传） */
export interface GraphTableTeamProps {
  /** 某一行的镜像状态（local = 纯本地） */
  stateOf: (graphId: number) => GraphTeamLibraryState;
  /** 「发布到团队」（纯本地行） */
  onPublish: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) => void;
  /** 「同步到团队」（本地有改 / 两边都改）——同步流（hooks/use-graph-team-sync）；没给时菜单项禁用 */
  onSync?: (graph: GraphRecord, options?: GraphRowMenuOpenOptions) => void;
  /** 「拉取更新」（中心有更新 / 两边都改）——hooks/use-graph-team-pull-update；没给时菜单项禁用 */
  onPullUpdate?: (
    graph: GraphRecord,
    options?: GraphRowMenuOpenOptions,
  ) => void;
  /** 「中心版本历史」（镜像行）——hooks/use-graph-team-face 的 centralVersions.open
   *  （中心版本链对话框）；没给时菜单项禁用 */
  onCentralVersions?: (
    graph: GraphRecord,
    options?: GraphRowMenuOpenOptions,
  ) => void;
  /** 团队连接清单还在读：「⋯」触发器禁用（此刻点了只能说「没连接」，是误导） */
  loading: boolean;
  /** 镜像状态行表在不在手（裁定 P-59）：不可用时「发布到团队」禁用（每一行都可能是镜像——
   *  现在发布会被主进程按码拒绝），原因走 title / aria-disabled */
  mirrorStatusKnown: boolean;
  /** 在途的拉取更新是哪一张图（只有它的「⋯」转圈 + aria-busy）；没有在途 null */
  pullingGraphId: number | null;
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
  /** 团队共享面：给了（且不在远程主机）才出「来自中心」标记与「团队共享」行菜单 */
  team?: GraphTableTeamProps;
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
  const hasTeam = table.team !== undefined;
  return (
    <div className={TABLE_FRAME_CLASS}>
      <table className={BARE_TABLE_CLASS}>
        <GraphTableHead batchMode={table.batchMode} hasTeam={hasTeam} />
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

interface GraphTableHeadProps {
  batchMode: boolean;
  /** 有团队共享面（本地主机）：操作列放宽一档（五颗图标按钮） */
  hasTeam: boolean;
}

function GraphTableHead({ batchMode, hasTeam }: GraphTableHeadProps) {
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
        <OperationHead hasTeam={hasTeam} />
      </TableRow>
    </TableHeader>
  );
}

/** 操作列的表头：宽度随行内按钮数变 */
function OperationHead({ hasTeam }: { hasTeam: boolean }): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <TableHead className={hasTeam ? "w-44" : "w-36"}>
      {t("common:operation")}
    </TableHead>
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
      <GraphTableNameCell graph={graph} onOpen={onOpen} team={table.team} />
      <GraphNodeCountCell graph={graph} />
      <GraphLastRunCell lastRun={graph.lastRun} remote={table.remote} />
    </>
  );
}

/** 批量模式下启用格与操作格是两个空格（列数不变、行内操作不出） */
const EMPTY_CONTROL_CELLS = (
  <>
    <TableCell />
    <TableCell />
  </>
);

/** 启用格与操作格：批量模式下是两个空格 */
function GraphControlCells({ graph, table }: GraphCellsProps) {
  if (table.batchMode) {
    return EMPTY_CONTROL_CELLS;
  }
  return (
    <>
      {/* 开关只是控件：落进表格必须包一层 <td>（直接挂在 <tr> 下是无效 HTML） */}
      <TableCell>
        <GraphEnableSwitch graph={graph} />
      </TableCell>
      <GraphActionsCell
        graph={graph}
        remote={table.remote}
        actions={table.actions}
        team={table.team}
      />
    </>
  );
}

/** 名称格：名称进编辑器，镜像行名称旁带「来自中心」小标记；描述另起一行（没有描述不占行） */
function GraphTableNameCell({
  graph,
  onOpen,
  team,
}: GraphNameProps & { team?: GraphTableTeamProps }) {
  const mirror = team !== undefined && team.stateOf(graph.id) !== "local";
  return (
    <TableCell className="max-w-[360px]">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0">
          <GraphNameText graph={graph} onOpen={onOpen} />
        </div>
        {mirror && <CentralBadge graphId={graph.id} />}
      </div>
      <GraphDescription graph={graph} />
    </TableCell>
  );
}

/** 描述一行（没有描述不占行） */
function GraphDescription({ graph }: { graph: GraphRecord }) {
  if (!graph.description) {
    return null;
  }
  return (
    <p className="truncate text-xs text-muted-foreground">
      {graph.description}
    </p>
  );
}

/** 「来自中心」小标记：主题色（secondary），纯数据面的提示不抢眼 */
function CentralBadge({ graphId }: { graphId: number }) {
  const { t } = useTranslation(["chat"]);
  return (
    <span
      data-testid={`graph-central-badge-${graphId}`}
      className={cn(
        badgeVariants({ variant: "secondary" }),
        "shrink-0 font-normal",
      )}
    >
      {t(`${TEAM_KEYS}.centralBadge`)}
    </span>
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

/** 操作格：右对齐一排常显的图标按钮；本地主机且有团队共享面时末尾多一颗「团队共享」下拉 */
function GraphActionsCell({
  graph,
  remote,
  actions,
  team,
}: GraphRemoteButtonProps & Pick<GraphTableProps, "team">) {
  return (
    <TableCell>
      <div className="flex items-center justify-end gap-0.5">
        <GraphRunButtons graph={graph} actions={actions} />
        <GraphExportButton graph={graph} remote={remote} actions={actions} />
        <GraphDeleteButton graph={graph} actions={actions} />
        {team && !remote && <GraphTeamMenu graph={graph} team={team} />}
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

// ---- 团队共享 ----

type GraphRowHandler = NonNullable<GraphTableTeamProps["onSync"]>;

/** 镜像行菜单项的键（文案键同这里的键名；React key 也用它，不随文案变） */
const MIRROR_ITEM_ICONS = {
  menuSync: <RefreshCw aria-hidden="true" />,
  menuPullUpdate: <CloudDownload aria-hidden="true" />,
  menuCentralVersions: <History aria-hidden="true" />,
};

type MirrorItemKey = keyof typeof MIRROR_ITEM_ICONS;

/** 镜像行的一个菜单项：图标 + 文案 + 处理函数（没给 = 这个入口没接线，禁用） */
interface MirrorItem {
  key: MirrorItemKey;
  icon: ReactNode;
  label: string;
  handler: GraphRowHandler | undefined;
}

interface TeamMenuItemsProps {
  graph: GraphRecord;
  team: GraphTableTeamProps;
  /** 「⋯」触发器：经菜单项打开的对话框关框后焦点还给它 */
  returnFocusTo: ReturnFocusTarget;
}

interface GraphTeamMenuProps {
  graph: GraphRecord;
  team: GraphTableTeamProps;
}

/** 「团队共享」下拉（裁定 P-14）：触发器是「⋯」图标按钮（悬停提示即可访问名）。ref 挂在
 *  DropdownMenuTrigger 上（Radix 把它与自己的 triggerRef 合并，asChild 再转给按钮），入口经
 *  options.returnFocusTo 带走。连接清单还在读时触发器禁用（team.loading）——此刻点了只能
 *  被 toast「没连接」，是误导。这一行的拉取更新在途时触发器转圈 + aria-busy（不禁用——
 *  确认框 / 结果框关框后要把焦点还给它） */
function GraphTeamMenu({ graph, team }: GraphTeamMenuProps) {
  const { t } = useTranslation(["chat"]);
  const label = t(`${TEAM_KEYS}.menu`);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pulling = team.pullingGraphId === graph.id;
  return (
    <DropdownMenu>
      <TeamMenuTrigger
        label={label}
        triggerRef={triggerRef}
        disabled={team.loading}
        pulling={pulling}
      />
      <DropdownMenuContent align="end" className={POPOVER_CLASS}>
        <TeamMenuItems graph={graph} team={team} returnFocusTo={triggerRef} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface TeamMenuTriggerProps {
  label: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  /** 这一行有拉取更新在途：图标换成转圈 */
  pulling: boolean;
}

/** 「⋯」触发器。disabled 给 DropdownMenuTrigger 本身：Radix 按 it 短路 pointerdown /
 *  keydown 处理，并经 asChild 把它落到按钮上 */
function TeamMenuTrigger(props: TeamMenuTriggerProps) {
  const { label, triggerRef, disabled, pulling } = props;
  return (
    <IconTooltip label={label}>
      <DropdownMenuTrigger asChild ref={triggerRef} disabled={disabled}>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={ROW_BUTTON_CLASS}
          aria-label={label}
          aria-busy={pulling || undefined}
        >
          {pulling ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <MoreHorizontal className="h-4 w-4" />
          )}
        </Button>
      </DropdownMenuTrigger>
    </IconTooltip>
  );
}

/** 纯本地行的菜单：只有「发布到团队」（已接线）；镜像状态不可用时禁用并说明原因 */
function PublishMenuItem(props: TeamMenuItemsProps): JSX.Element {
  const { graph, team, returnFocusTo } = props;
  const { t } = useTranslation(["chat"]);
  return (
    <TeamMenuItem
      icon={<CloudUpload aria-hidden="true" />}
      label={t(`${TEAM_KEYS}.menuPublish`)}
      disabledReason={
        team.mirrorStatusKnown
          ? undefined
          : t(`${TEAM_KEYS}.publish.statusUnavailable`)
      }
      onSelect={() => team.onPublish(graph, { returnFocusTo })}
    />
  );
}

/** 菜单项按行的镜像状态分派：纯本地行只有「发布到团队」；镜像行走 mirrorItems */
function TeamMenuItems(props: TeamMenuItemsProps): JSX.Element {
  const { graph, team, returnFocusTo } = props;
  const { t } = useTranslation(["chat"]);
  const state = team.stateOf(graph.id);
  if (state === "local") {
    return <PublishMenuItem {...props} />;
  }
  const items = mirrorItems({ ...props, state, t });
  return (
    <MirrorMenuItems
      items={items}
      graph={graph}
      returnFocusTo={returnFocusTo}
    />
  );
}

/** mirrorItems 的入参：菜单项的 props + 行状态 + 文案函数 */
type MirrorItemsInput = TeamMenuItemsProps & {
  state: GraphTeamLibraryState;
  t: TFunction;
};

/** 镜像行的一个菜单项：图标与文案都按键取 */
function mirrorItem(
  t: TFunction,
  key: MirrorItemKey,
  handler: GraphRowHandler | undefined,
): MirrorItem {
  return {
    key,
    icon: MIRROR_ITEM_ICONS[key],
    label: t(`${TEAM_KEYS}.${key}`),
    handler,
  };
}

/** 镜像行的菜单项：本地有改 →「同步到团队」；中心有更新 →「拉取更新」；都有「中心版本历史」
 *  （排最后）。处理函数都是可选的——没给时菜单项禁用 */
function mirrorItems({ state, team, t }: MirrorItemsInput): MirrorItem[] {
  const sync = state === "localChanged" || state === "diverged";
  const pull = state === "centralAhead" || state === "diverged";
  return [
    sync && mirrorItem(t, "menuSync", team.onSync),
    pull && mirrorItem(t, "menuPullUpdate", team.onPullUpdate),
    mirrorItem(t, "menuCentralVersions", team.onCentralVersions),
  ].filter((item): item is MirrorItem => item !== false);
}

type MirrorMenuItemsProps = { items: MirrorItem[] } & Pick<
  TeamMenuItemsProps,
  "graph" | "returnFocusTo"
>;

function MirrorMenuItems({
  items,
  graph,
  returnFocusTo,
}: MirrorMenuItemsProps): JSX.Element {
  return (
    <>
      {items.map((item) => (
        <TeamMenuItem
          key={item.key}
          icon={item.icon}
          label={item.label}
          disabled={item.handler === undefined}
          onSelect={() => item.handler?.(graph, { returnFocusTo })}
        />
      ))}
    </>
  );
}

/** 菜单里的一项：图标 + 文案；没接线的入口禁用（Radix 的 disabled：键盘跳过、点了不选）。
 *  disabledReason 是另一种「禁用」——条目仍可聚焦 / 可悬停，aria-disabled + title 说明原因，
 *  点了不选、只把原因 toast 出来（键盘用户按 Enter 也听得到原因） */
function TeamMenuItem({
  icon,
  label,
  onSelect,
  disabled = false,
  disabledReason,
}: {
  icon: ReactNode;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  if (disabledReason !== undefined) {
    return (
      <DropdownMenuItem
        className="opacity-50"
        aria-disabled="true"
        title={disabledReason}
        onSelect={(event) => {
          event.preventDefault();
          toast.error(disabledReason);
        }}
      >
        {icon}
        {label}
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuItem onSelect={onSelect} disabled={disabled}>
      {icon}
      {label}
    </DropdownMenuItem>
  );
}
