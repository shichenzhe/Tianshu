/**
 * uitest E2E 冒烟的运行时模块图守卫（挂账清偿批 3，2026-12-21；台账
 * P3-170 (12)、P3-171 (9)）。`npm run test:e2e:uitest` 以 node 原生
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
 * 5. （工作流列表第 3 批）运行时闭包对 `@tianshu/core` 主入口的具名导入
 *    （`import { x }` / `export { x } from`，带 `type` 修饰的不算）都必须
 *    由冒烟的 core shim 提供——提供面 = shim 的 `export * from "./x"` 所指
 *    拷贝件的运行时导出并集（沿相对 `export *` 递归到源文件）。缺了就是
 *    node 链接期的 SyntaxError，整套冒烟 0 条 PASS；第 2 条只管子路径，管
 *    不到主入口。导入名与导出名都走 typescript AST，不用正则猜。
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

/** 路径归一到 `/` 分隔。本文件比对的两边——清单（PINNED / WATCH / COPIED_DESKTOP）
 *  与冒烟脚本里的字面量——都是 `/` 形态；Windows 上 path.relative /
 *  path.normalize 产出反斜杠，不归一就永远比不上：「闭包遍历有效」常红，而
 *  「不含 WATCH」空真。凡是拿相对路径去比清单的地方都过这一道（含 isBlocked
 *  的 stubbed 表——那边漏了，被 stub 的模块会整个进闭包，另四条用例跟着红） */
const slashPath = (p: string): string => p.split(path.sep).join("/");

const repoRel = (file: string): string =>
  slashPath(path.relative(MIRROR_ROOT, file));
const desktopRel = (file: string): string =>
  slashPath(path.relative(DESKTOP_ROOT, file));

/** 冒烟脚本里 `hookFileUrl("…")` 的全部字面量文件名。实参前后可能换行、
 *  实参后也可能带尾逗号再闭合（prettier 的两种折行形态）——都要认 */
const hookFileNames = (script: string): string[] =>
  [...script.matchAll(/hookFileUrl\(\s*"([^"]+)"[\s,]*\)/g)].map((m) => m[1]);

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

/* ---------- 第 5 条：@tianshu/core 主入口具名导入 × core shim 提供面 ----------
 * 全部走 typescript AST：导入名取自 ImportDeclaration / ExportDeclaration，
 * 导出名取自带 export 修饰的声明与再导出语句。 */

const CORE_MAIN = "@tianshu/core";
/** shim 在磁盘外的虚拟落点——providedExports 递归时凭它认出「正从 shim 出发」 */
const SHIM_FILE = path.join(DESKTOP_ROOT, "(core-shim.mjs)");

const parseModule = (file: string, text: string): ts.SourceFile =>
  ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

const modifierKinds = (node: ts.Node): ts.SyntaxKind[] =>
  (ts.getModifiers(node) ?? []).map((m) => m.kind);

/** 绑定模式里的绑定名（`export const { a, b: c } = …`，数组解构与嵌套同理） */
function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((el) =>
    ts.isOmittedExpression(el) ? [] : bindingNames(el.name),
  );
}

interface ModuleExports {
  /** 本文件自己声明的运行时导出名（含 `export default`） */
  own: string[];
  /** `export { a, b } from "…"`——这些名字由本文件对外提供 */
  reexported: string[];
  /** `export * from "…"` 的说明符——要沿它递归才知道提供了什么 */
  stars: string[];
}

/** 一个模块运行时对外提供什么：`export type` / interface / `declare` 没有
 *  运行时导出，不算；`export { type X }` 的 type 项不算 */
function exportsOf(file: string, text: string): ModuleExports {
  const out: ModuleExports = { own: [], reexported: [], stars: [] };
  const specText = (node: ts.ImportDeclaration | ts.ExportDeclaration) =>
    node.moduleSpecifier !== undefined &&
    ts.isStringLiteral(node.moduleSpecifier)
      ? node.moduleSpecifier.text
      : null;
  for (const st of parseModule(file, text).statements) {
    if (ts.isExportDeclaration(st)) {
      const from = specText(st);
      if (st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const s of st.exportClause.elements) {
          if (!s.isTypeOnly && !st.isTypeOnly) {
            (from === null ? out.own : out.reexported).push(s.name.text);
          }
        }
      } else if (st.exportClause && ts.isNamespaceExport(st.exportClause)) {
        (from === null ? out.own : out.reexported).push(
          st.exportClause.name.text,
        );
      } else if (from !== null) {
        out.stars.push(from);
      }
    } else if (ts.isExportAssignment(st)) {
      out.own.push(st.isExportEquals ? "export=" : "default");
    } else if (hasRuntimeExport(st)) {
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          out.own.push(...bindingNames(d.name));
        }
      } else if ("name" in st && st.name !== undefined) {
        out.own.push(
          modifierKinds(st).includes(ts.SyntaxKind.DefaultKeyword)
            ? "default"
            : (st.name as ts.Identifier | ts.StringLiteral).text,
        );
      }
    }
  }
  return out;
}

/** 带运行时导出的声明：有 export 修饰，且不是 declare / 类型别名 / interface */
function hasRuntimeExport(node: ts.Node): boolean {
  const kinds = modifierKinds(node);
  return (
    kinds.includes(ts.SyntaxKind.ExportKeyword) &&
    !kinds.includes(ts.SyntaxKind.DeclareKeyword) &&
    !ts.isTypeAliasDeclaration(node) &&
    !ts.isInterfaceDeclaration(node)
  );
}

/** 从一段模块文本出发算它运行时对外提供的导出名：自己的声明 + 具名再导出 +
 *  沿 `export * from "…"` 递归（说明符交给 resolve 换成磁盘文件，换不出的
 *  不展开——bare 包说明符的 `export *` 归调用方另行断言） */
function providedExports(
  text: string,
  file: string,
  resolve: (fromFile: string, spec: string) => string | null,
): { provided: Set<string>; unresolvedStars: string[] } {
  const provided = new Set<string>();
  const unresolvedStars: string[] = [];
  const seen = new Set<string>();
  const visit = (current: string, source: string): void => {
    if (seen.has(current)) return;
    seen.add(current);
    const { own, reexported, stars } = exportsOf(current, source);
    for (const name of [...own, ...reexported]) provided.add(name);
    for (const spec of stars) {
      const target = resolve(current, spec);
      if (target === null) {
        unresolvedStars.push(
          `${current === file ? "shim" : repoRel(current)} → ${spec}`,
        );
      } else {
        visit(target, fs.readFileSync(target, "utf8"));
      }
    }
  };
  visit(file, text);
  return { provided, unresolvedStars };
}

/** 闭包文件对 `@tianshu/core` 主入口的运行时具名导入：`import { x }` 取 x、
 *  `export { x } from` 取 x（都剥掉 `type` 修饰的项与整条 `import type`）；
 *  默认导入记作 default；`import * as ns` / `export * from` 认不出名字，不列 */
function mainEntryImports(file: string): string[] {
  const names: string[] = [];
  const specText = (node: ts.ImportDeclaration | ts.ExportDeclaration) =>
    node.moduleSpecifier !== undefined &&
    ts.isStringLiteral(node.moduleSpecifier)
      ? node.moduleSpecifier.text
      : null;
  for (const st of parseModule(file, fs.readFileSync(file, "utf8"))
    .statements) {
    const from =
      ts.isImportDeclaration(st) || ts.isExportDeclaration(st)
        ? specText(st)
        : null;
    if (from !== CORE_MAIN) continue;
    if (ts.isImportDeclaration(st)) {
      const clause = st.importClause;
      if (clause === undefined || clause.isTypeOnly) continue;
      if (clause.name !== undefined) names.push("default");
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const s of clause.namedBindings.elements) {
          if (!s.isTypeOnly) names.push((s.propertyName ?? s.name).text);
        }
      }
    } else if (
      !st.isTypeOnly &&
      st.exportClause &&
      ts.isNamedExports(st.exportClause)
    ) {
      for (const s of st.exportClause.elements) {
        if (!s.isTypeOnly) names.push((s.propertyName ?? s.name).text);
      }
    }
  }
  return names;
}

/** 剥掉表达式外层的括号 / `as` / 非空断言等包装 */
function unwrapExpression(node: ts.Expression): ts.Expression {
  let cur = node;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isNonNullExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur) ||
    ts.isTypeAssertionExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
}

/** 冒烟脚本写 core-shim.mjs 的那一行——
 *  writeFileSync(path.join(hooksDir, "core-shim.mjs"), [ … ].join("\n"))：
 *  取数组字面量里的字符串项（每项是 shim 的一行）。取不到返回空数组 */
function shimLines(script: string): string[] {
  let lines: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "writeFileSync" &&
      node.arguments[0] !== undefined &&
      ts.isCallExpression(node.arguments[0]) &&
      node.arguments[0].arguments.some(
        (arg) => ts.isStringLiteral(arg) && arg.text === "core-shim.mjs",
      ) &&
      node.arguments[1] !== undefined
    ) {
      const joined = unwrapExpression(node.arguments[1]);
      if (
        ts.isCallExpression(joined) &&
        ts.isPropertyAccessExpression(joined.expression) &&
        joined.expression.name.text === "join"
      ) {
        const array = unwrapExpression(joined.expression.expression);
        if (ts.isArrayLiteralExpression(array)) {
          lines = array.elements.flatMap((el) =>
            ts.isStringLiteral(el) ? [el.text] : [],
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parseModule(ENTRY, script));
  return lines;
}

describe("uitest E2E 冒烟的运行时模块图", () => {
  const script = fs.readFileSync(path.join(DESKTOP_ROOT, ENTRY), "utf8");
  const stubbed = new Set(
    [...script.matchAll(/desktopFileUrl\(\s*"([^"]+)"/g)].map((m) =>
      slashPath(path.normalize(m[1])),
    ),
  );
  const copiedSources = new Set(
    Object.values(COPIED_DESKTOP).map((rel) => slashPath(path.normalize(rel))),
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

  it("运行时闭包对 @tianshu/core 主入口的具名导入都由 core shim 提供（缺导出 = node 链接期 SyntaxError，整套冒烟 0 条 PASS）", () => {
    // 冒烟按 basename 把 copyCoreFile 的源文件落进 hooksDir，shim 的
    // `export * from "./x.ts"` 即指那份拷贝件；拷贝件里再出现的相对再导出
    // 回源码树解析（导出面与 import 改写无关）
    const copyByBasename = new Map(
      coreRoots.map((root) => [path.basename(root), root] as const),
    );
    const resolve = (fromFile: string, spec: string): string | null =>
      fromFile === SHIM_FILE
        ? (copyByBasename.get(path.basename(spec)) ?? null)
        : resolveRelative(fromFile, spec);
    // 自检：shim 源码取到了（冒烟改了写法而 shimLines 没跟上时，下面两条断言
    // 会拿空提供面去比、整片假红——不如红在这里点名）
    const lines = shimLines(script);
    expect(
      lines.length,
      "没从冒烟脚本取到 core-shim.mjs 的源码（写法变了？shimLines 要跟着改）",
    ).toBeGreaterThan(0);
    const shim = lines.join("\n");
    const { provided, unresolvedStars } = providedExports(
      shim,
      SHIM_FILE,
      resolve,
    );
    // shim 链上出现指向裸包的 `export *`（或别的解析不出文件的说明符）：
    // 这里不展开、提供面就少一截，断言会假红——点名让人来扩守卫
    expect(
      unresolvedStars,
      "shim 链上有守卫不展开的 export * from（裸包说明符 / 解析落空）",
    ).toEqual([]);
    const unprovided = [...desktop.files, ...coreFiles]
      .flatMap((file) => mainEntryImports(file).map((name) => ({ file, name })))
      .filter(({ name }) => !provided.has(name))
      .map(({ file, name }) => `${repoRel(file)} → ${name}`);
    expect(
      unprovided,
      "闭包自 @tianshu/core 主入口具名导入、但 core shim 不提供的名字（导入方 → 名字）",
    ).toEqual([]);
  }, 30_000);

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
      (rel) => !stubbed.has(slashPath(path.normalize(rel))),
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
