/** 复制文本的换行（并行汇合批 4）：Windows 的换行是 CRLF——LF 文本粘进只认
 *  CRLF 的编辑器会挤成一行；界面显示仍用 LF，只有写剪贴板时转换 */
import { describe, expect, it } from "vitest";
import {
  isWindowsHost,
  toClipboardText,
} from "@/domains/ai/orchestration/lib/clipboard-text";

describe("toClipboardText", () => {
  it("Windows：换行换成 CRLF（已是 CRLF 的不重复）；其他平台原样", () => {
    expect(toClipboardText("a\nb\nc", true)).toBe("a\r\nb\r\nc");
    expect(toClipboardText("a\r\nb\nc", true)).toBe("a\r\nb\r\nc");
    expect(toClipboardText("a\nb\nc", false)).toBe("a\nb\nc");
    expect(toClipboardText("没有换行", true)).toBe("没有换行");
  });
});

describe("isWindowsHost", () => {
  it("看 UA 里有没有 Windows", () => {
    expect(
      isWindowsHost("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142"),
    ).toBe(true);
    expect(
      isWindowsHost("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"),
    ).toBe(false);
  });
});
