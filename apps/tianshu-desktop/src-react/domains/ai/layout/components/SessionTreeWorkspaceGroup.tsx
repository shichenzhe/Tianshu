// 从 SessionTreePanel.tsx 拆出（OM-S2 纯搬家，组件内部代码未改）。
import { memo } from "react";
import { useTranslation } from "react-i18next";

import { Folder, FolderOpen, Plus } from "lucide-react";

import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

import IconTooltip from "@/components/common/icon-tooltip";

import { type WorkspaceRecord } from "../../api/workspace.api";
import { type SessionRecord } from "../../api/session.api";

import WorkspaceMenu from "./WorkspaceMenu";

import { GroupBatchCheckbox } from "./SessionTreeGroupBatchCheckbox";
import { GroupShowMoreRow } from "./SessionTreeGroupShowMoreRow";
import { TaskTreeItem } from "./SessionTreeTaskTreeItem";
import type { FileWindowResource } from "../../file-window/model/resource";

interface WorkspaceGroupProps {
  workspace: WorkspaceRecord;
  collapsedGroup: boolean;
  sessions: SessionRecord[];
  /** 组收缩键（useSidebarExpand 持久化键） */
  groupKey: string;
  /** 组内可见条数（父级算好：默认 5 + 活跃保底扩档） */
  visibleCount: number;
  selectedSessionId: number | null;
  /** 批量管理：模式开关与选中集合（组复选框按组内可选集联动） */
  batchMode: boolean;
  batchSelectedIds: Set<number>;
  isStreaming: Record<string, boolean>;
  /** session→文件窗 resource 反向索引（主窗→文件窗跳转入口判定） */
  fileWindowSessions: Map<number, FileWindowResource>;
  onBatchToggleIds: (ids: number[], on: boolean) => void;
  /** 菜单「批量操作」入口：进入批量模式 */
  onBatchEnter: () => void;
  /** 以下回调均为稳定签名（分组/空间入参），跨 memo 边界引用不变 */
  onToggleGroup: (workspaceId: number) => void;
  onSelect: (sessionId: number) => void;
  /** 行内 + ：预选本空间跳「新建任务」详情页 */
  onCreateTask: (workspaceId: number) => void;
  onManageRename: (workspace: WorkspaceRecord) => void;
  onManageDelete: (workspace: WorkspaceRecord) => void;
  onManageBind: (workspaceId: number) => void;
  onManageUnbind: (workspace: WorkspaceRecord) => void;
  onImportTranscript?: (workspaceId: number) => void;
  onSessionRename: (session: SessionRecord) => void;
  onSessionDelete: (session: SessionRecord) => void;
  onSessionPin: (session: SessionRecord) => void;
  onSessionArchive: (session: SessionRecord) => void;
  onOpenFolder: (workspaceId: number) => void;
  /** 组尾「展开更多」：key + 当前渲染值（保底态继续步进）+ 组内总数 */
  onShowMore: (groupKey: string, current: number, total: number) => void;
  /** 组尾「收起」：回默认条数 */
  onCollapse: (groupKey: string) => void;
}

export const WorkspaceGroup = memo(function WorkspaceGroup({
  workspace,
  collapsedGroup,
  sessions,
  groupKey,
  visibleCount,
  selectedSessionId,
  batchMode,
  batchSelectedIds,
  isStreaming,
  fileWindowSessions,
  onBatchToggleIds,
  onBatchEnter,
  onToggleGroup,
  onSelect,
  onCreateTask,
  onManageRename,
  onManageDelete,
  onManageBind,
  onManageUnbind,
  onImportTranscript,
  onSessionRename,
  onSessionDelete,
  onSessionPin,
  onSessionArchive,
  onOpenFolder,
  onShowMore,
  onCollapse,
}: WorkspaceGroupProps) {
  const { t } = useTranslation(["chat", "common"]);
  // 批量模式不截断（可勾选集与可见行一致），否则按可见条数截断
  const shown = batchMode ? sessions : sessions.slice(0, visibleCount);

  return (
    // pl-1 轻缩进：与顶层「空间」标题保留微弱层级（任务行在其内再缩 ml-2）
    <div className="group/workspace mt-1 pl-1">
      <div className="sidebar-sticky-header flex items-center">
        {batchMode && (
          <GroupBatchCheckbox
            sessions={sessions}
            selectedSessionId={selectedSessionId}
            batchSelectedIds={batchSelectedIds}
            isStreaming={isStreaming}
            label={workspace.name}
            onToggleIds={onBatchToggleIds}
          />
        )}
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md py-1 pl-1 text-left text-sm text-foreground/90 hover:bg-primary-subtle/60"
          onClick={() => onToggleGroup(workspace.id)}
          title={workspace.name}
          aria-expanded={!collapsedGroup}
          aria-controls={`workspace-group-${workspace.id}`}
        >
          {/* 图标即折叠状态：闭合 Folder / 展开 FolderOpen（无箭头） */}
          {collapsedGroup ? (
            <Folder size={14} className="shrink-0 text-muted-foreground" />
          ) : (
            <FolderOpen size={14} className="shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">{workspace.name}</span>
        </button>
        {/* 悬停显现快捷钮（组头右缘）：操作「...」在左、新建任务 + 在右 */}
        <div className="absolute right-0 flex items-center opacity-0 transition-opacity group-hover/workspace:opacity-100 focus-within:opacity-100">
          <WorkspaceMenu
            disabled={false}
            workspace={workspace}
            onRename={() => onManageRename(workspace)}
            onDelete={() => onManageDelete(workspace)}
            onBindDirectory={() => onManageBind(workspace.id)}
            onUnbindDirectory={() => onManageUnbind(workspace)}
            onImportTranscript={() => onImportTranscript?.(workspace.id)}
          />
          <IconTooltip label={t("chat:sidebar.newTaskInWorkspace")} side="top">
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
              onClick={() => onCreateTask(workspace.id)}
              aria-label={t("chat:sidebar.newTaskInWorkspace")}
            >
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </IconTooltip>
        </div>
      </div>
      <div
        id={`workspace-group-${workspace.id}`}
        aria-hidden={collapsedGroup}
        className={cn(
          "ml-2 grid transition-[grid-template-rows] duration-[280ms] ease-[cubic-bezier(0.33,1,0.68,1)]",
          collapsedGroup && "invisible",
        )}
        style={{ gridTemplateRows: collapsedGroup ? "0fr" : "1fr" }}
      >
        <div className="min-h-0 overflow-hidden">
          {sessions.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {t("chat:sidebar.emptyTask")}
            </p>
          ) : (
            <>
              {shown.map((session) => (
                <TaskTreeItem
                  key={session.id}
                  session={session}
                  workspaceDirectoryPath={workspace.directoryPath}
                  workspaceId={workspace.id}
                  selected={session.id === selectedSessionId}
                  fileWindowResource={fileWindowSessions.get(session.id)}
                  batchMode={batchMode}
                  batchChecked={batchSelectedIds.has(session.id)}
                  batchDisabled={
                    session.id === selectedSessionId ||
                    Boolean(isStreaming[session.id])
                  }
                  onBatchToggle={onBatchToggleIds}
                  onBatchEnter={onBatchEnter}
                  onSelect={onSelect}
                  onRename={onSessionRename}
                  onDelete={onSessionDelete}
                  onPin={onSessionPin}
                  onArchive={onSessionArchive}
                  onOpenFolder={onOpenFolder}
                />
              ))}
              {!batchMode && (
                <GroupShowMoreRow
                  groupKey={groupKey}
                  visibleCount={visibleCount}
                  total={sessions.length}
                  onShowMore={onShowMore}
                  onCollapse={onCollapse}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
});
