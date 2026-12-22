// @vitest-environment jsdom
/**
 * 实时订阅 hook 与实时画面区（DR 批2 Task 5；规格 DR33，裁定 R-21）：
 * - LiveFrame：既没有帧又不在运行 → 不渲染；有帧 → jpeg data URL 的 img
 *   （alt 专用词条），运行结束后末帧留着；运行中 → 多一行「运行中」；
 *   运行中无帧 → 进入这个状态起 3 秒内「等待帧…」，到点改口「这次运行没有
 *   实时画面」（R-21）；帧到了文案让位给画面、单 img 恒最新；
 * - useRunFrames：只认当前 runId 的帧（sessionId 帧与他 run 的帧不采纳）、
 *   新帧替换旧帧、runId 变化清空、卸载退订；
 * - useRunStartedFollow：caseId 匹配且 runId 是数字才回调、不匹配的与 caseId
 *   为 null 的都不回调、回调换人不重订阅、卸载退订。
 * 标「迁自 N」的用例来自 run-detail.test.tsx 第 N 行（旧详情页把订阅与实时区
 * 合在 useRunObserve 里；这里拆开单测，断言不变、只换挂载方式）。
 * ipc 事件桩照 run-detail.test.tsx（window.ipcRenderer on/off 数组注册表）；
 * hook 用探针组件把返回值渲染出来。
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import { LiveFrame } from "../../src-react/domains/ai/uitest/components/run-viewer/live-frame";
import {
  useRunFrames,
  useRunStartedFollow,
} from "../../src-react/domains/ai/uitest/hooks/use-run-observe";

// —— ipc 事件桩：数组注册表（run-detail.test.tsx 先例） ——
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

/** 触发主进程事件广播（payload 取 args[0]，与帧 / 事件消费口径一致） */
function emit(channel: string, payload: unknown) {
  for (const handler of [...(listeners.get(channel) ?? [])]) {
    handler({}, payload);
  }
}

/** 把 useRunFrames 的返回值渲染出来（null → none） */
function FrameProbe({ runId }: { runId: number }) {
  const frame = useRunFrames(runId);
  return <output data-testid="frame-probe">{frame ?? "none"}</output>;
}

function FollowProbe({
  caseId,
  onStarted,
}: {
  caseId: number | null;
  onStarted: (runId: number) => void;
}) {
  useRunStartedFollow(caseId, onStarted);
  return null;
}

const frameOf = () => screen.getByTestId("frame-probe").textContent;

beforeEach(() => {
  listeners.clear();
  offSpies.length = 0;
  vi.useRealTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("LiveFrame（DR 批2 Task 5，DR33）", () => {
  it("终态运行没有帧：实时区不渲染（迁自 432）", () => {
    render(<LiveFrame frame={null} live={false} />);
    expect(screen.queryByTestId("run-observe")).toBeNull();
    expect(screen.queryByTestId("run-observe-frame")).toBeNull();
    expect(screen.queryByTestId("run-observe-live")).toBeNull();
  });

  it("运行中有帧：img 的 src 是 jpeg data URL、alt 专用词条（迁自 438）", () => {
    render(<LiveFrame frame="RUN1" live />);
    expect(screen.getByTestId("run-observe")).toBeTruthy();
    const img = screen.getByTestId("run-observe-frame");
    expect(img.tagName).toBe("IMG");
    expect(img.getAttribute("src")).toBe("data:image/jpeg;base64,RUN1");
    expect(img.getAttribute("alt")).toBe("重放实时画面");
    // 运行中徽标在上；有帧时不出任何等待文案
    expect(screen.getByTestId("run-observe-live").textContent).toContain(
      "运行中",
    );
    expect(screen.queryByText("等待帧…")).toBeNull();
    expect(screen.queryByText("这次运行没有实时画面")).toBeNull();
  });

  it("终态运行留着末帧：只出画面，不出「运行中」徽标，也不出等待文案", () => {
    render(<LiveFrame frame="LAST" live={false} />);
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,LAST",
    );
    expect(screen.queryByTestId("run-observe-live")).toBeNull();
    expect(screen.queryByText("等待帧…")).toBeNull();
    expect(screen.queryByText("这次运行没有实时画面")).toBeNull();
  });

  it("运行结束的那一刻：徽标与等待文案隐藏、画面留着（防的是「运行中」滞留，不是藏画面）", () => {
    const { rerender } = render(<LiveFrame frame="LAST" live />);
    expect(screen.getByTestId("run-observe-live").textContent).toContain(
      "运行中",
    );
    rerender(<LiveFrame frame="LAST" live={false} />);
    expect(screen.getByTestId("run-observe")).toBeTruthy();
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,LAST",
    );
    expect(screen.queryByTestId("run-observe-live")).toBeNull();
    // 没有帧就结束：徽标与等待文案都没了，什么都不留
    rerender(<LiveFrame frame={null} live />);
    expect(screen.getByText("等待帧…")).toBeTruthy();
    rerender(<LiveFrame frame={null} live={false} />);
    expect(screen.queryByTestId("run-observe")).toBeNull();
    expect(screen.queryByText("等待帧…")).toBeNull();
  });

  it("运行中没有帧：先「等待画面」，满 3 秒改「这次运行没有实时画面」（R-21）", () => {
    vi.useFakeTimers();
    render(<LiveFrame frame={null} live />);
    expect(screen.getByText("等待帧…")).toBeTruthy();
    expect(screen.queryByText("这次运行没有实时画面")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(screen.getByText("等待帧…")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText("等待帧…")).toBeNull();
    expect(screen.getByText("这次运行没有实时画面")).toBeTruthy();
    // 「运行中」徽标不随等待窗口消失
    expect(screen.getByTestId("run-observe-live").textContent).toContain(
      "运行中",
    );
  });

  it("等待期间帧到了：等待文案消失、画面替换（迁自 466 的单图恒最新）", () => {
    vi.useFakeTimers();
    const { rerender } = render(<LiveFrame frame={null} live />);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText("等待帧…")).toBeTruthy();
    rerender(<LiveFrame frame="OLD" live />);
    expect(screen.queryByText("等待帧…")).toBeNull();
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,OLD",
    );
    rerender(<LiveFrame frame="NEW" live />);
    expect(screen.getAllByTestId("run-observe-frame")).toHaveLength(1);
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,NEW",
    );
    // 定时器到点也不出文案——帧非 null 时不显示任何文字
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByText("这次运行没有实时画面")).toBeNull();
    expect(screen.getByTestId("run-observe-frame").getAttribute("src")).toBe(
      "data:image/jpeg;base64,NEW",
    );
  });

  it("live 由假变真重新起算 3 秒：上一段等到期的结论不带到下一段运行", () => {
    vi.useFakeTimers();
    const { rerender } = render(<LiveFrame frame={null} live />);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText("这次运行没有实时画面")).toBeTruthy();
    // 运行结束：无帧不渲染
    rerender(<LiveFrame frame={null} live={false} />);
    expect(screen.queryByTestId("run-observe")).toBeNull();
    // 下一段运行开始：回到「等待帧…」并重新计时
    rerender(<LiveFrame frame={null} live />);
    expect(screen.getByText("等待帧…")).toBeTruthy();
    expect(screen.queryByText("这次运行没有实时画面")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText("这次运行没有实时画面")).toBeTruthy();
  });

  it("挂载时不在运行、之后才开始运行：等待窗口从开始运行的那一拍起算", () => {
    vi.useFakeTimers();
    const { rerender } = render(<LiveFrame frame={null} live={false} />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    // 不在运行的那段时间不算在窗口里：新 run 一开始是「等待帧…」
    rerender(<LiveFrame frame={null} live />);
    expect(screen.getByText("等待帧…")).toBeTruthy();
    expect(screen.queryByText("这次运行没有实时画面")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText("这次运行没有实时画面")).toBeTruthy();
  });

  it("有帧之后帧被清空（页面经 runStarted 切到新 run，live 不翻转）：重新起算 3 秒", () => {
    vi.useFakeTimers();
    const { rerender } = render(<LiveFrame frame="OLD" live />);
    // 上一 run 的等待窗口早就到期（帧在就只显示画面）
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText("这次运行没有实时画面")).toBeNull();
    // 新 run 开始：帧清空、仍在运行——必须回到「等待帧…」，不能挂着旧结论
    rerender(<LiveFrame frame={null} live />);
    expect(screen.getByText("等待帧…")).toBeTruthy();
    expect(screen.queryByText("这次运行没有实时画面")).toBeNull();
    expect(screen.queryByTestId("run-observe-frame")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(screen.getByText("等待帧…")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByText("这次运行没有实时画面")).toBeTruthy();
  });
});

describe("useRunFrames（迁自 447 / 460 / 466 / 530）", () => {
  it("只认当前 runId 的帧；sessionId 帧（runId undefined）与他 run 的帧不采纳", () => {
    render(<FrameProbe runId={1} />);
    act(() =>
      emit("uitest:screencastFrame", { sessionId: 401, jpegBase64: "SESS" }),
    );
    expect(frameOf()).toBe("none");
    act(() => emit("uitest:screencastFrame", { runId: 99, jpegBase64: "OTH" }));
    expect(frameOf()).toBe("none");
    // 当前 runId 的帧照常采纳
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(frameOf()).toBe("RUN1");
  });

  it("新帧替换旧帧", () => {
    render(<FrameProbe runId={1} />);
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "OLD" }));
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "NEW" }));
    expect(frameOf()).toBe("NEW");
    // 同一 runId 只有一份监听
    expect(listeners.get("uitest:screencastFrame")).toHaveLength(1);
  });

  it("runId 变化：旧帧清空", () => {
    const { rerender } = render(<FrameProbe runId={1} />);
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(frameOf()).toBe("RUN1");
    rerender(<FrameProbe runId={2} />);
    expect(frameOf()).toBe("none");
    // 旧 runId 的帧不再采纳，新 runId 的帧才采纳
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(frameOf()).toBe("none");
    act(() => emit("uitest:screencastFrame", { runId: 2, jpegBase64: "RUN2" }));
    expect(frameOf()).toBe("RUN2");
  });

  it("切回旧 run：不翻出它早已过时的末帧（runId 变化时真的清了）", () => {
    const { rerender } = render(<FrameProbe runId={1} />);
    act(() => emit("uitest:screencastFrame", { runId: 1, jpegBase64: "RUN1" }));
    expect(frameOf()).toBe("RUN1");
    rerender(<FrameProbe runId={2} />);
    expect(frameOf()).toBe("none");
    rerender(<FrameProbe runId={1} />);
    expect(frameOf()).toBe("none");
  });

  it("卸载退订：screencastFrame 的 off 被调", () => {
    const { unmount } = render(<FrameProbe runId={1} />);
    expect(listeners.get("uitest:screencastFrame")).toHaveLength(1);
    expect(offSpies).toHaveLength(1);
    unmount();
    expect(listeners.get("uitest:screencastFrame") ?? []).toHaveLength(0);
    expect(offSpies[0]).toHaveBeenCalled();
  });
});

describe("useRunStartedFollow", () => {
  it("caseId 匹配的 runStarted 带回新 runId；不匹配的、caseId 为 null 的都不回调", () => {
    const onStarted = vi.fn();
    const { rerender } = render(
      <FollowProbe caseId={12} onStarted={onStarted} />,
    );
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(onStarted).toHaveBeenCalledWith(9);
    // 他用例的、runId 不是数字的、没带 runId 的都不回调
    act(() => emit("uitest:runStarted", { runId: 10, caseId: 999 }));
    act(() => emit("uitest:runStarted", { runId: "11", caseId: 12 }));
    act(() => emit("uitest:runStarted", { caseId: 12 }));
    expect(onStarted).toHaveBeenCalledTimes(1);
    // caseId 为 null：不跟任何用例
    rerender(<FollowProbe caseId={null} onStarted={onStarted} />);
    act(() => emit("uitest:runStarted", { runId: 12, caseId: 12 }));
    act(() => emit("uitest:runStarted", { runId: 13 }));
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  it("回调换人不重新订阅（onStarted 走 ref）", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<FollowProbe caseId={12} onStarted={first} />);
    // offSpies 记的是「创建过的退订函数」：换回调后仍是首订那一个，且没被调
    expect(offSpies).toHaveLength(1);
    rerender(<FollowProbe caseId={12} onStarted={second} />);
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    expect(offSpies).toHaveLength(1);
    expect(offSpies[0]).not.toHaveBeenCalled();
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    expect(second).toHaveBeenCalledWith(9);
    expect(first).not.toHaveBeenCalled();
  });

  it("caseId 变化：退订旧的再订阅新的", () => {
    const { rerender } = render(
      <FollowProbe caseId={12} onStarted={vi.fn()} />,
    );
    rerender(<FollowProbe caseId={13} onStarted={vi.fn()} />);
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    expect(offSpies).toHaveLength(2);
    expect(offSpies[0]).toHaveBeenCalledTimes(1);
    expect(offSpies[1]).not.toHaveBeenCalled();
  });

  it("卸载退订：runStarted 的 off 被调（迁自 530）", () => {
    const { unmount } = render(<FollowProbe caseId={12} onStarted={vi.fn()} />);
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    unmount();
    expect(listeners.get("uitest:runStarted") ?? []).toHaveLength(0);
    expect(offSpies).toHaveLength(1);
    expect(offSpies[0]).toHaveBeenCalled();
  });
});
