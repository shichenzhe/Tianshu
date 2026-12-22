// src-react/domains/ai/uitest/components/case-detail/case-header.tsx
/**
 * 用例详情页的标题行（DR 批3 Task 13-A；规格 DR38、DR46、DR70；裁定 B3-8、B3-9、
 * B3-16）：返回、用例名、最近结果（运行中 / 上一次的结果 / 未运行）、「不稳定」徽标；
 * 右侧「运行 ▾」「录制」「编辑」「⋯」。只照 props 画——取数、跳转与离开都在页面。
 * - 「运行 ▾」（DR46）：菜单一项「运行」；用例开了 HAR 录制且有文件（harFiles 非空）
 *   时，分隔后每个文件一项「回放 <文件名>」——两种都是运行，团队只读行照常。本页
 *   发起的运行还没开跑时触发器转圈并禁用（starting）。
 * - 「录制」「编辑」只给可编辑的行（canEdit：私有行且步骤解析得了）。团队只读行
 *   没有（DR38 / R69），步骤解析不了的行也没有（PA 批 4b 终审修复波）。点下去做
 *   什么由页面定（onRecord / onEdit）。
 * - 「⋯」随行型变（DR70）：私有行——复制一份 / 导出 spec / 发布到团队 / 停用或启用 /
 *   删除用例；已发布行——复制一份 / 导出 spec / 从团队同步（启停与删除被 R69 拦，
 *   UI 双层不给入口）。启停、发布、同步、删除取自 useCaseActions（在途防重、携带
 *   对话框的开合、确认框都在那里）；在途时「⋯」触发器「看着是禁用、打不开菜单，但
 *   仍然可聚焦」——守卫在 case-table/busy-menu-trigger，与用例表格的行菜单共用一份
 *   （P3-87）。菜单项打开的对话框关框后焦点回到「⋯」触发器，而不是随菜单项卸载
 *   落到 body（删除确认框是 B3-16 / P3-90；复制一份与发布到团队的携带对话框是
 *   DR 批4 Task 9 的 B4-22——页面与 useCaseActions 把触发器随开合状态存着，再交给
 *   对话框的 useReturnFocus）。
 * - 导出 spec 自旧详情页 handleExportSpec 原样搬入（R39 逃生舱）。
 * - 编辑态（editing）整个操作区不出（B3-8）。
 */
import { useRef, type JSX, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  ArrowLeft,
  Ban,
  ChevronDown,
  CircleCheck,
  CircleDot,
  CloudUpload,
  Copy,
  Download,
  Ellipsis,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
  type UitestHarFile,
} from "../../api/uitest.api";
import type { CaseActions } from "../../hooks/use-case-actions";
import type { ReturnFocusTarget } from "../../hooks/use-return-focus";
import { isPublished } from "../../lib/case-table";
import { buildSpecSource } from "../../lib/spec-export";
import { BusyMenuTrigger } from "../case-table/busy-menu-trigger";
import { HOVER_CLASS, POPOVER_CLASS } from "../runs-classes";
import { StatusPill } from "../status-pill";

export interface CaseHeaderProps {
  row: UitestCaseRow;
  /** 这个用例此刻有运行在跑（caseRunStats 的 runningCaseIds） */
  running: boolean;
  flaky: boolean;
  /** 编辑态：操作区整个不出 */
  editing: boolean;
  /** 私有行且步骤解析得了：出「录制」「编辑」 */
  canEdit: boolean;
  /** 用例开了 HAR 录制时的文件列表；null = 没开 */
  harFiles: readonly UitestHarFile[] | null;
  /** 本页发起的运行还没开跑：「运行」转圈 */
  starting: boolean;
  onBack: () => void;
  onRun: () => void;
  onReplayHar: (name: string) => void;
  onRecord: () => void;
  onEdit: () => void;
  /** 「⋯ → 复制一份」：页面打开复制用例对话框。options.returnFocusTo 是关框后
   *  焦点还给谁——这里是「⋯」触发器（经菜单项打开，裁定 B4-22） */
  onDuplicate: (options?: { returnFocusTo?: ReturnFocusTarget }) => void;
  actions: CaseActions;
}

/** 标题行右侧按钮的外观（规范里的悬停效果，runs-classes） */
const ACTION_CLASS = `h-7 ${HOVER_CLASS}`;

/** 「⋯」触发器：在途时看着是禁用（aria-disabled 带出禁用外观——与用例表格的
 *  行菜单同一串，case-table.tsx），但仍然可聚焦（终审修复波 R-10：此前只打
 *  aria-disabled 标记、没有外观） */
const MENU_TRIGGER_CLASS =
  "h-7 w-7 aria-disabled:pointer-events-none aria-disabled:opacity-50";

/** 导出 spec（三期 Task 8，R39 逃生舱；自旧详情页 handleExportSpec 原样搬入）：
 *  渲染层生成模板（lib/spec-export 纯模板零依赖）→ 主进程保存对话框写盘
 *  （uitest:exportSpec）；步骤 JSON 非法与 IPC 失败 toast，用户取消静默 */
async function exportSpec(row: UitestCaseRow, t: TFunction): Promise<void> {
  const outcome = buildSpecSource({
    name: row.name,
    baseUrl: row.baseUrl,
    stepsJson: row.stepsJson,
  });
  if (outcome.code === null) {
    toast.error(t("uitest:detail.exportFailed", { message: outcome.error }));
    return;
  }
  try {
    const saved = await UitestApi.exportSpec(row.name, outcome.code);
    if (saved !== null) {
      toast.success(t("uitest:detail.specExported"));
    }
  } catch (e) {
    toast.error(t("uitest:detail.exportFailed", { message: mapIpcError(e) }));
  }
}

/** 「返回」：去哪由页面定（onBack——站内来过后退，直接落在详情页去用例页）。
 *  查无此用例的页内空态也只用它（标题行只剩「返回」，B3-24） */
export function CaseBackButton({
  onClick,
}: {
  onClick: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      type="button"
      data-testid="case-back"
      variant="ghost"
      size="sm"
      className="h-7 px-1.5 text-muted-foreground hover:text-primary"
      onClick={onClick}
    >
      <ArrowLeft aria-hidden="true" />
      {t("uitest:detail.back")}
    </Button>
  );
}

/** 「⋯」菜单里的一行：图标 + 文案；键盘与鼠标选中都走 onSelect */
function HeaderMenuItem({
  icon,
  label,
  onSelect,
  disabled,
  destructive,
}: {
  icon: ReactNode;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** 破坏性操作：红字 */
  destructive?: boolean;
}): JSX.Element {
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

export function CaseHeader({
  row,
  running,
  flaky,
  editing,
  canEdit,
  harFiles,
  starting,
  onBack,
  onRun,
  onReplayHar,
  onRecord,
  onEdit,
  onDuplicate,
  actions,
}: CaseHeaderProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const published = isPublished(row);
  const hasHarFiles = harFiles !== null && harFiles.length > 0;
  // 「⋯」触发器的元素：菜单项打开的对话框（删除确认框、复制用例、发布携带）关框后
  // 焦点还到它。ref 经 BusyMenuTrigger 放在 DropdownMenuTrigger 上——Radix 把它与
  // 自己内部的 triggerRef 合并，asChild 再转给传入的子按钮，拿到的就是那个按钮
  // （case-row-menu 同款）
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div
      data-testid="case-header"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/50 px-3 py-2"
    >
      <CaseBackButton onClick={onBack} />
      <h2
        data-testid="case-name"
        className="min-w-0 truncate text-sm font-semibold text-foreground"
        title={row.name}
      >
        {row.name}
      </h2>
      <StatusPill
        status={running ? "running" : (row.lastRunStatus ?? "never")}
      />
      {flaky && <StatusPill status="flaky" />}
      {!editing && (
        <div
          data-testid="case-actions"
          className="ml-auto flex items-center gap-2"
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                data-testid="case-run-menu"
                variant="outline"
                size="sm"
                className={ACTION_CLASS}
                disabled={starting}
              >
                {starting ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Play aria-hidden="true" />
                )}
                {t("uitest:rowMenu.run")}
                <ChevronDown className="ml-0.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className={POPOVER_CLASS}>
              <DropdownMenuItem data-testid="case-run" onSelect={() => onRun()}>
                <Play aria-hidden="true" />
                {t("uitest:rowMenu.run")}
              </DropdownMenuItem>
              {hasHarFiles && (
                <>
                  <DropdownMenuSeparator />
                  {harFiles.map((file) => (
                    <DropdownMenuItem
                      key={file.name}
                      data-testid="case-run-har"
                      onSelect={() => onReplayHar(file.name)}
                    >
                      <RefreshCw aria-hidden="true" />
                      {t("uitest:detail.header.replayHar", { name: file.name })}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {canEdit && (
            <>
              <Button
                type="button"
                data-testid="case-record"
                variant="outline"
                size="sm"
                className={ACTION_CLASS}
                onClick={onRecord}
              >
                <CircleDot className="h-3.5 w-3.5" aria-hidden="true" />
                {t("uitest:recorder.record")}
              </Button>
              <Button
                type="button"
                data-testid="case-edit"
                variant="outline"
                size="sm"
                className={ACTION_CLASS}
                onClick={onEdit}
              >
                <Pencil aria-hidden="true" />
                {t("uitest:detail.header.edit")}
              </Button>
            </>
          )}
          {/* 在途反馈：菜单已关，菜单项的 disabled 不算可见——「⋯」触发器旁转圈 */}
          {actions.busy && (
            <Loader2
              className="size-4 animate-spin text-muted-foreground"
              aria-hidden="true"
            />
          )}
          <DropdownMenu>
            <BusyMenuTrigger ref={triggerRef} busy={actions.busy}>
              <Button
                type="button"
                data-testid="case-menu"
                variant="ghost"
                size="icon"
                className={MENU_TRIGGER_CLASS}
                aria-label={t("uitest:table.rowMenu")}
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </BusyMenuTrigger>
            <DropdownMenuContent align="end" className={POPOVER_CLASS}>
              <HeaderMenuItem
                icon={<Copy aria-hidden="true" />}
                label={t("uitest:rowMenu.duplicate")}
                onSelect={() => onDuplicate({ returnFocusTo: triggerRef })}
              />
              <HeaderMenuItem
                icon={<Download aria-hidden="true" />}
                label={t("uitest:detail.exportSpec")}
                onSelect={() => void exportSpec(row, t)}
              />
              {published ? (
                <HeaderMenuItem
                  icon={<RefreshCw aria-hidden="true" />}
                  label={t("uitest:list.syncButton")}
                  onSelect={() => void actions.sync()}
                  disabled={actions.busy}
                />
              ) : (
                <>
                  <HeaderMenuItem
                    icon={<CloudUpload aria-hidden="true" />}
                    label={t("uitest:list.publishButton")}
                    // 携带对话框关框后焦点还到「⋯」触发器
                    onSelect={() =>
                      actions.publish({ returnFocusTo: triggerRef })
                    }
                    disabled={actions.busy}
                  />
                  <DropdownMenuSeparator />
                  <HeaderMenuItem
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
                  <HeaderMenuItem
                    icon={<Trash2 aria-hidden="true" />}
                    label={t("uitest:detail.deleteCase")}
                    destructive
                    // 确认框关框后焦点还到「⋯」触发器（传 ref：真删后页面已卸载、
                    // 取不到当前值就不聚焦——裁定 B3-16 / 台账 P3-90）
                    onSelect={() =>
                      void actions.requestDelete({ returnFocusTo: triggerRef })
                    }
                    disabled={actions.busy}
                  />
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}
