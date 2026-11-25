/**
 * graph-executor 单份实现（A3 批 2026-11-25）：desktop/server 逐行 mirror
 * 的执行器主体收编——ports.ts 注入面 + executor.ts 主体（函数序与 desktop
 * 原文件一致）。desktop/server 原文件退化为薄装配层（构造 ports →
 * installGraphExecutor / createBoundExecutor → re-export 本面全部符号）。
 */
export * from "./ports";
export * from "./executor";
export * from "./node-overflow";
export * from "./run-node-rows";
