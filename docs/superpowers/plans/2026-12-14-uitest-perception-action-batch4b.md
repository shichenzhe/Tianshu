# PA 批 4b（PA5 文件上传）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 act 补上 `upload` 动作——文件内容内联在步骤里（文本放 `content`，二进制放 base64），驱动经 `setInputFiles` 上传，schema、驱动、会话工具、编辑器、导出、修复 prompt 六个面全链路可用；修复 prompt 里超长的上传内容用哨兵省略、保存时从既有用例回填，修复后的上传内容不丢也不被编造。

**Architecture:** core 新增两个纯模块：`upload.ts` 是契约单份（文件形态、上限、zod schema——步骤 schema 与会话工具参数面共用），`upload-omit.ts` 是修复 prompt 的省略与保存时的回填。驱动在消费端解码（照 netMock `bodyBase64` 先例），不落盘、不依赖文件系统，server 零改动。桌面侧：`uitest_act` 加 `files`，`uitest_save_case` 做哨兵回填与内容保全；编辑器出文件列表与「选取本机文件」（对话框与读文件都在主进程，渲染层传不了路径）；导出对短文本内联渲染、其余注释占位。

**Tech Stack:** TypeScript、zod 4、vitest（core 与桌面单测）、React 19 + react-i18next + Tailwind 4（表单）、Sonner（toast）、Electron `dialog`（主进程文件对话框）、playwright-core 1.65.1（真浏览器 E2E，Windows 版 chromium-1255）。

**Spec:** `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§7 :346–376 是本批正文；§2.3 :124–130 定了内容内联；§0.3 :41–42 是上传相关的实测事实；§10 第 12 条 :426 把录制折叠划给批 5；§12 :457–479 的批次表；§13 第 8、9 项 :496–497 是待实证的契约；§14 :512、:526 的登记；§15 :544–545、:552 的测试策略；§16 :572 把上传列表排版留给构建者；§17 #5 :586 是哨兵方案的出处；§18.2 :661 是用户对上限的裁定）。

## Global Constraints

- **既有十一个动作的行为不变**：驱动调用形状、失败文案、摘要与导出产物逐字不变；`parseSteps` 对不含 `upload` / `files` 的步骤往返逐键等值的不变式不动。
- **兼容边界**：本批新增一个 act 枚举值 `upload` 与可选字段 `files`。旧端（当前 main 的 core dist）对 `upload` 的拒收文案实测为 `uitest 步骤校验失败：0.action: Invalid option: expected one of "click"|"fill"|"select"|"press"|"hover"|"scroll"|"dblclick"|"rightclick"|"check"|"uncheck"|"drag"`——显式拒收、不静默；`click` 带 `files` 通过校验且 `files` 被剥离（新 schema 只允许 upload 带 `files`，合法的 upload 步到不了旧端的执行面）。本批不做混版本能力门控（台账 P2-9 仍开放）。`@tianshu/protocol` 零改动；不碰 v1 快照与迁移；本批不新增数据库列；server 零改动。
- **上限取 spec 数值、不自行收紧**：每步 1–10 个文件；单文件 `content` ≤ 128,000 字符（按 JS 字符串长度，即 UTF-16 码元）；单步 `content` 合计 ≤ 256,000 字符；修复 prompt 的省略阈值 200 字符；哨兵串逐字是 `<<content-omitted>>`。
- **反目标（spec §1 :97）**：不给 AI 开放读取本机任意路径的能力。`uitest_act` 没有路径参数；「选取本机文件」通道不接收渲染层传入的路径，对话框与读文件都发生在主进程。
- Playwright 的未文档化行为一律以实测为准，实测数据见下文「写计划时的实测依据」。
- 用户可见文案一律走 `t("uitest:…")`，zh-CN 与 en-US 同时加；禁止硬编码颜色（用 `border-border/50`、`rounded-lg`、`hover:bg-primary-subtle hover:text-primary hover:border-primary/30`、`text-muted-foreground` 等主题类）。
- Prettier 3 默认配置；生产代码禁用 `console`（E2E 脚本里既有的 `console.log` 不在此列）；新函数不超过 20 行（React 组件照既有表单组件的体量拆子组件）；同样的代码出现两次即抽函数。
- 定位器最小面类型的名字是 `PlaywrightLocatorLike`——`Playwright` 后面是**大写 `L`**（定义在 `playwright-driver.ts:110`）。
- 提交信息格式 `<type>(uitest): PA 批4b Task N——<中文描述>`，末行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；在分支 `uitest-pa-batch4b` 上提交，不直接提交 `main`，不 push。
- **本批改到的文档不写提交号**：需要指代某次改动时写「PA 批 4b Task N（日期）」。提交号只留 git log 与 SDD 台账。
- 验证命令：core 单测 `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/<文件>`；桌面单测 `npm run test -w apps/tianshu-desktop -- tests/uitest/<文件>`；`npm run typecheck`、`npm run lint`；桌面 E2E `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'`（约 3 分钟）；全量 `npm run test:packages`（不与别的测试并行）。
- 命令一律前台跑；不把输出重定向进日志文件；不读 `node_modules` 里的文件；不 `ls` / 读系统临时目录；被拒的命令不重试、不换手段绕过。删除类清理做不了就列给控制器。
- 改任何被测试钉住的文案之前，先在该测试文件里搜钉子。

## Review Focus

spec 暗示、但没有哪个任务的常规测试覆盖、最可能坑到使用者的五类输入：

1. **修复 prompt 省略后，模型把哨兵交回时步序号或文件序号对不上**（在失败步前增删了步骤或文件）——合理预期：保存失败并指明哪一步哪个文件对不上、怎么恢复；不静默丢内容，也不回填成别的文件。测试：Task 3「步序号平移 → 抛，文案指明位置与原因」「文件序号越界 / 文件名不一致 / 既有内容为空 → 各自的原因」；Task 4「新建模式 + 显式 steps 带哨兵 → fail」「更新模式：同位步不是 upload → fail，用例与验证重放都没写」。
2. **修复里模型把被省略的上传内容编造、或整步丢掉**（`steps` 省略时轨迹里根本没有这一步）——合理预期：heal 触发的保存拒绝并说明出路，不落一份内容被改写的用例。测试：Task 3「既有长内容被改写 → 抛」「上传步被删 / 步序号平移 / 文件被删 → 抛」；Task 4「heal 触发：既有长内容被改写 → fail」「heal 触发：轨迹里没有上传步 → fail」。
3. **模型把哨兵当真实内容交给 `uitest_act`**——合理预期：拒绝执行、不进轨迹、说明该怎么办；页面上不会多出一个 20 字符的假文件。测试：Task 4「files 含省略哨兵 → fail，未执行、不进轨迹」；Task 9 路径 P「按 ref 上传」的哨兵段。
4. **用户一次选中多个本机文件，有的超单文件上限、合起来超单步上限**——合理预期：放得下的照常加入，放不下的指名原因；不留下半截步骤。测试：Task 7「超过 96,000 字节 → rejected tooLarge、不读内容」「恰好 96,000 字节 → 通过」「读取失败 → unreadable，其余照常」；Task 8「超出单步上限 / 个数上限的进 overflow」与表单的「超限 toast」。
5. **上传目标不是规规矩矩的可见文件输入**——自定义上传按钮把原生输入藏起来是常见形态，要能传；不带 `multiple` 的输入给两个文件、定位到的不是文件输入，要明确失败且页面不被改动。测试：Task 9 路径 P「上传」（隐藏输入 + base64 + frame 内）与「上传被拒」（两个文件打非 multiple 输入、定位到非输入元素）。

另有多类已有任务覆盖：`files` 的搭配与上限（Task 1、Task 4）；块内上传步的省略与回填（Task 3）；导出的 base64 / 超长占位（Task 5）；省略后不再触发窗口收窄（Task 6）。

## 写计划时的实测依据

真浏览器实测（Windows 版 chromium-1255 / Chromium 159.0.8154.6 / playwright-core 1.65.1，headless，2026-12-14）。Task 10 把这些写进 spec §0.3。

- **快照里文件输入恒为 `- button "Choose File"`**（`disabled` 时带 `[disabled]`）——与 context 的 `locale`、启动参数 `--lang=zh-CN` 都无关（四种组合实测）；`display:none` 的文件输入不出现在 aria 快照里（要用 css 一类定位）。`getByRole("button", { name: "Choose File" })` 命中文件输入，能 `setInputFiles`（约 13ms）。**spec §0.3 :42「名称随 locale 变」在 Playwright 自算的名字下不成立**，Task 10 勘正。
- **`setInputFiles` 不做可操作性检查**：`display:none`、`visibility:hidden` + `opacity:0`、`disabled` 的输入都照常可传（约 5ms）；`accept` 属性不校验。
- **三类明确拒绝**（都不执行、页面不变）：两个文件打非 `multiple` 输入 → `Non-multiple file input can only accept single file`（约 6ms）；定位到非输入元素 → `Node is not an HTMLInputElement`（约 4ms）；定位命中多个 → `strict mode violation: … resolved to N elements`（约 7ms）。零命中等到超时。
- **0 字节文件可传**；`input` 与 `change` 事件都触发；中文文件名与中文内容往返一致。
- **不给 `mimeType` 时浏览器按扩展名推断**：`a.csv` → `text/csv`、`p.png` → `image/png`、`x.bin` 与无扩展名 → `application/octet-stream`、`d.JSON` → `application/json`、`m.pdf` → `application/pdf`、`e.xlsx` → `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`；显式给的 `mimeType` 原样生效。
- **base64**：96,000 字节 → 128,000 字符，解码逐字节一致，上传约 16ms。同源 iframe 内经 `contentFrame()` 链上传正常（约 55ms）。
- **路径 P 的夹具与断言已预核**：计划里 Task 9 的夹具 HTML、页面脚本、步骤与期望串在真页面上跑过——`goto` / `expect` 走当前 main 的 core dist（`runTestSteps` + `makePlaywrightDriver`），上传段用计划里 `uploadStep` 的逐字逻辑。主文档读回 `files|a.csv|8|text/csv|448|x,y⏎1,2⏎;files|p.png|8|image/png|425|`，框内读回 `files|f1.txt|9|text/plain|877|frame one`，五条断言经真 runner 全 passed；把字节和改成 999 后断言 failed（有判别力）。
- **体积（§13 第 8 项，算的）**：单个顶格上传步（`content` 合计 256,000 字符）的 `stepsJson` 为 256,147–512,147 字符（随需转义的字符比例变化），经加密中继发布的帧 0.33–1.30 MiB；十个顶格上传步：类 base64 内容 3.26 MiB、CSV 样 3.91 MiB、JSON 样 4.48 MiB、全双引号 13.02 MiB——中继 ws 的单帧上限是 4MiB（`apps/tianshu-server/src/relay/relay-main.ts:348`，传输层没有发送前的大小检查），直连的 Fastify `bodyLimit` 是 16MB、不受影响。中文文本顶格 128,000 字符 = 384,000 UTF-8 字节。桌面 `listCases` 返回整行（含 `stepsJson`，没有 slim 形态）；server 中心库列表已不含 `stepsJson`。
- **旧端实证**（当前 main 的 core dist）：`action: "upload"` 拒收文案见 Global Constraints；`click` 带 `files` 通过且 `files` 被剥离。
- **类型检查点**：core `playwright-driver.test.ts` 的 `makeMockLocator`（:63）与桌面 `uitest-tools.test.ts` 的 `makeLocator`（:128）是仅有的两份带方法表的替身 locator——最小面加必须成员后要补 `setInputFiles`；`tests/lib/uitest-frame-fake.ts` 经 `as unknown as Page` 断言，不受影响。穷举 `switch (step.action)` 只有两处：`spec-export.ts:171`（`actLines`，无 `default`）与 `playwright-driver.ts:602`（`runActAction`，有 `default`）。
- 基线（2026-12-14，批 4b 之前的 main，工作树干净）：core `schema.test.ts` 66、`interpolate.test.ts` 20、`playwright-driver.test.ts` 110；桌面 `uitest-tools.test.ts` 143、`spec-export.test.ts` 44、`display.test.ts` 14、`step-forms.test.tsx` 84、`run-detail.test.tsx` 28、`uitest-ipc.test.ts` 130、`case-detail-view.test.tsx` 55、`steps-editor.test.tsx` 37、`step-timeline.test.tsx` 7；`npm run test:packages` 717（43 个文件）；桌面 E2E 50/50；server E2E 50/50；typecheck 0、lint 0。

## 计划层裁定

以下是对 spec 的细化或偏离，执行时按此为准；审阅计划时可直接否决。Task 10 把它们登记进 spec §17。

1. **E2E 进路径 P、不新增路径**：spec §15 路径 P 那一条写明「带内容的上传……随批 4b / 4c 在本路径补」。路径 P 加三个场景（上传、上传被拒、按 ref 上传），`CLAUDE.md` 的路径数仍是 A–P 十六条。
2. **「选取本机文件」恒写 base64**（`contentBase64: true`），不推断 `mimeType`（不给时浏览器按扩展名推断——实测）；原始字节上限 96,000（base64 后恰为 128,000 字符）。编辑器里 base64 行不出内容文本框，出一行只读摘要；手写内容的行是纯文本。
3. **通道 `uitest:pickUploadFiles` 不收任何入参**：对话框、`stat`、读文件都在主进程（反目标）；返回 `{ files, rejected }`，单个文件超限或读不了不拖累其余文件。
4. **哨兵规则比 spec 字面多三处收紧**（spec §7 只写了「按步序号 + 文件序号回填、对不上或新建模式就失败」）：(a) 回填时文件名须与既有用例一致——防止步序号碰巧对上时回填成别的文件；(b) **heal 触发的更新保存做内容保全校验**：既有用例里被省略过的文件（`content` 超过 200 字符）须在新步骤的同一位置逐字保留，否则保存失败——覆盖「模型编造内容」「整步删掉」「`steps` 省略时轨迹里没有这一步」三种 spec 没写的丢失形态；短内容文件不受此限（修复 prompt 里有原文，模型可以正当改写）；(c) `uitest_act` 拒绝哨兵内容——不执行、不进轨迹。
5. **「同位」对块内步骤递归成立**：`loop` 的循环体、`branch` 的 then / else 块内按「块内步序号」同样回填与校验；报错位置写成「第 2 步的 then 块第 1 步的第 1 个文件」。
6. **省略先于窗口**：修复 prompt 先把超长内容换成哨兵，再判总长是否超过 1900——spec 没写先后；先省略后，带大上传步的短用例不再被收成窗口。
7. **`uitest_act` 的成功回喂不带文件数**（`已执行 upload` 或 `已执行 upload（ref e5）`）。
8. **导出的内联阈值 2,000 字符**（spec 只说「短文本」）：全部文件都是不超过它的纯文本时渲染成 `setInputFiles([{ name, mimeType, buffer }])`；含 base64 或超长内容的整步注释占位、列出文件名。
9. **驱动对空内容文件快速失败**：`files` 缺省或某个文件 `content` 为空（录制占位没补）时抛错指名文件、不调 `setInputFiles`——不上传一个 0 字节的文件冒充成功。
10. **`contentBase64: true` 时 `content` 须是合法 base64**，在 schema 解析期拒收（`Buffer.from(…, "base64")` 对非法输入静默解出垃圾）。
11. **`files` 整体不参与插值**（`name` / `mimeType` / `content` 里的 `${x}` 原样保留）——spec §15 只写了不插 `content`。
12. **录制折叠留给批 5**（spec §10 第 12 条）：本批只做「编辑器把空内容判为不完整」与裁定 9 的运行期快速失败。
13. **server 零改动、server E2E 不加场景**：执行核的改动经 core dist 到达 server；Linux Docker 基座本机仍走不到（台账 P2-9 的证据边界不变）。
14. **上限不因 §13 第 8 项的实测收紧**：单个顶格上传步在存储、IPC、直连发布、加密中继发布下都放得下；一个用例里塞到十个左右顶格文本上传步时，经加密中继发布会撞 4MiB 单帧上限（直连不受影响）——作为已知边界登记台账（存量传输层上限，本批不加发送前检查、不加用例级总量上限）。
15. **桌面用例列表查询仍带回 `stepsJson`**（存量；上传内容内联后列表体积随之增长）——观察入台账，不在本批改。
16. **注释里不再写动作个数**：`uitest-tools.ts:58`、`uitest.api.ts:145`、`step-forms.tsx:39`、`:451`、`prisma/schema.prisma:658` 的「十一动作 / 11 项」改成不带数字的说法，枚举再扩张时不用再改（Prisma Client 生成物的重生成仍待用户定夺，本批不处理）。
17. **本批文档不写提交号。**

## 执行须知

- 在分支 `uitest-pa-batch4b` 上做（自 `main` 切出）；分支上的首个提交只含本计划文件（`docs(uitest): PA 批4b 执行计划——文件上传（10 个任务、17 条计划层裁定）`）。任务按 1 → 10 串行，后一个任务消费前一个的 Interfaces。
- 驱动单测在 fake timers 下跑；本批的上传用例不涉及轮询窗，直接 `await` 即可。带 `frames` 的用例照 `playwright-driver.test.ts` 里「act drag 带 frames」那条的装配（`makeMockPage` × 2 + `mountFrame(top, inner)` + 该 describe 的 `level`）。
- 桌面 E2E 经钩子读 core 源码，不需要重建 dist；server E2E 读的是 core dist。E2E 脚本在 `npm run typecheck` 的第三段（`tsconfig.e2e.json`）里过 tsc——**E2E 片段必须类型干净**。
- 桌面 `tests/uitest/*.ts` 单测不在 `npm run typecheck` 门内（台账 P3-3：`tsconfig.witness.json` 只圈 `.tsx`）——`.ts` 单测的类型由控制器用一次性 tsconfig 核；实现者至少保证 `npm run lint` 0 错误。
- 桌面 E2E 的汇总行打印在逐条列表**之前**，要计数用变量捕获；看哪些场景红用 `echo "$out" | grep -a '^  FAIL'`。
- vitest 路径过滤写错扩展名不报错、静默少跑文件——每次按**文件数与条数**核对结果。
- 桌面 `tests/uitest` 全目录有已知红（Windows 环境基线）——验收只跑改动相关的测试文件。
- **导入错误不算逐条红**：既有测试文件因为新导入（新模块、新导出名）加载失败时，先落最小空壳（常量先于 schema、函数签名先于实现）再跑一遍，逐条确认红绿后才写实现。
- **每条新用例提交前做一次变异验证**：把对应的实现临时改错，确认这条用例会红，再改回。E2E 场景一个任务合并成一次变异跑。变异体不得进提交，结果写进报告。还原用反向 Edit，不要用 `git checkout -- <文件>` 或 `git restore`。
- 计划里的测试代码块与 prettier 冲突时（`npm run lint` 的 `prettier/prettier` 是 error 级），以 prettier 的格式化结果为准——只重排换行，语句、数值、文案不变。
- 会话工具入参的 zod 校验发生在调用方，不在 `execute` 里——单测参数面用 `tool.parameters.safeParse`；跨字段的约束（`files` 与 `action` 的搭配、哨兵内容）在 `execute` 里判。
- `uitest_save_case` 单测里的桩仓储 `repo.getCase` 缺省不带 `stepsJson`——本批新增的回填与保全逻辑要能容忍 `stepsJson` 缺失（按「既有用例没有步骤」处理），既有用例才不会被带红。
- 每个任务收尾跑 `npm run typecheck` 与 `npm run lint`，均 0 错误。

## 文件结构

| 文件 | 职责 | 动它的任务 |
| --- | --- | --- |
| `packages/tianshu-core/src/uitest/upload.ts`（新建） | 契约单份：文件形态、上限、哨兵常量、zod schema、选取结果形状 | 1 |
| `packages/tianshu-core/src/uitest/upload-omit.ts`（新建） | 修复 prompt 的省略、保存时的回填与内容保全（纯函数） | 3 |
| `packages/tianshu-core/src/uitest/schema.ts` | 步骤类型与 zod：`upload` 枚举、`files` 字段与两条 refine | 1 |
| `packages/tianshu-core/src/uitest/playwright-driver.ts` | 驱动：`setInputFiles`、base64 解码、空内容快速失败 | 2 |
| `packages/tianshu-core/src/index.ts` | 两个新模块的再导出 | 1、3 |
| `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts` | 会话工具：`uitest_act` 的 `files`、`uitest_save_case` 的回填与保全 | 4 |
| `apps/tianshu-desktop/electron/domains/ai/uitest/upload-pick.ts`（新建） | 「选取本机文件」的纯逻辑：逐个 `stat`、读、转 base64、超限分拣 | 7 |
| `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts` | 通道 `uitest:pickUploadFiles`（对话框 + 调上条） | 7 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts` | 渲染层入口 `UitestApi.pickUploadFiles` | 7 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/heal-prompt.ts` | 修复 prompt：先省略再判长、带回填说明 | 6 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts` | 导出：upload 的内联渲染与注释占位 | 1（中间态）、5 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts` | 摘要：upload 列文件名 | 5 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/upload-files.ts`（新建） | 编辑器纯逻辑：选中的文件并入现有列表时分拣 | 8 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/upload-files-field.tsx`（新建） | 编辑器：上传文件列表、两个入口按钮、完整度谓词 | 8 |
| `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx` | 编辑器接线：切换动作的键增删、完整度闸、`ActForm` 挂载 | 8 |
| `apps/tianshu-desktop/src-react/i18n/locales/{zh-CN,en-US}/uitest.json` | `heal.*` 两条、`editor.*` 十六条 | 6、8 |
| `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts` | E2E 路径 P：上传夹具、三个场景、注册、文件头 | 9 |
| `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`、`docs/architecture/complexity-budget.md`、`docs/superpowers/specs/README.md` | 设计文档落地回写、台账登记 | 10 |

---

### Task 1: core——upload 契约（枚举、`files` 字段、上限）

**Files:**
- Create: `packages/tianshu-core/src/uitest/upload.ts`
- Modify: `packages/tianshu-core/src/uitest/schema.ts:25-29`（头注释）、`:63-75`（`ACT_ACTIONS`）、`:79-91`（act 臂类型）、`:239-262`（zod act 臂）
- Modify: `packages/tianshu-core/src/index.ts:159` 之后（再导出 `./uitest/upload`，带一行注释）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts:158-197`（`actLines` 改签名并加 `upload` 的中间态占位）、`:365-366`（`renderStep` 传 `index`）
- Modify（注释去掉动作个数）: `apps/tianshu-desktop/prisma/schema.prisma:658`
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`（66 → 77）、`interpolate.test.ts`（20 → 22）、新建 `upload.test.ts`（3）、`apps/tianshu-desktop/tests/uitest/spec-export.test.ts`（44 → 45，中间态守护用例，Task 5 删）

**Interfaces:**
- Consumes: 无（本批第一个任务）。
- Produces:
  - `upload.ts` 导出：
    - `export const UPLOAD_MAX_FILES = 10;`
    - `export const UPLOAD_FILE_CONTENT_MAX = 128_000;`
    - `export const UPLOAD_STEP_CONTENT_MAX = 256_000;`
    - `export const UPLOAD_FILE_MAX_BYTES = 96_000;`（= base64 后 128,000 字符的原始字节数；Task 7 用）
    - `export const UPLOAD_CONTENT_OMITTED = "<<content-omitted>>";`（Task 3–4、6、9 用）
    - `export const HEAL_UPLOAD_CONTENT_LIMIT = 200;`（Task 3、6 用）
    - `export interface UitestUploadFile { name: string; mimeType?: string; content: string; contentBase64?: boolean; }`
    - `export interface UitestUploadPickResult { files: UitestUploadFile[]; rejected: Array<{ name: string; reason: "tooLarge" | "unreadable" }>; }`（Task 7–8 用；两端共享故放 core）
    - `export const uitestUploadFileSchema: z.ZodType<UitestUploadFile>;`
    - `export const uitestUploadFilesSchema: z.ZodType<UitestUploadFile[]>;`
  - `ACT_ACTIONS` 末尾追加 `"upload"`（12 项，前 11 项不动）；act 臂类型加 `files?: UitestUploadFile[]`（注释：仅 upload 可带、upload 必填；内容内联）；zod act 臂在 `frames` 之后登记 `files: uitestUploadFilesSchema.optional()`——产物键序 `kind, action, locators, to, frames, files, value, timeoutMs`；文件键序 `name, mimeType, content, contentBase64`。
  - `parseSteps` 对 `files` 的文案（路径都落在 `files` 上）：`upload 动作必须提供 files（上传文件列表）`、`只有 upload 动作可以带 files（上传文件）`。

- [ ] **Step 1: 写失败的测试**

`schema.test.ts`：把「ACT_ACTIONS 共 11 项，前 6 项与既有枚举同序」改成 12 项（`"drag"` 之后加 `"upload"`，标题改「共 12 项」）；另加一行 `import { UPLOAD_FILE_CONTENT_MAX, UPLOAD_MAX_FILES, UPLOAD_STEP_CONTENT_MAX } from "./upload";`（断言文案用常量拼）；文件末尾追加：

```ts
// PA 批 4b Task 1 追加：act 的 upload 与文件列表 files——upload 必带 files、
// 非 upload 不得带、个数与内容上限、文件名形态、base64 合法性、录制占位放行。
describe("act upload 与文件列表（PA 批 4b）", () => {
  const item: LocatorChain = [{ by: "css", selector: "#files" }];
  const upload = (files: unknown, extra: Record<string, unknown> = {}) =>
    JSON.stringify([{ kind: "act", action: "upload", locators: item, files, ...extra }]);
  const csv = { name: "a.csv", mimeType: "text/csv", content: "x,y\n" };

  it("upload 带 files 往返等值；产物键序为登记序（files 在 frames 之后），文件键序 name/mimeType/content/contentBase64", () => {
    const file = { name: "a.csv", mimeType: "text/csv", content: "x,y\n", contentBase64: false };
    const level = [[{ by: "css", selector: "#outer" }]];
    const out = parseSteps(upload([file], { timeoutMs: 3000, frames: level }));
    expect(out).toEqual([{ kind: "act", action: "upload", locators: item, frames: level, files: [file], timeoutMs: 3000 }]);
    expect(Object.keys(out[0])).toEqual(["kind", "action", "locators", "frames", "files", "timeoutMs"]);
    const files = (out[0] as Extract<UitestStep, { kind: "act" }>).files ?? [];
    expect(Object.keys(files[0] as object)).toEqual(["name", "mimeType", "content", "contentBase64"]);
  });
```

同一段里接着写（断言用 `toThrow`，钉的是 `parseSteps` 的完整文案前缀）：

- 「upload 不带 files 拒收，原因指明 files」→ `0.files: upload 动作必须提供 files（上传文件列表）`
- 「非 upload 动作带 files 拒收（不留到运行期静默忽略）」（`click` 带 `files: [csv]`）→ `0.files: 只有 upload 动作可以带 files（上传文件）`
- 两条：「files 为空数组拒收」→ `0.files: upload 至少要有一个文件`；「11 个文件拒收」→ `` `0.files: upload 每步最多 ${UPLOAD_MAX_FILES} 个文件` ``
- 「单个文件 content 超 128,000 字符拒收；恰好 128,000 通过」→ `` `0.files.0.content: 单个上传文件的内容不能超过 ${UPLOAD_FILE_CONTENT_MAX} 字符` ``
- 「两个 128,000 加一个字符：合计超限拒收」→ `` `0.files: upload 一步的内容合计不能超过 ${UPLOAD_STEP_CONTENT_MAX} 字符` ``
- 两条：「文件名含 / 或 \ 拒收」→ `0.files.0.name: 上传文件的 name 须是纯文件名（不含 / 与 \）`（运行期串里恰一个反斜杠；测试源码写成 `"…（不含 / 与 \\）"`，与 schema 的文案常量同形）；「空文件名拒收」→ `0.files.0.name: 上传文件的 name 不能为空`
- 「contentBase64 为 true 而 content 不是 base64 → 拒收；合法 base64 通过」→ `` `0.files.0.content: contentBase64 为 true 时 content 须是合法 base64` ``
- 「content 空串放行（录制占位，完整性交给编辑器与驱动）」→ `parseSteps(upload([{ name: "a.csv", content: "" }]))` 等于入参结构

`upload.test.ts`（新建）：

```ts
import { describe, expect, it } from "vitest";
import {
  HEAL_UPLOAD_CONTENT_LIMIT,
  UPLOAD_CONTENT_OMITTED,
  UPLOAD_FILE_CONTENT_MAX,
  UPLOAD_FILE_MAX_BYTES,
  UPLOAD_MAX_FILES,
  UPLOAD_STEP_CONTENT_MAX,
  uitestUploadFileSchema,
} from "./upload";

// PA 批 4b Task 1：upload 契约的常量与 base64 规则。
describe("upload 契约（PA 批 4b）", () => {
  it("上限取 spec 数值；96,000 字节的 base64 恰为 128,000 字符", () => {
    expect([UPLOAD_MAX_FILES, UPLOAD_FILE_CONTENT_MAX, UPLOAD_STEP_CONTENT_MAX, HEAL_UPLOAD_CONTENT_LIMIT]).toEqual([10, 128_000, 256_000, 200]);
    expect(UPLOAD_FILE_MAX_BYTES).toBe(96_000);
    expect(Buffer.alloc(UPLOAD_FILE_MAX_BYTES).toString("base64")).toHaveLength(UPLOAD_FILE_CONTENT_MAX);
    expect(Buffer.alloc(UPLOAD_FILE_MAX_BYTES + 1).toString("base64")).toHaveLength(UPLOAD_FILE_CONTENT_MAX + 4);
    expect(UPLOAD_CONTENT_OMITTED).toBe("<<content-omitted>>");
  });

  it("base64 规则：空串、一组 / 两组 / 三组结尾的合法形态通过，缺位或含非法字符不通过", () => {
    for (const content of ["", "QQ==", "QUJD", "QUJDRA=="]) {
      expect(uitestUploadFileSchema.safeParse({ name: "a", content, contentBase64: true }).success, content).toBe(true);
    }
    for (const content of ["A", "QUJDRA=", "QUJD RA==", "===="]) {
      expect(uitestUploadFileSchema.safeParse({ name: "a", content, contentBase64: true }).success, content).toBe(false);
    }
  });

  it("contentBase64 不为 true 时 content 不受 base64 规则约束", () => {
    expect(uitestUploadFileSchema.safeParse({ name: "a", content: "不是 base64" }).success).toBe(true);
    expect(uitestUploadFileSchema.safeParse({ name: "a", content: "不是 base64", contentBase64: false }).success).toBe(true);
  });
});
```

`interpolate.test.ts` 末尾追加两条守护用例（照该文件既有的 `interpolateStep` 用例写法：步骤对象字面量直接交给 `interpolateStep`、不经 `parseSteps`；变量池给 `{ who: "张三" }`）：

- 「upload 的 files 整体不插值：name / mimeType / content 里的 `${who}` 原样保留；locators 照插」
- 「upload 的 files 原对象逐键等值带过（含 contentBase64）」

`spec-export.test.ts` 末尾追加中间态守护用例：

```ts
// PA 批 4b Task 1 中间态：枚举扩张后 actLines 立刻要认识 upload；真映射由 Task 5 接入后删除本条。
describe("spec-export upload 的中间态（PA 批 4b）", () => {
  it("upload 导出为注释占位（Task 5 换成真映射后本条删除）", () => {
    const { code, error } = buildSpecSource({
      name: "上传",
      baseUrl: null,
      stepsJson: JSON.stringify([{ kind: "act", action: "upload", locators: [{ by: "css", selector: "#files" }], files: [{ name: "a.txt", content: "hi" }], }, { kind: "goto", url: "/" }]),
    });
    expect(error).toBeNull();
    expectLine(code!, "// TODO: 步骤 1（act）无法自动映射：upload 的导出模板随后接入（PA 批 4b 中间态）——请在天枢内重放");
  });
});
```

（这条用例同时钉住步序号 `步骤 1`——`actLines` 此前拿不到 `index`。）

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/uitest/interpolate.test.ts packages/tianshu-core/src/uitest/upload.test.ts`
Expected: 导入错误不算逐条红。`upload.test.ts` 是新文件、因模块不存在整文件红；`schema.test.ts` 此刻同样因 `./upload` 不存在而加载失败——**先落 Step 3 里 `upload.ts` 的常量部分**（五个数值常量加哨兵串，不含 schema）再跑一遍：`schema.test.ts` 新增 11 条全红（枚举不含 upload、schema 不识别 files）、改写的那条（12 项）红；`interpolate.test.ts` 新增 2 条是守护用例、跑即绿（运行期 `...step` 展开已带过 `files`；类型上成立要等 Step 3）。

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/spec-export.test.ts`
Expected: 新增 1 条红（产物不是占位注释——`actLines` 还没处理 upload）。

- [ ] **Step 3: 实现 `upload.ts` 与 schema 改动**

`upload.ts`（常量已在 Step 2 先落；文件头注释写明：契约单份；内容内联；驱动在消费端解码；省略与回填在 `upload-omit.ts`）。zod 部分的形状（`.refine` 用 `{ message, path }` 对象形式——照 act 臂既有的两条）：

```ts
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** 上传文件：name 须是纯文件名；content 必填（录制占位为空串）；base64 合法性在解析期守 */
export const uitestUploadFileSchema: z.ZodType<UitestUploadFile> = z.object({
  name: z.string()
    .min(1, "上传文件的 name 不能为空")
    .refine((name) => !/[\\/]/.test(name), {
      message: "上传文件的 name 须是纯文件名（不含 / 与 \\）",
    }),
  mimeType: z.string().optional(),
  content: z.string().max(UPLOAD_FILE_CONTENT_MAX, `单个上传文件的内容不能超过 ${UPLOAD_FILE_CONTENT_MAX} 字符`),
  contentBase64: z.boolean().optional(),
}).refine((file) => file.contentBase64 !== true || BASE64_RE.test(file.content), {
  message: "contentBase64 为 true 时 content 须是合法 base64",
  path: ["content"],
});

/** 一步的文件列表：1–10 个、content 合计不超上限 */
export const uitestUploadFilesSchema: z.ZodType<UitestUploadFile[]> = z
  .array(uitestUploadFileSchema)
  .min(1, "upload 至少要有一个文件")
  .max(UPLOAD_MAX_FILES, `upload 每步最多 ${UPLOAD_MAX_FILES} 个文件`)
  .refine(
    (files) => files.reduce((sum, file) => sum + file.content.length, 0) <= UPLOAD_STEP_CONTENT_MAX,
    { message: `upload 一步的内容合计不能超过 ${UPLOAD_STEP_CONTENT_MAX} 字符` },
  );
```

`schema.ts`：

- 头注释追加一条「PA 批 4b」要点；`ACT_ACTIONS` 末尾加 `"upload"`。
- act 臂类型在 `frames?` 之后加 `files?: UitestUploadFile[]`（`import { type UitestUploadFile, uitestUploadFilesSchema } from "./upload"`——`upload.ts` 不在运行时依赖 `schema.ts`，无循环）。
- zod act 臂在 `frames: framePathSchema,` 之后登记 `files: uitestUploadFilesSchema.optional()`，并追加两条 refine（`path: ["files"]`）：`s.action !== "upload" || s.files !== undefined` → `upload 动作必须提供 files（上传文件列表）`；`s.action === "upload" || s.files === undefined` → `只有 upload 动作可以带 files（上传文件）`。
- `index.ts` 末尾追加 `export * from "./uitest/upload";`（上方一行注释）。

`spec-export.ts`：`actLines` 改签名为 `actLines(step: ActStep, index: number): string[]`，加一个臂 `case "upload": return unmappedLines(step, index, "upload 的导出模板随后接入（PA 批 4b 中间态）");`；`renderStep` 的 `case "act"` 改为 `return actLines(step, index);`。

`prisma/schema.prisma:658` 的注释改成不带个数的说法：`// act 动作（枚举单份 core 的 ACT_ACTIONS）`。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2 的两条。Expected: core 三个文件全绿——schema 77、interpolate 22、upload 3；桌面 spec-export 45。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误（`actLines` 拿到 `index` 后穷举性恢复；`.ts` 单测的类型由控制器另核）。

- [ ] **Step 5: 变异验证（结果写进报告）**

- 把 `uitestUploadFilesSchema` 的合计上限改成 `<= UPLOAD_STEP_CONTENT_MAX + 1` → 「合计超限拒收」红。
- 把 base64 规则改成恒真 → schema「不是 base64 → 拒收」红、`upload.test.ts` 第二条红。
- 把「只有 upload 动作可以带 files」的 refine 去掉 → 「非 upload 带 files 拒收」红。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/uitest/upload.ts packages/tianshu-core/src/uitest/upload.test.ts packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/uitest/interpolate.test.ts packages/tianshu-core/src/index.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts apps/tianshu-desktop/tests/uitest/spec-export.test.ts apps/tianshu-desktop/prisma/schema.prisma
git commit -m "feat(uitest): PA 批4b Task 1——core 上传契约（upload 动作、files 字段与上限）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: core 驱动——执行 upload

**Files:**
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts:104-130`（`PlaywrightLocatorLike` 增必须成员 `setInputFiles` 与头注释）、`:594-612`（`runActAction` 的头注释与 switch）、`:640-648` 之后（新增 `uploadStep`、`uploadPayload`）
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`（`makeMockLocator` 增 `setInputFiles`；110 → 115）

**Interfaces:**
- Consumes: Task 1 的 `ActStep`（`files?: UitestUploadFile[]`）与 `UitestUploadFile` 类型。
- Produces:
  - `PlaywrightLocatorLike` 的必须成员多一个 `"setInputFiles"`。
  - `uploadStep(locator: PlaywrightLocatorLike, files: UitestUploadFile[]): Promise<void>`——抛两类 `Error`：`upload 步没有文件`（`files` 为空）、`` `upload 的第 ${index + 1} 个上传文件「${file.name}」内容为空——录制来的上传步须先在编辑器里补上内容` ``。
  - 驱动对每个文件交给 `setInputFiles` 的形状：`{ name, mimeType?, buffer }`——`contentBase64 === true` 时 `Buffer.from(content, "base64")`，否则 `Buffer.from(content, "utf8")`；不给 `mimeType` 的文件不带该键。

- [ ] **Step 1: 写失败的测试**

`makeMockLocator` 在 `dragTo` 之后加一行 `setInputFiles: vi.fn(async () => {}),`（注释：PA 批 4b 上传的消费面）。文件里「act drag」那一组之后追加：

```ts
// PA 批 4b Task 2 追加：act upload——文件按 { name, mimeType, buffer } 交给 setInputFiles，
// 文本按 utf8、base64 在消费端解码；空内容文件在触达页面前快速失败。
describe("act upload（PA 批 4b）", () => {
  const csv = { name: "a.csv", mimeType: "text/csv", content: "x,y\n" };
  const png = { name: "p.png", content: Buffer.from([137, 80, 78, 71]).toString("base64"), contentBase64: true as const };
  const uploadStepOf = (
    files: UitestUploadFile[],
    extra: Record<string, unknown> = {},
  ): DriverActStep =>
    ({
      kind: "act",
      action: "upload",
      locators: [{ by: "testId", id: "files" }],
      files,
      ...extra,
    }) as DriverActStep;
```

用例（都在 fake timers 之外直接 `await`——该 describe 不在 `vi.useFakeTimers()` 的作用域里；若落在作用域内，照文件里其它 describe 的做法在开头 `vi.useRealTimers()`）：

- 「文本与 base64 各一个文件 → setInputFiles 收到两个 payload，base64 的 buffer 逐字节还原」
  ```ts
  const { page, loc } = makeMockPage();
  await makePlaywrightDriver(page).act(uploadStepOf([csv, png]));
  expect(loc.testId.setInputFiles).toHaveBeenCalledTimes(1);
  expect(loc.testId.setInputFiles).toHaveBeenCalledWith([
    { name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("x,y\n", "utf8") },
    { name: "p.png", buffer: Buffer.from([137, 80, 78, 71]) },
  ]);
  ```
- 「不给 mimeType 的文件不带 mimeType 键」——`uploadStepOf([{ name: "b.txt", content: "hi" }])` → `toHaveBeenCalledWith([{ name: "b.txt", buffer: Buffer.from("hi") }])`
- 「带 frames：在 frame 作用域内解析并上传」——照「act drag 带 frames」的装配（`top` / `inner` + `mountFrame` + `level`）→ `inner.loc.testId.setInputFiles` 调过一次、`top.loc.testId.setInputFiles` 没调
- 「files 缺省或空数组 → 抛『upload 步没有文件』，不调 setInputFiles」（`uploadStepOf([])`；断言写法 `await expect(makePlaywrightDriver(page).act(…)).rejects.toThrow("upload 步没有文件")`，照该文件既有的 `rejects.toThrow`；下一条同）
- 「某个文件内容为空 → 抛错指名第几个文件与文件名，不调 setInputFiles」

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts`
Expected: 新增 5 条全红（`upload` 落进 `default` 臂走 `plainAction`，替身 locator 上没有 `upload` 方法——抛 TypeError；两条快速失败用例抛的也不是期望的文案）；既有 110 条绿。

- [ ] **Step 3: 实现**

`playwright-driver.ts`：

- `PlaywrightLocatorLike` 的 `Pick<Locator, …>` 里加 `"setInputFiles"`；头注释补一句（PA 批 4b：必须成员增 `setInputFiles`——upload 的消费面）。
- `runActAction` 的 switch 加 `case "upload": return uploadStep(locator, step.files ?? []);`；头注释的分组说明补上 upload。
- 新增两个模块级函数（都放在 `plainAction` 之后）：

```ts
/** 单个文件 → setInputFiles 的 payload：base64 在消费端解码（netMock bodyBase64 同款）；不给 mimeType 时不带该键——浏览器按扩展名推断 */
function uploadPayload(file: UitestUploadFile): { name: string; mimeType?: string; buffer: Buffer } {
  return {
    name: file.name,
    ...(file.mimeType !== undefined ? { mimeType: file.mimeType } : {}),
    buffer: Buffer.from(file.content, file.contentBase64 === true ? "base64" : "utf8"),
  };
}

/** act upload：文件内容为空的（录制占位没补）在触达页面前快速失败——不上传 0 字节文件冒充成功 */
async function uploadStep(locator: PlaywrightLocatorLike, files: UitestUploadFile[]): Promise<void> {
  const empty = files.findIndex((file) => file.content.length === 0);
  if (files.length === 0 || empty !== -1) {
    throw new Error(empty === -1 ? "upload 步没有文件" : `upload 的第 ${empty + 1} 个上传文件「${files[empty]?.name}」内容为空——录制来的上传步须先在编辑器里补上内容`);
  }
  await locator.setInputFiles(files.map(uploadPayload));
}
```

（`UitestUploadFile` 从 `./upload` 以 `import type` 引入。）

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: 115 条全绿。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `uploadPayload` 的解码一律改成 `"utf8"` → 「base64 的 buffer 逐字节还原」红。
- 去掉空内容检查 → 两条快速失败用例红。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts
git commit -m "feat(uitest): PA 批4b Task 2——驱动执行 upload（setInputFiles，base64 消费端解码）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: core——修复 prompt 的省略与保存时的回填

**Files:**
- Create: `packages/tianshu-core/src/uitest/upload-omit.ts`
- Modify: `packages/tianshu-core/src/index.ts`（再导出 `./uitest/upload-omit`）
- Test: 新建 `packages/tianshu-core/src/uitest/upload-omit.test.ts`（14）

**Interfaces:**
- Consumes: Task 1 的 `UitestStep`（含 upload 臂）、`UPLOAD_CONTENT_OMITTED`、`HEAL_UPLOAD_CONTENT_LIMIT`。
- Produces:
  - `export function omitUploadContents(steps: UitestStep[]): UitestStep[];`——返回新数组；`content` 超过 200 字符的换成哨兵；**没有可省略内容时返回入参本身**（同一引用，Task 6 据此沿用快照原串）。
  - `export function hasLongUploadContent(steps: UitestStep[]): boolean;`——有会被省略的上传内容（任一文件 `content.length > 200`）。
  - `export function omittedUploadAt(steps: UitestStep[]): string | null;`——第一个哨兵文件的位置说明（如 `第 3 步的第 2 个文件`、`第 2 步的 then 块第 1 步的第 1 个文件`），没有哨兵为 `null`。
  - `export function backfillOmittedUploads(next: UitestStep[], existing: UitestStep[]): UitestStep[];`——把 `next` 里的哨兵按同位步、同文件序号从 `existing` 回填 `content` 与 `contentBase64`；`next` 里没有哨兵时原样返回 `next`；对不上抛 `Error`，文案 `` `上传内容回填失败：${where}的第 ${index + 1} 个上传文件对不上既有用例（${why}）——修复 prompt 里被省略的上传内容只能按原步序号、原文件序号回填；若在它之前增删了步骤或文件，请恢复原位后再保存` ``，`why` 取四种：`既有用例的同一位置不是 upload 步`、`既有用例的同一位置没有这个文件`、`` `文件名与既有用例的「${既有文件名}」不一致` ``、`既有用例的这个文件没有内容`。
  - `export function assertOmittedUploadsKept(next: UitestStep[], existing: UitestStep[]): void;`——`existing` 里每个 `content` 超过 200 字符的上传文件，须在 `next` 的同一位置逐字存在；否则抛 `Error`，文案 `` `上传内容保全校验失败：既有用例${where}的第 ${index + 1} 个上传文件「${name}」的内容较长、在修复 prompt 里被省略过，保存时须原样保留（content 写 ${UPLOAD_CONTENT_OMITTED}，由保存时回填）；要删除或改动它请在用例编辑器里操作` ``。
  - 位置说明 `where`：顶层是 `第 N 步`；`loop` 的循环体、`branch` 的 then / else 块内是 `${上层 where}的循环体第 N 步`、`${上层 where}的 then 块第 N 步`、`${上层 where}的 else 块第 N 步`。

- [ ] **Step 1: 写失败的测试**

新建 `upload-omit.test.ts`：

```ts
// PA 批 4b Task 3：修复 prompt 的省略与保存时的回填（成对测试）。
import { describe, expect, it } from "vitest";
import { HEAL_UPLOAD_CONTENT_LIMIT, UPLOAD_CONTENT_OMITTED } from "./upload";
import { assertOmittedUploadsKept, backfillOmittedUploads, hasLongUploadContent, omitUploadContents, omittedUploadAt } from "./upload-omit";
import type { UitestUploadFile } from "./upload";
import type { UitestStep } from "./schema";

const LONG = "L".repeat(HEAL_UPLOAD_CONTENT_LIMIT + 1);
const SHORT = "s".repeat(HEAL_UPLOAD_CONTENT_LIMIT);
const css = (selector: string) => [{ by: "css" as const, selector }];
const upload = (files: UitestUploadFile[]): UitestStep => ({ kind: "act", action: "upload", locators: css("#files"), files });
const goto: UitestStep = { kind: "goto", url: "/" };
const sentinel = (name: string): UitestUploadFile => ({ name, content: UPLOAD_CONTENT_OMITTED });
```

用例分组与要点：

**省略**

- 「超过 200 字符的 content 换成哨兵；不超过的与其余键不动；入参不被改写」——三个文件（`LONG`、`SHORT`、base64 的）一起省略，断言 `out` 的形状、`steps[0]` 的 `content` 仍是 `LONG`、`hasLongUploadContent(steps)` 为 true。
- 「没有可省略内容时返回入参的同一引用」——`expect(omitUploadContents([goto, upload([{ name: "a", content: SHORT }])])).toBe(steps)`；`hasLongUploadContent` 为 false。
- 「loop / branch 块内的上传步同样省略；位置说明带块名」——步骤 `[{ kind: "loop", count: 2, steps: [upload([{ name: "a.csv", content: LONG }])] }, { kind: "branch", condition: { left: "x", op: "eq", right: "1" }, then: [], else: [upload([{ name: "b.csv", content: LONG }])] }]`；`omittedUploadAt(omitUploadContents(steps))` 为 `"第 1 步的循环体第 1 步的第 1 个文件"`；没有哨兵时 `omittedUploadAt` 为 null。

**回填**

- 「哨兵按同位步、同文件序号回填 content 与 contentBase64；非哨兵文件不动；没有哨兵时返回同一引用」——`existing = [goto, upload([{ name: "a.csv", content: LONG }, { name: "b.txt", content: "hi" }, { name: "p.png", content: "QUJD", contentBase64: true }])]`，`next = [goto, upload([sentinel("a.csv"), { name: "b.txt", content: "改过的短内容" }, { ...sentinel("p.png"), mimeType: "image/png" }])]` → 结果第二个文件保持改写、第三个文件 `content: "QUJD"`、`contentBase64: true`、`mimeType: "image/png"`。
- 「成对：省略之后再回填，与原步骤逐键等值（顶层与块内各一）」——`expect(backfillOmittedUploads(omitUploadContents(steps), steps)).toEqual(steps)`。
- 「步序号平移 → 抛，文案指明位置与原因」——`next = [upload([sentinel("a.csv")]), goto]` 对 `existing = [goto, upload([{ name: "a.csv", content: LONG }])]` → `toThrow("上传内容回填失败：第 1 步的第 1 个上传文件对不上既有用例（既有用例的同一位置不是 upload 步）——")`。
- 「文件序号越界 / 文件名不一致 / 既有内容为空 → 各自的原因」——三条，分别断言 `（既有用例的同一位置没有这个文件）`、`（文件名与既有用例的「a.csv」不一致）`、`（既有用例的这个文件没有内容）`。
- 「块内同位回填；块类型对不上 → 抛且位置带块名」。

**保全**

- 「既有长内容在新步骤同位逐字保留 → 通过（含经哨兵回填后保留）」
- 「既有长内容被改写 → 抛，文案指明文件与出路」→ `toThrow("上传内容保全校验失败：既有用例第 2 步的第 1 个上传文件「a.csv」的内容较长、在修复 prompt 里被省略过，保存时须原样保留（content 写 <<content-omitted>>，由保存时回填）；要删除或改动它请在用例编辑器里操作")`
- 「上传步被删 / 步序号平移 / 文件被删 / 所在块被换成普通步 → 抛」
- 「短内容文件被改写或删除 → 不拦（修复 prompt 里有原文）」
- 「既有步骤为空数组或没有上传步 → 通过」
- 「哨兵没先回填就做保全校验 → 抛（保全校验看的是回填后的结果）」

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/upload-omit.test.ts`
Expected: 14 条全红（模块不存在）。

- [ ] **Step 3: 实现 `upload-omit.ts`**

全部是纯函数，按下表拆（每个不超过 20 行；`UploadStep` 窄类型与 `isUploadStep` 谓词单份）：

| 函数 | 职责 |
| --- | --- |
| `isUploadStep(step): step is UploadStep` | `kind === "act" && action === "upload"` |
| `omitFile` / `omitStep` / `omitBlock` / `omitUploadContents` | 省略：文件级换哨兵；`loop` 递归 `steps`，`branch` 递归 `then` / `else`；逐层比对引用，全没变就返回入参本身 |
| `hasLongUploadContent` / `omittedUploadAt` | 递归查找：前者找 `content.length > HEAL_UPLOAD_CONTENT_LIMIT`，后者找哨兵并返回位置说明 |
| `sourceMismatch(prev, index, name): string \| null` | 哨兵的来源检查，产出四种 `why` |
| `backfillFile` / `backfillStep` / `backfillBlock` / `backfillSteps` / `backfillOmittedUploads` | 回填：哨兵文件换成 `{ ...来源文件, ...(next 的 mimeType 若给了) }`——`name` / `content` / `contentBase64` 取既有用例的 |
| `assertFileKept` / `assertStepKept` / `assertBlocksKept` / `assertStepsKept` / `assertOmittedUploadsKept` | 保全：遍历 `existing`，长内容文件在 `next` 同位须 `content` 逐字相同 |

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: 14 条全绿。

Run: `npm run test:packages`
Expected: 45 个文件全绿，752 条（717 + 3 + 11 + 2 + 5 + 14）。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `assertFileKept` 的阈值改成 `<= 0`（把短内容也算作被省略过）→ 「短内容被改写不拦」红。
- `sourceMismatch` 去掉文件名比对 → 「文件名不一致」红。
- `omitUploadContents` 每次都返回新数组 → 「同一引用」红（Task 6 依赖这条契约）。

- [ ] **Step 6: Commit**

```bash
git add packages/tianshu-core/src/uitest/upload-omit.ts packages/tianshu-core/src/uitest/upload-omit.test.ts packages/tianshu-core/src/index.ts
git commit -m "feat(uitest): PA 批4b Task 3——修复 prompt 的上传内容省略与保存时的回填（core 纯函数）" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: 会话工具——`uitest_act` 的 `files` 与 `uitest_save_case` 的回填

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts:58`（头注释去掉动作个数）、`:96-125`（core 导入块）、`:728-740`（`dragParamIssue` 之后新增 `uploadParamIssue`）、`:742-751`（`RefTarget` 之前新增 `ActToolArgs` 与 `buildActStep`）、`:1036-1135`（`uitest_act`）、`:1392-1398`（`uitest_save_case` 描述）、`:1405-1408`（`steps` 参数描述）、`:1422-1457`（execute：新建模式哨兵检查、`const stepsJson` 改 `let`）、`:1495-1497` 之后（更新分支：回填与保全——回填后的步骤同时回写 `steps` 与 `stepsJson`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`（`makeLocator` 增 `setInputFiles`；143 → 157）

**Interfaces:**
- Consumes: Task 1 的 `UitestUploadFile`、`uitestUploadFilesSchema`、`UPLOAD_CONTENT_OMITTED`；Task 3 的 `omittedUploadAt`、`backfillOmittedUploads`、`assertOmittedUploadsKept`。
- Produces:
  - `uitest_act`：泛型与参数面加 `files?: UitestUploadFile[]`（zod：`uitestUploadFilesSchema.optional()`）；`uploadParamIssue(args: Pick<ActToolArgs, "action" | "files">): string | null` 的三条文案：`只有 upload 动作可以使用 files`、`upload 需要 files（1–10 个文件，内容内联给出）`、`` `上传内容不能是修复 prompt 的省略哨兵 ${UPLOAD_CONTENT_OMITTED}（第 ${index + 1} 个文件）——真实内容没有交到你手上，这一步没有执行：复现时跳过它；保存时把哨兵原样写进 steps 的同一步、同一文件位，uitest_save_case 会从既有用例回填` ``。
  - `uitest_save_case`：新建模式带哨兵 → fail，文案 `` `新建用例的上传内容不能是修复 prompt 的省略哨兵 ${UPLOAD_CONTENT_OMITTED}（${omittedAt}）——新建没有可回填的既有用例，请给出真实内容` ``；更新模式在判完 `triggerType` 之后、写凭据之前，`omittedAt !== null || triggerType === "heal"` 时把 `steps` 换成回填与保全后的步骤、`stepsJson` 随之重算（`steps` 本就是 `let`）；抛出的原因经既有 catch 收作 `保存用例失败: <原因>`。落库、run 快照、验证重放三处用的都是回填后的内容——**验证重放吃的是 `steps` 数组**（`runTestSteps(driver, steps, …)`），不是 `stepsJson`，所以不能只重算 `stepsJson`。

- [ ] **Step 1: 写失败的测试**

`makeLocator` 在 `dragTo` 之后加 `setInputFiles: vi.fn(async () => {})`。文件末尾追加两个 describe：

```ts
// PA 批 4b Task 4：uitest_act 的 upload——files 的搭配检查、参数面、哨兵拒绝、轨迹。
describe("PA 批 4b：uitest_act 的 upload", () => {
  const files = [
    { name: "a.csv", mimeType: "text/csv", content: "x,y\n" },
    { name: "p.png", content: Buffer.from([137, 80, 78, 71]).toString("base64"), contentBase64: true },
  ];
  const css = (selector: string) => [{ by: "css" as const, selector }];

  it("upload 直供 locators + files → setInputFiles 收到解码后的 payload", async () => {
    const harness = makeHarness();
    await harness.byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await harness.byName("uitest_act").execute(CTX, { action: "upload", locators: css("#files"), files });
    expect(toolResultText(out)).toBe("已执行 upload");
    expect(harness.page.cssLocator.setInputFiles).toHaveBeenCalledWith([
      { name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("x,y\n", "utf8") },
      { name: "p.png", buffer: Buffer.from([137, 80, 78, 71]) },
    ]);
  });
```

同一组里接着写：

- 「upload 按 ref + files → 落在 role 定位上，回喂带 ref」——默认替身页的 aria 表是 `ARIA_SAMPLE`（`e5` 是「登录」按钮）→ `ref: "e5"` → `roleLocator.setInputFiles` 调过、回喂 `已执行 upload（ref e5）`
- 「upload 不带 files → fail『upload 需要 files…』；click 带 files → fail『只有 upload 动作可以使用 files』；都没执行」
- 「files 的参数面：11 个 / 单文件超 128,000 / 非法 base64 / name 含斜杠 → `parameters.safeParse` 不通过；合法的通过」
- 「files 含省略哨兵 → fail 指名第几个文件；未执行、不进轨迹」——先 `uitest_act` 一次合法的 click，再调带哨兵的 upload，断言 `setInputFiles` 没被调、随后的 `uitest_save_case`（省略 steps）落库的步骤里没有 upload 步
- 「轨迹里的 upload 步带 files」——upload 之后 `uitest_save_case`（省略 steps）→ `JSON.parse(repo.createCase.mock.calls[0][0].stepsJson)` 的末步 `files` 等于入参

```ts
// PA 批 4b Task 4：uitest_save_case 的哨兵回填与内容保全。
describe("PA 批 4b：uitest_save_case 的哨兵回填", () => {
  const LONG = "L".repeat(HEAL_UPLOAD_CONTENT_LIMIT + 1);
  const file = (content: string, name = "a.csv"): UitestUploadFile => ({ name, content });
  const SENTINEL = file(UPLOAD_CONTENT_OMITTED);
  const LONG_FILE = file(LONG);
  const upload = (...files: UitestUploadFile[]): UitestStep => ({ kind: "act", action: "upload", locators: [{ by: "css", selector: "#files" }], files });
  const goto: UitestStep = { kind: "goto", url: "https://example.com/" };
  /** 既有用例行（stepsJson 必带）；heal=true 时最近一次 run 是 failed */
  function harnessWith(existing: UitestStep[], heal = false) {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({ id: 12, name: "旧名", centralId: null, credentialId: null, storageStateRelPath: null, stepsJson: serializeSteps(existing) });
    if (heal) repo.lastRunOfCase.mockResolvedValue({ id: 9, status: "failed" });
    return makeHarness({ repo });
  }
```

用例：

每个用例的装配照既有「更新模式 heal 判定（R10）」那条（先 `uitest_open` 再保存；显式传 `steps`）；失败分支断言 `isToolError(out)` 为 true 且 `toolResultText(out)` 含文案。测试文件的 `@tianshu/core` 导入块补 `serializeSteps`、`HEAL_UPLOAD_CONTENT_LIMIT`、`UPLOAD_CONTENT_OMITTED` 与 `type UitestUploadFile`。共 8 条：

- 「新建模式 + 显式 steps 带哨兵 → fail 指名位置；createCase 未调」——`makeHarness()`，`steps: [goto, upload(SENTINEL)]`、不带 `caseId` → 文案含 `新建用例的上传内容不能是修复 prompt 的省略哨兵 <<content-omitted>>（第 2 步的第 1 个文件）`
- 「更新模式：哨兵按步序号 + 文件序号从既有用例回填；落库、run 快照与验证重放用的都是原内容」——`harnessWith([goto, upload(LONG_FILE)])`，`steps: [goto, upload(SENTINEL)]`、`caseId: 12` → `repo.updateCase.mock.calls[0][2].stepsJson === serializeSteps([goto, upload(LONG_FILE)])`，`repo.createRun.mock.calls[0][0].stepsSnapshotJson` 同，验证重放所在的 `harness.ephemeralPage.cssLocator.setInputFiles` 收到 `[{ name: "a.csv", buffer: Buffer.from(LONG, "utf8") }]`
- 「更新模式：同位步不是 upload → fail『保存用例失败: 上传内容回填失败：…』；用例与验证重放都没写」——`harnessWith([goto, upload(LONG_FILE)])`，`steps: [upload(SENTINEL)]` → 文案含 `保存用例失败: 上传内容回填失败：第 1 步的第 1 个上传文件对不上既有用例（既有用例的同一位置不是 upload 步）`；`repo.updateCase` 与 `repo.createRun` 都没调（四种 `why` 的逐条断言在 Task 3，这里只钉接线）
- 「heal 触发：既有长内容被改写 → fail『保存用例失败: 上传内容保全校验失败：…』；updateCase 没调」——`harnessWith([goto, upload(LONG_FILE)], true)`，`steps: [goto, upload(file("编造的内容"))]`
- 「heal 触发：轨迹里没有既有用例的上传步 → fail 保全校验」——`harnessWith([goto, upload(LONG_FILE)], true)`，只 `uitest_act` 一个 click（`locators: [{ by: "css", selector: "#go" }]`）后 `uitest_save_case({ name: "自愈", caseId: 12 })`（省略 steps）
- 「heal 触发：哨兵回填后保全通过」——`harnessWith([goto, upload(LONG_FILE)], true)`，`steps: [goto, upload(SENTINEL)]` → 结果不是错误，`repo.createRun.mock.calls[0][0].triggerType` 为 `"heal"`
- 「非 heal 的更新：既有长内容被换掉 → 不拦」——`harnessWith([goto, upload(LONG_FILE)])`，`steps: [goto, upload(file("换过的内容"))]` → `repo.updateCase` 调过
- 「非 heal 的更新 + 哨兵 → 照样回填」——`harnessWith([goto, upload(LONG_FILE)])`，`steps: [goto, upload(SENTINEL)]`、`caseId: 12` → `repo.updateCase.mock.calls[0][2].stepsJson === serializeSteps([goto, upload(LONG_FILE)])`

把既有用例「PA 批 4a：uitest_act 的 action 枚举 = ACT_ACTIONS 全集（11 项）…」的标题改成 12 项。

- [ ] **Step 2: 跑测试确认红**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/uitest-tools.test.ts`
Expected: 新增 14 条全红（`files` 还不在参数面与执行闭包里，回填与保全逻辑也还没有）；既有 143 条绿。

- [ ] **Step 3: 实现**

`uitest-tools.ts`：

- core 导入块加 `UPLOAD_CONTENT_OMITTED`、`assertOmittedUploadsKept`、`backfillOmittedUploads`、`omittedUploadAt`、`uitestUploadFilesSchema`、`type UitestUploadFile`。
- 新增模块级 `uploadParamIssue`（三条检查，顺序：非 upload 带 files → upload 缺 files → 哨兵）。
- `uitest_act` 的内联泛型提成模块级 `interface ActToolArgs { action: ActAction; ref?: string; locators?: LocatorChain; frames?: FramePath; value?: string; timeoutMs?: number; to?: LocatorChain; toRef?: string; files?: UitestUploadFile[] }`（`dragParamIssue` 的入参类型随之改成 `Pick<ActToolArgs, "action" | "to" | "toRef">`）；步骤组装提成 `buildActStep(args: ActToolArgs, locators: LocatorChain, frames: FramePath | undefined, to: LocatorChain | undefined): ActStep`（键序照 schema 登记序：`kind, action, locators, to, frames, files, value, timeoutMs`）——`execute` 闭包因此比现在短（台账 P3-7 的 54 行不升反降）。
- `uitest_act` 的参数面加 `files: uitestUploadFilesSchema.optional().describe(FILES_PARAM_DESCRIPTION)`；描述末尾追加「；upload 须给 files（文件内容内联给出——文本放 content，二进制放 base64 并置 contentBase64=true；不读本机文件）」。`FILES_PARAM_DESCRIPTION`（模块级常量，数字取自 Task 1 的常量）：「仅 upload：要上传的文件数组（1–10 个），每项 { name（纯文件名，含扩展名）, mimeType?（不给则浏览器按扩展名推断）, content（文件内容全文；contentBase64=true 时为 base64）, contentBase64? }；单个文件 content ≤ 128000 字符、一步合计 ≤ 256000 字符」。
- `execute` 里：`const issue = dragParamIssue(args) ?? uploadParamIssue(args);`；步骤改成 `buildActStep(args, locators, frames, target.to)`。
- `uitest_save_case`：描述末尾追加「；修复 prompt 里被省略的上传内容照抄哨兵 `<<content-omitted>>`——更新模式按步序号 + 文件序号从既有用例回填（新建模式拒收），不要编造内容，也不要删改这些上传步」（常量拼接）；`steps` 参数描述追加同义一句。execute 里把 `const stepsJson` 改成 `let`、在它之前加新建模式哨兵检查；更新分支在 `triggerType` 判定之后、写凭据之前加回填与保全——`steps = restoredSteps(steps, parseExistingSteps(existing.stepsJson)); stepsJson = serializeSteps(steps);`。两个模块级助手：`parseExistingSteps(stepsJson: string | undefined): UitestStep[]`（非字符串或解析失败都返回 `[]`）与 `restoredSteps(steps: UitestStep[], existing: UitestStep[]): UitestStep[]`（回填 → 保全，返回回填后的步骤）。
- 头注释 :58 的「动作枚举改引 core 的 ACT_ACTIONS（11 项）」去掉个数。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: 157 条全绿。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `uploadParamIssue` 去掉哨兵检查 → 「哨兵 → fail」红，且「不进轨迹」那条里会多出一个 upload 步。
- `uitest_save_case` 里把 `triggerType === "heal"` 的保全改成无条件不做 → 两条 heal 失败用例红。
- 回填后只重算 `stepsJson`、不回写 `steps` → 「更新模式：哨兵…落库、run 快照与验证重放用的都是原内容」红（验证重放把哨兵串当文件内容上传）。
- 把回填与保全挪到 `repo.updateCase` 之后 → 「更新模式：同位步不是 upload…用例与验证重放都没写」红（`updateCase` 已被调）。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts
git commit -m "feat(uitest): PA 批4b Task 4——会话工具：uitest_act 的 files 与 uitest_save_case 的哨兵回填" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 桌面纯函数层——摘要与导出

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts:20-31`（头注释映射清单）、`:162-197`（`actLines` 与头注释、新增 `uploadLines` 与 `uploadPayloadLine`）、`:211-220` 附近（`SPEC_UPLOAD_INLINE_MAX`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts:169-178`（`actSummary`）
- Test: `apps/tianshu-desktop/tests/uitest/spec-export.test.ts`（45 → 50：删 Task 1 留下的中间态用例，加 6）、`display.test.ts`（14 → 16）

**Interfaces:**
- Consumes: Task 1 的步骤形态（导出入口先过 `parseStepsOrError`）。
- Produces:
  - `export const SPEC_UPLOAD_INLINE_MAX = 2_000;`（导出里单个文件内联渲染的字符上限）。
  - 导出产物：全部文件都是纯文本且不超过 2000 字符时
    ```ts
    await page.locator("#files").setInputFiles([
      { name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("x,y\n", "utf8") },
      { name: "b.txt", buffer: Buffer.from("hello", "utf8") },
    ], { timeout: 3000 });
    ```
    （`timeout` 第二参照 `timeoutOpt`：无 `timeoutMs` 时是 `]);`；作用域表达式照 `locatorExpr(step.locators, step.frames)`）；否则整步一行 `` unmappedLines(step, index, `upload 含 base64 或超过 ${SPEC_UPLOAD_INLINE_MAX} 字符的文件（${文件名以「、」相连}）`) ``。
  - 摘要：upload → `<前缀>upload <定位摘要>（<文件名逗号分隔>）`，不显示内容。

- [ ] **Step 1: 写失败的测试**

`spec-export.test.ts`：先删掉 Task 1 留下的整块 describe（「spec-export upload 的中间态（PA 批 4b）」）。末尾追加：

```ts
// PA 批 4b Task 5：upload 的导出——短文本内联成 setInputFiles，base64 / 超长整步注释占位。
describe("spec-export upload（PA 批 4b）", () => {
  const files = [
    { name: "a.csv", mimeType: "text/csv", content: "x,y\n" },
    { name: "b.txt", content: "hello" },
  ];
  const upload = (files: unknown[], extra: Record<string, unknown> = {}) =>
    JSON.stringify([
      { kind: "act", action: "upload", locators: [{ by: "css", selector: "#files" }], files, ...extra },
      { kind: "goto", url: "/" },
    ]);
  const build = (stepsJson: string) => buildSpecSource({ name: "上传", baseUrl: null, stepsJson });

  it("全是短文本 → setInputFiles 内联：name / mimeType / buffer（不给 mimeType 的文件不带该键），产物可解析", () => {
    const { code, error } = build(upload(files));
    expect(error).toBeNull();
    expectLine(code!, 'await page.locator("#files").setInputFiles([');
    expectLine(code!, '{ name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("x,y\\n", "utf8") },');
    expectLine(code!, '{ name: "b.txt", buffer: Buffer.from("hello", "utf8") },');
    expectLine(code!, "]);");
    expectParsable(code!);
  });
```

同一组里接着写：

- 「带 timeoutMs → 第二参 `{ timeout: N }`」→ 末行 `], { timeout: 3000 });`
- 「含 base64 文件 → 注释占位、列出全部文件名」→ `// TODO: 步骤 1（act）无法自动映射：upload 含 base64 或超过 2000 字符的文件（a.csv、p.png）——请在天枢内重放`，产物里不出现 `setInputFiles`
- 「含超过 2000 字符的文本 → 注释占位」
- 「恰好 2000 字符 → 仍内联」
- 「带 frames → 作用域表达式逐层 contentFrame()」→ `await page.locator("#outer").contentFrame().locator("#files").setInputFiles([`
- 文件头注释同步（仍写着「PA 批 4a 另起一组」处补一句本组）。

`display.test.ts` 末尾追加：

- 「upload 摘要列文件名（逗号分隔）、不显示内容」→ `stepSummaryText({ kind: "act", action: "upload", locators: [{ by: "css", selector: "#files" }], files: [{ name: "a.csv", content: "秘密内容" }, { name: "b.txt", content: "" }] })` 含 `upload css:#files（a.csv, b.txt）`、不含 `秘密内容`
- 「upload 带 frames 的摘要有 frame 前缀（守护用例，跑即绿）」

- [ ] **Step 2: 跑测试确认红**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/spec-export.test.ts tests/uitest/display.test.ts`
Expected: spec-export 新增 6 条全红（Task 1 的中间态占位还在——每条 upload 只出一行 TODO 注释）；display 新增 2 条里 1 红 1 绿（「不显示内容」那条红——`actSummary` 还没有 upload 分支；「frame 前缀」是守护用例——`framePrefix` 对 act 一律为真，跑即绿）。

- [ ] **Step 3: 实现**

`spec-export.ts`：

- 加常量 `SPEC_UPLOAD_INLINE_MAX`；`actLines` 的 `case "upload"` 换成 `return uploadLines(step, index, loc);`。
- `uploadLines(step, index, loc): string[]`——`files.every((file) => file.contentBase64 !== true && file.content.length <= SPEC_UPLOAD_INLINE_MAX)` 才内联；内联三行：`await ${loc}.setInputFiles([`、每个文件一行 `    { … },`（`uploadPayloadLine(file)` 产出）、`]${timeoutOpt(step.timeoutMs)});`。
- 头注释「act 十一动作映射」改成不带个数、补 upload 一句；文件头的映射清单补「upload → setInputFiles（短文本内联，base64 / 超长注释占位）」。
- `display.ts` 的 `actSummary` 在 drag 分支之后加 upload 分支（`step.files ?? []`）。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: spec-export 50、display 16，全绿。

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/step-timeline.test.tsx tests/uitest/run-detail.test.tsx tests/uitest/steps-editor.test.tsx tests/uitest/case-detail-view.test.tsx`
Expected: 全绿（摘要的消费方）。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `uploadLines` 的判据改成恒内联 → 「base64 → 占位」「超长 → 占位」红。
- `actSummary` 的 upload 分支把文件名换成 `file.content` → 「不显示内容」红。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/spec-export.ts apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts apps/tianshu-desktop/tests/uitest/spec-export.test.ts apps/tianshu-desktop/tests/uitest/display.test.ts
git commit -m "feat(uitest): PA 批4b Task 5——摘要与导出的 upload 形态" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 修复 prompt——省略超长上传内容

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/heal-prompt.ts:13-15`（导入）、`:67-98`（`compose` 多一个入参）、`:100-117`（`buildHealPrompt`）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json`、`en-US/uitest.json`（`heal.prompt` 模板与 `heal.uploadOmitted`）
- Test: 新建 `apps/tianshu-desktop/tests/uitest/heal-prompt.test.ts`（6）、`run-detail.test.tsx`（28 → 29）

**Interfaces:**
- Consumes: Task 3 的 `omitUploadContents`、`hasLongUploadContent`；`serializeSteps`（`@tianshu/core/uitest/schema`）。
- Produces:
  - `buildHealPrompt(t, base)` 签名不变。行为变化：步骤快照进 prompt 前先省略；没有被省略的内容时 `stepsJson` 仍是快照原串（prompt 与此前逐字一致）；有被省略的内容时 prompt 在步骤 JSON 之后多一段说明（i18n 键 `uitest:heal.uploadOmitted`，插值 `limit`、`sentinel`）。
  - i18n：`heal.prompt` 模板的**末尾**（「…保存修复并重放验证。」之后）追加 `{{uploadOmittedNote}}`——为空串时 prompt 与此前逐字一致；新增 `heal.uploadOmitted`。
    - zh-CN：`（上传步里超过 {{limit}} 字符的 content 已替换成 {{sentinel}}：复现时跳过这些上传步，uitest_act 不接受哨兵内容；保存修复时显式传完整 steps，把哨兵原样留在原来的步序号与文件序号上，uitest_save_case 会从既有用例回填——不要编造内容，也不要删掉或挪动这些步骤）`
    - en-US：` (upload contents longer than {{limit}} characters are replaced with {{sentinel}}: skip those upload steps when reproducing — uitest_act rejects the sentinel; when saving, pass the full steps with the sentinel left at its original step and file position so uitest_save_case restores it from the existing case — do not invent content or remove or move those steps)`

- [ ] **Step 1: 写失败的测试**

新建 `heal-prompt.test.ts`（纯函数，`t` 用桩）：

```ts
// PA 批 4b Task 6：修复 prompt 省略超长上传内容——先省略再判长、带回填说明、块内同样省略。
import { describe, expect, it } from "vitest";
import { serializeSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import { HEAL_UPLOAD_CONTENT_LIMIT } from "@tianshu/core/uitest/upload";
import { buildHealPrompt } from "../../src-react/domains/ai/uitest/lib/heal-prompt";

type Base = Parameters<typeof buildHealPrompt>[1];
const t = ((key: string, opts?: Record<string, unknown>) => {
  if (key === "uitest:heal.prompt") return [`[omittedNote]${opts?.omittedNote ?? ""}`, `[steps]${opts?.stepsJson ?? ""}`, `[uploadNote]${opts?.uploadOmittedNote ?? ""}`].join("\n");
  if (key === "uitest:heal.stepsOmitted") return "【已收窗口】";
  if (key === "uitest:heal.uploadOmitted") return `【已省略:${String(opts?.limit)}:${String(opts?.sentinel)}】`;
  return "";
}) as unknown as Parameters<typeof buildHealPrompt>[0];

const LONG = "L".repeat(HEAL_UPLOAD_CONTENT_LIMIT + 1);
/** 判长用的长内容：省略前把 prompt 顶过 1900，省略后远低于 1900 */
const BIG = "B".repeat(1500);
const gotos = (count: number): UitestStep[] =>
  Array.from({ length: count }, () => ({ kind: "goto", url: "/" }));
const css = (selector: string) => [{ by: "css" as const, selector }];
/** 失败 run：快照给步骤，失败步是第 2 步 */
function base(steps: UitestStep[]): Base {
  return {
    caseRow: { name: "上传冒烟", id: 12, baseUrl: "https://a.test" } as never,
    run: { stepsSnapshotJson: serializeSteps(steps), error: null } as never,
    steps: [{ stepIndex: 1, status: "failed", stepKind: "act", action: "upload", detail: "元素未找到", screenshotPath: null }] as never,
  };
}
```

用例：

- 「上传内容超过 200 字符 → prompt 里是哨兵，原文不出现；短内容原样保留」
- 「有被省略的内容 → prompt 带回填说明（`uitest:heal.uploadOmitted`，带 limit 与 sentinel）」
- 「省略后不再超长：原先因上传内容超长的 prompt 不收窗口」——`[goto, upload([{ name: "big.csv", content: BIG }]), ...gotos(28)]`（共 30 步；省略前超 1900、省略后不到 1900）；断言 prompt 不含 `【已收窗口】`、含 `【已省略:200:<<content-omitted>>】`、不含 `BIG`、`"kind":"goto"` 恰出现 29 次
- 「省略后仍超长 → 照常收窗口，窗口内与说明都在」——`[goto, upload([{ name: "big.csv", content: BIG }]), ...gotos(78)]`（共 80 步，省略后仍超 1900；失败步是第 2 步、落在窗口里）；断言 prompt 含 `【已收窗口】`、含 `【已省略:200:<<content-omitted>>】`、含 `<<content-omitted>>`、不含 `BIG`、长度不超过 `HEAL_PROMPT_SOFT_LIMIT`（从 `heal-prompt` 模块一并导入）
- 「没有上传步 → prompt 与此前逐字一致（`[steps]` 后就是快照原串）」（守护用例，跑即绿）
- 「loop / branch 块内的上传步同样省略」

- [ ] **Step 2: 跑测试确认红**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/heal-prompt.test.ts tests/uitest/run-detail.test.tsx`
Expected: `heal-prompt.test.ts` 6 条里 5 红（没有省略、没有说明；「没有上传步」那条是守护用例、跑即绿）；`run-detail.test.tsx` 既有 28 条绿、新增 1 条红。

（`run-detail.test.tsx` 末尾「RunDetail 让 AI 修复」那组里追加一条：）

```ts
  it("快照里的上传内容被省略成哨兵，prompt 带回填说明", () => {
    const detail = failedDetail();
    detail.run.stepsSnapshotJson = JSON.stringify([
      { kind: "goto", url: "/" },
      { kind: "act", action: "upload", locators: [{ by: "css", selector: "#files" }], files: [{ name: "a.csv", content: "L".repeat(201) }] },
    ]);
    detail.steps = [stepRow({ stepIndex: 1, status: "failed", stepKind: "act" })];
    renderDetail(detail);
    fireEvent.click(screen.getByRole("button", { name: "让 AI 修复" }));
    const prompt = sessionStorage.getItem("uitest-heal-prompt") ?? "";
    expect(prompt).toContain("<<content-omitted>>");
    expect(prompt).not.toContain("L".repeat(201));
    expect(prompt).toContain("已替换成 <<content-omitted>>");
  });
```

- [ ] **Step 3: 实现**

- i18n 两个文件：`heal.prompt` 模板末尾追加 `{{uploadOmittedNote}}`（模板其余不动）；`heal` 下新增 `uploadOmitted`。
- `heal-prompt.ts`：`compose` 多一个入参 `uploadOmitted: boolean`，模板参数多一个 `uploadOmittedNote`（为 true 时取 `t("uitest:heal.uploadOmitted", { limit: HEAL_UPLOAD_CONTENT_LIMIT, sentinel: UPLOAD_CONTENT_OMITTED })`，否则空串）；`buildHealPrompt` 改成三步——`omittedSnapshot(base.run.stepsSnapshotJson)` 产出 `{ json, omitted }`（解析不出步骤时原串照用）、全量 compose、超长再收窗口（窗口判定用省略后的 `json`）；新增模块级 `failedIndicesOf(base)` 与 `omittedSnapshot`。文件头注释补「PA 批 4b：先省略后判长」。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: `heal-prompt.test.ts` 6、`run-detail.test.tsx` 29，全绿。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `buildHealPrompt` 改回「先判长再省略」→ 「省略后不再超长」红。
- `omittedSnapshot` 改成总是 `serializeSteps(omitUploadContents(steps))` → 「没有上传步 → 逐字一致」红。


- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/heal-prompt.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/heal-prompt.test.ts apps/tianshu-desktop/tests/uitest/run-detail.test.tsx
git commit -m "feat(uitest): PA 批4b Task 6——修复 prompt 省略超长上传内容" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: 「选取本机文件」通道

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/uitest/upload-pick.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts:13` 一带（文件头的通道清单补一句）、`:1397-1432`（`uitest:exportSpec` 之后加 `uitest:pickUploadFiles`）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts:145`（注释去掉动作个数）、`:415-423` 之后（`pickUploadFiles`）
- Test: 新建 `apps/tianshu-desktop/tests/uitest/upload-pick.test.ts`（5）、`uitest-ipc.test.ts`（130 → 132，另改「通道全注册」那条的清单与标题）

**Interfaces:**
- Consumes: Task 1 的 `UitestUploadPickResult`、`UPLOAD_FILE_MAX_BYTES`。
- Produces:
  - `upload-pick.ts`（不碰 electron API，vitest 可直测——`spec-save.ts` 先例）：
    - `export interface UploadPickIo { sizeOf(path: string): Promise<number>; readFile(path: string): Promise<Buffer>; }`
    - `export async function readUploadFiles(paths: string[], io: UploadPickIo): Promise<UitestUploadPickResult>`——按顺序逐个处理：`name` 取 `path.basename`；`sizeOf` 抛错或 `readFile` 抛错 → `rejected` 加 `{ name, reason: "unreadable" }`；`size > UPLOAD_FILE_MAX_BYTES` → `rejected` 加 `{ name, reason: "tooLarge" }` 且不读内容；否则 `files` 加 `{ name, content: <base64>, contentBase64: true }`。
  - IPC 通道 `uitest:pickUploadFiles`（`handleUser`，**不收入参**）：`dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] })`；取消 → `{ files: [], rejected: [] }`；否则 `readUploadFiles(result.filePaths, { sizeOf, readFile })`（`stat`、`readFile` 取自 `uitest-ipc.ts` 已导入的 `node:fs/promises`）。
  - `UitestApi.pickUploadFiles(): Promise<UitestUploadPickResult>` → `invoke("uitest:pickUploadFiles")`（Task 8 用）。

- [ ] **Step 1: 写失败的测试**

新建 `upload-pick.test.ts`：

```ts
// PA 批 4b Task 7：「选取本机文件」的纯逻辑——读成 base64、超限与读取失败分拣、不拖累其余文件。
import { describe, expect, it, vi } from "vitest";
import {
  UPLOAD_FILE_CONTENT_MAX,
  UPLOAD_FILE_MAX_BYTES,
} from "@tianshu/core/uitest/upload";
import { readUploadFiles } from "../../electron/domains/ai/uitest/upload-pick";

/** 内存文件系统替身：值是 Buffer 表示读得到、长度即大小；是 Error 表示该路径的操作抛它；
 *  unreadable 里的路径在 readFile 阶段抛错（stat 得到、读不到） */
function ioOf(entries: Record<string, Buffer | Error>, unreadable: string[] = []) {
  const hit = (p: string) => {
    const value = entries[p];
    if (value === undefined) throw new Error(`ENOENT: ${p}`);
    if (value instanceof Error) throw value;
    return value;
  };
  return {
    sizeOf: vi.fn(async (p: string) => hit(p).length),
    readFile: vi.fn(async (p: string) => {
      if (unreadable.includes(p)) throw new Error("EBUSY");
      return hit(p);
    }),
  };
}

describe("readUploadFiles（PA 批 4b）", () => {
  it("读成 base64、contentBase64 为 true，文件名取 basename", async () => {
    const out = await readUploadFiles(["C:\\data\\报表.csv"], ioOf({ "C:\\data\\报表.csv": Buffer.from("x,y\n") }));
    expect(out).toEqual({ files: [{ name: "报表.csv", content: Buffer.from("x,y\n").toString("base64"), contentBase64: true }], rejected: [] });
  });

  it("超过 96,000 字节 → rejected tooLarge，且不读内容", async () => {
    const io = ioOf({ "/big.bin": Buffer.alloc(UPLOAD_FILE_MAX_BYTES + 1, 1) });
    const out = await readUploadFiles(["/big.bin"], io);
    expect(out).toEqual({ files: [], rejected: [{ name: "big.bin", reason: "tooLarge" }] });
    expect(io.readFile).not.toHaveBeenCalled();
  });

  it("恰好 96,000 字节 → 通过，base64 长度恰为 128,000", async () => {
    const out = await readUploadFiles(["/edge.bin"], ioOf({ "/edge.bin": Buffer.alloc(UPLOAD_FILE_MAX_BYTES, 1) }));
    expect(out.rejected).toEqual([]);
    expect(out.files[0]?.content).toHaveLength(UPLOAD_FILE_CONTENT_MAX);
  });

  it("stat 抛错 / 读取出错 → rejected unreadable，其余文件照常", async () => {
    const io = ioOf(
      { "/ok.txt": Buffer.from("ok"), "/no-read.txt": Buffer.from("x"), "/too-big.bin": Buffer.alloc(UPLOAD_FILE_MAX_BYTES + 1), "/no-size.txt": new Error("EACCES") },
      ["/no-read.txt"],
    );
    const out = await readUploadFiles(["/ok.txt", "/no-size.txt", "/no-read.txt", "/too-big.bin"], io);
    expect(out.files.map((file) => file.name)).toEqual(["ok.txt"]);
    expect(out.rejected).toEqual([
      { name: "no-size.txt", reason: "unreadable" },
      { name: "no-read.txt", reason: "unreadable" },
      { name: "too-big.bin", reason: "tooLarge" },
    ]);
  });

  it("空路径列表 → 两个空数组，不碰文件系统", async () => {
    const io = ioOf({});
    expect(await readUploadFiles([], io)).toEqual({ files: [], rejected: [] });
    expect(io.sizeOf).not.toHaveBeenCalled();
    expect(io.readFile).not.toHaveBeenCalled();
  });
});
```

`uitest-ipc.test.ts`：

- `dialogMock` 里加 `showOpenDialog: vi.fn(async (): Promise<{ canceled: boolean; filePaths: string[] }> => ({ canceled: true, filePaths: [] }))`。
- 「…通道全注册」那条用例：清单数组里加 `"uitest:pickUploadFiles"`，标题尾注追加「；PA 批 4b +pickUploadFiles」。
- 文件末尾追加：

```ts
// PA 批 4b Task 7：选取本机文件通道——对话框在主进程、通道不收入参。
describe("uitest:pickUploadFiles（PA 批 4b）", () => {
  it("对话框取消 → 两个空数组", async () => {
    dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(handler("uitest:pickUploadFiles")(undefined, UID)).resolves.toEqual({ files: [], rejected: [] });
  });

  it("选了文件 → 读成 base64（以桌面端 package.json 为选中的文件）；渲染层多传的参数被忽略", async () => {
    const picked = fileURLToPath(new URL("../../package.json", import.meta.url));
    dialogMock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [picked] });
    const out = await handler("uitest:pickUploadFiles")(undefined, UID, "C:/Windows/win.ini");
    expect(out).toEqual({ files: [{ name: "package.json", content: readFileSync(picked).toString("base64"), contentBase64: true }], rejected: [] });
  });
});
```

（`handler`、`UID`、`dialogMock` 是该文件既有的东西；`readFileSync`、`fileURLToPath` 按需补 import。）

- [ ] **Step 2: 跑测试确认红**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/upload-pick.test.ts tests/uitest/uitest-ipc.test.ts`
Expected: `upload-pick.test.ts` 5 条全红（模块不存在）；`uitest-ipc.test.ts` 新增 2 条红（通道未注册）、改过清单的那条红；其余绿。

- [ ] **Step 3: 实现**

- `upload-pick.ts`：拆成两个函数（都带中文头注释）——`readOneUploadFile(path, io): Promise<UitestUploadPickResult>`（单文件的成败分拣：`try` 里先 `sizeOf` 判超限、再 `readFile` 转 base64；`catch` 一律收作 `unreadable`）与 `readUploadFiles`（`for…of` 顺序 `await` 并归并——顺序有语义，`files` 的次序即用户在对话框里的次序）。
- `uitest-ipc.ts`：在 `uitest:exportSpec` 之后注册 `uitest:pickUploadFiles`（见 Interfaces）；文件头的通道清单补一句。
- `uitest.api.ts`：`UitestApi` 加静态方法 `pickUploadFiles`（照 `exportSpec` 的写法；头注释一句：主进程对话框 + 读文件，渲染层传不了路径）；`:145` 注释去掉动作个数。

- [ ] **Step 4: 跑测试确认绿**

Run: 同 Step 2。Expected: `upload-pick.test.ts` 5、`uitest-ipc.test.ts` 132，全绿。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- 把超限判断改成读完后才判 → 「超限不读内容」红（`readFile` 被调）。
- 通道处理器改成透传渲染层的第三个参数当路径 → 「多传的参数被忽略」红（第二条 IPC 用例）。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/upload-pick.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts apps/tianshu-desktop/tests/uitest/upload-pick.test.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts
git commit -m "feat(uitest): PA 批4b Task 7——「选取本机文件」通道" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: 编辑器——上传文件列表与完整度

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/upload-files.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/upload-files-field.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx:39`（头注释）、`:46-73`（import）、`:195-203`（`stepIncompleteReason` 的 act 分支）、`:451`（注释）、`:592-602`（`switchActAction`）、`:668-676` 一带（`ActForm` 在 `DragTargetField` 之后挂载上传区块）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json`、`en-US/uitest.json`（`editor` 下 16 条）
- Test: 新建 `apps/tianshu-desktop/tests/uitest/upload-files.test.ts`（4）、`step-forms.test.tsx`（84 → 93）

**Interfaces:**
- Consumes: Task 1 的 `UitestUploadFile`、`UPLOAD_MAX_FILES`、`UPLOAD_STEP_CONTENT_MAX`、`UPLOAD_FILE_MAX_BYTES`、`UPLOAD_FILE_CONTENT_MAX`；Task 7 的 `UitestApi.pickUploadFiles()`。
- Produces:
  - `upload-files.ts`：`export function fitPickedFiles(current: UitestUploadFile[], picked: UitestUploadFile[]): { added: UitestUploadFile[]; overflow: UitestUploadFile[] }`——按顺序收下还放得下的（个数 `< UPLOAD_MAX_FILES`、内容合计 `<= UPLOAD_STEP_CONTENT_MAX`，已有一并算入），放不下的进 `overflow`。
  - `upload-files-field.tsx`：
    - `export function uploadFilesReason(step: ActStep): string | null`——非 upload 恒 null；`files` 缺省或空 → `"reasonUploadFiles"`；有文件名 `trim()` 后为空 → `"reasonUploadFileName"`；有 `content` 为空 → `"reasonUploadFileContent"`；否则 null。（文案不带序号——卡片层的 `{{index}}` 不插值，台账 P3-6。）
    - `export function UploadFilesField({ step, onChange }: { step: ActStep; onChange: (next: UitestStep) => void }): ReactElement`（`StepSink` 是 `step-forms.tsx` 的模块私有类型、没有导出——这里写等价的函数类型，也避免循环 import）。
  - `step-forms.tsx`：`switchActAction` 切到 upload **不**带出空文件（列表为空，完整度闸报 `reasonUploadFiles`）；切离 upload 时连同 `to` 一起删 `files` 键。
  - i18n（zh-CN / en-US）：

| key | zh-CN | en-US |
| --- | --- | --- |
| `editor.fieldUploadFiles` | 上传文件 | Upload files |
| `editor.uploadNoFiles` | 还没有上传文件 | No files yet |
| `editor.uploadAddFile` | 添加文件 | Add file |
| `editor.uploadPickFiles` | 选取本机文件 | Pick local files |
| `editor.fieldUploadName` | 文件名 | File name |
| `editor.fieldUploadMime` | MIME 类型（可选） | MIME type (optional) |
| `editor.fieldUploadContent` | 内容 | Content |
| `editor.uploadBase64Summary` | base64 内容（{{chars}} 字符，由所选文件读取，只读；要手写内容请移除后重新添加） | base64 content ({{chars}} characters, read from the picked file, read-only; remove and re-add to type content by hand) |
| `editor.removeUploadFile` | 移除 | Remove |
| `editor.reasonUploadFiles` | 缺少上传文件 | Missing upload files |
| `editor.reasonUploadFileName` | 有上传文件缺少文件名 | An upload file is missing its name |
| `editor.reasonUploadFileContent` | 有上传文件缺少内容 | An upload file is missing its content |
| `editor.uploadPickFailed` | 选取文件失败：{{message}} | Picking files failed: {{message}} |
| `editor.uploadRejectedTooLarge` | 「{{name}}」超过单文件上限（原始内容最多 {{maxBytes}} 字节），未加入 | "{{name}}" exceeds the per-file limit (at most {{maxBytes}} bytes) and was not added |
| `editor.uploadRejectedUnreadable` | 「{{name}}」读取失败，未加入 | "{{name}}" could not be read and was not added |
| `editor.uploadRejectedStepFull` | 「{{name}}」放不进这一步（每步最多 {{maxFiles}} 个文件、内容合计最多 {{maxChars}} 字符），未加入 | "{{name}}" does not fit in this step (at most {{maxFiles}} files and {{maxChars}} characters of content per step) and was not added |

- [ ] **Step 1: 写失败的测试**

新建 `upload-files.test.ts`：

```ts
// PA 批 4b Task 8：选中的文件并入现有列表时的分拣——个数与内容合计两个上限。
import { describe, expect, it } from "vitest";
import { UPLOAD_MAX_FILES, UPLOAD_STEP_CONTENT_MAX } from "@tianshu/core/uitest/upload";
import type { UitestUploadFile } from "@tianshu/core/uitest/upload";
import { fitPickedFiles } from "../../src-react/domains/ai/uitest/lib/upload-files";

const file = (name: string, size: number): UitestUploadFile => ({ name, content: "A".repeat(size), contentBase64: true });

describe("fitPickedFiles（PA 批 4b）", () => {
  it("全部放得下 → added 照序、overflow 为空；picked 为空 → added 为空", () => {
    const picked = [file("a.txt", 3), file("b.txt", 5)];
    expect(fitPickedFiles([file("old.txt", 2)], picked)).toEqual({ added: picked, overflow: [] });
    expect(fitPickedFiles([file("old.txt", 2)], [])).toEqual({ added: [], overflow: [] });
  });

  it("超出个数上限的进 overflow（已有个数算在内）", () => {
    const current = Array.from({ length: UPLOAD_MAX_FILES - 1 }, (_, i) => file(`old-${i}.txt`, 1));
    const out = fitPickedFiles(current, [file("ok.txt", 1), file("over.txt", 1)]);
    expect(out.added.map((f) => f.name)).toEqual(["ok.txt"]);
    expect(out.overflow.map((f) => f.name)).toEqual(["over.txt"]);
  });

  it("超出内容合计上限的进 overflow；之后的文件若放得下仍收下", () => {
    const current = [file("old.bin", UPLOAD_STEP_CONTENT_MAX - 10)];
    const out = fitPickedFiles(current, [file("big.bin", 11), file("small.txt", 10), file("next.txt", 1)]);
    expect(out.added.map((f) => f.name)).toEqual(["small.txt"]);
    expect(out.overflow.map((f) => f.name)).toEqual(["big.bin", "next.txt"]);
  });

  it("现有列表已超限时，选中的全部进 overflow", () => {
    const out = fitPickedFiles([file("huge.bin", UPLOAD_STEP_CONTENT_MAX + 1)], [file("a.txt", 1)]);
    expect(out).toEqual({ added: [], overflow: [file("a.txt", 1)] });
  });
});
```

`step-forms.test.tsx`：`beforeAll` 之前加 `sonner` 的替身（照 `steps-editor.test.tsx:41` 的写法）；import 里补 `toast`（`sonner`）与 `UitestApi`（`../../src-react/domains/ai/uitest/api/uitest.api`——它是带静态方法的类，用例里 `vi.spyOn(UitestApi, "pickUploadFiles")` 打桩即可，不必替身整个模块）。把「act action 选项 11 项且 DOM 序 = core 的 ACT_ACTIONS」的标题改成 12 项。文件末尾追加：

```ts
// PA 批 4b Task 8：upload 的文件列表——区块出入、行内编辑、base64 只读摘要、
// 完整度、选取本机文件并入与超限提示。
describe("StepForm upload 文件列表（PA 批 4b）", () => {
  const css = (selector: string) => [{ by: "css" as const, selector }];
  const upload = (files: UitestUploadFile[]): UitestStep => ({ kind: "act", action: "upload", locators: css("#files"), files });
  const picked = { files: [{ name: "p.bin", content: "QUJD", contentBase64: true }], rejected: [] };

  it("切到 upload 出「上传文件」区块与两个入口；切离 upload 删掉 files 键", async () => {
    const { last } = renderStepForm(upload([{ name: "a.txt", content: "hi" }]));
    expect(screen.getByText("上传文件")).toBeTruthy();
    expect(screen.getByRole("button", { name: "添加文件" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选取本机文件" })).toBeTruthy();
    expect(screen.queryByLabelText("输入值")).toBeNull();
    await selectOption(screen.getByLabelText("动作"), "click");
    expect(last()).toEqual({ kind: "act", action: "click", locators: [css("#files")] });
  });
```

同一组里接着写（`UitestUploadFile` 是类型：文件顶部另加一行 `import type { UitestUploadFile } from "@tianshu/core/uitest/upload";`）：

- 「从别的动作切到 upload：files 不带出空文件（完整度闸报缺少上传文件）」——`click` 步切到 upload → `last()` 没有 `files` 键、`stepIncompleteReason(last())` 为 `"reasonUploadFiles"`
- 「添加文件 → 一条空文件；改文件名 / MIME / 内容回写；MIME 清空不写键；移除后 files 为空数组」——`fireEvent.change(screen.getByLabelText("文件名"), …)`、`"MIME 类型（可选）"`、`"内容"`
- 「base64 行不出内容文本框，出只读摘要（含字符数）」——渲染 `upload([{ name: "p.bin", content: "QUJD", contentBase64: true }])` → `queryByLabelText("内容")` 为 null、页面文本含 `base64 内容（4 字符`
- 「完整度：缺 files → reasonUploadFiles；文件名空 → reasonUploadFileName；内容空 → reasonUploadFileContent；填好 → null；非 upload 恒 null」（纯函数，不起组件）
- 「选取本机文件：返回的文件并入 files」——起步 `upload([{ name: "a.txt", content: "hi" }])`，`vi.spyOn(UitestApi, "pickUploadFiles").mockResolvedValueOnce(picked)`，点「选取本机文件」后 `await screen.findAllByLabelText("文件名")` 长度为 2，`last().files` 等于 `[{ name: "a.txt", content: "hi" }, picked.files[0]]`
- 「选取被拒（tooLarge / unreadable）→ toast 指名文件，不改步骤」——`mockResolvedValueOnce({ files: [], rejected: [{ name: "p.bin", reason: "tooLarge" }, { name: "q.txt", reason: "unreadable" }] })`，取 `const { produced } = renderStepForm(…)`，断言 `produced` 为空、`toast.error` 的两次调用文本分别含「p.bin」与「q.txt」
- 「IPC 失败 → toast 失败文案」——`mockRejectedValueOnce(new Error("boom"))` 后 `toast.error` 的调用文本含 `选取文件失败：`
- 「放不进这一步的文件 toast 指名，其余照常并入」——现有 `files` 已 10 个时再选一个 → `toast.error` 文本含「放不进这一步」

- [ ] **Step 2: 跑测试确认红**

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/upload-files.test.ts tests/uitest/step-forms.test.tsx`
Expected: 导入错误不算逐条红——`step-forms.test.tsx` 既有 84 条不该被新模块拖累。先按 Interfaces 建两个空壳（`upload-files.ts` 的 `fitPickedFiles` 直接 `throw new Error("未实现")`；`upload-files-field.tsx` 的 `uploadFilesReason` 恒返回 null、`UploadFilesField` 返回空片段——`step-forms.tsx` 此刻还不接线）再跑。`upload-files.test.ts` 4 条全红；`step-forms.test.tsx` 新增 9 条全红（带区块与按钮的几条找不到元素；「从别的动作切到 upload…完整度闸报缺少上传文件」那条 `stepIncompleteReason` 还返回 null；「完整度」那条桩恒返回 null），改标题的那条（枚举 12 项）绿，既有 84 条绿。

- [ ] **Step 3: 实现**

- `upload-files.ts`：`fitPickedFiles`（纯函数，头注释说明两个上限）。
- `upload-files-field.tsx`，两个组件加两个模块级函数，都不超过 20 行：
  - `uploadFilesReason`（见 Interfaces）。
  - `UploadFileRow({ file, onChange, onRemove })`：一行 `rounded-lg border border-border/50 p-2`——文件名 `Input`、MIME `Input`（清空用 `withOptionalKey` 的同款写法删键——`withOptionalKey` 是 `step-forms.tsx` 的模块私有函数，这里不引它、避免循环 import：`const { mimeType, ...rest } = file` 后按需展开）；`contentBase64 === true` 时出一行 `text-sm text-muted-foreground` 的摘要，否则出 `Textarea`（3 行）；「移除」按钮（`Button variant="outline"`，悬停类照 Global Constraints）。行内标签用 `Label`。
  - `UploadFilesField`：区块标签 + 空列表提示 + 行列表 + 两个入口按钮；`onChange({ ...step, files: … })`。
  - `rejectionMessages(t, result, overflow): string[]`：把 `rejected`（`tooLarge` / `unreadable`）与 `overflow` 映射成三条 toast 文案（i18n 的插值值取自 core 常量）。
  - 选取的异步处理放在 `UploadFilesField` 里的一个 `handlePick` 闭包：`UitestApi.pickUploadFiles()` → `fitPickedFiles` → 有 `added` 才 `onChange` → `rejectionMessages` 逐条 `toast.error`；`catch` → `toast.error(t("uitest:editor.uploadPickFailed", { message: mapIpcError(e) }))`（`mapIpcError` 在 `src-react/domains/ai/chat/lib/error-message.ts`）。
- `step-forms.tsx`：import `UploadFilesField`、`uploadFilesReason`；`stepIncompleteReason` 的 act 分支在 `dragTargetReason` 之后插 `uploadFilesReason`；`switchActAction` 改成「先删 `files`，drag 另带出 `to`、非 drag 再删 `to`」；`ActForm` 在 `DragTargetField` 之后加 `{step.action === "upload" && <UploadFilesField step={step} onChange={onChange} />}`；`:39`、`:451` 的注释去掉动作个数。
- i18n 两个文件加 16 条（注意不得与既有 key 重名；`editor` 是既有的嵌套对象）；数字插值（`maxBytes` / `maxFiles` / `maxChars` / `chars`）传 `n.toLocaleString("en-US")`——显示成 `96,000` 而不是 `96000`。

- [ ] **Step 4: 跑测试确认绿，并跑编辑器的消费方**

Run: 同 Step 2。Expected: `upload-files.test.ts` 4、`step-forms.test.tsx` 93，全绿。

Run: `npm run test -w apps/tianshu-desktop -- tests/uitest/case-detail-view.test.tsx tests/uitest/steps-editor.test.tsx tests/uitest/team-library-panel.test.tsx tests/uitest/step-timeline.test.tsx`
Expected: 全绿（团队区编辑器与本地编辑器共用同一份 `StepForm`）。

Run: `npm run typecheck && npm run lint`
Expected: 0 错误。

- [ ] **Step 5: 变异验证（结果写进报告）**

- `fitPickedFiles` 漏算已有的合计 → 「超出内容合计上限」红。
- `switchActAction` 切离 upload 不删 `files` → 「切离 upload 删掉 files 键」红。
- `uploadFilesReason` 去掉空内容检查 → 「内容空 → reasonUploadFileContent」红。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/upload-files.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/upload-files-field.tsx apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/tests/uitest/upload-files.test.ts apps/tianshu-desktop/tests/uitest/step-forms.test.tsx
git commit -m "feat(uitest): PA 批4b Task 8——编辑器上传文件列表与完整度" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: E2E 路径 P——上传、上传被拒、按 ref 上传

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts:203-223`（文件头的路径 P 条目）、`:289` 一带（类型 import）、`:5549-5558`（`ACTION_PAGES` 加三条路由）与 `:5547` 之后（上传夹具常量）、`:5646` 之后（`runPathPCheck` 之后：上传步骤助手与两个直跑场景）、`:6067-6074`（`PATH_P_SCENES`）、`:6269` 之后（「按 ref 上传」一节）、`:6941` 之后（调用点）

**Interfaces:**
- Consumes: Task 1–4、6 的全部产物；`PathPScene`、`runPathPSteps`、`expectStepsPassed`、`expectPathP`、`PathORefDeps`、`sessionPageOf`（E2E 既有）。
- Produces: 路径 P 的三个新场景与断言锚文案（`pass` 行）：
  - ⑪ `路径P 上传`：`隐藏的文件输入照常可传：文本与 base64 各一个（文件名、字节数、类型、字节和、文本逐项读回）；带 frames 的上传落在框内，主文档的输入没被碰`
  - ⑫ `路径P 上传被拒`：`不带 multiple 的输入收到两个文件 / 定位到的不是文件输入：整步 failed，detail 指名原因，页面上没有文件被传入`
  - ⑬ `路径P 按 ref 上传`：`按 ref 上传落在快照指名的文件输入上；省略哨兵内容被拒且未执行；保存的步骤带完整 files`

- [ ] **Step 1: 写夹具、场景与注册（先红）**

夹具常量（放在 `LATE_INNER_PAGE` 之后；HTML、脚本与写计划时预核的页面逐字一致——别改转义）：

```ts
/** 上传夹具的页面脚本（主文档与框内同一份）：每个文件输入的 input / change 事件各写
 *  一行 `<输入 id>|<文件名>|<字节数>|<类型>|<字节和>|<文本>`（多个文件以 ; 相连；文本只对
 *  text/* 类型读出、换行记作 ⏎；字节和 = 各字节之和——二进制内容靠它判真伪） */
const UPLOAD_REPORT_SCRIPT =
  "document.querySelectorAll('input[type=file]').forEach((inp)=>{const report=async(e)=>{" +
  "const parts=[];for(const f of inp.files){let sum=0;for(const b of new Uint8Array(await f.arrayBuffer()))sum+=b;" +
  "const text=f.type.startsWith('text/')?(await f.text()).replace(/\\n/g,'⏎'):'';" +
  "parts.push([inp.id,f.name,f.size,f.type,sum,text].join('|'));}" +
  "document.getElementById('report').textContent+=parts.join(';')+'\\n';};" +
  "inp.addEventListener('input',report);inp.addEventListener('change',report);});";
/** /upload：#files 藏起来（自定义上传按钮的常见形态——原生输入 display:none）；#single
 *  不带 multiple；#notinput 不是文件输入；#outer → /upload-inner 里另有一个 #files */
const UPLOAD_PAGE = htmlPage(
  '<input type="file" id="files" multiple style="display:none">' +
    '<input type="file" id="single">' +
    '<div id="notinput">我不是文件输入</div>' +
    '<iframe id="outer" style="width:400px;height:200px" src="/upload-inner"></iframe>' +
    '<pre id="report"></pre>' +
    `<script>${UPLOAD_REPORT_SCRIPT}</script>`,
);
const UPLOAD_INNER_PAGE = htmlPage(
  '<input type="file" id="files" multiple style="display:none"><pre id="report"></pre>' +
    `<script>${UPLOAD_REPORT_SCRIPT}</script>`,
);
/** /upload-ref：文档里唯一的 button 角色就是文件输入（快照行 `button "Choose File"`） */
const UPLOAD_REF_PAGE = htmlPage(
  '<input type="file" id="doc"><pre id="report"></pre>' +
    `<script>${UPLOAD_REPORT_SCRIPT}</script>`,
);
```

`ACTION_PAGES` 加 `"/upload": UPLOAD_PAGE`、`"/upload-inner": UPLOAD_INNER_PAGE`、`"/upload-ref": UPLOAD_REF_PAGE`。类型 import 补 `import type { UitestUploadFile } from "@tianshu/core";`，值 import（动态 `core` 模块之外）补 `UPLOAD_CONTENT_OMITTED`——照该文件取 `isEncryptedField` 的写法在场景内 `const { UPLOAD_CONTENT_OMITTED } = await import("@tianshu/core");`。

步骤助手（放在 `runPathPCheck` 之后）：

```ts
/** 上传断言用的期望行：与夹具页面脚本的写法逐项对应 */
const byteSum = (bytes: Buffer): number => bytes.reduce((sum, byte) => sum + byte, 0);
const uploadReportLine = (id: string, name: string, type: string, text: string): string =>
  `${id}|${name}|${Buffer.byteLength(text)}|${type}|${byteSum(Buffer.from(text))}|${text.replace(/\n/g, "⏎")}`;
const UPLOAD_CSV = "x,y\n1,2\n";
const UPLOAD_PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** ⑪ 上传的七步（goto 由 uploadSteps 拼）：隐藏输入收文本 + base64 → 断言读回；
 *  带 frames 的上传落在框内 → 断言框内读回；主文档未被碰 */
const UPLOAD_BODY_STEPS = (pngB64: string): UitestStep[] => [
  {
    kind: "act", action: "upload", locators: [css("#files")],
    files: [
      { name: "a.csv", mimeType: "text/csv", content: UPLOAD_CSV },
      { name: "p.png", content: pngB64, contentBase64: true },
    ],
  },
  { kind: "expect", matcher: "text", locators: [css("#report")], args: { text: uploadReportLine("files", "a.csv", "text/csv", UPLOAD_CSV) } },
  { kind: "expect", matcher: "text", locators: [css("#report")], args: { text: `files|p.png|${UPLOAD_PNG.length}|image/png|${byteSum(UPLOAD_PNG)}|` } },
  { kind: "act", action: "upload", locators: [css("#files")], frames: [frameLevel("#outer")], files: [{ name: "f1.txt", mimeType: "text/plain", content: "frame one" }] },
  { kind: "expect", matcher: "text", locators: [css("#report")], frames: [frameLevel("#outer")], args: { text: uploadReportLine("files", "f1.txt", "text/plain", "frame one") } },
  { kind: "expect", matcher: "text", locators: [css("#report")], args: { text: "f1.txt" }, not: true },
];
const uploadSteps = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/upload` },
  ...UPLOAD_BODY_STEPS(UPLOAD_PNG.toString("base64")),
];

async function runPathPUpload(scene: PathPScene): Promise<void> {
  const label = "路径P 上传";
  const run = await runPathPSteps(scene, uploadSteps(scene.originA));
  expectStepsPassed(run, label, "七步全 passed");
  pass(label, "隐藏的文件输入照常可传：文本与 base64 各一个（文件名、字节数、类型、字节和、文本逐项读回）；带 frames 的上传落在框内，主文档的输入没被碰");
}
```

（步骤数：goto + 6 = 七步；上面的数组是 6 个步骤——期望行核对 `七步全 passed`。）

⑫ 与 ⑬：

```ts
/** ⑫ 上传被拒的通用核对：整跑 failed、第 2 步 failed 且 detail 含期望文案、页面上没有文件被传入 */
async function expectUploadRejected(
  scene: PathPScene,
  label: string,
  step: UitestStep,
  detail: string,
): Promise<void> {
  const run = await runPathPSteps(scene, [{ kind: "goto", url: `${scene.originA}/upload` }, step]);
  const failed = run.outcomes[1];
  const report = await scene.page.locator("#report").innerText();
  if (run.status !== "failed" || failed?.status !== "failed" || !(failed.detail ?? "").includes(detail) || report !== "") {
    fail(label, `期望第 2 步 failed、detail 含「${detail}」、页面无文件传入，实为 ${JSON.stringify([run.status, failed?.status, failed?.detail ?? null, report])}`);
  }
}

async function runPathPUploadRejected(scene: PathPScene): Promise<void> {
  const label = "路径P 上传被拒";
  const two: UitestUploadFile[] = [{ name: "a.txt", content: "A" }, { name: "b.txt", content: "B" }];
  await expectUploadRejected(scene, label, { kind: "act", action: "upload", locators: [css("#single")], files: two }, "Non-multiple file input");
  await expectUploadRejected(scene, label, { kind: "act", action: "upload", locators: [css("#notinput")], files: [two[0]] }, "Node is not an HTMLInputElement");
  pass(label, "不带 multiple 的输入收到两个文件 / 定位到的不是文件输入：整步 failed，detail 指名原因，页面上没有文件被传入");
}
```

⑬（放在 `runPathPRef` 之后的新一节「路径 P『按 ref 上传』」；函数签名与拆法照 `runPathPRef` 那一节）：

- `openPathPUploadRef(deps, originA): Promise<string>`——`uitest_open` `/upload-ref`、`uitest_snapshot`，正则 `/- button "Choose File"[^\n]*\[ref=(e\d+)\]/` 取 ref（顶层文档、无 `f` 前缀——`openPathPRefDnd` 取顶层诱饵的同款正则）；取不到即 `fail`。
- 断言锚常量 `const PATH_P_UPLOAD_LABEL = "路径P 按 ref 上传";`（照 `PATH_P_REF_LABEL`）；保存后期望的上传步是模块级常量（键序即 schema 登记序）：

  ```ts
  /** 保存后期望的上传步：ref 折算成 role 定位，files 原样带完整内容 */
  const UPLOAD_BY_REF_FILES: UitestUploadFile[] = [{ name: "数据.csv", mimeType: "text/csv", content: "k,v\n1,2\n" }];
  const UPLOAD_BY_REF_STEP: UitestStep = {
    kind: "act",
    action: "upload",
    locators: [{ by: "role", role: "button", name: "Choose File" }],
    files: UPLOAD_BY_REF_FILES,
  };
  ```

- `uploadByRef(deps, ref)`——`uitest_act({ action: "upload", ref, files: UPLOAD_BY_REF_FILES })` 后读 `#report`，`expectPathP` 断言含 `uploadReportLine("doc", "数据.csv", "text/csv", "k,v\n1,2\n")`。
- `readUploadReport(deps): Promise<string>`——`sessionPageOf(deps.ctx, deps.host, PATH_P_UPLOAD_LABEL).locator("#report").innerText()`。
- `expectSentinelRejected(deps, ref)`——记下 report、直接 `deps.actTool.execute(deps.ctx, { action: "upload", ref, files: [{ name: "数据.csv", content: UPLOAD_CONTENT_OMITTED }] })`（不经 `runTool`——照 `expectCrossFrameRejected` 的理由），断言结构化错误的 `message` 含 `省略哨兵`、report 没变。
- `savePathPUploadCase(deps): Promise<UitestStep[]>`——`uitest_save_case({ name: "按 ref 上传" })`，断言回喂含「步通过」与「状态 passed」，返回 `deps.calls.createCase.at(-1)` 的 `stepsJson` 解析结果。
- `expectSavedUploadStep(steps)`——`steps.length === 2`，且 `JSON.stringify(steps[1]) === JSON.stringify(UPLOAD_BY_REF_STEP)`（照 `expectSavedDragStep`：键序也须一致）。
- `runPathPUploadByRef(deps)`——`const servers = await startActionServers();`，`try` 里依次调上面五个并 `pass`，`finally` 里 `uitest_close` 与 `servers.close()`（照 `runPathPRef`）。

注册：`PATH_P_SCENES` 追加 `runPathPUpload`、`runPathPUploadRejected`；`:6941` 的 `runPathPRef(…)` 之后加 `await runPathPUploadByRef({ ctx, runTool, actTool, host, calls });`（带两行注释）。文件头 `:203` 的路径 P 条目：十场景 → 十三场景，补 ⑪⑫⑬ 的断言锚文案与「夹具 `/upload*` 三页」一句。

- [ ] **Step 2: 跑 E2E 确认红**

Run: `out=$(npm run test:e2e:uitest 2>&1); code=$?; echo "exit=$code"; echo "$out" | grep -a -c '^  PASS'; echo "$out" | grep -a '^  FAIL'`
Expected: 新写的场景此刻应当是**绿**的（Task 1–8 已把功能做完）——本任务是验收性质的：若 53 条里有任何一条红，先判是夹具/断言写错还是功能缺陷，按实际修。`exit=0`、53 条 PASS、无 FAIL 行。

（因此本任务的「红」改由 Step 4 的变异跑来证。）

- [ ] **Step 3: 类型与格式**

Run: `npm run typecheck && npm run lint`
Expected: 0 错误（E2E 片段在 `tsconfig.e2e.json` 里过 tsc）。

- [ ] **Step 4: 变异验证（一次跑完，结果写进报告）**

同时做两处变异后跑一遍桌面 E2E，再反向 Edit 还原：驱动的 `uploadPayload` 把 base64 解码改成 `"utf8"`（⑪ 的字节和断言应红）；会话工具的 `uploadParamIssue` 去掉哨兵检查（⑬ 的哨兵段应红）。Expected: `exit=1`，FAIL 行至少含 `路径P 上传` 与 `路径P 按 ref 上传`。还原后再跑一遍：53 条全绿。

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): PA 批4b Task 9——E2E 路径 P 上传三场景" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: 设计文档落地回写与台账登记

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md`（§0.3、§7、§12、§13、§14、§15、§16、§17）
- Modify: `docs/architecture/complexity-budget.md`（P2 表两行；有新观察则 P3 表）
- Modify: `docs/superpowers/specs/README.md:42`（PA 行补批 4b 计划路径）
- Modify（**控制器亲自改**，子代理不改 `CLAUDE.md`）: `CLAUDE.md:40`——`PA 批 4a 的动作面 P` 改成 `PA 批 4a 的动作面与 PA 批 4b 的上传面 P`

**Interfaces:**
- Consumes: Task 1–9 的终态（文案、测试落点、实测数据以实现者报告为准）。
- Produces: 文档与代码一致；**新增行不写提交号**（指代改动写「PA 批 4b Task N（日期）」）；往 spec 插引用块时 `>` 段后留空行。

- [ ] **Step 1: spec 回写**

- §0.3 表：把「下载文件输入在快照中的样子」一行勘正为——`button "Choose File"` 是 Playwright 自算的名字，与 context `locale`、`--lang` 无关（Windows 版 chromium-1255 四种组合实测，PA 批 4b）；`display:none` 的文件输入不出现在 aria 快照里；`disabled` 时带 `[disabled]`。其后追加四行（数据见本计划「写计划时的实测依据」）：`setInputFiles` 不做可操作性检查；三类拒绝与耗时；不给 `mimeType` 时的类型推断；base64 与同源 frame 内上传的耗时。
- §7 末尾加落地段「**PA 批 4b 已落地**（日期，桌面 E2E 路径 P 十三个场景全绿，§15）」：写明落地口径与 spec 原文的出入——哨兵规则的三处收紧（回填须同名、heal 触发的保存做内容保全、`uitest_act` 拒绝哨兵）、「同位」对块内递归成立、省略先于窗口、导出阈值 2000 字符、空内容在驱动快速失败、`files` 整体不插值；录制折叠仍留批 5。
- §12 批 4 行：「4b 上传……与 4c……待写计划」改成「4b 上传已落地（PA5，日期——`upload` 动作与内联 `files`、哨兵回填）」；4c 仍写待写计划。
- §13：第 1 项补 `upload` 的拒收文案（Global Constraints 里那条）；第 2 项末尾加「PA 批 4b 补」——`files` 被旧端剥离无后果（合法的 upload 步在 `action` 枚举上先被拒）；第 8 项写实测体积与结论「上限不收紧；约十个顶格文本上传步的用例经加密中继发布会超 4MiB 单帧上限（直连不受影响）」；第 9 项写失败分支的落点（Task 3、Task 4 的用例名）与三处收紧。
- §14：「上传内容内联带来的存储体积」一条改成实测结论 + 中继帧边界 + 桌面列表查询的观察；「复杂度预算登记」追加一条「批 4b（PA5 上传）登记（日期）：无 P0、P1；入册 P2 两项；本批两笔结构性成本——`files` 字段五处同改（schema、驱动、会话工具、编辑器、导出）、哨兵契约三处同守（常量与省略/回填、`heal-prompt`、`uitest_save_case`）」。
- §15：「哨兵回填」「编辑器……上传列表」两条标注落地与测试落点；路径 P 条目追加 ⑪⑫⑬ 的断言锚文案，并把「原列本条的三项」一句改成「带内容的上传随批 4b 落地，其余两项随批 4c」。
- §16：「上传列表的具体排版」条末注明已落地（`upload-files-field.tsx`）。
- §17 表末追加本计划的 17 条裁定（照 §17 既有的「批内」编号写法，出处写 §7）。

- [ ] **Step 2: 台账与索引**

- `complexity-budget.md` P2 表追加两行（接在既有编号之后）：
  - `P2-11`：上传内容内联的存储体积（素材目录延后）——实测边界：单个顶格上传步的 `stepsJson` 256K–512K 字符、经加密中继发布 0.33–1.30 MiB；约十个顶格**文本**上传步的用例经加密中继发布会超 4MiB 单帧上限（传输层无发送前检查；直连 16MB 不受影响）；桌面 `listCases` 仍整行带回 `stepsJson`。清偿路径：大文件需求出现时开素材目录（spec §11）/ 传输层加发送前大小检查 / 列表查询瘦身。
  - `P2-12`：导出模板对 upload 的 base64 或超过 2000 字符的内容为注释占位。清偿路径：逃生舱需要时补 `readFileSync` 形态的模板。
- 单元格内的竖线写 `\|`；一行一条，照 P2 表既有的四列。
- `docs/superpowers/specs/README.md:42` 的 PA 行：计划指针补 `批 4b 计划 ../plans/2026-12-14-uitest-perception-action-batch4b.md`。

- [ ] **Step 3: 核对文档格式**

Run: `git diff --stat` 后人工核对 spec 里新插入的 `>` 引用块之后都有空行、表格列数与表头一致、全文没有 8 位十六进制提交号（`grep -nE '\b[0-9a-f]{8}\b' docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md` 的新增行里不应出现新的提交号）。

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-12-10-uitest-perception-action-design.md docs/architecture/complexity-budget.md docs/superpowers/specs/README.md
git commit -m "docs(uitest): PA 批4b Task 10——spec 落地回写与台账登记" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## 收尾核对（整分支，控制器）

1. `npm run typecheck && npm run lint` → 0 错误；`npm run check:drift` → exit 0（本批不碰双份文件）。
2. `npm run test:packages` → 45 个文件、758 条全绿。
3. 桌面改动相关测试：`uitest-tools` 166、`spec-export` 55、`display` 17、`step-forms` 101、`run-detail` 29、`uitest-ipc` 132、`heal-prompt` 8、`upload-pick` 9、`upload-files` 4，加消费方 `case-detail-view` 58、`steps-editor` 37、`step-timeline` 7、`team-library-panel` 29。（第 2、3 条是 PA 批 4b 终审修复波（2026-12-15）之后的实测值：修复波给 core `upload-omit` 加 3 条（755 → 758），桌面 `uitest-tools` 加 1 条、`step-forms` 加 4 条、`heal-prompt` 加 1 条、`upload-pick` 加 3 条、`case-detail-view` 加 3 条、`team-library-panel` 加 2 条，其余文件不变。）
4. 桌面 E2E → 53/53。
5. **server E2E**（本分支第一次需要 core dist）：`npm --prefix packages/tianshu-core run build` 后，带 `TIANSHU_E2E_SKIP_BUILD=1` 与 `UITEST_BROWSER_PATH="C:/Users/38099/AppData/Local/Temp/tianshu-uitest-e2e-chromium/chromium-1255/chrome.exe"` 跑 `npm run test:e2e:server` → 「结果汇总：50/50 断言组通过」、`grep -a -c '⑥-b'` = 4（不加场景——spec §15 的 server 条目口径）。遇到握手超时先看机器是否正忙（上限已是 120 秒）。
6. `.ts` 单测的类型：控制器用 SDD 工作区里的一次性 tsconfig（extends 桌面 `tsconfig.json`，`include` 本批新增与改动的 `.ts` 单测加 `src-react/**/*.d.ts`）跑一次 `--noEmit`，新增文件 0 诊断、改动文件的既有诊断数不增（台账 P3-3）。
7. 整分支终审照 `superpowers:subagent-driven-development` 的 final-review 规则；收尾穷举 `Ruling:` 行交用户过目；合并与推送由用户选。

---

## 执行期勘正（Task 10，2026-12-15）

执行期发现的计划漏列、写岔或改掉的地方，逐条一句话。凡形成裁定的指向 spec §17 的条目（批 4b 计划层裁定是 §17 #48–64，批内 N 即 #47 + N；执行期补裁定是 #65–74）；逐条的取舍与代价在 SDD 台账的 `Ruling:` 行，落点见 spec §7 末尾的落地段。

1. **IPC 白名单文件计划漏列**：`apps/tianshu-desktop/electron/commons/ipc-channels.ts` 是 Task 7 实际改动的第 6 个文件（`IPC_INVOKE_ALLOWLIST` 的 uitest 段末尾加 `uitest:pickUploadFiles`）——不加则 `uitest.api.ts` 过不了 typecheck、运行期「IPC 通道未开放」，Task 8 的按钮点了即死；渲染层到主进程的通道登记点共四处（白名单、handler、`uitest.api.ts`、测试清单），见 spec §17 #72。
2. **桌面 E2E 自举要随 core 新模块同步登记**：`tests/ai/uitest/e2e-uitest-smoke.ts` 自举里的 core shim（拷贝件清单）与 `CORE_SUBPATHS` 得登记 `upload.ts` / `upload-omit.ts` 与子路径 `@tianshu/core/uitest/upload`——计划漏了这一步，Task 1–8 都没跑桌面 E2E，Task 9 动手前整份 E2E 已在导入期 `ERR_MODULE_NOT_FOUND`、0 条 PASS；Task 9 补齐（简报点名区域之外，审阅已核完整）——记台账 P3-8，以后在新增 core 模块的那个任务就带上这一步。
3. **类型检查点漏了两处**：`runActAction` 的 `default` 臂把含 `upload` 的联合交给 `plainAction` 的封闭形参（TS2345）——Task 1 加中间态臂、`playwright-driver.ts` 因此进 Task 1 的提交，Task 2 换成 `uploadStep`（分支内中间态，不发布）；`await locator.setInputFiles(files.map(uploadPayload));` 的直写形式过不了 typecheck（playwright-core 1.65.1 的 `FilePayload.mimeType` 类型面必填），调用处按结构断言放行，见 spec §17 #65。
4. **裁定 16（注释不写动作个数）漏了同类注释**：`playwright-driver.ts` 的文件头与 act 映射的头注释、`playwright-driver.test.ts` 的文件头（Task 1 / Task 2 顺带）、`uitest-tools.test.ts` 的文件头（Task 4 顺带）——见 spec §17 #63。
5. **类型名拼写**：本文件原有 6 处把类型名写成小写 `l`（`Playwright` 后面那个字母），源码 `packages/tianshu-core/src/uitest/playwright-driver.ts` 里全是大写 `L` 的 `PlaywrightLocatorLike`（按字节核：20 处大写、0 处小写）——已就地订正。
6. **Task 4 用例文本的 `upload(LONG)` 是笔误**（把字符串当文件对象）：测试里是 `upload(LONG_FILE)`（`LONG_FILE = file(LONG)`），7 行里的 9 处已就地订正，夹具块补上 `LONG_FILE` 的定义。
7. **Task 4 的 `parseExistingSteps` 口径改了**：计划写「非字符串或解析失败都返回 `[]`」，执行须知写「回填与保全逻辑要能容忍 `stepsJson` 缺失（按『既有用例没有步骤』处理）」——执行期改成解析不了即保存失败（静默跳过会让保全校验失效），两条既有用例的替身行补了 `stepsJson: "[]"`、断言不动，见 spec §17 #67；执行须知的那一句随之作废。
8. **Task 5 的文件行缩进**：Step 3 的「`    { … },`」前导 4 格与 Interfaces 示意图（+2）自相矛盾，取示意图——导出的文件行比 `await` 语句深一层，见 spec §17 #71。
9. **Task 7 的两处测试笔误**：IPC 用例的 `../../../package.json` 解析到不存在的 `apps/package.json`，已就地订正为 `../../package.json`；`upload-pick.test.ts` 的夹具 `"C:\\data\\报表.csv"` 是 Windows 专属写法，改成 `path.join("C:\\data", "报表.csv")`（CI 的桌面 vitest 跑在 macOS / Ubuntu 上，POSIX 的 `path.basename` 不认 `\`）——见 spec §17 #72。
10. **Task 8 的夹具与测试代码勘误**：`fitPickedFiles` 第 3 条用例的 `current` 夹具（单个 255,990 字符的文件）本身过不了单文件上限、与追加的「并入后过得了 schema」断言冲突，拆成两个合法文件（128,000 + 127,990，合计仍是上限 − 10）；`step-forms.test.tsx` 的测试代码两处勘误（期望对象里 `locators` 套了两层数组；`findAllByLabelText` 命中一个就返回，改 `waitFor`）；测试夹具 `file()` 去掉 `contentBase64: true`（`"A".repeat(3)` 过不了 base64 校验）；选取的异步处理放进模块私有 hook `useUploadPick`（不在 `UploadFilesField` 里——防重入要用状态）——见 spec §17 #73。
11. **Task 9 的写法与证据形式**：Step 4 的「同时做两处变异后跑一遍」走不通（E2E 的 `reporter.fail` 抛错即停、失败跑没有汇总行），改成单变异各跑一次；⑫ 多核对一种拒绝（内容为空——驱动的快速失败此前没有真浏览器覆盖），场景写成三元组表 + 循环；`uploadByRef` 先等 `#report` 非空再读（夹具页面脚本是异步的）；步骤、文案、顺序逐字未变。
12. **Task 9 修复轮**：`savePathPUploadCase` / `expectSavedUploadStep` 与 4a 留下的 `savePathPRefCase` / `expectSavedDragStep` 逐字同形，四个都换成对共用的 `saveSessionCase` / `expectSavedStep` 的转调（项目规范「同样的代码出现两次即抽函数」）；路径 O 的内联变体没动（台账 P3-15）。

### 计数终值

计划文本与收尾核对里的计数是写计划时的预估；执行期为裁定追加了一批用例，终值如下（差额的来处都是上面或 spec §17 里的裁定）。

| 项 | 计划文本 | 终值 | 差额的来处 |
| --- | --- | --- | --- |
| `npm run test:packages` | 45 个文件、752 条 | 45 个文件、755 条 | core 两个文件共多 3 条（下面两行；717 + 3 + 13 + 2 + 5 + 15 = 755） |
| core `schema.test.ts` | 77 | 79 | Task 1：两条边界用例（合计恰 256,000 通过、文件恰 10 个通过——钉「上限不自行收紧」） |
| core `upload-omit.test.ts` | 14 | 15 | Task 3 修复轮：「省略产物过得了步骤校验」（哨兵不带 `contentBase64`） |
| 桌面 `uitest-tools.test.ts` | 157 | 165 | Task 4：既有用例解析不了即保存失败 3 条、带哨兵的非 heal 更新保全 2 条（一条守护）、frames / files 键序 1 条、工具描述 1 条、既有用例是超阈值 base64 文件的接线 1 条 |
| 桌面 `spec-export.test.ts` | 50 | 55 | Task 5：转义、空内容占位、文件名带换行、`oneline` 扩展各 1 条，空内容先于 base64 / 超长报出 1 条（守护） |
| 桌面 `display.test.ts` | 16 | 17 | Task 5：没有文件时摘要不带括号（守护） |
| 桌面 `step-forms.test.tsx` | 93 | 97 | Task 8：防重入、列表已满不出「添加文件」、等待期间步骤被改、区块卸载不写回各 1 条 |
| 桌面 `upload-pick.test.ts` | 5 | 6 | Task 7：`stat` 之后文件变大 → 读取后判超限 |
| 桌面 `heal-prompt.test.ts` | 6 | 7 | Task 6：快照含超阈值 base64 文件 → prompt 里是不带 `contentBase64` 的哨兵且过得了 `parseSteps` |
| 桌面 `uitest-ipc.test.ts` | 132 | 132 | 不变（「二十四通道全注册」的标题改成二十五） |
| `run-detail` 29、`upload-files` 4；消费方 `case-detail-view` 55、`steps-editor` 37、`step-timeline` 7 | 同左 | 同左 | 不变 |
| 消费方 `team-library-panel` | （照基线） | 27 | 计划没写数 |
| 桌面 E2E | 53 | 53 | 不变（Task 9 之前整份 E2E 已断，见上面第 2 条） |
| server E2E | 50（不加场景） | 50 | 不变 |

上表是 Task 10 执行期的终值；其后 PA 批 4b 终审修复波（2026-12-15）又追加了一批用例，修复波之后的终值见上面「收尾核对」第 2、3 条（`npm run test:packages` 45 个文件、758 条）。
