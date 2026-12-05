/**
 * AR-T1 假红守卫（spec 2026-12-05-audit-remediation §1）：
 * 仓库根目录禁跑 jest——jest 从 cwd 起找最近配置，根目录无任何配置时
 * 以默认参数全仓扫描：desktop/mobile 的 vitest 用例被 jest 解析成
 * "import type" 语法错误等假红。server 的 jest 配置在
 * apps/tianshu-server/package.json 的 jest 键（rootDir=test），从其目录
 * 运行不受本文件影响。根 package.json 为 "type": "module"，故用 .cjs。
 * 正确用法：npm run test -w apps/tianshu-server。
 */
throw new Error(
  "[AR-T1] 仓库根目录禁跑 jest——无配置全仓扫描必出假红。请用：npm run test -w apps/tianshu-server",
);
