// src-react/domains/ai/uitest/lib/display.ts
/**
 * uitest 展示小工具（T11，automation run-display 先例；T12 收敛）：
 * 状态/触发来源/步骤 kind 的 i18n key 拼接、步骤计数、parseSteps 校验
 * 文案与步骤摘要。upperFirst、parseStepsOrEmpty（兜底解析→空列表）、
 * 「parseSteps 抛错→文案」与「标签输入→数组 / tagsJson」单份在此
 * （团队面板/create-case-dialog/CaseDetailView/RunView 等共用）。
 * folderName（DR 批4 Task 12）：表格里一行的目录名，用例表与运行记录表共用——自
 * runs-table.tsx 搬出，case-table.tsx 那份（收整行）删掉改引。
 * runStatusKey 对 status 穷举但消费侧不写依赖 running 死分支的穷举
 * switch（runCase 返回恒为终态）。
 * stepKindLabelKey（DR 批2 Task 6）：结果行上的 stepKind 是 string（不是
 * schema 的 kind 联合）——运行结果页的步骤清单给对不上快照的子行、快照
 * 解析不出的父行出类型徽标时经它回 kindLabelKey 同一把钥匙，未知值回 null。
 * PA 批 3：步骤摘要对「确实按 frame 作用域执行」的步骤（frames 非空的
 * act/extract/expect 里 frames 未被忽略的形态/wait selector）加 `frame: <路径> `
 * 前缀（framePrefix）——「哪些形态消费 frames」的判据单份在
 * lib/frames-usage.ts（framesConsumedByStep），表单与闸共用。
 */
import type { TFunction } from "i18next";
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
import { framesConsumedByStep, type FrameScopedStep } from "./frames-usage";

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

/** 步骤 kind 全集——UitestStep 判别式的运行时镜像（core schema 只导出类型，
 *  没有常量表）：Record 的键写全才过编译，core 新增 kind 时这里跟着红 */
const STEP_KINDS: Record<UitestStep["kind"], true> = {
  goto: true,
  act: true,
  extract: true,
  expect: true,
  wait: true,
  screenshot: true,
  loop: true,
  branch: true,
};

const isStepKind = (stepKind: string): stepKind is UitestStep["kind"] =>
  Object.hasOwn(STEP_KINDS, stepKind);

/** 结果行上的 stepKind（string）→ 文案 key：已知 kind 回 kindLabelKey 同一把
 *  钥匙；不是（结果行带了 schema 里没有的值）回 null——调用方显示原值。
 *  结果行的 stepKind 只能是 string：对不上快照的子行、快照解析不出的父行
 *  都只能靠它出类型徽标（DR 批2 Task 6） */
export function stepKindLabelKey(stepKind: string): string | null {
  return isStepKind(stepKind) ? kindLabelKey(stepKind) : null;
}

/** 触发来源 → 徽标文案 key */
export function triggerTypeKey(triggerType: UitestTriggerType): string {
  return `uitest:run.trigger${upperFirst(triggerType)}`;
}

/** 步骤快照防御解析：成功得步骤序列，失败得空列表（RunView 快照对照 /
 *  heal-prompt 修复组装 / countSteps 三处同形 try/catch 兜底收敛单份，
 *  合后跟进批 DRY） */
export function parseStepsOrEmpty(stepsJson: string): UitestStep[] {
  try {
    return parseSteps(stepsJson);
  } catch {
    return [];
  }
}

/** 步骤计数（解析失败计 0——解析不了的说明由调用方自己出，如团队面板的只读说明，
 *  不在此重复抛错） */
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

/** 逗号分隔的标签输入 → 去首尾空格、去空项后的数组（不去重）。半角 `,` 与全角
 *  `，`（中文输入法打出来的）都当分隔符（DR 批 3 终审修复波 R-23——此前只认半角，
 *  「冒烟，回归」会成一个标签，而字段文案写的是「逗号分隔」）。parseCaseTags 的
 *  反向取数组；tagsToJson 与详情页保存链的 tagsJson（DR43：恒发，一个标签都没有时
 *  是 "[]"——清标签；新建对话框的 tagsToJson 空时回 undefined 不合用）共用 */
export function tagsToArray(text: string): string[] {
  return text
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

/** 逗号分隔的标签输入 → 去首尾空格、去空项后的数组 JSON；一个都不剩就不传
 *  （新建用例对话框的标签字段：空的可选键不传）。parseCaseTags 的反向 */
export function tagsToJson(text: string): string | undefined {
  const list = tagsToArray(text);
  return list.length > 0 ? JSON.stringify(list) : undefined;
}

/** 表格里一行的目录名：没目录、或目录已不在列表里（别处删了）都算「未分组」——
 *  用例表与运行记录表共用（DR 批4 Task 12） */
export function folderName(
  folderId: number | null,
  folderNames: ReadonlyMap<number, string>,
  t: TFunction,
): string {
  return (
    (folderId === null ? undefined : folderNames.get(folderId)) ??
    t("uitest:folder.ungrouped")
  );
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

export type ExpectMatcher = Extract<UitestStep, { kind: "expect" }>["matcher"];
type ActStep = Extract<UitestStep, { kind: "act" }>;

/** expect 摘要取值的 args 键（null = 该 matcher 的参数不进摘要）。dialog
 *  （PA 批 4c）与 text 同键——消息包含；download 的 name 可选（建议文件名
 *  的 glob），带了才进摘要。ai（批 4）与 text 同口径带引号——判定提示词
 *  是长文本，截断同款。step-sentence（DR 批2）的断言短语句取同一个键，
 *  matcher → 参数键的对应只在这一份 */
export function expectArgKey(
  matcher: ExpectMatcher,
): "text" | "contains" | "value" | "expected" | "name" | "prompt" | null {
  switch (matcher) {
    case "text":
    case "dialog":
      return "text";
    case "url":
      return "contains";
    case "value":
      return "value";
    case "count":
      return "expected";
    case "download":
      return "name";
    // 批 4（AI 判定）：ai 的判定提示词（长文本——摘要与句子都截断）
    case "ai":
      return "prompt";
    default:
      return null;
  }
}

/** 长文本进摘要/句子的截断口径（spec R7）：40 字符后接省略号（text 与批 4
 *  的 ai prompt 同款——prompt 是长文本，句子层（step-sentence 的断言
 *  短语句）也复用这份单份） */
export function truncateArgText(text: string): string {
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

/** expect 参数摘要（spec R7）：matcher 对应的期望值进摘要——带引号文本
 *  （text（文本语义）/ dialog（PA 批 4c）/ ai prompt（批 4——长文本））超
 *  40 字符截断（truncateArgText 单份），其余 k=v；无参数 matcher（visible/
 *  screenshot 无必须键）与没带可选键的不输出；screenshot 的 maxDiffRatio
 *  特例透出 */
function expectArgSummary(
  matcher: ExpectMatcher,
  args: Record<string, string | number>,
): string {
  if (matcher === "screenshot") {
    return args.maxDiffRatio !== undefined
      ? `maxDiffRatio=${args.maxDiffRatio}`
      : "";
  }
  const key = expectArgKey(matcher);
  if (key === null || args[key] === undefined) return "";
  if (key === "text" || key === "prompt") {
    return `"${truncateArgText(String(args[key]))}"`;
  }
  return `${key}=${args[key]}`;
}

/** 摘要 frame 前缀（PA 批 3）：frames 非空且执行面消费 frames
 *  （framesConsumedByStep——act 含 scroll、extract、expect 里 frames 未被忽略
 *  的形态、wait(selector)）返回 `frame: <framePathLabel> `（尾随空格接既有
 *  摘要）；frames 不被消费的形态（wait 非 selector 各态等）与 frames 缺省/
 *  空数组返回 ""。 */
function framePrefix(step: FrameScopedStep): string {
  const frames = framesOf(step);
  if (frames === undefined || frames.length === 0) return "";
  if (!framesConsumedByStep(step)) return "";
  return `frame: ${framePathLabel(frames)} `;
}

/** act 摘要的对话框处理后缀（PA 批 4c）：步骤带 dialog 时是 ` dialog:accept`
 *  （drag / upload 两支同样拼在行尾）；不带是空串——摘要逐字不变 */
function dialogSuffix(step: ActStep): string {
  return step.dialog === undefined ? "" : ` dialog:${step.dialog}`;
}

function actSummary(step: ActStep): string {
  const value = step.value !== undefined ? ` "${step.value}"` : "";
  const head = framePrefix(step);
  const dialog = dialogSuffix(step);
  if (step.action === "drag") {
    const target = locatorsSummary(step.to ?? []);
    return `${head}drag ${locatorsSummary(step.locators)} → ${target}${dialog}`;
  }
  // upload 只列文件名、不显示内容（内容可能很长或是 base64）；没有文件
  // （编辑器里刚切到 upload，files 键还不存在）不带括号
  if (step.action === "upload") {
    const names = (step.files ?? []).map((file) => file.name);
    const list = names.length > 0 ? `（${names.join(", ")}）` : "";
    return `${head}upload ${locatorsSummary(step.locators)}${list}${dialog}`;
  }
  return `${head}${step.action} ${locatorsSummary(step.locators)}${value}${dialog}`;
}

/** wait 分支要点：selector 定位 / url 地址 / timeout 时长 / netMock 的
 *  地址模式与次数 / networkidle 网络空闲（PA 批 4a 清偿台账 P2-10 (c)：
 *  此前 netMock / networkidle 落入 selector 尾分支、只印「selector」）。
 *  非 selector 各态不加 frame 前缀由 framePrefix 的判据把守
 *  （framesConsumedByStep 对 wait 非 selector 态为假），各分支另受提前
 *  返回保护。 */
function waitSummary(step: Extract<UitestStep, { kind: "wait" }>): string {
  if (step.for === "url") return `url ${step.url ?? ""}`.trim();
  if (step.for === "timeout") return `timeout ${step.ms ?? 0}ms`;
  if (step.for === "netMock") {
    const times = step.times !== undefined ? ` × ${step.times}` : "";
    return `netMock ${step.urlPattern ?? ""}${times}`.trim();
  }
  if (step.for === "networkidle") return "networkidle";
  const head = framePrefix(step);
  const chain = step.locators ? locatorsSummary(step.locators) : "";
  return `${head}selector ${chain}`.trim();
}

/** 各 kind 摘要正文（kind 名/图标之外的补充信息；DR 批4 Task 11 起只有编辑器
 *  StepsEditor 的卡片摘要消费——运行结果页的清单走 lib/step-sentence） */
export function stepSummaryText(step: UitestStep): string {
  switch (step.kind) {
    case "goto":
      return step.url;
    case "act":
      return actSummary(step);
    case "expect": {
      const argText = expectArgSummary(step.matcher, step.args);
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
