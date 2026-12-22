// src-react/domains/ai/uitest/views/RunView.tsx
/**
 * 运行结果页（DR 批2 Task 7；路由 /module/ai/uitest/runs/:runId，在模块壳下——
 * 顶栏「运行」标签 Task 8 加；规格 DR2、DR5、DR23、DR29、DR32、DR33、DR34，
 * 裁定 R-9、R-10、R-16 至 R-19、R-21）：标题行（components/run-viewer/
 * run-header）+ 两栏——左 320px 步骤清单（StepListPane），右自适应：实时画面
 * （LiveFrame）、错误摘要卡（ErrorSummaryCard）、运行查看器（RunViewer）。
 * - 取数：runId 取自路由参数（纯数字才合法，否则按「不存在」处理、不发
 *   runGet）；运行 ["uitest","run",runId]（runGet）、用例
 *   ["uitest","cases","detail",caseId]（caseGet——键是 lib/case-detail-route 的
 *   caseDetailKey，DR 批3 Task 7 / B3-5：挂在用例列表前缀之下，与详情页共用
 *   一份缓存；拿到运行之后才查，RunPage 只在就绪态挂）、trace
 *   ["uitest","trace",runId]（readTrace，retry: false，运行结束后才启用——
 *   运行中拉到的只会是 {trace:null}：省一次读、不闪「没有诊断数据」；旧详情页
 *   的同一道门）；帧 useRunFrames(runId ?? 0)（运行 id 从 1 起，0 不会有帧命中）。
 * - 四态：读取中 / 读取出错（重试）/ 不存在（runGet 回 null 或路由参数不合法
 *   ——空态给「打开用例」（来路 location.state.caseId 是数字才有）与「返回运行
 *   记录」）/ 就绪。失效重拉失败时手里还有数据就照旧显示，不退回出错态。
 *   用例读取失败不挡页面：toast 一次原因，标题行不出用例名、不说「已删除」。
 * - 跟随新运行（Review Focus 4）：useRunStartedFollow——同一用例又开跑了一次
 *   就 replace 切到新运行（来路 state 带用例 id），依次跟随、停在最后一条；
 *   订阅挂在页面层（本组件，排在所有早返回之前）而不在 RunPage 里——跟到新
 *   运行、新运行的 runGet 未落定的那段读取态里订阅不断，数据集 / 重试相邻
 *   两条 runStarted 只隔几毫秒也不会漏。新运行若已异常收口，页面按它的状态
 *   走、实时区不挂；旧运行的帧由 useRunFrames 按 runId 过滤、不再采纳。页面
 *   不订阅 runFinished——全局失效（lib/query-invalidate-events）会刷新运行键
 *   （R-25）；运行中的逐步结果同理——主进程每出一条步骤结果广播
 *   uitest:stepFinished，全局失效按 150ms 窗口失效 ["uitest","run",runId]
 *   （DR 批3 Task 14；DR30 / DR33，裁定 B3-1），页面不自己订阅。
 * - 选中与筛选（R-10）：?step=N 是 URL 上的选中步；没给、或被筛选藏掉了，
 *   默认第一条失败或异常的步，再没有就第一步；点某一步把 step 写进 URL
 *   （replace，保留来路的 state）。筛选是页面内状态，换运行复位（RunPage 以
 *   run.id 为 key）。运行中步骤结果行陆续到位：左栏已出结果的步与进度条随
 *   重取更新，一条都还没有时空态说「运行中」（StepListPane 的 running）。
 *   没点过某一步（没有 ?step=N）时默认选中会跟着「第一条失败的步」走——它
 *   出现的那一刻右栏切过去；点过的步不动。
 * - 截图标签的空态（DR31 / DR73；DR 批3 Task 14）：用例是否打开了「每步截图」
 *   从用例查询算（stepScreenshotsEnabled(caseRow.configJson)）传给查看器——
 *   三态：用例查询手里有行（落定，或重取失败但缓存里有行——终审修复波 V-08）、
 *   用例在才是 true / false（配置里开了就是开着——团队只读行的 configJson 随用例
 *   同步、可以带着 stepScreenshots: true，运行中要说对「结束后可看」；复审补修
 *   S-3）；没取到行（读取中、首次读取失败）或用例已不存在（同 RunHeader 的
 *   caseMissing 判据）传 undefined（不知道）——号召性的「劝开」不先出再撤。
 *   劝开另有一道闸 canSuggestConfig（V-08 / S-3）：团队只读行（已发布 / 已拉取）
 *   改不了配置，劝开与「打开配置」都没有意义——只收这一句，开关三态不动。用例
 *   已不存在另经 caseMissing 传给查看器：截图空态里不出「打开用例」（死链，V-07）。
 * - 「重新运行」（DR23、R-19）：runCase 不等结果——invoke 挂到整次运行结束
 *   才返回，开跑后 runStarted 已把页面切到新运行；发起失败 toast、不切页；
 *   「正在发起」在 finally 里组件仍挂载才清。
 * - 「让 AI 修复」照旧详情页 handleHeal：buildHealPrompt 写 sessionStorage，
 *   跳 /module/ai/new（标题行与错误摘要卡两处入口同一个动作）。
 */
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { CircleAlert, FileX, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import type { UitestTrace } from "@tianshu/core/uitest/runner";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestRunDetail,
  type UitestRunRow,
  type UitestRunStatus,
  type UitestStepRow,
} from "../api/uitest.api";
import { EmptyState } from "../components/empty-state";
import type { TraceLoadState } from "../components/TraceStepSection";
import { HOVER_CLASS } from "../components/runs-classes";
import { ErrorSummaryCard } from "../components/run-viewer/error-summary-card";
import { LiveFrame } from "../components/run-viewer/live-frame";
import { RunHeader } from "../components/run-viewer/run-header";
import { RunViewer } from "../components/run-viewer/run-viewer";
import {
  StepListPane,
  type StepCounts,
} from "../components/run-viewer/step-list-pane";
import { useRunFrames, useRunStartedFollow } from "../hooks/use-run-observe";
import { stepScreenshotsEnabled } from "../lib/case-config";
import { caseDetailKey } from "../lib/case-detail-route";
import { isPublished } from "../lib/case-table";
import { parseStepsOrEmpty } from "../lib/display";
import { buildHealPrompt, HEAL_PROMPT_STORAGE_KEY } from "../lib/heal-prompt";
import { hasPreviousEntry } from "../lib/history-entry";
import { RUNS_PATH } from "../lib/run-list";
import {
  defaultStepIndex,
  effectiveStepSelection,
  filterStepGroups,
  firstFailedStep,
  groupRunSteps,
  parseStepParam,
  stepCounts,
  stepProgress,
  type StepFilter,
  type StepGroup,
} from "../lib/run-viewer";

// —— 取数 ——

/** 这次运行的详情（runGet）；路由参数不合法时查询不启用（enabled——queryFn
 *  里的 null 分支走不到） */
function useRunDetail(runId: number | null) {
  return useQuery({
    queryKey: ["uitest", "run", runId],
    queryFn: async () => (runId === null ? null : UitestApi.runGet(runId)),
    enabled: runId !== null,
  });
}

/** 运行终态 trace（EN13；retry: false）。运行中不拉——runStarted 先于浏览器
 *  启动推送，这时拉到的只会是 {trace:null}：省一次读、不闪一句「没有诊断
 *  数据」（runFinished 的全局失效 ["uitest"] 会刷新这个键，缓存陈旧不是
 *  理由；旧详情页的同一道门）。禁用期间 isPending 为真，查看器据此只留
 *  「截图」 */
function useRunTrace(
  runId: number,
  runStatus: UitestRunStatus,
): { trace: UitestTrace | null; state: TraceLoadState } {
  const traceQuery = useQuery({
    queryKey: ["uitest", "trace", runId],
    queryFn: () => UitestApi.readTrace(runId),
    retry: false,
    enabled: runStatus !== "running",
  });
  const trace = traceQuery.data?.trace ?? null;
  const state: TraceLoadState = traceQuery.isError
    ? "error"
    : traceQuery.isPending
      ? "pending"
      : trace === null
        ? "absent"
        : "ready";
  return { trace, state };
}

/** 用例读取失败不挡页面（运行是主体）：提示一次原因。依赖取「是否失败 +
 *  错误对象」——同一错误重拉再失败各提示一次 */
function useCaseLoadFailureNotice(isError: boolean, error: Error | null): void {
  const { t } = useTranslation(["uitest"]);
  useEffect(() => {
    if (isError) {
      toast.error(t("uitest:list.loadFailed", { message: mapIpcError(error) }));
    }
  }, [isError, error, t]);
}

// —— 页面内的状态 ——

interface StepSelection {
  /** 这次运行的全部组（父行） */
  groups: StepGroup[];
  /** 筛选后可见的组（清单画的是它） */
  visible: StepGroup[];
  /** 实际选中的步（顶层序号）；可见集合为空时为 null */
  selected: number | null;
  /** 选中的那一组；没有为 null（右栏不出查看器） */
  selectedGroup: StepGroup | null;
  counts: StepCounts;
  progress: number;
  filter: StepFilter;
  setFilter: (filter: StepFilter) => void;
  select: (index: number) => void;
}

/** 步骤归组、筛选与选中（R-10）：?step=N 是选中的步；没给、或被筛选藏掉了
 *  → 第一条失败或异常的步，再没有就第一步；点某一步把 step 写进 URL（replace，
 *  带上来路的 state——react-router 以调用方给的 state 为准，不带会把来路的
 *  caseId 清掉，之后「这次运行不存在」的空态就出不了「打开用例」） */
function useStepSelection(
  steps: UitestStepRow[],
  snapshotJson: string,
  totalSteps: number,
): StepSelection {
  const [searchParams, setSearchParams] = useSearchParams();
  const { state } = useLocation();
  const [filter, setFilter] = useState<StepFilter>("all");
  const groups = useMemo(
    () => groupRunSteps(steps, parseStepsOrEmpty(snapshotJson)),
    [steps, snapshotJson],
  );
  const visible = useMemo(
    () => filterStepGroups(groups, filter),
    [groups, filter],
  );
  const selected = effectiveStepSelection(
    visible,
    parseStepParam(searchParams.get("step")) ?? defaultStepIndex(groups),
  );
  const select = (index: number) =>
    setSearchParams(
      (prev) => {
        prev.set("step", String(index));
        return prev;
      },
      { replace: true, state },
    );
  return {
    groups,
    visible,
    selected,
    selectedGroup: visible.find((group) => group.index === selected) ?? null,
    counts: stepCounts(groups),
    progress: stepProgress(groups, totalSteps),
    filter,
    setFilter,
    select,
  };
}

/** 组件仍挂载的标记（异步收尾里判）——lib/hooks 的 useMounted 是渲染期的
 *  布尔值，异步函数的闭包里读到的是卸载前那一拍，判不出卸载 */
function useMountedFlag() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

/** 「重新运行」（DR23、R-19）：runCase 不等结果——发起后由跟随逻辑切页。
 *  发起失败 toast、不切页；「正在发起」在 finally 里组件仍挂载才清（切到新
 *  运行后本页已卸载） */
function useRerun(caseId: number): {
  starting: boolean;
  run: () => Promise<void>;
} {
  const { t } = useTranslation(["uitest"]);
  const mounted = useMountedFlag();
  const [starting, setStarting] = useState(false);

  async function run(): Promise<void> {
    setStarting(true);
    try {
      await UitestApi.runCase(caseId);
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      if (mounted.current) setStarting(false);
    }
  }

  return { starting, run };
}

/** 「让 AI 修复」（照旧详情页 handleHeal）：prompt 写 sessionStorage 后跳新建
 *  任务页（预填不自动发送）；用例不在无从修——调用方不出入口，这里再守一道 */
function useHeal(
  run: UitestRunRow,
  steps: UitestStepRow[],
  caseRow: UitestCaseRow | null,
): () => void {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  return () => {
    if (caseRow === null) return;
    const prompt = buildHealPrompt(t, { caseRow, run, steps });
    sessionStorage.setItem(HEAL_PROMPT_STORAGE_KEY, prompt);
    navigate("/module/ai/new");
  };
}

/** 「返回」按钮的去处（R-17；判据单份在 lib/history-entry——用例详情页共用，
 *  DR 批3 Task 7 / B3-18）：站内有前一项就后退；直接落在运行页（首项、没有
 *  可退的）就去运行记录页 */
function useBack(): () => void {
  const navigate = useNavigate();
  const { key } = useLocation();
  return () => {
    if (hasPreviousEntry(key)) navigate(-1);
    else navigate(RUNS_PATH);
  };
}

/** 跟随同一用例的新运行（Review Focus 4）：runStarted 的 caseId 匹配就
 *  replace 切到新运行的结果页；来路 state 带用例 id——新运行不存在时「打开
 *  用例」靠它。挂在 RunView（对 runId 始终挂载的页面层，排在所有早返回
 *  之前），不挂在以 run.id 为 key 的 RunPage 里：跟到新运行的那一拍到新
 *  RunPage 挂载之间（新运行的 runGet 未落定、页面在读取态）订阅不断——数据
 *  集 / 重试的相邻两条 runStarted 只隔几毫秒，挂在 RunPage 里会漏掉后一条、
 *  页面停在中间某条（裁定：依次跟随、停在最后一条）。caseId 为 null（数据
 *  未到、来路也没带用例 id）时不订阅 */
function useFollowNewRun(caseId: number | null): void {
  const navigate = useNavigate();
  useRunStartedFollow(caseId, (id) =>
    navigate(`/module/ai/uitest/runs/${id}`, {
      replace: true,
      state: { caseId },
    }),
  );
}

/** 来路带来的用例 id（location.state.caseId）：是数字才有 */
function caseIdFromState(state: unknown): number | null {
  if (typeof state !== "object" || state === null) return null;
  const caseId = (state as { caseId?: unknown }).caseId;
  return typeof caseId === "number" ? caseId : null;
}

// —— 四态里的三态 ——

function RunLoading(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="run-view-loading"
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2
        className="h-4 w-4 animate-spin text-primary"
        aria-hidden="true"
      />
      {t("uitest:runView.loading")}
    </div>
  );
}

function RunLoadError({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  return (
    <div
      data-testid="run-view-error"
      className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <CircleAlert
        className="h-10 w-10 text-destructive/60"
        aria-hidden="true"
      />
      <p className="text-sm text-destructive">
        {t("uitest:runView.loadFailed")}
      </p>
      {error !== null && (
        <p className="text-xs text-muted-foreground">{mapIpcError(error)}</p>
      )}
      <Button
        data-testid="run-view-retry"
        variant="outline"
        className={HOVER_CLASS}
        onClick={onRetry}
      >
        {t("common:retry")}
      </Button>
    </div>
  );
}

/** 运行不存在（runGet 回 null，或路由参数不合法）：知道是哪个用例时能回用例
 *  （R-18），恒给「返回运行记录」 */
function RunMissing({ caseId }: { caseId: number | null }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="run-view-missing"
      className="flex min-h-0 flex-1 flex-col"
    >
      <EmptyState
        icon={<FileX className="h-12 w-12" aria-hidden="true" />}
        title={t("uitest:runView.missing")}
        actions={
          <>
            {caseId !== null && (
              <Button asChild>
                <Link
                  data-testid="run-view-open-case-missing"
                  to={`/module/ai/uitest/case/${caseId}`}
                >
                  {t("uitest:runView.openCase")}
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" className={HOVER_CLASS}>
              <Link data-testid="run-view-back-to-runs" to={RUNS_PATH}>
                {t("uitest:runView.backToRuns")}
              </Link>
            </Button>
          </>
        }
      />
    </div>
  );
}

// —— 就绪态 ——

/** 左栏：步骤清单。放在高度有界的格子里——清单本体的滚动才不会带着头部走。
 *  running 交给清单：运行中结果行陆续到位，清单可能还空着——空态按它说话 */
function RunStepPane({
  selection,
  running,
}: {
  selection: StepSelection;
  running: boolean;
}): JSX.Element {
  return (
    <aside className="flex min-h-0 w-[320px] shrink-0 flex-col">
      <StepListPane
        groups={selection.visible}
        counts={selection.counts}
        progress={selection.progress}
        running={running}
        filter={selection.filter}
        onFilterChange={selection.setFilter}
        selected={selection.selected}
        onSelect={selection.select}
      />
    </aside>
  );
}

/** 右栏：实时画面、错误摘要卡、运行查看器（没有可看的组时不出查看器——
 *  清单那边已经说明了为什么是空的）。查看器以 run.id 为 key：换运行时标签
 *  选择与看图模式随之复位 */
function RunDetailPane({
  run,
  steps,
  groups,
  group,
  frame,
  trace,
  traceState,
  caseId,
  stepScreenshotsOn,
  caseMissing,
  canSuggestConfig,
  onHeal,
}: {
  run: UitestRunRow;
  steps: UitestStepRow[];
  groups: StepGroup[];
  group: StepGroup | null;
  frame: string | null;
  trace: UitestTrace | null;
  traceState: TraceLoadState;
  caseId: number | null;
  /** 用例是否打开了「每步截图」（DR73）——三态：true 开 / false 知道没开 /
   *  undefined 不知道（用例没取到）。截图标签空态只有 false 才劝开 */
  stepScreenshotsOn: boolean | undefined;
  /** 用例已不存在（标题行同一判据）：截图空态里不出链接（终审修复波 V-07） */
  caseMissing: boolean;
  /** 劝不劝开（私有行才劝；团队只读行改不了配置——V-08 / 复审补修 S-3） */
  canSuggestConfig: boolean;
  onHeal: () => void;
}): JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <LiveFrame frame={frame} live={run.status === "running"} />
      <ErrorSummaryCard
        run={run}
        firstFailed={firstFailedStep(groups)}
        caseId={caseId}
        onHeal={onHeal}
      />
      {group !== null && (
        <div className="flex min-h-0 flex-1 flex-col">
          <RunViewer
            key={run.id}
            runId={run.id}
            caseId={run.caseId}
            runStatus={run.status}
            steps={steps}
            group={group}
            trace={trace}
            traceState={traceState}
            stepScreenshotsOn={stepScreenshotsOn}
            caseMissing={caseMissing}
            canSuggestConfig={canSuggestConfig}
          />
        </div>
      )}
    </div>
  );
}

/** 就绪态的页面：标题行 + 两栏。拿运行之后才查用例（caseGet）；用例名、
 *  修复与「打开用例」的入口都以它为准 */
function RunPage({
  detail,
  frame,
}: {
  detail: UitestRunDetail;
  frame: string | null;
}): JSX.Element {
  const { run, steps } = detail;
  // 键与用例详情页同一份（caseDetailKey）：同一用例两页共用缓存，列表侧的
  // ["uitest","cases"] 前缀失效也盖得到这里
  const caseQuery = useQuery({
    queryKey: caseDetailKey(run.caseId),
    queryFn: () => UitestApi.caseGet(run.caseId),
  });
  useCaseLoadFailureNotice(caseQuery.isError, caseQuery.error);
  const trace = useRunTrace(run.id, run.status);
  const selection = useStepSelection(
    steps,
    run.stepsSnapshotJson,
    run.totalSteps,
  );
  const rerun = useRerun(run.caseId);
  const caseRow = caseQuery.data ?? null;
  // 用例查到 null = 已删除（标题行与下面的开关三态共用这一条判据）
  const caseMissing = caseQuery.isSuccess && caseQuery.data === null;
  // 「每步截图」开着没（DR73）——三态：手里有用例行（落定，或重取失败但缓存里
  // 还有——不先劝再撤，终审修复波 V-08）、用例在才算 true / false；其余 →
  // undefined（不知道——截图空态不劝开，号召性的提示不先出再撤）。团队只读行
  // 的配置里可以带着开着（随用例同步来的），照配置算（复审补修 S-3）。本页每来
  // 一帧都重渲染（frame 透传）——配置只在变了时解析一次
  const stepScreenshotsOn = useMemo(
    () =>
      caseQuery.data !== undefined && !caseMissing && caseRow !== null
        ? stepScreenshotsEnabled(caseRow.configJson)
        : undefined,
    [caseQuery.data, caseMissing, caseRow],
  );
  // 劝开只对私有行（团队只读行改不了配置，V-08）
  const canSuggestConfig = caseRow !== null && !isPublished(caseRow);
  const heal = useHeal(run, steps, caseRow);
  const back = useBack();
  return (
    <>
      <RunHeader
        run={run}
        caseName={caseRow?.name ?? null}
        caseId={caseRow?.id ?? null}
        caseMissing={caseMissing}
        onBack={back}
        onRerun={() => void rerun.run()}
        rerunning={rerun.starting}
        onHeal={heal}
      />
      <div className="flex min-h-0 flex-1 gap-3 p-3">
        <RunStepPane selection={selection} running={run.status === "running"} />
        <RunDetailPane
          run={run}
          steps={steps}
          groups={selection.groups}
          group={selection.selectedGroup}
          frame={frame}
          trace={trace.trace}
          traceState={trace.state}
          caseId={caseRow?.id ?? null}
          stepScreenshotsOn={stepScreenshotsOn}
          caseMissing={caseMissing}
          canSuggestConfig={canSuggestConfig}
          onHeal={heal}
        />
      </div>
    </>
  );
}

export default function RunView(): JSX.Element {
  const { runId: runIdParam } = useParams<{ runId: string }>();
  // 路由参数纯数字才合法（规则单份在 parseStepParam）；其余按「不存在」处理
  const runId = parseStepParam(runIdParam);
  const frame = useRunFrames(runId ?? 0);
  const runQuery = useRunDetail(runId);
  const { state } = useLocation();
  // 跟随订阅挂在页面层、排在所有早返回之前：跟到新运行的读取态期间
  // （runQuery.data 未到）用来路 state 里的用例 id 顶着，订阅不断
  useFollowNewRun(runQuery.data?.run.caseId ?? caseIdFromState(state));
  if (runId === null) return <RunMissing caseId={caseIdFromState(state)} />;
  const detail = runQuery.data;
  if (detail === undefined) {
    if (runQuery.isError) {
      return (
        <RunLoadError
          error={runQuery.error}
          onRetry={() => void runQuery.refetch()}
        />
      );
    }
    return <RunLoading />;
  }
  if (detail === null) return <RunMissing caseId={caseIdFromState(state)} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RunPage key={detail.run.id} detail={detail} frame={frame} />
    </div>
  );
}
