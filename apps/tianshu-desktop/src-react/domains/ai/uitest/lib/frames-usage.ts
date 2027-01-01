// src-react/domains/ai/uitest/lib/frames-usage.ts
/**
 * 「哪些形态触达 frames」的判据单份（PA 批 3）：带 frames 的四臂（act /
 * extract / expect / wait）上，同一条 frame 路径有几层口径——摘要前缀
 * （lib/display.ts 的 framePrefix）、表单是否渲染「所在框架」区块（step-forms
 * 的四个表单）、切换形态时 frames 的去留、完整度闸查不查、拾取回填守卫
 * （CaseDetailView）都从本模块取判据，不在各处各写一份。三个判据回答的是
 * 三个不同的问题，并不等价；不等价的一处是有意的：
 * - 带 locators 的 expect screenshot 消费 frames、闸照数据查，但表单不出
 *   区块（五个无定位 matcher——url / title / screenshot / dialog / download
 *   ——都不出定位链编辑器）。
 * PA 批 4a Task 8（2026-12-12）：act 的 scroll 进 frame——执行面带 frames
 * 时先 hover 框内目标再滚轮（台账 P2-6 已清偿），表单出区块、闸照查，
 * 与其余 act 动作不再有别（此前「消费但不出区块、闸不查」的不等价随之
 * 撤销）。
 * PA 批 4c（2026-12-15）：expect 的 dialog / download 两个运行期事件断言无定位
 * ——进免定位集合，表单区块、摘要前缀、切换去留、完整度闸四处判据随之跟上。
 * AI 判定批 4（2027-01-01）：expect 的 ai 断言同此口径进免定位集合——判定走
 *   judge 端口的视口整图，无定位无探测、不触达 frames，四处判据同步跟上。
 */
import type { UitestStep } from "@tianshu/core/uitest/schema";

/** 可带 frames 的四臂（act / extract / expect / wait）——本模块判据的入参 */
export type FrameScopedStep = Extract<
  UitestStep,
  { kind: "act" | "extract" | "expect" | "wait" }
>;

/** 无定位 matcher（url=地址断言 / title=页面标题 / screenshot=视觉断言 /
 *  dialog / download=PA 批 4c 的两个运行期事件断言，读事件记录面；ai=
 *  AI 判定批 4 的 AI 断言——判定走 judge 端口的视口整图，无定位无探测）：
 *  表单不为它们编辑 locators。表达的是表单层语义——screenshot 带非空定位链时是
 *  元素级截图，执行面照常消费 locators 与 frames，「执行面是否忽略 frames」
 *  另由 expectFramesIgnored 判定（两者只对 url / title / dialog / download
 *  重合） */
export const LOCATOR_EXEMPT_MATCHERS: ReadonlySet<
  Extract<UitestStep, { kind: "expect" }>["matcher"]
> = new Set(["url", "title", "screenshot", "dialog", "download", "ai"]);

/** expect 步执行面是否忽略 frames：url/title 恒忽略；dialog / download
 *  同样恒忽略（PA 批 4c 的两个事件断言读事件记录面，不进 frame）；ai
 *  （AI 判定批 4）同样恒忽略——判定走视口整图（judge 端口），不进
 *  frame；screenshot
 *  仅无有效定位链（locators 缺省或空数组——runner elChain 取值同款判据）即
 *  全视口视觉断言时忽略，带非空 locators 是元素级截图，frames 传入驱动在
 *  frame 内解析定位链，照常加前缀。 */
export function expectFramesIgnored(
  step: Extract<UitestStep, { kind: "expect" }>,
): boolean {
  if (step.matcher === "screenshot") {
    return step.locators === undefined || step.locators.length === 0;
  }
  return LOCATOR_EXEMPT_MATCHERS.has(step.matcher);
}

/** 步骤是否属于可带 frames 的四臂（类型收窄——从 UitestStep 进入本模块
 *  判据前用，如拾取回填守卫） */
export function isFrameScopedStep(step: UitestStep): step is FrameScopedStep {
  return (
    step.kind === "act" ||
    step.kind === "extract" ||
    step.kind === "expect" ||
    step.kind === "wait"
  );
}

/** 执行面是否消费 frames（驱动在该 frame 内解析定位链）：act（含 scroll——
 *  PA 批 4a 起带 frames 时先 hover 框内目标把指针移进 frame 再滚轮）、
 *  extract、expect 里 frames 未被忽略的形态（expectFramesIgnored）、
 *  wait(selector) */
export function framesConsumedByStep(step: FrameScopedStep): boolean {
  switch (step.kind) {
    case "act":
    case "extract":
      return true;
    case "expect":
      return !expectFramesIgnored(step);
    case "wait":
      return step.for === "selector";
  }
}

/** 表单是否显示「所在框架」区块（step-forms 的 FramePathField）：act（全部
 *  动作——PA 批 4a Task 8 起 scroll 也出，驱动在 frame 内 hover 后滚轮）、
 *  extract、expect 的定位类 matcher（无定位 matcher 不出）、wait 的
 *  selector 态 */
export function formShowsFrameBlock(step: FrameScopedStep): boolean {
  switch (step.kind) {
    case "act":
      return true;
    case "extract":
      return true;
    case "expect":
      return !LOCATOR_EXEMPT_MATCHERS.has(step.matcher);
    case "wait":
      return step.for === "selector";
  }
}

/** 完整度闸是否查 frames（stepIncompleteReason 的 frameIncompleteReason）：
 *  执行面消费 frames 的形态里，出区块的都查，另加带 locators 的 screenshot
 *  ——它表单不出区块，闸照数据查：完整的路径不会留下表单里看不见的红，
 *  不完整的（空层或层内空值）会被拦下，切回定位类 matcher 可修。
 *  不查的只剩不消费 frames 的形态（expect 的 url / title / dialog / download、
 *  不带 locators 的 screenshot、wait 的非 selector 态）。act 的 scroll 自
 *  PA 批 4a Task 8 起与其余动作同口径（出区块、闸照查）。 */
export function framesGuardedByGate(step: FrameScopedStep): boolean {
  return (
    framesConsumedByStep(step) &&
    (formShowsFrameBlock(step) || step.kind === "expect")
  );
}
