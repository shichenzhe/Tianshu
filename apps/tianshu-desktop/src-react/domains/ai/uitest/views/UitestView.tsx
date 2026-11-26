// src-react/domains/ai/uitest/views/UitestView.tsx
/**
 * UI 测试页壳（T10 骨架）：顶栏标题 + 空态占位。用例列表/详情/运行
 * 回放视图 T11/T12 增补；/module/ai/uitest 与 /module/ai/uitest/case/:id
 * 两路由骨架期共用本壳（详情视图落地后换挂 case/:id）。
 */
import { useTranslation } from "react-i18next";
import { FlaskConical } from "lucide-react";
import { usePageHeader } from "@/components/layout/page-header.store";

export default function UitestView() {
  const { t } = useTranslation(["uitest"]);
  usePageHeader({ title: t("uitest:pageTitle") });
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8">
      <FlaskConical className="h-10 w-10 text-muted-foreground/50" />
      <p className="text-sm text-muted-foreground">{t("uitest:list.empty")}</p>
    </div>
  );
}
