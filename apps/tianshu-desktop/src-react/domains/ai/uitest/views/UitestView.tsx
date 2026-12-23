// src-react/domains/ai/uitest/views/UitestView.tsx
/**
 * UI 测试模块壳（DR 批 1 Task 10，原页内 tab 改嵌套路由；DR 批2 Task 8 加「运行」
 * 标签；DR 批4 Task 8 加「概览」标签）：顶栏经 page-header 注册五个分段标签（概览 /
 * 用例 / 运行 / 凭据 / 团队，Link 形态，AutomationView 分段控件同款样式），当前路径
 * 命中的标签为选中态——「概览」就是模块根（DR3：路径等于 UITEST_PATH，查询串不算
 * ——换时间范围只改查询串，选中不换；模块根带尾斜杠也算概览），其余分区按路径
 * 前缀命中；运行结果页 /runs/:runId 也落在「运行」之下（DR2）。分区本体由子路由经
 * Outlet 渲染：模块根的 index 路由渲染概览（DR 批4 起不再重定向到 /cases），
 * cases / runs / credentials / team 各是子路由。标签 href 用绝对路径——顶栏槽位在 TopBar 位置渲染，相对链接按
 * 彼处路由上下文解析会丢模块前缀。用例详情页 /case/:id（DR 批3 Task 13-A 起）也是
 * 壳的子路由：路径不命中任何分区时回落「用例」，DR1 的「/case/:id 高亮用例」靠这个
 * 回落生效；详情页自己不再调 usePageHeader（两处注册会互相覆盖）。
 * 标签与面板相连（P3-81）：五个标签的 aria-controls 都指向壳根节点这一个 tabpanel，
 * 面板的 aria-labelledby 指回选中的标签（同一时刻只有一个面板在文档里）。
 * 标签的键盘走位（DR 批4 Task 13；P3-104）：链接式的标签只接基件的 useRovingTabs
 * （手动激活）——roving tabindex（选中的 0、其余 -1）+ 方向键只移焦点、不选中，回车
 * 由浏览器跟随链接；不换成按钮式的 TabBar。
 * 壳提供撑满高度的 flex 列——子页根节点的 flex-1 依赖它。
 */
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation } from "react-router-dom";
import { usePageHeader } from "@/components/layout/page-header.store";
import { cn } from "@/lib/utils";
import { useRovingTabs } from "../components/tab-bar";
import { UITEST_PATH } from "../lib/uitest-paths";

type UitestTab = "overview" | "cases" | "runs" | "credentials" | "team";

const TABS: Array<{ key: UitestTab; labelKey: string }> = [
  { key: "overview", labelKey: "uitest:tabs.overview" },
  { key: "cases", labelKey: "uitest:tabs.cases" },
  { key: "runs", labelKey: "uitest:tabs.runs" },
  { key: "credentials", labelKey: "uitest:tabs.credentials" },
  { key: "team", labelKey: "uitest:tabs.team" },
];

/** 壳根节点（面板）的 id：五个标签的 aria-controls 都指它 */
const TABPANEL_ID = "uitest-tabpanel";

/** 标签的 id（面板的 aria-labelledby 指回选中的那个） */
const tabId = (key: UitestTab) => `uitest-tab-${key}`;

/** 标签的地址：「概览」在模块根（DR3），其余分区在模块根下的 <key> 子路径 */
const tabPath = (key: UitestTab) =>
  key === "overview" ? UITEST_PATH : `${UITEST_PATH}/${key}`;

/** 路径命中的标签：模块根（查询串不算；末尾的斜杠去掉一个或多个后比较——路由那边
 *  模块根带尾斜杠照常匹配 index 渲染概览，选中跟着对齐）→「概览」；其余分区按路径
 *  前缀命中（不受尾斜杠影响）；都不命中回落「用例」（DR1：用例详情页 /case/:id
 *  高亮「用例」靠这个回落）。按前缀找时排除「概览」：它的地址就是模块根，其余分区
 *  的地址都以它开头，不排除的话恒命中概览 */
function activeTab(pathname: string): UitestTab {
  if (pathname.replace(/\/+$/, "") === UITEST_PATH) return "overview";
  return (
    TABS.find(
      ({ key }) => key !== "overview" && pathname.startsWith(tabPath(key)),
    )?.key ?? "cases"
  );
}

export default function UitestView() {
  const { t } = useTranslation(["uitest"]);
  const { pathname } = useLocation();
  const active = activeTab(pathname);
  // 只接走位、不给 onActivate（手动激活）：方向键只移焦点，回车由浏览器跟随链接。
  // 基件按 id 找元素聚焦——标签渲染在顶栏槽位，与这棵树不在同一个 React 子树
  const { tabIndexOf, onKeyDown } = useRovingTabs({
    items: TABS.map(({ key, labelKey }) => ({
      key,
      label: t(labelKey),
      id: tabId(key),
    })),
    active,
  });
  usePageHeader({
    title: (
      <div
        role="tablist"
        aria-label={t("uitest:tabs.label")}
        onKeyDown={onKeyDown}
        className="inline-flex items-center rounded-lg border border-border/50 bg-primary-subtle/30 p-0.5 text-sm"
      >
        {TABS.map(({ key, labelKey }) => (
          <Link
            key={key}
            id={tabId(key)}
            role="tab"
            aria-selected={active === key}
            aria-controls={TABPANEL_ID}
            to={tabPath(key)}
            tabIndex={tabIndexOf(key)}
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
    <div
      id={TABPANEL_ID}
      role="tabpanel"
      aria-labelledby={tabId(active)}
      className="flex h-full flex-col"
    >
      <Outlet />
    </div>
  );
}
