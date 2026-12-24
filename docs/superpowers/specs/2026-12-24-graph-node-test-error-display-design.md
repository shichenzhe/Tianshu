# 工作流「测试节点」异常结果显示不全 — 设计

- 日期：2026-12-24
- 状态：用户已批准（2026-12-24）。实现计划：`docs/superpowers/plans/2026-12-24-graph-node-test-error-display.md`
- 规模：小改动（半天量级，不动表）
- 来源：工作流优化要点 3「测试节点运行异常时的执行结果显示不全」

## 1. 意图

在编辑器里对单个节点点「测试节点」，节点跑失败时，用户要能在这一个弹窗里看到完整的失败信息，不用再去别处找。现在只能看到错误码和一句话，真正的报错内容（代码节点的 stderr、模型报错堆栈、HTTP 的响应体）看不到。

## 2. 现状与根因

测试节点走 `orchestration:testNode` 通道（`graph.repo.ts:411`）→ 执行核的 `testSingleNode`（`packages/tianshu-core/src/graph-executor/executor.ts:932`）→ 弹窗 `NodeTestDialog`（`views/GraphEditorView.tsx:1689`）。信息在三处丢失：

1. **详情在返回时被丢掉。** 执行核把异常归一成 `GraphNodeFailure`（带 `detail`），但 `testSingleNode` 只返回 `code` 和 `message`（`executor.ts:987-990`）。
2. **长 stderr 只留开头。** 代码节点失败时 detail = `clipDetail(stderr)`（`node-handlers/code.ts:148`），`clipDetail` 超过 4096 字符只留开头（`node-support.ts:189`）。stderr 收集上限是 64KB（`code.ts:45`），报错回溯在末尾，日志一多正好被截掉。
3. **界面只有一行。** 错误渲染成一个不换行的 `<p>`（`GraphEditorView.tsx:1828`），长路径、长 JSON 会横向溢出被裁掉。

另有一个同类问题：LLM 节点配了「出错时用默认值」时，降级路径是正常返回（`node-handlers/llm.ts:77-86`），弹窗把默认值当正常「输出」显示，看不出节点其实失败了。

顺带一处：整图运行记录里，失败原因只挂在「失败」徽标的悬停提示上（`components/GraphRunHistoryDialog.tsx:178-180`）。

## 3. 目标与非目标

目标：

- 测试节点失败时，弹窗里能看到错误码、一句话、完整详情；可换行、可滚动、可复制。
- 代码节点在测试弹窗里拿到收集到的全部 stderr。
- 用了默认值时，明确标注「节点失败，以下是默认值」并给出原因。
- 运行记录里失败原因直接显示在行内。

非目标：

- 单节点测试仍不落运行记录（维持即席）。
- 成功时的附加结果（生成图片、检索候选预览、通知未送达标注）不在本次范围。
- 代码节点失败时不回显 stdout（现状只回 stderr）。
- 不改运行记录里 `message` 的 200 字截断（`node-support.ts:773`）。

## 4. 考虑过的做法

- **A（采用）：执行核回传 `detail` 与降级标记，弹窗负责展示。** 信息在哪丢的就在哪补；运行记录、测试弹窗两个出口共用同一份详情。
- **B：弹窗里另起一次运行并读运行记录。** 要为即席测试落 run 行，违背「单节点测试不落 run」的既有裁定（spec 2026-10-28），且多一次读写。不采用。
- **C：只把那一行 `<p>` 改成可换行。** 解决不了详情被丢、stderr 被截这两个主因。不采用。

stderr 截断有两种补法：只给测试弹窗放宽上限，或者把 `clipDetail` 改成留首尾。采用后者并两者都做，理由见 §6 裁定 1。

## 5. 怎么做

### 5.1 执行核（`packages/tianshu-core/src/graph-executor`）

`executor.ts` — `testSingleNode` 返回类型加宽：

```ts
export type TestSingleNodeResult =
  | { ok: true; output: string; fallback?: { code: string; message: string } }
  | { ok: false; code: string; message: string; detail?: string };
```

- 失败分支：`detail` 存在才带（`failure.detail`）。
- 成功分支：handler 返回后看 `ctx.trace` 最后一条有没有 `fallback`，有就带上。LLM 节点降级时 handler 正常返回并往 trace 推带 `fallback` 的条目（`llm.ts:83-85`），handler 不用改。
- approve 节点的前置拒绝（`executor.ts:944-951`）不变，不带 detail。

与《并行汇合等齐与节点出错隔离》（`2026-12-24-graph-parallel-join-error-isolation-design.md`）的衔接：那份设计会把 llm handler 里的内联降级分支并进一个包装层与单节点测试共用的转换函数，届时 `testSingleNode` 的 catch 不再靠读 `ctx.trace`，而是直接得到 `{ ok: true, output, fallback }`。对外的结果不变，本设计的用例 2 照旧成立。那份排在本设计之后做。

`node-support.ts` — `clipDetail(text, limit = ERROR_DETAIL_LIMIT)` 超限时改为留首尾各一半，中间放标注 `…（已省略 N 字符）…`。三处调用（`code.ts:148`、`http.ts:218`、`errorDetailOf`）不变；标注文案全库只有产出方、没有解析方。

`node-handlers/code.ts:148` — 即席执行（`ctx.runId === null`，全库以此判定单节点测试，见 `node-support.ts:686`）时 stderr 上限取 `CODE_OUTPUT_LIMIT`（64KB，即收集上限）；图运行里仍是 4096。

### 5.2 主进程与接口

- `graph.repo.ts` 的 handler 原样透传返回值，不用改。
- 渲染层 `orchestration.api.ts:393-403` 的手写返回类型同步加宽（这个类型是手写镜像，与执行核没有编译期绑定，两处一起改）。

### 5.3 渲染层

**抽出组件。** `NodeTestDialog` 从 `GraphEditorView.tsx` 原样移到 `components/NodeTestDialog.tsx`（纯移动，行为不变），`GraphEditorView` 改为引用。先移动、既有测试全绿，再做行为改动。

**结果区。**

- 失败：第一行错误码（等宽、红色），第二行一句话（`break-all` 可换行）。有 `detail` 时在下面出「错误详情」块——可换行、可滚动（`max-h-64 overflow-auto whitespace-pre-wrap break-all`）、右上角「复制」按钮复制详情全文。
- 成功且带 `fallback`：输出块上方出一条灰底提示「节点失败，以下是默认值」加 `code: message`，样式照轨迹视图的降级块（`GraphRunTraceView.tsx:434-442`）。
- 调用抛错（弹窗 `catch` 分支拼的 `code: "UNKNOWN"`）走同一套失败渲染。

**运行记录。** `GraphRunHistoryDialog.tsx` 失败行的状态格里，徽标下方加一行可换行的小字显示原因；悬停提示保留。

### 5.4 文案（i18n）

- 新增 `orchestration.editor.testNodeFallback`：中「节点失败，以下是默认值」，英「Node failed. The output below is the default value」（`zh-CN` 与 `en-US` 的 `chat.json` 同时加）。
- 复用现成的：`chat:orchestration.trace.errorDetail`（错误详情）、`common:copy` / `common:copied` / `common:copyFailed`。

### 5.5 服务端

`apps/tianshu-server/src/core/graph/graph-executor.ts:427` 只是再导出，服务端没有调用 `testSingleNode` 的端点；类型加宽向后兼容。执行核改完后在 server 侧跑 `npm run sync:core` 刷新 dist。

## 6. 我的裁定

1. **`clipDetail` 改成留首尾。** 只放宽测试弹窗的话，运行记录里长 stderr 还是看不到末尾的报错。改法是一个纯函数加它的单测；副作用是落库的详情在超过 4096 字符时从「开头 + 标注」变成「开头 + 标注 + 结尾」。
2. **把弹窗抽成独立文件。** `GraphEditorView.tsx` 已近 2000 行，弹窗现在没有任何测试；抽出来才能单独测。
3. **降级提示用新文案。** 不复用轨迹视图的「已降级继续（原失败原因）」——在测试弹窗里用户关心的是「这次到底成没成」，要说清楚是失败了、用的是默认值。

## 7. 验证（先写失败的测试）

执行核（`packages/tianshu-core/src/graph-executor`，新建 `test-single-node.test.ts`；代码节点用例依赖本机有 node 解释器，夹具以桌面既有用例 `tests/ai/graph-nodes-extra.test.ts:1074` 为准）：

1. 代码节点非零退出、stderr 超过 4096 字符 → `ok: false`，`detail` 含 stderr 末尾那一行。
2. LLM 节点 `onError: "defaultValue"` 且模型端口抛错 → `ok: true`，`fallback` 带 `code` 与 `message`。
3. 正常成功 → 结果里没有 `fallback`。
4. `clipDetail` 超限 → 首尾各半、中间有标注。

桌面：

- `tests/ai/graph-nodes-extra.test.ts` 既有两条 `testSingleNode` 用例保持通过。
- 新建 `tests/ai/node-test-dialog.test.tsx`：失败带详情时三段都在；点复制时 `navigator.clipboard.writeText` 收到详情全文；带 `fallback` 时出提示、不带时不出；失败不带详情时不出详情块。
- `GraphRunHistoryDialog` 的既有测试里加一条：失败行的原因在行内可见。

收尾：相关测试单跑、`npm run typecheck`、`npm run lint`、`npm run test:packages`、`npm run check:drift`；更新日志 `## Unreleased` 加一条用户面条目。

## 8. 影响面

- 执行核由桌面与无头端共用；服务端靠 `sync:core` 刷新。
- 远程主机下单节点测试本来就门控不可用，不变。
- 落库的 trace `error.detail` 仅在超过 4096 字符时格式变化，无解析方。
