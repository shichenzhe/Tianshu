// src-react/domains/ai/uitest/api/wire-date.ts
/**
 * IPC 回参里的日期列（DR 批4 Task 6 自 uitest.api.ts 原样搬出，概览封装共用）：
 * 主进程原样透传 prisma Date——结构化克隆到达是 Date 实例，JSON 中转是字符串；
 * api 边界统一归一成 ISO 字符串（automation / orchestration 域同口径，视图层
 * 直接 dayjs / 格式化）。
 */

/** IPC 回参里的日期列：结构化克隆到达是 Date 实例，JSON 中转是字符串——两种都归一成 ISO */
export type WireDate = Date | string;

/** 日期归一 ISO（两种 wire 形状统一出口）；带时区的字符串归一到 UTC */
export function iso(value: WireDate): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}
