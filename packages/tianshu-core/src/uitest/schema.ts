/**
 * uitest 域步骤 schema（2026-11-26 uitest spec Task 1）：UI 自动化步骤
 * 判别联合（六 kind）+ 定位链 zod 校验，三端单源——后续执行核/driver/
 * 工具组全部消费本模块类型与常量。
 * - timeoutMs 等「不填默认」字段 schema 只透传不补齐，默认值由 runner
 *   消费（往返零改写，parse 输出与输入逐键等值）；
 * - MAX_STEPS 同为 parseSteps 硬上限（zod .max），超限抛带原因 Error。
 */
import { z } from "zod";

/** 单步默认超时（ms）——schema 不落默认，此值由 runner 对未填 timeoutMs 的步骤取用 */
export const STEP_TIMEOUT_MS = 30_000;
/**
 * expect 步 race 限时宽限（ms）——driver 的 expect 自带同界轮询
 * deadline（timeoutMs），末轮探测常跨 deadline 才产出 diff 结算；runner
 * race 限时加此宽限让 driver deadline 先到携 diff 结算（race 退化为
 * 挂死保险），避免期望失败 detail 恒为「步骤超时」的系统性失真。
 */
export const EXPECT_GRACE_MS = 1_000;
/** 单次运行步骤数上限（parseSteps 同值硬上限） */
export const MAX_STEPS = 200;
/** 单次运行总时长预算（ms） */
export const RUN_BUDGET_MS = 15 * 60_000;

export type LocatorHint =
  | { by: "role"; role: string; name?: string }
  | { by: "text"; text: string }
  | { by: "label"; label: string }
  | { by: "placeholder"; text: string }
  | { by: "testId"; id: string }
  | { by: "css"; selector: string };
export type LocatorChain = LocatorHint[];
export type UitestStep =
  | { kind: "goto"; url: string; timeoutMs?: number }
  | {
      kind: "act";
      action: "click" | "fill" | "select" | "press" | "hover" | "scroll";
      locators: LocatorChain;
      value?: string;
      timeoutMs?: number;
    }
  | {
      kind: "extract";
      name: string;
      schemaHint: string;
      locators?: LocatorChain;
    }
  | {
      kind: "expect";
      /**
       * 五定向断言（text/visible/url/value/count）+ 三期视觉断言
       * screenshot（R24：全视口基线比对，locators 不适用；args 可带
       * maxDiffRatio——0–1 数值，缺省 0.02 语义在 runner）。
       */
      matcher: "text" | "visible" | "url" | "value" | "count" | "screenshot";
      locators?: LocatorChain;
      args: Record<string, string | number>;
      not?: boolean;
      timeoutMs?: number;
    }
  | {
      kind: "wait";
      for: "selector" | "url" | "timeout";
      locators?: LocatorChain;
      url?: string;
      ms?: number;
      timeoutMs?: number;
    }
  | { kind: "screenshot"; note?: string };

// 定位链：六 by 判别的 LocatorHint 数组（act 臂空链拒收——无定位的操作
// 必是误配；其余 kind 的 locators 可选、缺省语义由 runner 定）
const locatorHintSchema: z.ZodType<LocatorHint> = z.discriminatedUnion("by", [
  z.object({
    by: z.literal("role"),
    role: z.string(),
    name: z.string().optional(),
  }),
  z.object({ by: z.literal("text"), text: z.string() }),
  z.object({ by: z.literal("label"), label: z.string() }),
  z.object({ by: z.literal("placeholder"), text: z.string() }),
  z.object({ by: z.literal("testId"), id: z.string() }),
  z.object({ by: z.literal("css"), selector: z.string() }),
]);

// 注解 z.ZodType<UitestStep>：schema 与上方显式类型单向锁定（漂移即编译红）
const uitestStepSchema: z.ZodType<UitestStep> = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("goto"),
    url: z.string(),
    timeoutMs: z.number().optional(),
  }),
  z.object({
    kind: z.literal("act"),
    action: z.enum(["click", "fill", "select", "press", "hover", "scroll"]),
    locators: z.array(locatorHintSchema).min(1),
    value: z.string().optional(),
    timeoutMs: z.number().optional(),
  }),
  z.object({
    kind: z.literal("extract"),
    name: z.string(),
    schemaHint: z.string(),
    locators: z.array(locatorHintSchema).optional(),
  }),
  z.object({
    kind: z.literal("expect"),
    // screenshot（三期 R24）：全视口视觉断言，args.maxDiffRatio 数值可选
    // （0–1，缺省 0.02 由 runner 消费——schema 只透传不校验范围）
    matcher: z.enum(["text", "visible", "url", "value", "count", "screenshot"]),
    locators: z.array(locatorHintSchema).optional(),
    args: z.record(z.string(), z.union([z.string(), z.number()])),
    not: z.boolean().optional(),
    timeoutMs: z.number().optional(),
  }),
  z.object({
    kind: z.literal("wait"),
    for: z.enum(["selector", "url", "timeout"]),
    locators: z.array(locatorHintSchema).optional(),
    url: z.string().optional(),
    ms: z.number().optional(),
    timeoutMs: z.number().optional(),
  }),
  z.object({
    kind: z.literal("screenshot"),
    note: z.string().optional(),
  }),
]);

const stepsSchema: z.ZodType<UitestStep[]> = z
  .array(uitestStepSchema)
  .max(MAX_STEPS);

/** zod issue 转可读原因（`路径: 消息`，空路径标 `(root)`） */
function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

/**
 * JSON 文本 → 步骤数组：zod 校验（未知 kind/非法字段/act 空 locators/
 * 超 MAX_STEPS 上限均拒收），失败抛带原因 Error（issue 路径+消息拼接）。
 */
export function parseSteps(json: string): UitestStep[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (cause) {
    throw new Error(
      `uitest 步骤解析失败：非合法 JSON——${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      { cause },
    );
  }
  const result = stepsSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`uitest 步骤校验失败：${formatIssues(result.error)}`);
  }
  return result.data;
}

/** 步骤数组 → JSON 文本（parseSteps 的逆，往返零改写） */
export function serializeSteps(steps: UitestStep[]): string {
  return JSON.stringify(steps);
}
