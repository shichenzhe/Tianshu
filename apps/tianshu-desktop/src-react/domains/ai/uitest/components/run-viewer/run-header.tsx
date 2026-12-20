// src-react/domains/ai/uitest/components/run-viewer/run-header.tsx
/**
 * 运行结果页的标题行（DR 批2 Task 7；规格 DR2、DR5、DR23、DR29、DR33，裁定
 * R-16 至 R-19、R-21）。页面（views/RunView.tsx）把四态与两栏本体留在自己
 * 那里，这一行从这里拆出：
 * - 返回：去哪由页面定（onBack——R-17：站内来过后退，直接落在运行页去运行
 *   记录页）；
 * - 「用例名 › 运行 #id」：用例名链到用例页（run-view-case-link）；用例查不到
 *   （caseMissing）显示占位文案「用例已删除」且不是链接；用例还在查、或读取
 *   失败时这一段先不出——查到了才出链接、查不到才出占位，不先闪一下
 *   「已删除」；
 * - 状态徽标（StatusPill）、触发方式、数据集与重试徽标（R-16：datasetIndex
 *   非 null 出「第 i 组」，attempt > 1 才出「第 j 次尝试」）、步数摘要
 *   （run.stepsSummary，沿用旧详情页头部）；右侧开始时间 · 耗时（运行中耗时
 *   未定，formatDuration 给「-」）；
 * - 「重新运行」（DR23、R-19）：运行中或正在发起时禁用；用例查不到（caseMissing）
 *   时不出——与「让 AI 修复」「打开用例」同一口径，点了也只会得到「用例不存在
 *   或无权访问」；用例还在查、或读取失败时照常可点。「让 AI 修复」仅 failed 且
 *   用例在（与错误摘要卡同一个门；prompt 组装与跳转在页面 onHeal）；
 * - 「⋯」菜单：「复制运行编号」（useCopyText：写 clipboard + toast，成功后
 *   1.5 秒内文案换成「已复制」）、「打开用例」（Link，用例在才出）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Copy,
  Ellipsis,
  FolderOpen,
  Loader2,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import { useCopyText } from "@/domains/ai/chat/hooks/use-copy-text";
import type { UitestRunRow } from "../../api/uitest.api";
import { triggerTypeKey } from "../../lib/display";
import { StatusPill } from "../status-pill";

export interface RunHeaderProps {
  run: UitestRunRow;
  /** 所属用例的名字；没拿到（还在查、读取失败、已删除）为 null */
  caseName: string | null;
  /** 所属用例的 id；没拿到为 null——不出「让 AI 修复」与「打开用例」 */
  caseId: number | null;
  /** 用例查不到（caseGet 回 null）：用例名那一段出占位文案；三个要用到用例的
   *  动作（重新运行 / 让 AI 修复 / 打开用例）都不出 */
  caseMissing: boolean;
  onBack: () => void;
  onRerun: () => void;
  /** 「重新运行」正在发起 */
  rerunning: boolean;
  onHeal: () => void;
}

/** 标题行里小按钮共用的外观（照旧详情页头部按钮 / 错误摘要卡） */
const BUTTON_CLASS =
  "h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

/** 「用例名 › 运行 #id」：用例名是链到用例页的 Link；查不到是占位文案；
 *  还没拿到（还在查、读取失败）这一段连同「›」都不出 */
function RunTitle({
  run,
  caseName,
  caseId,
  caseMissing,
}: Pick<
  RunHeaderProps,
  "run" | "caseName" | "caseId" | "caseMissing"
>): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const caseSegment =
    caseName !== null && caseId !== null ? (
      <Link
        data-testid="run-view-case-link"
        to={`/module/ai/uitest/case/${caseId}`}
        className="truncate text-primary hover:underline"
        title={caseName}
      >
        {caseName}
      </Link>
    ) : caseMissing ? (
      <span
        data-testid="run-view-case-missing"
        className="truncate text-muted-foreground"
      >
        {t("uitest:runView.caseMissing")}
      </span>
    ) : null;
  return (
    <h2 className="flex min-w-0 items-center gap-1 text-sm">
      {caseSegment}
      {caseSegment !== null && (
        <span aria-hidden="true" className="text-muted-foreground">
          ›
        </span>
      )}
      <span className="shrink-0 font-medium text-foreground">
        {t("uitest:runView.title", { id: run.id })}
      </span>
    </h2>
  );
}

/** 状态徽标、触发方式、数据集与重试徽标（R-16）、步数摘要 */
function RunFacts({ run }: { run: UitestRunRow }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <>
      <StatusPill status={run.status} />
      <Badge
        variant="outline"
        className="border-primary/30 px-1.5 py-0 font-medium text-primary"
      >
        {t(triggerTypeKey(run.triggerType))}
      </Badge>
      {run.datasetIndex !== null && (
        <Badge
          data-testid="run-view-dataset"
          variant="secondary"
          className="px-1.5 py-0"
        >
          {t("uitest:runView.datasetIndex", { index: run.datasetIndex })}
        </Badge>
      )}
      {run.attempt !== null && run.attempt > 1 && (
        <Badge
          data-testid="run-view-attempt"
          variant="secondary"
          className="px-1.5 py-0"
        >
          {t("uitest:runView.attempt", { attempt: run.attempt })}
        </Badge>
      )}
      <span className="text-xs text-muted-foreground">
        {t("uitest:run.stepsSummary", {
          passed: run.passedSteps,
          total: run.totalSteps,
        })}
      </span>
    </>
  );
}

/** 右侧的开始时间 · 耗时（运行中耗时未定为「-」） */
function RunTime({ run }: { run: UitestRunRow }): JSX.Element {
  return (
    <span
      data-testid="run-view-time"
      className="ml-auto text-xs text-muted-foreground"
    >
      {formatDateTime(run.startedAt)} ·{" "}
      {formatDuration(run.durationMs ?? undefined)}
    </span>
  );
}

/** 「重新运行」：运行中或正在发起时禁用（发起中转圈） */
function RerunButton({
  run,
  rerunning,
  onRerun,
}: Pick<RunHeaderProps, "run" | "rerunning" | "onRerun">): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      data-testid="run-view-rerun"
      variant="outline"
      size="sm"
      className={BUTTON_CLASS}
      disabled={run.status === "running" || rerunning}
      onClick={onRerun}
    >
      {rerunning ? (
        <Loader2 className="animate-spin" aria-hidden="true" />
      ) : (
        <RotateCcw aria-hidden="true" />
      )}
      {t("uitest:runView.rerun")}
    </Button>
  );
}

/** 「让 AI 修复」（出不出由 RunHeader 定：仅 failed 且用例在） */
function HealButton({ onHeal }: { onHeal: () => void }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      data-testid="run-view-heal"
      variant="outline"
      size="sm"
      className={BUTTON_CLASS}
      onClick={onHeal}
    >
      <Sparkles aria-hidden="true" />
      {t("uitest:run.healButton")}
    </Button>
  );
}

/** 「打开用例」菜单项：DropdownMenuItem asChild → Link（用例在才出） */
function OpenCaseItem({ caseId }: { caseId: number }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <DropdownMenuItem asChild>
      <Link
        data-testid="run-view-open-case"
        to={`/module/ai/uitest/case/${caseId}`}
      >
        <FolderOpen aria-hidden="true" />
        {t("uitest:runView.openCase")}
      </Link>
    </DropdownMenuItem>
  );
}

/** 「⋯」菜单：复制运行编号（写 clipboard，成功后 1.5 秒内文案换成「已复制」）、
 *  打开用例 */
function RunMenu({
  run,
  caseId,
}: Pick<RunHeaderProps, "run" | "caseId">): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  const { copied, copyText } = useCopyText();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          data-testid="run-view-menu"
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label={t("uitest:runView.menu")}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="border border-border/50 rounded-lg shadow-lg"
      >
        <DropdownMenuItem
          data-testid="run-view-copy-id"
          onSelect={() => void copyText(String(run.id))}
        >
          <Copy aria-hidden="true" />
          {t(copied ? "common:copied" : "uitest:runView.copyRunId")}
        </DropdownMenuItem>
        {caseId !== null && <OpenCaseItem caseId={caseId} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RunHeader({
  run,
  caseName,
  caseId,
  caseMissing,
  onBack,
  onRerun,
  rerunning,
  onHeal,
}: RunHeaderProps): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  return (
    <div
      data-testid="run-view-header"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/50 px-3 py-2"
    >
      <Button
        data-testid="run-view-back"
        variant="ghost"
        size="sm"
        className="h-7 px-1.5 text-muted-foreground hover:text-primary"
        onClick={onBack}
      >
        <ArrowLeft aria-hidden="true" />
        {t("common:back")}
      </Button>
      <RunTitle
        run={run}
        caseName={caseName}
        caseId={caseId}
        caseMissing={caseMissing}
      />
      <RunFacts run={run} />
      <RunTime run={run} />
      {!caseMissing && (
        <RerunButton run={run} rerunning={rerunning} onRerun={onRerun} />
      )}
      {run.status === "failed" && caseId !== null && (
        <HealButton onHeal={onHeal} />
      )}
      <RunMenu run={run} caseId={caseId} />
    </div>
  );
}
