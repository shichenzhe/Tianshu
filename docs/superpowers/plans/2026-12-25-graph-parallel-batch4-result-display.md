# 并行汇合批 4：结果展示 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让「节点失败后以默认值继续」在界面上看得见——试运行画布、运行拓扑画布、轨迹视图、运行记录列表四处用区别于成功与失败的第三种状态色标出降级节点；同车清掉批 3 留下的小账、两处引擎小修与单节点测试弹窗的几处小项。

**Architecture:** 降级色做成一个主题令牌 `--color-degraded`（`globals.css` 的 `@theme`，带暗色覆盖），各处只用它派生的工具类；「哪些条目是降级的」由一个纯函数模块判定（`orchestration/lib/trace-degrade.ts`），四个消费面共用（执行期订正，2026-12-25：最终引用 `trace-degrade.ts` 的是三处——运行拓扑画布、轨迹视图、运行记录列表；试运行画布的实时描边走节点状态推送，不经 trace 判定）；编辑器试运行画布的实时描边由新 hook `useRunNodeStatus` 订阅节点状态推送（载荷带 `runId`，换轮即清）；三份重复的降级提示块合成一个共享组件。引擎只动任务 6 点名的两处实现加一句注释。

**Tech Stack:** React 19 + TypeScript + Tailwind CSS 4（`@theme` 令牌）+ React Flow + react-i18next + Vitest（桌面 jsdom；共享包 node 环境）。

**Spec:** `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`（§7 画布的第三种状态色、§8 结果展示、§9 裁定 7 与裁定 9、§10 批次 4、§11 第 26 条）

## Global Constraints

- 用户可见文案一律走 `t()`，键同时加进 `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json` 与 `en-US/chat.json`（两份叶子键集合必须一致，有测试在查）。语言包只做**文本级**插入与替换（用 Edit 工具做精确的旧串 → 新串），不要用 `JSON.stringify` 重写整个文件；改完用 `node -e "JSON.parse(require('fs').readFileSync('<文件>','utf8'))"` 校验，并看一眼 `git diff --numstat` 只动了预期的行。指令与文档文本里不写内层直双引号。
- **降级色只经令牌**：`apps/tianshu-desktop/src-react/styles/globals.css` 的 `@theme` 里新增 `--color-degraded`；组件里只写 `border-degraded` / `text-degraded` / `bg-degraded/10` 这类由令牌派生的工具类，样式表里用 `var(--color-degraded)`。不写 `amber-*` 这类写死的色值。
- 函数不超过 20 个物理行（注释、多行 JSX、签名那几行都算）。**被改的函数要数**：改完从函数第一行数到收尾括号，原本就超限的函数不得再变长，新增的行须由同样多的抽取抵掉。超了就停下上报，不要自行重构。
- 桌面测试在 `cd /d/workspace/Tianshu/apps/tianshu-desktop` 下跑 `npx vitest run tests/ai/<文件>`；共享包测试在仓库根跑 `npm run test:packages`（改了 `packages/tianshu-core/src` 之后先 `npm --prefix packages/tianshu-core run build`——共享包自己的 tsc 是另一道门，lib 是 ES2020、没有 `Array.at`）；类型检查在仓库根跑 `npm run typecheck`（含 `typecheck:witness`）。
- 提交前对动过的 `.ts` / `.tsx` 在仓库根跑 `npx prettier --write <文件…>`；eslint 按配置分开跑——桌面文件用 `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx eslint <文件…>`，共享包文件用 `cd /d/workspace/Tianshu/packages/tianshu-core && npx eslint <文件…>`（仓库根一次混跑两套配置会报 `multiple candidate TSConfigRootDirs`）。共享包与桌面的 ESLint 都把没用到的变量、没用到的 import 当错误。
- 引擎改动只限任务 6 点名的两处实现（`iterate.ts` 的全败分支、`code.ts` 的 stderr 收集）与无头端一句注释；执行核语义（闸门、唤醒、降级判定、失败收尾）不变。
- 文件名 kebab-case（新文件 `trace-degrade.ts`、`use-run-node-status.ts`、`trace-fallback-notice.tsx`、`output-collector.ts`、`clipboard-text.ts`）。
- 工作目录固定 `cd /d/workspace/Tianshu`（shell 的工作目录会漂）；不要切分支、不要 push、不要 amend、不要建 worktree。
- Bash 里裸 `grep` 被本机的一个包装层接管，模式里含双引号时恒不命中——查文本用 `/usr/bin/grep` 或 Grep 工具。
- 落盘含反斜杠的内容（正则、`\r\n` 这类转义序列）一律用 Write / Edit 工具——Bash 命令串与 heredoc 里的反斜杠会被折叠。

## Review Focus

1. 环里同一个节点多轮降级 → 运行记录的悬停清单按节点聚合并标出次数；运行拓扑画布取末次状态。（任务 2、任务 5 的用例）
2. 升级前存的运行记录（trace 条目没有 `fallback`）→ 外观与从前逐字相同：成功仍是成功色，不出「降级继续」小字、不出「含降级节点」标记。（任务 2、任务 4、任务 5 的守护用例）
3. 运行被取消或中断后，画布上还亮着的「运行中」脉冲 / 「降级」描边 → 新一轮运行（不论从哪里触发）的第一条状态事件到达即整组清掉。（任务 3 的用例）
4. 深色模式下降级色的可读性 → 令牌有暗色覆盖（亮色底取深、暗色底取亮）；jsdom 测不到，靠源码守卫加目视。（任务 2 的守卫用例）
5. 单节点测试弹窗：超长错误消息不把弹窗撑开；stderr 超过 64KB 时保留末尾并标注省略了多少。（任务 6、任务 7 的用例）

## 与设计的出入（控制器裁定，2026-12-25 写计划时）

1. **第三种状态色做成主题令牌。** 设计 §7 只说「区别于成功、失败的第三种状态色」。裁定：`--color-degraded`（琥珀告警色，同 uitest 状态徽标的既有语义），一处定义、处处引用，带暗色变体。代价：主题多一个令牌；橙色主题下它与主色（橙）色相相近，靠明度区分——真浏览器里要目视确认。
2. **试运行画布的实时降级描边走节点状态推送。** 设计 §7 说「试运行时降级的节点用第三种状态色」，裁定 9 说「画布上的实时状态是用户最先看到的地方」。裁定：订阅 `orchestration:node-status`，`degraded` 的节点加静态描边 `.node-degraded`；载荷带 `runId`，换了 `runId` 就是新一轮运行，上一轮的状态整组清掉（原先不清，被中断的运行会留着「运行中」脉冲）。代价：并发的两轮运行（若发生）只显示后一轮。
3. **降级描边在运行结束后留在画布上**，直到下一轮运行的第一条状态事件到达。设计没说运行结束后怎么处理。裁定：留下——它是「上一轮哪几个节点降级了」的提示，与节点状态原先从不清空的行为一致。代价：用户改好了节点、还没重跑时，描边仍指着它。
4. **三份降级提示块合成一个共享组件。** 设计 §8 说「现有的『已降级继续（原失败原因）』块保留」——保留的是文案与呈现位置；实现合一，并改成降级色的小块（标题降级色、浅降级底），补上两份缺的 `break-all`（长原因串会横向撑开）。代价：这一块的外观变了。
5. **轨迹行加「降级继续」小字。** 设计 §8 只说状态图标用降级色。裁定：图标之外在行头加一个小字标记（同一个文案键），只靠颜色区分对色弱用户不友好。代价：行头多一个小字。
6. **批 3 留下的小账与本批同车**（任务 1）：指令与技能文档的三处措辞、等齐说明补环的限制、start 节点带 `waitForAll` 的画布标记、边角用例。
7. **引擎两处小修同车**（任务 6）：`iterate_all_failed` 带上各项原因；stderr 收集器超限时留首尾并标注（原先只留头部，把真正的报错丢掉——更新日志里「保留最后几行」一句在 64KB 以外并不成立）。stdout 的收集不动。
8. **「库里不出现 `waitForAll: false`」的约束收窄为「开关的写侧」。** AI 面板的 `updateNode` 是对象展开、删不掉键，JSON 模式原样存库——两处都可能写入 `false`。裁定：不在 `applyOne` 里归一（引擎、画布、面板都按 `=== true` 判，`false` 与缺省同义，运行时无害），只订正设计文档里这条约束的措辞。代价：库里可能出现 `waitForAll: false`。
9. **start 节点手写了 `waitForAll: true` 时画布不带标记。** 设计裁定 9：没有入边的节点带了 `waitForAll` 按普通节点处理。裁定：画布模型照此不带标记（不在属性面板里给 start 开关——校验本来就不允许 start 带入边，等齐对它没有意义）。代价：这个多余的键要用户自己去 JSON 模式删（它本来也只可能是手写进去的）。

任务 8 把第 1–5、9 条写回设计文档 §8；第 8 条落在任务 1 的两处注释里（`node-fields/common.tsx` 与 `graph-canvas-model.ts`）。

---

### Task 1: 批 3 的小账

上一批终审与任务评审留下的小项：模型面与用户面的四处措辞、start 节点的画布标记、几处边角用例、一组用例归位。除三条新断言外都是守护（现状即绿）。不涉及任何生产逻辑——只改文案、文档与画布模型的一个条件。

**Files:**
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`editor.waitForAllHint` 两份；`editor.ai.instruction` 只改 zh 一处）
- Modify: `apps/tianshu-desktop/electron/resources/builtin-skills/workflow-creator/SKILL.md`（「可执行节点另有公共字段」那一条的尾句；「输出引用」一节里 `errorOutput` 那句）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-canvas-model.ts`（`toCanvas` 里 `waitForAll` 的展开与 `CanvasNode.waitForAll` 的注释）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/common.tsx`（`WaitForAllToggle` 上方两行注释里的一句）
- Test: `apps/tianshu-desktop/tests/ai/graph-node-common-docs.test.ts`、`graph-node-common-fields.test.tsx`、`graph-canvas-model.test.ts`、`graph-editor-model.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces: 画布模型对 `start` 节点不带 `waitForAll`（后面的任务不依赖）。

- [ ] **Step 1: 写失败的测试与守护**

(a) `tests/ai/graph-node-common-docs.test.ts`：在 `describe("节点公共字段的文案与说明文字")` 的最后一条用例（「workflow-creator 技能：介绍等齐与出错策略…」）之后、describe 的收尾 `});` 之前追加两条（`skillDoc` / `editorOf` / `instructionOf` / `zhChat` / `enChat` / `Dict` 都是文件里已有的）：

```ts
  it("技能文档：start / approve 只在出错策略上保持缺省，等齐与类型无关", () => {
    const skill = skillDoc();
    expect(skill).toContain("`waitForAll` 看节点是不是汇合点，与类型无关");
    expect(skill).not.toContain("start / approve 保持缺省即可");
    // 模板里的 errorOutput 是失败项死信，与节点配置里的默认值输出不是一回事
    expect(skill).toContain("与节点配置里的 `errorOutput` 不是一回事");
  });

  it("等齐开关的说明提了环的限制；zh 指令的入边数不含糊", () => {
    expect(String(editorOf(zhChat as Dict).waitForAllHint)).toContain(
      "环上的节点不能开",
    );
    expect(String(editorOf(enChat as Dict).waitForAllHint)).toContain(
      "A node on a loop cannot have it on",
    );
    expect(instructionOf(zhChat as Dict)).toContain("两条或更多入边");
  });
```

(b) `tests/ai/graph-node-common-fields.test.tsx`，`describe("等所有上游分支完成：按入边数显示的开关")` 里：

- `fanIn` 加第二个参数（节点类型，缺省 merge），注释同步：
  ```tsx
    /** a、b 两条入边汇入 j（kind 缺省 merge）；extra 覆盖在 j 上 */
    const fanIn = (extra: object = {}, kind: keyof typeof FACTORY = "merge") =>
      g(
        [
          { ...named(FACTORY[kind]("j")), ...extra },
          named(FACTORY.code("a")),
          named(FACTORY.code("b")),
        ],
        [
          { from: "a", to: "j" },
          { from: "b", to: "j" },
        ],
      );
  ```
- 「再点关掉回写 undefined（删键，不写 false）」那条里的 `expect(patches).toEqual([["j", { waitForAll: undefined }]]);` 换成 `expect(patches).toStrictEqual([["j", { waitForAll: undefined }]]);`（`toEqual` 把 `{ waitForAll: undefined }` 与 `{}` 视为相等，钉不住「键在、值为 undefined」）。
- 把「只有一条入边时不显示；已打开的照常显示，好让用户能关掉」那条里的局部 `nodes` 工具提到 describe 作用域，整条改成：
  ```tsx
    /** c 只有一条入边（来自 a）；extra 覆盖在 c 上 */
    const lone = (extra: object = {}) => [
      { ...named(FACTORY.code("c")), ...extra },
      named(FACTORY.code("a")),
    ];
    const loneEdges = [{ from: "a", to: "c" }];

    it("只有一条入边时不显示；已打开的照常显示，好让用户能关掉", () => {
      invokeMock.mockResolvedValue([]);
      renderPanel(g(lone(), loneEdges), "c");
      expect(screen.queryByRole("switch", { name: WAIT_FOR_ALL })).toBeNull();
      cleanup();
      renderPanel(g(lone({ waitForAll: true }), loneEdges), "c");
      expect(
        screen
          .getByRole("switch", { name: WAIT_FOR_ALL })
          .getAttribute("aria-checked"),
      ).toBe("true");
    });
  ```
- 「start 节点不显示开关」那条的夹具是校验不允许的图（start 带两条入边，`validateGraph` 报 `startIncomingEdge`），换成合法图——手写了 `waitForAll: true` 的 start：
  ```tsx
    it("start 节点不显示开关（手写了 waitForAll 也没处开——start 不能带入边，等齐对它没有意义）", () => {
      invokeMock.mockResolvedValue([]);
      renderPanel(
        g([{ ...named(FACTORY.start("s")), waitForAll: true }], []),
        "s",
      );
      expect(screen.queryByRole("switch", { name: WAIT_FOR_ALL })).toBeNull();
    });
  ```
- describe 末尾追加两条：
  ```tsx
    it("入边不足、已开着的开关：点关掉即删键，开关随之消失", () => {
      invokeMock.mockResolvedValue([]);
      const patches = renderPanel(g(lone({ waitForAll: true }), loneEdges), "c");
      fireEvent.click(screen.getByRole("switch", { name: WAIT_FOR_ALL }));
      expect(patches).toStrictEqual([["c", { waitForAll: undefined }]]);
      expect(screen.queryByRole("switch", { name: WAIT_FOR_ALL })).toBeNull();
    });

    it("approve 节点有两条入边：只出开关，不出出错策略", () => {
      invokeMock.mockResolvedValue([]);
      renderPanel(fanIn({}, "approve"), "j");
      expect(screen.getByRole("switch", { name: WAIT_FOR_ALL })).toBeTruthy();
      expect(onErrorLabel()).toBeUndefined();
    });
  ```
  （`onErrorLabel` 是文件里已有的工具。）

(c) `tests/ai/graph-canvas-model.test.ts`：在 `describe("toCanvas")` 的「END 虚拟节点常驻」那条之后追加：

```ts
  it("start 节点带了 waitForAll 也不进画布模型（没有入边，按普通节点处理）", () => {
    const c = toCanvas(
      g(
        [
          {
            id: "s",
            name: "开始",
            kind: "start",
            variables: [],
            waitForAll: true,
          },
        ],
        [],
      ),
      {},
    );
    expect(c.nodes.find((n) => n.id === "s")).not.toHaveProperty(
      "waitForAll",
    );
  });
```

(d) `tests/ai/graph-editor-model.test.ts`：

- 把嵌在 `describe("代码节点编辑模型")` 里的 `describe("切换类型保留公共字段", …)` 整块（注释、`source` 工具、三条用例）原样挪到文件顶层——放在 `describe("readTemplatePrefill（StrictMode 双挂载快照兜底）")` 之前；原位置不留空壳，上一条用例的收尾与 describe 的收尾 `});` 之间不留多余空行。
- 在 `describe("代码节点编辑模型")` 的「分支配置跨 kind 切换保留」那条之后追加一条守护：
  ```ts
    it("分支配置的两条非缺省路径：分支但没配选项只带 outputMode；非分支源回到目标类型的缺省", () => {
      const source = (outputMode: "branch" | "text") => ({
        version: 1 as const,
        inputSchema: {},
        nodes: [
          {
            id: "r",
            name: "路由",
            kind: "code" as const,
            language: "bash" as const,
            script: "echo",
            timeoutMs: 30000,
            outputMode,
            branchOptions: [],
          },
        ],
        edges: [],
      });
      const branchNoOptions = switchNodeKind(source("branch"), "r", "llm");
      expect(branchNoOptions.nodes[0]).toMatchObject({ outputMode: "branch" });
      expect(branchNoOptions.nodes[0]).not.toHaveProperty("branchOptions");
      const fromText = switchNodeKind(source("text"), "r", "llm");
      // 与 llm 工厂的缺省一致（不是从源节点带过来的）
      expect(fromText.nodes[0]).toMatchObject({
        kind: "llm",
        outputMode: "text",
      });
      expect(fromText.nodes[0]).not.toHaveProperty("branchOptions");
    });
  ```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-node-common-docs.test.ts tests/ai/graph-node-common-fields.test.tsx tests/ai/graph-canvas-model.test.ts tests/ai/graph-editor-model.test.ts`
Expected: 恰 3 条败、137 条过——文档测试里新加的两条（`expected … to contain`）与画布模型那条（`"waitForAll"` 不该有却有）。其余全过：approve、入边不足点关、合法图的 start、分支配置两条、`toStrictEqual` 与挪动后的三条都是守护，实现前就该绿。

- [ ] **Step 3: 实现**（全部用 Edit 工具做精确替换）

(a) zh-CN `chat.json` 的 `editor.ai.instruction`：`给有两条以上入边的汇合节点加` → `给有两条或更多入边的汇合节点加`（只动这几个字；en 已是 `two or more incoming edges`，不动）。

(b) `editor.waitForAllHint` 整值替换（两份）：

zh-CN：
```text
只执行一次：等所有还可能到达的上游分支都完成再运行，被条件跳过的分支不算；环上的节点不能开
```
en-US：
```text
Runs once, after every upstream branch that can still reach it has finished; branches skipped by a condition do not count. A node on a loop cannot have it on
```

(c) `SKILL.md`「可执行节点另有公共字段」那一条的尾句：`；start / approve 保持缺省即可，编辑器的属性面板不给这两种类型显示出错策略` → `；start / approve 的 `onError` 保持缺省即可（编辑器的属性面板不给这两种类型显示出错策略）；`waitForAll` 看节点是不是汇合点，与类型无关`

(d) `SKILL.md`「输出引用」一节：`（失败项死信，需 onItemError: continue）` → `（失败项死信，需 onItemError: continue；与节点配置里的 `errorOutput` 不是一回事）`

(e) `graph-canvas-model.ts`：`toCanvas` 是 54 行的存量超限函数，条件加上后 prettier 会把那一行折成三行——不许它变长。把与节点类型有关的两个可选标记（分支选项、等齐标记）抽成 `summaryOf` 旁边的小函数，`toCanvas` 里换成一行展开（改完 49 行，比改前短）：

```ts
/** 与节点类型有关的两个可选标记：分支选项（llm / code 可 branch，其余
 *  无输出模式）与等齐标记（只在开着时带；start 节点不带——没有入边，按
 *  普通节点处理，设计裁定 9） */
function flagsOf(n: GraphNode): Partial<CanvasNode> {
  const branching =
    (n.kind === "llm" || n.kind === "code") && n.outputMode === "branch";
  return {
    ...(branching ? { branchOptions: n.branchOptions ?? [] } : {}),
    ...(n.waitForAll === true && n.kind !== "start" ? { waitForAll: true } : {}),
  };
}
```

`toCanvas` 的 map 里，`...summaryOf(n),` 之后那一段（两行注释 + 五行展开）换成一行 `...flagsOf(n),`；`CanvasNode.waitForAll` 的 JSDoc 补半句「start 节点不带（没有入边，按普通节点处理——设计裁定 9）」。

（执行期订正，2026-12-25：原文写「展开条件加上 `n.kind !== "start"`」并断言不动函数行数——没数被改的函数，prettier 折行后 `toCanvas` 从 54 行涨到 56 行，任务评审的 Important 1。）

(f) `node-fields/common.tsx` 里 `WaitForAllToggle` 上方的注释第二行「开着才留键（waitForAll: true），关掉删键——库里不出现 waitForAll: false」说得太满（JSON 模式与 AI 面板仍可能写入 `false`），改成「开着才留键（waitForAll: true），关掉删键——这个开关不写 `waitForAll: false`（JSON 模式与 AI 面板仍可能写入；引擎、画布、面板都按 `=== true` 判，`false` 与缺省同义）」。只动注释。

(g) 测试侧的改动在 Step 1 已写；实现不动任何生产逻辑，只改文案、文档、注释与画布模型的一个条件。改完 `git diff --numstat` 应当是：zh `2 2`、en `1 1`、`SKILL.md` `2 2`、`common.tsx` `1 1`。

- [ ] **Step 4: 跑测试确认它绿**

Run: 同 Step 2。
Expected: 四个文件全过，共 140 条（文档 8、公共字段 40、画布模型 17、编辑模型 75）。

- [ ] **Step 5: 回归与类型检查**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-ai-instruction.test.ts tests/ai/graph-canvas.test.tsx tests/ai/graph-canvas-readonly.test.tsx tests/ai/graph-editor-view.test.tsx && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 测试全过（`graph-ai-instruction` 查两份语言包叶子键一致）；typecheck 退出码 0。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/tests/ai/graph-node-common-docs.test.ts apps/tianshu-desktop/tests/ai/graph-node-common-fields.test.tsx apps/tianshu-desktop/tests/ai/graph-canvas-model.test.ts apps/tianshu-desktop/tests/ai/graph-editor-model.test.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-canvas-model.ts && cd apps/tianshu-desktop && npx eslint tests/ai/graph-node-common-docs.test.ts tests/ai/graph-node-common-fields.test.tsx tests/ai/graph-canvas-model.test.ts tests/ai/graph-editor-model.test.ts src-react/domains/ai/orchestration/lib/graph-canvas-model.ts && cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/electron/resources/builtin-skills/workflow-creator/SKILL.md apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/graph-canvas-model.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/node-fields/common.tsx apps/tianshu-desktop/tests/ai/graph-node-common-docs.test.ts apps/tianshu-desktop/tests/ai/graph-node-common-fields.test.tsx apps/tianshu-desktop/tests/ai/graph-canvas-model.test.ts apps/tianshu-desktop/tests/ai/graph-editor-model.test.ts
git commit -m "chore(graph-editor): 批 3 小账——approve 汇合点的说法、入边数与环限制的文案、start 节点不带等齐标记、边角用例"
```

---

### Task 2: 降级状态色令牌与运行拓扑画布

降级 = 节点失败后按出错策略以默认值继续。trace 条目的形态是 `status: "success"` 加 `fallback: { code, message }`（引擎从批 1 起对全部可执行节点类型都这么写）。本任务定下判定的单源与颜色令牌，并让自动化运行详情里的只读拓扑画布（`RunGraphCanvas`）把降级节点画成第三种状态。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts`
- Modify: `apps/tianshu-desktop/src-react/styles/globals.css`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/nodes/NodeCard.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/components/run-graph-canvas.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`automation.runs` 下一个键）
- Test: `apps/tianshu-desktop/tests/ai/trace-degrade.test.ts`（新建）、`run-graph-canvas.test.tsx`、`graph-canvas-readonly.test.tsx`

**Interfaces:**
- Produces:
  - `lib/trace-degrade.ts`：`isDegradedEntry(entry: Pick<TraceEntry, "status" | "fallback">): boolean`；`interface DegradedNode { id: string; name: string; reason: string; count: number }`；`degradedNodes(trace: TraceEntry[]): DegradedNode[]`（任务 5 消费）。
  - `NodeRunState["status"]` 多一个值 `"degraded"`（`NodeCard.tsx`）。
  - 令牌 `--color-degraded` 与工具类 `border-degraded` / `text-degraded` / `bg-degraded/10` / `border-degraded/40`（任务 3、4、5 消费）与样式表规则 `.react-flow__node.node-degraded`（任务 3 消费）。
  - 文案键 `chat:automation.runs.statusDegraded`（zh「降级继续」/ en `Degraded`；任务 4 消费）。

- [ ] **Step 1: 写失败的测试**

(a) 新建 `tests/ai/trace-degrade.test.ts`：

```ts
/**
 * 降级判定与清单（并行汇合批 4，设计 §8）：trace 条目 success + fallback
 * 即降级；清单按节点聚合——运行拓扑画布、轨迹视图、运行记录列表三处共用
 * 这一份判定。
 */
import { describe, expect, it } from "vitest";

import {
  degradedNodes,
  isDegradedEntry,
} from "@/domains/ai/orchestration/lib/trace-degrade";
import type { TraceEntry } from "@/domains/ai/orchestration/components/GraphRunTraceView";

const entry = (id: string, name: string, extra: object = {}) =>
  ({
    id,
    name,
    status: "success",
    startedAt: "2026-12-25T00:00:00.000Z",
    durationMs: 5,
    ...extra,
  }) as TraceEntry;

describe("isDegradedEntry", () => {
  it("success 且带 fallback 才算降级", () => {
    expect(
      isDegradedEntry(
        entry("a", "甲", { fallback: { code: "x", message: "m" } }),
      ),
    ).toBe(true);
    expect(isDegradedEntry(entry("a", "甲"))).toBe(false);
    expect(isDegradedEntry(entry("a", "甲", { status: "failed" }))).toBe(false);
    expect(isDegradedEntry(entry("a", "甲", { status: "skipped" }))).toBe(false);
  });
});

describe("degradedNodes", () => {
  it("按节点聚合：保留首次出现的先后，原因取末次，count 是降级的轮数", () => {
    expect(
      degradedNodes([
        entry("b", "乙", { fallback: { code: "x", message: "m1" } }),
        entry("a", "甲", { fallback: { code: "y", message: "m2" } }),
        entry("b", "乙", { status: "failed" }),
        entry("c", "丙"),
        entry("b", "乙", { fallback: { code: "z", message: "m3" } }),
      ]),
    ).toEqual([
      { id: "b", name: "乙", reason: "z: m3", count: 2 },
      { id: "a", name: "甲", reason: "y: m2", count: 1 },
    ]);
  });

  it("没有降级条目 → 空数组（升级前存的运行记录）", () => {
    expect(degradedNodes([])).toEqual([]);
    expect(
      degradedNodes([entry("a", "甲"), entry("b", "乙", { status: "failed" })]),
    ).toEqual([]);
  });
});
```

(b) `tests/ai/run-graph-canvas.test.tsx`，`describe("nodeRunStates（同节点末次覆盖）")` 末尾追加：

```ts
  it("success 带 fallback → status 取 degraded；末次覆盖与轮数照常", () => {
    const trace = [
      makeTraceEntry("a", "success", 100),
      {
        ...makeTraceEntry("a", "success", 120),
        fallback: { code: "x", message: "m" },
      },
    ];
    const states = nodeRunStates(trace);
    expect(states.get("a")).toEqual({
      status: "degraded",
      durationMs: 120,
      occurrences: 2,
      lastOccurrence: 1,
    });
  });
```

(c) `tests/ai/graph-canvas-readonly.test.tsx`：

- `describe("NodeCard runState 叠加")` 的「success：primary 描边 + 徽标」那条之后追加：
  ```tsx
    it("degraded：降级色描边 + 徽标，区别于成功与失败", () => {
      const card = renderCard({ status: "degraded", durationMs: 30 });
      expect(card.className).toContain("border-degraded");
      expect(card.className).not.toContain("border-primary");
      expect(card.className).not.toContain("border-destructive");
      expect(
        screen.getByText("chat:automation.runs.statusDegraded · 30ms"),
      ).toBeTruthy();
    });
  ```
- `describe("GraphCanvas 自持样式（真实视口回归守卫）")` 末尾追加（照上一条读源码文件的做法）：
  ```tsx
    it("降级色令牌、它的暗色覆盖与试运行降级描边都写在 globals.css 里", async () => {
      const { readFile } = await import("node:fs/promises");
      const { resolve } = await import("node:path");
      const css = await readFile(
        resolve(__dirname, "../../src-react/styles/globals.css"),
        "utf-8",
      );
      expect(css).toContain("--color-degraded:");
      expect(css).toMatch(/\[data-mode="dark"\]\s*\{[^}]*--color-degraded:/);
      expect(css).toContain(".react-flow__node.node-degraded");
    });
  ```

（执行期订正，2026-12-25：上面这条样式表守卫已被任务 3 的 Step 5b 取代——暗色覆盖挪到 `skins.css`，守卫改成分别查两个文件。）

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/trace-degrade.test.ts tests/ai/run-graph-canvas.test.tsx tests/ai/graph-canvas-readonly.test.tsx`
Expected: `trace-degrade.test.ts` 整个文件加载失败（找不到模块 `@/domains/ai/orchestration/lib/trace-degrade`）；`run-graph-canvas` 1 条败（`status` 是 `"success"` 不是 `"degraded"`）；`graph-canvas-readonly` 2 条败（卡片没有 `border-degraded`；样式表里没有令牌）。其余全过。

- [ ] **Step 3: 实现**

(a) 新建 `lib/trace-degrade.ts`：

```ts
/**
 * 降级判定与清单（并行汇合批 4，设计 §8）：节点失败后按出错策略以默认值
 * 继续，在 trace 里的形态是 success + fallback。运行拓扑画布、轨迹视图、
 * 运行记录列表共用这一份判定，不各自再写一遍。
 */
import type { TraceEntry } from "../components/GraphRunTraceView";

/** success 且带 fallback 才是降级（失败轮、跳过轮都不算） */
export function isDegradedEntry(
  entry: Pick<TraceEntry, "status" | "fallback">,
): boolean {
  return entry.status === "success" && Boolean(entry.fallback);
}

/** 一次运行里的一个降级节点 */
export interface DegradedNode {
  id: string;
  /** 节点名称（取末次降级那一轮的） */
  name: string;
  /** 末次降级的原因：`code: message` */
  reason: string;
  /** 降级的轮数（环里同一节点可能多轮降级） */
  count: number;
}

/** 降级节点清单：按节点聚合，顺序是首次降级的先后 */
export function degradedNodes(trace: TraceEntry[]): DegradedNode[] {
  const byId = new Map<string, DegradedNode>();
  for (const entry of trace) {
    if (!isDegradedEntry(entry) || !entry.fallback) continue;
    const reason = `${entry.fallback.code}: ${entry.fallback.message}`;
    const found = byId.get(entry.id);
    if (found) {
      found.name = entry.name;
      found.reason = reason;
      found.count += 1;
    } else {
      byId.set(entry.id, { id: entry.id, name: entry.name, reason, count: 1 });
    }
  }
  return [...byId.values()];
}
```

(b) `globals.css`（执行期订正，2026-12-25：下面前两段已被取代——暗色覆盖那段挪到 `skins.css`，见任务 3 的 Step 5b；亮色值加深到 `hsl(36 90% 30%)`，见任务 7 的 Step 5b。第三段 `.node-degraded` 规则不变；第一段注释里的「同 uitest 状态徽标」也已按任务 3 的 Step 5b 第 2 条改了措辞。）：

- `@theme` 块里 `--color-tooltip-foreground` 之后加：
  ```css
    /* 降级状态色（并行汇合批 4）：节点失败后按出错策略以默认值继续——区别于
       成功（主色）与失败（危险色）的第三种状态；琥珀告警色，同 uitest 状态徽标 */
    --color-degraded: hsl(36 90% 36%);
  ```
- 橙色主题块（`[data-theme="orange"] { … }`）之后加：
  ```css
  /* 降级状态色的暗色变体：亮色底上要深、暗色底上要亮 */
  [data-mode="dark"] {
    --color-degraded: hsl(42 92% 58%);
  }
  ```
- `@keyframes node-running-pulse` 之后加：
  ```css
  /* 试运行降级节点（并行汇合批 4）：静态描边，区别于运行中的主题色脉冲 */
  .react-flow__node.node-degraded {
    outline: 2px solid var(--color-degraded);
    outline-offset: 2px;
    border-radius: var(--radius-lg);
  }
  ```

(c) `NodeCard.tsx`：

- `NodeRunState.status` 的联合类型加 `"degraded"`；接口注释补一句（`degraded` = 失败后按出错策略以默认值继续，批 4）。
- `cardBorderClass` 现在是嵌套三元、离 20 行只差一行——把「状态 → 描边类」抽成一张表，函数照查表：
  ```ts
  /** 运行状态描边（主题变量）：success 主色 / failed 危险色 / degraded
   *  降级色 / skipped 与 interrupted 边框色 */
  const RUN_BORDER_CLASS: Record<NodeRunState["status"], string> = {
    success: "border-primary",
    failed: "border-destructive",
    skipped: "border-border",
    interrupted: "border-border",
    degraded: "border-degraded",
  };
  ```
  `cardBorderClass` 的 `runState` 分支改成 `const statusBorder = RUN_BORDER_CLASS[runState.status];`，其余不动（函数应当变短）。
- `RUN_STATUS_KEY` 加 `degraded: "chat:automation.runs.statusDegraded"`；`RUN_BADGE_CLASS` 加 `degraded: "border border-degraded/40 bg-degraded/10 text-degraded"`。两张表上方的注释同步。

(d) `run-graph-canvas.tsx`：`NodeRunStateSummary.status` 的类型改成 `TraceEntry["status"] | "degraded"`；`nodeRunStates` 里 `status: entry.status` 改成 `status: isDegradedEntry(entry) ? "degraded" : entry.status`；从 `@/domains/ai/orchestration/lib/trace-degrade` 引入 `isDegradedEntry`；文件头注释补一句（降级条目折成 `degraded`）。

(e) 两份语言包的 `automation.runs` 块：`"statusRunning"` 那一行之后插入——

zh-CN：
```text
      "statusDegraded": "降级继续",
```
en-US：
```text
      "statusDegraded": "Degraded",
```

- [ ] **Step 4: 跑测试确认它绿**

Run: 同 Step 2。
Expected: 三个文件全过（`trace-degrade` 3 条、`run-graph-canvas` 原条数加一、`graph-canvas-readonly` 原条数加二）。

- [ ] **Step 5: 回归与类型检查**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-canvas.test.tsx tests/ai/graph-editor-view.test.tsx tests/ai/graph-run-detail.test.tsx tests/ai/graph-ai-instruction.test.ts && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 测试全过（`graph-ai-instruction` 查两份语言包叶子键一致）；typecheck 退出码 0。若 typecheck 报 `NodeRunState["status"]` 或 `NodeRunStateSummary["status"]` 的某个消费方（`Record<…, string>` 一类的表）缺 `degraded` 键，把报错原文记进报告并停下——那说明有计划没点到的消费方。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/nodes/NodeCard.tsx apps/tianshu-desktop/src-react/domains/ai/automation/components/run-graph-canvas.tsx apps/tianshu-desktop/tests/ai/trace-degrade.test.ts apps/tianshu-desktop/tests/ai/run-graph-canvas.test.tsx apps/tianshu-desktop/tests/ai/graph-canvas-readonly.test.tsx && cd apps/tianshu-desktop && npx eslint src-react/domains/ai/orchestration/lib/trace-degrade.ts src-react/domains/ai/orchestration/components/nodes/NodeCard.tsx src-react/domains/ai/automation/components/run-graph-canvas.tsx tests/ai/trace-degrade.test.ts tests/ai/run-graph-canvas.test.tsx tests/ai/graph-canvas-readonly.test.tsx && cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/styles/globals.css apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/nodes/NodeCard.tsx apps/tianshu-desktop/src-react/domains/ai/automation/components/run-graph-canvas.tsx apps/tianshu-desktop/tests/ai/trace-degrade.test.ts apps/tianshu-desktop/tests/ai/run-graph-canvas.test.tsx apps/tianshu-desktop/tests/ai/graph-canvas-readonly.test.tsx
git commit -m "feat(graph-editor): 降级状态色令牌——运行拓扑画布把降级节点画成第三种状态"
```

---

### Task 3: 试运行画布的实时降级描边

编辑器里试运行时，执行核逐节点推 `orchestration:node-status`（载荷 `{ runId, graphId, nodeId, status }`，`status` ∈ `running | success | failed | degraded`；整图运行的 `runId` 恒为数字，单节点测试不推）。现在视图只认 `running`（描边脉冲），`degraded` 到了也不显示，而且状态从不清空——上一轮的痕迹留到节点自己重新执行。本任务把订阅抽成 hook，补上降级描边与换轮清空。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-node-status.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphCanvas.tsx`（新 prop `degradedNodeIds`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphEditorView.tsx`（「运行实时高亮」那一段换成 hook；`GraphCanvas` 加一个 prop）
- Test: `apps/tianshu-desktop/tests/ai/use-run-node-status.test.tsx`（新建）、`graph-canvas-readonly.test.tsx`

**Interfaces:**
- Consumes: 令牌与 `.node-degraded` 规则（任务 2）。
- Produces: `useRunNodeStatus(graphId: number, enabled: boolean): RunNodeStatus`（`RunNodeStatus = { runningNodeIds: string[]; degradedNodeIds: string[] }`，类型从 hook 文件导出）；`GraphCanvasProps.degradedNodeIds?: string[]`。

- [ ] **Step 1: 写失败的测试**

(a) 新建 `tests/ai/use-run-node-status.test.tsx`（桩的写法照 `tests/ai/file-window/use-file-changed.test.ts`：`@/lib/ipc` 的 `on` 包的是 `window.ipcRenderer.on`；`vi.stubGlobal` 与 `vi.mock` 会提升到 import 之前，文件里静态 import 的顺序不用管）：

```tsx
// @vitest-environment jsdom
/**
 * useRunNodeStatus（并行汇合批 4）：试运行实时高亮——订阅节点状态推送、按图
 * 过滤，给出「运行中」与「降级」两组节点 id；载荷带 runId，换了 runId 即
 * 新一轮运行，上一轮的状态整组清掉。桩的写法照
 * tests/ai/file-window/use-file-changed.test.ts：@/lib/ipc 的 on 包的是
 * window.ipcRenderer.on，按 preload 契约注册的回调收 (event, payload) 两参。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const listeners = new Map<string, (e: unknown, p: unknown) => void>();
vi.stubGlobal("ipcRenderer", {
  on: (channel: string, cb: (e: unknown, p: unknown) => void) => {
    listeners.set(channel, cb);
    return () => listeners.delete(channel);
  },
});
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    NODE_STATUS_EVENT: "orchestration:node-status",
  }),
);

import { NODE_STATUS_EVENT } from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import { useRunNodeStatus } from "../../src-react/domains/ai/orchestration/hooks/use-run-node-status";

/** 推一条节点状态 */
function status(
  runId: number | undefined,
  nodeId: string,
  nodeStatus: string,
  graphId = 1,
) {
  listeners.get(NODE_STATUS_EVENT)?.(undefined, {
    runId,
    graphId,
    nodeId,
    status: nodeStatus,
  });
}

beforeEach(() => listeners.clear());
afterEach(cleanup);

describe("useRunNodeStatus", () => {
  it("按图过滤：运行中的节点进 runningNodeIds，别的图的事件不进来", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(5, "a", "running");
    await waitFor(() => expect(result.current.runningNodeIds).toEqual(["a"]));
    // 包进 act：act 之外推送后同步读到的仍是旧值，负断言会空过（任务 3 评审 Important 1）
    act(() => {
      status(5, "z", "running", 2);
      status(5, "z", "degraded", 2);
    });
    expect(result.current.runningNodeIds).toEqual(["a"]);
    expect(result.current.degradedNodeIds).toEqual([]);
  });

  it("降级的节点进 degradedNodeIds；同一轮里后到的状态覆盖先到的", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(5, "a", "running");
    status(5, "a", "degraded");
    status(5, "b", "degraded");
    await waitFor(() =>
      expect(result.current.degradedNodeIds).toEqual(["a", "b"]),
    );
    expect(result.current.runningNodeIds).toEqual([]);
    status(5, "a", "success");
    await waitFor(() => expect(result.current.degradedNodeIds).toEqual(["b"]));
  });

  it("换了 runId 即新一轮运行：上一轮的降级与运行中都清掉", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(5, "a", "degraded");
    status(5, "b", "running");
    await waitFor(() => expect(result.current.degradedNodeIds).toEqual(["a"]));
    status(6, "c", "running");
    await waitFor(() => expect(result.current.runningNodeIds).toEqual(["c"]));
    expect(result.current.degradedNodeIds).toEqual([]);
  });

  it("载荷不带 runId 的来源：当同一轮累加，不整组清空", async () => {
    const { result } = renderHook(() => useRunNodeStatus(1, true));
    status(undefined, "a", "degraded");
    status(undefined, "b", "running");
    await waitFor(() => expect(result.current.runningNodeIds).toEqual(["b"]));
    expect(result.current.degradedNodeIds).toEqual(["a"]);
  });

  it("enabled 为 false 不订阅；卸载即退订", () => {
    const idle = renderHook(() => useRunNodeStatus(1, false));
    expect(listeners.has(NODE_STATUS_EVENT)).toBe(false);
    idle.unmount();
    const mounted = renderHook(() => useRunNodeStatus(1, true));
    expect(listeners.has(NODE_STATUS_EVENT)).toBe(true);
    mounted.unmount();
    expect(listeners.has(NODE_STATUS_EVENT)).toBe(false);
  });
});
```

(b) `tests/ai/graph-canvas-readonly.test.tsx`：

- `renderCanvas` 加第三个参数（透传给 `GraphCanvas` 的额外 props；类型另起别名 `ExtraProps`，为了让签名保持一行——参数直接写 `Record<string, unknown>` 时 prettier 把签名折成五行，夹具会到 22 行；`{...extra}` 在 `extra` 为 `undefined` 时展开为空）：
  ```tsx
  type ExtraProps = Record<string, unknown>;

  function renderCanvas(spy: CanvasSpy, readOnly?: boolean, extra?: ExtraProps) {
    render(
      <GraphCanvas
        graph={graph}
        layouts={layouts}
        selectedId={null}
        onSelect={spy.onSelect}
        onMove={spy.onMove}
        onConnect={spy.onConnect}
        onAddNode={spy.onAddNode}
        onAddNodeAt={spy.onAddNodeAt}
        onRemoveNode={spy.onRemoveNode}
        onRemoveEdge={spy.onRemoveEdge}
        {...(readOnly === undefined ? {} : { readOnly })}
        {...extra}
      />,
    );
  }
  ```
- 文件末尾新增一组：
  ```tsx
  describe("GraphCanvas 试运行实时描边（并行汇合批 4）", () => {
    /** 渲染后取 llm 节点的 className（没带 className 这个键就是 undefined） */
    const nodeClass = (extra: Record<string, unknown>) => {
      cleanup();
      renderCanvas(makeSpy(), undefined, extra);
      return flowNodes().find((n) => n.id === "llm")?.className;
    };

    it("运行中的节点带 node-running；降级的带 node-degraded；两者都在时运行中优先", () => {
      expect(nodeClass({ runningNodeIds: ["llm"] })).toBe("node-running");
      expect(nodeClass({ degradedNodeIds: ["llm"] })).toBe("node-degraded");
      expect(
        nodeClass({ runningNodeIds: ["llm"], degradedNodeIds: ["llm"] }),
      ).toBe("node-running");
    });

    it("都不传：节点不带 className（编辑器调用点的旧行为）", () => {
      expect(nodeClass({})).toBeUndefined();
    });
  });
  ```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-run-node-status.test.tsx tests/ai/graph-canvas-readonly.test.tsx`
Expected: `use-run-node-status.test.tsx` 整个文件加载失败（找不到模块）；`graph-canvas-readonly` 新增的 2 条里第一条败（`node-degraded` 那一次拿到的是 `undefined`），第二条（都不传）是守护、本来就绿。其余全过。

- [ ] **Step 3: 实现**

(a) 新建 `hooks/use-run-node-status.ts`（整份照写）：

```ts
/**
 * 试运行实时高亮（并行汇合批 4 从 GraphEditorView 抽出）：订阅节点状态
 * 推送、按图过滤，给出「运行中」与「降级」两组节点 id。载荷带 runId——换了
 * runId 就是新一轮运行（不论从哪里触发），上一轮的状态整组清掉：否则上一轮
 * 降级过的节点、或被中断时还亮着的节点，会一直亮到它自己重新执行。
 */
import { useEffect, useMemo, useState } from "react";
import { NODE_STATUS_EVENT } from "../api/orchestration.api";
import { on } from "@/lib/ipc";

interface NodeStatusEvent {
  runId?: number;
  graphId: number;
  nodeId: string;
  status: string;
}

interface RunStatusState {
  runId: number | undefined;
  statuses: Record<string, string>;
}

/** useRunNodeStatus 的返回值 */
export interface RunNodeStatus {
  /** 执行中的节点（描边脉冲） */
  runningNodeIds: string[];
  /** 这一轮里降级过的节点（降级色描边） */
  degradedNodeIds: string[];
}

const EMPTY: RunStatusState = { runId: undefined, statuses: {} };

/** 收到一条状态：换了 runId 整组重来（不带 runId 的来源按同一轮累加），
 *  否则同一轮里按节点累加、后到的覆盖先到的 */
function reduceStatus(
  current: RunStatusState,
  event: NodeStatusEvent,
): RunStatusState {
  if (event.runId !== undefined && current.runId !== event.runId) {
    return { runId: event.runId, statuses: { [event.nodeId]: event.status } };
  }
  return {
    runId: current.runId ?? event.runId,
    statuses: { ...current.statuses, [event.nodeId]: event.status },
  };
}

/** 状态表 → 两组节点 id（保持登记先后） */
function statusesOf(statuses: Record<string, string>): RunNodeStatus {
  const idsOf = (wanted: string) =>
    Object.entries(statuses)
      .filter(([, nodeStatus]) => nodeStatus === wanted)
      .map(([nodeId]) => nodeId);
  return {
    runningNodeIds: idsOf("running"),
    degradedNodeIds: idsOf("degraded"),
  };
}

export function useRunNodeStatus(
  graphId: number,
  enabled: boolean,
): RunNodeStatus {
  const [state, setState] = useState<RunStatusState>(EMPTY);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    return on(NODE_STATUS_EVENT, (_event, payload) => {
      const event = payload as NodeStatusEvent;
      if (event.graphId !== graphId) {
        return;
      }
      setState((current) => reduceStatus(current, event));
    });
  }, [graphId, enabled]);
  return useMemo(() => statusesOf(state.statuses), [state.statuses]);
}
```

（`on` 来自 `@/lib/ipc`，`NODE_STATUS_EVENT` 来自 `../api/orchestration.api`——与视图文件原来的 import 同源。）
（执行期订正，2026-12-25：这个代码块之后又被改过两处，以那两处为准——任务 5 的 Step 5b 给订阅加了换图即清空，任务 7 的 Step 5b 第 3 条给头注释补了一句；Step 1 (a) 的测试文件同样多了一条换图用例。）

(b) `GraphCanvas.tsx`：

- props 加 `/** 降级的节点（试运行实时描边：静态降级色描边，并行汇合批 4） */ degradedNodeIds?: string[];`（放在 `runningNodeIds` 之后）；`CanvasFlow` 的参数解构里加 `degradedNodeIds`。
- 「className 的选取」抽成小函数（放在 `buildCardData` 之后）：
  ```ts
  /** 试运行实时描边（globals.css 的 node-running 脉冲 / node-degraded 静态
   *  描边）：运行中优先；都不是就不带 className 这个键 */
  function liveNodeProps(
    id: string,
    running?: string[],
    degraded?: string[],
  ): { className?: "node-running" | "node-degraded" } {
    const live = running?.includes(id)
      ? "node-running"
      : degraded?.includes(id)
        ? "node-degraded"
        : undefined;
    return live ? { className: live } : {};
  }
  ```
- `nodes` 的 useMemo 里，注释「试运行实时高亮（globals.css 的 node-running 描边脉冲）」与其下三行的展开换成一行 `...liveNodeProps(n.id, runningNodeIds, degradedNodeIds),`（注释改成「试运行实时高亮：运行中脉冲 / 降级描边」）；deps 数组加 `degradedNodeIds`。文件头注释补一句。
- deps 数组有七项之后 prettier 会把它折成九行，而 `CanvasFlow` 是 297 行的存量超限函数——多出来的七行要用同等抽取抵掉。把终点节点那个分支（`n.id === END_NODE_ID` 后面的整个对象字面量）抽成 `liveNodeProps` 之后的小函数，memo 里换成一行 `? endMarkerNode(n, selectedId, readOnly)`：

```ts
/** 终点标记节点：END 可拖拽调布局（落点持久化 graphJson.endPosition），
 *  仍不可删（终点语义由边声明，删标记无意义）；只读运行模式下一并禁拖 */
function endMarkerNode(
  n: CanvasNode,
  selectedId: string | null,
  readOnly?: boolean,
): EndMarkerNode {
  return {
    id: n.id,
    type: "end",
    position: n.position,
    data: {},
    selected: n.id === selectedId,
    draggable: !readOnly,
    deletable: false,
  };
}
```

改完 `CanvasFlow` 293 行（比改前短）、memo 回调 19 行——请数一遍并写进报告。
（执行期订正，2026-12-25：原文只写「deps 数组加 `degradedNodeIds`」，没数 prettier 的折行——实现者按约束上报 `CanvasFlow` 297 → 304，控制器裁定，同任务 1 的 `toCanvas`。）

(c) `GraphEditorView.tsx`：把「运行实时高亮」那一整段（`const [nodeStatus, setNodeStatus] = useState…` 起，到订阅的 `useEffect` 的 `}, [graphId, isNew]);` 止）换成：

```ts
  // ── 运行实时高亮：订阅节点状态推送，给出运行中与降级两组节点 ──
  const { runningNodeIds, degradedNodeIds } = useRunNodeStatus(
    graphId,
    !isNew,
  );
```

`<GraphCanvas … runningNodeIds={runningNodeIds}>` 之后加 `degradedNodeIds={degradedNodeIds}`；加 `import { useRunNodeStatus } from "../hooks/use-run-node-status";`。`import { on } from "@/lib/ipc";` 与 orchestration.api 那组 import 里的 `NODE_STATUS_EVENT` 在这个文件里不再有别处使用——删掉（`GraphApi` / `GraphRecord` / `GraphTemplate` 等其余成员保留；eslint 会把没用到的 import 当错误）。

- [ ] **Step 4: 跑测试确认它绿**

Run: 同 Step 2。
Expected: 两个文件全过（hook 5 条；`graph-canvas-readonly` 比任务 2 完成时再多二条）。

- [ ] **Step 5: 回归与类型检查**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-editor-view.test.tsx tests/ai/graph-canvas.test.tsx tests/ai/run-graph-canvas.test.tsx tests/ai/graph-run-detail.test.tsx && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 测试全过；typecheck 退出码 0。

- [ ] **Step 5b: 带上任务 2 评审留下的三条小项**（执行期订正，2026-12-25）

1. **暗色覆盖挪到项目惯例的位置。** 项目的惯例是亮色值在 `globals.css` 的 `@theme`、暗色值逐项在 `skins.css` 的「深色模式变量集」里覆盖（该文件头注释写明）。把任务 2 放在 `globals.css` 里的这一段（连注释与其后的一个空行）删掉：
   ```css
   /* 降级状态色的暗色变体：亮色底上要深、暗色底上要亮 */
   [data-mode="dark"] {
     --color-degraded: hsl(42 92% 58%);
   }
   ```
   在 `apps/tianshu-desktop/src-react/styles/skins.css` 的第一个 `[data-mode="dark"] { … }` 块里、`--color-destructive-foreground: hsl(0 0% 98%);` 之后加：
   ```css
     /* 降级状态色（并行汇合批 4）：亮色值在 globals.css 的 @theme；暗色底上要亮 */
     --color-degraded: hsl(42 92% 58%);
   ```
2. `globals.css` 里令牌上方注释的「琥珀告警色，同 uitest 状态徽标」改成「琥珀告警色，与 uitest 状态徽标同一色系」（uitest 的徽标用的是 Tailwind 调色板的 `amber-700` / `amber-300`，不是这个值）。
3. `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/nodes/NodeCard.tsx` 里 `cardBorderClass` 的 JSDoc「卡片描边：runState 在场时状态描边优先（success 主题色 / failed 危险色 / skipped 边框色，选中态叠加 ring）；否则维持编辑态（选中主题色、start emerald、普通边框色）」改成「卡片描边：runState 在场时按 `RUN_BORDER_CLASS` 取状态描边（选中态叠加 ring）；否则维持编辑态（选中主题色、start emerald、普通边框色）」。

样式表守卫随之改写——`tests/ai/graph-canvas-readonly.test.tsx` 里任务 2 加的那条「降级色令牌、它的暗色覆盖与试运行降级描边都写在 globals.css 里」整条换成：

```tsx
  it("降级色令牌与描边规则在 globals.css 里，暗色覆盖在 skins.css 里", async () => {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const read = (name: string) =>
      readFile(resolve(__dirname, `../../src-react/styles/${name}`), "utf-8");
    const globals = await read("globals.css");
    const skins = await read("skins.css");
    // 锚定 @theme 块：工具类能不能编译全靠这一条声明
    expect(globals).toMatch(/@theme\s*\{[^}]*--color-degraded:/);
    expect(globals).not.toMatch(
      /\[data-mode="dark"\]\s*\{[^}]*--color-degraded:/,
    );
    expect(globals).toContain(".react-flow__node.node-degraded");
    expect(skins).toMatch(/\[data-mode="dark"\]\s*\{[^}]*--color-degraded:/);
  });
```

先改测试跑一遍看它红（`skins.css` 里还没有令牌、`globals.css` 里还有暗色块），再改样式表跑绿。`globals.css` 里另有一处 `[data-mode="dark"] .app-logo`，所以负断言锚定的是「块内有 `--color-degraded`」，不是整个选择器串。

提交时在 Step 6 的清单之外再加：`apps/tianshu-desktop/src-react/domains/ai/orchestration/components/nodes/NodeCard.tsx`（prettier、eslint、add 都要）与 `apps/tianshu-desktop/src-react/styles/globals.css`、`apps/tianshu-desktop/src-react/styles/skins.css`（只 add）。回归多跑一个 `tests/ai/run-graph-canvas.test.tsx`。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-node-status.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphCanvas.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphEditorView.tsx apps/tianshu-desktop/tests/ai/use-run-node-status.test.tsx apps/tianshu-desktop/tests/ai/graph-canvas-readonly.test.tsx && cd apps/tianshu-desktop && npx eslint src-react/domains/ai/orchestration/hooks/use-run-node-status.ts src-react/domains/ai/orchestration/components/GraphCanvas.tsx src-react/domains/ai/orchestration/views/GraphEditorView.tsx tests/ai/use-run-node-status.test.tsx tests/ai/graph-canvas-readonly.test.tsx && cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-node-status.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphCanvas.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/views/GraphEditorView.tsx apps/tianshu-desktop/tests/ai/use-run-node-status.test.tsx apps/tianshu-desktop/tests/ai/graph-canvas-readonly.test.tsx
git commit -m "feat(graph-editor): 试运行画布实时标出降级节点；节点状态订阅抽成 hook，换一轮运行即清空"
```

---
### Task 4: 轨迹视图的降级表现与降级提示块合一

运行历史里展开一行，看到的是轨迹视图（`GraphRunTraceView`）：每个节点一行，行头是状态色点 + 节点名。降级条目现在的行头是成功色，只有展开后才能在底部看到「已降级继续（原失败原因）」。本任务让降级行在行头就看得出来，并把三份重复的降级提示块（轨迹视图、节点运行详情弹窗、单节点测试弹窗）合成一个共享组件。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/trace-fallback-notice.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts`（加 `RowTone` / `rowTone`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunTraceView.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/components/node-run-dialog.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx`
- Test: `apps/tianshu-desktop/tests/ai/trace-degrade.test.ts`、`graph-run-trace-view.test.tsx`、`node-run-dialog.test.tsx`（`node-test-dialog.test.tsx` 里已有的三条降级提示用例保持绿）

**Interfaces:**
- Consumes: `isDegradedEntry`（任务 2）、工具类 `text-degraded` / `bg-degraded` / `bg-degraded/10`（任务 2）、文案键 `chat:automation.runs.statusDegraded`（任务 2）。
- Produces: `RowTone`、`rowTone(entry: TraceEntry): RowTone`（`trace-degrade.ts`）；共享组件默认导出 `FallbackNotice({ fallback: { code: string; message: string }; titleKey?: string })`（`components/trace-fallback-notice.tsx`，`titleKey` 缺省 `"chat:orchestration.trace.fallback"`）——任务 7 改同一个文件里的别的函数。

- [ ] **Step 1: 写失败的测试**

(a) `tests/ai/trace-degrade.test.ts`：import 里加上 `rowTone`，文件末尾追加：

```ts
describe("rowTone", () => {
  it("降级条目取 degraded，其余按状态", () => {
    expect(
      rowTone(entry("a", "甲", { fallback: { code: "x", message: "m" } })),
    ).toBe("degraded");
    expect(rowTone(entry("a", "甲"))).toBe("success");
    expect(rowTone(entry("a", "甲", { status: "failed" }))).toBe("failed");
  });
});
```

(b) `tests/ai/graph-run-trace-view.test.tsx` 文件末尾追加（`renderView` 与 `entries` 是文件里已有的）：

```tsx
describe("降级条目（并行汇合批 4，设计 §8）", () => {
  const degraded: TraceEntry[] = [
    {
      id: "fetch",
      name: "抓取",
      status: "success",
      startedAt: "2026-12-25T08:00:00.000Z",
      durationMs: 300,
      outputPreview: "暂无数据",
      fallback: { code: "http_500", message: "服务端错误" },
    },
  ];

  it("行头用降级色并带「降级继续」小字；展开后降级块列出原因（可断行）", () => {
    renderView(<GraphRunTraceView trace={degraded} />);
    const name = screen.getByText("抓取");
    expect(name.className).toContain("text-degraded");
    expect(name.previousElementSibling?.className).toContain("bg-degraded");
    expect(
      screen.getByText("chat:automation.runs.statusDegraded"),
    ).toBeTruthy();
    fireEvent.click(name);
    expect(
      screen.getByText("chat:orchestration.trace.fallback").className,
    ).toContain("text-degraded");
    expect(screen.getByText("http_500: 服务端错误").className).toContain(
      "break-all",
    );
  });

  it("没有降级的成功条目外观不变：主色、没有小字", () => {
    renderView(<GraphRunTraceView trace={entries} />);
    expect(screen.getByText("收集").className).toContain("text-primary");
    expect(
      screen.queryByText("chat:automation.runs.statusDegraded"),
    ).toBeNull();
  });
});
```

(c) `tests/ai/node-run-dialog.test.tsx`：`renderDialog` 加第二个参数（缺省用文件里已有的 `trace`）：

```tsx
function renderDialog(occurrence: number | null, entries: TraceEntry[] = trace) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <NodeRunDialog
        run={run}
        trace={entries}
        occurrence={occurrence}
        onClose={() => {}}
        onNavigate={() => {}}
      />
    </QueryClientProvider>,
  );
}
```

文件末尾追加：

```tsx
describe("NodeRunDialog 降级继续标注（并行汇合批 4）", () => {
  const degraded: TraceEntry[] = [
    {
      id: "fetch",
      name: "抓取",
      status: "success",
      startedAt: "2026-12-25T08:00:00.000Z",
      durationMs: 300,
      outputPreview: "暂无数据",
      fallback: { code: "http_500", message: "服务端错误" },
    },
  ];

  it("摘要页出降级块：标题 + 原因，长原因可断行", async () => {
    runNodes.mockResolvedValue([]);
    renderDialog(0, degraded);
    expect(
      await screen.findByText("chat:orchestration.trace.fallback"),
    ).toBeTruthy();
    expect(screen.getByText("http_500: 服务端错误").className).toContain(
      "break-all",
    );
  });
});
```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/trace-degrade.test.ts tests/ai/graph-run-trace-view.test.tsx tests/ai/node-run-dialog.test.tsx tests/ai/node-test-dialog.test.tsx`
Expected: 3 处红——`trace-degrade.test.ts` 的 `rowTone` 那条败（`TypeError: rowTone is not a function`——模块是任务 2 建的、只缺这一个导出，文件其余用例照过）；轨迹视图那条降级用例败（名称是 `text-primary`）；节点运行弹窗那条败（原因行没有 `break-all`）。其余全过：轨迹视图第二条（没有降级的成功条目）是守护、`node-test-dialog` 的三条降级提示用例是守护。

- [ ] **Step 3: 实现**

(a) `lib/trace-degrade.ts` 末尾追加：

```ts
/** 轨迹行的色调：状态四态之外，「降级」单独一色 */
export type RowTone = TraceEntry["status"] | "degraded";

/** 轨迹行按色调取色：降级条目用降级色，其余按状态 */
export function rowTone(entry: TraceEntry): RowTone {
  return isDegradedEntry(entry) ? "degraded" : entry.status;
}
```

(b) 新建 `components/trace-fallback-notice.tsx`：

```tsx
// src-react/domains/ai/orchestration/components/trace-fallback-notice.tsx
/**
 * 「已降级继续」提示块（并行汇合批 4 合一）：节点失败后按出错策略以默认值
 * 继续——轨迹视图、节点运行详情弹窗、单节点测试弹窗三处共用。原因行可断行：
 * 没有空格的长串（响应体、堆栈）不横向撑开容器。
 */
import { useTranslation } from "react-i18next";

/** 降级提示：标题 + 原因（`code: message`）；单节点测试弹窗的标题换成它
 *  自己的说法 */
export default function FallbackNotice({
  fallback,
  titleKey = "chat:orchestration.trace.fallback",
}: {
  fallback: { code: string; message: string };
  titleKey?: string;
}) {
  const { t } = useTranslation("chat");
  return (
    <div className="flex flex-col gap-0.5 rounded-md bg-degraded/10 p-1.5">
      <p className="text-xs font-medium text-degraded">{t(titleKey)}</p>
      <p className="text-xs break-all text-foreground/80">
        {fallback.code}: {fallback.message}
      </p>
    </div>
  );
}
```

(c) `GraphRunTraceView.tsx`：

- `DOT_CLASSES` / `TEXT_CLASSES` 的类型改成 `Record<RowTone, string>`，各加一行 `degraded: "bg-degraded"` / `degraded: "text-degraded"`。
- `TraceRow` 里两处取色由 `entry.status` 改成 `rowTone(entry)`；行头那段「等待审批」小字（`{entry.status === "interrupted" && ( <span …> … </span> )}` 五行）换成一行 `<RowNote entry={entry} />`，并在 `TraceRow` 之前新增这个小组件（TraceRow 本身应当比改前短）：
  ```tsx
  /** 行头的小字注记：挂起待审批 / 降级继续（都不占状态色的位置） */
  function RowNote({ entry }: { entry: TraceEntry }) {
    const { t } = useTranslation(["chat"]);
    if (entry.status === "interrupted") {
      return (
        <span className="text-xs text-muted-foreground">
          {t("chat:orchestration.trace.awaitApproval")}
        </span>
      );
    }
    if (isDegradedEntry(entry)) {
      return (
        <span className="text-xs text-degraded">
          {t("chat:automation.runs.statusDegraded")}
        </span>
      );
    }
    return null;
  }
  ```
- `TraceDetail` 里那段十行的降级块（`{entry.fallback && ( <div …> … </div> )}`）换成一行 `{entry.fallback && <FallbackNotice fallback={entry.fallback} />}`（TraceDetail 也应当比改前短）。
- import：`isDegradedEntry` / `rowTone` / `type RowTone` 来自 `../lib/trace-degrade`，`FallbackNotice` 是 `./trace-fallback-notice` 的默认导出。
- `TraceEntry.fallback` 的注释「降级继续标记（llm 节点 onError=defaultValue）」改成「降级继续标记（节点 `onError=defaultValue`——并行汇合批 1 起全部可执行节点类型）」；文件头注释补一句降级行的说明。

(d) `node-run-dialog.tsx`：删掉 `FallbackBlock`（连同它上方两行注释），两处调用改成 `<FallbackNotice fallback={…} />`（摘要页一处、错误页一处；调用所在函数的行数不变）；import 共享组件（`@/domains/ai/orchestration/components/trace-fallback-notice` 的默认导出，放在 `GraphRunTraceView` 那行类型 import 之后）。

(e) `NodeTestDialog.tsx`：本地的 `FallbackNotice` 函数（连注释）换成下面这个薄包装，调用点 `<FallbackNotice fallback={result.fallback} />` 改成 `<TestFallbackNotice fallback={result.fallback} />`（调用点仍是一行——主函数不得变长）；import 共享组件：

```tsx
/** 单节点测试的降级提示：节点失败后按出错策略用了默认值——标题用它自己的
 *  说法，其余与轨迹视图共用同一个块 */
function TestFallbackNotice({
  fallback,
}: {
  fallback: { code: string; message: string };
}) {
  return (
    <FallbackNotice
      fallback={fallback}
      titleKey="chat:orchestration.editor.testNodeFallback"
    />
  );
}
```

- [ ] **Step 4: 跑测试确认它绿**

Run: 同 Step 2。
Expected: 四个文件全过（`trace-degrade` 4 条、轨迹视图原条数加二、节点运行弹窗原条数加一、`node-test-dialog` 条数不变）。

- [ ] **Step 5: 回归与类型检查**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-history-cancel.test.tsx tests/ai/graph-run-history-resume.test.tsx tests/ai/run-history-panel.test.tsx tests/ai/graph-run-detail.test.tsx tests/ai/graph-editor-view.test.tsx && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 测试全过；typecheck 退出码 0。

- [ ] **Step 5b: 带上任务 2 评审留下的两条测试补强**（执行期订正，2026-12-25；都是守护或小补）

1. `tests/ai/trace-degrade.test.ts` 的 `describe("isDegradedEntry")` 用例末尾补一条断言——`status === "success"` 这半边原先没有测试钉住（把实现改成 `Boolean(entry.fallback)` 全绿）：
   ```ts
       expect(
         isDegradedEntry(
           entry("a", "甲", {
             status: "failed",
             fallback: { code: "x", message: "m" },
           }),
         ),
       ).toBe(false);
   ```
2. `tests/ai/run-graph-canvas.test.tsx` 的 `describe("nodeRunStates（同节点末次覆盖）")` 末尾追加一条守护（任务 2 的实现下本来就绿）：
   ```ts
     it("先降级、后正常成功：末次折回 success", () => {
       const trace = [
         {
           ...makeTraceEntry("a", "success", 100),
           fallback: { code: "x", message: "m" },
         },
         makeTraceEntry("a", "success", 120),
       ];
       expect(nodeRunStates(trace).get("a")?.status).toBe("success");
     });
   ```

提交时在 Step 6 的清单之外再加 `apps/tianshu-desktop/tests/ai/run-graph-canvas.test.tsx`（prettier、eslint、add 都要）；Step 2 / Step 4 的测试命令多带这个文件。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/components/trace-fallback-notice.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunTraceView.tsx apps/tianshu-desktop/src-react/domains/ai/automation/components/node-run-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/tests/ai/trace-degrade.test.ts apps/tianshu-desktop/tests/ai/graph-run-trace-view.test.tsx apps/tianshu-desktop/tests/ai/node-run-dialog.test.tsx && cd apps/tianshu-desktop && npx eslint src-react/domains/ai/orchestration/components/trace-fallback-notice.tsx src-react/domains/ai/orchestration/lib/trace-degrade.ts src-react/domains/ai/orchestration/components/GraphRunTraceView.tsx src-react/domains/ai/automation/components/node-run-dialog.tsx src-react/domains/ai/orchestration/components/NodeTestDialog.tsx tests/ai/trace-degrade.test.ts tests/ai/graph-run-trace-view.test.tsx tests/ai/node-run-dialog.test.tsx && cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/components/trace-fallback-notice.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunTraceView.tsx apps/tianshu-desktop/src-react/domains/ai/automation/components/node-run-dialog.tsx apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/tests/ai/trace-degrade.test.ts apps/tianshu-desktop/tests/ai/graph-run-trace-view.test.tsx apps/tianshu-desktop/tests/ai/node-run-dialog.test.tsx
git commit -m "feat(graph-editor): 轨迹视图在行头标出降级节点；三份降级提示块合成一个共享组件"
```

---

### Task 5: 运行记录列表的「含降级节点」标记

运行记录列表（`GraphRunHistoryDialog`，编辑器与列表页共用）里，一次有节点降级的运行状态仍是「成功」，与干干净净的成功分不开。本任务给这样的行加一个小标记，悬停列出节点与原因。数据从 trace 现算，不加列。

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts`（加 `degradedTooltip`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`en-US/chat.json`（`orchestration.runs` 下一个键）
- Test: `apps/tianshu-desktop/tests/ai/trace-degrade.test.ts`、`graph-run-history-degraded.test.tsx`（新建）

**Interfaces:**
- Consumes: `degradedNodes` / `DegradedNode`（任务 2）、工具类 `border-degraded/40` / `bg-degraded/10` / `text-degraded`（任务 2）。
- Produces: `degradedTooltip(nodes: DegradedNode[]): string`（`trace-degrade.ts`；执行期订正，2026-12-25：已被任务 7 的 Step 5b 取代——多了第二个参数 `t`，行里的分隔符走文案键）。

- [ ] **Step 1: 写失败的测试**

(a) `tests/ai/trace-degrade.test.ts`：import 里加上 `degradedTooltip`，文件末尾追加：

```ts
describe("degradedTooltip", () => {
  it("一行一个节点：名称、多轮降级标出次数、原因", () => {
    expect(
      degradedTooltip([
        { id: "a", name: "抓取", reason: "http_500: 服务端错误", count: 2 },
        { id: "b", name: "通知", reason: "llm_timeout: 超时", count: 1 },
      ]),
    ).toBe("抓取 ×2：http_500: 服务端错误\n通知：llm_timeout: 超时");
  });
});
```

(b) 新建 `tests/ai/graph-run-history-degraded.test.tsx`（桩与夹具照 `tests/ai/graph-run-history-cancel.test.tsx`；不 mock react-i18next，出的是中文文案）：

```tsx
// @vitest-environment jsdom
/**
 * GraphRunHistoryDialog 的「含降级节点」标记（并行汇合批 4，设计 §8）：成功
 * 的运行里有降级过的节点（trace 条目 success + fallback）时，成功徽标旁出小
 * 标记，悬停按节点列出原因与次数；没有降级条目的成功运行不出（升级前存的
 * 运行记录外观不变）；失败的运行不出（原因已经显示在行内）。不 mock
 * react-i18next（先例 graph-run-history-cancel.test.tsx，出中文文案）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const runs = vi.fn();
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: { runs: (...a: unknown[]) => runs(...a) },
    GRAPH_CHANGED_EVENT: "orchestration:graphs-changed",
  }),
);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/ipc", () => ({ invoke: vi.fn(), on: () => () => {} }));

import GraphRunHistoryDialog from "../../src-react/domains/ai/orchestration/components/GraphRunHistoryDialog";

const MARKER = "含降级节点";

function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <GraphRunHistoryDialog open onOpenChange={() => {}} graphId={1} />
    </QueryClientProvider>,
  );
}

/** trace 条目（缺省成功） */
const entry = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  status: "success",
  startedAt: "2026-12-25T08:00:00.000Z",
  durationMs: 100,
  ...extra,
});

/** RunRecord 最小形状（同 graph-run-history-cancel.test.tsx） */
function run(over: Record<string, unknown>) {
  return {
    id: 9,
    taskId: null,
    taskName: "g",
    attempt: 1,
    triggerType: "manual",
    startedAt: "2026-10-08T10:00:00Z",
    durationMs: 100,
    sessionId: null,
    ...over,
  };
}

/** 带节点轨迹的运行（缺省成功；失败用例经 over 覆盖 status——`run()` 本身不带
 *  status，不补的话状态格恒为空） */
const withTrace = (entries: object[], over: Record<string, unknown> = {}) =>
  run({ status: "success", ...over, graphTrace: JSON.stringify(entries) });

describe("运行记录的「含降级节点」标记", () => {
  afterEach(cleanup);
  beforeEach(() => vi.clearAllMocks());

  it("成功的运行里有降级节点：徽标旁出标记，悬停按节点列出原因与次数", async () => {
    runs.mockResolvedValue({
      total: 1,
      items: [
        withTrace([
          entry("fetch", "抓取", {
            fallback: { code: "http_500", message: "服务端错误" },
          }),
          entry("fetch", "抓取", {
            fallback: { code: "http_500", message: "服务端错误" },
          }),
          entry("notify", "通知"),
        ]),
      ],
    });
    renderDialog();
    const marker = await screen.findByText(MARKER);
    expect(marker.getAttribute("title")).toBe(
      "抓取 ×2：http_500: 服务端错误",
    );
    // 与成功徽标同格相邻
    expect(screen.getByText("成功").parentElement).toBe(marker.parentElement);
  });

  it("没有降级条目的成功运行（含升级前存的记录）不出标记；失败的运行也不出", async () => {
    runs.mockResolvedValue({
      total: 2,
      items: [
        withTrace([entry("a", "甲"), entry("b", "乙")]),
        withTrace(
          [
            entry("c", "丙", {
              status: "failed",
              error: { code: "x", message: "y" },
            }),
            entry("d", "丁", { fallback: { code: "z", message: "w" } }),
          ],
          { id: 10, status: "failed", error: "node:c x: y" },
        ),
      ],
    });
    renderDialog();
    await screen.findByText("成功");
    expect(screen.queryByText(MARKER)).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/trace-degrade.test.ts tests/ai/graph-run-history-degraded.test.tsx`
Expected: `trace-degrade.test.ts` 的 `degradedTooltip` 那条败（`TypeError: degradedTooltip is not a function`——模块已存在、只缺这一个导出，文件其余 4 条照过）；新测试文件第一条败（找不到「含降级节点」），第二条是守护、本来就绿。

- [ ] **Step 3: 实现**

(a) `lib/trace-degrade.ts` 末尾追加：

```ts
/** 运行记录「含降级节点」的悬停清单：一行一个节点——名称（多轮降级标出
 *  次数）、原因 */
export function degradedTooltip(nodes: DegradedNode[]): string {
  return nodes
    .map((node) => {
      const times = node.count > 1 ? ` ×${node.count}` : "";
      return `${node.name}${times}：${node.reason}`;
    })
    .join("\n");
}
```

（执行期订正，2026-12-25：(a) 的代码块已被任务 7 的 Step 5b 取代——`degradedTooltip` 多了第二个参数 `t`，行里的分隔符走文案键 `chat:orchestration.runs.degradedLine`；(b) 代码块里的 `title={degradedTooltip(nodes)}` 随之改成 `degradedTooltip(nodes, t)`。）

(b) `GraphRunHistoryDialog.tsx`：

- import：`degradedNodes` / `degradedTooltip` / `type DegradedNode` 来自 `../lib/trace-degrade`；`type RunRecord` 来自 `@/domains/ai/automation/api/automation.api`。
- 默认导出之前新增两个小组件：
  ```tsx
  /** 「含降级节点」小标记：悬停列出降级的节点与原因 */
  function DegradedMarker({ nodes }: { nodes: DegradedNode[] }) {
    const { t } = useTranslation(["chat"]);
    return (
      <Badge
        variant="outline"
        className="border-degraded/40 bg-degraded/10 text-degraded"
        title={degradedTooltip(nodes)}
      >
        {t("chat:orchestration.runs.degradedMarker")}
      </Badge>
    );
  }

  /** 成功行的状态格：成功徽标；这次运行里有降级过的节点时旁边加小标记
   *  （数据从 trace 现算，不加列） */
  function SuccessCell({ run }: { run: RunRecord }) {
    const { t } = useTranslation(["chat"]);
    const degraded = degradedNodes(parseTrace(run.graphTrace));
    return (
      <span className="flex items-center gap-1.5">
        <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border-0">
          {t("chat:automation.runs.statusSuccess")}
        </Badge>
        {degraded.length > 0 && <DegradedMarker nodes={degraded} />}
      </span>
    );
  }
  ```
- 状态格里成功徽标那五行的 `{run.status === "success" && ( <Badge …> … </Badge> )}` 换成 `{run.status === "success" && <SuccessCell run={run} />}`（这一行超过 80 列，prettier 会折成三行——`{run.status === "success" && (`、`<SuccessCell run={run} />`、`)}`；主函数净减两行，改完应当是 266 行）；文件头注释补一句。

(c) 两份语言包的 `orchestration.runs` 块，`"title"` 那一行之后插入——

zh-CN：
```text
      "degradedMarker": "含降级节点",
```
en-US：
```text
      "degradedMarker": "Degraded nodes",
```

- [ ] **Step 4: 跑测试确认它绿**

Run: 同 Step 2。
Expected: 两个文件全过（`trace-degrade` 5 条、新文件 2 条）。

- [ ] **Step 5: 回归与类型检查**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-run-history-cancel.test.tsx tests/ai/graph-run-history-resume.test.tsx tests/ai/graph-ai-instruction.test.ts tests/ai/graph-editor-view.test.tsx && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 测试全过；typecheck 退出码 0。

- [ ] **Step 5b: 带上任务 3 评审留下的一条——换图即清空**（执行期订正，2026-12-25）

路由里的 `<GraphEditorView />` 没有 `key`：从一张图的编辑器直接切到另一张图，视图实例不重建，`useRunNodeStatus` 只是重新订阅、状态不清——上一张图的「运行中」脉冲与「降级」描边会留在这一张图的画布上，直到这一张图第一次推带 `runId` 的状态。先写测试。

`tests/ai/use-run-node-status.test.tsx` 的 `describe("useRunNodeStatus")` 末尾追加：

```tsx
  it("换图即清空：graphId 变了，上一张图的运行中与降级都不留", async () => {
    const { result, rerender } = renderHook(
      ({ id }: { id: number }) => useRunNodeStatus(id, true),
      { initialProps: { id: 1 } },
    );
    status(5, "a", "degraded");
    status(5, "b", "running");
    await waitFor(() => expect(result.current.degradedNodeIds).toEqual(["a"]));
    rerender({ id: 2 });
    await waitFor(() =>
      expect(result.current).toEqual({
        runningNodeIds: [],
        degradedNodeIds: [],
      }),
    );
  });
```

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/use-run-node-status.test.tsx`
Expected: 新增那条红（`waitFor` 超时——读到的仍是 `["a"]` / `["b"]`），其余 5 条绿。

再改 `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-node-status.ts` 的订阅：`if (!enabled) {` / `return;` / `}` 那三行换成下面四行（守卫去掉花括号，省下的两行给这一句与它的注释；改完这个函数 20 行，正好在上限内——请数一遍并写进报告）：

```ts
    if (!enabled) return;
    // 换图即整组清空：路由复用同一个视图实例（没有 key），上一张图的高亮
    // 不该留到这一张图上
    setState(EMPTY);
```

Run: 同上。
Expected: 6 条全过。

提交时在 Step 6 的清单之外再加 `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-node-status.ts` 与 `apps/tianshu-desktop/tests/ai/use-run-node-status.test.tsx`（prettier、eslint、add 都要）；回归多带 `tests/ai/graph-canvas-readonly.test.tsx`。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx apps/tianshu-desktop/tests/ai/trace-degrade.test.ts apps/tianshu-desktop/tests/ai/graph-run-history-degraded.test.tsx && cd apps/tianshu-desktop && npx eslint src-react/domains/ai/orchestration/lib/trace-degrade.ts src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx tests/ai/trace-degrade.test.ts tests/ai/graph-run-history-degraded.test.tsx && cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx apps/tianshu-desktop/tests/ai/trace-degrade.test.ts apps/tianshu-desktop/tests/ai/graph-run-history-degraded.test.tsx
git commit -m "feat(graph-editor): 运行记录里成功的运行带降级节点时标出「含降级节点」，悬停列出原因"
```

---

### Task 6: 引擎两处小修

两处都是「报错在末尾 / 在手边，却没带到用户看得到的地方」：

1. 代码节点的 stderr 收集器（`execScript`）收满 64KB 后只留头部，把后面的静默丢掉——脚本很吵时末尾的真报错看不到，也没有标注。改成首尾保留收集器：头部留一半，其余额度给滚动更新的末尾，中间标注省略了多少；给出串连标注在内不超过上限。
2. 循环节点 `continue` 模式全部项失败时抛 `iterate_all_failed`，不带详情——弹窗与轨迹里只剩错误码和一句指向「errorOutput 死信」的话，而全败时根本没有写死信。改成把各项原因（死信行）放进 `detail`。

stdout 的收集不动。

**Files:**
- Create: `packages/tianshu-core/src/graph-executor/node-handlers/output-collector.ts`
- Modify: `packages/tianshu-core/src/graph-executor/node-handlers/code.ts`（`execScript` 的 stderr 收集、`CODE_OUTPUT_LIMIT` 上方那条注释）
- Modify: `packages/tianshu-core/src/graph-executor/node-handlers/iterate.ts`（全败分支）
- Modify: `apps/tianshu-server/src/core/graph/executor-runtime.ts`（一句注释）
- Test: `packages/tianshu-core/src/graph-executor/node-handlers/output-collector.test.ts`（新建）、`code-exec-script.test.ts`（新建）、`packages/tianshu-core/src/graph-executor/executor-ports.test.ts`（`clipDetail` 边界）、`apps/tianshu-desktop/tests/ai/graph-nodes-extra.test.ts`

**Interfaces:**
- Consumes: `clipDetail`（`node-support.ts`，既有）。
- Produces: `createTailKeeper(limit: number): TailKeeper`（`TailKeeper = { push(chunk: string): void; text(): string }`）、常量 `TAIL_MARKER_RESERVE = 24`（`output-collector.ts`；后续任务不消费）。

- [ ] **Step 1: 写失败的测试与守护**

(a) 新建 `packages/tianshu-core/src/graph-executor/node-handlers/output-collector.test.ts`：

```ts
/** 首尾保留收集器（并行汇合批 4）：stderr 这类「报错在末尾」的流，收满上限后
 *  不再整段丢弃后续内容——头部留一半、其余额度给滚动更新的末尾，中间省略
 *  多少记数；给出串连标注在内不超过上限 */
import { describe, expect, it } from "vitest";
import { createTailKeeper, TAIL_MARKER_RESERVE } from "./output-collector";

describe("createTailKeeper", () => {
  it("不超限：原样拼回", () => {
    const keeper = createTailKeeper(100);
    for (const chunk of ["a".repeat(30), "b".repeat(30), "c".repeat(30)]) {
      keeper.push(chunk);
    }
    expect(keeper.text()).toBe(
      "a".repeat(30) + "b".repeat(30) + "c".repeat(30),
    );
  });

  it("超限：头部留一半、末尾留其余额度，中间标注省略的字符数；总长不超过上限", () => {
    const keeper = createTailKeeper(1000);
    keeper.push(`${"头".repeat(600)}${"中".repeat(400)}${"尾".repeat(600)}`);
    const text = keeper.text();
    const tailLength = 500 - TAIL_MARKER_RESERVE;
    const dropped = 1600 - 500 - tailLength;
    expect(text).toBe(
      `${"头".repeat(500)}…（已省略 ${dropped} 字符）…${"尾".repeat(tailLength)}`,
    );
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text).not.toContain("中");
  });

  it("分块到达与一次到达结果相同；没丢的时候不出现标注", () => {
    const stream = `${"甲".repeat(150)}${"乙".repeat(150)}`;
    const whole = createTailKeeper(200);
    whole.push(stream);
    const pieces = createTailKeeper(200);
    for (let i = 0; i < stream.length; i += 7) {
      pieces.push(stream.slice(i, i + 7));
    }
    expect(pieces.text()).toBe(whole.text());
    expect(whole.text()).toContain("…（已省略 ");
    const quiet = createTailKeeper(200);
    quiet.push("短");
    expect(quiet.text()).toBe("短");
  });
});
```

(b) 新建 `packages/tianshu-core/src/graph-executor/node-handlers/code-exec-script.test.ts`（真起一个 `node` 进程跑脚本；不起模型、不落库）：

```ts
/** execScript 的输出收集（并行汇合批 4）：stderr 超过收集上限时留首尾并标注
 *  ——报错通常在末尾，原先只留头部、把真正的报错静默丢掉 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CODE_OUTPUT_LIMIT, execScript } from "./code";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tianshu-tail-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function run(script: string) {
  const file = join(dir, "script.mjs");
  await writeFile(file, script, "utf-8");
  return execScript("node", file, {
    cwd: dir,
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    stdin: "",
  });
}

describe("execScript 的输出收集", () => {
  it("stderr 超过收集上限：留首尾并标注省略了多少，末尾的报错还在", async () => {
    const filler = CODE_OUTPUT_LIMIT + 40_000;
    // 末尾那行隔 200ms 再写：保证它在上限已满之后才到达——同一次写入可能被一次
    // 读走，旧实现就碰巧留着它，RED 不确定
    const outcome = await run(
      `console.error("E".repeat(${filler}));
await new Promise((resolve) => setTimeout(resolve, 200));
console.error("TAIL-MARKER");`,
    );
    expect(outcome.stderr.startsWith("E".repeat(1000))).toBe(true);
    expect(outcome.stderr.slice(-20)).toContain("TAIL-MARKER");
    expect(outcome.stderr).toContain("…（已省略 ");
    expect(outcome.stderr.length).toBeLessThanOrEqual(CODE_OUTPUT_LIMIT);
  });

  it("stderr 不超限：原样保留", async () => {
    const outcome = await run(
      `console.error("短报错");
process.exitCode = 3;`,
    );
    expect(outcome.stderr).toBe("短报错\n");
    expect(outcome.exitCode).toBe(3);
  });
});
```

(c) `packages/tianshu-core/src/graph-executor/executor-ports.test.ts`，`describe("clipDetail 留首尾")` 末尾追加一条守护：

```ts
  it("恰好超一个字符也标注；奇数上限头部多留一个", () => {
    const overByOne = clipDetail("x".repeat(1001), 1000);
    expect(overByOne).toContain("…（已省略 1 字符）…");
    expect(clipDetail("abcdefgh", 5)).toBe("abc…（已省略 3 字符）…gh");
  });
```

(d) `apps/tianshu-desktop/tests/ai/graph-nodes-extra.test.ts`：

- 「continue 策略：失败项跳过、成功项输出；全败 → iterate_all_failed」那条的末尾（`expect(lastUpdate().data.error).toMatch(/node:loop iterate_all_failed/);` 之后）追加：
  ```ts
      // 各项原因进了错误详情（trace 条目的 error.detail）
      expect(traceOf()[0].error.detail).toMatch(/^#0 bad: /);
  ```
- `describe("testSingleNode（单节点测试）")` 末尾追加（`loudNode`、`workspaceDir` 是文件里已有的）：
  ```ts
    it("代码节点 stderr 超过 64KB：详情留首尾并标注省略了多少，末尾的报错还在", async () => {
      const { testSingleNode } =
        await import("../../electron/domains/ai/orchestration/graph-executor");
      const result = await testSingleNode({
        node: {
          ...loudNode,
          // 末尾那行隔 200ms 再写（理由同共享包的 code-exec-script.test.ts）
          script: `console.error("HEAD" + "x".repeat(70000));
await new Promise((resolve) => setTimeout(resolve, 200));
console.error("TAIL-LINE");
process.exitCode = 2;`,
        },
        inputs: {},
        nodes: {},
        workspace: { id: 9, directoryPath: workspaceDir },
        userId: 1,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.detail?.startsWith("HEADxxxx")).toBe(true);
        expect(result.detail?.slice(-20)).toContain("TAIL-LINE");
        expect(result.detail).toContain("…（已省略 ");
        expect(result.detail?.length).toBeLessThanOrEqual(64 * 1024);
      }
    });
  ```

- [ ] **Step 2: 跑测试确认它红**

Run（共享包三个文件）: `cd /d/workspace/Tianshu && npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/graph-executor/node-handlers/output-collector.test.ts packages/tianshu-core/src/graph-executor/node-handlers/code-exec-script.test.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts`
Expected: `output-collector.test.ts` 整个文件加载失败（找不到模块）；`code-exec-script.test.ts` 第一条败（stderr 末尾没有 `TAIL-MARKER`）、第二条过；`executor-ports.test.ts` 全过（新加的 `clipDetail` 那条是守护）。

Run（桌面，这个文件并行负载下有既有的 exceljs 超时抖动——单跑并加过滤）: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-nodes-extra.test.ts -t "continue 策略|代码节点 stderr 超过 64KB"`
Expected: 2 条败——全败那条败在 `error.detail`（`undefined` 不匹配 `/^#0 bad: /`），stderr 那条败在 `slice(-20)` 不含 `TAIL-LINE`；其余被过滤掉不跑。

- [ ] **Step 3: 实现**

(a) 新建 `node-handlers/output-collector.ts`：

```ts
/** 首尾保留收集器（并行汇合批 4）：stderr 这类「报错在末尾」的流，收满上限后
 *  不再整段丢弃后续内容——头部留一半，其余额度给滚动更新的末尾，中间省略
 *  多少记数；text() 给出的串连标注在内不超过 limit。没超限之前原样拼回 */

/** 省略标注「…（已省略 N 字符）…」给 N 留的长度（N 最多 10 位） */
export const TAIL_MARKER_RESERVE = 24;

export interface TailKeeper {
  push(chunk: string): void;
  text(): string;
}

/** 超限后的文本：头部 + 标注（省略了多少）+ 收窄后的尾部 */
function keptText(head: string, tail: string, seen: number): string {
  return `${head}…（已省略 ${seen - head.length - tail.length} 字符）…${tail}`;
}

export function createTailKeeper(limit: number): TailKeeper {
  const headLimit = Math.floor(limit / 2);
  // 尾部的滚动窗口放满「上限 − 头部」；真丢了内容时再收窄，给标注腾位置
  const tailLimit = Math.max(1, headLimit - TAIL_MARKER_RESERVE);
  let head = "";
  let tail = "";
  let seen = 0;
  return {
    push(chunk) {
      seen += chunk.length;
      const taken = Math.min(chunk.length, headLimit - head.length);
      head += chunk.slice(0, taken);
      tail = `${tail}${chunk.slice(taken)}`.slice(headLimit - limit);
    },
    text: () =>
      seen <= limit
        ? head + tail
        : keptText(head, tail.slice(-tailLimit), seen),
  };
}
```

`createTailKeeper` 20 行（正好在上限内）、`keptText` 3 行——请数一遍并写进报告。

（执行期订正，2026-12-25：原先的实现把尾部的滚动窗口直接钉在「头部上限 − 24」上，总长没超限的流也会被截掉一截并打上标注——与 Step 1 (a) 第一条用例矛盾；改成窗口放满「上限 − 头部」、真丢了内容时再收窄。订正后的实现用探针核过三条用例与奇数上限、恰好等于上限、64KB 三种边角。）

(b) `node-handlers/code.ts`：

- import `createTailKeeper`（`./output-collector`）。
- `CODE_OUTPUT_LIMIT` 上方注释改成「代码输出收集上限（stdout / stderr 各自 64KB）：stdout 超出即丢弃后续；stderr 超出留首尾并标注省略了多少（output-collector）」。
- `execScript` 里：`spawn` 之前建收集器 `const errTail = createTailKeeper(CODE_OUTPUT_LIMIT);`；`settle` 里加一行 `outcome.stderr = errTail.text();`；原来五行的 stderr 收集（`child.stderr?.on("data", …)` 那一段）换成一行 `child.stderr?.on("data", (chunk: Buffer) => errTail.push(chunk.toString()));`。收集器名取得短是为了这一行不超 80 列——名字再长几个字符 prettier 就把它折成三行，函数只是持平。stdout 那段不动。`execScript` 是存量超限函数（73 行）——改完应当是 71 行（73 − 5 + 1 + 2），请数一遍并在报告里写出改前 / 改后的行数；不要再往里加别的。

(c) `node-handlers/iterate.ts`：全败分支抽成一个小函数，handler 里的五行 `throw new GraphNodeFailure(…)` 换成一行 `throw allItemsFailed(node, failures);`（handler 是存量超限函数，改完必须比改前短）：

```ts
/** 全部项失败：各项原因（死信行）进 detail，trace 与弹窗的「错误详情」
 *  可查——全败时没有写死信输出，原先那句指引指向的东西并不存在 */
function allItemsFailed(
  node: IterateNode,
  failures: string[],
): GraphNodeFailure {
  return new GraphNodeFailure(
    node.id,
    "iterate_all_failed",
    "全部项执行失败（各项原因见错误详情）",
    clipDetail(failures.join("\n")),
  );
}
```

import 里加 `clipDetail`（`../node-support`）。

(d) `apps/tianshu-server/src/core/graph/executor-runtime.ts`：注释「节点级状态（试运行画布高亮同源三态）」改成「节点级状态（试运行画布高亮同源四态：running / success / failed / degraded）」。

- [ ] **Step 4: 跑测试确认它绿**

Run: 同 Step 2 的两条。
Expected: 共享包三个文件全过（`output-collector` 3 条、`code-exec-script` 2 条）；桌面过滤出的用例全过。

- [ ] **Step 5: 共享包构建、全量与回归**

Run: `cd /d/workspace/Tianshu && npm --prefix packages/tianshu-core run build && npm run test:packages && cd apps/tianshu-desktop && npx vitest run tests/ai/graph-nodes-extra.test.ts -t "continue 策略|testSingleNode|循环" && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 共享包构建退出码 0（它自己的 tsc 是另一道门）；`test:packages` 全过（原 1192 过 / 24 跳，加本任务的 6 条）；桌面过滤出的用例全过；typecheck 退出码 0。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write packages/tianshu-core/src/graph-executor/node-handlers/output-collector.ts packages/tianshu-core/src/graph-executor/node-handlers/code.ts packages/tianshu-core/src/graph-executor/node-handlers/iterate.ts packages/tianshu-core/src/graph-executor/node-handlers/output-collector.test.ts packages/tianshu-core/src/graph-executor/node-handlers/code-exec-script.test.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts apps/tianshu-desktop/tests/ai/graph-nodes-extra.test.ts && cd packages/tianshu-core && npx eslint src/graph-executor/node-handlers/output-collector.ts src/graph-executor/node-handlers/code.ts src/graph-executor/node-handlers/iterate.ts src/graph-executor/node-handlers/output-collector.test.ts src/graph-executor/node-handlers/code-exec-script.test.ts src/graph-executor/executor-ports.test.ts && cd /d/workspace/Tianshu/apps/tianshu-desktop && npx eslint tests/ai/graph-nodes-extra.test.ts && cd /d/workspace/Tianshu && git add packages/tianshu-core/src/graph-executor/node-handlers/output-collector.ts packages/tianshu-core/src/graph-executor/node-handlers/code.ts packages/tianshu-core/src/graph-executor/node-handlers/iterate.ts packages/tianshu-core/src/graph-executor/node-handlers/output-collector.test.ts packages/tianshu-core/src/graph-executor/node-handlers/code-exec-script.test.ts packages/tianshu-core/src/graph-executor/executor-ports.test.ts apps/tianshu-desktop/tests/ai/graph-nodes-extra.test.ts apps/tianshu-server/src/core/graph/executor-runtime.ts
git commit -m "fix(graph): 代码节点的 stderr 超限时留首尾并标注；循环节点全败时带上各项原因"
```

---

### Task 7: 单节点测试弹窗的小账

要点 3 终审留下的四处小项，都在 `NodeTestDialog`：失败结果的「一句话」行没有高度上限（模型报错上千字符时整段铺开，把详情块顶到下面）；复制出去的是 LF 文本（Windows 的换行是 CRLF）；详情块的布局类名没有测试守；死信用例没断言先后。顺手清掉主函数的旧注释与 import 后缺的空行。

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/clipboard-text.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx`
- Test: `apps/tianshu-desktop/tests/ai/clipboard-text.test.ts`（新建）、`node-test-dialog.test.tsx`

**Interfaces:**
- Consumes: `FallbackNotice` 的 `titleKey`（任务 4；本任务不动那段调用）。
- Produces: `toClipboardText(text: string, windows: boolean): string`、`isWindowsHost(userAgent: string): boolean`（`lib/clipboard-text.ts`；后续任务不消费）。

- [ ] **Step 1: 写失败的测试与守护**

(a) 新建 `tests/ai/clipboard-text.test.ts`：

```ts
/** 复制文本的换行（并行汇合批 4）：Windows 的换行是 CRLF——LF 文本粘进只认
 *  CRLF 的编辑器会挤成一行；界面显示仍用 LF，只有写剪贴板时转换 */
import { describe, expect, it } from "vitest";
import {
  isWindowsHost,
  toClipboardText,
} from "@/domains/ai/orchestration/lib/clipboard-text";

describe("toClipboardText", () => {
  it("Windows：换行换成 CRLF（已是 CRLF 的不重复）；其他平台原样", () => {
    expect(toClipboardText("a\nb\nc", true)).toBe("a\r\nb\r\nc");
    expect(toClipboardText("a\r\nb\nc", true)).toBe("a\r\nb\r\nc");
    expect(toClipboardText("a\nb\nc", false)).toBe("a\nb\nc");
    expect(toClipboardText("没有换行", true)).toBe("没有换行");
  });
});

describe("isWindowsHost", () => {
  it("看 UA 里有没有 Windows", () => {
    expect(
      isWindowsHost("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142"),
    ).toBe(true);
    expect(
      isWindowsHost("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"),
    ).toBe(false);
  });
});
```

(b) `tests/ai/node-test-dialog.test.tsx`：

- 「循环节点有失败的项：输出照常显示，下面列出死信」那条的两句 `toBeTruthy()` 之后追加（钉「下面」）：
  ```tsx
      const deadLetter = screen.getByLabelText("chat:orchestration.trace.deadLetter");
      expect(
        screen
          .getByText("汇总")
          .compareDocumentPosition(deadLetter) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
  ```
- 文件末尾追加一组：
  ```tsx
  describe("NodeTestDialog 失败消息与详情块的布局（并行汇合批 4）", () => {
    afterEach(cleanup);
    beforeEach(() => {
      vi.clearAllMocks();
      stubClipboard(vi.fn(async () => {}));
    });

    it("一句话很长：这一行限高可滚，不把详情块顶出视野", async () => {
      const message = "y".repeat(3000);
      await runOnce({ ...FAILED, message }, () => screen.findByText(message));
      expect(screen.getByText(message).className).toMatch(/\bmax-h-24\b/);
      expect(screen.getByText(message).className).toMatch(/\boverflow-y-auto\b/);
    });

    it("详情块限高可滚、长串断行（布局类名守卫）", async () => {
      await runOnce(FAILED, () => screen.findByLabelText(DETAIL_LABEL));
      const box = screen.getByLabelText(DETAIL_LABEL);
      expect(box.tagName).toBe("PRE");
      const classes = box.className.split(/\s+/);
      for (const expected of [
        "max-h-64",
        "overflow-auto",
        "whitespace-pre-wrap",
        "break-all",
      ]) {
        expect(classes).toContain(expected);
      }
    });

    it("Windows 上复制出去的是 CRLF 文本", async () => {
      const setAgent = (value: string) =>
        Object.defineProperty(navigator, "userAgent", {
          value,
          configurable: true,
        });
      const original = navigator.userAgent;
      try {
        setAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
        const writeText = vi.fn(async () => {});
        stubClipboard(writeText);
        await runOnce(FAILED, () =>
          screen.findByRole("button", { name: "common:copy" }),
        );
        fireEvent.click(screen.getByRole("button", { name: "common:copy" }));
        await waitFor(() =>
          expect(writeText).toHaveBeenCalledWith(
            "Traceback (most recent call last):\r\n  最后一行",
          ),
        );
      } finally {
        setAgent(original);
      }
    });
  });
  ```

- [ ] **Step 2: 跑测试确认它红**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/clipboard-text.test.ts tests/ai/node-test-dialog.test.tsx`
Expected: `clipboard-text.test.ts` 整个文件加载失败（找不到模块）；`node-test-dialog` 2 条败——「一句话很长」（没有 `max-h-24`）与「Windows 上复制」（写进去的是 LF）。其余全过：布局类名守卫、死信先后是守护，原有的「点复制：写入详情全文」（LF）照旧绿。

- [ ] **Step 3: 实现**

(a) 新建 `lib/clipboard-text.ts`：

```ts
/**
 * 写进系统剪贴板的文本（并行汇合批 4）：Windows 的换行是 CRLF——LF 文本
 * 粘进只认 CRLF 的编辑器（旧版记事本一类）会挤成一行。界面显示仍用 LF，
 * 只有写剪贴板时转换。
 */

/** 按目标平台给换行：Windows 把换行统一成 CRLF，其他平台原样 */
export function toClipboardText(text: string, windows: boolean): string {
  return windows ? text.replace(/\r?\n/g, "\r\n") : text;
}

/** 运行环境是不是 Windows（Electron 渲染进程的 UA 带 Windows） */
export function isWindowsHost(userAgent: string): boolean {
  return /Windows/i.test(userAgent);
}
```

(b) `NodeTestDialog.tsx`：

- `import { GraphApi, type TestNodeOutcome } from "../api/orchestration.api";` 与下一段注释之间补一个空行。
- 主函数的 JSDoc 里「输出/错误内联展示（不落 run 记录，消息落在「单节点测试」临时会话）」是去会话化之前的旧话，改成「输出、错误与降级提示内联展示（不落运行记录）」。
- `FailureResult` 的一句话行 `<p className="text-xs break-all text-destructive">{message}</p>` 的类名加上 `max-h-24 overflow-y-auto`（折行后超过 80 列，prettier 会把这一行折成三行——开标签、`{message}`、闭标签；`FailureResult` 从 17 行变成 19 行，仍在上限内）。
- `FailureDetail` 里的「标题 + 复制按钮」抽成小组件，复制时按平台转换换行；`FailureDetail` 改完必须比改前短（它现在是 30 行的存量超限函数）：
  ```tsx
  /** 右上角的复制按钮：复制时按宿主平台换行（Windows 用 CRLF） */
  function CopyButton({ text }: { text: string }) {
    const { t } = useTranslation(["chat", "common"]);
    const { copyText } = useCopyText();
    const windows = isWindowsHost(navigator.userAgent);
    const copy = () => void copyText(toClipboardText(text, windows));
    return (
      <IconTooltip label={t("common:copy")}>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0 hover:bg-primary-subtle hover:text-primary"
          aria-label={t("common:copy")}
          onClick={copy}
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
      </IconTooltip>
    );
  }
  ```
  `FailureDetail` 变成：
  ```tsx
  /** 失败详情块：标题 + 右上角复制 + 原文。执行核已按上限留过首尾（图运行
   *  4096 字符、单节点测试的 stderr 64KB），这里只归一换行、不再截断；label
   *  换标题与 aria-label（缺省「错误详情」，死信块传「失败项死信」复用同一份
   *  版式） */
  function FailureDetail({ text, label }: { text: string; label?: string }) {
    const { t } = useTranslation(["chat", "common"]);
    const shown = text.replace(/\r\n?/g, "\n");
    const heading = label ?? t("chat:orchestration.trace.errorDetail");
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">{heading}</p>
          <CopyButton text={shown} />
        </div>
        <pre
          aria-label={heading}
          className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-destructive/90"
        >
          {shown}
        </pre>
      </div>
    );
  }
  ```
- import：`isWindowsHost` / `toClipboardText` 来自 `../lib/clipboard-text`。

- [ ] **Step 4: 跑测试确认它绿**

Run: 同 Step 2。
Expected: 两个文件全过（`clipboard-text` 2 条、`node-test-dialog` 比任务 4 完成时再多三条）。

- [ ] **Step 5: 回归与类型检查**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/graph-editor-view.test.tsx && cd /d/workspace/Tianshu && npm run typecheck`
Expected: 测试全过；typecheck 退出码 0。

- [ ] **Step 5b: 带上任务 5 评审留下的三条小项**（执行期订正，2026-12-25）

1. **亮色降级色加深一档。** `--color-degraded` 的亮色值 `hsl(36 90% 36%)` 作 12px 徽标文字，对白底的对比度约 4.2:1、叠上 `bg-degraded/10` 后约 3.7:1，低于 WCAG AA 小字的 4.5:1。`apps/tianshu-desktop/src-react/styles/globals.css` 的 `@theme` 里这一行改成 `--color-degraded: hsl(36 90% 30%);`（色相不变、只降明度——对白底约 5.7:1，叠 10% 底色约 5.0:1；暗色覆盖 `skins.css` 里那个值不动）。守卫用例不钉具体值，不用改。

2. **悬停清单的分隔符走文案键。** `degradedTooltip` 把全角冒号「：」写死在模板串里，英文界面也出全角冒号（全局约束：用户可见文案走 `t()`；仓内先例 `chat.json` 的 `"schema": "字段 {{path}}: {{message}}"`）。先改测试，再改实现。

`tests/ai/trace-degrade.test.ts` 的 `describe("degradedTooltip")` 整组换成：

```ts
describe("degradedTooltip", () => {
  it("一行一个节点：名称、多轮降级标出次数、原因；分隔符走文案键", () => {
    const keys: string[] = [];
    const t = (key: string, options?: Record<string, unknown>) => {
      keys.push(key);
      return `${options?.name}${options?.times}: ${options?.reason}`;
    };
    const text = degradedTooltip(
      [
        { id: "a", name: "抓取", reason: "http_500: 服务端错误", count: 2 },
        { id: "b", name: "通知", reason: "llm_timeout: 超时", count: 1 },
      ],
      t,
    );
    expect(text).toBe("抓取 ×2: http_500: 服务端错误\n通知: llm_timeout: 超时");
    expect(keys).toEqual([
      "chat:orchestration.runs.degradedLine",
      "chat:orchestration.runs.degradedLine",
    ]);
  });
});
```

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/trace-degrade.test.ts`
Expected: 这一条红——改之前的实现只认一个参数、仍出全角冒号，败在 `toBe` 上；文件其余 4 条绿（`Tests 1 failed | 4 passed (5)`）。

再把 `lib/trace-degrade.ts` 的 `degradedTooltip` 整个换成（14 行）：

```ts
/** 运行记录「含降级节点」的悬停清单：一行一个节点——名称（多轮降级标出
 *  次数）、原因；行里的分隔符走文案键（中英文的冒号不一样） */
export function degradedTooltip(
  nodes: DegradedNode[],
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  return nodes
    .map((node) =>
      t("chat:orchestration.runs.degradedLine", {
        name: node.name,
        times: node.count > 1 ? ` ×${node.count}` : "",
        reason: node.reason,
      }),
    )
    .join("\n");
}
```

`GraphRunHistoryDialog.tsx` 的 `DegradedMarker` 里 `title={degradedTooltip(nodes)}` 改成 `title={degradedTooltip(nodes, t)}`（该组件里已经有 `t`；行数不变）。两份语言包的 `orchestration.runs` 块里、`"degradedMarker"` 那一行之后各插入一行（Edit 工具文本级插入；`git diff --numstat` 每份各 `1 0`）——

zh-CN：

```text
      "degradedLine": "{{name}}{{times}}：{{reason}}",
```

en-US：

```text
      "degradedLine": "{{name}}{{times}}: {{reason}}",
```

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/trace-degrade.test.ts tests/ai/graph-run-history-degraded.test.tsx`
Expected: 两个文件全过（`trace-degrade` 5 条、新文件 2 条）。`graph-run-history-degraded.test.tsx` 一个字都不用改——它的悬停全文断言（「抓取 ×2：http_500: 服务端错误」）在改前改后都绿，证明中文界面的输出逐字不变。

3. `apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-node-status.ts` 的头注释末尾补一句「换图（`graphId` 变了）同样整组清空——路由复用同一个视图实例。」（只动注释）。

提交时在 Step 6 的清单之外再加：`apps/tianshu-desktop/src-react/styles/globals.css`（只 add）、`apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/trace-degrade.ts`、`apps/tianshu-desktop/src-react/domains/ai/orchestration/components/GraphRunHistoryDialog.tsx`、`apps/tianshu-desktop/src-react/domains/ai/orchestration/hooks/use-run-node-status.ts`、`apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json` 与 `en-US/chat.json`（两个语言包只 add）、`apps/tianshu-desktop/tests/ai/trace-degrade.test.ts`（三个 `.ts` / `.tsx` 与那个测试文件：prettier、eslint、add 都要）。回归多跑 `tests/ai/graph-run-history-degraded.test.tsx`、`tests/ai/graph-run-history-cancel.test.tsx`、`tests/ai/graph-canvas-readonly.test.tsx`、`tests/ai/node-run-dialog.test.tsx`、`tests/ai/graph-run-trace-view.test.tsx`。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu && npx prettier --write apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/clipboard-text.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/tests/ai/clipboard-text.test.ts apps/tianshu-desktop/tests/ai/node-test-dialog.test.tsx && cd apps/tianshu-desktop && npx eslint src-react/domains/ai/orchestration/lib/clipboard-text.ts src-react/domains/ai/orchestration/components/NodeTestDialog.tsx tests/ai/clipboard-text.test.ts tests/ai/node-test-dialog.test.tsx && cd /d/workspace/Tianshu && git add apps/tianshu-desktop/src-react/domains/ai/orchestration/lib/clipboard-text.ts apps/tianshu-desktop/src-react/domains/ai/orchestration/components/NodeTestDialog.tsx apps/tianshu-desktop/tests/ai/clipboard-text.test.ts apps/tianshu-desktop/tests/ai/node-test-dialog.test.tsx
git commit -m "fix(graph-editor): 单节点测试弹窗——过长的一句话限高可滚、Windows 上复制保留 CRLF；布局与死信先后的守护"
```

---

### Task 8: 文档收尾与整批验证

前七个任务把行为定完了，本任务把文档对齐到最终交付，并在整棵树上跑一遍验证。

**Files:**
- Modify: `docs/update-log.md`
- Modify: `docs/design/workflow-graphs.md`
- Modify: `docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`
- Modify: `docs/superpowers/plans/2026-12-25-graph-parallel-batch4-result-display.md`（只订正执行期发现与实况不符的句子；订正处标「执行期订正」）

**Interfaces:**
- Consumes: 前七个任务的全部交付。
- Produces: 无（文档与验证）。

- [ ] **Step 1: 更新日志**

`docs/update-log.md` 的 `## Unreleased` 是新条目在前。三处：

1. **最上面加一条**（英文；把下面这些事实写成用户看得懂的话，不要逐条罗列代码名词）：以默认值继续的节点现在有自己的状态，区别于成功与失败——试运行时画布上是琥珀色描边（运行结束后留着，下一次运行开始时清掉），运行的拓扑视图里是琥珀色边框加「Degraded」徽标，节点轨迹里这一行是琥珀色并带「Degraded」小字，运行历史里这样的成功运行在「Success」旁多一个「Degraded nodes」徽标、悬停列出节点与原因（同一个节点多轮降级标出次数）；在此之前，这样的节点在展开的轨迹之外看起来与成功完全一样。升级前记录的运行外观不变。同一条里带上另外三件：循环节点全部项失败时，错误详情里列出每一项的原因（此前只有错误码）；「Test node」弹窗里过长的错误消息限高可滚；在 Windows 上复制错误详情时保留 CRLF 换行。
2. **第 9 行**（`Workflow runs, default values: …`）里「The editor and the run history look the same as before;」一句已不成立——删掉这半句，让这句只留对无头端事件订阅方的提醒（`progress.nodeStatus` 多了 `degraded`）。
3. **第 11 行**（`Workflow editor, "Test node": when a node fails, …`）两处措辞过满：`the full detail` 改成如实的说法——详情保留首尾两部分、中间标注省略了多少（代码节点的错误输出合计上限 64KB，HTTP 响应体与模型错误堆栈约 4KB）；「A script's error output now keeps its last lines as well as its first ones…」一句现在是 64KB 以内都成立，改写成不带 `now` 的陈述。

- [ ] **Step 2: 设计笔记**

`docs/design/workflow-graphs.md` 两处：

1. 第 143 行一带的「detail 收集上限 64KB、透出取前 4KB（ERROR_DETAIL_LIMIT）」改成实况：收集时 stdout 超出 64KB 丢弃后续、stderr 超出留首尾并标注（`node-handlers/output-collector.ts`）；透出留首尾共 4KB、超限标注省略了多少（`clipDetail`，`ERROR_DETAIL_LIMIT`）；单节点测试的 stderr 取满 64KB。
2. 第 133 行一带「**执行器 `electron/domains/ai/orchestration/graph-executor.ts`**（4843 行）主链（函数名+行号）」整节：执行器早已搬到 `packages/tianshu-core/src/graph-executor/`（`executor.ts` + `node-support.ts` + `node-handlers/*`），桌面那份只剩 `pushNodeStatus` 端口装配。把标题改成 core 路径、去掉过时的行号与「（N 行）」、函数名逐个用 `/usr/bin/grep` 核对仍然存在（不存在或改名的改成现名），其余叙述不动。同节第 6 条里的「`onError:"defaultValue"`」相关措辞若仍写「仅 LLM 节点」，按批 1 起的实况（全部可执行节点类型）订正。

- [ ] **Step 3: 设计文档的执行期订正**

`docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md`：

- §8 末尾加「**2026-12-25 批次 4 的执行期订正**」小节，按本计划「与设计的出入」第 2、3、4、5、9 条各写一条（降级描边走节点状态推送、换 `runId` 即清；描边在运行结束后留着；降级提示块合一并改降级色小块；轨迹行加「降级继续」小字；start 节点手写 `waitForAll` 时画布不带标记）。第一条第三种状态色的落法（主题令牌 `--color-degraded`）也写进去。
- §11 第 26-补之后加一条「26-补二（2026-12-25 批次 4）：降级判定与按节点聚合的清单；运行拓扑画布的降级状态；试运行画布的实时降级描边与换轮清空；轨迹行、三处降级提示块、运行记录的「含降级节点」标记；升级前的运行记录外观不变；stderr 收集器与 `iterate_all_failed` 详情；单节点测试弹窗的三处小项」。

- [ ] **Step 4: 整批验证**

逐条跑，每条的输出记进报告（共享包与桌面的 eslint 分开跑；`npm run lint` 是项目自己的口径）：

```bash
cd /d/workspace/Tianshu && npm --prefix packages/tianshu-core run build
cd /d/workspace/Tianshu && npm run test:packages
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/ai/trace-degrade.test.ts tests/ai/run-graph-canvas.test.tsx tests/ai/graph-canvas-readonly.test.tsx tests/ai/use-run-node-status.test.tsx tests/ai/graph-run-trace-view.test.tsx tests/ai/node-run-dialog.test.tsx tests/ai/graph-run-history-degraded.test.tsx tests/ai/graph-run-history-cancel.test.tsx tests/ai/graph-run-history-resume.test.tsx tests/ai/node-test-dialog.test.tsx tests/ai/clipboard-text.test.ts tests/ai/graph-node-common-docs.test.ts tests/ai/graph-node-common-fields.test.tsx tests/ai/graph-canvas-model.test.ts tests/ai/graph-editor-model.test.ts tests/ai/graph-ai-instruction.test.ts tests/ai/graph-canvas.test.tsx tests/ai/graph-editor-view.test.tsx tests/ai/graph-run-detail.test.tsx tests/ai/graph-nodes-extra.test.ts tests/ai/run-history-panel.test.tsx
cd /d/workspace/Tianshu && npm run typecheck && npm run lint && npm run check:drift
cd /d/workspace/Tianshu && npm run sync:core -w apps/tianshu-server && cd apps/tianshu-server && npx tsc --noEmit
```

Expected: 共享包构建与 `sync:core` 退出码 0；`test:packages` 全过（1192 + 6 = 1198 过 / 24 跳）；桌面 21 个文件全过（`graph-nodes-extra` 单跑时既有的 exceljs 抖动不该出现，出现了就单跑复现并如实报告）；typecheck / lint 退出码 0；`check:drift` 告警 0（`iterate.ts` / `code.ts` 不在漂移清单里，本次改动不应新增告警——出现告警把原文记进报告）；server 的 tsc 退出码 0。

- [ ] **Step 5: Tailwind 真编译确认**

降级色的工具类只在源码里以字符串出现，靠 Tailwind 扫描源文件生成——在真构建里确认一次：

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vite build`
Expected: 构建成功（`dist` 与 `dist-electron` 都在 `.gitignore` 里，产物不入库）。构建完在该次产物的 CSS 文件里查五个串：`--color-degraded`、`.border-degraded`、`.text-degraded`、`.bg-degraded\/10`、`.node-degraded`（用 `/usr/bin/grep -rl` 先定位 CSS 文件再 `/usr/bin/grep -c`，或写一个几行的 node 脚本读文件查 `includes`——注意 Bash 命令串里的反斜杠会被折叠）。五个都在才算过；有不在的，把缺的那个与产物 CSS 路径记进报告。构建本身若因与本批无关的原因失败（环境、网络），记下报错原文后继续，不要去修构建。

- [ ] **Step 6: 订正计划里与实况不符的句子**

通读本计划，把执行期发现的与实况不符的句子改掉（只改事实陈述，标「执行期订正」并写日期）；没有就不动这个文件。

- [ ] **Step 7: 提交**

```bash
cd /d/workspace/Tianshu && git add docs/update-log.md docs/design/workflow-graphs.md docs/superpowers/specs/2026-12-24-graph-parallel-join-error-isolation-design.md docs/superpowers/plans/2026-12-25-graph-parallel-batch4-result-display.md
git commit -m "docs(graph): 批次 4 收尾——更新日志、设计笔记的执行期订正、设计文档 §8 / §11 补记"
```

---

## 验证口径（整批）

- 实现者按任务 8 Step 4–5 跑共享包构建、`test:packages`、桌面 21 个相关文件、`typecheck` / `lint` / `check:drift`、server 的 `sync:core` + tsc、Tailwind 真编译。
- 桌面全量由控制器在终审之后跑，与基线 `Temp/tianshu-graph-ai/full-parallel-batch3-final.json` 逐条对照（`node Temp/tianshu-graph-ai/probe-vs-baseline.cjs <本次 json> <基线 json>`）；本机全量有在案的 Windows 环境基线失败，验收看「对照基线新增失败 0 条」。
- jsdom 测不到的留给人眼（执行期订正，2026-12-25：由三件增为六件）：橙色主题与深色模式下「降级色」与主色 / 危险色的区分度（亮色值已从 `hsl(36 90% 36%)` 加深到 `hsl(36 90% 30%)`）；长节点名下「含降级节点」徽标与「成功」徽标的并排布局；试运行时 `.node-degraded` 描边的观感；运行记录里成功行的行高有没有因为徽标外多包一层 `span` 而变化；英文界面下「含降级节点」徽标与悬停清单的样子（分隔符走文案键之后的半角冒号）；点击或键盘聚焦节点后，降级描边与运行中脉冲仍在（整分支终审修复波 `cceaa14d`：两条描边规则带了聚焦态选择器，压过 xyflow 自带的 `outline: none`）。
- 整分支终审（fable）With fixes 之后的唯一一次修复波：`cceaa14d`（描边的聚焦态选择器）、`0a503387`（运行详情「步骤」视图里降级节点用降级色并标「降级继续」，两张色表挪进 `lib/trace-degrade.ts` 共用）、`d018dd93`（`useRunNodeStatus` 停用即清空；忽略上一轮迟到的事件）；范围化复审四条全部已解决。裁定全文与延后小项见执行台账（副本 `Temp/tianshu-graph-ai/batch4-progress.md`）。
