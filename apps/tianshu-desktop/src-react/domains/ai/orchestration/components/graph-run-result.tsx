/**
 * 运行抽屉右栏的「进度与结果」（工作流列表第 2 批）。四种面貌：
 * 1. 空态——没跟踪任何运行，一句话；
 * 2. 运行记录读取中 / 读取失败——读取失败出原因（destructive 色）；
 * 3. 运行中——信息条（状态徽标、降级小标记、开始时间、触发方式）+ 节点状态清单；
 * 4. 结束后——信息条多一项耗时，清单之后多出结果区：最终输出（可复制；没有就说一句）
 *    与失败信息（轨迹里的失败节点一行一个；一条都没有而运行是失败的出运行级的原因）。
 * 纯展示件：不取数、不订阅事件——运行记录、实时节点状态、节点行全由入参给（抽屉壳从
 * useGraphRun 拿了传进来）；清单、最终输出、失败节点的计算引 lib/run-progress 的纯函数。
 * 节点顺序与名称优先取运行记录自带的图快照，没有快照才用库内的图（协议注释：不回读
 * 当前编辑器图）。
 */
import type { JSX, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import type { AutomationRunDetail } from "@tianshu/protocol";
import { Button } from "@/components/ui/button";
import {
  formatDateTime,
  formatDuration,
  localizeRunError,
  triggerTypeKey,
} from "@/domains/ai/automation/lib/run-display";
import { HOVER_CLASS } from "@/domains/ai/uitest/components/ui-classes";
import type { GraphRunNodeRow } from "../api/orchestration.api";
import type { RunText } from "../lib/graph-run-input";
import {
  failedEntriesOf,
  finalOutputOf,
  progressRowsOf,
  type NodeRunStatus,
  type ProgressArgs,
} from "../lib/run-progress";
import { degradedNodes, degradedTooltip } from "../lib/trace-degrade";
import { GraphRunProgress } from "./graph-run-progress";
import { DegradedMarker, GraphRunStatusBadge } from "./graph-run-status";
import { parseTrace, type TraceEntry } from "./GraphRunTraceView";

export interface GraphRunResultProps {
  /** 是否跟踪着一次运行（false 是空态） */
  tracked: boolean;
  run?: AutomationRunDetail;
  loading: boolean;
  loadError?: string;
  live: Record<string, NodeRunStatus>;
  nodeRows?: GraphRunNodeRow[] | undefined;
  /** 库内 graphJson：运行记录没有快照时，节点顺序与名称取自它 */
  graphJson: string;
}

/** 跟踪着一次运行（记录已到）时的入参 */
type TrackedRunProps = GraphRunResultProps & { run: AutomationRunDetail };

export function GraphRunResult(props: GraphRunResultProps): JSX.Element {
  const { t } = useTranslation(["chat", "common"]);
  const notice = noticeOf(props, t);
  if (notice) {
    return <NoticeLine {...notice} />;
  }
  if (!props.run) {
    // useGraphRun 下走不到：记录没到是 loading、取失败是 loadError；这里只做类型收窄，
    // 什么都不出（返回类型是 JSX.Element，不收 null）
    return <></>;
  }
  return <TrackedRunView {...props} run={props.run} />;
}

/** 一句话的提示（空态 / 读取中 / 读取失败） */
interface Notice {
  text: string;
  /** 读取失败：destructive 色；其余是次级文字色 */
  destructive?: boolean;
}

/** 三种不出运行记录的面貌；都不是时 undefined */
function noticeOf(props: GraphRunResultProps, t: RunText): Notice | undefined {
  if (!props.tracked) {
    return { text: t("chat:orchestration.drawer.noRunYet") };
  }
  if (props.loading) {
    return { text: t("common:loading") };
  }
  if (props.loadError) {
    return {
      destructive: true,
      text: t("chat:orchestration.drawer.loadFailed", {
        message: props.loadError,
      }),
    };
  }
  return undefined;
}

function NoticeLine({ text, destructive }: Notice) {
  const tone = destructive ? "text-destructive" : "text-muted-foreground";
  return <p className={`text-sm ${tone}`}>{text}</p>;
}

/** 跟踪着一次运行：自上而下——信息条、节点清单、结束后的结果区 */
function TrackedRunView(props: TrackedRunProps): JSX.Element {
  const { run } = props;
  const finished = run.status !== "running";
  const trace = parseTrace(run.graphTrace);
  const rows = progressRowsOf(progressArgsOf(props, trace, finished));
  return (
    <div className="flex flex-col gap-3">
      <RunMeta run={run} trace={trace} finished={finished} />
      <GraphRunProgress rows={rows} />
      {finished && (
        <RunOutcome run={run} trace={trace} nodeRows={props.nodeRows} />
      )}
    </div>
  );
}

/** 进度清单的入参：图的顺序与名称优先取运行记录自带的快照（头注释末段） */
function progressArgsOf(
  props: TrackedRunProps,
  trace: TraceEntry[],
  finished: boolean,
): ProgressArgs {
  return {
    graphJson: props.run.graphJsonSnapshot || props.graphJson,
    live: props.live,
    nodeRows: props.nodeRows,
    trace,
    finished,
  };
}

interface RunMetaProps {
  run: AutomationRunDetail;
  trace: TraceEntry[];
  /** 结束后才出耗时 */
  finished: boolean;
}

/** 信息条：徽标一组、开始时间、触发方式；结束后多一项耗时 */
function RunMeta({ run, trace, finished }: RunMetaProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <div data-testid="run-meta" className="flex flex-wrap items-center gap-2">
      <RunBadges run={run} trace={trace} />
      <MetaText>{formatDateTime(run.startedAt)}</MetaText>
      <MetaText>{t(triggerTypeKey(run.triggerType))}</MetaText>
      {finished && (
        <MetaText>
          {t("chat:automation.runs.colDuration")}
          <span className="ml-1 tabular-nums">
            {formatDuration(run.durationMs)}
          </span>
        </MetaText>
      )}
    </div>
  );
}

/** 信息条里的一段次级小字 */
function MetaText({ children }: { children: ReactNode }) {
  return <span className="text-xs text-muted-foreground">{children}</span>;
}

/** 徽标一组：状态徽标（失败时悬停是运行级原因）与降级小标记（有节点降级过才出） */
function RunBadges({ run, trace }: Pick<RunMetaProps, "run" | "trace">) {
  const { t } = useTranslation(["chat"]);
  const degraded = degradedNodes(trace);
  return (
    <div className="flex items-center gap-1.5">
      <GraphRunStatusBadge status={run.status} title={failureTitle(run, t)} />
      {degraded.length > 0 && (
        <DegradedMarker title={degradedTooltip(degraded, t)} />
      )}
    </div>
  );
}

/** 失败时徽标的悬停文字（运行级原因）；其余状态没有 */
function failureTitle(
  run: AutomationRunDetail,
  t: RunText,
): string | undefined {
  return run.status === "failed" ? localizeRunError(run.error, t) : undefined;
}

interface RunOutcomeProps {
  run: AutomationRunDetail;
  trace: TraceEntry[];
  nodeRows: GraphRunNodeRow[] | undefined;
}

/** 结束后才出的结果区：最终输出（没有就说一句）与失败信息（失败运行才出） */
function RunOutcome({ run, trace, nodeRows }: RunOutcomeProps) {
  const output = finalOutputOf(trace, nodeRows);
  const failed = failedEntriesOf(trace);
  // 轨迹里没有失败的节点（图本身校验没过之类）时，有运行级的原因才出一行
  const failedRun =
    run.status === "failed" && (failed.length > 0 || Boolean(run.error));
  return (
    <div className="flex flex-col gap-3">
      {output === null ? <NoOutput /> : <FinalOutput text={output} />}
      {failedRun && <RunFailure run={run} failed={failed} />}
    </div>
  );
}

function NoOutput() {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="text-sm text-muted-foreground">
      {t("chat:orchestration.drawer.noOutput")}
    </p>
  );
}

/** 最终输出：标题与复制按钮一行，下面是限高、可滚动、自动换行的全文 */
function FinalOutput({ text }: { text: string }) {
  const { t } = useTranslation(["chat"]);
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium">
          {t("chat:orchestration.drawer.finalOutput")}
        </h4>
        <CopyOutputButton text={text} />
      </div>
      <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted/40 p-2 font-mono text-xs text-foreground">
        {text}
      </pre>
    </section>
  );
}

/** 写进剪贴板并提示（照 node-run-dialog 的 CopyButton）：成功 / 失败各自 toast，
 *  拒绝被捕获、不留未处理的承诺 */
async function copyToClipboard(text: string, t: RunText): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(t("common:copied"));
  } catch {
    toast.error(t("common:copyFailed"));
  }
}

/** 复制最终输出的按钮：图标 + 「复制」 */
function CopyOutputButton({ text }: { text: string }) {
  const { t } = useTranslation(["common"]);
  return (
    <Button
      variant="outline"
      size="sm"
      className={`shrink-0 ${HOVER_CLASS}`}
      onClick={() => void copyToClipboard(text, t)}
    >
      <Copy className="h-3.5 w-3.5" />
      {t("common:copy")}
    </Button>
  );
}

interface RunFailureProps {
  run: AutomationRunDetail;
  /** 轨迹里失败的节点 */
  failed: TraceEntry[];
}

/** 失败信息：轨迹里有失败的节点——标题 + 一行一个；一条都没有而出运行级的原因 */
function RunFailure({ run, failed }: RunFailureProps) {
  const { t } = useTranslation(["chat"]);
  if (failed.length === 0) {
    return (
      <p className="text-sm text-destructive">
        {localizeRunError(run.error, t)}
      </p>
    );
  }
  return (
    <section className="flex flex-col gap-1.5">
      <h4 className="text-sm font-medium">
        {t("chat:orchestration.drawer.failedNodes")}
      </h4>
      <FailedNodeList failed={failed} />
    </section>
  );
}

/** 失败节点清单：一行一个「名称：原因」 */
function FailedNodeList({ failed }: { failed: TraceEntry[] }) {
  const { t } = useTranslation(["chat"]);
  return (
    <ul className="flex flex-col gap-0.5">
      {failed.map((entry, index) => (
        <li key={`${entry.id}-${index}`} className="text-sm text-destructive">
          {t("chat:orchestration.drawer.failedNode", {
            name: entry.name,
            reason: entry.error?.message,
          })}
        </li>
      ))}
    </ul>
  );
}
