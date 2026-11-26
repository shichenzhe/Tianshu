// src-react/domains/ai/uitest/lib/display.ts
/**
 * uitest 展示小工具（T11，automation run-display 先例）：状态/触发
 * 来源的 i18n key 拼接与步骤计数。runStatusKey 对 status 穷举但消费侧
 * 不写依赖 running 死分支的穷举 switch（runCase 返回恒为终态）。
 */
import { parseSteps } from "@tianshu/core";
import type { UitestTriggerType, UitestRunStatus } from "../api/uitest.api";

export const upperFirst = (text: string) =>
  text[0].toUpperCase() + text.slice(1);

/** run 状态 → 徽标/文案 key */
export function runStatusKey(status: UitestRunStatus): string {
  return `uitest:run.status${upperFirst(status)}`;
}

/** 触发来源 → 徽标文案 key */
export function triggerTypeKey(triggerType: UitestTriggerType): string {
  return `uitest:run.trigger${upperFirst(triggerType)}`;
}

/** 步骤计数（解析失败计 0——StepTimeline 同步显示错误态，不在此重复抛错） */
export function countSteps(stepsJson: string): number {
  try {
    return parseSteps(stepsJson).length;
  } catch {
    return 0;
  }
}
