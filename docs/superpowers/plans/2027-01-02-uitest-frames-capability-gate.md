# 混版本能力门控（带 `frames` 的用例）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 带 `frames` 的用例只交给认得 `frames` 的执行端——无头端按运行时 core 实况上报 `uitestFrames`，桌面发布口与团队面四个入口据此门控，无头端执行器在运行时 core 不认得时拒绝执行。

**Architecture:** 判据「哪一步带 `frames`」在 core 出单份 `stepsUseFrames`（桌面主进程与渲染层共用），服务端留同形副本（陈旧 dist 下不能依赖 core 的新导出）。无头端用特征探测（带 `frames` 的最小步骤过一遍本机 `parseSteps`）决定报不报能力，三上报点走同一个 `reportedCapabilities()`；执行器在 `parseSteps` 之后加一道守卫。桌面侧只读「目标服务端报没报」：发布口带 `frames` 才 `GET info` 现取，渲染层收在 `useFramesGate` 一个 hook 里。

**Tech Stack:** TypeScript、zod（core schema 既有）、NestJS（无头端）、React + React Query + react-i18next（渲染层）、Vitest / Jest。

**Spec:** [docs/superpowers/specs/2027-01-02-uitest-frames-capability-gate-design.md](../specs/2027-01-02-uitest-frames-capability-gate-design.md)（代号 FG；台账 P2-9）

## Global Constraints

- 代号 **FG**；代码注释首次引入时带主题词（如「FG 批（混版本能力门控，台账 P2-9）」）。
- 能力项是协议常量 `UITEST_FRAMES_CAPABILITY = "uitestFrames"`，**不进静态 `CAPABILITIES`**；静态清单与其既有钉测一字不动。
- 判据 `stepsUseFrames(steps: readonly unknown[]): boolean`：任一步带**非空** `frames` 数组即真（空数组 = 主 frame，不算）；块子步经 `steps` / `then` / `else` 三键下钻；**迭代不递归**；**不按 kind 区分**。
- 服务端不引入 core 的新导出（`stepsUseFrames` 在 `src/modules/team/uitest-step-features.ts` 留同形副本；探测只用早就存在的 `parseSteps`）——两处 `stepsUseFrames` 互指注释。
- 探测不成功一律按「不认得」处理：不抛、不报、首次判定时记一条 warn。宁可不报（拒发可见），不误报（假绿）。
- 桌面侧一律 fail-closed：读不到目标服务端的能力（请求失败 / 回包不成形 / 清单里没有）都按不支持处理。
- 能力判定用连接**运行时上报值**，不 import `CAPABILITIES` 常量做客户端判定；渲染层与主进程只引常量名 `UITEST_FRAMES_CAPABILITY`。
- 用户可见文案走 i18n（渲染层 `uitest:team.framesUnsupportedCases` / `framesUnsupportedDraft`，zh-CN 与 en-US 同批加）；主进程 IPC 报错沿既有先例写中文字面量；无头端文案中文字面量（automation 执行链不跟 i18n 先例）。
- 文案事实：三条文案都点名「frame 定位」「frames」；服务端那条与主进程那条点名服务端的 `@tianshu/core` 可能陈旧、要重建（`npm run sync:core`）或升级。
- 新代码遵循 CLAUDE.md：函数只做一件事、不超过 20 行；重复两次及以上抽函数；异常必须处理；文件名 kebab-case；服务端单引号、桌面双引号 + 分号；提交前对动过的文件跑 prettier + eslint。
- 在仓库根执行命令；**直接在 `main` 上提交、不切功能分支、`git add` 按路径、不推送**。不要 `git pull`。`rm -rf` 不可用（要删用 `rm -r <绝对路径>`）。查带引号的字符串用 Grep 工具或 `/usr/bin/grep`（裸 `grep` 被 rtk 接管，含双引号的模式恒不命中）。读 `apps/tianshu-server/` 下的文件优先 `sed -n` / `/usr/bin/grep`（Read 会把那边的 CLAUDE.md 拉进上下文）。
- 改了 `packages/` 之后先重建 dist 再跑服务端的门：`npm --prefix packages/tianshu-core run build`（连协议包一起出）。服务端 jest 读的是 core dist。
- 真模型一次都不调；不打印任何密钥；不动用户的真实数据库与 `%LOCALAPPDATA%\Temp\tianshu-uitest-e2e-chromium`。

## Review Focus

1. **手写 JSON 在 `goto` 上带了多余的 `frames`**（schema 不认、任何 core 都会剥）：运行时 core 认得 `frames` 时不得被拦——守卫必须先短路「运行时认不认得」再看步骤。钉在 Task 2 的 features spec（真 dist 下 `goto` 带 `frames` 的原始 JSON 不抛）。
2. **`frames: []`（= 主 frame）**：不算用到 `frames`，三端都不拦。钉在 Task 1（core）、Task 2（服务端）、Task 3（发布口）。
3. ~~**团队面某个用例详情拉不到**（刚被删 / 网络抖动）：不拦，也不吞掉后面真请求自己的错误。钉在 Task 4 的 hook 单测。~~ **执行期订正（整批终审 I-1，2027-01-02）**：404「用例已删」不拦（不吞后面真请求自己的错）；网络抖动等其余读失败与回包不成形一律按「无法确认」拦下并点名（fail-closed）——原措辞只写了「不吞错误」、没写它漏向假绿那一边。钉在 Task 4 的 hook 单测与终审修复波补的用例。
4. **发布口 `GET info` 失败或回包不成形**：拒发，错误可读（不留下半截凭据上传）。钉在 Task 3。
5. **连接还没协商出能力**（空闲连接的注册表清单是空的）：不等于不支持——发布口恒走 `GET info`，不读注册表。钉在 Task 3（注册表 `list` 在测试里根本没桩，读它即炸）。

---

### Task 1: core 判据 `stepsUseFrames` + 协议常量 `UITEST_FRAMES_CAPABILITY`

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`（`framesOf` 之后；文件头注释加一条「FG 批」）
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`
- Modify: `packages/tianshu-protocol/src/server-event.ts`（`CAPABILITIES` 的 `] as const;` 之后、`DESKTOP_CAPABILITIES` 的文档注释之前）
- Test: `apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts`

**Interfaces:**
- Produces: `import { stepsUseFrames } from "@tianshu/core"`（也在 `@tianshu/core/uitest/schema`）——`stepsUseFrames(steps: readonly unknown[]): boolean`。Task 3（主进程）与 Task 4（渲染层）消费。
- Produces: `import { UITEST_FRAMES_CAPABILITY } from "@tianshu/protocol"`——`"uitestFrames"` 字面量类型。Task 2 / 3 / 4 消费。

- [ ] **Step 1: 写失败的测试（core）**

在 `schema.test.ts` 文末加 `describe("stepsUseFrames（FG 批，混版本能力门控，台账 P2-9）")`，六条：

```ts
const FRAMES = [[{ by: "css", selector: "iframe" }]];
const act = (extra: Record<string, unknown> = {}) => ({
  kind: "act", action: "click", locators: [{ by: "css", selector: "#a" }], ...extra,
});

it("四臂带非空 frames → true；不带 → false；空数组（= 主 frame）→ false", () => {
  expect(stepsUseFrames(parseSteps(JSON.stringify([act({ frames: FRAMES })])))).toBe(true);
  // extract / expect / wait 三臂同断言（expect 带 args: { text: "x" }，wait 带 for: "selector"）
  expect(stepsUseFrames(parseSteps(JSON.stringify([act()])))).toBe(false);
  expect(stepsUseFrames(parseSteps(JSON.stringify([act({ frames: [] })])))).toBe(false);
});

it("loop 子步与 branch then / else 两臂里的步骤带 frames → true（三层嵌套也算）；同结构的块不带 → false", () => {
  const nested = [{ kind: "loop", count: 1, steps: [
    { kind: "branch", left: "x", op: "exists", then: [act({ frames: FRAMES })], else: [act()] },
  ] }];
  expect(stepsUseFrames(nested as unknown[])).toBe(true);
  expect(stepsUseFrames([{ kind: "loop", count: 1, steps: [{ kind: "branch", left: "x", op: "exists", then: [act()], else: [act()] }] }] as unknown[])).toBe(false);
});

it("原始对象也认（不依赖 schema）：JSON.parse 出来的数组同样判真；frames 不是数组 → false", () => {
  expect(stepsUseFrames(JSON.parse(JSON.stringify([act({ frames: FRAMES })])))).toBe(true);
  expect(stepsUseFrames([act({ frames: "iframe" })])).toBe(false);
});

it("不按 kind 区分：原始对象上 goto 带 frames → true；同一份经 parseSteps（goto 臂剥离）后 → false", () => {
  const raw = [{ kind: "goto", url: "/", frames: FRAMES }];
  expect(stepsUseFrames(raw)).toBe(true);
  expect(stepsUseFrames(parseSteps(JSON.stringify(raw)))).toBe(false);
});

it("深嵌套不栈溢出：两万层 loop 包裹的原始对象不抛 RangeError（迭代实现）", () => {
  let deep: unknown = act();
  for (let i = 0; i < 20_000; i++) deep = { kind: "loop", count: 1, steps: [deep] };
  expect(stepsUseFrames([deep])).toBe(false);
});

it("非对象元素与空入参 → false", () => {
  expect(stepsUseFrames([])).toBe(false);
  expect(stepsUseFrames([null, 1, "x", { frames: [] }, { steps: "nope" }])).toBe(false);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run（仓库根）：`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/schema.test.ts`
Expected: FAIL——新 describe 的六条因 `stepsUseFrames` 未导出而红（`TypeError: stepsUseFrames is not a function` 或等价）。

- [ ] **Step 3: 实现 `stepsUseFrames`**

在 `schema.ts` 的 `framesOf` 之后加导出函数（签名见 Interfaces）。做法：显式工作栈——把入参压栈，逐个弹出判「是不是对象且 `frames` 是非空数组」，不是就把 `steps` / `then` / `else` 三个键里是数组的值压回去；栈空回 `false`。文档注释写清四条口径（非空才算 / 三键下钻 / 迭代 / 不按 kind）与用途（桌面发布口、渲染层门控；服务端 `uitest-step-features.ts` 有同形副本——陈旧 dist 下不能依赖本导出，改语义时同改）。文件头注释加一行「FG 批（2027-01-02，台账 P2-9）：`stepsUseFrames`……」。

- [ ] **Step 4: 跑测试确认通过**

Run: 同 Step 2。Expected: PASS（含既有 PA 批 2 的 frames 用例零回归）。

- [ ] **Step 5: 写失败的测试（协议常量）**

`apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts`：`import` 里加 `UITEST_FRAMES_CAPABILITY`，在「CAPABILITIES 值 = …」那条之后加：

```ts
it("UITEST_FRAMES_CAPABILITY（FG 批，台账 P2-9）：值 = uitestFrames，不在静态 CAPABILITIES 里（无头端按运行时 core 实况追加），静态清单无重复项", () => {
  expect(UITEST_FRAMES_CAPABILITY).toBe("uitestFrames");
  expect(CAPABILITIES).not.toContain(UITEST_FRAMES_CAPABILITY);
  expect(new Set(CAPABILITIES).size).toBe(CAPABILITIES.length);
});
```

- [ ] **Step 6: 跑测试确认失败**

Run（`apps/tianshu-desktop`）：`npx vitest run tests/ai/console/protocol-package.test.ts`
Expected: FAIL——`UITEST_FRAMES_CAPABILITY` 未导出。

- [ ] **Step 7: 加协议常量**

`server-event.ts` 在 `CAPABILITIES` 之后加：

```ts
/** 按运行时 core 实况上报的能力项（FG 批，混版本能力门控，台账 P2-9）：
 *  **不在上方静态清单里**。uitestFrames——本机执行核心认得步骤的 frames
 *  （frame 定位）；旧 core 或陈旧的 core dist 会把 frames 静默剥掉、步骤
 *  落到主 frame，可能假绿。无头端三上报点（/info、server.connected、
 *  relay register）经同一个 reportedCapabilities() 在本机 core 认得时才
 *  追加；桌面发布口与团队面据它门控带 frames 的用例。 */
export const UITEST_FRAMES_CAPABILITY = "uitestFrames" as const;
```

- [ ] **Step 8: 跑测试确认通过 + 重建 dist**

Run: 同 Step 6。Expected: PASS。
Run（仓库根）：`npm --prefix packages/tianshu-core run build`。Expected: 退出码 0（协议包与 core 的 dist 都刷新——Task 2 的服务端读 dist）。

- [ ] **Step 9: 门**

Run（仓库根）：`npm run lint`（根 eslint 管 `packages/*`，再委托桌面端 lint）。Expected: 退出码 0（有则对动过的文件 `npx prettier --write` 后复查）。

- [ ] **Step 10: 提交**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-protocol/src/server-event.ts apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts
git commit -m "feat(uitest): core 判据 stepsUseFrames + 协议常量 uitestFrames（FG 批，台账 P2-9）"
```

---

### Task 2: 无头端上报 + 执行器守卫

**Files:**
- Create: `apps/tianshu-server/src/modules/team/uitest-step-features.ts`
- Create: `apps/tianshu-server/src/modules/info/reported-capabilities.ts`
- Modify: `apps/tianshu-server/src/modules/info/info.controller.ts`（import；`capabilities: [...CAPABILITIES]` 一处）
- Modify: `apps/tianshu-server/src/modules/event/event.controller.ts`（import；`capabilities: [...CAPABILITIES]` 一处）
- Modify: `apps/tianshu-server/src/relay/relay-client.ts`（import；`register` 帧的 `capabilities` 一处）
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（import；`runOnceLocked` 第 2 步之后加一行；头注释「执行语义」加半句）
- Test: Create `apps/tianshu-server/test/team/uitest-step-features.spec.ts`、`apps/tianshu-server/test/team/uitest-step-features-stale-core.spec.ts`
- Test: Modify `apps/tianshu-server/test/team/uitest-executor.service.spec.ts`、`apps/tianshu-server/test/modules/info.spec.ts`、`apps/tianshu-server/test/modules/session-send.spec.ts`、`apps/tianshu-server/test/relay/relay-client-renew.spec.ts`
- Test: Modify `apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`（⑤ 的 `/info` 能力检查）

**Interfaces:**
- Consumes: `UITEST_FRAMES_CAPABILITY`（Task 1）。
- Produces（`src/modules/team/uitest-step-features.ts`）:
  ```ts
  export function stepsUseFrames(steps: readonly unknown[]): boolean;
  /** 无状态：每次拿探针步骤过一遍本机 parseSteps（不缓存——一次微型解析，换掉一个模块级变量） */
  export function runtimeCoreKeepsFrames(): boolean;
  /** 启动自检的 warn 文案（运行时 core 不认得 frames） */
  export const UITEST_FRAMES_STALE_CORE_MESSAGE: string;
  /** 拒绝执行的 Error 文案 */
  export const UITEST_FRAMES_UNSUPPORTED_MESSAGE: string;
  export function warnIfRuntimeCoreStale(logger: { warn(message: string): void }): void;
  export function assertRunnableOnThisRuntime(stepsJson: string): void;
  ```
- Produces（`src/modules/info/reported-capabilities.ts`）: `export function reportedCapabilities(): string[]`——静态 `CAPABILITIES` 之后、运行时 core 认得时追加 `UITEST_FRAMES_CAPABILITY`。它 import 的是 `uitest-step-features`（不引控制器，无环——`relay-client.ts` 本就引 `info.controller` 的 `instanceId`）。

- [ ] **Step 1: 写失败的测试（副本语义 + 真 dist 上报）**

`test/team/uitest-step-features.spec.ts`（读真 core dist，不 mock）：

```ts
describe('uitest-step-features（FG 批，混版本能力门控，台账 P2-9）', () => {
  it('stepsUseFrames 副本：四臂带非空 frames → true；空数组 / 不带 → false；块两臂嵌套 → true', …);
  it('不按 kind 区分：原始对象上 goto 带 frames → true', …);
  it('深嵌套两万层不抛 RangeError（迭代实现，与 core 同款）', …);
  it('真 core dist：runtimeCoreKeepsFrames() 为 true——探针步骤的 frames 保住了', () => {
    expect(runtimeCoreKeepsFrames()).toBe(true);
  });
  it('真 core dist：启动自检不告警', () => {
    const logger = { warn: jest.fn() };
    warnIfRuntimeCoreStale(logger);
    expect(logger.warn).not.toHaveBeenCalled();
  });
  it('真 core dist：reportedCapabilities() = 静态清单 + uitestFrames（静态部分逐项相等、无重复）', () => {
    const reported = reportedCapabilities();
    expect(reported).toEqual([...CAPABILITIES, UITEST_FRAMES_CAPABILITY]);
    expect(new Set(reported).size).toBe(reported.length);
  });
  it('真 core dist：守卫不拦——带 frames 的、goto 多带 frames 的、不带 frames 的原始 JSON 都不抛', () => {
    expect(() => assertRunnableOnThisRuntime(framesCaseJson())).not.toThrow();
    expect(() => assertRunnableOnThisRuntime(JSON.stringify([{ kind: 'goto', url: '/', frames: [[{ by: 'css', selector: 'iframe' }]] }]))).not.toThrow();
    expect(() => assertRunnableOnThisRuntime(happyJson())).not.toThrow();
  });
  it('两条文案都点名 frame 定位 / frames / @tianshu/core / npm run sync:core；自检那条还点名 uitestFrames', () => {
    for (const message of [UITEST_FRAMES_UNSUPPORTED_MESSAGE, UITEST_FRAMES_STALE_CORE_MESSAGE]) {
      expect(message).toContain('frame 定位');
      expect(message).toContain('@tianshu/core');
      expect(message).toContain('npm run sync:core');
    }
    expect(UITEST_FRAMES_STALE_CORE_MESSAGE).toContain('uitestFrames');
  });
});
```

- [ ] **Step 2: 写失败的测试（陈旧 core 形态）**

`test/team/uitest-step-features-stale-core.spec.ts`——文件级把 `parseSteps` 换成「校验照旧、产物剥掉每一步的 `frames`（含块子步）」的 `jest.fn`，模拟陈旧 core dist：

```ts
jest.mock('@tianshu/core', () => {
  const actual = jest.requireActual<typeof import('@tianshu/core')>('@tianshu/core');
  const strip = (steps: unknown[]): unknown[] => (steps as Array<Record<string, unknown>>).map((step) => {
    const { frames: _frames, ...rest } = step;
    void _frames;
    return {
      ...rest,
      ...(Array.isArray(rest.steps) ? { steps: strip(rest.steps) } : {}),
      ...(Array.isArray(rest.then) ? { then: strip(rest.then) } : {}),
      ...(Array.isArray(rest.else) ? { else: strip(rest.else) } : {}),
    };
  });
  return { ...actual, parseSteps: jest.fn((json: string) => strip(actual.parseSteps(json) as unknown[])) };
});
```

测试文件里 `import { parseSteps } from '@tianshu/core'` 拿到的就是这个 `jest.fn`（`parseSteps as jest.MockedFunction<typeof parseSteps>`）。探测与守卫都无状态，用例相互独立、不分先后，五条：

1. 「不报：`reportedCapabilities()` 恰等于 `[...CAPABILITIES]`（不含 `uitestFrames`）」
2. 「守卫：带 `frames` 的 JSON 抛 `UITEST_FRAMES_UNSUPPORTED_MESSAGE`；`goto` 多带 `frames` 的也抛（保守）；`frames: []` 的、不带 `frames` 的、非法 JSON 的都不抛」
3. 「`runtimeCoreKeepsFrames()` 回 `false`（探针步骤的 frames 被剥）」
4. 「探针解析抛错 → 按不认得处理：不抛、回 `false`」——`parseStepsMock.mockImplementationOnce(() => { throw new Error('schema 变了'); })` 后调 `runtimeCoreKeepsFrames()`。
5. 「启动自检：`warnIfRuntimeCoreStale(logger)` 记一条 warn，文案 = `UITEST_FRAMES_STALE_CORE_MESSAGE`（含 `uitestFrames` 与 `npm run sync:core`）」——传一个 `{ warn: jest.fn() }`。

- [ ] **Step 3: 写失败的测试（执行器接线 + 三上报点）**

- `test/team/uitest-executor.service.spec.ts` 在「凭据解封失败硬失败」那条之后加 `describe('混版本守卫（FG 批，台账 P2-9）')` 三条。守卫的判定逻辑在上一份 spec 里钉，这里只钉接线——对模块导出打桩：
  1. 「守卫上抛 → 不落 run 行、不起浏览器、不上传凭据」：`jest.spyOn(stepFeatures, 'assertRunnableOnThisRuntime').mockImplementation(() => { throw new Error(UITEST_FRAMES_UNSUPPORTED_MESSAGE); })`；`insertCase({ stepsJson: 带 frames 的 act 步 })`；`service = buildService()`；`await expect(service.runOnce({ centralCaseId, triggeredByMemberId: 'member-1', triggerType: 'schedule' })).rejects.toThrow(UITEST_FRAMES_UNSUPPORTED_MESSAGE)`；`expect(createSpy).not.toHaveBeenCalled()`；`expect(launchCalls).toHaveLength(0)`；`expect(await repo.listRuns(caseId)).toEqual([])`。
  2. 「守卫放行时不多拦」：同一份桩不抛（`mockImplementation(() => undefined)`）；`insertCase()`（全绿步骤）；`runOnce` 正常 resolve，`repo.listRuns` 一行且 `status: 'passed'`。
  3. 「启动自检接线：`onModuleInit` 调一次 `warnIfRuntimeCoreStale`」：`jest.spyOn(stepFeatures, 'warnIfRuntimeCoreStale').mockImplementation(() => undefined)`；`service = buildService()`；`await service.onModuleInit()`（既有「onModuleInit failStaleRunning 启动扫行」那条的操作路径）；`expect(warnSpy).toHaveBeenCalledTimes(1)`。
  
  三条都不留桩到下一条（既有 `afterEach` 已 `jest.restoreAllMocks()`）。对模块导出打桩的写法：`import * as stepFeatures from 'src/modules/team/uitest-step-features';` 后 `jest.spyOn(stepFeatures, 'assertRunnableOnThisRuntime')`——TS 若报只读属性，就把命名空间对象先断言成 `{ assertRunnableOnThisRuntime: typeof stepFeatures.assertRunnableOnThisRuntime; warnIfRuntimeCoreStale: typeof stepFeatures.warnIfRuntimeCoreStale }` 再 spy；以服务端 eslint 放行为准。
- `test/modules/info.spec.ts` 与 `test/modules/session-send.spec.ts`：`toEqual([...CAPABILITIES])` 两处改成 `toEqual(reportedCapabilities())` 并各加一行 `expect(...).toContain(UITEST_FRAMES_CAPABILITY)`；注释点明「FG 批：静态清单 + 运行时 core 自报项」。
- `test/relay/relay-client-renew.spec.ts`：在既有取 `auth` 帧的断言旁加一条——首个连接的 `register` 帧 `capabilities` 含 `UITEST_FRAMES_CAPABILITY`（观测桩的 `waitForFrame` / `frames.find` 取帧；`TestFrame` 类型里 `register` 的 `capabilities` 若未声明则补成可选 `string[]`）。

- [ ] **Step 4: 跑测试确认失败**

Run（`apps/tianshu-server`）：`npx jest test/team/uitest-step-features.spec.ts test/team/uitest-step-features-stale-core.spec.ts test/team/uitest-executor.service.spec.ts test/modules/info.spec.ts test/modules/session-send.spec.ts test/relay/relay-client-renew.spec.ts`
Expected: 两份新 spec 因模块不存在而红；`info` / `session-send` / `relay-client-renew` 的新断言红（实报清单里还没有 `uitestFrames`）；执行器三条红（守卫与自检都未接线）。

- [ ] **Step 5: 实现 `uitest-step-features.ts`**

六个导出（签名见 Interfaces；无模块级可变状态）。探针步骤：

```ts
const FRAMES_PROBE_STEPS_JSON = JSON.stringify([
  { kind: 'act', action: 'click', locators: [{ by: 'css', selector: '#a' }], frames: [[{ by: 'css', selector: 'iframe' }]] },
]);
```

- `runtimeCoreKeepsFrames()`：`try { return stepsUseFrames(parseSteps(FRAMES_PROBE_STEPS_JSON) as unknown[]); } catch { return false; }`——探针被 schema 拒收、`frames` 被剥，一律按不认得。
- `warnIfRuntimeCoreStale(logger)`：不认得时 `logger.warn(UITEST_FRAMES_STALE_CORE_MESSAGE)`。
- `assertRunnableOnThisRuntime(stepsJson)`：认得即返回；否则 `JSON.parse` 入参（抛错直接返回——解析已由 `parseSteps` 把关，守卫自兜不抛），非数组直接返回，`stepsUseFrames` 为真即 `throw new Error(UITEST_FRAMES_UNSUPPORTED_MESSAGE)`。
- 文案两条：`UITEST_FRAMES_STALE_CORE_MESSAGE` = `'服务端运行时的 @tianshu/core 不认得步骤的 frames（frame 定位）——不上报 uitestFrames，带 frames 的用例将被拒绝执行；请重建 core（npm run sync:core）或升级服务端'`；`UITEST_FRAMES_UNSUPPORTED_MESSAGE` = `'uitest 用例步骤带 frames（frame 定位），但服务端运行时的 @tianshu/core 不认得它（构建产物陈旧）——已拒绝执行；请重建 core（npm run sync:core）或升级服务端'`。
- 文件头注释写明与 core `uitest/schema.ts` 的 `stepsUseFrames` 是同形副本及原因。

- [ ] **Step 6: 实现 `reported-capabilities.ts` 并接三上报点 + 执行器**

- `reportedCapabilities(): string[]` → `[...CAPABILITIES, ...(runtimeCoreKeepsFrames() ? [UITEST_FRAMES_CAPABILITY] : [])]`。
- `info.controller.ts` / `event.controller.ts` / `relay-client.ts`：`[...CAPABILITIES]` 改 `reportedCapabilities()`，import 换掉不再使用的 `CAPABILITIES`（`relay-client.ts` 里 `type ServerEvent` 等 type import 留着）。
- `uitest-executor.service.ts`：`runOnceLocked` 里 `const steps = parseSteps(kase.stepsJson);` 之后加 `assertRunnableOnThisRuntime(kase.stepsJson);` 与两行注释（混版本守卫；调度批落 error 项、手动运行记 warn——现款上抛面）；`onModuleInit()` 第一句加 `warnIfRuntimeCoreStale(this.logger);` 与一行注释（启动自检——只说一次，上报与拒绝执行都不再逐次告警）；头注释「执行语义」在「parseSteps（快照内容坏上抛，不落行…）」后补半句、「onModuleInit 启动装配」处补「运行时 core 自检」。

- [ ] **Step 7: 跑测试确认通过**

Run: 同 Step 4。Expected: 全绿。

- [ ] **Step 8: 服务端 E2E 钉 `/info` 带该项**

`apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts` ⑤ 段落里 teamVault 那个 `if (!infoVData?.capabilities?.includes("teamVault")) { fail(...) }` 之后加同形的 fail-only 检查（不新增 pass，断言组数不变）：缺 `uitestFrames` 时 `fail(\`${label} ⑤ /info capabilities（uitestFrames）\`, ...)`，注释写明「FG 批：无头端按运行时 core 实况追加——一致构建必报；不报即 core dist 陈旧」。

Run（仓库根；脚本开头自己 `build` tianshu-server，别带 `TIANSHU_E2E_SKIP_BUILD`）：`UITEST_BROWSER_PATH="C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe" npm run test:e2e:server`
Expected: `结果汇总：N/N 断言组通过`，N 与改前相同（改前先跑一遍取基线）；⑥-b 带 `frames` 的用例经服务端执行链照常 passed（守卫在一致构建下不误拦）。整个 E2E 约 2–3 分钟，放后台跑、日志落 `.superpowers/sdd/` 下本计划的目录再看结尾。

- [ ] **Step 9: 门**

Run（`apps/tianshu-server`）：`npx tsc --noEmit -p tsconfig.json`、`npx eslint src/modules/team/uitest-step-features.ts src/modules/info/reported-capabilities.ts src/modules/info/info.controller.ts src/modules/event/event.controller.ts src/relay/relay-client.ts src/modules/team/uitest-executor.service.ts test/team/uitest-step-features.spec.ts test/team/uitest-step-features-stale-core.spec.ts test/team/uitest-executor.service.spec.ts test/modules/info.spec.ts test/modules/session-send.spec.ts test/relay/relay-client-renew.spec.ts`。Expected: 退出码 0。
Run（`apps/tianshu-desktop`）：`npx eslint tests/ai/console/e2e-smoke.ts`。

- [ ] **Step 10: 提交**

```bash
git add apps/tianshu-server/src/modules/team/uitest-step-features.ts apps/tianshu-server/src/modules/info/reported-capabilities.ts apps/tianshu-server/src/modules/info/info.controller.ts apps/tianshu-server/src/modules/event/event.controller.ts apps/tianshu-server/src/relay/relay-client.ts apps/tianshu-server/src/modules/team/uitest-executor.service.ts apps/tianshu-server/test/team/uitest-step-features.spec.ts apps/tianshu-server/test/team/uitest-step-features-stale-core.spec.ts apps/tianshu-server/test/team/uitest-executor.service.spec.ts apps/tianshu-server/test/modules/info.spec.ts apps/tianshu-server/test/modules/session-send.spec.ts apps/tianshu-server/test/relay/relay-client-renew.spec.ts apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts
git commit -m "feat(server): 无头端按运行时 core 实况上报 uitestFrames + 执行器混版本守卫（FG 批，台账 P2-9）"
```

---

### Task 3: 桌面发布口门控

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（`@tianshu/core` 的 import 加 `stepsUseFrames`；`@tianshu/protocol` 的 import 加 `UITEST_FRAMES_CAPABILITY`；`requireCentralData` 之后加助手；`uitest:casePublishToTeam` 里 AJ30 导出闸之后加一次调用，处理体文档注释补一句）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc-central.test.ts`

**Interfaces:**
- Consumes: `stepsUseFrames`、`UITEST_FRAMES_CAPABILITY`（Task 1）；既有 `ConnectionRegistry.request`、`ENDPOINTS.info`、`requireCentralData`（模块内助手，第一个参数是 `registry`——与 `alignTeamCredential` 同形）。
- Produces（模块内助手，不导出）: `async function assertTargetKeepsFrames(registry: ConnectionRegistry, connId: string): Promise<void>`——`GET info` 现取能力，缺 `uitestFrames` / 请求失败 / 回包不成形一律抛。

- [ ] **Step 1: 写失败的测试**

`tests/uitest/uitest-ipc-central.test.ts` 在「发布编排」describe 里加四条（夹具：`makeCaseRow`、`OK_ENVELOPE`、`FAIL_ENVELOPE`、`remoteRequest` 均文件内既有；带 `frames` 的步骤用 `[{"kind":"goto","url":"/"},{"kind":"act","action":"click","locators":[{"by":"css","selector":"#a"}],"frames":[[{"by":"css","selector":"iframe"}]]}]`）：

1. 「带 frames + 服务端没上报 uitestFrames → 拒发：只发了一次 GET info，零凭据上传、零发布、本地不写」——`makeCaseRow({ stepsJson: 带 frames, credentialId: 66 })`；`remoteRequest.mockResolvedValue(OK_ENVELOPE({ capabilities: ["chat", "caseLibrary"] }))`；`rejects.toThrow("当前服务端不支持 frame 定位")`；`remoteRequest` 恰一次且实参 `["c1", "GET", "info"]`；`prismaStub.testCase.update` 未被调。
2. 「带 frames + 服务端上报了 → 照发：GET info 先于发布」——`mockResolvedValueOnce(OK_ENVELOPE({ capabilities: ["uitestFrames"] })).mockResolvedValueOnce(OK_ENVELOPE({ id: "ct-1", version: 1 }))`；`prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ centralId: "ct-1" }))`；结果 `{ centralId: "ct-1", version: 1 }`；`remoteRequest.mock.calls.map((c) => c[2])` 等于 `["info", "case-library/publish"]`。
3. 「frames 空数组 / 不带 frames → 不发 GET info」——`makeCaseRow({ stepsJson: '[{"kind":"act","action":"click","locators":[{"by":"css","selector":"#a"}],"frames":[]}]' })` 与缺省行各跑一次，两次的 `remoteRequest.mock.calls.map((c) => c[2])` 都只有 `"case-library/publish"`。
4. 「GET info 失败或回包不成形 → 同样拒发（fail-closed）」——`mockResolvedValueOnce(OK_ENVELOPE({}))` → `rejects.toThrow("当前服务端不支持 frame 定位")`；`mockRejectedValueOnce(new Error("ECONNREFUSED"))` → `rejects.toThrow("ECONNREFUSED")`；两次都没有发布调用。

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-desktop`）：`npx vitest run tests/uitest/uitest-ipc-central.test.ts`
Expected: 第 1、4 条红（守卫未接线时照发）；第 2 条红在调用序列（没有 `info`）；第 3 条绿（它钉的是「不多发请求」，接线后才成为约束）。

- [ ] **Step 3: 实现门控**

`uitest-ipc.ts`：
- 助手 `assertTargetKeepsFrames(registry, connId)`（放在 `requireCentralData` 之后）：`requireCentralData<{ capabilities?: unknown }>(await registry.request(connId, "GET", ENDPOINTS.info), "能力协商")` 取回包；`Array.isArray(info.capabilities) && info.capabilities.includes(UITEST_FRAMES_CAPABILITY)` 不成立即 `throw new Error("当前服务端不支持 frame 定位（步骤的 frames）——请先升级服务端（或重建其 @tianshu/core）再发布这个用例")`。文档注释写清为什么现取不读注册表（直连传输的能力清单来自后台 SSE 首帧，空闲连接可能还是空的）与 fail-closed。
- `uitest:casePublishToTeam`：`const gateError = aiPromptGate(gateSteps); if (gateError !== null) throw new Error(gateError);` 之后、`let credentialRef` 之前加 `if (stepsUseFrames(gateSteps)) await assertTargetKeepsFrames(registry, connId);` 与注释（放在凭据上传之前——拒发不留孤儿凭据 blob）。处理体上方的文档注释「发布（R61/R85 三态）」那句里补「→ FG 批混版本门控（带 frames 才 GET info）」。

- [ ] **Step 4: 跑测试确认通过**

Run: 同 Step 2；另跑 `npx vitest run tests/uitest/uitest-ipc-vault.test.ts`（凭据携带面的既有用例零回归）。Expected: 全绿。

- [ ] **Step 5: 门**

Run（仓库根）：`npm run typecheck`、`npm run lint`。Expected: 退出码 0。
Run（仓库根）：`npm run test:e2e:uitest`。Expected: `结果汇总：82/82 断言组通过`——`uitest-ipc.ts` 在冒烟的运行时闭包里，新导入的 `stepsUseFrames` 由 core shim（拷贝的 `schema.ts` 经 `export *`）提供；`tests/ai/uitest/e2e-uitest-graph.test.ts` 的模块图守卫一并通过。

- [ ] **Step 6: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/tests/uitest/uitest-ipc-central.test.ts
git commit -m "feat(uitest): 发布口混版本门控——带 frames 的用例只发给上报 uitestFrames 的服务端（FG 批，台账 P2-9）"
```

---

### Task 4: 桌面团队面四入口门控（渲染层）

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-frames-gate.ts`
- Test: Create `apps/tianshu-desktop/tests/uitest/use-frames-gate.test.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx`（import；`framesCapable` 派生量；下传 `CentralCaseRow` / `CentralCaseDetailSection` → `CentralCaseEditor` / `TeamRunPanel`；`CentralCaseRow.handleCaseRun` 与 `CentralCaseEditor.handleSave` 各加一次调用；头注释补一条）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamRunPanel.tsx`（`framesCapable` prop；下传 `ScheduleCreateDialog` / `ScheduleRow`；`handleCreate` 与 `handleRunNow` 各加一次调用；`runAction` 认 `false` 返回值；头注释补一条）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json`、`apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json`（`team` 组两个键）
- Test: Modify `apps/tianshu-desktop/tests/uitest/team-run-panel.test.tsx`、`apps/tianshu-desktop/tests/uitest/team-library-panel.test.tsx`

**Interfaces:**
- Consumes: `stepsUseFrames`（`@tianshu/core/uitest/schema`——渲染层按子路径导入的既有写法）、`UITEST_FRAMES_CAPABILITY`、`CaseLibraryApi.get(id, connId)` → `CentralCaseDetail { stepsJson: string; name: string; … }`。
- Produces:
  ```ts
  export function useFramesGate(connId: string, framesCapable: boolean): {
    /** 这批中心用例当前服务端跑不了（有用到 frames 的）→ 弹 toast、回 false */
    allowsCentralCases(ids: readonly string[], nameOf?: (id: string) => string): Promise<boolean>;
    /** 这份步骤草稿当前服务端存不了 → 弹 toast、回 false */
    allowsSteps(steps: readonly unknown[]): boolean;
  };
  ```
- i18n：`uitest:team.framesUnsupportedCases`（zh-CN「当前服务端不支持 frame 定位（frames），这些用例用到了它：{{names}}。请先升级服务端再试」/ en-US "This server does not support frame locators (frames), which these cases use: {{names}}. Upgrade the server first."）、`uitest:team.framesUnsupportedDraft`（zh-CN「当前服务端不支持 frame 定位（frames），这份步骤用到了它——请先升级服务端再保存」/ en-US "This server does not support frame locators (frames), which these steps use. Upgrade the server before saving."）。

- [ ] **Step 1: 写失败的测试（hook）**

`tests/uitest/use-frames-gate.test.tsx`（`// @vitest-environment jsdom`；`renderHook` 来自 `@testing-library/react`；`vi.mock` `case-library.api` 的 `get` 与 `sonner` 的 `toast`——team-run-panel.test 先例；import `"../../src-react/i18n"`）：

1. 「framesCapable 为真：allowsCentralCases 回 true 且零详情请求、allowsSteps 对带 frames 的草稿回 true」
2. 「framesCapable 为假：所选用例的原始 stepsJson 带 frames → 回 false + toast.error 一次，文案含用例名与「不支持 frame 定位」；`CaseLibraryApi.get` 按 (id, connId) 各调一次」
3. 「framesCapable 为假：都不带 frames → 回 true、零 toast」（含 `frames: []` 的详情）
4. 「某个详情拉不到（get reject）→ 跳过不拦：其余不带 frames 时回 true、零 toast」
5. 「nameOf 兜底：详情 name 为空串时用 nameOf 的结果」
6. 「allowsSteps：framesCapable 为假 + 草稿带 frames（含 loop 子步里带）→ 回 false + toast.error 文案含「请先升级服务端再保存」；不带 → true」
7. 「en-US 也有这两个键」（`import enUS from "../../src-react/i18n/locales/en-US/uitest.json"`，断言 `enUS.team` 有 `framesUnsupportedCases` 与 `framesUnsupportedDraft`——仓库没有键集一致性的专项测试，这一条兜住漏翻）

- [ ] **Step 2: 跑测试确认失败**

Run（`apps/tianshu-desktop`）：`npx vitest run tests/uitest/use-frames-gate.test.tsx`
Expected: FAIL——模块不存在。

- [ ] **Step 3: 实现 hook**

hook 本体只做装配（拿 `t`、组两个回调用 `useCallback` 包起来）；收集逻辑抽成模块级导出的纯函数，单测直接打它：

```ts
/** 这批中心用例里原始 stepsJson 带 frames 的——名字按 detail.name → nameOf(id) → id 兜底；
 *  详情拉不到的跳过不拦（后面的真请求会报它自己的错） */
export async function collectFramesBlockedCases(
  connId: string,
  ids: readonly string[],
  nameOf?: (id: string) => string,
): Promise<string[]>;
```

`collectFramesBlockedCases`：`Promise.allSettled(ids.map((id) => CaseLibraryApi.get(id, connId)))`，只看 fulfilled，`jsonUsesFrames(detail.stepsJson)` 为真的收集名字。`jsonUsesFrames(json)` 是文件内小助手：`JSON.parse` 抛错回 `false`，非数组回 `false`，否则 `stepsUseFrames(raw)`。`allowsCentralCases`：`framesCapable || ids.length === 0` 回 `true`，否则调 `collectFramesBlockedCases`，空回 `true`，非空 `toast.error(t("uitest:team.framesUnsupportedCases", { names: blocked.join("、") }))` 回 `false`。`allowsSteps`：`framesCapable || !stepsUseFrames(steps)` 回 `true`，否则 toast + 回 `false`。`useCallback` 的依赖带 `t`。头注释写清四个入口与「只在缺能力时才查」。

- [ ] **Step 4: 跑测试确认通过**

Run: 同 Step 2。Expected: PASS。

- [ ] **Step 5: 写失败的测试（四个入口）**

- `tests/uitest/team-run-panel.test.tsx`：`conn()` 夹具的 `capabilities` 加 `"uitestFrames"`（既有用例因此零详情请求）；新增 `describe("混版本门控（FG 批，台账 P2-9）——连接没上报 uitestFrames")` 四条：
  1. 「新建调度：所选用例带 frames → scheduleCreate 零调用 + toast.error 含用例名」——`conn({ capabilities: ["chat", "team", "caseLibrary", "uitestRun"] })`；`CaseLibraryApi.list` 回 `[centralCase({ id: "cc-1", name: "内嵌页登录" })]`；`CaseLibraryApi.get` 回 `centralDetail({ id: "cc-1", name: "内嵌页登录", stepsJson: 带 frames 的 act 步 })`；按既有「新建对话框」用例的操作填名字、勾选用例、点「创建」；断言 `UitestRunApi.scheduleCreate` 未被调、`toast.error` 被调且参数含「内嵌页登录」与「不支持 frame 定位」、对话框没关（`team-schedule-dialog` 仍在）。
  2. 「新建调度：连接上报了 uitestFrames → 照常创建，CaseLibraryApi.get 零调用」——缺省夹具；断言 `scheduleCreate` 被调一次、`get` 未被调。
  3. 「立即运行：调度目标用例带 frames → scheduleRunNow 零调用、无成功 toast、toast.error 含用例名」——`scheduleRow({ centralCaseIds: ["cc-1"] })`，owner；点「立即运行」；断言如题（`toast.success` 未被调）。
  4. 「立即运行：目标用例不带 frames → 照常受理 + 成功 toast」（不多拦）。
- `tests/uitest/team-library-panel.test.tsx`：`conn()` 夹具的 `capabilities` 加 `"uitestFrames"`；新增 `describe("混版本门控（FG 批，台账 P2-9）")` 三条（用 `conn({ capabilities: ["chat", "team", "caseLibrary"] })` 与带 `"uitestRun"` 的变体）：
  1. 「用例行『运行』：用例带 frames → caseRun 零调用 + toast.error 含用例名」
  2. 「团队区编辑保存：草稿带 frames → update 未被调 + toast.error 含『请先升级服务端再保存』、仍在编辑态」——详情 `stepsJson` 带 frames 的 act 步，进编辑直接点保存（既有「表单模式改步骤 → 保存」用例的操作路径）。
  3. 「连接上报了 uitestFrames：草稿带 frames 照常发出 update」（不多拦）。

- [ ] **Step 6: 跑测试确认失败**

Run（`apps/tianshu-desktop`）：`npx vitest run tests/uitest/team-run-panel.test.tsx tests/uitest/team-library-panel.test.tsx`
Expected: 新 describe 的「拦下」各条红（未被拦）；「不多拦」各条绿或红在夹具（`uitestFrames` 尚未被消费）。

- [ ] **Step 7: 接四个入口**

- `TeamLibraryPanel.tsx`：`import { UITEST_FRAMES_CAPABILITY } from "@tianshu/protocol";`、`import { useFramesGate } from "../hooks/use-frames-gate";`；能力判定处（`runCapable` 之后）加 `const framesCapable = connected && (selectedConn?.capabilities ?? []).includes(UITEST_FRAMES_CAPABILITY);`；`CentralCaseRow` 与 `TeamRunPanel` 的 JSX 各加 `framesCapable={framesCapable}`，`CentralCaseDetailSection` 加同名 prop 并透传给 `CentralCaseEditor`。`CentralCaseRow` / `CentralCaseEditor` 各加 `framesCapable: boolean` prop 与 `const framesGate = useFramesGate(connId, framesCapable);`。
- `CentralCaseRow.handleCaseRun`：`setRunning(true)` 之后、`caseRun` 之前 `if (!(await framesGate.allowsCentralCases([row.id], () => row.name))) return;`。
- `CentralCaseEditor.handleSave`：`stepsDraftError` 那道闸之后、`setSaving(true)` 之前 `if (!framesGate.allowsSteps(draftSteps)) return;`。
- `TeamRunPanel.tsx`：默认导出加 `framesCapable: boolean` prop；`ScheduleCreateDialog` 与 `ScheduleRow` 各加该 prop 与 hook。`ScheduleCreateDialog.handleCreate` 的 `try` 里第一句 `if (!(await framesGate.allowsCentralCases(selectedIds, (id) => cases.find((c) => c.id === id)?.name ?? id))) return;`。`ScheduleRow`：`runAction` 的 `action` 返回类型放宽为 `Promise<boolean | void>`，返回 `false` 时不弹成功 toast、不失效、原样回 `false`；`handleRunNow` 的 action 第一句 `if (!(await framesGate.allowsCentralCases(row.centralCaseIds))) return false;`。
- 两个文件的头注释各补一条（FG 批：连接没上报 `uitestFrames` 时的入口清单）。
- i18n 两个 JSON 的 `team` 组加两个键（文案见 Interfaces）。

- [ ] **Step 8: 跑测试确认通过**

Run: 同 Step 6，外加 `npx vitest run tests/uitest/use-frames-gate.test.tsx tests/uitest/case-list-central.test.tsx`（发布入口所在的用例列表测试零回归）。Expected: 全绿。

- [ ] **Step 9: 门**

Run（仓库根）：`npm run typecheck`、`npm run lint`。Expected: 退出码 0（i18n 两个键的 en-US 在场由 hook 单测第 7 条钉）。

- [ ] **Step 10: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/hooks/use-frames-gate.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamRunPanel.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/use-frames-gate.test.tsx apps/tianshu-desktop/tests/uitest/team-run-panel.test.tsx apps/tianshu-desktop/tests/uitest/team-library-panel.test.tsx
git commit -m "feat(uitest): 团队面四入口混版本门控——新建调度 / 立即运行 / 单用例运行 / 团队区步骤保存（FG 批，台账 P2-9）"
```

---

## 执行方式

- 四个任务顺序做：一个实现者一个任务，每个任务过一次任务评审（规格符合 + 质量），全部完成后整批终审（最强模型）、至多一次修复波、范围化复审。
- 实现者与评审用 opus（sonnet 在本机 403）；终审用 fable。
- 收尾文档（台账 P2-9 关账与规则入册、`docs/update-log.md`、CLAUDE.md 的 console 条目、spec 代号索引、本 spec 的 §8、本计划末尾的执行期勘误与人眼清单）由控制者以一次文档提交收尾。
- 门（终树）：根 `typecheck` / `lint` / `check:drift`；服务端 `tsc` + eslint + 动过的 spec；`npm run test:e2e:server`、`npm run test:e2e:uitest`、`npm run test:e2e:relayE2E`。移动端零改动（协议常量纯增量），不跑它的门。

---

## 执行期勘误（2027-01-02）

- **预检（派 Task 1 之前）**：
  - 初稿的 `runtimeCoreKeepsFrames()` 是「模块级记忆 + 首次判定时告警」——与 CLAUDE.md「变量作用域最小化」和用例间耦合（记忆让用例必须分先后）两面相抵，改为无状态探测 + 执行器 `onModuleInit` 的启动自检（裁定 2）；设计 §4.2 / §5.3 与本计划的 Task 2 同步改。
  - Task 2 Step 4 的 jest 命令里文件名笔误（`uitest-executor.service.service.spec.ts`）已订正。
  - 对照真树核过五处：Task 1 的 lint 改为根 `npm run lint`（根 eslint 忽略 `apps`，但委托桌面端 lint）；Task 3 的助手签名改为 `assertTargetKeepsFrames(registry, connId)`（IPC 处理器拿到的 `registry` 是入参，先例 `alignTeamCredential`）；Task 2 Step 8 写明 E2E 脚本自己 build 服务端（不要设 `TIANSHU_E2E_SKIP_BUILD`）；Task 4 Step 9 原写的不存在的 `tests/uitest/i18n` 测试换成 hook 用例第 7 条（en-US 两键在场）；hook 的收集逻辑抽成纯函数以守 20 行。
- **Review Focus 3 的订正**（整批终审 I-1，见上该行）：给失败路径定「不拦」时必须写明它漏向哪一边（假绿还是假红）——本批这条只写了「不吞错误」，漏向的恰是假绿。
- **实现期与计划的有意出入**（均经任务评审）：
  - Task 1：`stepsUseFrames` 用显式工作栈、子步逐个压栈（原始 JSON 的子步数不受 `MAX_STEPS` 约束，展开实参过万会 RangeError）；对非数组入参抛 `TypeError`（三处调用方都到不了非数组入参）。
  - Task 2：执行器用例 1 多钉「不解封凭据」（`vaultGet` 未调用）；文案断言扩成两条文案都验。
  - Task 3：`GET info` 请求失败原样透传底层错误（与同文件既有口径一致，记台账 P3-280）；修复波里探测改非粘性并拆出 `fetchRuntimeCapabilities`。
  - Task 4：i18n 两键提前到实现 hook 时加；`centralDetail({ …, stepsJson })` 的夹具缺省值盖过字面写法，照既有先例在外层覆盖；`handleCreate` 的 `nameOf` 绑成组件内 const；`team-library-panel.test.tsx` 的 `uitest-run.api` 替身补 `caseRun: vi.fn()`（类展开不拷静态方法）；修复波里 `collectFramesBlockedCases` 改名 `judgeCentralCases` 并回判别联合，hook 拆成两个小 hook + 装配。
- **任务书小错**：修复波任务书把 `tests/uitest/uitest-ipc-vault.test.ts` 写成了 `.test.tsx`（vitest 对不存在的路径静默少跑），实现者按真名跑了。
- **流程**：四个任务各一轮实现 + 一轮任务评审即过；终审一轮 → 修复波一轮 → 复审一轮；门见 spec §8.4。

## 人眼清单（本机验不了或只过了自动化）

1. **真混版本**（需要一份 2026-12-10 之前的 core dist 或一个旧服务端构建，本机都没有）：陈旧 dist 的服务端启动日志里有指向重建 core 的 warn、`/info` 不带 `uitestFrames`、调度到期时带 `frames` 的用例落 `error` 项；新桌面对它发布带 `frames` 的用例被拒、四个入口的 toast 点名。
2. **一致构建**：新桌面经直连与中继各发布一个带 `frames` 的用例到新服务端，应照发（凭据上传照常）；四个入口零拦截。
3. 四条提示的观感（中文 / 英文界面各看一遍）：「不支持 frame 定位…」「…请先升级服务端（或重建其 @tianshu/core）再保存」「无法确认…」；用例名很多时 toast 的排版。英文界面里名字之间的分隔符仍是中文顿号「、」（记台账 P3-280）。
4. 被拦下后按钮回到可点：新建调度的「创建」、调度行的「立即运行」、用例行的「运行」、团队区编辑的「保存」。
5. 被门控拒发一次发布后，主机页的活动连接没有被切走（探测是非粘性请求）。
6. CI（Linux / macOS）：服务端 spec 与桌面测试在非 Windows 上的结果；真浏览器冒烟里发布口路径不回归。
