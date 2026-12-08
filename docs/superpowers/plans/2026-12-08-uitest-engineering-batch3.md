# uitest 工程版批 3（AI 通道 EN10-EN11）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 会话工具面接通网络桩产生与消费闭环——save_case 加 configJson 参数面（EN10 产生侧）+ uitest_har 侦察工具（EN10 情报侧）+ 失败步 aria/网络上下文进自愈回喂（EN11）。

**Architecture:** 全链复用批 2 产物：HAR 文件（批 2 录制产物）→ uitest_har 工具读盘摘要回喂 → 会话 LLM 提炼 netMocks 草案 → save_case configJson 参数透传（repo 写面已就绪）→ replayCase 消费（批 2 已接）。自愈升级 = core 失败步 aria 捕获（UitestDriver 可选面）+ save_case 回喂文本扩展（NetworkEntry 全量摘要）。零 schema 改动、零 DB 列改动。

**Tech Stack:** TypeScript / zod（core schema 单份校验）/ vitest + jest 双轨道 / Playwright ariaSnapshot

**Spec:** docs/superpowers/specs/2026-12-07-uitest-engineering-design.md §5（EN10/EN11）

## Global Constraints

- **严格向后兼容**（spec §11）：configJson 参数缺省 / driver 无 ariaSnapshot 时，save_case 与验证重放行为与批 2 收口态（merge commit `787c7281`）逐字节等值；老用例零迁移
  - 例外（final review 核证的有意变更）：heal 判定 failed∧error→ai（裁定 2）与 save_case 验证重放 netMocks 透传（fix r1）——方向正确已测，不属兼容破坏
- **core 执行核单份**：aria 捕获/截断逻辑全在 `packages/tianshu-core/src/uitest/`，桌面零复制仅装配
- **schema 零改动**：EN10/EN11 均消费批 1 已落的 configJson schema（`caseConfigSchema`/`netMockSchema`），本批不动 schema.ts
- **LLM 不内嵌工具**：uitest_har 只做读盘+结构化摘要回喂——LLM 提炼发生在会话层（spec「LLM 提炼 mock 规则草案」由会话模型完成），工具不做 LLM 调用
- **验证纪律**：一切验证命令 rtk proxy 或原生命令取真实退出码（rtk 直跑吞退出码）；碰 core src 后须 `npm --prefix packages/tianshu-core run build` 再跑 server jest
- **E2E 轨道**：`npm run test:e2e:uitest` 硬需 node 22/24（PATH 前置 `~/.nvm/versions/node/v22.23.1/bin`）；主树桌面 vitest 用默认 node 26（.native-node node-26 配套——**勿在主树桌面 vitest 前置 node 22**，批 2 收口实测 215 假红教训）
- **范围边界**：不碰批 4-6 面（元素级截图/mask/trace/批并发）；不做 HAR 自动清扫（批内裁定 5）；wait detail 双形态批 3 不修（裁定 6）；server harReplayPath 触发通道不扩（无生产需求，typed seam 挂账已足）
- **桌面代码规范**：本批无用户可见 UI 文案（工具回喂/日志为开发者+LLM 面走中文明文，照批 1/2 先例）
- **执行环境**：worktree 隔离执行；worktree 内 git 用 `/usr/bin/git` 绝对路径

## 批 2 收口现状（plan 侦察记录，行号基准 = main 787c7281；Task 0 复核）

- `save_case` 工具（uitest-tools.ts:667-1015）：参数面 `{name, description?, baseUrl?, caseId?, steps?, credentialName?}`（:683-699）——**无 configJson**；heal 判定 :731-753（`last?.status === "failed"` → triggerType="heal"）；updateCase 调用 :779-801、createCase :819-834；验证重放 :856-1013（makePlaywrightDriver :899 + runTestSteps :900-908）；回喂文本 :958-980（保存行/通过率/首失败 detail/运行级异常）
- repo 写面已就绪：`createCase` configJson?: string（uitest.repo.ts:77）、`updateCase` patch configJson?: string|null（:133）；`lastRunOfCase` 返回全行含 error（:360-365）
- core 导出：`parseCaseConfig`（schema.ts:386）/`serializeCaseConfig`（:407）/`caseConfigSchema`（netMockSchema :333-351 内嵌）——barrel index.ts:130 透出
- `UitestToolsDeps`（uitest-tools.ts:105-120）：shotsRootDir/storageStatesDir/baselinesDir/sendFrame 等注入面——**无 harDir**；装配侧 import 在 uitest-ipc.ts:81（`makeUitestTools`，deps 实参构造点 Task 0 定位）
- runner：`executeStep`（runner.ts:414 起）async、失败 finish 同步闭包 :432-439；executeSteps 步循环 :543 附近 async 收集 outcomes；UitestDriver 接口 :53-67 批 2 后 **9 方法**（network?/applyNetMocks? 可选）；PlaywrightPageLike on?/route? 方法签名语法（箭头属性语法炸真身可赋值性——批 2 实证）
- StepOutcome（runner.ts:245 附近类型 + :432 组装）：index/kind/action?/status/detail?/durationMs/screenshot?——**无 ts、无 ariaSnapshot**；persistUitestOutcomes（uitest-tools.ts:231-285）recordStepResult 字段白名单落库——新增可选字段天然不落库
- NetworkEntry（runner.ts 批 2 产物）：ts/url/method/status?/durationMs?/resourceType?（resourceType 恒 undefined 勿消费）；`driver.network()` 快照副本
- HAR 录制产物：`<uitestHarDir()>/<caseId>/<ts>.har`（批 2 Task 5；replayCase cfg.harReplay=true 自动落）；`uitestHarDir`（paths.ts:99-102 具名函数）
- E2E：18 断言组（e2e-uitest-smoke.ts，路径 I :2088 附近为批 2 三场景）；工具直调先例形状 Task 0 核查
- aria 先例：uitest-tools.ts:130-133 会话 HostPageLike 有 `ariaSnapshot(): Promise<string>`；:14 snapshot 工具截 16KB 回喂

## 批内设计裁定（Task 0 复核后仍成立则照此实施）

1. **configJson 工具参数语义**（Task 0 §2 修正——路径 A）：save_case 加 `configJson?: string | null`——收 **JSON 字符串**（`caseConfigSchema` 未具名导出，schema.ts:369 模块私有；`parseCaseConfig(json: string|null)` 已导出经 barrel 透出且非法输入抛带原因 Error——零 core 改动）。undefined（键缺席）=不动既有 configJson（更新模式保留原值/新建模式不落键）；显式 null=清除（updateCase patch 传 null）；字符串=经 `parseCaseConfig` 校验后 `serializeCaseConfig(parsed)` 归一落文本（顺带收敛格式/剥离未知键）。校验失败 fail 指名（Error message 含 zod issue 格式化）
2. **heal 判定 failed∧error**：:753 改 `last?.status === "failed" && last.error == null`——error 非空（stopOnFailure=false 先步 failed 后 run error 的基建故障）LLM 改 steps 修不了，不误标 heal（fallback=triggerType=ai 更新模式，行为同普通更新）；`last.error == null` 用 `== null` 兼 null/undefined 双缺省形态
3. **失败步 aria 捕获落 core（Task 0 §5 修正——双点就地）**：UitestDriver 加可选 `ariaSnapshot?(): Promise<string>`（**方法签名语法**——批 2 教训）；makePlaywrightDriver 接线真身（**显式传 `{ timeout: 5000 }`**——真身 options.timeout 缺省 0 无超时，失败步补捕不得挂死；page 替身无此面→方法缺席，照 network/applyNetMocks 两档先例）；runner **主循环 :867-870（push :852 之后）+ 块子步 :772-774 双点就地补捕**（outcome 以引用在表，就地补字段即回写；失败瞬间的页面状态——收口后扫表方案 B 在 stopOnFailure=false 时页面已被后续步导航走，aria 失真，弃）；outcome 每步新建（finish 工厂 :432-440）无冻结，无需拷贝；补捕 catch 吞错防反噬运行结论。PlaywrightPageLike 加 `ariaSnapshot?(options?: {timeout?: number}): Promise<string>`（真身签名 types.d.ts:2101-2139，options 整体可选）
4. **自愈网络上下文=全量摘要**：回喂该 run 的 driver.network() 全量条目摘要（≤20 条、超限截断计数）而非失败步窗口过滤——StepOutcome 无绝对 ts，窗口对齐成本高收益小；LLM 自行关联。格式单行 `#N method url → status|pending`
5. **HAR 清扫不做**：无用户痛感不做自动删；uitest_har 列清单时带每文件大小（KB）供人决策。批 3 回收点中「har 目录清扫」就此关闭（不再挂账）
6. **wait detail 双形态不修**：自愈面不受影响（两形态均含超时语义可归因），挂批 5+ trace 面
7. **EN10 人审面**：spec「人审后生效」= 会话内人审（工具回喂草案 + save_case 前人可见），不扩用例库 UI；configJson 展示若用例库已有则复用（Task 0 核查，无则不做）
8. **uitest_har 参数面**：`{caseId: number, fileName?: string}`——缺 fileName 列 `<harDir>/<caseId>/` 下 .har 清单（名/大小 KB/mtime 序）；给 fileName 读单文件摘要（entries≤20 全量、>20 截断计数；每条 `#i method url → status (mime, NKB)`；无 entries 返回空清单文案）。目录/文件不存在 fail 指名
9. **单测工具形状断言必改**（Task 0 §6 发现）：uitest-tools.test.ts:239-248「8 工具名/kind 照表」toEqual 八元组——加第 9 工具 uitest_har 后必改（Task 2 记账）
10. **验证重读语义**（Task 0 §6 发现）：save_case 验证重放读的是保存后重读的 `savedRow.configJson`（:869-880 repo.getCase → parseCaseConfig）而非 args——E2E/单测 stub 的 `getCase` 必须回带 configJson 行，否则 netMocks 不进验证重放（Task 4/6 测试记账）

---

### Task 0: 契约核查（零代码）

**Files:** 无代码改动——产出核查报告

**Interfaces:** 无——产出后续六任务的行号锚与 API 面

- [ ] **Step 1: 核查并写报告** `.superpowers/sdd/2026-12-08-uitest-engineering-batch3/task-0-report.md`，逐项判定批内 8 裁定 + 修正 plan 行号：

  核查清单（逐项给判定与证据）：
  1. playwright-core 1.65.1 `page.ariaSnapshot()` 真身存在性与签名（options? 截断参数？返回 Promise<string>?）——裁定 3 的接线面
  2. `caseConfigSchema` 是否从 schema.ts 具名导出（还是仅内嵌 parseCaseConfig）——裁定 1 校验入口；若未导出，核 parseCaseConfig 对象入参可行性（它签名 `json: string | null`——工具侧需先 JSON.stringify 再 parse 或 schema 具名导出，二选一裁定）
  3. `makeUitestTools` 的 deps 实参构造点行号（uitest-ipc.ts）——Task 2 加 harDir 传点
  4. `UitestHost` 接口是否需要动（EN10/EN11 面不动 host——核验）
  5. runner executeSteps 步循环精确行号与 async 收口形状（单点补捕插入位）——裁定 3
  6. E2E 工具直调路径先例（e2e-uitest-smoke.ts 批 0+1「工具直调」场景形状——save_case 直调怎么装配 host/repo 替身）——Task 6 场景形状
  7. 用例库 UI 是否已展示 configJson（src-react uitest 域）——裁定 7
  8. server 侧是否需要同构（EN10 工具是桌面会话面——server executor 无 save_case；核验 server 零改动）
  9. `TestRunRow.error` 字段类型（string|null?）——裁定 2 的 `== null` 判定面
  10. save_case 验证重放里 driver.network() 的可及性（:899 makePlaywrightDriver 产物 driver 变量作用域 vs 回喂构建 :958 作用域——是否同函数可直接引用）

- [ ] **Step 2: plan 对表修正**（核查发现的行号/API 面偏差逐处 Edit 本 plan；裁定不成立处改裁定节并记因）

---

### Task 1: save_case configJson 参数面（EN10 前半）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（save_case 参数面 + 透传）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: `parseCaseConfig`/`serializeCaseConfig`（core barrel）；`UitestRepo.createCase/updateCase` configJson 形参（repo 已就绪）
- Produces: save_case `configJson` 参数（undefined=不动/null=清除/对象=校验落文本）——Task 2 草案写入通道、Task 6 E2E 消费

- [ ] **Step 1: 写失败测试**（uitest-tools.test.ts save_case describe 追加 4 用例，照既有 save_case 测试形状——host/repo 替身 Task 0 §6 先例 makeHarness :162-224）：

```ts
it("configJson 合法 JSON 字符串 → parseCaseConfig 校验落文本（createCase/updateCase spy 收 configJson）", async () => {});
it("configJson 非法 JSON/非法结构 → fail 指名（parseCaseConfig Error message）且不落库", async () => {});
it("更新模式 configJson 缺席 → updateCase patch 无 configJson 键（保留既有）", async () => {});
it("更新模式 configJson 显式 null → updateCase patch configJson=null（清除）", async () => {});
```

- [ ] **Step 2: 确认失败**（rtk proxy npx vitest run tests/uitest/uitest-tools.test.ts，cwd=apps/tianshu-desktop，node 22 PATH）

- [ ] **Step 3: 实现**——parameters 加（裁定 1 路径 A——收 JSON 字符串，parseCaseConfig 校验）：

```ts
      configJson: z
        .string()
        .nullish()
        .describe(
          "用例级配置 JSON 字符串（netMocks/wait 等工程版配置，结构经 core " +
            "parseCaseConfig 校验后归一落库）；缺省=不动既有配置，null=清除",
        ),
```

execute 内 steps 处理段之后（:718 附近）加：

```ts
      // EN10 configJson 产生面（裁定 1 路径 A）：undefined=不动既有
      //（更新模式保留原值/新建不落键）；null=清除；字符串=parseCaseConfig
      // 校验（非法抛带原因 Error）+ serializeCaseConfig 归一落文本
      let configJsonPatch: string | null | undefined;
      if (args.configJson !== undefined && args.configJson !== null) {
        let parsed: UitestCaseConfig | null;
        try {
          parsed = parseCaseConfig(args.configJson);
        } catch (e) {
          return fail(
            `configJson 校验失败: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
        if (parsed === null) {
          return fail("configJson 校验失败: 内容为空");
        }
        configJsonPatch = serializeCaseConfig(parsed);
      } else if (args.configJson === null) {
        configJsonPatch = null;
      }
```

（import 加 `parseCaseConfig`/`serializeCaseConfig`/`UitestCaseConfig`——均经 @tianshu/core barrel 透出，uitest-tools.ts 现有 core import 处追加。）

createCase 调用（:819-834）加 `...(configJsonPatch !== undefined ? { configJson: configJsonPatch } : {})`；updateCase patch（:779-801）同款加位（注意 patch 是条件展开——`configJsonPatch !== undefined` 才落键，null 值本身要透传——展开条件须区分「键缺席」与「值为 null」）：

```ts
            ...(configJsonPatch !== undefined
              ? { configJson: configJsonPatch }
              : {}),
```

- [ ] **Step 4: 确认通过**（单文件 + `rtk proxy npm run test:packages` 全量 + build + lint）

- [ ] **Step 5: Commit** `/usr/bin/git commit -m "feat(uitest): save_case configJson 参数面——EN10 产生侧（schema 校验透传/null 清除语义）"`

### Task 2: uitest_har 侦察工具（EN10 后半）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（UitestToolsDeps.harDir + 新工具 + 导出数组）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（装配侧 harDir 传点——Task 0 §3 行号）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: `uitestHarDir`（paths.ts）经 deps 注入；批 2 HAR 产物目录形 `<harDir>/<caseId>/<ts>.har`
- Produces: 工具 `uitest_har`（列清单/读摘要）——会话 LLM 提炼 netMocks 草案的数据源

- [ ] **Step 1: 写失败测试**（3 用例 + 1 处记账——裁定 9）：uitest-tools.test.ts:239-248「8 工具名/kind 照表」toEqual 八元组**加第 9 工具 uitest_har**（name: "uitest_har", kind: "read"）；另加：

```ts
it("uitest_har 缺 fileName → 列目录清单（名/大小 KB）", async () => {});
it("uitest_har 给 fileName → entries 摘要回喂（≤20 全量、超限截断计数）", async () => {});
it("目录/文件不存在 → fail 指名", async () => {});
```

- [ ] **Step 2: 确认失败 → Step 3: 实现**——deps 接口加（:120 附近，照 baselinesDir 注释风格）：

```ts
  /** HAR 录制目录（工程版批 3 EN10——uitest_har 工具列/读批 2 录制
   *  产物；内部自拼 <caseId>/<ts>.har） */
  harDir: () => string;
```

新工具（saveCase 之前定义，导出数组 :1036 插 saveCase 前）：

```ts
  const har: ToolDefinition<{ caseId: number; fileName?: string }> = {
    name: "uitest_har",
    description:
      "查看 HAR 录制（工程版批 2 录制产物）供提炼网络桩草案：缺 fileName 列该用例的录制清单" +
      "（文件名/大小）；给 fileName 读单文件请求摘要（方法/URL/状态/类型/大小，≤20 条）——" +
      "提炼结果经 uitest_save_case 的 configJson.netMocks 保存",
    parameters: z.object({
      caseId: z.number().int().describe("用例 id（HAR 目录按用例分组）"),
      fileName: z.string().optional().describe("录制文件名（缺省列清单）"),
    }),
    kind: "read",
    execute: async (ctx, args) => {
      if (ctx.sessionId === null) return fail(NO_SESSION_ID);
      const caseDir = path.join(deps.harDir(), String(args.caseId));
      if (args.fileName === undefined) {
        let names: string[];
        try {
          names = (await fs.readdir(caseDir)).filter((n) => n.endsWith(".har")).sort();
        } catch {
          return fail(`该用例无 HAR 录制目录: ${caseDir}`);
        }
        if (names.length === 0) {
          return fail(`该用例无 HAR 录制文件（replayCase 开 harReplay 后重放即录制）`);
        }
        const lines = await Promise.all(
          names.map(async (n) => {
            const st = await fs.stat(path.join(caseDir, n)).catch(() => null);
            return `- ${n}${st ? `（${Math.max(1, Math.round(st.size / 1024))}KB）` : ""}`;
          }),
        );
        return [`HAR 录制清单（用例 ${args.caseId}）：`, ...lines].join("\n");
      }
      const filePath = path.join(caseDir, args.fileName);
      let raw: string;
      try {
        raw = await fs.readFile(filePath, "utf8");
      } catch {
        return fail(`HAR 文件不存在: ${args.fileName}`);
      }
      // EN10 摘要（裁定 4/8）：仅请求面元数据回喂，body 不出（体积与噪
      // 声）；超 20 条截断计数——LLM 提炼在会话层完成
      let entries: Array<{
        request: { method: string; url: string };
        response?: { status?: number; content?: { mimeType?: string; size?: number } };
      }> = [];
      try {
        entries = (JSON.parse(raw) as { log?: { entries?: typeof entries } }).log?.entries ?? [];
      } catch {
        return fail(`HAR 解析失败（非法 JSON）: ${args.fileName}`);
      }
      if (entries.length === 0) {
        return `HAR 无请求条目: ${args.fileName}`;
      }
      const HEAD = 20;
      const shown = entries.slice(0, HEAD);
      const lines = shown.map((e, i) => {
        const st = e.response?.status !== undefined ? `→ ${e.response.status}` : "→ (未完成)";
        const mime = e.response?.content?.mimeType ?? "?";
        const kb = e.response?.content?.size !== undefined ? Math.max(1, Math.round(e.response.content.size / 1024)) : "?";
        return `#${i} ${e.request.method} ${e.request.url} ${st} (${mime}, ${kb}KB)`;
      });
      if (entries.length > HEAD) {
        lines.push(`（…其余 ${entries.length - HEAD} 条截断，共 ${entries.length} 条）`);
      }
      return [`HAR 请求摘要（${args.fileName}，${entries.length} 条）：`, ...lines].join("\n");
    },
  };
```

- [ ] **Step 4: 装配侧 harDir 传点**（Task 0 §3 锚点：uitest-ipc.ts:315-330 `makeUitestTools({...})` deps 对象内 baselinesDir 行后加一行——`uitestHarDir` **已在 import 面 :68，零新 import**）：

```ts
      // HAR 录制目录（工程版批 3 EN10）：uitest_har 工具列/读批 2 录制产物
      harDir: uitestHarDir,
```

- [ ] **Step 5: 确认通过**（单文件 + 全量桌面 + typecheck + lint）→ **Step 6: Commit** `feat(uitest): uitest_har 侦察工具——HAR 清单/摘要回喂（EN10 情报侧）`

### Task 3: core 失败步 aria 捕获（EN11 core 面）

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（UitestDriver.ariaSnapshot? + StepOutcome.ariaSnapshot? + executeSteps 单点补捕）
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`（PlaywrightPageLike.ariaSnapshot? + makePlaywrightDriver 接线）
- Test: `packages/tianshu-core/src/uitest/runner.test.ts` + `packages/tianshu-core/src/uitest/playwright-driver.test.ts`

**Interfaces:**
- Consumes: 真身 page.ariaSnapshot()（Task 0 §1 核实签名）
- Produces: `UitestDriver.ariaSnapshot?(): Promise<string>`（16KB 截断在 driver 内做）；`StepOutcome.ariaSnapshot?: string`（失败步填充）——Task 4 回喂消费；persist 零改动（字段白名单天然不落库）

- [ ] **Step 1: 写失败测试**（runner.test.ts 3 用例——照既有 fakeDriver 直调形状；playwright-driver.test.ts 1 用例）：

```ts
it("失败步 + driver.ariaSnapshot 在场 → outcome.ariaSnapshot 填充（截 16KB）", async () => {});
it("成功 run → 各 outcome 无 ariaSnapshot 键（零行为变化）", async () => {});
it("driver 无 ariaSnapshot 面（替身）→ 失败步 outcome 无 ariaSnapshot 键（零行为变化）", async () => {});
// playwright-driver.test.ts：
it("makePlaywrightDriver 接线真身 page.ariaSnapshot（截 16KB 超长输入）", async () => {});
```

- [ ] **Step 2: 确认失败 → Step 3: 实现**——

runner.ts UitestDriver（:74-100 头注释同步现成员数）加：

```ts
  /** EN11 失败步 aria 摘要捕获面（可缺——替身宿主零行为变化）；
   *  实现方负责截断与超时（core runner 只消费不截） */
  ariaSnapshot?: () => Promise<string>;
```

StepOutcome（:128-142，照 screenshot? 先例）加 `ariaSnapshot?: string`（注释：EN11 失败步填充——persist 白名单外不落库，仅回喂消费）。

executeSteps 失败补捕——**双点就地**（裁定 3，Task 0 §5：outcome 每步新建 :432-440 无冻结、以引用 push，就地补字段即回写；方案 B 收口扫表在 stopOnFailure=false 时页面已被后续步导航走 aria 失真，弃）：

主循环 failed 置位处 :867-870（push :852 之后、break/continue 之前）：

```ts
        // EN11 失败步 aria 补捕（裁定 3 双点之一）：失败瞬间的页面
        // 状态；替身无面跳过；捕获失败降级 undefined（不掩盖原失败
        // 语义）；截断/超时在 driver 实现内
        if (driver.ariaSnapshot !== undefined) {
          outcome.ariaSnapshot = await driver
            .ariaSnapshot()
            .catch(() => undefined);
        }
```

块子步 failed 置位处 :772-774 对称同款。

playwright-driver.ts：PlaywrightPageLike 加（**方法签名语法**——批 2 教训；真身签名 types.d.ts:2101-2139）：

```ts
  ariaSnapshot?(options?: { timeout?: number }): Promise<string>;
```

makePlaywrightDriver 加（照 network :720-721 两档先例——替身 page 无此面则方法缺席；**显式 timeout 5000ms**——真身 options.timeout 缺省 0 无超时，失败步补捕不得挂死；截断 16KB 与会话 snapshot 工具先例一致）：

```ts
    ...(page.ariaSnapshot !== undefined
      ? {
          ariaSnapshot: async () => {
            const raw = await page.ariaSnapshot!({ timeout: 5000 });
            return raw.length > 16384 ? `${raw.slice(0, 16384)}\n…（截断）` : raw;
          },
        }
      : {}),
```

- [ ] **Step 4: 确认通过**（core 单文件 → build → test:packages 全量 → lint）→ **Step 5: Commit** `feat(core): EN11 失败步 aria 捕获——UitestDriver.ariaSnapshot? 可选面 + StepOutcome.ariaSnapshot`

### Task 4: save_case 自愈回喂升级 + heal 判定裁定（EN11 宿主面）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（heal 判定 :753 + 回喂文本 :958-980）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-tools.test.ts`

**Interfaces:**
- Consumes: Task 3 `StepOutcome.ariaSnapshot?` + `driver.network()`（批 2 产物，:899 的 driver 变量——Task 0 §10 核实作用域）
- Produces: 自愈回喂文本（首失败行 + aria 段 + 网络摘要段）；heal 判定排除基建故障

- [ ] **Step 1: 写失败测试**（4 用例）：

```ts
it("heal 判定：last status=failed 且 error=null → triggerType=heal（既有回归）", async () => {});
it("heal 判定：last status=failed 且 error 非空 → triggerType=ai（裁定 2）", async () => {});
it("run failed + 网络条目在 → 回喂含网络摘要段（#N method url → status）", async () => {});
it("失败步 ariaSnapshot 在 outcome → 回喂含 aria 段（截断标注）", async () => {});
```

- [ ] **Step 2: 确认失败 → Step 3: 实现**——

heal 判定（:753，裁定 2）：

```ts
          // failed∧error 裁定（批内裁定 2）：error 非空=基建故障
          //（stopOnFailure=false 先步 failed 后 run error）——LLM 改
          // steps 修不了，不误标 heal；== null 兼 null/undefined 双缺省
          if (last?.status === "failed" && last.error == null) {
            triggerType = "heal";
          }
```

回喂扩展（:967-973 首失败行后追加两段，driver/network 可及性按 Task 0 §10——若 driver 出作用域则将网络摘要在 runTestSteps 返回后立即计算存变量）：

```ts
        if (firstFail) {
          // （既有首失败行不动）
          if (firstFail.ariaSnapshot !== undefined) {
            lines.push(`失败步 aria 快照（自愈上下文）：\n${firstFail.ariaSnapshot}`);
          }
          // EN11 网络摘要（裁定 4 全量 ≤20 条）：区分「元素没了」vs
          //「接口挂了」——LLM 自行关联
          const netEntries =
            driver.network !== undefined ? driver.network().slice(0, 20) : [];
          if (netEntries.length > 0) {
            lines.push(
              `本次重放网络请求（${netEntries.length} 条）：\n` +
                netEntries
                  .map(
                    (e, i) =>
                      `#${i} ${e.method} ${e.url} → ${e.status ?? "未完成"}`,
                  )
                  .join("\n"),
            );
          }
        }
```

- [ ] **Step 4: 确认通过**（单文件 + 全量桌面 + lint）→ **Step 5: Commit** `feat(uitest): 自愈回喂升级——失败步 aria/网络摘要回喂 + heal 判定排除基建故障（EN11）`

### Task 5: 批 2 回收点打包

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（HAR 未落盘 warn 镜像——Task 0 §8 路径修正）
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（UitestDriver 头注释勘正）
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（:2088 附近注释措辞）
- Test: `apps/tianshu-server/test/team/uitest-executor.service.spec.ts`（warn 锚 1 用例）

**Interfaces:** 消费批 2 既定挂点（server executeOnce finally :538-541；harPath 声明 :412-420 前置 mkdir :421-423、recordHarPath :430）

- [ ] **Step 1: server HAR warn 镜像**（executor.service.ts executeOnce finally 内 session close :540 之后，照桌面 Task 5 形状）：

```ts
      // EN8 落盘可观测（批 2 挂账 P3-1 收口）：close 链吞错——HAR 未
      // 落盘静默会误导后续推导；仅告警不改 run 结论
      if (
        harPath !== undefined &&
        !(await fs.promises
          .access(harPath)
          .then(() => true, () => false))
      ) {
        this.logger.warn(`HAR 录制文件未落盘（录制可能失败）: ${harPath}`);
      }
```

warn 锚测试（照 Task 0 附加 B 既有替身形状）：`insertCase({ configJson: JSON.stringify({ harReplay: true }) })` 驱动 harPath 分支 → `await service.runOnce({...})` happy path → logger.warn **未被调**（正常落盘）；再加一用例：launch 替身不给真落盘（closeFns 只 close 不写文件）→ warn 被调。两用例均直调 `service.runOnce` 触发（:361 先例）。

- [ ] **Step 2: 两处注释勘正**：runner.ts UitestDriver 头注释「六 kind 各对应一方法」→ 「方法面=九必选/可选成员（批 2 network?/applyNetMocks? + 批 3 ariaSnapshot?）」以实况为准；e2e-uitest-smoke.ts :2088 附近「复用页会残留前腿条目」→「同页新装配得空缓冲（每 driver 独立 buf），独立 context 是隔离页级状态的更稳选择」措辞。

- [ ] **Step 3: 验证**（server jest test/team 250+1 绿 + nest build + core build + test:packages）→ **Step 4: Commit** `chore(uitest): 批 2 回收点——server HAR warn 镜像 + 头注释/e2e 注释勘正`

### Task 6: E2E 场景 + 全量收口

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`

**Interfaces:** 消费 Task 1-5 全链；core-shim 若 core 新增值导入面文件须补 copyCoreFile（本批 core 仅改 runner.ts/playwright-driver.ts 已在 shim 清单——Task 0 核验 netmock.ts 已补态）

- [ ] **Step 1: 新增场景（路径 J，照批 2 路径 I 形状）**——「save_case configJson 全链」。直调装配照 Task 0 §6 路径 C 先例（真 UitestHost + makeRepoStub(calls) + makeUitestTools + ToolContext :2637-2740），**两处必改**（裁定 10）：`getCase: async () => null` 须改为回带保存行的内存仓（save_case 后 getCase 返回含 configJson 的行——验证重放读的是重读行非 args）；repo stub 的 createCase/updateCase 落内存行支撑重读。场景三段：

  1. startPageServer mock 页 → 会话式 act 轨迹（或显式 steps）→ save_case 带 configJson 字符串（形状照附加 A——`{"netMocks":[{"urlPattern":"<mock 页数据接口>","respond":{"status":200,"body":"<fixture>","headers":{"content-type":"application/json"}}}]}`）→ 断言回喂含「用例已保存」且验证重放页面渲染 mocked（桩生效——configJson 产生→消费闭环；mock 页数据接口与 urlPattern 的匹配关系用 glob 精确串最稳）
  2. 对照：save_case 不带 configJson（重放真实响应）——mock 泄漏判别
  3. run failed 场景（断言必败步）→ 回喂断言含「失败步 aria 快照」或「网络请求」段（EN11 回喂面真贯通——照路径 I 场景 2 直核先例；aria 断言对真身 chrome 生效，断言段标题中文文案「失败步 aria 快照」与「本次重放网络请求」回喂前缀）

- [ ] **Step 2: 全量验证**：

```bash
npm --prefix packages/tianshu-core run build
rtk proxy npm run test:packages
npm run typecheck -w apps/tianshu-desktop
PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH" npm run test:e2e:uitest
cd apps/tianshu-server && rtk proxy npx jest test/team && npm run build -w apps/tianshu-server
```

Expected: 全绿（21 断言组 = 既有 18 + 新 3；真实退出码）

- [ ] **Step 3: Commit** `test(uitest): 批3 E2E——save_case configJson 全链 + 自愈回喂段断言（EN10/EN11 贯通）`

---

## Self-Review 记录

- **Spec 覆盖**：EN10（Task 1 产生侧 + Task 2 情报侧 + 会话 LLM 层=工具设计使然）、EN11（Task 3 core + Task 4 宿主）全数有任务；批 2 回收点（Task 5 收口 warn 镜像/头注释/e2e 措辞/har 清扫裁定关闭/wait 双形态裁定挂批 5）；EN12-EN16 归批 4-6 不越界
- **类型一致性**：`configJson`（工具参数 Record|null → serializeCaseConfig string → repo 形参 string|null）三段同向；`ariaSnapshot`（UitestDriver? → StepOutcome? → 回喂文本）三层可选贯通；`harDir`（deps → 工具 → paths.ts 具名）单源
- **已知边界留痕**：uitest_har 不回喂 body（裁定 4——体积/噪声）；失败步 aria 捕获在 stopOnFailure=false 多失败场景对每个失败步补捕（每步一次 snapshot 成本可接受——Task 0 若核实性能面不可接受改仅首失败）；server executor 无 save_case 故 EN10/EN11 server 零改动（Task 0 §8 核验）
