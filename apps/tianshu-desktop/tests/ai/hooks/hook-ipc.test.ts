/**
 * Hook IPC 通道单测（HK 批）：handleUser 捕获注册——断言五通道登记、全在
 * IPC_INVOKE_ALLOWLIST、业务参数透传、重复注册幂等。门面以替身对象注入。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, userId: number, ...args: unknown[]) => unknown;

const captured = vi.hoisted(
  () => [] as Array<{ channel: string; handler: Handler }>,
);
vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0.0" },
}));
vi.mock("../../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: Handler) => {
    captured.push({ channel, handler });
  },
}));

import { IPC_INVOKE_ALLOWLIST } from "../../../electron/commons/ipc-channels";
import { registerHookIpc } from "../../../electron/domains/ai/hooks/hook-ipc";
import type { HookService } from "../../../electron/domains/ai/hooks/hook-service";

const facade = {
  list: vi.fn(async () => ({
    enabled: true,
    files: [],
    hooks: [],
    pendingCount: 0,
  })),
  approve: vi.fn(async () => undefined),
  reject: vi.fn(async () => undefined),
  recentRuns: vi.fn(() => []),
  openConfig: vi.fn(async () => "/p"),
} as unknown as HookService;

registerHookIpc(facade);

const handlerOf = (channel: string): Handler | undefined =>
  captured.find((item) => item.channel === channel)?.handler;

describe("hooks:* 通道", () => {
  beforeEach(() => vi.clearAllMocks());

  it("五通道登记且全在白名单内；重复注册幂等", () => {
    const channels = captured.map((item) => item.channel).sort();
    expect(channels).toEqual([
      "hooks:approve",
      "hooks:list",
      "hooks:openConfig",
      "hooks:recentRuns",
      "hooks:reject",
    ]);
    for (const channel of channels) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    registerHookIpc(facade);
    expect(captured).toHaveLength(5);
  });

  it("list / openConfig / approve / reject 透传工作空间与 userId", async () => {
    await handlerOf("hooks:list")?.({}, 1, 3);
    await handlerOf("hooks:list")?.({}, 1, null);
    await handlerOf("hooks:openConfig")?.({}, 1, "workspaceLocal", 3);
    await handlerOf("hooks:approve")?.({}, 1, "fp", 3);
    await handlerOf("hooks:reject")?.({}, 1, "fp", null);
    expect(facade.list).toHaveBeenNthCalledWith(1, 3, 1);
    expect(facade.list).toHaveBeenNthCalledWith(2, null, 1);
    expect(facade.openConfig).toHaveBeenCalledWith("workspaceLocal", 3, 1);
    expect(facade.approve).toHaveBeenCalledWith("fp", 1, 3);
    expect(facade.reject).toHaveBeenCalledWith("fp", 1, null);
  });
});
