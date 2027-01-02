// apps/tianshu-server/scripts/smoke-image.mjs
// 镜像启动冒烟（LS 批，台账 P2-20 (b)）：本机没有 docker、CI 没有镜像构建
// 步骤——动过镜像布局（Dockerfile / scripts/build-bundle.mjs / 启动路径上的
// import）之后，用它模拟容器启动路径的前半段：
//   1. 便宜的校验先行（坏 Dockerfile / 根锁 / --block 拼错几秒就红，不用等几分钟
//      的构建）：白名单根、根锁闭包、--block 的名字对放行表；
//   2. npm run build + node scripts/build-bundle.mjs 打出与镜像同款的真 bundle；
//   3. 按 Dockerfile runner 段的层级摆进系统临时目录（app/ = /app：bundle、
//      prisma/、generated/prisma-pg，cwd 也是它；config/ = /config），tsc 产物
//      先读进内存、bundle 摆走后立刻写回 dist/src/——写回失败会点名文件并以
//      非零退出（此时 dist/src/main.js 留着 bundle，跑 npm run build 即恢复）；
//   4. 预载 scripts/smoke-image-hook.cjs 起 bundle：只放行 bundle 白名单
//      （Dockerfile 的 dep('…')）在根锁里的依赖闭包——等价于 runner 段
//      npm ci --omit=dev 的安装集合，其余外部包的解析一律 MODULE_NOT_FOUND；
//   5. 子进程环境是镜像的、不是 shell 的：整族 TIANSHU_* 与整族 NODE_* 都剥掉
//      （shell 里的 TIANSHU_DB_URL / TIANSHU_TEAM_KEY 会带偏模拟或把秘密漏进
//      子进程；NODE_OPTIONS / NODE_DEBUG / NODE_TLS_REJECT_UNAUTHORIZED 同理会
//      改变子进程的启动），再设 NODE_ENV=production（runner 段的 ENV），数据根
//      指进布局——不给令牌，启动路径走到监听安全闸（src/commons/web/listen-host.ts
//      的「安全拒绝启动」）即 PASS；之前任何一处模块解析崩溃都会让进程先退出。
// 没覆盖到的：DB 初始化之后（ensureDatabase 在 listen 之后才跑；无令牌成功
// 路径按 config.yml 的 file: 落 SQLite 引擎，不 require generated/prisma-pg）、
// runner 段 npm ci 与 prisma generate 的产物（这里用的是本机 node_modules 与
// 生成物，经 NODE_PATH 解析）、容器里的浏览器执行——真 docker build 仍要在有
// docker 的机器上做（台账 P2-20 (a)）。另一条边界：原生 import() 的裸说明符
// 不认 NODE_PATH——布局里没有 app/node_modules，监听安全闸之前若有这种 import，
// 模拟里一律失败、与放行表无关（镜像里它经 /app/node_modules 解析得到；今天闸
// 之前没有这种 import，漏向是假红）。
// 用法：npm run smoke:image [-- --skip-build] [--block <包>[,<包>…]]
// 退出码：0 = 启动路径走到监听安全闸；1 = 失败（含 dist 没能还原）；2 = 用法错。
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const REPO_ROOT = path.resolve(SERVER_ROOT, '..', '..');
const DOCKERFILE = path.join(SERVER_ROOT, 'Dockerfile');
const HOOK = path.join(SERVER_ROOT, 'scripts', 'smoke-image-hook.cjs');
const TSC_MAIN = path.join(SERVER_ROOT, 'dist', 'src', 'main.js');
const TSC_MAP = `${TSC_MAIN}.map`;
/** 成功判据：listen-host.ts 在无令牌 + 非 loopback 绑定时的拒绝启动文案 */
const GATE_MARKER = '[安全拒绝启动]';
/** build-bundle.mjs 的 fixSourceMappingUrl 改写后 bundle 末行应恰为这一行 */
const SOURCEMAP_LINE = '//# sourceMappingURL=main.js.map';
const CHILD_TIMEOUT_MS = 90_000;
const MAX_BUFFER = 64 * 1024 * 1024;
const TAIL_LINES = 40;
/** 临时层级删不掉时的重试（Windows 下子进程刚关的日志文件被扫描会 EBUSY 一闪而过） */
const RM_RETRIES = { maxRetries: 3, retryDelay: 100 };
const NOT_COVERED =
  '未覆盖：DB 初始化之后、runner 段 npm ci 与 prisma generate 的产物、容器里的浏览器执行——真 docker build 见台账 P2-20 (a)';
const USAGE = [
  '用法：npm run smoke:image [-- --skip-build] [--block <包>[,<包>…]]',
  '  --skip-build   跳过 npm run build（dist/src/main.js 须已是 tsc 产物）',
  '  --block a,b    额外拦掉这些包（须是 runner 镜像装得到的，否则用法错）——演示镜像里缺它们时的启动结局',
  '退出码：0 = 启动路径走到监听安全闸；1 = 失败；2 = 用法错',
].join('\n');

/** 用法错（退出码 2） */
class UsageError extends Error {}

/** 冒烟失败：output（若有）是子进程的输出，打印时只带末尾几行 */
class SmokeFailure extends Error {
  constructor(message, output = '') {
    super(message);
    this.output = output;
  }
}

const tailOf = (text, lines = TAIL_LINES) =>
  text.trimEnd().split(/\r?\n/).slice(-lines).join('\n');

/** --block 的取值：下一个参数（缺了或又是个选项 → 用法错）；逐个 trim、丢空名
 *  （不 trim 的话 "a, b" 里的 " b" 永远不命中，冒烟假 PASS） */
function blockValueOf(argv, index) {
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new UsageError('--block 后面要跟包名');
  }
  return value
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/** 解析命令行：--skip-build / --block a,b；其它一律用法错 */
function parseArgs(argv) {
  const options = { skipBuild: false, block: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skip-build') {
      options.skipBuild = true;
    } else if (arg === '--block') {
      options.block.push(...blockValueOf(argv, i));
      i += 1;
    } else {
      throw new UsageError(`不认识的参数：${arg}`);
    }
  }
  return options;
}

/** --block 的名字须在放行表里：拼错、或写了闭包之外的包（镜像里本就不装）→
 *  用法错——否则永远拦不到、冒烟假 PASS */
function assertBlocksKnown(block, names) {
  const unknown = block.filter((name) => !names.includes(name));
  if (unknown.length > 0) {
    throw new UsageError(
      `--block 里有 runner 镜像装不到的名字：${unknown.join(', ')}——拼错了，或它不在白名单的依赖闭包里`,
    );
  }
}

/** 子进程命令：非零退出 / 起不来 → 失败，带输出尾部 */
function runChecked(label, command, args = [], options = {}) {
  const result = spawnSync(command, args, {
    cwd: SERVER_ROOT,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    ...options,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.error) {
    throw new SmokeFailure(`${label} 起不来：${result.error.message}`, output);
  }
  if (result.status !== 0) {
    throw new SmokeFailure(
      `${label} 退出码 ${result.status ?? `信号 ${result.signal}`}`,
      output,
    );
  }
}

/** npm run build：Windows 下 npm 是 .cmd，要走 shell——命令行整条交给 shell
 *  （带 args 走 shell 在 Node 24 是 DEP0190）；POSIX 直接起 */
function runNpmBuild() {
  if (process.platform === 'win32') {
    runChecked('npm run build', 'npm run build', [], { shell: true });
    return;
  }
  runChecked('npm run build', 'npm', ['run', 'build']);
}

/** --skip-build 要有现成的 tsc 产物；否则 nest build */
function buildUnlessSkipped(skipBuild) {
  if (skipBuild) {
    if (!existsSync(TSC_MAIN)) {
      throw new SmokeFailure(
        `--skip-build 但 ${TSC_MAIN} 不存在——先跑 npm run build`,
      );
    }
    console.log(
      '[smoke-image] 跳过构建（--skip-build，用现有 dist/src/main.js）',
    );
    return;
  }
  console.log('[smoke-image] 构建 tianshu-server…（nest build，要几分钟）');
  runNpmBuild();
}

/** bundle 白名单根：Dockerfile 那段 node -e 脚本里的 dep('…') 调用
 *  （与 test/declared-imports.spec.ts 的守护同一个正则） */
function whitelistRoots() {
  const roots = [
    ...readFileSync(DOCKERFILE, 'utf8').matchAll(/dep\('([^']+)'\)/g),
  ].map((match) => match[1]);
  if (roots.length === 0) {
    throw new SmokeFailure(
      "Dockerfile 里找不到 dep('…')——白名单写法变了，同步改这里的正则",
    );
  }
  return roots;
}

/** 白名单根在根锁里的依赖闭包（dependencies + optionalDependencies 传递）——
 *  runner 段 npm ci --omit=dev 的安装集合。只认提升位 node_modules/<名> 的条目 */
function closureOf(roots, packages) {
  const names = new Set();
  const missing = new Set();
  const queue = [...roots];
  while (queue.length > 0) {
    const name = queue.shift();
    if (names.has(name) || missing.has(name)) continue;
    const entry = packages[`node_modules/${name}`];
    if (!entry) {
      missing.add(name);
      continue;
    }
    names.add(name);
    queue.push(
      ...Object.keys(entry.dependencies ?? {}),
      ...Object.keys(entry.optionalDependencies ?? {}),
    );
  }
  return { names: [...names].sort(), missing: [...missing] };
}

/** 放行表 = 闭包。根缺在锁里是 Dockerfile 与根锁不一致，传递依赖缺是锁不
 *  完整——两种都算不出闭包，模拟不出结论，直接失败 */
function allowListOf(roots) {
  const lock = JSON.parse(
    readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8'),
  );
  const closure = closureOf(roots, lock.packages);
  const missingRoots = closure.missing.filter((name) => roots.includes(name));
  if (missingRoots.length > 0) {
    throw new SmokeFailure(
      `白名单根在根锁里找不到：${missingRoots.join(', ')}——Dockerfile 的 dep() 与根锁不一致`,
    );
  }
  if (closure.missing.length > 0) {
    throw new SmokeFailure(
      `闭包里的传递依赖在根锁的提升位找不到：${closure.missing.join(', ')}——放行表会缺包`,
    );
  }
  return closure.names;
}

const layoutOf = (root) => ({
  root,
  app: path.join(root, 'app'),
  bundle: path.join(root, 'app', 'dist', 'src', 'main.js'),
  configDir: path.join(root, 'config'),
  data: path.join(root, 'data'),
  allow: path.join(root, 'allow.json'),
});

/** 系统临时目录下的镜像层级（Dockerfile runner 段的同构）：app/ = /app，
 *  config/ = /config，data/ = TIANSHU_DATA_ROOT */
function createLayout() {
  const layout = layoutOf(
    mkdtempSync(path.join(os.tmpdir(), 'tianshu-smoke-image-')),
  );
  for (const dir of [
    path.dirname(layout.bundle),
    layout.configDir,
    layout.data,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  return layout;
}

// 不带进布局的条目：开发库 local.db*（用户数据）与 .env——对齐根 .dockerignore 的
// 两条 glob（任意目录层级下的 local.db* 与 .env；prisma/ 下名为 .env 的文件同样
// 排除）。写行注释：glob 里的星号斜杠会提前收掉块注释
function copiedIntoLayout(source) {
  const name = path.basename(source);
  return name !== '.env' && !name.startsWith('local.db');
}

/** 配置、迁移树、PG 生成物按 Dockerfile 的拷贝位摆好：config.yml 从 src 取
 *  （dist/config/config.yml 是它的 assets 拷贝）；prisma/ 的排除见
 *  copiedIntoLayout；generated/prisma-pg 是 gitignored 生成物，缺席就不摆（脚本
 *  不代跑 prisma:generate:pg）但要打一行说清 */
function populateLayout(layout) {
  copyFileSync(
    path.join(SERVER_ROOT, 'src', 'config', 'config.yml'),
    path.join(layout.configDir, 'config.yml'),
  );
  cpSync(path.join(SERVER_ROOT, 'prisma'), path.join(layout.app, 'prisma'), {
    recursive: true,
    filter: copiedIntoLayout,
  });
  const generated = path.join(SERVER_ROOT, 'src', 'generated', 'prisma-pg');
  if (existsSync(generated)) {
    cpSync(generated, path.join(layout.app, 'generated', 'prisma-pg'), {
      recursive: true,
    });
    return;
  }
  console.log(
    '[smoke-image] 布局里没有 generated/prisma-pg（本机没生成过；无令牌成功路径用不到它）',
  );
}

/** tsc 产物读进内存（map 不在启动路径上，缺了记 null） */
function backupOf(file, optional = false) {
  if (!existsSync(file)) {
    if (optional) return null;
    throw new SmokeFailure(`${file} 不存在——先跑 npm run build`);
  }
  return readFileSync(file);
}

/** 写回备份；备份为 null 表示原先就没有这个文件——bundle 留下的也删掉，
 *  还原成跑之前的样子 */
function restoreTo(file, backup) {
  if (backup === null) {
    rmSync(file, { force: true });
  } else {
    writeFileSync(file, backup);
  }
}

/** 两个 tsc 产物各自 try 着写回：一个失败不挡另一个（杀软锁住刚写的 24MB
 *  文件时，map 的还原照走）。失败的记 { file, reason }，报法由调用方定 */
function restoreDist(backup) {
  const unrestored = [];
  for (const [file, content] of [
    [TSC_MAIN, backup.main],
    [TSC_MAP, backup.map],
  ]) {
    try {
      restoreTo(file, content);
    } catch (error) {
      unrestored.push({ file, reason: error.message });
    }
  }
  return unrestored;
}

const restoreHint = (unrestored) =>
  unrestored
    .map(
      ({ file, reason }) =>
        `dist 没能还原：${file} —— 跑 npm run build（${reason}）`,
    )
    .join('；');

/** 文件末行（去掉尾随空白后的最后一行；只读末 4KB，bundle 有几十 MB） */
function lastLineOf(file) {
  const fd = openSync(file, 'r');
  try {
    const { size } = fstatSync(fd);
    const length = Math.min(size, 4096);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    return buffer.toString('utf8').trimEnd().split(/\r?\n/).pop();
  } finally {
    closeSync(fd);
  }
}

/** 打真 bundle（原位替换 dist/src/main.js）→ 核对末行 → 拷进布局（跨盘
 *  rename 会 EXDEV，所以是拷出去）；返回 bundle 字节数 */
function makeBundleInto(layout) {
  runChecked('node scripts/build-bundle.mjs', process.execPath, [
    'scripts/build-bundle.mjs',
  ]);
  const lastLine = lastLineOf(TSC_MAIN);
  if (lastLine !== SOURCEMAP_LINE) {
    throw new SmokeFailure(
      `bundle 末行不是 ${SOURCEMAP_LINE}（实际：${JSON.stringify(lastLine)}）——build-bundle.mjs 的 sourcemap 改写失效`,
    );
  }
  copyFileSync(TSC_MAIN, layout.bundle);
  if (existsSync(TSC_MAP)) copyFileSync(TSC_MAP, `${layout.bundle}.map`);
  return statSync(layout.bundle).size;
}

/** 放行表落盘 + 布局摆齐 + bundle 进布局；tsc 产物无论成败都写回 dist/src/。
 *  还原失败：打一行点名文件并让进程非零退出，同时不吞掉原本的冒烟失败（两者都打） */
function stageBundle(layout, allow) {
  writeFileSync(layout.allow, JSON.stringify(allow, null, 1));
  const backup = { main: backupOf(TSC_MAIN), map: backupOf(TSC_MAP, true) };
  let staged;
  try {
    populateLayout(layout);
    staged = { bundleBytes: makeBundleInto(layout) };
  } catch (error) {
    staged = { error };
  }
  const unrestored = restoreDist(backup);
  if (staged.error) {
    if (unrestored.length > 0)
      console.error(`[smoke-image] ${restoreHint(unrestored)}`);
    throw staged.error;
  }
  if (unrestored.length > 0) throw new SmokeFailure(restoreHint(unrestored));
  return staged.bundleBytes;
}

/** 清掉临时层级；重试后仍清不掉 → 返回告警文案（带残留路径），由调用方决定
 *  何时打——冒烟本身成功不因它变 FAIL，失败则退出码照旧是 1 */
function removeLayout(layout) {
  try {
    rmSync(layout.root, { recursive: true, force: true, ...RM_RETRIES });
    return null;
  } catch (error) {
    return `[smoke-image] 告警：临时层级没删掉：${layout.root}（${error.message}）——可手动删`;
  }
}

/** 镜像态的环境底座：从父环境起步，按前缀通配、不分大小写地剥掉整族 TIANSHU_*
 *  与整族 NODE_*——镜像里的环境是已知的，shell 里的 TIANSHU_DB_URL /
 *  TIANSHU_LOG_DIR / TIANSHU_TEAM_KEY / 模型端点会带偏模拟或把秘密漏进子进程
 *  及其日志；NODE_OPTIONS / NODE_DEBUG / NODE_V8_COVERAGE /
 *  NODE_TLS_REJECT_UNAUTHORIZED / NODE_EXTRA_CA_CERTS 同理会改变子进程的启动。
 *  脚本自己要的几个随后由 childEnv 设。返回剥掉的变量名——只名字不值，报告用 */
function imageEnvOf(parentEnv) {
  const env = { ...parentEnv };
  const stripped = [];
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase();
    if (upper.startsWith('TIANSHU_') || upper.startsWith('NODE_')) {
      delete env[key];
      stripped.push(key);
    }
  }
  return { env, stripped };
}

/** 子进程环境 = 镜像态底座 + 脚本自己拥有的几个：NODE_ENV（runner 段 ENV 的
 *  production）、NODE_PATH（只给服务端与根两处 node_modules，替换不追加）、
 *  数据根指进布局、放行表；额外拦截清单只在 --block 有值时给 */
function childEnv(layout, block) {
  const { env, stripped } = imageEnvOf(process.env);
  // Node 的 child_process 会把 process.env.NODE_V8_COVERAGE 回灌进子进程
  // （copyProcessEnvToEnv：给的 env 里没有这个键就从父环境补上），光删剥不掉——
  // 显式给空串挡住（空串按未设置处理，子进程不写 coverage）
  if (process.env.NODE_V8_COVERAGE) env.NODE_V8_COVERAGE = '';
  Object.assign(env, {
    NODE_ENV: 'production',
    NODE_PATH: [
      path.join(SERVER_ROOT, 'node_modules'),
      path.join(REPO_ROOT, 'node_modules'),
    ].join(path.delimiter),
    TIANSHU_DATA_ROOT: layout.data,
    TIANSHU_SMOKE_ALLOW: layout.allow,
  });
  if (block.length > 0) env.TIANSHU_SMOKE_BLOCK = block.join(',');
  return { env, stripped };
}

/** 起 bundle（预载钩子），拿到原始结果与 stdout/stderr 合串 */
function spawnChild(layout, env) {
  const result = spawnSync(process.execPath, ['-r', HOOK, layout.bundle], {
    cwd: layout.app,
    env,
    encoding: 'utf8',
    timeout: CHILD_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER,
  });
  return { result, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

/** 结局判定：超时 / 被信号收走 / 没走到监听安全闸都是失败（带输出尾部） */
function assertReachedGate(result, output) {
  if (result.error) {
    throw new SmokeFailure(`子进程没跑完：${result.error.message}`, output);
  }
  if (result.signal) {
    throw new SmokeFailure(`子进程被 ${result.signal} 收走`, output);
  }
  if (!output.includes(GATE_MARKER)) {
    throw new SmokeFailure(
      `子进程退出码 ${result.status}，没走到监听安全闸（崩溃 / 缺包）`,
      output,
    );
  }
}

/** 起 bundle 并判结局；连带交回被剥掉的继承变量名（报告用） */
function runChild(layout, block) {
  const { env, stripped } = childEnv(layout, block);
  const { result, output } = spawnChild(layout, env);
  assertReachedGate(result, output);
  return { output, stripped };
}

/** 成功的前半：产物、放行表、拦截设定、镜像层级 */
function reportSetup({ options, roots, names, layout, bundleBytes }) {
  const mb = (bundleBytes / 1024 / 1024).toFixed(1);
  console.log(`[smoke-image] 打真 bundle（${mb}MB）`);
  console.log(
    `[smoke-image] 放行表 ${names.length} 个包（白名单根：${roots.join(', ')}）`,
  );
  if (options.block.length > 0) {
    console.log(`[smoke-image] 额外拦截：${options.block.join(', ')}`);
  }
  console.log(`[smoke-image] 镜像层级：${layout.bundle}`);
}

const hookLineOf = (output) =>
  output.split(/\r?\n/).find((line) => line.startsWith('[smoke-image-hook]')) ??
  '[smoke-image-hook] （没留话）';

/** 成功的后半：环境差异（有被剥掉的才点名——只名字、不值）、结局、钩子那一行；
 *  失败已经在 runChild 里抛出 */
function report({ output, stripped }) {
  if (stripped.length > 0) {
    console.log(
      `[smoke-image] 子进程环境按镜像态：剥掉继承的 TIANSHU_* / NODE_* 变量 ${stripped.join('、')}（值不下发）`,
    );
  }
  console.log('[smoke-image] 子进程停在监听安全闸——启动路径上没有模块解析崩溃');
  console.log(hookLineOf(output));
  console.log('PASS');
  console.log(NOT_COVERED);
}

/** 放行表落盘 + bundle 进布局 + 起 bundle 判结局；成败都先清临时层级，再把结局
 *  交回——清不掉的告警（removeLayout）挂在结局上，由 main 挑时机打 */
function runSmoke(layout, options, table) {
  let outcome;
  try {
    const bundleBytes = stageBundle(layout, table);
    outcome = { bundleBytes, ...runChild(layout, options.block) };
  } catch (error) {
    outcome = { error };
  }
  return { ...outcome, warning: removeLayout(layout) };
}

/** 便宜的校验都在构建之前（坏 Dockerfile / 根锁 / --block 拼错几秒就红）；
 *  临时层级没删掉的告警在成功时打在 PASS 之后、失败时打在失败原因之前 */
function main() {
  const options = parseArgs(process.argv.slice(2));
  const roots = whitelistRoots();
  const names = allowListOf(roots);
  assertBlocksKnown(options.block, names);
  buildUnlessSkipped(options.skipBuild);
  const layout = createLayout();
  const { warning, ...outcome } = runSmoke(layout, options, { roots, names });
  if (outcome.error) {
    if (warning) console.error(warning);
    throw outcome.error;
  }
  reportSetup({ options, roots, names, layout, ...outcome });
  report(outcome);
  if (warning) console.error(warning);
}

/** 失败出口：用法错打用法（退出码 2）；冒烟失败打原因与输出尾部（退出码 1）；
 *  其它异常是脚本自己的问题，带堆栈 */
function exitWith(error) {
  if (error instanceof UsageError) {
    console.error(`[smoke-image] ${error.message}`);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (error instanceof SmokeFailure) {
    console.error(`[smoke-image] 失败：${error.message}`);
    if (error.output) {
      console.error(`--- 输出末 ${TAIL_LINES} 行 ---\n${tailOf(error.output)}`);
    }
  } else {
    console.error('[smoke-image] 失败：', error);
  }
  console.error('FAIL');
  process.exitCode = 1;
}

// main 是同步的：抛出直接进 catch（promise 链上的 .catch 接不到同步抛）
try {
  main();
} catch (error) {
  exitWith(error);
}
