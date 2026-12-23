// src-react/domains/ai/uitest/components/overview/attention-list.tsx
/**
 * 「需要关注」清单（DR 批4 Task 7；规格 DR51；裁定 B4-12、B4-19）：概览页一张区块卡里的
 * 一列行，每行三块——
 * - 状态徽标（lib/overview-view 的 attentionPill：不稳定一律 flaky、没有运行记录的行
 *   （reason `neverRun`）一律 never、其余取最新一次运行的状态）；
 * - 两行文字：用例名是进详情页的链接（地址经 lib/case-detail-route 的 toCasePath
 *   拼）；下面一句说明（attentionNote：
 *   连续失败 N 次 / 近 10 次 N 次失败 / 优先级 P，没有运行记录——「没有运行记录」
 *   的行里有运行被清理光的用例，文案因此不说「从未」），最近运行时间非空时接
 *   「 · 」和相对时间（lib/relative-time，详情页信息条同一把尺）；
 * - 操作区：「让 AI 修复」（只给 reason=failing 且最近一次是 failed 的行，与运行结果页
 *   的门一致——异常是环境类中断，没有可修的步骤；不稳定的行最近一次多半是通过的。
 *   取数期间转圈 + aria-busy / aria-disabled，不用原生 disabled——取不到时落回原页，
 *   原生 disabled 会让聚焦它的键盘用户失焦；连点由入口守卫挡，DR 批4 修复波 B-10）
 *   与「运行」（每行都有；在途转圈 + aria-busy / aria-disabled，不用原生 disabled
 *   ——聚焦它的键盘用户不在运行开始时失焦，台账 P3-90 的做法；连点由 launcher 的
 *   入口守卫挡）。
 * 不持状态：在途集合、取数中的用例与两个回调由页面给（hooks/use-run-launcher 与
 * views/OverviewView 的 useAttentionActions）。一行都没有 → 一句 attentionEmpty。
 * 行间分隔线 border-border/50，末行不留。
 */
import type { JSX } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Loader2, Play, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { OverviewAttentionItem } from "../../api/uitest-overview.api";
import { toCasePath } from "../../lib/case-detail-route";
import { attentionNote, attentionPill } from "../../lib/overview-view";
import { relativeTimeKey } from "../../lib/relative-time";
import { HOVER_CLASS } from "../ui-classes";
import { StatusPill } from "../status-pill";

/** 「让 AI 修复」只给最近一次是失败的行（B4-19）；没有 lastRunId（没有运行记录）无从修 */
function canHeal(item: OverviewAttentionItem): boolean {
  return (
    item.reason === "failing" &&
    item.lastStatus === "failed" &&
    item.lastRunId !== null
  );
}

/** 每行的那句说明：attentionNote，最近运行时间非空时接「 · 」和相对时间 */
function attentionText(item: OverviewAttentionItem, t: TFunction): string {
  const note = attentionNote(item, t);
  if (item.lastRunAt === null) return note;
  const relative = relativeTimeKey(item.lastRunAt);
  return `${note} · ${t(relative.key, relative.params)}`;
}

interface AttentionRowProps {
  item: OverviewAttentionItem;
  /** 这个用例的运行在途 */
  running: boolean;
  /** 正在为这个用例取修复所需的数据 */
  healing: boolean;
  onRun: (item: OverviewAttentionItem) => void;
  onHeal: (item: OverviewAttentionItem) => void;
}

function AttentionRow({
  item,
  running,
  healing,
  onRun,
  onHeal,
}: AttentionRowProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <li
      data-testid={`overview-attention-${item.caseId}`}
      className="flex items-center gap-3 border-b border-border/50 py-2 last:border-b-0"
    >
      <StatusPill status={attentionPill(item)} />
      <div className="min-w-0 flex-1">
        <Link
          to={toCasePath(item.caseId)}
          className="block truncate text-sm font-medium text-foreground hover:text-primary hover:underline"
        >
          {item.name}
        </Link>
        <span className="block truncate text-xs text-muted-foreground">
          {attentionText(item, t)}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {canHeal(item) && (
          <Button
            variant="outline"
            size="sm"
            className={`h-7 ${HOVER_CLASS}`}
            data-testid={`overview-heal-${item.caseId}`}
            // 在途不用原生 disabled：取不到这次运行时落回原页，原生 disabled 会让
            // 聚焦它的键盘用户失焦（DR 批4 修复波 B-10）——与行内「运行」同款，
            // 入口守卫挡连点
            aria-busy={healing ? true : undefined}
            aria-disabled={healing ? true : undefined}
            onClick={() => {
              if (healing) return;
              onHeal(item);
            }}
          >
            {healing ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            {t("uitest:run.healButton")}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          className={`h-7 ${HOVER_CLASS}`}
          data-testid={`overview-run-${item.caseId}`}
          aria-busy={running ? true : undefined}
          aria-disabled={running ? true : undefined}
          onClick={() => onRun(item)}
        >
          {running ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Play aria-hidden="true" />
          )}
          {t("uitest:rowMenu.run")}
        </Button>
      </div>
    </li>
  );
}

export function AttentionList({
  items,
  runningCaseIds,
  healingCaseId,
  onRun,
  onHeal,
}: {
  items: readonly OverviewAttentionItem[];
  runningCaseIds: ReadonlySet<number>;
  healingCaseId: number | null;
  onRun: (item: OverviewAttentionItem) => void;
  onHeal: (item: OverviewAttentionItem) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  if (items.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("uitest:overview.attentionEmpty")}
      </p>
    );
  }
  return (
    <ul className="flex flex-col">
      {items.map((item) => (
        <AttentionRow
          key={item.caseId}
          item={item}
          running={runningCaseIds.has(item.caseId)}
          healing={healingCaseId === item.caseId}
          onRun={onRun}
          onHeal={onHeal}
        />
      ))}
    </ul>
  );
}
