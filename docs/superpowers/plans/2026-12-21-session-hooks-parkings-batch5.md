# 会话记录 / Hook 战线挂账清偿批 5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清掉本战线台账里剩下的五笔小欠账——服务端 relay 客户端首连失败看不到传输层原因、`relay-client-renew.spec` 的桩 relay 不兜底关停、relay 抓帧 E2E 不在类型门里、两条浏览器冒烟依赖系统代理解析、会话记录行协议里从未产出的 `HookOutcome.denied`；顺带把批 4 盘点漏掉的七处本地轮询等待助手收敛到 `support/wait-for`。

**Architecture:** 生产代码只动一处（`apps/tianshu-server/src/relay/relay-client.ts` 的 `connectOnce`：error handler 留存 `error.message`，close 分支的 reject 文案带上它；该文件是桌面被控面的同构对偶、漂移巡检里的 permanent fork，同一笔提交里按 manifest 惯例定向过账）。其余全部在测试侧与类型清理：桩 relay 关停挪进 `afterEach`（`close` 做成幂等）；七处本地轮询助手删实现换委托（调用点与超时预算不动）；`tsconfig.e2e.json` 并入 relay 抓帧 E2E、被控面替身改「部分替身」写法；新增仓内 ESM 垫片 `tests/lib/browser-direct-proxy.mjs` 给 `chromium.launch` 追加 `--proxy-server=direct://`（uitest 冒烟进程内 import、服务端冒烟的无头端子进程 `--import` 预载），零产品代码改动；core 删 `HookOutcome.denied` 与 `hooks/config.ts` 的死转发。

**Tech Stack:** Jest + TypeScript（服务端）、Vitest + TypeScript（桌面与 packages）、Node 原生 strip-types（两条冒烟入口）、playwright-core（垫片打补丁的对象）。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md` §5.13；挂账出处 `docs/architecture/complexity-budget.md` P3-40 (16) i) j) l) 残余、P3-38 (15) 测试侧、P3-39 (20)。

## Global Constraints

- 生产代码改动只有一处：`apps/tianshu-server/src/relay/relay-client.ts` 的 `connectOnce`——首连失败的 reject 文案与告警日志带上传输层原因；不改任何重试 / 超时 / 续租参数与控制流（`relay-main.ts` 的两处空 error handler 是公共中继对不可信入站连接的面，不在本批范围）。其余改动全部在测试侧（`apps/tianshu-server/test/**`、`apps/tianshu-desktop/tests/**`、`apps/tianshu-desktop/tsconfig.e2e.json`）与 core 的类型清理（`packages/tianshu-core/src/session-transcript/records.ts`、`packages/tianshu-core/src/hooks/config.ts`、`apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts` 的注释）；`packages/tianshu-core/scripts/drift-manifest.json` 只改 `relay-client` 一对的基线与说明。
- 不新增依赖（桌面与服务端都不新增）；不新增记录 schema 字段、不升 schema 版本、不新增 IPC 通道、不新增文案 key。
- core 子路径模块只用 Node 内建、不进主 barrel，源码内 import 一律相对路径，禁用 `enum` 与构造参数属性；renderer 与 mobile 不得 import core 子路径。
- 不弱化既有断言：本地轮询助手换成委托时，调用点与原 `expect` 逐字不动，保留各处原超时预算与超时文案。
- `e2e-uitest-smoke.ts` 的运行时闭包内不得引入不可擦除语法（参数属性 / `enum` / 带运行时代码的 `namespace` / `import x = require()`）——`tests/ai/uitest/e2e-uitest-graph.test.ts` 守卫。
- `option-store.ts` 在 uitest E2E 冒烟的 plain-node 模块图内——不得给它加任何值导入。
- 两条浏览器冒烟此后必须**不带任何仓外垫片、`NODE_OPTIONS` 未设**跑绿（服务端冒烟保留其两项既有环境前提：`UITEST_BROWSER_PATH` 指向已缓存的浏览器、`E2E_MODEL_*` 指向桩模型）；不得为了让它们过而改系统设置（含系统代理）或另加垫片。
- 验证看真实退出码：命令经 `rtk proxy`、输出重定向到 `/tmp/tr-parkings/p5/` 下的日志文件、单独 `echo "exit=$?"`；禁用 `cmd | tail` 判成败；存在性核查一律 `/usr/bin/grep`。
- **改了哪一端的文件，就跑哪一端的 lint**：服务端 `cd "$W/apps/tianshu-server" && rtk proxy npm run lint`（type-aware、带 `--fix`——跑完看 `git status` 有没有被自动改写的文件，有则停手上报）；桌面 `cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/eslint <本次改动的文件>`（必须在 `apps/tianshu-desktop` 目录下跑）；packages `cd "$W" && rtk proxy node node_modules/.bin/eslint <packages 下的文件>`。prettier 绿不等于 lint 绿。
- worktree 软链态禁 `npx` / `npm exec` / `npm install`（jest / vitest / tsc / eslint 一律 `node <path>/.bin/<tool>`）；git 一律 `/usr/bin/git`；不用裸 `git stash`；不推送；不改 CI（`.github/` 不动）。
- 提交只 `git add` 本步列出的文件；一次性探针（`probe-*.cjs`）用完即 `revert`、不得进提交（每笔提交前 `git status --porcelain` 恰为该笔的文件）。

环境：`W=/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks`（分支 `chore/session-hooks-parkings-5`）；每条命令以 `cd "$W" && …`、`cd "$W/apps/tianshu-server" && …` 或 `cd "$W/apps/tianshu-desktop" && …` 开头，不要 `cd` 到 `/Users/hjx/workspace/mirror`；macOS 的 `cat` 在 `/bin/cat`，`grep` / `sed` 在 `/usr/bin`（BSD grep 无 `-P`）。改动一律用控制器给的处方脚本落地（`/tmp/tr-parkings/p5/prescription/fix-t*.cjs`，原文须恰出现指定次数、对不上直接报错——报错就停手上报，不要手改迁就）；每步末尾的 diff 是脚本产出的内容，供阅读核对。

---

## Task A: 服务端——relay 首连失败带传输层原因、桩 relay 兜底关停、七处本地轮询助手收敛（三笔提交）

**Files:**
- Modify: `apps/tianshu-server/src/relay/relay-client.ts`
- Modify: `apps/tianshu-server/test/relay/relay-client.spec.ts`
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（只有 `relay-client` 一对）
- Modify: `apps/tianshu-server/test/relay/relay-client-renew.spec.ts`（A2、A3 各改一次）
- Modify: `apps/tianshu-server/test/relay/crl.spec.ts`
- Modify: `apps/tianshu-server/test/core/approval.spec.ts`
- Modify: `apps/tianshu-server/test/core/chat-resume-degrade.spec.ts`
- Modify: `apps/tianshu-server/test/core/run-chat-stream.spec.ts`
- Modify: `apps/tianshu-server/test/team/uitest-executor.service.spec.ts`
- Modify: `apps/tianshu-server/test/team/uitest-run.controller.spec.ts`

**Interfaces:**
- Consumes: `apps/tianshu-server/test/support/wait-for.ts` 的 `waitFor(assertion: () => void, timeoutMs = 10_000): Promise<void>`（只收同步断言）与 `waitForAsync(assertion: () => void | Promise<void>, timeoutMs = 10_000): Promise<void>`（固定 20ms 步长），签名不变。
- Produces: `startHeadlessRelay(…)` 首连失败的 reject 文案从恒定的 `relay 首连失败` 变成 `relay 首连失败：<传输层原因>`（没拿到原因时维持原文案）；全仓没有按这段文案做匹配的调用方（只有测试与注释提到它）。`drift-manifest.json` 里 `relay-client` 一对的 `baselineLines` 627 → 633。

### A1: relay 客户端首连失败带上传输层原因（`fix-t1.cjs`）

`apps/tianshu-server/src/relay/relay-client.ts` 的 `connectOnce` 里，首连在 open 之前就关闭时 `reject(new Error('relay 首连失败'))`，而 `ws.on('error', () => { /* … */ })` 把传输层错误整个吞掉——日志里只剩「relay 首连失败」这个签名，看不到 `ECONNREFUSED` / `Unexpected server response: 404` 之类的真因（批 4 定因 relay 桩撞端口多绕两轮，直接原因就是它；台账 P3-40 (16) i)）。本笔：error handler 把 `error.message` 留在本次连接的局部变量里并打一行告警，close 分支的 reject 文案带上它。

同一笔里的定向过账：`relay-client.ts` 是桌面被控面 `electron/domains/face/relay-client.ts` 的同构对偶，在漂移巡检 manifest 里登记为 permanent fork（基线 627 行、容差 2），单侧改动即警（实测 627 → 633）。桌面那份不随改——它用的是全局 WebSocket（undici），error 事件不带原因（实测 `ErrorEvent.error` 是空消息的 `TypeError`、无 `cause`，TCP 拒连与非 101 应答都一样），没有可留存的东西。

- [ ] **Step 1: 先落单测，确认先红**

```bash
cd "$W" && node /tmp/tr-parkings/p5/prescription/fix-t1.cjs "$W" --only=test
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/relay-client.spec.ts > /tmp/tr-parkings/p5/task-a-a1-red.log 2>&1; echo "exit=$?"
```

Expected: 第一条打印 `T1 处方已应用：1 个文件、1 处`。第二条 `exit=1`，日志里 `Tests:       1 failed, 12 passed, 13 total`——失败的是新用例 `连接被拒 → reject 与告警日志都带传输层原因`，报错含 `Expected pattern: /^relay 首连失败：.*ECONNREFUSED/` 与 `Received message: "relay 首连失败"`（新用例连必然拒连的 `ws://127.0.0.1:1/ws`，不需要 relay 在场）。

- [ ] **Step 2: 落生产代码与漂移清单过账，确认转绿**

```bash
cd "$W" && node /tmp/tr-parkings/p5/prescription/fix-t1.cjs "$W" --only=src
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/relay-client.spec.ts > /tmp/tr-parkings/p5/task-a-a1-green.log 2>&1; echo "exit=$?"
```

Expected: `T1 处方已应用：2 个文件、5 处`（生产代码 3 处 + 清单 2 处）；`exit=0`，`Tests:       13 passed, 13 total`。

- [ ] **Step 3: lint 与漂移巡检**

```bash
cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-parkings/p5/task-a-a1-lint.log 2>&1; echo "exit=$?"
cd "$W" && rtk proxy npm run check:drift > /tmp/tr-parkings/p5/task-a-a1-drift.log 2>&1; echo "exit=$?"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: lint `exit=0`；drift `exit=0`，日志里 `[OK]    relay-client diff 633（基线 633，容差 2）`、没有 `[ALERT]` 行；`status` 恰三行——` M apps/tianshu-server/src/relay/relay-client.ts`、` M apps/tianshu-server/test/relay/relay-client.spec.ts`、` M packages/tianshu-core/scripts/drift-manifest.json`（lint 的 `--fix` 若改写了别的文件，停手上报）。

- [ ] **Step 4: 提交 A1**

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-server/src/relay/relay-client.ts apps/tianshu-server/test/relay/relay-client.spec.ts packages/tianshu-core/scripts/drift-manifest.json && /usr/bin/git -C "$W" commit -m "fix(server): relay 客户端首连失败带上传输层原因——ws error handler 留存 error.message 进 reject 文案与告警日志，新增拒连用例，漂移清单 relay-client 对单侧过账 627→633（挂账清偿批 5 A1）"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: 提交后 `status` 为空。

改动内容（处方脚本产出的 diff）：

````diff
diff --git a/apps/tianshu-server/src/relay/relay-client.ts b/apps/tianshu-server/src/relay/relay-client.ts
index 621b9070..558ad0e6 100644
--- a/apps/tianshu-server/src/relay/relay-client.ts
+++ b/apps/tianshu-server/src/relay/relay-client.ts
@@ -528,6 +528,7 @@ function connectOnce(): Promise<void> {
     const epoch = ++wsEpoch;
     let settled = false;
     let opened = false;
+    let connectError: string | null = null;
     // 握手 URL 只承载路径——鉴权走首帧 auth（安全批 I 起凭证出 query）
     const ws = new WebSocket(relayUrl);
     ws.on('open', () => {
@@ -575,11 +576,16 @@ function connectOnce(): Promise<void> {
         settled = true;
         // 首连失败也进重连循环（relay 未起/网络未通，后续恢复自愈）
         scheduleReconnect();
-        reject(new Error('relay 首连失败'));
+        reject(new Error(connectError ?? 'relay 首连失败'));
       }
     });
-    ws.on('error', () => {
-      /* ws 语义：error 后必发 close，收口在 close 分支 */
+    ws.on('error', (error: Error) => {
+      // ws 语义：error 后必发 close，收口在 close 分支；这里只留下传输层原因
+      // （ECONNREFUSED / ECONNRESET / Unexpected server response: 404 …）——
+      // 吞掉它，「首连失败」的日志里就只剩签名、看不到真因
+      if (epoch !== wsEpoch) return;
+      connectError = `relay 首连失败：${error.message}`;
+      console.warn(`[relay-client] 连接错误 ${relayUrl}: ${error.message}`);
     });
   });
 }
diff --git a/apps/tianshu-server/test/relay/relay-client.spec.ts b/apps/tianshu-server/test/relay/relay-client.spec.ts
index 3bce701e..eaf0fcd7 100644
--- a/apps/tianshu-server/test/relay/relay-client.spec.ts
+++ b/apps/tianshu-server/test/relay/relay-client.spec.ts
@@ -302,6 +302,38 @@ describe('headless relay 客户端（真 relay + 真 Nest app）', () => {
   });
 });
 
+describe('首连失败的可观测性（不需要 relay 在场）', () => {
+  it('连接被拒 → reject 与告警日志都带传输层原因', async () => {
+    const warn = jest
+      .spyOn(console, 'warn')
+      .mockImplementation(() => undefined);
+    try {
+      // 端口 1 无进程监听 → connect ECONNREFUSED（走真实 relay-client 首连失败路径）
+      await expect(
+        startHeadlessRelay({
+          relayUrl: 'ws://127.0.0.1:1/ws',
+          relayToken: RELAY_TOKEN,
+          app: {
+            inject: () =>
+              Promise.resolve({
+                statusCode: 200,
+                json: () => null,
+                body: null,
+              }),
+            get: () => ({ subscribe: () => () => undefined }),
+          },
+        }),
+      ).rejects.toThrow(/^relay 首连失败：.*ECONNREFUSED/);
+      expect(warn).toHaveBeenCalledWith(
+        expect.stringContaining('[relay-client] 连接错误 ws://127.0.0.1:1/ws:'),
+      );
+    } finally {
+      stopHeadlessRelay();
+      warn.mockRestore();
+    }
+  });
+});
+
 /** 异步谓词轮询等待（waitFor 只收同步断言，此处请求探活为异步） */
 async function pollUntil(
   fn: () => Promise<boolean>,
diff --git a/packages/tianshu-core/scripts/drift-manifest.json b/packages/tianshu-core/scripts/drift-manifest.json
index 74eb5344..9d07c977 100644
--- a/packages/tianshu-core/scripts/drift-manifest.json
+++ b/packages/tianshu-core/scripts/drift-manifest.json
@@ -476,8 +476,8 @@
       "mirrorPath": "apps/tianshu-desktop/electron/domains/face/relay-client.ts",
       "serverPath": "src/relay/relay-client.ts",
       "baselineDiff": true,
-      "baselineLines": 627,
-      "note": "relay 被控端接入件同构对偶（桌面被控面 vs 无头服务端）：活性 ping/pong、指数退避重连、e2e 握手/信封、AK 凭证通道四段同构（历史协调同改先例 ec280855/4d3d26fd「四端同构」）；有意分叉=Nest DI（EventBus 事件外推/Prisma option 表存静态对）vs 桌面模块（face-events/e2e-keys/renewable-credential）、fastify.inject 派发 vs handleRoute 进程内路由。2026-11-28 团队批（T4）入册：计划误判本对「双份守护」（从未登记——preflight 假设与 manifest 实情不符），T4 改 server 侧（R56 唯一重建点=req 帧 memberAk → inject x-tianshu-member 头）而 desktop server-face 走 handleRoute 无 HTTP inject、无成员消费面不随改——登记固化基线防继续无告警漂移，后续单侧改动即警。T4 review fix（13c170ac）server 侧增形状门 memberAkHeaderValue + MEMBER_AK_PATTERN（~3 行净增）定向过账 627→630",
+      "baselineLines": 633,
+      "note": "relay 被控端接入件同构对偶（桌面被控面 vs 无头服务端）：活性 ping/pong、指数退避重连、e2e 握手/信封、AK 凭证通道四段同构（历史协调同改先例 ec280855/4d3d26fd「四端同构」）；有意分叉=Nest DI（EventBus 事件外推/Prisma option 表存静态对）vs 桌面模块（face-events/e2e-keys/renewable-credential）、fastify.inject 派发 vs handleRoute 进程内路由。2026-11-28 团队批（T4）入册：计划误判本对「双份守护」（从未登记——preflight 假设与 manifest 实情不符），T4 改 server 侧（R56 唯一重建点=req 帧 memberAk → inject x-tianshu-member 头）而 desktop server-face 走 handleRoute 无 HTTP inject、无成员消费面不随改——登记固化基线防继续无告警漂移，后续单侧改动即警。T4 review fix（13c170ac）server 侧增形状门 memberAkHeaderValue + MEMBER_AK_PATTERN（~3 行净增）定向过账 627→630。2026-12-21 挂账清偿批 5：server 侧 connectOnce 的 ws error handler 留存传输层原因（首连失败的 reject 文案与告警日志带 errno）；desktop 侧用的是全局 WebSocket（undici），error 事件不带原因，不随改——单侧改动过账 627→633",
       "fork": "permanent"
     },
     {
````

### A2: 桩 relay 的关停挪进 `afterEach`（`fix-t2.cjs`）

`apps/tianshu-server/test/relay/relay-client-renew.spec.ts` 的 7 个用例各自在用例体内 `await relay.close()`，`afterEach` 只 `stopHeadlessRelay()` + `fetchMock.mockRestore()`；`FakeRelay.close()` 不幂等（每次都重新 `wss.close`）。用例在 `relay.close()` 之前失败时桩不关，它的 `WebSocketServer` 把事件循环吊住——jest 打出 `Jest did not exit one second after the test run has completed.` 且进程不退出（台账 P3-40 (16) j)）。本笔：`startFakeRelay` 把起过的桩登记到模块级 `activeRelay`，`close` 缓存 Promise 做成幂等，`afterEach` 兜底 `await activeRelay?.close()`。用例体内 7 处 `await relay.close()` 不动（先关一次，`afterEach` 再等同一个 Promise）。

- [ ] **Step 5: 一次性探针——让一个用例在 `relay.close()` 之前抛错，确认先红**

```bash
cd "$W" && node /tmp/tr-parkings/p5/probe-t2.cjs "$W" apply
bash /tmp/tr-parkings/p5/run-jest.sh "$W" /tmp/tr-parkings/p5/task-a-a2-probe-before 45 test/relay/relay-client-renew.spec.ts
/usr/bin/grep -a -c "Jest did not exit one second after the test run has completed." /tmp/tr-parkings/p5/task-a-a2-probe-before-jest.log
cd "$W" && node /tmp/tr-parkings/p5/probe-t2.cjs "$W" revert
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: `probe apply`；`jest exit=124 … TIMEOUT（jest 45 秒未退出）`（`run-jest.sh` 带看门狗，到点收掉进程树），同一行里 `Tests: 1 failed, 8 passed, 9 total`；下一条打印 `1`（jest 自己报了不退出）；`probe revert`；`status` 为空。

- [ ] **Step 6: 应用处方**

```bash
cd "$W" && node /tmp/tr-parkings/p5/prescription/fix-t2.cjs "$W"
```

Expected: `T2 处方已应用：1 个文件、3 处`。

- [ ] **Step 7: 同一探针，确认修后不再吊住；撤探针后全绿**

```bash
cd "$W" && node /tmp/tr-parkings/p5/probe-t2.cjs "$W" apply
bash /tmp/tr-parkings/p5/run-jest.sh "$W" /tmp/tr-parkings/p5/task-a-a2-probe-after 45 test/relay/relay-client-renew.spec.ts
/usr/bin/grep -a -c "Jest did not exit one second after the test run has completed." /tmp/tr-parkings/p5/task-a-a2-probe-after-jest.log
cd "$W" && node /tmp/tr-parkings/p5/probe-t2.cjs "$W" revert
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/relay-client-renew.spec.ts > /tmp/tr-parkings/p5/task-a-a2-green.log 2>&1; echo "exit=$?"
```

Expected: 探针在时 `jest exit=1`、几秒内结束（没有 `TIMEOUT`）、`Tests: 1 failed, 8 passed, 9 total`（失败的仍是探针制造的那一个）；下一条打印 `0`；撤探针后 `exit=0`，`Tests:       9 passed, 9 total`。

- [ ] **Step 8: lint**

```bash
cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-parkings/p5/task-a-a2-lint.log 2>&1; echo "exit=$?"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: `exit=0`；`status` 恰一行 ` M apps/tianshu-server/test/relay/relay-client-renew.spec.ts`。

- [ ] **Step 9: 提交 A2**

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-server/test/relay/relay-client-renew.spec.ts && /usr/bin/git -C "$W" commit -m "test(server): relay-client-renew 的桩 relay 关停挪进 afterEach——用例在 close 之前失败时兜底关停，close 幂等，jest 不再挂住（挂账清偿批 5 A2）"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: 提交后 `status` 为空。

改动内容（处方脚本产出的 diff）：

````diff
diff --git a/apps/tianshu-server/test/relay/relay-client-renew.spec.ts b/apps/tianshu-server/test/relay/relay-client-renew.spec.ts
index 7d2bafb2..b60da160 100644
--- a/apps/tianshu-server/test/relay/relay-client-renew.spec.ts
+++ b/apps/tianshu-server/test/relay/relay-client-renew.spec.ts
@@ -57,6 +57,10 @@ interface FakeRelay {
   close(): Promise<void>;
 }
 
+/** 本文件起过的桩（afterEach 兜底关停——用例在 close 之前失败时桩不关，
+ *  句柄不释放，jest 进程不退出） */
+let activeRelay: FakeRelay | null = null;
+
 /** 裸 relay 观测桩：收一切连接、记全部入站帧（auth/register/ping 等） */
 async function startFakeRelay(onConnect?: () => void): Promise<FakeRelay> {
   // 监听显式绑 127.0.0.1（= 被测端拨号的地址）：macOS 上缺省的双栈通配监听会与
@@ -106,25 +110,32 @@ async function startFakeRelay(onConnect?: () => void): Promise<FakeRelay> {
     });
   });
   await new Promise<void>((resolve) => wss.on('listening', () => resolve()));
-  return {
+  let closing: Promise<void> | null = null;
+  const relay: FakeRelay = {
     port: (wss.address() as { port: number }).port,
     connections,
     cut(index) {
       connections[index]?.ws.close(1011, 'server-cut');
     },
     close() {
-      return new Promise<void>((resolve) => {
-        for (const conn of connections) {
-          try {
-            conn.ws.terminate();
-          } catch {
-            /* 已关 */
+      // 幂等：用例体内关过之后 afterEach 再关一次是空操作
+      if (!closing) {
+        closing = new Promise<void>((resolve) => {
+          for (const conn of connections) {
+            try {
+              conn.ws.terminate();
+            } catch {
+              /* 已关 */
+            }
           }
-        }
-        wss.close(() => resolve());
-      });
+          wss.close(() => resolve());
+        });
+      }
+      return closing;
     },
   };
+  activeRelay = relay;
+  return relay;
 }
 
 /** inject/get 最小 app 面（本 spec 不触业务派发——EventBus 订阅桩即可） */
@@ -222,8 +233,10 @@ describe('relay-client AK 凭证通道', () => {
     fetchMock = jest.spyOn(globalThis, 'fetch');
   });
 
-  afterEach(() => {
+  afterEach(async () => {
     stopHeadlessRelay();
+    await activeRelay?.close();
+    activeRelay = null;
     fetchMock.mockRestore();
   });
````

### A3: 七处本地轮询等待助手收敛到 `support/wait-for`（`fix-t5.cjs`）

服务端 `test/` 下还有 7 处与 `test/support/wait-for.ts` 同形的本地轮询等待助手（批 4 Task 1 只收敛了台账登记的四处）：断言式 3 处——`core/chat-resume-degrade.spec` 与 `core/approval.spec` 的 `waitForSpy(assert, 1000)`、`core/run-chat-stream.spec` 的 `waitFor(assertion, 2000)`；谓词式 4 处——`relay/crl.spec`（缺省 3000）、`relay/relay-client-renew.spec`（缺省 10000）、`team/uitest-executor.service.spec`（缺省 3000）、`team/uitest-run.controller.spec`（缺省 5000）。本笔：删本地实现、换成一至五行委托——断言式委托同步 `waitFor`、谓词式委托 `waitForAsync`（谓词为假即抛原超时文案）；各调用点与各自超时预算逐字不动。

不收敛的两处：`team/member-guard.spec` 的 `waitForAuditCount`（本就是基于 `waitForAsync` 的语义封装）；`relay/relay-client.spec` 的 `pollUntil`（步长 300ms 是调用方语义——每次探测要建一条 ws 连接，不能 20ms 一次）。

- [ ] **Step 10: 应用处方，七个 spec 全绿**

```bash
cd "$W" && node /tmp/tr-parkings/p5/prescription/fix-t5.cjs "$W"
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/relay/crl.spec.ts test/relay/relay-client-renew.spec.ts test/core/approval.spec.ts test/core/chat-resume-degrade.spec.ts test/core/run-chat-stream.spec.ts test/team/uitest-executor.service.spec.ts test/team/uitest-run.controller.spec.ts > /tmp/tr-parkings/p5/task-a-a3-green.log 2>&1; echo "exit=$?"
```

Expected: `T5 处方已应用：7 个文件、15 处`；`exit=0`，`Test Suites: 7 passed, 7 total`、`Tests:       141 passed, 141 total`。

- [ ] **Step 11: 非空转证明——把两处委托的预算改成 -1，确认用例确实经委托在等**

```bash
cd "$W" && node /tmp/tr-parkings/p5/probe-t5.cjs "$W" apply
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/core/approval.spec.ts test/relay/crl.spec.ts > /tmp/tr-parkings/p5/task-a-a3-probe.log 2>&1; echo "exit=$?"
cd "$W" && node /tmp/tr-parkings/p5/probe-t5.cjs "$W" revert
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: `exit=1`，`Tests:       9 failed, 31 passed, 40 total`（预算 -1 的委托一经调用即超时——调用点走的是委托，不是别的东西）；撤探针后 `status` 恰 7 行 ` M`，都是本笔的 7 个 spec。

- [ ] **Step 12: lint**

```bash
cd "$W/apps/tianshu-server" && rtk proxy npm run lint > /tmp/tr-parkings/p5/task-a-a3-lint.log 2>&1; echo "exit=$?"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: `exit=0`；`status` 仍是那 7 行。

- [ ] **Step 13: 提交 A3**

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-server/test/relay/crl.spec.ts apps/tianshu-server/test/relay/relay-client-renew.spec.ts apps/tianshu-server/test/core/approval.spec.ts apps/tianshu-server/test/core/chat-resume-degrade.spec.ts apps/tianshu-server/test/core/run-chat-stream.spec.ts apps/tianshu-server/test/team/uitest-executor.service.spec.ts apps/tianshu-server/test/team/uitest-run.controller.spec.ts && /usr/bin/git -C "$W" commit -m "test(server): 七处本地轮询等待助手收敛到 support/wait-for——断言式委托 waitFor、谓词式委托 waitForAsync，调用点与超时预算不动（挂账清偿批 5 A3）"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: 提交后 `status` 为空。

改动内容（处方脚本产出的 diff）：

````diff
diff --git a/apps/tianshu-server/test/core/approval.spec.ts b/apps/tianshu-server/test/core/approval.spec.ts
index c6d1f5f8..a86eecfc 100644
--- a/apps/tianshu-server/test/core/approval.spec.ts
+++ b/apps/tianshu-server/test/core/approval.spec.ts
@@ -9,6 +9,7 @@ import {
   type ApprovalPendingMeta,
 } from 'src/core/tools/approval';
 import { approvalArgsDigest } from '@tianshu/core';
+import { waitFor } from '../support/wait-for';
 
 describe('ApprovalCoordinator 会话隔离作废', () => {
   it('voidAll(sessionId) 只作废该会话未决审批，他会的仍可决议', async () => {
@@ -263,21 +264,9 @@ describe('approvalResumeDirective（决议续跑指令）', () => {
   });
 });
 
-/** 微任务排空的轮询等待（fire-and-forget 落行/删行断言用） */
-async function waitForSpy(assert: () => void, timeoutMs = 1000): Promise<void> {
-  const start = Date.now();
-  for (;;) {
-    try {
-      assert();
-      return;
-    } catch (e) {
-      if (Date.now() - start > timeoutMs) {
-        throw e;
-      }
-      await new Promise((resolve) => setTimeout(resolve, 10));
-    }
-  }
-}
+/** 微任务排空的轮询等待（fire-and-forget 落行/删行断言用）：
+ *  实现单源在 support/wait-for 的 waitFor，这里只留预算差异（1s） */
+const waitForSpy = (assert: () => void): Promise<void> => waitFor(assert, 1000);
 
 describe('ApprovalCoordinator 落行摘要（审批消费批 Task 1，mirror 同构钉）', () => {
   it('request 落行带 argsDigest（context.args 经 @tianshu/core 单源摘要，硬编码锚）', async () => {
diff --git a/apps/tianshu-server/test/core/chat-resume-degrade.spec.ts b/apps/tianshu-server/test/core/chat-resume-degrade.spec.ts
index 12aae087..7eb1d63d 100644
--- a/apps/tianshu-server/test/core/chat-resume-degrade.spec.ts
+++ b/apps/tianshu-server/test/core/chat-resume-degrade.spec.ts
@@ -48,6 +48,7 @@ import {
   scriptedChatModel,
   type StepScript,
 } from '../helpers/scripted-chat-model';
+import { waitFor } from '../support/wait-for';
 
 // ---------- 夹具 ----------
 
@@ -369,18 +370,6 @@ describe('B. dormant preseed 面（drift 同构镜像的行为本地钉）', ()
   });
 });
 
-/** 微任务排空的轮询等待（fire-and-forget 落行/删行断言用；approval.spec 同构） */
-async function waitForSpy(assert: () => void, timeoutMs = 1000): Promise<void> {
-  const start = Date.now();
-  for (;;) {
-    try {
-      assert();
-      return;
-    } catch (e) {
-      if (Date.now() - start > timeoutMs) {
-        throw e;
-      }
-      await new Promise((resolve) => setTimeout(resolve, 10));
-    }
-  }
-}
+/** 微任务排空的轮询等待（fire-and-forget 落行/删行断言用；approval.spec 同构）：
+ *  实现单源在 support/wait-for 的 waitFor，这里只留预算差异（1s） */
+const waitForSpy = (assert: () => void): Promise<void> => waitFor(assert, 1000);
diff --git a/apps/tianshu-server/test/core/run-chat-stream.spec.ts b/apps/tianshu-server/test/core/run-chat-stream.spec.ts
index 489feb29..4fcebd0c 100644
--- a/apps/tianshu-server/test/core/run-chat-stream.spec.ts
+++ b/apps/tianshu-server/test/core/run-chat-stream.spec.ts
@@ -18,6 +18,7 @@ import type { ChatStreamChunk, ToolCallBlock } from '@tianshu/protocol';
 import type { AgentStreamOptions } from 'src/core/tools/tool-gate';
 import type { ToolDefinition } from 'src/core/tools/tool-definition';
 import { ApprovalCoordinator } from 'src/core/tools/approval';
+import { waitFor } from '../support/wait-for';
 
 const userHistory = [
   {
@@ -235,7 +236,7 @@ describe('runChatStream agent loop', () => {
     });
 
     // rm 未授权（兜底审批面剩余项）：execute 挂起等待审批
-    await waitFor(() => expect(approvals.pendingCount).toBe(1));
+    await waitFor(() => expect(approvals.pendingCount).toBe(1), 2000);
     const approvalChunk = chunks.find(
       (chunk) => chunk.type === 'approval-request',
     );
@@ -563,19 +564,3 @@ describe('runChatStream 工具终态判定（C1 批 Task 4：错误态唯一来
     expect(result.errorCode).toBeUndefined();
   });
 });
-
-/** jest 版 vi.waitFor：轮询断言直至超时（审批挂起等异步时点） */
-async function waitFor(assertion: () => void, timeoutMs = 2000): Promise<void> {
-  const startedAt = Date.now();
-  for (;;) {
-    try {
-      assertion();
-      return;
-    } catch (e) {
-      if (Date.now() - startedAt > timeoutMs) {
-        throw e;
-      }
-      await new Promise((resolve) => setTimeout(resolve, 20));
-    }
-  }
-}
diff --git a/apps/tianshu-server/test/relay/crl.spec.ts b/apps/tianshu-server/test/relay/crl.spec.ts
index d425bb98..b082113d 100644
--- a/apps/tianshu-server/test/relay/crl.spec.ts
+++ b/apps/tianshu-server/test/relay/crl.spec.ts
@@ -10,6 +10,7 @@ import {
   type AccessClaims,
 } from 'src/relay/jwt-eddsa';
 import { parseCliArgs, startRelay } from 'src/relay/relay-main';
+import { waitForAsync } from '../support/wait-for';
 
 /**
  * CRL 吊销名单拉取单测（多租户批 Task 6，spec §4.4）：
@@ -89,14 +90,12 @@ async function startStubAdmin(initialPayload: unknown): Promise<StubAdmin> {
 const sleep = (ms: number): Promise<void> =>
   new Promise((resolve) => setTimeout(resolve, ms));
 
-/** 轮询等待条件成立（真实定时器，10ms 步进） */
-async function waitFor(probe: () => boolean, timeoutMs = 3000): Promise<void> {
-  const deadline = Date.now() + timeoutMs;
-  while (!probe()) {
-    if (Date.now() > deadline) throw new Error('waitFor 超时：条件未满足');
-    await sleep(10);
-  }
-}
+/** 轮询等待条件成立（谓词为假即重试）：实现单源在 support/wait-for 的
+ *  waitForAsync，这里只留预算（3s）与超时文案 */
+const waitFor = (probe: () => boolean, timeoutMs = 3000): Promise<void> =>
+  waitForAsync(() => {
+    if (!probe()) throw new Error('waitFor 超时：条件未满足');
+  }, timeoutMs);
 
 describe('CrlStore（stub 控制平面）', () => {
   const LIST = { epoch: 1, revokedAk: ['ak1'], revokedTenant: ['t9'] };
diff --git a/apps/tianshu-server/test/relay/relay-client-renew.spec.ts b/apps/tianshu-server/test/relay/relay-client-renew.spec.ts
index b60da160..586fe3ea 100644
--- a/apps/tianshu-server/test/relay/relay-client-renew.spec.ts
+++ b/apps/tianshu-server/test/relay/relay-client-renew.spec.ts
@@ -6,6 +6,7 @@ import {
   type HeadlessRelayApp,
   type RelayAkCredentials,
 } from 'src/relay/relay-client';
+import { waitForAsync } from '../support/wait-for';
 
 /**
  * relay-client AK 凭证通道（Task 14，spec §5.4 消费侧）：
@@ -211,20 +212,13 @@ async function sleep(ms: number): Promise<void> {
   await new Promise((resolve) => setTimeout(resolve, ms));
 }
 
-/** 异步谓词轮询等待（默认 10s：CI 重负载帧链路可超 5s，文件级
- * jest.setTimeout(20s) 预算内） */
-async function waitFor(
-  predicate: () => boolean,
-  timeoutMs = 10_000,
-  stepMs = 20,
-): Promise<void> {
-  const deadline = Date.now() + timeoutMs;
-  for (;;) {
-    if (predicate()) return;
-    if (Date.now() > deadline) throw new Error('waitFor 超时');
-    await sleep(stepMs);
-  }
-}
+/** 同步谓词轮询等待（默认 10s：CI 重负载帧链路可超 5s，文件级
+ * jest.setTimeout(20s) 预算内）：实现单源在 support/wait-for 的 waitForAsync，
+ *  这里只留预算与超时文案 */
+const waitFor = (predicate: () => boolean, timeoutMs = 10_000): Promise<void> =>
+  waitForAsync(() => {
+    if (!predicate()) throw new Error('waitFor 超时');
+  }, timeoutMs);
 
 describe('relay-client AK 凭证通道', () => {
   let fetchMock: jest.SpyInstance;
diff --git a/apps/tianshu-server/test/team/uitest-executor.service.spec.ts b/apps/tianshu-server/test/team/uitest-executor.service.spec.ts
index 6982b3a5..a965107f 100644
--- a/apps/tianshu-server/test/team/uitest-executor.service.spec.ts
+++ b/apps/tianshu-server/test/team/uitest-executor.service.spec.ts
@@ -44,6 +44,7 @@ import type { VaultService } from 'src/modules/team/vault.service';
 import { VaultKeyMismatchError } from 'src/modules/team/vault.service';
 import type { PlaywrightPageLike } from '@tianshu/core';
 import { createTestDb, type TestDb } from '../support/test-db';
+import { waitForAsync } from '../support/wait-for';
 
 // —— fake browser page 替身（runner.test.ts / playwright-driver.test.ts 先例）——
 
@@ -152,19 +153,16 @@ function routeOf(
   >;
 }
 
-/** 轮询等待（真实 timers，队列循环/异步收尾无 fake-timer 干扰；25ms 节拍
- *  防 DB 断言轮询对引擎的突发压力） */
-async function waitFor(
+/** 轮询等待（谓词可异步、为假即重试；真实 timers，队列循环/异步收尾无
+ *  fake-timer 干扰）：实现单源在 support/wait-for 的 waitForAsync，这里只留
+ *  预算（3s）与超时文案 */
+const waitFor = (
   assertion: () => boolean | Promise<boolean>,
   timeoutMs = 3000,
-): Promise<void> {
-  const start = Date.now();
-  for (;;) {
-    if (await assertion()) return;
-    if (Date.now() - start > timeoutMs) throw new Error('waitFor 超时');
-    await new Promise((resolve) => setTimeout(resolve, 25));
-  }
-}
+): Promise<void> =>
+  waitForAsync(async () => {
+    if (!(await assertion())) throw new Error('waitFor 超时');
+  }, timeoutMs);
 
 /** 黑底合成 png + 左上角 bw×bh 白色实心块（视觉用例基线/实际图，与
  *  core runner.test.ts 同口径） */
diff --git a/apps/tianshu-server/test/team/uitest-run.controller.spec.ts b/apps/tianshu-server/test/team/uitest-run.controller.spec.ts
index 32a72444..afcd3fad 100644
--- a/apps/tianshu-server/test/team/uitest-run.controller.spec.ts
+++ b/apps/tianshu-server/test/team/uitest-run.controller.spec.ts
@@ -39,19 +39,18 @@ import { LoggerFactory } from 'src/commons/log/logger-factory';
 import { createTestDb, type TestDb } from '../support/test-db';
 import { createTeamTestApp } from './team-test-app';
 import { asApiBody } from '../helpers/api-body';
+import { waitForAsync } from '../support/wait-for';
 
-/** 轮询等待（schedule-run-now 背景批收尾无同步完成面——run 行终态轮询） */
-async function waitFor(
+/** 轮询等待（schedule-run-now 背景批收尾无同步完成面——run 行终态轮询；
+ *  谓词可异步、为假即重试）：实现单源在 support/wait-for 的 waitForAsync，
+ *  这里只留预算（5s）与超时文案 */
+const waitFor = (
   assertion: () => boolean | Promise<boolean>,
   timeoutMs = 5000,
-): Promise<void> {
-  const start = Date.now();
-  for (;;) {
-    if (await assertion()) return;
-    if (Date.now() - start > timeoutMs) throw new Error('waitFor 超时');
-    await new Promise((resolve) => setTimeout(resolve, 25));
-  }
-}
+): Promise<void> =>
+  waitForAsync(async () => {
+    if (!(await assertion())) throw new Error('waitFor 超时');
+  }, timeoutMs);
 
 describe('UitestRunController（四期三线 server 执行 spec 2026-11-29）', () => {
   let db: TestDb;
````

---

## Task B: 桌面——relay 抓帧 E2E 纳入类型门、两条浏览器冒烟与系统代理解耦（两笔提交）

**Files:**
- Modify: `apps/tianshu-desktop/tsconfig.e2e.json`
- Modify: `apps/tianshu-desktop/tests/ai/console/e2e-relay-e2e.ts`
- Create: `apps/tianshu-desktop/tests/lib/browser-direct-proxy.mjs`
- Modify: `apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`

**Interfaces:**
- Consumes: `setServerFaceDeps(next: ServerFaceDeps)`（`electron/domains/face/deps.ts`，签名不变）；`tests/lib/paths.ts` 导出的 `MIRROR_ROOT`；playwright-core 的 `chromium.launch(options)`。
- Produces: `tests/lib/browser-direct-proxy.mjs`——被 import 即给**当前进程**从 cwd 解析到的 playwright-core 的 `chromium.launch` 追加 `--proxy-server=direct://`（幂等；同一进程预载两次只打一次补丁）。只有两条冒烟加载它，产品代码不加载。

### B1: relay 抓帧 E2E 纳入 `tsconfig.e2e.json`（`fix-t3.cjs`）

`tests/ai/console/e2e-relay-e2e.ts`（批 4 复活的 relay 四链路抓帧 E2E）不在任何 tsc 门内——按 e2e 门同款选项编译报 5 处既有类型错，全是被控面替身（`makeFaceDeps`）与接口脱节：抓帧 `role` 的类型声明不含 `null`（上游帧先到时运行时确实是 `null`）；`querySessions` 替身回 `SessionRecord[]`（接口要 `SessionQueryPage`）；chat 替身只有 3/18 个成员；approvals 替身的属性名停在旧名 `respond`（现为 `respondRemember` / `listRestored`——接口改名后无人发现）；providers 替身只有 1/5 个成员。TS 对对象字面量的诊断是逐层揭示的，全量补齐要给 25 个顶层成员里没给的面都补 no-op（上百行），接口每扩一次面这条 E2E 就红一次。本笔：include 并入该文件；替身改「部分替身」写法（`FaceDepsStandIn`——已给的成员照接口检查形状，装配处一处断言），修三处（`role` 加 `| null`、`querySessions` 补两个键、`respond` 改 `respondRemember`）；chat / providers 替身保持原样。

- [ ] **Step 1: 只加 include，确认类型门先红**

```bash
cd "$W" && node /tmp/tr-parkings/p5/prescription/fix-t3.cjs "$W" --only=config
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/tsc -p tsconfig.e2e.json --noEmit > /tmp/tr-parkings/p5/task-b-b1-red.log 2>&1; echo "exit=$?"
```

Expected: `T3 处方已应用（config）：1 个文件、2 处`；`exit=2`，日志恰 5 行 `error TS`——`(219,29) TS2322`、`(372,13) TS2322`、`(397,5) TS2740`、`(404,18) TS2353`、`(405,5) TS2739`，全在 `tests/ai/console/e2e-relay-e2e.ts`。

- [ ] **Step 2: 清类型债，确认转绿**

```bash
cd "$W" && node /tmp/tr-parkings/p5/prescription/fix-t3.cjs "$W" --only=fixes
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/tsc -p tsconfig.e2e.json --noEmit > /tmp/tr-parkings/p5/task-b-b1-green.log 2>&1; echo "exit=$?"
```

Expected: `T3 处方已应用（fixes）：1 个文件、6 处`；`exit=0`，日志为空。

- [ ] **Step 3: 可红性——把 `respondRemember` 改回旧名，确认类型门看得见**

```bash
cd "$W" && node /tmp/tr-parkings/p5/probe-t3.cjs "$W" apply
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/tsc -p tsconfig.e2e.json --noEmit > /tmp/tr-parkings/p5/task-b-b1-probe.log 2>&1; echo "exit=$?"
cd "$W" && node /tmp/tr-parkings/p5/probe-t3.cjs "$W" revert
```

Expected: `exit=2`，日志恰一行 `tests/ai/console/e2e-relay-e2e.ts(416,18): error TS2353: Object literal may only specify known properties, and 'respond' does not exist in type 'Partial<ServerFaceApprovals>'.`。

- [ ] **Step 4: relay 抓帧 E2E、eslint、typecheck**

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run --config vitest.relay-e2e.config.ts > /tmp/tr-parkings/p5/task-b-b1-relay-e2e.log 2>&1; echo "exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/eslint tests/ai/console/e2e-relay-e2e.ts > /tmp/tr-parkings/p5/task-b-b1-eslint.log 2>&1; echo "exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-parkings/p5/task-b-b1-typecheck.log 2>&1; echo "exit=$?"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: relay E2E `exit=0`，`Tests  10 passed (10)`（约 12 秒；它从 `apps/tianshu-server` 的构建产物里起真 relay 子进程——工作树里已经建好，日志若报找不到 relay 模块，停手上报，不要自己去构建）；eslint `exit=0` 且日志为空；typecheck（三段 tsc，一两分钟）`exit=0`；`status` 恰两行——` M apps/tianshu-desktop/tests/ai/console/e2e-relay-e2e.ts`、` M apps/tianshu-desktop/tsconfig.e2e.json`。

- [ ] **Step 5: 提交 B1**

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-desktop/tsconfig.e2e.json apps/tianshu-desktop/tests/ai/console/e2e-relay-e2e.ts && /usr/bin/git -C "$W" commit -m "test(desktop): relay 抓帧 E2E 纳入 tsconfig.e2e.json 类型门——被控面替身改「部分替身」写法、抓帧 role 类型贴合运行时、approvals 替身跟上 respondRemember 改名（挂账清偿批 5 B1）"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: 提交后 `status` 为空。

改动内容（处方脚本产出的 diff）：

````diff
diff --git a/apps/tianshu-desktop/tests/ai/console/e2e-relay-e2e.ts b/apps/tianshu-desktop/tests/ai/console/e2e-relay-e2e.ts
index 35aec501..51048dd5 100644
--- a/apps/tianshu-desktop/tests/ai/console/e2e-relay-e2e.ts
+++ b/apps/tianshu-desktop/tests/ai/console/e2e-relay-e2e.ts
@@ -116,7 +116,10 @@ import {
   type FaceE2eMode,
   type ServerFaceConfig,
 } from "../../../electron/domains/face/server-face";
-import { setServerFaceDeps } from "../../../electron/domains/face/deps";
+import {
+  setServerFaceDeps,
+  type ServerFaceDeps,
+} from "../../../electron/domains/face/deps";
 import {
   startRelayClient,
   stopRelayClient,
@@ -148,7 +151,7 @@ const NO_RECONNECT_WATCH_MS = 1_600;
 type TapDirection = "toRelay" | "fromRelay";
 interface TapFrame {
   /** 发帧侧的 relay 角色（server=被控端腿 / client=控制端腿） */
-  role: "server" | "client" | "?";
+  role: "server" | "client" | "?" | null;
   dir: TapDirection;
   text: string;
 }
@@ -354,8 +357,15 @@ async function stopRealRelay(child: ChildProcess): Promise<void> {
 /** 链路内可变的会话数据源（session/query 数据面） */
 const sessionStore: SessionRecord[] = [];
 
+/** 只装配本 E2E 消费的数据面（session/query 与 info）：已给的成员按被控面接口
+ *  检查形状（改名 / 返回类型过期时 E2E 类型门会红），未给的面本 E2E 不会
+ *  触达——触达即 `undefined is not a function` 直接红 */
+type FaceDepsStandIn = {
+  [K in keyof ServerFaceDeps]?: Partial<ServerFaceDeps[K]>;
+};
+
 function makeFaceDeps(): void {
-  setServerFaceDeps({
+  const standIn: FaceDepsStandIn = {
     sessions: {
       async getSession() {
         return null;
@@ -382,7 +392,9 @@ function makeFaceDeps(): void {
         return {
           page,
           pageSize,
-          records: matched.slice((page - 1) * pageSize, page * pageSize),
+          records: matched
+            .slice((page - 1) * pageSize, page * pageSize)
+            .map((row) => ({ ...row, unreadCount: 0, lastMessage: null })),
           total: matched.length,
         };
       },
@@ -401,7 +413,9 @@ function makeFaceDeps(): void {
     },
     resolveUserId: async () => 7,
     resolveDefaultWorkspaceId: async () => 3,
-    approvals: { respond: () => false },
+    approvals: {
+      respondRemember: async () => ({ hit: false, remembered: false }),
+    },
     providers: { listBundle: async () => ({ providers: [], models: [] }) },
     images: { readImage: async () => null },
     info: async () => ({
@@ -411,7 +425,8 @@ function makeFaceDeps(): void {
       capabilities: ["chat", "provider"],
       username: "测试用户",
     }),
-  });
+  };
+  setServerFaceDeps(standIn as ServerFaceDeps);
 }
 
 const faceConfig = (e2e: FaceE2eMode): ServerFaceConfig => ({
diff --git a/apps/tianshu-desktop/tsconfig.e2e.json b/apps/tianshu-desktop/tsconfig.e2e.json
index b5a59cb2..b0f69337 100644
--- a/apps/tianshu-desktop/tsconfig.e2e.json
+++ b/apps/tianshu-desktop/tsconfig.e2e.json
@@ -7,6 +7,9 @@
   // typecheck 第三段；编译器选项整体继承根配置（含 @tianshu/* paths
   // 别名），import 链拉进的主仓代码由根 typecheck 兜底，这里只保证
   // E2E 脚本自身类型零债。
+  // 2026-12-21 挂账清偿批 5 起并入第三个入口：relay 四链路抓帧
+  // e2e-relay-e2e.ts（跑在 vitest 里，此前不在任何 tsc 门内——被控面测试
+  // 替身的形状随接口扩面悄悄过期）。
   // include 额外带 src-react/**/*.d.ts：import 链会拉进
   // src-react/lib/ipc.ts，其 window.ipcRenderer 依赖 vite-env.d.ts
   // 环境声明（根 include 专门登记了该 glob，extends 不继承 include
@@ -15,6 +18,7 @@
   "include": [
     "tests/ai/uitest/e2e-uitest-smoke.ts",
     "tests/ai/console/e2e-smoke.ts",
+    "tests/ai/console/e2e-relay-e2e.ts",
     "src-react/**/*.d.ts"
   ]
 }
````

### B2: 两条浏览器冒烟与系统代理解耦（`fix-t4.cjs`）

两条冒烟里 chromium 的启动参数是产品代码写死的，没有代理相关的口子，浏览器跟随系统代理。系统代理是一条取不回来的 PAC 时，Chromium 处理首个请求（哪怕目标是 127.0.0.1）前先取 PAC，取回超时 30 秒恰等于 uitest 的步骤预算——每个新起的浏览器首步必超时。批 4 起每次验证都靠仓外垫片（`NODE_OPTIONS=--require …/no-pac-shim.cjs`，台账 P3-38 (15) 测试侧）。本笔把垫片收进仓内、只挂在测试侧、零产品代码改动：

- `tests/lib/browser-direct-proxy.mjs`：给 `chromium.launch` 追加 `--proxy-server=direct://`。按进程 cwd 解析 playwright-core（落在被测代码同一棵 node_modules 树，补丁才打在同一个模块实例上）。
- uitest 冒烟（`test:e2e:uitest`）：`main()` 里在首次 `import("playwright-core")` 之前动态 import 垫片——4 个浏览器启动位（含产品闭包 `electron/domains/ai/uitest/uitest-ipc.ts` 的那一个）全在同一进程、同一模块实例，打一处全覆盖。
- 服务端冒烟（`test:e2e:server`）：浏览器在无头端子进程里起，给两处子进程的 argv 加 `--import <垫片的 file URL>`（Windows 上裸盘符路径会被当成 `c:` 协议）。relay 子进程与 build 不带。

前提与边界：两条冒烟的浏览器只访问 127.0.0.1，直连与 CI 的无代理环境等价；服务端子进程跑的是 `nest build` 的 tsc 产物、`playwright-core` 是外部 require（`build:bundle` 会把它内联——垫片对那种产物不生效，E2E 不跑 bundle）。

- [ ] **Step 6: 先红——修前原样跑 uitest 冒烟，取「首步必超时」的环境证据**

```bash
bash /tmp/tr-parkings/p5/take-red-evidence.sh "$W" /tmp/tr-parkings/p5/task-b-b2-before 90
```

Expected（约 40 秒）：`冒烟进程自行结束（第 30–40 秒）`、`红证据=取到（首步步骤超时 30000ms）`，末尾一行 `[uitest-e2e] 未预期异常： Error: 路径A 全绿重放: status=failed…[0,"failed","步骤超时（30000ms）"]…`——浏览器 launch 通过、首步等到 30 秒预算耗尽。若打印 `红证据=未取到`（本机系统代理此刻可达了），停手上报：修后转绿证明不了垫片有效。

- [ ] **Step 7: 应用处方**

```bash
cd "$W" && node /tmp/tr-parkings/p5/prescription/fix-t4.cjs "$W"
```

Expected: `T4 处方已应用（全部）：3 个文件、6 处`。

- [ ] **Step 8: uitest 冒烟原样跑（不带任何仓外垫片）**

```bash
bash /tmp/tr-parkings/p5/run-e2e-uitest-p5.sh "$W" task-b-b2
```

Expected（约 4–5 分钟，Bash 工具超时设 600000 毫秒）：首行含 `NODE_OPTIONS=[未设]`；`e2e-uitest exit=0`；`PASS=61 FAIL=0 SKIP=0`。

- [ ] **Step 9: 服务端冒烟原样跑（带它既有的两项环境前提，不带仓外垫片）**

```bash
bash /tmp/tr-parkings/p5/run-e2e-server-p5.sh task-b-b2 "$W"
```

Expected（约 1–2 分钟，含构建 tianshu-server）：`NODE_OPTIONS=[未设] UITEST_BROWSER_PATH=已带`；`e2e-server exit=0`；`PASS 行=64 FAIL 行=0`。脚本自带桩模型与 `E2E_MODEL_*`。不带 `UITEST_BROWSER_PATH` 时无头端会在临时数据根下首用下载浏览器（约 192 MiB），下载超时与轮询窗同为 120 秒，两条链的 ⑥ 批必红——这是冒烟头注释里早就写明的既有前提，不是本笔要解决的问题。

- [ ] **Step 10: eslint、E2E 类型门、模块图守卫**

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/eslint tests/lib/browser-direct-proxy.mjs tests/ai/console/e2e-smoke.ts tests/ai/uitest/e2e-uitest-smoke.ts > /tmp/tr-parkings/p5/task-b-b2-eslint.log 2>&1; echo "exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/tsc -p tsconfig.e2e.json --noEmit > /tmp/tr-parkings/p5/task-b-b2-tsc.log 2>&1; echo "exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p5/task-b-b2-guard.log 2>&1; echo "exit=$?"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: eslint `exit=0` 且日志为空；tsc `exit=0` 且日志为空；守卫 `exit=0`，`Tests  10 passed (10)`；`status` 恰三行——` M apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`、` M apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`、`?? apps/tianshu-desktop/tests/lib/browser-direct-proxy.mjs`。

- [ ] **Step 11: 提交 B2**

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-desktop/tests/lib/browser-direct-proxy.mjs apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts && /usr/bin/git -C "$W" commit -m "test(desktop): 两条浏览器冒烟与系统代理解耦——仓内 ESM 垫片给 chromium.launch 追加 --proxy-server=direct://（uitest 链进程内预载、server 链无头端子进程 --import）（挂账清偿批 5 B2）"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: 提交后 `status` 为空。

改动内容（处方脚本产出的 diff）：

````diff
diff --git a/apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts b/apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts
index 63fb2640..a2b643ac 100644
--- a/apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts
+++ b/apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts
@@ -105,6 +105,10 @@
  *   同为 120 秒量级，慢网络下必红；指向已缓存的二进制可避开下载。聊天
  *   冒烟的模型来源须 E2E_MODEL_* 全配——回退读 mirror dev 库那条路，
  *   服务端打不开库里的模型密钥（上「真实模型」段的回退档本机不可用）
+ * - 两条链的浏览器只访问 127.0.0.1：无头端子进程经 --import 预载
+ *   tests/lib/browser-direct-proxy.mjs 直连、不随系统代理解析——系统代理是
+ *   取不回来的 PAC 时，Chromium 首个请求要等 PAC 取回超时 30 秒，⑥ 批
+ *   runList 必红
  * - 脚本开头会构建 tianshu-server（TIANSHU_E2E_SKIP_BUILD=1 可跳过）——
  *   dist/src 的 mtime 晚于 openapi.json，其后要再跑服务端 jest 须先
  *   node scripts/export-openapi.mjs，否则被 pretest 新鲜度闸（按 mtime
@@ -124,6 +128,7 @@ import fs from "node:fs";
 import http from "node:http";
 import os from "node:os";
 import path from "node:path";
+import { pathToFileURL } from "node:url";
 import { DatabaseSync } from "node:sqlite";
 import { setTimeout as delay } from "node:timers/promises";
 import { ENDPOINTS } from "@tianshu/protocol";
@@ -170,6 +175,23 @@ const RELAY_ENTRY = path.join(
   "relay",
   "relay-main.js",
 );
+/** 无头端子进程的预载参数：子进程里起的测试浏览器直连、不随系统代理解析
+ *  （见 tests/lib/browser-direct-proxy.mjs）——relay 子进程与 build 不带。
+ *  --import 按 ESM 解析规则取模块，给 file URL（Windows 上裸盘符路径会被
+ *  当成 c: 协议拒掉） */
+const SERVER_PRELOAD_ARGS = [
+  "--import",
+  pathToFileURL(
+    path.join(
+      MIRROR_ROOT,
+      "apps",
+      "tianshu-desktop",
+      "tests",
+      "lib",
+      "browser-direct-proxy.mjs",
+    ),
+  ).href,
+];
 
 const PROVIDER_NAME = "e2e-smoke";
 const SEND_PROMPT = "请只回复 pong";
@@ -3209,7 +3231,7 @@ async function runDirect(
     );
     const spawned = await spawnScan(
       process.execPath,
-      [SERVER_ENTRY],
+      [...SERVER_PRELOAD_ARGS, SERVER_ENTRY],
       /^TIANSHU_HANDSHAKE /,
       {
         NODE_ENV: "e2e",
@@ -3319,7 +3341,7 @@ async function runRelay(
     );
     const server = await spawnScan(
       process.execPath,
-      [SERVER_ENTRY],
+      [...SERVER_PRELOAD_ARGS, SERVER_ENTRY],
       /^TIANSHU_HANDSHAKE /,
       {
         NODE_ENV: "e2e",
diff --git a/apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts b/apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
index 56c16621..fe5691ff 100644
--- a/apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
+++ b/apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
@@ -333,6 +333,12 @@
  * 树）经 junction 复用同一缓存目录，免二次下载。source 三态（downloaded/
  * cached/channel）皆 PASS，输出注明实际 source。无浏览器环境（下载失败
  * 且系统无 Edge，如 CI 无网）→ 打印 SKIP 退出 0，不阻塞常规测试。
+ *
+ * 浏览器直连：本冒烟的四个浏览器启动位（含产品闭包 uitest-ipc.ts 的那个）
+ * 全在本进程，入口处 import tests/lib/browser-direct-proxy.mjs 给
+ * chromium.launch 追加 --proxy-server=direct://——被测页只在 127.0.0.1，
+ * 不随系统代理解析（系统代理是取不回来的 PAC 时，Chromium 首个请求要等
+ * PAC 取回超时 30 秒，恰等于步骤预算，各路径首步必红）。
  */
 import { spawnSync } from "node:child_process";
 import { deepStrictEqual } from "node:assert";
@@ -8642,6 +8648,14 @@ async function main(): Promise<number> {
   redirectNativeSqliteResolution();
   await ensureHooksInstalled(hooksDir);
 
+  // 浏览器直连、不随系统代理解析（见文件头「浏览器直连」）——须先于任何
+  // chromium.launch；补丁打在 chromium.launch 实例属性上，之后 import 到的
+  // chromium（含产品闭包里的）是同一实例
+  await import(
+    pathToFileURL(
+      path.join(DESKTOP_ROOT, "tests", "lib", "browser-direct-proxy.mjs"),
+    ).href
+  );
   const { chromium } = await import("playwright-core");
   const { UitestHost } =
     await import("../../../electron/domains/ai/uitest/uitest-browser.ts");
diff --git a/apps/tianshu-desktop/tests/lib/browser-direct-proxy.mjs b/apps/tianshu-desktop/tests/lib/browser-direct-proxy.mjs
new file mode 100644
index 00000000..49dbd052
--- /dev/null
+++ b/apps/tianshu-desktop/tests/lib/browser-direct-proxy.mjs
@@ -0,0 +1,48 @@
+// E2E 冒烟专用预载：让 playwright-core 起的测试浏览器直连
+// （`--proxy-server=direct://`），不随系统代理解析。
+//
+// 为什么需要：两条浏览器冒烟（npm run test:e2e:server / test:e2e:uitest）的
+// 被测页只在 127.0.0.1，但浏览器缺省跟随系统代理——系统代理是一条 PAC 且
+// PAC 取不回来时，Chromium 处理首个请求（含 loopback：隐式绕过要等代理解析
+// 完成才生效）前要等 PAC 取回超时 30 秒，恰等于 uitest 的步骤预算，首步必红。
+// 浏览器的启动参数是产品代码写死的（没有注入口），所以给 chromium.launch
+// 追加直连参数。两条链的接法：
+//   - test:e2e:uitest：冒烟进程入口 import 本文件——四个浏览器启动位（含
+//     产品闭包 uitest-ipc.ts 的那个）全在同一进程、同一个 playwright-core 实例
+//   - test:e2e:server：无头端子进程的 argv 加 --import <本文件>——浏览器在
+//     子进程里起
+//
+// playwright-core 按进程 cwd 解析：与被测代码的解析起点同一棵 node_modules
+// 树，补丁才落在同一个模块实例上（两条链的 cwd 都是被测端的应用目录）。
+// 前提：被测代码经外部 require 加载 playwright-core（nest build 的 tsc 产物
+// 满足；build:bundle 会把它内联，垫片对那种产物不生效）。
+import { createRequire } from "node:module";
+import path from "node:path";
+
+let chromium;
+try {
+  ({ chromium } = createRequire(path.join(process.cwd(), "package.json"))(
+    "playwright-core",
+  ));
+} catch (error) {
+  throw new Error(
+    `[browser-direct-proxy] 按 cwd（${process.cwd()}）解析 playwright-core 失败：${error.message}`,
+    { cause: error },
+  );
+}
+if (!chromium || typeof chromium.launch !== "function") {
+  throw new Error(
+    "[browser-direct-proxy] 解析到的 playwright-core 没有 chromium.launch",
+  );
+}
+// 幂等：同一进程被预载两次时只打一次补丁
+if (!chromium.launch.__browserDirectProxy) {
+  const launch = chromium.launch.bind(chromium);
+  const directLaunch = (options = {}) =>
+    launch({
+      ...options,
+      args: [...(options.args ?? []), "--proxy-server=direct://"],
+    });
+  Object.defineProperty(directLaunch, "__browserDirectProxy", { value: true });
+  chromium.launch = directLaunch;
+}
````

---

## Task C: core——删除 `HookOutcome.denied` 与死转发（一笔提交）

**Files:**
- Modify: `packages/tianshu-core/src/session-transcript/records.ts`
- Modify: `packages/tianshu-core/src/hooks/config.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts`（只有注释）

**Interfaces:**
- Consumes: 无。
- Produces: `HookOutcome`（会话记录行协议里 hook 行的运行结果）从七值变六值 `"success" | "blocked" | "error" | "timeout" | "aborted" | "invalidOutput"`；`@tianshu/core/hooks` 子路径不再导出 `HookOutcome`（全仓无人从那里 import）。

### C1: 删成员、删死转发、订正注释（`fix-t7.cjs`）

`HookOutcome.denied` 零生产者且从未有过：唯一写入点 `packages/tianshu-core/src/hooks/host.ts` 以六值的 `HookRunOutcome` 赋给这个字段，类型上不可达；`git log -S 'outcome: "denied"'` 全史零命中。TR 批 1 建行协议时预埋，HK 批 2 把「拒绝」语义放进了 `decision` + `outcome: blocked | success`（台账 P3-39 (20)）。没有消费者、死分支、i18n key 或测试随删（词表本就六键）；`@tianshu/protocol`、服务端 SDK / openapi、移动端都不暴露它。顺带两处：桌面 `hooks.api.ts` 的注释写「七值联合」（删成员后过时）；`packages/tianshu-core/src/hooks/config.ts` 对 `HookOutcome` 的转发全仓无人 import。服务端经 dist 消费 core 类型，改完要重建。

- [ ] **Step 1: 现状证据——成员只有定义处、历史上从未被产出**

```bash
cd "$W" && /usr/bin/grep -rn '"denied"' packages/tianshu-core/src/session-transcript packages/tianshu-core/src/hooks
cd "$W" && /usr/bin/git -C "$W" log --oneline -S 'outcome: "denied"' | wc -l
```

Expected: 第一条恰一行 `packages/tianshu-core/src/session-transcript/records.ts:33:  | "denied"`；第二条 `0`。

- [ ] **Step 2: 探针基线——`denied` 还在联合里时探针编译得过**

```bash
cd "$W" && node /tmp/tr-parkings/p5/probe-t7.cjs "$W" apply
cd "$W" && rtk proxy node node_modules/.bin/tsc -p packages/tianshu-core --noEmit > /tmp/tr-parkings/p5/task-c-probe-before.log 2>&1; echo "exit=$?"
cd "$W" && node /tmp/tr-parkings/p5/probe-t7.cjs "$W" revert
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: `exit=0` 且日志为空；撤探针后 `status` 为空。

- [ ] **Step 3: 应用处方**

```bash
cd "$W" && node /tmp/tr-parkings/p5/prescription/fix-t7.cjs "$W"
```

Expected: `T7 处方已应用：3 个文件、4 处`。

- [ ] **Step 4: 可红性——同一探针，删成员后必红**

```bash
cd "$W" && node /tmp/tr-parkings/p5/probe-t7.cjs "$W" apply
cd "$W" && rtk proxy node node_modules/.bin/tsc -p packages/tianshu-core --noEmit > /tmp/tr-parkings/p5/task-c-probe-after.log 2>&1; echo "exit=$?"
cd "$W" && node /tmp/tr-parkings/p5/probe-t7.cjs "$W" revert
cd "$W" && rtk proxy node node_modules/.bin/tsc -p packages/tianshu-core --noEmit > /tmp/tr-parkings/p5/task-c-green.log 2>&1; echo "exit=$?"
```

Expected: 探针在时 `exit=2`，日志恰一行 `packages/tianshu-core/src/session-transcript/records.ts(35,14): error TS2322: Type '"denied"' is not assignable to type 'HookOutcome'.`；撤探针后 `exit=0` 且日志为空。

- [ ] **Step 5: eslint、packages 单测、重建 core dist、typecheck、服务端构建**

```bash
cd "$W" && rtk proxy node node_modules/.bin/eslint packages/tianshu-core/src/session-transcript/records.ts packages/tianshu-core/src/hooks/config.ts > /tmp/tr-parkings/p5/task-c-core-eslint.log 2>&1; echo "exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/eslint src-react/domains/ai/hooks/api/hooks.api.ts > /tmp/tr-parkings/p5/task-c-desktop-eslint.log 2>&1; echo "exit=$?"
cd "$W" && rtk proxy npm run test:packages > /tmp/tr-parkings/p5/task-c-packages.log 2>&1; echo "exit=$?"
cd "$W" && rtk proxy npm --prefix packages/tianshu-core run build > /tmp/tr-parkings/p5/task-c-build-core.log 2>&1; echo "exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-parkings/p5/task-c-typecheck.log 2>&1; echo "exit=$?"
cd "$W/apps/tianshu-server" && rtk proxy npm run build > /tmp/tr-parkings/p5/task-c-server-build.log 2>&1; echo "exit=$?"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: 两个 eslint 都是 `exit=0` 且日志为空；packages `exit=0`，`Test Files  60 passed (60)`、`Tests  1059 passed (1059)`；build-core `exit=0`；桌面 typecheck `exit=0`；服务端构建（`nest build`，对重建后的 core dist 做一次全量类型检查）`exit=0`；`status` 恰三行——` M apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts`、` M packages/tianshu-core/src/hooks/config.ts`、` M packages/tianshu-core/src/session-transcript/records.ts`。

- [ ] **Step 6: 提交 C1**

```bash
cd "$W" && /usr/bin/git -C "$W" add packages/tianshu-core/src/session-transcript/records.ts packages/tianshu-core/src/hooks/config.ts apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts && /usr/bin/git -C "$W" commit -m "refactor(core): 删除 HookOutcome.denied（批 1 预埋、从未产出）与 hooks/config 的死转发，hooks.api 注释口径订正为六值（挂账清偿批 5 C1）"
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

Expected: 提交后 `status` 为空。

改动内容（处方脚本产出的 diff）：

````diff
diff --git a/apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts b/apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts
index 06bc790e..f1415115 100644
--- a/apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts
+++ b/apps/tianshu-desktop/src-react/domains/ai/hooks/api/hooks.api.ts
@@ -16,7 +16,7 @@ import {
 export type HookScope = "user" | "workspace" | "workspaceLocal";
 export type HookApproval = "pending" | "approved" | "rejected";
 /** 运行结果六值（与 core 的 HookRunOutcome 对齐——core 的 HookOutcome 是
- *  会话记录里的七值联合，同名不同义，修复轮 1 审阅 Mi-9 改名） */
+ *  会话记录里的六值联合，同名不同义，修复轮 1 审阅 Mi-9 改名） */
 export type HookRunOutcome =
   "success" | "blocked" | "error" | "timeout" | "aborted" | "invalidOutput";
 
diff --git a/packages/tianshu-core/src/hooks/config.ts b/packages/tianshu-core/src/hooks/config.ts
index a147a941..dd40cc2d 100644
--- a/packages/tianshu-core/src/hooks/config.ts
+++ b/packages/tianshu-core/src/hooks/config.ts
@@ -5,14 +5,14 @@
  * 文件整体不生效，其余文件照常。
  */
 import { createHash } from "node:crypto";
-import type { HookOutcome, HookScope } from "../session-transcript/records";
+import type { HookScope } from "../session-transcript/records";
 import {
   hookEventMeta,
   type HookEventMeta,
   type HookEventName,
 } from "./events";
 
-export type { HookOutcome, HookScope };
+export type { HookScope };
 
 export type HookType = "command" | "http";
 
diff --git a/packages/tianshu-core/src/session-transcript/records.ts b/packages/tianshu-core/src/session-transcript/records.ts
index 0172800f..1dc42d4c 100644
--- a/packages/tianshu-core/src/session-transcript/records.ts
+++ b/packages/tianshu-core/src/session-transcript/records.ts
@@ -27,14 +27,10 @@ export type TurnKind =
 export type TurnStatus = "completed" | "aborted" | "error" | "interrupted";
 export type SubagentStatus = "done" | "error" | "aborted";
 export type HookScope = "user" | "workspace" | "workspaceLocal";
+/** hook 行的运行结果（六值；「拒绝」语义走 decision + blocked / success，
+ *  没有单独的 denied——批 1 预埋过，从未被产出，2026-12-21 删除） */
 export type HookOutcome =
-  | "success"
-  | "blocked"
-  | "denied"
-  | "error"
-  | "timeout"
-  | "aborted"
-  | "invalidOutput";
+  "success" | "blocked" | "error" | "timeout" | "aborted" | "invalidOutput";
 
 /** 公共信封（每一行） */
 export interface TranscriptEnvelope {
````

---

## 不在本批（裁定，记入台账）

- **导入携带 `modelId`（台账 P3-38 (8)）**：关闭为「已评估、不做」。记录协议本就有 `modelId`，丢在导入解析；但 `model.id` 是库本地自增代理键，跨数据根导入时同 id 很容易落在本人的另一个模型上——仿 `assistantId` 的归属校验挡不住，消息会被标成另一个模型（留痕面上错误信息比缺失信息更糟）。正确做法要在记录里带模型身份并按身份重映射，属协议扩展（新特性）。
- **产品侧给用例浏览器一个代理口子（台账 P3-38 (15) 产品侧）**：维持归人。
- **浏览器首用下载慢网络必红（台账 P3-38 (14) 前半）**：再评估后仍不做。服务端冒烟在本机靠脚本驱动（桩模型 + `E2E_MODEL_*` + `UITEST_BROWSER_PATH`），自动探测 Playwright 缓存只能去掉三项前提里的一项。
- **三条 E2E 接入 CI**：维持归人（不改 `.github/`）。
- **桌面 `electron/domains/face/relay-client.ts` 的空 error handler**：不随 A1 改——undici WebSocket 的 error 事件不带原因。
- **`relay-main.ts` 的两处空 error handler**：公共中继对不可信入站连接的面，日志面克制是有意的。
- **零 hook 配置下每回合的毫秒级评估开销、Stop 评估期间的「评估中」提示、各处纯结构重构**：不是欠账或没有缺陷驱动，不动。

## 收尾验证（三个任务都提交后，由控制器执行——不在任何任务的提交内）

- 验证矩阵（批 4 的 18 步口径）：packages 构建 + 单测、桌面单测 + typecheck + lint、服务端 lint + 构建 + bundle + openapi 重导出 + jest、漂移巡检、reach、服务端 E2E 冒烟、uitest E2E 冒烟（**两条浏览器冒烟此后不带仓外垫片**）、relay 抓帧 E2E、UI 冒烟 E2E；逐行看全部 `exit=`。
- 服务端与桌面两套整套满负载复跑。
- 收官文档：台账销账与观察入册、spec §5.13 裁定表、计划执行记录；`--ff-only` 合并本地 main（不推送）。
