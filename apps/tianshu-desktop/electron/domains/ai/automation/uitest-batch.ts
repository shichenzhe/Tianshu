/**
 * uitest 定时回归批语义纯函数（uitest 二期 spec §3，R15/R17/R19/R20/R22/R23）：
 * 目标快照解析（zod）+ 批内顺序执行的状态机。loadCase/replay 全注入（spec §7
 * 测试策略「repo/host 全注入 mock」）——本模块零 prisma/浏览器依赖，真实依赖
 * 由 automation-runner 的 executeUitestTask 接线（UitestRepo.getCase 归属过滤
 * + replayCase schedule 触发）。语义逐字（R20）：已删=case_missing 项（不中断
 * 批、不进批 status、计入通知）；enabled=false=skipped 项（不执行不计通知）；
 * 全缺/空集=failed+case_missing_all+hardStop（executeUitestTask 据此照
 * graph_missing 硬停任务）；failFast 首 failed 后剩余项 skipped（不再 replay，
 * Review Focus 2——名字仍经 loadCase 解析供聚合展示，缺失兜底 #id，状态恒
 * skipped 非 case_missing）；批 status 只看执行项（R17，failed/error 均
 * failed）；notifyBody 只因 failed/error/case_missing 产生（hardStop 恒
 * null——硬停防通知轰炸）。类型单份导出（T1 preflight 裁定：T5 前端 api 层
 * re-export 消费，不重复定义）。
 */
import { z } from "zod";

/** 目标快照（automationTask.uitestTargetJson；R15 显式 caseIds 快照）。
 *  varsOverride（工程版批 1 EN2）：调度触发面变量覆盖层——值域只开
 *  string（与 replayCase opts/IPC 通道面同口径；数组值属 configJson.vars
 *  静态层，loop.over 消费，触发覆盖面不开放），透传链 UitestBatchDeps
 *  .replay opts → replayCase opts → runTestSteps vars 最上层（后层胜）。
 *  可选位零缺省：缺席键不带（无 configJson/无覆盖时逐行为零变化）。 */
export interface UitestTarget {
  caseIds: number[];
  failFast: boolean;
  observe: boolean;
  varsOverride?: Record<string, string>;
}

/** 聚合项（automationRun.uitestResultJson 数组元素；R23 状态枚举，runId 仅
 * 执行项有值——case_missing/skipped 无 run） */
export interface UitestResultItem {
  caseId: number;
  caseName: string;
  runId?: number;
  status: "passed" | "failed" | "error" | "case_missing" | "skipped";
  passedSteps?: number;
  totalSteps?: number;
  durationMs?: number;
}

/** 批结果：status → automationRun.status；hardStop → 任务硬停；notifyBody
 * null=不通知 */
export interface UitestBatchOutcome {
  status: "success" | "failed";
  error?: string;
  hardStop: boolean;
  notifyBody: string | null;
}

/** 单用例重放摘要（replayCase T2 签名冻结无 durationMs——缺席/null 一律
 * 映射聚合项 durationMs 缺省，T6 如需再议） */
export interface UitestReplaySummary {
  id: number;
  status: string;
  passedSteps: number;
  failedSteps: number;
  totalSteps: number;
  durationMs?: number | null;
}

export interface UitestBatchDeps {
  /** 用例解析（真实接线=UitestRepo.getCase 归属过滤；null=已删/无权） */
  loadCase: (id: number) => Promise<{
    id: number;
    name: string;
    enabled: boolean;
    stepsJson: string;
  } | null>;
  /** 单用例重放（真实接线=replayCase；恒 schedule 触发，R22 heal 联动依据；
   *  varsOverride=EN2 调度触发面覆盖层透传） */
  replay: (
    userId: number,
    caseId: number,
    opts: {
      triggerType: "schedule";
      observe: boolean;
      varsOverride?: Record<string, string>;
    },
  ) => Promise<UitestReplaySummary>;
}

const uitestTargetSchema = z.object({
  caseIds: z.array(z.number().int()).min(1),
  failFast: z.boolean().default(false),
  observe: z.boolean().default(false),
  // EN2 触发面覆盖层（可选不带缺省值——缺席即键缺席，非空对象占位）
  varsOverride: z.record(z.string(), z.string()).optional(),
});

/** 目标快照解析：null/非法 JSON/结构不合（caseIds 空/含非整数）一律抛错——
 * 创建面 zod min 1 已拒（Review Focus 1 前端面），此处防运行时 DB 数据被改
 * 空/损坏，异常由 executeUitestTask 走批整体异常路径 */
export function parseUitestTarget(json: string | null): UitestTarget {
  if (json === null) {
    throw new Error("UITEST_TARGET_MISSING");
  }
  return uitestTargetSchema.parse(JSON.parse(json));
}

/** 缺失/短路项名字兜底（用例行不存在无从取名；caseId 仍够 T5 跳转定位） */
function missingName(caseId: number): string {
  return `#${caseId}`;
}

/** 通知文案（spec §3 通知条件：批含 failed/error 或含 case_missing；
 * hardStop 全缺恒 null——硬停不通知防轰炸）。固定中文（automation 执行链
 * 不跟 i18n，replaceVariables 先例）：通过率（执行项口径，R17）+ 首失败/
 * 首 error 名 + 缺失计数；执行项为零时省率段（不产 0/0） */
function buildNotifyBody(
  executed: UitestResultItem[],
  missingCount: number,
  hardStop: boolean,
): string | null {
  if (hardStop) {
    return null;
  }
  const firstFailure = executed.find(
    (item) => item.status === "failed" || item.status === "error",
  );
  if (!firstFailure && missingCount === 0) {
    return null;
  }
  const passed = executed.filter((item) => item.status === "passed").length;
  const parts: string[] = [];
  if (executed.length > 0) {
    parts.push(`通过 ${passed}/${executed.length}`);
  }
  if (firstFailure) {
    parts.push(
      firstFailure.status === "error"
        ? `首 error：${firstFailure.caseName}`
        : `首失败：${firstFailure.caseName}`,
    );
  }
  if (missingCount > 0) {
    parts.push(`${missingCount} 条用例已删除`);
  }
  return parts.join("，");
}

/**
 * 顺序批执行（R19 批内顺序，并行 worker 留三期）：逐 caseId resolve→
 * 分流 skipped/case_missing/执行→聚合。任一用例异常不中断批；批级异常
 * （loadCase 库错/target 非法由调用方先行抛出）向上传播走批整体异常路径。
 */
export async function runUitestBatch(
  deps: UitestBatchDeps,
  input: { userId: number; target: UitestTarget },
): Promise<{ items: UitestResultItem[]; outcome: UitestBatchOutcome }> {
  const { caseIds, failFast, observe } = input.target;
  if (caseIds.length === 0) {
    // 空集与全缺同口径硬停（parseUitestTarget 已拒空——防运行时 DB 被改空）
    return {
      items: [],
      outcome: {
        status: "failed",
        error: "case_missing_all",
        hardStop: true,
        notifyBody: null,
      },
    };
  }
  const items: UitestResultItem[] = [];
  let failedSeen = false;
  for (const caseId of caseIds) {
    if (failFast && failedSeen) {
      // failFast 短路（Review Focus 2）：剩余项 skipped 非 case_missing——
      // 不再 replay；名字仍解析供聚合展示（读不到兜底 #id）
      const row = await deps.loadCase(caseId);
      items.push({
        caseId,
        caseName: row ? row.name : missingName(caseId),
        status: "skipped",
      });
      continue;
    }
    const row = await deps.loadCase(caseId);
    if (!row) {
      // 已删（R20）：不中断批、不进批 status、计入通知防回归集静默缩水
      items.push({
        caseId,
        caseName: missingName(caseId),
        status: "case_missing",
      });
      continue;
    }
    if (!row.enabled) {
      // 用户主动停用（R20）：跳过不执行、不计通知
      items.push({ caseId, caseName: row.name, status: "skipped" });
      continue;
    }
    try {
      const summary = await deps.replay(input.userId, caseId, {
        triggerType: "schedule",
        observe,
        // EN2 覆盖层条件展开：缺席不带键（既有调用形状零变化）
        ...(input.target.varsOverride !== undefined
          ? { varsOverride: input.target.varsOverride }
          : {}),
      });
      items.push({
        caseId,
        caseName: row.name,
        runId: summary.id,
        status:
          summary.status === "passed"
            ? "passed"
            : summary.status === "failed"
              ? "failed"
              : "error",
        passedSteps: summary.passedSteps,
        totalSteps: summary.totalSteps,
        ...(typeof summary.durationMs === "number"
          ? { durationMs: summary.durationMs }
          : {}),
      });
      // failFast 只认 failed 短路（replay 抛错=error——基础设施抖动不吞
      // 后续用例取证）
      if (summary.status === "failed") {
        failedSeen = true;
      }
    } catch {
      // replay 抛错（R23 error 项）：不中断批；错误详情已由 replayCase
      // 自落 testRun.error（重放中断摘要），聚合项仅记状态
      items.push({ caseId, caseName: row.name, status: "error" });
    }
  }
  const missingCount = items.filter(
    (item) => item.status === "case_missing",
  ).length;
  const executed = items.filter(
    (item) =>
      item.status === "passed" ||
      item.status === "failed" ||
      item.status === "error",
  );
  const hardStop = missingCount === caseIds.length;
  // 批 status：硬停（全缺/空集）恒 failed（run failed + case_missing_all，
  // spec §3 R20）；常规路径只看执行项（R17）——实际执行项全 passed →
  // success；含 failed/error → failed（skipped/case_missing 不参与）
  const status =
    hardStop || executed.some((item) => item.status !== "passed")
      ? "failed"
      : "success";
  return {
    items,
    outcome: {
      status,
      ...(hardStop ? { error: "case_missing_all" } : {}),
      hardStop,
      notifyBody: buildNotifyBody(executed, missingCount, hardStop),
    },
  };
}
