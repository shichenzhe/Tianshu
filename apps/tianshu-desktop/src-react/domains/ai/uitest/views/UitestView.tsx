// src-react/domains/ai/uitest/views/UitestView.tsx
/**
 * UI 测试页壳（T10 骨架 → T11 列表）：顶栏标题经 page-header 注册，
 * 主体为用例列表（CaseListView：行/徽标/启停/删除/新建弹窗）。
 * 详情页独立挂 /module/ai/uitest/case/:id（CaseDetailView）。
 */
import { useTranslation } from "react-i18next";
import { usePageHeader } from "@/components/layout/page-header.store";
import CaseListView from "./CaseListView";

export default function UitestView() {
  const { t } = useTranslation(["uitest"]);
  usePageHeader({ title: t("uitest:pageTitle") });
  return <CaseListView />;
}
