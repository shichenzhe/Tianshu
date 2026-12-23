// src-react/domains/ai/uitest/api/uitest-overview.api.ts
/**
 * 概览通道 uitest:overview 的封装（DR 批4 Task 6；规格 DR66、DR78）。
 * 主进程类型（electron/domains/ai/uitest/overview.ts 的 UitestOverview 一组）的
 * 镜像：日期列在渲染层是 ISO 字符串，其余同形。镜像不靠手抄对齐——文件末尾
 * 一条类型相等别名（import type，编译期擦除，不把主进程模块拉进渲染层——
 * uitest.api.ts 的 re-export 先例）让主进程改字段名而这里没跟上时 typecheck
 * 变红。主进程在整份结果算好再过 IPC（时间窗、活动面、健康面、「需要关注」），
 * 这里拿到的就是能直接显示的数字——本地数据面、不做主机路由化（同 uitest.api）。
 * - 入参 `{ workspaceId, days }`：days 只认 7 / 30（主进程校验，坏值中文文案抛回）。
 * - 日期归一：窗口三个时刻（from / to / prevFrom）与「需要关注」每行的 lastRunAt
 *   过 wire-date 的 iso()（结构化克隆到达为 Date 实例，JSON 中转是字符串；null
 *   保持 null）。窗口三个时刻随响应携带、渲染层目前不读（说明句里的「上一个
 *   N 天」按 days 算），留给调试与将来的说明句——所以这里照常归一，不删。
 * - 其余字段原样透传；通道失败原样上抛（调用方决定降级）。
 * 本地数据面：概览只统计本机的用例与运行，团队只读行照常参与。
 */
import { invoke } from "@/lib/ipc";
import type { UitestFailureHint } from "@tianshu/core/uitest/failure-classify";
import type { UitestRunStatus, UitestTriggerType } from "./uitest.api";
import { iso, type WireDate } from "./wire-date";
// 编译期 tie 用（见文件末尾）：export type 编译期擦除，不引入主进程运行时
import type { UitestOverview as MainOverview } from "../../../../../electron/domains/ai/uitest/overview";

/** 时间范围（天）：近 7 天 / 近 30 天 */
export type OverviewDays = 7 | 30;

/** 每天一桶（DR50「每天运行」）：旧 → 新，没有运行的日子也占一格 */
export interface OverviewDay {
  /** 本地日键 yyyy-MM-dd */
  date: string;
  passed: number;
  failed: number;
  error: number;
}

/** 失败原因的一类（DR50）：主进程只给非零的类别，已按次数降序排好 */
export interface OverviewReason {
  category: UitestFailureHint;
  count: number;
}

/** 活动面（DR48–DR50）：只看时间范围内的运行；running 不进任何数字 */
export interface OverviewActivity {
  runs: number;
  /** 上一周期（再往前 days 天）的运行次数 */
  prevRuns: number;
  byTrigger: Record<UitestTriggerType, number>;
  passed: number;
  failed: number;
  error: number;
  /** passed / (passed + failed + error)；没有已收口的运行为 null */
  passRate: number | null;
  prevPassRate: number | null;
  /** 长度恒等于 days */
  daily: OverviewDay[];
  /** 只含非零的类别，按次数降序、同数按类别固定序 */
  reasons: OverviewReason[];
}

export type OverviewAttentionReason = "failing" | "flaky" | "neverRun";

/** 「需要关注」的一行（DR51） */
export interface OverviewAttentionItem {
  caseId: number;
  name: string;
  reason: OverviewAttentionReason;
  /** reason=failing：结尾连续失败的次数（上限 10，渲染层显示成「10 次以上」）；其余 null */
  streak: number | null;
  /** reason=flaky：近窗里 failed 的次数（error 不计）；其余 null */
  failCount: number | null;
  priority: number | null;
  lastRunId: number | null;
  /** 主进程回 Date 实例，这里归一成 ISO */
  lastRunAt: string | null;
  /** 最新一次已收口的运行的状态；neverRun 为 null */
  lastStatus: UitestRunStatus | null;
}

/** 健康面（DR49、DR51）：看每个用例当前的状态，不受时间范围影响；只统计已启用的用例 */
export interface OverviewHealth {
  /** 本工作空间的用例总数（含已停用、含团队只读行） */
  caseCount: number;
  /** 已启用、最近一次已收口的运行是 failed 或 error */
  failing: number;
  /** 其中结尾连续失败不少于 3 次 */
  failingStreak3: number;
  /** 已启用、不稳定 */
  flaky: number;
  attention: OverviewAttentionItem[];
}

/** 概览出参（uitest:overview） */
export interface UitestOverview {
  days: OverviewDays;
  /** 当前周期起点（含）：本地今天零点往前 days − 1 天 */
  from: string;
  /** 这次请求的时刻 */
  to: string;
  /** 上一周期起点（含）：再往前 days 天 */
  prevFrom: string;
  activity: OverviewActivity;
  health: OverviewHealth;
}

/** 线上形状：窗口三个时刻与「需要关注」每行的 lastRunAt 还是 WireDate */
type OverviewWire = Omit<
  UitestOverview,
  "from" | "to" | "prevFrom" | "health"
> & {
  from: WireDate;
  to: WireDate;
  prevFrom: WireDate;
  health: Omit<OverviewHealth, "attention"> & {
    attention: Array<
      Omit<OverviewAttentionItem, "lastRunAt"> & { lastRunAt: WireDate | null }
    >;
  };
};

function toAttentionRow(
  row: OverviewWire["health"]["attention"][number],
): OverviewAttentionItem {
  return {
    ...row,
    lastRunAt: row.lastRunAt === null ? null : iso(row.lastRunAt),
  };
}

function toOverview(wire: OverviewWire): UitestOverview {
  return {
    ...wire,
    from: iso(wire.from),
    to: iso(wire.to),
    prevFrom: iso(wire.prevFrom),
    health: {
      ...wire.health,
      attention: wire.health.attention.map(toAttentionRow),
    },
  };
}

export class UitestOverviewApi {
  /** 概览（DR48–DR51）：整份结果在主进程算好；日期归一 ISO，失败原样上抛 */
  static async overview(
    workspaceId: number,
    days: OverviewDays,
  ): Promise<UitestOverview> {
    return toOverview(
      await invoke<OverviewWire>("uitest:overview", { workspaceId, days }),
    );
  }
}

// —— 编译期的 tie ————————————————————————————————————————————————

/** 把类型里的 Date 换成线上形状 WireDate：嵌套的数组与对象逐层换，其余原样 */
type WithWireDates<T> = T extends Date
  ? WireDate
  : T extends readonly (infer E)[]
    ? WithWireDates<E>[]
    : T extends object
      ? { [K in keyof T]: WithWireDates<T[K]> }
      : T;

/** 两个类型互可赋值才是 true（单向 extends 只钉得住一边） */
type MutuallyAssignable<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : never
  : never;

/** 主进程的出参（日期列换成 WireDate）与本文件的线上类型 OverviewWire 逐字段
 *  对齐：主进程改字段名、增删字段而这里没跟上（或反过来）时，`true` 赋不进
 *  `never`，typecheck 变红——不必等 E2E 才发现两头的形状分叉 */
const _wireTie: MutuallyAssignable<
  WithWireDates<MainOverview>,
  OverviewWire
> = true;
