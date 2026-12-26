/**
 * 运行抽屉右栏的节点清单（工作流列表第 2 批）：一行一个节点、按图的顺序——状态圆点、
 * 名称、耗时（结束后才有；运行中的行不出）、状态词。纯展示件：行由 lib/run-progress
 * 的 progressRowsOf 算好传进来，这里不取数、不订阅事件。圆点与名称的取色引
 * lib/trace-degrade 的两张表（轨迹视图与运行详情的步骤日志共用同一份主题色）；清单独有
 * 的三个状态表里没有，在这里补——运行中的圆点与成功同是主题色、加脉冲（画布上执行中的
 * 节点也是主题色脉冲描边，globals.css 的 node-running），名称用前景色；未开始 / 未执行
 * 的圆点浅灰、名称用前景色。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import {
  formatDuration,
  runStatusKey,
} from "@/domains/ai/automation/lib/run-display";
import type { ProgressRow, ProgressStatus } from "../lib/run-progress";
import { DOT_CLASSES, TEXT_CLASSES } from "../lib/trace-degrade";

/** 圆点取色：轨迹色调表（成功 / 失败 / 跳过 / 挂起 / 降级）+ 清单独有的三个状态 */
const DOT_CLASS: Record<ProgressStatus, string> = {
  ...DOT_CLASSES,
  running: "bg-primary animate-pulse",
  pending: "bg-muted-foreground/30",
  notRun: "bg-muted-foreground/30",
};

/** 名称文字色：轨迹的取色表 + 清单独有的三个状态（都用前景色） */
const TEXT_CLASS: Record<ProgressStatus, string> = {
  ...TEXT_CLASSES,
  running: "text-foreground",
  pending: "text-foreground",
  notRun: "text-foreground",
};

/** 清单独有的两个状态词的文案键 */
const OWN_STATUS_KEYS: Partial<Record<ProgressStatus, string>> = {
  pending: "chat:orchestration.drawer.nodePending",
  notRun: "chat:orchestration.drawer.nodeNotRun",
};

/** 状态词的文案键：四态与降级沿用运行记录的状态词（chat:automation.runs.status*），
 *  「未开始」「未执行」是新键 */
export function progressStatusKey(status: ProgressStatus): string {
  return OWN_STATUS_KEYS[status] ?? runStatusKey(status);
}

interface ProgressRowItemProps {
  row: ProgressRow;
  /** 状态词（已译） */
  label: string;
}

interface GraphRunProgressProps {
  /** 进度行（lib/run-progress 的 progressRowsOf 产出，图的顺序） */
  rows: ProgressRow[];
}

/** 进度清单：一行一个节点（图的顺序），<ul> 里每行一个 <li data-status> */
export function GraphRunProgress({ rows }: GraphRunProgressProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <ul className="flex flex-col gap-1">
      {rows.map((row, index) => (
        <ProgressRowItem
          key={`${row.id}-${index}`}
          row={row}
          label={t(progressStatusKey(row.status))}
        />
      ))}
    </ul>
  );
}

/** 一行：状态圆点、名称、耗时（运行中的行不出）、状态词 */
function ProgressRowItem({ row, label }: ProgressRowItemProps) {
  const showDuration = row.durationMs !== undefined && row.status !== "running";
  return (
    <li data-status={row.status} className="flex items-center gap-2 text-sm">
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${DOT_CLASS[row.status]}`}
      />
      <span className={TEXT_CLASS[row.status]}>{row.name}</span>
      {showDuration && (
        <span className="text-xs text-muted-foreground tabular-nums">
          {formatDuration(row.durationMs)}
        </span>
      )}
      <span className="text-xs text-muted-foreground">{label}</span>
    </li>
  );
}
