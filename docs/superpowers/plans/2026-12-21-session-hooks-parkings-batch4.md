# 会话记录 / Hook 战线挂账清偿批 4 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清掉三条满负载偶发失败（测试侧）与等待助手 / 守卫测试的已知盲区——服务端 `relay-member` 首连失败、`chat-cache-usage` 即写锚样本数多 1、桌面 `relay-transport` 启动超时；同步 `waitFor` 补运行时守卫并收敛四处本地异步轮询助手；uitest E2E 守卫补三条断言（`.js` 后缀候选、相对导入落空即红、拷贝件表反查）。

**Architecture:** 全部改动在测试侧、零生产代码改动。三条偶发失败的根因已由只读探查用一次性探针确定性复现（报告在 `.superpowers/sdd/2026-12-21-session-hooks-parkings-batch4/probe-e{1,2,3}-*.md`），修法各取最小：等到本用例自己的写入才停、首连瞬态有界重试、启动闸与用例预算同抬。`support/wait-for.ts` 的同步 `waitFor` 对「断言返回 thenable」直接抛 `TypeError`（与 type-aware lint 的 `no-misused-promises` 互补），四处与 `waitForAsync` 同构的本地助手删掉实现改用公共版。守卫把「相对导入解析落空」从静默跳过变成红（prisma 生成物豁免），并反查拷贝件表的键仍被引用。

**Tech Stack:** Jest + TypeScript（服务端 `apps/tianshu-server`）、Vitest + TypeScript（桌面 `apps/tianshu-desktop`）。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md` §5.13；挂账出处 `docs/architecture/complexity-budget.md` P3-40 (16) d) e) f) g)、P3-38 (12)。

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
- **即写锚的源头排水**（给四个生产者用例各加「轮询至行 samples 达终值再收尾」）：编辑面更大，且 ⑥b 用例（upsert 被拒）会让排水白等；受害者单点修法已关闭已观察到的窗口。
- **其余 9 个 spec 的 40 处同步 `waitFor` 调用**：全同步形态，Task 1 的运行时守卫已覆盖「哪天被改成异步」的风险，不做批量改名。
- 既有挂账不动：零 hook 配置每回合开销、`host.ts` / `session-transcript.ts` 拆分、`chat-runner.service.ts` 外迁、`tool-gate.ts` 硬线去重、twin 收编、回填 UX 边角、多实例回收口径。

## 收尾验证（三个任务都提交后，由控制器执行——不在任何任务的提交内）

- 终态树完整矩阵：packages / 桌面 / 服务端全量单测、`test:e2e:server`、`test:e2e:uitest`、drift、服务端 type-aware lint；逐行读全部 `exit=`。
- 服务端满负载复跑若干轮（整套 jest 并行），三条偶发失败不再出现。
- 文档回写：复杂度台账（P3-40 (16) d) e) f) g)、P3-38 (12)）、spec §5.13 裁定表（R179 起）、本计划执行记录。
