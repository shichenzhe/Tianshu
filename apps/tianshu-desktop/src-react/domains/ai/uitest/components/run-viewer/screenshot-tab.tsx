// src-react/domains/ai/uitest/components/run-viewer/screenshot-tab.tsx
/**
 * 运行查看器的「截图」标签（DR 批2 Task 5；规格 DR31，裁定 R-13、R-20、
 * R-27）：显示这一组结果行里要看的那张截图（lib/run-viewer 的
 * screenshotRowOf——焦点行的，没有就取组内第一张有图的行），放大显示
 * （DR31「当前步的截图放大显示，可点开全屏」——图位全用 RunImage 的 full
 * 形态；并排时几张图均分宽度）。
 * - 没有截图（用例没开「每步截图」，或这一步被跳过没落图）：一行说明 +
 *   去用例配置的链接（R-27；视觉步也不例外——DR31「没有截图时显示这一步
 *   没有截图」）；
 * - 非视觉步：失败截图一张（图位 run-step-shot）；
 * - 视觉步（三期 R27 双信源判定）：容器 run-step-visual——模式按钮组
 *   「实际 / 基线 / 差异」各只加载那一张（R-20；差异图行上带了才出「差异」
 *   按钮；实际图恒有——这里只接得到带截图的行）、「并排」开关（有几张图
 *   摆几张）、diff 率徽标、「设为新基线」（run 结束才出——IPC 侧同样校验
 *   实际图与视觉步，双层 gating，三期 R29①；成功后失效基线图的缓存）。
 *   看图状态（单图看哪一张 + 是否并排）由查看器持有（RunViewer 经 view /
 *   onViewChange 传入）——换选中的步、切到别的标签再回来都不复位；新选的
 *   步没有正在看的那张图（换到没有差异图的步）时回落到默认的「实际」。
 * 读图件是 run-image 的 RunImage（按钮 + 放大 Dialog）。
 */
import { useState, type JSX, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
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

/** 单图模式的默认一张 */
const DEFAULT_MODE: ShotMode = "actual";

/** 模式按钮文案 */
const MODE_LABEL_KEY: Record<ShotMode, string> = {
  actual: "uitest:viewer.modeActual",
  baseline: "uitest:viewer.modeBaseline",
  diff: "uitest:viewer.modeDiff",
};

/** 图位文案（图的 alt / 放大标题 / 并排时的标签；沿用三期词条） */
const SLOT_LABEL_KEY: Record<ShotMode, string> = {
  actual: "uitest:run.actualImg",
  baseline: "uitest:run.baselineImg",
  diff: "uitest:run.diffImg",
};

/** 图位图片按钮的 testid（沿用三期） */
const SLOT_TEST_ID: Record<ShotMode, string> = {
  actual: "run-step-actual",
  baseline: "run-step-baseline",
  diff: "run-step-diff",
};

/** 基线图相对路径（约定：数据根 uitest/baselines/<caseId>/step-<n>.png） */
const baselineRelPath = (caseId: number, step: UitestStepRow): string =>
  `uitest/baselines/${caseId}/step-${step.stepIndex}.png`;

/** 这一步的一张图：哪一张 + 相对数据根的路径 */
interface ShotImage {
  mode: ShotMode;
  relPath: string;
}

/** 这一步看得见的图，按模式按钮组的次序：实际图恒有（本文件只接得到带
 *  截图的行——screenshotRowOf 的返回），基线路径按约定拼，差异图行上带了
 *  才有 */
function shotImages(
  caseId: number,
  actualPath: string,
  step: UitestStepRow,
): ShotImage[] {
  const images: ShotImage[] = [
    { mode: "actual", relPath: actualPath },
    { mode: "baseline", relPath: baselineRelPath(caseId, step) },
  ];
  if (step.diffImageRelPath !== null) {
    images.push({ mode: "diff", relPath: step.diffImageRelPath });
  }
  return images;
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

/** 基线图已被覆盖：失效这一张的缓存（下次渲染读新图） */
async function invalidateBaselineImage(
  queryClient: QueryClient,
  runId: number,
  caseId: number,
  step: UitestStepRow,
): Promise<void> {
  await queryClient.invalidateQueries({
    queryKey: ["uitest", "screenshot", runId, baselineRelPath(caseId, step)],
  });
}

/** 「设为新基线」的进行中态与动作（三期 R29① 口径照旧）：成功 toast 并
 *  失效基线图缓存；业务拒绝与异常都 toast.error */
function useSetBaseline(runId: number, caseId: number, step: UitestStepRow) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const [setting, setSetting] = useState(false);

  async function setBaseline(): Promise<void> {
    setSetting(true);
    try {
      const result = await UitestApi.setBaseline(runId, step.stepIndex);
      if (!result.ok) {
        toast.error(
          t("uitest:run.baselineSetFailed", { message: result.error }),
        );
        return;
      }
      toast.success(t("uitest:run.baselineSet"));
      await invalidateBaselineImage(queryClient, runId, caseId, step);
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

/** 「设为新基线」按钮（出不出由调用方 gating：run 结束） */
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

/** 一个图位：放大显示（占满自己分到的宽度）；并排时顶上带标签 */
function ShotSlot({
  runId,
  image,
  captioned,
}: {
  runId: number;
  image: ShotImage;
  captioned: boolean;
}) {
  const { t } = useTranslation(["uitest"]);
  const label = t(SLOT_LABEL_KEY[image.mode]);
  return (
    <div className="min-w-0 flex-1 basis-0">
      {captioned && <p className="text-xs text-muted-foreground">{label}</p>}
      <RunImage
        runId={runId}
        relPath={image.relPath}
        label={label}
        testId={SLOT_TEST_ID[image.mode]}
        size="full"
      />
    </div>
  );
}

/** 这次要摆的图：单图模式一张占满宽度，并排时这一步有几张摆几张、均分
 *  宽度（多张时带标签） */
function ShotRow({ runId, images }: { runId: number; images: ShotImage[] }) {
  return (
    <div className="flex items-start gap-3">
      {images.map((image) => (
        <ShotSlot
          key={image.mode}
          runId={runId}
          image={image}
          captioned={images.length > 1}
        />
      ))}
    </div>
  );
}

/** 视觉步展开块：工具行 + 图。actualPath 是这一行的实际图路径（结果行上的
 *  screenshotPath；调用方保证有——没有截图的行走不到这里） */
function VisualStepBlock({
  runId,
  caseId,
  runStatus,
  step,
  actualPath,
  view,
  onViewChange,
}: {
  runId: number;
  caseId: number;
  runStatus: UitestRunStatus;
  step: UitestStepRow;
  actualPath: string;
  view: ShotView;
  onViewChange: (view: ShotView) => void;
}) {
  const images = shotImages(caseId, actualPath, step);
  // 正在看的那张这一步没有（换到没有差异图的步）→ 回落到默认的「实际」
  const active = images.some(({ mode }) => mode === view.mode)
    ? view.mode
    : DEFAULT_MODE;
  const { setting, setBaseline } = useSetBaseline(runId, caseId, step);
  const diffRatio = parseDiffRatio(step.detail);
  return (
    <div data-testid="run-step-visual" className="space-y-2">
      <VisualToolbar
        modes={images.map(({ mode }) => mode)}
        active={active}
        onModeChange={(mode) => onViewChange({ ...view, mode })}
        sideBySide={view.sideBySide}
        onSideBySideChange={(sideBySide) =>
          onViewChange({ ...view, sideBySide })
        }
      >
        {diffRatio !== null && <DiffBadge ratio={diffRatio} />}
        {runStatus !== "running" && (
          <SetBaselineButton
            setting={setting}
            onClick={() => void setBaseline()}
          />
        )}
      </VisualToolbar>
      <ShotRow
        runId={runId}
        images={
          view.sideBySide
            ? images
            : images.filter(({ mode }) => mode === active)
        }
      />
    </div>
  );
}

/** 看图状态：单图看哪一张 + 是否并排。由查看器持有（RunViewer）——换选中的
 *  步、切到别的标签再回来都不丢；页面换 run 时查看器重挂，随之复位 */
export interface ShotView {
  mode: ShotMode;
  sideBySide: boolean;
}

export const DEFAULT_SHOT_VIEW: ShotView = {
  mode: DEFAULT_MODE,
  sideBySide: false,
};

export interface ScreenshotTabProps {
  runId: number;
  caseId: number;
  runStatus: UitestRunStatus;
  /** 查看器正在看的那一组结果行 */
  group: StepGroup;
  /** 看图状态（调用方持有） */
  view: ShotView;
  onViewChange: (view: ShotView) => void;
}

export function ScreenshotTab({
  runId,
  caseId,
  runStatus,
  group,
  view,
  onViewChange,
}: ScreenshotTabProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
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
        size="full"
      />
    );
  }
  return (
    <VisualStepBlock
      runId={runId}
      caseId={caseId}
      runStatus={runStatus}
      step={shotRow}
      actualPath={shotPath}
      view={view}
      onViewChange={onViewChange}
    />
  );
}
