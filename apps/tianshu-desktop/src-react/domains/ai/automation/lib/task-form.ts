// src-react/domains/ai/automation/lib/task-form.ts
/**
 * 任务表单纯函数(弹窗/详情页共享):初值/脏检测/参数组装/可提交判定。
 * t 注入保持可测(不依赖 react-i18next);日期口径与原弹窗一致:
 * TaskRecord 的 ISO 串按本地时区 format 回显,DatePicker 的 yyyy-MM-dd
 * 串按本地零点解析(见 buildTaskParams)。项目预设(子系统 E):
 * source.project 锁定 template/空初值的空间与项目归属,buildTaskParams
 * 恒输出 projectId(null = 全局任务,未选项目的 AI 模块路径同值)。
 * Task 15:执行体扩展 prompt|graph + 事件触发草稿(eventJson 序列化与
 * 编辑回填,taskFinished 允许 targetId 暂缺由校验拦截提交)。
 */
import { format } from "date-fns";
import { z } from "zod";
import type {
  AccessMode,
  EventTriggerConfig,
  TaskCreateParams,
  TaskRecord,
  TemplateRecord,
  UitestTarget,
} from "../api/automation.api";
import { scheduleSchema, type ScheduleConfig } from "../api/schedule.schema";
import { camelSlug } from "./camel-slug";
import {
  describeMissedPolicy,
  describeSchedule,
  describeValidity,
  validateSchedule,
} from "./schedule-text";

/** i18n t 函数形状(与 schedule-text.ts 一致) */
export type TFunc = (key: string, opts?: Record<string, unknown>) => string;

/** 事件触发编辑草稿:taskFinished 允许 targetId 暂缺(目标必选校验
 * 拦截提交),补齐后与 EventTriggerConfig 结构等价(序列化见 toEventJson) */
export type EventTriggerDraft =
  | { source: "appStarted" }
  | {
      source: "taskFinished";
      targetType: "task" | "graph";
      targetId?: number;
      on: "success" | "failed" | "any";
    };

/** 执行体/事件触发校验码(错误文案展示用,"ok" 表示通过) */
export type TaskFormValidation =
  | "ok"
  | "graphMissing"
  | "uitestCaseIds"
  | "eventTargetMissing"
  | "eventSelfReference";

/**
 * uitest 目标草稿 zod 校验（uitest 二期 Review Focus 1 前端面）：caseIds
 * min 1 + 整数元素——与 electron uitest-batch.ts 解析 schema 同口径（min 1
 * 拒空选，int 拒脏数据）；failFast/observe .default(false) 同后端口径——
 * 缺布尔的存量行（手写 DB 数据）parse 回填 false 不回落空草稿（Minor 2）。
 */
export const uitestTargetDraftSchema = z.object({
  caseIds: z.array(z.number().int()).min(1),
  failFast: z.boolean().default(false),
  observe: z.boolean().default(false),
  // EN2 调度覆盖层（工程版批 1）：编辑 UI 产生面后置（批 7），但外部来源
  // 落的 varsOverride 经编辑往返不得被 zod strip 剥键——可选位与 electron
  // uitestTargetSchema 同口径（缺席不带键）
  varsOverride: z.record(z.string(), z.string()).optional(),
});

/** uitest 目标空草稿（新建初值/回填非法兜底——空选由校验拦截提交） */
export const EMPTY_UITEST_TARGET: UitestTarget = {
  caseIds: [],
  failFast: false,
  observe: false,
};

/** TaskRecord.uitestTargetJson → 草稿（缺失/非法 JSON/结构不合一律回落
 * 空草稿，编辑态不炸；空选经 zod 校验拦截提交，与 parseEventDraft 同款
 * 防御口径） */
export function parseUitestTargetDraft(
  uitestTargetJson: string | null | undefined,
): UitestTarget {
  if (!uitestTargetJson) {
    return { ...EMPTY_UITEST_TARGET };
  }
  try {
    const raw: unknown = JSON.parse(uitestTargetJson);
    const parsed = uitestTargetDraftSchema.safeParse(raw);
    return parsed.success ? parsed.data : { ...EMPTY_UITEST_TARGET };
  } catch {
    return { ...EMPTY_UITEST_TARGET };
  }
}

/** 工作空间切换时清空已选用例草稿（仅 caseIds，failFast/observe 为
 * kind 级偏好不随空间重置——T5 review Important 1：执行面 loadCase 无
 * 空间过滤，残留 id 静默跨空间执行且换轨后不可见不可取消） */
export function withClearedCaseIds(target: UitestTarget): UitestTarget {
  return { ...target, caseIds: [] };
}

/** 任务表单值:弹窗与详情页共用的受控状态形状 */
export interface TaskFormValues {
  name: string;
  prompt: string;
  modelId: number | null;
  temperature: number;
  workspaceId: number | null;
  /** 所属项目 id(项目预设注入/任务回填);null = 全局任务 */
  projectId?: number | null;
  missedPolicy: "skip" | "catchUpOnce";
  /** 错过补跑上限(missedPolicy=catchUpOnce 生效,缺省 1;批3A) */
  catchUpLimit: number;
  schedule: ScheduleConfig | null;
  validity: { startAt?: string; endAt?: string };
  accessMode: AccessMode;
  templateSlug?: string;
  /** 执行体:prompt 单模型 | graph 编排 | uitest 定时回归(spec §7) */
  targetKind: "prompt" | "graph" | "uitest";
  /** targetKind=graph 时指向编排图;prompt 任务为 null */
  graphId: number | null;
  /** targetKind=uitest 目标草稿(R15 显式快照;勾选序即 caseIds 序) */
  uitestTarget: UitestTarget;
  /** 事件触发配置(null=未配置;taskFinished 草稿目标未选不可提交) */
  eventTrigger: EventTriggerDraft | null;
}

const DEFAULT_SCHEDULE: ScheduleConfig = {
  mode: "periodic",
  kind: "daily",
  time: "09:00",
};

/** TaskRecord.eventJson → 编辑草稿(缺失/非法 JSON 回落 null,编辑态不炸) */
export function parseEventDraft(
  eventJson: string | null | undefined,
): EventTriggerDraft | null {
  if (!eventJson) {
    return null;
  }
  try {
    const raw = JSON.parse(eventJson) as Partial<EventTriggerConfig>;
    if (raw.source === "appStarted") {
      return { source: "appStarted" };
    }
    if (
      raw.source === "taskFinished" &&
      (raw.targetType === "task" || raw.targetType === "graph") &&
      typeof raw.targetId === "number" &&
      (raw.on === "success" || raw.on === "failed" || raw.on === "any")
    ) {
      return {
        source: "taskFinished",
        targetType: raw.targetType,
        targetId: raw.targetId,
        on: raw.on,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** 事件草稿 → eventJson 序列(null/目标未选 → undefined=不配置事件触发) */
export function toEventJson(
  draft: EventTriggerDraft | null,
): string | undefined {
  if (!draft || draft.source === "appStarted") {
    return draft ? JSON.stringify({ source: "appStarted" }) : undefined;
  }
  return draft.targetId
    ? JSON.stringify({
        source: "taskFinished",
        targetType: draft.targetType,
        targetId: draft.targetId,
        on: draft.on,
      })
    : undefined;
}

/**
 * 表单初值,优先级 task > template > 空(与弹窗原 open 初始化一致)。
 * task 日期为 UTC ISO(repo toISOString),validity 消费方按本地日期
 * slice(0,10) 解释,须 date-fns format 本地化回显,否则回显漂移一天
 * 且保存循环累积。project 预设仅作用于 template/空分支(锁定空间与
 * 项目归属);task 回填分支始终取任务自身字段,不受预设影响。
 */
export function buildInitialValues(
  source: {
    task?: TaskRecord;
    template?: TemplateRecord;
    /** 项目预设:template/空初值锁定 workspaceId/projectId */
    project?: { id: number; workspaceId: number };
  },
  t: TFunc,
): TaskFormValues {
  if (source.task) {
    const e = source.task;
    return {
      name: e.name,
      prompt: e.prompt,
      modelId: e.modelId,
      temperature: e.temperature ?? 0.7,
      workspaceId: e.workspaceId,
      projectId: e.projectId ?? null,
      missedPolicy: e.missedPolicy,
      catchUpLimit: e.catchUpLimit ?? 1,
      schedule: JSON.parse(e.scheduleJson) as ScheduleConfig,
      validity: {
        startAt: e.startAt
          ? format(new Date(e.startAt), "yyyy-MM-dd")
          : undefined,
        endAt: e.endAt ? format(new Date(e.endAt), "yyyy-MM-dd") : undefined,
      },
      accessMode: e.accessMode,
      templateSlug: e.templateSlug,
      // uitest 二期：三值判别透传（未知值兜底 prompt，与 repo 行映射同口径）
      targetKind:
        e.targetKind === "uitest"
          ? "uitest"
          : e.targetKind === "graph"
            ? "graph"
            : "prompt",
      graphId: e.graphId ?? null,
      uitestTarget: parseUitestTargetDraft(e.uitestTargetJson),
      eventTrigger: parseEventDraft(e.eventJson),
    };
  }
  const base: TaskFormValues = {
    name: "",
    prompt: "",
    modelId: null,
    temperature: 0.7,
    workspaceId: source.project?.workspaceId ?? null,
    projectId: source.project?.id ?? null,
    missedPolicy: "skip",
    catchUpLimit: 1,
    schedule: DEFAULT_SCHEDULE,
    validity: {},
    accessMode: "default",
    targetKind: "prompt",
    graphId: null,
    uitestTarget: { ...EMPTY_UITEST_TARGET },
    eventTrigger: null,
  };
  if (source.template) {
    return {
      ...base,
      name: t(
        `chat:automation.templateData.${camelSlug(source.template.slug)}.title`,
      ),
      prompt: source.template.prompt,
      temperature: source.template.temperature,
      schedule: JSON.parse(source.template.scheduleJson) as ScheduleConfig,
      templateSlug: source.template.slug,
    };
  }
  return base;
}

/** 表单快照串(脏检测依据):相同值同串,任一字段变化必变串 */
export function serializeForm(v: TaskFormValues): string {
  return JSON.stringify([
    v.name.trim(),
    v.prompt,
    v.modelId,
    v.temperature,
    v.workspaceId,
    v.missedPolicy,
    v.catchUpLimit,
    v.schedule,
    v.validity,
    v.accessMode,
    v.templateSlug,
    v.targetKind,
    v.graphId,
    v.uitestTarget,
    v.eventTrigger,
  ]);
}

/** scheduleText 补跑段(批3A):catchUpOnce 追加「错过补跑最多 N 次」,skip 空 */
function describeMissedPolicySegment(v: TaskFormValues, t: TFunc): string {
  const segment = describeMissedPolicy(v.missedPolicy, v.catchUpLimit, t);
  return segment ? ` · ${segment}` : "";
}

/** 表单值 → 创建/更新参数(弹窗提交与详情页保存共用) */
export function buildTaskParams(v: TaskFormValues, t: TFunc): TaskCreateParams {
  const schedule = v.schedule as ScheduleConfig;
  // graph 任务:模型在各节点,prompt 清空/modelId=0 占位并携带 graphId
  // (与后端 buildTaskData 同口径);uitest 任务(uitest 二期 R16)零 LLM:
  // prompt 清空(后端落自动描述串)/modelId=0 哨兵、恒带 uitestTargetJson
  // 全量快照面(update 全量语义漏传会清空——编辑回填即解析自任务行);
  // prompt 任务不带 graphId(后端恒置 null)
  const graph = v.targetKind === "graph";
  const uitest = v.targetKind === "uitest";
  return {
    name: v.name.trim(),
    prompt: graph || uitest ? "" : v.prompt,
    workspaceId: v.workspaceId!,
    // 项目归属(子系统 E):null = 全局任务;AI 模块路径未选项目时同值
    projectId: v.projectId ?? null,
    modelId: graph || uitest ? 0 : v.modelId!,
    temperature: v.temperature,
    targetKind: v.targetKind,
    graphId: graph ? v.graphId! : undefined,
    uitestTargetJson: uitest ? JSON.stringify(v.uitestTarget) : undefined,
    eventJson: toEventJson(v.eventTrigger),
    schedule,
    scheduleText: `${describeSchedule(schedule, t)} · ${describeValidity(
      v.validity,
      t,
    )}${describeMissedPolicySegment(v, t)}`,
    // DatePicker 日期串按本地零点解析(new Date("YYYY-MM-DD") 会按 UTC
    // 解析,时区错位导致「当天开始」被误判过期)
    startAt: v.validity.startAt
      ? new Date(`${v.validity.startAt.slice(0, 10)}T00:00:00`).toISOString()
      : undefined,
    endAt: v.validity.endAt
      ? new Date(`${v.validity.endAt.slice(0, 10)}T23:59:59`).toISOString()
      : undefined,
    missedPolicy: v.missedPolicy,
    catchUpLimit: v.missedPolicy === "catchUpOnce" ? v.catchUpLimit : 1,
    accessMode: v.accessMode,
    templateSlug: v.templateSlug,
  };
}

/**
 * 执行体/事件触发校验(spec §9 表单防呆):graph 任务 graphId 必选;
 * taskFinished 目标必选;自引用拦截——目标任务=编辑任务自身(新建无
 * id 恒过),目标图=本任务执行图(create/edit 同拦,与后端
 * assertNoSelfReference 同口径)。
 */
export function validateTaskForm(
  v: TaskFormValues,
  /** 编辑态任务 id(自引用拦截);新建缺省不拦任务自引用 */
  selfTaskId?: number,
): TaskFormValidation {
  if (v.targetKind === "graph" && !v.graphId) {
    return "graphMissing";
  }
  // uitest 任务(uitest 二期 Review Focus 1):目标快照必含 ≥1 个 caseId
  // (zod min 1,与 electron 解析 schema 同口径)
  if (
    v.targetKind === "uitest" &&
    !uitestTargetDraftSchema.safeParse(v.uitestTarget).success
  ) {
    return "uitestCaseIds";
  }
  const ev = v.eventTrigger;
  if (!ev || ev.source === "appStarted") {
    return "ok";
  }
  if (!ev.targetId) {
    return "eventTargetMissing";
  }
  if (
    ev.targetType === "task" &&
    selfTaskId !== undefined &&
    ev.targetId === selfTaskId
  ) {
    return "eventSelfReference";
  }
  if (
    ev.targetType === "graph" &&
    v.targetKind === "graph" &&
    v.graphId !== null &&
    ev.targetId === v.graphId
  ) {
    return "eventSelfReference";
  }
  return "ok";
}

/**
 * 可提交判定:name 非空、执行体齐备(prompt 任务 prompt/模型已选,
 * graph 任务 graphId 已选,uitest 任务 caseIds ≥1)、空间已选、调度配置
 * 合法(scheduleSchema + validateSchedule)、执行体/事件校验通过
 * (validateTaskForm)。
 * startAtUnchanged:编辑未改开始日期视为维持原任务生命周期,跳过
 * 创建期防倒流校验(运行中任务已过 startAt,否则编辑任意字段都会
 * 被 errTimeInPast 卡死)。
 */
export function canSubmitForm(
  v: TaskFormValues,
  now: Date,
  startAtUnchanged: boolean,
  /** 编辑态任务 id(事件目标任务自引用拦截) */
  selfTaskId?: number,
): boolean {
  const parsed = scheduleSchema.safeParse(v.schedule);
  const validity = startAtUnchanged
    ? { ...v.validity, startAt: undefined }
    : v.validity;
  const targetOk =
    v.targetKind === "graph"
      ? Boolean(v.graphId)
      : v.targetKind === "uitest"
        ? // zod caseIds min 1(Review Focus 1 前端面)
          uitestTargetDraftSchema.safeParse(v.uitestTarget).success
        : Boolean(v.prompt.trim() && v.modelId);
  return Boolean(
    v.name.trim() &&
    targetOk &&
    v.workspaceId &&
    parsed.success &&
    validateSchedule(parsed.success ? v.schedule : null, validity, now) ===
      "ok" &&
    validateTaskForm(v, selfTaskId) === "ok",
  );
}
