// src-react/domains/ai/uitest/components/editor/step-forms.tsx
/**
 * 六 kind 结构化表单分派（编辑器第一批 Task 5，spec R1/R3 与 §5）：
 * - makeDefaultStep：kind → 默认模板步（R3——新增即刻可见可编辑，允许
 *   暂不完整，保存闸拦截在 StepsEditor 层）；
 * - stepIncompleteReason：字段级完整度单源（§5 双层校验的前置层，zod
 *   parseSteps 仍作最终防线）——返回 i18n key（reasonUrl 等），卡片层
 *   `` t(`uitest:editor.${reason}`) `` 渲染；
 * - StepForm：受控分派表单——任何输入变更即 onChange 整步新对象（不可
 *   变，不维护内部步骤副本）；可选字段（timeoutMs/not/value/note/ms/
 *   args 条目）空值=不写键（产出对象不含 undefined 值键——往返零改
 *   写）；act.action / expect.matcher / wait.for 用 Select 枚举（原始
 *   枚举值作选项文案，与 display 摘要口径一致），值字段按枚举条件渲染；
 *   expect 参数键约定与 driver 对齐（text/contains/value/expected，
 *   screenshot 另有可选 maxDiffRatio）。
 * 表单头 kind 图标复用 StepTimeline 的 KIND_ICON（导出化单源）。
 */
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { UitestStep } from "@tianshu/core/uitest/schema";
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
import { KIND_ICON } from "../StepTimeline";
import { kindLabelKey } from "../../lib/display";
import { hintValueOf, LocatorChainEditor } from "./locator-chain-editor";

type GotoStep = Extract<UitestStep, { kind: "goto" }>;
type ActStep = Extract<UitestStep, { kind: "act" }>;
type ExtractStep = Extract<UitestStep, { kind: "extract" }>;
type ExpectStep = Extract<UitestStep, { kind: "expect" }>;
type WaitStep = Extract<UitestStep, { kind: "wait" }>;
type ScreenshotStep = Extract<UitestStep, { kind: "screenshot" }>;

/** 表单产出汇（整步新对象上抛） */
type StepSink = (next: UitestStep) => void;

/** kind → 默认模板步（spec R3；空 selector 等属暂不完整态，§5 保存闸拦截）。
 *  EN3（工程版批 1）：loop/branch 两臂编译闭合——块 kind 的结构化编辑
 *  UI 后置批 7，默认步仅保合法形态（可经 JSON 模式编辑） */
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

/** expect matcher → 必须参数的 args 键（与 driver REQUIRED_ARG_KEY 同约定；
 *  EN4 扩展：title 与 text 同键 args.text，attr 需 args.name+args.value
 *  两键；visible/enabled/editable/checked 无参——否定态走 not 反转） */
const EXPECT_REQUIRED_KEYS: Partial<
  Record<ExpectStep["matcher"], readonly string[]>
> = {
  text: ["text"],
  url: ["contains"],
  value: ["value"],
  count: ["expected"],
  title: ["text"],
  attr: ["name", "value"],
};

/** 无定位 matcher（url=地址断言 / title=页面标题 / screenshot=全视口视觉
 *  ——body 兜底与视觉分支均不消费 locators） */
const LOCATOR_EXEMPT_MATCHERS: ReadonlySet<ExpectStep["matcher"]> = new Set([
  "url",
  "title",
  "screenshot",
]);

/**
 * 完整度单源（§5）：返回 i18n key（null=完整）。goto.url 空；act.locators
 * 空/hint 值字段空；extract.name/schemaHint 空；expect 按 matcher 键约定
 * 缺 args（visible 等无参 matcher 不查）；wait.url/ms 按分支；screenshot
 * 恒通过。EN3 扩展：loop 查 over/count 恰一与块非空，branch 查条件与
 * then 非空（schema refine 的前置镜像，zod 仍是最终防线）。
 */
export function stepIncompleteReason(step: UitestStep): string | null {
  switch (step.kind) {
    case "goto":
      return step.url.trim().length === 0 ? "reasonUrl" : null;
    case "act":
      if (step.locators.length === 0) return "reasonLocators";
      if (step.locators.some((h) => hintValueOf(h).trim().length === 0))
        return "reasonLocatorValue";
      return null;
    case "extract":
      return step.name.trim().length === 0
        ? "reasonName"
        : step.schemaHint.trim().length === 0
          ? "reasonSchemaHint"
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
      return null;
    }
    case "wait":
      if (step.for === "url")
        return step.url !== undefined && step.url.trim().length > 0
          ? null
          : "reasonWait";
      if (step.for === "timeout")
        return step.ms !== undefined && step.ms > 0 ? null : "reasonWait";
      return step.locators !== undefined && step.locators.length > 0
        ? null
        : "reasonLocators";
    case "screenshot":
      return null;
    case "loop":
      if ((step.over !== undefined) === (step.count !== undefined))
        return "reasonLoopSource";
      if (step.over !== undefined && step.over.trim().length === 0)
        return "reasonLoopSource";
      return step.steps.length === 0 ? "reasonBlockSteps" : null;
    case "branch":
      if (step.condition.left.trim().length === 0)
        return "reasonBranchCondition";
      return step.then.length === 0 ? "reasonBlockSteps" : null;
  }
}

/**
 * 首个不完整步检索（保存闸共用单源，第三批 Task 2 抽取）：返回 0 基
 * index 与 stepIncompleteReason 的 i18n key（`uitest:editor.<reason>` 消费）；
 * 全完整（含空序列）null。CaseDetailView 与团队区 CentralCaseEditor 保存
 * 前完整度闸共用——toast 文案「第 index+1 步不完整：<原因>」。
 */
export function firstIncompleteStep(
  steps: UitestStep[],
): { index: number; reason: string } | null {
  for (let index = 0; index < steps.length; index += 1) {
    const reason = stepIncompleteReason(steps[index]);
    if (reason !== null) return { index, reason };
  }
  return null;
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
 *  及 EN4 无参属性态 enabled/editable/checked，否定语义走 not 反转）。
 *  EN4：title 与 text 同键（args.text）；attr 双字段 name+value（键名与
 *  driver 执行面批 2 约定对齐） */
function expectArgFields(
  matcher: ExpectStep["matcher"],
): { key: string; labelKey: string; numeric: boolean }[] {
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
    case "visible":
    case "enabled":
    case "editable":
    case "checked":
      return [];
  }
}

/** 枚举 Select 选项（原始枚举值即选项文案——与 display 摘要口径一致） */
const ACT_ACTIONS: ActStep["action"][] = [
  "click",
  "fill",
  "select",
  "press",
  "hover",
  "scroll",
];
const EXPECT_MATCHERS: ExpectStep["matcher"][] = [
  "text",
  "visible",
  "url",
  "value",
  "count",
  "screenshot",
];
const WAIT_TARGETS: WaitStep["for"][] = ["selector", "url", "timeout"];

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

function ActForm({
  step,
  onChange,
  onPick,
}: {
  step: ActStep;
  onChange: StepSink;
  onPick?: (hintIndex: number) => void;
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
              onChange({ ...step, action: action as ActStep["action"] })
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
    </>
  );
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
  // url/screenshot/title 三 matcher 不触达定位（driver probeUrl / 视觉
  // 分支 / 页面标题断言——body 兜底不适用）
  const usesLocators = !LOCATOR_EXEMPT_MATCHERS.has(step.matcher);
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${uid}-matcher`} label={t("uitest:editor.fieldMatcher")}>
          <Select
            value={step.matcher}
            onValueChange={(matcher) =>
              onChange({ ...step, matcher: matcher as ExpectStep["matcher"] })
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
          </Field>
        ))}
      </div>
      {usesLocators && (
        <LocatorChainEditor
          chain={step.locators ?? []}
          onChange={(locators) => onChange({ ...step, locators })}
          {...(onPick !== undefined ? { onPick } : {})}
        />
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
              onChange({ ...step, for: target as WaitStep["for"] })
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
      </div>
      {step.for === "selector" && (
        <LocatorChainEditor
          chain={step.locators ?? []}
          onChange={(locators) => onChange({ ...step, locators })}
          {...(onPick !== undefined ? { onPick } : {})}
        />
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

/** kind 分派表单体（判别联合手写 switch——方案 D 已裁：反射不可控） */
function StepFormBody({
  step,
  onChange,
  onPick,
}: {
  step: UitestStep;
  onChange: StepSink;
  onPick?: (hintIndex: number) => void;
}) {
  const { t } = useTranslation(["uitest"]);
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
    // EN3 块 kind：结构化编辑 UI 后置批 7——此处最小占位防展开崩溃
    // （无 return 时分派函数返回 undefined，React 渲染直接抛错；JSON
    // 模式可编辑，kind 图标/摘要已在卡片头与时间线渲染）
    case "loop":
    case "branch":
      return (
        <p className="text-xs text-muted-foreground">
          {t("uitest:editor.blockStepFormNote")}
        </p>
      );
  }
}

/** 定位链行「选取元素」上提签名（hintIndex；第二批 Task 5 经
 *  LocatorChainEditor 透传） */
export type PickHintHandler = (hintIndex: number) => void;

export interface StepFormProps {
  step: UitestStep;
  onChange: (next: UitestStep) => void;
  /** 定位链行「选取元素」（仅含定位链的 kind 透传；未传不渲染按钮） */
  onPick?: PickHintHandler;
}

/** 六 kind 结构化表单（受控：输入变更即 onChange 整步新对象） */
export function StepForm({ step, onChange, onPick }: StepFormProps) {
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
        {...(onPick !== undefined ? { onPick } : {})}
      />
    </div>
  );
}
