/**
 * 上下文组装模块（OM-S4b 首刀，自 chat-runner.service.ts 迁出——mirror
 * desktop chat-context-assembly.ts 同构）：会话/工作空间/模型/助手行装配、
 * 历史截取与时间块注入、个性化 system 组装、agent 运行选项（审批/权限/
 * 记忆查表面）。服务经 ChatContextAssemblyDeps 显式注入回调——模块不
 * 反向 import 服务（回调倒置，AR-T5 同款纪律）。
 */
import path from 'node:path';
import type { Prisma, SessionRecord } from '@prisma/client';
import { openSecret } from 'src/commons/security/secret-field';
import type { PrismaService } from 'src/commons/database/prisma.service';
import {
  buildPersonalizedSystem,
  buildScenarioSystem,
  effectiveContextWindow as effectiveContextWindowOf,
  isRememberedPermission,
  mergeParams,
  recordToolCall,
  withTimeBlock,
} from '@tianshu/core';
import { buildSystemPrompt, type SkillSummary } from '../skill-prompt';
import { loadSkills, type SkillInfo } from '../tools/skill-loader';
import type { AgentStreamOptions } from '../tools/tool-gate';
import type { ToolHooksPort } from '../tools/tool-hooks';
import { normalizeWorkspacePath } from '../tools/workspace-path';
import { loadPersonalization } from '../personalization';
import type { PermissionStore } from '../tools/permission-mode';
import type { ApprovalCoordinator } from '../tools/approval';
import type { HookPermissionMode } from '@tianshu/core/dist/hooks';

/** hook 载荷的权限档位：会话 full 授权为 full，其余 default（门面各触发点同款） */
export function hookPermissionModeOf(
  permissions: Pick<PermissionStore, 'get'>,
  sessionId: number,
): HookPermissionMode {
  return permissions.get(sessionId) === 'full' ? 'full' : 'default';
}

/** 组装面所需的运行配置窄面（服务 ChatRunnerConfig 结构兼容直传） */
export interface ChatAssemblyConfig {
  allowDangerousTools: boolean;
  deleteProtection: boolean;
  accessMode: 'default' | 'manual' | 'auto-approve' | (string & {});
  approvalTimeoutMs?: number;
}

/** 工具 hook 端口装配入参（HK 批 3）：ChatRunnerService 提供装配函数 */
export interface ToolHooksInput {
  sessionId: number;
  /** 会话工作空间绑定目录（规范化后）；未绑定为 null（门面回落数据根） */
  cwd: string | null;
  permissionMode: 'default' | 'full';
}

/** 首刀依赖注入面：数据访问 + 配置派生 + 运行态窄面（回调倒置） */
export interface ChatContextAssemblyDeps {
  prisma: PrismaService;
  config(): ChatAssemblyConfig;
  skillsDir(): string;
  trashRoot(): string;
  permissions: Pick<PermissionStore, 'get'>;
  approvals: Pick<ApprovalCoordinator, 'request'>;
  lastUserMessageId(sessionId: number): Promise<number | null>;
  runFollowupContext(sessionId: number, userId: number): Promise<string | null>;
  /** HK 批 3：工具 hook 端口装配（仅聊天流由 ChatRunnerService 提供；无人值守
   *  链路不给——agent.hooks 缺席，判定链零变化） */
  toolHooksFor?: (input: ToolHooksInput) => ToolHooksPort;
}

/** P3 计划模式指令段（设计 spec §4 逐字；原 run-chat-stream.ts 副本迁入） */
const PLAN_MODE_INSTRUCTION =
  '当前处于计划模式：请先分析任务并输出完整可执行的计划（步骤/涉及文件/命令），在我明确确认之前不要调用任何工具执行操作。';

/**
 * 按会话模式组装 system（P3 spec R5）：ask 仅助手原文（技能清单不注入）；
 * plan 在技能组装结果之后以空行追加计划指令段；agent 现状
 */
function buildModeSystem(
  mode: 'agent' | 'ask' | 'plan',
  base: string | undefined,
  skills: SkillSummary[],
): string | undefined {
  if (mode === 'ask') {
    return base;
  }
  const withSkills = buildSystemPrompt(base, skills);
  if (mode !== 'plan') {
    return withSkills;
  }
  return withSkills
    ? `${withSkills}\n\n${PLAN_MODE_INSTRUCTION}`
    : PLAN_MODE_INSTRUCTION;
}

/** 上下文组装结果（assembleContext 产物，streamAndPersist 消费） */
export interface AssembledContext {
  /** 模型行（modelId 字符串 = 供 SDK 的模型标识；id = 落库列；
   *  fallbackModelId = 备用模型行引用，批5 fallback 消费） */
  modelRow: { id: number; modelId: string; fallbackModelId: number | null };
  /** 会话当前助手 id（落库列；请求级覆盖已写回会话行） */
  assistantId: number | null;
  /** 助手行（修复环 Round 1：fallback 备选参数的 assistant 上层来源） */
  assistantRow: {
    temperature: number | null;
    topP: number | null;
    maxTokens: number | null;
  } | null;
  providerRow: {
    type: string;
    baseUrl: string;
    apiKey?: string | null;
    extraHeaders?: string | null;
  };
  merged: ReturnType<typeof mergeParams>;
  contextWindow: number | undefined;
  history: Array<{ role: 'user' | 'assistant'; blocks: string }>;
  systemWithSummary: string | undefined;
  agent: AgentStreamOptions;
  mode: 'agent' | 'ask' | 'plan';
  skills: SkillInfo[];
  isProjectSession: boolean;
  /** 发起场景（F1 门控消费：automation/coding 带工作流工具面——mirror
   *  tool-groups filterToolsBySession 的轻量复刻位） */
  scenario: string | null;
}

/**
 * 模型末位兜底（P1）：currentModelId 与 defaultModelId 双空时取首个启用的
 * llm 模型——type="llm" 且 model.enabled，随 provider.enabled。model 与
 * provider 无 Prisma relation（schema：关联列普通列、service 层维护），
 * 启用集先取 provider id 再筛模型（mirror polishText 同款两步查）。
 * 再无可用模型返回 null（调用方维持 NO_MODEL，文案已含配置指引）
 */
async function firstEnabledLlmModelId(
  userId: number,
  deps: ChatContextAssemblyDeps,
): Promise<number | null> {
  const providers = await deps.prisma.provider.findMany({
    where: { enabled: true, userId },
    select: { id: true },
  });
  if (providers.length === 0) {
    return null;
  }
  const model = await deps.prisma.model.findFirst({
    where: {
      type: 'llm',
      enabled: true,
      providerId: { in: providers.map((row) => row.id) },
    },
    orderBy: { id: 'asc' },
    select: { id: true },
  });
  return model?.id ?? null;
}

/**
 * 技能清单即时扫描（设计 spec §2）：每次 run 现算、无缓存——增删技能免
 * 重启生效；用户级目录始终加载，工作空间级仅在绑定目录时追加。
 * T6 复审 M2 / spec §13 项 4：目录扫描后按 skillRecord.enabled 过滤——
 * 禁用即时生效，禁用对模型=不存在（system 清单与 read_skill 同步剔除）；
 * 仅用户级受管（mirror filterDisabledSkills 同构：工作空间级项目本地
 * 技能不经全局启用开关）
 */
async function collectChatSkills(
  workspaceDir: string | undefined,
  deps: ChatContextAssemblyDeps,
): Promise<SkillInfo[]> {
  const dirs: Array<{ dir: string; source: 'user' | 'workspace' }> = [
    { dir: deps.skillsDir(), source: 'user' },
  ];
  if (workspaceDir) {
    dirs.push({
      dir: path.join(workspaceDir, '.tianshu', 'skills'),
      source: 'workspace',
    });
  }
  const scanned = loadSkills(dirs);
  const disabled = await deps.prisma.skillRecord.findMany({
    where: { enabled: false },
    select: { name: true },
  });
  const disabledNames = new Set(disabled.map((row) => row.name));
  return scanned.filter(
    (skill) => !(skill.source === 'user' && disabledNames.has(skill.name)),
  );
}

/** 上下文视图：model = 模型回喂（压缩点之后 + system 带摘要）；summary = 摘要轮专用（全量历史、system 不带摘要） */
export type ChatContextView = 'model' | 'summary';

/**
 * 模型视图的历史读取范围（CH11 保留窗口）：未压缩 = 会话全量；压缩态 = 压缩点
 * 之后 ∪ 保留窗口 (compactedKeptFromId, compactedKeptToId]。窗口只在两列齐全且
 * from < to < 压缩点时生效——两列为空是存量会话（改动前没有窗口）；次序不成立
 * 说明数据被手改坏，按旧行为读：宁可不带窗口，也不把旧的指令行与摘要行带回
 * 模型历史
 */
function modelHistoryWhere(
  session: SessionRecord,
  sessionId: number,
  compacted: boolean,
): Prisma.MessageRecordWhereInput {
  if (!compacted) {
    return { sessionId };
  }
  const upToId = session.compactedUpToId ?? 0;
  const { compactedKeptFromId: fromId, compactedKeptToId: toId } = session;
  if (fromId == null || toId == null || fromId >= toId || toId >= upToId) {
    return { sessionId, id: { gt: upToId } };
  }
  return {
    sessionId,
    OR: [{ id: { gt: upToId } }, { id: { gt: fromId, lte: toId } }],
  };
}

/**
 * 聊天上下文组装（mirror desktop assembleChatContext 同构）：会话/模型/助手
 * 解析 → 参数合并 → 压缩态过滤历史（+时间行注入）→ agent/模式/技能 → system。
 * view：summary 视图忽略压缩点过滤、system 不拼旧摘要——摘要轮读到全量原始
 * 历史（库里的压缩态在摘要轮期间不动）；model 视图为现状
 */
export async function assembleChatContext(
  sessionId: number,
  userId: number,
  deps: ChatContextAssemblyDeps,
  view: ChatContextView = 'model',
): Promise<AssembledContext> {
  const session = await deps.prisma.sessionRecord.findFirst({
    where: { id: sessionId, userId },
  });
  if (!session) {
    throw new Error('SESSION_NOT_FOUND');
  }
  const workspace = await deps.prisma.workspace.findUnique({
    where: { id: session.workspaceId },
  });
  let modelId = session.currentModelId ?? workspace?.defaultModelId ?? null;
  if (!modelId) {
    // P1 双空兜底：远控空建会话 + fresh 库首用，取首个可用 llm 模型
    modelId = await firstEnabledLlmModelId(userId, deps);
    if (!modelId) {
      throw new Error('NO_MODEL');
    }
  }
  const modelRow = await deps.prisma.model.findUnique({
    where: { id: modelId },
  });
  const providerRow = modelRow
    ? await deps.prisma.provider.findUnique({
        where: { id: modelRow.providerId },
      })
    : null;
  if (!modelRow || !providerRow) {
    throw new Error('MODEL_OR_PROVIDER_MISSING');
  }
  const assistantRow = session.assistantId
    ? await deps.prisma.assistant.findUnique({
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
  ]);

  // /compact 压缩态：历史只取压缩点之后（摘要经 system 注入替代旧消息）；
  // 宽松判空与 mirror 同口径。summary 视图恒按未压缩：既有的 where 下推与
  // systemWithSummary 拼接都挂在 compacted 上，为假时自然不生效。
  // 压缩点下推到 SQL（id gt），已压缩的旧消息不再读回大 blocks 字段；保留窗口
  // （CH11）另起一个 OR 分支带回最近的原文——范围判定单份在 modelHistoryWhere
  const compacted =
    view === 'model' &&
    session.compactedUpToId != null &&
    session.summary != null;
  const history = (
    await deps.prisma.messageRecord.findMany({
      where: modelHistoryWhere(session, sessionId, compacted),
      orderBy: { id: 'asc' },
      select: { role: true, blocks: true, error: true },
    })
  )
    .filter((row) => row.role !== 'system' && !row.error)
    .map((row) => ({
      role: row.role as 'user' | 'assistant',
      blocks: row.blocks,
    }));
  // 时间行注入（time-context）：最后一条 user 消息 blocks 头部——每次请求
  // 重拼随请求刷新；放这里而非 system 是为前缀缓存
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === 'user') {
      history[i] = {
        ...history[i],
        blocks: withTimeBlock(history[i].blocks, new Date()),
      };
      break;
    }
  }

  // 模式归一（P3 spec R5）：DB null/未识别值归一 agent；ask 零工具零技能
  const mode: 'agent' | 'ask' | 'plan' =
    session.mode === 'ask' || session.mode === 'plan' ? session.mode : 'agent';
  // 模式为 plan 的属地依据：会话关联项目即视为项目会话（plan_* 注入判定）
  const isProjectSession = session.projectId != null;

  const workspaceDir = workspace?.directoryPath?.trim()
    ? normalizeWorkspacePath(workspace.directoryPath)
    : null;
  const skills =
    mode === 'ask'
      ? []
      : await collectChatSkills(workspaceDir ?? undefined, deps);

  const modeSystem = buildModeSystem(mode, assistantRow?.systemPrompt, skills);
  // 个性化段注入（PL-1，mirror chat.service assembleContext 同构）：
  // persona 前置 + 行为段（风格/身份/记忆/画像/指令）后置包裹 modeSystem，
  // 场景段仍居末；全默认（无头端 Profile 初始为空）时逐字节还原 modeSystem
  // （D8），行为与 mirror 未配置一致。每轮现查 option 不缓存
  const personalization = await loadPersonalization(deps.prisma.option);
  const personalized = buildPersonalizedSystem(personalization, modeSystem);
  const baseSystem = buildScenarioSystem(session.scenario, personalized);
  const runContext = await deps.runFollowupContext(sessionId, userId);
  const systemWithRun = runContext
    ? [baseSystem, runContext].filter(Boolean).join('\n\n')
    : baseSystem;
  const systemWithSummary =
    compacted && session.summary
      ? `${systemWithRun ? `${systemWithRun}\n\n` : ''}【此前对话摘要】\n${session.summary}`
      : systemWithRun;

  const config = deps.config();
  return {
    modelRow,
    assistantId: session.assistantId,
    assistantRow,
    // 安全批 C4：凭证密文源头解密（ctx 消费点直接得明文）
    providerRow: {
      ...providerRow,
      apiKey: openSecret('provider.apiKey', providerRow.apiKey),
      extraHeaders: openSecret(
        'provider.extraHeaders',
        providerRow.extraHeaders,
      ),
    },
    merged,
    // 四层兜底（批5 目录层）：model 显式 > 内置目录 > DEFAULT（server
    // Provider 表无 contextWindow 列，provider 层缺席）——截断与 usage
    // 拆解两消费同源生效值
    contextWindow: effectiveContextWindowOf(
      modelRow.modelId,
      modelRow.contextWindow,
      null,
    ),
    history,
    systemWithSummary,
    agent: {
      sessionId,
      userId: session.userId ?? undefined,
      modelId,
      workspacePath: workspaceDir ?? undefined,
      projectId: session.projectId ?? null,
      allowDangerousTools: config.allowDangerousTools,
      // 监控埋点（MO 批；mirror 同位）：终态工具事件 fire-and-forget
      toolStats: (e) =>
        void recordToolCall(deps.prisma, {
          ...e,
          scene: 'chat',
          userId: session.userId ?? null,
          sessionId,
        }),
      // auto-approve 配置等价会话 full 模式（mirror 语义），撤回配置即收回
      fullAccess: () =>
        deps.permissions.get(sessionId) === 'full' ||
        config.accessMode === 'auto-approve',
      // 工作空间工具记忆查表（审批记忆批）：session/approve remember
      // 写入——同空间同工具 write 免审；未记忆恒审批（原安全侧语义）。
      // 参数级审批批（批7 security P1-3）：查表/匹配/lastUsedAt 回写单源
      // @tianshu/core isRememberedPermission（pattern 行参数级匹配，
      // 无 pattern 行旧全等语义；mirror chat.service 同批同源）
      isToolAllowed: async (toolName: string, input?: unknown) =>
        isRememberedPermission(
          deps.prisma,
          session.workspaceId,
          toolName,
          input,
        ),
      // manual 模式挂起等远程应答（session/approve），超时自动 deny。
      // A1 批 Task 5：落行上下文齐备（userId/toolName/messageId——挂起时
      // 会话最后一条 user 消息，锚定消息历史；lastUserMessageId 自吞错
      // 降级 null，不挡审批链）
      requestApproval: (toolCallId, argSummary, toolName, args) =>
        config.accessMode === 'auto-approve'
          ? Promise.resolve(true)
          : config.accessMode === 'manual'
            ? deps.lastUserMessageId(sessionId).then((messageId) =>
                deps.approvals.request(
                  sessionId,
                  toolCallId,
                  argSummary,
                  config.approvalTimeoutMs ?? 300_000,
                  {
                    userId: session.userId ?? null,
                    toolName: toolName ?? '',
                    messageId,
                    args,
                  },
                ),
              )
            : Promise.resolve(false),
      autoDenyApprovals: !(
        config.accessMode === 'auto-approve' || config.accessMode === 'manual'
      ),
      // HK 批 3：生命周期 hook 端口——仅聊天面装配（无人值守链路不给 toolHooksFor）
      ...(deps.toolHooksFor
        ? {
            hooks: deps.toolHooksFor({
              sessionId,
              cwd: workspaceDir,
              permissionMode: hookPermissionModeOf(deps.permissions, sessionId),
            }),
          }
        : {}),
      deleteProtection: config.deleteProtection,
      trashRoot: deps.trashRoot(),
    },
    mode,
    skills,
    isProjectSession,
    scenario: session.scenario ?? null,
  };
}
