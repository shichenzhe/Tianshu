// src-react/domains/ai/orchestration/components/graph-run-drawer.tsx
/**
 * 运行抽屉（工作流列表第 2 批，设计 §6）：工作流列表行上的「运行」与「运行记录」打开的
 * 右侧抽屉——左栏「输入」（表单 + 常用输入下拉 + 运行 / 中断），右栏「进度与结果」，
 * 下方「节点轨迹」（跟踪着运行时才出）与「最近运行」。列表页在运行相关的界面上只留
 * 这一个。
 * - 表单态与输入记忆（上次输入、预设）的规则在 hooks/use-run-input-memory；内容随
 *   开关挂载 / 卸载（Sheet 基件的性质，见 components/ui/sheet.tsx 头注释），所以每次
 *   打开表单都是新的，不需要「打开时重置」的 effect。
 * - 打开时跟踪谁由 lib/run-progress 的 trackOnOpen 定：最近一次运行在运行中就跟它；
 *   从「运行记录」打开（initialSection 为 history）跟踪最近一次运行，并把「最近运行」
 *   段滚进视野——内容陆续到达期间保持定位，见 useScrollIntoViewWhenSettled。之后跟踪、
 *   发起、中断、续跑全在 hooks/use-graph-run；各栏只做组装。
 * - 「最近运行」里带输入的行可「用相同输入再跑一次」：把那次运行的输入载入左栏（经
 *   memory.loadInputs——算用户动过，之后不再自动带出上次输入）、把「输入」段滚进
 *   视野、提示一句；不发起运行，跟踪的那一次也不变。
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  type JSX,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Play, Square, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { HOVER_CLASS } from "@/domains/ai/uitest/components/ui-classes";
import type { NormalizedInputField } from "../api/graph.schema";
import type { GraphLastRun } from "../api/orchestration.api";
import { useGraphRun, type GraphRunTracker } from "../hooks/use-graph-run";
import {
  useRunInputMemory,
  type RunInputMemory,
} from "../hooks/use-run-input-memory";
import { inputsComplete, runInputsOf } from "../lib/graph-run-input";
import { trackOnOpen, type RunDrawerSection } from "../lib/run-progress";
import {
  GraphRunDrawerHistory,
  type GraphRunDrawerHistoryProps,
} from "./graph-run-drawer-history";
import {
  GraphRunInputForm,
  type GraphRunInputFormProps,
} from "./graph-run-input-form";
import { GraphRunPresetSelect } from "./graph-run-preset-select";
import { GraphRunResult, type GraphRunResultProps } from "./graph-run-result";
import GraphRunTraceView, { parseTrace } from "./GraphRunTraceView";

export interface GraphRunDrawerProps {
  graphId: number;
  /** 标题 */
  graphName: string;
  /** 库内已存版本：输入表单的字段、右栏节点的顺序与名称取自它。发起的运行不带草稿，
   *  主进程跑的就是库内这一份 */
  graphJson: string;
  /** 打开那一刻的最近运行：在运行中就跟踪它；从「运行记录」打开时跟踪它 */
  lastRun?: GraphLastRun;
  /** 从「运行记录」打开是 history：跟踪最近一次运行，并滚到「最近运行」段 */
  initialSection: RunDrawerSection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 带跟踪状态的一组入参（各栏共用的形状） */
interface TrackerProps {
  tracker: GraphRunTracker;
}

/** 定位的有效期：从打开算起最多盯这么久，到时断开观察 */
const SETTLE_WINDOW_MS = 2000;

/** 算作「用户自己滚动」的按键：方向键、翻页、首尾、空格 */
const USER_SCROLL_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

/** 把段落滚到滚动容器的顶上。jsdom 没有 scrollIntoView 这个方法，所以用可选调用 */
function scrollIntoStart(element: HTMLElement | null | undefined): void {
  element?.scrollIntoView?.({ block: "start" });
}

export default function GraphRunDrawer(
  props: GraphRunDrawerProps,
): JSX.Element {
  const { open, onOpenChange, graphName } = props;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex flex-col gap-6">
        <DrawerHeader graphName={graphName} />
        <DrawerBody {...props} />
      </SheetContent>
    </Sheet>
  );
}

/** 头：工作流名 + 右端的关闭钮（Sheet 基件不出关闭钮，由这里出） */
function DrawerHeader({ graphName }: { graphName: string }): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <SheetHeader className="flex-row items-center justify-between space-y-0">
      <SheetTitle>{graphName}</SheetTitle>
      <SheetClose asChild>
        <Button variant="ghost" size="icon" aria-label={t("common:close")}>
          <X />
        </Button>
      </SheetClose>
    </SheetHeader>
  );
}

/** 主体：左右两栏，下面是「节点轨迹」（跟踪着运行才出）与「最近运行」（始终出）。
 *  「输入」段的引用在这里建——左栏挂它，「最近运行」里「用相同输入再跑一次」载入后
 *  滚到它；与输入记忆一起作为 inputSection 交给左栏和「最近运行」段。「最近运行」另收
 *  表单的字段清单——表拿它判哪一行的输入对得上当前声明的变量 */
function DrawerBody(props: GraphRunDrawerProps): JSX.Element {
  const { graphId, graphJson } = props;
  const { form, memory } = useRunInputMemory(graphId, graphJson);
  const tracker = useDrawerTracker(props);
  const inputRef = useRef<HTMLElement>(null);
  const inputSection = { memory, inputRef };
  const history = { drawer: props, tracker, fields: form.fields };
  return (
    <div className="flex flex-col gap-6">
      <DrawerColumns
        graphJson={graphJson}
        form={form}
        tracker={tracker}
        {...inputSection}
      />
      {tracker.runId !== null && <DrawerTrace tracker={tracker} />}
      <DrawerHistory {...history} {...inputSection} />
    </div>
  );
}

/** 跟踪谁：打开那一刻的最近运行在运行中就跟它，从「运行记录」打开跟踪最近一次运行
 *  （lib/run-progress 的 trackOnOpen）；useGraphRun 只在挂载时读这个初值 */
function useDrawerTracker(props: GraphRunDrawerProps): GraphRunTracker {
  return useGraphRun(
    props.graphId,
    trackOnOpen(props.lastRun, props.initialSection),
  );
}

/** 从「运行记录」打开时把「最近运行」段滚进视野，并在内容陆续到达期间保持定位：
 *  挂载时滚一次；之后盯滚动容器里内容的高度，一变就再滚一次——运行记录与最近运行表
 *  都是异步到的，只滚一次的话那会儿整页还很矮、滚不动，数据到了段落又被推到下面。
 *  滚动容器是带 sheet-panel 类的面板（components/ui/sheet.tsx）；环境里没有
 *  ResizeObserver（jsdom）就只有挂载那一次 */
function useScrollIntoViewWhenSettled(
  shouldScroll: boolean,
  ref: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const section = ref.current;
    if (!shouldScroll || !section) {
      return;
    }
    scrollIntoStart(section);
    const container = section.closest<HTMLElement>(".sheet-panel");
    if (!container || typeof ResizeObserver === "undefined") {
      return;
    }
    return keepInViewUntilSettled(section, container);
  }, [shouldScroll, ref]);
}

/** 盯到内容落定：内容高度一变就把段落再滚进视野。两个止境都是断开观察——到时
 *  （SETTLE_WINDOW_MS 的定时器）、用户自己动了（监听）。返回的函数给 effect 在卸载时调：
 *  断开观察、清定时器、摘监听 */
function keepInViewUntilSettled(
  section: HTMLElement,
  container: HTMLElement,
): () => void {
  const observer = observeContentHeight(container, () =>
    scrollIntoStart(section),
  );
  const timer = setTimeout(() => observer.disconnect(), SETTLE_WINDOW_MS);
  const unlisten = listenUserScroll(container, () => observer.disconnect());
  return () => {
    observer.disconnect();
    clearTimeout(timer);
    unlisten();
  };
}

/** 观察滚动容器里内容的高度：面板自身的高度钉在视口上、不会变，会变的是它的各个子元素
 *  （结果区、最近运行表到达时主体变高），所以观察的是全部子元素 */
function observeContentHeight(
  container: HTMLElement,
  onChange: () => void,
): ResizeObserver {
  const observer = new ResizeObserver(onChange);
  Array.from(container.children).forEach((child) => observer.observe(child));
  return observer;
}

/** 挂上「用户自己动了」的监听——滚轮、触摸、滚动键；返回摘监听的函数 */
function listenUserScroll(
  container: HTMLElement,
  onUserScroll: () => void,
): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (USER_SCROLL_KEYS.has(event.key)) {
      onUserScroll();
    }
  };
  container.addEventListener("wheel", onUserScroll);
  container.addEventListener("touchstart", onUserScroll);
  container.addEventListener("keydown", onKey);
  return () => {
    container.removeEventListener("wheel", onUserScroll);
    container.removeEventListener("touchstart", onUserScroll);
    container.removeEventListener("keydown", onKey);
  };
}

/** 跟踪状态 + 库内 graphJson（右栏要用图定节点的顺序与名称） */
interface TrackedGraphProps extends TrackerProps {
  graphJson: string;
}

/** 「输入」段（左栏）对外的两样——段自己用，别的段经它把输入载入这一段：输入记忆
 *  与段元素的引用（载入后把这一段滚进视野）。DrawerBody 建好、原样往下传 */
interface InputSectionProps {
  memory: RunInputMemory;
  inputRef: RefObject<HTMLElement | null>;
}

/** 「输入」栏的入参：跟踪状态 + 表单（发起不带草稿，用不到 graphJson）+ 输入段那
 *  两样（预设下拉吃输入记忆，不可用时下拉什么都不出） */
interface DrawerInputProps extends TrackerProps, InputSectionProps {
  form: GraphRunInputFormProps;
}

interface DrawerColumnsProps extends TrackedGraphProps, InputSectionProps {
  form: GraphRunInputFormProps;
}

/** 左右两栏：视口 ≥ 1024px 并排，否则上下排；输入段那两样原样交给左栏 */
function DrawerColumns({
  graphJson,
  form,
  tracker,
  ...inputSection
}: DrawerColumnsProps): JSX.Element {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <DrawerInput form={form} tracker={tracker} {...inputSection} />
      <DrawerProgress graphJson={graphJson} tracker={tracker} />
    </div>
  );
}

/** 左栏「输入」：预设下拉（带出上次输入与预设）+ 表单 + 运行 / 中断；跑的是库内
 *  已存版本（不带草稿）。段元素挂 inputRef——「最近运行」里载入了输入就滚到这一段 */
function DrawerInput({
  form,
  memory,
  tracker,
  inputRef,
}: DrawerInputProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const title = t("chat:orchestration.drawer.inputTitle");
  return (
    <DrawerSection title={title} sectionRef={inputRef}>
      <GraphRunPresetSelect memory={memory} />
      <GraphRunInputForm {...form} />
      <DrawerRunButtons
        tracker={tracker}
        canRun={canRunOf(form, tracker)}
        onRun={() => launchRun(form, tracker)}
      />
    </DrawerSection>
  );
}

/** 「运行」可点：输入判满，且没有在发起、在途的不是能中断的那一种（不带任务的手工
 *  运行——试运行或续跑；它在途时主进程会拒第二次，这时的入口是「中断运行」。
 *  自动化页「立即运行」发起的运行带任务，不在此列） */
function canRunOf(
  form: GraphRunInputFormProps,
  tracker: GraphRunTracker,
): boolean {
  return (
    inputsComplete(form.fields, form.values, form.workspaceId) &&
    !tracker.starting &&
    !tracker.abortable
  );
}

/** 发起库内已存版本的运行，不带草稿（为什么不带见 hooks/use-graph-run 的 launchRun）。
 *  按钮可点时输入已判满、工作空间一定选上了（类型上仍要收窄） */
function launchRun(
  form: GraphRunInputFormProps,
  tracker: GraphRunTracker,
): void {
  const { workspaceId } = form;
  if (workspaceId !== null) {
    void tracker.start(runInputsOf(form.fields, form.values), workspaceId);
  }
}

interface DrawerRunButtonsProps extends TrackerProps {
  canRun: boolean;
  onRun: () => void;
}

/** 运行 / 中断：在途的是能中断的那一种（不带任务的手工运行——试运行或续跑）时先出
 *  一行提示（「运行」因此禁用）；一排是「运行」与这时才出的「中断运行」 */
function DrawerRunButtons({
  tracker,
  canRun,
  onRun,
}: DrawerRunButtonsProps): JSX.Element {
  return (
    <div className="flex flex-col gap-2">
      {tracker.abortable && <InflightHint />}
      <div className="flex items-center gap-2">
        <RunButton
          starting={tracker.starting}
          disabled={!canRun}
          onClick={onRun}
        />
        {tracker.abortable && <AbortButton tracker={tracker} />}
      </div>
    </div>
  );
}

/** 在途提示：有一次手工运行正在进行 */
function InflightHint(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="text-xs text-muted-foreground">
      {t("chat:orchestration.drawer.inflightHint")}
    </p>
  );
}

interface RunButtonProps {
  starting: boolean;
  disabled: boolean;
  onClick: () => void;
}

/** 「运行」：发起中图标转圈 */
function RunButton({
  starting,
  disabled,
  onClick,
}: RunButtonProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <Button size="sm" disabled={disabled} onClick={onClick}>
      {starting ? <Loader2 className="animate-spin" /> : <Play />}
      {t("chat:orchestration.run")}
    </Button>
  );
}

/** 「中断运行」：中断请求在途时禁用 */
function AbortButton({ tracker }: TrackerProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <Button
      variant="outline"
      size="sm"
      className={HOVER_CLASS}
      disabled={tracker.aborting}
      onClick={() => void tracker.abort()}
    >
      <Square />
      {t("chat:orchestration.testRun.cancelRun")}
    </Button>
  );
}

/** 右栏「进度与结果」：跟踪状态原样交给 GraphRunResult */
function DrawerProgress({
  graphJson,
  tracker,
}: TrackedGraphProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <DrawerSection title={t("chat:orchestration.drawer.progressTitle")}>
      <GraphRunResult {...resultPropsOf(tracker, graphJson)} />
    </DrawerSection>
  );
}

/** 右栏的入参：loading 取 useGraphRun 的「首载未到」，不取查询的 isFetching——
 *  失效重取不该把运行中的右栏闪成「加载中」。续跑入口只在跟踪着运行时给 */
function resultPropsOf(
  tracker: GraphRunTracker,
  graphJson: string,
): GraphRunResultProps {
  return {
    tracked: tracker.runId !== null,
    run: tracker.run,
    loading: tracker.loading,
    loadError: tracker.loadError,
    live: tracker.live,
    nodeRows: tracker.nodeRows,
    graphJson,
    onResume:
      tracker.runId !== null
        ? () => void tracker.resume(tracker.runId!)
        : undefined,
    resuming: tracker.resuming,
  };
}

/** 「节点轨迹」段：跟踪中的运行的轨迹（没跟踪时整段不出，见 DrawerBody） */
function DrawerTrace({ tracker }: TrackerProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const raw = tracker.run?.graphTrace;
  const trace = useMemo(() => parseTrace(raw), [raw]);
  return (
    <DrawerSection title={t("chat:orchestration.drawer.traceTitle")}>
      <GraphRunTraceView trace={trace} runId={tracker.runId ?? undefined} />
    </DrawerSection>
  );
}

interface DrawerHistoryProps extends TrackerProps, InputSectionProps {
  /** 抽屉的入参：取 graphId 与 initialSection（定位只在从「运行记录」打开时做） */
  drawer: GraphRunDrawerProps;
  /** 当前工作流声明的输入字段：表拿它判哪一行的输入对得上（rerunInputsOf） */
  fields: readonly NormalizedInputField[];
}

/** 「最近运行」段：始终出。表自持页码、不随 graphId 重置——换图时整段重建。段自己的
 *  滚动定位也在这里（useScrollIntoViewWhenSettled）；其余入参原样交给表 */
function DrawerHistory({
  drawer,
  ...tableProps
}: DrawerHistoryProps): JSX.Element {
  const { graphId, initialSection } = drawer;
  const { t } = useTranslation(["chat"]);
  const historyRef = useRef<HTMLElement>(null);
  useScrollIntoViewWhenSettled(initialSection === "history", historyRef);
  return (
    <DrawerSection
      title={t("chat:orchestration.drawer.recentRuns")}
      sectionRef={historyRef}
    >
      <DrawerHistoryTable graphId={graphId} {...tableProps} />
    </DrawerSection>
  );
}

interface DrawerHistoryTableProps extends TrackerProps, InputSectionProps {
  graphId: number;
  /** 当前工作流声明的输入字段：表拿它判哪一行的输入对得上（rerunInputsOf） */
  fields: readonly NormalizedInputField[];
}

/** 「最近运行」表：选中与点行跟着跟踪器；行里的「用相同输入再跑一次」把那次运行的
 *  输入载入左栏（useOnRerunInputs）——只有输入对得上当前声明的字段的行才出这个按钮 */
function DrawerHistoryTable({
  graphId,
  tracker,
  memory,
  inputRef,
  fields,
}: DrawerHistoryTableProps): JSX.Element {
  const onRerunInputs = useOnRerunInputs(memory, inputRef);
  return (
    <GraphRunDrawerHistory
      key={graphId}
      graphId={graphId}
      fields={fields}
      selectedRunId={tracker.runId}
      onPick={tracker.track}
      onRerunInputs={onRerunInputs}
    />
  );
}

/** 行里的「用相同输入再跑一次」：把那次运行的输入载入左栏表单（工作空间原样；算用户
 *  动过，之后不再自动带出上次输入）、把「输入」段滚进视野、提示一句。不发起运行，
 *  也不改跟踪的那一次 */
function useOnRerunInputs(
  memory: RunInputMemory,
  inputRef: RefObject<HTMLElement | null>,
): NonNullable<GraphRunDrawerHistoryProps["onRerunInputs"]> {
  const { t } = useTranslation(["chat"]);
  return (inputs, workspaceId) => {
    memory.loadInputs(inputs, workspaceId);
    scrollIntoStart(inputRef.current);
    toast.success(t("chat:orchestration.drawer.inputLoaded"));
  };
}

interface DrawerSectionProps {
  title: string;
  children: ReactNode;
  /** 段的元素引用：「输入」段给「用相同输入再跑一次」滚、「最近运行」段给打开时的
   *  定位用 */
  sectionRef?: RefObject<HTMLElement | null>;
}

/** 一段：小标题 + 内容；段的名称经 aria-labelledby 指向小标题 */
function DrawerSection({
  title,
  children,
  sectionRef,
}: DrawerSectionProps): JSX.Element {
  const id = useId();
  return (
    <section
      ref={sectionRef}
      aria-labelledby={id}
      className="flex flex-col gap-3"
    >
      <h3 id={id} className="text-sm font-medium">
        {title}
      </h3>
      {children}
    </section>
  );
}
