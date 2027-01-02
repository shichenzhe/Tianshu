/**
 * binary-resolver 单测（T6）：chromium 已装判定不下载 / 未装下载解压归位 /
 * 任一步失败降级 msedge channel / CFT URL 与平台映射。纯逻辑零 electron，
 * fetch/unzip/exists 注入；installDir 用 mkdtemp 真目录（findExecutable
 * 走真实递归扫描，skill-installer 落盘先例）；darwin/linux 的 arch 分支经
 * defineProperty 临时改写 process.arch（descriptor configurable 保真还原）。
 * 缺省 unzip 路径用 adm-zip 在测试内构造真 zip（CFT 顶层 chrome-<cft>/）——
 * 验证真实解压+归位行为；注入 unzip 的假产位同样按 CFT 顶层布局。
 * cached 判定（2026-12-07 事故修订）：有 INSTALLATION_COMPLETE 标记且可
 * 执行齐全直用；无标记但可执行齐全 → chmod 恢复执行位+补标记自愈收编
 * 为 cached（零下载）；无可执行才重下载（relocate 清场清走残留）；
 * 标记只在解压后可执行校验+权限恢复通过时写。
 * 伴随文件校验（2027-01-01 台账 P2-4 前半，spec PD2）：cached 判定与自愈
 * 收编除可执行文件外还看伴随文件（win chrome.dll 等 / mac
 * Contents/Frameworks）；缺了不判 cached，坏目录先移除再重下；标记带
 * 内容——装好那一刻就缺的伴随文件记进 absentAtInstall，此后照常 cached。
 * 评审修复轮：判坏目录移除失败→降级 channel 不抛错且目录原样在（D-4）；
 * 非空标记下「缺的 ⊆ absentAtInstall」→ cached、再有清单外缺失→重下；
 * 伴随文件 stat / mac Frameworks readdir 以 EPERM 拒绝→不把好目录当坏的删，
 * 降级 channel、不下载（只把 ENOENT / ENOTDIR 当缺）——rm / stat / readdir 的
 * 错误注入与 chmod 同款模块级包装转发（fsFault 闸）。
 * 整批终审修复：旧版空标记命中 cached 不被改写；读不出 JSON / 形状不对的标记
 * 按 absentAtInstall: [] 读；linux / mac 两段式（首装缺的伴随文件记进标记、
 * 第二次不再下载）。
 */
import AdmZip from "adm-zip";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveChromiumBinary } from "../../electron/domains/ai/uitest/binary-resolver";

type FsPromises = typeof import("node:fs/promises");
// chmod 错误路径注入（file-history.test.ts 先例：ESM 命名空间不可
// spyOn，须模块级包装转发）：缺省透传真 chmod，错误路径用例翻转
// chmodGate.fail 置换为抛错——真 fs 无法跨平台确定性造 chmod EPERM
const chmodGate = vi.hoisted(() => ({
  fail: false,
  /** 每次 chmod 的 [路径, 模式]——透传前先记；Windows 上权限位不落进
   *  stat，执行位断言经它判（台账 P3-278）。用例之间在 beforeEach 清 */
  calls: [] as Array<[string, Parameters<FsPromises["chmod"]>[1]]>,
}));
// rm / stat / readdir 错误路径注入（同款包装转发，评审修复轮）：rmFail =
// rm 整体抛错（判坏目录的移除失败）；statEpermPath / readdirEpermPath =
// 对该路径以带 code 的 EPERM 拒绝、其余路径透传（伴随文件检查遇非
// ENOENT 错误不删好目录）
const fsFault = vi.hoisted(() => ({
  rmFail: false,
  statEpermPath: null as string | null,
  readdirEpermPath: null as string | null,
}));

/** 命中闸时抛的错误：带 code——伴随文件检查按错误码分流（ENOENT 才算缺） */
function eperm(): Error {
  return Object.assign(new Error("EPERM mock"), { code: "EPERM" });
}

/** chmod / rm 的布尔闸包装：闸开即抛，否则转发真实现 */
function flagGated(actual: FsPromises) {
  const chmod = (async (...args: Parameters<typeof actual.chmod>) => {
    chmodGate.calls.push([String(args[0]), args[1]]);
    if (chmodGate.fail) throw new Error("EPERM mock");
    return actual.chmod(...args);
  }) as typeof actual.chmod;
  const rm = (async (...args: Parameters<typeof actual.rm>) => {
    if (fsFault.rmFail) throw new Error("EPERM mock");
    return actual.rm(...args);
  }) as typeof actual.rm;
  return { chmod, rm };
}

/** stat / readdir 的路径闸包装：命中闸的路径以 EPERM 拒绝，其余转发 */
function pathGated(actual: FsPromises) {
  const hit = (target: unknown, gate: string | null) =>
    gate !== null && String(target) === gate;
  const stat = (async (...args: Parameters<typeof actual.stat>) => {
    if (hit(args[0], fsFault.statEpermPath)) throw eperm();
    return actual.stat(...args);
  }) as typeof actual.stat;
  const readdir = (async (...args: Parameters<typeof actual.readdir>) => {
    if (hit(args[0], fsFault.readdirEpermPath)) throw eperm();
    return actual.readdir(...args);
  }) as typeof actual.readdir;
  return { stat, readdir };
}

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<FsPromises>();
  const overrides = { ...flagGated(actual), ...pathGated(actual) };
  return {
    ...actual,
    ...overrides,
    default: { ...actual.default, ...overrides },
  };
});

const REVISION = "1255";
const BROWSER_VERSION = "159.0.8154.6";
const CDN_PREFIX = "https://cdn.playwright.dev/builds/cft";

let installDir: string;

/** 在 installDir 下伪造 chromium-<rev> 可执行文件（layout 任意指定），返回路径 */
function plantExecutable(...segments: string[]): string {
  const target = path.join(installDir, `chromium-${REVISION}`, ...segments);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, "fake-executable");
  return target;
}

/** 在 installDir 下伪造 CFT zip 解压后的未归位顶层 chrome-<cft>/ 可执行
 * 文件（归位用例的假解压产物布局），返回归位前路径 */
function plantCftExecutable(cft: string, ...segments: string[]): string {
  const target = path.join(installDir, `chrome-${cft}`, ...segments);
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
  downloadTimeoutMs?: number;
}) {
  return resolveChromiumBinary({
    browsersJson: { revision: REVISION, browserVersion: BROWSER_VERSION },
    platform: overrides.platform,
    installDir,
    fetchImpl: overrides.fetchImpl,
    existsImpl: overrides.existsImpl ?? (async () => true),
    unzipImpl: overrides.unzipImpl,
    downloadTimeoutMs: overrides.downloadTimeoutMs,
  });
}

/** 文件权限位（低 9 位）——执行位恢复断言用 */
function modeOf(p: string): number {
  return statSync(p).mode & 0o777;
}

/** 执行位恢复断言（台账 P3-278）：Windows 上 chmod 不落进 stat 的权限位
 *  （writeFileSync / chmod 都给 0o666）——经闸断言 chmod 以 0o755 调过该
 *  路径；其余平台断权限位本体 */
function expectExecBitRestored(p: string): void {
  if (process.platform === "win32") {
    expect(
      chmodGate.calls.some(([target, mode]) => target === p && mode === 0o755),
    ).toBe(true);
    return;
  }
  expect(modeOf(p)).toBe(0o755);
}

beforeEach(() => {
  installDir = mkdtempSync(path.join(tmpdir(), "uitest-binary-"));
  chmodGate.calls.length = 0;
});

afterEach(() => {
  rmSync(installDir, { recursive: true, force: true });
});

/** process.arch 临时改写（descriptor configurable 保真还原）——下载归位
 * 与 URL 映射用例必须显式钉 arch：cftPlatformName 读真实 process.arch，
 * linux 场景假解压的 chrome-linux64 只在 arch=x64 下命中（ARM 机器上裸跑
 * 会取 linux-arm64 而归位落空降级 channel——2026-12-07 CI 红定案） */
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

describe("resolveChromiumBinary cached", () => {
  it("已装（win 布局 chrome.exe）→ 命中且不发起下载", async () => {
    plantInstallationMarker();
    const exe = plantExecutable("chrome-win64", "chrome.exe");
    plantCompanions(exe, "win32");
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
    plantCompanions(exe, "darwin");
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
    plantExecutable("chrome-linux64", "chrome");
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
      // 假解压产 CFT 顶层布局（归位后命中既有行）
      plantCftExecutable("linux64", "chrome");
    });

    const result = await withArch("x64", () =>
      resolveWith({
        platform: "linux",
        fetchImpl,
        existsImpl,
        unzipImpl,
      }),
    );

    // 文件未变，但首轮 exists 否决后走了下载通道
    expect(result.source).toBe("downloaded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("resolveChromiumBinary miss → download", () => {
  it("下载→解压→归位→再找：zip 原样传 unzip、目录为 installDir、source downloaded", async () => {
    const zip = new ArrayBuffer(16);
    const fetchImpl = vi.fn(async () => zip);
    const unzipImpl = vi.fn(async (received: ArrayBuffer, dir: string) => {
      expect(received).toBe(zip);
      expect(dir).toBe(installDir);
      // 假解压产 CFT 顶层 chrome-<cft>/（未归位态）
      plantCftExecutable("linux64", "chrome");
    });

    const result = await withArch("x64", () =>
      resolveWith({
        platform: "linux",
        fetchImpl,
        unzipImpl,
      }),
    );

    // 归位后 zip 顶层 chrome-<cft>/ 整体变为 chromium-<rev>/，可执行随之落
    // chromium-<rev>/chrome-linux64 → chromium-<rev>/chrome（归位断言）
    expect(result.source).toBe("downloaded");
    expect(result.channel).toBeNull();
    expect(result.executablePath).toBe(
      path.join(installDir, `chromium-${REVISION}`, "chrome"),
    );
    // 解压+可执行校验通过 → 落安装完成标记（下次 resolve 走 cached）
    expect(existsSync(markerPath())).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(unzipImpl).toHaveBeenCalledTimes(1);
  });

  it("CFT 归位闭环：chrome-<cft>/ 顶层→归位→命中+标记→二次 resolve cached", async () => {
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = vi.fn(async () => {
      plantCftExecutable("win64", "chrome.exe");
    });

    const first = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl,
    });

    const relocated = path.join(
      installDir,
      `chromium-${REVISION}`,
      "chrome.exe",
    );
    expect(first).toEqual({
      executablePath: relocated,
      channel: null,
      source: "downloaded",
    });
    // rename 移动非复制：旧顶层 chrome-win64/ 不复存在，chromium-<rev>/ 在座
    expect(existsSync(path.join(installDir, "chrome-win64"))).toBe(false);
    expect(existsSync(path.join(installDir, `chromium-${REVISION}`))).toBe(
      true,
    );
    expect(existsSync(markerPath())).toBe(true);

    // 二次 resolve：cached 命中同一可执行且不再下载
    const second = await resolveWith({
      platform: "win32",
      fetchImpl: vi.fn(async () => {
        throw new Error("归位后二次解析不应下载");
      }),
    });
    expect(second).toEqual({
      executablePath: relocated,
      channel: null,
      source: "cached",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("缺省 unzip（adm-zip 真解压）：CFT 真 zip 落盘归位后命中 downloaded", async () => {
    const archive = new AdmZip();
    archive.addFile("chrome-win64/chrome.exe", Buffer.from("fake-executable"));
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

  it("解压归位完成仍找不到可执行文件 → msedge channel", async () => {
    const result = await resolveWith({
      platform: "linux",
      fetchImpl: async () => new ArrayBuffer(8),
      unzipImpl: async () => {
        // 归位可成功（CFT 顶层目录在座）但目录内无可执行文件
        mkdirSync(path.join(installDir, "chrome-linux64"), {
          recursive: true,
        });
      },
    });

    expect(result).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    // exe 校验落空不得预写标记——「先写标记后找 exe」写序回归在此变红
    expect(existsSync(markerPath())).toBe(false);
  });
});

describe("CFT 下载 URL / 平台映射", () => {
  it.each([
    {
      platform: "win32" as NodeJS.Platform,
      arch: "x64",
      cftDir: "win64",
      zipName: "chrome-win64.zip",
    },
    {
      platform: "linux" as NodeJS.Platform,
      arch: "x64",
      cftDir: "linux64",
      zipName: "chrome-linux64.zip",
    },
    {
      platform: "linux" as NodeJS.Platform,
      arch: "arm64",
      cftDir: "linux-arm64",
      zipName: "chrome-linux-arm64.zip",
    },
    {
      platform: "darwin" as NodeJS.Platform,
      arch: "x64",
      cftDir: "mac-x64",
      zipName: "chrome-mac-x64.zip",
    },
    {
      platform: "darwin" as NodeJS.Platform,
      arch: "arm64",
      cftDir: "mac-arm64",
      zipName: "chrome-mac-arm64.zip",
    },
  ])(
    "$platform/$arch → $cftDir/$zipName",
    async ({ platform, arch, cftDir, zipName }) => {
      const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
      await withArch(arch, () =>
        resolveWith({ platform, fetchImpl, unzipImpl: async () => {} }),
      );
      expect(fetchImpl).toHaveBeenCalledWith(
        `${CDN_PREFIX}/${BROWSER_VERSION}/${cftDir}/${zipName}`,
      );
    },
  );
});

describe("安装完成标记（防半截解压残留污染缓存）", () => {
  it("残留目录有 exe 无标记 → 自愈收编为 cached（零下载）并补写标记", async () => {
    // 2026-12-07 事故语义修订：原「无标记即重下载」在 zip 归位成功但
    // 标记未写（权限丢失致校验链断）的残留上，会退化为每次重放重新连
    // CDN 下载+挂死——改为自愈收编：补权限+补标记+零下载
    const exe = plantExecutable("chrome-win64", "chrome.exe");
    // 伴随文件齐全的残留才可收编（PD2：缺了是坏目录，见「伴随文件校验」组）
    plantCompanions(exe, "win32");
    const fetchImpl = vi.fn(async () => {
      throw new Error("自愈收编不应下载");
    });

    const first = await resolveWith({ platform: "win32", fetchImpl });

    expect(first).toEqual({
      executablePath: exe,
      channel: null,
      source: "cached",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(existsSync(markerPath())).toBe(true);

    // 自愈补标记后再解析 → 依然 cached 命中同一可执行且不下载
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
  });

  it("无标记+无可执行残留 → 清残留后走下载（fetchImpl 被调）", async () => {
    // 无可执行残留（如解压只落了 resources 就死亡）：自愈收编盖不到——
    // 直接钉 relocate 清场清走残留、再归位新下载的「重下载自愈」面
    const residual = path.join(
      installDir,
      `chromium-${REVISION}`,
      "resources",
      "placeholder",
    );
    mkdirSync(path.dirname(residual), { recursive: true });
    writeFileSync(residual, "half-installed");
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = vi.fn(async () => {
      plantCftExecutable("win64", "chrome.exe");
    });

    const result = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl,
    });

    expect(result.source).toBe("downloaded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(existsSync(markerPath())).toBe(true);
    // 清残留：归位前 rm force 清场，旧 chromium-<rev>/ 内残留不复存在
    expect(existsSync(residual)).toBe(false);
    expect(
      existsSync(path.join(installDir, `chromium-${REVISION}`, "chrome.exe")),
    ).toBe(true);
  });

  it("无标记+mac 布局可执行齐全 → 自愈顺带补执行位（含 helpers）", async () => {
    // 事故完整形态：zip 归位成功但权限丢失+标记未写——自愈一次收编：
    // 零下载 + 补 0o755（主二进制与 helpers）+ 补标记 + 返回 cached
    const main = plantExecutable(
      "chrome-mac",
      "Chromium.app",
      "Contents",
      "MacOS",
      "Chromium",
    );
    const helper = plantExecutable(
      "chrome-mac",
      "Chromium.app",
      "Contents",
      "Frameworks",
      "Chromium Framework.framework",
      "Helpers",
      "crashpad.app",
      "Contents",
      "MacOS",
      "crashpad",
    );
    const fetchImpl = vi.fn(async () => {
      throw new Error("自愈收编不应下载");
    });

    const result = await resolveWith({ platform: "darwin", fetchImpl });

    expect(result).toEqual({
      executablePath: main,
      channel: null,
      source: "cached",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(existsSync(markerPath())).toBe(true);
    expectExecBitRestored(main);
    expectExecBitRestored(helper);
  });

  it("无标记+mac CFT 真名主二进制 → 自愈收编命中（真名路径造例）", async () => {
    // 2026-12-07 事故批 2：mac 上 Playwright CFT 下载归位后主二进制名为
    // 「Google Chrome for Testing」（旧 builds 布局才是 Chromium）——
    // EXECUTABLE_NAMES 漏该名致 findExecutable 永不命中、cached 永 miss、
    // 每次重放都进下载路径 120s 超时后才降级 Edge。用真名文件路径造例，
    // 杜绝同类假名漏测再犯
    const exe = plantExecutable(
      "Google Chrome for Testing.app",
      "Contents",
      "MacOS",
      "Google Chrome for Testing",
    );
    plantCompanions(exe, "darwin");
    const fetchImpl = vi.fn(async () => {
      throw new Error("自愈收编不应下载");
    });

    const result = await resolveWith({ platform: "darwin", fetchImpl });

    expect(result).toEqual({
      executablePath: exe,
      channel: null,
      source: "cached",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(existsSync(markerPath())).toBe(true);
    // 主二进制走 MacOS 目录段规则补 0o755（真名亦入名集，双保险）
    expectExecBitRestored(exe);
  });

  it("归位 rename 失败（zip 顶层缺 chrome-<cft>/）→ 降级且无标记", async () => {
    // unzipImpl 产不出 CFT 顶层目录 → rename ENOENT → 既有 catch 收口 channel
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
    // exe 校验未达（归位先于复找）不得预写标记——否则坏目录会被下次 resolve 当 cached
    expect(existsSync(markerPath())).toBe(false);
  });
});

describe("归位恢复执行权限（zip 解压不恢复 unix 权限事故面）", () => {
  /** 归位后 chromium-<rev>/ 下的绝对路径拼装 */
  function relocated(...segments: string[]): string {
    return path.join(installDir, `chromium-${REVISION}`, ...segments);
  }

  it("mac 布局：主二进制与 Frameworks helpers 均补 0o755，非可执行不误伤", async () => {
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = vi.fn(async () => {
      // 假解压产 CFT 顶层 chrome-mac-arm64/（writeFileSync 缺省无 x 位——
      // 事故形态：macOS zip 解压不恢复 unix 权限位）
      plantCftExecutable(
        "mac-arm64",
        "Chromium.app",
        "Contents",
        "MacOS",
        "Chromium",
      );
      // Contents/Frameworks/**/Helpers 的 MacOS 二进制（helpers 缺 x 位
      // 会让 chromium 半死——事故中 run 27 的「browser closed」即此类）
      plantCftExecutable(
        "mac-arm64",
        "Chromium.app",
        "Contents",
        "Frameworks",
        "Chromium Framework.framework",
        "Helpers",
        "chrome_crashpad_handler.app",
        "Contents",
        "MacOS",
        "chrome_crashpad_handler",
      );
      // 非可执行资源文件：不应被误加执行位
      plantCftExecutable("mac-arm64", "Chromium.app", "Contents", "Info.plist");
    });

    const result = await withArch("arm64", () =>
      resolveWith({ platform: "darwin", fetchImpl, unzipImpl }),
    );

    expect(result.source).toBe("downloaded");
    expectExecBitRestored(
      relocated("Chromium.app", "Contents", "MacOS", "Chromium"),
    );
    expectExecBitRestored(
      relocated(
        "Chromium.app",
        "Contents",
        "Frameworks",
        "Chromium Framework.framework",
        "Helpers",
        "chrome_crashpad_handler.app",
        "Contents",
        "MacOS",
        "chrome_crashpad_handler",
      ),
    );
    // Info.plist 等资源文件保持无执行位
    const infoPlistMode = modeOf(
      relocated("Chromium.app", "Contents", "Info.plist"),
    );
    expect(infoPlistMode & 0o111).toBe(0);
    // Windows 上权限位断言恒真——另经调用记录断言 Info.plist 没被 chmod 过
    expect(chmodGate.calls.map(([target]) => target)).not.toContain(
      relocated("Chromium.app", "Contents", "Info.plist"),
    );
  });

  it("linux 布局：顶层 chrome（EXECUTABLE_NAMES 命中）补 0o755", async () => {
    const unzipImpl = vi.fn(async () => {
      plantCftExecutable("linux64", "chrome");
    });

    const result = await withArch("x64", () =>
      resolveWith({
        platform: "linux",
        fetchImpl: async () => new ArrayBuffer(8),
        unzipImpl,
      }),
    );

    expect(result.source).toBe("downloaded");
    expectExecBitRestored(relocated("chrome"));
  });

  it("win32 权限位无语义：整体跳过 chmod，归位后不添执行位", async () => {
    const unzipImpl = vi.fn(async () => {
      plantCftExecutable("win64", "chrome.exe");
    });

    const result = await resolveWith({
      platform: "win32",
      fetchImpl: async () => new ArrayBuffer(8),
      unzipImpl,
    });

    expect(result.source).toBe("downloaded");
    expect(modeOf(relocated("chrome.exe")) & 0o111).toBe(0);
    // Windows 上权限位断言恒真，「整体跳过」经调用记录为空来钉
    expect(chmodGate.calls).toEqual([]);
  });

  it("chmod 抛错 → 降级 channel 且不写标记（防坏目录变 cached）", async () => {
    // 事故语义收口：权限恢复失败与下载失败同面——上抛进既有 catch 降级
    // Edge，标记不落盘（写标记在 chmod 之后）
    chmodGate.fail = true;
    try {
      const unzipImpl = vi.fn(async () => {
        plantCftExecutable(
          "mac-arm64",
          "Chromium.app",
          "Contents",
          "MacOS",
          "Chromium",
        );
      });

      const result = await withArch("arm64", () =>
        resolveWith({
          platform: "darwin",
          fetchImpl: async () => new ArrayBuffer(8),
          unzipImpl,
        }),
      );

      expect(result).toEqual({
        executablePath: null,
        channel: "msedge",
        source: "channel",
      });
      expect(existsSync(markerPath())).toBe(false);
    } finally {
      chmodGate.fail = false;
    }
  });
});

describe("下载超时（downloadTimeoutMs）", () => {
  it("fetchImpl 永不 resolve + 超时窗到 → 降级 channel 不挂死", async () => {
    // 2026-12-07 事故形态复刻：网络对 CDN 挂死 + fetch 无超时 = 重放
    // 永久卡死在 launch 前无报错——超时兜底进既有 catch 降级 Edge。
    // 红态本例即挂死（vitest 默认超时打断），绿态 50ms 快速返回
    const fetchImpl = vi.fn(() => new Promise<ArrayBuffer>(() => {}));
    const unzipImpl = vi.fn(async () => {});

    const result = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl,
      downloadTimeoutMs: 50,
    });

    expect(result).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(unzipImpl).not.toHaveBeenCalled();
  });

  it("超时窗内正常返回不受影响（downloaded 语义保持）", async () => {
    const unzipImpl = vi.fn(async () => {
      plantCftExecutable("win64", "chrome.exe");
    });

    const result = await resolveWith({
      platform: "win32",
      fetchImpl: async () => new ArrayBuffer(8),
      unzipImpl,
      downloadTimeoutMs: 10_000,
    });

    expect(result.source).toBe("downloaded");
    expect(unzipImpl).toHaveBeenCalledTimes(1);
  });
});

/** 造齐该平台可执行文件的伴随文件（spec PD2-1）：win / linux 在同目录，mac 在
 *  上两级（.app/Contents）下的 Frameworks/ 里造一个 .framework 目录 */
function plantCompanions(exe: string, platform: NodeJS.Platform): void {
  if (platform === "darwin") {
    const contents = path.dirname(path.dirname(exe));
    mkdirSync(
      path.join(contents, "Frameworks", "Chromium Framework.framework"),
      {
        recursive: true,
      },
    );
    return;
  }
  const names =
    platform === "win32"
      ? ["chrome.dll", "chrome_elf.dll", "icudtl.dat"]
      : ["icudtl.dat", "snapshot_blob.bin", "v8_context_snapshot.bin"];
  for (const name of names) {
    writeFileSync(path.join(path.dirname(exe), name), "fake-companion");
  }
}

describe("伴随文件校验（P2-4：半截缓存不再冒充 cached）", () => {
  const WIN_EXE = ["chrome-win64", "chrome.exe"];
  const badWinInstall = () => {
    plantInstallationMarker();
    return plantExecutable(...WIN_EXE);
  };
  /** 假解压：产 CFT 顶层 win64 布局（`full` 时连伴随文件一起产） */
  const fakeWinUnzip = (full: boolean) =>
    vi.fn(async () => {
      const exe = plantCftExecutable("win64", "chrome.exe");
      if (full) plantCompanions(exe, "win32");
    });

  it("win：标记与 chrome.exe 都在但缺伴随文件 → 不判 cached，坏目录移除后重下", async () => {
    badWinInstall();
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const result = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl: fakeWinUnzip(true),
    });
    expect(result.source).toBe("downloaded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("win：下载失败也不留半截目录——判坏的目录在下载前就移除", async () => {
    badWinInstall();
    const fetchImpl = vi.fn(async () => {
      throw new Error("网络不通");
    });
    const result = await resolveWith({ platform: "win32", fetchImpl });
    expect(result).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    expect(existsSync(path.join(installDir, `chromium-${REVISION}`))).toBe(
      false,
    );
  });

  it("win：无标记的半截残留（有 chrome.exe、缺伴随文件）→ 不收编，重下", async () => {
    plantExecutable(...WIN_EXE);
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = vi.fn(async () => {
      // 解压开始前，半截目录已经不在了
      expect(existsSync(path.join(installDir, `chromium-${REVISION}`))).toBe(
        false,
      );
      plantCftExecutable("win64", "chrome.exe");
      plantCftExecutable("win64", "chrome.dll");
      plantCftExecutable("win64", "chrome_elf.dll");
      plantCftExecutable("win64", "icudtl.dat");
    });
    const result = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl,
    });
    expect(result.source).toBe("downloaded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("win：标记与伴随文件齐全 → 照旧 cached（零下载）", async () => {
    plantInstallationMarker();
    const exe = plantExecutable(...WIN_EXE);
    plantCompanions(exe, "win32");
    const fetchImpl = vi.fn(async () => {
      throw new Error("cached 命中不应下载");
    });
    const result = await resolveWith({ platform: "win32", fetchImpl });
    expect(result).toEqual({
      executablePath: exe,
      channel: null,
      source: "cached",
    });
    // 整批终审修复 B2（存量安装零迁移）：这里的标记是旧版空文件——按
    // absentAtInstall: [] 读即可信，命中 cached 时不被改写成 JSON
    expect(readFileSync(markerPath(), "utf8")).toBe("");
  });

  it("linux：缺伴随文件 → 不判 cached，重下", async () => {
    plantInstallationMarker();
    plantExecutable("chrome-linux64", "chrome");
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const result = await withArch("x64", () =>
      resolveWith({
        platform: "linux",
        fetchImpl,
        unzipImpl: vi.fn(async () => {
          plantCftExecutable("linux64", "chrome");
        }),
      }),
    );
    expect(result.source).toBe("downloaded");
  });

  it("mac：缺 Contents/Frameworks → 不判 cached，重下", async () => {
    plantInstallationMarker();
    plantExecutable(
      "Google Chrome for Testing.app",
      "Contents",
      "MacOS",
      "Google Chrome for Testing",
    );
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const result = await withArch("x64", () =>
      resolveWith({
        platform: "darwin",
        fetchImpl,
        unzipImpl: vi.fn(async () => {
          plantCftExecutable(
            "mac-x64",
            "Google Chrome for Testing.app",
            "Contents",
            "MacOS",
            "Google Chrome for Testing",
          );
        }),
      }),
    );
    expect(result.source).toBe("downloaded");
  });

  it("新解压出来的目录本来就缺的伴随文件记进标记——第二次 resolve 不再下载", async () => {
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = fakeWinUnzip(false);
    expect(
      (await resolveWith({ platform: "win32", fetchImpl, unzipImpl })).source,
    ).toBe("downloaded");
    expect(JSON.parse(readFileSync(markerPath(), "utf8"))).toEqual({
      absentAtInstall: ["chrome.dll", "chrome_elf.dll", "icudtl.dat"],
    });

    const again = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl,
    });
    expect(again.source).toBe("cached");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("linux：新解压出来的目录本来就缺的伴随文件记进标记——第二次 resolve 不再下载", async () => {
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = vi.fn(async () => {
      plantCftExecutable("linux64", "chrome");
    });
    const first = await withArch("x64", () =>
      resolveWith({ platform: "linux", fetchImpl, unzipImpl }),
    );
    expect(first.source).toBe("downloaded");
    expect(JSON.parse(readFileSync(markerPath(), "utf8"))).toEqual({
      absentAtInstall: [
        "icudtl.dat",
        "snapshot_blob.bin",
        "v8_context_snapshot.bin",
      ],
    });

    const again = await withArch("x64", () =>
      resolveWith({ platform: "linux", fetchImpl, unzipImpl }),
    );
    expect(again.source).toBe("cached");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("mac：新解压出来的目录本来就缺 Frameworks → 固定标签记进标记——第二次 resolve 不再下载", async () => {
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = vi.fn(async () => {
      plantCftExecutable(
        "mac-x64",
        "Google Chrome for Testing.app",
        "Contents",
        "MacOS",
        "Google Chrome for Testing",
      );
    });
    const first = await withArch("x64", () =>
      resolveWith({ platform: "darwin", fetchImpl, unzipImpl }),
    );
    expect(first.source).toBe("downloaded");
    // darwin 的伴随文件走 missingFrameworks 的固定标签——要在标记里原样往返
    expect(JSON.parse(readFileSync(markerPath(), "utf8"))).toEqual({
      absentAtInstall: ["Frameworks/*.framework"],
    });

    const again = await withArch("x64", () =>
      resolveWith({ platform: "darwin", fetchImpl, unzipImpl }),
    );
    expect(again.source).toBe("cached");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("装好之后才丢的伴随文件（标记里没记）→ 判坏、重下", async () => {
    plantInstallationMarker();
    const exe = plantExecutable(...WIN_EXE);
    plantCompanions(exe, "win32");
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = fakeWinUnzip(true);
    expect(
      (await resolveWith({ platform: "win32", fetchImpl, unzipImpl })).source,
    ).toBe("cached");

    rmSync(path.join(path.dirname(exe), "chrome.dll"));
    const healed = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl,
    });
    expect(healed.source).toBe("downloaded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  /** 写任意内容的标记文件（带内容的标记与坏形状标记共用） */
  const plantRawMarker = (text: string) => {
    mkdirSync(path.dirname(markerPath()), { recursive: true });
    writeFileSync(markerPath(), text);
  };
  /** 造带内容的标记（absentAtInstall = 装好那一刻就缺的伴随文件） */
  const plantMarker = (absentAtInstall: string[]) => {
    plantRawMarker(JSON.stringify({ absentAtInstall }));
  };
  const CHANNEL_RESULT = {
    executablePath: null,
    channel: "msedge",
    source: "channel",
  } as const;

  /** 读不出 JSON / 形状不对的标记文本（PD2-2：一律按 absentAtInstall: [] 读） */
  const MALFORMED_MARKERS = [
    { name: "截断的 JSON", text: '{"absentAtInstall":["chrome' },
    { name: "字段不是字符串数组", text: '{"absentAtInstall":"chrome.dll"}' },
  ];

  it.each(MALFORMED_MARKERS)(
    "win：标记是$name → 按 absentAtInstall: [] 读：伴随文件齐全时 cached，标记原样不动",
    async ({ text }) => {
      plantRawMarker(text);
      const exe = plantExecutable(...WIN_EXE);
      plantCompanions(exe, "win32");
      const fetchImpl = vi.fn(async () => {
        throw new Error("cached 命中不应下载");
      });
      const result = await resolveWith({ platform: "win32", fetchImpl });
      expect(result.source).toBe("cached");
      expect(fetchImpl).not.toHaveBeenCalled();
      // 是按「带空清单的标记」读、不是按「无标记」——后者会走自愈收编把标记
      // 改写成 JSON
      expect(readFileSync(markerPath(), "utf8")).toBe(text);
    },
  );

  it.each(MALFORMED_MARKERS)(
    "win：标记是$name → 按 absentAtInstall: [] 读：缺伴随文件即判坏（没有任何豁免）、移除后重下，新标记是空清单",
    async ({ text }) => {
      plantRawMarker(text);
      plantExecutable(...WIN_EXE);
      const fetchImpl = vi.fn(async () => {
        // 下载发起前，判坏的目录（连同那份坏标记）已经移除
        expect(existsSync(path.join(installDir, `chromium-${REVISION}`))).toBe(
          false,
        );
        return new ArrayBuffer(8);
      });
      const result = await resolveWith({
        platform: "win32",
        fetchImpl,
        unzipImpl: fakeWinUnzip(true),
      });
      expect(result.source).toBe("downloaded");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(JSON.parse(readFileSync(markerPath(), "utf8"))).toEqual({
        absentAtInstall: [],
      });
    },
  );

  it("win：判坏的目录移除失败（D-4）→ 降级 channel 不抛错，坏目录原样留着、不下载", async () => {
    const exe = badWinInstall();
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    fsFault.rmFail = true;
    try {
      const result = await resolveWith({ platform: "win32", fetchImpl });
      expect(result).toEqual(CHANNEL_RESULT);
    } finally {
      fsFault.rmFail = false;
    }
    // 移除失败不算成功：目录、可执行与标记都原样在
    expect(existsSync(exe)).toBe(true);
    expect(existsSync(markerPath())).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("有标记、缺的伴随文件都在 absentAtInstall 里（非空标记）→ cached；再有清单外的缺失 → 判坏、重下一次", async () => {
    plantMarker(["chrome.dll"]);
    const exe = plantExecutable(...WIN_EXE);
    // 装好时就缺 chrome.dll（记在标记里）；此刻另两个伴随文件在
    for (const name of ["chrome_elf.dll", "icudtl.dat"]) {
      writeFileSync(path.join(path.dirname(exe), name), "fake-companion");
    }
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    const unzipImpl = fakeWinUnzip(true);
    const kept = await resolveWith({ platform: "win32", fetchImpl, unzipImpl });
    expect(kept.source).toBe("cached");
    expect(fetchImpl).not.toHaveBeenCalled();

    // 清单外的 chrome_elf.dll 也丢了：缺的里面有标记没记的 → 判坏、重下一次
    rmSync(path.join(path.dirname(exe), "chrome_elf.dll"));
    const healed = await resolveWith({
      platform: "win32",
      fetchImpl,
      unzipImpl,
    });
    expect(healed.source).toBe("downloaded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("win：伴随文件的 stat 以 EPERM 拒绝（如杀软正在扫描）→ 不把好目录当坏的删：降级 channel、目录原样在、不下载", async () => {
    plantInstallationMarker();
    const exe = plantExecutable(...WIN_EXE);
    plantCompanions(exe, "win32");
    const chromeDll = path.join(path.dirname(exe), "chrome.dll");
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    fsFault.statEpermPath = chromeDll;
    try {
      const result = await resolveWith({ platform: "win32", fetchImpl });
      expect(result).toEqual(CHANNEL_RESULT);
    } finally {
      fsFault.statEpermPath = null;
    }
    expect(existsSync(chromeDll)).toBe(true);
    expect(existsSync(exe)).toBe(true);
    expect(existsSync(markerPath())).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("mac：Frameworks 目录的 readdir 以 EPERM 拒绝 → 同上：降级 channel、目录原样在、不下载", async () => {
    plantInstallationMarker();
    const exe = plantExecutable(
      "Google Chrome for Testing.app",
      "Contents",
      "MacOS",
      "Google Chrome for Testing",
    );
    plantCompanions(exe, "darwin");
    const contents = path.dirname(path.dirname(exe));
    const fetchImpl = vi.fn(async () => new ArrayBuffer(8));
    fsFault.readdirEpermPath = path.join(contents, "Frameworks");
    try {
      const result = await resolveWith({ platform: "darwin", fetchImpl });
      expect(result).toEqual(CHANNEL_RESULT);
    } finally {
      fsFault.readdirEpermPath = null;
    }
    expect(existsSync(exe)).toBe(true);
    expect(
      existsSync(
        path.join(contents, "Frameworks", "Chromium Framework.framework"),
      ),
    ).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
