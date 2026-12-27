// @vitest-environment jsdom
/**
 * useCopyText 写剪贴板前按宿主平台归并换行（7b 清欠批任务 8）：Windows 宿主
 * 写 CRLF、其他平台原样 LF。转换收在 hook 里——代码块、消息操作行、运行查看器、
 * 图运行结果、单节点测试弹窗六个调用点一并生效，不再只有单节点测试弹窗的
 * 复制按钮自己转
 */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { useCopyText } from "../../src-react/domains/ai/chat/hooks/use-copy-text";

const originalUserAgent = navigator.userAgent;

/** 把宿主换成给定 UA、剪贴板写入换成替身 */
function stubHost(userAgent: string, writeText: unknown) {
  Object.defineProperties(navigator, {
    userAgent: { value: userAgent, configurable: true },
    clipboard: { value: { writeText }, configurable: true },
  });
}

describe("useCopyText 复制时的换行", () => {
  afterEach(() => {
    cleanup();
    Object.defineProperty(navigator, "userAgent", {
      value: originalUserAgent,
      configurable: true,
    });
  });

  it.each([
    [
      "Windows 宿主",
      "a\r\nb",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    ],
    [
      "非 Windows 宿主",
      "a\nb",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    ],
  ])("%s：copyText 写进剪贴板的换行是 %j", async (_name, expected, ua) => {
    const writeText = vi.fn(async () => {});
    stubHost(ua, writeText);
    const { result } = renderHook(() => useCopyText());
    void result.current.copyText("a\nb");
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expected));
  });
});
