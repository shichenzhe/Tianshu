/**
 * 输出被长度上限截断的提示（输出长度上限设计 §5.4）：正文之后、用量行之前。
 * 文案按当时有没有生效的上限分两种；链接去向由 planTruncatedNotice 在显示时
 * 判断——只对本机主机的消息出链接（远程主机的模型编号是远端的）。样式照
 * 轨迹视图的灰底块（bg-muted/60 小字）。四个函数各管一件事、各在 20 行内
 */
import { useTranslation } from "react-i18next";
import {
  openRouteInMainWindow,
  providersRouteOf,
} from "../lib/open-main-route";
import {
  truncatedNoticeLink,
  type TruncatedNoticePlan,
} from "../lib/truncated-notice";

export interface OutputTruncatedNoticeProps {
  plan: TruncatedNoticePlan;
  /** 当时生效的输出上限（plan.text === "limited" 时有值） */
  limit?: number;
  /** 链接指向的模型；缺席（消息没记模型）时只出文字 */
  modelId?: number;
}

/** 文案：按当时有没有生效的上限分两种 */
function NoticeText(props: { plan: TruncatedNoticePlan; limit?: number }) {
  const { t } = useTranslation("chat");
  const text =
    props.plan.text === "limited"
      ? t("chat:message.truncatedLimited", { limit: props.limit })
      : t("chat:message.truncatedUnlimited");
  return <p className="text-xs text-muted-foreground">{text}</p>;
}

/** 上限来自助手设置时补的那一句 */
function NoticeSource() {
  const { t } = useTranslation("chat");
  return (
    <p className="text-xs text-muted-foreground">
      {t("chat:message.truncatedFromAssistant")}
    </p>
  );
}

/** 链接按钮：「调整输出上限」或「设置输出上限」，经主窗打开服务商设置页；
 *  文案键写成两个字面量（整键可检索，不走模板串拼键） */
function NoticeLink(props: { kind: "adjust" | "setup"; modelId: number }) {
  const { t } = useTranslation("chat");
  return (
    <button
      type="button"
      className="text-left text-xs text-primary underline-offset-2 hover:underline"
      onClick={() => openRouteInMainWindow(providersRouteOf(props.modelId))}
    >
      {t(
        props.kind === "adjust"
          ? "chat:message.truncatedAdjust"
          : "chat:message.truncatedSetup",
      )}
    </button>
  );
}

/** 壳：灰底块；链接有无由 truncatedNoticeLink 一次判定 */
export default function OutputTruncatedNotice({
  plan,
  limit,
  modelId,
}: OutputTruncatedNoticeProps) {
  const link = truncatedNoticeLink(plan, modelId);
  return (
    <div
      className="flex flex-col gap-0.5 rounded-md bg-muted/60 p-1.5"
      data-testid="output-truncated-notice"
    >
      <NoticeText plan={plan} limit={limit} />
      {plan.fromAssistant && <NoticeSource />}
      {link && <NoticeLink kind={link.kind} modelId={link.modelId} />}
    </div>
  );
}
