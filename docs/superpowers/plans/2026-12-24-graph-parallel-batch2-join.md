# 并行汇合第二批「汇合等齐」Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让勾了「等所有上游分支完成」的节点只执行一次、拿到所有真正会到达的上游输出（设计 §5），顺带修掉环里靠「不命中」收不了口的存量限制（P2-19）。

**Architecture:** 纯判定函数放在新模块 `graph-join.ts`，只读图与状态；编译层（`graph-compiler.ts`）据此在条件边上登记唤醒键，并把等齐节点的出边改成条件边（跳过时不触发下游），执行核的包装层（`executor.ts`）据此设闸门，收尾据此判饿死。状态新增两个通道 `joinWait` / `joinHandled`（带缺省值，旧检查点可续跑）。`waitForAll` 是节点公共字段上的可选项，缺省关闭；环上的等齐节点在保存期由 `validateGraph` 拦下。

**Tech Stack:** TypeScript、zod、LangGraph 1.6.0（`StateGraph` / `Annotation` / 条件边 `pathMap`）、Vitest；桌面端 i18n（`react-i18next`）。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`（§5 汇合等齐、§9 裁定 3 / 6、§11 用例 5–17；出错策略与失败收尾是第一批，已落地）

## Global Constraints

- LangGraph 版本不动（1.6.0）。`GRAPH_RECURSION_LIMIT = 25` 不变——跳过、空转与唤醒都不多出步数。
- `waitForAll` 用 `z.boolean().optional()`（缺省关闭，按节点打开）：没勾的节点解析后**不带这个键**，规范形态不变。`onError` / `errorOutput` 等既有字段不动。
- `route` 通道的定义留在 `GraphState` 里不再写（升级前挂起的检查点续跑要用）。
- 没勾 `waitForAll` 的节点闸门不介入：包装层对它的处理与改动前一致，汇合节点的触发次数不变。
- 跳过与空转：不执行 handler、不推节点状态、不写 trace、不写节点行。
- 勾了 `waitForAll` 的节点，出边一律走条件边：跳过 / 空转不触发下游，真执行了才放行——执行过、且最近一次触发没有被闸门跳过（`ranOnLastTrigger`；执行期订正，见「与设计的出入」第 1 条）（LangGraph 的节点只要执行过就激活出边，与写了什么无关——计划期实验 `join-spike7.cjs` 实测）。
- 唤醒键形如 `__wake__:<汇合节点 id>`；**没有可唤醒的汇合节点时，路由函数照旧只返回单个值**。
- 等待计数 `joinWait` / `joinHandled`：`Record<汇合节点 id, 次数>`，按键取最大值，带缺省值 `{}`。
- 挂起路径（等审批）不做饿死检查：那时汇合点在等是正常的。
- 环上的汇合点不支持等齐：`validateGraph` 报 `{ code: "waitForAllOnCycle", params: { nodeId } }`。
- 环里「条件节点没命中又没配兜底 → 落到结束」（P2-19）是本批唯一一处设计三处之外的行为变化；实现只动 `withNodeRoute`（没写路由时清掉自己的键），只对**有条件出边的节点**生效。
- 共享包运行时闭包内禁用 `enum` 与构造参数属性；`packages/tianshu-core/tsconfig.json` 的 lib 是 `ES2020`——没有 `Array.prototype.at`、`Object.hasOwn`。
- **每个动了共享包的任务都跑 `npm --prefix packages/tianshu-core run build`**——它自己的 `tsc` 是另一道门。之后跑根 `npm run typecheck` 与 `npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`。
- 提交前对动过的 `.ts` 文件跑 `npx prettier --write <文件…>` 与 `npx eslint <文件…>`。
- 函数不超过 20 个**物理行**（签名行到右花括号）；不写 `console`；颜色只用主题类名。
- 测试不起真模型：llm 走 `createChatModel` 端口。http 节点把全局 `fetch` 打桩，URL 用公网字面 IP，`afterEach` 里 `vi.unstubAllGlobals()`（文件里已有）。
- 用户可见文本一律走 `t()`：新增文案键 `chat:orchestration.validation.waitForAllOnCycle`，`zh-CN` 与 `en-US` 的 `chat.json` 同时加。
- 更新日志的条目加在 `docs/update-log.md` 的 `## Unreleased` **最上面**，正文用英文。
- 命令在仓库根 `D:/workspace/Tianshu` 执行（Git Bash 里 `/d/workspace/Tianshu`），`cd` 用绝对路径。共享包单测的跑法：`npx vitest run --config vitest.packages.config.ts <路径>`。

## Review Focus

1. 汇合节点的模板引用了被条件分支跳过的那一支的输出 → 汇合节点执行时报「模板变量未定义」并指名是它，不是静默空值（任务 6）。
2. 环上的等齐节点绕过了保存期校验（老数据、导入的图）→ 运行入口同样拦下：报 `waitForAllOnCycle`、一个节点都不执行，不会带着环上的等齐节点硬跑（任务 4）。
3. 只有一条入边的节点勾了等齐（JSON 模式手填）→ 照常执行一次，不报错（任务 4）。
4. 等齐汇合节点的一支上游失败（终止流程）→ 运行失败，汇合节点不执行、不推状态、不判饿死（任务 7）。
5. 升级前挂起的检查点缺 `joinWait` / `joinHandled` 通道 → 续跑不报错（任务 7）。

---

### Task 1: 路由——没写路由时清掉自己的键（P2-19）

环里的条件节点前一轮命中、后一轮不命中又没配兜底时不写路由，上一轮的路由值留在 `nodeRoutes` 里，把自己一次次送回回边直到 `graph_recursion_limit`。修法：有条件出边的节点没写路由时，把自己的键写成 `undefined`。

**Files:**
- Modify: `packages/tianshu-core/src/graph-compiler.ts`（`GraphRunState.nodeRoutes` 的值类型、`withNodeRoute`、`buildNodeActions`、`assembleGraph` 里的调用顺序、头注释）
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`、`packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts`
- Docs: `docs/architecture/complexity-budget.md`、`docs/update-log.md`、`docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`

**Interfaces:**
- Produces: `withNodeRoute(nodeId: string, update: Partial<GraphRunState>, branched?: boolean): Partial<GraphRunState>`；`GraphRunState.nodeRoutes?: Record<string, string | undefined>`。

- [ ] **步骤 1：写失败的测试**

`executor-parallel.test.ts` 的「失败转降级」describe 里，现有用例「环图：同一个节点第一轮降级、第二轮正常 → …」把 fetch 的打桩内联在用例里。先把它抽成文件级辅助函数（放在 `failingFetch` 之后），那个用例改用它：

```ts
/** 第一次请求失败、之后成功的 fetch：环图第一轮降级、第二轮正常 */
const flakyFetch = () =>
  vi
    .fn()
    .mockRejectedValueOnce(new Error("ECONNREFUSED"))
    .mockResolvedValue({
      ok: true,
      text: async () => "ok",
    } as Response);
```

然后在它后面加一条用例：

```ts
  it("环里靠「不命中」收口：条件节点第二轮没命中又没配兜底 → 落到结束，不再沿上一轮的路由转到递归上限", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const { ports, finishedRuns, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        30,
        [
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          condition("check", "work", "兜底"),
        ],
        [
          edge("start", "work"),
          edge("work", "check"),
          branchEdge("check", "yes", "work"),
        ],
      ),
    });
    expect(status).toBe("success");
    expect(traceOf(finishedRuns).map((e) => [e.id, e.status])).toEqual([
      ["work", "success"],
      ["check", "success"],
      ["work", "success"],
      ["check", "success"],
    ]);
    expect(
      rows()
        .filter((row) => row.nodeId === "work")
        .map((row) => row.round),
    ).toEqual([1, 2]);
  });
```

- [ ] **步骤 2：跑它，确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 新用例失败在 `expect(status).toBe("success")`——实际是 `"failed"`（`finishedRuns[0].error` 是 `graph_recursion_limit`：第二轮的 `check` 没命中却读到第一轮留下的 `"yes"`）。其余用例不受这条用例影响。

- [ ] **步骤 3：实现**

`graph-compiler.ts`：

1. `GraphRunState` 里 `nodeRoutes?: Record<string, string>` 改成 `Record<string, string | undefined>`（清键要能写 `undefined`），注释补一句。
2. `withNodeRoute` 改成：

```ts
/** handler 返回的 route（单个分支值）→ 按节点记的路由表更新。没写 route
 *  时：有条件出边的节点（branched）把自己的键写成 undefined——条件节点没
 *  命中又没配兜底、分支类节点降级都会执行了却没写路由，上一轮的路由值
 *  留着的话，环里不命中的那一轮会走回边直到递归上限（P2-19）；其余节点
 *  原样返回。`route` 通道已停写，它的键一律去掉 */
export function withNodeRoute(
  nodeId: string,
  update: Partial<GraphRunState>,
  branched = false,
): Partial<GraphRunState> {
  const { route, ...rest } = update;
  if (route !== undefined) return { ...rest, nodeRoutes: { [nodeId]: route } };
  return branched ? { ...rest, nodeRoutes: { [nodeId]: undefined } } : rest;
}
```

3. `buildNodeActions(json, handlers, branched: Set<string>)` 多收一个参数，里面改成 `withNodeRoute(node.id, await handler(state), branched.has(node.id))`。
4. `assembleGraph` 里把 `const { direct, conditional } = buildEdgePlan(json);` 挪到 `new StateGraph(...)` 之前，`buildNodeActions` 的实参写成 `new Set(conditional.map((c) => c.from))`。
5. 头注释第 11 行「未写入的 LastValue 通道读取得 undefined（不抛错），route 缺省或未映射均走 __fallback__」已过时，改成：「`nodeRoutes` 里没有或未映射（含运行期脏值）回落 __fallback__→END；`route` 通道停写、只留给升级前的检查点」。

- [ ] **步骤 4：跑它，确认绿；订正相邻的注释**

Run: 同步骤 2
Expected: 全部通过（原 20 条 + 新 1 条 = 21）。

现有环图用例（带 `fallback: "done"` 的那条）上方的注释「环的收口走条件节点的 fallback，不靠「不命中」：…（存量限制，引擎未改）——所以这里每轮都写路由」改成：「这里钉的是 fallback 收口：每轮都写路由，不靠「不命中」落到结束（那条路由由上面一条用例钉）」。

- [ ] **步骤 5：旧检查点用例补一个陈旧的 `route` 值**

`executor-interrupt.test.ts` 的用例「用例 4：升级前挂起的检查点缺 nodeRoutes → 续跑仍按决议路由；路由值记在 nodeRoutes、不再写 route 通道」：把

```ts
    // 模拟升级前落盘的检查点：那时还没有 nodeRoutes 通道
    const tuple = await first.saver.getTuple(config);
    delete (tuple!.checkpoint.channel_values as Record<string, unknown>)
      .nodeRoutes;
```

改成

```ts
    // 模拟升级前落盘的检查点：那时还没有 nodeRoutes 通道，路由值写在
    // 旧通道里——留一个与决议相反的陈旧值，续跑不得读它
    const tuple = await first.saver.getTuple(config);
    const values = tuple!.checkpoint.channel_values as Record<string, unknown>;
    delete values.nodeRoutes;
    values.route = "false";
```

并把末尾的 `expect(after.route).toBeUndefined();` 改成 `expect(after.route).toBe("false");`（旧通道停写，陈旧值原样留着）。用例名末尾加「；旧通道里陈旧的路由值不被读」。

- [ ] **步骤 6：两个文件一起跑**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts`
Expected: 21 + 17 = 38 条全过。

- [ ] **步骤 7：文档**

1. `docs/architecture/complexity-budget.md`：P2 表里 `P2-19` 那一行按表里已清账行的写法改——「欠账」一栏的原文用 `~~…~~` 包住，后面接 ` **已清偿（<当天日期>，并行汇合批 2 任务 1）**：没写路由的节点把自己的键清掉（`graph-compiler.ts` 的 `withNodeRoute`，只对有条件出边的节点生效）加一条环上用例`；「来源」「清偿路径」两栏原文用 `~~…~~` 包住。
2. `docs/update-log.md`：`## Unreleased` 下第一条（"Workflow editor, parallel branches"）末句 `One case is not covered yet: inside a loop, a condition node that matched on an earlier pass and matches nothing on a later one still follows its earlier branch — give such a condition a fallback branch.` 改成 `Inside a loop this holds too: such a node now goes to the end instead of following its earlier branch until the step limit — give the condition a fallback branch if the loop should exit somewhere else.`
3. 设计文档两处限定改口：第 116 行的 `（环上除外：环里的条件节点前一轮命中、后一轮不命中又没配兜底时，仍沿前一轮的分支走，见复杂度台账 P2-19——2026-12-24 终审补）` 改成 `（环上也成立，2026-12-24 批次 2：没写路由的节点清掉自己的键）`；第 231 行的 `；环上的同类情形还收不了口，见 P2-19——2026-12-24 终审补` 改成 `；环上同样成立（2026-12-24 批次 2）`。

- [ ] **步骤 8：验证**

Run: `npm --prefix packages/tianshu-core run build` → 无报错；根 `npm run typecheck` → 退出码 0；`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json` → 退出码 0；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph` → 全过；桌面 `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-compiler.test.ts tests/ai/graph-executor.test.ts` → 全过；`npx prettier --write` 与 `npx eslint`（动过的 `.ts`）无报错；`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines.cjs 845fad3a HEAD` 里 `withNodeRoute` / `buildNodeActions` 不超过 20 行。

- [ ] **步骤 9：提交**

```bash
git add packages/tianshu-core/src/graph-compiler.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts
git commit -m "fix(graph): 没写路由的节点清掉自己的路由值——环里靠「不命中」也收得了口"
git add docs/architecture/complexity-budget.md docs/update-log.md docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md
git commit -m "docs(graph): P2-19 清账——更新日志与设计文档去掉环上的限定"
```

---

### Task 2: `waitForAll` 字段与环上校验

**Files:**
- Modify: `packages/tianshu-core/src/graph-schema.ts`（`nodeBase`、`validateGraph`、新函数 `onCycle`）
- Modify: `packages/tianshu-protocol/src/graph-contract.ts`（已知 codes 的注释）、`apps/tianshu-server/src/core/tools/workflow-tools.ts`（`GRAPH_ISSUE_HINTS`）、`apps/tianshu-desktop/electron/domains/ai/orchestration/create-workflow.ts`（同名映射——与 server 那份是双份文件，两处加同一行）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json`（`orchestration.validation` 下）
- Test: `apps/tianshu-desktop/tests/ai/graph-schema.test.ts`

**Interfaces:**
- Produces: `GraphNode.waitForAll?: boolean`（公共字段）；校验问题 `{ code: "waitForAllOnCycle", params: { nodeId: string } }`。

- [ ] **步骤 1：写失败的测试**

`apps/tianshu-desktop/tests/ai/graph-schema.test.ts` 末尾加：

```ts
describe("waitForAll（等所有上游分支完成）", () => {
  const startNode = {
    id: "start",
    name: "开始",
    kind: "start",
    variables: [],
  };
  const joinNode = (id: string) => llmNode(id, { waitForAll: true });

  it("没勾的节点解析后不带 waitForAll 键；勾了保留 true", () => {
    const plain = graphJsonSchema.parse(
      base([llmNode("a")], [{ from: "a", to: "END" }]),
    );
    expect("waitForAll" in plain.nodes[0]).toBe(false);
    const ticked = graphJsonSchema.parse(
      base([joinNode("j")], [{ from: "j", to: "END" }]),
    );
    expect(ticked.nodes[0].waitForAll).toBe(true);
  });

  it("用例 14：勾了 waitForAll 的节点在环上 → waitForAllOnCycle；不在环上不报", () => {
    const cyclic = validateGraph(
      base(
        [startNode, llmNode("a"), joinNode("j"), llmNode("b")],
        [
          { from: "start", to: "a" },
          { from: "a", to: "j" },
          { from: "j", to: "b" },
          { from: "b", to: "a" },
        ],
      ),
    );
    expect(cyclic).toEqual({
      ok: false,
      issues: [{ code: "waitForAllOnCycle", params: { nodeId: "j" } }],
    });
    const acyclic = validateGraph(
      base(
        [startNode, llmNode("a"), llmNode("b"), joinNode("j")],
        [
          { from: "start", to: "a" },
          { from: "start", to: "b" },
          { from: "a", to: "j" },
          { from: "b", to: "j" },
          { from: "j", to: "END" },
        ],
      ),
    );
    expect(acyclic.ok).toBe(true);
  });
});
```

- [ ] **步骤 2：跑它，确认红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-schema.test.ts`
Expected: 两条新用例都失败——第一条红在 `ticked.nodes[0].waitForAll`（实际 `undefined`：schema 不认识这个键，解析时被丢掉），第二条红在没有 `waitForAllOnCycle` 这条问题。

- [ ] **步骤 3：实现**

`graph-schema.ts`：

1. `nodeBase` 在 `errorOutput` 之后加：

```ts
  /** 等所有上游分支完成（2026-12-24 并行汇合与出错隔离设计，批次 2，
   *  §5）：缺省关闭、按节点打开——所以用 optional 不用 default，没勾的
   *  节点解析后不带这个键，规范形态不变 */
  waitForAll: z.boolean().optional(),
```

2. `validateGraph` 在 `return issues.length ? …` 之前加：

```ts
  // 环上的汇合点不支持等齐（设计 §9 裁定 3）：闸门按「每个节点至多执行
  // 一次」判定到达，环上要按轮次重新定义——这次不做，保存期拦下
  for (const n of nodes) {
    if (n.waitForAll === true && onCycle(edges, n.id)) {
      issues.push({ code: "waitForAllOnCycle", params: { nodeId: n.id } });
    }
  }
```

3. `validateGraph` 上方加纯函数：

```ts
/** 节点是否在环上：沿边（不分条件与否）能走回自己 */
function onCycle(edges: GraphJson["edges"], nodeId: string): boolean {
  const seen = new Set<string>();
  const stack = edges.filter((e) => e.from === nodeId).map((e) => e.to);
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (current === nodeId) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...edges.filter((e) => e.from === current).map((e) => e.to));
  }
  return false;
}
```

4. 提示文案三处：
   - `packages/tianshu-protocol/src/graph-contract.ts` 的「已知 codes」注释末尾加 ` / waitForAllOnCycle`。
   - `apps/tianshu-server/src/core/tools/workflow-tools.ts` 的 `GRAPH_ISSUE_HINTS` 里 `startIncomingEdge` 之后加：`waitForAllOnCycle: '勾了「等所有上游分支完成」的节点不能在环上——环上的节点每轮重新执行，等不齐',`（这个文件用单引号）。
   - `apps/tianshu-desktop/electron/domains/ai/orchestration/create-workflow.ts` 的同名映射同一位置加同一句（这个文件用双引号、行尾逗号）。
5. `chat.json`（两份）的 `orchestration.validation` 下 `startIncomingEdge` 之后加：
   - `zh-CN`：`"waitForAllOnCycle": "节点 {{nodeId}} 勾了「等所有上游分支完成」，但它在一条循环连线上——循环里的节点没法等齐，请去掉勾选或改掉连线",`
   - `en-US`：`"waitForAllOnCycle": "Node {{nodeId}} waits for all incoming branches but sits on a loop. A node on a loop cannot wait for them: untick the option or change the wiring.",`

- [ ] **步骤 4：跑它，确认绿**

Run: 同步骤 2
Expected: 全部通过（两条新用例绿）。

- [ ] **步骤 5：验证**

Run: `npm --prefix packages/tianshu-core run build` → 无报错（protocol 先构建）；根 `npm run typecheck` → 退出码 0；`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json` → 退出码 0；`npm run check:drift` → 0 条告警（两份映射加的是同一行，差异数不变）；桌面 `npx vitest run tests/ai/graph-schema.test.ts tests/ai/graph-node-error-policy.test.ts` → 全过；`npx prettier --write` 与 `npx eslint`（动过的 `.ts`）无报错。

- [ ] **步骤 6：提交**

```bash
git add packages/tianshu-core/src/graph-schema.ts packages/tianshu-protocol/src/graph-contract.ts apps/tianshu-server/src/core/tools/workflow-tools.ts apps/tianshu-desktop/electron/domains/ai/orchestration/create-workflow.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/tests/ai/graph-schema.test.ts
git commit -m "feat(graph): 节点新增 waitForAll（等所有上游分支完成）与环上校验 waitForAllOnCycle"
```

### Task 3: 汇合判定的纯函数（`graph-join.ts`）

设计 §5.3 的两个判定与 §5.5 / §5.6 要用的比较，全部是只读图与状态的纯函数。编译层与执行核共用这一份。

**Files:**
- Create: `packages/tianshu-core/src/graph-join.ts`
- Modify: `packages/tianshu-core/src/graph-compiler.ts`（`GraphRunState` 多两个类型字段 `joinWait` / `joinHandled`——`starvedJoins` 要读）
- Test: `packages/tianshu-core/src/graph-join.test.ts`

**Interfaces:**
- Consumes: `GraphJson`（`./graph-schema`）。
- Produces 里另含：`GraphRunState.joinWait?: Record<string, number>`、`GraphRunState.joinHandled?: Record<string, number>`（类型字段；`graph-join.ts` 自己只 type-only 引 `GraphRunState`）。
- Produces:
  - `waitingJoinIds(json: GraphJson): string[]`
  - `wakeKey(joinId: string): string`
  - `hasRun(state: GraphRunState, id: string): boolean`
  - `reachableFrom(json: GraphJson, from: string): Set<string>`
  - `liveNodes(json: GraphJson, state: GraphRunState, deciding?: string): Set<string>`
  - `joinInbound(json: GraphJson, state: GraphRunState, joinId: string, deciding?: string): { pending: string[]; arrived: number }`
  - `joinVerdict(json: GraphJson, state: GraphRunState, joinId: string): "skip" | "idle" | "run"`
  - `wakesJoin(json: GraphJson, state: GraphRunState, deciderId: string, joinId: string): boolean`
  - `starvedJoins(json: GraphJson, state: GraphRunState): string[]`

- [ ] **步骤 1：写失败的测试**

新建 `packages/tianshu-core/src/graph-join.test.ts`：

```ts
// 汇合等齐的判定（2026-12-24 并行汇合与出错隔离设计，批次 2，§5.3 / §5.5 /
// §5.6）：纯函数，用手搭的图与状态直接测——集成路径在
// graph-executor/executor-parallel.test.ts
import { describe, expect, it } from "vitest";
import type { GraphRunState } from "./graph-compiler";
import {
  hasRun,
  joinInbound,
  joinVerdict,
  liveNodes,
  starvedJoins,
  wakesJoin,
} from "./graph-join";
import { graphJsonSchema, type GraphJson } from "./graph-schema";

const llm = (id: string, extra: object = {}) => ({
  id,
  name: id,
  kind: "llm",
  modelId: 1,
  prompt: "p",
  outputMode: "text",
  ...extra,
});
const start = { id: "start", name: "开始", kind: "start", variables: [] };

/** start → c（条件，b / x 两边）；b、x 各连到等齐的汇合点 j */
const diamond: GraphJson = graphJsonSchema.parse({
  version: 1,
  inputSchema: {},
  nodes: [
    start,
    {
      id: "c",
      name: "c",
      kind: "condition",
      branches: ["b", "x"].map((name) => ({
        name,
        conditions: [
          { source: "{{input.choice}}", operator: "eq", value: name },
        ],
      })),
    },
    llm("b"),
    llm("x"),
    llm("j", { waitForAll: true }),
  ],
  edges: [
    { from: "start", to: "c" },
    { from: "c", to: "b", condition: { type: "branch", value: "b" } },
    { from: "c", to: "x", condition: { type: "branch", value: "x" } },
    { from: "b", to: "j" },
    { from: "x", to: "j" },
    { from: "j", to: "END" },
  ],
});

/** start 与 a2 都连到等齐的汇合点 j（a 支 2 跳） */
const fan: GraphJson = graphJsonSchema.parse({
  version: 1,
  inputSchema: {},
  nodes: [start, llm("a1"), llm("a2"), llm("j", { waitForAll: true })],
  edges: [
    { from: "start", to: "a1" },
    { from: "start", to: "j" },
    { from: "a1", to: "a2" },
    { from: "a2", to: "j" },
    { from: "j", to: "END" },
  ],
});

/** 图的状态：跑过的节点（输出就是节点 id）+ 条件节点 c 的路由（不传 = 没写路由） */
function stateOf(ran: string[], route?: string): GraphRunState {
  return {
    inputs: {},
    nodes: Object.fromEntries(ran.map((id) => [id, { output: id }])),
    ...(route === undefined ? {} : { nodeRoutes: { c: route } }),
  };
}
const sorted = (ids: Set<string>) => [...ids].sort();

describe("liveNodes：还可能运行的节点", () => {
  it("条件节点还没决定 → 两边都算活", () => {
    expect(sorted(liveNodes(diamond, stateOf([])))).toEqual([
      "b",
      "c",
      "j",
      "start",
      "x",
    ]);
  });

  it("条件节点走了 b → x 不算活（j 经 b 仍可达）", () => {
    expect(sorted(liveNodes(diamond, stateOf(["c"], "b")))).toEqual([
      "b",
      "c",
      "j",
      "start",
    ]);
  });

  it("条件节点执行了却没写路由 → 两边都不算活", () => {
    expect(sorted(liveNodes(diamond, stateOf(["c"])))).toEqual([
      "c",
      "start",
    ]);
  });

  it("指定 deciding → 假装它还没执行、也没决定", () => {
    expect(sorted(liveNodes(diamond, stateOf(["c"], "b"), "c"))).toEqual([
      "b",
      "c",
      "j",
      "start",
      "x",
    ]);
  });
});

describe("joinInbound / joinVerdict：入边的三种状态与闸门判定", () => {
  it("两条入边都没跑完、且还可能运行 → 都是必等 → 跳过", () => {
    expect(joinInbound(diamond, stateOf([]), "j")).toEqual({
      pending: ["b", "x"],
      arrived: 0,
    });
    expect(joinVerdict(diamond, stateOf([]), "j")).toBe("skip");
  });

  it("c 走了 b：x 被豁免，b 必等 → 跳过", () => {
    expect(joinInbound(diamond, stateOf(["c"], "b"), "j")).toEqual({
      pending: ["b"],
      arrived: 0,
    });
    expect(joinVerdict(diamond, stateOf(["c"], "b"), "j")).toBe("skip");
  });

  it("b 跑完：到达，没有必等 → 执行", () => {
    expect(joinInbound(diamond, stateOf(["c", "b"], "b"), "j")).toEqual({
      pending: [],
      arrived: 1,
    });
    expect(joinVerdict(diamond, stateOf(["c", "b"], "b"), "j")).toBe("run");
  });

  it("c 执行了却没写路由：两条入边都豁免、没有到达 → 空转", () => {
    expect(joinInbound(diamond, stateOf(["c"]), "j")).toEqual({
      pending: [],
      arrived: 0,
    });
    expect(joinVerdict(diamond, stateOf(["c"]), "j")).toBe("idle");
  });

  it("start 的入边恒算到达、不算必等", () => {
    expect(joinInbound(fan, stateOf([]), "j")).toEqual({
      pending: ["a2"],
      arrived: 1,
    });
  });

  it("deciding 指定时，正在决定的节点自己也算必等（决定前的比较）", () => {
    expect(joinInbound(diamond, stateOf(["c"], "b"), "j", "c")).toEqual({
      pending: ["b", "x"],
      arrived: 0,
    });
  });
});

describe("wakesJoin：这次决定是否判死了汇合节点的必等入边", () => {
  it("c 走 x → 判死了 b 那条 → 唤醒", () => {
    expect(wakesJoin(diamond, stateOf(["c"], "x"), "c", "j")).toBe(true);
  });

  it("c 走 b → 判死了 x 那条 → 唤醒（不要求是最后一条）", () => {
    expect(wakesJoin(diamond, stateOf(["c"], "b"), "c", "j")).toBe(true);
  });

  it("汇合节点执行过 → 不唤醒", () => {
    expect(
      wakesJoin(diamond, stateOf(["c", "b", "j"], "b"), "c", "j"),
    ).toBe(false);
  });

  it("决定动不了汇合节点的必等入边 → 不唤醒", () => {
    expect(wakesJoin(fan, stateOf([]), "a1", "j")).toBe(false);
  });
});

describe("hasRun：节点执行过没有", () => {
  it("状态里有这个节点的记录才算执行过", () => {
    expect(hasRun(stateOf(["c"]), "c")).toBe(true);
    expect(hasRun(stateOf(["c"]), "b")).toBe(false);
  });
});

describe("starvedJoins：跳过过、却没被处理的等齐节点", () => {
  it("在等次数大于已处理 → 列出；相等、或节点没勾等齐 → 不列", () => {
    const state: GraphRunState = {
      ...stateOf([]),
      joinWait: { j: 2, c: 3 },
      joinHandled: { j: 1, c: 3 },
    };
    expect(starvedJoins(diamond, state)).toEqual(["j"]);
    expect(
      starvedJoins(diamond, { ...state, joinHandled: { j: 2, c: 3 } }),
    ).toEqual([]);
  });
});
```

- [ ] **步骤 2：跑它，确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-join.test.ts`
Expected: 整个文件加载失败——找不到模块 `./graph-join`。

- [ ] **步骤 3：实现**

先给 `packages/tianshu-core/src/graph-compiler.ts` 的 `GraphRunState` 加两个字段（`nodeRoutes` 之后；`starvedJoins` 要读它们，不加的话共享包构建会报 TS2339——vitest 不查类型所以步骤 2 看不出来）：

```ts
  /** 汇合等齐（2026-12-24 并行汇合设计，批次 2，§5.2）：等齐节点被提前
   *  触发而跳过的次数 */
  joinWait?: Record<string, number>;
  /** 其中已处理的次数（执行或空转）——收尾比对两者判饿死（§5.6） */
  joinHandled?: Record<string, number>;
```

再新建 `packages/tianshu-core/src/graph-join.ts`：

```ts
/**
 * 汇合等齐的判定（2026-12-24 并行汇合与出错隔离设计，批次 2，§5.3）：
 * 纯函数，只读图与状态——编译层据此登记唤醒（§5.5），执行核的包装层据此
 * 设闸门（§5.4），收尾据此判饿死（§5.6）。约定每个节点至多执行一次：环上
 * 的等齐节点保存期由 validateGraph 拦下。不进 index.ts 的导出面。
 */
import type { GraphRunState } from "./graph-compiler";
import type { GraphJson } from "./graph-schema";

type Edge = GraphJson["edges"][number];

/** 勾了「等所有上游分支完成」的节点 id */
export function waitingJoinIds(json: GraphJson): string[] {
  return json.nodes
    .filter((node) => node.waitForAll === true)
    .map((node) => node.id);
}

/** 唤醒键（登记在条件边的 pathMap 里，形如 `__wake__:<汇合节点 id>`，
 *  不与分支值撞名） */
export function wakeKey(joinId: string): string {
  return `__wake__:${joinId}`;
}

/** 从 from 沿边可达的节点（条件边一律算通——登记唤醒时要覆盖所有可能） */
export function reachableFrom(json: GraphJson, from: string): Set<string> {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    for (const edge of json.edges) {
      if (edge.from === current && edge.to !== "END" && !seen.has(edge.to)) {
        seen.add(edge.to);
        stack.push(edge.to);
      }
    }
  }
  return seen;
}

/** 节点是否执行过（状态里有它的记录）。编译层据此决定等齐节点的出边放行
 *  与否（任务 5） */
export function hasRun(state: GraphRunState, id: string): boolean {
  return id in state.nodes;
}

/** 条件边被来源的决定堵死：来源执行过，且没走这条边——走了另一边，或
 *  执行了却没写路由（分支类节点降级；条件节点没命中又没配兜底） */
function edgeClosed(
  state: GraphRunState,
  from: string,
  value: string,
  deciding: string | undefined,
): boolean {
  if (from === deciding || !hasRun(state, from)) return false;
  return state.nodeRoutes?.[from] !== value;
}

/** 这条边现在走得过去：正是从 from 出发、不是去 END、目标还没算进活集，
 *  且（条件边）没被来源的决定堵死 */
function edgeOpen(
  state: GraphRunState,
  edge: Edge,
  from: string,
  deciding: string | undefined,
  live: Set<string>,
): boolean {
  if (edge.from !== from || edge.to === "END" || live.has(edge.to)) {
    return false;
  }
  return (
    edge.condition === undefined ||
    !edgeClosed(state, edge.from, edge.condition.value, deciding)
  );
}

/** 入口节点：唯一无入边的节点（有 start 时即 start） */
const entryId = (json: GraphJson): string | undefined =>
  json.nodes.find((node) => !json.edges.some((edge) => edge.to === node.id))
    ?.id;

/** 还可能运行的节点：从入口沿边做闭包。无条件边恒算通；条件边被来源的
 *  决定堵死才不算（见 edgeClosed）。deciding 指定时假装它还没执行——
 *  用于「决定前」的比较 */
export function liveNodes(
  json: GraphJson,
  state: GraphRunState,
  deciding?: string,
): Set<string> {
  const entry = entryId(json);
  const live = new Set<string>(entry === undefined ? [] : [entry]);
  const queue = [...live];
  while (queue.length > 0) {
    const from = queue.pop() as string;
    for (const edge of json.edges) {
      if (!edgeOpen(state, edge, from, deciding, live)) continue;
      live.add(edge.to);
      queue.push(edge.to);
    }
  }
  return live;
}

const startIds = (json: GraphJson): Set<string> =>
  new Set(
    json.nodes.filter((node) => node.kind === "start").map((node) => node.id),
  );

/** 这条入边的来源算跑完了——正在决定的节点算没跑完 */
const sourceDone = (
  state: GraphRunState,
  from: string,
  deciding: string | undefined,
): boolean => from !== deciding && hasRun(state, from);

/** 来源跑完了，且（条件边）走了这条边 */
const walked = (state: GraphRunState, edge: Edge): boolean =>
  edge.condition === undefined ||
  state.nodeRoutes?.[edge.from] === edge.condition.value;

export interface JoinInbound {
  /** 必等：来源没跑完、且还可能运行 */
  pending: string[];
  /** 到达：来源跑完了，且（条件边）走了这条边 */
  arrived: number;
}

/** 汇合节点入边的三种状态（设计 §5.3）：到达 / 必等 / 豁免（其余情况）。
 *  start 的入边恒算到达 */
export function joinInbound(
  json: GraphJson,
  state: GraphRunState,
  joinId: string,
  deciding?: string,
): JoinInbound {
  const live = liveNodes(json, state, deciding);
  const starts = startIds(json);
  const inbound: JoinInbound = { pending: [], arrived: 0 };
  for (const edge of json.edges) {
    if (edge.to !== joinId) continue;
    if (starts.has(edge.from)) inbound.arrived += 1;
    else if (!sourceDone(state, edge.from, deciding)) {
      if (live.has(edge.from)) inbound.pending.push(edge.from);
    } else if (walked(state, edge)) inbound.arrived += 1;
  }
  return inbound;
}

/** 闸门判定（设计 §5.4）：有必等的入边 → 跳过；没有必等也没有到达 →
 *  空转；否则执行 */
export function joinVerdict(
  json: GraphJson,
  state: GraphRunState,
  joinId: string,
): "skip" | "idle" | "run" {
  const { pending, arrived } = joinInbound(json, state, joinId);
  if (pending.length > 0) return "skip";
  return arrived > 0 ? "run" : "idle";
}

/** 唤醒判定（设计 §5.5）：decider 的这次决定判死了 join 的至少一条必等
 *  入边（决定前后比较，决定前把 decider 算作未执行）。join 执行过就不
 *  唤醒——它的入边都落定了 */
export function wakesJoin(
  json: GraphJson,
  state: GraphRunState,
  deciderId: string,
  joinId: string,
): boolean {
  if (hasRun(state, joinId)) return false;
  const before = joinInbound(json, state, joinId, deciderId).pending.length;
  return joinInbound(json, state, joinId).pending.length < before;
}

/** 饿死的等齐节点（设计 §5.6）：跳过过（joinWait）、却没被处理（没有
 *  把 joinHandled 记到与 joinWait 相同） */
export function starvedJoins(json: GraphJson, state: GraphRunState): string[] {
  return waitingJoinIds(json).filter(
    (id) => (state.joinWait?.[id] ?? 0) > (state.joinHandled?.[id] ?? 0),
  );
}
```

- [ ] **步骤 4：跑它，确认绿**

Run: 同步骤 2
Expected: 16 条全过（`liveNodes` 4、`joinInbound` / `joinVerdict` 6、`wakesJoin` 4、`hasRun` 1、`starvedJoins` 1）。

- [ ] **步骤 5：验证**

Run: `npm --prefix packages/tianshu-core run build` → 无报错；行数探针 `node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines-all.cjs packages/tianshu-core/src/graph-join.ts`（数文件里每个顶层函数的物理行数，超 20 的会标出来）：没有一个超 20（箭头函数常量也数）；`npx prettier --write` 与 `npx eslint`（两个新文件）无报错。

- [ ] **步骤 6：提交**

```bash
git add packages/tianshu-core/src/graph-join.ts packages/tianshu-core/src/graph-join.test.ts packages/tianshu-core/src/graph-compiler.ts
git commit -m "feat(graph): 汇合等齐的判定——还可能运行的节点、入边三种状态、唤醒与饿死"
```

---

### Task 4: 状态通道与闸门

`GraphState` 加 `joinWait` / `joinHandled` 两个通道；执行核的包装层对勾了 `waitForAll` 的节点先过闸门：有必等的入边就跳过并记一次「在等」，没有必等也没有到达就空转，否则执行并把「已处理」记到与「在等」相同。

**Files:**
- Modify: `packages/tianshu-core/src/graph-compiler.ts`（`GraphState` 两个通道）
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（`runGraph` 里 `wrapNodeHandler` 的调用、`wrapNodeHandler`、新函数 `gateUpdate` / `withJoinHandled`）
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`

**Interfaces:**
- Consumes: 任务 3 的 `joinVerdict`；任务 2 的 `GraphNode.waitForAll`。
- Produces: `GraphState` 的两个通道 `joinWait` / `joinHandled`（类型字段任务 3 已加进 `GraphRunState`）。

- [ ] **步骤 1：写失败的测试**

`executor-parallel.test.ts`：

1. `graphOf` 多收一个可选参数（输入变量声明）：签名改成 `function graphOf(id: number, nodes: object[], edges: object[], inputSchema: object = {}): GraphRow`（ prettier 会拆成多行），函数体里只把 `inputSchema: {},` 改成 `inputSchema,`，并在函数上方的注释补一句「inputSchema 是输入变量声明——条件节点按输入变量的值选分支的用例要用」。

2. `behindGate` 之后加文件级辅助函数：

```ts
/** 勾了「等所有上游分支完成」的汇总节点 */
const join = (id: string, template: string) => ({
  ...echo(id, template),
  waitForAll: true,
});
type Fixture = ReturnType<typeof makeParallelPorts>;
/** 某个节点的节点行 / 状态推送序列 */
const rowsOf = (fixture: Fixture, id: string) =>
  fixture.rows().filter((row) => row.nodeId === id);
const pushesOf = (fixture: Fixture, id: string) =>
  fixture.pushes.filter((p) => p.nodeId === id).map((p) => p.status);
/** 三条无条件支路，长短不一（1 / 2 / 3 跳），都连到 j；tails 是挂在 j 后面
 *  的普通节点（不传 = j 直连 END） */
const fanIn = (id: number, sink: object, tails: Array<{ id: string }> = []) =>
  graphOf(
    id,
    [
      echo("p", "P"),
      echo("q1", "Q1"),
      echo("q2", "Q"),
      echo("r1", "R1"),
      echo("r2", "R2"),
      echo("r3", "R"),
      sink,
      ...tails,
    ],
    [
      edge("start", "p"),
      edge("start", "q1"),
      edge("q1", "q2"),
      edge("start", "r1"),
      edge("r1", "r2"),
      edge("r2", "r3"),
      edge("p", "j"),
      edge("q2", "j"),
      edge("r3", "j"),
      ...(tails.length === 0
        ? [edge("j", "END")]
        : tails.flatMap((tail) => [edge("j", tail.id), edge(tail.id, "END")])),
    ],
  );
```

3. 「失败收尾」describe 之后、「单节点测试的结果」describe 之前加：

```ts
describe("汇合等齐：闸门（设计 §5.4）", () => {
  it("用例 5：三条无条件支路长短不一 → 汇合节点只执行一次，三支输出都在；跳过不留痕、不推状态、不写节点行", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: fanIn(
        31,
        join("j", "汇总 {{nodes.p.output}}+{{nodes.q2.output}}+{{nodes.r3.output}}"),
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "汇总 P+Q+R" });
    expect(rowsOf(fixture, "j")).toMatchObject([
      { status: "success", round: 1 },
    ]);
    expect(pushesOf(fixture, "j")).toEqual(["running", "success"]);
    expect(traceOf(fixture.finishedRuns).filter((e) => e.id === "j")).toHaveLength(1);
  });

  it("用例 15：没勾 waitForAll → 汇合节点被触发三次，与改动前一致", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: fanIn(32, echo("j", "J")),
    });
    expect(status).toBe("success");
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2, 3]);
  });

  it("用例 11：start 是汇合点的直接上游 → 不算必等", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: graphOf(
        33,
        [echo("a1", "A1"), echo("a2", "A"), join("j", "{{nodes.a2.output}}")],
        [
          edge("start", "a1"),
          edge("start", "j"),
          edge("a1", "a2"),
          edge("a2", "j"),
          edge("j", "END"),
        ],
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "A" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("Review Focus 3：只有一条入边的节点勾了等齐 → 照常执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: chain(34, echo("a", "A"), join("j", "{{nodes.a.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "A" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("Review Focus 2：环上的等齐节点绕过了保存期校验（老数据、导入的图）→ 运行入口同样拦下：报 waitForAllOnCycle，一个节点都不执行", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        35,
        [
          echo("seed", "S"),
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          { ...condition("check", "work", "兜底"), waitForAll: true },
        ],
        [
          edge("start", "seed"),
          edge("start", "work"),
          edge("work", "check"),
          edge("seed", "check"),
          branchEdge("check", "yes", "work"),
        ],
      ),
    });
    expect(status).toBe("failed");
    expect(fixture.finishEvents[0].error).toMatchObject({
      code: "graph_invalid",
      formatted: expect.stringContaining("waitForAllOnCycle"),
    });
    expect(fixture.rows()).toEqual([]);
  });

  it("环下游的等齐节点（自身不在环上）→ 不提前执行，每轮被环侧的节点再触发一次、照常执行，不判饿死", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        39,
        [
          echo("seed", "S"),
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          condition("check", "work", "兜底"),
          join("j", "{{nodes.seed.output}}+{{nodes.check.output}}"),
        ],
        [
          edge("start", "seed"),
          edge("start", "work"),
          edge("seed", "j"),
          edge("work", "check"),
          edge("check", "j"),
          branchEdge("check", "yes", "work"),
          edge("j", "END"),
        ],
      ),
    });
    expect(status).toBe("success");
    const trace = traceOf(fixture.finishedRuns);
    const joins = trace.filter((e) => e.id === "j");
    expect(joins.map((e) => e.status)).toEqual(["success", "success"]);
    // 第一次执行在环侧的 check 第一轮之后——没有因为 seed 到了就提前跑
    expect(trace.indexOf(entryOf(trace, "check")!)).toBeLessThan(
      trace.indexOf(joins[0]),
    );
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2]);
  });
});
```

- [ ] **步骤 2：跑它，确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 6 条新用例里 3 条红——用例 5、用例 11 与「环下游的等齐节点」红在 `result.status`（实际 `"failed"`：汇合节点被提前触发，模板里的上游输出还不存在，报 `template_ref_missing`）。用例 15 与 Review Focus 2 / 3 守的是现状，实现前就绿（在报告里写明哪几条是守现状的）。

- [ ] **步骤 3：实现**

`graph-compiler.ts`：

1. `GraphRunState` 的 `joinWait` / `joinHandled` 两个字段任务 3 已经加过，这里只动 `GraphState`。

2. `GraphState` 加两个通道（`nodeRoutes` 之后）；顺手把 `nodeRoutes` 的通道类型从 `Annotation<Record<string, string>>` 放宽成 `Annotation<Record<string, string | undefined>>`（任务 1 起运行时会往里装 `undefined`）。reducer 写在 `GraphState` 上方：

```ts
/** 按键取最大值：同一个键一步里至多写一次，取最大值只是对并行写入的防御 */
const maxByKey = (
  prev: Record<string, number>,
  next: Record<string, number>,
) => {
  const merged = { ...prev };
  for (const [key, value] of Object.entries(next)) {
    merged[key] = Math.max(merged[key] ?? 0, value);
  }
  return merged;
};
```

```ts
  joinWait: Annotation<Record<string, number>>({
    reducer: maxByKey,
    default: () => ({}),
  }),
  joinHandled: Annotation<Record<string, number>>({
    reducer: maxByKey,
    default: () => ({}),
  }),
```

`executor.ts`：

3. 顶部 import `joinVerdict`（`from "../graph-join"`）。`runGraph` 里 `wrapNodeHandler(...)` 的实参末尾加 `json`。

4. `wrapNodeHandler` 改成下面这样，两个新函数放在它上方：

```ts
/** 闸门（设计 §5.4）：勾了等齐的节点被提前触发（还有必等的入边）就跳过
 *  并记一次「在等」；被唤醒却没有任何上游到达就空转。两种都不执行
 *  handler、不推状态、不留痕。其余情况返回 null（照常执行） */
function gateUpdate(
  node: GraphNode,
  json: GraphJson,
  state: GraphRunState,
): Partial<GraphRunState> | null {
  if (node.waitForAll !== true) return null;
  const verdict = joinVerdict(json, state, node.id);
  if (verdict === "run") return null;
  const waited = state.joinWait?.[node.id] ?? 0;
  return verdict === "skip"
    ? { joinWait: { [node.id]: waited + 1 } }
    : { joinHandled: { [node.id]: waited } };
}

/** 执行过的等齐节点把「已处理」记到与「在等」相同——收尾据此判饿死 */
function withJoinHandled(
  node: GraphNode,
  state: GraphRunState,
  update: Partial<GraphRunState>,
): Partial<GraphRunState> {
  if (node.waitForAll !== true) return update;
  const waited = state.joinWait?.[node.id] ?? 0;
  return { ...update, joinHandled: { [node.id]: waited } };
}
```

```ts
/** 节点包装层：闸门（设计 §5.4）+ 把这次执行登记到在途表上（失败收尾等
 *  它，设计 §6.4） */
function wrapNodeHandler(
  node: GraphNode,
  inner: NodeHandler,
  ctx: NodeContext,
  runId: number,
  graphId: number,
  json: GraphJson,
): NodeHandler {
  return async (state) => {
    const gated = gateUpdate(node, json, state);
    if (gated !== null) return gated;
    const run = runWrapped(node, inner, ctx, runId, graphId, state);
    ctx.inflight.add(run);
    try {
      return withJoinHandled(node, state, await run);
    } finally {
      ctx.inflight.delete(run);
    }
  };
}
```

- [ ] **步骤 4：跑它，确认绿**

Run: 同步骤 2
Expected: 全部通过（任务 1 之后 21 条 + 6 = 27）。

- [ ] **步骤 5：验证**

Run: `npm --prefix packages/tianshu-core run build`；根 `npm run typecheck`；`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor packages/tianshu-core/src/graph-join.test.ts`（执行核全部测试文件 + 判定单测）全过——**没勾 `waitForAll` 的既有用例一条都不许变红**；`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines.cjs 845fad3a HEAD` 里 `wrapNodeHandler` 不超过 20 行（`gateUpdate` / `withJoinHandled` 用 `fn-lines-all.cjs` 数，同样不超过 20）；prettier + eslint。

- [ ] **步骤 6：提交**

```bash
git add packages/tianshu-core/src/graph-compiler.ts packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts
git commit -m "feat(graph): 等齐节点的闸门——有必等的入边就跳过并记一次在等，唤醒后没有到达就空转"
```

---

### Task 5: 跳过 / 空转的节点不触发下游

LangGraph 的节点只要执行过就激活它的出边，与它写了什么无关——闸门的跳过与空转也是一次「执行」。不设防的话，等齐节点每跳过一次，下游就被提前触发一次：第一次下游拿不到它的输出（引用了就报模板变量未定义），整次运行失败。计划期的一次性实验（汇合点后面挂一个普通节点）：不设防时下游被执行 3 次、前 2 次都拿不到输出；出边设防后只在汇合之后执行 1 次。设计 §5.1 的十六个场景里汇合点都直连 END，没测到这一条，已作为执行期订正补进设计 §5.4。

做法：勾了 `waitForAll` 的节点，出边一律走条件边——直连出边改成一组条件边（目标全放行或全不放行）；条件出边的路由函数开头先判「来源这次真执行了没有」。放行条件是「这次触发真执行了」（`ranOnLastTrigger`——任务评审后订正：只看状态里有没有它的输出不够，环下游的等齐节点第二轮被跳过时照旧放行）。

**Files:**
- Modify: `packages/tianshu-core/src/graph-compiler.ts`（`assembleGraph` 拆成三段连边；文件头注释补一条；`buildNodeActions` 的头注释补上 `branched` 与清键）
- Modify: `packages/tianshu-core/src/graph-join.ts`（`ranOnLastTrigger`——评审后订正的放行条件）
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`、`packages/tianshu-core/src/graph-compiler.test.ts`（`withNodeRoute` 的两条单测——任务 1 评审留下的小账）、`packages/tianshu-core/src/graph-join.test.ts`（`ranOnLastTrigger` 三条）

**Interfaces:**
- Consumes: 任务 3 的 `waitingJoinIds` / `hasRun`；任务 4 的闸门。
- Produces: 编译层内部判定 `waitsForAll(json: GraphJson, nodeId: string): boolean`（任务 6 的路由函数也用）；`ranOnLastTrigger(state: GraphRunState, id: string): boolean`（`graph-join.ts` 导出，出边放行的条件——任务 6 的路由函数也用）。

- [ ] **步骤 1：写失败的测试**

`executor-parallel.test.ts` 的「汇合等齐：闸门（设计 §5.4）」describe 之后加：

```ts
describe("汇合等齐：跳过的节点不触发下游（设计 §5.4）", () => {
  it("用例 5 加下游：汇合后面挂一个普通节点 → 汇合执行一次，下游只在它之后执行一次、拿到它的输出", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: fanIn(
        36,
        join("j", "汇总 P+Q+R"),
        [echo("k", "之后 {{nodes.j.output}}")],
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "之后 汇总 P+Q+R" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
    expect(rowsOf(fixture, "k")).toMatchObject([{ round: 1 }]);
    expect(pushesOf(fixture, "k")).toEqual(["running", "success"]);
    const trace = traceOf(fixture.finishedRuns);
    expect(trace.indexOf(entryOf(trace, "j")!)).toBeLessThan(
      trace.indexOf(entryOf(trace, "k")!),
    );
  });

  it("汇合后面挂两个下游 → 两个都只在它之后各执行一次，输出都在 nodeOutputs 里", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: fanIn(
        37,
        join("j", "J"),
        [echo("k1", "一{{nodes.j.output}}"), echo("k2", "二{{nodes.j.output}}")],
      ),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "k1")).toMatchObject([{ round: 1 }]);
    expect(rowsOf(fixture, "k2")).toMatchObject([{ round: 1 }]);
    expect(result.nodeOutputs).toEqual({
      p: "P",
      q1: "Q1",
      q2: "Q",
      r1: "R1",
      r2: "R2",
      r3: "R",
      j: "J",
      k1: "一J",
      k2: "二J",
    });
  });

  it("条件节点自己勾了等齐（两条支路到齐才路由）→ 执行一次、按它的分支走", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: graphOf(
        38,
        [
          echo("a1", "A1"),
          echo("a2", "A"),
          echo("c1", "C1"),
          echo("c2", "C2"),
          { ...condition("cj", "a2", "A"), waitForAll: true },
          echo("y", "Y"),
        ],
        [
          edge("start", "a1"),
          edge("a1", "a2"),
          edge("a2", "cj"),
          edge("start", "c1"),
          edge("c1", "c2"),
          edge("c2", "cj"),
          branchEdge("cj", "yes", "y"),
          edge("y", "END"),
        ],
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "Y" });
    expect(rowsOf(fixture, "cj")).toMatchObject([{ round: 1 }]);
    expect(rowsOf(fixture, "y")).toMatchObject([{ round: 1 }]);
  });
});
```

评审后补的（任务 5 的修复轮——放行条件订正成「这次触发真执行了」，见步骤 3 的 `ranOnLastTrigger`；控制器已在原判定的代码上预跑过）：

`condition` 之后加一个文件级的节点构造函数：

```ts
/** 两个分支的条件节点：{{nodes.<source>.output}} 等于第一个值走 yes、等于第二个值走 no */
const twoWay = (
  id: string,
  source: string,
  yesValue: string,
  noValue: string,
) => ({
  id,
  name: id,
  kind: "condition",
  branches: [
    {
      name: "yes",
      conditions: [
        {
          source: `{{nodes.${source}.output}}`,
          operator: "eq",
          value: yesValue,
        },
      ],
    },
    {
      name: "no",
      conditions: [
        {
          source: `{{nodes.${source}.output}}`,
          operator: "eq",
          value: noValue,
        },
      ],
    },
  ],
});
```

上面那个 describe 的末尾（第三条用例之后）加两条：

```ts
  it("环下游的等齐节点：第二轮被提前触发而跳过 → 下游不跟着多跑，等它真执行了才带下游走第二轮", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: graphOf(
        56,
        [
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          twoWay("check", "work", "兜底", "ok"),
          echo("fix", "X"),
          join("j", "汇总 {{nodes.work.output}}"),
          echo("k", "之后 {{nodes.j.output}}"),
        ],
        [
          edge("start", "work"),
          edge("work", "check"),
          edge("check", "j"),
          branchEdge("check", "yes", "work"),
          branchEdge("check", "no", "fix"),
          edge("fix", "j"),
          edge("j", "k"),
          edge("k", "END"),
        ],
      ),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "j").map((row) => row.round)).toEqual([1, 2]);
    expect(rowsOf(fixture, "k").map((row) => row.round)).toEqual([1, 2]);
    expect(
      traceOf(fixture.finishedRuns)
        .filter((e) => e.id === "k")
        .map((e) => e.outputPreview),
    ).toEqual(["之后 汇总 兜底", "之后 汇总 ok"]);
  });

  it("环上游的等齐条件节点：第二轮被跳过时不沿上一轮的路由往下走（守现状——跳过的那次执行也清掉了自己的路由）", async () => {
    vi.stubGlobal("fetch", flakyFetch());
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      graph: graphOf(
        57,
        [
          http("work", { onError: "defaultValue", errorOutput: "兜底" }),
          twoWay("check", "work", "兜底", "ok"),
          echo("fix", "X"),
          { ...twoWay("cj", "work", "兜底", "ok"), waitForAll: true },
          echo("a", "A"),
          echo("b", "B"),
        ],
        [
          edge("start", "work"),
          edge("work", "check"),
          edge("check", "cj"),
          branchEdge("check", "yes", "work"),
          branchEdge("check", "no", "fix"),
          edge("fix", "cj"),
          branchEdge("cj", "yes", "a"),
          branchEdge("cj", "no", "b"),
          edge("a", "END"),
          edge("b", "END"),
        ],
      ),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "cj").map((row) => row.round)).toEqual([1, 2]);
    expect(rowsOf(fixture, "a").map((row) => row.round)).toEqual([1]);
    expect(rowsOf(fixture, "b").map((row) => row.round)).toEqual([1]);
  });
```

第一条在原判定下红在 k 的轮次（实际 `[1, 2, 3]`：第二轮 j 被闸门跳过时，它上一轮的输出还在，出边照旧放行，k 带着旧输出多跑一次）；第二条守现状、原本就绿（闸门跳过的那次执行同样经过 `withNodeRoute`，上一轮的路由被清掉、路由函数回落 END）。

`packages/tianshu-core/src/graph-join.test.ts` 的 import 里补 `ranOnLastTrigger`，文件末尾加：

```ts
describe("ranOnLastTrigger：这次触发真的执行了没有（出边放行的条件）", () => {
  const counted = (ran: string[], joinWait: number, joinHandled: number) => ({
    ...stateOf(ran),
    joinWait: { j: joinWait },
    joinHandled: { j: joinHandled },
  });

  it("没执行过 → 不算；执行过、且最近一次没被跳过（两个计数相等）→ 算", () => {
    expect(ranOnLastTrigger(counted([], 0, 0), "j")).toBe(false);
    expect(ranOnLastTrigger(counted(["j"], 0, 0), "j")).toBe(true);
    expect(ranOnLastTrigger(counted(["j"], 2, 2), "j")).toBe(true);
  });

  it("执行过、但这次被闸门跳过（在等比已处理多一次）→ 不算", () => {
    expect(ranOnLastTrigger(counted(["j"], 2, 1), "j")).toBe(false);
  });

  it("升级前的检查点没有计数 → 按相等处理，只看执行过没有", () => {
    expect(ranOnLastTrigger(stateOf(["j"]), "j")).toBe(true);
    expect(ranOnLastTrigger(stateOf([]), "j")).toBe(false);
  });
});
```
顺手一处（任务 4 评审留下的小账）：「汇合等齐：闸门（设计 §5.4）」describe 里 Review Focus 2 那条用例开头的 `vi.stubGlobal("fetch", flakyFetch());` 删掉——这条用例一个节点都不执行，桩是多余的（`afterEach` 照旧解除打桩）。

另外，`packages/tianshu-core/src/graph-compiler.test.ts` 末尾追加（import 里补上 `withNodeRoute`）——任务 1 评审留下的小账：「只对有条件出边的节点清键」原先没有断言钉住。`toStrictEqual` 认 `undefined` 键，钉的正是「清成 undefined」与「不写这个键」的区别：

```ts
describe("withNodeRoute（并行汇合批 2）", () => {
  it("有条件出边的节点没写路由 → 把自己的键清成 undefined", () => {
    expect(withNodeRoute("c", {}, true)).toStrictEqual({
      nodeRoutes: { c: undefined },
    });
  });

  it("没有条件出边的节点没写路由 → 原样返回，不多写 nodeRoutes", () => {
    expect(withNodeRoute("a", { nodes: {} })).toStrictEqual({ nodes: {} });
  });
});
```

这两条守的是现状，实现前就绿。

- [ ] **步骤 2：跑它，确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 3 条新用例里 2 条红——前两条红在 `result.status`（实际 `"failed"`：下游被跳过的汇合节点带起来，第一次执行时 `{{nodes.j.output}}` 还不存在，报 `template_ref_missing`）。第三条守的是条件出边那一路，实现前就绿（来源没写路由时本来就回落到 END）。评审后补的两条：「环下游的等齐节点：第二轮被提前触发而跳过」在原判定下红在 k 的轮次（实际 `[1, 2, 3]`），「环上游的等齐条件节点」守现状、原本就绿；`graph-join.test.ts` 的三条单测在 `ranOnLastTrigger` 加进去之前红在「不是函数」。`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-compiler.test.ts` → 10 条全过（8 + 2，守现状）。

- [ ] **步骤 3：实现**

`graph-compiler.ts`：

1. import：`import { ranOnLastTrigger, waitingJoinIds } from "./graph-join";`

   `graph-join.ts` 里 `hasRun` 之后加（放行条件，评审后订正）：

```ts
/** 这次触发真的执行了（设计 §5.4，出边放行的条件）：执行过，且最近一次
 *  触发没有被闸门跳过——跳过会让「在等」比「已处理」多一次，执行把「已处理」
 *  记到与「在等」相同。只看「执行过」不够：环下游的等齐节点每轮重新触发，
 *  跳过的那一轮它上一轮的输出还在 */
export function ranOnLastTrigger(state: GraphRunState, id: string): boolean {
  return (
    hasRun(state, id) &&
    (state.joinWait?.[id] ?? 0) === (state.joinHandled?.[id] ?? 0)
  );
}
```
2. `assembleGraph` 拆成三段连边，新函数放在它上方：

```ts
/** 新建图构造器并登记全部节点。节点名泛型在这一步放宽成 string——连边函数
 *  按它的类型收参（直接写 `StateGraph<typeof GraphState>` 时泛型是缺省的
 *  `"__start__"`，连 string 的节点名都传不进来） */
const graphBuilderOf = (
  json: GraphJson,
  handlers: Record<string, NodeHandler>,
  branched: Set<string>,
) =>
  new StateGraph(GraphState).addNode(
    buildNodeActions(json, handlers, branched),
  );
type GraphBuilder = ReturnType<typeof graphBuilderOf>;
const outKey = (at: number) => `out:${at}`;

/** 节点是否勾了「等所有上游分支完成」 */
const waitsForAll = (json: GraphJson, nodeId: string): boolean =>
  waitingJoinIds(json).includes(nodeId);

/** 直连边原样加；勾了等齐的节点的直连出边不在这里加（见 addJoinOutEdges） */
function addDirectEdges(graph: GraphBuilder, json: GraphJson): void {
  for (const edge of buildEdgePlan(json).direct) {
    if (!waitsForAll(json, edge.from)) {
      graph.addEdge(edge.from, toDestination(edge.to));
    }
  }
}

/** 勾了等齐的节点的直连出边：改成条件边，这次触发真执行了才把每条出边的
 *  目标一并放行——跳过 / 空转时不往下走（判定见 ranOnLastTrigger） */
function addJoinOutEdges(graph: GraphBuilder, json: GraphJson): void {
  for (const joinId of waitingJoinIds(json)) {
    const outs = json.edges.filter(
      (edge) => edge.from === joinId && edge.condition === undefined,
    );
    if (outs.length === 0) continue;
    const pathMap: Record<string, string> = {};
    outs.forEach((edge, at) => {
      pathMap[outKey(at)] = toDestination(edge.to);
    });
    graph.addConditionalEdges(
      joinId,
      (state: GraphRunState) =>
        ranOnLastTrigger(state, joinId) ? Object.keys(pathMap) : [],
      pathMap,
    );
  }
}

/** 条件边按来源聚合，一组一条路由函数。`nodeRoutes` 里没有或未映射（含运行期
 *  脏值）回落 __fallback__→END：LangGraph 对 pathMap 查不到的返回值按「不存在
 *  节点名」报错会炸整图，兜底走 END */
function addBranchEdges(graph: GraphBuilder, json: GraphJson): void {
  for (const { from, mapping } of buildEdgePlan(json).conditional) {
    const pathMap: Record<string, string> = { [ROUTE_FALLBACK]: END };
    for (const [value, to] of Object.entries(mapping)) {
      pathMap[value] = toDestination(to);
    }
    graph.addConditionalEdges(
      from,
      (state: GraphRunState): string | string[] => {
        // 来源勾了等齐：这次是跳过 / 空转就不往下走（跳过的那次执行也清掉了自己的路由，本会回落 END）
        if (waitsForAll(json, from) && !ranOnLastTrigger(state, from))
          return [];
        const route = state.nodeRoutes?.[from] ?? ROUTE_FALLBACK;
        return pathMap[route] !== undefined ? route : ROUTE_FALLBACK;
      },
      pathMap,
    );
  }
}
```

```ts
function assembleGraph(
  json: GraphJson,
  handlers: Record<string, NodeHandler>,
  opts: GraphCompileOptions,
) {
  const entry = findEntryNode(json);
  const branched = new Set(
    buildEdgePlan(json).conditional.map((edge) => edge.from),
  );
  const graph = graphBuilderOf(json, handlers, branched).addEdge(START, entry.id);
  addDirectEdges(graph, json);
  addBranchEdges(graph, json);
  addJoinOutEdges(graph, json);
  const params = compileParamsOf(opts);
  return params === undefined ? graph.compile() : graph.compile(params);
}
```

（任务 1 让 `assembleGraph` 先算 `buildEdgePlan` 再传给 `buildNodeActions`；拆开之后那一行留在 `assembleGraph` 里，连边的三段各自调 `buildEdgePlan`。）

3. 文件头注释的条件列表补一条：「- 勾了等齐的节点（`waitForAll`，并行汇合批 2）出边一律是条件边：跳过 / 空转不触发下游，真执行了才放行」。
4. `buildNodeActions` 的头注释改成：「按节点登记 handler；handler 返回的 route 在这里挪进 nodeRoutes（并行批 1）——`route` 通道停写。`branched` 是有条件出边的节点：没写路由时清掉自己的键（见 `withNodeRoute`）」。

- [ ] **步骤 4：跑它，确认绿**

Run: 同步骤 2
Expected: 全部通过（任务 4 之后 27 条 + 3 + 2 = 32）；`graph-compiler.test.ts` 10 条全过；`graph-join.test.ts` 19 条全过（16 + 3）。

- [ ] **步骤 5：验证**

Run: `npm --prefix packages/tianshu-core run build`；根 `npm run typecheck`；`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor packages/tianshu-core/src/graph-join.test.ts packages/tianshu-core/src/graph-compiler.test.ts` 全过；桌面 `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-compiler.test.ts tests/ai/graph-executor.test.ts` 全过；行数：`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines-all.cjs packages/tianshu-core/src/graph-compiler.ts`——`assembleGraph`、`addDirectEdges` / `addJoinOutEdges` / `addBranchEdges` 都不超过 20；prettier + eslint。

- [ ] **步骤 6：提交**

```bash
git add packages/tianshu-core/src/graph-compiler.ts packages/tianshu-core/src/graph-compiler.test.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts packages/tianshu-core/src/graph-join.ts packages/tianshu-core/src/graph-join.test.ts
git commit -m "fix(graph): 跳过或空转的等齐节点不触发下游——它的出边改成条件边，真执行了才放行"
```

---

### Task 6: 唤醒

条件节点做路由决定时自己比较「决定前 / 决定后」下游等齐汇合点的必等入边——少了就把汇合节点的唤醒键一并放进路由结果（同一条条件边走向多个目标）。唤醒键登记在条件边的 `pathMap` 里。任务 5 给条件边路由函数加的「来源没执行就不往下走」原样带进新的路由函数。

**Files:**
- Modify: `packages/tianshu-core/src/graph-compiler.ts`（条件边的装配：新函数 `branchTargetsOf` / `branchRouter`）
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`

**Interfaces:**
- Consumes: 任务 3 的 `reachableFrom` / `wakeKey` / `wakesJoin` / `waitingJoinIds`。
- Produces: 条件边的路由函数返回 `string | string[]`；没有可唤醒的汇合节点时仍只返回单个值。

- [ ] **步骤 1：写失败的测试**

`executor-parallel.test.ts` 的 `join` 之后加一个文件级的节点构造函数（共享包的 ESLint 把没用到的变量当错误——每个辅助函数都跟第一个用到它的任务一起加）：

```ts
/** 按输入变量 choice 的值走同名分支的条件节点 */
const chooser = (id: string, ...names: string[]) => ({
  id,
  name: id,
  kind: "condition",
  branches: names.map((name) => ({
    name,
    conditions: [
      { source: "{{input.choice}}", operator: "eq", value: name },
    ],
  })),
});
```

`fanIn` 之后加六个文件级的图构造函数：

```ts
/** a 支 2 跳到汇合点；c 支第 3 跳才决定走 b（再 1 跳到汇合点）还是 x */
const lateDecision = (
  id: number,
  sink: object,
  decider: object = chooser("c", "b", "x"),
) =>
  graphOf(
    id,
    [
      echo("a1", "A1"),
      echo("a2", "A"),
      echo("c1", "C1"),
      echo("c2", "C2"),
      decider,
      echo("b", "B"),
      echo("x", "X"),
      sink,
    ],
    [
      edge("start", "a1"),
      edge("a1", "a2"),
      edge("a2", "j"),
      edge("start", "c1"),
      edge("c1", "c2"),
      edge("c2", "c"),
      branchEdge("c", "b", "b"),
      branchEdge("c", "x", "x"),
      edge("b", "j"),
      edge("j", "END"),
      edge("x", "END"),
    ],
    { choice: "string" },
  );
/** 条件边直连汇合点：c 走 b 进 j，走 x 去别处 */
const directToJoin = (id: number, sink: object) =>
  graphOf(
    id,
    [
      echo("a1", "A1"),
      echo("a2", "A"),
      echo("c1", "C1"),
      echo("c2", "C2"),
      chooser("c", "b", "x"),
      echo("x", "X"),
      sink,
    ],
    [
      edge("start", "a1"),
      edge("a1", "a2"),
      edge("a2", "j"),
      edge("start", "c1"),
      edge("c1", "c2"),
      edge("c2", "c"),
      branchEdge("c", "b", "j"),
      branchEdge("c", "x", "x"),
      edge("j", "END"),
      edge("x", "END"),
    ],
    { choice: "string" },
  );
/** 两个决定者（都在第 2 跳决定）各有一条条件边直连汇合点，另一边去别处；
 *  汇合点后面挂一个普通节点 k（它空转时不该把 k 带起来） */
const bothDirect = (id: number, sink: object) =>
  graphOf(
    id,
    [
      echo("c1", "C1"),
      chooser("c", "x", "b"),
      echo("e1", "E1"),
      chooser("e", "x", "f"),
      echo("x", "X"),
      echo("z", "Z"),
      sink,
      echo("k", "K"),
    ],
    [
      edge("start", "c1"),
      edge("c1", "c"),
      branchEdge("c", "x", "x"),
      branchEdge("c", "b", "j"),
      edge("start", "e1"),
      edge("e1", "e"),
      branchEdge("e", "x", "z"),
      branchEdge("e", "f", "j"),
      edge("j", "k"),
      edge("k", "END"),
      edge("x", "END"),
      edge("z", "END"),
    ],
    { choice: "string" },
  );
/** a 支 1 跳到汇合点；c、e 两个条件节点都在第 2 跳决定（同一步），各有一条经普通节点到汇合点的边。e 的两个分支名由用例给 */
const twoDeciders = (
  id: number,
  sink: object,
  eLabels: [string, string] = ["x", "f"],
) =>
  graphOf(
    id,
    [
      echo("a", "A"),
      echo("c1", "C1"),
      chooser("c", "x", "b"),
      echo("b", "B"),
      echo("x", "X"),
      echo("e1", "E1"),
      chooser("e", ...eLabels),
      echo("f", "F"),
      echo("z", "Z"),
      sink,
    ],
    [
      edge("start", "a"),
      edge("a", "j"),
      edge("start", "c1"),
      edge("c1", "c"),
      branchEdge("c", "x", "x"),
      branchEdge("c", "b", "b"),
      edge("b", "j"),
      edge("start", "e1"),
      edge("e1", "e"),
      branchEdge("e", eLabels[0], "z"),
      branchEdge("e", eLabels[1], "f"),
      edge("f", "j"),
      edge("j", "END"),
      edge("x", "END"),
      edge("z", "END"),
    ],
    { choice: "string" },
  );
/** 菱形：条件节点的两条边各经一个普通节点到汇合点 */
const diamond = (id: number, sink: object) =>
  graphOf(
    id,
    [chooser("c", "b1", "b2"), echo("b1", "B1"), echo("b2", "B2"), sink],
    [
      edge("start", "c"),
      branchEdge("c", "b1", "b1"),
      branchEdge("c", "b2", "b2"),
      edge("b1", "j"),
      edge("b2", "j"),
      edge("j", "END"),
    ],
    { choice: "string" },
  );
/** 两级汇合：q 支 1 跳到 j；q2 支到上游汇合点 k；c 支第 2 跳决定 p1（进 k）还是 x */
const nested = (id: number, sink: object) =>
  graphOf(
    id,
    [
      echo("q", "Q"),
      echo("q2", "Q2"),
      echo("c1", "C1"),
      chooser("c", "x", "p1"),
      echo("p1", "P1"),
      echo("x", "X"),
      join("k", "K+{{nodes.q2.output}}"),
      sink,
    ],
    [
      edge("start", "q"),
      edge("q", "j"),
      edge("start", "q2"),
      edge("q2", "k"),
      edge("start", "c1"),
      edge("c1", "c"),
      branchEdge("c", "p1", "p1"),
      branchEdge("c", "x", "x"),
      edge("p1", "k"),
      edge("k", "j"),
      edge("j", "END"),
      edge("x", "END"),
    ],
    { choice: "string" },
  );
```

「汇合等齐：跳过的节点不触发下游」describe 之后加（用例直接展开）：

```ts
describe("汇合等齐：唤醒（设计 §5.5）", () => {
  it("用例 6：条件分支比另一支晚决定、走了另一边 → 汇合节点被唤醒，执行一次、带着先到的那支", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: lateDecision(41, join("j", "汇总 {{nodes.a2.output}}")),
    });
    expect(result.status).toBe("success");
    // 整次运行的 output 取轨迹里最后一个成功节点；这里「另一边」的 x 与被唤醒的 j
    // 同一步执行，谁后落轨迹看时序——断言汇合节点自己的输出
    expect(result.nodeOutputs.j).toBe("汇总 A");
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
    expect(pushesOf(fixture, "j")).toEqual(["running", "success"]);
    const trace = traceOf(fixture.finishedRuns);
    expect(trace.indexOf(entryOf(trace, "c")!)).toBeLessThan(
      trace.indexOf(entryOf(trace, "j")!),
    );
  });

  it("用例 6b：条件分支晚决定、走了通向汇合点的那边 → 汇合节点跳过后等它跑完，带着两支执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b" },
      graph: lateDecision(42, join("j", "{{nodes.a2.output}}+{{nodes.b.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "A+B" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("Review Focus 1：汇合节点的模板引用了被条件跳过的那一支 → 执行时报模板变量未定义、指名节点", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: lateDecision(43, join("j", "{{nodes.a2.output}}+{{nodes.b.output}}")),
    });
    expect(result.status).toBe("failed");
    expect(fixture.finishEvents[0].error).toMatchObject({
      code: "template_ref_missing",
      formatted: expect.stringMatching(/^node:j /),
    });
    expect(rowsOf(fixture, "j")).toMatchObject([{ status: "failed" }]);
  });

  it("用例 12：分支类节点配了默认值并降级 → 下游汇合节点被唤醒，只按到达的入边执行一次，不误判饿死", async () => {
    const fixture = makeParallelPorts(failingModel);
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b" },
      graph: lateDecision(
        44,
        join("j", "汇总 {{nodes.a2.output}}"),
        { ...degradedBranch("c"), branchOptions: ["b", "x"] },
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "汇总 A" });
    expect(entryOf(traceOf(fixture.finishedRuns), "c")).toMatchObject({
      status: "success",
      fallback: { code: expect.any(String) },
    });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("用例 7：条件边直连汇合点，走了汇合点那边 → 跳过后被这条边触发，执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b" },
      graph: directToJoin(45, join("j", "{{nodes.a2.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "A" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("用例 7：条件边直连汇合点，走了另一边 → 跳过后被唤醒，带着先到的那支执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: directToJoin(46, join("j", "{{nodes.a2.output}}")),
    });
    expect(result.status).toBe("success");
    expect(result.nodeOutputs.j).toBe("A");
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("用例 7：两个决定者都走了别的边 → 汇合点只被唤醒、没有任何上游到达 → 空转：不执行、不留痕、不算饿死，也不把下游带起来", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: bothDirect(47, join("j", "J")),
    });
    expect(result.status).toBe("success");
    expect(rowsOf(fixture, "j")).toEqual([]);
    expect(pushesOf(fixture, "j")).toEqual([]);
    expect(statusOf(traceOf(fixture.finishedRuns), "j")).toBe("skipped");
    expect(rowsOf(fixture, "k")).toEqual([]);
    expect(statusOf(traceOf(fixture.finishedRuns), "k")).toBe("skipped");
  });

  it("用例 8：菱形（两条条件路径互斥）→ 执行一次，只带走到的那条", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b1" },
      graph: diamond(48, join("j", "{{nodes.b1.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "B1" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
    expect(statusOf(traceOf(fixture.finishedRuns), "b2")).toBe("skipped");
  });

  it("用例 9：两个条件节点同一步各判死一条必等入边 → 两次唤醒，汇合节点执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: twoDeciders(49, join("j", "{{nodes.a.output}}")),
    });
    expect(result.status).toBe("success");
    expect(result.nodeOutputs.j).toBe("A");
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("两个条件节点同一步决定、一个照走一个判死 → 汇合节点先被唤醒、因还有必等的入边再跳过，照走的那支到了才执行一次", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "b" },
      graph: twoDeciders(
        50,
        join("j", "{{nodes.a.output}}+{{nodes.b.output}}"),
        ["b", "f"],
      ),
    });
    expect(result).toMatchObject({ status: "success", output: "A+B" });
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });

  it("用例 10：上游汇合点的一支被豁免 → 它先跳过、被唤醒后带着到达的输入执行，下游汇合节点不死等", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult({
      ...baseParams,
      inputs: { choice: "x" },
      graph: nested(51, join("j", "J+{{nodes.q.output}}+{{nodes.k.output}}")),
    });
    expect(result).toMatchObject({ status: "success", output: "J+Q+K+Q2" });
    expect(rowsOf(fixture, "k")).toMatchObject([{ round: 1 }]);
    expect(rowsOf(fixture, "j")).toMatchObject([{ round: 1 }]);
  });
});
```

断言写的是汇合节点自己的输出（`result.nodeOutputs.j`），不是 `result.output`：整次运行的 `output` 取轨迹里最后一个成功节点，而「另一边」的节点（x / z）与被唤醒的汇合节点在同一步并行执行，谁后落轨迹看时序——控制器预跑时 `result.output` 是 `"X"` / `"Z"`。

- [ ] **步骤 2：跑它，确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 11 条新用例里 6 条红——用例 6、Review Focus 1、用例 12、用例 7（走了另一边）、用例 9、用例 10：汇合节点被跳过后没人唤醒，运行按成功收尾（饿死的兜底在任务 7），红在汇合节点没执行上——用例 6 / 用例 7（走了另一边）/ 用例 9：`result.nodeOutputs.j` 是 `undefined`；用例 12 / 用例 10：`result.output` 是别的节点的输出（`""` / `"X"`）；Review Focus 1 红在 `result.status`，实际是 `"success"`。（控制器在实现前的代码上预跑过：恰好这 6 条红；套上步骤 3 的代码后 43 条全过。）其余 5 条（用例 6b、用例 7 走汇合点那边、用例 7 两个决定者都走别的边、用例 8、「一个照走一个判死」）不依赖唤醒，闸门在座就绿——它们守的是「不该唤醒的地方别多执行」。

- [ ] **步骤 3：实现**

`graph-compiler.ts`：

1. import（prettier 会折成多行）：`import { ranOnLastTrigger, reachableFrom, wakeKey, wakesJoin, waitingJoinIds } from "./graph-join";`
2. `assembleGraph` 上方加两个函数，把 `addBranchEdges` 里条件边的 `pathMap` 拼装与路由函数挪进去（路由函数开头那行「来源这次没真执行就不往下走」带过来，判定用 `ranOnLastTrigger`；`waitsForAll` 是编译期的常量，提到路由函数外面算一次——任务 5 评审留下的小账）：

```ts
/** 条件边的 pathMap：路由值 → 目标，外加从这个节点可达的等齐汇合点的
 *  唤醒键（设计 §5.5）——它的决定判死了汇合点的必等入边时，路由函数把
 *  唤醒键一并返回 */
function branchTargetsOf(
  json: GraphJson,
  from: string,
  mapping: Record<string, string>,
) {
  const pathMap: Record<string, string> = { [ROUTE_FALLBACK]: END };
  for (const [value, to] of Object.entries(mapping)) {
    pathMap[value] = toDestination(to);
  }
  const wakeable = waitingJoinIds(json).filter((id) => {
    if (!reachableFrom(json, from).has(id)) return false;
    const key = wakeKey(id);
    // 分支值撞了唤醒键名：让位给用户的分支——这个汇合点本次不唤醒
    if (pathMap[key] === undefined) pathMap[key] = id;
    return pathMap[key] === id;
  });
  return { pathMap, wakeable };
}

/** 条件边的路由函数：返回路由值对应的键；这次决定判死了某个等齐汇合点
 *  的必等入边时，连同它的唤醒键一起返回（同一条条件边走向多个目标）。
 *  `nodeRoutes` 里没有或未映射（含运行期脏值）回落 __fallback__→END：
 *  LangGraph 对 pathMap 查不到的返回值按「不存在节点名」报错会炸整图。
 *  没有可唤醒的汇合节点时照旧只返回单个值 */
function branchRouter(
  json: GraphJson,
  from: string,
  pathMap: Record<string, string>,
  wakeable: string[],
) {
  const gated = waitsForAll(json, from);
  return (state: GraphRunState): string | string[] => {
    if (gated && !ranOnLastTrigger(state, from)) return [];
    const route = state.nodeRoutes?.[from] ?? ROUTE_FALLBACK;
    const key = pathMap[route] !== undefined ? route : ROUTE_FALLBACK;
    // 这次决定本来就走向那个汇合节点时不必再带唤醒键（同一个目标只列一次）
    const wakes = wakeable.filter(
      (id) => id !== pathMap[key] && wakesJoin(json, state, from, id),
    );
    return wakes.length === 0 ? key : [key, ...wakes.map(wakeKey)];
  };
}
```

3. `addBranchEdges` 的条件边循环改成：

```ts
  for (const { from, mapping } of buildEdgePlan(json).conditional) {
    const { pathMap, wakeable } = branchTargetsOf(json, from, mapping);
    graph.addConditionalEdges(
      from,
      branchRouter(json, from, pathMap, wakeable),
      pathMap,
    );
  }
```

（两处注释随之挪动：`addBranchEdges` 文档注释里那段「`nodeRoutes` 里没有或未映射…」已经在 `branchRouter` 的文档注释里，原处删掉、只留第一句；路由函数里「来源勾了等齐…」那一行注释删掉，`branchRouter` 里对应的那行不加注释——函数头的文档注释不计行数，函数体里的注释计。）

- [ ] **步骤 4：跑它，确认绿**

Run: 同步骤 2
Expected: 全部通过（任务 5 之后 32 条 + 11 = 43）。

- [ ] **步骤 5：验证**

Run: `npm --prefix packages/tianshu-core run build`；根 `npm run typecheck`；`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph`（路径过滤是子串匹配：`graph-join`、编译层与执行核的测试文件全在里面）全过；桌面 `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-compiler.test.ts tests/ai/graph-executor.test.ts` 全过（其中 `graph-compiler.test.ts` 有直接调 `compileStateGraph`、按 route 分支的用例——路由函数在「没有可唤醒的汇合节点」时必须仍返回单个值）；行数：`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines-all.cjs packages/tianshu-core/src/graph-compiler.ts`——`addBranchEdges`、`branchTargetsOf` / `branchRouter` 都不超过 20；prettier + eslint。

- [ ] **步骤 6：提交**

```bash
git add packages/tianshu-core/src/graph-compiler.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts
git commit -m "feat(graph): 条件边的唤醒——决定判死了等齐汇合点的必等入边时，把汇合节点一并放进路由结果"
```

---

### Task 7: 兜底（饿死判失败）与挂起续跑

正常跑完却还有等齐节点「跳过过、没被处理」，说明判定有漏洞——不按成功收尾，判 `join_starved` 失败（设计 §5.6）。挂起路径不做这项检查，用审批图挂起再续跑钉住计数留在检查点里（用例 17）。

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（`runGraph` 成功路径；新函数 `traceStarved` / `finishStarvedJoins`）
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`、`packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts`

**Interfaces:**
- Consumes: 任务 3 的 `starvedJoins`；`node-support.ts` 的 `traceFailure` / `GraphNodeFailure` / `finishRun` / `FinishParams`（executor.ts 里还没 import 的补上）；executor.ts 里已有的 `appendSkippedEntries` / `nodeOutputsOf`。
- Produces: 运行错误 `{ code: "join_starved", message }`（图级，不带节点归属；正文点名列出全部饿死的节点）。

- [ ] **步骤 1：写失败的测试（饿死兜底）**

`executor-parallel.test.ts`：

1. import 补 `type GraphRunState`（`from "../graph-compiler"`）与 `defaultDeps`、`type GraphExecutorDeps`（`from "./node-support"`）。
2. 文件级辅助函数加在 `fanIn` 之后：

```ts
/** 让运行「看起来」饿死了一次：把编译产物的 invoke 包一层，在返回的终态上把
 *  某个等齐节点的「在等」次数抬到 9。真实图里凑不出稳定复现的饿死——它是
 *  判定有漏洞时的兜底，闸门与唤醒各自的用例在前面 */
function starvedState(joinId: string): GraphExecutorDeps {
  return {
    ...defaultDeps,
    compileStateGraph: (json, handlers, opts) => {
      const compiled = defaultDeps.compileStateGraph(json, handlers, opts);
      const invoke = compiled.graph.invoke.bind(compiled.graph);
      return {
        ...compiled,
        graph: {
          invoke: async (...args: Parameters<typeof invoke>) => {
            const state = (await invoke(...args)) as GraphRunState;
            return { ...state, joinWait: { ...state.joinWait, [joinId]: 9 } };
          },
        } as unknown as typeof compiled.graph,
      };
    },
  };
}
```

3. 「汇合等齐：唤醒（设计 §5.5）」describe 之后加：

```ts
describe("汇合等齐：兜底（设计 §5.6）", () => {
  it("用例 13：汇合节点跳过后一直没被处理 → 运行按失败收尾：join_starved，trace 上它是 failed，运行错误点名列出它", async () => {
    const fixture = makeParallelPorts();
    installGraphExecutor(fixture.ports);
    const result = await runGraphToResult(
      { ...baseParams, graph: fanIn(52, join("j", "J")) },
      starvedState("j"),
    );
    expect(result).toMatchObject({ status: "failed", output: "" });
    expect(fixture.finishedRuns[0]).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/^join_starved: .*j/),
    });
    expect(fixture.finishEvents[0].error).toMatchObject({
      code: "join_starved",
      formatted: expect.stringContaining("j"),
    });
    const trace = traceOf(fixture.finishedRuns);
    expect(trace[trace.length - 1]).toMatchObject({
      id: "j",
      status: "failed",
      error: { code: "join_starved" },
    });
    expect(result.nodeOutputs).toMatchObject({ p: "P", r3: "R" });
  });

  it("Review Focus 4：一条支路失败中止了运行 → 没执行的汇合节点不判饿死，运行错误仍是那个节点的", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const fixture = makeParallelPorts(fakeModel, behindGate(gate));
    installGraphExecutor(fixture.ports);
    const run = runGraphToResult({
      ...baseParams,
      graph: graphOf(
        53,
        [echo("a", "A"), http("fast"), slowNode("slow"), join("j", "汇总")],
        [
          edge("start", "a"),
          edge("a", "fast"),
          edge("a", "slow"),
          edge("fast", "j"),
          edge("slow", "j"),
          edge("j", "END"),
        ],
      ),
    });
    await pushedWith(fixture.pushes, "fast", "failed");
    gate.resolve();
    const result = await run;
    expect(result.status).toBe("failed");
    expect(fixture.finishEvents[0].error?.code).toBe("http_request_failed");
    expect(rowsOf(fixture, "j")).toEqual([]);
    expect(pushesOf(fixture, "j")).toEqual([]);
  });
});
```

- [ ] **步骤 2：跑它，确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 用例 13 红在 `result.status`（实际 `"success"`）。Review Focus 4 走的是失败收尾那条路，兜底还没加就绿——它守的是「节点失败中止的运行不被兜底改写」。（控制器在实现前的代码上预跑过：只有用例 13 红；套上步骤 3 的代码后 45 条全过。）

- [ ] **步骤 3：实现**

`executor.ts`：import `starvedJoins`（`from "../graph-join"`）；`settleInflight` 上方加两个函数：

```ts
/** 饿死的汇合节点在 trace 上记 failed；返回运行错误的正文（点名列出全部节点） */
function traceStarved(
  json: GraphJson,
  ctx: NodeContext,
  starved: string[],
): string {
  const message = `汇合节点等不到上游、也没有被触发执行: ${starved.join(", ")}`;
  for (const id of starved) {
    const node = json.nodes.find((candidate) => candidate.id === id);
    if (node) {
      ctx.trace.push(
        traceFailure(
          node,
          Date.now(),
          new GraphNodeFailure(id, "join_starved", message),
        ),
      );
    }
  }
  return message;
}

/** 饿死兜底（设计 §5.6）：正常跑完却还有「跳过过、没被处理」的等齐节点，
 *  说明判定有漏洞。不按成功收尾——补 skipped、这些节点记 failed、运行落
 *  failed。没有饿死的节点返回 null（照常成功收尾） */
async function finishStarvedJoins(
  json: GraphJson,
  ctx: NodeContext,
  result: unknown,
  base: Omit<FinishParams, "status">,
  runId: number,
): Promise<GraphRunResult | null> {
  const starved = starvedJoins(json, result as GraphRunState);
  if (starved.length === 0) return null;
  const message = traceStarved(json, ctx, starved);
  appendSkippedEntries(json, ctx.trace);
  const error = { code: "join_starved", message };
  await finishRun({ ...base, status: "failed", error });
  return {
    status: "failed",
    output: "",
    nodeOutputs: nodeOutputsOf(result),
    runId,
  };
}
```

`runGraph` 成功路径里，紧跟 `if (interruptHit) {…}` 之后的那句 `appendSkippedEntries(json, ctx.trace);` 之前插：

```ts
    // 饿死兜底（设计 §5.6）：只查正常跑完的运行，挂起路径上面已经返回
    const starved = await finishStarvedJoins(json, ctx, result, base, runId);
    if (starved !== null) return starved;
```

- [ ] **步骤 4：跑它，确认绿**

Run: 同步骤 2
Expected: 全部通过（任务 6 之后 43 条 + 2 = 45）。

- [ ] **步骤 5：写挂起续跑的用例（守现状）**

`executor-interrupt.test.ts` 的 `approveGraph` 之后加：

```ts
/** 汇合 × 审批：fast（1 跳）与审批节点的 true 分支都连到等齐的 j——审批
 *  挂起期间 j 在等（用例 17） */
const joinApproveGraph: GraphRow = {
  id: 6,
  userId: 1,
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: {},
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: [] },
      {
        id: "fast",
        name: "快",
        kind: "llm",
        modelId: 1,
        prompt: "快",
        tools: false,
        outputMode: "text",
      },
      {
        id: "p1",
        name: "一",
        kind: "llm",
        modelId: 1,
        prompt: "一",
        tools: false,
        outputMode: "text",
      },
      {
        id: "p2",
        name: "二",
        kind: "llm",
        modelId: 1,
        prompt: "二",
        tools: false,
        outputMode: "text",
      },
      { id: "gate", name: "审批", kind: "approve", summary: "继续？" },
      {
        id: "j",
        name: "汇总",
        kind: "merge",
        template: "{{nodes.fast.output}}+{{nodes.gate.output}}",
        waitForAll: true,
      },
    ],
    edges: [
      { from: "start", to: "fast" },
      { from: "start", to: "p1" },
      { from: "p1", to: "p2" },
      { from: "p2", to: "gate" },
      { from: "fast", to: "j" },
      { from: "gate", to: "j", condition: { type: "branch", value: "true" } },
      { from: "gate", to: "END", condition: { type: "branch", value: "false" } },
      { from: "j", to: "END" },
    ],
  }),
};
```

文件末尾加：

```ts
describe("汇合等齐 × 挂起续跑（用例 17）", () => {
  const threadConfig = {
    configurable: { thread_id: `graph-${joinApproveGraph.id}-run-9` },
  };
  const channels = async (saver: MemorySaver) =>
    (await saver.getTuple(threadConfig))!.checkpoint
      .channel_values as Record<string, unknown>;
  /** 续跑用的装配：同一个 saver、不调模型（审批节点不走模型） */
  const resumeInstall = (
    fixture: ReturnType<typeof makeInterruptPorts>,
    saver: MemorySaver,
  ) =>
    installGraphExecutor({
      ...fixture.ports,
      graphCompileOptions: () => ({ checkpointer: saver }),
    });

  /** 跑到审批挂起：返回夹具与 saver（三个 llm 节点各调一次模型） */
  async function runJoinToInterrupted() {
    const fixture = makeInterruptPorts();
    const { model } = scriptedModel([
      { ok: true, content: "x" },
      { ok: true, content: "x" },
      { ok: true, content: "x" },
    ]);
    const saver = new MemorySaver();
    installGraphExecutor({
      ...fixture.ports,
      createChatModel: () => model as unknown as BaseChatModel,
      graphCompileOptions: () => ({ checkpointer: saver }),
    });
    const status = await executeGraphRun({
      ...baseParams,
      graph: joinApproveGraph,
      inputs: {},
      attempt: 1,
    });
    expect(status).toBe("interrupted");
    return { fixture, saver };
  }

  it("用例 17：审批挂起期间汇合节点在等；决议通过后续跑，它执行一次、带着先到的那支，计数留在检查点里", async () => {
    const { fixture, saver } = await runJoinToInterrupted();
    expect(await channels(saver)).toMatchObject({ joinWait: { j: 1 } });
    resumeInstall(fixture, saver);
    const status = await executeGraphRun({
      ...baseParams,
      graph: joinApproveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: 9,
      resumePayload: true,
    });
    expect(status).toBe("success");
    expect(fixture.finishedRuns[1]).toMatchObject({
      runId: 10,
      status: "success",
    });
    const trace = JSON.parse(
      fixture.finishedRuns[1].graphTrace,
    ) as TraceEntry[];
    expect(
      trace
        .filter((e) => e.inheritedRunId === undefined)
        .map((e) => [e.id, e.status, e.outputPreview]),
    ).toEqual([
      ["gate", "success", "true"],
      ["j", "success", "x+true"],
    ]);
    expect(await channels(saver)).toMatchObject({
      joinWait: { j: 1 },
      joinHandled: { j: 1 },
    });
  });

  it("Review Focus 5：升级前挂起的检查点没有等齐计数 → 续跑照常成功，汇合节点不判饿死", async () => {
    const { fixture, saver } = await runJoinToInterrupted();
    // 模拟升级前落盘的检查点：那时还没有这两个通道
    const tuple = (await saver.getTuple(threadConfig))!;
    const values = tuple.checkpoint.channel_values as Record<string, unknown>;
    delete values.joinWait;
    delete values.joinHandled;
    await saver.put(threadConfig, tuple.checkpoint, tuple.metadata);
    resumeInstall(fixture, saver);
    const status = await executeGraphRun({
      ...baseParams,
      graph: joinApproveGraph,
      inputs: {},
      attempt: 1,
      resumeFromRunId: 9,
      resumePayload: true,
    });
    expect(status).toBe("success");
    expect(fixture.finishedRuns[1]).toMatchObject({ status: "success" });
    expect(await channels(saver)).toMatchObject({ joinHandled: { j: 0 } });
  });
});
```

- [ ] **步骤 6：跑它，确认绿；做一次变异检查**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts`
Expected: 16 + 2 = 18 条全过——这两条守的是前面的任务已经做出来的行为（闸门、审批条件边直连汇合点、旧检查点的缺省值），加进来就绿（控制器预跑过：当前代码上就是 18 条全过）。变异检查：临时把 `gateUpdate` 里跳过那一支的返回值改成 `{}`，用例 17 必须红在 `joinWait: { j: 1 }`（证明它看得到闸门）；改回来再跑一遍确认绿，报告里写明两次的结果。

- [ ] **步骤 7：验证**

Run: `npm --prefix packages/tianshu-core run build`；根 `npm run typecheck`；`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json`；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor` 全过；`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines-all.cjs packages/tianshu-core/src/graph-executor/executor.ts` 里 `traceStarved` / `finishStarvedJoins` 都是恰 20 行——正好压在上限上（已用探针预编译并量过），不要再长；函数体里的注释与多行对象字面量都计行；prettier + eslint。

- [ ] **步骤 8：提交**

```bash
git add packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts packages/tianshu-core/src/graph-executor/executor-interrupt.test.ts
git commit -m "feat(graph): 汇合节点等不到上游也没被触发执行时按失败收尾——join_starved；挂起续跑带着等齐计数"
```

---

### Task 8: 清欠——第一批留下的测试欠账与两处小改

第一批终审与任务评审留下的几条小账，落在这一批拥有的代码上。除了监听器那一条，其余是钉住现有行为的用例（加进来就绿）与不改行为的小整理——报告里逐条写明哪条红过、哪条一进来就绿。

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/executor.ts`（`settleInflight` / `aborted`、`recordOutput` 的注释）
- Modify: `packages/tianshu-core/src/graph-executor/node-degrade.ts`（`popOwnFailure`）
- Modify: `packages/tianshu-core/src/graph-schema.ts`（两处注释、`validateGraph` 抽出环上校验）
- Modify: `packages/tianshu-core/src/graph-join.ts`（`hasRun`、必等去重、抽出共用的闭包遍历）
- Test: `packages/tianshu-core/src/graph-join.test.ts`
- Test: `packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`、`apps/tianshu-desktop/tests/ai/graph-hybrid.test.ts`、`apps/tianshu-desktop/tests/ai/graph-schema.test.ts`

**Interfaces:**
- Produces: `aborted(signal: AbortSignal): { promise: Promise<void>; dispose: () => void }`（executor.ts 内部）。

- [ ] **步骤 1：先写会红的那一条（中止信号上的监听器）**

`executor-parallel.test.ts`：

1. `makeParallelPorts` 的返回值多一项 `timeline`：`const timeline: string[] = []`；`pushNodeStatus` 里 `pushes.push(payload)` 之后 `timeline.push(`node:${payload.nodeId}:${payload.status}`)`；`publishRunFinished` 里 `finishEvents.push(payload)` 之后 `timeline.push(`run:${payload.status}`)`；返回对象带上 `timeline`。
2. import `getEventListeners`（`from "node:events"`）。
3. 「失败收尾」describe 的用例 24：解构里多取 `timeline`；删掉 `await sleep(20);` 与 `expect(finishedRuns).toHaveLength(0);`；在 `expect(result.status).toBe("failed");` 之后加两行：

```ts
    // 收尾在慢支路之后：时间线上它的 success 先于运行的 failed
    expect(timeline.indexOf("node:slow:success")).toBeLessThan(
      timeline.indexOf("run:failed"),
    );
```

4. 同一 describe 末尾加：

```ts
  it("等在途节点结束后，运行的中止信号上不留监听器", async () => {
    vi.stubGlobal("fetch", failingFetch());
    const gate = deferred();
    const { ports, pushes } = makeParallelPorts(
      fakeModel,
      behindGate(gate),
    );
    installGraphExecutor(ports);
    const controller = new AbortController();
    const run = runGraphToResult({
      ...baseParams,
      abort: controller.signal,
      graph: forkGraph(54),
    });
    await pushedWith(pushes, "fast", "failed");
    gate.resolve();
    expect((await run).status).toBe("failed");
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });
```

- [ ] **步骤 2：跑它，确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`
Expected: 「等在途节点结束后…」红在监听器个数（实际 1：`aborted()` 在信号上挂了 `{ once: true }` 的监听，等到节点结束也不摘）。用例 24 的新断言在实现前就过（行为已经在）。

- [ ] **步骤 3：实现**

`executor.ts` 的 `settleInflight` 与 `aborted` 换成：

```ts
/** 等在途节点结束（设计 §6.4）：不设等待上限——每个节点有自己的超时；
 *  运行被中止时不再等，用户随时可以中断。等完把中止信号的监听摘掉 */
async function settleInflight(ctx: NodeContext): Promise<void> {
  if (ctx.inflight.size === 0) return;
  const wait = aborted(ctx.abort);
  try {
    await Promise.race([Promise.allSettled([...ctx.inflight]), wait.promise]);
  } finally {
    wait.dispose();
  }
}

/** 等信号的中止。dispose 摘掉监听——用完即摘，不在信号上留监听器 */
function aborted(signal: AbortSignal): {
  promise: Promise<void>;
  dispose: () => void;
} {
  let dispose = () => {};
  const promise = new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => resolve();
    signal.addEventListener("abort", onAbort, { once: true });
    dispose = () => signal.removeEventListener("abort", onAbort);
  });
  return { promise, dispose };
}
```

- [ ] **步骤 4：跑它，确认绿**

Run: 同步骤 2
Expected: 全部通过（45 + 1 = 46）。

- [ ] **步骤 5：提交监听器这一处**

```bash
git add packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts
git commit -m "fix(graph): 等在途节点结束后摘掉运行中止信号上的监听器；用例 24 改用时间线断言"
```

- [ ] **步骤 6：其余欠账（逐条改、每改一条跑一次文件）**

前五条在 `executor-parallel.test.ts`：

1. 「配置类错误同样降级」第一行加 `vi.stubGlobal("fetch", failingFetch());`——URL 里的模板渲染失败在 fetch 之前，打桩是保证这条用例永远不会靠一次真网络请求通过。
2. 用例 18 的 `reqRows[0]` 断言里加 `input: "GET https://93.184.216.1/x"`（改写成的成功行带回失败时的输入）。
3. 「失败转降级」describe 末尾加：

```ts
  /** 改写沿用失败那一刻的开始时间与输入（定位标记是来源），不是改写时的 */
  it("失败行改写成成功行：沿用失败那一刻的开始时间与输入，不是改写时的", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await sleep(15);
        throw new Error("ECONNREFUSED");
      }),
    );
    const { ports } = makeParallelPorts();
    const written: Array<Record<string, unknown>> = [];
    const upsert = ports.upsertNodeRecord;
    ports.upsertNodeRecord = async (data) => {
      written.push({ ...data });
      return upsert(data);
    };
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: chain(
        28,
        http("req", { onError: "defaultValue", errorOutput: "兜底" }),
      ),
    });
    expect(status).toBe("success");
    expect(written.map((row) => row.status)).toEqual(["failed", "success"]);
    expect(written[1]).toMatchObject({
      startedAt: written[0].startedAt,
      round: 1,
      input: written[0].input,
    });
    expect(written[1].durationMs as number).toBeGreaterThanOrEqual(15);
  });
```

4. 「失败转降级」describe 里，现有环图用例（带 `fallback: "done"` 的那条）之后加下面这条；`countingFetch` 是文件级的，放 `failingFetch` 之后：

```ts
/** 按路径分流的 fetch：/bad 恒失败；/tick 每调一次返回递增的序号 */
const countingFetch = () => {
  let ticks = 0;
  return vi.fn(async (url: string) => {
    if (String(url).includes("/bad")) throw new Error("ECONNREFUSED");
    ticks += 1;
    return { ok: true, text: async () => String(ticks) } as Response;
  });
};
```

```ts
  /** 环：bad → tick → check（tick 的输出是 "2" 才出口，否则经兜底回 bad）——
   *  bad 两轮都失败、都降级 */
  it("环图：同一个节点两轮都降级 → 两轮各一行、都是带 fallback 的成功行，trace 两条都带 fallback", async () => {
    vi.stubGlobal("fetch", countingFetch());
    const { ports, finishedRuns, rows } = makeParallelPorts();
    installGraphExecutor(ports);
    const status = await executeGraphRun({
      ...baseParams,
      graph: graphOf(
        55,
        [
          http("bad", {
            url: "https://93.184.216.1/bad",
            onError: "defaultValue",
            errorOutput: "兜底",
          }),
          http("tick", { url: "https://93.184.216.1/tick" }),
          { ...condition("check", "tick", "2"), fallback: "bad" },
        ],
        [
          edge("start", "bad"),
          edge("bad", "tick"),
          edge("tick", "check"),
          branchEdge("check", "yes", "END"),
          branchEdge("check", "bad", "bad"),
        ],
      ),
    });
    expect(status).toBe("success");
    const badEntries = traceOf(finishedRuns).filter((e) => e.id === "bad");
    expect(badEntries.map((e) => e.status)).toEqual(["success", "success"]);
    expect(badEntries.map((e) => e.fallback?.code)).toEqual([
      "http_request_failed",
      "http_request_failed",
    ]);
    const badRows = rows().filter((row) => row.nodeId === "bad");
    expect(badRows.map((row) => row.round)).toEqual([1, 2]);
    expect(badRows.map((row) => [row.status, row.errorJson])).toEqual([
      ["success", null],
      ["success", null],
    ]);
    expect(
      badRows.every((row) =>
        String(row.fallbackJson).includes("http_request_failed"),
      ),
    ).toBe(true);
  });
```

5. `deferred()`：`new Promise<never>(…)` 改成 `new Promise<void>(…)`（类型标注错了——`resolve` 不带参数，`Promise<never>` 下是 TS2794）。测试文件不过任何 tsc，这条没有可跑的门；改法是确定的。

后五条：

6. 桌面 `apps/tianshu-desktop/tests/ai/graph-hybrid.test.ts` 两处手搭的 `NodeContext`（`makeCtx` 与另一个内联的对象字面量，都带 `modelCache: new Map()`）各补五个必填字段：`graphId: 0`、`monitorUserId: null`、`failureMarks: new Map()`、`inflight: new Set()`、`nodeOutputs: {}`。
7. `node-degrade.ts` 的 `popOwnFailure`：返回值没人读，改成不返回（`void`），注释里的「并返回」「找不到返回 undefined」去掉。
8. `executor.ts` 的 `recordOutput` 上方注释补两句：失败路径的 `nodeOutputs` 与成功路径不对称——只收正常返回（含降级）的节点、只记字符串输出、同一节点再次返回时后一次覆盖前一次、从不清除；成功路径取的是终态 state 的全量。保持这样：失败路径拿不到终态，够用。

最后两条是任务 2 评审留下的：

9. `packages/tianshu-core/src/graph-schema.ts`：`nodeBase` 的头注释补上 `waitForAll`；`waitForAll` 字段注释里的指针「§5」改成「§6.1；缺省关闭、按节点打开见 §9 裁定 1」；`validateGraph` 里任务 2 加的那段环上校验循环原样抽成一个模块私有函数 `pushJoinOnCycleIssues(nodes, edges, issues)`（那个函数本来就一百三十多行，别让它再长——只搬代码，不改逻辑）。
10. 桌面 `apps/tianshu-desktop/tests/ai/graph-schema.test.ts` 的 `waitForAll` describe 里加一条（自环在第一次出栈时就命中；这条用例钉住的是行为——能抓到「把起点预放进 seen」这类改法。执行期订正：原写「靠先判再入 seen 的检查顺序」不准）：

```ts
  it("自环也算在环上", () => {
    const selfLoop = validateGraph(
      base([startNode, joinNode("a")], [{ from: "a", to: "a" }]),
    );
    expect(selfLoop).toEqual({
      ok: false,
      issues: [{ code: "waitForAllOnCycle", params: { nodeId: "a" } }],
    });
  });
```

最后是任务 3 评审留下的（`graph-join.ts` 与它的单测）：

11. `hasRun` 改成只认自有属性：`return Object.prototype.hasOwnProperty.call(state.nodes, id);`——节点 id 的正则放行 `constructor` 这类原型键名，`in` 会把它误判成执行过。`hasRun` 那条单测补一句 `expect(hasRun(stateOf([]), "constructor")).toBe(false);`。
12. `joinInbound` 的必等来源去重（推入前判一下不在里面）：同一个来源以两个分支值连到汇合点时，必等的是「这个来源」，不是两条边。
13. 两份同构的深度优先遍历抽成一个带「这条边通不通」回调的模块私有闭包函数，`reachableFrom` 与 `liveNodes` 共用（CLAUDE.md：重复两次及以上要抽函数）。口径写进各自的注释：`reachableFrom` 的返回集不含起点自身——除非有边绕回它（起点在环上时会经回边进集合；消费方只拿它判汇合节点在不在集合里，而汇合节点不会在环上）；`liveNodes` 的返回集含入口节点（它是闭包的种子），消费方判必等时 `start` 的入边先按到达处理——设计说「start 不参与还可能运行的判定」指的是这一层。
14. 单测补钉（`graph-join.test.ts`）：
    - 文件级加一张条件边直连汇合点的图 `direct`：节点是 `start`、`c`（两个分支 b / x 的条件节点，照 `diamond` 里 c 的写法）、`llm("j", { waitForAll: true })`；边是 `start → c`、`c → j`（条件 b）、`c → j`（条件 x）、`j → END`。新用例「条件边直连汇合点：来源没跑时算必等（同一个来源只算一次）；跑了之后走了哪条边，哪条算到达」：
      - `joinInbound(direct, stateOf([]), "j")` → `{ pending: ["c"], arrived: 0 }`
      - `joinInbound(direct, stateOf(["c"], "b"), "j")` → `{ pending: [], arrived: 1 }`
      - `joinInbound(direct, stateOf(["c"], "x"), "j")` → `{ pending: [], arrived: 1 }`
    - `wakesJoin` 加一条「决定者自己就是汇合点的直接上游 → 决定前把它算作未执行，判死的是它那条」：`expect(wakesJoin(fan, stateOf(["a2"]), "a2", "j")).toBe(true);`
    - `starvedJoins` 加一条「没有等齐计数时不列」：`expect(starvedJoins(diamond, stateOf([]))).toEqual([]);`
    - 新 describe「`reachableFrom` / `wakeKey` / `waitingJoinIds`」两条：「可达集沿条件边也算通、不含起点自身」（`reachableFrom(diamond, "c")` 是 `new Set(["b", "x", "j"])`，`reachableFrom(diamond, "j")` 是空集——j 只连 END。x 不是叶子（x → j），`reachableFrom(diamond, "x")` 是 `new Set(["j"])`）与「唤醒键带保留前缀；只列勾了等齐的节点」（`wakeKey("j")` 是 `"__wake__:j"`；`waitingJoinIds(diamond)` 与 `waitingJoinIds(fan)` 都是 `["j"]`）。
15. 用例名订正：`joinInbound` 那条「deciding 指定时，正在决定的节点自己也算必等（决定前的比较）」实际钉的是「deciding 的条件边全算通、两边都是必等」（c 不是 j 的入边来源，不在必等里）——名字改成这个意思。

最后是任务 7 评审留下的（`executor.ts` 与它的测试）：

16. `traceStarved` 里的 `if (node)` 是死守卫——`starved` 的 id 都来自 `waitingJoinIds(json)`，`find` 必中。换成 `if (node === undefined) continue;`，把 `ctx.trace.push(…)` 从 `if` 块里提出来一层（行为不变；函数从 20 行降下来，留出余量）。错误码 `"join_starved"` 在 `traceStarved` 与 `finishStarvedJoins` 里各写了一遍——收成一个模块常量（`const JOIN_STARVED = "join_starved";`，放在这两个函数上方），两处共用，trace 条目与运行错误的码不会漂。
17. 「汇合等齐：兜底（设计 §5.6）」describe 里 Review Focus 4 的末尾加三行（控制器预跑过，当前行为下就绿）：`const trace = traceOf(fixture.finishedRuns);`、`expect(trace.some((e) => e.error?.code === "join_starved")).toBe(false);`、`expect(statusOf(trace, "j")).toBe("skipped");`——节点失败中止的运行里没有被兜底改写出来的条目，没被触发的汇合节点是一条 skipped。
- [ ] **步骤 7：跑这三个文件**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`；`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-hybrid.test.ts`
Expected: 46 + 2（沿用开始时间、两轮都降级）= 48 条全过；hybrid 全过；`npx vitest run tests/ai/graph-schema.test.ts` → 52 条全过（51 + 自环）；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-join.test.ts` → 24 条全过（16 + 3 + 5）。**「两轮都降级」如果红，先别改用例**——按实现里的根因查（定位标记 `failureMarks` 按节点 id 存，第二轮的失败行要覆盖到第 2 轮那一行），在报告里写明。

- [ ] **步骤 8：验证**

Run: `npm --prefix packages/tianshu-core run build`；根 `npm run typecheck`；`npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor` 全过；`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines-all.cjs packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/node-degrade.ts packages/tianshu-core/src/graph-join.ts packages/tianshu-core/src/graph-schema.ts` 里本任务动过的函数都不超过 20；prettier + eslint。

- [ ] **步骤 9：提交其余欠账**

```bash
git add packages/tianshu-core/src/graph-executor/executor.ts packages/tianshu-core/src/graph-executor/node-degrade.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts packages/tianshu-core/src/graph-schema.ts packages/tianshu-core/src/graph-join.ts packages/tianshu-core/src/graph-join.test.ts apps/tianshu-desktop/tests/ai/graph-hybrid.test.ts apps/tianshu-desktop/tests/ai/graph-schema.test.ts
git commit -m "test(graph): 清第一批留下的测试欠账——环里两轮都降级、改写沿用失败行的开始时间、桌面 hybrid 测试补齐 ctx 字段"
```

---

### Task 9: 注释、文档与收尾验证

执行核改完要订正过时的注释与设计笔记，补用户面的更新日志，跑整批的验证。

**Files:**
- Modify: `packages/tianshu-core/src/graph-executor/node-handlers/llm.ts`、`packages/tianshu-core/src/graph-executor/node-support.ts`、`packages/tianshu-core/src/graph-compiler.ts`（注释与空行）、`packages/tianshu-core/src/graph-join.ts`（`hasRun` 的注释）、`packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`（用例 24 补一句断言）
- Modify: `docs/design/workflow-graphs.md`、`docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`、`docs/update-log.md`、`docs/architecture/complexity-budget.md`

- [ ] **步骤 1：过时注释**

1. `node-handlers/llm.ts` 的 `runToolNode` 上方：「AIMessage 经 extractBranchLabel 解标签写 state.route」改成「AIMessage 经 extractBranchLabel 解标签、返回 `route`，由编译层记进 `nodeRoutes`」。
2. `node-support.ts` 文件头：「被 ≥2 个节点域或编排层共用——单份于此，node-handlers/* 与 executor.ts 单向引用（无环）」改成：「被 ≥2 个节点域或编排层共用——单份于此，node-handlers/* 与 executor.ts 都从这里取。引用是双向的：本文件取 executor.ts 的 `graphExecutor` / `runGraphToResult`，executor.ts 取这里的一切，中间还有 node-degrade.ts——靠函数声明提升与晚调用化解，不在模块顶层调用对方」。


任务 5 评审留下的（`packages/tianshu-core/src/graph-compiler.ts`）：

- 文件头注释里的「API 以 @langchain/langgraph@1.4.18 d.ts 为准」改成「@langchain/langgraph@1.6.0 d.ts 为准」（现在装的就是 1.6.0，出边设防与 `graphBuilderOf` 的注释都按它写的）。
- `graphBuilderOf`、`type GraphBuilder`、`outKey`、`waitsForAll` 四个顶层声明之间补空行（现在挤在一起）。

任务 5 修复轮的复审留下的（`packages/tianshu-core/src/graph-join.ts`）：

- `hasRun` 上方的注释有半句过期（「编译层据此决定等齐节点的出边放行与否（任务 5）」：出边放行与条件边路由现在先过 `ranOnLastTrigger`）。整段改成：「节点是否执行过（状态里有它的自有记录——只认自有属性：节点 id 的正则放行 `constructor` 这类原型键名，`in` 会把它误判成执行过）。编译层不直接用它：出边放行与条件边路由先过 `ranOnLastTrigger`（它先判执行过没有）」。后半句（只认自有属性的原因）是任务 8 加的，别弄丢。

任务 6 评审留下的（`packages/tianshu-core/src/graph-compiler.ts`）：

- 文件头的设计注记只写了「勾了等齐的节点出边改成条件边」，没提「条件边登记唤醒键」——补一行（设计 §5.5：从这个节点可达的等齐汇合点，它的决定判死必等入边时由这条条件边一并触发）。
- `branchTargetsOf` 里 `reachableFrom(json, from)` 写在 `filter` 回调里、每个汇合点重算一次：提到 `filter` 外面算一次（`const reachable = reachableFrom(json, from);`，回调里改成 `reachable.has(id)`）。行为不变，函数仍是 19 行；步骤 4 的全量测试覆盖。

任务 8 评审留下的（`packages/tianshu-core/src/graph-executor/executor-parallel.test.ts`）：

- 用例 24 的时间线断言里 `timeline.indexOf("node:slow:success")` 没命中时是 -1，`-1 < N` 会空过：在那句 `toBeLessThan` 之前加一行 `expect(timeline.indexOf("node:slow:success")).not.toBe(-1);`。

- [ ] **步骤 2：设计笔记与设计文档**

1. `docs/design/workflow-graphs.md`：
   - 控制流清单里 `merge` 一行括号内的「依赖 LangGraph 多入边天然同步等待：state.nodes 已含各上游结果」改成「多入边并不自动等齐——引擎按步推进，支路跳数不同时汇合节点会被触发多次；2026-12-25 并行汇合批 2 起节点可勾 `waitForAll`「等所有上游分支完成」，闸门 + 唤醒 + 饿死兜底见 `graph-join.ts` 与 `graph-compiler.ts`」。
   - 第 1 条那一句之后补一句：「环（循环）下游的汇合节点不分轮次：上一轮到过的分支，后面各轮都算到达、沿用上一轮的输出。」
   - 「校验与自愈」一段的校验问题码清单末尾（`conditionValueOutOfRange` 之后）加 `waitForAllOnCycle`（勾了「等所有上游分支完成」的节点在环上）。
   - 3.2 的 `GraphState` 那一行改成带 `nodeRoutes`（合并 reducer、缺省 `{}`；按来源节点记路由值，`route` 通道停写、只留给升级前的检查点）与 `joinWait` / `joinHandled`（按键取最大值、缺省 `{}`）的写法，行尾补一句「勾了等齐的节点出边一律是条件边」。
2. 设计文档（`docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`）——§5 的订正与状态行已随计划提交，这里只清行号：
   - §6.2「调用它的两处」里的 `executor.ts:509-516` 换成「`executor.ts` 的 `handleNodeFailure`」；§6.3 的 `executor.ts:914-927` 换成「`executor.ts` 的 `notifyNodeStatus`」。
   - §6.2 实现要点里「转换函数紧接着取用；不是本节点的记录就不取」改成「转换函数紧接着取用（取走即删）」。
   - §5.2 与 §9 裁定 2 里任务 1 写进去的「2026-12-24 批次 2」是笔误（那天做的是批次 1）——两处都改成「2026-12-25 批次 2」。
   - §2 里描述改动前状态的行号不动。
   - §9 裁定 3（「环上的汇合点不支持等齐……环上要按轮次重新定义「到达」，这次不做」）之后补一句执行期实测（2026-12-25）：环下游的等齐节点（自身不在环上）同样不分轮次——到达与判死只看记录：上一轮执行过的必等入边，后面各轮都算到达（沿用上一轮的输出），汇合节点每被环侧节点触发一次就执行一次。
3. `docs/architecture/complexity-budget.md` 的 P3 表末尾（`P3-185` 那一行之后）加一行（四栏，照 `P3-185` 的写法；编号用 P3-187——P3-186 这个号在 P2-19 的来源栏里出现过，不重复用）：

```
| P3-187 | 真库 E2E 缺两条路径：并行支路里的条件节点、失败行改写（`errorJson` 置 NULL）——现有桌面图冒烟 `tests/ai/console/e2e-graph-smoke.ts` 的图都是串行链，降级行改写只经内存行夹具验证过 | 并行汇合批 1 整分支终审的 Minor（2026-12-24 提出；批 2 计划期裁定转欠账） | 跟着工作流优化战线最后的「清欠」计划做，或由用户裁定不做：给 `e2e-graph-smoke.ts` 加两段（并行支路条件节点；配默认值的节点失败后节点行恰有一行、`errorJson` 为 NULL），要真模型与整个 server 进程 |
```

同一处再加四行（P3-188 至 P3-191；与 P3-187 同样四栏，照 `P3-185` 的写法）：

```
| P3-188 | 环下游的等齐节点不分轮次：必等入边的到达 / 判死只看记录——上一轮执行过的入边，后面各轮都算到达（沿用上一轮的输出），汇合节点被环侧节点触发就执行。有必等入边在某一轮没再执行的图，那一轮汇合节点带着旧输出照常执行 | 并行汇合批 2 任务 5 修复轮复审的范围外观察（2026-12-25 入册；控制器在套上任务 6 代码的预跑里实测确认：两轮的图里 s 只在第一轮执行，j 两轮各执行一次、第二轮带着 s 第一轮的输出）；设计 §9 裁定 3 已写明按轮次重新定义「到达」这次不做 | 有用户反馈再立项——先定语义（那一轮沿用上一轮的值，还是那一轮不执行），再给节点记执行次数并理顺每轮里判死与触发的先后 |
| P3-189 | 唤醒机制（设计 §5.5）的三个覆盖缺口：唤醒与另一支到达落在同一步、汇合节点首次触发即执行；分支值撞了唤醒键名（`__wake__:<id>`）时让位；勾了等齐的条件节点自己当决定者（出边设防与唤醒叠加）——三种代码都写了、没有用例钉住（前两种 LangGraph 下结果与相邻用例同形，回归不可见） | 并行汇合批 2 任务 6 的任务评审（2026-12-25 入册；评审定为 Minor） | 补三条用例到 `executor-parallel.test.ts`；是否清偿待用户定 |
| P3-190 | 条件边的 `pathMap` 是普通对象，路由函数按 `pathMap[route] !== undefined` 判「映射过」——用户的分支值若是 `constructor` / `toString` 这类原型属性名，会被误判成已映射、把不存在的节点名交给 LangGraph 炸整图 | 并行汇合批 2 任务 6 的任务评审指出（存量写法，改动前同一行同样写；2026-12-25 入册） | `pathMap` 改用 `Object.create(null)` 或判 `Object.prototype.hasOwnProperty.call(pathMap, route)`，在保存期校验里拒掉原型属性名作分支值；是否清偿待用户定 |
| P3-191 | 饿死兜底（`join_starved`）的真实形态没有用例守：真实饿死时汇合节点没执行过——trace 上恰一条 `failed`、不再补 `skipped`，没被触发的下游节点各补一条 `skipped`。现有用例的人为饿死只能经 `deps.compileStateGraph` 改写终态，汇合节点在引擎里实际执行过（trace 是 `success` 后跟 `failed`，下游也跟着执行） | 并行汇合批 2 任务 7 的任务评审（2026-12-25 入册；控制器预跑确认「带下游节点断言 skipped」的做法不成立——真实图里按定义凑不出稳定的饿死，兜底是给判定有漏洞准备的） | 等执行核有能替换某个节点包装层的测试缝时再补；是否清偿待用户定 |
```

- [ ] **步骤 3：更新日志**

`docs/update-log.md` 的 `## Unreleased` **最上面**加一条（英文）。编辑器的开关在第三批、同一段 `Unreleased` 里，条目按发版时的最终形态写：

```
- Workflow editor, parallel branches: a node with two or more incoming connections can now wait for all of them. Until now such a node ran once for each branch that reached it; when the branches had different lengths it ran before the slower ones had finished, so the run failed with "template variable not defined" or went ahead with some inputs missing. Turn on "Wait for all incoming branches" on the node and it runs once, after every branch that actually reaches it has finished; a branch that a condition sends elsewhere is not waited for. Such a node must not be on a loop — saving the workflow reports it. Below a loop it waits only on the first pass: on later passes a branch that ran on an earlier pass counts as arrived and keeps its earlier output. If the engine still misses such a node, the run fails with `join_starved` and names the node instead of ending as a success with the node left out. Inside a loop, a condition node that matches nothing on a later pass and has no fallback now goes to the end of the loop instead of repeating its earlier branch until the step limit.
```

- [ ] **步骤 4：收尾验证**

全部在仓库根执行，逐条读输出：

1. `npm run sync:core -w apps/tianshu-server` → 无报错（刷新 `@tianshu/core` 的 dist）。
2. `npm run typecheck` → 退出码 0；`npx tsc --noEmit -p apps/tianshu-server/tsconfig.json` → 退出码 0；`npm run typecheck -w apps/tianshu-mobile` → 退出码 0。
3. `npm run lint` → 退出码 0。
4. `npm run check:drift` → 0 条告警。
5. `npm run test:packages` → 全过（批 1 终树 1126 过 / 24 跳过；本批新增 56 条——`graph-join.test.ts` 24、`graph-compiler.test.ts` 2、执行核两份测试文件 28 + 2——预期 1182 过 / 24 跳过）。
6. 服务端图相关的 jest：`npm test -w apps/tianshu-server -- graph workflow` → 全过。服务端全量 jest 有本机环境基线失败，不在这里跑。
7. 桌面相关文件单跑：`cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-compiler.test.ts tests/ai/graph-executor.test.ts tests/ai/graph-schema.test.ts tests/ai/graph-node-error-policy.test.ts tests/ai/graph-hybrid.test.ts` → 全过。
8. 桌面全量（跑的时候不要改源码）：在 `apps/tianshu-desktop` 下 `npx vitest run --reporter=json --outputFile=C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/full-parallel-batch2.json > C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/full-parallel-batch2.out 2>&1`，然后 `node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/probe-vs-baseline.cjs C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/full-parallel-batch2.json C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/full-parallel-batch1-final2.json` → 与基线逐文件对照，没有基线外的失败文件。
9. 行数：`node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines.cjs 845fad3a HEAD`（固定一批函数）与 `node C:/Users/38099/AppData/Local/Temp/tianshu-graph-ai/fn-lines-all.cjs <本批动过的每个源文件>`——本批新增与改动的函数都不超过 20 行（原本就超的不动）。

- [ ] **步骤 5：提交**

```bash
git add packages/tianshu-core/src/graph-executor/node-handlers/llm.ts packages/tianshu-core/src/graph-executor/node-support.ts packages/tianshu-core/src/graph-compiler.ts packages/tianshu-core/src/graph-join.ts packages/tianshu-core/src/graph-executor/executor-parallel.test.ts docs/design/workflow-graphs.md docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md docs/update-log.md docs/architecture/complexity-budget.md
git commit -m "docs(graph): 汇合等齐的用户面条目与设计笔记订正——出边条件边、等齐通道、过时注释；branchTargetsOf 的可达集提到循环外；用例 24 的时间线断言补一句"
```

---

## 与设计的出入（计划期裁定）

写计划时对着代码与实验定下的，执行时按这里为准：

1. **出边设防（设计没写，实验补的）**。LangGraph 的节点只要执行过就激活它的出边，与写了什么无关；闸门的跳过 / 空转也是一次执行。设计 §5.1 的十六个场景里汇合点都直连 END，没测到「汇合点后面还挂普通节点」——计划期实验（`join-spike7.cjs`）里下游被执行 3 次、前 2 次拿不到输出。订正：勾了 `waitForAll` 的节点出边一律走条件边，真执行了才放行（任务 5）。已补进设计 §5.1 / §5.4 / §11。**执行期二次订正（任务 5 评审，2026-12-25）**：放行条件不是「状态里有它的输出」——那只说明执行过，不说明这次触发真执行了。环下游的等齐节点每轮重新触发，第二轮被闸门跳过时直连出边照旧放行，下游带着上一轮的旧输出多跑一次（控制器在原判定的代码上预跑复现：k 跑了 3 次）。改成「执行过，且最近一次触发没有被跳过」（`ranOnLastTrigger`：「在等」与「已处理」相等）。实验（`join-spike11.cjs` / `join-spike12.cjs`）：多轮场景修好，九个无环场景的执行轨迹逐字节不变。条件出边那一处的守卫在真实引擎里原本被任务 1 的清键挡着（闸门跳过的那次执行同样经过 `withNodeRoute`），一并换成同一个判定。
2. **`waitForAll` 用 `.optional()`**，不用 `.default(false)`：zod 的 default 会改规范形态，没勾的节点解析后会多出一个 `waitForAll: false`，存量工作流一保存就多一处 diff。
3. **P2-19 的清键只对有条件出边的节点生效**：其余节点没有路由值可清，多写一个 `nodeRoutes` 更新只会让它们每次执行都多一次通道写入。
4. **饿死用例经 `deps.compileStateGraph` 注入**：真实图里凑不出稳定复现的饿死，兜底是给「判定有漏洞」准备的；`deps` 是现成的注入缝，不为一条用例给执行核开口子。
5. **用例 10 落成「上游汇合点的一支被豁免」的两级汇合**：上游汇合点先跳过、被唤醒后带着到达的输入执行，下游汇合节点不死等。
6. **环上的等齐节点在运行期同样被拦下**（执行期订正，2026-12-25）：运行入口 `parseGraphJson` 本来就过 `validateGraph`，「绕过保存期校验直接运行」这种情况不存在——闸门按「每个节点至多执行一次」考虑（Review Focus 2 钉住运行期的拦截）；出边设防另按多轮执行考虑——见第 1 条的二次订正。自身不在环上、上游在环上的等齐节点不拦：它不提前执行，每轮被环侧的节点再触发一次、照常执行，不会饿死（任务 4 的守现状用例）。
7. **真库 E2E 的两条路径转欠账 P3-187**：并行支路条件节点、降级行改写。桌面图冒烟要真模型与整个 server 进程，验证的是宿主端口那一层（Prisma upsert 对 `errorJson: null` 落 NULL），与这一批的引擎逻辑无关；引擎侧已由内存行夹具钉住。并入战线最后的「清欠」计划，或由用户裁定不做。
8. **`toRunError` 的 `isGraphInterrupt` 防御支保留、不补用例**：有 checkpointer 时 `GraphInterrupt` 被 LangGraph 接住，没有时含审批节点的图在执行前就被拒绝，实践中到不了这支；留着是防御，补用例要伪造引擎内部状态，不值。
9. **「两轮都降级」可以确定性地钉住**：环的出口不靠同一个节点的输出，而是靠另一个每轮输出递增的节点（`countingFetch`），所以进任务 8，不转欠账。
10. **任务 8 的环图靠 P2-19 的修法收口**——任务 1 排在最前面的原因（Review Focus 2 原来的环图已随第 6 条改成「运行期同样拦下」的守现状用例，不依赖它）。
11. **判定纯函数放新模块 `graph-join.ts`**（设计 §5.3 写的是 `graph-compiler.ts`）：编译层与执行核共用这一份，`graph-join.test.ts` 用手搭的图与状态直接测；`graph-compiler.ts` 只留编译。它不进 `index.ts` 的导出面，也不进桌面 E2E 自举的 `CORE_SUBPATHS`（不是子路径导出，由编译层与执行核在包内引用）。

## 验证一览

| 要点 | 验证它的用例 |
| --- | --- |
| 环里靠「不命中」收口（P2-19） | 任务 1：环图新用例、用例 4 补陈旧 `route` 值；任务 5：`withNodeRoute` 清键的两条单测 |
| `waitForAll` 不改规范形态、环上保存期拦下（用例 14） | 任务 2：`graph-schema.test.ts` 两条 |
| 入边三种状态、唤醒判定、饿死判定、出边放行条件 | 任务 3：`graph-join.test.ts` 16 条；任务 5 修复波补 `ranOnLastTrigger` 3 条；任务 8 补钉 5 条（条件边直连汇合点、决定者是直接上游等） |
| 闸门：只执行一次、跳过不留痕（用例 5 / 11 / 15 / 16）；环上的等齐节点在运行期被拦下（Review Focus 2）与环下游的等齐节点 | 任务 4：6 条（含 Review Focus 2 / 3） |
| 跳过 / 空转不触发下游 | 任务 5：3 条 + 修复波的 2 条（环下游的等齐节点第二轮被跳过、环上游的等齐条件节点）；任务 6 的空转用例带下游 k |
| 唤醒（用例 6 / 7 / 8 / 9 / 10 / 12；Review Focus 1） | 任务 6：11 条 |
| 饿死判失败（用例 13；Review Focus 4）、挂起续跑（用例 17；Review Focus 5） | 任务 7：3 条 |
| 第一批留下的测试欠账 | 任务 8 |
| 既有图不受影响 | 每个任务的「执行核全部测试文件」；任务 9 的共享包全量、桌面全量对照基线 |
