/**
 * 任务树主体（原 AiSidebar 主体拆出，全局侧边栏 GlobalSidebar 的 AI 侧内容）：
 * 空间分组任务树 + 项目分组（一期会话统一 D4：项目/任务会话进会话域，
 * 渲染在空间组之后）+ 批量管理 + 空间/任务对话框。
 * 任务选中态在 URL（?session=），当前空间由选中任务派生。
 */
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

import { GroupBatchCheckbox } from "./SessionTreeGroupBatchCheckbox";
import { GroupShowMoreRow } from "./SessionTreeGroupShowMoreRow";
import { WorkspaceGroup } from "./SessionTreeWorkspaceGroup";
import { ProjectGroup } from "./SessionTreeProjectGroup";
import { TaskTreeItem } from "./SessionTreeTaskTreeItem";
import { ArchivedGroup } from "./SessionTreeArchivedGroup";
import { ArchivedSessionRow } from "./SessionTreeArchivedSessionRow";
const WORKSPACES_KEY = ["workspaces"] as const;

/** rename 携带目标空间 id（来源行，非当前选中空间）；create 建新后自动进入 */
type WorkspaceDialogState =
  | { mode: "create"; name: string }
  | { mode: "rename"; name: string; workspaceId: number };

export default function SessionTreePanel() {
  const { t } = useTranslation(["chat", "common", "project"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const timeFilter = useAiUiStore((s) => s.timeFilter);

  const selectedSessionId = Number(searchParams.get("session")) || null;

  // 展开态持久化（对齐 WorkBuddy expanded-state）：空间区开关/组折叠/
  // 组收缩可见条数（活跃保底 syncActiveVisible 事件落盘）
  const {
    spacesOpen,
    isSpaceCollapsed,
    isProjectCollapsed,
    visibleCountOf,
    syncActiveVisible,
    toggleSpaces,
    toggleSpaceGroup,
    toggleProjectGroup,
    showMoreGroup,
    collapseGroup,
  } = useSidebarExpand();
  const [workspaceDialog, setWorkspaceDialog] =
    useState<WorkspaceDialogState | null>(null);
  const [deletingWorkspace, setDeletingWorkspace] =
    useState<WorkspaceRecord | null>(null);
  const [unbindingWorkspace, setUnbindingWorkspace] =
    useState<WorkspaceRecord | null>(null);
  const [renamingSession, setRenamingSession] = useState<SessionRecord | null>(
    null,
  );
  // 项目组操作（⋯ 菜单）：重命名/删除（存 id+name 即够，避免类型穿透）
  const [renamingProject, setRenamingProject] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [deletingProject, setDeletingProject] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [sessionTitle, setSessionTitle] = useState("");
  const [deletingSession, setDeletingSession] = useState<SessionRecord | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  // 批量管理：选中集合按会话 id（Set 天然对父/子混合选择去重）
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmingBatchDelete, setConfirmingBatchDelete] = useState(false);

  const workspacesQuery = useQuery({
    queryKey: WORKSPACES_KEY,
    queryFn: () => WorkspaceApi.list(),
  });
  const sessionsQuery = useQuery({
    queryKey: ["sessions", "all"],
    queryFn: () => SessionApi.listAll(),
  });
  const runSessionsEnabled = useHostStore((s) => s.caps.runSessions);
  const runGroupsQuery = useQuery({
    queryKey: ["automation", "runGroups"],
    queryFn: () => AutomationApi.runGroups(),
    enabled: runSessionsEnabled,
  });
  // 项目组组名来源：与 hub 共用 ["projects", ownerId] 缓存
  // （GlobalSidebar 常驻预热，「我的项目」区移除后由本体兼任，批 7）；失败/加载中不阻塞
  // 空间组——组名兜底「已删除项目」，查询就绪后自然纠正
  const user = useUserStore((state) => state.user);
  const projectsQuery = useQuery({
    queryKey: ["projects", user.id],
    queryFn: () => ProjectApi.list(),
  });
  const workspaces = workspacesQuery.data ?? [];
  const projects = projectsQuery.data ?? [];
  // 渲染列表 = 时间筛选 + 排序 + 归档拆分（归档单独成「已归档」分组；
  // 仅用于渲染，不参与空间派生——派生仍用 sessionsQuery 原始数据）
  const { active: sessions, archived: archivedSessions } = useMemo(() => {
    const records = sessionsQuery.data ?? [];
    const visibleRecords =
      runSessionsEnabled && runGroupsQuery.data !== undefined
        ? excludeRunSessions(records)
        : records;
    return splitArchived(
      sortSessions(filterSessionsByTime(visibleRecords, timeFilter)),
    );
  }, [sessionsQuery.data, timeFilter, runSessionsEnabled, runGroupsQuery.data]);
  // 项目分组（D4）：项目/任务会话按项目聚合，渲染在空间组之后
  const projectGroups = useMemo(
    () =>
      projectSessionGroups(
        sessions,
        projects.map((p) => p.id),
      ),
    [sessions, projects],
  );
  // 主窗→文件窗跳转（spec §19 项 1）：反转文件窗 session-map（文件窗写
  // localStorage，主窗同 partition 可读）得 session→resource 索引；构建
  // 轻量（一次读+反转），mount 时一次即够——跨窗写变动靠重新挂载刷新
  const fileWindowSessions = useMemo(() => sessionResourceIndex(), []);

  /** 组名解析：项目已删（或项目查询未就绪）时兜底 i18n 文案——项目删除
   *  正常会级联删会话，此为并发窗口与查询未就绪的防御 */
  const projectNameOf = (projectId: number) =>
    projects.find((p) => p.id === projectId)?.name ??
    t("project:sidebar.deletedProject");

  const handleError = useCallback((e: unknown) => {
    toast.error(mapIpcError(e));
  }, []);

  const invalidateSessions = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["sessions"] });
  }, [queryClient]);

  const selectSession = useCallback(
    (id: number | null) => {
      navigate(id ? `/module/ai?session=${id}` : "/module/ai", {
        replace: true,
      });
    },
    [navigate],
  );
  // 折叠/新建/打开目录：稳定入参签名（跨 WorkspaceGroup/ProjectGroup memo
  // 边界引用不变；内部按钮以组件内闭包按 id 调用）；折叠 toggle 来自
  // useSidebarExpand（持久化）
  /** 组头 + → 「新建任务」详情页：预选本空间，发送时才创建会话
   *  （不直接建空会话——与 /module/ai 默认重定向 /new 同一语义） */
  const openNewTaskInWorkspace = useCallback(
    (workspaceId: number) => {
      useNewTaskStore.getState().setWorkspaceId(workspaceId);
      navigate("/module/ai/new");
    },
    [navigate],
  );
  /** 项目组头 + ：跳项目详情任务页签（新建任务入口在项目域——
   *  PlanItemDialog 推进落点，new 页不支持项目会话） */
  const openProjectTasks = useCallback(
    (projectId: number) => navigate(`/module/project/${projectId}?tab=tasks`),
    [navigate],
  );
  // 远程主机（HD 方案 B）：workspace 概念不跨主机——空间/项目分组退役，
  // 全部会话单区直出；新建不挂空间（远端 sessionCreate 自管归属）
  const isRemoteHost = useHostStore((s) => s.activeHost.kind === "remote");
  const createRemoteSession = useCallback(
    () => void createRemoteSessionAndSelect({ queryClient, navigate }),
    [queryClient, navigate],
  );
  const openWorkspaceFolder = useCallback(
    (workspaceId: number) => void handleOpenFolder(workspaceId),
    [],
  );

  // 当前空间 = 选中任务所属空间，无选中取第一个（spec §2.3）。
  // 派生用原始数据：时间筛选只影响渲染，不得改变新建任务的目标空间
  // （逻辑与布局快捷键分发共用 session-actions）
  const currentWorkspaceId = deriveCurrentWorkspaceId(
    sessionsQuery.data ?? [],
    workspaces,
    selectedSessionId,
  );

  // 活跃保底（事件驱动落盘，对齐 WorkBuddy）：选中会话所在组收缩界外
  // 时扩档落盘，保证当前会话可见；渲染纯读存储——用户显式「收起」
  // 不被派生推翻（收起后选中行接受被藏）
  useEffect(() => {
    if (selectedSessionId == null) {
      return;
    }
    const active = sessions.find((s) => s.id === selectedSessionId);
    if (!active) {
      return;
    }
    if (active.projectId != null) {
      const group = projectGroups.find((g) => g.projectId === active.projectId);
      if (group) {
        syncActiveVisible(
          projectGroupKey(group.projectId),
          group.sessions.findIndex((s) => s.id === selectedSessionId),
        );
      }
      return;
    }
    const groupSessions = sessions.filter(
      (s) => s.projectId == null && s.workspaceId === active.workspaceId,
    );
    syncActiveVisible(
      spaceGroupKey(active.workspaceId),
      groupSessions.findIndex((s) => s.id === selectedSessionId),
    );
  }, [selectedSessionId, sessions, projectGroups, syncActiveVisible]);

  const handleWorkspaceDialogSubmit = async () => {
    if (!workspaceDialog || submitting) {
      return;
    }
    const name = workspaceDialog.name.trim();
    setSubmitting(true);
    try {
      if (workspaceDialog.mode === "create") {
        const created = await WorkspaceApi.create({ name });
        await queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY });
        // 建空间即引导建任务：预选新空间跳「新建任务」页（不建空会话）
        openNewTaskInWorkspace(created.id);
      } else {
        await WorkspaceApi.update({
          id: workspaceDialog.workspaceId,
          name,
        });
        await queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY });
      }
      setWorkspaceDialog(null);
    } catch (e) {
      handleError(e);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteWorkspace = async () => {
    if (!deletingWorkspace || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await WorkspaceApi.delete(deletingWorkspace.id);
      await queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY });
      await invalidateSessions();
      if (deletingWorkspace.id === currentWorkspaceId) {
        selectSession(null);
      }
      setDeletingWorkspace(null);
    } catch (e) {
      handleError(e);
    } finally {
      setSubmitting(false);
    }
  };

  /** 绑定目录：用户取消选目录时后端返回 null，静默不提示 */
  const handleBindDirectory = useCallback(
    async (workspaceId: number) => {
      try {
        await bindWorkspaceDirectory(queryClient, workspaceId);
      } catch (e) {
        handleError(e);
      }
    },
    [queryClient, handleError],
  );

  /** 项目列表缓存失效（与 GlobalSidebar/面包屑共用 key） */
  const invalidateProjects = useCallback(
    async () =>
      queryClient.invalidateQueries({ queryKey: ["projects", user.id] }),
    [queryClient, user.id],
  );

  const handleRenameProjectSubmit = async () => {
    if (!renamingProject || submitting) {
      return;
    }
    const name = renamingProject.name.trim();
    if (!name) {
      return;
    }
    setSubmitting(true);
    try {
      await ProjectApi.update({ id: renamingProject.id, name });
      await invalidateProjects();
      setRenamingProject(null);
    } catch (e) {
      handleError(e);
    } finally {
      setSubmitting(false);
    }
  };

  /** 删除项目（级联删成员/挂载/动态流会话）：选中会话属该项目时清空选中 */
  const handleDeleteProject = async () => {
    if (!deletingProject || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await ProjectApi.remove(deletingProject.id);
      await invalidateProjects();
      await invalidateSessions();
      const selectedInProject = (sessionsQuery.data ?? []).some(
        (s) => s.projectId === deletingProject.id && s.id === selectedSessionId,
      );
      if (selectedInProject) {
        selectSession(null);
      }
      setDeletingProject(null);
      toast.success(t("project:toast.deleted"));
    } catch (e) {
      handleError(e);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameSession = async () => {
    const title = sessionTitle.trim();
    if (!renamingSession || !title || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await SessionApi.rename(renamingSession.id, title);
      await invalidateSessions();
      setRenamingSession(null);
    } catch (e) {
      handleError(e);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!deletingSession || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await SessionApi.delete(deletingSession.id);
      await invalidateSessions();
      if (deletingSession.id === selectedSessionId) {
        selectSession(null);
      }
      setDeletingSession(null);
    } catch (e) {
      handleError(e);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePin = useCallback(
    async (session: SessionRecord) => {
      try {
        await SessionApi.pin(session.id, !session.pinnedAt);
        await invalidateSessions();
      } catch (e) {
        handleError(e);
      }
    },
    [invalidateSessions, handleError],
  );

  // ============ 批量管理 ============
  // 流式进行中的会话对象引用（store 更新才变；用于排除不可选项）
  const isStreaming = useChatStore((s) => s.isStreaming);
  // 可选集 = 渲染列表（含折叠组）排除当前选中会话与流式进行中（PRD 4.3）
  const selectableIds = useMemo(
    () =>
      sessions
        .filter((s) => s.id !== selectedSessionId && !isStreaming[s.id])
        .map((s) => s.id),
    [sessions, selectedSessionId, isStreaming],
  );
  const selectedInSelectable = selectableIds.filter((id) =>
    selectedIds.has(id),
  );
  const allChecked: boolean | "indeterminate" =
    selectableIds.length > 0 &&
    selectedInSelectable.length === selectableIds.length
      ? true
      : selectedInSelectable.length > 0
        ? "indeterminate"
        : false;

  const toggleBatchIds = useCallback((ids: number[], on: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return next;
    });
  }, []);

  const toggleAll = () => {
    toggleBatchIds(
      selectableIds,
      selectedInSelectable.length !== selectableIds.length,
    );
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
  };

  /** 批量执行（allSettled 防部分失败短路）：成功全数轻提示，否则部分成功警示 */
  const runBatchAction = async (
    action: (id: number) => Promise<unknown>,
    successKey: string,
  ) => {
    const ids = [...selectedIds];
    if (ids.length === 0 || submitting) {
      return;
    }
    setSubmitting(true);
    const results = await Promise.allSettled(ids.map(action));
    const ok = results.filter((r) => r.status === "fulfilled").length;
    await invalidateSessions();
    if (ok === ids.length) {
      toast.success(t(successKey, { count: ok }));
    } else {
      toast.warning(t("chat:task.batchPartial", { ok, total: ids.length }));
    }
    setSubmitting(false);
    exitBatchMode();
  };

  const handleBatchDelete = () =>
    void runBatchAction(
      (id) => SessionApi.delete(id),
      "chat:task.batchDeleted",
    );

  const handleBatchArchive = () =>
    void runBatchAction(
      (id) => SessionApi.archive(id, true),
      "chat:task.batchArchived",
    );

  // ============ 单会话操作 ============
  const handleUnarchive = useCallback(
    async (sessionId: number) => {
      try {
        await SessionApi.archive(sessionId, false);
        await invalidateSessions();
      } catch (e) {
        handleError(e);
      }
    },
    [invalidateSessions, handleError],
  );

  /** 归档后 5s 内可撤销（sonner action）；归档当前任务同步清空选中 */
  const handleArchive = useCallback(
    async (session: SessionRecord) => {
      try {
        await SessionApi.archive(session.id, true);
        await invalidateSessions();
        if (session.id === selectedSessionId) {
          selectSession(null);
        }
        toast.success(t("chat:task.archived"), {
          duration: 5000,
          action: {
            label: t("chat:task.undo"),
            onClick: () => void handleUnarchive(session.id),
          },
        });
      } catch (e) {
        handleError(e);
      }
    },
    [invalidateSessions, handleError, selectedSessionId, selectSession, t],
  );

  const handleOpenFolder = useCallback(
    async (workspaceId: number) => {
      try {
        await WorkspaceApi.openDirectory(workspaceId);
      } catch (e) {
        handleError(e);
      }
    },
    [handleError],
  );

  // 行级/组级稳定回调（跨 memo 边界）：入参签名见各 Props
  const enterBatchMode = useCallback(() => setBatchMode(true), []);
  const openCreateWorkspaceDialog = useCallback(
    () =>
      setWorkspaceDialog({
        mode: "create",
        name: t("chat:defaultWorkspaceName"),
      }),
    [t],
  );
  const openRenameWorkspaceDialog = useCallback(
    (workspace: WorkspaceRecord) =>
      setWorkspaceDialog({
        mode: "rename",
        name: workspace.name,
        workspaceId: workspace.id,
      }),
    [],
  );
  const openSessionRenameDialog = useCallback((session: SessionRecord) => {
    setSessionTitle(session.title);
    setRenamingSession(session);
  }, []);
  // 项目组操作（稳定签名跨 memo 边界）
  const openRenameProjectDialog = useCallback(
    (projectId: number, name: string) =>
      setRenamingProject({ id: projectId, name }),
    [],
  );
  const requestDeleteProject = useCallback(
    (projectId: number, name: string) =>
      setDeletingProject({ id: projectId, name }),
    [],
  );
  const pinSession = useCallback(
    (session: SessionRecord) => void handlePin(session),
    [],
  );
  const archiveSession = useCallback(
    (session: SessionRecord) => void handleArchive(session),
    [],
  );

  return (
    <>
      {/* 空间分组任务树（收起时由 GlobalSidebar aside 宽度裁切整体隐藏，
          内容常驻不随折叠切换——避免收展动画期间列表闪动）。
          远程主机（HD 方案 B）：本地空间/项目分组退役——单一「远程会话」
          区直出（远程行 workspaceId 恒 0 不匹配任何本地空间）。
          布局：「空间」区头在滚动容器外固定（不随会话列表滚动、不被组头
          吸顶占位），组列表独占滚动——组头 sticky 在滚动容器内钉顶 */}
      <div className="flex min-h-0 flex-1 flex-col">
        {runSessionsEnabled && (
          <RunSessionGroup groups={runGroupsQuery.data ?? []} />
        )}
        {/* 「空间」区头（shrink-0 固定；group/spaces 悬浮显隐快捷钮） */}
        <div className="group/spaces shrink-0 border-t border-border/50 px-2 pb-1 pt-2">
          <div className="flex w-full items-center gap-1 rounded-md px-1 py-1">
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-0 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              onClick={toggleSpaces}
            >
              {/* 区头不放图标（组头文件夹图标已表层级），点击整行折叠 */}
              <span className="truncate">
                {isRemoteHost
                  ? t("chat:sidebar.remoteSessions")
                  : t("chat:sidebar.spaces")}
              </span>{" "}
              ({workspaces.length})
            </button>
            {isRemoteHost && spacesOpen && (
              <IconTooltip label={t("chat:sidebar.newRemoteSession")}>
                <button
                  type="button"
                  data-testid="remote-new-session"
                  aria-label={t("chat:sidebar.newRemoteSession")}
                  className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-primary-subtle hover:text-primary"
                  onClick={createRemoteSession}
                >
                  <Plus size={14} />
                </button>
              </IconTooltip>
            )}
            {/* 新建工作空间（对齐 WorkBuddy 区头 add-btn：区头悬浮右侧
                显现，FolderPlus 图标；原组头「...」菜单项已撤） */}
            {!isRemoteHost && (
              <div className="flex items-center opacity-0 transition-opacity group-hover/spaces:opacity-100 focus-within:opacity-100">
                <IconTooltip label={t("chat:newWorkspace")} side="top">
                  <button
                    type="button"
                    aria-label={t("chat:newWorkspace")}
                    className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-primary-subtle hover:text-primary"
                    onClick={openCreateWorkspaceDialog}
                  >
                    <FolderPlus size={14} />
                  </button>
                </IconTooltip>
              </div>
            )}
          </div>
        </div>
        {/* 组列表滚动区（组头吸顶钉此容器顶，会话行从组头下滚过） */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {spacesOpen && isRemoteHost
            ? [
                // 远端空间分组树（HD-A2：WorkspaceApi.list 远程态经路由化即
                // 远端概要；workspace 概念归数据源侧，管理菜单/空间内新建
                // 等本地操作面不跨主机）
                ...workspaces.map((workspace) => ({
                  key: `rw-${workspace.id}`,
                  name: workspace.name,
                  workspaceId: workspace.id,
                  sessions: sessions.filter(
                    (s) =>
                      s.projectId == null && s.workspaceId === workspace.id,
                  ),
                })),
                // 未归属兜底组：workspaceId 匹配不到任何远端空间（远端空间
                // 后建/列表窗口期）——兜底显示不丢数据
                ...(sessions.some(
                  (s) =>
                    s.projectId == null &&
                    !workspaces.some((w) => w.id === s.workspaceId),
                )
                  ? [
                      {
                        key: "rw-unassigned",
                        name: t("chat:sidebar.unassignedGroup"),
                        workspaceId: -1,
                        sessions: sessions.filter(
                          (s) =>
                            s.projectId == null &&
                            !workspaces.some((w) => w.id === s.workspaceId),
                        ),
                      },
                    ]
                  : []),
              ].map((group) => {
                // 组收缩（远程态同构）：默认 5 条；批量模式全量平铺
                // （可勾选集与可见行一致）
                const groupKey = spaceGroupKey(group.workspaceId);
                const visible = visibleCountOf(groupKey);
                const shown = batchMode
                  ? group.sessions
                  : group.sessions.slice(0, visible);
                return (
                  <div key={group.key} className="pl-1">
                    <button
                      type="button"
                      className="sidebar-sticky-header flex w-full items-center gap-1 rounded-md px-1 py-1 text-sm text-foreground/90 hover:bg-primary-subtle/60"
                      onClick={() => toggleSpaceGroup(group.workspaceId)}
                      aria-expanded={!isSpaceCollapsed(group.workspaceId)}
                    >
                      {isSpaceCollapsed(group.workspaceId) ? (
                        <ChevronRight
                          size={14}
                          className="shrink-0 text-muted-foreground"
                        />
                      ) : (
                        <ChevronDown
                          size={14}
                          className="shrink-0 text-muted-foreground"
                        />
                      )}
                      <span className="truncate">{group.name}</span>
                    </button>
                    <div
                      className={cn(
                        "ml-2 grid transition-[grid-template-rows] duration-[280ms] ease-[cubic-bezier(0.33,1,0.68,1)]",
                        isSpaceCollapsed(group.workspaceId) && "invisible",
                      )}
                      style={{
                        gridTemplateRows: isSpaceCollapsed(group.workspaceId)
                          ? "0fr"
                          : "1fr",
                      }}
                    >
                      <div className="min-h-0 overflow-hidden">
                        {shown.map((session) => (
                          <TaskTreeItem
                            key={session.id}
                            session={session}
                            selected={session.id === selectedSessionId}
                            fileWindowResource={fileWindowSessions.get(
                              session.id,
                            )}
                            batchMode={batchMode}
                            batchChecked={selectedIds.has(session.id)}
                            batchDisabled={
                              session.id === selectedSessionId ||
                              Boolean(isStreaming[session.id])
                            }
                            onBatchToggle={toggleBatchIds}
                            onBatchEnter={enterBatchMode}
                            onSelect={selectSession}
                            onRename={openSessionRenameDialog}
                            onDelete={setDeletingSession}
                            onPin={pinSession}
                            onArchive={archiveSession}
                          />
                        ))}
                        {!batchMode && (
                          <GroupShowMoreRow
                            groupKey={groupKey}
                            visibleCount={visible}
                            total={group.sessions.length}
                            onShowMore={showMoreGroup}
                            onCollapse={collapseGroup}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            : spacesOpen &&
              workspaces.map((workspace) => {
                // projectId 判空守卫：项目会话（资产空间）不进空间组，
                // 由下方项目组承接（资产空间本就不在 listWorkspaces 内，双保险）
                const groupSessions = sessions.filter(
                  (s) => s.projectId == null && s.workspaceId === workspace.id,
                );
                const groupKey = spaceGroupKey(workspace.id);
                return (
                  <WorkspaceGroup
                    key={workspace.id}
                    workspace={workspace}
                    collapsedGroup={isSpaceCollapsed(workspace.id)}
                    sessions={groupSessions}
                    groupKey={groupKey}
                    visibleCount={visibleCountOf(groupKey)}
                    selectedSessionId={selectedSessionId}
                    batchMode={batchMode}
                    batchSelectedIds={selectedIds}
                    isStreaming={isStreaming}
                    fileWindowSessions={fileWindowSessions}
                    onBatchToggleIds={toggleBatchIds}
                    onBatchEnter={enterBatchMode}
                    onToggleGroup={toggleSpaceGroup}
                    onSelect={selectSession}
                    onCreateTask={openNewTaskInWorkspace}
                    onManageRename={openRenameWorkspaceDialog}
                    onManageDelete={setDeletingWorkspace}
                    onManageBind={handleBindDirectory}
                    onManageUnbind={setUnbindingWorkspace}
                    onSessionRename={openSessionRenameDialog}
                    onSessionDelete={setDeletingSession}
                    onSessionPin={pinSession}
                    onSessionArchive={archiveSession}
                    onOpenFolder={openWorkspaceFolder}
                    onShowMore={showMoreGroup}
                    onCollapse={collapseGroup}
                  />
                );
              })}
          {/* 项目分组（一期会话统一 D4）：项目/任务会话按项目聚合，
            排在空间组之后，不改变空间组现有排序（远程态项目概念不跨
            主机，projectId 恒缺省自然为空——不出组） */}
          {spacesOpen &&
            !isRemoteHost &&
            projectGroups.map((group) => {
              const groupKey = projectGroupKey(group.projectId);
              return (
                <ProjectGroup
                  key={`project-${group.projectId}`}
                  projectId={group.projectId}
                  name={projectNameOf(group.projectId)}
                  sessions={group.sessions}
                  groupKey={groupKey}
                  visibleCount={visibleCountOf(groupKey)}
                  collapsedGroup={isProjectCollapsed(group.projectId)}
                  selectedSessionId={selectedSessionId}
                  batchMode={batchMode}
                  batchSelectedIds={selectedIds}
                  isStreaming={isStreaming}
                  fileWindowSessions={fileWindowSessions}
                  onBatchToggleIds={toggleBatchIds}
                  onBatchEnter={enterBatchMode}
                  onToggleGroup={toggleProjectGroup}
                  onOpenProject={() =>
                    navigate(`/module/project/${group.projectId}`)
                  }
                  onCreateTask={openProjectTasks}
                  onRenameProject={openRenameProjectDialog}
                  onDeleteProject={requestDeleteProject}
                  onSelect={selectSession}
                  onSessionRename={openSessionRenameDialog}
                  onSessionDelete={setDeletingSession}
                  onSessionPin={pinSession}
                  onSessionArchive={archiveSession}
                  onShowMore={showMoreGroup}
                  onCollapse={collapseGroup}
                />
              );
            })}
          {/* 已归档分组（归档可查看只读）：默认收起，行点击进会话查看，
            hover 恢复钮一键取消归档（无完整操作菜单——归档态语义收口） */}
          {archivedSessions.length > 0 && (
            <ArchivedGroup
              sessions={archivedSessions}
              selectedSessionId={selectedSessionId}
              onSelect={selectSession}
              onUnarchive={handleUnarchive}
            />
          )}
        </div>

        {/* 批量管理底部操作栏（shrink-0 在滚动区外，常驻侧栏底部） */}
        {batchMode && (
          <BatchActionBar
            selectedCount={selectedIds.size}
            allChecked={allChecked}
            onToggleAll={toggleAll}
            onDelete={() => setConfirmingBatchDelete(true)}
            onArchive={handleBatchArchive}
            onExit={exitBatchMode}
            submitting={submitting}
          />
        )}
      </div>

      {/* 空间新建/重命名对话框 */}
      <Dialog
        open={workspaceDialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setWorkspaceDialog(null);
          }
        }}
      >
        <DialogContent className="rounded-lg border border-border/50 shadow-lg sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {workspaceDialog?.mode === "create"
                ? t("chat:newWorkspace")
                : t("chat:renameWorkspace")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="workspace-name">{t("ai:provider.name")}</Label>
            <Input
              id="workspace-name"
              value={workspaceDialog?.name ?? ""}
              onChange={(e) =>
                setWorkspaceDialog((prev) =>
                  prev ? { ...prev, name: e.target.value } : prev,
                )
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void handleWorkspaceDialogSubmit();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWorkspaceDialog(null)}>
              {t("common:cancel")}
            </Button>
            <Button onClick={handleWorkspaceDialogSubmit} disabled={submitting}>
              {t("common:confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 任务重命名对话框 */}
      <Dialog
        open={renamingSession !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRenamingSession(null);
          }
        }}
      >
        <DialogContent className="rounded-lg border border-border/50 shadow-lg sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("chat:renameSession")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="session-title">{t("ai:provider.name")}</Label>
            <Input
              id="session-title"
              value={sessionTitle}
              onChange={(e) => setSessionTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void handleRenameSession();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenamingSession(null)}>
              {t("common:cancel")}
            </Button>
            <Button onClick={handleRenameSession} disabled={submitting}>
              {t("common:confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 项目重命名对话框（项目组 ⋯ 菜单） */}
      <Dialog
        open={renamingProject !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRenamingProject(null);
          }
        }}
      >
        <DialogContent className="rounded-lg border border-border/50 shadow-lg sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("project:sidebar.renameProject")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="project-name">{t("ai:provider.name")}</Label>
            <Input
              id="project-name"
              value={renamingProject?.name ?? ""}
              onChange={(e) =>
                setRenamingProject((prev) =>
                  prev ? { ...prev, name: e.target.value } : prev,
                )
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void handleRenameProjectSubmit();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenamingProject(null)}>
              {t("common:cancel")}
            </Button>
            <Button onClick={handleRenameProjectSubmit} disabled={submitting}>
              {t("common:confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 项目删除确认（级联删成员/挂载/动态流会话） */}
      <AlertDialog
        open={deletingProject !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingProject(null);
          }
        }}
      >
        <AlertDialogContent className="rounded-lg border border-border/50 shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("project:hub.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {deletingProject
                ? `${deletingProject.name} · ${t("project:hub.deleteDesc")}`
                : t("project:hub.deleteDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteProject}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <UnbindDirectoryDialog
        workspace={unbindingWorkspace}
        onOpenChange={(open) => {
          if (!open) {
            setUnbindingWorkspace(null);
          }
        }}
        onUnbound={() => setUnbindingWorkspace(null)}
      />

      <AlertDialog
        open={deletingWorkspace !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingWorkspace(null);
          }
        }}
      >
        <AlertDialogContent className="rounded-lg border border-border/50 shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("chat:deleteWorkspace")}</AlertDialogTitle>
            <AlertDialogDescription>
              {deletingWorkspace
                ? `${deletingWorkspace.name} · ${t("chat:deleteWorkspaceDesc")}`
                : t("chat:deleteWorkspaceDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteWorkspace}>
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deletingSession !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingSession(null);
          }
        }}
      >
        <AlertDialogContent className="rounded-lg border border-border/50 shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("chat:deleteSession")}</AlertDialogTitle>
            <AlertDialogDescription>
              {deletingSession
                ? `${deletingSession.title} · ${t("chat:deleteSessionDesc")}`
                : t("chat:deleteSessionDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteSession}>
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={confirmingBatchDelete}
        onOpenChange={setConfirmingBatchDelete}
      >
        <AlertDialogContent className="rounded-lg border border-border/50 shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("chat:task.batchDeleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("chat:task.batchDeleteConfirm", { count: selectedIds.size })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmingBatchDelete(false);
                handleBatchDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

