/**
 * 流式编排（OM-S4e 四刀，自 chat-runner.service.ts 迁出——mirror
 * desktop chat-stream-orchestrator.ts 同构）：streamAndPersist（thread/turnKey
 * 管理 → 组装 → 引擎执行 → 落库/埋点/校准采样 → finally 终态清理与
 * chunk 后推）与备用模型解析（loadFallbackModel）、runChatStream 薄包装
 * （toLangChainTools 固定注入——服务 re-export 保持既有 import 面）。
 * 运行态（aborts 表/approvals）经 deps 回调下行；resolveChatCheckpointer
 * 的 warn-once 态留服务。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { openSecret } from 'src/commons/security/secret-field';
import type { PrismaService } from 'src/commons/database/prisma.service';
import {
  appendRequestContext,
  appendSyntheticUserTurn,
  effectiveContextWindow as effectiveContextWindowOf,
  isFirstStepOverflow,
  modelFamilyKey,
  recordLlmCall,
  requestBaselineTokens,
  recordUsageSample,
  runChatStream as runChatStreamCore,
  serializeBlocks,
  usageFromBlocks,
  type ChatStreamOptions as ChatStreamOptionsCore,
  type ChatStreamResult,
  type SummaryRequestInput,
  mergeParams,
} from '@tianshu/core';
import type { ChatStreamChunk, MessageBlock } from '@tianshu/protocol';
import {
  messageIdOf,
  transcriptErrorMessageOf,
  turnEndStatusOf,
  type TranscriptTurnEndInput,
  type TranscriptTurnHooks,
  type TurnKind,
} from '@tianshu/core/dist/session-transcript';
import type { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { createChatModel } from '../provider/model-factory';
import { toLangChainTools } from '../tools/langchain-tool-adapter';
import type { ToolDefinition } from '../tools/tool-definition';
import type { AgentStreamOptions } from '../tools/tool-gate';
import {
  chatThreadId,
  deleteChatThread,
  deleteChatThreadsBySession,
} from '../graph/checkpoint-store';
import { saveCalibrationState, usagePairingInput } from '../calibration-store';
import type {
  AssembledContext,
  ChatContextView,
} from './chat-context-assembly';
// 边界例外（type-only 回引）：run 入口类型定义在服务——类型面回引无运行时
// 循环；后续批次可把 ChatRunnerRunOptions 下沉独立小模块
import type { ChatRunnerRunOptions } from '../chat-runner.service';

/** 流式执行入参/出参契约（server 域真身收窄，隐藏 toTools 注入点） */
export type ChatStreamOptions = Omit<
  ChatStreamOptionsCore<ToolDefinition, AgentStreamOptions>,
  'toTools'
>;

export type { ChatStreamResult };

/** 流式核心薄包装：固定注入 toLangChainTools（安全门/审批/审计链闭包） */
export async function runChatStream(
  options: ChatStreamOptions,
): Promise<ChatStreamResult> {
  return runChatStreamCore({
    ...options,
    toTools: toLangChainTools,
  });
}

/** 四刀依赖注入面：数据访问 + 组装/工具集/落库回调 + 运行态窄面 */
export interface ChatStreamDeps {
  prisma: PrismaService;
  logger: Pick<Console, 'warn'>;
  modelFactory: typeof createChatModel;
  config(): { dataRoot: string };
  /** 上下文组装（view 与摘要请求由编排器按回合入参透传：压缩前置段用 summary
   *  视图读原始行，摘要请求轮带 summaryInput 走快路径） */
  assembleContext(
    sessionId: number,
    userId: number,
    view: ChatContextView,
    summaryInput?: SummaryRequestInput,
  ): Promise<AssembledContext>;
  collectToolDefinitions(ctx: AssembledContext): ToolDefinition[];
  appendMessage(params: {
    sessionId: number;
    role: 'user' | 'assistant';
    blocks: string;
    modelId?: number;
    assistantId?: number;
    error?: string;
    durationMs?: number;
  }): Promise<unknown>;
  resolveChatCheckpointer(): SqliteSaver | undefined;
  /** 轮收尾状态清理（aborts 表）：评估 Stop 的轮次留到评估之后释放、压缩轮留到
   *  结算结束（槽位由本流持有，清理归调用方）、其余轮次在此释放。首步溢出的
   *  暂挂轮按 Stop 评估在场与否分流：在场且未中止（生产装配）时同样不在此释放
   *  ——真正释放点是回合包装末尾，恢复段头一句重新持有；在此早释放的只有「Stop
   *  评估缺席的直构」与「已中止」两种 */
  onStreamEnd(sessionId: number): void;
  /** 作废本会话未决审批（voidAll）——finally 收尾 */
  voidApprovals(sessionId: number): void;
  /** 会话记录回合钩子（TR 批）：起点 / 收尾留痕；缺席（测试直构）不记 */
  transcript?: TranscriptTurnHooks;
  /** HK（R59）：正常完成且未被中止的回合在推 finish 之前回调（Stop 评估——
   *  调用方在此决定是否续跑）；评估失败不影响终态 chunk 与回合留痕。缺席不回调 */
  evaluateStop?: () => Promise<void>;
  /** 首步溢出暂挂（CH15）：真 = 首步溢出（未中止 + 错误码 CONTEXT_OVERFLOW + 零
   *  可见块）的回合不落行、不推终态，两个收尾出口经 TurnResult.overflowHeld 交回
   *  调用方（压缩成功就重跑本回合，失败照普通错误轮收尾）；缺席 = 普通错误轮 */
  overflowHold?: boolean;
}

/** 回合级装配入参（HK 批 3） */
export interface TurnInput {
  /** 请求级上下文（UserPromptSubmit 的 additionalContext 与 SessionStart 常驻
   *  上下文的拼接结果）——经 appendRequestContext 注最后一条 user 消息尾部
   *  文本块（回喂副本，不落库；spec §5.8，裁定 R103）；缺席 = 不注入 */
  requestSystem?: string;
  /** 回喂副本末尾追加的合成 user 轮（Stop 续跑指令，不落库——裁定 R2） */
  trailingUserTurn?: string;
  /** 上下文视图：压缩摘要轮传 summary + summaryInput（history 恒为一条 user
   *  消息、system 固定为摘要提示词、不带工具——CH9）；缺席 = model（现状）。
   *  summary 视图不带 summaryInput 的那一态（压缩前置段算计划的装配读）在服务
   *  层直接装配，不经编排器 */
  view?: ChatContextView;
  /** 摘要请求（CH9；压缩摘要轮专用）：固定系统提示词 + 一条 user 消息，不带工具 */
  summaryInput?: SummaryRequestInput;
}

/** 回合结局：编排器交还调用方的本轮结果——摘要轮据此验收；编排器自身抛错时
 *  没有返回值（结构上是共享包 SummaryTurnOutcome 的超集，可直接喂判定） */
export interface TurnResult {
  /** 本轮落库的 assistant 行 id（零可见块且无错误码的轮次不落库 → 缺席） */
  savedMessageId?: number;
  /** 本轮最终块 */
  blocks: MessageBlock[];
  errorCode?: string;
  /** 错误文案，备选全灭时带 [fallback retried] 尾缀——与终态 error chunk、转录
   *  turn_end 的文案同源；落库的 error 行另取不带尾缀的上游原文（存量分叉） */
  errorMessage?: string;
  /** 终态落定时中止信号已触发（用户中止不是错误：引擎不记错误码） */
  aborted: boolean;
  /** 首步溢出暂挂（CH15）：结局交回服务层——压缩成功就重跑本回合，否则按下面两个之一收尾 */
  overflowHeld?: {
    /** 照普通错误轮收尾：落 assistant 错误行、推终态 error（不 quiet） */
    fail: () => Promise<void>;
    /** 用户在恢复途中按了停止：不落行，推终态 finish */
    stop: () => void;
  };
}

/**
 * 首步溢出暂挂轮的两个收尾出口（CH15）：fail 照普通错误轮收尾——落 assistant
 * 错误行（与普通错误轮同一段落库逻辑）并推已算定的终态 error；stop 不落行、
 * 只推 finish（用户在恢复途中按了停止）。共用「已收尾」标志：至多生效一次，
 * 先调的生效、后调的是 no-op；标志在落行之前置真（并发与异常路径同样成立——
 * 落行抛错不推终态、异常上抛，与普通错误轮一致）
 */
function overflowHeldOf(
  emit: (chunk: ChatStreamChunk) => void,
  persist: () => Promise<unknown>,
  terminal: ChatStreamChunk,
): NonNullable<TurnResult['overflowHeld']> {
  let settled = false;
  return {
    async fail() {
      if (settled) return;
      settled = true;
      await persist();
      emit(terminal);
    },
    stop() {
      if (settled) return;
      settled = true;
      emit({ type: 'finish' });
    },
  };
}

/** ImageBlock mime 按扩展名（mirror workspace-files IMAGE_MIME 同口径） */
export const IMAGE_MIME_OF: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/** 图片回喂读取上限 10MB（mirror workspace-files IMAGE_READ_LIMIT 同口径） */
const IMAGE_READ_LIMIT = 10 * 1024 * 1024;

/**
 * imagePath（数据根相对）→ dataUrl：历史 ImageBlock 模型回喂读取通道
 * （mirror workspace-files.readImageAsDataUrl 纯 Node 同构）。越出数据根
 * （防 ../ 穿越）、未收录格式、超 10MB、读失败一律返回 null（core 侧
 * 降级占位文本，不抛错）。root 由调用方传 config().dataRoot——与
 * files.service uploadImage 落盘同口径（config tianshu.dataRoot 经
 * TIANSHU_DATA_ROOT 可覆盖）读写闭环
 */
async function readImageAsDataUrl(
  root: string,
  imagePath: string,
): Promise<string | null> {
  const abs = path.resolve(path.resolve(root), imagePath);
  if (!abs.startsWith(path.resolve(root) + path.sep)) {
    return null;
  }
  const mime = IMAGE_MIME_OF[path.extname(abs).toLowerCase()];
  if (!mime) {
    return null;
  }
  try {
    const stat = await fs.promises.stat(abs);
    if (!stat.isFile() || stat.size > IMAGE_READ_LIMIT) {
      return null;
    }
    const buf = await fs.promises.readFile(abs);
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * 解析备用模型运行时（批5 provider-model §6 项 3；修复环 Round 1 返回
 * 完整 plan，mirror loadFallbackModel 同构）：fallbackModelId 有值时加载
 * 该模型行与所属 provider 行（归属同用户校验 + 只认 llm），**按备选自身
 * 行参数**经注入的 modelFactory 构造（模型基层换备选行，assistant 上层
 * 保留）并给出备选自己的 effectiveContextWindow（备选 attempt 截断
 * 预算）。任一环节缺失或构造抛错（comfyui 备选 provider 等——备选不可
 * 用不毁主路径）返回 undefined（无 fallback）
 */
export async function loadFallbackModel(
  modelRow: { fallbackModelId: number | null },
  userId: number,
  /** 模型行之上的参数层（assistant，与主链 mergeParams 同序） */
  upperLayers: Array<
    { temperature?: number; topP?: number; maxTokens?: number } | undefined
  >,
  deps: Omit<ChatStreamDeps, 'onStreamEnd'>,
): Promise<
  | {
      chatModel: BaseChatModel;
      contextWindow: number;
      params: { temperature?: number; topP?: number; maxTokens?: number };
      /** 备选族校准引用（B4 T5）：备选 attempt 截断按备选族校准 */
      calibrationModel: { providerType: string; modelName: string };
    }
  | undefined
> {
  if (modelRow.fallbackModelId == null) {
    return undefined;
  }
  const fbModel = await deps.prisma.model.findUnique({
    where: { id: modelRow.fallbackModelId },
  });
  // 备选不可用面：不存在/非 llm（embedding 等不可兜底对话）
  if (!fbModel || fbModel.type !== 'llm') {
    return undefined;
  }
  const fbProvider = await deps.prisma.provider.findUnique({
    where: { id: fbModel.providerId },
  });
  // 归属校验：跨用户备选拒绝，缺失同拒
  if (!fbProvider || fbProvider.userId !== userId) {
    return undefined;
  }
  // 备选自身采样参数：备选行为基层 + 主链同款上层（assistant）
  const params = mergeParams([
    {
      temperature: fbModel.temperature ?? undefined,
      topP: fbModel.topP ?? undefined,
      maxTokens: fbModel.maxTokens ?? undefined,
    },
    ...upperLayers,
  ]);
  try {
    const chatModel = deps.modelFactory(
      {
        type: fbProvider.type,
        baseUrl: fbProvider.baseUrl,
        apiKey:
          openSecret('provider.apiKey', fbProvider.apiKey ?? null) ?? undefined,
        extraHeaders:
          openSecret(
            'provider.extraHeaders',
            fbProvider.extraHeaders ?? null,
          ) ?? undefined,
      },
      fbModel.modelId,
      {
        temperature: params.temperature,
        topP: params.topP,
        maxTokens: params.maxTokens,
      },
    );
    return {
      chatModel,
      params,
      // 备选自己的窗口（server Provider 表无 contextWindow 列，provider 层缺席）
      contextWindow: effectiveContextWindowOf(
        fbModel.modelId,
        fbModel.contextWindow,
        null,
      ),
      calibrationModel: {
        providerType: fbProvider.type,
        modelName: fbModel.modelId,
      },
    };
  } catch (e) {
    // 修复环 Minor 2：备选构造抛错（comfyui 备选 provider →
    // COMFYUI_NOT_CHAT 等）降级为「无 fallback」——不毁主路径错误报告
    deps.logger.warn(
      `fallback 备选构造失败，降级为无备选（modelId=${fbModel.modelId}）: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
    return undefined;
  }
}

/**
 * 通用编排（mirror streamAndPersist 无头版）：解析模型/助手 → 合并参数 →
 * 截断历史 → agent 流式执行 → 持久化（finally 清理注册并作废未决审批）。
 * resume（resumeTurn 远程化批 Task 1，desktop A2 批 Task 4 mirror）：中断
 * 轮 null 重入——thread/turnKey 复用探测出的 pending 轮（不重分配、不批
 * 清、输入 null 重入），收尾照常终态清理。
 * HK 批 3：请求级 / 常驻上下文经 appendRequestContext 注最后一条 user 消息尾部、
 * Stop 续跑指令以合成 user 轮追加在回喂副本末尾（TurnInput）——system 恒为
 * systemWithSummary（前缀稳定），基线计数与 runChatStream 同源同值；正常完成的
 * 回合在推 finish 之前回调 evaluateStop。
 * 返回回合结局：try 内算定、收尾后交还（终态 chunk 与 turn_end 留痕都已落地）；
 * 预检段 / try 体内抛错即调用方的异常路径（没有返回值）。压缩摘要轮自己的
 * 终态错误带 quiet——控制端照常收尾流状态、不弹通用错误（由调用方紧随其后
 * 的 notice 说明原因）。首步溢出暂挂（CH15，deps.overflowHold 为真时）：首步
 * 溢出的回合不落 assistant 行、finally 不推终态 chunk，两个收尾出口随结局
 * 交回调用方（TurnResult.overflowHeld）；转录 turn_end 仍按错误轮记
 */
export async function streamAndPersist(
  sessionId: number,
  userId: number,
  abort: AbortController,
  options: ChatRunnerRunOptions,
  resume: { threadId: string; turnKey: string } | undefined,
  deps: ChatStreamDeps,
  turnKind: TurnKind = 'send',
  turn: TurnInput = {},
): Promise<TurnResult> {
  const startedAt = Date.now();
  // 每轮 thread（desktop A2 批 Task 3 裁定 1 mirror）：turnKey 发送时分配
  // uuid——assistant 行落库在流收尾后、行 id 无法先行承载；恢复探测与会话
  // 批清均按 chat-{sessionId}-turn- 前缀可枚举，uuid 无需落映射表。每轮
  // 独立 thread + 全量历史输入（thread 复用会因 add_messages 累积把历史
  // 双份回喂）
  const turnKey = resume?.turnKey ?? randomUUID();
  const threadId = resume?.threadId ?? chatThreadId(sessionId, turnKey);
  // TR：回合起点（await 同步 + turn_start）——先于一切可抛错的预检，保证每个
  // 起点都有收尾；预检段抛错不经本函数 finally，由调用方 turnInterrupted 补记
  await deps.transcript?.turnStart(sessionId, {
    turnKey,
    kind: turnKind,
    resumed: Boolean(resume),
  });
  // pending 接管（desktop 裁定 3 mirror）：新轮启动即作废本会话残留
  // pending thread（未续的意外中断轮 + 批清失败孤儿），最新 pending 至多
  // 一个活口。resume 轮不扫（目标即残留本身）；运行时未装时静默无操作
  if (!resume) {
    await deleteChatThreadsBySession(sessionId);
  }
  // 终态闸（desktop 裁定 3 mirror）：try 体走完才算终态（正常完/主动停止
  // /审批超时拒绝——超时即 deny，流照常收敛，均在 try 内走完）；异常逃逸
  // （意外中断，含 assistant 落库失败等不落终态形态）保持 false → thread
  // 保留供恢复探测
  let turnConcluded = false;
  /** 终态落定时中止信号是否已触发——收尾段（Stop 评估）期间才落下的「停止」
   *  不改写回合状态：回合输出已完整，记 completed（桌面修复轮 E 同款，裁定 R104） */
  let abortedAtConclusion = false;
  /** 终态 chunk（desktop A2 批 Task 4 时序裁定 mirror）：try 内算定，
   *  finally 清 thread 后再推——finish/error 后控制端 status 重拉刷新
   *  恢复标记时不得见到「终态已判、thread 未删」的残留窗口；异常逃逸
   *  路径无终态 chunk */
  let terminalChunk: ChatStreamChunk | null = null;
  /** 回合结局：try 体末尾算定，收尾后交还调用方（catch 一律上抛，未算定的
   *  路径到不了 return）；view 按回合入参透传组装面 */
  let turnResult: TurnResult;
  /** 首步溢出暂挂（CH15）：try 内按回合结局判定；为真时 finally 不推终态 chunk
   *  （结局经 overflowHeld 交回调用方收尾），其余收尾照错误轮 */
  let overflowHeld = false;
  const ctx = await deps.assembleContext(
    sessionId,
    userId,
    turn.view ?? 'model',
    turn.summaryInput,
  );
  // HK 批 3（裁定 R103）：system 恒为 systemWithSummary（B4 批 Task 3 前缀稳定
  // 改造——连续轮次 system 字节一致是 Anthropic 前缀缓存生效前提）。hook 上下文
  // （UserPromptSubmit 的 additionalContext 与 SessionStart 常驻上下文）经
  // appendRequestContext 注最后一条 user 消息尾部文本块（spec §5.8；注入仅改回喂
  // 副本，DB blocks / UI 不动）。Stop 续跑指令先以合成 user 轮追加在回喂副本末尾
  // （不落库，裁定 R2），上下文再注在它尾部——与桌面同序
  const system = ctx.systemWithSummary;
  const history = appendRequestContext(
    turn.trailingUserTurn
      ? appendSyntheticUserTurn(ctx.history, turn.trailingUserTurn)
      : ctx.history,
    turn.requestSystem,
  );
  // 工具定义单次装配双消费（B4 T5：基线计数与 runChatStream 同集同值
  // ——desktop 同款装配形态；ask 模式空集）
  // 摘要请求（CH9）：一次性请求——不挂工具（工具对摘要无意义）、不标缓存
  // 断点（缓存写了也用不上）；ask 模式本就零工具
  const bare = ctx.summaryRequest === true;
  const toolDefinitions =
    bare || ctx.mode === 'ask' ? [] : deps.collectToolDefinitions(ctx);
  // B4 批 Task 5（T2 ⚠️ 路由补全）：发送前原始基线计数（EMA baseline
  // 侧；求和恒原始口径——回灌已校准数自指收敛，recordUsageSample 契约）
  // + calibration 只影响截断选择（与 runChatStream calibrationModel 同值，
  // 比率影响「留哪些」）。B2 批 Task 6（B4 批间发现补装）：anthropic 族
  // 基线计数带瘦身豁免（skipForCache）——与 cacheControl 在座时引擎实际
  // 回喂同口径，baseline/actual 配对不因在座旧轮工具输出瘦身而错位
  const calibrationModel = {
    providerType: ctx.providerRow.type,
    modelName: ctx.modelRow.modelId,
  };
  const { baseline: calibrationBaseline } = requestBaselineTokens({
    system,
    toolDefinitions,
    history,
    contextWindow: ctx.contextWindow,
    maxTokens: ctx.merged.maxTokens,
    skipForCache: ctx.providerRow.type === 'anthropic',
    calibration: calibrationModel,
  });
  // 备用模型解析（批5 fallback；修复环 Round 1 完整 plan）：备选按自身
  // 行参数构造 + 自身窗口截断；未配置/不可用为 undefined，主链路行为
  // 与既有完全一致。上层参数层与主链 mergeParams 同序（assistant——
  // server 无单次请求 overrides 层），模型基层换备选行
  const fallbackPlan = await loadFallbackModel(
    ctx.modelRow,
    userId,
    [
      {
        temperature: ctx.assistantRow?.temperature ?? undefined,
        topP: ctx.assistantRow?.topP ?? undefined,
        maxTokens: ctx.assistantRow?.maxTokens ?? undefined,
      },
    ],
    deps,
  );
  /** TR：回合收尾留痕素材（try 内算定，finally 消费） */
  let turnOutcome: Partial<TranscriptTurnEndInput> = {};
  try {
    const result = await runChatStream({
      model: deps.modelFactory(
        {
          type: ctx.providerRow.type,
          baseUrl: ctx.providerRow.baseUrl,
          // 安全批 C4：凭证密文透明解密
          apiKey:
            openSecret('provider.apiKey', ctx.providerRow.apiKey ?? null) ??
            undefined,
          extraHeaders:
            openSecret(
              'provider.extraHeaders',
              ctx.providerRow.extraHeaders ?? null,
            ) ?? undefined,
        },
        ctx.modelRow.modelId,
        {
          temperature: ctx.merged.temperature,
          topP: ctx.merged.topP,
          maxTokens: ctx.merged.maxTokens,
        },
      ),
      // 修复环 Round 1：完整 plan——备选 attempt 截断预算与采样/预留
      // 参数按备选自身行计算（core 侧重算备选 messages）。
      // B4 批 Task 5：备选族校准引用随 plan 携带（跨族备选按备选族校准）
      ...(fallbackPlan
        ? {
            fallbackModel: {
              chatModel: fallbackPlan.chatModel,
              contextWindow: fallbackPlan.contextWindow,
              params: fallbackPlan.params,
              calibrationModel: fallbackPlan.calibrationModel,
            },
          }
        : {}),
      system: system,
      history: history,
      contextWindow: ctx.contextWindow,
      params: ctx.merged,
      // Anthropic 前缀缓存断点（B4 批 Task 4 mirror 补装，B2 批 Task 6
      // 批间发现修复，严格 provider.type 门控）：system 尾块覆盖
      // tools+system + conversation 最后 user turn 断点 + 旧轮工具输出
      // 瘦身豁免（core 侧 isAnthropicFamily 引擎二次门控）。
      // 非 anthropic 族不传——cacheControl 缺席 = 现状逐字节等价；摘要请求
      // 同样不传（CH9：一次性请求不值得写缓存）
      ...(ctx.providerRow.type === 'anthropic' && !bare
        ? { cacheControl: { kind: 'anthropic' } as const }
        : {}),
      abortSignal: abort.signal,
      // B4 批 Task 5（I-2 路由）：截断预算/预留计数乘该族 EMA 比率
      //（3 样本前比率恒 1 = 现状；同输入同截断不被破坏）
      calibrationModel,
      toolDefinitions,
      agent: ctx.agent,
      // 聊天面 checkpointer（resumeTurn 远程化批 Task 1；desktop
      // streamAndPersist :2505 同款）：每轮独立 thread 落 checkpoints.db
      // ——意外中断可恢复的地基；终态清理见 finally。resume 轮 null 重入
      // 既有 thread（desktop A2 Task 4 裁定 2/3：checkpoint 重放，已完成
      // 节点不重执行）。graph 运行时未装时注 undefined——缺席路径零变化
      checkpointer: deps.resolveChatCheckpointer(),
      threadId,
      ...(resume ? { resumeThread: true } : {}),
      onChunk: options.onChunk,
      // 历史图片块回喂：config 数据根读盘转 dataUrl（与 files.service
      // 落盘同口径读写闭环；读不到由 core 降级占位）
      loadImage: (imagePath) =>
        readImageAsDataUrl(deps.config().dataRoot, imagePath),
      // skill_ref 块展开（skill_ref 批）：ctx.skills 精确匹配读正文——
      // 护栏对齐 read_skill 工具口径（2026-11-01 审查批补齐：NUL 二进制
      // 拒读 + 字节级 256K 截断，与 mirror 同款；此前按字符截断且无 NUL
      // 防护，注释却自称对齐）；查不到/读失败返回 null 由 core 降级行
      // 注入，不阻断流
      loadSkill: async (name) => {
        const skill = ctx.skills.find((s) => s.name === name);
        if (!skill) return null;
        try {
          const buf = await fs.promises.readFile(skill.bodyPath);
          if (buf.includes(0)) return null;
          return buf.byteLength > 256 * 1024
            ? `${buf.subarray(0, 256 * 1024).toString('utf8')}\n…（已截断）`
            : buf.toString('utf8');
        } catch {
          return null;
        }
      },
    });

    // 本轮模型调用的耗时（落 assistant 行用）：结果到手时记定——首步溢出暂挂轮
    // 的 fail() 要到压缩轮之后才落行，按调用时算会把整段压缩耗时记进去
    const turnDurationMs = Date.now() - startedAt;

    // 首步溢出暂挂（CH15）：调用方声明接手，且未中止 + 错误码 CONTEXT_OVERFLOW +
    // 零可见块——模型在第一步就被拒，一个字没出、也没调过工具，重跑没有重复
    // 动作的风险；已产出内容 / 已中止的回合照普通错误轮
    overflowHeld =
      deps.overflowHold === true &&
      isFirstStepOverflow(result, abort.signal.aborted);

    /** 落 assistant 行（中断也保留已生成部分）：普通轮在本轮 try 内落；首步溢出
     *  暂挂轮不在这里落——结局交回调用方，压缩失败后由 fail() 走同一段。落库
     *  行 id 进回合留痕（TR 挂账清偿批 2：turn_end.assistantMessageId 对齐桌面） */
    const persistAssistant = (): Promise<unknown> =>
      deps.appendMessage({
        sessionId,
        role: 'assistant',
        blocks: serializeBlocks(result.blocks),
        modelId: ctx.modelRow.id,
        assistantId: options.assistantId ?? ctx.assistantId ?? undefined,
        error: result.errorMessage,
        durationMs: turnDurationMs,
      });
    let saved: unknown;
    if (!overflowHeld && (result.blocks.length > 0 || result.errorCode)) {
      saved = await persistAssistant();
    }
    /** 回合的错误文案——fallback 全灭标注（批5，mirror 同款）：上游原文尾缀
     *  ASCII 稳定标记（relay/SSE 透传零改动）。终态 error chunk、转录 turn_end
     *  与回合结局三处同源；落库的 error 行另取不带尾缀的原文（persistAssistant） */
    const errorMessage = result.fallbackUsed
      ? `${result.errorMessage ?? ''} [fallback retried]`
      : result.errorMessage;
    // 监控埋点（MO 批；mirror chat.service 同位）：落库时提取 usage
    // （错误轮次/中止无 usage 块不写）；recordLlmCall 自吞错。
    // B4 批 Task 5：usage 回读校准样本——uncached 总和口径（input +
    // cacheRead + cacheCreation；缓存命中时裸 input 系统性偏小会拉低
    // 比率）；fallback 轮 usage 属备选模型不作样本（mirror 同款守卫）。
    // 校准持久化批 F-2（首步配对）：actual 取值经 usagePairingInput
    // 首步配对（首步=与 baseline 同 payload 的请求；工具循环 N≥2 步时
    // 回合累计会把比率抬高 N 倍，usage 块 firstRun*Tokens 字段在场取
    // 首步三值、缺席回退总量三值——单轮语义等价零变化）
    const usage = usageFromBlocks(result.blocks);
    // TR：回合收尾留痕素材（错误文案与终态 chunk 同源，含 fallback 尾缀）
    turnOutcome = {
      errorCode: result.errorCode,
      errorMessage,
      usage: usage ?? undefined,
      assistantMessageId: messageIdOf(saved),
    };
    if (usage) {
      if (!result.fallbackUsed) {
        const pairingInput = usagePairingInput(result.blocks);
        if (pairingInput !== null) {
          recordUsageSample(
            modelFamilyKey(ctx.providerRow.type, ctx.modelRow.modelId),
            calibrationBaseline,
            pairingInput,
          );
          // 即写（校准持久化批 Task 3 mirror）：EMA 状态族行 upsert，
          // 重启回灌存续（fire-and-forget 自吞错，失败不影响采样主链路）
          saveCalibrationState(
            deps.prisma,
            ctx.providerRow.type,
            ctx.modelRow.modelId,
          );
        }
      }
      void recordLlmCall(deps.prisma, {
        userId,
        scene: 'chat',
        modelId: ctx.modelRow.id,
        sessionId,
        inputTokens: usage.input,
        outputTokens: usage.output,
        // 缓存计量两列（B4 T5，迁移 9_llm_call_cache_tokens 成对）
        cacheReadTokens: usage.cacheReadTokens,
        cacheCreationTokens: usage.cacheCreationTokens,
        durationMs: Date.now() - startedAt,
      });
    }
    if (result.errorCode) {
      terminalChunk = {
        type: 'error',
        errorCode: result.errorCode,
        message: errorMessage ?? '',
        // 压缩摘要轮自己的终态错误带 quiet——控制端照常收尾流状态、不弹
        // 通用错误 toast（由紧随其后的 notice 说明原因）；其它回合不带
        ...(turnKind === 'compact' ? { quiet: true } : {}),
      };
    } else {
      terminalChunk = { type: 'finish' };
    }
    // 回合结局：aborted 取终态落定时的信号（与下方 abortedAtConclusion 同一
    // 读数——收尾窗口里才落下的「停止」不改写）
    turnResult = {
      savedMessageId: messageIdOf(saved),
      blocks: result.blocks,
      errorCode: result.errorCode,
      errorMessage,
      aborted: abort.signal.aborted,
    };
    // 首步溢出暂挂（CH15）：终态 chunk 已按错误轮算定（转录据此记 error），但
    // finally 不推——结局交回调用方，两个收尾出口见 overflowHeldOf
    if (overflowHeld) {
      turnResult.overflowHeld = overflowHeldOf(
        (chunk) => options.onChunk?.(chunk),
        persistAssistant,
        terminalChunk,
      );
    }
    // 终态落定（desktop A2 批 Task 3 裁定 3 mirror）：流收尾 + 落库 +
    // 埋点 + 终态 chunk 算定全部走完——finally 据此清本轮 thread 后推
    // 终态（异常路径保持 false 保留 thread，无终态 chunk）
    turnConcluded = true;
    abortedAtConclusion = abort.signal.aborted;
  } catch (error) {
    // TR：try 体内异常逃逸的错误文案留痕素材——记下后原样重抛（同一
    // 实例，不改写不吞），finally 的 turnEnd 以 interrupted 状态并入
    // （与预检段 turnInterrupted 路径对称；截断上限与投影器同源 core）
    turnOutcome = { errorMessage: transcriptErrorMessageOf(error) };
    throw error;
  } finally {
    deps.onStreamEnd(sessionId);
    // 中断/收尾：作废本会话未决审批（resolve false），释放挂起的
    // execute；会话维度隔离——他会话并发流的挂起审批不受影响
    deps.voidApprovals(sessionId);
    // HK：Stop 评估在 finish 之前（仅正常完成且未被中止的回合，裁定 R59）——
    // spec §5.1「主理人回合正常完成」：错误轮 / 中止轮不评估；评估失败不影响
    // 终态 chunk 与回合留痕。排在回合留痕 turnEnd 之前（裁定 R94）：Stop 的
    // 留痕行入尾链先于 turn_end——turn_end 仍是该回合记录的末行
    if (terminalChunk?.type === 'finish' && !abort.signal.aborted) {
      try {
        await deps.evaluateStop?.();
      } catch (error) {
        deps.logger.warn(
          `chat Stop 评估失败 (session ${sessionId})`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    // TR：回合收尾留痕（await 同步 + turn_end）——异常逃逸 interrupted / 用户
    // 中止 aborted / 错误轮 error / 其余 completed；钩子永不拒绝。先于终态
    // chunk 后推（偏离简报的 finally 末尾位）：finish chunk 对控制端可见时
    // 留痕已落定，收尾事件时序与接线前一致（既有 e2e 对 session.updated
    // 的即席断言不被留痕同步拉长间隙）；turn_end 仍为该回合记录末行
    if (deps.transcript) {
      await deps.transcript.turnEnd(sessionId, {
        turnKey,
        status: turnEndStatusOf({
          concluded: turnConcluded,
          aborted: abortedAtConclusion,
          errorTerminal: terminalChunk?.type === 'error',
        }),
        durationMs: Date.now() - startedAt,
        ...turnOutcome,
      });
    }
    // 终态清理 + 终态 chunk 后推（desktop A2 批 Task 4 时序裁定 mirror）：
    // 正常完/主动停止/审批超时拒绝 → 先删本轮 thread 再推 finish/error
    // （控制端 endStream 的 status 重拉刷新「从中断处继续」标记时不再有
    // 残留窗口）；意外中断（异常逃逸）不删不推——留供恢复探测。吞错记
    // warn：清理失败不炸发送主链（会话删除面兜底批清）
    if (turnConcluded) {
      try {
        await deleteChatThread(threadId);
      } catch (e) {
        deps.logger.warn(
          `chat thread 终态清理失败 (session ${sessionId})`,
          e instanceof Error ? e.stack : String(e),
        );
      }
      // 首步溢出暂挂轮不在此推：终态由调用方经 overflowHeld 收尾（CH15）
      if (terminalChunk && !overflowHeld) {
        options.onChunk?.(terminalChunk);
      }
    }
  }
  // 回合结局在收尾之后交还：终态 chunk 与 turn_end 留痕都已落地，摘要轮的
  // 验收与回填在其后——转录里 turn_end 先于 compact_boundary
  return turnResult;
}
