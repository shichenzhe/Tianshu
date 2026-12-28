// src-react/domains/ai/orchestration/components/graph-central-versions-dialog.tsx
/**
 * 中心版本链对话框（工作流团队共享 Task 9，设计 §7.2；裁定 P-54 / P-55 / P-56）：列表行
 * 菜单「中心版本历史」打开，只读浏览团队中心库的版本链并回滚。与编辑器的「历史版本」
 * （GraphVersionsDialog，本地 50 版）是两条线、不混排——那边的数据在本地库、差异由主
 * 进程算好随详情给；这边的数据在中心（六直通的 versions / versionGet / rollback），差异
 * 在渲染层按「对照基准 → 选中版本」现算（lib/graph-central-version-view）。两个对话框
 * 共用的小部件与长得一样的部位的类名串在 graph-version-widgets，差异面板是同一份
 * graph-version-diff-pane。
 * - 标题「中心版本历史」+ 工作流名，一句说明「两条线」。
 * - 左栏：版本链按版本号降序，每行 v{N}、「当前」（最高的一版才有）、时间，第二行名称，
 *   第三行最后修改的人；选中行底色更深、aria-current。三态（读取中 / 读取失败 + 重试 /
 *   空）出在左栏里，这时没有选中行、右栏留空。
 * - 右栏：选中那一版的详情（名称 / 描述 / 修改人 / 时间）+ 对照基准下拉（缺省是当前
 *   版本；选中的就是当前版本时是它的前一版，只有一版时是它自己——下拉里这时才有「它
 *   自己」这一项）+ 差异（基准 → 选中版本，标题一行写明是哪两版；有一版解析不出去
 *   一句说明）。右栏是一个以对话框标题为名的区域，列表行 aria-controls 指向它。
 * - 「恢复到这一版」只在非当前行、且内容已在手时出（看不见内容的版本不能发起回滚）；
 *   点了先过确认框（确认框关框后焦点还给它）；在途 aria-disabled、不用原生 disabled。
 *   回滚的结局（提示、重取）在 hooks/use-graph-central-versions；对话框不随成功关闭，
 *   成功后焦点移到新选中的「当前」行（useRestoredRowFocus，照本地版本历史）。
 * - 页面开着才挂（open 恒真）；关框后还焦点走 uitest 的 use-return-focus，目标由页面经
 *   returnFocusTo 显式给（经菜单项打开时是那一行的「⋯」触发器）。
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import {
  useReturnFocus,
  type ReturnFocusTarget,
} from "@/domains/ai/uitest/hooks/use-return-focus";
import { POPOVER_CLASS } from "@/domains/ai/uitest/components/ui-classes";
import type {
  GraphLibraryVersionDetail,
  GraphLibraryVersionRow,
} from "@tianshu/protocol";
import type { GraphRecord } from "../api/orchestration.api";
import {
  useGraphCentralVersions,
  type GraphCentralVersionsState,
  type RollbackSuccess,
} from "../hooks/use-graph-central-versions";
import {
  diffCentralVersions,
  selfBaselineOffered,
} from "../lib/graph-central-version-view";
import { failedText, TEAM_KEYS } from "../lib/graph-team-messages";
import { GraphVersionDiffPane } from "./graph-version-diff-pane";
import {
  BAR_CLASS,
  COLUMNS_CLASS,
  CONTENT_CLASS,
  CurrentBadge,
  LIST_CLASS,
  PaneLoadError,
  PaneLoading,
  REGION_CLASS,
  RESTORE_BUTTON_CLASS,
  restoreButtonState,
  RestoreButtonLabel,
  ROWS_CLASS,
  ROW_CLASS,
  ROW_LEAD_CLASS,
  ROW_SELECTED_CLASS,
  ROW_TIME_CLASS,
  SCROLL_CLASS,
  STATE_CLASS,
  VERSION_LABEL_CLASS,
  VersionRestoreConfirm,
} from "./graph-version-widgets";

export interface GraphCentralVersionsDialogProps {
  /** 列表里的那一行（标题下的工作流名） */
  graph: GraphRecord;
  /** 中心条目 id（镜像状态行的 centralId） */
  centralId: string;
  /** 目标连接（开框那一刻定的） */
  connId: string;
  /** 关框：页面清掉开框请求 */
  onClose: () => void;
  /** 关框后焦点还给谁（经菜单项打开的对话框要显式给「⋯」触发器） */
  returnFocusTo?: ReturnFocusTarget;
}

const KEYS = `${TEAM_KEYS}.centralVersions`;

const FACTS_CLASS = "grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm";

type Rows = GraphLibraryVersionRow[];
type ChainQuery = GraphCentralVersionsState["versions"];
type DetailQuery = GraphCentralVersionsState["detail"];
type ButtonRef = RefObject<HTMLButtonElement | null>;

/** 对话框 + 确认框的入参：页面的 props + 数据面 */
type CentralDialogProps = GraphCentralVersionsDialogProps & {
  state: GraphCentralVersionsState;
};

/** 右栏与回滚栏用到的：对话框的 props、回滚按钮（确认框关框后焦点还给它）、点「恢复」 */
interface BoxProps {
  props: CentralDialogProps;
  buttonRef: ButtonRef;
  onRollback: () => void;
}

/** 只带数据面的入参（差异与它的标题行） */
type StateProps = { state: GraphCentralVersionsState };

/** 两栏共用的：数据面 + 三个 id + 选中行的 ref（回滚成功后移焦点用） */
type ColumnProps = StateProps & { ids: CentralIds; rowRef: ButtonRef };

/** 对话框标题与右栏区域的 id（右栏以标题为名，列表行 aria-controls 指向它）、基准下拉的 id */
interface CentralIds {
  title: string;
  region: string;
  baseline: string;
}

/** 确认框的开合 */
interface ConfirmOpen {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 点「恢复到这一版」：打开确认框 */
  show: () => void;
}

interface ConfirmProps {
  confirm: ConfirmOpen;
  state: GraphCentralVersionsState;
  returnFocusTo: ReturnFocusTarget;
}

export default function GraphCentralVersionsDialog(
  props: GraphCentralVersionsDialogProps,
): JSX.Element {
  const state = useGraphCentralVersions(props.centralId, props.connId);
  return <CentralDialog {...props} state={state} />;
}

/** 对话框 + 确认框：确认框的开合在这里，回滚按钮的 ref 两边共用 */
function CentralDialog(props: CentralDialogProps): JSX.Element {
  const { state } = props;
  const confirm = useConfirmOpen();
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <CentralDialogBox
        props={props}
        buttonRef={buttonRef}
        onRollback={confirm.show}
      />
      <RollbackConfirm
        confirm={confirm}
        state={state}
        returnFocusTo={buttonRef}
      />
    </>
  );
}

/** 回滚成功后把焦点移到新选中的「当前」行（照本地版本历史的 useRestoredRowFocus）。
 *  确认框关框时焦点回到「恢复到这一版」，可选中随即跳到当前行、按钮被卸载，焦点会掉
 *  到对话框容器上；这里等选中落到那一行、它的详情也到位（布局不再跳）再移，每次成功
 *  只移一次（hook 的 lastRollback 在列表刷新完之后才记、带着刷新后的最高一版） */
function useRestoredRowFocus(state: GraphCentralVersionsState): ButtonRef {
  const rowRef = useRef<HTMLButtonElement>(null);
  const handled = useRef<RollbackSuccess | null>(null);
  const done = state.lastRollback;
  const settled =
    done !== null &&
    state.selected?.version === done.currentVersion &&
    state.detail.data !== undefined;
  useEffect(() => {
    if (settled && done !== null && handled.current !== done) {
      handled.current = done;
      rowRef.current?.focus();
    }
  }, [settled, done]);
  return rowRef;
}

/** 确认框的开合：点「恢复到这一版」开，取消 / 确认后关（对话框开着才挂，关框即卸，
 *  不用随主框关） */
function useConfirmOpen(): ConfirmOpen {
  const [open, setOpen] = useState(false);
  const show = useCallback((): void => setOpen(true), []);
  return { open, onOpenChange: setOpen, show };
}

/** 对话框壳：open 恒真（页面开着才挂），关框 = 页面的 onClose；标题的 id 与对话框的
 *  aria-labelledby 一起指到同一个自己生成的 id 上（传给 DialogTitle 的 id 会盖掉 Radix
 *  内部生成的那个，aria-labelledby 不跟着改对话框就没有可访问的名字了）；关框后还焦点 */
function CentralDialogBox(box: BoxProps): JSX.Element {
  const { ids, returnFocus } = useDialogChrome(box.props);
  const { state } = box.props;
  const rowRef = useRestoredRowFocus(state);
  return (
    <Dialog open onOpenChange={(open) => open || box.props.onClose()}>
      <DialogContent
        className={CONTENT_CLASS}
        aria-labelledby={ids.title}
        onCloseAutoFocus={returnFocus}
      >
        <CentralHeader id={ids.title} name={box.props.graph.name} />
        <div className={COLUMNS_CLASS}>
          <ChainList state={state} ids={ids} rowRef={rowRef} />
          <DetailColumn box={box} ids={ids} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 壳要的两样：三个 id、关框后的还焦点出口（目标由页面经 returnFocusTo 显式给） */
function useDialogChrome(props: CentralDialogProps): {
  ids: CentralIds;
  returnFocus: (event: Event) => void;
} {
  const ids: CentralIds = {
    title: useId(),
    region: useId(),
    baseline: useId(),
  };
  const returnFocus = useReturnFocus(true, {
    returnFocusTo: () => props.returnFocusTo,
  });
  return { ids, returnFocus };
}

/** 标题 + 工作流名 + 「两条线」说明（说明就是对话框的 description，Radix 自动接
 *  aria-describedby） */
function CentralHeader({
  id,
  name,
}: {
  id: string;
  name: string;
}): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <DialogHeader data-testid="central-versions-header">
      <DialogTitle id={id}>{t(`${KEYS}.title`)}</DialogTitle>
      <p className="text-sm text-muted-foreground">{name}</p>
      <DialogDescription>{t(`${KEYS}.note`)}</DialogDescription>
    </DialogHeader>
  );
}

// ---- 左栏：版本链 ----

function ChainList({ state, ids, rowRef }: ColumnProps): JSX.Element {
  return (
    <div data-testid="central-versions-list" className={LIST_CLASS}>
      <ChainContent state={state} ids={ids} rowRef={rowRef} />
    </div>
  );
}

/** 左栏三态照次序（读取中 → 读取失败 → 空），就绪后是各行 */
function ChainContent({ state, ids, rowRef }: ColumnProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const { versions } = state;
  const loading = loadingText(t);
  if (versions.isPending) {
    return <PaneLoading testId="central-versions-loading" text={loading} />;
  }
  if (versions.data === undefined) {
    return <ChainLoadError query={versions} />;
  }
  if (versions.data.length === 0) {
    return <ChainEmpty />;
  }
  return (
    <ChainRows rows={versions.data} state={state} ids={ids} rowRef={rowRef} />
  );
}

/** 「正在读取…」那一句（三处转圈共用） */
const loadingText = (t: TFunction): string => t(`${KEYS}.loading`);

/** 版本链读取失败：原因 + 重试（原因经 errorText：协议不符 / 错误码 / 去壳的异常） */
function ChainLoadError({ query }: { query: ChainQuery }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <PaneLoadError
      testId="central-versions-error"
      message={failedText(t, `${KEYS}.loadFailed`, query.error)}
      onRetry={() => void query.refetch()}
    />
  );
}

/** 空链：团队里还没有这个工作流的版本记录 */
function ChainEmpty(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p data-testid="central-versions-empty" className={STATE_CLASS}>
      {t(`${KEYS}.empty`)}
    </p>
  );
}

type RowsProps = ColumnProps & { rows: Rows };

function ChainRows({ rows, ...column }: RowsProps): JSX.Element {
  return (
    <ul className={ROWS_CLASS}>
      {rows.map((row) => (
        <li key={row.version}>
          <ChainRow row={row} {...column} />
        </li>
      ))}
    </ul>
  );
}

type RowProps = ColumnProps & { row: GraphLibraryVersionRow };

/** 列表的一行（按钮：键盘可达）。选中行底色更深、aria-current，并挂着回滚成功后移焦点
 *  用的 ref；aria-controls 指向右栏区域（点一行，右栏换内容） */
function ChainRow({ row, state, ids, rowRef }: RowProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const selected = state.selected?.version === row.version;
  const current = row.version === state.currentVersion;
  return (
    <button
      ref={selected ? rowRef : undefined}
      type="button"
      data-testid={`central-version-row-${row.version}`}
      aria-current={selected ? "true" : undefined}
      aria-controls={ids.region}
      className={cn(ROW_CLASS, selected && ROW_SELECTED_CLASS)}
      onClick={() => state.select(row.version)}
    >
      <ChainRowHead row={row} current={current} t={t} />
      <ChainRowBody row={row} t={t} />
    </button>
  );
}

interface RowHeadProps {
  row: GraphLibraryVersionRow;
  current: boolean;
  t: TFunction;
}

/** 行的第一行：v{N}、「当前」（最高的一版才有）、时间；宽度不够就折行 */
function ChainRowHead({ row, current, t }: RowHeadProps): JSX.Element {
  return (
    <span className={ROW_LEAD_CLASS}>
      <span className={VERSION_LABEL_CLASS}>
        {versionLabel(t, row.version)}
      </span>
      {current && (
        <CurrentBadge
          testId={`central-version-current-${row.version}`}
          label={t(`${KEYS}.current`)}
        />
      )}
      <RowTime at={row.modifiedAt} />
    </span>
  );
}

/** 行第一行右侧的时间（等宽数字，不折） */
function RowTime({ at }: { at: string }): JSX.Element {
  return <span className={ROW_TIME_CLASS}>{formatDateTime(at)}</span>;
}

/** 行的第二、三行：名称、最后修改的人（标签复用中心库列表的那句） */
function ChainRowBody({
  row,
  t,
}: {
  row: GraphLibraryVersionRow;
  t: TFunction;
}): JSX.Element {
  return (
    <>
      <span className="mt-0.5 block break-words text-xs text-foreground/80">
        {row.name}
      </span>
      <span className="mt-0.5 block text-xs text-muted-foreground">
        {t(`${TEAM_KEYS}.pull.modifiedBy`)}
        <span className="ml-1">{row.modifiedBy}</span>
      </span>
    </>
  );
}

/** v{N}（与中心库列表同一个文案键） */
const versionLabel = (t: TFunction, version: number): string =>
  t(`${TEAM_KEYS}.pull.versionLabel`, { version });

// ---- 右栏：详情、对照基准、差异、回滚 ----

type DetailProps = { box: BoxProps; ids: CentralIds };

/** 只要 BoxProps 的入参（回滚栏与它的按钮） */
type BoxProp = { box: BoxProps };

/** 右栏：详情区（滚动）+ 底部的回滚栏。没有选中行（链没到位）详情区留空。整栏是一个
 *  区域，以对话框标题为名；列表行的 aria-controls 指向它 */
function DetailColumn({ box, ids }: DetailProps): JSX.Element {
  const { state } = box.props;
  return (
    <div
      id={ids.region}
      role="region"
      aria-labelledby={ids.title}
      className={REGION_CLASS}
    >
      <div className={SCROLL_CLASS}>
        {state.selected !== undefined && <DetailArea state={state} ids={ids} />}
      </div>
      <RollbackBar box={box} />
    </div>
  );
}

/** 详情三态照次序：取数中转圈 → 读取失败出原因与重试 → 详情 + 对照基准 + 差异 */
function DetailArea({ state, ids }: Omit<ColumnProps, "rowRef">): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const { detail } = state;
  const loading = loadingText(t);
  if (detail.isPending) {
    return <PaneLoading testId="central-detail-loading" text={loading} />;
  }
  if (detail.isError && detail.data === undefined) {
    return <DetailLoadError detail={detail} />;
  }
  return (
    <div className="space-y-4">
      <VersionFacts detail={detail.data} />
      <BaselineSelect state={state} id={ids.baseline} />
      <BaselineDiff state={state} />
    </div>
  );
}

/** 详情读取失败：原因 + 重试 */
function DetailLoadError({ detail }: { detail: DetailQuery }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <PaneLoadError
      testId="central-detail-error"
      message={failedText(t, `${KEYS}.detailFailed`, detail.error)}
      onRetry={() => void detail.refetch()}
    />
  );
}

/** 这一版的事实：名称 / 描述（没有显示「—」）/ 修改人 / 时间 */
function VersionFacts({
  detail,
}: {
  detail: GraphLibraryVersionDetail;
}): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const facts: [string, string][] = [
    [t(`${KEYS}.factName`), detail.name],
    [t(`${KEYS}.factDescription`), detail.description ?? "—"],
    [t(`${KEYS}.factModifiedBy`), detail.modifiedBy],
    [t(`${KEYS}.factModifiedAt`), formatDateTime(detail.modifiedAt)],
  ];
  return (
    <dl data-testid="central-version-facts" className={FACTS_CLASS}>
      {facts.map(([label, value]) => (
        <FactRow key={label} label={label} value={value} />
      ))}
    </dl>
  );
}

function FactRow({
  label,
  value,
}: {
  label: string;
  value: string;
}): JSX.Element {
  return (
    <Fragment>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words text-foreground">{value}</dd>
    </Fragment>
  );
}

// ---- 对照基准 ----

/** 对照基准的一个选项 */
interface BaselineOption {
  version: number;
  label: string;
}

type BaselineProps = { state: GraphCentralVersionsState; id: string };

/** 对照基准下拉：标签 + 受控的 Select（值是基准的版本号，换了就重取基准那一版） */
function BaselineSelect({ state, id }: BaselineProps): JSX.Element | null {
  const { t } = useTranslation(["chat"]);
  const { baselineVersion } = state;
  if (baselineVersion === undefined) {
    return null;
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {t(`${KEYS}.baselineLabel`)}
      </Label>
      <BaselineControl state={state} id={id} t={t} />
    </div>
  );
}

type BaselineControlProps = BaselineProps & { t: TFunction };

/** 受控的 Select：触发器显示选中项；选项见 baselineOptions */
function BaselineControl({ state, id, t }: BaselineControlProps): JSX.Element {
  const { baselineVersion, pickBaseline } = state;
  const onValueChange = (next: string) => pickBaseline(Number(next));
  return (
    <Select value={String(baselineVersion)} onValueChange={onValueChange}>
      <SelectTrigger
        id={id}
        data-testid="central-baseline-select"
        className="h-7 w-full"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className={POPOVER_CLASS}>
        {baselineOptions(state, t).map((option) => (
          <BaselineOptionItem key={option.version} option={option} />
        ))}
      </SelectContent>
    </Select>
  );
}

/** 基准的选项：链里只有选中这一版时先列它自己（缺省就是它自己；P-56 之后只有这时
 *  才有「它自己」这一项），其余是链里别的版本（「v{N} · 名称」） */
function baselineOptions(
  state: GraphCentralVersionsState,
  t: TFunction,
): BaselineOption[] {
  const rows = state.versions.data ?? [];
  const target = state.selected?.version;
  const self =
    target !== undefined && selfBaselineOffered(target, rows)
      ? [{ version: target, label: t(`${KEYS}.baselineSelf`) }]
      : [];
  const others = rows
    .filter((row) => row.version !== target)
    .map((row) => ({ version: row.version, label: optionLabel(t, row) }));
  return [...self, ...others];
}

const optionLabel = (t: TFunction, row: GraphLibraryVersionRow): string =>
  `${versionLabel(t, row.version)} · ${row.name}`;

function BaselineOptionItem({
  option,
}: {
  option: BaselineOption;
}): JSX.Element {
  return <SelectItem value={String(option.version)}>{option.label}</SelectItem>;
}

// ---- 差异 ----

/** 差异：标题一行写明「基准 → 选中版本」，下面是差异面板（基准 → 选中版本）或一句说明 */
function BaselineDiff({ state }: StateProps): JSX.Element {
  const { baseline, detail } = state;
  const diff = useMemo(
    () => diffCentralVersions(baseline.data, detail.data),
    [baseline.data, detail.data],
  );
  return (
    <div className="space-y-2">
      <DiffCaption state={state} />
      <BaselineDiffBody baseline={baseline} diff={diff} />
    </div>
  );
}

/** 标题那一行：「对照：基准 → 选中版本」 */
function DiffCaption({ state }: StateProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p
      data-testid="central-diff-caption"
      className="text-xs text-muted-foreground"
    >
      {diffCaption(t, state)}
    </p>
  );
}

/** 「对照：基准 → 选中版本」 */
function diffCaption(t: TFunction, state: GraphCentralVersionsState): string {
  return t(`${KEYS}.diffCaption`, {
    baseline: versionLabel(t, state.baselineVersion ?? 0),
    target: versionLabel(t, state.selected?.version ?? 0),
  });
}

type DiffBodyProps = {
  baseline: DetailQuery;
  diff: ReturnType<typeof diffCentralVersions>;
};

/** 差异面板的三态：基准还在取（转圈）→ 基准读取失败（原因 + 重试）→ 差异；差异算不出
 *  （有一版解析不出）出一句说明 */
function BaselineDiffBody({ baseline, diff }: DiffBodyProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  if (baseline.isPending) {
    return <PaneLoading testId="central-diff-loading" text={loadingText(t)} />;
  }
  if (baseline.isError && baseline.data === undefined) {
    return <BaselineLoadError baseline={baseline} />;
  }
  if (diff === null) {
    return <NoCompareNotice />;
  }
  return <GraphVersionDiffPane diff={diff} />;
}

/** 基准那一版读取失败：原因 + 重试 */
function BaselineLoadError({
  baseline,
}: {
  baseline: DetailQuery;
}): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <PaneLoadError
      testId="central-diff-error"
      message={failedText(t, `${KEYS}.detailFailed`, baseline.error)}
      onRetry={() => void baseline.refetch()}
    />
  );
}

/** 有一版解析不出、算不出差异 */
function NoCompareNotice(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p
      data-testid="central-diff-notice"
      className="text-sm text-muted-foreground"
    >
      {t(`${KEYS}.noCompare`)}
    </p>
  );
}

// ---- 回滚 ----

/** 能不能回滚：选中的是非当前的一版、且它的内容已在手（看不见内容的版本不能发起回滚） */
const canRollback = (state: GraphCentralVersionsState): boolean =>
  state.selected !== undefined &&
  state.selected.version !== state.currentVersion &&
  state.detail.data !== undefined;

/** 右栏底部的回滚栏：canRollback 为真才出 */
function RollbackBar({ box }: BoxProp): JSX.Element | null {
  if (!canRollback(box.props.state)) {
    return null;
  }
  return (
    <div className={BAR_CLASS}>
      <RollbackButton box={box} />
    </div>
  );
}

/** 点「恢复」：在途中不开确认框（在途防重；aria-disabled 的 pointer-events-none
 *  只挡得住指针，键盘仍能触发） */
function requestRollback(box: BoxProps): void {
  if (!box.props.state.restoring) {
    box.onRollback();
  }
}

/** 「恢复到这一版」：在途 aria-disabled 而不用原生 disabled——确认框关框后焦点还得
 *  还给它（这一栏没有禁用原因，在途之外不禁用） */
function RollbackButton({ box }: BoxProp): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const restoring = box.props.state.restoring;
  const label = t(`${KEYS}.rollback`);
  return (
    <Button
      ref={box.buttonRef}
      type="button"
      variant="outline"
      size="sm"
      {...restoreButtonState(restoring)}
      className={RESTORE_BUTTON_CLASS}
      onClick={() => requestRollback(box)}
    >
      <RestoreButtonLabel restoring={restoring} label={label} />
    </Button>
  );
}

/** 回滚的确认框：标题带版本号，正文照裁定；关框后焦点还给「恢复到这一版」 */
function RollbackConfirm({ confirm, state, returnFocusTo }: ConfirmProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <VersionRestoreConfirm
      open={confirm.open}
      onOpenChange={confirm.onOpenChange}
      title={rollbackTitle(t, state)}
      body={t(`${KEYS}.rollbackBody`)}
      confirmLabel={t(`${KEYS}.rollbackConfirm`)}
      onConfirm={() => void state.rollback()}
      returnFocusTo={returnFocusTo}
    />
  );
}

/** 「恢复到 v{N}？」 */
function rollbackTitle(t: TFunction, state: GraphCentralVersionsState): string {
  return t(`${KEYS}.rollbackTitle`, { version: state.selected?.version ?? 0 });
}
