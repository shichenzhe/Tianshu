// src-react/domains/ai/uitest/lib/step-sentence.ts
/**
 * 步骤的「一句话描述」（DR 批2 Task 4；规格 2026-12-19 DR9）：把一步翻成人读
 * 得懂的短句——用例页与运行结果页的步骤清单共用。纯函数，文案全走 i18n
 * （uitest:sentence.*）。
 * - 只有 act 的句子把目标写进句子（点击「查询」、在「手机号」输入 …）；断言
 *   （expect）的目标由调用方放在单独的「定位器列」里（locatorLabel），句子里
 *   不带。press / upload 两个动作即使带定位链也不写目标。哪些步骤属于
 *   「句子里不带目标」由 sentenceOmitsTarget 单份判定。
 * - 拼装：frames 非空且执行面确实消费 frames 时整句套 inFrame（最外层）
 *   ——口径与同模块的步骤摘要（lib/display 的 framePrefix，PA 批 3）一致，
 *   判据单份在 lib/frames-usage 的 framesConsumedByStep（act / extract /
 *   expect 里 frames 未被忽略的形态 / wait(selector)）；wait url、expect url
 *   这类执行面忽略 frames 的形态带了 frames 也不套，免得读成「在框架里
 *   执行」。act 带 dialog 时句尾接 dialogAccept / dialogDismiss；expect 带
 *   not 时句首加 not。
 * - 断言参数的键取 lib/display 的 expectArgKey（与步骤摘要同一份对应）；attr
 *   的属性名 / 可选值、title 的 text 自己取。
 * - AI 判定批 4（AJ30）：ai 断言的短句键 expectAi（插值 {{prompt}}），
 *   prompt 超 40 字符照 args 摘要口径截断（display 的 truncateArgText）；
 *   执行面忽略 frames（免定位集合）→ 带 frames 也不套 inFrame，与
 *   url / title / dialog / download 同口径。
 * 零 React 依赖；不改入参。
 */
import type {
  ActAction,
  LocatorChain,
  UitestStep,
} from "@tianshu/core/uitest/schema";
import { expectArgKey, truncateArgText, type ExpectMatcher } from "./display";
import { framesConsumedByStep, isFrameScopedStep } from "./frames-usage";

/** 文案函数（i18next 的 t 的子集；测试传真实 i18n） */
export type SentenceT = (key: string, opts?: Record<string, unknown>) => string;

type ActStep = Extract<UitestStep, { kind: "act" }>;
type ExpectStep = Extract<UitestStep, { kind: "expect" }>;
type WaitStep = Extract<UitestStep, { kind: "wait" }>;
type ExpectArgs = ExpectStep["args"];

/** 取 sentence 一组的文案（key 不带前缀） */
const say = (
  t: SentenceT,
  key: string,
  opts?: Record<string, unknown>,
): string => t(`uitest:sentence.${key}`, opts);

/** 定位链第一条的可访问名；没有名字显示选择器（role 无名回 `role:<角色>`，
 *  其余各取自己的可读值）；定位链缺省或为空为 null */
export function locatorLabel(
  locators: LocatorChain | undefined,
): string | null {
  const first = locators?.[0];
  if (first === undefined) return null;
  switch (first.by) {
    case "role":
      return first.name || `role:${first.role}`;
    case "text":
    case "placeholder":
      return first.text;
    case "label":
      return first.label;
    case "testId":
      return first.id;
    case "css":
      return first.selector;
  }
}

/** 句子里不带目标的步骤——目标得由调用方另放（规格 DR9 的「定位器列」）：
 *  断言与抽取恒不写目标；act 里只有 press / upload 带了定位链也不写；其余
 *  动作与 wait(selector) 的句子自己写了目标，不在此列。判据单份在此（与
 *  actSentence / expectPhrase 的拼装同口径），运行结果页步骤清单的定位器
 *  后缀只调用它（DR 批2 Task 6） */
export function sentenceOmitsTarget(
  step: UitestStep,
): step is Extract<UitestStep, { kind: "act" | "expect" | "extract" }> {
  switch (step.kind) {
    case "expect":
    case "extract":
      return true;
    case "act":
      return step.action === "press" || step.action === "upload";
    default:
      return false;
  }
}

/** 只带目标的动作 → 文案键 */
const TARGET_ACT_KEYS: Partial<Record<ActAction, string>> = {
  click: "actClick",
  dblclick: "actDblclick",
  rightclick: "actRightclick",
  hover: "actHover",
  scroll: "actScroll",
  check: "actCheck",
  uncheck: "actUncheck",
};

/** act 的一句话（不含对话框后缀）：按动作取文案；目标取定位链的可读名 */
function actSentence(t: SentenceT, step: ActStep): string {
  const target = locatorLabel(step.locators) ?? "";
  switch (step.action) {
    case "fill":
    case "select":
      return valueAct(t, step.action, target, step.value);
    case "press":
      return say(t, "actPress", { value: step.value ?? "" });
    case "drag":
      return say(t, "actDrag", {
        target,
        to: locatorLabel(step.to) ?? "",
      });
    case "upload":
      return say(t, "actUpload", { count: step.files?.length ?? 0 });
    default:
      return say(t, TARGET_ACT_KEYS[step.action] ?? "actGeneric", { target });
  }
}

/** fill / select：带值是「输入 X」「选择 X」，没带值省略后半句 */
function valueAct(
  t: SentenceT,
  action: "fill" | "select",
  target: string,
  value: string | undefined,
): string {
  if (value === undefined) {
    return say(t, action === "fill" ? "actFillNoValue" : "actSelectNoValue", {
      target,
    });
  }
  return say(t, action === "fill" ? "actFill" : "actSelect", { target, value });
}

/** act 带 dialog 时的句尾；不带是空串 */
function dialogSuffix(t: SentenceT, step: ActStep): string {
  if (step.dialog === undefined) return "";
  return say(t, step.dialog === "accept" ? "dialogAccept" : "dialogDismiss");
}

/** attr：值缺省是「属性 X 存在」，带值是「属性 X 为 Y」 */
function attrPhrase(t: SentenceT, args: ExpectArgs): string {
  const name = String(args.name ?? "");
  return args.value === undefined
    ? say(t, "expectAttrExists", { name })
    : say(t, "expectAttr", { name, value: String(args.value) });
}

/** download：name 可选（建议文件名的 glob），带了才进句子 */
function downloadPhrase(t: SentenceT, args: ExpectArgs): string {
  return args.name === undefined
    ? say(t, "expectDownloadAny")
    : say(t, "expectDownload", { name: String(args.name) });
}

/** 其余断言的文案键（attr / download 的可选值两支见上） */
const EXPECT_PHRASE: Record<
  Exclude<ExpectMatcher, "attr" | "download">,
  string
> = {
  text: "expectText",
  visible: "expectVisible",
  url: "expectUrl",
  value: "expectValue",
  count: "expectCount",
  title: "expectTitle",
  enabled: "expectEnabled",
  editable: "expectEditable",
  checked: "expectChecked",
  screenshot: "expectScreenshot",
  dialog: "expectDialog",
  ai: "expectAi",
};

/** 断言短语的参数：有参数键的（expectArgKey——与摘要同一口径）给那个键，
 *  title 给 text；无参数断言是空对象。没带的参数按空串，不留 i18next 的
 *  占位符。ai（批 4）的 prompt 是长文本——进句子照 args 摘要的截断口径
 *  （display 的 truncateArgText 单份），其余键原样 */
function expectOpts(
  matcher: Exclude<ExpectMatcher, "attr" | "download">,
  args: ExpectArgs,
): Record<string, string> {
  const arg = expectArgKey(matcher) ?? (matcher === "title" ? "text" : null);
  if (arg === null) return {};
  const raw = String(args[arg] ?? "");
  return { [arg]: matcher === "ai" ? truncateArgText(raw) : raw };
}

/** 断言短语（不带目标；not 前缀由 bodySentence 统一加） */
function expectPhrase(t: SentenceT, step: ExpectStep): string {
  const { matcher, args } = step;
  if (matcher === "attr") return attrPhrase(t, args);
  if (matcher === "download") return downloadPhrase(t, args);
  return say(t, EXPECT_PHRASE[matcher], expectOpts(matcher, args));
}

function waitSentence(t: SentenceT, step: WaitStep): string {
  switch (step.for) {
    case "timeout":
      return say(t, "waitTimeout", { ms: step.ms ?? 0 });
    case "url":
      return say(t, "waitUrl", { url: step.url ?? "" });
    case "networkidle":
      return say(t, "waitNetworkidle");
    case "netMock": {
      // 带上在等的那个请求（urlPattern——编辑器闸的必填项；规格 DR9 勘误）：
      // 两个 netMock 等待步此前都是「等请求命中 N 次」，清单里分不清
      const pattern = step.urlPattern ?? "";
      return step.times === undefined
        ? say(t, "waitNetMockAny", { pattern })
        : say(t, "waitNetMock", { pattern, times: step.times });
    }
    case "selector": {
      const target = locatorLabel(step.locators);
      return target === null
        ? say(t, "waitSelectorAny")
        : say(t, "waitSelector", { target });
    }
  }
}

function loopSentence(
  t: SentenceT,
  step: Extract<UitestStep, { kind: "loop" }>,
): string {
  if (step.over !== undefined) return say(t, "loopOver", { over: step.over });
  if (step.count !== undefined)
    return say(t, "loopCount", { count: step.count });
  return say(t, "loopAny");
}

function branchSentence(
  t: SentenceT,
  step: Extract<UitestStep, { kind: "branch" }>,
): string {
  const { left, op, right } = step.condition;
  return right === undefined
    ? say(t, "branchNoRight", { left, op })
    : say(t, "branch", { left, op, right });
}

/** 各 kind 的句子正文（不含框架前缀）：对话框后缀接在 act 句尾，not 加在
 *  断言短语句首 */
function bodySentence(t: SentenceT, step: UitestStep): string {
  switch (step.kind) {
    case "goto":
      return say(t, "goto", { url: step.url });
    case "act":
      return actSentence(t, step) + dialogSuffix(t, step);
    case "expect": {
      const phrase = expectPhrase(t, step);
      return step.not === true ? say(t, "not") + phrase : phrase;
    }
    case "extract":
      return say(t, "extract", { name: step.name });
    case "wait":
      return waitSentence(t, step);
    case "screenshot":
      return step.note === undefined
        ? say(t, "screenshot")
        : say(t, "screenshotNote", { note: step.note });
    case "loop":
      return loopSentence(t, step);
    case "branch":
      return branchSentence(t, step);
  }
}

/** 框架前缀的判据（与 lib/display 的 framePrefix 同口径，PA 批 3）：frames
 *  非空且执行面确实消费 frames（framesConsumedByStep）；不在可带 frames 的
 *  四臂（act / extract / expect / wait）里的 kind 一律不套 */
function hasFramePrefix(step: UitestStep): boolean {
  return (
    isFrameScopedStep(step) &&
    (step.frames?.length ?? 0) > 0 &&
    framesConsumedByStep(step)
  );
}

/** 一步的一句话描述：正文之外，frames 非空且执行面消费 frames 时整句套
 *  「（框架内）」 */
export function stepSentence(t: SentenceT, step: UitestStep): string {
  const body = bodySentence(t, step);
  return hasFramePrefix(step) ? say(t, "inFrame", { text: body }) : body;
}
