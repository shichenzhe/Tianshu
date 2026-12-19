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
import { parseTranscriptText } from "./records";
import {
  type TranscriptMessageRow,
  type TranscriptSessionRow,
} from "./sync-plan";
import { SessionTranscriptProjector, type TranscriptDb } from "./projector";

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
    const records = parseTranscriptText(
      readFileSync(fileOf(12), "utf8"),
    ).records;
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
