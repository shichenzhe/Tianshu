/**
 * Hook 渲染层事件监听单测（HK 批，spec §5.3）：hooks:pending → 带「去审阅」的
 * toast，点击直达设置 Hook 页；hooks:systemMessage → toast；非数字 / 非正数
 * 计数与非字符串消息不弹。
 */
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

describe("initHookEvents", () => {
  beforeEach(() => {
    listeners.clear();
    vi.clearAllMocks();
    initHookEvents();
  });

  it("hooks:pending → toast 带「去审阅」，点击直达设置 Hook 页", () => {
    emit("hooks:pending", { count: 2 });
    expect(toastMock).toHaveBeenCalledWith(
      'settings:hooks.pendingToast:{"count":2}',
      {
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
  });

  it("hooks:systemMessage → toast；空 / 非字符串消息不弹", () => {
    emit("hooks:systemMessage", { message: "续跑已达上限" });
    emit("hooks:systemMessage", { message: "  " });
    emit("hooks:systemMessage", { message: 42 });
    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith("续跑已达上限");
  });
});
