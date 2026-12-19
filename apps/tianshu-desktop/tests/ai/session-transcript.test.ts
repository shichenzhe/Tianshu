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

import { app, shell } from "electron";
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
      data: { summary: "摘要", compactedUpToId: 901 },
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
      data: { summary: null, compactedUpToId: null },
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
    invalidateTranscriptEnabled();
    expect(await sessionTranscripts().sync(12)).toBeNull();
  });

  it("开关 关 → 开：失效缓存后下一调用读到新值（文件恢复写入）", async () => {
    prismaStub.session.findUnique.mockResolvedValue(sessionRow());
    prismaStub.message.findMany.mockResolvedValue([]);
    // 沿用上一用例留下的关态
    expect(await sessionTranscripts().sync(12)).toBeNull();
    prismaStub.option.findMany.mockResolvedValue([]);
    invalidateTranscriptEnabled();
    expect(await sessionTranscripts().sync(12)).toMatch(
      /transcripts[/\\]12\.jsonl$/,
    );
  });

  it("能力探测否定（集成）：缺 session.findMany → 全入口 no-op 且不构造投影器；否定被缓存", async () => {
    invalidateTranscriptEnabled();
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
      invalidateTranscriptEnabled();
    }
  });
});
