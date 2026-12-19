/**
 * 会话记录 IPC 通道单测（TR 批）：handleUser 捕获注册——断言三通道登记且
 * 全在 IPC_INVOKE_ALLOWLIST（渲染层 invoke 的通道类型由白名单推导），并
 * 验证取消对话框的静默返回与业务参数透传。门面以模块桩替身。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, userId: number, ...args: unknown[]) => unknown;

const captured = vi.hoisted(
  () => [] as Array<{ channel: string; handler: Handler }>,
);
const facade = vi.hoisted(() => ({
  reveal: vi.fn(async () => undefined),
  exportFileName: vi.fn(async () => "t-12.jsonl"),
  exportToFile: vi.fn(async () => undefined),
  importFromFile: vi.fn(async () => ({ id: 77 })),
}));

vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0.0" },
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: Handler) => {
    captured.push({ channel, handler });
  },
}));
vi.mock("../../electron/domains/ai/chat/session-transcript", () => ({
  sessionTranscripts: () => facade,
}));

import { dialog } from "electron";
import { IPC_INVOKE_ALLOWLIST } from "../../electron/commons/ipc-channels";
import { registerSessionTranscriptIpc } from "../../electron/domains/ai/chat/session-transcript-ipc";

registerSessionTranscriptIpc();

const handlerOf = (channel: string): Handler | undefined =>
  captured.find((item) => item.channel === channel)?.handler;

describe("session:transcript* 通道", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("三通道登记且全在白名单内；重复注册幂等", () => {
    const channels = captured.map((item) => item.channel).sort();
    expect(channels).toEqual([
      "session:transcriptExport",
      "session:transcriptImport",
      "session:transcriptReveal",
    ]);
    for (const channel of channels) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    registerSessionTranscriptIpc();
    expect(captured).toHaveLength(3);
  });

  it("reveal 透传会话 id 与 userId", async () => {
    await handlerOf("session:transcriptReveal")?.({}, 1, 12);
    expect(facade.reveal).toHaveBeenCalledWith(12, 1);
  });

  it("export：取消对话框返回 null；确认后以所选路径导出并回传路径", async () => {
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
      canceled: true,
      filePath: "",
    } as never);
    expect(await handlerOf("session:transcriptExport")?.({}, 1, 12)).toBeNull();
    expect(facade.exportToFile).not.toHaveBeenCalled();
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
      canceled: false,
      filePath: "/tmp/out.jsonl",
    } as never);
    expect(await handlerOf("session:transcriptExport")?.({}, 1, 12)).toBe(
      "/tmp/out.jsonl",
    );
    expect(facade.exportToFile).toHaveBeenCalledWith(12, 1, "/tmp/out.jsonl");
  });

  it("import：取消返回 null；确认后按工作空间导入并回传新会话", async () => {
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    } as never);
    expect(await handlerOf("session:transcriptImport")?.({}, 1, 3)).toBeNull();
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/tmp/in.jsonl"],
    } as never);
    expect(await handlerOf("session:transcriptImport")?.({}, 1, 3)).toEqual({
      id: 77,
    });
    expect(facade.importFromFile).toHaveBeenCalledWith(1, 3, "/tmp/in.jsonl");
  });

  it("export：保存框缺省名取自 exportFileName；exportFileName 抛错不弹框直接拒绝", async () => {
    facade.exportFileName.mockRejectedValueOnce(
      new Error("TRANSCRIPT_UNAVAILABLE"),
    );
    await expect(
      handlerOf("session:transcriptExport")?.({}, 1, 12),
    ).rejects.toThrow("TRANSCRIPT_UNAVAILABLE");
    expect(dialog.showSaveDialog).not.toHaveBeenCalled();
    expect(facade.exportToFile).not.toHaveBeenCalled();

    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
      canceled: true,
      filePath: "",
    } as never);
    await handlerOf("session:transcriptExport")?.({}, 1, 12);
    expect(dialog.showSaveDialog).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: "t-12.jsonl" }),
    );
  });
});
