/**
 * 输出被长度上限截断的灰底提示（输出长度上限设计 §5.5 / §5.6）：轨迹视图的
 * 输出预览下方与单节点测试弹窗共用。LLM 节点被截断时节点照常成功，只在这里
 * 说明原因与去处——只提节点那一栏（节点不读模型的输出上限，让用户去改模型
 * 设置是白跑）
 */
import { useTranslation } from "react-i18next";

export default function TruncatedNotice({
  titleKey = "chat:orchestration.trace.truncated",
  hintKey = "chat:orchestration.trace.truncatedHint",
}: {
  titleKey?: string;
  hintKey?: string;
}) {
  const { t } = useTranslation("chat");
  return (
    <div className="flex flex-col gap-0.5 rounded-md bg-muted/60 p-1.5">
      <p className="text-xs font-medium text-muted-foreground">{t(titleKey)}</p>
      <p className="text-xs text-muted-foreground">{t(hintKey)}</p>
    </div>
  );
}
