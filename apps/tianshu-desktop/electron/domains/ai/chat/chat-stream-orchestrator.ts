// 流式编排核心（AR-T5 第四刀/收官刀，spec 2026-12-05-audit-remediation
// §5）：streamAndPersist 自 chat.service 整体迁出——组装 ctx 消费 → 工具集
// 收口 → 备用模型解析 → agentRunner 驱动（AR-T1 接缝）→ chunk 快照累积
// 与渲染层推送 → assistant 落库 + usage 埋点/校准采样 → 终态 thread 清理
// 与终态 chunk 后推 + AI 起标题触发。服务核心能力（组装/工具集/面板绑定/
// fallback/快照/事件面）经 StreamDeps 显式注入下行——与第三刀回调倒置
// 同构，模块不反向依赖服务。行为与迁出前逐行等价。
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import type { WebContents } from "electron";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  DEFAULT_MAX_STEPS,
  isFirstStepOverflow,
  modelFamilyKey,
  recordUsageSample,
  requestBaselineTokens,
} from "@tianshu/core";
import type { MessageBlock } from "@tianshu/protocol";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import { appDataHome } from "../../../commons/paths";
import { saveCalibrationState, usagePairingInput } from "../calibration-store";
import { recordLlmCall, usageFromBlocks } from "../monitor/monitor-events";
import { serializeBlocks } from "./blocks";
import { appendRequestContext } from "./request-context";
import { readImageAsDataUrl } from "./workspace-files";
import { createChatModel } from "../orchestration/langchain-model-factory";
import {
  chatThreadId,
  deleteChatThread,
  deleteChatThreadsBySession,
  getCheckpointSaver,
} from "../orchestration/checkpoint-store";
import { withMemberReportBlocks } from "../agent/dispatch-member-tool";
import { confirmForms } from "../agent/confirm-registry";
import type { AgentStreamOptions } from "../agent/tool-gate";
import {
  messageIdOf,
  transcriptErrorMessageOf,
  turnEndStatusOf,
  type TranscriptTurnEndInput,
  type TranscriptTurnHooks,
  type TurnKind,
} from "@tianshu/core/session-transcript";
import type { ToolDefinition } from "../agent/file-tools";
import type { MemberAssembly } from "../agent/member-loop";
import type { SkillInfo } from "../agent/skill-loader";
import type { ToolGroupGate } from "../agent/tool-groups";
import type { createLangChainAgentRunner } from "./agent-runner";
import type { ChatAssembly } from "./chat-context-assembly";
import type { SessionModelCtx } from "./chat-aux-completions";
import type { AppendMessageParams } from "./session.repo";
import type { ChatModelParams } from "./param-merge";
import type { ChatStreamChunk } from "../../../../src-react/domains/ai/api/chat.api";

/** 流式编排装配依赖（服务核心能力注入面） */
export interface StreamDeps {
  assembleContext(
    sessionId: number,
    userId: number,
    overrides?: ChatModelParams,
  ): Promise<ChatAssembly>;
  effectiveContextWindow(
    modelRow: { modelId: string; contextWindow: number | null },
    providerRow: { contextWindow: number | null } | null,
  ): number;
  collectToolDefinitions(
    agent: AgentStreamOptions,
    skills: SkillInfo[],
    isProjectSession: boolean,
    team: MemberAssembly | null,
    gate: ToolGroupGate,
    expertRecommend: boolean,
    modelContextWindow?: number | null,
    modelName?: string | null,
  ): ToolDefinition[];
  allowExpertRecommend(ctx: {
    mode: "agent" | "ask" | "plan";
    assistantRow: unknown;
  }): boolean;
  warnIfImagesToNonVisionModel(
    sessionId: number,
    modelId: string,
    keptMessages: Array<{ blocks: MessageBlock[] }>,
  ): void;
  bindEmitPanel(
    agent: AgentStreamOptions,
    sessionId: number,
    sender?: WebContents,
  ): void;
  loadFallbackModel(
    modelRow: { fallbackModelId: number | null },
    userId: number,
    upperLayers: Array<ChatModelParams | undefined>,
  ): Promise<
    | {
        chatModel: BaseChatModel;
        contextWindow: number;
        params: ChatModelParams;
        /** 校准族引用（TokenModelRef 结构：providerType + modelName） */
        calibrationModel: { providerType: string; modelName: string };
      }
    | undefined
  >;
  /** AR-T1 接缝：AgentRunner 契约驱动引擎（chunks 流 + result 终值）——
   *  取 LangChain 桥具体返回型（protocol 宽接口会丢 ChatStreamOptions
   *  泛型上下文，run 参数/返回退化为 unknown） */
  agentRunner: ReturnType<typeof createLangChainAgentRunner>;
  /** 在飞轮判定（服务 aborts 表——快照累积门） */
  isStreaming(sessionId: number): boolean;
  /** 轮收尾状态清理：删快照；中止槽位——评估 Stop 的轮次留到评估之后释放、
   *  压缩轮留到结算结束（槽位由本流持有，清理归调用方）、其余轮次在此释放 */
  onStreamEnd(sessionId: number): void;
  accumulateSnapshot(sessionId: number, chunk: ChatStreamChunk): void;
  /** chunk 发射口（主进程 → 界面 / 被控面订阅方）。静默的压缩轮（CH15 首步溢出
   *  恢复用）由服务层换成不发的发射口——编排器不区分，落库 / 转录钩子照旧 */
  emit(sessionId: number, chunk: ChatStreamChunk): void;
  appendMessage(params: AppendMessageParams): Promise<unknown>;
  /** 作废本会话未决审批 + 确认卡（终态清理面） */
  voidApprovals(sessionId: number): void;
  /** 非错误轮 AI 起标题触发（finally 推完终态后 fire-and-forget） */
  generateTitle(
    sessionId: number,
    userId: number,
    sender: WebContents | undefined,
    ctx: SessionModelCtx,
  ): Promise<void>;
  /** 会话记录回合钩子（TR 批）：起点 / 收尾留痕；缺席（测试替身 / 调用方
   *  未装配记录面）不记 */
  transcript?: TranscriptTurnHooks;
  /** Stop 评估钩子（HK 批，裁定 R59）：正常完成且未被中止的回合在推 finish
   *  之前回调——评估期间界面仍是流式态，「停止」可中断评估。缺席（测试替身 /
   *  压缩轮）不调；生产里非压缩轮一律注入，零 hook 配置时由门面短路。
   *  钩子自兜不抛，编排器再兜一层 */
  evaluateStop?: () => Promise<void>;
  /** 首步溢出暂挂（CH15）：真 = 首步溢出（未中止 + 错误码 CONTEXT_OVERFLOW + 零
   *  可见块）的回合不落行、不推终态，两个收尾出口经 TurnResult.overflowHeld 交回
   *  调用方（压缩成功就重跑本回合，失败照普通错误轮收尾）；缺席 = 普通错误轮 */
  overflowHold?: boolean;
}

/** 回合结局（CH2）：编排器交还调用方的本轮结果——摘要轮据此验收；编排器自身抛错时没有返回值 */
export interface TurnResult {
  /** 本轮落库的 assistant 行 id（零可见块且无错误码的轮次不落库 → 缺席） */
  savedMessageId?: number;
  /** 本轮最终块（含成员产出块） */
  blocks: MessageBlock[];
  errorCode?: string;
  /** 含 fallback 全灭尾缀（与落库 error / UI error chunk 同源） */
  errorMessage?: string;
  /** 终态落定时中止信号已触发（用户中止不是错误：引擎不记错误码） */
  aborted: boolean;
  /** 首步溢出暂挂（CH15）：结局交回服务层——压缩成功就重跑本回合，否则按下面两个之一收尾 */
  overflowHeld?: {
    /** 照普通错误轮收尾：落 assistant 错误行、推终态 error（不 quiet）。暂挂轮的
     *  turn_end 在编排器收尾时就落了（先于其后的 compact_boundary——行序要求），
     *  其后的 fail() 才落错误行，所以这条 turn_end 不带 assistantMessageId
     *  （留痕不会回补；assistantMessageId 目前没有消费方，接受现状） */
    fail: () => Promise<void>;
    /** 用户在恢复途中按了停止：不落行，推终态 finish */
    stop: () => void;
  };
}

/**
 * 首步溢出暂挂轮的两个收尾出口（CH15）：fail 照普通错误轮收尾——落 assistant
 * 错误行（与普通错误轮同一段落库逻辑）并推已算定的终态 error；stop 不落行、
 * 只推 finish（用户在恢复途中按了停止）。共用「已收尾」标志：至多生效一次，
 * 先调的生效、后调的是 no-op
 */
function overflowHeldOf(
  emit: (chunk: ChatStreamChunk) => void,
  persist: () => Promise<unknown>,
  terminal: ChatStreamChunk,
): NonNullable<TurnResult["overflowHeld"]> {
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
      emit({ type: "finish" });
    },
  };
}

/**
 * 通用编排：解析模型/助手 → 合并参数 → 截断历史 → agent 流式执行 → 持久化
 * （AbortController 由调用方在首个 await 前注册并传入，此处负责 finally 清理）。
 * resume（A2 批 Task 4）：中断轮 null 重入——thread/turnKey 复用探测出的
 * pending 轮（不重分配、不批清、输入 null 重入），收尾照常终态清理。
 * 返回回合结局（CH2）：try 内算定、收尾后交还；预检段 / try 体内抛错即
 * 调用方的异常路径（没有返回值）
 */
export async function streamAndPersist(
  deps: StreamDeps,
  sessionId: number,
  userId: number,
  abort: AbortController,
  sender?: WebContents,
  overrides?: ChatModelParams,
  requestSystem?: string,
  maxSteps: number = DEFAULT_MAX_STEPS,
  resume?: { threadId: string; turnKey: string },
  turnKind: TurnKind = "send",
): Promise<TurnResult> {
  const startedAt = Date.now();
  // 每轮 thread（A2 批 Task 3 裁定 1）：turnKey 发送时分配 uuid——assistant
  // 行落库在流收尾后、行 id 无法先行承载；恢复探测与会话批清均按
  // chat-{sessionId}-turn- 前缀可枚举，uuid 无需落映射表。每轮独立 thread
  // + 全量历史输入（thread 复用会因 add_messages 累积把历史双份回喂）
  const turnKey = resume?.turnKey ?? randomUUID();
  const threadId = resume?.threadId ?? chatThreadId(sessionId, turnKey);
  // TR：回合起点（await 同步 + turn_start）——先于一切可抛错的预检，保证每个
  // 起点都有收尾；预检段抛错不经本函数 finally，由调用方 turnInterrupted 补记
  await deps.transcript?.turnStart(sessionId, {
    turnKey,
    kind: turnKind,
    resumed: Boolean(resume),
  });
  // pending 接管（裁定 3）：新轮启动即作废本会话残留 pending thread（未续
  // 的意外中断轮 + 批清失败孤儿），最新 pending 至多一个活口。resume 轮
  // 不扫（目标即残留本身）；会话删除面兜底批清不受影响
  if (!resume) {
    await deleteChatThreadsBySession(sessionId);
  }
  // 终态闸（裁定 3）：try 体走完才算终态（正常完/主动停止/审批超时拒绝
  // ——超时即 deny，流照常收敛，均在 try 内走完）；异常逃逸（意外中断，
  // 含 assistant 落库失败等不落终态形态）保持 false → thread 保留供恢复
  let turnConcluded = false;
  /** 终态落定时中止信号是否已触发——收尾段（thread 清理 / Stop 评估）期间才
   *  落下的「停止」不改写回合状态：回合输出已完整，记 completed（修复轮 E） */
  let abortedAtConclusion = false;
  /** 终态 chunk（A2 批 Task 4 时序裁定）：try 内算定，finally 清 thread
   *  后再推——finish/error 后渲染层 status 重拉刷新恢复标记，不得见到
   *  「终态已判、thread 未删」的残留窗口；异常逃逸路径无终态 chunk */
  let terminalChunk: ChatStreamChunk | null = null;
  /** 非错误轮的 AI 起标题上下文（finally 推完终态后触发，spec §6） */
  let titleCtx: SessionModelCtx | null = null;
  /** 首步溢出暂挂（CH15）：try 内按回合结局判定；为真时 finally 不推终态 chunk
   *  （结局经 overflowHeld 交回调用方收尾），其余收尾照错误轮 */
  let overflowHeld = false;
  const ctx = await deps.assembleContext(sessionId, userId, overrides);
  // B4 批 Task 2 接线前挂：system/tools/窗口三件与 run options 同值
  // （effectiveSystem/toolDefs/contextWindow 同时喂 requestBaselineTokens
  // 与 runChatStream——基线与实际 payload 同源同值）
  // B4 批 Task 3（requestContext 后移，前缀稳定改造）：system 恒为
  // systemWithSummary——图编排快照经 appendRequestContext 注最后一条
  // user 消息尾部文本块（形态对齐 withTimeBlock 先例），连续轮次
  // system 字节一致（Anthropic 前缀缓存生效前提，T4 断点装配依赖）；
  // 后移 ≠ 丢失，模型可见性不变。注入仅改回喂副本，DB blocks/UI 不动
  const effectiveSystem = ctx.systemWithSummary;
  // 请求级上下文注入（回喂副本）；空白/缺席原样返回（普通会话零变化）
  const history = appendRequestContext(ctx.history, requestSystem);
  const contextWindow = deps.effectiveContextWindow(
    ctx.modelRow,
    ctx.providerRow,
  );
  // 摘要请求（CH9）：一次性请求——不挂工具（工具对摘要无意义）、不标缓存
  // 断点（缓存写了也用不上）；ask 模式本就零工具
  const bare = ctx.summaryRequest === true;
  const toolDefs =
    bare || ctx.mode === "ask"
      ? []
      : deps.collectToolDefinitions(
          ctx.agent,
          ctx.allSkills,
          ctx.isProjectSession,
          // 二期 T3：team 会话注入 dispatch；abort.signal 随当次流
          // 透传（成员 agent 循环与主对话同生共死——成员工具审批挂起
          // 也随该信号收敛清行，A2 批 Task 1）
          ctx.team ? { ...ctx.team, abortSignal: abort.signal } : null,
          ctx.toolGate,
          deps.allowExpertRecommend(ctx),
          // MCP 折叠自适应（§6-3）：预算线随主会话模型窗口（备选窗口
          // 差异不重算——切备选为瞬态失败路径，保主口径）
          contextWindow,
          // C4 tools 路由（B2 批 Task 3）：显式 tools:false 零注入判定输入
          ctx.modelRow.modelId,
        );
  // B4 批 Task 2（T5 管道前半段预埋）：发送前对同一 payload 的原始
  // 基线计数（未乘校准比率——回灌已校准数会令 EMA 自指收敛到 1，
  // token-count.recordUsageSample 契约 baseline 侧）；keptMessages
  // 供 vision 告警的 image 块扫描（装配处 catalog vision 消费）。
  // B4 批 Task 4：anthropic 族瘦身豁免同口径（trim 跳过按全文计，
  // baseline 与 runChatStream 实际回喂一致）。
  // B4 批 Task 5（I-2 路由）：calibration 只影响 keptMessages 截断
  // 选择（与 runChatStream calibrationModel 同值——比率影响「留哪些」，
  // baseline 求和恒原始口径，EMA 配对契约不变）
  const calibrationModel = {
    providerType: ctx.providerRow.type,
    modelName: ctx.modelRow.modelId,
  };
  const { baseline: calibrationBaseline, keptMessages } = requestBaselineTokens(
    {
      system: effectiveSystem,
      toolDefinitions: toolDefs,
      history,
      contextWindow,
      maxTokens: ctx.merged.maxTokens,
      skipForCache: ctx.providerRow.type === "anthropic",
      calibration: calibrationModel,
    },
  );
  deps.warnIfImagesToNonVisionModel(
    sessionId,
    ctx.modelRow.modelId,
    keptMessages,
  );
  // 面板联动（web 工具 browse）：会话 sender 绑定进 agent 闭包
  deps.bindEmitPanel(ctx.agent, sessionId, sender);
  // 备用模型解析（批5 fallback；修复环 Round 1 完整 plan）：备选按自身
  // 行参数构造 + 自身窗口截断；未配置/不可用为 undefined，主链路行为
  // 与既有完全一致。上层参数层与主链 mergeParams 同序（assistant →
  // overrides），模型基层换备选行
  const fallbackPlan = await deps.loadFallbackModel(ctx.modelRow, userId, [
    {
      temperature: ctx.assistantRow?.temperature ?? undefined,
      topP: ctx.assistantRow?.topP ?? undefined,
      maxTokens: ctx.assistantRow?.maxTokens ?? undefined,
    },
    overrides,
  ]);
  /** TR：回合收尾留痕素材（try 内算定，finally 消费） */
  let turnOutcome: Partial<TranscriptTurnEndInput> = {};
  /** 回合结局（CH2）：try 体末尾算定，收尾后交还调用方（catch 一律上抛，
   *  未算定的路径到不了 return） */
  let turnResult: TurnResult;
  try {
    // AR-T1 接缝消费：编排层经 agentRunner（AgentRunner 契约——chunks
    // 流 + result 终值）驱动引擎；桥接层聚合 chunk 出口（onChunk 不直传）
    const run = deps.agentRunner.run({
      // 模型构造收口 createChatModel（T3-3 R1）：采样/限额参数随构造
      // 下发，四家字段分派在工厂内（温度之外旧栈经 streamText 的
      // topP/maxOutputTokens 全量恢复）
      model: createChatModel(
        {
          type: ctx.providerRow.type,
          baseUrl: ctx.providerRow.baseUrl,
          apiKey: ctx.providerRow.apiKey ?? undefined,
          extraHeaders: ctx.providerRow.extraHeaders,
        },
        ctx.modelRow.modelId,
        {
          temperature: ctx.merged.temperature,
          topP: ctx.merged.topP,
          maxTokens: ctx.merged.maxTokens,
        },
      ),
      system: effectiveSystem,
      history,
      contextWindow,
      params: ctx.merged,
      // Anthropic 前缀缓存断点（B4 批 Task 4，严格 provider.type 门控）：
      // system 尾块覆盖 tools+system + conversation 最后 user turn 断点
      // + 旧轮工具输出瘦身豁免（core 侧 isAnthropicFamily 引擎二次门控）。
      // 非 anthropic 族不传——cacheControl 缺席 = 现状逐字节等价；摘要请求
      // 同样不传（CH9：一次性请求不值得写缓存）
      ...(ctx.providerRow.type === "anthropic" && !bare
        ? { cacheControl: { kind: "anthropic" } as const }
        : {}),
      abortSignal: abort.signal,
      toolDefinitions: toolDefs,
      agent: ctx.agent,
      maxSteps,
      // 聊天面 checkpointer（A2 批 Task 3）：每轮独立 thread 落
      // checkpoints.db（A1 批 checkpoint-store 懒建单例）——意外中断可
      // 恢复的地基；终态清理见 finally。resume 轮 null 重入既有 thread
      // （Task 4 裁定 2/3：checkpoint 重放，已完成节点不重执行）
      checkpointer: getCheckpointSaver(),
      threadId,
      ...(resume ? { resumeThread: true } : {}),
      // 备用模型（批5 §6 项 3）：主模型瞬态重试后仍失败/配置类失败时切
      // 它再试一次（仅流建立前失败——流中途失败重试会重复内容，core 侧
      // 以「零可见块」为安全点判定）。修复环 Round 1：传完整 plan——
      // 备选 attempt 的截断预算与采样/预留参数按备选自身行计算。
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
      // B4 批 Task 5（I-2 路由）：截断预算/预留计数乘该族 EMA 比率
      //（3 样本前比率恒 1 = 现状；同输入同截断不变量不被破坏——比率
      // 只在响应后经 recordUsageSample 更新）
      calibrationModel,
      // 历史图片块回喂：按数据根读盘转 dataUrl（读不到由转换层降级占位）
      loadImage: (imagePath) => readImageAsDataUrl(appDataHome(), imagePath),
      // skill_ref 块展开（skill_ref 批）：ctx.allSkills 精确匹配读正文——
      // 护栏对齐 read_skill 工具（NUL 拒读/256K 截断）；查不到/读失败
      // 返回 null 由 core 降级行注入，不阻断流
      loadSkill: async (name) => {
        const skill = ctx.allSkills.find((s) => s.name === name);
        if (!skill) return null;
        try {
          const buf = await fs.readFile(skill.bodyPath);
          if (buf.includes(0)) return null;
          return buf.byteLength > 256 * 1024
            ? `${buf.subarray(0, 256 * 1024).toString("utf8")}\n…（已截断）`
            : buf.toString("utf8");
        } catch {
          return null;
        }
      },
    });
    // 引擎 chunk：先累积主进程快照（供切回会话恢复），再照常推送渲染层；
    // 流收尾（finally 清理后）到达的迟到工具事件只转发不落快照
    for await (const chunk of run.chunks) {
      if (deps.isStreaming(sessionId)) {
        deps.accumulateSnapshot(sessionId, chunk);
      }
      deps.emit(sessionId, chunk);
    }
    const result = await run.result;

    // 本轮模型调用的耗时（落 assistant 行用）：结果到手时记定——首步溢出暂挂轮
    // 的 fail() 要到压缩轮之后才落行，按调用时算会把整段压缩耗时记进去
    const turnDurationMs = Date.now() - startedAt;

    // 首步溢出暂挂（CH15）：调用方声明接手，且未中止 + 错误码 CONTEXT_OVERFLOW +
    // 零可见块——模型在第一步就被拒，一个字没出、也没调过工具，重跑没有重复
    // 动作的风险；已产出内容 / 已中止的回合照普通错误轮
    overflowHeld =
      deps.overflowHold === true &&
      isFirstStepOverflow(result, abort.signal.aborted);

    // fallback 全灭标注（批5）：message 是上游原文（本就不经 i18n），
    // 尾缀 ASCII 稳定标记供人识别与移动端透传（toast 详情行）；
    // 落库 error 与 UI error chunk 同带此尾缀（2026-11-05 终审统一：
    // 历史回看可追溯，两处不再分叉）
    const errorMessage = result.fallbackUsed
      ? `${result.errorMessage ?? ""} [fallback retried]`
      : (result.errorMessage ?? "");

    // 成员产出落块（可观测性批，experts §6 P1）：done 态 dispatch 工具块
    // 后插 memberReport（成员名/任务/产出/轮次）——成员观点来源事后可审
    // 计（回喂不受影响：memberReport 不进 blocksToModelMessages 正文）
    const finalBlocks = withMemberReportBlocks(
      result.blocks,
      ctx.team?.members ?? [],
    );

    /** 落 assistant 行（中断也保留已生成部分）：普通轮在本轮 try 内落；首步溢出
     *  暂挂轮不在这里落——结局交回调用方，压缩失败后由 fail() 走同一段 */
    const persistAssistant = async (): Promise<number | undefined> =>
      messageIdOf(
        await deps.appendMessage({
          sessionId,
          role: "assistant",
          blocks: serializeBlocks(finalBlocks),
          modelId: ctx.modelId,
          assistantId: ctx.session.assistantId ?? undefined,
          error: errorMessage,
          durationMs: turnDurationMs,
        } satisfies AppendMessageParams),
      );
    let savedMessageId: number | undefined;
    if (!overflowHeld && (finalBlocks.length > 0 || result.errorCode)) {
      savedMessageId = await persistAssistant();
    }
    // 监控埋点（spec §4.1 #1）：落库时提取 usage（H7a 同款「落库时提取」；
    // 错误轮次/中止无 usage 块不写）；成员补全另有 meta 行（onMemberCall）
    const usage = usageFromBlocks(finalBlocks);
    // TR：回合收尾留痕素材
    turnOutcome = {
      errorCode: result.errorCode,
      errorMessage: errorMessage || undefined,
      usage: usage ?? undefined,
      assistantMessageId: savedMessageId,
    };
    if (usage) {
      // B4 批 Task 5（T2 预埋补全）+ 校准持久化批 F-2（首步配对）：usage
      // 回读校准样本——baseline = requestBaselineTokens 的原始计数；
      // actual = **uncached 总和口径**，取值经 usagePairingInput 首步配对
      // （首步=与 baseline 同 payload 的请求；工具循环 N≥2 步时回合累计
      // 会把比率抬高 N 倍，usage 块 firstRun*Tokens 字段在场取首步三值、
      // 缺席回退总量三值——单轮语义等价零变化）；fallback 轮 usage 属
      // 备选模型，不作主模型样本
      if (!result.fallbackUsed) {
        const pairingInput = usagePairingInput(finalBlocks);
        if (pairingInput !== null) {
          recordUsageSample(
            modelFamilyKey(ctx.providerRow.type, ctx.modelRow.modelId),
            calibrationBaseline,
            pairingInput,
          );
          // 即写（校准持久化批 Task 2）：EMA 状态族行 upsert，重启回灌
          // 存续（fire-and-forget 自吞错，失败不影响采样主链路）
          saveCalibrationState(ctx.providerRow.type, ctx.modelRow.modelId);
        }
      }
      void recordLlmCall(prisma, {
        userId,
        scene: "chat",
        modelId: ctx.modelId,
        sessionId,
        inputTokens: usage.input,
        outputTokens: usage.output,
        // B4 批 Task 5：缓存计量两列（可选字段缺席不落）
        cacheReadTokens: usage.cacheReadTokens,
        cacheCreationTokens: usage.cacheCreationTokens,
        durationMs: Date.now() - startedAt,
      });
    }
    if (result.errorCode) {
      terminalChunk = {
        type: "error",
        errorCode: result.errorCode,
        // 落库 error 与此处同源（上方 errorMessage，含 fallback 尾缀）
        message: errorMessage,
        // CH5：压缩摘要轮自己的终态错误带 quiet——渲染层照常收尾流状态、
        // 不弹通用 toast（由紧随其后的 notice 说明原因）；其它回合不带
        ...(turnKind === "compact" ? { quiet: true } : {}),
      };
    } else {
      terminalChunk = { type: "finish" };
      // 首轮问答完成 → AI 起标题（不阻塞、失败静默，spec §6）——
      // finally 推完终态 chunk 后触发
      titleCtx = {
        type: ctx.providerRow.type,
        baseUrl: ctx.providerRow.baseUrl,
        apiKey: ctx.providerRow.apiKey ?? undefined,
        extraHeaders: ctx.providerRow.extraHeaders,
        modelId: ctx.modelRow.modelId,
      };
    }
    // 回合结局（CH2）：aborted 取终态落定时的信号（与下方 abortedAtConclusion
    // 同一读数——收尾窗口里才落下的「停止」不改写）
    turnResult = {
      savedMessageId,
      blocks: finalBlocks,
      errorCode: result.errorCode,
      errorMessage: errorMessage || undefined,
      aborted: abort.signal.aborted,
    };
    // 首步溢出暂挂（CH15）：终态 chunk 已按错误轮算定（转录据此记 error），但
    // finally 不推——结局交回调用方，两个收尾出口见 overflowHeldOf
    if (overflowHeld) {
      turnResult.overflowHeld = overflowHeldOf(
        (chunk) => deps.emit(sessionId, chunk),
        persistAssistant,
        terminalChunk,
      );
    }
    // 终态落定（A2 批 Task 3 裁定 3）：流收尾 + 落库 + 埋点 + 终态 chunk
    // 算定全部走完——finally 据此清本轮 thread 后推终态（异常路径保持
    // false 保留 thread，无终态 chunk）
    turnConcluded = true;
    abortedAtConclusion = abort.signal.aborted;
  } catch (error) {
    // TR：try 体内异常逃逸的错误文案留痕素材——记下后原样重抛（同一
    // 实例，不改写不吞），finally 的 turnEnd 以 interrupted 状态并入
    // （与预检段 turnInterrupted 路径对称；server 同款）
    turnOutcome = { errorMessage: transcriptErrorMessageOf(error) };
    throw error;
  } finally {
    deps.onStreamEnd(sessionId);
    // 中断/收尾：作废本会话未决审批（resolve false），释放挂起的
    // execute（spec 决策 #5）；会话维度隔离——他会话并发流的挂起审批不受影响；
    // 确认卡同口径作废（resolve cancel，confirm_form execute 不悬挂）
    deps.voidApprovals(sessionId);
    confirmForms.respond(sessionId, { action: "cancel" });
    // 终态清理（A2 批 Task 3）+ 终态 chunk 后推（Task 4 时序裁定）：
    // 正常完/主动停止/审批超时拒绝 → 先删本轮 thread 再推 finish/error
    // （渲染层 endStream 的 status 重拉刷新「从中断处继续」标记时不再
    // 有残留窗口）；意外中断（异常逃逸）不删不推——留供恢复探测。
    // 吞错记 warn：清理失败不炸发送主链（会话删除面兜底批清）
    if (turnConcluded) {
      try {
        await deleteChatThread(threadId);
      } catch (e) {
        Log.warn(`chat thread 终态清理失败 (session ${sessionId})`, e);
      }
      // HK：Stop 评估在 finish 之前（仅正常完成且未被中止的回合，裁定 R59）——
      // spec §5.1「主理人回合正常完成」：错误轮 / 中止轮不评估；评估失败不影响
      // 终态 chunk 与回合留痕
      if (terminalChunk?.type === "finish" && !abort.signal.aborted) {
        await deps.evaluateStop?.().catch((error: unknown) => {
          Log.warn(`chat Stop 评估失败 (session ${sessionId})`, error);
        });
      }
      // 首步溢出暂挂轮不在此推：终态由调用方经 overflowHeld 收尾（CH15）
      if (terminalChunk && !overflowHeld) {
        deps.emit(sessionId, terminalChunk);
      }
      if (titleCtx) {
        void deps.generateTitle(sessionId, userId, sender, titleCtx);
      }
    }
    // TR：回合收尾留痕（await 同步 + turn_end）——异常逃逸 interrupted / 用户
    // 中止 aborted / 错误轮 error / 其余 completed；钩子永不拒绝
    if (deps.transcript) {
      await deps.transcript.turnEnd(sessionId, {
        turnKey,
        status: turnEndStatusOf({
          concluded: turnConcluded,
          aborted: abortedAtConclusion,
          errorTerminal: terminalChunk?.type === "error",
        }),
        durationMs: Date.now() - startedAt,
        ...turnOutcome,
      });
    }
  }
  // 回合结局在收尾之后交还（CH2 / R1）：终态 chunk 与 turn_end 留痕都已落地，
  // 摘要轮的验收与回填在其后——转录里 turn_end 先于 compact_boundary
  return turnResult;
}
