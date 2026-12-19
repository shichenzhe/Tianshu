// @vitest-environment jsdom
/**
 * UitestView 模块壳（DR 批 1 Task 10）：嵌套路由容器——顶栏注册三个
 * 分段标签（Link 形态、相对路径，当前路径命中即选中态），子页经
 * Outlet 渲染；TeamView 的 ?focus= 透传：URL 焦点参数交给团队面板
 * （跨分区「在团队区打开」），消费后清掉这个参数（replace）。
 * TeamLibraryPanel 用桩替换（team-stub / consume-focus），useNavigate
 * 打替身断言跳转（run-detail.test.tsx 先例——spread actual 保留
 * Link/Route 等其余导出）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mockNavigate,
}));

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

beforeEach(() => {
  mockNavigate.mockReset();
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
    expect(screen.getByTestId("credentials-stub")).toBeTruthy();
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

  it("TeamView：URL 带 focus 时把它交给团队面板，消费后清掉这个参数", () => {
    render(
      <MemoryRouter initialEntries={["/module/ai/uitest/team?focus=cc-9"]}>
        <Routes>
          <Route path="/module/ai/uitest/team" element={<TeamView />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("team-stub").getAttribute("data-focus")).toBe(
      "cc-9",
    );
    fireEvent.click(screen.getByTestId("consume-focus"));
    expect(mockNavigate).toHaveBeenCalledWith("/module/ai/uitest/team", {
      replace: true,
    });
  });
});
