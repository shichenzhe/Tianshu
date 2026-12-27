# 工作流优化战线 7b 清欠 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把工作流优化战线七批攒下的延后项与欠账台账归并后分级清掉：六项用户可感知的真缺陷、一批小改进与测试欠账、一组合并的文档订正；其余列成「不做清单」记档。

**Architecture:** 没有新设计——每个任务都是对既有代码的定点修复，取法各自设计文档与业界惯例（原子写改名重试照 write-file-atomic / graceful-fs；内置技能升级用「安装时指纹标记」区分用户改过与原样；可访问名关联用 React 上下文让 `Input` / `Textarea` / `SelectTrigger` / `Switch` 零调用点改动地读字段标签）。任务彼此独立（共享文件的任务已排在一起），直接在 `main` 上提交。

**Tech Stack:** Electron 主进程（Node fs / crypto / Prisma）、`@tianshu/core` 与 `@tianshu/protocol` 共享包、React 19 + Radix + TanStack Query、Vitest。

**Spec:** 本批没有已批准的设计——取舍依据是仓外的归并取舍表 `C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/batch-clean-merged.md`（P0 / P1 / P2 分级与不做清单）与 `docs/architecture/complexity-budget.md` 的 P3-185…P3-199；各条目的原始出处是 `Temp/tianshu-graph-ai/batch-*-deferred*.txt`。台账里记一条：没有 spec，裁定按取舍表与代码实况做。

## Global Constraints

- 直接在 `main` 上提交，不建功能分支；每个任务独立提交（可多个），提交信息沿用仓库风格（`fix(域): …` / `test(域): …` / `docs(…): …`，中文）。
- 新函数不超过 20 **物理行**（prettier 折行后逐行数；`it` / `beforeEach` 等测试回调不计）；同一句逻辑重复两次及以上须抽取。
- 文件名 kebab-case；禁止在 JSX 与 JS 逻辑里硬编码用户可见文案，一律 `t("ns:key")`，zh-CN 与 en-US 两份 `chat.json` 同时加；同一命名空间里禁止顶层 key 与嵌套对象 key 重名。
- 颜色只用主题变量类（`bg-primary-*` / `text-primary` / `text-destructive` 等），禁止写死颜色类名（含 `bg-emerald-*`）。弹出层边框 `border-border/50 rounded-lg shadow-lg`；悬停 `hover:bg-primary-subtle hover:text-primary`。
- 测试：起监听桩一律显式绑 `127.0.0.1`；测试文件不得从 `@tianshu/core` 主入口 import（只许子路径如 `@tianshu/core/token-count`）；桌面单测只跑改动相关文件，不跑全量。
- `packages/tianshu-core` 运行时闭包内禁用 `enum` 与构造参数属性；共享包自己的 tsc 是另一道门（lib 是 ES2020 起按需加片，没有 `Array.at`）。
- 改了 `packages/tianshu-core` 或 `packages/tianshu-protocol`：跑包内相关单测（仓库根 `npm run test:packages -- <文件名子串>`）与 `npm --prefix packages/<包名> run build`；桌面经 alias 直引源码、不依赖 dist。
- 本批不动数据库 schema、不做存量回填。
- Prettier 默认配置（双引号、分号、80 列、尾逗号）；ESLint 生产代码禁 `console`。提交前对动过的文件跑 `npx prettier --write <文件…>` 与 `npx eslint <文件…>`（在 `apps/tianshu-desktop` 下；共享包的文件在 `packages/tianshu-core` 下跑它自己的）。
- **每批的门**（控制器亲自跑，实现者只需跑自己任务的相关测试 + 对动过文件的 prettier / eslint）：改动面单测 + 仓库根 `npm run typecheck`、`npm run lint`；不跑全量 vitest、真浏览器 E2E、mobile typecheck。
- 已知环境事实：裸 `grep` 被 rtk 接管（模式含双引号恒不命中）——用 Grep 工具或 `/usr/bin/grep`；`rg` 不在 PATH；vitest 路径过滤是子串匹配；Git Bash 的 `/tmp` 对 Windows 原生 node 不可见；临时 node 脚本用 `.cjs`；`rm -rf` 恒被拒，`rm -r <绝对路径>`（不带 `-f`）放行。

## Review Focus

1. 用户改过的内置技能（标记文件记的指纹 ≠ 目录里 `SKILL.md` 当前内容）在升级时必须原样保留；内置资源目录里没有 `SKILL.md` 而目标目录已在时不能炸——任务 2 的用例钉住。
2. 改名遇到的不是 `EPERM` / `EBUSY` 的错误不得重试、立即上抛；重试耗尽后临时文件必须清掉——任务 1 的用例钉住。
3. 分支值叫 `constructor` / `toString` 且没有映射：必须按兜底走，不能把继承属性当作目标节点名交给 LangGraph——任务 4 的用例钉住。
4. 同一张图「存为预设并运行」连发（两个写入口并发）：两半都留在库里——任务 5 的用例钉住。
5. 截断标记只落在工具调用块上（没有任何文本 / 思考块）：提示仍出，链接去向与文本块被截断时同一套规则——任务 3 的用例钉住。

---

### Task 1: 记忆文件原子写——改名被占用时重试

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts:171-187`（`writeFileAtomically`）
- Test: `apps/tianshu-desktop/tests/ai/memory-file.test.ts`（追加一组 describe）
- Test: `apps/tianshu-desktop/tests/ai/memory-scheduler.test.ts:477-524`（「超限文件」用例的泵循环）

**Interfaces:**
- Produces: 模块私有 `renameWithRetry(temp: string, filePath: string): Promise<void>`；导出常量 `RENAME_RETRY_DELAYS_MS: readonly number[] = [20, 50, 100, 200]`（测试用它推调用次数）；模块私有常量 `RETRYABLE_RENAME_CODES: ReadonlySet<string> = new Set(["EPERM", "EBUSY"])`（执行期订正：计划原文把它也写成导出、注「测试用」——没有任何测试 import 它，终审修复波去掉了导出）。
- `writeMemoryProfile` / `ensureMemoryFile` / `backfillMemoryFiles` 的签名与失败语义不变（文件写失败仍上抛；临时文件仍清理）。

**背景**：Windows 上 `fs.rename` 覆盖已有文件时，目标或刚写完的临时文件被别的进程短暂占用（典型是杀毒软件扫描）会报 `EPERM`；本轮复现 `memory-scheduler.test.ts`「超限文件」单跑 4 败 3、全是这一处。等待用 `node:timers/promises` 的 `setTimeout`（真实时间——vitest 的 `vi.useFakeTimers()` 不接管它；本轮探针过：`vi.spyOn(fsp, "rename")` 拦得到本模块的改名调用）。

- [ ] **Step 1: 写失败的测试**（`tests/ai/memory-file.test.ts` 末尾，沿用该文件的 `root` / `fileOf` / `installMemoryFile` 装配；`import fsp from "node:fs/promises"`，`const original = fsp.rename.bind(fsp)` 先存，`vi.spyOn(fsp, "rename")` 拦截，`afterEach` 里 `vi.restoreAllMocks()`）

```ts
describe("原子写：改名被占用时重试（Windows EPERM / EBUSY）", () => {
  it("前两次 EPERM、第三次放行：写入成功，rename 调了 3 次，不留临时文件", async () => {
    const spy = vi.spyOn(fsp, "rename");
    spy.mockRejectedValueOnce(codeError("EPERM")).mockRejectedValueOnce(codeError("EPERM"));
    spy.mockImplementation(original);
    await writeMemoryProfile(7, "hello");
    expect(spy).toHaveBeenCalledTimes(3);
    expect(readFileSync(fileOf(7), "utf8")).toBe("hello");
    expect(tmpFilesOf(7)).toEqual([]);
  });
  it("不是 EPERM / EBUSY（ENOENT）：立即上抛，rename 恰 1 次", async () => {
    const spy = vi.spyOn(fsp, "rename");
    spy.mockRejectedValueOnce(codeError("ENOENT"));
    await expect(writeMemoryProfile(7, "hello")).rejects.toThrow(/ENOENT/);
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it("重试耗尽（四次都 EBUSY）：上抛最后一个错，rename 调 1 + RENAME_RETRY_DELAYS_MS.length 次，临时文件已清", async () => {
    const spy = vi.spyOn(fsp, "rename");
    spy.mockRejectedValue(codeError("EBUSY"));
    await expect(writeMemoryProfile(7, "hello")).rejects.toThrow(/EBUSY/);
    expect(spy).toHaveBeenCalledTimes(1 + RENAME_RETRY_DELAYS_MS.length);
    expect(tmpFilesOf(7)).toEqual([]);
  });
});
```
（`codeError(code)` 造带 `code` 属性的 Error；`tmpFilesOf` 列该用户目录下 `.tmp` 结尾的文件。影子行断言沿用该文件既有的 `prisma` 替身。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/memory-file.test.ts -t "改名被占用"`
Expected: FAIL——第 1 条 rename 只调 1 次就抛 EPERM；第 3 条 rename 恰 1 次而非 5 次。

- [ ] **Step 3: 实现 `renameWithRetry`**

`writeFileAtomically` 里 `await fs.rename(temp, filePath)` 换成 `await renameWithRetry(temp, filePath)`：至多试 `RENAME_RETRY_DELAYS_MS.length + 1` 次，失败且错误码在 `RETRYABLE_RENAME_CODES` 里且还有余量时 `await sleep(RENAME_RETRY_DELAYS_MS[i])` 再试，否则上抛；`sleep` 是 `import { setTimeout as sleep } from "node:timers/promises"`。头注释写明原因（Windows 改名覆盖偶发 EPERM / EBUSY、典型是扫描占用）与「等待走真实时间」。取错误码的 `codeOf(error): string | undefined` 另起一行函数，保证 `renameWithRetry` ≤ 20 行。

- [ ] **Step 4: 改 `memory-scheduler.test.ts`「超限文件」用例的泵循环**

该用例在假定时器下跑真实 fs I/O；`vi.advanceTimersByTimeAsync(0)` 不让真实时间过去（本轮探针：400 轮只用 13ms），重试的等待走不完。泵循环改成每轮 `await vi.advanceTimersByTimeAsync(0); await realSleep(5);`（`import { setTimeout as realSleep } from "node:timers/promises"`），上限 200 → 400 轮，循环上方的注释补一句「真实等待是为了改名重试的退避」。

- [ ] **Step 5: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/memory-file.test.ts tests/ai/memory-scheduler.test.ts`
Expected: 全绿。再单跑回归 5 次：`for i in 1 2 3 4 5; do npx vitest run tests/ai/memory-scheduler.test.ts -t "超限文件" 2>&1 | /usr/bin/grep -E "Tests "; done`——5 次都是 `1 passed`。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts apps/tianshu-desktop/tests/ai/memory-file.test.ts apps/tianshu-desktop/tests/ai/memory-scheduler.test.ts
git commit -m "fix(personalization): 记忆文件原子写在改名被占用（EPERM / EBUSY）时退避重试——Windows 上夜间整理因此失败的存量缺陷；调度器回归用例的泵循环让真实时间"
```

---

### Task 2: 内置技能升级路径——安装时指纹标记

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/skill/builtin-skills.ts`
- Test: `apps/tianshu-desktop/tests/ai/builtin-skills.test.ts`

**Interfaces:**
- Produces（导出，供测试）: `BUILTIN_MARKER_FILE = ".tianshu-builtin"`；`fingerprintOf(dir: string): string | null`（`<dir>/SKILL.md` 的 sha256 十六进制；文件不存在（ENOENT）返回 null——执行期订正：计划原文写「文件读不到返回 null」，终审修复波起其他读错误原样上抛、不当成缺失而覆盖，标记文件 `readMarker` 同一口径）。
- `ensureBuiltinSkills(deps)` 签名不变；`SkillRecordPrismaLike` 不变；资源目录 `electron/resources/builtin-skills/<name>/` 每个只有一份 `SKILL.md`（技能加载器只读 `SKILL.md`，标记文件不影响扫描）。

**决定（取舍表 P0-2）**：目标目录里写一个标记文件 `.tianshu-builtin`，内容是**安装 / 升级那一刻内置版 `SKILL.md` 的指纹**。启动自愈时：
- 目录缺 → 复制 + 写标记 + upsert 全量（原行为加写标记）。
- 目录在、**没有标记**（本批之前装的）→ 视作原样：覆盖成内置版 + 写标记 + upsert 全量（description 刷新）。存量内置技能若被人手改过，这一步会覆盖一次——尚未正式发版，行为变化写进更新日志（任务 10）。
- 目录在、有标记：当前内容的指纹 ≠ 标记 → **用户改过，不动文件**，只 upsert 纠 source；当前 = 标记 ≠ 内置 → 原样但落后：覆盖 + 更新标记 + upsert 全量；当前 = 标记 = 内置 → 只 upsert 纠 source。当前内容读不到（`fingerprintOf(targetDir) === null`）→ 视同目录缺：覆盖 + 写标记 + upsert 全量。
- 内置资源目录里没有 `SKILL.md`（`fingerprintOf(sourceDir) === null`）：目标目录缺 → 与原行为一致（读 frontmatter 时抛 ENOENT）；目标目录在 → 只 upsert 纠 source。

- [ ] **Step 1: 写失败的测试**

`tests/ai/builtin-skills.test.ts`：
1. 既有用例「缺失：复制目录 + upsert…」补一条断言：目标目录里有 `.tianshu-builtin`，内容等于 `fingerprintOf(<builtinRoot>/<name>)`。
2. 既有用例「存在:不复制文件(用户内容原样),但纠 source 为 builtin」改写成「存在 + 标记在 + 用户改过（当前指纹 ≠ 标记）：不覆盖、只纠 source」——目标 `SKILL.md` 写成与内置不同的内容、标记写成另一个值，断言内容逐字节不变、`upsert` 的 `update` 恰为 `{ source: "builtin" }`。
3. 新增「本批之前装的（没有标记）：覆盖成内置版并写标记，upsert 全量」。
4. 新增「内置版更新（标记 = 当前内容 ≠ 内置）：升级、刷新标记与描述」——`upsert` 的 `update` 含 `description`（取自内置 frontmatter）。
5. 新增「已是最新（标记 = 当前 = 内置）：不复制」——目标内容与标记都等于内置的，断言 `upsert` 的 `update` 恰为 `{ source: "builtin" }`、目标 `SKILL.md` 与标记文件内容逐字节不变（不要对 `cpSync` 打桩——本模块用的是命名 import，`vi.spyOn(fs, "cpSync")` 拦不到）。
6. 新增「内置资源缺失且目录在：不炸、只纠 source」。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/builtin-skills.test.ts`
Expected: FAIL——没有标记文件 / `fingerprintOf` 未导出 / 旧安装不被覆盖。

- [ ] **Step 3: 实现**

`builtin-skills.ts`：`import { createHash } from "node:crypto"`；`fingerprintOf`；`readMarker(dir): string | null`；`ensureOne` 按「决定」里的分支表走（把分支判定抽成 `planInstall(targetDir, bundled): "full" | "upgrade" | "source-only"` 一类的小函数，保证每个函数 ≤ 20 行）；写标记用 `writeFileSync(path.join(targetDir, BUILTIN_MARKER_FILE), bundled)`。头注释改写成升级语义（原「目录在 → 不复制」那句）。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/builtin-skills.test.ts tests/ai/skill-loader.test.ts`
Expected: 全绿。

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/skill/builtin-skills.ts apps/tianshu-desktop/tests/ai/builtin-skills.test.ts
git commit -m "fix(skill): 内置技能升级路径——安装时写指纹标记，原样的升级到内置新版、用户改过的原样保留；此前只在目录缺失时复制，已装用户拿不到新版 SKILL.md"
```

---

### Task 3: 截断标记补到工具调用块（P3-197）

**Files:**
- Modify: `packages/tianshu-protocol/src/chat-contract.ts:142-150`（`ToolCallBlock`）
- Modify: `packages/tianshu-core/src/run-chat-stream.ts:286-303`（`markTruncated`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/truncated-notice.ts:12-32`（`isMarked` / `truncatedMarkOf`）
- Test: `packages/tianshu-core/src/run-chat-stream-truncated.test.ts`（⑥ 翻转）、`apps/tianshu-desktop/tests/ai/truncated-notice.test.ts`

**Interfaces:**
- Produces（协议）: `ToolCallBlock` 新增两个可选字段 `truncated?: boolean`（这一块因达到输出长度上限被截断，缺席 = 没截断）与 `outputLimit?: number`（截断时生效的输出上限；模型没设上限时缺席）——注释与 `TextBlock` 同款。
- 渲染层 `truncatedMarkOf(blocks)` 的返回形状不变（`{ outputLimit? } | undefined`），只是也认 `tool_call` 块；`MessageItem` 已经按它出提示，不动。

- [ ] **Step 1: 写失败的测试**

1. core：`run-chat-stream-truncated.test.ts` 的「⑥ 末轮没有产出内容（最后一块是工具调用）→ 不标」改成「⑥ 末轮最后一块是工具调用、被截断 → 工具调用块带 truncated 与当时生效的 outputLimit」：断言 `blocks.at(-1)?.type === "tool_call"`、`truncated === true`、`outputLimit === <该用例的上限>`（没配上限的变体不带 `outputLimit` 键——照 ② 的写法再补一条或在本条里分两段）。
2. 渲染层 `tests/ai/truncated-notice.test.ts` 新增「只有工具调用块带标记也能读到」：
```ts
expect(
  truncatedMarkOf([
    { type: "tool_call", toolCallId: "c1", toolName: "x", args: {}, state: "error", truncated: true, outputLimit: 4096 },
  ]),
).toEqual({ outputLimit: 4096 });
```
并把既有「取第一块带 truncated 的文本 / 思考块」的标题与注释改成「文本 / 思考 / 工具调用块」。

- [ ] **Step 2: 跑测试确认失败**

Run: 仓库根 `npm run test:packages -- run-chat-stream-truncated`；`cd apps/tianshu-desktop && npx vitest run tests/ai/truncated-notice.test.ts`
Expected: FAIL——core ⑥ 末块没有 `truncated`（`markTruncated` 对 `tool_call` 直接 return）；渲染层新用例返回 `undefined`。

- [ ] **Step 3: 实现**

- 协议：`ToolCallBlock` 加 `truncated?: boolean; outputLimit?: number;`。
- core `markTruncated`：末块类型判据加上 `"tool_call"`；头注释（「末轮截在工具调用的参数里…不标」）改成「标记挂在本轮最后一块内容上（文本 / 思考 / 工具调用）」。
- 渲染层 `truncated-notice.ts`：`isMarked` 认 `"tool_call"`，改成类型守卫（`block is TextBlock | ThinkingBlock | ToolCallBlock`），`truncatedMarkOf` 里那句二次收窄随之删掉。

- [ ] **Step 4: 跑测试与构建确认通过**

Run: 仓库根 `npm run test:packages -- run-chat-stream-truncated`、`npm --prefix packages/tianshu-protocol run build`、`npm --prefix packages/tianshu-core run build`；`cd apps/tianshu-desktop && npx vitest run tests/ai/truncated-notice.test.ts tests/ai/message-item-truncated.test.tsx`
Expected: 全绿、两个 build 退出码 0。

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-protocol/src/chat-contract.ts packages/tianshu-core/src/run-chat-stream.ts apps/tianshu-desktop/src-react/domains/ai/chat/lib/truncated-notice.ts packages/tianshu-core/src/run-chat-stream-truncated.test.ts apps/tianshu-desktop/tests/ai/truncated-notice.test.ts
git commit -m "feat(chat): 末轮截在工具调用参数里时，截断标记落在工具调用块上——聊天消息此前没有任何说明（P3-197）"
```

---

### Task 4: 共享包四小修（P3-190 / P3-192 / 日期归一按本地 / `runInputJson` 防抛）

**Files:**
- Modify: `packages/tianshu-core/src/graph-compiler.ts:277-294`（`branchTargetsOf`）与 `:312-318`（路由函数）
- Modify: `packages/tianshu-core/src/graph-schema.ts:958-960`（`RESERVED_NODE_IDS`）
- Modify: `packages/tianshu-core/src/graph-inputs.ts:68-88`（`normalizeDate` / `todayIso`）
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts:423-430`（`runInputJson`）
- Test: `packages/tianshu-core/src/graph-compiler.test.ts`、`packages/tianshu-core/src/graph-inputs.test.ts`、`packages/tianshu-core/src/graph-executor/executor-ports.test.ts`、`apps/tianshu-desktop/tests/ai/graph-schema.test.ts:180-186`

**Interfaces:**
- Produces: `graph-inputs.ts` 模块私有 `localDateIso(date: Date): string`（`todayIso` 与 `normalizeDate` 共用）。
- `RESERVED_NODE_IDS` 多一个 `"constructor"`；`validateGraph` 的 `reservedNodeId` 报错路径不变（渲染层已有文案）。

- [ ] **Step 1: 写失败的测试**

1. `graph-compiler.test.ts` 新增「未映射的分支值叫 `toString` / `constructor`：按兜底走（与未映射的普通值同结果）」——照 `:188` 一带既有的路由用例写法：条件节点映射只有 `{ a: "b" }`，运行时 `nodeRoutes[from]` 分别给 `"toString"` 与 `"constructor"`，断言路由函数返回的是兜底目标（`ROUTE_FALLBACK` 对应的那个），而不是任意函数 / 未定义目标。
2. `apps/tianshu-desktop/tests/ai/graph-schema.test.ts:180-186` 的列表加 `"constructor"`（标题同步成「inputs/nodes/route/constructor」）。
3. `graph-inputs.test.ts` 新增「带时间的日期串归一按本地日期」：
```ts
const input = "2026-12-28T00:30:00+08:00";
const expected = localDateOf(new Date(Date.parse(input))); // 用本地 getter 拼 yyyy-MM-dd
expect(normalizeGraphInputs([dateField], { d: input })).toEqual({ ok: true, inputs: { d: expected } });
```
注释写明：在 UTC+8 下它与 UTC 日期（12-27）不同，钉住不再取 UTC。
4. `executor-ports.test.ts` 新增「inputs 序列化抛错（循环引用）时运行行照常创建、`inputJson` 缺席」——照同文件「inputs 是空对象时不带 inputJson」那条的装配（`runWith` 入参类型不符处按该文件既有写法处理）。

- [ ] **Step 2: 跑测试确认失败**

Run: 仓库根 `npm run test:packages -- graph-compiler`、`npm run test:packages -- graph-inputs`、`npm run test:packages -- executor-ports`；`cd apps/tianshu-desktop && npx vitest run tests/ai/graph-schema.test.ts`
Expected: FAIL——四条各按预期红（路由把继承属性当目标；`constructor` 没报 `reservedNodeId`；日期是 UTC 的前一天；序列化抛错冒到调用方）。

- [ ] **Step 3: 实现**

- `graph-compiler.ts`：`:291` 改 `if (!Object.hasOwn(pathMap, key))`；`:315` 改 `Object.hasOwn(pathMap, route) ? route : ROUTE_FALLBACK`。
- `graph-schema.ts`：`RESERVED_NODE_IDS` 加 `"constructor"`，注释补一句（过 kebab 正则但 LangGraph 编译期用 `key in channels` 拒绝它、报错晦涩）。
- `graph-inputs.ts`：抽出 `localDateIso`，`normalizeDate` 的 `:78` 改 `localDateIso(new Date(parsed))`，`todayIso` 改 `localDateIso(new Date())`；注释写「按进程时区的日历日算——东八区 00:30 归一成前一天是存量缺陷」。
- `executor.ts` `runInputJson`：`JSON.stringify` 包进 try/catch，抛错时记一条 `log.warn`（用该文件既有的日志句柄）并返回 `{}`（头注释「绝不向调用方抛」的契约补全）。

- [ ] **Step 4: 跑测试与构建确认通过**

Run: 仓库根 `npm run test:packages -- graph-compiler`、`npm run test:packages -- graph-inputs`、`npm run test:packages -- executor-ports`、`npm --prefix packages/tianshu-core run build`；`cd apps/tianshu-desktop && npx vitest run tests/ai/graph-schema.test.ts tests/ai/graph-run-input.test.ts`
Expected: 全绿、build 退出码 0。

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/graph-compiler.ts packages/tianshu-core/src/graph-schema.ts packages/tianshu-core/src/graph-inputs.ts packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-compiler.test.ts packages/tianshu-core/src/graph-inputs.test.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts apps/tianshu-desktop/tests/ai/graph-schema.test.ts
git commit -m "fix(core): 条件边分支值撞原型属性名按兜底走、节点 id 保留 constructor、带时间的日期串按本地日期归一、当次输入序列化失败不带 inputJson"
```

---

### Task 5: 主进程预设写入按图串行化（P3-196）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/graph-run-presets.ts:186-232`
- Test: `apps/tianshu-desktop/tests/ai/graph-run-presets.test.ts`

**Interfaces:**
- Produces: 模块私有 `withPresetsLock<T>(graphId: number, task: () => Promise<T>): Promise<T>`——同一张图的读改写排队执行（`Map<number, Promise<unknown>>` 链：接在上一条的 `catch(() => undefined)` 之后，结束且链尾仍是自己时删键）。
- `saveRunPresets` / `recordLastInput` / `getRunPresets` 的签名与返回值不变；校验（`validateRunPresets`）仍在锁外先做。

- [ ] **Step 1: 写失败的测试**

`graph-run-presets.test.ts` 新增「并发：存预设与记上次输入同时发生，两半都在」——prisma 替身的 `findFirst` 第二次调用挂起在一个 deferred 上，直到 `$executeRawUnsafe` 被调过一次才放行（模拟两个读改写交错）；同时发 `saveRunPresets(graphId, uid, [presetA])` 与 `recordLastInput(graphId, uid, snapshotB)`；断言最后一次 `$executeRawUnsafe` 收到的 JSON 解析后 `presets` 含 `presetA` **且** `lastInput` 等于 `snapshotB` 的归一形态。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/graph-run-presets.test.ts -t "并发"`
Expected: FAIL——没有锁时后写的把先写的那一半盖回去（缺 `presetA` 或缺 `lastInput`）。

- [ ] **Step 3: 实现**

`saveRunPresets`：校验后 `return withPresetsLock(graphId, async () => { …读、拼、写… })`；`recordLastInput`：`try` 里整段读改写包进 `withPresetsLock`。`readOwnedJson` / `writePresets` 不动。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/graph-run-presets.test.ts tests/ai/graph-repo.test.ts`
Expected: 全绿。

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/orchestration/graph-run-presets.ts apps/tianshu-desktop/tests/ai/graph-run-presets.test.ts
git commit -m "fix(orchestration): 上次输入与预设的两个写入口按图串行化——同列读改写并发时后写的会盖掉先写的那一半（P3-196）"
```

---

### Task 6: 工作流列表与运行界面小修一组

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-table.tsx:321-335`（`LastRunBadges`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/host-routing/adapters/orchestration.ts:123-137`（`remoteGraphRunTest`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/views/RunHistoryView.tsx:162-194`
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-in-flight.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run.ts:499-516`、`hooks/use-graph-versions.ts:216-243`（删本地 `useInFlight` 与 `InFlight` 类型，改 import）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-presets.ts:40-65`（`formValuesOf` / `formValueOf`）
- Test: `tests/ai/graph-list-view.test.tsx`、`tests/ai/host-routing/graph-run-test-adapter.test.ts`（新建）、`tests/ai/run-history-panel.test.tsx`、`tests/ai/run-presets.test.ts`、`tests/ai/use-graph-run.test.tsx`、`tests/ai/use-graph-versions.test.tsx`

**Interfaces:**
- Produces: `hooks/use-in-flight.ts` 导出 `interface InFlight { value: boolean; wrap: (task: () => Promise<void>) => Promise<void> }` 与 `function useInFlight(): InFlight`（取 `use-graph-run.ts` 那份的 `useMemo` 实现，逐字搬）。
- `remoteGraphRunTest` 签名不变；实现改成 `(await remoteGraphList(connId)).find((r) => r.id === id)`（`remoteGraphList` 同文件 `:47` 已有，续页到取完）。
- `RunHistoryView` 改用 `GraphRunStatusBadge`（`orchestration/components/graph-run-status.tsx:46`，props `status` / `title?`）；`title` 只在 `failed` 且有 `error` 时给 `localizeRunError(run.error, t)`。

- [ ] **Step 1: 写失败的测试**

1. `graph-list-view.test.tsx` 新增两条：「最近运行成功且含降级节点：出降级小标记」「最近运行失败且含降级节点：不出降级小标记」（夹具 `lastRun` 带 `degraded: true`，按 `chat:orchestration.list.degradedHint` 的文案找标记）。
2. 新建 `tests/ai/host-routing/graph-run-test-adapter.test.ts`：「目标图排在远端图列表第二页：续页找到、试运行不报 GRAPH_NOT_FOUND」——替身 `RemoteGraphApi.graphList` 第一页回 200 条（不含目标）、第二页含目标 id；断言 `graphList` 调了 2 次、随后的远端运行调用（`graphRunTest` 或适配器实际调的那个）被调且入参的图 id 正确。
3. `run-history-panel.test.tsx`（`RunHistoryView` 的既有测试文件按 grep 为准）：加一条「失败原因挂在徽标 title 上」，并确认成功 / 失败 / 挂起三行的徽标文案仍按 `chat:automation.runs.status*` 出。
4. `run-presets.test.ts` 新增：「载荷里没有的键不下标读（`__proto__` 作键名时 json 字段回缺省）」——`formValuesOf([{ key: "__proto__", type: "json" }], {})` 不抛、值是该字段的初始值；「enum 候选值改过之后，存值不在候选里就不回填」——字段 `enumValues: ["a", "b"]`、存值 `"c"` → 返回该字段初始值。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/graph-list-view.test.tsx tests/ai/host-routing/graph-run-test-adapter.test.ts tests/ai/run-presets.test.ts`
Expected: FAIL——失败行也出降级标记；`__proto__` 键读到继承属性；enum 旧值被回填；适配器新用例报 `GRAPH_NOT_FOUND`。

- [ ] **Step 3: 实现**

- `graph-table.tsx`：`{lastRun.degraded && lastRun.status === "success" && (…)}`，注释补「与运行记录弹窗同口径」。
- `host-routing/adapters/orchestration.ts`：`remoteGraphRunTest` 用 `remoteGraphList`；头注释补一句「续页到取完——此前只取第一页 200 张」。
- `RunHistoryView.tsx`：五段内联 `Badge` 换成一颗 `GraphRunStatusBadge`；删掉不再用的 `Badge` import（若别处还用就留）。
- 新建 `hooks/use-in-flight.ts`；两处 hook 改 import，删本地副本。
- `run-presets.ts`：`formValuesOf` 改 `Object.hasOwn(inputs ?? {}, field.key)`；`formValueOf` 对 `field.type === "enum"` 且值为不在 `field.enumValues` 里的字符串时返回 `initialFieldValue(field)`。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/graph-list-view.test.tsx tests/ai/host-routing/graph-run-test-adapter.test.ts tests/ai/run-history-panel.test.tsx tests/ai/run-presets.test.ts tests/ai/use-graph-run.test.tsx tests/ai/use-graph-versions.test.tsx`
Expected: 全绿。`RunHistoryView` 的成功徽标从写死的 emerald 类名换成 `GraphRunStatusBadge` 的 `SuccessBadge`，既有用例若按类名断言，改成按文案与 role 断言。

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/graph-table.tsx apps/tianshu-desktop/src-react/domains/ai/host-routing/adapters/orchestration.ts apps/tianshu-desktop/src-react/domains/ai/automation/views/RunHistoryView.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-in-flight.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-run.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-graph-versions.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/run-presets.ts apps/tianshu-desktop/tests/ai/graph-list-view.test.tsx apps/tianshu-desktop/tests/ai/host-routing/graph-run-test-adapter.test.ts apps/tianshu-desktop/tests/ai/run-history-panel.test.tsx apps/tianshu-desktop/tests/ai/run-presets.test.ts
git commit -m "fix(orchestration): 工作流列表小修——降级小标记只在成功时出、远程试运行续页找图、自动化运行列表复用状态徽标、useInFlight 单份、预设回填不读继承属性且校验 enum 候选"
```

---

### Task 7: 可访问性一组——`Field` 标签关联与 uitest 回滚按钮的 aria

**Files:**
- Create: `apps/tianshu-desktop/src-react/components/ui/field-label.tsx`
- Modify: `apps/tianshu-desktop/src-react/components/ui/input.tsx`、`textarea.tsx`、`select.tsx`（`SelectTrigger`）、`switch.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/shared.tsx:297-322`（`Field`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/versions-tab.tsx:528-529`
- Test: 新建 `apps/tianshu-desktop/tests/ai/field-label.test.tsx`；`tests/uitest/versions-tab.test.tsx:1105`

**Interfaces:**
- Produces: `components/ui/field-label.tsx` 导出 `FieldLabelProvider({ id, children })`、`useFieldLabelId(): string | null`、`useFieldLabelling(props: { "aria-label"?: string; "aria-labelledby"?: string }): { "aria-labelledby"?: string }`（字段标签在场、且控件自己没给 `aria-label` / `aria-labelledby` 时才返回 `{ "aria-labelledby": <标签 id> }`，否则 `{}`）。
- `Field` 的 props 不变。

**背景**：`Field`（`<Label>` + children）在节点字段区有 130 余处使用，children 多是 `<Input>`（97 处）/ `<SelectTrigger>`（29）/ `<Switch>`（7）/ `<Textarea>`（5），也有 `KeyValueInput` 这类复合件——所以不走 `htmlFor`（多个输入框会撞 id），改用 `aria-labelledby` 引用标签的 id；控件通过上下文读标签 id，调用点零改动。

- [ ] **Step 1: 写失败的测试**

`tests/ai/field-label.test.tsx`（文件头 `// @vitest-environment jsdom`）：
```tsx
it("Input 在 Field 里：按字段名能找到（aria-labelledby 指向标签）", () => {
  render(<Field label="模型"><Input /></Field>);
  expect(screen.getByRole("textbox", { name: "模型" })).toBeTruthy();
});
it("Radix Select 的触发器：可访问名是字段名", () => {
  render(<Field label="服务商"><Select><SelectTrigger><SelectValue placeholder="选" /></SelectTrigger></Select></Field>);
  expect(screen.getByRole("combobox", { name: "服务商" })).toBeTruthy();
});
it("控件自带 aria-label 时不覆盖", () => {
  render(<Field label="模型"><Input aria-label="自定义" /></Field>);
  expect(screen.getByRole("textbox", { name: "自定义" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "模型" })).toBeNull();
});
it("Switch 在 Field 里：switch 的可访问名是字段名", () => { /* 同上写法 */ });
it("Input 不在 Field 里：不挂 aria-labelledby", () => {
  render(<Input />);
  expect(document.querySelector("input")?.getAttribute("aria-labelledby")).toBeNull();
});
```
`tests/uitest/versions-tab.test.tsx:1105` 的 `toBe("false")` 改成 `toBeNull()`（空闲时不出 `aria-disabled`），标题同步。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/field-label.test.tsx tests/uitest/versions-tab.test.tsx`
Expected: FAIL——按名字找不到 textbox / combobox / switch（没有可访问名）；`aria-disabled` 仍是 `"false"`。

- [ ] **Step 3: 实现**

- 新建 `field-label.tsx`（React 上下文；`useFieldLabelling` 内部调 `useFieldLabelId`）。
- `Input` / `Textarea` / `SelectTrigger` / `Switch`：`const labelling = useFieldLabelling(props);` 把 `{...labelling}` 铺在 `{...props}` **之后**（显式给了就不覆盖）。
- `Field`：`const labelId = useId();`，`<Label id={labelId} className="text-xs">`，children 包进 `<FieldLabelProvider id={labelId}>`。
- `versions-tab.tsx:528-529`：`aria-disabled={rolling || undefined}`、`aria-busy={rolling || undefined}`。

- [ ] **Step 4: 跑测试确认通过（含回归面）**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/field-label.test.tsx tests/uitest/versions-tab.test.tsx tests/ai/graph-node-common-fields.test.tsx tests/ai/graph-run-input-form.test.tsx tests/ai/graph-llm-fields.test.tsx tests/ai/graph-nodes-extra.test.ts`
Expected: 全绿。若有用 `getByRole("textbox")` 不带名字、原本靠「唯一匹配」查到的输入框因可访问名出现而变化，按名字改断言。对动过的 6 个源文件跑 `npx prettier --write` 与 `npx eslint`。

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/src-react/components/ui/field-label.tsx apps/tianshu-desktop/src-react/components/ui/input.tsx apps/tianshu-desktop/src-react/components/ui/textarea.tsx apps/tianshu-desktop/src-react/components/ui/select.tsx apps/tianshu-desktop/src-react/components/ui/switch.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/shared.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/case-detail/versions-tab.tsx apps/tianshu-desktop/tests/ai/field-label.test.tsx apps/tianshu-desktop/tests/uitest/versions-tab.test.tsx
git commit -m "fix(ui): Field 的标签与控件关联（读屏能读到字段名、Radix Select 触发器有可访问名）；uitest 回滚按钮空闲时不再渲染 aria-disabled=false"
```

---

### Task 8: 界面收尾一组——复制换行归并、`?model=` 读取失败也清、无人用的 props

**Files:**
- Move: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/clipboard-text.ts` → `apps/tianshu-desktop/src-react/lib/clipboard-text.ts`（`git mv`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-copy-text.ts`、`apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx:47-66`（`CopyButton`）、`tests/ai/clipboard-text.test.ts`（import 路径）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/provider/views/ProviderSettingsView.tsx:157-173`（直达 effect）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/trace-truncated-notice.tsx:9-23`
- Test: 新建 `tests/ai/use-copy-text.test.tsx`；`tests/ai/provider-settings-deep-link.test.tsx`（加 ⑤）

**Interfaces:**
- `useCopyText()` 的返回形状不变；`copyText(text)` 写剪贴板前过一遍 `toClipboardText(text, isWindowsHost(navigator.userAgent))`。
- `toClipboardText(text, windows)` / `isWindowsHost(ua)` 改从 `@/lib/clipboard-text` 导入（签名不变）。
- `TruncatedNotice`（轨迹用）不再接收 props。

- [ ] **Step 1: 写失败的测试**

1. 新建 `tests/ai/use-copy-text.test.tsx`（jsdom）：「Windows 宿主：复制出的文本换行是 CRLF」——`Object.defineProperty(navigator, "userAgent", { value: "… (Windows NT 10.0; Win64; x64)", configurable: true })`，替身 `navigator.clipboard.writeText`，`copyText("a\nb")` 后断言写入 `"a\r\nb"`；「非 Windows：原样 LF」用 Mac UA 断言 `"a\nb"`。
2. `provider-settings-deep-link.test.tsx` 加「⑤ 模型列表读取失败：参数照样清掉、不打开弹窗」——模型查询替身 reject，其余照 ①–④。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/use-copy-text.test.tsx tests/ai/provider-settings-deep-link.test.tsx`
Expected: FAIL——`copyText("a\nb")` 写的是 `"a\nb"`；⑤ 的地址里仍带 `?model=`。

- [ ] **Step 3: 实现**

- `git mv` 后改三处 import；`use-copy-text.ts` 的 `copyText` 转换；`NodeTestDialog.tsx` 的 `CopyButton` 改成 `copyText(text)`，删掉不再用的 `isWindowsHost` / `toClipboardText` import。
- `ProviderSettingsView.tsx`：effect 首两句改成 `if (deepLinkModelId === null) return; if (modelsQuery.data === undefined && !modelsQuery.isError) return;`，`models` 的查找只在 `data` 在场时做，其余不动；依赖数组加 `modelsQuery.isError`。
- `trace-truncated-notice.tsx`：删 `titleKey` / `hintKey` 两个 prop 与默认值，两个 `t()` 直接写两个键；三个调用方 `<TruncatedNotice />` 不用改。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/ai/use-copy-text.test.tsx tests/ai/clipboard-text.test.ts tests/ai/node-test-dialog.test.tsx tests/ai/provider-settings-deep-link.test.tsx tests/ai/graph-run-trace-view.test.tsx`
Expected: 全绿（`node-test-dialog.test.tsx` 里 Windows UA 下复制仍写 CRLF 的既有断言不变——转换从按钮挪进 hook）。

- [ ] **Step 5: Commit**

```bash
git add -A apps/tianshu-desktop/src-react/lib/clipboard-text.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/clipboard-text.ts apps/tianshu-desktop/src-react/domains/ai/chat/hooks/use-copy-text.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/tests/ai/clipboard-text.test.ts apps/tianshu-desktop/src-react/domains/ai/provider/views/ProviderSettingsView.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/trace-truncated-notice.tsx apps/tianshu-desktop/tests/ai/use-copy-text.test.tsx apps/tianshu-desktop/tests/ai/provider-settings-deep-link.test.tsx
git commit -m "fix(ui): 复制到剪贴板按宿主平台换行归并进 useCopyText（六处调用点一并生效）、?model= 直达在模型列表读取失败时也清掉、轨迹截断提示删掉无人用的两个 prop"
```

---

### Task 9: 测试卫生一组

**Files:**
- Modify: `apps/tianshu-desktop/tests/infrastructure/migration-runner.test.ts:8-22`、`tests/infrastructure/migration-registry.test.ts:7-13`（各加 `afterAll` 删临时数据根）
- Modify: `apps/tianshu-desktop/tests/ai/hooks-contract-types.test.ts:29-32`（删占位 `it`，头注释 `:9-10` 同步）
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts:111-112`（`repoRel` / `desktopRel` 归一分隔符）
- Modify: `apps/tianshu-desktop/tests/commons/ipc-channels.test.ts:322-370`（扫描器自检 + 非字面量登记清单）
- Create: `apps/tianshu-desktop/tests/ai/use-graph-row-actions.test.tsx`
- Modify: `apps/tianshu-desktop/tests/ai/graph-repo.test.ts`（`publishTestOutcome` 两分支）

**Interfaces:** 无（纯测试）。

**背景**：两个迁移测试各自把 `process.env.TIANSHU_DATA_ROOT` 指到 `<tmpdir>/tianshu-mig-*-<pid>`、压过全局 setup 的隔离根，而 setup 的 `afterAll` 只删它自己那一个——每跑一轮漏两个目录（`%TEMP%` 下已积约 5.96 万个）。IPC 守卫扫描器只认字面量登记，主进程现有 11 处非字面量登记它看不见（`window.service.ts:36` 的 `TOGGLE_FULL_SCREEN_CHANNEL = "window:toggleFullScreen"`，`file-window.service.ts` 里 `FILE_WINDOW_IPC.*` 的 9 处，`ipc-user.ts:85` 的包装本体）。`e2e-uitest-graph.test.ts` 的「闭包遍历有效」在 Windows 常红：`repoRel` 产出反斜杠路径、与 `PINNED` 的斜杠清单比不上（本轮复现 11 条里恰 1 红）。

- [ ] **Step 1: 写改动**

1. 两个迁移测试：`afterAll(async () => { await fs.rm(dataRoot, { recursive: true, force: true }).catch(() => undefined); })`（注释照 `tests/setup.ts` 的「删不掉只是多留一个目录、不该报红」口径）。
2. `hooks-contract-types.test.ts`：删掉「运行时占位」那条 `it`；头注释里「文件里仍留一个 it」那句改成「运行时不留用例，牙在 typecheck:witness」。
3. `e2e-uitest-graph.test.ts`：`repoRel` 与 `desktopRel` 的返回值 `.split(path.sep).join("/")`。
4. `ipc-channels.test.ts`：守卫 describe 里加一条「扫描器自检：跨行形态的登记也扫得到（`orchestration:resumeRun` @ graph.repo.ts）」；再加一条「非字面量登记的通道在白名单里」——`NON_LITERAL_INVOKE_CHANNELS` 常量列出 `window:toggleFullScreen` 与 `FILE_WINDOW_IPC` 的 9 个值（从 `electron/domains/ai/file-window/file-window.service.ts:35` 的定义逐字抄），逐个 `expect(isInvokeAllowed(ch)).toBe(true)`，注释写明扫描器看不见这一类、清单靠人维护。
5. 新建 `tests/ai/use-graph-row-actions.test.tsx`（jsdom）：「`useGraphToggle` 失败：toast 错误带 `loadFailed` 文案」「`useGraphExport` 取消（`exportWorkflow` 回 null）：不弹任何 toast」「`useGraphExport` 成功：toast 成功带路径」。
6. `graph-repo.test.ts` 新增两条：「试运行成功收尾：发布 `taskFinished`（targetType graph、outcome success）」「试运行挂起（interrupted）：不发 `taskFinished`」——照该文件 `launchTestRun` 既有的装配（`executeGraphRun` 替身回 outcome，`publishAutomationEvent` 的替身按该文件既有的 mock 方式取）。

- [ ] **Step 2: 跑测试**

Run: `cd apps/tianshu-desktop && npx vitest run tests/infrastructure/migration-runner.test.ts tests/infrastructure/migration-registry.test.ts tests/ai/hooks-contract-types.test.ts tests/ai/uitest/e2e-uitest-graph.test.ts tests/commons/ipc-channels.test.ts tests/ai/use-graph-row-actions.test.tsx tests/ai/graph-repo.test.ts`
Expected: 全绿——其中 `e2e-uitest-graph.test.ts` 在 Windows 上 11/11（此前「闭包遍历有效」常红）；`ipc-channels.test.ts` 若非字面量清单里有通道不在白名单，那是真缺口：**不要改清单迁就**，报给控制器。`%TEMP%` 下不再出现新的 `tianshu-mig-runner-*` / `tianshu-mig-registry-*` 目录。

- [ ] **Step 3: Commit**

```bash
git add apps/tianshu-desktop/tests/infrastructure/migration-runner.test.ts apps/tianshu-desktop/tests/infrastructure/migration-registry.test.ts apps/tianshu-desktop/tests/ai/hooks-contract-types.test.ts apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts apps/tianshu-desktop/tests/ai/use-graph-row-actions.test.tsx apps/tianshu-desktop/tests/ai/graph-repo.test.ts
git commit -m "test(desktop): 测试卫生——迁移测试删自己的临时数据根、删占位 it、守卫自检归一路径分隔符（Windows 常红）、IPC 扫描器自检与非字面量登记清单、补 useGraphToggle / useGraphExport / publishTestOutcome 用例"
```

---

### Task 10: 文档一组

**Files（均在仓库内）:**
- Modify: `docs/design/workflow-graphs.md`、`docs/design/monitoring.md`
- Modify: `docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md`、`docs/superpowers/specs/2026-12-24-llm-output-limit-truncation-design.md`（§6 裁定 3 / §11）、`docs/superpowers/specs/2026-12-24-graph-version-history-design.md`（§11 已知限制补一条）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts:566`、`apps/tianshu-desktop/tests/infrastructure/db-sql-consistency.test.ts`（两处注释）
- Modify: `docs/architecture/glossary.md`、`docs/update-log.md`、`docs/architecture/complexity-budget.md`（P3-190 / P3-192 / P3-196 / P3-197 四行）

**Interfaces:** 无（纯文档与注释）。

- [ ] **Step 1: 逐条订正**（锚点按文字找，行号会漂）

1. `docs/design/workflow-graphs.md`：`§风险` 里「双 executor 副本漂移风险：桌面 4843 行与 server 副本是手动摘取+改造点登记模式…建议纳入 check:drift 基线或继续抽公共段」一整条改成现状——执行器本体 2026-11-25 起单份在 `packages/tianshu-core/src/graph-executor/`，桌面 `electron/domains/ai/orchestration/graph-executor.ts` 只剩 291 行端口装配，server 的 `apps/tianshu-server/src/core/graph/graph-executor.ts` 是无头装配层；「桌面执行器恒传 `allowPrivateNetwork: true`（graph-executor.ts 1163-1166 行注释…）」去掉行号、改成「（`graph-executor.ts` 的 httpUrlPolicy 装配处注释…）」；文件数「17 文件 / 22 文件」改成不带数字的说法（「以 `git ls-files` 实况为准」）。
2. `docs/design/monitoring.md`：`:46` 表格行去掉 `recordGraphMonitorEvents`（已退役，全仓无此函数），「埋点共六处」改成「以 grep 为准」；`:90`「`TraceEntry` 桌面定义于 `electron/domains/ai/orchestration/graph-executor.ts:107`」改成共享包里的实际位置（grep `interface TraceEntry` / `type TraceEntry` 定位后写）。
3. `steps.ts:566` 与 `db-sql-consistency.test.ts` 两处：「默认约定（<表>_<列串>_key / _index）」改成「唯一索引沿 Prisma 缺省 `_key`；普通索引用 `_index` 是沿 v20 先例（Prisma 对无 `map:` 的 `@@index` 缺省后缀是 `_idx`）」。
4. `2026-12-24-graph-list-run-drawer-design.md`：状态行改「已落地（三批：2026-12-26 / 26 / 27）」；§2 那段的指向提示改成「订正见执行期订正第 3、4、5 条」；执行期订正第 3 条加「设计时」；第 8 条「主色描边」→「中性描边」；「已知限制」里「两个先例在列表查询里都刻意不取轨迹」点出一个是 `run-session.service.ts` 的 `RUN_SUMMARY_SELECT`、「毫秒到几十毫秒级」标成估计；§11 第 1 条挂第 7 条的指向提示；§11 第 6–10、17、18 条与 §12 第一条加「订正见 §14 第 N 条」；§14 查询键写法统一成一处样式；§14 再订正第 13 条里的「收口后」改成结果态用语；§7「两列，都可空」与 §11 第 14 条「加出两列」后加「（实际三列加两条索引与一次回填，见 §15 第 3 条）」；§13 第 7 条与末尾「从轨迹现算」改成「v21 起是降级标记列（订正见 §15 第 4 条）」；§14 第 13 条「那个弹窗一行不动」改成「第 3 批只换了续跑失败的错误映射」；§15 第 2 条「不会互相盖掉」改成「各管各的一半；读改写不原子（清欠批起按图串行化）」；§15 第 3 条里「开发库不会重建四列索引」的理由改成「真正的闸是版本号（步骤对已是 21 的库不再跑）」；§15 第 7 条「两路分流」改成「三路分流、三个界面」。
5. `2026-12-24-llm-output-limit-truncation-design.md`：§6 裁定 3 与 §11 对应条改成「工具调用块上也标（清欠批，2026-12-28；协议 `ToolCallBlock.truncated` / `outputLimit`）」。
6. `2026-12-24-graph-version-history-design.md` §11 已知限制：补「最新一次保存的记版本失败时（只告警）第一行带「当前」却显示上一版内容」；补「每图留 50 版，第 51 版起列表最后一行没有可对照的上一版（文案已区分）」若尚无。
7. `docs/user-manual.md`：「抽屉开着的时候上次输入变了（比如在编辑器里又试运行了一次）」的例子改成「关掉抽屉后在编辑器试运行过一次、再打开抽屉」；§13.7 讲试运行弹窗处补半句「带出上次输入」；更新日志 `docs/update-log.md` 里「the inputs of the last manual run」改成「of the last run started from the drawer or the test-run dialog」。
8. `docs/architecture/glossary.md`：加两条——「版本号（工作流）」两个意思（乐观锁的 `version` 与历史版本号）；「恢复（版本历史）」是另存为新版本，「回滚（uitest）」是用例的版本回退，不是一回事。
9. `docs/update-log.md` 的 `## Unreleased` 追加本批条目（英文，照既有风格）：内置技能升级（原样的自动升到新版、改过的保留；本批之前装的在首次启动覆盖一次）；记忆文件写盘被占用时重试（夜间记忆整理不再因此在 Windows 上失败）；聊天回复截在工具调用里时也出截断提示；工作流列表的降级小标记只在最近一次运行成功时出；带时间的日期输入按本地日期归一（东八区零点到八点此前归成前一天）；复制到剪贴板按平台换行（Windows 用 CRLF）；节点编辑器的字段标签能被读屏读到；远程主机下排在第 200 张之后的工作流能试运行；预设与上次输入同时保存不再互相覆盖。
10. `docs/architecture/complexity-budget.md`：P3-190 / P3-192 / P3-196 / P3-197 四行按台账既有格式划线并写清偿注（「**已清偿（2026-12-28，清欠批）**：…」），清偿路径列改 ✅。

- [ ] **Step 2: 核对**

Run: `/usr/bin/grep -n "recordGraphMonitorEvents" docs/design/monitoring.md | head`（只应剩「已退役」语境的句子）；`/usr/bin/grep -n "4843" docs/design/workflow-graphs.md`（应为空）；`cd apps/tianshu-desktop && npx vitest run tests/infrastructure/db-sql-consistency.test.ts`（只改注释，应全绿）。
Expected: 三项都符合。

- [ ] **Step 3: Commit**

```bash
git add docs/design/workflow-graphs.md docs/design/monitoring.md docs/superpowers/specs/2026-12-24-graph-list-run-drawer-design.md docs/superpowers/specs/2026-12-24-llm-output-limit-truncation-design.md docs/superpowers/specs/2026-12-24-graph-version-history-design.md docs/user-manual.md docs/architecture/glossary.md docs/update-log.md docs/architecture/complexity-budget.md apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts apps/tianshu-desktop/tests/infrastructure/db-sql-consistency.test.ts
git commit -m "docs: 清欠批——设计文档与手册的旧话订正、术语表两条、更新日志条目、复杂度台账 P3-190 / 192 / 196 / 197 划线"
```

---

## 验证口径（人眼清单）

真浏览器里没人看过、要用户目视的：

1. 内置技能升级：在 `~/.tianshu/<分组>/skills/workflow-creator/` 手改 `SKILL.md` 一行，重启应用后改动的行还在、`.tianshu-builtin` 内容不变；把它删掉重启，恢复成内置版。
2. 聊天里让模型在工具调用参数中途被截断（把「最大输出」调到很小），回复下方的灰底截断提示出现、位置与文本被截断时一致。
3. 工作流列表：最近一次运行失败且含降级节点的行不再出「含降级节点」小标记；成功行照出。
4. 自动化页的运行记录列表：徽标换成工作流列表同款的共用组件 `GraphRunStatusBadge`，外观应与改前一致或极接近（共用徽标的成功色仍是存量的 emerald，本批没有换成主题变量），挂起 / 失败 / 跳过徽标外观不变；橙色主题与暗色模式下看一眼。
5. 节点编辑器属性面板：每个字段的标签外观不变（只是多了 `id`）；Windows 读屏（讲述人）走到输入框时念出字段名。
6. Windows 上从聊天代码块复制多行代码粘到记事本：换行正常（CRLF）。
7. 服务商设置页在模型列表读取失败时从 `?model=` 进来：地址里的参数被清掉、不弹窗。
8. 节点编辑器的复合编辑器（开始节点的候选值 / 默认值、意图清单、变量赋值、条件分支）：Windows 讲述人走到每个控件时各念自己的名字（候选值、默认值、比较符、操作类型、偏移单位……），不再全念字段名；变量赋值里截取起始 / 结束下标、日期格式串、偏移量、兜底值这五个框念「变量赋值」（它们没有自己的名字，已知）；开始节点的变量类型下拉念「变量类型」（字段标签本就是它的名字，不算不符）。
9. 用「覆盖安装」导入一个与内置技能同名、包里自带 `.tianshu-builtin` 的技能，重启应用：它仍是用户装的（分组 / 徽标 / 可卸载都不变，没有被换成内置版）。

## 执行期勘误（2026-12-28）

计划写错或漏掉、执行期按代码实况改准的（裁定全文在 SDD 台账）：

1. 任务 1：调度器回归用例的 EPERM 是用例自己的紧轮询 `readFileSync` 占着目标文件造成的——职责收窄为「用例自己不再制造 EPERM」；生产重试保留（杀软 / 索引短暂占用是 Windows 上改名覆盖的常见形态）。`RETRYABLE_RENAME_CODES` 不是导出（见任务 1 的 Interfaces）。
2. 任务 2：`vi.spyOn(fs, "cpSync")` 拦不到具名导入——测试按 `upsert.update` 形状与文件内容断言。计划的「没有标记 → 覆盖」与安装器的覆盖导入组合后，会把用户导入的同名技能每次重启盖回内置版——改走「没有标记先问库」（记录是用户装的形态就跳过）。评审与终审修复波又补了四处：资源缺失的分支排到问库之后；升级后标记写入失败的自愈（内容 = 当前内置版即视为最新）；安装器落地时丢掉导入包自带的 `.tianshu-builtin`；`fingerprintOf` / `readMarker` 只认 ENOENT（其他读错误上抛，不再当成缺失而覆盖用户改动）。
3. 任务 3：简报的 `blocks.at(-1)` 与「core 测试也别用 `Array.at`」冲突——改成对整个 `result.blocks` `toStrictEqual`。
4. 任务 4：日期样本 `2026-12-28T00:30:00+08:00` 命中没改的字面前缀分支——换成 `2026/12/28 00:30:00`；保留名提示文本要桌面与 server 两份同改。
5. 任务 6：简报里修复 5 的 `Object.hasOwn(inputs ?? {}, key)` 在 strict 下过不了类型检查——抽 `ownValueOf` 与 `carriedValueOf` 共用。
6. 任务 7：计划的上下文不准（`graph-run-input-form.tsx` / `graph-version-diff-pane.tsx` 不用 orchestration 的 `Field`）。终审发现 `FieldLabelProvider` 把字段标签铺到了复合编辑器的每个控件上（读屏回退：原本按占位符各有名字的框全念字段名）——修复波给 14 个控件写了显式 `aria-label`（新增三把键 `condOperator` / `varOpType` / `varDateUnitLabel`），变量赋值里五个输入框仍念字段标签（记账后手）。
7. 任务 8：简报的 `git add -A <路径>` 违反全局约束、且搬走的旧路径列进 pathspec 会让整条命令中止——只 `git add` 现存路径。
8. 任务 9：简报的 `afterAll` 片段在 Windows 上静默空转（SQLite 句柄未关 → `fs.rm` EBUSY 被吞）——先关句柄再删；只归一 `repoRel` / `desktopRel` 会连带打红四条——抽 `slashPath` 三处共用。
9. 任务 10：测试文件在 `tests/uitest/db-sql-consistency.test.ts`（计划写成 `tests/infrastructure/`）；桌面端并不「恒传」`allowPrivateNetwork: true`（装配层不注入、沿用 core 缺省）；「见 §15 第 3 条」应为第 3、4 条；三处锚点已是现状、未改。任务评审与终审又订正了更新日志与术语表里的十几处陈述（术语表「恢复通道第二个参数」是版本行主键不是历史版本号；更新日志里内置技能、原型名、复制范围、日期例子四条）。
10. 人眼清单第 4 条的措辞订正（共用徽标的成功色仍是存量 emerald、外观不变），并补了第 8、9 条。
