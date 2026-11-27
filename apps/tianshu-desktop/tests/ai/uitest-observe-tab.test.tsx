// @vitest-environment jsdom
/**
 * UitestObserveTab「测试观察」tab（uitest T13）：screencast 帧订阅与
 * DetailPanel 自动开 tab 集成——
 * - 帧订阅（uitest:screencastFrame 全窗广播）：sessionId 匹配才采纳，
 *   渲染 <img>（data:image/jpeg;base64），新帧替换旧帧；不匹配会话
 *   不渲染；无帧空态文案；
 * - 卸载退订：off 被调、监听器从注册表移除；
 * - DetailPanel 首帧自动开「测试观察」tab：openTab 恰一次（含他会话
 *   帧不触发），已有观察 tab 不重复开；render switch 出帧后展示 img。
 * ipc 事件桩：window.ipcRenderer on/off 数组注册表（graph-panel.test
 * 通道多监听器语义——自动开 tab effect 与 tab 组件订阅同通道并存）；
 * 真实 i18n（zh-CN）据文案断言（browser-panel-tab.test 先例）。
 * DetailPanel 重子件（ArtifactsPanel/Browser/Changes/File/Terminal/
 * WorkspaceFileTree）轻桩隔离导入链，本任务面不受其内部影响。
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../src-react/i18n";

// —— ipc 事件桩：数组注册表（同通道多订阅者并存，真实 on 语义） ——
type Handler = (event: unknown, ...args: unknown[]) => void;
const listeners = new Map<string, Handler[]>();
const offSpies: Array<ReturnType<typeof vi.fn>> = [];

vi.stubGlobal("ipcRenderer", {
  on: (channel: string, handler: Handler) => {
    const arr = listeners.get(channel) ?? [];
    arr.push(handler);
    listeners.set(channel, arr);
    const off = vi.fn(() => {
      const cur = listeners.get(channel) ?? [];
      listeners.set(
        channel,
        cur.filter((h) => h !== handler),
      );
    });
    offSpies.push(off);
    return off as () => void;
  },
});

/** 触发 screencast 帧广播（主进程全窗广播 → 所有订阅者收到） */
function emitFrame(payload: unknown) {
  for (const handler of [...(listeners.get("uitest:screencastFrame") ?? [])]) {
    handler({}, payload);
  }
}

vi.mock(
  "../../src-react/domains/ai/chat/components/artifacts/ArtifactsPanel",
  () => ({ default: () => null }),
);
vi.mock(
  "../../src-react/domains/ai/chat/components/detail-panel/BrowserPanelTab",
  () => ({ default: () => null }),
);
vi.mock(
  "../../src-react/domains/ai/chat/components/detail-panel/ChangesPanelTab",
  () => ({ default: () => null }),
);
vi.mock(
  "../../src-react/domains/ai/chat/components/detail-panel/FilePanelTab",
  () => ({ default: () => null }),
);
vi.mock(
  "../../src-react/domains/ai/chat/components/detail-panel/TerminalTab",
  () => ({ default: () => null }),
);
vi.mock(
  "../../src-react/domains/ai/chat/components/detail-panel/WorkspaceFileTree",
  () => ({ default: () => null }),
);

import DetailPanel from "../../src-react/domains/ai/chat/components/detail-panel/DetailPanel";
import UitestObserveTab from "../../src-react/domains/ai/chat/components/detail-panel/UitestObserveTab";
import {
  useDetailPanelStore,
  type DetailTabKind,
} from "../../src-react/domains/ai/chat/store/detail-panel.store";

const S1 = 401;
const S2 = 402;
const realOpenTab = useDetailPanelStore.getState().openTab;

beforeEach(() => {
  listeners.clear();
  offSpies.length = 0;
  useDetailPanelStore.setState({ panels: {}, openTab: realOpenTab });
});

// vitest 未开 globals，RTL 自动清理不生效，显式清理
afterEach(cleanup);

describe("UitestObserveTab 帧订阅", () => {
  it("无帧空态文案，不渲染 img", () => {
    render(<UitestObserveTab sessionId={S1} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(
      screen.getByText("暂无画面，运行 UI 测试后此处实时显示"),
    ).toBeTruthy();
  });

  it("匹配 sessionId 帧到达 → img src 为 jpeg base64 data URL", () => {
    render(<UitestObserveTab sessionId={S1} />);
    act(() => emitFrame({ sessionId: S1, jpegBase64: "AAAABBBB" }));
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "data:image/jpeg;base64,AAAABBBB",
    );
  });

  it("不匹配 sessionId 帧不采纳（仍空态）", () => {
    render(<UitestObserveTab sessionId={S1} />);
    act(() => emitFrame({ sessionId: S2, jpegBase64: "ZZZZ" }));
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("runId 帧（payload.sessionId undefined）不渲染——二期重放观察帧只进 RunDetail（T4 二义隔离）", () => {
    render(<UitestObserveTab sessionId={S1} />);
    act(() => emitFrame({ runId: 9, jpegBase64: "RUNFRAME" }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(
      screen.getByText("暂无画面，运行 UI 测试后此处实时显示"),
    ).toBeTruthy();
    // 会话帧不被 runId 帧污染：前后夹击仍按 sessionId 采纳
    act(() => emitFrame({ sessionId: S1, jpegBase64: "SESSFRAME" }));
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "data:image/jpeg;base64,SESSFRAME",
    );
    act(() => emitFrame({ runId: 9, jpegBase64: "RUNFRAME2" }));
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "data:image/jpeg;base64,SESSFRAME",
    );
  });

  it("新帧替换旧帧（始终最新一帧，单 img）", () => {
    render(<UitestObserveTab sessionId={S1} />);
    act(() => emitFrame({ sessionId: S1, jpegBase64: "OLD" }));
    act(() => emitFrame({ sessionId: S1, jpegBase64: "NEW" }));
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "data:image/jpeg;base64,NEW",
    );
  });

  it("卸载退订：off 被调且监听器移除", () => {
    const { unmount } = render(<UitestObserveTab sessionId={S1} />);
    expect(offSpies).toHaveLength(1);
    unmount();
    expect(offSpies[0]).toHaveBeenCalled();
    expect(listeners.get("uitest:screencastFrame") ?? []).toHaveLength(0);
  });
});

describe("DetailPanel 测试观察 tab 自动打开", () => {
  const observeCallsOf = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.filter((c) => c[1] === ("uitestObserve" as DetailTabKind));

  function renderPanelWithSpy() {
    const openTabSpy = vi.fn(realOpenTab);
    useDetailPanelStore.setState({ panels: {}, openTab: openTabSpy });
    render(<DetailPanel sessionId={S1} workspaceId={1} workspace={null} />);
    return openTabSpy;
  }

  it("首帧（匹配会话）自动开 tab：openTab 恰一次且标题取 i18n 词条", () => {
    const openTabSpy = renderPanelWithSpy();
    // 初始化 artifacts tab（既有行为）不在断言内
    act(() => emitFrame({ sessionId: S1, jpegBase64: "F1" }));
    const calls = observeCallsOf(openTabSpy);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(S1);
    expect(calls[0][2]).toBe("测试观察");
    expect(
      useDetailPanelStore
        .getStateOf(S1)
        .tabs.some((tab) => tab.kind === "uitestObserve"),
    ).toBe(true);
  });

  it("已有观察 tab 不重复开；他会话帧不触发本会话开 tab", () => {
    const openTabSpy = renderPanelWithSpy();
    act(() => emitFrame({ sessionId: S1, jpegBase64: "F1" }));
    act(() => emitFrame({ sessionId: S1, jpegBase64: "F2" }));
    act(() => emitFrame({ sessionId: S2, jpegBase64: "F3" }));
    expect(observeCallsOf(openTabSpy)).toHaveLength(1);
    expect(
      useDetailPanelStore
        .getStateOf(S1)
        .tabs.filter((tab) => tab.kind === "uitestObserve"),
    ).toHaveLength(1);
    // S2 会话未初始化面板（无帧收到前的帧不为其开面板）
    expect(useDetailPanelStore.getStateOf(S2).tabs).toHaveLength(0);
  });

  it("render switch：自动开 tab 后出帧展示 img（观察视图接线）", () => {
    render(<DetailPanel sessionId={S1} workspaceId={1} workspace={null} />);
    act(() => emitFrame({ sessionId: S1, jpegBase64: "F1" })); // 首帧开 tab
    act(() => emitFrame({ sessionId: S1, jpegBase64: "F2" })); // tab 内渲染
    expect(screen.getByRole("img").getAttribute("src")).toContain("F2");
  });
});
