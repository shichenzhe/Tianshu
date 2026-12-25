// src-react/domains/ai/orchestration/components/trace-fallback-notice.tsx
/**
 * 「已降级继续」提示块（并行汇合批 4 合一）：节点失败后按出错策略以默认值
 * 继续——轨迹视图、节点运行详情弹窗、单节点测试弹窗三处共用。原因行可断行：
 * 没有空格的长串（响应体、堆栈）不横向撑开容器。
 */
import { useTranslation } from "react-i18next";

/** 降级提示：标题 + 原因（`code: message`）；单节点测试弹窗的标题换成它
 *  自己的说法 */
export default function FallbackNotice({
  fallback,
  titleKey = "chat:orchestration.trace.fallback",
}: {
  fallback: { code: string; message: string };
  titleKey?: string;
}) {
  const { t } = useTranslation("chat");
  return (
    <div className="flex flex-col gap-0.5 rounded-md bg-degraded/10 p-1.5">
      <p className="text-xs font-medium text-degraded">{t(titleKey)}</p>
      <p className="text-xs break-all text-foreground/80">
        {fallback.code}: {fallback.message}
      </p>
    </div>
  );
}
