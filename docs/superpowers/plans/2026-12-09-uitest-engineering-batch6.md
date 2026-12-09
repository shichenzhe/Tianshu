# uitest 工程版批 6（EN14/EN15/EN16）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** uitest 定时回归批并发执行（工作池信号量）+ 用例抖动率聚合（近 N 次徽章）+ 批失败聚类摘要（failureHint 通知聚合），三面同构双端落地。

**Architecture:** EN14 双份 uitest-batch.ts 各自并发化（R87 镜像纪律——不抽 core 共享池，concurrency 由宿主读全局 option 传入纯函数）；EN15 聚合纯函数单份 core（照 monitor-stats 先例），查询面两端 per-case `Promise.all` take N 同构；EN16 分类器照 error-classify.ts 手法新增 core 词表（chat 词表对 uitest 断言失败无类可归——裁定见下），数据源 = replay 摘要 error 位。

**Tech Stack:** TypeScript / Vitest（packages + desktop）/ Jest（server）/ Prisma（双端 schema 不动——零迁移）/ React（徽章+设置行）

**Spec:** docs/superpowers/specs/2026-12-07-uitest-engineering-design.md §8（EN14 :150-153 / EN15 :154-160 / EN16 :161-167）

## Global Constraints

- 双份 uitest-batch.ts（桌面 `apps/tianshu-desktop/electron/domains/ai/automation/uitest-batch.ts` / server `apps/tianshu-server/src/modules/automation/uitest-batch.ts`）**语义镜像、实现分置**（R87 裁定）——改一份必须同步镜像另一份，语义逐字对齐（差异点仅限既有的：键控 caseId number vs centralCaseId string、无 enabled/failFast/observe/notifyBody）
- 双份文件**不在 drift manifest**——镜像纪律人工保障（commit message 与 review 必查双份同步）
- 纯函数面（聚合/分类）单份进 `packages/tianshu-core/src/uitest/`，零运行时依赖；desktop 经 alias 直引源码，server 经 dist（改包源码后须 `npm --prefix packages/tianshu-core run build`）
- automation 执行链通知文案**硬编码中文不跟 i18n**（buildNotifyBody 现款先例）；前端用户可见文本一律 i18n 双份（zh-CN + en-US）
- 所有验证取真实退出码：文件重定向 + `echo "exit=$?"`（防 `| tail` 吃码）；jest 摘要用 `rtk proxy`
- worktree 软链态禁 npx/npm exec——node 直调；server jest 跑法 `cd apps/tianshu-server && node ../../node_modules/.bin/jest --silent`
- Prisma schema 零变更（批 6 不加列不加表——flake 聚合只读 testRun 现款列，failureHint 落 automationRun.uitestResultJson JSON 内）
- 顺手收口批 5 挂账两项：server getRun 步骤行 orderBy 次锚、uitest-ipc.ts 头注释通道计数

## 批内裁定（终局，review 勿翻案）

**裁定 1（EN14 并发池形态）**：`runUitestBatch` 双份各自并发化；`input.concurrency?: number` 缺省 1（=现顺序行为逐字不变）；worker 数 = `min(concurrency, caseIds.length)`；items 预分配 `caseIds.length` 空位按输入 index 直写（并发完成序不外泄——聚合输出恒按 caseIds 序稳定）。case_missing 不触发 failFast（现款语义保持）。

**裁定 2（failFast 重定义）**：spec 原文「在途跑完、未启动跳过」——worker **领** caseId 时判 `failFast && failedSeen` → skipped（仍 loadCase 取名供聚合展示，缺失兜底 `#id`）；在途 run 不中断；`failedSeen` 只认 `summary.status === "failed"`（replay 抛错=error 不触发——现款语义保持）。

**裁定 3（observe 强制串行）**：桌面版纯函数内钳制 `const concurrency = target.observe ? 1 : (input.concurrency ?? 1)`——observe 是单路 screencast 流+UI 单观察区语义，多路并发未适配，保守钳制（server 版无 observe 参数，不受影响）。

**裁定 4（concurrency 参数与 option）**：全局 option 键 `uitestBatchConcurrency`（option 表 `type: "app"` + **`name` 列**——D-a 核查：现款 option 表列为 type/name/value/note/userId，无 `key` 列；`type: "uitest"` 值域不存在，全局设置惯例 type="app"，automation.runRetention / uitest.locale 同惯例），value 为 JSON number 文本（"2"），clamp 1..4，非法/缺席回 2。资源措辞（D-f 核查校准）：桌面为**共享单例 Chromium（uitestHost hostSingleton）+ 每 run 独立 ephemeral context**——并发 = N context 非 N 浏览器进程，context 级开销远小于整实例，clamp 1..4 为保守上限；server 侧 R97 全局单浏览器互斥锁强制串行（见 Task 3 注），并发骨架照落、执行互斥不动。宿主 executeUitestTask 读 option 后经 `input.concurrency` 传入纯函数（纯函数不触库）。UI 设置面落 app-settings 对话框（Task 6）。server 侧照 `automation-retention.ts:304` findFirst+parse+clamp 先例；桌面侧照桌面 `automation-retention.ts:277` 同形（D-a 核查：automation-runner.ts 现款无任何 option 读，本批为新增面）。

**裁定 5（EN15 抖动定义）**：`flaky = 近 N 次终态既含 passed 又含 failed`（全 failed=稳定失败不算抖动——确定性缺陷不误导用户；error=基建/宿主设施故障不参与——不进分子分母）；`flakeRate = failedCount / (passedCount + failedCount)`（total=0 时 null）；`FLAKE_WINDOW = 10`。窗口 = per-case 近 10 条终态行（status != running，orderBy startedAt desc take 10；error 行占窗位但不进分子分母——可接受简化）。

**裁定 6（EN15 聚合接线形态）**：聚合纯函数单份 core `flakeSummaryOf`；查询面两端各自实现但**同构** per-case `Promise.all` `findMany` take FLAKE_WINDOW（ids = 当前列表可见行，量级几十，N+1 可接受且 take 精准——不做全表窗口函数，server 无 better-sqlite3 栈异构禁 raw SQL 假设）。桌面 IPC 通道 `uitest:flakeSummary` `{caseIds: number[]}` → `[{caseId, flaky, failedCount, passedCount, total, flakeRate}]`；server 端点 `POST uitest-run/flake-summary` `{centralCaseIds: string[]}`（ENDPOINTS.uitestRun 加键 `flakeSummary`）+ console 直通注册 + `sdk:export`。

**裁定 7（EN16 分类词表）**：spec「复用 error-classify.ts 归类」实况偏差回写——chat 词表（AUTH_FAILED/MODEL_NOT_FOUND/RATE_LIMITED/IMAGE_UNSUPPORTED/TIMEOUT/NETWORK/UNKNOWN）对 uitest 断言失败/选择器未命中等无类可归。裁定 core 新增 `uitest/failure-classify.ts`：`classifyUitestFailure(errorText: string): UitestFailureHint`，词表七类 `assertion | timeout | network | navigation | selector | credential | unknown`，关键字匹配手法照抄 error-classify.ts（大小写不敏感正则、顺序敏感先特后泛）。**数据源 = replay 摘要 error 位（D-i 决定性核查——原假设不成立，已修正）**：现款终态 failed 时摘要 error **恒 null**：core `runTestSteps` 仅 status="error"（基建步/预算/异常中断）才置 runError（runner.ts:1013-1031，failed 支不写 error 键）；桌面 replayCase 成功窗口组装 `error: results.error ?? null`（uitest-ipc.ts:862-869），中断 catch 收口后 throw 无摘要（批落 error 项）；run 行 error 列 failed 终态同不落（finishRun 仅 results.error 有值才写）。server 同构：uitest-executor.service.ts:561-569 `error: results.error ?? null`，:538 注释明写「failed 无 run 级 errorText」。**补填值（最小改法 = 摘要组装处失败步 detail 回退）**：桌面组装点改 `error: results.error ?? (results.status === "failed" ? (results.outcomes.find(o => o.status === "failed")?.detail ?? null) : null)`（Task 2 落，Files 含 uitest-ipc.ts）；server :561 组装点同构镜像（Task 3 落，:538 注释同步修正）。批接口 `UitestReplaySummary` 桌面版（uitest-batch.ts:54-61）未声明 error——补 `error?: string | null`；server 版已声明（uitest-batch.ts:67）无需补。语义统一「终态 failed/error 时携带失败原因文本」。注意：补值后 retry 前缀链（桌面 :927 / server :627 `r.error != null` 判定）对 failed 重试轮也生效——留痕增强非回归，头注释注明。failureHint **仅 failed 项带**（error 项=replay 抛错路径 catch 无文本数据源，双端同构裁定）。

**裁定 8（EN16 通知聚合）**：桌面 `buildNotifyBody` 扩失败项按类聚合计数段——「N 条疑因<类名>」按计数降序列举（类名中文映射常量，硬编码中文先例；unknown 照列「疑因未知原因」）；hardStop 恒 null 保持。`UitestResultItem` 加 `failureHint?: string`（仅 failed 项带，双端同构落 automationRun.uitestResultJson——前端批详情 UitestRunAggregate 消费）。server 无 notifyBody 不动（run 级通知已落四期五线）。

**裁定 9（顺手收口）**：server `uitest-run.repository.ts` getRun 步骤行 orderBy 仅 stepIndex 无次序锚（:174，D-g 核查属实；TestStepResultRow 含 id 列可作次锚）——加 `{ id: "asc" }` 次锚（同 index loop/branch 平铺行序稳定）；`uitest-ipc.ts` 文件头「二十二通道注册」（:949）计数陈旧——现款 registerUitestIpc 内 handleUser 实数 23（D-g 核查），Task 4 落通道后照实况修正（23+1=24）。

---

### Task 0: 契约核查（只读，偏差回写）

**Files:** 只读核查；发现偏差回写本 plan（Edit 本文件），不改代码。

**Interfaces:**
- Produces: 后续 7 个任务的形状校准（每点给核查结论回写）

核查点清单（逐点读现款并回写结论）：

- [x] **Step 1: D-a 桌面 option 读法现款**——读 `apps/tianshu-desktop/electron/domains/option/option.repo.ts`（3.8K）与 `automation-runner.ts` 现款读库形状（模块函数内 prisma 直查 vs repo helper）。结论回写 Task 4 的 option 读取代码块。
- [x] **Step 2: D-b 桌面 uitest.repo.ts 现款**——确认 `listCases`(:55)/`getCase`(:183) 签名与 TestCaseRow 形状（flake 聚合接线面）；确认 repo 现款是否已有按 caseId 查 testRun 的方法可复用。
- [x] **Step 3: D-c server case-library list 返回形状**——读 `apps/tianshu-server/src/modules/team/case-library.controller.ts:270` list 端点与 service 返回 DTO：中心用例行是否带 `configJson`（TeamLibraryPanel 徽章 tooltip 的 retryCount 联动数据源）。
- [x] **Step 4: D-d 前端现款形状**——读 `apps/tianshu-desktop/src-react/domains/app-settings/components/GeneralGroup.tsx` 与 `SettingSwitchRow.tsx`（并发行落位形状）；读 `apps/tianshu-desktop/src-react/domains/ai/automation/components/UitestRunAggregate.tsx`（failureHint 徽标落位）；确认 `src-react/domains/ai/uitest/api/` 下 api 文件清单（本地/团队两 api 类名与方法形状）。
- [x] **Step 5: D-e 桌面批单测现款**——确认 `uitest-batch` 桌面单测文件位置（`electron/domains/ai/automation/uitest-batch.test.ts`? vitest）与 server 侧 jest 测试文件位置；核对现款用例对 runUitestBatch 签名的依赖面。
- [x] **Step 6: D-f 桌面浏览器资源语义**——读 `uitest-ipc.ts` openEphemeral 段：每 run 独立 browser 实例 or 共享 host（影响裁定 4 clamp 注释措辞与并发上限合理性表述）。
- [x] **Step 7: D-g server controller 现款形状**——读 `uitest-run.controller.ts` 现款端点装饰器形状（`@Post('run-trace-read')` 邻位照抄面）与 repository `RunSummary` 返回形状。
- [x] **Step 8: D-h 桌面 E2E 现款形状**——读 `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts` 路径清单（现款 A-L 路径编号与批执行路径有无既有覆盖——Task 7 场景落位参考）。
- [x] **Step 9: D-i 摘要 error 实值语义（决定性）**——读 `uitest-ipc.ts` replayCase 摘要组装段：**终态 failed（断言失败，非中断收口）时 `ReplayRunSummary.error` 是否有值**？无值则回写裁定：replayCase 摘要组装处补 `error` 填值（failed 终态取 run 行 error 列或失败步摘要——按现款最小改法），并在 Task 2 步骤中落实。server 侧同理核查 `uitest-executor.service.ts` runOnce 返回摘要 error 填值（`results.error ?? null` 实值链）。
- [x] **Step 10: 偏差回写**——全部结论按 D-a..D-i 编号 Edit 回写本 plan 对应任务步骤；commit plan 更新。

（Task 0 执行结论：D-a/D-c/D-d/D-e/D-f/D-g/D-i 有偏差已回写对应任务；D-b/D-h 与 plan 假设一致未动 plan（结论见 task-0-report.md）。）

---

### Task 1: core 纯函数——flake 聚合 + 失败分类

**Files:**
- Create: `packages/tianshu-core/src/uitest/flake-summary.ts`
- Create: `packages/tianshu-core/src/uitest/failure-classify.ts`
- Test: `packages/tianshu-core/src/uitest/flake-summary.test.ts`
- Test: `packages/tianshu-core/src/uitest/failure-classify.test.ts`
- Modify: `packages/tianshu-core/src/index.ts`（barrel 导出追加——形状照 uitest/runner 现款导出面）

**Interfaces:**
- Produces: `flakeSummaryOf(statuses: string[]): FlakeSummary`；`FLAKE_WINDOW = 10`；`interface FlakeSummary { flaky: boolean; failedCount: number; passedCount: number; total: number; flakeRate: number | null }`；`classifyUitestFailure(errorText: string): UitestFailureHint`；`type UitestFailureHint = "assertion" | "timeout" | "network" | "navigation" | "selector" | "credential" | "unknown"`
- Consumes: 无（纯函数零依赖）

- [ ] **Step 1: 写 flake-summary 失败测试**

```ts
// packages/tianshu-core/src/uitest/flake-summary.test.ts
import { describe, it, expect } from "vitest";
import { flakeSummaryOf, FLAKE_WINDOW } from "./flake-summary";

describe("flakeSummaryOf（EN15 批 6）", () => {
  it("passed 与 failed 并存 → flaky，rate 按分母计", () => {
    const r = flakeSummaryOf(["passed", "failed", "passed", "failed", "failed"]);
    expect(r.flaky).toBe(true);
    expect(r.failedCount).toBe(3);
    expect(r.passedCount).toBe(2);
    expect(r.total).toBe(5);
    expect(r.flakeRate).toBeCloseTo(0.6);
  });

  it("全 failed（稳定失败）不判抖动", () => {
    const r = flakeSummaryOf(["failed", "failed", "failed"]);
    expect(r.flaky).toBe(false);
    expect(r.flakeRate).toBe(1);
  });

  it("全 passed 不判抖动", () => {
    expect(flakeSummaryOf(["passed", "passed"]).flaky).toBe(false);
  });

  it("error 不进分子分母（占窗位被调用方裁剪）", () => {
    const r = flakeSummaryOf(["passed", "error", "failed"]);
    expect(r.flaky).toBe(true);
    expect(r.total).toBe(2);
    expect(r.flakeRate).toBe(0.5);
  });

  it("空输入零值", () => {
    const r = flakeSummaryOf([]);
    expect(r.flaky).toBe(false);
    expect(r.total).toBe(0);
    expect(r.flakeRate).toBeNull();
  });

  it("FLAKE_WINDOW=10（窗口常量钉死）", () => {
    expect(FLAKE_WINDOW).toBe(10);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**——D-e 核查现款跑法：packages/tianshu-core **无独立 .bin/vitest**（主树亦无）；worktree 根 node_modules 现缺——先按批 5 环境配方软链主树 node_modules（.bin 链接勿漏），唯一跑法 = 仓库根 `node node_modules/vitest/vitest.mjs run --config vitest.packages.config.ts packages/tianshu-core/src/uitest/flake-summary.test.ts packages/tianshu-core/src/uitest/failure-classify.test.ts`（config include=packages/*/src/**/*.test.ts，alias @tianshu/core→src 源码）。Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 flake-summary.ts**

```ts
// packages/tianshu-core/src/uitest/flake-summary.ts
/**
 * 用例抖动率聚合（工程版批 6 EN15，照 monitor-stats 聚合先例）：
 * 纯函数零依赖，桌面 uitest.repo 与 server uitest-run.repository
 * 双端同构消费。窗口语义（批内裁定 5）：flaky = 近 N 次终态既含
 * passed 又含 failed（全 failed=稳定失败不误导；error=基建故障
 * 不进分子分母）；flakeRate = failedCount / (passedCount+failedCount)，
 * 分母 0 时 null。statuses 顺序无关（集合判定），error 行由查询面
 * 占窗（近 N 条终态含 error）后原样传入本函数——本函数只滤类不裁窗。
 */
export const FLAKE_WINDOW = 10;

export interface FlakeSummary {
  flaky: boolean;
  failedCount: number;
  passedCount: number;
  /** 参与分母的 passed+failed 数（error 不计） */
  total: number;
  /** failedCount/total；total=0 时 null */
  flakeRate: number | null;
}

export function flakeSummaryOf(statuses: string[]): FlakeSummary {
  let passed = 0;
  let failed = 0;
  for (const s of statuses) {
    if (s === "passed") passed++;
    else if (s === "failed") failed++;
  }
  const total = passed + failed;
  return {
    flaky: passed > 0 && failed > 0,
    failedCount: failed,
    passedCount: passed,
    total,
    flakeRate: total > 0 ? failed / total : null,
  };
}
```

- [ ] **Step 4: 跑 flake 测试确认通过**（同 Step 2 命令）。Expected: PASS。

- [ ] **Step 5: 写 failure-classify 失败测试**

```ts
// packages/tianshu-core/src/uitest/failure-classify.test.ts
import { describe, it, expect } from "vitest";
import { classifyUitestFailure } from "./failure-classify";

describe("classifyUitestFailure（EN16 批 6）", () => {
  it("断言 diff 文本 → assertion", () => {
    expect(classifyUitestFailure("expect(received).toBe(200)")).toBe("assertion");
    expect(classifyUitestFailure("断言失败：期望 5 实际 3")).toBe("assertion");
  });

  it("超时文本 → timeout（先于 assertion 判定）", () => {
    expect(classifyUitestFailure("Timeout 30000ms exceeded waiting for locator")).toBe("timeout");
    expect(classifyUitestFailure("Navigation timed out")).toBe("timeout");
  });

  it("网络文本 → network", () => {
    expect(classifyUitestFailure("net::ERR_CONNECTION_REFUSED at http://localhost")).toBe("network");
    expect(classifyUitestFailure("getaddrinfo ENOTFOUND example.com")).toBe("network");
    expect(classifyUitestFailure("fetch failed")).toBe("network");
  });

  it("导航文本 → navigation", () => {
    expect(classifyUitestFailure("goto 失败：ns_error abort")).toBe("navigation");
  });

  it("选择器文本 → selector", () => {
    expect(classifyUitestFailure("waiting for locator \"#submit\" to be visible")).toBe("selector");
    expect(classifyUitestFailure("strict mode violation: locator resolved to 2 elements")).toBe("selector");
  });

  it("凭据文本 → credential", () => {
    expect(classifyUitestFailure("凭据解封失败：团队密钥不匹配")).toBe("credential");
    expect(classifyUitestFailure("credential seal parse error")).toBe("credential");
  });

  it("空/null/无匹配 → unknown", () => {
    expect(classifyUitestFailure("")).toBe("unknown");
    expect(classifyUitestFailure("某种全新错误形态")).toBe("unknown");
  });
});
```

- [ ] **Step 6: 跑分类测试确认失败**。Expected: FAIL（模块不存在）。

- [ ] **Step 7: 实现 failure-classify.ts**

```ts
// packages/tianshu-core/src/uitest/failure-classify.ts
/**
 * uitest 批失败聚类词表（工程版批 6 EN16，批内裁定 7）：spec 原文
 * 「复用 error-classify.ts 归类」实况偏差回写——chat 词表
 * （AUTH_FAILED/MODEL_NOT_FOUND/...）对 uitest 断言失败/选择器未
 * 命中等无类可归，本模块照其手法（大小写不敏感正则、顺序敏感先
 * 特后泛）另立 uitest 词表。数据源 = replay 摘要 error 位（终态
 * failed 时宿主摘要携带的失败原因文本）；双端同构消费。零依赖。
 */
export type UitestFailureHint =
  | "assertion"
  | "timeout"
  | "network"
  | "navigation"
  | "selector"
  | "credential"
  | "unknown";

/** 顺序敏感：先特后泛（timeout 先于 assertion——断言文本可含「超时」
 * 字样；selector 先于 network——locator 等待文本可能含 net 字样） */
const HINT_RULES: Array<[UitestFailureHint, RegExp]> = [
  ["timeout", /timed?\s*out|timeout/i],
  ["network", /net::err|econnrefused|econnreset|fetch failed|network error|getaddrinfo|enotfound|dns/i],
  ["selector", /waiting for locator|locator resolved|strict mode violation|selector|not attached|element not visible/i],
  ["navigation", /ns_error|navigation|about:blank|goto failed|导航/i],
  ["credential", /凭据|credential|seal|解封|登录态/i],
  ["assertion", /expect|assert|断言|期望|实际|received|predicted/i],
];

export function classifyUitestFailure(errorText: string): UitestFailureHint {
  if (!errorText) return "unknown";
  for (const [hint, re] of HINT_RULES) {
    if (re.test(errorText)) return hint;
  }
  return "unknown";
}
```

- [ ] **Step 8: 跑分类测试确认通过**。Expected: PASS。若个别关键字样例失败，**以真实 playwright/runner 错误文本为准校准正则**（可读 `packages/tianshu-core/src/uitest/runner.ts` 错误消息构造段取证），不改词表类目。

- [ ] **Step 9: barrel 导出**——D-e 核查：barrel（packages/tianshu-core/src/index.ts）为**逐模块 `export * from` 列表**（uitest 系 :130-153 邻位先例），新模块**必须追加两行**（星导同时带出值与类型）：`export * from "./uitest/flake-summary";`、`export * from "./uitest/failure-classify";`（附一行批注头注释照邻位形）。

- [ ] **Step 10: 全包测试 + 构建**——`node node_modules/vitest/vitest.mjs run --config vitest.packages.config.ts` 全绿；`npm --prefix packages/tianshu-core run build`（server 面四层链直读 dist；本任务虽无 server 消费，构建为 Task 3 铺路）。真实退出码回显。

- [ ] **Step 11: Commit**

```bash
git add packages/tianshu-core/src/uitest/flake-summary.ts packages/tianshu-core/src/uitest/flake-summary.test.ts packages/tianshu-core/src/uitest/failure-classify.ts packages/tianshu-core/src/uitest/failure-classify.test.ts packages/tianshu-core/src/index.ts
git commit -m "feat(core): 批6 EN15/EN16 纯函数——flakeSummaryOf 近窗抖动聚合 + classifyUitestFailure 失败聚类词表"
```

---

### Task 2: 桌面批并发化 + failureHint 接线

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/uitest-batch.ts`（并发池 + failureHint + UitestReplaySummary 补 error + buildNotifyBody 扩）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（D-i 裁定 7 修正：replayCase 成功窗口摘要组装点 :862 补 failed 终态 error 填值——失败步 detail 回退）
- Test: `apps/tianshu-desktop/tests/ai/uitest-batch.test.ts`（D-e 核查定位——tests/ai 平铺、非 electron 同目录也非 tests/ai/automation/；现款追加用例）

**Interfaces:**
- Consumes: Task 1 `classifyUitestFailure`/`UitestFailureHint`（desktop alias 直引 packages 源码）
- Produces: `runUitestBatch(deps, input)` 签名扩展 `input.concurrency?: number`（缺省 1）；`UitestResultItem` 加 `failureHint?: string`；`UitestReplaySummary` 加 `error?: string | null`（声明补齐——实际返回面已有值）；`buildNotifyBody` 私有函数扩聚合计数段

- [ ] **Step 1: 写并发语义失败测试**（追加到现款批单测文件，形状照现款 describe 组织）：

```ts
describe("runUitestBatch 并发池（EN14 批 6）", () => {
  // deps 构造照现款 mock 形状；replay 用受控并发门（门闸计数）模拟慢用例
  it("concurrency=2 并发执行且输出按 caseIds 输入序稳定排列", async () => {
    // 3 用例，replay 每次延迟 30ms；记录开始顺序与完成顺序
    // 断言：items 顺序恒 [c1,c2,c3]；并发窗口内两个 replay 同帧在途（门闸计数 ≥2 同时在途）
  });
  it("concurrency=1（缺省）为现顺序行为：逐个执行", async () => {
    // 不传 concurrency——断言任意时刻仅 1 个 replay 在途
  });
  it("failFast 重定义：失败后未启动项 skipped、在途项跑完", async () => {
    // caseIds [a,b,c] concurrency=2；a 失败后 c 领任务时应落 skipped（loadCase 仍被调取名）；b 若已在途则其 summary 正常进聚合
  });
  it("case_missing 不触发 failFast", async () => {
    // a=case_missing，b=failed，c 正常执行不被跳过
  });
  it("observe=true 钳制 concurrency=1（裁定 3）", async () => {
    // target.observe=true 且 input.concurrency=4——断言任意时刻仅 1 个 replay 在途
  });
  it("replay 抛错并发下不中断批：error 项落位", async () => {
    // 中间用例 replay reject——其余项照常执行，items 全体落位
  });
});
```

（具体 mock/replay 形状照现款单测文件既有 helper 复用——实现者依现款形状落断言细节，上表为行为契约。）

- [ ] **Step 2: 写 failureHint/通知聚合失败测试**：

```ts
describe("failureHint 聚合（EN16 批 6）", () => {
  it("failed 项带 failureHint（摘要 error 分类）", async () => {
    // replay 返回 {status:"failed", ..., error:"expect 200 got 500"}——断言该项 failureHint === "assertion"
  });
  it("error 项不带 failureHint（无文本数据源）", async () => {
    // replay reject——该项无 failureHint 键
  });
  it("passed 项不带 failureHint", async () => {
    // summary.error 为 null/undefined——无键
  });
  it("buildNotifyBody 按类聚合计数段：多类降序列举", async () => {
    // 3 failed（2 timeout + 1 network）+1 passed——notifyBody 含「2 条疑因超时，1 条疑因网络异常」
  });
  it("unknown 照列「疑因未知原因」", async () => {
    // error="全新错误形态"——notifyBody 含「1 条疑因未知原因」
  });
  it("hardStop 恒 null 不受聚合影响", async () => {
    // 全缺——notifyBody null
  });
});
```

- [ ] **Step 3: 跑测试确认失败**。Expected: FAIL（concurrency 无效/无 failureHint 键）。

- [ ] **Step 4: 实现并发池**——`runUitestBatch` 重写主循环（保留 parse/分流/聚合段，逐字保留现款注释语义并更新头注释「顺序批执行」段为并发池语义）：

```ts
// 桌面版 runUitestBatch 核心改动示意（分流/聚合段逐字保留现款）
export async function runUitestBatch(
  deps: UitestBatchDeps,
  input: {
    userId: number;
    target: UitestTarget;
    /** EN14 批 6：工作池并发度（宿主经 option uitestBatchConcurrency
     *  读出传入；纯函数不触库）；缺省 1=现顺序行为 */
    concurrency?: number;
  },
): Promise<{ items: UitestResultItem[]; outcome: UitestBatchOutcome }> {
  const { caseIds, failFast, observe } = input.target;
  if (caseIds.length === 0) {
    // ……现款空集硬停段逐字保留（notifyBody: null）
  }
  // 裁定 3：observe 单路语义钳制（纯函数内——宿主忘传也保安全）
  const concurrency = observe
    ? 1
    : Math.max(1, Math.min(input.concurrency ?? 1, caseIds.length));
  const items: (UitestResultItem | null)[] = new Array(caseIds.length).fill(null);
  let failedSeen = false;
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, caseIds.length));
  const runOne = async (index: number): Promise<void> => {
    const caseId = caseIds[index];
    // 裁定 2：failFast 在领任务时判定——在途不中断、未启动跳过
    if (failFast && failedSeen) {
      const row = await deps.loadCase(caseId);
      items[index] = {
        caseId,
        caseName: row ? row.name : missingName(caseId),
        status: "skipped",
      };
      return;
    }
    const row = await deps.loadCase(caseId);
    if (!row) {
      // 已删（R20）：不中断批、不进批 status、计入通知——不置 failedSeen
      items[index] = { caseId, caseName: missingName(caseId), status: "case_missing" };
      return;
    }
    if (!row.enabled) {
      items[index] = { caseId, caseName: row.name, status: "skipped" };
      return;
    }
    try {
      const summary = await deps.replay(input.userId, caseId, {
        triggerType: "schedule",
        observe,
        ...(input.target.varsOverride !== undefined
          ? { varsOverride: input.target.varsOverride }
          : {}),
      });
      items[index] = {
        caseId,
        caseName: row.name,
        runId: summary.id,
        status:
          summary.status === "passed"
            ? "passed"
            : summary.status === "failed"
              ? "failed"
              : "error",
        passedSteps: summary.passedSteps,
        totalSteps: summary.totalSteps,
        // EN16：failed 项按摘要 error 分类（裁定 7——仅 failed 带）
        ...(summary.status === "failed" && summary.error
          ? { failureHint: classifyUitestFailure(summary.error) }
          : {}),
        ...(typeof summary.durationMs === "number"
          ? { durationMs: summary.durationMs }
          : {}),
      };
      if (summary.status === "failed") failedSeen = true;
    } catch {
      // replay 抛错（R23 error 项）：不中断批；无文本数据源不带 failureHint
      items[index] = { caseId, caseName: row.name, status: "error" };
    }
  };
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= caseIds.length) return;
      await runOne(index);
    }
  });
  await Promise.all(workers);
  // 稳定排序（裁定 1）：index 直写后按输入序收拢（null 不可达——全 index 覆盖）
  const settled = items as UitestResultItem[];
  // ……后续 missingCount/executed/hardStop/status 聚合段逐字保留现款
}
```

`cursor++`/`failedSeen` 均在单线程事件循环内的同步段读写（`await` 前后无丢失窗口——JS 单线程保证），无需原子原语。

- [ ] **Step 5: UitestReplaySummary 补 error 声明 + replayCase 摘要组装点补 failed 填值（D-i）+ buildNotifyBody 扩聚合段**：

```ts
/** 单用例重放摘要——error 位补声明（EN16 批 6）：现款 failed 终态恒
 *  null（D-i 核查——core runner 仅 error 终态置 runError），组装点
 *  补失败步 detail 回退后语义「终态 failed/error 时携带失败原因文本」 */
export interface UitestReplaySummary {
  id: number;
  status: string;
  passedSteps: number;
  failedSteps: number;
  totalSteps: number;
  durationMs?: number | null;
  error?: string | null;
}

/** failureHint 类名中文映射（automation 链硬编码中文先例——通知不跟 i18n） */
const HINT_LABELS_ZH: Record<string, string> = {
  assertion: "断言失败",
  timeout: "超时",
  network: "网络异常",
  navigation: "导航失败",
  selector: "选择器未命中",
  credential: "凭据故障",
  unknown: "未知原因",
};

// buildNotifyBody 内，首失败段之后、缺失计数段之前插入（裁定 8）：
// 按类聚合计数（仅 failed 项——failureHint 已在聚合项上）
const hintCounts = new Map<string, number>();
for (const item of executed) {
  if (item.status === "failed" && item.failureHint) {
    hintCounts.set(item.failureHint, (hintCounts.get(item.failureHint) ?? 0) + 1);
  }
}
const hintParts = [...hintCounts.entries()]
  .sort((a, b) => b[1] - a[1])
  .map(
    ([hint, count]) =>
      `${count} 条疑因${HINT_LABELS_ZH[hint] ?? HINT_LABELS_ZH.unknown}`,
  );
if (hintParts.length > 0) parts.push(hintParts.join("，"));
```

**D-i 落实（uitest-ipc.ts 摘要组装点补 failed 填值）**——replayCase 成功窗口 return（现款 :862-869）error 位改：

```ts
// EN16 批 6（D-i）：failed 终态回退失败步 detail——core runner 仅
// error 终态置 runError，failed（断言失败）文本在 outcomes 首个失败步；
// run 行 error 列语义不动（finishRun 仍只在 results.error 有值时落库）
error:
  results.error ??
  (results.status === "failed"
    ? (results.outcomes.find((o) => o.status === "failed")?.detail ?? null)
    : null),
```

（补值后 retry 前缀链 `r.error !== null`（:927）对 failed 重试轮也生效——留痕增强非回归，头注释注明；单测面批文件 mock replay 不触此文件，此改动由 Task 7 E2E 路径 M/B 真浏览器取证。）

- [ ] **Step 6: 跑批单测确认全绿**（真实退出码）。

- [ ] **Step 7: 桌面全量相关测试**——D-e 核查：**无 tests/ai/automation/ 目录**（automation 域测试 tests/ai 平铺）。于 apps/tianshu-desktop 内跑（worktree node_modules 就绪后 vitest 直调、禁 npx，形照该包 test 脚本 `vitest run`）：`vitest run tests/ai/uitest-batch.test.ts tests/ai/automation-runner.test.ts 2>&1; echo "exit=$?"`（批单测 + executeUitestTask 接线回归 automation-runner.test.ts 45.6K 套件——现款顺序行为用例 concurrency 缺省 1 必须全数原样通过）。

- [ ] **Step 8: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/automation/uitest-batch.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts tests/ai/uitest-batch.test.ts
git commit -m "feat(automation): 批6 EN14/EN16 桌面批——工作池并发(concurrency option/observe 钳制/failFast 领任务判定) + 摘要 failed error 填值 + failureHint 聚合与通知计数"
```

---

### Task 3: server 批镜像同构

**Files:**
- Modify: `apps/tianshu-server/src/modules/automation/uitest-batch.ts`（并发池 + failureHint——无 observe/failFast/enabled/notifyBody 差异位照旧）
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（D-i 裁定 7 修正：runOnceLocked 返回摘要组装点 :561 补 failed 终态 error 填值——失败步 detail 回退；:538 注释「failed 无 run 级 errorText」同步修正）
- Test: `apps/tianshu-server/test/automation/uitest-batch.spec.ts`（D-e 核查定位——纯函数/接线/scheduler/REST 四组 describe 同文件，现款追加）

**Interfaces:**
- Consumes: Task 1 `classifyUitestFailure`（server 经 workspace dist——Task 1 已 build）；Task 2 桌面版语义（镜像基准）
- Produces: server `runUitestBatch` 同签名扩展 `input.concurrency?: number`；`UitestResultItem` 加 `failureHint?: string`（server 版枚举成员同桌面：`case_missing` 有无 skipped 照旧差异——无 enabled 列）

- [ ] **Step 1: 写 server jest 失败测试**——照桌面 Task 2 行为契约镜像（并发序稳定/缺省顺序/failFast 领任务判定/case_missing 不触发/抛错不中断/failureHint 仅 failed/error 项不带），mock 形状照现款 server 批测试 helper。头注释镜像更新（「顺序批执行（R19 镜像：批内顺序，并行 worker 留⑤）」段改为并发池语义——R19 由本批兑现，注明）。

- [ ] **Step 2: 跑确认失败**——`cd apps/tianshu-server && node ../../node_modules/.bin/jest --silent <批测试文件> > /tmp/jest-b6-t3.log 2>&1; echo "jest-exit=$?"`。Expected: FAIL。

- [ ] **Step 3: 实现镜像**——主循环照 Task 2 Step 4 同构改写：键控 `centralCaseId`（string）；无 enabled 分流、无 failFast/observe/varsOverride 差异位照旧（varsOverride 条件展开保留）；failureHint 分类调用同桌面（`classifyUitestFailure` import 自 `@tianshu/core` dist）；`UitestReplaySummary.error` 现款已声明（:60-67）无需补，**但 failed 终态实值 null（D-i）——runOnceLocked 返回组装点（:561-569）镜像 Task 2 的失败步 detail 回退**：`error: results.error ?? (results.status === 'failed' ? (results.outcomes.find((o) => o.status === 'failed')?.detail ?? null) : null)`（:538 注释同步改「failed 取失败步 detail」；retry 前缀链 :627 对 failed 重试轮生效——头注释注明）。头注释差异段（无 enabled/failFast/observe/notifyBody）更新措辞——**failFast 重定义 server 版不适用（无 failFast 参数）**，worker 池骨架/稳定排序/领任务语义镜像。**R97 注记（D-f）**：server replay 执行被 `UitestExecutorService.locked()` 全局单浏览器互斥锁强制串行（:344-349，「批面 bypass 队列数组但同锁串行」）——并发骨架照落、**锁与执行语义本批不动**（并发语义 = 领任务并发 + 执行 R97 串行排队），头注释如实注明防误导（不改 R97 是保守裁定：server 侧单容器单浏览器上下文隔离未验证）。

- [ ] **Step 4: 跑 server 批测试确认全绿**（真实退出码）。

- [ ] **Step 5: 镜像纪律自查**——`diff <(sed -n '148,256p' apps/tianshu-desktop/electron/domains/ai/automation/uitest-batch.ts) <(sed -n '115,242p' apps/tianshu-server/src/modules/automation/uitest-batch.ts)` 人工比对主循环段（D-e 核查边界：桌面 runUitestBatch :148-256、server :115-242；差异仅限键控名/差异参数位），逐 hunk 确认语义逐字镜像；结论写入 report。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-server/src/modules/automation/uitest-batch.ts apps/tianshu-server/src/modules/team/uitest-executor.service.ts apps/tianshu-server/test/automation/uitest-batch.spec.ts
git commit -m "feat(automation): 批6 EN14/EN16 server 批镜像——工作池并发 + 摘要 failed error 填值 + failureHint 聚合（R19 并行 worker 兑现，执行面 R97 串行注记）"
```

---

### Task 4: 桌面宿主接线——option 读 + flake 聚合 + IPC 通道

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts`（executeUitestTask 读 option 传 concurrency）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts`（flakeSummaries 聚合查询）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（flakeSummary 通道 + 头注释计数修正——裁定 9）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`（allowlist 加 `uitest:flakeSummary`）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-repo.test.ts` + `tests/uitest/uitest-ipc.test.ts`（D-e 核查定位——tests/uitest/ 平级目录，非 tests/ai/；真库不可行则 mock prisma 两路替身法照现款 vi.mock commons/prisma-client 形）

**Interfaces:**
- Consumes: Task 1 `flakeSummaryOf`/`FLAKE_WINDOW`/`FlakeSummary`；Task 2 桌面 runUitestBatch 新签名
- Produces: IPC 通道 `uitest:flakeSummary`（入 `{caseIds: number[]}`，出 `{caseId, flaky, failedCount, passedCount, total, flakeRate}[]`——Task 6 前端消费）；executeUitestTask 经 option 注入 concurrency

- [ ] **Step 1: executeUitestTask option 读取**（D-a 核查定形：桌面先例 = `automation-retention.ts:277` 模块函数内 `prisma.option.findFirst` 直查；option 表列 **type/name/value**——无 `key` 列，全局设置 type="app"；automation-runner 现款无 option 读，本批新增面）：

```ts
// automation-runner.ts executeUitestTask 内，parseUitestTarget 之前：
/** EN14 批 6：全局批并发度（option 行 type="app" + name=
 *  uitestBatchConcurrency，value 为 JSON number 文本，clamp 1..4 缺省 2
 *  ——共享单例 Chromium 多 ephemeral context（D-f），clamp 为保守上限；
 *  observe 单路语义由纯函数内钳制兜底，裁定 3/4） */
let batchConcurrency = 2;
try {
  const opt = await prisma.option.findFirst({
    where: { type: "app", name: "uitestBatchConcurrency" },
  });
  if (opt?.value) {
    const n = JSON.parse(opt.value);
    if (typeof n === "number" && Number.isFinite(n)) {
      batchConcurrency = Math.max(1, Math.min(Math.floor(n), 4));
    }
  }
} catch {
  // option 读取失败回缺省 2（批执行不被配置面拖垮）
}
// runUitestBatch 调用入参追加 concurrency: batchConcurrency
```

（D-a 已核：`type: "app"` + `name` 列为现款唯一正确形状——schema `model option` 列 type/name/value/note/userId；写面 Task 6 经 SettingsApi.set 落同型行。）

- [ ] **Step 2: uitest.repo 加 flakeSummaries**：

```ts
/** EN15 批 6：用例抖动聚合（近 FLAKE_WINDOW 次终态，per-case take
 *  精准——ids 为当前列表可见行，量级几十；Promise.all N+1 可接受，
 *  裁定 6）。error 行占窗位不进分子分母（flakeSummaryOf 内滤）。 */
static async flakeSummaries(
  caseIds: number[],
  userId: number,
): Promise<Map<number, FlakeSummary>> {
  const rows = await Promise.all(
    caseIds.map((caseId) =>
      prisma.testRun.findMany({
        where: { caseId, status: { not: "running" } },
        orderBy: { startedAt: "desc" },
        take: FLAKE_WINDOW,
        select: { status: true },
      }),
    ),
  );
  const map = new Map<number, FlakeSummary>();
  caseIds.forEach((caseId, i) => {
    map.set(caseId, flakeSummaryOf(rows[i].map((r) => r.status)));
  });
  return map;
}
```

（归属校验：testRun 无 userId 列——caseId 归属由调用方 IPC 层先经 listCases/getCase 归属过滤后的 ids 保证，通道层 Step 3 落。）

- [ ] **Step 3: uitest-ipc 加 flakeSummary handleUser**（照 `uitest:traceRead` 邻位 handleUser 形状：requireIntId 族/归属校验/try 泛捕——Task 0 D-b 核对现款形状）：

```ts
// 入参 zod：{ caseIds: z.array(z.number().int()).min(1).max(200) }
// 归属校验：逐 caseId 经 UitestRepo.getCase(caseId, userId) 归属过滤
// （无权/不存在 id 直接从结果集剔除——不泄露存在性，照 traceRead 语义）
// 出参：[{ caseId, flaky, failedCount, passedCount, total, flakeRate }]
```

- [ ] **Step 4: ipc-channels.ts allowlist 加 `"uitest:flakeSummary"`**（数组追加一行；IpcInvokeChannel 类型自动派生）。同步修正 uitest-ipc.ts 头注释通道计数（裁定 9——照实况数一遍，本批落通道后计数再 +1）。

- [ ] **Step 5: 测试**——repo 聚合用 mock prisma 替身（照现款两路替身法）：flakeSummaries 分桶/take 语义、IPC 归属剔除语义。跑桌面相关测试全绿（真实退出码）。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/automation/automation-runner.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts <测试文件>
git commit -m "feat(uitest): 批6 EN14/EN15 桌面宿主——executeUitestTask option 并发注入 + uitest:flakeSummary 聚合通道"
```

---

### Task 5: server 宿主接线——option 读 + flake 端点 + 协议/sdk

**Files:**
- Modify: `apps/tianshu-server/src/modules/automation/automation-runner.ts`（executeUitestTask 读 option 传 concurrency——照 `automation-retention.ts:304` 先例）
- Modify: `apps/tianshu-server/src/modules/team/uitest-run.repository.ts`（flakeSummaries + getRun orderBy 次锚——裁定 9）
- Modify: `apps/tianshu-server/src/modules/team/uitest-run.controller.ts`（flake-summary 端点）
- Modify: `packages/tianshu-protocol/src/server-event.ts`（ENDPOINTS.uitestRun 加 `flakeSummary: "uitest-run/flake-summary"`）
- Modify: `apps/tianshu-desktop/electron/domains/console/ipc.ts`（`server:uitestRunFlakeSummary` 直通注册）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`（allowlist 加 server 直通通道）
- 产物: `apps/tianshu-server/openapi.json` + `sdk/api-types.d.ts`（`npm run sdk:export` 重跑）+ protocol dist 重建

**Interfaces:**
- Consumes: Task 1 `flakeSummaryOf`（server dist）；Task 3 server runUitestBatch 新签名
- Produces: server 端点 `POST uitest-run/flake-summary`（入 `{centralCaseIds: string[]}` 出同桌面形状 + centralCaseId 键控）；桌面直通通道 `server:uitestRunFlakeSummary`（Task 6 消费）

- [ ] **Step 1: automation-runner option 读取**——照 `automation-retention.ts:304` 形（`prisma.option.findFirst` + parse + clamp 1..4 缺省 2，非法回 2 注释措辞照该文件「逐字段 clamp 回退」先例）；键形状 D-a 已核：server 现款同 `{ type: 'app', name: 'automation.runRetention' }`——本批同型 `type: 'app', name: 'uitestBatchConcurrency'`（与桌面 Step 1 同键名同值域，双端同构行）；`runUitestBatch` 调用（:723）入参追加 `concurrency`（执行面 R97 串行注记见 Task 3 Step 3——option 读取与传参照落，不改执行锁）。

- [ ] **Step 2: repository flakeSummaries**——同构 Task 4 Step 2（`prisma.testRun.findMany` where `centralCaseId` in + status not running、take FLAKE_WINDOW、Promise.all per-case；`import { flakeSummaryOf, FLAKE_WINDOW, type FlakeSummary } from '@tianshu/core'`）。**顺手收 getRun 次锚（裁定 9）**：`uitest-run.repository.ts:174` 区 orderBy `[{ stepIndex: "asc" }, { id: "asc" }]`。

- [ ] **Step 3: controller 端点**——D-g 核查定形：`run-trace-read` 现款是 **@Get**（:645，@TeamFace + @ApiOperation + @ApiWrappedOk + @Query DTO）非带 body 先例；**带 body POST 邻位照抄面 = `schedule-toggle`/`schedule-create`**（@Post + @TeamFace() + @HttpCode(HttpStatus.OK) + @Body + zod 400 直出——varsOverride 同源 zod 先例 :242）：

```ts
@Post('flake-summary')
// 鉴权 @TeamFace()（R95 单团队全员可读）+ @HttpCode(HttpStatus.OK)
flakeSummary(@Body() body: { centralCaseIds: string[] }) {
  // zod 校验 min 1 max 200；逐 id 不可控剔除（无权/不存在不泄露——
  // server 单团队全员可读，未知 id 返回零值行照算或剔除？裁定：
  // 中心行不存在→结果集剔除（与桌面 getCase 归属剔除同语义）；
  // 存在但零 runs→零值行返回（flaky:false, total:0, flakeRate:null)）
  // 出参每行另附 retryCount（D-c 核查：case-library list 端点
  // CentralCaseSummary 不含 configJson——列表面瘦身现款裁定不动
  // list；TeamLibraryPanel 徽章 tooltip 的 retry 联动数据源由本端点
  // 附带：server 侧查 centralTestCase.configJson parse retryCount ?? 0）
}
```

- [ ] **Step 4: protocol + 直通 + sdk**——ENDPOINTS.uitestRun 加键（`flakeSummary: "uitest-run/flake-summary"`，现款 12 键顺位追加——server-event.ts:726-739）；`npm --prefix packages/tianshu-protocol run build` 重建 dist；console/ipc.ts 加 `server:uitestRunFlakeSummary` 直通——D-g 核查定形：**带 body 的直通用 `remoteHandler`**（`server:uitestRunFollowToggle` :905-908 / `server:uitestRunScheduleToggle` 邻位行形），`remoteGetHandler`（runTraceRead :897-900 所用）是 GET 无 body 形不适用；ipc-channels allowlist 加通道；`npm run sdk:export -w apps/tianshu-server`（重跑后 git status 必查 openapi.json/api-types.d.ts 增量）。

- [ ] **Step 5: server jest**——repository flakeSummaries mock 替身测试 + controller zod/剔除语义测试（照现款 team 域 jest 形状）；`cd apps/tianshu-server && node ../../node_modules/.bin/jest --silent > /tmp/jest-b6-t5.log 2>&1; echo "jest-exit=$?"` 全绿。

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-server/src/modules/automation/automation-runner.ts apps/tianshu-server/src/modules/team/uitest-run.repository.ts apps/tianshu-server/src/modules/team/uitest-run.controller.ts packages/tianshu-protocol/src/server-event.ts apps/tianshu-desktop/electron/domains/console/ipc.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-server/openapi.json apps/tianshu-server/sdk/api-types.d.ts <测试文件>
git commit -m "feat(uitest): 批6 EN14/EN15 server 宿主——option 并发注入 + flake-summary 端点/直通/sdk + getRun 次锚顺手收"
```

---

### Task 6: 前端——徽章 + failureHint 展示 + 并发设置行

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts`（flakeSummary 静态方法——照 uitest 域不经 host-routing 裁定，invoke 直通）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest-run.api.ts`（server 面 flakeSummary——requestUitestRun 三参形）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseListView.tsx`（本地列表抖动徽章——D-d 核查：本地列表在 **views/** 非 components/）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx`（团队库抖动徽章）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/automation/components/UitestRunAggregate.tsx`（failureHint 徽标）
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/GeneralGroup.tsx`（批并发 Select 行——D-d 核查落位）
- Modify: `src-react/i18n/locales/{zh-CN,en-US}/uitest.json` + `settings.json`（若并发行落 settings 命名空间——D-d 核对现款命名空间）

**Interfaces:**
- Consumes: Task 4 `uitest:flakeSummary` 通道；Task 5 `server:uitestRunFlakeSummary` 直通；Task 1/2/3 failureHint 枚举
- Produces: 用户可见徽章（flaky 时显示）+ tooltip 文案（含 retryCount 联动提示——flaky 且 configJson 无 retryCount 时追加「建议配置重试」）+ 批详情 hint 徽标 + 设置面板并发行

- [ ] **Step 1: api 两面**——本地 `UitestApi.flakeSummary(caseIds: number[])`（invoke `uitest:flakeSummary` 照 readTrace/readScreenshot 静态方法形）；团队 `UitestRunApi.flakeSummary(connId, centralCaseIds)`（requestUitestRun("server:uitestRunFlakeSummary", {centralCaseIds}, connId) 三参形照 runTraceRead）。

- [ ] **Step 2: 抖动徽章组件**——两列表共用小组件（DRY；落 `src-react/domains/ai/uitest/components/FlakeBadge.tsx`）：

```tsx
// props: { summary: FlakeSummary; retryCount?: number }
// flaky=false → null（零渲染）
// flaky=true → badge（主题变量 class，禁硬编码蓝色系——CLAUDE.md 主题规范）
//   文案：t("uitest:flakeBadge", { failed: failedCount, total })
//   tooltip：t("uitest:flakeTooltip", { failed: failedCount, window: FLAKE_WINDOW（前端经 api 返回或常量复刻——裁定：常量复刻 10 注明同源注释） })
//   retryCount === 0 时追加 t("uitest:flakeRetryHint")
```

- [ ] **Step 3: 两列表接线**——CaseListView（views/）：`useQuery` 拉本页 caseIds 聚合（key 带 ids 排序串防陈旧），行组件挂 FlakeBadge（retryCount 经 parseCaseConfig(cfg.configJson)?.retryCount ?? 0——本地行带 configJson 列）；TeamLibraryPanel：同构拉 server 面（**D-c 核查：中心 list 行 CentralCaseSummary 不含 configJson**——retryCount 改由 flake-summary 端点响应附带（Task 5 Step 3），行上不解析）。ids 变化/窗口聚焦拉取行为照两面板现款 query 习惯（refetchOnWindowFocus 现款值不动）。

- [ ] **Step 4: UitestRunAggregate failureHint 徽标**——聚合项 failed 且带 failureHint 时在状态徽标旁追加 hint 小标（`uitest:failureHint_<类>` 键枚举七类双份 i18n；unknown 同表）。

- [ ] **Step 5: app-settings 并发行**——D-d 核查定形：GeneralGroup 现款无 Select 控件——下拉一律 **DropdownMenu 块**（uitestLocale 块 :158-196 照抄面：Label + DropdownMenuTrigger Button w-40 + Check 选中态）；SettingSwitchRow 是布尔 Switch 行不可承载。读写经 `SettingsApi.getAll()`（初始载入 + toOptionMap）与 `SettingsApi.set(name, value)`（切换即写 + useSaveOrRevert 失败回滚）——option 键契约内联字面量注释（`uitest.locale` :52 先例）。追加「批执行并发」四档下拉（1/2/3/4，值持久化 JSON number 文本——主进程 executeUitestTask 下次批现读生效）；缺省显示 2（option 无行时显示缺省，写入才建行——settings:set upsert 语义）。

- [ ] **Step 6: i18n 双份**——`uitest.json` 键：`flakeBadge`/`flakeTooltip`/`flakeRetryHint`/`failureHint_assertion`/`failureHint_timeout`/`failureHint_network`/`failureHint_navigation`/`failureHint_selector`/`failureHint_credential`/`failureHint_unknown`；settings 命名空间键照 D-d 现款（`batchConcurrency` 等）。zh-CN 与 en-US 同批添加（嵌套 camelCase、无顶层重名）。

- [ ] **Step 7: 构建+lint**——`npm run typecheck`（根委托桌面）+ `npm run lint`；真实退出码。

- [ ] **Step 8: Commit**

```bash
git add apps/tianshu-desktop/src-react/domains/ai/uitest/ apps/tianshu-desktop/src-react/domains/ai/automation/components/UitestRunAggregate.tsx apps/tianshu-desktop/src-react/domains/app-settings/components/GeneralGroup.tsx apps/tianshu-desktop/src-react/i18n/locales/
git commit -m "feat(uitest): 批6 EN15/EN16 前端——抖动徽章(双列表+retry 联动) + 批详情 hint 徽标 + 批并发设置行"
```

---

### Task 7: E2E + 全量收口

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（批并发真浏览器场景）
- Modify: server E2E 套件（`apps/tianshu-server/test/` ——`test:e2e:server` 链路加 flake-summary 冒烟，位置照现款 ⑦ 通知关注后追加）

**Interfaces:**
- Consumes: 全部前序任务产物
- Produces: 路径 M（桌面批并发）+ server E2E ⑧（flake 端点全链）

- [ ] **Step 0: E2E core-shim 补批 6 两模块（D-j 偏差回写——批 6 基线已实证现款 E2E 红）**：E2E 钩子 core-shim 是显式拷贝清单制（e2e-uitest-smoke.ts `writeAndRegisterModuleHooks`）—— uitest.repo.ts 的 `import { FLAKE_WINDOW } from "@tianshu/core"` 在 shim 缺模块时 ESM 链接期炸（基线报错原文 `does not provide an export named 'FLAKE_WINDOW'`）。补两处：①拷贝清单加 `copyCoreFile(path.join("uitest", "flake-summary.ts"), []);` + `copyCoreFile(path.join("uitest", "failure-classify.ts"), []);`（两模块零依赖零 rewrites，落 :338 error-classify.ts 行邻位）；②core-shim.mjs 导出清单（:392-415 数组）加 `'export * from "./flake-summary.ts";'` + `'export * from "./failure-classify.ts";'`。落完跑现款 A-L 全量基线确认绿（node 22：`~/.nvm/versions/node/v22.23.1/bin/node tests/ai/uitest/e2e-uitest-smoke.ts`——本机 node 26.7 不认脚本自重启的 --experimental-transform-types flag；.native-node 已由 controller 装配 node-22 ABI 127 真拷贝版）。

- [ ] **Step 1: 桌面 E2E 路径 M**（真浏览器，照现款路径结构）：

```ts
// 场景 1：建 3 用例（快步进，每个 2-3 步）→ 建 automation 任务 target 3 caseIds
// → 直调批路径（照现款 schedule 触发接线）→ 断言：
//   a) automationRun.uitestResultJson 三项顺序 === caseIds 输入序（稳定排序）
//   b) 并发生效：总耗时 < 3×单用例串行耗时（或 in-flight 计数断言——按 D-h 现款取证手段）
// 场景 2：concurrency=1（option 写 1）重跑——串行（耗时 ≥ 3×单用例）
//   （或对照观察流/日志取证——按 D-h 现款最轻手段）
// 场景 3：flakeSummary 通道三态——有 runs 用例返回 flaky/计数、
//   无 runs 用例返回零值行、无权 id 被剔除
```

（D-h 已核：现款路径 **A-L**（头注释 :2-5，L=批 5 trace），M 为下一字母 ✓；**路径 D 已覆盖定时回归批执行**——真迁移链建库 + 真 replay + `automationRun.uitestResultJson` prisma 直查断言（:1037-1228），路径 M 场景 1/2 复刻该取证面；**并发生效取证现款无先例需新建**——wall-clock 对照（3 用例各自 ≥N ms 慢步）或 run 行 startedAt/finishedAt 区间重叠断言，比 in-flight 计数更贴现款手段；场景 3 三态照批 5 路径 L traceRead 三态结构复刻。）

- [ ] **Step 2: server E2E ⑧**——照现款 ⑦（通知关注双路径）结构追加 flake-summary 全链：造中心用例+runs → 端点返回聚合 → 直通通道桌面侧断言。位置与跑法照 `test:e2e:server` 现款编号段。

- [ ] **Step 3: 全量三件套**——`npm run test:packages`（包 602+批 6 新增）；`cd apps/tianshu-server && node ../../node_modules/.bin/jest --silent > /tmp/jest-b6-full.log 2>&1; echo "jest-exit=$?"`（1591+新增）；桌面 vitest 全量（6721+新增）。全部真实退出码回显。

- [ ] **Step 4: E2E 两链路**——`npm run test:e2e:uitest`（真浏览器含路径 M）；`npm run test:e2e:server`（含 ⑧）。真实退出码。

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts apps/tianshu-server/test/
git commit -m "test(uitest): 批6 E2E——路径M 批并发/稳定排序/flake 三态真浏览器 + server E2E ⑧ flake 全链"
```

---

## Self-Review（已执行）

**Spec 覆盖**：EN14 并发池/failFast 重定义/稳定排序/option 缺省 2/sharding 不做（零任务——YAGNI）✅；EN15 近 N 聚合/抖动徽章/retryCount 联动/照 monitor 先例（flake-summary.ts 头注释注明）✅；EN16 failureHint 聚合项/通知按类计数/零 LLM（纯正则）✅。EN14「R19 由本批兑现」→ Task 3 头注释更新；spec 字面「复用 error-classify.ts 归类」偏差 → 裁定 7 回写说明。

**占位扫描**：Task 0 为核查任务（只读+回写，合规）；Task 2 测试步骤给行为契约而非逐字 mock（mock 形状依现款文件——已注明「照现款 helper」并给断言契约清单）；其余任务代码块完整。

**类型一致性**：`FlakeSummary`/`UitestFailureHint`/`failureHint?: string`/`error?: string | null`/`concurrency?: number` 跨任务签名一致；IPC 通道名 `uitest:flakeSummary`、直通名 `server:uitestRunFlakeSummary`、端点键 `flakeSummary`、ENDPOINTS 值 `"uitest-run/flake-summary"` 四点逐字对齐（跨段终验清单纪律）。

**预检冲突表**（pre-flight 输入）：
| 任务对 | 共享面 | 结论 |
|---|---|---|
| T2↔T3 | 双份 uitest-batch.ts 镜像 | T3 以 T2 落定语义为基准镜像；顺序派发无冲突 |
| T2↔T4 | runUitestBatch 新签名消费 | T4 的 executeUitestTask 在 T2 之后接线，一致 |
| T4↔T5 | ipc-channels.ts allowlist 双改 | T4 加 uitest:flakeSummary、T5 加 server:uitestRunFlakeSummary——不同键，顺序派发无冲突 |
| T5↔T6 | uitest-run.api.ts / ENDPOINTS | T6 消费 T5 落定的通道名——已在本 plan 逐字钉死 |
| T1↔T3 | @tianshu/core dist | T1 Step 10 已 build；worktree 四层链直读 worktree 内 dist |
