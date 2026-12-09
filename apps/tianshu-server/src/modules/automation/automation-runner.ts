/**
 * 自动化任务执行器（自 mirror
 * electron/domains/ai/automation/automation-runner.ts 摘取，GA-T5）：
 * targetKind=graph 分流 executeGraphRun（图编排，spec §4）；prompt 任务：
 * 建 session → 引用解析注入（spec §2，文件/技能内容前缀 + 技能聚焦 +
 * 变量替换）→ 静默 runChatStream（权限按任务 accessMode 分流，无人值守）
 * → 落 message 与 run（调度字段仅 schedule/catchUp/retry 触发推进，手动
 * 测试运行不消耗调度）。不经渲染层（onChunk 不传），产物在聊天页可回看。
 * 项目任务（子系统 E）：会话归属 projectId；项目 systemPrompt（trim 后
 * 非空）作为 buildSystemPrompt base 注入。
 *
 * ================= GA-T5 server 副本改造点登记（其余逐行保持） =================
 * 1. prisma 模块单例 → graphExecutorRuntime().db（GA-T4 授权面 2 同款；
 *    ruling 8 单向引 executor 尾段 advanceTask——其自身即经该运行时取库，
 *    runner 复用同一装配，graph 模块工厂/测试 installGraphExecutorRuntime）
 * 2. ../chat/chat.service runChatStream → server chat-runner
 *    （src/core/chat-runner.service，固定注入 toLangChainTools 的薄包装）
 * 3. ../chat/blocks（serializeBlocks/MessageBlock）、../chat/error-classify
 *    （classifyError）、./schedule（computeNextRun/ScheduleConfig——随
 *    advanceTask 居 executor）→ @tianshu/core（GA-T2 收编）
 * 4. ../agent/workspace-path、../agent/skill-prompt → server 副本
 *    （src/core/tools/workspace-path、src/core/skill-prompt）；
 *    ../orchestration/langchain-model-factory → src/core/provider/model-factory
 * 5. ../../security/command-gate|file-gate → server 副本 src/core/security
 * 6. ../orchestration/graph-executor executeGraphRun → GA-T4 副本
 *    （src/core/graph/graph-executor）；advanceTask/collectTools/
 *    resolveAutomationPermissions/AutomationTaskRow 四符号 ruling 8 单向引
 *    自该副本尾段「断环摘取」——勿再复制（本文件原样删除四定义）
 * 7. ../monitor/monitor-events recordLlmCall/recordToolCall 不移植（server
 *    无 monitor 域，chat-runner 无头裁剪同款先例——usage 埋点段删）
 * 8. ExecuteTaskOptions.dataSafety（ChatDataSafety 闭包）→ safety（server
 *    config 值面：allowDangerousTools/deleteProtection/trashRoot，spec §6
 *    与 config tianshu.chat 联动）；agent.unattended:true →
 *    autoDenyApprovals:true（GA-T4 授权面 8 等价适配）+ agent.allowDangerousTools
 *    （false 时 bash 经 tool-gate 门整体拒绝，denied chunk 记录拒绝
 *    原因——full 任务同样受 config 门，GA-T4 偏差 4 同源）；bulkDeleteThreshold/
 *    onBackupFile 不移植（无 FileHistoryService，tool-gate 缺省阈值 50）
 * 9. commons/Log → Nest Logger；session/message → sessionRecord/messageRecord
 *    （server client 模型名，物理表同名，GA-T4 授权面 2 同款）
 * 10. ./resolve-attachments → 本目录闭包随行件（该文件头注释登记偏差）
 * 11. taskFinishedEvent/AutomationChainEvent 自 mirror automation-event-bus
 *     单符号摘取（事件总线文件不在 T5 摘取面；总线副本落地后接线/回收）
 * ============================================================================
 */
import { format } from 'date-fns';
import { Logger } from '@nestjs/common';
import { runChatStream } from '../../core/chat-runner.service';
import { normalizeWorkspacePath } from '../../core/tools/workspace-path';
import {
  classifyError,
  // B4 批 Task 5（T2 预埋补全，automation parity 批 Task 2）：生效上下文
  // 窗口四层兜底（chat-runner :1604 同款 alias 导入——baseline 预算输入）
  effectiveContextWindow as effectiveContextWindowOf,
  isRememberedPermission,
  modelFamilyKey,
  modelSupportsTools,
  recordLlmCall,
  recordToolCall,
  // B4 批 Task 2 接线（automation parity 批 Task 2，chat-runner 同款
  // import 面——发送前基线计数与响应后 usage 配对样本）
  recordUsageSample,
  requestBaselineTokens,
  serializeBlocks,
} from '@tianshu/core';
import type { MessageBlock } from '@tianshu/protocol';
import { createChatModel } from '../../core/provider/model-factory';
import {
  saveCalibrationState,
  usagePairingInput,
} from '../../core/calibration-store';
import { buildSystemPrompt } from '../../core/skill-prompt';
import { commandGate } from '../../core/security/command-gate';
import { fileGate } from '../../core/security/file-gate';
import { resolveAttachments, defaultResolveDeps } from './resolve-attachments';
import {
  parseUitestTarget,
  runUitestBatch,
  uitestBatchRuntime,
  type UitestBatchOutcome,
  type UitestResultItem,
} from './uitest-batch';
import {
  advanceTask,
  collectTools,
  resolveAutomationPermissions,
  executeGraphRun,
  type AutomationTaskRow,
} from '../../core/graph/graph-executor';
import { graphExecutorRuntime } from '../../core/graph/executor-runtime';

const logger = new Logger('automation-runner');

const WEEKDAY_ZH = ['一', '二', '三', '四', '五', '六', '日'];

/** 链式事件形（自 mirror automation-event-bus AutomationEvent 类型摘取，
 * 改造点 11）：appStarted 启动源 / taskFinished 收官源 */
export type AutomationChainEvent =
  | { source: 'appStarted' }
  | {
      source: 'taskFinished';
      targetType: 'task' | 'graph';
      targetId: number;
      outcome: 'success' | 'failed';
    };

/** run 收官事件源（自 mirror automation-event-bus taskFinishedEvent 摘取，
 * 改造点 11）：graph 任务以图为目标（targetId=graphId），prompt 任务以
 * 任务自身为目标（targetId=taskId）——scheduler.launch / repo runNow 同口径 */
export function taskFinishedEvent(
  task: AutomationTaskRow,
  outcome: 'success' | 'failed',
): AutomationChainEvent {
  return task.targetKind === 'graph'
    ? {
        source: 'taskFinished',
        targetType: 'graph',
        targetId: task.graphId ?? 0,
        outcome,
      }
    : {
        source: 'taskFinished',
        targetType: 'task',
        targetId: task.id,
        outcome,
      };
}

/** 运行时变量替换（中文格式，spec §4；语言不跟随 i18n，固定格式） */
export function replaceVariables(prompt: string, now: Date): string {
  return prompt
    .replaceAll('{{date}}', format(now, 'yyyy-MM-dd'))
    .replaceAll(
      '{{weekday}}',
      WEEKDAY_ZH[(now.getDay() === 0 ? 7 : now.getDay()) - 1],
    )
    .replaceAll('{{time}}', format(now, 'HH:mm'));
}

/** assistant blocks 的 usage 块 → run 记录 token 数（B4 批 Task 5：缓存
 *  计量字段透传——可选，旧块/非缓存族缺席 undefined 不产生键；automation
 *  parity 批 Task 1 成对同构，desktop mirror 随行） */
export function extractUsage(blocks: MessageBlock[]):
  | {
      promptTokens: number;
      completionTokens: number;
      cacheReadTokens?: number;
      cacheCreationTokens?: number;
    }
  | undefined {
  const usage = blocks.find((b) => b.type === 'usage');
  return usage && usage.type === 'usage'
    ? {
        promptTokens: usage.input,
        completionTokens: usage.output,
        ...(usage.cacheReadTokens !== undefined
          ? { cacheReadTokens: usage.cacheReadTokens }
          : {}),
        ...(usage.cacheCreationTokens !== undefined
          ? { cacheCreationTokens: usage.cacheCreationTokens }
          : {}),
      }
    : undefined;
}

/** 数据安全与危险工具装配（改造点 8：mirror ChatDataSafety 闭包的 server
 * config 值面）：缺省走安全侧——allowDangerousTools false（bash
 * 拒绝）、deleteProtection true；scheduler/runNow 自 config.yml
 * tianshu.chat 段装配透传 */
export interface AutomationSafetyOptions {
  /** 危险工具开关（config tianshu.chat.allowDangerousTools，缺省 false） */
  allowDangerousTools?: boolean;
  /** 删除保护（config tianshu.chat.deleteProtection，缺省 true） */
  deleteProtection?: boolean;
  /** 回收目录根（缺省数据根 trash/） */
  trashRoot?: string;
}

export interface ExecuteTaskOptions {
  triggerType: 'schedule' | 'catchUp' | 'retry' | 'manual' | 'event';
  attempt: number;
  abort: AbortSignal;
  /** 数据安全装配（改造点 8）：可选透传，缺省走安全侧缺省值 */
  safety?: AutomationSafetyOptions;
  /** 工具禁用清单（SP6 裁定 2）：可选透传闭包（装配层注入实时读安全
   * 配置），缺省不滤——注入层过滤，禁用=对模型不存在 */
  disabledTools?: () => string[];
  /** graph 任务输入变量（spec §4）：事件触发={outcome}，定时/手动=空对象；
   * prompt 任务不消费 */
  inputs?: Record<string, string>;
  /** 调度相位重放基点（批3A 错过补跑）：advanceTask 按「仿佛在 replayAt
   * 跑过」推进 lastRunAt/nextRunAt——多轮错过窗口按触发点依次补
   * (catchUpLimit)；缺省按 now 常规推进 */
  replayAt?: Date;
}

/** running 状态 run 行（按需建：graph 任务 run 由 executor 落库带
 * graphId/graphTrace，此处不重复建行——防同次执行出现两条 run 记录） */
async function createRunningRun(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
  now: Date,
): Promise<{ id: number }> {
  return graphExecutorRuntime().db.automationRun.create({
    data: {
      taskId: task.id,
      workspaceId: task.workspaceId,
      attempt: opts.attempt,
      triggerType: opts.triggerType,
      status: 'running',
      startedAt: now,
    },
  });
}

/**
 * 单次执行（所有异常吞掉落库，绝不向调度器抛出）。
 * targetKind=graph 分流（spec §4）：workspace 校验后交 executeGraphRun，
 * 模型校验由 executor 按入口节点自查。
 * 返回值仅用于测试断言：最终 run.status（interrupted（A1 批 Task 4）=
 * approve 挂起等待人工决议——非终态，链式事件发布面跳过）。
 */
export async function executeTask(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
): Promise<'success' | 'failed' | 'interrupted'> {
  const now = new Date();
  const startedAt = Date.now();
  let runId: number | undefined;
  let sessionId: number | undefined;
  try {
    // uitest 分流（四期三线 R87）：零 LLM 零工作空间——批语义直跑（工作
    // 空间/模型校验均不适用；workspaceId/modelId 为建面 0 占位）。分支
    // 先于 workspace 查找，勿动 prompt/graph 既有路径（Review Focus 5）
    if (task.targetKind === 'uitest') {
      return await executeUitestTask(task, opts, startedAt);
    }
    const workspace = await graphExecutorRuntime().db.workspace.findUnique({
      where: { id: task.workspaceId },
    });
    if (!workspace) {
      runId = (await createRunningRun(task, opts, now)).id;
      return await failRun(
        runId,
        task,
        'workspace_missing',
        startedAt,
        sessionId,
        opts.triggerType,
      );
    }
    if (task.targetKind === 'graph') {
      return await executeGraphTask(task, opts, workspace, startedAt);
    }
    const modelRow = await graphExecutorRuntime().db.model.findUnique({
      where: { id: task.modelId },
    });
    const providerRow = modelRow
      ? await graphExecutorRuntime().db.provider.findUnique({
          where: { id: modelRow.providerId },
        })
      : null;
    if (!modelRow || !providerRow) {
      runId = (await createRunningRun(task, opts, now)).id;
      return await failRun(
        runId,
        task,
        'model_missing',
        startedAt,
        sessionId,
        opts.triggerType,
      );
    }
    /** 项目任务：读项目指令注入 system prompt（子系统 E） */
    const projectRow = task.projectId
      ? await graphExecutorRuntime().db.project.findUnique({
          where: { id: task.projectId },
          select: { systemPrompt: true },
        })
      : null;
    const projectPrompt = projectRow?.systemPrompt?.trim() || undefined;
    runId = (await createRunningRun(task, opts, now)).id;
    sessionId = await createSession(task);
    // 上下文窗口（chat 面 effectiveContextWindow 同款四层链——model 行 >
    // 内置目录 > provider 级 > 全局兜底；server Provider 表无 contextWindow
    // 列，provider 层恒缺席——chat-runner :1604 同款 null 传参。baseline
    // 预算输入，automation 单轮几乎不触发截断）
    const contextWindow = effectiveContextWindowOf(
      modelRow.modelId,
      modelRow.contextWindow,
      null,
    );
    return await streamAndRecord(task, opts, {
      runId,
      sessionId,
      startedAt,
      providerType: providerRow.type,
      baseUrl: providerRow.baseUrl,
      apiKey: providerRow.apiKey,
      extraHeaders: providerRow.extraHeaders,
      modelSdkId: modelRow.modelId,
      contextWindow,
      workspacePath: workspace.directoryPath?.trim()
        ? normalizeWorkspacePath(workspace.directoryPath)
        : undefined,
      workspaceId: workspace.id,
      projectPrompt,
    });
  } catch (e) {
    logger.error(`自动化任务执行异常 ${task.id} ${String(e)}`);
    // run 行未建（建行前异常）时补建，失败必留痕
    const id = runId ?? (await createRunningRun(task, opts, now)).id;
    return await failRun(
      id,
      task,
      classifyError(e),
      startedAt,
      sessionId,
      opts.triggerType,
      opts.replayAt,
    );
  }
}

/** graph 任务分流（spec §4）：校验图存在与启用——缺失=运行前图被删，置
 * task error/graph_missing（对齐 workspace_missing 先例，重试无益）；禁用=
 * 用户主动停用，run failed（graph_disabled）但不置 task error（重新启用
 * 图后调度自然恢复）；模型由 executor 按入口节点自查。run 行由 executor
 * 落库（带 graphId/graphTrace） */
async function executeGraphTask(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
  workspace: { id: number; directoryPath: string | null },
  startedAt: number,
): Promise<'success' | 'failed' | 'interrupted'> {
  const graph = task.graphId
    ? await graphExecutorRuntime().db.graphDefinition.findUnique({
        where: { id: task.graphId },
      })
    : null;
  if (!graph) {
    const run = await createRunningRun(task, opts, new Date());
    return await failRun(
      run.id,
      task,
      'graph_missing',
      startedAt,
      undefined,
      opts.triggerType,
    );
  }
  if (!graph.enabled) {
    const run = await createRunningRun(task, opts, new Date());
    return await failRun(
      run.id,
      task,
      'graph_disabled',
      startedAt,
      undefined,
      opts.triggerType,
    );
  }
  return await executeGraphRun({
    graph,
    task,
    inputs: opts.inputs ?? {},
    triggerType: opts.triggerType,
    attempt: opts.attempt,
    abort: opts.abort,
    workspace,
    disabledTools: opts.disabledTools,
    replayAt: opts.replayAt,
  });
}

async function createSession(task: AutomationTaskRow): Promise<number> {
  const session = await graphExecutorRuntime().db.sessionRecord.create({
    data: {
      workspaceId: task.workspaceId,
      currentModelId: task.modelId,
      title: task.name,
      mode: 'agent',
      // 项目任务会话归属项目（子系统 E）；全局任务显式 null
      projectId: task.projectId ?? null,
      // 归属用户（listAll 按 userId 过滤，漏写则运行历史「查看会话」
      // 跳转找不到会话落空态）
      userId: task.userId ?? null,
      automationTaskId: task.id,
    },
  });
  return session.id;
}

interface StreamContext {
  runId: number;
  sessionId: number;
  startedAt: number;
  providerType: string;
  baseUrl: string;
  apiKey: string | null;
  extraHeaders: string | null;
  modelSdkId: string;
  /** 生效上下文窗口（四层链，executeTask 算定）——baseline 预算输入
   * （server Provider 表无 contextWindow 列，provider 层恒 null） */
  contextWindow: number;
  workspacePath?: string;
  workspaceId: number;
  /** 项目指令（trim 后非空；子系统 E），作 buildSystemPrompt base */
  projectPrompt?: string;
}

async function streamAndRecord(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
  ctx: StreamContext,
): Promise<'success' | 'failed'> {
  // 引用解析(spec §2)：失败短路 failRun；成功取注入文本与聚焦技能清单
  // ——技能目录与 chat/graph 节点同源（executor-runtime skillsDir，
  // graph.module 注入 config dataRoot 派生；defaultResolveDeps 的缺省
  // 只认 env，config.yml 调 dataRoot 时 prompt 任务技能引用与 chat
  // 加载面分裂）
  const resolution = await resolveAttachments(
    task.prompt,
    ctx.workspacePath,
    new Date(),
    {
      ...defaultResolveDeps,
      skillsRootDir: graphExecutorRuntime().skillsDir,
    },
  );
  if ('error' in resolution) {
    return await failRun(
      ctx.runId,
      task,
      resolution.error,
      ctx.startedAt,
      ctx.sessionId,
      opts.triggerType,
      opts.replayAt,
    );
  }
  const userText = resolution.injected;
  await graphExecutorRuntime().db.messageRecord.create({
    data: {
      sessionId: ctx.sessionId,
      role: 'user',
      blocks: serializeBlocks([{ type: 'text', text: userText }]),
    },
  });
  const skills = resolution.skills;
  // C4 tools 路由（B2 批 Task 3 谓词，卫生批 T1 mirror desktop B2 T6 第五面
  // gate）：catalog 显式 tools === false → 零注入（collectTools 短路空集——
  // 模型收不到 tools，纯聊天跑）+ Logger.warn 一次/task run（streamAndRecord
  // 每次 run 恰执行一次，形态对齐 T3 各面）；undefined（已收录未声明）/
  // 未收录零拦截零变化——谓词单源 @tianshu/core modelSupportsTools
  const supportsTools = modelSupportsTools(ctx.modelSdkId);
  if (!supportsTools) {
    logger.warn(
      `模型 ${ctx.modelSdkId} 目录声明不支持工具调用（catalog tools: false），本轮不注入工具组——按纯聊天执行（B2 C4 tools 路由）`,
    );
  }
  // B4 批 Task 2 接线前挂（automation parity 批 Task 2，chat-runner
  // streamAndPersist 同款装配形态）：system/tools/history 三件单次装配双
  // 消费——同时喂 requestBaselineTokens 与 runChatStream（基线与实际
  // payload 同源同值）
  const system = buildSystemPrompt(ctx.projectPrompt, skills);
  const history = [
    {
      role: 'user' as const,
      blocks: serializeBlocks([{ type: 'text', text: userText }]),
    },
  ];
  const toolDefs = supportsTools
    ? await collectTools(ctx.workspacePath, skills, opts.disabledTools)
    : [];
  // B4 批 Task 5（I-2 路由）：calibration 只影响 keptMessages 截断选择
  //（与 runChatStream calibrationModel 同值——比率影响「留哪些」，baseline
  // 求和恒原始口径，EMA 配对契约不变）
  const calibrationModel = {
    providerType: ctx.providerType,
    modelName: ctx.modelSdkId,
  };
  // B4 批 Task 2（automation parity 批 Task 2，chat-runner :1156-1173 已审
  // 形态 mirror）：发送前对同一 payload 的原始基线计数（未乘校准比率——
  // 回灌已校准数会令 EMA 自指收敛到 1，token-count.recordUsageSample
  // 契约 baseline 侧）。anthropic 族瘦身豁免同口径（cacheControl 在座时
  // 引擎实际回喂跳过旧轮工具输出瘦身，baseline 与 payload 不错位）；
  // maxTokens 缺省不传（automation 无此配置面——chat 面 merged.maxTokens
  // 为 assistant 层合并产物，本面 params 只消费 temperature，core 按兜底
  // 预留计）
  const { baseline: calibrationBaseline } = requestBaselineTokens({
    system,
    toolDefinitions: toolDefs,
    history,
    contextWindow: ctx.contextWindow,
    skipForCache: ctx.providerType === 'anthropic',
    calibration: calibrationModel,
  });
  const result = await runChatStream({
    // T3-3 换栈：模型构造收口 createChatModel（采样参数随构造注入）
    model: createChatModel(
      {
        type: ctx.providerType,
        baseUrl: ctx.baseUrl,
        apiKey: ctx.apiKey ?? undefined,
        extraHeaders: ctx.extraHeaders,
      },
      ctx.modelSdkId,
      { temperature: task.temperature ?? undefined },
    ),
    system,
    history,
    params: { temperature: task.temperature ?? undefined },
    // Anthropic 前缀缓存断点（B4 批 Task 4 mirror 补装，卫生批 T1——
    // chat-runner 装配面同形态同位置，严格 provider.type 门控——
    // openai-compatible 网关跑 claude 不标）：system 尾块覆盖 tools+system
    // + conversation 最后 user turn 断点 + 旧轮工具输出瘦身豁免（core 侧
    // isAnthropicFamily 引擎二次门控）。非 anthropic 族不传——cacheControl
    // 缺席 = 现状逐字节等价
    ...(ctx.providerType === 'anthropic'
      ? { cacheControl: { kind: 'anthropic' } as const }
      : {}),
    abortSignal: opts.abort,
    // 校准模型引用（B4 批 Task 5 I-2 路由，卫生批 T1——chat-runner 装配面
    // 同形态）：截断预算/预留计数乘该族 EMA 比率（3 样本前恒 1 = 现状；
    // 同输入同截断不被破坏），缺席 = 原始基线口径——本面恒传族引用
    calibrationModel,
    toolDefinitions: toolDefs,
    agent: {
      sessionId: ctx.sessionId,
      workspacePath: ctx.workspacePath,
      // create_schedule 落库依据（任务行自带：链式创建场景）
      userId: task.userId ?? undefined,
      workspaceId: task.workspaceId,
      modelId: task.modelId,
      // 权限按任务持久化 accessMode 分流(spec §2.3)，不再无条件放行；
      // F3：toolPermission 查表（工作空间级 remembered 免审——chat 链
      // 审批记忆批同款；default 任务命中记忆即跳审批，full 语义不变）。
      // 参数级审批批（批7 security P1-3）：查表/匹配/lastUsedAt 回写单源
      // isRememberedPermission（pattern 行参数级匹配，无 pattern 行旧全等语义）
      ...resolveAutomationPermissions(
        task.accessMode === 'full' ? 'full' : 'default',
        (toolName: string, input?: unknown) =>
          isRememberedPermission(
            graphExecutorRuntime().db,
            task.workspaceId,
            toolName,
            input,
          ),
      ),
      // 监控埋点（MO 批；mirror 同位）：终态工具事件 fire-and-forget
      toolStats: (e) =>
        void recordToolCall(graphExecutorRuntime().db, {
          ...e,
          scene: 'automation',
          userId: task.userId ?? undefined,
          sessionId: ctx.sessionId,
        }),
      // 命令判定门(SP2)：与 chat 共享模块单例；无人值守 ask 强拒不挂审批
      decideCommand: commandGate,
      // 文件判定门(SP3)：同命令门共享模块单例；无人值守 block 强拒不挂审批
      decideFileAccess: fileGate,
      // 改造点 8：SP4 数据安全 → server config 值面；unattended 强拒语义
      // 折进 autoDenyApprovals（无应答方不挂起）与 allowDangerousTools
      // （config 门，spec §6 联动——false 时 bash 整体拒绝）
      allowDangerousTools: opts.safety?.allowDangerousTools ?? false,
      deleteProtection: opts.safety?.deleteProtection ?? true,
      trashRoot: opts.safety?.trashRoot,
      autoDenyApprovals: true,
    },
  });
  // 定点豁免（GA-T3 graph.repository 同况）：@tianshu file: 包经 symlink 双
  // 路径解析出两份名义 MessageBlock 身份，tsc 判等而 typed-lint 误报

  const usage = extractUsage(result.blocks);
  if (usage) {
    // B4 批 Task 5（T2 预埋补全，automation parity 批 Task 2，chat-runner
    // :1284-1300 已审形态 mirror）：usage 回读校准样本——baseline =
    // requestBaselineTokens 的原始计数；actual = **uncached 总和口径**，
    // 取值经 usagePairingInput 首步配对（首步=与 baseline 同 payload 的
    // 请求；工具循环多轮时回合累计会把比率抬高 N 倍，usage 块 firstRun*
    // Tokens 字段在场取首步三值、缺席回退总量三值——单轮语义等价零变化，
    // token-count.recordUsageSample 契约）；错误轮 usage 块缺席自然不进
    // （chat 面同款），automation 无 fallback 故无 fallbackUsed 排除面
    const pairingInput = usagePairingInput(result.blocks);
    if (pairingInput !== null) {
      recordUsageSample(
        modelFamilyKey(ctx.providerType, ctx.modelSdkId),
        calibrationBaseline,
        pairingInput,
      );
      // 即写（校准持久化批 Task 3 mirror）：EMA 状态族行 upsert，重启回灌存续
      //（fire-and-forget 自吞错，失败不影响采样主链路）
      saveCalibrationState(
        graphExecutorRuntime().db,
        ctx.providerType,
        ctx.modelSdkId,
      );
    }
    // 监控埋点（MO 批；mirror 同位）：automation prompt 任务落库时提取
    // （recordLlmCall 自吞错）。B4 批 Task 5：缓存计量两列透传
    void recordLlmCall(graphExecutorRuntime().db, {
      userId: task.userId ?? undefined,
      scene: 'automation',
      modelId: task.modelId,
      sessionId: ctx.sessionId,
      inputTokens: usage.promptTokens,
      outputTokens: usage.completionTokens,
      // 缓存计量两列（B4 批 Task 5，chat-runner :1299 同款——可选字段
      // 缺席不落 null）
      cacheReadTokens: usage.cacheReadTokens,
      cacheCreationTokens: usage.cacheCreationTokens,
      durationMs: Date.now() - ctx.startedAt,
    });
  }
  await graphExecutorRuntime().db.messageRecord.create({
    data: {
      sessionId: ctx.sessionId,
      role: 'assistant',
      blocks: serializeBlocks(result.blocks),
      modelId: task.modelId,
      error: result.errorMessage,
      durationMs: Date.now() - ctx.startedAt,
    },
  });
  const success = !result.errorCode;
  await graphExecutorRuntime().db.automationRun.update({
    where: { id: ctx.runId },
    data: {
      status: success ? 'success' : 'failed',
      // 终态 run 关联 session(spec §4 步骤7)：§5 运行记录点击跳回聊天的依据
      sessionId: ctx.sessionId,
      durationMs: Date.now() - ctx.startedAt,
      promptTokens: usage?.promptTokens,
      completionTokens: usage?.completionTokens,
      error: result.errorMessage
        ? `${result.errorCode}: ${result.errorMessage}`.slice(0, 500)
        : null,
      finishedAt: new Date(),
    },
  });
  await advanceTask(
    task,
    new Date(),
    success ? 'success' : 'failed',
    opts.triggerType,
    opts.replayAt,
  );
  return success ? 'success' : 'failed';
}

/** 失败收尾：run failed + 可选 task 标异常（系统错误码） */
async function failRun(
  runId: number,
  task: AutomationTaskRow,
  errorCode: string,
  startedAt: number,
  sessionId: number | undefined,
  triggerType: ExecuteTaskOptions['triggerType'],
  replayAt?: Date,
): Promise<'failed'> {
  await graphExecutorRuntime().db.automationRun.update({
    where: { id: runId },
    data: {
      status: 'failed',
      error: errorCode,
      durationMs: Date.now() - startedAt,
      sessionId: sessionId ?? null,
      finishedAt: new Date(),
    },
  });
  if (
    errorCode === 'workspace_missing' ||
    errorCode === 'model_missing' ||
    errorCode === 'graph_missing'
  ) {
    await graphExecutorRuntime().db.automationTask.update({
      where: { id: task.id },
      data: { status: 'error', enabled: false, statusNote: errorCode },
    });
  } else {
    // 非系统失败：once 不置 expired（留 status=active 待重试扫描，见
    // advanceTask 注释——居 executor 副本尾段）
    await advanceTask(task, new Date(), 'failed', triggerType, replayAt);
  }
  return 'failed';
}

/** uitestResultJson 聚合序列化（镜像桌面 64KB 截断——graphTrace 同款上限） */
const UITEST_RESULT_JSON_LIMIT = 64 * 1024;
function uitestResultJsonOf(items: UitestResultItem[]): string {
  return JSON.stringify(items).slice(0, UITEST_RESULT_JSON_LIMIT);
}

/** uitest 批并发度缺省（工程版批 6 EN14：clamp 1..4 缺省 2——与桌面
 *  automation-runner 同键名同值域，双端同构行） */
export const DEFAULT_UITEST_BATCH_CONCURRENCY = 2;

/** option value → 批并发度（工程版批 6 EN14）：照 automation-retention
 *  parseRunRetention「逐字段 clamp 回退」先例——JSON number 文本 clamp
 *  1..4；非 JSON/非数/缺席整体回缺省 2（批执行不被配置面拖垮）。 */
export function parseUitestBatchConcurrency(
  raw: string | null | undefined,
): number {
  if (!raw) {
    return DEFAULT_UITEST_BATCH_CONCURRENCY;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'number' && Number.isFinite(parsed)) {
      return Math.max(1, Math.min(Math.floor(parsed), 4));
    }
    return DEFAULT_UITEST_BATCH_CONCURRENCY;
  } catch {
    return DEFAULT_UITEST_BATCH_CONCURRENCY;
  }
}

/**
 * uitest 任务执行（四期三线 spec 2026-11-29，R87——语义镜像桌面
 * executeUitestTask，真实依赖改走 uitest 批运行时安装面）：解析目标快照
 * → runUitestBatch 工作池批（loadCase=中心用例 404 归 null、replay=执行器
 * runOnce schedule 语义并挂 automationRunId、audit=成员审计）；批并发度经
 * option 注入（工程版批 6 EN14——type='app' + name=uitestBatchConcurrency，
 * clamp 1..4 缺省 2，读取失败回缺省不拖垮批）→
 * automationRun 落库（uitestResultJson 聚合截 64KB；sessionId 恒 null
 * 无会话，零 LLM）→ 全缺硬停（照 graph_missing 先例：任务 error+
 * enabled=false，不推进调度——确定性缺陷重试无益防轰炸）+ uitestHardStop
 * 审计（audit-only action 不进活动流——TEAM_ACTIVITY_ACTIONS 白名单仅
 * 五通道 action）。run 行由本路径自建自收（batch 纯函数不触库），返回照
 * executeGraphTask 约定 "success"|"failed"；批前异常（target 解析失败/
 * 运行时未安装等）走批整体异常路径收尾（uitest_batch_error，照常规失败
 * 推进调度留给重试扫描）。
 */
export async function executeUitestTask(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
  startedAt: number,
): Promise<'success' | 'failed'> {
  const runId = (await createRunningRun(task, opts, new Date())).id;
  const memberId = task.createdByMemberId ?? '';
  let items: UitestResultItem[] = [];
  let outcome: UitestBatchOutcome = {
    status: 'failed',
    error: 'uitest_batch_error',
    hardStop: false,
  };
  try {
    // EN14 批 6：全局批并发度（option 行 type='app' + name=
    // uitestBatchConcurrency，value 为 JSON number 文本——与桌面同键名同
    // 值域；读面照 automation-retention maybeTrimAutomationRuns 的
    // findFirst 形）。读取失败回缺省不拖垮批（桌面同款 try 兜底）；执行面
    // R97 串行注记见 uitest-batch.ts——option 读取与传参照落，不改执行锁
    let batchConcurrency = DEFAULT_UITEST_BATCH_CONCURRENCY;
    try {
      const option = await graphExecutorRuntime().db.option.findFirst({
        where: { type: 'app', name: 'uitestBatchConcurrency' },
      });
      batchConcurrency = parseUitestBatchConcurrency(option?.value);
    } catch (cause) {
      logger.warn('uitest 批并发 option 读取失败，回缺省', cause);
    }
    const target = parseUitestTarget(task.uitestTargetJson);
    const batch = await runUitestBatch(
      {
        loadCase: (id) => uitestBatchRuntime().loadCase(id),
        replay: (member, caseId, replayOpts) =>
          uitestBatchRuntime().replay(member, caseId, replayOpts),
      },
      {
        triggeredByMemberId: memberId,
        automationRunId: runId,
        target,
        concurrency: batchConcurrency,
      },
    );
    items = batch.items;
    outcome = batch.outcome;
  } catch (cause) {
    logger.error(`uitest 批执行异常 ${task.id} ${String(cause)}`);
  }
  await graphExecutorRuntime().db.automationRun.update({
    where: { id: runId },
    data: {
      status: outcome.status,
      uitestResultJson: uitestResultJsonOf(items),
      durationMs: Date.now() - startedAt,
      error: outcome.error ?? null,
      finishedAt: new Date(),
    },
  });
  if (outcome.hardStop) {
    await graphExecutorRuntime().db.automationTask.update({
      where: { id: task.id },
      data: {
        status: 'error',
        enabled: false,
        statusNote: 'case_missing_all',
      },
    });
    // 批 error+审计（spec §5「全缺 → 批 error + 审计，不空跑」）：best-
    // effort 落行（调度上下文无客户端——失败吞错记 warn，MemberGuard
    // fail-open 同款）
    await uitestBatchRuntime()
      .audit(
        memberId,
        'uitestHardStop',
        `taskId=${task.id};error=case_missing_all`,
      )
      .catch((e) =>
        logger.warn(`uitest 硬停审计落行失败 ${task.id} ${String(e)}`),
      );
    return 'failed';
  }
  await advanceTask(
    task,
    new Date(),
    outcome.status,
    opts.triggerType,
    opts.replayAt,
  );
  return outcome.status;
}
