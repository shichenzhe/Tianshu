/**
 * 专家团成员 agent 循环装配（A2 批 Task 1，spec 2026-11-26）：
 * 成员从单轮非流式补全（dispatch 的旧 modelText）升级为完整 agent 循环——
 * 复用三端共享单份引擎 core runChatStream，成员形态纯组合经 options 表达
 * （core 零改动、不造第二套循环装配）：
 * - 受限工具集：默认只读白名单（设计裁定 1：kind=read 过滤 + 显式名单
 *   双保险）+ dispatch 硬剔除（裁定 2 防递归，覆盖口显式含 dispatch 也不放）；
 *   allowTools 参数为 per-member 覆盖口（本批不接 UI/不落库，仅结构留口）
 * - 步数保险丝：maxSteps 12（裁定 5，低于主理人缺省 50）
 * - token 预算：estimateReserveTokens 同族估算钳制（system+任务输入一次性
 *   计入，流式 text/reasoning 增量与工具终态输出随 chunk 累计——工具计费
 *   对齐 estimateMessageTokens 口径含 20 结构开销），超限断路收敛、report
 *   标注预算耗尽不裸崩；输入本身超限前置收敛（不发起模型调用）
 * - 审批路由主理人会话（裁定 3）：host.agent 整包透传（sessionId 即挂起
 *   归属），argSummary 标注成员名前缀；成员循环收敛时对本成员发起且未
 *   决议的审批行 settle(false) 删行（Review Focus 2：审批挂起 × 主理人
 *   stop 联动无残留——与主理人收尾 voidAll 同库幂等，先到先清）
 * - saver 显式不注（builder check 裁定 5：成员 thread 永不写 checkpoints.db
 *   ——Task 3 引入 checkpointer 注入口后成员装配仍不注，守卫测试见 T3）
 * - 流式转发（A2 批 Task 2，裁定 4）：成员 chunk 包装 memberUpdate 增量
 *   经 host.onChunk 转发——text 增量（渐进 content）与工具步骤行进成员
 *   running 卡；成员审批链 chunk（awaiting-approval / approval-request 与
 *   决议后终态）原样透传，渲染层复用既有审批横幅链（T1 盲区消解）；
 *   reasoning 增量只记账不外显（成员思考流不进主理人面板）；收敛发 done
 *   翻转（前置钳制等零转发场景不发——不开空卡）
 *
 * 纯 Node 装配模块（禁止 import electron 运行时依赖），vitest 直测
 * （dispatch-member-tool 先例）；TeamMember 全链路唯一类型源见
 * chat/expert-team.ts。
 */
import {
  NESTED_AGENT_EVENT_TAG,
  countTextTokens,
  runChatStream,
  type ToolBinder,
} from "@tianshu/core";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { MessageBlock } from "@tianshu/protocol";
import type { TeamMember } from "../chat/expert-team";
import type { ToolDefinition } from "./file-tools";
import type { AgentStreamOptions } from "./tool-gate";
import {
  DISPATCH_MEMBER_TOOL_NAME,
  buildMemberPrompt,
  type DispatchMemberCallEvent,
  type DispatchMemberDoneEvent,
  type DispatchMemberRunResult,
  type DispatchMemberStartEvent,
} from "./dispatch-member-tool";
import type { ChatStreamChunk } from "../../../../src-react/domains/ai/api/chat.api";

/**
 * 成员工具白名单（设计裁定 1：默认只读集；read_file 实名 read——
 * builder check 勘误）
 */
export const MEMBER_TOOL_ALLOWLIST: readonly string[] = [
  "read",
  "read_skill",
  "library_search",
];

/** 成员循环步数上限（设计裁定 5：maxSteps 12，低于主理人缺省 50） */
export const MEMBER_MAX_STEPS = 12;

/**
 * 成员 token 预算缺省（估算钳制上限）：system+任务输入+流式产出+工具
 * 输出全计入；宽上限——步数保险丝之外防单步超长输出/工具巨输出的复合
 * 膨胀，MemberHostCtx.tokenBudget 可注入覆盖（生产不注用本缺省）
 */
export const MEMBER_TOKEN_BUDGET_DEFAULT = 65_536;

/** 预算耗尽标注（report 尾注：主理人可见的收敛说明，不裸崩） */
export const MEMBER_BUDGET_EXHAUSTED_NOTE =
  "（系统注：成员 token 预算耗尽，任务提前收敛，以上为已产出的部分内容）";

/** 单个工具终态输出的结构开销常数（对齐 estimateMessageTokens 口径） */
const TOOL_CALL_OVERHEAD_TOKENS = 20;

/**
 * 主理人请求级闭包（collectToolDefinitions 装配点构造）：成员循环的宿主
 * 注入集——model 为成员模型（chat.service memberChatModel 构造的
 * BaseChatModel）、toolDefinitions 为主理人已收集工具全集（白名单过滤在
 * runMemberAgent 内）、agent/toTools 经 host 透传（审批路由主理人会话）
 */
export interface MemberHostCtx {
  model: BaseChatModel;
  toolDefinitions: ToolDefinition[];
  agent: AgentStreamOptions;
  toTools: ToolBinder<ToolDefinition, AgentStreamOptions>;
  abortSignal?: AbortSignal;
  /**
   * 成员 chunk 出口（A2 批 Task 2）：文本增量/工具步骤行包装 memberUpdate
   * 转发，成员审批链 chunk 原样透传（横幅渲染链）；缺席不转发
   */
  onChunk?: (chunk: ChatStreamChunk) => void;
  /** 成员 token 预算上限（缺省 MEMBER_TOKEN_BUDGET_DEFAULT） */
  tokenBudget?: number;
  /**
   * 当次请求内成员调度序号（1 起，chat.service runMember 闭包逐次分配）：
   * memberUpdate chunk 携带，前端 memberId#round 双键路由（同成员串行
   * 两轮分卡）；并行成员各持当次调用的快照值
   */
  round: number;
  /**
   * 审批行清理口（主理人装配 ApprovalCoordinator.respond 绑定）：成员
   * 循环收敛时对本成员发起且未决议的审批行 settle(false) 删行；缺席
   * （窄桩）跳过清理
   */
  settleApproval?: (toolCallId: string, approved: boolean) => boolean;
}

/**
 * chat.service assembleContext 组装的成员装配素材（streamAndPersist 随
 * 当次流补 abortSignal，collectToolDefinitions 消费拼 MemberHostCtx）
 */
export interface MemberAssembly {
  members: TeamMember[];
  /** 成员模型（memberChatModel 构造） */
  memberModel: BaseChatModel;
  /** 当次会话中止信号（成员循环与主对话同生共死） */
  abortSignal?: AbortSignal;
  /** 审批行清理口（approvals.respond 绑定） */
  settleApproval?: (toolCallId: string, approved: boolean) => boolean;
  /** 成员调用埋点（可观测性批，口径不变） */
  onMemberCall?: (event: DispatchMemberCallEvent) => void;
  /** 成员循环启动回调（HK 批 SubagentStart）：缺席不报（测试） */
  onMemberStart?: (event: DispatchMemberStartEvent) => void;
  /** 成员派发收敛回调（TR 批 transcript subagent 行；成败皆报） */
  onMemberDone?: (event: DispatchMemberDoneEvent) => void;
}

/**
 * 成员工具集过滤（裁定 1/2 双保险）：kind=read 且命中名单且非 dispatch
 * （dispatch 硬剔除不受覆盖口影响——覆盖口显式含 dispatch 也不注入，
 * 防递归）；保持源集顺序
 */
export function filterMemberTools(
  defs: ToolDefinition[],
  allowTools: readonly string[] = MEMBER_TOOL_ALLOWLIST,
): ToolDefinition[] {
  const allow = new Set(allowTools);
  return defs.filter(
    (def) =>
      def.kind === "read" &&
      def.name !== DISPATCH_MEMBER_TOOL_NAME &&
      allow.has(def.name),
  );
}

/** 多信号合成（host 中止 × 预算断路）；全缺席返回 undefined */
function combineAbortSignals(
  signals: Array<AbortSignal | undefined>,
): AbortSignal | undefined {
  const live = signals.filter((s): s is AbortSignal => s !== undefined);
  if (live.length === 0) {
    return undefined;
  }
  if (live.length === 1) {
    return live[0];
  }
  return AbortSignal.any(live);
}

/** 终态 text 块聚合为 report（多块按序换行拼接） */
function joinTextBlocks(blocks: MessageBlock[]): string {
  return blocks
    .filter(
      (block): block is Extract<MessageBlock, { type: "text" }> =>
        block.type === "text",
    )
    .map((block) => block.text)
    .join("\n");
}

/** usage 块 → 用量回报（缺席不报不造假——埋点可缺不可谎） */
function usageOf(blocks: MessageBlock[]): {
  inputTokens?: number;
  outputTokens?: number;
} {
  const usage = blocks.find(
    (block): block is Extract<MessageBlock, { type: "usage" }> =>
      block.type === "usage",
  );
  return usage ? { inputTokens: usage.input, outputTokens: usage.output } : {};
}

/** 预算耗尽尾注（已有产出追加尾注；零产出时单独成文） */
function withBudgetNote(report: string): string {
  return report
    ? `${report}\n\n${MEMBER_BUDGET_EXHAUSTED_NOTE}`
    : MEMBER_BUDGET_EXHAUSTED_NOTE;
}

/**
 * 工具步骤行摘要（running 卡步骤行展示）：路径/查询/名称等关键参数优先，
 * 其余 JSON 截断兜底——格式对齐 tool-gate summarizeArgs 的路径 idiom
 * （`tool → path`，与审批横幅 argSummary 观感一致），但不复用其实现：
 * tool-gate 经 Log 引 electron 运行时且在双份 drift 基线内，本模块保持
 * 纯 Node（白名单只读三件 read/read_skill/library_search 的参数面收敛）
 */
function stepSummary(toolName: string, args: unknown): string {
  const record =
    typeof args === "object" && args !== null
      ? (args as Record<string, unknown>)
      : {};
  const hint =
    typeof record.path === "string" && record.path
      ? record.path
      : typeof record.query === "string" && record.query
        ? record.query
        : typeof record.name === "string" && record.name
          ? record.name
          : undefined;
  if (hint) {
    return `${toolName} → ${hint}`;
  }
  try {
    const json = JSON.stringify(args);
    return json && json !== "{}" ? json.slice(0, 100) : toolName;
  } catch {
    return toolName;
  }
}

/** 成员 agent 循环（dispatch 的 runMember 生产装配）：
 *  - prompt 组装（buildMemberPrompt【任务】/【前序阶段产出】）+
 *    member.systemPrompt 为 system + 单条 user blocks 历史
 *  - 上游失败（errorCode）原样上抛：dispatch 侧 catch 为结构化工具错误
 *    （旧 modelText invoke 抛错同路径，协议不变）；abort 不是错误，
 *    已产出部分照常收敛返回
 */
export async function runMemberAgent(
  member: TeamMember,
  task: string,
  context: string | undefined,
  host: MemberHostCtx,
  /** per-member 工具白名单覆盖口（裁定 1：本批不接 UI/不落库） */
  allowTools: readonly string[] = MEMBER_TOOL_ALLOWLIST,
): Promise<DispatchMemberRunResult> {
  const prompt = buildMemberPrompt(task, context);
  const tools = filterMemberTools(host.toolDefinitions, allowTools);
  const budgetLimit = host.tokenBudget ?? MEMBER_TOKEN_BUDGET_DEFAULT;
  // 调度序号入口快照（并行成员共享 host 对象时各自持当次值，不随后续
  // 调用漂移）
  const round = host.round;
  const breaker = new AbortController();
  const signal = combineAbortSignals([host.abortSignal, breaker.signal]);
  // 预算记账：system+任务输入一次性计入，流式增量随 chunk 累计
  // （B4 批 Task 2：计量换 countTextTokens 校准基线）
  let usedTokens =
    countTextTokens(member.systemPrompt) + countTextTokens(prompt);
  // 本成员发起的审批行（收敛时逐个 settle 清理，防悬挂残留）
  const initiatedApprovals = new Set<string>();
  const memberAgent: AgentStreamOptions = {
    ...host.agent,
    // 成员包装只改 argSummary 展示文案；toolName/args 原样透传——落行
    // 摘要（argsDigest）跨成员包装稳定（审批消费批 T1 成员稳定键前提）
    requestApproval: (toolCallId, argSummary, toolName, args) => {
      initiatedApprovals.add(toolCallId);
      return host.agent.requestApproval(
        toolCallId,
        `[成员:${member.name}] ${argSummary}`,
        toolName,
        args,
      );
    },
    // HK 批：成员标识进载荷 agent_id / agent_type（主对话缺席）
    subagent: { id: member.id, name: member.name },
  };
  // —— 流式转发（A2 批 Task 2）：文本/步骤包装 memberUpdate，审批链原样透传 ——
  let taskSent = false;
  let openedCard = false;
  const stepSeenToolIds = new Set<string>();
  const approvalToolIds = new Set<string>();
  const emitUpdate = (phase: "text" | "tool", text: string): void => {
    const first = !taskSent;
    if (first) {
      taskSent = true;
    }
    openedCard = true;
    host.onChunk?.({
      type: "member-update",
      memberId: member.id,
      memberName: member.name,
      round,
      phase,
      text,
      ...(first ? { task } : {}),
    });
  };
  const forwardChunk = (chunk: ChatStreamChunk): void => {
    if (chunk.type === "text-delta") {
      if (chunk.text) {
        emitUpdate("text", chunk.text);
      }
      return;
    }
    if (chunk.type === "tool-update") {
      // 审批链原样透传：awaiting-approval 起登记，决议后终态（running/
      // done/denied/error）随之透传收横幅——成员审批渲染复用主理人链
      if (chunk.state === "awaiting-approval") {
        approvalToolIds.add(chunk.toolCallId);
      }
      if (approvalToolIds.has(chunk.toolCallId)) {
        host.onChunk?.(chunk);
        return;
      }
      // 常规工具：ready 态首见发步骤行（running/done 等后续态不重复发）
      if (!stepSeenToolIds.has(chunk.toolCallId)) {
        stepSeenToolIds.add(chunk.toolCallId);
        emitUpdate("tool", stepSummary(chunk.toolName, chunk.args));
      }
      return;
    }
    if (chunk.type === "approval-request") {
      host.onChunk?.(chunk);
    }
    // reasoning-delta 等不外显：成员思考流只进预算记账（上方 onChunk），不进主理人面板
  };
  const onChunk = (chunk: ChatStreamChunk): void => {
    if (chunk.type === "text-delta" || chunk.type === "reasoning-delta") {
      usedTokens += countTextTokens(chunk.text);
    } else if (
      chunk.type === "tool-update" &&
      typeof chunk.output === "string"
    ) {
      usedTokens += countTextTokens(chunk.output) + TOOL_CALL_OVERHEAD_TOKENS;
    }
    if (usedTokens > budgetLimit) {
      breaker.abort();
    }
    forwardChunk(chunk);
  };
  // 预算前置钳制：任务输入本身超限时不发起模型调用（超限收敛不裸崩）
  if (usedTokens > budgetLimit) {
    return { report: MEMBER_BUDGET_EXHAUSTED_NOTE };
  }
  try {
    const result = await runChatStream({
      model: host.model,
      system: member.systemPrompt,
      history: [
        {
          role: "user",
          blocks: JSON.stringify([{ type: "text", text: prompt }]),
        },
      ],
      params: {},
      toolDefinitions: tools,
      agent: memberAgent,
      toTools: host.toTools,
      maxSteps: MEMBER_MAX_STEPS,
      abortSignal: signal,
      // 嵌套自标（NESTED_AGENT_EVENT_TAG 注释）：成员循环嵌在 dispatch 工具
      // 执行内，回调继承会把成员模型/工具事件漏进主理人 trace——自标后
      // 主理人侧过滤丢弃，成员产出只走 memberUpdate 转发面
      eventTags: [NESTED_AGENT_EVENT_TAG],
      onChunk,
    });
    if (result.errorCode !== undefined) {
      throw new Error(result.errorMessage ?? result.errorCode);
    }
    const report = joinTextBlocks(result.blocks);
    return {
      report: breaker.signal.aborted ? withBudgetNote(report) : report,
      ...usageOf(result.blocks),
    };
  } finally {
    // 收敛 done 翻转：仅对已开卡（发过 memberUpdate）的成员发——前置钳制
    // /上游失败等零转发场景不开发流式卡（错误经 dispatch 工具块外显）
    if (openedCard) {
      host.onChunk?.({
        type: "member-update",
        memberId: member.id,
        memberName: member.name,
        round,
        phase: "text",
        text: "",
        done: true,
      });
    }
    // 审批行清理（Review Focus 2）：已决议行 respond 空操作；主理人收尾
    // voidAll 同库幂等——先到先清、后到 no-op
    for (const toolCallId of initiatedApprovals) {
      host.settleApproval?.(toolCallId, false);
    }
  }
}
