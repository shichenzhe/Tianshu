/**
 * uitest 定时回归批语义（四期三线 server 执行 spec 2026-11-29，Task 3）：
 * 目标快照解析（zod）+ 批内工作池并发执行的状态机（工程版批 6）。
 * **与桌面版
 * （electron/domains/ai/automation/uitest-batch.ts）语义镜像但实现分置**
 * （R87 裁定：桌面版操作本地库/本机浏览器，server 版操作中心库/server
 * 浏览器，无共享运行时；复用的是 @tianshu/core 的纯函数面）——镜像其纯
 * 函数语义：聚合 uitestResultJson/全缺硬停/零 LLM；差异点（中心库形状
 * 决定）：键控 centralCaseId（字符串）非本地 caseId、无 enabled 停用态
 * （中心用例无停用列——无 skipped 项）、无 failFast/observe 目标参数
 * （v1 快照仅 centralCaseIds；工程版批 1 EN2 起同扩可选 varsOverride
 * 覆盖层；批 6 起 failFast 领任务判定重定义（桌面并发语义）server 版
 * 不适用——无 failFast 参数）、无 notifyBody（R93
 * 通知留 ⑤，本线 run 状态变化只落台账）。语义逐字（R20 镜像）：已删
 * （中心不存在）=case_missing 项（不中断批、不进批 status）；全缺/空集=
 * failed+case_missing_all+hardStop（executeUitestTask 据此照 graph_missing
 * 硬停任务+审计，不空跑）；replay 抛错（凭据解封失败/浏览器中断——T2
 * 与「中心不存在」同一上抛面）=error 项不中断批；批 status 只看执行项。
 * 装配缝：runner 副本（automation-runner executeUitestTask）经
 * installUitestBatchRuntime 注入真实依赖（loadCase=中心用例解析、replay=
 * 执行器 runOnce、audit=成员审计落行）——照 graphExecutorRuntime 安装
 * 先例（GA-T4），模块级单例+测试 reset 钩子。
 * 工程版批 6（EN14/EN16，桌面 Task 2 镜像）：R19「批内顺序」由本批
 * 兑现为工作池并发——input.concurrency 可选（缺省 1=原顺序行为零变化）、
 * 输出恒按 centralCaseIds 输入序稳定排列（裁定 1 镜像）；failed 项按
 * 摘要 error 分类携带 failureHint（classifyUitestFailure 单源
 * @tianshu/core）。**并发语义=领任务并发+执行 R97 串行排队**（D-f）：
 * 真实 replay 接线受 UitestExecutorService 全局单浏览器互斥锁强制串行
 * （批面 bypass 队列数组但同锁串行）——锁与执行语义本批不动（保守
 * 裁定：server 侧单容器单浏览器上下文隔离未验证），详见 runUitestBatch
 * 注记。
 */
import { classifyUitestFailure } from '@tianshu/core';
import { z } from 'zod';

/** 目标快照（automationTask.uitestTargetJson；{centralCaseIds: string[]}
 * 序列化——schema.prisma 列注释契约）。varsOverride（工程版批 1 EN2，
 * 桌面 uitest-batch.ts 镜像位）：调度触发面变量覆盖层——值域只开 string
 * （与桌面 replayCase opts/IPC 通道面同口径；数组值属 configJson.vars
 * 静态层，loop.over 消费，触发覆盖面不开放），透传链 UitestBatchDeps
 * .replay opts → ExecuteRequest.varsOverride → runTestSteps vars 最上层
 * （后层胜）；可选位零缺省：缺席键不带（无覆盖时逐行为零变化）。 */
export interface UitestTarget {
  centralCaseIds: string[];
  varsOverride?: Record<string, string>;
}

/** 聚合项（automationRun.uitestResultJson 数组元素；runId 仅执行项有值
 *  ——case_missing 无 run）。failureHint（工程版批 6 EN16，裁定 7 镜像）：
 *  仅 failed 且摘要带 error 文本时落键（error 抛错项无文本数据源不带；
 *  passed 不带）——值域 UitestFailureHint 七类字符串（@tianshu/core） */
export interface UitestResultItem {
  centralCaseId: string;
  caseName: string;
  runId?: string;
  status: 'passed' | 'failed' | 'error' | 'case_missing';
  passedSteps?: number;
  totalSteps?: number;
  durationMs?: number;
  failureHint?: string;
}

/** 批结果：status → automationRun.status；hardStop → 任务硬停+审计 */
export interface UitestBatchOutcome {
  status: 'success' | 'failed';
  error?: string;
  hardStop: boolean;
}

/** 单用例重放摘要（T2 executor.runOnce 返回面——finishRun 终态计数 +
 *  TestRun id；durationMs 为 runOnce 执行墙钟。error（工程版批 1 EN6，
 *  桌面 ReplayRunSummary.error 同构位）：可选——executor 每 attempt 填
 *  results.error ?? failed 失败步 detail 回退（工程版批 6 EN16 D-i：
 *  终态 failed/error 携带失败原因文本），retry 轮次前缀「[retry 第N次]」
 *  落此面；真实留痕=每 attempt 一行 TestRun（前缀仅返回摘要面——批 6
 *  起摘要 error 文本为批聚合 failureHint 分类数据源，failed 重试轮前缀
 *  随文本一并入分类输入） */
export interface UitestReplaySummary {
  id: string;
  status: string;
  passedSteps: number;
  failedSteps: number;
  totalSteps: number;
  durationMs?: number | null;
  error?: string | null;
}

export interface UitestBatchDeps {
  /** 用例解析（真实接线=CentralCaseService.getCase 404 归 null；其他
   *  异常上抛走批整体异常路径）；null=已删 */
  loadCase: (
    centralCaseId: string,
  ) => Promise<{ id: string; name: string } | null>;
  /** 单用例重放（真实接线=UitestExecutorService.runOnce——批成员恒
   *  schedule 语义触发并挂 automationRunId，R97/spec §4；varsOverride=
   *  EN2 调度触发面覆盖层透传） */
  replay: (
    memberId: string,
    centralCaseId: string,
    opts: {
      automationRunId?: number;
      varsOverride?: Record<string, string>;
    },
  ) => Promise<UitestReplaySummary>;
}

const uitestTargetSchema = z.object({
  centralCaseIds: z.array(z.string().min(1)).min(1),
  // EN2 触发面覆盖层（可选不带缺省值——缺席即键缺席，非空对象占位）
  varsOverride: z.record(z.string(), z.string()).optional(),
});

/** 目标快照解析：null/非法 JSON/结构不合（centralCaseIds 空/含非串）一律
 *  抛错——通道创建面已校验用例 id 形态，此处防运行时 DB 数据被改空/损坏，
 *  异常由 executeUitestTask 走批整体异常路径（uitest_batch_error） */
export function parseUitestTarget(json: string | null): UitestTarget {
  if (json === null) {
    throw new Error('UITEST_TARGET_MISSING');
  }
  return uitestTargetSchema.parse(JSON.parse(json));
}

/** 缺失项名字兜底（中心行不存在无从取名；centralCaseId 仍够定位） */
function missingName(centralCaseId: string): string {
  return `#${centralCaseId}`;
}

/**
 * 并发池批执行（R19 原顺序语义由工程版批 6 EN14 兑现为工作池——桌面
 * Task 2 镜像）：固定 worker 各自 cursor 领任务 → 逐项 resolve→分流
 * case_missing/执行（无 enabled/skipped、无 failFast/observe 差异位）
 * → items 按输入 index 直写（裁定 1 稳定排序——完成顺序无论如何交错，
 * 输出恒按 centralCaseIds 输入序）。cursor++ 在单线程事件循环的同步段
 * 读写（领任务与越界判定间无 await——无丢失窗口），无需原子原语。任一
 * 用例异常不中断批；批级异常（loadCase 库错/target 非法由调用方先行
 * 抛出）向上传播走批整体异常路径。
 * R97 注记（D-f）：**并发语义=领任务并发+执行 R97 串行排队**——真实
 * 接线 replay=UitestExecutorService.runOnce 受全局单浏览器互斥锁强制
 * 串行（批面 bypass 队列数组但同锁串行），多 worker 只是排队侧并发；
 * 锁与执行语义本批不动（保守裁定：server 侧单容器单浏览器上下文隔离
 * 未验证）。
 */
export async function runUitestBatch(
  deps: UitestBatchDeps,
  input: {
    triggeredByMemberId: string;
    target: UitestTarget;
    /** 批跑关联（executeUitestTask 透传本批 automationRun id——批成员
     *  TestRun.automationRunId 关联数据源，R97）；纯函数面不触库原样透传 */
    automationRunId?: number;
    /** EN14 批 6（桌面 Task 2 镜像）：工作池并发度（纯函数不触库）；
     *  缺省 1=原顺序行为。实际执行面受 runOnce R97 单浏览器锁串行
     *  （见本函数 R97 注记——并发仅指领任务侧） */
    concurrency?: number;
  },
): Promise<{ items: UitestResultItem[]; outcome: UitestBatchOutcome }> {
  const { centralCaseIds } = input.target;
  if (centralCaseIds.length === 0) {
    // 空集与全缺同口径硬停（parseUitestTarget 已拒空——防运行时 DB 被改空）
    return {
      items: [],
      outcome: {
        status: 'failed',
        error: 'case_missing_all',
        hardStop: true,
      },
    };
  }
  // 缺省 1=原顺序行为；上限 clamp 到任务数（多余 worker 零任务白建）
  // ——server 无 observe 单路面（无该目标参数），仅缺省与上限钳制
  const concurrency = Math.max(
    1,
    Math.min(input.concurrency ?? 1, centralCaseIds.length),
  );
  // 输入 index 直写（稳定排序裁定 1 镜像）；全 worker 收工后各槽必被覆盖
  const items = Array<UitestResultItem | null>(centralCaseIds.length).fill(
    null,
  );
  let cursor = 0;
  const runOne = async (index: number): Promise<void> => {
    const centralCaseId = centralCaseIds[index];
    const row = await deps.loadCase(centralCaseId);
    if (!row) {
      // 中心已删（R20 镜像）：不中断批、不进批 status
      items[index] = {
        centralCaseId,
        caseName: missingName(centralCaseId),
        status: 'case_missing',
      };
      return;
    }
    try {
      const summary = await deps.replay(
        input.triggeredByMemberId,
        centralCaseId,
        {
          automationRunId: input.automationRunId,
          // EN2 覆盖层条件展开：缺席不带键（既有调用形状零变化）
          ...(input.target.varsOverride !== undefined
            ? { varsOverride: input.target.varsOverride }
            : {}),
        },
      );
      items[index] = {
        centralCaseId,
        caseName: row.name,
        runId: summary.id,
        status:
          summary.status === 'passed'
            ? 'passed'
            : summary.status === 'failed'
              ? 'failed'
              : 'error',
        passedSteps: summary.passedSteps,
        totalSteps: summary.totalSteps,
        // EN16（裁定 7 镜像）：仅 failed 且摘要带 error 文本才分类落键
        ...(summary.status === 'failed' && summary.error
          ? { failureHint: classifyUitestFailure(summary.error) }
          : {}),
        ...(typeof summary.durationMs === 'number'
          ? { durationMs: summary.durationMs }
          : {}),
      };
    } catch {
      // replay 抛错（R23 error 项镜像）：不中断批；错误详情已由 runOnce
      // 自落 TestRun.errorText / 调度器日志，聚合项仅记状态（无文本数据
      // 源不带 failureHint）
      items[index] = { centralCaseId, caseName: row.name, status: 'error' };
    }
  };
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= centralCaseIds.length) return;
      await runOne(index);
    }
  });
  await Promise.all(workers);
  const settled = items as UitestResultItem[];
  const missingCount = settled.filter(
    (item) => item.status === 'case_missing',
  ).length;
  const executed = settled.filter(
    (item) =>
      item.status === 'passed' ||
      item.status === 'failed' ||
      item.status === 'error',
  );
  const hardStop = missingCount === centralCaseIds.length;
  // 批 status：硬停（全缺/空集）恒 failed（spec §5 R20 镜像）；常规路径
  // 只看执行项（R17）——实际执行项全 passed → success；含 failed/error →
  // failed（case_missing 不参与）
  const status =
    hardStop || executed.some((item) => item.status !== 'passed')
      ? 'failed'
      : 'success';
  return {
    items: settled,
    outcome: {
      status,
      ...(hardStop ? { error: 'case_missing_all' } : {}),
      hardStop,
    },
  };
}

// ===== 装配运行时（GA-T4 graphExecutorRuntime 安装先例同构）=====

/**
 * 批运行真实依赖面（automation.module 工厂装配安装；automation-runner
 * executeUitestTask 消费）。loadCase/replay 语义同 UitestBatchDeps；audit
 * 供全缺硬停审计落行（memberActionLog——audit-only action 不进活动流，
 * 白名单扩面仅五通道 action）。
 */
export interface UitestBatchRuntime extends UitestBatchDeps {
  audit: (memberId: string, action: string, detail: string) => Promise<void>;
}

let runtime: UitestBatchRuntime | null = null;

/** 安装批运行时（automation.module 工厂/测试装配各装一次） */
export function installUitestBatchRuntime(rt: UitestBatchRuntime): void {
  runtime = rt;
}

/** 撤销安装（测试隔离用） */
export function resetUitestBatchRuntimeForTest(): void {
  runtime = null;
}

/** 取运行时（未安装即可读错误——防静默错库，executor-runtime 同款） */
export function uitestBatchRuntime(): UitestBatchRuntime {
  if (!runtime) {
    throw new Error(
      'uitest 批运行时未安装：先 installUitestBatchRuntime（automation 模块工厂/测试装配）',
    );
  }
  return runtime;
}
