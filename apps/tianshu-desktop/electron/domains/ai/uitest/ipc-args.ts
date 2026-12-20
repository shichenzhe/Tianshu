/**
 * uitest IPC 入参校验助手（DR 批1 Task 4）：requireIntId / requireNonEmptyString
 * / optionalString 三个助手从 uitest-ipc.ts 原样搬来导出——目录与本地字段
 * 七通道（uitest-ipc-organize.ts）与主通道文件共用一份；另加批量通道的
 * requireCaseIds。DR 批1 Task 5：优先级取值域的两个外壳（requirePriority /
 * requirePriorityOrNull——新建用例与批量改优先级共用同一份取值域判断）与
 * 可选 id 的 optionalIntId / optionalIntIdOrNull。本模块零依赖（不引 prisma/
 * electron），只做「不信任渲染层入参」的手写校验：坏入参即抛，渲染层原样
 * toast 文案（requireIntId 族口径）。DR 批1 终审修复：另收编 describeCause
 * （异常的消息文本）——uitest-ipc.ts / uitest-tools.ts / case-batch-run.ts
 * 此前各有一份逐字相同的文件内私有副本；它不是校验，放在这里只因为本模块
 * 零依赖（case-batch-run 的零 Electron 依赖不因此破例）。
 * DR 批2 Task 1（DR36/DR66）：运行记录查询通道 uitest:runListAll 的取值域
 * 三个外壳（requireRunListStatus / requireTriggerType / requireFailureHint
 * ——共用的 requireOneOf 按取值数组拼报错文案，取值域与提示不分家）与可选
 * 时间 optionalIsoDate。UitestFailureHint 只有类型导入（import type），模块
 * 仍是零运行时依赖。
 * DR 批2 Task 2（DR37/DR66）：清理旧记录通道 uitest:runPrune 的两个助手
 * ——beforeDays 的取值域 requirePruneDays（30 / 90 / 180，R-6；requireOneOf
 * 自此也收数字值集——类型判定按取值数组的元素类型）与布尔 requireBoolean。
 */

import type { UitestFailureHint } from "@tianshu/core/uitest/failure-classify";

export function requireIntId(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${label} 必须为整数`);
  }
  return value;
}

/** 可选 id 字段校验（可选键的形态：没给就不落键）：undefined 直通；null 与
 *  非整数抛错（要表示「没有」就不传该键——folderCreate 的 parentId 同口径） */
export function optionalIntId(
  value: unknown,
  label: string,
): number | undefined {
  return value === undefined ? undefined : requireIntId(value, label);
}

/** 可选且可为 null 的 id 字段校验（uitest:caseDuplicate 的 folderId）：不传与
 *  null 都直通、由仓储区分语义（照抄源目录 / 放到未分组）；其余须为整数 */
export function optionalIntIdOrNull(
  value: unknown,
  label: string,
): number | null | undefined {
  return value === null ? null : optionalIntId(value, label);
}

/** 可选字符串字段校验（undefined 直通；非字符串抛错） */
export function optionalString(
  value: unknown,
  label: string,
): string | undefined {
  if (value !== undefined && typeof value !== "string") {
    throw new Error(`${label} 必须为字符串`);
  }
  return value as string | undefined;
}

/** 非空字符串校验（connId/centralCaseId 等） */
export function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} 必须为非空字符串`);
  }
  return value;
}

/** 批量通道一次最多操作的用例数：仓储按 id 个数生成 IN 占位符，上限把
 *  绑定参数个数钉在安全范围内（DR 批1 Review Focus 2——一次选中过多要
 *  明确报错，而不是让语句撑爆 SQLite 的绑定参数上限） */
const CASE_IDS_MAX = 500;

const INVALID_CASE_IDS = "caseIds 必须为非空整数数组";

/**
 * 批量通道的 caseIds（caseSetFolder / caseSetPriority / caseSetEnabled，批量
 * 运行 uitest:runMany 也过这一道——上限对批量运行同样生效）：非空整数数组，
 * 去重保序（Set 的迭代序即首次出现序）。上限按去重后的个数算——真正进
 * SQL 的只有去重后的 id；超过上限抛的文案渲染层直接 toast。
 */
export function requireCaseIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(INVALID_CASE_IDS);
  }
  const ids = [...new Set(value)];
  if (ids.some((item) => !Number.isInteger(item))) {
    throw new Error(INVALID_CASE_IDS);
  }
  if (ids.length > CASE_IDS_MAX) {
    throw new Error(`一次最多操作 ${CASE_IDS_MAX} 个用例`);
  }
  return ids;
}

/** 用例优先级的取值域上限（0–3 对应 P0–P3；testCase.priority 列） */
const PRIORITY_MAX = 3;

const INVALID_PRIORITY = "priority 必须为 0–3";

/** 优先级取值域（两个外壳共用这一份判断）：0–3 的整数 */
function inPriorityRange(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= PRIORITY_MAX
  );
}

/** 优先级入参，可选键的形态（新建用例 uitest:caseCreate）：调用处先判
 *  「没给」，给了就必须是 0–3 的整数。null 不算「未设置」——未设置就不传
 *  该键（列默认即 null） */
export function requirePriority(value: unknown): number {
  if (!inPriorityRange(value)) {
    throw new Error(INVALID_PRIORITY);
  }
  return value;
}

/** 优先级入参，必给键的形态（批量改优先级 uitest:caseSetPriority）：0–3 的
 *  整数，或 null=未设置/清除 */
export function requirePriorityOrNull(value: unknown): number | null {
  if (value === null) return null;
  if (!inPriorityRange(value)) {
    throw new Error(`${INVALID_PRIORITY} 或 null`);
  }
  return value;
}

/** 运行状态值集（testRun.status 列；运行记录页状态格的取值，DR35） */
export const RUN_LIST_STATUSES = [
  "running",
  "passed",
  "failed",
  "error",
] as const;
export type RunListStatus = (typeof RUN_LIST_STATUSES)[number];

/** 触发方式值集（testRun.triggerType 列；与仓储 createRun 的入参同值） */
const TRIGGER_TYPES = ["replay", "ai", "heal", "schedule"] as const;

/** 失败归类值集（testRun.failureCategory 列，DR60）——satisfies 钉住每个
 *  字面量都是 core 的 UitestFailureHint（写错一个字面量编译期就报） */
const FAILURE_HINTS = [
  "assertion",
  "timeout",
  "network",
  "navigation",
  "selector",
  "credential",
  "unknown",
] as const satisfies ReadonlyArray<UitestFailureHint>;

/** 取值域校验（上面三个值集与清理天数共用）：不在值集里抛「<label> 必须为
 *  a / b / c」——文案按取值数组拼，取值域改了提示跟着变。类型按取值数组
 *  首个元素的类型判：字符串值集拒数字，数字值集拒字符串（"30" 不等于 30） */
function requireOneOf<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  label: string,
): T {
  if (typeof value !== typeof allowed[0] || !allowed.includes(value as T)) {
    throw new Error(`${label} 必须为 ${allowed.join(" / ")}`);
  }
  return value as T;
}

export function requireRunListStatus(value: unknown): RunListStatus {
  return requireOneOf(value, RUN_LIST_STATUSES, "status");
}

export function requireTriggerType(
  value: unknown,
): "replay" | "ai" | "heal" | "schedule" {
  return requireOneOf(value, TRIGGER_TYPES, "triggerType");
}

export function requireFailureHint(value: unknown): UitestFailureHint {
  return requireOneOf(value, FAILURE_HINTS, "failureCategory");
}

/** 可选时间（运行记录查询的 from / to，R-4）：undefined 直通；Date 实例与
 *  可解析的字符串回 Date，解不出的（Invalid Date、NaN）抛「<label> 必须为
 *  合法时间」；其余类型同抛——null 不算「没给」（不设边界就不传该键） */
export function optionalIsoDate(
  value: unknown,
  label: string,
): Date | undefined {
  if (value === undefined) return undefined;
  const parsed =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : null;
  if (parsed === null || Number.isNaN(parsed.getTime())) {
    throw new Error(`${label} 必须为合法时间`);
  }
  return parsed;
}

/** 清理旧记录的「早于 N 天」取值域（DR37/R-6——对话框的三个选项，不收别的） */
const PRUNE_DAYS = [30, 90, 180] as const;

export function requirePruneDays(value: unknown): (typeof PRUNE_DAYS)[number] {
  return requireOneOf(value, PRUNE_DAYS, "beforeDays");
}

/** 布尔字段校验（DR 批2 Task 2）：必给——缺、null、字符串化的 "true" 都拒；
 *  「没给」不等于 false */
export function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${label} 必须为布尔值`);
  }
  return value;
}

/** 异常的消息文本（非 Error 取 String）——错误文案拼装时的单份口径
 *  （uitest-ipc.ts / uitest-tools.ts / case-batch-run.ts 共用） */
export function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
