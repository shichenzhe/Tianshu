// B4 批 Task 3：requestContext 后移装配单测（brief Step 1）。
// ①尾部注入：最后一条 user 消息 blocks 尾部追加文本块，原文逐字保留
// ②空白/缺席零变化路径（原样返回同引用）③无 user 消息不注入
// ④与 withTimeBlock 组合形态（头时间行 + 尾请求级上下文）——形态对齐先例
import { describe, expect, it } from "vitest";
import { parseBlocks, serializeBlocks } from "./blocks";
import { withTimeBlock, formatTimeContext } from "./time-context";
import {
  appendRequestContext,
  appendSyntheticUserTurn,
  joinContextParts,
} from "./request-context";

/** 2026-09-23 为周三，本地时区 09:05（月参数 0 起：8 = 9 月） */
const NOW = new Date(2026, 8, 23, 9, 5);

const msg = (role: "user" | "assistant", ...texts: string[]) => ({
  role,
  blocks: serializeBlocks(texts.map((text) => ({ type: "text", text }))),
});

describe("appendRequestContext", () => {
  it("尾部注入：最后一条 user 消息 blocks 尾部追加文本块，原文逐字保留", () => {
    const history = [
      msg("user", "早问"),
      msg("assistant", "答"),
      msg("user", "新问"),
    ];
    const out = appendRequestContext(history, "编排指令\n\n当前图快照：SNAP-A");
    expect(out).toHaveLength(3);
    expect(JSON.parse(out[2].blocks)).toEqual([
      { type: "text", text: "新问" },
      { type: "text", text: "编排指令\n\n当前图快照：SNAP-A" },
    ]);
    // 更早的 user / assistant 消息不动
    expect(JSON.parse(out[0].blocks)).toEqual([{ type: "text", text: "早问" }]);
    expect(JSON.parse(out[1].blocks)).toEqual([{ type: "text", text: "答" }]);
    // 输入不改（纯函数）
    expect(JSON.parse(history[2].blocks)).toEqual([
      { type: "text", text: "新问" },
    ]);
  });

  it("只注最后一条 user：早前 user 消息不追加", () => {
    const history = [
      msg("user", "早问"),
      msg("assistant", "答"),
      msg("user", "新问"),
    ];
    const out = appendRequestContext(history, "CTX");
    expect(JSON.parse(out[0].blocks)).toEqual([{ type: "text", text: "早问" }]);
    expect(JSON.parse(out[2].blocks)).toHaveLength(2);
  });

  it("空白/缺席 → 原样返回（同引用零变化路径）", () => {
    const history = [msg("user", "问")];
    expect(appendRequestContext(history, undefined)).toBe(history);
    expect(appendRequestContext(history, "")).toBe(history);
    expect(appendRequestContext(history, "   ")).toBe(history);
  });

  it("无 user 消息（空历史/纯 assistant）→ 原样返回不注入", () => {
    const empty: Array<{ role: "user" | "assistant"; blocks: string }> = [];
    const assistants = [msg("assistant", "答")];
    expect(appendRequestContext(empty, "CTX")).toBe(empty);
    expect(appendRequestContext(assistants, "CTX")).toBe(assistants);
  });

  it("畸形 blocks 归一后注入（parseBlocks 空数组容错 → 结果仅注入块）", () => {
    const history = [{ role: "user" as const, blocks: "not-json" }];
    const out = appendRequestContext(history, "CTX");
    expect(JSON.parse(out[0].blocks)).toEqual([{ type: "text", text: "CTX" }]);
    // 原输入不动
    expect(history[0].blocks).toBe("not-json");
  });

  it("与 withTimeBlock 组合：头时间行 + 尾请求级上下文（形态对齐先例）", () => {
    const history = [msg("user", "正文")];
    const timeInjected = withTimeBlock(history[0].blocks, NOW);
    const out = appendRequestContext(
      [{ role: "user", blocks: timeInjected }],
      "CTX",
    );
    expect(JSON.parse(out[0].blocks)).toEqual([
      { type: "text", text: `当前时间：${formatTimeContext(NOW)}` },
      { type: "text", text: "正文" },
      { type: "text", text: "CTX" },
    ]);
    // 序列化往返无损
    expect(parseBlocks(out[0].blocks)).toHaveLength(3);
  });
});

describe("appendSyntheticUserTurn", () => {
  const history = [
    {
      role: "user" as const,
      blocks: JSON.stringify([{ type: "text", text: "问" }]),
    },
    {
      role: "assistant" as const,
      blocks: JSON.stringify([{ type: "text", text: "答" }]),
    },
  ];

  it("在末尾追加合成 user 轮，原历史不动", () => {
    const next = appendSyntheticUserTurn(history, "继续");
    expect(next).toHaveLength(3);
    expect(next[2]).toEqual({
      role: "user",
      blocks: JSON.stringify([{ type: "text", text: "继续" }]),
    });
    expect(history).toHaveLength(2);
  });

  it("空白文本返回同一引用", () => {
    expect(appendSyntheticUserTurn(history, "  ")).toBe(history);
  });
});

describe("joinContextParts", () => {
  it("过滤缺席段后以空行连接；全缺席 = undefined", () => {
    expect(joinContextParts(undefined, "甲", undefined, "乙")).toBe("甲\n\n乙");
    expect(joinContextParts(undefined, undefined)).toBeUndefined();
    expect(joinContextParts()).toBeUndefined();
  });

  it("单个片段原样返回；空白片段按「非空」参与拼接（注入端另行按空白判空）", () => {
    expect(joinContextParts("甲")).toBe("甲");
    expect(joinContextParts("  ", undefined)).toBe("  ");
  });

  it("与 appendRequestContext 组合：空白拼接结果不触发注入（同一引用）", () => {
    const history = [msg("user", "问")];
    expect(
      appendRequestContext(history, joinContextParts(undefined, "  ")),
    ).toBe(history);
    const out = appendRequestContext(
      history,
      joinContextParts("需求：用中文回答", "常驻：保持简洁"),
    );
    expect(parseBlocks(out[0].blocks)).toEqual([
      { type: "text", text: "问" },
      { type: "text", text: "需求：用中文回答\n\n常驻：保持简洁" },
    ]);
  });
});
