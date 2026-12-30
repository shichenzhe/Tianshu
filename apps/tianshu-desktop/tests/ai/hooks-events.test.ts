/**
 * Hook 渲染层事件监听单测（HK 批，spec §5.3）：hooks:pending → 带「去审阅」的
 * toast，点击直达设置 Hook 页；hooks:systemMessage → toast；非数字 / 非正数
 * 计数与非字符串消息不弹。修复轮 1 追加：固定 id 只保留一条（Mi-6）、NaN 不
 * 弹、systemMessage 截断 300 字符（O-9 / 裁定 R66）、解绑语义守护（Mi-8a）
 * 与 main.tsx / use-chat-send 接线守护（Mi-8b，读源码断言非注释行）。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { useHostStore } from "@/domains/ai/host-routing/host.store";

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

describe("initHookEvents 远程帧（HK 批 3，裁定 R81）", () => {
  let dispose: () => void = () => {};

  beforeEach(() => {
    listeners.clear();
    vi.clearAllMocks();
    useHostStore.getState().switchHost({ kind: "local" });
    dispose = initHookEvents();
  });

  afterEach(() => {
    dispose();
    useHostStore.getState().switchHost({ kind: "local" });
  });

  it("本地主机不订阅远程合并通道；切到远程后订阅该连接并消费 hooks.notice 两类帧", () => {
    expect(listeners.has("server:event:c1")).toBe(false);
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    expect(listeners.has("server:event:c1")).toBe(true);
    emit("server:event:c1", {
      type: "hooks.notice",
      payload: { kind: "pending", count: 3 },
    });
    expect(toastMock).toHaveBeenLastCalledWith(
      'settings:hooks.pendingToast:{"count":3}',
      expect.objectContaining({ id: "hooks:pending" }),
    );
    emit("server:event:c1", {
      type: "hooks.notice",
      payload: { kind: "systemMessage", message: "远端续跑已达上限" },
    });
    expect(toastMock).toHaveBeenLastCalledWith("远端续跑已达上限");
  });

  it("只处理当前激活主机的帧：切换主机后旧连接退订，旧连接的帧不再弹", () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    useHostStore.getState().switchHost({ kind: "remote", connId: "c2" });
    expect(listeners.has("server:event:c1")).toBe(false);
    expect(listeners.has("server:event:c2")).toBe(true);
    emit("server:event:c1", {
      type: "hooks.notice",
      payload: { kind: "pending", count: 1 },
    });
    expect(toastMock).not.toHaveBeenCalled();
    emit("server:event:c2", {
      type: "hooks.notice",
      payload: { kind: "pending", count: 1 },
    });
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it("非 hooks.notice 帧与形状不合法的载荷不弹；解绑后远程订阅一并退订", () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    emit("server:event:c1", { type: "session.updated", payload: {} });
    emit("server:event:c1", {
      type: "hooks.notice",
      payload: { kind: "pending", count: "many" },
    });
    emit("server:event:c1", { type: "hooks.notice", payload: null });
    expect(toastMock).not.toHaveBeenCalled();
    dispose();
    expect(listeners.has("server:event:c1")).toBe(false);
  });
});

describe("hook 事件接线守护（Mi-8b，读源码断言非注释行）", () => {
  it("main.tsx 调用 initHookEvents()；use-chat-send 流错误 toast 被抑制谓词包住（且 quiet 的摘要轮终态错误不弹），远程主机拦截桥另弹同款文案", () => {
    const main = nonCommentLines("../../src-react/main.tsx");
    expect(main).toMatch(/initHookEvents\(\);/);
    const send = nonCommentLines(
      "../../src-react/domains/ai/chat/hooks/use-chat-send.ts",
    );
    // 会话压缩加固批 1（CH5）：通用 toast 的条件多了 !chunk.quiet——压缩摘要轮
    // 自己的终态错误由紧随其后的 notice 说明原因；抑制谓词仍在同一条件里
    expect(send).toMatch(
      /if \(\s*!chunk\.quiet &&\s*!isStreamErrorToastSuppressed\(chunk\.errorCode\)\s*\)/,
    );
    expect(send).toMatch(/toast\.error\(t\(`chat:errors\./);
    // HK 批 3 远程拦截桥（裁定 R80）：远程主机下 HOOK_PROMPT_BLOCKED 错误
    // chunk 弹与本地 reject 链同款文案（前缀码映射，理由内插）
    expect(send).toMatch(
      /chunk\.errorCode === "HOOK_PROMPT_BLOCKED" &&\s*activeHost\(\)\.kind === "remote"/,
    );
    expect(send).toMatch(
      /toast\.error\(hookPromptBlockedMessage\(chunk\.message\)\)/,
    );
  });
});
