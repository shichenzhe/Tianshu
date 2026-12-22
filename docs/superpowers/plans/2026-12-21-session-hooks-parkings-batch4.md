# 会话记录 / Hook 战线挂账清偿批 4 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清掉三条满负载偶发失败（测试侧）与等待助手 / 守卫测试的已知盲区——服务端 `relay-member` 首连失败、`chat-cache-usage` 即写锚样本数多 1、桌面 `relay-transport` 启动超时；同步 `waitFor` 补运行时守卫并收敛四处本地异步轮询助手；uitest E2E 守卫补三条断言（`.js` 后缀候选、相对导入落空即红、拷贝件表反查）。

**Architecture:** 全部改动在测试侧、零生产代码改动。三条偶发失败的根因已由只读探查用一次性探针确定性复现（报告在 `.superpowers/sdd/2026-12-21-session-hooks-parkings-batch4/probe-e{1,2,3}-*.md`），修法各取最小：等到本用例自己的写入才停、首连瞬态有界重试、启动闸与用例预算同抬。`support/wait-for.ts` 的同步 `waitFor` 对「断言返回 thenable」直接抛 `TypeError`（与 type-aware lint 的 `no-misused-promises` 互补），四处与 `waitForAsync` 同构的本地助手删掉实现改用公共版。守卫把「相对导入解析落空」从静默跳过变成红（prisma 生成物豁免），并反查拷贝件表的键仍被引用。

**Tech Stack:** Jest + TypeScript（服务端 `apps/tianshu-server`）、Vitest + TypeScript（桌面 `apps/tianshu-desktop`）。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md` §5.13；挂账出处 `docs/architecture/complexity-budget.md` P3-172 (16) d) e) f) g)、P3-170 (12)。

## Global Constraints

- 零生产代码改动：三个任务只动 `apps/tianshu-server/test/**` 与 `apps/tianshu-desktop/tests/**`。根因若指向生产缺陷，停手上报，不要擅自改 `src/` 或 `electron/`。
- 不新增依赖；不新增文案 key；不改任何被测参数（如 `requestTimeoutMs`、`pingIntervalMs`）。
- 不弱化既有断言：改「等」的方式时逐处保留原 `expect` 的断言对象与期望值；重试只作用于 setup 前置，`it` 体内的 `expect` 逐字不动。
- 服务端文件：单引号、有分号、prettier 缺省格式；桌面文件：双引号、有分号、prettier 缺省格式。
- **改了哪一端的文件，就跑哪一端的 lint**：服务端 `cd "$W/apps/tianshu-server" && rtk proxy npm run lint`（type-aware、带 `--fix`——跑完看 `git status` 有没有被自动改写的文件，有则停手上报）；桌面 `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/eslint <本次改动的测试文件路径>`（必须在 `apps/tianshu-desktop` 目录下跑）。prettier 绿不等于 lint 绿。
- 验证看真实退出码：命令经 `rtk proxy`、输出重定向到 `/tmp/tr-parkings/p4/` 下的日志文件、单独 `echo "exit=$?"`；禁用 `cmd | tail` 判成败。
- worktree 软链态禁 `npx` / `npm exec` / `npm install`（jest / vitest / eslint 一律 `node ../../node_modules/.bin/<tool>`）；git 一律 `/usr/bin/git`；不用裸 `git stash`；不推送。
- 提交只 `git add` 本任务列出的文件；一次性探针文件用完即删、不得进提交（提交前 `git status --porcelain` 应为空）。
- Node 缺省 `--unhandled-rejections=throw`：测试里不要留下被丢弃的 Promise 拒绝（会击穿 jest worker）。

环境：`W=/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks`（分支 `chore/session-hooks-parkings-4`）；每条命令以 `cd "$W" && …`、`cd "$W/apps/tianshu-server" && …` 或 `cd "$W/apps/tianshu-desktop" && …` 开头，不要 `cd` 到 `/Users/hjx/workspace/mirror`；macOS 的 `cat` 在 `/bin/cat`，`grep` / `sed` 在 `/usr/bin`（BSD grep 无 `-P`）。

---

## Task 1: 服务端同步 `waitFor` 加运行时守卫 + 四处本地异步轮询助手收敛到 `waitForAsync`

**背景**：`test/support/wait-for.ts` 有两个助手——同步版 `waitFor`（断言抛错即重试）与异步版 `waitForAsync`（断言可返回 Promise）。同步版的 `try/catch` 接不住异步回调的拒绝，把异步断言交给它会「假通过」；type-aware lint 的 `no-misused-promises` 在赋值 / 传参位置拦得住，但运行时没有守卫。另有四个 spec 各自带一份与 `waitForAsync` 同构的本地异步轮询助手（三个逐行为同构，`automation-scheduler.spec` 的那份只是缺省超时 12 秒）。本任务给同步 `waitFor` 补运行时守卫、把四处实现收敛到公共版；scheduler 保留一个三行薄封装只为保住 12 秒预算（18 个调用点不动）。

**Files:**
- Modify: `apps/tianshu-server/test/support/wait-for.ts`
- Modify: `apps/tianshu-server/test/support/wait-for.spec.ts`
- Modify: `apps/tianshu-server/test/modules/automation-scheduler.spec.ts`
- Modify: `apps/tianshu-server/test/modules/automation-save-enabled.spec.ts`
- Modify: `apps/tianshu-server/test/modules/graph-api.spec.ts`
- Modify: `apps/tianshu-server/test/modules/webhook.spec.ts`

**Interfaces:**
- Consumes: 既有 `waitForAsync(assertion: () => void | Promise<void>, timeoutMs = 10_000): Promise<void>`（签名不变）。
- Produces: 同步 `waitFor` 的新行为——断言返回 thenable 即抛 `TypeError('waitFor 只收同步断言——异步断言请用 waitForAsync')`；`automation-scheduler.spec.ts` 内 `waitForDb(check)`（模块内 const，缺省预算 12 秒）调用点签名不变。

- [ ] **Step 1: 改 `wait-for.spec.ts` 第 4 条，确认先红**

原文（`apps/tianshu-server/test/support/wait-for.spec.ts:36-59`，第 4 条整条）：

```ts
  it('两者不能混用：同步 waitFor 不等断言返回的 Promise——异步断言会被假通过', async () => {
    // 回调把闸门的 Promise 返回给 waitFor：同步版不 await 它，返回时回调尚未
    // 结束（若哪天改成 await 断言，这里会等过闸门而红）。闸门恒 resolve——不
    // 制造被丢弃的拒绝（Node 缺省 --unhandled-rejections=throw，逃逸会击穿进程）。
    // 刻意混用：把返回 Promise 的断言交给只收同步断言的 waitFor。类型上靠显式
    // 标注的 void 回调变量 + 下面一行 lint 豁免写明「这是故意的」——生产代码里
    // no-misused-promises 本来就拦得住这种混用，这里绕过它只为钉住「万一绕过，
    // waitFor 不会等它」
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = false;
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- 刻意混用，见上
    const asyncAssertion: () => void = () =>
      gate.then(() => {
        reached = true;
      });
    await waitFor(asyncAssertion);
    expect(reached).toBe(false);
    release();
    await gate;
    expect(reached).toBe(true);
  });
```

新文：

```ts
  it('两者不能混用：同步 waitFor 遇到异步断言直接拒绝（运行时守卫快失败）', async () => {
    // 回调把闸门的 Promise 返回给 waitFor：同步版不 await 它——运行时守卫对
    // thenable 即抛 TypeError，不再「假通过」、也不空转到超时。闸门恒 resolve——
    // 不制造被丢弃的拒绝（Node 缺省 --unhandled-rejections=throw，逃逸会击穿
    // 进程）。类型上靠显式标注的 void 回调变量 + 下面一行 lint 豁免写明「这是
    // 故意的」——生产代码里 no-misused-promises 本来就拦得住这种混用，这里绕过
    // 它只为钉住运行时守卫真的拦
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = false;
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- 刻意混用，见上
    const asyncAssertion: () => void = () =>
      gate.then(() => {
        reached = true;
      });
    await expect(waitFor(asyncAssertion)).rejects.toThrow(
      'waitFor 只收同步断言——异步断言请用 waitForAsync',
    );
    expect(reached).toBe(false);
    release();
    await gate;
    expect(reached).toBe(true);
  });
```

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/support/wait-for.spec.ts > /tmp/tr-parkings/p4/t1-s1.log 2>&1; echo "exit=$?"
```

Expected: `exit=1`——1 failed / 3 passed；失败的是第 4 条，报错是 `rejects.toThrow` 未满足（当前的 `waitFor` 对异步断言静默返回，promise resolved instead of rejecting）。闸门恒 resolve，红态下不会留下被丢弃的拒绝。

- [ ] **Step 2: `wait-for.ts` 加运行时守卫，确认转绿**

原文（`apps/tianshu-server/test/support/wait-for.ts:1-21`，同步版整段含 JSDoc）：

```ts
/** jest 版轮询等待（审批挂起/SSE 异步时点断言共用）。
 * 默认上限 10s：CI 重负载 runner 真实链路（DB/HTTP/ws 帧）可超 5s，
 * 且依赖用例已配 10–20s 显式超时——轮询预算须在其内（2026-11-19 flaky
 * 治理批次上调，原 5s 与 jest 默认 testTimeout 同量级竞速） */
export async function waitFor(
  assertion: () => void,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      assertion();
      return;
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
```

新文（其后 `waitForAsync` 整段不动）：

```ts
/** jest 版轮询等待（审批挂起/SSE 异步时点断言共用）。
 * 默认上限 10s：CI 重负载 runner 真实链路（DB/HTTP/ws 帧）可超 5s，
 * 且依赖用例已配 10–20s 显式超时——轮询预算须在其内（2026-11-19 flaky
 * 治理批次上调，原 5s 与 jest 默认 testTimeout 同量级竞速）。
 * 只收同步断言：断言返回 thenable 即抛 TypeError 快失败（与 type-aware
 * lint 的 no-misused-promises 互补的运行时守卫）——异步断言请用
 * waitForAsync：同步版的 try/catch 接不住异步拒绝，混用会假通过 */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export async function waitFor(
  assertion: () => void,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    let result: unknown;
    try {
      result = assertion();
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      continue;
    }
    // thenable 检查放在 try 之外：放进去的话 TypeError 会被当成断言失败
    // 重试到超时才红
    if (isThenable(result)) {
      throw new TypeError('waitFor 只收同步断言——异步断言请用 waitForAsync');
    }
    return;
  }
}
```

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/support/wait-for.spec.ts > /tmp/tr-parkings/p4/t1-s2.log 2>&1; echo "exit=$?"
```

Expected: `exit=0`，4 passed。

- [ ] **Step 3: `automation-scheduler.spec.ts`——本地 `waitForDb` 的实现换成薄封装**

(1) 加 import。原文（`apps/tianshu-server/test/modules/automation-scheduler.spec.ts:45`）：

```ts
import { createTestDb, type TestDb } from '../support/test-db';
```

新文：

```ts
import { createTestDb, type TestDb } from '../support/test-db';
import { waitForAsync } from '../support/wait-for';
```

(2) 实现换薄封装。原文（同文件 `:47-67`）：

```ts
/** 异步断言轮询（support/wait-for 仅收同步断言——异步回调的拒绝会被其
 * try/catch 漏接造成假通过，本组 DB 轮询用例需异步版；同步检查亦可收） */
async function waitForDb(
  check: () => void | Promise<void>,
  // CI 重负载 runner 的 runNow 异步链路可超 5s（2026-10-28 两轮实证），
  // 快机器轮询 20ms 粒度通过即返回、提额零代价
  timeoutMs = 12000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      await check();
      return;
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
```

新文：

```ts
/** 本组 DB 轮询的预算 12s（CI 重负载 runner 的 runNow 异步链路可超 5s，
 *  2026-10-28 两轮实证；快机器 20ms 粒度通过即返回、提额零代价）——实现
 *  单源在 support/wait-for 的 waitForAsync，这里只留预算差异 */
const waitForDb = (check: () => void | Promise<void>): Promise<void> =>
  waitForAsync(check, 12_000);
```

18 个调用点（`await waitForDb(`）不动。自查：`/usr/bin/grep -c "await waitForDb(" apps/tianshu-server/test/modules/automation-scheduler.spec.ts` 仍是 18；`/usr/bin/grep -c "async function waitForDb" apps/tianshu-server/test/modules/automation-scheduler.spec.ts` 为 0。

- [ ] **Step 4: `automation-save-enabled.spec.ts`——删本地定义、调用改名**

(1) 加 import。原文（`apps/tianshu-server/test/modules/automation-save-enabled.spec.ts:32`）：

```ts
import { createTestDb, type TestDb } from '../support/test-db';
```

新文：

```ts
import { createTestDb, type TestDb } from '../support/test-db';
import { waitForAsync } from '../support/wait-for';
```

(2) 删本地定义。原文（同文件 `:34-36` 起，到下一个 JSDoc 之前）：

```ts
const createChatModelMock = createChatModel as jest.Mock;

/** 异步断言轮询（automation-scheduler.spec waitForDb 同款；默认 10s
 * 同因上调——CI 重负载真实链路可超 5s，用例已配 15s 显式超时，轮询
 * 预算须在其内） */
async function waitForDb(
  check: () => void | Promise<void>,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      await check();
      return;
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) throw e;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

/** 间隔 5 分钟调度（推进后 nextRunAt 必在 5 分钟外，测试窗口内不二跳） */
```

新文：

```ts
const createChatModelMock = createChatModel as jest.Mock;

/** 间隔 5 分钟调度（推进后 nextRunAt 必在 5 分钟外，测试窗口内不二跳） */
```

(3) 调用改名（恰 1 处，`:232`）。原文：

```ts
    await waitForDb(async () => {
```

新文：

```ts
    await waitForAsync(async () => {
```

自查：`/usr/bin/grep -c "waitForDb" apps/tianshu-server/test/modules/automation-save-enabled.spec.ts` 为 0；`/usr/bin/grep -c "waitForAsync(" apps/tianshu-server/test/modules/automation-save-enabled.spec.ts` 为 1（调用处；import 行写的是 `waitForAsync }`，不带括号，不计）。

- [ ] **Step 5: `graph-api.spec.ts`——删本地定义、15 处调用改名**

(1) 加 import。原文（`apps/tianshu-server/test/modules/graph-api.spec.ts:44`）：

```ts
import { createTestApp, type WrappedBody } from '../support/test-app';
```

新文：

```ts
import { createTestApp, type WrappedBody } from '../support/test-app';
import { waitForAsync } from '../support/wait-for';
```

(2) 删本地定义。原文（同文件 `:213` 起到 `describe` 之前）：

```ts
};

/** 异步断言轮询（异步回调的拒绝会被 support/wait-for 的 try/catch 漏接，
 * automation-scheduler.spec waitForDb 同款；默认 10s 与 support/wait-for
 * 同因上调——CI 重负载真实链路可超 5s，用例已配 15s 显式超时，轮询
 * 预算须在其内） */
async function waitFor(check: () => void | Promise<void>, ms = 10_000) {
  const startedAt = Date.now();
  for (;;) {
    try {
      await check();
      return;
    } catch (e) {
      if (Date.now() - startedAt > ms) throw e;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

describe('graph/automation 九端点 + 事件（GA-T6 e2e）', () => {
```

新文：

```ts
};

describe('graph/automation 九端点 + 事件（GA-T6 e2e）', () => {
```

(3) 15 处调用改名——每一处都是同一形态。原文（15 处相同的首行）：

```ts
    await waitFor(() => {
```

新文：

```ts
    await waitForAsync(() => {
```

15 处的行号（改前）：404、452、475、489、498、539、543、556、609、643、672、700、748、841、856。可逐处手改，或用一条命令做词边界替换后核对：

```bash
cd "$W/apps/tianshu-server" && /usr/bin/sed -i '' -E 's/await waitFor\(/await waitForAsync(/g' test/modules/graph-api.spec.ts && /usr/bin/grep -c "await waitForAsync(() => {" test/modules/graph-api.spec.ts && /usr/bin/grep -c -E "\bwaitFor\(" test/modules/graph-api.spec.ts
```

Expected: 依次输出 `15`、`0`（`\bwaitFor\(` 不匹配 `waitForAsync(`）。数目对不上 → 停下来数清楚再报，不要继续。

- [ ] **Step 6: `webhook.spec.ts`——删本地定义、3 处调用改名**

(1) 加 import。原文（`apps/tianshu-server/test/modules/webhook.spec.ts:33`）：

```ts
import { createTestApp, type WrappedBody } from '../support/test-app';
```

新文：

```ts
import { createTestApp, type WrappedBody } from '../support/test-app';
import { waitForAsync } from '../support/wait-for';
```

(2) 删本地定义。原文（同文件 `:99` 起到下一个 JSDoc 之前）：

```ts
}

/** 异步断言轮询（graph-api.spec waitFor 同款；默认 10s 与
 * support/wait-for 同因上调——CI 重负载真实链路可超 5s，用例已配
 * 15–20s 显式超时，轮询预算须在其内） */
async function waitFor(check: () => void | Promise<void>, ms = 10_000) {
  const startedAt = Date.now();
  for (;;) {
    try {
      await check();
      return;
    } catch (e) {
      if (Date.now() - startedAt > ms) throw e;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

/** 原样文本体消费：模板响应 Content-Type 为 application/json 但体非 JSON
```

新文：

```ts
}

/** 原样文本体消费：模板响应 Content-Type 为 application/json 但体非 JSON
```

(3) 3 处调用改名（改前行号 281、583、595）。原文（3 处相同的首行）：

```ts
    await waitFor(async () => {
```

新文：

```ts
    await waitForAsync(async () => {
```

自查：`/usr/bin/grep -c -E "\bwaitFor\(" apps/tianshu-server/test/modules/webhook.spec.ts` 为 0；`/usr/bin/grep -c "await waitForAsync(async () => {" apps/tianshu-server/test/modules/webhook.spec.ts` 为 3。

- [ ] **Step 7: 跑五个 spec + 服务端 lint**

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/support/wait-for.spec.ts test/modules/automation-scheduler.spec.ts test/modules/automation-save-enabled.spec.ts test/modules/graph-api.spec.ts test/modules/webhook.spec.ts > /tmp/tr-parkings/p4/t1-jest.log 2>&1; echo "jest exit=$?"
/usr/bin/grep -a -E "^Tests:|^Test Suites:" /tmp/tr-parkings/p4/t1-jest.log
cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-parkings/p4/t1-lint.log 2>&1; echo "lint exit=$?"
/usr/bin/git -C "$W" status --porcelain
```

Expected: `jest exit=0`、5 套件全过（`wait-for` 4 条，其余四个套件的条数与改前相同——改前先各跑一次记下条数）；`lint exit=0`；`status` 恰为本任务的六个文件（lint 的 `--fix` 若改写了别的文件，停手上报）。

- [ ] **Step 8: 提交**

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-server/test/support/wait-for.ts apps/tianshu-server/test/support/wait-for.spec.ts apps/tianshu-server/test/modules/automation-scheduler.spec.ts apps/tianshu-server/test/modules/automation-save-enabled.spec.ts apps/tianshu-server/test/modules/graph-api.spec.ts apps/tianshu-server/test/modules/webhook.spec.ts
cd "$W" && /usr/bin/git -C "$W" commit -m "test(server): 同步 waitFor 加 thenable 运行时守卫、四处本地异步轮询助手收敛到 waitForAsync（挂账清偿批 4）"
```

## Task 2: 三条满负载偶发失败的测试侧修复

> **执行期订正（R210）**：下面 2B 的「首连瞬断」定性与有界重试处方已被证伪——真实根因是 relay 桩的通配监听在 macOS 上与别处 `127.0.0.1` 监听撞端口号被接管；修复轮 3 把两处桩改绑 `127.0.0.1` 并撤销重试助手（`3719a18a` / `f68841fe`），桌面 7 处同形桩随 Task 4 一并修。本任务里 2B 的步骤与代码保留为当时的处方记录，以文末执行记录与 spec §5.13 的 R210 为准。

**背景**：整套测试并行满负载时偶发三条红，根因均已定因（只读探查报告 `.superpowers/sdd/2026-12-21-session-hooks-parkings-batch4/probe-e{1,2,3}-*.md`），都不是生产缺陷，修法全在测试侧：
- **2A 服务端 `chat-cache-usage.spec.ts` 即写锚**：`saveCalibrationState` 是 fire-and-forget 的 upsert；同 describe 前序用例留下的在途写入在满负载下迟到，越过本用例开场的 `deleteMany` 才落库，形成一条陈旧族行（`samples=4`）；本用例的轮询「行存在即停」，读到陈旧行就以期望 3 得 4 判红。修法 = 轮询等到本用例自己的写入（`samples === 3`）才停，断言不动。
- **2B 服务端 `relay-member.spec.ts` 首连失败**：`beforeEach` 里 `startHeadlessRelay` → `connectOnce` 的 TCP/HTTP 升级在满负载下遭传输层瞬断（`ws` 的 close 先于 open → reject `relay 首连失败`）。生产语义是「重连自愈 + `main.ts` catch 记日志」，测试却把「本机新起 relay ⇒ 首连必成」当硬前提。修法 = setup 前置加有界重试，`it` 体内的断言不动。
- **2C 桌面 `relay-transport.test.ts` 启动超时**：`startRelay` 的启动闸写死 8000ms；实测启动耗时在安静 / CPU 饱和下都只有 36–67ms，超时来自宿主机级罕见停顿尾巴（内存高压 + 存储扫描突发），尾事件无法按需复现。修法 = 启动闸与用例预算同抬。

**Files:**
- Modify: `apps/tianshu-server/test/core/chat-cache-usage.spec.ts`（2A）
- Modify: `apps/tianshu-server/test/relay/relay-member.spec.ts`（2B）
- Modify: `apps/tianshu-desktop/tests/ai/console/relay-transport.test.ts`（2C）

**Interfaces:**
- Consumes: 既有 `startHeadlessRelay(options: HeadlessRelayOptions): Promise<void>`（签名不变）。
- Produces: `relay-member.spec.ts` 模块内 `startRelayWithRetry(connect: () => Promise<void>, options?: { attempts?: number; backoffMs?: number }): Promise<void>`（缺省 3 次 / 200ms；仅该 spec 文件内使用）。

改前基线（2026-12-21 在分支起点实测）：`chat-cache-usage.spec.ts` 7 条、`relay-member.spec.ts` 7 条、桌面 `relay-transport.test.ts` 5 条，全绿。

- [ ] **Step 1（2A）: 加一次性迟到写探针，确认原始轮询先红**

探针把时序人为拨开（不进提交）：本用例自己的即写拖慢 600ms，并在轮询之前落一条陈旧族行。三处改动都在 `apps/tianshu-server/test/core/chat-cache-usage.spec.ts` 的「即写锚」用例内。

(1) 原文（`:214-217`）：

```ts
    // 行断言面从干净库观测（同 describe 前序用例也会触发即写落行）
    await db.prisma.llmCalibration.deleteMany();
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
```

临时改为：

```ts
    // —— 一次性探针（不进提交）：本用例自己的即写拖慢 600ms ——
    const slowPrisma = new Proxy(db.prisma, {
      get(target, prop) {
        if (prop !== 'llmCalibration') return Reflect.get(target, prop);
        return {
          upsert: (args: unknown) =>
            new Promise<unknown>((resolve, reject) => {
              setTimeout(() => {
                (
                  target.llmCalibration.upsert as (a: never) => Promise<unknown>
                )(args as never).then(resolve, reject);
              }, 600);
            }),
        };
      },
    });
    // 行断言面从干净库观测（同 describe 前序用例也会触发即写落行）
    await db.prisma.llmCalibration.deleteMany();
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner({ ...db, prisma: slowPrisma }, dirs, [
```

(2) 原文（`:228-229`）：

```ts
    await runner.run({ sessionId: session.id, content: '问一句' });
    // saveCalibrationState fire-and-forget（void 不 await）：轮询等行落库
```

临时改为：

```ts
    await runner.run({ sessionId: session.id, content: '问一句' });
    // —— 探针续：本用例的写入还在途，此刻落一条陈旧族行（samples=4）——
    await db.prisma.llmCalibration.upsert({
      where: { familyKey: FAMILY },
      update: { samples: 4, ratio: 1.5 },
      create: {
        familyKey: FAMILY,
        providerType: 'openai-compatible',
        modelName: 'test-model',
        samples: 4,
        ratio: 1.5,
      },
    });
    // saveCalibrationState fire-and-forget（void 不 await）：轮询等行落库
```

(3) 第 (1) 处的 `makeRunner({ ...db, prisma: slowPrisma }, dirs, [` 只是探针（`TestDb` 是普通对象，展开后只换 `prisma` 一项）；Step 3 会把两处探针一并删掉。

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/core/chat-cache-usage.spec.ts -t "即写锚（校准持久化批）" > /tmp/tr-parkings/p4/t2a-red.log 2>&1; echo "exit=$?"
```

Expected: `exit=1`——1 failed / 6 skipped；失败行是 `expect(row).toMatchObject({ …, samples: 3 })`，`- "samples": 3` / `+ "samples": 4`（与满负载线上的失败签名一致）。

- [ ] **Step 2（2A）: 改轮询条件，确认转绿**

原文（`apps/tianshu-server/test/core/chat-cache-usage.spec.ts:229-245`）：

```ts
    // saveCalibrationState fire-and-forget（void 不 await）：轮询等行落库
    //（llmCallEvent 同款轮询形态）
    let row: {
      familyKey: string;
      providerType: string;
      modelName: string;
      samples: number;
      ratio: number;
    } | null = null;
    for (let i = 0; i < 200 && !row; i++) {
      row = await db.prisma.llmCalibration.findFirst({
        where: { familyKey: FAMILY },
      });
      if (!row) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
```

新文：

```ts
    // saveCalibrationState fire-and-forget（void 不 await）：轮询等**本用例
    // 自己的**写入落库（llmCallEvent 同款轮询形态 + 迟到写隔离：满负载下
    // 前序用例的即写 upsert 可能晚于本用例 deleteMany 才落库，陈旧族行
    // （samples=4）会先出现——轮询收到 samples===3（本用例 2 预置 + 1 运行
    // 样本）才停，等到的必是本用例的写入；写入缺席/写错值时轮询超时，
    // expect 仍以 samples:3 判红，断言不弱化）
    let row: {
      familyKey: string;
      providerType: string;
      modelName: string;
      samples: number;
      ratio: number;
    } | null = null;
    for (let i = 0; i < 200 && (!row || row.samples !== 3); i++) {
      row = await db.prisma.llmCalibration.findFirst({
        where: { familyKey: FAMILY },
      });
      if (!row || row.samples !== 3) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
```

其后两条断言（`expect(row).toMatchObject({ …, samples: 3 })` 与 `expect(row!.ratio).toBeCloseTo(calibrationRatio(FAMILY), 10)`）逐字不动。

Run（探针仍在位）:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/core/chat-cache-usage.spec.ts -t "即写锚（校准持久化批）" > /tmp/tr-parkings/p4/t2a-green.log 2>&1; echo "exit=$?"
```

Expected: `exit=0`——1 passed / 6 skipped。

- [ ] **Step 3（2A）: 删探针，跑整个文件**

把 Step 1 的两处探针删掉，恢复成原文：`makeRunner(db, dirs, [`、去掉 `slowPrisma` 定义块与陈旧行 `upsert` 块。自查：

```bash
cd "$W/apps/tianshu-server" && /usr/bin/git -C "$W" diff --stat -- apps/tianshu-server/test/core/chat-cache-usage.spec.ts && /usr/bin/git -C "$W" diff -- apps/tianshu-server/test/core/chat-cache-usage.spec.ts | /usr/bin/grep -c -E "^[+-][^+-]"
/usr/bin/grep -c -E "slowPrisma|samples: 4|探针" apps/tianshu-server/test/core/chat-cache-usage.spec.ts
```

Expected: `diff --stat` 为 `1 file changed, 8 insertions(+), 4 deletions(-)`；差异行计数为 `12`；第二条 `grep -c` 输出 `0`。对不上 → 说明探针没删干净或误删了别的行，停下来对着 `git diff` 逐行看。

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/core/chat-cache-usage.spec.ts > /tmp/tr-parkings/p4/t2a-full.log 2>&1; echo "exit=$?"
```

Expected: `exit=0`，7 passed。

- [ ] **Step 4（2B）: 写重试助手的三条单测，确认先红**

在 `apps/tianshu-server/test/relay/relay-member.spec.ts` 文件末尾追加。原文（`:366-373`，文件最后 8 行）：

```ts
    expect(injects).toHaveLength(1);
    expect(injects[0].method).toBe('POST');
    expect(injects[0].url).toBe('/session/query');
    expect(injects[0].headers).toMatchObject({
      'x-tianshu-member': 'tsm-def456',
    });
  });
});
```

新文（其后追加一个 describe）：

```ts
    expect(injects).toHaveLength(1);
    expect(injects[0].method).toBe('POST');
    expect(injects[0].url).toBe('/session/query');
    expect(injects[0].headers).toMatchObject({
      'x-tianshu-member': 'tsm-def456',
    });
  });
});

describe('startRelayWithRetry（首连瞬态有界重试）', () => {
  it('首次失败、第二次成功 → 成功，共调用 2 次', async () => {
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error('relay 首连失败'))
        : Promise.resolve();
    };
    await startRelayWithRetry(connect, { backoffMs: 0 });
    expect(calls).toBe(2);
  });

  it('连续失败到上限 → 以最后一次的原错误抛出，恰调用 3 次', async () => {
    const failure = new Error('relay 首连失败');
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return Promise.reject(failure);
    };
    await expect(startRelayWithRetry(connect, { backoffMs: 0 })).rejects.toBe(
      failure,
    );
    expect(calls).toBe(3);
  });

  it('首次成功不重试', async () => {
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return Promise.resolve();
    };
    await startRelayWithRetry(connect, { backoffMs: 0 });
    expect(calls).toBe(1);
  });
});
```

（计数用普通闭包而不是 `jest.fn`：断言面只关心调用次数，少一层 mock API。）

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/relay-member.spec.ts > /tmp/tr-parkings/p4/t2b-s1.log 2>&1; echo "exit=$?"
```

Expected: `exit=1`——`Test suite failed to run`，`TS2304: Cannot find name 'startRelayWithRetry'`（助手尚未实现）。

- [ ] **Step 5（2B）: 实现重试助手，单测转绿**

原文（`apps/tianshu-server/test/relay/relay-member.spec.ts:169-174`）：

```ts
      return { subscribe: () => () => undefined };
    },
  };
}

describe('relay 链路成员身份（req 帧 memberAk → inject x-tianshu-member）', () => {
```

新文：

```ts
      return { subscribe: () => () => undefined };
    },
  };
}

interface RelayRetryOptions {
  /** 最多尝试次数（含首次） */
  attempts?: number;
  /** 两次尝试之间的退避 */
  backoffMs?: number;
}

/** 首连瞬态有界重试（probe-e1 定因）：满负载下本机 loopback 首连的
 * TCP/HTTP 升级偶发传输层瞬断（探针实证 ECONNRESET 即致「relay 首连
 * 失败」），生产语义是「重连自愈 + main.ts catch 记日志」，测试侧把
 * setup 前置对齐为有界重试。退避须 < 重连基数 1000ms：失败那次排下的
 * 重连定时器总被下一次 start 内的 stopHeadlessRelay 清掉，不会先触发
 * 产生僵尸连接；未完成升级的失败尝试不进 connections（桩的 connection
 * 事件只在升级完成后发），relay.connections[0] 仍是成功那次连接。
 * 任何启动失败都重试——static token 模式下 startHeadlessRelay 的
 * reject 只有首连失败一种来源；确定性错误到上限仍以原错误抛出，不掩盖 */
async function startRelayWithRetry(
  connect: () => Promise<void>,
  { attempts = 3, backoffMs = 200 }: RelayRetryOptions = {},
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await connect();
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
}

describe('relay 链路成员身份（req 帧 memberAk → inject x-tianshu-member）', () => {
```

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/relay-member.spec.ts > /tmp/tr-parkings/p4/t2b-s2.log 2>&1; echo "exit=$?"
/usr/bin/grep -a -E "^Tests:" /tmp/tr-parkings/p4/t2b-s2.log
```

Expected: `exit=0`，10 passed（原 7 + 新 3）。

- [ ] **Step 6（2B）: 端到端红绿对照（一次性探针，不进提交）**

把 `beforeEach` 里的首连临时指向必然拒连的端口（`127.0.0.1:1`，走真实的「close 先于 open → `relay 首连失败`」路径），先不带重试、再带重试各跑一次。

(1) 原文（`apps/tianshu-server/test/relay/relay-member.spec.ts` 的 `beforeEach` 内，加了助手后行号下移约 33 行；用内容定位）：

```ts
    await startHeadlessRelay({
      app: fakeAppRecordingInject(injects),
      relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
      relayToken: RELAY_TOKEN,
      bearerToken: GUARD_TOKEN,
      pingIntervalMs: 60_000,
      deadAfterMs: 60_000,
    });
    await relay.connections[0].waitForFrame((f) => f.kind === 'register');
```

临时改为（不带重试）：

```ts
    let probeAttempt = 0;
    await startHeadlessRelay(
      probeAttempt++ === 0
        ? {
            app: fakeAppRecordingInject(injects),
            relayUrl: 'ws://127.0.0.1:1/ws',
            relayToken: RELAY_TOKEN,
            bearerToken: GUARD_TOKEN,
            pingIntervalMs: 60_000,
            deadAfterMs: 60_000,
          }
        : {
            app: fakeAppRecordingInject(injects),
            relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
            relayToken: RELAY_TOKEN,
            bearerToken: GUARD_TOKEN,
            pingIntervalMs: 60_000,
            deadAfterMs: 60_000,
          },
    );
    await relay.connections[0].waitForFrame((f) => f.kind === 'register');
```

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/relay-member.spec.ts > /tmp/tr-parkings/p4/t2b-probe-red.log 2>&1; echo "exit=$?"
/usr/bin/grep -a -c "relay 首连失败" /tmp/tr-parkings/p4/t2b-probe-red.log
```

Expected: `exit=1`——7 failed / 3 passed，失败的全是 `beforeEach` 抛的 `relay 首连失败`（栈顶 `src/relay/relay-client.ts:578`，与满负载线上的失败签名一致）。

(2) 同一处临时改为（带重试）：

```ts
    let probeAttempt = 0;
    await startRelayWithRetry(() =>
      startHeadlessRelay(
        probeAttempt++ === 0
          ? {
              app: fakeAppRecordingInject(injects),
              relayUrl: 'ws://127.0.0.1:1/ws',
              relayToken: RELAY_TOKEN,
              bearerToken: GUARD_TOKEN,
              pingIntervalMs: 60_000,
              deadAfterMs: 60_000,
            }
          : {
              app: fakeAppRecordingInject(injects),
              relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
              relayToken: RELAY_TOKEN,
              bearerToken: GUARD_TOKEN,
              pingIntervalMs: 60_000,
              deadAfterMs: 60_000,
            },
      ),
    );
    await relay.connections[0].waitForFrame((f) => f.kind === 'register');
```

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/relay-member.spec.ts > /tmp/tr-parkings/p4/t2b-probe-green.log 2>&1; echo "exit=$?"
/usr/bin/grep -a -c "将在 1000ms 后重连" /tmp/tr-parkings/p4/t2b-probe-green.log
/usr/bin/grep -a -c "已连接并注册" /tmp/tr-parkings/p4/t2b-probe-green.log
```

Expected: `exit=0`，10 passed；`将在 1000ms 后重连` 7 行（每个用例的首次失败各一行）；`已连接并注册` 8 行（7 次重试成功 + e2e 用例体内重启 1 次）——证明真实首连失败后重试能恢复、`relay.connections[0]` 仍指向成功那次连接。

- [ ] **Step 7（2B）: 去探针，两处调用点换用重试助手**

(1) `beforeEach` 的首连。原文：

```ts
    await startHeadlessRelay({
      app: fakeAppRecordingInject(injects),
      relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
      relayToken: RELAY_TOKEN,
      bearerToken: GUARD_TOKEN,
      pingIntervalMs: 60_000,
      deadAfterMs: 60_000,
    });
    await relay.connections[0].waitForFrame((f) => f.kind === 'register');
```

新文：

```ts
    const relayOptions = {
      app: fakeAppRecordingInject(injects),
      relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
      relayToken: RELAY_TOKEN,
      bearerToken: GUARD_TOKEN,
      pingIntervalMs: 60_000,
      deadAfterMs: 60_000,
    };
    await startRelayWithRetry(() => startHeadlessRelay(relayOptions));
    await relay.connections[0].waitForFrame((f) => f.kind === 'register');
```

(2) e2e 用例体内的重启（注释「独立装配（新连接新协商）……」之后）。原文：

```ts
    await startHeadlessRelay({
      app: fakeAppRecordingInject(injects),
      relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
      relayToken: RELAY_TOKEN,
      bearerToken: GUARD_TOKEN,
      pingIntervalMs: 60_000,
      deadAfterMs: 60_000,
    });
```

新文：

```ts
    await startRelayWithRetry(() =>
      startHeadlessRelay({
        app: fakeAppRecordingInject(injects),
        relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
        relayToken: RELAY_TOKEN,
        bearerToken: GUARD_TOKEN,
        pingIntervalMs: 60_000,
        deadAfterMs: 60_000,
      }),
    );
```

自查（三条命令的输出依次为 `0`、`6`、`0`）：`/usr/bin/grep -c "probeAttempt" apps/tianshu-server/test/relay/relay-member.spec.ts` 为 0（探针已清）；`/usr/bin/grep -c "startRelayWithRetry(" apps/tianshu-server/test/relay/relay-member.spec.ts` 为 6（定义 1 + 两处调用 2 + 单测里 3）；`/usr/bin/git -C "$W" diff -- apps/tianshu-server/test/relay/relay-member.spec.ts | /usr/bin/grep -c -E "^-\s+expect\("` 为 0（`it` 体内没有删掉任何断言）。

Run:

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/relay-member.spec.ts test/core/chat-cache-usage.spec.ts > /tmp/tr-parkings/p4/t2-ab.log 2>&1; echo "exit=$?"
/usr/bin/grep -a -E "^Tests:|^Test Suites:" /tmp/tr-parkings/p4/t2-ab.log
```

Expected: `exit=0`，2 套件 17 passed（`relay-member` 10 + `chat-cache-usage` 7）。

- [ ] **Step 8（2A + 2B）: 服务端 lint**

```bash
cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-parkings/p4/t2-server-lint.log 2>&1; echo "lint exit=$?"
/usr/bin/git -C "$W" status --porcelain
```

Expected: `lint exit=0`；`status` 恰为 `M apps/tianshu-server/test/core/chat-cache-usage.spec.ts` 与 `M apps/tianshu-server/test/relay/relay-member.spec.ts` 两个文件（lint 带 `--fix`，若改写了别的文件或这两个文件之外的内容，停手上报）。

- [ ] **Step 9（2A + 2B）: 分两次提交**

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-server/test/core/chat-cache-usage.spec.ts && /usr/bin/git -C "$W" commit -m "test(server): 即写锚轮询等到本用例自己的写入才停——隔离前序用例迟到落库的陈旧族行（挂账清偿批 4）"
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-server/test/relay/relay-member.spec.ts && /usr/bin/git -C "$W" commit -m "test(server): relay-member 首连瞬态有界重试——对齐生产的重连自愈语义（挂账清偿批 4）"
```

- [ ] **Step 10（2C）: 桌面 `relay-transport.test.ts` 启动闸与用例预算同抬**

(1) 启动闸。原文（`apps/tianshu-desktop/tests/ai/console/relay-transport.test.ts:56-60`）：

```ts
    const timer = setTimeout(() => {
      cleanup();
      void killRelay(child);
      reject(new Error(`relay 启动超时，输出: ${output}`));
    }, 8000);
```

新文：

```ts
    // 启动闸 20s：实测 spawn→启动行在安静 / CPU 饱和下都只有 36–67ms，
    // 超时只来自宿主机级罕见停顿尾巴（内存高压 + 存储扫描突发）——闸门
    // 吸收尾巴，真起不来仍在用例预算内以「启动超时」判红
    const timer = setTimeout(() => {
      cleanup();
      void killRelay(child);
      reject(new Error(`relay 启动超时，输出: ${output}`));
    }, 20_000);
```

(2) 五条用例预算（行尾的超时实参）。逐一改：

| 用例 | 原文行 | 新文行 |
|---|---|---|
| open 配对 + req/res 按 id 配对 | `  }, 20000);`（`:266`） | `  }, 30000);` |
| relay 断线重连（含两次 startRelay） | `  }, 25000);`（`:296`） | `  }, 45000);` |
| request 超时拒绝 | `  }, 15000);`（`:321`） | `  }, 30000);` |
| close 拒绝在途请求 | `  }, 15000);`（`:343`） | `  }, 30000);` |
| 活性判死 | `  }, 20000);`（`:370`） | `  }, 30000);` |

（`:266` 与 `:370` 的原文相同、`:321` 与 `:343` 的原文相同——按行号或用例标题定位，四处都要改。）改后自查：

```bash
cd "$W/apps/tianshu-desktop" && /usr/bin/grep -n -E "^\s*\}, [0-9_]+\);" tests/ai/console/relay-transport.test.ts
```

Expected: 恰 6 行，依次为 `63:    }, 20_000);`、`269:  }, 30000);`、`299:  }, 45000);`、`324:  }, 30000);`、`346:  }, 30000);`、`373:  }, 30000);`（行号因 (1) 加了 3 行注释整体下移 3，以数值为准）。

Run:

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/console/relay-transport.test.ts > /tmp/tr-parkings/p4/t2c-vitest.log 2>&1; echo "exit=$?"
/usr/bin/grep -a -E "Test Files|Tests |skipped" /tmp/tr-parkings/p4/t2c-vitest.log
```

Expected: `exit=0`，`Test Files 1 passed`、`Tests 5 passed`、没有 `skipped`。若显示 5 条 skipped：说明 `apps/tianshu-server/dist/src/relay/relay-main.js` 缺失（整组 `describe.skipIf`），停手上报，不要自行构建。

- [ ] **Step 11（2C）: 桌面 lint + 提交**

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/eslint tests/ai/console/relay-transport.test.ts > /tmp/tr-parkings/p4/t2c-lint.log 2>&1; echo "lint exit=$?"
/usr/bin/git -C "$W" status --porcelain
```

Expected: `lint exit=0`、日志为空；`status` 恰为 `M apps/tianshu-desktop/tests/ai/console/relay-transport.test.ts`。

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-desktop/tests/ai/console/relay-transport.test.ts && /usr/bin/git -C "$W" commit -m "test(desktop): relay-transport 启动闸与用例预算同抬——吸收宿主机级停顿尾巴（挂账清偿批 4）"
```

---

## Task 3: uitest E2E 守卫补四条断言（相对导入落空即红、`.js` 后缀候选、遍历哨兵自检、拷贝件表反查）

**背景**：`tests/ai/uitest/e2e-uitest-graph.test.ts` 是 `npm run test:e2e:uitest` 的运行时模块图守卫，用正则抽导入说明符、沿相对导入做广度优先遍历。遍历里有三处盲区：相对导入解析落空时静默 `continue`（路径拼错后守卫跟着静默断链——今天闭包里恰有 1 条落空，是 prisma 生成物 JSDoc 示例文本的假命中）；说明符写 TS 风格 `.js` 后缀（NodeNext 写法 `./x.js` 实指 `x.ts`）时四候选全部落空（今天闭包里没有这种写法，`electron/main.ts` 的 10 条不在闭包内）；拷贝件表 `COPIED_DESKTOP` 只查「redirects 指向的 `.ts` 在已知范围内」，不反查表里的键是否还被冒烟脚本引用（表过期不会红）。本任务把这三处补上：前两条用临时目录做的单元用例走 TDD（先红后绿），落空哨兵另有一条跑真实闭包的集成用例（prisma 生成物豁免），拷贝件反查今天即绿、用临时假键验可红性。

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts`

**Interfaces:**
- Consumes: 既有模块内 `resolveRelative(fromFile: string, spec: string): string | null`、`walk(entry: string, isBlocked: (file: string) => boolean): WalkResult`、`repoRel(file: string): string`、常量 `DESKTOP_ROOT` / `COPIED_DESKTOP` / `ENTRY`（均本文件内定义）。
- Produces: `WalkResult` 新增字段 `misses: UnresolvedImport[]`（`UnresolvedImport = { file: string; spec: string }`）；`resolveRelative` 对 `*.js` 说明符多试一个同名 `.ts` 候选。只在守卫文件内部使用。

改前基线：该文件 6 条用例全绿。

- [ ] **Step 1: `resolveRelative` 的 `.js` 后缀用例，确认先红**

(1) 加 `node:os` 导入。原文（`apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts:17-18`）：

```ts
import fs from "node:fs";
import path from "node:path";
```

新文：

```ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
```

(2) 在最后一条用例（「运行时加载的源码零不可擦除语法……」，`}, 60_000);`）之前插入新用例。原文（`:268-272`）：

```ts
  it("运行时加载的源码零不可擦除语法（参数属性 / enum——node strip-types 遇之即拒载）", () => {
    const offenders = nonErasable([...desktop.files, ...coreFiles]);
    expect(offenders).toEqual([]);
  }, 60_000);
});
```

新文：

```ts
  /** 临时目录造文件的最小夹具：目录路径交给回调，用完必删 */
  function withScratchDir(run: (dir: string) => void): void {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uitest-guard-"));
    try {
      run(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("resolveRelative 认 TS 风格 .js 后缀（NodeNext 写法 ./x.js 实指同名 x.ts）", () => {
    withScratchDir((dir) => {
      fs.writeFileSync(path.join(dir, "x.ts"), "export {};\n");
      const from = path.join(dir, "a.ts");
      expect(resolveRelative(from, "./x.js")).toBe(path.join(dir, "x.ts"));
      expect(resolveRelative(from, "./x")).toBe(path.join(dir, "x.ts"));
    });
  });

  it("运行时加载的源码零不可擦除语法（参数属性 / enum——node strip-types 遇之即拒载）", () => {
    const offenders = nonErasable([...desktop.files, ...coreFiles]);
    expect(offenders).toEqual([]);
  }, 60_000);
});
```

Run:

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-s1.log 2>&1; echo "exit=$?"
```

Expected: `exit=1`——1 failed / 6 passed；失败的是新用例，`expected null to be '…/x.ts'`（四候选都不匹配 `x.js`）。

- [ ] **Step 2: `resolveRelative` 加 `.js` → `.ts` 候选，确认转绿**

原文（`apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts:111-123`）：

```ts
/** 相对说明符 → 文件（无扩展名 / .ts / .tsx / 目录 index 四候选） */
function resolveRelative(fromFile: string, spec: string): string | null {
  const base = path.resolve(path.dirname(fromFile), spec);
  const hit = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
  ].find(
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
  );
  return hit ?? null;
}
```

新文：

```ts
/** 相对说明符 → 文件（无扩展名 / .ts / .tsx / 目录 index / TS 风格
 *  `.js` 后缀五候选）。`.js` 候选排在无扩展名之后：说明符写 `./x.js`
 *  时先认真的 `x.js` 文件，没有才试 NodeNext 语义下的同名 `x.ts` */
function resolveRelative(fromFile: string, spec: string): string | null {
  const base = path.resolve(path.dirname(fromFile), spec);
  const hit = [
    base,
    ...(spec.endsWith(".js") ? [`${base.slice(0, -3)}.ts`] : []),
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
  ].find(
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
  );
  return hit ?? null;
}
```

Run:

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-s2.log 2>&1; echo "exit=$?"
```

Expected: `exit=0`，7 passed。

- [ ] **Step 3: `walk` 的落空记录用例，确认先红**

在 Step 1 新增的 `.js` 用例之后插入。原文（Step 1 新文里的那段）：

```ts
      expect(resolveRelative(from, "./x")).toBe(path.join(dir, "x.ts"));
    });
  });

  it("运行时加载的源码零不可擦除语法（参数属性 / enum——node strip-types 遇之即拒载）", () => {
```

新文：

```ts
      expect(resolveRelative(from, "./x")).toBe(path.join(dir, "x.ts"));
    });
  });

  it("walk 把解析落空的相对导入记进 misses（哨兵自检——遍历不空转）", () => {
    withScratchDir((dir) => {
      const entry = path.join(dir, "a.ts");
      fs.writeFileSync(entry, 'import "./gone";\nexport {};\n');
      const result = walk(entry, () => false);
      expect(result.files).toEqual([entry]);
      expect(result.misses).toEqual([{ file: entry, spec: "./gone" }]);
    });
  });

  it("运行时加载的源码零不可擦除语法（参数属性 / enum——node strip-types 遇之即拒载）", () => {
```

Run:

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-s3.log 2>&1; echo "exit=$?"
```

Expected: `exit=1`——1 failed / 7 passed；失败的是新用例，`result.misses` 是 `undefined`。

- [ ] **Step 4: `WalkResult` 加 `misses`、`walk` 记录落空，确认转绿**

(1) 原文（`:84-89`）：

```ts
interface WalkResult {
  /** 闭包内文件的绝对路径（入口在内） */
  files: string[];
  /** 闭包里出现的 `@tianshu/core/<子路径>` 运行时导入 → 导入方（相对仓根） */
  subpaths: Map<string, string[]>;
}
```

新文：

```ts
interface UnresolvedImport {
  /** 导入方文件的绝对路径 */
  file: string;
  /** 解析落空的相对说明符 */
  spec: string;
}

interface WalkResult {
  /** 闭包内文件的绝对路径（入口在内） */
  files: string[];
  /** 闭包里出现的 `@tianshu/core/<子路径>` 运行时导入 → 导入方（相对仓根） */
  subpaths: Map<string, string[]>;
  /** 相对导入解析落空的（导入方 + 说明符）——落空不再静默跳过，交给用例判红 */
  misses: UnresolvedImport[];
}
```

(2) 原文（`:127-155`）：

```ts
function walk(entry: string, isBlocked: (file: string) => boolean): WalkResult {
  const seen = new Set<string>();
  const queue: string[] = [entry];
  const subpaths = new Map<string, string[]>();
  while (queue.length > 0) {
    const file = queue.shift();
    if (file === undefined || seen.has(file)) {
      continue;
    }
    seen.add(file);
    for (const { typeOnly, spec } of specsOf(fs.readFileSync(file, "utf8"))) {
      if (typeOnly) {
        continue;
      }
      if (!spec.startsWith(".")) {
        if (spec.startsWith("@tianshu/core/")) {
          subpaths.set(spec, [...(subpaths.get(spec) ?? []), repoRel(file)]);
        }
        continue;
      }
      const hit = resolveRelative(file, spec);
      if (!hit || seen.has(hit) || isBlocked(hit)) {
        continue;
      }
      queue.push(hit);
    }
  }
  return { files: [...seen], subpaths };
}
```

新文：

```ts
function walk(entry: string, isBlocked: (file: string) => boolean): WalkResult {
  const seen = new Set<string>();
  const queue: string[] = [entry];
  const subpaths = new Map<string, string[]>();
  const misses: UnresolvedImport[] = [];
  while (queue.length > 0) {
    const file = queue.shift();
    if (file === undefined || seen.has(file)) {
      continue;
    }
    seen.add(file);
    for (const { typeOnly, spec } of specsOf(fs.readFileSync(file, "utf8"))) {
      if (typeOnly) {
        continue;
      }
      if (!spec.startsWith(".")) {
        if (spec.startsWith("@tianshu/core/")) {
          subpaths.set(spec, [...(subpaths.get(spec) ?? []), repoRel(file)]);
        }
        continue;
      }
      const hit = resolveRelative(file, spec);
      if (!hit) {
        misses.push({ file, spec });
        continue;
      }
      if (!seen.has(hit) && !isBlocked(hit)) {
        queue.push(hit);
      }
    }
  }
  return { files: [...seen], subpaths, misses };
}
```

Run:

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-s4.log 2>&1; echo "exit=$?"
```

Expected: `exit=0`，8 passed（落空只是被记录，原有六条断言面不受影响）。

- [ ] **Step 5: 跑真实闭包的落空哨兵用例（先不带豁免），确认先红并看清落空的都是谁**

(1) core 侧遍历的结果接住 `misses`。原文（`:217-222`）：

```ts
  const coreFiles = new Set<string>();
  for (const root of coreRoots) {
    for (const file of walk(root, () => false).files) {
      coreFiles.add(file);
    }
  }
```

新文：

```ts
  const coreFiles = new Set<string>();
  const coreMisses: UnresolvedImport[] = [];
  for (const root of coreRoots) {
    const coreWalk = walk(root, () => false);
    coreMisses.push(...coreWalk.misses);
    for (const file of coreWalk.files) {
      coreFiles.add(file);
    }
  }
```

(2) 在 Step 3 新增的 `walk` 用例之后插入集成用例（先不带豁免）。原文：

```ts
      expect(result.misses).toEqual([{ file: entry, spec: "./gone" }]);
    });
  });

  it("运行时加载的源码零不可擦除语法（参数属性 / enum——node strip-types 遇之即拒载）", () => {
```

新文：

```ts
      expect(result.misses).toEqual([{ file: entry, spec: "./gone" }]);
    });
  });

  it("闭包里的相对导入都能解析到文件（落空即红——防路径拼错后守卫静默断链）", () => {
    const unresolved = [...desktop.misses, ...coreMisses].map(
      (miss) => `${repoRel(miss.file)}:${miss.spec}`,
    );
    expect(unresolved).toEqual([]);
  });

  it("运行时加载的源码零不可擦除语法（参数属性 / enum——node strip-types 遇之即拒载）", () => {
```

Run:

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-s5.log 2>&1; echo "exit=$?"
```

Expected: `exit=1`——1 failed / 8 passed；失败的是新用例，`Received` 恰一条：`apps/tianshu-desktop/electron/generated/prisma/internal/prismaNamespace.ts:./generated/prisma/client`（prisma 生成物 JSDoc 示例文本被正则假命中）。**若落空的条目不止这一条、或落在 `electron/generated/` 之外 → 停手上报**（那是真的断链或新的假命中形态，不要自行扩豁免）。

- [ ] **Step 6: 加生成物豁免，确认转绿**

原文（Step 5 新文里的用例体）：

```ts
  it("闭包里的相对导入都能解析到文件（落空即红——防路径拼错后守卫静默断链）", () => {
    const unresolved = [...desktop.misses, ...coreMisses].map(
      (miss) => `${repoRel(miss.file)}:${miss.spec}`,
    );
    expect(unresolved).toEqual([]);
  });
```

新文：

```ts
  it("闭包里的相对导入都能解析到文件（落空即红——防路径拼错后守卫静默断链）", () => {
    // prisma 生成物豁免：其 JSDoc 示例文本里的 import 会被正则假命中
    //（宁严勿漏的代价），且生成物非人力所控
    const generated =
      path.join(DESKTOP_ROOT, "electron", "generated") + path.sep;
    const unresolved = [...desktop.misses, ...coreMisses]
      .filter((miss) => !miss.file.startsWith(generated))
      .map((miss) => `${repoRel(miss.file)}:${miss.spec}`);
    expect(unresolved).toEqual([]);
  });
```

Run:

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-s6.log 2>&1; echo "exit=$?"
```

Expected: `exit=0`，9 passed。

- [ ] **Step 7: 拷贝件表反查用例（今天即绿），再用临时假键验可红性**

在 Step 5 的既有用例「redirects 指向的 .ts 拷贝件都在已知范围（core 拷贝件 ∪ COPIED_DESKTOP）」之后插入。原文（`:257-266`）：

```ts
  it("redirects 指向的 .ts 拷贝件都在已知范围（core 拷贝件 ∪ COPIED_DESKTOP）", () => {
    const coreNames = new Set(coreRoots.map((root) => path.basename(root)));
    const hookTsNames = [
      ...script.matchAll(/hookFileUrl\(\s*"([^"]+\.ts)"\s*\)/g),
    ].map((m) => m[1]);
    const unknown = hookTsNames.filter(
      (name) => !coreNames.has(name) && !(name in COPIED_DESKTOP),
    );
    expect(unknown).toEqual([]);
  });
```

新文：

```ts
  it("redirects 指向的 .ts 拷贝件都在已知范围（core 拷贝件 ∪ COPIED_DESKTOP）", () => {
    const coreNames = new Set(coreRoots.map((root) => path.basename(root)));
    const hookTsNames = [
      ...script.matchAll(/hookFileUrl\(\s*"([^"]+\.ts)"\s*\)/g),
    ].map((m) => m[1]);
    const unknown = hookTsNames.filter(
      (name) => !coreNames.has(name) && !(name in COPIED_DESKTOP),
    );
    expect(unknown).toEqual([]);
  });

  it("COPIED_DESKTOP 的每个键仍被冒烟脚本引用（防拷贝件表悄悄过期）", () => {
    const referenced = new Set(
      [...script.matchAll(/hookFileUrl\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]),
    );
    const stale = Object.keys(COPIED_DESKTOP).filter(
      (name) => !referenced.has(name),
    );
    expect(stale).toEqual([]);
  });
```

（`hookFileUrl(` 与实参之间可能换行——`\s*` 覆盖；`registry-copy.ts` 今天在 `tests/ai/uitest/e2e-uitest-smoke.ts` 的 redirects 表里被引用，所以今天即绿。）

Run:

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-s7.log 2>&1; echo "exit=$?"
```

Expected: `exit=0`，10 passed。

可红性（一次性，不进提交）：在 `COPIED_DESKTOP` 里临时加一行 `"ghost-copy.ts": "electron/x.ts",`，再跑同一条命令 → `exit=1`，新用例 `Received: ["ghost-copy.ts"]`；删掉这一行，再跑 → `exit=0`、10 passed。自查 `/usr/bin/grep -c "ghost-copy" apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts` 为 0。

- [ ] **Step 8: 同步头注释**

原文（`apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts:10-15`）：

```ts
 * 3. 运行时加载的源码零不可擦除语法（参数属性 / enum 等，TS1294）——
 *    strip-types 遇之即拒载；`--experimental-transform-types` 在 Node 26
 *    已移除，没有第二条路。范围 = 桌面闭包（stub 掉的不展开、被改写拷贝
 *    的源文件照常展开）∪ `copyCoreFile` 拷贝的 core 源文件及其相对导入闭包。
 * 导入说明符用正则抽取：`import { type X }` 这类全类型具名导入按运行时
 * 导入多算——守卫宁严勿漏。
```

新文：

```ts
 * 3. 运行时加载的源码零不可擦除语法（参数属性 / enum 等，TS1294）——
 *    strip-types 遇之即拒载；`--experimental-transform-types` 在 Node 26
 *    已移除，没有第二条路。范围 = 桌面闭包（stub 掉的不展开、被改写拷贝
 *    的源文件照常展开）∪ `copyCoreFile` 拷贝的 core 源文件及其相对导入闭包；
 * 4. （挂账清偿批 4）相对导入必须解析得到文件——落空即红，防路径拼错后
 *    守卫静默断链（prisma 生成物豁免）；说明符认 TS 风格 `.js` 后缀
 *    （NodeNext 写法 `./x.js` 实指同名 `x.ts`）；拷贝件表 COPIED_DESKTOP
 *    的键须仍被冒烟脚本引用。
 * 导入说明符用正则抽取：`import { type X }` 这类全类型具名导入按运行时
 * 导入多算——守卫宁严勿漏。
```

- [ ] **Step 9: 全文件跑 + 桌面 lint + 提交**

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-final.log 2>&1; echo "vitest exit=$?"
/usr/bin/grep -a -E "Test Files|Tests " /tmp/tr-parkings/p4/t3-final.log
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/eslint tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p4/t3-lint.log 2>&1; echo "lint exit=$?"
/usr/bin/git -C "$W" status --porcelain
```

Expected: `vitest exit=0`、`Tests 10 passed`；`lint exit=0`、日志为空；`status` 恰为 `M apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts`。

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts && /usr/bin/git -C "$W" commit -m "test(desktop): uitest E2E 守卫补四条断言——相对导入落空即红、.js 后缀候选、遍历哨兵自检、拷贝件表反查（挂账清偿批 4）"
```

---

## 不在本批（裁定，记入台账）

- **守卫 WATCH 黑名单 → 白名单化不做**：「内建 ∪ 钩子 stub」并不完备——闭包里的裸说明符另有 11 个例外，要分三桶名单并豁免 generated，维护摩擦大于收益；本批以「落空即红 + `.js` 候选 + 拷贝件反查」补可确定的三处盲区。
- **CI 接入 `test:e2e:uitest` 不做**：CI 改动不在本批授权范围内，仍归人。
- **`src/relay/relay-client.ts:581-583` 空 error handler 吞传输层 errno**：可观测性缺口（补一行 `console.warn` 即可让满负载日志直接定因），属生产侧可选改进，本批零生产代码改动——记台账。
- **`relay-client.spec.ts` / `relay-client-renew.spec.ts` 的 start 点**：同源暴露于首连瞬断（每文件 1 次连接，未观察到红）；再抖动可套用同款有界重试——记台账。
  - **订正（执行期，R195）**：这条的事实有误——`relay-client-renew.spec.ts` 有 7 处、`relay-client.spec.ts` 有 3 处 `startHeadlessRelay(` 调用；且 renew 的「static token 与 AK 双存在 → static 优先零漂移」用例**红过**（批 3 全量日志 `/tmp/tr-batch3/logs/t6-full-suite.log:3926、4123-4137`，`relay 首连失败`，栈顶 `relay-client.ts:578`）。修复轮 1（`af208059`）起 renew 的 static token 用例那一处已套上有界重试；其余 6 处（AK 模式 / 被测 reject）与 `relay-client.spec.ts` 的 3 处仍暴露——重试会重跑 `ensureAccess()`、打破 fetch 调用计数断言，测试侧没有不改断言的修法——记台账 P3-172 (16) h)。
  - **再订正（执行期，R210）**：「首连瞬断」这个定性本身就是错的——根因是桩的通配监听在 macOS 上与别处 `127.0.0.1` 监听撞端口号被接管（桩端口整个用例不变，所以重试无效：修复前树满负载 24 轮的第 24 轮在重试在场时命中）。修复轮 3（`3719a18a` / `f68841fe`）把两处桩改绑 `127.0.0.1` 并撤销有界重试；上一条说的「仍暴露」不再成立——占位复现下 renew 修前 9 条红 6 条（含 AK 模式用例）、修后全绿，`relay-client.spec.ts` 走 ws mock、本就不暴露。桌面 `tests/ai` 的 7 处同形桩随批内追加的 Task 4 一并修（R213）。
- **即写锚的源头排水**（给四个生产者用例各加「轮询至行 samples 达终值再收尾」）：编辑面更大，且 ⑥b 用例（upsert 被拒）会让排水白等；受害者单点修法已关闭已观察到的窗口。
  - **订正（执行期，R196 / R205）**：不做排水的理由混淆了 describe 级 afterEach 方案与逐用例排水，残余窗口的披露口径也不准；整分支审阅后改为做——四个写样本用例开场清族行、收尾 `awaitCalibrationRow(4)` 成对使用（修复轮 1 `a0c82782` + 修复轮 2 `f10129ac`），即写锚的轮询条件保留为第二道防线。详见文末执行记录。
- **其余 9 个 spec 的 40 处同步 `waitFor` 调用**：全同步形态，Task 1 的运行时守卫已覆盖「哪天被改成异步」的风险，不做批量改名。
- 既有挂账不动：零 hook 配置每回合开销、`host.ts` / `session-transcript.ts` 拆分、`chat-runner.service.ts` 外迁、`tool-gate.ts` 硬线去重、twin 收编、回填 UX 边角、多实例回收口径。

## 收尾验证（三个任务都提交后，由控制器执行——不在任何任务的提交内）

- 终态树完整矩阵：packages / 桌面 / 服务端全量单测、`test:e2e:server`、`test:e2e:uitest`、drift、服务端 type-aware lint；逐行读全部 `exit=`。
- 服务端满负载复跑若干轮（整套 jest 并行），三条偶发失败不再出现。
- 文档回写：复杂度台账（P3-172 (16) d) e) f) g)、P3-170 (12)）、spec §5.13 裁定表（R179 起）、本计划执行记录。

## 执行记录（2026-12-21）

分支 `chore/session-hooks-parkings-4`（worktree `.claude/worktrees/session-jsonl-hooks`），基线 main `27196272`（开工前先补记了批 3 收官文档的台账缺口，即该提交）。执行顺序：四路只读探查（E1 `relay-member` 首连 / E2 即写锚 / E3 桌面 `relay-transport` 启动窗 / E4 守卫盲区与等待助手收敛面）→ 计划处方由控制器机械预演 → 三个任务各派一名全新实现者（sonnet，串行），每个任务后做任务审阅（sonnet）→ 整分支审阅（opus，With fixes）→ 修复轮 1 → 范围化复审判「即写锚残余窗口未关闭」→ 修复轮 2（同一实现者）→ 范围化复审全部已处理 → 终态树验证矩阵 → 服务端满负载复跑命中一条 → 根因订正 → 修复轮 3（同一实现者）→ 普查出桌面侧 7 处同形桩 → Task 4（新实现者）→ 复活 relay 抓帧 E2E 的 Task 5（新实现者）→ 三段合起来做一次范围化复审（opus）→ 复审 3 的修复轮（改名漏改清账，Task 5 的同一实现者）→ 小范围复审 → 最终树重跑验证矩阵与满负载。全程零生产代码改动（相对基线 24 个文件：18 个在 `test/**` / `tests/**`，其余是两个 vitest 配置、一个 tsconfig、两份设计文档的路径与文案订正和本计划）。上文各任务里的逐字代码是「处方」，凡与本节冲突以本节与 spec §5.13 为准；裁定的权威副本在 spec §5.13「执行期裁定」表（R179–R215）。

### 提交

| 环节 | 提交 |
|---|---|
| 本计划 | `b2e15ac9` |
| Task 1（`waitFor` 运行时守卫 + 四处轮询助手收敛） | `af42a795` |
| Task 2（2A 即写锚 / 2B relay-member 有界重试 / 2C 桌面 relay-transport 预算） | `1a4e06fd` / `f68bfee1` / `20ac8cfe` |
| Task 3（守卫补四条断言） | `9f77fc98` |
| 修复轮 1（A 重试助手挪 support / C `waitFor` 加固与即写锚源头排水 / B 守卫正则与覆盖） | `af208059` / `a0c82782` / `984bb922` |
| 修复轮 2（源头排水补开场清族行 / `hookFileNames` 先展开再 map） | `f10129ac` / `399df8ea` |
| 修复轮 3（relay 桩绑拨号地址 / 撤销首连有界重试助手） | `3719a18a` / `f68841fe` |
| Task 4（批内追加：桌面 7 处同形 relay 桩绑拨号地址） | `14f53946` |
| Task 5（批内追加：复活 relay 四链路抓帧 E2E） | `cbc79f3d` |
| 复审 3 修复轮（改名漏改清账：复活 `test:e2e:ui` 与 witness 类型门；桩注释与设计文档订正） | `d0996432` |
| 收官文档 | 本提交 |

### 各项落点

| 项 | 落点 | 证据 |
|---|---|---|
| `waitFor` 运行时守卫 | `apps/tianshu-server/test/support/wait-for.ts`：`isThenable` 在文件头；断言返回 thenable 即抛 `TypeError` 快失败，抛前接住该 thenable 的后续拒绝 | `wait-for.spec.ts` 5 条；共享同步 `waitFor` 的既有 9 个 spec 40 处调用全为同步形态，零误伤 |
| 四处本地异步轮询助手收敛 | `automation-save-enabled` / `graph-api` / `webhook` 三个 spec 删本地助手、调用点直接用 `waitForAsync`；`automation-scheduler` 只留三行薄封装 `waitForDb`（12 秒缺省） | 5 套件 60 条，与基线同数 |
| relay 桩「首连失败」（服务端 2 处 + 桌面 7 处） | 服务端 `test/relay/relay-member.spec.ts`、`relay-client-renew.spec.ts` 与桌面 `tests/ai/face/{relay-ak,server-face,relay-e2e}.test.ts`、`tests/ai/console/{relay-ak,relay-member,relay-e2e-transport}.test.ts`、`e2e-relay-e2e.ts` 的桩 `new WebSocketServer({ port: 0 })` 改为显式绑 `host: '127.0.0.1'`（= 客户端拨号的地址） | 受控复现（占位进程把 ephemeral 范围 15/16 的端口绑成 `127.0.0.1` 监听）：服务端 `relay-member` 修前 7 条全红（有界重试在场）→ 只改绑地址后两文件 16 条全绿；桌面 6 个文件修前 81 条里 42 条红 → 修后 81 条全绿；满负载数据见下 |
| 即写锚 | `test/core/chat-cache-usage.spec.ts`：轮询条件改「行不存在或值未到」；四个写样本用例开场清族行、收尾 `awaitCalibrationRow(4)` 成对使用 | 探针（拖慢本用例即写 + 落陈旧族行）：原轮询红（期望 3 得 4）→ 修复绿；修复轮 2 的三对红绿（「旧形状 usage」「首步配对锚」「单轮等价锚」三个用例：拖慢 + 立即断言均红 `Received: undefined`，拖慢 + 排水均绿） |
| 桌面 `relay-transport` | `tests/ai/console/relay-transport.test.ts`：启动闸 8000 → 20000，五条用例预算 30000 / 45000 / 30000 / 30000 / 30000 | 5 passed；尾事件无法按需复现，只有统计口径 |
| 守卫四条断言 | `tests/ai/uitest/e2e-uitest-graph.test.ts`：`.js` 单元用例、`walk` 的 `misses` 单元用例、真实闭包落空哨兵、`COPIED_DESKTOP` 反查 | 10 passed（批 3 的 6 条 + 4 条）；各处先红全部复现 |
| relay 抓帧 E2E 复活 | `vitest.relay-e2e.config.ts` 的 include 跟随 `domains/server` → `console` 改名；`e2e-relay-e2e.ts` 的 jwt⑨ 对齐 P2-1 存量复查语义；`docs/design/multi-host-server-relay.md` 一处路径订正 | 修前 `No test files found`；只改 include 后 10 条里 jwt⑨ 红；对齐后 10 / 10 |
| 改名漏改清账（复审 3 修复轮 + 收官文档一处文案精化） | `vitest.e2e.config.ts` 的 include（复活 `npm run test:e2e:ui`）；`tsconfig.witness.json` 的 include（witness 类型门重新覆盖 `protocol-package.test.ts`）；`workflow-graphs.md` 的旧路径；`relay-member.spec.ts` 桩注释「盲是单向的」；`multi-host-server-relay.md` 的吊销行、⑨ 文案、过期体积 | UI 冒烟修前 `No test files found` → 修后 5 / 5；witness 的 `tsc --listFilesOnly` 修前不含 `protocol-package` → 修后含、`--noEmit` exit 0；全量 typecheck exit 0 |

### 验证矩阵

脚本：`/tmp/tr-parkings/p3/matrix-b3.sh p4`（首跑）与 `/tmp/tr-parkings/p4/matrix-p4-final.sh p4f`（最终树；同批 3 口径——共享包重建、packages / 桌面 / 服务端全量单测、typecheck、两段 lint、drift、服务端 build → bundle → `export-openapi` → jest、E2E 模块图核查、两条 E2E、其后重导出 openapi——另加 relay 抓帧 E2E 与 UI 冒烟 E2E（Task 5 与复审 3 修复轮复活的两条，各单列为证）；全部经 `rtk proxy`、输出重定向、逐行看真实退出码）。

**首跑（树 `399df8ea`，18:25:13–18:30:36）**：16 步里 14 步 exit 0（packages 60 文件 / 1059 条；桌面 639 文件 / 7434 条；服务端 161 套件 / 1743 条；drift 59 对——告警 0 / 错误 0 / 永久 13；reach 闭包 79 文件），两条 E2E 原样 exit 1（环境问题，见下）。

**最终树 `d0996432`**（修复轮 3 + Task 4 + Task 5 之后）：21:44:37–21:53:42——18 步全部 exit 0。

| 步骤 | 实测 |
|---|---|
| 共享包重建（protocol + core） | exit 0 |
| packages vitest 全量 | exit 0（60 文件 / 1059 条） |
| 桌面 vitest 全量 | exit 0（639 文件 / 7434 条；比批 3 多的 4 条即守卫新增） |
| 桌面 typecheck（三段） | exit 0 |
| 根 lint / 服务端 lint | exit 0，`--fix` 零改写 |
| `npm run check:drift` | exit 0（59 对——告警 0 / 错误 0 / 永久 13） |
| 服务端 `nest build` / bundle / `export-openapi` | exit 0 |
| 服务端 jest 全量 | exit 0（160 套件 / 1740 条；比批 3 多的 1 条即 `wait-for.spec.ts` 第 5 条） |
| E2E 模块图静态核查 | exit 0（闭包 79 文件；`@tianshu/core/hooks` 与 `session-transcript` 不在图内） |
| 桌面 E2E `test:e2e:server`（带环境垫片） | exit 0（64 / 64） |
| uitest E2E `test:e2e:uitest`（带环境垫片） | exit 0（Node v26.7.0；61 条 PASS、0 条 FAIL / SKIP，约 4 分 29 秒） |
| E2E 后重导出 openapi | exit 0 |
| relay 抓帧 E2E `test:e2e:relayE2E` | exit 0（10 / 10，约 10.02 秒） |
| UI 冒烟 E2E `test:e2e:ui` | exit 0（5 / 5，约 1.36 秒） |
| 终验后工作树 | 干净（`tracked-changes-after=0`） |

**两条 E2E 首跑原样红——环境问题，非回归（R209）**：直连与中继两条链路的「⑥ 批 runList 轮询」红（调度触发的批运行 `status=failed`、`stepPassed=0 / stepFailed=1`）、uitest 冒烟止于路径 A 首步；同树单独重跑（load 已降到 7.5）同样红。最小探针（不涉仓内代码）定因：本机系统代理是一条 PAC（`http://172.17.12.230:18889/proxy.pac`），当前不可达——Chromium 处理首个请求（含 loopback）前要先取 PAC，net-log 记着 `PAC_FILE_DECIDER_FETCH_PAC_SCRIPT` 跑 30004ms 后 `net_error -7`；浏览器 0.35 秒发出请求事件，测试页 server 30.35 秒后才收到，第二次请求 8ms。30 秒恰等于 uitest 的步骤预算，所以每个新起的浏览器首步必超时。对照：不带代理参数 30.39 秒；`--no-proxy-server` 0.33 秒；`--proxy-server=direct://` 0.28 秒。垫片 = `NODE_OPTIONS=--require` 给 `chromium.launch` 追加 `--proxy-server=direct://`，只对验证进程树生效，等价于 CI 的无系统代理环境；垫片不进仓、不改系统设置。依赖与两处可做的修法记台账 P3-170 (15)。

**服务端整套满负载复跑**（并行多 worker，一轮跑完再跑下一轮）分两段。**根因订正之前**（树 `399df8ea`，首连有界重试在场）：无预载 24 轮里 23 轮 exit 0、第 24 轮 exit 1——`test/relay/relay-member.spec.ts`「inject 恒附 x-tianshu-via: relay」报 `relay 首连失败`，该套件控制台块里「将在 1000ms 后重连」恰 3 行 = 重试的 3 次尝试全败，下一条用例起立即恢复；另有带诊断预载的 27 轮（3 + 24）全绿。这条命中没有按「同树重跑放行」处理，追下去得到 R210 的根因订正（见下）。**根因订正之后**（最终树 `d0996432`）：服务端整套 jest 30 轮（21:54:55–22:11:55）全部 exit 0——每轮 160 套件 / 1740 条，首连失败行 0、即写锚失败块 0；桌面整套 vitest 6 轮（22:13:51–22:23:57）全部 exit 0——每轮 639 文件 / 7434 条，握手错误行 0。三条目标抖动零命中。受控复现是确定性证据（占位环境下修前必红、只改绑地址后必绿），满负载数据是统计口径的补充。

**未复验**：桌面 `relay-transport` 的尾事件无法按需复现（36 个 CPU hog 也压不出宿主机级停顿），只有统计口径——验证矩阵的桌面全量通过。

### 计划与实际的订正

- **批 3 台账缺口（开工前，R179）**：批 3 的收官脚本对同一文件分块覆盖，复杂度台账 8 处修改没落盘（只有 P3-33 (4) 的 2 处生效），带着缺口合并进了 main。修订脚本（同文件多块聚合 + 落盘前自检）后用一笔独立的 docs 提交补记并先行合并；本批收官沿用修订后的脚本，dry run 后核对字符增量、apply 后逐处核对特征串。
- **relay「首连失败」的定性错了两次订正（R183 → R210）**，这是本批最大的一处计划与实际的偏差：
  1. 计划（据 E1 探查报告）定性为「满负载下 loopback 首连遭传输层瞬断」，修法是测试侧首连有界重试 `startRelayWithRetry`（Task 2 的 2B、修复轮 1 挪到 `test/support/relay-retry{.ts,.spec.ts}` 并套到 renew 的 static token 用例）。它把概率压低了，但没有根治：修复前树的满负载第 24 轮在重试在场时命中，3 次尝试全败——如果真是瞬断，重试早该恢复。
  2. 追查（仓外一次性探针，不进提交）：先排除 ephemeral 端口耗尽（一轮内回环 TIME_WAIT 峰值 905，上限 16384）、fd 上限（软上限 1048576）、宿主机级回环故障（旁路探针 12907 次探测零错误）；复刻「起桩 → 连 → 关」节奏的紧循环里，通配桩 3000 轮 8–9 次首连错误（`Unexpected server response: 404 / 200 / 401`——应答的是别的进程的 HTTP 服务器、`ECONNRESET`），桩绑 `127.0.0.1` 时两轮各 3000 次零错误；最小实验证明 macOS 上通配双栈监听可以与另一进程的 `127.0.0.1` 具体监听共用同一个端口号（内核不报 EADDRINUSE；两端都绑 `127.0.0.1` 则不能；IPv4 通配 `0.0.0.0` 扫完 15775 个端口不撞——互盲只发生在跨地址族）。
  3. 根因：桩的通配端口 0 监听与本机任意一个 `127.0.0.1` 具体监听撞号即被接管——整套 jest 并行时别的 worker 里的长寿命测试服务、以及本机常驻的 29 个回环监听（IDE / 语言服务等）都算；桩端口整个用例不变，所以重试无效；`relay-client.ts:581-583` 的空 error handler 吞掉了真因，日志里只剩「relay 首连失败」。范围化复审 3 用整圈扫描的六向矩阵把机制钉准：盲是**单向**的——Node 缺省 `listen(0)` 绑的 IPv6 双栈通配 `::`，它的端口 0 分配看不见任何 IPv4 套接字；`127.0.0.1` 与 `0.0.0.0` 的分配反过来什么都看得见。控制器初稿写的「互相看不见」不准，随复审 3 修复轮订正。
  4. 修法：桩显式绑 `127.0.0.1`（成熟产品同款：supertest 7 对被测应用一律 `app.listen(0, '127.0.0.1')`，注释原话就是这件事），撤销前提不成立的重试助手（修复轮 3）；受控复现——占位进程把 ephemeral 范围 15/16 的端口绑成 `127.0.0.1` 监听——把「是否暴露」变成确定性实验：服务端 `relay-member` 修前 7 条全红、修后全绿。普查发现桌面 `tests/ai` 还有 7 处同形桩，同一实验下 81 条里 42 条红 → 随 Task 4 一并修。
  5. 连带订正：「不在本批」第 4 条（见下）、台账 P3-172 (16) h) k) 两条观察作废；E1 报告里的否定性事实（「不是端口 / 地址问题」）没有再做一次独立核对，是这次多绕两轮的直接原因。
- **「不在本批」第 4 条事实有误（R195），随后整条作废（R210）**：E1 报告与计划写的「`relay-client-renew.spec.ts` / `relay-client.spec.ts` 未观察到红」不实——前者 7 处、后者 3 处 start 点，renew 的 static token 用例在批 3 全量日志里红过。整分支审阅的 Important 1 指出后，修复轮 1 把重试助手套到那一处、其余 9 处登记为未关闭；根因订正后这一整条不再成立（`relay-client.spec.ts` 走 ws mock、本就不暴露；renew 的 AK 模式 start 点由桩绑拨号地址一并覆盖，占位复现修前 9 条红 6 条、修后全绿）。
- **批内追加两个任务与一个修复轮（R213 / R214 / R215）**：Task 4——桌面侧 7 处同形桩同根因同修法；复审 3 修复轮——复审发现同一次目录改名（2026-12-02 `6d762943`，`domains/server` → `console`）还漏了三处：`vitest.e2e.config.ts` 的 include（`npm run test:e2e:ui` 与下一条同样名存实亡）、`tsconfig.witness.json` 的 include（witness 类型门对 `protocol-package.test.ts` 静默失效三周）、`workflow-graphs.md` 的旧路径——预演时三处都是改一行即转绿（UI 冒烟 5 / 5、witness `tsc --noEmit` exit 0，没有积压的类型债），所以并入本批；Task 5——普查时发现 `npm run test:e2e:relayE2E` 自 2026-12-02（`domains/server` → `console` 改名）起名存实亡（vitest include 仍是旧路径，实跑 `No test files found`），include 改对后 10 条里 jwt⑨ CRL 红。分诊确认是测试过期而非产品回归：`984f2aad`（2026-12-05，AR 批 P2-1）有意改了语义——CRL 名单应用后对存量连接做命中复查拆除（`crl.spec.ts` 有单测钉住），而 E2E 的 jwt⑨ 还在断言「存量不断」；E2E 那时已跑不起来三天，所以改语义的批次看不到它。jwt⑨ 对齐后 10 / 10。范围化复审 3 同时指出两处由本批引入或暴露的事实错误，随修复轮订正：桩注释里的「端口 0 的分配互相看不见」（应为单向）、设计文档里仍写着 P2-1 之前「存量不断」的 ⑨ 文案。
- **即写锚：从「不做源头排水」到「成对排水」（R193 → R196 → R205）**：三次修订。(1) 计划只改受害者（轮询条件），不做排水的理由是编辑面大且 ⑥b 用例会让排水白等；(2) 整分支审阅指出残余窗口的披露口径不准——单条迟到写落在轮询观察之前即可判红，不需要「两条迟到写夹住」——且前述理由混淆了 describe 级 afterEach 方案与逐用例排水 → 修复轮 1 给四个写样本用例收尾加排水；(3) 范围化复审判定排水空转：四个用例写的都是 `samples=4`、族行跨用例存续，收尾的等待被旧行即时满足（控制器在 `984bb922` 上先核实——「单轮等价锚」的即写拖慢 300ms、把排水换成立即断言仍 7 passed；修复轮 2 的实现者开工时把同款空转证明做成 S0 又跑了一遍）→ 修复轮 2 补「开场清族行」，三对红绿探针成立。
- **提交标题过头（R207）**：`a0c82782` 的标题写「关闭迟到写残余窗口」，实际由修复轮 2 的 `f10129ac` 关闭；`f68bfee1` / `af208059` 的标题写「首连瞬态有界重试」，其前提后被 R210 证伪。已落历史的标题不重写。
- **处方与实现的零偏离**：每次实现后控制器做强校验（从基线机械应用处方后与提交逐字节比对）——Task 1 六个文件、Task 2 三个文件、Task 3 一个文件、修复轮 1 八个文件、修复轮 2 两个文件、修复轮 3 四个文件、Task 4 七个文件、Task 5 三个文件、复审 3 修复轮五个文件，全部逐字节一致。
- **计划勘误**：Task 2 Step 3 第二条自查命令的相对路径以仓根为基准，却排在一条 `cd "$W/apps/tianshu-server"` 之后（实现者按意图处理）。
- **处方预演（R191 / R204 / R208 / R212 / R215）**：每份处方都在派实现者之前先由控制器机械应用到工作树、跑测试与两端 lint、再还原。预演当场暴露计划里三处 prettier 断行与一处自查口径、修复轮 1 处方里两处产出问题（守卫里多打一个方括号、单测文件尾 `});});` 粘行）、Task 4 处方里一处缩进问题（两个类静态方法体里的桩是 4 空格缩进，按 2 空格子串命中后注释缩进少两格）——批 3 终验 lint 红的那类问题没有再出现。

### 审阅

- **三个任务的审阅**（sonnet）：全部需求符合度 ✅、Approved，Critical 0 / Important 0。Minor 合计 5 条：Task 1 一条经控制器核实为误报（提交与任务书逐字节一致）；Task 2 三条（残余窄窗 / docstring 措辞 / 存量输出噪音）与 Task 3 一条（反查正则不认尾逗号折行）递延到整分支审阅一并 triage。
- **整分支审阅**（opus，`b2e15ac9..9f77fc98`，10 个测试文件）：实现与计划零偏离、零生产改动、断言零弱化；**With fixes——0 Critical / 1 Important / 5 Minor**。Important 1 是计划的事实错误（见上）；Minor 为残余窗口的披露口径、`isThenable` 插在 JSDoc 与 `waitFor` 之间、抛 `TypeError` 时丢下 thenable、守卫两条覆盖缺口、`connections[0]` 理论残余。
- **修复轮 1**（→ `af208059` / `a0c82782` / `984bb922`）：重试助手挪 `test/support` 并套到 renew 的 static token 用例；`waitFor` 接住被丢下的 thenable、`isThenable` 归位、单测第 5 条；即写锚源头排水；守卫 `hookFileNames` 抽函数并放宽、表值检查、`.js` 并存断言。
- **范围化复审 1**（sonnet）：七条里六条 ADDRESSED，**Minor 1（即写锚残余窗口）NOT ADDRESSED**——排水空转；修复 diff 引入两个新 Minor（注释与提交标题过头、`matchAll` 迭代器上直接 `map`）。
- **修复轮 2**（同一实现者，→ `f10129ac` / `399df8ea`）：四个写样本用例开场清族行、helper 与即写锚注释订正；`hookFileNames` 先展开再 map。
- **范围化复审 2**（sonnet）：三条全部 ADDRESSED——复审自己推了一遍时序链，确认紧邻即写锚的「单轮等价锚」的写入在其用例结束前落库；修复 diff 无新问题、无范围外观察。
- **范围化复审 3**（opus，`399df8ea..cbc79f3d`，修复轮 3 + Task 4 + Task 5 合审）：需求符合度 Approved、质量 Approved——Critical 0 / Important 1（范围外）/ Minor 6。主张 A–H 全部成立：复审自己跑了最小实验并补了六向整圈扫描矩阵、ws 库层对照（占位环境下通配桩 40 / 40 握手失败、`127.0.0.1` 桩 40 / 40 成功）、HEAD 上的受控复现（服务端 16 / 16、桌面 81 / 81）与 relay E2E（四遍 10 / 10）；另查明 `session-send.spec.ts` 的 `app.listen(0)` 在 Fastify 5 下根本不是通配监听。七条的处置：R3-1（`npm run test:e2e:ui` 名存实亡）、R3-6（witness 配置与 `workflow-graphs.md` 的旧路径）→ 修复轮清掉；R3-2（桩注释「互相看不见」应为单向）、R3-3（设计文档 ⑨ 文案）→ 同一修复轮订正；R3-4（计划仍以重试为处方、注释引用的裁定编号待回写）→ 由本节与 spec 表兑现，并在 Task 2 标题下加执行期订正指针；R3-5（`e2e-relay-e2e.ts` 不在任何 tsc 门内、独立 tsc 报 5 处既有类型错）→ 记台账；R3-7（实现者报告里「两处路径订正」实为一处）→ 报告是草稿，不追改。
- **复审 3 修复轮**（Task 5 的同一实现者，→ `d0996432`）：五个文件——两处 include、一处文档旧路径、桩注释、设计文档三处文案。
- **修复轮的范围化复审**（sonnet）：需求符合度 Approved、质量 Approved——Critical 0 / Important 0 / Minor 3（均为备注级）。R4-1：收官文档把设计文档 ⑨ 的「名单外存量不断」精化为「命中 server 的配对 client 随之 4003，名单外的存量配对不受影响」（原话在配对粒度成立、单连接粒度不严格——吊销配对的 client 腿自身 ak 在名单外，却随 server 掉线被连带拆除）；R4-2：仓内仅存的两处旧路径字样是历史溯源注释，不是漏改；R4-3：修复轮的验证集没含两个 vitest 配置的桌面 eslint，控制器补跑 exit 0

### 残留

1. **E2E 依赖系统代理可用**（台账 P3-170 (15)，R209）：本机系统 PAC 不可达期间，`npm run test:e2e:server` 与 `npm run test:e2e:uitest` 原样跑首步必红——修好网络环境，或带垫片跑。产品面的同款已知近似：真用户在 PAC 不可达的网络下跑用例，首步同样超时。
2. **relay 可观测性与测试卫生的两条观察**（台账 P3-172 (16) i) j)）：`src/relay/relay-client.ts:581-583` 的空 error handler 吞掉传输层 errno——「relay 首连失败」的日志里看不到真因，这次定因因此多绕了两轮（属生产侧改动）；`relay-client-renew.spec.ts` 的桩 relay 在用例体内才关，用例在 close 之前失败时 jest 进程不退出。另：`session-send.spec.ts` 的 `app.listen(0)` 记观察不动——复审 3 查明它在 Fastify 5 下不是通配监听（缺省 host `localhost`、绑在 `::1` 上，客户端拨的 `app.getUrl()` 就是它），占位复现下 16 条全绿（k)）。
3. **两条复活的 E2E 未进常设矩阵 / CI**（台账 P3-172 (16) l)，R214 / R215）：`npm run test:e2e:relayE2E`（依赖服务端 dist 先建好；且 `e2e-relay-e2e.ts` 不在任何 tsc 门内，独立 tsc 报 5 处既有类型错）与 `npm run test:e2e:ui`——本批在最终树的验证里各单跑为证；接入常设验证脚本与 CI、把 `e2e-relay-e2e.ts` 纳入 `tsconfig.e2e.json` 并清类型债归人。
4. **CI 未接入 `test:e2e:uitest`**（台账 P3-170 (12)，R180）；守卫的 WATCH 仍是黑名单（白名单化评估后不做，R181）；路径分隔符维持不做。
5. **未复验**：桌面 `relay-transport` 的尾事件只有统计口径；批 3 留下的两点未变——`quitAndInstall` 未在打包态实跑、`test:e2e:server` 首用的浏览器下载在慢网络下必红（台账 P3-170 (14)）。
6. **仍挂账**（复杂度台账）：零 hook 配置下每回合的毫秒级开销（P3-171 (15)(23)、P3-172 (10)）、`tool-gate.ts` 硬线去重、`chat-runner.service.ts` 外迁、桌面 `session-transcript.ts` 拆分、长寿命进程的门面会话态、twin 收编（P3-172 (9)，2027-06-30 前）；功能缺口与 spec §10 的后续项属新需求。
