// 幽灵依赖守护测试（读源码文本 + TypeScript 的模块解析）：src 下每个 import /
// 动态 import / require 的包，必须由 apps/tianshu-server/package.json 自己声明；
// 包不自带类型时，类型所在的 @types/<包> 也要声明——本机与 CI 的工作区齐全，
// tsc / eslint / jest 对这一类全是绿的，只有镜像构建会红（builder 的工作区集
// 不含桌面端，靠桌面端依赖提升才装得到的包在镜像里装不到）。第四条规则（LD 批，
// 台账 P2-2）：不随镜像安装的 external 包只许类型 import 或动态加载——静态
// import 它会让服务端启动即崩。说明符的提取与判定是纯函数
// （helpers/import-specifiers），声明来源包经服务端 tsconfig 的编译选项解析
// （helpers/declaration-providers）。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  declarationProviderOf,
  loadCompilerOptions,
} from './helpers/declaration-providers';
import {
  extractImportSpecifiers,
  findStaticImportsOf,
  findUndeclaredImports,
  judgeSpecifier,
  scanStaticImportsOf,
  scanUndeclaredImports,
  stripComments,
  type StaticImportOffence,
} from './helpers/import-specifiers';

// jest 的 rootDir 是 test、本文件在 test 根下：路径从 __dirname 解析，不依赖 cwd
const SRC = path.resolve(__dirname, '..', 'src');
const TSCONFIG = path.resolve(__dirname, '..', 'tsconfig.json');
// 解析用的 containingFile：src 下一个不存在的 .ts（不需要在场——src 下没有嵌套的
// node_modules，从哪个文件解析结果都一样）
const PROBE_FILE = path.resolve(SRC, 'declared-imports-probe.ts');
/** 夹具用的声明集 */
const DECLARED = new Set(['@nestjs/common', '@scope/pkg', '@types/typed-only']);
/** package.json 里算「声明了」的四类键 */
const DEPENDENCY_KEYS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

type Manifest = Record<
  (typeof DEPENDENCY_KEYS)[number],
  Record<string, string> | undefined
>;

/** 服务端 package.json 四类依赖键的并集（不写 require：no-require-imports 会报） */
function declaredOfServerPackage(): Set<string> {
  const manifestPath = path.resolve(__dirname, '..', 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
  return new Set(
    DEPENDENCY_KEYS.flatMap((key) => Object.keys(manifest[key] ?? {})),
  );
}

/** 同一说明符只解析一次（真实目录树上几十个外部说明符、上千处出现） */
function memoizeBySpecifier(
  resolve: (specifier: string) => string | null,
): (specifier: string) => string | null {
  const cache = new Map<string, string | null>();
  return (specifier) => {
    const cached = cache.get(specifier);
    if (cached !== undefined) {
      return cached;
    }
    const provider = resolve(specifier);
    cache.set(specifier, provider);
    return provider;
  };
}

/** runner 镜像随 bundle 安装的 external——Dockerfile 给 bundle 写的 dependencies 键；
 * 清单改了这里要跟着改（下面有与 Dockerfile 文本的互检） */
const RUNNER_SHIPPED = [
  '@prisma/client',
  'bcrypt',
  'pg',
  'playwright-core',
  'prisma',
];
/** 进 bundle 必坏的包（与 scripts/build-bundle.mjs 头注的「进 bundle 必坏」一节
 * 对齐）：原生二进制（bcrypt / better-sqlite3——.node 按 __dirname 加载）、Prisma
 * 链（prisma 的 CLI 由启动脚本子进程调用、@prisma/client 与 @prisma/engines 的
 * engine 二进制不可包）、运行时按自己的安装目录找文件的 playwright-core
 * （package.json / browsers.json / bin）——打进 bundle 后 __dirname 坍缩成
 * dist/src、全落空，容器启动即崩（2026-11-29 起的阻塞二，2027-01-02 LD 批按
 * 镜像层级模拟复现） */
const MUST_BE_EXTERNAL = [
  '@prisma/client',
  '@prisma/engines',
  'bcrypt',
  'better-sqlite3',
  'playwright-core',
  'playwright-core/*',
];
/** 真实目录树里要见到的声明来源包：各驱动的 @types/* 与自带类型的 mysql2——
 * 规则 2 在真实目录树上没有空转 */
const EXPECTED_PROVIDERS = [
  '@types/pg',
  '@types/oracledb',
  '@types/mssql',
  '@types/better-sqlite3',
  '@types/qs',
  'mysql2',
];
const BUNDLE_SCRIPT = path.resolve(
  __dirname,
  '..',
  'scripts',
  'build-bundle.mjs',
);
const DOCKERFILE = path.resolve(__dirname, '..', 'Dockerfile');

/** build-bundle.mjs 的 external 数组里的字面量全集（不过滤，* 模式也在）。两种引号
 * 都认：脚本现在是 prettier 格式化过的单引号（LS 批 Task 1 之前是没人格式化过的
 * 双引号）——认两种引号让守护与格式解耦，谁换一种引号写都不会抓空 */
function bundleExternalLiterals(): string[] {
  const text = stripComments(readFileSync(BUNDLE_SCRIPT, 'utf8'));
  const start = text.indexOf('external: [');
  const body = text.slice(start, text.indexOf(']', start));
  return [...body.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]);
}

/** 全集里算包名的（带 * 的模式与以 . / # 开头的不是包名，剔除；带子路径的如
 * class-transformer/storage 原样保留）——第四条规则按它判：它减去 runner 白名单
 * 就是不随镜像安装的 external */
function bundleExternals(): string[] {
  return bundleExternalLiterals().filter(
    (name) => !name.includes('*') && !/^[.#]/.test(name),
  );
}

/** Dockerfile 给 bundle 写的 dependencies 键（那段 node -e 脚本里的 dep('…') 调用） */
function runnerShippedFromDockerfile(): string[] {
  return [...readFileSync(DOCKERFILE, 'utf8').matchAll(/dep\('([^']+)'\)/g)]
    .map((match) => match[1])
    .sort();
}

/** 真实目录树的不合规出现处：相对 src 的路径:行号 ← 说明符 */
function describeOffences(offences: readonly StaticImportOffence[]): string[] {
  return offences.map(
    (o) => `${path.relative(SRC, o.file)}:${o.line} ← ${o.specifier}`,
  );
}

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

interface PlaywrightPins {
  /** Dockerfile 基座 tag 的版本（FROM mcr.microsoft.com/playwright:v<版本>-noble） */
  tagVersion: string;
  /** Dockerfile 的 UITEST_BROWSER_PATH 里的 chromium revision */
  revision: string;
  /** 根锁里 playwright-core 的版本 */
  lockedVersion: string;
  /** 已装 playwright-core/browsers.json 里 chromium 的 revision */
  browsersRevision: string;
}

/** Dockerfile 基座 tag 的版本——行首锚定（+ m 标志）：注释里提到同样字样时
 *  不会抢在真正的指令前面 */
const PLAYWRIGHT_FROM_TAG =
  /^FROM mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-noble\b/m;
/** Dockerfile 的 UITEST_BROWSER_PATH 里的 chromium revision（同上，行首锚定） */
const CHROMIUM_REVISION = /^ENV UITEST_BROWSER_PATH=\S*chromium-(\d+)\//m;

/** 正则在文本里的首个捕获组；抓不到为 null（调用方点名是哪一处） */
const captureOf = (pattern: RegExp, text: string): string | null =>
  pattern.exec(text)?.[1] ?? null;

function playwrightPinsOf(
  dockerfile: string,
  locked: string,
  browsers: string,
): PlaywrightPins {
  const tagVersion = captureOf(PLAYWRIGHT_FROM_TAG, dockerfile);
  const revision = captureOf(CHROMIUM_REVISION, dockerfile);
  if (!tagVersion || !revision) {
    throw new Error(
      'Dockerfile 里找不到 Playwright 基座 tag 或 chromium revision——写法变了，同步改这里的两条正则',
    );
  }
  return {
    tagVersion,
    revision,
    lockedVersion: locked,
    browsersRevision: browsers,
  };
}

/** 三处钉两两一致；不一致时说明该改哪里 */
function assertPlaywrightPins(p: PlaywrightPins): void {
  if (p.tagVersion !== p.lockedVersion) {
    throw new Error(
      `Dockerfile 的基座 tag v${p.tagVersion} 与根锁里 playwright-core ${p.lockedVersion} 不一致——升 Playwright 时 FROM 的 tag 一起改`,
    );
  }
  if (p.revision !== p.browsersRevision) {
    throw new Error(
      `Dockerfile 的 chromium revision ${p.revision} 与 playwright-core/browsers.json 的 ${p.browsersRevision} 不一致——升 tag 时 UITEST_BROWSER_PATH 一起改`,
    );
  }
}

interface BrowsersJson {
  browsers: Array<{ name: string; revision: string }>;
}

/** 已装 playwright-core 的 browsers.json。两个 workspace 都声明它（^1.56.0），npm
 *  去重提升装在根 node_modules——用 createRequire 从本文件解析，不依赖 cwd，CI 的
 *  干净工作区同样读得到。browsers.json 不在 playwright-core 的 exports 里（直接
 *  resolve 报 ERR_PACKAGE_PATH_NOT_EXPORTED），从导出的 package.json 所在目录取。
 *  解析 / 读取 / 解析 JSON 失败时点名原因并带原始消息——不然「真实 Dockerfile」
 *  那条只会红在一个裸的 Cannot find module 上 */
function installedBrowsersJson(): BrowsersJson {
  try {
    const packageJson = createRequire(__filename).resolve(
      'playwright-core/package.json',
    );
    return JSON.parse(
      readFileSync(
        path.join(path.dirname(packageJson), 'browsers.json'),
        'utf8',
      ),
    ) as BrowsersJson;
  } catch (error) {
    throw new Error(
      `已装的 playwright-core 不在从本文件出发的解析路径上（它由两个 workspace 声明、被提升装在根 node_modules；先 npm ci）：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** 已装 playwright-core 里 chromium 的 revision（browsers.json 怎么取见上一条） */
function installedChromiumRevision(): string {
  const chromium = installedBrowsersJson().browsers.find(
    (b) => b.name === 'chromium',
  );
  if (!chromium) {
    throw new Error(
      'playwright-core/browsers.json 里没有 chromium 条目——Playwright 的布局变了',
    );
  }
  return chromium.revision;
}

describe('幽灵依赖守护：夹具（findUndeclaredImports）', () => {
  it('1. 声明过的包 → 无', () => {
    expect(
      findUndeclaredImports(
        "import { Injectable } from '@nestjs/common';",
        DECLARED,
      ),
    ).toEqual([]);
  });

  it('2. 没声明的包 → 点名包', () => {
    expect(
      findUndeclaredImports("import { x } from 'not-declared';", DECLARED),
    ).toEqual(['not-declared']);
  });

  it('3. 声明过的包的子路径 → 无（子路径按包名归并）', () => {
    expect(
      findUndeclaredImports("import { x } from '@scope/pkg/sub';", DECLARED),
    ).toEqual([]);
  });

  it('4. 没声明的 scoped 包的子路径 → 点名包（@scope/name）', () => {
    expect(
      findUndeclaredImports("import { x } from '@scope/other/sub';", DECLARED),
    ).toEqual(['@scope/other']);
  });

  it('5. Node 内建（node: 前缀与裸名）→ 无', () => {
    const fixture =
      "import { readFileSync } from 'node:fs';\nimport path from 'path';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([]);
  });

  it('6. 相对路径 → 无', () => {
    const fixture = "import { x } from './local';\nimport { y } from '../up';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([]);
  });

  it('7. src/ 前缀（tsconfig 的 baseUrl 别名）→ 无', () => {
    const fixture =
      "import { OperateContext } from 'src/commons/entity/operate-context.entity';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([]);
  });

  it('8. 动态 import 与 require 也要声明', () => {
    const fixture =
      "const m = await import('lazy-pkg');\nconst n = require('cjs-pkg');";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([
      'lazy-pkg',
      'cjs-pkg',
    ]);
  });

  it('9. import type 也要解析得到：类型包与它的 @types 都没声明 → 点名', () => {
    const fixture = "import type { Shape } from 'types-only-pkg';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([
      'types-only-pkg',
    ]);
  });

  it('10. import type 只需要类型在：@types/<包> 已声明 → 无', () => {
    const fixture = "import type { Response } from 'typed-only';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([]);
  });

  it('11. 值写法的 import 必须声明包本身（镜像里要装得到包）→ 点名', () => {
    const fixture = "import { Response } from 'typed-only';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual(['typed-only']);
  });

  it('12. 裸 import（副作用导入）与 export … from 各一条', () => {
    const fixture = "import 'side-effect-pkg';\nexport * from 'reexport-pkg';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([
      'side-effect-pkg',
      'reexport-pkg',
    ]);
  });

  it('13. 注释里的 import 不算（行注释与块注释）', () => {
    const fixture =
      "// import { x } from 'in-a-comment';\n/* import { y } from 'in-a-block-comment'; */";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([]);
  });

  it('14. 字符串里的 // 不算注释（后面的 import 仍要算）', () => {
    const fixture = "const url = 'http://x/y'; import { z } from 'after-url';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual(['after-url']);
  });

  it('15. 模板字面量里的引号是字面量（模板结束后的 import 仍要算）', () => {
    const fixture =
      "const tpl = `it's \"d\"`; import { w } from 'after-template';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual([
      'after-template',
    ]);
  });

  it('16. 同一文件两次 import 同一个未声明的包 → 去重后一条', () => {
    const fixture =
      "import { a } from 'dup-pkg';\nexport { b } from 'dup-pkg';";
    expect(findUndeclaredImports(fixture, DECLARED)).toEqual(['dup-pkg']);
  });
});

describe('幽灵依赖守护：声明了包、没声明它的类型（judgeSpecifier）', () => {
  it('17. 类型来自没声明的 @types/<包> → provider-undeclared', () => {
    expect(
      judgeSpecifier(
        'typed-pkg',
        true,
        new Set(['typed-pkg']),
        '@types/typed-pkg',
      ),
    ).toEqual({ packageName: 'typed-pkg', reason: 'provider-undeclared' });
  });

  it('18. 类型来自已声明的 @types/<包> → 无', () => {
    expect(
      judgeSpecifier(
        'typed-pkg',
        true,
        new Set(['typed-pkg', '@types/typed-pkg']),
        '@types/typed-pkg',
      ),
    ).toBeNull();
  });

  it('19. 本机解析不到 → unresolved', () => {
    expect(
      judgeSpecifier('gone-pkg', true, new Set(['gone-pkg']), null),
    ).toEqual({ packageName: 'gone-pkg', reason: 'unresolved' });
  });

  it('20. 声明就在包自己里 → 无', () => {
    expect(
      judgeSpecifier('typed-pkg', true, new Set(['typed-pkg']), 'typed-pkg'),
    ).toBeNull();
  });

  it('21. 规则优先级：解析不到先于没声明（声明集为空也只报 unresolved）', () => {
    expect(judgeSpecifier('gone', true, new Set(), null)).toEqual({
      packageName: 'gone',
      reason: 'unresolved',
    });
  });

  it('22. 规则优先级：没声明先于声明来源包没声明（一处出现只记最先命中的一条）', () => {
    expect(judgeSpecifier('p', true, new Set(), '@types/p')).toEqual({
      packageName: 'p',
      reason: 'undeclared',
    });
  });
});

describe('幽灵依赖守护：不随镜像安装的包禁静态值 import（findStaticImportsOf）', () => {
  const OPTIONAL = new Set(['opt-driver', 'vendor/sub']);

  it('23. 值写法的 import → 点名', () => {
    expect(
      findStaticImportsOf("import Database from 'opt-driver';", OPTIONAL),
    ).toEqual(['opt-driver']);
  });

  it('24. 子路径 import 按包名算 → 点名子路径说明符', () => {
    expect(
      findStaticImportsOf("import Database from 'opt-driver/sub';", OPTIONAL),
    ).toEqual(['opt-driver/sub']);
  });

  it('25. import type / export type → 无', () => {
    const fixture =
      "import type Database from 'opt-driver';\nexport type { X } from 'opt-driver';";
    expect(findStaticImportsOf(fixture, OPTIONAL)).toEqual([]);
  });

  it('26. 动态 import 与 require → 无', () => {
    const fixture =
      "const m = await import('opt-driver');\nconst n = require('opt-driver');";
    expect(findStaticImportsOf(fixture, OPTIONAL)).toEqual([]);
  });

  it('27. 裸 import（副作用导入）是静态的 → 点名', () => {
    expect(findStaticImportsOf("import 'opt-driver';", OPTIONAL)).toEqual([
      'opt-driver',
    ]);
  });

  it('28. 带子路径的 external 只禁那一个子路径（包本身的其它入口不受影响）', () => {
    const fixture =
      "import { x } from 'vendor/sub';\nimport { y } from 'vendor';";
    expect(findStaticImportsOf(fixture, OPTIONAL)).toEqual(['vendor/sub']);
  });

  it('29. 集合外的包与相对路径 → 无', () => {
    const fixture =
      "import { Injectable } from '@nestjs/common';\nimport { z } from './local';";
    expect(findStaticImportsOf(fixture, OPTIONAL)).toEqual([]);
  });
});

describe('幽灵依赖守护：出现处的形态字段（extractImportSpecifiers）', () => {
  it('30. 四处出现的形态字段：typeOnly 与 dynamic 各就各位，index 指向起始引号', () => {
    const source = [
      "import type { A } from 'typed-pkg';",
      "export { b } from 're-pkg';",
      "const m = await import('dyn-pkg');",
      "import 'side-pkg';",
    ].join('\n');
    const sites = extractImportSpecifiers(source);
    expect(
      sites.map((site) => [site.specifier, site.typeOnly, site.dynamic]),
    ).toEqual([
      ['typed-pkg', true, false],
      ['re-pkg', false, false],
      ['dyn-pkg', false, true],
      ['side-pkg', false, false],
    ]);
    for (const site of sites) {
      expect(
        source.slice(site.index, site.index + site.specifier.length + 2),
      ).toBe(`'${site.specifier}'`);
    }
  });
});

describe('幽灵依赖守护：真实目录树', () => {
  it('真实目录树：src 下 import 到的包与它的类型都由服务端 package.json 声明', () => {
    const options = loadCompilerOptions(TSCONFIG);
    const resolve = memoizeBySpecifier((spec) =>
      declarationProviderOf(spec, PROBE_FILE, options),
    );
    const result = scanUndeclaredImports(
      [SRC],
      declaredOfServerPackage(),
      resolve,
    );
    expect(result.scanned).toBeGreaterThan(300);
    expect(
      result.offences.map(
        (o) => `${path.relative(SRC, o.file)} ← ${o.specifier} (${o.reason})`,
      ),
    ).toEqual([]);
    // 声明来源包里要见到各驱动的 @types/*：规则 2 在真实目录树上没有空转
    expect(result.providers).toEqual(
      expect.arrayContaining(EXPECTED_PROVIDERS),
    );
  });

  it('真实目录树：不随镜像安装的 external 包在 src 下只许类型 import 或动态加载', () => {
    // 白名单常量与 Dockerfile 里 bundle 清单的依赖键一致（清单改了常量要跟着改）
    expect(runnerShippedFromDockerfile()).toEqual([...RUNNER_SHIPPED].sort());
    const externals = bundleExternals();
    expect(externals).toEqual(
      expect.arrayContaining([
        '@prisma/client',
        'bcrypt',
        'class-transformer/storage',
        'pg',
        'prisma',
      ]),
    );
    const optional = externals.filter((name) => !RUNNER_SHIPPED.includes(name));
    expect(optional).toEqual(
      expect.arrayContaining([
        'better-sqlite3',
        'exceljs',
        'mysql2',
        'oracledb',
        'mssql',
      ]),
    );
    expect(
      describeOffences(scanStaticImportsOf([SRC], new Set(optional))),
    ).toEqual([]);
  });

  it('真实目录树：按安装目录找文件的包必须留在 external（进 bundle 必坏）', () => {
    // spec §5.8 阻塞二：打进 bundle 后 __dirname 坍缩成 dist/src，这些包按自己的
    // 安装目录找文件全落空，容器启动即崩——必须留在 external（随 runner 安装）。
    // 对照字面量全集：子路径模式 playwright-core/* 也要钉，过滤后的包名列表没有它
    expect(bundleExternalLiterals()).toEqual(
      expect.arrayContaining(MUST_BE_EXTERNAL),
    );
  });
});

describe('镜像布局的 Playwright 三处钉（LS 批，台账 P3-286）', () => {
  it('夹具：tag 与根锁不一致 / revision 与 browsers.json 不一致 → 各报一句该改哪里', () => {
    const base = {
      tagVersion: '1.65.1',
      revision: '1255',
      lockedVersion: '1.65.1',
      browsersRevision: '1255',
    };
    expect(() =>
      assertPlaywrightPins({ ...base, tagVersion: '1.66.0' }),
    ).toThrow(/FROM 的 tag/);
    expect(() => assertPlaywrightPins({ ...base, revision: '1254' })).toThrow(
      /UITEST_BROWSER_PATH/,
    );
    expect(() => assertPlaywrightPins(base)).not.toThrow();
  });

  it('真实 Dockerfile：基座 tag、chromium revision、根锁、已装 playwright-core 一致', () => {
    const lock = JSON.parse(
      readFileSync(path.resolve(REPO_ROOT, 'package-lock.json'), 'utf8'),
    ) as { packages: Record<string, { version: string } | undefined> };
    const pins = playwrightPinsOf(
      readFileSync(DOCKERFILE, 'utf8'),
      lock.packages['node_modules/playwright-core']?.version ??
        '(根锁里没有 playwright-core)',
      installedChromiumRevision(),
    );
    expect(() => assertPlaywrightPins(pins)).not.toThrow();
  });

  it('夹具：两条正则行首锚定——注释里提到同样字样不会抢在真正的指令前面', () => {
    const dockerfile = [
      '# 升 tag 时 FROM mcr.microsoft.com/playwright:v9.9.9-noble 与下一行一起改',
      '# 旧写法留档：ENV UITEST_BROWSER_PATH=/ms-playwright/chromium-999/x',
      'FROM mcr.microsoft.com/playwright:v1.65.1-noble AS runner',
      'ENV UITEST_BROWSER_PATH=/ms-playwright/chromium-1255/chrome-linux64/chrome',
    ].join('\n');
    const pins = playwrightPinsOf(dockerfile, '1.65.1', '1255');
    expect(pins.tagVersion).toBe('1.65.1');
    expect(pins.revision).toBe('1255');
  });

  it('夹具：抓不到 FROM / ENV 行 → 抛错说「写法变了」（守护不静默空转）', () => {
    expect(() =>
      playwrightPinsOf('FROM node:20-slim\n', '1.65.1', '1255'),
    ).toThrow(/同步改这里的两条正则/);
  });
});
