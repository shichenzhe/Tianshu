/**
 * 工具结果结构化协议（C1 批：结构化工具错误，2026-11-25）：
 * 存量工具执行结果一律为 string——错误只能把文案塞进同一字符串通道，
 * 调用方（审批横幅、监控聚合、图运行轨迹等）无从区分「工具正常输出」
 * 与「工具失败」，错误码/错误类别更无从谈起。本模块下沉三端单份的最小
 * 结构化面：ToolResult = string | ToolErrorResult，错误臂以 `error: true`
 * 判别字段标记（string 直返保持存量兼容——不迁移任何既有工具，新工具
 * 与渐进迁移的工具才返回错误对象）。
 *
 * 纯类型 + 纯函数零依赖（三端单源）：electron/src-react 经 alias 直引
 * 源码，tianshu-server/mobile 经 workspace dist。
 */

/** 错误臂：判别字段 error 恒为 true；code 可选（工具自定错误类别） */
export interface ToolErrorResult {
  error: true;
  code?: string;
  message: string;
}

/** 工具执行结果：成功直返 string（存量兼容），失败返回结构化错误对象 */
export type ToolResult = string | ToolErrorResult;

/** 构造错误结果；code 仅在显式传入时落键（undefined 不落键，亦不归一化
 *  ——显式空串会原样产出 code:""） */
export function toolError(message: string, code?: string): ToolErrorResult {
  return code === undefined
    ? { error: true, message }
    : { error: true, message, code };
}

/** 结果是否为错误臂（string 视为成功） */
export function isToolError(result: ToolResult): result is ToolErrorResult {
  return typeof result === "object" && result !== null && result.error === true;
}

/** 结果转展示/回喂文本：错误臂 `错误: ${message}`（逐字对齐
 * run-chat-stream 现状文案），成功臂原样返回 */
export function toolResultText(result: ToolResult): string {
  return isToolError(result) ? `错误: ${result.message}` : result;
}

/**
 * runToolCall 终态协议（A3 批 Task 6 自双端 tool-gate 提升单份；C1 批
 * fix r1 统一不变量随迁）：text = 回喂模型的文案（错误臂由 toolResultText
 * 统一补「错误:」前缀；中止/拒绝等常量保持原文）；error = 本次调用是否以
 * 非成功终态收场——错误/拒绝/审批中止/执行中止/unattended 拦截一律
 * error:true，成功（含文案恰以「错误:」开头的成功直返串）一律 error:false。
 * denied 与 error 的具体终态由调用方以 finalStates 记录区分（落库块
 * state 判定单源）。
 */
export interface ToolRunOutcome {
  text: string;
  error: boolean;
}
