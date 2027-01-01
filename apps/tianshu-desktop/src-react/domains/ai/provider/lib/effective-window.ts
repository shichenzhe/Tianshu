// src-react/domains/ai/provider/lib/effective-window.ts
/** 模型生效上下文窗口（表单联动校验用，会话压缩战线清欠批 4 补充修复的修复轮
 *  F-11）：生效链单份在 @tianshu/core——模型显式 > 内置目录 > 服务商默认 >
 *  128K，与运行时（chat.service 的 effectiveContextWindow）同一个函数、
 *  同一层次序。子路径 re-export 与 model-type-guess.ts 同款（渲染层禁裸引
 *  core barrel——guard 测试守护）。渲染进程没有运行时覆盖层（拉取 /v1/models
 *  注册的窗口提示在主进程），这里只看得到静态目录 */
import { effectiveContextWindow } from "@tianshu/core/model-catalog";
import type { ModelType } from "../../api/model.api";

export { effectiveContextWindow };

/** 输出上限一栏联动校验的结论（文案键由渲染端按结论挑） */
export type OutputLimitVerdict =
  | "ok"
  /** 两栏都有值、输出达到或超过输入窗口（既有校验，触发条件不变） */
  | "exceedsContext"
  /** 输入留空、输出达到或超过将要生效的窗口（内置目录 / 服务商默认 / 128K） */
  | "exceedsContextResolved";

export interface OutputLimitInput {
  type: ModelType;
  modelId: string;
  maxTokens: string;
  contextWindow: string;
  /** 服务商级默认上下文窗口（没配 / 未知传 null 或不传） */
  providerWindow?: number | null;
}

/** 既有联动校验：输出达到或超过输入窗口时，输出空间会挤占全部上下文 */
function exceedsExplicitWindow(
  maxTokens: string,
  contextWindow: string,
): boolean {
  return (
    maxTokens.trim() !== "" &&
    contextWindow.trim() !== "" &&
    Number(maxTokens) >= Number(contextWindow)
  );
}

/**
 * 输入留空时按将要生效的窗口比（F-11）：窗口留空（CW1）后运行时按
 * 内置目录 → 服务商默认 → 128K 取，取到的值不大于输出上限（新建预填 64K，
 * F-3）时扣掉输出预留后输入预算只剩 1、历史被截到只剩最后一条。只在 llm
 * 态、模型 id 非空时比——两栏只在这个类型下可见可改，空表单不报
 */
function exceedsResolvedWindow(input: OutputLimitInput): boolean {
  if (input.type !== "llm" || input.modelId.trim() === "") {
    return false;
  }
  if (input.maxTokens.trim() === "" || input.contextWindow.trim() !== "") {
    return false;
  }
  const resolved = effectiveContextWindow(
    input.modelId.trim(),
    undefined,
    input.providerWindow ?? null,
  );
  return Number(input.maxTokens) >= resolved;
}

/** 两栏联动校验：既有那条先判（两栏都有值），输入留空才轮到按生效窗口比 */
export function judgeOutputLimit(input: OutputLimitInput): OutputLimitVerdict {
  if (exceedsExplicitWindow(input.maxTokens, input.contextWindow)) {
    return "exceedsContext";
  }
  return exceedsResolvedWindow(input) ? "exceedsContextResolved" : "ok";
}
