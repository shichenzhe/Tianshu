# PA 批 3（PA3 iframe 感知与编写面）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让会话工具、编辑器与摘要认识 iframe：模型拿到的快照带「frame 图例」、能按 ref 操作 iframe 内的元素、保存的步骤自动带上 `frames`；带 `frames` 的步骤在编辑器里可见可编、摘要带 frame 前缀。

**Architecture:** core 出三个纯函数（`frameKeyOfRef`、`framePathLabel`、`ariaToLocatorChain` 对 iframe 行返回空链）。桌面新模块 `uitest-frame.ts` 做两件事：把一个 Playwright frame 对象折成 `FramePath`（逐层读 iframe 元素属性）；按 ref 前缀探测「哪个 frame 是哪条路径」，据此给 aria 表元素标注 `frames` 并生成图例。会话工具（snapshot / act / extract / expect）接上 `frames`；渲染端的表单、摘要、拾取回填消费 `frames`。执行核驱动零改动（重放执行面已随批 2 打通）。

**Tech Stack:** TypeScript、vitest（core 与桌面单测）、React 19 + react-i18next + Tailwind（表单）、playwright-core 1.65.1（真浏览器 E2E）。

**Spec:** `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§5 是本批正文；§3 的过渡守卫随本批撤除；§11 批间限制、§13 第 4 项、§15 路径 O 的「按 ref 部分」相关）

## Global Constraints

- 严格向后兼容：不新增 schema 字段与枚举值（`frames` 已随批 2 落地）；`parseSteps` 往返逐键等值的不变式不动；`@tianshu/protocol` 零改动；不碰 v1 快照；本批不新增数据库列。
- **不传 `frames`、页面没有 iframe、且主 frame 未整页导航过（ref 无前缀）时，会话工具的返回与行为与现状逐字一致**：无前缀 ref 的元素不写 `frames` 键（既有 `toStrictEqual` 严格形状用例依赖），不附图例，不发起任何探测。主 frame 整页导航过的页面按计划层裁定 5 处理——主页面元素写 `frames: []`、图例附 `fN=主页面`，这是有意的新增行为，不在「逐字一致」之列。
- 不改执行核驱动的行为与 runner（驱动文件唯一的改动是 Task 5 给既有的 `firstMatchedLocator` 加 `export`——零行为变化）；不动录制器生产侧（frame 上下文与多 frame 拾取属批 5）；`LocatorChainEditor` 零改动。
- Playwright 的未文档化行为一律以实测为准，实测数据见下文「写计划时的实测依据」；**不得推断 frame 编号规则**（映射只能探测）。
- 用户可见文案一律走 `t("uitest:…")`，zh-CN 与 en-US 同时加；禁止硬编码颜色（用 `border-border/50`、`rounded-lg`、`hover:bg-primary-subtle hover:text-primary hover:border-primary/30` 等主题类）。
- Prettier 3 默认配置；生产代码禁用 `console`（E2E 脚本里既有的 `console.log` 不在此列）；新函数不超过 20 行（React 组件照既有表单组件的体量拆子组件；E2E 场景函数不在此列）；同样的代码出现两次即抽函数。
- locator 最小面类型的名字是 `PlaywrightLocatorLike`（`wright` 后面是**大写 `L`**——定义在 `playwright-driver.ts:76`，全仓 18 处都是这个拼法；`wright` 后接小写 `l` 的写法是错的，过不了 tsc）。**不要凭记忆拼写它**：用到时照抄该文件原文。
- 提交信息格式 `<type>(uitest): PA 批3 …——<中文描述>`，末行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；在分支 `uitest-pa-batch3` 上提交，不直接提交 `main`。
- 验证命令：core 单测 `npm run test:packages -- packages/tianshu-core/src/uitest/<文件>`；桌面单测 `npm run test -w apps/tianshu-desktop -- tests/uitest/<文件>`；桌面 E2E `npm run test:e2e:uitest`（退出码即结果）；类型与 lint `npm run typecheck`、`npm run lint`；core 类型门与 dist `npm --prefix packages/tianshu-core run build`。
- 命令一律前台跑；不把输出重定向进日志文件；不读 `node_modules` 里的文件；不 `ls` / 读系统临时目录；被拒的命令不重试、不换手段绕过。删除类清理做不了就列给控制器。

## Review Focus

spec 暗示、但没有哪个任务的常规测试覆盖、最可能坑到使用者的五类输入：

1. **ref 所在的 frame 探测不到**（已分离、仍在加载、嵌套超过 3 层）——合理预期：按 ref 操作被明确拒绝并给出路，而不是落到主 frame 去点同名元素。测试：Task 3「探测无果的前缀」、Task 4「ref 所在 frame 的路径未能确定」、Task 9 四层嵌套一段。
2. **页面上有挂起或很慢的 iframe**——合理预期：快照不因为探测再多等一轮超时。测试：Task 2「keys 里的前缀全部解释完即返回，不等仍在挂起的探测」与「主 frame 不被探测」。
3. **主 frame 整页导航后 ref 带 `f` 前缀**——合理预期：照常按 ref 可操作，不被当成 iframe 内元素拒掉（批 1 在这里出过错）。测试：Task 3「主 frame 整页导航后」两条、Task 9 路径 C 既有断言加图例一项。
4. **用户在编辑器里把框架层删空、或留了空值**——合理预期：保存被完整度闸拦下并说明原因，而不是落库后重放才被 schema 拒收。测试：Task 7「完整度」一条。
5. **模型把 `ref` 与 `frames` 同传**——合理预期：明确报错，而不是静默忽略其一。测试：Task 4「ref 与 frames 同传」。

另有两类已有任务覆盖：定向快照的目标仍在渲染（Task 5 轮询窗）；拾取结果不带 `frames` 时不该清掉步骤已有的 `frames`（Task 8）。

## 写计划时的实测依据

真浏览器实测（Windows 版 chromium-1255 / playwright-core 1.65.1，本机缓存档，2026-12-11）。Task 10 把这些写进 spec §0.3。

- **`depth: 0` 不限深**：`frame.locator("body").ariaSnapshot({ mode: "ai", depth: 0 })` 返回整棵子树（主 frame 上就是整页）。`depth: 1` 给第一层（嵌套 iframe 的内容不受 `depth` 约束，照常带出）。探测只需要输出里第一个 `[ref=…]`。
- **探测先后不影响编号**：先逐 frame 探测再整页快照，前缀逐一相同（f1–f8 对应一致）；反过来也一样。每个子 frame 的探测快照里第一个 ref 就是它自己的前缀。
- **子 frame 重载后前缀不变**（`f1e2` → `f1e2`），内部编号可变。**主 frame 整页导航后换新前缀**（`e1` → `f3e1`），子 frame 全部换新号（`f4`、`f5`）——号不复用，映射只能探测。
- **主 frame 的探测会被挂起的子 frame 拖满超时**：页面里有一个永不提交的 iframe 时，主 frame 的 `depth: 1` 探测耗时 5004ms（`timeout: 5000`）；子 frame 的探测 1–5ms。整页快照在这种页面上本来就要等满 5 秒（批 1 已知）。**不在 iframe 行下的元素就是快照目标所在 frame 的元素**（`inFrame` 按缩进结构判定，批 1 E2E 实证）——这个 frame 的前缀可以直接从快照结构读出来，不需要探测。
- **`getByRole("iframe")` 命中 0 个**（带 name 与不带都是 0）；`#id` / `iframe[name=…]` / `iframe[title=…]` 各命中 1。
- **frameset 页**：主 frame 没有 `body`，探测报 `Selector "body" does not match any element`；子 frame 照常。整页快照本来就失败（spec §11 既有）。
- **失败形态**：已分离的 frame 探测立即报 `Frame was detached`、`frameElement()` 报 `Frame has been detached.`；空 frame（`about:blank`、空文档）探测返回空串；`display:none` 的 iframe 内容不进整页快照，探测返回空串；挂起的 frame 探测等满超时后报 `Timeout 5000ms exceeded.`
- **耗时**：跨站嵌套夹具（5 个子 frame）整页快照 99ms，5 个 frame 探测加求路径并行合计 45ms；重页（主页面 600 个元素、10 个各 400 个元素的广告位 iframe，整页快照 16 万字符 / 477ms）探测合计约 320ms。
- **原型端到端**（跨站嵌套：顶层 `127.0.0.1` → 中间层 `localhost` → 内层 `127.0.0.1`）：`#outer`、`iframe[name="say \"hi\""]`、`iframe[title="带\"标题"]`、`body > div > iframe`、`iframe[id=":r1:"]`、`#outer > #nested` 全部由「候选择优 + 父文档内判唯一」得出；`frameElement()` 在跨站进程隔离（OOPIF）下串行、并行、快照前后各测一轮均成功；带 `frames` 的定向快照只含该 frame 子树，行带该 frame 的前缀。
- **类型**：真实 `Frame.frameElement()` 返回 `Promise<ElementHandle<Node>>`，`evaluate` 是带约束的泛型重载——给它做结构化收窄对不上（编译器实测报错）。所以新模块直接用 Playwright 的真实 `Frame` / `Page` 类型。
- 基线（2026-12-11，`main` = `2b61ca3e`）：core `aria.test.ts` + `schema.test.ts` 73 条、桌面 `uitest-tools` / `display` / `step-forms` / `case-detail-view` / `steps-editor` 五个测试文件 251 条全绿；桌面 E2E 39/39、server E2E 50/50（最近一次合并后实跑）。

## 计划层裁定

以下是对 spec 的细化或偏离，执行时按此为准；审阅计划时可直接否决。Task 10 把它们登记进 spec §17。

1. **快照目标所在的 frame（锚点）不探测，前缀取自快照结构**——spec §5 写「对 `page.frames()` 的每个 frame 取一行定向快照」。依据上面第 4 条：主 frame 的探测会被挂起的子 frame 拖满 5 秒，而锚点 frame 的前缀就是「不在 iframe 行下的元素」的公共前缀。探测只针对 iframe 行下的元素。错了的代价：结构判定失准时锚点 frame 的元素被标到别的 frame——用「锚点元素前缀必须一致，否则不标」兜底。
2. **探测并行、解释完即返回**——待解释的前缀全部对上就立即返回，不等仍在跑的探测；全部探测结束也返回。探测超时与快照同值（5000ms）。主 frame 永不探测。
3. **探测用 `depth: 1`**，不是 spec 写的 `depth: 0`（实测 0 = 不限深）。
4. **图例只列本次快照里出现过的前缀，按编号升序，锚点条目排最前**——自然满足 spec「没有子 frame 且主 frame 无前缀时不附」，广告位再多也不刷屏。
5. **标注规则**：锚点 frame 的元素——前缀为空（主 frame 首个文档）时不写 `frames` 键，否则写锚点路径（主 frame 导航后即 `frames: []`）；iframe 行下的元素写探测到的路径；探测无果的不写。按 ref 操作时「`frames` 缺席且（在 iframe 行下，或前缀非空）」即视为路径未确定，明确拒绝。
6. **`framePathOf` 每层产出单 hint 定位链**——候选序 `#id` → `iframe[name=…]` → `iframe[title=…]` → nth-of-type 路径，取首个在父文档内 `count() === 1` 的。id 是合法 CSS 标识符时写 `#id`，否则写 `iframe[id="…"]`（React 的 `:r1:` 这类不必做标识符转义）。路径从 `html` 的子元素起算，同标签兄弟唯一时不写 `:nth-of-type`。不在同层堆叠多个回退 hint——回退链留给使用者在编辑器里按需加。
7. **`ref` 与 `frames` 同传直接报错**——批 1 留下的「`ref` 与 `locators` 同传时静默忽略 `locators`」是存量，新参数不照抄这个口径。
8. **aria 表不加页面代际**（spec §11 的评估项）——旧 ref 不会被新元素占用，陈旧条目按 ref 操作只会定位失败并提示重拍；加代际要么靠前缀变化推断导航（多一条未文档化行为的依赖），要么给会话 page 挂导航监听。维持现状，记为评估结论。
9. **`uitest_snapshot` 不加 `ref` 入参**（spec §11 的评估项）——与 §3「按 ref 操作不是现场按 ref 找元素」的契约相悖，`aria-ref=` 是 Playwright 内部选择器引擎。无名容器下钻继续靠 `locators` 直供。
10. **定向解析加 2 秒轮询窗**（spec §11 点名「批 3 动这块时加」）——只对「未命中」重试：定位链未命中、frame 路径某层未命中都算未命中（与执行核「某层未命中仍走轮询」同口径）；命中多个、解析抛错、frame 路径永久性错误立即失败。窗尽的文案分两种：定位链未命中沿用现文案，frame 路径未命中指名「进入 frame 失败」。为了不靠报错文案区分「未命中」与「抛错」，给 core 既有的 `firstMatchedLocator`（未命中返回 `undefined`）加 `export`。
11. **P2-9 拆两半**：夹具换跨站（中间层走 `localhost`）并入本批 E2E；能力门控不并入——协议的 `CAPABILITIES` 是静态常量，门控要动 protocol / server / 桌面 console 三处加两条 E2E，是独立子系统，另立小计划。台账相应改写。
12. **探测不加缓存**——普通 frame 单次 1–5ms，重页约 0.3 秒；需要时再按 frame 缓存（spec §14 已留口子）。
13. **编辑器**（终审修复波之后的终态；判据单份在 `src-react/domains/ai/uitest/lib/frames-usage.ts`）：act 的 `scroll` 不提供「所在框架」区块，切到 `scroll` 时清掉**全部** `frames`（台账 P2-6：scroll 不进 frame，编辑器不该经误切换产出 scroll + frames）；expect 的 `url` / `title` 与 wait 的非 selector 态同样不显示区块——expect 切到 `url` / `title` 时**只清不完整的 `frames`（空层或层内空值），完整的保留**（终审对原裁定「切过去一律清」的异议，控制器接受并收窄：闸看不住的只有不完整的路径，完整路径一并清掉会让误切再切回就得重填，而同一份数据从 JSON 进来是保留的）；expect 切到 `screenshot` 时**保留** `frames`（`screenshot` 带 `locators` 时是元素级截图、照常进 frame——`frames` 跟随 `locators`；`screenshot` 态的表单不显示区块，但完整度闸照数据查）；wait 照批 8 既有模式（`frames` 与 `locators` 同列）。停在不出区块的形态时步骤既有的 `frames` 不动。层数上限 `FRAME_PATH_MAX_DEPTH`。删掉最后一层即删 `frames` 键；层内删空是不完整态。收窄带来的两条执行核边角入台账 P2-10 (f)(g)。
14. **拾取回填只做消费侧**：`PickResult` 增可选 `frames`，回填时「载荷带 `frames` 才写（`[]` 即删键），不带不动」；目标步骤的表单不出区块时（`formShowsFrameBlock(step)` 为假——act 的 `scroll`、expect 的 `url` / `title` / `screenshot`、wait 的非 selector 态）载荷的 `frames` 不落——落上去的 `frames` 在表单里看不见也删不掉（Task 8 实现回报的顾虑，先对 scroll 加守卫，终审修复波推广到单份判据）；生产侧（录制器 frame 上下文）属批 5。
15. **`CLAUDE.md` 不动**：路径数仍是 A–O 十五条，本批只在既有路径里加场景。

## 执行须知

- 会话工具是桌面独有（server 没有副本，`makeUitestTools` 只被 `uitest-ipc.ts` 与两条 E2E 引用）。core 的改动只有 `aria.ts` 新增导出，桌面经 alias 直引源码；合并后主树仍须 `npm --prefix packages/tianshu-core run build`（server jest 读 dist）。
- 单测里的页面是替身（`tests/uitest/uitest-tools.test.ts` 的 `makePage`），没有 `frames()`——所有新逻辑遇到这种 page 必须按「没有 iframe」处理，既有 107 条用例除 Task 4 点名改写的一条外不得变红。
- 工具入参的 zod 校验发生在调用方，不在 `execute` 里——单测要测参数面，照既有「depth 只收 1–20 的整数」用例用 `tool.parameters.safeParse`。
- `evaluate` 的回调经 Playwright 序列化进页面执行：**函数体必须自包含**，不得引用模块内的其它函数或常量（引用了就是运行期 `ReferenceError`）。
- 桌面 E2E 经钩子读 core 源码，不需要重建 dist；server E2E 读的是 core dist，Task 9 开头先重建。两个 E2E 脚本都在 `npm run typecheck` 的第三段（`tsconfig.e2e.json`）里过 tsc——E2E 片段必须类型干净。
- 本机 server E2E 须带 `TIANSHU_E2E_SKIP_BUILD=1` 与 `UITEST_BROWSER_PATH="C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe"`（否则直连链去官方 CDN 下载浏览器，本机下不动）；首次先在 `apps/tianshu-server` 跑 `npm run prisma:generate`。
- 桌面 E2E 的汇总行打印在逐条列表**之前**，要计数用变量捕获：`out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "$out" | grep -c '^  PASS'`（约 2 分钟）。server E2E 约 95 秒，日志里每条 PASS 出现两遍。
- server E2E 的链路级异常（「直连链路失败 / 中继链路失败」）只打印一行、不进汇总，退出码仍是 0——验收除退出码还要看汇总 50/50 与 ⑥-b 计数 4；「链路抛错即退出码 1」的加固排在终审修复波（Task 9 实现者第一跑只跑了 26/26 却是 exit=0，原因未定位，之后四跑全绿）。
- 桌面 `tests/uitest` 全目录有 5 条已知红（`binary-resolver.test.ts` 4 条 Windows chmod 语义、`case-list.test.tsx` 负载偶发超时）——验收只跑改动相关的测试文件。
- 改任何被测试钉住的文案之前，先在该测试文件里搜钉子，别截断搜索输出（批 2 的 P2-7 修复在这里漏过一条）。
- **每条新用例提交前做一次变异验证**：把对应的实现临时改错，确认这条用例会红，再改回；变异体不得进提交，结果写进报告。Task 2、3、4 各出过一次「计划里的用例看着对、实现对改错也照样全绿」——夹具里几个条件恰好同时成立，删掉任一个都不红。
- 计划里的测试代码块与 prettier 冲突时（`npm run lint` 的 `prettier/prettier` 是 error 级），以 prettier 的格式化结果为准——只重排换行，语句、数值、文案不变；在报告里注明。
- 变异验证的还原不要用 `git checkout -- <文件>` 或 `git restore`（会把工作树里未提交的改动一并抹掉——Task 6 的实现者出过一次）：用反向 Edit 改回去，再比对哈希或 `git diff`。变异验证在提交**之前**完成。

---

### Task 1: core 纯函数——`frameKeyOfRef` / `framePathLabel` / iframe 行折空链

**Files:**
- Modify: `packages/tianshu-core/src/uitest/aria.ts:1-20`（文件头注释）、`:22`（import）、`:25-34`（`AriaElement`）、`:154` 起（`ariaToLocatorChain`）
- Test: `packages/tianshu-core/src/uitest/aria.test.ts`

**Interfaces:**
- Consumes: 无（本批第一个任务）。`FramePath` / `LocatorChain` 已由 `./schema` 导出。
- Produces:
  - `AriaElement` 增可选 `frames?: FramePath`
  - `export function frameKeyOfRef(ref: string): string`——`"e12"` → `""`，`"f5e12"` → `"f5"`，形态不符 → `""`
  - `export function framePathLabel(frames: FramePath): string`——各层取首 hint，层间 `" > "`；空路径 `""`，空层 `"(空)"`。单 hint 标签：css 取选择器原文；`role=<role>[<name>]`（无 name 不带方括号）；`text=<text>`、`label=<label>`、`placeholder=<text>`、`testId=<id>`
  - `ariaToLocatorChain` 对 role 为 `iframe` / `frame` 的元素（带 name 也一样）返回 `[]`

- [ ] **Step 1: 写失败的测试**

`aria.test.ts` 文件头注释补一行 PA 批 3 说明，import 里补 `frameKeyOfRef`、`framePathLabel`。文件末尾追加：

```ts
describe("frame 前缀与 frame 路径标签（PA 批 3）", () => {
  it("frameKeyOfRef：无前缀 → 空串；带前缀 → f<N>；形态不符 → 空串", () => {
    expect(frameKeyOfRef("e12")).toBe("");
    expect(frameKeyOfRef("f5e12")).toBe("f5");
    expect(frameKeyOfRef("f3e4")).toBe("f3");
    expect(frameKeyOfRef("x1")).toBe("");
  });

  it("framePathLabel：各层取首 hint，css 取选择器原文，层间 ' > '", () => {
    expect(framePathLabel([])).toBe("");
    expect(
      framePathLabel([
        [{ by: "css", selector: "#outer" }],
        [{ by: "css", selector: "#nested" }],
      ]),
    ).toBe("#outer > #nested");
    expect(
      framePathLabel([
        [{ by: "css", selector: "#a" }, { by: "css", selector: "#b" }],
      ]),
    ).toBe("#a");
    expect(framePathLabel([[]])).toBe("(空)");
  });

  it("framePathLabel：六种 by 各有自己的标签形态", () => {
    expect(
      framePathLabel([
        [{ by: "role", role: "dialog", name: "详情" }],
        [{ by: "role", role: "main" }],
        [{ by: "text", text: "登录" }],
        [{ by: "label", label: "用户名" }],
        [{ by: "placeholder", text: "搜索" }],
        [{ by: "testId", id: "frame-1" }],
      ]),
    ).toBe(
      "role=dialog[详情] > role=main > text=登录 > label=用户名 > placeholder=搜索 > testId=frame-1",
    );
  });
});
```

「ariaToLocatorChain 三分支」这个 describe 里追加一条：

```ts
it("role 为 iframe / frame 的行（即使带 name）→ 空链（iframe 不是可定位的 ARIA role）", () => {
  expect(
    ariaToLocatorChain({ ref: "e3", role: "iframe", name: "标题框" }),
  ).toEqual([]);
  expect(ariaToLocatorChain({ ref: "e4", role: "frame" })).toEqual([]);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/aria.test.ts`
Expected: FAIL——`frameKeyOfRef` / `framePathLabel` 不是函数，iframe 两条返回了 role hint。

- [ ] **Step 3: 实现**

`aria.ts`：import 补 `type FramePath`；`AriaElement` 加 `frames?: FramePath`（注释：由桌面快照流程按 ref 前缀标注，解析器自己不填）；新增

```ts
const REF_FRAME_RE = /^(f\d+)?e\d+$/;

/** ref 的 frame 前缀（PA 批 3）：主 frame 首个文档的 ref 没有前缀（"e12" → ""），
 *  其余都是 "f<N>e<M>"（→ "f<N>"）。形态不符按无前缀处理。 */
export function frameKeyOfRef(ref: string): string {
  return REF_FRAME_RE.exec(ref)?.[1] ?? "";
}
```

`framePathLabel` 与单 hint 标签助手（`frameHintLabel`，`switch` 穷举六种 `by`）放在文件末尾；`ariaToLocatorChain` 开头加一行 `if (FRAME_ROLES.has(el.role)) return [];`（放在 role+name 分支之前）。文件头注释补 PA 批 3 一条。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/aria.test.ts`
Expected: PASS（原 13 条 + 新 4 条）

Run: `npm --prefix packages/tianshu-core run build`
Expected: 退出码 0

- [ ] **Step 5: 提交**

```bash
git add packages/tianshu-core/src/uitest/aria.ts packages/tianshu-core/src/uitest/aria.test.ts
git commit -m "feat(uitest): PA 批3 Task 1——core frameKeyOfRef / framePathLabel，iframe 行折空链"
```

---

### Task 2: 桌面 `uitest-frame.ts`——frame 路径折算与前缀探测

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-frame.ts`
- Create: `apps/tianshu-desktop/tests/lib/uitest-frame-fake.ts`（测试替身，Task 3 / Task 4 的用例也用）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-frame.test.ts`（新）

**Interfaces:**
- Consumes: Task 1 的 `frameKeyOfRef`、`type AriaElement`；core 的 `FRAME_PATH_MAX_DEPTH`、`type FramePath`、`type LocatorChain`、`type PlaywrightPageLike`。
- Produces:
  - `export type FrameProbePage = Pick<Page, "frames" | "mainFrame">`（`Page` / `Frame` 取自 `playwright-core` 的真实类型——不做结构化收窄，理由见实测依据）
  - `export interface FrameAttributes { id: string; name: string | null; title: string | null; path: string }`
  - `export function readFrameAttributes(node: Node): FrameAttributes`——经 `frameElement().evaluate` 注入页面执行的回调，函数体自包含
  - `export async function framePathOf(frame: Frame): Promise<FramePath | undefined>`——自外向内逐层折成单 hint 定位链；层数超过 `FRAME_PATH_MAX_DEPTH`、主 frame、或任一层无可用候选 → `undefined`
  - `export async function probeFrameKeys(page: PlaywrightPageLike | FrameProbePage, keys: ReadonlySet<string>, timeoutMs: number): Promise<Map<string, FramePath>>`——已解释的前缀 → 路径（字面写成 `async function`：函数体 `return Promise.race([全部探测结算, 待解释集合清空])` 即可做到清空即返回）

- [ ] **Step 1: 写测试替身**

`tests/lib/uitest-frame-fake.ts`（新文件，全文即接口）：

```ts
import type { Frame, Page } from "playwright-core";
import { vi } from "vitest";

/** 单个替身 frame 的剧本 */
export interface FakeFrameSpec {
  /** 父 frame 在入参里的下标；缺省 = 直接挂在主 frame 下 */
  parent?: number;
  /** 一行探测快照文本（如 "- generic [ref=f5e1]:"）；缺省空串（空 frame） */
  probe?: string;
  /** 探测抛错（已分离、超时） */
  probeError?: Error;
  /** 探测耗时（毫秒，缺省 0） */
  probeDelayMs?: number;
  /** 探测永不返回（挂起的 frame）——不起定时器 */
  hang?: boolean;
  /** frameElement() 抛错（frame 已分离） */
  frameError?: Error;
  /** frameElement().evaluate 回传的 iframe 元素属性 */
  attrs?: {
    id?: string;
    name?: string | null;
    title?: string | null;
    path?: string;
  };
  /** 选择器 → 该 iframe 元素在父文档内的命中数（未登记的选择器记 0） */
  hits?: Record<string, number>;
}

export interface FakeFrameWorld {
  page: Page;
  main: Frame;
  /** 子 frame，顺序同入参 */
  frames: Frame[];
  /** 各子 frame 被探测的次数（下标同 frames） */
  probes: number[];
  /** 主 frame 被探测的次数（应为 0） */
  mainProbes: number;
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function makeFrameWorld(specs: FakeFrameSpec[]): FakeFrameWorld {
  const probes = specs.map(() => 0);
  const frames: Frame[] = [];
  const world: FakeFrameWorld = {
    page: {} as Page,
    main: {} as Frame,
    frames,
    probes,
    mainProbes: 0,
  };
  function makeFrame(index: number | null): Frame {
    const spec = index === null ? undefined : specs[index];
    const frame = {
      locator: vi.fn((selector: string) => ({
        count: async () =>
          specs.reduce(
            (sum, child, i) =>
              i !== index && (child.parent ?? null) === index
                ? sum + (child.hits?.[selector] ?? 0)
                : sum,
            0,
          ),
        ariaSnapshot: vi.fn(async () => {
          if (spec === undefined) {
            world.mainProbes += 1;
            return "";
          }
          probes[index as number] += 1;
          if (spec.hang === true) await new Promise<never>(() => {});
          if (spec.probeDelayMs !== undefined) await sleep(spec.probeDelayMs);
          if (spec.probeError !== undefined) throw spec.probeError;
          return spec.probe ?? "";
        }),
      })),
      parentFrame: () =>
        index === null ? null : (frames[spec?.parent ?? -1] ?? world.main),
      frameElement: async () => {
        if (spec?.frameError !== undefined) throw spec.frameError;
        return {
          evaluate: async () => ({
            id: "",
            name: null,
            title: null,
            path: "body > iframe",
            ...spec?.attrs,
          }),
          dispose: async () => {},
        };
      },
    };
    return frame as unknown as Frame;
  }
  world.main = makeFrame(null);
  specs.forEach((_spec, index) => frames.push(makeFrame(index)));
  world.page = {
    frames: () => [world.main, ...frames],
    mainFrame: () => world.main,
  } as unknown as Page;
  return world;
}
```

- [ ] **Step 2: 写失败的测试**

`tests/uitest/uitest-frame.test.ts`：文件头注释说明三块（浏览器内回调的离线直调、frame 路径折算、前缀探测），写法照本目录其它测试文件。离线直调用的假 DOM：

```ts
interface FakeNode {
  nodeType: number;
  tagName: string;
  id: string;
  parentElement: FakeNode | null;
  previousElementSibling: FakeNode | null;
  nextElementSibling: FakeNode | null;
  getAttribute(name: string): string | null;
}
function el(
  tag: string,
  attrs: Record<string, string> = {},
  children: FakeNode[] = [],
): FakeNode {
  const node: FakeNode = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: attrs.id ?? "",
    parentElement: null,
    previousElementSibling: null,
    nextElementSibling: null,
    getAttribute: (name) => attrs[name] ?? null,
  };
  children.forEach((child, index) => {
    child.parentElement = node;
    child.previousElementSibling = children[index - 1] ?? null;
    child.nextElementSibling = children[index + 1] ?? null;
  });
  return node;
}
const css = (selector: string) => ({ by: "css" as const, selector });
const frame = (world: FakeFrameWorld, index: number) => world.frames[index];
const asNode = (node: FakeNode) => node as unknown as Node;
```

用例：

```ts
describe("readFrameAttributes（浏览器内回调，离线直调）", () => {
  it("路径从 html 的子元素起算；同标签兄弟唯一时不写序号", () => {
    const iframe = el("iframe", { title: "标题框" });
    const html = el("html", {}, [
      el("head"),
      el("body", {}, [el("main", {}, [el("button"), el("span"), iframe])]),
    ]);
    expect(readFrameAttributes(asNode(html))).toEqual({
      id: "", name: null, title: null, path: "",
    });
    expect(readFrameAttributes(asNode(iframe))).toEqual({
      id: "", name: null, title: "标题框", path: "body > main > iframe",
    });
  });

  it("同类兄弟中的第二个带 :nth-of-type(2)；id / name / title 原样读出", () => {
    const first = el("iframe");
    const second = el("iframe", { id: "b", name: "nm", title: "tt" });
    el("body", {}, [first, second]);
    expect(readFrameAttributes(asNode(second))).toEqual({
      id: "b", name: "nm", title: "tt", path: "body > iframe:nth-of-type(2)",
    });
    expect(readFrameAttributes(asNode(first))).toMatchObject({
      path: "body > iframe:nth-of-type(1)",
    });
  });
});

describe("framePathOf", () => {
  it("有 id → 单层 [[css #id]]；嵌套两层 → 两层路径（自外向内）", async () => {
    const world = makeFrameWorld([
      { probe: "- generic [ref=f1e1]:", attrs: { id: "outer" }, hits: { "#outer": 1 } },
      { parent: 0, probe: "- generic [ref=f5e1]:", attrs: { id: "nested" }, hits: { "#nested": 1 } },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([[css("#outer")]]);
    expect(await framePathOf(frame(world, 1))).toEqual([
      [css("#outer")],
      [css("#nested")],
    ]);
  });

  it("无 id 有 name → iframe[name=…]；只有 title → iframe[title=…]；都有时 id 优先", async () => {
    const world = makeFrameWorld([
      { attrs: { name: "nm" }, hits: { 'iframe[name="nm"]': 1 } },
      { attrs: { title: "tt" }, hits: { 'iframe[title="tt"]': 1 } },
      // 第 3 个剧本的 name 不能与第 1 个相同：替身的 count() 对同一父 frame
      // 下各子 frame 的 hits 求和（真实页面里两个同级 iframe 同名时，该
      // 选择器同样命中 2 个），name 候选就不唯一了
      { attrs: { id: "i", name: "nm2" }, hits: { "#i": 1, 'iframe[name="nm2"]': 1 } },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([[css('iframe[name="nm"]')]]);
    expect(await framePathOf(frame(world, 1))).toEqual([[css('iframe[title="tt"]')]]);
    expect(await framePathOf(frame(world, 2))).toEqual([[css("#i")]]);
  });

  it("id 在父文档内命中 2 个 → 退到 name", async () => {
    const world = makeFrameWorld([
      { attrs: { id: "dup", name: "nm" }, hits: { "#dup": 2, 'iframe[name="nm"]': 1 } },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([[css('iframe[name="nm"]')]]);
  });

  it('id 不是简单 CSS 标识符 → iframe[id="…"]；属性值含引号 → CSS 字符串转义', async () => {
    const world = makeFrameWorld([
      { attrs: { id: ":r1:" }, hits: { 'iframe[id=":r1:"]': 1 } },
      { attrs: { name: 'say "hi"' }, hits: { 'iframe[name="say \\"hi\\""]': 1 } },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([[css('iframe[id=":r1:"]')]]);
    expect(await framePathOf(frame(world, 1))).toEqual([
      [css('iframe[name="say \\"hi\\""]')],
    ]);
  });

  it("三者皆无 → 浏览器回调给出的 nth-of-type 路径；候选全不唯一 → undefined", async () => {
    const world = makeFrameWorld([
      { attrs: { path: "body > div > iframe" }, hits: { "body > div > iframe": 1 } },
      { attrs: { path: "x" }, hits: {} },
    ]);
    expect(await framePathOf(frame(world, 0))).toEqual([[css("body > div > iframe")]]);
    expect(await framePathOf(frame(world, 1))).toBeUndefined();
  });

  it("嵌套超过 FRAME_PATH_MAX_DEPTH 层 → undefined；主 frame → undefined", async () => {
    const specs = Array.from({ length: 4 }, (_, i) => ({
      parent: i === 0 ? undefined : i - 1,
      attrs: { id: `l${i}` },
      hits: { [`#l${i}`]: 1 },
    }));
    const world = makeFrameWorld(specs);
    expect(await framePathOf(frame(world, 3))).toBeUndefined();
    expect(await framePathOf(world.main)).toBeUndefined();
  });
});

describe("probeFrameKeys", () => {
  it("逐 frame 取一行快照读前缀：前缀 → 各自路径；主 frame 不被探测", async () => {
    const world = makeFrameWorld([
      { probe: '- button "a" [ref=f1e2]', attrs: { id: "outer" }, hits: { "#outer": 1 } },
      { probe: "- generic [ref=f5e1]:", attrs: { id: "b" }, hits: { "#b": 1 } },
    ]);
    const found = await probeFrameKeys(world.page, new Set(["f1", "f5"]), 5000);
    expect([...found]).toEqual([
      ["f1", [[css("#outer")]]],
      ["f5", [[css("#b")]]],
    ]);
    expect(world.probes).toEqual([1, 1]);
    expect(world.mainProbes).toBe(0);
  });

  it("keys 里的前缀全部解释完即返回，不等仍在挂起的探测", async () => {
    const world = makeFrameWorld([
      { probe: "- generic [ref=f1e1]:", attrs: { id: "outer" }, hits: { "#outer": 1 } },
      { probe: "- generic [ref=f9e1]:", hang: true },
    ]);
    const outcome = await Promise.race([
      probeFrameKeys(world.page, new Set(["f1"]), 5000).then((found) => [...found]),
      sleep(500).then(() => "TIMEOUT" as const),
    ]);
    expect(outcome).toEqual([["f1", [[css("#outer")]]]]);
  });

  it("探测抛错（已分离）或返回空串（空 frame）的 frame 被跳过", async () => {
    const world = makeFrameWorld([
      { probeError: new Error("Frame was detached") },
      { probe: "" },
      { probe: "- generic [ref=f4e1]:", attrs: { id: "ok" }, hits: { "#ok": 1 } },
    ]);
    expect([
      ...(await probeFrameKeys(world.page, new Set(["f4"]), 5000)),
    ]).toEqual([["f4", [[css("#ok")]]]]);
  });

  it("待解释的前缀没有任何 frame 能对上 → 全部探测结束后返回空表", async () => {
    const world = makeFrameWorld([
      { probeDelayMs: 20, probeError: new Error("Timeout 5000ms exceeded.") },
    ]);
    expect(await probeFrameKeys(world.page, new Set(["f3"]), 5000)).toEqual(
      new Map(),
    );
  });

  it("路径折不出来（嵌套过深）的前缀不留在待解释集合里——不空等", async () => {
    const specs = [
      ...Array.from({ length: 4 }, (_, i) => ({
        parent: i === 0 ? undefined : i - 1,
        probe: `- generic [ref=f${i + 1}e1]:`,
      })),
      // 挂起的兄弟 frame：没有它，四个探测立即结算，空转的实现也立刻返回
      { probe: "- generic [ref=f9e1]:", hang: true },
    ];
    const outcome = await Promise.race([
      probeFrameKeys(makeFrameWorld(specs).page, new Set(["f4"]), 5000),
      sleep(500).then(() => "TIMEOUT" as const),
    ]);
    expect(outcome).toEqual(new Map());
  });

  it("两个待解释前缀的折算耗时不一：返回时两条都在（清空判定以「折算结束」为准）", async () => {
    const world = makeFrameWorld([
      { parent: 1, probe: "- generic [ref=f1e1]:", attrs: { id: "inner" }, hits: { "#inner": 1 } },
      { probe: "- generic [ref=f9e1]:", attrs: { id: "outer" }, hits: { "#outer": 1 } },
      { probe: "- generic [ref=f5e1]:", attrs: { id: "flat" }, hits: { "#flat": 1 } },
    ]);
    expect(
      Object.fromEntries(await probeFrameKeys(world.page, new Set(["f1", "f5"]), 5000)),
    ).toEqual({
      f1: [[css("#outer")], [css("#inner")]],
      f5: [[css("#flat")]],
    });
  });

  it("探测出待解释前缀后 frame 已分离（frameElement 抛错）→ 该前缀视为解释完，仍立即返回", async () => {
    const world = makeFrameWorld([
      { probe: "- generic [ref=f1e1]:", frameError: new Error("Frame has been detached.") },
      { probe: "- generic [ref=f9e1]:", hang: true },
    ]);
    const outcome = await Promise.race([
      probeFrameKeys(world.page, new Set(["f1"]), 5000),
      sleep(500).then(() => "TIMEOUT" as const),
    ]);
    expect(outcome).toEqual(new Map());
  });

  it("page 没有 frames()（既有替身 page）→ 空表", async () => {
    expect(await probeFrameKeys({} as never, new Set(["f1"]), 5000)).toEqual(
      new Map(),
    );
  });
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-frame.test.ts`
Expected: FAIL——模块 `uitest-frame` 不存在。

- [ ] **Step 4: 实现 `uitest-frame.ts`**

模块结构（每个函数不超过 20 行）：

- `readFrameAttributes(node: Node)`：自包含。`const el = node as Element`；自下而上走 `parentElement`，每一步取 `tagName.toLowerCase()`，统计前面同标签兄弟数得序号、再看后面有没有同标签兄弟——序号为 1 且没有同标签兄弟时只写标签名，否则写 `标签:nth-of-type(序号)`；路径丢掉最外层 `html` 那一段后以 `" > "` 连接（对 `html` 自己调用时路径是空串）。返回 `{ id, name: getAttribute("name"), title: getAttribute("title"), path }`。内部助手写在函数体里。
- `frameLevels(frame)`：`parentFrame()` 非空就一直向上，返回自外向内的 frame 数组（不含主 frame）。
- `readAttributes(level)`：`const handle = await level.frameElement()`，`try` 里 `handle.evaluate(readFrameAttributes)`，`finally` 里 `handle.dispose().catch(() => {})`。
- `cssQuote(value)`：CSS 双引号字符串字面量，只转义五个会破坏字面量的字符——`\` → `\\`、`"` → `\"`、换行 → `\a `、回车 → `\d `、换页 → `\c `（十六进制转义后跟空格）。
- `cssIdSelector(id)`：`/^[A-Za-z_][A-Za-z0-9_-]*$/` 命中 → `` `#${id}` ``，否则 `` `iframe[id=${cssQuote(id)}]` ``。
- `iframeCandidates(attrs)`：按裁定 6 的顺序排出非空候选，末尾恒有 `attrs.path`。
- `iframeChainOf(level)`：`parentFrame()` 为空返回 `undefined`；读属性；逐个候选用 `parent.locator(selector).count()` 判唯一，命中即返回 `[{ by: "css", selector }]`；都不唯一返回 `undefined`。
- `framePathOf(frame)`：层数为 0 或超过 `FRAME_PATH_MAX_DEPTH` → `undefined`；逐层 `iframeChainOf`，任一层 `undefined` 即整体 `undefined`。
- `probeKey(frame, timeoutMs)`：`frame.locator("body").ariaSnapshot({ mode: "ai", timeout: timeoutMs, depth: 1 })`，取第一个 `[ref=…]` 过 `frameKeyOfRef`；任何异常 → `undefined`。
- `probeFrameKeys(page, keys, timeoutMs)`：`keys` 为空、或 page 没有探测面（见下）→ 空表。否则对 `page.frames()` 里除 `page.mainFrame()` 外的 frame 并发起探测；每个探测得到前缀后，若它在待解释集合里就认领（同一前缀只认领一次）并折算路径——**折算结束**（得到路径、嵌套过深确定折不出、或 frame 已分离而抛错）后才把它移出待解释集合，得到路径的写进结果；待解释集合清空时立即返回。全部探测结束（`Promise.allSettled`）也返回。「移出」必须在折算之后：提前移出会让先折完的那个看到集合已空，带着缺项的表返回（Task 2 审阅发现的竞态）。
- 探测面判定写成类型守卫 `hasProbeFace(page): page is FrameProbePage`（`"frames" in page && "mainFrame" in page && typeof page.frames === "function"`），入参类型用联合 `PlaywrightPageLike | FrameProbePage`——调用方不必断言。

- [ ] **Step 5: 跑测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-frame.test.ts`
Expected: PASS（16 条）

Run: `npm run typecheck && npm run lint`
Expected: 退出码 0

- [ ] **Step 6: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-frame.ts apps/tianshu-desktop/tests/uitest/uitest-frame.test.ts apps/tianshu-desktop/tests/lib/uitest-frame-fake.ts
git commit -m "feat(uitest): PA 批3 Task 2——uitest-frame：frame 路径折算与前缀探测"
```

---

### Task 3: `uitest_snapshot`——`frames` 入参、aria 表标注、frame 图例

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-frame.ts`（追加标注与图例）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts:20-35`（文件头注释）、`:67-89`（import）、`:203-253`（`resolveSnapshotTarget` 加 `frames`）、`:453-466`（zod 参数面）、`:615-672`（`uitest_snapshot`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-frame.test.ts`、`apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `probeFrameKeys`、`FrameProbePage`；Task 1 的 `frameKeyOfRef`、`framePathLabel`、`AriaElement`；core 的 `resolveScope`。
- Produces:
  - `export interface SnapshotFrames { elements: AriaElement[]; legend: string }`
  - `export async function annotateSnapshotFrames(page: PlaywrightPageLike | FrameProbePage, parsed: readonly AriaElement[], anchorPath: FramePath, probeTimeoutMs: number): Promise<SnapshotFrames>`——`anchorPath` 是快照目标所在 frame 的路径（主 frame 传 `[]`）；`legend` 是图例条目以 `"; "` 连接的文本，没有条目时 `""`
  - `resolveSnapshotTarget(page, locators, frames)` 第三参 `FramePath`（空数组 = 主 frame）；`SnapshotTargetResolution.targeted` 在 `locators` 非空**或** `frames` 非空时为 `true`
  - `uitest_snapshot` 入参增 `frames?: FramePath`；模块级 `framePathToolSchema`（zod，Task 4 的三个工具也用）

**规则（实现与测试都照此）**

- 锚点前缀 `anchorKeyOf(parsed)`：不在 iframe 行下的元素（`inFrame !== true`）的前缀集合恰有一个 → 取它；没有这类元素、或前缀不止一个 → `undefined`。
- 待探测前缀：iframe 行下的元素里，前缀非空且不等于锚点前缀的那些。
- 标注：`key = frameKeyOfRef(el.ref)`；`path` 取 `el.inFrame === true` 时探测表里 `key` 对应的路径，否则 `key === anchorKey` 时取 `anchorPath`，其余 `undefined`。`path` 为 `undefined` 不写 `frames` 键；`path` 为空数组且 `key` 为空串也不写（主 frame 首个文档保持原形）；其余写 `frames: path`。
- 图例：锚点前缀非空时排最前一条 `${anchorKey}=${anchorPath 非空 ? framePathLabel(anchorPath) : "主页面"}`；其后是探测表里的 `${key}=${framePathLabel(path)}`，按编号（`f` 后的数字）升序。

- [ ] **Step 1: 写失败的测试**

`uitest-frame.test.ts` 追加（import 补 `annotateSnapshotFrames` 与 `parseAriaSnapshot`）：

```ts
const WHOLE = [
  '- button "顶层按钮" [ref=e2]',
  "- iframe [ref=e3]:",
  "  - generic [ref=f1e1]:",
  '    - button "外层按钮" [ref=f1e2]',
  "    - iframe [ref=f1e3]:",
  '      - button "内层按钮" [ref=f6e2]',
].join("\n");
const twoLevelWorld = () =>
  makeFrameWorld([
    { probe: "- generic [ref=f1e1]:", attrs: { id: "outer" }, hits: { "#outer": 1 } },
    { parent: 0, probe: '- button "x" [ref=f6e2]', attrs: { id: "nested" }, hits: { "#nested": 1 } },
  ]);

describe("annotateSnapshotFrames", () => {
  it("主 frame 首个文档（无前缀、无 iframe）：元素原样返回，不写 frames 键，不探测", async () => {
    const parsed = parseAriaSnapshot('- button "登录" [ref=e5]');
    const world = twoLevelWorld();
    const out = await annotateSnapshotFrames(world.page, parsed, [], 5000);
    expect(out).toEqual({ elements: parsed, legend: "" });
    expect(world.probes).toEqual([0, 0]);
  });

  it("整页快照：iframe 行下的元素带探测到的路径，iframe 行自身与主页面元素不带；图例按编号升序", async () => {
    const out = await annotateSnapshotFrames(
      twoLevelWorld().page,
      parseAriaSnapshot(WHOLE),
      [],
      5000,
    );
    expect(out.elements).toEqual([
      { ref: "e2", role: "button", name: "顶层按钮" },
      { ref: "e3", role: "iframe" },
      { ref: "f1e1", role: "generic", inFrame: true, frames: [[css("#outer")]] },
      { ref: "f1e2", role: "button", name: "外层按钮", inFrame: true, frames: [[css("#outer")]] },
      { ref: "f1e3", role: "iframe", inFrame: true, frames: [[css("#outer")]] },
      { ref: "f6e2", role: "button", name: "内层按钮", inFrame: true, frames: [[css("#outer")], [css("#nested")]] },
    ]);
    expect(out.legend).toBe("f1=#outer; f6=#outer > #nested");
  });

  it("主 frame 整页导航后：主页面元素 frames: []，图例首项 fN=主页面", async () => {
    const parsed = parseAriaSnapshot('- button "第二页按钮" [ref=f3e4]');
    const out = await annotateSnapshotFrames({} as never, parsed, [], 5000);
    expect(out).toEqual({
      elements: [{ ref: "f3e4", role: "button", name: "第二页按钮", frames: [] }],
      legend: "f3=主页面",
    });
  });

  it("锚点是子 frame（frames 入参）：不在 iframe 行下的元素带锚点路径", async () => {
    const parsed = parseAriaSnapshot('- button "内层按钮" [ref=f6e2]');
    const out = await annotateSnapshotFrames(
      {} as never,
      parsed,
      [[css("#outer")], [css("#nested")]],
      5000,
    );
    expect(out.elements).toEqual([
      { ref: "f6e2", role: "button", name: "内层按钮", frames: [[css("#outer")], [css("#nested")]] },
    ]);
    expect(out.legend).toBe("f6=#outer > #nested");
  });

  it("探测无果的前缀：元素不写 frames、图例不列", async () => {
    const out = await annotateSnapshotFrames({} as never, parseAriaSnapshot(WHOLE), [], 5000);
    expect(out.elements.find((e) => e.ref === "f6e2")).toEqual({
      ref: "f6e2", role: "button", name: "内层按钮", inFrame: true,
    });
    expect(out.legend).toBe("");
  });

  it("不在 iframe 行下的元素前缀不一致（无前缀的在前）→ 都不写 frames、图例为空", async () => {
    const parsed = parseAriaSnapshot('- button "a" [ref=e2]\n- button "b" [ref=f3e4]');
    const out = await annotateSnapshotFrames(twoLevelWorld().page, parsed, [], 5000);
    expect(out).toEqual({ elements: parsed, legend: "" });
  });

  // 下面三条是 Task 3 审阅补的判别用例——上面几条对四条子规则里的四种错误写法
  // 都不会红（前缀不一致时「取第一个」、空串进探测集合、图例不排序、锚点条目排最后）

  it("不在 iframe 行下的元素前缀不一致（带前缀的在前）→ 都不写 frames、图例为空", async () => {
    const parsed = parseAriaSnapshot('- button "b" [ref=f3e4]\n- button "a" [ref=e2]');
    const out = await annotateSnapshotFrames({} as never, parsed, [], 5000);
    expect(out).toEqual({ elements: parsed, legend: "" });
  });

  // 夹具必须是「主 frame 导航后」的形态：首个文档形态下锚点前缀恰好也是空串，
  // 空串会被「不等于锚点前缀」顺带排除，删掉「前缀非空」的条件用例照样全绿
  it("iframe 行下出现无前缀的 ref（主 frame 导航后）：空串不进待探测集合，不探测", async () => {
    const world = twoLevelWorld();
    const out = await annotateSnapshotFrames(
      world.page,
      parseAriaSnapshot('- iframe [ref=f3e2]:\n  - button "x" [ref=e4]'),
      [],
      5000,
    );
    expect(out).toEqual({
      elements: [
        { ref: "f3e2", role: "iframe", frames: [] },
        { ref: "e4", role: "button", name: "x", inFrame: true },
      ],
      legend: "f3=主页面",
    });
    expect(world.probes).toEqual([0, 0]);
  });

  it("图例：锚点条目排最前，其后探测条目按编号升序（不是插入序，也不是字典序）", async () => {
    const world = makeFrameWorld([
      { probe: "- generic [ref=f10e1]:", attrs: { id: "ten" }, hits: { "#ten": 1 } },
      { probe: "- generic [ref=f9e1]:", attrs: { id: "nine" }, hits: { "#nine": 1 } },
    ]);
    const parsed = parseAriaSnapshot(
      [
        '- button "第二页" [ref=f3e1]',
        "- iframe [ref=f3e2]:",
        "  - generic [ref=f10e1]",
        "- iframe [ref=f3e3]:",
        "  - generic [ref=f9e1]",
      ].join("\n"),
    );
    const out = await annotateSnapshotFrames(world.page, parsed, [], 5000);
    expect(out.legend).toBe("f3=主页面; f9=#nine; f10=#ten");
  });
});
```

`uitest-tools.test.ts`：文件头注释补 PA 批 3 一条，import 补 `makeFrameWorld`。在 `makeHarness` 之后加替身：

```ts
/** PA 批 3：带 frame 探测面的替身 page——scope 是经 #outer 进入后的作用域 */
function makeFramePage(snapshot: string) {
  const innerButton = makeLocator({});
  const scope = {
    locator: vi.fn((_selector: string) => makeLocator({ count: 1 })),
    getByRole: vi.fn(() => innerButton),
    getByText: vi.fn(() => innerButton),
    getByLabel: vi.fn(() => innerButton),
    getByPlaceholder: vi.fn(() => innerButton),
    getByTestId: vi.fn(() => innerButton),
  };
  const frameLocator = Object.assign(makeLocator({ count: 1 }), {
    contentFrame: () => scope,
  });
  const world = makeFrameWorld([
    { probe: "- generic [ref=f5e1]:", attrs: { id: "outer" }, hits: { "#outer": 1 } },
  ]);
  const page = makePage({ bodyText: "x", ariaSnapshot: snapshot });
  page.locator.mockImplementation((selector: string) =>
    selector === "body" ? page.bodyLocator : frameLocator,
  );
  return Object.assign(page, {
    frames: world.page.frames,
    mainFrame: world.page.mainFrame,
    frameLocator,
    scope,
    innerButton,
  });
}
```

「uitest_snapshot」这个 describe 追加五条：

```ts
it("PA 批 3：快照含 iframe → 末尾另起一行附 frame 图例；超 16KB 时图例仍在截断提示之后", async () => {
  const text = '- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]';
  const page = makeFramePage(text);
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  expect(await byName("uitest_snapshot").execute(CTX, {})).toBe(
    `${text}\n[frame 图例] f5=#outer`,
  );
  const big = makeFramePage(`${"x".repeat(17 * 1024)}\n${text}`);
  const second = makeHarness({ page: big });
  await second.byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  const out = (await second.byName("uitest_snapshot").execute(CTX, {})) as string;
  expect(out).toContain("快照超 16KB 已截断");
  expect(out.endsWith("\n[frame 图例] f5=#outer")).toBe(true);
});

it("PA 批 3：主 frame 整页导航后（f 前缀）：图例 f3=主页面，除 body 外没有任何定位调用", async () => {
  const page = makePage({
    bodyText: "x",
    ariaSnapshot: '- button "第二页按钮" [ref=f3e4]',
  });
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  expect(await byName("uitest_snapshot").execute(CTX, {})).toBe(
    '- button "第二页按钮" [ref=f3e4]\n[frame 图例] f3=主页面',
  );
  expect(page.locator.mock.calls.map((call) => call[0])).toEqual(["body"]);
});

it("PA 批 3：带 frames 取子 frame：在该 frame 内取 body、按定向增补 aria 表，图例给该 frame 的路径", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const frameSnap = '- button "框内" [ref=f5e2]';
  page.scope.locator.mockReturnValue(makeLocator({ count: 1, snapshot: frameSnap }));
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  await byName("uitest_snapshot").execute(CTX, {});
  const out = await byName("uitest_snapshot").execute(CTX, {
    frames: [[{ by: "css", selector: "#outer" }]],
  });
  expect(out).toBe(`${frameSnap}\n[frame 图例] f5=#outer`);
  expect(page.bodyLocator.ariaSnapshot).toHaveBeenCalledTimes(1);
  await byName("uitest_act").execute(CTX, { action: "click", ref: "e5" });
  expect(page.getByRole).toHaveBeenCalledWith("button", { name: "登录" });
});

it("PA 批 3：frames 与 locators 同传 → locators 在该 frame 内定向，图例给该 frame 的路径", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const rowSnap = '- row [ref=f5e2]:\n  - cell "框内单元格" [ref=f5e3]';
  const row = makeLocator({ count: 1, snapshot: rowSnap });
  page.scope.locator.mockImplementation((selector: string) =>
    selector === "body" ? makeLocator({ count: 1 }) : row,
  );
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  const out = await byName("uitest_snapshot").execute(CTX, {
    locators: [{ by: "css", selector: "#row" }],
    frames: [[{ by: "css", selector: "#outer" }]],
  });
  expect(out).toBe(`${rowSnap}\n[frame 图例] f5=#outer`);
  expect(page.scope.locator).toHaveBeenCalledWith("#row");
  expect(page.frameLocator.ariaSnapshot).not.toHaveBeenCalled();
});

it("PA 批 3：frame 路径错误（某层指向非 iframe）→ 定向快照失败并带原因", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const broken = makeLocator({});
  broken.count.mockRejectedValue(
    new Error('Selector "#outer" resolved to <div id="outer">…, <iframe> was expected'),
  );
  page.scope.locator.mockReturnValue(broken);
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  const out = await byName("uitest_snapshot").execute(CTX, {
    frames: [[{ by: "css", selector: "#outer" }]],
  });
  expect(toolResultText(out)).toContain("定向快照失败");
  expect(toolResultText(out)).toContain("frame 路径第 1 层无法进入");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-frame.test.ts tests/uitest/uitest-tools.test.ts`
Expected: FAIL——`annotateSnapshotFrames` 未导出；`uitest_snapshot` 的返回不带图例、`frames` 入参不被识别。

- [ ] **Step 3: 实现**

`uitest-frame.ts` 追加 `annotateSnapshotFrames` 与三个小助手（`anchorKeyOf`、`nestedKeysOf`、`withFramePath`）和图例组装（锚点条目 + 排序后的探测条目）；文件头注释写明上面「规则」四条。

`uitest-tools.ts`：
- import：`@tianshu/core` 补 `resolveScope`、`FRAME_PATH_MAX_DEPTH`、`type FramePath`；引 `./uitest-frame` 的 `annotateSnapshotFrames`。
- zod：`locatorChainSchema` 之后加 `framePathToolSchema`——`z.array(locatorChainSchema.min(1, "frame 路径每一层须至少一条定位 hint")).max(FRAME_PATH_MAX_DEPTH, \`frame 路径最多 ${FRAME_PATH_MAX_DEPTH} 层\`).optional()`。
- `resolveSnapshotTarget` 加第三参 `frames: FramePath`：链空时先 `resolveScope(page, frames)` 再 `scope.locator("body")`（`frames` 也为空时仍是 `page.locator("body")`——零新增调用）；`targeted = chain.length > 0 || frames.length > 0`。`UitestFrameError` 走既有的 `定向快照失败：${describeCause(cause)}——…` 文案。
- `uitest_snapshot`：参数面加 `frames`（describe：`只取该 frame（缺省主 frame）；与 locators 同传时 locators 在该 frame 内定位`）；描述改为「读取页面 aria 快照（≤16KB 截断）；元素带短 ref 供 uitest_act 即席引用，页面变化（导航/刷新）后 ref 失效需重拍；iframe 内的元素带 frame 前缀，返回末尾的 [frame 图例] 给出各前缀对应的 frame 路径——按 ref 可直接操作，直供时把该路径作为 frames 传入；大页面可先传 depth:3 看结构，再用 locators 定向子树下钻（locators 须唯一命中）」；取到 `raw` 后 `annotateSnapshotFrames(s.page, parseAriaSnapshot(raw), args.frames ?? [], SNAPSHOT_TIMEOUT_MS)`，用 `annotated.elements` 更新 aria 表（整页替换 / 定向增补的既有分支不变）；回喂抽成 `buildSnapshotFeed(raw, legend)`——截断与提示照旧，`legend` 非空时在末尾另起一行追加 `[frame 图例] ${legend}`。
- 文件头注释补 PA 批 3 一条（快照带图例、`frames` 入参、探测范围）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-frame.test.ts tests/uitest/uitest-tools.test.ts`
Expected: PASS（`uitest-frame` 16 + 9 条；`uitest-tools` 107 + 5 条）

Run: `npm run typecheck && npm run lint`
Expected: 退出码 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-frame.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-frame.test.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "feat(uitest): PA 批3 Task 3——uitest_snapshot 带 frames 入参、aria 表标注与 frame 图例"
```

---

### Task 4: `uitest_act` / `uitest_extract` / `uitest_expect`——`frames` 入参与按 ref 进 frame

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`：`uitest_act`（约 `:674-755`）、`uitest_extract`、`uitest_expect`、文件头注释
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: Task 3 的 aria 表条目（带可选 `frames`）、`framePathToolSchema`、`makeFramePage`；Task 1 的 `frameKeyOfRef`。
- Produces: 三个工具的入参都增 `frames?: FramePath`（describe：`所在 frame 的路径：外层→内层，每层一条指向 iframe 元素的定位链（最多 3 层）；缺省主 frame`）；工具自建的步骤对象里 `frames` 紧跟 `locators`，空数组不落键。

- [ ] **Step 1: 写失败的测试**

「uitest_act」里把批 1 的过渡守卫用例（标题以 `ref 位于 iframe 子树内` 开头的那条）改写成下面第一条，并追加其余三条：

```ts
it("ref 所在 frame 的路径未能确定（iframe 行下、探测无果）→ fail 引导重拍或直供，不落到主 frame", async () => {
  const page = makePage({
    bodyText: "x",
    ariaSnapshot: '- iframe [ref=e6]:\n  - button "内层" [ref=f1e3]',
  });
  const { byName } = await prepared(page);
  const out = await byName("uitest_act").execute(CTX, { action: "click", ref: "f1e3" });
  expect(isToolError(out)).toBe(true);
  expect(toolResultText(out)).toContain("所在 iframe 的路径未能确定");
  expect(toolResultText(out)).toContain("frames 直供");
  expect(page.getByRole).not.toHaveBeenCalled();
});

it("按 ref 操作 iframe 内元素：步骤带 frames，经 #outer 进入后按 role 定位", async () => {
  const page = makeFramePage('- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]');
  const { byName } = await prepared(page);
  expect(await byName("uitest_act").execute(CTX, { action: "click", ref: "f5e2" })).toContain("已执行 click");
  expect(page.scope.getByRole).toHaveBeenCalledWith("button", { name: "框内" });
  expect(page.innerButton.click).toHaveBeenCalledTimes(1);
  expect(page.getByRole).not.toHaveBeenCalled();
});

it("ref 与 frames 同传 → fail，不静默忽略其一（frames: [] 也算传了）", async () => {
  const page = makeFramePage('- button "框内" [ref=f5e2]');
  const { byName } = await prepared(page);
  for (const frames of [[[{ by: "css", selector: "#outer" }]], []]) {
    const out = await byName("uitest_act").execute(CTX, {
      action: "click", ref: "f5e2", frames,
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("ref 与 frames 不可同传");
  }
  expect(page.getByRole).not.toHaveBeenCalled();
});

it("locators + frames 直供：经 frame 进入后定位", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const { byName } = await prepared(page);
  await byName("uitest_act").execute(CTX, {
    action: "click",
    locators: [{ by: "css", selector: "#in-frame" }],
    frames: [[{ by: "css", selector: "#outer" }]],
  });
  expect(page.scope.locator).toHaveBeenCalledWith("#in-frame");
});

it("iframe 内的无名容器 ref：折不出定位链时，引导文案提 locators + frames 直供", async () => {
  const page = makeFramePage('- iframe [ref=e3]:\n  - generic [ref=f5e2]');
  const { byName } = await prepared(page);
  const out = await byName("uitest_act").execute(CTX, { action: "click", ref: "f5e2" });
  expect(isToolError(out)).toBe(true);
  expect(toolResultText(out)).toContain("无法折算定位链");
  expect(toolResultText(out)).toContain("locators + frames 直供");
  expect(page.getByRole).not.toHaveBeenCalled();
});

it("按 ref 操作 iframe 内元素失败：后缀引导提 locators + frames 直供；主页面元素的后缀不变", async () => {
  const page = makeFramePage(
    '- button "主页面" [ref=e5]\n- iframe [ref=e6]:\n  - button "框内" [ref=f5e2]',
  );
  const { byName } = await prepared(page);
  page.innerButton.click.mockRejectedValue(new Error("元素已变化"));
  const inFrame = await byName("uitest_act").execute(CTX, { action: "click", ref: "f5e2" });
  expect(toolResultText(inFrame)).toContain("动作 click 失败");
  expect(toolResultText(inFrame)).toContain("locators + frames 直供");
  page.getByRole().click.mockRejectedValue(new Error("元素已变化"));
  const main = await byName("uitest_act").execute(CTX, { action: "click", ref: "e5" });
  expect(toolResultText(main)).toContain("动作 click 失败");
  expect(toolResultText(main)).not.toContain("locators + frames 直供");
});

it("主 frame 整页导航后的无名容器 ref（条目 frames: []）：折不出定位链时仍是主页面文案", async () => {
  const page = makePage({ bodyText: "x", ariaSnapshot: "- generic [ref=f3e7]" });
  const { byName } = await prepared(page);
  const out = await byName("uitest_act").execute(CTX, { action: "click", ref: "f3e7" });
  expect(toolResultText(out)).toContain("无法折算定位链——请改用 locators 直供（如 css 选择器）");
  expect(toolResultText(out)).not.toContain("frames 直供");
});

it("主 frame 整页导航后的主页面元素（条目 frames: []）动作失败：后缀仍是主页面文案", async () => {
  const page = makePage({ bodyText: "x", ariaSnapshot: '- button "主页面" [ref=f3e5]' });
  const { byName } = await prepared(page);
  page.getByRole().click.mockRejectedValue(new Error("元素已变化"));
  const out = await byName("uitest_act").execute(CTX, { action: "click", ref: "f3e5" });
  expect(toolResultText(out)).toContain("动作 click 失败");
  expect(toolResultText(out)).toContain("locators 直供（如 css 选择器）");
  expect(toolResultText(out)).not.toContain("frames 直供");
});
```

「uitest_extract」「uitest_expect」各追加一条：

```ts
it("PA 批 3：frames 直供——在该 frame 内取值", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  page.scope.locator.mockReturnValue(makeLocator({ count: 1, text: "框内文本" }));
  expect(
    await byName("uitest_extract").execute(CTX, {
      description: "框内", locators: [{ by: "css", selector: "#n" }],
      frames: [[{ by: "css", selector: "#outer" }]],
    }),
  ).toBe("框内文本");
  expect(page.scope.locator).toHaveBeenCalledWith("#n");
});
```

```ts
it("PA 批 3：frames 直供——在该 frame 内断言", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  page.innerButton.innerText.mockResolvedValue("框内文本");
  expect(
    await byName("uitest_expect").execute(CTX, {
      matcher: "text", args: { text: "框内文本" },
      locators: [{ by: "role", role: "button" }],
      frames: [[{ by: "css", selector: "#outer" }]],
      timeoutMs: 500,
    }),
  ).toContain("断言通过");
  expect(page.scope.getByRole).toHaveBeenCalledWith("button", undefined);
  expect(page.getByRole).not.toHaveBeenCalled();
});
```

参数面与轨迹各一条（后者放在「uitest_save_case」里）：

```ts
it("PA 批 3：四个工具的 frames 参数——每层至少一条 hint、最多 3 层、不接受单条定位链直写", () => {
  const { byName } = makeHarness();
  const level = [{ by: "css", selector: "#outer" }];
  const minimal: Record<string, Record<string, unknown>> = {
    uitest_snapshot: {},
    uitest_act: { action: "click", locators: level },
    uitest_extract: { description: "x" },
    uitest_expect: { matcher: "visible", args: {} },
  };
  for (const [name, base] of Object.entries(minimal)) {
    const schema = byName(name).parameters as {
      safeParse(input: unknown): { success: boolean };
    };
    expect(schema.safeParse({ ...base, frames: [[]] }).success).toBe(false);
    expect(schema.safeParse({ ...base, frames: [level, level, level, level] }).success).toBe(false);
    expect(schema.safeParse({ ...base, frames: level }).success).toBe(false);
    expect(schema.safeParse({ ...base, frames: [level] }).success).toBe(true);
    expect(schema.safeParse({ ...base, frames: [] }).success).toBe(true);
  }
});

// 下面五条各钉一个实现点：路径未确定判定的两个析取条件（各一条）、同传检查先于查表、
// 条目与直供的空数组都不落键、步骤对象里 frames 紧跟 locators。前四条放「uitest_act」，最后一条放「uitest_save_case」。

it("iframe 行下的元素即使 ref 无前缀、路径未确定 → 同样拒绝，不落到主 frame", async () => {
  const page = makePage({
    bodyText: "x",
    ariaSnapshot: '- iframe [ref=e6]:\n  - button "内层" [ref=e3]',
  });
  const { byName } = await prepared(page);
  const out = await byName("uitest_act").execute(CTX, { action: "click", ref: "e3" });
  expect(isToolError(out)).toBe(true);
  expect(toolResultText(out)).toContain("所在 iframe 的路径未能确定");
  expect(page.getByRole).not.toHaveBeenCalled();
});

it("带 f 前缀却不在 iframe 行下、路径未确定（顶层元素前缀不一致）→ 拒绝", async () => {
  const page = makePage({
    bodyText: "x",
    ariaSnapshot: '- button "甲" [ref=f3e4]\n- button "乙" [ref=f5e6]',
  });
  const { byName } = await prepared(page);
  for (const ref of ["f3e4", "f5e6"]) {
    const out = await byName("uitest_act").execute(CTX, { action: "click", ref });
    expect(isToolError(out), ref).toBe(true);
    expect(toolResultText(out), ref).toContain("所在 iframe 的路径未能确定");
  }
  expect(page.getByRole).not.toHaveBeenCalled();
});

it("ref 未命中时与 frames 同传 → 仍报「不可同传」（检查先于查表）", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const { byName } = await prepared(page);
  const out = await byName("uitest_act").execute(CTX, {
    action: "click", ref: "e404", frames: [[{ by: "css", selector: "#outer" }]],
  });
  expect(toolResultText(out)).toContain("ref 与 frames 不可同传");
  expect(toolResultText(out)).not.toContain("未命中");
});

it("条目 frames: [] 与直供 frames: [] → 步骤都不落 frames 键", async () => {
  const page = makePage({ bodyText: "x", ariaSnapshot: '- button "第二页按钮" [ref=f3e4]' });
  const { byName, repo } = await prepared(page);
  await byName("uitest_act").execute(CTX, { action: "click", ref: "f3e4" });
  await byName("uitest_act").execute(CTX, {
    action: "click", locators: [{ by: "css", selector: "#go" }], frames: [],
  });
  await byName("uitest_save_case").execute(CTX, { name: "t" });
  const steps = JSON.parse(repo.createCase.mock.calls[0][0].stepsJson);
  expect(steps[1]).toEqual({
    kind: "act", action: "click",
    locators: [{ by: "role", role: "button", name: "第二页按钮" }],
  });
  expect(steps[2]).toEqual({
    kind: "act", action: "click", locators: [{ by: "css", selector: "#go" }],
  });
});

it("PA 批 3：步骤对象里 frames 键紧跟 locators", async () => {
  const page = makeFramePage('- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]');
  const harness = makeHarness({ page, ephemeralPage: makeFramePage(ARIA_SAMPLE) });
  await harness.byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  await harness.byName("uitest_snapshot").execute(CTX, {});
  await harness.byName("uitest_act").execute(CTX, { action: "fill", ref: "f5e2", value: "x" });
  await harness.byName("uitest_expect").execute(CTX, {
    matcher: "visible", args: {}, locators: [{ by: "role", role: "button" }],
    frames: [[{ by: "css", selector: "#outer" }]], timeoutMs: 500,
  });
  const out = await harness.byName("uitest_save_case").execute(CTX, { name: "t" });
  expect(isToolError(out)).toBe(false);
  const steps = JSON.parse(harness.repo.createCase.mock.calls[0][0].stepsJson);
  expect(Object.keys(steps[1])).toEqual(["kind", "action", "locators", "frames", "value"]);
  expect(Object.keys(steps[2])).toEqual(["kind", "matcher", "args", "locators", "frames", "timeoutMs"]);
});

it("PA 批 3：会话轨迹里的按 ref 步骤带 frames，保存时随 stepsJson 落库", async () => {
  const page = makeFramePage('- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]');
  const harness = makeHarness({ page, ephemeralPage: makeFramePage(ARIA_SAMPLE) });
  await harness.byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  await harness.byName("uitest_snapshot").execute(CTX, {});
  await harness.byName("uitest_act").execute(CTX, { action: "click", ref: "f5e2" });
  const out = await harness.byName("uitest_save_case").execute(CTX, {
    name: "框内点击", baseUrl: "https://example.com",
  });
  expect(isToolError(out)).toBe(false);
  const steps = JSON.parse(harness.repo.createCase.mock.calls[0][0].stepsJson);
  expect(steps[1]).toEqual({
    kind: "act", action: "click",
    locators: [{ by: "role", role: "button", name: "框内" }],
    frames: [[{ by: "css", selector: "#outer" }]],
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: FAIL——第一条仍被过渡守卫以旧文案拒绝；按 ref 的步骤不带 `frames`；三个工具不认 `frames` 入参；同传没有被拒。

- [ ] **Step 3: 实现**

`uitest-tools.ts`：
- 小助手：`scopedFrames(frames)`（非空数组才返回，否则 `undefined`）、`framePathUnresolved(ref)`（返回文案 `ref「${ref}」所在 iframe 的路径未能确定（iframe 可能已分离、仍在加载，或嵌套超过 3 层）——请重新 uitest_snapshot，或改用 locators + frames 直供`）。
- `uitest_act`：**删除批 1 的过渡守卫**（`el.inFrame === true` 即拒的那一段与注释）。`ref` 与 `frames` 同传 → `fail("ref 与 frames 不可同传（按 ref 操作时 frame 路径取自快照）")`。按 ref：查表 →「`el.frames === undefined` 且（`el.inFrame === true` 或 `frameKeyOfRef(el.ref) !== ""`）」→ `fail(framePathUnresolved(args.ref))` → 折算定位链 → `frames = scopedFrames(el.frames)`。直供：`frames = scopedFrames(args.frames)`。步骤对象 `{ kind, action, locators, ...(frames !== undefined ? { frames } : {}), …value, …timeoutMs }`。描述补一句「ref 在 iframe 内时自动带上其 frame 路径（保存用例时落为 frames）」。`frames` 参数的 describe 文案在 `framePathToolSchema` 旁提成具名常量，三个工具共用（不重复三份字面量）。
- **两条既有引导文案在 frame 内改口径**（Task 4 审阅的 ⚠️ 项，控制器裁定）：主页面元素的文案逐字不变；按 ref 的元素带非空 `frames` 时——（条目 `frames: []`——主 frame 整页导航后的主页面元素——不算，仍是主页面文案；折算失败与动作失败两处的判定各算一次，上面最后两条用例各钉一处）——
  - 折不出定位链：`ref「${ref}」无法折算定位链——请改用 locators + frames 直供（该元素在 iframe 内：frames 取快照末尾 [frame 图例] 给出的路径）`；
  - 动作失败的后缀：`——该元素可能没有可访问名称（无名元素折算出的 role 定位链会多匹配），或页面已变化；可改用 locators + frames 直供（frames 取快照末尾 [frame 图例] 给出的路径），或重新 uitest_snapshot`。
  理由：只说「locators 直供」会把模型引回主 frame、必败再重拍。
- `uitest_extract` / `uitest_expect`：参数面加 `frames`，步骤对象在 `locators` 之后落 `frames`。
- 文件头注释同步。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts tests/uitest/uitest-frame.test.ts`
Expected: PASS（`uitest-tools` 112 + 16 = 128 条；既有用例除改写的一条外不变）

Run: `npm run typecheck && npm run lint`
Expected: 退出码 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "feat(uitest): PA 批3 Task 4——act/extract/expect 带 frames 入参，按 ref 可进 iframe"
```

---

### Task 5: 定向快照解析的 2 秒轮询窗

**Files:**
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts:296-306`（只给 `firstMatchedLocator` 加 `export` 与一行注释）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（import 块、文件头注释、`SNAPSHOT_*` 常量区，以及 `describeCause` 之后的 `snapshotResolveFailure` / `resolveDirectedChain` / `resolveSnapshotTarget`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: core 的 `resolveScope`（批 2 已导出）与 `firstMatchedLocator`（本任务导出；签名 `(scope: PlaywrightScopeLike, chain: LocatorChain) => Promise<PlaywrightLocatorLike | undefined>`——`buildLocator` 是驱动的私有函数，**不可用**）。
- Produces: `resolveSnapshotTarget` 签名不变（Task 3 的三参）；行为——「未命中」（定位链未命中、frame 路径某层未命中）在 `SNAPSHOT_TARGET_WAIT_MS = 2000` 内以 `SNAPSHOT_TARGET_POLL_MS = 100` 重试，其余失败立即返回。定位链未命中的窗尽文案与现状逐字相同。

- [ ] **Step 1: 写失败的测试**

「uitest_snapshot」里把既有的「定向快照：零命中 → fail 受控文案」换成下面的「窗尽」一条，追加另三条，并把既有的「PA 批 3：frame 路径错误（某层指向非 iframe）→ 定向快照失败并带原因」改严（替换代码在本步末尾）。既有的「定向快照：解析后计数抛错 → 受控文案」**不动**——新实现每轮同样数两次（首个命中判定一次、唯一性复判一次），那条桩照旧成立，并且从此还钉住「解析抛错立即失败、不进轮询窗」（之后的 `count()` 落回桩的默认值 1，被当成未命中重试就会成功）。五条里新增的三条与替换的一条都显式写 `toFake`（不依赖 vitest 的默认伪造范围）：

```ts
it("定向解析轮询窗：目标 500ms 后才渲染 → 2 秒窗内命中即成功，不立即判未命中", async () => {
  const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
  const rowSnap = '- row [ref=e18]:\n  - cell "订单0" [ref=e19]';
  page.roleLocator.ariaSnapshot.mockResolvedValue(rowSnap);
  page.roleLocator.count
    .mockResolvedValueOnce(0).mockResolvedValueOnce(0).mockResolvedValueOnce(0)
    .mockResolvedValueOnce(0).mockResolvedValueOnce(0)
    .mockResolvedValueOnce(1).mockResolvedValueOnce(1);
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const pending = byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBe(rowSnap);
    expect(page.roleLocator.count).toHaveBeenCalledTimes(7);
  } finally {
    vi.useRealTimers();
  }
});

it("定向解析轮询窗：窗尽（2 秒）仍未命中 → fail 受控文案，期间持续重试", async () => {
  const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE, roleCount: 0 });
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const pending = byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
    });
    await vi.advanceTimersByTimeAsync(2500);
    const out = await pending;
    expect(toolResultText(out)).toContain(
      "定向快照失败：定位链未命中——请确认元素已渲染，或调整 locators",
    );
    expect(page.roleLocator.count.mock.calls.length).toBeGreaterThanOrEqual(10);
    expect(page.roleLocator.ariaSnapshot).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("定向解析轮询窗：frame 路径稍后才渲染 → 同样在窗内重试，命中后取该 frame 子树", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const frameSnap = '- button "框内" [ref=f5e2]';
  page.scope.locator.mockReturnValue(makeLocator({ count: 1, snapshot: frameSnap }));
  page.frameLocator.count
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(1);
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const pending = byName("uitest_snapshot").execute(CTX, {
      frames: [[{ by: "css", selector: "#outer" }]],
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBe(`${frameSnap}\n[frame 图例] f5=#outer`);
  } finally {
    vi.useRealTimers();
  }
});

it("定向解析轮询窗：frame 路径窗尽（2 秒）仍未命中 → fail「进入 frame 失败」并指向 frames 路径", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  page.frameLocator.count.mockResolvedValue(0);
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const pending = byName("uitest_snapshot").execute(CTX, {
      frames: [[{ by: "css", selector: "#outer" }]],
    });
    await vi.advanceTimersByTimeAsync(2500);
    const out = await pending;
    expect(toolResultText(out)).toContain(
      "定向快照失败：进入 frame 失败（定位链未命中）——请确认 iframe 已渲染，或检查 frames 路径",
    );
    expect(page.frameLocator.count.mock.calls.length).toBeGreaterThanOrEqual(10);
    expect(page.bodyLocator.ariaSnapshot).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
```

既有的「PA 批 3：frame 路径错误（某层指向非 iframe）→ 定向快照失败并带原因」整条换成下面这版——原文案断言对「永久性错误也进轮询窗」的实现照样绿（窗尽文案同样含那两个片段），所以改用伪造计时器、不推进计时直接 `await`，并断言只进了一次 frame（`enterFrame` 的首查 `body`）、不附定位链那套后缀（永久性错误原文透出——带后缀的写法对只断言两个片段的用例也绿）。另外在测试文件加一条文件级的计时器恢复（并进既有的顶层 `afterEach`）：窗尽类用例靠 `await pending` 结算，实现若回归成永不结算，用例超时后 `finally` 跑不到，伪造计时器会外溢到后面的用例（实现者实测：一条失败带出 47 条无关用例级联超时）：

```ts
it("PA 批 3：frame 路径错误（某层指向非 iframe）→ 定向快照失败并带原因，立即返回不进轮询窗", async () => {
  const page = makeFramePage(ARIA_SAMPLE);
  const broken = makeLocator({});
  broken.count.mockRejectedValue(
    new Error(
      'Selector "#outer" resolved to <div id="outer">…, <iframe> was expected',
    ),
  );
  page.scope.locator.mockReturnValue(broken);
  const { byName } = makeHarness({ page });
  await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const out = await byName("uitest_snapshot").execute(CTX, {
      frames: [[{ by: "css", selector: "#outer" }]],
    });
    expect(toolResultText(out)).toContain("定向快照失败：frame 路径第 1 层无法进入");
    expect(toolResultText(out)).not.toContain("进入 frame 失败");
    expect(toolResultText(out)).not.toContain("请确认元素已渲染，或调整 locators");
    expect(page.scope.locator).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: 4 failed——「目标 500ms 后才渲染」与「frame 路径稍后才渲染」两条立即返回「定位链未命中」；「窗尽」与「frame 路径窗尽」两条拿到的都是旧文案（前者全文断言会过、红在 `count()` 调用次数不足，后者缺「进入 frame 失败」）。改严后的「frame 路径错误」对旧实现是绿的——它是钉子用例，红靠变异验证（把 `isFrameError` 恒置 false：它在伪造计时器下不推进计时就挂到用例超时）。

- [ ] **Step 3: 实现**

- core `playwright-driver.ts`：`async function firstMatchedLocator` 前加 `export`，函数上方注释补一句「PA 批 3：导出供会话工具的定向解析区分『未命中』（返回 `undefined`）与『抛错』」。不改任何逻辑。
- `uitest-tools.ts`：
  - import：`@tianshu/core` 补 `firstMatchedLocator`，删 `resolveLocator`（改后本文件不再用它；`resolveScope` Task 3 已引入）。
  - 常量：`SNAPSHOT_TARGET_WAIT_MS = 2000`、`SNAPSHOT_TARGET_POLL_MS = 100`、`SNAPSHOT_TARGET_MISS`（即现状的零命中文案：`定向快照失败：定位链未命中——请确认元素已渲染，或调整 locators`）、`sleep(ms)`（`setTimeout` 的 Promise 包装，本文件自带一份——core 的未导出）。
  - `isFrameError(cause)`：`cause instanceof Error && cause.name === "UitestFrameError"`（驱动的永久性错误类未导出，但构造时设了 `name`）。
  - `frameEntryFailure(cause)`：`` `定向快照失败：进入 frame 失败（${describeCause(cause)}）——请确认 iframe 已渲染，或检查 frames 路径` ``。
  - 单轮 `attemptSnapshotTarget(page, chain, frames)`，结果三态——`{ kind: "hit"; target }` / `{ kind: "miss"; cause? }` / `{ kind: "fail"; message }`：
    1. `resolveScope(page, frames)` 抛错：`isFrameError` → `fail`，文案 `定向快照失败：${describeCause(cause)}`（永久性错误原文透出）；其余 → `miss` 并带上 `cause`（层未命中、进入时的瞬时错误都是轮询中间态）。
    2. 链空 → `hit`，target 是 `scope.locator("body")`。
    3. try：`firstMatchedLocator(scope, chain)` 返回 `undefined` → `miss`；再 `count()`，`> 1` → `fail`（既有的「定位命中 N 个元素」细化建议文案，逐字不变）；catch → `fail`（既有的 `定向快照失败：${describeCause(cause)}——请确认元素已渲染，或调整 locators`）。
  - `resolveSnapshotTarget(page, locators, frames)`：`chain` 空且 `frames` 空 → 直接 `snapshotTarget(false, page.locator("body"))`（零新增调用）；否则循环——`hit` / `fail` 立即返回，`miss` 且已过 deadline（`Date.now() + SNAPSHOT_TARGET_WAIT_MS`）→ `snapshotTargetFailure(cause === undefined ? SNAPSHOT_TARGET_MISS : frameEntryFailure(cause))`，未过 → `await sleep(SNAPSHOT_TARGET_POLL_MS)` 后重来。
  - 文件头注释同步：加「PA 批 3（Task 5）」一条；「PA 批 1（Task 3）」那条里「resolveLocator 解析、count() 判唯一——多命中/零命中/计数抛错 fail 受控文案」按现状改准（零命中进轮询窗；多命中与解析、计数抛错立即失败）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: PASS（`uitest-tools` 128 + 3 = 131 条——新增 3 条、替换 1 条、改严 1 条；「解析后计数抛错」那条原样通过）

Run: `npm run test:packages -- packages/tianshu-core/src/uitest/playwright-driver.test.ts`
Expected: PASS（既有条数不变——core 侧只加了 `export`）

Run: `npm --prefix packages/tianshu-core run build`（`tsc -p tsconfig.json`，兼作 core 的类型门，并刷新 dist）
Expected: 退出码 0

Run: `npm run typecheck && npm run lint`
Expected: 退出码 0

- [ ] **Step 5: 提交**

```bash
git add packages/tianshu-core/src/uitest/playwright-driver.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "feat(uitest): PA 批3 Task 5——定向快照解析加 2 秒轮询窗（core 导出 firstMatchedLocator）"
```

---

### Task 6: 摘要带 frame 前缀

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts:11-16`（import）、`:152-201`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx`（只把私有的 `LOCATOR_EXEMPT_MATCHERS` 挪到 `lib/display`——本文件改为 import，其余不动）
- Test: `apps/tianshu-desktop/tests/uitest/display.test.ts`（Step 4 另跑四个消费方测试文件）

**Interfaces:**
- Consumes: Task 1 的 `framePathLabel`（`@tianshu/core/uitest/aria`）、core 的 `framesOf`（`@tianshu/core/uitest/schema`）。
- Produces: `stepSummaryText` 对「确实按 frame 作用域执行」的步骤，在既有摘要前加 `frame: <framePathLabel> `——即 act（含 scroll）、extract、expect 的非免定位 matcher、`wait for:"selector"`；不加的是：expect 的 `url` / `title`、不带 `locators` 的 `expect screenshot`（全视口视觉断言），以及 wait 的其余各态（url / timeout / netMock / networkidle）——这些形态下 `frames` 被忽略；`frames` 缺省或空数组不加。带 `locators` 的 `expect screenshot` 是元素级截图，runner 把 `frames` 传给驱动、在 frame 内解析定位链，**照常加前缀**。

- [ ] **Step 1: 写失败的测试**

`display.test.ts` 追加：

```ts
describe("frame 前缀摘要（PA 批 3）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });
  const frames = [[css("#outer")], [css("#nested")]];

  it("act 带 frames → 定位摘要前加 frame: 前缀（两层用 > 连接）", () => {
    expect(
      stepSummaryText({ kind: "act", action: "click", locators: [css("#b")], frames }),
    ).toBe("frame: #outer > #nested click css:#b");
  });

  it("expect 定位类 / extract / wait(selector) 带 frames 同样加前缀", () => {
    expect(
      stepSummaryText({ kind: "expect", matcher: "text", locators: [css("#n")], args: { text: "1" }, frames }),
    ).toBe('frame: #outer > #nested text css:#n "1"');
    expect(
      stepSummaryText({
        kind: "extract",
        name: "段落",
        schemaHint: "string",
        locators: [css("#n")],
        frames,
      }),
    ).toBe("frame: #outer > #nested 段落 · string");
    expect(
      stepSummaryText({ kind: "wait", for: "selector", locators: [css("#x")], frames }),
    ).toBe("frame: #outer > #nested selector css:#x");
  });

  it("frames 被忽略的形态不加前缀；frames: [] 不加", () => {
    expect(
      stepSummaryText({ kind: "expect", matcher: "url", args: { contains: "a" }, frames }),
    ).toBe("url contains=a");
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "title",
        args: { text: "t" },
        frames,
      }),
    ).toBe("title");
    expect(
      stepSummaryText({ kind: "expect", matcher: "screenshot", args: {}, frames }),
    ).toBe("screenshot");
    expect(
      stepSummaryText({ kind: "wait", for: "timeout", ms: 100, frames }),
    ).toBe("timeout 100ms");
    expect(
      stepSummaryText({ kind: "act", action: "click", locators: [css("#b")], frames: [] }),
    ).toBe("click css:#b");
    expect(
      stepSummaryText({ kind: "wait", for: "networkidle", frames }),
    ).toBe("selector");
    expect(
      stepSummaryText({ kind: "wait", for: "netMock", frames }),
    ).toBe("selector");
  });

  it("expect screenshot 带 locators（元素级截图）按 frame 作用域执行 → 加前缀", () => {
    expect(
      stepSummaryText({
        kind: "expect",
        matcher: "screenshot",
        args: {},
        locators: [css("#card")],
        frames,
      }),
    ).toBe("frame: #outer > #nested screenshot css:#card");
  });
});
```

`display.test.ts` 的文件头注释补一项「frame 前缀摘要（PA 批 3）」。

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/display.test.ts`
Expected: 3 failed | 6 passed——红的是「act 带 frames」「expect 定位类 / extract / wait(selector)」「screenshot 带 locators」三条（带 frames 的摘要没有前缀）；「不加前缀的形态」那条对旧实现是绿的，它是钉子用例，红靠变异验证。

- [ ] **Step 3: 实现**

`display.ts` 加 `framePrefix(step)`：`framesOf(step)` 取路径，空、或步骤属于「frames 被忽略的形态」时返回 `""`，否则 `` `frame: ${framePathLabel(frames)} ` ``；`actSummary` 与 `stepSummaryText` 的 expect / extract / wait(selector) 分支前置它。「frames 被忽略的形态」——expect 分支：matcher 是 `url` / `title`，或（matcher 是 `screenshot` 且没有 `locators`）；wait 分支：`for !== "selector"`。expect 部分用无定位 matcher 清单判定——把 `step-forms.tsx` 里私有的 `LOCATOR_EXEMPT_MATCHERS`（url / title / screenshot）挪到 `display.ts` 并导出，`step-forms.tsx` 改为 import（单份；`step-forms.tsx` 本来就 import `lib/display`，依赖方向不变）——注意该清单表达的是「表单不编辑 locators」，`screenshot` 只在无 `locators` 时才同时是「执行面忽略 frames」，判定里要把这一层写出来并在注释里说明。文件头注释补一句。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/display.test.ts tests/uitest/step-forms.test.tsx tests/uitest/steps-editor.test.tsx tests/uitest/step-timeline.test.tsx tests/uitest/run-detail.test.tsx`
Expected: PASS（五个文件 134 + 4 = 138 条；`display` 既有 5 条 + 新 4 条，四个消费方测试文件不变红）

Run: `npm run typecheck && npm run lint`
Expected: 退出码 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/tests/uitest/display.test.ts
git commit -m "feat(uitest): PA 批3 Task 6——步骤摘要带 frame 前缀"
```

---

### Task 7: 编辑器「所在框架」区块与完整度校验

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/frame-path-editor.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx:1-27`（文件头注释）、`:28-46`（import）、`:124-225`（`stepIncompleteReason`）、`:499-711`（`ActForm` / `ExtractForm` / `ExpectForm`）、`:734-869`（`WaitForm`）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json`、`apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json`（`editor` 对象内，`fallbackTip` 之后）
- Test: `apps/tianshu-desktop/tests/uitest/step-forms.test.tsx`（文件里已有直接测 `LocatorChainEditor` 的先例与受控装配 `renderControlled`，照用）

**Interfaces:**
- Consumes: core 的 `FRAME_PATH_MAX_DEPTH`、`type FramePath`；`locator-chain-editor.tsx` 的 `LocatorChainEditor`（零改动）；`step-forms.tsx` 既有的 `withOptionalKey`。
- Produces:
  - `export interface FramePathEditorProps { frames: FramePath; onChange: (next: FramePath | undefined) => void }`
  - `export function FramePathEditor({ frames, onChange }: FramePathEditorProps)`——`frames` 空数组 = 主页面；`onChange(undefined)` = 删掉最后一层（调用方据此删 `frames` 键）
  - `stepIncompleteReason` 新增两个原因键：`reasonFrameLevel`（某层没有任何 hint）、`reasonFrameValue`（某层里有 hint 的值字段为空）

**文案（i18n，zh-CN / en-US）**

| key | zh-CN | en-US |
|---|---|---|
| `uitest:editor.frameSection` | 所在框架 | Frame |
| `uitest:editor.frameTip` | 自外向内，每层指向一个 iframe 元素；不填为主页面 | Outermost first; each level targets one iframe element. Leave empty for the main page |
| `uitest:editor.addFrameLevel` | 添加框架层 | Add frame level |
| `uitest:editor.removeFrameLevel` | 移除框架层 | Remove frame level |
| `uitest:editor.frameLevel` | 第 {{index}} 层 | Level {{index}} |
| `uitest:editor.reasonFrameLevel` | 框架路径有空层（每层至少一条定位） | Frame path has an empty level (each level needs at least one locator) |
| `uitest:editor.reasonFrameValue` | 框架路径里的定位缺少取值 | A locator in the frame path has no value |

- [ ] **Step 1: 写失败的测试**

`step-forms.test.tsx：import 补 `FramePathEditor`、`type FramePath`，末尾追加：

```ts
describe("FramePathEditor（所在框架区块）", () => {
  function renderFrameEditor(initial: FramePath) {
    return renderControlled<FramePath | undefined>(initial, (value, onChange) => (
      <FramePathEditor frames={value ?? []} onChange={onChange} />
    ));
  }

  it("无层：只有「添加框架层」按钮，没有层级块", () => {
    renderFrameEditor([]);
    expect(screen.queryByTestId("frame-level")).toBeNull();
    expect(screen.getByText("所在框架")).toBeTruthy();
    expect(screen.getByTestId("frame-level-add").textContent).toBe("添加框架层");
    expect(
      screen.getByText("自外向内，每层指向一个 iframe 元素；不填为主页面"),
    ).toBeTruthy();
  });

  it("添加框架层追加一层空的 css hint；删到最后一层 → onChange(undefined)", () => {
    const { produced, last } = renderFrameEditor([[{ by: "css", selector: "#outer" }]]);
    fireEvent.click(screen.getByTestId("frame-level-add"));
    expect(last()).toEqual([
      [{ by: "css", selector: "#outer" }],
      [{ by: "css", selector: "" }],
    ]);
    fireEvent.click(screen.getAllByTestId("frame-level-remove")[0]);
    expect(last()).toEqual([[{ by: "css", selector: "" }]]);
    fireEvent.click(screen.getAllByTestId("frame-level-remove")[0]);
    expect(last()).toBeUndefined();
    expect(produced).toHaveLength(3);
  });

  it("已满 FRAME_PATH_MAX_DEPTH 层 → 不再出现添加按钮", () => {
    renderFrameEditor([
      [{ by: "css", selector: "#a" }],
      [{ by: "css", selector: "#b" }],
      [{ by: "css", selector: "#c" }],
    ]);
    expect(screen.getAllByTestId("frame-level")).toHaveLength(3);
    expect(screen.queryByTestId("frame-level-add")).toBeNull();
    expect(screen.getByText("第 1 层")).toBeTruthy();
    expect(screen.getByText("第 3 层")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "移除框架层" }),
    ).toHaveLength(3);
  });

  it("层内定位链经 LocatorChainEditor 回写该层，其余层不动", () => {
    const { last } = renderFrameEditor([
      [{ by: "css", selector: "#a" }],
      [{ by: "css", selector: "#b" }],
    ]);
    const row = screen.getAllByTestId("locator-hint-row")[1];
    fireEvent.change(row.querySelector("input") as HTMLInputElement, {
      target: { value: "#c" },
    });
    expect(last()).toEqual([
      [{ by: "css", selector: "#a" }],
      [{ by: "css", selector: "#c" }],
    ]);
  });
});

describe("StepForm 所在框架区块（PA 批 3）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });

  it("act：点「添加框架层」产出 frames；删到最后一层删 frames 键", () => {
    const { last } = renderStepForm({ kind: "act", action: "click", locators: [css("#b")] });
    fireEvent.click(screen.getByTestId("frame-level-add"));
    expect(last()).toEqual({
      kind: "act", action: "click", locators: [css("#b")], frames: [[css("")]],
    });
    fireEvent.click(screen.getByTestId("frame-level-remove"));
    expect(last()).toEqual({ kind: "act", action: "click", locators: [css("#b")] });
    // 删的是键，不是留下 frames: undefined（toEqual 分不出两者）
    expect(last()).not.toHaveProperty("frames");
  });

  it("act scroll 不出区块；从 click 切到 scroll 清掉 frames", async () => {
    const { last } = renderStepForm({
      kind: "act", action: "click", locators: [css("#b")], frames: [[css("#outer")]],
    });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
    await selectOption(screen.getByLabelText("动作"), "scroll");
    expect(last()).toEqual({ kind: "act", action: "scroll", locators: [css("#b")] });
    expect(screen.queryByTestId("frame-path-editor")).toBeNull();
    // 删的是键，不是留下 frames: undefined
    expect(last()).not.toHaveProperty("frames");
  });

  it("act 非 scroll 动作之间切换保留 frames", async () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "click",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("动作"), "fill");
    expect(last()).toEqual({
      kind: "act",
      action: "fill",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
  });

  it("切到不出区块的形态清掉 frames；定位类形态之间切换保留", async () => {
    const visible = renderStepForm({
      kind: "expect", matcher: "visible", locators: [css("#n")], args: {},
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "text");
    expect(visible.last()).toEqual({
      kind: "expect", matcher: "text", locators: [css("#n")], args: {},
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("断言类型"), "url");
    expect(visible.last()).toEqual({
      kind: "expect", matcher: "url", locators: [css("#n")], args: {},
    });
    expect(visible.last()).not.toHaveProperty("frames");
    cleanup();
    const wait = renderStepForm({
      kind: "wait", for: "selector", locators: [css("#x")], frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("等待类型"), "timeout");
    expect(wait.last()).toEqual({ kind: "wait", for: "timeout" });
    expect(wait.last()).not.toHaveProperty("frames");
  });

  it("wait 非 selector 态带着 locators 与 frames（外部数据）切到 selector：两者都回填", async () => {
    const { last } = renderStepForm({
      kind: "wait",
      for: "timeout",
      ms: 100,
      locators: [css("#x")],
      frames: [[css("#outer")]],
    });
    await selectOption(screen.getByLabelText("等待类型"), "selector");
    expect(last()).toEqual({
      kind: "wait",
      for: "selector",
      locators: [css("#x")],
      frames: [[css("#outer")]],
    });
    expect(last()).not.toHaveProperty("ms");
  });

  it("expect 免定位 matcher 与 wait 非 selector 态不出区块、frames 保留；extract 出区块", () => {
    const url = renderStepForm({
      kind: "expect", matcher: "url", args: { contains: "a" }, frames: [[css("#outer")]],
    });
    expect(screen.queryByTestId("frame-path-editor")).toBeNull();
    fireEvent.change(screen.getByLabelText("URL 包含"), { target: { value: "ab" } });
    expect(url.last()).toEqual({
      kind: "expect", matcher: "url", args: { contains: "ab" }, frames: [[css("#outer")]],
    });
    cleanup();
    renderStepForm({ kind: "wait", for: "timeout", ms: 100, frames: [[css("#outer")]] });
    expect(screen.queryByTestId("frame-path-editor")).toBeNull();
    cleanup();
    renderStepForm({ kind: "extract", name: "n", schemaHint: "s" });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
  });

  it("expect 定位类与 wait selector：区块在场，回写落 frames 键、删到最后一层删键", () => {
    const visible = renderStepForm({
      kind: "expect", matcher: "visible", locators: [css("#n")], args: {},
    });
    fireEvent.click(screen.getByTestId("frame-level-add"));
    expect(visible.last()).toEqual({
      kind: "expect", matcher: "visible", locators: [css("#n")], args: {}, frames: [[css("")]],
    });
    cleanup();
    const wait = renderStepForm({ kind: "wait", for: "selector", locators: [css("#x")] });
    fireEvent.click(screen.getByTestId("frame-level-add"));
    expect(wait.last()).toEqual({
      kind: "wait", for: "selector", locators: [css("#x")], frames: [[css("")]],
    });
    fireEvent.click(screen.getByTestId("frame-level-remove"));
    expect(wait.last()).toEqual({ kind: "wait", for: "selector", locators: [css("#x")] });
  });

  it("完整度：层内 hint 值空 → reasonFrameValue；空层 → reasonFrameLevel；区块不显示的形态不查", () => {
    const base = { kind: "act" as const, action: "click" as const, locators: [css("#b")] };
    expect(stepIncompleteReason({ ...base, frames: [[css("")]] })).toBe("reasonFrameValue");
    expect(stepIncompleteReason({ ...base, frames: [[css("#outer")], []] })).toBe("reasonFrameLevel");
    expect(stepIncompleteReason({ ...base, frames: [] })).toBeNull();
    expect(stepIncompleteReason(base)).toBeNull();
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "visible", locators: [css("#n")], args: {}, frames: [[]] }),
    ).toBe("reasonFrameLevel");
    expect(stepIncompleteReason({ ...base, action: "scroll", frames: [[css("")]] })).toBeNull();
    expect(
      stepIncompleteReason({ kind: "extract", name: "n", schemaHint: "s", frames: [[]] }),
    ).toBe("reasonFrameLevel");
    expect(
      stepIncompleteReason({
        kind: "wait", for: "selector", locators: [css("#x")], frames: [[css("")]],
      }),
    ).toBe("reasonFrameValue");
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "url", args: { contains: "a" }, frames: [[]] }),
    ).toBeNull();
    expect(
      stepIncompleteReason({ ...base, frames: [[css("")], []] }),
    ).toBe("reasonFrameValue");
    expect(
      stepIncompleteReason({ kind: "act", action: "click", locators: [], frames: [[]] }),
    ).toBe("reasonLocators");
    expect(
      stepIncompleteReason({ kind: "extract", name: "", schemaHint: "s", frames: [[]] }),
    ).toBe("reasonName");
    expect(
      stepIncompleteReason({ kind: "expect", matcher: "text", args: {}, frames: [[]] }),
    ).toBe("reasonArg");
    expect(
      stepIncompleteReason({ kind: "wait", for: "selector", locators: [], frames: [[]] }),
    ).toBe("reasonLocators");
    expect(
      stepIncompleteReason({ kind: "wait", for: "timeout", ms: 100, frames: [[]] }),
    ).toBeNull();
    expect(
      stepIncompleteReason({ kind: "wait", for: "networkidle", frames: [[]] }),
    ).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/step-forms.test.tsx`
Expected: FAIL——`frame-path-editor` 模块不存在；表单里没有框架区块；完整度对空层返回 `null`。

- [ ] **Step 3: 实现**

- `frame-path-editor.tsx`：`FrameLevelRow`（层号文案 `t("uitest:editor.frameLevel", { index })`——`index` 取 1 基（第 1 层是最外层）、移除按钮（图标按钮，带 aria-label，取 uitest:editor.removeFrameLevel，照 HintRow 的删行按钮）、该层的 `LocatorChainEditor`，不传 `onPick`——frame 内拾取要录制器的 frame 上下文，属批 5）+ `FramePathEditor`（标题 `frameSection`、说明 `frameTip`、各层、未满 `FRAME_PATH_MAX_DEPTH` 时的添加按钮）。外框 `rounded-lg border border-border/50 p-3 space-y-2`；按钮沿用 `locator-chain-editor.tsx` 的按钮样式类；`data-testid` 用测试里的名字。
- i18n 两个文件加表里的七个键。
- `step-forms.tsx`：`frameIncompleteReason(frames)`（`undefined` 或无问题 → `null`）；`stepIncompleteReason` 在 act（非 scroll）、extract、expect（非免定位）、wait（selector）四个分支的既有检查通过后调用它；`switchActAction(step, action)`（切到 scroll 清 `frames`，其余保留）；`switchExpectMatcher(step, matcher)`（切到 `LOCATOR_EXEMPT_MATCHERS` 里的 matcher 清 `frames`，其余保留——与 `switchActAction` 同构，ExpectForm 的 matcher 下拉改调它）；`switchWaitTarget` 的清键表加 `frames`（`selector` 态回填 `step.frames`，其余态不回填——与 `locators` 同列，头注释同步）；act 分支与 `frameIncompleteReason` 共用谓词 `hasEmptyHintValue(chain)`；挂载 JSX 收成 `step-forms.tsx` 里的小组件 `FramePathField({ step, onChange })`（内部就是 `<FramePathEditor frames={step.frames ?? []} onChange={(frames) => onChange(withOptionalKey(step, "frames", frames))} />`——照 `TimeoutField` 的先例，不在四处内联同一段），四个表单在各自的 `LocatorChainEditor` 之后挂 `<FramePathField step={step} onChange={onChange} />`（ExpectForm 放在 `usesLocators` 里，WaitForm 放在 `for === "selector"` 里，ActForm 加 `step.action !== "scroll"` 条件）。文件头注释补 PA 批 3 一条。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/step-forms.test.tsx tests/uitest/steps-editor.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/team-library-panel.test.tsx`
Expected: PASS（四个文件 166 + 12 = 178 条；`step-forms` 新增 12 条，另三个文件不变红）

Run: `npm run typecheck && npm run lint`
Expected: 退出码 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/frame-path-editor.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/step-forms.test.tsx
git commit -m "feat(uitest): PA 批3 Task 7——编辑器「所在框架」区块与完整度校验"
```

---

### Task 8: 拾取回填带 `frames`（消费侧）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts:63`（import）、`:80-85`（`PickResult`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx:117-141`（`assertStepOf`）、`:407-443`（`applyPickedLocator`）、`:494-505`（`onPickResult`）
- Test: `apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx`

**Interfaces:**
- Consumes: Task 6 的摘要前缀、Task 7 的区块（断言经它们读回）；`type FramePath` 取自 `@tianshu/core/uitest/schema`。
- Produces: `PickResult` 增可选 `frames?: FramePath`；回填契约——载荷的 `result.frames` 缺席 → 不动步骤的 `frames`；为 `[]` → 删键；非空 → 写入（locator 回填与断言三分支组装都适用）；目标步骤是 act 的 `scroll` 时载荷的 `frames` 不落（不写也不删）。生产侧由批 5 填。

- [ ] **Step 1: 写失败的测试**

`case-detail-view.test.tsx`「CaseDetailView 录制接线（第二批 Task 5）」里追加五条（装配照该 describe 里既有的「拾取回填」与「pickResult 断言三分支」两条用例；`ACT_TWO_LOCATORS`、`PICK_CHAIN`、`GOTO_A`、`enterEdit`、`startRecording` 都是该 describe 里现成的）：

```ts
it("pickResult 带 frames：locator 回填一并写入步骤——「所在框架」区块出现并带该路径", async () => {
  await enterEdit({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
  fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
  fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
  await waitFor(() =>
    expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
  );
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "locator",
        chain: PICK_CHAIN,
        frames: [[{ by: "css", selector: "#outer" }]],
      },
    }),
  );
  await waitFor(() =>
    expect(
      (screen.getByTestId("frame-path-editor").querySelector(
        "input",
      ) as HTMLInputElement).value,
    ).toBe("#outer"),
  );
});

it("pickResult 断言分支带 frames → 组装的 expect 步带 frames（卡片摘要带 frame: 前缀）", async () => {
  const frames = [[{ by: "css", selector: "#outer" }]];
  await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "assertVisible",
        chain: PICK_CHAIN,
        frames,
      },
    }),
  );
  await waitFor(() =>
    expect(screen.getAllByTestId("step-card")).toHaveLength(2),
  );
  expect(screen.getAllByTestId("step-card")[1].textContent).toContain(
    "frame: #outer visible css:.picked",
  );
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "assertText",
        chain: PICK_CHAIN,
        text: "你好",
        frames,
      },
    }),
  );
  await waitFor(() =>
    expect(screen.getAllByTestId("step-card")).toHaveLength(3),
  );
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "assertValue",
        chain: PICK_CHAIN,
        value: "v1",
        frames,
      },
    }),
  );
  await waitFor(() =>
    expect(screen.getAllByTestId("step-card")).toHaveLength(4),
  );
  expect(screen.getAllByTestId("step-card")[2].textContent).toContain(
    'frame: #outer text css:.picked "你好"',
  );
  expect(screen.getAllByTestId("step-card")[3].textContent).toContain(
    "frame: #outer value css:.picked value=v1",
  );
});
it("pickResult 不带 frames → 不动步骤既有 frames；带 frames: [] → 删掉 frames 键（框架层清空）", async () => {
  const inFrame = {
    ...ACT_TWO_LOCATORS,
    frames: [[{ by: "css", selector: "#outer" }]],
  };
  await enterEdit({ stepsJson: JSON.stringify([inFrame]) });
  fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
  fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
  await waitFor(() =>
    expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
  );
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "locator",
        chain: [{ by: "css", selector: ".replaced" }],
      },
    }),
  );
  await waitFor(() =>
    expect(
      (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement)
        .value,
    ).toBe(".replaced"),
  );
  // frames 没被动：框架层还在，值不变（区块对 act 步骤常显，不能拿它在不在场当证据）
  expect(screen.getAllByTestId("frame-level")).toHaveLength(1);
  expect(
    (screen.getByTestId("frame-path-editor").querySelector("input") as HTMLInputElement)
      .value,
  ).toBe("#outer");
  fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "locator",
        chain: [{ by: "css", selector: ".again" }],
        frames: [],
      },
    }),
  );
  await waitFor(() =>
    expect(
      (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement)
        .value,
    ).toBe(".again"),
  );
  // frames: [] → 删键：框架层清空（区块仍在，只剩「添加框架层」）
  expect(screen.queryByTestId("frame-level")).toBeNull();
});

it("pickResult 带 frames: [] → 回填删掉的是 frames 键本身、断言组装步不落键（JSON 模式读回步骤数据）", async () => {
  const inFrame = {
    ...ACT_TWO_LOCATORS,
    frames: [[{ by: "css", selector: "#outer" }]],
  };
  await enterEdit({ stepsJson: JSON.stringify([inFrame]) });
  fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
  fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
  await waitFor(() =>
    expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
  );
  act(() =>
    emit("uitest:pickResult", {
      result: { kind: "locator", chain: PICK_CHAIN, frames: [] },
    }),
  );
  await waitFor(() =>
    expect(
      (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
    ).toBe(".picked"),
  );
  const trigger = screen.getByRole("button", { name: "添加断言" });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("menuitem", { name: "断言文本" }));
  await waitFor(() =>
    expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("assertText"),
  );
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "assertText",
        chain: PICK_CHAIN,
        text: "你好",
        frames: [],
      },
    }),
  );
  await waitFor(() =>
    expect(screen.getAllByTestId("step-card")).toHaveLength(2),
  );
  // 留 frames: [] 同样不出框架层——上一条只读得出「层清空」。这里读回
  // 步骤数据：act 步的 frames 键被删掉（不是留空数组），组装的 expect
  // 步不落 frames 键——stepsJson 与 JSON 视图都不出现 frames（先锚定
  // 视图里确实是回填后的步骤数据，否定断言才可信）
  fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
  const jsonText =
    screen.getByTestId("json-highlight-view").textContent ?? "";
  expect(jsonText).toContain('"selector": ".picked"');
  expect(jsonText).not.toContain("frames");
});

it("scroll 步上拾取带 frames 的结果 → 不写也不删（表单不出框架区块的形态；经 JSON 模式读回）", async () => {
  const scroll: UitestStep = {
    kind: "act",
    action: "scroll",
    locators: [{ by: "css", selector: "#target" }],
    // 进表单前就带着的 frames（JSON 模式 / AI 生成的步骤）：区块不出，
    // 数据不动
    frames: [[{ by: "css", selector: "#outer" }]],
  };
  await enterEdit({ stepsJson: JSON.stringify([scroll]) });
  fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
  fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
  await waitFor(() =>
    expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
  );
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "locator",
        chain: PICK_CHAIN,
        frames: [[{ by: "css", selector: "#inner" }]],
      },
    }),
  );
  await waitFor(() =>
    expect(
      (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
    ).toBe(".picked"),
  );
  fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
  act(() =>
    emit("uitest:pickResult", {
      result: {
        kind: "locator",
        chain: [{ by: "css", selector: ".again" }],
        frames: [],
      },
    }),
  );
  await waitFor(() =>
    expect(
      (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
    ).toBe(".again"),
  );
  // scroll 不出框架区块：DOM 上读不出 frames 有无——经 JSON 视图读回步骤
  // 数据：两次拾取（非空、[]）都没动既有的 frames（先锚定是回填后的数据）
  fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
  const jsonText =
    screen.getByTestId("json-highlight-view").textContent ?? "";
  expect(jsonText).toContain('"selector": ".again"');
  expect(jsonText).toContain('"selector": "#outer"');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/case-detail-view.test.tsx`
首轮（前三条）Expected: 3 failed——第一条红在框架层输入框的值不是 `#outer`（回填没写 `frames`）；第二条的卡片摘要没有 `frame: ` 前缀；第三条红在后半——带 `frames: []` 后框架层没有清空（键没删）。第四条在首轮随实现一并落地（它的 RED 与变异见 `task-8-report.md`）。**scroll 守卫轮只加第五条**——Expected: 1 failed——JSON 文本里没有 `#outer`（回填目前无条件写入：第一次拾取把它覆盖成 `#inner`，第二次 `[]` 删键）。

- [ ] **Step 3: 实现**

- `recorder-host.ts`：`PickResult` 加 `frames?: FramePath`（注释：录制器 frame 上下文属 PA 批 5，本字段届时由生产侧填；此处只定契约）。
- `CaseDetailView.tsx`：加 `withPickedFrames<T extends { frames?: FramePath }>(step: T, frames: FramePath | undefined): T`——`undefined` → 原样返回（不动既有 `frames`）；`[]` → 删掉 `frames` 键；非空 → 写入。`assertStepOf` 三个返回对象经它包一层（组装的是新步骤，`[]` 与缺席都不落键）；`applyPickedLocator(chain, frames?)` 在替换 `locators` 之后经它包一层；`onPickResult` 把 `payload.result.frames` 传进去。**scroll 守卫**：目标步骤是 act 的 `scroll` 时（表单对 scroll 有拾取入口但不出「所在框架」区块）载荷的 `frames` 按 `undefined` 处理——不写也不删，步骤既有的 `frames` 不动（与裁定 13「停留在这类形态时步骤既有的 `frames` 不动」同口径）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/case-detail-view.test.tsx`
Expected: PASS（既有 45 + 5 = 50）

Run: `npm run typecheck && npm run lint`
Expected: 退出码 0

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx
git commit -m "feat(uitest): PA 批3 Task 8——拾取回填消费侧带 frames"
```

---

### Task 9: E2E——路径 C 翻转、路径 O「按 ref」、夹具换跨站、server ⑥-b

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts:6-25`（文件头注释）、`:829-846`（`IFRAME_PAGE_HTML`）、`RepoStubCalls` / `makeRepoStub`、`:4428-4472`（`startFrameServers` 及夹具常量）、路径 C 的 iframe 守护段（约 `:5459-5515`）
- Modify: `apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts:1781-1910`（⑥-b）
- Test: 就是这两个脚本自己

**Interfaces:**
- Consumes: Task 3 / Task 4 的工具行为。
- Produces: 桌面 E2E 39 → 40 条 PASS（新增「路径O 按 ref 操作」；「路径C iframe 守护」改名为「路径C iframe 按 ref」）；server E2E 仍 50/50。

- [ ] **Step 1: 夹具换跨站并加页**

`e2e-uitest-smoke.ts`：
- `startFrameServers`：`/outer` 页不变；顶层 `/top` 与 `/two` 里指向中间层的 iframe `src` 由 `http://127.0.0.1:${portB}` 改为 `http://localhost:${portB}`（中间层与顶层跨站；`/outer` 里的 `#nested` 仍指 `http://127.0.0.1:${portA}/inner`）。函数头注释与路径 O 各 pass 文案里的「两个 127.0.0.1 端口，同站」改为「中间层走 localhost——跨站」。
- server A 新增路由：
  - `/plain` → `FRAME_PLAIN_HTML`：`<button id="p" onclick="document.getElementById('c').textContent=String(Number(document.getElementById('c').textContent)+1)">普通框按钮</button><span id="c">0</span>`
  - `/ref` → `FRAME_DECOY_BODY` + `<iframe id="outer" src="http://localhost:${portB}/outer"></iframe>` + `<iframe title="标题框" src="/plain"></iframe>` + `<div><iframe src="/plain"></iframe></div>`
  - `/deep1` … `/deep3` → `<iframe id="lN" src="/deepN+1">`（N = 1…3）、`/deep4` → `<iframe id="l4" src="/deepest">`；`/deepest` → `<button id="deepest">最深按钮</button>`
- `RepoStubCalls` 加 `createCase: Array<Record<string, unknown>>`（三处构造——约 `:2592`、`:2873`、`:5254`——同步加 `createCase: []`）；`makeRepoStub` 的 `createCase` 改为 `(input: Parameters<typeof UitestRepo.createCase>[0]) => { calls.createCase.push({ ...input }); return { id: 3 }; }`（照同文件其余方法的 `Parameters<>` 写法）。

- [ ] **Step 2: 路径 C 翻转**

- `IFRAME_PAGE_HTML` 的 iframe 由 `srcdoc` 改为同源子页：`<iframe style="width:200px;height:80px;border:0" src="/frame-child"></iframe>`；新增 `FRAME_CHILD_HTML`：`<button id="fin" onclick="parent.document.getElementById('count').textContent='计数：框内已点'">框内按钮</button>`。守护页的 `startPageServer` 入参由 `() => IFRAME_PAGE_HTML` 改为按请求路径分发（`/frame-child` 给子页，其余给守护页）。
- iframe 守护段改写为：
  - 快照里 `- iframe [ref=eN]:` 下挂着 `- button "框内按钮" [ref=fKeM]`；快照最后一行是 `[frame 图例] fK=body > main > iframe`；
  - `uitest_act` 按 ref 点「框内按钮」成功；`uitest_extract`（`locators: [#count]`）读到「计数：框内已点」；
  - `uitest_extract` 带 `frames: [[css("body > main > iframe")]]`、`locators: [#fin]` 读到「框内按钮」；
  - 主页面按钮按 ref 照常可点（既有断言），计数回到「计数：1」；
  - pass 标签「路径C iframe 按 ref」。
- 既有的「导航后再取快照，按 ref 操作仍成功」一段加一条断言：导航后的整页快照最后一行匹配 `/^\[frame 图例\] f\d+=主页面$/`。

- [ ] **Step 3: 路径 O「按 ref」**

在路径 C 的作用域里（那里有真 `UitestHost`、`tools`、`ctx`、`runTool`、`actTool`、`calls`、`host`），iframe 守护段之后调用新函数 `runPathORef({ ctx, runTool, actTool, host, calls })`（定义放在路径 O 五个场景函数旁边）。流程与断言：

1. `uitest_open` 到 `${originA}/ref`，`uitest_snapshot` 整页。
2. 图例：取最后一行 `[frame 图例] …`，各条去掉 `f数字=` 前缀后排序，应等于 `["#outer", "#outer > #nested", "body > div > iframe", "iframe[title=\"标题框\"]"]`。
3. 按 ref 点「内层按钮」（正则 `- button "内层按钮" \[ref=([^\]]+)\]`）；`uitest_expect`（`matcher: "text"`、`args: { text: "1" }`、`locators: [css("#n")]`、`frames` 为两层路径）返回「断言通过」。
4. `uitest_extract` 三次：框内 `#n`（带两层 `frames`）=「1」；顶层诱饵 `#n`（不带 `frames`）=「诱饵计数」；中间层诱饵 `#n`（带 `frames: [frameLevel("#outer")]`）=「诱饵计数」。
5. `uitest_snapshot` 带 `frames`（两层路径）：文本含「内层按钮」、不含「诱饵按钮」、最后一行匹配 `/^\[frame 图例\] f\d+=#outer > #nested$/`。
6. 父文档结构变化下的路径健壮性与唯一性守卫（用无属性 iframe 那条路径 `body > div > iframe`）。`page` 是 `host.forSession(9)?.page` 转成的 `Page`，改动一律经 `page.evaluate` 在顶层文档上做：
   - `document.body.insertAdjacentHTML("afterbegin", "<p>插入的段落</p>")`——不重拍，按**旧** ref 点快照里文档序第二个「普通框按钮」（第一个在仅 title 的 iframe 里，第二个在无属性 iframe 里；正则 `- button "普通框按钮"[^\n]*\[ref=([^\]]+)\]` 取第 2 个匹配——与文件内 `incRef` 同款的容忍写法：被点过的按钮行带 `[active]`，名后不紧跟 `[ref=`（执行勘正：原写法会把「第 2 个匹配」错位到新插入的框））；`uitest_extract`（`locators: [css("#c")]`、`frames: [[css("body > div > iframe")]]`）读到「1」。
   - `document.querySelector("div").insertAdjacentHTML("beforeend", '<iframe src="/plain"></iframe>')`——路径不再唯一；不重拍，按同一个旧 ref 调 `actTool.execute(ctx, { action: "click", ref })` 得到结构化错误，`message` 含「命中 2 个元素」（没有落到任何一个 frame）。
   - 重新 `uitest_snapshot`：图例各条去前缀后排序应等于 `["#outer", "#outer > #nested", "body > div > iframe:nth-of-type(1)", "body > div > iframe:nth-of-type(2)", "iframe[title=\"标题框\"]"]`；按新快照里文档序第二个「普通框按钮」的 ref 点击成功，`uitest_extract`（`frames: [[css("body > div > iframe:nth-of-type(1)")]]`、`locators: [css("#c")]`）读到「2」。
7. 按 ref 点第一个「普通框按钮」；`uitest_extract`（`frames: [[css('iframe[title="标题框"]')]]`、`locators: [css("#c")]`）读到「1」。
8. `uitest_save_case({ name: "嵌套框内按 ref" })`：返回含 `步通过` 与 `状态 passed`（验证重放在新开的无插入节点的 `/ref` 页上重放，两条不同写法的路径各自唯一）；`calls.createCase` 最后一条的 `stepsJson` 解析后，第一个 act 步的 `locators` 等于 `[{ by: "role", role: "button", name: "内层按钮" }]`、`frames` 等于 `[[css("#outer")], [css("#nested")]]`，expect 步的 `frames` 与之相同。（`runPathORef` 的保存会先落一条 run 行——其后「save_case 显式 steps」段里 `calls.createRun[0]` / `finishRun[0]` 的既有断言改成按调用前的基数取本次那条，断言内容不变。）
9. 四层嵌套：`uitest_open` 到 `${originA}/deep1`，`uitest_snapshot`；图例各条去前缀后按原序应等于 `["#l1", "#l1 > #l2", "#l1 > #l2 > #l3"]`；按「最深按钮」的 ref 调 `actTool.execute(ctx, …)` 得到结构化错误，`message` 含「所在 iframe 的路径未能确定」。
10. `pass("路径O 按 ref 操作", …)`，文案写明：跨站嵌套两层 iframe（中间层走 localhost）上快照带 frame 图例；按 ref 的点击 / 断言 / 取值落在框内、两层诱饵未被点；父文档插入无关节点后旧 ref 照常可用，路径变得不唯一时按 ref 被明确拒绝、重拍后恢复；仅 title 与无属性的 iframe 分别折出属性选择器与 nth-of-type 路径；带 `frames` 的定向快照；保存后步骤带 `frames` 且验证重放全过；四层嵌套按 ref 被明确拒绝。函数自己 `startFrameServers()` 并在 `finally` 里 `uitest_close` 与 `close()`。

- [ ] **Step 4: 跑桌面 E2E**

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -c '^  PASS'; echo "$out" | grep -E '^  (FAIL|SKIP)'`
Expected: `exit=0`、PASS 40、无 FAIL。**若换成 `localhost` 后既有的路径 O 五个场景里出现失败且原因指向跨站**（而不是测试写错），停下来在报告里贴出失败文案——不要自行改回同站夹具。

- [ ] **Step 5: server ⑥-b 换跨站并补限定语**

先 `npm --prefix packages/tianshu-core run build`。`tests/ai/console/e2e-smoke.ts` 的 ⑥-b 段：顶层页的 `<iframe id="outer" src="http://127.0.0.1:${framePortB}/outer">` 改为 `http://localhost:${framePortB}/outer`；段头注释与两条 pass 文案里的「两个 127.0.0.1 端口，同站」改为「中间层走 localhost——跨站」；段头「是红不是假绿」后补「（仅本场景的正向步骤）」。

Run（Git Bash，环境变量先 `export`）：
`export TIANSHU_E2E_SKIP_BUILD=1; export UITEST_BROWSER_PATH="C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe"; out=$(npm run test:e2e:server 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -c '⑥-b'`
Expected: `exit=0`，全绿 50/50。

- [ ] **Step 6: 类型门**

Run: `npm run typecheck`
Expected: 退出码 0（`tsconfig.e2e.json` 这一段把两个 E2E 脚本过一遍 tsc）

- [ ] **Step 7: 提交**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts
git commit -m "test(uitest): PA 批3 Task 9——E2E：路径 C 翻转、路径 O 按 ref、夹具换跨站、server ⑥-b"
```

---

### Task 10: 设计文档、复杂度预算台账与 spec 勘正

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§0.3、§3、§5、§11、§13、§14、§15、§17）
- Modify: `docs/architecture/complexity-budget.md:47`（P2-9）

**Interfaces:**
- Consumes: Task 1–9 的落地形态，以及本计划「写计划时的实测依据」「计划层裁定」两节。
- Produces: 文档与代码一致；本任务无代码改动。

- [ ] **Step 1: spec §5 按落地重写**

把 §5 改成与实现一致，逐条对照：
- `frameKeyOfRef` / `framePathLabel`（core `aria.ts`）与 `AriaElement.frames`。
- 桌面 `uitest-frame.ts`：`framePathOf`（单 hint 链、候选序、`#id` 与 `iframe[id="…"]` 两种写法、路径生成规则、超过 3 层折不出）、`probeFrameKeys`（并行、`depth: 1`、解释完即返回、主 frame 不探测）、`annotateSnapshotFrames`（锚点前缀取自结构、标注规则、图例规则）。
- `uitest_snapshot` 流程改成四步：取快照 → 解析 → 由结构定锚点、探测 iframe 行下的前缀 → 标注并附图例。
- 会话工具：四个工具的 `frames` 入参；按 ref 的三类分支与「路径未能确定」文案（逐字）；`ref` 与 `frames` 同传报错。
- 编辑器：`FramePathEditor`；scroll 不提供并清 `frames`；完整度两个原因键；拾取回填契约。
- 摘要：哪些形态加前缀、哪些不加。
- 末条「探测失败的兜底靠 E2E：跨域嵌套 iframe 上按 ref 操作成功」改述为已落地的路径 O「按 ref」一段。

- [ ] **Step 2: 其余各节**

- §0.3：追加标「PA 批 3」的实测各行（照本计划「写计划时的实测依据」）。
- §3：「iframe 内元素的过渡守卫（批 3 放开前）」一段改为一句「该过渡守卫已于批 3 撤除——iframe 内的元素现可按 ref 操作，路径未确定时按 §5 的文案拒绝」；回归守护条里「按 ref 被明确拒绝」改为「按 ref 点击生效」。
- §11：四条「PA 批 2 批间已知限制」清掉（编辑器可见可编、摘要前缀、会话工具 `frames` 入参、轨迹带 `frames`），`act: scroll` 那条改成「编辑器不给 scroll 提供框架区块，切到 scroll 即清 `frames`」；「PA 批 1 终审遗留」里三项标注评估结论——页面代际不加（计划层裁定 8）、`ref` 入参不做（裁定 9）、定向解析零等待已加 2 秒窗。
- §13 第 4 项：补实证（Windows 版 chromium-1255 上：探测前缀与整页一致、主 frame 导航后换前缀、子 frame 重载前缀不变、跨站嵌套下 `frameElement()` 可用；Docker 基座仍未走到）。
- §14：风险节「每次 `uitest_snapshot` 多出 frame 数次一行探测」改为实测口径（主 frame 不探测、解释完即返回、普通 frame 1–5ms、重页约 0.3 秒）；登记行追加「批 3（PA3 iframe 感知与编写面）复核：无 P0、P1；P2-9 拆分见台账」。
- §15：路径 O「按 ref 部分——随批 3」改为已落地的一段；路径 C 的描述同步。
- §17：新增「批 3 计划层裁定（15 处）」一张表，内容照本计划「计划层裁定」。
- 顺带勘正批 2 计划文末列出的、落在 spec 里的文字问题：§11 里「写成单条 hint 对象时报 `frames.map is not a function`」；§0.3「无轮询窗的三处」的证据标注；§13 第 2 项主句、§14 摘要与台账 P2-9 的第 (1) 类假绿补上 `act` 与带 `locators` 的 `wait for:"selector"`；§0.2 / §0.3 / §5 / §10 的「跨域」按各处实情改「跨源」或「跨站」；§15 一处「往返零改写」改「逐键等值，产物键序为登记序」。

- [ ] **Step 3: 台账**

`complexity-budget.md` 的 P2-9 行改写为两半：夹具同站——**已清偿**（本批把路径 O 与 ⑥-b 的中间层换成 `localhost`）；能力门控——仍开放，清偿路径写「另立小计划（协议 `CAPABILITIES` 增按运行时 core 自报的能力项，桌面发布与定时批两处门控）」。

- [ ] **Step 4: 核对**

Run: `git diff --stat` 后人工过一遍改动的段落
Expected: 只动两个文档；逐条与本计划「计划层裁定」对得上。

- [ ] **Step 5: 提交**

```bash
git add docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md docs/architecture/complexity-budget.md
git commit -m "docs(uitest): PA 批3 Task 10——设计文档按落地重写 §5，台账 P2-9 拆分"
```

---

## 收尾（控制器）

- 全部任务完成后：`npm run test:packages`、桌面改动相关测试文件、`npm run lint`、`npm run typecheck`、两条 E2E 各跑一遍，作为整分支的验收证据。
- 合并进 `main` 之后在主树跑 `npm --prefix packages/tianshu-core run build`（Task 1 改了 core 源码）。
- 用户侧待处置的事项单独列出（push、临时目录清理等），不替用户决定。
