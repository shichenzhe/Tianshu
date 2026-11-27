// src-react/domains/ai/uitest/views/UitestView.tsx
/**
 * UI 测试页壳（T10 骨架 → T11 列表 → 三期 Task 5「凭据」tab）：顶栏标题
 * 经 page-header 注册，页内 tab 二分区（用例 / 凭据，NewTaskView 场景
 * 切换先例形态）——用例列表（CaseListView）与凭据面板（CredentialPanel）
 * 条件渲染，详情页独立挂 /module/ai/uitest/case/:id（CaseDetailView）。
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePageHeader } from "@/components/layout/page-header.store";
import { cn } from "@/lib/utils";
import CaseListView from "./CaseListView";
import CredentialPanel from "../components/CredentialPanel";

type UitestTab = "cases" | "credentials";

const TABS: Array<{ key: UitestTab; labelKey: string }> = [
  { key: "cases", labelKey: "uitest:tabs.cases" },
  { key: "credentials", labelKey: "uitest:tabs.credentials" },
];

export default function UitestView() {
  const { t } = useTranslation(["uitest"]);
  const [tab, setTab] = useState<UitestTab>("cases");
  usePageHeader({ title: t("uitest:pageTitle") });
  return (
    <div className="flex h-full flex-col">
      <div
        role="tablist"
        aria-label={t("uitest:tabs.label")}
        className="flex items-center gap-2 px-3 pt-2"
      >
        {TABS.map(({ key, labelKey }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "rounded-md border border-border/50 px-3 py-1 text-sm transition-colors",
              tab === key
                ? "bg-primary-subtle text-primary hover:border-primary/30"
                : "text-muted-foreground hover:bg-primary-subtle hover:text-primary",
            )}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>
      {tab === "cases" ? <CaseListView /> : <CredentialPanel />}
    </div>
  );
}
