# uitest 工程版批 0+1（契约核查 + schema 与执行核）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地工程版战线批 0（契约核查）与批 1（EN1-EN6：configJson 用例配置、vars 三层插值与 extract 数据流、loop/branch 受控扩展、matcher 扩充、wait 扩展、datasets、retryCount），全部严格向后兼容。

**Architecture:** 执行核单份在 `packages/tianshu-core/src/uitest/`（纯函数 + 纯注入 driver 面），桌面 `uitest-ipc.ts` 与 server `automation-runner.ts` 为两宿主消费；存储走桌面 ensure 幂等迁移 v19 + server prisma migrate 两体系；schema 只加可选字段，旧用例零迁移。

**Tech Stack:** TypeScript 5.9 / zod（rec 判别联合，递归用 z.lazy）/ vitest（packages 直跑根源码）/ Prisma 7 + SQLite / Playwright 假身（结构化 mock 同位注入）

**Spec:** `docs/superpowers/specs/2026-12-07-uitest-engineering-design.md`（EN1-EN6、§9 契约核查、§11 回退面——执行者须先读）

## Global Constraints

- **严格向后兼容**：schema 只加可选字段；`parseSteps` 往返零改写不变式保持；`configJson=null`、`stopOnFailure` 缺省 true、`retryCount` 缺省 0 时行为与现状逐字节等值（spec §11）
- **core 零新 npm 依赖**（spec §11；netMock glob 匹配等自实现——本批 schema 层不实现匹配，批 2 落）
- **zod 递归注意**：`uitestStepSchema` 为 `z.discriminatedUnion`；loop/branch 臂经 `z.lazy` 引用自身。若运行时 zod 拒收 z.lazy 臂（discriminatedUnion 需静态读 discriminator），备选方案：改 `z.union` 全量判别（校验语义等价，错误消息泛化可接受）——Task 2 测试先行会立刻暴露
- **测试轨道**：core 纯函数测试跑 `npm run test:packages`（根目录直跑根源码）；**桌面端 vitest 真库轨道勿动**（Electron ABI，.native-node alias 既有轨道）；driver 测试在 `packages/tianshu-core` 内用既有结构化 mock 假身
- **server 侧**：改 core 源码后须 `npm --prefix packages/tianshu-core run build` 重建 dist 再跑 server jest；server jest 前置 `npm run prisma:generate -w apps/tianshu-server`（generated 不入库）
- **代码风格**：双引号、分号、trailingComma=all（prettier 默认）；文件名 kebab-case；注释中文、锚定 spec 编号（EN 系）
- **提交纪律**：每任务独立 commit（conventional 消息，`feat(uitest)`/`test(uitest)`/`chore(uitest)`）；**执行前先建 worktree 隔离**（superpowers:using-git-worktrees）；仓库根目录跑命令（跨 workspace 显式 `-w` 或 `--prefix`）
- **不许跑 dev/长驻进程**（用户亲自起）；本批全部改动不启动任何服务

---

### Task 0: 批 0 契约核查（spec §9 四项定案）

**Files:**
- Modify: `docs/superpowers/specs/2026-12-07-uitest-engineering-design.md`（§9 核查项划线定案 + §2 补遗）
- Read-only 核查对象见各步命令

**Interfaces:**
- Consumes: spec §9 契约核查清单
- Produces: 核查结论写回 spec §9（逐项标注「已核实：<结论>」）；**已知一项补遗**：server `CentralTestCaseVersion` 也要加 `configJson` 列（R66 全量快照语义，回滚须恢复配置，否则回滚丢 vars/netMocks）——补进 spec §2 EN1 与 §9 第 3 项

- [ ] **Step 1: 核查中心库 publish 载荷类型**

```bash
# 桌面侧发布载荷组装点（uitest.repo.ts:634 五字段白名单附近）与 protocol 类型定义处
grep -rn "publishCase\|caseLibrary" /Users/hjx/workspace/mirror/apps/tianshu-desktop/electron/domains/console --include="*.ts" | grep -v test | head -10
grep -rn "stepsJson" /Users/hjx/workspace/mirror/packages/tianshu-protocol/src/server-event.ts | head -10
grep -rn "stepsJson" /Users/hjx/workspace/mirror/apps/tianshu-server/src/modules/team/case-library.controller.ts /Users/hjx/workspace/mirror/apps/tianshu-server/src/modules/team/*.service.ts 2>/dev/null | head -15
```

记录：publish/get 载荷是显式类型面（逐字段列出）还是宽类型透传。显式类型面 → Task 10 须在对应类型加 `configJson?: string`；透传（JSON 字符串整包）→ 零改动。

- [ ] **Step 2: 核查旧端对新 kind 的降级行为**

读 `packages/tianshu-core/src/uitest/schema.ts` 的 `stepsSchema`：`z.discriminatedUnion` 对未知 kind（如 "loop"）`safeParse` 必失败 → `parseSteps` 抛「uitest 步骤校验失败」。**验证**：临时在 node REPL（或临时 vitest 用例）对含 `{"kind":"loop"}` 的 JSON 跑当前版本 `parseSteps`，确认抛错文案。结论应为：旧端收到含新 kind 用例在**保存/重放解析面明确拒收**（优雅降级，不会静默错乱 runner）——记录到 spec §9。

- [ ] **Step 3: 核查 server uitest 执行链与 automation 触发参数挂点**

```bash
grep -n "uitest\|executeUitestTask\|runTestSteps\|parseSteps" /Users/hjx/workspace/mirror/apps/tianshu-server/src/modules/automation/automation-runner.ts | head -20
grep -rn "runUitestBatch\|replay" /Users/hjx/workspace/mirror/apps/tianshu-server/src/modules/automation/*.ts | grep -v spec | head -15
cat /Users/hjx/workspace/mirror/packages/tianshu-core/src/schedule-schema.ts
```

记录：server 侧单用例重放的函数名与文件行号（Task 12 改动面）；`schedule-schema.ts` 中触发参数结构（varsOverride 挂点，Task 11 扩展）。

- [ ] **Step 4: 核查 E2E 冒烟文件路径与 save_case 验证重放点**

```bash
ls /Users/hjx/workspace/mirror/apps/tianshu-desktop/tests/e2e/ 2>/dev/null | grep -i uitest
grep -rn "test:e2e:uitest" /Users/hjx/workspace/mirror/apps/tianshu-desktop/package.json
grep -n "runTestSteps\|persistUitestOutcomes" /Users/hjx/workspace/mirror/apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts | head -5
```

记录：E2E 冒烟文件名（Task 13 扩展对象）；save_case 验证重放（uitest-tools.ts:896 附近）——Task 11 的 vars/datasets 接线须覆盖此路径（AI save_case 用 configJson 验证）。

- [ ] **Step 5: 结论写回 spec 并提交**

把四步结论写进 spec §9（每项标「已核实：结论」），§2 EN1 补一句「server `CentralTestCaseVersion` 同列 `configJson`（版本快照含配置，回滚全量恢复）」。

```bash
git add docs/superpowers/specs/2026-12-07-uitest-engineering-design.md
git commit -m "docs(specs): uitest 工程版批0契约核查定案——publish 载荷/旧端降级/server 执行链/Version 快照补遗"
```

---

### Task 1: schema.ts——`UitestCaseConfig` 与 netMocks 类型（EN1/EN7 schema 面）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`（既有文件追加）

**Interfaces:**
- Consumes: 既有 `parseSteps`/`serializeSteps` 形状与 `formatIssues` 工具
- Produces（后续任务依赖的精确签名）:

```ts
export interface UitestNetMock {
  urlPattern: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  respond?: { status: number; headers?: Record<string, string>; body?: string; bodyBase64?: boolean; delayMs?: number };
  abort?: "connectionrefused" | "connectionreset" | "notfound" | "timeout";
  times?: number;
}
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
export function parseCaseConfig(json: string | null): UitestCaseConfig | null;
export function serializeCaseConfig(config: UitestCaseConfig): string;
```

`parseCaseConfig`：null/空串 → null；非法 JSON/校验失败 → 抛带原因 Error（复用 `formatIssues`）；zod object 默认 strip 未知键（旧端收到未来配置键优雅剥离）。configJson **不承诺**往返零改写（那是 parseSteps 的不变式）。

- [ ] **Step 1: 写失败测试**（schema.test.ts 追加）

```ts
describe("parseCaseConfig", () => {
  it("null 与空串返回 null", () => {
    expect(parseCaseConfig(null)).toBeNull();
    expect(parseCaseConfig("")).toBeNull();
  });
  it("全字段往返等值", () => {
    const cfg: UitestCaseConfig = {
      vars: { env: "staging", ids: ["a", "b"] },
      datasets: [{ user: "u1", pass: "p1" }],
      netMocks: [
        {
          urlPattern: "https://api.example.com/**/list",
          method: "GET",
          respond: { status: 200, body: "{}" },
          times: 3,
        },
        { urlPattern: "https://api.example.com/flaky", abort: "timeout" },
      ],
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
      timezone: "Asia/Shanghai",
      stopOnFailure: false,
      retryCount: 2,
      harReplay: true,
    };
    expect(parseCaseConfig(serializeCaseConfig(cfg))).toEqual(cfg);
  });
  it("respond 与 abort 同时存在拒收", () => {
    const bad = JSON.stringify({
      netMocks: [{ urlPattern: "/x", respond: { status: 200 }, abort: "timeout" }],
    });
    expect(() => parseCaseConfig(bad)).toThrow(/二选一/);
  });
  it("retryCount 越界拒收（0-2）", () => {
    expect(() => parseCaseConfig(JSON.stringify({ retryCount: 3 }))).toThrow();
  });
  it("非法 JSON 抛带原因 Error", () => {
    expect(() => parseCaseConfig("{oops")).toThrow(/非合法 JSON/);
  });
  it("未知键剥离（优雅降级）", () => {
    const out = parseCaseConfig(JSON.stringify({ futureKey: 1, vars: { a: "b" } }));
    expect(out).toEqual({ vars: { a: "b" } });
  });
});
```

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL——`parseCaseConfig` 未导出

- [ ] **Step 3: 实现**（schema.ts 头注释补 EN1/EN7 行）

```ts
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

const NETMOCK_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
const NETMOCK_ABORTS = ["connectionrefused", "connectionreset", "notfound", "timeout"] as const;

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
  .refine((m) => m.respond !== undefined !== (m.abort !== undefined), {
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
```

注意 `.refine` 里 `(m.respond !== undefined) !== (m.abort !== undefined)` 带括号（上面代码块若写成连比需修正为显式括号比较——refine 返回 boolean：`((m.respond !== undefined) !== (m.abort !== undefined))`，测试「同时存在拒收」验证真值方向）。

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS（既有用例全绿无回归）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/schema.test.ts
git commit -m "feat(uitest): EN1/EN7 schema——UitestCaseConfig 单列配置与 netMocks 类型（批1）"
```

---

### Task 2: schema.ts——loop/branch 受控 kind 与深度守卫（EN3）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`

**Interfaces:**
- Consumes: 既有 `UitestStep` 判别联合、`uitestStepSchema`、`parseSteps`
- Produces:

```ts
export interface BranchCondition {
  left: string;
  op: "eq" | "neq" | "contains" | "exists";
  right?: string;
}
// UitestStep 追加两臂：
//   | { kind: "loop"; over?: string; count?: number; as?: string; steps: UitestStep[] }
//   | { kind: "branch"; condition: BranchCondition; then: UitestStep[]; else?: UitestStep[] }
export function schemaDepth(steps: UitestStep[]): number;  // 超 2 层抛 Error
```

- [ ] **Step 1: 写失败测试**

```ts
describe("loop/branch schema（EN3）", () => {
  it("loop count 形态合法", () => {
    const steps = [{ kind: "loop", count: 3, steps: [{ kind: "screenshot" }] }];
    expect(parseSteps(JSON.stringify(steps))).toEqual(steps);
  });
  it("loop over 形态合法（as 透传）", () => {
    const steps = [
      { kind: "loop", over: "ids", as: "cur", steps: [{ kind: "screenshot" }] },
    ];
    expect(parseSteps(JSON.stringify(steps))).toEqual(steps);
  });
  it("over 与 count 同时存在拒收", () => {
    const steps = [{ kind: "loop", over: "ids", count: 2, steps: [] }];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow(/二选一/);
  });
  it("count 越界拒收（1-100）", () => {
    const steps = [{ kind: "loop", count: 101, steps: [] }];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow();
  });
  it("branch then/else 合法", () => {
    const steps = [
      {
        kind: "branch",
        condition: { left: "${env}", op: "eq", right: "staging" },
        then: [{ kind: "screenshot" }],
        else: [{ kind: "screenshot" }],
      },
    ];
    expect(parseSteps(JSON.stringify(steps))).toEqual(steps);
  });
  it("branch 非法 op 拒收", () => {
    const steps = [
      { kind: "branch", condition: { left: "a", op: "gt", right: "b" }, then: [] },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow();
  });
  it("嵌套 2 层合法", () => {
    const steps = [
      {
        kind: "loop",
        count: 2,
        steps: [{ kind: "loop", count: 2, steps: [{ kind: "screenshot" }] }],
      },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).not.toThrow();
  });
  it("嵌套 3 层拒收", () => {
    const steps = [
      {
        kind: "loop",
        count: 2,
        steps: [
          {
            kind: "loop",
            count: 2,
            steps: [{ kind: "loop", count: 2, steps: [{ kind: "screenshot" }] }],
          },
        ],
      },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).toThrow(/嵌套超限/);
  });
});
```

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL——loop kind 未知被拒（「uitest 步骤校验失败」）

- [ ] **Step 3: 实现**

`UitestStep` 类型加两臂（`BranchCondition` 接口如上）。zod 侧：`uitestStepSchema` 改造为递归——

```ts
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
  else: z.array(z.lazy(() => uitestStepSchema)).max(MAX_STEPS).optional(),
});
const loopBranchSchema = z
  .discriminatedUnion("kind", [loopArm, branchArm])
  .refine(
    (s) => s.kind !== "loop" || ((s.over !== undefined) !== (s.count !== undefined)),
    { message: "loop 的 over 与 count 必须二选一" },
  );

const uitestStepSchema: z.ZodType<UitestStep> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    ...六个既有臂...,
    loopBranchSchema,
  ]),
) as unknown as z.ZodType<UitestStep>;
```

若 `discriminatedUnion` 拒收 `z.lazy` 臂或嵌套 `z.lazy`（运行时红），按 Global Constraints 备选：整树改 `z.union([...全臂...])`。

深度守卫（`parseSteps` safeParse 成功后调用）：

```ts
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
```

`parseSteps` 在 `safeParse` 成功 return 前插 `schemaDepth(result.data);`（纯校验，返回值不用）。

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/schema.test.ts
git commit -m "feat(uitest): EN3 loop/branch 受控 kind——z.lazy 递归 schema+深度守卫+over/count 二选一"
```

---

### Task 3: schema.ts——matcher 扩充与 wait 两态（EN4 schema 面）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`

**Interfaces:**
- Consumes: 既有 expect/wait 臂 schema
- Produces: `expect.matcher` 联合扩为 `"text" | "visible" | "url" | "value" | "count" | "attr" | "title" | "enabled" | "editable" | "checked" | "screenshot"`；`wait.for` 扩为 `"selector" | "url" | "timeout" | "netMock" | "networkidle"`；WaitStep 加可选 `urlPattern?: string; times?: number`（netMock 态消费，执行面批 2）

- [ ] **Step 1: 写失败测试**

```ts
describe("matcher/wait 扩充（EN4）", () => {
  it.each(["attr", "title", "enabled", "editable", "checked"] as const)(
    "matcher %s 合法",
    (matcher) => {
      const steps = [
        { kind: "expect", matcher, args: matcher === "attr" ? { name: "data-x" } : {} },
      ];
      expect(() => parseSteps(JSON.stringify(steps))).not.toThrow();
    },
  );
  it("wait for=networkidle 合法", () => {
    expect(() => parseSteps(JSON.stringify([{ kind: "wait", for: "networkidle" }]))).not.toThrow();
  });
  it("wait for=netMock 带 urlPattern/times 合法", () => {
    const steps = [
      { kind: "wait", for: "netMock", urlPattern: "https://api/**/save", times: 2 },
    ];
    expect(() => parseSteps(JSON.stringify(steps))).not.toThrow();
  });
});
```

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL——matcher/wait 枚举不含新值

- [ ] **Step 3: 实现**

expect 臂 `z.enum([...五定向..., "attr", "title", "enabled", "editable", "checked", "screenshot"])`，`UitestStep` expect 臂类型同步（注释更新：EN4）。wait 臂 `for: z.enum(["selector", "url", "timeout", "netMock", "networkidle"])`，加 `urlPattern: z.string().min(1).optional(), times: z.number().int().min(1).optional()`；WaitStep 类型同步。**执行面拒收语义归 Task 8/9（driver 显式文案），schema 只透传。**

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/schema.test.ts
git commit -m "feat(uitest): EN4 schema——matcher +5 与 wait netMock/networkidle 两态（执行面批2）"
```

---

### Task 4: core 新文件 interpolate.ts——插值纯函数（EN2）

**Files:**
- Create: `packages/tianshu-core/src/uitest/interpolate.ts`
- Test: `packages/tianshu-core/src/uitest/interpolate.test.ts`

**Interfaces:**
- Consumes: `UitestStep`、`BranchCondition`（Task 2/3 产物）
- Produces:

```ts
export type InterpVars = Record<string, string | string[]>;
export class UitestVarError extends Error;  // .variable 属性=变量名
export function interpolateString(input: string, vars: InterpVars): string;
export function interpolateStep(step: UitestStep, vars: InterpVars): UitestStep;
export function mergeVars(
  ...layers: (Record<string, string | string[]> | undefined)[]
): InterpVars;  // 右层覆盖左层
```

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import {
  interpolateStep,
  interpolateString,
  mergeVars,
  UitestVarError,
} from "./interpolate";

describe("interpolateString", () => {
  it("基本替换", () => {
    expect(interpolateString("hi ${name}", { name: "bob" })).toBe("hi bob");
  });
  it("未定义变量抛 UitestVarError 并指名", () => {
    expect(() => interpolateString("${nope}", {})).toThrow(UitestVarError);
    try {
      interpolateString("${nope}", {});
    } catch (e) {
      expect((e as UitestVarError).variable).toBe("nope");
    }
  });
  it("数组变量 join 逗号", () => {
    expect(interpolateString("${ids}", { ids: ["a", "b"] })).toBe("a,b");
  });
  it("无占位符原样返回", () => {
    expect(interpolateString("plain", {})).toBe("plain");
  });
});

describe("interpolateStep", () => {
  it("goto.url 与 act.value/hint 字段插值", () => {
    const vars = { base: "https://x", q: "abc", label: "提交" };
    const step = interpolateStep(
      { kind: "act", action: "fill", locators: [{ by: "label", label: "${label}" }], value: "${q}" },
      vars,
    );
    expect(step).toEqual({
      kind: "act",
      action: "fill",
      locators: [{ by: "label", label: "提交" }],
      value: "abc",
    });
  });
  it("branch.condition 的 left/right 插值、数组值不插值", () => {
    const vars = { env: "staging", ids: ["a"] };
    const step = interpolateStep(
      { kind: "branch", condition: { left: "${env}", op: "eq", right: "${env}" }, then: [] },
      vars,
    );
    expect((step as { condition: { left: string } }).condition.left).toBe("staging");
    const loop = interpolateStep(
      { kind: "loop", over: "ids", steps: [] },
      vars,
    );
    expect((loop as { over: string }).over).toBe("ids"); // over 是变量名非插值表达式
  });
});

describe("mergeVars", () => {
  it("右层覆盖左层，undefined 层跳过", () => {
    expect(mergeVars({ a: "1", b: "2" }, undefined, { b: "3" })).toEqual({ a: "1", b: "3" });
  });
});
```

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL——模块不存在

- [ ] **Step 3: 实现**

```ts
/**
 * EN2（工程版批 1 2026-12-07）：`${name}` 插值纯函数——runner 逐步插值
 * 与宿主 vars 合并共用。变量名限定 \w+（字母数字下划线）；数组值 join
 * 逗号（loop.over 消费数组，不经字符串插值）；未定义变量抛 UitestVarError
 * （不静默空串——引用错误当步 failed 且指名）。
 */
import type { UitestStep } from "./schema";

export type InterpVars = Record<string, string | string[]>;

export class UitestVarError extends Error {
  constructor(public readonly variable: string) {
    super(`引用了未定义变量「${variable}」`);
    this.name = "UitestVarError";
  }
}

const VAR_RE = /\$\{(\w+)\}/g;

export function interpolateString(input: string, vars: InterpVars): string {
  return input.replace(VAR_RE, (raw, name: string) => {
    const value = vars[name];
    if (value === undefined) throw new UitestVarError(name);
    return Array.isArray(value) ? value.join(",") : value;
  });
}

type Hint = { by: string } & Record<string, unknown>;

function interpolateHint(hint: Hint, vars: InterpVars): Hint {
  const out: Hint = { by: hint.by };
  for (const [key, value] of Object.entries(hint)) {
    if (key === "by") continue;
    out[key] = typeof value === "string" ? interpolateString(value, vars) : value;
  }
  return out;
}

/** 全插值面：goto.url、act.value、hint 各字符串字段、expect.args、
 * wait.url/branch right。loop.over 是变量名（引用）非表达式，不插值。 */
export function interpolateStep(step: UitestStep, vars: InterpVars): UitestStep {
  switch (step.kind) {
    case "goto":
      return { ...step, url: interpolateString(step.url, vars) };
    case "act":
      return {
        ...step,
        locators: step.locators.map((h) => interpolateHint(h, vars) as (typeof step.locators)[number]),
        ...(step.value !== undefined ? { value: interpolateString(step.value, vars) } : {}),
      };
    case "extract":
      return {
        ...step,
        name: interpolateString(step.name, vars),
        ...(step.schemaHint !== undefined ? { schemaHint: interpolateString(step.schemaHint, vars) } : {}),
        ...(step.locators !== undefined
          ? { locators: step.locators.map((h) => interpolateHint(h, vars) as (typeof step.locators)[number]) }
          : {}),
      };
    case "expect": {
      const args: Record<string, string | number> = {};
      for (const [key, value] of Object.entries(step.args)) {
        args[key] = typeof value === "string" ? interpolateString(value, vars) : value;
      }
      return {
        ...step,
        args,
        ...(step.locators !== undefined
          ? { locators: step.locators.map((h) => interpolateHint(h, vars) as (typeof step.locators)[number]) }
          : {}),
      };
    }
    case "wait":
      return {
        ...step,
        ...(step.url !== undefined ? { url: interpolateString(step.url, vars) } : {}),
        ...(step.urlPattern !== undefined
          ? { urlPattern: interpolateString(step.urlPattern, vars) }
          : {}),
        ...(step.locators !== undefined
          ? { locators: step.locators.map((h) => interpolateHint(h, vars) as (typeof step.locators)[number]) }
          : {}),
      };
    case "branch":
      return {
        ...step,
        condition: {
          ...step.condition,
          left: step.condition.op === "exists" ? step.condition.left : interpolateString(step.condition.left, vars),
          ...(step.condition.right !== undefined
            ? { right: interpolateString(step.condition.right, vars) }
            : {}),
        },
      };
    default:
      return step; // loop（over 不插值）/screenshot 无插值面
  }
}

export function mergeVars(
  ...layers: (Record<string, string | string[]> | undefined)[]
): InterpVars {
  const out: InterpVars = {};
  for (const layer of layers) {
    if (layer === undefined) continue;
    Object.assign(out, layer);
  }
  return out;
}
```

注意：branch.exists 的 left 不插值（Task 6 求值时按变量名查定义）。

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/interpolate.ts packages/tianshu-core/src/uitest/interpolate.test.ts
git commit -m "feat(uitest): EN2 插值纯函数——interpolateStep 全插值面+UitestVarError 指名+mergeVars 分层"
```

---

### Task 5: runner——vars 接线与 extract 数据流（EN2 执行面）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`
- Test: `packages/tianshu-core/src/uitest/runner.test.ts`（既有文件追加，fake driver 模式照既有用例）

**Interfaces:**
- Consumes: `interpolateStep`/`InterpVars`（Task 4）；既有 `runTestSteps`/`executeSteps`
- Produces: `RunTestStepsOptions` 加 `vars?: InterpVars`（运行时池初始值——宿主 mergeVars 后传入）；extract passed 后产出注入运行时池（变量名=插值后的 extract.name）

- [ ] **Step 1: 写失败测试**（fake driver 照既有 runner.test 形状——六方法 + viewportScreenshot 全 mock）

```ts
describe("vars 数据流（EN2）", () => {
  it("extract 产出注入后续步消费", async () => {
    const seen: string[] = [];
    const driver: UitestDriver = {
      goto: async () => {},
      act: async (step) => seen.push(String((step as { value?: string }).value)),
      extract: async () => "tok_123",
      expect: async () => ({ passed: true, diff: "" }),
      wait: async () => {},
      screenshot: async () => Buffer.alloc(0),
      viewportScreenshot: async () => Buffer.alloc(0),
    };
    const result = await runTestSteps(
      driver,
      [
        { kind: "extract", name: "token", schemaHint: "x" },
        { kind: "act", action: "fill", locators: [{ by: "testId", id: "f" }], value: "${token}" },
      ],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("passed");
    expect(seen).toEqual(["tok_123"]);
  });
  it("未定义变量该步 failed 并指名", async () => {
    const driver = undefinedAsAboveButNoCallsTracked(); // 同上 fake，act 记录调用
    const result = await runTestSteps(
      driver,
      [{ kind: "act", action: "fill", locators: [{ by: "testId", id: "f" }], value: "${ghost}" }],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].detail).toContain("ghost");
  });
  it("opts.vars 作初始池", async () => {
    // extract 名可插值：vars 注入 ${prefix} 产变量名 tok_1，后续步消费
    const result = await runTestSteps(fakeExtractDriver("v1"),
      [
        { kind: "extract", name: "${prefix}_1", schemaHint: "x" },
        { kind: "act", action: "fill", locators: [{ by: "testId", id: "f" }], value: "${prefix_1}" },
      ],
      { assertUrl: () => null, vars: { prefix: "tok" } },
    );
    expect(result.status).toBe("passed");
  });
});
```

（`undefinedAsAboveButNoCallsTracked`/`fakeExtractDriver` 按文件内既有 fake driver 工厂实际形状写，不新造重复工厂——执行时以 runner.test.ts 既有 helper 为准。）

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL——`vars` 不在 Options、extract 不注入

- [ ] **Step 3: 实现**（runner.ts）

```ts
import { interpolateStep, UitestVarError } from "./interpolate";
import type { InterpVars } from "./interpolate";

// RunTestStepsOptions 加：
  /** EN2 运行时变量池初始值（宿主 mergeVars(静态, datasetRow, override) 后
   * 传入）；extract 产出在 executeSteps 内注入本池供后续步消费 */
  vars?: InterpVars;
```

`executeSteps` 循环内（`runStep` 调用前）：

```ts
const runtimeVars: InterpVars = { ...(opts.vars ?? {}) };
// for 循环内、runStep 之前：
let current = steps[i];
try {
  current = interpolateStep(current, runtimeVars);
} catch (cause) {
  const detail =
    cause instanceof UitestVarError
      ? cause.message
      : `步骤插值失败：${describeError(cause)}`;
  const outcome: StepOutcome = { index: i, kind: current.kind, status: "failed", detail, durationMs: 0 };
  outcomes.push(outcome);
  executedEnd = i + 1;
  opts.onStep?.(outcome);
  failed = true;
  if (opts.stopOnFailure !== false) break;
  continue;
}
const outcome = await runStep(driver, current, i, opts, RUN_BUDGET_MS - elapsed);
// extract 数据流注入（EN2）：passed 且产出非 undefined → 变量池
if (
  outcome.status === "passed" &&
  current.kind === "extract" &&
  outcome.extractValue !== undefined
) {
  const v = outcome.extractValue;
  runtimeVars[current.name] = typeof v === "string" ? v : JSON.stringify(v);
}
```

（`failed` 分支位置维持既有 `outcome.status === "failed"` 判断不变；插值失败的 failed 同样走 stopOnFailure 判定——Task 7 实现该判定时统一收口。）

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/runner.test.ts
git commit -m "feat(uitest): EN2 runner vars 数据流——逐步插值+extract 产出注入运行时池"
```

---

### Task 6: runner——loop/branch 执行与 persist 截图 occurrence（EN3 执行面）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（persistUitestOutcomes，约 221 行起）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`（saveStepScreenshot 签名）
- Test: `packages/tianshu-core/src/uitest/runner.test.ts`

**Interfaces:**
- Consumes: Task 5 的 runtimeVars 机制；`schemaDepth` 已保 ≤2 层
- Produces: loop/branch 在 `executeSteps` 内联执行（runStep 保持单步语义）；子步 outcome 平铺进 outcomes（index=父步 index，detail 前缀 `[as名=值]` 或 `[轮次n]`）；`saveStepScreenshot(runId, index, data, rootDir, occurrence?)` 第 5 参缺省 0 时文件名与现状逐字节一致

**设计要点（平铺落表已定案）**：`testStepResult` 无 (runId, stepIndex) 唯一约束（已核实 schema.prisma:652-666），重复 index 可落表；唯一冲突面是截图文件名 `step-<n>.png` 同名覆盖——persist 面按「同 index 第几次出现」加 `-<k>` 后缀（k=0 省略）。已知边界：视觉 diff 的 `diffImageRelPathByStep` Map 同 index 覆盖，UI 显示最后一张（可接受降级，注释锚明）。

- [ ] **Step 1: 写失败测试**

```ts
describe("loop/branch 执行（EN3）", () => {
  it("loop count 循环执行子步，as 缺省 item 注入", async () => {
    const seen: string[] = [];
    const driver = fakeDriverWithActCapture(seen); // act 记录 value
    const result = await runTestSteps(driver, [
      { kind: "loop", count: 2, as: "cur",
        steps: [{ kind: "act", action: "fill", locators: [{ by: "testId", id: "f" }], value: "${cur}" }] },
    ], { assertUrl: () => null, vars: {} });
    expect(result.status).toBe("passed");
    expect(seen).toEqual(["0", "1"]);  // count 模式 as 注入轮次序号字符串
  });
  it("loop over 数组逐元素注入", async () => {
    const seen: string[] = [];
    const result = await runTestSteps(fakeDriverWithActCapture(seen), [
      { kind: "loop", over: "users", steps: [
        { kind: "act", action: "fill", locators: [{ by: "testId", id: "f" }], value: "${item}" }] },
    ], { assertUrl: () => null, vars: { users: ["alice", "bob"] } });
    expect(seen).toEqual(["alice", "bob"]);
  });
  it("loop 子步失败停块、run failed、后续主步 skipped", async () => {
    const driver = fakeDriverFailingOnValue("bob"); // act value=bob 时抛错
    const result = await runTestSteps(driver, [
      { kind: "loop", over: "users", steps: [
        { kind: "act", action: "fill", locators: [{ by: "testId", id: "f" }], value: "${item}" }] },
      { kind: "screenshot" },
    ], { assertUrl: () => null, vars: { users: ["alice", "bob", "carol"] } });
    expect(result.status).toBe("failed");
    // 子步平铺：alice passed、bob failed、carol 无；screenshot skipped
    const statuses = result.outcomes.map((o) => o.status);
    expect(statuses).toEqual(["passed", "failed", "skipped"]);
    expect(result.outcomes[1].detail).toContain("bob");  // detail 前缀带元素值
  });
  it("branch eq 命中走 then", async () => {
    const ran: string[] = [];
    const driver = fakeDriverMarkingKind(ran);  // screenshot 步记录 note
    const result = await runTestSteps(driver, [
      { kind: "branch", condition: { left: "${env}", op: "eq", right: "staging" },
        then: [{ kind: "screenshot", note: "in-then" }],
        else: [{ kind: "screenshot", note: "in-else" }] },
    ], { assertUrl: () => null, vars: { env: "staging" } });
    expect(result.status).toBe("passed");
    expect(ran).toEqual(["in-then"]);
  });
  it("branch exists 按变量定义判定（不插值）", async () => {
    const ran: string[] = [];
    const result = await runTestSteps(fakeDriverMarkingKind(ran), [
      { kind: "branch", condition: { left: "${maybe}", op: "exists" },
        then: [{ kind: "screenshot", note: "yes" }],
        else: [{ kind: "screenshot", note: "no" }] },
    ], { assertUrl: () => null, vars: { maybe: "" } });  // 空串也算已定义
    expect(ran).toEqual(["yes"]);
  });
});
```

（`fakeDriverWithActCapture` 等 helper 若与 Task 5 的 fake 重复度高于一处，抽文件内共享工厂函数——测试内 DRY。）

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL——loop kind 走进 runStep switch 无分支（返回 undefined 或 TS 编译红——runner.ts 的 switch exhaustive 会编译红，这正是 TDD 红的一形态）

- [ ] **Step 3: 实现**

runner.ts：`UitestDriver` 与 `runStep` **不加** loop/branch 分支；`executeSteps` 主循环在 `interpolateStep` 之后按 kind 分流：

```ts
if (current.kind === "loop" || current.kind === "blockGuard") { /* 见下 */ }
```

实现骨架（放 executeSteps 内部辅助函数，闭包捕获 runtimeVars/outcomes/onStep/startedAt）：

```ts
/** EN3 loop 执行：over（数组变量）或 count 驱动轮次；as 缺省 item（count
 *  模式注入轮次序号字符串）。子步失败/error 恒停块（块语义），外层续停
 *  由主循环 failed 判定（stopOnFailure 交互见 Task 7）。子步 outcome 平
 *  铺（index=本步 index，detail 前缀 [as=值]）。 */
const runLoop = async (step: Extract<UitestStep, { kind: "loop" }>, stepIndex: number): Promise<boolean> => {
  // 返回 false = 块内失败/error（主循环按既有 failed/error 语义处理）
  let iterations: string[];
  if (step.over !== undefined) {
    const v = runtimeVars[step.over];
    if (v === undefined || !Array.isArray(v)) {
      pushOutcome({ index: stepIndex, kind: "loop", status: "failed",
        detail: `loop over「${step.over}」不是已定义的字符串数组`, durationMs: 0 });
      return false;
    }
    iterations = v;
  } else {
    iterations = Array.from({ length: step.count ?? 0 }, (_, n) => String(n));
  }
  const asName = step.as ?? "item";
  for (let n = 0; n < iterations.length; n++) {
    runtimeVars[asName] = iterations[n];
    const stopped = await runBlockSteps(step.steps, stepIndex, `${asName}=${iterations[n]}`);
    if (stopped) return false;
  }
  return true;
};

/** 块内子步执行（loop 体 / branch 的 then/else 共用）：逐子步插值→runStep，
 *  平铺 outcome，detail 前缀 `[${label}]`。失败/error 返回 true（停块）。 */
const runBlockSteps = async (
  block: UitestStep[], stepIndex: number, label: string,
): Promise<boolean> => {
  for (const sub of block) {
    const elapsed = Date.now() - startedAt;
    if (elapsed > RUN_BUDGET_MS) { /* 同主循环预算断路：push skipped + runError，返回 true */ }
    let target = sub;
    try { target = interpolateStep(sub, runtimeVars); }
    catch (cause) { pushOutcome(failedOutcome(stepIndex, sub, `[${label}] ${describeError(cause)}`)); return true; }
    const outcome = await runStep(driver, target, stepIndex, opts, RUN_BUDGET_MS - elapsed);
    const labeled = outcome.detail !== undefined
      ? { ...outcome, detail: `[${label}] ${outcome.detail}` }
      : outcome;
    pushOutcome(labeled);
    if (outcome.status === "error" || outcome.status === "failed") return true;
  }
  return false;
};

const runBranch = async (step: Extract<UitestStep, { kind: "branch" }>, stepIndex: number): Promise<boolean> => {
  const c = step.condition;
  let hit: boolean;
  if (c.op === "exists") {
    const m = /^\$\{(\w+)\}$/.exec(c.left);
    hit = m !== null && runtimeVars[m[1]] !== undefined;
  } else {
    const left = interpolateString(c.left, runtimeVars);
    const right = c.right !== undefined ? interpolateString(c.right, runtimeVars) : "";
    hit = c.op === "eq" ? left === right
      : c.op === "neq" ? left !== right
      : left.includes(right);
  }
  return !(await runBlockSteps(hit ? step.then : (step.else ?? []), stepIndex, c.op === "exists" ? "exists" : `${left0forLabel}`));
};
```

（实现时把 label 细节写全：branch 的 label 用 `branch:${c.op}`；上面 `left0forLabel` 占位在真实代码中换成确定表达式——**真实实现不得留占位符**，此处示意骨架，执行时以测试为准写完整。）

主循环分流（`interpolateStep` 成功后）：

```ts
if (current.kind === "loop") {
  const okBlock = await runLoop(current, i);
  if (!okBlock) { failed = true; if (stopOnFailure) break; else continue; }
  outcomes.push({ index: i, kind: "loop", status: "passed", durationMs: Date.now() - startedAt + 步内已耗时 - 需以块首时间计 });
  executedEnd = i + 1;
  opts.onStep?.(块 outcome);
  continue;
}
// branch 同构（kind: "branch"）
```

**块 passed 占位 outcome**：块执行完 push 一条 `{ kind: "loop"|"branch", status: "passed", detail: "N 轮" }` 摘要（durationMs 以块首时刻起算——`runLoop` 返回块耗时或在外部计时）。`executedEnd`、`onStep`、`skipped` 补标逻辑与主步一致。

desktop 侧 `persistUitestOutcomes`（uitest-tools.ts:221）：循环外加 `const indexOccurrence = new Map<number, number>();`，每个 outcome 取 `const k = indexOccurrence.get(outcome.index) ?? 0; indexOccurrence.set(outcome.index, k + 1);`，三处 `saveStepScreenshot(runId, outcome.index, ...)` 传第 5 参 `k`。`uitest.repo.ts` 的 `saveStepScreenshot` 加可选参 `occurrence = 0`，文件名 `step-${index}${occurrence > 0 ? `-${occurrence}` : ""}.png`（k=0 与现状逐字节一致）。

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS（runner 全绿；desktop 侧属主进程文件无 vitest——TS 编译红即失败信号，`npm run typecheck -w apps/tianshu-desktop` 验证）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/runner.test.ts \
  apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts
git commit -m "feat(uitest): EN3 loop/branch 执行——块语义平铺 outcome+persist 截图 occurrence 序号"
```

---

### Task 7: runner——stopOnFailure（EN1 执行面）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`
- Test: `packages/tianshu-core/src/uitest/runner.test.ts`

**Interfaces:**
- Consumes: Task 5/6 改造后的 executeSteps（failed 分支位置）
- Produces: `RunTestStepsOptions` 加 `stopOnFailure?: boolean`（缺省 true=现状；false=failed 继续收集，error 恒停，预算闸恒停）

- [ ] **Step 1: 写失败测试**

```ts
describe("stopOnFailure（EN1）", () => {
  it("缺省失败即停（现状回归）", async () => {
    const result = await runTestSteps(fakeDriverFailAt(1), [screenshotSteps3], { assertUrl: () => null });
    expect(result.outcomes.map((o) => o.status)).toEqual(["passed", "failed", "skipped"]);
  });
  it("false 时 failed 继续、收集全部失败", async () => {
    const result = await runTestSteps(fakeDriverFailAt(1), screenshotSteps3,
      { assertUrl: () => null, stopOnFailure: false });
    expect(result.status).toBe("failed");
    expect(result.outcomes.map((o) => o.status)).toEqual(["passed", "failed", "failed"]);
  });
  it("false 时 error 仍停（基建故障无继续意义）", async () => {
    const result = await runTestSteps(fakeDriverErrorAtVisualStep(), visualThenScreenshot,
      { assertUrl: () => null, stopOnFailure: false });
    expect(result.status).toBe("error");
    expect(result.outcomes[1].status).toBe("skipped");
  });
});
```

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL——Options 无 stopOnFailure

- [ ] **Step 3: 实现**

executeSteps：`const stopOnFailure = opts.stopOnFailure !== false;`。既有三处停点改判定：插值失败 failed 分支（Task 5）、主循环 `outcome.status === "failed"` 分支、loop/branch 块 failed 分支（Task 6）——统一为：

```ts
failed = true;
if (stopOnFailure) break;
```

`error` 分支与预算断路保持恒 break。头注释补 EN1 一行。

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS（含既有「失败即停」回归用例全绿——缺省语义未变）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/runner.test.ts
git commit -m "feat(uitest): EN1 stopOnFailure——显式开关缺省即停不变，false 收集全部失败"
```

---

### Task 8: driver——matcher 五新增探测与 url re: 正则（EN4 执行面）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`

**Interfaces:**
- Consumes: Task 3 的 matcher 枚举；既有 `EXPECT_PROBES`/`REQUIRED_ARG_KEY`/`PlaywrightLocatorLike`/`PlaywrightPageLike`
- Produces: `PlaywrightLocatorLike` 加四必需方法 `getAttribute(name): Promise<string | null>` / `isEnabled(): Promise<boolean>` / `isEditable(): Promise<boolean>` / `isChecked(): Promise<boolean>`；`PlaywrightPageLike` 加 `title(): Promise<string>`；`EXPECT_PROBES`/`REQUIRED_ARG_KEY` 表扩五项；url matcher `args.contains` 值以 `re:` 开头走 RegExp test。**既有测试的 mock locator 工厂须补四方法**（TS 编译红即指引）

- [ ] **Step 1: 写失败测试**（照既有 driver 测试的 page mock 形状）

```ts
describe("matcher 扩充探测（EN4）", () => {
  it("attr 按属性名取值比对", async () => {
    const page = mockPageWithLocator({ getAttribute: async () => "x-1" });
    const r = await expectStepOnce(page, { kind: "expect", matcher: "attr",
      locators: [{ by: "testId", id: "a" }], args: { name: "data-id", value: "x-1" } });
    expect(r.passed).toBe(true);
  });
  it("attr 缺 value 时只验存在性", async () => {
    const page = mockPageWithLocator({ getAttribute: async () => null });
    const r = await expectStepOnce(page, { kind: "expect", matcher: "attr",
      locators: [{ by: "css", selector: "#a" }], args: { name: "data-x" } });
    expect(r.passed).toBe(false);
  });
  it("enabled/editable/checked 布尔探测", async () => {
    const page = mockPageWithLocator({ isEnabled: async () => true, isEditable: async () => false, isChecked: async () => true });
    expect((await expectStepOnce(page, mkExpect("enabled", {}))).passed).toBe(true);
    expect((await expectStepOnce(page, mkExpect("editable", {}))).passed).toBe(false);
    expect((await expectStepOnce(page, mkExpect("checked", {}))).passed).toBe(true);
  });
  it("title 探测 page.title 含期望", async () => {
    const page = mockPageWithTitle("控制台 - 天枢");
    expect((await expectStepOnce(page, { kind: "expect", matcher: "title", args: { text: "天枢" } })).passed).toBe(true);
  });
  it("url re: 前缀正则", async () => {
    const page = mockPageWithUrl("https://x.app/module/ai/graphs/42");
    const r = await expectStepOnce(page, { kind: "expect", matcher: "url", args: { contains: "re:graphs/\\d+" } });
    expect(r.passed).toBe(true);
  });
});
```

（`expectStepOnce` = 调 `makePlaywrightDriver(page).expect(step)` 或直接调导出的 `expectStep` 内核——照该测试文件既有惯例；`mkExpect` 组装 helper。）

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL/TS 红——EXPECT_PROBES 无 attr 等键（TS exhaustive Record 编译红）

- [ ] **Step 3: 实现**

- 接口面：`PlaywrightLocatorLike` 加四方法（真身 playwright Locator 全部原生具备，转发即可）；`PlaywrightPageLike` 加 `title(): Promise<string>`；**文件既有 mock locator 工厂同步补四方法**（编译红逐个补）。
- 探测表：

```ts
attr: async (page, step) => {
  const name = String(step.args.name);
  const expected = step.args.value !== undefined ? String(step.args.value) : undefined;
  return withLocator(page, step.locators, async (locator) => {
    const actual = await locator.getAttribute(name);
    if (expected === undefined) {
      return actual !== null ? ok() : { passed: false, diff: `属性「${name}」不存在` };
    }
    return actual === expected
      ? ok()
      : { passed: false, diff: `属性「${name}」期望「${expected}」，实际「${actual}」` };
  });
},
title: async (page, step) => {
  const expected = String(step.args.text);
  const actual = await page.title();
  return actual.includes(expected)
    ? ok()
    : { passed: false, diff: `title 期望含「${expected}」，实际「${actual}」` };
},
enabled: async (page, step) => withLocator(page, step.locators, async (locator) =>
  (await locator.isEnabled()) ? ok() : { passed: false, diff: "期望元素可用，实际禁用" }),
editable: async (page, step) => withLocator(page, step.locators, async (locator) =>
  (await locator.isEditable()) ? ok() : { passed: false, diff: "期望元素可编辑，实际只读" }),
checked: async (page, step) => withLocator(page, step.locators, async (locator) =>
  (await locator.isChecked()) ? ok() : { passed: false, diff: "期望元素已勾选，实际未选" }),
```

- `REQUIRED_ARG_KEY`：`attr: "name", title: "text", enabled: undefined, editable: undefined, checked: undefined`
- `probeUrl` 改造（保留 contains 缺省语义）：

```ts
const raw = String(step.args.contains);
if (raw.startsWith("re:")) {
  let re: RegExp;
  try { re = new RegExp(raw.slice(3)); }
  catch { return { passed: false, diff: `re: 表达式非法：${raw.slice(3)}` }; }
  const actual = page.url();
  return re.test(actual) ? ok() : { passed: false, diff: `url 期望匹配 /${raw.slice(3)}/，实际「${actual}」` };
}
// 既有 contains 语义不动
```

注意：正则非法属结构错误——现状 expectStep 缺键校验后才进轮询；非法正则在轮询内恒 false 会烧满 timeoutMs——改为在 `expectStep` 前置校验段对 url matcher 的 `re:` 预编译（编译失败快速抛错不进轮询，与缺 args 键同层）。

- `DirectedMatcher` 注释从「五定向」更新为「十定向」（screenshot 仍由 runner 截流）。

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts
git commit -m "feat(uitest): EN4 driver——attr/title/enabled/editable/checked 五探测+url re: 正则（前置预编译防烧超时）"
```

---

### Task 9: driver——wait networkidle 与 netMock 显式拒收（EN4 执行面）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`

**Interfaces:**
- Consumes: Task 3 的 wait 两态 schema
- Produces: `PlaywrightPageLike` 加可选 `waitForLoadState?(state: "networkidle", options?: { timeout?: number }): Promise<void>`（真身有、mock 替身可不实现）；waitStep 对 `netMock` 态**快速抛错显式文案**（防 exhaustive switch 静默 undefined→passed）

- [ ] **Step 1: 写失败测试**

```ts
describe("wait 扩展（EN4）", () => {
  it("networkidle 转发 waitForLoadState", async () => {
    const calls: Array<[string, { timeout: number }]> = [];
    const page = mockPageWithWaitForLoadState(async (state, opts) => { calls.push([state, opts!]); });
    await waitStepOnce(page, { kind: "wait", for: "networkidle", timeoutMs: 5000 });
    expect(calls).toEqual([["networkidle", { timeout: 5000 }]]);
  });
  it("驱动不支持 networkidle → 明确抛错", async () => {
    const page = mockPageBasic(); // 无 waitForLoadState
    await expect(waitStepOnce(page, { kind: "wait", for: "networkidle" }))
      .rejects.toThrow(/不支持 networkidle/);
  });
  it("netMock 态快速抛错（批2 前显式拒收）", async () => {
    const page = mockPageBasic();
    await expect(waitStepOnce(page, { kind: "wait", for: "netMock", urlPattern: "https://x/**" }))
      .rejects.toThrow(/批 2/);
  });
});
```

- [ ] **Step 2: 跑红**

Run: `npm run test:packages`
Expected: FAIL——waitStep switch 无新态（TS exhaustive 红）

- [ ] **Step 3: 实现**

waitStep switch 加两 case（结构错误快速抛错不进轮询，与缺 url 字段同层）：

```ts
case "networkidle": {
  if (page.waitForLoadState === undefined) {
    throw new Error("当前驱动不支持 networkidle 等待（需真实 Playwright 页面）");
  }
  await page.waitForLoadState("networkidle", { timeout: timeoutMs });
  return;
}
case "netMock":
  throw new Error("wait for=netMock 属网络执行面（uitest 批 2 落地），当前版本未支持");
```

`PlaywrightPageLike` 加可选方法声明；既有 mock page 工厂不动（可选不强制）。

- [ ] **Step 4: 跑绿**

Run: `npm run test:packages`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts
git commit -m "feat(uitest): EN4 wait——networkidle 转发与 netMock 显式拒收（防 exhaustive 静默通过）"
```

---

### Task 10: 桌面存储三方——prisma 列 / 迁移 v19 / repo / protocol

**Files:**
- Modify: `apps/tianshu-desktop/prisma/schema.prisma`（testCase 模型，611 行起）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts`
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`
- Modify: `packages/tianshu-protocol/src/server-event.ts`（仅当 Task 0 Step 1 定案为显式类型面）
- Test: 迁移幂等性——repo 薄层无单测（Prisma 直调），靠 `npm run typecheck -w apps/tianshu-desktop` + 手动迁移冒烟（见 Step 4）

**Interfaces:**
- Consumes: Task 0 Step 1 的载荷类型定案
- Produces: `TestCaseRow` 含 `configJson: string | null`；`createCase` input 加 `configJson?: string`；`updateCase` patch 透传 `configJson`；`getCase` select 带 `configJson`；中心同步白名单（repo:634 函数）从五字段扩为六字段（**仅 stepsJson 变更清视觉基线，configJson 变更不清**——基线绑定步骤结构）；registry v19 `{ version: 19, id: "uitest-case-config", up: steps.ensureTestCaseConfigColumn }`

- [ ] **Step 1: prisma schema 加列**

`model testCase` 的 `stepsJson` 行后加：

```prisma
  configJson          String? // 用例级配置（@tianshu-core parseCaseConfig：vars/datasets/netMocks/viewport/locale/timezone/stopOnFailure/retryCount/harReplay——EN1 工程版批1，null=全缺省）
```

- [ ] **Step 2: 迁移 v19**（ensureProviderColumns 先例形状，pragma 判列存在再补）

`steps.ts` 追加：

```ts
/**
 * testCase 表加列（uitest 工程版批 1，EN1 2026-12-07）：用例级配置
 * configJson（vars/datasets/netMocks/viewport/locale/timezone/
 * stopOnFailure/retryCount/harReplay）。启动幂等补建
 * （ensureProviderColumns 先例——SQLite ALTER ADD COLUMN 无 IF NOT
 * EXISTS 形态，先查 pragma_table_info 判列存在再补；不走 v1 快照避免
 * 指纹变化触发旧库 drop 重建）。
 */
export async function ensureTestCaseConfigColumn(): Promise<void> {
  const columns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('testCase')",
  );
  if (columns.some((col) => col.name === "configJson")) return;
  await prisma.$executeRawUnsafe(
    "ALTER TABLE testCase ADD COLUMN configJson TEXT",
  );
}
```

`registry.ts` MIGRATIONS 末尾追加：

```ts
  // v19（uitest 工程版批 1，EN1 2026-12-07）：testCase 用例级配置列
  {
    version: 19,
    id: "uitest-case-config",
    up: steps.ensureTestCaseConfigColumn,
  },
```

- [ ] **Step 3: repo 与 protocol**

- `TestCaseRow` 类型与 `getCase` 的 select、`createCase` input/prisma data、`updateCase` patch 转发各加 `configJson`（列存在后 prisma client 需重新 generate：`npm run prisma:generate -w apps/tianshu-desktop`——若该 script 名不同以 package.json 实名为准）。
- repo:634 中心同步函数 input 加 `configJson?: string`，prisma update data 加列；**同步变更检测（686 行附近）仅 stepsJson**（`existing.stepsJson !== input.stepsJson` 清基线）——configJson 变更不触发清基线，注释锚明「基线绑定步骤结构，vars 类配置变更不清（EN1）」。
- protocol：按 Task 0 Step 1 定案——显式类型面则 publish/get/update 载荷类型各加 `configJson?: string`；宽类型透传则零改动（在提交信息记录定案）。

- [ ] **Step 4: 验证**

```bash
npm run prisma:generate -w apps/tianshu-desktop
npm run typecheck -w apps/tianshu-desktop
# 迁移幂等冒烟：dev 库跑两遍 ensure（第二遍 no-op）——tests/setup.ts 隔离轨道勿动，直连 dev 库验证由启动路径覆盖（npm run dev 由用户起，此处只做 typecheck+单测级验证）
npm run test:packages
```

Expected: 全绿；repo 引用 configJson 处 TS 无红

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/prisma/schema.prisma apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts \
  apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts \
  apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts \
  packages/tianshu-protocol/src/server-event.ts
git commit -m "feat(uitest): EN1 存储——testCase.configJson 三方（prisma 列+迁移 v19+repo 六字段+protocol 载荷）"
```

---

### Task 11: 桌面 replayCase 宿主接线——vars/datasets/retry/viewport/stopOnFailure

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（replayCase，551 行起；caseReplay 通道入口，846 行附近）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts`（openEphemeral 签名）
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/uitest-batch.ts` 的**调用方** `automation-runner`（executeUitestTask——仅核查 deps.replay 签名不变则零改动，Task 0 Step 3 定案）
- Test: 无 vitest 轨道（主进程文件）——`npm run typecheck -w apps/tianshu-desktop` + Task 13 E2E 覆盖

**Interfaces:**
- Consumes: Task 1 `parseCaseConfig`/`mergeVars`；Task 5 `RunTestStepsOptions.vars`；Task 7 `stopOnFailure`；Task 10 repo 的 configJson
- Produces: `replayCase(userId, caseId, opts: { triggerType?; observe?; varsOverride?: Record<string, string> })`——签名向后兼容（新增可选键）；`openEphemeral` opts 加 `viewport?: { width: number; height: number }; timezone?: string`（locale 已有，改消费优先级：configJson.locale ?? currentUitestLocale()）

**语义定案（spec EN5/EN6 的宿主实现）**：
- `configJson.datasets` 非空数组 → 循环每行一 run（`mergeVars(config.vars, datasetRow, opts.varsOverride)`）；返回摘要取**首个失败 run，无失败取首个**（聚合增强与 datasetLabel 归批 6）
- `retryCount`：单 run 执行函数外围重试循环——仅 `status==="failed"` 重试，error 不重试，轮次写进 `finishRun` 的 error 字段前缀（`[retry 第2次] ...`——无独立备注列，批内定案按此留痕）
- 执行序：`for datasetRow in datasets: for attempt in 0..retryCount: executeOnce(row)`——失败 run 的重试同样受 dataset 独立预算（每 run 全新 RUN_BUDGET_MS）

- [ ] **Step 1: 抽取执行单元**

replayCase 内层（storage 解析之后的 try 块）抽为 `executeOnce(datasetRow?: Record<string, string>): Promise<{ status; passedSteps; failedSteps; totalSteps; error }>`——现 618-660 段逻辑（makePlaywrightDriver→runTestSteps→persist→finishRun→sendScreencastFrame）原样迁入，仅两处参数化：
- `runTestSteps` opts 追加 `{ ...合并 vars: mergeVars(parseCaseConfig(row.configJson)?.vars, datasetRow, opts.varsOverride), ...(cfg?.stopOnFailure !== undefined ? { stopOnFailure: cfg.stopOnFailure } : {}) }`
- `openEphemeral` opts 追加 viewport/timezone（cfg 消费）

- [ ] **Step 2: 外围组装**

replayCase 主体改为：

```ts
const cfg = parseCaseConfig(row.configJson);
const rows = cfg?.datasets !== undefined && cfg.datasets.length > 0 ? cfg.datasets : [undefined];
const retry = cfg?.retryCount ?? 0;
let best: Summary | null = null;
for (const datasetRow of rows) {
  let datasetResult: Summary | null = null;
  for (let attempt = 0; attempt <= retry; attempt++) {
    const r = await executeOnce(datasetRow);
    if (attempt > 0 && r.error !== null) {
      r.error = `[retry 第${attempt + 1}次] ${r.error}`;
    }
    if (datasetResult === null) datasetResult = r;
    if (r.status === "failed" && attempt < retry) continue; // failed 重试（error 不进此支）
    if (r.status !== "failed" && datasetResult.status === "failed") datasetResult = r; // 重试成功覆盖首跑
    break; // 成功 / error（不重试）/ failed 重试耗尽——任一终态收口本 dataset
  }
  if (best === null) best = datasetResult;
  else if (datasetResult !== null && datasetResult.status === "failed" && best.status !== "error") {
    best = datasetResult; // 返回摘要取首个失败 run，无失败取首个（spec EN5 定案）
  }
}
return best!;
```

（`best!` 安全：rows 至少一项、attempt 至少执行一次，datasetResult 必非 null。screencast observe 只挂首个 run——observe 面只对首个 run startScreencast，后续 run 照发 runStarted/runFinished 帧不开 CDP 流。）

- [ ] **Step 3: 通道透传**

caseReplay 通道入口（846 行附近）payload 加可选 `varsOverride` 校验（`Record<string, string>` 字符串键值，非法拒收）转发 replayCase。save_case 验证重放路径（uitest-tools.ts:896）核查同构——AI save_case 若带 configJson，其验证 run 同样消费 vars/stopOnFailure（同 executeOnce 模式）。

- [ ] **Step 4: 验证**

```bash
npm run typecheck -w apps/tianshu-desktop
npm run lint
```

Expected: 全绿

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts \
  apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts \
  apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts
git commit -m "feat(uitest): EN2/EN5/EN6 replayCase 宿主——varsOverride/datasets 展开/failed 重试/viewport 注入"
```

---

### Task 12: server 侧接线——CentralTestCase 列与 executor 消费

**Files:**
- Modify: `apps/tianshu-server/prisma/schema.prisma`（CentralTestCase:602 与 CentralTestCaseVersion:625）
- Modify: `apps/tianshu-server/src/modules/automation/automation-runner.ts`（Task 0 Step 3 定位的 uitest 执行函数）
- Modify: `packages/tianshu-core/src/schedule-schema.ts`（varsOverride 挂点——仅当 Task 0 Step 3 定案需要）
- Test: `apps/tianshu-server/test/`（照既有 uitest 执行链测试形状追加）

**Interfaces:**
- Consumes: core dist（须先 `npm --prefix packages/tianshu-core run build`）；Task 11 同构语义
- Produces: server 执行链消费 configJson（vars/stopOnFailure/retry/datasets/viewport——netMocks 批 2），语义与桌面 replayCase 逐字对齐（重试留痕/dataset 返回摘要规则一致）

- [ ] **Step 1: server schema 加列 + 迁移**

两模型 `stepsJson` 行后各加 `configJson String?`（注释同桌面锚 EN1；Version 行注明「R66 全量快照含配置」）。server 迁移走 prisma migrate 体系：

```bash
cd apps/tianshu-server && npm run prisma:generate && npm run prisma:migrate -- --name uitest_config_json
```

（开发态 migrate dev 生成迁移文件入库；若 server `prisma:migrate` script 已内联封装 name 参数则按其实名。PG 变体由 `prisma/derive-pg.mjs` 派生——改完 SQLite schema 后先 derive 再 `npm run prisma:migrate:pg`，以 package.json scripts 实名为准。）

- [ ] **Step 2: executor 同构消费**

automation-runner.ts 的 uitest 执行函数（Task 0 定位）：照 Task 11 Step 1/2 模式改——parseCaseConfig → mergeVars → runTestSteps { vars, stopOnFailure } → retry 循环（failed 才重试，留痕前缀同）→ datasets 循环。**server 侧无 screencast/observe 面**，observe 分支保持现状。

- [ ] **Step 3: jest 单测**

照 server 既有 uitest 执行链测试形状（Task 0 Step 3 记录的 spec/test 文件）追加：configJson=null 现状回归、vars 注入、retryCount failed 重试一次成功、datasets 两行两 run。

- [ ] **Step 4: 验证**

```bash
npm --prefix packages/tianshu-core run build   # core dist 刷新（server 解析依赖）
cd apps/tianshu-server && npx jest test/<执行链测试文件>
```

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-server/prisma/schema.prisma apps/tianshu-server/prisma/migrations \
  apps/tianshu-server/src/modules/automation/automation-runner.ts \
  packages/tianshu-core/src/schedule-schema.ts apps/tianshu-server/test
git commit -m "feat(uitest): EN1/2/5/6 server 侧——CentralTestCase(+Version) configJson 列与 executor 同构消费"
```

---

### Task 13: E2E 真浏览器冒烟扩展

**Files:**
- Modify: `apps/tianshu-desktop/tests/e2e/<Task 0 Step 4 定位的 uitest 冒烟文件>`

**Interfaces:**
- Consumes: Task 1-11 全链（含 core dist 重建与桌面 typecheck 绿）
- Produces: 冒烟批新增六场景全绿

- [ ] **Step 1: 写六场景用例**（照该 E2E 文件既有用例的构造/启动/断言形状）

1. vars+extract 数据流：extract 页面文本 → fill 消费 `${token}`
2. loop count=3：三次子步执行断言 outcome 平铺与摘要
3. branch eq：vars 驱动 then 分支命中
4. matcher attr/enabled：真页面属性与禁用态断言
5. datasets 两行：两 run 落库、聚合 status 正确
6. retryCount=1：首跑 failed（构造瞬态失败页）次跑 passed——重试留痕断言

- [ ] **Step 2: 全量验证**

```bash
npm --prefix packages/tianshu-core run build
npm run test:packages
npm run typecheck -w apps/tianshu-desktop
npm run test:e2e:uitest
```

Expected: 全绿（E2E 真浏览器轨道；rtk 代理吞退出码风险——记忆在案，**以原生命令复核退出码**）

- [ ] **Step 3: Commit**

```bash
git add apps/tianshu-desktop/tests/e2e/
git commit -m "test(uitest): 批1 E2E 冒烟六场景——vars 数据流/loop/branch/matcher 扩充/datasets/retry"
```

---

## Self-Review 记录

- **Spec 覆盖**：EN1（Task 1/5/7/10/11/12）、EN2（Task 4/5/11/12）、EN3（Task 2/6）、EN4（Task 3/8/9）、EN5（Task 11/12）、EN6（Task 11/12）、§9 四核查（Task 0）全数有任务；EN7 schema 面含于 Task 1（执行面批 2）、EN8-EN16 归后续批 plan——与 spec 批次划分一致
- **类型一致性**：`InterpVars` 在 Task 4 定义、Task 5/6/11/12 消费同名；`UitestCaseConfig`/`parseCaseConfig` Task 1 定义、Task 10/11/12 消费；`saveStepScreenshot` 第 5 参 `occurrence` Task 6 唯一来源
- **已知边界留痕**：视觉 diff 的 `diffImageRelPathByStep` 同 index 覆盖（Task 6）；datasets 聚合返回摘要规则（Task 11）；netMock wait 批 2 前显式拒收（Task 9）
