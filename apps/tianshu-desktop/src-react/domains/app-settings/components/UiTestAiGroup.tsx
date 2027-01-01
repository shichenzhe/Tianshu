/**
 * uitest AI 判定总闸行（AJ5）：开关即存（StorageGroup 手法——乐观更新、
 * 失败回滚 + toast）；文案明示截图外发范围。
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import SettingSwitchRow from "./SettingSwitchRow";
import { SettingsApi } from "../api/settings.api";

export default function UiTestAiGroup() {
  const { t } = useTranslation(["settings"]);
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    SettingsApi.getUitestAiJudgment()
      .then((setting) => setEnabled(setting.enabled))
      .catch(() => setEnabled(false));
  }, []);

  const toggle = (next: boolean) => {
    const previous = enabled;
    setEnabled(next);
    SettingsApi.setUitestAiJudgment(next)
      .then(() => toast.success(t("settings:uitestAi.saved")))
      .catch(() => {
        setEnabled(previous);
        toast.error(t("settings:error.saveFailed"));
      });
  };

  // SettingSwitchRow 无 disabled 态：取回值之前不渲染，避免闪跳
  if (enabled === null) {
    return null;
  }
  return (
    <SettingSwitchRow
      label="uitestAi.title"
      description="uitestAi.desc"
      checked={enabled}
      onCheckedChange={toggle}
    />
  );
}
