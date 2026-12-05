/**
 * AR-T1 假红守卫（spec 2026-12-05-audit-remediation §1）：
 * 仓库根目录禁跑 vitest——无根配置时全仓扫描：desktop 用例的 better-sqlite3
 * 别名（.native-node node-ABI 副本）不存在于根解析上下文（命中主
 * node_modules 的 Electron ABI 副本即 ABI 错配），mobile/server 用例混扫，
 * 产出假红污染红绿信号。vitest 按 cwd 就近解析配置：desktop/mobile 在各自
 * 目录命中自己的配置；--config 显式指定（如 test:packages）不经过本文件。
 * 正确用法：npm run test（桌面单测+packages）/ npm run test:packages。
 */
throw new Error(
  "[AR-T1] 仓库根目录禁跑 vitest——全仓扫描必出假红。请用：npm run test 或 npm run test:packages（桌面端测试在 apps/tianshu-desktop 内跑）",
);
