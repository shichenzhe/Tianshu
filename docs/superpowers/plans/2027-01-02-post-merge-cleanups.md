# 合并后清欠小批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清掉台账 P3-269 ③ / P3-274（注释两项）/ P3-278 / P3-277——四件不需要用户定口径的小尾巴。

**Architecture:** 两份孪生测试的 chmod 桩加调用记录，Windows 上经记录断言、其余平台断权限位；桌面解析入口 `resolveBinaryForHost` 加模块级在途登记；夹具与旧注释补齐。生产代码只动 `uitest-ipc.ts` 的一个函数。

**Tech Stack:** Vitest（桌面）、Jest（服务端）、TypeScript。

**Spec:** `docs/superpowers/specs/2027-01-02-post-merge-cleanups-design.md`

## Global Constraints

- 下载链的生产代码不动：`apps/tianshu-desktop/electron/domains/ai/uitest/binary-resolver.ts` 与 `apps/tianshu-server/src/modules/team/uitest-browser-supply.ts` 零改动；`packages/tianshu-core/scripts/drift-manifest.json` 不动（`uitest-browser-supply` 基线仍是 66）。
- Windows 分支必须在真机上跑到（开发机就是 Windows）；POSIX 分支的断言文字保持 `expect(modeOf(p)).toBe(0o755)` 不变。
- `resolveBinaryForHost` 的导出名与引用不变（`tests/uitest/uitest-ipc.test.ts` 里录制宿主那一处的装配断言钉的是 `toBe(resolveBinaryForHost)`——原稿写「两处」不准，测试宿主在该文件被整体 mock、它的装配没有断言钉住）；在途登记不缓存落定结果。
- 桌面代码双引号 + 分号，提交前对动过的桌面文件跑 `npx prettier --write` 与 `npx eslint`；服务端文件单引号，以 `npx eslint` 与服务端的类型检查为准。
- 运行时闭包（桌面 E2E 以 node strip-types 直跑 core 与主进程源码）内禁用 `enum` 与构造参数属性。
- 每条 Bash 命令以 `cd /d/workspace/Tianshu` 开头（shell 工作目录会漂）；提交只 `git add` 本任务列出的文件路径；不推送。

## Review Focus

1. 在途共享不能把落定结果缓存住——缓存被判坏之后，同进程内的下一次解析必须重新发起（Task 3 用例 2 钉）。
2. 在途的那一次解析抛错时，两个等待者都要收到拒绝，且登记随之清掉（Task 3 用例 3 钉）。
3. 共享的那一次解析只留痕一次（Task 3 用例 1 钉 `logMock.info` 恰一次）。
4. Windows 上「跳过 chmod」与「Info.plist 不误伤」不能仍是恒真断言（Task 2 以调用记录为空 / 不含该路径钉）。
5. 并发调用者拿到的是同一份结果对象（Task 3 用例 1 以 `toBe` 钉同一引用）。

---

### Task 1: 夹具与旧注释（PC3 + PC4）

**Files:**
- Modify: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`（`DB_STEP_ROW`，约 :5770）
- Modify: `apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts:70`
- Modify: `packages/tianshu-protocol/src/server-event.ts`（约 :285、:321、:788–:791、:813–:814）

**Interfaces:**
- Consumes: 无。
- Produces: 无（纯测试与注释）。

- [ ] **Step 1: `DB_STEP_ROW` 补齐复核结论两列**

在 `diffImageRelPath: null,` 之后、`startedAt` 之前插入：

```ts
    // v24（uitest AI 判定批）复核结论两列——跑完且复核过的库行带着它们
    //（13 列齐，与 schema.prisma 的 testStepResult 同形）
    reviewStatus: "agrees",
    reviewText: "页面与基线一致",
```

该夹具的文档注释改成：`/** 库里的一行 testStepResult（跑完落库的形态：库行 id、带截图相对路径与复核结论两列） */`。既有断言 `expect(result.steps).toEqual([DB_STEP_ROW])` 不动——它随之钉住「跑完的运行详情带回复核两列」。

- [ ] **Step 2: 订正 `graph-library/*` 的段数注释**

- `apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts`：`// 工作流团队共享批（2026-12-28）：graph-library/* 八端点` → `// 工作流团队共享批（2026-12-28）：graph-library/* 九段（2026-12-30 移动端接入批加 pull）`
- `packages/tianshu-protocol/src/server-event.ts` 四处，按 prettier 的 80 列重新折行：
  - `CAPABILITIES` 的文档注释：`graph-library/* 八端点（发布/同步/删除/版本链与回滚——…` → `graph-library/* 九段（发布/同步/拉取/删除/版本链与回滚——…`
  - `CAPABILITIES` 数组里 `"graphLibrary"` 上方的行内注释：同上改法
  - `ENDPOINTS.graphLibrary` 上方的段注释：`graph-library/* 八段（无头端专属` → `九段`；`写面 POST\n  // 四段（publish 批量发布/sync 单图同步/delete/rollback 带乐观锁）。` → `写面 POST 五段（publish 批量发布/sync 单图同步/delete/rollback 带乐观锁/pull 拉取编排——2026-12-30 移动端接入批）。`
  - 载荷类型的文档注释：`八端点载荷类型` → `九段载荷类型`
  - 同文件约 :148 的「九端点面未列 toggle」说的是别的端点族，不动。

- [ ] **Step 3: 跑受影响的测试与静态检查**

Run:
```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts tests/ai/console/protocol-package.test.ts
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx prettier --check tests/uitest/uitest-ipc.test.ts tests/ai/console/protocol-package.test.ts && npx eslint tests/uitest/uitest-ipc.test.ts tests/ai/console/protocol-package.test.ts
cd /d/workspace/Tianshu && npx prettier --check packages/tianshu-protocol/src/server-event.ts && npx eslint packages/tianshu-protocol/src/server-event.ts
```
Expected: 两个测试文件全过（`uitest-ipc.test.ts` 零失败；`protocol-package.test.ts` 条数不变）；prettier 与 eslint 零输出。

- [ ] **Step 4: Commit**

```bash
cd /d/workspace/Tianshu
git add apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts packages/tianshu-protocol/src/server-event.ts
git commit -m "test(uitest): 合并后清欠——DB_STEP_ROW 夹具补齐复核两列（台账 P3-269 ③）、graph-library 段数的旧注释订正（台账 P3-274）"
```

---

### Task 2: 执行位断言经 chmod 桩的调用记录判（PC1，两份孪生测试）

**Files:**
- Modify: `apps/tianshu-desktop/tests/uitest/binary-resolver.test.ts`
- Modify: `apps/tianshu-server/test/team/uitest-browser-supply.spec.ts`

**Interfaces:**
- Consumes: 无（生产代码不动）。
- Produces: 测试助手 `expectExecBitRestored`（桌面 `expectExecBitRestored(p: string): void`；服务端 `expectExecBitRestored(chmodSpy, p: string): void`）。

- [ ] **Step 1: 记录改前的红（本机是 Windows）**

Run:
```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/uitest/binary-resolver.test.ts
cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/team/uitest-browser-supply.spec.ts
```
Expected: 桌面 `4 failed | 39 passed`（无标记+mac 布局可执行齐全 / 无标记+mac CFT 真名主二进制 / mac 布局…非可执行不误伤 / linux 布局，均红在 `expect(modeOf(...)).toBe(0o755)`，期望 493 实得 438）；服务端 `3 failed, 24 passed`（真名路径造例 / mac 布局 / linux 布局）。把两段摘要抄进报告。

- [ ] **Step 2: 桌面——闸里加调用记录**

`chmodGate` 扩一个记录字段（第二元的类型按 `chmod` 的实参如实声明；文件里的类型别名 `type FsPromises = typeof import("node:fs/promises");` 上移到 `chmodGate` 之前——类型先行，免得被「先用后定义」的规则挑）：

```ts
const chmodGate = vi.hoisted(() => ({
  fail: false,
  /** 每次 chmod 的 [路径, 模式]——透传前先记；Windows 上权限位不落进
   *  stat，执行位断言经它判（台账 P3-278）。用例之间在 beforeEach 清 */
  calls: [] as Array<[string, Parameters<FsPromises["chmod"]>[1]]>,
}));
```

`flagGated` 里的 chmod 包装在判闸之前记一笔：`chmodGate.calls.push([String(args[0]), args[1]]);`。既有 `beforeEach`（建 `installDir` 的那个）里加 `chmodGate.calls.length = 0;`。

`modeOf` 之后加助手：

```ts
/** 执行位恢复断言（台账 P3-278）：Windows 上 chmod 不落进 stat 的权限位
 *  （writeFileSync / chmod 都给 0o666）——经闸断言 chmod 以 0o755 调过该
 *  路径；其余平台断权限位本体 */
function expectExecBitRestored(p: string): void {
  if (process.platform === "win32") {
    expect(
      chmodGate.calls.some(([target, mode]) => target === p && mode === 0o755),
    ).toBe(true);
    return;
  }
  expect(modeOf(p)).toBe(0o755);
}
```

替换六处断言：

- 「无标记+mac 布局可执行齐全 → 自愈顺带补执行位（含 helpers）」：`expect(modeOf(main)).toBe(0o755);` 与 `expect(modeOf(helper)).toBe(0o755);` → `expectExecBitRestored(main);` 与 `expectExecBitRestored(helper);`
- 「无标记+mac CFT 真名主二进制 → 自愈收编命中（真名路径造例）」：→ `expectExecBitRestored(exe);`
- 「mac 布局：主二进制与 Frameworks helpers 均补 0o755，非可执行不误伤」：两处多行的 `expect(modeOf(relocated(...))).toBe(0o755);` → `expectExecBitRestored(relocated("Chromium.app", "Contents", "MacOS", "Chromium"));` 与 `expectExecBitRestored(relocated("Chromium.app", "Contents", "Frameworks", "Chromium Framework.framework", "Helpers", "chrome_crashpad_handler.app", "Contents", "MacOS", "chrome_crashpad_handler"));`；`expect(infoPlistMode & 0o111).toBe(0);` 之后加

```ts
    // Windows 上权限位断言恒真——另经调用记录断言 Info.plist 没被 chmod 过
    expect(chmodGate.calls.map(([target]) => target)).not.toContain(
      relocated("Chromium.app", "Contents", "Info.plist"),
    );
```

- 「linux 布局：顶层 chrome（EXECUTABLE_NAMES 命中）补 0o755」：→ `expectExecBitRestored(relocated("chrome"));`
- 「win32 权限位无语义：整体跳过 chmod，归位后不添执行位」：`expect(modeOf(relocated("chrome.exe")) & 0o111).toBe(0);` 之后加 `expect(chmodGate.calls).toEqual([]);`（注释：Windows 上权限位断言恒真，「整体跳过」经调用记录为空来钉）。

- [ ] **Step 3: 服务端——文件级透传 spy + 助手**

类型从 `node:fs` 引 `Mode`、`PathLike`。文件级声明与钩子（并入既有 `beforeEach` / `afterEach`）：

```ts
let chmodSpy: ReturnType<typeof jest.spyOn<typeof fsPromises, 'chmod'>>;
```

`beforeEach` 里 `installDir = …` 之后：`chmodSpy = jest.spyOn(fsPromises, 'chmod'); chmodSpy.mockClear();`；`afterEach` 里 `rmSync` 之前：`chmodSpy.mockRestore();`。文件头注释的桩法清单里补一句（chmod 透传 spy 文件级常驻、调用记录供执行位断言）。

`modeOf` 之后加助手：

```ts
/** 执行位恢复断言（台账 P3-278）：Windows 上 chmod 不落进 stat 的权限位
 *  ——经透传 spy 断言 chmod 以 0o755 调过该路径；其余平台断权限位本体 */
function expectExecBitRestored(
  chmodSpy: ReturnType<typeof jest.spyOn<typeof fsPromises, 'chmod'>>,
  p: string,
): void {
  if (process.platform === 'win32') {
    expect(
      chmodSpy.mock.calls.some(
        ([target, mode]) => String(target) === p && mode === 0o755,
      ),
    ).toBe(true);
    return;
  }
  expect(modeOf(p)).toBe(0o755);
}
```

替换断言（与桌面同位）：

- 「真名路径造例：自愈收编命中（零下载）+ 补标记 + 补 0o755」：→ `expectExecBitRestored(chmodSpy, exe);`
- 「mac 布局：主二进制与 Frameworks helpers 均补 0o755，非可执行不误伤」：两处 → `expectExecBitRestored(chmodSpy, relocated(...))`（路径同桌面）；`expect(infoPlistMode & 0o111).toBe(0);` 之后加 `expect(chmodSpy.mock.calls.map(([target]) => String(target))).not.toContain(relocated('Chromium.app', 'Contents', 'Info.plist'));`
- 「linux 布局：顶层 chrome（EXECUTABLE_NAMES 命中）补 0o755」：→ `expectExecBitRestored(chmodSpy, relocated('chrome'));`
- 「win32 权限位无语义：整体跳过 chmod，归位后不添执行位」：加 `expect(chmodSpy).not.toHaveBeenCalled();`
- 「chmod 抛错 → 降级 channel 且不写标记（防坏目录变 cached）」：该用例局部的 `chmodSpy` 改名 `chmodFailSpy`（三处：声明、`mockRestore` 与用例体内其余引用）。

`ReturnType<typeof jest.spyOn<…>>` 这个写法若服务端的 TypeScript 版本不吃，换成语义等价、类型完整的写法（`jest.SpyInstance<Promise<void>, [...]>`，参数元组按 `@types/node` 里 `fsPromises.chmod` 的签名写全）——在报告里记下最终写法。

- [ ] **Step 4: 跑两份文件（Windows 上应当全绿）**

Run:
```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/uitest/binary-resolver.test.ts
cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/team/uitest-browser-supply.spec.ts
```
Expected: 桌面 `43 passed`；服务端 `27 passed, 27 total`。

- [ ] **Step 5: 静态检查**

Run:
```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx prettier --write tests/uitest/binary-resolver.test.ts && npx eslint tests/uitest/binary-resolver.test.ts
cd /d/workspace/Tianshu/apps/tianshu-server && npx eslint test/team/uitest-browser-supply.spec.ts && npx tsc --noEmit -p tsconfig.json
```
Expected: eslint 零输出；tsc 零错误（服务端的 tsconfig 若不含 test/，改用仓库里管 spec 的那份配置，并在报告里写明用的是哪份）。

- [ ] **Step 6: Commit**

```bash
cd /d/workspace/Tianshu
git add apps/tianshu-desktop/tests/uitest/binary-resolver.test.ts apps/tianshu-server/test/team/uitest-browser-supply.spec.ts
git commit -m "test(uitest): 执行位断言经 chmod 桩的调用记录判——两份孪生测试在 Windows 上不再常红（台账 P3-278）"
```

---

### Task 3: 桌面解析入口在途共享（PC2）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（`resolveBinaryForHost`，约 :236）
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`（`describe("chromium 二进制解析装配")`，加在「downloaded 记 info」那条之后）

**Interfaces:**
- Consumes: `resolveChromiumBinaryMock`、`logMock`（测试文件既有的桩）。
- Produces: `export function resolveBinaryForHost(): Promise<BinaryResolution>`（导出名与引用不变；由 `async` 函数改为返回在途 promise 的普通函数）。

- [ ] **Step 1: 写三条失败 / 受约束的用例**

```ts
  it("resolveBinaryForHost：在途共享——并发两次只解析一次、同一份结果、留痕一次（冷缓存首启录制器与测试宿主并发）", async () => {
    // 台账 P3-277：两个宿主各有并发去重（UitestHost.launchPromise /
    // RecorderHost.startPromise）但互不相识——冷缓存同时首启原先各下载
    // 一份、归位清场交错（执行期勘误：初稿写「RecorderHost 没有」是错的）
    let release!: (r: {
      executablePath: string | null;
      channel: string | null;
      source: "cached" | "downloaded" | "channel";
    }) => void;
    resolveChromiumBinaryMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    const first = resolveBinaryForHost();
    const second = resolveBinaryForHost();
    // 第二次调用发起时第一次还没落定——不该再解析一遍
    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(1);
    release({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "downloaded",
    });

    const [a, b] = await Promise.all([first, second]);

    expect(a).toBe(b);
    expect(a.source).toBe("downloaded");
    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(1);
    // 留痕跟着解析走、不跟着调用方走
    expect(logMock.info).toHaveBeenCalledTimes(1);
  });

  it("resolveBinaryForHost：落定后不缓存——下一次调用重新解析（缓存判坏后的自愈要在下一次解析里生效）", async () => {
    resolveChromiumBinaryMock.mockResolvedValueOnce({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "cached",
    });
    await resolveBinaryForHost();
    resolveChromiumBinaryMock.mockResolvedValueOnce({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });

    const again = await resolveBinaryForHost();

    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(2);
    expect(again.source).toBe("channel");
  });

  it("resolveBinaryForHost：那一次解析抛错——两个等待者都收到拒绝、在途登记清掉（下一次照常发起）", async () => {
    resolveChromiumBinaryMock.mockRejectedValueOnce(new Error("boom"));

    const first = resolveBinaryForHost();
    const second = resolveBinaryForHost();
    await expect(first).rejects.toThrow("boom");
    await expect(second).rejects.toThrow("boom");
    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(1);

    resolveChromiumBinaryMock.mockResolvedValueOnce({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "cached",
    });
    await expect(resolveBinaryForHost()).resolves.toMatchObject({
      source: "cached",
    });
    expect(resolveChromiumBinaryMock).toHaveBeenCalledTimes(2);
  });
```

- [ ] **Step 2: 跑一遍确认失败点**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts -t "在途共享|落定后不缓存|在途登记清掉"`
Expected: 「在途共享」红在 `toHaveBeenCalledTimes(1)`（实为 2）；「在途登记清掉」红在第二个 `rejects`（实为 resolve）；「落定后不缓存」在改动前也过——它钉的是反向约束（修法不能选成缓存落定结果），不是 RED 用例。把输出抄进报告。

- [ ] **Step 3: 实现**

`uitest-ipc.ts` 里把 `resolveBinaryForHost` 拆成「在途登记」与「解析 + 留痕」两段：

```ts
export function resolveBinaryForHost(): Promise<BinaryResolution> {
  inflightResolution ??= resolveAndLogBinary().finally(() => {
    inflightResolution = null;
  });
  return inflightResolution;
}
```

- 模块级 `let inflightResolution: Promise<BinaryResolution> | null = null;`，头注释写明三件事：为什么（录制器与测试宿主冷缓存并发首启）、落定即清、不缓存落定结果（缓存好不好由 `binary-resolver` 每次现判）。
- `async function resolveAndLogBinary(): Promise<BinaryResolution>`：原函数体原样搬入（`resolveChromiumBinary({...})` 的依赖对象一字不改，末尾 `logBinaryResolution(resolution)`）。
- `resolveBinaryForHost` 原有的文档注释保留并补一句「在途共享」。

- [ ] **Step 4: 跑整个文件**

Run: `cd /d/workspace/Tianshu/apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts`
Expected: 全过（原条数 + 3），零失败。

- [ ] **Step 5: 静态检查**

Run:
```bash
cd /d/workspace/Tianshu && npm run typecheck
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx prettier --write electron/domains/ai/uitest/uitest-ipc.ts tests/uitest/uitest-ipc.test.ts && npx eslint electron/domains/ai/uitest/uitest-ipc.ts tests/uitest/uitest-ipc.test.ts
```
Expected: tsc 零错误；eslint 零输出。

- [ ] **Step 6: Commit**

```bash
cd /d/workspace/Tianshu
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts
git commit -m "fix(uitest): 桌面解析入口在途共享——录制器与测试宿主冷缓存并发首启只下载一份（台账 P3-277）"
```

---

## 执行方式（控制器裁定）

三个任务都很小，且共享同一片文件（`tests/uitest/uitest-ipc.test.ts` 被任务 1 与任务 3 改）：**一个实现者按任务 1 → 2 → 3 顺序做，每个任务各一个提交**；任务评审按三个任务逐个给结论（一份评审包、三份任务简报）；整批终审按 SDD 流程另派。理由：三个任务各自派实现者的固定开销（每个子代理都要读一遍仓库说明）远超任务本身；代价是单个实现者的上下文略大——它出错时由任务评审与终审兜。

---

## 执行期勘误（2027-01-02）

- **提交**：Task 1 `7120167b`、Task 2 `e56cea70`、Task 3 `ec45b4f3`、评审补修 `f5597b5d`（一个提交修任务评审的 Minor 1 / 3 / 4）、整批终审修复 `f4d85347`（只动注释）；基点 `4ba47e72`（合并 origin/main 的提交）。
- **与计划的偏离**（详见 spec §8.1）：
  - Task 1 Step 2 的清单不全：服务端四处同类旧数并入补修；`server-event.ts` 三处的字面替换串漏了来路半句。计划写的常量名 `SERVER_ENDPOINTS` 不存在，实为 `ENDPOINTS`（已订正）。
  - Task 2 Step 3 的 spy 类型写法在服务端的 TS 下不成立（`TS2344`），按预留回落改别名 `ChmodSpy`；Info.plist 那句按 prettier 折成两行；「chmod 抛错」用例里局部变量改名后只有两处引用（计划写「三处」）。
  - Task 3 Step 1 的用例 1 在补修里多一行底值、调用次数断言挪到落定之后。
  - **Task 3 的病因注释是错的（计划缺陷）**：Step 1 用例里的注释写「RecorderHost 没有」去重——`RecorderHost.start()` 自 `204a1d67` 起就有 `startPromise` 重入备忘录，缺的是跨宿主的去重。这句话抄自台账 P3-277 的入册表述，没有对着代码核；随修复波四处订正（生产注释、测试注释、spec §4.1、这里），生产文件只动注释。
- **评审**：任务评审三个任务均符合需求、Approved（Critical 0 / Important 0 / Minor 4）；Minor 2（「chmod 抛错」用例的双重 spy 重复，无害）接受不改。**整批终审**（fable）：With fixes——Critical 0 / Important 1 / Minor 12；Important 即上面那条病因注释，随修复波 `f4d85347` 订正；Minor 里订正了协议注释第九段的消费方、`graph-library.controller.spec.ts` 三处旧数（原裁定保留、终审指出同类文件头不该两把尺子后改判）、chmod 用例的桩注释与四份文档草稿的措辞，可选加强（Minor 9 / 11 / 12）与两处边界入册台账 P3-279，Minor 6 / 7 接受不改。范围化复审覆盖修复区间与文档草稿。
- **人眼清单**（这台机器核不了）：
  1. Linux / macOS 的 CI 上两份孪生测试（`binary-resolver.test.ts`、`uitest-browser-supply.spec.ts`）仍全绿——POSIX 分支本机跑不到。
  2. 冷缓存并发首启：清掉测试浏览器缓存后，同时打开录制器并跑一个用例——日志里「uitest chromium 下载就位」只出现一次、下载只发生一次（冒烟只走了串行路径）。
- **范围化复审**（修复区间 + 文档草稿）：全部发现已处理、无新的 Critical / Important。另点的四条文档措辞小项（spec §8.1 回指 §8.4、台账 P3-279 ③ 的范围、索引行第三格的写法、台账 P3-274 里重复的「已订正」）随文档提交订正；范围外观察——`uitest-ipc.ts` 里 `resolveBinaryForHost` 的既有文档注释只提测试宿主（同一闭包也注入 `RecorderHost`）记台账 P3-279 ⑤；「两处装配断言」的说法订正为录制宿主一处（见 Global Constraints）。
