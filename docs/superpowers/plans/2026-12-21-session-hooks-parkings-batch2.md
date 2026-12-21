# 会话记录 / Hook 战线挂账清偿批 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清偿 TR / HK 战线台账里剩下的「现在就能做、有明确正确性或健壮性收益」的七项：超长会话重建失败、服务端 `turn_end` 缺 `assistantMessageId`、导入无体积上限与结构校验、导出文件名可含双向控制符、通用选项通道绕过开关缓存、SessionEnd 扇出无并发上限、四个事件的 `permission_mode` 恒 `default`。

**Architecture:** 会话记录的纯逻辑单份在 `@tianshu/core/session-transcript`（两端共用），本批的三处修都在那里，两端只做接线；hook 门面单份在 `@tianshu/core/hooks` 的 `host.ts`，并发闸与权限模式记忆都收在门面内部，调用方零改动。不新增依赖、不新增记录 schema 字段、不新增 IPC 通道。

**Tech Stack:** TypeScript（Node 内建 only）、Vitest（packages 与桌面）、Jest（服务端）。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`（§4 TR / §5 HK）；挂账出处 `docs/architecture/complexity-budget.md` 的 P3-38 (1)(3)(4)(5)(7)、P3-39 (11)(22)、P3-40 (5)(13)。

## Global Constraints

- 不新增依赖；core 子路径模块只用 Node 内建，源码内 import 一律相对路径，禁用 `enum` 与构造参数属性。
- 不新增记录 schema 字段、不升 schema 版本：`turn_end.assistantMessageId` 是既有可选字段，本批只是让服务端填上它。
- 不弱化既有断言；行为变化只限本计划列出的七项，其余路径零变化。
- 用户可见文案走 `t()`，zh-CN 与 en-US 同批补；主进程产出的错误码 / reason 文案不属 UI 文案。
- `option-store.ts` 在 uitest E2E 冒烟的 plain-node 模块图内——不得给它加任何值导入。
- 验证看真实退出码：命令经 `rtk proxy`、输出重定向到文件；禁用 `cmd | tail` 判成败。
- worktree 软链态禁 `npx` / `npm exec` / `npm install`；git 一律 `/usr/bin/git`；不用裸 `git stash`。
- 改了 `packages/*/src` 后须重建共享包 dist（`npm --prefix packages/tianshu-core run build`），服务端 jest 才能读到新实现。

---

### Task 1: core 会话记录——行查询分块 + 导入加固

**Files:**
- Modify: `packages/tianshu-core/src/session-transcript/projector.ts`（`findRows`）
- Modify: `packages/tianshu-core/src/session-transcript/projector.test.ts`
- Modify: `packages/tianshu-core/src/session-transcript/importer.ts`
- Modify: `packages/tianshu-core/src/session-transcript/importer.test.ts`
- Modify: `packages/tianshu-core/src/session-transcript/records.ts`（`messageIdOf` 单源）

**Interfaces:**
- Produces（Task 2 消费）：`TRANSCRIPT_IMPORT_MAX_BYTES`（number，64 MiB）与 `TranscriptImportError` 新增的 `"TOO_LARGE"`，均从 `@tianshu/core/session-transcript` 导出；`messageIdOf(saved: unknown): number | undefined` 从同子路径导出。

#### A 行查询分块（P3-38 (1)）

`findRows` 把全部 id 放进一条 `id IN (…)`，受 SQLite 绑定变量上限约束（旧版 999、新版 32766），约 3.2 万条消息的会话全量重建即失败。改为升序分块查询后拼接：

```ts
/** 按 id 集取行的单次查询上限：留在 SQLite 绑定变量上限（旧版 999）之下——
 *  超长会话全量重建时 id 集可达数万 */
const ROW_QUERY_CHUNK = 900;
```

```ts
  /** 按 id 集取库行并归一（空集短路，不发查询）。id 集先升序再分块查询后
   *  拼接：单条 `id IN (…)` 受 SQLite 绑定变量上限约束，约 3.2 万条消息起
   *  失败；分块后每块按 id 升序返回，块间按起始 id 升序，整体仍升序 */
  private async findRows(
    sessionId: number,
    ids: number[],
  ): Promise<TranscriptMessageRow[]> {
    if (ids.length === 0) {
      return [];
    }
    const sorted = [...ids].sort((a, b) => a - b);
    const rows: unknown[] = [];
    for (let i = 0; i < sorted.length; i += ROW_QUERY_CHUNK) {
      rows.push(
        ...(await this.deps.db.message.findMany({
          where: { sessionId, id: { in: sorted.slice(i, i + ROW_QUERY_CHUNK) } },
          orderBy: { id: "asc" },
        })),
      );
    }
    return rows
      .map(asMessageRow)
      .filter((row): row is TranscriptMessageRow => row !== null);
  }
```

- [ ] 新增用例「行查询按 900 条分块」：2000 个 id 的重建 → `findMany` 恰被调 3 次、三段的 `in` 长度为 900 / 900 / 200、每段升序；返回行与替身库按 id 升序给出的全量一致。
- [ ] 既有用例若断言过「未排序 id 原样进 `in`」，按新行为改断言并在报告里列出改了哪几条（只许改调用参数顺序类断言，不许改结果断言）。

#### B 导入加固（P3-38 (4)）

**体积上限**。`importer.ts` 导出常量，并在纯函数入口兜底：

```ts
/** 导入体积上限（按 UTF-8 字节计）：桌面入口按文件字节数先行拒绝；纯函数
 *  入口按字符数兜底——字符数超过它则字节数必然超过它 */
export const TRANSCRIPT_IMPORT_MAX_BYTES = 64 * 1024 * 1024;
```

```ts
export type TranscriptImportError =
  | "NOT_TRANSCRIPT"
  | "UNSUPPORTED_SCHEMA"
  | "CORRUPT_LINES"
  | "EMPTY"
  | "TOO_LARGE";
```

`parseTranscriptImport` 首行：`if (text.length > TRANSCRIPT_IMPORT_MAX_BYTES) { return reject("TOO_LARGE"); }`（放在 `parseTranscriptText` 之前，超限文本不切行不解析）。

**结构校验**。`classifyLine` 只验信封五字段；`blocksToColumn` 会把 `blocksRaw`（非数组的原文）原样写进 `message.blocks` 列，渲染层 `JSON.parse` 后按 `type` 分派——形状不合法的块进不了库才安全。导入路径新增消息记录的结构校验，不合规的行判坏（行号随 `CORRUPT_LINES` 报出）：

```ts
/** 消息记录的结构校验：blocks 须为「带字符串 type 的对象」数组。导入落库的
 *  blocks 列会被渲染层直接 JSON.parse 并按 type 分派——只有 blocksRaw 的
 *  保全行与形状不合法的块都不放行（判坏行） */
function hasConformingBlocks(message: MessageTranscriptRecord): boolean {
  return (
    message.blocks !== null &&
    message.blocks.every(
      (block) =>
        typeof block === "object" &&
        block !== null &&
        !Array.isArray(block) &&
        typeof (block as { type?: unknown }).type === "string",
    )
  );
}

/** 结构不合规的消息记录行号（升序） */
function badMessageLines(
  records: ParsedRecords,
  lines: number[],
): number[] {
  const bad: number[] = [];
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (isMessageRecordType(record.type)) {
      const message = record as MessageTranscriptRecord;
      if (!hasConformingBlocks(message)) {
        bad.push(lines[i]);
      }
    }
  }
  return bad;
}
```

`parseTranscriptImport` 在 `headErrorOf` 通过之后、建索引之前：结构坏行非空即 `reject("CORRUPT_LINES", bad.join(","))`（`headErrorOf` 已把解析期的坏行报完，两者不会同时出现）。

- [ ] 新增用例：(1) 超 `TRANSCRIPT_IMPORT_MAX_BYTES` 字符的文本 → `TOO_LARGE`（用 `"x".repeat(TRANSCRIPT_IMPORT_MAX_BYTES + 1)`）；(2) 消息记录只有 `blocksRaw` → `CORRUPT_LINES` 且 detail 为该行号；(3) `blocks` 里有不带字符串 `type` 的块 → 同上；(4) 既有合法样例照常 `ok`。

#### C `messageIdOf` 单源

桌面编排器本地有一个 `messageIdOf(saved: unknown): number | undefined`（`apps/tianshu-desktop/electron/domains/ai/chat/chat-stream-orchestrator.ts:135`），服务端本批要用同款。把它搬进 `records.ts` 的「两端编排器同形代码的单份实现」一段（原样导出，注释写明两端编排器共用），桌面编排器改为从 `@tianshu/core/session-transcript` 导入并删本地副本。

- [ ] `packages` 单测（`vitest.packages.config.ts`）全过；桌面 `npm run typecheck` 过。

- [ ] 提交：`fix(transcript): 行查询按 900 条分块、导入体积上限与结构校验、messageIdOf 单源（挂账清偿批 2）`

---

### Task 2: 两端接线——服务端回合留痕、桌面导入闸与导出文件名、通用选项通道

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat-stream-orchestrator.ts`（删本地 `messageIdOf`，改 import）
- Modify: `apps/tianshu-server/src/core/chat/chat-stream-orchestrator.ts`、`apps/tianshu-server/src/core/chat-runner.service.ts`
- Modify: `apps/tianshu-server/test/core/session-transcript.spec.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts`
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json`
- Modify: `apps/tianshu-desktop/tests/ai/` 下会话记录的既有测试（按实际文件名）
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/option-store.ts`、`apps/tianshu-desktop/electron/domains/option/option.repo.ts`
- Modify: `apps/tianshu-desktop/tests/app-settings/option-repo-reserved.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `TRANSCRIPT_IMPORT_MAX_BYTES`、`"TOO_LARGE"`、`messageIdOf`。

#### D 服务端 `turn_end` 补 `assistantMessageId`（P3-38 (3)）

桌面回合留痕带 `assistantMessageId`（落库的 assistant 行 id），服务端一直缺。对齐桌面：

1. `chat-runner.service.ts` 的私有 `appendMessage`（约 1222 行）返回新建消息行的 id（`Promise<number | undefined>`；底层仓储不返回行 id 时按最小改动让它返回——先读 `SessionRepository.appendMessage` 的返回值）。
2. 编排器 `deps.appendMessage` 的类型由 `Promise<void>` 改为 `Promise<unknown>`；落库处 `const saved = await deps.appendMessage({ … })`，`turnOutcome` 增加 `assistantMessageId: messageIdOf(saved)`（`messageIdOf` 从 `@tianshu/core/dist/session-transcript` 导入，与该文件既有的 `transcriptErrorMessageOf` 同一 import）。
3. 用例：`test/core/session-transcript.spec.ts` 的 run 回合用例里，解析记录文件断言 `turn_end` 行带 `assistantMessageId` 且等于该回合 assistant 行的 id。

- [ ] `npm test -- test/core/session-transcript.spec.ts` 全过（在 `apps/tianshu-server`；改了 core 须先重建 dist）。

#### E 桌面导入体积闸 + i18n（P3-38 (4)）

`importFromFile` 在读文件之前按字节拒绝超限文件，并把纯函数兜底的 `TOO_LARGE` 一并映射到带 detail 的错误码：

```ts
    const { size } = await fs.stat(filePath).catch((error: unknown) => {
      throw this.importFailed(error);
    });
    if (size > TRANSCRIPT_IMPORT_MAX_BYTES) {
      throw new Error(`${IMPORT_ERROR_OF.TOO_LARGE}: 64 MiB`);
    }
```

`IMPORT_ERROR_OF` 增 `TOO_LARGE: "TRANSCRIPT_IMPORT_TOO_LARGE"`；`importRejectOf` 对 `TOO_LARGE` 同样带 `: 64 MiB` detail（与 `CORRUPT_LINES` 带行号同一条渲染路径——先读该方法与渲染层的拆码逻辑再改）。i18n 在既有三个 `TRANSCRIPT_IMPORT_*` 键旁加：

- zh-CN：`"TRANSCRIPT_IMPORT_TOO_LARGE": "会话记录文件超过 {{detail}}，无法导入"`
- en-US：`"TRANSCRIPT_IMPORT_TOO_LARGE": "The transcript file is larger than {{detail}} and cannot be imported"`

- [ ] 用例：超过上限的文件（用 `vi.spyOn(fs, "stat")` 给出体积，不必真造 64 MiB 文件）→ reject 且错误文案以 `TRANSCRIPT_IMPORT_TOO_LARGE` 开头；未超限照常进入解析。
- [ ] `tests/ai/chat-error-codes.test.ts` 等词表守护测试全过（新键若须登记进码表，按测试提示补）。

#### F 导出文件名清不可见控制符（P3-38 (5)）

`safeExportName` 在剔除非法字符之前先删掉看不见、却能改写显示顺序或伪装扩展名的字符：

```ts
    title
      // 先删不可见的双向控制符与零宽字符（U+061C、U+200B–200F、U+2028–
      // 202E、U+2060–206F）——文件名里看不见，却能改写显示顺序 / 伪装扩展名
      .replace(/[\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, "")
      // eslint-disable-next-line no-control-regex -- \u0000-\u001f 有意：文件名清控制字符
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
```

- [ ] 用例：`"报告\u202egnp.exe"` → `报告gnp.exe-<id>.jsonl`（不出现 U+202E）；`"a\u200bb"` → `ab-<id>.jsonl`；既有用例不变。

#### G 通用选项通道守卫（P3-38 (7)）

`transcriptsEnabled` / `hooksEnabled` 的读值在门面里有缓存，只有 `settings:set` 写后会失效；通用 `option:create / update / delete` 能直写这两个名字而不失效。渲染层对通用通道零调用，按保留处理：

`option-store.ts`：

```ts
/** 读值带缓存的应用设置项名：写入只经 settings:set（写后失效缓存）——通用
 *  option:* 通道直写会让门面继续用旧值 */
export const CACHED_APP_OPTION_NAMES: ReadonlySet<string> = new Set([
  OPTION_NAMES.transcriptsEnabled,
  OPTION_NAMES.hooksEnabled,
]);
```

`option.repo.ts`：

```ts
  /**
   * 保留类型（如 hook 审阅记录）不得经通用通道写入——它们的写入口自带
   * 审计与归属校验（裁定 R49）；带读值缓存的应用设置项同理（写入口须失效缓存）
   */
  private assertNotReserved(type: string, name?: string): void {
    if (RESERVED_OPTION_TYPES.has(type)) {
      throw new Error(`RESERVED_OPTION_TYPE: ${type}`);
    }
    if (
      type === APP_OPTION_TYPE &&
      name !== undefined &&
      CACHED_APP_OPTION_NAMES.has(name)
    ) {
      throw new Error(`RESERVED_OPTION_NAME: ${type}/${name}`);
    }
  }
```

`create` / `update` / `delete` 三处调用改传 `params.name`。

- [ ] `tests/app-settings/option-repo-reserved.test.ts` 增四条：`app/transcriptsEnabled` 与 `app/hooksEnabled` 的 update / delete 抛 `RESERVED_OPTION_NAME`（不触库）；`app/keepAwake` 照常可写；`create` 同款守卫一条。
- [ ] 收尾：根 `npm run typecheck`、根 `npm run lint`、服务端 `npm run lint -w apps/tianshu-server` 各跑一次。

- [ ] 提交：`fix(transcript): 服务端 turn_end 补 assistantMessageId、导入体积闸、导出文件名清控制符、通用选项通道守卫（挂账清偿批 2）`

---

### Task 3: hook 门面——SessionEnd 并发闸 + 权限模式记忆

**Files:**
- Modify: `packages/tianshu-core/src/hooks/host.ts`
- Modify: `packages/tianshu-core/src/hooks/host.test.ts`

**Interfaces:** 无（公开方法签名不变，调用方零改动）。

#### H SessionEnd 扇出并发上限（P3-39 (11)、P3-40 (5)）

应用退出结算用 `Promise.all` 对全部在册会话同时评估 SessionEnd，批删经多个 `sessionDeleted([id])` 并行调用同样不设上限——长寿命进程里在册会话可达上百，退出时一次性拉起全部 hook 子进程。并发闸收在门面内部，两条扇出共用：

```ts
/** SessionEnd 评估的并发上限：停机结算与批删经同一道闸——不设上限时，
 *  长寿命进程退出会一次性拉起全部在册会话的 hook 子进程 */
const SESSION_END_CONCURRENCY = 16;

/** 最小信号量：release 把名额直接交给最早的排队者 */
class Semaphore {
  private free: number;
  private readonly waiters: Array<() => void> = [];

  constructor(limit: number) {
    this.free = limit;
  }

  async acquire(): Promise<void> {
    if (this.free > 0) {
      this.free -= 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.free -= 1;
  }

  release(): void {
    this.free += 1;
    this.waiters.shift()?.();
  }
}
```

```ts
  /** SessionEnd 评估经并发闸；排队期间信号已中止的不再评估（停机预算到点
   *  后的排队者直接放行，退出不被拖住） */
  private async emitSessionEnd(
    sessionId: number,
    reason: "app_quit" | "session_deleted",
    signal?: AbortSignal,
  ): Promise<void> {
    await this.sessionEndGate.acquire();
    try {
      if (signal?.aborted) {
        return;
      }
      await this.emit({
        event: "SessionEnd",
        sessionId,
        permissionMode: this.lastPermissionMode.get(sessionId),
        signal,
        fields: { reason },
      });
    } finally {
      this.sessionEndGate.release();
    }
  }
```

`sessionDeleted` 与 `endAllOnQuit` 里原来的 `this.emit({ event: "SessionEnd", … })` 改为调 `emitSessionEnd`（`endAllOnQuit` 传 `controller.signal`）。类字段：`private readonly sessionEndGate = new Semaphore(SESSION_END_CONCURRENCY);`

#### I 四个事件的 `permission_mode`（P3-39 (22)）

SessionEnd / PreCompact / SubagentStart / SubagentStop 的调用方不传权限模式，载荷里恒为 `default`。门面按会话记住最近一次带权限模式的事件（回合级与工具事件都带），这四个事件取记忆值：

```ts
  /** 会话最近一次事件所用的权限模式（SessionEnd / PreCompact / SubagentStart /
   *  SubagentStop 的调用方不带模式——载荷取记忆值，未触发过回合的会话为 default） */
  private readonly lastPermissionMode = new Map<number, PermissionMode>();
```

`emit` 在 `noop` / 已中止早退之后：`if (input.sessionId !== null && input.permissionMode !== undefined) { this.lastPermissionMode.set(input.sessionId, input.permissionMode); }`；`forgetSession` 里 `this.lastPermissionMode.delete(sessionId)`；`preCompact` / `subagentStart` / `subagentStop` 三处 `emit` 增加 `permissionMode: this.lastPermissionMode.get(input.sessionId)`。

- [ ] 用例：(1) 40 个在册会话 `endAllOnQuit`，替身执行器记录同时在跑数 → 峰值 ≤ 16，且 40 个会话全部评估到；(2) 30 个会话并行 `sessionDeleted([id])` → 峰值 ≤ 16；(3) 预算先于排队耗尽 → 已排队的不再评估且 `endAllOnQuit` 如期兑现、无悬挂定时器；(4) 会话以 `plan` 模式跑过一回合后，PreCompact / SubagentStart / SubagentStop / SessionEnd 四个事件的载荷 `permission_mode` 均为 `plan`；未跑过回合的会话为 `default`；`forgetSession` 之后回到 `default`。
- [ ] `packages` 单测全过。

- [ ] 提交：`fix(hooks): SessionEnd 扇出并发上限 16、四个事件的 permission_mode 取会话记忆值（挂账清偿批 2）`

---

## 不在本批（裁定见执行记录）

- **审阅制第三向量**（P3-40 (13)，已到裁定期限）：维持文档化限制，不做引擎级内容绑定——参照产品把信任落在「工作空间」而非 hook 引用的内容；两条候选设计各有硬伤（命令→脚本引用是启发式的、拦不住解释器 / 包管理器 / 模块加载等间接执行；按工作空间 HEAD 变更即复审会让活跃仓库的每次提交推翻全部工作空间级批准）。裁定与依据回写台账与 spec。
- **零 hook 配置下每回合的毫秒级开销**（P3-39 (15)(23)、P3-40 (10)）、`tool-gate.ts` 硬线去重（A5）、`chat-runner.service.ts` 外迁（A8）、桌面 `session-transcript.ts` 拆分、长寿命进程的会话态、twin 收编：维持原处置（再动所在文件时一并处置 / 随保留策略批 / 到期前裁定）。
- 功能缺口（无头端配置文件界面、移动端拦截样式、成员引导、落地页拦截回填、评估中提示等）与 spec §10 的后续项：属新需求。
