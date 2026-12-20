/**
 * dispatch 内置工具（专家团二期 T3）：主理人按 id 调度一名团队
 * 成员独立分析——A2 批 Task 1 起成员为完整 agent 循环（runMemberAgent
 * 装配：受限只读工具集 + maxSteps 12 + token 预算钳制，见
 * agent/member-loop.ts），经 deps.runMember 驱动，产出报告原文回喂主理人
 * （不落库不外显）。只发起模型调用与只读工具 → kind:"read" 免审批；
 * 纯 Node 实现（禁止 import electron），vitest 直测
 * （recommend-expert-tool 先例）。
 * 工具每请求构造（collectToolDefinitions 注入时）：deps 持当次成员清单与
 * runMember 闭包（主理人请求级 MemberHostCtx，TeamMember 全链路唯一
 * 类型源见 chat/expert-team.ts）。
 *
 * 专家团可观测性批（2026-11-05，experts §6 P1×2）：
 * - onMemberCall 埋点：成员循环的 token 消耗此前绕过 recordLlmCall 对
 *   用户不可见——现每次成功调度经 makeMemberCallRecorder 落 llmCallEvent
 *   （meta 携带成员名/轮次；usage 来自 runMember 循环终态 usage 块，多轮
 *   全步累加）；dispatch 工具调用本身走 runToolCall 通用 toolStats 路径
 *   进 toolCallEvent（无需本文件处理）。
 * - withMemberReportBlocks：成员产出以 memberReport 块落进当轮 assistant
 *   消息 blocks（不落库不外显 → 事后可审计，渲染折叠卡）。
 */
import { z } from "zod";
import type { MessageBlock } from "@tianshu/protocol";
import {
  recordLlmCall,
  toolError,
  type LlmCallPrismaLike,
  type ToolErrorResult,
} from "@tianshu/core";
import type { TeamMember } from "../chat/expert-team";
import type { ToolDefinition } from "./file-tools";

/** 工具名（专家团二期）：主理人 system 门控（buildTeamLeadSystem
 *  withDispatch）与安全中心登记（BUILTIN_TOOLS/disabledTools）共用标识 */
export const DISPATCH_MEMBER_TOOL_NAME = "dispatch";

/**
 * 成员循环产出（runMemberAgent 返回形状）：report 为终态 text 块聚合
 * （预算耗尽时带尾注）；usage 缺席不报不造假（埋点可缺不可谎）
 */
export interface DispatchMemberRunResult {
  report: string;
  inputTokens?: number;
  outputTokens?: number;
}

/** 成员 agent 循环注入面（生产 runMemberAgent 装配 / 测试 stub 同构） */
export type DispatchMemberRunFn = (
  member: TeamMember,
  task: string,
  context: string | undefined,
) => Promise<DispatchMemberRunResult>;

/** 成员调用埋点事件（onMemberCall 载荷） */
export interface DispatchMemberCallEvent {
  memberId: string;
  memberName: string;
  /** 当次请求内第几次成员调度（1 起，工具实例内计数） */
  round: number;
  durationMs: number;
  /** 成员循环用量（runMember 结果携带时在场） */
  inputTokens?: number;
  outputTokens?: number;
}

/**
 * 成员派发收敛事件（TR 批 transcript subagent 行；HK 批 SubagentStart/Stop
 * 同源）：成功与失败两路都上报——onMemberCall 仅成功路径且只承载用量埋点
 */
export interface DispatchMemberDoneEvent {
  memberId: string;
  memberName: string;
  task: string;
  /** 当次请求内第几次派发尝试（1 起，成败皆计——与 onMemberCall 的 round 独立） */
  round: number;
  status: "done" | "error" | "aborted";
  /** 成功时的产出原文 */
  report?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs: number;
}

/** 成员循环启动事件（HK 批 SubagentStart）：runMember 之前上报 */
export interface DispatchMemberStartEvent {
  memberId: string;
  memberName: string;
  task: string;
}

/** 工具构造依赖（每请求装配，见文件头注释） */
export interface DispatchMemberDeps {
  members: TeamMember[];
  /** 成员 agent 循环驱动（中止信号/审批路由经 runMember 闭包承载，
   *  不再是 deps 平铺字段） */
  runMember: DispatchMemberRunFn;
  /** 成员调用埋点（可观测性批）：成功调度后上报；缺席不埋（测试） */
  onMemberCall?: (event: DispatchMemberCallEvent) => void;
  /** 成员循环启动回调（HK 批 SubagentStart）：缺席不报（测试） */
  onMemberStart?: (event: DispatchMemberStartEvent) => void;
  /** 成员派发收敛回调（TR 批 transcript）：成败皆报；缺席不报（测试） */
  onMemberDone?: (event: DispatchMemberDoneEvent) => void;
  /** 当次流中止信号在位判定（失败路径区分 aborted / error）；缺席按 error */
  isAborted?: () => boolean;
}

const dispatchMemberSchema = z.object({
  member: z.string().max(64).describe("成员 id，来自系统提示中的团队成员清单"),
  task: z.string().min(1).max(2000).describe("本轮交给该成员的任务描述"),
  context: z
    .string()
    .max(8000)
    .optional()
    .describe("可选的前序阶段成员产出原文（分阶段串行推进时传入）"),
});

export type DispatchMemberArgs = z.infer<typeof dispatchMemberSchema>;

/** 成员任务 prompt：【任务】必选段 + 有 context 时【前序阶段产出】段
 *  （member-loop 装配消费——prompt 组装随成员循环下沉） */
export function buildMemberPrompt(task: string, context?: string): string {
  const sections = [`【任务】\n${task}`];
  if (context) {
    sections.push(`【前序阶段产出】\n${context}`);
  }
  return sections.join("\n\n");
}

/**
 * 成员调用埋点 recorder（可观测性批）：llmCallEvent meta 行构造——
 * usage 在场才记（provider 未回 usage_metadata 的补全不造假 0 token；
 * 调用次数面已由 dispatch 的 toolCallEvent 覆盖）；recordLlmCall 自吞错
 * （fire-and-forget，失败不影响调度主流程）
 */
export function makeMemberCallRecorder(input: {
  prisma: LlmCallPrismaLike;
  userId: number | null;
  sessionId: number;
  modelId: number;
}): (event: DispatchMemberCallEvent) => void {
  return (event) => {
    if (event.inputTokens == null || event.outputTokens == null) {
      return;
    }
    void recordLlmCall(input.prisma, {
      userId: input.userId,
      scene: "chat",
      modelId: input.modelId,
      sessionId: input.sessionId,
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      durationMs: event.durationMs,
      meta: JSON.stringify({
        kind: "member",
        member: event.memberName,
        round: event.round,
      }),
    });
  };
}

/**
 * 成员产出落块（可观测性批）：done 态 dispatch 工具块逐个在其后插入
 * memberReport 块（成员名经 members id 映射，缺席回退 id 原文；轮次按
 * 块序 1 起）。error/无输出的 dispatch 块与非 dispatch 块原样保留；
 * 纯函数（新数组，入参不动），供 chat.service 落库前调用
 */
export function withMemberReportBlocks(
  blocks: MessageBlock[],
  members: TeamMember[],
): MessageBlock[] {
  const out: MessageBlock[] = [];
  let round = 0;
  for (const block of blocks) {
    out.push(block);
    if (
      block.type !== "tool_call" ||
      block.toolName !== DISPATCH_MEMBER_TOOL_NAME ||
      block.state !== "done" ||
      typeof block.output !== "string"
    ) {
      continue;
    }
    round += 1;
    const args = (block.args ?? {}) as { member?: unknown; task?: unknown };
    const memberId = typeof args.member === "string" ? args.member : "";
    out.push({
      type: "memberReport",
      memberName: members.find((m) => m.id === memberId)?.name ?? memberId,
      task: typeof args.task === "string" ? args.task : "",
      content: block.output,
      round,
    });
  }
  return out;
}

/** 成员不存在文案（附可用 id 清单，不触模型调用） */
function memberNotFoundOutput(
  memberId: string,
  members: TeamMember[],
): ToolErrorResult {
  const roster = members.map((m) => m.id).join("、");
  return toolError(`团队中不存在成员「${memberId}」，可用成员：${roster}`);
}

/** 收敛事件底稿（TR 批）：成败两路都在 finally 上报，status 按路径改写 */
function memberDoneDraft(
  member: TeamMember,
  args: DispatchMemberArgs,
  round: number,
): DispatchMemberDoneEvent {
  return {
    memberId: member.id,
    memberName: member.name,
    task: args.task,
    round,
    status: "error",
    durationMs: 0,
  };
}

/** 成功路径收敛改写（产出原文随报；usage 双值在场才落——不造假） */
function doneWithReport(
  done: DispatchMemberDoneEvent,
  run: DispatchMemberRunResult,
): DispatchMemberDoneEvent {
  return {
    ...done,
    status: "done",
    report: run.report,
    ...(run.inputTokens != null && run.outputTokens != null
      ? { inputTokens: run.inputTokens, outputTokens: run.outputTokens }
      : {}),
  };
}

/** 成员调用埋点事件（可观测性批口径不变：usage 双值在场才报） */
function memberCallEvent(
  member: TeamMember,
  round: number,
  startedAt: number,
  done: DispatchMemberDoneEvent,
): DispatchMemberCallEvent {
  return {
    memberId: member.id,
    memberName: member.name,
    round,
    durationMs: Date.now() - startedAt,
    ...(done.inputTokens != null && done.outputTokens != null
      ? { inputTokens: done.inputTokens, outputTokens: done.outputTokens }
      : {}),
  };
}

/** 失败路径收敛改写（中止信号在位为 aborted，缺席按 error） */
function doneWithFailure(
  done: DispatchMemberDoneEvent,
  aborted: boolean,
): DispatchMemberDoneEvent {
  return { ...done, status: aborted ? "aborted" : "error" };
}

/** 成员执行失败文案（结构化工具错误，协议不变） */
function memberRunError(member: TeamMember, error: unknown): ToolErrorResult {
  const message = error instanceof Error ? error.message : String(error);
  return toolError(`成员「${member.name}」执行失败（${message}）`);
}

export function makeDispatchMemberTool(
  deps: DispatchMemberDeps,
): ToolDefinition<DispatchMemberArgs> {
  // 轮次计数（当次请求内）：工具每请求构造，实例闭包即请求级状态
  let memberCallRound = 0;
  let memberDoneRound = 0;
  return {
    name: DISPATCH_MEMBER_TOOL_NAME,
    description: "调度一名团队成员独立分析并回传结论原文",
    parameters: dispatchMemberSchema,
    kind: "read",
    execute: async (_ctx, args) => {
      // 精确匹配成员 id：查不到直接回文案（附可用 id 清单，不触模型调用）
      const member = deps.members.find((m) => m.id === args.member);
      if (!member) {
        return memberNotFoundOutput(args.member, deps.members);
      }
      const startedAt = Date.now();
      // TR：收敛事件底稿——成败两路都在 finally 上报（status 按路径改写）
      let done = memberDoneDraft(member, args, (memberDoneRound += 1));
      try {
        // HK：SubagentStart——成员循环启动之前（回调抛错就地吞掉，同 onMemberDone）
        try {
          deps.onMemberStart?.({
            memberId: member.id,
            memberName: member.name,
            task: args.task,
          });
        } catch {
          // 防御路径：不记日志不上抛
        }
        // 产出原文直返（协议不变）：截断/汇总由主理人统筹（协作铁律 #2/#3）
        const run = await deps.runMember(member, args.task, args.context);
        done = doneWithReport(done, run);
        deps.onMemberCall?.(
          memberCallEvent(member, (memberCallRound += 1), startedAt, done),
        );
        return run.report;
      } catch (e) {
        done = doneWithFailure(done, deps.isAborted?.() === true);
        return memberRunError(member, e);
      } finally {
        // 收敛上报不得改变工具既有返回（report / toolError）——回调抛错就地
        // 吞掉（生产装配为门面闭包自吞错，此为防御；纯 Node 模块无 logger）
        try {
          deps.onMemberDone?.({ ...done, durationMs: Date.now() - startedAt });
        } catch {
          // 防御路径：不记日志不上抛
        }
      }
    },
  };
}
