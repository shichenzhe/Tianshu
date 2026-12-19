// @vitest-environment jsdom
/**
 * UitestView 模块壳（DR 批 1 Task 10）：嵌套路由容器——顶栏注册三个
 * 分段标签（Link 形态、绝对路径，当前路径命中即选中态），子页经
 * Outlet 渲染，壳提供撑满高度的 flex 列（子页根节点 flex-1 的依赖，
 * jsdom 测不了布局就钉 class）；TeamView 的 ?focus= 透传：URL 焦点
 * 参数交给团队面板（跨分区「在团队区打开」），消费后清掉这个参数
 * （replace——后退回上一分区、不重新带回焦点）。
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

beforeEach(() => {
  usePageHeaderStore.getState().setPageHeader(null);
});
afterEach(cleanup);

describe("UitestView 模块壳与路由", () => {
  it("顶栏注册三个分段标签，都是链接；当前路径的标签为选中态；子页经 Outlet 渲染", () => {
    render(
      <MemoryRouter initialEntries={["/module/ai/uitest/credentials"]}>
        <Routes>
          <Route path="/module/ai/uitest" element={<UitestView />}>
            <Route
              path="credentials"
              element={<div data-testid="credentials-stub" />}
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const shell = screen.getByTestId("credentials-stub").parentElement;
    expect(shell?.className).toContain("flex");
    expect(shell?.className).toContain("h-full");
    expect(shell?.className).toContain("flex-col");
    const title = usePageHeaderStore.getState().slot?.title;
    const header = render(
      <MemoryRouter initialEntries={["/module/ai/uitest/credentials"]}>
        {title}
      </MemoryRouter>,
    );
    const tabs = within(header.container).getAllByRole("tab");
    expect(tabs.map((a) => a.getAttribute("href"))).toEqual([
      "/module/ai/uitest/cases",
      "/module/ai/uitest/credentials",
      "/module/ai/uitest/team",
    ]);
    expect(tabs.map((a) => a.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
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
        {/* 探针与后退按钮挂在 Routes 外——后退出 team 分区后仍存活 */}
        <SearchProbe />
        <BackButton />
        <Routes>
          <Route path="/module/ai/uitest/team" element={<TeamView />} />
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
  });
});
