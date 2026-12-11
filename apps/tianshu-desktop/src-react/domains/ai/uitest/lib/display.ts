// src-react/domains/ai/uitest/lib/display.ts
/**
 * uitest 展示小工具（T11，automation run-display 先例；T12 收敛）：
 * 状态/触发来源/步骤 kind 的 i18n key 拼接、步骤计数、parseSteps 校验
 * 文案与步骤摘要。upperFirst、parseStepsOrEmpty（兜底解析→空列表）与
 * 「parseSteps 抛错→文案」单份在
 * 此（StepTimeline/CreateCaseDialog/CaseDetailView/RunDetail 共用）。
 * runStatusKey 对 status 穷举但消费侧不写依赖 running 死分支的穷举
 * switch（runCase 返回恒为终态）。
 * PA 批 3：步骤摘要对「确实按 frame 作用域执行」的步骤（frames 非空的
 * act/extract/expect 非 frames-忽略形态/wait selector）加 `frame: <路径> `
 * 前缀（framePrefix）；无定位 matcher 清单 LOCATOR_EXEMPT_MATCHERS
 * 单份在此（step-forms 共用）。
 */
import { framePathLabel } from "@tianshu/core/uitest/aria";
import {
  framesOf,
  parseSteps,
  type LocatorChain,
  type LocatorHint,
  type UitestStep,
} from "@tianshu/core/uitest/schema";
import type {
  UitestTriggerType,
  UitestRunStatus,
  UitestStepStatus,
} from "../api/uitest.api";

export const upperFirst = (text: string) =>
  text[0].toUpperCase() + text.slice(1);

/** run 状态 → 徽标/文案 key */
export function runStatusKey(status: UitestRunStatus): string {
  return `uitest:run.status${upperFirst(status)}`;
}

/** 步骤结果状态 → 文案 key */
export function stepStatusKey(status: UitestStepStatus): string {
  return `uitest:run.step${upperFirst(status)}`;
}

/** 步骤 kind → 文案 key */
export function kindLabelKey(kind: UitestStep["kind"]): string {
  return `uitest:step.kind${upperFirst(kind)}`;
}

/** 触发来源 → 徽标文案 key */
export function triggerTypeKey(triggerType: UitestTriggerType): string {
  return `uitest:run.trigger${upperFirst(triggerType)}`;
}

/** 步骤快照防御解析：成功得步骤序列，失败得空列表（RunDetail 快照对照 /
 *  heal-prompt 修复组装 / countSteps 三处同形 try/catch 兜底收敛单份，
 *  合后跟进批 DRY） */
export function parseStepsOrEmpty(stepsJson: string): UitestStep[] {
  try {
    return parseSteps(stepsJson);
  } catch {
    return [];
  }
}

/** 步骤计数（解析失败计 0——StepTimeline 同步显示错误态，不在此重复抛错） */
export function countSteps(stepsJson: string): number {
  return parseStepsOrEmpty(stepsJson).length;
}

/** tagsJson 防御解析：非 JSON 数组/混入非字符串项一律收敛为 []（CaseListView
 *  徽标与 automation uitest 目标表单 tag 筛选共用单份，uitest 二期 T5） */
export function parseCaseTags(tagsJson: string | null): string[] {
  if (tagsJson === null) return [];
  try {
    const raw: unknown = JSON.parse(tagsJson);
    return Array.isArray(raw)
      ? raw.filter((tag): tag is string => typeof tag === "string")
      : [];
  } catch {
    return [];
  }
}

/** parseSteps 结果：成功得步骤序列，失败得可读原因 */
export type ParseStepsOutcome =
  { steps: UitestStep[]; error: null } | { steps: null; error: string };

/** parseSteps 单次解析并归一错误文案（消费侧据 error 判空） */
export function parseStepsOrError(text: string): ParseStepsOutcome {
  try {
    return { steps: parseSteps(text), error: null };
  } catch (cause) {
    return { steps: null, error: stepsErrorMessage(cause) };
  }
}

/** parseSteps 抛错原因文案（null = 校验通过） */
export function parseStepsError(text: string): string | null {
  return parseStepsOrError(text).error;
}

/** 异常对象 → 可读文案（Error.message / 其余 String） */
export function stepsErrorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** 单条定位提示摘要：`role:button "提交"` / `text:"登录"` 风格 */
function hintSummary(hint: LocatorHint): string {
  switch (hint.by) {
    case "role":
      return `role:${hint.role}${hint.name !== undefined ? ` "${hint.name}"` : ""}`;
    case "text":
      return `text:"${hint.text}"`;
    case "label":
      return `label:"${hint.label}"`;
    case "placeholder":
      return `placeholder:"${hint.text}"`;
    case "testId":
      return `testId:"${hint.id}"`;
    case "css":
      return `css:${hint.selector}`;
  }
}

/** 定位链摘要：多 hint 以 >> 串联（候选回退序） */
function locatorsSummary(locators: LocatorChain): string {
  return locators.map(hintSummary).join(" >> ");
}

/** expect 参数摘要（spec R7）：matcher 对应的期望值进摘要——text 带引号
 * （文本语义），其余 k=v；text 超 40 字符截断；无参数 matcher（visible/
 * screenshot 无必须键）不输出；screenshot 的 maxDiffRatio 特例透出 */
function expectArgSummary(
  matcher: Extract<UitestStep, { kind: "expect" }>["matcher"],
  args: Record<string, string | number>,
): string {
  if (matcher === "screenshot") {
    return args.maxDiffRatio !== undefined
      ? `maxDiffRatio=${args.maxDiffRatio}`
      : "";
  }
  const key =
    matcher === "text"
      ? "text"
      : matcher === "url"
        ? "contains"
        : matcher === "value"
          ? "value"
          : matcher === "count"
            ? "expected"
            : null;
  if (key === null || args[key] === undefined) return "";
  if (matcher === "text") {
    const text = String(args[key]);
    return `"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`;
  }
  return `${key}=${args[key]}`;
}

/** 无定位 matcher（url=地址断言 / title=页面标题 / screenshot=全视口视觉
 *  ——body 兜底与视觉分支均不消费 locators）。表达的是「表单不编辑
 *  locators」的表单层语义（step-forms 共用单份）；「执行面忽略 frames」
 *  与之仅对 url/title 重合——screenshot 带非空定位链是元素级截图、在
 *  frame 内解析定位链，执行面判定收窄进 expectFramesIgnored（PA 批 3） */
export const LOCATOR_EXEMPT_MATCHERS: ReadonlySet<
  Extract<UitestStep, { kind: "expect" }>["matcher"]
> = new Set(["url", "title", "screenshot"]);

/** expect 步执行面是否忽略 frames（PA 批 3）：url/title 恒忽略；
 *  screenshot 仅无有效定位链（locators 缺省或空数组——runner elChain 取
 *  值同款判据）即全视口视觉断言时忽略，带非空 locators 是元素级截图，
 *  frames 传入驱动在 frame 内解析定位链，照常加前缀。 */
function expectFramesIgnored(
  step: Extract<UitestStep, { kind: "expect" }>,
): boolean {
  if (step.matcher === "screenshot") {
    return step.locators === undefined || step.locators.length === 0;
  }
  return LOCATOR_EXEMPT_MATCHERS.has(step.matcher);
}

/** 摘要 frame 前缀（PA 批 3）：frames 非空且该形态下 frames 真被消费——
 *  act（含 scroll）、extract、expect 非 frames-忽略形态（expectFramesIgnored）、
 *  wait(selector)——返回 `frame: <framePathLabel> `（尾随空格接既有摘要）；
 *  frames 被忽略的形态（expectFramesIgnored、wait 非 selector 各态）与
 *  frames 缺省/空数组返回 ""。 */
function framePrefix(
  step: Extract<UitestStep, { kind: "act" | "extract" | "expect" | "wait" }>,
): string {
  const frames = framesOf(step);
  if (frames === undefined || frames.length === 0) return "";
  if (
    (step.kind === "wait" && step.for !== "selector") ||
    (step.kind === "expect" && expectFramesIgnored(step))
  )
    return "";
  return `frame: ${framePathLabel(frames)} `;
}

function actSummary(step: Extract<UitestStep, { kind: "act" }>): string {
  const value = step.value !== undefined ? ` "${step.value}"` : "";
  const head = framePrefix(step);
  return `${head}${step.action} ${locatorsSummary(step.locators)}${value}`;
}

/** wait 分支要点：selector 定位 / url 地址 / timeout 时长。netMock/
 *  networkidle 落入 selector 尾分支（无 locators 可印，仅 "selector"）；
 *  非 selector 各态不加 frame 前缀由 framePrefix 的 wait 免检子句把守，
 *  url/timeout 两分支另受提前返回保护（双层）。 */
function waitSummary(step: Extract<UitestStep, { kind: "wait" }>): string {
  if (step.for === "url") return `url ${step.url ?? ""}`.trim();
  if (step.for === "timeout") return `timeout ${step.ms ?? 0}ms`;
  const head = framePrefix(step);
  const chain = step.locators ? locatorsSummary(step.locators) : "";
  return `${head}selector ${chain}`.trim();
}

/** 各 kind 摘要正文（kind 名/图标之外的补充信息；StepTimeline 与
 *  RunDetail 共用单份） */
export function stepSummaryText(step: UitestStep): string {
  switch (step.kind) {
    case "goto":
      return step.url;
    case "act":
      return actSummary(step);
    case "expect": {
      // args 为 schema 必键，但直构步骤对象（测试/旧快照）可能缺省——
      // 兜底空对象防 expectArgSummary 解引用崩
      const argText = expectArgSummary(step.matcher, step.args ?? {});
      const body = [
        step.matcher,
        step.locators ? locatorsSummary(step.locators) : "",
        argText,
      ]
        .filter(Boolean)
        .join(" ");
      return `${framePrefix(step)}${body}`;
    }
    case "extract":
      return `${framePrefix(step)}${step.name} · ${step.schemaHint}`;
    case "wait":
      return waitSummary(step);
    case "screenshot":
      return step.note ?? "";
    // EN3（工程版批 1）：块 kind 摘要——loop 透出循环源与 as，branch 透出
    // 条件三要素（left op right）
    case "loop":
      return step.over !== undefined
        ? `over ${step.over}${
            step.as !== undefined ? ` as ${step.as}` : ""
          } × ${step.steps.length} 子步`
        : `count ${step.count ?? 0} × ${step.steps.length} 子步`;
    case "branch":
      return `${step.condition.left} ${step.condition.op}${
        step.condition.right !== undefined ? ` ${step.condition.right}` : ""
      }`;
  }
}
