// src-react/domains/ai/orchestration/components/GraphVersionsDialog.tsx
/**
 * 编辑器的「历史版本」对话框（工作流版本历史批，设计 §5.5）：左栏版本列表，右栏选中
 * 那一版相对前一版的差异（graph-version-diff-pane）与「恢复到此版本」。数据面（两个
 * 查询、选中、恢复）全在 hooks/use-graph-versions，这里只做组装。
 * - 左栏：每行是按钮——版本号、「当前」（列表第一行才有）、来源徽标、时间，第二行是
 *   摘要一句；选中行底色更深、aria-current。列表自己的三态（读取中 / 读取失败 + 重试 /
 *   空）出在左栏里，这时没有选中行、右栏留空。
 * - 右栏四态照次序：取数中转圈 → 读取失败出原因与重试（手里有数据之后的后台重取失败
 *   不进这一态——差异照旧显示）→ 这一版已不在（详情回 null）→ 差异。差异为 null（没有
 *   可对照的上一版）时出一句说明：第 1 版「这是第一个版本」；选中的是列表最后一行、又
 *   不是第 1 版（留 50 版清理后最旧的一行，上一版已被清理）「更早的版本已被清理」；其余
 *   「无法对照」。
 * - 「恢复到此版本」在右栏底部，禁用原因写在按钮旁（不用原生 title），并经
 *   aria-describedby 与按钮关联：选中的是最新一版 → 禁用；编辑器有未保存的修改
 *   （canRestore 为假）→ 禁用——两条都成立时出前一条（它就是当前内容，保存了也不能
 *   恢复）。选中那一版的内容不在手（没到位 / 读取失败 / 已不在）不出按钮——看不见内容
 *   的版本不能发起恢复。恢复途中按钮 aria-disabled、不用原生 disabled——确认框关框后
 *   焦点还得还给它。
 * - 点「恢复」先过确认框：取消不调通道，确认后 restore()。对话框不随恢复成功关闭
 *   （成功后选中回到最新一版，右栏随即是「上一版 → 恢复后的版本」）。恢复成功后焦点移到
 *   新选中的「当前」行（useRestoredRowFocus）——恢复按钮在详情取数期间被卸载，确认框
 *   还回来的焦点会掉到对话框容器上；行按钮永不禁用。
 * - 右栏标成一个区域（role=region，以对话框标题为名），列表行 aria-controls 指向它——
 *   读屏用户点了一行才知道右栏换了内容。
 * - 两个对话框都是受控的、没有触发器：关框后还焦点走 hooks/use-return-focus（主对话框
 *   还给编辑器上打开它的那颗按钮，确认框还给「恢复到此版本」）。
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type RefObject,
} from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { CircleAlert, Loader2 } from "lucide-react";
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
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  HOVER_CLASS,
  POPOVER_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";
import { useReturnFocus } from "@/domains/ai/uitest/hooks/use-return-focus";
import type {
  GraphVersionDetail,
  GraphVersionListItem,
} from "../api/orchestration.api";
import {
  useGraphVersions,
  type GraphVersionsState,
  type RestoreSuccess,
} from "../hooks/use-graph-versions";
import {
  describeVersionSummary,
  versionSourceKey,
} from "../lib/graph-version-view";
import { GraphVersionDiffPane } from "./graph-version-diff-pane";

export interface GraphVersionsDialogProps {
  graphId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 编辑器没有未保存的修改——假时「恢复」禁用并说明 */
  canRestore: boolean;
  /** 恢复带的乐观锁版本号（编辑器传 record.version） */
  expectedVersion: number;
}

const KEYS = "chat:orchestration.versions";

/** 对话框内容层：规格的弹出层边框 + 加宽到 4xl 放两栏 */
const CONTENT_CLASS = `max-w-4xl ${POPOVER_CLASS}`;

/** 列表行的外观；选中行底色更深一档（uitest 版本历史的行同款） */
const ROW_CLASS =
  "w-full rounded-md px-2 py-1.5 text-left hover:bg-primary-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
const ROW_SELECTED_CLASS = "bg-primary/10 hover:bg-primary/10";

/** 左栏三态的占位：撑满那一栏、内容居中 */
const STATE_CLASS =
  "flex h-full items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground";

/** 恢复按钮：在途时看着禁用（aria-disabled）但仍可聚焦 */
const RESTORE_BUTTON_CLASS = cn(
  "h-7",
  HOVER_CLASS,
  "aria-disabled:pointer-events-none aria-disabled:opacity-50",
);

type VersionsResult = GraphVersionsState["versions"];
type DetailResult = GraphVersionsState["detail"];

/** 「恢复」禁用的原因——也是旁边那句说明的文案键 */
type RestoreBlock = "restoreLatest" | "restoreSaveFirst";

/** 确认框的开合 */
interface ConfirmOpen {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 点「恢复到此版本」：打开确认框 */
  show: () => void;
}

/** 对话框壳与确认框共用的一组入参 */
interface VersionsView {
  dialog: GraphVersionsDialogProps;
  state: GraphVersionsState;
  confirm: ConfirmOpen;
  /** 「恢复到此版本」按钮——确认框关框后焦点还给它 */
  buttonRef: RefObject<HTMLButtonElement | null>;
  /** 选中的那一行（恢复成功后焦点移过去） */
  rowRef: RefObject<HTMLButtonElement | null>;
  /** 对话框标题与右栏区域的 id：右栏以标题为名（aria-labelledby），列表行 aria-controls
   *  指向它 */
  ids: { title: string; region: string };
}

export default function GraphVersionsDialog(
  props: GraphVersionsDialogProps,
): JSX.Element {
  const state = useGraphVersions(
    props.graphId,
    props.open,
    props.expectedVersion,
  );
  const confirm = useConfirmOpen(props.open);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRestoredRowFocus(state);
  const ids = { title: useId(), region: useId() };
  const view = { dialog: props, state, confirm, buttonRef, rowRef, ids };
  return (
    <>
      <VersionsDialogBox view={view} />
      <RestoreConfirm view={view} />
    </>
  );
}

/** 恢复成功后把焦点移到新选中的「当前」行。hook 的 lastRestore 在列表刷新完之后才记、
 *  带着刷新后的第一行；这里等选中落到那一行、它的详情也到位（恢复栏回来了、布局不再
 *  跳）再移，每次成功只移一次 */
function useRestoredRowFocus(
  state: GraphVersionsState,
): RefObject<HTMLButtonElement | null> {
  const rowRef = useRef<HTMLButtonElement>(null);
  const handled = useRef<RestoreSuccess | null>(null);
  const done = state.lastRestore;
  const settled =
    done !== null &&
    state.selected?.id === done.newestId &&
    detailInHand(state.detail);
  useEffect(() => {
    if (settled && done !== null && handled.current !== done) {
      handled.current = done;
      rowRef.current?.focus();
    }
  }, [settled, done]);
  return rowRef;
}

/** 确认框的开合：点「恢复」开，取消 / 确认后关；主对话框关了就随之关上——重开时不留着 */
function useConfirmOpen(dialogOpen: boolean): ConfirmOpen {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!dialogOpen) {
      setOpen(false);
    }
  }, [dialogOpen]);
  const show = useCallback(() => setOpen(true), []);
  return { open, onOpenChange: setOpen, show };
}

// ---- 壳与两栏 ----

/** 对话框壳：标题 + 左右两栏；关框后焦点还给打开它的那颗按钮。标题的 id 与对话框的
 *  aria-labelledby 一起指到同一个自己生成的 id 上（传给 DialogTitle 的 id 会盖掉 Radix
 *  内部生成的那个，aria-labelledby 不跟着改对话框就没有可访问的名字了）；右栏区域以
 *  同一个标题为名 */
function VersionsDialogBox({ view }: { view: VersionsView }): JSX.Element {
  const returnFocus = useReturnFocus(view.dialog.open);
  return (
    <Dialog open={view.dialog.open} onOpenChange={view.dialog.onOpenChange}>
      <DialogContent
        className={CONTENT_CLASS}
        aria-labelledby={view.ids.title}
        aria-describedby={undefined}
        onCloseAutoFocus={returnFocus}
      >
        <VersionsHeader id={view.ids.title} />
        <VersionsColumns view={view} />
      </DialogContent>
    </Dialog>
  );
}

/** 标题带上 id：右栏区域以它为名（aria-labelledby） */
function VersionsHeader({ id }: { id: string }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <DialogHeader>
      <DialogTitle id={id}>{t(`${KEYS}.title`)}</DialogTitle>
    </DialogHeader>
  );
}

/** 主体：左右两栏、高约 60vh，各自滚动 */
function VersionsColumns({ view }: { view: VersionsView }): JSX.Element {
  return (
    <div className="flex h-[60vh] gap-4">
      <VersionList view={view} />
      <DiffColumn view={view} />
    </div>
  );
}

// ---- 左栏：版本列表 ----

/** 左栏：三态照次序（读取中 → 读取失败 → 空），就绪后是各行 */
function VersionList({ view }: { view: VersionsView }): JSX.Element {
  return (
    <div data-testid="versions-list" className="w-64 shrink-0 overflow-auto">
      {listContent(view)}
    </div>
  );
}

function listContent(view: VersionsView): JSX.Element {
  const state = view.state;
  const rows = state.versions.data;
  if (state.versions.isPending) {
    return <PaneLoading testId="versions-loading" />;
  }
  if (rows === undefined) {
    return <ListLoadError query={state.versions} />;
  }
  if (rows.length === 0) {
    return <ListEmpty />;
  }
  return <VersionRows rows={rows} view={view} />;
}

/** 读取中：转圈 + 一句「正在读取版本历史…」 */
function PaneLoading({ testId }: { testId: string }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <div data-testid={testId} className={STATE_CLASS}>
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      <span>{t(`${KEYS}.loading`)}</span>
    </div>
  );
}

interface PaneLoadErrorProps {
  testId: string;
  /** 带原因的那一句 */
  message: string;
  onRetry: () => void;
}

/** 读取失败：原因 + 「重试」（重试按钮的 testid 是 testId 加 -retry） */
function PaneLoadError({
  testId,
  message,
  onRetry,
}: PaneLoadErrorProps): JSX.Element {
  return (
    <div data-testid={testId} className={cn(STATE_CLASS, "flex-col gap-3 p-6")}>
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">{message}</p>
      <RetryButton testId={`${testId}-retry`} onRetry={onRetry} />
    </div>
  );
}

interface RetryButtonProps {
  testId: string;
  onRetry: () => void;
}

/** 「重试」：次级按钮（悬停效果走规范那一串） */
function RetryButton({ testId, onRetry }: RetryButtonProps): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <Button
      type="button"
      data-testid={testId}
      variant="outline"
      className={HOVER_CLASS}
      onClick={onRetry}
    >
      {t("common:retry")}
    </Button>
  );
}

/** 列表读取失败：原因 + 重试（重拉列表查询） */
function ListLoadError({ query }: { query: VersionsResult }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <PaneLoadError
      testId="versions-error"
      message={t(`${KEYS}.loadFailed`, { message: mapIpcError(query.error) })}
      onRetry={() => void query.refetch()}
    />
  );
}

/** 空列表：这个工作流还没有版本记录 */
function ListEmpty(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p data-testid="versions-empty" className={STATE_CLASS}>
      {t(`${KEYS}.empty`)}
    </p>
  );
}

function VersionRows({
  rows,
  view,
}: {
  rows: GraphVersionListItem[];
  view: VersionsView;
}): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <ul className="space-y-0.5 p-1">
      {rows.map((row) => (
        <li key={row.id}>
          <VersionRow row={row} view={view} t={t} />
        </li>
      ))}
    </ul>
  );
}

interface VersionRowProps {
  row: GraphVersionListItem;
  view: VersionsView;
  t: TFunction;
}

/** 行里只读版本行与文案函数的那几块 */
type RowTextProps = Pick<VersionRowProps, "row" | "t">;

interface VersionRowHeadProps extends RowTextProps {
  /** 是列表的第一行（最新一版） */
  current: boolean;
}

/** 列表的一行（按钮：键盘可达）。选中行底色更深、aria-current，并挂着恢复后移焦点
 *  用的 ref；aria-controls 指向右栏区域（点一行，右栏换内容） */
function VersionRow({ row, view, t }: VersionRowProps): JSX.Element {
  const { state } = view;
  const selected = state.selected?.id === row.id;
  const current = row.id === state.versions.data?.[0]?.id;
  return (
    <button
      ref={selected ? view.rowRef : undefined}
      type="button"
      data-testid={`version-row-${row.version}`}
      aria-current={selected ? "true" : undefined}
      aria-controls={view.ids.region}
      className={cn(ROW_CLASS, selected && ROW_SELECTED_CLASS)}
      onClick={() => state.select(row.id)}
    >
      <VersionRowHead row={row} current={current} t={t} />
      <VersionRowSummary row={row} t={t} />
    </button>
  );
}

/** 行的第一行：版本号、「当前」（列表第一行才有）、来源徽标、时间；宽度不够就折行。
 *  两个徽标都是 span 套 badgeVariants——Badge 渲染成 div，嵌不进按钮 */
function VersionRowHead({ row, current, t }: VersionRowHeadProps): JSX.Element {
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span className="text-sm font-medium text-foreground">
        {t(`${KEYS}.versionLabel`, { version: row.version })}
      </span>
      {current && <CurrentBadge row={row} t={t} />}
      <SourceBadge row={row} t={t} />
      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
        {formatDateTime(row.createdAt)}
      </span>
    </span>
  );
}

/** 「当前」徽标 */
function CurrentBadge({ row, t }: RowTextProps): JSX.Element {
  return (
    <span
      className={badgeVariants()}
      data-testid={`version-current-${row.version}`}
    >
      {t(`${KEYS}.current`)}
    </span>
  );
}

/** 来源徽标（手工保存 / AI 编排 / 对话中的助手 / 导入 / 恢复） */
function SourceBadge({ row, t }: RowTextProps): JSX.Element {
  return (
    <span
      className={cn(badgeVariants({ variant: "secondary" }), "font-normal")}
      data-testid={`version-source-${row.version}`}
    >
      {t(versionSourceKey(row.source))}
    </span>
  );
}

/** 行的第二行：相对上一版的变化摘要（最多两行，不再一刀截断——英文三段就放不下）；
 *  没有摘要（第 1 版等）显示「—」 */
function VersionRowSummary({ row, t }: RowTextProps): JSX.Element {
  return (
    <span className="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground">
      {row.summary === null
        ? t(`${KEYS}.noSummary`)
        : describeVersionSummary(t, row.summary)}
    </span>
  );
}

// ---- 右栏：差异与恢复 ----

/** 选中的是列表最后一行（最旧的一版）；列表没到位是 false */
function isOldestSelected(state: GraphVersionsState): boolean {
  const list = state.versions.data;
  const oldest = list === undefined ? undefined : list[list.length - 1];
  return state.selected !== undefined && state.selected.id === oldest?.id;
}

/** 右栏：差异区（滚动）+ 底部的恢复栏。没有选中行（列表没到位）差异区留空。整栏是一个
 *  区域，以对话框标题为名；列表行的 aria-controls 指向它 */
function DiffColumn({ view }: { view: VersionsView }): JSX.Element {
  const { state } = view;
  return (
    <div
      id={view.ids.region}
      role="region"
      aria-labelledby={view.ids.title}
      className="flex min-w-0 flex-1 flex-col gap-3"
    >
      <div className="min-h-0 flex-1 overflow-auto">
        {state.selected !== undefined && (
          <DiffArea detail={state.detail} isOldest={isOldestSelected(state)} />
        )}
      </div>
      <RestoreBar view={view} />
    </div>
  );
}

/** 右栏的差异，四态照次序：取数中转圈 → 读取失败出原因与重试 → 这一版已不在 →
 *  差异（差异为 null 时是一句说明，见 LoadedDiff）。`?? null` 只是收窄类型：取数中
 *  与读取失败已在前面拦掉，走到这里 data 不会没有 */
function DiffArea({
  detail,
  isOldest,
}: {
  detail: DetailResult;
  isOldest: boolean;
}): JSX.Element {
  if (detail.isPending) {
    return <PaneLoading testId="versions-diff-loading" />;
  }
  if (detailFailed(detail)) {
    return <DiffLoadError detail={detail} />;
  }
  return <LoadedDiff version={detail.data ?? null} isOldest={isOldest} />;
}

/** 详情读取失败：首载就失败、手里没有数据才算——有数据之后的后台重取失败不进
 *  出错态，手里的差异照旧显示（uitest 版本历史的终审修复波 V-02 同款） */
function detailFailed(detail: DetailResult): boolean {
  return detail.isError && detail.data === undefined;
}

/** 选中那一版的内容已在手（取数成功、不是 null）——「恢复」只在这时出 */
function detailInHand(detail: DetailResult): boolean {
  return detail.data !== undefined && detail.data !== null;
}

/** 详情读取失败：原因 + 重试（重拉详情查询） */
function DiffLoadError({ detail }: { detail: DetailResult }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <PaneLoadError
      testId="versions-diff-error"
      message={t(`${KEYS}.detailFailed`, {
        message: mapIpcError(detail.error),
      })}
      onRetry={() => void detail.refetch()}
    />
  );
}

/** 详情到了：这一版已不在（null）出说明；差异为 null（没有可对照的上一版）也出一句
 *  说明，见 noDiffNoticeKey */
function LoadedDiff({
  version,
  isOldest,
}: {
  version: GraphVersionDetail | null;
  isOldest: boolean;
}): JSX.Element {
  if (version === null) {
    return <DiffNotice textKey="versionGone" />;
  }
  if (version.diff === null) {
    return <DiffNotice textKey={noDiffNoticeKey(version.version, isOldest)} />;
  }
  return <GraphVersionDiffPane diff={version.diff} />;
}

/** 差异为 null 时出哪一句：第 1 版「这是第一个版本」；列表最后一行、又不是第 1 版
 *  （每个图只留 50 版，清理后最旧的一行没有上一版）「更早的版本已被清理」；其余（有一版
 *  解析不了、或上一版不是紧邻的前一版）「无法对照」 */
function noDiffNoticeKey(version: number, isOldest: boolean): string {
  if (version === 1) {
    return "first";
  }
  return isOldest ? "noPrevKept" : "noCompare";
}

/** 右栏的一句说明（已不在 / 第一个版本 / 更早的版本已被清理 / 无法对照） */
function DiffNotice({ textKey }: { textKey: string }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p data-testid="versions-notice" className="text-sm text-muted-foreground">
      {t(`${KEYS}.${textKey}`)}
    </p>
  );
}

/** 禁用原因，按次序：选中的是最新一版 → 它就是当前内容；编辑器有未保存的修改 →
 *  先保存当前修改，再恢复。都没有是 null */
function restoreBlock(
  selectedIsLatest: boolean,
  canRestore: boolean,
): RestoreBlock | null {
  if (selectedIsLatest) {
    return "restoreLatest";
  }
  return canRestore ? null : "restoreSaveFirst";
}

/** 右栏底部的恢复栏：选中那一版的内容已在手才出；禁用原因写在按钮旁，经
 *  aria-describedby 与按钮关联 */
function RestoreBar({ view }: { view: VersionsView }): JSX.Element | null {
  const { state } = view;
  const reasonId = useId();
  if (!detailInHand(state.detail)) {
    return null;
  }
  const block = restoreBlock(state.selectedIsLatest, view.dialog.canRestore);
  return (
    <div className="flex items-center justify-end gap-3 border-t border-border/50 pt-2">
      {block !== null && <RestoreBlockText block={block} id={reasonId} />}
      <RestoreButton view={view} block={block} reasonId={reasonId} />
    </div>
  );
}

/** 禁用原因那一句（带着 id：按钮的 aria-describedby 指向它） */
function RestoreBlockText({
  block,
  id,
}: {
  block: RestoreBlock;
  id: string;
}): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p id={id} className="text-xs text-muted-foreground">
      {t(`${KEYS}.${block}`)}
    </p>
  );
}

interface RestoreButtonProps {
  view: VersionsView;
  block: RestoreBlock | null;
  /** 禁用原因那一段的 id */
  reasonId: string;
}

/** 「恢复到此版本」：有禁用原因就禁用（原因写在旁边，不用原生 title）；恢复途中
 *  aria-disabled 而不用原生 disabled——确认框关框后焦点还得还给它 */
function RestoreButton({
  view,
  block,
  reasonId,
}: RestoreButtonProps): JSX.Element {
  const restoring = view.state.restoring;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      ref={view.buttonRef}
      {...restoreButtonState(block, restoring, reasonId)}
      className={RESTORE_BUTTON_CLASS}
      onClick={() => requestRestore(view)}
    >
      <RestoreButtonLabel restoring={restoring} />
    </Button>
  );
}

/** 按钮的禁用与在途态：有原因且不在途才真禁用；在途中才挂 aria-disabled、aria-busy。
 *  不在途时这两个属性不出（给 undefined）——原生 disabled 的按钮上再挂一个
 *  aria-disabled="false" 是自相矛盾的标记，照 Core-AAM 显式属性优先，辅助技术会把
 *  一颗点不动的按钮报成可用。有原因时 aria-describedby 指向旁边那一句 */
function restoreButtonState(
  block: RestoreBlock | null,
  restoring: boolean,
  reasonId: string,
) {
  return {
    disabled: block !== null && !restoring,
    "aria-disabled": restoring || undefined,
    "aria-busy": restoring || undefined,
    "aria-describedby": block !== null ? reasonId : undefined,
  };
}

/** 点「恢复」：恢复途中不开确认框（在途防重；aria-disabled 的 pointer-events-none
 *  只挡得住指针，键盘仍能触发） */
function requestRestore(view: VersionsView): void {
  if (!view.state.restoring) {
    view.confirm.show();
  }
}

/** 按钮里的字；恢复途中图标转圈 */
function RestoreButtonLabel({
  restoring,
}: {
  restoring: boolean;
}): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      {restoring && <Loader2 className="animate-spin" aria-hidden="true" />}
      {t(`${KEYS}.restore`)}
    </>
  );
}

// ---- 确认框 ----

/** 恢复的确认框（写法照 graph-run-preset-select 的删除确认）：标题与正文带版本号；
 *  「取消」只关框，「恢复」调 restore()——点了就关框，没恢复成的提示由 hook 出、主对话框
 *  留着；关框后焦点回到「恢复到此版本」 */
function RestoreConfirm({ view }: { view: VersionsView }): JSX.Element {
  const { confirm } = view;
  const returnFocus = useReturnFocus(confirm.open, {
    returnFocusTo: () => view.buttonRef.current,
  });
  return (
    <AlertDialog open={confirm.open} onOpenChange={confirm.onOpenChange}>
      <AlertDialogContent
        className={POPOVER_CLASS}
        onCloseAutoFocus={returnFocus}
      >
        <RestoreConfirmText version={view.state.selected?.version ?? 0} />
        <RestoreConfirmFooter onConfirm={() => void view.state.restore()} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** 标题「恢复到第 N 版？」与正文 */
function RestoreConfirmText({ version }: { version: number }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>
        {t(`${KEYS}.restoreTitle`, { version })}
      </AlertDialogTitle>
      <AlertDialogDescription>
        {t(`${KEYS}.restoreBody`, { version })}
      </AlertDialogDescription>
    </AlertDialogHeader>
  );
}

/** 「取消」与「恢复」 */
function RestoreConfirmFooter({
  onConfirm,
}: {
  onConfirm: () => void;
}): JSX.Element {
  const { t } = useTranslation(["chat", "common"]);
  return (
    <AlertDialogFooter>
      <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
      <AlertDialogAction onClick={onConfirm}>
        {t(`${KEYS}.restoreConfirm`)}
      </AlertDialogAction>
    </AlertDialogFooter>
  );
}
