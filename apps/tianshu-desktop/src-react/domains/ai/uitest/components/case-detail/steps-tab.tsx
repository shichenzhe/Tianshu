// src-react/domains/ai/uitest/components/case-detail/steps-tab.tsx
/**
 * 用例详情页「步骤」标签页（DR 批3 Task 13-A；规格 DR42，裁定 B3-14、B3-22）：
 * 工具条上的「叠加最近一次运行的结果」开关 + StepList。
 * - 开关只在用例有运行记录（lastRunId 非 null）时出，默认开，是页面内的本地状态
 *   （不进地址）。开着时查最近一次运行 ["uitest","run",lastRunId]（与运行结果页
 *   同一份缓存），经 groupRunSteps 归组交给 StepList；关着时 groups 为 null、行
 *   不可点。这次运行已被清理（runGet 回 null）时同不叠加。
 * - 点有结果行的步去最近一次运行的 ?step=N（来路 state 带用例 id——运行页的返回
 *   判据读它）；没有结果行的步不可点（StepList 的规则）。查看态不消费地址上的
 *   ?step=（B3-22：那是编辑态选中步用的）。
 * - 步骤解析不了（PA 批 4b 终审修复波；stepsJson 不是字符串的异常行同按解析失败
 *   处理）：不出清单与开关，出「步骤无法解析：原因」与原始 JSON。
 * - 没有步骤时显示 detail.emptySteps。
 * 编辑态（步骤编辑器、拾取提示条）在 Task 13-B 接上，那时 props 加 editing / draft /
 * updateDraft / recorder。
 */
import { useId, useMemo, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { UitestApi, type UitestCaseRow } from "../../api/uitest.api";
import { parseStepsOrError } from "../../lib/display";
import { RUNS_PATH } from "../../lib/run-list";
import { groupRunSteps } from "../../lib/run-viewer";
import { StepList } from "../step-list";

export interface StepsTabProps {
  row: UitestCaseRow;
}

export function StepsTab({ row }: StepsTabProps): JSX.Element {
  // 异常的行（stepsJson 不是字符串）同按解析失败处理：解析前先归一
  const stepsJson: string | undefined = row.stepsJson;
  const parsed = useMemo(() => parseStepsOrError(stepsJson ?? ""), [stepsJson]);
  if (parsed.error !== null) {
    return <BrokenSteps message={parsed.error} raw={stepsJson ?? ""} />;
  }
  return <StepPane row={row} steps={parsed.steps} />;
}

/** 步骤解析不了：说明带原因 + 原始 JSON */
function BrokenSteps({
  message,
  raw,
}: {
  message: string;
  raw: string;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div data-testid="steps-broken" className="space-y-3">
      <p data-testid="steps-error" className="text-sm text-destructive">
        {t("uitest:detail.stepsError", { message })}
      </p>
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          {t("uitest:detail.stepsRaw")}
        </p>
        <pre
          data-testid="steps-raw"
          className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-primary-subtle/40 p-3 font-mono text-xs"
        >
          {raw}
        </pre>
      </div>
    </div>
  );
}

/** 开关 + 清单：叠加与否是本地状态；最近一次运行的取数跟着开关启用 */
function StepPane({
  row,
  steps,
}: {
  row: UitestCaseRow;
  steps: UitestStep[];
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  const switchId = useId();
  const lastRunId = row.lastRunId;
  const [overlay, setOverlay] = useState(true);
  // enabled 为假时 queryFn 不会跑——null 分支只为过类型（RunView 的 useRunDetail 同款）
  const lastRun = useQuery({
    queryKey: ["uitest", "run", lastRunId],
    queryFn: async () =>
      lastRunId === null ? null : UitestApi.runGet(lastRunId),
    enabled: overlay && lastRunId !== null,
  });
  const detail = lastRun.data ?? null;
  const groups = useMemo(
    () => (detail === null ? null : groupRunSteps(detail.steps, steps)),
    [detail, steps],
  );
  const openStep = (index: number) =>
    navigate(`${RUNS_PATH}/${lastRunId}?step=${index}`, {
      state: { caseId: row.id },
    });
  return (
    <div
      data-testid="case-steps-tab"
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      {lastRunId !== null && (
        <div className="flex shrink-0 items-center gap-2">
          <Switch
            id={switchId}
            checked={overlay}
            onCheckedChange={setOverlay}
          />
          <Label htmlFor={switchId} className="text-xs text-muted-foreground">
            {t("uitest:detail.overlay")}
          </Label>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <StepList
          steps={steps}
          groups={overlay ? groups : null}
          onSelect={overlay ? openStep : null}
          emptyText={t("uitest:detail.emptySteps")}
        />
      </div>
    </div>
  );
}
