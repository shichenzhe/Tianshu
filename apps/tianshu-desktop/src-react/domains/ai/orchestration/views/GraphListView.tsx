// src-react/domains/ai/orchestration/views/GraphListView.tsx
/**
 * 编排图列表(spec §6；工作流列表第 1 批表格化)：表格(名称/节点/最近运行/启用/
 * 操作) + 工具栏(新建入口/批量管理/搜索)——新建直接进 graphs/new；模板下拉
 * navigate 时 state 携 graphTemplate 预填(Task 13 编辑器消费)。删除捕获
 * GRAPH_IN_USE 前缀展示引用任务清单。行上的「运行」与「运行记录」打开运行抽屉
 * (工作流列表第 2 批)。
 * 团队共享面（工作流团队共享批 Task 7 / 8 / 9，裁定 P-24 / P-49 / P-52 / P-54 / P-61 / P-62）：
 * 只在本地主机出——「来自中心」标记、行菜单「团队共享」（发布到团队 / 同步到团队 / 拉取更新 /
 * 中心版本历史，四个入口都已接线）、工具栏「从团队拉取」。数据面在 use-graph-team-library
 * （镜像状态 + 中心列表）、use-graph-team-publish（发布流）、use-graph-team-sync（同步流 +
 * 冲突对话框 + 密钥确认）、use-graph-team-pull-update（拉取更新的确认框 + 只看结果对话框）、
 * use-graph-team-pull（拉取与删除）、use-graph-central-versions（中心版本链）；目标连接与
 * 能力门在 use-graph-team-conn——没连接 / 旧服务端在动作那一刻 toast。
 * 页面是一棵树（终审修复波 C1）：正文按空 / 非空二选一，全部团队对话框是正文之外的稳定
 * 兄弟节点——空态点「从团队拉取」照样开框，第一次拉取落地后页面从引导页切到表格、对话框
 * 仍开着并显示结果（原先对话框只挂在表格分支，空列表时按钮点了没反应、pullOpen 还粘住）。
 */
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Compass,
  Database,
  Download,
  FileSearch,
  Table,
  Terminal,
  Upload,
  Workflow,
} from "lucide-react";
import { usePageHeaderStore } from "@/components/layout/page-header.store";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { useSearchInput } from "@/domains/ai/uitest/hooks/use-search-input";
import {
  GRAPH_IN_USE_ERROR,
  GraphApi,
  type GraphRecord,
} from "../api/orchestration.api";
import {
  GraphListToolbar,
  TeamPullButton,
} from "../components/graph-list-toolbar";
import GraphPublishDialog from "../components/graph-publish-dialog";
import GraphPullDialog from "../components/graph-pull-dialog";
import GraphPullUpdateConfirm from "../components/graph-pull-update-confirm";
import GraphCentralVersionsDialog from "../components/graph-central-versions-dialog";
import GraphRunDrawer from "../components/graph-run-drawer";
import GraphSecretConfirmDialog from "../components/graph-secret-confirm-dialog";
import GraphSyncConflictDialog from "../components/graph-sync-conflict-dialog";
import GraphTable from "../components/graph-table";
import { mirrorGraphIdOf } from "../api/graph-team-library.api";
import { useGraphExport } from "../hooks/use-graph-row-actions";
import { useGraphTeamFace } from "../hooks/use-graph-team-face";
import { TEAM_KEYS } from "../lib/graph-team-messages";
import type { RunDrawerSection } from "../lib/run-progress";

/** 图编辑器路由基址（:id 为数字或 new 新建态，Task 13 处理） */
const GRAPHS_BASE = "/module/ai/graphs";

/** 页面根容器：空态居中引导；有图时是撑满的列布局（粘性表头要贴真正的滚动容器） */
const PAGE_CLASS = "flex h-full min-w-0 flex-col gap-2 overflow-hidden p-3";
const EMPTY_PAGE_CLASS =
  "flex flex-1 flex-col items-center justify-center gap-3 text-center";

/** 冲突对话框里在步的那个确认按钮（按钮带 data-graph-conflict-confirm）：强制路径的密钥确认框
 *  关框后焦点还给它——冲突框还开在下面，还给行菜单的「⋯」会把焦点放到模态后面。关框那一刻
 *  现查（照 C10 删除按钮的 data-central-delete 先例），不用开框那一刻记下的元素：那个按钮
 *  在请求在途时禁用过，浏览器会把焦点挪到 body */
const conflictConfirmButton: RefObject<HTMLElement | null> = {
  get current() {
    return document.querySelector<HTMLElement>("[data-graph-conflict-confirm]");
  },
};

/** 模板 icon(lucide 名)→组件映射，未知名兜底 Workflow */
const TEMPLATE_ICONS: Record<string, typeof Workflow> = {
  workflow: Workflow,
  "file-search": FileSearch,
  terminal: Terminal,
  compass: Compass,
  database: Database,
  table: Table,
};

/** 运行抽屉的目标：存打开那一刻的图记录——列表重取不影响正在用的抽屉 */
interface DrawerTarget {
  graph: GraphRecord;
  section: RunDrawerSection;
  open: boolean;
}

/** 图列表 query（graphs-changed 事件失效在 app 级
 *  registerQueryInvalidation 常驻注册，不随组件卸载丢事件） */
export function useGraphs() {
  return useQuery({
    queryKey: ["orchestration", "graphs"],
    queryFn: () => GraphApi.list(),
  });
}

/** 模板创建下拉（空态与列表态新建入口共用）：navigate 携 graphTemplate
 * 预填（Task 13 编辑器消费）；size 与同排主按钮保持一致 */
function TemplateMenuButton({
  size = "default",
}: {
  size?: ButtonProps["size"];
}) {
  const { t } = useTranslation(["chat"]);
  const navigate = useNavigate();
  const { data: templates = [] } = useQuery({
    queryKey: ["orchestration", "templates"],
    queryFn: () => GraphApi.templates(),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={size}
          className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
        >
          {t("chat:orchestration.templateMenu")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="border border-border/50 rounded-lg shadow-lg"
      >
        {templates.map((tpl) => {
          const Icon = TEMPLATE_ICONS[tpl.icon] ?? Workflow;
          return (
            <DropdownMenuItem
              key={tpl.slug}
              onClick={() =>
                navigate(`${GRAPHS_BASE}/new`, {
                  state: { graphTemplate: tpl },
                })
              }
            >
              <Icon className="h-4 w-4 mr-2" />
              <div className="flex flex-col">
                <span className="text-sm">{t(tpl.titleI18nKey)}</span>
                <span className="text-xs text-muted-foreground">
                  {t(tpl.descI18nKey)}
                </span>
              </div>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function GraphListView({
  standalone = false,
}: {
  /** 独立路由（/module/ai/graphs）注册顶栏标题；automation 页 graphs
   * tab 内嵌时不注册（顶栏由 AutomationView 的 tab 组占用，子组件写
   * store 会覆盖父注册——故仅 standalone 分支写） */
  standalone?: boolean;
}) {
  const { t } = useTranslation(["chat"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: graphs = [], isLoading } = useGraphs();
  // 搜索词页面自持：store 里那个字段与自动化任务列表共用，写它两页会串
  const [search, setSearch] = useState("");
  const searchInput = useSearchInput(search, setSearch);
  const isRemote = useHostStore((s) => s.activeHost.kind === "remote");
  const exportGraph = useGraphExport();
  const [pendingDelete, setPendingDelete] = useState<GraphRecord>();
  const [deleting, setDeleting] = useState(false);
  // 运行抽屉的目标：非空即挂着抽屉（跑库内已存 graphJson，非编辑草稿）
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null);
  // 批量导出：批量模式 + 选中集合（页面自包含，不入全局 store）
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [exporting, setExporting] = useState(false);
  // 团队共享面：镜像状态 / 行菜单 / 发布确认 / 拉取对话框（远程主机整面不出）
  const graphIds = useMemo(() => graphs.map((g) => g.id), [graphs]);
  const team = useGraphTeamFace({ isRemote, graphIds, t });
  // 某条中心条目在本机的镜像行叫什么（覆盖闸点名后去掉已确认过的根图，裁定 P-66）：状态行表
  // 按 centralId 对上的那一行 → 图列表里那张图的名字
  const mirrorNameOf = useCallback(
    (centralId: string): string | undefined => {
      const graphId = mirrorGraphIdOf(team.mirrorStatus, centralId);
      return graphs.find((g) => g.id === graphId)?.name;
    },
    [graphs, team.mirrorStatus],
  );
  const pullButtonRef = useRef<HTMLButtonElement>(null);
  // 中心版本链对话框的开框请求（非空 = 开着）
  const centralVersions = team.centralVersions.target;

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const exitBatch = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
  };

  /** 批量导出：选中图聚合 bundle 落盘（主进程 save dialog）；取消静默 */
  async function handleBatchExport() {
    if (selectedIds.size === 0 || exporting) {
      return;
    }
    setExporting(true);
    try {
      const result = await GraphApi.exportWorkflows([...selectedIds]);
      if (result) {
        toast.success(
          t("chat:orchestration.batchExported", {
            count: result.count,
            path: result.path,
          }),
        );
        exitBatch();
      }
    } catch (e) {
      toast.error(
        t("chat:orchestration.loadFailed", {
          message: e instanceof Error ? e.message : String(e),
        }),
      );
    } finally {
      setExporting(false);
    }
  }

  // 顶栏标题（仅独立路由；t 入 deps——语言切换时重写标题）
  useEffect(() => {
    if (!standalone) {
      return;
    }
    const { setPageHeader } = usePageHeaderStore.getState();
    setPageHeader({
      title: (
        <h2 className="truncate text-sm font-medium text-foreground">
          {t("chat:sidebar.workflows")}
        </h2>
      ),
    });
    return () => setPageHeader(null);
  }, [standalone, t]);

  /** 导入工作流：文件选择（主进程）→ 校验（失败 toast）→ 复用模板预填
   * 链路进编辑器（titleI18nKey 塞导入名——i18next 缺 key 原样回显） */
  async function handleImport() {
    const result = await GraphApi.importWorkflow();
    if (result === null) {
      return; // 取消
    }
    if (!result.ok) {
      toast.error(
        t("chat:orchestration.importFailed", { reason: result.reason }),
      );
      return;
    }
    // bundle 已在主进程批量建库：toast 汇总 + 失效列表；单图走预填链路
    if (result.kind === "bundle") {
      if (result.imported.length > 0) {
        toast.success(
          t("chat:orchestration.bundleImported", {
            count: result.imported.length,
          }),
        );
        await queryClient.invalidateQueries({
          queryKey: ["orchestration", "graphs"],
        });
      }
      for (const failure of result.failed) {
        toast.error(
          t("chat:orchestration.bundleItemFailed", {
            name: failure.name,
            reason: failure.reason,
          }),
        );
      }
      return;
    }
    navigate(`${GRAPHS_BASE}/new`, {
      state: {
        graphTemplate: {
          slug: "import",
          icon: "workflow",
          titleI18nKey: result.name,
          descI18nKey: result.description,
          graphJson: result.graphJson,
        },
      },
    });
  }

  const term = useDeferredValue(search.trim().toLowerCase());
  const visible = term
    ? graphs.filter((g) => g.name.toLowerCase().includes(term))
    : graphs;

  async function handleDelete() {
    if (!pendingDelete) {
      return;
    }
    setDeleting(true);
    try {
      await GraphApi.remove(pendingDelete.id);
      toast.success(t("chat:orchestration.deleted"));
      await queryClient.invalidateQueries({
        queryKey: ["orchestration", "graphs"],
      });
      // 图运行记录同表级联删除，自动化运行历史视图一并失效
      await queryClient.invalidateQueries({ queryKey: ["automation", "runs"] });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.startsWith(GRAPH_IN_USE_ERROR)) {
        toast.error(
          t("chat:orchestration.deleteInUse", {
            names: message.slice(GRAPH_IN_USE_ERROR.length),
          }),
        );
      } else {
        toast.error(t("chat:orchestration.loadFailed", { message }));
      }
    } finally {
      setDeleting(false);
      setPendingDelete(undefined);
    }
  }

  const isEmpty = !isLoading && graphs.length === 0;

  // 一棵树：根容器不变，正文二选一，对话框是正文之外的稳定兄弟节点（空态切到表格时
  // 开着的对话框不会被卸掉——C1）
  return (
    <div className={isEmpty ? EMPTY_PAGE_CLASS : PAGE_CLASS}>
      {isEmpty ? (
        <EmptyBody
          isRemote={isRemote}
          onImport={() => void handleImport()}
          templateMenu={<TemplateMenuButton />}
          pullButtonRef={pullButtonRef}
          onPull={team.openPull}
          pullDisabled={team.conn.loading}
        />
      ) : (
        <>
          {/* 新建入口：空白直接进编辑器；模板预填经路由 state 传递 */}
          <GraphListToolbar
            graphCount={graphs.length}
            remote={isRemote}
            batchMode={batchMode}
            onCreate={() => navigate(`${GRAPHS_BASE}/new`)}
            onImport={() => void handleImport()}
            onToggleBatch={() => (batchMode ? exitBatch() : setBatchMode(true))}
            templateMenu={<TemplateMenuButton size="sm" />}
            search={searchInput}
            pullButtonRef={pullButtonRef}
            onPull={team.openPull}
            pullDisabled={team.conn.loading}
          />

          {/* 批量操作栏：全选 + 计数 + 导出（batchMode 时替换工具栏语义） */}
          {batchMode && (
            <div className="flex items-center justify-between rounded-lg border border-border/50 bg-card px-3 py-2">
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <Checkbox
                  checked={
                    selectedIds.size === 0
                      ? false
                      : selectedIds.size === visible.length
                        ? true
                        : "indeterminate"
                  }
                  onCheckedChange={() => {
                    setSelectedIds(
                      selectedIds.size === visible.length
                        ? new Set()
                        : new Set(visible.map((g) => g.id)),
                    );
                  }}
                  disabled={exporting}
                  aria-label={t("chat:orchestration.batchSelectAll")}
                />
                {t("chat:orchestration.batchSelected", {
                  count: selectedIds.size,
                })}
              </label>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  disabled={selectedIds.size === 0 || exporting}
                  onClick={() => void handleBatchExport()}
                >
                  <Download className="h-3.5 w-3.5 mr-1" />
                  {t("chat:orchestration.batchExport")}
                </Button>
              </div>
            </div>
          )}

          {!isLoading && graphs.length > 0 && visible.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {t("chat:orchestration.list.noMatch", { search: search.trim() })}
            </p>
          )}
          {visible.length > 0 && (
            <GraphTable
              graphs={visible}
              batchMode={batchMode}
              selectedIds={selectedIds}
              remote={isRemote}
              actions={{
                open: (graph) => navigate(`${GRAPHS_BASE}/${graph.id}`),
                run: (graph) =>
                  setDrawer({ graph, section: "input", open: true }),
                history: (graph) =>
                  setDrawer({ graph, section: "history", open: true }),
                exportJson: (graph) => void exportGraph(graph),
                remove: setPendingDelete,
              }}
              onToggleSelect={toggleSelect}
              team={team.table}
            />
          )}
        </>
      )}

      {/* 发布确认（密钥闸命中才开）：关框后焦点还给行菜单的「⋯」触发器 */}
      <GraphPublishDialog
        open={team.publish.confirm !== null}
        hits={team.publish.confirm?.hits ?? []}
        publishing={team.publish.publishing}
        onOpenChange={(open) => {
          if (!open) {
            team.publish.dismissConfirm();
          }
        }}
        onConfirm={() => void team.publish.confirmPublish()}
        returnFocusTo={team.publish.confirm?.returnFocusTo}
      />
      {/* 同步的密钥确认（同步闸命中才开，裁定 P-61）：勾选语义与发布确认同一个组件 */}
      <GraphSecretConfirmDialog
        open={team.sync.secretConfirm !== null}
        hits={team.sync.secretConfirm?.hits ?? []}
        busy={team.sync.syncing}
        title={t(`${TEAM_KEYS}.sync.secretTitle`)}
        explain={t(`${TEAM_KEYS}.publish.explain`)}
        confirmLabel={t(`${TEAM_KEYS}.sync.secretButton`)}
        onOpenChange={(open) => {
          if (!open) {
            team.sync.dismissSecretConfirm();
          }
        }}
        onConfirm={() => void team.sync.confirmSecretSync()}
        // 强制路径：冲突对话框还开在下面——不还给行菜单的「⋯」（它被冲突框盖着、aria-hidden，
        // 焦点会落到模态后面、回车在后面打开行菜单），还给冲突框里的「确认强制覆盖」
        returnFocusTo={
          team.sync.secretConfirm?.force
            ? conflictConfirmButton
            : team.sync.secretConfirm?.returnFocusTo
        }
      />
      {/* 从团队拉取（中心库浏览）：有连接才挂，开着才在（每次开框重取列表）；镜像状态行表、
          它在不在手与重取入口经 prop 交给它——本地有未同步改动的镜像先确认（裁定 P-58）、
          状态不可用 fail-closed（裁定 P-59） */}
      {!isRemote && team.pullOpen && team.conn.connId !== null && (
        <GraphPullDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              team.closePull();
            }
          }}
          conn={team.conn}
          mirrorStatus={team.mirrorStatus}
          mirrorStatusKnown={team.mirrorStatusKnown}
          refetchMirrorStatus={team.refetchMirrorStatus}
          mirrorNameOf={mirrorNameOf}
          returnFocusTo={pullButtonRef}
        />
      )}
      {/* 同步冲突（撞 GRAPH_LIB_VERSION_CONFLICT 才开）：「先拉取更新」/「强制覆盖」各带框内二次确认；
          关框后焦点还给行菜单的「⋯」触发器 */}
      <GraphSyncConflictDialog
        open={team.sync.conflict !== null}
        conflict={team.sync.conflict}
        busy={team.sync.syncing}
        onOpenChange={(open) => {
          if (!open) {
            team.sync.dismissConflict();
          }
        }}
        onForce={() => void team.sync.forceSync()}
        onPullUpdate={team.conflictPullUpdate}
      />
      {/* 拉取更新的确认框（行菜单进来先确认；两边都改带丢改动的警告；主进程覆盖闸点名时
          点名闭包成员——裁定 P-62） */}
      <GraphPullUpdateConfirm
        pending={team.pullUpdate.pending}
        onCancel={team.pullUpdate.cancel}
        onConfirm={() => void team.pullUpdate.confirm()}
      />
      {/* 拉取更新的结果（重绑清单非空才开）：只看结果模式复用拉取对话框的结果面板 */}
      {team.pullUpdate.result !== null && (
        <GraphPullDialog
          open
          resultOnly={team.pullUpdate.result}
          onOpenChange={(open) => {
            if (!open) {
              team.pullUpdate.dismissResult();
            }
          }}
        />
      )}
      {/* 中心版本链（行菜单「中心版本历史」）：开着才挂；关框后焦点还给那一行的「⋯」触发器 */}
      {centralVersions !== null && (
        <GraphCentralVersionsDialog
          graph={centralVersions.graph}
          centralId={centralVersions.centralId}
          connId={centralVersions.connId}
          returnFocusTo={centralVersions.returnFocusTo}
          onClose={team.centralVersions.close}
        />
      )}

      <AlertDialog
        open={pendingDelete !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            setPendingDelete(undefined);
          }
        }}
      >
        <AlertDialogContent className="border border-border/50 rounded-lg shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("chat:orchestration.confirmDeleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("chat:orchestration.confirmDeleteDesc", {
                name: pendingDelete?.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deleting}
              onClick={handleDelete}
            >
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 运行抽屉：关掉后组件留着（open=false 时它什么都不渲染），下一次打开
       * 换目标；目标存的是打开那一刻的图记录，列表重取不动正在用的抽屉 */}
      {drawer && (
        <GraphRunDrawer
          graphId={drawer.graph.id}
          graphName={drawer.graph.name}
          graphJson={drawer.graph.graphJson}
          lastRun={drawer.graph.lastRun}
          initialSection={drawer.section}
          open={drawer.open}
          onOpenChange={(open) =>
            setDrawer((current) => (current ? { ...current, open } : current))
          }
        />
      )}
    </div>
  );
}

/** 空态正文：图标 + 一句 + 新建 / 模板 / 导入（本地主机）/ 从团队拉取（本地主机） */
interface EmptyBodyProps {
  isRemote: boolean;
  onImport: () => void;
  templateMenu: ReactNode;
  pullButtonRef: RefObject<HTMLButtonElement | null>;
  onPull: () => void;
  pullDisabled: boolean;
}

function EmptyBody({
  isRemote,
  onImport,
  templateMenu,
  pullButtonRef,
  onPull,
  pullDisabled,
}: EmptyBodyProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const navigate = useNavigate();
  return (
    <>
      <Workflow className="h-12 w-12 text-muted-foreground/50" />
      <p className="text-sm text-muted-foreground">
        {t("chat:orchestration.empty")}
      </p>
      <div className="flex items-center gap-2">
        <Button onClick={() => navigate(`${GRAPHS_BASE}/new`)}>
          {t("chat:orchestration.emptyAction")}
        </Button>
        {templateMenu}
        {/* 导入是本机文件系统的事，远程主机下只会报错（同工具栏）；「从团队拉取」同款只在本机出 */}
        {!isRemote && (
          <>
            <Button variant="outline" onClick={onImport}>
              <Upload className="h-4 w-4 mr-1" />
              {t("chat:orchestration.importAction")}
            </Button>
            <TeamPullButton
              ref={pullButtonRef}
              onPull={onPull}
              disabled={pullDisabled}
            />
          </>
        )}
      </div>
    </>
  );
}
