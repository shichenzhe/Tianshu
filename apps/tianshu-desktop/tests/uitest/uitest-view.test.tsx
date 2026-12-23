// @vitest-environment jsdom
/**
 * UitestView 模块壳（DR 批 1 Task 10；DR 批2 Task 8 加「运行」标签；DR 批4 Task 8 加
 * 「概览」标签）：嵌套路由容器——顶栏注册五个分段标签（概览 / 用例 / 运行 / 凭据 /
 * 团队；Link 形态、绝对路径，当前路径命中即选中态——「概览」在模块根，分区路径、
 * 运行结果页路径与详情页路径表驱动各核一遍，DR 批1 终审修复），标签与面板相连
 * （P3-81：aria-controls / aria-labelledby），子页经 Outlet 渲染，壳提供撑满高度的
 * flex 列（子页根节点 flex-1 的依赖，jsdom 测不了布局就钉 class——classList 逐个核，
 * 不靠子串），顶栏标签的键盘走位（DR 批4 Task 13，P3-104：链接式的标签只接
 * useRovingTabs——方向键只移焦点、不选中），TeamView 的 ?focus= 透传：URL 焦点参数
 * 交给团队面板（跨分区「在团队区打开」），消费后清掉这个参数（replace——后退回
 * 上一分区、不重新带回焦点）。
 * TeamLibraryPanel 用桩替换（team-stub / consume-focus），用位置探针
 * 与后退按钮断言 URL（SearchProbe / go-back）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";

vi.mock(
  "../../src-react/domains/ai/uitest/components/TeamLibraryPanel",
  () => ({
    default: ({
      focusCaseId,
      onFocusConsumed,
    }: {
      focusCaseId?: string | null;
      onFocusConsumed?: () => void;
    }) => (
      <div data-testid="team-stub" data-focus={focusCaseId ?? undefined}>
        <button data-testid="consume-focus" onClick={onFocusConsumed} />
      </div>
    ),
  }),
);

import "../../src-react/i18n";
import { usePageHeaderStore } from "../../src-react/components/layout/page-header.store";
import { UITEST_PATH } from "../../src-react/domains/ai/uitest/lib/uitest-paths";
import UitestView from "../../src-react/domains/ai/uitest/views/UitestView";
import TeamView from "../../src-react/domains/ai/uitest/views/TeamView";

/** 路由壳里的位置探针：把当前 URL（路径 + 查询串）渲染出来（断言清参 /
 * replace 语义用） */
function SearchProbe() {
  const { pathname, search } = useLocation();
  return (
    <span data-testid="location-search">
      {pathname}
      {search}
    </span>
  );
}

/** 后退按钮（配合双历史项 initialEntries 断言 replace：消费清参后退应回
 * 用例页，而非带回 ?focus= 的前一历史项） */
function BackButton() {
  const navigate = useNavigate();
  return <button data-testid="go-back" onClick={() => navigate(-1)} />;
}

/** 在壳下渲染一个带 testid 的子页（桩），返回子页根节点（它的父节点即壳）。
 *  模块根（概览所在）走 index、其余路径走 splat——splat 子路由不匹配父路径自己，
 *  只登记 splat 时模块根下什么都不渲染 */
function renderShell(pathname: string, testid = "child-stub") {
  render(
    <MemoryRouter initialEntries={[pathname]}>
      <Routes>
        <Route path="/module/ai/uitest" element={<UitestView />}>
          <Route index element={<div data-testid={testid} />} />
          <Route path="*" element={<div data-testid={testid} />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByTestId(testid);
}

/** 取顶栏槽位里注册的分段标签：槽位元素里的 Link 要路由上下文，单独包一层
 *  MemoryRouter 渲染出来再取。pathname 是这层路由器的起始地址（缺省 /），旁边
 *  挂位置探针 location-search——断言这层路由器的地址用（壳自己那个路由器的
 *  地址与它无关） */
function headerTabs(pathname = "/") {
  const title = usePageHeaderStore.getState().slot?.title;
  const header = render(
    <MemoryRouter initialEntries={[pathname]}>
      {title}
      <SearchProbe />
    </MemoryRouter>,
  );
  return within(header.container).getAllByRole("tab");
}

beforeEach(() => {
  usePageHeaderStore.getState().setPageHeader(null);
});
afterEach(cleanup);

describe("UitestView 模块壳与路由", () => {
  it("壳是撑满高度的 flex 列（class 逐个核，不靠子串）；子页经 Outlet 渲染在壳下", () => {
    const child = renderShell("/module/ai/uitest/credentials");
    const shell = child.parentElement;
    expect(shell).not.toBeNull();
    for (const name of ["flex", "h-full", "flex-col"]) {
      expect(shell?.classList.contains(name), name).toBe(true);
    }
  });

  it.each([
    // 「概览」就在模块根（DR3；换时间范围只改查询串——查询串不算，仍选中「概览」）
    ["/module/ai/uitest", ["true", "false", "false", "false", "false"]],
    ["/module/ai/uitest?days=30", ["true", "false", "false", "false", "false"]],
    // 模块根带尾斜杠也算概览（控制器裁定：归一尾斜杠——路由那边照常匹配 index，
    // 选中跟着对齐；aria-labelledby 为 uitest-tab-overview，由逐行断言核到）
    ["/module/ai/uitest/", ["true", "false", "false", "false", "false"]],
    ["/module/ai/uitest/cases", ["false", "true", "false", "false", "false"]],
    ["/module/ai/uitest/runs", ["false", "false", "true", "false", "false"]],
    [
      "/module/ai/uitest/credentials",
      ["false", "false", "false", "true", "false"],
    ],
    ["/module/ai/uitest/team", ["false", "false", "false", "false", "true"]],
    // 运行结果页也在「运行」之下（DR2：/runs/:runId 高亮「运行」）
    [
      "/module/ai/uitest/runs/123",
      ["false", "false", "true", "false", "false"],
    ],
    // 用例详情页在「用例」之下（DR1：/case/:id 高亮「用例」——DR 批3 Task 13-A 起）
    ["/module/ai/uitest/case/1", ["false", "true", "false", "false", "false"]],
  ])(
    "顶栏注册五个分段标签（概览 / 用例 / 运行 / 凭据 / 团队），都是链接；在 %s 下只有当前分区的标签选中",
    (pathname, selected) => {
      const child = renderShell(pathname);
      const tabs = headerTabs();
      expect(tabs.map((a) => a.getAttribute("href"))).toEqual([
        "/module/ai/uitest",
        "/module/ai/uitest/cases",
        "/module/ai/uitest/runs",
        "/module/ai/uitest/credentials",
        "/module/ai/uitest/team",
      ]);
      expect(tabs.map((a) => a.textContent)).toEqual([
        "概览",
        "用例",
        "运行",
        "凭据",
        "团队",
      ]);
      expect(tabs.map((a) => a.getAttribute("aria-selected"))).toEqual(
        selected,
      );
      // 选中的 tabIndex 0、其余 -1（roving tabindex；DR 批4 修复波 C1-11）
      expect(tabs.map((a) => a.tabIndex)).toEqual(
        selected.map((value) => (value === "true" ? 0 : -1)),
      );
      // 面板的 aria-labelledby 跟着选中的那个标签走
      const active = tabs.find(
        (a) => a.getAttribute("aria-selected") === "true",
      );
      expect(child.parentElement?.getAttribute("aria-labelledby")).toBe(
        active?.id,
      );
    },
  );

  it("标签与面板相连（P3-81）：每个标签 aria-controls 指向壳根节点，壳根是 tabpanel、aria-labelledby 指向选中的标签", () => {
    const child = renderShell("/module/ai/uitest/runs");
    const tabs = headerTabs();
    expect(tabs.map((tab) => tab.id)).toEqual([
      "uitest-tab-overview",
      "uitest-tab-cases",
      "uitest-tab-runs",
      "uitest-tab-credentials",
      "uitest-tab-team",
    ]);
    for (const tab of tabs) {
      expect(tab.getAttribute("aria-controls"), tab.id).toBe("uitest-tabpanel");
    }
    // renderShell 回来的是子页桩，壳根是它的父节点
    const panel = child.parentElement;
    expect(panel?.id).toBe("uitest-tabpanel");
    expect(panel?.getAttribute("role")).toBe("tabpanel");
    expect(panel?.getAttribute("aria-labelledby")).toBe("uitest-tab-runs");
  });

  it("顶栏标签的键盘走位（DR 批4 Task 13，P3-104）：roving tabindex——选中的 0、其余 -1；方向键只移焦点、不选中（链接式的标签是手动激活，回车由浏览器跟随）", async () => {
    const casesPath = `${UITEST_PATH}/cases`;
    renderShell(casesPath);
    const tabs = headerTabs(casesPath);
    // 选中「用例」：它是 0，其余 -1（Tab 键从它进出标签栏）
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1, -1, -1]);
    const cases = tabs.find((tab) => tab.id === "uitest-tab-cases")!;
    cases.focus();
    fireEvent.keyDown(cases, { key: "ArrowRight" });
    // 焦点移到「运行」；地址没动——方向键不选中
    const focused = document.activeElement as HTMLAnchorElement;
    expect(focused.id).toBe("uitest-tab-runs");
    expect(focused.getAttribute("href")).toBe(`${UITEST_PATH}/runs`);
    expect(screen.getByTestId("location-search").textContent).toBe(casesPath);
    // 点它才跟随链接（这层路由器的地址换成「运行」）
    fireEvent.click(focused);
    await waitFor(() =>
      expect(screen.getByTestId("location-search").textContent).toBe(
        `${UITEST_PATH}/runs`,
      ),
    );
    // 跟过去之后「运行」是选中的那个：tabIndex 0、其余 -1（DR 批4 修复波 C1-11）。
    // 顶栏槽位里的标签是壳按选中项造的元素，上面点的是标签自己那层路由器里的
    // 链接——壳在自己的路由器下换到「运行」之后重新注册的那一份才是选中后的样子
    cleanup();
    renderShell(`${UITEST_PATH}/runs`);
    expect(headerTabs().map((tab) => tab.tabIndex)).toEqual([
      -1, -1, 0, -1, -1,
    ]);
  });

  it("TeamView：URL 带 focus 时把它交给团队面板，消费后清掉这个参数（replace：后退回用例页不带回焦点）", async () => {
    render(
      <MemoryRouter
        initialEntries={[
          "/module/ai/uitest/cases",
          "/module/ai/uitest/team?focus=cc-9",
        ]}
        initialIndex={1}
      >
        {/* 探针与后退按钮挂在 Routes 外——后退出 team 分区后仍存活；后退的落点
            cases 也登记成桩——未登记的路径 react-router 会打 No routes matched 的
            stderr，本文件的输出要保持干净 */}
        <SearchProbe />
        <BackButton />
        <Routes>
          <Route path="/module/ai/uitest/team" element={<TeamView />} />
          <Route
            path="/module/ai/uitest/cases"
            element={<div data-testid="cases-stub" />}
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("team-stub").getAttribute("data-focus")).toBe(
      "cc-9",
    );
    expect(screen.getByTestId("location-search").textContent).toBe(
      "/module/ai/uitest/team?focus=cc-9",
    );
    fireEvent.click(screen.getByTestId("consume-focus"));
    await waitFor(() =>
      expect(screen.getByTestId("location-search").textContent).toBe(
        "/module/ai/uitest/team",
      ),
    );
    fireEvent.click(screen.getByTestId("go-back"));
    await waitFor(() =>
      expect(screen.getByTestId("location-search").textContent).toBe(
        "/module/ai/uitest/cases",
      ),
    );
    expect(screen.getByTestId("cases-stub")).toBeTruthy();
    expect(screen.queryByTestId("team-stub")).toBeNull();
  });
});
