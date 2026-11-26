/**
 * 成员报告卡（memberReport 块，专家团可观测性批 2026-11-05）：专家团成员
 * 补全产出的正文位折叠卡——头部为成员名 + 轮次 + 任务摘要，展开区显成员
 * 产出全文。视觉沿用 ToolCallCard 折叠容器语言（border-border/50 +
 * bg-muted/30 + details/summary），事后审计成员观点来源。
 * A2 批 Task 2 三态渲染：running（成员循环进行中——卡展开、工具步骤行 +
 * 渐进正文 + 运行态文案；落库块恒不带 running）/ done（缺席或显式 done，
 * 默认折叠，含历史块兼容）/ error（防御路径标注）。
 */
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";

import type { MemberReportPanelItem } from "../lib/group-blocks";

interface MemberReportCardProps {
  item: MemberReportPanelItem;
}

function MemberReportCardImpl({ item }: MemberReportCardProps) {
  const { t } = useTranslation(["chat"]);
  const running = item.state === "running";
  const failed = item.state === "error";
  const steps = item.steps ?? [];

  return (
    // running 强制展开（每渲染置 open，流式期间始终可见）；done/error 走
    // undefined——首渲染后不再受控，用户手动开合不被流式重渲染重置
    <details
      className="my-1 rounded-md border border-border/50 bg-muted/30"
      open={running || undefined}
    >
      <summary className="cursor-pointer select-none px-3 py-1.5 text-xs text-muted-foreground">
        <span className="inline-flex max-w-full items-center gap-1.5">
          <span className="shrink-0">
            👥{" "}
            {t("chat:memberReport.title", {
              member: item.memberName,
              round: item.round,
            })}
          </span>
          {running && (
            <span
              className="inline-flex shrink-0 items-center gap-1 text-primary"
              data-testid="member-report-running"
            >
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("chat:memberReport.running")}
            </span>
          )}
          {failed && (
            <span className="shrink-0 text-destructive">
              {t("chat:memberReport.error")}
            </span>
          )}
          {item.task && <span className="truncate">→ {item.task}</span>}
        </span>
      </summary>
      <div className="px-3 pb-2">
        {steps.length > 0 && (
          <ul className="mb-1.5 space-y-0.5" data-testid="member-report-steps">
            {steps.map((step, index) => (
              <li
                key={index}
                className="flex items-start gap-1 font-mono text-xs leading-relaxed text-muted-foreground"
              >
                <span aria-hidden className="shrink-0 text-primary">
                  ▸
                </span>
                <span className="break-all">{step}</span>
              </li>
            ))}
          </ul>
        )}
        <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-muted px-2 py-1.5 font-mono text-xs leading-relaxed">
          {item.content}
        </pre>
      </div>
    </details>
  );
}

export default memo(MemberReportCardImpl);
