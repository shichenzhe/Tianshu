// src-react/domains/ai/uitest/components/case-table/folder-tree.tsx
/**
 * 目录树（DR 批1 Task 11，规格 2026-12-19 DR10–DR12）：用例页左栏——顶部
 * 「全部用例」「未分组」两个固定项，下面是嵌套的目录（buildFolderTree），
 * 底部「新建目录」。收起时只有一个「展开目录」按钮。
 * - 行尾计数与点进去看到的行数同源：「全部用例」= 全部；「未分组」=
 *   scopeCases(…, "none")，含目录已不存在的用例；目录行只数直接放在该
 *   目录下的用例，不含子孙目录下的（DR10）。每行带 data-depth、
 *   data-testid="folder-row-<id>"，行尾计数 data-testid="folder-count-<id>"
 *   （固定项的 id 是 all / none）。
 * - 每行的主体是一个「选中」按钮。目录行另有「新建子目录 / 重命名 / 删除」
 *   三个行内按钮，与「选中」按钮是兄弟节点——点它们不会连带选中。三键常驻
 *   DOM，悬停这一行或键盘聚焦到它们才露出（露出时盖在行尾计数上）；没露出
 *   时不接鼠标事件，免得点到行尾误触。
 * - 新建与重命名共用 FolderFormDialog；删除走 useConfirm（红色确定）。成功
 *   一律 toast + 失效查询：新建、改名只失效 folders，删目录会把用例移到
 *   「未分组」，所以 folders 与 cases 都失效。删的是当前选中目录或它的
 *   子孙时回到「全部用例」，不然页面的目录范围就悬空了。失败一律
 *   toast.error(mapIpcError(e))——文案是主进程给的。删除有在途守卫
 *   （useConfirm 一确认就关框）：在途期间入口函数直接返回、该行的删除按钮
 *   显示禁用态并转圈（aria-disabled + 事件由 ref 守卫挡，不用原生 disabled；
 *   按钮带 aria-busy，行内按钮容器在途期间保持露出——P3-87），到请求返回
 *   为止。
 * - 收起与否是受控的（collapsed / onCollapsedChange）：页面经
 *   useFolderTreeCollapsed 持有再传进来。目录与用例数据也经 props 进来
 *   （查询由页面持有），这里只取 useQueryClient 做失效。
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderPlus,
  Inbox,
  Layers,
  Loader2,
  Pencil,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestFolderRow,
} from "../../api/uitest.api";
import { folderListQueryOptions } from "../../hooks/use-folder-list";
import {
  buildFolderTree,
  folderAndDescendantIds,
  scopeCases,
  type FolderNode,
  type FolderScope,
} from "../../lib/case-table";
import { useConfirm } from "../confirm-dialog";
import { FolderFormDialog } from "./folder-form-dialog";

export interface FolderTreeProps {
  /** 当前工作空间——失效查询按它分键 */
  workspaceId: number;
  /** 当前工作空间的目录行（平铺，树在这里组装） */
  folders: UitestFolderRow[];
  /** 当前工作空间的用例行（行尾计数的来源） */
  cases: UitestCaseRow[];
  selected: FolderScope;
  onSelect: (scope: FolderScope) => void;
  /** 收起状态（受控）：页面经 useFolderTreeCollapsed 持有 */
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}

// —— 收起状态 ——

const COLLAPSED_STORAGE_KEY = "uitest-folder-tree-collapsed";
/** 窗口不宽于这个宽度算窄窗口：没存过收起状态时缺省收起 */
const NARROW_WINDOW_QUERY = "(max-width: 1100px)";

/** 存过的收起状态；没存、存的不是 "true" / "false"、或读不了（抛异常）
 *  都算没有存值 */
function readStoredCollapsed(): boolean | null {
  try {
    const stored = window.localStorage.getItem(COLLAPSED_STORAGE_KEY);
    return stored === "true" || stored === "false" ? stored === "true" : null;
  } catch {
    return null;
  }
}

/** 初值：存值优先；没有存值时窄窗口收起、宽窗口展开。没有 matchMedia
 *  （jsdom）或调用出错按宽窗口处理——宁可展开也不拦着用户 */
function defaultCollapsed(): boolean {
  const stored = readStoredCollapsed();
  if (stored !== null) return stored;
  if (typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia(NARROW_WINDOW_QUERY).matches;
  } catch {
    return false;
  }
}

/** 目录树的收起状态：存 localStorage（"true" / "false"），没有存值且窗口
 *  宽度不大于 1100px 时缺省为收起。由页面调用、把两个值传给 FolderTree */
export function useFolderTreeCollapsed(): [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const setAndPersist = useCallback((next: boolean) => {
    setCollapsed(next);
    try {
      window.localStorage.setItem(
        COLLAPSED_STORAGE_KEY,
        next ? "true" : "false",
      );
    } catch {
      // 存不进去（隐私模式、配额）就只在本次生效，不打断切换
    }
  }, []);
  return [collapsed, setAndPersist];
}

// —— 写操作：新建、重命名、删除 ——

/** 新建 / 重命名对话框的待办；null = 没开着 */
type FolderFormState = { parentId: number } | { rename: UitestFolderRow };

/** 直接放在某目录下的用例数（不含子孙目录下的——规格 DR10） */
function directCaseCount(cases: UitestCaseRow[], folderId: number): number {
  return cases.reduce(
    (count, row) => count + (row.folderId === folderId ? 1 : 0),
    0,
  );
}

interface FolderActions {
  /** 对话框的提交：调 API → 成功提示 → 失效查询；失败原样 reject */
  submitCreate: (parentId: number, name: string) => Promise<void>;
  submitRename: (folderId: number, name: string) => Promise<void>;
  /** 删除：先确认，确认后调 API、提示、失效两个查询；失败 toast */
  requestDelete: (folder: UitestFolderRow) => Promise<void>;
  /** 正在删除的目录 id（在途：该行的删除按钮显示禁用态并转圈）；null = 没有 */
  deletingId: number | null;
  /** 确认框的渲染结果，持有者把它放在 JSX 里 */
  dialog: ReactNode;
}

function useFolderActions({
  workspaceId,
  folders,
  cases,
  selected,
  onSelect,
}: FolderTreeProps): FolderActions {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  // 删除在途：useConfirm 一确认就关框，确认框留驻到请求结束的那道防重保护
  // 没有了——ref 是判据（入口函数里直接返回），state 只管按钮的禁用态外观
  // （aria-disabled）与转圈
  const deleteInFlightRef = useRef(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  /** 失效查询。withCases = 删目录：目录下的用例会移到「未分组」，用例
   *  列表跟着变；新建、改名只动目录。目录列表的键取自共用的查询定义
   *  （use-folder-list），与取数方同一份 */
  function invalidate(withCases: boolean): Promise<unknown> {
    const keys: ReadonlyArray<readonly unknown[]> = withCases
      ? [
          folderListQueryOptions(workspaceId).queryKey,
          ["uitest", "cases", workspaceId],
        ]
      : [folderListQueryOptions(workspaceId).queryKey];
    return Promise.all(
      keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
  }

  async function submitCreate(parentId: number, name: string): Promise<void> {
    await UitestApi.folderCreate({ workspaceId, parentId, name });
    toast.success(t("uitest:folder.toastCreated"));
    await invalidate(false);
  }

  async function submitRename(folderId: number, name: string): Promise<void> {
    await UitestApi.folderRename(folderId, name);
    toast.success(t("uitest:folder.toastRenamed"));
    await invalidate(false);
  }

  /** 删掉的是当前选中目录或它的子孙：那个范围已经不存在了，回到
   *  「全部用例」 */
  function backToAllIfSelectionGone(deleted: UitestFolderRow) {
    const selectionGone =
      typeof selected === "number" &&
      folderAndDescendantIds(folders, deleted.id).includes(selected);
    if (selectionGone) onSelect("all");
  }

  /** 删除前确认（红色确定）：写明用例与子目录的去向 */
  async function confirmDelete(folder: UitestFolderRow): Promise<boolean> {
    return confirm({
      title: t("uitest:folder.deleteTitle"),
      description: t("uitest:folder.deleteBody", {
        name: folder.name,
        cases: directCaseCount(cases, folder.id),
        folders: folders.filter((child) => child.parentId === folder.id).length,
      }),
      destructive: true,
    });
  }

  /** 删除：入口先看守卫（在途中再点不重复弹确认框；确认框关下到请求发出
   *  之间没有用户事件能插进来，守卫放在出确认框之前），确认后调 API、
   *  提示、失效两个查询；在途期间该行删除按钮显示禁用态——鼠标与键盘的
   *  点击都会真的走到这里，靠这个 ref 守卫挡；失败 toast */
  async function requestDelete(folder: UitestFolderRow): Promise<void> {
    if (deleteInFlightRef.current) return;
    if (!(await confirmDelete(folder)) || deleteInFlightRef.current) return;
    deleteInFlightRef.current = true;
    setDeletingId(folder.id);
    try {
      await UitestApi.folderDelete(folder.id);
      toast.success(t("uitest:folder.toastDeleted"));
      backToAllIfSelectionGone(folder);
      await invalidate(true);
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      deleteInFlightRef.current = false;
      setDeletingId(null);
    }
  }

  return {
    submitCreate,
    submitRename,
    requestDelete,
    deletingId,
    dialog,
  };
}

// —— 组件 ——

/** 行的选中与悬停：选中 = 主题色底 + 左侧主色竖条 + 加重；悬停照规范。
 *  没选中的行竖条透明——占住位置，选中时文字不跳 */
const ROW_STATE_CLASS = (active: boolean) =>
  active
    ? "border-primary bg-primary-subtle font-medium text-primary"
    : "border-transparent hover:bg-primary-subtle hover:text-primary";
const ROW_ACTION_HOVER =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";
const SELECT_BUTTON_CLASS =
  "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
const COUNT_CLASS = "ml-auto pl-2 text-xs tabular-nums text-muted-foreground";

/** 对话框的三项入参：按待办是新建还是重命名取标题、初始名称与提交函数 */
function formDialogProps(
  form: FolderFormState,
  t: TFunction,
  actions: FolderActions,
) {
  if ("rename" in form) {
    return {
      title: t("uitest:folder.renameTitle"),
      initialName: form.rename.name,
      onSubmit: (name: string) => actions.submitRename(form.rename.id, name),
    };
  }
  return {
    title: t("uitest:folder.createTitle"),
    initialName: "",
    onSubmit: (name: string) => actions.submitCreate(form.parentId, name),
  };
}

export function FolderTree(props: FolderTreeProps) {
  const { t } = useTranslation(["uitest"]);
  const [form, setForm] = useState<FolderFormState | null>(null);
  const actions = useFolderActions(props);
  const tree = useMemo(() => buildFolderTree(props.folders), [props.folders]);
  const ungroupedCount = useMemo(
    () => scopeCases(props.cases, props.folders, "none").length,
    [props.cases, props.folders],
  );

  return (
    <>
      {props.collapsed ? (
        <ToggleButton
          testId="folder-tree-expand"
          label={t("uitest:folder.expand")}
          icon={<ChevronRight aria-hidden="true" />}
          onToggle={() => props.onCollapsedChange(false)}
        />
      ) : (
        <ExpandedFolderTree
          tree={tree}
          cases={props.cases}
          ungroupedCount={ungroupedCount}
          selected={props.selected}
          onSelect={props.onSelect}
          onCollapse={() => props.onCollapsedChange(true)}
          onCreate={(parentId) => setForm({ parentId })}
          onRename={(folder) => setForm({ rename: folder })}
          onDelete={actions.requestDelete}
          deletingId={actions.deletingId}
        />
      )}
      {/* 关着就不挂载：每次打开都是新实例，名称不会残留 */}
      {form !== null && (
        <FolderFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setForm(null);
          }}
          {...formDialogProps(form, t, actions)}
        />
      )}
      {actions.dialog}
    </>
  );
}

function ToggleButton({
  testId,
  label,
  icon,
  onToggle,
}: {
  testId: string;
  label: string;
  icon: ReactNode;
  onToggle: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      data-testid={testId}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={cn("h-6 w-6 text-muted-foreground", ROW_ACTION_HOVER)}
    >
      {icon}
    </Button>
  );
}

function ExpandedFolderTree({
  tree,
  cases,
  ungroupedCount,
  selected,
  onSelect,
  onCollapse,
  onCreate,
  onRename,
  onDelete,
  deletingId,
}: {
  tree: FolderNode[];
  cases: UitestCaseRow[];
  ungroupedCount: number;
  selected: FolderScope;
  onSelect: (scope: FolderScope) => void;
  onCollapse: () => void;
  /** 新建目录：parentId=0 建在根下 */
  onCreate: (parentId: number) => void;
  onRename: (folder: UitestFolderRow) => void;
  onDelete: (folder: UitestFolderRow) => Promise<void>;
  deletingId: number | null;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex h-6 items-center justify-end">
        <ToggleButton
          testId="folder-tree-collapse"
          label={t("uitest:folder.collapse")}
          icon={<ChevronLeft aria-hidden="true" />}
          onToggle={onCollapse}
        />
      </div>
      <FixedRow
        scope="all"
        label={t("uitest:folder.all")}
        count={cases.length}
        active={selected === "all"}
        onSelect={() => onSelect("all")}
        icon={<Layers className="size-3.5 shrink-0" aria-hidden="true" />}
      />
      <FixedRow
        scope="none"
        label={t("uitest:folder.ungrouped")}
        count={ungroupedCount}
        active={selected === "none"}
        onSelect={() => onSelect("none")}
        icon={<Inbox className="size-3.5 shrink-0" aria-hidden="true" />}
      />
      <FolderNodes
        nodes={tree}
        depth={0}
        cases={cases}
        selected={selected}
        onSelect={onSelect}
        onCreate={onCreate}
        onRename={onRename}
        onDelete={onDelete}
        deletingId={deletingId}
      />
      {/* 底部「新建目录」：高度与左缘对齐上面的行 */}
      <Button
        type="button"
        variant="ghost"
        className="mt-1 h-7 justify-start px-2 text-muted-foreground hover:bg-primary-subtle hover:text-primary"
        onClick={() => onCreate(0)}
      >
        <FolderPlus aria-hidden="true" />
        {t("uitest:folder.newButton")}
      </Button>
    </div>
  );
}

/** 固定项（全部用例 / 未分组）：没有行内按钮，计数一直露着 */
function FixedRow({
  scope,
  label,
  count,
  active,
  onSelect,
  icon,
}: {
  scope: "all" | "none";
  label: string;
  count: number;
  active: boolean;
  onSelect: () => void;
  icon: ReactNode;
}) {
  return (
    <div
      data-testid={`folder-row-${scope}`}
      data-depth={0}
      className={cn(
        "flex items-center rounded-md border-l-2 transition-colors",
        ROW_STATE_CLASS(active),
      )}
    >
      <button
        type="button"
        aria-pressed={active}
        onClick={onSelect}
        className={SELECT_BUTTON_CLASS}
      >
        {icon}
        <span className="truncate">{label}</span>
        <span data-testid={`folder-count-${scope}`} className={COUNT_CLASS}>
          {count}
        </span>
      </button>
    </div>
  );
}

interface FolderNodesProps {
  nodes: FolderNode[];
  depth: number;
  cases: UitestCaseRow[];
  selected: FolderScope;
  onSelect: (scope: FolderScope) => void;
  onCreate: (parentId: number) => void;
  onRename: (folder: UitestFolderRow) => void;
  onDelete: (folder: UitestFolderRow) => Promise<void>;
  deletingId: number | null;
}

/** 一层目录：每项是一行，子目录缩进一级排在下面 */
function FolderNodes({ nodes, depth, ...rowProps }: FolderNodesProps) {
  return (
    <ul className="flex flex-col gap-0.5">
      {nodes.map((node) => (
        <li key={node.folder.id}>
          <FolderRow node={node} depth={depth} {...rowProps} />
          {node.children.length > 0 && (
            <div className="pl-4">
              <FolderNodes
                nodes={node.children}
                depth={depth + 1}
                {...rowProps}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

interface FolderRowProps {
  node: FolderNode;
  depth: number;
  cases: UitestCaseRow[];
  selected: FolderScope;
  onSelect: (scope: FolderScope) => void;
  onCreate: (parentId: number) => void;
  onRename: (folder: UitestFolderRow) => void;
  onDelete: (folder: UitestFolderRow) => Promise<void>;
  deletingId: number | null;
}

/** 目录行的三个行内按钮：新建子目录 / 重命名 / 删除（aria-label 即按钮名）；
 *  正在删的目录，删除按钮显示禁用态（aria-disabled）并转圈 */
function folderRowActions(
  folder: UitestFolderRow,
  t: TFunction,
  handlers: Pick<FolderRowProps, "onCreate" | "onRename" | "onDelete">,
  deleting: boolean,
): RowAction[] {
  return [
    {
      label: t("uitest:folder.newChild"),
      icon: <FolderPlus aria-hidden="true" />,
      run: () => handlers.onCreate(folder.id),
    },
    {
      label: t("uitest:folder.rename"),
      icon: <Pencil aria-hidden="true" />,
      run: () => handlers.onRename(folder),
    },
    {
      label: t("uitest:folder.delete"),
      icon: <Trash2 aria-hidden="true" />,
      run: () => void handlers.onDelete(folder),
      disabled: deleting,
      busy: deleting,
    },
  ];
}

function FolderRow({
  node,
  depth,
  cases,
  selected,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  deletingId,
}: FolderRowProps) {
  const { t } = useTranslation(["uitest"]);
  const { folder } = node;
  const active = selected === folder.id;
  return (
    <div
      data-testid={`folder-row-${folder.id}`}
      data-depth={depth}
      className={cn(
        "group relative flex items-center rounded-md border-l-2 transition-colors",
        ROW_STATE_CLASS(active),
      )}
    >
      <button
        type="button"
        aria-pressed={active}
        onClick={() => onSelect(folder.id)}
        className={SELECT_BUTTON_CLASS}
      >
        <Folder className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate" title={folder.name}>
          {folder.name}
        </span>
        {/* 行内按钮露出时盖在计数上，计数跟着隐去（同一个位置，不挤动布局） */}
        <span
          data-testid={`folder-count-${folder.id}`}
          className={cn(
            COUNT_CLASS,
            "transition-opacity group-hover:opacity-0",
          )}
        >
          {directCaseCount(cases, folder.id)}
        </span>
      </button>
      <RowActions
        actions={folderRowActions(
          folder,
          t,
          { onCreate, onRename, onDelete },
          deletingId === folder.id,
        )}
      />
    </div>
  );
}

interface RowAction {
  label: string;
  icon: ReactNode;
  run: () => void;
  /** 在途：按钮显示禁用态——渲染成 aria-disabled，不用原生 disabled（与行
   *  菜单触发器同一口径，P3-87）；点击仍会走到 run，由 requestDelete 入口的
   *  ref 守卫挡。这条路径的焦点落在确认框关闭上（useConfirm 的 AlertDialog
   *  没有 trigger，Radix 关框时不还焦点），与是否原生禁用无关——记复杂度
   *  台账 P3-90 */
  disabled?: boolean;
  /** 在途：图标换成转圈，按钮带 aria-busy */
  busy?: boolean;
}

/** 行内三键：常驻 DOM，悬停这一行或键盘聚焦进来才露出。底色与行的
 *  选中 / 悬停底色同一个（都是 primary-subtle），露出时盖得住计数。删除
 *  在途期间保持露出（P3-87）：确认框已关、焦点未必落在这一格，靠删除按钮上
 *  的 aria-busy 兜住；jsdom 不应用 CSS，真浏览器效果待目视 */
function RowActions({ actions }: { actions: RowAction[] }) {
  return (
    <div className="pointer-events-none absolute inset-y-0 right-0.5 flex items-center gap-0.5 rounded-md bg-primary-subtle opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[aria-busy=true]]:opacity-100">
      {actions.map((action) => (
        <Button
          key={action.label}
          type="button"
          variant="ghost"
          size="icon"
          aria-label={action.label}
          title={action.label}
          aria-disabled={action.disabled}
          aria-busy={action.busy}
          onClick={action.run}
          className={cn(
            "pointer-events-auto h-6 w-6 text-muted-foreground",
            ROW_ACTION_HOVER,
            "aria-disabled:pointer-events-none aria-disabled:opacity-50",
          )}
        >
          {action.busy ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            action.icon
          )}
        </Button>
      ))}
    </div>
  );
}
