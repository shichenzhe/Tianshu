/**
 * 输出被长度上限截断的提示（输出长度上限设计 §5.4）：正文之后、用量行之前。
 * 文案按当时有没有生效的上限分两种；链接去向由 planTruncatedNotice 在显示时
 * 判断——只对本机主机的消息出链接（远程主机的模型编号是远端的）。样式照
 * 轨迹视图的灰底块（bg-muted/60 小字）
 */
import { useTranslation } from "react-i18next";
import {
  openRouteInMainWindow,
  providersRouteOf,
} from "../lib/open-main-route";
import type { TruncatedNoticePlan } from "../lib/truncated-notice";

export interface OutputTruncatedNoticeProps {
  plan: TruncatedNoticePlan;
  /** 当时生效的输出上限（plan.text === "limited" 时有值） */
  limit?: number;
  /** 链接指向的模型；缺席（消息没记模型）时只出文字 */
  modelId?: number;
}

export default function OutputTruncatedNotice({
  plan,
  limit,
  modelId,
}: OutputTruncatedNoticeProps) {
  const { t } = useTranslation(["chat"]);
  const link =
    plan.link !== "none" && modelId !== undefined ? plan.link : "none";
  // 链接目标：有链接才有值——收成一个值，类型跟着收窄（onClick 的闭包里也成立）
  const linkTarget =
    link === "none" || modelId === undefined ? null : providersRouteOf(modelId);
  return (
    <div
      className="flex flex-col gap-0.5 rounded-md bg-muted/60 p-1.5"
      data-testid="output-truncated-notice"
    >
      <p className="text-xs text-muted-foreground">
        {plan.text === "limited"
          ? t("chat:message.truncatedLimited", { limit })
          : t("chat:message.truncatedUnlimited")}
      </p>
      {plan.fromAssistant && (
        <p className="text-xs text-muted-foreground">
          {t("chat:message.truncatedFromAssistant")}
        </p>
      )}
      {linkTarget !== null && (
        <button
          type="button"
          className="text-left text-xs text-primary underline-offset-2 hover:underline"
          onClick={() => openRouteInMainWindow(linkTarget)}
        >
          {t(
            link === "adjust"
              ? "chat:message.truncatedAdjust"
              : "chat:message.truncatedSetup",
          )}
        </button>
      )}
    </div>
  );
}
