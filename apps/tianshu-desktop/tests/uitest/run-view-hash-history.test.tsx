// @vitest-environment jsdom
/**
 * react-router 的 hash 历史在真实 window.history 上的内部约定（DR 批2 终审修复
 * R-a12，延后项 32）：运行结果页的「返回」判据（lib/history-entry.ts 的
 * historyIndex / hasPreviousEntry——DR 批3 Task 7 自 views/RunView.tsx 原样搬出；
 * 站内历史栈的下标读 window.history.state.idx，拿不到才退回 location.key）与
 * ?step=N 的 replace 写入保留来路 state（useStepSelection）都建立在这几条事实上；
 * 内存路由走不到它们。这里用 createHashRouter 把它们钉成断言——将来 react-router
 * 改了内部实现（idx 的位置、replace 对 state 的处理）会红，而不是让「返回」静默
 * 退回旧判据。
 * 断言的是 react-router 的行为，不挂任何页面：路由元素只渲染路径探针。
 */
import { act, cleanup, render } from "@testing-library/react";
import {
  createHashRouter,
  RouterProvider,
  useLocation,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** 其余路径的替身：显示当前 pathname + search */
function Probe() {
  const { pathname, search } = useLocation();
  return <div data-testid="probe">{`${pathname}${search}`}</div>;
}

const ROUTES = [
  { path: "/a", element: <Probe /> },
  { path: "/b", element: <Probe /> },
];

/** 挂 hash 路由。初始位置取自真实的 hash（createHashRouter 不吃
 *  initialEntries）——beforeEach 已把 hash 摆成 #/a */
function renderHash() {
  const router = createHashRouter(ROUTES);
  render(<RouterProvider router={router} />);
  return router;
}

/** 站内历史栈的下标（「返回」判据读的就是它） */
const historyIdx = (): unknown =>
  (window.history.state as { idx?: unknown } | null)?.idx;

beforeEach(() => {
  window.history.replaceState(null, "", "/#/a");
});

afterEach(() => {
  cleanup();
  // 还原成 jsdom 的初始值，别把 hash 与 state 留给同进程里的下一个文件
  window.history.replaceState(null, "", "/");
});

describe("react-router hash 历史的内部约定（RunView「返回」判据与 ?step 写入的前提）", () => {
  it("首项：window.history.state 是 { idx: 0 }，location.key 是 default", () => {
    const router = renderHash();
    expect(window.history.state).toEqual({ idx: 0 });
    expect(router.state.location.key).toBe("default");
    expect(router.state.location.pathname).toBe("/a");
  });

  it("push 之后 idx 加一；replace 不带 state：下标不变、key 会换、location.state 变 null", async () => {
    const router = renderHash();
    await act(async () => {
      await router.navigate("/b");
    });
    expect(historyIdx()).toBe(1);
    expect(router.state.location.pathname).toBe("/b");
    const pushedKey = router.state.location.key;
    // 点某一步的 ?step 写入就是这个形态（不带 state）：下标不动（所以「返回」
    // 判据不能看 key——它会变），location.state 被清成 null（所以写入要带 state）
    await act(async () => {
      await router.navigate("/b?step=1", { replace: true });
    });
    expect(historyIdx()).toBe(1);
    expect(router.state.location.key).not.toBe(pushedKey);
    expect(router.state.location.state).toBeNull();
    expect(router.state.location.search).toBe("?step=1");
  });

  it("replace 带 state：state 存得下来，下标照旧不动", async () => {
    const router = renderHash();
    await act(async () => {
      await router.navigate("/b", { state: { caseId: 12 } });
    });
    expect(router.state.location.state).toEqual({ caseId: 12 });
    await act(async () => {
      await router.navigate("/b?step=1", {
        replace: true,
        state: router.state.location.state,
      });
    });
    expect(historyIdx()).toBe(1);
    expect(router.state.location.state).toEqual({ caseId: 12 });
  });
});
