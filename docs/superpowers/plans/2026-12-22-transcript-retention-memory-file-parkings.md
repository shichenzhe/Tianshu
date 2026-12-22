# 记录保留期与个人记忆文件——挂账清偿批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 收掉 RM 批（记录保留期 + 个人记忆文件）整分支终审登记的挂账：登录时清空查询缓存（换号登录不再沿用上一个用户的数据）、七处小项收口、补几处缺的测试，并把 spec §11 的验收条目落成真库集成测试。

**Architecture:** 缓存清空是渲染层的 app 级常驻注册（订阅用户 store），与既有 `registerQueryInvalidation` 同一层、同一调用点；小项分散在 core / 桌面主进程 / 渲染层 / 服务端，各自是机械改动；真库集成测试靠一行 vitest 配置（内联 Prisma 的 SQLite 适配器）打通桌面单测直连真库的通路，测试里对临时数据根的真库跑迁移后走真实的 option-store、IPC 处理器与门面。

**Tech Stack:** TypeScript、React 19 + @tanstack/react-query + zustand、Vitest（桌面 / packages）、Jest（服务端）、Node 内建 `fs`。

**Spec:** `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md` §13（清偿批设计要点）；裁定 RM28–RM32 在 §12 末尾。

## Global Constraints

以下是 spec 与本仓库对每个任务都生效的约束（任务正文不重复）：

- 代码注释与文档用中文；标识符、通道名、错误码保持原文。所有文件名 `kebab-case`；函数只做一件事、不超过 20 行；同一逻辑重复两次及以上即抽取。
- **i18n**：用户可见文案一律 `t()`，`zh-CN` 与 `en-US` 的 `settings.json` 同批补齐；同一命名空间里禁止顶层 key 与嵌套对象 key 重名。
- **禁止硬编码主题色**：只用既定类（`text-muted-foreground`、`border-border/50`、`bg-card`、`hover:bg-primary-subtle hover:text-primary hover:border-primary/30` 等）。
- **不新增依赖**（packages / 桌面 / 服务端都不加）；**不改数据库 schema**（不新增迁移步骤）。
- **core 子路径模块**（`packages/tianshu-core/src/session-transcript/`）只用 Node 内建，不进主 barrel；禁用 `enum` 与构造参数属性；core 源码内 import 一律相对路径。renderer 与 mobile 不得 import core 子路径。
- `electron/domains/app-settings/option-store.ts` 与 `electron/commons/ipc-channels.ts` **不得新增任何值导入**。
- `electron/domains/ai/personalization/memory-file.ts` **不得静态 import** `commons/paths.ts`；目录解析只经 `installMemoryFile` 注册注入。
- 主进程的「用户显式动作」失败以错误码字符串抛出，渲染层映射 i18n 文案。
- **测试不依赖真实时间等待**：保留期用例用 `utimesSync` 改文件 mtime；异步收尾用 `waitFor` / 轮询，不写固定 `sleep`；不起新的监听桩。
- **直连真库的测试只限任务 4 的那一个文件**；其余测试维持既有替身写法。真库测试不得读写 `~/.tianshu` 下的真实数据（数据根已由 `tests/setup.ts` 指到临时目录）。
- 改了哪一端的文件就跑哪一端的 lint（服务端 lint 带 `--fix`、type-aware）。
- worktree 软链态**禁止** `npx` / `npm exec` / `npm install`；跑工具用 `npm run …` 或 `node <path>/.bin/<tool>`。
- git 一律用 `/usr/bin/git`；绝不用裸 `git stash` / `git stash pop`。提交只 `git add` 本任务明示改动的文件；不推送、不动 `.github/`。
- 测试与构建命令的输出重定向到文件、单独打印退出码（`cmd > /tmp/x.log 2>&1; echo "exit=$?"`），不要用管道尾部的 `tail` 判断成败。
- 改了 `packages/*/src` 之后、跑服务端单测之前，先重建共享包 dist：`npm run sync:core -w apps/tianshu-server > /tmp/rmp-sync.log 2>&1; echo "exit=$?"`。

## 任务总览

| 任务 | 内容 | 主要文件 |
|---|---|---|
| 任务 1 | 登录时清空查询缓存（RM28） | `src-react/lib/query-cache-session.ts`（新）、`main.tsx`、`MemoryGroup.tsx` 注释 |
| 任务 2 | 七处小项收口（含 RM32） | `settings.service.ts`、core `retention.ts`、`MemoryGroup.tsx` + 两份 `settings.json`、`StorageGroup.tsx`、`memory-file.ts` / `memory-file-ipc.ts`、服务端 `transcript.module.ts` 与 spec |
| 任务 3 | 补测 | core `projector.test.ts`、新 `tests/ai/memory-write-path-binding.test.ts` |
| 任务 4 | 验收条目真库集成测试（RM30） | `vitest.config.ts`、新 `tests/ai/rm-acceptance.test.ts`、`CLAUDE.md` 一句 |

任务 1 与任务 2 都动 `MemoryGroup.tsx`，按序执行；其余任务的文件面互不相交。

---

### Task 1: 登录时清空查询缓存

**背景**：登出只重置用户 store、不清 React Query 缓存。换号登录后，上一个用户 30 秒内取过的数据（全局 `staleTime`）与 `staleTime: Infinity` 的画像缓存会被下一个用户直接命中。做法是 app 级订阅用户 store，登录用户 id 变为非 0 时清空缓存（为什么在登录时清而不是登出时清，见 spec §13.1）。

**Files:**
- Create: `apps/tianshu-desktop/src-react/lib/query-cache-session.ts`
- Modify: `apps/tianshu-desktop/src-react/main.tsx`
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/MemoryGroup.tsx`（只改 `MemoryFileRow` 上方的头注释）
- Test: `apps/tianshu-desktop/tests/ai/query-cache-session.test.tsx`

**Interfaces:**
- Consumes: `useUserStore`（`@/domains/user/store/user.store`；未登录时 `user.id` 为 0）、`QueryClient.clear()`
- Produces: `registerQueryCacheSession(client: QueryClient, store?: UseBoundStore<StoreApi<UserStore>>): void`——`main.tsx` 调用一次，不返回退订函数（app 级常驻，同 `registerQueryInvalidation`）

- [ ] **Step 1: 写失败的测试**

新文件 `apps/tianshu-desktop/tests/ai/query-cache-session.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * 登录时清空查询缓存（RM 清偿批，spec §13.1 / RM28）：用户 store 的登录 id 变为
 * 非 0 即 clear；登出（id → 0）与同用户续期不清。回归钉用真 store + 真缓存走
 * 「A 取过数据 → 登出 → B 登录重新挂载」的时序。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getAllMock = vi.hoisted(() => vi.fn());
vi.mock("@/domains/app-settings/api/settings.api", () => ({
  SettingsApi: { getAll: getAllMock },
}));

import { registerQueryCacheSession } from "@/lib/query-cache-session";
import { usePersonalizationUi } from "@/domains/ai/chat/hooks/use-personalization-ui";
import { useUserStore } from "@/domains/user/store/user.store";

const login = (id: number): void => {
  useUserStore.getState().setUserInfo({
    id,
    username: `u${id}`,
    nickname: `u${id}`,
    email: `u${id}@example.com`,
    token: `t${id}`,
  });
};

const seededClient = (): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(["sessions", "all"], [{ id: 1 }]);
  return client;
};
const cachedCount = (client: QueryClient): number =>
  client.getQueryCache().getAll().length;

describe("registerQueryCacheSession：规则", () => {
  beforeEach(() => {
    useUserStore.getState().reset();
  });

  it("登录（id 0 → 非 0）清空缓存", () => {
    const client = seededClient();
    registerQueryCacheSession(client);
    expect(cachedCount(client)).toBe(1);
    login(7);
    expect(cachedCount(client)).toBe(0);
  });

  it("登出（id → 0）不清空；同用户只改过期时间也不清空", () => {
    const client = seededClient();
    registerQueryCacheSession(client);
    login(7);
    client.setQueryData(["sessions", "all"], [{ id: 7 }]);
    useUserStore.getState().reset();
    expect(cachedCount(client)).toBe(1);
    login(7);
    // 重新登录照清（上一步登出后 id 已归 0）
    expect(cachedCount(client)).toBe(0);
    client.setQueryData(["sessions", "all"], [{ id: 7 }]);
    useUserStore.getState().setExpiration(Date.now() + 1000);
    expect(cachedCount(client)).toBe(1);
  });

  it("换号登录各清一次：7 → 登出 → 8", () => {
    const client = seededClient();
    registerQueryCacheSession(client);
    login(7);
    client.setQueryData(["personalization"], {});
    useUserStore.getState().reset();
    login(8);
    expect(cachedCount(client)).toBe(0);
  });

  it("绑定前的登录态不触发清空（启动恢复登录态）", () => {
    login(7);
    const client = seededClient();
    registerQueryCacheSession(client);
    expect(cachedCount(client)).toBe(1);
  });
});

describe("registerQueryCacheSession：回归钉（staleTime Infinity 的画像缓存）", () => {
  beforeEach(() => {
    useUserStore.getState().reset();
    getAllMock.mockReset();
  });

  it("A 取过画像 → 登出 → B 登录后重新挂载，取的是 B 的数据而不是缓存", async () => {
    const client = new QueryClient();
    registerQueryCacheSession(client);
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    getAllMock.mockResolvedValue([]);
    login(7);
    const first = renderHook(() => usePersonalizationUi(), { wrapper });
    await vi.waitFor(() => expect(getAllMock).toHaveBeenCalledTimes(1));
    first.unmount();

    useUserStore.getState().reset();
    login(8);
    getAllMock.mockResolvedValue([
      { name: "personalization.welcomeLoading", value: "false" },
    ]);
    const second = renderHook(() => usePersonalizationUi(), { wrapper });
    await vi.waitFor(() => expect(getAllMock).toHaveBeenCalledTimes(2));
    // B 的数据：A 的缓存里是缺省值 true，不重取就永远不会变成 false
    expect(second.result.current.welcomeLoading).toBe(false);
  });
});
```

接线钉放在同一个文件的第三个 describe：

```tsx
describe("registerQueryCacheSession：main.tsx 接线", () => {
  it("在 registerQueryInvalidation 之后调用一次", () => {
    const source = readFileSync(
      path.resolve(import.meta.dirname, "../../src-react/main.tsx"),
      "utf8",
    );
    const calls = source.match(/registerQueryCacheSession\(queryClient\);/g);
    expect(calls).toHaveLength(1);
    expect(source.indexOf("registerQueryInvalidation(queryClient);")).toBeLessThan(
      source.indexOf("registerQueryCacheSession(queryClient);"),
    );
  });
});
```

同文件加 `afterEach(() => { useUserStore.getState().reset(); })`（文件级），保证用例之间登录态不串。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/query-cache-session.test.tsx > /tmp/rmp-t1-red.log 2>&1; echo "exit=$?"`
Expected: FAIL——`Failed to resolve import "@/lib/query-cache-session"`（模块不存在）；接线钉同样红（`main.tsx` 里没有该调用）。

- [ ] **Step 3: 实现注册函数**

新文件 `apps/tianshu-desktop/src-react/lib/query-cache-session.ts`：

```ts
// src-react/lib/query-cache-session.ts
/**
 * 登录用户变化 → 查询缓存清空的 app 级常驻注册（RM 清偿批，spec §13.1）。
 * 登出只重置用户 store、不清 React Query 缓存：换号登录后，上一个用户
 * staleTime 内取过的数据与 staleTime: Infinity 的画像缓存会被下一个用户
 * 直接命中。main.tsx 创建 client 后调用一次。
 *
 * 清空发生在「登录」（id 变为非 0）而不是「登出」：登录时认证界面尚未挂载，
 * 清空没有观察者受影响；登出时清空会让仍挂载的组件在卸载前用空 token
 * 重取一遍。同一用户重新登录也全量重拉一次。
 */
import type { QueryClient } from "@tanstack/react-query";
import type { StoreApi, UseBoundStore } from "zustand";
import { useUserStore, type UserStore } from "@/domains/user/store/user.store";

export function registerQueryCacheSession(
  client: QueryClient,
  store: UseBoundStore<StoreApi<UserStore>> = useUserStore,
): void {
  let lastId = store.getState().user.id;
  store.subscribe((state) => {
    const nextId = state.user.id;
    if (nextId === lastId) {
      return;
    }
    lastId = nextId;
    if (nextId !== 0) {
      client.clear();
    }
  });
}
```

`UserStore` 若当前没有导出（接口是 `interface UserStore` 且未 `export`），在 `user.store.ts` 里给它加 `export`——只加这一个关键字，不动其他内容。

- [ ] **Step 4: main.tsx 接线**

在 `registerQueryInvalidation(queryClient);` 的下一行加 `registerQueryCacheSession(queryClient);`，并在 import 区补上（挨着 `registerQueryInvalidation` 的 import）。现有注释不动。

- [ ] **Step 5: 改 MemoryFileRow 的头注释**

`MemoryGroup.tsx` 里 `MemoryFileRow` 上方的注释现为：

```
/** 记忆文件行（MF，RM19）：路径 + 打开 / 显示位置 + 超限提示；信息取不到时不渲染。
 *  查询键并入 userId——登出不清全局 QueryClient 缓存，键不含用户会让下一个
 *  登录用户最长 30 秒命中前一用户的路径与动作 */
```

把后两行换成：

```
 *  查询键并入 userId——与登录时清空缓存（lib/query-cache-session.ts）互为
 *  双保险：键不含用户时，换号后的组件重挂载可能命中前一用户的路径与动作 */
```

- [ ] **Step 6: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/query-cache-session.test.tsx > /tmp/rmp-t1-green.log 2>&1; echo "exit=$?"`
Expected: PASS（规则 4 条 + 回归钉 1 条 + 接线钉 1 条）。

去掉修复的可红性确认：把 `client.clear()` 那一行临时注释掉再跑回归钉，应当红在 `toHaveBeenCalledTimes(2)`（缓存命中、不重取）；确认完恢复。

- [ ] **Step 7: 相关面回归 + lint + typecheck**

```bash
cd apps/tianshu-desktop && npm run test -- tests/ai/query-invalidate-events.test.ts tests/app-settings tests/ai/host-routing > /tmp/rmp-t1-reg.log 2>&1; echo "exit=$?"
cd apps/tianshu-desktop && npm run lint > /tmp/rmp-t1-lint.log 2>&1; echo "exit=$?"
npm run typecheck > /tmp/rmp-t1-tsc.log 2>&1; echo "exit=$?"
```

Expected: 三个 `exit=0`。

- [ ] **Step 8: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/lib/query-cache-session.ts apps/tianshu-desktop/src-react/main.tsx apps/tianshu-desktop/src-react/domains/app-settings/components/MemoryGroup.tsx apps/tianshu-desktop/src-react/domains/user/store/user.store.ts apps/tianshu-desktop/tests/ai/query-cache-session.test.tsx
/usr/bin/git commit -m "fix(settings): 登录时清空查询缓存——换号登录不再沿用上一个用户的数据（app 级订阅用户 store；RM 清偿批任务 1，spec §13.1 / RM28）"
```

`user.store.ts` 没有改动就不要 add。

---

### Task 2: 七处小项收口

每一条都是机械改动，各自带测试。**开处方前先读目标代码**——与本文件描述对不上就停手上报，不要自行发挥。

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts`（(a)）
- Modify: `packages/tianshu-core/src/session-transcript/retention.ts`（(b)）
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/MemoryGroup.tsx`、`apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json`、`apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json`（(c)）
- Modify: `apps/tianshu-server/test/core/session-transcript.spec.ts`（(d)）
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/StorageGroup.tsx`（(e)）
- Modify: `apps/tianshu-server/src/core/transcript.module.ts`；Create: `apps/tianshu-server/test/core/transcript-options.spec.ts`（(f)）
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts`、`apps/tianshu-desktop/electron/domains/ai/personalization/memory-file-ipc.ts`（(g)）
- Test: `apps/tianshu-desktop/tests/app-settings/memory-group.test.tsx`、`apps/tianshu-desktop/tests/ai/settings.service.test.ts`、`apps/tianshu-desktop/tests/ai/memory-file.test.ts`、`apps/tianshu-desktop/tests/ai/memory-file-ipc.test.ts`、`packages/tianshu-core/src/session-transcript/retention.test.ts`

**(a) `setTranscriptRetention` 收到 20 行以内。** 现函数 23 行（终审修复波加的非对象闸所致）。把「合并 patch」抽成模块级函数，函数体保持行为逐字不变：

```ts
/** 合并保留期 patch：缺席字段继承当前值（形状与取值域由调用方校验） */
function mergeTranscriptRetention(
  current: TranscriptRetention,
  patch: Partial<TranscriptRetention>,
): TranscriptRetention {
  return {
    enabled: patch.enabled === undefined ? current.enabled : patch.enabled,
    days: patch.days === undefined ? current.days : patch.days,
  };
}
```

`setTranscriptRetention` 里 `const current …` 与 `const next: TranscriptRetention = {…}` 四行换成 `const next = mergeTranscriptRetention(await this.getTranscriptRetention(), patch);`（prettier 怎么折行就怎么写）。`tests/ai/settings.service.test.ts` 的既有用例（含非对象 patch 的循环）一条不改、全部通过。

**(b) core `parseTranscriptRetention` 去掉重复调用。** 两个分派臂各写了一次 `daysOf(value.days)`：在 `return` 之前提为 `const days = daysOf(value.days);`，分派写成一行（放得下就一行，放不下按 prettier 折行）。`retention.test.ts` 的 20 行归一表一条不改。

**(c) 记忆文件行按实际错误码提示。** `MemoryFileRow` 的 `run` 现在按按钮写死错误键、丢弃实际错误。改成：抛出的错误消息里含三个记忆文件错误码之一（`MEMORY_FILE_UNAVAILABLE` / `MEMORY_FILE_OPEN_FAILED` / `MEMORY_FILE_REVEAL_FAILED`）就用它，否则回落到按钮自带的键。Electron invoke 的拒绝消息带包装前缀（`Error invoking remote method '<通道>': Error: <错误码>`），所以用 `includes` 判断。建议形态：

```ts
/** 记忆文件 IPC 面的三个错误码（memory-file-ipc.ts 抛出；invoke 的拒绝消息带包装前缀） */
const MEMORY_FILE_ERROR_CODES = [
  "MEMORY_FILE_UNAVAILABLE",
  "MEMORY_FILE_OPEN_FAILED",
  "MEMORY_FILE_REVEAL_FAILED",
] as const;

/** 实际错误码优先（消息里含码即用），否则回落到按钮自带的键 */
function memoryFileErrorKey(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return (
    MEMORY_FILE_ERROR_CODES.find((code) => message.includes(code)) ?? fallback
  );
}
```

`run` 的 `catch (error)` 里 `toast.error(t(\`settings:memory.error.${memoryFileErrorKey(error, errorKey)}\`))`。两份 `settings.json` 的 `memory.error` 各补一个键：

- zh-CN：`"MEMORY_FILE_UNAVAILABLE": "记忆文件功能当前不可用"`
- en-US：`"MEMORY_FILE_UNAVAILABLE": "The memory file feature is unavailable right now"`

`tests/app-settings/memory-group.test.tsx` 的「记忆文件行」组：
- 改「打开失败 / 显示位置失败 → 对应错误 toast」：拒绝消息用带包装前缀的真实形态（如 `Error invoking remote method 'personalization:openMemoryFile': Error: MEMORY_FILE_OPEN_FAILED`），断言 `toast.error` 收到对应键；
- 新增「文件面不可用（MEMORY_FILE_UNAVAILABLE）→ 提示不可用而不是打开失败」；
- 新增「未知错误 → 回落到按钮自带的键」；
- 「超限：显示提示（带字符上限）」改为精确断言 `settings:memory.file.overLimit:{"limit":8000}`（该文件的 i18n 桩对带插值的调用返回 `key:JSON`）。

**(d) 服务端保留期用例的清场覆盖清扫会删的文件。** `apps/tianshu-server/test/core/session-transcript.spec.ts` 的 describe 级 `afterEach` 现在只清 `999_302` / `999_312`；把由清扫负责删除的 `999_301` / `999_311` / `999_321` 也加进去（断言不动）。先确认这三个 id 确实在保留期用例里出现，对不上就停手上报。

**(e) `StorageGroup` 里同名的两个「retention」。** 状态 `const [retention, setRetention] = useState<RunRetentionSetting | null>(null)` 是执行历史保留；`.then(([storage, items, root, retentionConfig, retention]) => {…})` 的参数 `retention` 是记录文件保留期配置，遮蔽了同名状态。把状态与其 setter 改名为 `runRetention` / `setRunRetention`（文件内全部引用一并改），回调参数不动。纯改名，行为零变化；`tests/app-settings/storage-group*.test.tsx` 全部照过。

**(f) 服务端装配选项抽成可测的纯函数。** `apps/tianshu-server/src/core/transcript.module.ts` 的工厂里先取 `tianshu`、再调 `dataRootOf(configService)`（内部又取一次）。抽成导出的纯函数，工厂只做转调：

```ts
/** 装配选项（导出供单测直驱）：config.yml 的 tianshu 段未写 transcript 时
 *  retention 回落缺省（RM9）；数据根与 HooksModule 的 dataRootOf 同一解析 */
export function transcriptOptionsOf(
  get: <T>(key: string, defaultValue: T) => T,
): SessionTranscriptOptions {
  const tianshu = get<TianshuConfig>(
    'tianshu',
    TianshuConfigEntity.getDefault(),
  );
  return {
    dataRoot: resolveDataRoot(tianshu.dataRoot),
    appVersion: String(
      get<SwaggerConfig>('swagger', SwaggerConfig.getDefault()).version,
    ),
    retention: tianshu.transcript ?? TianshuTranscriptConfig.getDefault(),
  };
}
```

工厂写成 `useFactory: (configService: ConfigService) => transcriptOptionsOf(configService.get.bind(configService))`——`ConfigService.get` 是重载签名，绑定时类型对不上就把参数类型换成 `Pick<ConfigService, 'get'>` 并在函数里用 `get.get(...)`。`dataRootOf` 保留（HooksModule 在用）。

新文件 `apps/tianshu-server/test/core/transcript-options.spec.ts`（jest，三条）：

```ts
import { TianshuTranscriptConfig } from 'src/commons/config/tianshu-config.entity';
import { transcriptOptionsOf } from 'src/core/transcript.module';

const getOf = (tianshu: Record<string, unknown>) => <T,>(key: string, def: T): T =>
  (key === 'tianshu' ? (tianshu as T) : def);

describe('transcriptOptionsOf', () => {
  it('config.yml 缺 transcript 段：retention 回落缺省（开启 30 天，RM9）', () => {
    const options = transcriptOptionsOf(getOf({ dataRoot: '/tmp/rmp-root' }));
    expect(options.retention).toEqual(TianshuTranscriptConfig.getDefault());
  });

  it('写了 transcript 段：原样透传', () => {
    const options = transcriptOptionsOf(
      getOf({
        dataRoot: '/tmp/rmp-root',
        transcript: { retention: { enabled: false, days: 7 } },
      }),
    );
    expect(options.retention).toEqual({ retention: { enabled: false, days: 7 } });
  });

  it('数据根经 resolveDataRoot 解析', () => {
    const options = transcriptOptionsOf(getOf({ dataRoot: '' }));
    expect(options.dataRoot).toBeTruthy();
  });
});
```

第三条按 `resolveDataRoot('')` 的实际语义写断言（读 `src/commons/util/path.util.ts`）；返回值形态以 `SessionTranscriptOptions.retention` 的类型为准，对不上就停手上报。

**(g) 记忆文件补建以影子行原文为底（RM32）。** 文件缺席时「取信息 / 打开 / 显示位置」会补建文件，现底稿是 `loadPersonalization(userId).memoryProfile`——已截到 8000 字符的生效副本；影子行超过上限时补建出来的文件会丢掉超出部分。`memory-file.ts` 加：

```ts
/** 影子行原文（与启动回填同源，未经读侧归一与截限）：记忆文件缺席时补建的底稿。
 *  先找当前用户的画像行，找不到再找旧全局键的行；都没有返回 null */
export async function readShadowProfile(userId: number): Promise<string | null> {
  const names = [memoryProfileKeyFor(userId), PERSONALIZATION_KEYS.memoryProfile];
  const map = await getAppOptionMap(prisma.option, names).catch(() => new Map<string, string>());
  for (const name of names) {
    const raw = map.get(name);
    if (raw !== undefined) {
      return normalizeMemoryText(raw);
    }
  }
  return null;
}
```

`getAppOptionMap` 的签名与 `PERSONALIZATION_KEYS` 的 import 来源以 `option-store.ts` / `personalization.config.ts` 现状为准（`memory-file.ts` 已经从这两个模块取东西，照既有写法补；`option-store.ts` 自身不改）。`ensureMemoryFile` 补建之后按实际内容返回 `overLimit`（现在是写死的 `false`）。`memory-file-ipc.ts` 的 `fileInfo`：

```ts
  async fileInfo(userId: number): Promise<MemoryFileInfo | null> {
    // 补建底稿取影子行原文（RM32）：生效副本已截到 8000 字符，
    // 超限画像用它补建会丢掉超出部分；影子行也没有才回落生效副本
    const shadow = await readShadowProfile(userId);
    const fallback =
      shadow ?? (await loadPersonalization(userId)).memoryProfile;
    return ensureMemoryFile(userId, fallback);
  }
```

先写红测试再改：`tests/ai/memory-file.test.ts` 或 `tests/ai/memory-file-ipc.test.ts`（看哪个文件的桩更顺手）加「影子行 9000 字符、文件缺席：补建出的文件是 9000 字符全文，`overLimit` 为 true」；现有「补建空画像也建空文件」之类用例保持通过。

- [ ] **Step 1: 逐条先红后绿**

按 (a) → (g) 的顺序，每条先写或改测试、跑一次看红，再改代码看绿。(a)(b)(e) 是纯重构，红绿靠既有用例不回归 + lint；(c)(f)(g) 有新用例，要有红跑证据。

```bash
cd apps/tianshu-desktop && npm run test -- tests/app-settings tests/ai/settings.service.test.ts tests/ai/memory-file.test.ts tests/ai/memory-file-ipc.test.ts > /tmp/rmp-t2-dsk.log 2>&1; echo "exit=$?"
npm run test:packages -- retention > /tmp/rmp-t2-pkg.log 2>&1; echo "exit=$?"
```

- [ ] **Step 2: 重建共享包 dist，跑服务端**

```bash
npm run sync:core -w apps/tianshu-server > /tmp/rmp-sync.log 2>&1; echo "exit=$?"
npm run test -w apps/tianshu-server -- test/core/transcript-options.spec.ts test/core/session-transcript.spec.ts > /tmp/rmp-t2-srv.log 2>&1; echo "exit=$?"
```

Expected: 三个 `exit=0`；`transcript-options.spec.ts` 3 条、`session-transcript.spec.ts` 17 条全过。服务端 jest 的 pretest 有「dist 新鲜度」门禁（按 mtime 比较 openapi.json 与 `dist/src`），被挡就跑 `rtk proxy node scripts/export-openapi.mjs`（在 `apps/tianshu-server` 下）重导出，内容零差异、不提交。

- [ ] **Step 3: lint + typecheck + drift**

```bash
cd apps/tianshu-desktop && npm run lint > /tmp/rmp-t2-lint.log 2>&1; echo "exit=$?"
cd apps/tianshu-desktop && npm run lint -w apps/tianshu-server > /tmp/rmp-t2-lint-srv.log 2>&1; echo "exit=$?"
rtk proxy node node_modules/.bin/eslint packages/tianshu-core/src/session-transcript/retention.ts > /tmp/rmp-t2-lint-pkg.log 2>&1; echo "exit=$?"
npm run typecheck > /tmp/rmp-t2-tsc.log 2>&1; echo "exit=$?"
npm run check:drift > /tmp/rmp-t2-drift.log 2>&1; echo "exit=$?"
```

Expected: 五个 `exit=0`。lint 报 prettier 格式问题时只对本任务改动的文件定点 `--fix`。drift 若因 `personalization.repo.ts` 之外的本批文件增长而告警，停手上报（不要自行 `--rebase`）。

- [ ] **Step 4: 提交**

按改动面分三笔提交，便于回看：

```bash
# 1) 桌面主进程与 core
/usr/bin/git add packages/tianshu-core/src/session-transcript/retention.ts apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts apps/tianshu-desktop/electron/domains/ai/personalization/memory-file-ipc.ts apps/tianshu-desktop/tests/ai/memory-file.test.ts apps/tianshu-desktop/tests/ai/memory-file-ipc.test.ts
/usr/bin/git commit -m "refactor(rm): 保留期写入口与归一的收口、记忆文件补建改以影子行原文为底（RM 清偿批任务 2 a / b / g，RM32）"
# 2) 渲染层
/usr/bin/git add apps/tianshu-desktop/src-react/domains/app-settings/components/MemoryGroup.tsx apps/tianshu-desktop/src-react/domains/app-settings/components/StorageGroup.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json apps/tianshu-desktop/tests/app-settings/memory-group.test.tsx
/usr/bin/git commit -m "fix(settings): 记忆文件行按实际错误码提示（补「不可用」文案）、StorageGroup 两个同名 retention 改名（RM 清偿批任务 2 c / e）"
# 3) 服务端
/usr/bin/git add apps/tianshu-server/src/core/transcript.module.ts apps/tianshu-server/test/core/transcript-options.spec.ts apps/tianshu-server/test/core/session-transcript.spec.ts
/usr/bin/git commit -m "refactor(server): 会话记录装配选项抽成纯函数并补测回落分支、保留期用例清场覆盖清扫会删的文件（RM 清偿批任务 2 d / f）"
```

只 add 实际改动过的文件；`settings.service.test.ts` 若没有改动就不要 add。

---

### Task 3: 补测

**Files:**
- Test: `packages/tianshu-core/src/session-transcript/projector.test.ts`（追加两条）
- Test: `apps/tianshu-desktop/tests/ai/memory-write-path-binding.test.ts`（新）

**(h) core `sweepExpired` 的两条防御分支没有用例。** 在 `projector.test.ts` 的 `describe("sweepExpired（RM 批：按龄清理，spec 2026-12-22 §4.2）")` 里追加：

文件层对「不存在」是宽容的（目录不存在返回空表、文件不存在 mtime 记 -1），所以两条分支都要用「不是 ENOENT 的错误」才能走到：

1. **目录读不出来（外层 catch）**：让记录目录的位置上是一个普通文件（`writeFileSync(path.join(父目录, "blocked"), "")`，再用它当记录目录建一个新的投影器实例）——`readdir` 报 `ENOTDIR` 上抛；`sweepExpired(30)` 返回 0，且告警里出现 `sweepExpired` 自己的文案「会话记录过期清扫失败」。目录不存在时返回 0 且**不告警**，也钉一条。
2. **单个文件 stat 失败（逐 stat catch）**：记录目录里先放一个普通文件 `blocker`，再建软链 `<sessionId>.jsonl` → `blocker/x`（`stat` 跟随软链解析到「普通文件下面的路径」，报 `ENOTDIR` 而不是 `ENOENT`），另放一个真正过期的文件；`sweepExpired(30)` 返回 1（只删了真文件），告警里出现 `listExpired` 的文案「会话记录文件时间读取失败」。

软链这条在 win32 上跳过（vitest 的 `it.skipIf(process.platform === "win32")`）。这两条钉的是既有行为，写完应当直接绿；为确认它们有牙，把对应的 `catch` 临时改成 `throw` 各跑一次，应当红。

**(i) 画像写入口的接线钉。** RM-T5 把 `memory.service.ts` 与 `memory-scheduler.ts` 的画像写入收敛到 `persistPersonalizationOption`（先写文件、成功后落影子行），但没有测试钉住「没有绕回 `setAppOption` 直写 option」。新文件 `apps/tianshu-desktop/tests/ai/memory-write-path-binding.test.ts`（源码绑定测试，先例见同目录 `hooks-wiring.test.ts`）：读这两个源文件，断言

- `memory.service.ts`：注入给 MemoryService 的 `save` 是 `persistPersonalizationOption`（读源码确认实际写法——形如 `save: persistPersonalizationOption`），且文件里没有任何 `setAppOption(` 调用把 `memoryProfileKeyFor(…)` 作为键；
- `memory-scheduler.ts`：整理产出的落盘调用是 `persistPersonalizationOption(memoryProfileKeyFor(userId), …)`，同样没有用 `setAppOption` 写画像键。

断言用「正则在场」加「正则不在场」两种；正则按源码实际形态写，写完做一次可红性确认（在脑内把调用名换回 `setAppOption`，正则必须失配）。

- [ ] **Step 1: 写测试并跑绿**

```bash
npm run test:packages -- projector > /tmp/rmp-t3-pkg.log 2>&1; echo "exit=$?"
cd apps/tianshu-desktop && npm run test -- tests/ai/memory-write-path-binding.test.ts > /tmp/rmp-t3-dsk.log 2>&1; echo "exit=$?"
```

- [ ] **Step 2: lint**

```bash
rtk proxy node node_modules/.bin/eslint packages/tianshu-core/src/session-transcript/projector.test.ts apps/tianshu-desktop/tests/ai/memory-write-path-binding.test.ts > /tmp/rmp-t3-lint.log 2>&1; echo "exit=$?"
```

packages 与桌面的测试文件分属两个 eslint 根（packages 在仓根跑、桌面在 `apps/tianshu-desktop` 下跑），按「改哪端跑哪端」各跑一次。

- [ ] **Step 3: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/session-transcript/projector.test.ts apps/tianshu-desktop/tests/ai/memory-write-path-binding.test.ts
/usr/bin/git commit -m "test(rm): 补保留期清扫两条防御分支的用例与画像写入口的接线钉（RM 清偿批任务 3）"
```

---

### Task 4: 验收条目真库集成测试

**背景**：RM spec §11 的 1、2、4、6、7、9 是人工验收步骤，本批之前只按代码与单测核对。桌面 vitest 里其实可以直连真库——`vitest.config.ts` 给 `better-sqlite3` 登记了指向 `.native-node` 副本的别名，但 Prisma 的适配器 `@prisma/adapter-better-sqlite3` 默认被外部化，它的 `require("better-sqlite3")` 不经别名、吃到 Electron ABI 的那一份而报 `NODE_MODULE_VERSION` 不匹配。把适配器内联进转换图即可（控制器已用一次性探针验证：迁移 0 → 19、保留期清扫真删文件、记忆文件真落盘）。

**Files:**
- Modify: `apps/tianshu-desktop/vitest.config.ts`
- Create: `apps/tianshu-desktop/tests/ai/rm-acceptance.test.ts`
- Modify: `CLAUDE.md`（「双 ABI 常备」那一条末尾加一句）

- [ ] **Step 1: vitest 配置内联适配器**

`vitest.config.ts` 的 `test` 块里，在 `setupFiles` 之后加：

```ts
    server: {
      deps: {
        // 真库集成测试（RM 清偿批，spec §13.4）：Prisma 的 better-sqlite3 适配器
        // 默认被外部化、其 require 不经上面的 better-sqlite3 别名——内联后
        // 才能吃到 .native-node 的 node-ABI 副本（先例 tests/ai/rm-acceptance.test.ts）
        inline: ["@prisma/adapter-better-sqlite3"],
      },
    },
```

同时把别名上方那段注释里的「vitest 全依赖图…改吃 .native-node 的 node-ABI 副本」补一句「（适配器须内联，见 test.server.deps.inline）」。

- [ ] **Step 2: 写集成测试**

新文件 `apps/tianshu-desktop/tests/ai/rm-acceptance.test.ts`。文件头的桩与迁移照下面的骨架（已验证可跑）：

```ts
/**
 * RM spec §11 的验收条目——真库集成（RM 清偿批，spec §13.4 / RM30）。
 * 临时数据根（tests/setup.ts）上的真库：跑迁移建表，经真实的 option-store、
 * IPC 处理器、会话记录门面与文件系统走通验收链路。不用替身，不改 ~/.tianshu。
 * §11.5（无头端配置）由服务端 spec 覆盖；§11.8（备份档）由 tests/ai/backup 覆盖；
 * 设置页上的点击与输入由组件测试覆盖。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => "/tmp/tianshu-acceptance-user-data"),
    getAppPath: vi.fn(() => "/tmp/tianshu-acceptance-app"),
    isPackaged: false,
    getName: vi.fn(() => "tianshu"),
    getVersion: vi.fn(() => "0.0.0-test"),
    on: vi.fn(),
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
```

`SettingsService` 的构造函数还可能用到别的 electron 成员（照 `tests/ai/settings.service.test.ts` 的 electron 桩补齐，缺了就补，不要改生产代码）。之后：

```ts
import { ipcMain } from "electron";
import Log from "../../electron/commons/Log";
import { Constants } from "../../electron/Constants";
import prisma from "../../electron/commons/prisma-client";
import { memoryUserDir, transcriptsDir } from "../../electron/commons/paths";
import { runMigrations } from "../../electron/infrastructure/migrations/runner";
import SettingsService from "../../electron/domains/app-settings/settings.service";
import { sessionTranscripts } from "../../electron/domains/ai/chat/session-transcript";
import { MemoryFileService } from "../../electron/domains/ai/personalization/memory-file-ipc";
import { backfillMemoryFiles, installMemoryFile } from "../../electron/domains/ai/personalization/memory-file";
import { loadPersonalization } from "../../electron/domains/ai/personalization/personalization.repo";

/** 取 ipcMain.handle 登记的处理器（直调时首位传 undefined 占事件位） */
const handlerOf = (channel: string) =>
  vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === channel)?.[1] as (
    ...args: unknown[]
  ) => unknown;

const DAY_MS = 24 * 60 * 60 * 1000;
const aged = (file: string, daysAgo: number): void => {
  const at = new Date(Date.now() - daysAgo * DAY_MS);
  utimesSync(file, at, at);
};
const putFile = (sessionId: number, lines: string[], daysAgo: number): string => {
  const dir = transcriptsDir();
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sessionId}.jsonl`);
  writeFileSync(file, lines.join("\n") + "\n");
  aged(file, daysAgo);
  return file;
};
```

`Constants` 的 import 名以 `electron/Constants.ts` 现状为准（库版本是 `DATABASE_VERSION = 19` 那个静态成员）。`beforeAll`：`await runMigrations(<库版本>)` 并断言 `result.from === 0`；`installMemoryFile({ userDir: memoryUserDir })`；`new SettingsService()`。`afterEach`：清空记录目录（`rmSync(transcriptsDir(), { recursive: true, force: true })`）、清各 `Log` 桩、把保留期写回缺省（`handlerOf("settings:setTranscriptRetention")(undefined, { enabled: true, days: 30 })`）。

用例（每条对应 spec §11 的条目号写在 `it` 标题里；会话 id 用 91 万段、用户 id 用 4201 起，避免互相影响）：

1. **§11.1 过期文件被删、会话仍在、同步后由库回填重建**：真库里建一行工作空间与会话、一条 user 消息（必填字段按 `prisma/schema.prisma` 给最小值）；把该会话的记录文件 mtime 改到 31 天前；`sessionTranscripts().sweepExpired()` 返回 1、文件不在了；`prisma.session.findUnique` 仍查得到这行会话；`await sessionTranscripts().sync(sessionId)` 返回路径、文件重新出现且内容含那条消息的文本。
2. **§11.2 29 天前的文件不动；有未收尾回合的会话文件不动**：一个 29 天前的文件；另一个会话先 `await sessionTranscripts().sync(sessionId)` 建出文件，再 `await sessionTranscripts().turnHooks().turnStart(sessionId, { turnKey: "t1", kind: "send", resumed: false })`（与 core `sweepExpired` 组「未收尾回合的会话跳过」用例同款——未收尾回合是投影器的进程内状态，直接往文件里写 `turn_start` 行不算数），然后把它的 mtime 改到 40 天前；`sweepExpired()` 返回 0，两个文件都在。
3. **§11.3 的写入段：关闭后不清扫；改天数后立即清扫一次**：放一个 10 天前的文件；`handlerOf("settings:setTranscriptRetention")(undefined, { enabled: false })` 后 `sweepExpired()` 返回 0、文件仍在；再 `handlerOf(…)(undefined, { enabled: true, days: 7 })`，不等手动清扫，用 `vi.waitFor` 断言文件被删（写设置后门面自己扫了一次）；`handlerOf("settings:getTranscriptRetention")(undefined)` 返回 `{ enabled: true, days: 7 }`。
4. **§11.4 配置行是坏 JSON：不清扫、告警一次、设置页读到关闭**：放一个 40 天前的文件；`handlerOf("settings:set")(undefined, "transcriptsRetention", "{bad json")`；两次 `sweepExpiredWithInfo()` 都是 `{ removed: 0, days: null }`、文件仍在；`Log.warn` 里保留期相关的告警恰一次；`handlerOf("settings:getTranscriptRetention")(undefined)` 返回 `{ enabled: false, days: 30 }`。
5. **§11.6 升级回填：库内既有画像落成文件、幂等；旧全局键的用户经首次带 userId 读取后也有文件**：option 表写 `personalization.4201.memoryProfile`（正文 `user 4201 profile`）与旧全局键 `personalization.memoryProfile`（正文 `legacy profile`）；`backfillMemoryFiles(prisma.option)` 返回 1，`memory/<数据根分组>/4201/memory.md` 内容等于 `user 4201 profile`；再跑一次返回 0。然后 `await loadPersonalization(4202)`（旧全局行搬入用户命名空间）后 `new MemoryFileService().fileInfo(4202)` 返回的路径下文件内容等于 `legacy profile`。POSIX 下断言用户目录权限 0700、文件 0600（`statSync(...).mode & 0o777`）。
6. **§11.7 外部改文件后不重启即生效**：往 4201 的 `memory.md` 写 `edited externally`；`handlerOf("settings:getAll")(undefined)` 返回的行里 `personalization.4201.memoryProfile` 的值等于 `edited externally`；`loadPersonalization(4201).memoryProfile` 同。
7. **§11.9 超限：注入用前 8000 字符、提示超限、文件不被改写**：往 4201 的 `memory.md` 写 9000 个字符；`loadPersonalization(4201).memoryProfile.length === 8000`；`new MemoryFileService().fileInfo(4201)` 的 `overLimit === true`；文件仍是 9000 字符。

- [ ] **Step 3: 跑新文件**

```bash
cd apps/tianshu-desktop && npm run test -- tests/ai/rm-acceptance.test.ts > /tmp/rmp-t4.log 2>&1; echo "exit=$?"
```

Expected: PASS 7 条。红在夹具上（缺表、缺必填列、记录行格式）先修夹具；红在生产代码的缺陷上**停手上报**，不要改生产代码迁就测试。

- [ ] **Step 4: 全量桌面单测确认内联适配器没有副作用**

```bash
cd apps/tianshu-desktop && rtk proxy node ../../node_modules/.bin/vitest run > /tmp/rmp-t4-full.log 2>&1; echo "exit=$?"
```

Expected: `exit=0`，通过数 = 基线 7494 + 本批新增（任务 1 的 6 条 + 任务 2 / 3 新增 + 本文件 7 条），写进报告。

- [ ] **Step 5: lint + typecheck；CLAUDE.md 补一句**

```bash
cd apps/tianshu-desktop && npm run lint > /tmp/rmp-t4-lint.log 2>&1; echo "exit=$?"
npm run typecheck > /tmp/rmp-t4-tsc.log 2>&1; echo "exit=$?"
```

`CLAUDE.md`「构建注意事项」里「**勿再手动 `npm rebuild better-sqlite3` 来回切换 ABI**……」那一条的上一条（「双 ABI 常备」）末尾追加一句：`真库集成测试的先例是 \`tests/ai/rm-acceptance.test.ts\`——vitest 配置把 \`@prisma/adapter-better-sqlite3\` 内联（否则它的 require 不经别名、吃到 Electron ABI 那一份），测试里对临时数据根跑 \`runMigrations\` 建表，electron 用 \`vi.mock\` 桩`。只加这一句，不动该条其他内容（该文件行很长，用唯一子串替换）。

- [ ] **Step 6: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/vitest.config.ts apps/tianshu-desktop/tests/ai/rm-acceptance.test.ts CLAUDE.md
/usr/bin/git commit -m "test(desktop): RM spec §11 验收条目落成真库集成测试——vitest 内联 Prisma 的 SQLite 适配器打通桌面单测直连真库（RM 清偿批任务 4，RM30）"
```

---

## 自检清单（控制器与审阅者用）

- spec 覆盖：§13.1 → 任务 1；§13.2（RM29）→ 不改代码，裁定留痕；§13.3（RM32）→ 任务 2 (g)；§13.4（RM30）→ 任务 4；§13.5 → 不做。
- 任务 1 的回归钉在去掉 `client.clear()` 时必红（任务 1 Step 6 的可红性确认）。
- 任务 2 (a) 之后 `setTranscriptRetention` 不超过 20 行；(b) 之后 `parseTranscriptRetention` 不超过 20 行。
- 任务 4 的测试不出现 `~/.tianshu` 真实路径（数据根全部来自 `transcriptsDir()` / `memoryUserDir()` 在临时根下的解析）。
- `option-store.ts` / `ipc-channels.ts` 的 import 区没有新增行；`memory-file.ts` 的 import 列表里没有 `commons/paths`。
