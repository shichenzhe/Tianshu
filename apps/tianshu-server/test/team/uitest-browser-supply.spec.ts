// uitest-browser-supply 单测（批 8 挂账清偿 Task 1 spec 首建）：
// resolveChromiumBinary 双端同源恢复（desktop 2026-12-07 三修——归位
// 权限恢复/下载超时/无标记自愈 + EXECUTABLE_NAMES mac CFT 真名——批 8
// 回植 server）后的行为钉住，用例形状照 desktop
// tests/uitest/binary-resolver.test.ts 四类移植：
// (a) mac CFT 真名命中（真名路径造例自愈收编+补 0o755）；
// (b) 归位恢复执行权限（mac 主二进制+Frameworks helpers 补 0o755 且
//     Info.plist 不误伤 / linux 顶层 chrome / chmod 抛错降级且无标记）；
// (c) win32 权限位无语义整跳；
// (d) 下载超时兜底（fetchImpl 永不 resolve+超时窗到→降级 channel 且
//     unzip 零调用；窗内正常返回 downloaded 语义保持）；
// (e) 安装完成标记（有 exe 无标记→自愈收编零下载+补标记+二次 resolve
//     仍 cached；无可执行残留→清场重下载）；
// (f) 伴随文件校验（2027-01-01 台账 P2-4 前半，spec PD2——cached 判定与
//     自愈收编还看伴随文件：有标记缺伴随文件→重下；无标记缺伴随文件→
//     不收编、重下；伴随文件齐全→照旧 cached；下载前坏目录已移除（下载
//     失败也不留）；新解压就缺的伴随文件记进标记、第二次不再下载；装好
//     后才丢的→判坏重下；mac 缺 Frameworks→不判 cached）；
// (g) 评审修复轮：判坏目录移除失败→降级 channel 不抛错且目录原样在（D-4）；
//     非空标记下「缺的 ⊆ absentAtInstall」→ cached、再有清单外缺失→重下；
//     伴随文件 stat / mac Frameworks readdir 以 EPERM 拒绝→不把好目录当坏的
//     删，降级 channel、不下载（只把 ENOENT / ENOTDIR 当缺）。桩法：(e) 的
//     chmod 同款 jest.spyOn(fsPromises, 'rm' | 'stat' | 'readdir')，用完恢复；
// (h) 整批终审修复：旧版空标记命中 cached 不被改写；读不出 JSON / 形状不对
//     的标记按 absentAtInstall: [] 读；linux / mac 两段式（首装缺的伴随文件
//     记进标记、第二次不再下载）。
// 桩形状：deps 注入照 desktop resolveWith(overrides) 包装（platform 传
// 字面量不 mock process.platform；installDir 真 mkdtemp tmp——readdir/
// stat/writeFile/rename/rm 不可注入必须真 IO 造件；fetchImpl 成功路径
// 抛「不应触网」防假绿；unzipImpl 假解压产 CFT 顶层布局）；arch 桩
// withArch（defineProperty+finally 还原 descriptor——cftPlatformName 读
// process.arch，linux/darwin 下载用例必钉，desktop 2026-12-07 CI 红
// 定案同款）；chmod 错误注入走 ts-jest CommonJS 直
// jest.spyOn(fsPromises, 'chmod')（desktop vitest ESM 的 vi.hoisted+
// vi.mock 包装在此不必要——import 编译为 require，生产代码经同一模块
// 对象取 chmod。chmod 桩的模块对象经 default import 取（esModuleInterop
// 下即 require 原物；`import * as` 会编译出 __importStar 只读 namespace
// getter——不可 configure，jest.spyOn 无法 redefine）。chmod 另有文件级透传
// spy 常驻（beforeEach spyOn、afterEach 恢复）——调用记录供执行位断言
// （Windows 上 chmod 不落进 stat 的权限位，台账 P3-278）。
// 运行时桩（fake fetch/unzip）窄面引出 require-await——照
// uitest-executor.service.spec.ts 先例文件级熄灭。
/* eslint-disable @typescript-eslint/require-await */

import fsPromises from 'node:fs/promises';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import type { Mode, PathLike } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { resolveChromiumBinary } from 'src/modules/team/uitest-browser-supply';

const REVISION = '1255';
const BROWSER_VERSION = '159.0.8154.6';

let installDir: string;

/** jest 对 fsPromises.chmod 的 spy 类型——参数元组按 @types/node 里
 *  fsPromises.chmod 的签名写全（`ReturnType<typeof jest.spyOn<…>>` 的
 *  实例化表达式写法在本仓 @types/jest 下过载解析落到 never 约束，不可用） */
type ChmodSpy = jest.SpyInstance<Promise<void>, [PathLike, Mode]>;

/** chmod 透传 spy 文件级常驻（beforeEach spyOn、afterEach 恢复）——调用记录
 *  供执行位断言（台账 P3-278，见 expectExecBitRestored） */
let chmodSpy: ChmodSpy;

/** 在 installDir 下伪造 chromium-<rev> 可执行文件（layout 任意指定），
 * 返回路径 */
function plantExecutable(...segments: string[]): string {
  const target = join(installDir, `chromium-${REVISION}`, ...segments);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, 'fake-executable');
  return target;
}

/** 在 installDir 下伪造 CFT zip 解压后的未归位顶层 chrome-<cft>/ 可执行
 * 文件（归位用例的假解压产物布局），返回归位前路径 */
function plantCftExecutable(cft: string, ...segments: string[]): string {
  const target = join(installDir, `chrome-${cft}`, ...segments);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, 'fake-executable');
  return target;
}

/** 安装完成标记路径（<installDir>/chromium-<rev>/INSTALLATION_COMPLETE） */
function markerPath(): string {
  return join(installDir, `chromium-${REVISION}`, 'INSTALLATION_COMPLETE');
}

/** 伪造安装完成标记（cached 判定要件；residual 场景刻意不写）——旧版
 *  是空文件，这里照旧版造：读不出内容按 absentAtInstall: [] 兼容 */
function plantInstallationMarker(): string {
  mkdirSync(dirname(markerPath()), { recursive: true });
  writeFileSync(markerPath(), '');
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
 *  ——经透传 spy 断言 chmod 以 0o755 调过该路径；其余平台断权限位本体 */
function expectExecBitRestored(chmodSpy: ChmodSpy, p: string): void {
  if (process.platform === 'win32') {
    expect(
      chmodSpy.mock.calls.some(
        ([target, mode]) => String(target) === p && mode === 0o755,
      ),
    ).toBe(true);
    return;
  }
  expect(modeOf(p)).toBe(0o755);
}

beforeEach(() => {
  installDir = mkdtempSync(join(tmpdir(), 'tianshu-supply-test-'));
  chmodSpy = jest.spyOn(fsPromises, 'chmod');
  chmodSpy.mockClear();
});

afterEach(() => {
  chmodSpy.mockRestore();
  rmSync(installDir, { recursive: true, force: true });
});

/** process.arch 临时改写（descriptor configurable 保真还原）——下载
 * 归位用例必须显式钉 arch：cftPlatformName 读真实 process.arch，
 * linux/darwin 场景假解压的 chrome-linux64/mac-arm64 只在对应 arch 下
 * 归位命中（ARM 机器上裸跑会取 linux-arm64 而归位落空——desktop
 * 2026-12-07 CI 红定案同款） */
const archDescriptor = Object.getOwnPropertyDescriptor(process, 'arch');

function withArch<T>(arch: string, run: () => Promise<T>): Promise<T> {
  Object.defineProperty(process, 'arch', {
    value: arch,
    configurable: true,
    enumerable: true,
  });
  return run().finally(() => {
    Object.defineProperty(process, 'arch', archDescriptor!);
  });
}

describe('mac CFT 真名（EXECUTABLE_NAMES 补名事故批）', () => {
  it('真名路径造例：自愈收编命中（零下载）+ 补标记 + 补 0o755', async () => {
    // mac 上 Playwright CFT 下载归位后主二进制名为「Google Chrome for
    // Testing」（旧 builds 布局才是 Chromium）——EXECUTABLE_NAMES 漏该名
    // 致 findExecutable 永不命中、cached 永 miss、每次重放都进下载路径
    // 120s 超时后才降级 Edge。用真名文件路径造例，杜绝假名漏测再犯
    const exe = plantExecutable(
      'Google Chrome for Testing.app',
      'Contents',
      'MacOS',
      'Google Chrome for Testing',
    );
    plantCompanions(exe, 'darwin');
    const fetchImpl = jest.fn(async () => {
      throw new Error('不应触网');
    });

    const result = await resolveWith({ platform: 'darwin', fetchImpl });

    expect(result).toEqual({
      executablePath: exe,
      channel: null,
      source: 'cached',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(existsSync(markerPath())).toBe(true);
    // 主二进制走 MacOS 目录段规则补 0o755（真名亦入名集，双保险）
    expectExecBitRestored(chmodSpy, exe);
  });
});

describe('归位恢复执行权限（zip 解压不恢复 unix 权限事故面）', () => {
  /** 归位后 chromium-<rev>/ 下的绝对路径拼装 */
  function relocated(...segments: string[]): string {
    return join(installDir, `chromium-${REVISION}`, ...segments);
  }

  it('mac 布局：主二进制与 Frameworks helpers 均补 0o755，非可执行不误伤', async () => {
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const unzipImpl = jest.fn(async () => {
      // 假解压产 CFT 顶层 chrome-mac-arm64/（writeFileSync 缺省无 x 位
      // ——事故形态：macOS zip 解压不恢复 unix 权限位）
      plantCftExecutable(
        'mac-arm64',
        'Chromium.app',
        'Contents',
        'MacOS',
        'Chromium',
      );
      // Contents/Frameworks/**/Helpers 的 MacOS 二进制（helpers 缺 x 位
      // 会让 chromium 半死——事故中 run 27 的「browser closed」即此类）
      plantCftExecutable(
        'mac-arm64',
        'Chromium.app',
        'Contents',
        'Frameworks',
        'Chromium Framework.framework',
        'Helpers',
        'chrome_crashpad_handler.app',
        'Contents',
        'MacOS',
        'chrome_crashpad_handler',
      );
      // 非可执行资源文件：不应被误加执行位
      plantCftExecutable('mac-arm64', 'Chromium.app', 'Contents', 'Info.plist');
    });

    const result = await withArch('arm64', () =>
      resolveWith({ platform: 'darwin', fetchImpl, unzipImpl }),
    );

    expect(result.source).toBe('downloaded');
    expectExecBitRestored(
      chmodSpy,
      relocated('Chromium.app', 'Contents', 'MacOS', 'Chromium'),
    );
    expectExecBitRestored(
      chmodSpy,
      relocated(
        'Chromium.app',
        'Contents',
        'Frameworks',
        'Chromium Framework.framework',
        'Helpers',
        'chrome_crashpad_handler.app',
        'Contents',
        'MacOS',
        'chrome_crashpad_handler',
      ),
    );
    // Info.plist 等资源文件保持无执行位
    const infoPlistMode = modeOf(
      relocated('Chromium.app', 'Contents', 'Info.plist'),
    );
    expect(infoPlistMode & 0o111).toBe(0);
    expect(chmodSpy.mock.calls.map(([target]) => String(target))).not.toContain(
      relocated('Chromium.app', 'Contents', 'Info.plist'),
    );
  });

  it('linux 布局：顶层 chrome（EXECUTABLE_NAMES 命中）补 0o755', async () => {
    const unzipImpl = jest.fn(async () => {
      plantCftExecutable('linux64', 'chrome');
    });

    const result = await withArch('x64', () =>
      resolveWith({
        platform: 'linux',
        fetchImpl: async () => new ArrayBuffer(8),
        unzipImpl,
      }),
    );

    expect(result.source).toBe('downloaded');
    expectExecBitRestored(chmodSpy, relocated('chrome'));
  });

  it('chmod 抛错 → 降级 channel 且不写标记（防坏目录变 cached）', async () => {
    // 事故语义收口：权限恢复失败与下载失败同面——上抛进既有 catch 降级
    // Edge，标记不落盘（写标记在 chmod 之后）。真 fs 无法跨平台确定性
    // 造 chmod EPERM——复用文件级 spy（jest 29 的 spyOn 对已是 spy 的方法
    // 返回同一对象），把它的实现换成拒绝
    const chmodFailSpy = jest
      .spyOn(fsPromises, 'chmod')
      .mockRejectedValue(new Error('EPERM mock'));
    try {
      const unzipImpl = jest.fn(async () => {
        plantCftExecutable(
          'mac-arm64',
          'Chromium.app',
          'Contents',
          'MacOS',
          'Chromium',
        );
      });

      const result = await withArch('arm64', () =>
        resolveWith({
          platform: 'darwin',
          fetchImpl: async () => new ArrayBuffer(8),
          unzipImpl,
        }),
      );

      expect(result).toEqual({
        executablePath: null,
        channel: 'msedge',
        source: 'channel',
      });
      expect(existsSync(markerPath())).toBe(false);
    } finally {
      chmodFailSpy.mockRestore();
    }
  });

  it('win32 权限位无语义：整体跳过 chmod，归位后不添执行位', async () => {
    const unzipImpl = jest.fn(async () => {
      plantCftExecutable('win64', 'chrome.exe');
    });

    const result = await resolveWith({
      platform: 'win32',
      fetchImpl: async () => new ArrayBuffer(8),
      unzipImpl,
    });

    expect(result.source).toBe('downloaded');
    expect(modeOf(relocated('chrome.exe')) & 0o111).toBe(0);
    expect(chmodSpy).not.toHaveBeenCalled();
  });
});

describe('下载超时（downloadTimeoutMs）', () => {
  it('fetchImpl 永不 resolve + 超时窗到 → 降级 channel 不挂死', async () => {
    // 2026-12-07 事故形态复刻：网络对 CDN 挂死 + fetch 无超时 = 重放
    // 永久卡死在 launch 前无报错——超时兜底进既有 catch 降级 Edge。
    // 红态本例即挂死（jest testTimeout 打断），绿态 50ms 快速返回
    const fetchImpl = jest.fn(() => new Promise<ArrayBuffer>(() => {}));
    const unzipImpl = jest.fn(async () => {});

    const result = await resolveWith({
      platform: 'win32',
      fetchImpl,
      unzipImpl,
      downloadTimeoutMs: 50,
    });

    expect(result).toEqual({
      executablePath: null,
      channel: 'msedge',
      source: 'channel',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(unzipImpl).not.toHaveBeenCalled();
  });

  it('超时窗内正常返回不受影响（downloaded 语义保持）', async () => {
    const unzipImpl = jest.fn(async () => {
      plantCftExecutable('win64', 'chrome.exe');
    });

    const result = await resolveWith({
      platform: 'win32',
      fetchImpl: async () => new ArrayBuffer(8),
      unzipImpl,
      downloadTimeoutMs: 10_000,
    });

    expect(result.source).toBe('downloaded');
    expect(unzipImpl).toHaveBeenCalledTimes(1);
  });
});

describe('安装完成标记（防半截解压残留污染缓存）', () => {
  it('残留目录有 exe 无标记 → 自愈收编为 cached（零下载）并补写标记', async () => {
    // 2026-12-07 事故语义修订：原「无标记即重下载」在 zip 归位成功但
    // 标记未写（权限丢失致校验链断）的残留上，会退化为每次重放重新连
    // CDN 下载+挂死——改为自愈收编：补权限+补标记+零下载
    const exe = plantExecutable('chrome-win64', 'chrome.exe');
    // 伴随文件齐全的残留才可收编（PD2：缺了是坏目录，见「伴随文件校验」组）
    plantCompanions(exe, 'win32');
    const fetchImpl = jest.fn(async () => {
      throw new Error('不应触网');
    });

    const first = await resolveWith({ platform: 'win32', fetchImpl });

    expect(first).toEqual({
      executablePath: exe,
      channel: null,
      source: 'cached',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(existsSync(markerPath())).toBe(true);

    // 自愈补标记后再解析 → 依然 cached 命中同一可执行且不下载
    const second = await resolveWith({
      platform: 'win32',
      fetchImpl: jest.fn(async () => {
        throw new Error('标记补齐后不应触网');
      }),
    });
    expect(second).toEqual({
      executablePath: exe,
      channel: null,
      source: 'cached',
    });
  });

  it('无标记+无可执行残留 → 清残留后走下载（fetchImpl 被调）', async () => {
    // 无可执行残留（如解压只落了 resources 就死亡）：自愈收编盖不到
    // ——直接钉 relocate 清场清走残留、再归位新下载的「重下载自愈」面
    const residual = join(
      installDir,
      `chromium-${REVISION}`,
      'resources',
      'placeholder',
    );
    mkdirSync(dirname(residual), { recursive: true });
    writeFileSync(residual, 'half-installed');
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const unzipImpl = jest.fn(async () => {
      plantCftExecutable('win64', 'chrome.exe');
    });

    const result = await resolveWith({
      platform: 'win32',
      fetchImpl,
      unzipImpl,
    });

    expect(result.source).toBe('downloaded');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(existsSync(markerPath())).toBe(true);
    // 清残留：归位前 rm force 清场，旧 chromium-<rev>/ 内残留不复存在
    expect(existsSync(residual)).toBe(false);
    expect(
      existsSync(join(installDir, `chromium-${REVISION}`, 'chrome.exe')),
    ).toBe(true);
  });
});

/** 造齐该平台可执行文件的伴随文件（spec PD2-1）：win / linux 在同目录，mac 在
 *  上两级（.app/Contents）下的 Frameworks/ 里造一个 .framework 目录 */
function plantCompanions(exe: string, platform: NodeJS.Platform): void {
  if (platform === 'darwin') {
    const contents = dirname(dirname(exe));
    mkdirSync(join(contents, 'Frameworks', 'Chromium Framework.framework'), {
      recursive: true,
    });
    return;
  }
  const names =
    platform === 'win32'
      ? ['chrome.dll', 'chrome_elf.dll', 'icudtl.dat']
      : ['icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin'];
  for (const name of names) {
    writeFileSync(join(dirname(exe), name), 'fake-companion');
  }
}

/** 命中闸时抛的错误：带 code——伴随文件检查按错误码分流（ENOENT 才算缺） */
function epermError(): Error {
  return Object.assign(new Error('EPERM mock'), { code: 'EPERM' });
}

/** 带 EPERM 闸的 stat：路径以 suffix 结尾即以 EPERM 拒绝，其余调用走真实现
 *  （jest.spyOn(fsPromises, 'stat') 的替身——ts-jest CommonJS 下生产代码经
 *  同一模块对象取 stat，spyOn 生效）。须在 spyOn **之前**调用：它记下的真
 *  实现取自 spyOn 前的 fsPromises.stat，否则透传分支会递归回 spy 自身。
 *  真实现不用 .bind 取——重载函数经 bind 会被推成 any（这些函数不依赖 this） */
function statDenying(suffix: string): typeof fsPromises.stat {
  const real: typeof fsPromises.stat = fsPromises.stat;
  return ((...args: Parameters<typeof fsPromises.stat>) =>
    String(args[0]).endsWith(suffix)
      ? Promise.reject(epermError())
      : real(...args)) as typeof fsPromises.stat;
}

/** 同上，readdir 按整段路径命中 */
function readdirDenying(target: string): typeof fsPromises.readdir {
  const real: typeof fsPromises.readdir = fsPromises.readdir;
  return ((...args: Parameters<typeof fsPromises.readdir>) =>
    String(args[0]) === target
      ? Promise.reject(epermError())
      : real(...args)) as typeof fsPromises.readdir;
}

describe('伴随文件校验（P2-4：半截缓存不再冒充 cached）', () => {
  const WIN_EXE = ['chrome-win64', 'chrome.exe'];
  const badWinInstall = () => {
    plantInstallationMarker();
    return plantExecutable(...WIN_EXE);
  };
  /** 假解压：产 CFT 顶层 win64 布局（`full` 时连伴随文件一起产） */
  const fakeWinUnzip = (full: boolean) =>
    jest.fn(async () => {
      const exe = plantCftExecutable('win64', 'chrome.exe');
      if (full) plantCompanions(exe, 'win32');
    });

  it('win：标记与 chrome.exe 都在但缺伴随文件 → 不判 cached，坏目录移除后重下', async () => {
    badWinInstall();
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const result = await resolveWith({
      platform: 'win32',
      fetchImpl,
      unzipImpl: fakeWinUnzip(true),
    });
    expect(result.source).toBe('downloaded');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('win：下载失败也不留半截目录——判坏的目录在下载前就移除', async () => {
    badWinInstall();
    const fetchImpl = jest.fn(async () => {
      throw new Error('网络不通');
    });
    const result = await resolveWith({ platform: 'win32', fetchImpl });
    expect(result).toEqual({
      executablePath: null,
      channel: 'msedge',
      source: 'channel',
    });
    expect(existsSync(join(installDir, `chromium-${REVISION}`))).toBe(false);
  });

  it('win：无标记的半截残留（有 chrome.exe、缺伴随文件）→ 不收编，重下', async () => {
    plantExecutable(...WIN_EXE);
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const unzipImpl = jest.fn(async () => {
      // 解压开始前，半截目录已经不在了
      expect(existsSync(join(installDir, `chromium-${REVISION}`))).toBe(false);
      plantCftExecutable('win64', 'chrome.exe');
      plantCftExecutable('win64', 'chrome.dll');
      plantCftExecutable('win64', 'chrome_elf.dll');
      plantCftExecutable('win64', 'icudtl.dat');
    });
    const result = await resolveWith({
      platform: 'win32',
      fetchImpl,
      unzipImpl,
    });
    expect(result.source).toBe('downloaded');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('win：标记与伴随文件齐全 → 照旧 cached（零下载）', async () => {
    plantInstallationMarker();
    const exe = plantExecutable(...WIN_EXE);
    plantCompanions(exe, 'win32');
    const fetchImpl = jest.fn(async () => {
      throw new Error('cached 命中不应下载');
    });
    const result = await resolveWith({ platform: 'win32', fetchImpl });
    expect(result).toEqual({
      executablePath: exe,
      channel: null,
      source: 'cached',
    });
    // 整批终审修复 B2（存量安装零迁移）：这里的标记是旧版空文件——按
    // absentAtInstall: [] 读即可信，命中 cached 时不被改写成 JSON
    expect(readFileSync(markerPath(), 'utf8')).toBe('');
  });

  it('linux：缺伴随文件 → 不判 cached，重下', async () => {
    plantInstallationMarker();
    plantExecutable('chrome-linux64', 'chrome');
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const result = await withArch('x64', () =>
      resolveWith({
        platform: 'linux',
        fetchImpl,
        unzipImpl: jest.fn(async () => {
          plantCftExecutable('linux64', 'chrome');
        }),
      }),
    );
    expect(result.source).toBe('downloaded');
  });

  it('mac：缺 Contents/Frameworks → 不判 cached，重下', async () => {
    plantInstallationMarker();
    plantExecutable(
      'Google Chrome for Testing.app',
      'Contents',
      'MacOS',
      'Google Chrome for Testing',
    );
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const result = await withArch('x64', () =>
      resolveWith({
        platform: 'darwin',
        fetchImpl,
        unzipImpl: jest.fn(async () => {
          plantCftExecutable(
            'mac-x64',
            'Google Chrome for Testing.app',
            'Contents',
            'MacOS',
            'Google Chrome for Testing',
          );
        }),
      }),
    );
    expect(result.source).toBe('downloaded');
  });

  it('新解压出来的目录本来就缺的伴随文件记进标记——第二次 resolve 不再下载', async () => {
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const unzipImpl = fakeWinUnzip(false);
    expect(
      (await resolveWith({ platform: 'win32', fetchImpl, unzipImpl })).source,
    ).toBe('downloaded');
    expect(JSON.parse(readFileSync(markerPath(), 'utf8'))).toEqual({
      absentAtInstall: ['chrome.dll', 'chrome_elf.dll', 'icudtl.dat'],
    });

    const again = await resolveWith({
      platform: 'win32',
      fetchImpl,
      unzipImpl,
    });
    expect(again.source).toBe('cached');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('linux：新解压出来的目录本来就缺的伴随文件记进标记——第二次 resolve 不再下载', async () => {
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const unzipImpl = jest.fn(async () => {
      plantCftExecutable('linux64', 'chrome');
    });
    const first = await withArch('x64', () =>
      resolveWith({ platform: 'linux', fetchImpl, unzipImpl }),
    );
    expect(first.source).toBe('downloaded');
    expect(JSON.parse(readFileSync(markerPath(), 'utf8'))).toEqual({
      absentAtInstall: [
        'icudtl.dat',
        'snapshot_blob.bin',
        'v8_context_snapshot.bin',
      ],
    });

    const again = await withArch('x64', () =>
      resolveWith({ platform: 'linux', fetchImpl, unzipImpl }),
    );
    expect(again.source).toBe('cached');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('mac：新解压出来的目录本来就缺 Frameworks → 固定标签记进标记——第二次 resolve 不再下载', async () => {
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const unzipImpl = jest.fn(async () => {
      plantCftExecutable(
        'mac-x64',
        'Google Chrome for Testing.app',
        'Contents',
        'MacOS',
        'Google Chrome for Testing',
      );
    });
    const first = await withArch('x64', () =>
      resolveWith({ platform: 'darwin', fetchImpl, unzipImpl }),
    );
    expect(first.source).toBe('downloaded');
    // darwin 的伴随文件走 missingFrameworks 的固定标签——要在标记里原样往返
    expect(JSON.parse(readFileSync(markerPath(), 'utf8'))).toEqual({
      absentAtInstall: ['Frameworks/*.framework'],
    });

    const again = await withArch('x64', () =>
      resolveWith({ platform: 'darwin', fetchImpl, unzipImpl }),
    );
    expect(again.source).toBe('cached');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('装好之后才丢的伴随文件（标记里没记）→ 判坏、重下', async () => {
    plantInstallationMarker();
    const exe = plantExecutable(...WIN_EXE);
    plantCompanions(exe, 'win32');
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const unzipImpl = fakeWinUnzip(true);
    expect(
      (await resolveWith({ platform: 'win32', fetchImpl, unzipImpl })).source,
    ).toBe('cached');

    rmSync(join(dirname(exe), 'chrome.dll'));
    const healed = await resolveWith({
      platform: 'win32',
      fetchImpl,
      unzipImpl,
    });
    expect(healed.source).toBe('downloaded');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  /** 写任意内容的标记文件（带内容的标记与坏形状标记共用） */
  const plantRawMarker = (text: string) => {
    mkdirSync(dirname(markerPath()), { recursive: true });
    writeFileSync(markerPath(), text);
  };
  /** 造带内容的标记（absentAtInstall = 装好那一刻就缺的伴随文件） */
  const plantMarker = (absentAtInstall: string[]) => {
    plantRawMarker(JSON.stringify({ absentAtInstall }));
  };
  const CHANNEL_RESULT = {
    executablePath: null,
    channel: 'msedge',
    source: 'channel',
  } as const;

  /** 读不出 JSON / 形状不对的标记文本（PD2-2：一律按 absentAtInstall: [] 读） */
  const MALFORMED_MARKERS = [
    { name: '截断的 JSON', text: '{"absentAtInstall":["chrome' },
    { name: '字段不是字符串数组', text: '{"absentAtInstall":"chrome.dll"}' },
  ];

  it.each(MALFORMED_MARKERS)(
    'win：标记是 $name → 按 absentAtInstall: [] 读：伴随文件齐全时 cached，标记原样不动',
    async ({ text }) => {
      plantRawMarker(text);
      const exe = plantExecutable(...WIN_EXE);
      plantCompanions(exe, 'win32');
      const fetchImpl = jest.fn(async () => {
        throw new Error('cached 命中不应下载');
      });
      const result = await resolveWith({ platform: 'win32', fetchImpl });
      expect(result.source).toBe('cached');
      expect(fetchImpl).not.toHaveBeenCalled();
      // 是按「带空清单的标记」读、不是按「无标记」——后者会走自愈收编把标记
      // 改写成 JSON
      expect(readFileSync(markerPath(), 'utf8')).toBe(text);
    },
  );

  it.each(MALFORMED_MARKERS)(
    'win：标记是 $name → 按 absentAtInstall: [] 读：缺伴随文件即判坏（没有任何豁免）、移除后重下，新标记是空清单',
    async ({ text }) => {
      plantRawMarker(text);
      plantExecutable(...WIN_EXE);
      const fetchImpl = jest.fn(async () => {
        // 下载发起前，判坏的目录（连同那份坏标记）已经移除
        expect(existsSync(join(installDir, `chromium-${REVISION}`))).toBe(
          false,
        );
        return new ArrayBuffer(8);
      });
      const result = await resolveWith({
        platform: 'win32',
        fetchImpl,
        unzipImpl: fakeWinUnzip(true),
      });
      expect(result.source).toBe('downloaded');
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(JSON.parse(readFileSync(markerPath(), 'utf8'))).toEqual({
        absentAtInstall: [],
      });
    },
  );

  it('win：判坏的目录移除失败（D-4）→ 降级 channel 不抛错，坏目录原样留着、不下载', async () => {
    const exe = badWinInstall();
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const rmSpy = jest
      .spyOn(fsPromises, 'rm')
      .mockRejectedValue(new Error('EPERM mock'));
    try {
      const result = await resolveWith({ platform: 'win32', fetchImpl });
      expect(result).toEqual(CHANNEL_RESULT);
    } finally {
      rmSpy.mockRestore();
    }
    // 移除失败不算成功：目录、可执行与标记都原样在
    expect(existsSync(exe)).toBe(true);
    expect(existsSync(markerPath())).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('有标记、缺的伴随文件都在 absentAtInstall 里（非空标记）→ cached；再有清单外的缺失 → 判坏、重下一次', async () => {
    plantMarker(['chrome.dll']);
    const exe = plantExecutable(...WIN_EXE);
    // 装好时就缺 chrome.dll（记在标记里）；此刻另两个伴随文件在
    for (const name of ['chrome_elf.dll', 'icudtl.dat']) {
      writeFileSync(join(dirname(exe), name), 'fake-companion');
    }
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const unzipImpl = fakeWinUnzip(true);
    const kept = await resolveWith({ platform: 'win32', fetchImpl, unzipImpl });
    expect(kept.source).toBe('cached');
    expect(fetchImpl).not.toHaveBeenCalled();

    // 清单外的 chrome_elf.dll 也丢了：缺的里面有标记没记的 → 判坏、重下一次
    rmSync(join(dirname(exe), 'chrome_elf.dll'));
    const healed = await resolveWith({
      platform: 'win32',
      fetchImpl,
      unzipImpl,
    });
    expect(healed.source).toBe('downloaded');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('win：伴随文件的 stat 以 EPERM 拒绝（如杀软正在扫描）→ 不把好目录当坏的删：降级 channel、目录原样在、不下载', async () => {
    plantInstallationMarker();
    const exe = plantExecutable(...WIN_EXE);
    plantCompanions(exe, 'win32');
    const chromeDll = join(dirname(exe), 'chrome.dll');
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    // 先造替身（取真实现）再 spy——次序反了透传分支会递归回 spy 自身
    const denyStat = statDenying('chrome.dll');
    const statSpy = jest.spyOn(fsPromises, 'stat').mockImplementation(denyStat);
    try {
      const result = await resolveWith({ platform: 'win32', fetchImpl });
      expect(result).toEqual(CHANNEL_RESULT);
      // 闸确实命中在伴随文件上（解析器读 chrome.dll 走的就是这个 stat）
      expect(statSpy).toHaveBeenCalledWith(chromeDll);
    } finally {
      statSpy.mockRestore();
    }
    expect(existsSync(chromeDll)).toBe(true);
    expect(existsSync(exe)).toBe(true);
    expect(existsSync(markerPath())).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('mac：Frameworks 目录的 readdir 以 EPERM 拒绝 → 同上：降级 channel、目录原样在、不下载', async () => {
    plantInstallationMarker();
    const exe = plantExecutable(
      'Google Chrome for Testing.app',
      'Contents',
      'MacOS',
      'Google Chrome for Testing',
    );
    plantCompanions(exe, 'darwin');
    const contents = dirname(dirname(exe));
    const fetchImpl = jest.fn(async () => new ArrayBuffer(8));
    const denyReaddir = readdirDenying(join(contents, 'Frameworks'));
    const readdirSpy = jest
      .spyOn(fsPromises, 'readdir')
      .mockImplementation(denyReaddir);
    try {
      const result = await resolveWith({ platform: 'darwin', fetchImpl });
      expect(result).toEqual(CHANNEL_RESULT);
      // 闸确实命中在伴随目录上（只有伴随文件检查会不带选项地读它）
      expect(readdirSpy).toHaveBeenCalledWith(join(contents, 'Frameworks'));
    } finally {
      readdirSpy.mockRestore();
    }
    expect(existsSync(exe)).toBe(true);
    expect(
      existsSync(join(contents, 'Frameworks', 'Chromium Framework.framework')),
    ).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
