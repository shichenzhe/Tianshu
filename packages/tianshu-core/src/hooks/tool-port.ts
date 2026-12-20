/**
 * 判定链消费的 hook 端口类型（HK 批 3 Task 2 自桌面 agent/tool-hooks.ts 上收，
 * 裁定 R73）：宿主无关的纯类型——门面 HookHost.toolHooksFor 产出，两端判定链
 * 包装层（桌面 electron/domains/ai/agent/tool-hooks.ts、服务端
 * src/core/tools/tool-hooks.ts）消费并 re-export。包装层本体依赖各自的
 * ToolDefinition / AgentStreamOptions / chunk 类型，仍是双份（drift 册在案）。
 */
import type { HookContribution } from "./output";

export interface PreToolUseVerdict {
  decision: "allow" | "deny" | "ask" | "none";
  reason?: string;
  /** 在场 = 以改写后的输入执行 */
  updatedInput?: unknown;
  /** 追加进工具结果尾部的 additionalContext */
  context: HookContribution[];
  /** continue: false——工具不执行并中止本回合（裁定 R9） */
  stop: boolean;
  stopReason?: string;
}

export interface PermissionRequestVerdict {
  approved: boolean;
  reason?: string;
}

export interface PostToolUseVerdict {
  context: HookContribution[];
  /** decision: block 的理由——追加进工具结果尾部回喂模型 */
  blockReasons: HookContribution[];
  /** continue: false——中止本回合 */
  stop: boolean;
  stopReason?: string;
}

/** 单次工具调用的 hook 上下文：流中止信号（hook 等待随「停止」收割）与
 *  成员标识（载荷 agent_id / agent_type；主对话缺席） */
export interface ToolHookCallContext {
  signal?: AbortSignal;
  subagent?: { id: string; name: string };
}

/** 判定链消费的 hook 面：宿主经 AgentStreamOptions.hooks 注入。
 *  三个会等待的方法都与调用方的流中止信号竞速——中止 = 无决议 */
export interface ToolHooksPort {
  preToolUse(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): Promise<PreToolUseVerdict>;
  /** 无决议返回 undefined */
  permissionRequest(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): Promise<PermissionRequestVerdict | undefined>;
  /** Notification：审批即将挂起（不等待） */
  approvalPending(
    toolName: string,
    input: unknown,
    ctx: ToolHookCallContext,
  ): void;
  postToolUse(
    toolName: string,
    input: unknown,
    toolResponse: string,
    failed: boolean,
    ctx: ToolHookCallContext,
  ): Promise<PostToolUseVerdict>;
  abortTurn(reason: string): void;
}
