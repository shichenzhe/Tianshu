// src-react/domains/ai/uitest/components/editor/step-forms.tsx
/**
 * 六 kind 结构化表单分派（编辑器第一批 Task 5，spec R1/R3 与 §5；批7 补
 * loop/branch 块表单）：
 * - makeDefaultStep：kind → 默认模板步（R3——新增即刻可见可编辑，允许
 *   暂不完整，保存闸拦截在 StepsEditor 层）；
 * - stepIncompleteReason：字段级完整度单源（§5 双层校验的前置层，zod
 *   parseSteps 仍作最终防线）——返回 i18n key（reasonUrl 等），卡片层
 *   `` t(`uitest:editor.${reason}`) `` 渲染；R3 裁定：loop/branch 卡片级
 *   只查块自身（over/count 恰一、块非空、条件非空）不递归子步——递归
 *   归 firstIncompleteStep（保存闸），避免子列表编辑中整块恒红；
 * - firstIncompleteStep（批7 递归化）：进块 steps/then/else 查子步——
 *   index=顶层块 index、reason=块内首个不完整子步键、childIndex 可选
 *   精确标注（两消费点 CaseDetailView/TeamLibraryPanel 的
 *   `` t("uitest:editor.incomplete") `` toast 签名零改动）；
 * - StepForm：受控分派表单——任何输入变更即 onChange 整步新对象（不可
 *   变，不维护内部步骤副本）；可选字段（timeoutMs/not/value/note/ms/
 *   args 条目）空值=不写键（产出对象不含 undefined 值键——往返零改
 *   写）；act.action / expect.matcher / wait.for 用 Select 枚举（原始
 *   枚举值作选项文案，与 display 摘要口径一致），值字段按枚举条件渲染；
 *   expect 参数键约定与 driver 对齐（text/contains/value/expected/name，
 *   attr 的 value 可选=缺省存在性断言，screenshot 另有可选 maxDiffRatio）；
 *   wait 枚举含 netMock（urlPattern 必填 + times 可选两附加输入）与
 *   networkidle（批7 枚举对齐 schema 全集）；depth 透传（批7）——loop/branch
 *   块体的子列表挂 StepListEditor depth+1（块内禁再嵌块）。
 * - PA 批 3（Task 7，所在框架）：stepIncompleteReason 在既有检查通过后、
 *   按 framesGuardedByGate 查 frames（frameIncompleteReason——空层
 *   reasonFrameLevel、层内 hint 值空 reasonFrameValue；出区块的四个分支与
 *   带 locators 的 screenshot 查，其余不查）；四表单在定位链之后挂
 *   「所在框架」区块（FramePathField → FramePathEditor，删到最后一层即
 *   删 frames 键），是否挂载按 formShowsFrameBlock。切换形态时 frames 的
 *   去留——act 动作之间切换一律保留（PA 批 4a Task 8 起 scroll 也进
 *   frame，此前「切到 scroll 清全部」已随台账 P2-6 清偿而撤销）；expect
 *   切到 url / title 只清不完整的（完整路径的保留——断言执行面与摘要
 *   忽略它，失败步补捕与插值仍按它取 frame；PA 批 4c Task 6 起切到 dialog /
 *   download 同此口径）、切到 screenshot 保留
 *   （switchExpectMatcher）；wait 切到非 selector 态照 locators 的既有
 *   口径清（switchWaitTarget 清键表）。判据单份在 lib/frames-usage.ts。
 * - PA 批 4a Task 8（2026-12-12，动作面）：动作枚举改引 core 的
 *   ACT_ACTIONS（单份）；drag 的目标定位链 step.to——切到 drag 带出一条空
 *   css hint、切离 drag 删键（switchActAction），ActForm 仅 drag 步出
 *   DragTargetField（第二个 LocatorChainEditor，可编辑、可拾取——
 *   onPick 第二参 "to"），完整度另查 dragTargetReason。
 * - PA 批 4b Task 8（2026-12-15，上传）：ActForm 在 DragTargetField 之后为
 *   upload 步挂上传文件列表区块（UploadFilesField——手写文件、「选取本机
 *   文件」并入，两个上限在那边收口），完整度另查 uploadFilesReason；
 *   switchActAction 切换动作一律先删 files 键（切到 upload 时不带出空文件
 *   ——完整度闸报 reasonUploadFiles；切离 upload 时连同 to 一起删）。
 * - stepsDraftError（PA 批 4b 合并后补充修复，台账 P3-12）：表单模式草稿
 *   的 schema 校验——CaseDetailView 与团队区 CentralCaseEditor 两处保存点
 *   在完整度闸之后、发请求之前过一遍 parseSteps（JSON 模式既有同款错误
 *   面）；完整度闸不镜像的规则（上传文件名含 / 或反斜杠、内容长度上限、
 *   frames × maskLocators 互斥等）不再经表单模式落库。
 * - PA 批 4c Task 2（2026-12-15，契约）：schema 的 expect matcher 增 dialog /
 *   download 两个事件断言——expectArgFields 先落无参臂（穷举闭合），下拉
 *   清单 EXPECT_MATCHERS 与真字段由 Task 6 补齐（见下）。
 * - PA 批 4c Task 6（2026-12-15，编辑器）：act 高级区加「对话框处理」下拉
 *   （DialogField——缺省项删 dialog 键、accept / dismiss 写键，枚举引 core
 *   的 ACT_DIALOGS；dialog 任何动作都可带，切换动作一律保留）；expect 的
 *   EXPECT_MATCHERS 补齐 dialog / download（13 项）——dialog 必需 args.text
 *   （消息包含）、download 可选 args.name（文件名 glob），两者无定位（免定位
 *   集合在 lib/frames-usage.ts：不出定位链编辑器与所在框架区块、闸不查
 *   frames、切过去只清不完整的 frames）。
 * 表单头 kind 图标复用 components/step-kind 的 KIND_ICON（单源：与步骤时间线、
 * 步骤编辑器同一份映射）。
 */
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  ACT_ACTIONS,
  ACT_DIALOGS,
  serializeSteps,
} from "@tianshu/core/uitest/schema";
import type {
  ActDialog,
  BranchCondition,
  FramePath,
  LocatorChain,
  UitestStep,
} from "@tianshu/core/uitest/schema";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { KIND_ICON } from "../step-kind";
import { kindLabelKey, parseStepsError } from "../../lib/display";
import {
  formShowsFrameBlock,
  framesGuardedByGate,
  LOCATOR_EXEMPT_MATCHERS,
} from "../../lib/frames-usage";
import { hintValueOf, LocatorChainEditor } from "./locator-chain-editor";
import { FramePathEditor } from "./frame-path-editor";
import { UploadFilesField, uploadFilesReason } from "./upload-files-field";
// 批7 块表单子列表内核（与 steps-editor 循环 import：双方均函数声明组件，
// 绑定仅渲染期解引，ESM live binding 安全——见 steps-editor 头注）
import { StepListEditor } from "./steps-editor";

type GotoStep = Extract<UitestStep, { kind: "goto" }>;
type ActStep = Extract<UitestStep, { kind: "act" }>;
type ExtractStep = Extract<UitestStep, { kind: "extract" }>;
type ExpectStep = Extract<UitestStep, { kind: "expect" }>;
type WaitStep = Extract<UitestStep, { kind: "wait" }>;
type ScreenshotStep = Extract<UitestStep, { kind: "screenshot" }>;
type LoopStep = Extract<UitestStep, { kind: "loop" }>;
type BranchStep = Extract<UitestStep, { kind: "branch" }>;

/** 表单产出汇（整步新对象上抛） */
type StepSink = (next: UitestStep) => void;

/** kind → 默认模板步（spec R3；空 selector 等属暂不完整态，§5 保存闸拦截）。
 *  EN3（工程版批 1）：loop/branch 两臂编译闭合；批7 R2 裁定保持现款模板
 *  形状——loop 落 count:2 固定次数源（无 over 键）、branch 显式 else:[] */
export function makeDefaultStep(kind: UitestStep["kind"]): UitestStep {
  switch (kind) {
    case "goto":
      return { kind: "goto", url: "/" };
    case "act":
      return {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "" }],
      };
    case "extract":
      return { kind: "extract", name: "", schemaHint: "" };
    case "expect":
      return { kind: "expect", matcher: "visible", locators: [], args: {} };
    case "wait":
      return { kind: "wait", for: "timeout", ms: 1000 };
    case "screenshot":
      return { kind: "screenshot" };
    case "loop":
      return { kind: "loop", count: 2, steps: [] };
    case "branch":
      return {
        kind: "branch",
        condition: { left: "", op: "eq", right: "" },
        then: [],
        else: [],
      };
  }
}

/** expect matcher → 必需参数的 args 键（与 driver REQUIRED_ARG_KEY 同约定；
 *  EN4 既有：title 与 text 同键 args.text；批7 R6：attr 必需收窄仅
 *  args.name——value 可选（缺省只验属性存在性，driver attr probe 同款
 *  语义——批 2「name+value 两键必填」旧约定已废）；visible/enabled/
 *  editable/checked 无参——否定态走 not 反转；PA 批 4c：dialog 必需
 *  args.text（消息包含），download 无必需键（args.name 可选，缺省任意）；
 *  AI 判定批 4（AJ22/AJ24 编辑器闸）：ai 必需 args.prompt——三处守的
 *  渲染层一守（发布闸在 uitest-ipc 的 casePublishToTeam、驱动侧在
 *  core runner 的 runAiExpect，缺口/纯空白都拦——空白串不是提示词） */
const EXPECT_REQUIRED_KEYS: Partial<
  Record<ExpectStep["matcher"], readonly string[]>
> = {
  text: ["text"],
  url: ["contains"],
  value: ["value"],
  count: ["expected"],
  title: ["text"],
  attr: ["name"],
  dialog: ["text"],
  ai: ["prompt"],
};

/** 定位链里是否有 hint 的值字段为空（trim 后长度 0）——act 源定位链、
 *  drag 目标定位链的完整度与 frame 路径层内完整度共用谓词 */
function hasEmptyHintValue(chain: LocatorChain): boolean {
  return chain.some((hint) => hintValueOf(hint).trim().length === 0);
}

/** PA 批 4a：drag 的目标定位链完整度（非 drag 恒 null）——to 缺或空链
 *  reasonDragTo，目标 hint 值空 reasonLocatorValue */
function dragTargetReason(step: ActStep): string | null {
  if (step.action !== "drag") return null;
  if (step.to === undefined || step.to.length === 0) return "reasonDragTo";
  return hasEmptyHintValue(step.to) ? "reasonLocatorValue" : null;
}

/** frame 路径完整度（PA 批 3）：逐层查——先空层（没有任何 hint →
 *  reasonFrameLevel，schema 每层 min(1) 的前置镜像）再层内 hint 值字段空
 *  （reasonFrameValue，与 act 分支同口径）；frames 缺省或全部无问题 →
 *  null。 */
function frameIncompleteReason(frames: FramePath | undefined): string | null {
  for (const level of frames ?? []) {
    if (level.length === 0) return "reasonFrameLevel";
    if (hasEmptyHintValue(level)) return "reasonFrameValue";
  }
  return null;
}

/**
 * 完整度单源（§5）：返回 i18n key（null=完整）。goto.url 空；act.locators
 * 空/hint 值字段空；extract.name/schemaHint 空；expect 按 matcher 键约定
 * 缺 args（visible 等无参 matcher 不查）；wait.url/ms 按分支（批7 补
 * netMock 查 urlPattern——driver 缺字段快速抛错的前置镜像、networkidle
 * 无参恒过；fix round R1 P2：netMock 另查 times int≥1 边界）；screenshot
 * 恒通过。EN3 扩展：loop 查 over/count 恰一与块非空，branch 查条件与
 * then 非空（schema refine 的前置镜像，zod 仍是最终防线）；批8 F3：
 * branch 另查 op≠exists 右值非空（runner right ?? "" 静默走 else 的
 * 前置镜像——exists 不带右值合法）；fix round R1
 * P2-1：loop 另查 count 1-100 整数边界（schema int().min(1).max(100)
 * 前置镜像）。PA 批 3：act / extract / expect / wait(selector) 四分支在
 * 既有检查通过后、按 framesGuardedByGate 查 frames
 * （frameIncompleteReason——空层 reasonFrameLevel、层内值空
 * reasonFrameValue）：出区块的形态都查，另加带 locators 的 screenshot
 * （表单不出区块，闸照数据查）；不消费 frames 的形态（expect 的 url /
 * title / dialog / download、不带 locators 的 screenshot、wait 非 selector）
 * 不查——判据单份在 lib/frames-usage.ts。PA 批 4a Task 8：act 分支在源定位链之后另查 drag
 * 的目标定位链（dragTargetReason——to 缺/空链 reasonDragTo、目标 hint 值空
 * reasonLocatorValue；非 drag 恒过）；act 的 scroll 进 frame 后闸照查
 * frames。PA 批 4b Task 8：act 分支在 drag 目标链之后另查 upload 的文件
 * 列表（uploadFilesReason——无文件 reasonUploadFiles、文件名空
 * reasonUploadFileName、内容空 reasonUploadFileContent、内容恰为修复提示
 * 里的哨兵串 reasonUploadFileOmitted（PA 批 4b 终审修复波）；非 upload
 * 恒过）。PA 批 4c Task 6：expect 的 dialog 必需 args.text（缺 →
 * reasonArg）；dialog / download 免定位、不触达 frames（免定位集合单份在
 * lib/frames-usage.ts——不带 locators 不报 reasonLocators，闸不查 frames）。
 * 批7 R3 裁定：
 * 块 kind 卡片级（红边/尾缀消费）只查块自身不递归子步——递归归
 * firstIncompleteStep（保存闸），避免子列表编辑中整块恒红。
 */
export function stepIncompleteReason(step: UitestStep): string | null {
  switch (step.kind) {
    case "goto":
      return step.url.trim().length === 0 ? "reasonUrl" : null;
    case "act": {
      if (step.locators.length === 0) return "reasonLocators";
      if (hasEmptyHintValue(step.locators)) return "reasonLocatorValue";
      // PA 批 4a：drag 的目标定位链（非 drag 恒 null）
      const targetReason = dragTargetReason(step);
      if (targetReason !== null) return targetReason;
      // PA 批 4b：upload 的文件列表（非 upload 恒 null）
      const uploadReason = uploadFilesReason(step);
      if (uploadReason !== null) return uploadReason;
      // PA 批 3：frames 只在闸看管的形态查（act 恒查——PA 批 4a 起含 scroll）
      return framesGuardedByGate(step)
        ? frameIncompleteReason(step.frames)
        : null;
    }
    case "extract":
      if (step.name.trim().length === 0) return "reasonName";
      if (step.schemaHint.trim().length === 0) return "reasonSchemaHint";
      return framesGuardedByGate(step)
        ? frameIncompleteReason(step.frames)
        : null;
    case "expect": {
      if (
        !LOCATOR_EXEMPT_MATCHERS.has(step.matcher) &&
        step.locators !== undefined &&
        step.locators.length === 0
      )
        return "reasonLocators";
      const required = EXPECT_REQUIRED_KEYS[step.matcher];
      if (
        required !== undefined &&
        required.some(
          (key) =>
            step.args[key] === undefined ||
            String(step.args[key]).trim().length === 0,
        )
      )
        return "reasonArg";
      // PA 批 3：带 locators 的 screenshot 照数据查，url / title、不带
      // locators 的 screenshot 与 dialog / download（PA 批 4c）不查
      return framesGuardedByGate(step)
        ? frameIncompleteReason(step.frames)
        : null;
    }
    case "wait":
      if (step.for === "url")
        return step.url !== undefined && step.url.trim().length > 0
          ? null
          : "reasonWait";
      if (step.for === "timeout")
        return step.ms !== undefined && step.ms > 0 ? null : "reasonWait";
      // 批7：netMock 必填 urlPattern（driver netMock 分支缺字段快速抛错
      // ——配置错误前置镜像）；networkidle 无参恒过
      if (step.for === "netMock") {
        if (
          step.urlPattern === undefined ||
          step.urlPattern.trim().length === 0
        )
          return "reasonWait";
        // fix round R1 P2：times int≥1 边界镜像（schema zod int().min(1)
        // 前置——防 serializeSteps 纯 stringify 落库假绿、重放才拒收；
        // 缺席走 driver 缺省 1 合法，照 Task 1 fix R1 count 同款模式）
        if (
          step.times !== undefined &&
          (!Number.isInteger(step.times) || step.times < 1)
        )
          return "reasonWaitTimes";
        return null;
      }
      if (step.for === "networkidle") return null;
      // selector（上方四态已返回）：定位链在场后查 frames（PA 批 3——
      // selector 是 wait 唯一出区块的形态，判据在此恒为真，写法与其它三支统一）
      if (step.locators === undefined || step.locators.length === 0)
        return "reasonLocators";
      return framesGuardedByGate(step)
        ? frameIncompleteReason(step.frames)
        : null;
    case "screenshot":
      return null;
    case "loop":
      if ((step.over !== undefined) === (step.count !== undefined))
        return "reasonLoopSource";
      if (step.over !== undefined && step.over.trim().length === 0)
        return "reasonLoopSource";
      // fix round R1 P2-1：count 1-100 整数边界镜像（schema zod
      // int().min(1).max(100) 前置——防 serializeSteps 纯 stringify 落库
      // 假绿、重放才拒收；恰一守卫保证此处 count 在场必 over 缺席）
      if (
        step.count !== undefined &&
        (!Number.isInteger(step.count) || step.count < 1 || step.count > 100)
      )
        return "reasonLoopCount";
      return step.steps.length === 0 ? "reasonBlockSteps" : null;
    case "branch":
      if (step.condition.left.trim().length === 0)
        return "reasonBranchCondition";
      // 批8 F3：op≠exists 必填右值——空右值在 runner 被静默走 else
      // （right ?? ""），闸层前置镜像拦截；exists 不带右值合法
      if (
        step.condition.op !== "exists" &&
        (step.condition.right === undefined ||
          step.condition.right.trim().length === 0)
      )
        return "reasonBranchRight";
      return step.then.length === 0 ? "reasonBlockSteps" : null;
  }
}

/**
 * 首个不完整步检索（保存闸共用单源，第三批 Task 2 抽取；批7 递归化）：
 * 返回 0 基 index 与 stepIncompleteReason 的 i18n key
 * （`uitest:editor.<reason>` 消费）；全完整（含空序列）null。
 * CaseDetailView 与团队区 CentralCaseEditor 保存前完整度闸共用——toast
 * 文案「第 index+1 步不完整：<原因>」。递归语义：块（loop/branch）自身
 * 完整后进块体查子步——index=顶层块 index（toast 定位到块卡，展开即见
 * 红边子卡）、reason=块内首个不完整子步键、childIndex 可选精确标注
 * （0 基子列表 index；两消费点签名兼容零改动）。
 */
export interface IncompleteStepInfo {
  index: number;
  reason: string;
  /** 块内首个不完整子步的 0 基 index（非块步/块自身不完整时缺席） */
  childIndex?: number;
}

export function firstIncompleteStep(
  steps: UitestStep[],
): IncompleteStepInfo | null {
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const reason = stepIncompleteReason(step);
    if (reason !== null) return { index, reason };
    // 块自身完整（R3：over/count 恰一、块非空、条件非空）→ 递归查子步
    if (step.kind === "loop") {
      const child = firstIncompleteStep(step.steps);
      if (child !== null) {
        return { index, reason: child.reason, childIndex: child.index };
      }
    } else if (step.kind === "branch") {
      const thenChild = firstIncompleteStep(step.then);
      if (thenChild !== null) {
        return { index, reason: thenChild.reason, childIndex: thenChild.index };
      }
      const elseChild = firstIncompleteStep(step.else ?? []);
      if (elseChild !== null) {
        return { index, reason: elseChild.reason, childIndex: elseChild.index };
      }
    }
  }
  return null;
}

/**
 * 草稿来源的步骤解析结果（PA 批 4b 终审修复波，终审 I-1）：详情面
 * （CaseDetailView / 团队区 CentralCaseDetailSection）转只读与保存闸的
 * 判据单源——stepsJson 解析失败返回可读原因，可解析返回 null；不是字符串
 * （异常的行、测试替身缺字段）同按解析失败处理。此前两处用
 * parseStepsOrEmpty 起草，解析失败被吞成空草稿：编辑器显示零步、不报错，
 * 完整度门对空数组放行，点保存把步骤写回 "[]"。
 */
export function stepsSourceError(stepsJson: string | undefined): string | null {
  return parseStepsError(stepsJson ?? "");
}

/**
 * 表单模式草稿的 schema 校验（PA 批 4b 合并后补充修复，台账 P3-12）：两处
 * 表单模式保存点（CaseDetailView / 团队区 CentralCaseEditor）在完整度闸
 * 之后过一遍——完整度闸不镜像 schema 的全部规则（上传文件名含 `/` 或反斜
 * 杠、内容长度上限、frames × maskLocators 互斥等），这类步骤此前能落库，
 * 落库后详情面转只读（stepsSourceError 守卫），编辑器里没有修复出口。
 * 返回可读原因（JSON 模式既有的 editor.stepsInvalid 同款错误面消费），
 * 过得了 schema 返回 null。校验逻辑不在此重复——单份在 core 的 parseSteps。
 */
export function stepsDraftError(steps: UitestStep[]): string | null {
  return parseStepsError(serializeSteps(steps));
}

/** 步骤解析失败的说明与保存被拒的 toast 共用一句（终审修复波）：JSON 模式
 *  既有的 editor.stepsInvalid（带原因）+ 已转为只读（detail.stepsReadOnly） */
export function stepsReadOnlyNote(t: TFunction, message: string): string {
  return `${t("uitest:editor.stepsInvalid", { message })}${t(
    "uitest:detail.stepsReadOnly",
  )}`;
}

/** 数值输入解析：空/非有限数 → undefined（可选键剔除语义） */
function numberOrUndefined(text: string): number | undefined {
  if (text.trim() === "") return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 可选键不可变更新：undefined 时剔除键（产出对象不写 undefined 值键） */
function withOptionalKey<T extends object, K extends keyof T>(
  step: T,
  key: K,
  value: T[K] | undefined,
): T {
  const next = { ...step };
  const writable = next as Record<string, unknown>;
  if (value === undefined) {
    delete writable[key as string];
  } else {
    writable[key as string] = value;
  }
  return next;
}

/** expect args 单键不可变更新：空值剔除键（args 本体恒在——schema 必键） */
function withArg(
  step: ExpectStep,
  key: string,
  value: string | number | undefined,
): ExpectStep {
  const args = { ...step.args };
  if (value === undefined || value === "") {
    delete args[key];
  } else {
    args[key] = value;
  }
  return { ...step, args };
}

/** expect 参数输入描述（matcher 条件字段；空数组=无参数输入——visible
 *  及无参属性态 enabled/editable/checked，否定语义走 not 反转）。
 *  EN4 既有：title 与 text 同键（args.text）；批7 R6：attr 为 name
 *  必需 + value 可选双输入（可选输入空值经 withArg 剔除键——缺省即
 *  存在性断言语义，非批 2 旧「双键必填」约定）；PA 批 4c：dialog 必需
 *  args.text（消息包含，与 text 同键），download 可选 args.name（建议文件名
 *  的 glob，空值剔除键=任意文件）；AI 判定批 4（AJ22）：ai 必需
 *  args.prompt（判定提示词）——它是长文本，控件走 Textarea（编辑器首个
 *  textarea 字段，multiline 标记；写回同 withArg 形态，空值剔除键） */
function expectArgFields(matcher: ExpectStep["matcher"]): {
  key: string;
  labelKey: string;
  numeric: boolean;
  /** 长文本字段（AI 判定批 4 的 ai.prompt）：控件换 Textarea */
  multiline?: boolean;
}[] {
  switch (matcher) {
    case "text":
      return [
        { key: "text", labelKey: "uitest:editor.fieldArgText", numeric: false },
      ];
    case "url":
      return [
        {
          key: "contains",
          labelKey: "uitest:editor.fieldArgContains",
          numeric: false,
        },
      ];
    case "value":
      return [
        {
          key: "value",
          labelKey: "uitest:editor.fieldArgValue",
          numeric: false,
        },
      ];
    case "count":
      return [
        {
          key: "expected",
          labelKey: "uitest:editor.fieldArgExpected",
          numeric: true,
        },
      ];
    case "screenshot":
      return [
        {
          key: "maxDiffRatio",
          labelKey: "uitest:editor.fieldArgMaxDiffRatio",
          numeric: true,
        },
      ];
    case "title":
      return [
        { key: "text", labelKey: "uitest:editor.fieldArgText", numeric: false },
      ];
    case "attr":
      return [
        {
          key: "name",
          labelKey: "uitest:editor.fieldArgAttrName",
          numeric: false,
        },
        {
          key: "value",
          labelKey: "uitest:editor.fieldArgAttrValue",
          numeric: false,
        },
      ];
    case "dialog":
      return [
        {
          key: "text",
          labelKey: "uitest:editor.fieldArgDialogText",
          numeric: false,
        },
      ];
    case "download":
      return [
        {
          key: "name",
          labelKey: "uitest:editor.fieldArgDownloadName",
          numeric: false,
        },
      ];
    case "ai":
      return [
        {
          key: "prompt",
          labelKey: "uitest:editor.fieldArgAiPrompt",
          numeric: false,
          // 批 4：判定提示词是长文本——控件换 Textarea（见 expectArgFields 头注）
          multiline: true,
        },
      ];
    case "visible":
    case "enabled":
    case "editable":
    case "checked":
      return [];
  }
}

/** 枚举 Select 选项（原始枚举值即选项文案——与 display 摘要口径一致）；
 *  批7 对齐 schema zod 枚举全集：expect 11 项（含 EN4 五属性态 attr/
 *  title/enabled/editable/checked）、wait 5 项（含 EN4 netMock/networkidle）；
 *  PA 批 4c Task 6 起 expect 13 项（末尾 dialog / download 两个事件断言，
 *  序照 schema 枚举）。
 *  AI 判定批 4（AJ22）起 expect 14 项（末尾再加 ai——判定走 judge 端口
 *  的 AI 断言，序照 schema 枚举）。
 *  act 动作枚举 PA 批 4a 起改引 core 的 ACT_ACTIONS（单份） */
const EXPECT_MATCHERS: ExpectStep["matcher"][] = [
  "text",
  "visible",
  "url",
  "value",
  "count",
  "attr",
  "title",
  "enabled",
  "editable",
  "checked",
  "screenshot",
  "dialog",
  "download",
  "ai",
];
const WAIT_TARGETS: WaitStep["for"][] = [
  "selector",
  "url",
  "timeout",
  "netMock",
  "networkidle",
];

/** branch 条件 op 枚举（原始枚举值即选项文案——与 display 摘要口径一致） */
const BRANCH_OPS: BranchCondition["op"][] = ["eq", "neq", "contains", "exists"];

/** act 消费 value 的动作（click/hover 无值；scroll 的 value 为像素量） */
function actUsesValue(action: ActStep["action"]): boolean {
  return (
    action === "fill" ||
    action === "select" ||
    action === "press" ||
    action === "scroll"
  );
}

/** 标注字段块：Label 关联 + 控件 */
function Field({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** 可选高级字段行（timeoutMs / not 等）：细分隔线区隔主字段 */
function AdvancedRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-4 border-t border-border/50 pt-3">
      {children}
    </div>
  );
}

/** 超时输入（goto/act/expect/wait 共用；空=不写键） */
function TimeoutField<T extends { timeoutMs?: number }>({
  step,
  onChange,
  id,
  label,
}: {
  step: T;
  onChange: (next: T) => void;
  id: string;
  label: string;
}) {
  return (
    <Field id={id} label={label}>
      <Input
        id={id}
        type="number"
        className="w-40"
        value={step.timeoutMs ?? ""}
        onChange={(event) =>
          onChange(
            withOptionalKey(
              step,
              "timeoutMs",
              numberOrUndefined(event.target.value),
            ),
          )
        }
      />
    </Field>
  );
}

/** 所在框架区块挂载（PA 批 3；act / extract / expect / wait 四表单共用，
 *  各表单按 formShowsFrameBlock 判定是否挂）：区块回写经 withOptionalKey
 *  ——删到最后一层（onChange(undefined)）即删 frames 键 */
function FramePathField<T extends { frames?: FramePath }>({
  step,
  onChange,
}: {
  step: T;
  onChange: (next: T) => void;
}) {
  return (
    <FramePathEditor
      frames={step.frames ?? []}
      onChange={(frames) => onChange(withOptionalKey(step, "frames", frames))}
    />
  );
}

/** 「对话框处理」下拉缺省项的值（PA 批 4c）——不是枚举值：Select 的 item
 *  值不能是空串，用 "default" 占位；步骤不带 dialog 键时下拉停在它上面 */
const DIALOG_DEFAULT = "default";

/** PA 批 4c：「对话框处理」下拉的切换产物——缺省项等于不带 dialog 键（删键，
 *  运行期按 Playwright 缺省取消），accept / dismiss 写键（照 switchActAction
 *  等切换函数的先例：切换逻辑独立成纯函数） */
function withDialogChoice(step: ActStep, choice: string): ActStep {
  if (choice === DIALOG_DEFAULT) {
    return withOptionalKey(step, "dialog", undefined);
  }
  return { ...step, dialog: choice as ActDialog };
}

/** 对话框处理的三个选项：缺省项（文案走 t）+ 枚举两项（原始枚举值即文案） */
function DialogOptions() {
  const { t } = useTranslation(["uitest"]);
  return (
    <>
      <SelectItem value={DIALOG_DEFAULT}>
        {t("uitest:editor.fieldDialogDefault")}
      </SelectItem>
      {ACT_DIALOGS.map((dialog) => (
        <SelectItem key={dialog} value={dialog}>
          {dialog}
        </SelectItem>
      ))}
    </>
  );
}

interface DialogFieldProps {
  step: ActStep;
  onChange: StepSink;
}

/** 对话框处理下拉（PA 批 4c）：act 高级区——本步触发的 alert / confirm /
 *  prompt 怎么处理。任何动作都可带（切换动作保留，见 switchActAction）。
 *  触发器定宽：缺省项文案长、枚举值短，不定宽时这一格随选项缩放（照
 *  locator-chain-editor 的 by 下拉给定宽的做法） */
function DialogField({ step, onChange }: DialogFieldProps) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  return (
    <Field id={`${uid}-dialog`} label={t("uitest:editor.fieldDialog")}>
      <Select
        value={step.dialog ?? DIALOG_DEFAULT}
        onValueChange={(choice) => onChange(withDialogChoice(step, choice))}
      >
        <SelectTrigger id={`${uid}-dialog`} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <DialogOptions />
        </SelectContent>
      </Select>
    </Field>
  );
}

function GotoForm({ step, onChange }: { step: GotoStep; onChange: StepSink }) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  return (
    <>
      <Field id={`${uid}-url`} label={t("uitest:editor.fieldUrl")}>
        <Input
          id={`${uid}-url`}
          value={step.url}
          onChange={(event) => onChange({ ...step, url: event.target.value })}
        />
      </Field>
      <AdvancedRow>
        <TimeoutField
          step={step}
          onChange={onChange}
          id={`${uid}-timeout`}
          label={t("uitest:editor.fieldTimeout")}
        />
      </AdvancedRow>
    </>
  );
}

/** PA 批 4a：act.action 切换产物——frames 一律保留（scroll 也进 frame）。PA 批
 *  4b：files 只属于 upload——先删（切离 upload 删键，schema 拒收非 upload 带
 *  files；切到 upload 时 step 本就不带，也不带出空文件——完整度闸报
 *  reasonUploadFiles，区块里手动添加或选取）。切到 drag 带出一条空的 css
 *  目标 hint（表单立刻可编辑、完整度闸拦得住），切离 drag 删掉 to 键（to
 *  只属于 drag——schema 拒收非 drag 带 to）；value 等其余键照旧不动（照
 *  switchWaitTarget 的 withOptionalKey 删键写法） */
function switchActAction(step: ActStep, action: ActStep["action"]): ActStep {
  const next: ActStep = withOptionalKey(
    { ...step, action },
    "files",
    undefined,
  );
  if (action === "drag") {
    return step.to === undefined
      ? { ...next, to: [{ by: "css", selector: "" }] }
      : next;
  }
  return withOptionalKey(next, "to", undefined);
}

/** drag 的目标定位链（PA 批 4a）——仅 ActForm 对 drag 步渲染：第二个
 *  LocatorChainEditor，行「选取元素」上提 onPick(hintIndex, "to")（未传
 *  onPick 不出按钮——与源定位链同口径），详情页的录制编排
 *  hooks/use-case-recorder 据此回填 step.to */
interface DragTargetFieldProps {
  step: ActStep;
  onChange: StepSink;
  onPick?: PickHintHandler;
}

function DragTargetField({ step, onChange, onPick }: DragTargetFieldProps) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  return (
    <Field id={`${uid}-to`} label={t("uitest:editor.fieldDragTo")}>
      <LocatorChainEditor
        chain={step.to ?? []}
        onChange={(to) => onChange({ ...step, to })}
        {...(onPick !== undefined
          ? { onPick: (hintIndex: number) => onPick(hintIndex, "to") }
          : {})}
      />
    </Field>
  );
}

function ActForm({
  step,
  onChange,
  onPick,
}: {
  step: ActStep;
  onChange: StepSink;
  onPick?: PickHintHandler;
}) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${uid}-action`} label={t("uitest:editor.fieldAction")}>
          <Select
            value={step.action}
            onValueChange={(action) =>
              // PA 批 4a：frames 一律保留；drag 带出/删 to 见 switchActAction
              onChange(switchActAction(step, action as ActStep["action"]))
            }
          >
            <SelectTrigger id={`${uid}-action`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACT_ACTIONS.map((action) => (
                <SelectItem key={action} value={action}>
                  {action}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {actUsesValue(step.action) && (
          <Field id={`${uid}-value`} label={t("uitest:editor.fieldValue")}>
            <Input
              id={`${uid}-value`}
              value={step.value ?? ""}
              onChange={(event) =>
                onChange(
                  withOptionalKey(
                    step,
                    "value",
                    event.target.value === "" ? undefined : event.target.value,
                  ),
                )
              }
            />
          </Field>
        )}
      </div>
      <LocatorChainEditor
        chain={step.locators}
        onChange={(locators) => onChange({ ...step, locators })}
        {...(onPick !== undefined ? { onPick } : {})}
      />
      {step.action === "drag" && (
        <DragTargetField
          step={step}
          onChange={onChange}
          {...(onPick !== undefined ? { onPick } : {})}
        />
      )}
      {step.action === "upload" && (
        <UploadFilesField step={step} onChange={onChange} />
      )}
      {formShowsFrameBlock(step) && (
        <FramePathField step={step} onChange={onChange} />
      )}
      <AdvancedRow>
        {/* PA 批 4c：对话框处理——任何动作都可带，不属于某个动作的专属字段 */}
        <DialogField step={step} onChange={onChange} />
        <TimeoutField
          step={step}
          onChange={onChange}
          id={`${uid}-timeout`}
          label={t("uitest:editor.fieldTimeout")}
        />
      </AdvancedRow>
    </>
  );
}

function ExtractForm({
  step,
  onChange,
  onPick,
}: {
  step: ExtractStep;
  onChange: StepSink;
  onPick?: (hintIndex: number) => void;
}) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${uid}-name`} label={t("uitest:editor.fieldExtractName")}>
          <Input
            id={`${uid}-name`}
            value={step.name}
            onChange={(event) =>
              onChange({ ...step, name: event.target.value })
            }
          />
        </Field>
        <Field id={`${uid}-schema`} label={t("uitest:editor.fieldSchemaHint")}>
          <Input
            id={`${uid}-schema`}
            value={step.schemaHint}
            onChange={(event) =>
              onChange({ ...step, schemaHint: event.target.value })
            }
          />
        </Field>
      </div>
      <LocatorChainEditor
        chain={step.locators ?? []}
        onChange={(locators) => onChange({ ...step, locators })}
        {...(onPick !== undefined ? { onPick } : {})}
      />
      {/* extract 恒出所在框架区块（判据与其它表单同一份） */}
      {formShowsFrameBlock(step) && (
        <FramePathField step={step} onChange={onChange} />
      )}
    </>
  );
}

/** PA 批 3：expect.matcher 切换产物——只有「切过去的形态闸不查 frames」且
 *  「frames 不完整（空层或层内空值）」时才清掉 frames，其余一律保留：
 *  定位类 ↔ screenshot 保留（带 locators 的 screenshot 是元素级截图，frames
 *  跟随 locators，闸照数据查）；切到 url / title（PA 批 4c 起连同 dialog /
 *  download）时完整的路径保留——断言执行面与摘要忽略它（失败步补捕与插值
 *  仍按它取 frame），切回定位类即恢复——不完整的清掉，否则区块隐藏后这段
 *  路径绕过完整度闸落库、重放才被 schema 拒收。查不查的判据单份在
 *  lib/frames-usage（framesGuardedByGate）；args/locators 等其余键照旧不动 */
function switchExpectMatcher(
  step: ExpectStep,
  matcher: ExpectStep["matcher"],
): ExpectStep {
  const next: ExpectStep = { ...step, matcher };
  // 切过去的形态闸查 frames：留着——不完整的会被闸拦下，切回定位类可修
  if (framesGuardedByGate(next)) return next;
  // 闸不查（url / title / dialog / download、不带 locators 的 screenshot）：
  // 完整的保留，不完整的清掉
  return frameIncompleteReason(step.frames) === null
    ? next
    : withOptionalKey(next, "frames", undefined);
}

function ExpectForm({
  step,
  onChange,
  onPick,
}: {
  step: ExpectStep;
  onChange: StepSink;
  onPick?: (hintIndex: number) => void;
}) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  const argFields = expectArgFields(step.matcher);
  // 定位链编辑器与所在框架区块同进退：url / title / screenshot / dialog /
  // download 五个无定位 matcher 都不出（批 4 起 ai 同此——六个；对 expect
  // 而言「出区块」与「matcher 消费定位」并不完全等价——带 locators 的
  // screenshot 消费定位但不出区块；
  // 判据单份见 formShowsFrameBlock）。带 locators 的 screenshot 是元素级
  // 截图，执行面照常消费 locators 与 frames，但表单层不为它提供这两段编辑
  // ——frames 作为数据保留（switchExpectMatcher），要改得切回定位类 matcher
  const showsFrameBlock = formShowsFrameBlock(step);
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${uid}-matcher`} label={t("uitest:editor.fieldMatcher")}>
          <Select
            value={step.matcher}
            onValueChange={(matcher) =>
              // PA 批 3：frames 的去留见 switchExpectMatcher
              onChange(
                switchExpectMatcher(step, matcher as ExpectStep["matcher"]),
              )
            }
          >
            <SelectTrigger id={`${uid}-matcher`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPECT_MATCHERS.map((matcher) => (
                <SelectItem key={matcher} value={matcher}>
                  {matcher}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {argFields.map((field) => (
          <Field
            key={field.key}
            id={`${uid}-${field.key}`}
            label={t(field.labelKey)}
          >
            {field.multiline === true ? (
              // 批 4（AI 判定）：长文本参数（ai.prompt）走 Textarea——编辑器
              // 首个 textarea 字段；写回照 dialog.text 的 withArg 形态
              //（空值剔除键）
              <Textarea
                id={`${uid}-${field.key}`}
                className="min-h-16"
                value={
                  step.args[field.key] === undefined
                    ? ""
                    : String(step.args[field.key])
                }
                onChange={(event) =>
                  onChange(withArg(step, field.key, event.target.value))
                }
              />
            ) : (
              <Input
                id={`${uid}-${field.key}`}
                type={field.numeric ? "number" : "text"}
                value={
                  step.args[field.key] === undefined
                    ? ""
                    : String(step.args[field.key])
                }
                onChange={(event) =>
                  onChange(
                    withArg(
                      step,
                      field.key,
                      field.numeric
                        ? numberOrUndefined(event.target.value)
                        : event.target.value,
                    ),
                  )
                }
              />
            )}
          </Field>
        ))}
      </div>
      {showsFrameBlock && (
        <>
          <LocatorChainEditor
            chain={step.locators ?? []}
            onChange={(locators) => onChange({ ...step, locators })}
            {...(onPick !== undefined ? { onPick } : {})}
          />
          <FramePathField step={step} onChange={onChange} />
        </>
      )}
      <AdvancedRow>
        <div className="flex items-center gap-2 pb-2">
          <Switch
            id={`${uid}-not`}
            checked={step.not === true}
            onCheckedChange={(checked) =>
              onChange(withOptionalKey(step, "not", checked ? true : undefined))
            }
          />
          <Label htmlFor={`${uid}-not`} className="text-muted-foreground">
            {t("uitest:editor.fieldNot")}
          </Label>
        </div>
        <TimeoutField
          step={step}
          onChange={onChange}
          id={`${uid}-timeout`}
          label={t("uitest:editor.fieldTimeout")}
        />
      </AdvancedRow>
    </>
  );
}

/** 批8 F2：wait target 切换产物——互斥清旧态附加键再回填本态键（照
 *  LoopForm 源切换同构模板：嵌套 withOptionalKey，undefined 删键）。
 *  五分支清键表：selector 留 locators+frames；url 留 url；timeout 留
 *  ms；netMock 留 urlPattern+times；networkidle 清全部附加键；切回原态
 *  键经回填往返保留（timeoutMs 等公共键不动）。PA 批 3：frames 与
 *  locators 同列——只有 selector 态出所在框架区块，切到其余各态清全部
 *  frames（不出区块的形态不残留旧键；expect 的 matcher 切换只清不完整的，
 *  见 switchExpectMatcher） */
function switchWaitTarget(step: WaitStep, target: WaitStep["for"]): WaitStep {
  const stripped = (
    ["locators", "url", "ms", "urlPattern", "times", "frames"] as const
  ).reduce((acc, key) => withOptionalKey(acc, key, undefined), step);
  const next: WaitStep = { ...stripped, for: target };
  switch (target) {
    case "selector":
      return withOptionalKey(
        withOptionalKey(next, "locators", step.locators),
        "frames",
        step.frames,
      );
    case "url":
      return withOptionalKey(next, "url", step.url);
    case "timeout":
      return withOptionalKey(next, "ms", step.ms);
    case "netMock":
      return withOptionalKey(
        withOptionalKey(next, "urlPattern", step.urlPattern),
        "times",
        step.times,
      );
    case "networkidle":
      return next;
  }
}

function WaitForm({
  step,
  onChange,
  onPick,
}: {
  step: WaitStep;
  onChange: StepSink;
  onPick?: (hintIndex: number) => void;
}) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${uid}-for`} label={t("uitest:editor.fieldWaitFor")}>
          <Select
            value={step.for}
            onValueChange={(target) =>
              // 批8 F2：切换即互斥清旧态附加键（switchWaitTarget 五分支
              // 清键表）——产物零旧键残留，序列化落库无脏键
              onChange(switchWaitTarget(step, target as WaitStep["for"]))
            }
          >
            <SelectTrigger id={`${uid}-for`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WAIT_TARGETS.map((target) => (
                <SelectItem key={target} value={target}>
                  {target}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {step.for === "url" && (
          <Field id={`${uid}-url`} label={t("uitest:editor.fieldUrl")}>
            <Input
              id={`${uid}-url`}
              value={step.url ?? ""}
              onChange={(event) =>
                onChange(
                  withOptionalKey(
                    step,
                    "url",
                    event.target.value === "" ? undefined : event.target.value,
                  ),
                )
              }
            />
          </Field>
        )}
        {step.for === "timeout" && (
          <Field id={`${uid}-ms`} label={t("uitest:editor.fieldWaitMs")}>
            <Input
              id={`${uid}-ms`}
              type="number"
              value={step.ms ?? ""}
              onChange={(event) =>
                onChange(
                  withOptionalKey(
                    step,
                    "ms",
                    numberOrUndefined(event.target.value),
                  ),
                )
              }
            />
          </Field>
        )}
        {step.for === "netMock" && (
          // 批7：netMock 态附加键（schema urlPattern min(1)/times int≥1）
          // ——urlPattern 必填（空=键剔除，完整度闸拦截）、times 可选（driver
          // 缺省 1，空/非法数=不写键走缺省）
          <>
            <Field
              id={`${uid}-urlPattern`}
              label={t("uitest:editor.fieldWaitUrlPattern")}
            >
              <Input
                id={`${uid}-urlPattern`}
                value={step.urlPattern ?? ""}
                onChange={(event) =>
                  onChange(
                    withOptionalKey(
                      step,
                      "urlPattern",
                      event.target.value === ""
                        ? undefined
                        : event.target.value,
                    ),
                  )
                }
              />
            </Field>
            <Field
              id={`${uid}-times`}
              label={t("uitest:editor.fieldWaitTimes")}
            >
              <Input
                id={`${uid}-times`}
                type="number"
                value={step.times ?? ""}
                onChange={(event) =>
                  onChange(
                    withOptionalKey(
                      step,
                      "times",
                      numberOrUndefined(event.target.value),
                    ),
                  )
                }
              />
            </Field>
          </>
        )}
      </div>
      {/* 定位链编辑器与所在框架区块同进退：只有 selector 态出 */}
      {formShowsFrameBlock(step) && (
        <>
          <LocatorChainEditor
            chain={step.locators ?? []}
            onChange={(locators) => onChange({ ...step, locators })}
            {...(onPick !== undefined ? { onPick } : {})}
          />
          <FramePathField step={step} onChange={onChange} />
        </>
      )}
      <AdvancedRow>
        <TimeoutField
          step={step}
          onChange={onChange}
          id={`${uid}-timeout`}
          label={t("uitest:editor.fieldTimeout")}
        />
      </AdvancedRow>
    </>
  );
}

function ScreenshotForm({
  step,
  onChange,
}: {
  step: ScreenshotStep;
  onChange: StepSink;
}) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  return (
    <Field id={`${uid}-note`} label={t("uitest:editor.fieldNote")}>
      <Input
        id={`${uid}-note`}
        value={step.note ?? ""}
        onChange={(event) =>
          onChange(
            withOptionalKey(
              step,
              "note",
              event.target.value === "" ? undefined : event.target.value,
            ),
          )
        }
      />
    </Field>
  );
}

/** 批7 loop 块表单：循环源二选一（count 固定次数 / over 遍历变量池数组）
 *  ——切换即互斥清对方键（withOptionalKey，schema refine 恰一守卫的前置
 *  镜像）；切 over 落空串暂不完整（reasonLoopSource 由保存闸拦截）；as
 *  可选（runner 缺省 "item"）；块体子列表挂 StepListEditor depth+1（块内
 *  禁再嵌块——添加菜单滤 loop/branch 在内核） */
function LoopForm({
  step,
  onChange,
  depth,
}: {
  step: LoopStep;
  onChange: StepSink;
  depth: number;
}) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  // 源判定单源：over 键在场 = 遍历变量态（合法数据经 refine 恒恰一）
  const overMode = step.over !== undefined;
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${uid}-source`} label={t("uitest:editor.fieldLoopSource")}>
          <Select
            value={overMode ? "over" : "count"}
            onValueChange={(source) => {
              if (source === "over") {
                // 切遍历变量：清 count、置 over 空串（保持源态可见可编辑）
                onChange(
                  withOptionalKey(
                    withOptionalKey(step, "count", undefined),
                    "over",
                    "",
                  ),
                );
              } else {
                // 切固定次数：清 over、回 count 缺省 2（makeDefaultStep 同款）
                onChange(
                  withOptionalKey(
                    withOptionalKey(step, "over", undefined),
                    "count",
                    2,
                  ),
                );
              }
            }}
          >
            <SelectTrigger id={`${uid}-source`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="count">
                {t("uitest:editor.loopSourceCount")}
              </SelectItem>
              <SelectItem value="over">
                {t("uitest:editor.loopSourceOver")}
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {overMode ? (
          <Field id={`${uid}-over`} label={t("uitest:editor.fieldLoopOver")}>
            <Input
              id={`${uid}-over`}
              value={step.over ?? ""}
              placeholder={t("uitest:editor.loopOverPlaceholder")}
              onChange={(event) =>
                // 空串保留键（保持遍历变量态可见，暂不完整由闸拦截）
                onChange(withOptionalKey(step, "over", event.target.value))
              }
            />
          </Field>
        ) : (
          <Field id={`${uid}-count`} label={t("uitest:editor.fieldLoopCount")}>
            <Input
              id={`${uid}-count`}
              type="number"
              value={step.count ?? ""}
              onChange={(event) =>
                onChange(
                  withOptionalKey(
                    step,
                    "count",
                    numberOrUndefined(event.target.value),
                  ),
                )
              }
            />
          </Field>
        )}
        <Field id={`${uid}-as`} label={t("uitest:editor.fieldLoopAs")}>
          <Input
            id={`${uid}-as`}
            value={step.as ?? ""}
            placeholder={t("uitest:editor.loopAsPlaceholder")}
            onChange={(event) =>
              onChange(
                withOptionalKey(
                  step,
                  "as",
                  event.target.value === "" ? undefined : event.target.value,
                ),
              )
            }
          />
        </Field>
      </div>
      <StepListEditor
        steps={step.steps}
        onChange={(sub) => onChange({ ...step, steps: sub })}
        depth={depth + 1}
      />
    </>
  );
}

/** 批7 branch 块表单：条件三要素（left 输入 / op 四值 Select / right 输入
 *  ——op=exists 时 right 隐藏且切走即清键，left 占位提示 ${var} 整体形态
 *  不插值，与 schema 注释同款语义）；then/else 两臂子列表挂
 *  StepListEditor depth+1——then 必键恒写，else 清空后不写键
 *  （withOptionalKey；模板缺省 else:[] 合法保留） */
function BranchForm({
  step,
  onChange,
  depth,
}: {
  step: BranchStep;
  onChange: StepSink;
  depth: number;
}) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  const { condition } = step;
  const existsMode = condition.op === "exists";
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${uid}-left`} label={t("uitest:editor.fieldBranchLeft")}>
          <Input
            id={`${uid}-left`}
            value={condition.left}
            placeholder={
              existsMode ? t("uitest:editor.branchOpExists") : undefined
            }
            onChange={(event) =>
              onChange({
                ...step,
                condition: { ...condition, left: event.target.value },
              })
            }
          />
        </Field>
        <Field id={`${uid}-op`} label={t("uitest:editor.fieldBranchOp")}>
          <Select
            value={condition.op}
            onValueChange={(op) =>
              onChange({
                ...step,
                condition:
                  op === "exists"
                    ? // exists 不带右值：整替 condition 剔除 right 键
                      { left: condition.left, op }
                    : {
                        ...condition,
                        op: op as BranchCondition["op"],
                      },
              })
            }
          >
            <SelectTrigger id={`${uid}-op`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BRANCH_OPS.map((op) => (
                <SelectItem key={op} value={op}>
                  {op}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {!existsMode && (
          <Field
            id={`${uid}-right`}
            label={t("uitest:editor.fieldBranchRight")}
          >
            <Input
              id={`${uid}-right`}
              value={condition.right ?? ""}
              onChange={(event) =>
                onChange({
                  ...step,
                  condition: withOptionalKey(
                    condition,
                    "right",
                    event.target.value === "" ? undefined : event.target.value,
                  ),
                })
              }
            />
          </Field>
        )}
      </div>
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">
          {t("uitest:editor.branchThenLabel")}
        </p>
        <StepListEditor
          steps={step.then}
          onChange={(sub) => onChange({ ...step, then: sub })}
          depth={depth + 1}
        />
      </div>
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">
          {t("uitest:editor.branchElseLabel")}
        </p>
        <StepListEditor
          steps={step.else ?? []}
          onChange={(sub) =>
            onChange(
              withOptionalKey(step, "else", sub.length === 0 ? undefined : sub),
            )
          }
          depth={depth + 1}
        />
      </div>
    </>
  );
}

/** kind 分派表单体（判别联合手写 switch——方案 D 已裁：反射不可控） */
function StepFormBody({
  step,
  onChange,
  onPick,
  depth,
}: {
  step: UitestStep;
  onChange: StepSink;
  onPick?: PickHintHandler;
  depth: number;
}) {
  switch (step.kind) {
    case "goto":
      return <GotoForm step={step} onChange={onChange} />;
    case "act":
      return (
        <ActForm
          step={step}
          onChange={onChange}
          {...(onPick !== undefined ? { onPick } : {})}
        />
      );
    case "extract":
      return (
        <ExtractForm
          step={step}
          onChange={onChange}
          {...(onPick !== undefined ? { onPick } : {})}
        />
      );
    case "expect":
      return (
        <ExpectForm
          step={step}
          onChange={onChange}
          {...(onPick !== undefined ? { onPick } : {})}
        />
      );
    case "wait":
      return (
        <WaitForm
          step={step}
          onChange={onChange}
          {...(onPick !== undefined ? { onPick } : {})}
        />
      );
    case "screenshot":
      return <ScreenshotForm step={step} onChange={onChange} />;
    // 批7 块 kind 结构化表单落地（替换 EN3 占位）：块体子列表在两表单内
    case "loop":
      return <LoopForm step={step} onChange={onChange} depth={depth} />;
    case "branch":
      return <BranchForm step={step} onChange={onChange} depth={depth} />;
  }
}

/** 拾取回填的目标定位链（PA 批 4a）：locators = 步骤的源定位链（extract /
 *  expect / wait 与 act 的源链——缺省值）；to = drag 的目标定位链 step.to
 *  （仅 ActForm 的 DragTargetField 上提） */
export type PickChain = "locators" | "to";

/** 定位链行「选取元素」上提签名（hintIndex；第二批 Task 5 经
 *  LocatorChainEditor 透传。PA 批 4a Task 8：第二参 chain 标识回填到哪条
 *  定位链，缺省 "locators"——单参写法的调用方与消费方都不用改） */
export type PickHintHandler = (hintIndex: number, chain?: PickChain) => void;

export interface StepFormProps {
  step: UitestStep;
  onChange: (next: UitestStep) => void;
  /** 定位链行「选取元素」（仅含定位链的 kind 透传；未传不渲染按钮；
   *  act drag 步的目标行上提时第二参为 "to"） */
  onPick?: PickHintHandler;
  /** 所在列表嵌套深度（批7：loop/branch 块体子列表挂 depth+1；块内
   *  禁再嵌块由子列表添加菜单滤除） */
  depth?: number;
}

/** 六 kind 结构化表单（受控：输入变更即 onChange 整步新对象） */
export function StepForm({ step, onChange, onPick, depth = 0 }: StepFormProps) {
  const { t } = useTranslation(["uitest"]);
  const Icon = KIND_ICON[step.kind];
  return (
    <div data-testid={`step-form-${step.kind}`} className="space-y-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {t(kindLabelKey(step.kind))}
      </p>
      <StepFormBody
        step={step}
        onChange={onChange}
        depth={depth}
        {...(onPick !== undefined ? { onPick } : {})}
      />
    </div>
  );
}
