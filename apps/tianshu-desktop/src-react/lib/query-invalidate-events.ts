// src-react/lib/query-invalidate-events.ts
/**
 * 主进程 changed 事件 → React Query 缓存失效的 app 级常驻注册：失效是
 * 全局缓存机制不隶属具体组件，组件级监听随路由卸载丢事件（对话建工作流
 * /定时任务后切列表页，30s staleTime 内不重拉看不到新数据——组件未挂载
 * 时广播无人接）。main.tsx 创建 client 后调用一次；invalidate 按前缀
 * 匹配，覆盖列表/运行历史/模板等全部子 key。
 *
 * 远程桥（orchestration 路由化批 2026-11-10；automation/library 批补
 * automation.changed）：活动主机为远程时订阅 server:event:<connId>，
 * graph.changed（无头端图定义级变更——端点写面/对话工具建图/启停）→
 * 失效 ["orchestration"] 与运行会话缓存；automation.changed（无头端调度执行/过期/异常/
 * 远程任务页写面）→ 失效 ["automation"]（本地 AUTOMATION_CHANGED_EVENT
 * 同款键）。主机切换经 zustand subscribe 感知，旧订阅退订；invalidate
 * 前缀匹配跨主机同标脏（非活动主机仅标脏不重取，host-query.ts 头注释
 * 语义），无数据面影响。
 *
 * uitest 逐步结果（DR 批3 Task 14；规格 DR30、DR33，裁定 B3-1）：主进程每出
 * 一条步骤结果广播 uitest:stepFinished——只失效那一个运行键
 * ["uitest","run",runId]，150ms 窗口合并（subscribeStepFinishedInvalidation）。
 * uitest 视觉复核完成（AI 判定批 2，AJ15/AJ16）：复核异步落列后广播
 * uitest:reviewUpdated——同款合并窗失效那一个运行键
 * （subscribeReviewUpdatedInvalidation；复核晚于运行收口上屏，靠重取补上）。
 */
import type { QueryClient } from "@tanstack/react-query";
import { on } from "@/lib/ipc";
import { AUTOMATION_CHANGED_EVENT } from "@/domains/ai/automation/api/automation.api";
import { GRAPH_CHANGED_EVENT } from "@/domains/ai/orchestration/api/orchestration.api";
import { WORKSPACE_CHANGED_EVENT } from "@/domains/ai/api/workspace.api";
import { SESSION_CHANGED_EVENT } from "@/domains/ai/api/session.api";
import { PROJECT_CHANGED_EVENT } from "@/domains/project/api/project.api";
import { useHostStore } from "@/domains/ai/host-routing/host.store";

/** uitest 运行键的合并窗口（毫秒）：同一个窗口里同一个 runId 只失效一次
 *  （stepFinished / reviewUpdated 两个订阅共用，语义单份在实现里） */
const UITEST_RUN_WINDOW_MS = 150;

/** 「150ms 合并窗 + 失效 ["uitest","run",runId]」的单份实现——载荷同为
 *  {runId, caseId} 的两个 uitest 事件（stepFinished / reviewUpdated）共用：
 *  收进集合、到点后逐个失效，同一个窗口里同一个 runId 只失效一次（每条
 *  都失效的话每条都会打断上一次重取）；载荷的 runId 不是数字就不收；
 *  退订时清掉没到点的定时器与待失效的集合，再退掉监听 */
function subscribeUitestRunInvalidation(
  client: QueryClient,
  channel: "uitest:stepFinished" | "uitest:reviewUpdated",
): () => void {
  const pending = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  // 到点：窗口里攒下的运行各失效一次，集合清空
  const flush = (): void => {
    timer = null;
    const runIds = [...pending];
    pending.clear();
    for (const runId of runIds) {
      void client.invalidateQueries({ queryKey: ["uitest", "run", runId] });
    }
  };
  const unsubscribe = on(channel, (_, payload) => {
    const runId = (payload as { runId?: unknown } | undefined)?.runId;
    if (typeof runId !== "number") return;
    pending.add(runId);
    // 窗口从第一条起算（不随后来的条目顺延）：长串连发时最多每 150ms 打断一次
    timer ??= setTimeout(flush, UITEST_RUN_WINDOW_MS);
  });
  return () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending.clear();
    unsubscribe();
  };
}

/**
 * 订阅 uitest:stepFinished（DR 批3 Task 14；DR30 / DR33，裁定 B3-1）：主进程每
 * 出一条步骤结果就广播 { runId, caseId }（运行中的结果行在主进程内存里，
 * uitest:runGet 运行期间回内存行——渲染层靠重取这个运行键拿到已出结果的步；
 * 运行结果页与用例详情页的叠加共用这一份缓存）。跳过补标的步会一口气发几十
 * 条——合并窗与退订语义单份在 subscribeUitestRunInvalidation。
 */
export function subscribeStepFinishedInvalidation(
  client: QueryClient,
): () => void {
  return subscribeUitestRunInvalidation(client, "uitest:stepFinished");
}

/** 订阅 uitest:reviewUpdated（uitest AI 判定批 2，AJ15/AJ16）：视觉复核
 *  异步落列后广播 { runId, caseId }——复核晚于运行收口（runFinished 时
 *  reviewStatus / reviewText 两列还是 null），靠这份失效重取那一次
 *  运行的详情键让复核结论上屏（Task 4 三态徽标消费这份缓存失效）。
 *  合并窗与退订语义与 stepFinished 同款，单份在 subscribeUitestRunInvalidation。 */
export function subscribeReviewUpdatedInvalidation(
  client: QueryClient,
): () => void {
  return subscribeUitestRunInvalidation(client, "uitest:reviewUpdated");
}

export function registerQueryInvalidation(client: QueryClient): void {
  const invalidateRunSessions = (): void => {
    void client.invalidateQueries({ queryKey: ["automation", "runGroups"] });
    void client.invalidateQueries({ queryKey: ["automation", "run"] });
    void client.invalidateQueries({
      queryKey: ["automation", "runSessionRuns"],
    });
    void client.invalidateQueries({ queryKey: ["sessions"] });
  };
  const invalidateAutomation = (): void => {
    void client.invalidateQueries({ queryKey: ["automation"] });
    void client.invalidateQueries({ queryKey: ["sessions"] });
  };
  on(GRAPH_CHANGED_EVENT, () => {
    void client.invalidateQueries({ queryKey: ["orchestration"] });
    // 镜像三列写过也会发这个事件（发布 / 拉取 / 同步落地，graph-team-library-ipc）：
    // 列表的镜像状态（「来自中心」/ 行菜单的显隐）跟着重取——键固定不带图 id
    void client.invalidateQueries({ queryKey: ["graphTeamLibrary", "status"] });
    invalidateRunSessions();
  });
  on(AUTOMATION_CHANGED_EVENT, invalidateAutomation);
  // 批③（2026-11-01）：本机被控写入（移动端经 face tap 落本地库）→ 侧栏
  // 分组树缓存失效（前缀失效覆盖 ["projects", user.id] 子 key）
  on(WORKSPACE_CHANGED_EVENT, () => {
    void client.invalidateQueries({ queryKey: ["workspaces"] });
  });
  // 会话结构性写面（2026-11-06）：移动端经 server-face 建/删/归档/置顶/
  // 改名会话 → 侧栏会话树缓存失效（前缀失效覆盖 ["sessions", "all"]）
  on(SESSION_CHANGED_EVENT, invalidateRunSessions);
  on(PROJECT_CHANGED_EVENT, () => {
    void client.invalidateQueries({ queryKey: ["projects"] });
  });
  // uitest 运行完成（P2-5 跨域缓存失效缺口）：主进程 finishRun 后广播
  // uitest:runFinished（automation 批/AI 重放两触发面）——前缀失效覆盖
  // ["uitest", ...] 全子键（列表/lastRun/runs/团队缓存），payload 不区分
  // caseId（全前缀标脏成本可忽略）
  on("uitest:runFinished", () => {
    void client.invalidateQueries({ queryKey: ["uitest"] });
  });
  // uitest 运行开始（DR 批1 DR68：runStarted 恒发，不再 observe 门控）：
  // 一开跑就标脏 runStats 与 runs，让「运行中」状态及时上屏；范围只限两
  // 个前缀——cases 等列表缓存与「开始运行」无关，全量重取留给完成事件
  on("uitest:runStarted", () => {
    void client.invalidateQueries({ queryKey: ["uitest", "runStats"] });
    void client.invalidateQueries({ queryKey: ["uitest", "runs"] });
  });
  // uitest 逐步结果（DR 批3 Task 14；DR30 / DR33，裁定 B3-1）：运行中每出一条
  // 步骤结果刷新那一个运行键（合并与退订见 subscribeStepFinishedInvalidation）。
  // app 级常驻注册，与上面几个订阅一样不退订
  subscribeStepFinishedInvalidation(client);
  // uitest 视觉复核完成（AI 判定批 2，AJ15/AJ16）：复核异步落列后刷新那
  // 一个运行键（订阅见 subscribeReviewUpdatedInvalidation——复核晚于
  // 运行收口上屏，靠重取补上两列复核结论）。app 级常驻注册，同上不退订
  subscribeReviewUpdatedInvalidation(client);

  // —— 远程 graph.changed / automation.changed 桥（见头注释）——
  let unsubscribeRemote: (() => void) | null = null;
  const bindRemote = (connId: string): void => {
    unsubscribeRemote?.();
    unsubscribeRemote = on(`server:event:${connId}`, (_, event) => {
      const type = (event as { type?: string } | null)?.type;
      if (type === "graph.changed") {
        void client.invalidateQueries({ queryKey: ["orchestration"] });
        invalidateRunSessions();
      } else if (type === "automation.changed") {
        invalidateAutomation();
      } else if (type === "graph.run.updated" || type === "session.updated") {
        invalidateRunSessions();
      }
    });
  };
  const syncRemoteBinding = (): void => {
    const host = useHostStore.getState().activeHost;
    if (host.kind === "remote") {
      bindRemote(host.connId);
    } else if (unsubscribeRemote) {
      unsubscribeRemote();
      unsubscribeRemote = null;
    }
  };
  syncRemoteBinding();
  useHostStore.subscribe(syncRemoteBinding);
}
