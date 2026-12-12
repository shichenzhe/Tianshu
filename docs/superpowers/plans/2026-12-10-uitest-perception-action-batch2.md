# PA 批 2（PA2 iframe 执行面）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让带 `frames`（frame 路径）的步骤在重放与 server 执行时能定位并操作 iframe 内的元素；`frames` 缺省时一切与现状逐字节等值。

**Architecture:** schema 给 act / extract / expect / wait 四臂加可选 `frames: FramePath`（外层 → 内层，每层一条普通定位链，最多 3 层）。驱动层新增 `resolveScope`（逐层 `resolveLocator(scope, level).contentFrame()`），四个执行面、元素级截图、失败步补捕都在作用域内解析。frame 路径的配置错误（驱动不支持、层命中不唯一、层不是 iframe）是永久性错误：立即以带原因的异常失败，不被轮询吞成「定位链未命中」，也不被 `not` 反转成通过。桌面端只多一处导出支持；会话工具、编辑器、摘要留给批 3。

**Tech Stack:** TypeScript、zod 4、vitest（core 单测与桌面单测）、playwright-core 1.65.1（真浏览器 E2E）、NestJS 无头端（server E2E）。

**Spec:** `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§4 是本批正文；§0.3、§13、§15 相关）

## Global Constraints

- 严格向后兼容（spec §1）：schema 只加可选字段，老用例零迁移；`parseSteps` 往返零改写的不变式保持。
- **`frames` 缺省或空数组时执行面与现状逐字节等值**，包括驱动调用形状——无 frames 时 `locatorScreenshot(chain)` 仍是单参、`ariaSnapshot()` 仍是无参。
- 不改 `LocatorHint` 的六种 `by`；`@tianshu/protocol` 零改动；不碰 v1 快照；本批不新增数据库列。
- 本批不动会话工具面（`uitest_act` / `uitest_extract` / `uitest_expect` / `uitest_snapshot` 的 `frames` 入参属批 3）、不动编辑器表单与摘要（批 3）、不动录制器（批 5）。
- 三条执行面文案逐字使用：`当前驱动不支持 frame 定位（需真实 Playwright 页面）`、`frame 路径第 N 层命中 M 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）`、`frame 路径第 N 层无法进入（须指向 iframe 元素）——<原因>`。失败聚类词表依赖其中的英文关键词（见 Task 4）。
- Prettier 3 默认配置；生产代码禁用 `console`（测试脚本里既有的 `console.log` 不在此列）；新函数不超过 20 行；`interpolateStep` / `expectStep` / `waitStep` / `runVisualExpect` 的存量超长不在本批处理，但不得因本批明显加长——新逻辑抽助手。
- 提交信息格式 `<type>(uitest): PA 批2 …——<中文描述>`，末行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；在分支 `uitest-pa-batch2` 上提交，不直接提交 `main`。
- 验证命令：core 单测 `npm run test:packages -- packages/tianshu-core/src/uitest/<文件>`；桌面单测 `npm run test -w apps/tianshu-desktop -- tests/uitest/<文件>`；桌面 E2E `npm run test:e2e:uitest`（退出码即结果）；core 类型门与 dist `npm --prefix packages/tianshu-core run build`；server E2E 见 Task 6。

## Review Focus

spec 暗示、但没有哪个任务的常规测试覆盖、最可能坑到使用者的五类输入：

1. **frame 路径某层命中多个 iframe**（页面上两个同类 iframe）——合理预期：立即失败并指名层号，而不是静默操作其中一个。实测 FrameLocator 的 `count()` 此时不报错、只看 `count()` 的「可见性断言」「等待出现」会被放行。测试：Task 4「resolveScope：某层命中 2 个」「act 带 frames：路径不唯一 → 立即拒绝」，Task 5 路径 O 场景二。
2. **frame 路径指向的不是 iframe，或驱动不支持 frame 定位**——合理预期：立即给出真实原因，而不是轮询满窗后报「定位链未命中」。测试：Task 4「层元素不是 iframe」「替身 locator 缺 contentFrame」，Task 5 路径 O 场景二。
3. **`not: true` 的断言遇到 frame 路径错误**——合理预期：该步失败，不得因为「未通过」被反转成通过。测试：Task 3「not 断言遇 frame 路径永久性错误」，Task 4「expect 带 frames：路径永久性错误 → driver.expect 拒绝」，Task 5 路径 O 场景二（`not: true`）。
4. **在 frame 内失败的步骤，补捕到的是哪个页面的快照**——合理预期：该 frame 的，不是主页面的。测试：Task 4「ariaSnapshot({ frames })」两条，Task 5 路径 O 场景三。
5. **旧端或陈旧的 core dist 收到带 `frames` 的用例**——合理预期：假红而不是假绿。测试：Task 5 路径 O 场景一末尾（不带 frames 重跑同一动作 → 落到诱饵、断言失败），Task 6 的步骤快照逐字断言。

另有 `expect` 同时带 `frames` 与 `maskLocators` 的组合：遮罩不支持 frame 内定位，schema 直接拒收（Task 1 常规用例覆盖）。

## 写计划时的实测依据

真浏览器实测（Chromium 159 / playwright-core 1.65.1，本机缓存档，跨域嵌套两层 iframe，2026-12-10）。Task 8 把这些写进 spec §0.3。

- `locator.contentFrame()` **同步**返回对象，带全部六种定位方法（`locator` / `getByRole` / `getByText` / `getByLabel` / `getByPlaceholder` / `getByTestId`）；page 自身没有 `contentFrame`。
- 嵌套两层下点击、`fill`、`inputValue`、`getAttribute`、`isEnabled`、`hover`、元素截图（PNG）、frame 内 `body` 的 aria 快照全部可用；快照只含该 frame 的子树。
- **frame 路径命中多个 iframe 时 `count()` 不报错**（返回 1）；到 `innerText` / `getAttribute` / `ariaSnapshot` 才抛 `strict mode violation: locator('iframe.k') resolved to 2 elements`。
- **路径指向非 iframe 元素**：进入后首查即抛 `Selector "#main" resolved to <div id="main">主页面</div>, <iframe> was expected`。
- 经 FrameLocator 的 `count()` 会等该 frame 导航完成（慢 iframe 约 1.5 秒后返回 1）；缺省 `waitUntil` 的 `goto` 本身会等嵌套 iframe 加载完。
- iframe 元素晚出现（1.2 秒后由脚本注入）：之前 `count()` 为 0，是正常的轮询中间态。iframe 被移除后，旧作用域内 `count()` 为 0，不抛错。
- `about:blank` 的 iframe 其 `body` 计数为 1；`srcdoc` 的 iframe 可进入，快照只含其子树。
- **路径 O 夹具预跑**（HTML 与 Task 5 逐字一致）：`goto` 约 70ms 返回后框内已就绪；正链之后框内计数为「1」，两层诱饵仍是「诱饵计数」；不带 `frames` 的同一动作把顶层诱饵点成「诱饵被点」，框内仍是「0」；`/two` 页 `iframe.k` 计数为 2，经其 `contentFrame()` 的 `count()` 返回 1 不报错；指向 `#not-frame` 时 `contentFrame().locator("body").count()` 在 5ms 内抛「<iframe> was expected」；框内 `body` 的 aria 快照含「只在最里层」、不含「主页面区块」与「诱饵」，主页面快照反之。

契约核查（spec §13 第 2 项）：当前 dist（即旧端）的 `parseSteps` 收到带 `frames` 的 act / extract / expect / wait / goto 五种步骤都不抛错，`frames` 一律被 zod 静默剥离。

zod 4.6.7 实测：`.min` / `.max` 接受字符串文案；`.max(3, …)` 的 issue 路径是 `frames`，内层 `.min(1, …)` 是 `frames.<层号>`；refine 过的对象仍可作 `discriminatedUnion` 成员，refine 的 `path` 原样出现在 issue 路径里；`z.object` 解析结果**按登记序输出键**，不是入参序。

## 计划层裁定

以下是对 spec 的细化或偏离，执行时按此为准；审阅计划时可直接否决。

1. **判唯一与进入后首查**（spec §4 只写了逐层 `contentFrame()` 与「替身缺 `contentFrame` 指名抛错」）——依据上面第 3、4 条实测与 §1 反目标「不得假绿」。
2. **frame 路径错误走异常而不是返回 `{ passed: false }`**——runner 现有规则是「驱动抛错即该步 failed」，不经 `not` 反转。所以 runner 确实只有两处透传，spec §4「无新语义」仍成立。
3. **`expect` 臂的 `frames` 与 `maskLocators` 互斥**——spec §4「`maskLocators` 不支持 frame」的落实；否则遮罩会被解析到主 frame。
4. **`spec-export` 逐层链出 `contentFrame()` 自批 3 前移到本批**——批 2 合入后带 `frames` 的用例即可存在，而导出对不认识的字段一律忽略，会静默产出主 frame 定位的脚本。
5. **新增的桌面 E2E 路径叫 O**——spec §15 写的「路径 N（iframe 与 ref 回归）」在本仓文件里已被工程版批 7 占用；spec §15 同步更正，动作面顺延为 P。
6. **`frames: []` 合法且等于主 frame**（spec 类型注释原文）；某一层为空链拒收；`goto` / `screenshot` 臂的 `frames` 按未知键静默剥离，与旧端同形，用测试钉住现状。
7. **`expect` 的 `url` / `title` 与 `wait` 的非 selector 各态带 `frames` 时忽略它**——照 `locators` 的宽容先例，不报错。
8. **批间已知限制（批 3 清偿，不登记为欠账）**：带 `frames` 的步骤在编辑器表单里不可见不可编（JSON 模式可编）；摘要不带 frame 前缀；自愈走「省略 steps 用轨迹回写」时 `frames` 不在轨迹里。
9. **spec §4 插值一句里的「drag 的 `to` 链参与插值；上传文件的 `content` 不插值」不在本批**——当前 schema 的 act 臂只有六种 action，`drag` / `upload` 是动作面批次（批 4）新增的，那两条随该批落地。本批只落 `frames` 的插值；Task 8 在 spec §4 标注归属。

## 执行须知

- 桌面端没有任何按白名单重建步骤的函数，唯一的剥键点是 core `parseSteps` 的 zod 默认行为。`frames` 在 core 登记后，编辑器、保存、发布 / 拉取 / 同步、重放入口都原样保留，不需要改。
- `uitest_save_case` 的 `steps` 入参是 `z.array(z.record(z.string(), z.unknown()))`，直接交 core `parseSteps` 校验，AI 写带 `frames` 的步骤不需要另登记。
- `playwright-driver.ts` 里 locator 最小面类型的名字含易混大小写的 `Locator` 段：照抄文件 `:56` 的导出名，不要凭记忆拼写。本计划新引入的类型名是 `PlaywrightScopeLike`。
- 桌面 E2E 经钩子读 core 源码，不需要重建 dist；server E2E 读的是 core dist，Task 6 开头先重建。
- 两个 E2E 脚本都在 `npm run typecheck` 的第三段（`tsconfig.e2e.json`）里过 tsc——E2E 片段必须类型干净，不只是跑得通。
- zod 按登记序输出键：schema 里 `frames` 登记在 `locators` 之后，server E2E 发布入参的键序照此写（否则步骤快照逐字断言自红）。
- 本机 server E2E 的直连链默认去官方 CDN 下载浏览器（本机下不动），须带 `UITEST_BROWSER_PATH` 指向缓存的 chromium-1255（与 Docker 基座同 revision）：`C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe`。该脚本另会用本机 dev 库里的可用模型跑一次真实的对话冒烟，是既有行为。
- 改动前基线（2026-12-10，`main` = `cc884ce1`）：桌面 E2E 34/34；core `aria.test.ts` 13 条、桌面 `uitest-tools.test.ts` 107 条全绿；全量 `npm run lint` 与 `npm run typecheck` 退出码 0。server E2E 本机基线未测，Task 6 第一步先测。

---

### Task 1: schema——`FramePath` 与四臂 `frames`

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts:42`（`LocatorChain` 之后）、`:49-124`（四臂类型）、`:128-139`（`locatorHintSchema` 之后）、`:182-241`（四臂 zod）
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`

**Interfaces:**
- Consumes: 无（本批第一个任务）。
- Produces: `export type FramePath = LocatorChain[]`；`export const FRAME_PATH_MAX_DEPTH = 3`；`UitestStep` 的 act / extract / expect / wait 四臂 `frames?: FramePath`；`export function framesOf(step: UitestStep): FramePath | undefined`（仅四臂取值，其余 kind 恒 `undefined`）。

- [ ] **Step 1: 写失败的测试**

`schema.test.ts`：文件头注释追加一行 PA 批 2 说明；import 里补 `FRAME_PATH_MAX_DEPTH`、`framesOf` 与 `type FramePath`。「常量 → 值锚定」用例加一行 `expect(FRAME_PATH_MAX_DEPTH).toBe(3);`。文件末尾追加：

```ts
describe("frames frame 路径（PA2 批 2）", () => {
  const outer = [{ by: "css" as const, selector: "iframe#outer" }];
  const nested = [outer, [{ by: "role" as const, role: "complementary" }]];
  const single: FramePath = [outer];

  it.each<[string, UitestStep]>([
    [
      "act",
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#b" }],
        frames: nested,
      },
    ],
    [
      "extract",
      {
        kind: "extract",
        name: "t",
        schemaHint: "string",
        locators: [{ by: "css", selector: "#i" }],
        frames: [outer],
      },
    ],
    [
      "expect",
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#i" }],
        args: { text: "x" },
        frames: [outer],
      },
    ],
    [
      "wait",
      {
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: "#i" }],
        frames: [outer],
      },
    ],
    [
      "act.空数组=主 frame",
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#b" }],
        frames: [],
      },
    ],
  ])("%s 带 frames 往返等值", (_label: string, step: UitestStep) => {
    expect(parseSteps(serializeSteps([step]))).toEqual([step]);
  });

  it("loop 体内的子步同样保留 frames", () => {
    const steps: UitestStep[] = [
      {
        kind: "loop",
        count: 2,
        steps: [
          {
            kind: "act",
            action: "click",
            locators: [{ by: "css", selector: "#b" }],
            frames: [outer],
          },
        ],
      },
    ];
    expect(parseSteps(serializeSteps(steps))).toEqual(steps);
  });

  it("第 4 层拒收，原因含层数上限", () => {
    const json = JSON.stringify({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
      frames: [outer, outer, outer, outer],
    });
    expect(() => parseSteps(`[${json}]`)).toThrow("frame 路径最多 3 层");
  });

  it("某一层为空链拒收，原因路径指明层号", () => {
    const json = JSON.stringify({
      kind: "wait",
      for: "selector",
      locators: [{ by: "css", selector: "#i" }],
      frames: [outer, []],
    });
    expect(() => parseSteps(`[${json}]`)).toThrow(
      /1: frame 路径每一层须至少一条定位 hint/,
    );
  });

  it("层内 hint 非法（by 未知）拒收，原因路径落在 frames 内", () => {
    const json = JSON.stringify({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
      frames: [[{ by: "xpath", selector: "//x" }]],
    });
    expect(() => parseSteps(`[${json}]`)).toThrow(/frames\.0\.0/);
  });

  it("expect 同时带 frames 与 maskLocators 拒收；只带 maskLocators 照旧合法", () => {
    const both = {
      kind: "expect",
      matcher: "screenshot",
      locators: [{ by: "css", selector: "#card" }],
      frames: [outer],
      maskLocators: [[{ by: "css", selector: "#clock" }]],
      args: {},
    };
    expect(() => parseSteps(JSON.stringify([both]))).toThrow(
      "带 frames 的断言不支持 maskLocators",
    );
    expect(() =>
      parseSteps(JSON.stringify([{ ...both, frames: undefined }])),
    ).not.toThrow();
  });

  it("goto/screenshot 臂不识别 frames——静默剥离不抛错（与旧端同形）", () => {
    const parsed = parseSteps(
      JSON.stringify([
        { kind: "goto", url: "https://example.com", frames: [outer] },
        { kind: "screenshot", frames: [outer] },
      ]),
    );
    expect(parsed).toEqual([
      { kind: "goto", url: "https://example.com" },
      { kind: "screenshot" },
    ]);
  });

  it("framesOf：四臂取 frames，其余 kind 恒 undefined", () => {
    const act: UitestStep = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
      frames: single,
    };
    expect(framesOf(act)).toBe(single);
    expect(
      framesOf({
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "css", selector: "#b" }],
        frames: nested,
        args: {},
      }),
    ).toBe(nested);
    expect(
      framesOf({ kind: "act", action: "click", locators: [{ by: "css", selector: "#b" }] }),
    ).toBeUndefined();
    expect(framesOf({ kind: "goto", url: "https://example.com" })).toBeUndefined();
    expect(framesOf({ kind: "screenshot" })).toBeUndefined();
    expect(framesOf({ kind: "loop", count: 1, steps: [] })).toBeUndefined();
    const typed: FramePath | undefined = framesOf(act);
    expect(typed).toBe(single);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/schema.test.ts`
Expected: FAIL——往返用例因 `frames` 被 zod 剥离而不等；层数 / 空链 / 互斥三条不抛错；`FRAME_PATH_MAX_DEPTH` 与 `framesOf` 为 undefined 导致 TypeError。

- [ ] **Step 3: 实现 schema**

`schema.ts`：

```ts
export type LocatorChain = LocatorHint[];
/** PA2（2026-12-10）：frame 路径——外层 → 内层，每层一条普通定位链，指向
 *  iframe 元素；缺省/空数组 = 主 frame。层数上限 FRAME_PATH_MAX_DEPTH。 */
export type FramePath = LocatorChain[];
/** frame 路径层数上限（spec PA2 §4：最多 3 层） */
export const FRAME_PATH_MAX_DEPTH = 3;
```

四臂类型各加一行（带注释）：`/** PA2：frame 路径（缺省/空 = 主 frame） */` 与 `frames?: FramePath;`。

`locatorHintSchema` 之后加：

```ts
// PA2 frame 路径：每层至少一条 hint、最多 FRAME_PATH_MAX_DEPTH 层；文案用
// 中文——编辑器 JSON 模式直显 parseSteps 的 issue 文本。空数组 = 主 frame，合法
const framePathSchema = z
  .array(
    z.array(locatorHintSchema).min(1, "frame 路径每一层须至少一条定位 hint"),
  )
  .max(FRAME_PATH_MAX_DEPTH, `frame 路径最多 ${FRAME_PATH_MAX_DEPTH} 层`)
  .optional();
```

四臂 zod 各加 `frames: framePathSchema,`——**一律登记在 `locators` 之后**。zod 4.6.7 按登记序输出键（实测），Task 6 的 `stepsSnapshotJson` 逐字断言要求「解析再序列化」不改动键序，所以登记序与那里的发布入参键序必须一致。expect 臂的对象字面量末尾由 `}),` 改为：

```ts
    }).refine(
      (s) => s.frames === undefined || s.maskLocators === undefined,
      {
        message: "带 frames 的断言不支持 maskLocators（遮罩暂不支持 frame 内定位）",
        path: ["maskLocators"],
      },
    ),
```

`serializeSteps` 之后加：

```ts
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
```

文件头注释追加一行「PA 批 2（2026-12-10）：act/extract/expect/wait 四臂可选 frames（FramePath）……」。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/schema.test.ts`
Expected: PASS（原有用例全绿，新增用例全绿）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/schema.test.ts
git commit -m "$(cat <<'EOF'
feat(uitest): PA 批2 Task 1——frames schema：FramePath 与四臂可选字段

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: 插值——`frames` 各层参与插值

**Files:**
- Modify: `packages/tianshu-core/src/uitest/interpolate.ts:7`（import）、`:32-42`（助手区）、`:46-133`（四臂）
- Test: `packages/tianshu-core/src/uitest/interpolate.test.ts`

**Interfaces:**
- Consumes: `FramePath`（Task 1）。
- Produces: `interpolateStep` 对带 `frames` 的 act / extract / expect / wait 四臂返回插值后的 `frames`；无 `frames` 的步骤返回值不落 `frames` 键。模块内部新增 `interpolateChain`（四臂的 `locators` 与 `frames` 共用）与 `interpolateFrames`。

- [ ] **Step 1: 写失败的测试**

`interpolate.test.ts`：import 补 `import type { FramePath, UitestStep } from "./schema";`。文件末尾追加：

```ts
describe("interpolateStep 的 frames（PA2 批 2）", () => {
  const vars = { frameId: "outer", region: "main", sel: "#btn" };
  const frames: FramePath = [
    [{ by: "css", selector: "#${frameId}" }],
    [{ by: "role", role: "${region}" }],
  ];
  const expected: FramePath = [
    [{ by: "css", selector: "#outer" }],
    [{ by: "role", role: "main" }],
  ];

  it.each<[string, UitestStep]>([
    [
      "act",
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "${sel}" }],
        frames,
      },
    ],
    [
      "extract",
      {
        kind: "extract",
        name: "t",
        schemaHint: "string",
        locators: [{ by: "css", selector: "${sel}" }],
        frames,
      },
    ],
    [
      "expect",
      {
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "css", selector: "${sel}" }],
        frames,
        args: {},
      },
    ],
    [
      "wait",
      {
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: "${sel}" }],
        frames,
      },
    ],
  ])("%s：frames 各层 hint 字符串字段与 locators 一并插值", (_label, step) => {
    // 整步 toEqual——interpolateStep 返回 UitestStep 联合，直接取 .frames /
    // .locators 过不了严格 tsc
    expect(interpolateStep(step, vars)).toEqual({
      ...step,
      locators: [{ by: "css", selector: "#btn" }],
      frames: expected,
    });
  });

  it("frames 引用未定义变量 → 抛 UitestVarError 并指名", () => {
    const step: UitestStep = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#b" }],
      frames: [[{ by: "css", selector: "#${nope}" }]],
    };
    expect(() => interpolateStep(step, {})).toThrow(UitestVarError);
    expect(() => interpolateStep(step, {})).toThrow("引用了未定义变量「nope」");
  });

  it("frames 空数组原样保留（空=主 frame）", () => {
    expect(
      interpolateStep(
        {
          kind: "wait",
          for: "selector",
          locators: [{ by: "css", selector: "#a" }],
          frames: [],
        },
        {},
      ),
    ).toEqual({
      kind: "wait",
      for: "selector",
      locators: [{ by: "css", selector: "#a" }],
      frames: [],
    });
  });

  it("无 frames 的步骤插值后不落 frames 键", () => {
    const out = interpolateStep(
      { kind: "act", action: "click", locators: [{ by: "css", selector: "#a" }] },
      {},
    );
    expect(Object.hasOwn(out, "frames")).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/interpolate.test.ts`
Expected: FAIL——四臂的 `out.frames` 里仍是 `${frameId}` / `${region}`；未定义变量一条不抛。

- [ ] **Step 3: 实现插值**

`interpolate.ts`：import 改为 `import type { FramePath, LocatorChain, UitestStep } from "./schema";`。`interpolateHint` 之后加：

```ts
/** 定位链逐 hint 插值（act/extract/expect/wait 的 locators 与 frames 共用） */
function interpolateChain(chain: LocatorChain, vars: InterpVars): LocatorChain {
  return chain.map((h) => interpolateHint(h, vars) as LocatorChain[number]);
}

/** PA2：frame 路径逐层插值——每层是一条普通定位链 */
function interpolateFrames(frames: FramePath, vars: InterpVars): FramePath {
  return frames.map((level) => interpolateChain(level, vars));
}
```

四臂里四处 `step.locators.map(...)`（extract / expect / wait 三处跨多行）换成 `interpolateChain(step.locators, vars)`，并各加一段 frames：

```ts
        ...(step.frames !== undefined
          ? { frames: interpolateFrames(step.frames, vars) }
          : {}),
```

act 臂为例（其余三臂同样处理；`extract` / `expect` / `wait` 的 `locators` 本就带 `step.locators !== undefined` 判断，保持原判断，只换里面的 map）：

```ts
    case "act":
      return {
        ...step,
        locators: interpolateChain(step.locators, vars),
        ...(step.value !== undefined
          ? { value: interpolateString(step.value, vars) }
          : {}),
        ...(step.frames !== undefined
          ? { frames: interpolateFrames(step.frames, vars) }
          : {}),
      };
```

文件头注释追加一行 PA 批 2 说明。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/interpolate.test.ts`
Expected: PASS（原有用例全绿，新增用例全绿）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/interpolate.ts packages/tianshu-core/src/uitest/interpolate.test.ts
git commit -m "$(cat <<'EOF'
feat(uitest): PA 批2 Task 2——frames 各层定位链参与插值

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: runner——驱动接口透传 `frames`

先于驱动任务：驱动的两个新入参靠这里的接口声明拿到类型。

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts:67-70`（import）、`:113`、`:134`、`:378`、`:887-891`、`:990-994`
- Test: `packages/tianshu-core/src/uitest/runner.test.ts`

**Interfaces:**
- Consumes: `FramePath`、`framesOf`（Task 1）。
- Produces: `UitestDriver.locatorScreenshot?(chain: LocatorChain, frames?: FramePath): Promise<Buffer>`；`UitestDriver.ariaSnapshot?(options?: { frames?: FramePath }): Promise<string>`。

- [ ] **Step 1: 写失败的测试**

`runner.test.ts` 文件末尾追加（真定时器直跑，同 EN11 describe 口径）：

```ts
// PA2 批 2：frames 透传——元素级截图与失败步补捕两处把步骤的 frames 交给
// driver（驱动实现面在 playwright-driver）；无 frames 时调用形状与此前逐字
// 一致（locatorScreenshot 单参、ariaSnapshot 无参）。另钉「not 断言遇驱动
// 抛错不得反转成通过」——frame 路径永久性错误走异常正是为此。
describe("runTestSteps frames 透传（PA2 批 2）", () => {
  const frames = [[{ by: "css" as const, selector: "iframe#outer" }]];
  const chain = [{ by: "css" as const, selector: "#card" }];
  const clickInFrame: UitestStep = {
    kind: "act",
    action: "click",
    locators: [{ by: "testId", id: "b" }],
    frames,
  };

  function failingDriver(aria: () => Promise<string>): UitestDriver {
    return {
      goto: async () => {},
      act: async () => {
        throw new Error("act 失败样本");
      },
      extract: async () => "",
      expect: async () => ({ passed: true, diff: "" }),
      wait: async () => {},
      screenshot: async () => Buffer.alloc(0),
      viewportScreenshot: async () => Buffer.alloc(0),
      ariaSnapshot: aria,
    };
  }

  it("元素级截图：步骤带 frames → locatorScreenshot(chain, frames)", async () => {
    const driver = {
      ...makeFakeDriver(),
      locatorScreenshot: vi.fn(async (): Promise<Buffer> => canvasPng(40, 30)),
    };
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      locators: chain,
      frames,
      args: {},
    };
    const result = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual: makeFakeVisual(),
    });
    expect(result.status).toBe("passed");
    expect(driver.locatorScreenshot).toHaveBeenCalledWith(chain, frames);
  });

  it("元素级截图：frames: [] 原样透传（空=主 frame 由驱动判定）", async () => {
    const driver = {
      ...makeFakeDriver(),
      locatorScreenshot: vi.fn(async (): Promise<Buffer> => canvasPng(40, 30)),
    };
    const step: UitestStep = {
      kind: "expect",
      matcher: "screenshot",
      locators: chain,
      frames: [],
      args: {},
    };
    const result = await runTestSteps(driver, [step], {
      assertUrl: () => null,
      visual: makeFakeVisual(),
    });
    expect(result.status).toBe("passed");
    expect(driver.locatorScreenshot).toHaveBeenCalledWith(chain, []);
  });

  it("失败步补捕：带 frames 的失败步 → ariaSnapshot({ frames })，结果原样填充", async () => {
    const aria = vi.fn(async (): Promise<string> => '- button "提交"');
    const result = await runTestSteps(failingDriver(aria), [clickInFrame], {
      assertUrl: () => null,
    });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0].ariaSnapshot).toBe('- button "提交"');
    expect(aria).toHaveBeenCalledWith({ frames });
  });

  it("失败步补捕：无 frames → ariaSnapshot() 无参（现状调用形状）", async () => {
    const aria = vi.fn(async (): Promise<string> => "a");
    const bare: UitestStep = { ...clickInFrame, frames: undefined };
    await runTestSteps(failingDriver(aria), [bare], { assertUrl: () => null });
    expect(aria).toHaveBeenCalledWith();
  });

  it("块内子步带 frames → 同样带 frames 补捕（双点之二）", async () => {
    const aria = vi.fn(async (): Promise<string> => "a");
    const loop: UitestStep = { kind: "loop", count: 1, steps: [clickInFrame] };
    const result = await runTestSteps(failingDriver(aria), [loop], {
      assertUrl: () => null,
    });
    expect(result.outcomes[0].detail).toContain("[item=0]");
    expect(aria).toHaveBeenCalledWith({ frames });
  });

  it("补捕带 frames 被驱动拒绝 → ariaSnapshot 降级 undefined，原失败 detail 不变", async () => {
    const result = await runTestSteps(
      failingDriver(async () => {
        throw new Error("定位链未命中");
      }),
      [clickInFrame],
      { assertUrl: () => null },
    );
    expect(result.status).toBe("failed");
    expect(result.outcomes[0]).toMatchObject({
      status: "failed",
      detail: "act 失败样本",
    });
    expect(result.outcomes[0].ariaSnapshot).toBeUndefined();
  });

  it("not 断言遇 frame 路径永久性错误：驱动拒绝 → 该步 failed（不经 not 反转，防假绿）", async () => {
    const frameError =
      "frame 路径第 1 层命中 2 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）";
    const driver = {
      ...makeFakeDriver(),
      expect: vi.fn(async (): Promise<never> => {
        throw new Error(frameError);
      }),
    };
    const step: UitestStep = {
      kind: "expect",
      matcher: "visible",
      locators: [{ by: "css", selector: "#x" }],
      frames,
      args: {},
      not: true,
    };
    const result = await runTestSteps(driver, [step], { assertUrl: () => null });
    expect(result.status).toBe("failed");
    expect(result.outcomes[0]).toMatchObject({
      status: "failed",
      detail: frameError,
    });
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/runner.test.ts`
Expected: FAIL 4 条——元素级截图两条（带 `frames` 的截图被以单参调用）、补捕带 frames、块内子步（补捕被无参调用，`toHaveBeenCalledWith({ frames })` 不满足）；「无 frames 无参」「补捕被拒降级」「not 断言」三条在改动前即通过，属钉现状。

- [ ] **Step 3: 实现 runner 透传**

`runner.ts`：import 里加 `framesOf`（值导入）与 `FramePath`（类型导入）。

`UitestDriver` 接口两处：

```ts
  locatorScreenshot?(chain: LocatorChain, frames?: FramePath): Promise<Buffer>;
```

```ts
  /** EN11 失败步 aria 摘要捕获面（可缺——替身宿主零行为变化）；实现方负责
   *  截断与超时（core runner 只消费不截）。PA2：带 frames 时补捕该 frame */
  ariaSnapshot?(options?: { frames?: FramePath }): Promise<string>;
```

`runVisualExpect` 里 `actual = await limit(driver.locatorScreenshot(elChain));` 改为：

```ts
      actual = await limit(
        step.frames === undefined
          ? driver.locatorScreenshot(elChain)
          : driver.locatorScreenshot(elChain, step.frames),
      );
```

`runVisualExpect` 之前加助手：

```ts
/** 失败步 aria 补捕取值（EN11；PA2 透传 frames）：步骤带 frames 时补捕该
 *  frame，否则主 frame——无 frames 的调用形状与此前逐字一致（无参）；捕获
 *  失败降级 undefined（不掩盖原失败语义）；截断/超时在 driver 实现内 */
async function captureStepAria(
  driver: UitestDriver,
  step: UitestStep,
): Promise<string | undefined> {
  const capture = driver.ariaSnapshot;
  if (capture === undefined) return undefined;
  const frames = framesOf(step);
  const captured = frames === undefined ? capture() : capture({ frames });
  return captured.catch(() => undefined);
}
```

两处补捕调用改为（外层的 `if (driver.ariaSnapshot !== undefined)` 判断保留不动）：

```ts
          labeled.ariaSnapshot = await captureStepAria(driver, target);
```

```ts
          outcome.ariaSnapshot = await captureStepAria(driver, current);
```

文件头注释追加一行 PA 批 2 说明。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/runner.test.ts`
Expected: PASS（原有用例全绿，新增 7 条全绿）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/runner.test.ts
git commit -m "$(cat <<'EOF'
feat(uitest): PA 批2 Task 3——runner 透传 frames（元素级截图与失败步补捕）

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: 驱动——`resolveScope` 与五个接线面

**Files:**
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts:42-45`（import）、`:51-71`（类型）、`:193-204`（`pollUntil`）、`:206-244`（`buildLocator` / `resolveLocator`）、`:269-329`（`actStep` / `withLocator`）、`:353-366`（`probeVisible`）、`:458-504`（`withLocator` 七处调用）、`:579-594`（`extractStep`）、`:606-674`（`waitStep`）、`:760-766`（`locatorScreenshot`）、`:851-860`（`ariaSnapshot`）
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`、`packages/tianshu-core/src/uitest/failure-classify.test.ts`

**Interfaces:**
- Consumes: `FramePath`（Task 1）；`UitestDriver` 的两个新入参（Task 3）。
- Produces: `export type PlaywrightScopeLike`（六种定位方法的作用域，page 与逐层进到的 frame 都满足）；`export async function resolveScope(page: PlaywrightPageLike, frames?: FramePath): Promise<PlaywrightScopeLike>`；`resolveLocator` 与 `buildLocator` 的首参类型由 `PlaywrightPageLike` 放宽为 `PlaywrightScopeLike`（调用形状不变）；locator 最小面的可选成员多 `contentFrame` 与 `ariaSnapshot`。

**行为契约（测试按此写）：**

- `resolveScope`：frames 缺省或空数组 → 返回 page 本身，零定位调用。否则逐层解析；三类永久性错误立即抛出，层未命中则是普通的「定位链未命中」。
- act / expect / extract / wait(selector) 都在作用域内解析；act 与 wait(selector) 的轮询每轮重新解析作用域，永久性错误经 `pollUntil` 直通、立即失败。
- frame 永久性错误一律以异常离开 `driver.act` / `driver.expect` / `driver.extract` / `driver.wait`（不返回 `{ passed: false }`）。
- `locatorScreenshot(chain, frames)`、`ariaSnapshot({ frames })` 在作用域内取；`ariaSnapshot()` 无 frames 时调用 `page.ariaSnapshot({ timeout: 5000 })` 不变；截断规则不变。
- `expect` 的 `url` / `title`、`wait` 的非 selector 各态忽略 `frames`。

- [ ] **Step 1: 写失败的测试**

`playwright-driver.test.ts`：值导入补 `resolveScope`；`playwright-core` 的类型导入补 `FrameLocator`；类型导入补 `PlaywrightScopeLike` 与 `import type { FramePath } from "./schema"`。`mockPageWithTitle` 之后加替身助手：

```ts
/** PA2：outer.locator(<非 body 选择器>) 命中的「iframe」其 contentFrame()
 *  指向 inner.page——内层 mock page 结构上就是作用域（六定位方法面）。
 *  返回 contentFrame 的 mock 供断言调用次数 */
function mountFrame(
  outer: ReturnType<typeof makeMockPage>,
  inner: ReturnType<typeof makeMockPage>,
) {
  const contentFrame = vi.fn(() => inner.page);
  Object.assign(outer.loc.css, { contentFrame });
  return contentFrame;
}
```

文件末尾追加：

```ts
// PA2 批 2：frame 作用域——resolveScope 逐层 contentFrame()；三类永久性
// 错误（驱动不支持/层命中不唯一/层不是 iframe）立即上抛、不进轮询，层未
// 命中是普通的「定位链未命中」；四个执行面、元素级截图、失败步补捕都在
// 作用域内解析；无 frames 时调用形状与此前逐字一致。fake timers 控轮询。
describe("frame 作用域（PA2 批 2）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const level: FramePath = [[{ by: "css", selector: "#outer" }]];

  it("resolveScope：frames 缺省/空数组 → 返回 page 本身，零定位调用", async () => {
    const { page } = makeMockPage();
    await expect(resolveScope(page)).resolves.toBe(page);
    await expect(resolveScope(page, [])).resolves.toBe(page);
    expect(page.locator).not.toHaveBeenCalled();
  });

  it("resolveScope：两层嵌套——逐层 resolveLocator + contentFrame，返回最内层；每层首查一次 body", async () => {
    const top = makeMockPage();
    const mid = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, mid);
    mountFrame(mid, inner);
    const scope = await resolveScope(top.page, [
      [{ by: "css", selector: "#outer" }],
      [{ by: "css", selector: "#nested" }],
    ]);
    expect(scope).toBe(inner.page);
    expect(top.page.locator).toHaveBeenCalledWith("#outer");
    expect(mid.page.locator).toHaveBeenCalledWith("#nested");
    expect(mid.loc.body.count).toHaveBeenCalledTimes(1);
    expect(inner.loc.body.count).toHaveBeenCalledTimes(1);
  });

  it("resolveScope：某层未命中 → 抛「定位链未命中」（iframe 尚未渲染的轮询中间态）", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(0);
    await expect(resolveScope(top.page, level)).rejects.toThrow(
      /^定位链未命中$/,
    );
  });

  it("resolveScope：替身 locator 缺 contentFrame → 抛「当前驱动不支持 frame 定位」", async () => {
    const { page } = makeMockPage();
    await expect(resolveScope(page, level)).rejects.toThrow(
      "当前驱动不支持 frame 定位（需真实 Playwright 页面）",
    );
  });

  it("resolveScope：某层命中 2 个 → 抛指名层号与个数，不进 contentFrame", async () => {
    const top = makeMockPage();
    const contentFrame = mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(2);
    await expect(resolveScope(top.page, level)).rejects.toThrow(
      "frame 路径第 1 层命中 2 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）",
    );
    expect(contentFrame).not.toHaveBeenCalled();
  });

  it("resolveScope：层元素不是 iframe（进入后首查抛错）→ 抛「无法进入」并带原因", async () => {
    const top = makeMockPage();
    const mid = makeMockPage();
    mountFrame(top, mid);
    mid.loc.body.count.mockRejectedValue(
      new Error(
        'Selector "#main" resolved to <div id="main">主页面</div>, <iframe> was expected',
      ),
    );
    await expect(resolveScope(top.page, level)).rejects.toThrow(
      "frame 路径第 1 层无法进入（须指向 iframe 元素）——",
    );
  });

  it("act 带 frames：在内层 scope 解析并执行，外层 locator 不被触达", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    const driver = makePlaywrightDriver(top.page);
    await driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#btn" }],
      frames: level,
    });
    expect(inner.loc.css.click).toHaveBeenCalledTimes(1);
    expect(top.loc.css.click).not.toHaveBeenCalled();
  });

  it("act 带 frames：iframe 窗内延迟出现——前几轮未命中后出现，照常在内层执行", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const driver = makePlaywrightDriver(top.page);
    const running = driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#btn" }],
      frames: level,
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(inner.loc.css.click).toHaveBeenCalledTimes(1);
  });

  it("act 带 frames：路径不唯一 → 首轮即拒绝，不消耗轮询窗", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    top.loc.css.count.mockResolvedValue(2);
    const driver = makePlaywrightDriver(top.page);
    const running = driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#btn" }],
      frames: level,
    });
    const rejection = expect(running).rejects.toThrow(
      "frame 路径第 1 层命中 2 个元素",
    );
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
    // 缺省窗 10s——若被轮询吞掉，这里会推进出上百次 count
    await vi.advanceTimersByTimeAsync(10_000);
    expect(top.loc.css.count).toHaveBeenCalledTimes(2);
    expect(inner.loc.css.click).not.toHaveBeenCalled();
  });

  it("act 带 frames：层元素不是 iframe → 立即拒绝「无法进入」", async () => {
    const top = makeMockPage();
    const mid = makeMockPage();
    mountFrame(top, mid);
    mid.loc.body.count.mockRejectedValue(new Error("<iframe> was expected"));
    const driver = makePlaywrightDriver(top.page);
    const rejection = expect(
      driver.act({
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#btn" }],
        frames: level,
      }),
    ).rejects.toThrow("frame 路径第 1 层无法进入");
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
  });

  it("expect text 带 frames：读内层 locator；url 带 frames 不触达 frame 解析", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    const contentFrame = mountFrame(top, inner);
    inner.loc.css.innerText.mockResolvedValue("框内文本");
    const driver = makePlaywrightDriver(top.page);
    await expect(
      driver.expect({
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#t" }],
        args: { text: "框内" },
        frames: level,
      }),
    ).resolves.toEqual({ passed: true, diff: "" });
    expect(top.loc.css.innerText).not.toHaveBeenCalled();
    await expect(
      driver.expect({
        kind: "expect",
        matcher: "url",
        args: { contains: "example" },
        frames: level,
      }),
    ).resolves.toMatchObject({ passed: true });
    expect(contentFrame).toHaveBeenCalledTimes(1);
  });

  it("expect 带 frames：路径永久性错误 → driver.expect 拒绝（不返回未通过，not 反转无从发生）", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(2);
    const driver = makePlaywrightDriver(top.page);
    const rejection = expect(
      driver.expect({
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "css", selector: "#x" }],
        frames: level,
        args: {},
        not: true,
      }),
    ).rejects.toThrow("frame 路径第 1 层命中 2 个元素");
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
  });

  it("extract 带 frames：取内层 innerText", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    inner.loc.css.innerText.mockResolvedValue("框内文本");
    const driver = makePlaywrightDriver(top.page);
    await expect(
      driver.extract({
        kind: "extract",
        name: "t",
        schemaHint: "string",
        locators: [{ by: "css", selector: "#t" }],
        frames: level,
      }),
    ).resolves.toBe("框内文本");
    expect(top.loc.css.innerText).not.toHaveBeenCalled();
  });

  it("wait selector 带 frames：内层延迟出现照常通过；路径永久性错误立即拒绝", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    inner.loc.css.count.mockResolvedValueOnce(0).mockResolvedValue(1);
    const driver = makePlaywrightDriver(top.page);
    const running = driver.wait({
      kind: "wait",
      for: "selector",
      locators: [{ by: "css", selector: "#x" }],
      frames: level,
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(inner.loc.css.count.mock.calls.length).toBeGreaterThanOrEqual(2);
    top.loc.css.count.mockResolvedValue(2);
    const rejection = expect(
      driver.wait({
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: "#x" }],
        frames: level,
        timeoutMs: 500,
      }),
    ).rejects.toThrow("frame 路径第 1 层命中 2 个元素");
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
  });

  it("locatorScreenshot(chain, frames)：对内层元素截图", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    const el = Buffer.from("fake-el-png");
    Object.assign(inner.loc.css, { screenshot: vi.fn(async () => el) });
    const driver = makePlaywrightDriver(top.page);
    await expect(
      driver.locatorScreenshot!([{ by: "css", selector: "#btn" }], level),
    ).resolves.toBe(el);
  });

  it("ariaSnapshot()：无 frames 时调用形状不变——page.ariaSnapshot({ timeout: 5000 })", async () => {
    const page: PlaywrightPageLike = mockPageBasic();
    page.ariaSnapshot = vi.fn(async () => "short");
    const driver = makePlaywrightDriver(page);
    expect(await driver.ariaSnapshot!()).toBe("short");
    expect(page.ariaSnapshot).toHaveBeenCalledWith({ timeout: 5000 });
  });

  it("ariaSnapshot({ frames })：进入该 frame 取 body 快照，page.ariaSnapshot 不被调", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    const page: PlaywrightPageLike = top.page;
    page.ariaSnapshot = vi.fn(async () => "主页面快照");
    const bodyAria = vi.fn(async () => '- button "框内按钮"');
    Object.assign(inner.loc.body, { ariaSnapshot: bodyAria });
    const driver = makePlaywrightDriver(page);
    expect(await driver.ariaSnapshot!({ frames: level })).toBe(
      '- button "框内按钮"',
    );
    expect(bodyAria).toHaveBeenCalledWith({ timeout: 5000 });
    expect(page.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("ariaSnapshot({ frames })：frame 未命中 → 拒绝「定位链未命中」（runner 侧降级 undefined）", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    const page: PlaywrightPageLike = top.page;
    page.ariaSnapshot = vi.fn(async () => "主页面快照");
    top.loc.css.count.mockResolvedValue(0);
    const driver = makePlaywrightDriver(page);
    await expect(driver.ariaSnapshot!({ frames: level })).rejects.toThrow(
      /^定位链未命中$/,
    );
  });

  it("类型见证：真实 FrameLocator 可赋值 PlaywrightScopeLike（编译期断言）", () => {
    // 与「真实 Page/Locator 可赋值最小面」同口径——临时 tsconfig 严格自查
    // 时生效；运行时仅空对象占位断言。产品代码里的同一赋值（resolveScope
    // 内 locator.contentFrame() → scope）由 core build 的 tsc 把关
    const scopeLike: PlaywrightScopeLike = {} as unknown as FrameLocator;
    expect(scopeLike.locator).toBeUndefined();
  });
});
```

`failure-classify.test.ts` 末尾追加：

```ts
describe("PA2 批 2 frame 路径文案", () => {
  it("路径配置错归 selector；驱动不支持不被误归为 network", () => {
    expect(
      classifyUitestFailure(
        "frame 路径第 1 层命中 2 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）",
      ),
    ).toBe("selector");
    expect(
      classifyUitestFailure(
        'frame 路径第 1 层无法进入（须指向 iframe 元素）——locator.count: Error: Selector "#main" resolved to <div id="main">主页面</div>, <iframe> was expected',
      ),
    ).toBe("selector");
    expect(
      classifyUitestFailure("当前驱动不支持 frame 定位（需真实 Playwright 页面）"),
    ).not.toBe("network");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/playwright-driver.test.ts packages/tianshu-core/src/uitest/failure-classify.test.ts`
Expected: FAIL——`resolveScope` 未导出；带 frames 的用例全部落在主 frame（内层 mock 未被调）或根本没有 `frames` 语义；失败聚类三条用例在改动前即通过（文案归类是纯函数，钉住措辞）。

- [ ] **Step 3: 实现类型与 `resolveScope`**

`playwright-driver.ts`：

import 里 `import type { FramePath, LocatorChain, UitestStep } from "./schema";`。

locator 最小面类型（`:56` 那个）的可选成员由 `Partial<Pick<Locator, "screenshot" | "boundingBox">>` 扩为再加 `"contentFrame" | "ariaSnapshot"`（Prettier 会排成多行），其上方注释补一句 PA2。

`PlaywrightPageLike` 定义之后加：

```ts
/** PA2（2026-12-10）：六种定位方法的作用域——page 本身，或逐层
 *  contentFrame() 进到的 frame。buildLocator / resolveLocator 的入参面
 *  （PlaywrightPageLike 结构上即满足；真实 FrameLocator 可赋值——该赋值
 *  关系发生在 resolveScope 内，由 core build 的 tsc 把关） */
export type PlaywrightScopeLike = Pick<
  PlaywrightPageLike,
  | "locator"
  | "getByRole"
  | "getByText"
  | "getByLabel"
  | "getByPlaceholder"
  | "getByTestId"
>;
```

`buildLocator` 与 `resolveLocator` 的首参类型改为 `PlaywrightScopeLike`（函数体与 JSDoc 不变）。`resolveLocator` 的注释补一句「PA2：scope 可为 frame，调用方先 resolveScope」。

`pollUntil` 之前加：

```ts
/** PA2：frame 路径的永久性错误（驱动不支持/层命中不唯一/层不可进入）——
 *  不是「元素还没渲染」的轮询中间态：轮询不得吞、立即上抛。runner 侧驱动
 *  抛错即该步 failed，且不经 not 反转（防假绿） */
class UitestFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UitestFrameError";
  }
}

/** 轮询吞掉的异常里唯一不吞的一类：frame 路径永久性错误（PA2） */
function rethrowFrameError(cause: unknown): false {
  if (cause instanceof UitestFrameError) throw cause;
  return false;
}
```

`pollUntil` 里 `if (await probe().catch(() => false)) return true;` 改为：

```ts
    if (await probe().catch(rethrowFrameError)) return true;
```

`chainOrBody` 之后加：

```ts
function frameLevelLabel(level: number): string {
  return `frame 路径第 ${level + 1} 层`;
}

/** 进入 frame：进入后首查 body——层元素不是 iframe 时 Playwright 在此抛
 *  「<iframe> was expected」（永久性错误，不进轮询） */
async function enterFrame(
  frame: PlaywrightScopeLike,
  level: number,
): Promise<PlaywrightScopeLike> {
  try {
    await frame.locator("body").count();
  } catch (cause) {
    throw new UitestFrameError(
      `${frameLevelLabel(level)}无法进入（须指向 iframe 元素）——${describeCause(cause)}`,
    );
  }
  return frame;
}

/**
 * PA2 frame 作用域解析（spec §4）：frames 缺省/空 → page 本身（零调用，与
 * 此前逐字节等值）；否则逐层 resolveLocator(scope, level).contentFrame()。
 * 三类永久性错误（UitestFrameError，立即上抛）：替身 locator 缺
 * contentFrame；层命中多个元素（实测 FrameLocator 的 count() 不报 strict、
 * 静默取其一，只看 count 的「可见/等待出现」会被放行——须显式判唯一）；
 * 进入后首查 body 抛错（层元素不是 iframe）。层未命中是普通的「定位链
 * 未命中」（iframe 晚渲染属轮询中间态）。
 */
export async function resolveScope(
  page: PlaywrightPageLike,
  frames?: FramePath,
): Promise<PlaywrightScopeLike> {
  let scope: PlaywrightScopeLike = page;
  const levels = frames ?? [];
  for (const [i, level] of levels.entries()) {
    const locator = await resolveLocator(scope, level);
    if (locator.contentFrame === undefined) {
      throw new UitestFrameError(
        "当前驱动不支持 frame 定位（需真实 Playwright 页面）",
      );
    }
    const hits = await locator.count();
    if (hits > 1) {
      throw new UitestFrameError(
        `${frameLevelLabel(i)}命中 ${hits} 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）`,
      );
    }
    scope = await enterFrame(locator.contentFrame(), i);
  }
  return scope;
}

/** 步骤作用域内解析定位链（PA2）：act/wait 的轮询每轮重新解析作用域——
 *  iframe 晚渲染、被重建都照常 */
async function resolveInScope(
  page: PlaywrightPageLike,
  frames: FramePath | undefined,
  chain: LocatorChain,
) {
  return resolveLocator(await resolveScope(page, frames), chain);
}
```

- [ ] **Step 4: 五个接线面**

`actStep` 的轮询探针：

```ts
      try {
        resolved = await resolveInScope(page, step.frames, step.locators);
        return true;
      } catch (cause) {
        return rethrowFrameError(cause);
      }
```

`withLocator` 的签名由 `(page, locators, read)` 改为 `(page, step, read)`，第一段 try 改为：

```ts
  try {
    locator = await resolveInScope(page, step.frames, chainOrBody(step.locators));
  } catch (cause) {
    rethrowFrameError(cause);
    return { passed: false, diff: `定位失败：${describeCause(cause)}` };
  }
```

七处调用 `withLocator(page, step.locators, async (locator) => {` 改为 `withLocator(page, step, async (locator) => {`（probeText、probeValue、probeCount 与 `EXPECT_PROBES` 里的 attr、enabled、editable、checked）。

`probeVisible` 的 try/catch：

```ts
  try {
    await resolveInScope(page, step.frames, chainOrBody(step.locators));
    return ok();
  } catch (cause) {
    rethrowFrameError(cause);
    return {
      passed: false,
      diff: `期望元素可见，实际定位未命中（${describeCause(cause)}）`,
    };
  }
```

`extractStep` 首行改为 `const locator = await resolveInScope(page, step.frames, chainOrBody(step.locators));`。

`waitStep` 的 selector 分支整体抽成助手，分支只剩 `return waitForSelector(page, step, timeoutMs);`：

```ts
/** wait selector（PA2 带作用域）：轮询定位链至命中；frame 路径永久性错误
 *  立即上抛，其余未命中按未见计 */
async function waitForSelector(
  page: PlaywrightPageLike,
  step: WaitStep,
  timeoutMs: number,
): Promise<void> {
  const chain = chainOrBody(step.locators);
  const met = await pollUntil(timeoutMs, async () => {
    const locator = await resolveInScope(page, step.frames, chain).catch(
      (cause: unknown): null => {
        rethrowFrameError(cause);
        return null;
      },
    );
    return locator !== null && (await locator.count()) > 0;
  });
  if (!met) {
    throw new Error(`等待元素可见超时（${timeoutMs}ms）`);
  }
}
```

`makePlaywrightDriver`：`locatorScreenshot` 的首行改为 `const locator = await resolveInScope(page, frames, chain);`（形参为 `(chain, frames)`）；`ariaSnapshot` 的首行改为 `const raw = await captureAria(page, options?.frames);`（形参为 `(options)`），截断逻辑不动。`makePlaywrightDriver` 之前加：

```ts
/** PA2 失败步补捕取快照：无 frames → page.ariaSnapshot（调用形状与此前逐
 *  字一致）；带 frames → 进入该 frame 取其 body 快照（真身实测只含该 frame
 *  的子树）。模式、截断、超时均不变 */
async function captureAria(
  page: PlaywrightPageLike,
  frames: FramePath | undefined,
): Promise<string> {
  if (frames === undefined || frames.length === 0) {
    return page.ariaSnapshot!({ timeout: 5000 });
  }
  const locator = await resolveInScope(page, frames, BODY_CHAIN);
  if (locator.ariaSnapshot === undefined) {
    throw new Error("当前驱动不支持 frame 内 aria 快照（需真实 Playwright 页面）");
  }
  return locator.ariaSnapshot({ timeout: 5000 });
}
```

文件头注释追加 PA 批 2 一段（六 kind 行为契约里补 frame 作用域与永久性错误两条）。

- [ ] **Step 5: 跑测试确认通过**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest`
Expected: PASS（core uitest 目录全部测试文件全绿）

Run: `npm --prefix packages/tianshu-core run build`
Expected: 退出码 0——`locator.contentFrame()` 的真实返回类型赋给 `PlaywrightScopeLike`、`page` 赋给 `PlaywrightScopeLike` 都在这步被 tsc 检查。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts packages/tianshu-core/src/uitest/failure-classify.test.ts
git commit -m "$(cat <<'EOF'
feat(uitest): PA 批2 Task 4——驱动 resolveScope：逐层进 iframe，路径错误立即失败

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: 桌面 E2E——路径 O（跨域嵌套 iframe 上的 frame 执行面）

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（文件头 `:1-7` 与路径 N 条目 `:155-170` 之后；夹具常量放 `IFRAME_PAGE_HTML`（`:811-827`）之后；`runPathN`（`:4101` 起）之后加路径 O 的夹具服务、场景函数与入口 `runPathO`；`main()` 的 `runPathN` 调用 `:5102` 之后）
- Test: 就是本文件的真浏览器运行。

**Interfaces:**
- Consumes: `UitestStep`、`makePlaywrightDriver`、`runTestSteps`（`@tianshu/core`）；Task 1–4 的全部行为。
- Produces: 无（后续批在路径 O 上追加按 ref 操作的断言）。

夹具设计与判别力：两个随机端口服务即两个 origin。顶层页（origin A）与中间页（origin B）都放一组与最里层**同 id 的诱饵元素**；最里层才放真正的目标。若 `frames` 被忽略或剥离，点击会落到诱饵上——读回诱饵与框内的计数即可分辨。

- [ ] **Step 1: 夹具常量**

`IFRAME_PAGE_HTML` 之后加：

```ts
/** PA 批 2 路径 O 夹具：诱饵元素组——顶层页与中间页共用，与最里层同 id、
 *  文案不同；点击只把本页 #n 改成「诱饵被点」 */
const FRAME_DECOY_BODY = [
  '<button id="inner-btn" onclick="document.getElementById(\'n\').textContent=\'诱饵被点\'">诱饵按钮</button>',
  '<span id="n">诱饵计数</span>',
  '<input id="inner-input">',
  '<p id="only-frame">诱饵段落</p>',
].join("");

/** PA 批 2 路径 O 夹具：最里层页——点击把 #n 改成「1」 */
const FRAME_INNER_HTML =
  '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
  '<button id="inner-btn" onclick="document.getElementById(\'n\').textContent=\'1\'">内层按钮</button>' +
  '<span id="n">0</span><input id="inner-input"><p id="only-frame">只在最里层</p>' +
  "</body></html>";

const htmlPage = (body: string): string =>
  '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
  body +
  "</body></html>";
```

- [ ] **Step 2: 路径 O 的夹具服务与五个场景函数**

`runPathN` 之后加：

```ts
/** PA 批 2 路径 O 的跨域嵌套夹具：originA 的 /top 嵌 <iframe id="outer"> →
 *  originB 的 /outer 嵌 <iframe id="nested"> → originA 的 /inner（真正的
 *  目标元素）；顶层与中间层各放一组同 id 诱饵。/two 放两个同类 iframe（路径
 *  不唯一场景） */
async function startFrameServers(): Promise<{
  originA: string;
  close(): Promise<void>;
}> {
  let portA = 0;
  let portB = 0;
  const serverB = await startPageServer((url) => {
    if (url.split("?")[0] !== "/outer") return htmlPage(FRAME_DECOY_BODY);
    return htmlPage(
      FRAME_DECOY_BODY +
        `<iframe id="nested" src="http://127.0.0.1:${portA}/inner"></iframe>` +
        '<button id="outer-btn" onclick="this.textContent=\'外层已点\'">外层按钮</button>',
    );
  });
  portB = serverB.port;
  const serverA = await startPageServer((url) => {
    const route = url.split("?")[0];
    if (route === "/inner") return FRAME_INNER_HTML;
    const outer = `<iframe id="outer" src="http://127.0.0.1:${portB}/outer"></iframe>`;
    const body = FRAME_DECOY_BODY + '<div id="not-frame">主页面区块</div>';
    if (route === "/top") return htmlPage(body + outer);
    if (route === "/two") {
      return htmlPage(
        body +
          `<iframe class="k" src="http://127.0.0.1:${portB}/outer?n=1"></iframe>` +
          `<iframe class="k" src="http://127.0.0.1:${portB}/outer?n=2"></iframe>`,
      );
    }
    return htmlPage(FRAME_DECOY_BODY);
  });
  portA = serverA.port;
  return {
    originA: `http://127.0.0.1:${portA}`,
    close: async () => {
      await serverB.close().catch(() => {});
      await serverA.close().catch(() => {});
    },
  };
}

const css = (selector: string) => ({ by: "css" as const, selector });
const frameLevel = (selector: string) => [css(selector)];

/** 最里层作用域里的元素（E2E 自读，不经 runner） */
const innerLocator = (page: Page, selector: string) =>
  page.locator("#outer").contentFrame().locator("#nested").contentFrame().locator(selector);

const frameText = async (locator: ReturnType<typeof innerLocator>): Promise<string> =>
  (await locator.innerText()).trim();

/** 场景一：正链——两层与一层 frame 内的点击、填写、断言、等待、取值全
 *  passed；读回框内计数与诱饵计数；不带 frames 重跑同一动作须落到诱饵 */
async function runPathOChain(page: Page, core: CoreModule, originA: string, assertUrl: (url: string) => string | null): Promise<void> {
  const frames2 = [frameLevel("#outer"), frameLevel("#nested")];
  const steps: UitestStep[] = [
    { kind: "goto", url: `${originA}/top` },
    { kind: "act", action: "click", locators: [css("#inner-btn")], frames: frames2 },
    { kind: "expect", matcher: "text", locators: [css("#n")], args: { text: "1" }, frames: frames2 },
    { kind: "act", action: "fill", locators: [css("#inner-input")], value: "框内输入", frames: frames2 },
    { kind: "expect", matcher: "value", locators: [css("#inner-input")], args: { value: "框内输入" }, frames: frames2 },
    { kind: "wait", for: "selector", locators: [css("#only-frame")], frames: frames2 },
    { kind: "extract", name: "框内段落", schemaHint: "string", locators: [css("#only-frame")], frames: frames2 },
    { kind: "act", action: "click", locators: [css("#outer-btn")], frames: [frameLevel("#outer")] },
  ];
  const driver = core.makePlaywrightDriver(page);
  const result = await core.runTestSteps(driver, steps, { assertUrl });
  const summary = JSON.stringify(result.outcomes.map((o) => [o.index, o.status, o.detail]));
  if (result.status !== "passed" || result.outcomes.some((o) => o.status !== "passed")) {
    fail("路径O frame 执行面", `期望全 passed，实为 status=${result.status}：${summary}`);
  }
  const checks: Array<[string, boolean]> = [
    ["框内计数为 1", (await frameText(innerLocator(page, "#n"))) === "1"],
    ["框内输入值", (await innerLocator(page, "#inner-input").inputValue()) === "框内输入"],
    ["取到框内段落", String(result.outcomes[6]?.extractValue ?? "").includes("只在最里层")],
    ["顶层诱饵未被点", (await frameText(page.locator("#n"))) === "诱饵计数"],
    ["中间层诱饵未被点", (await frameText(page.locator("#outer").contentFrame().locator("#n"))) === "诱饵计数"],
    ["外层按钮已点", (await frameText(page.locator("#outer").contentFrame().locator("#outer-btn"))) === "外层已点"],
  ];
  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length > 0) fail("路径O frame 执行面", `读回不符：${failed.join("、")}`);
  pass(
    "路径O frame 执行面",
    "跨域嵌套两层 iframe：带 frames 的点击/填写/断言/等待/取值全 passed，框内计数 1、两层诱饵均未被点；extract 取到框内段落",
  );
}

/** 判别力：同一动作不带 frames → 点击落到顶层诱饵、随后的断言失败（旧端
 *  或陈旧 dist 剥掉 frames 后的形态是假红，不是假绿） */
async function runPathOBare(page: Page, core: CoreModule, originA: string, assertUrl: (url: string) => string | null): Promise<void> {
  const bare = await core.runTestSteps(core.makePlaywrightDriver(page), [
    { kind: "goto", url: `${originA}/top` },
    { kind: "act", action: "click", locators: [css("#inner-btn")] },
    { kind: "expect", matcher: "text", locators: [css("#n")], args: { text: "1" } },
  ], { assertUrl });
  const detail = bare.outcomes[2]?.detail ?? "";
  const innerUntouched = (await frameText(innerLocator(page, "#n"))) === "0";
  if (bare.status !== "failed" || !detail.includes("诱饵被点") || !innerUntouched) {
    fail(
      "路径O 不带 frames 落到诱饵",
      `期望 status=failed 且 detail 含「诱饵被点」、框内未动，实为 status=${bare.status} detail=${detail} 框内未动=${innerUntouched}`,
    );
  }
  pass("路径O 不带 frames 落到诱饵", "同一动作去掉 frames 后点击落到顶层诱饵、断言失败——frames 被剥离时不会假绿");
}
```

（`runPathOChain` 的首行签名较长，按 Prettier 折行；`fail` / `pass` 是文件内既有的具名断言。）

```ts
/** 场景二：路径错误立即失败——不唯一、指向非 iframe（同时带 not: true）、
 *  都不等轮询窗；窗尽前返回才有判别力（act 缺省窗 10 秒） */
async function runPathOPathErrors(page: Page, core: CoreModule, originA: string, assertUrl: (url: string) => string | null): Promise<void> {
  const driver = core.makePlaywrightDriver(page);
  const startedAt = Date.now();
  const ambiguous = await core.runTestSteps(driver, [
    { kind: "goto", url: `${originA}/two` },
    { kind: "act", action: "click", locators: [css("#outer-btn")], frames: [frameLevel("iframe.k")] },
  ], { assertUrl });
  const notFrame = await core.runTestSteps(driver, [
    { kind: "goto", url: `${originA}/top` },
    { kind: "expect", matcher: "visible", locators: [css("#inner-btn")], frames: [frameLevel("#not-frame")], args: {}, not: true, timeoutMs: 300 },
  ], { assertUrl });
  const elapsed = Date.now() - startedAt;
  const ambiguousDetail = ambiguous.outcomes[1]?.detail ?? "";
  const notFrameDetail = notFrame.outcomes[1]?.detail ?? "";
  if (
    ambiguous.outcomes[1]?.status !== "failed" ||
    !ambiguousDetail.includes("frame 路径第 1 层命中 2 个元素")
  ) {
    fail("路径O 路径错误立即失败", `不唯一：期望 failed 且 detail 含层号与个数，实为 ${JSON.stringify(ambiguous.outcomes[1])}`);
  }
  if (
    notFrame.outcomes[1]?.status !== "failed" ||
    !notFrameDetail.includes("frame 路径第 1 层无法进入") ||
    !notFrameDetail.includes("<iframe> was expected")
  ) {
    fail("路径O 路径错误立即失败", `非 iframe：期望 failed 且 detail 含「无法进入」与 Playwright 原因，实为 ${JSON.stringify(notFrame.outcomes[1])}`);
  }
  // 两次 goto 各带 500ms 稳定窗；若任一错误被轮询吞掉，至少多出 act 的 10 秒窗
  if (elapsed >= 8_000) {
    fail("路径O 路径错误立即失败", `期望立即失败，实为耗时 ${elapsed}ms（疑似被轮询吞到窗尽）`);
  }
  pass(
    "路径O 路径错误立即失败",
    `不唯一与非 iframe 两态均立即 failed（共耗时 ${elapsed}ms）；非 iframe 一态带 not: true 仍 failed，未被反转成通过`,
  );
}

/** 场景三：失败步补捕——框内失败的步骤补捕到框内快照（不含主页面与诱饵
 *  文案）；主 frame 失败的步骤照旧补捕主页面 */
async function runPathORecapture(page: Page, core: CoreModule, originA: string, assertUrl: (url: string) => string | null): Promise<void> {
  const driver = core.makePlaywrightDriver(page);
  const frames2 = [frameLevel("#outer"), frameLevel("#nested")];
  const inFrame = await core.runTestSteps(driver, [
    { kind: "goto", url: `${originA}/top` },
    { kind: "expect", matcher: "text", locators: [css("#n")], args: { text: "绝不存在的文案" }, frames: frames2, timeoutMs: 300 },
  ], { assertUrl });
  const inMain = await core.runTestSteps(driver, [
    { kind: "goto", url: `${originA}/top` },
    { kind: "expect", matcher: "text", locators: [css("#not-frame")], args: { text: "绝不存在的文案" }, timeoutMs: 300 },
  ], { assertUrl });
  const ariaIn = inFrame.outcomes[1]?.ariaSnapshot ?? "";
  const ariaMain = inMain.outcomes[1]?.ariaSnapshot ?? "";
  const inFrameOk =
    inFrame.outcomes[1]?.status === "failed" &&
    ariaIn.includes("只在最里层") &&
    !ariaIn.includes("主页面区块") &&
    !ariaIn.includes("诱饵");
  const inMainOk =
    ariaMain.includes("主页面区块") && !ariaMain.includes("只在最里层");
  if (!inFrameOk || !inMainOk) {
    fail(
      "路径O 失败步补捕",
      `框内快照：${JSON.stringify(ariaIn.slice(0, 200))}；主页面快照：${JSON.stringify(ariaMain.slice(0, 200))}`,
    );
  }
  pass("路径O 失败步补捕", "带 frames 的失败步补捕到框内快照（含「只在最里层」，不含主页面与诱饵）；无 frames 的失败步照旧补捕主页面");
}

/** 场景四：元素级截图与插值——带 frames 的 screenshot 断言对框内元素取图
 *  并捕获为基线；frames 里的 ${变量} 被插值后仍定位到框内 */
async function runPathOScreenshotAndVars(page: Page, core: CoreModule, originA: string, assertUrl: (url: string) => string | null): Promise<void> {
  const saved: Buffer[] = [];
  const visual = {
    loadBaseline: async () => null,
    saveBaseline: async (_stepIndex: number, png: Buffer) => {
      saved.push(png);
    },
    saveDiff: async () => {},
  };
  const shot = await core.runTestSteps(core.makePlaywrightDriver(page), [
    { kind: "goto", url: `${originA}/top` },
    { kind: "expect", matcher: "screenshot", locators: [css("#only-frame")], frames: [frameLevel("#outer"), frameLevel("#nested")], args: {} },
    { kind: "act", action: "click", locators: [css("#inner-btn")], frames: [frameLevel("${frameSel}"), frameLevel("#nested")] },
  ], { assertUrl, visual, vars: { frameSel: "#outer" } });
  const first = saved[0];
  if (
    shot.status !== "passed" ||
    shot.outcomes[1]?.detail !== "已捕获基线" ||
    saved.length !== 1 ||
    first === undefined ||
    first.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
    (await frameText(innerLocator(page, "#n"))) !== "1"
  ) {
    fail(
      "路径O 元素级截图与插值",
      `期望 passed、捕获 1 张 PNG 基线、插值后点到框内，实为 ${JSON.stringify(shot.outcomes.map((o) => [o.index, o.status, o.detail]))} saved=${saved.length}`,
    );
  }
  pass("路径O 元素级截图与插值", "带 frames 的 screenshot 断言对框内元素取图并捕获基线（PNG）；frames 中的 ${frameSel} 插值后点击落在框内");
}

/** 路径 O：frame 执行面（spec §4/§15）——两个随机端口服务即两个 origin */
async function runPathO(
  browser: Browser,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const servers = await startFrameServers();
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await runPathOChain(page, core, servers.originA, assertUrl);
    await runPathOBare(page, core, servers.originA, assertUrl);
    await runPathOPathErrors(page, core, servers.originA, assertUrl);
    await runPathORecapture(page, core, servers.originA, assertUrl);
    await runPathOScreenshotAndVars(page, core, servers.originA, assertUrl);
  } finally {
    await context.close().catch(() => {});
    await servers.close();
  }
}
```

`import type { Browser, BrowserType } from "playwright-core";` 改为再导入 `Page`。

- [ ] **Step 3: 接进 `main()` 与文件头**

`main()` 里 `await runPathN(pathD.workspaceId, pageUrl, core);` 之后加：

```ts
    // ⑰ 路径 O：PA 批 2 frame 执行面——跨域嵌套两层 iframe 上带 frames 的
    // 步骤真跑（正链/不带 frames 落到诱饵/路径错误立即失败/失败步补捕/
    // 元素级截图与插值）
    await runPathO(browser, core, assertUrl);
```

文件头：首段括号追加「；PA 批 2 Task 5 增路径 O」；路径 N 条目之后加一条「- 路径 O …」写明五个场景；把两处陈旧的「十二条路径」改成与实际一致（A–O 共十五条；`:4685` 附近的启动日志同理）。

- [ ] **Step 4: 跑 E2E 确认通过**

Run: `npm run test:e2e:uitest`
Expected: 退出码 0，`结果汇总：39/39 断言组通过`（原 34 组 + 路径 O 的 5 组）

Run: `npm run typecheck`
Expected: 退出码 0（E2E 文件在 `tsconfig.e2e.json` 的 include 内）

- [ ] **Step 5: 判别力抽查**

把 `resolveScope` 的函数体临时改成直接 `return page;`，重跑 `npm run test:e2e:uitest`。
Expected: 「路径O frame 执行面」红——带 frames 的点击落到顶层诱饵，随后的框内文本断言拿到「诱饵被点」而不含「1」（缺省 30 秒轮询窗后收口，所以这一轮会慢）；「路径O 路径错误立即失败」同时红。「路径O 不带 frames 落到诱饵」不受影响仍绿。改回后再跑一次，Expected: 回到 39/39。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts packages/tianshu-core/src/uitest/playwright-driver.ts
git commit -m "$(cat <<'EOF'
test(uitest): PA 批2 Task 5——E2E 路径 O：跨域嵌套 iframe 上的 frame 执行面

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

（`git add` 里带上驱动文件只是为了确保判别力抽查的临时改动已改回——提交里不应出现它的 diff。）

---

### Task 6: server E2E——⑥-b 带 `frames` 的中心用例经 server 执行

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`（文件头 ⑥ 条目 `:31-41`、`runTeamChains` 函数注释 `:652-656` 各补一句；⑥ 段的 `finally` 之后 `:1777`、⑦ 注释 `:1779` 之前加 ⑥-b）
- Test: 就是本文件的运行。

**Interfaces:**
- Consumes: server 端 `UitestExecutorService`（`parseSteps` → `makePlaywrightDriver` → `runTestSteps`，读 core dist）；`case-library/publish`、`uitest-run/case-run`、`uitest-run/run-list`、`uitest-run/run-get` 四个通道。
- Produces: 无。

- [ ] **Step 1: 重建 core dist 并测本机基线**

Run: `npm --prefix packages/tianshu-core run build`
Expected: 退出码 0

Run: `UITEST_BROWSER_PATH="C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe" npm run test:e2e:server`
Expected: 记录退出码与失败项，作为本机基线写进任务报告（本机此前未测过）。若基线本身有失败项，后续只要求「不新增失败 + ⑥-b 通过」。

- [ ] **Step 2: 加 ⑥-b**

⑥ 段 `finally` 块之后加：

```ts
  // —— ⑥-b frame 执行面（PA 批 2，spec §13 第 3 项：contentFrame 在 server
  //    执行链所用浏览器上可用）：两个随机端口 = 两个 origin 的跨域嵌套
  //    iframe；目标按钮只放最里层，顶层放一个同 id 诱饵。core dist 陈旧时
  //    frames 被 zod 剥掉——步骤快照不再逐字相等、click 落到顶层诱饵、
  //    断言失败，三处都是红不是假绿
  let framePortA = 0;
  let framePortB = 0;
  const frameB = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      "<html><body>" +
        "<button id=\"inner-btn\" onclick=\"document.getElementById('n').textContent='诱饵被点'\">诱饵按钮</button>" +
        "<span id=\"n\">诱饵计数</span>" +
        `<iframe id="nested" src="http://127.0.0.1:${framePortA}/inner"></iframe>` +
        "</body></html>",
    );
  });
  const frameA = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const isInner = (req.url ?? "/").split("?")[0] === "/inner";
    res.end(
      isInner
        ? "<html><body><button id=\"inner-btn\" onclick=\"document.getElementById('n').textContent='1'\">框内按钮</button><span id=\"n\">0</span></body></html>"
        : "<html><body><button id=\"inner-btn\" onclick=\"document.getElementById('n').textContent='诱饵被点'\">诱饵按钮</button><span id=\"n\">诱饵计数</span>" +
            `<iframe id="outer" src="http://127.0.0.1:${framePortB}/outer"></iframe>` +
            "</body></html>",
    );
  });
  try {
    await new Promise<void>((resolve, reject) => {
      frameB.once("error", reject);
      frameB.listen(0, "127.0.0.1", resolve);
    });
    framePortB = (frameB.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) => {
      frameA.once("error", reject);
      frameA.listen(0, "127.0.0.1", resolve);
    });
    framePortA = (frameA.address() as { port: number }).port;
    const frameLevels = [
      [{ by: "css", selector: "#outer" }],
      [{ by: "css", selector: "#nested" }],
    ];
    // 键序照 schema 登记序（frames 紧跟 locators）：下面的步骤快照逐字
    // 断言要求「解析再序列化」不改动键序
    const framesJson = JSON.stringify([
      { kind: "goto", url: "/" },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#inner-btn" }],
        frames: frameLevels,
      },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#n" }],
        frames: frameLevels,
        args: { text: "1" },
      },
    ]);
    const publishedFrames = (await call(
      memberRequest,
      `${label} ⑥-b 建中心用例`,
      "case-library/publish",
      {
        name: "e2e-frame 用例",
        baseUrl: `http://127.0.0.1:${framePortA}`,
        description: "e2e frame 执行面",
        stepsJson: framesJson,
        tagsJson: JSON.stringify(["e2e"]),
      },
    )) as { id: string; version: number };
    if (!publishedFrames?.id) {
      fail(
        `${label} ⑥-b 建中心用例`,
        `期望 {id}，实为 ${JSON.stringify(publishedFrames).slice(0, 200)}`,
      );
    }
    const caseRun = (await call(
      memberRequest,
      `${label} ⑥-b caseRun`,
      "uitest-run/case-run",
      { centralCaseId: publishedFrames.id },
    )) as { accepted: boolean };
    if (caseRun?.accepted !== true) {
      fail(
        `${label} ⑥-b caseRun`,
        `期望 {accepted:true}，实为 ${JSON.stringify(caseRun).slice(0, 200)}`,
      );
    }
    const frameRun = await waitForRunFinal(
      memberRequest,
      `${label} ⑥-b 单跑轮询`,
      publishedFrames.id,
      "manual",
    );
    if (frameRun.status !== "passed" || frameRun.stepPassed !== 3) {
      fail(
        `${label} ⑥-b frame 执行面`,
        `期望 passed 且 3/3 步，实为 ${JSON.stringify(frameRun).slice(0, 300)}`,
      );
    }
    // 步骤快照逐字：frames 必须原样留在快照里（server 的 parseSteps 剥了
    // 键即不等——这是陈旧 dist 的直接证据，比诱饵更早暴露）
    const frameDetail = (await call(
      memberRequest,
      `${label} ⑥-b runGet`,
      `uitest-run/run-get?runId=${encodeURIComponent(frameRun.id)}`,
      undefined,
      "GET",
    )) as UitestRunDetailWire;
    if (
      frameDetail.stepsSnapshotJson !== framesJson ||
      frameDetail.steps.some((s) => s.status !== "passed") ||
      frameDetail.steps.map((s) => s.stepTitle).join(",") !==
        "goto,act:click,expect:text"
    ) {
      fail(
        `${label} ⑥-b frame 执行面`,
        `期望步骤快照逐字保留 frames 且三步 passed，实为 ${JSON.stringify(frameDetail).slice(0, 400)}`,
      );
    }
    pass(
      `${label} ⑥-b frame 执行面`,
      `runId=${frameRun.id.slice(0, 8)}… 带 frames 的点击与断言在跨域嵌套两层 iframe 内 passed，步骤快照逐字保留 frames`,
    );
  } finally {
    for (const server of [frameA, frameB]) {
      await new Promise<void>((resolve) => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  }
```

文件头 ⑥ 条目与 `runTeamChains` 函数注释各补一句「⑥-b：带 frames 的中心用例经 server 执行（PA 批 2）」。

- [ ] **Step 3: 跑 server E2E 确认通过**

Run: `UITEST_BROWSER_PATH="C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe" npm run test:e2e:server`
Expected: 退出码 0；日志里 `⑥-b frame 执行面` 在直连链路与中继链路各一条 PASS。

Run: `npm run typecheck`
Expected: 退出码 0

- [ ] **Step 4: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts
git commit -m "$(cat <<'EOF'
test(uitest): PA 批2 Task 6——server E2E ⑥-b：带 frames 的中心用例经 server 执行

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: 导出——`spec-export` 逐层链出 `contentFrame()`

自批 3 前移（见计划层裁定 4）。不带 `frames` 的用例导出产物必须逐字不变。

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts`（import、`:89-112` `locatorExpr`、`:138`、`:223`、`:275` 三处调用、文件头注释）
- Test: `apps/tianshu-desktop/tests/uitest/spec-export.test.ts`

**Interfaces:**
- Consumes: `FramePath`（`@tianshu/core/uitest/schema`，Task 1）。
- Produces: 无新导出；`buildSpecSource` 的产物对带 `frames` 的 act / 定向 expect / wait(selector) 步骤链出作用域。

- [ ] **Step 1: 写失败的测试**

`spec-export.test.ts`：把 `expectParsable` 从「不可映射步注释占位」describe 内提到模块顶层（两个 describe 共用，函数体不变）。文件末尾追加：

```ts
describe("frames frame 路径导出（PA2 批 2）", () => {
  const frames = (...selectors: string[]) =>
    selectors.map((selector) => [{ by: "css", selector }]);

  it("act 带 frames → page.locator(外层).contentFrame().locator(内层).contentFrame() 之后再接动作", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#btn" }],
          frames: frames("#outer", "#nested"),
        },
      ]),
    });
    expectLine(
      code,
      'await page.locator("#outer").contentFrame().locator("#nested").contentFrame().locator("#btn").click();',
    );
    expectParsable(code);
  });

  it("frame 层六种 hint 都能导出，每层只取首提示", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "hover",
          locators: [{ by: "testId", id: "btn" }],
          frames: [
            [{ by: "role", role: "main" }, { by: "css", selector: "#x" }],
            [{ by: "testId", id: "f2" }],
          ],
        },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#a" }],
          frames: [[{ by: "label", label: "外框" }]],
        },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#b" }],
          frames: [[{ by: "placeholder", text: "搜" }]],
        },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#c" }],
          frames: [[{ by: "text", text: "面板" }]],
        },
      ],
    });
    expectLine(
      code,
      'await page.getByRole("main").contentFrame().getByTestId("f2").contentFrame().getByTestId("btn").hover();',
    );
    expectLine(
      code,
      'await page.getByLabel("外框").contentFrame().locator("#a").click();',
    );
    expectLine(
      code,
      'await page.getByPlaceholder("搜").contentFrame().locator("#b").click();',
    );
    expectLine(
      code,
      'await page.getByText("面板").contentFrame().locator("#c").click();',
    );
  });

  it("expect text 与 wait selector 带 frames 同样链出", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#t" }],
          args: { text: "ok" },
          frames: frames("#outer"),
        },
        {
          kind: "wait",
          for: "selector",
          locators: [{ by: "css", selector: "#w" }],
          frames: frames("#outer"),
        },
      ]),
    });
    expectLine(
      code,
      'await expect(page.locator("#outer").contentFrame().locator("#t")).toContainText("ok");',
    );
    expectLine(
      code,
      'await page.locator("#outer").contentFrame().locator("#w").waitFor();',
    );
  });

  it("frames: [] 与不带 frames 的产物逐字相同", () => {
    const withEmpty = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#btn" }],
          frames: [],
        },
      ]),
    });
    const without = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#btn" }],
        },
      ]),
    });
    expect(withEmpty.code).toBe(without.code);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/spec-export.test.ts`
Expected: FAIL 3 条——带 frames 的产物仍是 `page.locator("#btn").click();`（frames 被忽略）。

- [ ] **Step 3: 实现导出**

`spec-export.ts`：import 补 `FramePath`。`locatorExpr` 拆成三段（`:89-112` 整体替换）：

```ts
/** 单 hint → 定位方法调用（不带作用域前缀）：只取首提示（回退候选不
 *  导出，头注释已注明） */
function hintCall(hint: LocatorChain[number]): string {
  switch (hint.by) {
    case "role":
      return hint.name === undefined
        ? `getByRole(${q(hint.role)})`
        : `getByRole(${q(hint.role)}, { name: ${q(hint.name)} })`;
    case "text":
      return `getByText(${q(hint.text)})`;
    case "label":
      return `getByLabel(${q(hint.label)})`;
    case "placeholder":
      return `getByPlaceholder(${q(hint.text)})`;
    case "testId":
      return `getByTestId(${q(hint.id)})`;
    case "css":
      return `locator(${q(hint.selector)})`;
  }
}

/** 定位作用域表达式：无 frames → page；带 frames → 逐层 .contentFrame()
 *  （与 driver 的 resolveScope 同写法，每层同样只取首提示） */
function scopeExpr(frames: FramePath | undefined): string {
  return (frames ?? []).reduce(
    (expr, level) =>
      level[0] === undefined ? expr : `${expr}.${hintCall(level[0])}.contentFrame()`,
    "page",
  );
}

/** 定位链 → locator 表达式；缺省/空链兜底 body（driver chainOrBody 同口径） */
function locatorExpr(
  chain: LocatorChain | undefined,
  frames?: FramePath,
): string {
  const hint = chain?.[0];
  const call = hint === undefined ? 'locator("body")' : hintCall(hint);
  return `${scopeExpr(frames)}.${call}`;
}
```

三处调用改为 `locatorExpr(step.locators, step.frames)`（`actLines`、`expectLines`、`waitLines` 的 selector 分支）。文件头注释补一句 frames 导出口径。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/spec-export.test.ts`
Expected: PASS（原有用例全绿，新增 4 条全绿）

Run: `npm run typecheck`
Expected: 退出码 0

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts apps/tianshu-desktop/tests/uitest/spec-export.test.ts
git commit -m "$(cat <<'EOF'
feat(uitest): PA 批2 Task 7——spec 导出逐层链出 contentFrame()

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: 文档同步与台账

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§0.3、§4、§5、§11、§12、§13、§15）
- Modify: `docs/architecture/complexity-budget.md`（仅当执行中有审阅判定「可留」的次要项时登记）

**Interfaces:**
- Consumes: Task 1–7 的最终实现与各任务报告。
- Produces: 无代码。

- [ ] **Step 1: 设计文档同步**

- **§0.3** 表末追加本计划「写计划时的实测依据」里的七条，来源列写「PA 批 2 计划期探针，2026-12-10，Chromium 159 / playwright-core 1.65.1」。
- **§4「驱动」**：`resolveScope` 一条改为写明三层守卫（替身缺 `contentFrame`；层命中多个元素——实测 `count()` 不报 strict、静默取其一；进入后首查 body，层元素不是 iframe 即抛）与「永久性错误立即上抛、不进轮询；层未命中仍是普通的定位链未命中」；补一句「act 与 wait(selector) 的轮询每轮重新解析作用域」。补「Runner」一条的依据：frame 路径错误以异常离开驱动，runner 现有规则「驱动抛错即该步 failed」使其不经 `not` 反转，所以仍只有两处透传。
- **§4** 补三条细化：`expect` 臂 `frames` 与 `maskLocators` 互斥（schema 拒收）；`frames: []` 合法且等于主 frame；`expect` 的 `url` / `title` 与 `wait` 的非 selector 各态忽略 `frames`。
- **§4** 插值一句标注归属：「drag 的 `to` 链参与插值；上传文件的 `content` 不插值」属动作面批次（批 4——`drag` / `upload` 那时才进 schema），本批只落 `frames` 的插值。
- **§5**「摘要与导出」：导出一条移到 §4（已随批 2 落地），§5 只留摘要。
- **§11**：「存量」一条里 `uitest_extract` / `uitest_expect` 对 iframe 内元素不可达的表述更新为「重放执行面已随批 2 打通；会话工具面的 `frames` 入参与文案提示留给批 3」。追加「PA 批 2 批间已知限制」：带 frames 的步骤在编辑器表单里不可见不可编（JSON 模式可编）、摘要不带 frame 前缀、自愈走轨迹回写时 frames 不在轨迹里——均由批 3 清偿。
- **§12** 表：批 2 一行加「导出链出 `contentFrame()`（自批 3 前移）」与「server E2E ⑥-b」；批 3 一行去掉「导出」。
- **§13**：第 2 项记实证结果（当前 dist 对五种步骤均静默剥离 `frames`）；第 3 项记「server E2E ⑥-b，本机以缓存的 chromium-1255（与 Docker 基座同 revision）验证」；第 7 项记三条文案的归类（两条 selector、一条 unknown，均不是 network）。
- **§15**：「路径 N（iframe 与 ref 回归）」改为「路径 O」，并注明执行面部分随批 2 落地、按 ref 部分随批 3；「路径 O（动作面）」改为「路径 P」。
- **§4** 末尾或 §14 补一句：批 2 不产生 P0、P1 级欠账。

- [ ] **Step 2: 台账**

打开 `docs/architecture/complexity-budget.md`，若前面各任务的审阅报告里有「判定可留」的次要项（按控制器台账里的记录），逐条登记为 P2（`# / 欠账 / 来源 / 清偿路径` 四列，照 P2-3、P2-4 的写法）；没有就不动这个文件。

- [ ] **Step 3: 收尾验证**

Run: `npm run lint`
Expected: 退出码 0

Run: `npm run typecheck`
Expected: 退出码 0

Run: `npm run test:packages -- packages/tianshu-core/src/uitest`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md
git commit -m "$(cat <<'EOF'
docs(uitest): PA 批2 Task 8——设计同步（实测事实、§4 机制、路径字母）与台账

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

（若 Step 2 动了台账，`git add` 里加上 `docs/architecture/complexity-budget.md`。）

---

## 合入主树之后

- `npm --prefix packages/tianshu-core run build`（或 server 侧 `npm run sync:core`）刷新 dist——server 的 jest 与团队重放读的是 dist，不刷新则 `frames` 被静默剥离。
- 批 3 起步前先读 §11「PA 批 1 终审遗留」与本批新增的「PA 批 2 批间已知限制」。

---

## 执行后记（2026-12-11，控制器补记）

本节记录执行期间发现的计划笔误、控制器裁定与留给终审分流的次要发现。计划正文保持原样，以本节与提交为准。

### 计划勘误（正文与实况不符之处）

| 位置 | 正文怎么写 | 实际落地 |
|---|---|---|
| Task 1 测试样例 | `frames: outer`（7 处）——`outer` 是单层定位链，而 `frames` 是链的数组 | 全部改为链数组（`[outer]` 或具名 `single: FramePath`）；正文已同步勘误 |
| Task 2 Step 3 | 四臂各写一段 3 行的内联条件展开 | 抽成助手 `framesField(step, vars)`，四臂各一行（裁定：逐字重复 4 次违反 DRY 规则） |
| Task 3 测试与实现 | 「`frames: []` 原样透传」，钉成两参调用 | runner 加归一助手 `effectiveFrames`：缺省与空数组都不传（裁定：全局约束「缺省**或空数组**时驱动调用形状逐字不变」）；新增用例由 7 条变 8 条 |
| Task 3 Step 4 | 「新增 7 条全绿」 | 8 条 |
| Task 4 测试集 | 永久性错误只测了 `probeVisible` 路径 | 补一条 `withLocator` 路径的用例——实现者的变异检查显示公共壳里那行重抛原本没有测试守 |
| Task 4 Step 4 | `withLocator` 七处调用的替换模式 | 给的字面模式只命中四处（`enabled` / `editable` / `checked` 是无花括号的箭头函数），按「七处」的意图补齐 |
| Task 5 Step 5 | 「两组断言红」 | 脚本的 `fail` 是 fail-fast，变异态原样跑停在第一处红；其余组须逐场景探针观察 |
| Task 5 场景四 | 只断言捕获到基线 | 补尺寸判别（顶层诱饵 `#only-frame` 定框 600×120，基线须等于框内元素的真实框）；场景一末尾的必败断言加 `timeoutMs: 300` |
| Task 6 注释与 Review Focus 第 5 条 | 「core dist 陈旧时步骤快照不再逐字相等」 | 不成立：服务端发布与 run 快照都是原样存 `stepsJson`，不解析再序列化；判别力来自诱饵（实测去掉 `frames` 后点击落到诱饵、断言失败）。逐字断言本身仍然成立 |
| Task 6 Step 1 | 「该脚本会用 dev 库模型做一次真实调用」 | 本机解析不到可用模型，两条链路的模型依赖面都是跳过 |
| Task 7 第二个用例 | `JSON.stringify([ … ],` 缺一个右括号 | 补 `)` |

### 运行事实（本机，2026-12-11）

- 桌面 E2E：39/39，整轮约 1 分 53 秒。
- server E2E：基线 48/48 → 改动后 50/50，整轮约 78–95 秒；首次运行需在 `apps/tianshu-server` 跑一次 `npm run prisma:generate`（本机生成的 Prisma client 陈旧会让服务端构建红）；之后可用 `TIANSHU_E2E_SKIP_BUILD=1` 跳过重复构建。
- 证据边界：server 侧验证用的是本机 Windows 版 chromium-1255、两个 origin 同站（`127.0.0.1` 不同端口）。spec §13 第 3 项点名的是 server Docker 基座（Linux）与跨站进程隔离路径，本机都没有走到。
- core `locator` 最小面类型的名字含大小写易混段：本批两次手写出错，此后一律照抄文件原文。

### 留给终审分流的次要发现

任务审阅没有严重或重要发现；下列次要项按文件归并，由整分支审阅决定哪些在合并前必须修。

- `schema.ts` / `schema.test.ts`：`frames: []` 与 `maskLocators` 也被互斥拒收（谓词只判 `undefined`）；`framesOf` 用例只验证 act 与 expect；往返用例不断言键序；没钉「恰 3 层合法」；单条定位链直写 `frames` 时报英文默认文案。
- `interpolate.ts` / `interpolate.test.ts`：`interpolateStep` 的「全插值面」注释没列 frames；可选 `locators` 的条件展开在三臂各一份（存量）；「不落 frames 键」只锚 act 臂。
- `runner.ts` / `runner.test.ts`：带 frames 时 `locatorScreenshot` 被拒 → 判 failed 没有带 frames 的用例；`capture` 脱离 `driver` 调用（实现方若用 `this` 会出问题）。
- `playwright-driver.ts` / 测试：wait(selector)「每轮重新解析作用域」没有用例守；「无法进入——<原因>」的原因后缀没有驱动侧单测；「忽略 frames」只钉了 url 一态；`act: scroll` 带 frames 时仍是页面级 wheel；`pollUntil` 的注释没提 frame 例外。
- `failure-classify.test.ts`：`.not.toBe("network")` 是弱断言（实际为 `unknown`）；可选加固是把 `frame 路径` 加进 selector 规则。
- 桌面 E2E 路径 O：场景一的 `wait` 步对 frames 没有判别力；场景二的时间闸注释说过头；注释编号与文件头对不上；`runPathO` 里 `newContext()` 在 `try` 之前。
- server E2E ⑥-b：run-get 与终态两处断言的失败明细不够定位；段头注释少说了中间层诱饵；两个 origin 同站。
- `spec-export.ts` / 测试：`frames: []` 对比用例不断言 `error`；新 describe 多数用例没过 `expectParsable`；`locatorExpr` 的 `frames` 是可选参。
- 存量、非本批引入（提请用户判断）：`expect.maskLocators` 不在插值面，mask hint 里的 `${变量}` 原样到达驱动（EN12 批 4 起）；`CLAUDE.md` 对 `test:e2e:uitest` 的注释仍写「七路径」。

### 终审分流（2026-12-11）

整分支终审（`.superpowers/sdd/2026-12-10-uitest-perception-action-batch2/final-review-report.md`，范围 `cc884ce1..d600f088`，20 个提交；2026-12-12 变基后该范围另含远端提交 `9aa248d9`，不在终审范围内）结论「修完可合并」：无 Critical，不变量守住。本轮是终审后的唯一一轮修复，分三个提交；完整记录在同目录 `final-fix-report.md`。

**本轮修了什么**

- 代码（`7931183a`）：
  - 修复 A：`schema.ts` expect 臂 `frames` × `maskLocators` 互斥谓词——`frames: []` 不再触发（空数组 = 主 frame）。
  - M-6：`framePathSchema` 外层 / 内层 `z.array` 各加一条中文 invalid_type 文案（单层也要写成数组的数组）；zod 4.6.7 第二参字符串写法实测生效。
  - E-1：`runner.ts` 失败步补捕改 `capture.call(driver, …)`，加钉测。
  - M-5：八个定向 matcher 带 frames + `not: true`、路径不唯一时逐个拒绝的表驱动用例（两处壳各做一次变异证伪）。
  - 钉测：四臂产物键序 = 登记序、恰 3 层合法；`failure-classify.test.ts` 弱断言收紧为 `toBe("unknown")`。
  - 注释：`interpolateStep` JSDoc 列上 frames、`locatorScreenshot` 文档、`pollUntil` JSDoc、同源 import 合并、`serializeSteps` 注释改准。
- E2E 注释与输出文案（`53b79132`，断言 / 步骤 / 夹具零改动）：路径 O 的「跨域嵌套」改「跨源嵌套（两个 `127.0.0.1` 端口，同站）」；`runPathOChain` 头注释末句归位；函数注释场景编号补到一~五、与文件头和 spec §15 对齐；「各层定位链里的 `${变量}`」改「第 1 层」；时间闸注释与通过文案改准（8 秒闸只对「不唯一」一态有判别力）；「假红不假绿」加「仅指正向步骤」的限定；⑥-b 段头注释补中间层诱饵。
- 文档（本节所在提交）：spec §4（键序规则的真实成立路径、失败聚类措辞、判唯一比的是什么、无轮询窗的三处、第四条文案、互斥与中文文案）、§13 第 2 项（三类假绿与升级顺序）、第 3 项（跨源同站 + 终审跨站探针）、第 7 项、§14（混版本假绿风险 + 入册五行）、§15 路径 O、§0.3（来源按子句拆注 + 跨站与旧端形态两行 + 用词说明）、§11（补两条限制与自愈边界）、§17 标题；台账 P2-3 标注与 P2-5 … P2-9。

**不入册——留批 3 动到同一文件时顺手**

均为测试卫生、注释或可诊断性小项，不必进台账；按文件归并。

- `schema.test.ts`：`framesOf` 用例缺 extract / wait 正值与 branch 负值。（键序、恰 3 层两条本轮已钉；`single` 与 `[outer]` 并存属纯风格，不处理。）
- `interpolate.ts` / `interpolate.test.ts`：「不落 frames 键」只锚 act 臂、「空数组保留」只锚 wait 臂；测试对「原地改动入参」不敏感；可选 `locators` 的条件展开三臂各一份（存量）——批 4 加 `to` 时一并收。
- `runner.ts` / `runner.test.ts`：带 frames 时 `locatorScreenshot` 被拒 → 判 failed，没有带 frames 的专用用例（通用「抛错即 failed」加透传用例合起来已覆盖）；`runner.test.ts:1711` 存量 TS18048，不处理。
- `playwright-driver.ts` / 测试：wait(selector)「每轮重新解析作用域」没有用例守（终审探针实证行为正确）；「无法进入——<原因>」的原因后缀没有驱动侧单测；「忽略 frames」只钉了 url 一态；`actStep` 探针的 try/catch 与 `pollUntil` 重复（`withLocator` / `probeVisible` 的不是冗余）；selector 词表不必补 `frame 路径`（现有归类成立，不处理）。
- 桌面 E2E 路径 O（`e2e-uitest-smoke.ts`）：场景一的 `wait` 步对 frames 没有判别力（三层都有 `#only-frame`）——批 3 在路径 O 追加断言时给最里层加独有 id；`runPathO` 里 `newContext()` 在 `try` 之前（窗口极窄，脚本结尾强制 `process.exit`）；`[frameLevel("#outer"), frameLevel("#nested")]` 三处重复与 `main()` 缺空行属测试脚本风格，不处理。
- server E2E ⑥-b（`console/e2e-smoke.ts`）：run-get 与终态两处断言的失败明细不够定位。
- `spec-export.ts` / 测试：`frames: []` 对比用例不断言 `error` 为 null；新 describe 多数用例没过 `expectParsable`，缺引号 / 换行样例；缺 frame 层 role 带 name 等组合用例；`locatorExpr` 的 `frames` 是可选参——批 3 动导出时改必填；`scopeExpr` 空层分支不可达与 `hintCall` 注释措辞属防御分支，不处理。
- 不处理的其余：frames 插值后到驱动没有单测回归钉（E2E 场景五已覆盖）；`frames: []` 的步骤带键进 `driver.*`（驱动兜底已有用例）；两份实现者报告里的引证与验证缺口（报告文字）。

**入复杂度预算台账的五项**（`docs/architecture/complexity-budget.md`，均 P2）

- P2-5：`extract` / 元素级截图 / 失败步补捕的定位解析没有轮询窗——批 3/4 三处复用 act 的轮询窗。
- P2-6：`act: scroll` 带 `frames` 仍是页面级滚轮——批 3 编辑器不给 scroll 提供框架区块，或批 4 实现 frame 内滚动。
- P2-7（存量，提请用户裁定）：`expect count` 的 `expected=0` 在元素不存在时恒失败。
- P2-8（存量，提请用户裁定）：`expect.maskLocators` 不在插值面。
- P2-9：混版本下带 `frames` 的用例缺少能力门控；两条 E2E 夹具同站，跨站只有终审一次性探针——批 3 评估发布 / 同步前的版本门控，并把夹具中间层换成 `localhost`。
- 另：P2-3 标注 D2 的重放执行面已随批 2 清偿。

**两条观察（不改代码）**

- 元素被遮挡时 `locator.click()` 会等满 Playwright 缺省的 30 秒动作超时，步骤报的是 runner 的「步骤超时」而不是 Playwright 的「intercepts pointer events」——存量行为，主 frame 同样如此（终审探针途中发现）。
- 隐藏、0×0、frameset、`<object>` 内嵌的 frame 未测——本批未声明支持。

**修复波复审后带着合并的次要项（控制器补记）**

终审修复波的范围内复审判「全部已修、无新的严重或重要问题」。以下次要项留着，批 3 动到同一文件时顺手：

- 设计文档 §11（`frames` 写成单条定位链那条）：「绕过 `parseSteps` 会报 `chain.map is not a function`」只对单条定位链形态成立；写成单条 hint 对象时是 `frames.map is not a function`（`interpolate.ts` 的 `interpolateFrames` 对 `interpolateChain`）。
- 设计文档 §0.3「无轮询窗的三处」一行：行内数据只有 `extract` 一处，元素级截图与补捕只有代码依据；§4 把三处一并指向该行，证据标注略宽。
- `playwright-driver.test.ts` 里八个定向 matcher 的表驱动用例：在「错误被吞」的变异下表现为 5 秒测试超时而不是即时的断言失败（能抓到，诊断信息偏弱）。
- 设计文档 §13 第 2 项主句、§14 摘要与复杂度预算台账 P2-9 的第 (1) 类假绿只列 `expect` / `extract`，比依据子条少了 `act` 与带 `locators` 的 `wait for:"selector"`。
- server E2E ⑥-b 段头的「是红不是假绿」没有加「仅本场景正向步骤」的限定。
- 「往返零改写」的宽松说法仍在 `schema.ts`（`parseSteps` 上方）与设计文档 §15 一处；准确说法是「逐键等值，产物键序为登记序」。
- `playwright-driver.ts` 文件头与 `resolveScope` 上方的注释仍写「iframe 晚渲染属轮询中间态」——对轮询面（act / expect / wait(selector)）成立，对 extract / 元素级截图 / 补捕不成立。
- 设计文档 §0.2、§0.3、§5、§10 仍有「跨域」一词（§0.3 的用词说明只覆盖该表与计划文）。
- `failure-classify.test.ts` 里「当前驱动不支持 frame 定位」的用例标题仍写「不被误归为 network」，与收紧后的断言（`toBe("unknown")`）不同步。
