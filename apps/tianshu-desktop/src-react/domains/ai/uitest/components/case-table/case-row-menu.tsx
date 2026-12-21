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
 * - 启停 / 删除 / 发布 / 同步四件事的行为（发布拒发预检分流、携带对话框的开合
 *   状态、在途防重的 ref 守卫与 busy、删除确认框）自 DR 批3 Task 10 起在
 *   hooks/use-case-actions 的 useCaseActions（用例详情页标题行的「⋯」也用它）；
 *   这里的 useRowMenuActions 只留打开 / 在团队区打开两个导航，其余取自它。删除
 *   项把「⋯」触发器经 requestDelete 的 returnFocusTo 传回去——确认框关框后焦点
 *   回到触发器，而不是随菜单项卸载落到 body（裁定 B3-16 / 台账 P3-90）。
 * - 复制与移动的对话框在页面那层：复制要全量行做源下拉，移动对话框批量条
 *   （Task 14）也要用——这里只回调 onDuplicate / onMove。携带对话框只属于
 *   这一行，开合状态在 useCaseActions 里，对话框由这里挂；优先级对话框是共享件
 *   （priority-dialog.tsx，批量条也用），这里只持有开合状态。「在团队区打开」跳
 *   团队分区（TeamView 接 ?focus=）。
 * - 在途防重（DR 批1 终审修复）：在途中「⋯」触发器看着是禁用（aria-disabled）
 *   并转圈（可见反馈），入口函数里直接返回（判据）。触发器不用原生 disabled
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
import { useCaseActions, type CaseActions } from "../../hooks/use-case-actions";
import { isPublished, toPriority } from "../../lib/case-table";
import { runStatusKey } from "../../lib/display";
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

/** 行菜单各项的行为：打开 / 在团队区打开两个导航在这里；启停 / 删除 / 发布 /
 *  同步与它们的在途状态（busy）、携带对话框的开合、确认框都取自 useCaseActions
 *  （hooks/use-case-actions，DR 批3 Task 10 搬出；发布分流的说明在那里） */
function useRowMenuActions({
  row,
  teamConnId,
}: {
  row: UitestCaseRow;
  teamConnId: string | null;
}): {
  openDetail: () => void;
  openInTeam: () => void;
} & CaseActions {
  const navigate = useNavigate();
  const actions = useCaseActions({ row, teamConnId });

  return {
    openDetail: () => navigate(`/module/ai/uitest/case/${row.id}`),
    // 中心 id 编码后再拼进查询串：含 & / # / 空格时参数不会被截
    openInTeam: () =>
      navigate(
        `/module/ai/uitest/team?focus=${encodeURIComponent(row.centralId as string)}`,
      ),
    ...actions,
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
  // 「⋯」触发器的元素：删除确认框关框后焦点还到它（裁定 B3-16）。ref 放在
  // DropdownMenuTrigger 上——Radix 把它与自己内部的 triggerRef 合并，asChild 再
  // 转给传入的子按钮，拿到的就是那个按钮
  const triggerRef = useRef<HTMLButtonElement>(null);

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
          ref={triggerRef}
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
                // 确认框关框后焦点还到「⋯」触发器（传 ref：真删后行已卸载、取不到
                // 当前值就不聚焦——裁定 B3-16 / 台账 P3-90 的行菜单删除路径）
                onSelect={() =>
                  void actions.requestDelete({ returnFocusTo: triggerRef })
                }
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
