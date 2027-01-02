// 声明来源包的解析（幽灵依赖守护测试）：用服务端 tsconfig 的编译选项经
// TypeScript 的模块解析，查一个说明符的声明落在哪个包——不自带类型的包
// （qs / express / pg …）的声明在 @types/<包>，那个包同样要由服务端自己声明，
// 只按包名查声明的守护看不见这一层。tsconfig paths 映射的说明符解析结果没有
// packageId，按说明符自己的包名算。
import { dirname } from 'node:path';
import ts from 'typescript';
import { packageNameOf } from './import-specifiers';

/**
 * 读 tsconfig 得到编译选项：配置文件读不到或带错误时抛带路径的错误——
 * 配置坏了要大声失败，不能拿缺省选项静默解析出一堆 unresolved。
 */
export function loadCompilerOptions(tsconfigPath: string): ts.CompilerOptions {
  const config = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    dirname(tsconfigPath),
  );
  const diagnostics = [
    ...(config.error ? [config.error] : []),
    ...parsed.errors,
  ];
  if (diagnostics.length > 0) {
    throw new Error(describeConfigError(tsconfigPath, diagnostics));
  }
  return parsed.options;
}

/** 读配置 / 解析配置的诊断合成一条错误消息（带路径） */
function describeConfigError(
  tsconfigPath: string,
  diagnostics: readonly ts.Diagnostic[],
): string {
  const messages = diagnostics
    .map((diagnostic) =>
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    )
    .join('\n');
  return `tsconfig 不可用：${tsconfigPath}\n${messages}`;
}

/**
 * 说明符的声明落在哪个包：经 ts.resolveModuleName 解析（host 必须给 ts.sys——
 * baseUrl 解析路径要用它的 directoryExists）。解析不到回 null；解析到了回声明
 * 所属的包（resolvedModule.packageId.name），没有 packageId 的（tsconfig paths
 * 映射的那类）回说明符自己的包名。
 */
export function declarationProviderOf(
  specifier: string,
  containingFile: string,
  options: ts.CompilerOptions,
): string | null {
  const resolved = ts.resolveModuleName(
    specifier,
    containingFile,
    options,
    ts.sys,
  ).resolvedModule;
  if (resolved === undefined) return null;
  return resolved.packageId?.name ?? packageNameOf(specifier);
}
