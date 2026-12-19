// 辅助补全面（AR-T5 第二刀，spec 2026-12-05-audit-remediation §5）：
// 非流式一次性补全三路径——AI 起标题（generateTitleIfFirstExchange）/
// 落地页润色（polishText）/ 转办交接摘要（handoverSummary）+ 默认标题
// 模型调用（titleModelText），自 chat.service 整体迁出。服务侧保留
// titleModelText 公开方法与测试实例覆写契约（late binding：调用方经
// deps.titleModel → this.titleModelText 调用期分发，覆写后生效）。
// 行为与迁出前逐行等价（this.X → deps.X，无逻辑改动）。
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import { aiMessageContentToText } from "./ai-content";
import { parseBlocks } from "./blocks";
import { createChatModel } from "../orchestration/langchain-model-factory";
import { openProviderSecrets } from "../provider/provider-runtime";
import {
  runHandoverSummary,
  type HandoverModelTextFn,
} from "./handover-summary";
import type { SessionRow } from "./session.repo";
import { DEFAULT_SESSION_TITLE } from "./session-record";
import type {
  ChatStreamChunk,
  PolishStyle,
} from "../../../../src-react/domains/ai/api/chat.api";

/** 落地页润色补全指令（新建任务 spec §4.3）：给模型看，不进 i18n */
const STYLE_PROMPTS: Record<string, string> = {
  professional:
    "请将以下文本改写得更专业、正式，保留原意与结构，直接输出改写结果：",
  concise: "请将以下文本精简压缩，保留关键信息，直接输出精简结果：",
  "translate-en": "请将以下中文文本翻译成英文，直接输出译文：",
};

/** 标题模型调用入参（会话模型运行时四件套 + 首轮问答截断文本） */
export interface TitleCompletionCtx {
  type: string;
  baseUrl: string;
  apiKey?: string;
  extraHeaders?: string | null;
  modelId: string;
  userText: string;
  assistantText: string;
}

/** 标题模型默认实现（独立可注入点，测试覆写服务侧方法；真实调用当前会话模型） */
export async function titleCompletionText(
  ctx: TitleCompletionCtx,
): Promise<string> {
  const chat = createChatModel(ctx, ctx.modelId);
  const aiMessage = await chat.invoke(
    [
      new SystemMessage(
        "你是对话标题生成器。为以下对话生成一个不超过 12 字的中文标题，只输出标题本身。",
      ),
      new HumanMessage(`用户：${ctx.userText}\n助手：${ctx.assistantText}`),
    ],
    // M7：非流式补全必须带超时（标题失败可静默降级，不得永久挂起）
    { signal: AbortSignal.timeout(30_000) },
  );
  return aiMessageContentToText(aiMessage.content);
}

/** 起标题装配依赖（服务仓储与事件面的显式注入） */
export interface TitleGenerationDeps {
  /** 标题模型调用（经服务公开方法分发——测试实例覆写 late binding 生效） */
  titleModel(ctx: TitleCompletionCtx): Promise<string>;
  getSession(sessionId: number): Promise<SessionRow | null>;
  renameSession(id: number, title: string, userId: number): Promise<void>;
  emit(sessionId: number, chunk: ChatStreamChunk): void;
}

/** 模型运行时四件套（会话当前模型解出后随流携带） */
export interface SessionModelCtx {
  type: string;
  baseUrl: string;
  apiKey?: string;
  extraHeaders?: string | null;
  modelId: string;
}

/**
 * 首轮问答完成后 AI 起标题（fire-and-forget；失败静默降级仅记日志，spec §6）
 */
export async function generateChatTitle(
  deps: TitleGenerationDeps,
  sessionId: number,
  userId: number,
  ctx: SessionModelCtx,
): Promise<void> {
  try {
    // 首轮判定下推 SQL：过滤 system/error 行并限量（take 3 中第 3 条仅
    // 用于区分"恰好 2"与"≥3"），select 限定 blocks——该守卫每次发送都
    // 触发，整会话全量读回 blocks 对长会话是纯浪费
    const visible = (await prisma.message.findMany({
      where: { sessionId, role: { not: "system" }, error: null },
      orderBy: { id: "asc" },
      take: 3,
      select: { blocks: true },
    })) as Array<{ blocks: string }>;
    if (visible.length !== 2) {
      return;
    }
    const session = await deps.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return;
    }
    const truncate = (blocksJson: string) => {
      const text = parseBlocks(blocksJson)
        .filter((block) => block.type === "text")
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("\n");
      return text.slice(0, 200);
    };
    // P0 的 autotitleIfDefault 在流式开始前已把默认标题改写为首条消息前 20 字，
    // 故两个哨兵态（默认标题 / autotitle 截断态）都视为未命名；手动改名两者皆不匹配 → 保护
    const firstUserTitle = truncate(visible[0].blocks).slice(0, 20);
    if (
      session.title !== DEFAULT_SESSION_TITLE &&
      session.title !== firstUserTitle
    ) {
      return;
    }
    const title = (
      await deps.titleModel({
        ...ctx,
        userText: truncate(visible[0].blocks),
        assistantText: truncate(visible[1].blocks),
      })
    )
      .trim()
      .slice(0, 20);
    if (!title) {
      return;
    }
    await deps.renameSession(sessionId, title, userId);
    deps.emit(sessionId, { type: "title-updated", title });
  } catch (e) {
    // 标题失败静默降级（对用户无感知）：仅记录日志保留可观测性
    Log.warn("AI 标题生成失败", e instanceof Error ? e.message : e);
  }
}

/** 润色装配依赖 */
export interface PolishDeps {
  /** 工作空间解析（归属校验 + defaultModelId 模型解析） */
  getWorkspace(workspaceId: number): Promise<{
    userId: number | null;
    defaultModelId: number | null;
  } | null>;
}

/**
 * 落地页润色：一次性非流式补全，不落库不建 session（新建任务 spec §4.3）。
 * 模型解析与 assembleContext 同口径：workspace.defaultModelId 优先，
 * 回退任意启用 provider 首个启用模型（model 与 provider 无 Prisma
 * relation，启用集需先取 provider id 再筛模型）
 */
export async function polishChatText(
  deps: PolishDeps,
  p: {
    workspaceId: number;
    text: string;
    style: PolishStyle;
  },
  userId: number,
): Promise<{ text: string }> {
  const workspace = await deps.getWorkspace(p.workspaceId);
  if (!workspace || workspace.userId !== userId) {
    throw new Error("WORKSPACE_NOT_FOUND");
  }
  const enabledProviderIds = (
    await prisma.provider.findMany({
      where: { enabled: true, userId },
      select: { id: true },
    })
  ).map((row) => row.id);
  const modelRow = workspace?.defaultModelId
    ? await prisma.model.findUnique({
        where: { id: workspace.defaultModelId },
      })
    : await prisma.model.findFirst({
        where: {
          enabled: true,
          providerId: { in: enabledProviderIds },
        },
        orderBy: { id: "asc" },
      });
  const providerRow = modelRow
    ? await prisma.provider.findUnique({
        where: { id: modelRow.providerId },
      })
    : null;
  if (!modelRow || !providerRow) {
    throw new Error("未配置可用模型，请先在服务商设置中配置");
  }
  // 凭证列解密（批1A 收口，assembleContext 同款）：密文行必须解密后再
  // 喂 createChatModel，密文当 Bearer 会致 AUTH_FAILED
  const providerRuntimeRow: typeof providerRow = {
    ...providerRow,
    ...(await openProviderSecrets(providerRow)),
  };
  // 一次性补全（titleModelText 同款 LangChain invoke 先例，system 承载
  // 改写指令、prompt 为原文；润色无标题类 token 上限约束）
  const chat = createChatModel(
    {
      type: providerRuntimeRow.type,
      baseUrl: providerRuntimeRow.baseUrl,
      apiKey: providerRuntimeRow.apiKey ?? undefined,
      extraHeaders: providerRuntimeRow.extraHeaders,
    },
    modelRow.modelId,
  );
  const aiMessage = await chat.invoke(
    [
      new SystemMessage(STYLE_PROMPTS[p.style] ?? STYLE_PROMPTS.professional),
      new HumanMessage(p.text),
    ],
    // M7：非流式补全必须带超时——半开连接时 IPC 永久挂起
    { signal: AbortSignal.timeout(30_000) },
  );
  return { text: aiMessageContentToText(aiMessage.content) };
}

/** 交接摘要装配依赖 */
export interface HandoverDeps {
  assertSessionOwned(sessionId: number, userId: number): Promise<void>;
  getSession(sessionId: number): Promise<SessionRow | null>;
  /** 转办摘要模型补全（构造注入；缺席走 handover-summary 默认真实调用） */
  modelText?: HandoverModelTextFn;
}

/**
 * 会话转办交接摘要（批 12）：归属校验 → 读会话消息生成五段式 markdown
 * （模型=会话当前模型，回落默认候选序，见 handover-summary.ts）。
 * 与 send/status 同口径：无消息/无模型/调用失败抛中文错误，前端 toast 直显
 */
export async function chatHandoverSummary(
  deps: HandoverDeps,
  sessionId: number,
  userId: number,
): Promise<string> {
  await deps.assertSessionOwned(sessionId, userId);
  const session = await deps.getSession(sessionId);
  if (!session) {
    throw new Error("SESSION_NOT_FOUND");
  }
  return runHandoverSummary({
    prismaLike: prisma,
    sessionId,
    currentModelId: session.currentModelId,
    modelText: deps.modelText,
  });
}
