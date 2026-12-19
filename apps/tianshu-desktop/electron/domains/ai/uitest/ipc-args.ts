/**
 * uitest IPC 入参校验助手（DR 批1 Task 4）：requireIntId / requireNonEmptyString
 * / optionalString 三个助手从 uitest-ipc.ts 原样搬来导出——目录与本地字段
 * 七通道（uitest-ipc-organize.ts）与主通道文件共用一份；另加批量通道的
 * requireCaseIds。本模块零依赖（不引 prisma/electron），只做「不信任渲染层
 * 入参」的手写校验：坏入参即抛，渲染层原样 toast 文案（requireIntId 族口径）。
 */

export function requireIntId(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${label} 必须为整数`);
  }
  return value;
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
 * 批量通道的 caseIds（caseSetFolder / caseSetPriority / caseSetEnabled）：
 * 非空整数数组，去重保序（Set 的迭代序即首次出现序）。上限按去重后的
 * 个数算——真正进 SQL 的只有去重后的 id；超过上限抛的文案渲染层直接
 * toast。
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
