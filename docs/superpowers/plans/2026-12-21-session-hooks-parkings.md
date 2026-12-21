# 会话记录 / Hook 战线挂账清偿批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清偿 TR / HK 三批收官后留在复杂度台账里的「现在就能做、风险低」的挂账——两条既有 flaky、服务端 twin spec 缺口、几处小重复与超长函数、`quitAndInstall` 核实结论回写。

**Architecture:** 零功能变更。Task 1 只动测试与脚本注释；Task 2 是四处生产代码的窄修（去重复 / 口径对齐 / 关停形态对齐 / 函数拆分），每处都有既有用例或新增用例钉住。

**Tech Stack:** Vitest（桌面）、Jest（服务端）、drift 巡检（`packages/tianshu-core/scripts/drift-manifest.json`）。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`（§5.12 / §5.13）；挂账出处 `docs/architecture/complexity-budget.md` 的 P3-38 / P3-39 / P3-40。

## Global Constraints

- 不新增依赖（桌面 `dependencies` 受 vite external 白名单互锁；服务端同）。
- 服务端源码 import 用相对路径；不新增非相对 `src/…` import。
- 不弱化任何既有断言：flaky 的修法是「等对信号」，不是放宽期望或加跳过。
- 不改生产行为，Task 2 的唯一例外是 B2（纯空白 `directoryPath` 记为 `null`，与 hook 面 / 组装面同口径）。
- 用户可见文案走 `t()`（本批不新增任何用户可见文案）。
- 验证看真实退出码：命令经 `rtk proxy`、输出重定向到文件；禁用 `cmd | tail` 判成败。
- worktree 软链态禁 `npx` / `npm exec` / `npm install`；git 一律 `/usr/bin/git`；不用裸 `git stash`。
- 服务端验证顺序：`npm run build` → `npm run bundle` → `node scripts/export-openapi.mjs` → `npm test`（pretest 新鲜度闸按 mtime 比较 `openapi.json` 与 `dist/src`）。
- 改 `packages/` 之外的文件不重建共享包；本批不改 `packages/`。

---

### Task 1: 测试面——两条 flaky、twin spec 缺口、脚本头注释

**Files:**
- Modify: `apps/tianshu-server/test/modules/session-resume.spec.ts`（用例 ④，约 302–345 行）
- Modify: `apps/tianshu-desktop/tests/ai/model-picker-type-filter.test.tsx:127`
- Modify: `apps/tianshu-server/test/core/tool-gate-hooks.spec.ts`（26 条 → 32 条）
- Modify: `apps/tianshu-server/test/relay/relay-client.spec.ts`（「close 异常也退出」用例）
- Modify: `apps/tianshu-desktop/tests/ai/console/e2e-smoke.ts`（头注释）
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（自重启段注释）

**Interfaces:** 无（不产出被其它任务消费的接口）。

#### A1 服务端 `session-resume.spec.ts` ④：`session.updated` 改轮询等待

生产序是 `chat-stream-orchestrator.ts` 的 `finally` 末尾发 `finish` 块 → `dispatchResumeTurn` 恢复 → `publishSessionUpdated`（先 `await getSessionSummary` 这一次 Prisma 读再 `bus.publish`）。`finish` 与 `session.updated` 之间隔一个宏任务，全量并行负载下同步断言会先到（HK 批 3 终验首跑命中一次）。

把 ④ 里「收尾 enriched session.updated」那段同步 `expect(events.some(...)).toBe(true)` 整体包进 `waitFor`（`waitFor` 已在该文件引入）：

```ts
      // 收尾 enriched session.updated（chatSend 同款收尾事件）——与 finish 块
      // 之间隔一次 Prisma 读（getSessionSummary），须轮询等而非同步断言
      await waitFor(() =>
        expect(
          events.some(
            (event) =>
              event.type === 'session.updated' && event.payload.id === session.id,
          ),
        ).toBe(true),
      );
```

断言条件原样保留（事件须出现且 `id` 匹配）；其后的同步断言不动（`waitFor` 通过即代表事件已到）。同文件其余 `session.updated` 断言已核对全部在 `waitFor` 内，不改。

- [ ] 改后跑 `npm test -- test/modules/session-resume.spec.ts`（在 `apps/tianshu-server`），期望 5 条全过、exit 0。

#### A2 桌面 `model-picker-type-filter.test.tsx`：卸载后排空一轮宏任务

`@radix-ui/react-focus-scope` 在卸载时用 `setTimeout(0)` 延后恢复焦点（reactjs/react#17894 规避）。`afterEach(cleanup)` 同步返回后，这个定时器可能落到测试环境拆除之后才派发——vitest 报未处理错误 `parameter 1 is not of type 'Event'`（用例全过、退出码 1）。该文件未用假定时器。

```tsx
  // cleanup 后让出一轮宏任务：Radix FocusScope 卸载时的自动聚焦走
  // setTimeout(0)（reactjs/react#17894 规避），不排空的话定时器会落到测试
  // 环境拆除之后派发事件——vitest 报未处理错误（用例全过、退出码 1）
  afterEach(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
```

- [ ] 改后跑 `npm test -- tests/ai/model-picker-type-filter.test.tsx`（在 `apps/tianshu-desktop`），期望 9 条全过、exit 0。

#### A3 服务端 twin spec 补 6 条

桌面 `apps/tianshu-desktop/tests/ai/tool-gate-hooks.test.ts`（31 条）与服务端 `apps/tianshu-server/test/core/tool-gate-hooks.spec.ts`（26 条）是判定链 twin。服务端缺以下 6 条同适用用例，按名逐条照抄到服务端 spec 对应位置：

1. `abortTurn 抛错不吃掉已算出的结果（Pre stop 与 Post stop）`（桌面约 534 行）
2. `Post 的 continue:false：先出带尾注的终态 chunk，再请求中止`（约 566 行）
3. `长输出的卡片预览保留尾注（回喂模型的文本完整）`（约 584 行）
4. `尾注自身超长：卡片预览给工具输出保底一半（TOOL_OUTPUT_SLICE / 2）、尾注被截断、总长恰为上限；回喂模型的文本里尾注完整`（约 601 行）
5. `改写成 HIGH 命令仍被危险分级拦下（各道门按改写后的输入重跑）`（约 624 行）
6. `allow + full 档 + HIGH 命令：危险确认照挂（硬线不被 hook 覆盖）`（约 666 行）

照抄规则：用例体逐字复制，只允许为装配差异做最小改动（夹具名、import 取服务端 spec 既有写法）。桌面用例依赖服务端 spec 没有的夹具时不要自创——停下来在报告里写明是哪一条、缺什么。另两条（「主对话…不带成员标识」「成员循环…」）依赖成员循环，服务端无此面，不抄。

- [ ] 改后跑 `npm test -- test/core/tool-gate-hooks.spec.ts`，期望 32 条全过、exit 0。

#### A4 `relay-client.spec.ts`：「close 异常也保证退出」消音

用例「前置钩子先于 close → app.close() → process.exit(0)；close 异常也保证退出」的后半段以真 `console.error` 打一行 `[shutdown] 应用关闭异常`。同文件「结算失败仍退出」用例已有先例（`jest.spyOn(console, 'error').mockImplementation(() => undefined)` + `mockRestore`），照它给该段加同样的 spy（只罩后半段，断言不动）。

- [ ] 改后跑 `npm test -- test/relay/relay-client.spec.ts`，期望全过、exit 0，输出里不再有该行。

#### A5 `e2e-smoke.ts` 头注释补运行环境两条

在头注释「运行：npm run test:e2e:server …」段之后补两条（先读脚本核对事实再写）：

- 脚本开头会构建 tianshu-server（`TIANSHU_E2E_SKIP_BUILD=1` 可跳过）——`dist/src` 的 mtime 晚于 `openapi.json`，其后要再跑服务端 jest 须先 `node scripts/export-openapi.mjs`，否则被 pretest 新鲜度闸挡在测试之前。
- worktree 软链态下 node 从本文件上溯解析 `@tianshu/protocol`，缺 gitignored 软链 `apps/tianshu-desktop/node_modules/@tianshu/protocol → ../../../../packages/tianshu-protocol` 时会解析到主树旧 dist。

#### A6 `e2e-uitest-smoke.ts` 自重启段注释补 Node 版本约束

自重启条件旁补一句事实（2026-12-21 实测）：`--experimental-transform-types` 在 Node 26 已移除（`node: bad option`），且 Node 26 缺省的 strip-types 不支持参数属性——本脚本只能在带该 flag 的 Node（22–25）上跑。

- [ ] 提交：`test(hooks): 挂账清偿——两条既有 flaky 改等对信号、twin spec 补 6 条、E2E 脚本注释补环境`

---

### Task 2: 生产面——四处窄修与一处注释

**Files:**
- Modify: `apps/tianshu-server/src/core/library/library-disk.repository.ts`
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（仅 `library-disk-repository` 的 `baselineLines`）
- Modify: `apps/tianshu-server/src/core/session-transcript.service.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts`
- Create: `apps/tianshu-server/test/core/session-transcript-cwd.spec.ts`
- Create: `apps/tianshu-desktop/tests/ai/session-transcript-cwd.test.ts`
- Modify: `apps/tianshu-server/src/relay-admin/main.ts`
- Create: `apps/tianshu-server/test/relay-admin/main-wiring.spec.ts`
- Modify: `apps/tianshu-server/src/modules/team/hooks.controller.ts`
- Modify: `apps/tianshu-desktop/electron/init-updater.ts`

**Interfaces:** 无（不产出被其它任务消费的接口；`workspaceDirectoryOf` 服务端侧新增 `export` 仅供直测）。

#### B1 `library-disk.repository.ts`：第三份 `expandHome` / `resolveDataRoot()` 收口

文件内本地的 `expandHome` 与无参 `resolveDataRoot()` 与 `commons/util/path.util.ts` 逐字等价（当时内联是为了不 import chat-runner 巨型模块；`path.util` 只依赖 `node:os` / `node:path`）。删掉两个本地函数与因此不再使用的 import（`os`），改为：

```ts
import { resolveDataRoot } from '../../commons/util/path.util';
```

```ts
    this.libraryRoot =
      libraryRoot ?? path.join(resolveDataRoot('~/.tianshu-server'), 'library');
```

头注释「libraryRoot 构造注入（缺省 dataRoot/library——mirror libraryDir() 同布局；dataRoot 解析内联自 files.service/chat-runner 同口径，不 import chat-runner 巨型模块）」改为说明 dataRoot 解析走 `commons/util/path.util`。

- [ ] 跑 `npm run check:drift`（仓库根）。预期 `library-disk-repository` 的差异行数下降（约 −15）。若工具因此给出 WARN，执行 `npm run check:drift -- --rebase` 后复核 `drift-manifest.json` 的 diff：只允许 `library-disk-repository` 的 `baselineLines` 变化；其它条目变化即 `git restore` 该文件并停下来报告。
- [ ] 跑 `npm test -- test/modules/library.spec.ts`（直接构造该仓储的 spec），期望全过、exit 0。

#### B2 两端 `workspaceDirectoryOf`：纯空白 `directoryPath` 记为 `null`

transcript 面把工作空间目录原样写进 `session_meta.cwd`；hook 面 / 组装面是 `directoryPath?.trim() ? normalizeWorkspacePath(directoryPath) : null`。纯空白时口径不同形。只做窄修——空白视同未配置，非空白原样返回（不加规范化，免改记录值形态）。两端同改：

```ts
  const row = await db.workspace.findFirst({
    where: { id: workspaceId },
    select: { directoryPath: true },
  });
  // 纯空白视同未配置（与 hook 面 / 组装面同口径）；非空白原样返回——不做
  // 规范化，记录值形态不变
  return row?.directoryPath?.trim() ? row.directoryPath : null;
```

服务端函数目前是模块私有：加 `export`，注释写明「导出仅供直测」。桌面函数已导出。

各加一个直测 spec（替身 `prisma`，四条：`workspaceId` 为 `null` → `null` 且不查库；查无行 → `null`；`directoryPath` 纯空白 → `null`；非空白 → 原样返回）：

```ts
// apps/tianshu-server/test/core/session-transcript-cwd.spec.ts
import { workspaceDirectoryOf } from 'src/core/session-transcript.service';

const findFirst = jest.fn();
const db = { workspace: { findFirst } };

describe('workspaceDirectoryOf（transcript 面的工作空间目录口径）', () => {
  afterEach(() => findFirst.mockReset());

  it('workspaceId 为 null → null，不查库', async () => {
    await expect(workspaceDirectoryOf(db, null)).resolves.toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('查无行 → null', async () => {
    findFirst.mockResolvedValue(null);
    await expect(workspaceDirectoryOf(db, 7)).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 7 },
      select: { directoryPath: true },
    });
  });

  it('directoryPath 纯空白 → null（与 hook 面 / 组装面同口径）', async () => {
    findFirst.mockResolvedValue({ directoryPath: '   ' });
    await expect(workspaceDirectoryOf(db, 7)).resolves.toBeNull();
  });

  it('非空白 → 原样返回（不做规范化）', async () => {
    findFirst.mockResolvedValue({ directoryPath: '/w/space dir/' });
    await expect(workspaceDirectoryOf(db, 7)).resolves.toBe('/w/space dir/');
  });
});
```

桌面 spec 同四条，用 `vi.mock` 掉桌面 `session-transcript.ts` 取 `prisma` 的那个模块（读文件头确认模块路径），Vitest 写法。

- [ ] 两个 spec 各 4 条全过；既有 `test/core/session-transcript.spec.ts`、`test/core/hooks.service.spec.ts` 与桌面 `tests/ai/session-transcript.test.ts`、`tests/ai/hooks/hook-service.test.ts` 全过。

#### B3 `relay-admin/main.ts`：关停形态对齐主入口

现状是 `app.enableShutdownHooks()` 全量 + `process.once` 三信号并存：SIGTERM 上 Nest 的 cleanup 先跑销毁链，统一收口再跑一次——销毁钩子各跑两次（重复的 `$disconnect` 日志；HK 批 3 裁定 R120 只因「修复波后无第二个修复波」未改）。对齐主入口 `src/main.ts` 的 `gracefullShutdown`：

```ts
  // Nest 自带关停钩子只挂统一收口不接管的信号（主应用 main.ts 同构，HK 批 3
  // R95）：SIGTERM / SIGINT 上两套监听器并存时销毁钩子会各跑一次
  app.enableShutdownHooks(nestedShutdownSignals());
```

`nestedShutdownSignals` 从已有的 `'../commons/web/shutdown'` import 一并引入。其下 `process.once` 三行不动。

接线守护（照 `test/relay/relay-client.spec.ts` 里主入口那条先例）：

```ts
// relay-admin/main.ts 接线守护：Nest 自带关停钩子只挂统一收口不接管的信号
//（主应用 main.ts 同构，HK 批 3 R95；挂账清偿批）
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('relay-admin/main.ts 接线守护', () => {
  const source = readFileSync(
    resolve(__dirname, '../../src/relay-admin/main.ts'),
    'utf8',
  );

  it('Nest 自带关停钩子只挂 nestedShutdownSignals()，不挂全量', () => {
    expect(source).toMatch(
      /app\.enableShutdownHooks\(nestedShutdownSignals\(\)\)/,
    );
    expect(source).not.toMatch(/app\.enableShutdownHooks\(\)/);
  });
});
```

- [ ] 新 spec 过；`npm run build` 过。

#### B4 `hooks.controller.ts` 的 `decide` 拆分

`decide` 约 30 行（try/catch 为修复波所加）。把门面写入连同错误码翻译抽成私有方法，`decide` 回到「定位定义 → 写入 → 留痕 → 返回」：

```ts
  /** 门面写入（唯一写入口，内部再定位一次——指纹可由公开配置算出，两次
   *  读取同为配置文件现值）；两次读取之间配置被改的窗口里抛出的门面错误码
   *  同样翻译（落 404 而非全局兜底） */
  private async writeDecision(
    dto: HookDecisionDto,
    workspaceId: number | null,
    decision: 'approved' | 'rejected',
  ): Promise<void> {
    try {
      if (decision === 'approved') {
        await this.hooks.approve(dto.fingerprint, COMPANION_USER_ID, workspaceId);
      } else {
        await this.hooks.reject(dto.fingerprint, COMPANION_USER_ID, workspaceId);
      }
    } catch (error) {
      throwFaceNotFound(error);
    }
  }
```

`decide` 体内原 try/catch 段换成 `await this.writeDecision(dto, workspaceId, decision);`，其余三步与其注释保留。

- [ ] `npm test -- test/team/hooks.controller.spec.ts` 全过（行为零变化）。

#### B5 `init-updater.ts` 的 `install()`：核实结论入注

已按源码静态核实（electron-updater 6.8.9、Electron 44.0.0 源码、Squirrel.Mac `SQRLUpdater`）：`quitAndInstall()` 三个平台都经 `before-quit`——Windows / Linux 是「先起安装器 → `app.quit()`」；macOS 走 Electron 原生 `autoUpdater` → Squirrel `relaunchToInstallUpdate` → `[NSApp terminate:]` → Electron 覆写的 `terminate:` → `Browser::Quit()`，同样先发 `before-quit`。退出守卫在这条路径上成立。未在打包态实跑验证。

```ts
export const install = () => {
  // 经 before-quit（退出守卫在此结算 SessionEnd 后放行，HK 批 2 R67）：
  // Windows / Linux 上 electron-updater 是「先起安装器 → app.quit()」；macOS
  // 走 Squirrel，终止经 terminate: → Browser::Quit()，同样先发 before-quit。
  // 勿改成 app.exit（绕过 before-quit）。静态核实见复杂度台账 P3-39 (1)
  autoUpdater.quitAndInstall();
};
```

- [ ] 提交：`refactor(hooks): 挂账清偿——path.util 去重、目录口径对齐、relay-admin 关停形态对齐、decide 拆分、quitAndInstall 核实入注`

---

## 不在本批（记台账，不改码）

- `npm run test:e2e:uitest` 在 Node 26 跑不了：2026-12-21 实测 `node --experimental-transform-types` 报 `bad option`，且不带 flag 时缺省 strip-types 对参数属性报错——只能用带该 flag 的 Node（22–25）跑，另需对应 ABI 的 better-sqlite3 副本。本批只把这一事实写进脚本注释（A6）。
- `HookOutcome.denied` 成员、`HooksGroup.tsx` 的状态与早退、`tool-gate.ts` 硬线去重（A5）、`chat-runner.service.ts` 外迁（A8）、零 hook 开销优化、长寿命进程会话态：维持原裁定，不动。
