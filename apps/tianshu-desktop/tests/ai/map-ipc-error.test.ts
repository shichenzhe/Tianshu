/**
 * mapIpcError 剥 Electron invoke 包装前缀（批 1 残留清偿 / 台账 P2-16）：
 * handler 抛出的业务码在渲染层拿到的 message 是
 * `Error invoking remote method '<通道>': Error: <原消息>`——不剥壳则码表
 * 精确匹配落空，用户看到原始包装串而非本地化文案。
 */
import { describe, expect, it, vi } from "vitest";

const tMock = vi.hoisted(() => vi.fn((key: string) => `t:${key}`));
vi.mock("@/i18n", () => ({ default: { t: tMock } }));

import {
  isStreamErrorToastSuppressed,
  mapIpcError,
} from "../../src-react/domains/ai/chat/lib/error-message";

const WRAP = (channel: string, inner: string): string =>
  `Error invoking remote method '${channel}': ${inner}`;

describe("mapIpcError", () => {
  it("裸码 → 码表文案", () => {
    expect(mapIpcError(new Error("CONCURRENT_REQUEST"))).toBe(
      "t:chat:errors.CONCURRENT_REQUEST",
    );
  });

  it("invoke 包装的裸码（单层 Error:）→ 同样映射", () => {
    expect(
      mapIpcError(new Error(WRAP("chat:send", "Error: CONCURRENT_REQUEST"))),
    ).toBe("t:chat:errors.CONCURRENT_REQUEST");
    expect(mapIpcError(WRAP("chat:send", "CONCURRENT_REQUEST"))).toBe(
      "t:chat:errors.CONCURRENT_REQUEST",
    );
  });

  it("invoke 包装的前缀码 → 剥壳后以 detail 插值", () => {
    const mapped = mapIpcError(
      new Error(
        WRAP(
          "session:transcriptImport",
          "Error: TRANSCRIPT_IMPORT_CORRUPT_LINES: 3, 7",
        ),
      ),
    );
    expect(mapped).toBe("t:chat:errors.TRANSCRIPT_IMPORT_CORRUPT_LINES");
    expect(tMock).toHaveBeenLastCalledWith(
      "chat:errors.TRANSCRIPT_IMPORT_CORRUPT_LINES",
      { detail: "3, 7" },
    );
  });

  it("不在码表的消息：剥壳后原样透传；无包装的普通消息不变", () => {
    expect(mapIpcError(new Error(WRAP("x:y", "Error: boom")))).toBe("boom");
    expect(mapIpcError(new Error("boom"))).toBe("boom");
  });

  it("流错误 chunk：HOOK_PROMPT_BLOCKED 不走通用 toast（错误气泡由 reject 链给，避免重复）", () => {
    expect(isStreamErrorToastSuppressed("HOOK_PROMPT_BLOCKED")).toBe(true);
    expect(isStreamErrorToastSuppressed("NO_MODEL")).toBe(false);
    expect(isStreamErrorToastSuppressed(undefined)).toBe(false);
  });
});
