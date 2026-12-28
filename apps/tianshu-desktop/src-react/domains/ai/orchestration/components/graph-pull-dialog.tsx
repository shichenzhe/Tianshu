// src-react/domains/ai/orchestration/components/graph-pull-dialog.tsx
/**
 * 「从团队拉取」对话框 = 中心工作流库浏览（工作流团队共享批 Task 7，设计 §6.4 / §6.7；
 * 裁定 P-17）。列表页工具栏打开（只本地主机；没连接 / 旧服务端时按钮处就 toast 了）。
 * - 列表：中心条目的名称 / 描述 / 版本 / 最后修改人与时间，每行「拉取」「删除」（可访问名带
 *   条目名）。数据是中心列表查询（键带连接 id，与列表页「中心当前版本」那份共用缓存），每次
 *   开框重取（refetchOnMount: always）；三态（读取中 / 失败 + 重试 / 空）。
 * - 镜像状态不可用时 fail-closed（裁定 P-59）：列表页经 prop 交进来的「镜像状态行表在不在
 *   手」为假——每行「拉取」禁用、「删除」照常，列表上方一行可见的理由（role=status）+
 *   「重试」（重取镜像状态经 prop 调）。零本地图是合法的「未镜像」（页面那头判）。
 * - 拉取结果：摘要（新建 / 更新计数）+ 重绑清单——每项「图 › 节点 › 引用种类 › #id」
 *   与一句提示（命中 ≠ 语义正确，只提醒核对；本机路径跨机器无意义，提醒改写）；
 *   没有要重绑的节点时明说。数据面在 hooks/use-graph-team-pull。
 * - 拉取在途不许关框（终审修复波 C2，反目标 A4：落地必须给重绑清单——关了框清单就没人
 *   呈现）：Esc / 右上角关闭 / 点遮罩都不关；落地后照常可关。
 * - 覆盖确认（裁定 P-58 / P-62）：某条中心条目本机已有镜像、且本地有未同步改动
 *   （localChanged / diverged，按页面经 prop 传进来的镜像状态行表判）时，点「拉取」先过
 *   确认框（components/graph-pull-update-confirm，与行菜单「拉取更新」同一个框）——确认
 *   后走原来的拉取，结果仍是这里的摘要 + 重绑清单；取消只关框。通道若回覆盖闸（闭包里
 *   别的本机镜像有未同步改动）同样开确认框点名。确认后焦点回到那一行的「拉取」
 *   （hooks/use-graph-team-pull 在途结束后回落）。其余条目（未镜像 / 已同步 / 只有中心
 *   更新）照旧直接拉。
 * - 删除：确认框（AlertDialog，破坏性红字；在途时两个按钮禁用、「删除」转圈）→ 直通 delete；
 *   回执由数据面 toast。关框后的焦点：取消 / 失败 → 那一行的「删除」；删成功了那一行已经
 *   不在 → 相邻条目的「删除」，列表空了 → 对话框的第一个控件（终审修复波 C10）。
 * - 只看结果模式（Task 8，裁定 P-52）：resultOnly 给了就不出中心列表、不出删除，只出
 *   一份拉取结果（拉取更新之后重绑清单非空时由 hooks/use-graph-team-pull-update 开——
 *   A4：清单就是免责说明，必须看得见）+「关闭」。
 * - 限高（终审修复波 C3）：对话框 max-h-[85vh]、内容超出时自己滚（重绑清单可以很长）。
 * - 还焦点：对话框由工具栏按钮打开（useReturnFocus 记打开那一刻的按钮；页面给的是 ref——
 *   空态切到表格后按钮换了一颗，ref 指向新的那颗）；删除确认框关框后的焦点去向见上；
 *   只看结果模式还给 resultOnly.returnFocusTo（经菜单项打开时是那一行的「⋯」触发器）。
 */
import { useRef, type JSX, type Ref, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CircleAlert, Loader2 } from "lucide-react";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import type { GraphLibraryEntry } from "@tianshu/protocol";
import { useReturnFocus } from "@/domains/ai/uitest/hooks/use-return-focus";
import type { ReturnFocusTarget } from "@/domains/ai/uitest/hooks/use-return-focus";
import {
  HOVER_CLASS,
  POPOVER_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";
import {
  pulledCounts,
  type GraphTeamRebindHit,
  type GraphTeamRebindKind,
  type GraphTeamStatusResult,
} from "../api/graph-team-library.api";
import type { GraphTeamConn } from "../hooks/use-graph-team-conn";
import GraphPullUpdateConfirm from "./graph-pull-update-confirm";
import {
  useCentralDelete,
  useGraphTeamPull,
  usePullOverwriteConfirm,
  type GraphCentralDelete,
  type GraphPullDone,
  type GraphTeamPull,
  type PullOverwriteConfirm,
} from "../hooks/use-graph-team-pull";
import type { GraphPullResultOnly } from "../hooks/use-graph-team-pull-update";
import { useGraphTeamCentralList } from "../hooks/use-graph-team-library";
import { errorText, TEAM_KEYS } from "../lib/graph-team-messages";

/** 两种模式共有的：开合受控 */
interface GraphPullDialogOpenProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 中心库浏览模式（不给 resultOnly）：要团队连接，关框后焦点还给工具栏按钮 */
interface GraphPullBrowseProps {
  resultOnly?: undefined;
  /** 团队连接与能力门（页面给；动作前再过一次前置） */
  conn: GraphTeamConn;
  /** 镜像状态行表（列表页经 useGraphTeamLibrary 取到的那一份，页面显式传进来——对话框
   *  不另起查询、不读缓存）：按 centralId 对上中心条目的那一行，本机已有镜像且本地有
   *  未同步改动时「拉取」先确认（裁定 P-58）。状态未到位时 undefined——此时按
   *  mirrorStatusKnown 为假处理（fail-closed），不再当作「未镜像」 */
  mirrorStatus: GraphTeamStatusResult | undefined;
  /** 镜像状态行表在不在手（裁定 P-59）：为假时每行「拉取」禁用、出理由与「重试」 */
  mirrorStatusKnown: boolean;
  /** 「重试」：重取镜像状态（页面经 useGraphTeamLibrary 的 refetchMirrorStatus 给） */
  refetchMirrorStatus: () => void;
  /** 某条中心条目在本机的镜像行叫什么（页面按镜像状态行表 + 图列表查）：主进程覆盖闸点名
   *  后去掉已确认过的根图要用它（裁定 P-66）；查不到 undefined——根图留在名单里，多问一次 */
  mirrorNameOf: (centralId: string) => string | undefined;
  /** 关框后焦点还给谁（工具栏按钮） */
  returnFocusTo?: ReturnFocusTarget;
}

/** 只看结果模式：只要这一份结果；关框后焦点还给 resultOnly.returnFocusTo */
interface GraphPullResultOnlyProps {
  /** 一次拉取结果 + 对话框标题 + 关框后的焦点去向 */
  resultOnly: GraphPullResultOnly;
  conn?: undefined;
  mirrorStatus?: undefined;
  mirrorStatusKnown?: undefined;
  refetchMirrorStatus?: undefined;
  mirrorNameOf?: undefined;
  returnFocusTo?: undefined;
}

export type GraphPullDialogProps = GraphPullDialogOpenProps &
  (GraphPullBrowseProps | GraphPullResultOnlyProps);

const STATE_CLASS =
  "flex items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground";

/** 两个模式共用的对话框外观：限高 + 内容超出时自己滚（C3；先例 automation 的
 *  CreateTaskDialog） */
const DIALOG_SCROLL_CLASS = "max-h-[85vh] overflow-y-auto";

/** 中心列表查询（三态与重取都从这里读） */
type CentralListQuery = ReturnType<typeof useGraphTeamCentralList>;

/** 对话框内容层的入参：中心列表查询 + 拉取 / 删除两个数据面 + 覆盖确认框 + 镜像状态面 */
interface PullView {
  list: CentralListQuery;
  pull: GraphTeamPull;
  del: GraphCentralDelete;
  overwrite: PullOverwriteConfirm;
  mirrorStatus: GraphTeamStatusResult | undefined;
  mirrorStatusKnown: boolean;
  refetchMirrorStatus: () => void;
}

function usePullView(
  conn: GraphTeamConn,
  mirror: Pick<
    GraphPullBrowseProps,
    "mirrorStatus" | "mirrorStatusKnown" | "refetchMirrorStatus"
  >,
  mirrorNameOf: (centralId: string) => string | undefined,
  open: boolean,
  dialogRef: RefObject<HTMLDivElement | null>,
): PullView {
  const list = useGraphTeamCentralList(conn.connId, open, true);
  const pull = useGraphTeamPull(conn);
  const overwrite = usePullOverwriteConfirm(
    mirror.mirrorStatus,
    pull.pull,
    pull.pulling,
    dialogRef,
    mirrorNameOf,
  );
  return {
    list,
    pull,
    del: useCentralDelete(conn, list.data),
    overwrite,
    ...mirror,
  };
}

/** 浏览模式的两处关框还焦点：对话框 → 打开它的按钮；删除确认框 → 那一行的「删除」按钮
 *  （删成功了 → 相邻条目的「删除」，hooks/use-graph-team-pull 的 resolveCloseFocus）。
 *  覆盖确认框的还焦点在 components/graph-pull-update-confirm 里自己出 */
function useDialogFocus(
  props: GraphPullDialogOpenProps & GraphPullBrowseProps,
  view: PullView,
  open: boolean,
  dialogRef: RefObject<HTMLDivElement | null>,
) {
  const returnFocus = useReturnFocus(open, {
    returnFocusTo: () => props.returnFocusTo,
  });
  const resolveCloseFocus = view.del.resolveCloseFocus;
  const alertFocus = useReturnFocus(view.del.pending !== null, {
    returnFocusTo: () => resolveCloseFocus(dialogRef.current),
  });
  return { returnFocus, alertFocus };
}

/** 两种模式的分派：给了 resultOnly 只看结果，否则中心库浏览（Task 7 的行为原样） */
export default function GraphPullDialog(
  props: GraphPullDialogProps,
): JSX.Element {
  if (props.resultOnly !== undefined) {
    return <ResultOnlyDialog {...props} resultOnly={props.resultOnly} />;
  }
  return <BrowseDialog {...props} conn={props.conn} />;
}

/** 中心库浏览模式：对话框 + 删除确认框 + 覆盖确认框 */
function BrowseDialog(
  props: GraphPullDialogOpenProps & GraphPullBrowseProps,
): JSX.Element {
  const { open, onOpenChange } = props;
  const dialogRef = useRef<HTMLDivElement>(null);
  const view = usePullView(
    props.conn,
    {
      mirrorStatus: props.mirrorStatus,
      mirrorStatusKnown: props.mirrorStatusKnown,
      refetchMirrorStatus: props.refetchMirrorStatus,
    },
    props.mirrorNameOf,
    open,
    dialogRef,
  );
  const focus = useDialogFocus(props, view, open, dialogRef);
  return (
    <>
      <PullDialogBox
        open={open}
        onOpenChange={onOpenChange}
        returnFocus={focus.returnFocus}
        view={view}
        dialogRef={dialogRef}
      />
      <DeleteConfirm del={view.del} alertFocus={focus.alertFocus} />
      <GraphPullUpdateConfirm
        pending={view.overwrite.pending}
        onCancel={view.overwrite.cancel}
        onConfirm={view.overwrite.confirm}
      />
    </>
  );
}

/** 只看结果模式：标题 + 一份拉取结果（摘要 + 重绑清单）+「关闭」；关框后焦点还给
 *  resultOnly.returnFocusTo（条件挂载、open 恒真——目标必须显式给） */
function ResultOnlyDialog(
  props: GraphPullDialogOpenProps & { resultOnly: GraphPullResultOnly },
): JSX.Element {
  const { open, onOpenChange, resultOnly } = props;
  const returnFocus = useReturnFocus(open, {
    returnFocusTo: () => resultOnly.returnFocusTo,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ResultOnlyContent
        resultOnly={resultOnly}
        returnFocus={returnFocus}
        onClose={() => onOpenChange(false)}
      />
    </Dialog>
  );
}

interface ResultOnlyContentProps {
  resultOnly: GraphPullResultOnly;
  returnFocus: (event: Event) => void;
  onClose: () => void;
}

/** 只看结果的内容层：标题 + 结果面板 + 底栏「关闭」 */
function ResultOnlyContent({
  resultOnly,
  returnFocus,
  onClose,
}: ResultOnlyContentProps): JSX.Element {
  return (
    <DialogContent
      className={cn("max-w-3xl", DIALOG_SCROLL_CLASS, POPOVER_CLASS)}
      aria-describedby={undefined}
      onCloseAutoFocus={returnFocus}
    >
      <ResultTitle title={resultOnly.title} />
      <PullResult result={resultOnly.result} />
      <DialogFooter>
        <CloseButton onClose={onClose} />
      </DialogFooter>
    </DialogContent>
  );
}

function ResultTitle({ title }: { title: string }): JSX.Element {
  return (
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
    </DialogHeader>
  );
}

/** 底栏「关闭」（可访问名取公共文案） */
function CloseButton({ onClose }: { onClose: () => void }): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <Button
      type="button"
      variant="outline"
      className={HOVER_CLASS}
      onClick={onClose}
    >
      {t("common:close")}
    </Button>
  );
}

interface PullDialogBoxProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: (event: Event) => void;
  view: PullView;
  dialogRef: RefObject<HTMLDivElement | null>;
}

/** 对话框壳：开合受控（拉取在途不许关——C2 / A4）、关框后还焦点、限高；本对话框没有 description */
function PullDialogBox({
  open,
  onOpenChange,
  returnFocus,
  view,
  dialogRef,
}: PullDialogBoxProps): JSX.Element {
  /** 拉取在途：Esc / 右上角关闭 / 点遮罩都不关——落地必须给重绑清单 */
  const handleOpenChange = (next: boolean): void => {
    if (!next && view.pull.pulling) {
      return;
    }
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        ref={dialogRef}
        className={cn("max-w-3xl", DIALOG_SCROLL_CLASS, POPOVER_CLASS)}
        aria-describedby={undefined}
        onCloseAutoFocus={returnFocus}
      >
        <PullDialogBody view={view} />
      </DialogContent>
    </Dialog>
  );
}

/** 对话框内容：标题 + 中心列表（三态 / 各行）+ 拉取结果 */
function PullDialogBody({ view }: { view: PullView }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(`${TEAM_KEYS}.pull.title`)}</DialogTitle>
      </DialogHeader>
      <CentralList
        list={view.list}
        pulling={view.pull.pulling}
        pullingId={view.pull.pullingId}
        mirrorStatusKnown={view.mirrorStatusKnown}
        onRetryMirrorStatus={view.refetchMirrorStatus}
        onPull={view.overwrite.pullOrConfirm}
        onDelete={view.del.request}
      />
      {view.pull.result && <PullResult result={view.pull.result} />}
    </>
  );
}

// ---- 列表 ----

/** 行的两个动作（在途：全局一个守卫——所有「拉取」禁用；pullingId = 只有它在转圈的那条；
 *  镜像状态不可用：「拉取」禁用、「删除」照常）。两个都收 returnFocusTo：确认框关框后
 *  焦点还给这一行的那个按钮 */
interface CentralRowActions {
  pulling: boolean;
  pullingId: string | null;
  /** 镜像状态行表在不在手（裁定 P-59）：为假时「拉取」禁用 */
  mirrorStatusKnown: boolean;
  /** 「拉取」：本机已有镜像且本地有未同步改动时先开确认框，否则直接拉 */
  onPull: (
    entry: GraphLibraryEntry,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => void;
  onDelete: (
    entry: GraphLibraryEntry,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => void;
}

/** CentralList 的入参：中心列表查询 + 镜像状态不可用时的「重试」+ 行的两个动作 */
type CentralListProps = { list: CentralListQuery } & CentralRowActions & {
    onRetryMirrorStatus: () => void;
  };

/** 中心列表：三态照次序（读取中 → 读取失败（手里没数据才算）→ 空），就绪后是各行；镜像
 *  状态不可用时行上方先出一行理由 + 「重试」（fail-closed，裁定 P-59） */
function CentralList({
  list,
  onRetryMirrorStatus,
  ...actions
}: CentralListProps): JSX.Element {
  if (list.isPending) {
    return <LoadingList />;
  }
  const entries = list.data ?? [];
  if (list.isError && list.data === undefined) {
    return <ListLoadError list={list} />;
  }
  return (
    <>
      {entries.length > 0 && !actions.mirrorStatusKnown && (
        <MirrorStatusNotice onRetry={onRetryMirrorStatus} />
      )}
      {entries.length === 0 ? (
        <ListEmpty />
      ) : (
        <ul className="max-h-[40vh] overflow-auto rounded-md border border-border/50">
          {entries.map((entry) => (
            <CentralRow key={entry.id} entry={entry} {...actions} />
          ))}
        </ul>
      )}
    </>
  );
}

function LoadingList(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <div data-testid="central-list-loading" className={STATE_CLASS}>
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      <span>{t(`${TEAM_KEYS}.pull.loading`)}</span>
    </div>
  );
}

/** 读取失败：原因 + 「重试」（重拉中心列表） */
function ListLoadError({ list }: { list: CentralListQuery }): JSX.Element {
  return (
    <div
      data-testid="central-list-error"
      className={cn(STATE_CLASS, "flex-col gap-3")}
    >
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <LoadErrorMessage error={list.error} />
      <RetryListButton list={list} />
    </div>
  );
}

/** 失败原因那一句（api 层只抛码：协议不符走文案键，其余经 errorText） */
function LoadErrorMessage({ error }: { error: unknown }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="text-sm text-destructive">
      {t(`${TEAM_KEYS}.pull.loadFailed`, { message: errorText(t, error) })}
    </p>
  );
}

/** 「重试」：次级按钮（悬停效果走规范那一串） */
function RetryListButton({ list }: { list: CentralListQuery }): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <Button
      type="button"
      variant="outline"
      className={HOVER_CLASS}
      onClick={() => void list.refetch()}
    >
      {t("common:retry")}
    </Button>
  );
}

/** 镜像状态不可用（裁定 P-59）：一行可见的理由（role=status，读屏会播）+「重试」——写法
 *  照 ListLoadError（图标 + 一句 + 按钮），只是横着放、不出 destructive 色 */
function MirrorStatusNotice({ onRetry }: { onRetry: () => void }): JSX.Element {
  const { t } = useTranslation(["chat", "common"]);
  return (
    <div
      role="status"
      data-testid="mirror-status-unavailable"
      className="flex items-center justify-between gap-3 rounded-md border border-border/50 px-3 py-2 text-sm text-muted-foreground"
    >
      <span className="flex min-w-0 items-center gap-2">
        <CircleAlert
          className="h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        {t(`${TEAM_KEYS}.pull.statusUnavailable`)}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={HOVER_CLASS}
        onClick={onRetry}
      >
        {t("common:retry")}
      </Button>
    </div>
  );
}

function ListEmpty(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p data-testid="central-list-empty" className={STATE_CLASS}>
      {t(`${TEAM_KEYS}.pull.empty`)}
    </p>
  );
}

/** 一行：名称 / 描述 / 版本与最后修改；右侧「拉取」「删除」 */
function CentralRow({
  entry,
  ...actions
}: { entry: GraphLibraryEntry } & CentralRowActions): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <li
      data-testid={`central-row-${entry.id}`}
      className="flex items-center justify-between gap-3 border-b border-border/50 px-3 py-2 last:border-b-0"
    >
      <CentralRowText entry={entry} t={t} />
      <CentralRowButtons entry={entry} {...actions} />
    </li>
  );
}

/** 行的两个按钮：「拉取」「删除」各自带着自己的元素给确认框——关框后焦点还给它。可访问名
 *  带条目名（读屏逐行听到的是「拉取「日报」」而不是一串「拉取」） */
function CentralRowButtons({
  entry,
  ...actions
}: { entry: GraphLibraryEntry } & CentralRowActions): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const pullRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex shrink-0 items-center gap-1">
      <PullEntryButton
        ref={pullRef}
        entry={entry}
        label={t(`${TEAM_KEYS}.pull.pullButtonNamed`, { name: entry.name })}
        pulling={actions.pulling}
        pullingId={actions.pullingId}
        mirrorStatusKnown={actions.mirrorStatusKnown}
        onClick={() => actions.onPull(entry, { returnFocusTo: pullRef })}
      />
      <DeleteEntryButton
        ref={deleteRef}
        entryId={entry.id}
        label={t(`${TEAM_KEYS}.pull.deleteButtonNamed`, { name: entry.name })}
        onClick={() => actions.onDelete(entry, { returnFocusTo: deleteRef })}
      />
    </div>
  );
}

/** 这一行的「拉取」的入参（行 + 可访问名 + 在途状态 + 镜像状态 + 点击） */
interface PullEntryButtonProps {
  ref?: Ref<HTMLButtonElement>;
  entry: GraphLibraryEntry;
  /** 可访问名（带条目名） */
  label: string;
  pulling: boolean;
  pullingId: string | null;
  mirrorStatusKnown: boolean;
  onClick: () => void;
}

/** 这一行的「拉取」：有拉取在途或镜像状态不可用就禁用（守卫全局 / fail-closed）；只有它
 *  是被点的那个才转圈；禁用原因经 title 给 */
function PullEntryButton(props: PullEntryButtonProps): JSX.Element {
  const { ref, entry, label, pulling, pullingId, mirrorStatusKnown, onClick } =
    props;
  const { t } = useTranslation(["chat"]);
  const spinning = pullingId === entry.id;
  return (
    <Button
      ref={ref}
      type="button"
      size="sm"
      variant="outline"
      className={HOVER_CLASS}
      disabled={pulling || !mirrorStatusKnown}
      aria-label={label}
      aria-busy={spinning || undefined}
      title={
        mirrorStatusKnown ? undefined : t(`${TEAM_KEYS}.pull.statusUnavailable`)
      }
      onClick={onClick}
    >
      {spinning && <Loader2 className="animate-spin" aria-hidden="true" />}
      {t(`${TEAM_KEYS}.pull.pullButton`)}
    </Button>
  );
}

interface DeleteEntryButtonProps {
  ref?: Ref<HTMLButtonElement>;
  entryId: string;
  /** 可访问名（带条目名） */
  label: string;
  onClick: () => void;
}

/** 「删除」：红字；data-central-delete 让删成功后的焦点能找到相邻条目的「删除」 */
function DeleteEntryButton({
  ref,
  entryId,
  label,
  onClick,
}: DeleteEntryButtonProps): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <Button
      ref={ref}
      type="button"
      size="sm"
      variant="ghost"
      className="text-destructive hover:bg-primary-subtle hover:text-destructive"
      aria-label={label}
      data-central-delete={entryId}
      onClick={onClick}
    >
      {t("common:delete")}
    </Button>
  );
}

interface CentralRowTextProps {
  entry: GraphLibraryEntry;
  t: TFunction;
}

/** 左侧文字：名称、描述（有才出）、版本与最后修改 */
function CentralRowText({ entry, t }: CentralRowTextProps): JSX.Element {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm font-medium text-foreground">
        {entry.name}
      </p>
      {entry.description && (
        <p className="truncate text-xs text-muted-foreground">
          {entry.description}
        </p>
      )}
      <CentralRowMeta entry={entry} t={t} />
    </div>
  );
}

/** 版本徽标 + 最后修改人 / 时间（各自一个元素，便于读屏与测试定位） */
function CentralRowMeta({ entry, t }: CentralRowTextProps): JSX.Element {
  return (
    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        className={cn(badgeVariants({ variant: "secondary" }), "font-normal")}
      >
        {t(`${TEAM_KEYS}.pull.versionLabel`, { version: entry.version })}
      </span>
      <CentralModified entry={entry} t={t} />
    </p>
  );
}

/** 最后修改人 · 时间 */
function CentralModified({ entry, t }: CentralRowTextProps): JSX.Element {
  return (
    <span>
      {t(`${TEAM_KEYS}.pull.modifiedBy`)}
      <span className="ml-1 text-foreground">{entry.lastModifiedBy}</span>
      <span aria-hidden="true"> · </span>
      <span className="tabular-nums">
        {formatDateTime(entry.lastModifiedAt)}
      </span>
    </span>
  );
}

// ---- 拉取结果 ----

/** 摘要 + 重绑清单（清单为空时明说） */
function PullResult({ result }: { result: GraphPullDone }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <section
      data-testid="pull-result"
      className="rounded-md border border-border/50 p-3"
    >
      <PullSummary result={result} />
      <h4 className="mt-2 text-sm font-medium text-foreground">
        {t(`${TEAM_KEYS}.pull.rebindTitle`)}
      </h4>
      <RebindList items={result.rebind} />
    </section>
  );
}

/** 摘要一句：拉取总数 + 新建 / 更新计数 */
function PullSummary({ result }: { result: GraphPullDone }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="text-sm font-medium text-foreground">
      {t(`${TEAM_KEYS}.pull.summary`, {
        count: result.pulled.length,
        ...pulledCounts(result.pulled),
      })}
    </p>
  );
}

/** 重绑清单：为空出一句说明，否则逐项 */
function RebindList({ items }: { items: GraphTeamRebindHit[] }): JSX.Element {
  if (items.length === 0) {
    return <RebindEmpty />;
  }
  return (
    <ul className="mt-1 space-y-1.5">
      {items.map((item, index) => (
        <RebindItem
          key={`${item.graphId}:${item.nodeName}:${index}`}
          item={item}
          index={index}
        />
      ))}
    </ul>
  );
}

/** 没有要重绑的节点：明说 */
function RebindEmpty(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="mt-1 text-sm text-muted-foreground">
      {t(`${TEAM_KEYS}.pull.rebindEmpty`)}
    </p>
  );
}

interface RebindItemProps {
  item: GraphTeamRebindHit;
  index: number;
}

/** 一项的指称：图 › 节点 › 引用种类（ › #id——本机路径项没有本地 id，不出这一段） */
function rebindItemText(t: TFunction, item: GraphTeamRebindHit): string {
  const params = {
    graph: item.graphName,
    node: item.nodeName,
    kind: rebindKindLabel(t, item.kind),
  };
  return item.kind === "localPath"
    ? t(`${TEAM_KEYS}.pull.rebindItemNoId`, params)
    : t(`${TEAM_KEYS}.pull.rebindItem`, {
        ...params,
        id: item.refId ?? "—",
      });
}

/** 重绑清单的一项：指称 + 一句提示 */
function RebindItem({ item, index }: RebindItemProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <li data-testid={`rebind-item-${index}`} className="text-sm">
      <p className="text-foreground">{rebindItemText(t, item)}</p>
      <p className="text-xs text-muted-foreground">{rebindHint(t, item)}</p>
    </li>
  );
}

function rebindKindLabel(t: TFunction, kind: GraphTeamRebindKind): string {
  return t(`${TEAM_KEYS}.rebindKind.${kind}`);
}

/** 提示句：本机路径跨机器无义；命中提醒核对；缺失提醒重绑 */
function rebindHint(t: TFunction, item: GraphTeamRebindHit): string {
  if (item.kind === "localPath") {
    return t(`${TEAM_KEYS}.pull.rebindLocalPath`);
  }
  return item.hit
    ? t(`${TEAM_KEYS}.pull.rebindHit`)
    : t(`${TEAM_KEYS}.pull.rebindMissing`);
}

// ---- 删除确认框 ----

interface DeleteConfirmProps {
  del: GraphCentralDelete;
  alertFocus: (event: Event) => void;
}

/** 删除中心条目的确认框：取消只关框，「删除」调 confirm（提示由数据面出）；在途时按钮
 *  禁用、「删除」转圈、Esc 也不关（C10） */
function DeleteConfirm(props: DeleteConfirmProps): JSX.Element {
  const { del, alertFocus } = props;
  return (
    <AlertDialog
      open={del.pending !== null}
      onOpenChange={(next) => !next && !del.deleting && del.cancel()}
    >
      <AlertDialogContent
        className={POPOVER_CLASS}
        onCloseAutoFocus={alertFocus}
      >
        <DeleteConfirmText name={del.pending?.entry.name ?? ""} />
        <DeleteConfirmFooter
          deleting={del.deleting}
          onCancel={del.cancel}
          onConfirm={() => void del.confirm()}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** 标题「删除中心工作流？」与正文（带条目名） */
function DeleteConfirmText({ name }: { name: string }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>{t(`${TEAM_KEYS}.pull.deleteTitle`)}</AlertDialogTitle>
      <AlertDialogDescription>
        {t(`${TEAM_KEYS}.pull.deleteBody`, { name })}
      </AlertDialogDescription>
    </AlertDialogHeader>
  );
}

interface DeleteConfirmFooterProps {
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** 「取消」与「删除」（破坏性红字）；删除在途：两个都禁用，「删除」转圈 + aria-busy。
 *  Radix 的 Action 点了就关框——这里拦下它（preventDefault）：框留到请求回来，由数据面关
 *  （hooks/use-graph-team-pull 的 confirmDelete），在途态才看得见（C10） */
function DeleteConfirmFooter({
  deleting,
  onCancel,
  onConfirm,
}: DeleteConfirmFooterProps): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <AlertDialogFooter>
      <AlertDialogCancel onClick={onCancel} disabled={deleting}>
        {t("common:cancel")}
      </AlertDialogCancel>
      <AlertDialogAction
        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
        disabled={deleting}
        aria-busy={deleting || undefined}
        onClick={(event) => {
          event.preventDefault();
          onConfirm();
        }}
      >
        {deleting && <Loader2 className="animate-spin" aria-hidden="true" />}
        {t("common:delete")}
      </AlertDialogAction>
    </AlertDialogFooter>
  );
}
