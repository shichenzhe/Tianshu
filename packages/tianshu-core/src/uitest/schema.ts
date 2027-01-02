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
 * - PA 批 2（2026-12-10）：act/extract/expect/wait 四臂可选 frames
 *   （FramePath——frame 路径，外层 → 内层每层一条定位链指向 iframe
 *   元素，缺省/空数组 = 主 frame，最多 FRAME_PATH_MAX_DEPTH=3 层；
 *   expect 带非空 frames 与 maskLocators 互斥 refine——空数组 = 主 frame，
 *   不触发；其余臂不识别 frames——zod strip 静默剥离，framesOf 为取值
 *   口径单份）。
 * - PA 批 4a（2026-12-12）：act 臂五新动作（dblclick/rightclick/check/
 *   uncheck/drag，动作枚举单份 ACT_ACTIONS）+ drag 目标定位链 to——
 *   仅 drag 可带、drag 必填、空链拒收（两 refine + min(1) 守卫）。
 * - PA 批 4b（2026-12-14）：act 臂新动作 upload（文件上传）与可选 files
 *   （上传文件列表，契约单份在 upload.ts——文件形态、个数与内容上限、
 *   文件名形态、base64 合法性都在那边的 zod schema 里守）——仅 upload
 *   可带、upload 必填（两 refine 守卫）；文件内容内联在步骤里。
 * - PA 批 4c（2026-12-15）：act 臂可选 dialog（本步触发的 alert / confirm /
 *   prompt 的处理方式，枚举单份 ACT_DIALOGS——任何动作都可带）+ expect 臂
 *   matcher 增 dialog / download 两个事件断言（均无定位；必需 args 键照
 *   既有口径不在 schema 里守）。
 * - DR 批 3 Task 1（2026-12-21）：用例级配置加可选 stepScreenshots（每步
 *   截图开关，DR73——执行面在 runner，补图限时 STEP_SCREENSHOT_TIMEOUT_MS）。
 * - AJ 批 4（2026-12-31 uitest-llm-judgment spec，2027-01-01 战线收官）：
 *   expect matcher 加 ai（AI 断言——无定位无探测，判定端口 judge 由
 *   宿主注入 runner；必需 args.prompt 照三处守口径不在 schema 守，
 *   枚举两处——类型联合与 zod enum——同步加上）。
 * - FG 批（2027-01-02，台账 P2-9）：stepsUseFrames——步骤数组里是否有
 *   一步带非空 frames 的判据（混版本能力门控：桌面发布口与渲染层团队面
 *   据它决定要不要问目标服务端认不认得 frames）；不按 kind 区分、经
 *   steps / then / else 三键下钻块子步、迭代不递归，入参可为原始 JSON
 *   对象（不依赖 schema）。
 */
import { z } from "zod";
import { type UitestUploadFile, uitestUploadFilesSchema } from "./upload";

/** 单步默认超时（ms）——schema 不落默认，此值由 runner 对未填 timeoutMs 的步骤取用 */
export const STEP_TIMEOUT_MS = 30_000;
/**
 * expect 步 race 限时宽限（ms）——driver 的 expect 自带同界轮询
 * deadline（timeoutMs），末轮探测常跨 deadline 才产出 diff 结算；runner
 * race 限时加此宽限让 driver deadline 先到携 diff 结算（race 退化为
 * 挂死保险），避免期望失败 detail 恒为「步骤超时」的系统性失真。
 */
export const EXPECT_GRACE_MS = 1_000;
/**
 * DR 批 3（DR74 / 裁定 B3-2）：每步截图的补图限时（ms）——只约束 runner
 * 的 attachStepScreenshot（步结果产出后 driver.viewportScreenshot() 的
 * race 限时）；到时或抛错只少一张图，不改这一步的结论。不是步骤超时，
 * 与 STEP_TIMEOUT_MS 无关。
 */
export const STEP_SCREENSHOT_TIMEOUT_MS = 5_000;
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
/** PA2（2026-12-10）：frame 路径——外层 → 内层，每层一条普通定位链，指向
 *  iframe 元素；缺省/空数组 = 主 frame。层数上限 FRAME_PATH_MAX_DEPTH。 */
export type FramePath = LocatorChain[];
/** frame 路径层数上限（spec PA2 §4：最多 3 层） */
export const FRAME_PATH_MAX_DEPTH = 3;
/** EN3（工程版批 1 2026-12-07）：branch 条件——op=exists 时 right 不填 */
export interface BranchCondition {
  left: string;
  op: "eq" | "neq" | "contains" | "exists";
  right?: string;
}
/** 动作枚举单份——schema、会话工具、编辑器下拉都从这里取 */
export const ACT_ACTIONS = [
  "click",
  "fill",
  "select",
  "press",
  "hover",
  "scroll",
  "dblclick",
  "rightclick",
  "check",
  "uncheck",
  "drag",
  "upload",
] as const;
export type ActAction = (typeof ACT_ACTIONS)[number];
/** 对话框处理方式枚举单份——schema、会话工具参数面、编辑器下拉都从这里取 */
export const ACT_DIALOGS = ["accept", "dismiss"] as const;
export type ActDialog = (typeof ACT_DIALOGS)[number];
export type UitestStep =
  | { kind: "goto"; url: string; timeoutMs?: number }
  | {
      kind: "act";
      action: ActAction;
      locators: LocatorChain;
      /** PA 批 4a：drag 的目标定位链——仅 drag 可带、drag 必填 */
      to?: LocatorChain;
      /** PA2：frame 路径（缺省/空 = 主 frame） */
      frames?: FramePath;
      /** PA 批 4b：upload 的上传文件列表——仅 upload 可带、upload 必填；
       *  文件内容内联（文本放 content，二进制放 base64） */
      files?: UitestUploadFile[];
      /** PA 批 4c：本步触发的 alert / confirm / prompt 的处理方式——任何动作
       *  都可带；缺省按 Playwright 缺省取消 */
      dialog?: ActDialog;
      value?: string;
      timeoutMs?: number;
    }
  | {
      kind: "extract";
      name: string;
      schemaHint: string;
      locators?: LocatorChain;
      /** PA2：frame 路径（缺省/空 = 主 frame） */
      frames?: FramePath;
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
       * 拒收语义归 Task 8/9（driver 显式文案）。PA 批 4c 两个事件断言
       * dialog / download（均无定位，读运行期的事件记录面；dialog 必需
       * args.text——消息包含，download 可选 args.name——建议文件名的 glob、
       * 缺省任意；必需键照既有口径由驱动、编辑器闸与导出三处守，不在
       * schema 里守）。ai（批 4）：AI 断言——判定端口 judge 由宿主注入
       * runner（无定位无探测），必需 args.prompt 照三处守口径不在
       * schema 守。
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
        | "screenshot"
        | "dialog"
        | "download"
        | "ai";
      locators?: LocatorChain;
      /** PA2：frame 路径（缺省/空 = 主 frame） */
      frames?: FramePath;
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
      /** PA2：frame 路径（缺省/空 = 主 frame） */
      frames?: FramePath;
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

// PA2 frame 路径：每层至少一条 hint、最多 FRAME_PATH_MAX_DEPTH 层；文案用
// 中文——编辑器 JSON 模式直显 parseSteps 的 issue 文本。空数组 = 主 frame，合法。
// 两层 z.array 的第二参（zod 4 实测：字符串 / { error } / { message } 等价，
// 不覆盖 .min / .max 各自的文案）给 invalid_type 中文文案——frames 本身不是
// 数组、或某一层不是数组（把单条 hint 对象 / 单条定位链直写进 frames）时不再
// 报 zod 英文默认文案
const framePathSchema = z
  .array(
    z
      .array(
        locatorHintSchema,
        "frame 路径每一层须是定位链数组（单层也要写成数组的数组）",
      )
      .min(1, "frame 路径每一层须至少一条定位 hint"),
    "frames 须是 frame 路径数组（每层一条定位链；单层也要写成数组的数组）",
  )
  .max(FRAME_PATH_MAX_DEPTH, `frame 路径最多 ${FRAME_PATH_MAX_DEPTH} 层`)
  .optional();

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
    z
      .object({
        kind: z.literal("act"),
        action: z.enum(ACT_ACTIONS),
        locators: z.array(locatorHintSchema).min(1),
        // drag 目标定位链（PA 批 4a）：仅 drag 可带、drag 必填、空链拒收
        // ——下方两 refine 守卫（文案路径都指向 to）
        to: z
          .array(locatorHintSchema)
          .min(1, "拖拽目标 to 须至少一条定位 hint")
          .optional(),
        frames: framePathSchema,
        // upload 的文件列表（PA 批 4b）：仅 upload 可带、upload 必填——下方
        // 两条 refine 守卫（文案路径都指向 files）；个数与内容上限、文件名
        // 形态、base64 合法性在 upload.ts 的 schema 里守
        files: uitestUploadFilesSchema.optional(),
        // 对话框处理方式（PA 批 4c）：任何动作都可带、可选——不设 refine
        dialog: z.enum(ACT_DIALOGS).optional(),
        value: z.string().optional(),
        timeoutMs: z.number().optional(),
      })
      .refine((s) => s.action !== "drag" || s.to !== undefined, {
        message: "drag 动作必须提供 to（拖拽目标定位链）",
        path: ["to"],
      })
      .refine((s) => s.action === "drag" || s.to === undefined, {
        message: "只有 drag 动作可以带 to（拖拽目标）",
        path: ["to"],
      })
      .refine((s) => s.action !== "upload" || s.files !== undefined, {
        message: "upload 动作必须提供 files（上传文件列表）",
        path: ["files"],
      })
      .refine((s) => s.action === "upload" || s.files === undefined, {
        message: "只有 upload 动作可以带 files（上传文件）",
        path: ["files"],
      }),
    z.object({
      kind: z.literal("extract"),
      name: z.string(),
      schemaHint: z.string(),
      locators: z.array(locatorHintSchema).optional(),
      frames: framePathSchema,
    }),
    z
      .object({
        kind: z.literal("expect"),
        // screenshot（三期 R24 视觉断言）：缺省全视口基线比对，EN12 批 4
        // 起带 locators 转元素级（执行面语义）；args.maxDiffRatio 数值可选
        // （0–1，缺省 0.02 由 runner 消费——schema 只透传不校验范围）；
        // attr/title/enabled/editable/checked（EN4）五属性态——attr 经
        // args.name 指定属性名，执行面拒收语义归 Task 8/9（driver 显式
        // 文案），schema 只透传
        // maskLocators（批 4 EN12）：涂黑区域定位链，schema 只透传
        // PA 批 4c：dialog / download 两个事件断言（均无定位）——dialog 必需
        // args.text、download 可选 args.name；必需键照既有口径不在 schema
        // 里守（驱动、编辑器闸与导出三处同口径）
        // ai（批 4，2026-12-31 spec）：AI 断言——判定端口 judge 由宿主注入
        // runner（无定位无探测）；必需 args.prompt 照三处守口径不在
        // schema 守（驱动侧在 runner 的 runAiExpect）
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
          "dialog",
          "download",
          "ai",
        ]),
        locators: z.array(locatorHintSchema).optional(),
        frames: framePathSchema,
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
      })
      // frames × maskLocators 互斥（PA2）：frames 缺省或空数组（空 = 主
      // frame）都不触发——只有真正带 frame 层的断言才拒收遮罩
      .refine(
        (s) =>
          s.frames === undefined ||
          s.frames.length === 0 ||
          s.maskLocators === undefined,
        {
          message:
            "带 frames 的断言不支持 maskLocators（遮罩暂不支持 frame 内定位）",
          path: ["maskLocators"],
        },
      ),
    z.object({
      kind: z.literal("wait"),
      // EN4 两新态：netMock（urlPattern/times 供批 2 执行面等桩命中，
      // schema 只透传）与 networkidle（等网络空闲）
      for: z.enum(["selector", "url", "timeout", "netMock", "networkidle"]),
      locators: z.array(locatorHintSchema).optional(),
      frames: framePathSchema,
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

/**
 * 步骤数组 → JSON 文本（parseSteps 的逆）：往返**逐键**等值——
 * parseSteps(serializeSteps(steps)) 与 steps toEqual。但 parseSteps 产物的
 * 键序是 schema 登记序（frames 在 locators 之后），入参键序与之不同时
 * 两次序列化的文本不逐字相等（「零改写」只在逐键意义成立）
 */
export function serializeSteps(steps: UitestStep[]): string {
  return JSON.stringify(steps);
}

/** PA2：取步骤的 frame 路径——仅 act/extract/expect/wait 四臂有该字段，其余
 *  kind 恒 undefined（runner 元素级截图与失败步补捕的取值口径单份） */
export function framesOf(step: UitestStep): FramePath | undefined {
  return step.kind === "act" ||
    step.kind === "extract" ||
    step.kind === "expect" ||
    step.kind === "wait"
    ? step.frames
    : undefined;
}

/** FG 批（混版本能力门控，台账 P2-9）：步骤数组里是否**有一步带非空
 *  frames**（frame 定位）——桌面发布口（带 frames 才向目标服务端现取能力）
 *  与渲染层团队面门控的判据单份。口径四条：
 *  - 任一步带**非空** frames 数组即真；空数组 = 主 frame，不算；
 *  - 块子步经 steps（loop 体）/ then / else（branch 两臂）三键下钻；
 *  - 迭代（显式工作栈）不递归——入参可以是 JSON.parse 的原始对象，嵌套
 *    深度不受 schema 守卫约束；
 *  - 不按 kind 区分——goto / screenshot 上手写的多余 frames 也算（只在
 *    运行时 core 不认得时才会因此被拦，方向保守）。
 *  入参是 parseSteps 的产物或原始对象都行：只看 frames 键与三个子步键，
 *  不依赖 schema 认不认识其余键。服务端
 *  src/modules/team/uitest-step-features.ts 有同形副本——陈旧 core dist
 *  下不能依赖本导出（那正是门控要防的场景），改语义时两处同改；两份由
 *  服务端 test/team/uitest-step-features.spec.ts 的一致性测试钉在同一张
 *  输入表上（真 dist 形态），走样先在那里红。 */
export function stepsUseFrames(steps: readonly unknown[]): boolean {
  const pending: unknown[] = [...steps];
  while (pending.length > 0) {
    const node = pending.pop();
    if (!isRecord(node)) continue;
    if (Array.isArray(node.frames) && node.frames.length > 0) return true;
    for (const key of ["steps", "then", "else"] as const) {
      const children = node[key];
      if (!Array.isArray(children)) continue;
      // 逐个压栈而不 push(...children)：原始 JSON 的子步数不受 MAX_STEPS
      // 约束，展开实参过万会 RangeError
      for (const child of children) pending.push(child);
    }
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

/** AJ1（2026-12-31 uitest-llm-judgment spec）：AI 判定辅助的用例级配置段——
 *  modelId 存 model 表行 id（正整数，非字符串模型名）；review.enabled
 *  缺省按关。schema 面在此，消费面归后续批次（review 批 2 / aiAssert
 *  批 3 / 诊断批 4）。 */
export interface UitestAiJudgmentConfig {
  review?: { enabled?: boolean; modelId?: number };
  assertModelId?: number;
}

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
  /** DR73：每步截图——通过 / 失败 / 异常且没带截图的原子步补一张视口图；缺省不开 */
  stepScreenshots?: boolean;
  /** AJ1（2026-12-31 uitest-llm-judgment spec）：AI 判定辅助的用例级配置段。
   *  modelId 存 model 表行 id（正整数，非字符串模型名）——「具体用到的地方选
   *  合适模型」（裁定 2）；review.enabled 缺省按关；zod strip 旧端收新段安全。 */
  ai?: UitestAiJudgmentConfig;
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
  stepScreenshots: z.boolean().optional(),
  ai: z
    .object({
      review: z
        .object({
          enabled: z.boolean().optional(),
          modelId: z.number().int().min(1).optional(),
        })
        .optional(),
      assertModelId: z.number().int().min(1).optional(),
    })
    .optional(),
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
