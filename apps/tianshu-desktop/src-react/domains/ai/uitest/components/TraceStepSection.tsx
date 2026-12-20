// src-react/domains/ai/uitest/components/TraceStepSection.tsx
/**
 * run 终态 trace 步渲染段（工程版批 5 EN13，Task 4）：团队 TeamRunPanel 选中步
 * 下方展「网络/DOM」段（本地那一侧的消费面原是旧详情页的 RunDetail，已随旧页
 * 退役——运行结果页的查看器只复用下面的 NetworkEntryList 与 traceStepAtRow）：
 * - 网络：该步归属 NetworkEntry 列表（method/status/durationMs/url）；
 *   status 着色照步骤状态色点先例（2xx 绿 / ≥400 红 / 其余灰）
 * - DOM：ariaSnapshot 折叠 <pre>（core 组装侧已截 8KB——TRACE_ARIA_MAX）
 * - 旧 run / 无 trace.json（trace null）整段不渲染；trace 拉取失败给
 *   一行降级文案（不阻塞步骤行本体）
 * 网络条目列表抽成 NetworkEntryList（DR 批2 Task 5）：选中步下方的 trace 段
 * 与运行查看器的「网络」标签（run-viewer/network-tab）共用这一份。
 * trace 数据源与选中态在各面板（本地 UitestApi.readTrace / 远程
 * UitestRunApi.runTraceRead + React Query），本组件只做纯展示。
 */
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { formatDuration } from "@/domains/ai/automation/lib/run-display";
import type {
  NetworkEntry,
  UitestTrace,
  UitestTraceStep,
} from "@tianshu/core/uitest/runner";

/** trace 拉取状态（面板侧由 useQuery 派生）：absent=trace null（旧 run
 *  无档）——整段不渲染 */
export type TraceLoadState = "pending" | "error" | "ready" | "absent";

/** 网络状态码着色（无 HTTP 着色现款——照步骤状态色点先例（lib/run-viewer 的
 *  STEP_DOT_CLASS）映射：成功绿 / 客户端与服务端错误红 / 无响应与其余灰） */
function networkStatusClass(status: number | undefined): string {
  if (status === undefined) return "text-muted-foreground";
  if (status >= 200 && status < 300) {
    return "text-emerald-600 dark:text-emerald-400";
  }
  if (status >= 400) return "text-destructive";
  return "text-muted-foreground";
}

/**
 * trace 步与展示行配对：行集按 stepIndex 升序（本地 getRunWithSteps
 * orderBy stepIndex+id / server getRun orderBy stepIndex），trace.steps
 * 按 outcomes 执行序——loop/branch 块子步与父步同 index（EN3 平铺落
 * 表）时按「该 index 第几次出现」一一配对（同 server 侧截图文件名
 * occurrence 先例）。trace null / 行越界 / trace 侧无对应步均返回
 * undefined（段不渲染）。
 */
export function traceStepAtRow(
  rows: readonly { stepIndex: number }[],
  rowPosition: number,
  trace: UitestTrace | null,
): UitestTraceStep | undefined {
  if (trace === null) return undefined;
  const index = rows[rowPosition]?.stepIndex;
  if (index === undefined) return undefined;
  const occurrence =
    rows.slice(0, rowPosition + 1).filter((row) => row.stepIndex === index)
      .length - 1;
  return trace.steps.filter((step) => step.index === index)[occurrence];
}

/** 网络条目一行：方法 / 状态码 / 耗时 / 地址 */
function NetworkEntryItem({
  entry,
  noStatus,
}: {
  entry: NetworkEntry;
  /** 状态码缺席（请求失败）时顶上的文案 */
  noStatus: string;
}) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-1.5 font-mono text-xs">
      <span className="shrink-0 font-medium text-muted-foreground">
        {entry.method}
      </span>
      <span
        className={`shrink-0 font-medium ${networkStatusClass(entry.status)}`}
      >
        {entry.status ?? noStatus}
      </span>
      {entry.durationMs !== undefined && (
        <span className="shrink-0 text-muted-foreground">
          {formatDuration(entry.durationMs)}
        </span>
      )}
      <span className="min-w-0 break-all text-muted-foreground">
        {entry.url}
      </span>
    </li>
  );
}

/** 网络条目列表：一条请求一行（data-testid 缺省 trace-network-list——同屏
 *  有两份列表时调用方可另给）；空给一行说明（data-testid=trace-network-empty） */
export function NetworkEntryList({
  entries,
  testId = "trace-network-list",
}: {
  entries: readonly NetworkEntry[];
  /** 列表 <ul> 的 data-testid */
  testId?: string;
}) {
  const { t } = useTranslation(["uitest"]);
  if (entries.length === 0) {
    return (
      <p
        data-testid="trace-network-empty"
        className="text-xs text-muted-foreground"
      >
        {t("uitest:run.traceNetworkEmpty")}
      </p>
    );
  }
  const noStatus = t("uitest:run.traceNetworkNoStatus");
  return (
    <ul
      data-testid={testId}
      className="mt-1 max-h-40 space-y-0.5 overflow-y-auto"
    >
      {entries.map((entry, i) => (
        <NetworkEntryItem key={i} entry={entry} noStatus={noStatus} />
      ))}
    </ul>
  );
}

/** 选中步下方 trace 段（网络/DOM 两节）：网络列表 url/method/status/
 *  durationMs；DOM=ariaSnapshot 折叠 pre（undefined 步不落键——节隐藏） */
export function TraceStepSection({ step }: { step: UitestTraceStep }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="run-step-trace"
      className="mt-1.5 space-y-1.5 rounded-md border border-border/50 bg-muted/30 p-2"
    >
      <div className="min-w-0">
        <p className="text-xs font-medium text-foreground">
          {t("uitest:run.traceNetworkTitle", { count: step.network.length })}
        </p>
        <NetworkEntryList entries={step.network} />
      </div>
      {step.ariaSnapshot !== undefined && (
        <details
          data-testid="trace-dom"
          className="rounded-md border border-border/50"
        >
          <summary className="cursor-pointer select-none px-2 py-1 text-xs font-medium text-foreground hover:bg-primary-subtle">
            {t("uitest:run.traceDomTitle")}
          </summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all px-2 pb-2 font-mono text-xs text-muted-foreground">
            {step.ariaSnapshot}
          </pre>
        </details>
      )}
    </div>
  );
}

/** trace 段状态包装（选中步下方渲染）：absent 整段不渲染；error 一行
 *  降级文案；pending 转圈；ready 且配对到 trace 步才出段本体 */
export function StepTraceBlock({
  state,
  step,
}: {
  state: TraceLoadState;
  step: UitestTraceStep | undefined;
}) {
  const { t } = useTranslation(["uitest"]);
  if (state === "absent") return null;
  if (state === "error") {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        {t("uitest:run.traceLoadFailed")}
      </p>
    );
  }
  if (state === "pending") {
    return <Loader2 className="mt-1.5 h-3.5 w-3.5 animate-spin text-primary" />;
  }
  if (step === undefined) return null;
  return <TraceStepSection step={step} />;
}
