// src-react/domains/ai/orchestration/components/GraphRunTraceView.tsx
/**
 * 图运行节点轨迹时间线(spec §4 三层下钻第二层,Task 14):每节点一行——
 * 状态色点+节点名+耗时+tokens(有则显示);success/failed 行点击展开
 * 详情(开始时间+输出;failed 另含 error.code/message(+toolName)),
 * toolCalls 摘要(ok=false 标红);skipped 行灰、无详情。imageGen 节点
 * trace 带 outputImage(相对数据根)时输出区改渲染 MessageImage 缩略图
 * (复用消息图片链路:IPC 读盘+lightbox+失效降级),替代路径文本。TraceEntry 与
 * electron graph-executor.ts 同构(节点字段为 id 非 nodeId),渲染进程不
 * import 主进程模块,就地镜像类型。
 * 行展开下钻全文(去会话化 2026-10-28):runId 在场(运行历史/弹窗)时按需
 * 经 orchestration:runNodes 拉该 run 的 graphRunNode 节点详情行,命中同
 * nodeId 行则输入/输出区展示完整文本(输入块置于输出区上方);老 run 无
 * 节点行回落 outputPreview 预览。runId 不传(单节点测试等即席场景)维持
 * 纯预览渲染,不发起查询。环图轮次(C3-b 存储,C2 批 Task 3 消费):
 * runNodes 全轮行——每完成态 occurrence 按 (nodeId,round) 命中自己的
 * 轮次行独立钻取(早轮不再黑箱,单行遗留仅末次回落,见
 * automation/lib/node-run-round);×N 徽标=同 nodeId 行数(轮数提示,
 * 纯符号无文案);展开态按 occurrence 下标独立(同 id 多行各自展开)。
 * 挂起审批(A1 批 Task 4):interrupted 条目（approve 节点挂起）展开显
 * 挂起说明（interrupt.summary）；runId 在场且该条目为挂起态时行尾置
 * 「通过/拒绝」决议按钮——决议经 GraphApi.resumeRun(runId, true|false)
 * 挂起恢复（另起新 run，收尾事件自动刷新）。导出 trace（C2 批 Task 4）：
 * runId 在场即显工具栏「导出 trace」按钮——orchestration:exportTrace 落
 * 本机数据根 traces/{runId}.json（OTel span 树；远程态 API 层门控）。
 * 节点内 agent 步骤展开（C2 批 Task 5）：命中轮次行带 steps（通道层
 * T4 切界归属挂行，两事件表批查直挂）时详情区渲染步骤列表——llm 步
 * 模型名+tokens+耗时、tool 步 ok 状态点+工具名+耗时；多 agent 轮按轮
 * 分组显轮标签（单轮平铺不显轮头）；老 run/chat 类/非 llm 节点零事件
 * steps 缺席→不渲染零报错。
 * 降级条目（并行汇合批 4，设计 §8）：success + fallback 的行，行头用降级
 * 色并带「降级继续」小字（判定单源 lib/trace-degrade），展开后的降级提示
 * 块与两处弹窗共用 components/trace-fallback-notice。
 * 截断条目（输出长度上限设计 §5.5）：LLM 节点末轮被长度上限截断的行
 * 仍是 success、行头不变色，但带「输出被截断」小字注记（RowNote——输出
 * 预览可长达 64KB，不逐行展开也找得到这一行），展开后输出预览下方出灰底
 * 提示块（components/trace-truncated-notice，与单节点测试弹窗、节点运行
 * 详情弹窗共用）。
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, ChevronDown, ChevronRight, Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import {
  matchNodeRunRow,
  nodeRoundCount,
  occurrenceRound,
} from "@/domains/ai/automation/lib/node-run-round";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { MessageImage } from "@/domains/ai/chat/components/MessageImage";
import { mapResumeError } from "../lib/run-test-error";
import {
  GraphApi,
  type GraphNodeStepRecord,
  type GraphRunNodeRow,
} from "../api/orchestration.api";
import {
  DOT_CLASSES,
  isDegradedEntry,
  rowTone,
  TEXT_CLASSES,
} from "../lib/trace-degrade";
import FallbackNotice from "./trace-fallback-notice";
import TruncatedNotice from "./trace-truncated-notice";

export interface TraceEntry {
  id: string;
  name: string;
  status: "success" | "failed" | "skipped" | "interrupted";
  startedAt: string;
  durationMs: number;
  tokens?: { promptTokens: number; completionTokens: number };
  error?: {
    code: string;
    message: string;
    toolName?: string;
    /** 失败全貌（完整 stderr/响应体/堆栈，executor 构造点 clip 4KB） */
    detail?: string;
  };
  toolCalls?: Array<{ name: string; ok: boolean; durationMs: number }>;
  outputPreview?: string;
  /** 生成图片（imageGen 产物，相对数据根路径）——展示走 MessageImage */
  outputImage?: string;
  /** 降级继续标记（节点 `onError=defaultValue`——并行汇合批 1 起全部
   *  可执行节点类型），与 executor 同构 */
  fallback?: { code: string; message: string };
  /** 循环节点死信（onItemError=continue 的失败项清单），与 executor 同构 */
  errorOutput?: string;
  /** notify 节点桌面通知未送达标注（改进项 9，无头端运行 server 落）：
   * no_channel 无通道 / send_failed 发送失败；已送达缺省 */
  notifySkipped?: string;
  /** 挂起审批（A1 批 Task 4，与 executor 同构）：approve 节点 interrupt
   * payload——summary 已模板渲染，审批卡展示；决议走恢复通道 */
  interrupt?: { nodeId: string; summary: string };
  /** 输出被长度上限截断（LLM 节点末轮被截断，节点仍 success），与执行核同构 */
  truncated?: boolean;
}

/** graphTrace JSON 列 → 轨迹数组;空/非法容错为空集(老 run 无 trace) */
export function parseTrace(raw: string | undefined): TraceEntry[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TraceEntry[]) : [];
  } catch {
    return [];
  }
}

export default function GraphRunTraceView({
  trace,
  runId,
}: {
  trace: TraceEntry[];
  /** 行展开下钻 graphRunNode 全文（去会话化 2026-10-28）；单节点测试等
   * 即席场景不传——纯预览渲染，不发起查询 */
  runId?: number;
}) {
  const { t } = useTranslation(["chat"]);
  // 展开态按 occurrence 下标（C2 批 Task 3）：同 id 多轮行各自独立展开
  // （旧按 entry.id 共享展开态——多轮同展同收，与每轮独立钻取相悖）
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);
  if (trace.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("chat:orchestration.trace.empty")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {/* 导出 trace 工具栏（C2 批 Task 4）：runId 在场即显（运行历史弹窗
          与任务运行历史两消费面同享）；即席场景（无 runId）不渲染。
          trace 空态走上方 length===0 早返回整表不含工具栏——无条目即无
          可导出内容，按钮随之缺席 */}
      {runId !== undefined && <ExportTraceButton runId={runId} />}
      <ol className="flex flex-col divide-y divide-border/30">
        {trace.map((entry, index) => (
          <TraceRow
            key={`${entry.id}-${index}`}
            entry={entry}
            index={index}
            trace={trace}
            runId={runId}
            expanded={expandedIndex === index}
            onToggle={() =>
              setExpandedIndex(expandedIndex === index ? null : index)
            }
          />
        ))}
      </ol>
    </div>
  );
}

/** 「导出 trace」按钮（C2 批 Task 4）：GraphApi.exportTrace 落本机数据根
 * traces/{runId}.json（OTel span 树）——成功 toast 落盘路径、归属不符
 * （null）toast 无可导出、异常经 mapIpcError。远程态门控在 API 层
 * （rejectOnRemote），点击即本地化报错文案 */
function ExportTraceButton({ runId }: { runId: number }) {
  const { t } = useTranslation(["chat"]);
  const [exporting, setExporting] = useState(false);
  async function handleExport() {
    if (exporting) {
      return;
    }
    setExporting(true);
    try {
      const file = await GraphApi.exportTrace(runId);
      if (file) {
        toast.success(t("chat:orchestration.trace.exported", { path: file }));
      } else {
        toast.error(t("chat:orchestration.trace.exportEmpty"));
      }
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="flex justify-end">
      <Button
        variant="ghost"
        size="sm"
        className="h-6 px-2 text-xs hover:bg-primary-subtle hover:text-primary"
        disabled={exporting}
        aria-label={t("chat:orchestration.trace.export")}
        onClick={(e) => {
          // 工具栏在行列表外，冒泡无行折叠风险；断泡仅防御
          e.stopPropagation();
          void handleExport();
        }}
      >
        <Download className="h-3 w-3" />
        {t("chat:orchestration.trace.export")}
      </Button>
    </div>
  );
}

/** 行头的小字注记：挂起待审批 / 降级继续 / 输出被截断（都不占状态色的位置；
 *  次序挂起 > 降级 > 截断——前两者是状态，截断只是说明） */
function RowNote({ entry }: { entry: TraceEntry }) {
  const { t } = useTranslation(["chat"]);
  const note = rowNoteOf(entry);
  if (note === null) {
    return null;
  }
  const [tone, key] = note;
  return <span className={`text-xs ${tone}`}>{t(key)}</span>;
}

/** 行头注记的色调类名与文案键（RowNote 用）；没有注记 → null */
function rowNoteOf(entry: TraceEntry): [string, string] | null {
  if (entry.status === "interrupted") {
    return ["text-muted-foreground", "chat:orchestration.trace.awaitApproval"];
  }
  if (isDegradedEntry(entry)) {
    return ["text-degraded", "chat:automation.runs.statusDegraded"];
  }
  if (entry.truncated) {
    return ["text-muted-foreground", "chat:orchestration.trace.truncatedRow"];
  }
  return null;
}

function TraceRow({
  entry,
  index,
  trace,
  runId,
  expanded,
  onToggle,
}: {
  entry: TraceEntry;
  /** occurrence 下标（同 id 多轮的轮次定位） */
  index: number;
  trace: TraceEntry[];
  runId?: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation(["chat"]);
  // 节点行查询（去会话化 2026-10-28）：runId 在场（运行历史/弹窗）即拉
  // （非仅展开时——×N 轮次徽标折叠态也要显）；同 run 各行共用查询缓存
  // （queryKey 按 runId，staleTime Infinity 全程一次）；老 run 无节点行
  // 回落 outputPreview
  const { data: nodeRows } = useQuery({
    queryKey: ["orchestration", "runNodes", runId],
    queryFn: () => GraphApi.runNodes(runId!),
    enabled: runId !== undefined,
    staleTime: Infinity,
  });
  // C2 批 Task 3 全轮行：本 occurrence 按 (nodeId, round) 命中自己的
  // 轮次行（早轮独立钻取；单行遗留仅末次回落，见 node-run-round）；
  // ×N 徽标=同 nodeId 行数（轮数提示，纯符号无文案，不走 i18n）
  const full = matchNodeRunRow(nodeRows, trace, index);
  const totalRounds = nodeRoundCount(nodeRows, entry.id);
  const failed = entry.status === "failed";
  // success 有输出预览、failed 有错误详情、interrupted 有挂起说明，都可
  // 下钻；skipped 无内容
  const expandable = entry.status !== "skipped";
  return (
    <li
      className={`py-1.5 ${expandable ? "cursor-pointer" : ""}`}
      onClick={expandable ? onToggle : undefined}
    >
      <div className="flex items-center gap-2 text-sm">
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${DOT_CLASSES[rowTone(entry)]}`}
        />
        <span className={TEXT_CLASSES[rowTone(entry)]}>{entry.name}</span>
        <RowNote entry={entry} />
        {totalRounds > 1 && (
          <span className="text-xs text-muted-foreground">{`×${totalRounds}`}</span>
        )}
        <span className="text-xs text-muted-foreground">
          {formatDuration(entry.durationMs)}
        </span>
        {entry.tokens && (
          <span className="text-xs text-muted-foreground">
            {t("chat:automation.runs.tokens", {
              in: entry.tokens.promptTokens,
              out: entry.tokens.completionTokens,
            })}
          </span>
        )}
        {expandable &&
          (expanded ? (
            <ChevronDown
              className={`h-3.5 w-3.5 ${failed ? "text-destructive" : "text-muted-foreground"}`}
            />
          ) : (
            <ChevronRight
              className={`h-3.5 w-3.5 ${failed ? "text-destructive" : "text-muted-foreground"}`}
            />
          ))}
        {/* 挂起决议按钮（A1 批 Task 4）：行尾不占详情区——点击冒泡已断，
            决议后收尾事件自动刷新运行历史 */}
        {entry.status === "interrupted" && runId !== undefined && (
          <DecisionButtons runId={runId} />
        )}
      </div>
      {expandable && expanded && (
        <TraceDetail
          entry={entry}
          full={full}
          round={occurrenceRound(trace, index)}
          total={totalRounds}
        />
      )}
    </li>
  );
}

/** 挂起审批决议（A1 批 Task 4）：通过/拒绝两键——GraphApi.resumeRun
 * (runId, true|false) 触发挂起恢复（approve 节点按决议走 true/false
 * 分支，另起新 run）；受理 toast 反馈，失败走续跑失败的三路分流（mapResumeError） */
function DecisionButtons({ runId }: { runId: number }) {
  const { t } = useTranslation(["chat"]);
  const [pending, setPending] = useState<boolean | null>(null);
  async function decide(resumePayload: boolean) {
    if (pending !== null) {
      return;
    }
    setPending(resumePayload);
    try {
      await GraphApi.resumeRun(runId, resumePayload);
      toast.success(t("chat:orchestration.trace.decisionSent"));
    } catch (e) {
      toast.error(mapResumeError(e, t));
    } finally {
      setPending(null);
    }
  }
  return (
    <span
      className="ml-auto flex shrink-0 items-center gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
        disabled={pending !== null}
        aria-label={t("chat:orchestration.trace.approve")}
        onClick={() => void decide(true)}
      >
        <Check className="h-3 w-3" />
        {t("chat:orchestration.trace.approve")}
      </Button>
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 hover:bg-primary-subtle hover:text-destructive hover:border-destructive/30"
        disabled={pending !== null}
        aria-label={t("chat:orchestration.trace.reject")}
        onClick={() => void decide(false)}
      >
        <X className="h-3 w-3" />
        {t("chat:orchestration.trace.reject")}
      </Button>
    </span>
  );
}

/** 行展开详情：开始时间 + 轮次标签（多轮节点）+ 输出（graphRunNode
 * 全文优先，老 run 无节点行回落 200 字预览；failed 另含错误码与消息）；
 * full.input 有值时输出区上方追加「输入」块；两类共用 toolCalls 摘要 */
function TraceDetail({
  entry,
  full,
  round,
  total,
}: {
  entry: TraceEntry;
  /** graphRunNode 命中行（本 occurrence 自己的轮次行）；老 run/查询
   * 未及 → undefined 走预览 */
  full?: GraphRunNodeRow;
  /** 本 occurrence 的轮次序数（完成态口径，非完成态 0） */
  round: number;
  /** 同 nodeId 轮数（行数） */
  total: number;
}) {
  const { t } = useTranslation(["chat"]);
  const failed = entry.status === "failed";
  const outputText = full?.output ?? entry.outputPreview;
  return (
    // 详情区整体阻断冒泡：行 onToggle 挂在 li 上，点击/选中区内文本
    // （复制意图）不得触发收起（原缺陷：点详情即折叠，无法复制）；
    // 行头仍为唯一展开/收起触发区
    <div
      onClick={(e) => e.stopPropagation()}
      className={`mt-1 ml-4 flex flex-col gap-1 rounded-md p-2 ${
        failed ? "bg-destructive/5" : "bg-muted/40"
      }`}
    >
      <p className="text-xs text-muted-foreground">
        {formatDateTime(entry.startedAt)}
      </p>
      {total > 1 && full && round > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("chat:orchestration.trace.roundLabel", { current: round, total })}
        </p>
      )}
      {entry.interrupt && (
        <div className="flex flex-col gap-0.5 rounded-md bg-primary-subtle p-1.5">
          <p className="text-xs font-medium text-primary">
            {t("chat:orchestration.trace.awaitApproval")}
          </p>
          <pre className="whitespace-pre-wrap break-all font-mono text-xs text-foreground/80">
            {entry.interrupt.summary}
          </pre>
        </div>
      )}
      {full?.input && (
        <div className="flex flex-col gap-0.5">
          <p className="text-xs font-medium text-muted-foreground">
            {t("chat:orchestration.trace.input")}
          </p>
          <pre className="whitespace-pre-wrap break-all font-mono text-xs text-foreground/80">
            {full.input}
          </pre>
        </div>
      )}
      {entry.outputImage ? (
        <div className="flex flex-col gap-0.5">
          <p className="text-xs font-medium text-muted-foreground">
            {t("chat:orchestration.trace.output")}
          </p>
          {/* 点 chip 开 lightbox：详情区根 div 已阻断冒泡防行折叠
              （chip 与行展开点击互斥） */}
          <MessageImage imagePath={entry.outputImage} />
        </div>
      ) : (
        outputText && (
          <div className="flex flex-col gap-0.5">
            <p className="text-xs font-medium text-muted-foreground">
              {full?.output
                ? t("chat:orchestration.trace.outputFull")
                : t("chat:orchestration.trace.output")}
            </p>
            <pre className="whitespace-pre-wrap break-all font-mono text-xs text-foreground">
              {outputText}
            </pre>
          </div>
        )
      )}
      {entry.truncated && <TruncatedNotice />}
      {entry.fallback && <FallbackNotice fallback={entry.fallback} />}
      {entry.errorOutput && (
        <div className="flex flex-col gap-0.5 rounded-md bg-destructive/5 p-1.5">
          <p className="text-xs font-medium text-destructive">
            {t("chat:orchestration.trace.deadLetter")}
          </p>
          <pre className="whitespace-pre-wrap break-all font-mono text-xs text-destructive/80">
            {entry.errorOutput}
          </pre>
        </div>
      )}
      {entry.notifySkipped && (
        <div className="flex flex-col gap-0.5 rounded-md bg-muted/60 p-1.5">
          <p className="text-xs font-medium text-muted-foreground">
            {t("chat:orchestration.trace.notifySkipped")}
          </p>
          <p className="text-xs text-muted-foreground">
            {entry.notifySkipped === "no_channel"
              ? t("chat:orchestration.trace.notifySkippedNoChannel")
              : t("chat:orchestration.trace.notifySkippedSendFailed")}
          </p>
        </div>
      )}
      {failed && (
        <>
          <p className="text-xs font-medium text-destructive">
            {entry.error?.code}
            {entry.error?.toolName ? ` · ${entry.error.toolName}` : ""}
          </p>
          <p className="text-xs text-destructive/80">{entry.error?.message}</p>
          {entry.error?.detail && (
            <div className="flex flex-col gap-0.5">
              <p className="text-xs font-medium text-muted-foreground">
                {t("chat:orchestration.trace.errorDetail")}
              </p>
              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-destructive/5 p-1.5 font-mono text-xs text-foreground/80">
                {entry.error.detail}
              </pre>
            </div>
          )}
        </>
      )}
      {/* 节点内 agent 步骤（C2 批 Task 5）：命中轮次行 steps 在场才渲染
          （老 run/chat 类/非 llm 节点零事件缺席→零报错回落纯预览） */}
      {full?.steps && full.steps.length > 0 && (
        <NodeStepList steps={full.steps} />
      )}
      {entry.toolCalls && entry.toolCalls.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <p className="text-xs text-muted-foreground">
            {t("chat:orchestration.trace.toolCalls")}
          </p>
          <ul className="flex flex-col gap-0.5">
            {entry.toolCalls.map((call) => (
              <li
                key={call.name}
                className={`text-xs ${
                  call.ok ? "text-muted-foreground" : "text-destructive"
                }`}
              >
                {call.name} · {formatDuration(call.durationMs)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** 步骤按 agent 轮分组（C2 批 Task 5）：steps 已按 (createdAt, llm 先,
 * 行 id) 排序、实例内 nodeRound 严格递增——相邻 nodeRound 即成组；单轮
 * 平铺不显轮头（「多轮按轮分组」口径，单轮无轮标签噪音） */
function groupStepsByRound(
  steps: GraphNodeStepRecord[],
): Array<{ round: number; items: GraphNodeStepRecord[] }> {
  const groups: Array<{ round: number; items: GraphNodeStepRecord[] }> = [];
  for (const step of steps) {
    const last = groups[groups.length - 1];
    if (last && last.round === step.nodeRound) {
      last.items.push(step);
    } else {
      groups.push({ round: step.nodeRound, items: [step] });
    }
  }
  return groups;
}

/** 节点内 agent 步骤列表（C2 批 Task 5）：数据面为通道层 T4 切界归属
 * 挂行的 steps（与 OTel 导出同款规则单源——展示/导出永不冲突）；llm 步
 * 模型名（未命中回落 #id）+tokens+耗时，tool 步 ok 状态点（主题变量
 * bg-primary/bg-destructive，DOT_CLASSES 先例）+工具名+耗时（失败步
 * 整行标红，toolCalls 摘要 ok=false 先例对齐） */
function NodeStepList({ steps }: { steps: GraphNodeStepRecord[] }) {
  const { t } = useTranslation(["chat"]);
  const groups = groupStepsByRound(steps);
  const renderItem = (step: GraphNodeStepRecord, i: number) =>
    step.kind === "llm" ? (
      <p
        key={`llm-${i}`}
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
      >
        <span className="text-foreground/80">
          {/* || 而非 ??：modelName 空串同未命中（回落 #id/未知模型） */}
          {step.modelName ||
            (step.modelId != null ? `#${step.modelId}` : null) ||
            t("chat:orchestration.trace.unknownModel")}
        </span>
        <span>
          {t("chat:automation.runs.tokens", {
            in: step.promptTokens ?? 0,
            out: step.completionTokens ?? 0,
          })}
        </span>
        {step.durationMs != null && (
          <span>{formatDuration(step.durationMs)}</span>
        )}
      </p>
    ) : (
      <p
        key={`tool-${i}`}
        className={`flex items-center gap-1.5 text-xs ${
          step.ok ? "text-muted-foreground" : "text-destructive"
        }`}
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            step.ok ? "bg-primary" : "bg-destructive"
          }`}
        />
        <span>{step.toolName}</span>
        {step.durationMs != null && (
          <span>{formatDuration(step.durationMs)}</span>
        )}
      </p>
    );
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-xs font-medium text-muted-foreground">
        {t("chat:orchestration.trace.agentSteps")}
      </p>
      {groups.length > 1
        ? groups.map((group, gi) => (
            <div
              // 组序号键（同轮非相邻分组防御——round 作键会同轮重复）
              key={`round-${gi}`}
              className="ml-2 flex flex-col gap-0.5 border-l border-border/50 pl-2"
            >
              <p className="text-xs font-medium text-muted-foreground">
                {t("chat:orchestration.trace.stepRoundLabel", {
                  round: group.round,
                })}
              </p>
              {group.items.map(renderItem)}
            </div>
          ))
        : (groups[0]?.items ?? []).map(renderItem)}
    </div>
  );
}
