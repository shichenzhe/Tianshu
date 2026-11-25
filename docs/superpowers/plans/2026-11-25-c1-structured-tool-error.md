# C1 结构化工具错误协议 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 工具错误从 `"错误: "` 字符串前缀约定改为结构化 `ToolResult`，错误态判定脱离字符串匹配；desktop/server 双端同步，模型可见文案零变化。

**Architecture:** `ToolResult = string | ToolErrorResult` 联合类型下沉 `@tianshu/core`（双端共享）；成功路径直返 string（所有既有 execute 成功返回零改动），失败路径返回 `{ error: true, code?, message }`；`tool-gate` 收口单点把结构化错误转为 chunk 终态（error）+ `finalStates` 登记 + 模型回喂文案（`错误: {message}`，保持现状）；core `run-chat-stream` 的 `startsWith` fallback 删除，错误态唯一来源是 `finalStates`。

**Tech Stack:** TypeScript、zod、Vitest（desktop/packages）、Jest（server）、npm workspaces（core 改后需重建 dist）

**Spec:** `docs/superpowers/plans/2026-11-25-arch-iteration-roadmap.md` C1 条目

## Global Constraints

- 模型可见错误文案保持 `错误: {message}` 中文形态（生成单点收口，模型侧行为零变化）；仅判定协议变化
- desktop 与 server 工具域是 mirror 双份，两侧签名/行为必须一致；`check:drift` 基线不动（本批不改 drift 面文件清单）
- `packages/tianshu-core` 改动后必须 `npm --prefix packages/tianshu-core run build` 重建 dist，否则 server jest 解析失败
- 验收：全仓（electron + src-react + server src，不含测试）grep `startsWith("错误` 为零；工具域源码 grep `错误:` 仅剩 toolResultText 单点——两处已裁定保留除外：plan-tools 批结果首行判定（desktop :392 / server :407，T2 扩展②按字节等价旧语义保留的 `startsWith("错误:")` 谓词）
- 测试：desktop vitest 改动相关文件单跑（Windows 基线失败集外全绿）；server jest 隔离跑改动 spec
- Prettier：双引号、分号、tabWidth 2、printWidth 80；文件名 kebab-case
- commit 中文前缀（feat/fix/refactor/test），结尾 `Co-Authored-By: Claude Code <noreply@anthropic.com>`

## Review Focus

1. **成功输出恰以"错误:"开头的误伤**（旧协议假阳性）：新协议下 execute 返回 `"错误: 这是文件内容"` 字符串必须判 done——Task 3 测试钉住
2. **`fail()` 返回类型变化的拼接处**：fail 从 `string` 改 `ToolErrorResult` 后，任何 `${fail(x)}` 模板拼接或字符串连接都会编译破/行为变——Task 2 步骤 grep 清点
3. **中止/拒绝路径终态不回归**：aborted→error（TOOL_ABORTED_OUTPUT）、denied→denied 的既有行为在 outcome 重构后逐字保持——Task 3 测试覆盖
4. **MCP 字符串入参 JSON.parse 失败**：DynamicTool 包装层 catch 直返文案串，也要走 toolError——Task 3 步骤含
5. **runToolCall 第三调用方**：除 adapter 外若有 automation/graph 侧直调（grep `runToolCall(`），outcome 返回类型变化需同步——Task 3 步骤 grep 清点
6. **bridge 工具（server 远控桥）错误路径**：bridge-executor 的错误文案直串点在 Task 5 清单内

---

### Task 1: core `tool-result` 协议类型

**Files:**
- Create: `packages/tianshu-core/src/tool-result.ts`
- Create: `packages/tianshu-core/src/tool-result.test.ts`
- Modify: `packages/tianshu-core/src/index.ts`（导出）

**Interfaces:**
- Produces（后续所有 task 消费，签名逐字）:
  - `interface ToolErrorResult { error: true; code?: string; message: string }`
  - `type ToolResult = string | ToolErrorResult`
  - `function toolError(message: string, code?: string): ToolErrorResult`
  - `function isToolError(result: ToolResult): result is ToolErrorResult`
  - `function toolResultText(result: ToolResult): string`（错误臂返回 `错误: {message}`，成功臂原样返回）

- [ ] **Step 1: 写失败测试**

`tool-result.test.ts` 断言：`toolError("x", "CODE")` 形状 `{ error: true, message: "x", code: "CODE" }`；`toolError("x")` 无 code 键；`isToolError("字符串") === false`、`isToolError(toolError("x")) === true`；`toolResultText(toolError("路径越界")) === "错误: 路径越界"`；`toolResultText("正常输出") === "正常输出"`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run packages/tianshu-core/src/tool-result.test.ts --config vitest.packages.config.ts`（在仓库根）
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 tool-result.ts**

纯类型 + 三个函数，头注释说明协议动机（C1 批）与"成功直返 string 兼容存量"决策。`toolResultText` 的错误文案格式逐字对齐现状 `` `错误: ${message}` ``。

- [ ] **Step 4: 跑测试确认通过**

Run: 同 Step 2。Expected: PASS

- [ ] **Step 5: index.ts 导出 + 重建 dist**

`packages/tianshu-core/src/index.ts` 增加 re-export；Run: `npm --prefix packages/tianshu-core run build`。Expected: 构建成功。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/tool-result.ts packages/tianshu-core/src/tool-result.test.ts packages/tianshu-core/src/index.ts
git commit -m "feat: 工具结果结构化协议 ToolResult 下沉 core（C1 批 Task 1）"
```

（dist 为根 .gitignore 忽略项、仓库不跟踪——仅本地重建即可，不入 add 列表）

---

### Task 2: desktop 工具域 execute 返回 ToolResult

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/file-tools.ts:68-104`（ToolDefinition.execute 签名、fail、toToolResult）
- Modify: 直返 `错误:` 文案串的工具文件（grep 清单，已知至少）: `dispatch-member-tool.ts`（:171,:195 两处直串）、`mcp-manager.ts`（callTool catch 路径）、`command-tool.ts`/`plan-tools.ts`/`create-skill.ts`/`create-expert.ts`/`read-skill.ts`/`recommend-expert-tool.ts`/`confirm-form-tool.ts`/`automation-tool.ts` 中的直串点
- Test: `apps/tianshu-desktop/tests/ai/file-tools.test.ts` 等工具级测试（15 个含 `错误:` 的测试文件按需改口径）

**Interfaces:**
- Consumes: Task 1 的 `ToolResult`/`toolError`/`isToolError`（`@tianshu/core` 导入——desktop 经 vite/主进程 alias 直引 `packages/*/src` 源码）
- Produces: `ToolDefinition.execute(ctx, args): Promise<ToolResult>`（file-tools.ts:80 签名更新）；`fail(message, code?): ToolErrorResult`（返回类型变化，调用点零改动）

- [ ] **Step 1: grep 清点拼接风险与直串点**

Run: `grep -rn 'fail(' apps/tianshu-desktop/electron --include="*.ts" | grep -v "test"` 与 `grep -rn '\${fail' apps/tianshu-desktop/electron` 与 `grep -rn '错误:' apps/tianshu-desktop/electron/domains/ai --include="*.ts" | grep -v test | grep -v '^\s*//' | grep -v ' \* '`
产出两张清单贴进实现：A. fail() 拼接处（若有，改为结构化传递）；B. 直返 `错误:` 串的行（全部改 `toolError(...)`，注释行除外）。本步不改代码。

- [ ] **Step 2: 写失败测试（工具级新口径）**

`tests/ai/file-tools.test.ts` 增断言：execute 失败路径返回值经 `isToolError` 为 true 且 `.message` 含既有中文文案（如"路径超出工作空间范围"）、成功路径仍为纯 string。`dispatch-member-tool.test.ts` 同口径改两处断言。既有断言 `expect(x).toBe("错误: ...")` 的工具级测试改为 `isToolError(x)` + message 断言。

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/ai/file-tools.test.ts tests/ai/dispatch-member-tool.test.ts`（在 `apps/tianshu-desktop` 内）
Expected: FAIL（返回值还是 string）

- [ ] **Step 4: 实现协议切换**

file-tools.ts: `execute(...): Promise<ToolResult>`；`import { toolError } from "@tianshu/core"`；`fail(message, code?)` 改为 `return toolError(message, code)`（函数名/参数面不变，头注释更新"返回结构化错误"）；`toToolResult(e)` 改返回 `ToolErrorResult`（PATH_OUTSIDE_WORKSPACE 作 code 传入）。清单 B 的直串点逐一 `toolError(...)` 化。mcp-manager callTool catch 路径同步。

- [ ] **Step 5: typecheck 驱动清零**

Run: `npm run typecheck`（根，或 `apps/tianshu-desktop` 内）。所有因 union 类型窄化报错的消费点逐一修复（错误消费统一推给 gate——工具内不自行转文案）。

- [ ] **Step 6: 跑工具级测试确认通过**

Run: `npx vitest run tests/ai/`（desktop 内，改动相关文件单跑；逐文件跑 15 个涉及 `错误:` 的测试并按口径修正断言）
Expected: 改动相关全绿

- [ ] **Step 7: Commit**

```bash
git add apps/tianshu-desktop/electron apps/tianshu-desktop/tests
git commit -m "refactor: 工具域 execute 返回结构化 ToolResult——错误判定脱离字符串前缀（C1 批 Task 2）"
```

---

### Task 3: desktop gate/adapter 接线（终态与文案单点）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/tool-gate.ts:218-266,680-740`（executeToolSafe、runToolCall）
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/langchain-tool-adapter.ts:40-95`
- Test: `apps/tianshu-desktop/tests/ai/tool-gate*.test.ts`、`tests/ai/langchain-tool-adapter.test.ts`（现有文件名以 grep 为准）、`tests/ai/monitor-emit-chat.test.ts` 口径核对

**Interfaces:**
- Consumes: Task 1 `isToolError`/`toolResultText`；Task 2 的 `execute: Promise<ToolResult>`
- Produces: `runToolCall(...): Promise<ToolRunOutcome>`，`interface ToolRunOutcome { text: string; error: boolean }`（text=模型回喂文案；error=true 含 aborted/denied 由调用方按 finalStates 区分终态）——server mirror 在 Task 5 同构此签名

- [ ] **Step 1: grep runToolCall 全部调用方**

Run: `grep -rn "runToolCall(" apps/tianshu-desktop --include="*.ts" | grep -v test`
清单化：adapter 之外若有直调点（automation/graph），其消费方式在本 Task 一并适配。

- [ ] **Step 2: 写失败测试（gate 级三态 + 误伤钉住）**

gate 测试新增/改口径：(a) execute 返回 `toolError("x")` → chunk `state:"error"`、`output:"错误: x"`、`finalStates.get(id)==="error"`、toolStats state error、回喂 text `"错误: x"`；(b) execute 返回字符串 `"错误: 这是文件内容"`（成功直返）→ `state:"done"`、finalStates 无 error 记录；(c) denied/aborted 路径行为逐字保持现状（denied 态/文案不变）。adapter 测试：`ok` 埋点取自 `!outcome.error`；DynamicTool JSON.parse 失败 catch 返回 toolError。

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/ai/tool-gate`（相关文件，desktop 内）
Expected: FAIL

- [ ] **Step 4: 实现 gate/adapter**

tool-gate：executeToolSafe 返回 `Promise<ToolResult>`（catch 路径 `toolError(...)`）；runToolCall 尾段 `const raw = await raceWithAbort(...)` 后 `isToolError(raw)` 分支——`finalStates.set(id,"error")` + chunk（state error、output `toolResultText(raw)` 截 TOOL_OUTPUT_SLICE）+ toolStats error + `return { text: toolResultText(raw), error: true }`；非错误分支 `return { text: raw, error: false }`；TOOL_ABORTED_OUTPUT/TOOL_DENIED_OUTPUT 两个提前 return 点同步包 outcome（error: true）。两处 `output.startsWith("错误:")` 判定（:730,:736）删除。adapter：dispatch 消费 outcome（return `outcome.text`、`ok: !outcome.error`）；JSON.parse catch 改 `toolError("工具参数不是合法 JSON，请按 Input JSON Schema 输出 JSON 字符串")`。

- [ ] **Step 5: 跑 gate/adapter/monitor 测试确认通过**

Run: `npx vitest run tests/ai/tool-gate` + `tests/ai/langchain-tool-adapter.test.ts` + `tests/ai/monitor-emit-chat.test.ts`（desktop 内逐个）
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/electron apps/tianshu-desktop/tests
git commit -m "refactor: tool-gate 错误终态走 finalStates+ToolRunOutcome，回喂文案单点收口（C1 批 Task 3）"
```

---

### Task 4: core 判定 fallback 移除

**Files:**
- Modify: `packages/tianshu-core/src/run-chat-stream.ts:269-282`（finalizeToolBlock）
- Test: `apps/tianshu-server/test/core/run-chat-stream.spec.ts`（core 行为经 server spec 验证）

**Interfaces:**
- Consumes: Task 3 的约定——gate 错误路径必 set `finalStates`（desktop 已接；server 在 Task 5 接，故本 Task 完成时 server spec 中"经 server gate 的错误态"用例需 Task 5 后才可能全绿，本 Task 只验证 core 单元行为）

- [ ] **Step 1: 写失败测试**

run-chat-stream.spec.ts 增用例：fake tool 执行层（toTools 注入）直接 `finalStates.set(id,"error")` 且 tool-result output 为任意文本（不含前缀）→ 落块 `state:"error"`；无 finalStates 记录 + output 以 `"错误:"` 开头（成功直返场景）→ `state:"done"`（旧协议假阳性钉死）。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-server && npx jest test/core/run-chat-stream.spec.ts`
Expected: FAIL（fallback 还在前缀判定）

- [ ] **Step 3: 实现**

finalizeToolBlock 的 `finalStates.get(...) ?? (output.startsWith("错误:") ? "error" : "done")` 改为 `finalStates.get(...) ?? "done"`；函数头注释同步（错误态唯一来源 finalStates，C1 批裁定）。

- [ ] **Step 4: 重建 dist + 跑 spec 确认通过**

Run: `npm --prefix packages/tianshu-core run build && cd apps/tianshu-server && npx jest test/core/run-chat-stream.spec.ts`
Expected: PASS（若 spec 中有用例依赖 server gate 的错误接线，标记并确认 Task 5 收口——core 单元面先绿）

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/run-chat-stream.ts apps/tianshu-server/test/core/run-chat-stream.spec.ts
git commit -m "refactor: runChatStream 工具错误态唯一来源 finalStates，删除字符串前缀 fallback（C1 批 Task 4）"
```

---

### Task 5: server 工具域同构

**Files:**
- Modify: `apps/tianshu-server/src/core/tools/tool-definition.ts:47-55`（execute 签名）
- Modify: `apps/tianshu-server/src/core/tools/tool-gate.ts`（executeToolSafe/runToolCall，mirror desktop Task 3 改法）
- Modify: `apps/tianshu-server/src/core/tools/langchain-tool-adapter.ts`（outcome 消费 + parse 失败 toolError）
- Modify: server 工具直串点（grep 清单：file-tools/command-tool/plan-tools/read-skill/web-tools/history-search-tool/display-tools/workflow-tools/create-skill/skill-installer/bridge/）
- Test: `apps/tianshu-server/test/core/{tool-bridge-gate,library-tools,read-skill}.spec.ts` 及涉及 `错误:` 的 4 个 spec

**Interfaces:**
- Consumes: Task 1 core dist 导出（server 经 workspace 链接消费 dist）；desktop Task 3 的改法作为 mirror 蓝本
- Produces: 与 desktop 逐字一致的 `ToolDefinition.execute: Promise<ToolResult>`、`runToolCall: Promise<ToolRunOutcome>`

- [ ] **Step 1: grep server 直串点清单**

Run: `grep -rn '错误:' apps/tianshu-server/src --include="*.ts" | grep -v test | grep -v '^\s*//' | grep -v ' \* '`
注意 server 代码风格：单引号、trailingComma all——与 desktop 不同，保持本仓风格。

- [ ] **Step 2: 写失败测试**

`test/core/tool-bridge-gate.spec.ts` 增 gate 三态口径（mirror desktop Task 3 Step 2 的 (a)(b)(c)）；工具级 spec（library-tools/read-skill）错误断言改 isToolError + message。

- [ ] **Step 3: 跑测试确认失败**

Run: `cd apps/tianshu-server && npx jest test/core/tool-bridge-gate.spec.ts`
Expected: FAIL

- [ ] **Step 4: 实现 mirror 改造**

按 desktop Task 2/3 蓝本逐面改：tool-definition 签名、各工具 fail/直串点、gate（executeToolSafe→ToolResult、runToolCall→ToolRunOutcome、startsWith 判定删）、adapter。bridge 工具错误路径（bridge-registry/bridge-executor 相关）同步 toolError。

- [ ] **Step 5: 跑 server 相关 spec 全绿**

Run: `cd apps/tianshu-server && npx jest test/core/tool-bridge-gate.spec.ts test/core/library-tools.spec.ts test/core/read-skill.spec.ts test/core/run-chat-stream.spec.ts`
Expected: PASS（Task 4 遗留的 gate 接线用例此时收口）

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-server/src apps/tianshu-server/test
git commit -m "refactor: server 工具域 mirror 结构化 ToolResult/ToolRunOutcome（C1 批 Task 5）"
```

---

### Task 6: 全量回归与收尾

**Files:**
- Modify: `docs/superpowers/plans/2026-11-25-arch-iteration-roadmap.md`（C1 状态 ☐ → ✅）

- [ ] **Step 1: 全仓判定清零 grep**

Run: `grep -rn 'startsWith("错误' apps/tianshu-desktop/electron apps/tianshu-desktop/src-react apps/tianshu-server/src packages/tianshu-core/src --include="*.ts" --include="*.tsx"`
Expected: 零命中。再跑 `grep -rn '错误:' apps/tianshu-desktop/electron/domains/ai apps/tianshu-server/src/core --include="*.ts" | grep -v test | grep -vE '(^\s*//| \* )'`——仅 `toolResultText` 单点（core）与其调用处允许。

- [ ] **Step 2: 双端验证**

Run: 根目录 `npm run typecheck && npm run lint`；desktop `npx vitest run tests/ai/`；server `cd apps/tianshu-server && npx jest test/core/`（改动面相关；Windows/基线已知失败集外全绿）
Expected: 全绿（基线失败集按 memory 记录豁免核对）

- [ ] **Step 3: roadmap 勾选 + Commit**

roadmap C1 行 ☐→✅（批 0 完成，批 1 可开）。
```bash
git add docs/superpowers/plans/2026-11-25-arch-iteration-roadmap.md docs/superpowers/plans/2026-11-25-c1-structured-tool-error.md
git commit -m "docs: C1 结构化工具错误协议收尾——roadmap 批 0 勾选"
```
