// 从 SessionTreePanel.tsx 拆出（OM-S2 纯搬家，组件内部代码未改）。
import { memo } from "react";
import { useTranslation } from "react-i18next";

import {
  ChevronDown,
  ChevronRight,
  FolderKanban,
  MoreHorizontal,
  Pencil,
  Plus,
  SquareArrowOutUpRight,
  Trash2,
} from "lucide-react";

import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import IconTooltip from "@/components/common/icon-tooltip";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { type SessionRecord } from "../../api/session.api";

import { GroupBatchCheckbox } from "./SessionTreeGroupBatchCheckbox";
import { GroupShowMoreRow } from "./SessionTreeGroupShowMoreRow";
import { TaskTreeItem } from "./SessionTreeTaskTreeItem";
import type { FileWindowResource } from "../../file-window/model/resource";

interface ProjectGroupProps {
  projectId: number;
  /** 组名（项目名；已删/查询未就绪时为兜底文案，由父组件解析） */
  name: string;
  collapsedGroup: boolean;
  sessions: SessionRecord[];
  /** 组收缩键（useSidebar-expand 持久化键） */
  groupKey: string;
  /** 组内可见条数（父级算好：默认 5 + 活跃保底扩档） */
  visibleCount: number;
  selectedSessionId: number | null;
  batchMode: boolean;
  batchSelectedIds: Set<number>;
  isStreaming: Record<string, boolean>;
  /** session→文件窗 resource 反向索引（主窗→文件窗跳转入口判定） */
  fileWindowSessions: Map<number, FileWindowResource>;
  onBatchToggleIds: (ids: number[], on: boolean) => void;
  /** 菜单「批量操作」入口：进入批量模式 */
  onBatchEnter: () => void;
  onToggleGroup: (projectId: number) => void;
  /** ⋯ 菜单「进入项目」→ 项目页 */
  onOpenProject: () => void;
  /** 组头 + ：跳项目详情任务页签（新建任务入口在项目域） */
  onCreateTask: (projectId: number) => void;
  /** ⋯ 菜单「重命名项目」：打开对话框 */
  onRenameProject: (projectId: number, name: string) => void;
  /** ⋯ 菜单「删除项目」：打开级联删除确认框 */
  onDeleteProject: (projectId: number, name: string) => void;
  onSelect: (sessionId: number) => void;
  onSessionRename: (session: SessionRecord) => void;
  onSessionDelete: (session: SessionRecord) => void;
  onSessionPin: (session: SessionRecord) => void;
  onSessionArchive: (session: SessionRecord) => void;
  /** 组尾「展开更多」：key + 当前渲染值 + 组内总数 */
  onShowMore: (groupKey: string, current: number, total: number) => void;
  /** 组尾「收起」：回默认条数 */
  onCollapse: (groupKey: string) => void;
}

/**
 * 项目分组（一期会话统一 D4）：与空间组同构可折叠（组名区整块点击
 * 展开/收缩），行操作复用 TaskTreeItem；悬停快捷钮 [⋯][+]——⋯ 菜单
 * （进入项目/重命名/删除）、+ 跳项目详情任务页签（新建任务入口在
 * 项目域）；标题行吸顶 + 组内收缩与空间组同构
 */
export const ProjectGroup = memo(function ProjectGroup({
  projectId,
  name,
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
  onOpenProject,
  onCreateTask,
  onRenameProject,
  onDeleteProject,
  onSelect,
  onSessionRename,
  onSessionDelete,
  onSessionPin,
  onSessionArchive,
  onShowMore,
  onCollapse,
}: ProjectGroupProps) {
  const { t } = useTranslation(["chat", "common", "project"]);
  // 批量模式不截断（可勾选集与可见行一致）
  const shown = batchMode ? sessions : sessions.slice(0, visibleCount);
  return (
    <div className="group/project mt-1 pl-1">
      <div className="sidebar-sticky-header flex items-center">
        {batchMode && (
          <GroupBatchCheckbox
            sessions={sessions}
            selectedSessionId={selectedSessionId}
            batchSelectedIds={batchSelectedIds}
            isStreaming={isStreaming}
            label={name}
            onToggleIds={onBatchToggleIds}
          />
        )}
        {/* 组名区整块点击折叠/展开（与空间组同构）；进项目页入口在 ⋯ 菜单 */}
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md py-1 pl-1 text-left text-sm text-foreground/90 hover:bg-primary-subtle/60"
          onClick={() => onToggleGroup(projectId)}
          aria-expanded={!collapsedGroup}
          aria-controls={`project-group-${projectId}`}
        >
          <FolderKanban
            size={14}
            className="shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="truncate">{name}</span>
          {/* 折叠箭头随名称右侧（与空间组左侧箭头样式互异） */}
          {collapsedGroup ? (
            <ChevronRight
              size={14}
              className="shrink-0 text-muted-foreground"
            />
          ) : (
            <ChevronDown size={14} className="shrink-0 text-muted-foreground" />
          )}
        </button>
        {/* 悬停显现快捷钮（组头右缘）：⋯ 操作在左、+ 新建在右（与空间组同构） */}
        <div className="absolute right-0 flex items-center opacity-0 transition-opacity group-hover/project:opacity-100 focus-within:opacity-100">
          <DropdownMenu>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid="project-more-trigger"
                      className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
                      aria-label={t("common:more")}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="top">{t("common:more")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <DropdownMenuContent
              align="end"
              className="border border-border/50 rounded-lg shadow-lg"
            >
              <DropdownMenuItem onClick={onOpenProject}>
                <SquareArrowOutUpRight className="mr-2 h-4 w-4" />
                {t("project:sidebar.enterProject")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onRenameProject(projectId, name)}
              >
                <Pencil className="mr-2 h-4 w-4" />
                {t("project:hub.menuRename")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => onDeleteProject(projectId, name)}
                className="text-destructive focus:text-destructive"
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {t("project:hub.menuDelete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <IconTooltip label={t("project:sidebar.newTaskInProject")} side="top">
            <Button
              variant="ghost"
              size="sm"
              data-testid="project-new-session"
              className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
              onClick={() => onCreateTask(projectId)}
              aria-label={t("project:sidebar.newTaskInProject")}
            >
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </IconTooltip>
        </div>
      </div>
      <div
        id={`project-group-${projectId}`}
        aria-hidden={collapsedGroup}
        className={cn(
          "ml-2 grid transition-[grid-template-rows] duration-[280ms] ease-[cubic-bezier(0.33,1,0.68,1)]",
          collapsedGroup && "invisible",
        )}
        style={{ gridTemplateRows: collapsedGroup ? "0fr" : "1fr" }}
      >
        <div className="min-h-0 overflow-hidden">
          {shown.map((session) => (
            <TaskTreeItem
              key={session.id}
              session={session}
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
        </div>
      </div>
    </div>
  );
});
