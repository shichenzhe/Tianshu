// src-react/domains/ai/automation/components/node-run-dialog.tsx
/**
 * 节点运行详情弹框（spec 2026-11-23 §3，Task 5）：拓扑/步骤视图点击节点
 * 打开的居中大检查器——摘要/输入/输出/工具调用/错误五页（空内容页禁用，
 * failed 默认定位错误页）；全文优先 graphRunNode 完整 input/output——
 * runNodes 全轮行放开后（C2 批 Task 3，2026-11-29）每完成态 occurrence
 * 按 (nodeId, round) 命中自己的轮次行（匹配面单份
 * automation/lib/node-run-round），各轮全文独立可查；仅单行遗留形态
 * （A3 前老 run 单行承载末次执行）末次 occurrence 回落同 nodeId 行、
 * 早期轮回落 trace 预览并显示 occurrence 提示，不冒充末轮全文（设计者
 * 裁定 2026-11-23 延续）；多轮节点摘要页显轮次标签；逐区块复制走 W3C
 * 剪贴板 + sonner toast（失败 toast.error
 * common:copyFailed，不留未处理拒绝）；降级注记（fix round 1）——
 * fallback/notifySkipped 摘要页标注（fallback 兼开放错误页展示吞错的
 * code/message），降级过的节点顶部状态徽标旁另标「降级继续」小标记
 * （悬停是本节点的原因）；errorOutput 死信块进输出页且并入复制文本，
 * 键全复用 orchestration.trace 既有文案；截断标注（输出长度上限设计
 * §5.5）——带 truncated 的条目摘要页出灰底提示块（与轨迹视图共用
 * components/trace-truncated-notice；条目取自 trace[occurrence]）；底部上一节点/下一节点/下一
 * 失败节点按 trace 顺序导航。节点行查询复用
 * GraphRunTraceView 同款 queryKey（同 run 缓存共享）。受控组件：
 * occurrence === null 不渲染，onClose/onNavigate 回写父层 occurrence 态
 * （Task 6 由 RunSessionView 集成）。
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, ChevronLeft, ChevronRight, Copy } from "lucide-react";

import type { AutomationRunDetail } from "@tianshu/protocol";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MessageImage } from "@/domains/ai/chat/components/MessageImage";
import type { TraceEntry } from "@/domains/ai/orchestration/components/GraphRunTraceView";
import FallbackNotice from "@/domains/ai/orchestration/components/trace-fallback-notice";
import TruncatedNotice from "@/domains/ai/orchestration/components/trace-truncated-notice";
import { DegradedMarker } from "@/domains/ai/orchestration/components/graph-run-status";
import {
  degradedNodes,
  degradedTooltip,
  isDegradedEntry,
} from "@/domains/ai/orchestration/lib/trace-degrade";
import {
  drillableOccurrenceCount,
  matchNodeRunRow,
  nodeRoundCount,
  occurrenceRound,
} from "../lib/node-run-round";
import { GraphApi } from "@/domains/ai/orchestration/api/orchestration.api";
import { RunStatusBadge } from "./RunSelector";
import { formatDateTime, formatDuration } from "../lib/run-display";

type NodeTab = "summary" | "input" | "output" | "tools" | "error";

const TAB_ORDER: NodeTab[] = ["summary", "input", "output", "tools", "error"];

const TAB_KEYS: Record<NodeTab, string> = {
  summary: "chat:runSession.node.tabs.summary",
  input: "chat:runSession.node.tabs.input",
  output: "chat:runSession.node.tabs.output",
  tools: "chat:runSession.node.tabs.tools",
  error: "chat:runSession.node.tabs.error",
};

/** 向后首个 failed occurrence 下标；无则 null（下一失败节点禁用口径） */
function nextFailedIndex(trace: TraceEntry[], from: number): number | null {
  for (let i = from + 1; i < trace.length; i += 1) {
    if (trace[i].status === "failed") {
      return i;
    }
  }
  return null;
}

/** 复制按钮（逐区块）：写 W3C 剪贴板，成功/失败各自 toast（失败键复用
 * common:copyFailed，先例 use-copy-text.ts），拒绝被捕获不留未处理承诺 */
function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation(["chat", "common"]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("chat:runSession.node.copySuccess"));
    } catch {
      toast.error(t("common:copyFailed"));
    }
  };
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={copy}
      className="shrink-0 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
    >
      <Copy className="h-3.5 w-3.5" />
      {t("chat:runSession.node.copy")}
    </Button>
  );
}

/** 等宽全文 pre（无复制按钮——复制由所在页/区块统一持有） */
function PreBlock({ text }: { text: string }) {
  return (
    <pre className="whitespace-pre-wrap break-all rounded-md bg-muted/40 p-3 font-mono text-xs text-foreground">
      {text}
    </pre>
  );
}

/** 全文区块：右上一枚复制按钮 + 等宽全文（弹框内容区独立滚动） */
function TextBlock({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-end">
        <CopyButton text={text} />
      </div>
      <PreBlock text={text} />
    </div>
  );
}

/** notify 未送达标注（no_channel 无通道 / send_failed 发送失败） */
function NotifySkippedBlock({ reason }: { reason: string }) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="flex flex-col gap-0.5 rounded-md bg-muted/60 p-1.5">
      <p className="text-xs font-medium text-muted-foreground">
        {t("chat:orchestration.trace.notifySkipped")}
      </p>
      <p className="text-xs text-muted-foreground">
        {reason === "no_channel"
          ? t("chat:orchestration.trace.notifySkippedNoChannel")
          : t("chat:orchestration.trace.notifySkippedSendFailed")}
      </p>
    </div>
  );
}

/** 循环死信块（onItemError=continue 的失败项清单，破坏色） */
function DeadLetterBlock({ text }: { text: string }) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="flex flex-col gap-1 rounded-md bg-destructive/5 p-1.5">
      <p className="text-xs font-medium text-destructive">
        {t("chat:orchestration.trace.deadLetter")}
      </p>
      <pre className="whitespace-pre-wrap break-all font-mono text-xs text-destructive/80">
        {text}
      </pre>
    </div>
  );
}

/** 摘要页顶部：状态徽标；这个节点降级过时旁边加「降级继续」小标记（文案是
 *  节点级的，与轨迹行同一把键；悬停是本节点的原因） */
function EntryStatusBadges({ entry }: { entry: TraceEntry }) {
  const { t } = useTranslation(["chat"]);
  return (
    <span className="flex items-center gap-1.5">
      <RunStatusBadge status={entry.status} />
      {isDegradedEntry(entry) && (
        <DegradedMarker
          title={degradedTooltip(degradedNodes([entry]), t)}
          label={t("chat:automation.runs.statusDegraded")}
        />
      )}
    </span>
  );
}

/** 摘要页：状态徽标 + 开始时间 + 耗时 + tokens（有则显示）+ 轮次标签
 * （多轮节点）；降级注记（fallback/notifySkipped）与截断提示块追加标注
 * ——成功节点也可能带降级信息，顶部状态徽标旁另标「降级继续」小标记
 * （EntryStatusBadges） */
function SummaryPanel({
  entry,
  round,
  total,
}: {
  entry: TraceEntry;
  round: number;
  total: number;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <EntryStatusBadges entry={entry} />
        <span className="text-sm text-muted-foreground">
          {formatDateTime(entry.startedAt)}
        </span>
        <span className="text-sm text-muted-foreground">
          {formatDuration(entry.durationMs)}
        </span>
        {entry.tokens && (
          <span className="text-sm text-muted-foreground">
            {t("chat:automation.runs.tokens", {
              in: entry.tokens.promptTokens,
              out: entry.tokens.completionTokens,
            })}
          </span>
        )}
      </div>
      {total > 1 && round > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("chat:orchestration.trace.roundLabel", { current: round, total })}
        </p>
      )}
      {entry.fallback && <FallbackNotice fallback={entry.fallback} />}
      {entry.truncated && <TruncatedNotice />}
      {entry.notifySkipped && (
        <NotifySkippedBlock reason={entry.notifySkipped} />
      )}
    </div>
  );
}

/** 输出页：图片产物走 MessageImage（替代路径文本），否则全文优先、
 * 无节点行回落 outputPreview；循环死信（errorOutput）破坏色追加块，
 * 并入本页复制文本（fix round 1） */
function OutputPanel({
  entry,
  fullOutput,
}: {
  entry: TraceEntry;
  fullOutput?: string | null;
}) {
  const text = fullOutput ?? entry.outputPreview;
  const copyText = [text, entry.errorOutput].filter(Boolean).join("\n\n");
  return (
    <div className="flex flex-col gap-3">
      {copyText && (
        <div className="flex justify-end">
          <CopyButton text={copyText} />
        </div>
      )}
      {entry.outputImage ? (
        <MessageImage imagePath={entry.outputImage} />
      ) : (
        text && <PreBlock text={text} />
      )}
      {entry.errorOutput && <DeadLetterBlock text={entry.errorOutput} />}
    </div>
  );
}

/** 工具页：name + 耗时，ok=false 标红 */
function ToolsPanel({ toolCalls }: { toolCalls: TraceEntry["toolCalls"] }) {
  return (
    <ul className="flex flex-col gap-1">
      {toolCalls?.map((call, index) => (
        <li
          key={`${call.name}-${index}`}
          className={`text-sm ${
            call.ok ? "text-muted-foreground" : "text-destructive"
          }`}
        >
          {call.name} · {formatDuration(call.durationMs)}
        </li>
      ))}
    </ul>
  );
}

/** 错误页：failed 错误全貌（code+toolName/message/detail）；llm 节点
 * fallback 吞错续跑的降级错误也在此可见（success+fallback 时开放本页，
 * fix round 1）；复制文本合并所展示的全部错误来源 */
function ErrorPanel({
  error,
  fallback,
}: {
  error?: TraceEntry["error"];
  fallback?: TraceEntry["fallback"];
}) {
  const heading = error
    ? `${error.code}${error.toolName ? ` · ${error.toolName}` : ""}`
    : "";
  const copyParts: string[] = [];
  if (error) {
    copyParts.push(
      [heading, error.message, error.detail].filter(Boolean).join("\n"),
    );
  }
  if (fallback) {
    copyParts.push(`${fallback.code}: ${fallback.message}`);
  }
  const copyText = copyParts.join("\n\n");
  return (
    <div className="flex flex-col gap-3">
      {copyText && (
        <div className="flex justify-end">
          <CopyButton text={copyText} />
        </div>
      )}
      {error && (
        <div className="flex flex-col gap-2 rounded-md bg-destructive/5 p-3">
          <p className="text-sm font-medium text-destructive">{heading}</p>
          <p className="text-sm text-destructive/80">{error.message}</p>
          {error.detail && (
            <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-background/60 p-2 font-mono text-xs text-foreground/80">
              {error.detail}
            </pre>
          )}
        </div>
      )}
      {fallback && <FallbackNotice fallback={fallback} />}
    </div>
  );
}

export default function NodeRunDialog({
  run,
  trace,
  occurrence,
  onClose,
  onNavigate,
}: {
  run: AutomationRunDetail;
  trace: TraceEntry[];
  /** 当前查看的 occurrence（trace 下标）；null 不渲染 */
  occurrence: number | null;
  onClose: () => void;
  onNavigate: (index: number) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const entry = occurrence !== null ? trace[occurrence] : undefined;
  // 节点行查询：queryKey 与 GraphRunTraceView 相同（同 run 缓存共享），
  // 仅弹框打开时发起
  const { data: nodeRows } = useQuery({
    queryKey: ["orchestration", "runNodes", run.id],
    queryFn: () => GraphApi.runNodes(run.id),
    enabled: occurrence !== null,
    staleTime: Infinity,
  });
  // C2 批 Task 3 全轮行：本 occurrence 按 (nodeId, round) 命中自己的
  // 轮次行（每轮全文独立可查；单行遗留仅末次回落，见 node-run-round）
  const full =
    occurrence !== null && entry
      ? matchNodeRunRow(nodeRows, trace, occurrence)
      : undefined;
  const hasError = entry?.status === "failed" && !!entry.error;
  const tabEnabled: Record<NodeTab, boolean> = {
    summary: true,
    input: !!full?.input,
    output:
      !!entry &&
      (!!entry.outputImage ||
        !!full?.output ||
        !!entry.outputPreview ||
        !!entry.errorOutput),
    tools: !!entry?.toolCalls?.length,
    // fallback 吞错也开放错误页（降级错误可查，默认页仍只随 failed 定位）
    error: hasError || !!entry?.fallback,
  };
  const defaultTab: NodeTab = hasError ? "error" : "summary";
  // Tab 态按 occurrence 分组（渲染期重置，graph-run-detail viewState 先例）：
  // 导航到另一 occurrence 回落该条目默认页（failed → 错误页）
  const [tabState, setTabState] = useState<{
    occurrence: number | null;
    tab: NodeTab;
  }>({ occurrence: null, tab: "summary" });
  if (tabState.occurrence !== occurrence) {
    setTabState({ occurrence, tab: defaultTab });
  }
  if (occurrence === null || !entry) {
    return null;
  }
  const nextFailed = nextFailedIndex(trace, occurrence);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        // 固定高度（检查器主流形态，VS Code/n8n 先例）：高度随 Tab 内容
        // 伸缩时居中弹框上下跳变；固定外框 + 内容区内部滚动，Tab 栏与
        // 底部导航位置稳定
        className="flex h-[75vh] max-w-3xl flex-col gap-0 overflow-hidden border border-border/50 rounded-lg p-0 shadow-lg"
      >
        <DialogHeader className="border-b border-border/50 px-6 py-4">
          <DialogTitle className="truncate pr-8 text-base">
            {entry.name}
          </DialogTitle>
        </DialogHeader>
        <div
          role="tablist"
          className="flex items-center gap-1 border-b border-border/50 px-4"
        >
          {TAB_ORDER.map((tabId) => (
            <button
              key={tabId}
              type="button"
              role="tab"
              aria-selected={tabState.tab === tabId}
              disabled={!tabEnabled[tabId]}
              onClick={() => setTabState({ occurrence, tab: tabId })}
              className={[
                "-mb-px border-b-2 px-3 py-1.5 text-sm transition-colors",
                tabState.tab === tabId
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-primary",
                "disabled:pointer-events-none disabled:opacity-40",
              ].join(" ")}
            >
              {t(TAB_KEYS[tabId])}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          className="min-h-0 flex-1 overflow-y-auto px-6 py-4"
        >
          {!full &&
            nodeRows !== undefined &&
            entry &&
            drillableOccurrenceCount(trace, entry.id) > 1 &&
            // 挂起 occurrence 无轮次（occurrenceRound=0），不渲染轮次注记
            occurrenceRound(trace, occurrence) > 0 && (
              <p className="mb-3 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                {t("chat:runSession.detail.occurrenceNote", {
                  n: occurrenceRound(trace, occurrence),
                })}
              </p>
            )}
          {tabState.tab === "summary" && (
            <SummaryPanel
              entry={entry}
              round={occurrenceRound(trace, occurrence)}
              total={nodeRoundCount(nodeRows, entry.id)}
            />
          )}
          {tabState.tab === "input" && full?.input && (
            <TextBlock text={full.input} />
          )}
          {tabState.tab === "output" && (
            <OutputPanel entry={entry} fullOutput={full?.output} />
          )}
          {tabState.tab === "tools" && (
            <ToolsPanel toolCalls={entry.toolCalls} />
          )}
          {tabState.tab === "error" && (entry.error || entry.fallback) && (
            <ErrorPanel error={entry.error} fallback={entry.fallback} />
          )}
        </div>
        <DialogFooter className="items-center border-t border-border/50 px-6 py-3 sm:justify-between">
          <Button
            variant="outline"
            size="sm"
            disabled={occurrence === 0}
            onClick={() => onNavigate(occurrence - 1)}
            className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            {t("chat:runSession.node.prev")}
          </Button>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={occurrence >= trace.length - 1}
              onClick={() => onNavigate(occurrence + 1)}
              className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            >
              {t("chat:runSession.node.next")}
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={nextFailed === null}
              onClick={() => {
                if (nextFailed !== null) {
                  onNavigate(nextFailed);
                }
              }}
              className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            >
              {t("chat:runSession.node.nextFailed")}
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
