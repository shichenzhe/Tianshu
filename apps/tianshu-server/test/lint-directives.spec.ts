// 豁免指令守护测试（读源码文本，不起 eslint）：src 与 test 下每条豁免都必须是
// 逐行的（-next-line / -line）、至少列一条规则名、`--` 之后有非空理由——文件级 /
// 块级豁免（含写在块注释里、关键字在后续行的）、裸 disable、成对的 enable 一律
// 红。判定是纯函数（helpers/lint-directives），文件清单来自 helpers/source-files。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  findOffendingDirectives,
  scanLintDirectives,
} from './helpers/lint-directives';
import { listSourceFiles } from './helpers/source-files';

// jest 的 rootDir 是 test、本文件在 test 根下：路径从 __dirname 解析，不依赖 cwd
const SRC = path.resolve(__dirname, '..', 'src');
const TEST = __dirname;
// 本文件与判定助手里有非法样例字符串（夹具 / 正则），不入扫描
const SKIP_FILES = [
  __filename,
  path.resolve(__dirname, 'helpers', 'lint-directives.ts'),
];

const offencesOf = (fixture: string) =>
  findOffendingDirectives(fixture, 'f.ts');

describe('豁免指令守护：夹具（findOffendingDirectives）', () => {
  it('1. 行注释 next-line，带规则名与理由 → 合规', () => {
    expect(
      offencesOf(
        '// eslint-disable-next-line @typescript-eslint/require-await -- 镜像形态',
      ),
    ).toEqual([]);
  });

  it('2. 块注释 next-line，带规则名与理由 → 合规（块注释形态不误伤）', () => {
    expect(
      offencesOf('/* eslint-disable-next-line no-base-to-string -- 断言面 */'),
    ).toEqual([]);
  });

  it('3. eslint-disable-line，带规则名与理由 → 合规', () => {
    expect(
      offencesOf('// eslint-disable-line prefer-const -- 先占位后改写'),
    ).toEqual([]);
  });

  it('4. 块级豁免 → 一条，reason 含「块级」', () => {
    const offences = offencesOf(
      '/* eslint-disable @typescript-eslint/no-unsafe-call */',
    );
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('块级');
    expect(offences[0].file).toBe('f.ts');
    expect(offences[0].line).toBe(1);
  });

  it('5. 有规则名、没有理由 → 一条，reason 含「理由」', () => {
    const offences = offencesOf(
      '// eslint-disable-next-line @typescript-eslint/require-await',
    );
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('理由');
  });

  it('6. `--` 之后只有空白（理由为空）→ 一条，reason 含「理由」', () => {
    const offences = offencesOf(
      '// eslint-disable-next-line @typescript-eslint/require-await -- ',
    );
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('理由');
  });

  it('7. `--` 之前没有规则名 → 一条，reason 含「规则」', () => {
    const offences = offencesOf('// eslint-disable-next-line  -- 理由');
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('规则');
  });

  it('8. 裸 eslint-disable → 一条', () => {
    expect(offencesOf('// eslint-disable')).toHaveLength(1);
  });

  it('9. eslint-enable → 一条，reason 含「eslint-enable」', () => {
    const offences = offencesOf(
      '/* eslint-enable @typescript-eslint/no-unsafe-call */',
    );
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('eslint-enable');
  });

  it('10. 同一行两条指令（一条合规、一条无理由）→ 恰一条，line 是那一行', () => {
    const fixture = [
      'const ok = 1;',
      '/* eslint-disable-next-line a/b -- 理由 */ foo(); // eslint-disable-line c-d',
    ].join('\n');
    const offences = offencesOf(fixture);
    expect(offences).toHaveLength(1);
    expect(offences[0].line).toBe(2);
    expect(offences[0].reason).toContain('理由');
  });

  it('11. 一条指令列两条规则 → 合规', () => {
    expect(offencesOf('// eslint-disable-next-line a/b, c-d -- 理由')).toEqual(
      [],
    );
  });

  it('12. 文档注释里的文字（前面没有 // 或 /* 紧贴）→ 不算指令', () => {
    const fixture = [
      '/**',
      ' * 豁免写法见 eslint-disable-next-line',
      ' */',
    ].join('\n');
    expect(offencesOf(fixture)).toEqual([]);
  });

  it('13. 块注释里关键字在后续行的块级豁免（ESLint 认并生效）→ 一条，块级，line 是关键字所在行', () => {
    const fixture = [
      'const a = JSON.parse(x);',
      '/*',
      ' eslint-disable @typescript-eslint/no-unsafe-assignment',
      '*/',
    ].join('\n');
    const offences = offencesOf(fixture);
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('块级');
    expect(offences[0].line).toBe(3);
    expect(offences[0].text).toBe(
      'eslint-disable @typescript-eslint/no-unsafe-assignment',
    );
  });

  it('14. 块注释里的裸 eslint-disable-next-line（ESLint 认并生效）→ 一条，reason 含「规则」', () => {
    const fixture = ['/*', ' eslint-disable-next-line', '*/'].join('\n');
    const offences = offencesOf(fixture);
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('规则');
    expect(offences[0].line).toBe(2);
  });

  it('15. 每行带 ` * ` 前缀的块级形态 → 一条，块级（比 ESLint 严：它不认这个形态）', () => {
    const fixture = ['/*', ' * eslint-disable no-undef', ' */'].join('\n');
    const offences = offencesOf(fixture);
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('块级');
    expect(offences[0].text).toBe('eslint-disable no-undef');
  });

  it('16. 块注释后续行的 eslint-enable → 一条，reason 含「eslint-enable」', () => {
    const fixture = ['/*', ' eslint-enable no-undef', '*/'].join('\n');
    const offences = offencesOf(fixture);
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('eslint-enable');
    expect(offences[0].line).toBe(2);
  });

  it('17. 散文里提到 eslint-enable（注释不以它开头：行注释 / 块注释首行 / 块注释后续行）→ 不算指令', () => {
    const fixture = [
      '// 成对的 eslint-enable 已禁止',
      '/* 成对的 eslint-enable 已禁止 */',
      '/*',
      ' * 成对的 eslint-enable 已禁止',
      ' */',
    ].join('\n');
    expect(offencesOf(fixture)).toEqual([]);
  });

  it('18. 块注释跨行、首行就带规则名与理由 → 合规（判的是首行有字的那一行）', () => {
    expect(offencesOf('/*\n eslint-disable-next-line a/b -- 理由\n*/')).toEqual(
      [],
    );
    expect(
      offencesOf('/**\n * eslint-disable-next-line a/b, c-d -- 理由\n */'),
    ).toEqual([]);
  });

  it('19. 块注释首行是散文、后续行才出现 eslint-disable → 不算指令（ESLint 同样不认）', () => {
    const fixture = [
      '/* 旧写法：',
      ' eslint-disable @typescript-eslint/no-unsafe-call',
      ' 是整块豁免，已禁止 */',
    ].join('\n');
    expect(offencesOf(fixture)).toEqual([]);
  });

  it('20. 字符串里的 /* 造成的假块注释态不遮住后面真的多行块级豁免 → 一条，line 是关键字所在行', () => {
    const fixture = [
      "const opener = '/*';",
      'const next = 1;',
      '/*',
      ' eslint-disable no-undef',
      '*/',
    ].join('\n');
    const offences = offencesOf(fixture);
    expect(offences).toHaveLength(1);
    expect(offences[0].line).toBe(4);
    expect(offences[0].reason).toContain('块级');
  });

  it('21. 字符串里的 // 不吞同一行后面的指令（逐行网不认字符串）→ 一条，reason 含「理由」', () => {
    const offences = offencesOf(
      "const url = 'http://x'; foo(); // eslint-disable-line c-d",
    );
    expect(offences).toHaveLength(1);
    expect(offences[0].reason).toContain('理由');
  });

  it('22. 块注释开在同行的代码之后，关键字在下一行 → 一条，块级', () => {
    const fixture = ['foo(); /*', ' eslint-disable no-undef', '*/'].join('\n');
    const offences = offencesOf(fixture);
    expect(offences).toHaveLength(1);
    expect(offences[0].line).toBe(2);
    expect(offences[0].reason).toContain('块级');
  });

  it('23. 行终止符是 U+2028 / U+2029 / 裸回车（CR）的裸 next-line → 各一条（`.` 不跨这些字符、`$` 又到不了行尾——带 `$` 时整条不匹配、漏报）', () => {
    for (const terminator of ['\u2028', '\u2029', '\r']) {
      const offences = offencesOf(
        `const a = 1; // eslint-disable-next-line${terminator}A();`,
      );
      expect(offences).toHaveLength(1);
      expect(offences[0].line).toBe(1);
      expect(offences[0].reason).toContain('规则');
    }
  });

  it('24. 块注释里理由写在后续行 → 一条「没有理由」（ESLint 认跨行理由——比它严）', () => {
    const offences = offencesOf(
      '/*\n eslint-disable-next-line a/b\n -- 理由\n*/',
    );
    expect(offences).toHaveLength(1);
    expect(offences[0].line).toBe(2);
    expect(offences[0].reason).toContain('理由');
  });
});

/** 临时目录里铺一棵树：三个该跳过的目录、一层嵌套、四种扩展名 */
function makeTree(root: string): void {
  for (const dir of ['generated', 'node_modules', 'dist', 'nested']) {
    mkdirSync(path.join(root, dir));
  }
  for (const file of [
    'b.ts',
    'a.mts',
    'c.cts',
    'd.js',
    'generated/x.ts',
    'node_modules/y.ts',
    'dist/z.ts',
    'nested/w.ts',
  ]) {
    writeFileSync(path.join(root, file), '');
  }
}

describe('源码文件清单（listSourceFiles）', () => {
  it('只列 .ts / .mts / .cts，跳过 generated / node_modules / dist 目录与 skipFiles，返回排序后的绝对路径', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'tianshu-source-files-'));
    try {
      makeTree(root);
      const listed = listSourceFiles([root], [path.join(root, 'a.mts')]);
      expect(listed).toEqual([
        path.join(root, 'b.ts'),
        path.join(root, 'c.cts'),
        path.join(root, 'nested', 'w.ts'),
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('根目录不存在 → 抛带路径的错误（扫错目录要大声失败，不能静默返回空）', () => {
    const missing = path.join(TEST, 'no-such-dir');
    expect(() => listSourceFiles([missing])).toThrow(missing);
    expect(() => scanLintDirectives([missing], [])).toThrow(missing);
  });
});

describe('豁免指令守护：真实目录树', () => {
  it('真实目录树：src 与 test 下没有整块豁免、每条指令都带理由', () => {
    const result = scanLintDirectives([SRC, TEST], SKIP_FILES);
    expect(result.scanned).toBeGreaterThan(500);
    expect(result.offences).toEqual([]);
  });
});
