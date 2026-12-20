// 会话工具集收口（AR-T5 第五刀，spec 2026-12-05-audit-remediation §5
// P1-5 续期项）：collectToolDefinitions + memberChatModel +
// allowExpertRecommend 自 chat.service 迁出——C4 tools 路由 → 注册面/
// MCP 自适应面 → 工作空间过滤 → plan 组剔除 → 场景门控 × 用户禁用两层
// → dispatch 成员装配（runMember 闭包）。服务流状态（意图集/快照/事件
// 面/告警去重）经 ToolsetDeps 注入下行；行为与迁出前逐行等价。
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { modelSupportsTools } from "@tianshu/core";
import { createChatModel } from "../orchestration/langchain-model-factory";
import { toLangChainTools } from "../orchestration/langchain-tool-adapter";
import { registry, filterDisabledTools } from "../agent/tool-registry";
import {
  filterToolsBySession,
  WORKFLOW_CREATOR_SKILL_NAME,
  WORKFLOW_NO_WORKSPACE_TOOLS,
  type ToolGroupGate,
} from "../agent/tool-groups";
import { makeReadSkillTool } from "../agent/read-skill";
import { AUTOMATION_TOOL_NAME } from "../agent/automation-tool";
import { PLAN_TOOL_NAMES } from "../agent/plan-tools";
import { WIDGET_TOOL_NAME } from "../agent/widget-tool";
import { LIBRARY_SEARCH_TOOL_NAME } from "../agent/library-search-tool";
import { HISTORY_SEARCH_TOOL_NAME } from "../agent/history-search-tool";
import {
  DISPATCH_MEMBER_TOOL_NAME,
  makeDispatchMemberTool,
} from "../agent/dispatch-member-tool";
import {
  runMemberAgent,
  type MemberAssembly,
  type MemberHostCtx,
} from "../agent/member-loop";
import { EXPERT_RECOMMEND_TOOL_NAMES } from "../agent/recommend-expert-tool";
import {
  CREATE_EXPERT_TOOL_NAME,
  UPDATE_EXPERT_TOOL_NAME,
} from "../agent/create-expert";
import {
  mcpAdaptiveDefinitions,
  mcpAdaptiveSourceInstalled,
} from "../agent/mcp-manager";
import type { ToolDefinition } from "../agent/file-tools";
import type { AgentStreamOptions } from "../agent/tool-gate";
import type { SkillInfo } from "../agent/skill-loader";
import type { ChatStreamChunk } from "../../../../src-react/domains/ai/api/chat.api";

/**
 * 工作流意图尾注（spec §20 项 B 第三信号；原 chat.service 随迁）：
 * read_skill 读到 workflow-creator 时追加在正文尾——工具面经 langgraph
 * 构造期固定，同 send 内无法动态挂载，尾注指引模型告知用户下一轮即可用
 */
const WORKFLOW_INTENT_NOTE =
  "（系统注：已为本会话挂载工作流工具（workflow_write 等）。工具面自下一轮对话起生效——若本轮不可调用，请提示用户继续发送一条消息。）";

/** 工具集装配依赖（服务流状态注入面） */
export interface ToolsetDeps {
  /** 会话工作流意图集登记（resolveWorkflowCreatorEnabled 三信号之一） */
  markWorkflowIntent(sessionId: number): void;
  /** 运行时工具禁用清单（安全中心注入；缺席不滤） */
  runtimeFilter?(): string[];
  /** 在飞轮判定（成员 chunk 快照累积门） */
  isStreaming(sessionId: number): boolean;
  accumulateSnapshot(sessionId: number, chunk: ChatStreamChunk): void;
  emit(sessionId: number, chunk: ChatStreamChunk): void;
  /** C4 tools 路由告警（一次/会话去重在服务侧状态；null=图执行无会话早退） */
  warnToolsUnsupported(sessionId: number | null, modelName: string): void;
}

/**
 * 专家推荐两跳组注入判定（原 chat.service 随迁）：agent 模式且未绑专家
 */
export function allowExpertRecommend(ctx: {
  mode: "agent" | "ask" | "plan";
  assistantRow: unknown;
}): boolean {
  return ctx.mode === "agent" && ctx.assistantRow === null;
}

/**
 * 成员模型构造（A2 批 Task 1 成员循环装配面；原 chat.service 随迁）：
 * createChatModel 工厂面原样复用（采样参数不随构造），返回 BaseChatModel
 * 直供 runMemberAgent 驱动 runChatStream 成员循环（构造不发网络请求，
 * assembleContext 期构造安全）。旧 120s 单轮熔断不再适用：多步循环由
 * maxSteps 12 + token 预算 + 会话中止三保险丝收敛（与主理人循环同语义，
 * 主链本无模型级超时）
 */
export function memberChatModel(
  modelRow: { modelId: string },
  providerRow: {
    type: string;
    baseUrl: string;
    apiKey?: string | null;
    extraHeaders?: string | null;
  },
): BaseChatModel {
  return createChatModel(
    {
      type: providerRow.type,
      baseUrl: providerRow.baseUrl,
      apiKey: providerRow.apiKey ?? undefined,
      extraHeaders: providerRow.extraHeaders,
    },
    modelRow.modelId,
  );
}

/**
 * 会话工具集收口（原 chat.service.collectToolDefinitions 迁出，行为
 * 逐行等价）：C4 tools 路由 → 注册面（专家推荐门 + MCP 自适应替换）→
 * 工作空间过滤（用户级能力白名单）→ plan 组项目专属剔除 → 场景门控 ×
 * 用户禁用两层过滤 → dispatch 成员装配
 */
export function collectChatToolDefinitions(
  deps: ToolsetDeps,
  agent: AgentStreamOptions,
  skills: SkillInfo[],
  isProjectSession: boolean,
  /** 专家团成员装配素材（A2 批 Task 1：runMember 闭包在此拼装——
   *  MemberHostCtx 的 toolDefinitions 取下方非 dispatch 基集） */
  team: MemberAssembly | null,
  gate: ToolGroupGate,
  expertRecommend: boolean,
  /** 会话模型窗口（MCP 折叠自适应批 skills-tools-mcp §6-3）：MCP 面
   *  按会话 contextWindow 动态调线（surfaceBudgetFor）；缺席回落注册层
   *  静态线（registry 内已按 4K 折叠的面），行为零漂移 */
  modelContextWindow?: number | null,
  /** 会话模型名（B2 批 Task 3，C4 tools 路由判定输入）：缺席视为未收录
   *  （不拦截——既有调用方/测试窄参零漂移） */
  modelName?: string | null,
): ToolDefinition[] {
  // C4 tools 路由（B2 批 Task 3）：catalog 显式 tools === false → 零注入
  // （内置+MCP+dispatch 全禁——模型收不到 tools，纯聊天跑）+ Log.warn
  // 一次/会话（键 sessionId，形态对齐 visionWarnedSessions 先例）；
  // undefined（已收录未声明）/未收录零拦截零变化。成员循环装配面经此
  // 传递覆盖：基集为空时 dispatch 不构造（runMemberAgent 不可达），
  // filterMemberTools([]) 亦为空——成员纯聊天，无需独立判定点
  if (!modelSupportsTools(modelName ?? "")) {
    deps.warnToolsUnsupported(agent.sessionId, modelName ?? "");
    return [];
  }
  // 专家推荐两跳组注入面（2026-11-01 目录出 system 批）：原 system
  // 目录段三合一条件的工具层平移——非 agent 模式/已绑专家时整组缺席
  // （目录在 list_experts 的工具结果里，工具缺席即目录缺席）；安全
  // 中心禁用面由外层 filterDisabledTools 统一收口（单名禁用单名消失）
  // MCP 会话级自适应（§6-3）：已装配 manager 时 registry 的 mcp__ 前缀面
  // 替换为 manager 自适应面（按会话窗口动态调线）；未装配（测试/局部
  // 构造）保留 registry 静态面——零扰动回落
  const useMcpAdaptive = mcpAdaptiveSourceInstalled();
  const registered = registry
    .getDefinitions()
    .filter(
      (def) =>
        (expertRecommend || !EXPERT_RECOMMEND_TOOL_NAMES.has(def.name)) &&
        (!useMcpAdaptive || !def.name.startsWith("mcp__")),
    )
    .concat(useMcpAdaptive ? mcpAdaptiveDefinitions(modelContextWindow) : []);
  const workspaceScoped = agent.workspacePath
    ? registered
    : registered.filter(
        (def) =>
          def.name.startsWith("mcp__") ||
          def.name === "bash" ||
          // library_search（审查余项⑨）：资料库用户级能力，未绑定目录
          // 会话同权检索
          def.name === LIBRARY_SEARCH_TOOL_NAME ||
          // search_history（spec 2026-11-02）：历史会话检索用户级能力，
          // 未绑定目录会话同权（对当前会话零访问经 ctx.sessionId 排除）
          def.name === HISTORY_SEARCH_TOOL_NAME ||
          // browser 四件（2026-11-01 审查快修）：执行按 sessionId 解析
          // GuestControl（browser-tools.ts），与绑定目录无涉——此前被
          // 工作空间过滤连带剔除，未绑定目录会话失去右栏浏览器操控
          // （server 桥版即常驻注入）；前缀式与 mcp__ 同 idiom，新增
          // browser_* 工具自动跟进
          def.name.startsWith("browser_") ||
          def.name === "create_skill" ||
          // 工作流五件（除 run_workflow）用户级 DB 实体不依赖工作空间
          // （WORKFLOW_NO_WORKSPACE_TOOLS 注释）——未绑目录会话经场景/
          // 意图开门后照常挂载，挂载元说明承诺由此兑现
          WORKFLOW_NO_WORKSPACE_TOOLS.has(def.name) ||
          // create_schedule 落库走默认空间兜底（未绑定会话同权，
          // 2026-10-29 裁定）——不属工作流门控组，独立能力未绑即可见
          def.name === AUTOMATION_TOOL_NAME ||
          def.name === WIDGET_TOOL_NAME ||
          def.name === CREATE_EXPERT_TOOL_NAME ||
          def.name === UPDATE_EXPERT_TOOL_NAME ||
          EXPERT_RECOMMEND_TOOL_NAMES.has(def.name),
      );
  const injected = isProjectSession
    ? workspaceScoped
    : // plan 组项目专属：非项目会话剔除（显式名集——2026-10-29 改名
      // 批次 todo_* 坍缩后原 plan_ 前缀过滤失效）
      workspaceScoped.filter((def) => !PLAN_TOOL_NAMES.includes(def.name));
  // 主理人基集（A2 批 Task 1 起两段式）：场景门控 + 用户禁用两层过滤
  // 先收口非 dispatch 面；dispatch 非门控组成员、禁用另有显式前置判定
  // （下方 runtimeFilter 检查），追加在基集之后与旧序语义等价
  // 注入层过滤（SP6 裁定 2）：禁用=对模型不存在；闭包实时读配置，
  // runtimeFilter 缺席（测试）不滤；两层叠加（spec §20 项 B）——场景
  // 门控在内层先剔（产品语义），用户禁用在外层后剔（安全配置语义）
  const base = filterDisabledTools(
    filterToolsBySession(
      [
        makeReadSkillTool(skills, (ctx, skill) => {
          if (skill.name !== WORKFLOW_CREATOR_SKILL_NAME) return;
          // 图执行无会话（sessionId null，去会话化）无会话意图集可挂——
          // 工作流意图尾注照发（指引文本），不落集
          if (ctx.sessionId !== null) {
            deps.markWorkflowIntent(ctx.sessionId);
          }
          return WORKFLOW_INTENT_NOTE;
        }),
        ...injected,
      ],
      gate,
    ),
    deps.runtimeFilter?.() ?? [],
  );
  // dispatch 禁用即跳过构造（二期 T3，与 system 侧 withDispatch 同
  // 口径）——工具每请求构造：runMember 闭包持成员循环 MemberHostCtx
  //（toolDefinitions 取上方基集：成员白名单本就剔除 dispatch/write，
  // 与全量集过滤后等价，且从源头杜绝成员拿到 dispatch——防递归双保险
  // 的装配侧半边）
  if (
    !team ||
    team.members.length === 0 ||
    (deps.runtimeFilter?.() ?? []).includes(DISPATCH_MEMBER_TOOL_NAME)
  ) {
    return base;
  }
  // 成员 chunk 经主理人流转发（A2 批 Task 2 裁定 4）：memberUpdate 增量
  // 与成员审批链 chunk 快照累积 + 全窗口广播同主循环 for-await 面——
  // 切回会话快照含成员审批横幅态；sessionId null（图执行无会话）无处
  // 可推，跳过（team 装配理论上不达，防御）
  const forwardMemberChunk = (chunk: ChatStreamChunk): void => {
    const streamSessionId = agent.sessionId;
    if (streamSessionId === null) {
      return;
    }
    if (deps.isStreaming(streamSessionId)) {
      deps.accumulateSnapshot(streamSessionId, chunk);
    }
    deps.emit(streamSessionId, chunk);
  };
  // 调度序号（memberUpdate round 字段源）：runMember 发起时递增分配，
  // 并行成员各持入口快照；流式卡按 memberId#round 分卡
  let memberRoundSeq = 0;
  const memberHost: Omit<MemberHostCtx, "round"> = {
    model: team.memberModel,
    toolDefinitions: base,
    agent,
    toTools: toLangChainTools,
    abortSignal: team.abortSignal,
    onChunk: forwardMemberChunk,
    settleApproval: team.settleApproval,
  };
  return [
    ...base,
    makeDispatchMemberTool({
      members: team.members,
      runMember: (member, task, context) =>
        runMemberAgent(member, task, context, {
          ...memberHost,
          round: (memberRoundSeq += 1),
        }),
      onMemberCall: team.onMemberCall,
      onMemberStart: team.onMemberStart,
      onMemberDone: team.onMemberDone,
      isAborted: () => team.abortSignal?.aborted === true,
    }),
  ];
}
