# PA 批 4a（PA4 动作面）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给执行核的 act 补上拖拽、双击、右键、勾选/取消勾选五个动作，并让带 `frames` 的 scroll 真正滚在那个 frame 里、让取值/元素级截图/失败步补捕对晚出现的 frame 等一个轮询窗——schema、驱动、会话工具、编辑器、导出全链路可用。

**Architecture:** 动作枚举收成 core 的一份 `ACT_ACTIONS`，三处消费改引用；drag 多一条目标定位链 `to`（schema 两条 refine 约束「drag 必带、非 drag 不得带」），驱动里源与目标在同一个轮询窗、同一个作用域内解析。定位轮询从 act 的内联写法抽成 `pollResolve` / `resolveWithWindow`，extract、元素级截图、带 frames 的补捕三处改走它（台账 P2-5）；带 frames 的 scroll 先 `hover` 框内目标再滚轮（台账 P2-6）。桌面侧：导出与摘要补新形态，会话工具 `uitest_act` 加 `to` / `toRef`，编辑器给 drag 出第二个可拾取的定位链编辑器、scroll 进「所在框架」区块。

**Tech Stack:** TypeScript、vitest（core 与桌面单测，驱动单测用 fake timers）、React 19 + react-i18next + Tailwind（表单）、zod（会话工具参数面）、playwright-core 1.65.1（真浏览器 E2E，Windows 版 chromium-1255）。

**Spec:** `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§6 :288–305 是本批正文；§4 :202 把「drag 的 `to` 链参与插值」划给批 4；§12 :419–434 的批次表把批 4 建议拆成 4a/4b/4c——**本计划只做 4a**，上传（PA5）与对话框/下载（PA6）另写两份计划；§13 契约核查、§14 复杂度预算登记、§15 :494 路径 P、§17 裁定表由 Task 9 回写）。台账派给批 4 的两项在 `docs/architecture/complexity-budget.md`：P2-5（:43）、P2-6（:44）。

## Global Constraints

- **既有六动作的行为不变**：click / fill / select / press / hover 的驱动调用形状、失败文案「定位链未命中」（与 `resolveLocator` 直抛逐字一致——既有测试与错误分类依赖）、摘要与导出产物逐字不变；scroll **不带 frames** 时不 hover、调用形状与产物不变。
- **兼容边界**：本批新增五个 act 动作枚举值与 `to` 字段。旧端（当前 main 的 core dist）对新动作的拒收文案实测为 `uitest 步骤校验失败：0.action: Invalid option: expected one of "click"|"fill"|"select"|"press"|"hover"|"scroll"`；`to` 被旧端静默剥离（`click` 带 `to` 通过校验且被丢弃）。本批不做混版本能力门控（台账 P2-9 仍开放）。不含新动作、不带 `to` 的步骤：`parseSteps` 往返逐键等值的不变式不动。`@tianshu/protocol` 零改动；不碰 v1 快照与迁移；本批不新增数据库字段；server 代码零改动。
- Playwright 的未文档化行为一律以实测为准，实测数据见下文「写计划时的实测依据」。
- 用户可见文案一律走 `t("uitest:…")`，zh-CN 与 en-US 同时加；禁止硬编码颜色（用 `border-border/50`、`rounded-lg`、`hover:bg-primary-subtle hover:text-primary hover:border-primary/30` 等主题类）。
- Prettier 3 默认配置；生产代码禁用 `console`（E2E 脚本里既有的 `console.log` 不在此列）；新函数不超过 20 行（React 组件照既有表单组件的体量拆子组件）；同样的代码出现两次即抽函数。
- 定位器最小面类型的名字是 `PlaywrightLocatorLike`——`Playwright` 后面是**大写 `L`**（`…wrightLocatorLike`，定义在 `playwright-driver.ts:76`）。`wright` 后接小写 `l` 的写法是错的（批 1 计划 :312 落过一处）。
- 提交信息格式 `<type>(uitest): PA 批4a …——<中文描述>`，末行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；在分支 `uitest-pa-batch4a` 上提交，不直接提交 `main`，不 push。
- **本批改到的文档不写提交号**：需要指代某次改动时写「PA 批 4a Task N（日期）」。提交号只留 git log 与 SDD 台账。
- 验证命令：core 单测 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/<文件>`；桌面单测 `npm run test -w apps/tianshu-desktop -- tests/uitest/<文件>`；`npm run typecheck`、`npm run lint`；桌面 E2E `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'`（约 2.5 分钟）；全量 `npm run test:packages`（不与别的测试并行）。
- 命令一律前台跑；不把输出重定向进日志文件；不读 `node_modules` 里的文件；不 `ls` / 读系统临时目录；被拒的命令不重试、不换手段绕过。删除类清理做不了就列给控制器。
- 改任何被测试钉住的文案之前，先在该测试文件里搜钉子。

## Review Focus

spec 暗示、但没有哪个任务的常规测试覆盖、最可能坑到使用者的五类输入：

1. **拖拽目标迟迟不出现**（列表还在加载）——合理预期：和源一起等满同一个窗，窗尽时指名是目标没找到，而不是笼统的「定位链未命中」或立刻失败。测试：Task 2「目标窗内延迟出现——与源同窗轮询」「窗尽时源命中而目标未命中 → 抛恰『拖拽目标定位链未命中』」；Task 3 路径 P「拖拽目标缺失」。
2. **`to` 出现在非 drag 动作上**（手写 JSON、AI 生成、模型误传）——合理预期：schema 拒收并指明 `to`，会话工具明确报错；不留到运行期静默忽略。测试：Task 1「非 drag 动作带 to 拒收」；Task 7「非 drag 动作带 to / toRef → fail」。
3. **拖拽的源与目标不在同一个 frame**——合理预期：明确拒绝并给出路（改用 `to` 直供），而不是落到主 frame 去拖同名元素。测试：Task 7「源与目标不在同一 frame → fail 指明，不执行」；Task 7 路径 P「按 ref 拖拽」的跨 frame 段。
4. **scroll 的目标在 frame 里、而鼠标指针停在主页面上**——合理预期：滚轮滚的是那个 frame，主页面不动。测试：Task 4「act scroll 带 frames：先 hover 框内目标再滚轮」；Task 5 路径 P「frame 内滚动（一层 / 两层）」。
5. **SPA 晚插入 iframe 后紧接取值 / 元素级截图 / 失败步补捕**——合理预期：等窗而不是立即失败；frame 路径配错（永久性错误）仍然立即失败。测试：Task 4「extract 带 frames：frame 窗内晚出现」「窗尽仍未出现」「路径永久性错误 → 立即拒绝」「locatorScreenshot…frame 窗内晚出现」「ariaSnapshot…补捕到框内快照」；Task 5 路径 P「晚到的 frame」三条。

另有多类已有任务覆盖：右键/双击被映射成普通 click（Task 2 + 路径 P「拖拽/双击/右键」）；勾选不幂等（路径 P「勾选幂等」）；拾取进行中把 drag 切成别的动作（Task 8「结果才到 → 步骤不被改写」）；旧端遇到新动作（spec §13，本批不门控）。

## 写计划时的实测依据

真浏览器实测（Windows 版 chromium-1255 / playwright-core 1.65.1，本机缓存档，2026-12-12）。Task 9 把这些写进 spec §0.3。

- **`locator.contentFrame()` 同步返回 FrameLocator**（不是 Frame，没有 `evaluate`）。读 frame 内的值用 `frameLocator.locator("body").evaluate(() => window.scrollY)`。
- **滚轮落在哪**：不 hover 时 `page.mouse.wheel` 滚的是指针所在的文档（主页面 300、frame 0）；先 `hover` 框内元素再 `wheel`，滚轮落在该 frame 内指针处的滚动容器。与计划夹具逐字一致的页面上实测：一层嵌套 `[主, 外]` 从 `[0, 0]` 到 `[0, 300]`，两层嵌套 `[主, 外, 内]` 从 `[0, 0, 0]` 到 `[0, 0, 250]`；指针在主页面上时主页面 300、frame 0。跨站中间层同形。`hover` 自带 scrollIntoView；框滚到头会链到父级；指针位置跨导航保留。
- **`mouse.wheel()` 返回的瞬间读 `window.scrollY` 可能还是旧值**（约一帧后才更新，实测到位 9–41ms；不是平滑滚动动画）——断言要等条件成立。
- **`dragTo`**：HTML5 拖放生效（约 75ms）、鼠标式拖拽生效、frame 内可用（约 99ms）；`<button draggable="true">` 可拖，在快照里带 ref、能折成 role 定位。
- **`check()` / `uncheck()` 幂等**（已在目标态 4ms 返回）；`role="checkbox"` 的 div 上 `check()` 不抛错。
- **事件序**：`dblclick()` → `click, click, dblclick`；`click({ button: "right" })` → `auxclick, contextmenu`（不触发 click）。
- **ai 快照里 frame 内元素的 ref 带 `f` 前缀**：顶层 `- button "条目" [ref=e2]`，`- iframe [ref=e4]:` 下 `- generic [ref=f1e1]:` → `- button "条目" [ref=f1e2]`。
- **晚到的 frame**：紧随 goto 后 FrameLocator 的 `locator("body").count()` 为 0。页面脚本 1500ms 后才插入的 frame，从「goto 返回 + 500ms 稳定窗」起到框内元素可等待到，三次实测 1336–1340ms。
- **旧端实证**（当前 main 的 core dist）：`action: "drag"` / `"dblclick"` 拒收文案见 Global Constraints；`click` 带 `to` 通过且 `to` 被剥离。
- **类型检查点**：core 与桌面工具单测的替身页都在驱动形参处做结构类型检查——定位器最小面加必须成员后这两份替身要补方法（Task 2）；server 执行器单测的替身页经 `as unknown as PlaywrightPageLike` 双重断言，不受影响，本批不动。
- 基线（2026-12-12，`main` = `0749b850`，工作树干净）：core `schema.test.ts` 60、`interpolate.test.ts` 18、`failure-classify.test.ts` 9、`playwright-driver.test.ts` 93、`runner.test.ts` 75；桌面 `step-forms.test.tsx` 78、`case-detail-view.test.tsx` 52、`display.test.ts` 10、`spec-export.test.ts` 39、`uitest-tools.test.ts` 132；`npm run test:packages` 691（43 个文件）；桌面 E2E 40/40；server E2E 50/50（⑥-b 4）；typecheck 0、lint 0。

## 计划层裁定

以下是对 spec 的细化或偏离，执行时按此为准；审阅计划时可直接否决。Task 9 把它们登记进 spec §17。

1. **批 4 拆三份计划**：4a 动作（含 P2-5、P2-6 两项台账清偿，即本计划）、4b 上传（PA5）、4c 对话框与下载（PA6）——依 spec §12「建议拆 4a/4b/4c」。
2. **动作枚举单份**：core schema 导出 `ACT_ACTIONS`（11 项，前 6 项与既有枚举同序）与 `ActAction`；schema、会话工具、编辑器下拉三处改引用；导出的 `actLines` 由 Task 6 补臂（枚举扩张后它立刻不穷尽——Task 1 先加 `default` 臂注释占位保 typecheck，见 Task 1 的执行期勘正）。
3. **`to` 只属于 drag**：drag 必带、非 drag 拒收（schema 两条 refine，错误路径都落在 `0.to`）；步骤对象键序 `locators → to → frames`。
4. **会话工具加 `toRef`**（spec 只写了 `to`）：按 ref 是模型操作 frame 内元素的常态，Playwright MCP 的 drag 也是两端各给元素引用。目标须与源在同一 frame，否则明确拒绝并提示改用 `to` 直供。
5. **drag 的窗尽文案分两种**：源未命中「定位链未命中」（与单目标动作同文案），源命中而目标未命中「拖拽目标定位链未命中」。
6. **frame 内滚动用 `hover` + `wheel`**：带 frames 时先 hover 框内目标再滚轮；不带 frames 时不 hover（行为不变）。框滚到头链到父级是浏览器行为，不拦。
7. **P2-5 三处窗长**：extract 与元素级截图用 `ACT_LOCATOR_TIMEOUT_MS`（10 秒），带 frames 的补捕用新常量 `CAPTURE_LOCATOR_TIMEOUT_MS`（2 秒，与定向快照的轮询窗同值）；frame 路径的永久性错误仍即时失败。**副作用**：这三处定位未命中由即时失败改为等窗——包括主 frame 上的 extract（会话工具 `uitest_extract` 因此与 `uitest_act` 自 2026-12-07 起的语义一致）。
8. **P2-10 (f)(g) 与批 3 遗留的 Minor-1 / Minor-2 不并入**（用户尚未定夺，默认维持现状）；批 3 遗留的 Minor-5（三处注释措辞）随 Task 8 改准；P2-10 (c)（wait 摘要把 netMock / networkidle 印成 selector）随 Task 6 清偿。
9. **主 frame 上 scroll 的 `locators` 只校验、不决定滚轮落点**（滚轮落在指针原先所在的文档）——存量观察，入台账不改：统一成「主 frame 也 hover」会改变存量行为。
10. **E2E 路径 P 十个场景**，`CLAUDE.md` 的路径数由控制器改（A–O 十五条 → A–P 十六条）。
11. **本批文档不写提交号**——今天 `git pull` 的变基让文档里 10 处提交号引用失效过。
12. **server 零改动、server E2E 不加场景**：会话工具是桌面独有；执行核的改动经 core dist 自动到达 server，server E2E 全量重跑即覆盖。
13. **`dragTo` 对 HTML5 拖放与鼠标式拖拽都适用**；拖拽的录制属批 5。
14. **`check()` 对 `role=checkbox` 的 div 不抛错**，不另作文案或校验。
15. **编辑器：scroll 进 frame**——出「所在框架」区块、完整度闸照查、切换动作不清 `frames`（翻转批 3 裁定 13 的前半）；drag 的目标定位链编辑器可拾取，目标不另出「所在框架」区块（与源同 frame）。
16. **拾取回填 `to` 时载荷的 `frames` 不落到步骤上**（目标没有自己的 frame 路径）。

## 执行须知

- 驱动单测在 fake timers 下跑（`describe("makePlaywrightDriver")` 与 `describe("frame 作用域（PA2 批 2）")` 都 `vi.useFakeTimers()`）。**窗尽类用例必须先挂 rejects 断言、再 advance**：`const rejection = expect(running).rejects.toThrow(/^定位链未命中$/); await vi.advanceTimersByTimeAsync(…); await rejection;`。轮询节拍 100ms。
- 轮询助手 `pollUntil` 在探测抛错时经 `rethrowFrameError` 放行 frame 路径的永久性错误（`UitestFrameError`），其余异常按本轮未命中计——新助手照此办理，别把 `UitestFrameError` 吞成窗尽。
- 桌面 E2E 经钩子读 core 源码，不需要重建 dist；server E2E 读的是 core dist。两个 E2E 脚本都在 `npm run typecheck` 的第三段（`tsconfig.e2e.json`）里过 tsc——**E2E 片段必须类型干净**。
- 桌面 E2E 的汇总行打印在逐条列表**之前**，要计数用变量捕获；看哪些场景红用 `echo "$out" | grep -a '^  FAIL'`。server E2E 本机须带 `TIANSHU_E2E_SKIP_BUILD=1` 与 `UITEST_BROWSER_PATH="C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe"`，验收看「结果汇总：50/50 断言组通过」与 `grep -a -c '⑥-b'` = 4。
- vitest 路径过滤写错扩展名不报错、静默少跑文件——每次按**文件数与条数**核对结果。
- 桌面 `tests/uitest` 全目录有已知红（`binary-resolver.test.ts` 4 条 Windows chmod 语义、`case-list.test.tsx` 负载偶发超时）——验收只跑改动相关的测试文件。
- **每条新用例提交前做一次变异验证**：把对应的实现临时改错，确认这条用例会红，再改回。E2E 场景按任务合并成一次变异跑（见 Task 3 / 5 / 7）。变异体不得进提交，结果写进报告。
- 变异验证的还原用反向 Edit，不要用 `git checkout -- <文件>` 或 `git restore`（会把工作树里未提交的改动一并抹掉）。
- 计划里的测试代码块与 prettier 冲突时（`npm run lint` 的 `prettier/prettier` 是 error 级），以 prettier 的格式化结果为准——只重排换行，语句、数值、文案不变。
- 会话工具入参的 zod 校验发生在调用方，不在 `execute` 里——单测参数面用 `tool.parameters.safeParse`；跨字段的约束（`to` / `toRef` 与 `action` 的搭配）在 `execute` 里判。
- `evaluate` 的回调经 Playwright 序列化进页面执行：函数体必须自包含，不得引用模块内的其它函数或常量。
- 每个任务收尾跑 `npm run typecheck` 与 `npm run lint`，均 0 错误。

## 文件结构

本批不新建源码文件。

| 文件 | 职责 | 动它的任务 |
| --- | --- | --- |
| `packages/tianshu-core/src/uitest/schema.ts` | 步骤类型与 zod：动作枚举单份、`to` 字段与两条 refine | 1 |
| `packages/tianshu-core/src/uitest/interpolate.ts` | 插值面：drag 的 `to` 链 | 1 |
| `packages/tianshu-core/src/uitest/playwright-driver.ts` | 驱动：十一个动作映射、拖拽对解析、定位轮询助手、三处补窗、frame 内滚动 | 2、4 |
| `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts` | E2E 路径 P：夹具、十个场景、注册 | 3、5、7 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts` | 导出：五个新动作、带 frames 的 scroll（Task 1 只加 `default` 臂的注释占位） | 1、6 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts` | 摘要：drag、wait netMock / networkidle | 6 |
| `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts` | 会话工具 `uitest_act`：`to` / `toRef` | 7 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx` | 编辑器：枚举引用、drag 目标定位链、scroll 进 frame、完整度 | 8 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/frames-usage.ts` | frames 判据单份：`formShowsFrameBlock` | 8 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx` | 拾取回填：目标链 `to` | 8 |
| `apps/tianshu-desktop/src-react/i18n/locales/{zh-CN,en-US}/uitest.json` | 两条新文案 | 8 |
| `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`、`docs/architecture/complexity-budget.md`、`docs/superpowers/specs/README.md` | 设计文档落地回写、台账清偿 | 9 |

---

### Task 1: core schema——五个新动作、drag 的 `to`、插值

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts:60-70`（act 臂类型）、`:220-227`（zod act 臂）、文件头注释
- Modify: `packages/tianshu-core/src/uitest/interpolate.ts:98-106`（`interpolateStep` 的 act 臂）、`:84-91`（该函数的头注释）
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`（60 → 66）、`interpolate.test.ts`（18 → 20）、`failure-classify.test.ts`（9 → 10）
- Modify（执行期勘正追加）: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts:161-184`（`actLines` 加 `default` 臂注释占位）
- Test（执行期勘正追加）: `apps/tianshu-desktop/tests/uitest/spec-export.test.ts`（39 → 40，中间态守护用例，Task 6 删）

**Interfaces:**
- Consumes: 无（本批第一个任务）。
- Produces:
  - `export const ACT_ACTIONS = ["click", "fill", "select", "press", "hover", "scroll", "dblclick", "rightclick", "check", "uncheck", "drag"] as const;`
  - `export type ActAction = (typeof ACT_ACTIONS)[number];`
  - act 臂：`action: ActAction;`、`to?: LocatorChain;`（注释：仅 drag 可带、drag 必填）。`ActStep = Extract<UitestStep, { kind: "act" }>` 随之带上 `to`。
  - `parseSteps` 对 `to` 的三条文案（路径都在 `0.to`）：`drag 动作必须提供 to（拖拽目标定位链）`、`只有 drag 动作可以带 to（拖拽目标）`、`拖拽目标 to 须至少一条定位 hint`。

> **执行期勘正（2026-12-12，控制器裁定）**：本任务把 `ActStep["action"]` 从 6 项扩到 11 项后，`apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts` 的 `actLines`（显式 `string[]` 返回类型的穷举 switch，Task 6 才补臂）立刻报 TS2366——Task 1–5 的 typecheck 门都会红。**追加一步**（放在 Step 4 与 Step 5 之间，单独一个提交）：先在 `apps/tianshu-desktop/tests/uitest/spec-export.test.ts` 写一条中间态守护用例（describe「spec-export act 新动作的中间态（PA 批 4a）」里的 it「五个新动作导出为注释占位（Task 6 换成真映射后本条删除）」）——五个新动作各导出一步，断言产物含 `` `// TODO: act ${action} 暂无导出模板` ``（先看它红），再给 `actLines` 加 `default` 臂返回这一行注释（照本文件「不可映射步注释占位」的口径；不改函数签名）。Task 6 把 `default` 换成显式臂时删掉本条用例。本任务因此落成两个提交：本体一个（Step 6 的清单）、补丁一个（只加上面两个文件，`fix(uitest): PA 批4a Task 1——actLines 对五个新动作先注释占位（枚举扩张后的 typecheck 门）`）——单独检出本体那个提交时 typecheck 是红的，二分查找经过时要跳过。

- [ ] **Step 1: 写失败的测试**

`schema.test.ts` 的 import 补 `ACT_ACTIONS`（值）与 `LocatorChain`（类型），文件末尾追加：

```ts
// PA 批 4a Task 1 追加：act 的五个新动作（dblclick / rightclick / check /
// uncheck / drag）与 drag 的目标定位链 to——枚举单份 ACT_ACTIONS、drag 必带
// to、非 drag 不得带 to、to 空链拒收、drag 产物键序（to 紧随 locators）。
describe("act 新动作与 drag 目标（PA 批 4a）", () => {
  const item: LocatorChain = [{ by: "css", selector: "#item" }];
  const bin: LocatorChain = [{ by: "css", selector: "#bin" }];

  it("ACT_ACTIONS 共 11 项，前 6 项与既有枚举同序", () => {
    expect([...ACT_ACTIONS]).toEqual([
      "click",
      "fill",
      "select",
      "press",
      "hover",
      "scroll",
      "dblclick",
      "rightclick",
      "check",
      "uncheck",
      "drag",
    ]);
  });

  it("四个无目标的新动作各自往返等值", () => {
    for (const action of ["dblclick", "rightclick", "check", "uncheck"] as const) {
      const step: UitestStep = { kind: "act", action, locators: item };
      expect(parseSteps(serializeSteps([step]))).toEqual([step]);
    }
  });

  it("drag 带 to 往返等值；产物键序为登记序（to 紧随 locators、frames 其后），入参键序乱写也被归一", () => {
    const out = parseSteps(
      JSON.stringify([
        {
          kind: "act",
          action: "drag",
          frames: [[{ by: "css", selector: "#outer" }]],
          to: bin,
          locators: item,
        },
      ]),
    );
    expect(out).toEqual([
      {
        kind: "act",
        action: "drag",
        locators: item,
        to: bin,
        frames: [[{ by: "css", selector: "#outer" }]],
      },
    ]);
    expect(Object.keys(out[0])).toEqual([
      "kind",
      "action",
      "locators",
      "to",
      "frames",
    ]);
  });

  it("drag 缺 to 拒收，原因指明 to", () => {
    expect(() =>
      parseSteps(JSON.stringify([{ kind: "act", action: "drag", locators: item }])),
    ).toThrow("0.to: drag 动作必须提供 to（拖拽目标定位链）");
  });

  it("非 drag 动作带 to 拒收（不留到运行期静默忽略）", () => {
    expect(() =>
      parseSteps(
        JSON.stringify([
          { kind: "act", action: "click", locators: item, to: bin },
        ]),
      ),
    ).toThrow("0.to: 只有 drag 动作可以带 to（拖拽目标）");
  });

  it("to 为空链拒收，文案指明 to", () => {
    expect(() =>
      parseSteps(
        JSON.stringify([{ kind: "act", action: "drag", locators: item, to: [] }]),
      ),
    ).toThrow("0.to: 拖拽目标 to 须至少一条定位 hint");
  });
});
```

`interpolate.test.ts` 文件末尾追加：

```ts
// PA 批 4a Task 1 追加：drag 的目标定位链与 locators 同口径插值（spec §4 把
// 这一条划给批 4）；不带 to 的步骤插值后仍不落 to 键。
describe("interpolateStep 的 to（PA 批 4a）", () => {
  it("drag 的 to 链与 locators 同口径插值；不带 to 的 click 步不落 to 键", () => {
    const drag: UitestStep = {
      kind: "act",
      action: "drag",
      locators: [{ by: "css", selector: "#${item}" }],
      to: [{ by: "role", role: "button", name: "移到 ${target}" }],
    };
    expect(interpolateStep(drag, { item: "a", target: "回收站" })).toEqual({
      kind: "act",
      action: "drag",
      locators: [{ by: "css", selector: "#a" }],
      to: [{ by: "role", role: "button", name: "移到 回收站" }],
    });
    const click: UitestStep = {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#${item}" }],
    };
    expect(Object.hasOwn(interpolateStep(click, { item: "a" }), "to")).toBe(
      false,
    );
  });

  it("to 链引用未定义变量同样抛 UitestVarError", () => {
    const drag: UitestStep = {
      kind: "act",
      action: "drag",
      locators: [{ by: "css", selector: "#item" }],
      to: [{ by: "css", selector: "#${nope}" }],
    };
    expect(() => interpolateStep(drag, {})).toThrow(UitestVarError);
    expect(() => interpolateStep(drag, {})).toThrow(
      "引用了未定义变量「nope」",
    );
  });
});
```

`failure-classify.test.ts` 追加一条守护用例（文案在 Task 2 才引入，本任务跑即绿）：

```ts
it("PA 批 4a 守护：「拖拽目标定位链未命中」不被误归 network / assertion", () => {
  const hint = classifyUitestFailure("拖拽目标定位链未命中");
  expect(hint).toBe("unknown");
  expect(hint).not.toBe("network");
});
```

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/uitest/interpolate.test.ts packages/tianshu-core/src/uitest/failure-classify.test.ts`
Expected: 3 个文件；schema 新增 6 条红（`ACT_ACTIONS` 未导出——`[...ACT_ACTIONS]` 抛 not iterable；新动作 `Invalid option`；refine 文案不出现），interpolate 新增第 1 条红（`to` 未被插值）、第 2 条红（`UitestVarError` 未抛），failure-classify 10 条全绿。

- [ ] **Step 3: 实现**

`schema.ts`：

- 在 `UitestStep` 之前加 `ACT_ACTIONS` 与 `ActAction`（注释：动作枚举单份——schema、会话工具、编辑器下拉都从这里取）。
- act 臂类型：`action: ActAction;`，在 `locators` 之后加 `/** PA 批 4a：drag 的目标定位链——仅 drag 可带、drag 必填 */ to?: LocatorChain;`。
- zod act 臂：`action: z.enum(ACT_ACTIONS)`；在 `locators` 之后加 `to: z.array(locatorHintSchema).min(1, "拖拽目标 to 须至少一条定位 hint").optional()`；对象后接两条 refine（照同文件 expect 臂的 `.refine(...)` 先例），`path: ["to"]`：

```ts
  .refine((s) => s.action !== "drag" || s.to !== undefined, {
    message: "drag 动作必须提供 to（拖拽目标定位链）",
    path: ["to"],
  })
  .refine((s) => s.action === "drag" || s.to === undefined, {
    message: "只有 drag 动作可以带 to（拖拽目标）",
    path: ["to"],
  });
```

`interpolate.ts` 的 act 臂：在 `locators` 之后插一行 `...(step.to !== undefined ? { to: interpolateChain(step.to, vars) } : {})`；头注释的插值面清单补上「act.to（PA 批 4a）」。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。
Expected: 3 个文件全绿；schema 66、interpolate 20、failure-classify 10。

- [ ] **Step 5: 变异验证（结果写进报告）**

- 去掉第一条 refine → 「drag 缺 to 拒收」红。
- 第二条 refine 的条件改成恒真 → 「非 drag 动作带 to 拒收」红。
- `min(1, …)` 改成无下限 → 「to 为空链拒收」红。
- 插值那一行删掉 → interpolate 第 1 条红。

Run: `npm run typecheck && npm run lint`，Expected: 0 错误。

- [ ] **Step 6: 提交**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/interpolate.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/uitest/interpolate.test.ts packages/tianshu-core/src/uitest/failure-classify.test.ts
git commit -m "feat(uitest): PA 批4a Task 1——core schema 增五个 act 动作与 drag 目标 to，插值面跟上" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: core 驱动——五个新动作与拖拽

**Files:**
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts:76-97`（`PlaywrightLocatorLike`）、`:401-449`（`actStep` 及其头注释）
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`（93 → 99；审阅修复轮补三条后 102；`:58` 的 `makeMockLocator` 加四个方法）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts:117-135`（`makeLocator` 加四个方法——只为让替身页继续满足 `PlaywrightPageLike`，本任务不加用例）

**Interfaces:**
- Consumes: Task 1 的 `ActStep`（带 `to`）。
- Produces:
  - `PlaywrightLocatorLike` 的 `Pick` 增 `"dblclick" | "check" | "uncheck" | "dragTo"` 四个必须成员。
  - 模块私有、Task 4 复用：
    - `async function pollResolve<T>(page: PlaywrightPageLike, frames: FramePath | undefined, timeoutMs: number, resolve: (scope: PlaywrightScopeLike) => Promise<T>): Promise<T | undefined>`——每轮重新解析作用域再跑 `resolve`；本轮抛错按未命中计（`UitestFrameError` 立即上抛）；窗尽返回 `undefined`。
    - `async function resolveWithWindow(page: PlaywrightPageLike, frames: FramePath | undefined, chain: LocatorChain, timeoutMs: number): Promise<PlaywrightLocatorLike>`——`pollResolve` + `resolveLocator`；窗尽抛 `Error("定位链未命中")`。
  - 失败文案新增一条：`拖拽目标定位链未命中`。

> **执行期勘正（2026-12-12，审阅修复轮后的终态）**——上面 Produces 里 `pollResolve` 的参考体与拖拽对解析的写法以此为准：
> - `pollResolve` 的探测以 `hit !== undefined` 为命中：`resolve` 返回 `undefined` 表示本轮未命中、继续轮询（JSDoc 已写明）。
> - 拖拽对解析不走「闭包标志 + 手写 catch」，拆成三个都不超过 20 行的函数：`attemptDragPair(scope, step): Promise<DragPair | undefined>`（源未命中抛错、目标未命中返回 `undefined`）、`resolveDragPair(page, step): Promise<DragPair>`（`pollResolve` 成对轮询，窗尽交 `rejectDragMiss`）、`rejectDragMiss(page, step): Promise<never>`（窗尽后再探一轮：源未命中直抛「定位链未命中」，源命中才抛「拖拽目标定位链未命中」）。
> - `actStep` 给 `runActAction` 传的是 `{ ...step, action: step.action }`——`ActStep` 不是按 `action` 判别的联合，按属性收窄不改 `step` 的类型。
> - `source.dragTo(target as Locator)`：Playwright 的 `dragTo` 形参要完整的 `Locator` 类，最小面是 `Pick`，带说明注释的结构断言。
> - 修复轮补三条钉子用例（frame 路径永久性错误首轮即拒绝；源窗内晚出现而目标始终未出现 → 同一窗、文案「拖拽目标定位链未命中」；frame 窗内晚出现 → 每轮重新解析作用域），驱动单测终态 102 条，Task 4 自 102 起。

- [ ] **Step 1: 写失败的测试**

`playwright-driver.test.ts`：`makeMockLocator()` 加 `dblclick: vi.fn(async () => {})`、`check: vi.fn(async () => {})`、`uncheck: vi.fn(async () => {})`、`dragTo: vi.fn(async () => {})`；类型助手旁加 `type DriverActStep = Parameters<UitestDriver["act"]>[0];`。

`describe("makePlaywrightDriver")` 里追加五条：

```ts
  it("act 新动作：dblclick / check / uncheck 无参调用；rightclick 走 click({ button: \"right\" })", async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    const step = (action: DriverActStep["action"]): DriverActStep => ({
      kind: "act",
      action,
      locators: [{ by: "testId", id: "b" }],
    });
    await driver.act(step("dblclick"));
    expect(loc.testId.dblclick).toHaveBeenCalledWith();
    await driver.act(step("rightclick"));
    expect(loc.testId.click).toHaveBeenLastCalledWith({ button: "right" });
    await driver.act(step("check"));
    expect(loc.testId.check).toHaveBeenCalledWith();
    await driver.act(step("uncheck"));
    expect(loc.testId.uncheck).toHaveBeenCalledWith();
  });

  it("act drag：源 dragTo 目标——两者各按自己的定位链解析", async () => {
    const { page, loc } = makeMockPage();
    await makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
    });
    expect(loc.testId.dragTo).toHaveBeenCalledTimes(1);
    expect(loc.testId.dragTo).toHaveBeenCalledWith(loc.css);
  });

  it("act drag：目标窗内延迟出现——与源同窗轮询，出现后执行", async () => {
    const { page, loc } = makeMockPage();
    loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const running = makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(loc.testId.dragTo).toHaveBeenCalledWith(loc.css);
    expect(loc.css.count.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("act drag：窗尽时源命中而目标未命中 → 抛恰「拖拽目标定位链未命中」，不调 dragTo", async () => {
    const { page, loc } = makeMockPage();
    loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 300,
    });
    const rejection = expect(running).rejects.toThrow(
      /^拖拽目标定位链未命中$/,
    );
    await vi.advanceTimersByTimeAsync(400);
    await rejection;
    expect(loc.testId.dragTo).not.toHaveBeenCalled();
  });

  it("act drag：窗尽时源也未命中 → 抛恰「定位链未命中」（与单目标动作同文案）", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 300,
    });
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(400);
    await rejection;
  });
```

`describe("frame 作用域（PA2 批 2）")` 里追加一条（`mountFrame`、`level` 是该 describe 的既有夹具）：

```ts
  it("act drag 带 frames：源与目标都在该 frame 内解析（目标与源同 frame）", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    await makePlaywrightDriver(top.page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      frames: level,
    });
    expect(inner.loc.testId.dragTo).toHaveBeenCalledWith(inner.loc.css);
    expect(top.loc.testId.dragTo).not.toHaveBeenCalled();
  });
```

`uitest-tools.test.ts` 的 `makeLocator()` 加同样四个 `vi.fn(async () => {})`，头注释「count/click 等六动作」改「等十一动作」。

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts`
Expected: 1 个文件；新增 6 条红（新动作上 `dblclick is not a function` / `click` 收不到 `{ button: "right" }`；drag 上 `dragTo is not a function`，两条窗尽用例的文案或时机不符），其余 93 条绿。

- [ ] **Step 3: 实现**

- `PlaywrightLocatorLike`：`Pick` 增四个成员；类型头注释补一行 PA 批 4a。
- 从 `actStep` 的轮询解析抽出 `pollResolve`（在 `pollUntil` 之后；函数体用 `pollUntil`，探测里 `try { hit = await resolve(await resolveScope(page, frames)); return true; } catch (cause) { return rethrowFrameError(cause); }`，`met` 为假返回 `undefined`）与 `resolveWithWindow`（在 `resolveInScope` 之后）。**既有 act 的轮询时机不变**——「act 定位轮询窗：窗尽未命中 → 抛恰『定位链未命中』，timeoutMs 短窗早抛」一条必须照旧绿。
- 新增模块私有函数（签名固定，函数体由测试与上面的语义确定）：

```ts
type SingleTargetStep = Omit<ActStep, "action" | "to"> & {
  action: Exclude<ActStep["action"], "drag">;
};

/** 拖拽对解析（PA 批 4a）：源与目标在同一个轮询窗（step.timeoutMs，缺省
 *  ACT_LOCATOR_TIMEOUT_MS）、同一轮的同一个作用域内先后解析——iframe 被重建
 *  或目标稍后才渲染都照常。窗尽按最后一轮的命中情况给文案：源未命中「定位
 *  链未命中」（与单目标动作同文案），源命中而目标未命中「拖拽目标定位链
 *  未命中」。frame 路径的永久性错误立即上抛 */
async function resolveDragPair(
  page: PlaywrightPageLike,
  step: ActStep,
): Promise<{ source: PlaywrightLocatorLike; target: PlaywrightLocatorLike }> {
  let pair: { source: PlaywrightLocatorLike; target: PlaywrightLocatorLike } | undefined;
  let targetMissing = false;
  const met = await pollUntil(step.timeoutMs ?? ACT_LOCATOR_TIMEOUT_MS, async () => {
    targetMissing = false;
    try {
      const scope = await resolveScope(page, step.frames);
      const source = await resolveLocator(scope, step.locators);
      const target = await firstMatchedLocator(scope, step.to ?? []);
      if (target === undefined) {
        targetMissing = true;
        return false;
      }
      pair = { source, target };
      return true;
    } catch (cause) {
      return rethrowFrameError(cause);
    }
  });
  if (pair === undefined) {
    throw new Error(targetMissing ? "拖拽目标定位链未命中" : "定位链未命中");
  }
  return pair;
}
```

- `actStep` 改成：drag → `resolveDragPair` 后 `source.dragTo(target)`；其余 → `resolveWithWindow(page, step.frames, step.locators, step.timeoutMs ?? ACT_LOCATOR_TIMEOUT_MS)` 后交 `runActAction(page, locator, step)`。
- `async function runActAction(page: PlaywrightPageLike, locator: PlaywrightLocatorLike, step: SingleTargetStep): Promise<void>`：scroll → `scrollStep(page, locator, step)`（本任务把现有 scroll 分支原样抽成这个函数，行为不变，Task 4 再改）；fill / select / press → `valuedAction(locator, step.action, step.value ?? "")`；其余五个 → `plainAction(locator, step.action)`。
- `async function valuedAction(locator: PlaywrightLocatorLike, action: "fill" | "select" | "press", value: string): Promise<void>`、`async function plainAction(locator: PlaywrightLocatorLike, action: "click" | "rightclick" | "dblclick" | "check" | "uncheck" | "hover"): Promise<void>`（`rightclick` → `locator.click({ button: "right" })`，其余走同名方法，无参）。
- `actStep` 头注释「act 六动作映射」改「act 十一动作映射」，补 drag 一句。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。
Expected: 1 个文件，99 条全绿（93 + 6）；审阅修复轮补三条钉子后 102（见本任务开头的执行期勘正）。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `plainAction` 里 `rightclick` 也走 `locator.click()` → 第 1 条红。
- `resolveDragPair` 里目标改用 `resolveLocator`（抛错而非置 `targetMissing`）→ 「拖拽目标定位链未命中」那条红（文案变回「定位链未命中」）。
- 把窗尽统一抛「定位链未命中」→ 同一条红；统一抛「拖拽目标定位链未命中」→ 「源也未命中」那条红。
- 把 drag 分支改成忽略 `frames`（在主 frame 上解析）→ 「act drag 带 frames：源与目标都在该 frame 内解析」红。

Run: `npm run typecheck && npm run lint`，Expected: 0 错误（`uitest-tools.test.ts` 的替身若漏补四个方法，typecheck 会在这里报出来）。

- [ ] **Step 6: 提交**

```bash
git add packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "feat(uitest): PA 批4a Task 2——驱动补五个 act 动作与拖拽对解析，轮询解析抽 pollResolve" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: E2E 路径 P 之一——拖拽 / 双击 / 右键 / 勾选幂等 / 框内拖拽（含夹具）

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（`runPathORef` 之后、路径 G 之前加「路径 P」一节；`main` 里 `runPathO` 之后注册；文件头注释同步三处——批次清单、「十五条路径」→「十六条路径」、路径清单加「路径 P」一项）
- Test: 同文件（桌面 E2E 40 → 44）

**Interfaces:**
- Consumes: Task 1 的步骤形态、Task 2 的驱动；既有 `CoreModule`、`startPageServer(getHtml)`、`htmlPage(body)`、`css(selector)`、`frameLevel(selector)`、`fail(label, detail)`、`pass(label, detail)`。
- Produces（Task 5、Task 7 复用）:
  - `type StepRun = Awaited<ReturnType<CoreModule["runTestSteps"]>>;`
  - `function expectStepsPassed(run: StepRun, label: string, what: string): void`
  - `function expectPathP(label: string, what: string, ok: boolean, actual: unknown): void`——不成立即 `fail(label, \`期望${what}，实为：${JSON.stringify(actual)}\`)`。
  - （`waitUntil` / `mainScrollY` / `frameScrollY` 三个助手原列在这里，执行期勘正挪到 Task 5。）
  - `async function startActionServers(): Promise<{ originA: string; close(): Promise<void> }>`——七个路由 `/actions`、`/scroller`、`/scroller2`、`/dnd`、`/dnd-inner`、`/late`、`/late-inner`（后两个本任务只建夹具不加场景）。
  - `async function runPathP(browser: Browser, core: CoreModule, assertUrl: (url: string) => string | null): Promise<void>`。

> **执行期勘正（2026-12-12，控制器裁定）**：①`waitUntil` / `mainScrollY` / `frameScrollY` 三个助手与 `FrameLocator` import 挪到 Task 5——本任务的场景不用它们，桌面 eslint 的 `no-unused-vars` 是 error 级；②「拖拽目标缺失」场景不带 `timeoutMs`：带显式 `timeoutMs` 的 act 步在真跑里，驱动的窗尽拒绝与 runner 的同界定时器（`runner.ts` 的 act 分支走 `limit`，没有宽限）同刻到期，detail 被「步骤超时（Nms）」抢先——这是 `main` 上就有的存量行为（actStep 本就按 `step.timeoutMs ?? ACT_LOCATOR_TIMEOUT_MS` 轮询），不在本批改 runner，记入复杂度预算台账；场景改为证「等满缺省 10 秒定位窗才拒绝 + 文案指名目标」，步骤窗本身由 Task 2 的单测钉；③E2E 抛错即停，合并变异跑只能看到排在前面的那条红——Step 3 改成一次合并跑加三次单变异跑。

- [ ] **Step 1: 写夹具与场景**

E2E 文件里 `runPathORef` 之后、路径 G 之前加下面一节（import 不动）。

```ts
// —— 路径 P：PA 批 4a 动作面 ——

type StepRun = Awaited<ReturnType<CoreModule["runTestSteps"]>>;

/** 路径 P 的通用断言：整跑与每一步都得 passed，否则带未通过步的 detail 红 */
function expectStepsPassed(run: StepRun, label: string, what: string): void {
  const bad = run.outcomes.filter((outcome) => outcome.status !== "passed");
  if (run.status !== "passed" || bad.length > 0) {
    fail(label, `期望${what}，实为 status=${run.status}；未通过的步：${JSON.stringify(bad)}`);
  }
}

/** 路径 P 的场景内断言：不成立即红，detail 带实际值 */
function expectPathP(label: string, what: string, ok: boolean, actual: unknown): void {
  if (!ok) {
    fail(label, `期望${what}，实为：${JSON.stringify(actual)}`);
  }
}

/** 拖拽组（三处同形）：可拖拽的「条目」按钮 + 「回收站」按钮 + 标记 #log；
 *  drop 把标记写成 mark。两端都用 button——快照里带 ref、能折成 role 定位 */
const dndGroup = (mark: string): string =>
  '<button id="item" draggable="true" style="width:120px;height:40px">条目</button>' +
  '<button id="bin" style="width:160px;height:40px">回收站</button>' +
  '<span id="log">未拖</span>' +
  "<script>const item=document.getElementById('item');const bin=document.getElementById('bin');" +
  "item.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain','item');});" +
  "bin.addEventListener('dragover',e=>{e.preventDefault();});" +
  "bin.addEventListener('drop',e=>{e.preventDefault();document.getElementById('log').textContent='" +
  mark +
  "';});</script>";

const ACTION_PAGE = htmlPage(
  '<div id="head" style="height:100px;background:#eee">页头</div>' +
    dndGroup("dropped") +
    '<button id="dbl" style="width:120px;height:40px">双击我</button>' +
    '<button id="rc" oncontextmenu="this.textContent=\'右键已点\';return false" style="width:120px;height:40px">右键我</button>' +
    '<label><input type="checkbox" id="cb"> 勾选</label>' +
    '<iframe id="outer" style="width:300px;height:300px" src="/scroller"></iframe>' +
    '<div style="height:2400px"></div>' +
    "<script>document.getElementById('dbl').addEventListener('dblclick',()=>{document.getElementById('dbl').textContent='双击已触发';});</script>",
);
/** 框内滚动夹具：/scroller 顶部是 #top-anchor（hover 它不产生滚动——滚轮
 *  的位移全部落在这个 frame 上）、其下嵌 #nested → /scroller2、底部是
 *  #anchor；/scroller2 顶部是 #anchor */
const SCROLLER_PAGE = htmlPage(
  '<div id="top-anchor" style="height:20px">顶部锚点</div>' +
    '<div style="height:80px"></div>' +
    '<iframe id="nested" style="width:200px;height:150px" src="/scroller2"></iframe>' +
    '<div style="height:3000px"></div>' +
    '<div id="anchor" style="height:20px">锚点</div>',
);
const SCROLLER_INNER_PAGE = htmlPage(
  '<div id="anchor" style="height:20px">锚点</div><div style="height:3000px"></div>',
);
const DND_PAGE = htmlPage(
  dndGroup("dropped:top") +
    '<iframe id="outer" style="width:600px;height:300px" src="/dnd-inner"></iframe>',
);
const DND_INNER_PAGE = htmlPage(dndGroup("dropped:inner"));
/** 晚到的 frame：页面脚本跑起来 1500ms 后才插入 #late——goto 的 500ms 稳定
 *  窗盖不住它，紧随其后解析定位的步骤必然先撞上「frame 还没出现」 */
const LATE_PAGE = htmlPage(
  '<div id="host"></div>' +
    "<script>setTimeout(()=>{const f=document.createElement('iframe');f.id='late';f.src='/late-inner';document.getElementById('host').appendChild(f);},1500);</script>",
);
const LATE_INNER_PAGE = htmlPage('<div id="late-text">晚到的框内文本</div>');

/** 路径 P 夹具服务（单 origin，frame 同源；跨站 frame 的执行面已由路径 O
 *  覆盖） */
async function startActionServers(): Promise<{
  originA: string;
  close(): Promise<void>;
}> {
  const pages: Record<string, string> = {
    "/actions": ACTION_PAGE,
    "/scroller": SCROLLER_PAGE,
    "/scroller2": SCROLLER_INNER_PAGE,
    "/dnd": DND_PAGE,
    "/dnd-inner": DND_INNER_PAGE,
    "/late": LATE_PAGE,
    "/late-inner": LATE_INNER_PAGE,
  };
  const server = await startPageServer((url) => pages[url.split("?")[0]] ?? htmlPage("x"));
  return {
    originA: `http://127.0.0.1:${server.port}`,
    close: () => server.close(),
  };
}
```

场景函数（与上面同一节；断言锚文案逐字用）：

```ts
async function runPathPActions(
  page: Page,
  core: CoreModule,
  originA: string,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const label = "路径P 拖拽/双击/右键";
  const run = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      { kind: "goto", url: `${originA}/actions` },
      {
        kind: "act",
        action: "drag",
        locators: [css("#item")],
        to: [css("#bin")],
      },
      { kind: "act", action: "dblclick", locators: [css("#dbl")] },
      { kind: "act", action: "rightclick", locators: [css("#rc")] },
      { kind: "expect", matcher: "text", locators: [css("#log")], args: { text: "dropped" } },
      { kind: "expect", matcher: "text", locators: [css("#dbl")], args: { text: "双击已触发" } },
      { kind: "expect", matcher: "text", locators: [css("#rc")], args: { text: "右键已点" } },
    ],
    { assertUrl },
  );
  expectStepsPassed(run, label, "七步全 passed");
  pass(label, "HTML5 拖放、双击、右键三个标记只有对应事件才会出现（普通 click 拿不到）");
}

/** 勾选 / 取消勾选幂等：两次 check、两次 uncheck 之后状态仍是预期值 */
async function runPathPCheck(page: Page, core: CoreModule, originA: string, assertUrl: (url: string) => string | null): Promise<void> {
  const label = "路径P 勾选幂等";
  const run = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      { kind: "goto", url: `${originA}/actions` },
      { kind: "act", action: "check", locators: [css("#cb")] },
      { kind: "act", action: "check", locators: [css("#cb")] },
      { kind: "expect", matcher: "checked", locators: [css("#cb")], args: {} },
      { kind: "act", action: "uncheck", locators: [css("#cb")] },
      { kind: "act", action: "uncheck", locators: [css("#cb")] },
      { kind: "expect", matcher: "checked", locators: [css("#cb")], args: {}, not: true },
    ],
    { assertUrl },
  );
  expectStepsPassed(run, label, "七步全 passed");
  pass(label, "check / uncheck 各连做两次仍落在目标态（映射成 click 会翻回去）");
}

/** 源在、目标不在：等满缺省定位窗才拒绝，窗尽文案指名是拖拽目标没找到。
 *  步骤不带 timeoutMs——带显式 timeoutMs 时驱动的窗尽拒绝与 runner 的同界
 *  限时同刻到期，文案被「步骤超时」抢先（存量行为，见复杂度预算台账） */
async function runPathPDragMiss(page: Page, core: CoreModule, originA: string, assertUrl: (url: string) => string | null): Promise<void> {
  const label = "路径P 拖拽目标缺失";
  const startedAt = Date.now();
  const run = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      { kind: "goto", url: `${originA}/actions` },
      {
        kind: "act",
        action: "drag",
        locators: [css("#item")],
        to: [css("#nope")],
      },
    ],
    { assertUrl },
  );
  const outcome = run.outcomes[1];
  expectPathP(label, "整跑 failed、拖拽步 failed", run.status === "failed" && outcome?.status === "failed", JSON.stringify(outcome ?? null));
  expectPathP(label, "detail 指名是拖拽目标未命中", (outcome?.detail ?? "").startsWith("拖拽目标定位链未命中"), outcome?.detail);
  const elapsed = Date.now() - startedAt;
  expectPathP(
    label,
    "等满缺省 10 秒定位窗才拒绝（不是立刻失败，也不是拖到 runner 的 30 秒限时）",
    elapsed >= 9_000 && elapsed < 30_000,
    elapsed,
  );
  pass(label, "源在、目标不在：等满缺省 10 秒定位窗才拒绝，窗尽文案指名「拖拽目标定位链未命中」");
}

async function runPathPFrameDrag(page: Page, core: CoreModule, originA: string, assertUrl: (url: string) => string | null): Promise<void> {
  const label = "路径P 框内拖拽";
  const run = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      { kind: "goto", url: `${originA}/dnd` },
      {
        kind: "act",
        action: "drag",
        locators: [css("#item")],
        to: [css("#bin")],
        frames: [frameLevel("#outer")],
      },
      {
        kind: "expect",
        matcher: "text",
        locators: [css("#log")],
        frames: [frameLevel("#outer")],
        args: { text: "dropped:inner" },
      },
    ],
    { assertUrl },
  );
  expectStepsPassed(run, label, "三步全 passed");
  const topLog = await page.locator("#log").innerText();
  expectPathP(label, "顶层同 id 的诱饵没被拖", topLog === "未拖", topLog);
  pass(label, "源与目标在同一个 frame 内解析（#outer → /dnd-inner）；顶层同 id 的 #item / #bin / #log 原样未动");
}

/** 路径 P 入口（PA 批 4a，spec §15）：自起夹具与独立 context（显式视口
 *  1280×720——滚动场景的位置读数依赖视口） */
async function runPathP(browser: Browser, core: CoreModule, assertUrl: (url: string) => string | null): Promise<void> {
  const servers = await startActionServers();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  try {
    const page = await context.newPage();
    await runPathPActions(page, core, servers.originA, assertUrl);
    await runPathPCheck(page, core, servers.originA, assertUrl);
    await runPathPDragMiss(page, core, servers.originA, assertUrl);
    await runPathPFrameDrag(page, core, servers.originA, assertUrl);
  } finally {
    await context.close();
    await servers.close();
  }
}
```

`main` 的路径注册段（现 :6179 `await runPathO(browser, core, assertUrl);` 之后）加：

```ts
    // ⑱ 路径 P：PA 批 4a 动作面——拖拽/双击/右键/勾选幂等/框内拖拽/拖拽
    // 目标缺失（Task 5 追加 frame 内滚动与定位轮询窗五场景）
    await runPathP(browser, core, assertUrl);
```

- [ ] **Step 2: 跑 E2E 确认绿、计数对**

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'; echo "$out" | grep -a -E '^  (PASS|FAIL)' | grep -a '路径P'`
Expected: `exit=0`；PASS 44（40 + 4）；列出四条路径 P 的 PASS 行（「拖拽目标缺失」要等满 10 秒定位窗，整跑比此前多约 10 秒）。

- [ ] **Step 3: 变异验证（一次合并跑 + 三次单变异跑，结果写进报告）**

E2E 抛错即停——合并变异跑只会看到排在前面的那条红，后面的场景不再执行。所以：

1. **合并跑**：把 Task 2 的实现临时改错四处——`plainAction` 的 `rightclick` 走 `locator.click()`；`check` / `uncheck` 走 `locator.click()`；drag 分支改成 `source.click()`；`rejectDragMiss` 无条件抛「定位链未命中」。Run: 同 Step 2。Expected: `exit=1`、PASS 40（路径 P 一条不剩），其余 40 条照旧，红在「路径P 拖拽/双击/右键」。
2. **三次单变异跑**（每次只留一处变异，Run 同 Step 2，取各自的红 detail）：①`check` / `uncheck` 走 `locator.click()` → 红在「路径P 勾选幂等」；②`rejectDragMiss` 无条件抛「定位链未命中」→ 红在「路径P 拖拽目标缺失」；③drag 分支忽略 `step.frames`（按 `{ ...step, frames: undefined }` 解析拖拽对）→ 红在「路径P 框内拖拽」。前一条场景照常 PASS 的行也记进报告。

还原用反向 Edit；`git diff --stat -- packages/` 输出为空即证明驱动回到原样。

- [ ] **Step 4: 类型检查与 lint**

Run: `npm run typecheck && npm run lint`，Expected: 0 错误。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): PA 批4a Task 3——E2E 路径 P 之一：拖拽/双击/右键/勾选幂等/框内拖拽与夹具" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: core 驱动——定位轮询窗（P2-5）与 frame 内滚动（P2-6）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`（`ACT_LOCATOR_TIMEOUT_MS` 之后加 `CAPTURE_LOCATOR_TIMEOUT_MS`；`extractStep`；`scrollStep`；`captureAria`；`makePlaywrightDriver` 里的 `locatorScreenshot`）
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`（102 → 110；改写「ariaSnapshot({ frames })：frame 未命中」那一条既有用例）

**Interfaces:**
- Consumes: Task 2 的 `pollResolve`、`resolveWithWindow`、`scrollStep`。
- Produces: `export const CAPTURE_LOCATOR_TIMEOUT_MS = 2_000;`（带 frames 的失败步补捕等 frame 的窗）。

> **执行期勘正（2026-12-12，控制器裁定）**：①两条补捕用例的用例体要给替身页挂 `ariaSnapshot` 面——驱动只在 `page.ariaSnapshot !== undefined` 时才接线该方法，`makeMockPage()` 不带该面，照原稿写即使实现完成也红在 `TypeError`（下面的代码块已改）；②scroll 用例加一条顺序断言——原稿只钉了 hover 调过与 wheel 的入参，调换先后的变异体照样全绿；③「frames 非空」谓词抽 `hasFrames`；④行为观察（不处理、记台账）：这三处的窗长固定为 `ACT_LOCATOR_TIMEOUT_MS`、不随步骤的 `timeoutMs` 收窄——步骤显式设了小于 10 秒的 `timeoutMs` 时，runner 的同界定时器先到，失败文案是「步骤超时（Nms）」而不是「定位链未命中」（与 act 步同一类存量竞态）；定位链自身抛错（如非法选择器）以前立刻带原始文案失败，现在被窗当作未命中、窗尽报「定位链未命中」（与 act / expect 的既有口径一致）。

- [ ] **Step 1: 写失败的测试**

`describe("frame 作用域（PA2 批 2）")` 里追加六条（import 补 `CAPTURE_LOCATOR_TIMEOUT_MS`）：

```ts
  it("extract 带 frames：frame 窗内晚出现——前几轮未命中后出现，照常取内层文本", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    inner.loc.css.innerText.mockResolvedValue("框内文本");
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const running = makePlaywrightDriver(top.page).extract({
      kind: "extract",
      name: "t",
      schemaHint: "string",
      locators: [{ by: "css", selector: "#t" }],
      frames: level,
    });
    await vi.advanceTimersByTimeAsync(250);
    await expect(running).resolves.toBe("框内文本");
    expect(top.loc.css.count.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("extract 带 frames：缺省 10 秒窗内持续轮询、窗尽才抛「定位链未命中」", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(top.page).extract({
      kind: "extract",
      name: "t",
      schemaHint: "string",
      locators: [{ by: "css", selector: "#t" }],
      frames: level,
    });
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(ACT_LOCATOR_TIMEOUT_MS - 1_000);
    expect(top.loc.css.count.mock.calls.length).toBeGreaterThan(50);
    await vi.advanceTimersByTimeAsync(1_100);
    await rejection;
  });

  it("extract 带 frames：路径永久性错误（某层命中 2 个）→ 首轮即拒绝，不消耗轮询窗", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(2);
    const running = makePlaywrightDriver(top.page).extract({
      kind: "extract",
      name: "t",
      schemaHint: "string",
      locators: [{ by: "css", selector: "#t" }],
      frames: level,
    });
    await expect(running).rejects.toThrow("frame 路径第 1 层命中 2 个元素");
    expect(top.loc.css.count.mock.calls.length).toBeLessThan(5);
  });

  it("locatorScreenshot(chain, frames)：frame 窗内晚出现后照常截图；始终不出现则窗尽拒绝", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    const el = Buffer.from("fake-el-png");
    Object.assign(inner.loc.css, { screenshot: vi.fn(async () => el) });
    const driver = makePlaywrightDriver(top.page);
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const chain = [{ by: "css" as const, selector: "#btn" }];
    const running = driver.locatorScreenshot!(chain, level);
    await vi.advanceTimersByTimeAsync(250);
    await expect(running).resolves.toBe(el);
    top.loc.css.count.mockResolvedValue(0);
    const rejection = expect(
      driver.locatorScreenshot!(chain, level),
    ).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(ACT_LOCATOR_TIMEOUT_MS + 200);
    await rejection;
  });

  it("ariaSnapshot({ frames })：frame 窗内晚出现——补捕到框内快照", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    // 替身页须挂 ariaSnapshot 面——驱动只在 page 有该面时才接线（EN11）
    const page: PlaywrightPageLike = top.page;
    page.ariaSnapshot = vi.fn(async () => "主页面快照");
    const bodyAria = vi.fn(async () => '- button "框内按钮"');
    Object.assign(inner.loc.body, { ariaSnapshot: bodyAria });
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const running = makePlaywrightDriver(page).ariaSnapshot!({ frames: level });
    await vi.advanceTimersByTimeAsync(250);
    await expect(running).resolves.toBe('- button "框内按钮"');
    expect(bodyAria).toHaveBeenCalledWith({ timeout: 5000 });
  });

  it("act scroll 带 frames：先 hover 框内目标再滚轮（滚轮落在该 frame 内指针处）", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    await makePlaywrightDriver(top.page).act({
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "#list" }],
      frames: level,
      value: "300",
    });
    expect(inner.loc.css.hover).toHaveBeenCalledTimes(1);
    // 先 hover 后滚轮：调换先后时滚轮落在主文档上——钉住调用顺序
    expect(inner.loc.css.hover.mock.invocationCallOrder[0]).toBeLessThan(
      top.page.mouse.wheel.mock.invocationCallOrder[0] ?? Number.NaN,
    );
    expect(top.page.mouse.wheel).toHaveBeenCalledWith(0, 300);
    expect(top.loc.css.hover).not.toHaveBeenCalled();
  });
```

把「ariaSnapshot({ frames })：frame 未命中 → 拒绝「定位链未命中」（runner 侧降级 undefined）」那条既有用例（现 `:2012`）整条改写成（改名、改断言）：

```ts
  it("ariaSnapshot({ frames })：frame 窗内始终未出现 → 2 秒补捕窗尽才拒绝「定位链未命中」（窗内持续轮询）", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    // 替身页须挂 ariaSnapshot 面——驱动只在 page 有该面时才接线（EN11）
    const page: PlaywrightPageLike = top.page;
    page.ariaSnapshot = vi.fn(async () => "主页面快照");
    top.loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).ariaSnapshot!({ frames: level });
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(CAPTURE_LOCATOR_TIMEOUT_MS - 500);
    expect(top.loc.css.count.mock.calls.length).toBeGreaterThan(5);
    await vi.advanceTimersByTimeAsync(600);
    await rejection;
    expect(page.ariaSnapshot).not.toHaveBeenCalled();
  });
```

`describe("makePlaywrightDriver")` 里追加两条：

```ts
  it("extract 定位链未命中：与 act 同语义等待——缺省 10 秒窗内持续轮询，窗尽才抛「定位链未命中」", async () => {
    const { page, loc } = makeMockPage();
    loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).extract({
      kind: "extract",
      name: "t",
      schemaHint: "string",
      locators: [{ by: "css", selector: "#none" }],
    });
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(ACT_LOCATOR_TIMEOUT_MS - 1_000);
    expect(loc.css.count.mock.calls.length).toBeGreaterThan(50);
    await vi.advanceTimersByTimeAsync(1_100);
    await rejection;
  });

  it("act scroll 不带 frames：不 hover，直接滚轮（与此前逐字一致）", async () => {
    const { page, loc } = makeMockPage();
    await makePlaywrightDriver(page).act({
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "#list" }],
    });
    expect(loc.css.hover).not.toHaveBeenCalled();
    expect(page.mouse.wheel).toHaveBeenCalledWith(0, 400);
  });
```

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts`
Expected: 1 个文件，110 条里 7 条红（即时失败的几条：extract 晚出现、extract 主 frame 持续轮询、`locatorScreenshot` 晚出现、补捕晚出现、补捕窗尽、两条 scroll 的 hover 断言）；「路径永久性错误」与「不带 frames 的 scroll」两条是守护用例，本任务跑即绿。

- [ ] **Step 3: 实现**

- `export const CAPTURE_LOCATOR_TIMEOUT_MS = 2_000;`（注释：带 frames 的失败步补捕等 frame 的窗——补捕在失败之后跑，窗短一些免得拖长收尾；永久性错误仍即时）。
- `extractStep`：`const locator = await resolveWithWindow(page, step.frames, chainOrBody(step.locators), ACT_LOCATOR_TIMEOUT_MS);`，头注释补一句 PA 批 4a。
- `locatorScreenshot`：`const locator = await resolveWithWindow(page, frames, chain, ACT_LOCATOR_TIMEOUT_MS);`。
- `captureAria` 带 frames 的分支：`const locator = await resolveWithWindow(page, frames, BODY_CHAIN, CAPTURE_LOCATOR_TIMEOUT_MS);`；头注释同步。
- 「frames 非空」的判断在 `scrollStep` 与 `captureAria` 各出现一次（一正一反）——抽一个模块私有的 `hasFrames(frames): boolean`，两处都用它。
- `scrollStep`（Task 2 抽出的函数）改成：带非空 `frames` 时先 `await locator.hover()`，再 `page.mouse.wheel(0, dy)`（`dy` 的解析与此前一致：`Number(step.value || 400)`，非有限数兜底 400）；不带 `frames` 不 hover。

```ts
/** act scroll（PA 批 4a 进 frame）：带 frames（非空）时先 hover 框内目标把
 *  指针移进该 frame，滚轮落在 frame 内指针处的滚动容器；不带 frames 不
 *  hover——滚轮落在指针原先所在的文档，调用形状与此前逐字一致 */
async function scrollStep(
  page: PlaywrightPageLike,
  locator: PlaywrightLocatorLike,
  step: SingleTargetStep,
): Promise<void> {
  if (hasFrames(step.frames)) {
    await locator.hover();
  }
  const dyRaw = Number(step.value || 400);
  await page.mouse.wheel(0, Number.isFinite(dyRaw) ? dyRaw : 400);
}
```

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。
Expected: 1 个文件，110 条全绿。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `extractStep` 改回单次 `resolveInScope` → 「extract 带 frames：frame 窗内晚出现」红。
- `locatorScreenshot` 改回单次解析 → 对应那条红。
- `captureAria` 改回单次解析 → 「补捕到框内快照」红。
- `scrollStep` 去掉 hover → 「先 hover 框内目标再滚轮」红。
- `scrollStep` 调换先后（先 wheel 后 hover）→ 「先 hover 框内目标再滚轮」红（顺序断言）。
- `scrollStep` 改成不带 frames 也 hover → 「act scroll 不带 frames：不 hover」红。

- [ ] **Step 6: 类型检查、lint 与全量**

Run: `npm run test:packages`，Expected: 43 个文件、717 条全绿（691 + Task 1 的 9 + Task 2 的 9 + 本任务的 8）。
Run: `npm run typecheck && npm run lint`，Expected: 0 错误。

- [ ] **Step 7: 提交**

```bash
git add packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts
git commit -m "feat(uitest): PA 批4a Task 4——取值/元素级截图/补捕补定位轮询窗（P2-5），带 frames 的 scroll 滚在 frame 内（P2-6）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: E2E 路径 P 之二——frame 内滚动与定位轮询窗

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（import 的 `playwright-core` 类型补 `FrameLocator`；路径 P 一节加 `waitUntil` / `mainScrollY` / `frameScrollY` 三个助手与两个场景函数；`runPathP` 里加两行调用；文件头「路径 P」条目扩写）
- Test: 同文件（桌面 E2E 44 → 49）

**Interfaces:**
- Consumes: Task 3 的夹具与助手（`startActionServers`、`expectStepsPassed`、`expectPathP`、`PathPScene`、`runPathPSteps`、`runPathP`）；Task 4 的驱动改动。
- Produces:
  - `async function waitUntil(cond: () => Promise<boolean>, timeoutMs: number, label: string, what: string): Promise<void>`——25ms 节拍，超时 `fail`。
  - `const frameScrollY = (frame: FrameLocator): Promise<number>`、`const mainScrollY = (page: Page): Promise<number>`。（三个助手原列在 Task 3，执行期勘正挪到本任务。）
  - `async function runPathPFrameScroll(scene: PathPScene): Promise<void>`——「路径P frame 内滚动（一层）」「路径P frame 内滚动（两层）」两条 PASS。
  - `async function runPathPLateFrame(scene: PathPScene): Promise<void>`——「路径P 晚到的 frame：extract 等窗取到值」「路径P 晚到的 frame：元素级截图等窗」「路径P 晚到的 frame：失败步补捕等到框内快照」三条 PASS。

- [ ] **Step 1: 写场景**

> **执行期勘正（2026-12-12，Task 3 修复轮之后的形状）**：场景函数只收一个入参对象 `scene: PathPScene`（`{ page, core, originA, assertUrl }`，Task 3 定稿）；跑步骤用 `runPathPSteps(scene, steps)`（`makePlaywrightDriver` + `runTestSteps` + `assertUrl` 只在这一处接线）；步骤表提成按 `originA` 取参的构建函数 `xxxSteps(originA): UitestStep[]`（步骤多的提成常量、构建函数只拼 goto——照 `ACTION_BODY_STEPS` + `actionSteps`）；路径 P 一节**每个新函数不超过 20 行**（prettier 之后，签名行到右花括号）。下面代码块里的四参签名与 `core.runTestSteps(core.makePlaywrightDriver(page), …, { assertUrl })` 直调照这个形状改写（`page` / `core` / `originA` / `assertUrl` 改从 `scene` 取），`runPathP` 里的调用是 `await runPathPFrameScroll(scene)`。两个场景函数体量大，拆成不超过 20 行的小函数；label、断言锚文案、pass 文案、步骤内容逐字不变。
>
> **执行期勘正二（2026-12-12，实现者回报后）**：⑤失败步补捕场景的 `expect visible` 步带必填的 `args: {}`（`UitestStep` 的 expect 变体里 `args` 必填，原稿漏了，下面的代码块已补）；⑥`runPathP` 入口改成场景表——`const PATH_P_SCENES = [runPathPActions, runPathPCheck, runPathPDragMiss, runPathPFrameDrag, runPathPFrameScroll, runPathPLateFrame]`，循环调用，入口保持在 20 行内（加两行直调会到 21 行）。

> **执行期勘正三（2026-12-12，审阅修复轮后的终态）**：①一层 / 两层滚动场景在「等到位」之后各补一条精确位移断言（`=== 300` / `=== 250`）——原稿只有下界，驱动把 `value` 丢成缺省 400 时照样绿；②`expectLateShot` 复用既有的 `isPng`，不再手写 PNG 魔数比较；③两层场景的头注释写明成立前提（没有对照组，起跑时指针位置继承自一层场景，靠被测的 hover 才进内层框）；④路径 G 的 `waitForCondition` 改成一行委托 `waitUntil`（同一个限时轮询循环此前写了两份）。下面代码块里相应位置照这个终态读。

路径 P 一节里（`runPathP` 之前）先加三个助手（import 的 `playwright-core` 类型补 `FrameLocator`），再加两个场景函数：

```ts
/** 限时轮询等异步条件成立——mouse.wheel 返回的瞬间读 scrollY 可能还是旧值
 *  （实测约一帧后才更新），位置类断言一律先等条件 */
async function waitUntil(
  cond: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
  what: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await cond()) return;
    if (Date.now() > deadline) {
      fail(label, `${what}（${timeoutMs}ms 内未达成）`);
    }
    await new Promise((tick) => setTimeout(tick, 25));
  }
}

const mainScrollY = (page: Page): Promise<number> =>
  page.evaluate(() => window.scrollY);
/** contentFrame() 给的是 FrameLocator（没有 evaluate）——经该 frame 里的
 *  元素求值 */
const frameScrollY = (frame: FrameLocator): Promise<number> =>
  frame.locator("body").evaluate(() => window.scrollY);

/** frame 内滚动两层场景（PA 批 4a，台账 P2-6）：先取证「指针停在主页面上时
 *  滚轮滚的是主页面」，再经 runner 验证带 frames 的 scroll 滚在该 frame
 *  内、主页面与外层不动。runner 不要求首步是 goto——滚动步直接在当前页上跑 */
async function runPathPFrameScroll(
  page: Page,
  core: CoreModule,
  originA: string,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const outer = () => page.locator("#outer").contentFrame();
  const nested = () => outer().locator("#nested").contentFrame();
  const loaded = () =>
    waitUntil(
      async () =>
        (await outer().locator("#top-anchor").count()) === 1 &&
        (await nested().locator("#anchor").count()) === 1,
      3000,
      "路径P frame 内滚动",
      "两层 frame 加载完成",
    );

  // 一层：先取证，再被测
  const one = "路径P frame 内滚动（一层）";
  await page.goto(`${originA}/actions`);
  // 指针位置跨导航保留——显式移到主页面的 #head 上
  await page.mouse.move(640, 10);
  await page.mouse.wheel(0, 300);
  await waitUntil(
    async () => (await mainScrollY(page)) >= 300,
    2000,
    one,
    "指针在主页面上时滚轮滚主页面（对照组）",
  );
  await page.goto(`${originA}/actions`);
  await loaded();
  const mainBefore = await mainScrollY(page);
  const runOne = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      {
        kind: "act",
        action: "scroll",
        locators: [css("#top-anchor")],
        frames: [frameLevel("#outer")],
        value: "300",
      },
    ],
    { assertUrl },
  );
  expectStepsPassed(runOne, one, "带 frames 的 scroll 步 passed");
  await waitUntil(
    async () => (await frameScrollY(outer())) >= 300,
    2000,
    one,
    "滚轮落在外层框内",
  );
  expectPathP(one, "主页面没被滚", (await mainScrollY(page)) === mainBefore, await mainScrollY(page));
  pass(one, "指针原本停在主页面上；hover 框内 #top-anchor 后滚轮滚的是外层框（300），主页面不动");

  // 两层
  const two = "路径P frame 内滚动（两层）";
  await page.goto(`${originA}/actions`);
  await loaded();
  const mainBeforeTwo = await mainScrollY(page);
  const runTwo = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      {
        kind: "act",
        action: "scroll",
        locators: [css("#anchor")],
        frames: [frameLevel("#outer"), frameLevel("#nested")],
        value: "250",
      },
    ],
    { assertUrl },
  );
  expectStepsPassed(runTwo, two, "两层 frames 的 scroll 步 passed");
  await waitUntil(
    async () => (await frameScrollY(nested())) >= 250,
    2000,
    two,
    "滚轮落在内层框内",
  );
  expectPathP(
    two,
    "外层框与主页面没被滚",
    (await frameScrollY(outer())) === 0 && (await mainScrollY(page)) === mainBeforeTwo,
    [await frameScrollY(outer()), await mainScrollY(page)],
  );
  pass(two, "两层 frames：hover 内层框 #anchor 后滚轮滚的是内层框（250），外层与主页面不动");
}

/** 晚到的 frame 三场景（PA 批 4a，台账 P2-5）：取值 / 元素级截图 / 失败步
 *  补捕在 frame 路径「还没出现」时等窗，而不是立即失败 */
async function runPathPLateFrame(
  page: Page,
  core: CoreModule,
  originA: string,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  // 取值
  const extractLabel = "路径P 晚到的 frame：extract 等窗取到值";
  const startedAt = Date.now();
  const run = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      { kind: "goto", url: `${originA}/late` },
      {
        kind: "extract",
        name: "lateText",
        schemaHint: "string",
        locators: [css("#late-text")],
        frames: [frameLevel("#late")],
      },
    ],
    { assertUrl },
  );
  expectStepsPassed(run, extractLabel, "两步全 passed（改前第 2 步即时失败「定位链未命中」）");
  expectPathP(
    extractLabel,
    "取到框内文本",
    run.outcomes[1]?.extractValue === "晚到的框内文本",
    run.outcomes[1]?.extractValue,
  );
  expectPathP(
    extractLabel,
    "整跑耗时 ≥ 1400ms（frame 由页面脚本 1500ms 后才插入，实测约 1860ms）",
    Date.now() - startedAt >= 1400,
    Date.now() - startedAt,
  );
  pass(extractLabel, "goto 的 500ms 稳定窗过去时 frame 还没插入——取值在窗内等到它并取到值");

  // 元素级截图：驱动的直接抛错转成场景断言（别让异常冲出场景函数）
  const shotLabel = "路径P 晚到的 frame：元素级截图等窗";
  await page.goto(`${originA}/late`);
  const shotAt = Date.now();
  let png: Buffer | undefined;
  let shotError: unknown;
  try {
    png = await core
      .makePlaywrightDriver(page)
      .locatorScreenshot!([css("#late-text")], [frameLevel("#late")]);
  } catch (cause) {
    shotError = cause;
  }
  expectPathP(
    shotLabel,
    "拿到元素级截图（不抛错）",
    png !== undefined,
    shotError instanceof Error ? shotError.message : shotError,
  );
  expectPathP(
    shotLabel,
    "PNG 文件头 89504e47",
    png?.subarray(0, 4).toString("hex") === "89504e47",
    png?.subarray(0, 8).toString("hex"),
  );
  expectPathP(shotLabel, "等到 frame 出现才截（≥ 1200ms）", Date.now() - shotAt >= 1200, Date.now() - shotAt);
  pass(shotLabel, "goto 一返回就请求元素级截图——在窗内等到框内元素后截到 PNG");

  // 失败步补捕
  const ariaLabel = "路径P 晚到的 frame：失败步补捕等到框内快照";
  const ariaRun = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      { kind: "goto", url: `${originA}/late` },
      {
        kind: "expect",
        matcher: "visible",
        locators: [css("#late-text")],
        frames: [frameLevel("#late")],
        args: {},
        timeoutMs: 300,
      },
    ],
    { assertUrl },
  );
  expectPathP(
    ariaLabel,
    "断言步 failed（300ms 窗内 frame 还没出现）",
    ariaRun.status === "failed" && ariaRun.outcomes[1]?.status === "failed",
    ariaRun.outcomes[1]?.status,
  );
  const captured = ariaRun.outcomes[1]?.ariaSnapshot ?? "";
  expectPathP(ariaLabel, "补捕的快照来自框内", captured.includes("晚到的框内文本"), captured.slice(0, 200));
  pass(ariaLabel, "断言步 300ms 即失败，随后的补捕在 2 秒窗内等到 frame——快照含框内文案（改前降级为无快照）");
}
```

`runPathP` 里 `runPathPFrameDrag` 之后加两行：

```ts
    await runPathPFrameScroll(page, core, servers.originA, assertUrl);
    await runPathPLateFrame(page, core, servers.originA, assertUrl);
```

`main` 注册段的注释「（Task 5 追加 frame 内滚动与定位轮询窗五场景）」改成陈述句「frame 内滚动两层与定位轮询窗三场景」。

- [ ] **Step 2: 跑 E2E 确认绿、计数对**

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'; echo "$out" | grep -a -E '^  (PASS|FAIL)' | grep -a '路径P'`
Expected: `exit=0`；PASS 49（44 + 5）；路径 P 九条 PASS。

- [ ] **Step 3: 变异验证（一次合并跑 + 四次单变异跑，结果写进报告）**

E2E 抛错即停——合并变异跑只能看到排在前面的那条红（执行期勘正，同 Task 3）。所以：

1. **合并跑**：把 Task 4 的改动临时全部还原——`extractStep`、`locatorScreenshot`、带 frames 的 `captureAria` 改回单次解析，`scrollStep` 去掉 hover。Run: 同 Step 2。Expected: `exit=1`、PASS 44（路径 P 一条不剩），其余 40 条照旧，红在「路径P frame 内滚动（一层）」。
2. **四次单变异跑**（每次只留一处变异，Run 同 Step 2，取各自的红 detail）：①`scrollStep` 去掉 hover → 红在「路径P frame 内滚动（一层）」；②`extractStep` 改回单次解析 → 红在「路径P 晚到的 frame：extract 等窗取到值」；③`locatorScreenshot` 改回单次解析 → 红在「路径P 晚到的 frame：元素级截图等窗」；④带 frames 的 `captureAria` 改回单次解析 → 红在「路径P 晚到的 frame：失败步补捕等到框内快照」。前一条场景照常 PASS 的行也记进报告。

还原用反向 Edit；`git diff --stat -- packages/` 输出为空即证明驱动回到原样。

- [ ] **Step 4: 类型检查与 lint**

Run: `npm run typecheck && npm run lint`，Expected: 0 错误。

- [ ] **Step 5: 提交**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): PA 批4a Task 5——E2E 路径 P 之二：frame 内滚动两层与定位轮询窗三场景" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 桌面纯函数层——导出与摘要

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts:14-20`（头注释的映射清单）、`:158-184`（`actLines` 及其头注释）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts:168-176`（`actSummary`）、`:178-192`（`waitSummary` 及其头注释）
- Test: `apps/tianshu-desktop/tests/uitest/spec-export.test.ts`（40 → 43：删 Task 1 留下的中间态用例，加 4）、`display.test.ts`（10 → 14）

**Interfaces:**
- Consumes: Task 1 的步骤形态（导出入口先过 `parseStepsOrError`——drag 必带 `to`）。
- Produces:
  - 导出产物：`await <源>.dblclick(<arg>);`、`await <源>.click({ button: "right"[, timeout: N] });`（按钮与 timeout 同在一个 options 对象里——`Locator.click` 只收一个实参）、`await <源>.check(<arg>);`、`await <源>.uncheck(<arg>);`、`await <源>.dragTo(<目标><opt>);`（目标 = `locatorExpr(step.to, step.frames)`——同作用域表达式、只导首提示）；带 frames 的 scroll → `await <源>.hover();` + `await page.mouse.wheel(0, <dy>);`（不带 frames 产物不变）。
  - 摘要：drag → `<前缀>drag <源摘要> → <目标摘要>`；wait netMock → `netMock <urlPattern>[ × <times>]`、networkidle → `networkidle`（不再加 frame 前缀，也不落 selector 尾分支）。

> **执行期勘正（2026-12-12）**：Task 1 给 `actLines` 留下了 `default` 臂（五个新动作注释占位）与一条中间态用例（见 Task 1 的执行期勘正）。本任务开工时先删那条用例所在的整块 describe（「spec-export act 新动作的中间态（PA 批 4a）」，里面的 it 是「五个新动作导出为注释占位…」）——此时下面第 1、3、4 条用例会红（产物是占位注释 / 没有 hover 行）；第 2 条（drag 缺 to 不出代码）在 Step 2 就该是绿的——它钉的是 schema 经导出入口的表现，是守护用例；Step 3 把 `default` 换成显式臂后**不再保留 `default`**（恢复 switch 的穷尽性检查——枚举再扩张时 typecheck 会报出来）。
>
> **执行期勘正二（2026-12-12，审阅后）**：①`rightclick` 的导出产物原稿写成 `click({ button: "right" }, { timeout: N })`——两个实参，而 `Locator.click` 只收一个 options 对象（用户工程里 TS2554、运行时 timeout 被静默丢弃）：按钮与 timeout 并进同一个对象（上面的 Produces、测试代码与 Step 3 已改）；②display 的 drag 摘要用例去掉 `as const`（readonly 元组不可赋给 `LocatorChain`），改用 `satisfies Parameters<typeof stepSummaryText>[0]`；③netMock 摘要整体 `.trim()`；④scroll 导出用例补两条钉子——hover 行在 wheel 行之前、`frames: []` 的 scroll 只出 wheel 行；⑤`spec-export.test.ts` 的文件头注释同步（仍写着「act 六动作」、没列新 describe）。

- [ ] **Step 1: 写失败的测试**

`spec-export.test.ts` 文件末尾追加（`buildSpecSource` / `expectLine` 是既有助手；`css` 若该文件没有同名助手就内联写 `{ by: "css", selector: … }`）：

```ts
// PA 批 4a Task 6 追加：五个新动作的导出形态、带 frames 的 scroll（hover + wheel）。
describe("spec-export act 新动作（PA 批 4a）", () => {
  const hint = (selector: string) => ({ by: "css" as const, selector });

  it("dblclick / rightclick / check / uncheck → 同名方法与 click({ button: \"right\" })", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        { kind: "act", action: "dblclick", locators: [hint("#b")] },
        { kind: "act", action: "rightclick", locators: [hint("#b")], timeoutMs: 3000 },
        { kind: "act", action: "check", locators: [hint("#cb")] },
        { kind: "act", action: "uncheck", locators: [hint("#cb")] },
      ]),
    });
    expect(error).toBeNull();
    expectLine(code, 'await page.locator("#b").dblclick();');
    expectLine(
      code,
      'await page.locator("#b").click({ button: "right", timeout: 3000 });',
    );
    expectLine(code, 'await page.locator("#cb").check();');
    expectLine(code, 'await page.locator("#cb").uncheck();');
  });

  it("drag → dragTo(目标)：目标同作用域表达式、只导首提示", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "drag",
          locators: [hint("#item"), hint(".alt")],
          to: [hint("#bin")],
          frames: [[hint("#outer")]],
        },
      ]),
    });
    expect(error).toBeNull();
    expectLine(
      code,
      'await page.locator("#outer").contentFrame().locator("#item").dragTo(page.locator("#outer").contentFrame().locator("#bin"));',
    );
    expect(code).not.toContain(".alt");
  });

  it("drag 缺 to 不出代码——error 指明 to（schema refine 的前置镜像）", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        { kind: "act", action: "drag", locators: [hint("#item")] },
      ]),
    });
    expect(code).toBeNull();
    expect(error).toContain("drag 动作必须提供 to");
  });

  it("带 frames 的 scroll → hover + wheel；不带 frames 的 scroll 产物不变", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "scroll",
          locators: [hint("#list")],
          frames: [[hint("#outer")]],
        },
        { kind: "act", action: "scroll", locators: [hint("#list")] },
      ]),
    });
    expect(error).toBeNull();
    expectLine(
      code,
      'await page.locator("#outer").contentFrame().locator("#list").hover();',
    );
    // 两条 scroll 各一行 wheel（带 frames 的像素量缺省 400、不带 frames 的也缺省 400）
    expect(code.match(/await page\.mouse\.wheel\(0, 400\);/g)).toHaveLength(2);
    // hover 只出现在带 frames 的那一条上
    expect(code.match(/\.hover\(\);/g)).toHaveLength(1);
  });
});
```

`display.test.ts` 文件末尾追加（`hint` / `stepSummaryText` 照该文件既有写法；下面用到的定位摘要格式是既有的 `css:<selector>`）：

```ts
// PA 批 4a Task 6 追加：drag 摘要、新动作摘要、wait netMock / networkidle
// 摘要失真清偿（台账 P2-10 (c)）。
describe("stepSummaryText 的 drag 与 wait 网络态（PA 批 4a）", () => {
  const hint = (selector: string) => ({ by: "css" as const, selector });

  it("drag 摘要 = drag <源> → <目标>；带 frames 加前缀（目标不另印 frame 路径）", () => {
    const drag = {
      kind: "act",
      action: "drag",
      locators: [hint("#item")],
      to: [hint("#bin")],
    } satisfies Parameters<typeof stepSummaryText>[0];
    expect(stepSummaryText({ ...drag })).toBe("drag css:#item → css:#bin");
    expect(
      stepSummaryText({
        ...drag,
        frames: [[hint("#outer")], [hint("#nested")]],
      }),
    ).toBe("frame: #outer > #nested drag css:#item → css:#bin");
  });

  it("新动作摘要 = 动作名 + 定位链（与 click 同形）", () => {
    expect(
      stepSummaryText({ kind: "act", action: "check", locators: [hint("#cb")] }),
    ).toBe("check css:#cb");
  });

  it("act scroll 带 frames 照旧加前缀（批 3 延后的钉子）", () => {
    expect(
      stepSummaryText({
        kind: "act",
        action: "scroll",
        locators: [hint("#list")],
        frames: [[hint("#outer")], [hint("#nested")]],
      }),
    ).toBe("frame: #outer > #nested scroll css:#list");
  });

  it("wait netMock / networkidle 摘要不再是 selector（台账 P2-10 (c)）", () => {
    expect(
      stepSummaryText({
        kind: "wait",
        for: "netMock",
        urlPattern: "/api/x",
        times: 2,
      }),
    ).toBe("netMock /api/x × 2");
    expect(
      stepSummaryText({ kind: "wait", for: "netMock", urlPattern: "/api/x" }),
    ).toBe("netMock /api/x");
    expect(stepSummaryText({ kind: "wait", for: "networkidle" })).toBe(
      "networkidle",
    );
  });
});
```

- [ ] **Step 2: 跑测试确认红**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/spec-export.test.ts tests/uitest/display.test.ts`
Expected: 2 个文件；spec-export 新增 4 条里 3 红 1 绿（第 1 条产物是占位注释、第 2 条 drag 没有代码、第 4 条没有 hover 行；第 3 条「drag 缺 to 不出代码」是守护用例，跑即绿）；display 新增 4 条里 2 红 2 绿（第 1 条 drag 摘要少目标、第 4 条 wait 网络态文案失真；第 2 条 check 摘要与第 3 条 scroll 带 frames 的前缀是守护用例——现实现已给出正确摘要，跑即绿）。

- [ ] **Step 3: 实现**

`spec-export.ts` 的 `actLines`：

- `click` 臂并入 `dblclick` / `check` / `uncheck`（四者同形：`await ${loc}.${step.action}(${arg});`）。
- 新增 `rightclick` 臂——按钮与 timeout 同在一个 options 对象里（`Locator.click` 只收一个实参）：`timeoutMs` 缺省 `await ${loc}.click({ button: "right" });`，有则 `await ${loc}.click({ button: "right", timeout: N });`、`drag` 臂 `await ${loc}.dragTo(${locatorExpr(step.to, step.frames)}${opt});`。
- scroll 臂抽成 `function scrollLines(step: ActStep, loc: string): string[]`：不带 frames 返回 `[wheel]`（与此前逐字一致）；带 frames 返回 `[`await ${loc}.hover();`, wheel]`。
- 头注释「act 六动作映射」改「act 十一动作映射」，文件头的映射清单同步（dblclick/check/uncheck → 同名方法、rightclick → `click({ button: "right" })`、drag → `dragTo(目标)`、带 frames 的 scroll → hover + wheel）。

`display.ts`：

- `actSummary`：`step.action === "drag"` 时正文为 `drag ${locatorsSummary(step.locators)} → ${locatorsSummary(step.to ?? [])}`（前缀照 `framePrefix`）。
- `waitSummary`：在 `url` / `timeout` 两个提前返回之后加两个提前返回——`for === "netMock"` → `netMock ${step.urlPattern ?? ""}${step.times !== undefined ? ` × ${step.times}` : ""}`.trim()（`urlPattern` 可选，未填时不留尾空格——与 url 分支一致）；`for === "networkidle"` → `networkidle`；头注释里「netMock/networkidle 落入 selector 尾分支（存量失真，台账 P2-10）」一句改成现状。

- [ ] **Step 4: 跑测试确认绿，并跑摘要的相关消费方**

Run: 同 Step 2。Expected: 2 个文件全绿；spec-export 43、display 14。
Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/step-timeline.test.tsx tests/uitest/run-detail.test.tsx tests/uitest/steps-editor.test.tsx tests/uitest/case-detail-view.test.tsx`
Expected: 全绿。若有用例把 netMock / networkidle 的旧失真文案钉成了基线，按新文案改并在报告里列出改了哪条。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `drag` 臂的目标写成 `locatorExpr(step.to)`（不带 `step.frames`）→ 「drag → dragTo(目标)」红。
- `scrollLines` 改成一律不 hover → 第 4 条红。
- `scrollLines` 调换先后（先 wheel 后 hover）→ 第 4 条红（顺序断言）。
- `actSummary` 的 drag 分支去掉目标 → display 第 1 条红。

Run: `npm run typecheck && npm run lint`，Expected: 0 错误。

- [ ] **Step 6: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts apps/tianshu-desktop/tests/uitest/spec-export.test.ts apps/tianshu-desktop/tests/uitest/display.test.ts
git commit -m "feat(uitest): PA 批4a Task 6——导出与摘要补五个新动作、drag 目标、frame 内 scroll；清偿 wait 网络态摘要失真（P2-10 (c)）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: 会话工具 `uitest_act`——`to` / `toRef` 与按 ref 拖拽（含 E2E）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts:88-117`（import 补 `ACT_ACTIONS`、`type ActAction`）、`:594-660`（参数面助手之后加两个助手）、`:883-978`（`uitest_act`）
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（路径 P 一节加「按 ref 拖拽」场景；路径 C 作用域里 `runPathORef` 之后调用）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`（132 → 141）、桌面 E2E（49 → 50）

**Interfaces:**
- Consumes: Task 1 的 `ACT_ACTIONS` / `ActAction` / `ActStep.to`；Task 2 的驱动；本文件既有的 `ariaTable`、`ariaToLocatorChain`、`frameKeyOfRef`、`scopedFrames`、`framePathUnresolved`、`refFoldFailureHint`、`fail`、`recordStep`。
- Produces:
  - `uitest_act` 入参新增 `to?: LocatorChain`（`actChainSchema.optional()`）、`toRef?: string`。
  - 助手（`dragParamIssue` 与 `RefTarget` 是模块级；`refTargetOf` 定义在 `makeUitestTools` 内、与 `resolveSession` / `recordStep` 同层——它要读闭包里的 `ariaTable`）：
    - `function dragParamIssue(args: { action: ActAction; to?: LocatorChain; toRef?: string }): string | null`——非 drag 带 `to` / `toRef` → `只有 drag 动作可以使用 to / toRef`；drag 两者都缺 → `drag 需要 to（目标定位链）或 toRef（目标 ref）之一`；两者同给 → `drag 的 to 与 toRef 只给一个`；无问题 `null`。
    - `type RefTarget = { ok: true; locators: LocatorChain; frames: FramePath | undefined } | { ok: false; result: ReturnType<typeof fail> }` 与 `function refTargetOf(sessionId: number, ref: string): RefTarget`（aria 表按会话分表——与同层的 `recordStep(sessionId, step)` 同形）——把 execute 里按 ref 取定位目标的三段判定原样抽出（源 ref 与 `toRef` 共用；三条失败文案与此前逐字一致）。
  - 跨 frame 拒绝文案：`拖拽的源与目标须在同一 frame（ref「<源>」与 ref「<目标>」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链`（审阅后定稿：驱动只在源所在的 frame 作用域内解析目标，真跨 frame 时改用 `to` 也是死路；源直供时 `<源>` 写作 `locators 直供的源`）。
  - 步骤键序 `kind, action, locators, to, frames, value, timeoutMs`；返回文案带 `toRef` 时为 `已执行 drag（ref <源> → toRef <目标>）`。

- [ ] **Step 1: 写失败的测试**

`uitest-tools.test.ts` 的 `makeLocator()`（Task 2 已加四个方法）不用再改；`describe("uitest_act")` 里追加：

```ts
  // PA 批 4a Task 7 追加：drag 的 to / toRef——直供、按 ref、跨 frame 拒绝、
  // 参数面枚举单份、轨迹键序。
  const DRAG_FRAME_SNAPSHOT = [
    '- button "主页面" [ref=e5]',
    "- iframe [ref=e3]:",
    '  - button "条目" [ref=f5e2]',
    '  - button "回收站" [ref=f5e4]',
  ].join("\n");

  it("PA 批 4a：drag 直供 locators + to → 源 dragTo 目标", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 300,
    });
    expect(toolResultText(out)).toContain("已执行 drag");
    expect(page.roleLocator.dragTo).toHaveBeenCalledWith(page.cssLocator);
  });

  it("PA 批 4a：drag 缺 to 与 toRef → fail 指明二选一；两者同给 → fail", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    const missing = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      timeoutMs: 300,
    });
    expect(isToolError(missing)).toBe(true);
    expect(toolResultText(missing)).toContain(
      "drag 需要 to（目标定位链）或 toRef（目标 ref）之一",
    );
    const both = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      to: [{ by: "css", selector: "#bin" }],
      toRef: "e5",
    });
    expect(isToolError(both)).toBe(true);
    expect(toolResultText(both)).toContain("drag 的 to 与 toRef 只给一个");
    expect(page.roleLocator.dragTo).not.toHaveBeenCalled();
  });

  it("PA 批 4a：非 drag 动作带 to / toRef → fail（不静默忽略）", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    const extras = [
      { to: [{ by: "css", selector: "#bin" }] },
      { toRef: "e5" },
    ];
    for (const extra of extras) {
      const out = await byName("uitest_act").execute(CTX, {
        action: "click",
        locators: [{ by: "role", role: "button" }],
        ...extra,
      });
      expect(isToolError(out)).toBe(true);
      expect(toolResultText(out)).toContain("只有 drag 动作可以使用 to / toRef");
    }
    expect(page.roleLocator.click).not.toHaveBeenCalled();
  });

  it("PA 批 4a：drag 按 ref + toRef（同在 iframe 内）→ 执行、返回带两端 ref", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      ref: "f5e2",
      toRef: "f5e4",
      timeoutMs: 300,
    });
    expect(toolResultText(out)).toContain("已执行 drag（ref f5e2 → toRef f5e4）");
    expect(page.innerButton.dragTo).toHaveBeenCalledWith(page.innerButton);
  });

  it("PA 批 4a：drag 的源与目标不在同一 frame → fail 指明，不执行", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    const byRef = await byName("uitest_act").execute(CTX, {
      action: "drag",
      ref: "e5",
      toRef: "f5e4",
      timeoutMs: 300,
    });
    expect(isToolError(byRef)).toBe(true);
    expect(toolResultText(byRef)).toContain(
      "拖拽的源与目标须在同一 frame（ref「e5」与 ref「f5e4」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链",
    );
    // 源直供在主 frame、toRef 在框内——同样拒绝
    const mixed = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      toRef: "f5e4",
      timeoutMs: 300,
    });
    expect(isToolError(mixed)).toBe(true);
    expect(toolResultText(mixed)).toContain(
      "拖拽的源与目标须在同一 frame（locators 直供的源与 ref「f5e4」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链",
    );
    expect(page.innerButton.dragTo).not.toHaveBeenCalled();
  });

  it("PA 批 4a：直供 locators + frames 与 toRef 所在 frame 一致 → 允许", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      frames: [[{ by: "css", selector: "#outer" }]],
      toRef: "f5e4",
      timeoutMs: 300,
    });
    expect(toolResultText(out)).toContain("已执行 drag（toRef f5e4）");
    expect(page.innerButton.dragTo).toHaveBeenCalledWith(page.innerButton);
  });

  it("PA 批 4a：toRef 未命中 aria 表 → fail 提示先 snapshot", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      toRef: "f9e9",
      timeoutMs: 300,
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("ref「f9e9」未命中");
  });

  it("PA 批 4a：轨迹里的 drag 步带 to，键序 locators → to → frames，保存时随 stepsJson 落库", async () => {
    const harness = makeHarness({
      page: makeFramePage(DRAG_FRAME_SNAPSHOT),
      ephemeralPage: makeFramePage(DRAG_FRAME_SNAPSHOT),
    });
    await harness.byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_snapshot").execute(CTX, {});
    await harness
      .byName("uitest_act")
      .execute(CTX, { action: "drag", ref: "f5e2", toRef: "f5e4" });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "框内拖拽",
      baseUrl: "https://example.com",
    });
    expect(isToolError(out)).toBe(false);
    const steps = JSON.parse(
      harness.repo.createCase.mock.calls[0][0].stepsJson,
    ) as UitestStep[];
    expect(steps[1]).toEqual({
      kind: "act",
      action: "drag",
      locators: [{ by: "role", role: "button", name: "条目" }],
      to: [{ by: "role", role: "button", name: "回收站" }],
      frames: [[{ by: "css", selector: "#outer" }]],
    });
    expect(Object.keys(steps[1])).toEqual([
      "kind",
      "action",
      "locators",
      "to",
      "frames",
    ]);
  });
```

既有「工具面形状」describe 里（照「depth 只收 1–20 的整数」那条的 `tool.parameters.safeParse` 写法）追加；import 补 `ACT_ACTIONS` 与 `type UitestStep`：

```ts
  it("PA 批 4a：uitest_act 的 action 枚举 = ACT_ACTIONS 全集（11 项），其余动作值拒收", () => {
    const { byName } = makeHarness();
    const schema = byName("uitest_act").parameters as {
      safeParse(input: unknown): { success: boolean };
    };
    const locators = [{ by: "css", selector: "#b" }];
    for (const action of ACT_ACTIONS) {
      expect(schema.safeParse({ action, locators }).success, action).toBe(true);
    }
    expect(
      schema.safeParse({ action: "tripleclick", locators }).success,
    ).toBe(false);
  });
```

> **执行期勘正（2026-12-12）**：路径 P 一节每个新函数不超过 20 行（prettier 之后，签名行到右花括号；Task 3 修复轮定下的口径）——`runPathPRef` 的代码块按子场景拆成小函数，label、断言锚文案、pass 文案逐字不变。

> **执行期勘正二（2026-12-12，实现者回报后的终态）**：①单测夹具里「回收站」的 ref 原稿写成 `f6e4`——`f<N>` 前缀标识 frame，与「条目」的 `f5e2` 是两个 frame，与用例名「同在 iframe 内」矛盾（替身页只解释 `f5`）；改成 `f5e4`（上面的代码块已改）。②E2E 的跨 frame 段原稿经 `runTool` + try / catch 接结构化错误——`runTool` 调的是 reporter 的 `fail`，它先把失败行记进 outcomes 再抛，场景自己通过但汇总多一行 FAIL、E2E 以 exit=1 收场；改成同文件对「预期被拒」的既有写法：直接调 `deps.actTool.execute(ctx, …)` 取结构化错误（上面的代码块已改；路径 O 有三处先例）。③`refTargetOf` 的签名多一个会话入参（见上面 Produces）。④E2E 的会话页取法提成模块级的 `sessionPageOf(ctx, host, label)`，路径 O `runPathORef` 里同形的局部 `sessionPage` 改成一行委托（同样的代码出现两次即抽函数）。⑤简报没给的两种回喂文案：源直供 + `toRef` 成功为 `已执行 drag（toRef <目标>）`；源直供 + `toRef` 跨 frame 为 `拖拽的源与目标须在同一 frame（locators 直供的源与 ref「<目标>」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链`。⑥「drag 直供 locators + to」用例的断言经 `toolResultText`（原写法红时只报 `expected [] to include`，看不到真正的回喂文案）。⑦`to` / `toRef` 两个参数各带 `.describe()`。⑧Step 6 第二处变异的预期改准：单测里既有的「ref 未命中」类用例只钉 `e404` 与 `/uitest_snapshot/`、不钉「未命中」三个字，所以单测只红「toRef 未命中」那条；源 ref 这条路径的钉子在 E2E「路径C aria 表替换」。

> **执行期勘正三（2026-12-12，审阅修复轮后的终态）**：①跨 frame 文案定稿（见上面 Produces）——原尾句一律「改用 to 直供目标定位链」，真跨 frame 时是死路。②`toRef` 的参数说明补写法约束：源直供 `locators` + `frames` 时按 JSON 文本比对，`frames` 须与快照折算出的 frame 路径写法一致。③文案钉成整句（上面代码块已改）：整句钉子顺带抓出上一轮实现对齐计划时多出的一个空格（`ref「e5」 与 ref「f5e4」`）。④「一致 → 允许」用例的源由 css 换成 role 定位并补 `dragTo` 被调用的断言（替身页的 `scope.locator` 每次现造新句柄，`page.innerButton` 是 role 句柄——css 源的那份 `dragTo` 不在它上面）；与上一条 `mixed` 子场景同一组 locators、只多一个 `frames`，差别只在 frames 而结果从拒绝变成放行。⑤新增用例「drag 源按 ref、目标直供 to → 目标在源所在的 frame 内解析，回喂只指名源 ref」（`已执行 drag（ref f5e2）`）；轨迹用例带 `timeoutMs: 300`——单测 141 → 142。⑥解析失败的受控结果抽成模块级 `TargetFailure` 与 `targetFailure(message)`——快照目标、按 ref 的定位目标、drag 的目标三种解析共用（原 `snapshotTargetFailure` 并入）。

E2E：路径 P 一节里加（`PathORefDeps` 是路径 O「按 ref」的既有依赖接口，字段 `ctx` / `runTool` / `actTool` / `host` / `calls`）：

```ts
const PATH_P_REF_LABEL = "路径P 按 ref 拖拽";

/** 路径 P「按 ref 拖拽」场景（PA 批 4a）：借路径 C 的真 UitestHost 工具直调
 *  装配，在 /dnd（顶层一组同名诱饵 + #outer 嵌 /dnd-inner）上验证会话工具
 *  的 toRef——框内两个 ref 之间的拖拽落在框内；源在顶层、目标在框内时被
 *  明确拒绝；保存后的步骤带 to（折算成 role 定位）与 frames。自起夹具
 *  server，finally 里关会话与 server（轨迹与 aria 表随 close 清空） */
async function runPathPRef(deps: PathORefDeps): Promise<void> {
  const { ctx, runTool, host, calls } = deps;
  const check = (what: string, ok: boolean, actual: unknown): void =>
    expectPathP(PATH_P_REF_LABEL, what, ok, actual);
  /** 当前会话页（与 runPathORef 同写法：sessionId 为 null 即无会话页） */
  const sessionPage = (): Page => {
    const session =
      ctx.sessionId === null ? null : host.forSession(ctx.sessionId);
    if (!session) fail(PATH_P_REF_LABEL, "会话页不存在");
    return session.page as unknown as Page;
  };
  const servers = await startActionServers();
  try {
    await runTool("uitest_open", { url: `${servers.originA}/dnd` });
    const snap = await runTool("uitest_snapshot", {});
    // 框内的带 f 前缀；顶层同名诱饵无前缀
    const itemRef = /- button "条目"[^\n]*\[ref=(f\d+e\d+)\]/.exec(snap)?.[1];
    const binRef = /- button "回收站"[^\n]*\[ref=(f\d+e\d+)\]/.exec(snap)?.[1];
    const topItemRef = /- button "条目"[^\n]*\[ref=(e\d+)\]/.exec(snap)?.[1];
    if (!itemRef || !binRef || !topItemRef) {
      fail(PATH_P_REF_LABEL, `未从快照解析出框内「条目」「回收站」与顶层「条目」的 ref：${snap.slice(0, 300)}`);
    }
    const page = sessionPage();
    const frameLog = () =>
      page.locator("#outer").contentFrame().locator("#log").innerText();
    const topLog = () => page.locator("#log").innerText();

    // 框内：源与目标两个 ref → 落在框内
    await runTool("uitest_act", { action: "drag", ref: itemRef, toRef: binRef });
    check("框内的拖拽触发 drop", (await frameLog()) === "dropped:inner", await frameLog());
    check("顶层同名诱饵没被拖", (await topLog()) === "未拖", await topLog());

    // 跨 frame：源在顶层、目标在框内 → 明确拒绝
    // 直接调工具取结构化错误——不经 runTool（它转成的 fail 会被 reporter 记成 FAIL 行）
    const rejected = await actTool.execute(ctx, { action: "drag", ref: topItemRef, toRef: binRef });
    check(
      "跨 frame 的拖拽被拒绝",
      typeof rejected !== "string" && rejected.message.includes("拖拽的源与目标须在同一 frame"),
      rejected,
    );
    check("被拒绝的拖拽没有执行", (await topLog()) === "未拖", await topLog());

    // 保存：轨迹里的拖拽步带 to（折算成 role 定位）与 frames
    const saveMsg = await runTool("uitest_save_case", {
      name: "框内按 ref 拖拽",
    });
    check(
      "保存回喂含「步通过」与「状态 passed」",
      saveMsg.includes("步通过") && saveMsg.includes("状态 passed"),
      saveMsg,
    );
    const saved = calls.createCase.at(-1);
    if (!saved || typeof saved.stepsJson !== "string") {
      fail(
        PATH_P_REF_LABEL,
        `stub repo 未收到带 stepsJson 的 createCase：${JSON.stringify(saved ?? null)}`,
      );
    }
    const steps = JSON.parse(saved.stepsJson) as UitestStep[];
    check("保存了两步（goto + drag）", steps.length === 2, steps.length);
    check(
      "拖拽步 = 源 role 定位 + to 目标 role 定位 + frames",
      JSON.stringify(steps[1]) ===
        JSON.stringify({
          kind: "act",
          action: "drag",
          locators: [{ by: "role", role: "button", name: "条目" }],
          to: [{ by: "role", role: "button", name: "回收站" }],
          frames: [frameLevel("#outer")],
        }),
      JSON.stringify(steps[1]),
    );
    pass(PATH_P_REF_LABEL, "框内按 ref + toRef 拖拽落在框内；跨 frame 被拒；保存的步骤带 to（折算成 role 定位）与 frames");
  } finally {
    await runTool("uitest_close", {}).catch(() => {});
    await servers.close();
  }
}
```

路径 C 作用域里（现 :6085 `await runPathORef({ ctx, runTool, actTool, host, calls });` 之后）加 `await runPathPRef({ ctx, runTool, actTool, host, calls });`。

- [ ] **Step 2: 跑单测确认红**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: 1 个文件；新增 9 条红（参数面枚举那条对五个新动作 `success` 为 false；其余八条 `to` / `toRef` 被忽略或未知参数）。

- [ ] **Step 3: 实现**

- 参数面：`action: z.enum(ACT_ACTIONS)`；`to`、`toRef` 两个可选参数；工具描述里的动作清单改成由 `ACT_ACTIONS.join("/")` 拼，并加一句「drag 须给 to 或 toRef（目标与源须在同一 frame）」。泛型实参同步加 `to?: LocatorChain; toRef?: string;`。
- `refTargetOf(ref)`：把现有按 ref 路径的三段判定（未命中 aria 表 / frame 路径未能确定 / 折不出定位链）与「`locators = ariaToLocatorChain(el)`、`frames = scopedFrames(el.frames)`」原样抽出；execute 的源 ref 分支改为调用它（三条失败文案逐字不变——既有用例钉着）。
- execute 的顺序：`resolveSession` → `dragParamIssue` 非空即 `fail` → 解析源（既有逻辑，`ref + frames` 同传即拒那条不动）→ drag 时解析目标（`toRef` 走 `refTargetOf`；比较 `JSON.stringify(scopedFrames(源)) === JSON.stringify(scopedFrames(目标))`，不等即 `fail` 跨 frame 文案）→ 组装步骤（`to` 紧随 `locators`）→ 执行（失败文案 `动作 drag 失败: <原因>` + 既有后缀）→ `recordStep` → 返回文案。

- [ ] **Step 4: 跑单测确认绿**

Run: 同 Step 2。Expected: 1 个文件，141 条全绿。

- [ ] **Step 5: 跑 E2E 确认绿、计数对**

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'; echo "$out" | grep -a -E '^  (PASS|FAIL)' | grep -a '路径P 按 ref'`
Expected: `exit=0`；PASS 50；一条「路径P 按 ref 拖拽」PASS。

- [ ] **Step 6: 变异验证（结果写进报告）**

- 单测：去掉跨 frame 比较 → 「不在同一 frame → fail 指明」红；`refTargetOf` 的未命中文案改一个字 → 既有「ref 未命中」类用例与新「toRef 未命中」红。
- E2E（一次）：把 `toRef` 分支临时改成忽略（目标取源自身）→ 「路径P 按 ref 拖拽」红（框内 #log 不是 `dropped:inner`）；改回后重跑回到 50。

Run: `npm run typecheck && npm run lint`，Expected: 0 错误。

- [ ] **Step 7: 提交**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "feat(uitest): PA 批4a Task 7——会话工具 uitest_act 增 to / toRef，按 ref 拖拽与跨 frame 拒绝；E2E 路径 P 按 ref 拖拽" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: 编辑器——drag 目标定位链、scroll 进 frame、拾取回填 `to`

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/frames-usage.ts:1-14`（头注释）、`:55-57`（`framesConsumedByStep` 注释）、`:70-76`（`formShowsFrameBlock`）、`:86-93`（`framesGuardedByGate` 注释）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx:26-36`（头注释）、`:174-181`（`stepIncompleteReason` 的 act 分支）、`:426-436`（`ACT_ACTIONS`）、`:574-584`（`switchActAction`）、`:585-656`（`ActForm`）、`:592` 与 `:1272`（`onPick` 类型）、`:736-740` 与 `:835-837`（两处注释）、`:1320-1322`（`PickHintHandler`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx:117-134`（`withPickedFrames` 之后加两个助手）、`:369`（`pickHintRef`）、`:434-484`（`applyPickedLocator`）、`:664-667`（`handlePickLocator`）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json`、`en-US/uitest.json`（`editor` 下各加 `fieldDragTo`、`reasonDragTo`）
- Test: `apps/tianshu-desktop/tests/uitest/step-forms.test.tsx`（78 → 84：改 1 加 6）、`case-detail-view.test.tsx`（52 → 55：改 1 加 3）

**Interfaces:**
- Consumes: Task 1 的 `ACT_ACTIONS`（从 `@tianshu/core/uitest/schema` 导入值）与 `ActStep.to`。
- Produces:
  - `export type PickChain = "locators" | "to";`
  - `export type PickHintHandler = (hintIndex: number, chain?: PickChain) => void;`（第二参缺省 `"locators"`——extract / expect / wait 三个表单与 `LocatorChainEditor` 的单参写法都不用改）。
  - `CaseDetailView.tsx` 模块私有：`function spliceHint(chain: LocatorChain, hintIndex: number, picked: LocatorChain): LocatorChain`（替换式回填）与 `function withPickedDragTarget(step: UitestStep, hintIndex: number, picked: LocatorChain): UitestStep | null`（`step.to` 缺失或行号越界 → `null`——`to` 只属于 drag，非 drag 步没有 `to`）。
  - i18n：`editor.fieldDragTo`（「拖拽目标」/「Drop target」）、`editor.reasonDragTo`（「缺少拖拽目标定位」/「Missing drop target locator」）。

> **执行期勘正（2026-12-12，实现者回报后的终态）**：①Step 3 里「源定位链编辑器传 `(hintIndex) => onPick(hintIndex, "locators")`」是笔误——源行照旧直接透传 `onPick`（不带第二参，缺省即 `locators`；用例标题「源定位行不带第二参」、Interfaces、Step 4 的预期都如此，既有用例 `steps-editor.test.tsx:480` 严格断言单参调用），Step 3 已改。②`withPickedDragTarget` 只留结构守卫（`step.to` 缺席或行号越界 → `null`）——原稿的「非 drag 步」判定在所有可达路径上都被结构守卫覆盖（切离 drag 时 `to` 键已删），没有用例能钉，Step 5 的变异 3 因此存活；Interfaces 与变异清单已改。③`stepIncompleteReason` 的 act 分支按 eslint `no-case-declarations`（error 级）加块 `{}`。④`DragTargetField` 的 props 抽成 `DragTargetFieldProps`（内联 23 行超 20 行口径）；`CaseDetailView.tsx` 另有一个模块私有助手（to 分支与 locators 分支共用的「换第 stepIndex 步」——审阅修复轮后定名 `replacedStepPatch`，返回补丁形状）。⑤`case-detail-view.test.tsx` 的 `enterEdit` 从 describe 内提到模块级（新 describe 要调它）。⑥Step 2 的红是 11 条而不是 10 条：`step-forms.test.tsx` 的「完整度：层内 hint 值空 → reasonFrameValue；空层 → reasonFrameLevel；区块不显示的形态不查」里有一条既有断言（scroll + frames 值空 → `null`）与「闸照查 frames」直接互斥，期望值改成 `reasonFrameValue`（`it` 计数不变，仍是 84）。Step 5 变异 2 实际红 4 条（另有两条闸随区块的连带）。

> **执行期勘正二（2026-12-12，审阅修复轮后的终态）**：①`applyPickedLocator` 的 updater 体提成模块级纯函数 `pickedLocatorPatch(steps, stepIndex, target, chain, frames)`（返回补丁；本体 14 行、新函数最长 15 行，不新建文件，行为逐字不变）；为守住 20 行另拆 `withPickedLocators`、`pickedFramesFor`、`replacedStepPatch`（原 `replaceStepAt`——它返回的是补丁 `{ steps }` 而不是数组，名字比实际窄）；`PickTarget` 是 ref 与纯函数签名共用的模块私有接口。②`pickTargetRef.current` 的读取提到 updater 外（与 `stepIndex` 同在事件时取值，updater 成一行纯调用）。③补一条 UI 用例「拾取进行中删掉被拾取的目标行（to 成空链）、结果才到 → 行号越界，步骤不被改写」——`case-detail-view.test.tsx` 52 → 55（改 1 加 3，上面的 Files 与 Step 4 已改）；`onPickResult` 的注释补「drag 目标行的回填不落 frames」；`step-forms.test.tsx` 的用例标题改成「act 动作之间切换保留 frames」；scroll 用例在 `waitFor` 内现抓框架层输入。

- [ ] **Step 1: 写失败的测试**

`step-forms.test.tsx`：加一行 `import { ACT_ACTIONS } from "@tianshu/core/uitest/schema";`；把 `:1267` 的用例「act scroll 不出区块；从 click 切到 scroll 清掉 frames」整条换成：

```ts
  it("act scroll 也出区块；从 click 切到 scroll 保留 frames（PA 批 4a：scroll 进 frame）", async () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "click",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
    await selectOption(screen.getByLabelText("动作"), "scroll");
    expect(last()).toEqual({
      kind: "act",
      action: "scroll",
      locators: [css("#b")],
      frames: [[css("#outer")]],
    });
    expect(screen.getByTestId("frame-path-editor")).toBeTruthy();
  });
```

文件末尾追加：

```ts
// PA 批 4a Task 8 追加：动作枚举单份、drag 的目标定位链（切动作带出/删除、
// 可编辑、可拾取、完整度）、scroll 进 frame 后完整度闸查 frames。
describe("StepForm drag 目标定位链与 scroll 进 frame（PA 批 4a）", () => {
  const css = (selector: string) => ({ by: "css" as const, selector });
  const dragStep = (to: LocatorChain): UitestStep => ({
    kind: "act",
    action: "drag",
    locators: [css("#item")],
    to,
  });

  it("act action 选项 11 项且 DOM 序 = core 的 ACT_ACTIONS", async () => {
    renderStepForm(makeDefaultStep("act"));
    fireEvent.pointerDown(screen.getByLabelText("动作"), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      ...ACT_ACTIONS,
    ]);
  });

  it("切到 drag 带出空的目标定位链（带「拖拽目标」标签）；切离 drag 删掉 to 键", async () => {
    const { last } = renderStepForm({
      kind: "act",
      action: "click",
      locators: [css("#b")],
    });
    await selectOption(screen.getByLabelText("动作"), "drag");
    expect(last()).toEqual({
      kind: "act",
      action: "drag",
      locators: [css("#b")],
      to: [css("")],
    });
    expect(screen.getByText("拖拽目标")).toBeTruthy();
    expect(screen.getAllByTestId("locator-chain-editor")).toHaveLength(2);
    await selectOption(screen.getByLabelText("动作"), "click");
    expect(last()).toEqual({
      kind: "act",
      action: "click",
      locators: [css("#b")],
    });
    expect(last()).not.toHaveProperty("to");
  });

  it("drag 的目标定位链可编辑：改目标 css 值回写 step.to（源 locators 不动）", () => {
    const { last } = renderStepForm(dragStep([css("")]));
    const cssInputs = screen.getAllByLabelText("CSS 选择器") as HTMLInputElement[];
    fireEvent.change(cssInputs[1], { target: { value: "#bin" } });
    expect(last()).toEqual({
      kind: "act",
      action: "drag",
      locators: [css("#item")],
      to: [css("#bin")],
    });
  });

  it("完整度：drag 缺 to / to 为空链 → reasonDragTo；目标 hint 值空 → reasonLocatorValue；填好 → null", () => {
    const bare: UitestStep = { kind: "act", action: "drag", locators: [css("#a")] };
    expect(stepIncompleteReason(bare)).toBe("reasonDragTo");
    expect(stepIncompleteReason(dragStep([]))).toBe("reasonDragTo");
    expect(stepIncompleteReason(dragStep([css("")]))).toBe("reasonLocatorValue");
    expect(stepIncompleteReason(dragStep([css("#b")]))).toBeNull();
  });

  it("drag 的目标行「选取元素」上提 onPick(hintIndex, \"to\")；源定位行不带第二参", () => {
    const picks: Array<[number, string]> = [];
    renderControlled(dragStep([css("#bin")]), (step, onChange) => (
      <StepForm
        step={step}
        onChange={onChange}
        onPick={(hintIndex, chain) => picks.push([hintIndex, chain ?? "locators"])}
      />
    ));
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    expect(picks).toEqual([
      [0, "locators"],
      [0, "to"],
    ]);
  });

  it("act scroll 带 frames：完整度闸照常查 frames（空层拦下）", () => {
    expect(
      stepIncompleteReason({
        kind: "act",
        action: "scroll",
        locators: [css("#b")],
        frames: [[]],
      }),
    ).toBe("reasonFrameLevel");
  });
});
```

`case-detail-view.test.tsx`：把 `:1276` 的用例「scroll 步上拾取带 frames 的结果 → 不写也不删…」整条换成（断言锚变了：载荷的 frames 现在写进去）：

```ts
  it("scroll 步上拾取带 frames 的结果 → 照常写入（PA 批 4a：scroll 进 frame，表单出区块）", async () => {
    const scroll: UitestStep = {
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "#target" }],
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
    // DOM 序：步骤定位链在前、框架层在后——框架层的值换成载荷的 #inner
    const frameInput = screen.getAllByLabelText("CSS 选择器")[1] as HTMLInputElement;
    await waitFor(() => expect(frameInput.value).toBe("#inner"));
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText = screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain("#inner");
    expect(jsonText).not.toContain("#outer");
  });
```

（`.picked` 是 `PICK_CHAIN` 里的选择器值——照该文件里 `PICK_CHAIN` 的实际取值写。）文件末尾追加：

```ts
// PA 批 4a Task 8 追加：drag 的目标定位链拾取回填 step.to；拾取进行中切离 drag。
describe("drag 目标定位链的拾取回填（PA 批 4a）", () => {
  const emptyTargetDrag = (): UitestStep => ({
    kind: "act",
    action: "drag",
    locators: [{ by: "css", selector: "#item" }],
    to: [{ by: "css", selector: "" }],
  });

  it("drag 的目标行「选取元素」→ 回填 step.to（源 locators 不动；载荷的 frames 不落到步骤上）", async () => {
    await enterEdit({ stepsJson: JSON.stringify([emptyTargetDrag()]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    // DOM 序：源定位行的选取按钮在前，目标行的在后
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [{ by: "css", selector: ".bin" }],
          frames: [[{ by: "css", selector: "#elsewhere" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[1] as HTMLInputElement).value,
      ).toBe(".bin"),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText = screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain('"selector": "#item"');
    expect(jsonText).toContain('"selector": ".bin"');
    expect(jsonText).not.toContain("#elsewhere");
  });

  it("拾取进行中把 drag 切成 click（目标行随之消失）、结果才到 → 步骤不被改写", async () => {
    await enterEdit({ stepsJson: JSON.stringify([emptyTargetDrag()]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    await selectOption(screen.getByLabelText("动作"), "click");
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText = screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain('"action": "click"');
    expect(jsonText).toContain('"selector": "#item"');
    expect(jsonText).not.toContain(".x");
  });
});
```

- [ ] **Step 2: 跑测试确认红**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/step-forms.test.tsx tests/uitest/case-detail-view.test.tsx`
Expected: 2 个文件；step-forms 里新增 6 条红 + 改写的两条红（切到 scroll 仍清 frames；scroll + frames 值空原断言 `null`——见本任务开头的执行期勘正 ⑥），case-detail-view 里新增 2 条红 + 改写的那条红（frames 没写进去）。

- [ ] **Step 3: 实现**

`frames-usage.ts`：`formShowsFrameBlock` 的 act 分支改成 `return true;`；头注释、`framesConsumedByStep`、`framesGuardedByGate` 三处注释同步成现状（scroll 进 frame：出区块、闸照查；「不等价」只剩 expect screenshot 带 locators 那一种）。

`step-forms.tsx`：

- 删本地 `ACT_ACTIONS`，改 `import { ACT_ACTIONS } from "@tianshu/core/uitest/schema";`。
- `stepIncompleteReason` 的 act 分支：两条定位链检查之后加 `const targetReason = dragTargetReason(step); if (targetReason !== null) return targetReason;`，再走 `framesGuardedByGate`（注释去掉「scroll 不查」）；新模块私有函数：

```ts
/** PA 批 4a：drag 的目标定位链完整度（非 drag 恒 null）——to 缺或空链
 *  reasonDragTo，目标 hint 值空 reasonLocatorValue */
function dragTargetReason(step: ActStep): string | null {
  if (step.action !== "drag") return null;
  if (step.to === undefined || step.to.length === 0) return "reasonDragTo";
  return hasEmptyHintValue(step.to) ? "reasonLocatorValue" : null;
}
```

- `switchActAction` 改成：切到 `drag` 且 `step.to === undefined` → `{ ...next, to: [{ by: "css", selector: "" }] }`；切离 `drag` → `withOptionalKey(next, "to", undefined)`；`frames` 一律保留。

```ts
/** PA 批 4a：act.action 切换产物——frames 一律保留（scroll 也进 frame）；切到
 *  drag 带出一条空的 css 目标 hint（表单立刻可编辑、完整度闸拦得住），切离
 *  drag 删掉 to 键（to 只属于 drag——schema 拒收非 drag 带 to）；value 等
 *  其余键照旧不动 */
function switchActAction(step: ActStep, action: ActStep["action"]): ActStep {
  const next: ActStep = { ...step, action };
  if (action === "drag") {
    return step.to === undefined
      ? { ...next, to: [{ by: "css", selector: "" }] }
      : next;
  }
  return withOptionalKey(next, "to", undefined);
}
```

- `ActForm`：`onPick?: PickHintHandler`；源定位链编辑器照旧直接透传 `onPick`（不带第二参——缺省即 `locators`）；其后、所在框架区块之前，`step.action === "drag"` 时渲染新子组件 `DragTargetField({ step, onChange, onPick })`——`<Field id=… label={t("uitest:editor.fieldDragTo")}>` 包第二个 `LocatorChainEditor`（`chain={step.to ?? []}`、`onChange={(to) => onChange({ ...step, to })}`、`onPick` 透传 `PickHintHandler`）。`StepFormBody` 的 `onPick` 类型（`:1272`）同步成 `PickHintHandler`（extract / expect / wait 三个表单保持单参类型）。
- `PickHintHandler` 改成两参签名（见 Interfaces）。
- 注释改准（批 3 遗留的 Minor-5 与本批带出的三处）：头注释 `:30-33` 的「act 切到 scroll 清全部…」改成现状；同处「完整路径的保留，运行与摘要都忽略它」改成「断言执行面与摘要忽略它，失败步补捕与插值仍按它取 frame」；`:736-740` 的「对 expect 而言『出区块』与『matcher 消费定位』等价」改成「并不完全等价——带 locators 的 screenshot 消费定位但不出区块」；`:835-837` 去掉「与 switchActAction 同口径」（act 切换已不清 frames）。`ActForm` 里的行内注释「切到 scroll 即清 frames」「scroll 不进 frame——不出所在框架区块」删掉。

`CaseDetailView.tsx`：

- `pickHintRef` 换成 `pickTargetRef = useRef<{ hintIndex: number; chain: PickChain } | null>(null)`（全文只有三处引用）；`handlePickLocator(hintIndex: number, chain: PickChain = "locators")`。
- `applyPickedLocator` 的 updater 里先取 `const target = pickTargetRef.current;`：`target?.chain === "to"` → `withPickedDragTarget(step, target.hintIndex, chain)`，`null` 时返回 `{}`，否则替换该步后返回；`locators` 分支保持既有逻辑，`nextLocators` 改用 `spliceHint(step.locators, hintIndex, chain)`。

- [ ] **Step 4: 跑测试确认绿，并跑同目录的相关消费方**

Run: 同 Step 2。Expected: 2 个文件全绿；step-forms 84、case-detail-view 55。
Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/steps-editor.test.tsx tests/uitest/step-timeline.test.tsx tests/uitest/uitest-frame.test.ts`
Expected: 全绿（`onPick` 签名多了一个可选参数，这三个文件的既有用例不该受影响）。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `switchActAction` 恢复「切到 scroll 清 frames」→ 改写的 scroll 那条红。
- `formShowsFrameBlock` 的 act 分支改回 `step.action !== "scroll"` → 同一条红（区块不出）与 case-detail-view 改写的那条红。
- `withPickedDragTarget` 去掉越界守卫（`to` 缺席也写入）→ 「拾取进行中把 drag 切成 click」红。
- `stepIncompleteReason` 去掉 `dragTargetReason` → 完整度那条红。

Run: `npm run typecheck && npm run lint`，Expected: 0 错误。

- [ ] **Step 6: 提交**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/frames-usage.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/step-forms.test.tsx apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx
git commit -m "feat(uitest): PA 批4a Task 8——编辑器出 drag 目标定位链（可拾取），scroll 进所在框架区块；拾取回填 to；三处注释改准" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: 设计文档、台账与注释同步

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§0.3、§4 :202、§5 与 §11 的两处「编辑器不给 scroll 提供框架区块」、§6 :288–305、§12 :419–434、§13 :436–451 第 1、2 项、§14 :453–477、§15 :494、§17 :508 起）
- Modify: `docs/architecture/complexity-budget.md:43-44`（P2-5、P2-6）、P2-10 条目、新增一条观察
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts:145`（注释）、`docs/superpowers/specs/README.md:42`（PA 战线条目）
- Modify（执行期追加，只改注释）: `packages/tianshu-core/src/uitest/runner.ts:122-128`（`locatorScreenshot` 接口注释）、`packages/tianshu-core/src/uitest/playwright-driver.ts`（文件头与两处函数头注释）、`apps/tianshu-desktop/prisma/schema.prisma:658`（`action` 列注释）、`apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts:89-96`（`PickResult.frames` 注释）

> **执行期追加（2026-12-12，Task 1–8 审阅后的遗留项）**：
> - **注释同步（只改注释与文档字符串，不改任何代码）**：①`runner.ts` 的 `locatorScreenshot` 接口注释仍写「层未命中/不可进入即时抛错——视觉步 failed（无轮询窗）」——现在定位解析有 10 秒窗（`ACT_LOCATOR_TIMEOUT_MS`），窗尽才 failed；frame 路径永久性错误（`UitestFrameError`）仍即时上抛。②`playwright-driver.ts` 文件头两处与代码不符：「…在作用域内解析定位链（resolveInScope）」一段把 extract / 元素级截图 / 失败步补捕也说成走 `resolveInScope`（它们的窗走 `pollResolve`，见 `resolveInScope` 的头注释）；「轮询 deadline 与 race 同界先到先停」——三处补窗的窗长固定、不随步骤的 `timeoutMs` 收窄，与 runner 的同界定时器不再同界。③「纳入 act 同一扇轮询窗（窗长取 ACT_LOCATOR_TIMEOUT_MS）」的解释在文件头、`extractStep` 头、`locatorScreenshot` 处各写一遍——收成 `resolveWithWindow` 的头注释一份，其余两处一句引用。④驱动文件头的 act 条目与 `actStep` 头注释登记 drag 的两条窗尽文案（源「定位链未命中」、目标「拖拽目标定位链未命中」）。⑤`schema.prisma:658` 的 `action` 列注释仍写六动作——改成「act 十一动作（枚举单份 core 的 ACT_ACTIONS）」；该文件在漂移守护清单（`drift-manifest.json` 的 `prisma-schema`）里，改完跑 `npm run check:drift` 须 exit 0。
> - **台账新增（各一条，P3 级）**：⑥「带显式 `timeoutMs` 的 act 步（PA 批 4a 之后同样落在带 locators 的视觉断言步；extract 步 schema 里没有 `timeoutMs` 字段，不受影响）在真跑里定位未命中时，驱动的窗尽拒绝与 runner 的同界定时器（`runner.ts` 的 act 分支走 `limit`、无宽限；expect 有 `EXPECT_GRACE_MS = 1_000`）同刻到期，runner 先到——detail 是「步骤超时（Nms）」而不是「定位链未命中」。main 上就有的存量行为；race 不取消驱动调用。可选修法是给 act 的 race 加 expect 同款宽限（会改既有六动作在「显式 timeoutMs + 定位未命中」下的失败 detail，待用户定夺）。wait 步同形未核实。」⑦「桌面 typecheck 门不含 `tests/uitest/*.ts`：`tsconfig.json` 只含 `src-react` 与 `electron`，`tsconfig.witness.json` 只圈 `tests/uitest/**/*.tsx`，`tsconfig.e2e.json` 只圈两个 E2E 入口——`.ts` 单测里的类型错误对 `npm run typecheck` 不可见（PA 批 4a 的 display 用例里 2 条 TS2345 就是带着「typecheck 0」过的一轮审阅）。把 witness 的 include 扩到 `tests/uitest/**/*.ts` 之前要先清掉既有的类型诊断（`spec-export.test.ts` 的 `code: string | null` 直传 `expectLine`、`uitest-tools.test.ts` 的 `createCase.mock.calls[0][0]` 读法）。」
> - **spec 里写明固定窗的连带后果**（§6 或 §14，按内容归位）：⑧带 frames 的 scroll 之后指针留在 frame 内——紧随其后的不带 frames 的 scroll 会滚在该 frame 内而不是主页面（hover 的固有副作用）；⑨race 不取消驱动调用：视觉步的窗内晚命中会在后续步骤执行期间真的截图（自带 scrollIntoView），`stopOnFailure=false` 时落在页面上（act / expect 早有同类形态）；⑩被窗吞掉的错误：除 `UitestFrameError` 外全按未命中计（含非法选择器、Target closed）——非法选择器的 extract 现在等满 10 秒且只报「定位链未命中」（与 act / expect 既有口径一致；失败分类里这两句中文文案都归 `unknown`）；⑪hover 可操作性未实测：目标中心被非后代关系的浮层遮住时 hover 会等到动作超时才失败——本批没有用例覆盖，列为待核实。
> - **实现者的一次性探针结论**（供 §0.3「实测依据」参考）：FrameLocator 在 iframe 的 src 文档提交前解析不到它的 body——带 frames 的失败步补捕解析 body 天然等到真文档（三组共 95 次探针无一次取到空文档）。
> - **（执行期追加二，Task 7 / Task 8 审阅后）**：⑫`apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts:89-96` 的 `PickResult.frames` 注释仍把「act 的 scroll」列为「表单不出区块、frames 不落」的例子——同步成现状（只改注释）。⑬spec 里「编辑器不给 scroll 提供框架区块 / 不出区块」的说法不止 §5 与 §11 两处（Task 8 的实现者数到 :269、:276、:558、:559 四行）——全文搜「不出区块」「scroll」逐处核对；§17 里批 3 裁定的历史原文不改写，翻转记在新增的批 4a 一组里。

**Interfaces:**
- Consumes: Task 1–8 的终态；本计划「计划层裁定」16 条与「写计划时的实测依据」。
- Produces: 无代码接口。

- [ ] **Step 1: 改 spec**

- **§6**：标「PA 批 4a 已落地」，正文改成终态——`to` 只属于 drag（两条 refine，键序 `locators → to → frames`）；会话工具另有 `toRef`（目标须与源同 frame，否则拒绝——文案说明跨 frame 的拖拽暂不支持，两者确在同一 frame 时改用 `to` 直供；PA 批 4a Task 7 审阅后定稿）；drag 窗尽文案分源 / 目标两种；scroll 带 frames 走 `hover` + `wheel`；导出形态五个新动作与带 frames 的 scroll。
- **§4 :202**：插值那句标已落地。
- **§5、§11 的两处**「编辑器不给 scroll 提供框架区块」改成「scroll 自 4a 起进 frame：出区块、闸照查、切换动作不清 `frames`」。
- **§12 批次表**：批 4 的 4a 标已落地；4b（上传，PA5）、4c（对话框与下载，PA6）标「待写计划」。
- **§13 第 1 项**：旧端对新动作的拒收文案逐字写入；**第 2 项**：补一句「`to` 被旧端剥离无后果——旧端在 `action` 枚举上就先拒了 drag」。
- **§14**：登记三笔——drag 的第二条定位链（schema / 驱动 / 工具 / 编辑器 / 导出五处都要认识它）；定位轮询助手 `pollResolve` / `resolveWithWindow`（act、extract、元素级截图、补捕四处共用）；会话工具的 `toRef` 与跨 frame 判定。
- **§15 :494**：路径 P 写成十个场景的清单（本计划 Task 3 / 5 / 7 的断言锚文案），注明 server E2E 不变。
- **§0.3**：把本计划「写计划时的实测依据」逐条写入。
- **§17**：新增「批 4a 计划层裁定」一组，编号接着现有末号，逐条对应本计划「计划层裁定」16 条。
- 全文不写提交号（Global Constraints）。

- [ ] **Step 2: 改台账与两处注释**

`complexity-budget.md`：

- P2-5 划线移除，尾注「PA 批 4a Task 4（2026-12-12）清偿：extract / 元素级截图 10 秒窗、带 frames 的补捕 2 秒窗」。
- P2-6 划线移除，尾注「PA 批 4a Task 4（2026-12-12）清偿：带 frames 的 scroll 先 hover 框内目标再滚轮」。
- P2-10 的 (c) 划线，尾注「PA 批 4a Task 6（2026-12-12）清偿」；(a)(b)(d)(e)(f)(g) 原样保留。
- 新增一条观察（P3 级）：「act: scroll 不带 frames 时 `locators` 只做校验、不决定滚轮落点（滚轮落在指针原先所在的文档）；带 frames 时已改为 hover 目标再滚轮——两套语义不一致，是否统一待定（统一成主 frame 也 hover 会改变存量行为）」。

`uitest.api.ts:145` 注释「act 细分：click/fill/select/press/hover/scroll」改成「act 十一动作（枚举单份 `ACT_ACTIONS`）」。`specs/README.md:42` 的 PA 战线条目补「批 4a 计划：`2026-12-12-uitest-perception-action-batch4a.md`」。

- [ ] **Step 3: 核对**

Run: `git diff --stat`——三个文档、`uitest.api.ts`，加执行期追加的四个注释文件（`runner.ts`、`playwright-driver.ts`、`schema.prisma`、`recorder-host.ts`），没有别的文件；四个注释文件的 diff 里除注释与文档字符串外没有别的行。
Run: `npm run check:drift`，Expected: exit 0。
Run: `git diff -U0 -- docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md docs/architecture/complexity-budget.md docs/superpowers/specs/README.md | grep -a '^+' | grep -a -o -E '\b[0-9a-f]{8}\b'`
Expected: 无输出。有输出时逐个看——只允许是被改写的既有行里原样带过来的旧提交号，本批新写的一律换成「PA 批 4a Task N（日期）」。

Run: `npm run typecheck && npm run lint`，Expected: 0 错误。

- [ ] **Step 4: 提交**

```bash
git add docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md docs/architecture/complexity-budget.md docs/superpowers/specs/README.md apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/playwright-driver.ts apps/tianshu-desktop/prisma/schema.prisma apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts
git commit -m "docs(uitest): PA 批4a Task 9——spec §4/§5/§6/§11–§15/§17 落地回写，台账清偿 P2-5、P2-6、P2-10 (c)；五处注释同步" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## 收尾（控制器）

1. **`CLAUDE.md` 由控制器自己改**（子代理拒改）：`:40` 的「路径 A–O 十五条」改成「A–P 十六条」，括号里的清单末尾补「与 PA 批 4a 的 frame 执行面 P」。单独一个提交：`docs(uitest): PA 批4a 收尾——CLAUDE.md 路径数 A–P 十六条`。
2. **重建共享包 dist**：`npm --prefix packages/tianshu-core run build`——server E2E 与 server jest 读的是 core dist，验收前在分支头上重建一次（桌面单测与桌面 E2E 直读源码，不依赖这一步）。
3. **全量验收**（在分支头上）：
   - `npm run typecheck`、`npm run lint` → 0 错误。
   - `npm run test:packages` → 43 个文件、717 条。
   - `npm run test -w apps/tianshu-desktop -- tests/uitest/spec-export.test.ts tests/uitest/display.test.ts tests/uitest/uitest-tools.test.ts tests/uitest/step-forms.test.tsx tests/uitest/case-detail-view.test.tsx tests/uitest/steps-editor.test.tsx tests/uitest/step-timeline.test.tsx` → 5 个改动文件 43 + 14 + 141 + 84 + 54 = 336 条，另两个文件照基线。
   - 桌面 E2E → `exit=0`、PASS 50。
   - server E2E（带两个环境变量）→「结果汇总：50/50 断言组通过」、`⑥-b` 4 条。
   - `npm run check:drift` → exit 0（本批没碰双份文件）。
   - 重建 dist 之后跑两端自身的类型检查（Task 1 审阅点出：根 `npm run typecheck` 只委托桌面端）——在 `apps/tianshu-server` 下 `npx tsc --noEmit`；`npm run typecheck -w apps/tianshu-mobile`。
4. 整分支终审（照 SDD 的 final-review），然后向用户报告并让用户选合并方式（本地合并 / 保留分支 / 另行处理）；**不主动 push**。
5. 列给用户的遗留物（删不了）：`.superpowers/sdd/2026-12-12-uitest-perception-action-batch4a/` 下的七个一次性探针脚本 `tmp-probe-*.cjs`（写计划期间的真浏览器探针，不在版本管理里）。
