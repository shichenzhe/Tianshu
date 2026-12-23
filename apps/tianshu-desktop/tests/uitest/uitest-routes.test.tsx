// @vitest-environment jsdom
/**
 * uitest 模块路由表（DR 批1 终审修复 B18）：经真实 router 配置
 * （src-react/routes/index.tsx）+ RouterProvider 渲染，核的是路由表本身，
 * 不是各视图测试里手搭的 Route 树——
 * - 模块根 /module/ai/uitest 的 index 直接渲染概览（DR 批4 Task 8，DR3；地址不变、
 *   不再重定向到 cases；带尾斜杠同理）
 * - cases / runs / credentials / team 四个子路由渲染在模块壳（真实的 UitestView）
 *   下：壳是它们的父节点、顶栏槽位注册着分段标签且当前分区选中
 * - /module/ai/uitest/runs/:id（运行结果页，DR 批2 Task 7）与 /module/ai/uitest/case/:id
 *   （用例详情页，DR 批3 Task 13-A 并入壳下）同样是壳的子路由：前者高亮「运行」，
 *   后者高亮「用例」
 * 懒加载视图与布局打桩：布局桩（MainLayout / AiLayout）只渲染 <Outlet/>
 * 保住路由层级，视图桩渲染一个带 testid 的 div；壳用真实的——它很轻
 * （一个 store 注册 + 一个 div），顺带核它的懒加载导入路径。
 * router 是模块级单例，状态跨用例延续：每条用例自己先导航，不依赖先后。
 * 先例 tests/ai/file-window/module-route-guard.test.tsx（同一套装配）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

// 模块级 router 单例 import 期即读初始 hash：hoisted 先行设为模块根
vi.hoisted(() => {
  window.location.hash = "#/module/ai/uitest";
});

vi.mock("../../src-react/lib/ipc", () => ({
  invoke: () => Promise.resolve(null),
  on: () => () => undefined,
}));

// 懒加载视图（Suspense 兜底的 LoadingFallback 也经 useTranslation）：桩文案
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return { ...actual, useTranslation: () => ({ t: (k: string) => k }) };
});

/** vi.mock 的 factory：布局桩渲染 testid + <Outlet/>，视图桩只渲染 testid */
const stubs = vi.hoisted(() => {
  async function loadReact() {
    const [{ createElement }, { Outlet }] = await Promise.all([
      import("react"),
      import("react-router-dom"),
    ]);
    return { createElement, Outlet };
  }
  async function layout(testid: string) {
    const { createElement, Outlet } = await loadReact();
    return {
      default: () =>
        createElement("div", { "data-testid": testid }, createElement(Outlet)),
    };
  }
  async function view(testid: string) {
    const { createElement } = await loadReact();
    return { default: () => createElement("div", { "data-testid": testid }) };
  }
  return { layout, view };
});

vi.mock("../../src-react/components/layout/MainLayout", () =>
  stubs.layout("main-layout"),
);
vi.mock("../../src-react/domains/ai/layout/views/AiLayout", () =>
  stubs.layout("ai-layout"),
);
vi.mock("../../src-react/domains/ai/uitest/views/OverviewView", () =>
  stubs.view("overview-view"),
);
vi.mock("../../src-react/domains/ai/uitest/views/CaseListView", () =>
  stubs.view("cases-view"),
);
vi.mock("../../src-react/domains/ai/uitest/views/CredentialsView", () =>
  stubs.view("credentials-view"),
);
vi.mock("../../src-react/domains/ai/uitest/views/TeamView", () =>
  stubs.view("team-view"),
);
vi.mock("../../src-react/domains/ai/uitest/views/CaseDetailView", () =>
  stubs.view("case-detail-view"),
);
vi.mock("../../src-react/domains/ai/uitest/views/RunView", () =>
  stubs.view("run-view"),
);
vi.mock("../../src-react/domains/ai/uitest/views/RunsView", () =>
  stubs.view("runs-view"),
);

import { MemoryRouter, RouterProvider } from "react-router-dom";

import { router } from "../../src-react/routes";
import { usePageHeaderStore } from "../../src-react/components/layout/page-header.store";

afterEach(() => {
  cleanup();
  usePageHeaderStore.getState().setPageHeader(null);
});

/** 先把 router 导到目标路径，再挂 RouterProvider */
async function open(path: string) {
  await act(async () => {
    await router.navigate(path);
  });
  render(<RouterProvider router={router} />);
}

/** 顶栏槽位里此刻注册的分段标签（壳挂上才注册；Link 要路由上下文，单独包
 *  一层 MemoryRouter 渲染出来再取） */
function headerTabs(): HTMLElement[] {
  const title = usePageHeaderStore.getState().slot?.title;
  if (title === undefined) return [];
  const header = render(<MemoryRouter>{title}</MemoryRouter>);
  return within(header.container).getAllByRole("tab");
}

/** 顶栏各标签的选中态。壳在 useEffect 里往 store 写槽位——懒加载视图第一
 *  次解析发生在 act 之外时，DOM 提交与被动 effect 之间有一个窗口，findByTestId
 *  一落定就同步取会读到还没注册的槽位（空数组）；这里等它注册上再比 */
async function expectHeaderSelected(selected: string[]): Promise<void> {
  await waitFor(() =>
    expect(
      headerTabs().map((tab) => tab.getAttribute("aria-selected")),
    ).toEqual(selected),
  );
}

describe("uitest 模块路由表（routes/index.tsx，真实 router）", () => {
  // 第二行是任务 8 留下的用例（DR 批4 Task 13 补）：模块根带尾斜杠——路由照常匹配
  // index 渲染概览、地址原样不重定向；壳的选中判定归一尾斜杠，「概览」照样选中
  it.each([
    ["/module/ai/uitest", "/module/ai/uitest"],
    ["/module/ai/uitest/", "/module/ai/uitest/"],
  ])(
    "模块根 %s 渲染概览（DR3；DR 批4 起不再重定向到 cases）：壳是它的父节点，顶栏「概览」选中",
    async (path, pathname) => {
      usePageHeaderStore.getState().setPageHeader(null);
      await open(path);
      const view = await screen.findByTestId("overview-view");
      expect(view.parentElement?.classList.contains("flex-col")).toBe(true);
      expect(view.parentElement?.parentElement).toBe(
        screen.getByTestId("ai-layout"),
      );
      expect(router.state.location.pathname).toBe(pathname);
      expect(screen.queryByTestId("cases-view")).toBeNull();
      await expectHeaderSelected(["true", "false", "false", "false", "false"]);
    },
  );

  it.each([
    ["cases", "cases-view", ["false", "true", "false", "false", "false"]],
    ["runs", "runs-view", ["false", "false", "true", "false", "false"]],
    [
      "credentials",
      "credentials-view",
      ["false", "false", "false", "true", "false"],
    ],
    ["team", "team-view", ["false", "false", "false", "false", "true"]],
  ])(
    "子路由 %s 渲染在模块壳下：壳是它的父节点，顶栏槽位注册着分段标签、当前分区选中",
    async (child, testid, selected) => {
      usePageHeaderStore.getState().setPageHeader(null);
      await open(`/module/ai/uitest/${child}`);
      const view = await screen.findByTestId(testid);
      const shell = view.parentElement;
      expect(shell?.classList.contains("flex-col")).toBe(true);
      expect(shell?.parentElement).toBe(screen.getByTestId("ai-layout"));
      await expectHeaderSelected(selected);
    },
  );

  it("运行记录页 /module/ai/uitest/runs（DR 批2 Task 8）：渲染在模块壳下，「运行」标签选中，运行结果页 RunView 不同时挂", async () => {
    usePageHeaderStore.getState().setPageHeader(null);
    await open("/module/ai/uitest/runs");
    const view = await screen.findByTestId("runs-view");
    expect(view.parentElement?.classList.contains("flex-col")).toBe(true);
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs");
    expect(screen.queryByTestId("run-view")).toBeNull();
    expect(screen.queryByTestId("cases-view")).toBeNull();
    await expectHeaderSelected(["false", "false", "true", "false", "false"]);
  });

  it("用例详情 /module/ai/uitest/case/:id 渲染在模块壳下（DR 批3 Task 13-A）：壳是它的父节点，顶栏槽位注册着分段标签、「用例」选中（路径不命中分区，壳回落 cases——DR1）", async () => {
    usePageHeaderStore.getState().setPageHeader(null);
    await open("/module/ai/uitest/case/9");
    const view = await screen.findByTestId("case-detail-view");
    const shell = view.parentElement;
    expect(shell?.classList.contains("flex-col")).toBe(true);
    expect(shell?.parentElement).toBe(screen.getByTestId("ai-layout"));
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/9");
    await expectHeaderSelected(["false", "true", "false", "false", "false"]);
  });

  it("/module/ai/uitest/runs/:id 渲染在模块壳下（DR 批2 Task 7）", async () => {
    usePageHeaderStore.getState().setPageHeader(null);
    await open("/module/ai/uitest/runs/12");
    const view = await screen.findByTestId("run-view");
    // 壳是它的父节点（顶栏分段标签照常注册）；AI 布局在壳外面
    const shell = view.parentElement;
    expect(shell?.classList.contains("flex-col")).toBe(true);
    expect(shell?.parentElement).toBe(screen.getByTestId("ai-layout"));
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/12");
    // 用例列表是另一个子路由，不同时挂
    expect(screen.queryByTestId("cases-view")).toBeNull();
    await waitFor(() => expect(headerTabs().length).toBeGreaterThan(0));
  });
});
