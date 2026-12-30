/**
 * 会话记录桌面门面单测（TR 批）：core 投影器以内存库 + 临时目录直驱；
 * prisma / electron 桩隔离——验证不外抛契约、开关与目录惰性、回合钩子、
 * 用户显式动作的错误码、导入落库形状与开关读值缓存。
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import fsp from "node:fs/promises";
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

import { app, shell } from "electron";
import {
  encodeRecord,
  parseTranscriptText,
  SessionTranscriptProjector,
  TRANSCRIPT_IMPORT_MAX_BYTES,
  TRANSCRIPT_MESSAGE_SELECT,
  type CompactBoundaryRecord,
  type SessionMetaRecord,
  type TranscriptDb,
  type TranscriptMessageRow,
  type TranscriptSessionRow,
} from "@tianshu/core/session-transcript";
import {
  SessionTranscriptService,
  hasTranscriptDelegates,
  invalidateTranscriptSettings,
  RETENTION_SWEEP_INTERVAL_MS,
  safeExportName,
  sessionTranscripts,
  startTranscriptRetentionSweeps,
} from "../../electron/domains/ai/chat/session-transcript";
import { OPTION_NAMES } from "../../electron/domains/app-settings/option-store";
import type { TruncateInput } from "@tianshu/core/session-transcript";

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

const fileOf = (sessionId: number) => path.join(dir, `${sessionId}.jsonl`);

const types = (sessionId = 12) =>
  parseTranscriptText(readFileSync(fileOf(sessionId), "utf8")).records.map(
    (record) => record.type,
  );

/** 导入事务替身：消息新 id 升序映射 + 完整会话行回读；created 收集写入数据 */
function importTxOf(
  id: number,
  ids: number[],
  created: Array<Record<string, unknown>>,
) {
  const row = {
    id,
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
      findMany: vi.fn(async () => ids.map((newId) => ({ id: newId }))),
    },
  };
  return { row, tx };
}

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
    expect(types()).toEqual(["session_meta", "user", "turn_start", "turn_end"]);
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

  it("recordHookEvent 经真实投影器落 hook 行：文件不在场时先同步建文件", async () => {
    const service = makeService();
    await service.recordHookEvent(12, {
      event: "PreToolUse",
      fingerprint: "fp-1",
      scope: "user",
      hookType: "command",
      target: "pre.sh",
      outcome: "success",
      exitCode: 0,
      durationMs: 5,
      output: "",
    });
    // 门面自吞错：落盘失败也不会让用例在调用处抛——必须回读文件断言
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    expect(records.map((record) => record.type)).toEqual([
      "session_meta",
      "user",
      "hook",
    ]);
    expect(records[2]).toMatchObject({
      type: "hook",
      sessionId: 12,
      event: "PreToolUse",
      fingerprint: "fp-1",
      scope: "user",
      hookType: "command",
      target: "pre.sh",
      outcome: "success",
      exitCode: 0,
      durationMs: 5,
    });
  });

  it("recordHookEvent：开关关闭时不建文件、目录解析器零调用", async () => {
    const dirOf = vi.fn(() => dir);
    const service = makeService({ dir: dirOf, isEnabled: async () => false });
    await service.recordHookEvent(12, {
      event: "Stop",
      fingerprint: "fp-2",
      scope: "user",
      hookType: "command",
      target: "stop.sh",
      outcome: "success",
      durationMs: 1,
    });
    expect(dirOf).not.toHaveBeenCalled();
    expect(existsSync(dir)).toBe(false);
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

  it("库失败：remove / sweepOrphans / recordTruncate / turnInterrupted / 回合钩子均不拒绝", async () => {
    const { db } = makeDb();
    (db.session.findUnique as Mock).mockRejectedValue(new Error("boom"));
    (db.session.findMany as Mock).mockRejectedValue(new Error("boom"));
    const service = makeService({ db });
    const hooks = service.turnHooks();
    await hooks.turnStart(12, { turnKey: "t", kind: "send", resumed: false });
    await expect(
      service.turnInterrupted(12, "库失败"),
    ).resolves.toBeUndefined();
    await expect(service.remove([12])).resolves.toBeUndefined();
    await expect(service.sweepOrphans()).resolves.toBe(0);
    await expect(
      service.recordTruncate(12, {
        reason: "regenerate",
        keepUpToMessageId: null,
        deletedMessageIds: [1],
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  // F2（终审修复波）：开关关闭期间的编辑重发——重开后被改写的消息仍须重录
  const REWRITTEN_BLOCKS = '[{"type":"text","text":"改过"}]';

  /** 关态 recordTruncate 的入参字面量（editAndResend：改写消息 1、删尾消息 2）
   *  ——「关态 recordTruncate」与「冲刷在途」两例共用 */
  const offStateTruncateInput = (): TruncateInput => ({
    reason: "editAndResend",
    keepUpToMessageId: 1,
    deletedMessageIds: [2],
    rewrittenMessageId: 1,
  });

  it("关态 recordTruncate：文件字节不变、不解析目录（惰性）；重开后下一次 sync 以 rev 2 重录改写行并补 reconcile 墓碑", async () => {
    const { state, db } = makeDb();
    state.messages.push(messageRow(2, "assistant"));
    let enabled = true;
    const dirOf = vi.fn(() => dir);
    const service = makeService({
      db,
      dir: dirOf,
      isEnabled: async () => enabled,
    });
    await service.sync(12);
    const before = readFileSync(fileOf(12), "utf8");
    // 关态：就地改写消息 1、删尾消息 2——文件不动，目录解析器零调用
    dirOf.mockClear();
    enabled = false;
    state.messages[0] = { ...messageRow(1), blocks: REWRITTEN_BLOCKS };
    state.messages.pop();
    await expect(
      service.recordTruncate(12, offStateTruncateInput()),
    ).resolves.toBeUndefined();
    expect(readFileSync(fileOf(12), "utf8")).toBe(before);
    expect(await service.sync(12)).toBeNull();
    expect(dirOf).not.toHaveBeenCalled();
    // 重开：首个通过 guard 的动作把待办补登记进投影器，同步重录 + 规则 5 对账
    enabled = true;
    expect(await service.sync(12)).toBe(fileOf(12));
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    expect(records.map((record) => record.type)).toEqual([
      "session_meta",
      "user",
      "assistant",
      "user",
      "truncate",
    ]);
    expect(records[3]).toMatchObject({ messageId: 1, rev: 2 });
    expect(records[4]).toMatchObject({
      type: "truncate",
      reason: "reconcile",
      deletedMessageIds: [2],
    });
    // 待办已冲空：再次同步不重复重录
    await service.sync(12);
    expect(types()).toEqual([
      "session_meta",
      "user",
      "assistant",
      "user",
      "truncate",
    ]);
  });

  it("关态待办：无改写的删尾不登记；remove 清掉该会话的待办；冲刷失败不外抛、告警且待办保留待下次", async () => {
    const markDirty = vi.spyOn(
      SessionTranscriptProjector.prototype,
      "markDirty",
    );
    try {
      let enabled = false;
      const service = makeService({ isEnabled: async () => enabled });
      await service.recordTruncate(12, {
        reason: "regenerate",
        keepUpToMessageId: 1,
        deletedMessageIds: [2],
      });
      await service.recordTruncate(12, {
        reason: "editAndResend",
        keepUpToMessageId: 1,
        deletedMessageIds: [2],
        rewrittenMessageId: 1,
      });
      await service.recordTruncate(12, {
        reason: "editAndResend",
        keepUpToMessageId: 5,
        deletedMessageIds: [6],
        rewrittenMessageId: 5,
      });
      await service.recordTruncate(13, {
        reason: "editAndResend",
        keepUpToMessageId: 7,
        deletedMessageIds: [8],
        rewrittenMessageId: 7,
      });
      await service.remove([13]);
      expect(markDirty).not.toHaveBeenCalled();
      // 冲刷失败（生产投影器 markDirty 永不拒绝——此处注入拒绝验证兜底）
      markDirty.mockRejectedValueOnce(new Error("mark boom"));
      enabled = true;
      await expect(service.sync(12)).resolves.toBeNull();
      expect(warn).toHaveBeenCalledWith(
        "[transcript] 桌面门面失败",
        expect.objectContaining({ message: "mark boom" }),
      );
      expect(await service.sync(12)).toBe(fileOf(12));
      expect(markDirty).toHaveBeenCalledTimes(2);
      expect(markDirty).toHaveBeenLastCalledWith(12, [1, 5]);
    } finally {
      markDirty.mockRestore();
    }
  });

  it("冲刷在途的新登记不丢：先摘下集合再 await，期间登记的改写落入新集合（批 1 残留 P3-170 (9)）", async () => {
    const { state, db } = makeDb();
    state.messages.push(messageRow(5));
    let enabled = true;
    const service = makeService({ db, isEnabled: async () => enabled });
    // 关态登记一条待办（id 1），重开后发起 sync——冲刷卡在闸门上
    enabled = false;
    await service.recordTruncate(12, offStateTruncateInput());
    enabled = true;
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const projector = (
      service as unknown as { projectorOf: () => SessionTranscriptProjector }
    ).projectorOf();
    const markDirty = vi
      .spyOn(projector, "markDirty")
      .mockImplementationOnce(async () => {
        await gate;
      });
    const inFlight = service.sync(12);
    await Promise.resolve();
    // 冲刷在途 + 开关被关：新的改写待办（id 5）必须活过这次冲刷
    enabled = false;
    await service.recordTruncate(12, {
      ...offStateTruncateInput(),
      rewrittenMessageId: 5,
    });
    enabled = true;
    openGate();
    await inFlight;
    // 不在此 mockRestore：一次性实现耗尽后 spy 自动透传原实现并继续记录——
    // 第二次 sync 的真实 markDirty 调用须被断言捕获（mockRestore 会清记录）
    await service.sync(12);
    expect(markDirty).toHaveBeenLastCalledWith(12, [5]);
    markDirty.mockRestore();
  });

  it("显式动作不经 guard：关态期间的改写待办在导出前同样补登记（导出文件与库一致）", async () => {
    const { state, db } = makeDb();
    let enabled = true;
    const service = makeService({ db, isEnabled: async () => enabled });
    await service.sync(12);
    enabled = false;
    state.messages[0] = { ...messageRow(1), blocks: REWRITTEN_BLOCKS };
    await service.recordTruncate(12, {
      reason: "editAndResend",
      keepUpToMessageId: 1,
      deletedMessageIds: [],
      rewrittenMessageId: 1,
    });
    enabled = true;
    prismaStub.session.findFirst.mockResolvedValue({ id: 12, title: "标题" });
    const target = path.join(dir, "..", "export.jsonl");
    await service.exportToFile(12, 1, target);
    const records = parseTranscriptText(readFileSync(target, "utf8")).records;
    expect(records.map((record) => record.type)).toEqual([
      "session_meta",
      "user",
      "user",
    ]);
    expect(records[2]).toMatchObject({ messageId: 1, rev: 2 });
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
    expect(readFileSync(target, "utf8")).toBe(readFileSync(fileOf(12), "utf8"));
  });

  it("safeExportName：非法字符与空白归一，空标题回退 session", () => {
    expect(safeExportName("a/b:c*?|", 7)).toBe("a_b_c___-7.jsonl");
    expect(safeExportName("  ", 7)).toBe("session-7.jsonl");
  });

  // 挂账清偿批 2（P3-170 (5)）：不可见的双向控制符 / 零宽字符先剔除——
  // 文件名里看不见，却能改写显示顺序 / 伪装扩展名
  it("safeExportName：先删不可见控制符（U+202E 伪装扩展名 / U+200B 零宽空格）", () => {
    expect(safeExportName("报告\u202egnp.exe", 7)).toBe("报告gnp.exe-7.jsonl");
    expect(safeExportName("a\u200bb", 7)).toBe("ab-7.jsonl");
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
  /** 三条消息 + 末尾带保留窗口的边界（压缩点 3，窗口 (1, 2] 落在压缩点之前） */
  const windowedSource = (
    window: Pick<CompactBoundaryRecord, "keptFromId" | "keptToId">,
  ) =>
    [
      encodeRecord(meta()),
      encodeRecord(message(1, "user")),
      encodeRecord(message(2, "assistant")),
      encodeRecord(message(3, "user")),
      encodeRecord({ ...boundary(), compactedUpToId: 3, ...window }),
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

  // 导入体积闸（挂账清偿批 2，P3-170 (4)）：读文件前按字节拒绝超限文件
  it("导入体积闸：stat 超上限 → TRANSCRIPT_IMPORT_TOO_LARGE（不读入不解析）；未超限照常进入解析", async () => {
    const service = makeService();
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(file, "{}\n");
    const readFile = vi.spyOn(fsp, "readFile").mockClear();
    const stat = vi
      .spyOn(fsp, "stat")
      .mockResolvedValue({ size: TRANSCRIPT_IMPORT_MAX_BYTES + 1 } as never);
    try {
      await expect(service.importFromFile(1, 3, file)).rejects.toThrow(
        /^TRANSCRIPT_IMPORT_TOO_LARGE: 64 MiB$/,
      );
      expect(readFile).not.toHaveBeenCalled();
      // 未超限：照常进入解析（以 NOT_TRANSCRIPT 证解析已跑）
      stat.mockResolvedValue({ size: 3 } as never);
      await expect(service.importFromFile(1, 3, file)).rejects.toThrow(
        "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT",
      );
      expect(readFile).toHaveBeenCalledTimes(1);
    } finally {
      stat.mockRestore();
      readFile.mockRestore();
    }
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
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.assistant.findFirst.mockResolvedValue(null);
    const result = await makeService().importFromFile(1, 3, file);
    expect(tx.session.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 3,
        userId: 1,
        title: "导入标题",
        mode: "ask",
        lastMessageAt: new Date("2026-11-30T00:00:00.000Z"),
      },
    });
    expect(created.map((item) => item.role)).toEqual(["user", "assistant"]);
    expect((created[0].createdAt as Date).toISOString()).toBe(
      "2026-11-30T00:00:00.000Z",
    );
    expect(tx.session.update).toHaveBeenCalledWith({
      where: { id: 77 },
      data: {
        summary: "摘要",
        compactedUpToId: 901,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      },
    });
    expect(result.id).toBe(77);
    expect(result.mode).toBe("ask");
  });

  it("导入事务中途失败 → TRANSCRIPT_IMPORT_FAILED 且不留半截会话（先告警）", async () => {
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(file, source);
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.assistant.findFirst.mockResolvedValue(null);
    const tx = {
      session: {
        create: vi.fn(async () => ({ id: 80 })),
        update: vi.fn(async () => ({})),
        findUnique: vi.fn(async () => null),
      },
      message: {
        createMany: vi.fn(async () => {
          throw new Error("tx boom");
        }),
        findMany: vi.fn(async () => []),
      },
    };
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    await expect(makeService().importFromFile(1, 3, file)).rejects.toThrow(
      "TRANSCRIPT_IMPORT_FAILED",
    );
    expect(tx.session.update).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it("压缩点不在活链内 → 压缩态丢弃（summary 与 compactedUpToId 均为 null）", async () => {
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(
      file,
      [
        encodeRecord(meta()),
        encodeRecord(message(1, "user")),
        encodeRecord({ ...boundary(), compactedUpToId: 99 }),
      ].join(""),
    );
    const created: Array<Record<string, unknown>> = [];
    const { tx } = importTxOf(77, [901], created);
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.assistant.findFirst.mockResolvedValue(null);
    await makeService().importFromFile(1, 3, file);
    expect(tx.session.update).toHaveBeenCalledWith({
      where: { id: 77 },
      data: {
        summary: null,
        compactedUpToId: null,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      },
    });
  });

  // 保留窗口（CH11）：边界带 keptFromId / keptToId → 会话行两列经新 id 映射回填
  it("导入：边界带保留窗口 → 会话行的两列经新 id 映射回填", async () => {
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(file, windowedSource({ keptFromId: 1, keptToId: 2 }));
    const { tx } = importTxOf(77, [901, 902, 903], []);
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.assistant.findFirst.mockResolvedValue(null);
    await makeService().importFromFile(1, 3, file);
    expect(tx.session.update).toHaveBeenCalledWith({
      where: { id: 77 },
      data: {
        summary: "摘要",
        compactedUpToId: 903,
        compactedKeptFromId: 901,
        compactedKeptToId: 902,
      },
    });
  });

  it("导入：保留窗口的原 id 不在活链（映射不到）→ 两列为 null，摘要与压缩点照常回填", async () => {
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(file, windowedSource({ keptFromId: 1, keptToId: 9 }));
    const { tx } = importTxOf(77, [901, 902, 903], []);
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.assistant.findFirst.mockResolvedValue(null);
    await makeService().importFromFile(1, 3, file);
    expect(tx.session.update).toHaveBeenCalledWith({
      where: { id: 77 },
      data: {
        summary: "摘要",
        compactedUpToId: 903,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      },
    });
  });

  it("导入回填：lastMessageAt 取最晚 createdAt、currentModelId 继承；会话助手归属不过 → 消息级 assistantId 不写入", async () => {
    const file = path.join(dir, "..", "in.jsonl");
    const withAssistant = (messageId: number, role: "user" | "assistant") => ({
      ...message(messageId, role),
      assistantId: 5,
    });
    writeFileSync(
      file,
      [
        encodeRecord(meta()),
        encodeRecord(withAssistant(1, "user")),
        encodeRecord(withAssistant(2, "assistant")),
      ].join(""),
    );
    const created: Array<Record<string, unknown>> = [];
    const { tx } = importTxOf(78, [911, 912], created);
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.assistant.findFirst.mockResolvedValue(null);
    prismaStub.session.findFirst.mockResolvedValue({ currentModelId: 42 });
    await makeService().importFromFile(1, 3, file);
    expect(tx.session.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 3,
        userId: 1,
        title: "导入标题",
        mode: "ask",
        currentModelId: 42,
        lastMessageAt: new Date("2026-11-30T00:00:00.000Z"),
      },
    });
    expect(created.every((item) => item.assistantId === undefined)).toBe(true);
  });

  it("导入路径异常映射：空间不归属 / 归属查询 / 事务抛错 → TRANSCRIPT_IMPORT_FAILED 且先告警", async () => {
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(file, source);
    // 工作空间不存在/非本人（owned null）→ 统一 TRANSCRIPT_IMPORT_FAILED
    prismaStub.workspace.findFirst.mockResolvedValue(null);
    await expect(makeService().importFromFile(1, 3, file)).rejects.toThrow(
      "TRANSCRIPT_IMPORT_FAILED",
    );
    // 审阅 H4：warn 第二参钉住原始错误（排障可辨不归属原因）
    expect(warn).toHaveBeenCalledWith(
      "[transcript] 会话记录导入失败",
      expect.objectContaining({ message: "WORKSPACE_NOT_FOUND" }),
    );
    warn.mockClear();
    prismaStub.workspace.findFirst.mockRejectedValue(new Error("db down"));
    await expect(makeService().importFromFile(1, 3, file)).rejects.toThrow(
      "TRANSCRIPT_IMPORT_FAILED",
    );
    expect(warn).toHaveBeenCalled();
    warn.mockClear();
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.$transaction.mockRejectedValue(new Error("tx down"));
    await expect(makeService().importFromFile(1, 3, file)).rejects.toThrow(
      "TRANSCRIPT_IMPORT_FAILED",
    );
    expect(warn).toHaveBeenCalled();
  });

  // F3（终审修复波）：坏行拒绝须把行号带到拒绝消息（spec §4.6「报行号」）
  it("坏行拒绝消息带行号（TRANSCRIPT_IMPORT_CORRUPT_LINES: <行号>）：多行逗号分隔；createdAt 坏值的消息行报其所在行号；不包装不告警", async () => {
    const service = makeService();
    const importText = async (text: string) => {
      const file = path.join(dir, "..", "in.jsonl");
      writeFileSync(file, text);
      return service.importFromFile(1, 3, file);
    };
    await expect(importText(encodeRecord(meta()) + "{oops}\n")).rejects.toThrow(
      /^TRANSCRIPT_IMPORT_CORRUPT_LINES: 2$/,
    );
    await expect(importText(source + "{a}\n{b}\n")).rejects.toThrow(
      /^TRANSCRIPT_IMPORT_CORRUPT_LINES: 5,6$/,
    );
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    // 落库阶段判坏（第 3 行消息的 createdAt 非法）：同样报行号，且不建半截会话
    const created: Array<Record<string, unknown>> = [];
    const { tx } = importTxOf(79, [911, 912], created);
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    await expect(
      importText(
        encodeRecord(meta()) +
          encodeRecord(message(1, "user")) +
          encodeRecord({ ...message(2, "assistant"), createdAt: "not-a-date" }),
      ),
    ).rejects.toThrow(/^TRANSCRIPT_IMPORT_CORRUPT_LINES: 3$/);
    expect(tx.session.create).not.toHaveBeenCalled();
    expect(created).toEqual([]);
    // 已是导入错误码：原样上抛（不映射 TRANSCRIPT_IMPORT_FAILED、不告警）
    expect(warn).not.toHaveBeenCalled();
  });

  // F4（终审修复波）：消息级 assistantId 无外键——须逐个过归属校验
  const importWithAssistants = async (
    metaAssistantId: number | null,
    ownedAssistantIds: number[],
  ) => {
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(
      file,
      [
        encodeRecord({ ...meta(), assistantId: metaAssistantId }),
        encodeRecord({ ...message(1, "user"), assistantId: 5 }),
        encodeRecord({ ...message(2, "assistant"), assistantId: 9 }),
        encodeRecord({ ...message(3, "user"), assistantId: 5 }),
        encodeRecord(message(4, "assistant")),
      ].join(""),
    );
    const created: Array<Record<string, unknown>> = [];
    const { tx } = importTxOf(79, [911, 912, 913, 914], created);
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.assistant.findFirst.mockImplementation(
      async ({ where }: { where: { id: number } }) =>
        ownedAssistantIds.includes(where.id) ? { id: where.id } : null,
    );
    await makeService().importFromFile(1, 3, file);
    return { created, tx };
  };

  it("消息级 assistantId 逐个过归属（去重后查询）：不属于本人的置空、属于本人的带入；会话级为 null 不连坐", async () => {
    const { created, tx } = await importWithAssistants(null, [5]);
    expect(created.map((item) => item.assistantId)).toEqual([
      5,
      undefined,
      5,
      undefined,
    ]);
    // 候选去重：5 与 9 各查一次；每次查询带 userId 归属条件
    expect(prismaStub.assistant.findFirst).toHaveBeenCalledTimes(2);
    expect(prismaStub.assistant.findFirst).toHaveBeenCalledWith({
      where: { id: 9, userId: 1 },
      select: { id: true },
    });
    // 会话级为 null：会话行不带 assistantId
    const createdData = tx.session.create.mock.calls[0][0].data;
    expect("assistantId" in createdData).toBe(false);
  });

  it("会话级归属通过时消息级仍逐个校验；会话级不过则消息级一并置空（TR-T6 F6 连坐保留）", async () => {
    const passed = await importWithAssistants(5, [5]);
    expect(passed.created.map((item) => item.assistantId)).toEqual([
      5,
      undefined,
      5,
      undefined,
    ]);
    expect(passed.tx.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ assistantId: 5 }),
      }),
    );
    // 会话级 7 不属于本人：消息级（含属于本人的 5）一并置空，且不再逐个查询
    prismaStub.assistant.findFirst.mockClear();
    const cascaded = await importWithAssistants(7, [5]);
    expect(cascaded.created.map((item) => item.assistantId)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(prismaStub.assistant.findFirst).toHaveBeenCalledTimes(1);
    const createdData = cascaded.tx.session.create.mock.calls[0][0].data;
    expect("assistantId" in createdData).toBe(false);
  });

  // F4 顺带 + F11：事务超时显式放宽；模型继承查询上移到事务之前
  it("导入事务带 30s 超时；模型继承查询在事务之前完成（事务回调内不触达全局 prisma 会话委托）", async () => {
    const file = path.join(dir, "..", "in.jsonl");
    writeFileSync(file, source);
    const created: Array<Record<string, unknown>> = [];
    const { tx } = importTxOf(78, [911, 912], created);
    let sessionReadsInTx = -1;
    prismaStub.$transaction.mockImplementation(
      async (run: (client: typeof tx) => Promise<unknown>) => {
        const before = prismaStub.session.findFirst.mock.calls.length;
        const result = await run(tx);
        sessionReadsInTx =
          prismaStub.session.findFirst.mock.calls.length - before;
        return result;
      },
    );
    prismaStub.workspace.findFirst.mockResolvedValue({ id: 3 });
    prismaStub.session.findFirst.mockResolvedValue({ currentModelId: 42 });
    await makeService().importFromFile(1, 3, file);
    expect(prismaStub.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 30_000,
    });
    expect(prismaStub.session.findFirst).toHaveBeenCalledWith({
      where: { workspaceId: 3, currentModelId: { not: null }, userId: 1 },
      orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      select: { currentModelId: true },
    });
    expect(sessionReadsInTx).toBe(0);
    expect(tx.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ currentModelId: 42 }),
      }),
    );
  });
});

describe("显式动作异常映射与导出细节", () => {
  it("pathForUser 库查询抛错 → TRANSCRIPT_UNAVAILABLE 且先告警", async () => {
    prismaStub.session.findFirst.mockRejectedValue(new Error("db down"));
    await expect(makeService().reveal(12, 1)).rejects.toThrow(
      "TRANSCRIPT_UNAVAILABLE",
    );
    expect(warn).toHaveBeenCalled();
  });

  it("同步不可用 → TRANSCRIPT_UNAVAILABLE；复制失败 → TRANSCRIPT_EXPORT_FAILED 且先告警、不留临时文件", async () => {
    prismaStub.session.findFirst.mockResolvedValue({ id: 12, title: "标题" });
    const broken = makeDb();
    (broken.db.session.findUnique as Mock).mockRejectedValue(new Error("boom"));
    await expect(makeService({ db: broken.db }).reveal(12, 1)).rejects.toThrow(
      "TRANSCRIPT_UNAVAILABLE",
    );
    warn.mockClear();
    const target = path.join(dir, "no-such-dir", "out.jsonl");
    await expect(makeService().exportToFile(12, 1, target)).rejects.toThrow(
      "TRANSCRIPT_EXPORT_FAILED",
    );
    expect(warn).toHaveBeenCalled();
    expect(existsSync(target)).toBe(false);
  });

  it("safeExportName：按码点截断 60，代理对不被切断", () => {
    const body = safeExportName("😀".repeat(61), 9).slice(
      0,
      -"-9.jsonl".length,
    );
    expect(Array.from(body)).toHaveLength(60);
    expect(body).toHaveLength(120);
    expect(body.codePointAt(body.length - 2)).toBe(0x1f600);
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
    invalidateTranscriptSettings();
    expect(await sessionTranscripts().sync(12)).toBeNull();
  });

  it("开关 关 → 开：失效缓存后下一调用读到新值（文件恢复写入）", async () => {
    prismaStub.session.findUnique.mockResolvedValue(sessionRow());
    prismaStub.message.findMany.mockResolvedValue([]);
    // 沿用上一用例留下的关态
    expect(await sessionTranscripts().sync(12)).toBeNull();
    prismaStub.option.findMany.mockResolvedValue([]);
    invalidateTranscriptSettings();
    expect(await sessionTranscripts().sync(12)).toMatch(
      /transcripts[/\\]12\.jsonl$/,
    );
  });

  it("能力探测否定（集成）：缺 session.findMany → 全入口 no-op 且不构造投影器；否定被缓存", async () => {
    invalidateTranscriptSettings();
    const delegate = prismaStub.session as Record<string, unknown>;
    const findMany = delegate.findMany;
    delete delegate.findMany;
    const getVersion = vi.spyOn(app, "getVersion");
    try {
      await sessionTranscripts().touch(12);
      await sessionTranscripts().turnHooks().turnStart(12, {
        turnKey: "t",
        kind: "send",
        resumed: false,
      });
      await sessionTranscripts().remove([12]);
      await expect(sessionTranscripts().sweepOrphans()).resolves.toBe(0);
      expect(getVersion).not.toHaveBeenCalled();
      // 否定结果被缓存：恢复委托后仍关闭，且未发起 option 读
      delegate.findMany = findMany;
      expect(await sessionTranscripts().sync(12)).toBeNull();
      expect(prismaStub.option.findMany).not.toHaveBeenCalled();
    } finally {
      delegate.findMany = findMany;
      getVersion.mockRestore();
      invalidateTranscriptSettings();
    }
  });

  // F10（终审修复波）：取行 select 单源 core——两端门面不再各抄一份八列
  it("单例装配：投影面取消息行经 TRANSCRIPT_MESSAGE_SELECT 钉八列（core 单源）", async () => {
    prismaStub.option.findMany.mockResolvedValue([]);
    prismaStub.session.findUnique.mockResolvedValue(sessionRow());
    // 首次调用是全量 id 探测（select {id}），其后按 id 集取行才带八列 select
    prismaStub.message.findMany.mockResolvedValueOnce([{ id: 1 }]);
    prismaStub.message.findMany.mockResolvedValue([messageRow(1)]);
    invalidateTranscriptSettings();
    try {
      await expect(sessionTranscripts().sync(12)).resolves.toMatch(
        /transcripts[/\\]12\.jsonl$/,
      );
      // 桌面 Prisma 委托经 core 单源常量钉列——不再手抄八列
      expect(prismaStub.message.findMany).toHaveBeenCalledWith({
        where: { sessionId: 12, id: { in: [1] } },
        orderBy: { id: "asc" },
        select: TRANSCRIPT_MESSAGE_SELECT,
      });
      expect(Object.keys(TRANSCRIPT_MESSAGE_SELECT).sort()).toEqual(
        Object.keys(messageRow(1)).sort(),
      );
    } finally {
      prismaStub.message.findMany.mockReset();
      invalidateTranscriptSettings();
    }
  });
});

describe("保留期（RM 批：门面 sweepExpired 读 option 行，spec 2026-12-22 §4.1 / §4.3）", () => {
  const RETENTION = OPTION_NAMES.transcriptsRetention;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const ageFile = (sessionId: number, daysAgo: number) => {
    const at = new Date(Date.now() - daysAgo * DAY_MS);
    utimesSync(fileOf(sessionId), at, at);
  };
  const optionReads = () => prismaStub.option.findMany.mock.calls.length;

  beforeEach(() => {
    mkdirSync(dir, { recursive: true });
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
      .spyOn(sessionTranscripts(), "sweepExpiredWithInfo")
      .mockResolvedValue({ removed: 0, days: null });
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
