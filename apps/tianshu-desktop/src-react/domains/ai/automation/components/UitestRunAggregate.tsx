// src-react/domains/ai/automation/components/UitestRunAggregate.tsx
/**
 * uitest 运行聚合渲染（uitest 二期 spec §5：任务详情运行历史行展开）：
 * automationRun.uitestResultJson（UitestResultItem[]）逐用例状态徽标
 * （五枚举 passed/failed/error/case_missing/skipped）+ 通过率（执行项
 * 口径，R17——skipped/case_missing 不参与，执行项为零省率段）+ 每项
 * 「查看用例」：条目带 runId 进那次运行的结果页 /module/ai/uitest/runs/:runId，
 * 带 state.caseId——结果页的「这次运行不存在或已被清理」态靠它出「打开用例」
 * （运行已被清理时不用另兜底）；没有 runId（case_missing / skipped）才跳用例
 * /module/ai/uitest/case/:id（DR 批4 Task 16，裁定 B4-41）。两个地址都经 uitest
 * 渲染层的单份构造器拼（runLocation / toCasePath，DR 批4 修复波 C1-13、C2-5）。
 * 防御性解析（T3 known
 * boundary：64KB 截断可致非法 JSON）——失败显示降级文案不崩；空数组
 * （executeUitestTask 批前异常路径恒写 "[]"）显错误文案不渲染空盒。
 * 工程版批 6 扩（EN16）：failed 项带 failureHint 时状态徽标旁追加
 * 疑因小标（七枚举 i18n；值域外类不渲染——白名单判定）。
 */
import { useTranslation } from "react-i18next";
import { useNavigate, type NavigateFunction } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toCasePath } from "@/domains/ai/uitest/lib/case-detail-route";
import { runLocation } from "@/domains/ai/uitest/lib/run-list";
import { formatDuration, localizeRunError } from "../lib/run-display";
import type { RunRecord, UitestResultItem } from "../api/automation.api";

/** 五枚举 → 徽标色类（主题 token；passed 绿照 uitest StatusPill
 *  emerald 先例，case_missing 计入通知防回归集缩水——警示色） */
const ITEM_CLASSES: Record<UitestResultItem["status"], string> = {
  passed:
    "border-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  failed: "",
  error: "",
  case_missing: "",
  skipped: "",
};

const ITEM_KEYS: Record<UitestResultItem["status"], string> = {
  passed: "chat:automation.history.uitestPassed",
  failed: "chat:automation.history.uitestFailed",
  error: "chat:automation.history.uitestError",
  case_missing: "chat:automation.history.uitestCaseMissing",
  skipped: "chat:automation.history.uitestSkipped",
};

/** failureHint 七类 → i18n key（工程版批 6 EN16；classifyUitestFailure
 *  值域 UitestFailureHint）。Record 命中判定即白名单——聚合 JSON 值域外
 *  类/空串不渲染（防御解析边界同 parseAggregate 口径） */
const HINT_KEYS: Record<string, string> = {
  assertion: "uitest:failureHint_assertion",
  timeout: "uitest:failureHint_timeout",
  network: "uitest:failureHint_network",
  navigation: "uitest:failureHint_navigation",
  selector: "uitest:failureHint_selector",
  credential: "uitest:failureHint_credential",
  unknown: "uitest:failureHint_unknown",
};

/** 聚合列防御解析：缺失/非法 JSON/非数组/项结构残缺一律 null → 降级文案
 * （项仅要求 caseId:number + status:五枚举，其余字段可选缺省展示） */
function parseAggregate(
  json: string | null | undefined,
): UitestResultItem[] | null {
  if (!json) {
    return null;
  }
  try {
    const raw: unknown = JSON.parse(json);
    if (!Array.isArray(raw)) {
      return null;
    }
    const items: UitestResultItem[] = [];
    for (const entry of raw) {
      if (
        !entry ||
        typeof entry !== "object" ||
        typeof (entry as UitestResultItem).caseId !== "number"
      ) {
        return null;
      }
      const item = entry as UitestResultItem;
      if (!Object.prototype.hasOwnProperty.call(ITEM_KEYS, item.status)) {
        return null;
      }
      items.push(item);
    }
    return items;
  } catch {
    return null;
  }
}

/** 「查看用例」的去处（裁定 B4-41）：条目带 runId 进那次运行的结果页，并带来路的
 *  用例 id——运行已被清理时，结果页的「这次运行不存在或已被清理」态靠它出「打开
 *  用例」（与 RunsView 行点击的 openRun 同一形状；不带的话那个态里只有「返回运行
 *  记录」，从「查看用例」进来反而到不了用例）；没有 runId（case_missing / skipped）
 *  才直接跳用例，不带 state（目标就是用例页） */
function viewCase(navigate: NavigateFunction, item: UitestResultItem): void {
  if (item.runId === undefined) {
    navigate(toCasePath(item.caseId));
    return;
  }
  const target = runLocation(item.runId, item.caseId);
  navigate(target.pathname, { state: target.state });
}

export function UitestRunAggregate({ run }: { run: RunRecord }) {
  const { t } = useTranslation(["chat", "uitest"]);
  const navigate = useNavigate();
  const items = parseAggregate(run.uitestResultJson);
  if (items === null) {
    return (
      <p className="mt-1 rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">
        {t("chat:automation.history.uitestParseFailed")}
      </p>
    );
  }
  if (items.length === 0) {
    // 批异常 run（executeUitestTask 批前异常路径恒写 "[]"）：错误文案
    // 不被空盒吞（Minor 1，既有 failed 展开同款 localizeRunError 链）
    return (
      <pre className="mt-1 whitespace-pre-wrap rounded-md bg-muted/60 p-2 text-xs text-destructive">
        {localizeRunError(run.error, t) ||
          t("chat:automation.history.errorDetail")}
      </pre>
    );
  }
  // 通过率执行项口径（R17）：skipped/case_missing 不参与；执行项为零
  // 省率段（不产 0/0，照通知文案 buildNotifyBody 同语义）
  const executed = items.filter(
    (item) =>
      item.status === "passed" ||
      item.status === "failed" ||
      item.status === "error",
  );
  const passed = executed.filter((item) => item.status === "passed").length;
  return (
    <div className="mt-1 space-y-1 rounded-md bg-muted/60 p-2">
      {executed.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("chat:automation.history.uitestPassRate")}{" "}
          <span className="font-medium text-foreground">
            {passed}/{executed.length}
          </span>
        </p>
      )}
      {items.map((item) => (
        <div
          key={item.caseId}
          className="flex items-center gap-2 text-xs text-foreground"
        >
          <Badge
            variant={
              item.status === "passed"
                ? "outline"
                : item.status === "skipped"
                  ? "secondary"
                  : "destructive"
            }
            className={`shrink-0 ${ITEM_CLASSES[item.status]}`}
          >
            {t(ITEM_KEYS[item.status])}
          </Badge>
          {/* 疑因小标（EN16）：仅 failed 且 hint 在七类值域内 */}
          {item.status === "failed" &&
            item.failureHint !== undefined &&
            HINT_KEYS[item.failureHint] !== undefined && (
              <Badge
                variant="outline"
                className="shrink-0 border-0 bg-amber-100 px-1.5 py-0 font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300"
              >
                {t(HINT_KEYS[item.failureHint])}
              </Badge>
            )}
          <span className="min-w-0 flex-1 truncate">{item.caseName}</span>
          {item.totalSteps !== undefined && (
            <span className="shrink-0 text-muted-foreground">
              {t("uitest:run.stepsSummary", {
                passed: item.passedSteps ?? 0,
                total: item.totalSteps,
              })}
            </span>
          )}
          {item.durationMs !== undefined && (
            <span className="shrink-0 text-muted-foreground">
              {formatDuration(item.durationMs)}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 px-1.5 text-xs text-muted-foreground hover:bg-primary-subtle hover:text-primary"
            onClick={() => viewCase(navigate, item)}
          >
            {t("chat:automation.history.uitestViewCase")}
            <ChevronRight className="h-3 w-3" />
          </Button>
        </div>
      ))}
    </div>
  );
}
