// workspaceDirectoryOf 口径直测（挂账清偿批 B2）：纯空白 directoryPath 视同
// 未配置记 null（与 hook 面 / 组装面同口径）；非空白原样返回不规范化。
// prisma / electron 桩隔离（session-transcript.test.ts 同款）。
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0.0-test" },
  shell: { showItemInFolder: vi.fn() },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: { workspace: { findFirst } },
}));

import { workspaceDirectoryOf } from "../../electron/domains/ai/chat/session-transcript";

describe("workspaceDirectoryOf（transcript 面的工作空间目录口径）", () => {
  afterEach(() => findFirst.mockReset());

  it("workspaceId 为 null → null，不查库", async () => {
    await expect(workspaceDirectoryOf(null)).resolves.toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("查无行 → null", async () => {
    findFirst.mockResolvedValue(null);
    await expect(workspaceDirectoryOf(7)).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 7 },
      select: { directoryPath: true },
    });
  });

  it("directoryPath 纯空白 → null（与 hook 面 / 组装面同口径）", async () => {
    findFirst.mockResolvedValue({ directoryPath: "   " });
    await expect(workspaceDirectoryOf(7)).resolves.toBeNull();
  });

  it("非空白 → 原样返回（不做规范化）", async () => {
    findFirst.mockResolvedValue({ directoryPath: "/w/space dir/" });
    await expect(workspaceDirectoryOf(7)).resolves.toBe("/w/space dir/");
  });
});
