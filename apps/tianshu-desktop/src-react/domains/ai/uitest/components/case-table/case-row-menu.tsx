// src-react/domains/ai/uitest/components/case-table/case-row-menu.tsx
/**
 * 行菜单与行级操作（DR 批1 Task 13，规格 2026-12-19 DR18–DR20）。
 * - useRunCase：行尾悬停的「运行」与菜单的「运行」共用一份——runCase(id,
 *   { observe: false })（R18 省流：列表页没有观察消费者，缺省 true 会让主进程
 *   对 ephemeral page 全程空转产帧），跑完提示 list.toastRunDone，失效用例
 *   列表（最近结果在行上）与运行统计（近 10 次）。
 * - CaseRowMenu：行尾「⋯」的触发器由调用方经 children 传入（表格把它放在行
 *   操作格里，菜单右对齐）。私有行：打开、运行、复制一份、移动到…、优先级…、
 *   停用或启用、发布到团队、删除用例。团队只读行（centralId 非空）：打开、
 *   运行、从团队同步、在团队区打开、移动到…、优先级…（目录与优先级是本地
 *   字段，DR70；启停与删除被 R69 拦，UI 双层不给入口）。
 * - 发布相关的分流是旧 CaseRow 的原样搬迁，逻辑不改：publishBlockKey /
 *   handlePublish / doPublish / handleSync 与三种同步提示——
 *   R62/R73 拒发 UI 预检双层（登录态文件行永久拒发，文案引导重录铸凭据；
 *   缺 baseUrl 拒发）；credentialId 行（R85 三态）开携带对话框
 *   （PublishCarryDialog）而不是裸拒发；无团队连接前置提示不开对话框
 *   （评审 M1）；同步 detached=true=中心已删（已恢复私有可编辑）、
 *   credentialSkipped=团队凭据软删跳过对齐、否则已同步。发布成功后失效
 *   列表即得只读行（centralId 由主进程回填）。
 * - 复制与移动的对话框在页面那层：复制要全量行做源下拉，移动对话框批量条
 *   （Task 14）也要用——这里只回调 onDuplicate / onMove。携带对话框与优先级
 *   对话框只属于这一行，状态留在菜单里。「在团队区打开」跳团队分区
 *   （TeamView 接 ?focus=）。删除走 useConfirm（list.deleteTitle /
 *   list.deleteBody，红色确定）。
 * - 改动了用例数据（启停、删除、发布、同步、运行、优先级）之后失效
 *   ["uitest","cases"] 前缀键——同时命中带与不带 workspaceId 的列表查询。
 */
import {
  useCallback,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Ban,
  CircleCheck,
  CloudUpload,
  Copy,
  ExternalLink,
  Flag,
  FolderInput,
  FolderOpen,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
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
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestPriority,
} from "../../api/uitest.api";
import { PRIORITY_OPTIONS } from "../../lib/case-table";
import { runStatusKey } from "../../lib/display";
import { useConfirm } from "../confirm-dialog";
import { PublishCarryDialog } from "./publish-carry-dialog";
import { FormField, FormFooter, PrioritySelect } from "./selects";

// —— 行级「运行」 ——

export interface RunCaseAction {
  /** 这次运行还没跑完（按钮转圈、禁用） */
  running: boolean;
  run: () => Promise<void>;
}

/** 行级「运行」：行尾按钮与行菜单共用一份，在途状态同源 */
export function useRunCase(row: UitestCaseRow): RunCaseAction {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const [running, setRunning] = useState(false);

  const run = useCallback(async () => {
    setRunning(true);
    try {
      // observe 显式 false（R18 省流）：列表页无观察消费者，缺省 true 会
      // 让主进程对 ephemeral page 全程空转产帧（review Important 2）
      const summary = await UitestApi.runCase(row.id, { observe: false });
      toast.success(
        t("uitest:list.toastRunDone", {
          status: t(runStatusKey(summary.status)),
        }),
      );
      // 最近结果在用例行上、近 10 次在运行统计里：两个查询一起失效
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] }),
        queryClient.invalidateQueries({ queryKey: ["uitest", "runStats"] }),
      ]);
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setRunning(false);
    }
  }, [queryClient, row.id, t]);

  return { running, run };
}

// —— 行菜单 ——

/** 页面给行菜单的上下文：发布 / 同步的目标连接、本地字段对话框的归属空间，
 *  与两个页面层对话框的入口 */
export interface CaseRowActions {
  /** 当前工作空间——caseSetPriority 的入参 */
  workspaceId: number;
  /** 发布 / 同步的目标连接（已配置 memberAk 且已连接者取首个）；null=没有 */
  teamConnId: string | null;
  /** 「复制一份」：页面打开复制用例对话框（源用例是这一行） */
  onDuplicate: (row: UitestCaseRow) => void;
  /** 「移动到…」：页面打开移动对话框（caseIds 是这一行） */
  onMove: (row: UitestCaseRow) => void;
}

export interface CaseRowMenuProps extends CaseRowActions {
  row: UitestCaseRow;
  /** 与行尾「运行」按钮同一份 */
  run: RunCaseAction;
  /** 「⋯」触发器按钮 */
  children: ReactElement;
}

/** 已发布/已拉取行（centralId 非空）：只读缓存——R69 repo 拦编辑/删除，
 *  UI 双层移除入口，编辑走团队区。表格的「团队只读」徽标同一个判定 */
export function isPublished(row: UitestCaseRow): boolean {
  return typeof row.centralId === "string" && row.centralId !== "";
}

/** 行上的优先级列（testCase.priority，number | null）→ UitestPriority：
 *  0–3 之外（未设置、异常值）都当未设置。表格的优先级格与「优先级…」对话框
 *  的下拉初值共用 */
export function toPriority(value: number | null): UitestPriority | null {
  return PRIORITY_OPTIONS.find((priority) => priority === value) ?? null;
}

/** 发布拒发 UI 预检（R62/R73 双层的 UI 侧；主进程前置仍兜底）——四期四线
 *  R85 三态：登录态文件行永久拒发（legacy 不可携带，文案引导重录铸凭据）；
 *  缺 baseUrl 拒发；credentialId 行不再裸拒发——开携带对话框（勾选面） */
function publishBlockKey(row: UitestCaseRow): string | null {
  if (row.storageStateRelPath !== null) {
    return "uitest:list.publishBlockedLegacy";
  }
  if (!row.baseUrl) {
    return "uitest:list.publishBlockedBaseUrl";
  }
  return null;
}

/** 携带对话框确认时交给发布通道的选项 */
interface PublishOptions {
  carryCredential: boolean;
  teamCredentialName?: string;
}

interface RowMenuActions {
  openDetail: () => void;
  openInTeam: () => void;
  toggleEnabled: (next: boolean) => void;
  requestDelete: () => Promise<void>;
  publish: () => void;
  doPublish: (opts?: PublishOptions) => Promise<void>;
  sync: () => Promise<void>;
  publishing: boolean;
  syncing: boolean;
  /** 登录态用例的携带对话框开没开 */
  carryOpen: boolean;
  setCarryOpen: (open: boolean) => void;
  /** 确认框的渲染结果，持有者把它放在 JSX 里 */
  confirmDialog: ReactNode;
}

/** 行菜单各项的行为：打开 / 启停 / 删除 / 发布 / 同步。发布分流四件是旧
 *  CaseRow 的原样搬迁 */
function useRowMenuActions({
  row,
  teamConnId,
}: {
  row: UitestCaseRow;
  teamConnId: string | null;
}): RowMenuActions {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [publishing, setPublishing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [carryOpen, setCarryOpen] = useState(false);

  async function handleToggle(next: boolean) {
    try {
      await UitestApi.caseUpdate(row.id, { enabled: next });
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  }

  /** 删除：先确认（红色确定、写明运行历史一并删），确认后调通道、提示、
   *  失效列表；失败 toast */
  async function requestDelete() {
    const confirmed = await confirm({
      title: t("uitest:list.deleteTitle"),
      description: t("uitest:list.deleteBody", { name: row.name }),
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await UitestApi.caseDelete(row.id);
      toast.success(t("uitest:list.toastDeleted"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  }

  /** 发布到团队（R61 + 四期四线 R85 三态）：UI 预检分流——legacy 登录态
   *  文件拒发引导重录 / 缺 baseUrl 拒发 / 无连接前置提示（评审 M1——不
   *  开携带对话框）/ 登录态行开携带对话框（勾选面）/ 普通行直发（通道
   *  调用与二线零 diff）；成功 toast 后失效列表——centralId 已由主进程
   *  回填，行即转只读缓存形态 */
  function handlePublish() {
    const blocked = publishBlockKey(row);
    if (blocked !== null) {
      toast.error(t(blocked));
      return;
    }
    if (teamConnId === null) {
      // 评审 M1：连接前置——无连接不进携带对话框（确认前即提示）
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    if (row.credentialId !== null) {
      // 登录态用例：携带对话框（勾选默认开 + 团队名缺省本地凭据名）
      setCarryOpen(true);
      return;
    }
    void doPublish(undefined);
  }

  /** 通道调用收口（普通行直发 opts=undefined——载荷恰 {caseId, connId}
   *  二线零 diff；携带路径带 carryCredential/teamCredentialName） */
  async function doPublish(opts?: PublishOptions) {
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    setPublishing(true);
    try {
      await (opts === undefined
        ? UitestApi.casePublishToTeam(row.id, teamConnId)
        : UitestApi.casePublishToTeam(row.id, teamConnId, opts));
      toast.success(t("uitest:list.publishOk"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setPublishing(false);
    }
  }

  /** 从团队同步（R67/R68）：detached=true=中心已删（主进程已恢复私有
   *  可编辑），toast 后失效列表即得；成功为五字段权威刷新 */
  async function handleSync() {
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    setSyncing(true);
    try {
      const result = await UitestApi.caseSyncFromTeam(row.id, teamConnId);
      if (result.detached) {
        toast.info(t("uitest:list.toastDetached"));
      } else if (result.credentialSkipped === true) {
        // R83：中心凭据软删跳过对齐——本地保留副本，用例照常可用
        toast.warning(t("uitest:team.credentialSkippedToast"));
      } else {
        toast.success(t("uitest:list.toastSynced"));
      }
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setSyncing(false);
    }
  }

  return {
    openDetail: () => navigate(`/module/ai/uitest/case/${row.id}`),
    openInTeam: () =>
      navigate(`/module/ai/uitest/team?focus=${row.centralId as string}`),
    toggleEnabled: (next) => void handleToggle(next),
    requestDelete,
    publish: handlePublish,
    doPublish,
    sync: handleSync,
    publishing,
    syncing,
    carryOpen,
    setCarryOpen,
    confirmDialog: dialog,
  };
}

interface MenuLineProps {
  icon: ReactNode;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** 破坏性操作：红字 */
  destructive?: boolean;
}

/** 菜单里的一行：图标 + 文案；键盘与鼠标选中都走 onSelect */
function MenuLine({
  icon,
  label,
  onSelect,
  disabled,
  destructive,
}: MenuLineProps) {
  return (
    <DropdownMenuItem
      onSelect={onSelect}
      disabled={disabled}
      className={cn(destructive && "text-destructive focus:text-destructive")}
    >
      {icon}
      {label}
    </DropdownMenuItem>
  );
}

/** 「移动到…」「优先级…」两项：目录与优先级是本地字段，私有行与团队只读行都有 */
function LocalFieldItems({
  onMove,
  onPriority,
}: {
  onMove: () => void;
  onPriority: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <>
      <MenuLine
        icon={<FolderInput aria-hidden="true" />}
        label={t("uitest:folder.moveTo")}
        onSelect={onMove}
      />
      <MenuLine
        icon={<Flag aria-hidden="true" />}
        label={t("uitest:rowMenu.priority")}
        onSelect={onPriority}
      />
    </>
  );
}

export function CaseRowMenu({
  row,
  run,
  workspaceId,
  teamConnId,
  onDuplicate,
  onMove,
  children,
}: CaseRowMenuProps) {
  const { t } = useTranslation(["uitest"]);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const actions = useRowMenuActions({ row, teamConnId });
  const published = isPublished(row);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="border border-border/50 rounded-lg shadow-lg"
        >
          <MenuLine
            icon={<FolderOpen aria-hidden="true" />}
            label={t("uitest:rowMenu.open")}
            onSelect={actions.openDetail}
          />
          <MenuLine
            icon={<Play aria-hidden="true" />}
            label={t("uitest:rowMenu.run")}
            onSelect={() => void run.run()}
            disabled={run.running}
          />
          <DropdownMenuSeparator />
          {published ? (
            <>
              <MenuLine
                icon={<RefreshCw aria-hidden="true" />}
                label={t("uitest:list.syncButton")}
                onSelect={() => void actions.sync()}
                disabled={actions.syncing}
              />
              {/* 在团队区打开：切团队分区并聚焦该中心用例 */}
              <MenuLine
                icon={<ExternalLink aria-hidden="true" />}
                label={t("uitest:list.openInTeamButton")}
                onSelect={actions.openInTeam}
              />
              <DropdownMenuSeparator />
              <LocalFieldItems
                onMove={() => onMove(row)}
                onPriority={() => setPriorityOpen(true)}
              />
            </>
          ) : (
            <>
              <MenuLine
                icon={<Copy aria-hidden="true" />}
                label={t("uitest:rowMenu.duplicate")}
                onSelect={() => onDuplicate(row)}
              />
              <LocalFieldItems
                onMove={() => onMove(row)}
                onPriority={() => setPriorityOpen(true)}
              />
              <MenuLine
                icon={
                  row.enabled ? (
                    <Ban aria-hidden="true" />
                  ) : (
                    <CircleCheck aria-hidden="true" />
                  )
                }
                label={t(
                  row.enabled
                    ? "uitest:rowMenu.disable"
                    : "uitest:rowMenu.enable",
                )}
                onSelect={() => actions.toggleEnabled(!row.enabled)}
              />
              <DropdownMenuSeparator />
              {/* 发布到团队：拒发 UI 预检先行分流（登录态/baseUrl/无连接） */}
              <MenuLine
                icon={<CloudUpload aria-hidden="true" />}
                label={t("uitest:list.publishButton")}
                onSelect={actions.publish}
                disabled={actions.publishing}
              />
              <DropdownMenuSeparator />
              <MenuLine
                icon={<Trash2 aria-hidden="true" />}
                label={t("uitest:rowMenu.delete")}
                destructive
                onSelect={() => void actions.requestDelete()}
              />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {actions.confirmDialog}
      {/* 登录态用例发布携带对话框（四期四线 T4——勾选默认开+缺省名）；
          团队只读行没有发布入口，对话框也不挂 */}
      {published ? null : (
        <PublishCarryDialog
          row={row}
          open={actions.carryOpen}
          onOpenChange={actions.setCarryOpen}
          onPublish={(opts) => void actions.doPublish(opts)}
        />
      )}
      <PriorityDialog
        row={row}
        workspaceId={workspaceId}
        open={priorityOpen}
        onOpenChange={setPriorityOpen}
      />
    </>
  );
}

// —— 「优先级…」对话框 ——

/** 优先级对话框（DR18 的「优先级…」）：选「未设置 / P0–P3」后调
 *  caseSetPriority——目录与优先级走专用通道，团队只读行也能改（DR70） */
function PriorityDialog({
  row,
  workspaceId,
  open,
  onOpenChange,
}: {
  row: UitestCaseRow;
  workspaceId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border/50 rounded-lg shadow-lg">
        <DialogHeader>
          <DialogTitle>{t("uitest:priority.label")}</DialogTitle>
        </DialogHeader>
        {/* 关着就不挂载：每次打开的初值都是这一行现在的优先级 */}
        <PriorityForm
          row={row}
          workspaceId={workspaceId}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** 表单的状态与提交：成功失效用例列表、关对话框；失败 toast 原因、不关 */
function PriorityForm({
  row,
  workspaceId,
  onDone,
}: {
  row: UitestCaseRow;
  workspaceId: number;
  onDone: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const fieldId = useId();
  const [priority, setPriority] = useState<UitestPriority | null>(() =>
    toPriority(row.priority),
  );
  const [saving, setSaving] = useState(false);

  async function handleSubmit() {
    if (saving) return;
    setSaving(true);
    try {
      await UitestApi.caseSetPriority({
        workspaceId,
        caseIds: [row.id],
        priority,
      });
      await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
      onDone();
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <FormField id={fieldId} label={t("uitest:priority.label")}>
        <PrioritySelect id={fieldId} value={priority} onChange={setPriority} />
      </FormField>
      <FormFooter
        submitting={saving}
        submitDisabled={false}
        onCancel={onDone}
        onSubmit={() => void handleSubmit()}
      />
    </div>
  );
}
