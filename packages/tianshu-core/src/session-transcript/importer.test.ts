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

  // F3（终审修复波）：落库阶段判坏（如 createdAt 非法）须能报出记录文件行号
  it("ImportedMessage.line：活链消息的记录文件内 1 基行号（空行不占位，按活链序）", () => {
    // 空行须是 "\n"：行 1 空、行 2 meta、行 3 消息 2、行 4 空、行 5 消息 1
    const text = [
      "\n",
      encodeRecord(meta()),
      encodeRecord(message(2, "assistant")),
      "\n",
      encodeRecord(message(1, "user")),
    ].join("");
    const result = parseTranscriptImport(text);
    expect(result).toMatchObject({
      ok: true,
      value: {
        messages: [
          { originalId: 1, line: 5 },
          { originalId: 2, line: 3 },
        ],
      },
    });
  });
});
