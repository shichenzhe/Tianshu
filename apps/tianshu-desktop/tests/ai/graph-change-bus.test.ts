/**
 * 图变更广播（工作流列表第 1 批）：两个发送方——对话里的 workflow_write 写完图、
 * 运行行的创建 / 收尾——都经这个小模块向全部窗口发 graphs-changed；子运行不发；
 * 拿不到窗口（测试环境）或某个窗口已销毁时静默，不向调用方抛。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserWindow } from "electron";

interface FakeWindow {
  webContents: { send: ReturnType<typeof vi.fn> };
}
const windows = vi.hoisted(() => [] as FakeWindow[]);
vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: vi.fn(() => windows) },
}));

import {
  notifyGraphRunChanged,
  notifyGraphsChanged,
} from "../../electron/domains/ai/orchestration/graph-change-bus";

const EVENT = "orchestration:graphs-changed";
const senders = () => windows.map((win) => win.webContents.send);

beforeEach(() => {
  windows.length = 0;
  windows.push(
    { webContents: { send: vi.fn() } },
    { webContents: { send: vi.fn() } },
  );
});
afterEach(() => vi.clearAllMocks());

describe("图变更广播", () => {
  it("notifyGraphsChanged：向全部窗口发 graphs-changed，不带载荷", () => {
    notifyGraphsChanged();
    for (const send of senders()) {
      expect(send.mock.calls).toEqual([[EVENT]]);
    }
  });

  it("运行行的广播：顶层运行（试运行 / 定时 / webhook…）发，子运行不发", () => {
    notifyGraphRunChanged("manual");
    notifyGraphRunChanged("schedule");
    notifyGraphRunChanged("webhook");
    notifyGraphRunChanged("subflow");
    expect(senders()[0].mock.calls).toEqual([[EVENT], [EVENT], [EVENT]]);
  });

  it("推送尽力而为：某个窗口发送抛错不向调用方抛，也不耽误其余窗口", () => {
    senders()[0].mockImplementation(() => {
      throw new Error("window gone");
    });
    expect(() => notifyGraphsChanged()).not.toThrow();
    expect(senders()[1].mock.calls).toEqual([[EVENT]]);
  });

  it("拿不到窗口（测试环境没有 BrowserWindow）：静默返回", () => {
    vi.mocked(BrowserWindow.getAllWindows).mockImplementationOnce(() => {
      throw new TypeError("BrowserWindow is not a constructor");
    });
    expect(() => notifyGraphRunChanged("manual")).not.toThrow();
    expect(senders()[0]).not.toHaveBeenCalled();
  });
});
