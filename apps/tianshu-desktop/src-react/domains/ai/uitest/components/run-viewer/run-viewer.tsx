// src-react/domains/ai/uitest/components/run-viewer/run-viewer.tsx
/**
 * 运行查看器（DR 批2 Task 5；规格 DR31，裁定 R-13、R-15）：运行结果页右栏
 * ——标签壳 + 四个标签：截图（screenshot-tab）/ 网络（network-tab）/ DOM
 * 快照（dom-tab）/ 步骤详情（step-detail-tab）。
 * - 标签是内联的 role="tablist" / role="tab" 按钮（id / testid 都是
 *   run-view-tab-<key> + aria-selected；面板 role="tabpanel" 经 aria-labelledby
 *   指向选中的标签；仓库没有 tabs 组件，不另引依赖——roving tabindex / 方向键
 *   不在本批）；
 * - 诊断三标签能不能看（R-15）：运行中只留「截图」+「结束后可看」的说明；
 *   旧运行 / 验证运行没有 trace（absent）只留「截图」+「没有诊断数据」；
 *   trace 还在读（pending）只留「截图」且不下结论——读到了再长出三个；
 *   读取失败（error）run.traceLoadFailed 一行，四个标签照常、网络 / DOM
 *   给空态；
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
import { cn } from "@/lib/utils";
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

/** 标签栏下面的说明行：运行中 / 没有诊断数据 / 读取失败；没有为 null */
type ViewerNote = "pending" | "none" | "error" | null;

const NOTE_KEY: Record<Exclude<ViewerNote, null>, string> = {
  pending: "uitest:viewer.pendingDiagnostics",
  none: "uitest:viewer.noDiagnostics",
  error: "uitest:run.traceLoadFailed",
};

/** 诊断三标签现在能不能看（R-15）：运行中、trace 还没读到、旧运行没有
 *  trace 时只留「截图」；读取失败时照常给四个（网络 / DOM 是空态） */
function diagnosticsAvailable(
  runStatus: UitestRunStatus,
  traceState: TraceLoadState,
): boolean {
  return (
    runStatus !== "running" &&
    (traceState === "ready" || traceState === "error")
  );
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

function ViewerTabBar({
  tabs,
  active,
  onSelect,
}: {
  tabs: ReadonlyArray<TabDef>;
  active: ViewerTab;
  onSelect: (tab: ViewerTab) => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      role="tablist"
      className="inline-flex items-start self-start rounded-lg border border-border/50 bg-primary-subtle/30 p-0.5 text-xs"
    >
      {tabs.map(({ key, labelKey }) => (
        <button
          key={key}
          type="button"
          role="tab"
          id={`run-view-tab-${key}`}
          data-testid={`run-view-tab-${key}`}
          aria-selected={active === key}
          className={cn(
            "cursor-pointer rounded-md px-2.5 py-1 transition-colors",
            active === key
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-primary",
          )}
          onClick={() => onSelect(key)}
        >
          {t(labelKey)}
        </button>
      ))}
    </div>
  );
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
  const tabs = diagnosticsAvailable(runStatus, traceState)
    ? TABS
    : TABS.slice(0, 1);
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
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <ViewerTabBar tabs={tabs} active={active} onSelect={setPicked} />
      {note !== null && (
        <p className="text-xs text-muted-foreground">{t(NOTE_KEY[note])}</p>
      )}
      {/* 面板的可访问名指向选中的那个标签（半套 APG tabs：roving tabindex /
          方向键 / aria-controls 不在本批，入台账） */}
      <div
        role="tabpanel"
        aria-labelledby={`run-view-tab-${active}`}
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
