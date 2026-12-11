// src-react/domains/ai/uitest/lib/frames-usage.ts
/**
 * 「哪些形态触达 frames」的判据单份（PA 批 3）：带 frames 的四臂（act /
 * extract / expect / wait）上，同一条 frame 路径有几层口径——摘要前缀
 * （lib/display.ts 的 framePrefix）、表单是否渲染「所在框架」区块（step-forms
 * 的四个表单）、切换形态时 frames 的去留、完整度闸查不查、拾取回填守卫
 * （CaseDetailView）都从本模块取判据，不在各处各写一份。三个判据回答的是
 * 三个不同的问题，并不等价；不等价的两处都是有意的：
 * - act 的 scroll 消费 frames（frames 只用于校验定位链，滚轮才是页面级）
 *   但不出区块、闸也不查——scroll + frames 在执行面是已知的坏组合（台账
 *   P2-6），编辑器不给 scroll 提供区块；
 * - 带 locators 的 expect screenshot 消费 frames、闸照数据查，但表单不出
 *   区块（三个无定位 matcher 都不出定位链编辑器）。
 */
import type { UitestStep } from "@tianshu/core/uitest/schema";

/** 可带 frames 的四臂（act / extract / expect / wait）——本模块判据的入参 */
export type FrameScopedStep = Extract<
  UitestStep,
  { kind: "act" | "extract" | "expect" | "wait" }
>;

/** 无定位 matcher（url=地址断言 / title=页面标题 / screenshot=视觉断言）：
 *  表单不为它们编辑 locators。表达的是表单层语义——screenshot 带非空定位链
 *  时是元素级截图，执行面照常消费 locators 与 frames，「执行面是否忽略
 *  frames」另由 expectFramesIgnored 判定（两者只对 url / title 重合） */
export const LOCATOR_EXEMPT_MATCHERS: ReadonlySet<
  Extract<UitestStep, { kind: "expect" }>["matcher"]
> = new Set(["url", "title", "screenshot"]);

/** expect 步执行面是否忽略 frames：url/title 恒忽略；screenshot 仅无有效
 *  定位链（locators 缺省或空数组——runner elChain 取值同款判据）即全视口
 *  视觉断言时忽略，带非空 locators 是元素级截图，frames 传入驱动在 frame
 *  内解析定位链，照常加前缀。 */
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
 *  目标元素在 frame 里解析，滚轮才是页面级）、extract、expect 里 frames 未被
 *  忽略的形态（expectFramesIgnored）、wait(selector) */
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

/** 表单是否显示「所在框架」区块（step-forms 的 FramePathField）：act 的非
 *  scroll、extract、expect 的定位类 matcher（无定位 matcher 不出）、wait 的
 *  selector 态 */
export function formShowsFrameBlock(step: FrameScopedStep): boolean {
  switch (step.kind) {
    case "act":
      return step.action !== "scroll";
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
 *  不查的两种：不消费 frames 的形态（expect 的 url / title、不带 locators 的
 *  screenshot、wait 的非 selector 态）与 act 的 scroll（不出区块，且 scroll +
 *  frames 是已知的坏组合——台账 P2-6；这类步骤只经 JSON 模式、会话工具或
 *  中心库进来）。 */
export function framesGuardedByGate(step: FrameScopedStep): boolean {
  return (
    framesConsumedByStep(step) &&
    (formShowsFrameBlock(step) || step.kind === "expect")
  );
}
