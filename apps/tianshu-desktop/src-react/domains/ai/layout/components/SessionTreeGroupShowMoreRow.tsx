// 从 SessionTreePanel.tsx 拆出（OM-S2 纯搬家，组件内部代码未改）。
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Share2,
  SquareArrowOutUpRight,
  Trash2,
} from "lucide-react";

import { getDateFnsLocale } from "@/i18n";
import { cn } from "@/lib/utils";
import { invoke } from "@/lib/ipc";
import { useUserStore } from "@/domains/user/store/user.store";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import IconTooltip from "@/components/common/icon-tooltip";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import WorkspaceApi, { type WorkspaceRecord } from "../../api/workspace.api";
import SessionApi, { type SessionRecord } from "../../api/session.api";
import ProjectApi from "@/domains/project/api/project.api";
import {
  canCollapseVisible,
  filterSessionsByTime,
  projectSessionGroups,
  remainingVisible,
  sortSessions,
  splitArchived,
  unreadBadgeText,
} from "../../chat/lib/session-list";
import { mapIpcError } from "../../chat/lib/error-message";
import { bindWorkspaceDirectory } from "../../chat/lib/workspace-actions";
import {
  createRemoteSessionAndSelect,
  deriveCurrentWorkspaceId,
} from "../../chat/lib/session-actions";
import { useNewTaskStore } from "@/domains/ai/new-task/store/new-task-store";
import {
  projectGroupKey,
  spaceGroupKey,
  useSidebarExpand,
} from "../hooks/use-sidebar-expand";
import { useHostStore } from "../../host-routing/host.store";
import { useChatStore } from "../../chat/store/chat.store";
import { useAiUiStore } from "../../store/ai-ui.store";
import { sessionResourceIndex } from "../../file-window/lib/session-map";
import type { FileWindowResource } from "../../file-window/model/resource";
import UnbindDirectoryDialog from "../../chat/components/UnbindDirectoryDialog";
import BindAppDialog from "../../apps/components/BindAppDialog";
import BatchActionBar from "./BatchActionBar";
import WorkspaceMenu from "./WorkspaceMenu";
import RunSessionGroup from "./run-session-group";
import { AutomationApi } from "../../automation/api/automation.api";
import { excludeRunSessions } from "../../automation/lib/run-group-view";


interface GroupShowMoreRowProps {
  groupKey: string;
  visibleCount: number;
  total: number;
  onShowMore: (groupKey: string, current: number, total: number) => void;
  onCollapse: (groupKey: string) => void;
}

/** 组尾「展开更多 (N)/收起」行（样式基于 WorkBuddy ShowMoreButton，
 *  布局定制为整行水平居中）：展开（N=剩余条数，点击当前值 +20 步进
 *  封顶总数）与收起（回默认 5）并排、竖线分隔，纯文字 12px/600、
 *  hover 仅文字变色无背景。剩余 >0 显示展开；已展开超默认显示收起；
 *  皆无不渲染。批量模式由调用方不渲染（组内全量平铺）。两钮均带
 *  Tooltip 冒泡提示（步进/收起语义） */
export function GroupShowMoreRow({
  groupKey,
  visibleCount,
  total,
  onShowMore,
  onCollapse,
}: GroupShowMoreRowProps) {
  const { t } = useTranslation(["chat"]);
  const remaining = remainingVisible(visibleCount, total);
  const canCollapse = canCollapseVisible(visibleCount, total);
  if (remaining <= 0 && !canCollapse) {
    return null;
  }
  return (
    <div className="flex items-center justify-center py-0.5">
      {remaining > 0 && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="flex items-center rounded-lg py-1.5 pl-3 pr-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
                onClick={() => onShowMore(groupKey, visibleCount, total)}
              >
                {t("chat:sidebar.showMore", { count: remaining })}
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {t("chat:sidebar.showMoreTooltip")}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {canCollapse && (
        <>
          {remaining > 0 && <span className="mr-2 h-3 w-px bg-border" />}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="flex items-center rounded-lg py-1.5 pl-2 pr-3 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
                  onClick={() => onCollapse(groupKey)}
                >
                  {t("chat:sidebar.showLess")}
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {t("chat:sidebar.showLessTooltip")}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </>
      )}
    </div>
  );
}

/** 单空间分组：标题行（折叠钮 + 空间名 + 悬停 +/...）+ 任务列表。
 *  memo：父级悬停/折叠/对话框等状态变化不重渲染全部分组（回调 props
 *  均为稳定签名，见 TaskTreeItemProps 注释）；折叠为 grid-rows 高度过渡
 *  （WorkBuddy cr-collapse 同款 280ms cubic-bezier(0.33,1,0.68,1)），
 *  内容常驻 DOM、折叠态 0 高度 + invisible 断交互；标题行吸顶
 *  （sidebar-sticky-header，sticky 亦是 positioned——absolute 悬停钮
 *  以其为包含块）；组内收缩默认 5 条（批量模式全量平铺——勾选集
 *  与显示一致），组尾「展开更多 (N)/收起」 */
