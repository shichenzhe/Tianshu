import { describe, expect, it } from "vitest";
import {
  encodeRecord,
  TRANSCRIPT_SCHEMA_VERSION,
  type CompactBoundaryRecord,
  type TranscriptRecord,
  type TruncateRecord,
} from "./records";
import { parseTranscriptImport, TRANSCRIPT_IMPORT_MAX_BYTES } from "./importer";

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

/** 末条压缩边界：缺省压缩点 3（活链末条），可覆盖任意字段 */
const boundaryWith = (
  overrides: Partial<CompactBoundaryRecord> = {},
): CompactBoundaryRecord => ({
  type: "compact_boundary",
  trigger: "manual",
  summary: "摘要",
  compactedUpToId: 3,
  uuid: "c",
  timestamp: ts,
  ...env,
  ...overrides,
});

/** meta + 三条消息 + 末尾压缩边界的记录文本（压缩态用例共用） */
const transcriptWith = (boundary: CompactBoundaryRecord): string =>
  [
    meta(),
    message(1, "user"),
    message(2, "assistant"),
    message(3, "user"),
    boundary,
  ]
    .map(encodeRecord)
    .join("");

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

  it("边界带保留窗口且两个原 id 都是活链成员 → 恢复两个原 id", () => {
    expect(
      parseTranscriptImport(
        transcriptWith(boundaryWith({ keptFromId: 1, keptToId: 2 })),
      ),
    ).toMatchObject({
      ok: true,
      value: {
        summary: "摘要",
        compactedUpToOriginalId: 3,
        compactedKeptFromOriginalId: 1,
        compactedKeptToOriginalId: 2,
      },
    });
  });

  it("旧文件的边界没有这两个字段 → 两个原 id 为 null，摘要与压缩点照常恢复", () => {
    expect(parseTranscriptImport(transcriptWith(boundaryWith()))).toMatchObject(
      {
        ok: true,
        value: {
          summary: "摘要",
          compactedUpToOriginalId: 3,
          compactedKeptFromOriginalId: null,
          compactedKeptToOriginalId: null,
        },
      },
    );
  });

  it("保留窗口的原 id 不在活链 → 保留窗口丢弃，摘要与压缩点仍在", () => {
    expect(
      parseTranscriptImport(
        transcriptWith(boundaryWith({ keptFromId: 1, keptToId: 9 })),
      ),
    ).toMatchObject({
      ok: true,
      value: {
        summary: "摘要",
        compactedUpToOriginalId: 3,
        compactedKeptFromOriginalId: null,
        compactedKeptToOriginalId: null,
      },
    });
  });

  it("压缩点不在活链 → 压缩态整体丢弃：保留窗口的原 id 即使在活链也不恢复", () => {
    expect(
      parseTranscriptImport(
        transcriptWith(
          boundaryWith({ compactedUpToId: 99, keptFromId: 1, keptToId: 2 }),
        ),
      ),
    ).toMatchObject({
      ok: true,
      value: {
        summary: null,
        compactedUpToOriginalId: null,
        compactedKeptFromOriginalId: null,
        compactedKeptToOriginalId: null,
      },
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

  // 导入加固（挂账清偿批 2，P3-170 (4)）：体积上限 + 消息记录结构校验
  it("超体积上限 → TOO_LARGE；只有 blocksRaw / 块无字符串 type 的消息记录 → CORRUPT_LINES 带行号", () => {
    expect(
      parseTranscriptImport("x".repeat(TRANSCRIPT_IMPORT_MAX_BYTES + 1)),
    ).toEqual({ ok: false, error: "TOO_LARGE" });
    const messageWith = (
      overrides: Record<string, unknown>,
    ): TranscriptRecord =>
      ({ ...message(1, "user"), ...overrides }) as TranscriptRecord;
    // 只有 blocksRaw（保全行，无 blocks 数组）→ 判坏行
    expect(
      parseTranscriptImport(
        encodeRecord(meta()) +
          encodeRecord(
            messageWith({
              blocks: null,
              blocksRaw: '["not-an-object-block"]',
            }),
          ),
      ),
    ).toEqual({ ok: false, error: "CORRUPT_LINES", detail: "2" });
    // blocks 里有不带字符串 type 的块 → 同判坏行
    expect(
      parseTranscriptImport(
        encodeRecord(meta()) +
          encodeRecord(messageWith({ blocks: [{ text: "无 type" }] })),
      ),
    ).toEqual({ ok: false, error: "CORRUPT_LINES", detail: "2" });
  });

  it("结构校验不拦合法样例：带字符串 type 的块照常 ok", () => {
    const result = parseTranscriptImport(
      encodeRecord(meta()) +
        encodeRecord(message(1, "user")) +
        encodeRecord(message(2, "assistant")),
    );
    expect(result).toMatchObject({
      ok: true,
      value: { messages: [{ originalId: 1 }, { originalId: 2 }] },
    });
  });
});
