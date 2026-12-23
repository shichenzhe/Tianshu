// src-react/domains/ai/uitest/views/OverviewView.tsx
/**
 * 概览页（DR 批4 Task 7；路由 /module/ai/uitest——模块根，在壳下，登记在 Task 8；规格
 * DR3、DR23、DR48–DR52、DR78，裁定 B4-9、B4-11、B4-12、B4-17、B4-19 至 B4-21）。
 * 自上而下：时间范围一行（左 cardsNote、右 OverviewRange）、四张指标卡、两张图、
 * 「需要关注」、「最近运行」。页面只做装配——数字与文案键来自 lib/overview-view
 * （overviewCards / attentionPill / attentionNote），小件来自 components/overview。
 * - 四态（hooks/use-overview）：读取中 / 出错且没有数据（重试）/ 用例空态 / 就绪。
 *   切时间范围不回到读取态——换键期间上一份数据顶着（占位），数字到齐原地更新；
 *   分流不看占位数据：一个工作空间都没有时即便概览查询手里还有上一份，也落空态。
 *   用例空态（DR3、B4-21）：一个工作空间都没有，或当前工作空间一个用例都没有
 *   （health.caseCount === 0）→ 渲染用例页的引导空态 NoCasesState，不出仪表盘；
 *   「新建用例」自己挂 CreateCaseDialog（defaultFolderId=null——新建后对话框照旧跳
 *   详情页的编辑态），没有工作空间时禁用；「刷新」重取工作空间与概览。有用例但
 *   一次都没跑过 → 照常出仪表盘（通过率「—」、两张图各一句空话、「需要关注」里是
 *   没有运行记录的用例——reason `neverRun`，此时它们确实都还没跑过）——「新用户
 *   第一眼不该是一屏 0」说的是连用例都没有。
 * - 「需要关注」行上的两个动作（useAttentionActions）：「运行」经 hooks/use-run-launcher
 *   ——留在原页、不带实时画面（B4-12），跑完只给结局提示；「让 AI 修复」（B4-19）点击
 *   时才取数：runGet(lastRunId) 与 caseGet(caseId) 并行，拿到后组 prompt、写
 *   sessionStorage、跳 /module/ai/new（hooks/use-heal 的 useHealLaunch）；任一取不到 →
 *   toast「拿不到这次运行的详情，请到运行结果页里再试」，留在原页；取数失败提示原因。
 * - 「最近运行」（components/overview/recent-runs-card，B4-9）自己取 runListAll 十条，
 *   键在 ["uitest","runs"] 前缀下；概览本身的键挂在 ["uitest","cases"] 前缀下。
 * - 页面根与运行结果页同款（flex 列、整页滚动）；四张卡 2 列、xl 起 4 列；两张图
 *   xl 起 3 : 2。
 */
import { useMemo, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi } from "../api/uitest.api";
import type {
  OverviewAttentionItem,
  UitestOverview,
} from "../api/uitest-overview.api";
import { CreateCaseDialog } from "../components/case-table/create-case-dialog";
import { NoCasesState } from "../components/no-cases-state";
import { AttentionList } from "../components/overview/attention-list";
import { DailyChart } from "../components/overview/daily-chart";
import { MetricCard } from "../components/overview/metric-card";
import {
  OverviewLoadError,
  OverviewLoading,
} from "../components/overview/overview-states";
import { OverviewRange } from "../components/overview/overview-range";
import { ReasonChart } from "../components/overview/reason-chart";
import { RecentRunsCard } from "../components/overview/recent-runs-card";
import { SectionCard } from "../components/overview/section-card";
import { useHealLaunch } from "../hooks/use-heal";
import { useBackgroundFailureNotice } from "../hooks/use-background-failure-notice";
import { useOverviewPage, type OverviewPageState } from "../hooks/use-overview";
import { useRunLauncher, type RunLauncher } from "../hooks/use-run-launcher";
import { overviewCards, type CardValue } from "../lib/overview-view";

export default function OverviewView(): JSX.Element {
  const state = useOverviewPage();
  // 有数据之后的重取失败（空态「刷新」、失效后的重取）：提示一次原因，页面照旧
  // ——与用例页 / 运行记录页共用 hooks/use-background-failure-notice
  useBackgroundFailureNotice(
    state.backgroundError,
    "uitest:overview.refetchFailed",
  );
  if (state.loading) return <OverviewLoading />;
  if (state.error !== null) {
    return (
      <OverviewLoadError
        error={state.error}
        onRetry={() => void state.refetch()}
      />
    );
  }
  const data = state.data;
  const workspaceId = state.workspaceId;
  // 一个用例都没有（DR3、B4-21）：一个工作空间都没有（此时没有数据），或当前工作
  // 空间的用例总数为 0 → 用例页的引导空态，不出仪表盘
  if (
    data === undefined ||
    workspaceId === undefined ||
    data.health.caseCount === 0
  ) {
    return <OverviewEmpty state={state} />;
  }
  return <OverviewPane state={state} data={data} workspaceId={workspaceId} />;
}

/** 用例空态（DR3、B4-21）：用例页的引导空态 + 概览自己挂的新建对话框（概览没有
 *  目录树的当前目录，defaultFolderId 恒 null） */
function OverviewEmpty({ state }: { state: OverviewPageState }): JSX.Element {
  const [createOpen, setCreateOpen] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <NoCasesState
        canCreate={!state.noWorkspace}
        fetching={state.fetching}
        onRefresh={() => void state.refetch()}
        onCreate={() => setCreateOpen(true)}
      />
      {/* 对话框只在有工作空间时开得了（没有工作空间时「新建用例」禁用） */}
      <CreateCaseDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        workspaceId={state.workspaceId ?? 0}
        defaultFolderId={null}
      />
    </div>
  );
}

// —— 「需要关注」行上的动作 ——

/** 行上的两个动作：发起运行（launcher）与「让 AI 修复」（点击时才取数） */
interface AttentionActions {
  launcher: RunLauncher;
  /** 正在为哪个用例取修复所需的数据（null = 没有） */
  healingCaseId: number | null;
  heal: (item: OverviewAttentionItem) => Promise<void>;
}

function useAttentionActions(): AttentionActions {
  const { t } = useTranslation(["uitest"]);
  const launchHeal = useHealLaunch();
  const launcher = useRunLauncher();
  const [healingCaseId, setHealingCaseId] = useState<number | null>(null);
  const heal = async (item: OverviewAttentionItem): Promise<void> => {
    // 按钮在取数期间 aria-disabled 且入口已守一道；这里再守一道（另一行的
    // 「修复」也不叠着取）
    if (item.lastRunId === null || healingCaseId !== null) return;
    setHealingCaseId(item.caseId);
    try {
      const [detail, caseRow] = await Promise.all([
        UitestApi.runGet(item.lastRunId),
        UitestApi.caseGet(item.caseId),
      ]);
      // 运行已被清理、或用例已不存在：没有可修的上下文，提示并留在原页
      if (detail === null || caseRow === null) {
        toast.error(t("uitest:overview.healUnavailable"));
        return;
      }
      launchHeal({ caseRow, run: detail.run, steps: detail.steps });
    } catch (cause) {
      toast.error(
        t("uitest:list.actionFailed", { message: mapIpcError(cause) }),
      );
    } finally {
      setHealingCaseId(null);
    }
  };
  return { launcher, healingCaseId, heal };
}

// —— 就绪态 ——

/** 四张指标卡（DR49）：值与说明的键来自 overviewCards，说明文案经 t() 取；运行次数
 *  那张的说明是两行（比较句 + 手动 / 定时 / AI 的拆分） */
function OverviewCards({
  cards,
}: {
  cards: ReturnType<typeof overviewCards>;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const hint = (card: CardValue) => t(card.hint.key, card.hint.params);
  const { manual, scheduled, ai } = cards.runs.split;
  return (
    <div
      data-testid="overview-cards"
      className="grid grid-cols-2 gap-3 xl:grid-cols-4"
    >
      <MetricCard
        label={t("uitest:overview.cardPassRate")}
        value={cards.passRate.value}
        hint={hint(cards.passRate)}
        hintTone={cards.passRate.hint.tone}
        testId="overview-card-passRate"
      />
      <MetricCard
        label={t("uitest:overview.cardRuns")}
        value={cards.runs.value}
        hint={
          <>
            {hint(cards.runs)}
            <br />
            {t("uitest:overview.runsSplit", { manual, scheduled, ai })}
          </>
        }
        hintTone={cards.runs.hint.tone}
        testId="overview-card-runs"
      />
      <MetricCard
        label={t("uitest:overview.cardFailing")}
        value={cards.failing.value}
        hint={hint(cards.failing)}
        hintTone={cards.failing.hint.tone}
        testId="overview-card-failing"
      />
      <MetricCard
        label={t("uitest:overview.cardFlaky")}
        value={cards.flaky.value}
        hint={hint(cards.flaky)}
        hintTone={cards.flaky.hint.tone}
        testId="overview-card-flaky"
      />
    </div>
  );
}

/** 就绪态的页面：时间范围、四张卡、两张图、「需要关注」、「最近运行」 */
function OverviewPane({
  state,
  data,
  workspaceId,
}: {
  state: OverviewPageState;
  data: UitestOverview;
  workspaceId: number;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const actions = useAttentionActions();
  // launcher 的在途集合 → 每行一个布尔值（集合变了才换新 Set）
  const runningCaseIds = useMemo(
    () => new Set(actions.launcher.runningIds),
    [actions.launcher.runningIds],
  );
  return (
    <div
      data-testid="overview"
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {t("uitest:overview.cardsNote")}
        </span>
        <OverviewRange days={state.days} onChange={state.setDays} />
      </div>
      <OverviewCards cards={overviewCards(data)} />
      <div className="grid gap-3 xl:grid-cols-5">
        <SectionCard
          title={t("uitest:overview.dailyTitle")}
          testId="overview-daily"
          className="xl:col-span-3"
        >
          <DailyChart daily={data.activity.daily} days={data.days} />
        </SectionCard>
        <SectionCard
          title={t("uitest:overview.reasonsTitle")}
          testId="overview-reasons"
          className="xl:col-span-2"
        >
          <ReasonChart reasons={data.activity.reasons} />
        </SectionCard>
      </div>
      <SectionCard
        title={t("uitest:overview.attentionTitle")}
        testId="overview-attention"
      >
        <AttentionList
          items={data.health.attention}
          runningCaseIds={runningCaseIds}
          healingCaseId={actions.healingCaseId}
          onRun={(item) => void actions.launcher.run(item.caseId)}
          onHeal={(item) => void actions.heal(item)}
        />
      </SectionCard>
      <RecentRunsCard workspaceId={workspaceId} />
    </div>
  );
}
