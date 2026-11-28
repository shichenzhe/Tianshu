// 请求级上下文后移装配（B4 批 Task 3）：图编排指令/快照经
// appendRequestContext 注最后一条 user 消息尾部文本块——实现随
// @tianshu/core 物理搬入，桌面 shim re-export 兼容；本文件即 shim
// import 链锚（老路径导入面不回归），断言核心形态取自 core 单测。
import { describe, expect, it } from "vitest";
import { appendRequestContext } from "../../electron/domains/ai/chat/request-context";

describe("appendRequestContext（desktop shim 链）", () => {
  it("尾部注入：最后一条 user 消息 blocks 尾部追加文本块，原文逐字保留", () => {
    const history = [
      {
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "新问" }]),
      },
    ];
    const out = appendRequestContext(history, "编排指令\n\n当前图快照：SNAP-A");
    expect(JSON.parse(out[0].blocks)).toEqual([
      { type: "text", text: "新问" },
      { type: "text", text: "编排指令\n\n当前图快照：SNAP-A" },
    ]);
  });

  it("空白/缺席 → 原样返回（同引用零变化路径）", () => {
    const history = [
      {
        role: "user" as const,
        blocks: JSON.stringify([{ type: "text", text: "问" }]),
      },
    ];
    expect(appendRequestContext(history, undefined)).toBe(history);
    expect(appendRequestContext(history, "   ")).toBe(history);
  });
});
