/**
 * 摘要轮验收判定（会话压缩加固设计 §5 CH2；裁定 R8 单份）：编排器把回合
 * 结局作为返回值交还，这里按结局判成五种——被停止 / 模型出错 / 被截断 /
 * 没有正文 / 成功，前四种都是失败。取代「按 id 倒序读末条 assistant 行再
 * 猜」：用户中止不是错误（引擎不记错误码，单看错误码认不出来），残文与半截
 * 摘要也不能回填。零运行时依赖：桌面与无头端两端编排器的同形判定都从这
 * 里取（桌面 chat.service 的压缩轮、无头端 ChatRunnerService.compact）
 */
import type { CompactionFailureReason } from "@tianshu/protocol";

/** 摘要轮的回合结局（两端编排器 TurnResult 的结构子集——只取判定用得上的） */
export interface SummaryTurnOutcome {
  /** 本轮落库的 assistant 行 id（没有可见块的轮次不落库 → 缺席） */
  savedMessageId?: number;
  /** 本轮最终块：text 块是摘要正文来源，任一块的 truncated 是「被截断」 */
  blocks: ReadonlyArray<{ type: string; text?: string; truncated?: boolean }>;
  /** 模型调用的错误码（classifyError 产出） */
  errorCode?: string;
  /** 原始错误文本（含 fallback 全灭尾缀） */
  errorMessage?: string;
  /** 终态落定时中止信号已触发 */
  aborted: boolean;
}

/**
 * 摘要轮的结局：成功带摘要正文（压缩点由调用方取 assistant 行 id）；
 * 失败带原因与原始错误文本（经 notice chunk 提示给用户）
 */
export type CompactionVerdict =
  | { kind: "success"; summaryText: string }
  | { kind: "aborted" }
  | { kind: "failure"; reason: CompactionFailureReason; detail?: string };

/** 块列表的运行时归一：结局来自编排器（生产里形状可靠，测试替身未必）——
 *  不是数组（缺席 / null）或含 null 元素即视为畸形，按空处理。判定不抛错：
 *  抛错会让调用处的回滚被跳过；畸形结果也不会被判成功 */
function blocksOf(result: SummaryTurnOutcome): SummaryTurnOutcome["blocks"] {
  const blocks = result.blocks as unknown;
  if (!Array.isArray(blocks) || blocks.some((block) => block == null)) {
    return [];
  }
  return blocks;
}

/** 全部 text 块按换行拼接（与回填摘要的现状口径一致；非 text 块不进摘要） */
function summaryTextOf(blocks: SummaryTurnOutcome["blocks"]): string {
  return blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("\n");
}

/** 模型出错的判定产物：原始错误文本在场且非空才带 detail 键（截到上限——
 *  上游报文原文不该撑爆提示详情行） */
function modelErrorVerdict(
  errorMessage: string | undefined,
): CompactionVerdict {
  return {
    kind: "failure",
    reason: "modelError",
    ...(errorMessage ? { detail: clipDetail(errorMessage) } : {}),
  };
}

/** 有没有正文：没有 assistant 行，或 text 块拼完去空白后为空——都没有摘要 */
function bodyVerdict(result: SummaryTurnOutcome): CompactionVerdict {
  const summaryText = summaryTextOf(blocksOf(result));
  if (result.savedMessageId === undefined || summaryText.trim() === "") {
    return { kind: "failure", reason: "empty" };
  }
  return { kind: "success", summaryText };
}

/**
 * CH2 验收：判定次序 被停止 → 模型出错 → 被截断 → 没有正文 → 成功。
 * 「停止」落在摘要轮收尾窗口时输出已完整，但中止信号已触发就是用户不想压
 * ——按被停止处理（回滚、暂停自动压缩），与成功严格分开
 */
export function judgeSummaryTurn(
  result: SummaryTurnOutcome | undefined,
): CompactionVerdict {
  // 编排器没抛错却没交回结局（只可能出现在测试替身里）：没有 assistant 行
  if (!result) {
    return { kind: "failure", reason: "empty" };
  }
  if (result.aborted) {
    return { kind: "aborted" };
  }
  if (result.errorCode) {
    return modelErrorVerdict(result.errorMessage);
  }
  if (blocksOf(result).some((block) => block.truncated)) {
    return { kind: "failure", reason: "truncated" };
  }
  return bodyVerdict(result);
}

/**
 * 摘要轮回执（两端服务层摘要轮的返回形状）：编排器交回的回合结局，或编排器
 * 自身抛出的异常——生产里二者必有其一在场；result 为 undefined 只出现在编排器
 * 替身不交回结局的测试里
 */
export interface SummaryRoundOutcome {
  result: SummaryTurnOutcome | undefined;
  error?: unknown;
}

/**
 * 摘要轮验收（编排器抛错判 exception，否则按回合结局判定）——两端服务层
 * 的摘要轮结算都从这里取
 */
export function judgeSummaryRound(
  round: SummaryRoundOutcome,
): CompactionVerdict {
  return round.error !== undefined
    ? exceptionVerdict(round.error)
    : judgeSummaryTurn(round.result);
}

/** detail 上限（字符）：提示行与日志不放整段上游报文 / 堆栈 */
const DETAIL_MAX_CHARS = 500;

/** 超出上限截断并加省略号 */
function clipDetail(text: string): string {
  return text.length > DETAIL_MAX_CHARS
    ? `${text.slice(0, DETAIL_MAX_CHARS)}…`
    : text;
}

/** 错误文本：Error 取 message；非 Error 但带字符串 message 的对象取之（provider
 *  错误的常见形状）；其余 String(error)。两端服务层的静默终态 error 与同一轮
 *  notice 的详情共用——非 Error 对象不写成 [object Object] */
export function errorTextOf(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error);
}

/** 异常路径的判定（编排器 / 回填抛错）：原始错误文本进 detail 供提示（截到上限） */
export function exceptionVerdict(error: unknown): CompactionVerdict {
  return {
    kind: "failure",
    reason: "exception",
    detail: clipDetail(errorTextOf(error)),
  };
}
