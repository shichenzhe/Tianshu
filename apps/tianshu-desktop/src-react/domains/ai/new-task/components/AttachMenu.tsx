/**
 * 新建任务输入卡 ＋号菜单（PlusMenu 对齐）：与会话 ChatInput 的
 * PlusMenu 菜单项一致——
 * 文件组：添加文件（file:pickLocalFiles 取路径 → readExternalFile 校验入
 *   pending，机制按落地页 pill 范式不搬 @token）、引用工作空间文件（二级
 *   子面板 useWorkspaceFiles）、资料库（LibraryPickerDialog 浏览/搜索多选，
 *   选中 storagePath 逐个走 addLocalFile 入 pending）；
 * 草稿组：模式（PlusMenu 导出 MODES 复用，✓ 草稿态写 store，dispatch 时
 *   setMode 落库）、专家（ExpertSubMenu onPick 草稿分支，同 dispatch 落库）、
 *   技能（SkillSubMenu 引用选择器复用——仅启用技能可见，选中挂 skill
 *   pending pill，启停收口管理页）、应用（AppApi.list 子面板，2026-11-12
 *   优化——待创建会话预先绑定应用，dispatch setApp 落库；空态导航应用页）；
 * 连接器：导航专家页 connectors Tab（ChatView MCP_ROUTE 同目标）。
 * 文案复用 chat:plus.* 词条（两侧一致），触发钮样式同 PlusMenu
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Check,
  FilePlus,
  LayoutGrid,
  Library,
  Plug,
  Plus,
  Sparkles,
} from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { invoke } from "@/lib/ipc";
import type { SessionMode } from "../../api/session.api";
import WorkspaceApi from "../../api/workspace.api";
import AppApi from "../../api/app.api";
import SkillImportDialog from "../../skills/components/SkillImportDialog";
import LibraryPickerDialog from "../../library/components/LibraryPickerDialog";
import { MODES } from "../../chat/components/PlusMenu";
import ExpertSubMenu from "../../chat/components/expert-sub-menu";
import SkillSubMenu from "../../chat/components/skill-sub-menu";
import { useLocalFileAttach } from "../hooks/use-local-file-attach";
import { useWorkspaceFiles } from "../hooks/use-workspace-files";
import { useNewTaskStore } from "../store/new-task-store";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { remoteLibraryText } from "@/domains/ai/host-routing/remote-catalog";
import { isImagePath } from "../../chat/lib/image-file";

const MCP_ROUTE = "/module/ai/experts?tab=connectors";
const APPS_ROUTE = "/module/ai/apps";

export default function AttachMenu() {
  const { t } = useTranslation(["chat", "newTask"]);
  const navigate = useNavigate();
  const workspaceId = useNewTaskStore((s) => s.workspaceId);
  const pending = useNewTaskStore((s) => s.pending);
  const addPending = useNewTaskStore((s) => s.addPending);
  const removePending = useNewTaskStore((s) => s.removePending);
  const mode = useNewTaskStore((s) => s.mode);
  const setMode = useNewTaskStore((s) => s.setMode);
  const assistantId = useNewTaskStore((s) => s.assistantId);
  const setAssistantId = useNewTaskStore((s) => s.setAssistantId);
  const appId = useNewTaskStore((s) => s.appId);
  const setAppId = useNewTaskStore((s) => s.setAppId);
  const addLocalFile = useLocalFileAttach();
  const [importOpen, setImportOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  // 远程主机（library 路由化批挂账收口）：资料库选中走远端预检+按 id
  // 挂 pill（ref 无本地路径语义，dispatch 时按 id 走远端 read/readImage）
  const remoteHost = useHostStore((s) =>
    s.activeHost.kind === "remote" ? s.activeHost : null,
  );
  // 子面板打开时才拉清单（关闭后缓存复用，空间切换重拉）
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const workspaceFiles = useWorkspaceFiles(workspaceId, workspaceOpen);
  // 空态文案三分支依据（共享缓存）：有空间未选 vs 无空间可建
  const workspacesQuery = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => WorkspaceApi.list(),
  });
  const hasWorkspaces = (workspacesQuery.data ?? []).length > 0;
  // 应用清单（AppsView 同缓存键 ["apps"]，管理页增删此处随失效刷新）
  const appsQuery = useQuery({
    queryKey: ["apps"],
    queryFn: () => AppApi.list(),
  });

  /** 技能引用（落地页形态 = pending pill）：勾选态按 skill pill 计，
      切换增删（dispatch 发送时 readSkill 读全文注入，对齐会话 ⚡token 语义） */
  const referencedSkills = pending
    .filter((p) => p.kind === "skill")
    .map((p) => p.ref);
  const handleToggleSkill = (name: string) => {
    if (referencedSkills.includes(name)) {
      removePending(name);
    } else {
      addPending({ label: name, ref: name, kind: "skill" });
    }
  };

  /** 选择器本地文件：仅取路径，内容校验（512KB/权限）在 addLocalFile 内 */
  const handlePickLocalFiles = async () => {
    let paths: string[] | null;
    try {
      paths = await invoke<string[] | null>("file:pickLocalFiles");
    } catch {
      toast.error(t("newTask:attach.readFailed"));
      return;
    }
    if (!paths) {
      return; // 取消/空选静默
    }
    for (const absPath of paths) {
      await addLocalFile(absPath);
    }
  };

  /** 模式为草稿态：写 store，session 创建后由 dispatch setMode 落库 */
  const handleSelectMode = (next: SessionMode) => {
    setMode(next);
  };

  return (
    <>
      <DropdownMenu>
        <IconTooltip label={t("newTask:attach.title")}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("newTask:attach.title")}
              className="h-8 w-8 shrink-0 p-0 hover:bg-primary-subtle hover:text-primary"
            >
              <Plus className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
        </IconTooltip>
        <DropdownMenuContent
          align="start"
          className="w-52 border border-border/50 rounded-lg shadow-lg"
        >
          <DropdownMenuItem onClick={() => void handlePickLocalFiles()}>
            <FilePlus />
            {t("chat:plus.addFile")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setLibraryOpen(true)}>
            <Library />
            {t("chat:plus.library")}
          </DropdownMenuItem>
          <DropdownMenuSub onOpenChange={setWorkspaceOpen}>
            <DropdownMenuSubTrigger>
              <FilePlus />
              {t("newTask:attach.workspaceFile")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-64 w-72 overflow-y-auto border border-border/50 rounded-lg shadow-lg">
              {workspaceFiles && workspaceFiles.length > 0 ? (
                workspaceFiles.map((rel) => (
                  <DropdownMenuItem
                    key={rel}
                    title={rel}
                    onClick={() =>
                      addPending({ label: rel, ref: rel, kind: "file" })
                    }
                  >
                    <span className="truncate">{rel}</span>
                  </DropdownMenuItem>
                ))
              ) : (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">
                  {t(
                    workspaceId === null
                      ? hasWorkspaces
                        ? "newTask:attach.selectWorkspaceFirst"
                        : "newTask:context.noWorkspace"
                      : "newTask:attach.noFiles",
                  )}
                </p>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Sparkles />
              {t("chat:plus.mode")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="border border-border/50 rounded-lg shadow-lg">
              {MODES.map((item) => (
                <DropdownMenuItem
                  key={item.value}
                  onClick={() => handleSelectMode(item.value)}
                >
                  <span className="truncate">{t(item.labelKey)}</span>
                  {item.value === mode && (
                    <Check className="ml-auto h-4 w-4 shrink-0 text-primary" />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <ExpertSubMenu
            onPick={setAssistantId}
            currentAssistantId={assistantId ?? undefined}
          />
          {/* 应用绑定子面板（2026-11-12 优化）：待创建会话预先绑定——草稿态
              写 store，dispatch setApp 落库；空态给导航入口（应用页新建） */}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <LayoutGrid />
              {t("newTask:attach.app")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-64 w-64 overflow-y-auto border border-border/50 rounded-lg shadow-lg">
              {(appsQuery.data ?? []).length > 0 ? (
                (appsQuery.data ?? []).map((app) => (
                  <DropdownMenuItem
                    key={app.id}
                    title={app.description ?? app.name}
                    onClick={() => setAppId(app.id)}
                  >
                    <span className="truncate">{app.name}</span>
                    {app.id === appId && (
                      <Check className="ml-auto h-4 w-4 shrink-0 text-primary" />
                    )}
                  </DropdownMenuItem>
                ))
              ) : (
                <>
                  <p className="px-2 py-1.5 text-xs text-muted-foreground">
                    {t("newTask:attach.appEmpty")}
                  </p>
                  <DropdownMenuItem onClick={() => navigate(APPS_ROUTE)}>
                    {t("newTask:attach.appGoCreate")}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <SkillSubMenu
            onImport={() => setImportOpen(true)}
            referencedSkills={referencedSkills}
            onToggleSkill={handleToggleSkill}
          />
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate(MCP_ROUTE)}>
            <Plug />
            {t("chat:plus.connector")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <SkillImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <LibraryPickerDialog
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onPick={(files) => {
          // 远程态：逐条远端 read 预检（512KiB 同口径守卫在服务端）+
          // 按 id 挂 pill；本地态：storagePath 走 addLocalFile 既有链
          void (async () => {
            const failed: string[] = [];
            for (const file of files) {
              if (remoteHost && file.id !== undefined) {
                if (isImagePath(file.name)) {
                  addPending({
                    label: file.name,
                    ref: file.name,
                    kind: "localFile",
                    id: file.id,
                  });
                  continue;
                }
                try {
                  await remoteLibraryText(file.id, remoteHost.connId);
                  addPending({
                    label: file.name,
                    ref: file.name,
                    kind: "localFile",
                    id: file.id,
                  });
                } catch {
                  failed.push(file.name);
                }
              } else {
                await addLocalFile(file.storagePath);
              }
            }
            if (failed.length > 0) {
              toast.error(
                t("chat:library.pickAttachFailed", {
                  names: failed.join("、"),
                }),
              );
            }
          })();
        }}
      />
    </>
  );
}
