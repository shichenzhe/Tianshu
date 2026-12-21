// @vitest-environment jsdom
/**
 * UitestView 模块壳（DR 批 1 Task 10；DR 批2 Task 8 加「运行」标签）：嵌套路由
 * 容器——顶栏注册四个分段标签（用例 / 运行 / 凭据 / 团队；Link 形态、绝对路径，
 * 当前路径命中即选中态——分区路径与运行结果页路径表驱动各核一遍，DR 批1 终审
 * 修复），子页经 Outlet 渲染，壳提供撑满高度的 flex 列（子页根节点 flex-1 的
 * 依赖，jsdom 测不了布局就钉 class——classList 逐个核，不靠子串），TeamView 的
 * ?focus= 透传：URL 焦点参数交给团队面板（跨分区「在团队区打开」），消费后清掉
 * 这个参数（replace——后退回上一分区、不重新带回焦点）。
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

/** 在壳下渲染一个带 testid 的子页（桩），返回子页根节点（它的父节点即壳） */
function renderShell(pathname: string, testid = "child-stub") {
  render(
    <MemoryRouter initialEntries={[pathname]}>
      <Routes>
        <Route path="/module/ai/uitest" element={<UitestView />}>
          <Route path="*" element={<div data-testid={testid} />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByTestId(testid);
}

/** 取顶栏槽位里注册的分段标签：槽位元素里的 Link 要路由上下文，单独包一层
 *  MemoryRouter 渲染出来再取 */
function headerTabs() {
  const title = usePageHeaderStore.getState().slot?.title;
  const header = render(<MemoryRouter>{title}</MemoryRouter>);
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
    ["/module/ai/uitest/cases", ["true", "false", "false", "false"]],
    ["/module/ai/uitest/runs", ["false", "true", "false", "false"]],
    ["/module/ai/uitest/credentials", ["false", "false", "true", "false"]],
    ["/module/ai/uitest/team", ["false", "false", "false", "true"]],
    // 运行结果页也在「运行」之下（DR2：/runs/:runId 高亮「运行」）
    ["/module/ai/uitest/runs/123", ["false", "true", "false", "false"]],
    // 用例详情页在「用例」之下（DR1：/case/:id 高亮「用例」——DR 批3 Task 13-A 起）
    ["/module/ai/uitest/case/1", ["true", "false", "false", "false"]],
  ])(
    "顶栏注册四个分段标签（用例 / 运行 / 凭据 / 团队），都是链接；在 %s 下只有当前分区的标签选中",
    (pathname, selected) => {
      renderShell(pathname);
      const tabs = headerTabs();
      expect(tabs.map((a) => a.getAttribute("href"))).toEqual([
        "/module/ai/uitest/cases",
        "/module/ai/uitest/runs",
        "/module/ai/uitest/credentials",
        "/module/ai/uitest/team",
      ]);
      expect(tabs.map((a) => a.textContent)).toEqual([
        "用例",
        "运行",
        "凭据",
        "团队",
      ]);
      expect(tabs.map((a) => a.getAttribute("aria-selected"))).toEqual(
        selected,
      );
    },
  );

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
