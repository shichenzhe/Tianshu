// 说明符的提取与判定（读源码文本的守护测试，纯函数、不依赖 TypeScript）：
// 先认字符串地剥掉注释（换行原样保留，行号与下标不变），再在剥过注释的文本上
// 取 import / export … from '…'、import('…')、require('…')、裸 import '…' 四类
// 出现处的说明符，按包名查声明集；解析到的声明来源包（不自带类型的包，声明在
// @types/<包>）同样要在声明集里。真实目录树的文件清单来自 helpers/source-files。
// 第四条规则（LD 批，台账 P2-2）：不随镜像安装的 external 包在 src 下只许类型
// import 或动态加载（import() / require()）——静态值 import 一律违规。
// 第四条规则的已知边界（LD 批终审修复波，台账 P2-2；现树都没有被它们放过的
// 违规）：模块顶层的 require('x') 被当作动态加载放行（esbuild 同样会把它提到
// bundle 顶层）；require.resolve('x') 不计；只有通配形态的 external（如
// @mikro-orm/*）被 bundleExternals() 整个滤掉。
import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { listSourceFiles } from './source-files';

/** 一处出现：说明符原文、是否 import type / export type 写法、是否动态
 * import('…') / require('…')、在剥过注释的文本里的下标 */
export interface ImportSite {
  specifier: string;
  typeOnly: boolean;
  /** 动态 import('…') / require('…') 为 true；import … from / export … from /
   * 裸 import '…' 为 false */
  dynamic: boolean;
  /** 说明符的起始下标（起始引号的下标；剥过注释的文本与原文等长，下标通用） */
  index: number;
}

/** 一处不合规：包名与最先命中的那条规则 */
export interface ImportVerdict {
  packageName: string;
  /** unresolved = 本机解析不到；undeclared = 值写法的 import 没声明包本身，或
   * import type 连包与 @types/<包> 都没声明；provider-undeclared = 声明所在
   * 的包（@types/<包> 那类）没声明 */
  reason: 'unresolved' | 'undeclared' | 'provider-undeclared';
}

export interface UndeclaredImport extends ImportVerdict {
  file: string;
  /** 行号（从 1 起） */
  line: number;
  specifier: string;
}

export interface ImportScan {
  offences: UndeclaredImport[];
  /** 真实目录树里解析到的声明来源包（去重、排序） */
  providers: string[];
  /** 扫过的文件数 */
  scanned: number;
}

/** 说明符 → 声明来源包（解析不到回 null） */
export type ProviderResolver = (specifier: string) => string | null;

// import / export … from '…'：import 与 from 之间的子句不含引号与分号（子句
// 里只有绑定额与大括号）；import type / export type 开头的记 typeOnly，子句里
// 单独的 type 修饰（import { type A }）不算——那仍是值写法的 import
const FROM_CLAUSE =
  /(?:^|[^\w$])(?:import|export)\s+(type\s+)?[^'"`;]*?\bfrom\s*(['"])([^'"\n]+)\2/g;
/** 动态 import('…') 与 require('…')（都按值写法算） */
const CALL_LIKE = /\b(?:import|require)\s*\(\s*(['"])([^'"\n]+)\1/g;
/** 裸 import '…'（副作用导入） */
const BARE_IMPORT = /(?:^|[^\w$])import\s*(['"])([^'"\n]+)\1/g;

export function packageNameOf(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** 内部说明符：相对路径、src/ 前缀（tsconfig 的 baseUrl 别名）、Node 内建 */
export function isInternalSpecifier(specifier: string): boolean {
  return (
    specifier.startsWith('.') ||
    specifier === 'src' ||
    specifier.startsWith('src/') ||
    isBuiltin(specifier)
  );
}

/**
 * 依次判三条（一处出现只记最先命中的一条）：解析不到报 unresolved；声明要求
 * 不满足报 undeclared（值写法的 import 要包名在声明集里，import type 的包名或
 * @types/<包名> 在即可）；声明来源包既不是包名本身也不在声明集里报
 * provider-undeclared。合规回 null。
 */
export function judgeSpecifier(
  specifier: string,
  typeOnly: boolean,
  declared: ReadonlySet<string>,
  provider: string | null,
): ImportVerdict | null {
  const packageName = packageNameOf(specifier);
  if (provider === null) return { packageName, reason: 'unresolved' };
  if (!isDeclared(packageName, typeOnly, declared)) {
    return { packageName, reason: 'undeclared' };
  }
  if (provider !== packageName && !declared.has(provider)) {
    return { packageName, reason: 'provider-undeclared' };
  }
  return null;
}

function isDeclared(
  packageName: string,
  typeOnly: boolean,
  declared: ReadonlySet<string>,
): boolean {
  if (declared.has(packageName)) return true;
  // TypeScript 对非相对模块名先找 @types/<名>：类型 import 只需要类型在
  return typeOnly && declared.has(`@types/${packageName}`);
}

/**
 * 剥注释：只在代码态里把行注释（到行尾）与块注释（到闭合定界符）换成等长空白
 * （换行原样留着，行号与下标不变）。认单引号 / 双引号 / 模板字面量（含 ${ … }
 * 嵌套与反斜杠转义），字符串里的注释起始不算注释，注释里的引号也不开字符串。
 * 不认正则字面量——`/^https?:\/\//` 收尾的 `//` 会开行注释、`/['"]/` 里的引号
 * 会翻字符串态；现树无漏（与 TypeScript 词法扫描交叉核对过），属已知边界。
 */
export function stripComments(source: string): string {
  const mask = commentMask(source);
  return source
    .split('')
    .map((char, index) => (mask[index] && char !== '\n' ? ' ' : char))
    .join('');
}

/** 每个字符是否在注释里（与原文等长） */
function commentMask(source: string): boolean[] {
  const mask: boolean[] = [];
  const state: ScanState = { mode: 'code', templates: [], braces: 0 };
  let i = 0;
  while (i < source.length) {
    const step = stepScanner(state, source, i);
    for (let k = 0; k < step.width; k++) mask.push(step.comment);
    i += step.width;
  }
  return mask;
}

type ScanMode = 'code' | 'line' | 'block' | "'" | '"' | '`';
interface ScanState {
  mode: ScanMode;
  /** 各层未闭合的 ${ … } 进入时的花括号深度（模板字面量可嵌套） */
  templates: number[];
  /** 当前代码区的花括号深度 */
  braces: number;
}
/** 一次扫描消费的片段：宽度（转义序列与 ${ 为 2）与它是否在注释里 */
interface ScanStep {
  width: number;
  comment: boolean;
}

const code = (width: number): ScanStep => ({ width, comment: false });
const comment = (width: number): ScanStep => ({ width, comment: true });

function stepScanner(state: ScanState, source: string, i: number): ScanStep {
  const char = source.charAt(i);
  const pair = source.slice(i, i + 2);
  if (state.mode === 'line' || state.mode === 'block') {
    return stepComment(state, char, pair);
  }
  return state.mode === 'code'
    ? stepCode(state, char, pair)
    : stepString(state, char, pair);
}

/** 行注释到换行为止（换行本身不算注释）；块注释到闭合定界符为止 */
function stepComment(state: ScanState, char: string, pair: string): ScanStep {
  if (state.mode === 'line') {
    if (char === '\n') state.mode = 'code';
    return char === '\n' ? code(1) : comment(1);
  }
  if (pair === '*/') state.mode = 'code';
  return pair === '*/' ? comment(2) : comment(1);
}

/** 代码态：注释起始、花括号深度、字符串起始 */
function stepCode(state: ScanState, char: string, pair: string): ScanStep {
  if (pair === '//' || pair === '/*') {
    state.mode = pair === '//' ? 'line' : 'block';
    return comment(2);
  }
  if (char === '{') state.braces++;
  if (char === '}') closeBrace(state);
  if (char === "'" || char === '"' || char === '`') state.mode = char;
  return code(1);
}

/** 花括号闭合：回到最内层 ${ … } 进入时的深度，就是闭合了模板占位 */
function closeBrace(state: ScanState): void {
  const innermost = state.templates[state.templates.length - 1];
  if (state.templates.length > 0 && state.braces === innermost) {
    state.templates.pop();
    state.mode = '`';
  } else if (state.braces > 0) {
    state.braces--;
  }
}

/** 字符串 / 模板字面量：反斜杠转义连后一个字符一起跳过；模板里的 ${ 回到代码态 */
function stepString(state: ScanState, char: string, pair: string): ScanStep {
  if (char === '\\') return code(2);
  if (state.mode === '`' && pair === '${') {
    state.templates.push(state.braces);
    state.mode = 'code';
    return code(2);
  }
  if (char === state.mode) state.mode = 'code';
  return code(1);
}

/** 一处出现处的说明符与位置：三个匹配都以闭合引号收尾，末尾回退闭合引号、
 * 说明符与起始引号，下标落在起始引号上（夹具按 index 切出 '说明符' 钉住） */
function siteOf(
  match: RegExpExecArray,
  group: number,
  typeOnly: boolean,
  dynamic: boolean,
): ImportSite {
  return {
    specifier: match[group],
    typeOnly,
    dynamic,
    index: match.index + match[0].length - match[group].length - 2,
  };
}

/** 取四类出现处的说明符（含内部说明符；按出现次序） */
export function extractImportSpecifiers(source: string): ImportSite[] {
  const text = stripComments(source);
  return [
    ...[...text.matchAll(FROM_CLAUSE)].map((m) =>
      siteOf(m, 3, m[1] !== undefined, false),
    ),
    ...[...text.matchAll(CALL_LIKE)].map((m) => siteOf(m, 2, false, true)),
    ...[...text.matchAll(BARE_IMPORT)].map((m) => siteOf(m, 2, false, false)),
  ].sort((a, b) => a.index - b.index);
}

function externalSites(source: string): ImportSite[] {
  return extractImportSpecifiers(source).filter(
    (site) => !isInternalSpecifier(site.specifier),
  );
}

/** 一处静态值 import：文件、行号、说明符 */
export interface StaticImportOffence {
  file: string;
  line: number;
  specifier: string;
}

function staticValueSites(source: string): ImportSite[] {
  return externalSites(source).filter(
    (site) => !site.typeOnly && !site.dynamic,
  );
}

/** 说明符被 packages 覆盖：整条说明符在集合里，或它的包名在集合里（带子路径的
 * external 只禁那一个子路径，包本身的其它入口不受影响） */
function coveredBy(packages: ReadonlySet<string>, specifier: string): boolean {
  return packages.has(specifier) || packages.has(packageNameOf(specifier));
}

/** 不带解析器的入口（供夹具）：静态值 import 里被 packages 覆盖的说明符（去重、
 * 按出现次序） */
export function findStaticImportsOf(
  source: string,
  packages: ReadonlySet<string>,
): string[] {
  return [
    ...new Set(
      staticValueSites(source)
        .filter((site) => coveredBy(packages, site.specifier))
        .map((site) => site.specifier),
    ),
  ];
}

/** 扫描 roots 下的源码文件：静态值 import 了 packages 里任一个包的出现处 */
export function scanStaticImportsOf(
  roots: string[],
  packages: ReadonlySet<string>,
  skipFiles: string[] = [],
): StaticImportOffence[] {
  return listSourceFiles(roots, skipFiles).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return staticValueSites(source)
      .filter((site) => coveredBy(packages, site.specifier))
      .map((site) => ({
        file,
        line: lineOf(source, site.index),
        specifier: site.specifier,
      }));
  });
}

/**
 * 不带解析器的入口（供夹具）：声明来源包按包名本身算，返回不合规的包名
 * （去重、按出现次序）。
 */
export function findUndeclaredImports(
  source: string,
  declared: ReadonlySet<string>,
): string[] {
  const offenders = externalSites(source).map((site) =>
    judgeSpecifier(
      site.specifier,
      site.typeOnly,
      declared,
      packageNameOf(site.specifier),
    ),
  );
  return [
    ...new Set(
      offenders.flatMap((verdict) => (verdict ? [verdict.packageName] : [])),
    ),
  ];
}

/**
 * 扫描 roots 下的源码文件（清单来自 listSourceFiles）：每处外部说明符经 resolve
 * 查声明来源包并判定；providers 是解析到的声明来源包的去重排序列表。
 */
export function scanUndeclaredImports(
  roots: string[],
  declared: ReadonlySet<string>,
  resolve: ProviderResolver,
  skipFiles: string[] = [],
): ImportScan {
  const providers = new Set<string>();
  const recording: ProviderResolver = (specifier) => {
    const provider = resolve(specifier);
    if (provider !== null) providers.add(provider);
    return provider;
  };
  const files = listSourceFiles(roots, skipFiles);
  const offences = files.flatMap((file) =>
    judgeFile(file, declared, recording),
  );
  return { offences, providers: [...providers].sort(), scanned: files.length };
}

/** 单个文件的不合规出现处（带行号） */
function judgeFile(
  file: string,
  declared: ReadonlySet<string>,
  resolve: ProviderResolver,
): UndeclaredImport[] {
  const source = readFileSync(file, 'utf8');
  return externalSites(source).flatMap((site) => {
    const verdict = judgeSpecifier(
      site.specifier,
      site.typeOnly,
      declared,
      resolve(site.specifier),
    );
    return verdict === null ? [] : [offenceOf(file, source, site, verdict)];
  });
}

function offenceOf(
  file: string,
  source: string,
  site: ImportSite,
  verdict: ImportVerdict,
): UndeclaredImport {
  return {
    ...verdict,
    file,
    line: lineOf(source, site.index),
    specifier: site.specifier,
  };
}

/** 下标 index 所在的行号（从 1 起） */
function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}
