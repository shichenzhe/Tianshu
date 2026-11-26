/** 流 error chunk 错码映射面（A2 批 Task 6：desktop mapIpcError 同族——
 *  mobile 流承载为 error chunk errorCode，白名单 Record 映射，未知码回退
 *  chunk.message 原文；i18n t 由调用方注入，memory-error 先例同法） */
import { describe, expect, it, vi } from "vitest";
import type { ChatStreamChunk } from "@tianshu/protocol";
import { describeChunkError } from "./chunk-error";

const t = vi.fn((key: string) => key);

/** 协议形状 errorCode 必带——缺席分支（老端事件桥可能缺省）经 cast 表达，
 *  映射面对 null/undefined 防御性回退 */
function chunk(errorCode?: string, message = "原始报错") {
  return {
    type: "error",
    errorCode,
    message,
  } as Extract<ChatStreamChunk, { type: "error" }>;
}

describe("describeChunkError 错码映射", () => {
  it("APPROVAL_RESUME_FAILED 命中白名单 → chat:approvalResumeFailed", () => {
    expect(describeChunkError(chunk("APPROVAL_RESUME_FAILED"), t)).toBe(
      "chat:approvalResumeFailed",
    );
    expect(t).toHaveBeenCalledWith("chat:approvalResumeFailed");
  });

  it("码表外错码回退 chunk.message 原文", () => {
    expect(describeChunkError(chunk("RATE_LIMITED"), t)).toBe("原始报错");
    expect(t).not.toHaveBeenCalled();
  });

  it("errorCode 缺席回退 chunk.message 原文", () => {
    expect(describeChunkError(chunk(), t)).toBe("原始报错");
    expect(t).not.toHaveBeenCalled();
  });
});
