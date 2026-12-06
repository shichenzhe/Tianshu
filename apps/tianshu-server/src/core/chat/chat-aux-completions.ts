/**
 * 辅助补全面（OM-S4c 二刀，自 chat-runner.service.ts 迁出——mirror
 * desktop chat-aux-completions.ts 同构）：润色（polish）、标题 heuristic
 * 兜底（autotitle）、运行上下文摘要（runFollowup/runOwnerName）、用量
 * 拆解（usageBreakdown）。一次性非流式补全不落库不建会话；服务经
 * ChatAuxDeps 注入数据访问与模型工厂——模块不反向 import 服务。
 */
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { openSecret } from 'src/commons/security/secret-field';
import type { PrismaService } from 'src/commons/database/prisma.service';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import {
  buildRunFollowupContext,
  calibrationRatio,
  countTextTokens,
  estimateMessageTokens,
  estimateReserveTokens,
  modelFamilyKey,
  runOwnerOf,
  trimHistoryToolOutputs,
  truncateHistory,
} from '@tianshu/core';
import type { AutomationRunDetail } from '@tianshu/protocol';
import type { AutomationRun } from '@prisma/client';
import { createChatModel } from '../provider/model-factory';
import type { ToolDefinition } from '../tools/tool-definition';
import type { AssembledContext } from './chat-context-assembly';

/** 二刀依赖注入面：数据访问 + 模型工厂 + 组装/工具集回调 */
export interface ChatAuxDeps {
  prisma: PrismaService;
  modelFactory: typeof createChatModel;
  assembleContext(sessionId: number, userId: number): Promise<AssembledContext>;
  collectToolDefinitions(ctx: AssembledContext): ToolDefinition[];
}


/** 润色补全指令（A9 批自 mirror chat.service.ts STYLE_PROMPTS 移植；给模型
 *  看，不进 i18n；未知 style 回退 professional 与桌面缺省口径一致） */
const STYLE_PROMPTS: Record<string, string> = {
  professional:
    '请将以下文本改写得更专业、正式，保留原意与结构，直接输出改写结果：',
  concise: '请将以下文本精简压缩，保留关键信息，直接输出精简结果：',
  'translate-en': '请将以下中文文本翻译成英文，直接输出译文：',
};

/** LangChain AIMessage.content → 纯文本（string 直取；content block 数组拼
 *  text 块——mirror ai-content.ts aiMessageContentToText 无头版，polish 用） */
function aiMessageContentToText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === 'object' &&
        part !== null &&
        (part as { type?: unknown }).type === 'text'
          ? // text 块契约 text:string——单跳原语面收窄（运行时 String 语义
            // 零变化，no-base-to-string 清偿）
            String((part as { text?: string | number | boolean }).text ?? '')
          : '',
      )
      .join('');
  }
  // 非 string/数组余面（nullish→''、原始值按 String 语义）：unknown 单跳
  // 原语面收窄（局部显式标注收口），运行时 String 语义零变化
  const primitive = content as string | number | boolean | null | undefined;
  return String(primitive ?? '');
}

/** run 行转共享摘要输入；轨迹解析与裁剪只由 core 构建器负责。 */
function runFollowupDetail(
  row: AutomationRun,
  taskName: string,
): AutomationRunDetail {
  return {
    id: row.id,
    taskId: row.taskId,
    taskName,
    graphId: row.graphId ?? undefined,
    workspaceId: row.workspaceId ?? undefined,
    graphTrace: row.graphTrace ?? undefined,
    sessionId: row.sessionId,
    attempt: row.attempt,
    triggerType: row.triggerType as AutomationRunDetail['triggerType'],
    status: row.status as AutomationRunDetail['status'],
    durationMs: row.durationMs ?? undefined,
    promptTokens: row.promptTokens ?? undefined,
    completionTokens: row.completionTokens ?? undefined,
    error: row.error ?? undefined,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString(),
  };
}

async function runOwnerNameOf(
  kind: 'task' | 'graph',
  ownerId: number,
  userId: number,
  deps: Pick<ChatAuxDeps, 'prisma'>,
): Promise<string | null> {
  const row =
    kind === 'task'
      ? await deps.prisma.automationTask.findFirst({
          where: { id: ownerId, userId },
          select: { name: true },
        })
      : await deps.prisma.graphDefinition.findFirst({
          where: { id: ownerId, userId },
          select: { name: true },
        });
  return row?.name ?? null;
}

/** 用户聊天发送链专用：只读取当前会话引用的那一次运行。 */
export async function chatRunFollowupContext(
  sessionId: number,
  userId: number,
  deps: Pick<ChatAuxDeps, 'prisma'>,
): Promise<string | null> {
  const run = await deps.prisma.automationRun.findUnique({
    where: { sessionId },
  });
  if (!run) return null;
  const owner = runOwnerOf({
    taskId: run.taskId,
    graphId: run.graphId ?? undefined,
  });
  if (!owner) return null;
  const name = await runOwnerNameOf(owner.kind, owner.ownerId, userId, deps);
  return name === null
    ? null
    : buildRunFollowupContext(runFollowupDetail(run, name));
}

/**
 * 会话标题 heuristic 兜底（2026-11-02，mirror SessionRepository
 * .autotitleIfDefault 同构）：无头端不移植 AI 标题生成，默认标题时以
 * 首条 user 消息前 20 字改写；非默认标题（手动改名）不动——哨兵即
 * 保护（mirror 双哨兵因有 AI 精修层，本仓单层单哨兵）。title-updated
 * 类 chunk 不发（ChatStreamChunk 无 title 事件，协议不为此扩型——
 * 控制端经 session 列表拉取见新标题）
 */
export async function autotitleChatSession(
  sessionId: number,
  content: string,
  deps: Pick<ChatAuxDeps, 'prisma'>,
): Promise<void> {
  const session = await deps.prisma.sessionRecord.findUnique({
    where: { id: sessionId },
    select: { title: true },
  });
  if (session?.title === '新会话') {
    await deps.prisma.sessionRecord.update({
      where: { id: sessionId },
      data: { title: content.slice(0, 20) },
    });
  }
}

/**
 * 落地页润色（A9 批，mirror ChatService.polishText 无头版，行为逐行
 * 对齐桌面 golden）：一次性非流式补全，不落库不建会话。模型解析与
 * assembleContext 同口径：workspace.defaultModelId 优先，回退首个启用
 * provider 的 id 最小启用模型（model 与 provider 无 Prisma relation，
 * 启用集先取 provider id 再筛模型）；30s 超时（mirror M7：非流式补全
 * 必须带超时——半开连接时 HTTP 永久挂起）
 */
export async function polishChatText(
  options: {
    workspaceId?: number;
    text: string;
    style: string;
    userId?: number;
  },
  deps: ChatAuxDeps,
): Promise<{ text: string }> {
  const userId = options.userId ?? COMPANION_USER_ID;
  // workspaceId 缺省挂伴生用户最近空间（session.service resolveWorkspaceId
  // 同款口径；无空间不报错——按无默认模型走回退链）
  let workspace: { id: number; defaultModelId: number | null } | null = null;
  if (options.workspaceId != null) {
    workspace = await deps.prisma.workspace.findFirst({
      where: { id: options.workspaceId, userId },
    });
    if (!workspace) {
      throw new Error('WORKSPACE_NOT_FOUND');
    }
  } else {
    workspace = await deps.prisma.workspace.findFirst({
      where: { userId },
      orderBy: { id: 'desc' },
    });
  }
  const enabledProviderIds = (
    await deps.prisma.provider.findMany({
      where: { enabled: true, userId },
      select: { id: true },
    })
  ).map((row) => row.id);
  const modelRow = workspace?.defaultModelId
    ? await deps.prisma.model.findUnique({
        where: { id: workspace.defaultModelId },
      })
    : await deps.prisma.model.findFirst({
        where: {
          enabled: true,
          providerId: { in: enabledProviderIds },
        },
        orderBy: { id: 'asc' },
      });
  const providerRow = modelRow
    ? await deps.prisma.provider.findUnique({
        where: { id: modelRow.providerId },
      })
    : null;
  if (!modelRow || !providerRow) {
    throw new Error('NO_MODEL');
  }
  const chat = deps.modelFactory(
    {
      type: providerRow.type,
      baseUrl: providerRow.baseUrl,
      // 安全批 C4：凭证密文透明解密
      apiKey: openSecret('provider.apiKey', providerRow.apiKey) ?? undefined,
      extraHeaders:
        openSecret('provider.extraHeaders', providerRow.extraHeaders) ??
        undefined,
    },
    modelRow.modelId,
  );
  const aiMessage = await chat.invoke(
    [
      new SystemMessage(
        STYLE_PROMPTS[options.style] ?? STYLE_PROMPTS.professional,
      ),
      new HumanMessage(options.text),
    ],
    { signal: AbortSignal.timeout(30_000) },
  );
  return { text: aiMessageContentToText(aiMessage.content) };
}

/**
 * 上下文用量拆解（session/usage；AL 批）：与下次请求同口径组装按类
 * 估算——mirror getUsageBreakdown 简化同构（技能清单段并入 system、
 * 无 MCP 工具面恒 0；estimate 函数 core 同源）
 */
export async function usageBreakdown(
  sessionId: number,
  userId: number | undefined,
  deps: ChatAuxDeps,
): Promise<{
  system: number;
  tools: number;
  messages: number;
  mcp: number;
  skills: number;
  total: number;
  contextWindow: number | null;
  /** 截断丢失提示（chat-core §6 项 5，2026-11-05）：session/usage 透出 */
  truncated: boolean;
  truncatedMessages: number;
} | null> {
  try {
    const uid = userId ?? COMPANION_USER_ID;
    const ctx = await deps.assembleContext(sessionId, uid);
    // B4 批 Task 5：计数乘该族 EMA 比率（mirror getUsageBreakdown 同款
    // 校准口径——面板展示与截断判定同源）；3 样本前比率恒 1 = 现状
    const calibration = {
      providerType: ctx.providerRow.type,
      modelName: ctx.modelRow.modelId,
    };
    const ratio = calibrationRatio(
      modelFamilyKey(calibration.providerType, calibration.modelName),
    );
    const toolDefinitions =
      ctx.mode === 'ask' ? [] : deps.collectToolDefinitions(ctx);
    const system = ctx.systemWithSummary
      ? Math.round(countTextTokens(ctx.systemWithSummary) * ratio)
      : 0;
    const tools =
      ctx.mode === 'ask'
        ? 0
        : Math.round(
            countTextTokens(JSON.stringify(toolDefinitions)) * ratio,
          );
    // messages 经截断+工具输出瘦身（2026-11-01 审查批补齐，与
    // computeUsageBreakdown/mirror 同口径——此前原样求和可超窗，与
    // 自家 core/context-usage.ts 的「下次请求实际占用」语义相悖）；
    // 截断丢失提示（2026-11-05）：kept 少于 trimmed 的条数即被裁消息数。
    // B2 批 Task 6（B4 批间发现补装）：anthropic 族瘦身豁免同口径
    // （skipForCache——与下次请求实际回喂一致，豁免在座按全文计）
    const trimmed = trimHistoryToolOutputs(ctx.history, {
      skipForCache: ctx.providerRow.type === 'anthropic',
    });
    const kept = truncateHistory(trimmed, ctx.contextWindow ?? undefined, {
      reserveTokens: estimateReserveTokens(
        ctx.merged.maxTokens,
        ctx.systemWithSummary,
        toolDefinitions,
        calibration,
      ),
      calibration,
    });
    const truncatedMessages = trimmed.length - kept.length;
    const messages = Math.round(
      kept.reduce(
        (sum, row) => sum + estimateMessageTokens(row.blocks, calibration),
        0,
      ),
    );
    return {
      system,
      tools,
      messages,
      mcp: 0,
      skills: 0,
      total: system + tools + messages,
      contextWindow: ctx.contextWindow ?? null,
      truncated: truncatedMessages > 0,
      truncatedMessages,
    };
  } catch {
    return null;
  }
}
