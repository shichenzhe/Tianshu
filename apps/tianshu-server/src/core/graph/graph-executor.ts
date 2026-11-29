// eslint 备案（GA-T4 先例延续）：require-await 系 mirror 原文即有的
// async 无 await 形态（断环摘取段逐行保持）与恒等 port（openProviderSecrets/
// resolveDataSource 返回即值）——形态保持优先，禁用不改运行时行为。
/* eslint-disable @typescript-eslint/require-await */
/**
 * graph-executor 薄装配层（A3 批 Task 3，2026-11-25）：执行器主体已随
 * Task 1 下沉 @tianshu/core/graph-executor 单份实现，本文件退化为宿主
 * 装配——构造 GraphExecutorPorts 委托 server 既有模块（运行时句柄经
 * ./executor-runtime 进程级 install，ports 成员晚绑定 graphExecutorRuntime()
 * 取用），模块加载即 installGraphExecutor 一次，并 re-export core 导出面
 * （与本文件装配前完全一致的函数清单）。GA-T4 九条 server 分歧全部经
 * 注入收口存活，逐条落点：
 * 1. 节点状态推送 → publishRunUpdated progress 投影（pushNodeStatus
 *    port，载荷含 runId）；run 创建/终态事件在 createRunRow/
 *    publishRunFinished port 实现内发（终态含完整 finalOutput，Task 3
 *    前置 ruling 补的 port）。
 * 2. 数据面：db（PrismaService）+ runs 仓储原语 + db.graphRunNode.upsert
 *    （createRunRow/finishRunRow 剥除 core 附加的 status/startedAt/
 *    finishedAt——repo 自落）。
 * 3. notify → 运行时 notify 钩子：缺席返回 no_channel、抛错上抛由 core
 *    catch 落 warn + send_failed（三态回执）。
 * 4. httpUrlPolicy：模块 seam（installGraphHttpUrlPolicy，chat-core.module
 *    装配 config）经 getter port 注入——core 每次 http 节点求值实时读。
 * 5. resolveDataSource：注入恒 null——server 现状静默忽略 dataSourceId
 *    （连接走节点裸配置），core 报错分支不触（Task 3 裁定）。
 * 6. 断环摘取段四符号（collectTools/resolveAutomationPermissions/
 *    rememberedToolOf 形/advanceTask）居本文件尾段并自任 port——runner
 *    调 executor、executor 不反调 runner；collectTools 白名单保留
 *    library_search（PL-3 独有分叉）。
 * 7. openProviderSecrets 恒等透传（server 库存明文，desktop 才解密）。
 * 8. buildAgentContext 的 unattended（core）→ autoDenyApprovals（server
 *    门禁面）与 onToolCall → onChunk tool-update 终态投影，在
 *    toLangChainTools port 实现内做形状转换。
 * 9. libraryItem 缺表空召回守卫保留（listLibraryFileRows）。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Logger } from '@nestjs/common';
import { GraphDefinition } from '@prisma/client';
import {
  computeNextRun,
  installGraphExecutor,
  isRememberedPermission,
  recordLlmCall,
  recordToolCall,
  type GraphExecutorPorts,
  type GraphHttpUrlPolicy,
  type ScheduleConfig,
} from '@tianshu/core';
import type { ChatStreamChunk } from '@tianshu/protocol';
import { engineOf, overriddenDbUrl } from '../../commons/database/db-url';
import { createChatModel } from '../provider/model-factory';
import { toLangChainTools } from '../tools/langchain-tool-adapter';
import { normalizeWorkspacePath } from '../tools/workspace-path';
import { commandGate } from '../security/command-gate';
import { fileGate } from '../security/file-gate';
import { loadSkills, type SkillInfo } from '../tools/skill-loader';
import { makeReadSkillTool } from '../tools/read-skill';
import { registry, filterDisabledTools } from '../tools/tool-registry';
import { signAcs3 } from './acs3-sign';
import { runDatabaseQuery, formatDbResult } from './db-client';
import {
  graphExecutorRuntime,
  type GraphRunUpdatedPayload,
} from './executor-runtime';
import { getCheckpointSaver } from './checkpoint-store';
import type { PrismaService } from '../../commons/database/prisma.service';

/** server 行类型（GA-T3 graph.repository 同款：@prisma/client 生成模型名
 * ——对 core 结构子集 GraphRow 天然可赋值，消费面类型关系零漂移） */
export type GraphRow = GraphDefinition;

/** 自动化任务行类型（server prisma client 推导；T5 runner 副本自此引） */
export type AutomationTaskRow = NonNullable<
  Awaited<ReturnType<PrismaService['automationTask']['findFirst']>>
>;

/** server 日志面（mirror commons/Log → Nest Logger 适配 core log port） */
const logger = new Logger('graph-executor');

/**
 * HTTP 节点 URL 守卫策略 seam（逃生口 2026-11-04）：缺省空 policy =
 * 严拦现状（S5/F1 语义零变化）；chat-core.module 装配 config.yml
 * tianshu.graph 段闭包实时读（installSecurityGates / command-gate
 * install+gate 读出口同款先例）。core 侧经 httpUrlPolicy getter port
 * 每次 http 节点求值取当前策略。
 */
let httpUrlPolicy: () => GraphHttpUrlPolicy = () => ({});

/** 守卫策略装配（graph-executor 模块单例；缺省严拦不装配即现状） */
export function installGraphHttpUrlPolicy(
  policy: () => GraphHttpUrlPolicy,
): void {
  httpUrlPolicy = policy;
}

/** 守卫策略读出口（装配单测断言面；产线经 ports getter 消费） */
export function currentGraphHttpUrlPolicy(): GraphHttpUrlPolicy {
  return httpUrlPolicy();
}

/** graph.run.updated 事件出口（GA-T4 授权面 7）：尽力而为——无事件通道/
 * 纯落库模式静默，绝不影响 run 主链 */
function publishRunUpdated(payload: GraphRunUpdatedPayload): void {
  try {
    graphExecutorRuntime().publishRunUpdated?.(payload);
  } catch {
    // 推送尽力而为（无事件出口/测试环境静默）
  }
}

/** 运行时句柄晚绑定（install/reset 生命周期归 executor-runtime，ports
 * 调用时取当前安装——未安装报错与 server 既有行为同型） */
const rt = () => graphExecutorRuntime();

/** 宿主注入面：core 各调用点 → server 模块委托（载荷逐点一致） */
const ports: GraphExecutorPorts = {
  // ---- 数据面（run 行创建/收尾、节点详情行、模型/图/资料库行） ----
  createRunRow: async (data) => {
    // server 仓储 createRun 只收 6 字段（GA-T3：status/startedAt 由 repo
    // 自落 running/now）——core 载荷附加两键在此剥除；创建即投影 running
    const runId = await rt().runs.createRun({
      taskId: data.taskId,
      graphId: data.graphId,
      workspaceId: data.workspaceId,
      attempt: data.attempt,
      triggerType: data.triggerType,
      graphJsonSnapshot: data.graphJsonSnapshot,
    });
    publishRunUpdated({ runId, graphId: data.graphId, state: 'running' });
    return runId;
  },
  finishRunRow: (data) =>
    // finishedAt 剥除（repo 自落）；行可能已被删除——原语内部吞错，core
    // 外层兜底不触发（与 server 现状等价，无误报 warn）
    rt().runs.finishRun({
      runId: data.runId,
      status: data.status,
      graphTrace: data.graphTrace,
      error: data.error,
      durationMs: data.durationMs,
      promptTokens: data.promptTokens,
      completionTokens: data.completionTokens,
    }),
  upsertNodeRecord: (data) =>
    rt().db.graphRunNode.upsert({
      where: {
        runId_nodeId_round: {
          runId: data.runId,
          nodeId: data.nodeId,
          round: data.round,
        },
      },
      create: data,
      update: data,
    }),
  // C3-b 环图轮次：现存行数即最大轮次（轮次连续无缺口），core 据此 +1
  findNodeRounds: (runId, nodeId) =>
    rt().db.graphRunNode.count({ where: { runId, nodeId } }),
  // 断点续跑原 run 行加载（A1 批 Task 3）：core resume 分流前置校验与
  // attempt+1/trace 继承的数据源（消费面五字段投影，mirror desktop 装配层）
  findRunRow: (runId) =>
    rt().db.automationRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        graphId: true,
        status: true,
        attempt: true,
        graphTrace: true,
      },
    }),
  findGraphRow: (graphId, userId) =>
    rt().db.graphDefinition.findFirst({ where: { id: graphId, userId } }),
  loadModelRow: (modelId) =>
    rt().db.model.findUnique({ where: { id: modelId } }),
  loadProviderRow: (providerId) =>
    rt().db.provider.findUnique({ where: { id: providerId } }),
  listLibraryFileRows: async (userId) => {
    // PL-2 缺表空召回守卫（旧库/瘦 client 无 libraryItem 模型时空召回）
    const db = rt().db as PrismaService & {
      libraryItem?: {
        findMany: (args: {
          where: { userId: number; kind: string };
        }) => Promise<Array<{ id: number; name: string }>>;
      };
    };
    return db.libraryItem
      ? db.libraryItem.findMany({ where: { userId, kind: 'file' } })
      : [];
  },
  // model_missing 停调度：载荷精确为 error+disabled+statusNote 三键
  markTaskModelMissing: async (taskId) => {
    await rt().db.automationTask.update({
      where: { id: taskId },
      data: { status: 'error', enabled: false, statusNote: 'model_missing' },
    });
  },

  // ---- 推送面 ----
  // 节点状态 → graph.run.updated progress 投影（原 BrowserWindow 广播的
  // 无头端等价；run 级 state 恒 running，节点态在 progress）
  pushNodeStatus: ({ runId, graphId, nodeId, status }) => {
    publishRunUpdated({
      runId,
      graphId,
      state: 'running',
      progress: { nodeId, nodeStatus: status },
    });
  },
  notify: (title, body) => {
    // 无头端未注入钩子（缺省）→ no_channel；钩子抛错上抛由 core catch
    // 落 warn + send_failed——与 server 原内联三态逐字等价
    const hook = rt().notify;
    if (!hook) {
      return 'no_channel';
    }
    hook(title, body);
    return 'shown';
  },
  // 图面 per-step 事件链（C2 批 Task 2，trace 粒度）：节点内每轮 LLM 调用
  // 一条 llm 事件、每工具步一条工具事件——三键（graphRunId/graphNodeId/
  // nodeRound）+ modelId + 逐轮 usage 直写事件表（recordLlmCall/
  // recordToolCall 自吞错 fire-and-forget，mirror desktop 装配层同款）。
  // run 尾派生录制（原 runtime recordMonitorEvents →
  // recordGraphMonitorEvents——trace 摘要派生：每节点一条、modelId 恒
  // null、tokens 只取末消息 usage）已退役，保留即双计（spec 设计决定 3）；
  // monitor 图面聚合口径迁移为逐事件求和
  recordLlmStep: (event) =>
    void recordLlmCall(rt().db, {
      userId: event.userId,
      scene: 'graph',
      graphId: event.graphId,
      modelId: event.modelId,
      graphRunId: event.graphRunId,
      graphNodeId: event.graphNodeId,
      nodeRound: event.nodeRound,
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      // 卫生批 Task 3（B4 F-1 终修）：缓存计量两列透传（可选字段缺席不落）
      cacheReadTokens: event.cacheReadTokens,
      cacheCreationTokens: event.cacheCreationTokens,
      durationMs: event.durationMs,
    }),
  recordToolStep: (event) =>
    void recordToolCall(rt().db, {
      userId: event.userId,
      scene: 'graph',
      toolName: event.toolName,
      state: event.ok ? 'done' : 'error',
      durationMs: event.durationMs,
      graphRunId: event.graphRunId,
      graphNodeId: event.graphNodeId,
      nodeRound: event.nodeRound,
    }),
  // run 终态事件（GA-T4 授权面 7）：aborted = failed + user_aborted 的展示
  // 精化（run 表单一状态源仍 success|failed）；interrupted（A1 批 Task 4）
  // = approve 挂起等待人工决议（非终态，恢复经 runResume 携 resumePayload）；
  // output 为完整 finalOutput
  publishRunFinished: (p) => {
    publishRunUpdated({
      runId: p.runId,
      graphId: p.graphId,
      state:
        p.status === 'success'
          ? 'succeeded'
          : p.status === 'interrupted'
            ? 'interrupted'
            : p.error?.code === 'user_aborted'
              ? 'aborted'
              : 'failed',
      ...(p.finalOutput !== undefined ? { output: p.finalOutput } : {}),
      ...(p.error ? { error: p.error.formatted } : {}),
    });
  },

  // ---- 路径面（数据根三目录；executor-runtime 缺省自数据根派生） ----
  skillsDir: () => rt().skillsDir(),
  libraryDir: () => rt().libraryDir(),
  workflowAssetsDir: () => rt().workflowAssetsDir(),
  // 节点超长 IO 外置落盘（C3-a，A3 批 Task 4）：relPath 相对
  // workflowAssetsDir()，全量内容落 run-assets/{runId}/…；返回绝对路径
  // （与 desktop 装配层单选一致——人检视 run 历史可直接粘贴打开）；任何
  // 失败吞掉返回 null 降级 64KB 截断，外置绝不炸 run
  writeRunAsset: async (relPath, content) => {
    try {
      const absPath = join(rt().workflowAssetsDir(), relPath);
      await mkdir(dirname(absPath), { recursive: true });
      await writeFile(absPath, content, 'utf8');
      return absPath;
    } catch {
      return null;
    }
  },

  // ---- 引擎面（LangChain 工厂 + 凭证 + 签名 + 编译口） ----
  // checkpointer 装配（A1 批 Task 2）：默认 SQLite 引擎注 checkpoints.db
  // 懒建 saver（经 T1 compile 口 port）；PG 引擎变体本批不接（ruling
  // defer）——注空 compile 参数即无 checkpointer 现状；saver 停用降级
  //（native 载入失败，见 checkpoint-store 头注释）同注空，未接路径
  // 行为零变化
  graphCompileOptions: () => {
    if (engineOf(overriddenDbUrl()) !== 'sqlite') {
      return {};
    }
    const saver = getCheckpointSaver();
    return saver ? { checkpointer: saver } : {};
  },
  createChatModel,
  // 授权面 8 双适配：core agent 面（unattended）→ server 门禁面
  // （autoDenyApprovals，无应答方 ask 即拒，spec §12 偏离 2 等价）；core
  // onToolCall 钩子在 server 适配器无此面 → 经 onChunk tool-update 终态
  // 投影等价记录（done/denied/error 三终态，ok=done）。多余键 server
  // 门禁不读，透传无害。defs 类型桥 retired（A1 批 Task 1）：execute
  // 放宽 Promise<ToolResult> 后宿主 ToolDefinition 与 core 投影双向兼容
  toLangChainTools: (defs, agent, opts) => {
    const onToolCall = opts?.onToolCall;
    return toLangChainTools(
      defs,
      { ...agent, autoDenyApprovals: true },
      {
        abortSignal: opts?.abortSignal,
        ...(onToolCall
          ? {
              onChunk: (chunk: ChatStreamChunk) => {
                if (
                  chunk.type === 'tool-update' &&
                  (chunk.state === 'done' ||
                    chunk.state === 'denied' ||
                    chunk.state === 'error')
                ) {
                  onToolCall({
                    name: chunk.toolName,
                    ok: chunk.state === 'done',
                  });
                }
              },
            }
          : {}),
      },
    );
  },
  // server 库存明文（无 desktop 密封面）——恒等透传
  openProviderSecrets: async (row) => ({
    apiKey: row.apiKey ?? undefined,
    extraHeaders: row.extraHeaders ?? undefined,
  }),
  signAcs3,

  // ---- 安全面 ----
  commandGate,
  fileGate,
  normalizeWorkspacePath,
  loadSkills,

  // ---- automation 面（断环摘取段四符号居本文件尾段，见下） ----
  // 返回 cast retired（A1 批 Task 1）：execute 放宽后本厂 ToolDefinition
  // 与 core 投影双向兼容，原函数直接引用
  collectTools,
  resolveAutomationPermissions,
  rememberedToolOf: (workspaceId) => (toolName, input) =>
    workspaceId == null
      ? Promise.resolve(false)
      : isRememberedPermission(rt().db, workspaceId, toolName, input),
  advanceTask,

  // ---- 编排服务面（server 副本模块） ----
  extractDocumentText: async (filePath) => {
    const { extractDocumentText, DocExtractError } =
      await import('./doc-extract');
    try {
      return { ok: true as const, text: await extractDocumentText(filePath) };
    } catch (e) {
      // DocExtractError 平面化为 ok:false 判别（core 消费面），其余原样
      // 上抛走通用归因——与 server 原 handler 内 instanceof 分支等价
      if (e instanceof DocExtractError) {
        return { ok: false as const, code: e.code, message: e.message };
      }
      throw e;
    }
  },
  upsertChunks: (params) =>
    import('./vector-store').then((vs) => vs.upsertChunks(params)),
  searchChunks: (params) =>
    import('./vector-store').then((vs) => vs.searchChunks(params)),
  searchFts: (params) =>
    import('./vector-store').then((vs) => vs.searchFts(params)),
  runDatabaseQuery,
  formatDbResult,

  // ---- 杂项 ----
  // Nest Logger 转发（rest 元组形——core 侧 log 调用恒 ≥1 实参）
  log: {
    info: (...args: [unknown, ...unknown[]]) => logger.log(...args),
    warn: (...args: [unknown, ...unknown[]]) => logger.warn(...args),
    error: (...args: [unknown, ...unknown[]]) => logger.error(...args),
  },
  // 数据源引用解析（desktop 独有面）：server 现状=静默忽略 dataSourceId
  // （连接走节点裸配置）——注入恒 null 使 core 走 port 分支返回「无引用」，
  // 绕开 datasource_unsupported_host 报错分支，裸配置语义逐点复原
  resolveDataSource: async () => null,
  // HTTP 守卫策略经模块 seam getter 注入：core 每次 http 节点求值实时读
  // （闭包实时读语义，装配单测第三用例）
  get httpUrlPolicy() {
    return currentGraphHttpUrlPolicy();
  },
};

/** 进程级单例安装（模块加载即装；成员晚绑定运行时句柄，install/reset
 * 生命周期归 executor-runtime——未装运行时时报 server 既有可读错误） */
installGraphExecutor(ports);

// ---- 导出面：与本文件装配前完全一致的函数清单（消费方零改动：
// graph.service/webhook.service/automation-runner/library-*/db-client/
// chat-core.module/executor-runtime 与 4 个 spec） ----
export {
  executeGraphRun,
  runGraphToResult,
  classifyCodeFailure,
  codeBranchOutcome,
  withQueryParams,
  polishNodePrompt,
  splitIterateItems,
  parseIterateCount,
  resolveJsonPath,
  evalCondition,
  testSingleNode,
  embedTexts,
  makeHybridSearchNodeHandler,
  makeRerankNodeHandler,
  applyVariableTransforms,
} from '@tianshu/core';
export type {
  TraceEntry,
  GraphRunParams,
  GraphExecutorDeps,
  NodeContext,
  GraphRunResult,
} from '@tianshu/core';

/** ================= GA-T4 授权面 5 断环摘取（自 mirror
 * electron/domains/ai/automation/automation-runner.ts 忠实搬移；runner 调
 * executor、executor 不反调 runner——四符号居 executor 侧，T5 runner 副本
 * 自此单向引；函数体与 mirror 逐行等价（唯一例外 collectTools 白名单含
 * library_search，PL-3 独有分叉），prisma 经运行时句柄与 registry/
 * makeReadSkillTool 指 server 副本） ================= */

/** 工具集组装（对齐 chat.service collectToolDefinitions：read_skill 常驻）。
 * 第三参（注入层禁用=对模型不存在）：闭包实时读配置，缺省不滤（行为与
 * mirror 一致）。
 * PL-3 裁定（PL-T2 concern ①）：无工作空间白名单加入 library_search——
 * 用户级资料库无属地语义，与 chat 侧 collectToolDefinitions 常驻一致；
 * mirror 无该工具，此为 server 独有偏离（header 分歧 6） */
export async function collectTools(
  workspacePath: string | undefined,
  skills: SkillInfo[],
  disabled: () => string[] = () => [],
) {
  // plan_* 仅项目会话可用（依赖 ctx.projectId）；定时任务 agent 不带
  // projectId，带上只会得到「未关联项目」拒绝——剔除，避免污染模型的
  // 工具列表
  const registered = registry
    .getDefinitions()
    .filter((def) => !def.name.startsWith('plan_'));
  const injected = workspacePath
    ? registered
    : registered.filter(
        (def) =>
          def.name.startsWith('mcp__') ||
          def.name === 'bash' ||
          def.name === 'create_skill' ||
          // PL-3 裁定：library_search 常驻（资料库用户级无属地语义）
          def.name === 'library_search',
      );
  return filterDisabledTools(
    [makeReadSkillTool(skills), ...injected],
    disabled(),
  );
}

export interface AutomationPermissions {
  fullAccess: () => boolean;
  isToolAllowed: (toolName: string, input?: unknown) => Promise<boolean>;
  requestApproval: () => Promise<boolean>;
}

/** 无人值守权限分流：full=完全访问+审批放行（原行为）；default=只读执行，
 * 写类审批被拒但任务继续（agent 收到拒绝反馈），与会话 default 语义对齐。
 * F3（2026-10-29）：isToolAllowed 可注入 toolPermission 查表（工作空间级
 * remembered 免审——chat 链 2026-10 审批记忆批同款）；缺席时保持旧语义
 * （full 短路 true、default 恒 false=每 write 必审批）。
 * requestApproval 永不触达（isToolAllowed=true 直接放行门禁短路）。
 * 参数级审批批（批7 security P1-3，mirror 同批）：input 随调用透传
 * （pattern 行参数级匹配，旧单参注入实现天然兼容） */
export function resolveAutomationPermissions(
  accessMode: 'default' | 'full',
  isToolAllowed?: (toolName: string, input?: unknown) => Promise<boolean>,
): AutomationPermissions {
  const full = accessMode === 'full';
  return {
    fullAccess: () => full,
    // full=完全访问恒 true（注入的查表不收窄完全访问语义）；default=
    // 注入查表按表判定，缺席恒 false（旧语义）
    isToolAllowed: async (toolName: string, input?: unknown) => {
      if (full) {
        return true;
      }
      return isToolAllowed ? isToolAllowed(toolName, input) : false;
    },
    requestApproval: async () => full,
  };
}

/** 调度推进（mirror advanceTask 同款）：manual/event 直返；其余按
 * scheduleJson 算下次运行，once+成功 → expired。replayAt（批3A）：调度
 * 相位重放——lastRunAt/nextRunAt 以 replayAt 为基点（interval 相位锚/
 * periodic 触发点）推进，仿佛该次运行发生在错过的触发点；缺省基点=now */
export async function advanceTask(
  task: AutomationTaskRow,
  now: Date,
  outcome: 'success' | 'failed',
  triggerType: 'schedule' | 'catchUp' | 'retry' | 'manual' | 'event',
  replayAt?: Date,
): Promise<void> {
  if (triggerType === 'manual' || triggerType === 'event') {
    return;
  }
  const schedule = JSON.parse(task.scheduleJson) as ScheduleConfig;
  const phase = replayAt ?? now;
  const next = computeNextRun(schedule, phase, phase);
  await graphExecutorRuntime().db.automationTask.update({
    where: { id: task.id },
    data: {
      lastRunAt: phase,
      nextRunAt: next,
      ...(schedule.mode === 'periodic' &&
        schedule.kind === 'once' &&
        outcome === 'success' && { status: 'expired' }),
    },
  });
}
