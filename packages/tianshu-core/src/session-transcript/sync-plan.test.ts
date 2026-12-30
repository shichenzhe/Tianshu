import { describe, expect, it } from "vitest";
import type { TranscriptLine } from "./records";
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
    const meta = first.records[0];
    if (meta.type !== "session_meta") {
      throw new Error("重建后首行须为 session_meta");
    }
    expect(index.sessionUuid).toBe(meta.sessionUuid);
    expect(meta.uuid).not.toBe("");
    expect(meta.sessionUuid).not.toBe("");
    expect(meta.uuid).not.toBe(meta.sessionUuid);
    expect(index.origin).toBe("backfill");
    expect(index.messages.get(1)).toMatchObject({ tombstoned: false });
    expect(index.messages.get(2)).toMatchObject({ tombstoned: true });
    expect(index.messages.has(99)).toBe(false);
    expect(buildTranscriptIndex([])).toBeNull();
  });

  it("重录记录回放清墓碑：重建索引与内存路径一致，再同步零记录", () => {
    const gen = ids();
    const first = planTranscriptSync({
      ...base,
      ids: gen,
      index: null,
      messageIds: [1, 2],
      rows: [row(1), row(2, "assistant")],
    });
    const cut = planExplicitTruncate(first.index, {
      reason: "regenerate",
      keepUpToMessageId: 1,
      deletedMessageIds: [2],
      ids: gen,
    });
    const revived = planTranscriptSync({
      ...base,
      ids: gen,
      index: cut.index,
      messageIds: [1, 2],
      rows: [row(2, "assistant")],
    });
    // 文件序：meta, m1, m2(r1), truncate[2], m2(r2)
    const index = buildIndexOrThrow([
      ...first.records,
      cut.record,
      ...revived.records,
    ]);
    expect(index.messages.get(2)).toMatchObject({ rev: 2, tombstoned: false });
    const again = planTranscriptSync({
      ...base,
      index,
      messageIds: [1, 2],
      rows: [row(2, "assistant")],
    });
    expect(again.records).toEqual([]);
  });

  it("结构不完整的已知类型行不炸索引构建（按未知行跳过）", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [row(1)],
    });
    const broken: TranscriptLine = {
      type: "truncate",
      reason: "reconcile",
      keepUpToMessageId: null,
      uuid: "u-x",
      timestamp: "2026-12-19T00:00:00.000Z",
      sessionId: 12,
      sessionUuid: first.index.sessionUuid,
    };
    const index = buildIndexOrThrow([...first.records, broken]);
    expect(index.messages.get(1)).toMatchObject({ tombstoned: false });
  });

  it("session_state / compact_boundary 回放进 state / compact", () => {
    const gen = ids();
    const first = planTranscriptSync({
      ...base,
      ids: gen,
      index: null,
      messageIds: [],
      rows: [],
    });
    const renamed = planTranscriptSync({
      ...base,
      ids: gen,
      session: session({
        title: "改名了",
        pinnedAt: new Date("2026-12-03T00:00:00.000Z"),
      }),
      index: first.index,
      messageIds: [],
      rows: [],
    });
    const compacted = planTranscriptSync({
      ...base,
      ids: gen,
      session: session({
        title: "改名了",
        pinnedAt: new Date("2026-12-03T00:00:00.000Z"),
        summary: "摘要",
        compactedUpToId: 7,
      }),
      index: renamed.index,
      messageIds: [],
      rows: [],
    });
    const index = buildIndexOrThrow([
      ...first.records,
      ...renamed.records,
      ...compacted.records,
    ]);
    expect(index.state).toEqual({
      title: "改名了",
      pinnedAt: "2026-12-03T00:00:00.000Z",
      archivedAt: null,
      mode: null,
      assistantId: null,
      projectId: null,
    });
    expect(index.compact).toEqual({
      summary: "摘要",
      compactedUpToId: 7,
      keptFromId: null,
      keptToId: null,
    });
  });

  it("回放：带保留窗口的边界恢复 index.compact；不带字段的旧边界两个字段为 null", () => {
    const gen = ids();
    const first = planTranscriptSync({
      ...base,
      ids: gen,
      index: null,
      messageIds: [],
      rows: [],
    });
    const windowed = session({
      summary: "摘要",
      compactedUpToId: 7,
      compactedKeptFromId: 5,
      compactedKeptToId: 6,
    });
    const compacted = planTranscriptSync({
      ...base,
      ids: gen,
      session: windowed,
      index: first.index,
      messageIds: [],
      rows: [],
    });
    const replayed = buildIndexOrThrow([
      ...first.records,
      ...compacted.records,
    ]);
    expect(replayed.compact).toEqual({
      summary: "摘要",
      compactedUpToId: 7,
      keptFromId: 5,
      keptToId: 6,
    });
    // 回放出的窗口与库一致：再同步零记录（冷加载不重复落边界）
    expect(
      planTranscriptSync({
        ...base,
        session: windowed,
        index: replayed,
        messageIds: [],
        rows: [],
      }).records,
    ).toEqual([]);
    // 旧文件的边界没有这两个字段
    const legacy: TranscriptLine = {
      type: "compact_boundary",
      trigger: "manual",
      summary: "旧摘要",
      compactedUpToId: 3,
      uuid: "c-legacy",
      timestamp: "2026-12-19T00:00:00.000Z",
      sessionId: 12,
      sessionUuid: first.index.sessionUuid,
    };
    expect(buildIndexOrThrow([...first.records, legacy]).compact).toEqual({
      summary: "旧摘要",
      compactedUpToId: 3,
      keptFromId: null,
      keptToId: null,
    });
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

  it("规则 1：无文件仅一条消息（交互首回合首建）→ origin=new——触发回合的用户消息不算历史", () => {
    const plan = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1],
      rows: [row(1)],
    });
    expect(plan.records[0]).toMatchObject({
      type: "session_meta",
      origin: "new",
    });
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
      origin: "new",
    });
    expect(plan.records).toHaveLength(2);
    expect(plan.index.sessionUuid).not.toBe(first.index.sessionUuid);
    // 孤儿重建「回到规则 1」：库内已无消息时 origin 取 new
    const emptied = planTranscriptSync({
      ...base,
      session: session({ createdAt: new Date("2026-12-05T00:00:00.000Z") }),
      index: first.index,
      messageIds: [],
      rows: [],
    });
    expect(emptied.records).toHaveLength(1);
    expect(emptied.records[0]).toMatchObject({
      type: "session_meta",
      origin: "new",
    });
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

  it("规则 8：写入保留窗口 → compact_boundary 带 keptFromId / keptToId；清除后下一条边界不带这两个字段", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [],
      rows: [],
    });
    const windowed = planTranscriptSync({
      ...base,
      session: session({
        summary: "摘要",
        compactedUpToId: 7,
        compactedKeptFromId: 5,
        compactedKeptToId: 6,
      }),
      index: first.index,
      messageIds: [],
      rows: [],
      compactTrigger: "manual",
    });
    expect(windowed.records[0]).toMatchObject({
      type: "compact_boundary",
      trigger: "manual",
      summary: "摘要",
      compactedUpToId: 7,
      keptFromId: 5,
      keptToId: 6,
    });
    const cleared = planTranscriptSync({
      ...base,
      index: windowed.index,
      messageIds: [],
      rows: [],
    });
    expect(cleared.records[0]).toMatchObject({
      type: "compact_boundary",
      summary: null,
    });
    // 没有保留窗口的边界与改动前逐字节相同：两个键都不出现（不是写成 null）
    expect(cleared.records[0]).toEqual({
      type: "compact_boundary",
      trigger: "reconcile",
      summary: null,
      compactedUpToId: null,
      uuid: expect.any(String),
      timestamp: expect.any(String),
      sessionId: 12,
      sessionUuid: expect.any(String),
    });
    expect(cleared.records[0]).not.toHaveProperty("keptFromId");
    expect(cleared.records[0]).not.toHaveProperty("keptToId");
    expect(cleared.index.compact).toEqual({
      summary: null,
      compactedUpToId: null,
      keptFromId: null,
      keptToId: null,
    });
  });

  it("保留窗口变了但摘要与压缩点没变 → 仍落一条边界；窗口不变 → 零记录", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [],
      rows: [],
    });
    const windowed = session({
      summary: "摘要",
      compactedUpToId: 7,
      compactedKeptFromId: 5,
      compactedKeptToId: 6,
    });
    const plan = planTranscriptSync({
      ...base,
      session: windowed,
      index: first.index,
      messageIds: [],
      rows: [],
      compactTrigger: "manual",
    });
    const widened = { ...windowed, compactedKeptFromId: 4 };
    const changed = planTranscriptSync({
      ...base,
      session: widened,
      index: plan.index,
      messageIds: [],
      rows: [],
      compactTrigger: "manual",
    });
    expect(changed.records).toHaveLength(1);
    expect(changed.records[0]).toMatchObject({
      type: "compact_boundary",
      summary: "摘要",
      compactedUpToId: 7,
      keptFromId: 4,
      keptToId: 6,
    });
    expect(
      planTranscriptSync({
        ...base,
        session: widened,
        index: changed.index,
        messageIds: [],
        rows: [],
      }).records,
    ).toEqual([]);
  });

  it("两列只给一列（半截窗口）→ 按没有保留窗口处理，与库列口径一致", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [],
      rows: [],
    });
    const half = session({
      summary: "摘要",
      compactedUpToId: 7,
      compactedKeptFromId: 5,
    });
    const plan = planTranscriptSync({
      ...base,
      session: half,
      index: first.index,
      messageIds: [],
      rows: [],
    });
    expect(plan.records[0]).not.toHaveProperty("keptFromId");
    expect(plan.records[0]).not.toHaveProperty("keptToId");
    expect(plan.index.compact).toEqual({
      summary: "摘要",
      compactedUpToId: 7,
      keptFromId: null,
      keptToId: null,
    });
    // 索引与落盘的边界口径一致：回放后再同步不重复落边界
    const replayed = buildIndexOrThrow([...first.records, ...plan.records]);
    expect(
      planTranscriptSync({
        ...base,
        session: half,
        index: replayed,
        messageIds: [],
        rows: [],
      }).records,
    ).toEqual([]);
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

  it("planTranscriptSync 不改入参索引", () => {
    const first = planTranscriptSync({
      ...base,
      index: null,
      messageIds: [1, 2],
      rows: [row(1), row(2, "assistant")],
    });
    const snapshot = structuredClone(first.index);
    const plan = planTranscriptSync({
      ...base,
      index: first.index,
      messageIds: [1, 2],
      rows: [row(2, "assistant")],
      dirtyIds: [2],
    });
    expect(plan.records).toHaveLength(1);
    expect(first.index).toEqual(snapshot);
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

  it("显式删尾后消息不在库 → 再同步零记录（显式 reason 不被 reconcile 覆盖）", () => {
    const gen = ids();
    const first = planTranscriptSync({
      ...base,
      ids: gen,
      index: null,
      messageIds: [1, 2],
      rows: [row(1), row(2, "assistant")],
    });
    const cut = planExplicitTruncate(first.index, {
      reason: "editAndResend",
      keepUpToMessageId: 1,
      deletedMessageIds: [2],
      ids: gen,
    });
    const file = [...first.records, cut.record];
    const index = buildIndexOrThrow(file);
    const again = planTranscriptSync({
      ...base,
      index,
      messageIds: [1],
      rows: [],
    });
    expect(again.records).toEqual([]);
    expect(again.index.messages.get(2)).toMatchObject({ tombstoned: true });
    const truncates = file
      .concat(again.records)
      .filter((record) => record.type === "truncate");
    expect(truncates).toHaveLength(1);
    expect(truncates[0]).toMatchObject({
      reason: "editAndResend",
      deletedMessageIds: [2],
    });
  });
});

describe("toIso", () => {
  it("Date / 合法字符串归一 ISO；null 与非法串分别回 null / 原文", () => {
    expect(toIso(new Date("2026-12-01T00:00:00.000Z"))).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(toIso("2026-12-01T00:00:00.000Z")).toBe("2026-12-01T00:00:00.000Z");
    expect(toIso(null)).toBeNull();
    expect(toIso(new Date("不是日期"))).toBeNull();
    expect(toIso("昨天")).toBe("昨天");
  });
});
