// 豁免指令判定（读源码文本的守护测试）：逐行找注释起始（// 或 /*，后可跟空白）
// 紧贴的 disable 关键字——ESLint 只认这两种起始（/** 与文档注释行里的同样文字
// 不是指令，以 ESLint 9 实测），口径与之一致。
import { readFileSync } from 'node:fs';
import { listSourceFiles } from './source-files';

/** 一条不合规的豁免指令：守护测试的失败输出按它点名文件、行、原文与原因 */
export interface DirectiveOffence {
  file: string;
  /** 行号（从 1 起） */
  line: number;
  /** 该行原文（去首尾空白） */
  text: string;
  /** 不合规的原因：块级 / 文件级豁免、没有规则名、没有理由、eslint-enable */
  reason: string;
}

/** 行注释里的 disable 指令：关键字之后到行尾（第 1 组） */
const LINE_DISABLE = /\/\/\s*eslint-disable(.*$)/g;
/** 块注释里的 disable 指令：关键字之后到闭合定界符为止，没闭合就到行尾（第 1 组） */
const BLOCK_DISABLE = /\/\*\s*eslint-disable(.*?)(?:\*\/|$)/g;
const ENABLE_KEYWORD = /eslint-enable/g;
/** 形态：-next-line 或 -line（后面是空白或行尾） */
const LINE_FORM = /^(-next-line|-line)(?=\s|$)/;
/** 规则名：a/b、c-d、@typescript-eslint/require-await */
const RULE_NAME = /^[A-Za-z@][\w@/-]*$/;

const BLOCK_LEVEL_REASON = '块级 / 文件级豁免：须写成 -next-line 或 -line 形态';
const NO_RULE_REASON = '没有规则名：-- 之前至少列一条规则';
const NO_REASON_REASON = '没有理由：-- 之后须有非空文本';
const ENABLE_REASON = 'eslint-enable 不允许：成对的块级豁免已禁止';

/**
 * 逐行扫描源码文本，返回不合规的豁免指令：disable 须是 -next-line / -line
 * 形态、至少列一条规则名、-- 之后有非空理由；行内任何 eslint-enable 都报。
 */
export function findOffendingDirectives(
  source: string,
  file: string,
): DirectiveOffence[] {
  return source
    .split(/\r?\n/)
    .flatMap((line, index) =>
      judgeLine(line).map((offence) => ({ file, line: index + 1, ...offence })),
    );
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

/** 一行的全部不合规指令（行内每处出现各判一次） */
function judgeLine(line: string): Array<{ text: string; reason: string }> {
  const text = line.trim();
  const enables = [...line.matchAll(ENABLE_KEYWORD)].map(() => ({
    text,
    reason: ENABLE_REASON,
  }));
  const disables = disableRests(line).flatMap((rest) => {
    const reason = judgeDisable(rest);
    return reason === null ? [] : [{ text, reason }];
  });
  return [...enables, ...disables];
}

/** 一行里每处 disable 指令在关键字之后的文本 */
function disableRests(line: string): string[] {
  const heads = [
    ...line.matchAll(LINE_DISABLE),
    ...line.matchAll(BLOCK_DISABLE),
  ];
  return heads.map((head) => head[1]);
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
