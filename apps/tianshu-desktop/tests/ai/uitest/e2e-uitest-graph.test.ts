/**
 * uitest E2E 冒烟的运行时模块图守卫（挂账清偿批 3，2026-12-21；台账
 * P3-38 (12)、P3-39 (9)）。`npm run test:e2e:uitest` 以 node 原生
 * type stripping（strip-types）直跑桌面 electron 域源码与 @tianshu/core
 * 源码拷贝件，三条约束此前只靠一次性脚本与真跑把守，这里钉进常规单测集：
 * 1. 闭包不含 WATCH 清单（node-only / LLM / Electron 依赖重的桌面文件——
 *    被引到即 plain-node 加载必炸；TR / HK 两批的接线点集中于此）；
 * 2. 运行时闭包里的 `@tianshu/core/<子路径>` 导入都已登记冒烟脚本的
 *    `coreSubpaths`（未登记 → node 按 bare 包名解析不到 .ts）；
 * 3. 运行时加载的源码零不可擦除语法（参数属性 / enum 等，TS1294）——
 *    strip-types 遇之即拒载；`--experimental-transform-types` 在 Node 26
 *    已移除，没有第二条路。范围 = 桌面闭包（stub 掉的不展开、被改写拷贝
 *    的源文件照常展开）∪ `copyCoreFile` 拷贝的 core 源文件及其相对导入闭包；
 * 4. （挂账清偿批 4）相对导入必须解析得到文件——落空即红，防路径拼错后
 *    守卫静默断链（prisma 生成物豁免）；说明符认 TS 风格 `.js` 后缀
 *    （NodeNext 写法 `./x.js` 实指同名 `x.ts`）；拷贝件表 COPIED_DESKTOP
 *    的键须仍被冒烟脚本引用。
 * 导入说明符用正则抽取：`import { type X }` 这类全类型具名导入按运行时
 * 导入多算——守卫宁严勿漏。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const DESKTOP_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const MIRROR_ROOT = path.resolve(DESKTOP_ROOT, "..", "..");
const CORE_SRC = path.resolve(MIRROR_ROOT, "packages", "tianshu-core", "src");
const ENTRY = "tests/ai/uitest/e2e-uitest-smoke.ts";

/** 不得进入冒烟运行时闭包的桌面文件（相对 apps/tianshu-desktop）——
 *  node-only / LLM / Electron 依赖重，被引到即 plain-node 加载必炸；
 *  TR/HK 两批的接线点集中于此，加接线时须绕开或 stub */
const WATCH = [
  "electron/domains/ai/agent/tool-gate.ts",
  "electron/domains/ai/agent/tool-hooks.ts",
  "electron/domains/ai/agent/abort-race.ts",
  "electron/domains/ai/hooks/hook-service.ts",
  "electron/domains/ai/hooks/hook-ipc.ts",
  "electron/domains/ai/agent/member-loop.ts",
  "electron/domains/ai/chat/chat-toolset.ts",
  "electron/domains/ai/chat/chat-context-assembly.ts",
  "electron/domains/ai/chat/session.repo.ts",
  "electron/domains/ai/chat/assistant-text.ts",
  "electron/domains/ai/hooks/hook-config-loader.ts",
];

/** 冒烟脚本 redirects 表里的「拷贝件」条目：hooksDir 内文件名 → 被改写
 *  拷贝的桌面源文件（相对 apps/tianshu-desktop）。拷贝件的原文随闭包一并
 *  过 TS1294——新增此类条目须在此登记，否则守卫红 */
const COPIED_DESKTOP: Record<string, string> = {
  "registry-copy.ts": "electron/infrastructure/migrations/registry.ts",
};

/** 守卫范围的锚点：2026-12-21 清掉参数属性的五个文件（当时挡住 Node 26
 *  strip-types 直跑的全部所在）——闭包遍历一旦失效，先在这五个上红 */
const PINNED = [
  "apps/tianshu-desktop/electron/domains/ai/automation/automation.repo.ts",
  "apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts",
  "apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts",
  "apps/tianshu-desktop/electron/domains/console/connections.ts",
  "packages/tianshu-core/src/uitest/interpolate.ts",
];

/** TS1294：This syntax is not allowed when 'erasableSyntaxOnly' is enabled */
const ERASABLE_ONLY_DIAGNOSTIC = 1294;
const STRIP_FLAG_LINE =
  '["--experimental-strip-types", ...process.argv.slice(1)]';

const STATIC_IMPORT =
  /(?:^|[;\s])import\s+(type\s+)?[^;]*?\s+from\s+["']([^"']+)["']/gm;
const STATIC_EXPORT =
  /(?:^|[;\s])export\s+(type\s+)?(\{[^}]*\}|\*(?:\s+as\s+\w+)?|\w+)\s+from\s+["']([^"']+)["']/gm;
const DYNAMIC_IMPORT = /import\(\s*["']([^"']+)["']\s*\)/gm;
const SIDE_EFFECT_IMPORT = /(?:^|[;\s])import\s+["']([^"']+)["']/gm;

interface ImportSpec {
  typeOnly: boolean;
  spec: string;
}

interface UnresolvedImport {
  /** 导入方文件的绝对路径 */
  file: string;
  /** 解析落空的相对说明符 */
  spec: string;
}

interface WalkResult {
  /** 闭包内文件的绝对路径（入口在内） */
  files: string[];
  /** 闭包里出现的 `@tianshu/core/<子路径>` 运行时导入 → 导入方（相对仓根） */
  subpaths: Map<string, string[]>;
  /** 相对导入解析落空的（导入方 + 说明符）——落空不再静默跳过，交给用例判红 */
  misses: UnresolvedImport[];
}

const repoRel = (file: string): string => path.relative(MIRROR_ROOT, file);
const desktopRel = (file: string): string => path.relative(DESKTOP_ROOT, file);

/** 冒烟脚本里 `hookFileUrl("…")` 的全部字面量文件名。实参前后可能换行、
 *  实参后也可能带尾逗号再闭合（prettier 的两种折行形态）——都要认 */
const hookFileNames = (script: string): string[] => [
  ...script.matchAll(/hookFileUrl\(\s*"([^"]+)"[\s,]*\)/g).map((m) => m[1]),
];

function specsOf(text: string): ImportSpec[] {
  const out: ImportSpec[] = [];
  for (const m of text.matchAll(STATIC_IMPORT)) {
    out.push({ typeOnly: m[1] === "type ", spec: m[2] });
  }
  for (const m of text.matchAll(STATIC_EXPORT)) {
    out.push({ typeOnly: m[1] === "type ", spec: m[3] });
  }
  for (const m of text.matchAll(DYNAMIC_IMPORT)) {
    out.push({ typeOnly: false, spec: m[1] });
  }
  for (const m of text.matchAll(SIDE_EFFECT_IMPORT)) {
    out.push({ typeOnly: false, spec: m[1] });
  }
  return out;
}

/** 相对说明符 → 文件（无扩展名 / .ts / .tsx / 目录 index / TS 风格
 *  `.js` 后缀五候选）。`.js` 候选排在无扩展名之后：说明符写 `./x.js`
 *  时先认真的 `x.js` 文件，没有才试 NodeNext 语义下的同名 `x.ts` */
function resolveRelative(fromFile: string, spec: string): string | null {
  const base = path.resolve(path.dirname(fromFile), spec);
  const hit = [
    base,
    ...(spec.endsWith(".js") ? [`${base.slice(0, -3)}.ts`] : []),
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
  ].find(
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
  );
  return hit ?? null;
}

/** 从 entry 出发沿相对导入广度优先遍历；isBlocked 命中的文件不进闭包
 *  （冒烟脚本把它们重定向到内联 stub，运行时不加载原文） */
function walk(entry: string, isBlocked: (file: string) => boolean): WalkResult {
  const seen = new Set<string>();
  const queue: string[] = [entry];
  const subpaths = new Map<string, string[]>();
  const misses: UnresolvedImport[] = [];
  while (queue.length > 0) {
    const file = queue.shift();
    if (file === undefined || seen.has(file)) {
      continue;
    }
    seen.add(file);
    for (const { typeOnly, spec } of specsOf(fs.readFileSync(file, "utf8"))) {
      if (typeOnly) {
        continue;
      }
      if (!spec.startsWith(".")) {
        if (spec.startsWith("@tianshu/core/")) {
          subpaths.set(spec, [...(subpaths.get(spec) ?? []), repoRel(file)]);
        }
        continue;
      }
      const hit = resolveRelative(file, spec);
      if (!hit) {
        misses.push({ file, spec });
        continue;
      }
      if (!seen.has(hit) && !isBlocked(hit)) {
        queue.push(hit);
      }
    }
  }
  return { files: [...seen], subpaths, misses };
}

/** erasableSyntaxOnly 下的 TS1294 逐文件清点。noResolve：只查给出的根
 *  文件、不沿 import 展开——闭包由 walk 给定，别把 stub 掉的模块的类型图
 *  拉进来（那些文件里的参数属性与运行时无关） */
function nonErasable(files: string[]): string[] {
  const program = ts.createProgram(files, {
    erasableSyntaxOnly: true,
    noEmit: true,
    noResolve: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    types: [],
    incremental: false,
  });
  return ts
    .getPreEmitDiagnostics(program)
    .filter((diagnostic) => diagnostic.code === ERASABLE_ONLY_DIAGNOSTIC)
    .map((diagnostic) => {
      const file = diagnostic.file
        ? repoRel(diagnostic.file.fileName)
        : "(无文件)";
      const line =
        diagnostic.file && diagnostic.start !== undefined
          ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
              .line + 1
          : 0;
      return `${file}:${line}`;
    });
}

describe("uitest E2E 冒烟的运行时模块图", () => {
  const script = fs.readFileSync(path.join(DESKTOP_ROOT, ENTRY), "utf8");
  const stubbed = new Set(
    [...script.matchAll(/desktopFileUrl\(\s*"([^"]+)"/g)].map((m) =>
      path.normalize(m[1]),
    ),
  );
  const copiedSources = new Set(
    Object.values(COPIED_DESKTOP).map((rel) => path.normalize(rel)),
  );
  const registered = new Set(
    [...script.matchAll(/"(@tianshu\/core\/[^"]+)":\s*hookFileUrl/g)].map(
      (m) => m[1],
    ),
  );
  const coreRoots = [
    ...script.matchAll(
      /copyCoreFile\(\s*(?:path\.join\(\s*((?:"[^"]*"\s*,?\s*)+)\)|"([^"]+)")/g,
    ),
  ].map((m) =>
    path.join(
      CORE_SRC,
      m[1] ? [...m[1].matchAll(/"([^"]*)"/g)].map((p) => p[1]).join("/") : m[2],
    ),
  );
  const desktop = walk(path.join(DESKTOP_ROOT, ENTRY), (file) => {
    const rel = desktopRel(file);
    return stubbed.has(rel) && !copiedSources.has(rel);
  });
  const coreFiles = new Set<string>();
  const coreMisses: UnresolvedImport[] = [];
  for (const root of coreRoots) {
    const coreWalk = walk(root, () => false);
    coreMisses.push(...coreWalk.misses);
    for (const file of coreWalk.files) {
      coreFiles.add(file);
    }
  }

  it("自重启只带 --experimental-strip-types（Node 26 已移除 --experimental-transform-types）", () => {
    // 断言写成布尔 / 计数而非 toContain / toMatch：失败时不把九千行脚本整段打进日志
    const flagLines = script
      .split("\n")
      .filter((line) => line.includes(STRIP_FLAG_LINE));
    expect(flagLines).toHaveLength(1);
    // 代码位（后跟逗号 = spawnSync 实参数组里的旗标）不得再出现 transform-types
    expect(script.match(/experimental-transform-types"\s*,/g) ?? []).toEqual(
      [],
    );
  });

  it("闭包遍历有效：曾经挡住 Node 26 的五个文件都在守卫范围内（遍历失效即红，守卫不空转）", () => {
    const guarded = new Set([...desktop.files, ...coreFiles].map(repoRel));
    expect([...guarded].filter((rel) => PINNED.includes(rel)).sort()).toEqual(
      [...PINNED].sort(),
    );
  });

  it("闭包不含 WATCH 清单（node-only / Electron 依赖重的桌面文件）", () => {
    const reached = desktop.files.filter((file) =>
      WATCH.includes(desktopRel(file)),
    );
    expect(reached.map(repoRel)).toEqual([]);
  });

  it("运行时闭包里的 @tianshu/core/* 导入都已登记冒烟脚本的 coreSubpaths", () => {
    const unregistered = [...desktop.subpaths.keys()].filter(
      (spec) => !registered.has(spec),
    );
    expect(unregistered).toEqual([]);
  });

  it("redirects 指向的 .ts 拷贝件都在已知范围（core 拷贝件 ∪ COPIED_DESKTOP）", () => {
    const coreNames = new Set(coreRoots.map((root) => path.basename(root)));
    const hookTsNames = hookFileNames(script).filter((name) =>
      name.endsWith(".ts"),
    );
    const unknown = hookTsNames.filter(
      (name) => !coreNames.has(name) && !(name in COPIED_DESKTOP),
    );
    expect(unknown).toEqual([]);
  });

  it("COPIED_DESKTOP 的每个键仍被冒烟脚本引用、每个值仍被重定向（防拷贝件表悄悄过期）", () => {
    const referenced = new Set(hookFileNames(script));
    const stale = Object.keys(COPIED_DESKTOP).filter(
      (name) => !referenced.has(name),
    );
    expect(stale).toEqual([]);
    // 表的另一半：值（被改写拷贝的桌面源文件）必须仍被 redirects 重定向——
    // 键路径改了而表没改时，上面两条拷贝件用例全绿，而源文件因不再被
    // 重定向而进了闭包
    const orphaned = Object.values(COPIED_DESKTOP).filter(
      (rel) => !stubbed.has(path.normalize(rel)),
    );
    expect(orphaned).toEqual([]);
  });

  /** 临时目录造文件的最小夹具：目录路径交给回调，用完必删 */
  function withScratchDir(run: (dir: string) => void): void {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uitest-guard-"));
    try {
      run(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("resolveRelative 认 TS 风格 .js 后缀（NodeNext 写法 ./x.js 实指同名 x.ts）", () => {
    withScratchDir((dir) => {
      fs.writeFileSync(path.join(dir, "x.ts"), "export {};\n");
      const from = path.join(dir, "a.ts");
      expect(resolveRelative(from, "./x.js")).toBe(path.join(dir, "x.ts"));
      expect(resolveRelative(from, "./x")).toBe(path.join(dir, "x.ts"));
      // 真 .js 文件在场时以它为先（说明符逐字解析），不被同名 .ts 候选抢走
      fs.writeFileSync(path.join(dir, "y.js"), "export {};\n");
      fs.writeFileSync(path.join(dir, "y.ts"), "export {};\n");
      expect(resolveRelative(from, "./y.js")).toBe(path.join(dir, "y.js"));
    });
  });

  it("walk 把解析落空的相对导入记进 misses（哨兵自检——遍历不空转）", () => {
    withScratchDir((dir) => {
      const entry = path.join(dir, "a.ts");
      fs.writeFileSync(entry, 'import "./gone";\nexport {};\n');
      const result = walk(entry, () => false);
      expect(result.files).toEqual([entry]);
      expect(result.misses).toEqual([{ file: entry, spec: "./gone" }]);
    });
  });

  it("闭包里的相对导入都能解析到文件（落空即红——防路径拼错后守卫静默断链）", () => {
    // prisma 生成物豁免：其 JSDoc 示例文本里的 import 会被正则假命中
    //（宁严勿漏的代价），且生成物非人力所控
    const generated =
      path.join(DESKTOP_ROOT, "electron", "generated") + path.sep;
    const unresolved = [...desktop.misses, ...coreMisses]
      .filter((miss) => !miss.file.startsWith(generated))
      .map((miss) => `${repoRel(miss.file)}:${miss.spec}`);
    expect(unresolved).toEqual([]);
  });

  it("运行时加载的源码零不可擦除语法（参数属性 / enum——node strip-types 遇之即拒载）", () => {
    const offenders = nonErasable([...desktop.files, ...coreFiles]);
    expect(offenders).toEqual([]);
  }, 60_000);
});
