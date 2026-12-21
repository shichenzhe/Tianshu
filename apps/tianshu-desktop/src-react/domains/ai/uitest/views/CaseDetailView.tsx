// src-react/domains/ai/uitest/views/CaseDetailView.tsx
/**
 * 用例详情页（DR 批3 Task 13-A 重建——查看态；路由 /module/ai/uitest/case/:id，在
 * 模块壳下——顶栏分段标签由壳注册，本页不调 usePageHeader，DR1 的「/case/:id 高亮
 * 用例」靠壳的回落生效；规格 DR5、DR23、DR38–DR42、DR44–DR47；裁定 B3-5、B3-9、
 * B3-15、B3-16、B3-18、B3-22、B3-24）。
 * 两层结构（照批 2 的 RunView / RunPage）：
 * - CaseDetailView（外层，对 caseId 始终挂载）：路由参数、用例查询（键
 *   lib/case-detail-route 的 caseDetailKey——挂在用例列表前缀之下，列表侧写操作后的
 *   ["uitest","cases"] 前缀失效顺带盖到这里，与运行结果页共用一份缓存）、发起运行
 *   与跟随（useRunCase）、三态（读取中 / 读取失败带重试 / 查无此用例——页内空态，
 *   标题行只剩「返回」，不再 toast 后跳转，B3-24）。
 * - CasePage（key=row.id）：其余全部——版本列表（标签栏计数与信息条的「x 由 … 修改」，
 *   与版本历史标签页同一个键）、运行统计（键与 hooks/use-case-table 同一字面量
 *   ["uitest","runStats",workspaceId]，共用缓存：running / flaky）、HAR 文件（用例开了
 *   HAR 录制才取）、运行记录（caseRunsKey(caseId, 页码)，挂在 ["uitest","runs"] 之下
 *   ——runStarted / runFinished 的全局失效盖得到，B3-15）、目录名与凭据名（信息条）、
 *   URL 参数（?tab= / ?page= 写回地址，replace 不堆历史；查看态不消费 ?step=、也不
 *   清掉它，B3-22）、标题行、标签栏、信息条、四个标签页。
 * - 运行入口（DR23 / DR46）：「运行 ▾ → 运行」或「回放 <HAR 文件名>」都经 useRunCase
 *   ——只跟本页发起的那一次（旧页 replayWantedRef 的语义）；配置标签页里的「回放并
 *   运行」同一个函数，查看态对团队只读行也出（DR46 回放是运行——评审修复轮 1 M1）。
 * - 「⋯」的启停 / 发布 / 同步 / 删除取自 useCaseActions；删除成功（requestDelete 回
 *   true）离开详情页去用例页——不走来路（来路可能是这次运行的结果页，那条运行已随
 *   用例级联删除）。删除在途期间外层停掉详情查询：删除成功后的 ["uitest","cases"]
 *   前缀失效不会把还挂着的本页重拉成「查无此用例」的空态（旧页同一道考虑）。
 * - 「返回」（B3-18）：判据是 lib/history-entry 的 hasPreviousEntry——站内历史里有前
 *   一项就后退，没有（直接落在页面上）去用例页。
 * 编辑态（信息表单、编辑器、保存链、?edit=1、底部操作条）、录制编排、离开守卫与草稿
 * 提示是 Task 13-B 的：这一半「编辑」「录制」「编辑信息」三个入口照常渲染，点击传
 * 空操作。
 */
import { useMemo, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { CircleAlert, FileX, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestCaseVersionSource,
  type UitestHarFile,
  type UitestRunListPage,
} from "../api/uitest.api";
import {
  CaseBackButton,
  CaseHeader,
} from "../components/case-detail/case-header";
import { ConfigTab } from "../components/case-detail/config-tab";
import { InfoBar } from "../components/case-detail/info-bar";
import { RunsTab } from "../components/case-detail/runs-tab";
import { StepsTab } from "../components/case-detail/steps-tab";
import { VersionsTab } from "../components/case-detail/versions-tab";
import { DuplicateCaseDialog } from "../components/case-table/duplicate-case-dialog";
import { PublishCarryDialog } from "../components/case-table/publish-carry-dialog";
import { EmptyState } from "../components/empty-state";
import { stepsSourceError } from "../components/editor/step-forms";
import { HOVER_CLASS } from "../components/runs-classes";
import { folderListQueryOptions } from "../hooks/use-folder-list";
import { invalidateAfterCaseWrite } from "../hooks/invalidate-after-case-write";
import { useCaseActions, type CaseActions } from "../hooks/use-case-actions";
import { useRunStartedFollow } from "../hooks/use-run-observe";
import { useTeamConnId } from "../hooks/use-team-conn-id";
import { configDraftFromJson } from "../lib/case-config";
import {
  CASE_DETAIL_TABS,
  CASES_PATH,
  caseDetailKey,
  caseHarKey,
  caseRunsKey,
  caseVersionsKey,
  parseCaseDetailQuery,
  toCasePath,
  type CaseDetailParams,
  type CaseDetailTab,
} from "../lib/case-detail-route";
import { isPublished } from "../lib/case-table";
import { countSteps } from "../lib/display";
import { hasPreviousEntry } from "../lib/history-entry";
import { RUNS_PATH, RUNS_PAGE_SIZE } from "../lib/run-list";

// —— 取数 ——

/** 本用例的运行记录（运行记录标签页与标签栏计数共用一个查询）：键
 *  caseRunsKey(caseId, page)——挂在 ["uitest","runs"] 之下，runStarted /
 *  runFinished 的全局失效盖得到（B3-15）；翻页期间拿上一页的数据顶着，不闪白 */
function useCaseRuns(
  row: UitestCaseRow,
  page: number,
): UseQueryResult<UitestRunListPage> {
  return useQuery({
    queryKey: caseRunsKey(row.id, page),
    queryFn: () =>
      UitestApi.runListAll({
        workspaceId: row.workspaceId,
        caseId: row.id,
        offset: (page - 1) * RUNS_PAGE_SIZE,
        limit: RUNS_PAGE_SIZE,
      }),
    placeholderData: (previous) => previous,
  });
}

// —— 页面内的状态 ——

/** 发起一次运行（普通或回放某个 HAR）；只跟本页发起的那一次——同旧页的 replayWantedRef 语义 */
function useRunCase(
  caseId: number,
  onStarted: (runId: number) => void,
): { starting: boolean; run: (harName?: string) => Promise<void> } {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  // 本页点过运行、这次运行还没开跑：run 调 runCase 前置位，runStarted 回调里读一次
  // 即清；runCase 落定时在 finally 复位——发起在落库前就被拒的话不会有 runStarted，
  // 别处之后发起的运行不能被当成本页发起的
  const wantedRef = useRef(false);
  const [starting, setStarting] = useState(false);

  /** 本用例的运行记录键前缀（caseRunsKey(caseId, 页码) 的前缀） */
  const invalidateRuns = () =>
    queryClient.invalidateQueries({
      queryKey: ["uitest", "runs", "case", caseId],
    });

  // runStarted（caseId 匹配当前用例）先失效运行记录键——此刻 run 行已落库 running，
  // 缓存里还是旧数据，不失效的话回到本页时「运行记录」里没有这次运行；定时回归、
  // 会话里的重放是后台运行，只做这一步。随后读并清标记：只有本页发起的那一次才跳到
  // 这次运行的结果页（压栈，来路带用例 id——运行已被清理时结果页靠它给「打开用例」）。
  // runFinished 不在这里订阅——终态刷新由全局失效负责（lib/query-invalidate-events）
  useRunStartedFollow(caseId, (runId) => {
    void invalidateRuns();
    if (!wantedRef.current) return;
    wantedRef.current = false;
    onStarted(runId);
  });

  async function run(harName?: string): Promise<void> {
    wantedRef.current = true;
    setStarting(true);
    try {
      // 详情页上的运行带实时画面（DR23：不传 observe:false）
      await UitestApi.runCase(caseId, harName === undefined ? {} : { harName });
      // 跑完：最近结果在用例行上，运行记录与列表侧的近 10 次一并刷新，回到本页是新的
      await Promise.all([
        invalidateRuns(),
        queryClient.invalidateQueries({ queryKey: caseDetailKey(caseId) }),
        invalidateAfterCaseWrite(queryClient),
      ]);
    } catch (e) {
      // 失败路径后端也已收口 error run 落库：运行记录一并刷新
      await invalidateRuns();
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      wantedRef.current = false;
      setStarting(false);
    }
  }

  return { starting, run };
}

/** 「返回」的去处（R-17 / B3-18；判据单份在 lib/history-entry——运行结果页共用）：
 *  站内有前一项就后退；直接落在详情页（首项、没有可退的）就去用例页 */
function useBack(): () => void {
  const navigate = useNavigate();
  const { key } = useLocation();
  return () => {
    if (hasPreviousEntry(key)) navigate(-1);
    else navigate(CASES_PATH);
  };
}

/** 编辑态与录制在 Task 13-B 接线：这一半「编辑」「录制」「编辑信息」三个入口与配置
 *  表单的改动都传空操作（查看态下配置控件禁用，不会被调） */
const notWired = (): void => {};

// —— 三态里的两态 ——

function CaseLoading(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="case-detail-loading"
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t("uitest:detail.loading")}
    </div>
  );
}

function CaseLoadError({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  return (
    <div
      data-testid="case-detail-error"
      className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">
        {t("uitest:detail.loadFailed", { message: mapIpcError(error) })}
      </p>
      <Button
        type="button"
        data-testid="case-detail-retry"
        variant="outline"
        className={HOVER_CLASS}
        onClick={onRetry}
      >
        {t("common:retry")}
      </Button>
    </div>
  );
}

/** 查无此用例（B3-24）：页内空态——标题行只剩「返回」，正文是说明与「返回用例」；
 *  不 toast、不跳转（地址不变，用户看到的是为什么停在原地） */
function CaseMissing({ onBack }: { onBack: () => void }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  return (
    <div
      data-testid="case-detail-missing"
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border/50 px-3 py-2">
        <CaseBackButton onClick={onBack} />
      </div>
      <EmptyState
        icon={<FileX className="h-12 w-12" aria-hidden="true" />}
        title={t("uitest:detail.notFound")}
        actions={
          <Button
            type="button"
            data-testid="case-back-to-cases"
            variant="outline"
            className={HOVER_CLASS}
            onClick={() => navigate(CASES_PATH)}
          >
            {t("uitest:detail.backToCases")}
          </Button>
        }
      />
    </div>
  );
}

// —— 标签栏 ——

/** 四个标签页各自的计数；null = 还取不到（不显示数字） */
type TabCounts = Record<CaseDetailTab, number | null>;

/** 标签栏（DR39）：四个标签页带计数，点哪个把 tab 写回地址；当前项高亮 */
function TabBar({
  tab,
  counts,
  onSelect,
}: {
  tab: CaseDetailTab;
  counts: TabCounts;
  onSelect: (tab: CaseDetailTab) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      role="tablist"
      aria-label={t("uitest:detail.tabs.label")}
      className="flex shrink-0 items-center gap-1 border-b border-border/50 px-3"
    >
      {CASE_DETAIL_TABS.map((key) => {
        const count = counts[key];
        const active = tab === key;
        const label = t(`uitest:detail.tabs.${key}`);
        // 标签与计数写在同一个文本节点里：可访问名才是「运行记录 12」（可访问名的
        // 计算会丢掉只含空白的文本节点、并裁掉每个文本节点两端的空白——拆成两个
        // 节点就成了「运行记录12」）
        const text = count === null ? label : `${label} ${count}`;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            data-testid={`case-tab-${key}`}
            aria-selected={active}
            className={cn(
              "flex items-center border-b-2 px-3 py-2 text-sm tabular-nums transition-colors",
              active
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-primary",
            )}
            onClick={() => onSelect(key)}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

// —— 就绪态 ——

/** 就绪态的页面：标题行 + 标签栏 + 信息条 + 当前标签页。以 row.id 为 key——换用例
 *  时标签页选择、叠加开关等页面内状态随之复位 */
function CasePage({
  row,
  starting,
  run,
  onBack,
  onDetailHeldChange,
}: {
  row: UitestCaseRow;
  starting: boolean;
  run: (harName?: string) => Promise<void>;
  onBack: () => void;
  /** 删除进行中让外层停掉详情查询（见 setDetailHeld） */
  onDetailHeldChange: (held: boolean) => void;
}): JSX.Element {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const query = parseCaseDetailQuery(searchParams);
  const published = isPublished(row);
  const teamConnId = useTeamConnId();
  const actions = useCaseActions({ row, teamConnId });
  const [duplicateOpen, setDuplicateOpen] = useState(false);

  // 版本列表：标签栏计数与信息条的「x 由 … 修改」取它（最新在前）；版本历史标签页
  // 里是同一个键，共用一次取数
  const versions = useQuery({
    queryKey: caseVersionsKey(row.id),
    queryFn: () => UitestApi.caseVersions(row.id),
  });
  // 运行统计：键与 hooks/use-case-table 同一字面量，与用例页共用缓存
  const stats = useQuery({
    queryKey: ["uitest", "runStats", row.workspaceId],
    queryFn: () => UitestApi.caseRunStats(row.workspaceId),
  });
  // 信息条的两个名字：目录名（目录列表还没取到或读取失败时 null——信息条显示「—」）、
  // 凭据名（与编辑表单的凭据下拉同一个查询，13-B 接上）
  const folders = useQuery(folderListQueryOptions(row.workspaceId));
  const credentials = useQuery({
    queryKey: ["uitest", "credentials"],
    queryFn: () => UitestApi.credentialList(),
  });
  const runs = useCaseRuns(row, query.page);
  // 配置：查看态是库内值的草稿形态（ConfigTab 只读）；开了 HAR 录制才取已录文件
  const config = useMemo(
    () => configDraftFromJson(row.configJson),
    [row.configJson],
  );
  const har = useQuery({
    queryKey: caseHarKey(row.id),
    queryFn: () => UitestApi.harList(row.id),
    enabled: config.harReplay,
  });
  const harFiles: UitestHarFile[] | null = config.harReplay
    ? (har.data ?? [])
    : null;

  // 私有行且步骤解析得了才可编辑（录制 / 编辑 / 编辑信息）；步骤解析不了的判定
  // 单份在 components/editor/step-forms 的 stepsSourceError（stepsJson 不是字符串的
  // 异常行同按解析失败处理）。回滚不绑在这上面（评审修复轮 1 M7）：查看态私有行都
  // 给——步骤解析不了的行不能编辑、导出 spec 也失败，回到能解析的旧版只剩这条路
  const stepsError = useMemo(
    () => stepsSourceError(row.stepsJson),
    [row.stepsJson],
  );
  const canEdit = !published && stepsError === null;
  // 13-B 接编辑态时加 `&& !editing`
  const canRollback = !published;

  const folderName =
    row.folderId === null
      ? null
      : (folders.data?.find((folder) => folder.id === row.folderId)?.name ??
        null);
  const credentialName =
    row.credentialId === null
      ? null
      : (credentials.data?.find((item) => item.id === row.credentialId)?.name ??
        null);
  const running = stats.data?.runningCaseIds.includes(row.id) ?? false;
  const flaky =
    stats.data?.stats.find((stat) => stat.caseId === row.id)?.flaky === true;
  const source: UitestCaseVersionSource | null =
    versions.data?.[0]?.source ?? null;

  /** 切标签页 / 翻页写回地址（replace，不堆历史）：以当前地址上的参数为底——查看态
   *  不消费 step、也不清掉它（B3-22），edit 留给 13-B */
  function writeQuery(patch: Partial<CaseDetailParams>): void {
    navigate(
      toCasePath(row.id, {
        tab: query.tab,
        edit: query.edit || undefined,
        step: query.step ?? undefined,
        page: query.page,
        ...patch,
      }),
      { replace: true },
    );
  }

  /** 进某次运行的结果页：压栈，来路 state 带用例 id（运行页的返回判据读它） */
  const openRun = (runId: number) =>
    navigate(`${RUNS_PATH}/${runId}`, { state: { caseId: row.id } });

  // 标题行拿到的动作：删除成功后离开详情页去用例页（requestDelete 回 true = 已删）
  const headerActions: CaseActions = {
    ...actions,
    requestDelete: async (opts) => {
      // 删除进行中停掉详情查询：删除成功后的 ["uitest","cases"] 前缀失效（B3-5 起
      // 盖到详情键）不会把还挂着的本页重拉成「查无此用例」的空态——旧页同一道考虑
      onDetailHeldChange(true);
      const deleted = await actions.requestDelete(opts);
      if (deleted) navigate(CASES_PATH);
      else onDetailHeldChange(false);
      return deleted;
    },
  };

  const counts: TabCounts = {
    steps: countSteps(row.stepsJson),
    runs: runs.data?.total ?? null,
    config: null,
    versions: versions.data?.length ?? null,
  };

  return (
    <>
      <CaseHeader
        row={row}
        running={running}
        flaky={flaky}
        editing={false}
        canEdit={canEdit}
        harFiles={harFiles}
        starting={starting}
        onBack={onBack}
        onRun={() => void run()}
        onReplayHar={(name) => void run(name)}
        onRecord={notWired}
        onEdit={notWired}
        onDuplicate={() => setDuplicateOpen(true)}
        actions={headerActions}
      />
      <TabBar
        tab={query.tab}
        counts={counts}
        onSelect={(tab) => writeQuery({ tab })}
      />
      <div className="shrink-0 border-b border-border/50 px-3 py-2">
        <InfoBar
          row={row}
          folderName={folderName}
          credentialName={credentialName}
          source={source}
          canEdit={canEdit}
          onEdit={notWired}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        {query.tab === "steps" && <StepsTab row={row} />}
        {query.tab === "runs" && (
          <RunsTab
            query={runs}
            pageNo={query.page}
            onRetry={() => void runs.refetch()}
            onPageChange={(page) => writeQuery({ page })}
            onOpenRun={openRun}
          />
        )}
        {query.tab === "config" && (
          <ConfigTab
            value={config}
            readOnly
            onChange={notWired}
            harFiles={harFiles}
            // 「回放并运行」查看态随标题行「运行 ▾」：两种行都给（DR46 回放是运行，
            // 团队只读行照常——评审修复轮 1 M1）；13-B 的编辑态不传
            onReplayHar={(name) => void run(name)}
          />
        )}
        {query.tab === "versions" && (
          <VersionsTab
            caseId={row.id}
            currentVersion={row.version}
            canRollback={canRollback}
            expectedUpdatedAt={row.updatedAt}
            // 回滚成功先把缓存里的行换成返回的行——只靠重取的话右栏会先短暂停在
            // 回滚前的那一版（失效在 VersionsTab 里已照常做过）
            onRolledBack={(updated) =>
              queryClient.setQueryData(caseDetailKey(row.id), updated)
            }
          />
        )}
      </div>
      {actions.confirmDialog}
      {/* 登录态用例发布携带对话框：团队只读行没有发布入口，对话框也不挂 */}
      {published ? null : (
        <PublishCarryDialog
          row={row}
          open={actions.carryOpen}
          onOpenChange={actions.setCarryOpen}
          onPublish={(opts) => void actions.doPublish(opts)}
        />
      )}
      {/* 复制用例对话框：源就是本用例，源下拉不给别的候选（cases=[]） */}
      <DuplicateCaseDialog
        open={duplicateOpen}
        onOpenChange={setDuplicateOpen}
        source={row}
        cases={[]}
        workspaceId={row.workspaceId}
      />
    </>
  );
}

export default function CaseDetailView(): JSX.Element {
  const { id } = useParams<{ id: string }>();
  const caseId = Number(id);
  const navigate = useNavigate();
  const { starting, run } = useRunCase(caseId, (runId) =>
    navigate(`${RUNS_PATH}/${runId}`, { state: { caseId } }),
  );
  // 删除进行中停掉详情查询（停用中的查询不算活动，前缀失效不重拉它）；取消或失败
  // 后恢复——恢复时数据已过期会重取一次
  const [detailHeld, setDetailHeld] = useState(false);
  const caseQuery = useQuery({
    queryKey: caseDetailKey(caseId),
    queryFn: () => UitestApi.caseGet(caseId),
    enabled: !detailHeld,
  });
  const back = useBack();
  const row = caseQuery.data;
  if (row === undefined) {
    if (caseQuery.isError) {
      return (
        <CaseLoadError
          error={caseQuery.error}
          onRetry={() => void caseQuery.refetch()}
        />
      );
    }
    return <CaseLoading />;
  }
  if (row === null) return <CaseMissing onBack={back} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CasePage
        key={row.id}
        row={row}
        starting={starting}
        run={run}
        onBack={back}
        onDetailHeldChange={setDetailHeld}
      />
    </div>
  );
}
