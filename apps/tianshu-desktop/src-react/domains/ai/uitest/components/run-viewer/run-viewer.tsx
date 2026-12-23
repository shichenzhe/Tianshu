// src-react/domains/ai/uitest/components/run-viewer/run-viewer.tsx
/**
 * 运行查看器（DR 批2 Task 5；规格 DR31，裁定 R-13、R-15）：运行结果页右栏
 * ——标签壳 + 四个标签：截图（screenshot-tab）/ 网络（network-tab）/ DOM
 * 快照（dom-tab）/ 步骤详情（step-detail-tab）。
 * - 标签栏是共用基件 components/tab-bar 的 TabBar（DR 批4 Task 13；P3-104 清账主体：
 *   roving tabindex、方向键、aria-controls 都在基件里；留到修复波的两件——tablist
 *   的可访问名 viewer.tabsLabel 与面板 tabIndex 0——DR 批4 修复波 C1-10 补上）：id /
 *   testid 都是 run-view-tab-<key> + aria-selected；面板 role="tabpanel"（id
 *   run-view-panel）经 aria-labelledby 指向选中的标签、tabIndex 0（滚动容器可聚焦，
 *   只读键盘的用户才看得到 32rem 以下的部分）；
 * - 标签出哪几个（R-15；P3-111 订正）：运行中只留「截图」+「结束后可看」的说明；
 *   旧运行 / 验证运行没有 trace（absent）、trace 还在读（pending，终态）留
 *   「截图」+「步骤详情」——步骤详情取步骤快照与结果行，不碰 trace——缺档另出
 *   一行「没有诊断数据」、读取中不下结论；读到（ready）或读取失败（error）四个
 *   标签全出，读取失败出 run.traceLoadFailed 一行、网络 / DOM 给空态；
 * - 内容跟着焦点行（lib/run-viewer 的 focusRowOf：第一条失败或异常的行，
 *   没有就是汇总行，再没有就是最后一行）——DOM 取它配对的 trace 步
 *   （traceStepAtRow 的 occurrence 配对），步骤详情取它这一行与快照里这一步；
 *   「网络」不跟焦点行：对组内每一行各配一个 trace 步、取 network 的并集
 *   （lib/run-viewer 的 networkRequestsOf；终审修复 V-I1——通过的块焦点行是
 *   汇总行，而汇总行恒无请求）；
 * - 选中的步换了标签不动（R-13 的推论：用户在「网络」里逐个步点过去看）；
 *   正停在的标签这会儿出不了（如运行结束后 trace 缺档）才回落到截图。
 * - 看图状态（单图看哪一张 + 是否并排）由这里持有、经 props 传给截图标签：
 *   切到别的标签再回来不丢（截图标签切走时会被卸下）；换 run 时页面给本
 *   组件加 key 重挂，随之复位。
 * - 截图标签的空态劝不劝开「每步截图」看页面给的 stepScreenshotsOn（DR73；
 *   DR 批3 Task 14 透传，判定在 screenshot-tab 的 NoScreenshot）：三态——知道
 *   没开才劝，开了或不知道（用例没取到）都不劝。用例已删除（caseMissing，
 *   终审修复波 V-07）空态里不出链接；团队只读行劝不开（canSuggestConfig，
 *   复审补修 S-3——开关三态仍照配置算）。
 * 帧流订阅与实时画面不在这里（页面用 useRunFrames + LiveFrame）。
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type {
  NetworkEntry,
  UitestTrace,
  UitestTraceStep,
} from "@tianshu/core/uitest/runner";
import type { UitestRunStatus, UitestStepRow } from "../../api/uitest.api";
import {
  focusRowOf,
  networkRequestsOf,
  stepRowPosition,
  type StepGroup,
} from "../../lib/run-viewer";
import { TabBar, type TabItem } from "../tab-bar";
import { traceStepAtRow, type TraceLoadState } from "../TraceStepSection";
import { DomTab } from "./dom-tab";
import { NetworkTab, NoStepRequests } from "./network-tab";
import {
  DEFAULT_SHOT_VIEW,
  ScreenshotTab,
  type ShotView,
} from "./screenshot-tab";
import { StepDetailTab } from "./step-detail-tab";

export type ViewerTab = "screenshot" | "network" | "dom" | "detail";

interface TabDef {
  key: ViewerTab;
  labelKey: string;
}

const TABS: ReadonlyArray<TabDef> = [
  { key: "screenshot", labelKey: "uitest:viewer.tabScreenshot" },
  { key: "network", labelKey: "uitest:viewer.tabNetwork" },
  { key: "dom", labelKey: "uitest:viewer.tabDom" },
  { key: "detail", labelKey: "uitest:viewer.tabDetail" },
];

/** 面板的 id：每个标签的 aria-controls 都指它 */
const PANEL_ID = "run-view-panel";

/** 标签栏下面的说明行：运行中 / 没有诊断数据 / 读取失败；没有为 null */
type ViewerNote = "pending" | "none" | "error" | null;

const NOTE_KEY: Record<Exclude<ViewerNote, null>, string> = {
  pending: "uitest:viewer.pendingDiagnostics",
  none: "uitest:viewer.noDiagnostics",
  error: "uitest:run.traceLoadFailed",
};

/** 标签栏现在出哪几个（R-15；P3-111 订正）：运行中只有「截图」；trace 读到或读取
 *  失败四个全出（读取失败时网络 / DOM 是空态）；还没读到（终态）、或这次运行没有
 *  trace（旧运行 / 验证运行）出「截图」+「步骤详情」——步骤详情取步骤快照与结果行，
 *  不碰 trace，不随缺档收掉。顺序照 TABS */
function visibleTabs(
  runStatus: UitestRunStatus,
  traceState: TraceLoadState,
): ReadonlyArray<TabDef> {
  if (runStatus === "running") return TABS.slice(0, 1);
  const diagnosticsReadable = traceState === "ready" || traceState === "error";
  return diagnosticsReadable
    ? TABS
    : TABS.filter(({ key }) => key !== "network" && key !== "dom");
}

/** 标签栏下面的说明行选哪条：运行中 > 读取失败 > 没有诊断数据 */
function viewerNote(
  runStatus: UitestRunStatus,
  traceState: TraceLoadState,
): ViewerNote {
  if (runStatus === "running") return "pending";
  if (traceState === "error") return "error";
  if (traceState === "absent") return "none";
  return null;
}

/** 「截图」之外的三个标签的面板：DOM 与步骤详情对着焦点行与它配对的 trace
 *  步，网络对着整组的请求（截图标签由 RunViewer 直接渲染——它要带上这一层
 *  持有的看图状态） */
function ViewerPanel({
  tab,
  group,
  focusRow,
  traceStep,
  requests,
  trace,
}: {
  tab: Exclude<ViewerTab, "screenshot">;
  group: StepGroup;
  focusRow: UitestStepRow;
  traceStep: UitestTraceStep | undefined;
  requests: readonly NetworkEntry[];
  trace: UitestTrace | null;
}) {
  switch (tab) {
    case "network":
      // trace 读取失败时没有 trace 可列：只给「这一步没有网络请求」
      return trace === null ? (
        <NoStepRequests />
      ) : (
        <NetworkTab requests={requests} trace={trace} />
      );
    case "dom":
      return <DomTab traceStep={traceStep} />;
    case "detail":
      return <StepDetailTab step={group.step} row={focusRow} />;
  }
}

export interface RunViewerProps {
  runId: number;
  caseId: number;
  runStatus: UitestRunStatus;
  /** 这次运行的全部结果行（全序——trace 配对要数同一步第几次出现）。按行
   *  id 配对：与 group.rows 不必是同一批对象，拷贝过的行也行 */
  steps: UitestStepRow[];
  /** 查看器正在看的那一组结果行 */
  group: StepGroup;
  trace: UitestTrace | null;
  traceState: TraceLoadState;
  /** 用例是否打开了「每步截图」（DR73）——三态：true 开 / false 知道没开 /
   *  undefined 不知道（用例没取到）。影响截图标签的空态：跑完后只有 false 才
   *  劝开；运行中只有 true（或失败步 / 视觉步）才说结束后可看 */
  stepScreenshotsOn?: boolean;
  /** 用例已不存在（页面按标题行同一判据传；终审修复波 V-07）：截图空态里
   *  「打开用例」「打开配置」都是死链，不出 */
  caseMissing?: boolean;
  /** 劝不劝开「每步截图」（复审补修 S-3）：团队只读行传 false——配置改不了；开关
   *  三态仍照配置算（运行中开着就说结束后可看） */
  canSuggestConfig?: boolean;
}

export function RunViewer({
  runId,
  caseId,
  runStatus,
  steps,
  group,
  trace,
  traceState,
  stepScreenshotsOn,
  caseMissing,
  canSuggestConfig,
}: RunViewerProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const [picked, setPicked] = useState<ViewerTab>("screenshot");
  // 看图状态记在这一层：截图标签切走时会被卸下，回来时接着上次的看
  const [shotView, setShotView] = useState<ShotView>(DEFAULT_SHOT_VIEW);
  const tabs = visibleTabs(runStatus, traceState);
  // 选中的步换了标签不动；正停在的标签这会儿出不了才回落到截图
  const active: ViewerTab = tabs.some(({ key }) => key === picked)
    ? picked
    : "screenshot";
  const focusRow = focusRowOf(group);
  // 结果行 → 它配对的 trace 步（按行 id 在全序里找下标，再按「该序号第几次
  // 出现」配对）；焦点行一个，网络要整组每一行
  const traceStepAt = (row: UitestStepRow): UitestTraceStep | undefined =>
    traceStepAtRow(steps, stepRowPosition(steps, row), trace);
  const traceStep = traceStepAt(focusRow);
  const requests = networkRequestsOf(group, traceStepAt);
  const note = viewerNote(runStatus, traceState);
  const tabItems: ReadonlyArray<TabItem<ViewerTab>> = tabs.map(
    ({ key, labelKey }) => ({
      key,
      label: t(labelKey),
      id: `run-view-tab-${key}`,
      testId: `run-view-tab-${key}`,
    }),
  );
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <TabBar
        items={tabItems}
        active={active}
        onSelect={setPicked}
        variant="pill"
        listClassName="inline-flex items-start self-start rounded-lg border border-border/50 bg-primary-subtle/30 p-0.5 text-xs"
        label={t("uitest:viewer.tabsLabel")}
        panelId={PANEL_ID}
      />
      {note !== null && (
        <p className="text-xs text-muted-foreground">{t(NOTE_KEY[note])}</p>
      )}
      {/* 面板的可访问名指向选中的那个标签。tabIndex 0：面板是滚动容器（overflow-auto），
          里面未必有可聚焦元素——焦点从标签 Tab 进来落在面板上，方向键才滚的是它而不是
          页面外层（axe 的 scrollable-region-focusable） */}
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={`run-view-tab-${active}`}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto"
      >
        {active === "screenshot" ? (
          <ScreenshotTab
            runId={runId}
            caseId={caseId}
            runStatus={runStatus}
            stepScreenshotsOn={stepScreenshotsOn}
            caseMissing={caseMissing}
            canSuggestConfig={canSuggestConfig}
            group={group}
            view={shotView}
            onViewChange={setShotView}
          />
        ) : (
          <ViewerPanel
            tab={active}
            group={group}
            focusRow={focusRow}
            traceStep={traceStep}
            requests={requests}
            trace={trace}
          />
        )}
      </div>
    </div>
  );
}
