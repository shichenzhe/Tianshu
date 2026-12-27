// src-react/domains/ai/orchestration/components/GraphEditCard.tsx
/**
 * 图 AI 消息级回执卡片（spec「变更清单卡片」+ 自动应用模式）：
 * 渲染在 assistant 消息下方（ChatPane renderMessageExtra 插槽）。
 * 生命周期：解析消息文本 → 应用判定（lib/graph-ai-apply：构造候选图 →
 * normalizeGraph + validateGraph 校验链 → 交给编辑器应用进画布并保存）。
 * - 应用成功：转为「回执」——改动条目 + 保存结果 + 撤销入口；
 * - 没应用成（输出被截断 / JSON 不是变更单 / 没过校验 / 应用报错）：说明
 *   原因，并自动带提示让模型重做一次（onRetry）；这一回合已经重做过就
 *   说明并留手动入口。模型只是在举例（JSON 不是在写变更单）时不自动重做，
 *   交给用户决定；
 * - 已有图上的整图替换会换掉一半以上节点时不自动应用，出「应用并保存」
 *   等用户点；
 * - 保存撞上版本冲突：说明没能保存，留「让 AI 以最新的图为基准重做」。
 * 只有本轮新生成的回复才自动应用（早于本轮会话起点的历史消息绝不改
 * 当前画布——持久会话重开/翻页重挂载时的数据损坏防线），也不为它重做。
 * 处理进度（应用过 / 自动重做过 / 撤销过 / 提示过）记在卡片之外的处理
 * 记忆里（memo / onMemoChange，见 lib/graph-ai-receipts）：面板重挂载后
 * 同一条回复不再应用第二次、同一回合不再自动重做第二次。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  CheckCircle2,
  Info,
  Link2,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Unlink,
  XCircle,
} from "lucide-react";

import type { MessageRecord } from "@/domains/ai/api/session.api";
import {
  truncatedMarkOfJson,
  type TruncatedMark,
} from "@/domains/ai/chat/lib/truncated-notice";
import type { GraphJson } from "@/domains/ai/orchestration/api/graph.schema";
import {
  buildRetryHint,
  diagnoseGraphEditFailure,
  extractGraphEdit,
  extractTextOfMessage,
  type GraphEditExtraction,
  type GraphEditFailure,
  type TFunc,
} from "@/domains/ai/orchestration/lib/graph-ai-context";
import {
  attemptGraphEdit,
  currentGraphOf,
  fullReplaceKept,
  fullReplaceNeedsConfirm,
  retryPlanOf,
  type GraphApplyAttempt,
  type GraphApplyFailure,
  type GraphRetryPlan,
} from "@/domains/ai/orchestration/lib/graph-ai-apply";
import {
  EMPTY_REPLY_MEMO,
  type GraphAiReplyMemo,
  type RetryNote,
} from "@/domains/ai/orchestration/lib/graph-ai-receipts";
import type {
  GraphApplyResult,
  GraphOp,
} from "@/domains/ai/orchestration/lib/graph-ai-ops";
import {
  emptyGraph,
  localizeGraphIssue,
} from "@/domains/ai/orchestration/lib/graph-editor-model";
import type { GraphRetryOutcome } from "../hooks/use-graph-ai-retry";

const AI_KEY = "chat:orchestration.editor.ai";

const CARD_CLASS =
  "mt-2 rounded-lg border border-border/50 bg-primary-subtle/40 px-3 py-2 text-xs";

const SMALL_BUTTON =
  "inline-flex items-center gap-1 rounded border border-border/50 px-2 py-0.5 text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-40";

type Editable = NonNullable<GraphEditExtraction>;
type AppliedAttempt = Extract<GraphApplyAttempt, { kind: "applied" }>;
type UnsavedResult = Extract<GraphApplyResult, { kind: "unsaved" }>;
/** 实例里的处理进度：有值以实例为准，没值回落到处理记忆 */
type Progress = Pick<
  GraphAiReplyMemo,
  "attempt" | "undone" | "retryNote" | "autoTried"
>;

/** 回执撤销可用性：应用后画布未被再改（canonicalJson 相等）才可撤销——
 *  否则撤销回退的是用户后续手改而非 AI 应用 */
export function canUndoReceipt(
  appliedAtJson: string,
  currentJson: string,
): boolean {
  return appliedAtJson === currentJson;
}

/** 消息是否本轮新生成（5s 容差吸收序列化/时钟抖动） */
function isFreshMessage(createdAt: string, autoApplyAfter: number): boolean {
  const ts = Date.parse(createdAt);
  return Number.isFinite(ts) && ts >= autoApplyAfter - 5_000;
}

interface GraphEditCardProps {
  message: MessageRecord;
  /** 当前画布 canonicalJson（卡片据此构造候选图与撤销可用性） */
  graphJson: string;
  /** 本轮会话起点（epoch ms）：早于该时刻的历史消息只展示不自动应用 */
  autoApplyAfter: number;
  /** 新建图（库里还没有这一行）：应用只落画布，整图替换不需要确认 */
  isNew?: boolean;
  /** 这一回合已经让模型重做过——不再自动重做，回执说明并留手动入口 */
  retried: boolean;
  /** 这条回复的处理记忆：面板重挂载时原样传回（见 lib/graph-ai-receipts） */
  memo?: GraphAiReplyMemo;
  onMemoChange?: (patch: Partial<GraphAiReplyMemo>) => void;
  onApplyOps: (ops: GraphOp[]) => Promise<GraphApplyResult>;
  onApplyFull: (json: GraphJson) => Promise<GraphApplyResult>;
  /** 撤销本次应用：画布回退到应用前的图并保存 */
  onUndo: (beforeJson: string) => Promise<GraphApplyResult>;
  /** 让模型重做这一轮（带一句只进重做那一轮的提示）。缺省 = 没接重做，
   *  失败卡片只给追问提示 */
  onRetry?: (
    hint: string,
    opts: { manual: boolean },
  ) => Promise<GraphRetryOutcome>;
}

/** 本条回复的改动解析 */
type ParsedReply =
  | { kind: "edit"; extraction: Editable }
  | { kind: "unparsed"; failure: GraphEditFailure }
  | { kind: "none" };

function useParsedReply(message: MessageRecord): ParsedReply {
  const text = useMemo(
    () => extractTextOfMessage(message.blocks),
    [message.blocks],
  );
  return useMemo<ParsedReply>(() => {
    const extraction = extractGraphEdit(text);
    if (extraction) return { kind: "edit", extraction };
    const failure = diagnoseGraphEditFailure(text);
    return failure ? { kind: "unparsed", failure } : { kind: "none" };
  }, [text]);
}

/** 实例内的处理进度：初值取处理记忆。渲染值取「实例 state ?? 记忆」——
 *  应用在途时卸载又挂载，旧实例把结果写进记忆，新实例的 state 还是空的，
 *  下一次渲染要从记忆里读 */
function useProgress(memo: GraphAiReplyMemo) {
  const [attempt, setAttempt] = useState(memo.attempt);
  const [undone, setUndone] = useState(memo.undone);
  const [retryNote, setRetryNote] = useState<RetryNote | null>(memo.retryNote);
  const [autoTried, setAutoTried] = useState(memo.autoTried);
  const progress: Progress = {
    attempt: attempt ?? memo.attempt,
    undone: undone ?? memo.undone,
    retryNote: retryNote ?? memo.retryNote,
    autoTried: autoTried || memo.autoTried,
  };
  return { progress, setAttempt, setUndone, setRetryNote, setAutoTried };
}

/** 进度变化写回处理记忆（与记忆一致时不写：没处理过的回复不留条目） */
function useMemoWriteBack(
  progress: Progress,
  memo: GraphAiReplyMemo,
  onMemoChange: GraphEditCardProps["onMemoChange"],
): void {
  const { attempt, undone, retryNote, autoTried } = progress;
  useEffect(() => {
    if (
      attempt === memo.attempt &&
      undone === memo.undone &&
      retryNote === memo.retryNote &&
      autoTried === memo.autoTried
    ) {
      return;
    }
    onMemoChange?.({ attempt, undone, retryNote, autoTried });
  }, [
    attempt,
    undone,
    retryNote,
    autoTried,
    memo.attempt,
    memo.undone,
    memo.retryNote,
    memo.autoTried,
    onMemoChange,
  ]);
}

/** 卡片外的处理记忆在卡片内的落点 */
function useReplyMemo(props: GraphEditCardProps) {
  const memo = props.memo ?? EMPTY_REPLY_MEMO;
  const onMemoChange = props.onMemoChange;
  const state = useProgress(memo);
  const notifiedRef = useRef(memo.notified);
  const isNotified = useCallback(() => notifiedRef.current, []);
  const markNotified = useCallback(() => {
    notifiedRef.current = true;
    onMemoChange?.({ notified: true });
  }, [onMemoChange]);
  useMemoWriteBack(state.progress, memo, onMemoChange);
  return {
    ...state.progress,
    setAttempt: state.setAttempt,
    setUndone: state.setUndone,
    setRetryNote: state.setRetryNote,
    setAutoTried: state.setAutoTried,
    started: memo.started,
    confirmRequired: memo.confirmRequired === true,
    isNotified,
    markNotified,
  };
}

type MemoApi = ReturnType<typeof useReplyMemo>;

/** 应用成功后的统一反馈：落库 / 只到画布各一条；保存出错或撞上冲突时不出
 *  成功 toast（原因在回执上，冲突由编辑器侧提示） */
function announceApplied(result: GraphApplyAttempt, t: TFunc): void {
  if (result.kind !== "applied") return;
  const save = result.save;
  if (
    save.kind === "unsaved" &&
    (save.reason === "error" || save.reason === "conflict")
  ) {
    return;
  }
  toast.success(
    t(save.kind === "saved" ? `${AI_KEY}.applySaved` : `${AI_KEY}.applyOk`),
  );
}

/** 应用（单次守卫）：auto 为真时自动发起一次；需要确认的整图替换等用户
 *  点了再发起。结果同时写实例 state 与处理记忆——卡片在途被卸载时只有
 *  记忆接得住 */
function useApplyOnce(args: {
  extraction: Editable | null;
  auto: boolean;
  props: GraphEditCardProps;
  memo: MemoApi;
}) {
  const { t } = useTranslation(["chat"]);
  const { extraction, auto, props, memo } = args;
  const { graphJson, onApplyOps, onApplyFull, onMemoChange } = props;
  const { setAttempt } = memo;
  const [applying, setApplying] = useState(false);
  // 已为这条回复发起过应用 = 记忆里记着「已发起」或已有应用结果（后者
  // 兜底：写回只带结果的路径丢了前者时也不重复应用）
  const ranRef = useRef(
    props.memo?.started === true || (props.memo?.attempt ?? null) !== null,
  );
  const run = useCallback(async () => {
    if (ranRef.current || !extraction) return;
    ranRef.current = true;
    onMemoChange?.({ started: true });
    setApplying(true);
    const result = await attemptGraphEdit(
      extraction,
      graphJson,
      { onApplyOps, onApplyFull },
      t,
    );
    setApplying(false);
    setAttempt(result);
    onMemoChange?.({ attempt: result });
    announceApplied(result, t);
  }, [
    extraction,
    graphJson,
    onApplyOps,
    onApplyFull,
    onMemoChange,
    setAttempt,
    t,
  ]);
  useEffect(() => {
    if (auto) void run();
  }, [auto, run]);
  return { applying, run };
}

/** 整图替换的结构门：已有图上换掉一半以上节点才要确认 */
function confirmGateOf(
  parsed: ParsedReply,
  props: GraphEditCardProps,
): { required: boolean; current: number; kept: number } {
  if (parsed.kind !== "edit" || parsed.extraction.kind !== "full") {
    return { required: false, current: 0, kept: 0 };
  }
  const { json } = parsed.extraction;
  const current = currentGraphOf(props.graphJson) ?? emptyGraph();
  return {
    required: fullReplaceNeedsConfirm(current, json, Boolean(props.isNew)),
    current: current.nodes.length,
    kept: fullReplaceKept(current, json),
  };
}

/** 整图替换的结构门：按回复到达时的画布判一次，判过「要确认」就记进
 *  处理记忆——卡片重挂载不按当时的画布重判（放宽会让等确认的替换变成
 *  自动应用） */
function useConfirmGate(
  parsed: ParsedReply,
  props: GraphEditCardProps,
  memo: Pick<GraphAiReplyMemo, "confirmRequired">,
  onMemoChange: GraphEditCardProps["onMemoChange"],
) {
  const [gate] = useState(() => {
    const computed = confirmGateOf(parsed, props);
    return memo.confirmRequired ? { ...computed, required: true } : computed;
  });
  const recorded = memo.confirmRequired === true;
  useEffect(() => {
    if (gate.required && !recorded) onMemoChange?.({ confirmRequired: true });
  }, [gate.required, recorded, onMemoChange]);
  const [confirmed, setConfirmed] = useState(false);
  const confirm = useCallback(() => setConfirmed(true), []);
  return { ...gate, confirmed, confirm };
}

/** 撤销（防重入）：把应用前的图交给编辑器还原并保存。结果直接写处理
 *  记忆（不靠挂载期间的写回）：保存并重载期间卡片可能已被卸载 */
function useUndo(
  attempt: GraphApplyAttempt | null,
  onUndo: GraphEditCardProps["onUndo"],
  setUndone: MemoApi["setUndone"],
  onMemoChange: GraphEditCardProps["onMemoChange"],
): () => Promise<void> {
  const undoingRef = useRef(false);
  return useCallback(async () => {
    if (attempt?.kind !== "applied" || undoingRef.current) return;
    undoingRef.current = true;
    try {
      const result = await onUndo(attempt.beforeJson);
      onMemoChange?.({ undone: result });
      setUndone(result);
    } finally {
      undoingRef.current = false;
    }
  }, [attempt, onUndo, setUndone, onMemoChange]);
}

/** 自动重做没发起成（或被拒）时卡片上的说明 */
function noteOf(outcome: GraphRetryOutcome): RetryNote | null {
  if (outcome === "started") return null;
  if (outcome === "busy") return "busy";
  if (outcome === "failed") return "failed";
  if (outcome === "stale" || outcome === "unavailable") return "unavailable";
  return "exhausted";
}

function isConflictSave(save: GraphApplyResult): boolean {
  return save.kind === "unsaved" && save.reason === "conflict";
}

/** 没应用成时的结果：保存撞上版本冲突、应用判定的失败态，或回复里没有
 *  可识别的变更单 */
function failureOf(
  attempt: GraphApplyAttempt | null,
  parsed: ParsedReply,
): GraphApplyFailure | null {
  if (attempt) {
    if (attempt.kind !== "applied") return attempt;
    return isConflictSave(attempt.save) ? { kind: "conflict" } : null;
  }
  return parsed.kind === "unparsed"
    ? { kind: "unparsed", failure: parsed.failure }
    : null;
}

/** 这次的失败值不值得弹 toast：举例用的 JSON 不算失败；冲突由编辑器侧
 *  提示过 */
function toastWorthy(failure: GraphApplyFailure): boolean {
  if (failure.kind === "conflict") return false;
  if (failure.kind === "unparsed") {
    return failure.failure.reason === "truncated" || failure.failure.editIntent;
  }
  return true;
}

/** 没应用成之后的处置：让模型重做（自动至多一次，其余手动）。不归本次
 *  打开处理的回复（live = false）没有失败态——不为它重做、不提示 */
function useRecovery(
  props: GraphEditCardProps,
  parsed: ParsedReply,
  memo: Pick<
    MemoApi,
    "attempt" | "retryNote" | "autoTried" | "setRetryNote" | "setAutoTried"
  >,
  live: boolean,
  t: TFunc,
) {
  const { attempt, setRetryNote, setAutoTried } = memo;
  const { onRetry, onMemoChange } = props;
  const failure = useMemo(
    () => (live ? failureOf(attempt, parsed) : null),
    [live, attempt, parsed],
  );
  const plan = useMemo(
    () => (failure ? retryPlanOf(failure, t) : null),
    [failure, t],
  );

  const askRetry = useCallback(
    async (manual: boolean): Promise<void> => {
      if (!plan || !onRetry) return;
      let outcome: GraphRetryOutcome;
      try {
        outcome = await onRetry(buildRetryHint(t, plan.reason, plan.detail), {
          manual,
        });
      } catch {
        outcome = "failed";
      }
      // 说明直接写处理记忆：这一轮常持续十几秒，结果出来时卡片可能已被
      // 卸载（面板在 JSON 模式下）——只落在实例上的话重挂载后卡片没有文字
      const note = noteOf(outcome);
      onMemoChange?.({ retryNote: note });
      setRetryNote(note);
    },
    [plan, onRetry, t, setRetryNote, onMemoChange],
  );

  // 自动重做（单次守卫）：已重做过 / 已为这条回复试过 / 没接重做 / 模型
  // 只是在举例 → 不发起
  const autoRetryable = Boolean(
    plan?.auto && onRetry && !props.retried && !memo.autoTried,
  );
  const askedRef = useRef(false);
  useEffect(() => {
    if (!autoRetryable || askedRef.current) return;
    askedRef.current = true;
    setAutoTried(true);
    onMemoChange?.({ autoTried: true });
    void askRetry(false);
  }, [autoRetryable, askRetry, setAutoTried, onMemoChange]);

  return {
    failure,
    plan,
    /** 这一回合确实重做过（面板按回合记账）。autoTried 只说明「为这条
     *  回复试过」——重做可能在途或被拒，不能拿它说「已重做过」 */
    retried: props.retried,
    askRetry,
    /** 重做在途（正在发起，或发起结果不得而知）：失败是暂时的，先不当
     *  最终态提示 */
    autoPending: autoRetryable || (memo.autoTried && memo.retryNote === null),
  };
}

/** 卡片的全部状态：应用 → 失败时重做 → 撤销。live = 这条回复归本次打开
 *  处理：本轮新生成，或处理记忆里记着已为它发起过应用 */
function useEditFlow(props: GraphEditCardProps, parsed: ParsedReply) {
  const { t } = useTranslation(["chat"]);
  const memo = useReplyMemo(props);
  const gate = useConfirmGate(parsed, props, memo, props.onMemoChange);
  const fresh = isFreshMessage(props.message.createdAt, props.autoApplyAfter);
  const live = fresh || memo.started;
  const apply = useApplyOnce({
    extraction: parsed.kind === "edit" ? parsed.extraction : null,
    auto: live && (!gate.required || gate.confirmed),
    props,
    memo,
  });
  const recovery = useRecovery(props, parsed, memo, live, t);
  const undo = useUndo(
    memo.attempt,
    props.onUndo,
    memo.setUndone,
    props.onMemoChange,
  );
  return {
    ...memo,
    ...recovery,
    live,
    gateRequired: gate.required,
    gateCounts: { current: gate.current, kept: gate.kept },
    applying: apply.applying,
    confirm: gate.confirm,
    undo,
  };
}

type Flow = ReturnType<typeof useEditFlow>;

/** 没应用成的最终态弹一条 toast（面板收起 / 切在属性页时卡片看不见）。
 *  自动重做在途不弹；举例用的 JSON、冲突（编辑器侧已提示）、重做没发
 *  出去（发起处已弹错误）都不弹；弹过的记在处理记忆里，重挂载不重复弹。
 *  「弹过」在 effect 里现读（不用渲染值）：StrictMode 下 effect 双跑不重复弹 */
function useFailureToast(args: {
  failure: GraphApplyFailure | null;
  autoPending: boolean;
  note: RetryNote | null;
  isNotified: () => boolean;
  markNotified: () => void;
}): void {
  const { t } = useTranslation(["chat"]);
  const { failure, autoPending, note, isNotified, markNotified } = args;
  useEffect(() => {
    if (
      !failure ||
      !toastWorthy(failure) ||
      autoPending ||
      note === "failed" ||
      isNotified()
    ) {
      return;
    }
    markNotified();
    toast.error(t(`${AI_KEY}.applyFailedToast`));
  }, [failure, autoPending, note, isNotified, markNotified, t]);
}
/** 变更条目的人类可读标签（ops 逐条；full 单条汇总） */
function itemLabels(
  extraction: Editable,
  graphJson: string,
  t: TFunc,
): string[] {
  if (extraction.kind === "full") {
    return [
      t(`${AI_KEY}.itemFullReplace`, {
        nodes: extraction.json.nodes.length,
        edges: extraction.json.edges.length,
      }),
    ];
  }
  const current = currentGraphOf(graphJson);
  return extraction.changeSet.ops.map((op) => {
    switch (op.op) {
      case "addNode":
        return t(`${AI_KEY}.itemAddNode`, {
          id: op.node.id,
          kind: op.node.kind,
        });
      case "updateNode":
        return t(`${AI_KEY}.itemUpdateNode`, { id: op.id });
      case "removeNode": {
        const cascade =
          current?.edges.filter((e) => e.from === op.id || e.to === op.id)
            .length ?? 0;
        return cascade > 0
          ? t(`${AI_KEY}.itemRemoveNodeCascade`, {
              id: op.id,
              count: cascade,
            })
          : t(`${AI_KEY}.itemRemoveNode`, { id: op.id });
      }
      case "renameNode":
        return t(`${AI_KEY}.itemRenameNode`, { from: op.from, to: op.to });
      case "addEdge":
        return t(`${AI_KEY}.itemAddEdge`, {
          from: op.edge.from,
          to: op.edge.to,
        });
      case "removeEdge":
        return t(`${AI_KEY}.itemRemoveEdge`, { from: op.from, to: op.to });
    }
  });
}

/** 逐项图标：ops 按操作类型；full 恒 Replace（用 Pencil 兜底位） */
function OpIcon({
  extraction,
  index,
}: {
  extraction: Editable;
  index: number;
}) {
  if (extraction.kind === "full")
    return <Pencil className="h-3 w-3 shrink-0" />;
  const op = extraction.changeSet.ops[index];
  switch (op.op) {
    case "addNode":
      return <Plus className="h-3 w-3 shrink-0" />;
    case "updateNode":
      return <Pencil className="h-3 w-3 shrink-0" />;
    case "removeNode":
      return <Trash2 className="h-3 w-3 shrink-0" />;
    case "renameNode":
      return <Pencil className="h-3 w-3 shrink-0" />;
    case "addEdge":
      return <Link2 className="h-3 w-3 shrink-0" />;
    case "removeEdge":
      return <Unlink className="h-3 w-3 shrink-0" />;
  }
}

function OpList({
  extraction,
  graphJson,
}: {
  extraction: Editable;
  graphJson: string;
}) {
  const { t } = useTranslation(["chat"]);
  const labels = itemLabels(extraction, graphJson, t);
  return (
    <ul className="mt-1.5 space-y-0.5 text-muted-foreground">
      {labels.map((label, index) => (
        <li key={index} className="flex items-center gap-1.5">
          <OpIcon extraction={extraction} index={index} />
          <span className="break-all">{label}</span>
        </li>
      ))}
    </ul>
  );
}

function CardTitle({
  tone = "bad",
  children,
}: {
  /** neutral = 既不是成功也不是失败的说明（举例用的 JSON、等用户确认） */
  tone?: "ok" | "neutral" | "bad";
  children: ReactNode;
}) {
  const icon =
    tone === "ok" ? (
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
    ) : tone === "neutral" ? (
      <Info className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    ) : (
      <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
    );
  return (
    <div className="flex items-center gap-1.5">
      {icon}
      <span
        className={`font-medium ${tone === "bad" ? "text-destructive" : "text-foreground"}`}
      >
        {children}
      </span>
    </div>
  );
}

interface UnsavedNoteSpec {
  key: string;
  /** true = 出错（红字）；false = 待办提示（灰字） */
  bad?: boolean;
  message?: string;
}

/** 「只到画布、没写进工作流」的说明：按原因与场景（undone = 撤销时的
 *  保存）出文案；冲突时应用侧的说明归冲突回执，这里只管撤销侧 */
function unsavedNote(
  save: UnsavedResult,
  undone: boolean,
): UnsavedNoteSpec | null {
  if (save.reason === "conflict") {
    return undone ? { key: "undoConflictHint", bad: true } : null;
  }
  if (save.reason === "error") {
    return {
      key: undone ? "receiptUndoSaveFailed" : "receiptSaveFailed",
      bad: true,
      message: save.message ?? "",
    };
  }
  // 撤销侧：画布已经回退，没写进工作流的原因另说——不说「改动已记在
  // 画布上」（那是应用侧的话，对撤销讲不通）
  if (save.reason === "unnamed") {
    return { key: undone ? "undoUnnamedHint" : "unnamedHint" };
  }
  if (save.reason === "draft" && undone) return { key: "undoDraftHint" };
  return { key: undone ? "undoUnsavedHint" : "receiptDraftHint" };
}

function UnsavedNote({
  save,
  undone,
}: {
  save: GraphApplyResult;
  undone?: boolean;
}) {
  const { t } = useTranslation(["chat"]);
  if (save.kind !== "unsaved") return null;
  const note = unsavedNote(save, Boolean(undone));
  if (!note) return null;
  const text =
    note.message !== undefined
      ? t(`${AI_KEY}.${note.key}`, { message: note.message })
      : t(`${AI_KEY}.${note.key}`);
  return (
    <p
      className={`mt-1 ${note.bad ? "text-destructive" : "text-muted-foreground"}`}
    >
      {text}
    </p>
  );
}

function AppliedReceipt({
  attempt,
  extraction,
  graphJson,
  onUndo,
}: {
  attempt: AppliedAttempt;
  extraction: Editable;
  graphJson: string;
  onUndo: () => Promise<void>;
}) {
  const { t } = useTranslation(["chat"]);
  const saved = attempt.save.kind === "saved";
  return (
    <>
      <CardTitle tone="ok">
        {t(`${AI_KEY}.${saved ? "receiptSaved" : "receiptApplied"}`)}
      </CardTitle>
      <OpList extraction={extraction} graphJson={graphJson} />
      <UnsavedNote save={attempt.save} />
      <button
        type="button"
        disabled={!canUndoReceipt(attempt.appliedJson, graphJson)}
        onClick={() => void onUndo()}
        className={`mt-1.5 ${SMALL_BUTTON}`}
      >
        <RotateCcw className="h-3 w-3" />
        {t(`${AI_KEY}.receiptUndo`)}
      </button>
    </>
  );
}

/** 撤销撞上版本冲突时画布没有回退（已重载为最新版本），不能说「已撤销」 */
function undoneTitleKey(result: GraphApplyResult): string {
  if (result.kind === "saved") return "receiptUndoneSaved";
  return isConflictSave(result) ? "undoConflictTitle" : "receiptUndone";
}

function UndoneReceipt({ result }: { result: GraphApplyResult }) {
  const { t } = useTranslation(["chat"]);
  const conflicted = isConflictSave(result);
  return (
    <>
      <CardTitle tone={conflicted ? "bad" : "ok"}>
        {t(`${AI_KEY}.${undoneTitleKey(result)}`)}
      </CardTitle>
      <UnsavedNote save={result} undone />
    </>
  );
}

/** 保存撞上版本冲突：编辑器已重载最新版本，这次改动没有写入、也不在
 *  画布上——所以没有撤销入口；重做以最新的图为基准，不自动发起 */
function ConflictReceipt({
  extraction,
  graphJson,
  retry,
}: {
  extraction: Editable;
  graphJson: string;
  retry: RetrySectionProps;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <CardTitle>{t(`${AI_KEY}.conflictTitle`)}</CardTitle>
      <p className="mt-1 text-muted-foreground">
        {t(`${AI_KEY}.conflictBody`)}
      </p>
      <OpList extraction={extraction} graphJson={graphJson} />
      <RetrySection {...retry} />
    </>
  );
}

/** 失败原因逐行：校验问题 / 应用错误 / 画布本身解析不了 */
function FailureLines({
  attempt,
  t,
}: {
  attempt: Exclude<
    GraphApplyAttempt,
    { kind: "applied" } | { kind: "currentUnparseable" }
  >;
  t: TFunc;
}) {
  if (attempt.kind === "failed") {
    return <p className="text-destructive">· {attempt.message}</p>;
  }
  if (attempt.issues.length === 0) {
    return <p className="text-destructive">· {t(`${AI_KEY}.applyBlocked`)}</p>;
  }
  return (
    <>
      {attempt.issues.map((issue, index) => (
        <p key={index} className="text-destructive">
          · {localizeGraphIssue(issue, t)}
        </p>
      ))}
    </>
  );
}

interface RetrySectionProps {
  plan: GraphRetryPlan | null;
  note: RetryNote | null;
  retried: boolean;
  hasRetry: boolean;
  onAskRetry: (manual: boolean) => Promise<void>;
}

/** 重做区说明文案的键；null = 不出说明（即将自动重做 / 重做没发出去，
 *  发起处已弹错误） */
function retryLineKey({
  plan,
  note,
  retried,
  hasRetry,
}: Pick<RetrySectionProps, "plan" | "note" | "retried" | "hasRetry">):
  string | null {
  if (!plan || note === "failed") return null;
  // 发不出去先说通用的追问提示：冲突那条「以最新的图为基准重做」是配着
  // 重做按钮的，按钮收起后不能只剩它
  if (!hasRetry || note === "unavailable") return "receiptFailedHint";
  if (plan.reason === "conflict") return "conflictRetryHint";
  // 被拒 / 通道不可用是「这次没发起」：比重做过没有更具体，先说它
  if (note === "busy") return "retryBusy";
  if (retried || note === "exhausted") return "retryExhausted";
  if (!plan.auto) return "retryManualHint";
  return null;
}

function RetrySection(props: RetrySectionProps) {
  const { t } = useTranslation(["chat"]);
  const lineKey = retryLineKey(props);
  const showButton =
    props.hasRetry && props.plan && props.note !== "unavailable";
  if (!lineKey && !showButton) return null;
  return (
    <div className="mt-1.5 space-y-1">
      {lineKey && (
        <p className="text-muted-foreground">{t(`${AI_KEY}.${lineKey}`)}</p>
      )}
      {showButton && (
        <button
          type="button"
          onClick={() => void props.onAskRetry(true)}
          className={SMALL_BUTTON}
        >
          <RotateCcw className="h-3 w-3" />
          {t(`${AI_KEY}.retryButton`)}
        </button>
      )}
    </div>
  );
}

/** 判了「被截断」的卡片上的原因那一行（输出长度上限设计 §5.7）：标记只在
 *  这里出场——不触发卡片、不触发重做（判定与重做照旧只看文本形态） */
function TruncatedReasonLine({ truncated }: { truncated: TruncatedMark }) {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="text-xs text-muted-foreground">
      {truncated.outputLimit !== undefined
        ? t(`${AI_KEY}.truncatedByLimit`, { limit: truncated.outputLimit })
        : t(`${AI_KEY}.truncatedByLimitUnset`)}
    </p>
  );
}

/** 回复里没有可识别的变更单。模型明确在改图却没写对 → 红色失败说明；
 *  只是在举例（不像变更单也不像整图）→ 中性说明，不摆出失败的架势 */
function UnparsedReceipt({
  failure,
  retry,
  truncated,
}: {
  failure: GraphEditFailure;
  retry: RetrySectionProps;
  truncated?: TruncatedMark;
}) {
  const { t } = useTranslation(["chat"]);
  const illustration = failure.reason === "format" && !failure.editIntent;
  const reasonKey =
    failure.reason === "truncated" ? "unparsedTruncated" : "unparsedFormat";
  return (
    <>
      <CardTitle tone={illustration ? "neutral" : "bad"}>
        {t(`${AI_KEY}.${illustration ? "notChangeSet" : "notRecognized"}`)}
      </CardTitle>
      {!illustration && (
        <p className="mt-1 text-destructive">
          {"· "}
          {t(`${AI_KEY}.${reasonKey}`)}
        </p>
      )}
      {failure.reason === "truncated" && truncated && (
        <TruncatedReasonLine truncated={truncated} />
      )}
      <RetrySection {...retry} />
    </>
  );
}

function FailedReceipt({
  attempt,
  retry,
  ...rest
}: {
  attempt: Exclude<GraphApplyAttempt, { kind: "applied" }>;
  retry: RetrySectionProps;
  extraction: Editable;
  graphJson: string;
}) {
  const { t } = useTranslation(["chat"]);
  // 没过校验全是画布上本来就有的问题：不是这次改动带来的
  const canvasOwn = attempt.kind === "rejected" && attempt.preExisting === true;
  return (
    <>
      <CardTitle>
        {t(`${AI_KEY}.${canvasOwn ? "canvasInvalidTitle" : "receiptFailed"}`)}
      </CardTitle>
      {attempt.kind === "currentUnparseable" ? (
        <p className="mt-1 text-destructive">
          {"· "}
          {t(`${AI_KEY}.currentUnparseable`)}
        </p>
      ) : (
        <>
          <OpList {...rest} />
          <div className="mt-1.5 space-y-0.5">
            <FailureLines attempt={attempt} t={t} />
          </div>
          {canvasOwn && (
            <p className="mt-1 text-muted-foreground">
              {t(`${AI_KEY}.canvasInvalidHint`)}
            </p>
          )}
        </>
      )}
      <RetrySection {...retry} />
    </>
  );
}

/** 已有图上的整图替换会换掉一半以上节点：等用户点了才应用并保存。
 *  应用一旦发起（含卡片在途被卸载又挂载）按钮即禁用——点了也不会再发起 */
function ConfirmCard({
  flow,
  onConfirm,
}: {
  flow: Flow;
  onConfirm: () => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <CardTitle tone="neutral">{t(`${AI_KEY}.confirmTitle`)}</CardTitle>
      <p className="mt-1 text-muted-foreground">
        {t(`${AI_KEY}.confirmBody`, {
          current: flow.gateCounts.current,
          kept: flow.gateCounts.kept,
        })}
      </p>
      <button
        type="button"
        disabled={flow.applying || flow.started}
        onClick={onConfirm}
        className={`mt-1.5 ${SMALL_BUTTON}`}
      >
        <CheckCircle2 className="h-3 w-3" />
        {t(`${AI_KEY}.applyButton`)}
      </button>
    </>
  );
}

function CardBody({
  parsed,
  flow,
  graphJson,
  hasRetry,
  truncated,
}: {
  parsed: ParsedReply;
  flow: Flow;
  graphJson: string;
  hasRetry: boolean;
  /** 消息块上的截断标记（没有则缺席）：只给判了「被截断」的卡片补一行原因 */
  truncated?: TruncatedMark;
}) {
  const retry: RetrySectionProps = {
    plan: flow.plan,
    note: flow.retryNote,
    retried: flow.retried,
    hasRetry,
    onAskRetry: flow.askRetry,
  };
  if (parsed.kind === "unparsed") {
    return (
      <UnparsedReceipt
        failure={parsed.failure}
        retry={retry}
        truncated={truncated}
      />
    );
  }
  // 走到这里 parsed.kind === "edit"（应用判定只会为可应用的改动发起）
  if (parsed.kind !== "edit") return null;
  const { attempt } = flow;
  if (!attempt) {
    return flow.gateRequired ? (
      <ConfirmCard flow={flow} onConfirm={flow.confirm} />
    ) : null;
  }
  if (attempt.kind === "applied") {
    if (isConflictSave(attempt.save)) {
      return (
        <ConflictReceipt
          extraction={parsed.extraction}
          graphJson={graphJson}
          retry={retry}
        />
      );
    }
    return flow.undone ? (
      <UndoneReceipt result={flow.undone} />
    ) : (
      <AppliedReceipt
        attempt={attempt}
        extraction={parsed.extraction}
        graphJson={graphJson}
        onUndo={flow.undo}
      />
    );
  }
  return (
    <FailedReceipt
      attempt={attempt}
      retry={retry}
      extraction={parsed.extraction}
      graphJson={graphJson}
    />
  );
}

export default function GraphEditCard(props: GraphEditCardProps) {
  const parsed = useParsedReply(props.message);
  const flow = useEditFlow(props, parsed);
  useFailureToast({
    failure: flow.failure,
    autoPending: flow.autoPending,
    note: flow.retryNote,
    isNotified: flow.isNotified,
    markNotified: flow.markNotified,
  });
  // 纯问答 / 不归本次打开处理的历史消息：不渲染
  if (parsed.kind === "none" || !flow.live) return null;
  // 应用判定在途：结果落地后再出卡片（不出一帧「失败」的假象）
  if (parsed.kind === "edit" && flow.attempt === null && !flow.gateRequired) {
    return null;
  }
  // 消息块上的截断标记只在这里读：卡片不渲染的回复（纯问答、不归本次打开
  // 处理的历史消息）在上面已经返回，不解析
  const truncated = truncatedMarkOfJson(props.message.blocks);
  return (
    <div data-testid="graph-edit-card" className={CARD_CLASS}>
      <CardBody
        parsed={parsed}
        flow={flow}
        graphJson={props.graphJson}
        hasRetry={Boolean(props.onRetry)}
        truncated={truncated}
      />
    </div>
  );
}
