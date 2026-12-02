/** 远程适配器·automation 域——自 remote-catalog.ts 按域拆出（2026-12-02），
 * 内容逐字迁移零行为变化；remote-catalog.ts re-export 保老 import 链 */
import RemoteGraphApi, {
  type RemoteTaskRecord,
} from "../../server/api/graph.api";
import { AutomationStats, computeStats } from "@tianshu/core/automation-stats";
import {
  AutomationRunDetail,
  RunGroupRecord,
  RunSessionResult,
} from "@tianshu/protocol";
import {
  RunPage,
  TaskCreateParams,
  TaskRecord,
} from "../../automation/api/automation.api";
import {
  toTaskSaveParams,
  type RemoteTaskSaveParams,
} from "../../server/api/graph.api";

/** RemoteTaskRecord → TaskRecord（同构直转；catchUpLimit server toDto
 * 兜 1 不可缺） */
function toTaskRecord(row: RemoteTaskRecord): TaskRecord {
  return {
    ...row,
    catchUpLimit: row.catchUpLimit ?? 1,
  };
}

const AUTOMATION_LIST_PAGE_SIZE = 200;

/** 任务列表全量拉取（任务页 list 无分页语义——大页续页到取完） */
export async function remoteAutomationList(
  connId: string,
): Promise<TaskRecord[]> {
  const records: RemoteTaskRecord[] = [];
  let page = 1;
  for (;;) {
    const result = await RemoteGraphApi.automationList(
      { page, pageSize: AUTOMATION_LIST_PAGE_SIZE },
      connId,
    );
    records.push(...result.records);
    if (records.length >= result.total || result.records.length === 0) {
      break;
    }
    page += 1;
  }
  return records.map(toTaskRecord);
}

/** TaskCreateParams → save 全量载荷（schedule 已是对象直传；编辑保存
 * 不携 enabled——server Ruling 14 缺省不动，与桌面 update 不碰启停一致；
 * create 携 enabled: true 对齐桌面建任务缺省启用） */
function toAutomationSaveWire(
  params: TaskCreateParams,
  id?: number,
): RemoteTaskSaveParams {
  return {
    ...(id !== undefined ? { id } : {}),
    name: params.name,
    prompt: params.prompt,
    workspaceId: params.workspaceId,
    modelId: params.modelId,
    temperature: params.temperature,
    targetKind: params.targetKind,
    graphId: params.graphId,
    eventJson: params.eventJson,
    schedule: params.schedule as unknown as Record<string, unknown>,
    scheduleText: params.scheduleText,
    startAt: params.startAt,
    endAt: params.endAt,
    missedPolicy: params.missedPolicy,
    catchUpLimit: params.catchUpLimit,
    accessMode: params.accessMode,
    templateSlug: params.templateSlug,
    projectId: params.projectId,
    enabled: true,
  };
}

export async function remoteAutomationSave(
  params: TaskCreateParams,
  id: number | undefined,
  connId: string,
): Promise<TaskRecord> {
  const row = await RemoteGraphApi.automationSave(
    toAutomationSaveWire(params, id),
    connId,
  );
  return toTaskRecord(row);
}

/** 启停：无 toggle 端点——查行后 save 全量携翻转 enabled（Ruling 12） */
export async function remoteAutomationToggle(
  id: number,
  enabled: boolean,
  connId: string,
): Promise<TaskRecord> {
  const tasks = await remoteAutomationList(connId);
  const row = tasks.find((t) => t.id === id);
  if (!row) {
    throw new Error("AUTOMATION_NOT_FOUND");
  }
  const saved = await RemoteGraphApi.automationSave(
    toTaskSaveParams(row, enabled),
    connId,
  );
  return toTaskRecord(saved);
}

export async function remoteAutomationDelete(
  ids: number[],
  connId: string,
): Promise<void> {
  await RemoteGraphApi.automationDelete(ids, connId);
}

/** 手动触发一次（202 受理，结果经 automation.changed 事件刷新） */
export async function remoteAutomationRunNow(
  id: number,
  connId: string,
): Promise<void> {
  await RemoteGraphApi.automationRunNow(id, connId);
}

/** 任务口径运行历史（wire = AutomationRunRecord 剔 graphTrace 精简面，
 * 与 RunRecord 同构直断——同 remoteGraphRuns 先例） */
export async function remoteAutomationRuns(
  page: number,
  taskId: number | undefined,
  status:
    "running" | "success" | "failed" | "skipped" | "interrupted" | undefined,
  connId: string,
): Promise<RunPage> {
  const result = await RemoteGraphApi.automationRuns(
    page,
    connId,
    taskId,
    status,
  );
  return {
    total: result.total,
    items: result.items as RunPage["items"],
  };
}

export async function remoteAutomationRunGroups(
  connId: string,
): Promise<RunGroupRecord[]> {
  return RemoteGraphApi.automationRunGroups(connId);
}

export async function remoteAutomationRunById(
  runId: number,
  connId: string,
): Promise<AutomationRunDetail> {
  return RemoteGraphApi.automationRunById(runId, connId);
}

export async function remoteAutomationEnsureRunSession(
  runId: number,
  workspaceId: number | undefined,
  connId: string,
): Promise<RunSessionResult> {
  return RemoteGraphApi.automationEnsureRunSession(runId, workspaceId, connId);
}

/** 健康度总览（挂账收口 2026-11-10）：拉原始行集（7 天窗口，server 不
 * 做时区假设）→ computeStats 客户端聚合（core 单源，时区口径与桌面
 * 主进程 IPC 完全一致）；rollups 缺省空——server 无 automationStat
 * dailyRollup，趋势由存留 run 行聚合（无保留策略裁剪，口径完整） */
export async function remoteAutomationStats(
  connId: string,
): Promise<AutomationStats> {
  const TREND_DAYS = 7;
  const since = new Date(Date.now() - TREND_DAYS * 24 * 60 * 60 * 1000);
  const raw = await RemoteGraphApi.automationStatsRaw(
    since.toISOString(),
    connId,
  );
  return computeStats(
    raw.runs.map((row) => ({
      id: row.id,
      status: row.status as "running" | "success" | "failed" | "skipped",
      error: row.error,
      startedAt: new Date(row.startedAt),
      name: row.taskName,
      ...(row.graphId !== undefined && row.graphId !== null
        ? { graphId: row.graphId }
        : {}),
    })),
    raw.errorTasks.map((task) => ({
      id: task.id,
      name: task.name,
      statusNote: task.statusNote ?? "",
    })),
    new Date(),
  );
}
