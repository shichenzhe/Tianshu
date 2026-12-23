/**
 * 概览通道 uitest:overview（DR 批4 Task 3，spec 2026-12-19 DR66 / DR48–DR51；
 * 裁定 B4-8、B4-15）——概览页的数据源：
 * - 入参 { workspaceId, days }（两个键都必给，input 对象形态——带一组参数
 *   的查询同 runListAll）：workspaceId 整数、days 取 7 / 30 之一（ipc-args
 *   的 requireIntId / requireOverviewDays）。没传对象（null / undefined /
 *   非对象）一律按「缺 workspaceId」拒；坏入参即抛（渲染层原样 toast
 *   文案），在调仓储之前就被拒。
 * - 出参 UitestOverview（overview.ts）：时间窗、活动面、健康面与「需要
 *   关注」全部在主进程算好，渲染层拿到的就是能直接显示的数字；日期字段
 *   是 Date 实例（同 runListAll），渲染层归一。
 * - 恒四条语句、依次执行（B4-8）：overviewRunsSince（1——当前周期与上一
 *   周期的运行一次取全，起点是上一周期的起点）→ caseHealthRows（1）→
 *   caseRunStats（2），次数不随用例数或运行数增长。不并行：与 listAllRuns
 *   「三条查询依次执行」同一口径；四条语句不在同一个事务里（同 B4-8）。
 * - 归属在 repo 的 SQL 里按 userId + workspaceId 过滤（testRun 无 userId
 *   列——运行经用例行）：别人的运行与用例不出现。
 * - 查询失败原样上抛（渲染层 toast），不吞成一份全零的概览——全零会被
 *   读成「一切正常」。
 * 由 registerUitestIpc 末尾转调注册——Application 装配与 E2E 冒烟都只调
 * registerUitestIpc，通道集合对外仍是一个入口；本文件不 import
 * uitest-ipc.ts（很重的装配模块，互引还会成环——uitest-ipc-runs 同款）。
 */
import { handleUser } from "../../../commons/ipc-user";
import {
  requireIntId,
  requireOverviewDays,
  type OverviewDays,
} from "./ipc-args";
import {
  computeOverview,
  overviewWindow,
  type OverviewCaseRow,
  type OverviewRunRow,
  type UitestOverview,
} from "./overview";
import UitestRepo, { type CaseRunStat } from "./uitest.repo";

export interface OverviewDeps {
  /** 当前时刻（测试注入；缺省 () => new Date()）——每次请求现取，时间窗与
   *  取数的起点都由它推出 */
  now?: () => Date;
}

/** 通道入参的原始形状（两个键都必给；不信任渲染层入参——逐键手写校验后
 *  才进仓储） */
interface OverviewInput {
  workspaceId?: unknown;
  days?: unknown;
}

/** 入参整体：workspaceId 整数、days 取 7 / 30 之一。没传对象（null /
 *  undefined / 非对象）一律按「缺 workspaceId」拒 */
function parseOverviewInput(input: unknown): {
  workspaceId: number;
  days: OverviewDays;
} {
  const body = (input ?? {}) as OverviewInput;
  return {
    workspaceId: requireIntId(body.workspaceId, "workspaceId"),
    days: requireOverviewDays(body.days),
  };
}

/** 取数（B4-8）：恒四条语句、依次执行——活动面的运行从上一周期的起点取
 *  （当前周期与上一周期一次取全），用例属性一次 findMany，近窗统计两条。
 *  回 { runs, cases, stats }（caseRunStats 另给的 runningCaseIds 概览不
 *  消费）；任一条抛错原样上抛，后面的不再执行 */
async function loadOverview(
  userId: number,
  workspaceId: number,
  days: OverviewDays,
  now: Date,
): Promise<{
  runs: OverviewRunRow[];
  cases: OverviewCaseRow[];
  stats: CaseRunStat[];
}> {
  const since = overviewWindow(days, now).prevFrom;
  const runs = await UitestRepo.overviewRunsSince(userId, workspaceId, since);
  const cases = await UitestRepo.caseHealthRows(userId, workspaceId);
  const { stats } = await UitestRepo.caseRunStats(userId, workspaceId);
  return { runs, cases, stats };
}

/** 注册概览通道（registerUitestIpc 末尾调一次）。handler 与其余通道一样
 *  写成 async：校验抛出的错以 rejected Promise 交回调用方（真实 handleUser
 *  的包装本来也是 async） */
export function registerUitestOverviewIpc(deps: OverviewDeps = {}): void {
  // 缺省的「现在」每次请求现取，不在注册时定格
  const now = deps.now ?? ((): Date => new Date());
  handleUser(
    "uitest:overview",
    async (_event, userId, input: unknown): Promise<UitestOverview> => {
      const body = parseOverviewInput(input);
      // 取数的起点与纯计算的时间窗用同一个时刻——两个周期的边界不重不漏
      const at = now();
      const loaded = await loadOverview(
        userId,
        body.workspaceId,
        body.days,
        at,
      );
      return computeOverview({ days: body.days, now: at, ...loaded });
    },
  );
}
