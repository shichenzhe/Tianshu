/**
 * uitest 定时回归批语义纯函数（uitest 二期 spec §3，R15/R17/R19/R20/R22/R23）：
 * 目标快照解析（zod）+ 批内工作池并发执行的状态机。loadCase/replay 全注入
 * （spec §7 测试策略「repo/host 全注入 mock」）——本模块零 prisma/浏览器
 * 依赖，真实依赖由 automation-runner 的 executeUitestTask 接线
 * （UitestRepo.getCase 归属过滤 + replayCase schedule 触发）。语义逐字
 * （R20）：已删=case_missing 项（不中断批、不进批 status、计入通知）；
 * enabled=false=skipped 项（不执行不计通知）；全缺/空集=failed+
 * case_missing_all+hardStop（executeUitestTask 据此照 graph_missing 硬停
 * 任务）；failFast 首 failed 后未启动项 skipped（不再 replay，Review
 * Focus 2——名字仍经 loadCase 解析供聚合展示，缺失兜底 #id，状态恒
 * skipped 非 case_missing）；批 status 只看执行项（R17，failed/error 均
 * failed）；notifyBody 只因 failed/error/case_missing 产生（hardStop 恒
 * null——硬停防通知轰炸）。类型单份导出（T1 preflight 裁定：T5 前端 api
 * 层 re-export 消费，不重复定义）。
 * 工程版批 6（EN14/EN16）：R19「批内顺序」由本批兑现为工作池并发——
 * input.concurrency 可选（缺省 1=原顺序行为零变化；observe 单路语义纯
 * 函数内钳制 1）、输出恒按 caseIds 输入序稳定排列；failed 项按摘要
 * error 分类携带 failureHint（classifyUitestFailure 单源 @tianshu/core），
 * 通知按类聚合计数段。
 *
 * 镜像纪律：本文件与 apps/tianshu-server/src/modules/automation/uitest-batch.ts
 * 语义镜像但实现分置（R87）——server 侧无 enabled/failFast/observe/
 * notifyBody 差异位、键控 centralCaseId string、执行面 R97 全局锁串行；
 * 改并发池/摘要组装须双端同改（双份不在 drift manifest，人工比对）。
 */
import { classifyUitestFailure } from "@tianshu/core";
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
 * 执行项有值——case_missing/skipped 无 run）。failureHint（工程版批 6
 * EN16，裁定 7）：仅 failed 且摘要带 error 文本时落键（error 抛错项无文本
 * 数据源不带；passed 不带）——值域 UitestFailureHint 七类字符串 */
export interface UitestResultItem {
  caseId: number;
  caseName: string;
  runId?: number;
  status: "passed" | "failed" | "error" | "case_missing" | "skipped";
  passedSteps?: number;
  totalSteps?: number;
  durationMs?: number;
  failureHint?: string;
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
 * 映射聚合项 durationMs 缺省，T6 如需再议）。error 位补声明（工程版批 6
 * EN16）：现款 failed 终态恒 null（D-i 核查——core runner 仅 error 终态
 * 置 runError），uitest-ipc.ts 摘要组装点补失败步 detail 回退后语义为
 * 「终态 failed/error 时携带失败原因文本」——failureHint 分类数据源 */
export interface UitestReplaySummary {
  id: number;
  status: string;
  passedSteps: number;
  failedSteps: number;
  totalSteps: number;
  durationMs?: number | null;
  error?: string | null;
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

/** failureHint 类名中文映射（工程版批 6 EN16；automation 链硬编码中文
 *  先例——通知不跟 i18n，replaceVariables 同口径） */
const HINT_LABELS_ZH: Record<string, string> = {
  assertion: "断言失败",
  timeout: "超时",
  network: "网络异常",
  navigation: "导航失败",
  selector: "选择器未命中",
  credential: "凭据故障",
  unknown: "未知原因",
};

/** 通知文案（spec §3 通知条件：批含 failed/error 或含 case_missing；
 * hardStop 全缺恒 null——硬停不通知防轰炸）。固定中文（automation 执行链
 * 不跟 i18n，replaceVariables 先例）：通过率（执行项口径，R17）+ 首失败/
 * 首 error 名 + 失败疑因按类聚合计数段（EN16，裁定 8——段位在首失败段
 * 之后、缺失计数段之前，类内降序）+ 缺失计数；执行项为零时省率段（不产
 * 0/0） */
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
  // EN16（裁定 8）：failed 项按 failureHint 类聚合计数（降序列举）——
  // 仅 failed 项带 hint（error 抛错无文本数据源、passed 不带）
  const hintCounts = new Map<string, number>();
  for (const item of executed) {
    if (item.status === "failed" && item.failureHint) {
      hintCounts.set(
        item.failureHint,
        (hintCounts.get(item.failureHint) ?? 0) + 1,
      );
    }
  }
  const hintParts = [...hintCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(
      ([hint, count]) =>
        `${count} 条疑因${HINT_LABELS_ZH[hint] ?? HINT_LABELS_ZH.unknown}`,
    );
  if (hintParts.length > 0) {
    parts.push(hintParts.join("，"));
  }
  if (missingCount > 0) {
    parts.push(`${missingCount} 条用例已删除`);
  }
  return parts.join("，");
}

/**
 * 并发池批执行（R19 原顺序语义由工程版批 6 EN14 兑现为工作池）：固定
 * worker 各自 cursor 领任务 → 逐项 resolve→分流 skipped/case_missing/
 * 执行 → items 按输入 index 直写（裁定 1 稳定排序——完成顺序无论如何
 * 交错，输出恒按 caseIds 输入序）。cursor++/failedSeen 均在单线程事件
 * 循环的同步段读写（领任务与越界判定间无 await——无丢失窗口），无需
 * 原子原语。任一用例异常不中断批；批级异常（loadCase 库错/target 非法
 * 由调用方先行抛出）向上传播走批整体异常路径。
 */
export async function runUitestBatch(
  deps: UitestBatchDeps,
  input: {
    userId: number;
    target: UitestTarget;
    /** EN14 批 6：工作池并发度（宿主经 option uitestBatchConcurrency
     *  读出传入；纯函数不触库）；缺省 1=原顺序行为 */
    concurrency?: number;
  },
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
  // 裁定 3：observe 单路语义钳制（纯函数内——宿主忘钳也保安全）；缺省 1
  // =原顺序行为；上限 clamp 到任务数（多余 worker 零任务白建）
  const concurrency = observe
    ? 1
    : Math.max(1, Math.min(input.concurrency ?? 1, caseIds.length));
  // 输入 index 直写（稳定排序裁定 1）；全 worker 收工后各槽必被覆盖
  const items: (UitestResultItem | null)[] = new Array(caseIds.length).fill(
    null,
  );
  let failedSeen = false;
  let cursor = 0;
  const runOne = async (index: number): Promise<void> => {
    const caseId = caseIds[index];
    if (failFast && failedSeen) {
      // failFast 领任务判定（裁定 2，EN14 并发重定义）：失败后未启动项
      // 跳过、在途项不中断（其 summary 正常进聚合）。剩余项 skipped 非
      // case_missing——不再 replay；名字仍解析供聚合展示（读不到兜底 #id）
      const row = await deps.loadCase(caseId);
      items[index] = {
        caseId,
        caseName: row ? row.name : missingName(caseId),
        status: "skipped",
      };
      return;
    }
    const row = await deps.loadCase(caseId);
    if (!row) {
      // 已删（R20）：不中断批、不进批 status、计入通知防回归集静默缩水
      items[index] = {
        caseId,
        caseName: missingName(caseId),
        status: "case_missing",
      };
      return;
    }
    if (!row.enabled) {
      // 用户主动停用（R20）：跳过不执行、不计通知
      items[index] = { caseId, caseName: row.name, status: "skipped" };
      return;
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
      items[index] = {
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
        // EN16（裁定 7）：仅 failed 且摘要带 error 文本才分类落键
        ...(summary.status === "failed" && summary.error
          ? { failureHint: classifyUitestFailure(summary.error) }
          : {}),
        ...(typeof summary.durationMs === "number"
          ? { durationMs: summary.durationMs }
          : {}),
      };
      // failFast 只认 failed 短路（replay 抛错=error——基础设施抖动不吞
      // 后续用例取证；case_missing 同理不置）
      if (summary.status === "failed") {
        failedSeen = true;
      }
    } catch {
      // replay 抛错（R23 error 项）：不中断批；错误详情已由 replayCase
      // 自落 testRun.error（重放中断摘要），聚合项仅记状态（无文本数据
      // 源不带 failureHint）
      items[index] = { caseId, caseName: row.name, status: "error" };
    }
  };
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= caseIds.length) return;
      await runOne(index);
    }
  });
  await Promise.all(workers);
  const settled = items as UitestResultItem[];
  const missingCount = settled.filter(
    (item) => item.status === "case_missing",
  ).length;
  const executed = settled.filter(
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
    items: settled,
    outcome: {
      status,
      ...(hardStop ? { error: "case_missing_all" } : {}),
      hardStop,
      notifyBody: buildNotifyBody(executed, missingCount, hardStop),
    },
  };
}
