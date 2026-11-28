// src-react/domains/ai/uitest/views/UitestView.tsx
/**
 * UI 测试页壳（T10 骨架 → T11 列表 → 三期 Task 5「凭据」tab → 四期二线
 * T5「团队」tab）：顶栏标题经 page-header 注册，页内 tab 三分区（用例 /
 * 凭据 / 团队，NewTaskView 场景切换先例形态）——用例列表（CaseListView）、
 * 凭据面板（CredentialPanel）与团队用例库（TeamLibraryPanel：连接选择器
 * + 五态）条件渲染，详情页独立挂 /module/ai/uitest/case/:id
 * （CaseDetailView）。「在团队区打开」跨 tab 焦点：CaseListView 回调携
 * 中心用例 id 切团队 tab，TeamLibraryPanel 列表命中即开详情并回调清空。
 */
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePageHeader } from "@/components/layout/page-header.store";
import { cn } from "@/lib/utils";
import CaseListView from "./CaseListView";
import CredentialPanel from "../components/CredentialPanel";
import TeamLibraryPanel from "../components/TeamLibraryPanel";

type UitestTab = "cases" | "credentials" | "team";

const TABS: Array<{ key: UitestTab; labelKey: string }> = [
  { key: "cases", labelKey: "uitest:tabs.cases" },
  { key: "credentials", labelKey: "uitest:tabs.credentials" },
  { key: "team", labelKey: "uitest:tabs.team" },
];

export default function UitestView() {
  const { t } = useTranslation(["uitest"]);
  const [tab, setTab] = useState<UitestTab>("cases");
  const [teamFocusCaseId, setTeamFocusCaseId] = useState<string | null>(null);
  usePageHeader({ title: t("uitest:pageTitle") });
  const clearTeamFocus = useCallback(() => setTeamFocusCaseId(null), []);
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
      {tab === "cases" ? (
        <CaseListView
          onOpenInTeam={(centralId) => {
            setTeamFocusCaseId(centralId);
            setTab("team");
          }}
        />
      ) : tab === "credentials" ? (
        <CredentialPanel />
      ) : (
        <TeamLibraryPanel
          focusCaseId={teamFocusCaseId}
          onFocusConsumed={clearTeamFocus}
        />
      )}
    </div>
  );
}
