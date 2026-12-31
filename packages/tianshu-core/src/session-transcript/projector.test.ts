import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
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
import { parseTranscriptText } from "./records";
import {
  type TranscriptMessageRow,
  type TranscriptSessionRow,
} from "./sync-plan";
import {
  SessionTranscriptProjector,
  TRANSCRIPT_MESSAGE_SELECT,
  TRANSCRIPT_SESSION_SELECT,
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
      findMany: vi.fn(async ({ where }: { where: { id: { in: number[] } } }) =>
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

/** 投影面所需的会话列（键集按字母序）：与库会话行同键，另加保留窗口两列 */
const SESSION_SELECT_KEYS = [
  "archivedAt",
  "assistantId",
  "compactedKeptFromId",
  "compactedKeptToId",
  "compactedUpToId",
  "createdAt",
  "id",
  "mode",
  "pinnedAt",
  "projectId",
  "summary",
  "title",
  "workspaceId",
];

let dir: string;
let warn: Mock;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "transcript-projector-"));
  warn = vi.fn();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function makeProjector(
  db: TranscriptDb,
  enabled: boolean | (() => boolean) = true,
  clock: () => Date = () => NOW,
  dirPath: string = dir,
) {
  return new SessionTranscriptProjector({
    db,
    dir: dirPath,
    appVersion: () => "0.0.0-test",
    isEnabled: async () =>
      typeof enabled === "function" ? enabled() : enabled,
    sessionCwd: async () => "/w",
    warn,
    now: clock,
  });
}

const fileOf = (sessionId: number) => path.join(dir, `${sessionId}.jsonl`);

const types = (sessionId: number) =>
  parseTranscriptText(readFileSync(fileOf(sessionId), "utf8")).records.map(
    (record) => record.type,
  );

const DAY_MS = 24 * 60 * 60 * 1000;

/** 把记录文件的 mtime 设到距今 daysAgo 天前（保留期以文件 mtime 为时钟，RM2） */
function ageFile(sessionId: number, daysAgo: number): void {
  const at = new Date(Date.now() - daysAgo * DAY_MS);
  utimesSync(fileOf(sessionId), at, at);
}

/** 保留期用例的投影器：时钟取真实当前时间（与 utimes 设定的 mtime 同一时间轴）；
 *  防御分支用例经 dirPath 指定被占位 / 缺席的目录 */
function makeRetentionProjector(
  db: TranscriptDb,
  enabled = true,
  dirPath: string = dir,
) {
  return makeProjector(db, enabled, () => new Date(), dirPath);
}

type StoreInternals = {
  modifiedAt: (sessionId: number) => Promise<number>;
  remove: (sessionId: number) => Promise<boolean>;
};

/** 读投影器持有的文件层（白盒：包装单个方法以构造竞态与故障） */
function storeOf(projector: SessionTranscriptProjector): StoreInternals {
  return (projector as unknown as { store: StoreInternals }).store;
}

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
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    expect(records[3]).toMatchObject({
      type: "truncate",
      reason: "editAndResend",
      keepUpToMessageId: 1,
      deletedMessageIds: [2],
    });
    expect(records[4]).toMatchObject({
      messageId: 1,
      rev: 2,
      supersedes: (records[1] as { uuid?: string }).uuid,
    });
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

  it("压缩态带保留窗口 → compact_boundary 带 keptFromId / keptToId", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(
      messageRow(1),
      messageRow(2, "assistant"),
      messageRow(3),
    );
    const projector = makeProjector(db);
    await projector.sync(12);
    state.sessions[0] = sessionRow({
      summary: "摘要",
      compactedUpToId: 3,
      compactedKeptFromId: 1,
      compactedKeptToId: 2,
    });
    await projector.sync(12, { compactTrigger: "manual" });
    expect(types(12)).toEqual([
      "session_meta",
      "user",
      "assistant",
      "user",
      "compact_boundary",
    ]);
    const boundary = parseTranscriptText(readFileSync(fileOf(12), "utf8"))
      .records[4];
    expect(boundary).toMatchObject({
      type: "compact_boundary",
      trigger: "manual",
      summary: "摘要",
      compactedUpToId: 3,
      keptFromId: 1,
      keptToId: 2,
    });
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
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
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
    await projector.turnStart(12, {
      turnKey: "t1",
      kind: "send",
      resumed: false,
    });
    await projector.turnEnd(12, {
      turnKey: "t1",
      status: "completed",
      durationMs: 5,
    });
    await projector.turnStart(12, {
      turnKey: "t2",
      kind: "regenerate",
      resumed: false,
    });
    await projector.turnInterrupted(12, "NO_MODEL");
    await projector.turnInterrupted(12, "无未收尾回合时应无操作");
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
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
    expect(records[4]).toMatchObject({
      durationMs: 0,
      errorMessage: "NO_MODEL",
    });
  });

  it("turnInterrupted 超长 errorMessage 截到 2000 字符", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    const projector = makeProjector(db);
    await projector.turnStart(12, {
      turnKey: "t1",
      kind: "send",
      resumed: false,
    });
    await projector.turnInterrupted(12, "X".repeat(2500));
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    const end = records[records.length - 1] as { errorMessage?: string };
    expect(end.errorMessage).toBe("X".repeat(2000));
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

  it("开关关闭后事件入口不再落盘（文件字节不变）；remove 仍删文件", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    let enabled = true;
    const projector = makeProjector(db, () => enabled);
    await projector.sync(12);
    enabled = false;
    const before = readFileSync(fileOf(12), "utf8");
    await projector.turnStart(12, {
      turnKey: "t1",
      kind: "send",
      resumed: false,
    });
    await projector.turnInterrupted(12, "NO_MODEL");
    await projector.turnEnd(12, {
      turnKey: "t1",
      status: "completed",
      durationMs: 1,
    });
    await projector.appendEvent(12, {
      type: "turn_start",
      turnKey: "t2",
      kind: "send",
      resumed: false,
    });
    expect(readFileSync(fileOf(12), "utf8")).toBe(before);
    await projector.remove([12]);
    expect(existsSync(fileOf(12))).toBe(false);
  });

  it("并发串行：同会话连发不交错，事件行序与调用序一致，消息行不重复", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    state.messages.push(messageRow(2, "assistant"));
    await Promise.all([
      projector.appendEvent(12, {
        type: "turn_start",
        turnKey: "a",
        kind: "send",
        resumed: false,
      }),
      projector.turnStart(12, { turnKey: "b", kind: "send", resumed: false }),
      projector.touch(12),
      projector.turnEnd(12, {
        turnKey: "b",
        status: "completed",
        durationMs: 1,
      }),
      projector.sync(12),
    ]);
    const parsed = parseTranscriptText(readFileSync(fileOf(12), "utf8"));
    expect(parsed.skipped).toEqual([]);
    const events = parsed.records
      .filter((r) => r.type === "turn_start" || r.type === "turn_end")
      .map((r) => [r.type, (r as { turnKey?: string }).turnKey]);
    expect(events).toEqual([
      ["turn_start", "a"],
      ["turn_start", "b"],
      ["turn_end", "b"],
    ]);
    const ids = parsed.records
      .filter((r) => r.type === "user" || r.type === "assistant")
      .map((r) => (r as { messageId?: number }).messageId);
    expect(ids).toEqual([1, 2]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "落盘失败告警且不拒绝；恢复权限后尾链续走",
    async () => {
      const { state, db } = makeDb();
      state.sessions.push(sessionRow());
      state.messages.push(messageRow(1));
      const projector = makeProjector(db);
      await projector.sync(12);
      chmodSync(fileOf(12), 0o400);
      await expect(
        projector.appendEvent(12, {
          type: "turn_start",
          turnKey: "t1",
          kind: "send",
          resumed: false,
        }),
      ).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      chmodSync(fileOf(12), 0o600);
      await projector.appendEvent(12, {
        type: "turn_end",
        turnKey: "t1",
        status: "completed",
        durationMs: 1,
      });
      expect(types(12)).toEqual(["session_meta", "user", "turn_end"]);
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "写失败不提交索引；恢复后新消息行恰出现一次",
    async () => {
      const { state, db } = makeDb();
      state.sessions.push(sessionRow());
      state.messages.push(messageRow(1));
      const projector = makeProjector(db);
      await projector.sync(12);
      state.messages.push(messageRow(2, "assistant"));
      chmodSync(fileOf(12), 0o400);
      expect(await projector.sync(12)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      chmodSync(fileOf(12), 0o600);
      expect(await projector.sync(12)).toBe(fileOf(12));
      const records = parseTranscriptText(
        readFileSync(fileOf(12), "utf8"),
      ).records;
      const m2 = records.filter(
        (r) => (r as { messageId?: number }).messageId === 2,
      );
      expect(m2).toHaveLength(1);
    },
  );

  it("turnEnd 对没有开着的回合仍写出 turn_end 行", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    const projector = makeProjector(db);
    await projector.turnEnd(12, {
      turnKey: "x",
      status: "completed",
      durationMs: 3,
    });
    expect(types(12)).toEqual(["session_meta", "turn_end"]);
  });

  it("sweepOrphans 库查询失败返回 0 且不拒绝", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    const projector = makeProjector(db);
    await projector.sync(12);
    writeFileSync(fileOf(99), "");
    (db.session.findMany as Mock).mockRejectedValueOnce(new Error("boom"));
    await expect(projector.sweepOrphans()).resolves.toBe(0);
    expect(existsSync(fileOf(99))).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  // F9（终审修复波）：目录不可读时 listSessionIds 上抛——清扫不再静默返回 0
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "sweepOrphans 记录目录不可读：告警（带原始错误）并返回 0，文件原样保留",
    async () => {
      const { db } = makeDb();
      const projector = makeProjector(db);
      writeFileSync(fileOf(99), "");
      chmodSync(dir, 0o000);
      try {
        await expect(projector.sweepOrphans()).resolves.toBe(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
          "[transcript] session 0 会话记录孤儿清扫失败",
          expect.anything(),
        );
      } finally {
        chmodSync(dir, 0o700);
      }
      expect(existsSync(fileOf(99))).toBe(true);
    },
  );

  it("recordTruncate：删除项全未录不写空墓碑行；无文件且无改写不建文件", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    const before = readFileSync(fileOf(12), "utf8");
    await projector.recordTruncate(12, {
      reason: "cascade",
      keepUpToMessageId: null,
      deletedMessageIds: [999],
    });
    expect(readFileSync(fileOf(12), "utf8")).toBe(before);
    // F8（终审修复波）：会话 13 与其消息先入库——删掉实现里「无文件且无
    // 改写不建文件」的守卫后，尾部同步会为在库会话建文件，本断言即红
    // （原写法会话不在库内，同步因会话不存在返回 null，断言恒真）
    state.sessions.push(sessionRow({ id: 13 }));
    state.messages.push({ ...messageRow(101), sessionId: 13 });
    await projector.recordTruncate(13, {
      reason: "cascade",
      keepUpToMessageId: null,
      deletedMessageIds: [101],
    });
    expect(existsSync(fileOf(13))).toBe(false);
  });

  it("sync 会话不存在返回 null；文件被外部删除后 touch 不重建", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    expect(await projector.sync(999)).toBeNull();
    rmSync(fileOf(12));
    await projector.touch(12);
    expect(existsSync(fileOf(12))).toBe(false);
  });

  it("LRU 淘汰后 touch 仍重探文件并追加", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = new SessionTranscriptProjector({
      db,
      dir,
      appVersion: () => "0.0.0-test",
      isEnabled: async () => true,
      sessionCwd: async () => "/w",
      warn,
      now: () => NOW,
      maxTrackedSessions: 1,
    });
    await projector.sync(12);
    state.sessions.push(sessionRow({ id: 13 }));
    state.messages.push({ ...messageRow(100), sessionId: 13 });
    await projector.sync(13);
    state.messages.push(messageRow(2, "assistant"));
    await projector.touch(12);
    expect(types(12)).toEqual(["session_meta", "user", "assistant"]);
  });

  it("库行缺可选列时安全降级为 null，不抛", async () => {
    const { state, db } = makeDb();
    state.sessions.push({
      id: 12,
      title: "缺列会话",
      workspaceId: 3,
      createdAt: CREATED_AT,
    } as unknown as TranscriptSessionRow);
    state.messages.push({
      sessionId: 12,
      id: 1,
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "m1" }]),
      createdAt: CREATED_AT,
    } as unknown as StoredMessage);
    const projector = makeProjector(db);
    expect(await projector.sync(12)).toBe(fileOf(12));
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    expect(records[0]).toMatchObject({
      type: "session_meta",
      mode: null,
      assistantId: null,
      projectId: null,
    });
    expect(records[1]).toMatchObject({
      messageId: 1,
      modelId: null,
      assistantId: null,
      error: null,
      durationMs: null,
    });
  });

  // ---------- F2（终审修复波）：关态期间的改写待办 ----------

  const REWRITTEN_BLOCKS = '[{"type":"text","text":"改过"}]';

  it("关态下 recordTruncate 带改写：零写入但登记 dirty；重开后 sync 以 rev 2 重录", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1), messageRow(2, "assistant"));
    let enabled = true;
    const projector = makeProjector(db, () => enabled);
    await projector.sync(12);
    const before = readFileSync(fileOf(12), "utf8");
    // 关态：就地改写消息 1、删尾消息 2——文件字节不变（关闭后不写任何行）
    enabled = false;
    state.messages[0] = { ...messageRow(1), blocks: REWRITTEN_BLOCKS };
    state.messages.pop();
    await projector.recordTruncate(12, {
      reason: "editAndResend",
      keepUpToMessageId: 1,
      deletedMessageIds: [2],
      rewrittenMessageId: 1,
    });
    expect(readFileSync(fileOf(12), "utf8")).toBe(before);
    // 重开：下一次同步把改写行重录（rev 2、改后文本），被删尾部由规则 5 对账
    enabled = true;
    expect(await projector.sync(12)).toBe(fileOf(12));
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
    expect((records[3] as { blocks: Array<{ text: string }> }).blocks).toEqual([
      { type: "text", text: "改过" },
    ]);
    expect(records[4]).toMatchObject({
      type: "truncate",
      reason: "reconcile",
      deletedMessageIds: [2],
    });
  });

  it("markDirty：纯内存——不写文件、不查库；其后 sync 把仍在库的脏行以 rev 2 重录一次", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    const before = readFileSync(fileOf(12), "utf8");
    state.messages[0] = { ...messageRow(1), blocks: REWRITTEN_BLOCKS };
    const sessionReads = (db.session.findUnique as Mock).mock.calls.length;
    const messageReads = (db.message.findIds as Mock).mock.calls.length;
    await expect(projector.markDirty(12, [1])).resolves.toBeUndefined();
    expect(readFileSync(fileOf(12), "utf8")).toBe(before);
    expect((db.session.findUnique as Mock).mock.calls).toHaveLength(
      sessionReads,
    );
    expect((db.message.findIds as Mock).mock.calls).toHaveLength(messageReads);
    await projector.sync(12);
    await projector.sync(12);
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    const rewritten = records.filter(
      (record) => (record as { rev?: number }).rev === 2,
    );
    expect(rewritten).toHaveLength(1);
    expect(rewritten[0]).toMatchObject({ messageId: 1 });
  });

  it("markDirty：关态 / 无文件 / 空 id 集均不建文件不拒绝；同步失败时待办保留待下次", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db, false);
    await expect(projector.markDirty(12, [1])).resolves.toBeUndefined();
    await expect(projector.markDirty(12, [])).resolves.toBeUndefined();
    await expect(projector.markDirty(404, [7])).resolves.toBeUndefined();
    expect(existsSync(fileOf(12))).toBe(false);
    expect(existsSync(fileOf(404))).toBe(false);
    // 开态后首刷失败（库读异常）：dirty 不丢，恢复后重录恰一次
    const on = makeProjector(db);
    await on.sync(12);
    state.messages[0] = { ...messageRow(1), blocks: REWRITTEN_BLOCKS };
    await on.markDirty(12, [1]);
    (db.session.findUnique as Mock).mockRejectedValueOnce(new Error("boom"));
    expect(await on.sync(12)).toBeNull();
    await on.sync(12);
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
    expect(
      records.filter((r) => (r as { rev?: number }).rev === 2),
    ).toHaveLength(1);
  });

  it("TRANSCRIPT_MESSAGE_SELECT：恰为投影面所需八列（与库消息行同键）；投影器取行形状不带 select", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    state.messages.push(messageRow(1));
    const projector = makeProjector(db);
    await projector.sync(12);
    expect(db.message.findMany).toHaveBeenCalledWith({
      where: { sessionId: 12, id: { in: [1] } },
      orderBy: { id: "asc" },
    });
    expect(Object.keys(TRANSCRIPT_MESSAGE_SELECT).sort()).toEqual(
      Object.keys(messageRow(1))
        .filter((key) => key !== "sessionId")
        .sort(),
    );
  });

  // 内存库不按 select 裁列：这里不钉键集的话，删掉保留窗口两列测试仍绿——
  // 而宿主（两端 Prisma）是按它钉列取会话行的
  it("TRANSCRIPT_SESSION_SELECT：恰为投影面所需会话列（含保留窗口两列）；投影器取会话行经它钉列", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    const projector = makeProjector(db);
    await projector.sync(12);
    expect(db.session.findUnique).toHaveBeenCalledWith({
      where: { id: 12 },
      select: TRANSCRIPT_SESSION_SELECT,
    });
    expect(Object.keys(TRANSCRIPT_SESSION_SELECT).sort()).toEqual(
      SESSION_SELECT_KEYS,
    );
    expect(
      Object.values(TRANSCRIPT_SESSION_SELECT).every((on) => on === true),
    ).toBe(true);
  });

  // 行查询分块（挂账清偿批 2，P3-170 (1)）：单条 `id IN (…)` 受 SQLite
  // 绑定变量上限约束——约 3.2 万条消息的会话全量重建即失败
  it("行查询按 900 条分块：2000 个 id 恰 3 段（900/900/200）、每段升序，返回行与替身库全量升序一致", async () => {
    const { state, db } = makeDb();
    state.sessions.push(sessionRow());
    const ids = Array.from({ length: 2000 }, (_, i) => i + 1);
    for (const id of ids) {
      state.messages.push(messageRow(id, id % 2 === 0 ? "assistant" : "user"));
    }
    // id 探测倒序返回：分块前须先升序（否则首段即倒序、断言红）
    (db.message.findIds as Mock).mockImplementationOnce(async () =>
      [...ids].reverse().map((id) => ({ id })),
    );
    const projector = makeProjector(db);
    await projector.sync(12);
    const findMany = db.message.findMany as Mock;
    expect(findMany).toHaveBeenCalledTimes(3);
    const chunks = findMany.mock.calls.map(
      (call) => call[0].where.id.in as number[],
    );
    expect(chunks.map((chunk) => chunk.length)).toEqual([900, 900, 200]);
    for (const chunk of chunks) {
      expect([...chunk]).toEqual([...chunk].sort((a, b) => a - b));
    }
    // 替身库忽略排序：每块查询的 orderBy 只能靠调用形状断言钉住
    for (const call of findMany.mock.calls) {
      expect(call[0].orderBy).toEqual({ id: "asc" });
    }
    expect(
      parseTranscriptText(readFileSync(fileOf(12), "utf8"))
        .records.filter(
          (record) => record.type === "user" || record.type === "assistant",
        )
        .map((record) => (record as { messageId?: number }).messageId),
    ).toEqual(ids);
  });
});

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

  it("目录读不出来（外层 catch）：目录位置是普通文件（ENOTDIR 非 ENOENT）告警并返回 0；目录不存在（ENOENT）返回 0 且不告警", async () => {
    const { db } = makeDb();
    // 记录目录的位置上是一个普通文件：readdir 报 ENOTDIR——宽容面只认
    // ENOENT，其余错误上抛，落进 sweepExpired 自己的 catch
    const blocked = path.join(dir, "blocked");
    writeFileSync(blocked, "");
    const atBlocked = makeRetentionProjector(db, true, blocked);
    expect(await atBlocked.sweepExpired(30)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      "[transcript] session 0 会话记录过期清扫失败",
      expect.anything(),
    );
    expect(existsSync(blocked)).toBe(true);
    // 对照：目录不存在是宽容面（ENOENT → 空表），返回 0 且不新增告警
    const atMissing = makeRetentionProjector(
      db,
      true,
      path.join(dir, "missing"),
    );
    expect(await atMissing.sweepExpired(30)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it.skipIf(process.platform === "win32")(
    "单个文件时间读失败（逐 stat catch）：软链指向普通文件下方（ENOTDIR 非 ENOENT）只告警跳过，其余过期文件照删",
    async () => {
      const { db } = makeDb();
      const projector = makeRetentionProjector(db);
      // 目录内放普通文件 blocker，软链 5.jsonl → blocker/x：stat 跟随软链
      // 解析到「普通文件下面的路径」，报 ENOTDIR 而非 ENOENT——逐 stat
      // catch 分支的确定性触发（blocker 本身非记录命名，不入候选）
      writeFileSync(path.join(dir, "blocker"), "");
      symlinkSync(path.join(dir, "blocker", "x"), fileOf(5));
      writeFileSync(fileOf(6), "");
      ageFile(6, 40);
      expect(await projector.sweepExpired(30)).toBe(1);
      // 断链用 lstat 探测（existsSync 跟随软链，断链恒 false）
      expect(lstatSync(fileOf(5)).isSymbolicLink()).toBe(true);
      expect(existsSync(fileOf(6))).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        "[transcript] session 5 会话记录文件时间读取失败",
        expect.anything(),
      );
    },
  );
});
