# uitest 工程版批 5（EN13 trace 轻量版）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每步 outcome + NetworkEntry（时间区间归属步）+ aria 摘要组装 trace JSON 落 `uitest/runs/<runId>/trace.json`，前端 RunDetail 回放面板「时间轴 + 步骤选中看网络/DOM」。

**Architecture:** 归属/截断/结构组装逻辑单源 core 纯函数 `buildUitestTrace`（宿主只做 IO：driver.network() 取缓冲 + 落盘 + traceRead 通道）；P2-2 三选一裁定 b——trace 组装读 runTestSteps 返回 outcomes 数组（不经 onStep，aria 按引用可见）；桌面/服务器双端同构落 trace 与读通道，前端两处消费面（RunDetail/TeamRunPanel）。

**Tech Stack:** TypeScript、Vitest（core/desktop）、Jest（server）、React Query（前端）、E2E test:e2e:uitest。

**Spec:** docs/superpowers/specs/2026-12-07-uitest-engineering-design.md §5 EN13（:145-148）

## Global Constraints

- **基线 commit**：main @c3408998（批 4 已合并）。本批基座：runner.ts 现款失败步 aria 补捕双点（:869 块子步/:973 主步）与 onStep 时序（:961 emit 先于 :973 aria 补捕）**保持不动**——P2-2 以裁定 1 收口，不改 runner emit/补捕顺序
- **类型环境**：vitest/eslint 均不查类型——每任务收尾独立跑 typecheck（core build / `npm run typecheck -w apps/tianshu-desktop` / `npm run build -w apps/tianshu-server`），文件重定向取真实退出码
- **core 零新文件**：UitestTrace/buildUitestTrace/TRACE_ARIA_MAX 全落 runner.ts（既有文件，NetworkEntry/StepOutcome 同居）；E2E core-shim copyCoreFile 清单零改动
- **protocol 改动仅 ENDPOINTS**：`ENDPOINTS.uitestRun` 加 `runTraceRead` 一键（server-event.ts :683 区表）；capability 沿 `uitestRun` 不新开（照 followToggle 先例 :40）；CAPABILITIES 常量零改动；server 加端点后必须重跑 sdk:export
- **工具注册数不变**：批 5 不加会话工具（trace 是执行面/读通道，非会话工具）；uitest-tools.test.ts 形状断言与 collect-tools-exclusion.test.ts 计数断言不动
- **E2E 环境**：node 22（`export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"`）；desktop 全量 vitest node 26；worktree 环境三补/软链纪律照批 4 memory（软链态禁 npx/npm exec——node 直调）
- **挂账边界**：批 4 语义裁定终态勿翻案（setBaseline 落名规则/预览执行两语义分工/maskLocators 链数组 zod）；P3-4 body 保真度不属本批保持挂账
- **兼容红线**：旧 run（批 5 前创建）无 trace.json——traceRead 返回 null，前端段隐藏（零破坏）；runTestSteps 返回 outcomes 形状不变（仅元素多可选字段）；「既有 21+批 4 新 3」E2E 断言组与既有 persistUitestOutcomes 落库链零行为变化

## 批内裁定（P2-2 收口与 trace 语义定形）

1. **P2-2 三选一→b：trace 组装读返回 outcomes 数组（不经 onStep）**。依据：runner :961 `opts.onStep?.(outcome)` 先于 :973 失败步 aria 补捕——经 onStep 组装的 trace 拿不到 aria（批 3 final review P2-2 原判）；outcomes 数组按引用（:955 push + aria 补捕就地写 outcome 对象），runTestSteps 返回后 aria 可见；trace.json 是 run 终态文件（非流式），run 结束后组装语义合理；宿主现款 runTestSteps 无 onStep 消费（uitest-ipc.ts:289 的 onStep 是 RecorderHost 录制器另一物）——spec 文字「宿主经既有 onStep 钩子组装」实况空转，b 为落地修正零破坏面。**carve out（有意偏差）**：本裁定与 spec EN13 首行文字不符，spec 为设计期表述，plan 为落地权威
2. **步↔网络归属**：NetworkEntry 有 `ts`（runner.ts:72 既有）——StepOutcome 加**可选** `startedAt?: number`（runner executeSteps 步开始记 `Date.now()`，skipped/error 前中断步可不填）；归属区间 `[startedAt, startedAt + durationMs)` 含首不含尾，`e.ts` 落区间归该步；无 startedAt 或 durationMs 的步归属空数组。等待型步（wait/goto settle）期间网络归该步
3. **trace 结构（core 单源）**：
   ```ts
   interface UitestTrace {
     version: 1;
     runId: string | number;      // 桌面自增数字、server uuid 字符串（Task 0 D1）
     caseId: string | number;     // 桌面数字、server centralCaseId 字符串
     finishedAt: number;          // 组装时 Date.now()
     steps: UitestTraceStep[];    // 按 outcomes 序（含 skipped）
     network: NetworkEntry[];     // 全量缓冲快照（driver.network() 缺失→[]）
     networkBuffered: number;     // 全量条数（环形缓冲 500 有界——dropped 无数据源不标，头注释记轻量版边界）
   }
   interface UitestTraceStep {
     index: number; kind: string; action?: string;
     status: string; detail?: string; durationMs: number;
     startedAt?: number;
     ariaSnapshot?: string;       // 失败步既有字段，组装侧再截断
     network: NetworkEntry[];     // 时间区间归属子集（复制非引用——读侧零计算）
   }
   ```
   双份（顶层全量 + 步归属子集）体积换读侧零计算（500 条 × ~200B ≈ 100KB 内，轻量版可接受）
4. **aria 截断**：`TRACE_ARIA_MAX = 8192`（driver 内 16KB 基础上 trace 组装侧再截半）；超限尾部追加 `…（截断）`；ariaSnapshot undefined 步字段不落键
5. **组装单源 core**：`buildUitestTrace(runId: string | number, caseId: string | number, outcomes: StepOutcome[], networkEntries: NetworkEntry[], finishedAt: number): UitestTrace` 纯函数（归属/截断/结构全在 core，可单测；id 收宽双端同构——Task 0 D1）；宿主只做 `driver.network?.() ?? []` 取缓冲 + 落盘 + traceRead 读通道
6. **落 trace 宿主面**：桌面 replayCase executeOnce（uitest-ipc.ts :780 runTestSteps 返回后、persistUitestOutcomes 同段落盘——runId/caseId 已在作用域）+ server executor runOnce（:447-478 区对应段）；save_case 验证重放**不落**（无 runId/run 台账域——capture 视觉 ctx 同理）；调度批走 replayCase 同链自动获得
7. **traceRead 通道**：桌面 `uitest:traceRead`（handleUser——照 :1124 runGet 归属形态：getRunWithSteps 验归属 + readFileSync `<runsDir>/<runId>/trace.json`，ENOENT→`{ trace: null }`，JSON.parse 失败→`{ trace: null }` 宽容旧档）；server `uitest-run.controller` 加 runTraceRead 端点（照 runArtifact 图像读端点 R94 形态——runs 域固定文件名零路径参数免白名单）+ console/ipc.ts :890 区加直通注册 + sdk:export 重跑
8. **前端消费**：桌面 RunDetail.tsx 步骤选中详情扩「网络/DOM」段（React Query traceRead——null 隐藏段；网络=NetworkEntry 列表 url/method/status/durationMs；DOM=ariaSnapshot 折叠 `<pre>`）；server 侧 TeamRunPanel.tsx 同构接线（api 层加 traceRead 调用）。StepTimeline.tsx 既有时间轴不动（trace 的 steps 序即时间轴序）
9. **网络环形缓冲边界**：NETWORK_BUFFER_MAX=500 有界——长 run 网络条目可能被挤掉且无总数计数（dropped 无数据源）；trace 顶层 networkBuffered 标注缓冲条数即全量上限，头注释记轻量版边界（不做 buffer 扩容/总数计数——YAGNI 待真实需求）

---

### Task 0: 契约核查（只读）

**Files:** 只读核查，无修改。

- [ ] **Step 1: 核查以下 8 项实况，逐项记录文件:行号与现状（偏差即申报）**

1. runner.ts P2-2 时序：:955 outcomes.push / :961 onStep / :869+:973 aria 补捕就地写 / :1015 return outcomes——裁定 1 依据逐点核对
2. StepOutcome 全字段现态（:160-172 区）与 startedAt 加位；executeSteps 步开始位置（Date.now() 记点——现有 durationMs 计算起点即 startedAt 语义）
3. NetworkEntry :71-78 字段（ts 既有）与 driver.network 可选面（:80-104 区）——`driver.network?.() ?? []` 取缓冲形态
4. 桌面 replayCase :780-830 区（runTestSteps 返回→persist→收口）——trace 落盘插入点；uitestRunsDir 引用形（:363 makeReplayVisual 用例）与 mkdir 形态
5. 桌面 traceRead 通道锚：:1124 runGet 归属形态、screenshotRead :1067 区读文件形态（traceRead 照哪个——读 JSON 对象非 base64）；handleUser 注册区
6. server executor runOnce :440-490 区（visual 装配→runTestSteps→落库）插入点；server runsDir 常量与 mkdir 形态；runArtifact 端点形态（uitest-run.controller——R94 白名单 vs 固定文件名）
7. console/ipc.ts :858-898 直通注册形态与 uitestRunRunArtifact 键；protocol ENDPOINTS.uitestRun 表（server-event.ts :683 区）键集；sdk:export 脚本位（apps/tianshu-server package.json）
8. 前端消费面：RunDetail.tsx 步骤选中详情现款结构（数据源、React Query 形态）；TeamRunPanel.tsx run 详情段现款；api 层（desktop src-react/domains/ai/uitest/api/ 或 team.api.ts）uitestRun* 调用形态

- [ ] **Step 2: 写核查报告（.superpowers/sdd/2026-12-09-uitest-engineering-batch5/task-0-report.md）**

- [ ] **Step 3: 无代码，无 commit**

---

### Task 1: core——StepOutcome.startedAt + buildUitestTrace 纯函数

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（StepOutcome 加可选字段 + UitestTrace 两接口 + TRACE_ARIA_MAX + buildUitestTrace + executeSteps 记 startedAt）
- Test: `packages/tianshu-core/src/uitest/runner.test.ts`

**Interfaces:**
- Consumes: StepOutcome/NetworkEntry（既有）；executeSteps 现款 durationMs 计算链
- Produces（Task 2/3/4 依赖，签名逐字）:
  - `StepOutcome` 新可选字段 `startedAt?: number`
  - `interface UitestTraceStep` / `interface UitestTrace` / `const TRACE_ARIA_MAX = 8192`（结构照裁定 3——UitestTrace.runId/caseId 均 `string | number`）
  - `function buildUitestTrace(runId: string | number, caseId: string | number, outcomes: StepOutcome[], networkEntries: NetworkEntry[], finishedAt: number): UitestTrace`

- [ ] **Step 1: 写失败测试（runner.test.ts 新 describe）**

断言要点（每条一个用例）：
1. 归属：三步 startedAt/ts 构造——步 1 区间 [100,300) 内 ts=150/299 两条归步 1、ts=300 归步 2（含首不含尾）、步 3 无 startedAt 归属空
2. startedAt 记录：替身 driver 慢步（goto sleep 10ms）——outcome.startedAt 数字且 startedAt+durationMs≥结束时刻（单调性）；skipped 步无 startedAt 键；durationMs:0 快速路径步无 startedAt 键（Task 0 项 8 实况——三条快速路径 finish 直返不计时）
3. aria 截断：ariaSnapshot 8KB+ → 截到 8192+「…（截断）」；undefined 不落键；8KB 内原样
4. 结构：version:1/runId/caseId/finishedAt 数字/steps 按 outcomes 序（含 skipped 的 index/kind/status）/network 全量快照/networkBuffered=条数
5. 纯函数性：同入参两次调用 deep equal（无 Date.now 抖动——finishedAt 由参数注入？**裁定：buildUitestTrace 签名加第五参 `finishedAt: number`**（纯函数性——宿主传 Date.now()），Produces 签名修正为 `buildUitestTrace(runId, caseId, outcomes, networkEntries, finishedAt)`)
6. action 透传：act 步 outcome 带 action → traceStep.action 同值；非 act 步不落键

- [ ] **Step 2: 跑测试确认失败**

```bash
npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/runner.test.ts > /tmp/b5-t1.log 2>&1; echo "exit=$?"
```

Expected: FAIL（buildUitestTrace 未导出）

- [ ] **Step 3: 实现——runner.ts**

StepOutcome（:170 区 ariaSnapshot 后）加：

```ts
  /** EN13 trace（批 5）：步开始时刻（区间归属 NetworkEntry.ts 用）；
   *  skipped/中断步可不填 */
  startedAt?: number;
```

executeSteps 主循环步开始处（**Task 0 项 8 实况裁定**：outcome 是执行后经 finish 闭包构造的——startedAt 实现为**闭包变量**：主步与块子步的 execute 闭包开头记 `const startedAt = Date.now()`，finish 返回对象加 `startedAt`（durationMs 同源起点）；三条 durationMs:0 快速路径 finish 直返**不带 startedAt**；skipped 路径同不带）。

文件尾（或 StepOutcome 附近）加 UitestTrace 两接口 + TRACE_ARIA_MAX + buildUitestTrace（归属循环：单遍双指针——steps 有序区间、entries 按 ts 升序（Playwright requestfinished 序）——实现时若 entries 无序先 stable sort by ts）。

头注释（runner.ts 顶部批 5 记录行）补 EN13 一行。

- [ ] **Step 4: 跑测试确认通过 + core build**

```bash
npx vitest run --config vitest.packages.config.ts > /tmp/b5-t1b.log 2>&1; echo "exit=$?"
npm --prefix packages/tianshu-core run build > /tmp/b5-t1c.log 2>&1; echo "exit=$?"
```

Expected: 全 PASS + build exit 0

- [ ] **Step 5: Commit**

```bash
git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/runner.test.ts
git commit -m "feat(uitest): 批5 core——StepOutcome.startedAt + buildUitestTrace 归属/截断/结构纯函数"
```

---

### Task 2: 桌面宿主——replayCase 落 trace + uitest:traceRead

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（executeOnce trace 落盘 + traceRead 通道）
- Test: desktop 对应测试文件（Task 0 核查锚点为准）

**Interfaces:**
- Consumes: Task 1 `buildUitestTrace(runId, caseId, outcomes, networkEntries, finishedAt)`；driver.network?（:85-104 五可选面既有）；uitestRunsDir（makeReplayVisual :363 用例既有引用形）
- Produces:
  - replayCase 落盘 `<uitestRunsDir()>/<runId>/trace.json`（writeFileSync JSON.stringify；mkdir 已有段沿用）
  - `uitest:traceRead` IPC：`(userId, runId) → { trace: UitestTrace | null }`（归属校验照 :1124 runGet 形态；ENOENT/parse 失败→null）

- [ ] **Step 1: 写失败测试**

断言要点：
1. replayCase 后盘上 trace.json 存在且 JSON.parse 得 version:1、steps 长度=步数、network 为数组
2. driver.network 返回样例条目 → trace.steps[].network 区间归属正确（构造已知 ts/startedAt）
3. traceRead：有 trace 文件 → 返回 trace 对象；旧 run（无文件）→ { trace: null }；他人 runId → 归属拒绝（照 runGet 同文案族）
4. 落盘失败（目录只读替身）不掩 run 结论——run 照常收口（吞错记日志形态照 saveDiff 既有口径 :403 区）

- [ ] **Step 2: 跑测试确认失败**（desktop vitest 跑法照 worktree 实况）

- [ ] **Step 3: 实现——executeOnce 落盘段（:798 persistUitestOutcomes 前后插入）**

```ts
        // EN13 trace 轻量版（批 5 裁定 6）：run 终态组装落盘——aria 经
        // 返回 outcomes 按引用可见（裁定 1，不经 onStep）；落盘失败吞错
        // 记日志不掩 run 结论（照 saveDiff 口径）
        try {
          const trace = buildUitestTrace(
            runId,
            caseId,
            results.outcomes,
            driver.network?.() ?? [],
            Date.now(),
          );
          // Task 0 C2：runs/<runId>/ 目录 mkdir 只由视觉步 saveDiff 触发
          // ——trace 落盘自带 mkdirSync
          mkdirSync(path.join(uitestRunsDir(), String(runId)), {
            recursive: true,
          });
          writeFileSync(
            path.join(uitestRunsDir(), String(runId), "trace.json"),
            JSON.stringify(trace),
          );
        } catch (cause) {
          // Task 0 D2：本文件 Log 形态为单参模板串（Winston printf 只取
          // message，第二对象参会丢）——照既有 describeCause 形
          Log.warn(`uitest trace 落盘失败（不影响 run 结论）: ${describeCause(cause)}`);
        }
```

（Log/describeCause/uitestRunsDir import 照本文件既有形；插入点照 Task 0 核查实况——driver.network 取缓冲须在 ephemeral.close() 前（Task 0 C3）。）

traceRead 通道（:1124 runGet 附近）：

```ts
  handleUser(
    "uitest:traceRead",
    async (_event, userId, runId: unknown) => {
      const id = requireIntId(runId, "runId");
      const owned = await UitestRepo.getRunWithSteps(id, userId);
      if (!owned) return { trace: null as const };
      try {
        return {
          trace: JSON.parse(
            readFileSync(
              path.join(uitestRunsDir(), String(id), "trace.json"),
              "utf-8",
            ),
          ) as UitestTrace,
        };
      } catch {
        // 旧 run 无 trace 或档损坏——宽容 null（前端段隐藏）
        return { trace: null as const };
      }
    },
  );
```

- [ ] **Step 4: 跑测试确认通过 + typecheck**

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts <测试文件>
git commit -m "feat(uitest): 批5 桌面宿主——replayCase trace 落盘 + uitest:traceRead 归属读通道"
```

---

### Task 3: server 同构——executor 落 trace + runTraceRead 端点 + 直通通道

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（runOnce trace 落盘）
- Modify: `apps/tianshu-server/src/modules/team/uitest-run.controller.ts`（runTraceRead 端点）
- Modify: `packages/tianshu-protocol/src/server-event.ts`（ENDPOINTS.uitestRun 加 runTraceRead）
- Modify: `apps/tianshu-desktop/electron/domains/console/ipc.ts`（:890 区加直通注册）
- Test: server 对应 spec + 直通通道测试（如有先例锚点）

**Interfaces:**
- Consumes: Task 1 buildUitestTrace；executor 既有 runsDir 与 runOnce 段（Task 0 核查）
- Produces: server `<runsDir>/<runId>/trace.json`；`uitestRunRunTraceRead` 直通通道（ENDPOINTS.uitestRun 新键）——**server 端点落地后重跑 sdk:export**

- [ ] **Step 1: 写失败测试**（server jest：executor 落 trace 结构断言 + controller 端点归属/ENONULL 面）

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 实现**——executor 落盘段照 Task 2 形态（logger 吞错）；**Task 0 D3：server 无 runsDir 常量**——runs 路径照 saveShot（executor :798 区）内联拼 `path.join(dataRoot, "uitest", "runs", runId)` 形（以 saveShot 实况摘录为准）+ fs/promises `mkdir(..., { recursive: true })`；controller 端点照 runArtifact 形态（返回 trace 对象或 null——非 404，旧 run null 与桌面 traceRead 同语义；**Task 0 C1：run-artifact mime 表仅五图片扩展名，.json 必 400——runTraceRead 必须独立端点不走 runArtifact**）；protocol ENDPOINTS 加键（注释记批 5）；console/ipc.ts 直通注册（照 :890 uitestRunRunArtifact 行形——capability 门控 uitestRun 既有）；`npm --prefix apps/tianshu-server run sdk:export`（脚本名以实况为准——Task 0 核查）

- [ ] **Step 4: 跑测试确认通过 + server build + protocol build**

- [ ] **Step 5: Commit**

```bash
git add <五文件+测试>
git commit -m "feat(uitest): 批5 server 同构——executor trace 落盘 + runTraceRead 端点/直通通道/ENDPOINTS"
```

---

### Task 4: 前端消费——RunDetail/TeamRunPanel 网络·DOM 段

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/RunDetail.tsx`（步骤选中态 + trace 扩段）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest-run.api.ts`（traceRead 调用——桌面本地面与 server 面两 api 类各加静态方法；uitest 域不经 host-routing——Task 0 D4）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamRunPanel.tsx`（server run 同构段）
- Test: 前端组件测试（如有既有形态——无则手验记档）

**Interfaces:**
- Consumes: Task 2 `uitest:traceRead`（本地）；Task 3 `uitestRunRunTraceRead`（远程直通）；UitestTrace 类型（core export——前端经 @tianshu/core import type）
- Produces: 步骤行点击选中态（**Task 0 D4：两面板现款均无选中态**——新建 `selectedStepIndex` local state，平铺行加 onClick 高亮）→ 选中步下方展「网络/DOM」段——trace null（旧 run/无 driver.network）整段隐藏；网络列表（url/method/status/durationMs）；DOM=ariaSnapshot 折叠 `<pre>`（8KB 内）

- [ ] **Step 1: api 层加 traceRead**（**Task 0 D4 修正：uitest 域不经 host-routing——照抄模板是 `src-react/domains/ai/uitest/api/uitest-run.api.ts` 静态方法**（requestUitestRun 通道形，runGet/runArtifact 照抄——Task 0 报告 8c 有完整摘录）；team.api.ts 不存在勿寻；桌面本地面与 server 面是两份 api 类各加一静态方法）

- [ ] **Step 2: RunDetail.tsx 扩段**（**D4：新建步骤行点击选中态**（selectedStepIndex state + 高亮样式）→ 选中步下方渲染 trace 段；React Query traceRead——run 详情可用时拉；`trace === null` → 不渲染段。i18n：新文案 zh-CN/en-US 双份同批加（uitest 命名空间）；主题色用变量禁硬编码——网络状态码着色照项目规范）

- [ ] **Step 3: TeamRunPanel.tsx 同构段**（server run 详情同款——**同样新建选中态**（D4）；**Files 清单修正：TeamRunPanel 路径以实况为准**——`src-react/domains/ai/server/components/TeamRunPanel.tsx` 或 uitest 域下（Task 0 核查锚点为准），api 调用走 uitest-run.api.ts server 面方法）

- [ ] **Step 4: 全门验证**（desktop typecheck + lint + 触面测试；手验记档：dev 态起本地 run 看 trace 段——**不启动长驻服务，验证走既有 E2E/单测**，UI 手验挂账给用户）

- [ ] **Step 5: Commit**

---

### Task 5: E2E + 全量收口

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（新场景）
- Test: `npm run test:e2e:uitest`（node 22）+ 全量回归

- [ ] **Step 1: E2E 新场景（路径 L）**——真浏览器重放链：
  1. 重放两步用例（goto+expect）→ 盘上 trace.json 存在、version:1、steps.length=2（或+skipped）、steps[].startedAt 单调
  2. fixture 页触发一次 fetch → trace.network 非空且归正确步区间；networkBuffered≥1
  3. 制造失败步（expect text 不匹配）→ trace steps 该步 ariaSnapshot 字段在场（真浏览器 ariaSnapshot 面）且 ≤8192
  4. traceRead 通道：IPC 直调返回 trace 对象；伪造他人归属拒绝；旧 run 目录（手工删 trace.json）→ { trace: null }
  （断言收敛精确——探索步人工核对后钉死。）

- [ ] **Step 2: E2E 环境**（.native-node node-22 副本往返——复原步骤记报告；软链纪律照批 4）

- [ ] **Step 3: 跑 E2E**（既有 24 断言组 + 路径 L 全绿）

- [ ] **Step 4: 全量回归**（packages 596+ / desktop 6715+ / server 1588+；node 直调形态）

- [ ] **Step 5: Commit**

---

## Self-Review

**1. Spec 覆盖**（EN13 三行）：
- 「宿主经既有 onStep 钩子组装 trace JSON」——裁定 1 落地修正（b：读返回 outcomes）+ carve out 注记 ✓；「每步 outcome + NetworkEntry + aria snapshot 摘要（截断）」——Task 1 结构 + Task 2/3 落盘 ✓；「落数据根 uitest/runs/<runId>/trace.json」——桌面 uitestRunsDir + server runsDir ✓
- 消费两路：「前端 RunDetail 回放面板（时间轴 + 步骤选中看网络/DOM）」——Task 4（StepTimeline 既有时间轴不动，选中段新增）✓；「不做 trace.zip」——零触碰 ✓
- 双端：桌面 Task 2 + server Task 3 同构；前端两消费面 Task 4 ✓
- 挂账消费：P2-2 本批收口（裁定 1）✓；P3-4 不属本批 ✓

**2. Placeholder 扫描**：Task 0 八项核查锚定后各任务落位行号「以实况为准」——有精确语义与先例锚点（runGet/runArtifact/persistUitestOutcomes 形态），非 placeholder；Task 4 前端无组件测试先例时手验记档已标注。

**3. 类型一致性**：`buildUitestTrace(runId: string | number, caseId: string | number, outcomes, networkEntries, finishedAt)`（裁定 3 修正后五参 + Task 0 D1 id 收宽）Task 1 Produces = Task 2/3 Consumes ✓；`UitestTrace`/`UitestTraceStep` core 导出 → 前端 import type ✓；`uitest:traceRead` 返回 `{ trace: UitestTrace | null }` 桌面通道 = api 层 = 组件消费 ✓；`uitestRunRunTraceRead` protocol 键名 Task 3 两侧一致 ✓。

**4. 风险点自查**：trace 落盘失败吞错不掩 run 结论（Task 2 断言要点 4）；startedAt 与 durationMs 记录点同源（Task 1 Step 3 注意事项）；server sdk:export 漏跑会炸直通解析（Global Constraints 点名）；环形缓冲 500 上限轻量版边界（裁定 9 头注释）；E2E aria 断言依赖真浏览器 ariaSnapshot 面（批 3 沉淀 timeout 显式传——driver 内既有 5000ms）。
