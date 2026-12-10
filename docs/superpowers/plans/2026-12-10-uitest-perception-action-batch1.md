# uitest 感知与动作（PA）批 1：快照修复与定向 —— 执行计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让「快照拿 ref → 按 ref 操作」这条 AI 写用例的主链路在真实浏览器上第一次跑通，并给 `uitest_snapshot` 加上定向与深度两个参数。

**Architecture:** 快照调用改走 Playwright 的 `mode: "ai"`（默认模式在 1.65.1 下不输出 ref）；折算规则拦住无名容器；定向快照由工具层用 core 的 `resolveLocator` 先解析目标再取子树。不改 schema、不改 runner 与 driver，重放面零变化。

**Tech Stack:** TypeScript、zod、Vitest（desktop 与 packages 两条轨道）、playwright-core 1.65.1（E2E 真浏览器）。

**Spec:** `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（本批实现 §3 PA1；`frames` 参数归批 3）

## Global Constraints

- 本批不改 `packages/tianshu-core/src/uitest/schema.ts`、`runner.ts`、`playwright-driver.ts`；重放与 server 执行零变化。
- 桌面端经 alias 直引 `packages/*/src`；改了 core 源码后，server 侧 jest 依赖 dist——合入主树后执行 `npm --prefix packages/tianshu-core run build`。
- Prettier 3 默认配置（双引号、分号、`trailingComma=all`）；生产代码禁用 `console`。
- 验收以改动相关测试单跑为准：桌面端全量 vitest 在 Windows 上约有 115 个环境基线失败。
- E2E `npm run test:e2e:uitest` 退出码即结果；无浏览器环境 SKIP 不红。
- 提交信息格式 `<type>(uitest): PA 批1 Task N——<中文描述>`，末行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；在分支或 worktree 上提交，不直接提交 main。
- 开工第一步：先把 spec 与本计划提交入库（`docs(uitest): PA 战线 spec 与批 1 计划入库`）——在 worktree 里执行时，这两个文件必须已在分支上才读得到。
- 主进程工具文案沿用现有的中文硬编码口径（不是 UI 文案，不走 `t()`）。

## Review Focus

1. **快照里出现 iframe 内元素的 ref**——批 3 之前无法按 ref 操作，用户会期望得到明确的拒绝和如实的说明（批 3 之前 locators 同样定位不到，请勿重试），而不是一句「页面可能已变化」。判据是元素是否位于 iframe 子树内，**不是 ref 的前缀**：整页跳转后主页面元素的 ref 同样是 `f3e4` 形态，必须仍可按 ref 操作。测试在 Task 2（两条）与 Task 5（导航后按 ref）。
2. **快照里一个 ref 都没有**（空白页、纯 canvas 页）——应原样返回文本，不报错。测试在 Task 2。
3. **`locators` 传空数组**——应按整页处理并整体替换 aria 表，不应报错也不应留下旧条目。测试在 Task 3（按整页处理）与 Task 4（整体替换）。
4. **`depth` 传 0、21 或小数**——应被参数校验拒绝。测试在 Task 3。
5. **定向目标在取快照前消失**——应得到「读取页面快照失败」的受控文案，不应抛出未处理异常。测试在 Task 3。

## 文件结构

| 文件 | 职责 | 动作 |
|---|---|---|
| `packages/tianshu-core/src/uitest/aria.ts` | 快照解析与 ref → 定位链折算 | 修改：加交互控件角色集合，无名非交互元素返回空链；`parseAriaSnapshot` 给 iframe 子树内的元素标 `inFrame`（Task 2 修订） |
| `packages/tianshu-core/src/uitest/aria.test.ts` | 折算规则单测 | 修改 |
| `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts` | 会话工具组（本批只动 `snapshot` 与 `act`） | 修改 |
| `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts` | 工具组单测（替身 page） | 修改 |
| `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts` | 真浏览器 E2E（本批只动路径 C） | 修改 |
| `docs/superpowers/specs/README.md` | spec 代号索引 | 修改：加 PA 行 |
| `docs/architecture/complexity-budget.md` | 复杂度预算台账 | 修改：登记 D2–D5 |

---

### Task 1: 折算规则——无名非交互元素返回空链

**Files:**
- Modify: `packages/tianshu-core/src/uitest/aria.ts:72-77`
- Test: `packages/tianshu-core/src/uitest/aria.test.ts`

**Interfaces:**
- Produces: `ariaToLocatorChain(el: AriaElement): LocatorChain` 签名不变，行为变更——`role` 有而 `name` 无时，仅当 `role` 属于交互控件角色才返回 `[{ by: "role", role }]`，否则返回 `[]`。交互控件角色集合（模块内常量，不导出）：`button`、`link`、`textbox`、`searchbox`、`checkbox`、`radio`、`switch`、`slider`、`spinbutton`、`combobox`、`listbox`、`option`、`menuitem`、`menuitemcheckbox`、`menuitemradio`、`tab`、`treeitem`。

- [ ] **Step 1: 改写既有用例并新增两条**

把 `describe("ariaToLocatorChain 三分支")` 里「仅 role → 单 role hint」一条的入参由 `generic` 换成 `button`，并在其后新增：

```ts
  it("无名的交互控件仍折裸 role（checkbox/combobox）", () => {
    expect(ariaToLocatorChain({ ref: "e2", role: "checkbox" })).toEqual([
      { by: "role", role: "checkbox" },
    ]);
    expect(ariaToLocatorChain({ ref: "e3", role: "combobox" })).toEqual([
      { by: "role", role: "combobox" },
    ]);
  });

  it("无名的非交互元素（容器/结构/iframe）→ 空链（PA1：引导直供）", () => {
    for (const role of ["generic", "main", "cell", "row", "list", "heading", "iframe"]) {
      expect(ariaToLocatorChain({ ref: "e1", role })).toEqual([]);
    }
  });
```

- [ ] **Step 2: 运行，确认新用例失败**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/aria.test.ts`
Expected: FAIL——`generic` / `main` 等仍折出 `[{ by: "role", role: "generic" }]`，`toEqual([])` 不等

- [ ] **Step 3: 在 `aria.ts` 实现规则**

在 `ariaToLocatorChain` 之前加模块内常量 `INTERACTIVE_ROLES: ReadonlySet<string>`（成员见 Interfaces）；把函数的第三分支 `if (el.role) return [{ by: "role", role: el.role }]` 改为仅当 `INTERACTIVE_ROLES.has(el.role)` 时返回裸 role hint，否则落到末尾的 `return []`。同步更新函数头注释（原「仅 role → 单 role hint」一句改为描述新规则）。

- [ ] **Step 4: 运行，确认通过**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/aria.test.ts`
Expected: PASS（10 条）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/aria.ts packages/tianshu-core/src/uitest/aria.test.ts
git commit -m "$(cat <<'EOF'
fix(uitest): PA 批1 Task 1——无名非交互元素的 ref 不再折算为裸 role 定位链

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: 按 ref 操作链路修复（ai 模式、超时、过渡守卫、失败引导）

> **修订（2026-12-10，Task 2 审阅后）**：过渡守卫原写「ref 以 `f<数字>e` 开头即视为 iframe 内元素」，与 spec §0.3 的实测事实冲突——主 frame 整页导航后的 ref 同样是 `f3e4` 形态，按前缀拒会把跳转后的整页主元素一并拒掉。改为按快照的缩进结构判定，范围因此扩到 core 的 `aria.ts` / `aria.test.ts`；首版提交 `1c4a5d94` 之后的改动走修复轮提交（见 Step 5）。终审修复波：iframe 拒绝文案改为如实说明，见 Step 3。

**Files:**
- Modify: `packages/tianshu-core/src/uitest/aria.ts`（`AriaElement`、`parseAriaSnapshot`）
- Test: `packages/tianshu-core/src/uitest/aria.test.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（常量、`AriaSnapshotFace`、`snapshot`、`act`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Produces（core）: `AriaElement` 增可选 `inFrame?: true`。`parseAriaSnapshot` 给位于 iframe 子树内的元素标注——判据是快照的缩进结构：某个 role 为 `iframe` 或 `frame` 的元素行之后、缩进更深的元素行。iframe 元素自身不标（它属于父文档）；嵌套 iframe 里的 iframe 元素标。不在 iframe 内的元素不带该键（既有 `toStrictEqual` 用例不受影响）。Task 4 的 aria 表增补原样保留该键。
- Produces（桌面，文件内）: `const SNAPSHOT_TIMEOUT_MS = 5000`；`interface AriaSnapshotArgs { mode: "ai"; timeout: number; depth?: number }`；`AriaSnapshotFace.ariaSnapshot(args: AriaSnapshotArgs): Promise<string>`。Task 3 依赖 `AriaSnapshotArgs.depth`。
- 行为：`uitest_snapshot` 调 `body.ariaSnapshot({ mode: "ai", timeout: SNAPSHOT_TIMEOUT_MS })`；`uitest_act` 对 aria 表里标了 `inFrame` 的 ref 直接拒绝，主页面带 `f` 前缀的 ref 照常折算执行。

- [ ] **Step 1: 写失败测试**

core `aria.test.ts` 的 `describe("parseAriaSnapshot")` 内新增两条（夹具取自真实浏览器的 ai 模式输出）：

```ts
  it("iframe 子树内的元素标 inFrame（嵌套一并标注；iframe 元素自身不标）", () => {
    const text = [
      "- main [ref=e2]:",
      '  - button "点我加一" [ref=e4]',
      "  - iframe [ref=e6]:",
      "    - generic [ref=f1e2]:",
      '      - button "框内按钮" [ref=f1e3]',
      '      - link "框内链接" [ref=f1e4] [cursor=pointer]:',
      "        - /url: /x",
      "      - iframe [ref=f1e5]:",
      '        - button "嵌套按钮" [ref=f2e3]',
    ].join("\n");
    expect(parseAriaSnapshot(text)).toStrictEqual([
      { ref: "e2", role: "main" },
      { ref: "e4", role: "button", name: "点我加一" },
      { ref: "e6", role: "iframe" },
      { ref: "f1e2", role: "generic", inFrame: true },
      { ref: "f1e3", role: "button", name: "框内按钮", inFrame: true },
      { ref: "f1e4", role: "link", name: "框内链接", inFrame: true },
      { ref: "f1e5", role: "iframe", inFrame: true },
      { ref: "f2e3", role: "button", name: "嵌套按钮", inFrame: true },
    ]);
  });

  it("iframe 子树结束后回到父文档的元素不再标 inFrame", () => {
    const text = [
      "- iframe [ref=e6]:",
      '  - button "框内按钮" [ref=f1e3]',
      "  - generic [ref=f1e7]:",
      '    - button "更深的框内按钮" [ref=f1e8]',
      '- button "主文档按钮" [ref=e9]',
    ].join("\n");
    expect(parseAriaSnapshot(text).map((el) => el.inFrame === true)).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });
```

桌面 `uitest-tools.test.ts`，在 `describe("uitest_snapshot")` 内新增：

```ts
  it("以 ai 模式取快照并带 5 秒超时（D1：默认模式无 ref）", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    expect(page.bodyLocator.ariaSnapshot).toHaveBeenCalledWith({
      mode: "ai",
      timeout: 5000,
    });
  });

  it("快照不含任何 ref → 原样返回，不报错", async () => {
    const text = '- heading "空页"';
    const { byName } = makeHarness({
      page: makePage({ bodyText: "x", ariaSnapshot: text }),
    });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    expect(await byName("uitest_snapshot").execute(CTX, {})).toBe(text);
  });
```

在 `describe("uitest_act")` 内（`prepared` 助手之后）新增四条：

```ts
  it("ref 位于 iframe 子树内（按快照结构判定，不看前缀）→ fail 指名暂不支持，并如实说明直供同样定位不到", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- iframe [ref=e6]:\n  - button "内层" [ref=f1e3]',
    });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "f1e3",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("iframe");
    expect(toolResultText(out)).toContain("定位不到");
    expect(toolResultText(out)).toContain("请勿重试");
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("整页跳转后主页面带 f 前缀的 ref 仍可按 ref 操作", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- button "第二页按钮" [ref=f3e4]',
    });
    const { byName } = await prepared(page);
    await byName("uitest_act").execute(CTX, { action: "click", ref: "f3e4" });
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "第二页按钮" });
    expect(page.roleLocator.click).toHaveBeenCalledTimes(1);
  });

  it("无名非交互元素的 ref → fail 引导 locators 直供", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: "- generic [ref=e7]" });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e7",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("无法折算定位链");
    expect(toolResultText(out)).toContain("locators 直供");
  });

  it("按 ref 的动作失败 → 文案同时给出直供与重拍两条出路", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    page.roleLocator.click.mockRejectedValue(
      new Error("strict mode violation"),
    );
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
    });
    expect(toolResultText(out)).toContain("strict mode violation");
    expect(toolResultText(out)).toContain("locators 直供");
    expect(toolResultText(out)).toMatch(/重新.*uitest_snapshot/);
  });
```

- [ ] **Step 2: 运行，确认失败**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/aria.test.ts`
Expected: FAIL——两条新用例因元素不带 `inFrame` 而失败

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: FAIL——首条（实参是空调用）、iframe 一条（未拒绝）失败；另两条视 Task 1 是否已合入而定

- [ ] **Step 3: 实现**

core `aria.ts`：

- `AriaElement` 增 `inFrame?: true`；加模块内常量 `FRAME_ROLES: ReadonlySet<string>`（`iframe`、`frame`）。
- `parseAriaSnapshot` 维护一个「未闭合的 iframe 行缩进」栈：每个元素行先弹出缩进不小于当前行的栈顶，此时栈非空即该行位于 iframe 子树内（记为 `inFrame`）；随后若该行 role 属 `FRAME_ROLES`，把它的缩进步入栈。这样 iframe 元素自身不标、其子级行都标。带 `inFrame` 的元素才写 `inFrame: true` 键，其余元素对象形状不变。
- 同步更新模块头注释里对解析规则的描述。

桌面 `uitest-tools.ts`：

- `AriaSnapshotFace` 按 Interfaces 改写；`snapshot` 的调用改为 `body.ariaSnapshot({ mode: "ai", timeout: SNAPSHOT_TIMEOUT_MS })`。
- `snapshot.description` 末尾追加：`；iframe 内的元素暂不支持操作（按 ref 或传 locators 都定位不到，请勿重试）`。
- `act` 的 ref 分支：查到 aria 表条目后，若 `el.inFrame === true`，返回 `` fail(`ref「${args.ref}」位于 iframe 内，当前版本暂不支持操作 iframe 内的元素（locators 直供同样定位不到，请勿重试）——请改测 iframe 之外的元素，或跳过这一步`) ``。不加任何按 ref 字符串形态的判断。
- 「无法折算定位链」的文案改为 `ref「${args.ref}」无法折算定位链——请改用 locators 直供（如 css 选择器）`。
- `act` 的 `catch` 文案按是否按 ref 分两支：按 ref 时为 `` `动作 ${args.action} 失败: ${describeCause(cause)}` + "——该元素可能没有可访问名称（无名元素折算出的 role 定位链会多匹配），或页面已变化；可改用 locators 直供（如 css 选择器），或重新 uitest_snapshot" ``；直供 locators 时维持现款文案。

- [ ] **Step 4: 运行，确认通过**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/aria.test.ts`
Expected: PASS（13 条）

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: PASS（95 条 = 既有 89 + snapshot 2 + act 4；既有「定位链未命中 → 引导重新 snapshot」等用例不受影响）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "$(cat <<'EOF'
fix(uitest): PA 批1 Task 2——快照改 ai 模式取 ref（D1），按 ref 失败给出直供引导

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

修复轮（过渡守卫改结构判定）单独提交，只 add 本任务四个文件：

```bash
git add packages/tianshu-core/src/uitest/aria.ts packages/tianshu-core/src/uitest/aria.test.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "$(cat <<'EOF'
fix(uitest): PA 批1 Task 2 修复轮 1——iframe 过渡守卫按结构判定（整页跳转后主页面带 f 前缀的 ref 仍可操作）

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

### Task 3: 定向参数 `locators` 与 `depth`

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（`snapshot` 工具、import 列表）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: `resolveLocator(page: PlaywrightPageLike, chain: LocatorChain): Promise<PlaywrightlocatorLike>`（`@tianshu/core` 已导出；未命中抛「定位链未命中」）。
- Produces: `uitest_snapshot` 参数面 `{ locators?: LocatorChain; depth?: number }`，`depth` 的 schema 为 `z.number().int().min(1).max(SNAPSHOT_DEPTH_MAX).optional()`，`const SNAPSHOT_DEPTH_MAX = 20`。Task 4 依赖其中的「是否定向」判定（`locators` 非空数组）。

- [ ] **Step 1: 写失败测试**

在 `describe("uitest_snapshot")` 内新增：

```ts
  it("定向快照：locators 唯一命中 → 取该元素子树，depth 透传", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const rowSnap = '- row [ref=e18]:\n  - cell "订单0" [ref=e19]';
    page.roleLocator.ariaSnapshot.mockResolvedValue(rowSnap);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
      depth: 4,
    });
    expect(out).toBe(rowSnap);
    expect(page.getByRole).toHaveBeenCalledWith("row", undefined);
    expect(page.roleLocator.ariaSnapshot).toHaveBeenCalledWith({
      mode: "ai",
      timeout: 5000,
      depth: 4,
    });
  });

  it("定向快照：命中多个元素 → fail 给出细化建议", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE, roleCount: 3 });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("命中 3 个元素");
    expect(toolResultText(out)).toContain("nth-child");
    expect(page.roleLocator.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("定向快照：零命中 → fail 受控文案", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE, roleCount: 0 });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
    });
    expect(toolResultText(out)).toContain("定向快照失败");
    expect(toolResultText(out)).toContain("定位链未命中");
  });

  it("定向快照：目标在取快照前消失 → fail「读取页面快照失败」", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    page.roleLocator.ariaSnapshot.mockRejectedValue(
      new Error("Selector does not match any element"),
    );
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("读取页面快照失败");
  });

  it("locators 传空数组 → 按整页处理", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, { locators: [] });
    expect(out).toBe(ARIA_SAMPLE);
    expect(page.bodyLocator.ariaSnapshot).toHaveBeenCalledTimes(1);
    expect(page.roleLocator.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("depth 只收 1–20 的整数", () => {
    const { byName } = makeHarness();
    const schema = byName("uitest_snapshot").parameters as {
      safeParse(input: unknown): { success: boolean };
    };
    expect(schema.safeParse({ depth: 0 }).success).toBe(false);
    expect(schema.safeParse({ depth: 21 }).success).toBe(false);
    expect(schema.safeParse({ depth: 2.5 }).success).toBe(false);
    expect(schema.safeParse({ depth: 20 }).success).toBe(true);
  });
```

并给既有用例「超 16KB 截断回喂…」追加两条断言：

```ts
    expect(out).toContain(`共 ${bigText.length} 字符`);
    expect(out).toContain("depth");
```

- [ ] **Step 2: 运行，确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: FAIL——定向各条返回的是整页文本；`depth` 校验一条因 schema 无 `depth` 而失败

- [ ] **Step 3: 实现**

- import 列表加 `resolveLocator`；加常量 `SNAPSHOT_DEPTH_MAX = 20`。
- `snapshot` 的类型与 `parameters` 按 Interfaces 改；两个字段各带 `.describe(...)`（`locators`：只取该元素的子树，须唯一命中，缺省整页；`depth`：从目标元素起算的最大深度，缺省不限，大页面先 3 看结构再下钻）。
- `execute`：`targeted = (args.locators?.length ?? 0) > 0`。定向时 `resolveLocator(s.page, args.locators)`，再 `count()`，大于 1 返回 `` fail(`定向快照失败：定位命中 ${n} 个元素（须唯一）——请用 css 细化（如 :nth-child），或改取其容器`) ``；解析抛错返回 `` fail(`定向快照失败：${describeCause(cause)}——请确认元素已渲染，或调整 locators`) ``。非定向时目标为 `s.page.locator("body")`。
- 取快照：`target.ariaSnapshot({ mode: "ai", timeout: SNAPSHOT_TIMEOUT_MS, ...(args.depth !== undefined ? { depth: args.depth } : {}) })`，外层 try/catch 维持「读取页面快照失败」。
- 截断文案改为 `` `…（快照超 16KB 已截断：共 ${raw.length} 字符——可用 locators 定向子树，或 depth 调浅后重拍）` ``。
- `snapshot.description` 再追加：`；大页面可先传 depth:3 看结构，再用 locators 定向子树下钻（locators 须唯一命中）`。

- [ ] **Step 4: 运行，确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "$(cat <<'EOF'
feat(uitest): PA 批1 Task 3——uitest_snapshot 增 locators 定向与 depth 深度参数

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: aria 表的更新规则——整页替换、定向增补

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（`snapshot.execute`、新增文件内助手）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `targeted` 判定。
- Produces（文件内，不导出）: `function upsertAriaTable(table: AriaElement[] | undefined, incoming: AriaElement[]): AriaElement[]`——按 `ref` 增补，后到者覆盖同 ref 条目，其余保持原序。

- [ ] **Step 1: 写失败测试**

```ts
  it("aria 表：定向快照只增补，既有 ref 仍可用", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    page.cssLocator.ariaSnapshot.mockResolvedValue('- button "提交" [ref=e9]');
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "css", selector: "#form" }],
    });
    await byName("uitest_act").execute(CTX, { action: "click", ref: "e9" });
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "提交" });
    await byName("uitest_act").execute(CTX, { action: "click", ref: "e5" });
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "登录" });
  });

  it("aria 表：整页快照整体替换，旧 ref 失效", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    page.bodyLocator.ariaSnapshot.mockResolvedValue('- button "退出" [ref=e1]');
    await byName("uitest_snapshot").execute(CTX, {});
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
    });
    expect(toolResultText(out)).toContain("e5");
    expect(page.getByRole).not.toHaveBeenCalledWith("button", { name: "登录" });
  });
```

- [ ] **Step 2: 运行，确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: FAIL——第一条按 `e5` 操作时报「ref 未命中」（定向快照把整表替换掉了）；第二条通过

- [ ] **Step 3: 实现**

新增 `upsertAriaTable`；`snapshot.execute` 里解析后按 `targeted` 分支：定向走 `ariaTable.set(sessionId, upsertAriaTable(ariaTable.get(sessionId), parsed))`，整页维持 `ariaTable.set(sessionId, parsed)`。

- [ ] **Step 4: 运行，确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "$(cat <<'EOF'
feat(uitest): PA 批1 Task 4——aria 表整页替换、定向快照按 ref 增补

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: E2E 路径 C 的真浏览器回归守护

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts:16-19`（头注释路径 C 一行）、`:4755-4787`（路径 C 主体）
- Test: 该文件自身（真浏览器）

**Interfaces:**
- Consumes: Task 2–4 的工具行为；`runTool`（结构化错误一律转断言失败）与 `tools`、`ctx`、`host`（路径 C 现有局部量；`host.forSession(sessionId)` 返回 `{ page } | null`）。

- [ ] **Step 1: 写入断言（先于现有 css 点击）**

在既有「快照缺按钮 aria 文本」检查之后、`uitest_act`（css `#inc`）之前插入：

```ts
    // PA 批 1（感知与动作）：ref 回归守护——ai 模式快照带 ref，按 ref 操作真点击生效
    if (!snapshot.includes("[ref=")) {
      fail(
        "路径C snapshot ref",
        `快照不含 [ref=（D1 回归：ai 模式未生效）：${snapshot.slice(0, 200)}`,
      );
    }
    const incRef = /- button "点我加一"[^\n]*\[ref=([^\]]+)\]/.exec(snapshot)?.[1];
    if (!incRef) {
      fail(
        "路径C snapshot ref",
        `未从快照解析出「点我加一」的 ref：${snapshot.slice(0, 300)}`,
      );
    }
    await runTool("uitest_act", { action: "click", ref: incRef });
    const countText = await runTool("uitest_extract", {
      description: "计数",
      locators: [{ by: "css", selector: "#count" }],
    });
    if (!countText.includes("计数：1")) {
      fail("路径C 按 ref 点击", `期望「计数：1」实为「${countText}」`);
    }
    // 无名容器（main）的 ref 不可折算 → 明确拒绝并引导直供，不进重拍循环
    const actTool = tools.find((t) => t.name === "uitest_act") as unknown as ToolDefinition<
      Record<string, unknown>
    >;
    const mainRef = /- main[^\n]*\[ref=([^\]]+)\]/.exec(snapshot)?.[1];
    if (!mainRef) {
      fail(
        "路径C snapshot ref",
        `未从快照解析出 main 的 ref：${snapshot.slice(0, 300)}`,
      );
    }
    const rejected = await actTool.execute(ctx, {
      action: "click",
      ref: mainRef,
    });
    if (typeof rejected === "string" || !rejected.message.includes("无法折算定位链")) {
      fail(
        "路径C 无名容器 ref",
        `期望按 ref 操作被拒并引导直供，实为：${JSON.stringify(rejected)}`,
      );
    }
    // 定向快照：depth 调浅仍见按钮；locators 下钻带 ref；多命中直接失败
    const shallow = await runTool("uitest_snapshot", { depth: 3 });
    if (!shallow.includes("点我加一")) {
      fail("路径C 定向快照", `浅深度快照缺「点我加一」：${shallow.slice(0, 200)}`);
    }
    const scoped = await runTool("uitest_snapshot", {
      locators: [{ by: "css", selector: "#inc" }],
    });
    if (!scoped.includes("点我加一") || !scoped.includes("[ref=")) {
      fail("路径C 定向快照", `定向子树快照异常：${scoped.slice(0, 200)}`);
    }
    // 定向快照只增补：整页里拿到的其它 ref 在下钻后仍可用（替换语义下此处「ref 未命中」）
    const nameRef = /- textbox "姓名"[^\n]*\[ref=([^\]]+)\]/.exec(snapshot)?.[1];
    if (!nameRef) {
      fail(
        "路径C aria 表增补",
        `未从快照解析出「姓名」输入框的 ref：${snapshot.slice(0, 300)}`,
      );
    }
    await runTool("uitest_act", { action: "fill", ref: nameRef, value: "pa1" });
    const nameCheck = await runTool("uitest_expect", {
      matcher: "value",
      args: { value: "pa1" },
      locators: [{ by: "css", selector: "#name" }],
    });
    if (nameCheck !== "断言通过") {
      fail("路径C aria 表增补", `期望「断言通过」实为「${nameCheck}」`);
    }
    // depth 真生效：depth 1 截掉更深层，不应再看到下拉选项（depth 被忽略时此处会红）
    const topOnly = await runTool("uitest_snapshot", { depth: 1 });
    if (topOnly.includes("- option")) {
      fail("路径C 定向快照", `depth:1 的快照仍含下拉选项行：${topOnly.slice(0, 200)}`);
    }
    const snapshotTool = tools.find((t) => t.name === "uitest_snapshot") as unknown as ToolDefinition<
      Record<string, unknown>
    >;
    const multi = await snapshotTool.execute(ctx, {
      locators: [{ by: "css", selector: "main" }],
    });
    if (typeof multi === "string" || !multi.message.includes("命中 2 个元素")) {
      fail(
        "路径C 定向快照",
        `期望多命中被拒，实为：${JSON.stringify(multi)}`,
      );
    }
    // PA 批 1：整页导航后主页面的 ref 带 f 前缀（如 f3e4）——过渡守卫按结构判定、
    // 不按前缀，按 ref 操作仍须成功（直接经会话页导航，不动共享测试页夹具）
    // sessionId 声明类型 number | null（ToolContext）——null 即无会话页
    const live = ctx.sessionId === null ? null : host.forSession(ctx.sessionId);
    if (!live) fail("路径C 导航后按 ref", "会话页不存在");
    await live.page.goto(pageUrl);
    const afterNav = await runTool("uitest_snapshot", {});
    const navRef = /- button "点我加一"[^\n]*\[ref=(f\d+e\d+)\]/.exec(afterNav)?.[1];
    if (!navRef) {
      fail(
        "路径C 导航后按 ref",
        `整页导航后的快照里「点我加一」的 ref 不是 f 前缀形态：${afterNav.slice(0, 300)}`,
      );
    }
    // 整页快照整体替换：导航前的旧 ref 不再命中（不会指向新页面的别的元素）
    const stale = await actTool.execute(ctx, { action: "click", ref: incRef });
    if (typeof stale === "string" || !stale.message.includes("未命中")) {
      fail(
        "路径C aria 表替换",
        `期望旧 ref「${incRef}」未命中，实为：${JSON.stringify(stale)}`,
      );
    }
    await runTool("uitest_act", { action: "click", ref: navRef });
    const navCount = await runTool("uitest_extract", {
      description: "计数",
      locators: [{ by: "css", selector: "#count" }],
    });
    if (!navCount.includes("计数：1")) {
      fail("路径C 导航后按 ref", `期望「计数：1」实为「${navCount}」`);
    }
```

同时把文件头注释里路径 C 一行改为：`open → snapshot（含按钮 aria 文本与 ref）→ 按 ref 点击（计数：1）→ 无名容器 ref 被拒 → 定向快照（depth / locators / 多命中被拒）→ 定向下钻后整页旧 ref 仍可用 → 整页导航后按 ref 点击仍成功 → act → expect visible → screenshot`；把末尾 `pass("路径C 工具直调", …)` 的文案同步成含「按 ref 点击」「下钻后旧 ref 可用」与「导航后按 ref 点击」。

「定向只增补」那段用整页快照里「姓名」输入框的 ref（它不在 `#inc` 的定向子树里）——替换语义下这里会「ref 未命中」，所以有区分力；按 `incRef` 点击没有区分力。

导航后那段插在多命中检查之后——整页导航会把测试页的计数重置为 0，随后的按 ref 点击得到「计数：1」；再往后的既有流程（css 点击 `#inc`、`#later` 可见、截图）不受影响。

- [ ] **Step 2: 运行 E2E**

Run: `npm run test:e2e:uitest`
Expected: 退出码 0；输出中「路径C」通过行含「按 ref 点击」。测试页有两个 `main`（其一隐藏），`count()` 计隐藏元素，所以多命中稳定为 2

- [ ] **Step 3: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "$(cat <<'EOF'
test(uitest): PA 批1 Task 5——E2E 路径 C 补 ref 回归守护与定向快照场景

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

### Task 6: 文档与台账收口 + 全量校验

**Files:**
- Modify: `docs/superpowers/specs/README.md`（「批次前缀 → 主 spec」表）
- Modify: `docs/architecture/complexity-budget.md`（P2 表）

- [ ] **Step 1: spec README 加 PA 行**

在「批次前缀 → 主 spec」表的 EN 行之后加：

```markdown
| PA | uitest 感知与动作战线（PA1–PA8：快照修复与定向/iframe 作用域/iframe 感知与编写面/动作补齐/文件上传/对话框与下载断言/会话工具面对齐/录制器对齐） | 12-10-uitest-perception-action(-design) |
```

- [ ] **Step 2: 台账登记批 1 之后仍悬空的存量缺陷**

在 P2 表末尾加两行（D1 已由本批清偿，不登记；第二行是 Task 5 前置核查发现的浏览器缓存缺陷）：

```markdown
| P2-3 | uitest 存量缺陷四项（PA spec §0.2）：D2 iframe 内元素不可见不可操作 / D3 对话框被静默取消 / D4 录制勾选框与文件输入产出非法步骤 / D5 iframe 内点链接录出让顶层跳走的 goto | PA spec 2026-12-10 读码与实测 | PA 批 2–5 清偿（D2 批 2–3、D3 批 4、D4/D5 批 5） |
| P2-4 | uitest 浏览器缓存半截不降级：`binary-resolver.ts` 的「自愈收编」与 cached 判定只看可执行在不在——标记与 chrome.exe 都在但缺主 DLL 时恒判 cached，launch 报 `spawn UNKNOWN` 而不降级系统 Edge（源码注释原标「风险接受」，2026-12-10 本机应验）；无缓存时慢网下每次要等满下载超时才降级 | PA 批 1 Task 5 前置核查发现 | 清偿另批：收编与 cached 判定加伴随文件校验，坏目录先移除再重下 |
```

- [ ] **Step 3: 全量校验**

四条命令逐条执行（不用 `&&` 串联——前一条因环境基线失败时后一条仍要跑）：

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest`
Run: `npm run test:packages -- packages/tianshu-core/src/uitest`
Run: `npm run typecheck`
Run: `npm run lint`
Expected: `tests/uitest` 与 core `uitest` 目录下的用例全绿；typecheck 与 lint 零报错。若 `tests/uitest` 下出现与本批改动无关的 Windows 环境基线失败，记录文件名并在交付说明里列出，不算本批失败

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/README.md docs/architecture/complexity-budget.md
git commit -m "$(cat <<'EOF'
docs(uitest): PA 批1 Task 6——代号索引加 PA 行，台账登记 D2–D5 与浏览器缓存缺陷

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

## 执行后记（2026-12-10，复审之后由控制器补记，未经复审）

本计划已按子代理驱动流程执行完毕（分支 `uitest-pa-batch1`，六个任务 + 终审修复波 `28248d68`、`59524997`）。终审修复波在各任务之上又做了以下改动，**本文内嵌的代码块与用例条数未逐处同步，以代码为准**：

- 快照回喂截断改在上限内最后一个换行处切（`truncateSnapshotFeed`），不再按字符硬切；Task 2 的 Step 4 实际为 13 条。
- iframe 拒绝文案与 `snapshot.description` 改为如实说明「locators 直供同样定位不到，请勿重试」；`act.description` 与「读取页面快照失败」文案校准。
- Task 4 增补「同 ref 覆盖」用例，两条整页替换用例补 `isToolError`；core 的 `FRAME_ROLES` 比对前剥行尾冒号。
- Task 5 的端到端：B 的子串收紧、`depth: 1` 补「须含按钮」的一边、新增 iframe 守护场景（同源 `srcdoc` iframe 页），断言组 33 → 34。
