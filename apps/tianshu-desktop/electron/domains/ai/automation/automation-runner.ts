/**
 * 自动化任务执行器(spec §4):targetKind=graph 分流 executeGraphRun(图
 * 编排,spec §4);targetKind=uitest 分流 executeUitestTask(定时回归,uitest
 * 二期 spec §3——零 LLM 批重放);prompt 任务:建 session → 引用解析注入(spec §2,文件/技能
 * 内容前缀 + 技能聚焦 + 变量替换)→ 静默 runChatStream(权限按任务
 * accessMode 分流,无人值守)→ 落 message 与 run(调度字段仅 schedule/
 * catchUp/retry 触发推进,手动测试运行不消耗调度)。不经渲染层(onChunk 不传)，产物在
 * 聊天页可回看。项目任务(子系统 E):会话归属 projectId;项目 systemPrompt
 * (trim 后非空)作为 buildSystemPrompt base 注入。
 */
import { format } from "date-fns";
import { Notification } from "electron";
import {
  effectiveContextWindow,
  isRememberedPermission,
  modelFamilyKey,
  modelSupportsTools,
  recordUsageSample,
  requestBaselineTokens,
} from "@tianshu/core";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import { saveCalibrationState, usagePairingInput } from "../calibration-store";
import { runChatStream, type ChatDataSafety } from "../chat/chat.service";
import { normalizeWorkspacePath } from "../agent/workspace-path";
import { serializeBlocks, type MessageBlock } from "../chat/blocks";
import { createChatModel } from "../orchestration/langchain-model-factory";
import { registry, filterDisabledTools } from "../agent/tool-registry";
import { EXPERT_RECOMMEND_TOOL_NAMES } from "../agent/recommend-expert-tool";
import { PLAN_TOOL_NAMES } from "../agent/plan-tools";
import type { SkillInfo } from "../agent/skill-loader";
import { buildSystemPrompt } from "../agent/skill-prompt";
import { makeReadSkillTool } from "../agent/read-skill";
import { classifyError } from "../chat/error-classify";
import { openProviderSecrets } from "../provider/provider-runtime";
import { commandGate } from "../../security/command-gate";
import { fileGate } from "../../security/file-gate";
import { computeNextRun } from "./schedule";
import { resolveAttachments } from "./resolve-attachments";
import { executeGraphRun } from "../orchestration/graph-executor";
import { recordLlmCall, recordToolCall } from "../monitor/monitor-events";
import UitestRepo from "../uitest/uitest.repo";
import { replayCase } from "../uitest/uitest-ipc";
import {
  parseUitestTarget,
  runUitestBatch,
  type UitestBatchOutcome,
  type UitestResultItem,
} from "./uitest-batch";
import type { ScheduleConfig } from "../../../../src-react/domains/ai/automation/api/schedule.schema";

export type AutomationTaskRow = NonNullable<
  Awaited<ReturnType<typeof prisma.automationTask.findFirst>>
>;

const WEEKDAY_ZH = ["一", "二", "三", "四", "五", "六", "日"];

/** 运行时变量替换(中文格式,spec §4;语言不跟随 i18n,固定格式) */
export function replaceVariables(prompt: string, now: Date): string {
  return prompt
    .replaceAll("{{date}}", format(now, "yyyy-MM-dd"))
    .replaceAll(
      "{{weekday}}",
      WEEKDAY_ZH[(now.getDay() === 0 ? 7 : now.getDay()) - 1],
    )
    .replaceAll("{{time}}", format(now, "HH:mm"));
}

/** assistant blocks 的 usage 块 → run 记录 token 数（B4 批 Task 5：缓存
 *  计量字段透传——可选，旧块/非缓存族缺席 undefined 不产生键；automation
 *  parity 批 Task 1 成对同构，server 副本随行） */
export function extractUsage(blocks: MessageBlock[]):
  | {
      promptTokens: number;
      completionTokens: number;
      cacheReadTokens?: number;
      cacheCreationTokens?: number;
    }
  | undefined {
  const usage = blocks.find((b) => b.type === "usage");
  return usage && usage.type === "usage"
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

/** 工具集组装(对齐 chat.service collectToolDefinitions:read_skill 常驻)。
 * 第三参(SP6 裁定 2):注入层禁用=对模型不存在;闭包实时读配置,缺省不滤
 * (行为与接入前一致) */
export async function collectTools(
  workspacePath: string | undefined,
  skills: SkillInfo[],
  disabled: () => string[] = () => [],
) {
  // plan_* 仅项目会话可用(依赖 ctx.projectId);定时任务 agent 不带 projectId,
  // 带上只会得到「未关联项目」拒绝——剔除,避免污染模型的工具列表
  // 专家推荐两跳组同剔(2026-11-01 目录出 system 批):无人值守语境无
  // 推荐卡消费方(渲染层在聊天会话 UI),目录不进自动化 payload
  // uitest_* 同剔(T9,R8):会话门禁工具(ctx.sessionId 强依赖),无人值守
  // 语境统一 fail——本函数被 graph-executor 复用,单点剔除即覆盖
  // automation+graph 两链
  const registered = registry.getDefinitions().filter(
    (def) =>
      !def.name.startsWith("plan_") &&
      !def.name.startsWith("uitest_") &&
      !EXPERT_RECOMMEND_TOOL_NAMES.has(def.name) &&
      // 2026-10-29 改名批遗留：plan 组现名 todo_*（PLAN_TOOL_NAMES
      // 显式名集，chat-toolset 同源）——plan_ 前缀过滤失效后未剔即进
      // 无人值守模型上下文（项目专属工具在无 projectId 语境只会拒绝）
      !PLAN_TOOL_NAMES.includes(def.name),
  );
  const injected = workspacePath
    ? registered
    : registered.filter(
        (def) =>
          def.name.startsWith("mcp__") ||
          def.name === "bash" ||
          def.name === "create_skill",
      );
  return filterDisabledTools(
    [makeReadSkillTool(skills), ...injected],
    disabled(),
  );
}

/** 编排 LLM 节点工具白名单候选清单（graph.repo `orchestration:toolCandidates`
 * 通道消费）：与图运行「工作空间在座」注入分支同源——collectTools 以探针
 * 真值路径走全量注册表分支（探针路径不参与任何执行），剔除面（plan_ 与
 * uitest_ 前缀、专家推荐组）与运行期完全一致；skills 传 []（read_skill
 * 仍在座）。返回轻量三列，渲染层勾选清单只展示 name/description/kind */
export async function listToolCandidates(): Promise<
  Array<{ name: string; description: string; kind: "read" | "write" }>
> {
  const defs = await collectTools("candidates-probe", [], () => []);
  return defs.map((def) => ({
    name: def.name,
    description: def.description,
    kind: def.kind,
  }));
}

export interface AutomationPermissions {
  fullAccess: () => boolean;
  isToolAllowed: (toolName: string, input?: unknown) => Promise<boolean>;
  requestApproval: () => Promise<boolean>;
}

/** 审批记忆查表闭包（chat 链同款，审查批 F3 收口）：workspaceId 缺席
 *  恒 false；命中 toolPermission 行（工作空间已记忆）返回 true。
 *  参数级审批批（security P1-3）：input 透传 @tianshu/core
 *  isRememberedPermission 单源（pattern 行参数级匹配 + lastUsedAt
 *  fire-and-forget 回写，无 pattern 行旧全等语义） */
export function rememberedToolOf(
  workspaceId: number | null | undefined,
): (toolName: string, input?: unknown) => Promise<boolean> {
  return (toolName, input) =>
    isRememberedPermission(prisma, workspaceId, toolName, input);
}

/** 无人值守权限分流:full=完全访问+审批放行(原行为);default=只读执行,
 * 写类审批被拒但任务继续(agent 收到拒绝反馈),与会话 default 语义对齐。
 * isToolAllowed 必须随 full 变 false:chat.service 写门禁对 isToolAllowed=true
 * 的工具直接放行(门禁短路),requestApproval 永不触达。
 * rememberedTool（2026-11-01 审查批，F3 半边收口）：default 档命中
 * 「工作空间已记忆工具」直执行——chat 链同语义（chat.service agent 装配），
 * 此前图/自动化链一律拒；缺省不查（原行为，测试注入面） */
export function resolveAutomationPermissions(
  accessMode: "default" | "full",
  rememberedTool?: (toolName: string, input?: unknown) => Promise<boolean>,
): AutomationPermissions {
  const full = accessMode === "full";
  return {
    fullAccess: () => full,
    isToolAllowed: async (toolName, input) =>
      full || (await rememberedTool?.(toolName, input)) === true,
    requestApproval: async () => full,
  };
}

export interface ExecuteTaskOptions {
  triggerType: "schedule" | "catchUp" | "retry" | "manual" | "event";
  attempt: number;
  abort: AbortSignal;
  /** 数据安全装配（SP4 裁定）：可选透传；缺省回落 setAutomationDataSafety
   *  的模块级注入（2026-11-01 审查批⑧：scheduler/repo/event-bus 三调用
   *  点此前均不传——安全中心删除保护/批量阈值对自动化不生效；两处都
   *  缺省即原行为 undefined，unattended 流强拒兜底不变） */
  dataSafety?: ChatDataSafety;
  /** 工具禁用清单（SP6 裁定 2）：可选透传闭包（Application 注入实时读
   * 安全配置），缺省不滤——注入层过滤，禁用=对模型不存在 */
  disabledTools?: () => string[];
  /** graph 任务输入变量（spec §4）：事件触发={outcome}，定时/手动=空对象；
   * prompt 任务不消费 */
  inputs?: Record<string, string>;
  /** 调度相位重放基点（批3A 错过补跑）：advanceTask 按「仿佛在 replayAt
   * 跑过」推进 lastRunAt/nextRunAt——多轮错过窗口按触发点依次补
   * (catchUpLimit)；缺省按 now 常规推进 */
  replayAt?: Date;
}

/** 模块级数据安全闭包（Application 启动注入；先例 event-bus
 *  setEventBusDisabledTools——三触发路径安全口径一致） */
let automationDataSafety: ChatDataSafety | undefined;

export function setAutomationDataSafety(dataSafety?: ChatDataSafety): void {
  automationDataSafety = dataSafety;
}

/** running 状态 run 行（按需建：graph 任务 run 由 executor 落库带
 * graphId/graphTrace，此处不重复建行——防同次执行出现两条 run 记录） */
async function createRunningRun(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
  now: Date,
): Promise<{ id: number }> {
  return prisma.automationRun.create({
    data: {
      taskId: task.id,
      workspaceId: task.workspaceId,
      attempt: opts.attempt,
      triggerType: opts.triggerType,
      status: "running",
      startedAt: now,
    },
  });
}

/**
 * 单次执行(所有异常吞掉落库,绝不向调度器抛出)。
 * targetKind=graph 分流(spec §4)：workspace 校验后交 executeGraphRun，
 * 模型校验由 executor 按入口节点自查。
 * 返回值仅用于测试断言:最终 run.status（interrupted（A1 批 Task 4）=
 * approve 挂起等待人工决议——非终态，链式事件发布面跳过）。
 */
export async function executeTask(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
): Promise<"success" | "failed" | "interrupted"> {
  const now = new Date();
  const startedAt = Date.now();
  let runId: number | undefined;
  let sessionId: number | undefined;
  try {
    const workspace = await prisma.workspace.findUnique({
      where: { id: task.workspaceId },
    });
    if (!workspace) {
      runId = (await createRunningRun(task, opts, now)).id;
      return await failRun(
        runId,
        task,
        "workspace_missing",
        startedAt,
        sessionId,
        opts.triggerType,
      );
    }
    if (task.targetKind === "graph") {
      return await executeGraphTask(task, opts, workspace, startedAt);
    }
    if (task.targetKind === "uitest") {
      return await executeUitestTask(task, opts, startedAt);
    }
    const modelRow = await prisma.model.findUnique({
      where: { id: task.modelId },
    });
    const providerRow = modelRow
      ? await prisma.provider.findUnique({
          where: { id: modelRow.providerId },
        })
      : null;
    if (!modelRow || !providerRow) {
      runId = (await createRunningRun(task, opts, now)).id;
      return await failRun(
        runId,
        task,
        "model_missing",
        startedAt,
        sessionId,
        opts.triggerType,
      );
    }
    /** 项目任务：读项目指令注入 system prompt（子系统 E） */
    const projectRow = task.projectId
      ? await prisma.project.findUnique({
          where: { id: task.projectId },
          select: { systemPrompt: true },
        })
      : null;
    const projectPrompt = projectRow?.systemPrompt?.trim() || undefined;
    runId = (await createRunningRun(task, opts, now)).id;
    sessionId = await createSession(task);
    // 凭证列解密（批1A 收口）：密文行解密后再喂 createChatModel
    const providerSecrets = await openProviderSecrets(providerRow);
    // 上下文窗口（chat 面 effectiveContextWindow 同款四层链——model 行 >
    // 内置目录 > provider 级 > 全局兜底；baseline 预算输入，automation
    // 单轮几乎不触发截断）
    const contextWindow = effectiveContextWindow(
      modelRow.modelId,
      modelRow.contextWindow,
      providerRow.contextWindow,
    );
    return await streamAndRecord(task, opts, {
      runId,
      sessionId,
      startedAt,
      providerType: providerRow.type,
      baseUrl: providerRow.baseUrl,
      apiKey: providerSecrets.apiKey ?? null,
      extraHeaders: providerSecrets.extraHeaders ?? null,
      modelSdkId: modelRow.modelId,
      contextWindow,
      workspacePath: workspace.directoryPath?.trim()
        ? normalizeWorkspacePath(workspace.directoryPath)
        : undefined,
      workspaceId: workspace.id,
      projectPrompt,
    });
  } catch (e) {
    Log.error("自动化任务执行异常", task.id, e);
    // run 行未建(建行前异常)时补建，失败必留痕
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

/** graph 任务分流(spec §4)：校验图存在与启用——缺失=运行前图被删，置
 * task error/graph_missing(对齐 workspace_missing 先例，重试无益)；禁用=
 * 用户主动停用，run failed(graph_disabled)但不置 task error（重新启用
 * 图后调度自然恢复）；模型由 executor 按入口节点自查。run 行由 executor
 * 落库(带 graphId/graphTrace) */
async function executeGraphTask(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
  workspace: { id: number; directoryPath: string | null },
  startedAt: number,
): Promise<"success" | "failed" | "interrupted"> {
  const graph = task.graphId
    ? await prisma.graphDefinition.findUnique({ where: { id: task.graphId } })
    : null;
  if (!graph) {
    const run = await createRunningRun(task, opts, new Date());
    return await failRun(
      run.id,
      task,
      "graph_missing",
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
      "graph_disabled",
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

/** 桌面通知注入面（spec §7：测试 mock 不真弹；setAutomationDataSafety
 * 模块级注入先例）。缺省 Electron Notification（构造/show 抛错吞掉——
 * 通知尽力而为，绝不炸执行链） */
function defaultUitestNotify(title: string, body: string): void {
  try {
    new Notification({ title, body }).show();
  } catch {
    // 无窗口环境/构造失败：静默（通知尽力而为）
  }
}

let uitestNotify: (title: string, body: string) => void = defaultUitestNotify;

export function setUitestNotify(
  fn: (title: string, body: string) => void,
): void {
  uitestNotify = fn;
}

/** 测试复位（模块级注入跨用例泄漏防护；master-key
 * resetMasterKeyCacheForTest 先例） */
export function resetUitestNotifyForTest(): void {
  uitestNotify = defaultUitestNotify;
}

/** uitestResultJson 聚合列 64KB 截断（照 graphJsonSnapshot 的 clipNodeIo
 * 先例：UTF-16 码元裸 slice——超限宁可截尾不炸 run） */
const UITEST_RESULT_JSON_LIMIT = 64 * 1024;

function uitestResultJsonOf(items: UitestResultItem[]): string {
  return JSON.stringify(items).slice(0, UITEST_RESULT_JSON_LIMIT);
}

/** uitest 任务执行（uitest 二期 spec §3）：解析目标快照 → runUitestBatch
 * 顺序批（批语义纯函数在 uitest-batch.ts，此处接线真实依赖：UitestRepo
 * getCase 归属过滤 + replayCase schedule 触发/observe 透传——R22 heal 联动
 * 依据）；批并发度经 option 注入（工程版批 6 EN14——type="app" +
 * name=uitestBatchConcurrency，clamp 1..4 缺省 2，读取失败回缺省不拖垮批）
 * → automationRun 落库（uitestResultJson 聚合截 64KB；sessionId 恒
 * null 无会话）→ 通知（task.enabled 且 notifyBody 非空；notifyBody 只因
 * failed/error/case_missing 产生）→ 全缺硬停（照 graph_missing 先例：任务
 * error+enabled=false，不通知不推进调度——确定性缺陷重试无益，防轰炸）。
 * run 行由本路径自建自收（batch 纯函数不触库），返回照 executeGraphTask
 * 约定 "success"|"failed"；批前异常（target 解析失败等）走批整体异常
 * 路径收尾（uitest_batch_error，照常规失败推进调度留给重试扫描）。 */
async function executeUitestTask(
  task: AutomationTaskRow,
  opts: ExecuteTaskOptions,
  startedAt: number,
): Promise<"success" | "failed"> {
  const run = await createRunningRun(task, opts, new Date());
  const runId = run.id;
  let items: UitestResultItem[] = [];
  let outcome: UitestBatchOutcome = {
    status: "failed",
    error: "uitest_batch_error",
    hardStop: false,
    notifyBody: null,
  };
  try {
    // EN14 批 6：全局批并发度（option 行 type="app" + name=
    // uitestBatchConcurrency，value 为 JSON number 文本，clamp 1..4 缺省 2
    // ——共享单例 Chromium 多 ephemeral context（D-f），clamp 为保守上限；
    // observe 单路语义由纯函数内钳制兜底，裁定 3/4）
    let batchConcurrency = 2;
    try {
      const opt = await prisma.option.findFirst({
        where: { type: "app", name: "uitestBatchConcurrency" },
      });
      if (opt?.value) {
        const n = JSON.parse(opt.value);
        if (typeof n === "number" && Number.isFinite(n)) {
          batchConcurrency = Math.max(1, Math.min(Math.floor(n), 4));
        }
      }
    } catch {
      // option 读取失败回缺省 2（批执行不被配置面拖垮）
    }
    const target = parseUitestTarget(task.uitestTargetJson);
    const batch = await runUitestBatch(
      {
        loadCase: (id) => UitestRepo.getCase(id, task.userId ?? 0),
        // AJ15 裁定 7（批 2，spec 2026-12-31-uitest-llm-judgment）：automation
        // 定时批显式关视觉复核——无人值守不消耗模型额度（aiReview 在
        // replayCase 收口派发点前置短路）
        replay: (userId, caseId, replayOpts) =>
          replayCase(userId, caseId, { ...replayOpts, aiReview: false }),
      },
      { userId: task.userId ?? 0, target, concurrency: batchConcurrency },
    );
    items = batch.items;
    outcome = batch.outcome;
  } catch (cause) {
    Log.error("uitest 批执行异常", task.id, cause);
  }
  await prisma.automationRun.update({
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
    await prisma.automationTask.update({
      where: { id: task.id },
      data: { status: "error", enabled: false, statusNote: "case_missing_all" },
    });
    return "failed";
  }
  if (outcome.notifyBody && task.enabled) {
    uitestNotify(task.name, outcome.notifyBody);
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

async function createSession(task: AutomationTaskRow): Promise<number> {
  const session = await prisma.session.create({
    data: {
      workspaceId: task.workspaceId,
      automationTaskId: task.id,
      currentModelId: task.modelId,
      title: task.name,
      mode: "agent",
      // 项目任务会话归属项目（子系统 E）；全局任务显式 null
      projectId: task.projectId ?? null,
      // 归属用户（listAll 按 userId 过滤，漏写则运行历史「查看会话」
      // 跳转找不到会话落空态）
      userId: task.userId ?? null,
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
  /** 生效上下文窗口（四层链，executeTask 算定）——baseline 预算输入 */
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
): Promise<"success" | "failed"> {
  // 引用解析(spec §2):失败短路 failRun;成功取注入文本与聚焦技能清单
  const resolution = await resolveAttachments(
    task.prompt,
    ctx.workspacePath,
    new Date(),
  );
  if ("error" in resolution) {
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
  await prisma.message.create({
    data: {
      sessionId: ctx.sessionId,
      role: "user",
      blocks: serializeBlocks([{ type: "text", text: userText }]),
    },
  });
  const skills = resolution.skills;
  // C4 tools 路由（B2 批 Task 3 谓词，T3 review ⚠️-1 裁定并入 B2 批
  // Task 6 落第五面）：catalog 显式 tools === false → 零注入（collectTools
  // 短路空集——模型收不到 tools，纯聊天跑）+ Log.warn 一次/task run
  // （streamAndRecord 每次 run 恰执行一次，形态对齐 T3 各面）；undefined
  // （已收录未声明）/未收录零拦截零变化——谓词单源 @tianshu/core
  // modelSupportsTools（本文件直接 model.invoke 型装配入口在座）
  const supportsTools = modelSupportsTools(ctx.modelSdkId);
  if (!supportsTools) {
    Log.warn(
      `模型 ${ctx.modelSdkId} 目录声明不支持工具调用（catalog tools: false），本轮不注入工具组——按纯聊天执行（B2 C4 tools 路由）`,
    );
  }
  // B4 批 Task 2 接线前挂（automation parity 批 Task 1，chat.service send
  // 同款装配形态）：system/tools/history 三件单次装配双消费——同时喂
  // requestBaselineTokens 与 runChatStream（基线与实际 payload 同源同值）
  const system = buildSystemPrompt(ctx.projectPrompt, skills);
  const history = [
    {
      role: "user" as const,
      blocks: serializeBlocks([{ type: "text", text: userText }]),
    },
  ];
  const toolDefs = supportsTools
    ? await collectTools(ctx.workspacePath, skills, opts.disabledTools)
    : [];
  // B4 批 Task 5（I-2 路由）：calibration 只影响 keptMessages 截断
  // 选择（与 runChatStream calibrationModel 同值——比率影响「留哪些」，
  // baseline 求和恒原始口径，EMA 配对契约不变）
  const calibrationModel = {
    providerType: ctx.providerType,
    modelName: ctx.modelSdkId,
  };
  // B4 批 Task 2（T2 预埋补全，automation parity 批 Task 1）：发送前对
  // 同一 payload 的原始基线计数（未乘校准比率——回灌已校准数会令 EMA
  // 自指收敛到 1，token-count.recordUsageSample 契约 baseline 侧）。
  // anthropic 族瘦身豁免同口径（B4 批 Task 4：trim 跳过按全文计，
  // baseline 与 runChatStream 实际回喂一致）；maxTokens 缺省不传
  // （automation 无此配置，core 按兜底预留计）
  const { baseline: calibrationBaseline } = requestBaselineTokens({
    system,
    toolDefinitions: toolDefs,
    history,
    contextWindow: ctx.contextWindow,
    skipForCache: ctx.providerType === "anthropic",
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
    // Anthropic 前缀缓存断点（B4 批 Task 4，严格 provider.type 门控）：
    // system 尾块覆盖 tools+system + conversation 最后 user turn 断点
    // + 旧轮工具输出瘦身豁免（core 侧 isAnthropicFamily 引擎二次门控）。
    // 非 anthropic 族不传——cacheControl 缺席 = 现状逐字节等价
    ...(ctx.providerType === "anthropic"
      ? { cacheControl: { kind: "anthropic" } as const }
      : {}),
    // B4 批 Task 5（I-2 路由）：截断预算/预留计数乘该族 EMA 比率
    //（3 样本前恒 1 = 现状；同输入同截断不变量不被破坏——比率
    // 只在响应后经 recordUsageSample 更新）
    calibrationModel,
    abortSignal: opts.abort,
    toolDefinitions: toolDefs,
    agent: {
      sessionId: ctx.sessionId,
      workspacePath: ctx.workspacePath,
      // create_schedule 落库依据（任务行自带：链式创建场景）
      userId: task.userId ?? undefined,
      workspaceId: task.workspaceId,
      modelId: task.modelId,
      // 权限按任务持久化 accessMode 分流(spec §2.3),不再无条件放行；
      // 审批记忆查表（审查批 F3 收口）：命中工作空间已记忆工具直执行
      ...resolveAutomationPermissions(
        task.accessMode === "full" ? "full" : "default",
        rememberedToolOf(task.workspaceId),
      ),
      // 命令判定门(SP2):与 chat 共享模块单例;无人值守 ask 强拒不挂审批
      decideCommand: commandGate,
      // 文件判定门(SP3):同命令门共享模块单例;无人值守 block 强拒不挂审批
      decideFileAccess: fileGate,
      // SP4 数据安全:opts 显式透传优先，缺省回落模块级注入（审查批⑧：
      // 三触发路径 scheduler/repo/event-bus 均不传 opts.dataSafety——
      // 回落使 Application 一处装配全路径生效；两处皆缺省即原行为）
      deleteProtection: (
        opts.dataSafety ?? automationDataSafety
      )?.deleteProtection(),
      bulkDeleteThreshold: (
        opts.dataSafety ?? automationDataSafety
      )?.bulkDeleteThreshold(),
      onBackupFile:
        (opts.dataSafety ?? automationDataSafety)
          ? (absPath: string, sid: number | null) =>
              (opts.dataSafety ?? automationDataSafety)!.backupFile(
                absPath,
                sid,
              )
          : undefined,
      unattended: true,
      // 监控埋点（spec §4.1 #3）：终态工具事件 → fire-and-forget 落库
      // （recordToolCall 自吞错，失败不影响主流程）
      toolStats: (e) =>
        void recordToolCall(prisma, {
          ...e,
          scene: "automation",
          userId: task.userId ?? undefined,
          sessionId: ctx.sessionId,
        }),
    },
  });
  const usage = extractUsage(result.blocks);
  if (usage) {
    // B4 批 Task 5（T2 预埋补全，automation parity 批 Task 1）+ 校准持久化
    // 批 F-2（首步配对）：usage 回读校准样本——baseline =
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
      // 即写（校准持久化批 Task 2）：EMA 状态族行 upsert，重启回灌存续
      //（fire-and-forget 自吞错，失败不影响采样主链路）
      saveCalibrationState(ctx.providerType, ctx.modelSdkId);
    }
    // 监控埋点（spec §4.1 #2）：automation prompt 任务落库时提取
    void recordLlmCall(prisma, {
      userId: task.userId ?? undefined,
      scene: "automation",
      modelId: task.modelId,
      sessionId: ctx.sessionId,
      inputTokens: usage.promptTokens,
      outputTokens: usage.completionTokens,
      // B4 批 Task 5：缓存计量两列（可选字段缺席不落）
      cacheReadTokens: usage.cacheReadTokens,
      cacheCreationTokens: usage.cacheCreationTokens,
      durationMs: Date.now() - ctx.startedAt,
    });
  }
  await prisma.message.create({
    data: {
      sessionId: ctx.sessionId,
      role: "assistant",
      blocks: serializeBlocks(result.blocks),
      modelId: task.modelId,
      error: result.errorMessage,
      durationMs: Date.now() - ctx.startedAt,
    },
  });
  const success = !result.errorCode;
  await prisma.automationRun.update({
    where: { id: ctx.runId },
    data: {
      status: success ? "success" : "failed",
      // 终态 run 关联 session(spec §4 步骤7):§5 运行记录点击跳回聊天的依据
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
    success ? "success" : "failed",
    opts.triggerType,
    opts.replayAt,
  );
  return success ? "success" : "failed";
}

/** 失败收尾:run failed + 可选 task 标异常(系统错误码) */
async function failRun(
  runId: number,
  task: AutomationTaskRow,
  errorCode: string,
  startedAt: number,
  sessionId: number | undefined,
  triggerType: ExecuteTaskOptions["triggerType"],
  replayAt?: Date,
): Promise<"failed"> {
  await prisma.automationRun.update({
    where: { id: runId },
    data: {
      status: "failed",
      error: errorCode,
      durationMs: Date.now() - startedAt,
      sessionId: sessionId ?? null,
      finishedAt: new Date(),
    },
  });
  if (
    errorCode === "workspace_missing" ||
    errorCode === "model_missing" ||
    errorCode === "graph_missing"
  ) {
    await prisma.automationTask.update({
      where: { id: task.id },
      data: { status: "error", enabled: false, statusNote: errorCode },
    });
  } else {
    // 非系统失败:once 不置 expired(留 status=active 待重试扫描,见 advanceTask 注释)
    await advanceTask(task, new Date(), "failed", triggerType, replayAt);
  }
  return "failed";
}

/**
 * lastRunAt=now;nextRunAt=computeNextRun 推进。
 * 手动/事件触发(triggerType=manual/event)不消耗调度:直接返回,once 不因此
 * expired、nextRunAt/lastRunAt 均不动——lastRunAt 若被推进,决策树
 * lastRunAt>=nextRunAt 会把未到触发点的 once 任务提前回收(事件对齐手动,
 * spec §5:不消耗定时调度)。
 * once 的 expired 只在成功路径置位:非系统失败需先走 §7 重试扫描
 * (nextRunAt=null 但 status 保持 active,重试耗尽后由调度器决策树收尾,
 * 不得首次失败即 expired——否则被 tick 的 active 过滤出局,零重试)。
 * replayAt(批3A):调度相位重放——lastRunAt/nextRunAt 以 replayAt 为基点
 * (interval 相位锚/periodic 触发点)推进,仿佛该次运行发生在错过的触发点;
 * 缺省基点=now(既有行为)。
 */
export async function advanceTask(
  task: AutomationTaskRow,
  now: Date,
  outcome: "success" | "failed",
  triggerType: ExecuteTaskOptions["triggerType"] | "event",
  replayAt?: Date,
): Promise<void> {
  if (triggerType === "manual" || triggerType === "event") {
    return;
  }
  const schedule = JSON.parse(task.scheduleJson) as ScheduleConfig;
  const phase = replayAt ?? now;
  const next = computeNextRun(schedule, phase, phase);
  await prisma.automationTask.update({
    where: { id: task.id },
    data: {
      lastRunAt: phase,
      nextRunAt: next,
      ...(schedule.mode === "periodic" &&
        schedule.kind === "once" &&
        outcome === "success" && { status: "expired" }),
    },
  });
}
