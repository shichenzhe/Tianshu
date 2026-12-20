/**
 * @tianshu/core/hooks 子路径出口——spec 2026-12-19 §6。
 * 不进主 barrel：Node 侧模块（child_process），renderer 与 mobile 不消费；
 * 服务端经 `@tianshu/core/dist/hooks` 消费 dist。
 */
export * from "./events";
export * from "./config";
export * from "./output";
export * from "./runner";
export * from "./command-executor";
export * from "./http-executor";
