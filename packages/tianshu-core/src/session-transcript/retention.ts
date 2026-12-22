/**
 * 会话记录保留期配置（RM 批，spec 2026-12-22 §4.1）：形态、缺省与归一。
 * 桌面（option 行 transcriptsRetention 的 JSON 串）与无头端（config.yml 的
 * tianshu.transcript.retention 对象）共用本模块——两端同语义，单份。
 * 不可解析 = 关闭并标记 malformed（宁可不删，RM3）：行在场却读不出可信的
 * 天数时，按缺省删就是按猜测删。
 * 纪律：禁用 enum 与构造参数属性；本文件零依赖。
 */

export interface TranscriptRetention {
  enabled: boolean;
  days: number;
}

export interface TranscriptRetentionParse {
  retention: TranscriptRetention;
  /** 行在场却读不出可信配置（已按关闭处理）——调用方据此告警 */
  malformed: boolean;
}

/** 保留天数取值域：下限 1（0 与「立即全删」只差一次手滑——关闭走 enabled），上限 3650 */
export const TRANSCRIPT_RETENTION_DAYS_MIN = 1;
export const TRANSCRIPT_RETENTION_DAYS_MAX = 3650;

/** 缺省：开启、30 天（业界最常见档位） */
export const DEFAULT_TRANSCRIPT_RETENTION: Readonly<TranscriptRetention> = {
  enabled: true,
  days: 30,
};

const INVALID_JSON = Symbol("invalid-json");

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return INVALID_JSON;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampDays(days: number): number {
  return Math.min(
    Math.max(days, TRANSCRIPT_RETENTION_DAYS_MIN),
    TRANSCRIPT_RETENTION_DAYS_MAX,
  );
}

/** 天数取值：缺席取缺省；有限数值取整；其余（NaN / 非数值）返回 null */
function daysOf(raw: unknown): number | null {
  if (raw === undefined) {
    return DEFAULT_TRANSCRIPT_RETENTION.days;
  }
  return typeof raw === "number" && Number.isFinite(raw)
    ? Math.trunc(raw)
    : null;
}

function off(malformed: boolean): TranscriptRetentionParse {
  return {
    retention: { enabled: false, days: DEFAULT_TRANSCRIPT_RETENTION.days },
    malformed,
  };
}

/** 已关闭分支：days 只做回显归一（不可用回落缺省），不判 malformed */
function closedRetention(days: number | null): TranscriptRetentionParse {
  return {
    retention: {
      enabled: false,
      days: clampDays(days ?? DEFAULT_TRANSCRIPT_RETENTION.days),
    },
    malformed: false,
  };
}

/** 开启分支：天数不可用或取整后小于 1 → 关闭 + malformed（宁可不删）；否则夹到取值域 */
function openRetention(days: number | null): TranscriptRetentionParse {
  if (days === null || days < TRANSCRIPT_RETENTION_DAYS_MIN) {
    return off(true);
  }
  return {
    retention: { enabled: true, days: clampDays(days) },
    malformed: false,
  };
}

/**
 * 归一：缺席 = 缺省；仅字面 false 关闭；days 取整后夹到 [1, 3650]。
 * 行不是 JSON / 不是对象 / enabled 非布尔 / 开启而 days 不可用或小于 1
 * → 关闭 + malformed。
 */
export function parseTranscriptRetention(
  raw: unknown,
): TranscriptRetentionParse {
  if (raw === undefined) {
    return { retention: { ...DEFAULT_TRANSCRIPT_RETENTION }, malformed: false };
  }
  const value = typeof raw === "string" ? parseJson(raw) : raw;
  if (value === INVALID_JSON || !isRecord(value)) {
    return off(true);
  }
  const enabled = value.enabled;
  if (enabled !== undefined && typeof enabled !== "boolean") {
    return off(true);
  }
  return enabled === false
    ? closedRetention(daysOf(value.days))
    : openRetention(daysOf(value.days));
}

/** 写入前的严格校验（设置项 patch 合并后用）：两字段齐全、days 为取值域内整数 */
export function isTranscriptRetentionValid(
  value: unknown,
): value is TranscriptRetention {
  if (!isRecord(value)) {
    return false;
  }
  const { enabled, days } = value;
  return (
    typeof enabled === "boolean" &&
    typeof days === "number" &&
    Number.isInteger(days) &&
    days >= TRANSCRIPT_RETENTION_DAYS_MIN &&
    days <= TRANSCRIPT_RETENTION_DAYS_MAX
  );
}
