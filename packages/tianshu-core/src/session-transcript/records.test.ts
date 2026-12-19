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
      "\n",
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
    expect(
      parseTranscriptText(whole + '\n {"type":"user","uuid"').skipped,
    ).toEqual([{ line: 2, reason: "invalid-json" }]);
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
    expect(blocksToColumn(message({ blocks: null, blocksRaw: "oops" }))).toBe(
      "oops",
    );
    expect(blocksToColumn(message({ blocks: null }))).toBe("[]");
  });

  it("parseTranscriptText：空文本返回空 records、零 skipped", () => {
    expect(parseTranscriptText("")).toEqual({ records: [], skipped: [] });
  });
});
