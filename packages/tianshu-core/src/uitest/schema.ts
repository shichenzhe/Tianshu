/**
 * uitest 域步骤 schema（2026-11-26 uitest spec Task 1）：UI 自动化步骤
 * 判别联合（八 kind——六原子 + EN3 loop/branch 两受控复合）+ 定位链
 * zod 校验，三端单源——后续执行核/driver/工具组全部消费本模块类型与
 * 常量。
 * - timeoutMs 等「不填默认」字段 schema 只透传不补齐，默认值由 runner
 *   消费（往返零改写，parse 输出与输入逐键等值）；
 * - MAX_STEPS 同为 parseSteps 硬上限（zod .max），超限抛带原因 Error；
 * - 工程版批 1（2026-12-07）：EN1 用例级配置 UitestCaseConfig
 *   （testCase.configJson 单列）+ EN7 网络桩 UitestNetMock schema 面
 *   + EN3 loop/branch 受控 kind（z.lazy 递归 schema + schemaDepth
 *   嵌套深度 ≤2 守卫 + loop over/count 二选一）+ EN4 expect matcher
 *   五属性态（attr/title/enabled/editable/checked）与 wait
 *   netMock/networkidle 两态（urlPattern/times 透传，执行面批 2）。
 * - 工程版批 4（2026-12-08）：EN12 视觉增强 schema 面——expect 臂
 *   maskLocators 平级字段（比对前涂黑区域的定位链，仅 screenshot
 *   有语义，schema 只透传）。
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
/** EN3（工程版批 1 2026-12-07）：branch 条件——op=exists 时 right 不填 */
export interface BranchCondition {
  left: string;
  op: "eq" | "neq" | "contains" | "exists";
  right?: string;
}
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
       * 五定向断言（text/visible/url/value/count）+ EN4 五属性态
       * （attr/title/enabled/editable/checked；attr 经 args.name 指定
       * 属性名）+ 三期视觉断言 screenshot（R24 全视口基线比对；EN12
       * 批 4 起带 locators 转元素级截图语义、maskLocators 为涂黑区域
       * 链数组——执行面消费，schema 只透传；args 可带 maxDiffRatio
       * ——0–1 数值，缺省 0.02 语义在 runner）。新 matcher 的执行面
       * 拒收语义归 Task 8/9（driver 显式文案）。
       */
      matcher:
        | "text"
        | "visible"
        | "url"
        | "value"
        | "count"
        | "attr"
        | "title"
        | "enabled"
        | "editable"
        | "checked"
        | "screenshot";
      locators?: LocatorChain;
      /** EN12 mask（工程版批 4）：比对前涂黑区域的定位链——args 装不下
       * 结构化数组，平级字段落位（plan 裁定 1）；仅 matcher=screenshot
       * 有语义，其余 matcher 执行面静默忽略（照 locators 宽容先例） */
      maskLocators?: LocatorChain[];
      args: Record<string, string | number>;
      not?: boolean;
      timeoutMs?: number;
    }
  | {
      kind: "wait";
      /** EN4 两新态——netMock 消费 urlPattern/times（执行面批 2），
       * networkidle 等网络空闲；schema 只透传。 */
      for: "selector" | "url" | "timeout" | "netMock" | "networkidle";
      locators?: LocatorChain;
      url?: string;
      ms?: number;
      /** netMock 态：目标请求 glob（min1）与命中次数（≥1） */
      urlPattern?: string;
      times?: number;
      timeoutMs?: number;
    }
  | { kind: "screenshot"; note?: string }
  | {
      kind: "loop";
      /** over 与 count 二选一（refine 守卫）——over=数据源变量名，count=固定次数 */
      over?: string;
      count?: number;
      /** over 形态的循环变量名（变量注入语义在 runner，批 2 接线） */
      as?: string;
      steps: UitestStep[];
    }
  | {
      kind: "branch";
      condition: BranchCondition;
      then: UitestStep[];
      else?: UitestStep[];
    };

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

// EN3 loop/branch 两受控复合臂：steps/then/else 经 z.lazy 引用
// uitestStepSchema 自身（递归定义，回调到 parse 时才求值，TDZ 无虞）；
// loop 的 over/count 二选一由 refine 守卫（显式括号比较，返回 boolean）。
const branchConditionSchema = z.object({
  left: z.string(),
  op: z.enum(["eq", "neq", "contains", "exists"]),
  right: z.string().optional(),
});

const loopArm = z.object({
  kind: z.literal("loop"),
  over: z.string().optional(),
  count: z.number().int().min(1).max(100).optional(),
  as: z.string().optional(),
  steps: z.array(z.lazy(() => uitestStepSchema)).max(MAX_STEPS),
});
const branchArm = z.object({
  kind: z.literal("branch"),
  condition: branchConditionSchema,
  then: z.array(z.lazy(() => uitestStepSchema)).max(MAX_STEPS),
  else: z
    .array(z.lazy(() => uitestStepSchema))
    .max(MAX_STEPS)
    .optional(),
});
const loopBranchSchema = z
  .discriminatedUnion("kind", [loopArm, branchArm])
  .refine(
    (s) =>
      s.kind !== "loop" || (s.over !== undefined) !== (s.count !== undefined),
    { message: "loop 的 over 与 count 必须二选一" },
  );

// 注解 z.ZodType<UitestStep>：schema 与上方显式类型单向锁定（漂移即编译红）
const uitestStepSchema: z.ZodType<UitestStep> = z.lazy(() =>
  z.discriminatedUnion("kind", [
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
      // screenshot（三期 R24 视觉断言）：缺省全视口基线比对，EN12 批 4
      // 起带 locators 转元素级（执行面语义）；args.maxDiffRatio 数值可选
      // （0–1，缺省 0.02 由 runner 消费——schema 只透传不校验范围）；
      // attr/title/enabled/editable/checked（EN4）五属性态——attr 经
      // args.name 指定属性名，执行面拒收语义归 Task 8/9（driver 显式
      // 文案），schema 只透传
      // maskLocators（批 4 EN12）：涂黑区域定位链，schema 只透传
      matcher: z.enum([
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
      ]),
      locators: z.array(locatorHintSchema).optional(),
      // maskLocators（批 4 EN12，fix r1 形态勘正）：涂黑区域定位链数组
      // （LocatorChain[]——内层单链至少一 hint、外层至少一链，空集早拒；
      // 曾误写单链 z.array(locatorHintSchema) 致链数组被拒/单链放行
      // 真身 TypeError 两形态无一可用——评审 P1-1），schema 只透传
      maskLocators: z
        .array(z.array(locatorHintSchema).min(1))
        .min(1)
        .optional(),
      args: z.record(z.string(), z.union([z.string(), z.number()])),
      not: z.boolean().optional(),
      timeoutMs: z.number().optional(),
    }),
    z.object({
      kind: z.literal("wait"),
      // EN4 两新态：netMock（urlPattern/times 供批 2 执行面等桩命中，
      // schema 只透传）与 networkidle（等网络空闲）
      for: z.enum(["selector", "url", "timeout", "netMock", "networkidle"]),
      locators: z.array(locatorHintSchema).optional(),
      url: z.string().optional(),
      ms: z.number().optional(),
      urlPattern: z.string().min(1).optional(),
      times: z.number().int().min(1).optional(),
      timeoutMs: z.number().optional(),
    }),
    z.object({
      kind: z.literal("screenshot"),
      note: z.string().optional(),
    }),
    loopBranchSchema,
  ]),
) as unknown as z.ZodType<UitestStep>;

const stepsSchema: z.ZodType<UitestStep[]> = z
  .array(uitestStepSchema)
  .max(MAX_STEPS);

/** EN3 嵌套深度守卫：loop/branch 体算一层，顶层 steps 数组为第 0 层，
 * 最深 ≤2。独立于 zod（z.lazy 递归 schema 不便表达跨节点深度累计）。 */
export function schemaDepth(steps: UitestStep[]): number {
  let maxDepth = 0;
  const walk = (list: UitestStep[], depth: number): void => {
    for (const step of list) {
      if (step.kind === "loop" || step.kind === "branch") {
        const inner = depth + 1;
        if (inner > 2) {
          throw new Error("loop/branch 嵌套超限（最多 2 层）");
        }
        const children =
          step.kind === "loop"
            ? step.steps
            : step.else !== undefined
              ? [...step.then, ...step.else]
              : step.then;
        walk(children, inner);
      }
    }
    maxDepth = Math.max(maxDepth, depth);
  };
  walk(steps, 0);
  return maxDepth;
}

/** zod issue 转可读原因（`路径: 消息`，空路径标 `(root)`） */
function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

/**
 * JSON 文本 → 步骤数组：zod 校验（未知 kind/非法字段/act 空 locators/
 * 超 MAX_STEPS 上限均拒收）+ EN3 嵌套深度守卫（loop/branch 最深 2 层），
 * 失败抛带原因 Error（issue 路径+消息拼接）。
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
  // EN3 深度守卫（纯校验，返回值不用——zod 层表达不了跨节点深度累计）
  schemaDepth(result.data);
  return result.data;
}

/** 步骤数组 → JSON 文本（parseSteps 的逆，往返零改写） */
export function serializeSteps(steps: UitestStep[]): string {
  return JSON.stringify(steps);
}

/** EN7（工程版批 1 2026-12-07）：网络桩规则——执行面在批 2（driver
 * page.route 注册），本批只落 schema 定义供 configJson 校验。respond/
 * abort 二选一（refine）；body ≤1MB；times 命中 N 次后失效。 */
export interface UitestNetMock {
  urlPattern: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  respond?: {
    status: number;
    headers?: Record<string, string>;
    body?: string;
    bodyBase64?: boolean;
    delayMs?: number;
  };
  abort?: "connectionrefused" | "connectionreset" | "notfound" | "timeout";
  times?: number;
}

const NETMOCK_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const;
const NETMOCK_ABORTS = [
  "connectionrefused",
  "connectionreset",
  "notfound",
  "timeout",
] as const;

const netMockSchema: z.ZodType<UitestNetMock> = z
  .object({
    urlPattern: z.string().min(1),
    method: z.enum(NETMOCK_METHODS).optional(),
    respond: z
      .object({
        status: z.number().int().min(100).max(599),
        headers: z.record(z.string(), z.string()).optional(),
        body: z.string().max(1_000_000).optional(),
        bodyBase64: z.boolean().optional(),
        delayMs: z.number().int().min(0).optional(),
      })
      .optional(),
    abort: z.enum(NETMOCK_ABORTS).optional(),
    times: z.number().int().min(1).optional(),
  })
  // respond 与 abort 恰好给一个（显式括号比较，refine 返回 boolean）
  .refine((m) => (m.respond !== undefined) !== (m.abort !== undefined), {
    message: "netMock 的 respond 与 abort 必须二选一",
  });

/** EN1（工程版批 1 2026-12-07）：用例级配置（testCase.configJson 单列，
 * null=全缺省与现状等值）。zod object 默认 strip 未知键——旧端收到未来
 * 配置键优雅剥离。configJson 不承诺往返零改写（该不变式属 parseSteps）。 */
export interface UitestCaseConfig {
  vars?: Record<string, string | string[]>;
  datasets?: Record<string, string>[];
  netMocks?: UitestNetMock[];
  viewport?: { width: number; height: number };
  locale?: string;
  timezone?: string;
  stopOnFailure?: boolean;
  retryCount?: number;
  harReplay?: boolean;
}

const caseConfigSchema: z.ZodType<UitestCaseConfig> = z.object({
  vars: z
    .record(z.string(), z.union([z.string(), z.array(z.string())]))
    .optional(),
  datasets: z.array(z.record(z.string(), z.string())).optional(),
  netMocks: z.array(netMockSchema).optional(),
  viewport: z
    .object({ width: z.number().int().min(1), height: z.number().int().min(1) })
    .optional(),
  locale: z.string().optional(),
  timezone: z.string().optional(),
  stopOnFailure: z.boolean().optional(),
  retryCount: z.number().int().min(0).max(2).optional(),
  harReplay: z.boolean().optional(),
});

/** configJson 文本 → 配置对象：null/空串返回 null（全缺省）；非法抛带原因 Error */
export function parseCaseConfig(json: string | null): UitestCaseConfig | null {
  if (json === null || json === "") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (cause) {
    throw new Error(
      `configJson 解析失败：非合法 JSON——${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      { cause },
    );
  }
  const result = caseConfigSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`configJson 校验失败：${formatIssues(result.error)}`);
  }
  return result.data;
}

/** 配置对象 → configJson 文本（parseCaseConfig 的逆） */
export function serializeCaseConfig(config: UitestCaseConfig): string {
  return JSON.stringify(config);
}
