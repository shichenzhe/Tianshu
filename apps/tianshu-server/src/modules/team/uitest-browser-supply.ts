/**
 * uitest 四期三线 server 浏览器供给（spec 2026-11-29 §2/R86，Task 2）：
 * `UITEST_BROWSER_PATH` env 命中直用（Docker 内置 chromium——生产
 * Docker-only 面，Playwright 官方基座镜像随镜像内置）> dev 态解析链
 * （cached→downloaded→系统浏览器降级——desktop
 * `electron/domains/ai/uitest/binary-resolver.ts` 零 electron 纯 node
 * **直摘**，resolveChromiumBinary 逐行同源，降级是结果而非异常）。
 * 解析链语义（批 8 双端同源恢复，对齐 desktop 2026-12-07 三修）：有
 * INSTALLATION_COMPLETE 标记且可执行齐全直用；无标记但可执行齐全自愈
 * 收编（补执行位+补标记，零下载）；未装下载归位后恢复执行权限位再找。
 * 降级链装在数据根 `uitest/browser/` 子树（runs/baselines 同根）；
 * browsers.json 的 chromium revision+browserVersion 经 require.resolve
 * （"playwright-core/package.json" 的 dirname 拼取——desktop
 * readChromiumRevision 同构，exports map 不含该子路径）。
 * fetchImpl/existsImpl/readRevision 注入面保测试不起真下载；模块零
 * Nest 依赖（纯 node），executor 经 deps.resolveBinary 注入本入口。
 */
import AdmZip from 'adm-zip';
import { existsSync, readFileSync } from 'node:fs';
import {
  chmod,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

/** 供给解析结果（env 命中带路径；降级链三档同 desktop BinaryResolution，
 *  source 扩 'env' 档） */
export interface BrowserResolution {
  executablePath: string | null;
  channel: 'msedge' | null;
  source: 'env' | 'cached' | 'downloaded' | 'channel';
}

/** launch 闭包选项（executablePath/channel 二选一 + 登录态；storageState
 *  为 vault 解封的 JSON 明文串——只在内存流转，明文不出进程 R91）；
 *  recordHarPath（工程版批 2 EN8）= HAR 录制落盘路径——defaultLaunch 转
 *  playwright newContext recordHar.path（context close 落盘语义） */
export interface BrowserLaunchOptions {
  executablePath?: string;
  channel?: string;
  storageState?: string;
  recordHarPath?: string;
}

/** CDN（Playwright 官方）Chrome for Testing 构建包地址前缀：单 URL 无
 *  镜像行——dbazure 镜像不镜像 cft 路径（HEAD 探测 400），官方 dry-run
 *  实证唯此一路（307 → googleapis，fetch 默认 follow 即可） */
const CDN_BASE = 'https://cdn.playwright.dev/builds/cft';

/** 安装完成标记文件名（playwright 官方注册表先例）：解压完整且可执行
 *  校验+权限恢复通过后才写入；解压中途死亡（磁盘满/进程被杀）的残留
 *  目录无标记——可执行仍在则自愈收编（补标记），可执行缺失才重下载 */
const INSTALLATION_COMPLETE = 'INSTALLATION_COMPLETE';

/** 可执行文件名优先序（win → linux → mac 三布局全覆盖）。mac CFT 真名
 * 「Google Chrome for Testing」垫底（2026-12-07 事故批 2：mac 上 CFT 下
 * 载归位后主二进制即此名，旧 builds 布局才是 Chromium——漏列致
 * findExecutable 永不命中、cached 永 miss、每次重放 120s 下载超时后才降
 * 级 Edge）；collectExecutableCandidates 按文件名等值匹配，.app 目录名
 * 与 Helper 后缀名均不会误命中 */
const EXECUTABLE_NAMES: readonly string[] = [
  'chrome.exe',
  'chrome',
  'Chromium',
  'chromium',
  'Google Chrome for Testing',
];

/** 下载/解压/复找任一环失败的统一降级结果（系统 Edge channel） */
const CHANNEL_FALLBACK: BrowserResolution = {
  executablePath: null,
  channel: 'msedge',
  source: 'channel',
};

/**
 * chromium 二进制解析（desktop binary-resolver.ts 直摘——零 electron
 * 纯 node：node fs + adm-zip 直接引；browsers.json 由调用方读取后仅传
 * {revision, browserVersion}，本模块不读文件不锁版本）：
 * 按注入的 playwright-core browsers.json chromium revision 判定本地已装
 * （installDir/chromium-<rev>/ 下递归找到可执行文件——有
 * INSTALLATION_COMPLETE 标记直用，无标记但可执行齐全则自愈收编：
 * 补执行位+补标记，playwright 官方注册表标记先例）→ 未装则从 CDN
 * 下载 zip 解压到 installDir 归位（chrome-<cftPlatform>/ rename 为
 * chromium-<revision>/，官方 Install location 布局对齐）+ 恢复执行
 * 权限位再找 → 任一步失败降级系统 Edge（channel）。
 */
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
}): Promise<BrowserResolution> {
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
    return { executablePath: cached, channel: null, source: 'cached' };
  }

  try {
    if (cached) {
      // 自愈收编（不下载）：补执行位 + 补标记，返回 cached；任一失败按
      // 坏目录降级 channel（标记不落盘，防半自愈状态冒充 cached）
      await ensureExecutableBits(installSubdir, deps.platform);
      await writeFile(path.join(installSubdir, INSTALLATION_COMPLETE), '');
      return { executablePath: cached, channel: null, source: 'cached' };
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
    await writeFile(path.join(installSubdir, INSTALLATION_COMPLETE), '');
    return { executablePath, channel: null, source: 'downloaded' };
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
 *  EXECUTABLE_PATHS 实况核对）：win-x64→win64 / darwin（arm64→mac-arm64、
 *  其他→mac-x64）/ linux 家族（arm64→linux-arm64、其他→linux64）；arch
 *  只在 darwin/linux 分叉，读 process.arch——CFT 命名非旧 builds 布局的
 *  mac/linux，勿回退旧名 */
function cftPlatformName(platform: NodeJS.Platform): string {
  if (platform === 'win32') return 'win64';
  if (platform === 'darwin') {
    return process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  }
  return process.arch === 'arm64' ? 'linux-arm64' : 'linux64';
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
 *  chrome-<cftPlatform>/ 目录，归位由 relocateCftTopLevel 落
 *  chromium-<rev>/），overwrite=true 让重下载覆盖无可执行半截残留里的
 *  同名旧文件——残留识别靠可执行文件在否（无标记但可执行在会被自愈
 *  收编，不走重下载），overwrite 不承担该职责；目录先递归建齐 */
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
  if (platform === 'win32') return;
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
          full.split(path.sep).includes('MacOS'))
      ) {
        await chmod(full, 0o755);
      }
    }
  }
}

// —— server 供给入口（env 命中 > dev 解析链） ——

/** playwright-core browsers.json 的 chromium 条目（desktop
 *  readChromiumRevision 同构——exports map 不含 browsers.json 子路径，
 *  直接 resolve 子路径会失败，故先 resolve package.json 再拼同名文件；
 *  revision 定安装目录名 + browserVersion 定 CFT 下载 URL） */
export function readChromiumRevision(): {
  revision: string;
  browserVersion: string;
} {
  const dir = path.dirname(require.resolve('playwright-core/package.json'));
  const browsers = JSON.parse(
    readFileSync(path.join(dir, 'browsers.json'), 'utf8'),
  ) as {
    browsers: Array<{ name: string; revision: string; browserVersion: string }>;
  };
  const entry = browsers.browsers.find((b) => b.name === 'chromium');
  if (!entry) {
    throw new Error('playwright-core browsers.json 缺 chromium 条目');
  }
  return { revision: entry.revision, browserVersion: entry.browserVersion };
}

/** 供给解析入参（dataRoot 必带；测试 seam 可注入 revision 读取与下载） */
export interface BrowserSupplyOptions {
  /** server 数据根（tianshuDataRoot 单源）——降级链安装根派生锚 */
  dataRoot: string;
  /** 安装根覆写（缺省 <dataRoot>/uitest/browser） */
  installDir?: string;
  /** revision+browserVersion 读取覆写（缺省 playwright-core browsers.json） */
  readRevision?: () => { revision: string; browserVersion: string };
  fetchImpl?: (url: string) => Promise<ArrayBuffer>;
  existsImpl?: (p: string) => Promise<boolean>;
  /** 下载超时兜底毫秒数（透传 resolveChromiumBinary；executor 装配
   *  120_000 对齐 desktop uitest-ipc.ts 先例） */
  downloadTimeoutMs?: number;
}

/**
 * 浏览器供给主入口：`UITEST_BROWSER_PATH` 非空即直用（显式运维覆写——
 * Docker 内置 chromium；路径配置错在 launch 处显式失败可诊断，不静默
 * 回落下载）；未设走 dev 态解析链（cached→downloaded→系统 Edge）。
 * 每次执行调用一次（cached 档命中为纯 fs 快路径，不缓存实例）。
 */
export async function resolveBrowserSupply(
  opts: BrowserSupplyOptions,
): Promise<BrowserResolution> {
  const envPath = process.env.UITEST_BROWSER_PATH;
  if (envPath) {
    return { executablePath: envPath, channel: null, source: 'env' };
  }
  return resolveChromiumBinary({
    browsersJson: opts.readRevision
      ? opts.readRevision()
      : readChromiumRevision(),
    platform: process.platform,
    installDir:
      opts.installDir ?? path.join(opts.dataRoot, 'uitest', 'browser'),
    fetchImpl: opts.fetchImpl ?? defaultFetch,
    existsImpl: opts.existsImpl ?? ((p) => Promise.resolve(existsSync(p))),
    downloadTimeoutMs: opts.downloadTimeoutMs,
  });
}

/** 缺省 CDN 下载（非 2xx 抛错——降级链 catch 收口为 channel 档） */
async function defaultFetch(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`chromium 下载失败 HTTP ${res.status}`);
  }
  return res.arrayBuffer();
}
