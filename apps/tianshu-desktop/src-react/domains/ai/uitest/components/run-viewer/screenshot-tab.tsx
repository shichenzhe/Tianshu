// src-react/domains/ai/uitest/components/run-viewer/screenshot-tab.tsx
/**
 * 运行查看器的「截图」标签（DR 批2 Task 5；规格 DR31，裁定 R-13、R-20、
 * R-27）：显示这一组结果行里要看的那张截图（lib/run-viewer 的
 * screenshotRowOf——焦点行的，没有就取组内第一张有图的行），放大显示
 * （DR31「当前步的截图放大显示，可点开全屏」——读图件 RunImage 只有这一种
 * 形态；并排时几张图均分宽度）。
 * - 没有截图（这一步被跳过没落图；视觉步没有实际截图时整组按空态处理——
 *   DR31 订正）时按三种出（DR31 批 2 终审订正；DR 批3 Task 14；DR73）：
 *   运行中——「运行结束后可以查看这一步的截图」只对跑完会有图的步说（开了
 *   「每步截图」、失败的步落整页图兜底、视觉步恒有实际图；缺省开关关着的通过
 *   步跑完也没有图，不说这句空话——直接出跑完的那种空态；终审修复波 V-05；
 *   运行中的结果行在主进程内存里恒无图，裁定 B3-1）；跑完、知道用例没开「每步
 *   截图」——「这一步没有截图」+ 怎么开的那一句 +「打开配置」（R-27 的收法：落在
 *   用例详情页的配置标签页）；跑完、开了或不知道开关（用例没取到——号召性的
 *   提示不先出再撤）——这一步本来就没有图，只有「这一步没有截图」与「打开用例」
 *   （NoScreenshot）；用例已删除（caseMissing，终审修复波 V-07）两个去处都是
 *   死链——不出链接；
 * - 非视觉步：失败截图一张（图位 run-step-shot）；
 * - 视觉步（三期 R27 双信源判定）：容器 run-step-visual——模式按钮组
 *   「实际 / 基线 / 差异」各只加载那一张（R-20；差异图行上带了才出「差异」
 *   按钮；实际图恒有——这里只接得到带截图的行）、「并排」开关（有几张图
 *   摆几张）、diff 率徽标、AI 复核三态徽标与 reason 条（AI 判定批 2，
 *   AJ17：已复核——reviewStatus 是三态之一——的步才渲染，advisory 不翻
 *   pass/fail；未复核的步不出任何复核元素，运行页保持安静）、「设为新基
 *   线」（run 结束才出——IPC 侧同样校验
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
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import type { UitestRunStatus, UitestStepRow } from "../../api/uitest.api";
import { UitestApi } from "../../api/uitest.api";
import { toCasePath } from "../../lib/case-detail-route";
import {
  focusRowOf,
  isUitestReviewStatus,
  isVisualStepRow,
  parseDiffRatio,
  REVIEW_STATUS_TEXT_KEY,
  screenshotRowOf,
  type StepGroup,
  type UitestReviewStatus,
} from "../../lib/run-viewer";
import { HOVER_CLASS } from "../ui-classes";
import { RunImage } from "./run-image";
import { ToggleButton } from "./toggle-button";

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

/** 这一步跑完会不会有图（运行中的结果行恒无图，只能预判）：开了「每步截图」、
 *  失败的步落整页图兜底、视觉步恒有实际图、截图步自己落图（不看开关；复审补修
 *  S-1）。被跳过的步永远不会有图（DR74：开关开着也不补、视觉步被跳过同样；
 *  复审补修 S-2）——先判它 */
function willHaveShot(
  group: StepGroup,
  stepScreenshotsOn: boolean | undefined,
): boolean {
  const focusRow = focusRowOf(group);
  if (focusRow.status === "skipped") return false;
  return (
    stepScreenshotsOn === true ||
    focusRow.status === "failed" ||
    group.step?.kind === "screenshot" ||
    isVisualStepRow(focusRow, group.step)
  );
}

/** 没有截图的步：一行说明 + 一个去处（头注第一条）——运行中只对跑完会有图的
 *  步说结束后可看，否则直接出跑完的那种空态（V-05，不空许诺）；跑完且「知道
 *  没开」才劝开并链到配置标签页；开了、或不知道开关（用例没取到）只说没图；
 *  用例已删除时两个去处都是死链，不出链接（V-07）。劝开另看 canSuggestConfig
 *  （团队只读行改不了配置，复审补修 S-3）与这一步会不会有图（跳过的步开了也
 *  不会有图，不劝） */
function NoScreenshot({
  caseId,
  running,
  stepScreenshotsOn,
  caseMissing,
  canSuggestConfig = true,
  group,
}: {
  caseId: number;
  running: boolean;
  /** 用例是否打开了「每步截图」：true 开 / false 知道没开 / undefined 不知道 */
  stepScreenshotsOn: boolean | undefined;
  /** 用例已不存在（页面按标题行同一判据传）：去处都是死链，不出链接 */
  caseMissing?: boolean;
  /** 劝不劝开（缺省劝）：团队只读行传 false——配置改不了，劝开与「打开配置」
   *  都没有意义；开关三态照配置算，不受它影响 */
  canSuggestConfig?: boolean;
  group: StepGroup;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const pending = running && willHaveShot(group, stepScreenshotsOn);
  // 劝开只对「（相当于）跑完又知道没开」出（号召性的提示不先出再撤——不知道时
  // 不劝；跳过的步开了也不会有图，不劝）；那个状态下去处换成配置标签页（同一页，
  // 只给一个入口）
  const suggestConfig =
    canSuggestConfig &&
    !pending &&
    focusRowOf(group).status !== "skipped" &&
    stepScreenshotsOn === false;
  return (
    <div
      data-testid="run-view-no-screenshot"
      className="space-y-1 text-xs text-muted-foreground"
    >
      <p>
        {t(
          pending ? "uitest:viewer.shotPending" : "uitest:viewer.noScreenshot",
        )}
      </p>
      {suggestConfig && <p>{t("uitest:viewer.enableStepScreenshots")}</p>}
      {caseMissing !== true && (
        <Link
          to={
            suggestConfig
              ? toCasePath(caseId, { tab: "config" })
              : toCasePath(caseId)
          }
          className="text-primary hover:underline"
        >
          {t(
            suggestConfig
              ? "uitest:viewer.openConfig"
              : "uitest:runView.openCase",
          )}
        </Link>
      )}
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

/** 复核三态的徽标形态（AI 判定批 2，AJ17）：agrees destructive 系（失败
 *  步旁最重的结论用最重的色）、disagrees muted 系（secondary——误报不是
 *  坏消息）、undetermined outline 系——照 status-pill 既有三态分支选形态 */
const REVIEW_BADGE_VARIANT: Record<
  UitestReviewStatus,
  "destructive" | "secondary" | "outline"
> = {
  agrees: "destructive",
  disagrees: "secondary",
  undetermined: "outline",
};

/** AI 复核三态徽标（AJ17）：视觉步工具行 diff 率徽标后——advisory 结论，
 *  不翻 pass/fail；渲染由调用方 gating（isUitestReviewStatus）——未复核
 *  的步一个复核元素都不出（运行页保持安静） */
function ReviewBadge({ status }: { status: UitestReviewStatus }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <Badge
      data-testid="run-step-review-badge"
      variant={REVIEW_BADGE_VARIANT[status]}
      className="px-1.5 py-0"
    >
      {t(REVIEW_STATUS_TEXT_KEY[status])}
    </Badge>
  );
}

/** 复核 reason 条（AJ17）：视觉块图行下面的一行——「AI 复核」前缀 + 模型
 *  的 reason 原文；渲染由调用方 gating（已复核且 reason 非空） */
function ReviewReasonLine({ text }: { text: string }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <p
      data-testid="run-step-review-text"
      className="text-xs text-muted-foreground"
    >
      {t("uitest:aiReview.label")}：{text}
    </p>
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
      className={`h-6 px-2 text-xs ${HOVER_CLASS}`}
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
        {isUitestReviewStatus(step.reviewStatus) && (
          <ReviewBadge status={step.reviewStatus} />
        )}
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
      {/* 空串不渲染（终审 M1：parseVisionVerdict 合法 JSON 但 reason 非字符串
          等路径会落 ""——真值判断防悬空「AI 复核：」前缀条） */}
      {isUitestReviewStatus(step.reviewStatus) && !!step.reviewText && (
        <ReviewReasonLine text={step.reviewText} />
      )}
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
  /** 用例是否打开了「每步截图」（DR73；页面从用例查询算 stepScreenshotsEnabled
   *  传下来）——三态：true 开 / false 知道没开 / 不给或 undefined = 不知道（用例
   *  没取到）。决定空态：只有 false 才劝开开关；运行中 true 才说结束后可看
   *  （V-05：失败的步、视觉步与截图步不看它也会有图；跳过的步永远不会有图） */
  stepScreenshotsOn?: boolean;
  /** 用例已不存在（终审修复波 V-07）：空态里的两个去处都是死链，不出链接 */
  caseMissing?: boolean;
  /** 劝不劝开「每步截图」（缺省劝）：团队只读行传 false（复审补修 S-3） */
  canSuggestConfig?: boolean;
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
  stepScreenshotsOn,
  caseMissing,
  canSuggestConfig,
  group,
  view,
  onViewChange,
}: ScreenshotTabProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const shotRow = screenshotRowOf(group);
  const shotPath = shotRow?.screenshotPath ?? null;
  // screenshotRowOf 只返回有图的行：拿不到图就是整组没有截图（运行中的内存行
  // 恒无图——跑完会有图的步说结束后可看，不说成结论；不会有图的不空许诺）
  if (shotRow === null || shotPath === null) {
    return (
      <NoScreenshot
        caseId={caseId}
        running={runStatus === "running"}
        stepScreenshotsOn={stepScreenshotsOn}
        caseMissing={caseMissing}
        canSuggestConfig={canSuggestConfig}
        group={group}
      />
    );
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
      actualPath={shotPath}
      view={view}
      onViewChange={onViewChange}
    />
  );
}
