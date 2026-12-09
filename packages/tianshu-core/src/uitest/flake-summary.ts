// packages/tianshu-core/src/uitest/flake-summary.ts
/**
 * 用例抖动率聚合（工程版批 6 EN15，照 monitor-stats 聚合先例）：
 * 纯函数零依赖，桌面 uitest.repo 与 server uitest-run.repository
 * 双端同构消费。窗口语义（批内裁定 5）：flaky = 近 N 次终态既含
 * passed 又含 failed（全 failed=稳定失败不误导；error=基建故障
 * 不进分子分母）；flakeRate = failedCount / (passedCount+failedCount)，
 * 分母 0 时 null。statuses 顺序无关（集合判定），error 行由查询面
 * 占窗（近 N 条终态含 error）后原样传入本函数——本函数只滤类不裁窗。
 */
export const FLAKE_WINDOW = 10;

export interface FlakeSummary {
  flaky: boolean;
  failedCount: number;
  passedCount: number;
  /** 参与分母的 passed+failed 数（error 不计） */
  total: number;
  /** failedCount/total；total=0 时 null */
  flakeRate: number | null;
}

export function flakeSummaryOf(statuses: string[]): FlakeSummary {
  let passed = 0;
  let failed = 0;
  for (const s of statuses) {
    if (s === "passed") passed++;
    else if (s === "failed") failed++;
  }
  const total = passed + failed;
  return {
    flaky: passed > 0 && failed > 0,
    failedCount: failed,
    passedCount: passed,
    total,
    flakeRate: total > 0 ? failed / total : null,
  };
}
