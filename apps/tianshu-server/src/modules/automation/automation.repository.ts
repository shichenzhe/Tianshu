// 自 mirror electron/domains/ai/automation/automation.repo.ts 摘取（GA-T3）。
// 改造点：
// 1. prisma → server 自有 PrismaService（NestJS DI 注入，@Injectable）
// 2. Electron IPC 层（ipcMain/handleUser/BrowserWindow 推送）移除——
//    delete/toggle 处理体收为公开方法 deleteTasks/toggleTask 供 service 消费
// 3. 前端类型（mirror src-react automation.api.ts 的 TaskCreateParams/
//    TaskRecord/RunRecord/RunPage 及枚举）跨仓不可引——本文件内联 type-only 副本
// 4. scheduleSchema/ScheduleConfig/eventJsonSchema/EventTriggerConfig/
//    computeNextRun 改自 @tianshu/core 引（GA-T2 收编，mirror 侧经 re-export 同源）
// 5. 摘取边界（server 消费面 spec §4.1 任务管理）：任务 CRUD；runNow（executor
//    执行链）、templates/stat/stats（computeStats/templates 不在共享包且端点
//    面未列）未摘——后续任务按需补
// 6. TaskRow/RunRow 行类型以 @prisma/client 生成模型名替代 mirror 的
//    Awaited<ReturnType> 推导（server 生成器为 prisma-client-js）
// 7. userId 语义对齐 server user：伴生单用户 COMPANION_USER_ID（service 侧
//    写死传入，repo 保持末位参数形态，见 tianshu-config.entity.ts 头注释）
// GA-T5 增量：8. runNow 接线（GA-T3 时按「executor/runner T5 副本接线」
//    舍去——本任务回补，mirror automation:runNow 处理体逐行保持）：
//    notifyTasksChanged（BrowserWindow 推送）→ deps.publishAutomationChanged
//    钩子（EventBus automation.changed，T6 收口）；taskFinished 链式发布 →
//    deps.publishAutomationEvent 钩子（automation-event-bus 未随摘）；
//    disabledTools/safety 装配面同款注入。其余逻辑逐段保持 mirror 原样。
import { Injectable, Logger, Optional, Inject } from '@nestjs/common';
import { AutomationRun, AutomationTask, Prisma } from '@prisma/client';
import {
  allRoundsLatestFirst,
  attachNodeSteps,
  buildOtelSpanTree,
  computeNextRun,
  eventJsonSchema,
  runOwnerOf,
  scheduleSchema,
  type EventTriggerConfig,
  type OtelSpan,
  type ScheduleConfig,
} from '@tianshu/core';
import { PrismaService } from 'src/commons/database/prisma.service';
import { containsFilter } from 'src/commons/database/db-url';
import { QueryResult } from 'src/commons/query/query-result';
import type {
  AutomationChangedPayload,
  AutomationRunNodeRecord,
  AutomationRunPage,
  AutomationRunRecord,
  RunGroupRecord,
} from '@tianshu/protocol';
import {
  executeTask,
  taskFinishedEvent,
  type AutomationChainEvent,
  type AutomationSafetyOptions,
} from './automation-runner';
import { inflight } from './automation-inflight';
import { clearRunSessionOwners } from './run-session-owner';
import { purgeRunExternals } from 'src/core/graph/checkpoint-store';

/** 可注入依赖（GA-T5 runNow 接线面；生产走 automation.module 工厂装配
 * T6，测试缺省安全侧） */
export interface AutomationRepoDeps {
  /** 工具禁用清单闭包（SP6 裁定 2）：手动触发与调度执行走同一过滤 */
  disabledTools?: () => string[];
  /** 无人值守安全装配（spec §6 联动 config tianshu.chat 段） */
  safety?: () => AutomationSafetyOptions;
  /** 任务级事件出口（mirror notifyTasksChanged 全窗口广播 → EventBus
   * automation.changed，GA-T6 协议收口——载荷见协议包）；未注入不发 */
  publishAutomationChanged?: (payload: AutomationChangedPayload) => void;
  /** 链式事件发布（mirror automation-event-bus publishAutomationEvent，
   * 总线副本未摘——T-后续接线）；缺省 no-op */
  publishAutomationEvent?: (event: AutomationChainEvent) => void;
}

/** Nest 注入 token（缺席时构造缺省依赖，直连单测无需装配） */
export const AUTOMATION_REPO_DEPS = Symbol('AUTOMATION_REPO_DEPS');

const logger = new Logger('automation-repository');

/** DB 行类型（mirror TaskRow/RunRow 同位） */
type TaskRow = AutomationTask;
type RunRow = Omit<AutomationRun, 'graphTrace' | 'graphJsonSnapshot'> & {
  graphTrace?: string | null;
  graphJsonSnapshot?: string | null;
};

type RunSummaryRow = Omit<RunRow, 'graphTrace' | 'graphJsonSnapshot'>;

const RUN_SUMMARY_SELECT = {
  id: true,
  taskId: true,
  graphId: true,
  sessionId: true,
  workspaceId: true,
  attempt: true,
  triggerType: true,
  status: true,
  durationMs: true,
  promptTokens: true,
  completionTokens: true,
  error: true,
  startedAt: true,
  finishedAt: true,
  // 四期三线（迁移 15_）新列——RunRow 源自 AutomationRun 全标量面，摘要
  // select 缺列即 tsc 红（T1 schema 落列连带收口）
  uitestResultJson: true,
} as const;

// ===== 前端契约类型副本（type-only，逐字段自 mirror automation.api.ts）=====

export type AutomationStatus = 'active' | 'error' | 'expired';
export type AutomationSource = 'local' | 'project';
export type MissedPolicy = 'skip' | 'catchUpOnce';
export type AccessMode = 'default' | 'full';
// interrupted（A1 批 Task 4）= approve 节点挂起等待人工决议（恢复另起新 run）
export type RunStatus =
  'running' | 'success' | 'failed' | 'skipped' | 'interrupted';
export type TriggerType =
  'schedule' | 'catchUp' | 'retry' | 'manual' | 'event' | 'subflow' | 'webhook';

/** 任务执行体（prompt 单模型 | graph 编排） */
export type TaskTargetKind = 'prompt' | 'graph';

export interface TaskRecord {
  id: number;
  name: string;
  prompt: string;
  workspaceId: number;
  workspaceName: string;
  source: AutomationSource;
  modelId: number;
  temperature?: number;
  /** 任务执行体：graph 任务模型在各节点，modelId=0 占位 */
  targetKind: TaskTargetKind;
  /** targetKind=graph 时指向编排图，prompt 任务为 null */
  graphId: number | null;
  /** 事件触发配置（EventTriggerConfig 的 JSON 序列），null=未配置 */
  eventJson: string | null;
  /** ScheduleConfig 的 JSON 序列（组件用 JSON.parse 还原） */
  scheduleJson: string;
  scheduleText: string;
  startAt?: string;
  endAt?: string;
  missedPolicy: MissedPolicy;
  /** 错过补跑上限（missedPolicy=catchUpOnce 生效，缺省 1；批3A） */
  catchUpLimit: number;
  accessMode: AccessMode;
  enabled: boolean;
  status: AutomationStatus;
  statusNote?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  templateSlug?: string;
  /** 所属项目 id，null = 全局任务（子系统 E） */
  projectId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskCreateParams {
  name: string;
  prompt: string;
  workspaceId: number;
  modelId: number;
  temperature?: number;
  /** 缺省 prompt；graph 任务模型在各节点，modelId 允许 0 占位提交 */
  targetKind?: TaskTargetKind;
  graphId?: number;
  /** EventTriggerConfig 的 JSON 序列，缺省不配置事件触发 */
  eventJson?: string;
  schedule: ScheduleConfig;
  scheduleText: string;
  startAt?: string;
  endAt?: string;
  missedPolicy: MissedPolicy;
  /** 错过补跑上限（批3A）：缺省 1；未携带时 create 落列默认、update 不碰既有值 */
  catchUpLimit?: number;
  accessMode?: AccessMode;
  templateSlug?: string;
  /** 所属项目 id；缺省/null = 全局任务（子系统 E） */
  projectId?: number | null;
}

export type TaskUpdateParams = TaskCreateParams;

/** 任务列表分页入参（查询下推批）：keyword trim 后非空才生效 */
export interface TaskPageParams {
  keyword?: string;
  page: number;
  pageSize: number;
}

export interface RunRecord {
  id: number;
  /** 图试运行无任务归属时为 null（taskName 取图名） */
  taskId: number | null;
  taskName: string;
  /** 图运行关联的编排图（prompt 任务 run 无此字段） */
  graphId?: number;
  workspaceId?: number;
  /** 节点级轨迹 JSON（graphTrace），仅图运行 */
  graphTrace?: string;
  /** 执行时图结构快照（graphJsonSnapshot），仅 findRunById 详情面产出；
   *  列表/分组路径（RUN_SUMMARY_SELECT 行）永不携带该键 */
  graphJsonSnapshot?: string | null;
  sessionId?: number;
  attempt: number;
  triggerType: TriggerType;
  status: RunStatus;
  durationMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface RunPage {
  total: number;
  items: RunRecord[];
}

// ===== 摘取逻辑（逐段保持 mirror）=====

/** DB 行 + workspace → 前端记录（source 派生规则 spec §0） */
export function toTaskRecord(
  row: TaskRow,
  workspace: { id: number; name: string; directoryPath: string | null } | null,
): TaskRecord {
  return {
    id: row.id,
    name: row.name,
    prompt: row.prompt,
    workspaceId: row.workspaceId,
    workspaceName: workspace?.name ?? '-',
    source: workspace?.directoryPath ? 'project' : 'local',
    modelId: row.modelId,
    temperature: row.temperature ?? undefined,
    targetKind: row.targetKind === 'graph' ? 'graph' : 'prompt',
    graphId: row.graphId ?? null,
    eventJson: row.eventJson ?? null,
    scheduleJson: row.scheduleJson,
    scheduleText: row.scheduleText,
    startAt: row.startAt?.toISOString(),
    endAt: row.endAt?.toISOString(),
    missedPolicy: row.missedPolicy === 'catchUpOnce' ? 'catchUpOnce' : 'skip',
    catchUpLimit: row.catchUpLimit ?? 1,
    accessMode: row.accessMode === 'full' ? 'full' : 'default',
    enabled: row.enabled,
    status: row.status as TaskRecord['status'],
    statusNote: row.statusNote ?? undefined,
    lastRunAt: row.lastRunAt?.toISOString(),
    nextRunAt: row.nextRunAt?.toISOString(),
    templateSlug: row.templateSlug ?? undefined,
    projectId: row.projectId ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 创建/更新共用：create params → prisma data（nextRunAt 初算）。不含
 * enabled/status——编辑已暂停任务不得重置用户开关。projectId 未传时写
 * null = 解除项目关联（TaskUpdateParams 全量更新语义，子系统 E）。
 * graph 任务：模型在各节点，modelId=0 占位、prompt 清空；eventJson 经
 * eventJsonSchema 校验后规范化序列（非法结构在保存期即拒） */
export function buildTaskData(params: TaskCreateParams, now: Date) {
  const schedule = scheduleSchema.parse(params.schedule);
  const startAt = params.startAt ? new Date(params.startAt) : null;
  // 以 max(now, startAt) 为起点求首个调度点：触发点永远落在调度语义时刻
  // （如 daily 09:00）而非生效边界，避免生效日零点伪触发一次造成当天双跑
  const base = startAt && startAt > now ? startAt : now;
  const next = computeNextRun(schedule, base);
  return {
    name: params.name,
    workspaceId: params.workspaceId,
    temperature: params.temperature ?? null,
    ...(params.targetKind === 'graph'
      ? {
          targetKind: 'graph' as const,
          graphId: params.graphId ?? null,
          prompt: '',
          modelId: 0,
        }
      : {
          targetKind: 'prompt' as const,
          graphId: null,
          prompt: params.prompt,
          modelId: params.modelId,
        }),
    eventJson: params.eventJson
      ? JSON.stringify(parseEventJson(params.eventJson))
      : null,
    scheduleJson: JSON.stringify(schedule),
    scheduleText: params.scheduleText,
    startAt,
    endAt: params.endAt ? new Date(params.endAt) : null,
    missedPolicy: params.missedPolicy,
    // 补跑上限（批3A）：显式携带才写——移动端/旧载荷不碰既有值（create 缺省列默认 1）
    ...(params.catchUpLimit !== undefined && {
      catchUpLimit: params.catchUpLimit,
    }),
    accessMode: params.accessMode ?? 'default',
    templateSlug: params.templateSlug ?? null,
    projectId: params.projectId ?? null,
    nextRunAt: next,
  };
}

/** eventJson → EventTriggerConfig（JSON 非法/结构不合 schema 即抛错） */
export function parseEventJson(eventJson: string): EventTriggerConfig {
  return eventJsonSchema.parse(JSON.parse(eventJson));
}

/** spec §5 防环：taskFinished 目标不得指向任务自身。任务自引用：targetId=
 * 任务 id（create 无 id 传 null 恒过）；图自引用：graph 任务监听自身
 * graphId 的完成——经总线自触发放大执行。graphId 以保存后状态为准
 * （p.graphId 即将落库，create/update 同口径，含 update 改 graphId 撞
 * 事件目标的情形；prompt 任务 graphId=null 恒放行） */
export function assertNoSelfReference(
  eventConfig: EventTriggerConfig,
  taskId: number | null,
  graphId: number | null,
): void {
  if (
    eventConfig.source === 'taskFinished' &&
    eventConfig.targetType === 'task' &&
    eventConfig.targetId === taskId
  ) {
    throw new Error('EVENT_SELF_REFERENCE');
  }
  if (
    eventConfig.source === 'taskFinished' &&
    eventConfig.targetType === 'graph' &&
    graphId !== null &&
    eventConfig.targetId === graphId
  ) {
    throw new Error('EVENT_SELF_REFERENCE');
  }
}

export function toRunRecord(
  row: RunRow,
  taskName: string,
  includeSnapshot = false,
): RunRecord {
  return {
    id: row.id,
    taskId: row.taskId,
    taskName,
    graphId: row.graphId ?? undefined,
    workspaceId: row.workspaceId ?? undefined,
    graphTrace: row.graphTrace ?? undefined,
    // 快照仅 findRunById（runById 详情）产出；graph.repo 图侧轻量版与
    // runner 消费面走缺省参，列表 wire 面（toRunRecordWire）不涉
    ...(includeSnapshot && {
      graphJsonSnapshot: row.graphJsonSnapshot ?? null,
    }),
    sessionId: row.sessionId ?? undefined,
    attempt: row.attempt,
    triggerType: row.triggerType as RunRecord['triggerType'],
    status: row.status as RunRecord['status'],
    durationMs: row.durationMs ?? undefined,
    promptTokens: row.promptTokens ?? undefined,
    completionTokens: row.completionTokens ?? undefined,
    error: row.error ?? undefined,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString(),
  };
}

/**
 * 自动化任务仓储（relationMode=prisma 无外键，userId 归属过滤在查询条件
 * 维护；删除走 prisma.$transaction 连带删 run——应用层级联）。
 */
@Injectable()
export class AutomationRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(AUTOMATION_REPO_DEPS)
    private readonly deps: AutomationRepoDeps = {},
  ) {}

  /** 手动触发（GA-T5 接线，mirror automation:runNow 处理体逐行保持）：
   * triggerType=manual 不消耗调度字段（advanceTask 内直返——lastRunAt/
   * nextRunAt/once expired 均不动，spec §5 与调度对齐） */
  async runNow(id: number, userId: number): Promise<void> {
    const task = await this.prisma.automationTask.findFirst({
      where: { id, userId },
    });
    if (!task) {
      throw new Error(`automation task ${id} not found`);
    }
    // 与调度器共用 inflight 互斥：调度执行中/连点播放直接拒发，防同一
    // 任务并发双跑(重复会话/full 模式重复写盘)
    if (inflight.has(id)) {
      throw new Error('TASK_ALREADY_RUNNING');
    }
    const abort = new AbortController();
    inflight.set(id, abort);
    // 不 await：单次执行可达分钟级，触发即返回。executeTask 内部吞
    // 异常落库，catch 仅兜 create run 之前的意外；收口推送 tasks-changed。
    // taskFinished 收口发布(spec §5)：outcome 在 finally 前取得，手动
    // 触发的运行结束同样成为链式事件源
    void executeTask(task, {
      triggerType: 'manual',
      attempt: 1,
      abort: abort.signal,
      disabledTools: this.deps.disabledTools,
      safety: this.deps.safety?.(),
    })
      .catch((e): 'failed' => {
        logger.error(`自动化执行失败 ${task.id} ${String(e)}`);
        return 'failed';
      })
      .then((outcome) => {
        // interrupted（A1 批 Task 4）：挂起等待审批非终态——不发
        // taskFinished 链式事件（resume 通道从不发布该事件——T3 既有
        // 语义，链式下游在挂起+恢复后错过该次事件，已知边界）
        if (outcome !== 'interrupted') {
          this.deps.publishAutomationEvent?.(taskFinishedEvent(task, outcome));
        }
      })
      .finally(() => {
        inflight.delete(task.id);
        this.deps.publishAutomationChanged?.({ taskId: task.id });
      });
  }

  /** 供 runner/scheduler 复用的查询：行 → TaskRecord（带 workspace 派生） */
  async hydrate(row: TaskRow): Promise<TaskRecord> {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: row.workspaceId },
      select: { id: true, name: true, directoryPath: true },
    });
    return toTaskRecord(row, workspace);
  }

  /** 校验任务归当前用户（不存在与他人所有同报错，不泄露存在性） */
  private async assertTaskOwned(id: number, userId: number): Promise<void> {
    const row = await this.prisma.automationTask.findFirst({
      where: { id, userId },
    });
    if (!row) {
      throw new Error(`automation task ${id} not found`);
    }
  }

  /** 校验任务引用的工作空间与模型归当前用户（model 经 provider 链路）。
   * graph 任务跳过模型校验——模型在各节点，由 executor 自查；graphId
   * 归属在 assertTriggerRefsOwned 另行校验 */
  private async assertTaskRefsOwned(
    workspaceId: number,
    modelId: number,
    userId: number,
    targetKind: TaskCreateParams['targetKind'],
  ): Promise<void> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, userId },
    });
    if (!workspace) {
      throw new Error('WORKSPACE_NOT_FOUND');
    }
    if (targetKind === 'graph') {
      return;
    }
    const model = await this.prisma.model.findUnique({
      where: { id: modelId },
    });
    if (!model) {
      throw new Error('MODEL_MISSING');
    }
    const provider = await this.prisma.provider.findFirst({
      where: { id: model.providerId, userId },
    });
    if (!provider) {
      throw new Error('PROVIDER_NOT_FOUND');
    }
  }

  /** 触发引用校验（createTask/updateTask 在 assertTaskRefsOwned 后）：
   * graph 任务 graphId 归本人；eventJson 结构合法（buildTaskData 序列化前
   * 先行拒绝）、目标归本人、自引用拒绝（spec §5 防环——任务目标比对任务
   * id，update 用被编辑任务 id、create 传 null；图目标比对 p.graphId） */
  private async assertTriggerRefsOwned(
    p: TaskCreateParams,
    userId: number,
    taskId: number | null,
  ): Promise<void> {
    if (p.targetKind === 'graph') {
      const g = await this.prisma.graphDefinition.findFirst({
        where: { id: p.graphId ?? -1, userId },
      });
      if (!g) {
        throw new Error('GRAPH_NOT_FOUND');
      }
    }
    if (!p.eventJson) {
      return;
    }
    const ev = parseEventJson(p.eventJson);
    assertNoSelfReference(
      ev,
      taskId,
      // 图自引用比对用保存后状态（p.graphId 即将落库）——比查旧行更严，
      // create 无行可查与 update 改 graphId 两态统一覆盖
      p.targetKind === 'graph' ? (p.graphId ?? null) : null,
    );
    if (ev.source === 'taskFinished' && ev.targetType === 'task') {
      await this.assertTaskOwned(ev.targetId, userId);
    } else if (ev.source === 'taskFinished') {
      const g = await this.prisma.graphDefinition.findFirst({
        where: { id: ev.targetId, userId },
      });
      if (!g) {
        throw new Error('EVENT_TARGET_NOT_FOUND');
      }
    }
  }

  async listTasks(userId: number): Promise<TaskRecord[]> {
    const rows = await this.prisma.automationTask.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(rows.map((row) => this.hydrate(row)));
  }

  /** 任务列表分页（查询下推批）：keyword contains + skip/take + createdAt
   *  desc 全部下推 DB——替代 service 侧 listTasks 全量 + 内存 includes
   *  过滤 + 切片的全表扫描路径（graph.pageGraphs 同款、session.repository
   *  .query 同骨架）。contains 经 containsFilter 引擎感知构造（PG 补
   *  mode insensitive 对齐 SQLite 的 ASCII 不敏感；SQLite 分支不带
   *  mode）；total 同 where count 并发取；行 hydrate 复用 listTasks 逐行
   *  补 workspace（页大小有界，不放大查询面）。page<=0 收敛 1 */
  async pageTasks(
    userId: number,
    params: TaskPageParams,
  ): Promise<QueryResult<TaskRecord>> {
    const page = params.page <= 0 ? 1 : params.page;
    const where = {
      userId,
      ...(params.keyword ? { name: containsFilter(params.keyword) } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.automationTask.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      this.prisma.automationTask.count({ where }),
    ]);
    const records = await Promise.all(rows.map((row) => this.hydrate(row)));
    return QueryResult.of(records, page, params.pageSize, total);
  }

  /** 创建任务（mirror public 同位：IPC 与 create_schedule 工具共用；
   * server 侧供 service/controller 消费） */
  async createTask(p: TaskCreateParams, userId: number): Promise<TaskRecord> {
    await this.assertTaskRefsOwned(
      p.workspaceId,
      p.modelId,
      userId,
      p.targetKind,
    );
    await this.assertTriggerRefsOwned(p, userId, null);
    const row = await this.prisma.automationTask.create({
      data: {
        ...buildTaskData(p, new Date()),
        enabled: true,
        status: 'active',
        userId,
      },
    });
    return this.hydrate(row);
  }

  /** 更新任务（mirror private 经 IPC 暴露，server 改 public 供 service） */
  async updateTask(
    id: number,
    p: TaskCreateParams,
    userId: number,
  ): Promise<TaskRecord> {
    await this.assertTaskOwned(id, userId);
    await this.assertTaskRefsOwned(
      p.workspaceId,
      p.modelId,
      userId,
      p.targetKind,
    );
    await this.assertTriggerRefsOwned(p, userId, id);
    const row = await this.prisma.automationTask.findUnique({ where: { id } });
    const updated = await this.prisma.automationTask.update({
      where: { id },
      data: {
        ...buildTaskData(p, new Date()),
        // 编辑视为续命：原任务已过期（expired）则以新配置复活回 active
        // （nextRunAt 已由 buildTaskData 重算）；其余状态不动——
        // Prisma 传 undefined 表示不更新该字段，不重置用户开关语义
        status: row?.status === 'expired' ? 'active' : undefined,
      },
    });
    return this.hydrate(updated);
  }

  /** 批量删除（mirror automation:delete 处理体）：仅删本人任务（他人 id
   * 混入被过滤），run 与其节点行随任务级联（事务三删，SQLite 无外键）。
   * GA-T6：返回实删 id 清单（控制器据此逐 id 发 automation.changed——
   * 原 void，仅出参增面，处理体逐行保持） */
  async deleteTasks(ids: number[], userId: number): Promise<number[]> {
    const owned = await this.prisma.automationTask.findMany({
      where: { id: { in: ids }, userId },
      select: { id: true },
    });
    const ownedIds = owned.map((row) => row.id);
    if (ownedIds.length === 0) {
      return [];
    }
    // graphRunNode 无 taskId 列（去会话化 2026-10-28，spec §3.1）：run 行
    // 删除前先取 run id 集合连带删节点行，避免孤儿行（graph.repository
    // 删图同款）；graphId 随行取——事务后外置清理（checkpoint thread +
    // run-assets，A1 批 Task 2 清理联动）
    const runRows = await this.prisma.automationRun.findMany({
      where: { taskId: { in: ownedIds } },
      select: { id: true, graphId: true },
    });
    const runIds = runRows.map((row) => row.id);
    await this.prisma.$transaction(async (tx) => {
      await clearRunSessionOwners(tx, runIds, { taskIds: ownedIds });
      await tx.graphRunNode.deleteMany({ where: { runId: { in: runIds } } });
      await tx.automationRun.deleteMany({
        where: { taskId: { in: ownedIds } },
      });
      await tx.automationTask.deleteMany({
        where: { id: { in: ownedIds } },
      });
    });
    await purgeRunExternals(runRows);
    return ownedIds;
  }

  /** 启停（mirror automation:toggle 处理体）：重新启用 = 给异常任务恢复
   * 路径——清 statusNote，status 回 active */
  async toggleTask(
    id: number,
    enabled: boolean,
    userId: number,
  ): Promise<TaskRecord> {
    await this.assertTaskOwned(id, userId);
    const row = await this.prisma.automationTask.update({
      where: { id },
      data: {
        enabled,
        ...(enabled && { status: 'active', statusNote: null }),
      },
    });
    return this.hydrate(row);
  }

  /** 运行历史查询条件（mirror listRuns 同语义）：taskId 指定 = 任务口径
   * （归属校验——非本人/不存在返回 null 由调用方出空页，列表语义不暴露
   * 存在性）；缺省 = 本人任务集 OR 并入本人图集（图试运行 run
   * taskId=null 归属图，得以出现在全量列表）；status 服务端下推 */
  private async buildRunWhere(
    taskId: number | undefined,
    status: RunStatus | undefined,
    userId: number,
    graphId?: number,
    topLevelOnly?: boolean,
  ): Promise<Prisma.AutomationRunWhereInput | null> {
    if (taskId !== undefined) {
      const owned = await this.prisma.automationTask.findFirst({
        where: { id: taskId, userId },
        select: { id: true },
      });
      if (!owned) return null;
      return { taskId, ...(status ? { status } : {}) };
    }
    // 图口径（orchestration 路由化批 2026-11-10）：graphId 归属校验后
    // 直接按图过滤（不并任务 run）
    if (graphId !== undefined) {
      const ownedGraph = await this.prisma.graphDefinition.findFirst({
        where: { id: graphId, userId },
        select: { id: true },
      });
      if (!ownedGraph) return null;
      return {
        graphId,
        ...(status ? { status } : {}),
        ...(topLevelOnly
          ? { taskId: null, triggerType: { not: 'subflow' } }
          : {}),
      };
    }
    const ownedTasks = await this.prisma.automationTask.findMany({
      where: { userId },
      select: { id: true },
    });
    const ownedGraphIds = (
      await this.prisma.graphDefinition.findMany({
        where: { userId },
        select: { id: true },
      })
    ).map((row) => row.id);
    return {
      OR: [
        { taskId: { in: ownedTasks.map((row) => row.id) } },
        { graphId: { in: ownedGraphIds } },
      ],
      ...(status ? { status } : {}),
    };
  }

  /** 运行历史分页（移动端 CRUD+运行历史批，mirror listRuns 移植）：
   * startedAt desc、PAGE_SIZE 20；taskName 联查补位（图试运行取图名）；
   * 载荷 AutomationRunRecord 剔 graphTrace（协议包 wire 精简面） */
  async listRuns(
    page: number,
    taskId: number | undefined,
    status: RunStatus | undefined,
    userId: number,
    graphId?: number,
    topLevelOnly?: boolean,
  ): Promise<AutomationRunPage> {
    const where = await this.buildRunWhere(
      taskId,
      status,
      userId,
      graphId,
      topLevelOnly,
    );
    if (where === null) return { total: 0, items: [] };
    const PAGE_SIZE = 20;
    const [total, rows] = await Promise.all([
      this.prisma.automationRun.count({ where }),
      this.prisma.automationRun.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
    return {
      total,
      items: await hydrateRunNames(this.prisma, rows),
    };
  }

  /** 固定运行入口：任务全量成组；图仅顶层 run 或伴随会话成组。 */
  async listRunGroups(userId: number): Promise<RunGroupRecord[]> {
    const [tasks, graphs] = await Promise.all([
      this.prisma.automationTask.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          workspaceId: true,
          projectId: true,
        },
      }),
      this.prisma.graphDefinition.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true },
      }),
    ]);
    const [groupedSessions, taskRuns, graphRuns] = await Promise.all([
      this.listGraphSessions(
        userId,
        graphs.map((graph) => graph.id),
      ),
      this.latestTaskRuns(tasks.map((task) => task.id)),
      this.latestGraphRuns(graphs.map((graph) => graph.id)),
    ]);
    const taskGroups = tasks.map((task) => ({
      kind: 'task' as const,
      ownerId: task.id,
      name: task.name,
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      latestRun: taskRuns.has(task.id)
        ? toRunRecordWire(taskRuns.get(task.id)!, task.name)
        : undefined,
      hasRuns: taskRuns.has(task.id),
    }));
    const graphGroups = graphs.flatMap((graph) => {
      const latestRun = graphRuns.get(graph.id);
      const groupedSession = groupedSessions.get(graph.id);
      if (!latestRun && !groupedSession) return [];
      return [
        {
          kind: 'graph' as const,
          ownerId: graph.id,
          name: graph.name,
          workspaceId: latestRun?.workspaceId ?? groupedSession?.workspaceId,
          latestRun: latestRun
            ? toRunRecordWire(latestRun, graph.name)
            : undefined,
          hasRuns: latestRun !== undefined,
        },
      ];
    });
    return [...taskGroups, ...graphGroups].sort(compareRunGroups);
  }

  private async listGraphSessions(
    userId: number,
    graphIds: number[],
  ): Promise<Map<number, { workspaceId: number }>> {
    if (graphIds.length === 0) return new Map();
    const rows = await this.prisma.sessionRecord.findMany({
      where: { userId, runGraphId: { in: graphIds } },
      orderBy: { updatedAt: 'desc' },
      select: { runGraphId: true, workspaceId: true },
    });
    const result = new Map<number, { workspaceId: number }>();
    for (const row of rows) {
      if (row.runGraphId !== null && !result.has(row.runGraphId)) {
        result.set(row.runGraphId, { workspaceId: row.workspaceId });
      }
    }
    return result;
  }

  private async latestTaskRuns(
    taskIds: number[],
  ): Promise<Map<number, RunSummaryRow>> {
    if (taskIds.length === 0) return new Map();
    const aggregates = await this.prisma.automationRun.groupBy({
      by: ['taskId'],
      where: { taskId: { in: taskIds } },
      _max: { startedAt: true },
    });
    const rows = await this.findLatestRuns(
      'task',
      readRunMaxima(aggregates, 'taskId'),
    );
    return latestRunMap(rows, 'taskId');
  }

  private async latestGraphRuns(
    graphIds: number[],
  ): Promise<Map<number, RunSummaryRow>> {
    if (graphIds.length === 0) return new Map();
    const aggregates = await this.prisma.automationRun.groupBy({
      by: ['graphId'],
      where: {
        taskId: null,
        graphId: { in: graphIds },
        triggerType: { not: 'subflow' },
      },
      _max: { startedAt: true },
    });
    const rows = await this.findLatestRuns(
      'graph',
      readRunMaxima(aggregates, 'graphId'),
    );
    return latestRunMap(rows, 'graphId');
  }

  private async findLatestRuns(
    kind: 'task' | 'graph',
    maxima: RunMaximum[],
  ): Promise<RunSummaryRow[]> {
    if (maxima.length === 0) return [];
    const ownerFilters: Prisma.AutomationRunWhereInput[] = maxima.map(
      ({ ownerId, startedAt }) => ({
        ...(kind === 'task' ? { taskId: ownerId } : { graphId: ownerId }),
        startedAt,
      }),
    );
    return await this.prisma.automationRun.findMany({
      where: {
        ...(kind === 'graph' && {
          taskId: null,
          triggerType: { not: 'subflow' },
        }),
        OR: ownerFilters,
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      select: RUN_SUMMARY_SELECT,
    });
  }

  /** 单 run 完整详情；任务优先归属，非本人与不存在同返回 null。 */
  async findRunById(runId: number, userId: number): Promise<RunRecord | null> {
    const row = await this.prisma.automationRun.findUnique({
      where: { id: runId },
    });
    if (!row) return null;
    const owner = runOwnerOf({
      taskId: row.taskId,
      graphId: row.graphId ?? undefined,
    });
    if (!owner) return null;
    if (owner.kind === 'task') {
      const task = await this.prisma.automationTask.findFirst({
        where: { id: owner.ownerId, userId },
        select: { name: true },
      });
      return task ? toRunRecord(row, task.name, true) : null;
    }
    const graph = await this.prisma.graphDefinition.findFirst({
      where: { id: owner.ownerId, userId },
      select: { name: true },
    });
    return graph ? toRunRecord(row, graph.name, true) : null;
  }

  /** 运行节点详情（移动端执行详情批，mirror orchestration:runNodes 同
   * 语义移植 + 终审收紧）：graphRunNode 无用户列，归属两段校验——先查
   *  run 的 graphId（prompt 型 run graphId null 直拒空集），再查图
   *  userId **精确匹配**（终审裁定：graph/query 与 buildRunWhere 均精确
   *  过滤，null-userId 图实体不可见则节点详情不得倒置可读；原「null
   *  视为可查」系桌面历史行宽容的误移植，executor subflow 亦为精确
   *  匹配）；不符/不存在/老 run 无节点行一律空集（列表语义不暴露存在
   *  性）；行原样透传（input/output 全文库内已截 64KB）。C3-b（A3 批
   *  Task 5）环图轮次行存储；C2 批 Task 3（2026-11-29）读侧收敛放开：
   *  全轮行透出（每轮全文可独立钻取），排序保证同 nodeId 最大 round 行
   *  组内居首——旧 find() 消费仍命中末轮；单轮 run 旧 wire 形态不变，
   *  round 随行透出（mirror listRunNodes 同源，allRoundsLatestFirst
   *  单份在 @tianshu/core）。C2 批 Task 5（2026-11-29）steps 步骤直挂
   *  mirror 成对：两事件表按 graphRunId 各一次批查（无 N+1）+ 模型名
   *  批查补位，core attachNodeSteps 切界归属挂行（desktop graph.repo
   *  同源）；零事件行 steps 字段缺席（旧 wire 兼容） */
  async listRunNodes(
    runId: number,
    userId: number,
  ): Promise<AutomationRunNodeRecord[]> {
    const run = await this.prisma.automationRun.findFirst({
      where: { id: runId, graphId: { not: null } },
      select: { graphId: true },
    });
    if (!run?.graphId) {
      return [];
    }
    const graph = await this.prisma.graphDefinition.findUnique({
      where: { id: run.graphId },
      select: { userId: true },
    });
    if (!graph || graph.userId !== userId) {
      return [];
    }
    // id 升序 = 执行序：allRoundsLatestFirst 全轮行放开——每 nodeId 最大
    // round 行组内居首（旧 find() 语义保留），头行位置保持首次出现序，
    // 早轮行尾随透出（core 单份，mirror graph.repo 同源）；两事件表同
    // 轮询批查（graphRunId 直查各一次，非逐节点 N+1）
    const [rows, llmRows, toolRows] = await Promise.all([
      this.prisma.graphRunNode.findMany({
        where: { runId },
        orderBy: { id: 'asc' },
      }),
      this.prisma.llmCallEvent.findMany({
        where: { graphRunId: runId },
        orderBy: { id: 'asc' },
      }),
      this.prisma.toolCallEvent.findMany({
        where: { graphRunId: runId },
        orderBy: { id: 'asc' },
      }),
    ]);
    const nodeRows = allRoundsLatestFirst(rows);
    // 模型名批查补位（monitor.repo 同款先例）：仅当 llm 事件带 modelId
    const modelIds = [
      ...new Set(
        llmRows.map((r) => r.modelId).filter((id): id is number => id !== null),
      ),
    ];
    const models = modelIds.length
      ? await this.prisma.model.findMany({
          where: { id: { in: modelIds } },
          select: { id: true, name: true },
        })
      : [];
    return attachNodeSteps(nodeRows, llmRows, toolRows, models);
  }

  /** 运行 trace 导出（C2 批 Task 4，mirror 桌面 orchestration:exportTrace
   *  同源）：OTel span 树（core buildOtelSpanTree 单源——节点父 span +
   *  步骤子 span，id 确定性派生、事件行 id 入 hash 免环图重入碰撞）。
   *  归属两段校验与 listRunNodes 同源（run.graphId → graph.userId 精确
   *  匹配），不符空数组不暴露存在性。无头端无文件消费面——导出面为
   *  载荷返回（桌面侧落 tracesDir/{runId}.json 的镜像成对）；节点行/
   *  事件行均 id 升序（执行序）直查（非 listRunNodes 展示排序） */
  async exportTrace(runId: number, userId: number): Promise<OtelSpan[]> {
    const run = await this.prisma.automationRun.findFirst({
      where: { id: runId, graphId: { not: null } },
      select: { graphId: true },
    });
    if (!run?.graphId) {
      return [];
    }
    const graph = await this.prisma.graphDefinition.findUnique({
      where: { id: run.graphId },
      select: { userId: true },
    });
    if (!graph || graph.userId !== userId) {
      return [];
    }
    const [nodeRows, llmRows, toolRows] = await Promise.all([
      this.prisma.graphRunNode.findMany({
        where: { runId },
        orderBy: { id: 'asc' },
      }),
      this.prisma.llmCallEvent.findMany({
        where: { graphRunId: runId },
        orderBy: { id: 'asc' },
      }),
      this.prisma.toolCallEvent.findMany({
        where: { graphRunId: runId },
        orderBy: { id: 'asc' },
      }),
    ]);
    return buildOtelSpanTree(
      nodeRows,
      llmRows,
      toolRows.map((row) => ({ ...row, ok: row.state === 'done' })),
    );
  }

  /** 健康度总览原始行集（automation/library 路由化批 2026-11-10）：
   *  since 起的本人 run（任务集 OR 图集，同 buildRunWhere 全量口径）
   *  精简行 desc 取 STAT_RUN_ROW_LIMIT 条 + error 任务行。时区敏感的
   *  日键聚合在客户端 computeStats 完成；行数上限防高频任务打爆 wire
   *  （desc 保最近——极端超限 trend 低估，挂账：server 侧预聚合） */
  async statsRaw(
    since: Date,
    userId: number,
  ): Promise<{
    runs: AutomationRunRecord[];
    errorTasks: Array<{ id: number; name: string; statusNote: string | null }>;
  }> {
    const ownedTasks = await this.prisma.automationTask.findMany({
      where: { userId },
      select: { id: true },
    });
    const ownedGraphIds = (
      await this.prisma.graphDefinition.findMany({
        where: { userId },
        select: { id: true },
      })
    ).map((row) => row.id);
    const STAT_RUN_ROW_LIMIT = 2000;
    const [rows, errorTasks] = await Promise.all([
      this.prisma.automationRun.findMany({
        where: {
          OR: [
            { taskId: { in: ownedTasks.map((row) => row.id) } },
            { graphId: { in: ownedGraphIds } },
          ],
          startedAt: { gte: since },
        },
        orderBy: { startedAt: 'desc' },
        take: STAT_RUN_ROW_LIMIT,
      }),
      this.prisma.automationTask.findMany({
        where: { userId, status: 'error' },
        select: { id: true, name: true, statusNote: true },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);
    return {
      runs: await hydrateRunNames(this.prisma, rows),
      errorTasks,
    };
  }
}

type RunOwnerKey = 'taskId' | 'graphId';
interface RunMaximum {
  ownerId: number;
  startedAt: Date;
}
interface RunAggregateRow {
  taskId?: number | null;
  graphId?: number | null;
  _max: { startedAt: Date | null };
}

function readRunMaxima(
  rows: RunAggregateRow[],
  ownerKey: RunOwnerKey,
): RunMaximum[] {
  return rows.flatMap((row) => {
    const ownerId = row[ownerKey];
    const startedAt = row._max.startedAt;
    return ownerId == null || !startedAt ? [] : [{ ownerId, startedAt }];
  });
}

function latestRunMap(
  rows: RunSummaryRow[],
  ownerKey: RunOwnerKey,
): Map<number, RunSummaryRow> {
  const result = new Map<number, RunSummaryRow>();
  for (const row of rows) {
    const ownerId = row[ownerKey];
    if (ownerId === null) continue;
    const current = result.get(ownerId);
    if (
      !current ||
      row.startedAt > current.startedAt ||
      (row.startedAt.getTime() === current.startedAt.getTime() &&
        row.id > current.id)
    ) {
      result.set(ownerId, row);
    }
  }
  return result;
}

function compareRunGroups(left: RunGroupRecord, right: RunGroupRecord): number {
  const leftStartedAt = left.latestRun?.startedAt;
  const rightStartedAt = right.latestRun?.startedAt;
  if (leftStartedAt && rightStartedAt) {
    return rightStartedAt.localeCompare(leftStartedAt);
  }
  if (leftStartedAt) return -1;
  if (rightStartedAt) return 1;
  return 0;
}

/** run 行批量补名（mirror listRuns 同款）：taskId 行联查任务名、图试运行
 * 行（taskId=null）联查图名补位 */
async function hydrateRunNames(
  prisma: PrismaService,
  rows: RunRow[],
): Promise<AutomationRunRecord[]> {
  const taskIds = rows
    .map((r) => r.taskId)
    .filter((id): id is number => id !== null);
  const graphIds = rows
    .filter((r) => r.taskId === null)
    .map((r) => r.graphId)
    .filter((id): id is number => id !== null);
  const [taskRows, graphRows] = await Promise.all([
    prisma.automationTask.findMany({
      where: { id: { in: taskIds } },
      select: { id: true, name: true },
    }),
    prisma.graphDefinition.findMany({
      where: { id: { in: graphIds } },
      select: { id: true, name: true },
    }),
  ]);
  const names = new Map(taskRows.map((t) => [t.id, t.name]));
  const graphNames = new Map(graphRows.map((g) => [g.id, g.name]));
  return rows.map((r) =>
    toRunRecordWire(
      r,
      r.taskId !== null
        ? (names.get(r.taskId) ?? '-')
        : (graphNames.get(r.graphId ?? -1) ?? '-'),
    ),
  );
}

/** DB 行 + 名 → 运行记录（CRUD 批 wire 精简面：剔 graphTrace——协议包
 * graph-contract.ts AutomationRunRecord 同源注释；与上方 runner 消费的
 * toRunRecord（含 graphTrace 全量面）按消费面区分命名） */
function toRunRecordWire(row: RunRow, taskName: string): AutomationRunRecord {
  return {
    id: row.id,
    taskId: row.taskId,
    taskName,
    graphId: row.graphId ?? undefined,
    workspaceId: row.workspaceId ?? undefined,
    sessionId: row.sessionId ?? undefined,
    attempt: row.attempt,
    triggerType: row.triggerType as TriggerType,
    status: row.status as RunStatus,
    durationMs: row.durationMs ?? undefined,
    promptTokens: row.promptTokens ?? undefined,
    completionTokens: row.completionTokens ?? undefined,
    error: row.error ?? undefined,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString(),
  };
}
