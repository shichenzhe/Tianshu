/**
 * binary-resolver 单测（T6）：chromium 已装判定不下载 / 未装下载解压 /
 * 任一步失败降级 msedge channel / CDN URL 与平台映射。纯逻辑零 electron，
 * fetch/unzip/exists 注入；installDir 用 mkdtemp 真目录（findExecutable
 * 走真实递归扫描，skill-installer 落盘先例）；darwin 的 arch 分支经
 * defineProperty 临时改写 process.arch（descriptor configurable 保真还原）。
 * 缺省 unzip 路径用 adm-zip 在测试内构造真 zip——验证真实解压行为。
 * cached 判定含 INSTALLATION_COMPLETE 标记要件：半截解压残留（有 exe
 * 无标记）不得当 cached，须重下载自愈；标记只在解压后可执行校验通过时写。
 */
import AdmZip from "adm-zip";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveChromiumBinary } from "../../electron/domains/ai/uitest/binary-resolver";

const REVISION = "1255";
const CDN_PREFIX =
  "https://cdn.playwright.dev/dbazure/download/playwright/builds/chromium";

let installDir: string;

/** 在 installDir 下伪造 chromium-<rev> 可执行文件（layout 任意指定），返回路径 */
function plantExecutable(...segments: string[]): string {
  const target = path.join(installDir, `chromium-${REVISION}`, ...segments);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, "fake-executable");
  return target;
}

/** 安装完成标记路径（<installDir>/chromium-<rev>/INSTALLATION_COMPLETE） */
function markerPath(): string {
  return path.join(installDir, `chromium-${REVISION}`, "INSTALLATION_COMPLETE");
}

/** 伪造安装完成标记（cached 判定要件；residual 场景刻意不写） */
function plantInstallationMarker(): string {
  mkdirSync(path.dirname(markerPath()), { recursive: true });
  writeFileSync(markerPath(), "");
  return markerPath();
}

/** 跑一轮解析（常用缺省：exists 恒真 / fetch 不应被调到即抛） */
function resolveWith(overrides: {
  platform: NodeJS.Platform;
  fetchImpl: (url: string) => Promise<ArrayBuffer>;
  existsImpl?: (p: string) => Promise<boolean>;
  unzipImpl?: (zip: ArrayBuffer, dir: string) => Promise<void>;
}) {
  return resolveChromiumBinary({
    browsersJson: { revision: REVISION },
    platform: overrides.platform,
    installDir,
    fetchImpl: overrides.fetchImpl,
    existsImpl: overrides.existsImpl ?? (async () => true),
    unzipImpl: overrides.unzipImpl,
  });
}

beforeEach(() => {
  installDir = mkdtempSync(path.join(tmpdir(), "uitest-binary-"));
});

afterEach(() => {
  rmSync(installDir, { recursive: true, force: true });
});

describe("resolveChromiumBinary cached", () => {
  it("已装（win 布局 chrome.exe）→ 命中且不发起下载", async () => {
    plantInstallationMarker();
    const exe = plantExecutable("chrome-win", "chrome.exe");
    const fetchImpl = vi.fn(async () => {
      throw new Error("cached 命中不应下载");
    });
    const existsImpl = vi.fn(async () => true);

    const result = await resolveWith({
      platform: "win32",
      fetchImpl,
      existsImpl,
    });

    expect(result).toEqual({
      executablePath: exe,
      channel: null,
      source: "cached",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(existsImpl).toHaveBeenCalledWith(exe);
  });

  it("已装（mac 布局深层 Chromium.app）→ 递归扫描命中", async () => {
    plantInstallationMarker();
    const exe = plantExecutable(
      "chrome-mac",
      "Chromium.app",
      "Contents",
      "MacOS",
      "Chromium",
    );
    const fetchImpl = vi.fn(async () => {
      throw new Error("cached 命中不应下载");
    });

    const result = await resolveWith({ platform: "darwin", fetchImpl });

    expect(result).toEqual({
      executablePath: exe,
      channel: null,
      source: "cached",
    });
  });

  it("readdir 见到可执行但 existsImpl 否决 → 视为未装走下载", async () => {
    plantInstallationMarker();
    plantExecutable("chrome-linux", "chrome");
    let verdict = false;
    // 首次（cached 探测）false，其后（下载后复验）true
    const existsImpl = vi.fn(async () => {
      const current = verdict;
      verdict = true;
      return current;
    });
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = vi.fn(async (_zip: ArrayBuffer, dir: string) => {
      expect(dir).toBe(installDir);
    });

    const result = await resolveWith({
      platform: "linux",
      fetchImpl,
      existsImpl,
      unzipImpl,
    });

    // 文件未变，但首轮 exists 否决后走了下载通道
    expect(result.source).toBe("downloaded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("resolveChromiumBinary miss → download", () => {
  it("下载→解压→再找：zip 原样传 unzip、目录为 installDir、source downloaded", async () => {
    const zip = new ArrayBuffer(16);
    const fetchImpl = vi.fn(async () => zip);
    const unzipImpl = vi.fn(async (received: ArrayBuffer, dir: string) => {
      expect(received).toBe(zip);
      expect(dir).toBe(installDir);
      plantExecutable("chrome-linux", "chrome");
    });

    const result = await resolveWith({
      platform: "linux",
      fetchImpl,
      unzipImpl,
    });

    expect(result.source).toBe("downloaded");
    expect(result.channel).toBeNull();
    expect(result.executablePath).toBe(
      path.join(installDir, `chromium-${REVISION}`, "chrome-linux", "chrome"),
    );
    // 解压+可执行校验通过 → 落安装完成标记（下次 resolve 走 cached）
    expect(existsSync(markerPath())).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(unzipImpl).toHaveBeenCalledTimes(1);
  });

  it("缺省 unzip（adm-zip 真解压）：真 zip 落盘后命中 downloaded", async () => {
    const archive = new AdmZip();
    archive.addFile(
      `chromium-${REVISION}/chrome-win/chrome.exe`,
      Buffer.from("fake-executable"),
    );
    const buffer = archive.toBuffer();
    const zip = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer;
    const fetchImpl = vi.fn(async () => zip);

    const result = await resolveWith({
      platform: "win32",
      fetchImpl,
      existsImpl: async (p) => existsSync(p),
    });

    expect(result).toEqual({
      executablePath: path.join(
        installDir,
        `chromium-${REVISION}`,
        "chrome-win",
        "chrome.exe",
      ),
      channel: null,
      source: "downloaded",
    });
  });
});

describe("resolveChromiumBinary 任一步失败 → channel 降级", () => {
  it("fetch 抛错 → msedge channel 且不触碰 unzip", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });
    const unzipImpl = vi.fn(async () => {});

    const result = await resolveWith({
      platform: "linux",
      fetchImpl,
      unzipImpl,
    });

    expect(result).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    expect(unzipImpl).not.toHaveBeenCalled();
  });

  it("unzip 抛错 → msedge channel", async () => {
    const result = await resolveWith({
      platform: "win32",
      fetchImpl: async () => new ArrayBuffer(8),
      unzipImpl: async () => {
        throw new Error("disk full");
      },
    });

    expect(result).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
  });

  it("解压完成仍找不到可执行文件 → msedge channel", async () => {
    const result = await resolveWith({
      platform: "linux",
      fetchImpl: async () => new ArrayBuffer(8),
      unzipImpl: async () => {},
    });

    expect(result).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
  });
});

describe("CDN URL / 平台映射", () => {
  const archDescriptor = Object.getOwnPropertyDescriptor(process, "arch");

  function withArch<T>(arch: string, run: () => Promise<T>): Promise<T> {
    Object.defineProperty(process, "arch", {
      value: arch,
      configurable: true,
      enumerable: true,
    });
    return run().finally(() => {
      Object.defineProperty(process, "arch", archDescriptor!);
    });
  }

  it.each([
    {
      platform: "win32" as NodeJS.Platform,
      arch: "x64",
      zipName: "chromium-win64.zip",
    },
    {
      platform: "linux" as NodeJS.Platform,
      arch: "x64",
      zipName: "chromium-linux.zip",
    },
    {
      platform: "darwin" as NodeJS.Platform,
      arch: "x64",
      zipName: "chromium-mac.zip",
    },
    {
      platform: "darwin" as NodeJS.Platform,
      arch: "arm64",
      zipName: "chromium-mac-arm64.zip",
    },
  ])("$platform/$arch → $zipName", async ({ platform, arch, zipName }) => {
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    await withArch(arch, () =>
      resolveWith({ platform, fetchImpl, unzipImpl: async () => {} }),
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      `${CDN_PREFIX}/${REVISION}/${zipName}`,
    );
  });
});

describe("安装完成标记（防半截解压残留污染缓存）", () => {
  it("残留目录有 exe 无标记 → 不当 cached，重下载自愈并补写标记", async () => {
    // 解压中途死亡的残留：可执行已写入但标记缺失
    const exe = plantExecutable("chrome-win", "chrome.exe");
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = vi.fn(async () => {});

    const first = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl,
    });

    expect(first.source).toBe("downloaded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(existsSync(markerPath())).toBe(true);

    // 自愈后再解析 → cached 命中且不再下载
    const second = await resolveWith({
      platform: "win32",
      fetchImpl: vi.fn(async () => {
        throw new Error("标记补齐后不应下载");
      }),
    });
    expect(second).toEqual({
      executablePath: exe,
      channel: null,
      source: "cached",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("标记只在可执行校验通过后写：解压后找不到 exe → 降级且无标记", async () => {
    const result = await resolveWith({
      platform: "linux",
      fetchImpl: async () => new ArrayBuffer(8),
      unzipImpl: async () => {},
    });

    expect(result).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    // exe 校验失败时不得预写标记——否则坏目录会被下次 resolve 当 cached
    expect(existsSync(markerPath())).toBe(false);
  });
});
