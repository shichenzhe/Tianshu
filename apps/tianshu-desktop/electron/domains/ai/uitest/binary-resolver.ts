/**
 * UI 测试（uitest）chromium 二进制解析（T6，spec §4）：按注入的
 * playwright-core browsers.json chromium revision + browserVersion 判定
 * 本地已装（installDir/chromium-<rev>/ 下有 INSTALLATION_COMPLETE 标记且
 * 递归找到可执行文件——标记防半截解压残留被当 cached，playwright 官方
 * 注册表先例）→ 未装则从 CDN（Chrome for Testing 官方路径，单 URL 无
 * 镜像——dbazure 不镜像 cft）下载 zip 解压到 installDir 归位
 * （chrome-<cftPlatform>/ rename 为 chromium-<revision>/，官方 Install
 * location 布局对齐）再找 → 任一步失败降级系统 Edge（channel）。纯逻辑
 * 零 electron（skill-installer 先例：node fs + adm-zip 直接引），fetch/
 * exists/unzip 经 deps 注入可测；browsers.json 由调用方（T9 薄壳）读取
 * 后仅传 {revision, browserVersion}——本模块不读文件不锁版本。
 * 降级是结果而非异常：source 供上层提示首启下载失败原因的展示口径。
 */
import AdmZip from "adm-zip";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export interface BinaryResolution {
  executablePath: string | null;
  channel: "msedge" | null;
  source: "cached" | "downloaded" | "channel";
}

/** CDN（Playwright 官方）Chrome for Testing 构建包地址前缀：单 URL 无
 * 镜像行——dbazure 镜像不镜像 cft 路径（HEAD 探测 400），官方 dry-run
 * 实证唯此一路（307 → googleapis，fetch 默认 follow 即可） */
const CDN_BASE = "https://cdn.playwright.dev/builds/cft";

/** 安装完成标记文件名（playwright 官方注册表先例）：解压完整且可执行
 * 校验通过后才写入；cached 判定必须标记与可执行同时存在——解压中途
 * 死亡（磁盘满/进程被杀）的残留目录无标记，下次 resolve 重下载自愈 */
const INSTALLATION_COMPLETE = "INSTALLATION_COMPLETE";

/** 可执行文件名优先序（win → linux → mac 三布局全覆盖） */
const EXECUTABLE_NAMES: readonly string[] = [
  "chrome.exe",
  "chrome",
  "Chromium",
  "chromium",
];

/** 下载/解压/复找任一环失败的统一降级结果（系统 Edge channel） */
const CHANNEL_FALLBACK: BinaryResolution = {
  executablePath: null,
  channel: "msedge",
  source: "channel",
};

export async function resolveChromiumBinary(deps: {
  browsersJson: { revision: string; browserVersion: string };
  platform: NodeJS.Platform;
  installDir: string;
  fetchImpl: (url: string) => Promise<ArrayBuffer>;
  existsImpl: (p: string) => Promise<boolean>;
  unzipImpl?: (zip: ArrayBuffer, dir: string) => Promise<void>;
}): Promise<BinaryResolution> {
  const { revision, browserVersion } = deps.browsersJson;
  const installSubdir = path.join(deps.installDir, `chromium-${revision}`);

  // cached 判定先看标记（真实 fs，与递归扫描同源）：无标记即半截残留，
  // 直接走重下载路径，不把残留可执行当已装
  if (await installationComplete(installSubdir)) {
    const cached = await findExecutable(installSubdir, deps.existsImpl);
    if (cached) {
      return { executablePath: cached, channel: null, source: "cached" };
    }
  }

  try {
    const zip = await deps.fetchImpl(
      chromiumDownloadUrl(browserVersion, deps.platform),
    );
    const unzip = deps.unzipImpl ?? unzipWithAdmZip;
    await unzip(zip, deps.installDir);
    // CFT zip 顶层 chrome-<cftPlatform>/ 归位为 chromium-<revision>/
    // （官方 Install location 布局——查找与标记语义仍锚旧目录名，零改动）
    await relocateCftTopLevel(
      deps.installDir,
      cftPlatformName(deps.platform),
      revision,
    );
    const executablePath = await findExecutable(installSubdir, deps.existsImpl);
    if (!executablePath) return CHANNEL_FALLBACK;
    // 可执行校验通过后才写标记（写在前面会把校验失败的坏目录变 cached）
    await writeFile(path.join(installSubdir, INSTALLATION_COMPLETE), "");
    return { executablePath, channel: null, source: "downloaded" };
  } catch {
    return CHANNEL_FALLBACK;
  }
}

/** 安装完成标记是否存在（普通文件；目录缺失/不可读按无标记计） */
async function installationComplete(installSubdir: string): Promise<boolean> {
  return stat(path.join(installSubdir, INSTALLATION_COMPLETE))
    .then((s) => s.isFile())
    .catch(() => false);
}

/** 平台 → CFT 构建平台段（playwright-core 1.65.1 注册表 DOWNLOAD_PATHS/
 * EXECUTABLE_PATHS 实况核对）：win-x64→win64 / darwin（arm64→mac-arm64、
 * 其他→mac-x64）/ linux 家族（arm64→linux-arm64、其他→linux64）；arch
 * 只在 darwin/linux 分叉，读 process.arch——CFT 命名非旧 builds 布局的
 * mac/linux，勿回退旧名 */
function cftPlatformName(platform: NodeJS.Platform): string {
  if (platform === "win32") return "win64";
  if (platform === "darwin") {
    return process.arch === "arm64" ? "mac-arm64" : "mac-x64";
  }
  return process.arch === "arm64" ? "linux-arm64" : "linux64";
}

function chromiumDownloadUrl(
  browserVersion: string,
  platform: NodeJS.Platform,
): string {
  const cft = cftPlatformName(platform);
  return `${CDN_BASE}/${browserVersion}/${cft}/chrome-${cft}.zip`;
}

/**
 * CFT zip 顶层 chrome-<cftPlatform>/ 归位为 chromium-<revision>/（rename
 * 移动非复制，归位后旧顶层不复存在）。目标目录先清场（rm force：无标记
 * 的半截残留才会走到下载路径——保 INSTALLATION_COMPLETE「重下载自愈」
 * 语义，rename 在 Windows 下目标已存在即失败）；清场/改名任一失败抛错
 * 走 resolveChromiumBinary 既有 catch 降级 Edge——不引入新错误面。
 */
async function relocateCftTopLevel(
  installDir: string,
  cft: string,
  revision: string,
): Promise<void> {
  const to = path.join(installDir, `chromium-${revision}`);
  await rm(to, { recursive: true, force: true });
  await rename(path.join(installDir, `chrome-${cft}`), to);
}

/**
 * 目录下递归收集可执行候选（名字精确匹配 EXECUTABLE_NAMES，仅普通文件；
 * 目录缺失/不可读按无候选计），按文件名优先序、同级路径字典序保确定性；
 * 候选还需 existsImpl 认可（fs 注入闸——扫描见名与实际可用解耦，测试 seam）。
 */
async function findExecutable(
  dir: string,
  existsImpl: (p: string) => Promise<boolean>,
): Promise<string | null> {
  const candidates = await collectExecutableCandidates(dir);
  for (const candidate of candidates) {
    if (await existsImpl(candidate)) return candidate;
  }
  return null;
}

async function collectExecutableCandidates(dir: string): Promise<string[]> {
  const targets = new Set<string>(EXECUTABLE_NAMES);
  const hits: string[] = [];
  const queue = [dir];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const entries = await readdir(current, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile() && targets.has(entry.name)) hits.push(full);
    }
  }
  const priority = (p: string): number =>
    EXECUTABLE_NAMES.indexOf(path.basename(p));
  return hits.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
}

/** 缺省解压：adm-zip 全量解压到 installDir（CFT zip 顶层自带
 * chrome-<cftPlatform>/ 目录，归位由 relocateCftTopLevel 落
 * chromium-<rev>/），overwrite=true 让重下载覆盖半截残留里的同名旧文件——
 * 残留识别本身靠 INSTALLATION_COMPLETE 标记（无标记即走重下载），
 * overwrite 不承担该职责；目录先递归建齐 */
async function unzipWithAdmZip(zip: ArrayBuffer, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await new AdmZip(Buffer.from(zip)).extractAllToAsync(dir, true);
}
