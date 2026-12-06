// 从 SessionTreePanel.tsx 拆出（OM-S2 纯搬家，组件内部代码未改）。

import { Checkbox } from "@/components/ui/checkbox";

import { type SessionRecord } from "../../api/session.api";

interface GroupBatchCheckboxProps {
  sessions: SessionRecord[];
  selectedSessionId: number | null;
  batchSelectedIds: Set<number>;
  isStreaming: Record<string, boolean>;
  /** 组名（复选框无障碍标签） */
  label: string;
  onToggleIds: (ids: number[], on: boolean) => void;
}

/** 组级批量复选框（空间/项目组共用）：勾选=组内可选会话全选，半选=部分（PRD 3.1） */
export function GroupBatchCheckbox({
  sessions,
  selectedSessionId,
  batchSelectedIds,
  isStreaming,
  label,
  onToggleIds,
}: GroupBatchCheckboxProps) {
  const selectableIds = sessions
    .filter((s) => s.id !== selectedSessionId && !isStreaming[s.id])
    .map((s) => s.id);
  const selectedCount = selectableIds.filter((id) =>
    batchSelectedIds.has(id),
  ).length;
  const checked: boolean | "indeterminate" =
    selectableIds.length > 0 && selectedCount === selectableIds.length
      ? true
      : selectedCount > 0
        ? "indeterminate"
        : false;
  return (
    <Checkbox
      checked={checked}
      onCheckedChange={() =>
        onToggleIds(selectableIds, selectedCount !== selectableIds.length)
      }
      disabled={selectableIds.length === 0}
      aria-label={label}
      className="mr-1.5 shrink-0"
    />
  );
}
