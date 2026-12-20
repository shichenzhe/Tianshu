/**
 * 运行记录查询通道（DR 批2 Task 1，spec 2026-12-19 DR35/DR36/DR66）：
 * uitest:runListAll——跨用例的运行查询，运行记录页（统计条 / 筛选 / 分页
 * 表格）的数据源；行 / 总数 / 分状态计数恒三条原生查询，都在 repo 的
 * listAllRuns。由 registerUitestIpc 末尾转调注册——Application 装配与
 * E2E 冒烟都只调 registerUitestIpc，通道集合对外仍是一个入口；本文件
 * 不 import uitest-ipc.ts（很重的装配模块，互引还会成环——uitest-ipc-batch
 * 同款）。
 * - 入参照两类先例（DR66）：纯查询一般只传 workspaceId 数字（同
 *   uitest:caseList）；本通道带一组筛选，取 input 对象形态——{ workspaceId,
 *   caseId?, status?, triggerType?, failureCategory?, from?, to?, search?,
 *   offset, limit }，出参 { rows, total, counts }（counts 按裁定 R-1 加在
 *   规格 DR66 的 { rows, total } 之外：统计条直接用，切换状态格时各格计数
 *   不变）。
 * - 字段走 ipc-args 手写校验，坏入参即抛（渲染层原样 toast 文案），在调
 *   仓储之前就被拒；可选键的形态是「没给就不落键」——filter 里不出现值
 *   为 undefined 的键，search 去首尾空格后为空按没给处理、同样不落键；
 *   from / to 收 ISO 字符串或 Date、非法即拒（R-4）；limit 取 1–200、
 *   offset 非负（R-5）。
 * - 归属在 repo 的 SQL 里（testRun 无 userId 列——经用例行按 userId +
 *   workspaceId 过滤）：别人的用例 id 当 caseId 传进来回空页，不报错、
 *   不泄露存在性。查询失败原样上抛（渲染层 toast），不吞成空页——空页
 *   会被读成「没有运行」。
 */
import { handleUser } from "../../../commons/ipc-user";
import {
  optionalIntId,
  optionalIsoDate,
  optionalString,
  requireFailureHint,
  requireIntId,
  requireRunListStatus,
  requireTriggerType,
} from "./ipc-args";
import UitestRepo, { type RunListFilter } from "./uitest.repo";

/** 一页最多取多少行（R-5）：limit 的上限 */
const RUN_LIST_LIMIT_MAX = 200;

const INVALID_LIMIT = `limit 必须为 1–${RUN_LIST_LIMIT_MAX} 的整数`;
const INVALID_OFFSET = "offset 必须为非负整数";

/** 通道入参的原始形状（渲染层的入参不信任——逐键手写校验后才进仓储） */
interface RunListInput {
  workspaceId?: unknown;
  caseId?: unknown;
  status?: unknown;
  triggerType?: unknown;
  failureCategory?: unknown;
  from?: unknown;
  to?: unknown;
  search?: unknown;
  offset?: unknown;
  limit?: unknown;
}

/** 闭区间 [min, max] 内的整数（limit / offset 共用；ipc-args 的优先级
 *  取值域同款判断） */
function inIntRange(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

/** 页大小（R-5）：1–200 的整数 */
function requireLimit(value: unknown): number {
  if (!inIntRange(value, 1, RUN_LIST_LIMIT_MAX)) {
    throw new Error(INVALID_LIMIT);
  }
  return value;
}

/** 偏移（R-5）：非负整数 */
function requireOffset(value: unknown): number {
  if (!inIntRange(value, 0, Number.MAX_SAFE_INTEGER)) {
    throw new Error(INVALID_OFFSET);
  }
  return value;
}

/** 可选键的统一形态：没给（undefined）、或解析结果为空（undefined——如只剩
 *  空格的搜索词）都回空对象、不落键；解析出值才回只含这一个键的对象——
 *  filter 里不出现值为 undefined 的键。计算键的对象字面量只能推成索引
 *  签名，键其实就是传入的 key——断言回具体键的类型 */
function optionalKey<K extends string, V>(
  key: K,
  value: unknown,
  parse: (raw: unknown) => V,
): Partial<Record<K, V>> {
  if (value === undefined) return {};
  const parsed = parse(value);
  return parsed === undefined
    ? {}
    : ({ [key]: parsed } as Partial<Record<K, V>>);
}

/** 搜索词：去首尾空格；只剩空格视为没给（不落键）——不拿空串去 LIKE */
function parseRunListSearch(value: unknown): string | undefined {
  const search = optionalString(value, "search")?.trim();
  return search ? search : undefined;
}

/** 七个筛选键：可选，没给就不落键（顺序即校验顺序） */
function parseRunListFilters(
  body: RunListInput,
): Omit<RunListFilter, "offset" | "limit"> {
  return {
    ...optionalKey("caseId", body.caseId, (v) => optionalIntId(v, "caseId")),
    ...optionalKey("status", body.status, requireRunListStatus),
    ...optionalKey("triggerType", body.triggerType, requireTriggerType),
    ...optionalKey("failureCategory", body.failureCategory, requireFailureHint),
    ...optionalKey("from", body.from, (v) => optionalIsoDate(v, "from")),
    ...optionalKey("to", body.to, (v) => optionalIsoDate(v, "to")),
    ...optionalKey("search", body.search, parseRunListSearch),
  };
}

/** 入参整体：workspaceId 必给；分页两个键必给；其余筛选键可选。没传
 *  对象（null / undefined / 非对象）一律按「缺 workspaceId」拒 */
function parseRunListInput(input: unknown): {
  workspaceId: number;
  filter: RunListFilter;
} {
  const body = (input ?? {}) as RunListInput;
  return {
    workspaceId: requireIntId(body.workspaceId, "workspaceId"),
    filter: {
      ...parseRunListFilters(body),
      offset: requireOffset(body.offset),
      limit: requireLimit(body.limit),
    },
  };
}

/** 注册运行记录查询通道（registerUitestIpc 末尾调一次）。handler 与其余
 *  通道一样写成 async：校验抛出的错以 rejected Promise 交回调用方（真实
 *  handleUser 的包装本来也是 async） */
export function registerUitestRunsIpc(): void {
  handleUser("uitest:runListAll", async (_event, userId, input: unknown) => {
    const body = parseRunListInput(input);
    return UitestRepo.listAllRuns(userId, body.workspaceId, body.filter);
  });
}
