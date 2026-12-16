# 录制器补充修复（`change` 只对 `<select>` 上抛）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清偿复杂度台账 P2-13 的 `change` 部分——录表单时文本框失焦多录一步非法的 `act select`、`<select>` 的选择多录一步 `act fill`。

**Architecture:** 只动注入脚本 `capture-script.ts` 的两个 handler：`change` 只在目标是 `<select>` 时上抛，`<select>` 的 `input` 不上抛。折叠规则、录制宿主、渲染层、IPC 层与 core 零改动。桌面 E2E 新增路径 S（录表单 → 回放）在真浏览器上钉住。

**Tech Stack:** TypeScript；Vitest（jsdom 里求值注入脚本）；Playwright headed 真事件（桌面 E2E `tests/ai/uitest/e2e-uitest-smoke.ts`）。

**Spec:** `docs/superpowers/specs/2026-12-06-uitest-recorder-design.md`（§2 的捕获清单写的是「`change`（select）」——本次把实现拉回设计）；`docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md` §10（录制器的落地面）与 §11（已知边界里 P2-13 那一条）。

## Global Constraints

- 录制器是桌面独有；产物步骤只用既有 schema。core、渲染层、IPC 层、`recorder-fold.ts`、`recorder-host.ts` **零改动**。
- 脚本体纯 ES5（无模板字面量、无 `let` / `const`）；只认受信事件（`isTrusted`）的信任门不变；**录制器不读取本机文件内容**。
- 新函数不超过 20 行；同样的代码出现两次即抽函数；生产代码禁用 `console`；所有异常必须处理。
- 文档不写提交号；指代本次改动一律写「PA 批 5 补充修复（2026-12-16）」。
- E2E 的录制恒 headed、独立 browser 实例；无显示环境照既有口径记 SKIP。
- 分支 `uitest-recorder-change-select`（自 `main` 切出，本计划是它的首个提交）；不 push；合并方式由用户定。`CLAUDE.md` 由控制器改，实现者不改。

## Review Focus

1. 文本框打完字按 Tab 失焦（之后没有点击）——不多录，末步 `fill` 照常在停止录制时上浮：Task 2 路径 S 的第 5–6 步。
2. `<select>` 用键盘改选（没有 click）——恰录一步 `act select`：Task 1「select：input 不上抛」+ Task 2 路径 S 的第 4 步。
3. `<select>` 用鼠标点开再选——录出 `click` + `select` 两步，不丢 `click`（修过头会丢）：Task 1「select 自身的 click 照常上抛」（变异 3 证明它能红）。
4. 勾选框 / 单选框 / 文件输入的既有分流不被波及：Task 1 Step 4 里那个 describe 的五个既有用例照绿。
5. 录下来的步骤回放得了——非法步要到回放才报错：Task 2 路径 S 的回放段（六步全 passed、表单值一致）。

---

## 计划层裁定（Task 3 登记进 spec §17 #131–#135）

1. **修法只落注入脚本，fold 不加按元素类型的过滤**：`change` 的事件载荷不带标签名，fold 分不出 `<select>` 与文本框；脚本侧收口后，规则 4「`change` → `act select`」自洽。
2. **`<select>` 不并入「自成一体的输入」（`specialInput`）**：它的 `click` 照常上抛。勾选框 / 单选框 / 文件输入的 `click` 不上抛，是因为勾选态已由 `toggle` 代表、点了会把状态翻回去；`<select>` 的 `click` 不改值，重放合法。
3. **同一家族的「聚焦按钮上按 Enter 录出 `press` + 受信 `click` 两步」不在本次修复里**（台账 P2-13 的清偿路径写的是「Enter 家族另议」）：拆出新行 P2-14，待用户定夺。
4. **E2E 里 `<select>` 的改选用键盘驱动**（`page.focus` + 方向键）：`selectOption` 派发的 `input` / `change` 不可信（实测，见下）。方向键驱动只在 Windows 上实证——macOS 上闭合的下拉框按方向键会弹出原生菜单（未实测），记进 §11 的已知边界，不加平台分支、不加 SKIP。
5. **路径 S 的夹具给两个文本控件加 label，同类无名控件的回放缺陷另行入册**（执行期追加，2026-12-16）：简报夹具原样的裁剪跑红在回放第 1 步——`getByRole('textbox')` 命中 2 个（夹具的两个文本控件都没有名字）：`computeChain` 对求不出 name 的元素把裸 role 提示排在链首（`capture-script.ts`），驱动的 `firstMatchedLocator` 取第一个 `count() > 0` 的提示而不查唯一（core 的 `playwright-driver.ts`）。改它要动 core 驱动或录制器的定位链设计，超出本次范围——记台账 P2-15、spec §0.2 的 D6 与 §11，由用户定夺。

## 实测依据（计划期探针，2026-12-16）

Windows 10、headed、E2E 缓存的 Chromium（`chromium-1255`）与 `playwright-core` 1.65.1；探针 `.superpowers/plan-notes/probe-rec-select-trust.mjs`（git-ignored）。

| 事实 | 数据 |
|---|---|
| `page.selectOption` 派发的 `input` / `change` | 都 `isTrusted === false`——过不了注入脚本的信任门，不能用来驱动录制 |
| `page.focus("#color")` + `keyboard.press("ArrowDown")` | 受信 `keydown` → `input` → `change`，值 `a → b`；不弹原生菜单，没有 `click` |
| 文本框失焦的 `change` | 受信。点别处的事件序是 `change, blur, click`；按 `Tab` 失焦同样有受信 `change` |
| `page.click("#color")`（点开原生下拉）+ `ArrowDown` + `Enter` | 事件序是 `click, input, change, click`——Enter 让浏览器再派发一次受信 `click`；不采用 |
| `page.click` / `page.fill` | `click` 与 `input` 受信（批 5 已实证；路径 G 的依据） |

---

### Task 1: 注入脚本——`change` 只对 `<select>` 上抛

**Files:**

- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/capture-script.ts`（头注释的载荷形态段 :23–30；助手区 :229–238；`handleInput` :336–342；`handleChange` :344–358）
- Test: `apps/tianshu-desktop/tests/uitest/capture-script.test.ts`（头注释 :18–21；新增一个 describe，接在「勾选框 / 单选框 / 文件输入（PA 批 5 规则 8 / 12）」那个 describe 之后）

**Interfaces:**

- Consumes: 既有测试助手 `mountBody` / `boot({ send })` / `dispatched` / `clickViaHook` 与命名空间消费面 `ns.__emitForTest` / `ns.computeChain`。
- Produces: DOM `change` 事件只在目标是 `<select>` 时上抛 `{ type: "change", chain, value, ts }`（`value` 是选中项的 value、不是选项文案），其余元素的 `change` 不上抛；DOM `input` 事件在目标是 `<select>` 时不上抛；其余上抛形态不变。Task 2 的路径 S 依赖这两条。

- [ ] **Step 1: 写失败测试**

```ts
describe("change 只对 select 上抛（PA 批 5 补充修复，清偿台账 P2-13）", () => {
  const types = (send: ReturnType<typeof vi.fn>) =>
    send.mock.calls.map((c) => (c[0] as { type: string }).type);

  it.each([
    ["文本输入", '<input id="t" />'],
    ["textarea", "<textarea id=\"t\"></textarea>"],
    ["数字输入", '<input id="t" type="number" />'],
  ])("%s：input 上抛、change 不上抛（失焦不多录）", (_label, html) => {
    mountBody(html);
    const send = vi.fn();
    const ns = boot({ send });
    const el = document.getElementById("t") as HTMLInputElement;
    el.value = "7";
    ns.__emitForTest(dispatched(el, new Event("input", { bubbles: true })));
    ns.__emitForTest(dispatched(el, new Event("change", { bubbles: true })));
    expect(types(send)).toEqual(["input"]);
  });

  it("select：input 不上抛；change 上抛恰一条 { type: change, chain, value, ts }", () => {
    mountBody(
      '<select id="s"><option value="a">A</option><option value="b">B</option></select>',
    );
    const send = vi.fn();
    const ns = boot({ send });
    const select = document.getElementById("s") as HTMLSelectElement;
    select.value = "b";
    ns.__emitForTest(dispatched(select, new Event("input", { bubbles: true })));
    ns.__emitForTest(dispatched(select, new Event("change", { bubbles: true })));
    expect(types(send)).toEqual(["change"]);
    expect(send.mock.calls[0][0]).toEqual({
      type: "change",
      chain: ns.computeChain(select),
      value: "b",
      ts: expect.any(Number),
    });
  });

  it("select 自身的 click 照常上抛（select 不并入「自成一体的输入」）", () => {
    mountBody('<select id="s"><option value="a">A</option></select>');
    const send = vi.fn();
    const ns = boot({ send });
    clickViaHook(ns, document.getElementById("s")!);
    expect(types(send)).toEqual(["click"]);
  });
});
```

同文件头注释 :18–21 里的「其余照旧 change」改成「只有 `<select>` 上抛 change、其余元素的 change 与 `<select>` 的 input 不上抛（PA 批 5 补充修复）」。

- [ ] **Step 2: 跑红**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/capture-script.test.ts --reporter=verbose`
Expected: 48 条里 4 红 44 绿。红的是三个「input 上抛、change 不上抛」与「select：input 不上抛」，失败信息都是实得 `["input", "change"]`。「select 自身的 click 照常上抛」在修复前就绿——它防的是修过头，靠 Step 5 的变异 3 证明能红。

- [ ] **Step 3: 实现（`capture-script.ts`）**

1. 助手区 `isFileInput` 之后加 `function isSelect(el)`：`<select>` 判定（`el.tagName.toLowerCase() === "select"`），带一行注释说明 `change` 载荷只代表它的选择。
2. `handleInput`：早退条件改成 `specialInput(el) || isSelect(el)`。
3. `handleChange`：`filechange` 分支之后、上抛 `change` 之前加 `if (!isSelect(el)) { return; }`。
4. `handleChange` 上方的注释与头注释的载荷形态段改成三段分流——勾选框 / 单选框 → `toggle`、文件输入 → `filechange`、`<select>` → `change`——并写明其余元素的 `change` 与 `<select>` 的 `input` 不上抛及原因（文本输入失焦的 `change` 会被规则 4 折成非法的 `act select`；`<select>` 的 `input` 会多录一步 `act fill`）。

`handleChange` 改后不超过 20 行。

- [ ] **Step 4: 跑绿**

Run: Step 2 的命令，外加 `tests/uitest/recorder-fold.test.ts tests/uitest/recorder-host.test.ts`
Expected: `capture-script` 48 条全绿；`recorder-fold` 41、`recorder-host` 74 照绿（两个消费方零回归）。

- [ ] **Step 5: 变异（三个，各：改 → 跑 → 恰红 → 反向 Edit 还原 → 跑绿）**

1. `handleChange` 去掉 `isSelect` 守卫 → 恰红三个「input 上抛、change 不上抛」，其余 45 绿。
2. `handleInput` 去掉 `|| isSelect(el)` → 恰红「select：input 不上抛」。
3. `specialInput` 并入 `isSelect`（`return isCheckInput(el) || isFileInput(el) || isSelect(el);`）→ 恰红「select 自身的 click 照常上抛」（实得 `[]`）。

- [ ] **Step 6: lint 与 typecheck**

Run: `npm run lint`、`npm run typecheck`（仓库根）
Expected: 各 0 错误。

- [ ] **Step 7: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/recorder/capture-script.ts apps/tianshu-desktop/tests/uitest/capture-script.test.ts
git commit -m "fix(uitest): 录制器补充修复 Task 1——注入脚本 change 只对 select 上抛、select 的 input 不上抛" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 2: E2E——路径 S「录表单 → 回放」与路径 G 的注释订正

**Files:**

- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（头注释与路径清单 :1–9、:250–283；夹具与期望常量 :5745–5830；路径 G 的注释 :7747–7753；`recAct` :8139–8150；`expectRSequence` :8261–8272；路径 R 一节之后新增路径 S 一节；`main()` 的启动日志 :8417 与末尾调用 :8906–8909）

**Interfaces:**

- Consumes: Task 1 的两条上抛契约；既有共用件 `createRecorderRig(chromium, resolution)` / `withRecorderRig(rig, startUrl, label, servers, body)` / `expectRecorderClosed(sink, core, label)` / `waitRecSteps(sink, count, what, owner)` / `expectDeep` / `shows` / `css` / `htmlPage` / `startActionServers()`（返回 `{ originA, close }`）/ `core.makePlaywrightDriver(page)` / `core.runTestSteps(driver, steps, { assertUrl })`。
- Produces: `runPathS(browser, chromium, resolution, core, assertUrl)`（`assertUrl: (url: string) => string | null`，同 `runPathA` 的入参）；`recSClose(rig, browser, originA, core, assertUrl)`；`recAct` 增 `owner` 形参；`expectActionTails(steps, expectedActions, expectedTails, owner)`。桌面 E2E 由 60 条变 61 条。

- [ ] **Step 1: 夹具与期望常量**

接在 `REC_LINK_SETTLE_MS` 之后；`ACTION_PAGES`（注释改成「路径 P / Q / R / S 夹具路由表」）加一行 `"/rec-form": REC_FORM_PAGE,`。

```ts
/** 路径 S 夹具（PA 批 5 补充修复）：一张最简表单——文本框、下拉框、多行文本，
 *  外加一个中性按钮（把焦点从输入框挪走，让失焦的 change 真的发生）。两个文本
 *  控件带 label：页面上有两个以上同类无名控件时，链首的裸 role 提示会命中多个，
 *  驱动取第一个命中的提示而不查唯一，回放报 strict mode violation——存量缺陷，
 *  见复杂度台账 P2-15，不在本路径的覆盖内 */
const REC_FORM_PAGE = htmlPage(
  '<label for="name">姓名</label><input id="name" /><select id="color">' +
    '<option value="a">红</option><option value="b">蓝</option><option value="c">绿</option>' +
    "</select>" +
    '<label for="note">备注</label><textarea id="note"></textarea><button id="inc">加一</button>',
);
/** 路径 S 期望的六步动作（与三个驱动的先后一一对应） */
const REC_S_ACTIONS = ["click", "fill", "click", "select", "click", "fill"];
/** 路径 S 期望的六步定位链尾 */
const REC_S_TAILS = ["#name", "#name", "#inc", "#color", "#note", "#note"].map(
  css,
);
/** 路径 S 期望的三个带值步的 value（select 步是选中项的 value、不是选项文案） */
const REC_S_VALUES = ["天枢录制", "b", "备注"];
/** 路径 S 回放后表单三个控件的值（与录制时一致） */
const REC_S_FORM_VALUES = { name: "天枢录制", color: "b", note: "备注" };
/** Tab 失焦之后、stop 之前的静默等待：守卫缺失时 Tab 失焦多出的 act select 要经
 *  binding 回环才到宿主，早于它 stop 会把它关在闸外——收口断言前留出的余量 */
const REC_S_TAB_SETTLE_MS = 300;
```

- [ ] **Step 2: `recAct` 增 `owner`、抽共用的序列断言**

- `recAct` 的签名改成 `recAct(sink, count, what, owner, action)`，`waitRecSteps` 传 `owner`；路径 R 的三处调用补上 `"路径R"`。
- 新增下面的助手；`expectRSequence` 的前两段深等改成调它（行为不变），路径 S 也用它。

```ts
/** 动作序列与定位链尾逐项深等（路径 R / S 共用） */
function expectActionTails(
  steps: UitestStep[],
  expectedActions: readonly string[],
  expectedTails: readonly unknown[],
  owner: string,
): void {
  const actions = steps.map((s) => (s.kind === "act" ? s.action : s.kind));
  expectDeep(actions, expectedActions, `${owner} 动作序列`, shows(actions));
  const tails = steps.map((s) =>
    s.kind === "act" ? s.locators.at(-1) : undefined,
  );
  expectDeep(tails, expectedTails, `${owner} 定位链尾`, shows(tails));
}
```

- [ ] **Step 3: 路径 S 一节（接在 `runPathR` 之后）**

```ts
// —— 路径 S：录制回路 · 录表单 → 回放（PA 批 5 补充修复，清偿台账 P2-13） ——

/** 第 1–3 步：点文本框 → 输入 → 点别处——#name 失焦的 change 不上抛（否则这里
 *  会多出一步 act select(#name)） */
async function recSTextBox(page: Page, sink: RecorderSink): Promise<void> {
  await recAct(sink, 1, "点文本框的 click 步未上浮", "路径S", () =>
    page.click("#name"),
  );
  await page.fill("#name", "天枢录制");
  await recAct(
    sink,
    3,
    "文本框的 fill 步与点别处的 click 步未上浮",
    "路径S",
    () => page.click("#inc"),
  );
}

/** 第 4 步：下拉框改选。selectOption 派发的 input / change 是不可信事件、过不了
 *  注入脚本的信任门（PA 批 5 补充修复计划期实测），改用键盘：聚焦后按方向键，
 *  受信的 input + change 都落在 <select> 上——input 不上抛，恰录一步 act select
 *  （Windows 上实测闭合的下拉框直接改选；macOS 未实证，spec §11） */
async function recSSelect(page: Page, sink: RecorderSink): Promise<void> {
  await recAct(sink, 4, "下拉框的 select 步未上浮", "路径S", async () => {
    await page.focus("#color");
    await page.keyboard.press("ArrowDown");
  });
}

/** 第 5–6 步：点多行文本 → 输入 → 按 Tab 失焦。Tab 之后没有后续事件，末步 fill
 *  等 stop 冲刷；守卫缺失时 Tab 失焦多出的 act select(#note) 要在 stop 之前到达
 *  才会在收口的序列断言上现形——留一小段静默 */
async function recSTextArea(page: Page, sink: RecorderSink): Promise<void> {
  await recAct(sink, 5, "点多行文本的 click 步未上浮", "路径S", () =>
    page.click("#note"),
  );
  await page.fill("#note", "备注");
  await page.keyboard.press("Tab");
  await page.waitForTimeout(REC_S_TAB_SETTLE_MS);
}

/** 六步的动作、定位链尾、带值步的 value 逐一深等，步数恰为六（多出的
 *  act select / act fill 在这里现形） */
function expectSSequence(steps: UitestStep[]): void {
  expectActionTails(steps, REC_S_ACTIONS, REC_S_TAILS, "路径S");
  const values = steps.flatMap((s) =>
    s.kind === "act" && s.value !== undefined ? [s.value] : [],
  );
  expectDeep(values, REC_S_VALUES, "路径S 带值步", shows(steps));
  expectDeep(steps.length, REC_S_ACTIONS.length, "路径S 步数", shows(steps));
}

/** 回放一张不带注入脚本的页面并断言全部 passed（页面由调用方开、关） */
async function expectReplayPassed(
  page: Page,
  steps: UitestStep[],
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const driver = core.makePlaywrightDriver(page);
  const result = await core.runTestSteps(driver, steps, { assertUrl });
  if (result.status === "passed") return;
  fail(
    "路径S 回放",
    `status=${result.status}（error=${result.error ?? "-"}）：${JSON.stringify(result.outcomes.map((o) => [o.index, o.status, o.detail]))}`,
  );
}

/** /rec-form 上三个表单控件的当前值 */
function formValuesOf(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => ({
    name: (document.querySelector("#name") as HTMLInputElement).value,
    color: (document.querySelector("#color") as HTMLSelectElement).value,
    note: (document.querySelector("#note") as HTMLTextAreaElement).value,
  }));
}

/** 录下来的六步原样回放到主 E2E 的 headless 浏览器新开的一张页面（不带注入
 *  脚本）：全部 passed，表单三个值与录制时一致 */
async function recSReplay(
  browser: Browser,
  originA: string,
  steps: UitestStep[],
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${originA}/rec-form`);
    await expectReplayPassed(page, steps, core, assertUrl);
    const values = await formValuesOf(page);
    expectDeep(values, REC_S_FORM_VALUES, "路径S 回放后的表单值", shows(values));
  } finally {
    await context.close().catch(() => {});
  }
}

/** stop 之后的断言与回放（收口在前、断言在后）：六步各归其位，再把录下来的六步
 *  回放到另一张页面（夹具服务由 withRecorderRig 收口，回放要在它之前） */
async function recSClose(
  rig: RecorderRig,
  browser: Browser,
  originA: string,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  await rig.host.stop();
  expectSSequence(rig.sink.steps);
  expectRecorderClosed(rig.sink, core, "路径S");
  await recSReplay(browser, originA, rig.sink.steps, core, assertUrl);
  pass(
    "路径S 录制回路 · 录表单 → 回放",
    "headed 真事件录制：点文本框 → 输入 → 点别处、下拉框键盘改选、点多行文本 → 输入 → Tab 失焦，恰录六步——文本框失焦不多录 act select、下拉框不多录 act fill；六步回放到新页面全部 passed、表单值一致",
  );
}

/** 路径 S 入口：录制装配同路径 R（编排同 runPathR 的形状，回调体四行） */
async function runPathS(
  browser: Browser,
  chromium: BrowserType,
  resolution: BinaryResolution,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const rig = await createRecorderRig(chromium, resolution);
  const servers = await startActionServers();
  await withRecorderRig(
    rig,
    `${servers.originA}/rec-form`,
    "路径S",
    [servers],
    async (page) => {
      await recSTextBox(page, rig.sink);
      await recSSelect(page, rig.sink);
      await recSTextArea(page, rig.sink);
      await recSClose(rig, browser, servers.originA, core, assertUrl);
    },
  );
}
```

- [ ] **Step 4: 路径 G 的注释订正（:7747–7753）**

整段换成：

```ts
    // fill：input 事件开合并段（末事件为 input 当步缓发——stop 冲刷）。步骤序列
    // 恰为 [click, fill]：#name 的失焦 change 发生在下一步 startPick 之后点 #inc
    // 时，注入脚本对文本输入不上抛 change（PA 批 5 补充修复，清偿台账 P2-13），
    // 拾取窗同时也丢弃非 pick 事件——文本输入失焦 change 不多录的正向钉在
    // 路径 S（不经拾取；点别处与按 Tab 两种失焦）
```

- [ ] **Step 5: 接进 `main()` 与头注释**

- `main()` 末尾（路径 R 的调用之后）加：

```ts
    // ㉑ 路径 S：录制回路 · 录表单 → 回放（PA 批 5 补充修复，清偿台账 P2-13：
    // 文本输入失焦的 change 与 <select> 的 input 不上抛——录表单恰六步、回放全过）
    await runPathS(browser, chromium, resolution, core, assertUrl);
```

- 启动日志（:8417）与头注释第 9 行的「十八条路径」改成「十九条路径」；头注释第 8 行「PA 批 5 Task 4 增路径 Q / R）」改成「PA 批 5 Task 4 增路径 Q / R；PA 批 5 补充修复增路径 S）」；路径 R 的清单项之后加一项：

```ts
 * - 路径 S 录制回路 · 录表单 → 回放（PA 批 5 补充修复，清偿台账 P2-13）：
 *   /rec-form 夹具（文本框、下拉框、多行文本、中性按钮）上 headed 真事件录
 *   制六步——点文本框 → 输入 → 点别处（失焦的 change 不上抛，不多录 act
 *   select）、下拉框键盘改选（聚焦后按方向键——selectOption 派发的事件不可
 *   信；input 不上抛，恰录一步 act select）、点多行文本 → 输入 → 按 Tab 失焦
 *   （没有后续点击，末步 fill 由 stop 冲刷）；六步的动作、定位链尾、带值步逐
 *   一深等、步数恰为六，再把六步原样回放到不带注入脚本的新页面——全部
 *   passed、表单值一致；夹具的文本控件带 label——同类无名控件的回放缺陷
 *   另记台账 P2-15；
```

- [ ] **Step 6: 变异跑（两个，各起一跑）**

修复在 Task 1 已经进了，旧码的红证靠变异。裁剪跑只留浏览器 launch 与路径 S——临时跳过无关路径的改动**不得进提交**。

1. 变异 A：`capture-script.ts` 的 `handleChange` 去掉 `isSelect` 守卫 → 裁剪跑恰红在「路径S 动作序列」，实得八步 `click, fill, select, click, select, click, fill, select`。
2. 变异 B：`handleInput` 去掉 `|| isSelect(el)` → 裁剪跑恰红在「路径S 动作序列」，实得七步 `click, fill, click, fill, select, click, fill`。

每个变异：改 → 裁剪跑 → 确认红 → 反向 Edit 还原。两个都还原后 `git status --short` 只列 E2E 文件。

- [ ] **Step 7: 整跑**

Run: 见「执行须知」的 E2E 命令（`timeout` 给足 600000）
Expected: `exit=0 PASS=61 FAIL=0 异常行=0 SKIP=0`，其中有路径 S 的 PASS 行；记下这一行的全文（Task 3 写进 spec §15）。

- [ ] **Step 8: 提交**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): 录制器补充修复 Task 2——E2E 路径 S 录表单 → 回放与路径 G 注释订正" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 3: 文档回写

**Files:**

- Modify: `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§0.2 的 D4 行 :25 与新增 D6 行；§0.3 实测表；§10 :537、:570 与新增一段；§11 :622、:631；§14 :730；§15 路径清单 :767–770；§17 标题、导读与新增一张表）
- Modify: `docs/architecture/complexity-budget.md`（:41 的 P2-3 行、:51 的 P2-13 行、P2 表新增 P2-14 与 P2-15 行、P3 表新增 P3-38 行、:90 的 P3-32 行）
- Modify: `docs/superpowers/specs/README.md`（:42 的 PA 行）

**Interfaces:**

- Consumes: Task 2 记下的路径 S PASS 行全文；上面「计划层裁定」五条与「实测依据」五行。
- Produces: 文档里 P2-13 的 `change` 部分写成已清偿、Enter 家族指向 P2-14；执行期发现的两条各自入册（P2-15 同类无名控件的回放缺陷、P3-38 `<select multiple>` 只录首个选中项）。

- [ ] **Step 1: spec §10 新增「补充修复」段**

插在「**PA 批 5 已落地**」那一段之后、「**与 spec 原文的出入**」之前：

> **补充修复：`change` 只对 `<select>` 上抛**（PA 批 5 补充修复，2026-12-16——清偿台账 P2-13 的 `change` 部分）。录制器原始设计的捕获清单写的是「`change`（select）」，批 5 之前脚本对一切元素上抛 `change`、规则 4 把一切 `change` 折成 `act select`：录表单时文本框失焦多出一步非法的 `act select`（重放时 `selectOption` 对非 `<select>` 元素抛错），`<select>` 的选择多出一步 `act fill`。修法只在注入脚本（fold、宿主、渲染层、IPC 层零改动）：`handleChange` 在勾选框 / 单选框 → `toggle`、文件输入 → `filechange` 之后，只对 `<select>` 上抛 `change`，其余元素的 `change` 不上抛；`handleInput` 对 `<select>` 不上抛 `input`（它的选择已由 `change` 代表）。`<select>` 自身的 `click` 照常上抛——不并入「自成一体的输入」，鼠标点开下拉再选会录出 `click` + `select` 两步，回放都合法。实测依据见 §0.3 标「PA 批 5 补充修复」的三行；端到端验证是桌面 E2E 路径 S（§15）。同一家族的另一条——聚焦按钮上按 Enter 录出 `press` + 受信 `click` 两步——不在本次修复里，记台账 P2-14。

- [ ] **Step 2: spec 其余各处**

1. §0.2 D4 行尾部的「残余（…待裁定）」改成：残余的 `change` 部分已随 PA 批 5 补充修复清偿（2026-12-16）——只有 `<select>` 上抛 `change`、`<select>` 的 `input` 不上抛，桌面 E2E 路径 S 钉住；同一家族的「按 Enter 录出 `press` + 受信 `click`」记台账 P2-14。同表新增 D6 行（存量缺陷，PA 批 5 补充修复执行期的裁剪跑发现，2026-12-16 入册——台账 P2-15）：录制产物在同类无名控件两个以上的页面上回放必红——`computeChain` 对求不出 name 的元素把裸 role 提示排在链首，驱动的 `firstMatchedLocator` 取第一个 `count() > 0` 的提示而不查唯一，`getByRole('textbox')` 命中两个即报 strict mode violation；修法候选：驱动侧优先取 `count() === 1` 的提示、全不唯一再退回第一个命中的；或脚本侧对无 name 的元素不发 role 提示（录制器设计 R16 的「裸 role」一级要改）——都未实施，待用户定夺。
2. §0.3 实测表加三行（事实列加粗、数据列照既有行的写法注明「PA 批 5 补充修复计划期探针，2026-12-16，Windows 版 chromium-1255 / playwright-core 1.65.1，headed」）：`selectOption` 派发的事件不可信；聚焦后按方向键的 `input` / `change` 受信且不弹菜单；文本框失焦的 `change` 受信（点别处与按 Tab）。
3. §10 :537「兼容边界」里的「规则 4（`change` 折成 `act select`）对勾选框 / 单选框 / 文件输入之外的元素照旧（D4 的同机制残余——存量缺陷，待裁定，§11 与台账 P2-13）」改成「规则 4（`change` 折成 `act select`）只收 `<select>` 的 `change`——文本输入失焦的 `change` 与 `<select>` 的 `input` 不上抛（PA 批 5 补充修复，见上段）」。
4. §10 :570 的分流条目：「其余照旧 `{ type: "change", chain, value, ts }`」改成「`<select>` → `{ type: "change", chain, value, ts }`；其余元素的 `change` 不上抛，`<select>` 的 `input` 也不上抛（PA 批 5 补充修复）」。
5. §11 :622 导语里「文本输入 / `<select>` 的 `change` 记台账 P2-13」改成「键盘触发的受信 `click` 未去重记台账 P2-14，同类无名控件的回放缺陷记台账 P2-15」。
6. §11 :631 整条换成三条：(a) 录制器对键盘触发的受信 `click` 未去重——聚焦按钮上按 Enter 录出 `press` + 受信 `click` 两步，回放双触发；**存量缺陷，待裁定**（台账 P2-14；终审发现时与 `change` 一并记在 P2-13，PA 批 5 补充修复清偿 `change` 部分后拆出）；去重机制另议，候选是「键盘激活派发的受信 `click` 带 `detail === 0`、鼠标点击 `detail ≥ 1`」——未实测，实施前先探针。(b) 路径 S 里 `<select>` 的改选用键盘驱动（聚焦后按方向键）——Windows 上实测闭合的下拉框直接改选；macOS 上方向键会弹出原生菜单（未实测），路径 S 在 macOS 上的行为未实证。(c) 同类无名控件两个以上的页面上，录下来的步骤原样回放会红——链首的裸 role 提示命中多个、驱动不查唯一；**存量缺陷，待裁定**（台账 P2-15；spec §0.2 的 D6）；路径 S 的夹具因此给文本控件带了 label，这条不在它的覆盖内。
7. §14 :730 的登记列表末尾加一项：PA 批 5 补充修复的登记（2026-12-16）——P2-13 的 `change` 部分清偿，Enter 家族拆出新行 P2-14（待定夺）；执行期新发现两条入册——P2-15（同类无名控件的回放缺陷，待定夺）与 P3-38（`<select multiple>` 只录首个选中项）；新增已知边界两条（路径 S 的 `<select>` 驱动只在 Windows 实证；路径 S 的夹具带 label、不覆盖 P2-15）。
8. §15：路径 R 那一项之后加路径 S 一项（PASS 行原文照录 + 六步序列 `click, fill, click, select, click, fill`、带值步 `天枢录制 / b / 备注`、回放断言），条数由 60 改 61（十八 → 十九条）；同节的变异清单加本次两个变异（`handleChange` 守卫 → 八步；`handleInput` 守卫 → 七步，各起一跑）。
9. §17：标题「130 处」改「135 处」；导读「共十三张表」改「共十四张表」并在末尾加「、批 5 合并后补充修复五处（#131–135）」；在「终审修复波的裁定」那张表之后新增一段导读与一张表（列同前：`# / 问题 / 裁定 / 落点`），五行内容取自上面「计划层裁定」，落点依次为 §10、§10、§11 与台账 P2-14、§0.3 与 §11、§0.2 的 D6 与台账 P2-15。

- [ ] **Step 3: 复杂度台账**

1. :41（P2-3 行）末尾那句「**D4 另有同机制的残余…记 P2-13**」改成已清偿的表述（清偿方式、日期、指向 spec §10 的补充修复段），并写明 Enter 家族拆出记 P2-14；状态格改成「✅（残余见 P3-29——待裁定；P2-14——待定夺）」。
2. :51（P2-13 行）：欠账格照 P2-3 的写法划线并加「**已清偿（2026-12-16，PA 批 5 补充修复）**」与一句清偿方式；清偿路径格改成「✅（spec §10 的补充修复段、桌面 E2E 路径 S）；Enter 家族拆出记 P2-14」。
3. P2 表新增一行 `P2-14`：录制器对键盘触发的受信 `click` 未去重——聚焦按钮上按 Enter 录出 `press` + 受信 `click` 两步，回放双触发｜来源：PA 批 5 整分支终审发现（原记 P2-13 的同一家族；PA 批 5 补充修复清偿 `change` 部分后拆出，2026-12-16）｜清偿路径：待用户定夺（候选：键盘激活派发的受信 `click` 带 `detail === 0`、鼠标点击 `detail ≥ 1`，脚本侧对前者不上抛——未实测，实施前先探针）。
4. P2 表新增一行 `P2-15`：录制产物在同类无名控件两个以上的页面上回放必红——`computeChain` 把裸 role 提示排在链首、驱动的 `firstMatchedLocator` 取第一个命中的提示而不查唯一，`getByRole` 命中两个即报 strict mode violation｜来源：PA 批 5 补充修复执行期的裁剪跑（2026-12-16，路径 S 的夹具最初不带 label）｜清偿路径：待用户定夺（候选：驱动侧优先取 `count() === 1` 的提示、全不唯一再退回第一个命中的；或脚本侧对无 name 的元素不发 role 提示——都未实施）。
5. P3 表新增一行 `P3-38`：`<select multiple>` 只录到首个选中项——注入脚本的 `valueOf` 取 `el.value`，多选下拉的重放只会选一项；既有局限（PA 批 5 补充修复 Task 1 的审阅发现，2026-12-16）｜观察，不排期。
6. :90（P3-32 行）里 E2E 文件的行数顺手更新成 `wc -l` 的实数。

- [ ] **Step 4: 代号索引**

`docs/superpowers/specs/README.md` :42 的 PA 行末尾加「；补充修复计划 ../plans/12-16-uitest-recorder-change-select」。

- [ ] **Step 5: 核对与提交**

Run: `git grep -n "P2-13" -- docs` 与 `git grep -n "待裁定" -- docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`
Expected: 每一处 P2-13 都读得出「`change` 部分已清偿」或本身就是历史记录（§17 #130）；「待裁定」只剩 P2-14 与此前就有的条目。新增的行里没有提交号。

```bash
git add docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md docs/architecture/complexity-budget.md docs/superpowers/specs/README.md
git commit -m "docs(uitest): 录制器补充修复 Task 3——spec 补充修复段、已知边界、裁定登记与复杂度台账（P2-13 清偿、P2-14 入册）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### 控制器收尾（不派单）

- `CLAUDE.md` :236 的 `capture-script.ts` 括号里补「只有 `<select>` 上抛 `change`、`<select>` 的 `input` 不上抛（PA 批 5 补充修复）」；:40 的「路径 A–R 十八条」改成「路径 A–S 十九条」并补上路径 S。
- 最终树核对见下面「执行须知」，数字以实际为准写回本节。

**执行结果（2026-12-16，子代理方式执行完毕）**：三个任务全部过审；整分支终审按领域拆两份并行（代码与测试 / 文档与一致性），其后做了一次修复波（文档勘正 15 项与两处代码注释，不改任何行为），范围化复审 17 项全部解决。最终树核对（修复波之后的代码树上实跑）——单测 7 个文件 564 条全绿（`capture-script` 48、`recorder-fold` 41、`recorder-host` 74、`uitest-ipc` 132、`uitest-frame` 25、`uitest-tools` 183、`case-detail-view` 61）；桌面 E2E `exit=0 PASS=61`（61/61）；typecheck 0、lint 0、`check:drift` 0（57 对，告警 0 / 错误 0）、单测一次性类型核查 0、E2E 类型检查 0；packages 未动，`test:packages` 不跑。

**执行期订正（计划原文与实况不符之处，以订正后为准）**：

1. Task 3 Step 2.1 的 D6 行：不写「录制器设计 R16 的『裸 role』一级要改」——R16 原文只写优先级、没有「裸 role」这一级；写成实现事实（`computeChain` 在 R16 的 role+name 一级上、name 为空时退化成裸 role）。
2. Task 3 Step 2.3 的「见上段」应为「见下段」（补充修复段插在「兼容边界」那一句之后）。
3. Task 3 Step 3.1 状态格里的「P3-29——待裁定」应为「排期待定」（P3-29 早已裁定不在批 5 做）。
4. Task 3 Step 3.5 与 Step 2.7：台账不另立 P3-38 行——既有的 P3-36 行已经记着同一条（`<select multiple>` 的 `change` 只带首个选中值）；spec §14 的登记条目相应只写 P2-15。编号 P3-38 空着，不复用、不顺延。
5. 复杂度台账 P3 表实际是四列（「# / 欠账 / 观察 / 来源 / 清偿路径」写错了），照实际列数落格。
6. Task 1 Step 4 的测试助手 `types` 计划写在 describe 内——审阅发现与既有用例逐字重复，修复轮提到模块级（`mountBody` 之后），两处本地副本删掉。
7. Task 2 的 `expectSSequence` 计划把带值步的投影表达式内联——审阅发现与既有 `expectRSequence` 逐字重复，修复轮抽成模块级助手 `actValues(steps)`，两处调用点各改一行（断言语义不变）。
8. 整分支终审的修复波订正了计划原句的几处措辞——以 spec 现文为准：「鼠标点开下拉再选会录出 `click` + `select` 两步，回放都合法」改成标明证据（录制侧是两条单测事实的推论、鼠标路径未在真浏览器实测；回放合法性由整分支终审探针实测）；macOS 的「会弹出原生菜单（未实测）」改成「未实证——按平台惯例可能弹出原生菜单」；「`<select>` 的选择多出一步 `act fill`」改成「多出一步回放必报错的非法 `act fill`——`fill` 拒收 `<select>`」；「存量缺陷，待裁定」统一成「待用户定夺」；spec §0.3 另补整分支终审探针一行（三行 → 四行）。

---

## 执行须知

- **单测**（`apps/tianshu-desktop` 内）：`npx vitest run tests/uitest/<文件…> --reporter=verbose`；逐文件计数：`grep -a -o -E '(✓|×|↓) tests/uitest/[A-Za-z0-9._-]+\.test\.tsx?' | awk '{c[$2]++} END {for (f in c) print c[f], f}'`。
- **E2E**（仓库根，`timeout` 600000）：`out=$(npm run test:e2e:uitest 2>&1); code=$?; p=$(echo "$out" | grep -a -c '^  PASS'); f=$(echo "$out" | grep -a -c '^  FAIL'); e=$(echo "$out" | grep -a -c '未预期异常'); s=$(echo "$out" | grep -a -c '^  SKIP'); echo "exit=$code PASS=$p FAIL=$f 异常行=$e SKIP=$s"`。红跑没有 `  FAIL` 行——红证看输出里带路径标签的那一行（`echo "$out" | grep -a -n '路径S' | tail -20`）。汇总行在列表之前打印。
- **typecheck / lint**（仓库根，各约一分钟）：`npm run typecheck`、`npm run lint`。桌面 `tests/uitest/*.ts` 单测不在 typecheck 门内（台账 P3-3）——控制器另跑一次性类型核查（配方：一份 `tsconfig` extends 桌面端 `tsconfig.json`，`include` 列本次改动的测试文件与 `src-react/**/*.d.ts`，`exclude: []`）。
- **收尾核对数字**：`capture-script` 48、`recorder-fold` 41、`recorder-host` 74；`uitest-ipc` 132、`uitest-frame` 25、`uitest-tools` 183、`case-detail-view` 61 不受影响；E2E 61；typecheck、lint、`check:drift` 各 0。
- **派单约束**（每张派单都带上）：命令一律前台跑；测试输出不写进任何文件——包括 shell 的临时目录与仓库里的任何位置；要看长输出就在变量里用 `grep` / `tail` 截取。不读 `node_modules` 里的文件；不 `ls` / 读系统临时目录；被拒的命令不重试、也不换手段绕过。还原变异用反向 Edit，不用 `git checkout -- <文件>` / `git restore`。不跑全量 `npm test`、不整跑桌面全量 vitest、不重建 core dist、不跑 server E2E。不派子代理；不 push；不改 `CLAUDE.md`。
