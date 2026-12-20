/**
 * 用户主动重启助手单测（HK 批，裁定 R71——修订 R16）：设置「重启应用」/ 备份
 * 恢复后重启先结算 SessionEnd 再退出——`app.exit` 不经 `before-quit`，两处
 * 重启入口经共用助手显式结算。hook 门面以模块替身注入（门面真身另有单测）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fakeHooks = vi.hoisted(() => ({
  endAllOnQuit: vi.fn(async () => undefined),
}));
vi.mock("../../electron/domains/ai/hooks/hook-service", () => ({
  hooks: () => fakeHooks,
}));
vi.mock("electron", () => ({
  app: { relaunch: vi.fn(), exit: vi.fn() },
}));

import { app } from "electron";
import { relaunchAppAfterSessionEnd } from "../../electron/commons/app-relaunch";

const HOOK_SERVICE = "../../electron/domains/ai/hooks/hook-service";

/** 动态引入后的首个 await 之前不会触达门面——轮询等它被调到 */
const untilSettlementStarts = () =>
  vi.waitFor(() => expect(fakeHooks.endAllOnQuit).toHaveBeenCalledTimes(1));

beforeEach(() => {
  vi.clearAllMocks();
  fakeHooks.endAllOnQuit.mockResolvedValue(undefined);
});

describe("relaunchAppAfterSessionEnd（R71）", () => {
  it("先结算 SessionEnd 再重启：endAllOnQuit 挂起期间 app.relaunch / app.exit 均未被调用，放行后各调用一次", async () => {
    const order: string[] = [];
    let release!: () => void;
    fakeHooks.endAllOnQuit.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          order.push("endAllOnQuit");
          release = resolve;
        }),
    );
    vi.mocked(app.relaunch).mockImplementation(() => {
      order.push("relaunch");
    });
    vi.mocked(app.exit).mockImplementation(() => {
      order.push("exit");
    });

    const pending = relaunchAppAfterSessionEnd();
    await untilSettlementStarts();
    // 结算未落定：不得重启 / 退出（否则 SessionEnd 被 app.exit 截断）
    expect(app.relaunch).not.toHaveBeenCalled();
    expect(app.exit).not.toHaveBeenCalled();

    release();
    await pending;
    expect(fakeHooks.endAllOnQuit).toHaveBeenCalledTimes(1);
    expect(app.relaunch).toHaveBeenCalledTimes(1);
    expect(app.exit).toHaveBeenCalledTimes(1);
    expect(app.exit).toHaveBeenCalledWith(0);
    expect(order).toEqual(["endAllOnQuit", "relaunch", "exit"]);
  });

  it("hook 门面引入失败时照常重启（结算失败不拦重启）", async () => {
    vi.doMock(HOOK_SERVICE, () => {
      throw new Error("hook 门面不可用");
    });
    try {
      await expect(relaunchAppAfterSessionEnd()).resolves.toBeUndefined();
      expect(fakeHooks.endAllOnQuit).not.toHaveBeenCalled();
      expect(app.relaunch).toHaveBeenCalledTimes(1);
      expect(app.exit).toHaveBeenCalledWith(0);
    } finally {
      vi.doUnmock(HOOK_SERVICE);
    }
  });

  it("endAllOnQuit 拒绝（结算自身失败）照常重启", async () => {
    fakeHooks.endAllOnQuit.mockRejectedValueOnce(new Error("boom"));
    await expect(relaunchAppAfterSessionEnd()).resolves.toBeUndefined();
    expect(app.relaunch).toHaveBeenCalledTimes(1);
    expect(app.exit).toHaveBeenCalledWith(0);
  });
});
