/**
 * 输出截断标记读取（对齐桌面 chat/lib/truncated-notice.ts 的 truncatedMarkOf）：
 * 块上的 truncated/outputLimit 标记（core run-chat-stream markTruncated 落库）
 * → 提示数据；类型守卫只认 text/thinking/tool_call 三类内容块。
 */
import { describe, expect, it } from "vitest";

import type { MessageBlock } from "./blocks";
import { truncatedMarkOf } from "./truncated-notice";

describe("truncatedMarkOf", () => {
  it("无标记 → undefined（空块集/正常块/截断键缺席或为 false）", () => {
    expect(truncatedMarkOf([])).toBeUndefined();
    expect(
      truncatedMarkOf([{ type: "text", text: "正常输出" }]),
    ).toBeUndefined();
    expect(
      truncatedMarkOf([{ type: "text", text: "x", truncated: false }]),
    ).toBeUndefined();
  });

  it("text 块带标记：有上限携带 outputLimit，没设上限时不带键", () => {
    expect(
      truncatedMarkOf([{ type: "text", text: "x", truncated: true }]),
    ).toEqual({});
    expect(
      truncatedMarkOf([
        { type: "text", text: "x", truncated: true, outputLimit: 65536 },
      ]),
    ).toEqual({ outputLimit: 65536 });
  });

  it("thinking / tool_call 块同样认（推理把额度花完、正文未出的情形）", () => {
    expect(
      truncatedMarkOf([
        { type: "thinking", text: "…", truncated: true, outputLimit: 1024 },
      ]),
    ).toEqual({ outputLimit: 1024 });
    expect(
      truncatedMarkOf([
        {
          type: "tool_call",
          toolCallId: "t1",
          toolName: "write_file",
          args: {},
          state: "done",
          truncated: true,
        },
      ]),
    ).toEqual({});
  });

  it("不可标记的块类型（usage/image）不认", () => {
    expect(
      truncatedMarkOf([{ type: "usage", input: 1, output: 2 }]),
    ).toBeUndefined();
    expect(
      truncatedMarkOf([
        { type: "image", imagePath: "a.png", mime: "image/png" },
      ]),
    ).toBeUndefined();
  });

  it("多块带标记取首个（桌面同语义）", () => {
    expect(
      truncatedMarkOf([
        { type: "text", text: "a", truncated: true, outputLimit: 1 },
        { type: "text", text: "b", truncated: true, outputLimit: 2 },
      ]),
    ).toEqual({ outputLimit: 1 });
  });
});
