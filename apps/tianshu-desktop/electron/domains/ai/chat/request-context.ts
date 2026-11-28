/**
 * 请求级隐藏上下文（图 AI 的编排指令与当前图快照，仅用于模型调用，
 * 不落用户消息、不进会话 UI）——B4 批 Task 3 起实现随 @tianshu/core
 * 物理搬入（request-context.ts，appendRequestContext 后移装配接替
 * mergeRequestSystem），此处 re-export 兼容，老 import 链与导出面不变。
 */
export * from "@tianshu/core";
