/**
 * uitest AI 判定总闸的值面纯函数（AJ4，spec 2026-12-31-uitest-llm-judgment
 * 批 1）：独立文件免 electron 依赖、可直测。读宽写严——读侧归一（缺席/坏
 * JSON/形状错一律 { enabled: false }，与解析失败按关闭的 RM 同款），写侧
 * 严格（enabled 必须布尔，坏值拒绝不夹取）。无头端同语义挂账（N1），届时
 * 再议是否上收 core 归一。
 */

export interface UitestAiJudgmentSetting {
  enabled: boolean;
}

/** 读侧归一：option 行缺席/不可解析/形状错一律回缺省关（不外抛） */
export function parseUitestAiJudgmentValue(
  raw: string | undefined,
): UitestAiJudgmentSetting {
  if (raw === undefined) {
    return { enabled: false };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { enabled?: unknown }).enabled === "boolean"
    ) {
      return { enabled: (parsed as { enabled: boolean }).enabled };
    }
  } catch {
    // fallthrough 归一为关
  }
  return { enabled: false };
}

/** 写侧严格：patch 须为对象且 enabled 必须布尔；返回 null = 非法（调用方拒绝） */
export function parseUitestAiJudgmentPatch(
  patch: unknown,
): UitestAiJudgmentSetting | null {
  if (typeof patch !== "object" || patch === null) {
    return null;
  }
  const { enabled } = patch as { enabled?: unknown };
  if (typeof enabled !== "boolean") {
    return null;
  }
  return { enabled };
}
