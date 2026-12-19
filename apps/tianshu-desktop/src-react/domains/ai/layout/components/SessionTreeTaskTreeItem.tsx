// 从 SessionTreePanel.tsx 拆出（OM-S2 纯搬家，组件内部代码未改）。
import { memo, useState } from "react";
import { useTranslation } from "react-i18next";

import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import {
  Archive,
  Download,
  FileText,
  FolderInput,
  LayoutGrid,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Share2,
  SquareArrowOutUpRight,
  Trash2,
} from "lucide-react";

import { getDateFnsLocale } from "@/i18n";
import { cn } from "@/lib/utils";
import { invoke } from "@/lib/ipc";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import SessionApi, { type SessionRecord } from "../../api/session.api";
import { unreadBadgeText } from "../../chat/lib/session-list";
import { mapIpcError } from "../../chat/lib/error-message";
import { useHostStore } from "../../host-routing/host.store";

import { useChatStore } from "../../chat/store/chat.store";

import BindAppDialog from "../../apps/components/BindAppDialog";
import type { FileWindowResource } from "../../file-window/model/resource";

interface TaskTreeItemProps {
  session: SessionRecord;
  workspaceDirectoryPath?: string;
  /** 行所属空间 id（打开目录回调入参）；项目组行不传（菜单项随之禁用） */
  workspaceId?: number;
  selected: boolean;
  /** 批量管理：勾选态与切换（批量模式下行点击即切换选择，不再导航） */
  batchMode: boolean;
  batchChecked: boolean;
  /** 当前选中会话/流式进行中：复选框禁用（PRD 4.3） */
  batchDisabled: boolean;
  /** 回调均为稳定签名（id/记录入参）：组件 memo 后跨渲染引用不变，
   *  悬停/折叠/选择等父级状态变化不再全树重渲染（空间树流畅度优化） */
  onBatchToggle: (ids: number[], on: boolean) => void;
  /** 菜单「批量操作」入口 */
  onBatchEnter: () => void;
  onSelect: (sessionId: number) => void;
  onRename: (session: SessionRecord) => void;
  onDelete: (session: SessionRecord) => void;
  onPin: (session: SessionRecord) => void;
  onArchive: (session: SessionRecord) => void;
  /** 打开空间绑定目录（入参空间 id） */
  onOpenFolder?: (workspaceId: number) => void;
  /** 文件窗 session-map 反向索引命中（该会话曾在文件窗绑定文件/资料）：
   *  传入才渲染「在文件窗口打开」跳转钮（spec §19 项 1） */
  fileWindowResource?: FileWindowResource;
}

/** 任务项：标题+相对时间；悬停出 .../归档/置顶 快捷钮；流式中显示绿点；
 *  批量模式：行首复选框，整行点击切换勾选，快捷钮隐藏 */
export const TaskTreeItem = memo(function TaskTreeItem({
  session,
  workspaceDirectoryPath,
  workspaceId,
  selected,
  fileWindowResource,
  batchMode,
  batchChecked,
  batchDisabled,
  onBatchToggle,
  onBatchEnter,
  onSelect,
  onRename,
  onDelete,
  onPin,
  onArchive,
  onOpenFolder,
}: TaskTreeItemProps) {
  const { t } = useTranslation(["chat", "common", "ai"]);
  const locale = getDateFnsLocale();
  const timeText = formatDistanceToNow(
    new Date(session.lastMessageAt ?? session.updatedAt),
    { addSuffix: true, locale },
  );
  // 绑定应用弹窗（切片 C P1）：会话内 ⋯ 菜单入口，最小侵入不动主流程
  const [bindAppOpen, setBindAppOpen] = useState(false);
  // 绿点：该任务流式进行中（chat.store 前端派生）
  const streaming = useChatStore((s) => Boolean(s.isStreaming[session.id]));
  const pinned = Boolean(session.pinnedAt);
  // P1 尾未读角标：标题行尾未读计数点（主色调圆点白字；≥100 显 99+；
  // 归档行不显——归档行由 ArchivedSessionRow 单独渲染，天然不含角标，
  // 此处 archivedAt 守卫为双保险；unreadCount 缺省（旧数据源）不显）
  const unreadBadge = session.archivedAt
    ? null
    : unreadBadgeText(session.unreadCount);

  // 会话记录两项（TR 批）：仅本地主机；远程态点击给提示（禁用项挂不了
  // 提示——照「分享任务」comingSoon 先例）
  const remoteHost = useHostStore((s) => s.activeHost.kind !== "local");
  const runTranscriptAction = (action: () => Promise<unknown>) => {
    if (remoteHost) {
      toast.info(t("chat:errors.TRANSCRIPT_LOCAL_ONLY"));
      return;
    }
    action().catch((e) => toast.error(mapIpcError(e)));
  };
  const revealTranscript = () =>
    runTranscriptAction(() => SessionApi.transcriptReveal(session.id));
  const exportTranscript = () =>
    runTranscriptAction(async () => {
      if (await SessionApi.transcriptExport(session.id)) {
        toast.success(t("chat:task.exportTranscriptDone"));
      }
    });

  // 主窗→文件窗跳转（spec §19 项 1）：invoke fileWindow:open 携 sessionId
  // （文件窗去重聚焦/命中覆盖 sessionId——T28 项 3）；成功不导航（主窗
  // 纯聊仍合法，不强劫持点会话本体），失败 toast 原因
  const openInFileWindow = () => {
    if (!fileWindowResource) return;
    invoke("fileWindow:open", {
      resources: [{ ...fileWindowResource, sessionId: session.id }],
    }).catch((e) => toast.error(mapIpcError(e)));
  };

  const quickActions = (
    <div className="absolute right-1 top-1.5 flex items-center opacity-0 transition-opacity group-hover/task:opacity-100 focus-within:opacity-100">
      <DropdownMenu>
        <TooltipProvider>
          <Tooltip>
            {/* 双 Trigger asChild 链式叠加到同一 Button（FilterPopover 先例） */}
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0 focus:opacity-100"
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
          className="rounded-lg border border-border/50 shadow-lg"
        >
          <DropdownMenuItem onClick={() => onRename(session)}>
            <Pencil className="mr-2 h-4 w-4" />
            {t("chat:renameSession")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onPin(session)}>
            <Pin className="mr-2 h-4 w-4" />
            {pinned ? t("chat:task.unpin") : t("chat:task.pin")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onArchive(session)}>
            <Archive className="mr-2 h-4 w-4" />
            {t("chat:task.archive")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setBindAppOpen(true)}>
            <LayoutGrid className="mr-2 h-4 w-4" />
            {session.appId ? t("ai:app.bindMenuBound") : t("ai:app.bindMenu")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              workspaceId !== undefined && onOpenFolder?.(workspaceId)
            }
            disabled={!workspaceDirectoryPath}
          >
            <FolderInput className="mr-2 h-4 w-4" />
            {t("chat:task.openFolder")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={revealTranscript}>
            <FileText className="mr-2 h-4 w-4" />
            {t("chat:task.revealTranscript")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={exportTranscript}>
            <Download className="mr-2 h-4 w-4" />
            {t("chat:task.exportTranscript")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => toast.info(t("chat:task.comingSoon"))}
          >
            <Share2 className="mr-2 h-4 w-4" />
            {t("chat:task.share")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onBatchEnter}>
            <ListChecks className="mr-2 h-4 w-4" />
            {t("chat:task.batchOps")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => onDelete(session)}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 className="mr-2 h-4 w-4" />
            {t("chat:deleteSession")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
              onClick={() => onArchive(session)}
              aria-label={t("chat:task.archive")}
            >
              <Archive className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">{t("chat:task.archive")}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
              onClick={() => onPin(session)}
              aria-label={pinned ? t("chat:task.unpin") : t("chat:task.pin")}
            >
              {pinned ? (
                <PinOff className="h-3.5 w-3.5" />
              ) : (
                <Pin className="h-3.5 w-3.5" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">
            {pinned ? t("chat:task.unpin") : t("chat:task.pin")}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {fileWindowResource && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
                onClick={(e) => {
                  // 与选中钮为兄弟节点（quickActions 悬浮层在行按钮外）事件
                  // 天然不冒泡进选中；stopPropagation 双保险防穿透
                  e.stopPropagation();
                  openInFileWindow();
                }}
                aria-label={t("chat:fileWindow.openSessionInFileWindow")}
              >
                <SquareArrowOutUpRight className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {t("chat:fileWindow.openSessionInFileWindow")}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  );

  return (
    <div
      className={cn(
        "group/task relative mb-0.5 rounded-md",
        batchChecked
          ? "bg-primary-subtle"
          : selected
            ? "bg-primary-subtle text-primary"
            : "hover:bg-primary-subtle/60",
        batchDisabled && batchMode && "opacity-60",
      )}
    >
      <button
        type="button"
        className={cn(
          "block w-full py-1.5 pl-2 pr-24 text-left",
          batchDisabled && batchMode && "cursor-not-allowed",
        )}
        onClick={() => {
          if (batchMode) {
            if (!batchDisabled) {
              onBatchToggle([session.id], !batchChecked);
            }
            return;
          }
          onSelect(session.id);
        }}
      >
        <span className="flex items-center gap-1">
          {batchMode && (
            <Checkbox
              checked={batchChecked}
              disabled={batchDisabled}
              onCheckedChange={() => onBatchToggle([session.id], !batchChecked)}
              aria-label={session.title}
              className="mr-0.5 shrink-0"
            />
          )}
          {pinned && <Pin className="h-3 w-3 shrink-0" />}
          <span className="truncate text-sm" title={session.title}>
            {session.title}
          </span>
          {/* 角标插 title 行尾（禁破两行结构）：truncate 标题后紧跟计数点，
              流式绿点仍居右缘（ml-auto）；shrink-0 防数字被压缩 */}
          {unreadBadge !== null && (
            <span
              data-testid="unread-badge"
              className="shrink-0 rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground"
            >
              {unreadBadge}
            </span>
          )}
          {streaming && (
            <span className="ml-auto mr-1 h-2 w-2 shrink-0 rounded-full bg-primary" />
          )}
        </span>
        <span className="block text-xs text-muted-foreground">{timeText}</span>
      </button>
      {!batchMode && quickActions}
      <BindAppDialog
        open={bindAppOpen}
        onOpenChange={setBindAppOpen}
        sessionId={session.id}
        currentAppId={session.appId}
      />
    </div>
  );
});
