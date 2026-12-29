import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import type { TruncatedMark } from "@/logic/truncated-notice";

/**
 * 输出被长度上限截断的提示（对齐桌面 OutputTruncatedNotice 同语义）：
 * 助手气泡内正文之后、用量小字之前。文案按当时有没有生效的上限分两种
 * （桌面同款）。桌面的「调整上限」链接与「上限来自助手」来源行依赖
 * 桌面的服务商设置页导航与助手设置读取，移动端没有对应界面，不搬——
 * 纯小字提示，灰底块样式照移动端惯例（DetailSheet 标题行的弱化文字面）。
 */
export function OutputTruncatedNotice({ mark }: { mark: TruncatedMark }) {
  const { t } = useTranslation("chat");
  return (
    <View className="mt-2 rounded-lg bg-black/5 px-2.5 py-1.5 dark:bg-white/10">
      <Text className="text-xs leading-4 text-label2 dark:text-[#EBEBF599]">
        {mark.outputLimit !== undefined
          ? t("chat:messageTruncatedLimited", { limit: mark.outputLimit })
          : t("chat:messageTruncatedUnlimited")}
      </Text>
    </View>
  );
}
