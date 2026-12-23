// src-react/domains/ai/uitest/lib/run-list.ts
/**
 * 运行记录页查询纯函数库（DR 批2 Task 4；规格 2026-12-19 DR35、DR36，裁定
 * R-22）：筛选放 URL 查询参数（status / trigger / range / q / page）——进运行
 * 结果页再返回是这个页面的主路径，筛选不在 URL 里就会在返回时丢。
 * - parseRunListQuery / toRunListSearchParams 互逆：等于缺省值的键不写；读
 *   回来对不认识的取值一律回落缺省、不抛（URL 可以被手改；页码有上界
 *   MAX_RUNS_PAGE）。
 * - toRunListInput 把页面查询翻成通道入参：服务端分页每页 50，时间下界按
 *   「今天 / 近 7 天 / 近 30 天」从 now 算；等于缺省的可选键不落（与主进程
 *   「没给就不落键」的约定一致——对象里不写值为 undefined 的键）。
 * - runChips 是统计条的五格（全部 / 通过 / 失败 / 异常 / 运行中），计数直接
 *   取通道出参的 counts（R-1：切换状态格时各格计数不变，不用再发查询）。
 * - RUN_CHIPS / RUN_RANGES / TRIGGER_TYPES 是三个取值全集（解析 URL 时的白名单），
 *   导出给运行记录页与工具条画下拉、把统计条的 key 翻回状态格（Task 8 修复轮 1：
 *   此前工具条与页面各抄一份）。
 * - RUNS_PATH 是运行记录页的路由路径：运行结果页的「返回运行记录」、概览「最近运行」
 *   卡的「查看全部」从这里取；表格行链接等进结果页的入口经下面的 runLocation 间接取
 *   （Task 8 修复轮 2：此前三个文件各抄一份）。
 * - runLocation 是进运行结果页的单份地址构造器（DR 批4 修复波 C2-5；与
 *   lib/case-detail-route 的 toCasePath 对称）：契约——渲染层进结果页的每个入口
 *   都经它、都带 state.caseId。结果页的「运行已被清理」态靠 state.caseId 才给得出
 *   「打开用例」（地址上只有 runId，那次运行没了就查不到它是哪个用例的）；手拼
 *   `{ pathname, state }` 漏了 state 时那里不出路。要选步（?step=N）的入口在
 *   pathname 后自己接查询串，state 照旧取它给的。
 * 零 React 依赖；一律不改入参。
 */
import type { TFunction } from "i18next";
import type {
  UitestRunListCounts,
  UitestRunListInput,
  UitestTriggerType,
} from "../api/uitest.api";
import type { Chip } from "../components/stat-chips";

/** 状态格：all = 不筛状态；其余就是运行状态（通道的 status 取值） */
export type RunChip = "all" | "passed" | "failed" | "error" | "running";

/** 时间范围（工具条下拉的四个选项） */
export type RunRange = "today" | "7d" | "30d" | "all";

/** 运行记录页的路由路径（在 uitest 模块壳下） */
export const RUNS_PATH = "/module/ai/uitest/runs";

/** 进运行结果页的地址：pathname 给 navigate 的第一个参数或 Link 的 to，state 给
 *  navigate 的选项 / Link 的 state 属性（react-router 不从 to 里读 state——不能把
 *  整个对象当 to 传） */
export interface RunLocation {
  pathname: string;
  state: { caseId: number };
}

/** 运行结果页（某一次运行）的地址 + 来路 state：进结果页的每个入口都经它、都带
 *  state.caseId——结果页「运行已被清理」态的「打开用例」靠它（DR 批4 修复波
 *  C2-5）。每次调用给新的 state 对象 */
export function runLocation(runId: number, caseId: number): RunLocation {
  return { pathname: `${RUNS_PATH}/${runId}`, state: { caseId } };
}

/** 服务端分页的页大小（DR36） */
export const RUNS_PAGE_SIZE = 50;

/** 页码上界（终审修复 R-b5，C-M6）：再大的页码只会是手改的 URL——不设上界的话
 *  (page - 1) * RUNS_PAGE_SIZE 会溢出主进程对 offset 的安全整数校验，页面落错误态
 *  且重试必败；超出回到第 1 页，与其它非法值同一处理 */
export const MAX_RUNS_PAGE = 1_000_000_000;

/** 运行记录页列表查询的键前缀：RunsView 的查询键以它开头（后接 workspaceId 与五个
 *  筛选）；用例的改名 / 移目录 / 删除之后按它失效（hooks/invalidate-after-case-write）
 *  ——取数方与失效方共用一份，别各写各的 */
export const RUNS_LIST_KEY_PREFIX = ["uitest", "runs", "list"] as const;

/** 运行记录页的筛选（URL 查询参数的形状） */
export interface RunListQuery {
  chip: RunChip;
  triggerType: UitestTriggerType | null;
  range: RunRange;
  search: string;
  /** 页码，从 1 起 */
  page: number;
}

/** 缺省筛选：全部状态、不限触发方式与时间、无搜索词、第 1 页 */
export const DEFAULT_RUN_LIST_QUERY: RunListQuery = {
  chip: "all",
  triggerType: null,
  range: "all",
  search: "",
  page: 1,
};

/** 状态格全集（统计条五格的键；"all" = 不筛状态，其余就是运行状态——通道的
 *  status 取值）。导出给页面把统计条的 key 翻回状态格（DR 批2 Task 8） */
export const RUN_CHIPS: readonly RunChip[] = [
  "all",
  "passed",
  "failed",
  "error",
  "running",
];
/** 时间范围全集（工具条下拉的四个选项，按显示顺序） */
export const RUN_RANGES: readonly RunRange[] = ["today", "7d", "30d", "all"];
/** 触发方式全集（工具条下拉的四个选项） */
export const TRIGGER_TYPES: readonly UitestTriggerType[] = [
  "replay",
  "ai",
  "heal",
  "schedule",
];
const DAY_MS = 86_400_000;

/** 取值在值集里才认，不认识的回落到 fallback（URL 可以被手改——不认识的
 *  取值不当筛选用，也不抛）。导出给用例页的地址库（lib/case-list-route）复用
 *  ——两处同一把尺，别再抄一份（DR 批4 Task 12 评审修复） */
export function pick<T extends string, F>(
  raw: string | null,
  allowed: readonly T[],
  fallback: F,
): T | F {
  return raw !== null && (allowed as readonly string[]).includes(raw)
    ? (raw as T)
    : fallback;
}

/** 页码：只认十进制非负整数字符串、不小于 1 且不超过 MAX_RUNS_PAGE，其余回到
 *  第 1 页。导出给用例详情页的地址库（lib/case-detail-route 的 ?page=）复用
 *  ——两处同一把尺，别再抄一份（DR 批3 Task 7 评审修复） */
export function parsePage(raw: string | null): number {
  const n = raw !== null && /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_RUNS_PAGE
    ? n
    : DEFAULT_RUN_LIST_QUERY.page;
}

/** URL 查询参数 → 筛选：缺的、不认识的取值一律回落缺省 */
export function parseRunListQuery(params: URLSearchParams): RunListQuery {
  return {
    chip: pick(params.get("status"), RUN_CHIPS, DEFAULT_RUN_LIST_QUERY.chip),
    triggerType: pick(params.get("trigger"), TRIGGER_TYPES, null),
    range: pick(params.get("range"), RUN_RANGES, DEFAULT_RUN_LIST_QUERY.range),
    search: params.get("q") ?? DEFAULT_RUN_LIST_QUERY.search,
    page: parsePage(params.get("page")),
  };
}

/** 筛选 → URL 查询参数（parseRunListQuery 的逆）：等于缺省值的键不写 */
export function toRunListSearchParams(query: RunListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.chip !== DEFAULT_RUN_LIST_QUERY.chip) {
    params.set("status", query.chip);
  }
  if (query.triggerType !== DEFAULT_RUN_LIST_QUERY.triggerType) {
    params.set("trigger", String(query.triggerType));
  }
  if (query.range !== DEFAULT_RUN_LIST_QUERY.range) {
    params.set("range", query.range);
  }
  if (query.search !== DEFAULT_RUN_LIST_QUERY.search) {
    params.set("q", query.search);
  }
  if (query.page !== DEFAULT_RUN_LIST_QUERY.page) {
    params.set("page", String(query.page));
  }
  return params;
}

/** 时间范围的下界：今天 = 本地当天 0 点；近 7 / 30 天 = 从 now 往前推；全部
 *  没有下界 */
export function rangeStart(
  range: RunRange,
  now: Date = new Date(),
): Date | undefined {
  switch (range) {
    case "today":
      return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    case "7d":
      return new Date(now.getTime() - 7 * DAY_MS);
    case "30d":
      return new Date(now.getTime() - 30 * DAY_MS);
    case "all":
      return undefined;
  }
}

/** 筛选 → 通道入参：offset 按页算、limit 恒为页大小、时间下界是 ISO 字符串；
 *  搜索去首尾空格。等于缺省的可选键不落（主进程按「没给就不落键」校验） */
export function toRunListInput(
  query: RunListQuery,
  workspaceId: number,
  now: Date = new Date(),
): UitestRunListInput {
  const from = rangeStart(query.range, now);
  const search = query.search.trim();
  return {
    workspaceId,
    ...(query.chip !== "all" ? { status: query.chip } : {}),
    ...(query.triggerType !== null ? { triggerType: query.triggerType } : {}),
    ...(from !== undefined ? { from: from.toISOString() } : {}),
    ...(search !== "" ? { search } : {}),
    offset: (query.page - 1) * RUNS_PAGE_SIZE,
    limit: RUNS_PAGE_SIZE,
  };
}

/** 统计条五格：全部 / 通过 / 失败 / 异常 / 运行中——「全部」是四态之和，
 *  其余直接取 counts */
export function runChips(counts: UitestRunListCounts, t: TFunction): Chip[] {
  return [
    {
      key: "all",
      label: t("uitest:chips.all"),
      count: counts.passed + counts.failed + counts.error + counts.running,
    },
    { key: "passed", label: t("uitest:chips.passed"), count: counts.passed },
    { key: "failed", label: t("uitest:chips.failed"), count: counts.failed },
    { key: "error", label: t("uitest:chips.error"), count: counts.error },
    { key: "running", label: t("uitest:chips.running"), count: counts.running },
  ];
}

/** 总页数（每页 RUNS_PAGE_SIZE 条）：至少 1——一条都没有时也停在第 1 页 */
export function totalPages(total: number): number {
  return Math.max(1, Math.ceil(total / RUNS_PAGE_SIZE));
}
