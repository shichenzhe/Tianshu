// src-react/domains/ai/uitest/views/UitestView.tsx
/**
 * UI 测试模块壳（DR 批 1 Task 10，原页内 tab 改嵌套路由；DR 批2 Task 8 加「运行」
 * 标签）：顶栏经 page-header 注册四个分段标签（用例 / 运行 / 凭据 / 团队，Link
 * 形态，AutomationView 分段控件同款样式），当前路径命中的标签为选中态——运行结果
 * 页 /runs/:runId 也落在「运行」之下（DR2）；分区本体由子路由（cases / runs /
 * credentials / team）经 Outlet 渲染，模块根 index 路由重定向到 /cases。标签 href
 * 用绝对路径——顶栏槽位在 TopBar 位置渲染，相对链接按彼处路由上下文解析会丢模块
 * 前缀。用例详情页（CaseDetailView）仍独立挂 /module/ai/uitest/case/:id——它自己调
 * usePageHeader 注册返回按钮与标题，两处注册会互相覆盖，批 3 重建详情页时再并入
 * 壳下（届时 DR1 的「/case/:id 高亮用例」生效）。
 * 壳提供撑满高度的 flex 列——子页根节点的 flex-1 依赖它。
 */
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation } from "react-router-dom";
import { usePageHeader } from "@/components/layout/page-header.store";
import { cn } from "@/lib/utils";

type UitestTab = "cases" | "runs" | "credentials" | "team";

const TABS: Array<{ key: UitestTab; labelKey: string }> = [
  { key: "cases", labelKey: "uitest:tabs.cases" },
  { key: "runs", labelKey: "uitest:tabs.runs" },
  { key: "credentials", labelKey: "uitest:tabs.credentials" },
  { key: "team", labelKey: "uitest:tabs.team" },
];

export default function UitestView() {
  const { t } = useTranslation(["uitest"]);
  const { pathname } = useLocation();
  const active =
    TABS.find(({ key }) => pathname.startsWith(`/module/ai/uitest/${key}`))
      ?.key ?? "cases";
  usePageHeader({
    title: (
      <div
        role="tablist"
        aria-label={t("uitest:tabs.label")}
        className="inline-flex items-center rounded-lg border border-border/50 bg-primary-subtle/30 p-0.5 text-sm"
      >
        {TABS.map(({ key, labelKey }) => (
          <Link
            key={key}
            role="tab"
            aria-selected={active === key}
            to={`/module/ai/uitest/${key}`}
            className={cn(
              "flex items-center rounded-md px-3 py-1 transition-colors",
              active === key
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-primary",
            )}
          >
            {t(labelKey)}
          </Link>
        ))}
      </div>
    ),
  });
  return (
    <div className="flex h-full flex-col">
      <Outlet />
    </div>
  );
}
