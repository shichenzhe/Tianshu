/**
 * 自动压缩策略（会话压缩加固设计 §5 CH4 / CH6）：每次发送前要不要压缩的
 * 判定（按序：低于阈值 → 可压缩正文不足 → 暂停 → 退避 → 冷却带 → 压）与
 * 压缩之后的结算（基线、失败退避、停止暂停、压缩无效提示），每会话一份
 * 内存态。零 electron / prisma 依赖（纯逻辑，单测逐条钉 CH4）；探测、压缩轮
 * 与 notice 提示的发送都在 chat.service 的压缩接线处，本模块只做判定与结算
 */
import type {
  ChatStreamChunk,
  CompactionFailureReason,
} from "@tianshu/protocol";

/** 自动压缩触发阈值：估算预算占 contextWindow 比例（spec §18 项 2） */
export const AUTO_COMPACT_TRIGGER_RATIO = 0.8;
/** 自动压缩冷却带：上次压缩后成本需再涨 20% 才可再压（防每轮连压） */
export const AUTO_COMPACT_COOLDOWN_GROWTH = 1.2;
/** 可压缩正文下限（token）：历史里没什么可压，压了也腾不出空间 */
export const MIN_COMPACTABLE_HISTORY_TOKENS = 256;
/** 失败退避上限（次发送） */
export const MAX_BACKOFF_SENDS = 8;

/** 失败提示 chunk 的类型——渲染层 stream-notice.ts 的同名类型同样从协议
 *  派生（主进程不 import 渲染层，两边形状相同） */
export type NoticeChunk = Extract<ChatStreamChunk, { type: "notice" }>;

/** 预算探测结果（probeSendCost 的返回形状） */
export interface CompactionProbe {
  cost: number;
  contextWindow: number;
  historyTokens: number;
  /** `${provider.type}:${modelId}:${contextWindow}`——模型或窗口变了的识别键 */
  modelKey: string;
}

export type AutoCompactSkipReason =
  "belowThreshold" | "tooLittleHistory" | "paused" | "backoff" | "cooldown";

export type AutoCompactDecision =
  { action: "compact" } | { action: "skip"; reason: AutoCompactSkipReason };

export interface CompactionPolicy {
  /**
   * 这次发送要不要自动压缩。不是纯查询：返回 backoff 的那次调用会消耗一次
   * 跳过计数，模型键变化时整份状态重置；其余结局（belowThreshold /
   * tooLittleHistory / paused / cooldown / compact）不改状态
   */
  decide(sessionId: number, probe: CompactionProbe): AutoCompactDecision;
  /** 只读：本会话的自动压缩是否处于「被停止」的暂停（decide 回 paused 的那个
   *  态）。不改状态——首步溢出的恢复入口据此判定要不要自动恢复 */
  isPaused(sessionId: number): boolean;
  /** after 缺席（探测失败）= 清基线；返回「是否该提示压缩无效」（进入无效态才为真） */
  recordSuccess(
    sessionId: number,
    after: CompactionProbe | undefined,
  ): { ineffectiveNotice: boolean };
  recordFailure(sessionId: number, reason: CompactionFailureReason): void;
  recordAborted(sessionId: number): void;
  /** 手动压缩成功：清失败计数 / 退避 / 暂停，写冷却基线；压到有效时复位
   *  压缩无效标记（之后自动压缩再无效时重新提示一次） */
  recordManualSuccess(
    sessionId: number,
    after: CompactionProbe | undefined,
  ): void;
  forget(sessionId: number): void;
}

/** 每会话一份的内存态；基线 / 退避 / 暂停 / 已提示标记都是对某个模型的记忆 */
interface SessionState {
  /** 最近一次探测到的模型键；undefined = 尚未绑定（record* 不带探测结果时建的档） */
  modelKey: string | undefined;
  /** 冷却基线：最近一次成功压缩后的即时成本；缺席 = 不设冷却带 */
  baseline?: number;
  /** 连续失败次数（非停止） */
  failures: number;
  /** 还要跳过的超限发送次数 */
  skipSends: number;
  /** 自动压缩已因「被停止」暂停 */
  paused?: "stopped";
  /** 处于无效态且已提示过「压缩无效」 */
  ineffectiveNotified: boolean;
}

function freshState(modelKey: string | undefined): SessionState {
  return { modelKey, failures: 0, skipSends: 0, ineffectiveNotified: false };
}

/** 取会话状态，缺席即建（尚无模型键——recordFailure / recordAborted 拿不到
 *  探测结果，模型键留给下一次 decide 补记） */
function ensureState(
  states: Map<number, SessionState>,
  sessionId: number,
): SessionState {
  let state = states.get(sessionId);
  if (!state) {
    state = freshState(undefined);
    states.set(sessionId, state);
  }
  return state;
}

/** 取会话状态并对齐模型键：模型键变了（模型或窗口换了）整份重置——旧模型
 *  下的基线、退避、暂停与已提示标记对新模型没有意义 */
function alignedState(
  states: Map<number, SessionState>,
  sessionId: number,
  modelKey: string,
): SessionState {
  const existing = states.get(sessionId);
  if (
    existing &&
    (existing.modelKey === undefined || existing.modelKey === modelKey)
  ) {
    existing.modelKey = modelKey;
    return existing;
  }
  const fresh = freshState(modelKey);
  states.set(sessionId, fresh);
  return fresh;
}

/** 冷却带：成本还没比上次压缩后的基线涨 20%（防每轮连压） */
function inCooldownBand(state: SessionState, probe: CompactionProbe): boolean {
  return (
    state.baseline !== undefined &&
    probe.cost < state.baseline * AUTO_COMPACT_COOLDOWN_GROWTH
  );
}

/** 成本还没到窗口的 80%——「要不要压」与「压了有没有效」共用同一道线 */
function isBelowThreshold(probe: CompactionProbe): boolean {
  return probe.cost < probe.contextWindow * AUTO_COMPACT_TRIGGER_RATIO;
}

/** 只看探测结果的两道门（与会话状态无关）：不到阈值、可压缩正文不足 */
function probeGate(probe: CompactionProbe): AutoCompactDecision | undefined {
  if (isBelowThreshold(probe)) {
    return { action: "skip", reason: "belowThreshold" };
  }
  if (probe.historyTokens < MIN_COMPACTABLE_HISTORY_TOKENS) {
    return { action: "skip", reason: "tooLittleHistory" };
  }
  return undefined;
}

/** CH4 判定次序，命中即不压；退避只对超限发送计数（前面的条件先挡掉） */
function decideWith(
  state: SessionState,
  probe: CompactionProbe,
): AutoCompactDecision {
  const gate = probeGate(probe);
  if (gate) {
    return gate;
  }
  if (state.paused) {
    return { action: "skip", reason: "paused" };
  }
  if (state.skipSends > 0) {
    state.skipSends -= 1;
    return { action: "skip", reason: "backoff" };
  }
  if (inCooldownBand(state, probe)) {
    return { action: "skip", reason: "cooldown" };
  }
  return { action: "compact" };
}

/** 成功结算（自动 / 手动共用）：失败计数与退避清零；探测在场写基线（顺带
 *  对齐模型键——手动压缩常发生在会话从未自动压过、还没有模型键的时候），
 *  缺席（探测失败）清基线——没有可信的数字就不设冷却带 */
function settleSuccess(
  states: Map<number, SessionState>,
  sessionId: number,
  after: CompactionProbe | undefined,
): SessionState {
  const state = after
    ? alignedState(states, sessionId, after.modelKey)
    : ensureState(states, sessionId);
  state.failures = 0;
  state.skipSends = 0;
  state.baseline = after?.cost;
  return state;
}

/** 「压到有效 ⇒ 复位无效标记」：压缩后成本 < 80% 窗口就是重新有效——已提示
 *  标记复位，之后再进入无效态时重新提示一次。探测缺席（判不出有效无效）或
 *  仍无效：标记不动 */
function regainsEffective(
  state: SessionState,
  after: CompactionProbe | undefined,
): void {
  if (after && isBelowThreshold(after)) {
    state.ineffectiveNotified = false;
  }
}

/** 「压缩无效」按进入无效态触发（CH4）：压缩后成本仍 ≥ 80% 窗口 = 无效；
 *  已提示过不再提示，直到某次压缩重新有效——再进入时再提示一次。探测
 *  失败判不出有效无效：标记不动、不提示 */
function entersIneffective(
  state: SessionState,
  after: CompactionProbe | undefined,
): boolean {
  if (!after || isBelowThreshold(after)) {
    regainsEffective(state, after);
    return false;
  }
  if (state.ineffectiveNotified) {
    return false;
  }
  state.ineffectiveNotified = true;
  return true;
}

/** 失败结算（非停止）：退避 = 跳过接下来 min(2^(n−1), 8) 次超限发送
 *  （1、2、4、8、8…）；失败不动旧基线。策略不区分原因——提示归调用方 */
function countFailure(
  states: Map<number, SessionState>,
  sessionId: number,
): void {
  const state = ensureState(states, sessionId);
  state.failures += 1;
  state.skipSends = Math.min(2 ** (state.failures - 1), MAX_BACKOFF_SENDS);
}

/** 手动压缩成功（CH6）：清失败计数 / 退避 / 暂停，写冷却基线——地板 ≥ 80%
 *  的会话手动压完，下一次发送不会再立刻自动压。不提示「压缩无效」，手动
 *  压完仍 ≥ 80% 也不算进入无效态（标记不动）；但手动压到有效（< 80%）就是
 *  「重新有效」——已提示标记复位，之后的自动压缩再无效时重新提示一次。
 *  探测失败判不出有效无效：标记不动 */
function manualSuccess(
  states: Map<number, SessionState>,
  sessionId: number,
  after: CompactionProbe | undefined,
): void {
  const state = settleSuccess(states, sessionId, after);
  state.paused = undefined;
  regainsEffective(state, after);
}

/** 每会话一份内存态的策略实例（ChatService 构造时建一个） */
export function createCompactionPolicy(): CompactionPolicy {
  const states = new Map<number, SessionState>();
  return {
    decide: (sessionId, probe) =>
      decideWith(alignedState(states, sessionId, probe.modelKey), probe),
    isPaused: (sessionId) => states.get(sessionId)?.paused === "stopped",
    recordSuccess: (sessionId, after) => {
      const state = settleSuccess(states, sessionId, after);
      return { ineffectiveNotice: entersIneffective(state, after) };
    },
    recordFailure: (sessionId, _reason) => countFailure(states, sessionId),
    recordAborted: (sessionId) => {
      ensureState(states, sessionId).paused = "stopped";
    },
    recordManualSuccess: (sessionId, after) =>
      manualSuccess(states, sessionId, after),
    forget: (sessionId) => {
      states.delete(sessionId);
    },
  };
}

/** 失败提示 chunk（AUTO_COMPACT_FAILED / COMPACT_FAILED 共用形状）：detail
 *  缺席或为空不带键 */
export function compactionFailureNotice(
  code: "AUTO_COMPACT_FAILED" | "COMPACT_FAILED",
  reason: CompactionFailureReason,
  detail?: string,
): NoticeChunk {
  return {
    type: "notice",
    code,
    level: "error",
    reason,
    ...(detail ? { detail } : {}),
  };
}
