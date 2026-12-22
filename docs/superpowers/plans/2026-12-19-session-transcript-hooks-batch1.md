# 会话记录 JSONL 化 批 1（TR）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每个进入交互链路的会话都有一份 append-only 的 JSONL 记录文件（库为真源的投影 + 留痕），支持显示 / 导出 / 导入，桌面与无头端共用同一实现。

**Architecture:** `@tianshu/core/session-transcript` 承载行协议、追加计划、文件层、投影器与导入解析（纯 Node、宿主无关、库访问经注入面）。桌面以投影器门面接入消息落库 / 改写删尾 / 压缩 / 回合起止 / 成员派发各写点，并提供 IPC 与界面；无头端以 Nest 提供者包同一个投影器接入同形写点。

**Tech Stack:** TypeScript、`node:fs/promises`、Vitest（core 同目录单测 + 桌面 `tests/ai`）、Jest（服务端，真 SQLite 夹具）、React + react-i18next（界面）。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`（§4 TR 全节 + §2 约束 + §6 模块落点）

## Global Constraints

- 零新增依赖：只用 Node 内建与既有依赖（桌面 `dependencies` 受 vite external 白名单互锁）。
- core 新模块**不进主 barrel**（`packages/tianshu-core/src/index.ts` 不动），经子路径消费：桌面 `@tianshu/core/session-transcript`，服务端 `@tianshu/core/dist/session-transcript`。
- core 新模块**禁用 `enum` 与构造参数属性**（桌面 E2E 以 node strip-types 直跑 core 源）；仅依赖 `@tianshu/protocol` 类型与包内相对模块；只用 ES2020 API（不用 `Array.prototype.at` 等）。
- 记录面的任何失败**不得外抛**到消息落库 / 流式收尾 / 会话删除：对外返回 `null`，模块内吞错并限频告警。桌面门面全部公有方法自吞错（fire-and-forget 调用点绝不产生未处理拒绝）。
- 无 hook、记录开关关闭、替身库不具备所需委托这三种情形下，聊天链路行为与改动前**逐字节等价**；既有测试套件零改动全绿。
- 文件权限：目录 `0700`、文件 `0600`（POSIX）；路径一律 `path.join`（Windows 开发机存在）。
- i18n：用户可见文案全部 `t()`，`zh-CN` / `en-US` 同批补齐；新增 `CHAT_BIZ_ERROR_CODES` 码必须同批补 `chat:errors.*` 词表（`tests/ai/chat-error-codes.test.ts` 双向守护）。
- Prettier 默认配置（双引号、分号、`trailingComma: all`、printWidth 80）；函数不超过 20 行（超则拆具名函数）；新函数必须有单测。
- 工作区：隔离 worktree `/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks`（分支 `worktree-session-jsonl-hooks`，下文路径均相对该根）。git 一律 `/usr/bin/git` 绝对路径；提交信息中文、`feat(transcript): … （TR-Tn）` 形式；**只 `git add` 本任务涉及的文件**；不要 `cd` 回主仓根。
- 测试命令一律 `rtk proxy` 前缀，退出码以命令自身为准（rtk 包装层会吞退出码与输出）；**不要用 `cmd | tail` 管道判成败**：
  - core：仓库根 `rtk proxy npx vitest run --config vitest.packages.config.ts <文件>`
  - 桌面：`cd apps/tianshu-desktop && rtk proxy npx vitest run <文件>`
  - 服务端：`cd apps/tianshu-server && rtk proxy npx jest <spec>`（环境配方见 Task 9）
- 基线（worktree @ `b3f49f00`，2026-12-19 实测）：packages 817 通过 / 桌面 vitest 7129 通过 5 跳过 0 失败 / typecheck 三段通过。既有套件不得因本批变红。

## 已核实的现款契约（Task 0，控制器已对照代码核实；行号为基线时点，动手前以实况为准）

| 契约 | 现款 |
|---|---|
| 消息落库单点 | `electron/domains/ai/chat/session.repo.ts` `SessionRepository.appendMessage(p)`：`prisma.message.create` → 刷 `lastMessageAt` → fire-and-forget `recordArtifacts`；返回 `MessageRow` |
| 压缩态写点 | `SessionRepository.updateSummary(id, summary, compactedUpToId)`：三参、不广播；调用方 `chat.service.ts` 三处（compactRound 两处、truncateAfterAndStream 清摘要一处） |
| 改写与删尾 | `chat.service.ts` `editAndResend` 直调 `prisma.message.update` 后走 `truncateAfterAndStream(sessionId, userId, rows, keepUpToIndex, compactedUpToId, abort, sender)`（`deleteMany` `tailIds` → 可选清摘要 → `streamAndPersist` 4 参） |
| 会话删除面 | `SessionRepository.deleteSession`（事务后 best-effort 清理链）、`deleteWorkspace`（已有 `sessionIds` 数组）；项目删除面不接（孤儿由启动清扫兜底） |
| 回合编排 | `chat/chat-stream-orchestrator.ts` `streamAndPersist(deps, sessionId, userId, abort, sender?, overrides?, requestSystem?, maxSteps = DEFAULT_MAX_STEPS, resume?): Promise<void>`；`turnKey` 在函数体开头分配；`try` 之前有可抛错的预检段（assembleContext / collectToolDefinitions / loadFallbackModel）；`turnConcluded`/`terminalChunk` 在 try 内算定，`finally` 清理后推终态 chunk；`usage = usageFromBlocks(finalBlocks)` 在 try 内 |
| `ChatService.streamAndPersist` | 私有包装，同参透传；调用方：`sendRound`（6 参）、`truncateAfterAndStream`（4 参）、`resumeTurn`（8 参带 resume） |
| 成员派发 | `agent/dispatch-member-tool.ts` `makeDispatchMemberTool(deps)`：成功路径 `deps.onMemberCall?.(...)`，失败路径直接回 `toolError`；`MemberAssembly.onMemberCall` 在 `chat-context-assembly.ts` 的 `team` 装配处赋值；`team.abortSignal?: AbortSignal` |
| 设置项 | `electron/domains/app-settings/option-store.ts` `OPTION_NAMES` / `getAppOptionMap(db, names)` / `parseBoolOption(raw, fallback)`；`settings.service.ts` `settings:set` → `setAppOption`；渲染层 `useSaveOrRevert` + `SettingSwitchRow` |
| IPC | `commons/ipc-channels.ts` `IPC_INVOKE_ALLOWLIST` 单一事实源（渲染层 `invoke` 的通道类型由它推导——未登记即编译不过）；`commons/ipc-user.ts` `handleUser(channel, (event, userId, ...args) => unknown)` |
| 错误码 | `packages/tianshu-protocol/src/chat-contract.ts` `CHAT_BIZ_ERROR_CODES`（精确匹配）↔ `chat:errors.<CODE>`；渲染层 `mapIpcError` |
| 启动序列 | `Application.ts` `execute()` 内 `sweepStaleTraces()` fire-and-forget 先例 |
| 数据模型 | 桌面 `session.workspaceId` 非空、`workspace.directoryPath?` 可空；`message` 列：id/sessionId/role/blocks/modelId/assistantId/error/durationMs/createdAt |
| core 子路径 | 桌面 tsconfig `"@tianshu/core/*"` + vitest/vite 前缀 alias（目录子路径解析到 `index.ts`）；服务端先例 `@tianshu/core/dist/last-message` |
| 服务端写点 | `core/chat-runner.service.ts`：私有 `appendMessage`、`regenerate`（`deleteMany` `id >= targetId`）、`editAndResend`（事务内 `update` + `deleteMany` `id > target.id`）、`compact`（两处 `sessionRecord.update`）、私有 `streamAndPersist(sessionId, userId, abort, options, resume?)` 包装；`core/chat/chat-stream-orchestrator.ts` `streamAndPersist(sessionId, userId, abort, options, resume, deps)` + `ChatStreamDeps`；`modules/session/session.repository.ts` `delete(id)`；Prisma 模型名 `SessionRecord` / `MessageRecord` / `Workspace`；测试夹具 `test/support/chat-fixture.ts` 的 `makeRunner(db, dirs, scripts)` 与 `seedSession` |

---

### Task 1: core 记录行协议与容错解析（TR-T1）

**Files:**
- Create: `packages/tianshu-core/src/session-transcript/records.ts`
- Create: `packages/tianshu-core/src/session-transcript/index.ts`
- Test: `packages/tianshu-core/src/session-transcript/records.test.ts`

**Interfaces:**
- Consumes: `MessageBlock`（`@tianshu/protocol` 类型）。
- Produces: 常量 `TRANSCRIPT_SCHEMA_VERSION`、`TRANSCRIPT_DIR_NAME`、`TRANSCRIPT_FILE_EXT`；全部记录类型（信封 `TranscriptEnvelope`；`SessionMetaRecord` / `MessageTranscriptRecord` / `SessionStateRecord` / `TruncateRecord` / `CompactBoundaryRecord` / `TurnStartRecord` / `TurnEndRecord` / `SubagentRecord` / `HookRecord`；联合 `TranscriptRecord`、`TranscriptLine`、`TranscriptEventInput`；输入面 `TranscriptTurnHooks`、`TranscriptTurnStartInput`、`TranscriptTurnEndInput`）；函数 `transcriptFileName(sessionId)`、`sessionIdOfFileName(name)`、`isMessageRecordType(type)`、`encodeRecord(record)`、`parseTranscriptText(text)`、`decodeBlocks(raw)`、`blocksToColumn(record)`。

- [ ] **Step 1: 写失败测试** —— `records.test.ts`

```ts
import { describe, expect, it } from "vitest";
import {
  TRANSCRIPT_SCHEMA_VERSION,
  blocksToColumn,
  decodeBlocks,
  encodeRecord,
  isMessageRecordType,
  parseTranscriptText,
  sessionIdOfFileName,
  transcriptFileName,
  type MessageTranscriptRecord,
  type SessionMetaRecord,
} from "./records";

const message = (
  overrides: Partial<MessageTranscriptRecord> = {},
): MessageTranscriptRecord => ({
  type: "user",
  uuid: "u-1",
  timestamp: "2026-12-19T00:00:00.000Z",
  sessionId: 12,
  sessionUuid: "s-1",
  messageId: 1,
  blocks: [{ type: "text", text: "你好\n第二行" }],
  modelId: null,
  assistantId: null,
  error: null,
  durationMs: null,
  createdAt: "2026-12-19T00:00:00.000Z",
  ...overrides,
});

const meta = (): SessionMetaRecord => ({
  type: "session_meta",
  uuid: "m",
  timestamp: "2026-12-19T00:00:00.000Z",
  sessionId: 12,
  sessionUuid: "s-1",
  schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
  title: "新会话",
  workspaceId: 3,
  cwd: null,
  mode: null,
  assistantId: null,
  projectId: null,
  sessionCreatedAt: "2026-12-19T00:00:00.000Z",
  appVersion: "0.0.0",
  origin: "new",
});

describe("session-transcript records", () => {
  it("文件名：<sessionId>.jsonl 双向", () => {
    expect(transcriptFileName(12)).toBe("12.jsonl");
    expect(sessionIdOfFileName("12.jsonl")).toBe(12);
    expect(sessionIdOfFileName("12.json")).toBeNull();
    expect(sessionIdOfFileName("a12.jsonl")).toBeNull();
  });

  it("isMessageRecordType：三消息类型为真，其余为假", () => {
    expect(isMessageRecordType("assistant")).toBe(true);
    expect(isMessageRecordType("tool")).toBe(false);
  });

  it("encodeRecord：单行 + 行尾换行，正文换行被转义", () => {
    const line = encodeRecord(message());
    expect(line.endsWith("\n")).toBe(true);
    expect(line.slice(0, -1).includes("\n")).toBe(false);
    expect(JSON.parse(line).blocks[0].text).toBe("你好\n第二行");
  });

  it("parseTranscriptText：空行跳过、坏 JSON 与缺信封行计入 skipped 并带行号", () => {
    const text = [
      encodeRecord(meta()),
      "",
      "{not json}\n",
      encodeRecord(message()),
      JSON.stringify({ type: "user" }) + "\n",
    ].join("");
    const parsed = parseTranscriptText(text);
    expect(parsed.records.map((record) => record.type)).toEqual([
      "session_meta",
      "user",
    ]);
    expect(parsed.skipped).toEqual([
      { line: 3, reason: "invalid-json" },
      { line: 5, reason: "bad-envelope" },
    ]);
  });

  it("parseTranscriptText：末行无换行但 JSON 完整照常解析；残行按坏 JSON 跳过", () => {
    const whole = encodeRecord(message()).trimEnd();
    expect(parseTranscriptText(whole).records).toHaveLength(1);
    expect(parseTranscriptText(whole + ' {"type":"user","uuid"').skipped).toEqual([
      { line: 2, reason: "invalid-json" },
    ]);
  });

  it("parseTranscriptText：未知 type 行保留（前向兼容）", () => {
    const unknown = JSON.stringify({
      type: "future_kind",
      uuid: "x",
      timestamp: "t",
      sessionId: 12,
      sessionUuid: "s-1",
    });
    expect(parseTranscriptText(unknown + "\n").records[0]?.type).toBe(
      "future_kind",
    );
  });

  it("decodeBlocks：合法数组原样；非数组落 blocksRaw 保全原文", () => {
    expect(decodeBlocks('[{"type":"text","text":"a"}]').blocks).toHaveLength(1);
    expect(decodeBlocks("not-json")).toEqual({
      blocks: null,
      blocksRaw: "not-json",
    });
    expect(decodeBlocks("{}")).toEqual({ blocks: null, blocksRaw: "{}" });
  });

  it("blocksToColumn：数组回到列文本，blocksRaw 原样返回", () => {
    expect(JSON.parse(blocksToColumn(message()))).toEqual(message().blocks);
    expect(
      blocksToColumn(message({ blocks: null, blocksRaw: "oops" })),
    ).toBe("oops");
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run（仓库根）：`rtk proxy npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/session-transcript/records.test.ts`
Expected: FAIL —— `Cannot find module './records'`（或 `Failed to resolve import`）。

- [ ] **Step 3: 实现 `records.ts`**

```ts
/**
 * 会话记录（transcript）行协议 v1——spec 2026-12-19-session-transcript-hooks
 * §4.3（裁定 A3）。纯模块（禁 import electron / fs）。
 * - 一行一个 JSON 对象、`\n` 结尾；首行必为 session_meta；每行带公共信封
 * - blocks 原样落盘（MessageBlock[]，与 message.blocks 列零翻译同形）；
 *   库列不是合法 JSON 数组时落 blocksRaw 保全原文
 * - 活链 = 消息记录 − 墓碑（truncate）覆盖的记录 − 被更高 rev 替代的记录
 * - 键 camelCase（协议惯例），判别符小写下划线；hook 行的种类键用
 *   hookType（`type` 已被信封判别符占用）
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import type { MessageBlock } from "@tianshu/protocol";

export const TRANSCRIPT_SCHEMA_VERSION = 1;
export const TRANSCRIPT_DIR_NAME = "transcripts";
export const TRANSCRIPT_FILE_EXT = ".jsonl";

export const MESSAGE_RECORD_TYPES = ["user", "assistant", "system"] as const;
export type MessageRecordType = (typeof MESSAGE_RECORD_TYPES)[number];

export type TranscriptOrigin = "new" | "backfill" | "import";
export type TruncateReason =
  | "regenerate"
  | "editAndResend"
  | "cascade"
  | "reconcile";
export type CompactTrigger = "manual" | "auto" | "clear" | "reconcile";
export type TurnKind =
  | "send"
  | "regenerate"
  | "editResend"
  | "compact"
  | "resume"
  | "stopHook";
export type TurnStatus = "completed" | "aborted" | "error" | "interrupted";
export type SubagentStatus = "done" | "error" | "aborted";
export type HookScope = "user" | "workspace" | "workspaceLocal";
export type HookOutcome =
  | "success"
  | "blocked"
  | "denied"
  | "error"
  | "timeout"
  | "aborted"
  | "invalidOutput";

/** 公共信封（每一行） */
export interface TranscriptEnvelope {
  uuid: string;
  timestamp: string;
  sessionId: number;
  sessionUuid: string;
}

export interface SessionStateChanges {
  title?: string;
  pinnedAt?: string | null;
  archivedAt?: string | null;
  mode?: string | null;
  assistantId?: number | null;
  projectId?: number | null;
}

export interface SessionMetaRecord extends TranscriptEnvelope {
  type: "session_meta";
  schemaVersion: number;
  title: string;
  workspaceId: number | null;
  /** 工作空间绑定目录；未绑定为 null */
  cwd: string | null;
  mode: string | null;
  assistantId: number | null;
  projectId: number | null;
  /** 库行 createdAt（ISO）；同步时与库比对，不一致即孤儿重建 */
  sessionCreatedAt: string;
  appVersion: string;
  origin: TranscriptOrigin;
}

export interface MessageTranscriptRecord extends TranscriptEnvelope {
  type: MessageRecordType;
  messageId: number;
  /** MessageBlock[] 原样；库列不是合法 JSON 数组时为 null 并落 blocksRaw */
  blocks: MessageBlock[] | null;
  blocksRaw?: string;
  modelId: number | null;
  assistantId: number | null;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
  /** ≥2 = 改写重录 */
  rev?: number;
  /** 被替代记录的 uuid */
  supersedes?: string;
}

export interface SessionStateRecord extends TranscriptEnvelope {
  type: "session_state";
  changes: SessionStateChanges;
}

export interface TruncateRecord extends TranscriptEnvelope {
  type: "truncate";
  reason: TruncateReason;
  keepUpToMessageId: number | null;
  deletedMessageIds: number[];
}

export interface CompactBoundaryRecord extends TranscriptEnvelope {
  type: "compact_boundary";
  trigger: CompactTrigger;
  summary: string | null;
  compactedUpToId: number | null;
}

export interface TurnStartRecord extends TranscriptEnvelope {
  type: "turn_start";
  turnKey: string;
  kind: TurnKind;
  resumed: boolean;
}

export interface TranscriptUsage {
  input: number;
  output: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
}

export interface TurnEndRecord extends TranscriptEnvelope {
  type: "turn_end";
  turnKey: string;
  status: TurnStatus;
  errorCode?: string;
  errorMessage?: string;
  durationMs?: number;
  usage?: TranscriptUsage;
  assistantMessageId?: number;
}

export interface SubagentRecord extends TranscriptEnvelope {
  type: "subagent";
  memberId: string;
  memberName: string;
  task: string;
  round: number;
  status: SubagentStatus;
  report?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
}

export interface HookRecord extends TranscriptEnvelope {
  type: "hook";
  event: string;
  fingerprint: string;
  scope: HookScope;
  hookType: "command" | "http";
  target: string;
  outcome: HookOutcome;
  exitCode?: number | null;
  durationMs: number;
  decision?: string;
  reason?: string;
  output?: string;
}

export type TranscriptRecord =
  | SessionMetaRecord
  | MessageTranscriptRecord
  | SessionStateRecord
  | TruncateRecord
  | CompactBoundaryRecord
  | TurnStartRecord
  | TurnEndRecord
  | SubagentRecord
  | HookRecord;

/** 未知 type 行：解析不丢（前向兼容），消费方忽略 */
export interface UnknownTranscriptRecord extends TranscriptEnvelope {
  type: string;
  [key: string]: unknown;
}

export type TranscriptLine = TranscriptRecord | UnknownTranscriptRecord;

/** 追加型事件（信封由投影器补）：回合起止 / 成员派发 / hook 运行 */
export type TranscriptEventInput =
  | Omit<TurnStartRecord, keyof TranscriptEnvelope>
  | Omit<TurnEndRecord, keyof TranscriptEnvelope>
  | Omit<SubagentRecord, keyof TranscriptEnvelope>
  | Omit<HookRecord, keyof TranscriptEnvelope>;

export type TranscriptTurnStartInput = Omit<
  TurnStartRecord,
  keyof TranscriptEnvelope | "type"
>;
export type TranscriptTurnEndInput = Omit<
  TurnEndRecord,
  keyof TranscriptEnvelope | "turnKey" | "type"
>;

/**
 * 编排器消费的回合钩子面（两端 StreamDeps 注入；core 投影器自身满足）。
 * 永不拒绝：宿主实现自吞错。
 */
export interface TranscriptTurnHooks {
  turnStart(
    sessionId: number,
    input: TranscriptTurnStartInput,
  ): Promise<void>;
  turnEnd(
    sessionId: number,
    input: TranscriptTurnEndInput & { turnKey: string },
  ): Promise<void>;
}

export function transcriptFileName(sessionId: number): string {
  return `${sessionId}${TRANSCRIPT_FILE_EXT}`;
}

const FILE_NAME_RE = /^(\d+)\.jsonl$/;

/** 目录条目名 → sessionId；非记录文件命名返回 null */
export function sessionIdOfFileName(name: string): number | null {
  const match = FILE_NAME_RE.exec(name);
  return match ? Number(match[1]) : null;
}

export function isMessageRecordType(type: string): type is MessageRecordType {
  return (MESSAGE_RECORD_TYPES as readonly string[]).includes(type);
}

/** 记录 → 单行文本（含行尾换行；JSON.stringify 保证正文换行被转义） */
export function encodeRecord(record: TranscriptRecord): string {
  return `${JSON.stringify(record)}\n`;
}

function isEnvelope(value: unknown): value is TranscriptEnvelope {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.type === "string" &&
    typeof record.uuid === "string" &&
    typeof record.timestamp === "string" &&
    typeof record.sessionId === "number" &&
    Number.isInteger(record.sessionId) &&
    typeof record.sessionUuid === "string"
  );
}

export interface ParsedTranscript {
  records: TranscriptLine[];
  skipped: Array<{ line: number; reason: string }>;
}

/** 容错解析：空行跳过；坏 JSON / 缺信封行计入 skipped（1 基行号），不抛 */
export function parseTranscriptText(text: string): ParsedTranscript {
  const records: TranscriptLine[] = [];
  const skipped: ParsedTranscript["skipped"] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].trim();
    if (raw === "") {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      skipped.push({ line: i + 1, reason: "invalid-json" });
      continue;
    }
    if (!isEnvelope(parsed)) {
      skipped.push({ line: i + 1, reason: "bad-envelope" });
      continue;
    }
    records.push(parsed as TranscriptLine);
  }
  return { records, skipped };
}

/** message.blocks 列文本 → 记录字段：合法数组原样，否则 blocksRaw 保全 */
export function decodeBlocks(
  raw: string,
): Pick<MessageTranscriptRecord, "blocks" | "blocksRaw"> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { blocks: parsed as MessageBlock[] };
    }
  } catch {
    // 落入保全分支
  }
  return { blocks: null, blocksRaw: raw };
}

/** 记录 → message.blocks 列文本（导入用） */
export function blocksToColumn(record: MessageTranscriptRecord): string {
  return record.blocks !== null
    ? JSON.stringify(record.blocks)
    : (record.blocksRaw ?? "[]");
}
```

再建子路径出口 `index.ts`（后续任务逐个追加导出行）：

```ts
/**
 * @tianshu/core/session-transcript 子路径出口——spec 2026-12-19 §6。
 * 不进主 barrel：Node 侧模块（fs），renderer 与 mobile 不消费。
 */
export * from "./records";
```

- [ ] **Step 4: 运行确认通过**

Run：同 Step 2。Expected: PASS（8 例）。

- [ ] **Step 5: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/session-transcript/records.ts packages/tianshu-core/src/session-transcript/records.test.ts packages/tianshu-core/src/session-transcript/index.ts
/usr/bin/git commit -m "feat(transcript): core 记录行协议 v1 与容错解析（TR-T1）"
```
---

### Task 2: core 追加计划与索引（TR-T2）

**Files:**
- Create: `packages/tianshu-core/src/session-transcript/sync-plan.ts`
- Modify: `packages/tianshu-core/src/session-transcript/index.ts`
- Test: `packages/tianshu-core/src/session-transcript/sync-plan.test.ts`

**Interfaces:**
- Consumes: Task 1 的记录类型、`decodeBlocks`、`isMessageRecordType`、`TRANSCRIPT_SCHEMA_VERSION`。
- Produces:
  - 行/状态类型 `TranscriptMessageRow`、`TranscriptSessionRow`、`TranscriptSessionState`、`TranscriptCompactState`
  - `IndexedMessage { uuid: string; rev: number; tombstoned: boolean }`
  - `TranscriptIndex { sessionId; sessionUuid; sessionCreatedAt; origin; messages: Map<number, IndexedMessage>; state; compact; byteSize }`
  - `TranscriptIdGen { uuid(): string; now(): string }`
  - `toIso(value: Date | string | null | undefined): string | null`
  - `sessionStateOf(session)`、`compactStateOf(session)`
  - `isStaleIndex(index, session): boolean`
  - `buildTranscriptIndex(records: TranscriptLine[], byteSize = 0): TranscriptIndex | null`
  - `planTranscriptSync(input: PlanTranscriptSyncInput): TranscriptSyncPlan`，其中 `TranscriptSyncPlan = { rebuilt: boolean; records: TranscriptRecord[]; index: TranscriptIndex; pendingDirty: number[] }`
  - `planExplicitTruncate(index, { reason, keepUpToMessageId, deletedMessageIds, ids }): { record: TruncateRecord; index: TranscriptIndex }`

- [ ] **Step 1: 写失败测试** —— `sync-plan.test.ts`

```ts
import { describe, expect, it } from "vitest";
import type { TranscriptLine, TranscriptRecord } from "./records";
import {
  buildTranscriptIndex,
  planExplicitTruncate,
  planTranscriptSync,
  toIso,
  type TranscriptIndex,
  type TranscriptMessageRow,
  type TranscriptSessionRow,
} from "./sync-plan";

/** 确定性 id/时钟：uuid 自增、时间戳固定 */
const ids = () => {
  let seq = 0;
  return {
    uuid: () => `uuid-${(seq += 1)}`,
    now: () => "2026-12-19T00:00:00.000Z",
  };
};

const session = (
  overrides: Partial<TranscriptSessionRow> = {},
): TranscriptSessionRow => ({
  id: 12,
  title: "新会话",
  workspaceId: 3,
  projectId: null,
  mode: null,
  assistantId: null,
  pinnedAt: null,
  archivedAt: null,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  summary: null,
  compactedUpToId: null,
  ...overrides,
});

const row = (id: number, role = "user"): TranscriptMessageRow => ({
  id,
  role,
  blocks: JSON.stringify([{ type: "text", text: `m${id}` }]),
  modelId: null,
  assistantId: null,
  error: null,
  durationMs: null,
  createdAt: new Date("2026-12-02T00:00:00.000Z"),
});

const base = { session: session(), cwd: "/w", appVersion: "0.0.0", ids: ids() };

/** 建索引断言辅助：无 meta 即测试自身造数有误 */
function buildIndexOrThrow(records: TranscriptLine[]): TranscriptIndex {
  const index = buildTranscriptIndex(records);
  if (!index) {
    throw new Error("测试造数缺 session_meta 行");
  }
  return index;
}

describe("buildTranscriptIndex", () => {
  it("无 meta 行返回 null；有 meta 行按序回放消息 / 墓碑 / 会话态 / 压缩", () => {
    const gen = ids();
    const first = planTranscriptSync({
      ...base,
      ids: gen,
      index: null,
      messageIds: [1, 2],
      rows: [row(1), row(2, "assistant")],
    });
    const plan = planExplicitTruncate(first.index, {
      reason: "regenerate",
      keepUpToMessageId: 1,
      deletedMessageIds: [2, 99],
      ids: gen,
    });
    const index = buildIndexOrThrow([...first.records, plan.record]);
    expect(index.sessionUuid).toBe("uuid-2");
    expect(index.origin).toBe("backfill");
    expect(index.messages.get(1)).toMatchObject({ tombstoned: false });
    expect(index.messages.get(2)).toMatchObject({ tombstoned: true });
    expect(index.messages.has(99)).toBe(false);
    expect(buildTranscriptIndex([])).toBeNull();
  });
});

describe("planTranscriptSync", () => {
  it("规则 1：无文件无消息 → 仅 meta，origin=new，rebuilt=true", () => {
    const plan = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [],
      rows: [],
    });
    expect(plan.rebuilt).toBe(true);
    expect(plan.records.map((record) => record.type)).toEqual(["session_meta"]);
    expect(plan.records[0]).toMatchObject({
      origin: "new",
      cwd: "/w",
      sessionCreatedAt: "2026-12-01T00:00:00.000Z",
    });
  });

  it("规则 1：无文件有消息 → origin=backfill，消息按 id 升序全录", () => {
    const plan = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [2, 1],
      rows: [row(2, "assistant"), row(1)],
    });
    expect(plan.records[0]).toMatchObject({
      type: "session_meta",
      origin: "backfill",
    });
    expect(
      plan.records
        .slice(1)
        .map((record) => (record as { messageId: number }).messageId),
    ).toEqual([1, 2]);
    expect(plan.records[1]).toMatchObject({
      blocks: [{ type: "text", text: "m1" }],
    });
    expect(plan.index.messages.size).toBe(2);
  });

  it("规则 2：库行 createdAt 与 meta 不符 → 孤儿重建（新 sessionUuid，全量重录）", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [row(1)],
    });
    const plan = planTranscriptSync({
      ...base,
      session: session({ createdAt: new Date("2026-12-05T00:00:00.000Z") }),
      index: first.index,
      messageIds: [1],
      rows: [row(1)],
    });
    expect(plan.rebuilt).toBe(true);
    expect(plan.records[0]).toMatchObject({
      type: "session_meta",
      origin: "backfill",
    });
    expect(plan.records).toHaveLength(2);
    expect(plan.index.sessionUuid).not.toBe(first.index.sessionUuid);
  });

  it("无变化 → 零记录（幂等）", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [row(1)],
    });
    const again = planTranscriptSync({
      ...base,
      index: first.index,
      messageIds: [1],
      rows: [],
    });
    expect(again.records).toEqual([]);
    expect(again.rebuilt).toBe(false);
  });

  it("规则 3：dirty 行重录 rev+1 并带 supersedes", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [row(1)],
    });
    const oldUuid = first.index.messages.get(1)?.uuid;
    const edited = { ...row(1), blocks: '[{"type":"text","text":"改过"}]' };
    const plan = planTranscriptSync({
      ...base,
      index: first.index,
      messageIds: [1],
      rows: [edited],
      dirtyIds: [1],
    });
    expect(plan.records).toHaveLength(1);
    expect(plan.records[0]).toMatchObject({ rev: 2, supersedes: oldUuid });
    expect(plan.index.messages.get(1)).toMatchObject({ rev: 2 });
  });

  it("规则 5：库内消失的已录行 → truncate(reconcile)，二次同步不重复", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1, 2],
      rows: [row(1), row(2, "assistant")],
    });
    const plan = planTranscriptSync({
      ...base,
      index: first.index,
      messageIds: [1],
      rows: [],
    });
    expect(plan.records).toEqual([
      {
        type: "truncate",
        reason: "reconcile",
        keepUpToMessageId: null,
        deletedMessageIds: [2],
        uuid: expect.any(String),
        timestamp: expect.any(String),
        sessionId: 12,
        sessionUuid: expect.any(String),
      },
    ]);
    const again = planTranscriptSync({
      ...base,
      index: plan.index,
      messageIds: [1],
      rows: [],
    });
    expect(again.records).toEqual([]);
  });

  it("规则 4：已墓碑的行重新出现在库 → 重录 rev+1", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1, 2],
      rows: [row(1), row(2, "assistant")],
    });
    const tombstoned = planExplicitTruncate(first.index, {
      reason: "regenerate",
      keepUpToMessageId: 1,
      deletedMessageIds: [2],
      ids: ids(),
    }).index;
    const plan = planTranscriptSync({
      ...base,
      index: tombstoned,
      messageIds: [1, 2],
      rows: [row(2, "assistant")],
    });
    expect(plan.records).toHaveLength(1);
    expect(plan.records[0]).toMatchObject({ messageId: 2, rev: 2 });
  });

  it("规则 6：新增消息只追加缺录行", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [row(1)],
    });
    const plan = planTranscriptSync({
      ...base,
      index: first.index,
      messageIds: [1, 2],
      rows: [row(2, "assistant")],
    });
    expect(plan.records).toHaveLength(1);
    expect(plan.records[0]).toMatchObject({ type: "assistant", messageId: 2 });
  });

  it("规则 7：会话态差分只带变化字段", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [],
      rows: [],
    });
    const plan = planTranscriptSync({
      ...base,
      session: session({
        title: "改名了",
        archivedAt: new Date("2026-12-03T00:00:00.000Z"),
      }),
      index: first.index,
      messageIds: [],
      rows: [],
    });
    expect(plan.records).toEqual([
      {
        type: "session_state",
        changes: {
          title: "改名了",
          archivedAt: "2026-12-03T00:00:00.000Z",
        },
        uuid: expect.any(String),
        timestamp: expect.any(String),
        sessionId: 12,
        sessionUuid: expect.any(String),
      },
    ]);
  });

  it("规则 8：压缩态变化 → compact_boundary 带显式 trigger；无 trigger 记 reconcile", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [],
      rows: [],
    });
    const compacted = session({ summary: "摘要", compactedUpToId: 7 });
    const plan = planTranscriptSync({
      ...base,
      session: compacted,
      index: first.index,
      messageIds: [],
      rows: [],
      compactTrigger: "manual",
    });
    expect(plan.records[0]).toMatchObject({
      type: "compact_boundary",
      trigger: "manual",
      summary: "摘要",
      compactedUpToId: 7,
    });
    const cleared = planTranscriptSync({
      ...base,
      index: plan.index,
      messageIds: [],
      rows: [],
    });
    expect(cleared.records[0]).toMatchObject({
      type: "compact_boundary",
      trigger: "reconcile",
      summary: null,
    });
  });

  it("库列 blocks 非法 JSON → 落 blocksRaw 保全；未知 role 归 system", () => {
    const plan = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [{ ...row(1), blocks: "oops", role: "weird" }],
    });
    expect(plan.records[1]).toMatchObject({
      type: "system",
      blocks: null,
      blocksRaw: "oops",
    });
  });

  it("dirty 行的库行未加载 → 该行保留在 pendingDirty", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [row(1)],
    });
    const plan = planTranscriptSync({
      ...base,
      index: first.index,
      messageIds: [1],
      rows: [],
      dirtyIds: [1],
    });
    expect(plan.records).toEqual([]);
    expect(plan.pendingDirty).toEqual([1]);
  });
});

describe("planExplicitTruncate", () => {
  it("墓碑只标已录行，入参索引不动，返回新索引置位", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1, 2],
      rows: [row(1), row(2, "assistant")],
    });
    const plan = planExplicitTruncate(first.index, {
      reason: "editAndResend",
      keepUpToMessageId: 1,
      deletedMessageIds: [2, 99],
      ids: ids(),
    });
    expect(plan.record.deletedMessageIds).toEqual([2]);
    expect(plan.record.keepUpToMessageId).toBe(1);
    expect(plan.index.messages.get(2)).toMatchObject({ tombstoned: true });
    expect(first.index.messages.get(2)).toMatchObject({ tombstoned: false });
  });
});

describe("toIso", () => {
  it("Date / 合法字符串归一 ISO；null 与非法串分别回 null / 原文", () => {
    expect(toIso(new Date("2026-12-01T00:00:00.000Z"))).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(toIso("2026-12-01T00:00:00.000Z")).toBe("2026-12-01T00:00:00.000Z");
    expect(toIso(null)).toBeNull();
    expect(toIso("昨天")).toBe("昨天");
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run：`rtk proxy npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/session-transcript/sync-plan.test.ts`
Expected: FAIL —— `Cannot find module './sync-plan'`。

- [ ] **Step 3: 实现 `sync-plan.ts`**

```ts
/**
 * 会话记录追加计划（TR 批，spec 2026-12-19 §4.4 裁定 A4）——纯函数：
 * 输入「内存索引 + 库快照」，输出「待追加的有序记录 + 新索引」。
 * 八条规则见 spec §4.4；索引只存 messageId 与少量标量（不缓存正文）。
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import {
  TRANSCRIPT_SCHEMA_VERSION,
  decodeBlocks,
  isMessageRecordType,
  type CompactBoundaryRecord,
  type CompactTrigger,
  type MessageTranscriptRecord,
  type SessionMetaRecord,
  type SessionStateChanges,
  type SessionStateRecord,
  type TranscriptEnvelope,
  type TranscriptLine,
  type TranscriptOrigin,
  type TranscriptRecord,
  type TruncateReason,
  type TruncateRecord,
} from "./records";

/** 库消息行（投影面所需列） */
export interface TranscriptMessageRow {
  id: number;
  role: string;
  blocks: string;
  modelId: number | null;
  assistantId: number | null;
  error: string | null;
  durationMs: number | null;
  createdAt: Date | string;
}

/** 库会话行（投影面所需列） */
export interface TranscriptSessionRow {
  id: number;
  title: string;
  workspaceId: number | null;
  projectId: number | null;
  mode: string | null;
  assistantId: number | null;
  pinnedAt: Date | string | null;
  archivedAt: Date | string | null;
  createdAt: Date | string;
  summary: string | null;
  compactedUpToId: number | null;
}

export interface TranscriptSessionState {
  title: string;
  pinnedAt: string | null;
  archivedAt: string | null;
  mode: string | null;
  assistantId: number | null;
  projectId: number | null;
}

export interface TranscriptCompactState {
  summary: string | null;
  compactedUpToId: number | null;
}

export interface IndexedMessage {
  uuid: string;
  rev: number;
  tombstoned: boolean;
}

/** 会话记录内存索引（进程内，每会话一份） */
export interface TranscriptIndex {
  sessionId: number;
  sessionUuid: string;
  sessionCreatedAt: string;
  origin: TranscriptOrigin;
  messages: Map<number, IndexedMessage>;
  state: TranscriptSessionState;
  compact: TranscriptCompactState;
  /** 最近一次落盘后的字节大小（外部改动探测） */
  byteSize: number;
}

/** id / 时钟注入面（生产 randomUUID + 系统时钟；测试确定性） */
export interface TranscriptIdGen {
  uuid: () => string;
  now: () => string;
}

export function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? String(value) : new Date(ms).toISOString();
}

export function sessionStateOf(
  session: TranscriptSessionRow,
): TranscriptSessionState {
  return {
    title: session.title,
    pinnedAt: toIso(session.pinnedAt),
    archivedAt: toIso(session.archivedAt),
    mode: session.mode,
    assistantId: session.assistantId,
    projectId: session.projectId,
  };
}

export function compactStateOf(
  session: TranscriptSessionRow,
): TranscriptCompactState {
  return {
    summary: session.summary,
    compactedUpToId: session.compactedUpToId,
  };
}

type StateFields = Pick<
  TranscriptSessionRow,
  "title" | "mode" | "assistantId" | "projectId"
>;

function stateFrom(fields: StateFields): TranscriptSessionState {
  return {
    title: fields.title,
    pinnedAt: null,
    archivedAt: null,
    mode: fields.mode,
    assistantId: fields.assistantId,
    projectId: fields.projectId,
  };
}

/** 索引身份与库行不符（会话 id 被复用）——调用方据此整文件重建并全量取行 */
export function isStaleIndex(
  index: TranscriptIndex,
  session: TranscriptSessionRow,
): boolean {
  return index.sessionCreatedAt !== (toIso(session.createdAt) ?? "");
}

function cloneIndex(index: TranscriptIndex): TranscriptIndex {
  return {
    ...index,
    messages: new Map<number, IndexedMessage>(
      [...index.messages].map(([id, entry]) => [id, { ...entry }]),
    ),
    state: { ...index.state },
    compact: { ...index.compact },
  };
}

function mergeState(
  state: TranscriptSessionState,
  changes: SessionStateChanges,
): void {
  const keys = Object.keys(changes) as Array<keyof TranscriptSessionState>;
  for (const key of keys) {
    if (changes[key] !== undefined) {
      Object.assign(state, { [key]: changes[key] });
    }
  }
}

function replayMessage(
  index: TranscriptIndex,
  record: MessageTranscriptRecord,
): void {
  const previous = index.messages.get(record.messageId);
  if (!previous || (record.rev ?? 1) >= previous.rev) {
    index.messages.set(record.messageId, {
      uuid: record.uuid,
      rev: record.rev ?? 1,
      tombstoned: previous?.tombstoned ?? false,
    });
  }
}

/** 单行回放进索引（消息行取最高 rev） */
function replay(index: TranscriptIndex, record: TranscriptLine): void {
  if (record.type === "truncate") {
    for (const id of record.deletedMessageIds) {
      const entry = index.messages.get(id);
      if (entry) {
        entry.tombstoned = true;
      }
    }
  } else if (record.type === "session_state") {
    mergeState(index.state, record.changes);
  } else if (record.type === "compact_boundary") {
    index.compact = {
      summary: record.summary,
      compactedUpToId: record.compactedUpToId,
    };
  } else if (isMessageRecordType(record.type)) {
    replayMessage(index, record as MessageTranscriptRecord);
  }
}

/**
 * 由已落盘记录重建索引（首触扫文件一次）：meta 行定身份；truncate 行置
 * 墓碑；session_state 合并；compact_boundary 取最后一条。无 meta 行返回 null。
 */
export function buildTranscriptIndex(
  records: TranscriptLine[],
  byteSize = 0,
): TranscriptIndex | null {
  const meta = records.find(
    (record): record is SessionMetaRecord => record.type === "session_meta",
  );
  if (!meta) {
    return null;
  }
  const index: TranscriptIndex = {
    sessionId: meta.sessionId,
    sessionUuid: meta.sessionUuid,
    sessionCreatedAt: meta.sessionCreatedAt,
    origin: meta.origin,
    messages: new Map<number, IndexedMessage>(),
    state: stateFrom(meta),
    compact: { summary: null, compactedUpToId: null },
    byteSize,
  };
  for (const record of records) {
    replay(index, record);
  }
  return index;
}

export interface PlanTranscriptSyncInput {
  /** null = 无文件 */
  index: TranscriptIndex | null;
  session: TranscriptSessionRow;
  cwd: string | null;
  /** 库内全部消息 id */
  messageIds: number[];
  /** 需（重）录的全行：未录、dirty、已墓碑仍在库三类（重建时须全量） */
  rows: TranscriptMessageRow[];
  dirtyIds?: number[];
  ids: TranscriptIdGen;
  appVersion: string;
  compactTrigger?: CompactTrigger;
  /** 仅无文件时生效（导入落库后的首次同步传 import） */
  origin?: TranscriptOrigin;
}

type IndexedInput = PlanTranscriptSyncInput & { index: TranscriptIndex };

export interface TranscriptSyncPlan {
  /** true = 含 meta 行，调用方整文件重写（新文件或孤儿重建） */
  rebuilt: boolean;
  records: TranscriptRecord[];
  index: TranscriptIndex;
  /** dirty 但本次未能重录的行（库行未加载）——调用方保留待办 */
  pendingDirty: number[];
}

type Identity = Pick<TranscriptIndex, "sessionId" | "sessionUuid">;

function envelopeOf(index: Identity, ids: TranscriptIdGen): TranscriptEnvelope {
  return {
    uuid: ids.uuid(),
    timestamp: ids.now(),
    sessionId: index.sessionId,
    sessionUuid: index.sessionUuid,
  };
}

function messageRecord(
  row: TranscriptMessageRow,
  index: Identity,
  previous: IndexedMessage | undefined,
  ids: TranscriptIdGen,
): MessageTranscriptRecord {
  const rev = (previous?.rev ?? 0) + 1;
  return {
    type: isMessageRecordType(row.role) ? row.role : "system",
    ...envelopeOf(index, ids),
    messageId: row.id,
    ...decodeBlocks(row.blocks),
    modelId: row.modelId,
    assistantId: row.assistantId,
    error: row.error,
    durationMs: row.durationMs,
    createdAt: toIso(row.createdAt) ?? ids.now(),
    ...(previous ? { rev, supersedes: previous.uuid } : {}),
  };
}

function originOf(input: PlanTranscriptSyncInput, stale: boolean): TranscriptOrigin {
  if (stale) {
    return input.index?.origin === "import" ? "import" : "backfill";
  }
  return input.origin ?? (input.messageIds.length > 0 ? "backfill" : "new");
}

function metaRecord(
  input: PlanTranscriptSyncInput,
  origin: TranscriptOrigin,
  sessionCreatedAt: string,
): SessionMetaRecord {
  const { ids, session } = input;
  return {
    type: "session_meta",
    ...envelopeOf({ sessionId: session.id, sessionUuid: ids.uuid() }, ids),
    schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
    title: session.title,
    workspaceId: session.workspaceId,
    cwd: input.cwd,
    mode: session.mode,
    assistantId: session.assistantId,
    projectId: session.projectId,
    sessionCreatedAt,
    appVersion: input.appVersion,
    origin,
  };
}

function freshIndex(meta: SessionMetaRecord): TranscriptIndex {
  return {
    sessionId: meta.sessionId,
    sessionUuid: meta.sessionUuid,
    sessionCreatedAt: meta.sessionCreatedAt,
    origin: meta.origin,
    messages: new Map<number, IndexedMessage>(),
    state: stateFrom(meta),
    compact: { summary: null, compactedUpToId: null },
    byteSize: 0,
  };
}

/** 规则 1 + 2：新文件或孤儿重建——meta 行 + 全量消息与状态行 */
function planRebuild(
  input: PlanTranscriptSyncInput,
  stale: boolean,
): TranscriptSyncPlan {
  const meta = metaRecord(
    input,
    originOf(input, stale),
    toIso(input.session.createdAt) ?? "",
  );
  const index = freshIndex(meta);
  const records: TranscriptRecord[] = [meta];
  planMissing(input, index, records);
  planSessionState(input, index, records);
  planCompact(input, index, records);
  return { rebuilt: true, records, index, pendingDirty: [] };
}

/** 规则 3 + 4：dirty 或已墓碑但仍在库的行重录；返回未能重录的 dirty 行 */
function planRerecords(
  input: IndexedInput,
  index: TranscriptIndex,
  inDb: Set<number>,
  records: TranscriptRecord[],
): number[] {
  const dirty = new Set(input.dirtyIds ?? []);
  const rowById = new Map<number, TranscriptMessageRow>(
    input.rows.map((row) => [row.id, row]),
  );
  const targets = [...index.messages.keys()].filter((id) => {
    const entry = index.messages.get(id);
    return (
      entry !== undefined &&
      inDb.has(id) &&
      (dirty.has(id) || entry.tombstoned)
    );
  });
  const pending: number[] = [];
  for (const id of targets) {
    const row = rowById.get(id);
    if (!row) {
      if (dirty.has(id)) {
        pending.push(id);
      }
      continue;
    }
    const record = messageRecord(row, index, index.messages.get(id), input.ids);
    records.push(record);
    index.messages.set(id, {
      uuid: record.uuid,
      rev: record.rev ?? 1,
      tombstoned: false,
    });
  }
  return pending;
}

/** 规则 5：未墓碑但已不在库的行 → truncate(reconcile) */
function planTombstones(
  index: TranscriptIndex,
  inDb: Set<number>,
  ids: TranscriptIdGen,
  records: TranscriptRecord[],
): void {
  const vanished = [...index.messages.entries()]
    .filter(([id, entry]) => !entry.tombstoned && !inDb.has(id))
    .map(([id]) => id)
    .sort((a, b) => a - b);
  if (vanished.length === 0) {
    return;
  }
  records.push({
    type: "truncate",
    reason: "reconcile",
    keepUpToMessageId: null,
    deletedMessageIds: vanished,
    ...envelopeOf(index, ids),
  });
  for (const id of vanished) {
    const entry = index.messages.get(id);
    if (entry) {
      entry.tombstoned = true;
    }
  }
}

/** 规则 6：库内未记录的行追加消息记录（重建路径即全量） */
function planMissing(
  input: PlanTranscriptSyncInput,
  index: TranscriptIndex,
  records: TranscriptRecord[],
): void {
  const rows = [...input.rows].sort((a, b) => a.id - b.id);
  for (const row of rows) {
    if (index.messages.has(row.id)) {
      continue;
    }
    const record = messageRecord(row, index, undefined, input.ids);
    records.push(record);
    index.messages.set(row.id, {
      uuid: record.uuid,
      rev: 1,
      tombstoned: false,
    });
  }
}

/** 规则 7：会话态差分（只带变化字段） */
function planSessionState(
  input: PlanTranscriptSyncInput,
  index: TranscriptIndex,
  records: TranscriptRecord[],
): void {
  const next = sessionStateOf(input.session);
  const changes: SessionStateChanges = {};
  const keys = Object.keys(next) as Array<keyof TranscriptSessionState>;
  for (const key of keys) {
    if (index.state[key] !== next[key]) {
      Object.assign(changes, { [key]: next[key] });
    }
  }
  if (Object.keys(changes).length === 0) {
    return;
  }
  const record: SessionStateRecord = {
    type: "session_state",
    changes,
    ...envelopeOf(index, input.ids),
  };
  records.push(record);
  index.state = next;
}

/** 规则 8：压缩态差分（显式路径带 trigger，对账补 reconcile） */
function planCompact(
  input: PlanTranscriptSyncInput,
  index: TranscriptIndex,
  records: TranscriptRecord[],
): void {
  const next = compactStateOf(input.session);
  if (
    next.summary === index.compact.summary &&
    next.compactedUpToId === index.compact.compactedUpToId
  ) {
    return;
  }
  const record: CompactBoundaryRecord = {
    type: "compact_boundary",
    trigger: input.compactTrigger ?? "reconcile",
    summary: next.summary,
    compactedUpToId: next.compactedUpToId,
    ...envelopeOf(index, input.ids),
  };
  records.push(record);
  index.compact = next;
}

/**
 * 追加计划（spec §4.4 八条规则）。rebuilt=true 时 records[0] 为 meta 行、
 * 其余为全量消息与状态行，调用方整文件重写。
 */
export function planTranscriptSync(
  input: PlanTranscriptSyncInput,
): TranscriptSyncPlan {
  const stale = input.index !== null && isStaleIndex(input.index, input.session);
  if (input.index === null || stale) {
    return planRebuild(input, stale);
  }
  const index = cloneIndex(input.index);
  const inDb = new Set(input.messageIds);
  const records: TranscriptRecord[] = [];
  const pendingDirty = planRerecords(
    { ...input, index },
    index,
    inDb,
    records,
  );
  planTombstones(index, inDb, input.ids, records);
  planMissing(input, index, records);
  planSessionState(input, index, records);
  planCompact(input, index, records);
  return { rebuilt: false, records, index, pendingDirty };
}

export interface ExplicitTruncateInput {
  reason: Exclude<TruncateReason, "reconcile">;
  keepUpToMessageId: number | null;
  deletedMessageIds: number[];
  ids: TranscriptIdGen;
}

/** 删尾留痕（显式路径）：墓碑只标已录且未墓碑的行；入参索引不动 */
export function planExplicitTruncate(
  index: TranscriptIndex,
  input: ExplicitTruncateInput,
): { record: TruncateRecord; index: TranscriptIndex } {
  const next = cloneIndex(index);
  const recorded = input.deletedMessageIds
    .filter((id) => {
      const entry = next.messages.get(id);
      return entry !== undefined && !entry.tombstoned;
    })
    .sort((a, b) => a - b);
  for (const id of recorded) {
    const entry = next.messages.get(id);
    if (entry) {
      entry.tombstoned = true;
    }
  }
  return {
    record: {
      type: "truncate",
      reason: input.reason,
      keepUpToMessageId: input.keepUpToMessageId,
      deletedMessageIds: recorded,
      ...envelopeOf(next, input.ids),
    },
    index: next,
  };
}
```

在 `index.ts` 追加一行：

```ts
export * from "./sync-plan";
```

- [ ] **Step 4: 运行确认通过**

Run：同 Step 2。Expected: PASS（15 例）。随后 `rtk proxy npx prettier --write packages/tianshu-core/src/session-transcript/sync-plan.ts packages/tianshu-core/src/session-transcript/sync-plan.test.ts packages/tianshu-core/src/session-transcript/index.ts`，再跑一次确认仍绿。

- [ ] **Step 5: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/session-transcript/sync-plan.ts packages/tianshu-core/src/session-transcript/sync-plan.test.ts packages/tianshu-core/src/session-transcript/index.ts
/usr/bin/git commit -m "feat(transcript): core 追加计划与索引——八条同步规则（TR-T2）"
```
---

### Task 3: core 文件层（TR-T3）

**Files:**
- Create: `packages/tianshu-core/src/session-transcript/file-store.ts`
- Modify: `packages/tianshu-core/src/session-transcript/index.ts`
- Test: `packages/tianshu-core/src/session-transcript/file-store.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `transcriptFileName`、`sessionIdOfFileName`。
- Produces: `createTranscriptFileStore(dir: string): TranscriptFileStore`

```ts
export interface TranscriptFileStore {
  readonly dir: string;
  pathOf(sessionId: number): string;
  /** 文件不存在返回 null */
  readText(sessionId: number): Promise<{ text: string; size: number } | null>;
  /** 字节数；文件不存在返回 -1 */
  sizeOf(sessionId: number): Promise<number>;
  /** 串行追加已编码的行（每行自带行尾换行）；返回追加后字节数 */
  append(sessionId: number, lines: readonly string[]): Promise<number>;
  /** 原子整写（临时文件 + rename）；返回字节数 */
  writeAll(sessionId: number, text: string): Promise<number>;
  remove(sessionId: number): Promise<boolean>;
  listSessionIds(): Promise<number[]>;
}
```

- [ ] **Step 1: 写失败测试** —— `file-store.test.ts`

```ts
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createTranscriptFileStore,
  type TranscriptFileStore,
} from "./file-store";

let dir: string;
let store: TranscriptFileStore;

beforeEach(() => {
  dir = path.join(
    mkdtempSync(path.join(os.tmpdir(), "transcript-store-")),
    "transcripts",
  );
  store = createTranscriptFileStore(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("session-transcript file-store", () => {
  it("目录懒建；append 首次创建文件并返回字节数；readText / sizeOf / pathOf 一致", async () => {
    expect(await store.sizeOf(12)).toBe(-1);
    expect(await store.readText(12)).toBeNull();
    const size = await store.append(12, ['{"a":1}\n', '{"b":2}\n']);
    expect(size).toBe(16);
    expect(await store.readText(12)).toEqual({
      text: '{"a":1}\n{"b":2}\n',
      size: 16,
    });
    expect(store.pathOf(12)).toBe(path.join(dir, "12.jsonl"));
  });

  it("POSIX 权限：目录 0700、文件 0600", async () => {
    await store.append(12, ["{}\n"]);
    if (process.platform !== "win32") {
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(store.pathOf(12)).mode & 0o777).toBe(0o600);
    }
  });

  it("追加前补齐缺失的行尾换行（崩溃残行自愈）", async () => {
    await store.append(12, ['{"a":1}\n']);
    writeFileSync(store.pathOf(12), '{"a":1}\n{"partial":');
    await store.append(12, ['{"b":2}\n']);
    expect(readFileSync(store.pathOf(12), "utf8")).toBe(
      '{"a":1}\n{"partial":\n{"b":2}\n',
    );
  });

  it("同会话并发追加不交错", async () => {
    await Promise.all(
      Array.from({ length: 50 }, (_, i) => store.append(12, [`{"i":${i}}\n`])),
    );
    const lines = readFileSync(store.pathOf(12), "utf8")
      .split("\n")
      .filter(Boolean);
    expect(lines).toHaveLength(50);
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  it("writeAll 原子替换既有内容并保持权限", async () => {
    await store.append(12, ['{"old":true}\n']);
    const size = await store.writeAll(12, '{"new":true}\n');
    expect(size).toBe(13);
    expect(await store.readText(12)).toEqual({
      text: '{"new":true}\n',
      size: 13,
    });
    if (process.platform !== "win32") {
      expect(statSync(store.pathOf(12)).mode & 0o777).toBe(0o600);
    }
  });

  it("remove 返回是否存在过；listSessionIds 只认 <n>.jsonl", async () => {
    expect(await store.remove(12)).toBe(false);
    await store.append(12, ["{}\n"]);
    await store.append(7, ["{}\n"]);
    writeFileSync(path.join(dir, "notes.txt"), "x");
    expect(await store.listSessionIds()).toEqual([7, 12]);
    expect(await store.remove(12)).toBe(true);
    expect(await store.sizeOf(12)).toBe(-1);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run：`rtk proxy npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/session-transcript/file-store.test.ts`
Expected: FAIL —— `Cannot find module './file-store'`。

- [ ] **Step 3: 实现 `file-store.ts`**

```ts
/**
 * 会话记录文件层（TR 批，spec 2026-12-19 §4.2 / §4.5）：
 * - 目录懒建（首次写入才 mkdir，0700）；文件 0600——会话内容敏感
 * - append：文件不以换行结尾时先补一个换行（崩溃残行自愈，Codex 同款）
 * - writeAll：临时文件 + rename 原子整写（新文件 / 孤儿重建）
 * - 同会话追加经 promise 尾链串行（不交错）；跨进程不加锁（单写者假设）
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import {
  appendFile,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { sessionIdOfFileName, transcriptFileName } from "./records";

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const NEWLINE = 0x0a;

export interface TranscriptFileStore {
  readonly dir: string;
  pathOf(sessionId: number): string;
  /** 文件不存在返回 null */
  readText(sessionId: number): Promise<{ text: string; size: number } | null>;
  /** 字节数；文件不存在返回 -1 */
  sizeOf(sessionId: number): Promise<number>;
  /** 串行追加已编码的行（每行自带行尾换行）；返回追加后字节数 */
  append(sessionId: number, lines: readonly string[]): Promise<number>;
  /** 原子整写（临时文件 + rename）；返回字节数 */
  writeAll(sessionId: number, text: string): Promise<number>;
  remove(sessionId: number): Promise<boolean>;
  listSessionIds(): Promise<number[]>;
}

/** 末字节非换行（残行）时返回 true；空文件返回 false */
async function lacksTrailingNewline(
  file: string,
  size: number,
): Promise<boolean> {
  if (size <= 0) {
    return false;
  }
  const handle = await open(file, "r");
  try {
    const byte = Buffer.alloc(1);
    await handle.read(byte, 0, 1, size - 1);
    return byte[0] !== NEWLINE;
  } finally {
    await handle.close();
  }
}

/** 每会话一条 promise 尾链：前序任务无论成败都接续，结算后自清 */
function createTailQueue() {
  const tails = new Map<number, Promise<unknown>>();
  const enqueue = <T>(sessionId: number, task: () => Promise<T>): Promise<T> => {
    const run = (tails.get(sessionId) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    tails.set(sessionId, tail);
    void tail.then(() => {
      if (tails.get(sessionId) === tail) {
        tails.delete(sessionId);
      }
    });
    return run;
  };
  return enqueue;
}

export function createTranscriptFileStore(dir: string): TranscriptFileStore {
  const enqueue = createTailQueue();
  const pathOf = (sessionId: number): string =>
    path.join(dir, transcriptFileName(sessionId));
  const sizeOf = async (sessionId: number): Promise<number> =>
    (await stat(pathOf(sessionId)).catch(() => null))?.size ?? -1;

  const appendUnlocked = async (
    sessionId: number,
    lines: readonly string[],
  ): Promise<number> => {
    await mkdir(dir, { recursive: true, mode: DIR_MODE });
    const file = pathOf(sessionId);
    let size = await sizeOf(sessionId);
    if (size < 0) {
      await writeFile(file, "", { mode: FILE_MODE });
      size = 0;
    }
    const prefix = (await lacksTrailingNewline(file, size)) ? "\n" : "";
    await appendFile(file, prefix + lines.join(""));
    return sizeOf(sessionId);
  };

  const writeAllUnlocked = async (
    sessionId: number,
    text: string,
  ): Promise<number> => {
    await mkdir(dir, { recursive: true, mode: DIR_MODE });
    const file = pathOf(sessionId);
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, text, { mode: FILE_MODE });
    await rename(temp, file);
    return Buffer.byteLength(text);
  };

  return {
    dir,
    pathOf,
    async readText(sessionId) {
      try {
        const text = await readFile(pathOf(sessionId), "utf8");
        return { text, size: Buffer.byteLength(text) };
      } catch {
        return null;
      }
    },
    sizeOf,
    append: (sessionId, lines) =>
      enqueue(sessionId, () => appendUnlocked(sessionId, lines)),
    writeAll: (sessionId, text) =>
      enqueue(sessionId, () => writeAllUnlocked(sessionId, text)),
    async remove(sessionId) {
      const existed = (await sizeOf(sessionId)) >= 0;
      await rm(pathOf(sessionId), { force: true });
      return existed;
    },
    async listSessionIds() {
      const names = await readdir(dir).catch(() => [] as string[]);
      return names
        .map((name) => sessionIdOfFileName(name))
        .filter((id): id is number => id !== null)
        .sort((a, b) => a - b);
    },
  };
}
```

在 `index.ts` 追加一行：`export * from "./file-store";`

- [ ] **Step 4: 运行确认通过**

Run：同 Step 2。Expected: PASS（6 例）。随后 `rtk proxy npx prettier --write packages/tianshu-core/src/session-transcript/file-store.ts packages/tianshu-core/src/session-transcript/file-store.test.ts packages/tianshu-core/src/session-transcript/index.ts`，再跑一次确认仍绿。

- [ ] **Step 5: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/session-transcript/file-store.ts packages/tianshu-core/src/session-transcript/file-store.test.ts packages/tianshu-core/src/session-transcript/index.ts
/usr/bin/git commit -m "feat(transcript): core 记录文件层——串行追加/残行自愈/原子重写（TR-T3）"
```

---

### Task 4: core 导入解析（TR-T4）

**Files:**
- Create: `packages/tianshu-core/src/session-transcript/importer.ts`
- Modify: `packages/tianshu-core/src/session-transcript/index.ts`
- Test: `packages/tianshu-core/src/session-transcript/importer.test.ts`

**Interfaces:**
- Consumes: Task 1 `parseTranscriptText`、`blocksToColumn`、`TRANSCRIPT_SCHEMA_VERSION`；Task 2 `buildTranscriptIndex`。
- Produces:

```ts
export interface ImportedMessage {
  role: MessageRecordType;
  blocks: string;
  assistantId: number | null;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
  /** 原 messageId（升序即活链序；压缩点映射键） */
  originalId: number;
}
export interface TranscriptImport {
  title: string;
  mode: string | null;
  assistantId: number | null;
  messages: ImportedMessage[];
  summary: string | null;
  /** 压缩点的原 messageId；压缩态被丢弃时 summary 与此字段均为 null */
  compactedUpToOriginalId: number | null;
}
export type TranscriptImportError =
  | "NOT_TRANSCRIPT" | "UNSUPPORTED_SCHEMA" | "CORRUPT_LINES" | "EMPTY";
export type TranscriptImportResult =
  | { ok: true; value: TranscriptImport }
  | { ok: false; error: TranscriptImportError; detail?: string };
export function parseTranscriptImport(text: string): TranscriptImportResult;
```

- [ ] **Step 1: 写失败测试** —— `importer.test.ts`

```ts
import { describe, expect, it } from "vitest";
import {
  encodeRecord,
  TRANSCRIPT_SCHEMA_VERSION,
  type CompactBoundaryRecord,
  type TranscriptRecord,
  type TruncateRecord,
} from "./records";
import { parseTranscriptImport } from "./importer";

const env = { sessionId: 12, sessionUuid: "s-1" };
const ts = "2026-12-19T00:00:00.000Z";

const meta = (schemaVersion = TRANSCRIPT_SCHEMA_VERSION): TranscriptRecord => ({
  type: "session_meta",
  uuid: "m",
  timestamp: ts,
  ...env,
  schemaVersion,
  title: "原标题",
  workspaceId: 3,
  cwd: null,
  mode: "agent",
  assistantId: 5,
  projectId: null,
  sessionCreatedAt: ts,
  appVersion: "0.0.0",
  origin: "new",
});

const message = (
  messageId: number,
  role: "user" | "assistant",
  rev?: number,
  supersedes?: string,
): TranscriptRecord => ({
  type: role,
  uuid: `u-${messageId}-${rev ?? 1}`,
  timestamp: ts,
  ...env,
  messageId,
  blocks: [{ type: "text", text: `m${messageId} r${rev ?? 1}` }],
  modelId: null,
  assistantId: null,
  error: null,
  durationMs: null,
  createdAt: ts,
  ...(rev ? { rev } : {}),
  ...(supersedes ? { supersedes } : {}),
});

describe("parseTranscriptImport", () => {
  it("活链重建：墓碑行剔除、改写取最高 rev、标题取最后 session_state", () => {
    const truncate: TruncateRecord = {
      type: "truncate",
      reason: "regenerate",
      keepUpToMessageId: 1,
      deletedMessageIds: [2],
      uuid: "t",
      timestamp: ts,
      ...env,
    };
    const records: TranscriptRecord[] = [
      meta(),
      message(1, "user"),
      message(2, "assistant"),
      truncate,
      message(3, "assistant"),
      message(1, "user", 2, "u-1-1"),
      {
        type: "session_state",
        changes: { title: "新标题" },
        uuid: "x",
        timestamp: ts,
        ...env,
      },
    ];
    const result = parseTranscriptImport(records.map(encodeRecord).join(""));
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.title).toBe("新标题");
    expect(result.value.mode).toBe("agent");
    expect(result.value.assistantId).toBe(5);
    expect(
      result.value.messages.map((m) => [
        m.originalId,
        m.role,
        JSON.parse(m.blocks)[0].text,
      ]),
    ).toEqual([
      [1, "user", "m1 r2"],
      [3, "assistant", "m3 r1"],
    ]);
    expect(result.value.summary).toBeNull();
  });

  it("压缩态：压缩点是活链成员才恢复，否则丢弃", () => {
    const withBoundary = (compactedUpToId: number): string => {
      const boundary: CompactBoundaryRecord = {
        type: "compact_boundary",
        trigger: "manual",
        summary: "摘要",
        compactedUpToId,
        uuid: "c",
        timestamp: ts,
        ...env,
      };
      const records: TranscriptRecord[] = [
        meta(),
        message(1, "user"),
        message(2, "assistant"),
        boundary,
      ];
      return records.map(encodeRecord).join("");
    };
    expect(parseTranscriptImport(withBoundary(2))).toMatchObject({
      ok: true,
      value: { summary: "摘要", compactedUpToOriginalId: 2 },
    });
    expect(parseTranscriptImport(withBoundary(99))).toMatchObject({
      ok: true,
      value: { summary: null, compactedUpToOriginalId: null },
    });
  });

  it("首行非 session_meta → NOT_TRANSCRIPT；版本不符 → UNSUPPORTED_SCHEMA", () => {
    expect(parseTranscriptImport(encodeRecord(message(1, "user")))).toEqual({
      ok: false,
      error: "NOT_TRANSCRIPT",
    });
    expect(parseTranscriptImport(encodeRecord(meta(2)))).toEqual({
      ok: false,
      error: "UNSUPPORTED_SCHEMA",
    });
  });

  it("坏行 → CORRUPT_LINES 并带行号；无活链消息 → EMPTY", () => {
    expect(parseTranscriptImport(encodeRecord(meta()) + "{oops}\n")).toEqual({
      ok: false,
      error: "CORRUPT_LINES",
      detail: "2",
    });
    expect(parseTranscriptImport(encodeRecord(meta()))).toEqual({
      ok: false,
      error: "EMPTY",
    });
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run：`rtk proxy npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/session-transcript/importer.test.ts`
Expected: FAIL —— `Cannot find module './importer'`。

- [ ] **Step 3: 实现 `importer.ts`**

```ts
/**
 * 会话记录导入解析（TR 批，spec 2026-12-19 §4.6 裁定 A7）——纯函数：
 * 记录文本 → 活链重建结果。只认 Tianshu 记录格式 v1；外来格式转换器不在
 * 本模块（非目标）。错误四态：首行非 meta / 版本不符 / 有坏行 / 无活链消息。
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import {
  TRANSCRIPT_SCHEMA_VERSION,
  blocksToColumn,
  isMessageRecordType,
  parseTranscriptText,
  type CompactBoundaryRecord,
  type MessageRecordType,
  type MessageTranscriptRecord,
  type SessionMetaRecord,
} from "./records";
import { buildTranscriptIndex, type TranscriptIndex } from "./sync-plan";

export interface ImportedMessage {
  role: MessageRecordType;
  blocks: string;
  assistantId: number | null;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
  /** 原 messageId（升序即活链序；压缩点映射键） */
  originalId: number;
}

export interface TranscriptImport {
  title: string;
  mode: string | null;
  assistantId: number | null;
  messages: ImportedMessage[];
  summary: string | null;
  /** 压缩点的原 messageId；压缩态被丢弃时 summary 与此字段均为 null */
  compactedUpToOriginalId: number | null;
}

export type TranscriptImportError =
  | "NOT_TRANSCRIPT"
  | "UNSUPPORTED_SCHEMA"
  | "CORRUPT_LINES"
  | "EMPTY";

export type TranscriptImportResult =
  | { ok: true; value: TranscriptImport }
  | { ok: false; error: TranscriptImportError; detail?: string };

type ParsedRecords = ReturnType<typeof parseTranscriptText>["records"];

function toImported(record: MessageTranscriptRecord): ImportedMessage {
  return {
    role: record.type,
    blocks: blocksToColumn(record),
    assistantId: record.assistantId,
    error: record.error,
    durationMs: record.durationMs,
    createdAt: record.createdAt,
    originalId: record.messageId,
  };
}

/** 活链 = 索引里未墓碑且为最新 rev 的消息记录，按原 messageId 升序 */
function activeMessages(
  records: ParsedRecords,
  index: TranscriptIndex,
): MessageTranscriptRecord[] {
  return records
    .filter((record): record is MessageTranscriptRecord =>
      isMessageRecordType(record.type),
    )
    .filter((record) => {
      const entry = index.messages.get(record.messageId);
      return (
        entry !== undefined &&
        !entry.tombstoned &&
        entry.uuid === record.uuid
      );
    })
    .sort((a, b) => a.messageId - b.messageId);
}

/** 末条压缩边界：压缩点仍是活链成员才恢复压缩态 */
function compactStateOfImport(
  records: ParsedRecords,
  messages: MessageTranscriptRecord[],
): Pick<TranscriptImport, "summary" | "compactedUpToOriginalId"> {
  const boundaries = records.filter(
    (record): record is CompactBoundaryRecord => record.type === "compact_boundary",
  );
  const last = boundaries[boundaries.length - 1];
  const point = last?.compactedUpToId ?? null;
  const alive =
    point !== null && messages.some((record) => record.messageId === point);
  return {
    summary: alive ? (last?.summary ?? null) : null,
    compactedUpToOriginalId: alive ? point : null,
  };
}

function reject(
  error: TranscriptImportError,
  detail?: string,
): TranscriptImportResult {
  return detail === undefined ? { ok: false, error } : { ok: false, error, detail };
}

export function parseTranscriptImport(text: string): TranscriptImportResult {
  const { records, skipped } = parseTranscriptText(text);
  const first = records[0];
  if (!first || first.type !== "session_meta") {
    return reject("NOT_TRANSCRIPT");
  }
  if ((first as SessionMetaRecord).schemaVersion !== TRANSCRIPT_SCHEMA_VERSION) {
    return reject("UNSUPPORTED_SCHEMA");
  }
  if (skipped.length > 0) {
    return reject(
      "CORRUPT_LINES",
      skipped.map((skip) => skip.line).join(","),
    );
  }
  const index = buildTranscriptIndex(records);
  if (!index) {
    return reject("NOT_TRANSCRIPT");
  }
  const messages = activeMessages(records, index);
  if (messages.length === 0) {
    return reject("EMPTY");
  }
  return {
    ok: true,
    value: {
      title: index.state.title,
      mode: index.state.mode,
      assistantId: index.state.assistantId,
      messages: messages.map(toImported),
      ...compactStateOfImport(records, messages),
    },
  };
}
```

在 `index.ts` 追加一行：`export * from "./importer";`

- [ ] **Step 4: 运行确认通过**

Run：同 Step 2。Expected: PASS（4 例）。随后 `rtk proxy npx prettier --write packages/tianshu-core/src/session-transcript/importer.ts packages/tianshu-core/src/session-transcript/importer.test.ts packages/tianshu-core/src/session-transcript/index.ts`，再跑一次确认仍绿。

- [ ] **Step 5: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/session-transcript/importer.ts packages/tianshu-core/src/session-transcript/importer.test.ts packages/tianshu-core/src/session-transcript/index.ts
/usr/bin/git commit -m "feat(transcript): core 导入解析——活链重建与四态错误（TR-T4）"
```
---

### Task 5: core 投影器（TR-T5）

**Files:**
- Create: `packages/tianshu-core/src/session-transcript/projector.ts`
- Modify: `packages/tianshu-core/src/session-transcript/index.ts`
- Test: `packages/tianshu-core/src/session-transcript/projector.test.ts`

**Interfaces:**
- Consumes: Task 1–4 全部。
- Produces:

```ts
export const TRANSCRIPT_SESSION_SELECT = { id: true, title: true, workspaceId: true, projectId: true, mode: true, assistantId: true, pinnedAt: true, archivedAt: true, createdAt: true, summary: true, compactedUpToId: true } as const;

/** 投影器的库访问面（宿主把 Prisma 委托按形传入；两端共用同一实现） */
export interface TranscriptDb {
  session: {
    findUnique(args: { where: { id: number }; select: typeof TRANSCRIPT_SESSION_SELECT }): Promise<unknown>;
    findMany(args: { where: { id: { in: number[] } }; select: { id: true } }): Promise<unknown>;
  };
  message: {
    findMany(args: { where: { sessionId: number; id: { in: number[] } }; orderBy: { id: "asc" } }): Promise<unknown>;
    findIds(args: { where: { sessionId: number } }): Promise<unknown>;
  };
}

export interface TranscriptProjectorDeps {
  db: TranscriptDb;
  /** 记录目录（绝对路径） */
  dir: string;
  appVersion: () => string;
  /** 记录开关（宿主读设置项） */
  isEnabled: () => Promise<boolean>;
  /** 会话工作空间绑定目录（meta.cwd；仅重建文件时取用） */
  sessionCwd: (workspaceId: number | null) => Promise<string | null>;
  warn?: (message: string, error: unknown) => void;
  /** 时钟注入（测试确定性）；缺省系统时钟 */
  now?: () => Date;
}

export type CompactRecordTrigger = Exclude<CompactTrigger, "reconcile">;
export type TruncateRecordReason = Exclude<TruncateReason, "reconcile">;

export interface SyncOptions {
  compactTrigger?: CompactTrigger;
  origin?: TranscriptOrigin;
}

export interface TruncateInput {
  reason: TruncateRecordReason;
  keepUpToMessageId: number | null;
  deletedMessageIds: readonly number[];
  /** 同一次操作里被就地改写的库行（编辑重发）：以 rev+1 重录 */
  rewrittenMessageId?: number;
  /** 同一次操作里压缩态被清（删尾清摘要） */
  compactTrigger?: CompactRecordTrigger;
}

export class SessionTranscriptProjector implements TranscriptTurnHooks {
  constructor(deps: TranscriptProjectorDeps);
  pathOf(sessionId: number): string;
  /** 幂等同步（文件不在则建）；返回记录文件绝对路径，关闭 / 会话不存在 / 失败返回 null */
  sync(sessionId: number, opts?: SyncOptions): Promise<string | null>;
  /** 文件已在才追加（消息落库触发点） */
  touch(sessionId: number): Promise<void>;
  recordTruncate(sessionId: number, input: TruncateInput): Promise<void>;
  /** 追加型事件（成员派发 / hook 运行） */
  appendEvent(sessionId: number, event: TranscriptEventInput): Promise<void>;
  turnStart(sessionId: number, input: TranscriptTurnStartInput): Promise<void>;
  turnEnd(sessionId: number, input: TranscriptTurnEndInput & { turnKey: string }): Promise<void>;
  /** 编排器收尾面之外的异常逃逸：未收尾回合补记 interrupted */
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void>;
  remove(sessionIds: readonly number[]): Promise<void>;
  /** 删除库里已不存在的会话的记录文件；返回删除数 */
  sweepOrphans(): Promise<number>;
}
```

- [ ] **Step 1: 写失败测试** —— `projector.test.ts`

```ts
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  parseTranscriptText,
  type TranscriptMessageRow,
  type TranscriptSessionRow,
} from "./sync-plan";
import {
  SessionTranscriptProjector,
  type TranscriptDb,
} from "./projector";

const NOW = new Date("2026-12-19T00:00:00.000Z");
const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");

type StoredMessage = TranscriptMessageRow & { sessionId: number };

/** 内存库：会话行 + 消息行；委托按 where 语义过滤（select 不裁列） */
function makeDb() {
  const state = {
    sessions: [] as TranscriptSessionRow[],
    messages: [] as StoredMessage[],
  };
  const db: TranscriptDb = {
    session: {
      findUnique: vi.fn(
        async ({ where }: { where: { id: number } }) =>
          state.sessions.find((s) => s.id === where.id) ?? null,
      ),
      findMany: vi.fn(
        async ({ where }: { where: { id: { in: number[] } } }) =>
          state.sessions
            .filter((s) => where.id.in.includes(s.id))
            .map((s) => ({ id: s.id })),
      ),
    },
    message: {
      findIds: vi.fn(async ({ where }: { where: { sessionId: number } }) =>
        state.messages
          .filter((m) => m.sessionId === where.sessionId)
          .sort((a, b) => a.id - b.id)
          .map((m) => ({ id: m.id })),
      ),
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { sessionId: number; id: { in: number[] } };
        }) =>
          state.messages
            .filter(
              (m) =>
                m.sessionId === where.sessionId && where.id.in.includes(m.id),
            )
            .sort((a, b) => a.id - b.id),
      ),
    },
  };
  return { state, db };
}

const sessionRow = (
  overrides: Partial<TranscriptSessionRow> = {},
): TranscriptSessionRow => ({
  id: 12,
  title: "新会话",
  workspaceId: 3,
  projectId: null,
  mode: null,
  assistantId: null,
  pinnedAt: null,
  archivedAt: null,
  createdAt: CREATED_AT,
  summary: null,
  compactedUpToId: null,
  ...overrides,
});

const messageRow = (
  id: number,
  role: "user" | "assistant" = "user",
): StoredMessage => ({
  sessionId: 12,
  id,
  role,
  blocks: JSON.stringify([{ type: "text", text: `m${id}` }]),
  modelId: null,
  assistantId: null,
  error: null,
  durationMs: null,
  createdAt: CREATED_AT,
});

let dir: string;
let warn: Mock;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "transcript-projector-"));
  warn = vi.fn();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function makeProjector(db: TranscriptDb, enabled = true) {
  return new SessionTranscriptProjector({
    db,
    dir,
    appVersion: () => "0.0.0-test",
    isEnabled: async () => enabled,
    sessionCwd: async () => "/w",
    warn,
    now: () => NOW,
  });
}

const fileOf = (sessionId: number) => path.join(dir, `${sessionId}.jsonl`);

const types = (sessionId: number) =>
  parseTranscriptText(readFileSync(fileOf(sessionId), "utf8")).records.map(
    (record) => record.type,
  );

describe("SessionTranscriptProjector", () => {
  it("首次同步建文件：meta + 全量消息；二次同步幂等且路径稳定", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1), messageRow(2, "assistant"));
    const projector = makeProjector(db);
    const file = await projector.sync(12);
    expect(file).toBe(fileOf(12));
    expect(types(12)).toEqual(["session_meta", "user", "assistant"]);
    expect(await projector.sync(12)).toBe(file);
    expect(types(12)).toEqual(["session_meta", "user", "assistant"]);
  });

  it("touch：文件不在不建；文件已在只追加新行", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.touch(12);
    expect(existsSync(fileOf(12))).toBe(false);
    await projector.sync(12);
    state.messages.push(messageRow(2, "assistant"));
    await projector.touch(12);
    expect(types(12)).toEqual(["session_meta", "user", "assistant"]);
  });

  it("recordTruncate：显式墓碑留痕；带改写则该行以 rev 2 重录", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1), messageRow(2, "assistant"));
    const projector = makeProjector(db);
    await projector.sync(12);
    state.messages[0] = {
      ...messageRow(1),
      blocks: '[{"type":"text","text":"改过"}]',
    };
    state.messages.pop();
    await projector.recordTruncate(12, {
      reason: "editAndResend",
      keepUpToMessageId: 1,
      deletedMessageIds: [2],
      rewrittenMessageId: 1,
    });
    expect(types(12)).toEqual([
      "session_meta",
      "user",
      "assistant",
      "truncate",
      "user",
    ]);
    const records = parseTranscriptText(readFileSync(fileOf(12), "utf8")).records;
    expect(records[3]).toMatchObject({
      type: "truncate",
      reason: "editAndResend",
      keepUpToMessageId: 1,
      deletedMessageIds: [2],
    });
    expect(records[4]).toMatchObject({ messageId: 1, rev: 2 });
  });

  it("压缩态变更经 compactTrigger 落 compact_boundary", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    state.sessions[0] = sessionRow({ summary: "摘要", compactedUpToId: 1 });
    await projector.sync(12, { compactTrigger: "manual" });
    expect(types(12)).toEqual(["session_meta", "user", "compact_boundary"]);
  });

  it("开关关闭 → sync / touch 返回空且不建文件", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db, false);
    expect(await projector.sync(12)).toBeNull();
    await projector.touch(12);
    expect(existsSync(fileOf(12))).toBe(false);
  });

  it("孤儿重建：库行 createdAt 变化 → 整文件重写", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    const before = readFileSync(fileOf(12), "utf8").split("\n")[0];
    state.sessions[0] = sessionRow({
      createdAt: new Date("2026-12-09T00:00:00.000Z"),
    });
    await projector.sync(12);
    expect(readFileSync(fileOf(12), "utf8").split("\n")[0]).not.toBe(before);
    expect(types(12)).toEqual(["session_meta", "user"]);
  });

  it("appendEvent：先同步再追加，事件行带信封", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.appendEvent(12, {
      type: "turn_start",
      turnKey: "t1",
      kind: "send",
      resumed: false,
    });
    await projector.appendEvent(12, {
      type: "turn_end",
      turnKey: "t1",
      status: "completed",
      durationMs: 5,
      usage: { input: 10, output: 2 },
    });
    const records = parseTranscriptText(readFileSync(fileOf(12), "utf8")).records;
    expect(records.map((record) => record.type)).toEqual([
      "session_meta",
      "user",
      "turn_start",
      "turn_end",
    ]);
    expect(records[2]).toMatchObject({
      sessionId: 12,
      uuid: expect.any(String),
      sessionUuid: expect.any(String),
    });
  });

  it("turnStart / turnEnd 配对；预检段抛错经 turnInterrupted 补 interrupted", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    const projector = makeProjector(db);
    await projector.turnStart(12, { turnKey: "t1", kind: "send", resumed: false });
    await projector.turnEnd(12, { turnKey: "t1", status: "completed", durationMs: 5 });
    await projector.turnStart(12, {
      turnKey: "t2",
      kind: "regenerate",
      resumed: false,
    });
    await projector.turnInterrupted(12, "NO_MODEL");
    await projector.turnInterrupted(12, "无未收尾回合时应无操作");
    const records = parseTranscriptText(readFileSync(fileOf(12), "utf8")).records;
    expect(
      records.map((record) => [
        record.type,
        (record as { turnKey?: string }).turnKey,
        (record as { status?: string }).status,
      ]),
    ).toEqual([
      ["session_meta", undefined, undefined],
      ["turn_start", "t1", undefined],
      ["turn_end", "t1", "completed"],
      ["turn_start", "t2", undefined],
      ["turn_end", "t2", "interrupted"],
    ]);
  });

  it("remove 删文件并清索引（其后同步全量重建）；sweepOrphans 删库里已无的会话文件", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    writeFileSync(fileOf(99), "");
    expect(await projector.sweepOrphans()).toBe(1);
    expect(existsSync(fileOf(99))).toBe(false);
    expect(existsSync(fileOf(12))).toBe(true);
    await projector.remove([12]);
    expect(existsSync(fileOf(12))).toBe(false);
    await projector.sync(12);
    expect(types(12)).toEqual(["session_meta", "user"]);
  });

  it("外部改动探测：文件被截短后重扫重建索引", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    const metaLine = readFileSync(fileOf(12), "utf8").split("\n")[0];
    writeFileSync(fileOf(12), `${metaLine}\n`);
    state.messages.push(messageRow(2, "assistant"));
    await projector.sync(12);
    expect(types(12)).toEqual(["session_meta", "user", "assistant"]);
  });

  it("库读失败 → 返回 null、不抛、告警一次（按会话限频）", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    const projector = makeProjector(db);
    const findUnique = db.session.findUnique as Mock;
    findUnique.mockRejectedValueOnce(new Error("boom"));
    expect(await projector.sync(12)).toBeNull();
    findUnique.mockRejectedValueOnce(new Error("boom"));
    expect(await projector.sync(12)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run：`rtk proxy npx vitest run --config vitest.packages.config.ts packages/tianshu-core/src/session-transcript/projector.test.ts`
Expected: FAIL —— `Cannot find module './projector'`。

- [ ] **Step 3: 实现 `projector.ts`**

```ts
/**
 * 会话记录投影器（TR 批，spec 2026-12-19 §4.4 / §4.5）——宿主无关：
 * 「库为真源 + append-only 投影 + 留痕」的单份实现，桌面与无头端共用。
 * - sync：幂等（索引缓存 + 库快照 → 追加计划 → 串行落盘）；touch 仅文件
 *   已在才追加（自动化会话与存量会话不主动建文件）
 * - 每会话一条 promise 尾链串行（同步 / 事件 / 删除不交错）
 * - 索引只存 messageId 与标量，LRU 上限 200 个会话；文件大小变化即重扫
 * - 全部公有方法永不拒绝：失败吞错并按会话限频告警
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import { randomUUID } from "node:crypto";
import {
  createTranscriptFileStore,
  type TranscriptFileStore,
} from "./file-store";
import {
  buildTranscriptIndex,
  isStaleIndex,
  planExplicitTruncate,
  planTranscriptSync,
  toIso,
  type TranscriptIdGen,
  type TranscriptIndex,
  type TranscriptMessageRow,
  type TranscriptSessionRow,
  type TranscriptSyncPlan,
} from "./sync-plan";
import {
  encodeRecord,
  parseTranscriptText,
  type CompactTrigger,
  type TranscriptEventInput,
  type TranscriptOrigin,
  type TranscriptRecord,
  type TranscriptTurnEndInput,
  type TranscriptTurnHooks,
  type TranscriptTurnStartInput,
  type TruncateReason,
} from "./records";

export const TRANSCRIPT_SESSION_SELECT = {
  id: true,
  title: true,
  workspaceId: true,
  projectId: true,
  mode: true,
  assistantId: true,
  pinnedAt: true,
  archivedAt: true,
  createdAt: true,
  summary: true,
  compactedUpToId: true,
} as const;

/** 投影器的库访问面（宿主把 Prisma 委托按形传入；两端共用同一实现） */
export interface TranscriptDb {
  session: {
    findUnique(args: {
      where: { id: number };
      select: typeof TRANSCRIPT_SESSION_SELECT;
    }): Promise<unknown>;
    findMany(args: {
      where: { id: { in: number[] } };
      select: { id: true };
    }): Promise<unknown>;
  };
  message: {
    findMany(args: {
      where: { sessionId: number; id: { in: number[] } };
      orderBy: { id: "asc" };
    }): Promise<unknown>;
    findIds(args: { where: { sessionId: number } }): Promise<unknown>;
  };
}

export interface TranscriptProjectorDeps {
  db: TranscriptDb;
  /** 记录目录（绝对路径） */
  dir: string;
  appVersion: () => string;
  /** 记录开关（宿主读设置项） */
  isEnabled: () => Promise<boolean>;
  /** 会话工作空间绑定目录（meta.cwd；仅重建文件时取用） */
  sessionCwd: (workspaceId: number | null) => Promise<string | null>;
  warn?: (message: string, error: unknown) => void;
  /** 时钟注入（测试确定性）；缺省系统时钟 */
  now?: () => Date;
}

export type CompactRecordTrigger = Exclude<CompactTrigger, "reconcile">;
export type TruncateRecordReason = Exclude<TruncateReason, "reconcile">;

export interface SyncOptions {
  compactTrigger?: CompactTrigger;
  origin?: TranscriptOrigin;
}

export interface TruncateInput {
  reason: TruncateRecordReason;
  keepUpToMessageId: number | null;
  deletedMessageIds: readonly number[];
  /** 同一次操作里被就地改写的库行（编辑重发）：以 rev+1 重录 */
  rewrittenMessageId?: number;
  /** 同一次操作里压缩态被清（删尾清摘要） */
  compactTrigger?: CompactRecordTrigger;
}

const MAX_TRACKED_SESSIONS = 200;
const WARN_INTERVAL_MS = 60_000;
const SWEEP_CHUNK = 500;
const TEXT_LIMIT = 2000;

interface OpenTurn {
  turnKey: string;
  startedAt: number;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** 库行归一（替身库 / 部分列缺席时安全降级） */
function asSessionRow(row: unknown): TranscriptSessionRow | null {
  if (typeof row !== "object" || row === null) {
    return null;
  }
  const record = row as Record<string, unknown>;
  if (typeof record.id !== "number") {
    return null;
  }
  return {
    id: record.id,
    title: stringOrNull(record.title) ?? "",
    workspaceId: numberOrNull(record.workspaceId),
    projectId: numberOrNull(record.projectId),
    mode: stringOrNull(record.mode),
    assistantId: numberOrNull(record.assistantId),
    pinnedAt: (record.pinnedAt ?? null) as Date | string | null,
    archivedAt: (record.archivedAt ?? null) as Date | string | null,
    createdAt: (record.createdAt ?? new Date(0)) as Date | string,
    summary: stringOrNull(record.summary),
    compactedUpToId: numberOrNull(record.compactedUpToId),
  };
}

function asMessageRow(row: unknown): TranscriptMessageRow | null {
  if (typeof row !== "object" || row === null) {
    return null;
  }
  const record = row as Record<string, unknown>;
  if (typeof record.id !== "number" || typeof record.blocks !== "string") {
    return null;
  }
  return {
    id: record.id,
    role: stringOrNull(record.role) ?? "system",
    blocks: record.blocks,
    modelId: numberOrNull(record.modelId),
    assistantId: numberOrNull(record.assistantId),
    error: stringOrNull(record.error),
    durationMs: numberOrNull(record.durationMs),
    createdAt: (record.createdAt ?? new Date(0)) as Date | string,
  };
}

export class SessionTranscriptProjector implements TranscriptTurnHooks {
  private readonly deps: TranscriptProjectorDeps;
  private readonly store: TranscriptFileStore;
  private readonly clock: () => Date;
  private readonly indices = new Map<number, TranscriptIndex>();
  private readonly dirty = new Map<number, Set<number>>();
  private readonly tails = new Map<number, Promise<unknown>>();
  private readonly warnAt = new Map<number, number>();
  private readonly openTurns = new Map<number, OpenTurn>();

  constructor(deps: TranscriptProjectorDeps) {
    this.deps = deps;
    this.store = createTranscriptFileStore(deps.dir);
    this.clock = deps.now ?? (() => new Date());
  }

  pathOf(sessionId: number): string {
    return this.store.pathOf(sessionId);
  }

  /** 幂等同步（文件不在则建）；返回记录文件绝对路径，关闭 / 会话不存在 / 失败返回 null */
  sync(sessionId: number, opts: SyncOptions = {}): Promise<string | null> {
    return this.enqueue(sessionId, () => this.syncUnlocked(sessionId, opts));
  }

  /** 文件已在才追加（消息落库触发点：自动化会话与存量会话不主动建文件） */
  touch(sessionId: number): Promise<void> {
    return this.enqueue(sessionId, async () => {
      if (!(await this.enabled())) {
        return;
      }
      const cached = this.indices.get(sessionId);
      const size = await this.store.sizeOf(sessionId).catch(() => -1);
      if (!cached && size < 0) {
        return;
      }
      await this.syncUnlocked(sessionId, {});
    });
  }

  recordTruncate(sessionId: number, input: TruncateInput): Promise<void> {
    return this.enqueue(sessionId, () =>
      this.truncateUnlocked(sessionId, input),
    );
  }

  /** 追加型事件（成员派发 / hook 运行）：先同步再追加，保证文件与信封在位 */
  appendEvent(sessionId: number, event: TranscriptEventInput): Promise<void> {
    return this.enqueue(sessionId, () =>
      this.appendEventUnlocked(sessionId, event),
    );
  }

  /** 回合起点：await 同步后追加 turn_start，并登记为该会话的未收尾回合 */
  turnStart(
    sessionId: number,
    input: TranscriptTurnStartInput,
  ): Promise<void> {
    return this.enqueue(sessionId, async () => {
      this.openTurns.set(sessionId, {
        turnKey: input.turnKey,
        startedAt: this.clock().getTime(),
      });
      await this.appendEventUnlocked(sessionId, {
        ...input,
        type: "turn_start",
      });
    });
  }

  turnEnd(
    sessionId: number,
    input: TranscriptTurnEndInput & { turnKey: string },
  ): Promise<void> {
    return this.enqueue(sessionId, async () => {
      this.openTurns.delete(sessionId);
      await this.appendEventUnlocked(sessionId, {
        ...input,
        type: "turn_end",
      });
    });
  }

  /** 编排器收尾面之外的异常逃逸（预检段抛错）：未收尾回合补记 interrupted */
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void> {
    return this.enqueue(sessionId, async () => {
      const open = this.openTurns.get(sessionId);
      if (!open) {
        return;
      }
      this.openTurns.delete(sessionId);
      await this.appendEventUnlocked(sessionId, {
        type: "turn_end",
        turnKey: open.turnKey,
        status: "interrupted",
        durationMs: this.clock().getTime() - open.startedAt,
        ...(errorMessage
          ? { errorMessage: errorMessage.slice(0, TEXT_LIMIT) }
          : {}),
      });
    });
  }

  /** 删会话即删文件并弃索引（best-effort） */
  async remove(sessionIds: readonly number[]): Promise<void> {
    for (const sessionId of sessionIds) {
      this.indices.delete(sessionId);
      this.dirty.delete(sessionId);
      this.openTurns.delete(sessionId);
      try {
        await this.store.remove(sessionId);
      } catch (error) {
        this.warn(sessionId, "会话记录文件删除失败", error);
      }
    }
  }

  /** 删除库里已不存在的会话的记录文件；返回删除数 */
  async sweepOrphans(): Promise<number> {
    try {
      const ids = await this.store.listSessionIds();
      let removed = 0;
      for (let i = 0; i < ids.length; i += SWEEP_CHUNK) {
        removed += await this.sweepChunk(ids.slice(i, i + SWEEP_CHUNK));
      }
      return removed;
    } catch (error) {
      this.warn(0, "会话记录孤儿清扫失败", error);
      return 0;
    }
  }

  private async sweepChunk(ids: number[]): Promise<number> {
    const rows = (await this.deps.db.session.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    })) as Array<{ id?: unknown }>;
    const alive = new Set(
      rows.map((row) => row?.id).filter((id): id is number => typeof id === "number"),
    );
    const orphans = ids.filter((id) => !alive.has(id));
    await this.remove(orphans);
    return orphans.length;
  }

  private async enabled(): Promise<boolean> {
    return this.deps.isEnabled().catch(() => false);
  }

  private idGen(): TranscriptIdGen {
    return { uuid: randomUUID, now: () => this.clock().toISOString() };
  }

  private envelopeOf(index: TranscriptIndex) {
    return {
      uuid: randomUUID(),
      timestamp: this.clock().toISOString(),
      sessionId: index.sessionId,
      sessionUuid: index.sessionUuid,
    };
  }

  /** 每会话一条尾链：前序任务无论成败都接续，结算后自清 */
  private enqueue<T>(sessionId: number, task: () => Promise<T>): Promise<T> {
    const run = (this.tails.get(sessionId) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    this.tails.set(sessionId, tail);
    void tail.then(() => {
      if (this.tails.get(sessionId) === tail) {
        this.tails.delete(sessionId);
      }
    });
    return run;
  }

  /** 按会话限频告警（60 秒一次） */
  private warn(sessionId: number, message: string, error: unknown): void {
    const now = this.clock().getTime();
    if (now - (this.warnAt.get(sessionId) ?? 0) < WARN_INTERVAL_MS) {
      return;
    }
    this.warnAt.set(sessionId, now);
    this.deps.warn?.(`[transcript] session ${sessionId} ${message}`, error);
  }

  private dirtyFor(sessionId: number): Set<number> {
    let set = this.dirty.get(sessionId);
    if (!set) {
      set = new Set<number>();
      this.dirty.set(sessionId, set);
    }
    return set;
  }

  /** 索引入缓存（LRU：重插即置顶，超上限淘汰最旧） */
  private track(sessionId: number, index: TranscriptIndex): void {
    this.indices.delete(sessionId);
    this.indices.set(sessionId, index);
    while (this.indices.size > MAX_TRACKED_SESSIONS) {
      const oldest = this.indices.keys().next();
      if (oldest.done) {
        break;
      }
      this.indices.delete(oldest.value);
      this.dirty.delete(oldest.value);
    }
  }

  /** 取索引：命中缓存且文件大小未变即用；否则扫文件重建（无文件 → null） */
  private async loadIndex(sessionId: number): Promise<TranscriptIndex | null> {
    const size = await this.store.sizeOf(sessionId);
    const cached = this.indices.get(sessionId);
    if (cached && cached.byteSize === size) {
      this.track(sessionId, cached);
      return cached;
    }
    if (size < 0) {
      this.indices.delete(sessionId);
      return null;
    }
    const text = await this.store.readText(sessionId);
    const index = text
      ? buildTranscriptIndex(parseTranscriptText(text.text).records, text.size)
      : null;
    if (index) {
      this.track(sessionId, index);
    } else {
      this.indices.delete(sessionId);
    }
    return index;
  }

  private async loadMessageIds(sessionId: number): Promise<number[]> {
    const rows = (await this.deps.db.message.findIds({
      where: { sessionId },
    })) as Array<{ id?: unknown }>;
    return rows
      .map((row) => row?.id)
      .filter((id): id is number => typeof id === "number");
  }

  /** 需（重）录的全行：重建时全量，否则仅未录 / dirty / 已墓碑仍在库三类 */
  private async loadRows(
    sessionId: number,
    messageIds: number[],
    index: TranscriptIndex | null,
    dirty: Set<number> | undefined,
    session: TranscriptSessionRow,
  ): Promise<TranscriptMessageRow[]> {
    const full = index === null || isStaleIndex(index, session);
    const wanted = full
      ? messageIds
      : messageIds.filter((id) => {
          const entry = index.messages.get(id);
          return (
            entry === undefined ||
            entry.tombstoned ||
            dirty?.has(id) === true
          );
        });
    if (wanted.length === 0) {
      return [];
    }
    const rows = (await this.deps.db.message.findMany({
      where: { sessionId, id: { in: wanted } },
      orderBy: { id: "asc" },
    })) as unknown[];
    return rows.map(asMessageRow).filter((row): row is TranscriptMessageRow => row !== null);
  }

  private async buildPlan(
    sessionId: number,
    session: TranscriptSessionRow,
    opts: SyncOptions,
  ): Promise<TranscriptSyncPlan> {
    const index = await this.loadIndex(sessionId);
    const messageIds = await this.loadMessageIds(sessionId);
    const dirty = this.dirty.get(sessionId);
    const rows = await this.loadRows(sessionId, messageIds, index, dirty, session);
    const rebuilding = index === null || isStaleIndex(index, session);
    return planTranscriptSync({
      index,
      session,
      cwd: rebuilding ? await this.deps.sessionCwd(session.workspaceId) : null,
      messageIds,
      rows,
      dirtyIds: dirty ? [...dirty] : [],
      ids: this.idGen(),
      appVersion: this.deps.appVersion(),
      compactTrigger: opts.compactTrigger,
      origin: opts.origin,
    });
  }

  /** 落盘并提交索引——写成功才更新内存态（写失败下次同步自愈） */
  private async commitPlan(
    sessionId: number,
    plan: TranscriptSyncPlan,
  ): Promise<void> {
    let size = plan.index.byteSize;
    if (plan.records.length > 0) {
      const lines = plan.records.map(encodeRecord).join("");
      size = plan.rebuilt
        ? await this.store.writeAll(sessionId, lines)
        : await this.store.append(sessionId, [lines]);
    }
    plan.index.byteSize = size;
    this.track(sessionId, plan.index);
    this.dirty.delete(sessionId);
    for (const id of plan.pendingDirty) {
      this.dirtyFor(sessionId).add(id);
    }
  }

  private async syncUnlocked(
    sessionId: number,
    opts: SyncOptions,
  ): Promise<string | null> {
    try {
      if (!(await this.enabled())) {
        return null;
      }
      const session = asSessionRow(
        await this.deps.db.session.findUnique({
          where: { id: sessionId },
          select: TRANSCRIPT_SESSION_SELECT,
        }),
      );
      if (!session) {
        return null;
      }
      await this.commitPlan(
        sessionId,
        await this.buildPlan(sessionId, session, opts),
      );
      return this.store.pathOf(sessionId);
    } catch (error) {
      this.warn(sessionId, "会话记录同步失败", error);
      return null;
    }
  }

  /** 先落显式墓碑行（写成功才提交索引）：其后的同步不再对这些行做对账 */
  private async writeTombstones(
    sessionId: number,
    index: TranscriptIndex,
    input: TruncateInput,
  ): Promise<void> {
    const plan = planExplicitTruncate(index, {
      reason: input.reason,
      keepUpToMessageId: input.keepUpToMessageId,
      deletedMessageIds: input.deletedMessageIds,
      ids: this.idGen(),
    });
    if (plan.record.deletedMessageIds.length === 0) {
      return;
    }
    try {
      plan.index.byteSize = await this.store.append(sessionId, [
        encodeRecord(plan.record),
      ]);
      this.track(sessionId, plan.index);
    } catch (error) {
      this.warn(sessionId, "删尾墓碑写入失败", error);
    }
  }

  private async truncateUnlocked(
    sessionId: number,
    input: TruncateInput,
  ): Promise<void> {
    try {
      if (!(await this.enabled())) {
        return;
      }
      const index = await this.loadIndex(sessionId);
      if (index) {
        await this.writeTombstones(sessionId, index, input);
      }
      if (input.rewrittenMessageId !== undefined) {
        this.dirtyFor(sessionId).add(input.rewrittenMessageId);
      }
      // 无文件且无改写：不为一次删尾单独建文件
      if (index || input.rewrittenMessageId !== undefined) {
        await this.syncUnlocked(sessionId, {
          compactTrigger: input.compactTrigger,
        });
      }
    } catch (error) {
      this.warn(sessionId, "删尾留痕失败", error);
    }
  }

  private async appendEventUnlocked(
    sessionId: number,
    event: TranscriptEventInput,
  ): Promise<void> {
    try {
      await this.syncUnlocked(sessionId, {});
      const index = this.indices.get(sessionId);
      if (!index) {
        return;
      }
      const record = {
        ...event,
        ...this.envelopeOf(index),
      } as TranscriptRecord;
      index.byteSize = await this.store.append(sessionId, [
        encodeRecord(record),
      ]);
    } catch (error) {
      this.warn(sessionId, "会话记录事件追加失败", error);
    }
  }
}
```

在 `index.ts` 追加一行：`export * from "./projector";`

- [ ] **Step 4: 运行确认通过**

Run：同 Step 2。Expected: PASS（11 例）。随后 `rtk proxy npx prettier --write packages/tianshu-core/src/session-transcript/projector.ts packages/tianshu-core/src/session-transcript/projector.test.ts packages/tianshu-core/src/session-transcript/index.ts`，再跑一次确认仍绿。

- [ ] **Step 5: core 包整体验证**

Run（仓库根）：`rtk proxy npx vitest run --config vitest.packages.config.ts packages/tianshu-core` 与 `rtk proxy npm --prefix packages/tianshu-core run build`
Expected: 全绿（基线 817 + 本批 44 例），build 退出码 0（新模块经 tsc 全量类型检查）。

- [ ] **Step 6: 提交**

```bash
/usr/bin/git add packages/tianshu-core/src/session-transcript/projector.ts packages/tianshu-core/src/session-transcript/projector.test.ts packages/tianshu-core/src/session-transcript/index.ts
/usr/bin/git commit -m "feat(transcript): core 投影器——幂等同步/墓碑留痕/回合起止/孤儿清扫（TR-T5）"
```
---

### Task 6: 桌面门面与记录目录（TR-T6）

**Files:**
- Modify: `apps/tianshu-desktop/electron/commons/paths.ts`（新增 `transcriptsDir()`）
- Create: `apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts`
- Test: `apps/tianshu-desktop/tests/ai/session-transcript.test.ts`

**Interfaces:**
- Consumes: Task 1–5 的 `@tianshu/core/session-transcript` 全部导出；`option-store` 的 `OPTION_NAMES`（`transcriptsEnabled` 键在本任务一并登记）/ `getAppOptionMap` / `parseBoolOption`；`session-change-bus` 的 `emitSessionChanged`。
- Produces:
  - `paths.ts`：`export function transcriptsDir(): string`
  - `option-store.ts`：`OPTION_NAMES.transcriptsEnabled: "transcriptsEnabled"`
  - `session-transcript.ts`：

```ts
export interface SubagentEventInput { memberId: string; memberName: string; task: string; round: number; status: SubagentStatus; report?: string; inputTokens?: number; outputTokens?: number; durationMs: number; }

export interface SessionTranscriptDeps {
  /** 记录目录（惰性——首次真正要写才解析；生产 = transcriptsDir()） */
  dir: () => string;
  db: TranscriptDb;
  isEnabled: () => Promise<boolean>;
  sessionCwd: (workspaceId: number | null) => Promise<string | null>;
  appVersion: () => string;
  warn?: (message: string, error: unknown) => void;
  now?: () => Date;
}

export class SessionTranscriptService {
  constructor(deps: SessionTranscriptDeps);
  sync(sessionId: number, opts?: SyncOptions): Promise<string | null>;        // await 同步后返回路径
  touch(sessionId: number): Promise<void>;                                     // 消息落库触发点
  recordTruncate(sessionId: number, input: TruncateInput): Promise<void>;
  recordCompact(sessionId: number, trigger: CompactRecordTrigger): Promise<void>;
  turnHooks(): TranscriptTurnHooks;                                            // 注入编排器 deps
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void>;
  recordSubagentEvent(sessionId: number, event: SubagentEventInput): Promise<void>;
  remove(sessionIds: readonly number[]): Promise<void>;                        // 不受开关约束
  sweepOrphans(): Promise<number>;
  exportFileName(sessionId: number, userId: number): Promise<string>;
  reveal(sessionId: number, userId: number): Promise<void>;
  exportToFile(sessionId: number, userId: number, targetPath: string): Promise<void>;
  importFromFile(userId: number, workspaceId: number, filePath: string): Promise<SessionRecord>;
}

export function sessionTranscripts(): SessionTranscriptService;   // 惰性单例
export function invalidateTranscriptEnabled(): void;               // 开关写入后调用
export function hasTranscriptDelegates(db: unknown): boolean;      // 替身库能力探测
export function safeExportName(title: string, sessionId: number): string;
```

  - 契约：**除三个用户显式动作（`exportFileName` / `reveal` / `exportToFile` / `importFromFile`）以错误码拒绝外，全部公有方法永不拒绝**。错误码（Task 8 登记进协议与词表）：`TRANSCRIPT_DISABLED`、`TRANSCRIPT_UNAVAILABLE`、`TRANSCRIPT_EXPORT_FAILED`、`TRANSCRIPT_IMPORT_FAILED`、`TRANSCRIPT_IMPORT_NOT_TRANSCRIPT`、`TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA`、`TRANSCRIPT_IMPORT_CORRUPT_LINES`、`TRANSCRIPT_IMPORT_EMPTY`；会话归属不过沿用 `SESSION_NOT_FOUND`。

- [ ] **Step 1: 写失败测试** —— `tests/ai/session-transcript.test.ts`

```ts
/**
 * 会话记录桌面门面单测（TR 批）：core 投影器以内存库 + 临时目录直驱；
 * prisma / electron 桩隔离——验证不外抛契约、开关与目录惰性、回合钩子、
 * 用户显式动作的错误码、导入落库形状与开关读值缓存。
 */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0.0-test" },
  shell: { showItemInFolder: vi.fn() },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

const prismaStub = vi.hoisted(() => ({
  option: {
    findMany: vi.fn(async () => [] as Array<{ name: string; value: string }>),
  },
  session: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  message: { findMany: vi.fn(), createMany: vi.fn() },
  workspace: { findFirst: vi.fn() },
  assistant: { findFirst: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));

import { shell } from "electron";
import {
  encodeRecord,
  parseTranscriptText,
  type CompactBoundaryRecord,
  type SessionMetaRecord,
  type TranscriptDb,
  type TranscriptMessageRow,
  type TranscriptSessionRow,
} from "@tianshu/core/session-transcript";
import {
  SessionTranscriptService,
  hasTranscriptDelegates,
  invalidateTranscriptEnabled,
  safeExportName,
  sessionTranscripts,
} from "../../electron/domains/ai/chat/session-transcript";
import { OPTION_NAMES } from "../../electron/domains/app-settings/option-store";

const TS = "2026-12-01T00:00:00.000Z";

const sessionRow = (): TranscriptSessionRow => ({
  id: 12,
  title: "标题",
  workspaceId: 3,
  projectId: null,
  mode: null,
  assistantId: null,
  pinnedAt: null,
  archivedAt: null,
  createdAt: new Date(TS),
  summary: null,
  compactedUpToId: null,
});

const messageRow = (id: number, role = "user"): TranscriptMessageRow => ({
  id,
  role,
  blocks: JSON.stringify([{ type: "text", text: `m${id}` }]),
  modelId: null,
  assistantId: null,
  error: null,
  durationMs: null,
  createdAt: new Date(TS),
});

/** 内存库（会话行可改——压缩态用例）；委托按 where 语义过滤 */
function makeDb() {
  const state = { session: sessionRow(), messages: [messageRow(1)] };
  const db: TranscriptDb = {
    session: {
      findUnique: vi.fn(async () => state.session),
      findMany: vi.fn(async () => [{ id: state.session.id }]),
    },
    message: {
      findIds: vi.fn(async () => state.messages.map((m) => ({ id: m.id }))),
      findMany: vi.fn(async () => state.messages),
    },
  };
  return { state, db };
}

let dir: string;
let warn: Mock;

beforeEach(() => {
  dir = path.join(
    mkdtempSync(path.join(os.tmpdir(), "transcript-facade-")),
    "transcripts",
  );
  warn = vi.fn();
  vi.clearAllMocks();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function makeService(overrides: Record<string, unknown> = {}) {
  return new SessionTranscriptService(makeDeps(overrides));
}

function makeDeps(overrides: Record<string, unknown> = {}) {
  const { db } = makeDb();
  return {
    dir: () => dir,
    db,
    isEnabled: async () => true,
    sessionCwd: async () => "/w",
    appVersion: () => "0.0.0-test",
    warn,
    ...overrides,
  };
}

const fileOf = (sessionId: number) =>
  path.join(dir, `${sessionId}.jsonl`);

const types = (sessionId = 12) =>
  parseTranscriptText(readFileSync(fileOf(sessionId), "utf8")).records.map(
    (record) => record.type,
  );

describe("SessionTranscriptService 门面", () => {
  it("开关关闭：全部入口返回空且目录解析器零调用（惰性）", async () => {
    const dirOf = vi.fn(() => dir);
    const service = makeService({ dir: dirOf, isEnabled: async () => false });
    expect(await service.sync(12)).toBeNull();
    await service.touch(12);
    await service.turnHooks().turnStart(12, {
      turnKey: "t",
      kind: "send",
      resumed: false,
    });
    await service.recordCompact(12, "manual");
    expect(dirOf).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(false);
  });

  it("回合钩子：turnStart 先同步建文件再追加 turn_start；turnEnd 追加带状态的 turn_end", async () => {
    const service = makeService();
    const hooks = service.turnHooks();
    await hooks.turnStart(12, { turnKey: "t1", kind: "send", resumed: false });
    await hooks.turnEnd(12, {
      turnKey: "t1",
      status: "completed",
      durationMs: 3,
    });
    expect(types()).toEqual([
      "session_meta",
      "user",
      "turn_start",
      "turn_end",
    ]);
    await service.turnInterrupted(12, "无未收尾回合时应无操作");
    expect(types()).toHaveLength(4);
  });

  it("recordSubagentEvent 落 subagent 行，报告截 4000 字符", async () => {
    const service = makeService();
    await service.recordSubagentEvent(12, {
      memberId: "reviewer",
      memberName: "评审",
      task: "审一下",
      round: 1,
      status: "done",
      report: "x".repeat(5000),
      inputTokens: 10,
      outputTokens: 5,
      durationMs: 20,
    });
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    const event = records[records.length - 1] as {
      type: string;
      report?: string;
      round: number;
    };
    expect(event.type).toBe("subagent");
    expect(event.round).toBe(1);
    expect(event.report).toHaveLength(4000);
  });

  it("recordCompact 携显式 trigger 落 compact_boundary", async () => {
    const { state, db } = makeDb();
    const service = makeService({ db });
    await service.sync(12);
    state.session = { ...state.session, summary: "摘要", compactedUpToId: 1 };
    await service.recordCompact(12, "auto");
    expect(types()).toEqual(["session_meta", "user", "compact_boundary"]);
  });

  it("库读失败：门面不拒绝、返回空值并告警", async () => {
    const { db } = makeDb();
    (db.session.findUnique as Mock).mockRejectedValue(new Error("boom"));
    const service = makeService({ db });
    await expect(service.sync(12)).resolves.toBeNull();
    await expect(service.touch(12)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe("用户显式动作（显示 / 导出）", () => {
  it("开关关闭 → TRANSCRIPT_DISABLED；非本人会话 → SESSION_NOT_FOUND", async () => {
    const off = makeService({ isEnabled: async () => false });
    prismaStub.session.findFirst.mockResolvedValue(null);
    await expect(off.reveal(12, 1)).rejects.toThrow("TRANSCRIPT_DISABLED");
    await expect(makeService().reveal(12, 1)).rejects.toThrow(
      "SESSION_NOT_FOUND",
    );
  });

  it("reveal：await 同步后 shell.showItemInFolder(记录文件路径)", async () => {
    prismaStub.session.findFirst.mockResolvedValue({ id: 12, title: "标题" });
    await makeService().reveal(12, 1);
    expect(shell.showItemInFolder).toHaveBeenCalledWith(fileOf(12));
    expect(existsSync(fileOf(12))).toBe(true);
  });

  it("exportFileName / exportToFile：安全化文件名；导出内容与记录文件一致", async () => {
    prismaStub.session.findFirst.mockResolvedValue({ id: 12, title: "标题" });
    const service = makeService();
    expect(await service.exportFileName(12, 1)).toBe("标题-12.jsonl");
    const target = path.join(dir, "..", "export.jsonl");
    await service.exportToFile(12, 1, target);
    expect(readFileSync(target, "utf8")).toBe(
      readFileSync(fileOf(12), "utf8"),
    );
  });

  it("safeExportName：非法字符与空白归一，空标题回退 session", () => {
    expect(safeExportName("a/b:c*?", 7)).toBe("a_b_c___-7.jsonl");
    expect(safeExportName("  ", 7)).toBe("session-7.jsonl");
  });
});

describe("importFromFile", () => {
  const meta = (): SessionMetaRecord => ({
    type: "session_meta",
    uuid: "m",
    timestamp: TS,
    sessionId: 12,
    sessionUuid: "s-1",
    schemaVersion: 1,
    title: "导入标题",
    workspaceId: 3,
    cwd: null,
    mode: "ask",
    assistantId: 5,
    projectId: null,
    sessionCreatedAt: TS,
    appVersion: "0.0.0",
    origin: "new",
  });
  const message = (messageId: number, role: "user" | "assistant") => ({
    type: role,
    uuid: `u-${messageId}`,
    timestamp: TS,
    sessionId: 12,
    sessionUuid: "s-1",
    messageId,
    blocks: [{ type: "text", text: `m${messageId}` }],
    modelId: null,
    assistantId: null,
    error: null,
    durationMs: null,
    createdAt: "2026-11-30T00:00:00.000Z",
  });
  const boundary = (): CompactBoundaryRecord => ({
    type: "compact_boundary",
    uuid: "c",
    timestamp: TS,
    sessionId: 12,
    sessionUuid: "s-1",
    trigger: "manual",
    summary: "摘要",
    compactedUpToId: 1,
  });
  const source = [
    encodeRecord(meta()),
    encodeRecord(message(1, "user")),
    encodeRecord(message(2, "assistant")),
    encodeRecord(boundary()),
  ].join("");

  it("坏文件四态各自映射错误码；读失败 → TRANSCRIPT_IMPORT_FAILED", async () => {
    const service = makeService();
    const importText = async (text: string) => {
      const file = path.join(dir, "..", "in.jsonl");
      writeFileSync(file, text);
      return service.importFromFile(1, 3, file);
    };
    await expect(importText("{}\n")).rejects.toThrow(
      "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT",
    );
    await expect(
      importText(encodeRecord({ ...meta(), schemaVersion: 2 })),
    ).rejects.toThrow("TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA");
    await expect(importText(source + "{oops}\n")).rejects.toThrow(
      "TRANSCRIPT_IMPORT_CORRUPT_LINES",
    );
    await expect(importText(encodeRecord(meta()))).rejects.toThrow(
      "TRANSCRIPT_IMPORT_EMPTY",
    );
    await expect(
      service.importFromFile(1, 3, path.join(dir, "missing.jsonl")),
    ).rejects.toThrow("TRANSCRIPT_IMPORT_FAILED");
  });

  it("合法记录 → 事务内建会话与消息（保留 createdAt、压缩点映射、非本人助手丢弃）", async () => {
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(file, source);
    const created: Array<Record<string, unknown>> = [];
    const row = {
      id: 77,
      workspaceId: 3,
      assistantId: null,
      currentModelId: null,
      title: "导入标题",
      mode: "ask",
      createdAt: new Date(TS),
      updatedAt: new Date(TS),
    };
    const tx = {
      session: {
        create: vi.fn(async () => row),
        update: vi.fn(async () => ({})),
        findUnique: vi.fn(async () => row),
      },
      message: {
        createMany: vi.fn(async ({ data }) => {
          created.push(...data);
          return { count: data.length };
        }),
        findMany: vi.fn(async () => [{ id: 901 }, { id: 902 }]),
      },
    };
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    prismaStub.assistant.findFirst.mockResolvedValue(null);
    const result = await makeService().importFromFile(1, 3, file);
    expect(tx.session.create).toHaveBeenCalledWith({
      data: { workspaceId: 3, userId: 1, title: "导入标题", mode: "ask" },
    });
    expect(created.map((item) => item.role)).toEqual(["user", "assistant"]);
    expect((created[0].createdAt as Date).toISOString()).toBe(
      "2026-11-30T00:00:00.000Z",
    );
    expect(tx.session.update).toHaveBeenCalledWith({
      where: { id: 77 },
      data: { summary: "摘要", compactedUpToId: 901 },
    });
    expect(result.id).toBe(77);
    expect(result.mode).toBe("ask");
  });
});

describe("开关读值缓存（替身库兼容）", () => {
  it("hasTranscriptDelegates：缺委托即判否", () => {
    expect(hasTranscriptDelegates({})).toBe(false);
    expect(hasTranscriptDelegates(prismaStub)).toBe(true);
  });

  it("单例：缺省开 → 写入数据根 transcripts/；置关并失效缓存后返回空", async () => {
    prismaStub.session.findUnique.mockResolvedValue(sessionRow());
    prismaStub.message.findMany.mockResolvedValue([]);
    const file = await sessionTranscripts().sync(12);
    expect(file).toMatch(/transcripts[/\\]12\.jsonl$/);
    expect(existsSync(String(file))).toBe(true);
    prismaStub.option.findMany.mockResolvedValue([
      { name: OPTION_NAMES.transcriptsEnabled, value: "false" },
    ]);
    invalidateTranscriptEnabled();
    expect(await sessionTranscripts().sync(12)).toBeNull();
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run（`cd apps/tianshu-desktop` 后）：`rtk proxy npx vitest run tests/ai/session-transcript.test.ts`
Expected: FAIL —— `Cannot find module '../../electron/domains/ai/chat/session-transcript'`（或 `transcriptsDir` 导出不存在）。

- [ ] **Step 3: `paths.ts` 与 `option-store.ts` 各加一处**

`paths.ts` 在 `tracesDir()` 之后追加：

```ts
/** 会话记录（transcript，TR 批）目录：一会话一文件 <sessionId>.jsonl（append-only 投影） */
export function transcriptsDir(): string {
  return appDataDir("transcripts");
}
```

`option-store.ts` 的 `OPTION_NAMES` 在 `autoUpdateSkills: "autoUpdateSkills",` 之后追加一行：

```ts
  /** 会话记录文件（TR 批）：缺省开——读值走 parseBoolOption(raw, true) */
  transcriptsEnabled: "transcriptsEnabled",
```

- [ ] **Step 4: 实现 `session-transcript.ts`**

```ts
/**
 * 会话记录（transcript）桌面门面（TR 批，spec 2026-12-19 §4 / §6）：包 core
 * 投影器为聊天链路各写点提供统一入口，并承载桌面专属面——开关（option
 * transcriptsEnabled）、目录（transcriptsDir）、工作空间 cwd、应用版本、
 * 导入落库与导出。
 * - 惰性：sessionTranscripts() 构造不触碰 electron / 磁盘；目录在开关
 *   确认开启后的首次写入才解析
 * - 不外抛：除用户显式动作（显示 / 导出 / 导入，以错误码拒绝——渲染层经
 *   mapIpcError 映射文案）外，全部公有方法自吞错，fire-and-forget 调用点
 *   零未处理拒绝
 * - 替身库兼容：prisma 缺记录面所需委托 = 视为关闭并缓存（既有单测的
 *   prisma 桩不被记录面污染）
 */
import { app, shell } from "electron";
import fs from "node:fs/promises";
import {
  parseTranscriptImport,
  SessionTranscriptProjector,
  type CompactRecordTrigger,
  type ImportedMessage,
  type SubagentStatus,
  type SyncOptions,
  type TranscriptDb,
  type TranscriptImport,
  type TranscriptImportError,
  type TranscriptTurnHooks,
  type TruncateInput,
} from "@tianshu/core/session-transcript";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import { transcriptsDir } from "../../../commons/paths";
import {
  getAppOptionMap,
  OPTION_NAMES,
  parseBoolOption,
} from "../../app-settings/option-store";
import type {
  SessionMode,
  SessionRecord,
} from "../../../../src-react/domains/ai/api/session.api";
import { emitSessionChanged } from "./session-change-bus";

const SUBAGENT_REPORT_LIMIT = 4000;
const DEFAULT_SESSION_TITLE = "新会话";

/** 导入解析四态 → 错误码（登记于 @tianshu/protocol CHAT_BIZ_ERROR_CODES） */
const IMPORT_ERROR_OF: Record<TranscriptImportError, string> = {
  NOT_TRANSCRIPT: "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT",
  UNSUPPORTED_SCHEMA: "TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA",
  CORRUPT_LINES: "TRANSCRIPT_IMPORT_CORRUPT_LINES",
  EMPTY: "TRANSCRIPT_IMPORT_EMPTY",
};

/** 成员派发收敛事件（dispatch-member-tool 的 DispatchMemberDoneEvent 同形） */
export interface SubagentEventInput {
  memberId: string;
  memberName: string;
  task: string;
  round: number;
  status: SubagentStatus;
  report?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs: number;
}

export interface SessionTranscriptDeps {
  /** 记录目录（惰性——首次真正要写才解析；生产 = transcriptsDir()） */
  dir: () => string;
  db: TranscriptDb;
  isEnabled: () => Promise<boolean>;
  sessionCwd: (workspaceId: number | null) => Promise<string | null>;
  appVersion: () => string;
  warn?: (message: string, error: unknown) => void;
  now?: () => Date;
}

type SessionRow = NonNullable<
  Awaited<ReturnType<typeof prisma.session.findFirst>>
>;

/** 会话行 → 前端记录形状（SessionRepository.toSession 同款映射） */
function toSessionRecord(row: SessionRow): SessionRecord {
  return {
    ...row,
    assistantId: row.assistantId ?? undefined,
    currentModelId: row.currentModelId ?? undefined,
    automationTaskId: row.automationTaskId ?? null,
    runGraphId: row.runGraphId ?? null,
    appId: row.appId ?? undefined,
    mode: (row.mode as SessionMode | null) ?? "agent",
    lastMessageAt: row.lastMessageAt?.toISOString() ?? undefined,
    pinnedAt: row.pinnedAt?.toISOString() ?? undefined,
    archivedAt: row.archivedAt?.toISOString() ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 导出缺省文件名：<安全化标题>-<sessionId>.jsonl */
export function safeExportName(title: string, sessionId: number): string {
  const safe = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `${safe || "session"}-${sessionId}.jsonl`;
}

// ---------- 单例装配 ----------

type TranscriptPrisma = Pick<
  typeof prisma,
  "option" | "session" | "message" | "workspace" | "assistant"
>;

/** prisma 是否具备记录面所需委托（替身库 / 窄桩缺席 = 记录面关闭） */
export function hasTranscriptDelegates(db: unknown): boolean {
  if (typeof db !== "object" || db === null) {
    return false;
  }
  const record = db as Record<string, Record<string, unknown> | undefined>;
  const has = (delegate: string, method: string): boolean =>
    typeof record[delegate]?.[method] === "function";
  return [
    has("option", "findMany"),
    has("session", "findUnique"),
    has("session", "findMany"),
    has("session", "findFirst"),
    has("message", "findMany"),
  ].every(Boolean);
}

let enabledCache: boolean | undefined;
let enabledRead: Promise<boolean> | null = null;
let enabledGeneration = 0;

/** 开关写入后调用（settings:set）：丢弃读值缓存，下次使用重读 */
export function invalidateTranscriptEnabled(): void {
  enabledCache = undefined;
  enabledRead = null;
  enabledGeneration += 1;
}

/** 读开关（缺省开）：替身库缺委托 = 关闭并缓存；读失败本次按关闭、不缓存 */
async function readTranscriptEnabled(): Promise<boolean> {
  if (enabledCache !== undefined) {
    return enabledCache;
  }
  if (!hasTranscriptDelegates(prisma)) {
    enabledCache = false;
    return false;
  }
  if (!enabledRead) {
    const generation = enabledGeneration;
    const read: Promise<boolean> = getAppOptionMap(prisma, [
      OPTION_NAMES.transcriptsEnabled,
    ])
      .then((map) => {
        const enabled = parseBoolOption(
          map.get(OPTION_NAMES.transcriptsEnabled),
          true,
        );
        if (generation === enabledGeneration) {
          enabledCache = enabled;
        }
        return enabled;
      })
      .catch(() => false)
      .finally(() => {
        if (enabledRead === read) {
          enabledRead = null;
        }
      });
    enabledRead = read;
  }
  return enabledRead;
}

/** Prisma 委托 → 投影器库访问面（调用期才解引用委托——替身库缺委托不炸） */
function transcriptDbOf(db: TranscriptPrisma): TranscriptDb {
  return {
    session: {
      findUnique: (args) => db.session.findUnique(args),
      findMany: (args) => db.session.findMany(args),
    },
    message: {
      findMany: (args) => db.message.findMany(args),
      findIds: (args) =>
        db.message.findMany({
          where: args.where,
          select: { id: true },
          orderBy: { id: "asc" },
        }),
    },
  };
}

async function workspaceDirectoryOf(
  workspaceId: number | null,
): Promise<string | null> {
  if (workspaceId === null) {
    return null;
  }
  const row = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: { directoryPath: true },
  });
  return row?.directoryPath ?? null;
}

let singleton: SessionTranscriptService | null = null;

/** 桌面门面单例（惰性：构造不触碰 electron / 磁盘） */
export function sessionTranscripts(): SessionTranscriptService {
  if (!singleton) {
    singleton = new SessionTranscriptService({
      dir: transcriptsDir,
      db: transcriptDbOf(prisma),
      isEnabled: readTranscriptEnabled,
      sessionCwd: workspaceDirectoryOf,
      appVersion: () => app.getVersion(),
      warn: (message, error) => Log.warn(message, error),
    });
  }
  return singleton;
}

// ---------- 导入落库 ----------

interface ImportClient {
  session: {
    create(args: {
      data: {
        workspaceId: number;
        userId: number;
        title?: string;
        mode: SessionMode;
        assistantId?: number;
      };
    }): Promise<{ id: number }>;
    update(args: {
      where: { id: number };
      data: { summary: string | null; compactedUpToId: number | null };
    }): Promise<unknown>;
    findUnique(args: { where: { id: number } }): Promise<SessionRow | null>;
  };
  message: {
    createMany(args: {
      data: Array<Record<string, unknown>>;
    }): Promise<{ count: number }>;
    findMany(args: {
      where: { sessionId: number };
      orderBy: { id: "asc" };
      select: { id: true };
    }): Promise<Array<{ id: number }>>;
  };
}

function messageDataOf(sessionId: number, message: ImportedMessage) {
  const createdAt = new Date(message.createdAt);
  if (Number.isNaN(createdAt.getTime())) {
    throw new Error(IMPORT_ERROR_OF.CORRUPT_LINES);
  }
  return {
    sessionId,
    role: message.role,
    blocks: message.blocks,
    createdAt,
    ...(message.assistantId !== null
      ? { assistantId: message.assistantId }
      : {}),
    ...(message.error !== null ? { error: message.error } : {}),
    ...(message.durationMs !== null ? { durationMs: message.durationMs } : {}),
  };
}

function importMode(mode: string | null): SessionMode {
  return mode === "ask" || mode === "plan" ? mode : "agent";
}

function importTitle(title: string): string | undefined {
  const trimmed = title.trim();
  return trimmed === "" || trimmed === DEFAULT_SESSION_TITLE
    ? undefined
    : trimmed;
}

/** 事务体：建会话 → 按原 id 升序写消息（保留 createdAt）→ 压缩点经新 id 映射回填 */
async function importTransaction(
  tx: ImportClient,
  input: {
    userId: number;
    workspaceId: number;
    value: TranscriptImport;
    assistantId: number | null;
  },
): Promise<SessionRow | null> {
  const { userId, workspaceId, value, assistantId } = input;
  const session = await tx.session.create({
    data: {
      workspaceId,
      userId,
      title: importTitle(value.title),
      mode: importMode(value.mode),
      ...(assistantId !== null ? { assistantId } : {}),
    },
  });
  const data = value.messages.map((message) =>
    messageDataOf(session.id, message),
  );
  const created = await tx.message.createMany({ data });
  const rows = await tx.message.findMany({
    where: { sessionId: session.id },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (created.count !== data.length || rows.length !== data.length) {
    throw new Error("TRANSCRIPT_IMPORT_FAILED");
  }
  const newIdOf = new Map<number, number>(
    rows.map((row, i) => [value.messages[i].originalId, row.id]),
  );
  const compactedUpToId =
    value.compactedUpToOriginalId === null
      ? null
      : (newIdOf.get(value.compactedUpToOriginalId) ?? null);
  await tx.session.update({
    where: { id: session.id },
    data: {
      summary: compactedUpToId === null ? null : value.summary,
      compactedUpToId,
    },
  });
  return tx.session.findUnique({ where: { id: session.id } });
}

async function ownedAssistantId(
  userId: number,
  assistantId: number | null,
): Promise<number | null> {
  if (assistantId === null) {
    return null;
  }
  const row = await prisma.assistant.findFirst({
    where: { id: assistantId, userId },
    select: { id: true },
  });
  return row?.id ?? null;
}

// ---------- 门面 ----------

export class SessionTranscriptService {
  private readonly deps: SessionTranscriptDeps;
  private projector: SessionTranscriptProjector | null = null;

  constructor(deps: SessionTranscriptDeps) {
    this.deps = deps;
  }

  /** 投影器惰性构造：首次真正要写才解析目录（生产 = transcriptsDir()） */
  private projectorOf(): SessionTranscriptProjector {
    if (!this.projector) {
      const { db, appVersion, isEnabled, sessionCwd, warn, now } = this.deps;
      this.projector = new SessionTranscriptProjector({
        dir: this.deps.dir(),
        db,
        appVersion,
        isEnabled,
        sessionCwd,
        ...(warn ? { warn } : {}),
        ...(now ? { now } : {}),
      });
    }
    return this.projector;
  }

  /** 统一兜底：开关关或任何异常 → 返回 fallback（记录面永不阻塞主链路） */
  private async guard<T>(
    fallback: T,
    task: (projector: SessionTranscriptProjector) => Promise<T>,
  ): Promise<T> {
    try {
      if (!(await this.deps.isEnabled())) {
        return fallback;
      }
      return await task(this.projectorOf());
    } catch (error) {
      this.deps.warn?.("[transcript] 桌面门面失败", error);
      return fallback;
    }
  }

  /** await 同步后返回记录文件绝对路径（显示 / 导出 / hook 取 transcript_path） */
  sync(sessionId: number, opts?: SyncOptions): Promise<string | null> {
    return this.guard(null, (projector) => projector.sync(sessionId, opts));
  }

  /** 消息落库触发点（fire-and-forget）：文件已在才追加 */
  touch(sessionId: number): Promise<void> {
    return this.guard(undefined, (projector) => projector.touch(sessionId));
  }

  recordTruncate(sessionId: number, input: TruncateInput): Promise<void> {
    return this.guard(undefined, (projector) =>
      projector.recordTruncate(sessionId, input),
    );
  }

  /** 压缩态变更（fire-and-forget）：同步并携显式 trigger */
  recordCompact(
    sessionId: number,
    trigger: CompactRecordTrigger,
  ): Promise<void> {
    return this.guard(undefined, async (projector) => {
      await projector.sync(sessionId, { compactTrigger: trigger });
    });
  }

  /** 回合起止钩子（注入编排器 StreamDeps.transcript） */
  turnHooks(): TranscriptTurnHooks {
    return {
      turnStart: (sessionId, input) =>
        this.guard(undefined, (projector) =>
          projector.turnStart(sessionId, input),
        ),
      turnEnd: (sessionId, input) =>
        this.guard(undefined, (projector) =>
          projector.turnEnd(sessionId, input),
        ),
    };
  }

  /** 编排器收尾面之外的异常逃逸：未收尾回合补记 interrupted */
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void> {
    return this.guard(undefined, (projector) =>
      projector.turnInterrupted(sessionId, errorMessage),
    );
  }

  /** 成员派发收敛 → subagent 行（报告截 4000 字符） */
  recordSubagentEvent(
    sessionId: number,
    event: SubagentEventInput,
  ): Promise<void> {
    return this.guard(undefined, (projector) =>
      projector.appendEvent(sessionId, {
        type: "subagent",
        memberId: event.memberId,
        memberName: event.memberName,
        task: event.task,
        round: event.round,
        status: event.status,
        ...(event.report !== undefined
          ? { report: event.report.slice(0, SUBAGENT_REPORT_LIMIT) }
          : {}),
        ...(event.inputTokens !== undefined
          ? { inputTokens: event.inputTokens }
          : {}),
        ...(event.outputTokens !== undefined
          ? { outputTokens: event.outputTokens }
          : {}),
        durationMs: event.durationMs,
      }),
    );
  }

  /** 删会话即删文件：不受开关约束（关闭只停写入，不保留已删会话的记录） */
  async remove(sessionIds: readonly number[]): Promise<void> {
    try {
      await this.projectorOf().remove(sessionIds);
    } catch (error) {
      this.deps.warn?.("[transcript] 记录文件删除失败", error);
    }
  }

  /** 启动清扫：删库里已无的会话文件（开关关闭时不动既有文件） */
  sweepOrphans(): Promise<number> {
    return this.guard(0, (projector) => projector.sweepOrphans());
  }

  /** 导出缺省文件名：<安全化标题>-<sessionId>.jsonl（await 同步——与库一致） */
  async exportFileName(sessionId: number, userId: number): Promise<string> {
    const { title } = await this.pathForUser(sessionId, userId);
    return safeExportName(title, sessionId);
  }

  /** 在系统文件管理器中显示会话记录文件 */
  async reveal(sessionId: number, userId: number): Promise<void> {
    const { file } = await this.pathForUser(sessionId, userId);
    try {
      shell.showItemInFolder(file);
    } catch {
      throw new Error("TRANSCRIPT_UNAVAILABLE");
    }
  }

  /** 导出：await 同步后复制到用户选定的路径 */
  async exportToFile(
    sessionId: number,
    userId: number,
    targetPath: string,
  ): Promise<void> {
    const { file } = await this.pathForUser(sessionId, userId);
    await fs.copyFile(file, targetPath).catch(() => {
      throw new Error("TRANSCRIPT_EXPORT_FAILED");
    });
  }

  /** 用户显式动作的共用前置：开关开 + 会话归属 + 同步成功 → 文件路径与标题 */
  private async pathForUser(
    sessionId: number,
    userId: number,
  ): Promise<{ file: string; title: string }> {
    if (!(await this.deps.isEnabled().catch(() => false))) {
      throw new Error("TRANSCRIPT_DISABLED");
    }
    const owned = await prisma.session.findFirst({
      where: { id: sessionId, userId },
      select: { id: true, title: true },
    });
    if (!owned) {
      throw new Error("SESSION_NOT_FOUND");
    }
    const file = await this.projectorOf().sync(sessionId);
    if (!file) {
      throw new Error("TRANSCRIPT_UNAVAILABLE");
    }
    return { file, title: owned.title };
  }

  /** 导入：校验 → 活链重建为当前用户指定空间下的新会话 → 新会话生成自己的记录 */
  async importFromFile(
    userId: number,
    workspaceId: number,
    filePath: string,
  ): Promise<SessionRecord> {
    const text = await fs.readFile(filePath, "utf8").catch(() => {
      throw new Error("TRANSCRIPT_IMPORT_FAILED");
    });
    const parsed = parseTranscriptImport(text);
    if (!parsed.ok) {
      throw new Error(IMPORT_ERROR_OF[parsed.error]);
    }
    return this.persistImport(userId, workspaceId, parsed.value);
  }

  private async persistImport(
    userId: number,
    workspaceId: number,
    value: TranscriptImport,
  ): Promise<SessionRecord> {
    const owned = await prisma.workspace.findFirst({
      where: { id: workspaceId, userId },
      select: { id: true },
    });
    if (!owned) {
      throw new Error("TRANSCRIPT_IMPORT_FAILED");
    }
    const assistantId = await ownedAssistantId(userId, value.assistantId);
    const row = await prisma.$transaction((tx) =>
      importTransaction(tx as unknown as ImportClient, {
        userId,
        workspaceId,
        value,
        assistantId,
      }),
    );
    if (!row) {
      throw new Error("TRANSCRIPT_IMPORT_FAILED");
    }
    emitSessionChanged();
    void this.sync(row.id, { origin: "import" });
    return toSessionRecord(row);
  }
}
```

- [ ] **Step 5: 运行确认通过**

Run：同 Step 2。Expected: PASS（13 例）。随后 `rtk proxy npx prettier --write electron/commons/paths.ts electron/domains/app-settings/option-store.ts electron/domains/ai/chat/session-transcript.ts tests/ai/session-transcript.test.ts`，再跑一次确认仍绿。

- [ ] **Step 6: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/commons/paths.ts apps/tianshu-desktop/electron/domains/app-settings/option-store.ts apps/tianshu-desktop/electron/domains/ai/chat/session-transcript.ts apps/tianshu-desktop/tests/ai/session-transcript.test.ts
/usr/bin/git commit -m "feat(transcript): 桌面门面——开关/目录惰性解析、回合钩子、导入落库与导出（TR-T6）"
```
---

### Task 7: 桌面聊天链路接线（TR-T7）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/dispatch-member-tool.ts`（`DispatchMemberDoneEvent` + `onMemberDone` / `isAborted`）
- Modify: `apps/tianshu-desktop/electron/domains/ai/agent/member-loop.ts`（`MemberAssembly.onMemberDone`）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat-context-assembly.ts`（team 装配处接门面）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat-toolset.ts`（透传 `onMemberDone` / `isAborted`）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat-stream-orchestrator.ts`（`StreamDeps.transcript` + `turnKind` + 回合起止）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts`（包装方法、sendRound / compactRound / regenerate / editAndResend / truncateAfterAndStream / resumeTurn）
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts`（appendMessage touch、两处删除面 remove）
- Modify: `apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts`（`settings:set` 失效缓存）
- Modify: `apps/tianshu-desktop/electron/Application.ts`（启动清扫）
- Test: `apps/tianshu-desktop/tests/ai/dispatch-member-tool.test.ts`（追加 describe）、Create: `apps/tianshu-desktop/tests/ai/chat-stream-transcript.test.ts`

**Interfaces:**
- Consumes: Task 6 的 `sessionTranscripts()` 及其 `touch / recordTruncate / recordCompact / turnHooks / turnInterrupted / recordSubagentEvent / remove / sweepOrphans`、`invalidateTranscriptEnabled`；core `TranscriptTurnHooks`、`TranscriptTurnEndInput`、`TurnKind`。
- Produces（后续任务依赖）：`DispatchMemberDoneEvent`（与 `SubagentEventInput` 同形，可直接传入 `recordSubagentEvent`）；`StreamDeps.transcript?: TranscriptTurnHooks`；`streamAndPersist(..., resume?, turnKind = "send")`。

- [ ] **Step 1: 写失败测试**

(1a) `tests/ai/dispatch-member-tool.test.ts` 文件末尾追加：

```ts
describe("onMemberDone 收敛事件（TR 批 transcript subagent 行）", () => {
  it("成功：status=done 带 report 与用量；round 成败皆计且与 onMemberCall 独立", async () => {
    const onMemberDone = vi.fn();
    const tool = makeDispatchMemberTool({
      members,
      runMember: vi.fn(async () => ({
        report: "结论",
        inputTokens: 3,
        outputTokens: 4,
      })),
      onMemberDone,
    });
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "审一下" } as never,
    );
    expect(onMemberDone).toHaveBeenCalledWith(
      expect.objectContaining({
        memberId: "risk-officer",
        memberName: "严守仓",
        task: "审一下",
        round: 1,
        status: "done",
        report: "结论",
        inputTokens: 3,
        outputTokens: 4,
      }),
    );
    expect(onMemberDone.mock.calls[0][0].durationMs).toBeGreaterThanOrEqual(0);
  });

  it("失败：status=error（中止信号在位为 aborted）；成员不存在不上报", async () => {
    const onMemberDone = vi.fn();
    const tool = makeDispatchMemberTool({
      members,
      runMember: vi.fn(async () => {
        throw new Error("boom");
      }),
      onMemberDone,
      isAborted: () => false,
    });
    await tool.execute(
      {} as never,
      { member: "risk-officer", task: "t" } as never,
    );
    await tool.execute({} as never, { member: "nope", task: "t" } as never);
    expect(
      onMemberDone.mock.calls.map((call) => [call[0].round, call[0].status]),
    ).toEqual([[1, "error"]]);
    const aborted = makeDispatchMemberTool({
      members,
      runMember: vi.fn(async () => {
        throw new Error("stopped");
      }),
      onMemberDone,
      isAborted: () => true,
    });
    await aborted.execute(
      {} as never,
      { member: "risk-officer", task: "t" } as never,
    );
    expect(onMemberDone.mock.calls[1][0].status).toBe("aborted");
  });
});
```

(1b) 新建 `tests/ai/chat-stream-transcript.test.ts`：

```ts
/**
 * 流式编排的回合起止留痕（TR 批，spec 2026-12-19 §4.4 触发点表）：直接驱动
 * streamAndPersist（StreamDeps 全桩），断言注入的 transcript 钩子收到
 * turn_start / turn_end 的配对、四态 status 与素材字段。预检段抛错不经
 * finally——由 ChatService 包装的 turnInterrupted 补记，此处只锚定
 * 「起点已记、turn_end 未记」的事实。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true })) },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-turn-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-turn-app-${process.pid}`),
    isPackaged: false,
  },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    user: { findUnique: async () => ({ id: 1 }) },
    option: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    llmCallEvent: { findMany: async () => [] },
    message: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    toolPermission: { findMany: async () => [] },
    workspace: { findMany: async () => [] },
    approvalPending: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    session: { findUnique: async () => null, findFirst: async () => null },
    automationRun: { updateMany: async () => ({ count: 0 }) },
    $transaction: vi.fn(),
    model: { findUnique: async () => null, findMany: async () => [] },
    provider: { findUnique: async () => null },
    assistant: { findUnique: async () => null },
  },
}));
vi.mock("../../electron/domains/ai/agent/skill-loader", () => ({
  loadSkills: vi.fn(() => []),
}));
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({ createChatModel: () => ({}) }),
);

import {
  streamAndPersist,
  type StreamDeps,
} from "../../electron/domains/ai/chat/chat-stream-orchestrator";

const ctx = {
  systemWithSummary: "sys",
  history: [],
  modelRow: { id: 5, modelId: "m", contextWindow: null, fallbackModelId: null },
  providerRow: {
    type: "openai-compatible",
    baseUrl: "",
    apiKey: null,
    extraHeaders: null,
    contextWindow: null,
  },
  mode: "agent",
  agent: {},
  allSkills: [],
  isProjectSession: false,
  team: null,
  toolGate: {},
  assistantRow: null,
  session: { id: 12, assistantId: null },
  merged: { temperature: 0.2, topP: 1, maxTokens: 1024 },
};

async function* emptyChunks() {}

type RunResult = {
  blocks: never[];
  errorCode?: string;
  errorMessage?: string;
  fallbackUsed: boolean;
};

function makeDeps(
  result: RunResult = { blocks: [], fallbackUsed: false },
  transcript?: StreamDeps["transcript"],
): StreamDeps {
  return {
    assembleContext: vi.fn(async () => ctx as never),
    effectiveContextWindow: () => 8192,
    collectToolDefinitions: () => [],
    allowExpertRecommend: () => false,
    warnIfImagesToNonVisionModel: vi.fn(),
    bindEmitPanel: vi.fn(),
    loadFallbackModel: vi.fn(async () => undefined),
    agentRunner: {
      run: vi.fn(() => ({
        chunks: emptyChunks(),
        result: Promise.resolve(result),
      })),
    } as never,
    isStreaming: () => false,
    onStreamEnd: vi.fn(),
    accumulateSnapshot: vi.fn(),
    emit: vi.fn(),
    appendMessage: vi.fn(async () => ({ id: 42 })),
    voidApprovals: vi.fn(),
    generateTitle: vi.fn(async () => undefined),
    ...(transcript ? { transcript } : {}),
  };
}

const hooks = () => ({
  turnStart: vi.fn(async () => undefined),
  turnEnd: vi.fn(async () => undefined),
});

describe("streamAndPersist 回合起止留痕", () => {
  it("正常完成：turn_start 与 turn_end 按 turnKey 配对，status=completed", async () => {
    const transcript = hooks();
    await streamAndPersist(makeDeps(undefined, transcript), 12, 1, new AbortController());
    expect(transcript.turnStart).toHaveBeenCalledWith(12, {
      turnKey: expect.any(String),
      kind: "send",
      resumed: false,
    });
    const start = transcript.turnStart.mock.calls[0][1];
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ turnKey: start.turnKey, status: "completed" }),
    );
  });

  it("错误轮：assistant 落库行的 id 与错误码随 turn_end 记录，status=error", async () => {
    const transcript = hooks();
    const deps = makeDeps(
      {
        blocks: [],
        errorCode: "TIMEOUT",
        errorMessage: "请求超时",
        fallbackUsed: false,
      },
      transcript,
    );
    await streamAndPersist(deps, 12, 1, new AbortController());
    expect(deps.appendMessage).toHaveBeenCalledTimes(1);
    expect(transcript.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        status: "error",
        errorCode: "TIMEOUT",
        errorMessage: "请求超时",
        assistantMessageId: 42,
      }),
    );
  });

  it("用户中止：status=aborted；异常逃逸：status=interrupted", async () => {
    const aborted = hooks();
    const abort = new AbortController();
    abort.abort();
    await streamAndPersist(makeDeps(undefined, aborted), 12, 1, abort);
    expect(aborted.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ status: "aborted" }),
    );
    const escaped = hooks();
    const deps = makeDeps(undefined, escaped);
    (deps.agentRunner as { run: () => unknown }).run = vi.fn(() => {
      throw new Error("ENGINE_DOWN");
    });
    await expect(streamAndPersist(deps, 12, 1, new AbortController())).rejects.toThrow(
      "ENGINE_DOWN",
    );
    expect(escaped.turnEnd).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ status: "interrupted" }),
    );
  });

  it("预检段抛错：起点已记、turn_end 不经本函数（调用方 turnInterrupted 补记）", async () => {
    const transcript = hooks();
    const deps = makeDeps(undefined, transcript);
    deps.assembleContext = vi.fn(async () => {
      throw new Error("NO_MODEL");
    });
    await expect(
      streamAndPersist(deps, 12, 1, new AbortController()),
    ).rejects.toThrow("NO_MODEL");
    expect(transcript.turnStart).toHaveBeenCalledTimes(1);
    expect(transcript.turnEnd).not.toHaveBeenCalled();
  });

  it("turnKind 与 resume 透传：kind=regenerate；resume 轮复用 turnKey 且 resumed=true", async () => {
    const transcript = hooks();
    const deps = makeDeps(undefined, transcript);
    await streamAndPersist(
      deps,
      12,
      1,
      new AbortController(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      "regenerate",
    );
    expect(transcript.turnStart).toHaveBeenCalledWith(12, {
      turnKey: expect.any(String),
      kind: "regenerate",
      resumed: false,
    });
    const resumed = hooks();
    await streamAndPersist(
      makeDeps(undefined, resumed),
      12,
      1,
      new AbortController(),
      undefined,
      undefined,
      undefined,
      undefined,
      { threadId: "chat-12-turn-k", turnKey: "k" },
      "resume",
    );
    expect(resumed.turnStart).toHaveBeenCalledWith(12, {
      turnKey: "k",
      kind: "resume",
      resumed: true,
    });
  });

  it("未注入 transcript：链路照常收尾（图执行 / 测试形态零变化）", async () => {
    const deps = makeDeps();
    await expect(
      streamAndPersist(deps, 12, 1, new AbortController()),
    ).resolves.toBeUndefined();
    expect(deps.emit).toHaveBeenCalledWith(12, { type: "finish" });
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run（`cd apps/tianshu-desktop` 后）：`rtk proxy npx vitest run tests/ai/dispatch-member-tool.test.ts tests/ai/chat-stream-transcript.test.ts`
Expected: FAIL —— `onMemberDone` 未被调用（dispatch）；`turnStart` 断言失败 / 多余实参（编排器）。

- [ ] **Step 3: 接线（逐文件，锚行为现款原文）**

**(a) `agent/dispatch-member-tool.ts`**

在 `DispatchMemberCallEvent` 接口之后新增：

```ts
/**
 * 成员派发收敛事件（TR 批 transcript subagent 行；HK 批 SubagentStart/Stop
 * 同源）：成功与失败两路都上报——onMemberCall 仅成功路径且只承载用量埋点
 */
export interface DispatchMemberDoneEvent {
  memberId: string;
  memberName: string;
  task: string;
  /** 当次请求内第几次派发尝试（1 起，成败皆计——与 onMemberCall 的 round 独立） */
  round: number;
  status: "done" | "error" | "aborted";
  /** 成功时的产出原文 */
  report?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs: number;
}
```

`DispatchMemberDeps` 末尾（`onMemberCall?: ...` 之后）新增：

```ts
  /** 成员派发收敛回调（TR 批 transcript）：成败皆报；缺席不报（测试） */
  onMemberDone?: (event: DispatchMemberDoneEvent) => void;
  /** 当次流中止信号在位判定（失败路径区分 aborted / error）；缺席按 error */
  isAborted?: () => boolean;
```

`makeDispatchMemberTool` 内 `let memberCallRound = 0;` 之后新增 `let memberDoneRound = 0;`；`execute` 整体替换为：

```ts
    execute: async (_ctx, args) => {
      // 精确匹配成员 id：查不到直接回文案（附可用 id 清单，不触模型调用）
      const member = deps.members.find((m) => m.id === args.member);
      if (!member) {
        const roster = deps.members.map((m) => m.id).join("、");
        return toolError(
          `团队中不存在成员「${args.member}」，可用成员：${roster}`,
        );
      }
      const startedAt = Date.now();
      // TR：收敛事件底稿——成败两路都在 finally 上报（status 按路径改写）
      let done: DispatchMemberDoneEvent = {
        memberId: member.id,
        memberName: member.name,
        task: args.task,
        round: (memberDoneRound += 1),
        status: "error",
        durationMs: 0,
      };
      try {
        // 产出原文直返（协议不变）：截断/汇总由主理人统筹（协作铁律 #2/#3）
        const { report, inputTokens, outputTokens } = await deps.runMember(
          member,
          args.task,
          args.context,
        );
        done = {
          ...done,
          status: "done",
          report,
          ...(inputTokens != null && outputTokens != null
            ? { inputTokens, outputTokens }
            : {}),
        };
        deps.onMemberCall?.({
          memberId: member.id,
          memberName: member.name,
          round: (memberCallRound += 1),
          durationMs: Date.now() - startedAt,
          ...(inputTokens != null && outputTokens != null
            ? { inputTokens, outputTokens }
            : {}),
        });
        return report;
      } catch (e) {
        done = {
          ...done,
          status: deps.isAborted?.() === true ? "aborted" : "error",
        };
        const message = e instanceof Error ? e.message : String(e);
        return toolError(`成员「${member.name}」执行失败（${message}）`);
      } finally {
        deps.onMemberDone?.({ ...done, durationMs: Date.now() - startedAt });
      }
    },
```

**(b) `agent/member-loop.ts`** —— `MemberAssembly` 的 `onMemberCall?: ...` 之后新增：

```ts
  /** 成员派发收敛回调（TR 批 transcript subagent 行；成败皆报） */
  onMemberDone?: (event: DispatchMemberDoneEvent) => void;
```

并确保该文件从 `./dispatch-member-tool` 的类型导入包含 `DispatchMemberDoneEvent`（现款已导入 `DispatchMemberCallEvent`，同一 import 语句追加）。

**(c) `chat/chat-toolset.ts`** —— `makeDispatchMemberTool({...})` 调用处，`onMemberCall: team.onMemberCall,` 之后新增两行：

```ts
      onMemberDone: team.onMemberDone,
      isAborted: () => team.abortSignal?.aborted === true,
```

**(d) `chat/chat-context-assembly.ts`** —— 顶部追加导入 `import { sessionTranscripts } from "./session-transcript";`；team 装配对象里 `onMemberCall: makeMemberCallRecorder({...}),` 之后新增：

```ts
            // TR：成员派发收敛 → transcript subagent 行（门面自吞错）
            onMemberDone: (event) =>
              void sessionTranscripts().recordSubagentEvent(sessionId, event),
```

（该处 `sessionId` 即同作用域内喂给 `makeMemberCallRecorder` 的变量。）

**(e) `chat/chat-stream-orchestrator.ts`**

- 追加类型导入（置于既有 `import type { AgentStreamOptions } ...` 旁）：

```ts
import type {
  TranscriptTurnEndInput,
  TranscriptTurnHooks,
  TurnKind,
} from "@tianshu/core/session-transcript";
```

- `StreamDeps` 末尾（`generateTitle(...)` 之后）新增：

```ts
  /** 会话记录回合钩子（TR 批）：起点 / 收尾留痕；缺席（测试 / 图执行）不记 */
  transcript?: TranscriptTurnHooks;
```

- 函数签名 `resume?: { threadId: string; turnKey: string },` 之后新增末位参数：

```ts
  turnKind: TurnKind = "send",
```

- `const threadId = resume?.threadId ?? chatThreadId(sessionId, turnKey);` 之后新增：

```ts
  // TR：回合起点（await 同步 + turn_start）——先于一切可抛错的预检，保证每个
  // 起点都有收尾；预检段抛错不经本函数 finally，由调用方 turnInterrupted 补记
  await deps.transcript?.turnStart(sessionId, {
    turnKey,
    kind: turnKind,
    resumed: Boolean(resume),
  });
```

- `try {` 之前新增：

```ts
  /** TR：回合收尾留痕素材（try 内算定，finally 消费） */
  let turnOutcome: Partial<TranscriptTurnEndInput> = {};
```

- 文件内（`streamAndPersist` 函数之外、其上方）新增辅助函数：

```ts
/** 落库返回行里的消息 id（替身返回非行对象时为 undefined） */
function messageIdOf(saved: unknown): number | undefined {
  return typeof saved === "object" &&
    saved !== null &&
    "id" in saved &&
    typeof saved.id === "number"
    ? saved.id
    : undefined;
}
```

- try 体内落库段：`const savedMessageId = messageIdOf(await deps.appendMessage({` …… `} satisfies AppendMessageParams);`（原 `await deps.appendMessage({...})` 改为接收返回值），并在紧随其后的 `const usage = usageFromBlocks(finalBlocks);` 之后新增：

```ts
    // TR：回合收尾留痕素材
    turnOutcome = {
      errorCode: result.errorCode,
      errorMessage: errorMessage || undefined,
      usage: usage ?? undefined,
      assistantMessageId: savedMessageId,
    };
```

（`savedMessageId` 须声明在该 `if (finalBlocks.length > 0 || result.errorCode) {` 块之前：`let savedMessageId: number | undefined;`。）

- `finally` 块末尾（`if (turnConcluded) { ... }` 整块之后）新增：

```ts
    // TR：回合收尾留痕（await 同步 + turn_end）——异常逃逸 interrupted / 用户
    // 中止 aborted / 错误轮 error / 其余 completed；钩子永不拒绝
    if (deps.transcript) {
      await deps.transcript.turnEnd(sessionId, {
        turnKey,
        status: !turnConcluded
          ? "interrupted"
          : abort.signal.aborted
            ? "aborted"
            : terminalChunk?.type === "error"
              ? "error"
              : "completed",
        durationMs: Date.now() - startedAt,
        ...turnOutcome,
      });
    }
```

**(f) `chat/chat.service.ts`**

- 追加导入：

```ts
import { sessionTranscripts } from "./session-transcript";
import type { TurnKind } from "@tianshu/core/session-transcript";
```

- `compactRound`：首句 `await this.sessions.updateSummary(sessionId, null, null);` 之后加 `void sessionTranscripts().recordCompact(sessionId, "clear");`；其下 `sendRound(...)` 调用补末位实参 `"compact"`（摘要轮的回合种类）；末句 `await this.sessions.updateSummary(sessionId, summaryText, last.id);` 之后加 `void sessionTranscripts().recordCompact(sessionId, trigger);`。
- `sendRound` 签名补末位参数 `turnKind: TurnKind = "send",`；末尾 `streamAndPersist` 调用补三实参：`params.systemContext,` 之后为 `undefined, undefined, turnKind`。
- `regenerate` 内 `truncateAfterAndStream(...)` 调用补末位实参 `sender,` 之后 `"regenerate"`；`editAndResend` 内同处补 `"editResend"`。
- `truncateAfterAndStream` 签名补 `turnKind: "regenerate" | "editResend" = "regenerate",`；函数体的 `await this.streamAndPersist(sessionId, userId, abort, sender);` **之前**新增：

```ts
    // TR：删尾留痕——显式 truncate（墓碑只标已录行）+ 编辑重发的改写以 rev+1
    // 重录 + 压缩点被删时记 clear 边界；先删库后写行，中间崩溃由对账兜底
    void sessionTranscripts().recordTruncate(sessionId, {
      reason: turnKind === "editResend" ? "editAndResend" : "regenerate",
      keepUpToMessageId: rows[keepUpToIndex]?.id ?? null,
      deletedMessageIds: tailIds,
      ...(turnKind === "editResend"
        ? { rewrittenMessageId: rows[keepUpToIndex]?.id }
        : {}),
      ...(compactedUpToId != null && tailIds.includes(compactedUpToId)
        ? { compactTrigger: "clear" as const }
        : {}),
    });
```

并把末句改为 `await this.streamAndPersist(sessionId, userId, abort, sender, undefined, undefined, DEFAULT_MAX_STEPS, undefined, turnKind);`。
- `resumeTurn` 内 `streamAndPersist(...)` 调用的 `{ threadId, turnKey },` 之后补 `"resume",`。
- 私有包装 `streamAndPersist(...)`：签名补 `turnKind: TurnKind = "send",`；deps 对象追加 `transcript: sessionTranscripts().turnHooks(),`；调用改为

```ts
    return streamAndPersist(
      { /* 既有 13 项 + transcript */ },
      sessionId,
      userId,
      abort,
      sender,
      overrides,
      requestSystem,
      maxSteps,
      resume,
      turnKind,
    ).catch(async (error: unknown) => {
      // TR：编排器收尾面之外的异常逃逸（预检段抛错）——未收尾回合补记
      // interrupted 后原样上抛（门面自吞错，不改既有错误传播）
      await sessionTranscripts().turnInterrupted(
        sessionId,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    });
```

**(g) `chat/session.repo.ts`**

- 追加导入 `import { sessionTranscripts } from "./session-transcript";`
- `appendMessage` 末尾 `return message;` 之前新增：

```ts
    // TR：会话记录投影（fire-and-forget，门面自吞错）——文件已在才追加
    void sessionTranscripts().touch(p.sessionId);
```

- `deleteSession` 事务 `$transaction([...])` 之后新增 `void sessionTranscripts().remove([id]);`；`deleteWorkspace` 事务之后新增 `void sessionTranscripts().remove(sessionIds);`。

**(h) `app-settings/settings.service.ts`** —— `settings:set` 处理器替换为：

```ts
    ipcMain.handle(
      "settings:set",
      async (_, name: string, value: string): Promise<void> => {
        await setAppOption(this.db, name, value);
        // TR：会话记录开关写入后丢弃读值缓存（下次使用重读生效）
        if (name === OPTION_NAMES.transcriptsEnabled) {
          invalidateTranscriptEnabled();
        }
      },
    );
```

并追加导入：`OPTION_NAMES`（并入现款自 `./option-store` 的导入）、`import { invalidateTranscriptEnabled } from "../ai/chat/session-transcript";`。

**(i) `Application.ts`** —— 追加导入 `import { sessionTranscripts } from "./domains/ai/chat/session-transcript";`；`sweepStaleTraces()` 整段之后新增：

```ts
    // TR：会话记录孤儿清扫（库里已无的会话文件；开关关闭时不动既有文件）
    void sessionTranscripts()
      .sweepOrphans()
      .then((count) => {
        if (count > 0) {
          Log.info(`transcripts 启动清扫：${count} 个孤儿记录文件已删除`);
        }
      })
      .catch((e) => Log.error("transcripts 清扫失败", e));
```

- [ ] **Step 4: 运行确认通过**

Run（`cd apps/tianshu-desktop` 后）：

```bash
rtk proxy npx vitest run tests/ai/dispatch-member-tool.test.ts tests/ai/chat-stream-transcript.test.ts tests/ai/session-transcript.test.ts tests/ai/chat-resume.test.ts tests/ai/chat-checkpoint.test.ts tests/ai/session-repo.test.ts tests/ai/settings.service.test.ts tests/ai/session-change-emit.test.ts
```

Expected: 全绿（新增 2 + 6 例；既有套件零改动）。随后对本任务改动的全部文件跑 `rtk proxy npx prettier --write <文件…>`，再跑一遍确认仍绿。

- [ ] **Step 5: 类型检查**

Run（`cd apps/tianshu-desktop` 后）：`rtk proxy npm run typecheck`
Expected: 退出码 0（三段均过）。

- [ ] **Step 6: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/agent/dispatch-member-tool.ts apps/tianshu-desktop/electron/domains/ai/agent/member-loop.ts apps/tianshu-desktop/electron/domains/ai/chat/chat-context-assembly.ts apps/tianshu-desktop/electron/domains/ai/chat/chat-toolset.ts apps/tianshu-desktop/electron/domains/ai/chat/chat-stream-orchestrator.ts apps/tianshu-desktop/electron/domains/ai/chat/chat.service.ts apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts apps/tianshu-desktop/electron/domains/app-settings/settings.service.ts apps/tianshu-desktop/electron/Application.ts apps/tianshu-desktop/tests/ai/dispatch-member-tool.test.ts apps/tianshu-desktop/tests/ai/chat-stream-transcript.test.ts
/usr/bin/git commit -m "feat(transcript): 桌面聊天链路接线——落库/删尾改写/压缩/回合起止/成员派发/删除面/启动清扫（TR-T7）"
```
---

### Task 8: IPC 通道、错误码、界面入口与设置开关（TR-T8）

**Files:**
- Modify: `packages/tianshu-protocol/src/chat-contract.ts`（`CHAT_BIZ_ERROR_CODES` 追加 9 码）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json`、`.../en-US/chat.json`（`errors` 9 条 + `task` 3 条 + `workspace` 2 条）
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json`、`.../en-US/settings.json`（`storage` 2 条）
- Modify: `apps/tianshu-desktop/electron/commons/ipc-channels.ts`（3 通道）
- Create: `apps/tianshu-desktop/electron/domains/ai/chat/session-transcript-ipc.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts`（`registerIpcHandlers` 末尾调用注册）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/api/session.api.ts`（3 方法）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/layout/components/SessionTreeTaskTreeItem.tsx`、`WorkspaceMenu.tsx`、`SessionTreeWorkspaceGroup.tsx`、`SessionTreePanel.tsx`（菜单入口）
- Modify: `apps/tianshu-desktop/src-react/domains/app-settings/components/StorageGroup.tsx`（开关）
- Test: Create: `apps/tianshu-desktop/tests/ai/session-transcript-ipc.test.ts`；既有 `tests/ai/chat-error-codes.test.ts` 守护错误码 ↔ 词表

**Interfaces:**
- Consumes: Task 6 门面（`reveal` / `exportFileName` / `exportToFile` / `importFromFile`）。
- Produces: 通道 `session:transcriptReveal(sessionId)` / `session:transcriptExport(sessionId): Promise<string | null>` / `session:transcriptImport(workspaceId): Promise<SessionRecord | null>`；渲染层 `SessionApi.transcriptReveal / transcriptExport / transcriptImport`；错误码 9 个；i18n 键见 Step 3。

- [ ] **Step 1: 写失败测试** —— `tests/ai/session-transcript-ipc.test.ts`

```ts
/**
 * 会话记录 IPC 通道单测（TR 批）：handleUser 捕获注册——断言三通道登记且
 * 全在 IPC_INVOKE_ALLOWLIST（渲染层 invoke 的通道类型由白名单推导），并
 * 验证取消对话框的静默返回与业务参数透传。门面以模块桩替身。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, userId: number, ...args: unknown[]) => unknown;

const captured = vi.hoisted(
  () => [] as Array<{ channel: string; handler: Handler }>,
);
const facade = vi.hoisted(() => ({
  reveal: vi.fn(async () => undefined),
  exportFileName: vi.fn(async () => "t-12.jsonl"),
  exportToFile: vi.fn(async () => undefined),
  importFromFile: vi.fn(async () => ({ id: 77 })),
}));

vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0.0" },
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: Handler) => {
    captured.push({ channel, handler });
  },
}));
vi.mock("../../electron/domains/ai/chat/session-transcript", () => ({
  sessionTranscripts: () => facade,
}));

import { dialog } from "electron";
import { IPC_INVOKE_ALLOWLIST } from "../../electron/commons/ipc-channels";
import { registerSessionTranscriptIpc } from "../../electron/domains/ai/chat/session-transcript-ipc";

registerSessionTranscriptIpc();

const handlerOf = (channel: string): Handler | undefined =>
  captured.find((item) => item.channel === channel)?.handler;

describe("session:transcript* 通道", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("三通道登记且全在白名单内；重复注册幂等", () => {
    const channels = captured.map((item) => item.channel).sort();
    expect(channels).toEqual([
      "session:transcriptExport",
      "session:transcriptImport",
      "session:transcriptReveal",
    ]);
    for (const channel of channels) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    registerSessionTranscriptIpc();
    expect(captured).toHaveLength(3);
  });

  it("reveal 透传会话 id 与 userId", async () => {
    await handlerOf("session:transcriptReveal")?.({}, 1, 12);
    expect(facade.reveal).toHaveBeenCalledWith(12, 1);
  });

  it("export：取消对话框返回 null；确认后以所选路径导出并回传路径", async () => {
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
      canceled: true,
      filePath: "",
    } as never);
    expect(await handlerOf("session:transcriptExport")?.({}, 1, 12)).toBeNull();
    expect(facade.exportToFile).not.toHaveBeenCalled();
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
      canceled: false,
      filePath: "/tmp/out.jsonl",
    } as never);
    expect(await handlerOf("session:transcriptExport")?.({}, 1, 12)).toBe(
      "/tmp/out.jsonl",
    );
    expect(facade.exportToFile).toHaveBeenCalledWith(12, 1, "/tmp/out.jsonl");
  });

  it("import：取消返回 null；确认后按工作空间导入并回传新会话", async () => {
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    } as never);
    expect(await handlerOf("session:transcriptImport")?.({}, 1, 3)).toBeNull();
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/tmp/in.jsonl"],
    } as never);
    expect(await handlerOf("session:transcriptImport")?.({}, 1, 3)).toEqual({
      id: 77,
    });
    expect(facade.importFromFile).toHaveBeenCalledWith(1, 3, "/tmp/in.jsonl");
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run（`cd apps/tianshu-desktop` 后）：`rtk proxy npx vitest run tests/ai/session-transcript-ipc.test.ts tests/ai/chat-error-codes.test.ts`
Expected: FAIL —— `Cannot find module '.../session-transcript-ipc'`；错误码测试此时仍绿（尚未加码）。

- [ ] **Step 3: 实现**

**(a) 协议错误码** —— `packages/tianshu-protocol/src/chat-contract.ts` 的 `CHAT_BIZ_ERROR_CODES` 在 `"APPROVAL_RESUME_FAILED",` 之后、`] as const;` 之前追加：

```ts
  // 会话记录（TR 批）：显示 / 导出 / 导入（session:transcript* 通道拒绝裸码；
  // TRANSCRIPT_LOCAL_ONLY 为渲染层远程态入口提示直用）
  "TRANSCRIPT_DISABLED",
  "TRANSCRIPT_UNAVAILABLE",
  "TRANSCRIPT_EXPORT_FAILED",
  "TRANSCRIPT_IMPORT_FAILED",
  "TRANSCRIPT_LOCAL_ONLY",
  "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT",
  "TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA",
  "TRANSCRIPT_IMPORT_CORRUPT_LINES",
  "TRANSCRIPT_IMPORT_EMPTY",
```

**(b) i18n**（四处锚点替换，zh/en 同批）

`zh-CN/chat.json` `errors` 末条改为（追加逗号 + 9 条）：

```json
    "RESUME_THREAD_LOST": "恢复点已丢失，原轮次无法继续（可直接重新发送消息）",
    "TRANSCRIPT_DISABLED": "会话记录文件已关闭，可在「设置 → 存储」中开启",
    "TRANSCRIPT_UNAVAILABLE": "会话记录文件暂不可用",
    "TRANSCRIPT_EXPORT_FAILED": "导出会话记录失败",
    "TRANSCRIPT_IMPORT_FAILED": "导入会话记录失败",
    "TRANSCRIPT_LOCAL_ONLY": "会话记录的显示、导出与导入仅在本地主机可用",
    "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT": "不是天枢会话记录文件（首行须为 session_meta）",
    "TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA": "会话记录格式版本不受支持，请升级应用后再导入",
    "TRANSCRIPT_IMPORT_CORRUPT_LINES": "会话记录文件中有损坏的行，无法导入",
    "TRANSCRIPT_IMPORT_EMPTY": "会话记录文件中没有可导入的消息"
```

`en-US/chat.json` `errors` 末条改为：

```json
    "RESUME_THREAD_LOST": "Resume point lost; the interrupted turn cannot be continued (send a new message instead)",
    "TRANSCRIPT_DISABLED": "Session transcript files are turned off. Enable them under Settings → Storage",
    "TRANSCRIPT_UNAVAILABLE": "The session transcript file is currently unavailable",
    "TRANSCRIPT_EXPORT_FAILED": "Failed to export the session transcript",
    "TRANSCRIPT_IMPORT_FAILED": "Failed to import the session transcript",
    "TRANSCRIPT_LOCAL_ONLY": "Showing, exporting and importing session transcripts is only available on the local host",
    "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT": "Not a Tianshu session transcript (the first line must be session_meta)",
    "TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA": "Unsupported transcript schema version; upgrade the app before importing",
    "TRANSCRIPT_IMPORT_CORRUPT_LINES": "The transcript contains corrupted lines and cannot be imported",
    "TRANSCRIPT_IMPORT_EMPTY": "The transcript contains no messages to import"
```

`zh-CN/chat.json` `task`：`"openFolder": "打开文件夹",` 之后追加

```json
    "revealTranscript": "显示会话记录文件",
    "exportTranscript": "导出会话记录",
    "exportTranscriptDone": "会话记录已导出",
```

`en-US/chat.json` `task`：`"openFolder": "Open Folder",` 之后追加

```json
    "revealTranscript": "Reveal Transcript File",
    "exportTranscript": "Export Transcript",
    "exportTranscriptDone": "Transcript exported",
```

`zh-CN/chat.json` `workspace`：`"unbindDirectory": "解绑目录",` 之后追加

```json
    "importTranscript": "导入会话记录…",
    "importTranscriptDone": "会话记录已导入",
```

`en-US/chat.json` `workspace`：`"unbindDirectory": "Unbind Directory",` 之后追加

```json
    "importTranscript": "Import Transcript…",
    "importTranscriptDone": "Transcript imported",
```

`zh-CN/settings.json` `storage` 末条改为：

```json
    "dataRootNotAbsolute": "数据目录必须为绝对路径",
    "transcriptsEnabled": "会话记录文件",
    "transcriptsEnabledDesc": "将每个会话逐行保存为 JSONL 文件，供外部工具读取与 Hook 使用；关闭后不再写入，既有文件保留"
```

`en-US/settings.json` `storage` 末条改为：

```json
    "dataRootNotAbsolute": "Data directory must be an absolute path",
    "transcriptsEnabled": "Session transcript files",
    "transcriptsEnabledDesc": "Save each session as a line-by-line JSONL file for external tools and hooks; turning this off stops new writes and keeps existing files"
```

**(c) 通道白名单** —— `electron/commons/ipc-channels.ts` 的 `"session:setApp",` 之后追加：

```ts
  // 会话记录（TR 批）：显示 / 导出 / 导入——仅本地主机
  "session:transcriptReveal",
  "session:transcriptExport",
  "session:transcriptImport",
```

**(d) 新建 `electron/domains/ai/chat/session-transcript-ipc.ts`**

```ts
/**
 * 会话记录 IPC 通道（TR 批，spec 2026-12-19 §4.6）：显示 / 导出 / 导入三项
 * 仅本地主机可用——远程态由渲染层入口提示（TRANSCRIPT_LOCAL_ONLY），不走
 * 本通道。对话框交互只在本文件；业务在 session-transcript.ts；门面以错误
 * 码拒绝，渲染层经 mapIpcError 映射文案。取消对话框一律返回 null（静默）。
 */
import { dialog } from "electron";
import { handleUser } from "../../../commons/ipc-user";
import { sessionTranscripts } from "./session-transcript";
import type { SessionRecord } from "../../../../src-react/domains/ai/api/session.api";

const JSONL_FILTER = [{ name: "JSONL", extensions: ["jsonl"] }];

let registered = false;

/** 进程内幂等注册（SessionRepository.registerIpcHandlers 调用） */
export function registerSessionTranscriptIpc(): void {
  if (registered) {
    return;
  }
  registered = true;
  handleUser("session:transcriptReveal", async (_, userId, sessionId: number) => {
    await sessionTranscripts().reveal(sessionId, userId);
  });
  handleUser(
    "session:transcriptExport",
    async (_, userId, sessionId: number): Promise<string | null> => {
      const service = sessionTranscripts();
      // 缺省文件名取自会话标题（同时完成归属校验与 await 同步）
      const fileName = await service.exportFileName(sessionId, userId);
      const { canceled, filePath } = await dialog.showSaveDialog({
        defaultPath: fileName,
        filters: JSONL_FILTER,
      });
      if (canceled || !filePath) {
        return null;
      }
      await service.exportToFile(sessionId, userId, filePath);
      return filePath;
    },
  );
  handleUser(
    "session:transcriptImport",
    async (_, userId, workspaceId: number): Promise<SessionRecord | null> => {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters: JSONL_FILTER,
      });
      if (canceled || filePaths.length === 0) {
        return null;
      }
      return sessionTranscripts().importFromFile(userId, workspaceId, filePaths[0]);
    },
  );
}
```

**(e) 注册点** —— `session.repo.ts` 追加导入 `import { registerSessionTranscriptIpc } from "./session-transcript-ipc";`；`registerIpcHandlers()` 末尾（`message:search` 的 `handleUser(...)` 之后）追加一行 `registerSessionTranscriptIpc();`。

**(f) 渲染层 API** —— `session.api.ts` 的 `SessionApi` 类末尾（`markRead` 方法之后）追加：

```ts
  /** 会话记录（TR 批）：以下三项仅本地主机可用——远程态由入口提示，不走
   *  routeInvoke（远程主机无对应端点，见 spec §10） */
  static async transcriptReveal(sessionId: number): Promise<void> {
    return invoke<void>("session:transcriptReveal", sessionId);
  }

  /** 导出会话记录；用户取消保存对话框返回 null */
  static async transcriptExport(sessionId: number): Promise<string | null> {
    return invoke<string | null>("session:transcriptExport", sessionId);
  }

  /** 导入会话记录到指定工作空间；用户取消选择返回 null */
  static async transcriptImport(
    workspaceId: number,
  ): Promise<SessionRecord | null> {
    return invoke<SessionRecord | null>("session:transcriptImport", workspaceId);
  }
```

**(g) 会话菜单两项** —— `SessionTreeTaskTreeItem.tsx`

- `lucide-react` 导入追加 `Download`、`FileText`（按字母序插入）；
- `import { type SessionRecord } from "../../api/session.api";` 改为 `import SessionApi, { type SessionRecord } from "../../api/session.api";`；
- 追加导入 `import { useHostStore } from "../../host-routing/host.store";`；
- `const unreadBadge = ...;` 之后新增：

```tsx
  // 会话记录两项（TR 批）：仅本地主机；远程态点击给提示（禁用项挂不了
  // 提示——照「分享任务」comingSoon 先例）
  const remoteHost = useHostStore((s) => s.activeHost.kind !== "local");
  const runTranscriptAction = (action: () => Promise<unknown>) => {
    if (remoteHost) {
      toast.info(t("chat:errors.TRANSCRIPT_LOCAL_ONLY"));
      return;
    }
    action().catch((e) => toast.error(mapIpcError(e)));
  };
  const revealTranscript = () =>
    runTranscriptAction(() => SessionApi.transcriptReveal(session.id));
  const exportTranscript = () =>
    runTranscriptAction(async () => {
      if (await SessionApi.transcriptExport(session.id)) {
        toast.success(t("chat:task.exportTranscriptDone"));
      }
    });
```

- 在「打开文件夹」`<DropdownMenuItem …>…</DropdownMenuItem>` 整块之后、紧随其后的 `<DropdownMenuSeparator />` 之前插入：

```tsx
          <DropdownMenuItem onClick={revealTranscript}>
            <FileText className="mr-2 h-4 w-4" />
            {t("chat:task.revealTranscript")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={exportTranscript}>
            <Download className="mr-2 h-4 w-4" />
            {t("chat:task.exportTranscript")}
          </DropdownMenuItem>
```

**(h) 导入入口** —— `WorkspaceMenu.tsx`：`lucide-react` 导入追加 `FileUp`；props 接口与解构追加 `onImportTranscript?: () => void;`；`{workspace && (<> … </>)}` 块内解绑项之后追加：

```tsx
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onImportTranscript}>
              <FileUp className="mr-2 h-4 w-4" />
              {t("chat:workspace.importTranscript")}
            </DropdownMenuItem>
```

`SessionTreeWorkspaceGroup.tsx`：`WorkspaceGroupProps` 追加 `onImportTranscript?: (workspaceId: number) => void;` 并解构；`<WorkspaceMenu …/>` 追加 `onImportTranscript={() => onImportTranscript?.(workspace.id)}`。

`SessionTreePanel.tsx`：追加导入 `import { remoteConnId } from "@/domains/ai/host-routing/host-route";`；`handleBindDirectory` 之后新增（`t` 取自组件内既有 `useTranslation`，依赖数组照 exhaustive-deps 规则填写）：

```tsx
  /** 导入会话记录（TR 批）：仅本地主机；选文件 → 主进程重建活链为新会话 →
   *  切过去。取消选文件返回 null 静默；失败经错误码词表提示 */
  const handleImportTranscript = useCallback(
    async (workspaceId: number) => {
      if (remoteConnId() !== null) {
        toast.info(t("chat:errors.TRANSCRIPT_LOCAL_ONLY"));
        return;
      }
      try {
        const session = await SessionApi.transcriptImport(workspaceId);
        if (!session) {
          return;
        }
        await invalidateSessions();
        selectSession(session.id);
        toast.success(t("chat:workspace.importTranscriptDone"));
      } catch (e) {
        handleError(e);
      }
    },
    [invalidateSessions, selectSession, handleError, t],
  );
```

并把 `onImportTranscript={handleImportTranscript}` 传给空间组的 `<WorkspaceGroup …/>`（`onManageUnbind={setUnbindingWorkspace}` 旁）。

**(i) 设置开关** —— `StorageGroup.tsx`

- 导入追加：`import { parseBoolOption, toOptionMap } from "../model/app-options";`（现款仅导入 `toOptionMap`，扩为两者）、`import { useSaveOrRevert } from "../model/use-save-or-revert";`、`import SettingSwitchRow from "./SettingSwitchRow";`
- `const WORKSPACE_PATH_KEY = "workspacePath";` 之后追加 `const TRANSCRIPTS_ENABLED_KEY = "transcriptsEnabled";`
- 组件内：`const [retention, setRetention] = ...` 之后追加

```tsx
  // 会话记录文件开关（TR 批）：缺省开；勾选即 settings:set 持久化
  const [transcriptsEnabled, setTranscriptsEnabled] = useState(true);
  const saveOrRevert = useSaveOrRevert();
```

- 初始载入 `.then(([storage, items, root, retentionConfig]) => { … })` 内 `setRetention(retentionConfig);` 之后追加 `setTranscriptsEnabled(parseBoolOption(toOptionMap(items)[TRANSCRIPTS_ENABLED_KEY], true));`
- JSX「数据目录」整块（第一个 `</div>` 收口处，即 `{pendingRestart && (…)}` 所在块的结束标签）之后、「执行历史保留」注释之前插入：

```tsx
      {/* 会话记录文件（TR 批）：开关即存；关闭只停写入，既有文件保留 */}
      <SettingSwitchRow
        label="settings:storage.transcriptsEnabled"
        description="settings:storage.transcriptsEnabledDesc"
        checked={transcriptsEnabled}
        onCheckedChange={(enabled) => {
          setTranscriptsEnabled(enabled);
          saveOrRevert(
            SettingsApi.set(TRANSCRIPTS_ENABLED_KEY, String(enabled)),
            () => setTranscriptsEnabled(!enabled),
          );
        }}
      />
```

- [ ] **Step 4: 运行确认通过**

Run（`cd apps/tianshu-desktop` 后）：

```bash
rtk proxy npx vitest run tests/ai/session-transcript-ipc.test.ts tests/ai/chat-error-codes.test.ts tests/ai/session-tree-panel.test.tsx tests/ai/app-settings-retention.test.tsx tests/ai/session-repo.test.ts
```

Expected: 全绿（新增 4 例；错误码词表双向守护覆盖 9 个新码）。随后对本任务改动的 `.ts/.tsx` 文件跑 `rtk proxy npx prettier --write <文件…>`，再跑一遍确认仍绿。

- [ ] **Step 5: 类型检查**

Run（`cd apps/tianshu-desktop` 后）：`rtk proxy npm run typecheck`
Expected: 退出码 0（`invoke("session:transcriptReveal", …)` 能过编译即证明通道已登记白名单）。

- [ ] **Step 6: 提交**

```bash
/usr/bin/git add packages/tianshu-protocol/src/chat-contract.ts apps/tianshu-desktop/src-react/i18n/locales/zh-CN/chat.json apps/tianshu-desktop/src-react/i18n/locales/en-US/chat.json apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json apps/tianshu-desktop/electron/commons/ipc-channels.ts apps/tianshu-desktop/electron/domains/ai/chat/session-transcript-ipc.ts apps/tianshu-desktop/electron/domains/ai/chat/session.repo.ts apps/tianshu-desktop/src-react/domains/ai/api/session.api.ts apps/tianshu-desktop/src-react/domains/ai/layout/components/SessionTreeTaskTreeItem.tsx apps/tianshu-desktop/src-react/domains/ai/layout/components/WorkspaceMenu.tsx apps/tianshu-desktop/src-react/domains/ai/layout/components/SessionTreeWorkspaceGroup.tsx apps/tianshu-desktop/src-react/domains/ai/layout/components/SessionTreePanel.tsx apps/tianshu-desktop/src-react/domains/app-settings/components/StorageGroup.tsx apps/tianshu-desktop/tests/ai/session-transcript-ipc.test.ts
/usr/bin/git commit -m "feat(transcript): 显示/导出/导入入口、IPC 通道、错误码词表与设置开关（TR-T8）"
```
---

### Task 9: 无头服务端同构接线（TR-T9）

**Files:**
- Create: `apps/tianshu-server/src/core/session-transcript.service.ts`
- Modify: `apps/tianshu-server/src/core/chat-core.module.ts`（提供者工厂 + 导出）
- Modify: `apps/tianshu-server/src/core/chat-runner.service.ts`（构造注入、appendMessage / regenerate / editAndResend / compact / resumeTurn / 私有包装与 streamDeps）
- Modify: `apps/tianshu-server/src/core/chat/chat-stream-orchestrator.ts`（`ChatStreamDeps.transcript` + `turnKind` + 回合起止）
- Modify: `apps/tianshu-server/src/modules/session/session.repository.ts`（可选注入 + `delete` 删文件）
- Test: Create: `apps/tianshu-server/test/core/session-transcript.spec.ts`

**Interfaces:**
- Consumes: `@tianshu/core/dist/session-transcript`（`SessionTranscriptProjector`、`TRANSCRIPT_DIR_NAME`、`TranscriptTurnHooks` 等）；`test/support/chat-fixture.ts` 的 `makeDirs` / `seedSession`、`test/support/test-db.ts` 的 `createTestDb`、`test/helpers/scripted-chat-model.ts` 的 `ScriptedChatModel`。
- Produces:
  - `SessionTranscriptOptions { dataRoot: string; appVersion: string }`、令牌 `SESSION_TRANSCRIPT_OPTIONS`
  - `SessionTranscriptService`：`touch` / `recordTruncate` / `recordCompact` / `turnHooks` / `turnInterrupted` / `remove` / `sweepOrphans`（`OnModuleInit` 启动清扫）
  - `ChatRunnerService` 构造器第三参（可选）；`SessionRepository` 构造器第二参（可选）——既有测试的两参 / 单参构造零改动。

- [ ] **Step 0: 一次性环境装配**（worktree 首次跑服务端测试前；主树路径仅作只读依赖来源，写入全部落在 worktree 内）

```bash
W=/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks
cd "$W" && rtk proxy npm --prefix packages/tianshu-core run build
S="$W/apps/tianshu-server"
mkdir -p "$S/node_modules/@tianshu" "$S/node_modules/@prisma"
ln -sfn ../../../../packages/tianshu-core "$S/node_modules/@tianshu/core"
ln -sfn ../../../../packages/tianshu-protocol "$S/node_modules/@tianshu/protocol"
cp -R /Users/hjx/workspace/mirror/apps/tianshu-server/node_modules/@prisma/client "$S/node_modules/@prisma/client"
ln -sfn /Users/hjx/workspace/mirror/apps/tianshu-server/node_modules/esbuild "$S/node_modules/esbuild"
cd "$S" && node /Users/hjx/workspace/mirror/apps/tianshu-server/node_modules/prisma/build/index.js generate
```

说明：`@tianshu/*` 四层相对软链指 worktree 包（消费 worktree 构建的 dist）；`@prisma/client` 拷贝主树服务端本地桩后在 worktree 内生成（**勿用 `npx prisma`**——根提升的是桌面端 prisma 7，对服务端 v6 schema 报 P1012）。验证：`ls -la "$S/node_modules/@tianshu"` 两条链接指向 `packages/tianshu-core` / `packages/tianshu-protocol`，且 `"$S/node_modules/@prisma/client/.prisma/client"` 已生成。

- [ ] **Step 1: 写失败测试** —— `test/core/session-transcript.spec.ts`

```ts
// 会话记录（transcript）无头端接线（TR 批，spec 2026-12-19 §4.7 裁定 A9）：
// 真临时库 + scripted 假模型驱动 ChatRunnerService 全链——锚定接线点与落盘
// 行序：run 回合（meta → user → turn_start → assistant → turn_end）、
// regenerate / editAndResend 的显式 truncate（编辑重发 rev 2 重录）、compact
// 两处 compact_boundary、SessionRepository.delete 删文件、启动清扫孤儿。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseTranscriptText } from '@tianshu/core/dist/session-transcript';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { SessionRepository } from 'src/modules/session/session.repository';
import { ScriptedChatModel, type StepScript } from '../helpers/scripted-chat-model';
import { createTestDb, type TestDb } from '../support/test-db';
import { makeDirs, seedSession, type TestDirs } from '../support/chat-fixture';

const say = (delta: string): StepScript => ({ steps: [{ kind: 'text', delta }] });

describe('会话记录无头端接线', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-transcript-');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  const fileOf = (sessionId: number): string =>
    path.join(dirs.dataRoot, 'transcripts', `${sessionId}.jsonl`);
  const recordsOf = (sessionId: number) =>
    parseTranscriptText(readFileSync(fileOf(sessionId), 'utf8')).records;
  const typesOf = (sessionId: number) =>
    recordsOf(sessionId).map((record) => record.type);

  function makeTranscriptRunner(scripts: StepScript[]): {
    runner: ChatRunnerService;
    transcripts: SessionTranscriptService;
  } {
    const model = new ScriptedChatModel(scripts);
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
    });
    const runner = new ChatRunnerService(
      db.prisma,
      {
        modelFactory: () => model,
        config: () => ({
          dataRoot: dirs.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        }),
      },
      transcripts,
    );
    return { runner, transcripts };
  }

  it('run 一轮：文件在位，行序 meta → user → turn_start → assistant → turn_end', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeTranscriptRunner([say('你好')]);
    await runner.run({ sessionId: session.id, content: '打个招呼' });
    expect(existsSync(fileOf(session.id))).toBe(true);
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'user',
      'turn_start',
      'assistant',
      'turn_end',
    ]);
    const end = recordsOf(session.id)[4] as { status: string; durationMs?: number };
    expect(end.status).toBe('completed');
    expect(end.durationMs).toBeGreaterThanOrEqual(0);
  }, 15000);

  it('regenerate：显式 truncate 留痕（旧回答保留在记录里）后重跑', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeTranscriptRunner([say('第一版'), say('第二版')]);
    await runner.run({ sessionId: session.id, content: '问题' });
    const rows = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id },
      orderBy: { id: 'asc' },
      select: { id: true, role: true },
    });
    await runner.regenerate({ sessionId: session.id });
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'user',
      'turn_start',
      'assistant',
      'turn_end',
      'truncate',
      'turn_start',
      'assistant',
      'turn_end',
    ]);
    const truncate = recordsOf(session.id)[5] as {
      reason: string;
      deletedMessageIds: number[];
      keepUpToMessageId: number | null;
    };
    expect(truncate).toEqual({
      reason: 'regenerate',
      deletedMessageIds: [rows[1].id],
      keepUpToMessageId: rows[0].id,
    });
  }, 15000);

  it('editAndResend：显式 truncate + 改写的 user 行以 rev 2 重录', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeTranscriptRunner([say('旧答'), say('新答')]);
    await runner.run({ sessionId: session.id, content: '旧问' });
    const user = await db.prisma.messageRecord.findFirstOrThrow({
      where: { sessionId: session.id, role: 'user' },
      select: { id: true },
    });
    await runner.editAndResend({
      sessionId: session.id,
      messageId: user.id,
      content: '新问',
    });
    expect(typesOf(session.id).slice(4)).toEqual([
      'turn_end',
      'truncate',
      'user',
      'turn_start',
      'assistant',
      'turn_end',
    ]);
    const rewritten = recordsOf(session.id)[6] as {
      messageId: number;
      rev?: number;
    };
    expect(rewritten).toMatchObject({ messageId: user.id, rev: 2 });
  }, 15000);

  it('compact：清态与回填两处 compact_boundary（clear / manual）', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeTranscriptRunner([say('摘要正文')]);
    await runner.compact({ sessionId: session.id });
    const boundaries = recordsOf(session.id)
      .filter((record) => record.type === 'compact_boundary')
      .map((record) => (record as { trigger: string; summary: string | null }).trigger);
    expect(boundaries).toEqual(['clear', 'manual']);
    expect(typesOf(session.id).at(-1)).toBe('compact_boundary');
  }, 15000);

  it('删除会话即删文件；启动清扫删库里已无的会话文件', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, transcripts } = makeTranscriptRunner([say('留痕')]);
    await runner.run({ sessionId: session.id, content: 'hello' });
    expect(existsSync(fileOf(session.id))).toBe(true);
    writeFileSync(fileOf(999_001), '');
    expect(await transcripts.sweepOrphans()).toBe(1);
    expect(existsSync(fileOf(999_001))).toBe(false);
    await new SessionRepository(db.prisma, transcripts).delete(session.id);
    expect(existsSync(fileOf(session.id))).toBe(false);
  }, 15000);
});
```

- [ ] **Step 2: 运行确认失败**

Run（`cd apps/tianshu-server` 后）：`rtk proxy npx jest test/core/session-transcript.spec.ts`
Expected: FAIL —— `Cannot find module 'src/core/session-transcript.service'`。

- [ ] **Step 3: 实现 `session-transcript.service.ts`**

```ts
/**
 * 会话记录（transcript）无头端门面（TR 批，spec 2026-12-19 §4.7 裁定 A9）：
 * 以 Nest 提供者包 core 投影器——接线点与桌面一一对应（ChatRunnerService
 * 的落库 / 删尾改写 / 压缩 / 回合起止、SessionRepository.delete）。无开关
 * （恒开）、无导入导出端点。失败不外抛：投影器自吞错，本类只接 warn 日志。
 */
import {
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import path from 'node:path';
import { ConfigService } from '@nestjs/config';
import {
  SessionTranscriptProjector,
  TRANSCRIPT_DIR_NAME,
  type CompactRecordTrigger,
  type TranscriptDb,
  type TranscriptTurnHooks,
  type TruncateInput,
} from '@tianshu/core/dist/session-transcript';
import { PrismaService } from 'src/commons/database/prisma.service';
import { TianshuConfig } from 'src/commons/config/tianshu-config.entity';
import { TianshuConfig as TianshuConfigEntity } from 'src/commons/config/tianshu-config.entity';
import { SwaggerConfig } from 'src/commons/config/swagger-config.entity';
import { resolveDataRoot } from 'src/commons/util/path.util';

/** 门面装配参数（ChatCoreModule 工厂按 config 装配；jest 直构时显式传入） */
export interface SessionTranscriptOptions {
  dataRoot: string;
  appVersion: string;
}

export const SESSION_TRANSCRIPT_OPTIONS = Symbol('SESSION_TRANSCRIPT_OPTIONS');

type TranscriptPrisma = Pick<PrismaService, 'sessionRecord' | 'messageRecord'>;

/** Prisma 委托 → 投影器库访问面（服务端模型名为 SessionRecord / MessageRecord） */
function transcriptDbOf(db: TranscriptPrisma): TranscriptDb {
  return {
    session: {
      findUnique: (args) => db.sessionRecord.findUnique(args),
      findMany: (args) => db.sessionRecord.findMany(args),
    },
    message: {
      findMany: (args) => db.messageRecord.findMany(args),
      findIds: (args) =>
        db.messageRecord.findMany({
          where: args.where,
          select: { id: true },
          orderBy: { id: 'asc' },
        }),
    },
  };
}

async function workspaceDirectoryOf(
  db: Pick<PrismaService, 'workspace'>,
  workspaceId: number | null,
): Promise<string | null> {
  if (workspaceId === null) {
    return null;
  }
  const row = await db.workspace.findFirst({
    where: { id: workspaceId },
    select: { directoryPath: true },
  });
  return row?.directoryPath ?? null;
}

@Injectable()
export class SessionTranscriptService implements OnModuleInit {
  private readonly logger = new Logger(SessionTranscriptService.name);
  private readonly projector: SessionTranscriptProjector;

  constructor(
    prisma: PrismaService,
    @Optional()
    @Inject(SESSION_TRANSCRIPT_OPTIONS)
    options?: SessionTranscriptOptions,
  ) {
    const resolved: SessionTranscriptOptions = options ?? {
      dataRoot: '~/.tianshu-server',
      appVersion: '',
    };
    this.projector = new SessionTranscriptProjector({
      db: transcriptDbOf(prisma),
      dir: path.join(resolveDataRoot(resolved.dataRoot), TRANSCRIPT_DIR_NAME),
      appVersion: () => resolved.appVersion,
      // 服务端无开关（恒开）：spec §4.7
      isEnabled: async () => true,
      sessionCwd: (workspaceId) => workspaceDirectoryOf(prisma, workspaceId),
      warn: (message, error) =>
        this.logger.warn(
          `${message}: ${error instanceof Error ? error.message : String(error)}`,
        ),
    });
  }

  /** 启动清扫：删库里已不存在的会话文件（fire-and-forget，投影器自吞错） */
  onModuleInit(): void {
    void this.projector.sweepOrphans();
  }

  /** 消息落库触发点（fire-and-forget）：文件已在才追加 */
  touch(sessionId: number): Promise<void> {
    return this.projector.touch(sessionId);
  }

  recordTruncate(sessionId: number, input: TruncateInput): Promise<void> {
    return this.projector.recordTruncate(sessionId, input);
  }

  /** 压缩态变更（fire-and-forget）：同步并携显式 trigger */
  recordCompact(sessionId: number, trigger: CompactRecordTrigger): Promise<void> {
    return this.projector
      .sync(sessionId, { compactTrigger: trigger })
      .then(() => undefined);
  }

  /** 回合起止钩子（注入 ChatStreamDeps.transcript；投影器自身即满足） */
  turnHooks(): TranscriptTurnHooks {
    return this.projector;
  }

  /** 编排器收尾面之外的异常逃逸：未收尾回合补记 interrupted */
  turnInterrupted(sessionId: number, errorMessage?: string): Promise<void> {
    return this.projector.turnInterrupted(sessionId, errorMessage);
  }

  /** 删会话即删文件并弃索引（best-effort） */
  remove(sessionIds: readonly number[]): Promise<void> {
    return this.projector.remove(sessionIds);
  }

  /** 删除库里已不存在的会话的记录文件；返回删除数 */
  sweepOrphans(): Promise<number> {
    return this.projector.sweepOrphans();
  }
}
```

- [ ] **Step 4: 接线（逐文件）**

**(a) `chat-core.module.ts`**

- 追加导入：

```ts
import { SwaggerConfig } from 'src/commons/config/swagger-config.entity';
import {
  SESSION_TRANSCRIPT_OPTIONS,
  SessionTranscriptService,
  type SessionTranscriptOptions,
} from './session-transcript.service';
```

- `providers` 数组在 `SecurityGateInstaller,` 之前插入：

```ts
  {
    provide: SESSION_TRANSCRIPT_OPTIONS,
    inject: [ConfigService],
    useFactory: (configService: ConfigService): SessionTranscriptOptions => ({
      dataRoot: resolveDataRoot(
        configService.get<TianshuConfig>(
          'tianshu',
          TianshuConfigEntity.getDefault(),
        ).dataRoot,
      ),
      appVersion: String(
        configService.get<SwaggerConfig>('swagger', SwaggerConfig.getDefault())
          .version,
      ),
    }),
  },
  SessionTranscriptService,
```

- `exports: [ChatRunnerService]` 改为 `exports: [ChatRunnerService, SessionTranscriptService]`。

**(b) `chat-runner.service.ts`**

- 追加导入：

```ts
import { SessionTranscriptService } from './session-transcript.service';
import type { TurnKind } from '@tianshu/core/dist/session-transcript';
```

- 构造器在 `deps: ChatRunnerDeps = {},` 之后新增末位参数：

```ts
    // TR：会话记录门面（ChatCoreModule 提供；测试直构可缺省——记录面零介入）
    @Optional()
    private readonly transcripts?: SessionTranscriptService,
```

- 私有 `appendMessage` 末尾（刷新 `lastMessageAt` 的 `update` 之后）新增：

```ts
    // TR：会话记录投影（fire-and-forget，投影器自吞错）——文件已在才追加
    void this.transcripts?.touch(message.sessionId);
```

- `regenerate`：`deleteMany` 之后新增

```ts
      // TR：删尾留痕——显式 truncate（保留边界 = 目标 assistant 之前最近一条 user）
      void this.transcripts?.recordTruncate(options.sessionId, {
        reason: 'regenerate',
        keepUpToMessageId:
          rows
            .filter((row) => row.id < targetId && row.role === 'user')
            .map((row) => row.id)
            .pop() ?? null,
        deletedMessageIds: rows
          .filter((row) => row.id >= targetId)
          .map((row) => row.id),
      });
```

  其下 `streamAndPersist(...)` 调用补末位实参：`onChunk: options.onChunk }, undefined, 'regenerate');`（原为 `onChunk: options.onChunk });`）。
- `editAndResend`：事务之前新增

```ts
      // TR：被删尾部的消息 id（显式 truncate 墓碑需要；对账兜底之外的精确留痕）
      const tail = await this.prisma.messageRecord.findMany({
        where: { sessionId: options.sessionId, id: { gt: target.id } },
        select: { id: true },
      });
```

  事务之后新增

```ts
      // TR：删尾留痕——显式 truncate + 改写的 user 行以 rev+1 重录
      void this.transcripts?.recordTruncate(options.sessionId, {
        reason: 'editAndResend',
        keepUpToMessageId: target.id,
        deletedMessageIds: tail.map((row) => row.id),
        rewrittenMessageId: target.id,
      });
```

  其下 `streamAndPersist(...)` 调用补末位实参 `undefined, 'editResend'`。
- `compact`：清态 `sessionRecord.update` 之后新增 `void this.transcripts?.recordCompact(options.sessionId, 'clear');`；摘要轮 `streamAndPersist(...)` 调用补末位实参 `undefined, 'compact'`；回填 `sessionRecord.update` 之后新增 `void this.transcripts?.recordCompact(options.sessionId, 'manual');`。
- `resumeTurn`：`streamAndPersist(...)` 调用的 `{ threadId, turnKey },` 之后补 `'resume',`。
- 私有包装替换为：

```ts
  private streamAndPersist(
    sessionId: number,
    userId: number,
    abort: AbortController,
    options: ChatRunnerRunOptions,
    resume?: { threadId: string; turnKey: string },
    turnKind: TurnKind = 'send',
  ): Promise<void> {
    return streamAndPersist(
      sessionId,
      userId,
      abort,
      options,
      resume,
      this.streamDeps(),
      turnKind,
    ).catch(async (error: unknown) => {
      // TR：编排器收尾面之外的异常逃逸（预检段抛错）——未收尾回合补记
      // interrupted 后原样上抛（门面自吞错，不改既有错误传播）
      await this.transcripts?.turnInterrupted(
        sessionId,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    });
  }
```

- `streamDeps()` 返回对象在 `voidApprovals: ...` 之后追加：

```ts
      // TR：回合起止钩子（门面缺席 = 测试直构，记录面零介入）
      ...(this.transcripts ? { transcript: this.transcripts.turnHooks() } : {}),
```

**(c) `core/chat/chat-stream-orchestrator.ts`**

- 追加类型导入：`import type { TranscriptTurnEndInput, TranscriptTurnHooks, TurnKind } from '@tianshu/core/dist/session-transcript';`
- `ChatStreamDeps` 末尾新增：

```ts
  /** 会话记录回合钩子（TR 批）：起点 / 收尾留痕；缺席（测试直构）不记 */
  transcript?: TranscriptTurnHooks;
```

- 函数签名末位参数 `deps: ChatStreamDeps,` 之后新增 `turnKind: TurnKind = 'send',`。
- `const threadId = resume?.threadId ?? chatThreadId(sessionId, turnKey);` 之后新增：

```ts
  // TR：回合起点（await 同步 + turn_start）——先于一切可抛错的预检，保证每个
  // 起点都有收尾；预检段抛错不经本函数 finally，由调用方 turnInterrupted 补记
  await deps.transcript?.turnStart(sessionId, {
    turnKey,
    kind: turnKind,
    resumed: Boolean(resume),
  });
```

- `try {` 之前新增：

```ts
  /** TR：回合收尾留痕素材（try 内算定，finally 消费） */
  let turnOutcome: Partial<TranscriptTurnEndInput> = {};
```

- try 体内 `const usage = usageFromBlocks(result.blocks);` 之后新增：

```ts
    // TR：回合收尾留痕素材（错误文案与落库 / 终态 chunk 同源，含 fallback 尾缀）
    turnOutcome = {
      errorCode: result.errorCode,
      errorMessage: result.fallbackUsed
        ? `${result.errorMessage ?? ''} [fallback retried]`
        : (result.errorMessage ?? undefined),
      usage: usage ?? undefined,
    };
```

- `finally` 块末尾（`if (turnConcluded) { ... }` 整块之后）新增：

```ts
    // TR：回合收尾留痕（await 同步 + turn_end）——异常逃逸 interrupted / 用户
    // 中止 aborted / 错误轮 error / 其余 completed；钩子永不拒绝
    if (deps.transcript) {
      await deps.transcript.turnEnd(sessionId, {
        turnKey,
        status: !turnConcluded
          ? 'interrupted'
          : abort.signal.aborted
            ? 'aborted'
            : terminalChunk?.type === 'error'
              ? 'error'
              : 'completed',
        durationMs: Date.now() - startedAt,
        ...turnOutcome,
      });
    }
```

**(d) `modules/session/session.repository.ts`**

- 追加导入 `import { SessionTranscriptService } from 'src/core/session-transcript.service';` 与 `import { Optional } from '@nestjs/common';`（并入现款 `@nestjs/common` 导入）。
- 构造器改为：

```ts
  constructor(
    private readonly prisma: PrismaService,
    // TR：会话记录门面（ChatCoreModule 导出；测试直构可缺省）
    @Optional()
    private readonly transcripts?: SessionTranscriptService,
  ) {}
```

- `delete` 的 `await this.prisma.$transaction([...]);` 之后新增：

```ts
    // TR：删会话即删记录文件（best-effort，投影器自吞错）
    await this.transcripts?.remove([id]);
```

- [ ] **Step 5: 运行确认通过**

Run（`cd apps/tianshu-server` 后）：

```bash
rtk proxy npx jest test/core/session-transcript.spec.ts test/core/chat-runner.spec.ts test/core/chat-approval-resume.spec.ts test/core/chat-cache-usage.spec.ts test/modules/session
```

Expected: 全绿（新增 5 例；既有套件零改动）。随后对 `src/core/session-transcript.service.ts`、`test/core/session-transcript.spec.ts` 跑 `rtk proxy npx prettier --write <文件…>`（服务端单引号风格由其本地 prettier 配置决定，勿手改格式），再跑一遍确认仍绿。

- [ ] **Step 6: 全量类型检查**

Run（`cd apps/tianshu-server` 后）：`rtk proxy npx tsc --noEmit -p tsconfig.json`
Expected: 退出码 0（ts-jest 只编译被引到的链；全量类型检查在此兜底——`nest build` 在 Task 10 终验再跑）。

- [ ] **Step 7: 提交**

```bash
/usr/bin/git add apps/tianshu-server/src/core/session-transcript.service.ts apps/tianshu-server/src/core/chat-core.module.ts apps/tianshu-server/src/core/chat-runner.service.ts apps/tianshu-server/src/core/chat/chat-stream-orchestrator.ts apps/tianshu-server/src/modules/session/session.repository.ts apps/tianshu-server/test/core/session-transcript.spec.ts
/usr/bin/git commit -m "feat(transcript): 无头服务端同构接线——落库/删尾改写/压缩/回合起止/删除面/启动清扫（TR-T9）"
```

---

### Task 10: 文档同步与终验（TR-T10）

**Files:**
- Modify: `CLAUDE.md`（根）、`README.md`、`README.zh-CN.md`、`docs/architecture/glossary.md`、`docs/superpowers/specs/README.md`
- Modify（如需）: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（`coreSubpaths` 登记）

- [ ] **Step 1: 文档**

(1a) 根 `CLAUDE.md`

- 「共享包（packages/，三端复用）」小节在 `- **仍双份未收编文件…**` 条目之前新增一条：

```markdown
- **core 子路径模块（Node 侧，不进主 barrel）**：`@tianshu/core/session-transcript`（TR 批，spec 2026-12-19-session-transcript-hooks）——会话记录行协议/追加计划/文件层/投影器/导入解析；桌面经 tsconfig `@tianshu/core/*` 直引源码，服务端经 `@tianshu/core/dist/session-transcript` 消费 dist；renderer 与 mobile 不得 import（`node:fs` 运行时依赖）；新模块禁用 `enum` 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源），新增子路径被 E2E 模块图引到时须在 `e2e-uitest-smoke.ts` 的 `coreSubpaths` 登记
```

- 「数据库」小节「**数据根**」条目句末追加：`会话记录文件（TR 批）落 `transcripts/`（`transcriptsDir()`）——SQLite 为真源的 append-only JSONL 投影，不入 `BACKUP_ASSET_DIRS`（可由库全量重建）`
- 「模块化业务域」在 `console` 条目之后新增：

```markdown
- transcript - 会话记录域（TR 批 1，2026-12-19，设计见 `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md` §4）：库为真源的 append-only JSONL 投影 + 留痕面——单份实现在 `@tianshu/core/session-transcript`（投影器 `SessionTranscriptProjector`：索引缓存 + 八条同步规则 + 墓碑留痕 + 回合起止 + 孤儿清扫），桌面门面 `electron/domains/ai/chat/session-transcript.ts`（开关 `transcriptsEnabled` 缺省开、目录/开关惰性解析、全部入口不外抛；替身库缺委托 = 关闭）、IPC `session-transcript-ipc.ts`（显示/导出/导入三通道，仅本地主机）、无头端 `core/session-transcript.service.ts`（恒开）；接线点：`appendMessage` touch（文件已在才追加——存量/自动化会话不主动建文件）、`streamAndPersist` 起止、`truncateAfterAndStream` 显式 truncate、压缩态变更、成员派发 `subagent` 行、会话/工作空间删除删文件、启动清扫；文件 `<数据根分组>/transcripts/<sessionId>.jsonl`（0700/0600，首行 `session_meta` 携 `sessionUuid` + `sessionCreatedAt` 防 id 复用）
```

(1b) `README.md` 在「Three session modes」条目之后新增：

```markdown
- **Session transcripts**: every interactive session is mirrored to an append-only JSONL file under the data root — reveal it in your file manager, export it, or import one to rebuild a session (turn off under Settings → Storage)
```

`README.zh-CN.md` 在「三种会话模式」条目之后新增（两份同步）：

```markdown
- **会话记录**：每个交互会话在数据根下镜像为逐行追加的 JSONL 文件——可在文件管理器中显示、导出，或导入一份记录重建会话（设置 → 存储可关闭）
```

(1c) `docs/architecture/glossary.md` 「九、核心概念速查」表末追加一行：

```markdown
| transcript（会话记录） | 库为真源的 append-only JSONL 投影文件（`<数据根分组>/transcripts/<sessionId>.jsonl`）+ 库里没有的留痕（被删尾旧分支的墓碑、回合起止、成员派发、hook 运行）；**不是**会话域真源——列表/搜索/归档/隔离全部仍查库；亦是 hook 载荷 `transcript_path` 的所指（TR/HK 批，spec 2026-12-19） |
```

(1d) `docs/superpowers/specs/README.md` 「批次前缀 → 主 spec」表在 `PA` 行之后新增（主题列照邻行风格）：

```markdown
| TR / HK | 会话记录 JSONL 化与生命周期 Hook 战线（TR-T1..T10 记录面：core 记录模块/桌面接线/导入导出/服务端同构；HK 批 2 桌面 hook / 批 3 服务端 hook） | 12-19-session-transcript-hooks(-design)；批 1 计划 ../plans/12-19-session-transcript-hooks-batch1 |
```

(1e) spec 勘误回写（`docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`，控制器已先行落笔的以 spec 现文为准，缺则补）：§4.3 `hook` 行的 `type` 键改名 `hookType`（信封判别符占用 `type`）；§4.4 触发点表「消息落库」补注「文件已在才追加」；§4.5「外部改动」改「文件大小变化即重扫」；§4.6「远程态」改「菜单项保留可点，点击提示仅本地主机可用（禁用项挂不了提示）」。

- [ ] **Step 2: 终验矩阵**（全部看真实退出码；输出直写日志文件再 grep，勿用 `| tail` 管道判成败）

```bash
W=/Users/hjx/workspace/mirror/.claude/worktrees/session-jsonl-hooks
cd "$W" && rtk proxy npx vitest run --config vitest.packages.config.ts > /tmp/tr-final-packages.log 2>&1; echo "packages exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy npx vitest run > /tmp/tr-final-desktop.log 2>&1; echo "desktop exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy npm run typecheck > /tmp/tr-final-typecheck.log 2>&1; echo "typecheck exit=$?"
cd "$W" && rtk proxy npm run lint > /tmp/tr-final-lint.log 2>&1; echo "lint exit=$?"
cd "$W" && rtk proxy npm run check:drift > /tmp/tr-final-drift.log 2>&1; echo "drift exit=$?"
cd "$W/apps/tianshu-server" && rtk proxy npx jest > /tmp/tr-final-server.log 2>&1; echo "server exit=$?"
cd "$W/apps/tianshu-server" && rtk proxy npm run build > /tmp/tr-final-server-build.log 2>&1; echo "server-build exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy npm run test:e2e:uitest > /tmp/tr-final-e2e.log 2>&1; echo "e2e exit=$?"
```

Expected：

| 检查 | 通过标准 |
|---|---|
| packages | exit 0；通过数 = 817 + 44（core 新增） |
| 桌面 vitest | exit 0；通过数 = 7129 + 25（门面 13 + 接线 8 + IPC 4）量级，0 失败 |
| typecheck | exit 0（三段） |
| lint | exit 0（两段；新文件的 prettier/eslint 问题就地修） |
| check:drift | exit 0（本批不动 drift twin，无新 ALERT；既有 browser-supply ALERT 照旧不计） |
| server jest | exit 0；新增 5 例；偶发 flaky（member-guard 审计计数类）首跑红重跑绿则记入报告 |
| server build | exit 0 |
| 桌面 uitest E2E | exit 0；**若**报 `@tianshu/core/session-transcript` 无法解析（E2E 模块图引到了门面），按 `e2e-uitest-smoke.ts` 的 `uitest/upload` 先例登记：`copyCoreFile` 逐个拷贝 `session-transcript/` 下六个 `.ts` 并把彼此的相对导入改绝对 URL、`@tianshu/protocol` 改 `CORE_SHIM_URL`，再在 `coreSubpaths` 加 `"@tianshu/core/session-transcript": hookFileUrl("session-transcript-index.ts")`；改后重跑至绿 |

- [ ] **Step 3: 提交**

```bash
/usr/bin/git add CLAUDE.md README.md README.zh-CN.md docs/architecture/glossary.md docs/superpowers/specs/README.md docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md
/usr/bin/git commit -m "docs(transcript): 记录面文档同步——CLAUDE.md/README 中英/术语表/spec 索引与勘误（TR-T10）"
```

（若 Step 2 改过 `e2e-uitest-smoke.ts`，一并 `git add` 并在提交信息末尾注明。）

---

## 终验后的收尾（控制器执行，不派发子代理）

1. 对照 spec §4 逐条核对验收（§11 前四条）；把执行期订正与实测数字写回本计划「执行记录」节与 spec §8。
2. 按 `superpowers:finishing-a-development-branch`：本地 main `--ff-only` 合回（不推送），主树验证后清理 worktree。

---

## 执行记录（2026-12-20）

分支 `worktree-session-jsonl-hooks`，基线 main `b3f49f00`；SDD 流程——每任务实现 + 两段审阅（spec 合规 / 任务质量）+ 修复轮 + 范围复审，T1–T10 完成后整分支终审（opus）→ 唯一一次修复波（F1–F11）→ 唯一一次范围化复审（opus）。**本节是计划与实际落地的差异账**：上文各任务里的逐字代码以本节订正为准；设计口径以 spec 为准（spec 已同步订正）。

### 提交

| 环节 | 提交 |
|---|---|
| spec + 本计划 | `2d5ca911` |
| T1 core 记录行协议与容错解析 | `c31f1155`、`689a961e`（修复轮） |
| T2 core 追加计划与索引 | `bbf99068`、`3c255adb`（修复轮） |
| T3 core 文件层 | `9a0d54a9` |
| T4 core 导入解析 | `30f9244a` |
| T5 core 投影器 | `1ba20f3c`、`b8e8fef4`（修复轮） |
| T6 桌面门面与记录目录 | `62a70f1a`、`f76bd38a`（修复轮） |
| T7 桌面聊天链路接线 | `d2b8d836`、`b4c3c72e`（修复轮） |
| T8 IPC 通道、错误码、界面入口与设置开关 | `9ea62cdc`、`e74cbd95`（修复轮） |
| T9 无头服务端同构接线 | `58ce2180`、`47af0851`（修复轮） |
| T10 文档同步 | `31841be4` |
| 终审修复波 | `61e020eb`、`02d1877c`、`2f763553`、`5641d93d`、`40dd029f`、`0daccedc` |
| 执行记录与 spec 回写 | 本提交 |

### 终验矩阵（代码终态 `0daccedc`）

| 步骤 | 实测 |
|---|---|
| 共享包重建（protocol + core） | exit 0 |
| packages（`vitest.packages.config.ts`） | exit 0；51 文件 892 passed |
| 桌面 vitest 全量 | exit 0；616 文件 7203 passed / 0 skipped |
| 桌面 typecheck（三段） | exit 0 |
| lint（根 + 桌面两段） | exit 0 |
| `check:drift` | exit 0；57 对，告警 0 / 错误 0 / 永久 13 |
| 服务端 jest | exit 0；151 套件 1636 passed |
| 服务端 `nest build` | exit 0 |
| 服务端 bundle（esbuild） | exit 0 |
| `npm run test:e2e:server` | 见下「端到端」 |
| `npm run test:e2e:uitest` | 本机当前环境跑不绿（见下） |

**计数说明**：T10 时点桌面 7183 passed / 5 skipped → 修复波 +15 例；另 5 例来自 `tests/ai/console/relay-transport.test.ts`（`describe.skipIf(!hasRelay)`，门控于服务端 relay dist 是否存在——T10 矩阵里桌面 vitest 先于首次服务端构建而整文件跳过，dist 建好后 5 例全绿）。packages 879 → 892、服务端 1632 → 1636 均为修复波新增用例。

**`npm run test:e2e:uitest`**：脚本自重执行固定带 `--experimental-transform-types`，node 26 已移除该 flag（exit 9）；node 22 下 better-sqlite3 报 `ERR_DLOPEN_FAILED`（本机 `.native-node` 为 ABI 147，node 22 需 127）。既有环境问题、非本批引入；该冒烟的模块图不含本批改动（`e2e-uitest-smoke.ts` 零引用 session-transcript），`tsconfig.e2e.json` 段 typecheck 通过。裁定不作为本批门禁。

### 端到端

**`npm run test:e2e:server`**（`node tests/ai/console/e2e-smoke.ts`；服务端以 `dist/src/main.js` 真实启动，直连 + 中继两条链路）。本机共跑七轮，按环境分三组：

| 环境 | 结果 |
|---|---|
| 无覆写（第 1、2 轮） | exit 1；28/30——两条链路同停于「⑥ 批 runList 轮询：120000ms 内未等到 schedule 终态 run（末次行集空）」 |
| `UITEST_BROWSER_PATH` = 本机已缓存的 Chrome for Testing（第 3 轮） | exit 1；57/59——团队链路全过；两条链路的聊天冒烟停于「流式：chunk.error UNKNOWN: Missing credentials」 |
| 再加 `E2E_MODEL_*` 指向本地 OpenAI 兼容桩模型（第 4–7 轮） | **exit 0；63/63**（第 4、5 轮桩瞬时回复；第 6、7 轮桩延迟 4 秒，用于运行期采样） |

两处环境失败都与本批无关：

- **浏览器下载窗口**。冒烟的直连链路要服务端现场从 `cdn.playwright.dev/builds/cft`（307 → `storage.googleapis.com`）下载 201,252,789 字节的 Chrome for Testing，而 runList 的轮询窗口与服务端的下载超时同为 120 秒。本机实测吞吐约 1.8 MB/s（首 4 MB 用时 2.3 秒），光下载就要约 110 秒，解压与启动挤不进窗口。团队链在 ⑥ 抛错后整条链路中止，其后的聊天冒烟不会执行——所以无覆写的两轮根本没有跑到本批改动的路径。`UITEST_BROWSER_PATH` 是服务端既有的运维覆写（Docker 内置浏览器即走此档；`spawnScan` 继承父进程环境），给出后 ⑥ 批 2.1 秒跑完。
- **模型凭据**。冒烟的模型来源是「`E2E_MODEL_*` 全配 > mirror dev 库回退 > 跳过」；dev 库回退取到的 provider#1 密钥在服务端打不开（本机真实模型端点无凭据返回 401）。以桩模型顶上后，两条链路的聊天冒烟全通。

**真实启动证据**（终审 I5b）：

- 两条链路的服务端控制台均有 `[SessionTranscriptService] 会话记录启动清扫完成：目录 <数据根>/transcripts，删除孤儿文件 0 个`，全程无记录面 WARN。
- 聊天冒烟（`session/create` → `files/uploadImage` → `session/send` → `session/getById` → `session/abort` → `session/delete`）跑通。运行期抓到的记录文件共五行：`session_meta` / `user`（文本块 + 图片块，与库同形）/ `turn_start`（`kind: "send"`）/ `assistant`（含 usage 块、`modelId`、`durationMs`）/ `turn_end`（`status: "completed"`，`durationMs`，`usage`）。目录 `drwx------`、文件 `-rw-------`。
- 10ms 采样器记下的直连链路文件生命周期：`07:02:55.510  1.jsonl=1138`（回合起点建文件：meta + user + turn_start）→ `07:02:59.566  (空目录)`（模型 4 秒后回复，文件长到 1833 字节；随后 `session/delete` 删除记录文件、目录保留）→ `07:02:59.590  数据根已移除`（冒烟清场）。

**本机复跑命令**（`chromium-1255` 是 playwright-core 1.65.1 期望的修订版，以 `browsers.json` 为准）：

```bash
cd apps/tianshu-desktop
UITEST_BROWSER_PATH="$HOME/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" \
E2E_MODEL_BASE_URL=http://127.0.0.1:<端口>/v1 E2E_MODEL_API_KEY=<任意> E2E_MODEL_MODEL=<模型名> \
npm run test:e2e:server
```

### 计划代码与实际落地的订正

**core**

- T1：`parseTranscriptText` 函数体 22 行超「不超过 20 行」硬规则——拆出具名的逐行分类函数；修复波给解析面加行号（`lines` / `ImportedMessage.line`）。
- T2：计划代码 `replayMessage` 把墓碑带过其后的重录记录（索引重建后规则 4 失效、同步跨重建不幂等）——改为接受更高 `rev` 记录时清墓碑，补「截断 → 重录 → 重建」回归；索引口径定为 `compact` 恒非空、`byteSize`，dirty 不驻留索引（入参 `dirtyIds` / 出参 `pendingDirty`）；`keepUpToMessageId: null` = 无保留点信息（纯信息性，墓碑只由 `deletedMessageIds` 决定）；`metaRecord` 回到 `envelopeOf`、断言改不变量；坏行容错（已知 `type` 缺字段的行不得让整索引构建抛错）；初始索引字面量与置墓碑循环去重。
- T3：按计划落地。修复波并入安全加固——追加到已存在文件时只收紧不放权地纠正为 `0600`、`listSessionIds` 只把 ENOENT 当空表。
- T4：按计划落地（修复波的行号字段为向后兼容的纯追加）。
- T5：计划代码 `appendEventUnlocked` 不自查开关（关闭后事件行仍追加）——改为事件行以同步结果把关（`sync` 返回 null 即不写）；计划遗漏 `remove` 入尾链——补；`touch` 以实探文件为准（不以缓存判存在）；LRU 淘汰不丢 dirty；`sizeOf` / `readText` 只把 ENOENT 当「不存在」；`warn` 回调防抛；尾链与 `envelopeOf` 抽成共享件；`toIso` 死导入移除；测试 import 来源订正。修复波：`rewrittenMessageId` 的 dirty 登记上移到 `enabled()` 之前，新增 `markDirty`（入尾链、只动内存）；两处同形代码上提为本模块导出 `TRANSCRIPT_MESSAGE_SELECT` / `turnEndStatusOf` / `transcriptErrorMessageOf`（截 2000）。

**桌面**

- T6：`getAppOptionMap` 的入参是 `prisma.option`（计划写错委托）；显式动作（显示 / 导出 /导入）路径上的裸异常映射为 `TRANSCRIPT_UNAVAILABLE` / `TRANSCRIPT_IMPORT_FAILED` 并经 `warn` 留原始错误；`toSession` 映射 / `SessionRow` / 归属查询在门面与 `SessionRepository` 逐字重复——抽到共享模块 `session-record.ts`（`SessionRepository` 委托）；`sweepOrphans` 不受开关约束（清扫是清理而非写入）；`message.findMany` 适配显式 select 八列；`safeExportName` 按码点截断；导出原子化（临时文件 + rename）；导入会话回填 `lastMessageAt` 并按新建会话同款规则继承 `currentModelId`。修复波：关态改写待办表 `pendingRewritten`（任一入口通过 guard 时冲刷）；消息级 `assistantId` 逐个过归属查询、只带入允许集；坏行码带行号；导入事务超时 30 秒；`inheritedModelId` 上移到事务之前。
- T7：既有超长函数内追加接线行不触发 20 行拆分（接线批最小改动）；`compact_boundary(clear)` 不依赖「`recordTruncate` 读库晚于 `updateSummary`」的时序——保留 `compactTrigger: "clear"`，并在 `updateSummary` 之后补一次幂等 `recordCompact(sessionId, "clear")`，`clearsCompact` 单次判定；`onMemberDone` 回调防抛；`tailTruncateInput` 导出并补单测；「14 项 StreamDeps 回调」类过期注释订正。修复波：编排器 try 体内异常逃逸时 `turn_end(interrupted)` 带 `errorMessage`（截 2000）后原样重抛；收尾状态映射改用 core 单源。
- T8：远程态下工作空间 ⋯ 菜单本就不渲染，「导入会话记录」项随之不出现（spec「菜单项保留可点」只约束会话行 ⋯ 菜单的两项）；本地主机守卫去重为 `useTranscriptGuard`（`chat/lib/transcript-actions.ts`）；工作空间归属校验不过收敛为 `TRANSCRIPT_IMPORT_FAILED`；设置开关未装载态（`null`）不渲染。修复波：`TRANSCRIPT_IMPORT_CORRUPT_LINES` 移入 `CHAT_BIZ_PREFIXED_ERROR_CODES`，`mapIpcError` 对前缀码把尾参作为 `{{detail}}` 插值；`settings:set` 写开关后失效缓存补 handler 级测试。

**服务端**

- T9（派发前控制器订正简报）：服务端门面的无用导入（`ConfigService` / `Optional` / `resolveDataRoot` 等）删除；装配令牌 `SESSION_TRANSCRIPT_OPTIONS` 必注入（提供者就在同一模块，无缺席场景），`dataRoot` 为已解析的绝对路径；适配层 `message.findMany` 显式 select 八列。Step 0（worktree 服务端测试环境）由控制器执行，不派发。
- T9：`turnEnd` 上移到 `voidApprovals` 之后、`turnConcluded` 块之前（计划放在 finish chunk 之后会稳定击穿既有 `session-resume.spec` ④）；工作空间级联删会话须删记录文件（`WorkspaceService` 注入 + 事务后 remove，计划文件清单遗漏）；try 体内异常逃逸的 `turn_end` 带错误文案；`compact` 用例断言按 core 差分语义改为 `['manual', 'clear', 'manual']`；服务端 `regenerate` / `editAndResend` 删到压缩点不清摘要（既有缺口），故不携 `compactTrigger`。修复波：启动清扫后记带目录路径与删除数的 info 日志；启动型 spec 钉住 `ChatRunnerService` / `SessionRepository` / `WorkspaceService` 三处可选依赖解析为同一 `SessionTranscriptService` 实例；同形代码改用 core 单源。

**T10**：文档 5 文件（CLAUDE.md、README 中英、glossary、specs README）。

### 整分支终审与修复波

终审（opus）：无 Critical；With fixes——Important×6：I1 桌面 try 逃逸 `turn_end` 无错误文案、I2 关态编辑重发重开后不重录、I3 导入坏行行号未透出、I4 消息级 `assistantId` 未校验归属、I5 `settings:set` 失效链路无测试 + 服务端运行时 DI 无证据、I6 spec 订正未兑现 + 过期注释。修复波并入：两处恒真测试守护、file-store 安全加固、两端同形代码上提 core、导入事务超时、`inheritedModelId` 前移。

范围化复审（opus）：F1–F6、F8–F11 全部已解决；F7 余一处注释；修复 diff 新增一处毫秒级竞态；均 Minor。三处偏离经复核成立——F8.2 改为「缺席组 vs 注入组对照」（原处方注入必抛钩子后起点即抛，用例必红）；F9.1 权限纠正只收紧不放权；F3 扩面到门面另两处坏行并给 core 解析面加行号。修复波改动的 11 个既有测试文件 = 8 个纯追加（含 2 个仅扩导入行）+ 3 个动既有（均为等价重构的必要跟随）。

### 残留（SDD「终审修复波后无第二次修复波」，全部入账）

| # | 项 | 处置 |
|---|---|---|
| 1 | `mapIpcError` 不剥 Electron invoke 的包装前缀——本地 IPC 拒绝的精确业务码在真机映射不到本地化文案（既有、全应用面；本批九个 `TRANSCRIPT_*` 码同受影响，对批 2/3 的 hook IPC 承重） | **批 2 首个任务「批 1 残留清偿」**：`mapIpcError` 入口先剥 `^Error invoking remote method '[^']*': (?:Error: )?` + 单测；复杂度台账 P2-16 |
| 2 | 门面 `flushPendingRewritten` 丢更新竞态（冲刷在途 + 其间开关被关 + 同会话再改写） | 同上任务：先摘下集合再 await、失败并回；P3-170 (9) |
| 3 | `safeExportName` 注释失实 | 同上任务：按真实差异四点订正；P3-170 (10) |
| 4 | 服务端 `regenerate` / `editAndResend` 删到压缩点不清摘要（既有缺口） | P2-17，照桌面同构补齐 |
| 5 | 其余观察项（超大会话 IN 列表上限、残行、导入无大小上限、门面体量、`option:update` 不失效缓存、`session-resume.spec` ④ flaky 等） | P3-170 |
| 6 | 交互首回合首建的记录文件 `origin` 记 `backfill`——触发回合的用户消息先于回合起点落库，规则 1 把它算作历史，`new` 几乎不可达（真实启动证据带出；信息性字段，文件内容零差异） | 同任务 1：规则 1 改为「库内消息数 > 1 → backfill，否则 new」；P3-170 (13) |
