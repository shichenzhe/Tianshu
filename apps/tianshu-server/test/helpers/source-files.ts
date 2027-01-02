// 源码文件清单（读源码文本的守护测试共用：豁免指令守护、声明依赖守护）：
// 同步递归——守护测试不需要异步。
import { existsSync, readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.cts']);
const SKIPPED_DIR_NAMES = new Set(['generated', 'node_modules', 'dist']);

/**
 * 递归列出 roots 下的源码文件（.ts / .mts / .cts）：跳过名为 generated /
 * node_modules / dist 的目录与 skipFiles 里的文件，返回排序后的绝对路径。
 * 根目录不存在时抛带路径的错误——路径写错要大声失败，不能静默返回空。
 */
export function listSourceFiles(
  roots: string[],
  skipFiles: string[] = [],
): string[] {
  const skipped = new Set(skipFiles.map((file) => resolve(file)));
  const files = roots.flatMap((root) => collectFiles(resolve(root)));
  return [...new Set(files)].filter((file) => !skipped.has(file)).sort();
}

/** 单个目录的递归清单（不跟符号链接：只认目录项自带的 isDirectory） */
function collectFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    throw new Error(`源码目录不存在：${dir}`);
  }
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_DIR_NAMES.has(entry.name) ? [] : collectFiles(full);
    }
    return SOURCE_EXTENSIONS.has(extname(entry.name)) ? [full] : [];
  });
}
