# 记录保留期与个人记忆本地文件（RM 批）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给会话记录文件加上可配置的过期清理（缺省开启 30 天），并把画像记忆迁到每用户一份的本地 `memory.md`（文件即真源、可手工编辑）。

**Architecture:** 保留期的归一与按龄清扫单份在 `@tianshu/core/session-transcript`，桌面（option 行 + 设置页）与无头端（`config.yml`）各自装配、共用同一语义。记忆文件面单份在桌面主进程 `personalization/memory-file.ts`：读入口叠加文件值、四个写入口收敛到一处，目录解析经显式注册注入（模块不静态依赖 electron）。

**Tech Stack:** TypeScript、Node 内建 `fs`、Electron（主进程 `shell` / `ipcMain`）、React 19 + react-query、Vitest（packages / 桌面）、Jest（服务端）。

**Spec:** `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md`（两部分：§4 RP 记录保留期、§5 MF 个人记忆文件；裁定编号 RM1–RM21，见 spec §12）

## Global Constraints

以下是 spec 与本仓库对每个任务都生效的约束（任务正文不重复）：

- 代码注释与文档用中文；标识符、通道名、错误码保持原文。所有文件名 `kebab-case`；函数只做一件事、不超过 20 行；同一逻辑重复两次及以上即抽取。
- **i18n**：用户可见文案一律 `t()`，`zh-CN` 与 `en-US` 的 `settings.json` 同批补齐；同一命名空间里禁止顶层 key 与嵌套对象 key 重名。
- **禁止硬编码主题色**：只用既定类（`text-muted-foreground`、`border-border/50`、`bg-card`、`hover:bg-primary-subtle hover:text-primary hover:border-primary/30` 等）。
- **不新增依赖**（packages / 桌面 / 服务端都不加）；**不改数据库 schema**（不新增迁移步骤）。
- **core 子路径模块**（`packages/tianshu-core/src/session-transcript/`）只用 Node 内建，不进主 barrel；禁用 `enum` 与构造参数属性；core 源码内 import 一律相对路径。renderer 与 mobile 不得 import core 子路径。
- `electron/domains/app-settings/option-store.ts` 与 `electron/commons/ipc-channels.ts` **不得新增任何值导入**（前者在 uitest E2E 冒烟的 plain-node 模块图内，后者零依赖）。
- `electron/domains/ai/personalization/memory-file.ts` **不得静态 import** `commons/paths.ts`（它 import electron）；目录解析只经 `installMemoryFile` 注册注入。
- 主进程的「用户显式动作」失败以错误码字符串抛出（`TRANSCRIPT_RETENTION_INVALID`、`MEMORY_FILE_UNAVAILABLE`、`MEMORY_FILE_OPEN_FAILED`、`MEMORY_FILE_REVEAL_FAILED`），渲染层映射 i18n 文案。
- **测试不依赖真实时间等待**：保留期用例用 `utimesSync` 改文件 mtime；定时器用例用 `vi.useFakeTimers()` 或 spy；不起新的监听桩。
- 改了哪一端的文件就跑哪一端的 lint（服务端 lint 带 `--fix`、type-aware）。
- worktree 软链态**禁止** `npx` / `npm exec` / `npm install`；跑工具用 `npm run …` 或 `node <path>/.bin/<tool>`。
- git 一律用 `/usr/bin/git`；绝不用裸 `git stash` / `git stash pop`。提交只 `git add` 本任务明示改动的文件；不推送、不动 `.github/`。
- 测试与构建命令的输出重定向到文件、单独打印退出码（`cmd > /tmp/x.log 2>&1; echo "exit=$?"`），不要用管道尾部的 `tail` 判断成败。
- 改了 `packages/*/src` 之后、跑服务端单测之前，先重建共享包 dist：`npm run sync:core -w apps/tianshu-server > /tmp/rm-sync.log 2>&1; echo "exit=$?"`（服务端经 `@tianshu/core/dist/…` 消费）。

## 常用命令

| 用途 | 命令（在仓库根执行） |
|---|---|
| packages 单测（子集） | `npm run test:packages -- <过滤串> > /tmp/rm-pkg.log 2>&1; echo "exit=$?"` |
| 桌面单测（子集） | `npm run test -w apps/tianshu-desktop -- <测试文件路径> > /tmp/rm-dsk.log 2>&1; echo "exit=$?"` |
| 服务端单测（子集） | `npm run test -w apps/tianshu-server -- <测试文件路径> > /tmp/rm-srv.log 2>&1; echo "exit=$?"` |
| 桌面 lint | `cd apps/tianshu-desktop && npm run lint > /tmp/rm-lint-dsk.log 2>&1; echo "exit=$?"` |
| packages lint | `rtk proxy node node_modules/.bin/eslint <改动文件…> > /tmp/rm-lint-pkg.log 2>&1; echo "exit=$?"` |
| 服务端 lint | `npm run lint -w apps/tianshu-server > /tmp/rm-lint-srv.log 2>&1; echo "exit=$?"` |
| 桌面类型检查 | `npm run typecheck > /tmp/rm-tsc.log 2>&1; echo "exit=$?"` |
| drift 巡检 | `npm run check:drift > /tmp/rm-drift.log 2>&1; echo "exit=$?"` |

## 文件结构

| 任务 | 新建 | 修改 |
|---|---|---|
| RM-T1 | `packages/tianshu-core/src/session-transcript/retention.ts`、`retention.test.ts` | `file-store.ts`、`file-store.test.ts`、`projector.ts`、`projector.test.ts`、`index.ts` |
| RM-T2 | — | `option-store.ts`、`chat/session-transcript.ts`、`settings.service.ts`、`ipc-channels.ts`、`Application.ts`；测试 `tests/ai/session-transcript.test.ts`、`tests/ai/settings.service.test.ts`、`tests/app-settings/option-repo-reserved.test.ts`、`tests/commons/ipc-channels.test.ts` |
| RM-T3 | `tests/app-settings/storage-group-transcript-retention.test.tsx` | `api/settings.api.ts`、`components/StorageGroup.tsx`、两份 `settings.json`；测试 `tests/app-settings/settings-entry.test.tsx`、`tests/app-settings/memory-group.test.tsx` |
| RM-T4 | — | `tianshu-config.entity.ts`、`transcript.module.ts`、`session-transcript.service.ts`、`src/config/config.yml`；测试 `test/core/session-transcript.spec.ts` |
| RM-T5 | `electron/domains/ai/personalization/memory-file.ts`、`tests/ai/memory-file.test.ts` | core `personalization-config.ts`、桌面 `personalization.config.ts`、`commons/paths.ts`、`personalization.repo.ts`、`memory.service.ts`、`memory-scheduler.ts`、`settings.service.ts`、`Application.ts`、`backup/snapshot.ts`；测试 `tests/ai/settings.service.test.ts`、`tests/ai/backup/snapshot.test.ts`、`tests/commons/paths.test.ts`、core `personalization-budget.test.ts`；drift 基线 `packages/tianshu-core/scripts/drift-manifest.json` |
| RM-T6 | `electron/domains/ai/personalization/memory-file-ipc.ts`、`tests/ai/memory-file-ipc.test.ts` | `api/memory.api.ts`、`components/MemoryGroup.tsx`、`ipc-channels.ts`、`Application.ts`、两份 `settings.json`；测试 `tests/app-settings/memory-group.test.tsx`、`tests/app-settings/memory-i18n.test.ts`、`tests/commons/ipc-channels.test.ts` |
| RM-T7 | — | `CLAUDE.md`、`docs/architecture/glossary.md` |

---

### Task 1: core——保留期归一、文件 mtime、按龄清扫（RM-T1）

**Files:**
- Create: `packages/tianshu-core/src/session-transcript/retention.ts`
- Create: `packages/tianshu-core/src/session-transcript/retention.test.ts`
- Modify: `packages/tianshu-core/src/session-transcript/file-store.ts`
- Modify: `packages/tianshu-core/src/session-transcript/file-store.test.ts`
- Modify: `packages/tianshu-core/src/session-transcript/projector.ts`
- Modify: `packages/tianshu-core/src/session-transcript/projector.test.ts`
- Modify: `packages/tianshu-core/src/session-transcript/index.ts`

**Interfaces:**
- Consumes: 投影器现有的 `store`（`listSessionIds` / `remove`）、`queue`（每会话尾链）、`openTurns`（未收尾回合表）、`clock()`（`deps.now` 注入）、`removeUnlocked(sessionId)`、`warn(sessionId, message, error)`。
- Produces（后续任务依赖，名称与签名逐字使用）:
  - `parseTranscriptRetention(raw: unknown): TranscriptRetentionParse`，其中 `TranscriptRetentionParse = { retention: { enabled: boolean; days: number }; malformed: boolean }`
  - `isTranscriptRetentionValid(value: unknown): value is TranscriptRetention`
  - 常量 `DEFAULT_TRANSCRIPT_RETENTION`、`TRANSCRIPT_RETENTION_DAYS_MIN`（1）、`TRANSCRIPT_RETENTION_DAYS_MAX`（3650）
  - `TranscriptFileStore.modifiedAt(sessionId: number): Promise<number>`
  - `SessionTranscriptProjector.sweepExpired(retentionDays: number): Promise<number>`
  - 子路径出口 `@tianshu/core/session-transcript` 导出以上全部（服务端经 `@tianshu/core/dist/session-transcript` 消费）。

- [x] **Step 1: 写归一函数的失败测试**

新建 `packages/tianshu-core/src/session-transcript/retention.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TRANSCRIPT_RETENTION,
  TRANSCRIPT_RETENTION_DAYS_MAX,
  isTranscriptRetentionValid,
  parseTranscriptRetention,
  type TranscriptRetentionParse,
} from "./retention";

const on = (days: number): TranscriptRetentionParse => ({
  retention: { enabled: true, days },
  malformed: false,
});
const off = (days: number): TranscriptRetentionParse => ({
  retention: { enabled: false, days },
  malformed: false,
});
/** 行在场却读不出可信配置：按关闭处理并标记 malformed（宁可不删，RM3） */
const broken: TranscriptRetentionParse = {
  retention: { enabled: false, days: 30 },
  malformed: true,
};

/** spec 2026-12-22 §4.1 归一表逐行 */
const cases: Array<[string, unknown, TranscriptRetentionParse]> = [
  ["缺席 = 缺省", undefined, on(30)],
  ["缺省对象", '{"enabled":true,"days":30}', on(30)],
  ["对象入参（无头端 config.yml）", { enabled: true, days: 7 }, on(7)],
  ["显式关闭", '{"enabled":false,"days":30}', off(30)],
  ["关闭且天数超上限：夹到 3650", '{"enabled":false,"days":9000}', off(3650)],
  ["关闭且天数不可用：回落缺省", '{"enabled":false,"days":"x"}', off(30)],
  ["days 缺席", '{"enabled":true}', on(30)],
  ["days 非整数：取整", '{"enabled":true,"days":30.7}', on(30)],
  ["days 超上限：夹到 3650", '{"enabled":true,"days":99999}', on(3650)],
  ["下界 1 合法", '{"enabled":true,"days":1}', on(1)],
  ["days 为 0", '{"enabled":true,"days":0}', broken],
  ["days 为负", '{"enabled":true,"days":-5}', broken],
  ["days 为字符串", '{"enabled":true,"days":"30"}', broken],
  ["enabled 为字符串", '{"enabled":"false","days":30}', broken],
  ["行不是 JSON", "enabled", broken],
  ["行是空串", "", broken],
  ["行是 JSON 数字", "30", broken],
  ["行是 JSON 数组", "[30]", broken],
  ["行是 JSON null", "null", broken],
];

describe("parseTranscriptRetention（spec 2026-12-22 §4.1）", () => {
  it.each(cases)("%s", (_label, raw, expected) => {
    expect(parseTranscriptRetention(raw)).toEqual(expected);
  });

  it("缺省常量：开启 30 天；取值域 [1, 3650]", () => {
    expect(DEFAULT_TRANSCRIPT_RETENTION).toEqual({ enabled: true, days: 30 });
    expect(TRANSCRIPT_RETENTION_DAYS_MAX).toBe(3650);
  });

  it("每次返回新对象：调用方改动不污染缺省常量", () => {
    const first = parseTranscriptRetention(undefined).retention;
    first.enabled = false;
    expect(parseTranscriptRetention(undefined).retention.enabled).toBe(true);
    expect(DEFAULT_TRANSCRIPT_RETENTION.enabled).toBe(true);
  });

  it("isTranscriptRetentionValid：两字段齐全且 days 为 [1, 3650] 内的整数才为真", () => {
    expect(isTranscriptRetentionValid({ enabled: true, days: 1 })).toBe(true);
    expect(isTranscriptRetentionValid({ enabled: false, days: 3650 })).toBe(true);
    expect(isTranscriptRetentionValid({ enabled: true, days: 0 })).toBe(false);
    expect(isTranscriptRetentionValid({ enabled: true, days: 3651 })).toBe(false);
    expect(isTranscriptRetentionValid({ enabled: true, days: 1.5 })).toBe(false);
    expect(isTranscriptRetentionValid({ enabled: "true", days: 30 })).toBe(false);
    expect(isTranscriptRetentionValid({ enabled: true })).toBe(false);
    expect(isTranscriptRetentionValid(null)).toBe(false);
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `npm run test:packages -- retention > /tmp/rm-pkg.log 2>&1; echo "exit=$?"`
Expected: FAIL——`Failed to resolve import "./retention"`（模块尚不存在）。

- [x] **Step 3: 写 `retention.ts`**

```ts
/**
 * 会话记录保留期配置（RM 批，spec 2026-12-22 §4.1）：形态、缺省与归一。
 * 桌面（option 行 transcriptsRetention 的 JSON 串）与无头端（config.yml 的
 * tianshu.transcript.retention 对象）共用本模块——两端同语义，单份。
 * 不可解析 = 关闭并标记 malformed（宁可不删，RM3）：行在场却读不出可信的
 * 天数时，按缺省删就是按猜测删。
 * 纪律：禁用 enum 与构造参数属性；本文件零依赖。
 */

export interface TranscriptRetention {
  enabled: boolean;
  days: number;
}

export interface TranscriptRetentionParse {
  retention: TranscriptRetention;
  /** 行在场却读不出可信配置（已按关闭处理）——调用方据此告警 */
  malformed: boolean;
}

/** 保留天数取值域：下限 1（0 与「立即全删」只差一次手滑——关闭走 enabled），上限 3650 */
export const TRANSCRIPT_RETENTION_DAYS_MIN = 1;
export const TRANSCRIPT_RETENTION_DAYS_MAX = 3650;

/** 缺省：开启、30 天（业界最常见档位） */
export const DEFAULT_TRANSCRIPT_RETENTION: Readonly<TranscriptRetention> = {
  enabled: true,
  days: 30,
};

const INVALID_JSON = Symbol("invalid-json");

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return INVALID_JSON;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampDays(days: number): number {
  return Math.min(
    Math.max(days, TRANSCRIPT_RETENTION_DAYS_MIN),
    TRANSCRIPT_RETENTION_DAYS_MAX,
  );
}

/** 天数取值：缺席取缺省；有限数值取整；其余（NaN / 非数值）返回 null */
function daysOf(raw: unknown): number | null {
  if (raw === undefined) {
    return DEFAULT_TRANSCRIPT_RETENTION.days;
  }
  return typeof raw === "number" && Number.isFinite(raw)
    ? Math.trunc(raw)
    : null;
}

function off(malformed: boolean): TranscriptRetentionParse {
  return {
    retention: { enabled: false, days: DEFAULT_TRANSCRIPT_RETENTION.days },
    malformed,
  };
}

/**
 * 归一：缺席 = 缺省；仅字面 false 关闭；days 取整后夹到 [1, 3650]。
 * 行不是 JSON / 不是对象 / enabled 非布尔 / 开启而 days 不可用或小于 1
 * → 关闭 + malformed。
 */
export function parseTranscriptRetention(
  raw: unknown,
): TranscriptRetentionParse {
  if (raw === undefined) {
    return { retention: { ...DEFAULT_TRANSCRIPT_RETENTION }, malformed: false };
  }
  const value = typeof raw === "string" ? parseJson(raw) : raw;
  if (value === INVALID_JSON || !isRecord(value)) {
    return off(true);
  }
  const enabled = value.enabled;
  if (enabled !== undefined && typeof enabled !== "boolean") {
    return off(true);
  }
  const days = daysOf(value.days);
  if (enabled === false) {
    // 已关闭：days 只做回显归一，不可用回落缺省
    return {
      retention: {
        enabled: false,
        days: clampDays(days ?? DEFAULT_TRANSCRIPT_RETENTION.days),
      },
      malformed: false,
    };
  }
  if (days === null || days < TRANSCRIPT_RETENTION_DAYS_MIN) {
    return off(true);
  }
  return { retention: { enabled: true, days: clampDays(days) }, malformed: false };
}

/** 写入前的严格校验（设置项 patch 合并后用）：两字段齐全、days 为取值域内整数 */
export function isTranscriptRetentionValid(
  value: unknown,
): value is TranscriptRetention {
  if (!isRecord(value)) {
    return false;
  }
  const { enabled, days } = value;
  return (
    typeof enabled === "boolean" &&
    typeof days === "number" &&
    Number.isInteger(days) &&
    days >= TRANSCRIPT_RETENTION_DAYS_MIN &&
    days <= TRANSCRIPT_RETENTION_DAYS_MAX
  );
}
```

- [x] **Step 4: 跑归一测试确认通过**

Run: `npm run test:packages -- retention > /tmp/rm-pkg.log 2>&1; echo "exit=$?"`
Expected: PASS（20 条 + 3 条）。

- [x] **Step 5: 写 `modifiedAt` 的失败测试**

在 `packages/tianshu-core/src/session-transcript/file-store.test.ts` 里：把 `utimesSync` 加进文件顶部 `node:fs` 的 import 列表（按字母序放在 `statSync` 之后、`writeFileSync` 之前），并在 `describe("session-transcript file-store", …)` 的第一个用例之后追加：

```ts
  it("modifiedAt：文件不存在 -1；写入后与 utimes 设定值一致（毫秒）", async () => {
    expect(await store.modifiedAt(12)).toBe(-1);
    await store.append(12, ["{}\n"]);
    const at = new Date("2026-11-01T00:00:00.000Z");
    utimesSync(store.pathOf(12), at, at);
    expect(Math.round(await store.modifiedAt(12))).toBe(at.getTime());
  });
```

- [x] **Step 6: 跑测试确认失败**

Run: `npm run test:packages -- file-store > /tmp/rm-pkg.log 2>&1; echo "exit=$?"`
Expected: FAIL——`store.modifiedAt is not a function`（TypeScript 层先报 `Property 'modifiedAt' does not exist`）。

- [x] **Step 7: 实现 `modifiedAt`**

`packages/tianshu-core/src/session-transcript/file-store.ts` 四处改动：

① 接口 `TranscriptFileStore` 里，在 `sizeOf(sessionId: number): Promise<number>;` 之后加一行：

```ts
  /** 最后写入时间（mtime 毫秒）；仅文件不存在（ENOENT）返回 -1，其余错误上抛 */
  modifiedAt(sessionId: number): Promise<number>;
```

② `statOfFile` 的返回多带一个字段：

```ts
async function statOfFile(
  file: string,
): Promise<{ size: number; mode: number; mtimeMs: number } | null> {
  try {
    const stats = await stat(file);
    return { size: stats.size, mode: stats.mode, mtimeMs: stats.mtimeMs };
  } catch (error) {
    if (isENOENT(error)) {
      return null;
    }
    throw error;
  }
}
```

③ 在 `sizeOfFile` 之后加：

```ts
/** 最后写入时间（毫秒）；仅文件不存在（ENOENT）返回 -1，其余错误（EACCES 等）上抛 */
async function modifiedAtOfFile(file: string): Promise<number> {
  return (await statOfFile(file))?.mtimeMs ?? -1;
}
```

④ `createTranscriptFileStore` 的返回对象里，在 `sizeOf,` 之后加一行：

```ts
    modifiedAt: (sessionId) => modifiedAtOfFile(pathOf(sessionId)),
```

- [x] **Step 8: 跑文件层测试确认通过**

Run: `npm run test:packages -- file-store > /tmp/rm-pkg.log 2>&1; echo "exit=$?"`
Expected: PASS。

- [x] **Step 9: 写 `sweepExpired` 的失败测试**

`packages/tianshu-core/src/session-transcript/projector.test.ts` 四处改动：

① 文件顶部 `node:fs` 的 import 列表加 `utimesSync`（放在 `rmSync` 之后、`writeFileSync` 之前）。

② `makeProjector` 增加第三个参数（时钟，缺省仍是固定 `NOW`）：

```ts
function makeProjector(
  db: TranscriptDb,
  enabled: boolean | (() => boolean) = true,
  clock: () => Date = () => NOW,
) {
  return new SessionTranscriptProjector({
    db,
    dir,
    appVersion: () => "0.0.0-test",
    isEnabled: async () =>
      typeof enabled === "function" ? enabled() : enabled,
    sessionCwd: async () => "/w",
    warn,
    now: clock,
  });
}
```

③ 在 `const types = (sessionId: number) => …` 定义之后加三个辅助函数：

```ts
const DAY_MS = 24 * 60 * 60 * 1000;

/** 把记录文件的 mtime 设到距今 daysAgo 天前（保留期以文件 mtime 为时钟，RM2） */
function ageFile(sessionId: number, daysAgo: number): void {
  const at = new Date(Date.now() - daysAgo * DAY_MS);
  utimesSync(fileOf(sessionId), at, at);
}

/** 保留期用例的投影器：时钟取真实当前时间（与 utimes 设定的 mtime 同一时间轴） */
function makeRetentionProjector(db: TranscriptDb, enabled = true) {
  return makeProjector(db, enabled, () => new Date());
}

type StoreInternals = {
  modifiedAt: (sessionId: number) => Promise<number>;
  remove: (sessionId: number) => Promise<boolean>;
};

/** 读投影器持有的文件层（白盒：包装单个方法以构造竞态与故障） */
function storeOf(projector: SessionTranscriptProjector): StoreInternals {
  return (projector as unknown as { store: StoreInternals }).store;
}
```

④ 文件末尾追加一个 describe：

```ts
describe("sweepExpired（RM 批：按龄清理，spec 2026-12-22 §4.2）", () => {
  it("超过保留期的文件被删、未超的保留；被删后同步由库回填重建", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow(), sessionRow({ id: 13 }));
    state.messages.push(messageRow(1), { ...messageRow(1), sessionId: 13 });
    const projector = makeRetentionProjector(db);
    await projector.sync(12);
    await projector.sync(13);
    ageFile(12, 31);
    ageFile(13, 29);
    expect(await projector.sweepExpired(30)).toBe(1);
    expect(existsSync(fileOf(12))).toBe(false);
    expect(existsSync(fileOf(13))).toBe(true);
    await projector.sync(12);
    expect(types(12)).toEqual(["session_meta", "user"]);
  });

  it("坏参数返回 0 且不删任何东西（0 / 负数 / 非整数 / NaN / Infinity）", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeRetentionProjector(db);
    await projector.sync(12);
    ageFile(12, 400);
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(await projector.sweepExpired(bad)).toBe(0);
    }
    expect(existsSync(fileOf(12))).toBe(true);
  });

  it("记录开关关闭时照常清扫（清理非写入，RM4）", async () => {
    const { db } = makeDb();
    const projector = makeRetentionProjector(db, false);
    writeFileSync(fileOf(21), "");
    ageFile(21, 40);
    expect(await projector.sweepExpired(30)).toBe(1);
    expect(existsSync(fileOf(21))).toBe(false);
  });

  it("未收尾回合的会话跳过；回合结束后下一轮清扫删除（RM6）", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeRetentionProjector(db);
    await projector.turnStart(12, {
      turnKey: "t1",
      kind: "send",
      resumed: false,
    });
    ageFile(12, 31);
    expect(await projector.sweepExpired(30)).toBe(0);
    expect(existsSync(fileOf(12))).toBe(true);
    await projector.turnEnd(12, {
      turnKey: "t1",
      status: "completed",
      durationMs: 1,
    });
    ageFile(12, 31);
    expect(await projector.sweepExpired(30)).toBe(1);
  });

  it("尾链内复核：初筛后文件被写过（mtime 已不早于 cutoff）则跳过（RM6）", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeRetentionProjector(db);
    await projector.sync(12);
    const store = storeOf(projector);
    const realModifiedAt = store.modifiedAt.bind(store);
    let probes = 0;
    store.modifiedAt = async (sessionId) => {
      probes += 1;
      // 初筛谎报「1970 年」；尾链内复核读到真实 mtime（现在）
      return probes === 1 ? 0 : realModifiedAt(sessionId);
    };
    expect(await projector.sweepExpired(30)).toBe(0);
    expect(probes).toBe(2);
    expect(existsSync(fileOf(12))).toBe(true);
  });

  it("单个文件删除失败不中断：其余过期文件照删，并告警", async () => {
    const { db } = makeDb();
    const projector = makeRetentionProjector(db);
    writeFileSync(fileOf(31), "");
    writeFileSync(fileOf(32), "");
    ageFile(31, 40);
    ageFile(32, 40);
    const store = storeOf(projector);
    const realRemove = store.remove.bind(store);
    store.remove = (sessionId) =>
      sessionId === 31
        ? Promise.reject(new Error("EACCES"))
        : realRemove(sessionId);
    expect(await projector.sweepExpired(30)).toBe(1);
    expect(existsSync(fileOf(31))).toBe(true);
    expect(existsSync(fileOf(32))).toBe(false);
    expect(warn).toHaveBeenCalled();
  });

  it("目录内没有记录文件返回 0", async () => {
    const { db } = makeDb();
    const projector = makeRetentionProjector(db);
    expect(await projector.sweepExpired(30)).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
});
```

- [x] **Step 10: 跑测试确认失败**

Run: `npm run test:packages -- projector > /tmp/rm-pkg.log 2>&1; echo "exit=$?"`
Expected: FAIL——`projector.sweepExpired is not a function`。

- [x] **Step 11: 实现 `sweepExpired`**

`packages/tianshu-core/src/session-transcript/projector.ts` 三处改动：

① 在 `const SWEEP_CHUNK = 500;` 之后加：

```ts
const DAY_MS = 24 * 60 * 60 * 1000;
```

② 在 `sweepOrphans()` 方法之后（`removeUnlocked` 之前）加：

```ts
  /** 按龄清理（RM 批，spec 2026-12-22 §4.2）：最后写入早于 retentionDays 天前的
   *  记录文件经该会话尾链删除；返回删除数。清理非写入，不受开关约束；
   *  坏参数（非整数 / 小于 1）返回 0——宁可不删 */
  async sweepExpired(retentionDays: number): Promise<number> {
    if (!Number.isInteger(retentionDays) || retentionDays < 1) {
      return 0;
    }
    const cutoff = this.clock().getTime() - retentionDays * DAY_MS;
    let candidates: number[];
    try {
      candidates = await this.listExpired(cutoff);
    } catch (error) {
      this.warn(0, "会话记录过期清扫失败", error);
      return 0;
    }
    let removed = 0;
    for (const sessionId of candidates) {
      try {
        const gone = await this.queue.enqueue(sessionId, () =>
          this.removeExpiredUnlocked(sessionId, cutoff),
        );
        removed += gone ? 1 : 0;
      } catch (error) {
        this.warn(sessionId, "会话记录过期文件删除失败", error);
      }
    }
    return removed;
  }

  /** 初筛：逐文件取 mtime，早于 cutoff 的为候选（单个 stat 失败只告警跳过） */
  private async listExpired(cutoff: number): Promise<number[]> {
    const ids = await this.store.listSessionIds();
    const expired: number[] = [];
    for (const sessionId of ids) {
      try {
        const modifiedAt = await this.store.modifiedAt(sessionId);
        if (modifiedAt >= 0 && modifiedAt < cutoff) {
          expired.push(sessionId);
        }
      } catch (error) {
        this.warn(sessionId, "会话记录文件时间读取失败", error);
      }
    }
    return expired;
  }

  /** 尾链内复核：未收尾回合让位；初筛后被写过（mtime 已不早于 cutoff）或文件
   *  已不在即跳过——返回文件是否确已删除 */
  private async removeExpiredUnlocked(
    sessionId: number,
    cutoff: number,
  ): Promise<boolean> {
    if (this.openTurns.has(sessionId)) {
      return false;
    }
    const modifiedAt = await this.store.modifiedAt(sessionId);
    if (modifiedAt < 0 || modifiedAt >= cutoff) {
      return false;
    }
    return this.removeUnlocked(sessionId);
  }
```

③ `packages/tianshu-core/src/session-transcript/index.ts` 的导出列表末尾加一行：

```ts
export * from "./retention";
```

- [x] **Step 12: 跑 core 单测确认通过**

Run: `npm run test:packages -- session-transcript > /tmp/rm-pkg.log 2>&1; echo "exit=$?"`
Expected: PASS（`projector` / `file-store` / `retention` 三个文件全绿）。

- [x] **Step 13: lint 与提交**

Run: `rtk proxy node node_modules/.bin/eslint packages/tianshu-core/src/session-transcript/retention.ts packages/tianshu-core/src/session-transcript/retention.test.ts packages/tianshu-core/src/session-transcript/file-store.ts packages/tianshu-core/src/session-transcript/file-store.test.ts packages/tianshu-core/src/session-transcript/projector.ts packages/tianshu-core/src/session-transcript/projector.test.ts packages/tianshu-core/src/session-transcript/index.ts > /tmp/rm-lint-pkg.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（有格式问题就用同一个 eslint 命令加 `--fix` 后复跑）。

```bash
/usr/bin/git add packages/tianshu-core/src/session-transcript/retention.ts packages/tianshu-core/src/session-transcript/retention.test.ts packages/tianshu-core/src/session-transcript/file-store.ts packages/tianshu-core/src/session-transcript/file-store.test.ts packages/tianshu-core/src/session-transcript/projector.ts packages/tianshu-core/src/session-transcript/projector.test.ts packages/tianshu-core/src/session-transcript/index.ts
/usr/bin/git commit -m "feat(transcript): core 记录保留期——归一单份 parseTranscriptRetention、文件层 modifiedAt、投影器按龄清扫 sweepExpired（尾链内复核 + 未收尾回合让位，RM-T1）"
```

### Task 2: 桌面主进程——保留期设置项、读值缓存、门面清扫与定时器（RM-T2）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/option-store.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts`
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts`
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`
- Modify: `apps/tianshu-desktop/electron/Application.ts`
- Test: `apps/tianshu-desktop/tests/ai/session-transcript.test.ts`
- Test: `apps/tianshu-desktop/tests/ai/settings.service.test.ts`
- Test: `apps/tianshu-desktop/tests/app-settings/option-repo-reserved.test.ts`
- Test: `apps/tianshu-desktop/tests/commons/ipc-channels.test.ts`

**Interfaces:**
- Consumes（Task 1 产出）: `parseTranscriptRetention(raw: unknown)`、`isTranscriptRetentionValid(value)`、`SessionTranscriptProjector.sweepExpired(days)`。
- Produces（后续任务依赖，名称逐字使用）:
  - `OPTION_NAMES.transcriptsRetention`（值 `"transcriptsRetention"`），已并入 `CACHED_APP_OPTION_NAMES`
  - `invalidateTranscriptSettings(): void`（取代并沿用原 `invalidateTranscriptEnabled` 的全部调用点——旧名删除）
  - `SessionTranscriptService.sweepExpired(): Promise<number>`
  - `startTranscriptRetentionSweeps(): () => void`、常量 `RETENTION_SWEEP_INTERVAL_MS`
  - `SettingsService.getTranscriptRetention(): Promise<TranscriptRetention>`、`setTranscriptRetention(patch: Partial<TranscriptRetention>): Promise<void>`
  - IPC 通道 `settings:getTranscriptRetention` / `settings:setTranscriptRetention`（Task 3 的界面消费）

**背景（改动的由来）**：门面的开关读值原本只读 `transcriptsEnabled` 一项并带缓存（`enabledCache / enabledRead / enabledGeneration`）。保留期与开关同属「记录面设置」，本任务把这一次库读扩成两项（不给保留期再抄一份缓存），失效函数随之改名 `invalidateTranscriptSettings`。读失败 / 替身库缺委托时两项都按「关」处理。

- [x] **Step 1: 登记设置项名并钉住通用通道拒写**

`apps/tianshu-desktop/electron/domains/app-settings/option-store.ts` 两处改动（**不得新增 import**）：

① `OPTION_NAMES` 里 `hooksEnabled` 之后加：

```ts
  /** 记录文件保留期（RM 批）：JSON 串 { enabled, days }，缺省开 30 天——读值走
   *  core parseTranscriptRetention，经专用通道 settings:setTranscriptRetention 写入 */
  transcriptsRetention: "transcriptsRetention",
```

② `CACHED_APP_OPTION_NAMES` 的数组里 `OPTION_NAMES.hooksEnabled,` 之后加：

```ts
  OPTION_NAMES.transcriptsRetention,
```

并把该常量上方注释改为：

```ts
/** 读值带缓存的应用设置项名：写入只经 settings:set / settings:setTranscriptRetention（写后失效
 *  缓存）——通用 option:* 通道直写会让门面继续用旧值 */
```

`apps/tianshu-desktop/tests/app-settings/option-repo-reserved.test.ts`：把

```ts
    for (const name of ["transcriptsEnabled", "hooksEnabled"]) {
```

改成

```ts
    for (const name of [
      "transcriptsEnabled",
      "hooksEnabled",
      "transcriptsRetention",
    ]) {
```

并把该用例标题里的「（app/transcriptsEnabled、app/hooksEnabled）」改成「（app/transcriptsEnabled、app/hooksEnabled、app/transcriptsRetention）」。

- [x] **Step 2: 写门面保留期读值与清扫的失败测试**

`apps/tianshu-desktop/tests/ai/session-transcript.test.ts` 四处改动：

① 把文件内全部 `invalidateTranscriptEnabled`（import 与 6 处调用）改名为 `invalidateTranscriptSettings`；同一个 import 语句补两个导出：

```ts
import {
  SessionTranscriptService,
  hasTranscriptDelegates,
  invalidateTranscriptSettings,
  RETENTION_SWEEP_INTERVAL_MS,
  safeExportName,
  sessionTranscripts,
  startTranscriptRetentionSweeps,
} from "../../electron/domains/ai/chat/session-transcript";
```

② 文件顶部 `node:fs` 的 import 列表加 `utimesSync`（放在 `rmSync` 之后、`writeFileSync` 之前）。

③ 文件末尾追加：

```ts
describe("保留期（RM 批：门面 sweepExpired 读 option 行，spec 2026-12-22 §4.1 / §4.3）", () => {
  const RETENTION = OPTION_NAMES.transcriptsRetention;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const ageFile = (sessionId: number, daysAgo: number) => {
    const at = new Date(Date.now() - daysAgo * DAY_MS);
    utimesSync(fileOf(sessionId), at, at);
  };
  const optionReads = () => prismaStub.option.findMany.mock.calls.length;

  beforeEach(() => {
    prismaStub.option.findMany.mockResolvedValue([]);
    invalidateTranscriptSettings();
  });

  afterEach(() => {
    prismaStub.option.findMany.mockResolvedValue([]);
    invalidateTranscriptSettings();
  });

  it("缺省开启 30 天：31 天前的文件被删、29 天前的保留；返回删除数", async () => {
    const service = makeService();
    writeFileSync(fileOf(12), "");
    writeFileSync(fileOf(13), "");
    ageFile(12, 31);
    ageFile(13, 29);
    expect(await service.sweepExpired()).toBe(1);
    expect(existsSync(fileOf(12))).toBe(false);
    expect(existsSync(fileOf(13))).toBe(true);
  });

  it("关闭保留期 → 返回 0 且文件保留", async () => {
    prismaStub.option.findMany.mockResolvedValue([
      { name: RETENTION, value: '{"enabled":false,"days":30}' },
    ]);
    const service = makeService();
    writeFileSync(fileOf(12), "");
    ageFile(12, 400);
    expect(await service.sweepExpired()).toBe(0);
    expect(existsSync(fileOf(12))).toBe(true);
  });

  it("天数取配置值：保留 7 天时 8 天前的删、6 天前的留", async () => {
    prismaStub.option.findMany.mockResolvedValue([
      { name: RETENTION, value: '{"enabled":true,"days":7}' },
    ]);
    const service = makeService();
    writeFileSync(fileOf(12), "");
    writeFileSync(fileOf(13), "");
    ageFile(12, 8);
    ageFile(13, 6);
    expect(await service.sweepExpired()).toBe(1);
    expect(existsSync(fileOf(12))).toBe(false);
    expect(existsSync(fileOf(13))).toBe(true);
  });

  it("配置不可解析 → 返回 0 不删文件，并只告警一次", async () => {
    prismaStub.option.findMany.mockResolvedValue([
      { name: RETENTION, value: "not-json" },
    ]);
    const service = makeService();
    writeFileSync(fileOf(12), "");
    ageFile(12, 400);
    expect(await service.sweepExpired()).toBe(0);
    expect(await service.sweepExpired()).toBe(0);
    expect(existsSync(fileOf(12))).toBe(true);
    const messages = warn.mock.calls.map((call) => String(call[0]));
    expect(
      messages.filter((message) => message.includes("保留期配置不可解析")),
    ).toHaveLength(1);
  });

  it("读值缓存：失效前两次清扫只读一次 option；失效后重读", async () => {
    const service = makeService();
    await service.sweepExpired();
    await service.sweepExpired();
    expect(optionReads()).toBe(1);
    invalidateTranscriptSettings();
    await service.sweepExpired();
    expect(optionReads()).toBe(2);
  });

  it("替身库缺委托：返回 0 且不读 option", async () => {
    const delegate = prismaStub.session as Record<string, unknown>;
    const findMany = delegate.findMany;
    delete delegate.findMany;
    try {
      expect(await sessionTranscripts().sweepExpired()).toBe(0);
      expect(optionReads()).toBe(0);
    } finally {
      delegate.findMany = findMany;
    }
  });

  it("startTranscriptRetentionSweeps：立即清扫一次，此后每天一次；取消后不再触发", async () => {
    // 只看触发次数：清扫本身打桩（读值有缓存，第二次清扫不会再查 option）
    vi.useFakeTimers();
    const sweep = vi
      .spyOn(sessionTranscripts(), "sweepExpired")
      .mockResolvedValue(0);
    try {
      const stop = startTranscriptRetentionSweeps();
      await vi.advanceTimersByTimeAsync(0);
      expect(sweep).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(RETENTION_SWEEP_INTERVAL_MS);
      expect(sweep).toHaveBeenCalledTimes(2);
      stop();
      await vi.advanceTimersByTimeAsync(RETENTION_SWEEP_INTERVAL_MS);
      expect(sweep).toHaveBeenCalledTimes(2);
    } finally {
      sweep.mockRestore();
      vi.useRealTimers();
    }
  });
});
```

- [x] **Step 3: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/ai/session-transcript.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: FAIL——导入失败：`invalidateTranscriptSettings` / `startTranscriptRetentionSweeps` / `RETENTION_SWEEP_INTERVAL_MS` 不是 `session-transcript` 模块的导出。

- [x] **Step 4: 门面——读值缓存扩成两项**

`apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts` 四处改动：

① core 子路径的 import 列表加三项（按字母序插入现有的 `import { … } from "@tianshu/core/session-transcript";`）：

```ts
  DEFAULT_TRANSCRIPT_RETENTION,
  parseTranscriptRetention,
  type TranscriptRetentionParse,
```

② 把从 `let enabledCache: boolean | undefined;` 起、到 `readTranscriptEnabled` 函数收尾的 `}` 止的整段（含 `enabledRead`、`enabledGeneration`、`invalidateTranscriptEnabled`、`enabledOfMap`、`startEnabledRead`、`readTranscriptEnabled` 六个声明的全部原文）替换为：

```ts
/** 记录面两项设置的单次读值（RM 批：开关之外并读保留期——一次库读两项） */
interface TranscriptSettings {
  enabled: boolean;
  /** malformed：保留期行在场但不可解析（已按关闭处理，调用方告警） */
  retention: TranscriptRetentionParse;
}

/** 读失败 / 替身库缺委托时的取值：全关（malformed=false——不是配置坏了） */
const CLOSED_SETTINGS: TranscriptSettings = {
  enabled: false,
  retention: {
    retention: { enabled: false, days: DEFAULT_TRANSCRIPT_RETENTION.days },
    malformed: false,
  },
};

let settingsCache: TranscriptSettings | undefined;
let settingsRead: Promise<TranscriptSettings> | null = null;
let settingsGeneration = 0;
/** 保留期配置不可解析只告警一次（读值有缓存；设置重写后允许再告警一次） */
let retentionMalformedWarned = false;

/** 记录面设置（开关 / 保留期）写入后调用（settings:set）：丢弃读值缓存，下次使用重读 */
export function invalidateTranscriptSettings(): void {
  settingsCache = undefined;
  settingsRead = null;
  settingsGeneration += 1;
  retentionMalformedWarned = false;
}

/** option 行 → 两项设置（开关缺省开；保留期行缺席 = 缺省）；读值期间世代未变才落缓存
 *  （写入竞争防串值） */
function settingsOfMap(
  generation: number,
  map: Map<string, string>,
): TranscriptSettings {
  const settings: TranscriptSettings = {
    enabled: parseBoolOption(map.get(OPTION_NAMES.transcriptsEnabled), true),
    retention: parseTranscriptRetention(map.get(OPTION_NAMES.transcriptsRetention)),
  };
  if (generation === settingsGeneration) {
    settingsCache = settings;
  }
  return settings;
}

/** 发起一次设置读：读失败本次按全关、不缓存（读后即弃） */
function startSettingsRead(): Promise<TranscriptSettings> {
  const generation = settingsGeneration;
  const read: Promise<TranscriptSettings> = getAppOptionMap(prisma.option, [
    OPTION_NAMES.transcriptsEnabled,
    OPTION_NAMES.transcriptsRetention,
  ])
    .then((map) => settingsOfMap(generation, map))
    .catch(() => CLOSED_SETTINGS)
    .finally(() => {
      if (settingsRead === read) {
        settingsRead = null;
      }
    });
  settingsRead = read;
  return read;
}

/** 读记录面设置：替身库缺委托 = 全关并缓存；读失败本次按全关、不缓存 */
async function readTranscriptSettings(): Promise<TranscriptSettings> {
  if (settingsCache) {
    return settingsCache;
  }
  if (!hasTranscriptDelegates(prisma)) {
    settingsCache = CLOSED_SETTINGS;
    return settingsCache;
  }
  return settingsRead ?? startSettingsRead();
}

/** 读记录开关（缺省开）：两项设置同一次读值 */
async function readTranscriptEnabled(): Promise<boolean> {
  return (await readTranscriptSettings()).enabled;
}
```

③ `SessionTranscriptService` 类里，`sweepOrphans()` 方法之后加两个方法：

```ts
  /** 保留期清扫（RM 批，spec 2026-12-22 §4.2）：删最后写入早于保留期的记录文件——
   *  清理非写入，不受开关约束（同 sweepOrphans）；保留期关闭或不可解析返回 0 */
  async sweepExpired(): Promise<number> {
    if (!hasTranscriptDelegates(prisma)) {
      return 0;
    }
    try {
      const days = await this.retentionDays();
      return days === null ? 0 : await this.projectorOf().sweepExpired(days);
    } catch (error) {
      this.safeWarn("[transcript] 保留期清扫失败", error);
      return 0;
    }
  }

  /** 生效的保留天数：关闭 / 不可解析返回 null（不可解析只告警一次） */
  private async retentionDays(): Promise<number | null> {
    const { retention, malformed } = (await readTranscriptSettings()).retention;
    if (malformed && !retentionMalformedWarned) {
      retentionMalformedWarned = true;
      this.safeWarn(
        "[transcript] 记录文件保留期配置不可解析，按关闭处理（不清扫）",
        new Error(`bad option row: ${OPTION_NAMES.transcriptsRetention}`),
      );
    }
    return retention.enabled ? retention.days : null;
  }
```

④ 文件末尾（`SessionTranscriptService` 类的收尾 `}` 之后）追加：

```ts
// ---------- 保留期清扫调度（RM5） ----------

/** 保留期清扫间隔：每天一次（桌面是常驻进程；文件过期最多晚一天被删） */
export const RETENTION_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** info 日志兜底：宿主 logger 抛错不得外溢（同门面 safeWarn 纪律） */
function logInfo(message: string): void {
  try {
    Log.info(message);
  } catch {
    // logger 抛错不影响调用方
  }
}

/** 跑一次保留期清扫；有删除才记日志 */
async function runRetentionSweep(): Promise<void> {
  const count = await sessionTranscripts().sweepExpired();
  if (count > 0) {
    logInfo(`transcripts 保留期清扫：${count} 个过期记录文件已删除`);
  }
}

/** 启动保留期清扫：立即一次，此后每天一次；定时器 unref（不挡退出）。
 *  返回取消函数（单测与停机清理用） */
export function startTranscriptRetentionSweeps(): () => void {
  void runRetentionSweep().catch(() => undefined);
  const timer = setInterval(() => {
    void runRetentionSweep().catch(() => undefined);
  }, RETENTION_SWEEP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
```

同时把文件头注释里描述开关的一句话（「开关（option transcriptsEnabled）」）改为「开关与保留期（option `transcriptsEnabled` / `transcriptsRetention`）」。

- [x] **Step 5: 跑门面测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/ai/session-transcript.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: PASS（既有「开关读值缓存」四个用例与新增七个用例全绿）。

- [x] **Step 6: 写设置通道的失败测试**

`apps/tianshu-desktop/tests/ai/settings.service.test.ts` 四处改动：

① 把文件内全部 `invalidateTranscriptEnabled`（import 与 4 处调用）改名为 `invalidateTranscriptSettings`。

② 把 `const SESSION_ID = 990001;`、`patch` 与 `armTranscriptFacade` 三个声明（各带原有注释；`transcriptFile` 留在原处）从 `describe("会话记录开关：settings:set 写入 → 门面读值缓存失效", …)` 块内**原样上移**到 `handlerOf` 定义之后的模块顶层（内容一字不改——`armTranscriptFacade` 引用 `SESSION_ID`，两者必须一起上移）。

③ `describe("IPC 通道注册与 getAll/set")` 里「注册通道集合与通道名准确」用例的期望数组中，`"settings:setRunRetention",` 之后加两行：

```ts
        "settings:getTranscriptRetention",
        "settings:setTranscriptRetention",
```

④ 文件末尾追加：

```ts
// RM 批：记录文件保留期的两个专用通道——读缺省 / 不可解析、写 patch 合并与校验、
// 写后失效门面读值缓存并立即清扫一次（spec 2026-12-22 §4.1 / §4.3）
describe("记录文件保留期：getTranscriptRetention / setTranscriptRetention", () => {
  const ROW = OPTION_NAMES.transcriptsRetention;
  const retentionOf = () =>
    handlerOf("settings:getTranscriptRetention")() as Promise<{
      enabled: boolean;
      days: number;
    }>;

  beforeEach(() => {
    new SettingsService();
  });

  it("get：无行回缺省（开启 30 天）；行值原样归一", async () => {
    await expect(retentionOf()).resolves.toEqual({ enabled: true, days: 30 });
    optionRows.set(ROW, '{"enabled":false,"days":45}');
    await expect(retentionOf()).resolves.toEqual({ enabled: false, days: 45 });
  });

  it("get：行不可解析回关闭态（与清扫闸同一归一）", async () => {
    optionRows.set(ROW, '{"enabled":true,"days":0}');
    await expect(retentionOf()).resolves.toEqual({ enabled: false, days: 30 });
  });

  it("set：部分提交合并当前值；只落两字段（多余键丢弃）", async () => {
    optionRows.set(ROW, '{"enabled":true,"days":90}');
    await handlerOf("settings:setTranscriptRetention")({ days: 7 });
    expect(JSON.parse(optionRows.get(ROW)!)).toEqual({
      enabled: true,
      days: 7,
    });
    await handlerOf("settings:setTranscriptRetention")({
      enabled: false,
      extra: "x",
    });
    expect(JSON.parse(optionRows.get(ROW)!)).toEqual({
      enabled: false,
      days: 7,
    });
  });

  it("set：坏值拒绝（TRANSCRIPT_RETENTION_INVALID）且不落库", async () => {
    for (const patch of [
      { days: 0 },
      { days: 3651 },
      { days: 1.5 },
      { days: "30" },
      { enabled: "false" },
    ]) {
      await expect(
        handlerOf("settings:setTranscriptRetention")(patch),
      ).rejects.toThrow("TRANSCRIPT_RETENTION_INVALID");
    }
    expect(optionRows.has(ROW)).toBe(false);
  });

  it("set：写成功后失效门面读值缓存，并立即清扫一次", async () => {
    const restore = armTranscriptFacade();
    try {
      await sessionTranscripts().sweepExpired();
      await sessionTranscripts().sweepExpired();
      expect(optionStub.findMany).toHaveBeenCalledTimes(1);
      const sweep = vi.spyOn(sessionTranscripts(), "sweepExpired");
      await handlerOf("settings:setTranscriptRetention")({ days: 60 });
      // 写后立即清扫；该次清扫因缓存已失效而重读 option（get 1 次 + 重读 1 次）
      expect(sweep).toHaveBeenCalledTimes(1);
      expect(optionStub.findMany).toHaveBeenCalledTimes(3);
      sweep.mockRestore();
    } finally {
      restore();
    }
  });
});
```

- [x] **Step 7: 跑设置服务测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/ai/settings.service.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: FAIL——通道集合用例缺两个新通道；新用例 `handler 未注册: settings:getTranscriptRetention`。

- [x] **Step 8: 实现两个设置通道**

`apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts` 六处改动：

① import：把 `import { invalidateTranscriptEnabled } from "../ai/chat/session-transcript";` 改为

```ts
import {
  invalidateTranscriptSettings,
  sessionTranscripts,
} from "../ai/chat/session-transcript";
import {
  isTranscriptRetentionValid,
  parseTranscriptRetention,
  type TranscriptRetention,
} from "@tianshu/core/session-transcript";
```

② 头注释的通道清单里 `getRunRetention/setRunRetention（自动化执行历史保留，option 行` 之后补一句：

```ts
 * patch 合并持久化）、getTranscriptRetention/setTranscriptRetention（会话记录
 * 文件保留期，同款 patch 合并 + 严格校验，写后失效门面缓存并立即清扫）、
```

③ `settings:set` 处理器里的 `invalidateTranscriptEnabled();` 改为 `invalidateTranscriptSettings();`，其上注释改为 `// TR / RM：会话记录开关或保留期写入后丢弃读值缓存（下次使用重读生效）`。

④ 在 `settings:setRunRetention` 的注册之后加：

```ts
    // 记录文件保留期（RM 批）：读缺席回缺省、不可解析回关闭态；patch 合并当前值
    // 并严格校验后整行 JSON upsert
    ipcMain.handle(
      "settings:getTranscriptRetention",
      (): Promise<TranscriptRetention> => this.getTranscriptRetention(),
    );
    ipcMain.handle(
      "settings:setTranscriptRetention",
      (_, patch: Partial<TranscriptRetention>): Promise<void> =>
        this.setTranscriptRetention(patch),
    );
```

⑤ `setRunRetention` 方法之后加：

```ts
  /** 记录文件保留期：读 option 行（缺席 = 缺省开 30 天；不可解析 = 关闭——
   *  与清扫闸同一归一） */
  async getTranscriptRetention(): Promise<TranscriptRetention> {
    const map = await getAppOptionMap(this.db, [
      OPTION_NAMES.transcriptsRetention,
    ]);
    return parseTranscriptRetention(
      map.get(OPTION_NAMES.transcriptsRetention),
    ).retention;
  }

  /**
   * 改记录文件保留期：patch 合并当前值（只取两个已知字段——多余键丢弃）后
   * 严格校验（enabled 须布尔、days 须 [1, 3650] 内的整数，不夹取、坏值拒绝），
   * 整行落 JSON；写成功后失效门面读值缓存并立即清扫一次（缩短保留期即刻生效）。
   */
  async setTranscriptRetention(
    patch: Partial<TranscriptRetention>,
  ): Promise<void> {
    const current = await this.getTranscriptRetention();
    const next: TranscriptRetention = {
      enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
      days: typeof patch.days === "number" ? patch.days : current.days,
    };
    if (!isTranscriptRetentionValid(next)) {
      throw new Error("TRANSCRIPT_RETENTION_INVALID");
    }
    await setAppOption(
      this.db,
      OPTION_NAMES.transcriptsRetention,
      JSON.stringify(next),
    );
    invalidateTranscriptSettings();
    void sessionTranscripts().sweepExpired().catch(() => undefined);
  }
```

⑥ `RUN_RETENTION_OPTION` 常量保留不动（本任务用 `OPTION_NAMES.transcriptsRetention` 取名，不另立常量）。

- [x] **Step 9: 白名单登记与启动接线**

① `apps/tianshu-desktop/electron/commons/ipc-channels.ts`：`IPC_INVOKE_ALLOWLIST` 里 `"settings:setRunRetention",` 之后加两行（**不得新增 import**）：

```ts
  "settings:getTranscriptRetention",
  "settings:setTranscriptRetention",
```

② `apps/tianshu-desktop/tests/commons/ipc-channels.test.ts` 文件末尾追加：

```ts
describe("ipc-channels 记录保留期通道（RM 批）", () => {
  it("invoke 放行 settings:getTranscriptRetention / setTranscriptRetention；拼写变体拒绝", () => {
    for (const channel of [
      "settings:getTranscriptRetention",
      "settings:setTranscriptRetention",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(isInvokeAllowed("settings:getTranscriptRetentions")).toBe(false);
  });
});
```

③ `apps/tianshu-desktop/electron/Application.ts`：把 `import { sessionTranscripts } from "./domains/ai/chat/session-transcript";` 改为

```ts
import {
  sessionTranscripts,
  startTranscriptRetentionSweeps,
} from "./domains/ai/chat/session-transcript";
```

并在启动序列里 `.catch((e) => Log.error("transcripts 清扫失败", e));` 这一行之后、`await this.registerServices();` 之前加：

```ts
    // RM：会话记录保留期清扫——启动一次 + 此后每天一次（最后写入超过保留天数
    // 的记录文件按龄删除；清理非写入，不受记录开关约束，失败只告警）
    startTranscriptRetentionSweeps();
```

- [x] **Step 10: 跑桌面相关单测确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/ai/settings.service.test.ts tests/ai/session-transcript.test.ts tests/app-settings/option-repo-reserved.test.ts tests/commons/ipc-channels.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: PASS。再用 `/usr/bin/grep -rn invalidateTranscriptEnabled apps/tianshu-desktop/electron apps/tianshu-desktop/tests` 确认命中 0 行。

- [x] **Step 11: lint、类型检查与提交**

Run（桌面 lint、类型检查）:

```bash
cd apps/tianshu-desktop && npm run lint > /tmp/rm-lint-dsk.log 2>&1; echo "exit=$?"
```

```bash
npm run typecheck > /tmp/rm-tsc.log 2>&1; echo "exit=$?"
```

Expected: 两个 `exit=0`。

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/app-settings/option-store.ts apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/electron/Application.ts apps/tianshu-desktop/tests/ai/session-transcript.test.ts apps/tianshu-desktop/tests/ai/settings.service.test.ts apps/tianshu-desktop/tests/app-settings/option-repo-reserved.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
/usr/bin/git commit -m "feat(transcript): 桌面记录保留期——设置项 transcriptsRetention 与专用通道、门面读值缓存扩成开关加保留期、sweepExpired 与每日定时清扫、启动接线（RM-T2）"
```

### Task 3: 桌面界面——存储分组的保留期行与文案（RM-T3）

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/api/settings.api.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/StorageGroup.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json`
- Create: `apps/tianshu-desktop/tests/app-settings/storage-group-transcript-retention.test.tsx`
- Test: `apps/tianshu-desktop/tests/app-settings/settings-entry.test.tsx`、`apps/tianshu-desktop/tests/app-settings/memory-group.test.tsx`（两处 `SettingsApi` 模块桩补两个新方法——否则 StorageGroup 初始拉取时 `SettingsApi.getTranscriptRetention is not a function`）

**Interfaces:**
- Consumes（Task 2 产出）: 通道 `settings:getTranscriptRetention` / `settings:setTranscriptRetention`。
- Produces: `TranscriptRetentionSetting { enabled: boolean; days: number }`、`SettingsApi.getTranscriptRetention()`、`SettingsApi.setTranscriptRetention(patch)`；i18n 键 `settings:storage.transcriptsRetention` / `transcriptsRetentionDesc` / `transcriptsRetentionDays` / `transcriptsRetentionSaved`。

**交互要点（spec §4.4）**：开关即存；**天数在失焦或回车时提交**——不逐键即存，否则把 90 改成 180 的过程中的中间值 1 会触发一次「按 1 天」的清扫。

- [x] **Step 1: 写界面测试（先红）**

新建 `apps/tianshu-desktop/tests/app-settings/storage-group-transcript-retention.test.tsx`：

```tsx
// @vitest-environment jsdom
/**
 * 存储分组「记录文件保留期」行（RM 批，spec 2026-12-22 §4.4）：
 * - 渲染：标题 / 说明 / 开关 / 天数输入框回显，且经 getTranscriptRetention 拉取
 * - 回显：后端 enabled:false → 开关为关、天数输入框禁用
 * - 开关：单字段 patch + 乐观回显 + toast；写失败回滚 + error toast
 * - 天数：逐位输入的中间值不发请求；回车 / 失焦提交；非法值与未变值不发请求
 * - 未装载：通道回空（旧桩）时开关与天数输入框禁用、按缺省档展示，面板其余部分照常
 * 骨架照 tests/ai/app-settings-retention.test.tsx（invoke 按通道分发 fixture、
 * sonner 桩、t 返回 key、Radix jsdom 三桩）。
 */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: invokeMock,
  send: vi.fn(),
  on: vi.fn(() => () => {}),
  once: vi.fn(),
  removeAllListeners: vi.fn(),
}));

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    // key 直返（本文件无插值消费点）
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

import StorageGroup from "../../src-react/domains/app-settings/components/StorageGroup";

const TITLE = "settings:storage.transcriptsRetention";
const DAYS = "settings:storage.transcriptsRetentionDays";

/** invoke 按通道分发（存储面板初始拉取 + 两个保留期通道） */
function stubInvoke(overrides: Record<string, unknown> = {}) {
  const channels: Record<string, unknown> = {
    "settings:storageInfo": {
      userDataPath: "/data/root",
      cacheBytes: 1024,
      diskTotal: 4096,
      diskFree: 2048,
    },
    "settings:getAll": [],
    "settings:getDataRoot": {
      current: "/data/root",
      defaultRoot: "/data/root",
      isCustom: false,
    },
    "settings:getRunRetention": {
      enabled: true,
      traceDays: 3,
      successDays: 7,
      successKeep: 200,
      failureDays: 30,
      failureKeep: 500,
    },
    "settings:setRunRetention": undefined,
    "settings:getTranscriptRetention": { enabled: true, days: 30 },
    "settings:setTranscriptRetention": undefined,
    ...overrides,
  };
  invokeMock.mockImplementation((channel: string) =>
    Promise.resolve(
      // 函数值惰性求值：拒绝场景在消费时才建 rejected promise
      typeof channels[channel] === "function"
        ? (channels[channel] as () => unknown)()
        : channels[channel],
    ),
  );
}

const saveCalls = () =>
  invokeMock.mock.calls.filter(
    (args) => args[0] === "settings:setTranscriptRetention",
  );

const retentionSwitch = () => screen.findByRole("switch", { name: TITLE });
const daysInput = () =>
  screen.getByLabelText(DAYS) as HTMLInputElement;

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  stubInvoke();
});

afterEach(cleanup);

describe("StorageGroup 记录文件保留期行", () => {
  it("渲染：标题 / 说明 / 开关 / 天数输入框回显 30，且经 getTranscriptRetention 拉取", async () => {
    render(<StorageGroup />);
    const toggle = await retentionSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("settings:storage.transcriptsRetentionDesc")).toBeTruthy();
    expect(daysInput().value).toBe("30");
    expect(invokeMock).toHaveBeenCalledWith("settings:getTranscriptRetention");
  });

  it("回显：后端 enabled:false → 开关为关、天数输入框禁用", async () => {
    stubInvoke({
      "settings:getTranscriptRetention": { enabled: false, days: 45 },
    });
    render(<StorageGroup />);
    const toggle = await retentionSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(daysInput().disabled).toBe(true);
    expect(daysInput().value).toBe("45");
  });

  it("开关：点关 → setTranscriptRetention({enabled:false}) 单字段 patch + 成功 toast", async () => {
    render(<StorageGroup />);
    fireEvent.click(await retentionSwitch());
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0][1]).toEqual({ enabled: false });
    expect(toastMock.success).toHaveBeenCalledWith(
      "settings:storage.transcriptsRetentionSaved",
    );
    // 乐观回显 + 天数输入框随开关禁用
    expect((await retentionSwitch()).getAttribute("aria-checked")).toBe("false");
    expect(daysInput().disabled).toBe(true);
  });

  it("开关：写失败 → 回滚为开 + error toast", async () => {
    stubInvoke({
      "settings:setTranscriptRetention": () =>
        Promise.reject(new Error("TRANSCRIPT_RETENTION_INVALID")),
    });
    render(<StorageGroup />);
    fireEvent.click(await retentionSwitch());
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledTimes(1));
    expect(toastMock.error).toHaveBeenCalledWith("settings:error.saveFailed");
    expect((await retentionSwitch()).getAttribute("aria-checked")).toBe("true");
  });

  it("天数：逐位输入的中间值不发请求；回车提交一次最终值", async () => {
    render(<StorageGroup />);
    await retentionSwitch();
    const input = daysInput();
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.change(input, { target: { value: "18" } });
    fireEvent.change(input, { target: { value: "180" } });
    expect(saveCalls()).toHaveLength(0);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0][1]).toEqual({ days: 180 });
    expect(input.value).toBe("180");
  });

  it("天数：失焦提交", async () => {
    render(<StorageGroup />);
    await retentionSwitch();
    const input = daysInput();
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.blur(input);
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0][1]).toEqual({ days: 7 });
  });

  it("天数：非法值（0 / 3651 / 空）回退为已存值且不发请求；与已存值相同也不发", async () => {
    render(<StorageGroup />);
    await retentionSwitch();
    const input = daysInput();
    for (const bad of ["0", "3651", "", "30"]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.blur(input);
    }
    expect(saveCalls()).toHaveLength(0);
    expect(input.value).toBe("30");
  });

  it("未装载：通道回空（旧桩）时开关与天数输入框禁用并按缺省档展示，面板其余部分照常", async () => {
    stubInvoke({ "settings:getTranscriptRetention": undefined });
    render(<StorageGroup />);
    expect(
      await screen.findByText("settings:storage.cacheDirectory"),
    ).toBeTruthy();
    const toggle = (await retentionSwitch()) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(daysInput().disabled).toBe(true);
    expect(daysInput().value).toBe("30");
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/app-settings/storage-group-transcript-retention.test.tsx > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: FAIL——`Unable to find role "switch" with name "settings:storage.transcriptsRetention"`（行尚不存在，8 条全红）。

- [x] **Step 3: 设置 API 客户端**

`apps/tianshu-desktop/src-react/domains/app-settings/api/settings.api.ts` 两处改动：

① `RunRetentionSetting` 接口之后加：

```ts
/**
 * 记录文件保留期配置（RM 批；契约内联：两字段与 core TranscriptRetention 同名，
 * renderer 不 import core 子路径——同 RunRetentionSetting 先例）
 */
export interface TranscriptRetentionSetting {
  enabled: boolean;
  days: number;
}
```

② `setRunRetention` 方法之后加：

```ts
  /** 记录文件保留期（缺席 = 缺省开 30 天；不可解析后端回关闭态） */
  static async getTranscriptRetention(): Promise<TranscriptRetentionSetting> {
    return invoke<TranscriptRetentionSetting>(
      "settings:getTranscriptRetention",
    );
  }

  /** 改记录文件保留期（patch 合并当前值；坏值后端拒绝 TRANSCRIPT_RETENTION_INVALID） */
  static async setTranscriptRetention(
    patch: Partial<TranscriptRetentionSetting>,
  ): Promise<void> {
    return invoke<void>("settings:setTranscriptRetention", patch);
  }
```

- [x] **Step 4: 存储分组加保留期行**

`apps/tianshu-desktop/src-react/domains/app-settings/components/StorageGroup.tsx` 六处改动：

① `SettingsApi` 的类型导入加一项：

```ts
import {
  SettingsApi,
  type DataRootInfo,
  type RunRetentionSetting,
  type StorageInfo,
  type TranscriptRetentionSetting,
} from "../api/settings.api";
```

② 头注释第 3 行「与执行历史保留（开关 + 成功/失败保留天数，patch 即存）」之后加一行：

```ts
 * 与记录文件保留期（RM 批：开关即存，天数失焦 / 回车才提交——逐键即存会让逐位
 * 输入的中间值触发一次按该天数的清扫）
```

③ `TRANSCRIPTS_ENABLED_KEY` 常量之后加：

```ts
const TRANSCRIPT_RETENTION_DAYS_MIN = 1;
const TRANSCRIPT_RETENTION_DAYS_MAX = 3650;

/** 保留期回包形状守卫（通道回空 / 旧桩时不把 undefined 当已装载） */
function isTranscriptRetention(
  value: unknown,
): value is TranscriptRetentionSetting {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { enabled, days } = value as TranscriptRetentionSetting;
  return typeof enabled === "boolean" && typeof days === "number";
}

const isValidRetentionDays = (days: number): boolean =>
  Number.isInteger(days) &&
  days >= TRANSCRIPT_RETENTION_DAYS_MIN &&
  days <= TRANSCRIPT_RETENTION_DAYS_MAX;
```

④ 状态：`transcriptsEnabled` 的 `useState` 之后加：

```ts
  // 记录文件保留期（RM 批）：null = 未装载（控件禁用并按缺省档展示，同执行
  // 历史保留）；天数输入框另留草稿，失焦 / 回车才提交
  const [transcriptRetention, setTranscriptRetention] =
    useState<TranscriptRetentionSetting | null>(null);
  const [retentionDaysDraft, setRetentionDaysDraft] = useState("30");

  /** 写保留期状态并同步天数草稿（草稿的唯一写入口：装载 / 保存 / 回滚都经此处） */
  const applyTranscriptRetention = (next: TranscriptRetentionSetting) => {
    setTranscriptRetention(next);
    setRetentionDaysDraft(String(next.days));
  };
```

⑤ 初始载入：`Promise.all` 里 `SettingsApi.getRunRetention(),` 之后加 `SettingsApi.getTranscriptRetention(),`；`.then(([storage, items, root, retentionConfig]) => {` 改为 `.then(([storage, items, root, retentionConfig, retention]) => {`，并在 `setRetention(retentionConfig);` 之后加：

```ts
        if (isTranscriptRetention(retention)) {
          applyTranscriptRetention(retention);
        } else {
          setTranscriptRetention(null);
        }
```

`saveRetention` 函数之后加：

```ts
  /** 保存记录文件保留期：单字段 patch 乐观更新，失败回滚并提示 */
  const saveTranscriptRetention = (
    patch: Partial<TranscriptRetentionSetting>,
  ) => {
    if (!transcriptRetention) {
      return;
    }
    const previous = transcriptRetention;
    applyTranscriptRetention({ ...transcriptRetention, ...patch });
    SettingsApi.setTranscriptRetention(patch)
      .then(() => toast.success(t("settings:storage.transcriptsRetentionSaved")))
      .catch(() => {
        applyTranscriptRetention(previous);
        toast.error(t("settings:error.saveFailed"));
      });
  };

  /** 提交保留天数（失焦 / 回车）：须为 [1, 3650] 内的整数且与已存值不同，
   *  否则草稿回退为已存值、不发请求 */
  const commitRetentionDays = () => {
    const saved = transcriptRetention;
    if (!saved) {
      return;
    }
    const days = Number(retentionDaysDraft);
    if (!isValidRetentionDays(days) || days === saved.days) {
      setRetentionDaysDraft(String(saved.days));
      return;
    }
    saveTranscriptRetention({ days });
  };
```

（状态声明之后紧跟 `applyTranscriptRetention`；初始载入与保存路径都只经它写状态，不再另设同步 effect。）

⑥ JSX：会话记录文件开关那个 `{transcriptsEnabled !== null && ( <SettingSwitchRow … /> )}` 块之后、执行历史保留块的注释之前加：

```tsx
      {/* 记录文件保留期（RM 批）：未装载时控件禁用并按缺省档展示；开关即存；
          天数失焦 / 回车才提交；开关关闭时天数输入框禁用 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <Label className="text-sm font-normal">
              {t("settings:storage.transcriptsRetention")}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t("settings:storage.transcriptsRetentionDesc")}
            </p>
          </div>
          <Switch
            aria-label={t("settings:storage.transcriptsRetention")}
            checked={transcriptRetention?.enabled ?? true}
            disabled={!transcriptRetention}
            onCheckedChange={(enabled) => saveTranscriptRetention({ enabled })}
          />
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {t("settings:storage.transcriptsRetentionDays")}
          <Input
            className="h-8 w-20 text-right font-normal"
            type="number"
            min={TRANSCRIPT_RETENTION_DAYS_MIN}
            max={TRANSCRIPT_RETENTION_DAYS_MAX}
            aria-label={t("settings:storage.transcriptsRetentionDays")}
            value={retentionDaysDraft}
            onChange={(e) => setRetentionDaysDraft(e.target.value)}
            onBlur={commitRetentionDays}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                commitRetentionDays();
                (e.target as HTMLInputElement).blur();
              }
            }}
            disabled={!transcriptRetention?.enabled}
          />
        </div>
      </div>
```

- [x] **Step 5: 文案与既有测试桩补齐**

① `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json`：`storage` 对象里 `"transcriptsEnabledDesc"` 那一行之后（该行末尾补逗号）加：

```json
    "transcriptsRetention": "记录文件保留期",
    "transcriptsRetentionDesc": "自动删除超过保留天数未更新的会话记录文件；会话本身不受影响，记录可随时重新生成。关闭后文件一直保留",
    "transcriptsRetentionDays": "保留天数",
    "transcriptsRetentionSaved": "记录文件保留期设置已保存"
```

② `apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json`：同一位置加：

```json
    "transcriptsRetention": "Transcript retention",
    "transcriptsRetentionDesc": "Transcript files not updated within the retention window are deleted automatically. Sessions are unaffected and their transcripts can be regenerated at any time. Turn off to keep files indefinitely",
    "transcriptsRetentionDays": "Retention days",
    "transcriptsRetentionSaved": "Transcript retention settings saved"
```

③ `apps/tianshu-desktop/tests/app-settings/settings-entry.test.tsx` 与 `apps/tianshu-desktop/tests/app-settings/memory-group.test.tsx`：两处 `SettingsApi` 模块桩里 `setRunRetention: vi.fn(async () => undefined),` 之后各加两行：

```ts
    getTranscriptRetention: vi.fn(async () => ({ enabled: true, days: 30 })),
    setTranscriptRetention: vi.fn(async () => undefined),
```

- [x] **Step 6: 跑界面测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/app-settings/storage-group-transcript-retention.test.tsx tests/app-settings/settings-entry.test.tsx tests/app-settings/memory-group.test.tsx tests/app-settings/settings-dialog.test.tsx tests/app-settings/settings-shortcuts.test.tsx tests/ai/app-settings-retention.test.tsx > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: PASS（新文件 8 条；凡渲染存储分组的既有测试不回归）。若 `settings-dialog.test.tsx` / `settings-shortcuts.test.tsx` 的通道分发桩对未知通道抛错而转红，就在它们的分发表里补一项 `"settings:getTranscriptRetention"` 回 `{ enabled: true, days: 30 }`（组件对回空已有守卫，这两个文件只为桩的严格而补）。

- [x] **Step 7: lint、类型检查与提交**

Run:

```bash
cd apps/tianshu-desktop && npm run lint > /tmp/rm-lint-dsk.log 2>&1; echo "exit=$?"
```

```bash
npm run typecheck > /tmp/rm-tsc.log 2>&1; echo "exit=$?"
```

Expected: 两个 `exit=0`。

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/app-settings/api/settings.api.ts apps/tianshu-desktop/src-react/domains/app-settings/components/StorageGroup.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json apps/tianshu-desktop/tests/app-settings/storage-group-transcript-retention.test.tsx apps/tianshu-desktop/tests/app-settings/settings-entry.test.tsx apps/tianshu-desktop/tests/app-settings/memory-group.test.tsx
/usr/bin/git commit -m "feat(transcript): 设置页存储分组加记录文件保留期行——开关即存、天数失焦或回车提交、回包形状守卫与中英文案（RM-T3）"
```

### Task 4: 无头端——`config.yml` 保留期段、启动与每日清扫（RM-T4）

**Files:**
- Modify: `apps/tianshu-server/src/commons/config/tianshu-config.entity.ts`
- Modify: `apps/tianshu-server/src/core/transcript.module.ts`
- Modify: `apps/tianshu-server/src/core/session-transcript.service.ts`
- Modify: `apps/tianshu-server/src/config/config.yml`
- Test: `apps/tianshu-server/test/core/session-transcript.spec.ts`

**Interfaces:**
- Consumes（Task 1 产出，经 `@tianshu/core/dist/session-transcript`）: `parseTranscriptRetention(raw: unknown)`、`SessionTranscriptProjector.sweepExpired(days)`。
- Produces:
  - `SessionTranscriptOptions.retention?: unknown`（**可选**——既有 jest 直构不传即缺省，零改动）
  - `SessionTranscriptService.sweepExpired(): Promise<number>`、`onModuleDestroy(): void`、常量 `RETENTION_SWEEP_INTERVAL_MS`
  - 配置类 `TianshuTranscriptConfig { retention: TianshuTranscriptRetentionConfig }`、`TianshuTranscriptRetentionConfig { enabled: boolean; days: number }`（各带 `getDefault()`），挂在 `TianshuConfig.transcript?`

- [x] **Step 0: 重建共享包 dist**

Run: `npm run sync:core -w apps/tianshu-server > /tmp/rm-sync.log 2>&1; echo "exit=$?"`
Expected: `exit=0`（Task 1 改了 core 源码，服务端经 dist 消费）。

- [x] **Step 1: 写无头端保留期测试（先红）**

`apps/tianshu-server/test/core/session-transcript.spec.ts` 三处改动：

① `node:fs` 的 import 列表加 `mkdirSync,`（放在 `existsSync,` 之后）与 `utimesSync,`（放在 `rmSync` 之后、`writeFileSync` 之前）。

② `kindsOf` 定义之后加：

```ts
  /** 直落一份「daysAgo 天前最后写入」的记录文件（保留期以文件 mtime 为时钟）；
   *  目录兜底创建——单独过滤跑保留期用例时 transcripts/ 可能尚未建 */
  const putAgedFile = (sessionId: number, daysAgo: number): void => {
    const file = fileOf(sessionId);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '');
    const at = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    utimesSync(file, at, at);
  };
```

③ 文件末尾（最后一个 `it` 之后、`describe` 收尾之前）加三个用例：

```ts
  // RM 批（spec 2026-12-22 §4.1 / §4.3 / §4.5）：保留期——归一单份在 core，这里钉装配语义
  it('sweepExpired：缺省 30 天——31 天前的删、29 天前的留；关闭返回 0；不可解析返回 0 并记 warn', async () => {
    const { transcripts } = makeTranscriptRunner([]);
    putAgedFile(999_301, 31);
    putAgedFile(999_302, 29);
    expect(await transcripts.sweepExpired()).toBe(1);
    expect(existsSync(fileOf(999_301))).toBe(false);
    expect(existsSync(fileOf(999_302))).toBe(true);

    const off = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
      retention: { enabled: false, days: 7 },
    });
    putAgedFile(999_302, 400);
    expect(await off.sweepExpired()).toBe(0);
    expect(existsSync(fileOf(999_302))).toBe(true);

    const broken = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
      retention: { enabled: true, days: 0 },
    });
    const warnSpy = jest.spyOn(Logger.prototype, 'warn');
    try {
      expect(await broken.sweepExpired()).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(
        `会话记录保留期配置不可解析，按关闭处理（不清扫）：目录 ${path.join(dirs.dataRoot, 'transcripts')}`,
      );
    } finally {
      warnSpy.mockRestore();
    }
    expect(existsSync(fileOf(999_302))).toBe(true);
    // 清场：describe 内共享目录，不把过期文件留给下一条用例
    rmSync(fileOf(999_302));
  }, 15000);

  it('sweepExpired：天数取配置值（7 天——8 天前的删、6 天前的留）', async () => {
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
      retention: { enabled: true, days: 7 },
    });
    putAgedFile(999_311, 8);
    putAgedFile(999_312, 6);
    expect(await transcripts.sweepExpired()).toBe(1);
    expect(existsSync(fileOf(999_311))).toBe(false);
    expect(existsSync(fileOf(999_312))).toBe(true);
    // 清场：describe 内共享目录，不把未过期文件留给下一条用例
    rmSync(fileOf(999_312));
  }, 15000);

  it('onModuleInit：挂每日定时器（24 小时）——触发即按保留期清扫并记 info；onModuleDestroy 清理定时器', async () => {
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    const clearIntervalSpy = jest.spyOn(global, 'clearInterval');
    const logSpy = jest.spyOn(Logger.prototype, 'log');
    try {
      const transcripts = new SessionTranscriptService(db.prisma, {
        dataRoot: dirs.dataRoot,
        appVersion: 'test',
        retention: { enabled: true, days: 7 },
      });
      putAgedFile(999_321, 8);
      transcripts.onModuleInit();
      // 启动清扫先行落定（同样按 7 天删）
      await waitFor(() => {
        expect(existsSync(fileOf(999_321))).toBe(false);
      });
      const tickIndex = setIntervalSpy.mock.calls.findIndex(
        (call) => call[1] === 24 * 60 * 60 * 1000,
      );
      expect(tickIndex).toBeGreaterThanOrEqual(0);
      const timer = setIntervalSpy.mock.results[tickIndex]
        .value as NodeJS.Timeout;
      const tick = setIntervalSpy.mock.calls[tickIndex][0];
      logSpy.mockClear();
      putAgedFile(999_322, 8);
      tick();
      await waitFor(() => {
        expect(existsSync(fileOf(999_322))).toBe(false);
        expect(logSpy).toHaveBeenCalledWith(
          `会话记录保留期清扫：目录 ${path.join(dirs.dataRoot, 'transcripts')}，删除过期文件 1 个`,
        );
      });
      transcripts.onModuleDestroy();
      expect(clearIntervalSpy).toHaveBeenCalledWith(timer);
    } finally {
      logSpy.mockRestore();
      clearIntervalSpy.mockRestore();
      setIntervalSpy.mockRestore();
    }
  }, 15000);
```

另在既有的两个 `onModuleInit` 用例（「启动清扫删孤儿」「清扫落定后记 info」）的 `it` 体末尾各补一行收尾（不留定时器）：

```ts
    transcripts.onModuleDestroy();
```

（「清扫落定后记 info」用例写在 `try` 的末尾、`logSpy` 还原之前。）

- [x] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-server -- test/core/session-transcript.spec.ts > /tmp/rm-srv.log 2>&1; echo "exit=$?"`
Expected: FAIL——`transcripts.sweepExpired is not a function`、`transcripts.onModuleDestroy is not a function`（TypeScript 层先报属性不存在）。

- [x] **Step 3: 配置实体与模块装配**

① `apps/tianshu-server/src/commons/config/tianshu-config.entity.ts`：

`TianshuConfig` 类里 `graph?: TianshuGraphConfig;` 之后加：

```ts
  // 会话记录配置（RM 批：transcript.retention 保留期）
  transcript?: TianshuTranscriptConfig;
```

`getDefault()` 里 `defaultConfig.graph = TianshuGraphConfig.getDefault();` 之后加：

```ts
    defaultConfig.transcript = TianshuTranscriptConfig.getDefault();
```

在 `TianshuGraphConfig` 类之后加两个类：

```ts
/**
 * 会话记录保留期（config.yml `tianshu.transcript.retention` 段，RM 批，spec
 * 2026-12-22 §4.1）：与桌面 option 行 transcriptsRetention 同名同义；缺省开启
 * 30 天。归一单份在 @tianshu/core/session-transcript 的 parseTranscriptRetention
 * ——不可解析按关闭处理并记告警（宁可不删）
 */
export class TianshuTranscriptRetentionConfig {
  enabled: boolean;
  days: number;

  static getDefault(): TianshuTranscriptRetentionConfig {
    const config = new TianshuTranscriptRetentionConfig();
    config.enabled = true;
    config.days = 30;
    return config;
  }
}

/**
 * 天枢会话记录配置（config.yml `tianshu.transcript` 段，RM 批）
 */
export class TianshuTranscriptConfig {
  retention: TianshuTranscriptRetentionConfig;

  static getDefault(): TianshuTranscriptConfig {
    const config = new TianshuTranscriptConfig();
    config.retention = TianshuTranscriptRetentionConfig.getDefault();
    return config;
  }
}
```

② `apps/tianshu-server/src/core/transcript.module.ts`：类型导入加两项、工厂补 `retention`：

```ts
import {
  TianshuConfig as TianshuConfigEntity,
  TianshuTranscriptConfig,
} from 'src/commons/config/tianshu-config.entity';
```

```ts
      useFactory: (configService: ConfigService): SessionTranscriptOptions => {
        const tianshu = configService.get<TianshuConfig>(
          'tianshu',
          TianshuConfigEntity.getDefault(),
        );
        return {
          dataRoot: dataRootOf(configService),
          appVersion: String(
            configService.get<SwaggerConfig>(
              'swagger',
              SwaggerConfig.getDefault(),
            ).version,
          ),
          // RM：config.yml 的 tianshu 段未写 transcript 时回落缺省（开启 30 天）
          retention: tianshu.transcript ?? TianshuTranscriptConfig.getDefault(),
        };
      },
```

（原工厂是直接返回对象字面量，改成上面的 `const tianshu = …; return { … };` 形态；`dataRoot` / `appVersion` 两行的取值表达式逐字保留。）

- [x] **Step 4: 服务——保留期清扫与每日定时器**

`apps/tianshu-server/src/core/session-transcript.service.ts`：

① 头注释：把下面这一整行（源码里「无开关」在上一行末，「（恒开）」另起一行——以整行为锚）

```ts
 * （恒开）、无导入导出端点。失败不外抛：投影器自吞错，本类只接 warn 日志。
```

替换为（原行保留，后面接两行）：

```ts
 * （恒开）、无导入导出端点。失败不外抛：投影器自吞错，本类只接 warn 日志。
 * 保留期（RM 批，spec 2026-12-22 §4.3）：启动清扫之后、以及此后每天一次，按龄
 * 删最后写入早于保留期的记录文件；配置不可解析按关闭处理并记告警。
```

② import：

```ts
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
```

core 子路径的 import 列表加 `parseTranscriptRetention,`（按字母序放在 `TRANSCRIPT_MESSAGE_SELECT,` 之后）。

③ `SessionTranscriptOptions` 加可选字段：

```ts
  /** 保留期配置原始值（RM 批；归一单份在 core）。缺省 = 开启 30 天——直构不传即缺省 */
  retention?: unknown;
```

④ `SESSION_TRANSCRIPT_OPTIONS` 常量之后加：

```ts
/** 保留期清扫间隔：每天一次（无头端是常驻进程；文件过期最多晚一天被删） */
export const RETENTION_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
```

⑤ 类声明、字段与构造：

```ts
@Injectable()
export class SessionTranscriptService implements OnModuleInit, OnModuleDestroy {
```

`private readonly projector` 字段之后加两个字段：

```ts
  /** 保留期配置原始值（每次清扫现归一；缺省开启 30 天） */
  private readonly retention: unknown;
  /** 每日保留期清扫定时器（unref；onModuleDestroy 清理） */
  private retentionTimer: NodeJS.Timeout | null = null;
```

构造函数里 `this.dir = path.join(options.dataRoot, TRANSCRIPT_DIR_NAME);` 之后加：

```ts
    this.retention = options.retention;
```

⑥ 把 `onModuleInit` 与 `sweepOnStartup` 两个成员整体替换为：

```ts
  /** 启动清扫：孤儿（库里已不存在的会话文件）之后接保留期清扫（RM 批），均
   *  fire-and-forget、各自只记日志不抛（启动不被记录面阻断）；随后挂每日
   *  保留期清扫定时器——unref 不挡事件循环，onModuleDestroy 清理 */
  onModuleInit(): void {
    void this.sweepOnStartup();
    this.retentionTimer = setInterval(() => {
      void this.sweepExpired()
        .then((removed) => this.logExpiredSweep(removed))
        .catch((error) =>
          this.logger.warn(this.failureOf('保留期清扫失败', error)),
        );
    }, RETENTION_SWEEP_INTERVAL_MS);
    this.retentionTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.retentionTimer !== null) {
      clearInterval(this.retentionTimer);
      this.retentionTimer = null;
    }
  }

  private async sweepOnStartup(): Promise<void> {
    try {
      const removed = await this.projector.sweepOrphans();
      this.logger.log(
        `会话记录启动清扫完成：目录 ${this.dir}，删除孤儿文件 ${removed} 个`,
      );
    } catch (error) {
      this.logger.warn(this.failureOf('启动清扫失败', error));
    }
    await this.sweepExpired()
      .then((removed) => this.logExpiredSweep(removed))
      .catch((error) =>
        this.logger.warn(this.failureOf('保留期清扫失败', error)),
      );
  }

  /** 失败日志的统一形态：`会话记录<标签>：目录 <dir>（<原因>）` */
  private failureOf(label: string, error: unknown): string {
    return `会话记录${label}：目录 ${this.dir}（${
      error instanceof Error ? error.message : String(error)
    }）`;
  }

  /** 保留期清扫有删除才记 info（记录面是否生效可观测） */
  private logExpiredSweep(removed: number): void {
    if (removed > 0) {
      this.logger.log(
        `会话记录保留期清扫：目录 ${this.dir}，删除过期文件 ${removed} 个`,
      );
    }
  }
```

⑦ `sweepOrphans()` 方法之后加：

```ts
  /** 保留期清扫（RM 批，spec 2026-12-22 §4.2）：删最后写入早于保留期的记录文件，
   *  返回删除数；保留期关闭返回 0，不可解析按关闭处理并记告警（宁可不删） */
  sweepExpired(): Promise<number> {
    const { retention, malformed } = parseTranscriptRetention(this.retention);
    if (malformed) {
      this.logger.warn(
        `会话记录保留期配置不可解析，按关闭处理（不清扫）：目录 ${this.dir}`,
      );
      return Promise.resolve(0);
    }
    return retention.enabled
      ? this.projector.sweepExpired(retention.days)
      : Promise.resolve(0);
  }
```

⑧ `apps/tianshu-server/src/config/config.yml`：`handshake: true` 那一行之后加：

```yaml

  # 会话记录保留期（RM 批；缺省开启 30 天——与桌面端同语义）：最后写入超过
  # days 天未更新的会话记录文件自动删除（会话本身不受影响，记录可重新生成）；
  # enabled: false 关闭后文件一直保留。days 取 1–3650 的整数；配置不可解析时
  # 按关闭处理并记告警（宁可不删）
  transcript:
    retention:
      enabled: true
      days: 30
```

- [x] **Step 5: 跑服务端单测确认通过**

Run: `npm run test -w apps/tianshu-server -- test/core/session-transcript.spec.ts > /tmp/rm-srv.log 2>&1; echo "exit=$?"`
Expected: PASS（既有用例含两个 `onModuleInit` 用例 + 新增三条）。

- [x] **Step 6: lint、构建与提交**

Run:

```bash
npm run lint -w apps/tianshu-server > /tmp/rm-lint-srv.log 2>&1; echo "exit=$?"
```

```bash
npm run build -w apps/tianshu-server > /tmp/rm-srv-build.log 2>&1; echo "exit=$?"
```

Expected: 两个 `exit=0`（lint 带 `--fix`，若有文件被自动改格式，一并提交）。

```bash
/usr/bin/git add apps/tianshu-server/src/commons/config/tianshu-config.entity.ts apps/tianshu-server/src/core/transcript.module.ts apps/tianshu-server/src/core/session-transcript.service.ts apps/tianshu-server/src/config/config.yml apps/tianshu-server/test/core/session-transcript.spec.ts
/usr/bin/git commit -m "feat(transcript): 无头端记录保留期——config.yml tianshu.transcript.retention 段、启动清扫后接按龄清扫与每日定时器、销毁钩子清理（RM-T4）"
```

### Task 5: 桌面主进程——记忆文件真源迁移（RM-T5）

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts`
- Create: `apps/tianshu-desktop/tests/ai/memory-file.test.ts`
- Modify: `packages/tianshu-core/src/personalization-config.ts`、`packages/tianshu-core/src/personalization-budget.test.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/personalization.config.ts`（再导出列表加 `memoryProfileUserIdOf`）
- Modify: `apps/tianshu-desktop/electron/commons/paths.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/personalization.repo.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/memory.service.ts`、`memory-scheduler.ts`
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts`
- Modify: `apps/tianshu-desktop/electron/Application.ts`
- Modify: `apps/tianshu-desktop/electron/domains/backup/snapshot.ts`
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（drift 基线过账：读段差异 +3 行）
- Test: `apps/tianshu-desktop/tests/ai/memory-file.test.ts`、`tests/ai/settings.service.test.ts`、`tests/ai/backup/snapshot.test.ts`、`tests/commons/paths.test.ts`

**Interfaces:**
- Consumes: `PERSONALIZATION_LIMITS.memoryProfile`、`memoryProfileKeyFor(userId)`（core 主 barrel）；`setAppOption` / `listAppOptions` / `OptionPrismaLike`（option-store）；`fromAppOptions` 等（`personalization.config`）。
- Produces（Task 6 依赖，名称逐字使用）:
  - core 主 barrel 新增 `memoryProfileUserIdOf(name: string): number | null`
  - `paths.ts` 新增 `memoryDir(): string`、`memoryUserDir(userId: number): string`
  - `memory-file.ts` 导出：`MEMORY_FILE_NAME`（`"memory.md"`）、`MEMORY_PROFILE_LIMIT`、`installMemoryFile({ userDir })`、`uninstallMemoryFile()`、`memoryFileInstalled()`、`normalizeMemoryText(raw)`、`effectiveMemoryText(raw)`、`readMemoryProfile(userId, fallback)`、`writeMemoryProfile(userId, text)`、`persistPersonalizationOption(name, value)`、`applyMemoryProfileFile(userId, config)`、`overlayMemoryProfiles(rows)`、`ensureMemoryFile(userId, fallback): Promise<MemoryFileInfo | null>`、`backfillMemoryFiles(db): Promise<number>`；类型 `MemoryFileInfo { path: string; overLimit: boolean }`

**设计要点（spec §5）**：文件即真源（RM11）——读入口文件在场取文件、缺席回落 option 影子行；四个写入口收敛到 `writeMemoryProfile`（先写文件、成功后落影子行，影子行落原文）。模块不静态依赖 `paths.ts`，目录经 `installMemoryFile` 注册（RM17）；未注册时行为与改动前逐字一致。

- [x] **Step 0: 重建共享包 dist 并写 core 反解函数**

① `packages/tianshu-core/src/personalization-config.ts`：`memoryProfileKeyFor` 函数之后加：

```ts
/** 画像正文 per-user key 反解（MF 批）：`personalization.<userId>.memoryProfile` → userId
 *  （正整数）；其余——含旧全局键 personalization.memoryProfile——返回 null。主进程写
 *  入口据此把画像键分流到记忆文件 */
export function memoryProfileUserIdOf(name: string): number | null {
  const match = /^personalization\.(\d+)\.memoryProfile$/.exec(name);
  if (match === null) {
    return null;
  }
  const userId = Number(match[1]);
  return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}
```

② `packages/tianshu-core/src/personalization-budget.test.ts`：该文件 `./personalization-config` 的 import 列表补 `PERSONALIZATION_KEYS,` 与 `memoryProfileUserIdOf,`（按字母序插入），并在「memoryProfileKeyFor / LastCompiledAt / LastError 三键」用例之后加：

```ts
  it("memoryProfileUserIdOf：画像键反解 userId；其余键与 userId 0 返回 null（MF）", () => {
    expect(memoryProfileUserIdOf(memoryProfileKeyFor(12))).toBe(12);
    expect(memoryProfileUserIdOf("personalization.0.memoryProfile")).toBeNull();
    expect(memoryProfileUserIdOf(PERSONALIZATION_KEYS.memoryProfile)).toBeNull();
    expect(
      memoryProfileUserIdOf("personalization.12.memoryLastCompiledAt"),
    ).toBeNull();
    expect(memoryProfileUserIdOf("theme")).toBeNull();
  });
```

③ `apps/tianshu-desktop/electron/domains/ai/personalization/personalization.config.ts`：再导出列表（`export { … } from "@tianshu/core";`）里 `memoryProfileKeyFor,` 之后加一行——主进程文件面统一从本模块取画像键的拼装与反解（该列表是具名再导出，不是 `export *`）：

```ts
  memoryProfileUserIdOf,
```

Run: `npm run test:packages -- personalization-budget > /tmp/rm-pkg.log 2>&1; echo "exit=$?"` → `exit=0`。
Run: `npm run sync:core -w apps/tianshu-server > /tmp/rm-sync.log 2>&1; echo "exit=$?"` → `exit=0`。

- [x] **Step 1: 路径函数**

`apps/tianshu-desktop/electron/commons/paths.ts`：`transcriptsDir()` 之后加：

```ts
/** 个人记忆文件根（MF 批）：每用户一目录 memory/<userId>/memory.md——画像记忆的真源，
 *  随应用数据备份（BACKUP_ASSET_DIRS） */
export function memoryDir(): string {
  return appDataDir("memory");
}

/** 某用户的记忆文件目录（userId 须为正整数——调用方经 memoryProfileUserIdOf 保证） */
export function memoryUserDir(userId: number): string {
  return path.join(memoryDir(), String(userId));
}
```

`apps/tianshu-desktop/tests/commons/paths.test.ts`：paths import 列表加 `memoryDir,`、`memoryUserDir,`（放在 `jwtSecretPath,` 之后）；「各目录落在对应分组下且子目录名正确」用例里 `expect(jwtSecretPath())…` 之后加：

```ts
    expect(memoryDir()).toBe(path.join(appDataHome(), "memory"));
    expect(memoryUserDir(7)).toBe(path.join(appDataHome(), "memory", "7"));
```

- [x] **Step 2: 写记忆文件模块的失败测试**

新建 `apps/tianshu-desktop/tests/ai/memory-file.test.ts`：

```ts
/**
 * 个人记忆文件（MF，RM 批，spec 2026-12-22 §5）单测：真临时目录 + 内存 option 行。
 * - 归一与截限：形态归一作用于落盘与生效两处，截限只作用于生效副本（RM13）
 * - 未装配 = 文件面关闭：读回落、写只落影子行（既有单测零回归的前提，RM17）
 * - 读写：文件即真源、影子行落原文（RM11 / RM14）、权限、失败语义
 * - 读叠加：loadPersonalization 与 settings:getAll 两入口（RM15）
 * - 启动回填与确保文件在场（RM16）；Application 装配绑定
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-memory-file-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-memory-file-app-${process.pid}`),
    isPackaged: false,
  },
}));

vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

/** 内存 option 行（findMany / updateMany / create 均可断言） */
const optionRows = new Map<string, string>();
const optionStub = {
  findMany: vi.fn(
    async (args: { where: { type: string; name?: { in: string[] } } }) => {
      const names = args.where.name?.in;
      return [...optionRows]
        .filter(([name]) => !names || names.includes(name))
        .map(([name, value]) => ({ name, value }));
    },
  ),
  updateMany: vi.fn(
    async (args: { where: { name: string }; data: { value: string } }) => {
      if (!optionRows.has(args.where.name)) {
        return { count: 0 };
      }
      optionRows.set(args.where.name, args.data.value);
      return { count: 1 };
    },
  ),
  create: vi.fn(async (args: { data: { name: string; value: string } }) => {
    optionRows.set(args.data.name, args.data.value);
    return {};
  }),
};
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    option: {
      findMany: (args: unknown) => optionStub.findMany(args),
      updateMany: (args: unknown) => optionStub.updateMany(args),
      create: (args: unknown) => optionStub.create(args),
    },
  },
}));

import Log from "../../electron/commons/Log";
import prisma from "../../electron/commons/prisma-client";
import {
  PERSONALIZATION_KEYS,
  defaultPersonalization,
  memoryProfileKeyFor,
} from "../../electron/domains/ai/personalization/personalization.config";
import { loadPersonalization } from "../../electron/domains/ai/personalization/personalization.repo";
import {
  MEMORY_PROFILE_LIMIT,
  applyMemoryProfileFile,
  backfillMemoryFiles,
  effectiveMemoryText,
  ensureMemoryFile,
  installMemoryFile,
  memoryFileInstalled,
  normalizeMemoryText,
  overlayMemoryProfiles,
  persistPersonalizationOption,
  readMemoryProfile,
  uninstallMemoryFile,
  writeMemoryProfile,
} from "../../electron/domains/ai/personalization/memory-file";

const PROFILE_KEY = memoryProfileKeyFor(7);
const LEGACY_KEY = PERSONALIZATION_KEYS.memoryProfile;

let root: string;
const fileOf = (userId: number) =>
  path.join(root, "memory", String(userId), "memory.md");
/** 绕过模块直接落一份文件（模拟外部编辑器 / 旧版本） */
const putFile = (userId: number, text: string) => {
  mkdirSync(path.dirname(fileOf(userId)), { recursive: true });
  writeFileSync(fileOf(userId), text);
};

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "memory-file-"));
  optionRows.clear();
  vi.clearAllMocks();
  installMemoryFile({
    userDir: (userId) => path.dirname(fileOf(userId)),
  });
});

afterEach(() => {
  uninstallMemoryFile();
  rmSync(root, { recursive: true, force: true });
});

describe("normalizeMemoryText / effectiveMemoryText（RM13）", () => {
  it("形态归一：去 BOM、CRLF 与 CR 归一为 LF、去首尾空白", () => {
    expect(normalizeMemoryText("\uFEFF## 工作背景\r\n后端\r\n\r\n  ")).toBe(
      "## 工作背景\n后端",
    );
  });

  it("截限只作用于生效副本：超过上限只取前 8000 字符", () => {
    const long = "x".repeat(MEMORY_PROFILE_LIMIT + 500);
    expect(effectiveMemoryText(long)).toHaveLength(MEMORY_PROFILE_LIMIT);
    expect(normalizeMemoryText(long)).toHaveLength(MEMORY_PROFILE_LIMIT + 500);
  });
});

describe("未装配 = 文件面关闭（RM17）", () => {
  beforeEach(() => {
    uninstallMemoryFile();
  });

  it("读回落 fallback；写只落影子行（原文）、不触磁盘；叠加与回填均为空操作", async () => {
    const config = defaultPersonalization();
    const rows = [{ name: PROFILE_KEY, value: "库里" }];
    expect(memoryFileInstalled()).toBe(false);
    expect(await readMemoryProfile(7, "库里")).toBe("库里");
    await writeMemoryProfile(7, "  新画像  ");
    expect(optionRows.get(PROFILE_KEY)).toBe("  新画像  ");
    expect(existsSync(path.join(root, "memory"))).toBe(false);
    expect(await applyMemoryProfileFile(7, config)).toBe(config);
    expect(await overlayMemoryProfiles(rows)).toBe(rows);
    expect(await ensureMemoryFile(7, "x")).toBeNull();
    expect(await backfillMemoryFiles(prisma.option)).toBe(0);
  });
});

describe("writeMemoryProfile / readMemoryProfile（RM11 / RM14）", () => {
  it("写入：文件 = 形态归一后的全文（不截限）；影子行 = 原文；读回 = 截限后的生效值", async () => {
    const long = `  ${"x".repeat(MEMORY_PROFILE_LIMIT + 500)}  `;
    await writeMemoryProfile(7, long);
    expect(readFileSync(fileOf(7), "utf8")).toBe(long.trim());
    expect(optionRows.get(PROFILE_KEY)).toBe(long);
    expect(await readMemoryProfile(7, "不该用到")).toHaveLength(
      MEMORY_PROFILE_LIMIT,
    );
  });

  it("POSIX 权限：目录 0700、文件 0600；原子写不留临时文件", async () => {
    await writeMemoryProfile(7, "## 工作背景\n画像");
    expect(statSync(path.dirname(fileOf(7))).mode & 0o777).toBe(0o700);
    expect(statSync(fileOf(7)).mode & 0o777).toBe(0o600);
    expect(readdirSync(path.dirname(fileOf(7)))).toEqual(["memory.md"]);
  });

  it("文件缺席：读回落 fallback 且不告警；删除文件不等于清空（回落影子行，RM16）", async () => {
    await writeMemoryProfile(7, "第一次");
    rmSync(fileOf(7));
    expect(await readMemoryProfile(7, optionRows.get(PROFILE_KEY)!)).toBe(
      "第一次",
    );
    expect(Log.warn).not.toHaveBeenCalled();
  });

  it("读失败（路径被目录占用）：回落 fallback 并告警", async () => {
    mkdirSync(fileOf(7), { recursive: true });
    expect(await readMemoryProfile(7, "库里")).toBe("库里");
    expect(Log.warn).toHaveBeenCalled();
  });

  it("影子行写失败只告警、不致命；文件（真源）已写成功", async () => {
    // updateMany 拒绝即抛、走不到 create——不给 create 排一次性拒绝（clearAllMocks
    // 不清一次性队列，残留会泄漏到后续用例）
    optionStub.updateMany.mockRejectedValueOnce(new Error("EACCES"));
    await expect(writeMemoryProfile(7, "画像")).resolves.toBeUndefined();
    expect(readFileSync(fileOf(7), "utf8")).toBe("画像");
    expect(Log.warn).toHaveBeenCalled();
  });

  it("文件写失败上抛（保存失败）且不落影子行", async () => {
    writeFileSync(path.join(root, "blocker"), "");
    installMemoryFile({ userDir: () => path.join(root, "blocker", "7") });
    await expect(writeMemoryProfile(7, "画像")).rejects.toThrow();
    expect(optionStub.updateMany).not.toHaveBeenCalled();
    expect(optionStub.create).not.toHaveBeenCalled();
  });
});

describe("persistPersonalizationOption（主进程写入口，RM14）", () => {
  it("画像键 → 记忆文件 + 影子行；其余键照旧落 option 表、不建文件", async () => {
    await persistPersonalizationOption(PROFILE_KEY, "文件里的画像");
    expect(readFileSync(fileOf(7), "utf8")).toBe("文件里的画像");
    expect(optionRows.get(PROFILE_KEY)).toBe("文件里的画像");
    await persistPersonalizationOption("theme", "dark");
    expect(optionRows.get("theme")).toBe("dark");
  });

  it("旧全局键（未登录态）不是画像键：只落 option 表、不建目录", async () => {
    await persistPersonalizationOption(LEGACY_KEY, "全局");
    expect(optionRows.get(LEGACY_KEY)).toBe("全局");
    expect(existsSync(path.join(root, "memory"))).toBe(false);
  });
});

describe("读叠加（RM15）", () => {
  it("loadPersonalization(userId)：文件在场取文件；文件改了下一次读即变；删了回落影子行", async () => {
    await writeMemoryProfile(7, "文件里的画像");
    expect((await loadPersonalization(7)).memoryProfile).toBe("文件里的画像");
    putFile(7, "手改后的画像");
    expect((await loadPersonalization(7)).memoryProfile).toBe("手改后的画像");
    rmSync(fileOf(7));
    expect((await loadPersonalization(7)).memoryProfile).toBe("文件里的画像");
  });

  it("loadPersonalization() 不带 userId（旧全局键路径）：不叠加", async () => {
    optionRows.set(LEGACY_KEY, "全局画像");
    expect((await loadPersonalization()).memoryProfile).toBe("全局画像");
  });

  it("overlayMemoryProfiles：画像键行的值换成文件生效值（归一）；其余行原样；不改入参", async () => {
    await writeMemoryProfile(7, "文件里的画像");
    const rows = [
      { name: "theme", value: "dark" },
      { name: PROFILE_KEY, value: "文件里的画像" },
      { name: LEGACY_KEY, value: "全局" },
    ];
    expect(await overlayMemoryProfiles(rows)).toEqual(rows);
    putFile(7, "  手改  ");
    const overlaid = await overlayMemoryProfiles(rows);
    expect(overlaid.map((row) => row.value)).toEqual(["dark", "手改", "全局"]);
    expect(rows[1].value).toBe("文件里的画像");
  });
});

describe("ensureMemoryFile / backfillMemoryFiles（RM16 / RM19）", () => {
  it("ensure：文件已在 → 路径 + 超限标志；缺席 → 以 fallback 补建（空 fallback 建空文件）", async () => {
    putFile(7, "x".repeat(MEMORY_PROFILE_LIMIT + 1));
    expect(await ensureMemoryFile(7, "不该用到")).toEqual({
      path: fileOf(7),
      overLimit: true,
    });
    expect(await ensureMemoryFile(8, "影子行画像")).toEqual({
      path: fileOf(8),
      overLimit: false,
    });
    expect(readFileSync(fileOf(8), "utf8")).toBe("影子行画像");
    await ensureMemoryFile(9, "");
    expect(readFileSync(fileOf(9), "utf8")).toBe("");
  });

  it("ensure：非法 userId 与未装配返回 null", async () => {
    expect(await ensureMemoryFile(0, "x")).toBeNull();
    uninstallMemoryFile();
    expect(await ensureMemoryFile(7, "x")).toBeNull();
  });

  it("backfill：非空画像行补建、空行不建、文件已在跳过（幂等）；旧全局键不建；返回补建数", async () => {
    optionRows.set(PROFILE_KEY, "  用户七的画像  ");
    optionRows.set(memoryProfileKeyFor(8), "   ");
    optionRows.set(memoryProfileKeyFor(9), "用户九的画像");
    await writeMemoryProfile(9, "已是文件的画像");
    optionRows.set(LEGACY_KEY, "旧全局画像");
    optionRows.set("theme", "dark");
    expect(await backfillMemoryFiles(prisma.option)).toBe(1);
    expect(readFileSync(fileOf(7), "utf8")).toBe("用户七的画像");
    expect(existsSync(fileOf(8))).toBe(false);
    expect(readFileSync(fileOf(9), "utf8")).toBe("已是文件的画像");
    expect(existsSync(path.join(root, "memory", "0"))).toBe(false);
    expect(await backfillMemoryFiles(prisma.option)).toBe(0);
  });

  it("backfill：读 option 行失败只告警、返回 0", async () => {
    optionStub.findMany.mockRejectedValueOnce(new Error("boom"));
    expect(await backfillMemoryFiles(prisma.option)).toBe(0);
    expect(Log.warn).toHaveBeenCalled();
  });
});

describe("Application 装配绑定（漏注册时文件面静默关闭，RM17）", () => {
  it("Application.ts 注册记忆文件目录、启动回填，且被控面写入口走 persistPersonalizationOption", () => {
    const source = readFileSync(
      path.resolve(__dirname, "../../electron/Application.ts"),
      "utf8",
    );
    expect(
      source.split("installMemoryFile({ userDir: memoryUserDir })").length - 1,
    ).toBe(1);
    expect(source.split("backfillMemoryFiles(prisma.option)").length - 1).toBe(
      1,
    );
    expect(source).toContain("save: persistPersonalizationOption");
  });
});
```

- [x] **Step 3: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/ai/memory-file.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: FAIL——`Failed to resolve import "../../electron/domains/ai/personalization/memory-file"`（模块尚不存在）。

- [x] **Step 4: 写 `memory-file.ts`**

新建 `apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts`：

```ts
/**
 * 个人记忆文件（MF，RM 批，spec 2026-12-22 §5）：画像记忆（memoryProfile）的真源——
 * 每用户一份 <数据根分组>/memory/<userId>/memory.md。
 * - 文件即真源（RM11）：读入口文件在场取文件、缺席回落 option 影子行；写入口先写
 *   文件、成功后落影子行（影子行两个用途：降级到旧版本不断忆；升级首启的回填来源）
 * - 生效值 = 形态归一（去 BOM / 换行归一 / 去首尾空白）后截前 8000 字符；截限只作用
 *   于生效副本，盘上文件不动（RM13）
 * - 目录经显式注册注入（RM17）：本模块不静态依赖 commons/paths（它 import electron，
 *   而 personalization.repo 的间接依赖面很宽）。未注册 = 文件面关闭：读不叠加、写只
 *   落影子行——与改动前逐字一致
 * - 失败语义：读失败回落 + 告警；写文件失败上抛（真源写不进去不能报成功，RM14）；
 *   影子行写失败只告警
 * 纪律：禁用 enum 与构造参数属性；不新增依赖。
 */
import fs from "node:fs/promises";
import path from "node:path";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import {
  listAppOptions,
  setAppOption,
  type OptionPrismaLike,
} from "../../app-settings/option-store";
import {
  PERSONALIZATION_LIMITS,
  memoryProfileKeyFor,
  memoryProfileUserIdOf,
  type PersonalizationConfig,
} from "./personalization.config";

/** 记忆文件名（四段式画像 markdown 本体，无固定头 / frontmatter） */
export const MEMORY_FILE_NAME = "memory.md";
/** 画像生效副本的字符上限（单源 PERSONALIZATION_LIMITS.memoryProfile） */
export const MEMORY_PROFILE_LIMIT = PERSONALIZATION_LIMITS.memoryProfile;

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

/** 记忆文件信息（设置页记忆文件行 / 打开 / 显示位置的前置） */
export interface MemoryFileInfo {
  /** 记忆文件绝对路径 */
  path: string;
  /** 文件超过画像字符上限——生效副本被截断 */
  overLimit: boolean;
}

let userDirOf: ((userId: number) => string) | null = null;

/** 装配目录解析（Application 启动时调用一次；测试注册临时目录） */
export function installMemoryFile(location: {
  userDir: (userId: number) => string;
}): void {
  userDirOf = location.userDir;
}

/** 卸载目录解析（测试收尾）：文件面回到关闭态 */
export function uninstallMemoryFile(): void {
  userDirOf = null;
}

/** 文件面是否已装配 */
export function memoryFileInstalled(): boolean {
  return userDirOf !== null;
}

/** 某用户的记忆文件路径：未装配或 userId 非正整数返回 null */
function filePathOf(userId: number): string | null {
  if (userDirOf === null || !Number.isInteger(userId) || userId < 1) {
    return null;
  }
  return path.join(userDirOf(userId), MEMORY_FILE_NAME);
}

function isENOENT(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

/** 告警兜底：宿主 logger 自身抛错不得外溢 */
function warn(message: string, error?: unknown): void {
  try {
    Log.warn(message, error);
  } catch {
    // logger 抛错不影响调用方
  }
}

/** 形态归一：去 BOM、CRLF 与 CR 归一为 LF、去首尾空白 */
export function normalizeMemoryText(raw: string): string {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
}

/** 生效值：形态归一后截前 8000 字符（盘上文件不动） */
export function effectiveMemoryText(raw: string): string {
  return normalizeMemoryText(raw).slice(0, MEMORY_PROFILE_LIMIT);
}

/** 读文件原文；仅文件不存在（ENOENT）返回 null，其余错误上抛 */
async function readMemoryFile(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (isENOENT(error)) {
      return null;
    }
    throw error;
  }
}

/** 读某用户的画像生效值：文件在场取文件；缺席或读取失败回落 fallback（option
 *  影子行）——不外抛 */
export async function readMemoryProfile(
  userId: number,
  fallback: string,
): Promise<string> {
  const filePath = filePathOf(userId);
  if (filePath === null) {
    return fallback;
  }
  try {
    const raw = await readMemoryFile(filePath);
    return raw === null ? fallback : effectiveMemoryText(raw);
  } catch (error) {
    warn(`[memory-file] 用户 ${userId} 的记忆文件读取失败，回落库内影子行`, error);
    return fallback;
  }
}

/** 原子整写：目录懒建（0700）→ 临时文件收紧 0600 → rename；失败清理临时文件 */
async function writeFileAtomically(
  filePath: string,
  text: string,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: DIR_MODE });
  const temp = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(temp, text, { mode: FILE_MODE });
  await fs.chmod(temp, FILE_MODE);
  try {
    await fs.rename(temp, filePath);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 写某用户的画像（全部写入口的唯一落点）：先写文件（形态归一、不截限），
 * 成功后落影子行（原文——与改动前逐字一致）。
 * 文件写失败 → 上抛（保存失败）；影子行写失败 → 只告警。
 */
export async function writeMemoryProfile(
  userId: number,
  text: string,
): Promise<void> {
  const filePath = filePathOf(userId);
  if (filePath !== null) {
    await writeFileAtomically(filePath, normalizeMemoryText(text));
  }
  try {
    await setAppOption(prisma.option, memoryProfileKeyFor(userId), text);
  } catch (error) {
    warn(`[memory-file] 用户 ${userId} 的画像影子行写入失败`, error);
  }
}

/** 个性化设置项的主进程写入口：画像键 → 记忆文件 + 影子行；其余键直落 option 表 */
export async function persistPersonalizationOption(
  name: string,
  value: string,
): Promise<void> {
  const userId = memoryProfileUserIdOf(name);
  return userId === null
    ? setAppOption(prisma.option, name, value)
    : writeMemoryProfile(userId, value);
}

/** loadPersonalization 的读叠加：画像换成记忆文件的生效值；其余字段不动 */
export async function applyMemoryProfileFile(
  userId: number,
  config: PersonalizationConfig,
): Promise<PersonalizationConfig> {
  if (!memoryFileInstalled()) {
    return config;
  }
  const profile = await readMemoryProfile(userId, config.memoryProfile);
  return profile === config.memoryProfile
    ? config
    : { ...config, memoryProfile: profile };
}

/** settings:getAll 的读叠加：每个画像键行的值换成对应用户记忆文件的生效值 */
export async function overlayMemoryProfiles(
  rows: Array<{ name: string; value: string }>,
): Promise<Array<{ name: string; value: string }>> {
  if (!memoryFileInstalled()) {
    return rows;
  }
  return Promise.all(
    rows.map(async (row) => {
      const userId = memoryProfileUserIdOf(row.name);
      return userId === null
        ? row
        : { ...row, value: await readMemoryProfile(userId, row.value) };
    }),
  );
}

/** 归一后是否超过画像字符上限（生效副本会被截断） */
function isOverLimit(raw: string): boolean {
  const normalized = normalizeMemoryText(raw);
  return normalized.length > MEMORY_PROFILE_LIMIT;
}

/**
 * 确保记忆文件在场并返回其信息（设置页记忆文件行 / 打开 / 显示位置的前置）：
 * 文件缺席时以 fallback（影子行）补建——空画像也建空文件，保证「打开」有文件可开。
 * 未装配或 userId 非法返回 null；建文件失败上抛（调用方映射错误码）
 */
export async function ensureMemoryFile(
  userId: number,
  fallback: string,
): Promise<MemoryFileInfo | null> {
  const filePath = filePathOf(userId);
  if (filePath === null) {
    return null;
  }
  const raw = await readMemoryFile(filePath);
  if (raw !== null) {
    return { path: filePath, overLimit: isOverLimit(raw) };
  }
  await writeFileAtomically(filePath, normalizeMemoryText(fallback));
  return { path: filePath, overLimit: false };
}

/**
 * 启动回填（RM16）：库里画像行非空而文件尚不存在的用户，把行值落成文件。
 * 幂等（文件已在即跳过）；任何单项失败只告警不中断。返回补建数
 */
export async function backfillMemoryFiles(db: OptionPrismaLike): Promise<number> {
  if (!memoryFileInstalled()) {
    return 0;
  }
  const rows = await listAppOptions(db).catch((error: unknown) => {
    warn("[memory-file] 启动回填读 option 行失败", error);
    return [] as Array<{ name: string; value: string }>;
  });
  let created = 0;
  for (const row of rows) {
    if (await backfillRow(row)) {
      created += 1;
    }
  }
  return created;
}

/** 单个画像行的回填：画像键、行值非空、文件缺席才落文件；失败只告警。返回是否补建 */
async function backfillRow(row: {
  name: string;
  value: string;
}): Promise<boolean> {
  const userId = memoryProfileUserIdOf(row.name);
  const filePath = userId === null ? null : filePathOf(userId);
  const text = normalizeMemoryText(row.value);
  if (filePath === null || text === "") {
    return false;
  }
  try {
    if ((await readMemoryFile(filePath)) !== null) {
      return false;
    }
    await writeFileAtomically(filePath, text);
    return true;
  } catch (error) {
    warn(`[memory-file] 用户 ${userId} 的记忆文件回填失败`, error);
    return false;
  }
}
```

- [x] **Step 5: 跑模块单测确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/ai/memory-file.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: 除「Application 装配绑定」一条外全部 PASS；该条 FAIL（`Application.ts` 尚未接线）——Step 11 接线后转绿。

- [x] **Step 6: 两个读入口叠加文件值**

① `apps/tianshu-desktop/electron/domains/ai/personalization/personalization.repo.ts`：import 列表加

```ts
import { applyMemoryProfileFile } from "./memory-file";
```

`loadPersonalization` 的末尾 `return fromAppOptions(\n      userId === undefined ? rows : preferUserRows(rows, userId),\n    );` 替换为：

```ts
    const config = fromAppOptions(
      userId === undefined ? rows : preferUserRows(rows, userId),
    );
    // MF（RM15）：画像以记忆文件为真源——文件在场即覆盖影子行（缺席回落影子行）；
    // applyMemoryProfileFile 永不拒绝
    return userId === undefined
      ? config
      : applyMemoryProfileFile(userId, config);
```

头注释末尾加一段：

```ts
 * MF（RM 批，spec 2026-12-22 §5.4）：带 userId 读取时叠加记忆文件——画像的真源是
 * memory/<userId>/memory.md，option 行降为影子行；文件面未装配（单测）时不叠加。
```

② `apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts`：import 列表加

```ts
import {
  overlayMemoryProfiles,
  persistPersonalizationOption,
} from "../ai/personalization/memory-file";
```

`ipcMain.handle("settings:getAll", () => listAppOptions(this.db));` 替换为：

```ts
    // MF（RM15）：画像键行的值换成记忆文件（真源）的生效值
    ipcMain.handle("settings:getAll", async () =>
      overlayMemoryProfiles(await listAppOptions(this.db)),
    );
```

`settings:set` 处理器里的 `await setAppOption(this.db, name, value);` 替换为：

```ts
        // MF（RM14）：画像正文以记忆文件为真源——画像键转文件写入，其余键照旧
        await persistPersonalizationOption(name, value);
```

（`setAppOption` 在本文件仍被其他设置项使用，import 保留。）

- [x] **Step 7: 三个写入口收敛**

① `apps/tianshu-desktop/electron/domains/ai/personalization/memory.service.ts`：生产装配里

```ts
        save: (name, value) => setAppOption(prisma.option, name, value),
```

替换为

```ts
        // MF（RM14）：画像键落记忆文件（真源）+ 影子行，其余键照旧落 option 表
        save: persistPersonalizationOption,
```

并在 `import { loadPersonalization } from "./personalization.repo";` 之后加 `import { persistPersonalizationOption } from "./memory-file";`。本文件里 `setAppOption` 此后不再使用（`prisma` 仍被 `resolveMemorySources` / `fetchRecentConversation` 使用，保留）——删除 `import { setAppOption } from "../../app-settings/option-store";` 一行（以 lint 为准）。

② `apps/tianshu-desktop/electron/domains/ai/personalization/memory-scheduler.ts`：`persist` 方法里

```ts
    await setAppOption(prisma.option, memoryProfileKeyFor(userId), memory);
```

替换为

```ts
    // MF（RM14）：画像落记忆文件（真源）+ 影子行
    await persistPersonalizationOption(memoryProfileKeyFor(userId), memory);
```

并加 `import { persistPersonalizationOption } from "./memory-file";`。

③ `apps/tianshu-desktop/electron/Application.ts` 被控面装配里

```ts
            save: (name, value) => setAppOption(prisma.option, name, value),
```

替换为

```ts
            // MF（RM14）：画像键落记忆文件（真源）+ 影子行
            save: persistPersonalizationOption,
```

- [x] **Step 8: 启动装配与备份范围**

① `apps/tianshu-desktop/electron/Application.ts`：

- `import { setAppOption } from "./domains/app-settings/option-store";` 这一行删除（上一步后已无使用），在原位置加：

```ts
import {
  backfillMemoryFiles,
  installMemoryFile,
  persistPersonalizationOption,
} from "./domains/ai/personalization/memory-file";
```

- `import { tianshuRoot, fileHistoryDir, appDataHome } from "./commons/paths";` 改为

```ts
import {
  tianshuRoot,
  fileHistoryDir,
  appDataHome,
  memoryUserDir,
} from "./commons/paths";
```

- 启动序列里 `startTranscriptRetentionSweeps();` 之后、`await this.registerServices();` 之前加：

```ts
    // MF（RM 批）：个人记忆文件——画像真源迁到 memory/<userId>/memory.md（目录解析
    // 显式注册）；启动回填把库内既有画像落成文件（幂等，失败只告警）
    installMemoryFile({ userDir: memoryUserDir });
    void backfillMemoryFiles(prisma.option)
      .then((count) => {
        if (count > 0) {
          Log.info(`memory 启动回填：${count} 个用户的画像已落成记忆文件`);
        }
      })
      .catch((e) => Log.error("memory 启动回填失败", e));
```

② `apps/tianshu-desktop/electron/domains/backup/snapshot.ts`：

`import { …, libraryDir, … } from "../../commons/paths";` 的导入列表加 `memoryDir,`（放在 `jwtSecretPath,` 之后）；`BACKUP_ASSET_DIRS` 改为：

```ts
export const BACKUP_ASSET_DIRS = [
  "skills",
  "library",
  "attachments",
  "workflow-assets",
  "projects",
  /** 个人记忆文件（MF 批）：画像真源在盘上，必须随备份走（RM18） */
  "memory",
] as const;
```

`assetRoots` 对象里 `projects: projectsDir(),` 之后加：

```ts
    memory: memoryDir(),
```

③ `apps/tianshu-desktop/tests/ai/backup/snapshot.test.ts`：

- 契约用例的期望数组末尾加一行 `"memory",`（`"projects",` 之后）。
- 首个用例里 `writeFileSync(path.join(group, "skills", "demo", "SKILL.md"), "s");` 之后加：

```ts
    // MF：个人记忆文件随档
    mkdirSync(path.join(group, "memory", "7"), { recursive: true });
    writeFileSync(path.join(group, "memory", "7", "memory.md"), "## 工作背景\nx");
```

- 同用例里 `expect(listing.some((l) => l.startsWith("skills/"))).toBe(true);` 之后加：

```ts
    expect(listing.some((l) => l === "memory/7/memory.md")).toBe(true);
```

- [x] **Step 9: 写设置通道分流的测试并确认接线后全绿**

`apps/tianshu-desktop/tests/ai/settings.service.test.ts`：`node:fs` 的 import 列表加 `existsSync`、`readFileSync`、`readdirSync`（按字母序）；加两个 import：

```ts
import { memoryProfileKeyFor } from "../../electron/domains/ai/personalization/personalization.config";
import {
  installMemoryFile,
  uninstallMemoryFile,
} from "../../electron/domains/ai/personalization/memory-file";
```

文件末尾追加：

```ts
// RM 批（MF）：画像以记忆文件为真源——settings:getAll 叠加文件值、settings:set 把画像键
// 分流到记忆文件（spec 2026-12-22 §5.4 / §5.5）
describe("记忆文件：settings:getAll 叠加 / settings:set 分流", () => {
  const PROFILE_KEY = memoryProfileKeyFor(7);
  let memoryRoot: string;
  const memoryFile = () => path.join(memoryRoot, "7", "memory.md");

  beforeEach(() => {
    memoryRoot = mkdtempSync(path.join(tmpdir(), "settings-memory-"));
    installMemoryFile({
      userDir: (userId) => path.join(memoryRoot, String(userId)),
    });
    new SettingsService();
  });

  afterEach(() => {
    uninstallMemoryFile();
    rmSync(memoryRoot, { recursive: true, force: true });
  });

  it("getAll：画像键行的值换成记忆文件的生效值；其余行原样", async () => {
    optionRows.set("theme", "dark");
    optionRows.set(PROFILE_KEY, "库里的画像");
    mkdirSync(path.dirname(memoryFile()), { recursive: true });
    writeFileSync(memoryFile(), "  文件里的画像  ");
    await expect(handlerOf("settings:getAll")()).resolves.toEqual([
      { name: "theme", value: "dark" },
      { name: PROFILE_KEY, value: "文件里的画像" },
    ]);
  });

  it("set：画像键 → 写记忆文件 + 影子行", async () => {
    await handlerOf("settings:set")(undefined, PROFILE_KEY, "新画像");
    expect(readFileSync(memoryFile(), "utf8")).toBe("新画像");
    expect(optionRows.get(PROFILE_KEY)).toBe("新画像");
  });

  it("set：非画像键照旧只落 option 表", async () => {
    await handlerOf("settings:set")(undefined, "theme", "dark");
    expect(optionRows.get("theme")).toBe("dark");
    expect(existsSync(memoryRoot)).toBe(true);
    expect(readdirSync(memoryRoot)).toEqual([]);
  });

  it("set：文件写失败 → 保存失败（不落影子行）", async () => {
    mkdirSync(memoryFile(), { recursive: true });
    await expect(
      handlerOf("settings:set")(undefined, PROFILE_KEY, "新画像"),
    ).rejects.toThrow();
    expect(optionRows.has(PROFILE_KEY)).toBe(false);
  });
});
```

（三个 fs 函数都加在文件顶部 `node:fs` 的 import 列表里。）

Run:

```bash
npm run test -w apps/tianshu-desktop -- tests/ai/memory-file.test.ts tests/ai/settings.service.test.ts tests/ai/personalization-repo.test.ts tests/ai/memory-scheduler.test.ts tests/ai/memory-service.test.ts tests/ai/backup tests/commons/paths.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"
```

Expected: PASS（含「Application 装配绑定」用例）。若 `tests/ai/backup` 下有别的用例逐项枚举恢复目标 / 切换单元数，按新增的 `memory` 目标同步其期望值。

- [x] **Step 10: lint、类型检查、drift 与提交**

Run:

```bash
cd apps/tianshu-desktop && npm run lint > /tmp/rm-lint-dsk.log 2>&1; echo "exit=$?"
```

```bash
rtk proxy node node_modules/.bin/eslint packages/tianshu-core/src/personalization-config.ts packages/tianshu-core/src/personalization-budget.test.ts > /tmp/rm-lint-pkg.log 2>&1; echo "exit=$?"
```

```bash
npm run typecheck > /tmp/rm-tsc.log 2>&1; echo "exit=$?"
```

`check:drift` 会因读段（`personalization-repo-read`）差异行增长而 `exit=1`：按 CLAUDE.md 的流程跑 `npm run check:drift -- --rebase > /tmp/rm-drift.log 2>&1; echo "exit=$?"` 过账——该条目 `baselineLines` 133 → 136，并把过账理由补进条目 `note` 末尾（接在「基线 106→133」之后）：

> `；RM 批（2026-12-22）mirror 单侧叠加记忆文件读值（画像真源迁到 memory/<userId>/memory.md）——server 不接记忆文件面（RM20），有意分叉过账：基线 133→136`

随后复跑确认通过：

```bash
npm run check:drift > /tmp/rm-drift.log 2>&1; echo "exit=$?"
```

Expected: 四个 `exit=0`。

```bash
/usr/bin/git add packages/tianshu-core/src/personalization-config.ts packages/tianshu-core/src/personalization-budget.test.ts packages/tianshu-core/scripts/drift-manifest.json apps/tianshu-desktop/electron/commons/paths.ts apps/tianshu-desktop/electron/domains/ai/personalization/personalization.config.ts apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts apps/tianshu-desktop/electron/domains/ai/personalization/personalization.repo.ts apps/tianshu-desktop/electron/domains/ai/personalization/memory.service.ts apps/tianshu-desktop/electron/domains/ai/personalization/memory-scheduler.ts apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts apps/tianshu-desktop/electron/Application.ts apps/tianshu-desktop/electron/domains/backup/snapshot.ts apps/tianshu-desktop/tests/ai/memory-file.test.ts apps/tianshu-desktop/tests/ai/settings.service.test.ts apps/tianshu-desktop/tests/ai/backup/snapshot.test.ts apps/tianshu-desktop/tests/commons/paths.test.ts
/usr/bin/git commit -m "feat(personalization): 个人记忆本地文件——画像真源迁到 memory/<userId>/memory.md、四个写入口收敛、两个读入口叠加、启动回填与备份范围（RM-T5）"
```

### Task 6: 桌面界面——记忆文件三通道与「记忆文件」行（RM-T6）

**Files:**
- Create: `apps/tianshu-desktop/electron/domains/ai/personalization/memory-file-ipc.ts`
- Create: `apps/tianshu-desktop/tests/ai/memory-file-ipc.test.ts`
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`
- Modify: `apps/tianshu-desktop/electron/Application.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/api/memory.api.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/MemoryGroup.tsx`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json`、`en-US/settings.json`
- Test: `apps/tianshu-desktop/tests/app-settings/memory-group.test.tsx`、`tests/app-settings/memory-i18n.test.ts`、`tests/commons/ipc-channels.test.ts`

**Interfaces:**
- Consumes（Task 5 产出）: `ensureMemoryFile(userId, fallback): Promise<MemoryFileInfo | null>`、`MemoryFileInfo { path; overLimit }`；`loadPersonalization(userId)`（已叠加文件值，缺席时给出影子行值）。
- Produces: 通道 `personalization:memoryFileInfo`（→ `MemoryFileInfo | null`）/ `personalization:openMemoryFile`（→ 路径）/ `personalization:revealMemoryFile`（→ 无返回）；`MemoryApi.fileInfo()` / `openFile()` / `revealFile()`；`registerMemoryFileIpc(face)`、`MemoryFileService`。

**为什么要独立模块**：`memory.service.ts` 的单测 electron 桩不带 `shell`——把 `shell.openPath` / `shell.showItemInFolder` 放进 `MemoryService` 会逼着改一批无关测试的桩。本任务的 IPC 面单独成文件，只有它自己的测试触达 electron。

- [x] **Step 1: 写 IPC 与服务的失败测试**

新建 `apps/tianshu-desktop/tests/ai/memory-file-ipc.test.ts`：

```ts
/**
 * 个人记忆文件 IPC 面单测（MF，RM 批，spec 2026-12-22 §5.9）：
 * - 通道登记：三通道、全在 IPC_INVOKE_ALLOWLIST、userId 透传（handleUser 捕获注册）
 * - MemoryFileService：取信息（缺席先以影子行补建）/ 打开 / 显示位置；
 *   失败映射错误码；未登录态映射 MEMORY_FILE_UNAVAILABLE
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, userId: number, ...args: unknown[]) => unknown;
const captured = vi.hoisted(
  () => [] as Array<{ channel: string; handler: Handler }>,
);
const shellMock = vi.hoisted(() => ({
  openPath: vi.fn(async () => ""),
  showItemInFolder: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-memory-ipc-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-memory-ipc-app-${process.pid}`),
    isPackaged: false,
  },
  shell: shellMock,
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: Handler) => {
    captured.push({ channel, handler });
  },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

/** 内存 option 行：画像影子行由 loadPersonalization 读出 */
const optionRows = new Map<string, string>();
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    option: {
      findMany: async (args: { where: { name?: { in: string[] } } }) => {
        const names = args.where.name?.in;
        return [...optionRows]
          .filter(([name]) => !names || names.includes(name))
          .map(([name, value]) => ({ name, value }));
      },
      updateMany: async () => ({ count: 0 }),
      create: async () => ({}),
    },
  },
}));

import { IPC_INVOKE_ALLOWLIST } from "../../electron/commons/ipc-channels";
import { memoryProfileKeyFor } from "../../electron/domains/ai/personalization/personalization.config";
import {
  installMemoryFile,
  uninstallMemoryFile,
} from "../../electron/domains/ai/personalization/memory-file";
import {
  MemoryFileService,
  registerMemoryFileIpc,
} from "../../electron/domains/ai/personalization/memory-file-ipc";

const PROFILE_KEY = memoryProfileKeyFor(7);
let root: string;
const fileOf = (userId: number) =>
  path.join(root, "memory", String(userId), "memory.md");

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "memory-file-ipc-"));
  optionRows.clear();
  vi.clearAllMocks();
  captured.length = 0;
  shellMock.openPath.mockResolvedValue("");
  installMemoryFile({
    userDir: (userId) => path.dirname(fileOf(userId)),
  });
});

afterEach(() => {
  uninstallMemoryFile();
  rmSync(root, { recursive: true, force: true });
});

describe("personalization:memoryFile* 三通道", () => {
  it("登记三通道、全在白名单内；userId 透传", async () => {
    const face = {
      fileInfo: vi.fn(async () => null),
      openFile: vi.fn(async () => "/p"),
      revealFile: vi.fn(async () => undefined),
    };
    registerMemoryFileIpc(face);
    const channels = captured.map((item) => item.channel).sort();
    expect(channels).toEqual([
      "personalization:memoryFileInfo",
      "personalization:openMemoryFile",
      "personalization:revealMemoryFile",
    ]);
    for (const channel of channels) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    await captured[0].handler({}, 7);
    await captured[1].handler({}, 7);
    await captured[2].handler({}, 7);
    expect(face.fileInfo).toHaveBeenCalledWith(7);
    expect(face.openFile).toHaveBeenCalledWith(7);
    expect(face.revealFile).toHaveBeenCalledWith(7);
  });

  it("Application 装配绑定：registerIpc 之后注册记忆文件通道", () => {
    const source = readFileSync(
      path.resolve(__dirname, "../../electron/Application.ts"),
      "utf8",
    );
    expect(
      source.split("registerMemoryFileIpc(new MemoryFileService())").length - 1,
    ).toBe(1);
  });
});

describe("MemoryFileService", () => {
  const service = new MemoryFileService();

  it("fileInfo：文件缺席时以影子行补建，返回路径与超限标志", async () => {
    optionRows.set(PROFILE_KEY, "库里的画像");
    expect(await service.fileInfo(7)).toEqual({
      path: fileOf(7),
      overLimit: false,
    });
    expect(readFileSync(fileOf(7), "utf8")).toBe("库里的画像");
  });

  it("openFile：用系统默认应用打开并返回路径", async () => {
    optionRows.set(PROFILE_KEY, "库里的画像");
    expect(await service.openFile(7)).toBe(fileOf(7));
    expect(shellMock.openPath).toHaveBeenCalledWith(fileOf(7));
  });

  it("openFile：系统返回错误串 → MEMORY_FILE_OPEN_FAILED", async () => {
    optionRows.set(PROFILE_KEY, "库里的画像");
    shellMock.openPath.mockResolvedValue("No application");
    await expect(service.openFile(7)).rejects.toThrow(
      "MEMORY_FILE_OPEN_FAILED",
    );
  });

  it("revealFile：在文件管理器中显示；系统调用抛错 → MEMORY_FILE_REVEAL_FAILED", async () => {
    optionRows.set(PROFILE_KEY, "库里的画像");
    await expect(service.revealFile(7)).resolves.toBeUndefined();
    expect(shellMock.showItemInFolder).toHaveBeenCalledWith(fileOf(7));
    shellMock.showItemInFolder.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    await expect(service.revealFile(7)).rejects.toThrow(
      "MEMORY_FILE_REVEAL_FAILED",
    );
  });

  it("未登录态（userId 0）与文件面未装配：MEMORY_FILE_UNAVAILABLE / fileInfo 返回 null", async () => {
    await expect(service.openFile(0)).rejects.toThrow("MEMORY_FILE_UNAVAILABLE");
    uninstallMemoryFile();
    expect(await service.fileInfo(7)).toBeNull();
    await expect(service.revealFile(7)).rejects.toThrow(
      "MEMORY_FILE_UNAVAILABLE",
    );
  });
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `npm run test -w apps/tianshu-desktop -- tests/ai/memory-file-ipc.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: FAIL——`Failed to resolve import "../../electron/domains/ai/personalization/memory-file-ipc"`。

- [x] **Step 3: 写 `memory-file-ipc.ts`**

新建 `apps/tianshu-desktop/electron/domains/ai/personalization/memory-file-ipc.ts`：

```ts
/**
 * 个人记忆文件的 IPC 面（MF，RM 批，spec 2026-12-22 §5.9）：设置页「记忆文件」行的
 * 三个 invoke 通道——取信息（路径 + 是否超限，缺席先补建）、用系统默认应用打开、
 * 在系统文件管理器中显示。userId 一律经 token 解出（handleUser），前端不传。
 * 失败以错误码抛出（MEMORY_FILE_UNAVAILABLE / MEMORY_FILE_OPEN_FAILED /
 * MEMORY_FILE_REVEAL_FAILED），渲染层映射 i18n 文案。
 * 独立于 MemoryService（其单测的 electron 桩不带 shell）——本模块只有自己的测试
 * 触达 electron。纪律：禁用 enum 与构造参数属性。
 */
import { shell } from "electron";
import { handleUser } from "../../../commons/ipc-user";
import Log from "../../../commons/Log";
import { loadPersonalization } from "./personalization.repo";
import { ensureMemoryFile, type MemoryFileInfo } from "./memory-file";

/** 本 IPC 面的服务结构子集（MemoryFileService 实例天然满足；测试替身不引类构造） */
export interface MemoryFileFace {
  fileInfo(userId: number): Promise<MemoryFileInfo | null>;
  openFile(userId: number): Promise<string>;
  revealFile(userId: number): Promise<void>;
}

export class MemoryFileService {
  /** 记忆文件信息：确保文件在场（缺席以影子行补建）；文件面未装配 / 未登录态返回 null */
  async fileInfo(userId: number): Promise<MemoryFileInfo | null> {
    const { memoryProfile } = await loadPersonalization(userId);
    return ensureMemoryFile(userId, memoryProfile);
  }

  /** 用系统默认应用打开记忆文件；返回文件路径 */
  async openFile(userId: number): Promise<string> {
    const info = await this.ensuredFileOf(userId);
    const openError = await shell.openPath(info.path);
    if (openError) {
      Log.warn(`[memory-file] 记忆文件打开失败：${openError}`);
      throw new Error("MEMORY_FILE_OPEN_FAILED");
    }
    return info.path;
  }

  /** 在系统文件管理器中显示记忆文件 */
  async revealFile(userId: number): Promise<void> {
    const info = await this.ensuredFileOf(userId);
    try {
      shell.showItemInFolder(info.path);
    } catch (error) {
      Log.warn("[memory-file] 记忆文件显示位置失败", error);
      throw new Error("MEMORY_FILE_REVEAL_FAILED", { cause: error });
    }
  }

  /** 打开 / 显示位置的共用前置：记忆文件在场（缺席先补建） */
  private async ensuredFileOf(userId: number): Promise<MemoryFileInfo> {
    const info = await this.fileInfo(userId);
    if (info === null) {
      throw new Error("MEMORY_FILE_UNAVAILABLE");
    }
    return info;
  }
}

/** 注册三通道（Application 在 MemoryService.registerIpc 之后调用） */
export function registerMemoryFileIpc(face: MemoryFileFace): void {
  handleUser("personalization:memoryFileInfo", (_, userId) =>
    face.fileInfo(userId),
  );
  handleUser("personalization:openMemoryFile", (_, userId) =>
    face.openFile(userId),
  );
  handleUser("personalization:revealMemoryFile", (_, userId) =>
    face.revealFile(userId),
  );
}
```

- [x] **Step 4: 白名单与应用装配**

① `apps/tianshu-desktop/electron/commons/ipc-channels.ts`：`"personalization:resolveMemorySources",` 那一行所在的括号语句之后（不新增 import）加：

```ts
  // MF（RM 批）：个人记忆文件三通道（信息 / 打开 / 显示位置）
  "personalization:memoryFileInfo",
  "personalization:openMemoryFile",
  "personalization:revealMemoryFile",
```

（`resolveMemorySources` 那一项是多行写法 `  "personalization:resolveMemorySources",` 独占一行——三行新通道紧跟其后。）

② `apps/tianshu-desktop/tests/commons/ipc-channels.test.ts` 文件末尾追加：

```ts
describe("ipc-channels 记忆文件通道（MF，RM 批）", () => {
  it("invoke 放行 personalization:memoryFile* 三通道；拼写变体拒绝", () => {
    for (const channel of [
      "personalization:memoryFileInfo",
      "personalization:openMemoryFile",
      "personalization:revealMemoryFile",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(isInvokeAllowed("personalization:openMemoryFiles")).toBe(false);
  });
});
```

③ `apps/tianshu-desktop/electron/Application.ts`：`import MemoryService from "./domains/ai/personalization/memory.service";` 之后加：

```ts
import {
  MemoryFileService,
  registerMemoryFileIpc,
} from "./domains/ai/personalization/memory-file-ipc";
```

`this.memoryService.registerIpc();` 之后加：

```ts
    // MF（RM 批）：个人记忆文件三通道（信息 / 打开 / 显示位置）
    registerMemoryFileIpc(new MemoryFileService());
```

- [x] **Step 5: 跑 IPC 测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/ai/memory-file-ipc.test.ts tests/commons/ipc-channels.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: PASS。

- [x] **Step 6: 写界面测试（先红）**

`apps/tianshu-desktop/tests/app-settings/memory-group.test.tsx` 四处改动：

① `MemoryApi` 模块桩里 `resolveSources: …,` 之后加三行：

```ts
    fileInfo: vi.fn(async () => null),
    openFile: vi.fn(async () => "/p/memory.md"),
    revealFile: vi.fn(async () => undefined),
```

② `SettingsApi` 模块桩里 `setRunRetention: vi.fn(async () => undefined),` 之后加两行（Task 3 已加过则跳过）：

```ts
    getTranscriptRetention: vi.fn(async () => ({ enabled: true, days: 30 })),
    setTranscriptRetention: vi.fn(async () => undefined),
```

③ 加一个 import（放在既有 `import { SettingsApi } …` 之后）。`useUserStore` 不要再加——该文件中部（批9 段）已经 import 过，重复导入会报重复声明：

```ts
import { MemoryApi } from "../../src-react/domains/app-settings/api/memory.api";
```

④ 文件末尾追加：

```tsx
describe("记忆文件行（RM 批，spec 2026-12-22 §5.9）", () => {
  const FILE_TITLE = "settings:memory.file.title";
  const login = (id: number) =>
    useUserStore.setState({ user: { ...useUserStore.getState().user, id } });

  beforeEach(() => {
    login(7);
    // 调用计数隔离：文件级 vi.fn 桩跨用例累积（批9 各组登录态渲染亦会触发
    // fileInfo），本组断言调用次数，先清史再定值（同「AI 指令模式」组做法）
    vi.mocked(MemoryApi.fileInfo).mockClear();
    vi.mocked(MemoryApi.openFile).mockClear();
    vi.mocked(MemoryApi.revealFile).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(MemoryApi.fileInfo).mockResolvedValue(null);
  });

  afterEach(() => {
    login(0);
    cleanup();
  });

  it("已登录：渲染标题 / 说明 / 路径 / 两个按钮；未超限不显示提示", async () => {
    vi.mocked(MemoryApi.fileInfo).mockResolvedValue({
      path: "/data/memory/7/memory.md",
      overLimit: false,
    });
    renderGroup();
    expect(await screen.findByText(FILE_TITLE)).toBeTruthy();
    expect(screen.getByText("settings:memory.file.desc")).toBeTruthy();
    expect(screen.getByText("/data/memory/7/memory.md")).toBeTruthy();
    expect(screen.getByText("settings:memory.file.open")).toBeTruthy();
    expect(screen.getByText("settings:memory.file.reveal")).toBeTruthy();
    expect(screen.queryByText(/settings:memory\.file\.overLimit/)).toBeNull();
  });

  it("超限：显示提示（带字符上限）", async () => {
    vi.mocked(MemoryApi.fileInfo).mockResolvedValue({
      path: "/p/memory.md",
      overLimit: true,
    });
    renderGroup();
    await screen.findByText(FILE_TITLE);
    expect(screen.getByText(/settings:memory\.file\.overLimit/)).toBeTruthy();
  });

  it("未登录态（无用户目录）不渲染，也不请求", async () => {
    login(0);
    renderGroup();
    await waitFor(() =>
      expect(screen.getByText("settings:memory.title")).toBeTruthy(),
    );
    expect(screen.queryByText(FILE_TITLE)).toBeNull();
    expect(MemoryApi.fileInfo).not.toHaveBeenCalled();
  });

  it("打开失败 / 显示位置失败 → 对应错误 toast", async () => {
    vi.mocked(MemoryApi.fileInfo).mockResolvedValue({
      path: "/p/memory.md",
      overLimit: false,
    });
    vi.mocked(MemoryApi.openFile).mockRejectedValueOnce(
      new Error("MEMORY_FILE_OPEN_FAILED"),
    );
    vi.mocked(MemoryApi.revealFile).mockRejectedValueOnce(
      new Error("MEMORY_FILE_REVEAL_FAILED"),
    );
    renderGroup();
    fireEvent.click(await screen.findByText("settings:memory.file.open"));
    fireEvent.click(screen.getByText("settings:memory.file.reveal"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(toast.error).toHaveBeenCalledWith(
      "settings:memory.error.MEMORY_FILE_OPEN_FAILED",
    );
    expect(toast.error).toHaveBeenCalledWith(
      "settings:memory.error.MEMORY_FILE_REVEAL_FAILED",
    );
  });
});
```

`apps/tianshu-desktop/tests/app-settings/memory-i18n.test.ts`「存在关键 key」列表里 `"error.MEMORY_BUSY",` 之后加：

```ts
      "file.title",
      "file.desc",
      "file.open",
      "file.reveal",
      "file.overLimit",
      "error.MEMORY_FILE_OPEN_FAILED",
      "error.MEMORY_FILE_REVEAL_FAILED",
```

Run: `npm run test -w apps/tianshu-desktop -- tests/app-settings/memory-group.test.tsx tests/app-settings/memory-i18n.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: FAIL——界面尚无「记忆文件」行（`Unable to find "settings:memory.file.title"` 等；`MemoryApi` 桩本步已补，失败不在桩上）；i18n 关键 key 缺失。

- [x] **Step 7: 渲染层 API、界面与文案**

① `apps/tianshu-desktop/src-react/domains/app-settings/api/memory.api.ts`：`MemoryServiceResult` 接口之后加：

```ts
/** 记忆文件信息（MF：画像记忆的真源 memory.md；契约内联，与主进程 MemoryFileInfo 同形） */
export interface MemoryFileInfo {
  /** 记忆文件绝对路径 */
  path: string;
  /** 文件超过画像字符上限——注入与展示的生效副本被截断 */
  overLimit: boolean;
}
```

`MemoryApi` 类里 `resolveSources` 方法之后加：

```ts
  /** 记忆文件信息（设置页「记忆文件」行）：缺席时主进程先补建；文件面不可用返回 null */
  static async fileInfo(): Promise<MemoryFileInfo | null> {
    return invoke<MemoryFileInfo | null>("personalization:memoryFileInfo");
  }

  /** 用系统默认应用打开记忆文件（失败抛 MEMORY_FILE_OPEN_FAILED / MEMORY_FILE_UNAVAILABLE） */
  static async openFile(): Promise<string> {
    return invoke<string>("personalization:openMemoryFile");
  }

  /** 在系统文件管理器中显示记忆文件（失败抛 MEMORY_FILE_REVEAL_FAILED / MEMORY_FILE_UNAVAILABLE） */
  static async revealFile(): Promise<void> {
    return invoke<void>("personalization:revealMemoryFile");
  }
```

② `apps/tianshu-desktop/src-react/domains/app-settings/components/MemoryGroup.tsx`：

- 头注释末尾加一行：

```ts
 * MF（RM 批）：管理卡下方「记忆文件」行——画像真源 memory.md 的路径 + 打开 / 显示位置
 * + 超限提示（未登录态不显示；文件在场即真源，改动从下一次对话起生效）。
```

- `../model/memory-markdown` 的 import 列表加 `MEMORY_PROFILE_LIMIT,`（放在 `MEMORY_SECTION_DEFS,` 之后）。
- `<ManageMemoryCard … />` 之后、`{/* 批9 导入 JSON：…` 那段注释之前加：

```tsx
      {/* MF（RM19）：个人记忆文件行——未登录态（无用户目录）不渲染 */}
      {scopedUserId !== undefined && <MemoryFileRow />}
```

- 文件末尾（`DisabledNotice` 之后）加组件：

```tsx
/** 记忆文件行（MF，RM19）：路径 + 打开 / 显示位置 + 超限提示；信息取不到时不渲染 */
function MemoryFileRow() {
  const { t } = useTranslation(["settings"]);
  const { data: info } = useQuery({
    queryKey: ["personalization", "memory-file"],
    queryFn: () => MemoryApi.fileInfo(),
  });
  if (!info) {
    return null;
  }
  /** 两个按钮共用的失败处理：动作抛错即提示对应文案（错误码即 i18n 键段，同本页指令路径） */
  const run = async (action: () => Promise<unknown>, errorKey: string) => {
    try {
      await action();
    } catch {
      toast.error(t(`settings:memory.error.${errorKey}`));
    }
  };
  return (
    <section className="space-y-2 rounded-lg border border-border/50 bg-card p-4">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label className="text-sm font-normal">
            {t("settings:memory.file.title")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t("settings:memory.file.desc")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            onClick={() =>
              void run(
                () => MemoryApi.openFile(),
                "MEMORY_FILE_OPEN_FAILED",
              )
            }
          >
            {t("settings:memory.file.open")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            onClick={() =>
              void run(
                () => MemoryApi.revealFile(),
                "MEMORY_FILE_REVEAL_FAILED",
              )
            }
          >
            {t("settings:memory.file.reveal")}
          </Button>
        </div>
      </div>
      <p
        className="break-all font-mono text-xs text-muted-foreground"
        title={info.path}
      >
        {info.path}
      </p>
      {info.overLimit && (
        <p className="text-xs text-muted-foreground">
          {t("settings:memory.file.overLimit", {
            limit: MEMORY_PROFILE_LIMIT,
          })}
        </p>
      )}
    </section>
  );
}
```

③ 文案。每个 locale 只做一处替换（`memory.error` 的收尾一行连同紧随的 `},` 与 `"entry": {` 在文件里唯一）。

`apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json`：把

```json
      "MEMORY_BUSY": "记忆整理进行中，请稍后再试"
    },
    "entry": {
```

替换为（`MEMORY_BUSY` 原文保留、行末补逗号；`file` 对象插在 `error` 与 `entry` 之间）：

```json
      "MEMORY_BUSY": "记忆整理进行中，请稍后再试",
      "MEMORY_FILE_OPEN_FAILED": "记忆文件打开失败",
      "MEMORY_FILE_REVEAL_FAILED": "无法在文件管理器中显示记忆文件"
    },
    "file": {
      "title": "记忆文件",
      "desc": "画像记忆保存在本地的 memory.md 文件里，可以直接用编辑器修改，改动从下一次对话起生效",
      "open": "打开",
      "reveal": "显示位置",
      "overLimit": "记忆文件超过 {{limit}} 字符：注入对话时只取前 {{limit}} 字符，文件本身未被改动"
    },
    "entry": {
```

`apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json`：同一位置、同一形状，把

```json
      "MEMORY_BUSY": "Memory compilation in progress, please try again shortly"
    },
    "entry": {
```

替换为：

```json
      "MEMORY_BUSY": "Memory compilation in progress, please try again shortly",
      "MEMORY_FILE_OPEN_FAILED": "Failed to open the memory file",
      "MEMORY_FILE_REVEAL_FAILED": "Could not reveal the memory file in the file manager"
    },
    "file": {
      "title": "Memory file",
      "desc": "Your profile memory lives in a local memory.md file. Edit it directly with any editor; changes take effect from the next conversation",
      "open": "Open",
      "reveal": "Reveal in folder",
      "overLimit": "The memory file exceeds {{limit}} characters. Only the first {{limit}} characters are injected into conversations; the file itself is left unchanged"
    },
    "entry": {
```

改完用 node 校验两份 JSON 可解析：`node -e "JSON.parse(require('fs').readFileSync('apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json','utf8')); JSON.parse(require('fs').readFileSync('apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json','utf8')); console.log('json-ok')"`。

- [x] **Step 8: 跑界面测试确认通过**

Run: `npm run test -w apps/tianshu-desktop -- tests/app-settings tests/ai/memory-file-ipc.test.ts tests/commons/ipc-channels.test.ts > /tmp/rm-dsk.log 2>&1; echo "exit=$?"`
Expected: PASS（`tests/app-settings` 整个目录不回归）。

- [x] **Step 9: lint、类型检查与提交**

Run:

```bash
cd apps/tianshu-desktop && npm run lint > /tmp/rm-lint-dsk.log 2>&1; echo "exit=$?"
```

```bash
npm run typecheck > /tmp/rm-tsc.log 2>&1; echo "exit=$?"
```

Expected: 两个 `exit=0`。

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/personalization/memory-file-ipc.ts apps/tianshu-desktop/tests/ai/memory-file-ipc.test.ts apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/electron/Application.ts apps/tianshu-desktop/src-react/domains/app-settings/api/memory.api.ts apps/tianshu-desktop/src-react/domains/app-settings/components/MemoryGroup.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json apps/tianshu-desktop/tests/app-settings/memory-group.test.tsx apps/tianshu-desktop/tests/app-settings/memory-i18n.test.ts apps/tianshu-desktop/tests/commons/ipc-channels.test.ts
/usr/bin/git commit -m "feat(personalization): 设置页记忆文件行与三通道——路径 / 打开 / 显示位置 / 超限提示，未登录态不显示（RM-T6）"
```

### Task 7: 文档同步（RM-T7）

**Files:**
- Modify: `CLAUDE.md`（仓库根）
- Modify: `docs/architecture/glossary.md`

**Interfaces:**
- Consumes: Task 1–6 的最终形态（本任务只写文档，不动代码）。
- Produces: 新人与后续会话能从 `CLAUDE.md` 与术语表查到两项功能的落点与纪律。

- [x] **Step 1: CLAUDE.md——数据根条目补两项**

用 Edit 工具做两处**唯一子串**替换（`CLAUDE.md` 的这一行很长，不要整行重写）。

① 把

```
不入 `BACKUP_ASSET_DIRS`（可由库全量重建）
```

替换为（原片段保留，后面接新内容）：

```
不入 `BACKUP_ASSET_DIRS`（可由库全量重建）；**记录保留期**（RM 批，2026-12-22，设计见 `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md` §4）：缺省开启 30 天（设置 → 存储「记录文件保留期」，option `transcriptsRetention`，值 `{ enabled, days }`），core `sweepExpired(days)` 按文件 mtime 按龄删除（候选经会话尾链复核、未收尾回合让位），桌面启动 + 每 24 小时 + 改设置后各扫一次、不受记录开关约束；行不可解析即暂停并告警（宁可不删；归一单份 `parseTranscriptRetention`，天数取 1–3650 的整数、不夹取坏值）；无头端同语义走 `config.yml` 的 `tianshu.transcript.retention`；个人记忆文件（RM 批）落 `memory/<userId>/memory.md`（`memoryUserDir(userId)`）——**画像记忆的真源**，已入 `BACKUP_ASSET_DIRS`（随备份走）
```

- [x] **Step 2: CLAUDE.md——模块化业务域补 personalization 一条**

在「模块化业务域」列表里 `- transcript - 会话记录域（…）` 那一行之后、`- hooks - …` 那一行之前插入一行：

```
- personalization - 个性化域（`electron/domains/ai/personalization`：回复风格 / 人设 / 记忆整理与个人记忆文件。**记忆文件**（RM 批，2026-12-22，设计见 `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md` §5）：画像记忆 `memoryProfile` 的真源是 `<数据根分组>/memory/<userId>/memory.md`（`memory-file.ts`，目录 0700、文件 0600、原子整写）——文件在场文件说了算，option 行 `personalization.<userId>.memoryProfile` 降为影子行（每次写入同步落原文：降级不断忆 + 升级首启 `backfillMemoryFiles` 的回填来源）；读入口 `loadPersonalization(userId)` 与 `settings:getAll` 叠加文件值、每次现读不缓存；写入口四处（指令整理 / 定时整理 / 被控面 `memory-tap` / `settings:set`）收敛到 `persistPersonalizationOption`——画像键先写文件、成功后才落影子行，文件写失败即保存失败、影子行写失败只告警；生效值 = 形态归一后截前 8000 字符而盘上文件不动；目录解析经 `installMemoryFile` 在 `Application` 启动时显式注册（模块不静态依赖 `paths.ts`——未注册即文件面关闭，既有单测零回归）；设置页「记忆文件」行三通道 `personalization:memoryFileInfo / openMemoryFile / revealMemoryFile`（`memory-file-ipc.ts`，动作前确保文件在场）；删除文件不等于清空（回落影子行、下次启动回填）；无头端不实现记忆整理、不接文件面）
```

- [x] **Step 3: 术语表补「记忆」一行**

`docs/architecture/glossary.md` 的「八、易混词补充」表里，以 ``| `hook` |`` 开头的那一行之后插入一行（单元格内不要出现未转义的竖线）：

```
| `记忆` / `memory` | 四个所指：**手动记忆**（`personalization.memory`，设置页手填的长期记忆，option 行）/ **画像记忆**（`memoryProfile`，夜间整理产出的四段式 markdown；真源是**个人记忆文件** `memory/<userId>/memory.md`（RM 批），option 行 `personalization.<userId>.memoryProfile` 只是影子行）/ **项目记忆**（项目资产空间的 `memory.md`，`project-memory.ts`，项目级交接摘要——与个人记忆文件同名不同处）/ 外部产品的 `MEMORY.md`（Claude Code、WorkBuddy 等的记忆文件名，只在逆向笔记与 spec 对照里出现） |
```

- [x] **Step 4: 核对与提交**

Run: `/usr/bin/grep -c 'RM 批' CLAUDE.md docs/architecture/glossary.md apps/tianshu-server/src/config/config.yml`（期望三处文件都有命中）；`node -e "const t=require('fs').readFileSync('docs/architecture/glossary.md','utf8').split('\n').filter(l=>l.startsWith('| \`记忆\`')); console.log(t.length)"` → `1`。

```bash
/usr/bin/git add CLAUDE.md docs/architecture/glossary.md
/usr/bin/git commit -m "docs(rm): CLAUDE.md 与术语表同步——记录保留期、个人记忆文件（真源迁移与读写纪律）、「记忆」一词四义辨析（RM-T7）"
```

---

## 全部任务完成后：整分支验证

实现者每完成一个任务都要跑自己任务范围内的测试与 lint；以下是全部七个任务提交之后、交给审阅之前的一次整分支回归（输出重定向到文件、逐条看退出码）：

```bash
npm run sync:core -w apps/tianshu-server > /tmp/rm-sync.log 2>&1; echo "sync exit=$?"
npm run test:packages > /tmp/rm-full-pkg.log 2>&1; echo "packages exit=$?"
npm run test -w apps/tianshu-desktop > /tmp/rm-full-dsk.log 2>&1; echo "desktop exit=$?"
npm run lint > /tmp/rm-full-lint.log 2>&1; echo "lint exit=$?"
npm run lint -w apps/tianshu-server > /tmp/rm-full-lint-srv.log 2>&1; echo "server-lint exit=$?"
npm run typecheck > /tmp/rm-tsc.log 2>&1; echo "typecheck exit=$?"
npm run check:drift > /tmp/rm-drift.log 2>&1; echo "drift exit=$?"
npm run test -w apps/tianshu-server -- test/core/session-transcript.spec.ts > /tmp/rm-srv.log 2>&1; echo "server-spec exit=$?"
```

Expected: 八个 `exit=0`。桌面全量的通过数应为「基线 7434 条 + 本批新增」；逐条数以 `/tmp/rm-full-dsk.log` 末尾的 `Tests` 行为准，写进实现者报告。

## 自检清单（控制器与审阅者用）

- spec 覆盖：§4.1 → T1 + T2；§4.2 → T1；§4.3 → T2 + T4；§4.4 → T3；§4.5 → T7 文档（不改代码）；§5.1–5.5 → T5；§5.6 → T5（回填）+ T7（文档）；§5.7 → T5；§5.8 → T5（备份范围；数据根冷拷贝是整分组拷贝，无需改动）；§5.9 → T6；§5.10 → 结构上天然成立（清扫只遍历 `transcripts/`）。
- 类型一致性：`TranscriptRetention { enabled; days }`（core）、`TranscriptRetentionSetting`（渲染层，契约内联同名两字段）、`TianshuTranscriptRetentionConfig`（服务端配置）三者同名同义；`MemoryFileInfo { path; overLimit }` 在 `memory-file.ts` 与 `memory.api.ts` 各声明一次（渲染层不得 import 主进程文件）。
- 失效函数旧名 `invalidateTranscriptEnabled` 全仓 0 命中（T2 完成后）。
- `memory-file.ts` 的 import 列表里没有 `commons/paths`；`option-store.ts` / `ipc-channels.ts` 的 import 区没有新增行。

## 执行记录

**执行方式**：SDD（子代理驱动）——每个任务派一个新的实现者（sonnet），任务审阅与范围化复审用 sonnet，整分支终审与终审修复波的复审用 opus（模型全部显式指定）；控制器不自己改代码。执行日期 2026-12-22，分支 `feat/transcript-retention-memory-file`，自 main 起 20 个提交，另加收官文档提交（本记录所在的提交）。裁定全文见 spec §12「执行期裁定」（RM22–RM27）与复杂度台账 P2-18 / P3-173。

### 提交链

| 提交 | 内容 |
|---|---|
| `96ff33f0` → `edb1cf7d` → `729fd7e3` | spec（冷拷贝订正；§6 模块表订正，入裁定 RM22）与索引登记 |
| `b71a8615` | 实施计划（RM-T1..T7，62 步） |
| `5b05cf82` | RM-T1 core：归一单份 `parseTranscriptRetention`、文件层 `modifiedAt`、投影器按龄清扫 `sweepExpired` |
| `dfb7af86`、`7b4787e1`、`fa333186`、`e8710e7a`、`2cd6c6d5`、`cc1e6751` | 计划的执行期订正（六次，逐次写进对应任务正文） |
| `49b77a86` + `8ceee2ed` | RM-T2 桌面门面与设置（含修复轮 1） |
| `871601d6` | RM-T3 设置页存储分组的保留期行 |
| `1fff241a` + `589e6342` | RM-T4 无头端配置与定时清扫（含修复轮 1） |
| `96ccf00f` | RM-T5 记忆文件真源迁移（含 drift 基线 133 → 136 过账） |
| `3e11733c` | RM-T6 记忆文件行与三通道 |
| `93cdf274` | RM-T7 CLAUDE.md 与术语表同步 |
| `8f50a146` | 整分支终审修复波（单提交，18 个文件） |

### 偏离计划之处

本文件正文是计划定稿时的形态。下面几处落地代码与正文不同，以代码为准：

- **RM-T2（`sweepExpired` 与清扫日志）**：正文里的 `sweepExpired()` 已被 `sweepExpiredWithInfo()`（返回 `{ removed, days }`，一次归一）取代实现，`sweepExpired()` 是只返回删除数的薄包装；定时器与设置通道调前者，`runRetentionSweep` 记 `transcripts 保留期清扫：目录 …，保留 … 天，删除过期文件 … 个`。正文里的旧日志行（约 :993）不再使用。`setTranscriptRetention` 的写法由「typeof 判断的合并式」改为「缺席才继承当前值，在场值交给 `isTranscriptRetentionValid` 单一闸拒绝」，并多一道非对象 patch 的闸（RM23）。`settings:set` 直写保留期同样失效门面读值缓存（RM24）。
- **RM-T3（保留期行）**：开关关闭与未装载时天数输入框是「禁用」而非正文最初写的「隐藏」（派发前已按 spec §4.4 订正）；回车提交后不再程序化离焦（修复波，见下）。新测试文件是 8 条 + 修复波的 1 条。
- **RM-T4（无头端）**：保留期清扫的收尾（记 info / 记 warn）抽成一个助手，定时器回调与启动清扫共用；两条保留期用例改由 describe 级 `afterEach` 清场。
- **RM-T5（记忆文件）**：`writeFileAtomically` 的 `writeFile` / `chmod` / `rename` 全在 try 内，任一步失败都清理临时文件；临时名带 PID 与时间戳。
- **RM-T6（记忆文件行）**：`MemoryFileRow` 接 `userId`，查询键是 `["personalization", "memory-file", userId]`；`REVEAL_FAILED` 抛错带 `{ cause: error }`。
- **超限文案**：`memory.file.overLimit` 改为写明「下一次 AI 整理会基于前 8000 字符重写文件，超出的部分会丢失」（RM26）。

### 执行期裁定（按任务）

- 派发前：RM-T3 的「隐藏」与 spec §4.4 的「禁用」不符——按 spec 订正计划。
- RM-T2：实现者上报简报三处内部矛盾（测试直写未建目录、直调处理器缺事件占位、合并式写法与同任务的测试及 spec §4.1 矛盾），按 spec 与测试意图修正并经审阅核实。任务审阅后两条 Minor 升格进修复轮而不是留到终审：`settings:set` 写保留期不失效门面缓存、写后清扫未走 `runRetentionSweep`——改动都在本任务文件内，且 RM-T5 还会动同一段，早修免得往上叠。
- RM-T4：计划用例一在共享目录留下 400 天前的文件、被用例二一并删除——每条用例清掉自己留下的文件；`as NodeJS.Timeout` 的折行是 TS 语法错误，机械修正；清扫收尾两处逐字重复，按「重复两次即抽取」修。
- RM-T5：计划的「影子行写失败」用例给 `updateMany` 与 `create` 各排一次性拒绝，前者先抛、后者永不消费并泄漏到后续用例（`vi.clearAllMocks()` 不清一次性队列）——删掉不可达的一行；drift 基线随任务过账并把理由写进 manifest 的 note（RM27）。
- RM-T6：两处执行级偏离（`{ cause: error }`、新测试组清调用计数）经审阅核实为行为保持。
- 终审修复波的范围：3 条 Important + 1 条必须修的延期 Minor，外加各自一两行的顺手项；超出这个量级的留台账。

### 终审

整分支终审（opus，审阅覆盖 19 个提交）结论「With fixes」：Critical 0 / Important 3 / Minor 11；执行期裁定逐条独立评估，无一被否。3 条 Important 是：回车提交保留天数会发两次请求（任务审阅曾把它判为幂等——jsdom 对未聚焦元素的 `blur()` 是空操作，当时的用例没有 `focus()`，这条路径根本没执行）、桌面清扫日志缺目录与天数、记忆文件行查询键缺 userId。修复波 `8f50a146` 一次派发，范围化复审（opus）判八组发现全部 ADDRESSED、修复 diff 内新增 Critical 0 / Important 0 / Minor 1（`setTranscriptRetention` 因新增的四行非对象闸到 23 行，超「函数不超过 20 行」规则，登记 P3-173）。

### 延期 Minor 的去向

- 修复波收掉：T1-1（两个超长函数拆分）、T1-3（归一表补「enabled 缺席」一行）、T3-2（回车双提交）、T3-3（注释）、T5-1（根因注释）、T5-2（临时文件名）、T6-4（查询键）、T7-1（CLAUDE.md 措辞）、T6-2 的注释部分；终审新列的 Minor 里收掉 8 条（非对象 patch 错误码、原子写清理范围、超限文案、CLAUDE.md 措辞、`run` 注释、spec §11.6 限定、§9 代价表两行、服务端用例清场）。
- 判不成立：T6-1（lint 规则 `preserve-caught-error` 查无实据）、T7-2（报告计数措辞）。
- 留到后续（登记复杂度台账）：P2-18——画像读面的两处按用户隔离缺口（两个 `["personalization"]` 查询键不含 userId；通用 `settings:set` 可写任意 `personalization.<userId>.memoryProfile` 键），均为本批之前的既有行为；P3-173——本批的观察项与已知近似（时钟向前跳变、超限文件被整理截短、`fileInfo` 补建来源、无头端 malformed 重复告警、记忆文件行错误码映射与 i18n、启动回填竞窗、生产装配无直接测试、保留期面的零碎、复审新增的 23 行函数与 `daysOf` 重复调用、服务端 spec 清场范围）。

### 验证

- 每个任务：实现者跑受影响的测试并附先红后绿证据，任务审阅核对报告与 diff。
- 整分支矩阵两次全零，每次 18 步：修复波之前的树 `cc1e6751`（预跑）与修复波之后的树 `8f50a146`（定稿）。定稿数字：packages 61 个文件 1091 条；桌面 642 个文件 7494 条；服务端 160 套件 1744 条；两端 lint、typecheck、drift（59 对，告警 0 / 错误 0）、reach 全 0；服务端冒烟 PASS 64 / FAIL 0；uitest 冒烟 PASS 61 / FAIL 0 / SKIP 0；relay 抓帧 E2E 10/10；UI 冒烟 E2E 5/5；`tracked-changes-after=0`。
- spec §11 的 1–9 条是人工验收步骤，未在本批实跑应用（按代码路径与单测核对）；第 10 条即上面的矩阵。

### 执行期教训

- **依赖副作用的用例要先制造副作用的前提**：jsdom 对未聚焦元素的 `blur()` 是空操作，「回车后离焦」的用例没有先 `focus()`，双提交从任务审阅一路漏到终审。
- **`vi.clearAllMocks()` 不清一次性 mock 队列**：`mockRejectedValueOnce` 的残留会被后面的用例吃掉，表现为「无关用例莫名的拒绝」。
- **计划里的完整代码要和它自己的测试对读**：RM-T2 的合并式写法、RM-T5 的一次性拒绝、RM-T4 的共享目录残留，都是「代码与同任务的测试互相矛盾」；派发前的预检核了锚点与清单，没核这层语义。
- **直调 IPC 处理器要带事件占位**：`handlerOf(通道)(undefined, …参数)`。
- **打桩计触发要看被调的是哪个方法**：门面加了带信息的新入口后，原先对 `sweepExpired` 打桩的用例要跟着换桩对象，否则计数为 0。
