/**
 * UI 测试（uitest）chromium 二进制解析（T6，spec §4）：按注入的
 * playwright-core browsers.json chromium revision + browserVersion 判定
 * 本地已装（installDir/chromium-<rev>/ 下递归找到可执行文件——有
 * INSTALLATION_COMPLETE 标记直用，无标记但可执行齐全则自愈收编：
 * 补执行位+补标记，playwright 官方注册表标记先例）→ 未装则从 CDN
 * （Chrome for Testing 官方路径，单 URL 无镜像——dbazure 不镜像 cft）
 * 下载 zip 解压到 installDir 归位（chrome-<cftPlatform>/ rename 为
 * chromium-<revision>/，官方 Install location 布局对齐）+ 恢复执行
 * 权限位再找 → 任一步失败降级系统 Edge（channel）。纯逻辑零 electron
 * （skill-installer 先例：node fs + adm-zip 直接引），fetch/exists/unzip
 * 经 deps 注入可测；browsers.json 由调用方（T9 薄壳）读取后仅传
 * {revision, browserVersion}——本模块不读文件不锁版本。
 * 降级是结果而非异常：source 供上层提示首启下载失败原因的展示口径。
 */
import AdmZip from "adm-zip";
import {
  chmod,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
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
 * 校验+权限恢复通过后才写入；解压中途死亡（磁盘满/进程被杀）的残留
 * 目录无标记——可执行仍在则自愈收编（补标记），可执行缺失才重下载 */
const INSTALLATION_COMPLETE = "INSTALLATION_COMPLETE";

/** 可执行文件名优先序（win → linux → mac 三布局全覆盖）。mac CFT 真名
 * 「Google Chrome for Testing」垫底（2026-12-07 事故批 2：mac 上 CFT 下
 * 载归位后主二进制即此名，旧 builds 布局才是 Chromium——漏列致
 * findExecutable 永不命中、cached 永 miss、每次重放 120s 下载超时后才降
 * 级 Edge）；collectExecutableCandidates 按文件名等值匹配，.app 目录名
 * 与 Helper 后缀名均不会误命中 */
const EXECUTABLE_NAMES: readonly string[] = [
  "chrome.exe",
  "chrome",
  "Chromium",
  "chromium",
  "Google Chrome for Testing",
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
  /** 下载超时兜底毫秒数（可选；2026-12-07 事故：网络对 CDN 挂死 +
   *  fetch 无超时 = 重放永久卡死）。超时 throw 进既有 catch 降级 Edge */
  downloadTimeoutMs?: number;
}): Promise<BinaryResolution> {
  const { revision, browserVersion } = deps.browsersJson;
  const installSubdir = path.join(deps.installDir, `chromium-${revision}`);

  // cached 判定（真实 fs，与递归扫描同源）：标记在且可执行齐全 → 直用。
  // 无标记但可执行齐全视为可收编残留——自愈（补权限+补标记）防每次
  // 重放重复下载+挂死（2026-12-07 真实事故：zip 归位后权限位丢失致
  // 校验链断、标记未写，此后每次重放重新连 CDN 下载，网络挂死+无超时
  // =重放永久卡死）；真半截（可执行在但 resources 缺）可能被收编，风
  // 险接受（对照现状每次重下+无超时挂死更糟）
  const hasMarker = await installationComplete(installSubdir);
  const cached = await findExecutable(installSubdir, deps.existsImpl);
  if (cached && hasMarker) {
    return { executablePath: cached, channel: null, source: "cached" };
  }

  try {
    if (cached) {
      // 自愈收编（不下载）：补执行位 + 补标记，返回 cached；任一失败按
      // 坏目录降级 channel（标记不落盘，防半自愈状态冒充 cached）
      await ensureExecutableBits(installSubdir, deps.platform);
      await writeFile(path.join(installSubdir, INSTALLATION_COMPLETE), "");
      return { executablePath: cached, channel: null, source: "cached" };
    }
    const zip = await fetchWithTimeout(
      deps.fetchImpl(chromiumDownloadUrl(browserVersion, deps.platform)),
      deps.downloadTimeoutMs,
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
    // 归位后恢复执行权限位（2026-12-07 真实事故：macOS zip 解压不恢复
    // unix 权限，主二进制与 helpers 均无 x 位 → 校验链断/标记不落 →
    // cached 判定否决重复下载）。失败上抛走既有 catch 降级（不写标记）
    await ensureExecutableBits(installSubdir, deps.platform);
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
 * fetch 包一层超时（2026-12-07 事故：用户网络对 Google CDN 挂死 +
 * fetch 无超时 → 重放永久卡在 launch 前无报错）。超时 throw 进既有
 * catch 降级 CHANNEL_FALLBACK；未配 downloadTimeoutMs 行为不变。挂起
 * 的 fetch 在超时后若异步 reject，先挂 catch 消费防 unhandled
 * rejection（race 结束后无人再监听它）。
 */
async function fetchWithTimeout(
  fetchPromise: Promise<ArrayBuffer>,
  timeoutMs: number | undefined,
): Promise<ArrayBuffer> {
  if (timeoutMs === undefined) return fetchPromise;
  fetchPromise.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`浏览器下载超时(${timeoutMs}ms)`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([fetchPromise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * CFT zip 顶层 chrome-<cftPlatform>/ 归位为 chromium-<revision>/（rename
 * 移动非复制，归位后旧顶层不复存在）。目标目录先清场（rm force：无可
 * 执行的半截残留才会走到下载路径——自愈收编盖不到的「重下载自愈」面，
 * rename 在 Windows 下目标已存在即失败）；清场/改名任一失败抛错走
 * resolveChromiumBinary 既有 catch 降级 Edge——不引入新错误面。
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
 * chromium-<rev>/），overwrite=true 让重下载覆盖无可执行半截残留里的
 * 同名旧文件——残留识别靠可执行文件在否（无标记但可执行在会被自愈
 * 收编，不走重下载），overwrite 不承担该职责；目录先递归建齐 */
async function unzipWithAdmZip(zip: ArrayBuffer, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await new AdmZip(Buffer.from(zip)).extractAllToAsync(dir, true);
}

/**
 * 归位后恢复可执行权限位（2026-12-07 真实事故面：macOS zip 解压不恢复
 * unix 权限位，CFT zip 归位后主二进制与 helpers 均无 x 位）。递归 walk
 * installSubdir，对常规文件中满足任一者 chmod 0o755：
 * - 路径含 MacOS/ 目录段（mac .app 布局：主二进制 +
 *   Contents/Frameworks 下各 Helpers 的 MacOS 二进制——helpers 缺 x 位
 *   会让 chromium 半死，事故中 run 27 的「browser closed」即此类）
 * - 文件名命中 EXECUTABLE_NAMES（linux 布局 chrome-linux64/chrome 等
 *   顶层二进制；mac CFT 主二进制双保险——名集与 MacOS 段两规则皆中）
 * win32 整体跳过（权限位无语义）。chmod 抛错上抛走调用方 catch 降级
 * CHANNEL_FALLBACK——不写标记，防把坏目录变 cached。
 */
async function ensureExecutableBits(
  installSubdir: string,
  platform: NodeJS.Platform,
): Promise<void> {
  if (platform === "win32") return;
  const queue = [installSubdir];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const entries = await readdir(current, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (
        entry.isFile() &&
        (EXECUTABLE_NAMES.includes(entry.name) ||
          full.split(path.sep).includes("MacOS"))
      ) {
        await chmod(full, 0o755);
      }
    }
  }
}
