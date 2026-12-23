// src-react/domains/ai/uitest/components/run-viewer/dom-tab.tsx
/**
 * 运行查看器的「DOM 快照」标签（DR 批2 Task 5；规格 DR31）：焦点行那一步的
 * aria 快照（trace 步的 ariaSnapshot，core 组装侧已截 8KB）进 pre；没有
 * 快照——只有失败的步骤会保存（runner 在步失败时补捕）、或 trace 里配不上
 * 这一步——给一行说明。pre 是滚动容器（max-h 32rem、overflow-auto）而里面没有
 * 可聚焦元素：tabIndex 0，只读键盘的用户才滚得到 32rem 以下的部分（axe 的
 * scrollable-region-focusable；DR 批4 修复波 C2-1）。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { UitestTraceStep } from "@tianshu/core/uitest/runner";

export interface DomTabProps {
  /** 焦点行配对的 trace 步；配不上为 undefined */
  traceStep: UitestTraceStep | undefined;
}

export function DomTab({ traceStep }: DomTabProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const aria = traceStep?.ariaSnapshot;
  if (aria === undefined) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("uitest:viewer.domOnlyFailed")}
      </p>
    );
  }
  return (
    <pre
      data-testid="run-view-dom"
      tabIndex={0}
      className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-all rounded-md border border-border/50 bg-muted/30 p-2 font-mono text-xs"
    >
      {aria}
    </pre>
  );
}
