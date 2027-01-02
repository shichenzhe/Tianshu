// 豁免指令判定（读源码文本的守护测试）：每条 ESLint 指令注释都只能是单行形态
// （eslint-disable-next-line / eslint-disable-line <规则…> -- <理由>），块级（含
// 写在块注释里的）、裸的、eslint-enable 一律报。取注释按 ESLint 认指令的口径：
// 一条注释去掉定界符与前导空白之后以 eslint-disable / eslint-enable 开头才是
// 指令注释——块注释带状态地逐段判——判的是开段之后首行有字的那一行（之后各行
// 不再当指令判；散文里提到的都不算），行注释逐处判。判定逐行走、不认字符串与
// 正则字面量（字符串里的注释起始照样当注释判——只会多报）。已知比 ESLint
// （9.39 实测）严：块注释首行正文前导的 * 也剥掉再判（`/*⏎ * eslint-disable
// … */` 对 ESLint 不是指令、对守护算）；指令必须带规则名与理由；理由必须与
// 规则名同在一行（ESLint 认跨行的理由）；eslint-enable 一律报。
import { readFileSync } from 'node:fs';
import { listSourceFiles } from './source-files';

/** 一条不合规的豁免指令：守护测试的失败输出按它点名文件、行、原文与原因 */
export interface DirectiveOffence {
  file: string;
  /** 行号（从 1 起）：指令关键字所在的那一行（块注释跨行时不是注释起始行） */
  line: number;
  /** 指令正文（定界符与前导的 * 与空白已去掉，到行尾或闭合定界符为止） */
  text: string;
  /** 不合规的原因：块级 / 文件级豁免、没有规则名、没有理由、eslint-enable */
  reason: string;
}

/** 块注释态（逐行传递）：inBlock = 本行起始于块注释内；spoken = 当前这段块注释
 * 已经有过首行有字的行（之后各行不再当指令判） */
interface BlockState {
  inBlock: boolean;
  spoken: boolean;
}

interface BlockWalk {
  /** 本行里块注释首行正文中是指令的 */
  texts: string[];
  next: BlockState;
}

/** 一行里的不合规指令（不带文件名） */
interface LineOffence {
  line: number;
  text: string;
  reason: string;
}

/** 行注释里的指令：行内 // 紧贴（可夹空白）的 eslint-disable / eslint-enable，
 * 关键字之后到行尾（第 1 组：开头两词之一；第 2 组：其余）。不锚 `$`：U+2028 /
 * U+2029 / 裸回车也是行尾，`.` 本就不跨它们，锚上反而让整条在它们前面失配 */
const LINE_DIRECTIVE = /\/\/\s*(eslint-disable|eslint-enable)(.*)/g;
// 行内的块注释定界符（第 0 组：开段的或关段的那两个字符）
const DELIMITERS = /\/\*|\*\//g;
/** 指令注释：正文以这两个词之一起头（散文里提到不算） */
const DIRECTIVE_HEAD = /^eslint-(?:disable|enable)/;
/** 形态：-next-line 或 -line（后面是空白或行尾） */
const LINE_FORM = /^(-next-line|-line)(?=\s|$)/;
/** 规则名：a/b、c-d、@typescript-eslint/require-await */
const RULE_NAME = /^[A-Za-z@][\w@/-]*$/;
const DISABLE_HEAD = 'eslint-disable';
const ENABLE_HEAD = 'eslint-enable';

const BLOCK_LEVEL_REASON = '块级 / 文件级豁免：须写成 -next-line 或 -line 形态';
const NO_RULE_REASON = '没有规则名：-- 之前至少列一条规则';
const NO_REASON_REASON = '没有理由：-- 之后须有非空文本';
const ENABLE_REASON = 'eslint-enable 不允许：成对的块级豁免已禁止';

/**
 * 扫描源码文本，返回不合规的豁免指令：逐行走，行注释里每处指令与块注释首行
 * 有字的正文各判一次——disable 须是 -next-line / -line 形态、至少列一条规则名、
 * -- 之后有非空理由；eslint-enable 一律报。
 */
export function findOffendingDirectives(
  source: string,
  file: string,
): DirectiveOffence[] {
  return judgeLines(source.split(/\r?\n/)).map((offence) => ({
    file,
    ...offence,
  }));
}

/** 扫描 roots 下的源码文件（清单来自 listSourceFiles；scanned = 文件数） */
export function scanLintDirectives(
  roots: string[],
  skipFiles: string[],
): { offences: DirectiveOffence[]; scanned: number } {
  const files = listSourceFiles(roots, skipFiles);
  const offences = files.flatMap((file) =>
    findOffendingDirectives(readFileSync(file, 'utf8'), file),
  );
  return { offences, scanned: files.length };
}

/** 逐行判：每行取行注释里的指令与块注释首行正文里的指令，块注释态跨行传递 */
function judgeLines(lines: string[]): LineOffence[] {
  const offences: LineOffence[] = [];
  let state: BlockState = { inBlock: false, spoken: false };
  lines.forEach((line, index) => {
    const walked = blockDirectives(line, state);
    state = walked.next;
    for (const text of [...lineDirectives(line), ...walked.texts]) {
      const reason = judgeDirective(text);
      if (reason !== null) offences.push({ line: index + 1, text, reason });
    }
  });
  return offences;
}

/** 行注释里的指令正文（按出现次序） */
function lineDirectives(line: string): string[] {
  return [...line.matchAll(LINE_DIRECTIVE)].map((match) =>
    `${match[1]}${match[2]}`.trim(),
  );
}

// 一行里的块注释：定界符按序处理，每个定界符都先收掉当前这段的首行正文——
// 开段的 /* 重开一段（spoken 归零，嵌在正文里的也算重开：块注释态不认字符串，
// 重开只会把后面的行再多判一遍），其后的关段定界符关掉；一段的首行有字的正文
// 到关段定界符或行尾为止，里面是指令的收进 texts。
function blockDirectives(line: string, state: BlockState): BlockWalk {
  const texts: string[] = [];
  const next = { ...state };
  let runStart = next.inBlock ? 0 : -1;
  for (const delimiter of line.matchAll(DELIMITERS)) {
    if (next.inBlock) {
      texts.push(...headDirectives(line, runStart, delimiter.index, next));
    }
    next.inBlock = delimiter[0] === '/*';
    next.spoken = false;
    runStart = delimiter.index + 2;
  }
  if (next.inBlock) {
    texts.push(...headDirectives(line, runStart, line.length, next));
  }
  return { texts, next };
}

/** 一段块注释正文 [start, end) 是这段的首行有字的行时，返回其中是指令的正文
 * （只有 * 与空白 = 还没有字，spoken 不动）；这段已经有过首行则不算 */
function headDirectives(
  line: string,
  start: number,
  end: number,
  state: BlockState,
): string[] {
  if (state.spoken) return [];
  const head = line
    .slice(start, end)
    .replace(/^[\s*]+/, '')
    .trim();
  if (head === '') return [];
  state.spoken = true;
  return DIRECTIVE_HEAD.test(head) ? [head] : [];
}

/** 指令注释的判定：合规返回 null，否则返回不合规的原因（只记最先命中的一条） */
function judgeDirective(text: string): string | null {
  if (text.startsWith(ENABLE_HEAD)) return ENABLE_REASON;
  return judgeDisable(text.slice(DISABLE_HEAD.length));
}

/** disable 指令的判定：合规返回 null，否则返回不合规的原因（只记最先命中的一条） */
function judgeDisable(rest: string): string | null {
  const form = LINE_FORM.exec(rest);
  if (form === null) {
    return BLOCK_LEVEL_REASON;
  }
  const body = rest.slice(form[0].length);
  const separator = body.indexOf('--');
  const ruleList = (separator === -1 ? body : body.slice(0, separator))
    .split(',')
    .map((rule) => rule.trim())
    .filter((rule) => rule !== '');
  if (ruleList.length === 0 || ruleList.some((rule) => !RULE_NAME.test(rule))) {
    return NO_RULE_REASON;
  }
  const reason = separator === -1 ? '' : body.slice(separator + 2).trim();
  return reason === '' ? NO_REASON_REASON : null;
}
