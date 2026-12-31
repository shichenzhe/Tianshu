// 聊天上下文组装（AR-T5 首刀，spec 2026-12-05-audit-remediation §5）：
// 自 chat.service.assembleContext（原 2194-2462，~270 行）整体迁出——
// 读库解析（session/model/provider/assistant/message）+ 纯组装链（模式/
// 项目/专家团/个性化/场景/工作流挂载元说明）+ team 装配素材，返回大
// 上下文对象供 sendRound/streamAndPersist/probeSendCost/getUsageBreakdown
// 四消费点。服务私有能力经 ChatAssemblyDeps 显式注入（chat-permission-center
// 构造注入先例）；模块级 prisma/纯函数依赖保持原位直引。行为与迁出前
// 逐行等价（this.X → deps.X，无逻辑改动）。
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  countTextTokens,
  parseBlocks,
  serializeBlocks,
  trimPersonalizationForBudget,
  type CompactionRow,
  type SummaryRequestInput,
} from "@tianshu/core";
import prisma from "../../../commons/prisma-client";
import type { Prisma } from "../../../generated/prisma/client";
import { buildPersonalizedSystem } from "../personalization/personalization.prompt";
import { loadPersonalization } from "../personalization/personalization.repo";
import { buildSystemPrompt } from "../agent/skill-prompt";
import type { SkillInfo } from "../agent/skill-loader";
import {
  isWorkflowGroupAllowed,
  skillDeclaredGroups,
  WORKFLOW_CREATOR_SKILL_NAME,
  type ToolGroupGate,
} from "../agent/tool-groups";
import {
  DISPATCH_MEMBER_TOOL_NAME,
  makeMemberCallRecorder,
  type DispatchMemberDoneEvent,
  type DispatchMemberStartEvent,
} from "../agent/dispatch-member-tool";
import type { AgentStreamOptions } from "../agent/tool-gate";
import {
  buildProjectSystemBase,
  type ProjectPromptContext,
} from "../../project/project-prompt";
import type { SessionRow } from "./session.repo";
import { mergeParams, type ChatModelParams } from "./param-merge";
import { buildScenarioSystem } from "./scenario-prompt";
import { withTimeBlock } from "./time-context";
import { mergeExpertSkills, parseJsonStringArray } from "./expert-catalog";
import { buildTeamLeadSystem, parseTeamMembers } from "./expert-team";
import { openProviderSecrets } from "../provider/provider-runtime";
import { sessionTranscripts } from "./session-transcript";
import { hooks } from "../hooks/hook-service";
import { isCompactDirectiveRow } from "./compaction-directive";

/** 助手行类型（原 chat.service 模块级定义随迁） */
type AssistantRow = NonNullable<
  Awaited<ReturnType<typeof prisma.assistant.findFirst>>
>;

/** P3 计划模式指令段（设计 spec §4 逐字；原 chat.service 随迁） */
const PLAN_MODE_INSTRUCTION =
  "当前处于计划模式：请先分析任务并输出完整可执行的计划（步骤/涉及文件/命令），在我明确确认之前不要调用任何工具执行操作。";

/**
 * 工作流挂载元说明（未挂载会话注入 system，场景段之后；原 chat.service
 * 随迁）：模型面对「工具面板没有 workflow_write」曾无从知晓解锁路径
 * （读 workflow-creator 下一轮挂载/新建 coding 会话），只能"猜生效时机"
 * 并以写文件绕行兜底——本段把挂载规则显式告知。措辞注意（2026-10-29
 * 现场回访校准）：场景是会话创建时锁定（无中途切换入口）、automation
 * 为后端预留值 UI 不可选——备选路径必须写「新建 coding 场景会话」，写
 * 「切换场景」模型会转述成不可操作的指引；首步须命令式（"请立即调用"），
 * 否则模型跳过读技能直接把备选路推给用户。注入条件四合一（缺一不注入）：
 * agent 模式（ask/plan 零工具语境无意义）、工作流组未挂载、
 * workflow-creator 在可读技能集（不在则 read_skill 指向死路）、
 * read_skill 未被安全中心禁用（G1 联动：目录段同款门控）
 */
const WORKFLOW_MOUNT_NOTE =
  "【工作流工具挂载】workflow_write 等工作流工具当前未挂载。需要创建或管理工作流时，请立即调用 read_skill 读取 workflow-creator 技能——读取后自用户的下一条消息起本会话自动挂载（届时请提示用户继续发送）；若用户接受另起会话，新建 coding 场景会话也会直接挂载。工作流定义应经 workflow_write 落库，不要以写文件方式绕行保存。";

/**
 * 按会话模式组装 system（P3 spec R5；原 chat.service 随迁）：ask 仅助手
 * 原文（技能清单不注入）；plan 在技能组装结果之后以空行追加计划指令段；
 * agent 现状
 */
function buildModeSystem(
  mode: "agent" | "ask" | "plan",
  base: string | undefined,
  skills: SkillInfo[],
): string | undefined {
  if (mode === "ask") {
    return base;
  }
  const withSkills = buildSystemPrompt(base, skills);
  if (mode !== "plan") {
    return withSkills;
  }
  return withSkills
    ? `${withSkills}\n\n${PLAN_MODE_INSTRUCTION}`
    : PLAN_MODE_INSTRUCTION;
}

/** 项目会话工具硬隔离结果（项目模块二期 §3.7）：ask 模式不适用（零工具零技能） */
interface ProjectToolIsolation {
  /** 过滤后技能清单（= 启用扫描结果 ∩ 挂载技能名，system 清单预设聚焦用） */
  skills: SkillInfo[];
  /** 声明段消费的项目上下文（技能名收窄到实际可用集，防声明未安装技能名） */
  declaredCtx: ProjectPromptContext;
}

/**
 * 项目会话能力预设（二期 §3.7 修正：预设≠围墙；原 chat.service 随迁）：
 * 技能清单与声明段按挂载集收窄（system prompt 引导优先），但工具集不做
 * 硬过滤——会话中可按需使用预设外的技能/连接器（read_skill 全量、mcp
 * 全量）。纯函数：由 assembleChatContext 在项目上下文非空且非 ask 模式
 * 时调用
 */
function isolateProjectTools(
  skills: SkillInfo[],
  projectCtx: ProjectPromptContext,
): ProjectToolIsolation {
  const mounted = skills.filter((skill) =>
    projectCtx.boundSkillNames.includes(skill.name),
  );
  return {
    skills: mounted,
    declaredCtx: {
      ...projectCtx,
      boundSkillNames: mounted.map((skill) => skill.name),
    },
  };
}

/**
 * 组装依赖（chat.service 私有能力的显式注入面）：仓储读取走函数化成员
 * （箭头包装保 this 绑定，调用侧一分不少）；可选成员缺席时与迁出前
 * 的可选链行为逐点对应（getRunFollowupContext/runtimeFilter 测试窄 stub
 * 缺席语义不变；getProjectPromptContext 项目 repo 缺席归一 null）
 */
export interface ChatAssemblyDeps {
  getSession(sessionId: number): Promise<SessionRow | null>;
  getEffectiveModelId(sessionId: number): Promise<number | null>;
  /** 中断续跑上下文（run-followup）：缺席/未启用返回 null */
  getRunFollowupContext?(sessionId: number): Promise<string | null>;
  /** agent 流选项（工具/授权/工作空间装配，chat.service 私有） */
  resolveAgentOptions(
    session: SessionRow,
    sessionId: number,
    modelId: number,
  ): Promise<AgentStreamOptions>;
  /** 工作流组挂载三信号判定（spec §20 项 B） */
  resolveWorkflowCreatorEnabled(sessionId: number): Promise<boolean>;
  /** 启用态技能清单（即时扫描 + DB 禁用过滤） */
  collectEnabledSkills(workspaceDir?: string): Promise<SkillInfo[]>;
  /** 全量扫描集（专家附带技能补入来源） */
  collectSkills(workspaceDir?: string): SkillInfo[];
  /** 项目提示上下文（项目 repo 缺席归一 null——非项目/未装配同语义） */
  getProjectPromptContext(
    projectId: number,
  ): Promise<ProjectPromptContext | null>;
  /** 运行时工具禁用清单（安全中心注入；缺席不滤） */
  runtimeFilter?(): string[];
  /** 生效上下文窗口（四层优先级，截断/压缩/面板分母同源） */
  effectiveContextWindow(
    modelRow: { modelId: string; contextWindow: number | null },
    providerRow: { contextWindow: number | null } | null,
  ): number;
  /** 成员模型构造（构造不发网络请求，组装期安全） */
  memberChatModel(
    modelRow: { modelId: string },
    providerRow: {
      type: string;
      baseUrl: string;
      apiKey?: string | null;
      extraHeaders?: string | null;
    },
  ): BaseChatModel;
  /** 审批决议单一出口（team.settleApproval 装配素材） */
  respondApproval(toolCallId: string, approved: boolean): boolean;
}

/**
 * 上下文视图（CH1 / CH9）：model = 模型回喂（压缩点之后 + 保留窗口 + system 带
 * 摘要）；summary = 压缩专用——不带 summaryInput 时供前置段算压缩计划（全量
 * 原始行、不按压缩点过滤），带 summaryInput 时是摘要请求轮的快路径（不读历史）
 */
export type ChatContextView = "model" | "summary";

/**
 * summary 视图给前置段的原始行（带 id——保留窗口按 id 切范围）：blocks 解析成
 * 块数组（纯逻辑按块类型读工具调用与文本）
 */
function toCompactionRows(
  rows: ReadonlyArray<{ id: number; role: string; blocks: string }>,
): CompactionRow[] {
  return rows.map((row) => ({
    id: row.id,
    role: row.role as "user" | "assistant",
    blocks: parseBlocks(row.blocks),
  }));
}

/** 摘要请求回喂的唯一一条消息（不落库）：文本化的对话 + 指令，由共享包装好 */
function summaryRequestHistory(input: SummaryRequestInput) {
  return [
    {
      role: "user" as const,
      blocks: serializeBlocks([
        { type: "text" as const, text: input.userText },
      ]),
    },
  ];
}

/** 保留窗口的 id 范围 (fromId, toId] */
interface KeptWindow {
  fromId: number;
  toId: number;
}

/**
 * 保留窗口（CH11）：会话行上的 (compactedKeptFromId, compactedKeptToId]。两列
 * 齐全且 from < to < 压缩点才算有窗口——两列为空是存量会话（改动前没有窗口）；
 * 次序不成立说明数据被手改坏。模型视图的读取范围与窗口内旧指令行的剔除都从
 * 这一处取，不各算一遍
 */
function keptWindowOf(session: SessionRow): KeptWindow | null {
  const { compactedKeptFromId: fromId, compactedKeptToId: toId } = session;
  if (
    fromId == null ||
    toId == null ||
    fromId >= toId ||
    toId >= (session.compactedUpToId ?? 0)
  ) {
    return null;
  }
  return { fromId, toId };
}

/** 压缩点之后的范围（没有窗口时就是全部读取范围） */
const afterCompactionPoint = (
  session: SessionRow,
): Prisma.messageWhereInput => ({
  id: { gt: session.compactedUpToId ?? 0 },
});

/** 保留窗口的读取范围 (fromId, toId] */
const keptWindowRange = (kept: KeptWindow): Prisma.messageWhereInput => ({
  id: { gt: kept.fromId, lte: kept.toId },
});

/**
 * 模型视图的历史读取范围（CH11 保留窗口）：未压缩 = 会话全量；压缩态 = 压缩点之后
 * ∪ 保留窗口。没有窗口时按旧行为只读压缩点之后：宁可不带窗口，也不把旧的
 * 指令行与摘要行带回模型历史
 */
function modelHistoryWhere(
  session: SessionRow,
  sessionId: number,
  compacted: boolean,
  keptWindow: KeptWindow | null,
): Prisma.messageWhereInput {
  if (!compacted) {
    return { sessionId };
  }
  if (!keptWindow) {
    return { sessionId, ...afterCompactionPoint(session) };
  }
  return {
    sessionId,
    OR: [afterCompactionPoint(session), keptWindowRange(keptWindow)],
  };
}

/**
 * 保留窗口里的压缩指令行不回喂（会话压缩加固批 2 的读取侧兜底）：批 1 之前
 * 失败的压缩会把指令行留在历史里；前置段算计划时把指令行剔出了候选，窗口
 * 按 id 切，指令行仍可能落在窗口内（紧贴下界，或夹在两个保留组之间）。只动
 * 窗口内的行（id ≤ 窗口上界）——压缩点之后的行与改动前一致
 */
function withoutWindowDirectives<
  T extends { id: number; role: string; blocks: string },
>(rows: T[], keptWindow: KeptWindow | null): T[] {
  if (!keptWindow) {
    return rows;
  }
  return rows.filter(
    (row) =>
      row.id > keptWindow.toId ||
      !isCompactDirectiveRow({
        role: row.role,
        blocks: parseBlocks(row.blocks),
      }),
  );
}

/**
 * 聊天上下文组装（原 chat.service.assembleContext 迁出，行为逐行等价）：
 * 会话/模型/助手解析 → 参数合并 → 历史截断点下推读取 + 时间行注入 →
 * 模式/工具门控/技能/项目隔离/专家团/个性化/场景/工作流挂载说明全链组装。
 * view（会话压缩加固批 1，CH1）：summary 视图忽略压缩点过滤、system 不拼
 * 旧摘要；model 视图为现状。summary 视图带 summaryInput 即摘要请求轮（CH9）：
 * history 恒为一条 user 消息、system 固定为摘要提示词，不读历史内容（快路径）
 */
export async function assembleChatContext(
  deps: ChatAssemblyDeps,
  sessionId: number,
  userId: number,
  overrides?: ChatModelParams,
  view: ChatContextView = "model",
  summaryInput?: SummaryRequestInput,
) {
  const session = await deps.getSession(sessionId);
  if (!session || session.userId !== userId) {
    throw new Error("SESSION_NOT_FOUND");
  }
  const modelId = await deps.getEffectiveModelId(sessionId);
  if (!modelId) {
    throw new Error("NO_MODEL");
  }
  const modelRow = await prisma.model.findUnique({ where: { id: modelId } });
  const providerRow = modelRow
    ? await prisma.provider.findUnique({
        where: { id: modelRow.providerId },
      })
    : null;
  if (!modelRow || !providerRow) {
    throw new Error("MODEL_OR_PROVIDER_MISSING");
  }
  // 凭证列解密（批1A 收口）：行内 apiKey/extraHeaders 为 enc:v1: 密文，
  // 后续一切消费（主链/成员补全/起标题）以解密后明文喂 createChatModel
  const providerRuntimeRow: typeof providerRow = {
    ...providerRow,
    ...(await openProviderSecrets(providerRow)),
  };
  const assistantRow: AssistantRow | null = session.assistantId
    ? await prisma.assistant.findUnique({
        where: { id: session.assistantId },
      })
    : null;

  const merged = mergeParams([
    {
      temperature: modelRow.temperature ?? undefined,
      topP: modelRow.topP ?? undefined,
      maxTokens: modelRow.maxTokens ?? undefined,
    },
    {
      temperature: assistantRow?.temperature ?? undefined,
      topP: assistantRow?.topP ?? undefined,
      maxTokens: assistantRow?.maxTokens ?? undefined,
    },
    overrides,
  ]);

  // /compact 压缩态:历史只取压缩点之后(摘要经 system 注入替代旧消息)
  // 宽松判空:旧会话/测试 stub 字段可能为 undefined,均视为未压缩
  // summary 视图(CH1)恒按未压缩:既有的 where 下推与 systemWithSummary
  // 拼接都挂在 compacted 上,为假时自然不生效
  const compacted =
    view === "model" &&
    session.compactedUpToId != null &&
    session.summary != null;
  // 保留窗口（CH11）：读取范围与窗口内旧指令行的剔除共用这一处判定
  const keptWindow = compacted ? keptWindowOf(session) : null;
  // 摘要请求轮（CH9）：summary 视图带了 summaryInput——history 是装配好的一条
  // user 消息，不读历史内容
  const summaryRequestInput = view === "summary" ? summaryInput : undefined;
  const isSummaryRequest = summaryRequestInput !== undefined;
  // 压缩点下推到 SQL(id gt),已压缩的旧消息不再读回大 blocks 字段;保留窗口
  // (CH11)另起一个 OR 分支带回最近的原文——范围判定单份在 modelHistoryWhere
  const rows = isSummaryRequest
    ? []
    : await prisma.message.findMany({
        where: modelHistoryWhere(session, sessionId, compacted, keptWindow),
        orderBy: { id: "asc" },
        select: {
          id: true,
          role: true,
          blocks: true,
          error: true,
          createdAt: true,
        },
      });
  const rawRows = rows.filter((row) => row.role !== "system" && !row.error);
  // 模型视图：保留窗口里旧的压缩指令行不回喂（读取侧兜底，范围只到窗口上界）；
  // summary 视图给前置段的 compactionRows 仍带全部原始行（前置段自己剔）
  const modelRows =
    view === "model" ? withoutWindowDirectives(rawRows, keptWindow) : rawRows;
  const history = isSummaryRequest
    ? summaryRequestHistory(summaryRequestInput)
    : modelRows.map((row) => ({
        role: row.role as "user" | "assistant",
        blocks: row.blocks,
      }));
  // summary 视图不带 summaryInput = 前置段的装配：带出带 id 的原始行供算压缩
  // 计划（过滤规则同 history——系统行与带 error 的行已剔除；压缩指令行由
  // 前置段剔除；不经模型视图的窗口内指令行剔除）
  const compactionRows =
    view === "summary" && !isSummaryRequest
      ? toCompactionRows(rawRows)
      : undefined;
  // 时间行注入（time-context）：最后一条 user 消息 blocks 头部——每次
  // 请求重拼随请求刷新（计划工具 dueDate 的「今天」基准）；放这里而非
  // system 是为前缀缓存（见 time-context 头注释），system 与历史保持
  // 逐字节稳定。只对模型视图（摘要请求的时间行由共享包拼在指令之前）。倒序找
  // （findLastIndex 为 ES2023，lib 只到 ES2022）
  if (view === "model") {
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role === "user") {
        history[i] = {
          ...history[i],
          blocks: withTimeBlock(history[i].blocks, new Date()),
        };
        break;
      }
    }
  }

  const agent = await deps.resolveAgentOptions(session, sessionId, modelId);
  // P3 模式组装（spec R5）：DB null/未识别值归一 agent；ask 零工具零技能
  // （扫描整个跳过：技能清单与 read_skill 均不注入），plan 仅追加指令段
  const mode: "agent" | "ask" | "plan" =
    session.mode === "ask" || session.mode === "plan" ? session.mode : "agent";
  // 工具分组场景门控判定输入（spec §20 项 B）：collectToolDefinitions
  // 收口消费（ask 模式零工具，toolGate 仅随 ctx 携带不生效）
  const toolGate: ToolGroupGate = {
    scenario: session.scenario,
    assistantBound: session.assistantId != null,
    workflowCreatorEnabled: await deps.resolveWorkflowCreatorEnabled(sessionId),
  };
  const skills =
    mode === "ask" ? [] : await deps.collectEnabledSkills(agent.workspacePath);
  // 扫描全集（专家附带技能补入来源，专家 2.0）：ask 零技能本就空集不扫；
  // 同步直调（与上行启用集各扫一次，技能目录小扫描快——skill-loader §2）
  const allScanned =
    mode === "ask" ? [] : deps.collectSkills(agent.workspacePath);
  // 压缩态摘要段:拼在模式 system 之后(无 base 时单独成段)
  // 个性化段注入（spec §4.5）：persona 前置 + 行为段后置，全默认时逐字节还原
  // 项目会话（项目模块一期 spec §5）：base = 项目指令 + 挂载专家（预设）+
  // 会话所选助手 prompt + 预设能力声明；非项目会话为原助手 prompt。
  // 能力预设（二期 §3.7 修正）：技能清单按挂载集收窄（system 预设聚焦），
  // 工具集不硬过滤——read_skill/mcp 全量可用，会话中可按需用预设外能力
  const projectCtx = session.projectId
    ? await deps.getProjectPromptContext(session.projectId)
    : null;
  const isolation =
    projectCtx && mode !== "ask"
      ? isolateProjectTools(skills, projectCtx)
      : null;
  // 专家附带技能并入（专家 2.0）：绑定专家的会话把 skillNames 中已安装
  // 技能并入清单（未启用可补入、已卸载静略，expert-catalog 纯函数）；
  // 项目会话挂载集收窄优先，不并入
  const sessionSkills = isolation
    ? isolation.skills
    : mergeExpertSkills(
        skills,
        parseJsonStringArray(assistantRow?.skillNames ?? null),
        allScanned,
      );
  // per-skill 工具声明批（skills-tools-mcp §6-1）：挂载集（system 清单
  // 同源集）frontmatter `tools` 声明并集驱动工具组挂载——「技能即开关」
  // 泛化（内置 workflow-creator 不声明，仍走三信号特判——builtin 恒
  // 启用，声明式会让门恒开）
  toolGate.skillGroups = skillDeclaredGroups(sessionSkills);
  const baseProjectCtx = isolation ? isolation.declaredCtx : projectCtx;
  // 专家团会话（二期 spec）：team 助手且解析出合法成员时 base 换主理人
  // 组装（成员清单+协作铁律）。members 为 prisma 原始 JSON 字符串列，
  // 需自行 parseTeamMembers（toRecord 恒数组的语义不适用于原始行）；
  // 以 expertType==="team" 判别而非 members 非空（agent 行也有该列）。
  // dispatch 被安全中心禁用或 ask 模式（零工具——铁律段指示的
  // 调度在 ask 下无从发生，与技能清单同缺席语义）时不组装铁律段与
  // 工具说明——system 与工具集同缺席（T3 collectToolDefinitions 同
  // 口径），对齐目录段 G1 门控的 runtimeFilter 读法（缺席不滤）；
  // plan 模式工具集仍在 → dispatch 同注入，铁律保留；空成员
  // teamLeadSystem 为 null 回退裸 prompt
  const teamMembers =
    assistantRow?.expertType === "team"
      ? parseTeamMembers(assistantRow.members)
      : [];
  const teamLeadSystem =
    teamMembers.length > 0
      ? buildTeamLeadSystem({
          leadPrompt: assistantRow?.systemPrompt ?? "",
          members: teamMembers,
          withDispatch:
            mode === "ask"
              ? false
              : !(deps.runtimeFilter?.() ?? []).includes(
                  DISPATCH_MEMBER_TOOL_NAME,
                ),
        })
      : null;
  // 嵌入而非替换：主理人组装进助手 prompt 槽位（项目会话项目指令段与
  // 挂载专家声明段保留，buildProjectSystemBase 段序在前）
  const base = baseProjectCtx
    ? buildProjectSystemBase(
        baseProjectCtx,
        teamLeadSystem ?? assistantRow?.systemPrompt,
      )
    : (teamLeadSystem ?? assistantRow?.systemPrompt);
  // 批9（2026-11-05）记忆域：画像按 userId 命名空间读取（A 画像不进 B
  // 对话）+ 注入预算治理（P6：超预算按段优先级裁剪，customInstructions >
  // memory > 工作背景/个人背景 > 当前关注 > 近期动态；预算内逐字节稳定）
  const personalization = trimPersonalizationForBudget(
    await loadPersonalization(userId),
    deps.effectiveContextWindow(modelRow, providerRuntimeRow),
  );
  const modeSystem = buildModeSystem(mode, base, sessionSkills);
  const personalized = buildPersonalizedSystem(personalization, modeSystem);
  // 记忆占用（usage 面板透出）：个性化段实际注入 token —— personalized
  // 与 mode 段的字符差（包含裁剪后的真实注入量；空个性化 = 0）
  // （B4 批 Task 2：计量换 countTextTokens 校准基线）
  const personalizationTokens = personalized
    ? Math.max(
        0,
        countTextTokens(personalized) -
          (modeSystem ? countTextTokens(modeSystem) : 0),
      )
    : 0;
  // 专家目录段已删（2026-11-01 目录出 system 批，spec 见
  // docs/superpowers/specs/2026-11-01-expert-catalog-to-tool-design.md）：
  // 目录随 list_experts 两跳工具注入面走（collectToolDefinitions
  // expertRecommend 参），system 侧零注入——未绑专家 agent 会话每轮
  // 省 ~2970 字符（原 86% 固定开销归零，仅推荐真实发生时经工具结果
  // 付一次性目录成本）
  // 场景提示段注入（新建任务 spec §4.2）：session.scenario 非空且已知时
  // 追加到 system 末尾；未知值/null 原样返回 base
  const scenarioSystem = buildScenarioSystem(
    session.scenario as string | null | undefined,
    personalized,
  );
  // 工作流挂载元说明（条件见 WORKFLOW_MOUNT_NOTE 注释）：未挂载会话
  // 在场景段之后追加，模型由此知道解锁路径而非"猜生效时机"
  const workflowNoteOn =
    mode === "agent" &&
    !isWorkflowGroupAllowed(toolGate) &&
    sessionSkills.some((s) => s.name === WORKFLOW_CREATOR_SKILL_NAME) &&
    !(deps.runtimeFilter?.() ?? []).includes("read_skill");
  const baseSystem = workflowNoteOn
    ? `${scenarioSystem ? `${scenarioSystem}\n\n` : ""}${WORKFLOW_MOUNT_NOTE}`
    : scenarioSystem;
  const runContext = await deps.getRunFollowupContext?.(sessionId);
  const systemWithRun = runContext
    ? [baseSystem, runContext].filter(Boolean).join("\n\n")
    : baseSystem;
  // 摘要请求轮：system 固定为摘要助手提示词（CH9）；压缩态摘要段（model 视图）
  // 拼在模式 system 之后(无 base 时单独成段)
  const systemWithSummary = isSummaryRequest
    ? summaryRequestInput.system
    : compacted && session.summary
      ? `${systemWithRun ? `${systemWithRun}\n\n` : ""}【此前对话摘要】\n${session.summary}`
      : systemWithRun;
  return {
    session,
    modelId,
    modelRow,
    providerRow: providerRuntimeRow,
    assistantRow,
    merged,
    compacted,
    history,
    /** 摘要请求轮（CH9）：编排器据此不挂工具、不标缓存断点 */
    summaryRequest: isSummaryRequest,
    /** summary 视图不带 summaryInput 时在场：带 id 的原始行（供前置段算压缩计划） */
    compactionRows,
    agent,
    mode,
    skills: sessionSkills,
    /** read_skill 消费集：非项目会话与 system 清单同源（专家附带技能
     *  展示即可读——绑定专家即显式激活）；项目会话维持挂载收窄前的
     *  全量启用扫描集（预设≠围墙，二期 §3.7，专家附带不并入） */
    allSkills: isolation ? skills : sessionSkills,
    /** 项目会话标记（plan_* 项目专属工具注入判定） */
    isProjectSession: isolation !== null,
    /** 工具分组场景门控判定输入（spec §20 项 B）：collectToolDefinitions
     *  收口与 getUsageBreakdown/probeSendCost 估算同一来源（口径一致） */
    toolGate,
    /** 专家团调度注入面（二期 T3 / A2 批 Task 1 升格成员 agent 循环）：
     *  team 助手且成员非空时 dispatch 的装配素材（成员集 + 成员模型 +
     *  审批行清理口 + 埋点）；runMember 闭包由 collectToolDefinitions
     *  在工具集收口后拼装（MemberHostCtx.toolDefinitions 依赖工具集）；
     *  abortSignal 由 streamAndPersist 调用点随当次流补入；
     *  onMemberCall（可观测性批 2026-11-05）：成员循环 token 进
     *  llmCallEvent（meta 携带成员名/轮次——usage 来自 runMember 终态
     *  usage 块，多轮全步累加） */
    team:
      teamMembers.length > 0
        ? {
            members: teamMembers,
            memberModel: deps.memberChatModel(modelRow, providerRuntimeRow),
            settleApproval: (toolCallId: string, approved: boolean) =>
              deps.respondApproval(toolCallId, approved),
            onMemberCall: makeMemberCallRecorder({
              prisma,
              userId: session.userId ?? null,
              sessionId,
              modelId,
            }),
            // HK：成员循环启动 → SubagentStart（门面自吞错）
            onMemberStart: (event: DispatchMemberStartEvent) =>
              void hooks().subagentStart({
                sessionId,
                memberId: event.memberId,
                memberName: event.memberName,
                task: event.task,
              }),
            // TR：成员派发收敛 → transcript subagent 行；HK：SubagentStop（仅记录）
            onMemberDone: (event: DispatchMemberDoneEvent) => {
              void sessionTranscripts().recordSubagentEvent(sessionId, event);
              void hooks().subagentStop({
                sessionId,
                memberId: event.memberId,
                memberName: event.memberName,
              });
            },
          }
        : null,
    baseSystem,
    systemWithSummary,
    /** 记忆占用（批9 P6）：个性化段实际注入 token（persona/画像/手动
     *  记忆/指令等；含于 system 项——usage 面板拆解展示，不加总） */
    personalizationTokens,
  };
}

/** 组装结果类型（chat.service 四消费点共用形状） */
export type ChatAssembly = Awaited<ReturnType<typeof assembleChatContext>>;

/** summary 视图不带摘要请求的装配结果（压缩前置段算计划用）：给前置段的原始
 *  行必在场——其它视图没有这个字段。服务层按调用形状把返回类型收窄到它
 *  （assembleContext 的重载），前置段据此不设兜底 */
export type ChatCompactionAssembly = ChatAssembly & {
  compactionRows: CompactionRow[];
};
