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

1. **快照里出现 iframe 内元素的 ref（`f1e3` 形态）**——批 3 之前无法按 ref 操作，用户会期望得到明确的拒绝和直供引导，而不是一句「页面可能已变化」。测试在 Task 2。
2. **快照里一个 ref 都没有**（空白页、纯 canvas 页）——应原样返回文本，不报错。测试在 Task 2。
3. **`locators` 传空数组**——应按整页处理并整体替换 aria 表，不应报错也不应留下旧条目。测试在 Task 3。
4. **`depth` 传 0、21 或小数**——应被参数校验拒绝。测试在 Task 3。
5. **定向目标在取快照前消失**——应得到「读取页面快照失败」的受控文案，不应抛出未处理异常。测试在 Task 3。

## 文件结构

| 文件 | 职责 | 动作 |
|---|---|---|
| `packages/tianshu-core/src/uitest/aria.ts` | 快照解析与 ref → 定位链折算 | 修改：加交互控件角色集合，无名非交互元素返回空链 |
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
Expected: PASS（8 条）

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

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts:100-101`（常量）、`:142-146`（`AriaSnapshotFace`）、`:497-519`（`snapshot`）、`:521-585`（`act`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Produces（文件内）: `const SNAPSHOT_TIMEOUT_MS = 5000`；`interface AriaSnapshotArgs { mode: "ai"; timeout: number; depth?: number }`；`AriaSnapshotFace.ariaSnapshot(args: AriaSnapshotArgs): Promise<string>`。Task 3 依赖 `AriaSnapshotArgs.depth`。
- 行为：`uitest_snapshot` 调 `body.ariaSnapshot({ mode: "ai", timeout: SNAPSHOT_TIMEOUT_MS })`；`uitest_act` 的 ref 以 `f<数字>e` 开头时直接拒绝。

- [ ] **Step 1: 写失败测试**

在 `describe("uitest_snapshot")` 内新增：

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

在 `describe("uitest_act")` 内（`prepared` 助手之后）新增：

```ts
  it("ref 位于 iframe 内（f<N>e<M> 形态）→ fail 指名暂不支持并引导直供", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- button "内层" [ref=f1e3]',
    });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "f1e3",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("iframe");
    expect(toolResultText(out)).toContain("locators 直供");
    expect(page.getByRole).not.toHaveBeenCalled();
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

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: FAIL——首条（实参是空调用）、iframe 一条（未拒绝）失败；另两条视 Task 1 是否已合入而定

- [ ] **Step 3: 实现**

- `AriaSnapshotFace` 按 Interfaces 改写；`snapshot` 的调用改为 `body.ariaSnapshot({ mode: "ai", timeout: SNAPSHOT_TIMEOUT_MS })`。
- `snapshot.description` 末尾追加：`；iframe 内元素的 ref 形如 f1e3，暂不能按 ref 操作（请用 locators 直供）`。
- `act` 的 ref 分支，在查 aria 表之前加过渡守卫：`/^f\d+e/.test(args.ref)` 为真时返回 `fail(\`ref「${args.ref}」位于 iframe 内，当前版本暂不支持按 ref 操作 iframe 内的元素——请用 locators 直供\`)`。
- 「无法折算定位链」的文案改为 `ref「${args.ref}」无法折算定位链——请改用 locators 直供（如 css 选择器）`。
- `act` 的 `catch` 文案按是否按 ref 分两支：按 ref 时为 `` `动作 ${args.action} 失败: ${describeCause(cause)}` + "——该元素可能没有可访问名称（无名元素折算出的 role 定位链会多匹配），或页面已变化；可改用 locators 直供（如 css 选择器），或重新 uitest_snapshot" ``；直供 locators 时维持现款文案。

- [ ] **Step 4: 运行，确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: PASS（既有「定位链未命中 → 引导重新 snapshot」等用例不受影响）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "$(cat <<'EOF'
fix(uitest): PA 批1 Task 2——快照改 ai 模式取 ref（D1），按 ref 失败给出直供引导

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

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
- Consumes: Task 2–4 的工具行为；`runTool`（结构化错误一律转断言失败）与 `tools`、`ctx`（路径 C 现有局部量）。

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
```

同时把文件头注释里路径 C 一行改为：`open → snapshot（含按钮 aria 文本与 ref）→ 按 ref 点击（计数：1）→ 无名容器 ref 被拒 → 定向快照（depth / locators / 多命中被拒）→ act → expect visible → screenshot`；把末尾 `pass("路径C 工具直调", …)` 的文案同步成含「按 ref 点击」。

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

---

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

在 P2 表末尾加一行（D1 已由本批清偿，不登记）：

```markdown
| P2-3 | uitest 存量缺陷四项（PA spec §0.2）：D2 iframe 内元素不可见不可操作 / D3 对话框被静默取消 / D4 录制勾选框与文件输入产出非法步骤 / D5 iframe 内点链接录出让顶层跳走的 goto | PA spec 2026-12-10 读码与实测 | PA 批 2–5 清偿（D2 批 2–3、D3 批 4、D4/D5 批 5） |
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
docs(uitest): PA 批1 Task 6——代号索引加 PA 行，台账登记 D2–D5

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```
