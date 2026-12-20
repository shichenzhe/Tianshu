// src-react/domains/ai/uitest/components/run-viewer/screenshot-tab.tsx
/**
 * 运行查看器的「截图」标签（DR 批2 Task 5；规格 DR31，裁定 R-13、R-20、
 * R-27）：显示这一组结果行里要看的那张截图（lib/run-viewer 的
 * screenshotRowOf——焦点行的，没有就取组内第一张有图的行）。
 * - 没有截图（用例没开「每步截图」，或这一步被跳过没落图）：一行说明 +
 *   去用例配置的链接（R-27；视觉步也不例外——DR31「没有截图时显示这一步
 *   没有截图」）；
 * - 非视觉步：失败截图一张（图位 run-step-shot）；
 * - 视觉步（三期 R27 双信源判定）：容器 run-step-visual——模式按钮组
 *   「实际 / 基线 / 差异」各只加载那一张（R-20；行上没带的图不出按钮）、「并排」
 *   开关（有几张图摆几张）、diff 率徽标、「设为新基线」（run 结束且这一步有
 *   实际图才出——IPC 侧同样校验，双层 gating，三期 R29①；成功后失效基线图
 *   的缓存）。
 *   看图模式与并排开关记在本层：换选中的步不复位（中间夹着非视觉步也
 *   不复位）；新选的步没有正在看的那张图时回落到默认（实际，否则基线）。
 * 读图件是 run-image 的 RunImage（缩略图 + 放大 Dialog）。
 */
import { useState, type JSX, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import type { UitestRunStatus, UitestStepRow } from "../../api/uitest.api";
import { UitestApi } from "../../api/uitest.api";
import {
  isVisualStepRow,
  parseDiffRatio,
  screenshotRowOf,
  type StepGroup,
} from "../../lib/run-viewer";
import { RunImage } from "./run-image";

/** 视觉步的三张图 */
type ShotMode = "actual" | "baseline" | "diff";

/** 三张图的固定次序（模式按钮组、单图默认值、并排摆放共用；首项是默认） */
const MODE_ORDER: readonly ShotMode[] = ["actual", "baseline", "diff"];

/** 模式按钮文案 */
const MODE_LABEL_KEY: Record<ShotMode, string> = {
  actual: "uitest:viewer.modeActual",
  baseline: "uitest:viewer.modeBaseline",
  diff: "uitest:viewer.modeDiff",
};

/** 图位文案（缩略图 alt / 放大标题 / 并排时的标签；沿用三期词条） */
const SLOT_LABEL_KEY: Record<ShotMode, string> = {
  actual: "uitest:run.actualImg",
  baseline: "uitest:run.baselineImg",
  diff: "uitest:run.diffImg",
};

/** 图位缩略图按钮的 testid（沿用三期） */
const SLOT_TEST_ID: Record<ShotMode, string> = {
  actual: "run-step-actual",
  baseline: "run-step-baseline",
  diff: "run-step-diff",
};

/** 基线图相对路径（约定：数据根 uitest/baselines/<caseId>/step-<n>.png） */
const baselineRelPath = (caseId: number, step: UitestStepRow): string =>
  `uitest/baselines/${caseId}/step-${step.stepIndex}.png`;

/** 这一步三张图各自的相对路径；行上没带的（实际 / 差异）不出键 */
function imagePaths(
  caseId: number,
  step: UitestStepRow,
): Partial<Record<ShotMode, string>> {
  const paths: Partial<Record<ShotMode, string>> = {
    baseline: baselineRelPath(caseId, step),
  };
  if (step.screenshotPath !== null) paths.actual = step.screenshotPath;
  if (step.diffImageRelPath !== null) paths.diff = step.diffImageRelPath;
  return paths;
}

/** 没有截图的步：一行说明 + 去用例配置的链接（R-27） */
function NoScreenshot({ caseId }: { caseId: number }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="run-view-no-screenshot"
      className="space-y-1 text-xs text-muted-foreground"
    >
      <p>{t("uitest:viewer.noScreenshot")}</p>
      <Link
        to={`/module/ai/uitest/case/${caseId}?tab=config`}
        className="text-primary hover:underline"
      >
        {t("uitest:viewer.openStepScreenshots")}
      </Link>
    </div>
  );
}

/** 「设为新基线」的进行中态与动作（三期 R29① 口径照旧）：成功 toast 并
 *  失效基线图缓存（下次渲染读新图）；业务拒绝与异常都 toast.error */
function useSetBaseline(runId: number, caseId: number, step: UitestStepRow) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const [setting, setSetting] = useState(false);

  async function setBaseline(): Promise<void> {
    setSetting(true);
    try {
      const result = await UitestApi.setBaseline(runId, step.stepIndex);
      if (result.ok) {
        toast.success(t("uitest:run.baselineSet"));
        await queryClient.invalidateQueries({
          queryKey: [
            "uitest",
            "screenshot",
            runId,
            baselineRelPath(caseId, step),
          ],
        });
      } else {
        toast.error(
          t("uitest:run.baselineSetFailed", { message: result.error }),
        );
      }
    } catch (e) {
      toast.error(
        t("uitest:run.baselineSetFailed", { message: mapIpcError(e) }),
      );
    } finally {
      setSetting(false);
    }
  }

  return { setting, setBaseline };
}

/** 小开关按钮（模式按钮组 / 并排开关共用）：aria-pressed，点亮用主题主色 */
function ToggleButton({
  testId,
  pressed,
  onClick,
  children,
}: {
  testId: string;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={pressed}
      className={cn(
        "cursor-pointer rounded-md border px-2 py-0.5 text-xs transition-colors",
        pressed
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border/50 text-muted-foreground hover:border-primary/30 hover:bg-primary-subtle hover:text-primary",
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** diff 率徽标（detail 文案「视觉基线不一致：diff 25% > 阈 2%」解析） */
function DiffBadge({ ratio }: { ratio: string }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <Badge
      data-testid="run-step-diff-badge"
      variant="outline"
      className="border-destructive/40 px-1.5 py-0 text-destructive"
    >
      {t("uitest:run.visualDiffBadge", { ratio })}
    </Badge>
  );
}

/** 「设为新基线」按钮（出不出由调用方 gating：run 结束且这一步有实际图） */
function SetBaselineButton({
  setting,
  onClick,
}: {
  setting: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      data-testid="run-step-set-baseline"
      variant="outline"
      size="sm"
      className="h-6 px-2 text-xs hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
      disabled={setting}
      onClick={onClick}
    >
      {setting && <Loader2 className="h-3 w-3 animate-spin" />}
      {t("uitest:run.setBaseline")}
    </Button>
  );
}

/** 一个图位：并排时顶上带标签 */
function ShotSlot({
  runId,
  mode,
  relPath,
  captioned,
}: {
  runId: number;
  mode: ShotMode;
  relPath: string;
  captioned: boolean;
}) {
  const { t } = useTranslation(["uitest"]);
  const label = t(SLOT_LABEL_KEY[mode]);
  return (
    <div className="min-w-0">
      {captioned && <p className="text-xs text-muted-foreground">{label}</p>}
      <RunImage
        runId={runId}
        relPath={relPath}
        label={label}
        testId={SLOT_TEST_ID[mode]}
      />
    </div>
  );
}

/** 视觉块的工具行：模式按钮组 + 并排开关，后面跟调用方给的尾部控件
 *  （diff 率徽标 / 设为新基线） */
function VisualToolbar({
  modes,
  active,
  onModeChange,
  sideBySide,
  onSideBySideChange,
  children,
}: {
  modes: readonly ShotMode[];
  active: ShotMode;
  onModeChange: (mode: ShotMode) => void;
  sideBySide: boolean;
  onSideBySideChange: (sideBySide: boolean) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {modes.map((mode) => (
          <ToggleButton
            key={mode}
            testId={`run-view-mode-${mode}`}
            pressed={active === mode}
            onClick={() => onModeChange(mode)}
          >
            {t(MODE_LABEL_KEY[mode])}
          </ToggleButton>
        ))}
      </div>
      <ToggleButton
        testId="run-view-side-by-side"
        pressed={sideBySide}
        onClick={() => onSideBySideChange(!sideBySide)}
      >
        {t("uitest:viewer.sideBySide")}
      </ToggleButton>
      {children}
    </div>
  );
}

/** 这次要摆的图：单图模式一张，并排时这一步有几张摆几张（多张时带标签） */
function ShotRow({
  runId,
  shown,
  paths,
}: {
  runId: number;
  shown: readonly ShotMode[];
  paths: Partial<Record<ShotMode, string>>;
}) {
  return (
    <div className="flex flex-wrap items-start gap-3">
      {shown.map((mode) => {
        const relPath = paths[mode];
        return relPath === undefined ? null : (
          <ShotSlot
            key={mode}
            runId={runId}
            mode={mode}
            relPath={relPath}
            captioned={shown.length > 1}
          />
        );
      })}
    </div>
  );
}

/** 视觉步展开块：工具行 + 图 */
function VisualStepBlock({
  runId,
  caseId,
  runStatus,
  step,
  picked,
  onModeChange,
  sideBySide,
  onSideBySideChange,
}: {
  runId: number;
  caseId: number;
  runStatus: UitestRunStatus;
  step: UitestStepRow;
  picked: ShotMode;
  onModeChange: (mode: ShotMode) => void;
  sideBySide: boolean;
  onSideBySideChange: (sideBySide: boolean) => void;
}) {
  const paths = imagePaths(caseId, step);
  const modes = MODE_ORDER.filter((mode) => paths[mode] !== undefined);
  // 正在看的那张这一步没有（换步后）→ 回落到默认：有实际图是实际，否则基线
  const active = modes.includes(picked) ? picked : modes[0]!;
  const { setting, setBaseline } = useSetBaseline(runId, caseId, step);
  const diffRatio = parseDiffRatio(step.detail);
  return (
    <div data-testid="run-step-visual" className="space-y-2">
      <VisualToolbar
        modes={modes}
        active={active}
        onModeChange={onModeChange}
        sideBySide={sideBySide}
        onSideBySideChange={onSideBySideChange}
      >
        {diffRatio !== null && <DiffBadge ratio={diffRatio} />}
        {runStatus !== "running" && step.screenshotPath !== null && (
          <SetBaselineButton
            setting={setting}
            onClick={() => void setBaseline()}
          />
        )}
      </VisualToolbar>
      <ShotRow
        runId={runId}
        shown={sideBySide ? modes : [active]}
        paths={paths}
      />
    </div>
  );
}

export interface ScreenshotTabProps {
  runId: number;
  caseId: number;
  runStatus: UitestRunStatus;
  /** 查看器正在看的那一组结果行 */
  group: StepGroup;
}

export function ScreenshotTab({
  runId,
  caseId,
  runStatus,
  group,
}: ScreenshotTabProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  // 看图模式与并排开关记在本层：换选中的步（中间夹着非视觉步）也不复位
  const [picked, setPicked] = useState<ShotMode>("actual");
  const [sideBySide, setSideBySide] = useState(false);
  const shotRow = screenshotRowOf(group);
  const shotPath = shotRow?.screenshotPath ?? null;
  // screenshotRowOf 只返回有图的行：拿不到图就是整组没有截图
  if (shotRow === null || shotPath === null) {
    return <NoScreenshot caseId={caseId} />;
  }
  if (!isVisualStepRow(shotRow, group.step)) {
    return (
      <RunImage
        runId={runId}
        relPath={shotPath}
        label={t("uitest:run.screenshotTitle")}
        testId="run-step-shot"
      />
    );
  }
  return (
    <VisualStepBlock
      runId={runId}
      caseId={caseId}
      runStatus={runStatus}
      step={shotRow}
      picked={picked}
      onModeChange={setPicked}
      sideBySide={sideBySide}
      onSideBySideChange={setSideBySide}
    />
  );
}
