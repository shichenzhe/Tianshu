// 迁移回填用的失败归类纯函数（uitest DR 批1 v20 回填三，2026-12-19）：
// 零 I/O、零 prisma 依赖——id 归一 / 按类别分组 / 分批 / 被跳过 id 的告警
// 在此单测（tests/infrastructure/run-failure-category.test.ts 直引，不必为
// 测它 mock prisma）；steps.ts 的 backfillRunFailureCategory 只负责取数与
// 写回。归类词表单源 @tianshu/core 的 classifyUitestFailure（七类 hint）。
import { classifyUitestFailure, type UitestFailureHint } from "@tianshu/core";

/** 写回批大小（steps.ts LEGACY_RUN_LINK_BATCH_SIZE 同值——单条
 *  UPDATE … IN (…) 的 id 个数上限） */
export const RUN_FAILURE_CATEGORY_BATCH_SIZE = 500;

/** 待归类的一行运行（取数 SQL 的返回形状）。id 的静态类型放宽为
 *  unknown：真 Prisma 裸查询对声明 INTEGER 的列返回 number，对无声明类型
 *  的整数结果返回 bigint——归一在 normalizeRunId，不押在驱动行为上 */
export interface RunFailureRow {
  id: unknown;
  error: string | null;
  detail: string | null;
}

export interface RunFailureGroups {
  /** 类别 → 该类别的运行 id（保持取数顺序） */
  idsByCategory: Map<UitestFailureHint, number[]>;
  /** 被跳过的原始 id（不合法，未归类）——调用方统一打日志，不留无痕丢行 */
  skippedIds: unknown[];
}

/** id 归一：bigint → number，再判安全整数；不合法返回 null */
function normalizeRunId(raw: unknown): number | null {
  const id = typeof raw === "bigint" ? Number(raw) : raw;
  return typeof id === "number" && Number.isSafeInteger(id) ? id : null;
}

/** 往类别桶追加一个 id（保持取数顺序；桶不存在则建）——就地 push，不复制数组 */
function addIdToCategory(
  idsByCategory: Map<UitestFailureHint, number[]>,
  category: UitestFailureHint,
  id: number,
): void {
  const ids = idsByCategory.get(category);
  if (ids) {
    ids.push(id);
  } else {
    idsByCategory.set(category, [id]);
  }
}

/**
 * 按失败类别分组：归类文本取运行级 error，没有则取第一条失败/异常步的
 * detail（`??` 与 Task 2 的 failureCategoryOf 同源——空串 error 不回落），
 * 两者皆空归 unknown。id 不合法的行跳过并交 skippedIds（一条坏行不该
 * 挡住升级，但也不能静默消失）。
 */
export function groupRunsByFailureCategory(
  runs: readonly RunFailureRow[],
): RunFailureGroups {
  const idsByCategory = new Map<UitestFailureHint, number[]>();
  const skippedIds: unknown[] = [];
  for (const run of runs) {
    const id = normalizeRunId(run.id);
    if (id === null) {
      skippedIds.push(run.id);
      continue;
    }
    const category = classifyUitestFailure(run.error ?? run.detail ?? "");
    addIdToCategory(idsByCategory, category, id);
  }
  return { idsByCategory, skippedIds };
}

/** 按批大小切分（每批拼一条 UPDATE … IN (…)）；空列表 → 零批，不会拼出
 *  空的 IN ()。批大小须为正整数：0 或负数会让循环步长不成正，非空列表
 *  死循环——前置守卫挡在循环之前（DR 批1 终审修复；目前没有调用方传
 *  size，缺省值是常量） */
export function chunkRunIds(
  ids: readonly number[],
  size: number = RUN_FAILURE_CATEGORY_BATCH_SIZE,
): number[][] {
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error(`chunkRunIds：批大小须为正整数，收到 ${size}`);
  }
  const batches: number[][] = [];
  for (let start = 0; start < ids.length; start += size) {
    batches.push(ids.slice(start, start + size));
  }
  return batches;
}

/** 被跳过的 id 有则告警（console.warn——迁移层同 registry.ts /
 *  prisma-client.ts 的直接 console 先例；不引 Log：其导入即装配数据根与
 *  winston 文件传输，会让所有 import steps.ts 的测试凭添副作用）。没有
 *  被跳过的 id 不打日志——正常路径零输出 */
export function warnSkippedRunIds(skippedIds: readonly unknown[]): void {
  if (skippedIds.length === 0) return;
  console.warn(
    `[migration v20] 失败归类回填跳过 ${skippedIds.length} 个 id 非法的运行（未归类），原始 id：`,
    skippedIds,
  );
}
