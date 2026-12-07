/**
 * uitest 定时回归批语义（四期三线 server 执行 spec 2026-11-29，Task 3）：
 * 目标快照解析（zod）+ 批内顺序执行。**与桌面版
 * （electron/domains/ai/automation/uitest-batch.ts）语义镜像但实现分置**
 * （R87 裁定：桌面版操作本地库/本机浏览器，server 版操作中心库/server
 * 浏览器，无共享运行时；复用的是 @tianshu/core 的纯函数面）——镜像其纯
 * 函数语义：聚合 uitestResultJson/全缺硬停/零 LLM；差异点（中心库形状
 * 决定）：键控 centralCaseId（字符串）非本地 caseId、无 enabled 停用态
 * （中心用例无停用列——无 skipped 项）、无 failFast/observe 目标参数
 * （v1 快照仅 centralCaseIds；工程版批 1 EN2 起同扩可选 varsOverride
 * 覆盖层）、无 notifyBody（R93
 * 通知留 ⑤，本线 run 状态变化只落台账）。语义逐字（R20 镜像）：已删
 * （中心不存在）=case_missing 项（不中断批、不进批 status）；全缺/空集=
 * failed+case_missing_all+hardStop（executeUitestTask 据此照 graph_missing
 * 硬停任务+审计，不空跑）；replay 抛错（凭据解封失败/浏览器中断——T2
 * 与「中心不存在」同一上抛面）=error 项不中断批；批 status 只看执行项。
 * 装配缝：runner 副本（automation-runner executeUitestTask）经
 * installUitestBatchRuntime 注入真实依赖（loadCase=中心用例解析、replay=
 * 执行器 runOnce、audit=成员审计落行）——照 graphExecutorRuntime 安装
 * 先例（GA-T4），模块级单例+测试 reset 钩子。
 */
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
 *  ——case_missing 无 run） */
export interface UitestResultItem {
  centralCaseId: string;
  caseName: string;
  runId?: string;
  status: 'passed' | 'failed' | 'error' | 'case_missing';
  passedSteps?: number;
  totalSteps?: number;
  durationMs?: number;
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
 *  results.error ?? null，retry 轮次前缀「[retry 第N次]」落此面；真实
 *  留痕=每 attempt 一行 TestRun（前缀仅返回摘要面，批聚合项不消费） */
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
 * 顺序批执行（R19 镜像：批内顺序，并行 worker 留⑤）：逐 centralCaseId
 * resolve→分流 case_missing/执行→聚合。任一用例异常不中断批；批级异常
 * （loadCase 库错/target 非法由调用方先行抛出）向上传播走批整体异常路径。
 */
export async function runUitestBatch(
  deps: UitestBatchDeps,
  input: {
    triggeredByMemberId: string;
    target: UitestTarget;
    /** 批跑关联（executeUitestTask 透传本批 automationRun id——批成员
     *  TestRun.automationRunId 关联数据源，R97）；纯函数面不触库原样透传 */
    automationRunId?: number;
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
  const items: UitestResultItem[] = [];
  for (const centralCaseId of centralCaseIds) {
    const row = await deps.loadCase(centralCaseId);
    if (!row) {
      // 中心已删（R20 镜像）：不中断批、不进批 status
      items.push({
        centralCaseId,
        caseName: missingName(centralCaseId),
        status: 'case_missing',
      });
      continue;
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
      items.push({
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
        ...(typeof summary.durationMs === 'number'
          ? { durationMs: summary.durationMs }
          : {}),
      });
    } catch {
      // replay 抛错（R23 error 项镜像）：不中断批；错误详情已由 runOnce
      // 自落 TestRun.errorText / 调度器日志，聚合项仅记状态
      items.push({ centralCaseId, caseName: row.name, status: 'error' });
    }
  }
  const missingCount = items.filter(
    (item) => item.status === 'case_missing',
  ).length;
  const executed = items.filter(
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
    items,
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
