/**
 * Hook 渲染层事件监听单测（HK 批，spec §5.3）：hooks:pending → 带「去审阅」的
 * toast，点击直达设置 Hook 页；hooks:systemMessage → toast；非数字 / 非正数
 * 计数与非字符串消息不弹。修复轮 1 追加：固定 id 只保留一条（Mi-6）、NaN 不
 * 弹、systemMessage 截断 300 字符（O-9 / 裁定 R66）、解绑语义守护（Mi-8a）
 * 与 main.tsx / use-chat-send 接线守护（Mi-8b，读源码断言非注释行）。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listeners = vi.hoisted(
  () => new Map<string, (event: unknown, ...args: unknown[]) => void>(),
);
vi.mock("@/lib/ipc", () => ({
  on: (
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => void,
  ) => {
    listeners.set(channel, listener);
    return () => listeners.delete(channel);
  },
}));
const toastMock = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/i18n", () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
  },
}));
const openSettings = vi.hoisted(() => vi.fn());
vi.mock("@/domains/app-settings/store/settings-ui.store", () => ({
  useSettingsUiStore: { getState: () => ({ openSettings }) },
}));

import { initHookEvents } from "@/domains/ai/hooks/lib/hook-events";

const emit = (channel: string, payload: unknown) =>
  listeners.get(channel)?.({}, payload);

/** 非注释行拼回（源码接线守护用；本仓库无块注释包裹目标代码的写法） */
function nonCommentLines(file: string): string {
  return readFileSync(resolve(__dirname, file), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

describe("initHookEvents", () => {
  let dispose: () => void = () => {};

  beforeEach(() => {
    listeners.clear();
    vi.clearAllMocks();
    dispose = initHookEvents();
  });

  it("hooks:pending → toast 带「去审阅」，点击直达设置 Hook 页；解绑后不再弹", () => {
    emit("hooks:pending", { count: 2 });
    expect(toastMock).toHaveBeenCalledWith(
      'settings:hooks.pendingToast:{"count":2}',
      {
        id: "hooks:pending",
        action: {
          label: "settings:hooks.goReview",
          onClick: expect.any(Function),
        },
      },
    );
    const options = toastMock.mock.calls[0][1] as {
      action: { onClick: () => void };
    };
    options.action.onClick();
    expect(openSettings).toHaveBeenCalledWith("hooks");
    emit("hooks:pending", { count: 0 });
    emit("hooks:pending", undefined);
    expect(toastMock).toHaveBeenCalledTimes(1);
    // 解绑语义守护（Mi-8a）：解绑后再发事件不弹
    dispose();
    emit("hooks:pending", { count: 3 });
    emit("hooks:systemMessage", { message: "解绑后" });
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it("hooks:systemMessage → toast；空 / 非字符串消息不弹", () => {
    emit("hooks:systemMessage", { message: "续跑已达上限" });
    emit("hooks:systemMessage", { message: "  " });
    emit("hooks:systemMessage", { message: 42 });
    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith("续跑已达上限");
  });

  it("连发 hooks:pending 两次：id 相同（同一条更新，Mi-6）；NaN 不弹", () => {
    emit("hooks:pending", { count: 1 });
    emit("hooks:pending", { count: 5 });
    expect(toastMock).toHaveBeenCalledTimes(2);
    const first = toastMock.mock.calls[0][1] as { id: unknown };
    const second = toastMock.mock.calls[1][1] as { id: unknown };
    expect(first.id).toBe("hooks:pending");
    expect(second.id).toBe("hooks:pending");
    emit("hooks:pending", { count: Number.NaN });
    expect(toastMock).toHaveBeenCalledTimes(2);
  });

  it("systemMessage 超 300 字符截断到 300 + …（O-9 / R66）", () => {
    emit("hooks:systemMessage", { message: "a".repeat(301) });
    const arg = toastMock.mock.calls[0][0] as string;
    expect(arg.length).toBe(301); // 300 + 省略号
    expect(arg.startsWith("a".repeat(300))).toBe(true);
    expect(arg.endsWith("…")).toBe(true);
    emit("hooks:systemMessage", { message: "b".repeat(300) });
    expect(toastMock.mock.calls[1][0]).toBe("b".repeat(300));
  });
});

describe("hook 事件接线守护（Mi-8b，读源码断言非注释行）", () => {
  it("main.tsx 调用 initHookEvents()；use-chat-send 流错误 toast 被抑制谓词包住", () => {
    const main = nonCommentLines("../../src-react/main.tsx");
    expect(main).toMatch(/initHookEvents\(\);/);
    const send = nonCommentLines(
      "../../src-react/domains/ai/chat/hooks/use-chat-send.ts",
    );
    expect(send).toMatch(
      /if \(!isStreamErrorToastSuppressed\(chunk\.errorCode\)\)/,
    );
    expect(send).toMatch(/toast\.error\(t\(`chat:errors\./);
  });
});
