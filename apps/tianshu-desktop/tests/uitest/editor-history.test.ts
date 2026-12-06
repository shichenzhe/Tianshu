/**
 * editor-history 单测（编辑器第一批 spec R5）：撤销/重做栈初态与入栈/
 * 回退/重做流转、undo 后新 push 清空 future（redo 分支失效）、栈深上限
 * 50 超限丢最旧、边界（无历史 undo / 无 future redo 原样返回同引用）。
 * 纯函数不可变，无 electron 依赖。
 */
import { describe, expect, it } from "vitest";
import {
  createHistory,
  pushToHistory,
  redoHistory,
  undoHistory,
} from "../../src-react/domains/ai/uitest/lib/editor-history";

describe("editor-history 撤销/重做栈（spec R5）", () => {
  it("初态：past/future 空，present=初始值，无撤销无重做", () => {
    const h = createHistory("a");
    expect(h).toEqual({ past: [], present: "a", future: [], limit: 50 });
  });

  it("push 入栈：可撤销不可重做；undo 回退并解锁 redo", () => {
    let h = createHistory("a");
    h = pushToHistory(h, "b");
    h = pushToHistory(h, "c");
    expect(h.present).toBe("c");
    h = undoHistory(h);
    expect(h.present).toBe("b");
    h = undoHistory(h);
    expect(h.present).toBe("a");
    h = redoHistory(h);
    expect(h.present).toBe("b");
  });

  it("undo 后 push 新值清空 future（redo 分支失效）", () => {
    let h = pushToHistory(pushToHistory(createHistory("a"), "b"), "c");
    h = undoHistory(h);
    h = pushToHistory(h, "x");
    expect(h.future).toEqual([]);
    expect(h.present).toBe("x");
  });

  it("栈深上限：超限丢最旧（默认 50）", () => {
    let h = createHistory(0);
    for (let i = 1; i <= 60; i++) h = pushToHistory(h, i);
    expect(h.past.length).toBe(50);
    expect(h.present).toBe(60);
    // 最旧可撤销到 10（1-9 被挤出）
    for (let i = 0; i < 50; i++) h = undoHistory(h);
    expect(h.present).toBe(10);
  });

  it("边界：无历史 undo / 无 future redo 原样返回", () => {
    const h = createHistory("a");
    expect(undoHistory(h)).toBe(h);
    expect(redoHistory(h)).toBe(h);
  });
});
