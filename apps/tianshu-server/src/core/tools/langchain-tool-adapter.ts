/**
 * 应用 ToolDefinition → LangChain Tool 适配（自 mirror
 * electron/domains/ai/orchestration/langchain-tool-adapter.ts 移植，
 * spec §1 安全红线）：执行必须经 tool-gate 导出的 runToolCall（命令门/
 * 文件门/批量删除/审批/审计全链继承），绝不直调 def.execute。
 * zod 参数 → DynamicStructuredTool；JSON Schema 裸对象 → DynamicTool
 * （字符串入参）。工具执行 chunk（running/审批/done 等工具态与
 * approval-request）与 finalStates 终态记录由 runToolCall 产出，经
 * opts.onChunk / opts.finalStates 透传——approval-request 不经引擎事件流，
 * 不透传则审批卡永不出现。toolCallId 优先取 config.toolCall.id
 * （langgraph ToolNode 经 ToolCall 调用时携带模型生成的 tool_call id，
 * 与 on_chat_model_end.tool_calls[].id 同源，保证块/chunk/审批三方 id
 * 一致）；直调（无 ToolCall 载荷）回落时间戳序号 id。
 */
import { z } from 'zod';
import {
  DynamicStructuredTool,
  DynamicTool,
  type StructuredToolInterface,
} from '@langchain/core/tools';
import type { RunnableConfig } from '@langchain/core/runnables';
import { toolError, toolResultText } from '@tianshu/core';
import { runToolCall, type AgentStreamOptions } from './tool-gate';
import type { ToolDefinition } from './tool-definition';
import type { ChatStreamChunk, ToolCallBlock } from '@tianshu/protocol';

/** toolCallId 唯一化：Date.now() 同毫秒内并发同名调用会碰撞（审批挂起键
 *  requestApproval 与审计/轨迹按 id 关联，碰撞即串线），后缀模块级单调序号 */
let toolCallSeq = 0;

export interface ToolAdapterOptions {
  abortSignal?: AbortSignal;
  /** 工具执行 chunk 出口（runToolCall 内工具态/审批卡推送） */
  onChunk?: (chunk: ChatStreamChunk) => void;
  /** 拒绝/中止终态记录（拒绝块 state=denied 等落库判定用，键 = toolCallId） */
  finalStates?: Map<string, ToolCallBlock['state']>;
}

export function toLangChainTools(
  defs: ToolDefinition[],
  agent: AgentStreamOptions,
  opts: ToolAdapterOptions,
): StructuredToolInterface[] {
  return defs.map((def) => {
    const dispatch = async (
      input: unknown,
      _runManager?: unknown,
      config?: RunnableConfig & { toolCall?: { id?: unknown } },
    ): Promise<string> => {
      const modelCallId = config?.toolCall?.id;
      const toolCallId =
        typeof modelCallId === 'string' && modelCallId
          ? modelCallId
          : `${def.name}-${Date.now()}-${toolCallSeq++}`;
      // outcome 消费（C1 批 Task 5，mirror Task 3 同构）：错误/拒绝/中止
      // 终态经结构化 error 判定，回喂文案取 outcome.text（错误臂已由
      // toolResultText 补「错误:」前缀）——引擎面工具返回恒 string 不变
      const outcome = await runToolCall(
        def,
        agent,
        toolCallId,
        input,
        opts.abortSignal,
        opts.onChunk,
        opts.finalStates,
      );
      return outcome.text;
    };
    if (def.parameters instanceof z.ZodType) {
      return new DynamicStructuredTool({
        name: def.name,
        description: def.description,
        schema: def.parameters,
        func: dispatch,
      });
    }
    return new DynamicTool({
      name: def.name,
      description: `${def.description}\nInput JSON Schema: ${JSON.stringify(def.parameters)}`,
      func: async (
        raw: string,
        runManager?: unknown,
        config?: RunnableConfig & { toolCall?: { id?: unknown } },
      ) => {
        try {
          return await dispatch(JSON.parse(raw), runManager, config);
        } catch {
          // 参数解析失败回喂（C1 批 Task 5，mirror Task 3 同构）：文案经
          // toolError/toolResultText 单点生成（「错误:」前缀收口）——parse
          // 在 dispatch 之前失败，不经 gate 判定链，模型可见文案与旧硬
          // 编码逐字一致
          return toolResultText(
            toolError(
              '工具参数不是合法 JSON，请按 Input JSON Schema 输出 JSON 字符串',
            ),
          );
        }
      },
    });
  });
}
