/**
 * 个人记忆文件 IPC 面单测（MF，RM 批，spec 2026-12-22 §5.9）：
 * - 通道登记：三通道、全在 IPC_INVOKE_ALLOWLIST、userId 透传（handleUser 捕获注册）
 * - MemoryFileService：取信息（缺席先以影子行补建）/ 打开 / 显示位置；
 *   失败映射错误码；未登录态映射 MEMORY_FILE_UNAVAILABLE
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown, userId: number, ...args: unknown[]) => unknown;
const captured = vi.hoisted(
  () => [] as Array<{ channel: string; handler: Handler }>,
);
const shellMock = vi.hoisted(() => ({
  openPath: vi.fn(async () => ""),
  showItemInFolder: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-memory-ipc-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-memory-ipc-app-${process.pid}`),
    isPackaged: false,
  },
  shell: shellMock,
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (channel: string, handler: Handler) => {
    captured.push({ channel, handler });
  },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

/** 内存 option 行：画像影子行由 loadPersonalization 读出 */
const optionRows = new Map<string, string>();
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    option: {
      findMany: async (args: { where: { name?: { in: string[] } } }) => {
        const names = args.where.name?.in;
        return [...optionRows]
          .filter(([name]) => !names || names.includes(name))
          .map(([name, value]) => ({ name, value }));
      },
      updateMany: async () => ({ count: 0 }),
      create: async () => ({}),
    },
  },
}));

import { IPC_INVOKE_ALLOWLIST } from "../../electron/commons/ipc-channels";
import { memoryProfileKeyFor } from "../../electron/domains/ai/personalization/personalization.config";
import {
  installMemoryFile,
  uninstallMemoryFile,
} from "../../electron/domains/ai/personalization/memory-file";
import {
  MemoryFileService,
  registerMemoryFileIpc,
} from "../../electron/domains/ai/personalization/memory-file-ipc";

const PROFILE_KEY = memoryProfileKeyFor(7);
let root: string;
const fileOf = (userId: number) =>
  path.join(root, "memory", String(userId), "memory.md");

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "memory-file-ipc-"));
  optionRows.clear();
  vi.clearAllMocks();
  captured.length = 0;
  shellMock.openPath.mockResolvedValue("");
  installMemoryFile({
    userDir: (userId) => path.dirname(fileOf(userId)),
  });
});

afterEach(() => {
  uninstallMemoryFile();
  rmSync(root, { recursive: true, force: true });
});

describe("personalization:memoryFile* 三通道", () => {
  it("登记三通道、全在白名单内；userId 透传", async () => {
    const face = {
      fileInfo: vi.fn(async () => null),
      openFile: vi.fn(async () => "/p"),
      revealFile: vi.fn(async () => undefined),
    };
    registerMemoryFileIpc(face);
    const channels = captured.map((item) => item.channel).sort();
    expect(channels).toEqual([
      "personalization:memoryFileInfo",
      "personalization:openMemoryFile",
      "personalization:revealMemoryFile",
    ]);
    for (const channel of channels) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
    }
    await captured[0].handler({}, 7);
    await captured[1].handler({}, 7);
    await captured[2].handler({}, 7);
    expect(face.fileInfo).toHaveBeenCalledWith(7);
    expect(face.openFile).toHaveBeenCalledWith(7);
    expect(face.revealFile).toHaveBeenCalledWith(7);
  });

  it("Application 装配绑定：registerIpc 之后注册记忆文件通道", () => {
    const source = readFileSync(
      path.resolve(__dirname, "../../electron/Application.ts"),
      "utf8",
    );
    expect(
      source.split("registerMemoryFileIpc(new MemoryFileService())").length - 1,
    ).toBe(1);
  });
});

describe("MemoryFileService", () => {
  const service = new MemoryFileService();

  it("fileInfo：文件缺席时以影子行补建，返回路径与超限标志", async () => {
    optionRows.set(PROFILE_KEY, "库里的画像");
    expect(await service.fileInfo(7)).toEqual({
      path: fileOf(7),
      overLimit: false,
    });
    expect(readFileSync(fileOf(7), "utf8")).toBe("库里的画像");
  });

  it("补建以影子行原文为底（RM32）：行 9000 字符超限 → 补建全文且 overLimit 为 true", async () => {
    optionRows.set(PROFILE_KEY, "x".repeat(9000));
    expect(await service.fileInfo(7)).toEqual({
      path: fileOf(7),
      overLimit: true,
    });
    // 生效副本已截到 8000——用生效副本补建会丢 1000 字符（本用例的回归点）
    expect(readFileSync(fileOf(7), "utf8")).toHaveLength(9000);
  });

  it("openFile：用系统默认应用打开并返回路径", async () => {
    optionRows.set(PROFILE_KEY, "库里的画像");
    expect(await service.openFile(7)).toBe(fileOf(7));
    expect(shellMock.openPath).toHaveBeenCalledWith(fileOf(7));
  });

  it("openFile：系统返回错误串 → MEMORY_FILE_OPEN_FAILED", async () => {
    optionRows.set(PROFILE_KEY, "库里的画像");
    shellMock.openPath.mockResolvedValue("No application");
    await expect(service.openFile(7)).rejects.toThrow(
      "MEMORY_FILE_OPEN_FAILED",
    );
  });

  it("revealFile：在文件管理器中显示；系统调用抛错 → MEMORY_FILE_REVEAL_FAILED", async () => {
    optionRows.set(PROFILE_KEY, "库里的画像");
    await expect(service.revealFile(7)).resolves.toBeUndefined();
    expect(shellMock.showItemInFolder).toHaveBeenCalledWith(fileOf(7));
    shellMock.showItemInFolder.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    await expect(service.revealFile(7)).rejects.toThrow(
      "MEMORY_FILE_REVEAL_FAILED",
    );
  });

  it("未登录态（userId 0）与文件面未装配：MEMORY_FILE_UNAVAILABLE / fileInfo 返回 null", async () => {
    await expect(service.openFile(0)).rejects.toThrow(
      "MEMORY_FILE_UNAVAILABLE",
    );
    uninstallMemoryFile();
    expect(await service.fileInfo(7)).toBeNull();
    await expect(service.revealFile(7)).rejects.toThrow(
      "MEMORY_FILE_UNAVAILABLE",
    );
  });
});
