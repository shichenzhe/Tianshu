// @vitest-environment jsdom
/**
 * 「返回」判据（DR 批3 Task 7 自 views/RunView.tsx 原样搬出，
 * lib/history-entry.ts；DR 批2 终审修复 R-17，裁定 B3-18）：运行结果页与用例
 * 详情页共用。
 * 判据读 window.history.state.idx——react-router 的浏览器 / hash 历史把站内
 * 历史栈的下标放在这里（那边的约定由 run-view-hash-history.test.tsx 钉住）；
 * 这里直接用 replaceState 摆状态，钉判据本身：有下标时以下标为准（0 就是
 * 首项，不看 key——点某一步的 replace 会换 key）；拿不到下标（内存路由、还没
 * 初始化）才退回 location.key 判据（首项的 key 是 default）。
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  hasPreviousEntry,
  historyIndex,
} from "../../src-react/domains/ai/uitest/lib/history-entry";

afterEach(() => {
  // 还原成 jsdom 的初始值，别把 state 留给同进程里的下一个文件
  window.history.replaceState(null, "");
});

describe("historyIndex（站内历史栈的下标）", () => {
  it("state 里有 idx：原样给出", () => {
    window.history.replaceState({ idx: 0 }, "");
    expect(historyIndex()).toBe(0);
    window.history.replaceState({ idx: 2 }, "");
    expect(historyIndex()).toBe(2);
  });

  it("拿不到下标为 null：state 是 null、没有 idx、idx 不是数字", () => {
    window.history.replaceState(null, "");
    expect(historyIndex()).toBeNull();
    window.history.replaceState({}, "");
    expect(historyIndex()).toBeNull();
    window.history.replaceState({ idx: "2" }, "");
    expect(historyIndex()).toBeNull();
  });
});

describe("hasPreviousEntry（站内历史里有没有可以回去的前一项）", () => {
  it("idx: 0（首项）：没有前一项——key 不是 default 也一样", () => {
    window.history.replaceState({ idx: 0 }, "");
    expect(hasPreviousEntry("abc")).toBe(false);
  });

  it("idx: 2：有前一项", () => {
    window.history.replaceState({ idx: 2 }, "");
    expect(hasPreviousEntry("abc")).toBe(true);
  });

  it("没有 idx：退回 key 判据——key 是 default 为 false，其余为 true", () => {
    window.history.replaceState({}, "");
    expect(hasPreviousEntry("default")).toBe(false);
    expect(hasPreviousEntry("abc")).toBe(true);
  });

  it("state 是 null（还没初始化）：同上退回 key 判据", () => {
    window.history.replaceState(null, "");
    expect(hasPreviousEntry("default")).toBe(false);
    expect(hasPreviousEntry("abc")).toBe(true);
  });
});
