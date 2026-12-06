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
import { ArchivedSessionRow } from "./SessionTreeArchivedSessionRow";


interface ArchivedGroupProps {
  sessions: SessionRecord[];
  selectedSessionId: number | null;
  onSelect: (sessionId: number) => void;
  onUnarchive: (sessionId: number) => void;
}

/** 已归档分组：默认收起（state 本地），grid-rows 折叠动画与空间/项目组同款 */
export function ArchivedGroup({
  sessions,
  selectedSessionId,
  onSelect,
  onUnarchive,
}: ArchivedGroupProps) {
  const { t } = useTranslation(["chat"]);
  const [open, setOpen] = useState(false);
  return (
    <div className="group/archived mt-2 border-t border-border/50 pt-1">
      <button
        type="button"
        className="sidebar-sticky-header flex w-full items-center gap-1 rounded-md px-1 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls="archived-group"
      >
        {open ? (
          <ChevronDown size={14} className="shrink-0" />
        ) : (
          <ChevronRight size={14} className="shrink-0" />
        )}
        <Archive className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">
          {t("chat:sidebar.archivedGroup")} ({sessions.length})
        </span>
      </button>
      <div
        id="archived-group"
        aria-hidden={!open}
        className={cn(
          "ml-2 grid transition-[grid-template-rows] duration-[280ms] ease-[cubic-bezier(0.33,1,0.68,1)]",
          !open && "invisible",
        )}
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
      >
        <div className="min-h-0 overflow-hidden">
          {sessions.map((session) => (
            <ArchivedSessionRow
              key={session.id}
              session={session}
              selected={session.id === selectedSessionId}
              onSelect={onSelect}
              onUnarchive={onUnarchive}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/** 归档行：标题+时间，点击进会话（只读查看），hover 恢复钮（memo+稳定签名） */
