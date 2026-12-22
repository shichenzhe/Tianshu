// src-react/domains/ai/uitest/components/run-viewer/network-tab.tsx
/**
 * 运行查看器的「网络」标签（DR 批2 Task 5；规格 DR31，裁定 R-13；终审修复
 * V-I1）：
 * - 上面：这一组的请求（调用方按组内每一行配对的 trace 步取 network 并集，
 *   lib/run-viewer 的 networkRequestsOf——按时间区间归属的子集），一条一行；
 *   整组没有请求、或 trace 里配不上（trace 缺失 / 读取失败）给一行说明；
 * - 下面：可展开的「本次运行的全部请求（N）」——trace.network 全量快照
 *   （环形缓冲 NETWORK_BUFFER_MAX=500 有界）。列表展开才渲染（几百条上限
 *   的列表不常驻 DOM）；N 为 0 时不出折叠器；全部列表用自己的 testid
 *   （run-view-network-all），不与步骤列表的 trace-network-list 撞。
 * 条目列表的渲染单份是 TraceStepSection 的 NetworkEntryList（与团队面板
 * 选中步下方的 trace 段同一份）。
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { NetworkEntry, UitestTrace } from "@tianshu/core/uitest/runner";
import { NetworkEntryList } from "../TraceStepSection";

export interface NetworkTabProps {
  /** 这一组要列的请求（lib/run-viewer 的 networkRequestsOf） */
  requests: readonly NetworkEntry[];
  trace: UitestTrace;
}

/** 「这一步没有网络请求」的一行说明；RunViewer 在 trace 读取失败时也
 *  直接给这一行（那时没有 trace 可列） */
export function NoStepRequests(): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <p className="text-xs text-muted-foreground">
      {t("uitest:viewer.noStepRequests")}
    </p>
  );
}

/** 「本次运行的全部请求（N）」折叠器：展开 / 收起由 open 属性管（按需渲染
 *  列表）——拦下 summary 点击的浏览器默认切换，状态走 React */
function AllRequests({ trace }: { trace: UitestTrace }) {
  const { t } = useTranslation(["uitest"]);
  const [open, setOpen] = useState(false);
  return (
    <details
      data-testid="run-view-all-requests"
      open={open}
      className="rounded-md border border-border/50"
    >
      <summary
        className="cursor-pointer select-none px-2 py-1 text-xs font-medium text-foreground hover:bg-primary-subtle"
        onClick={(e) => {
          e.preventDefault();
          setOpen((current) => !current);
        }}
      >
        {t("uitest:viewer.allRequests", { count: trace.network.length })}
      </summary>
      {open && (
        <div className="px-2 pb-2">
          <NetworkEntryList
            entries={trace.network}
            testId="run-view-network-all"
          />
        </div>
      )}
    </details>
  );
}

export function NetworkTab({ requests, trace }: NetworkTabProps): JSX.Element {
  return (
    <div className="space-y-3">
      {requests.length === 0 ? (
        <NoStepRequests />
      ) : (
        <NetworkEntryList entries={requests} />
      )}
      {trace.network.length > 0 && <AllRequests trace={trace} />}
    </div>
  );
}
