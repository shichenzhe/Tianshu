// src-react/domains/ai/uitest/components/case-table/case-row-menu.tsx
/**
 * 行菜单与行级操作（DR 批1 Task 13，规格 2026-12-19 DR18–DR20）。
 * - useRunCase：行尾悬停的「运行」与菜单的「运行」共用一份——runCase(id,
 *   { observe: false })（R18 省流：列表页没有观察消费者，缺省 true 会让主进程
 *   对 ephemeral page 全程空转产帧），跑完提示 list.toastRunDone，失效用例
 *   列表（最近结果在行上）与运行统计（近 10 次）。
 * - CaseRowMenu：行尾「⋯」的触发器由调用方经 children 传入（表格把它放在行
 *   操作格里，菜单右对齐）。私有行：打开、运行、复制一份、移动到…、优先级…、
 *   停用或启用、发布到团队、删除用例。团队只读行（centralId 非空串，判定是
 *   lib/case-table 的 isPublished）：打开、运行、从团队同步、在团队区打开、
 *   移动到…、优先级…（目录与优先级是本地字段，DR70；启停与删除被 R69 拦，
 *   UI 双层不给入口）。
 * - 发布相关的分流是旧 CaseRow 的原样搬迁，逻辑不改：publishBlockKey /
 *   handlePublish / doPublish / handleSync 与三种同步提示——
 *   R62/R73 拒发 UI 预检双层（登录态文件行永久拒发，文案引导重录铸凭据；
 *   缺 baseUrl 拒发）；credentialId 行（R85 三态）开携带对话框
 *   （PublishCarryDialog）而不是裸拒发；无团队连接前置提示不开对话框
 *   （评审 M1）；同步 detached=true=中心已删（已恢复私有可编辑）、
 *   credentialSkipped=团队凭据软删跳过对齐、否则已同步。发布成功后失效
 *   列表即得只读行（centralId 由主进程回填）。
 * - 复制与移动的对话框在页面那层：复制要全量行做源下拉，移动对话框批量条
 *   （Task 14）也要用——这里只回调 onDuplicate / onMove。携带对话框只属于
 *   这一行，状态留在菜单里；优先级对话框是共享件（priority-dialog.tsx，
 *   批量条也用），这里只持有开合状态。「在团队区打开」跳团队分区
 *   （TeamView 接 ?focus=）。删除走 useConfirm（list.deleteTitle /
 *   list.deleteBody，红色确定）。
 * - 改动了用例数据（启停、删除、发布、同步、运行、优先级）之后失效
 *   ["uitest","cases"] 前缀键——同时命中带与不带 workspaceId 的列表查询。删除
 *   与从团队同步另外失效运行列表（invalidateAfterCaseWrite：删用例级联删运行行，
 *   运行记录页 JOIN 不到这一行了；同步把团队侧的用例名写回本地，运行列表行的
 *   caseName 跟着变）。
 * - 在途防重（DR 批1 终审修复）：启停 / 删除 / 发布 / 同步四件事共用一个 ref
 *   守卫 + busy 状态——useConfirm 一确认就关框、菜单项选中时菜单也已关，在途
 *   窗口里没有留驻的闸；在途中「⋯」触发器看着是禁用（aria-disabled）并
 *   转圈（可见反馈），入口函数里直接返回（判据）。触发器不用原生 disabled
 *   （P3-87）：Radix 关菜单时把焦点还给触发器，原生禁用的按钮聚不上焦，键盘
 *   用户做完一次操作后焦点会掉到页面底部——所以在途时触发器「看着是禁用、
 *   打不开菜单，但仍然可聚焦」，开菜单的动作由触发器上的两个事件守卫拦掉，
 *   菜单根本身保持非受控。行操作格容器靠触发器上的 aria-busy 在途期间保持
 *   露出（case-table.tsx 的 RowActionsCell）。
 */
import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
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
  Loader2,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestCaseRow } from "../../api/uitest.api";
import { invalidateAfterCaseWrite } from "../../hooks/invalidate-after-case-write";
import { isPublished, toPriority } from "../../lib/case-table";
import { runStatusKey } from "../../lib/display";
import { useConfirm } from "../confirm-dialog";
import { PriorityDialog } from "./priority-dialog";
import { PublishCarryDialog } from "./publish-carry-dialog";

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
  /** 启停 / 删除 / 发布 / 同步四件事里有在途的：触发器显示禁用态（aria-disabled，
   *  不用原生 disabled——理由见触发器处）并转圈 */
  busy: boolean;
  /** 登录态用例的携带对话框开没开 */
  carryOpen: boolean;
  setCarryOpen: (open: boolean) => void;
  /** 确认框的渲染结果，持有者把它放在 JSX 里 */
  confirmDialog: ReactNode;
}

/** 行菜单各项的行为：打开 / 启停 / 删除 / 发布 / 同步。发布分流四件是旧
 *  CaseRow 的原样搬迁。
 *  在途防重：useConfirm 一确认就关框，菜单项选中时菜单也已关——在途窗口里
 *  没有留驻的闸。四件事共用一个 ref 守卫（判据：state 更新是异步的，挡不住
 *  同一轮的连点）加一个 busy 状态（可见反馈：「⋯」触发器看着是禁用并转圈
 *  ——aria-disabled，不用原生 disabled，理由见触发器处）。
 *  守卫放在动作入口（删除在出确认框之前；发布 / 同步在前置提示之后、通道
 *  调用之前） */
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
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [carryOpen, setCarryOpen] = useState(false);

  /** 四件事共用的在途闸：在途中再进来直接返回；跑完（成功或失败）复位 */
  async function exclusive(action: () => Promise<void>): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function reportFailure(e: unknown): void {
    toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
  }

  /** 失效用例列表（["uitest","cases"] 前缀键，带与不带 workspaceId 的都命中）——
   *  只有启停 / 发布用（不进运行列表）；删除与从团队同步走
   *  invalidateAfterCaseWrite（连带运行列表） */
  async function invalidateCases(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
  }

  async function handleToggle(next: boolean) {
    await exclusive(async () => {
      try {
        await UitestApi.caseUpdate(row.id, { enabled: next });
        await invalidateCases();
      } catch (e) {
        reportFailure(e);
      }
    });
  }

  /** 删除：先确认（红色确定、写明运行历史一并删），确认后调通道、提示、失效
   *  用例列表与运行列表（运行历史随用例级联删了）；失败 toast。入口守卫在出确认框
   *  之前 */
  async function requestDelete() {
    if (busyRef.current) return;
    const confirmed = await confirm({
      title: t("uitest:list.deleteTitle"),
      description: t("uitest:list.deleteBody", { name: row.name }),
      destructive: true,
    });
    if (!confirmed || busyRef.current) return;
    await exclusive(async () => {
      try {
        await UitestApi.caseDelete(row.id);
        toast.success(t("uitest:list.toastDeleted"));
        await invalidateAfterCaseWrite(queryClient);
      } catch (e) {
        reportFailure(e);
      }
    });
  }

  /** 发布到团队（R61 + 四期四线 R85 三态）：UI 预检分流——legacy 登录态
   *  文件拒发引导重录 / 缺 baseUrl 拒发 / 无连接前置提示（评审 M1——不
   *  开携带对话框）/ 登录态行开携带对话框（勾选面）/ 普通行直发（通道
   *  调用与二线零 diff）；成功 toast 后失效列表——centralId 已由主进程
   *  回填，行即转只读缓存形态。在途中前置提示照旧给，通道不再发 */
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
      if (!busyRef.current) setCarryOpen(true);
      return;
    }
    void doPublish(undefined);
  }

  /** 通道调用收口（普通行直发 opts=undefined——载荷恰 {caseId, connId}
   *  二线零 diff；携带路径带 carryCredential/teamCredentialName）。携带对话框
   *  的「发布」也走这里：对话框开着时在途窗口里再确认一次不会发第二个 */
  async function doPublish(opts?: PublishOptions) {
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    await exclusive(async () => {
      try {
        await (opts === undefined
          ? UitestApi.casePublishToTeam(row.id, teamConnId)
          : UitestApi.casePublishToTeam(row.id, teamConnId, opts));
        toast.success(t("uitest:list.publishOk"));
        await invalidateCases();
      } catch (e) {
        reportFailure(e);
      }
    });
  }

  /** 从团队同步（R67/R68）：detached=true=中心已删（主进程已恢复私有
   *  可编辑），toast 后失效列表即得；成功为五字段权威刷新——用例名也在其中
   *  （主进程经 upsertCentralCache 落 name），所以连同运行列表一起失效 */
  async function handleSync() {
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    await exclusive(async () => {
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
        await invalidateAfterCaseWrite(queryClient);
      } catch (e) {
        reportFailure(e);
      }
    });
  }

  return {
    openDetail: () => navigate(`/module/ai/uitest/case/${row.id}`),
    // 中心 id 编码后再拼进查询串：含 & / # / 空格时参数不会被截
    openInTeam: () =>
      navigate(
        `/module/ai/uitest/team?focus=${encodeURIComponent(row.centralId as string)}`,
      ),
    toggleEnabled: (next) => void handleToggle(next),
    requestDelete,
    publish: handlePublish,
    doPublish,
    sync: handleSync,
    busy,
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

/** 会在「⋯」触发器上打开菜单的按键：Radix 的 DropdownMenuTrigger 上 Enter /
 *  空格切换开合、ArrowDown 打开（ArrowUp 一并拦——在途时触发器上不该有任何
 *  开菜单的动作）。Tab 不在其中：在途时焦点照常能离开 */
const MENU_OPEN_KEYS: readonly string[] = [
  "Enter",
  " ",
  "ArrowDown",
  "ArrowUp",
];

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

  /** 在途时拦掉开菜单的指针动作（Radix 的触发器在 pointerdown 上切换开合） */
  function guardPointerDown(event: PointerEvent<HTMLButtonElement>): void {
    if (actions.busy) event.preventDefault();
  }

  /** 在途时拦掉会开菜单的键；Tab 等别的键不拦 */
  function guardKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (actions.busy && MENU_OPEN_KEYS.includes(event.key)) {
      event.preventDefault();
    }
  }

  return (
    <>
      {/* 在途反馈：菜单已关，菜单项的 disabled 不算可见——「⋯」触发器旁转圈 */}
      {actions.busy && (
        <Loader2
          className="size-4 animate-spin text-muted-foreground"
          aria-hidden="true"
        />
      )}
      {/* 在途时触发器「看着是禁用、打不开菜单，但仍然可聚焦」——用 aria-disabled
          而不是原生 disabled：Radix 关菜单时把焦点还给触发器，原生禁用的按钮
          focus() 无效，键盘用户做完一次操作后焦点会掉到页面底部（body）。
          aria-busy 留给行操作格容器（has-[[aria-busy=true]]:opacity-100）在途
          期间保持露出。开菜单的动作在下面两个事件守卫里拦掉：Radix 把传进来的
          处理器排在自己的之前，后者检查 defaultPrevented——菜单根本身保持
          非受控 */}
      <DropdownMenu>
        <DropdownMenuTrigger
          asChild
          aria-busy={actions.busy}
          aria-disabled={actions.busy}
          onPointerDown={guardPointerDown}
          onKeyDown={guardKeyDown}
        >
          {children}
        </DropdownMenuTrigger>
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
                disabled={actions.busy}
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
                disabled={actions.busy}
              />
              <DropdownMenuSeparator />
              {/* 发布到团队：拒发 UI 预检先行分流（登录态/baseUrl/无连接） */}
              <MenuLine
                icon={<CloudUpload aria-hidden="true" />}
                label={t("uitest:list.publishButton")}
                onSelect={actions.publish}
                disabled={actions.busy}
              />
              <DropdownMenuSeparator />
              <MenuLine
                icon={<Trash2 aria-hidden="true" />}
                label={t("uitest:rowMenu.delete")}
                destructive
                onSelect={() => void actions.requestDelete()}
                disabled={actions.busy}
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
        open={priorityOpen}
        onOpenChange={setPriorityOpen}
        workspaceId={workspaceId}
        caseIds={[row.id]}
        initial={toPriority(row.priority)}
      />
    </>
  );
}
