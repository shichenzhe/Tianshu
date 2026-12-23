// src-react/domains/ai/uitest/components/case-detail/steps-tab.tsx
/**
 * 用例详情页「步骤」标签页（DR 批3 Task 13-A / 13-B；规格 DR42、DR43，裁定 B3-14、
 * B3-21、B3-22）。
 * 查看态——工具条上的「叠加最近一次运行的结果」开关 + StepList：
 * - 开关只在用例有运行记录（lastRunId 非 null）时出，是页面内的本地状态（不进
 *   地址）。开着时把最近一次运行 ["uitest","run",lastRunId]（与运行结果页同一份
 *   缓存）经 groupRunSteps 归组交给 StepList；关着时 groups 为 null、行不可点。
 * - 取数不跟开关走（终审修复波 R-03；计划 Task 13 Step 3 的缺口）：结果行按
 *   stepIndex 对到当前清单的第 N 行，那次运行之后插入 / 删除 / 拖动过步骤就整体
 *   错位（失败步的红底落到别的步上、点行去的结果页画的是另一步）。先按这次运行
 *   的 stepsSnapshotJson 与当前 steps 判对不对得上（lib/run-viewer 的
 *   snapshotMatchesSteps）：用户没动过开关时默认「对得上就叠加、对不上就不叠加」，
 *   动过之后以用户为准（对不上也允许手动打开）；开关旁出一句提示——对不上
 *   overlayStale，runGet 失败 / 回 null（那次运行已被清理）overlayUnavailable
 *   （13-A 延后的「静默降级」收进同一个提示位），取数在途时不出。
 * - 点有结果行的步去最近一次运行的 ?step=N（来路 state 带用例 id——运行页的返回
 *   判据读它）；没有结果行的步不可点（StepList 的规则）。查看态不消费地址上的
 *   ?step=（B3-22：那是编辑态选中步用的）。
 * - 步骤解析不了（PA 批 4b 终审修复波；stepsJson 不是字符串的异常行同按解析失败
 *   处理）：不出清单与开关，出「步骤无法解析：原因」与原始 JSON。
 * - 没有步骤时显示 detail.emptySteps。
 * 编辑态（DR43：原样复用步骤编辑器，录制和拾取的工具条也在里面）——StepsEditor：
 *   onChange 经 updateDraft 把步骤写回草稿；选中卡的上报与外部锚点推进取自
 *   recorder（B3-21：选中步的 ref 与 externalSelect 归 hooks/use-case-recorder）；
 *   地址上的 ?step=N（DR5 / B3-22）由页面合成进 recorder.externalSelect 下发到编辑
 *   器。步骤解析不了的行经「恢复草稿」进编辑面时照出编辑器——保存链的第一道闸兜底
 *   （PA 批 4b 终审 I-1：旧草稿不能写回去覆盖解析不了的步骤）。
 */
import { useId, useMemo, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  UitestApi,
  type UitestCaseRow,
  type UitestRunDetail,
} from "../../api/uitest.api";
import type { CaseRecorder } from "../../hooks/use-case-recorder";
import { parseStepsOrError } from "../../lib/display";
import { runLocation } from "../../lib/run-list";
import { groupRunSteps, snapshotMatchesSteps } from "../../lib/run-viewer";
import StepsEditor from "../editor/steps-editor";
import type { CaseEditDraft } from "../editor/use-case-draft";
import { HOVER_CLASS } from "../ui-classes";
import { StepList } from "../step-list";

export interface StepsTabProps {
  row: UitestCaseRow;
  /** 编辑态：出步骤编辑器而不是清单 */
  editing: boolean;
  draft: CaseEditDraft | null;
  updateDraft: (
    patch:
      | Partial<CaseEditDraft>
      | ((prev: CaseEditDraft) => Partial<CaseEditDraft>),
  ) => void;
  recorder: CaseRecorder;
}

export function StepsTab({
  row,
  editing,
  draft,
  updateDraft,
  recorder,
}: StepsTabProps): JSX.Element {
  // 异常的行（stepsJson 不是字符串）同按解析失败处理：解析前先归一。解析在分支
  // 之前——hook 不能随 editing 翻转增减
  const stepsJson: string | undefined = row.stepsJson;
  const parsed = useMemo(() => parseStepsOrError(stepsJson ?? ""), [stepsJson]);
  if (editing && draft !== null) {
    return (
      <EditPane draft={draft} updateDraft={updateDraft} recorder={recorder} />
    );
  }
  if (parsed.error !== null) {
    return (
      <BrokenSteps
        message={parsed.error}
        // 原始 JSON 兜全：字符串原样，不是字符串的异常行（undefined / 对象）
        // 序列化后显示（终审修复波 R-14——头注说了要兜就兜全）
        raw={
          typeof stepsJson === "string"
            ? stepsJson
            : (JSON.stringify(stepsJson) ?? "")
        }
      />
    );
  }
  return <StepPane row={row} steps={parsed.steps} />;
}

/** 编辑态：拾取进行中的提示条（第三批 spec §3-3——取消入口同区：拾取指示只在注入
 *  页内，渲染层此前没有取消通道）+ 步骤编辑器（受控——步骤在草稿里，改动经
 *  updateDraft 写回；录制启停、「添加断言」、「选取元素」都在编辑器的工具条 / 表单
 *  里，状态与处理函数全部取自 recorder——编辑器不自持录制态） */
function EditPane({
  draft,
  updateDraft,
  recorder,
}: {
  draft: CaseEditDraft;
  updateDraft: StepsTabProps["updateDraft"];
  recorder: CaseRecorder;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="case-steps-tab"
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      {recorder.pickingKind !== null && (
        <div
          data-testid="pick-hint"
          className="flex shrink-0 items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary-subtle px-3 py-2"
        >
          <span className="text-sm text-foreground">
            {t(
              recorder.pickingKind === "locator"
                ? "uitest:recorder.pickElement"
                : `uitest:recorder.${recorder.pickingKind}`,
            )}{" "}
            …
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={`h-7 shrink-0 ${HOVER_CLASS}`}
            data-testid="pick-cancel"
            onClick={recorder.cancelPick}
          >
            {t("uitest:recorder.cancelPick")}
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <StepsEditor
          steps={draft.steps}
          onChange={(steps) => updateDraft({ steps })}
          recording={recorder.recording}
          onToggleRecord={() => void recorder.toggleRecord()}
          onPickAssert={recorder.pickAssert}
          onSelectedChange={recorder.onSelectedChange}
          onPick={recorder.pickLocator}
          externalSelect={recorder.externalSelect}
        />
      </div>
    </div>
  );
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

/** 开关旁的提示文案键（终审修复波 R-03；13-A 延后的「静默降级」收进同一个提示位）：
 *  runGet 失败、或回 null（那次运行已被清理）→ overlayUnavailable；快照与当前
 *  步骤对不上 → overlayStale；取数在途或对得上 → null。「失败」只算手里没有数据
 *  的那次（复审补修 S-5）：有缓存数据时后台重取失败，叠加照画着，不出「没有读到」
 *  ——与版本历史右栏同一个判据 */
function overlayHintKey(
  query: UseQueryResult<UitestRunDetail | null>,
  matches: boolean | null,
): "uitest:detail.overlayUnavailable" | "uitest:detail.overlayStale" | null {
  if (query.data === null || (query.isError && query.data === undefined)) {
    return "uitest:detail.overlayUnavailable";
  }
  return matches === false ? "uitest:detail.overlayStale" : null;
}

/** 开关 + 清单。取数不跟开关走（终审修复波 R-03）：结果行按 stepIndex 对到当前
 *  清单的第 N 行，那次运行之后步骤改过就整体错位——所以先按这次运行的
 *  stepsSnapshotJson 与当前 steps 判对不对得上，再定叠加与否：用户没动过开关时
 *  默认「对得上就叠加、对不上就不叠加」（行不可点）；动过之后以用户为准（对不上
 *  也允许手动打开，提示仍在）。提示另说出不了结果的情形（取数失败 / 运行已清理） */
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
  // 用户动过开关后的选择；null = 没动过（默认值随对位判定走）
  const [overlayChoice, setOverlayChoice] = useState<boolean | null>(null);
  const lastRun = useQuery({
    queryKey: ["uitest", "run", lastRunId],
    queryFn: async () =>
      lastRunId === null ? null : UitestApi.runGet(lastRunId),
    enabled: lastRunId !== null,
  });
  const detail = lastRun.data ?? null;
  const matches = useMemo(
    () =>
      detail === null
        ? null
        : snapshotMatchesSteps(detail.run.stepsSnapshotJson, steps),
    [detail, steps],
  );
  const overlay = overlayChoice ?? matches ?? true;
  const hint = overlayHintKey(lastRun, matches);
  const groups = useMemo(
    () => (detail === null ? null : groupRunSteps(detail.steps, steps)),
    [detail, steps],
  );
  // 进结果页并选中这一步（?step=N）：地址与来路 state 经 runLocation 拼——
  // state.caseId 是契约（运行被清理时结果页据此给「打开用例」）。清单只在有最近
  // 运行时渲染（lastRunId 非 null），这里再收一次类型
  const openStep = (index: number) => {
    if (lastRunId === null) return;
    const target = runLocation(lastRunId, row.id);
    navigate(`${target.pathname}?step=${index}`, { state: target.state });
  };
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
            onCheckedChange={setOverlayChoice}
          />
          <Label htmlFor={switchId} className="text-xs text-muted-foreground">
            {t("uitest:detail.overlay")}
          </Label>
          {hint !== null && (
            <span
              data-testid="overlay-hint"
              className="text-xs text-muted-foreground"
            >
              {t(hint)}
            </span>
          )}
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
