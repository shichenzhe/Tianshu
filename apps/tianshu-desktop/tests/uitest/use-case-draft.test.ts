// @vitest-environment jsdom
/**
 * useCaseDraft 用例编辑草稿 hook 回归（编辑器第一批 spec R6）：
 * - beginEdit 以 saved 初始化；未变 dirty=false；update 后 dirty=true；
 * - update 回到与 saved 深相等 → dirty 复位 false；
 * - cancelEdit 丢弃 draft；clearPersisted 清 localStorage 残留；
 * - 防抖 800ms 落盘：dirty 变更写 uitest-case-draft-<id>、persisted 翻
 *   true；改回干净态落盘时清残留、persisted 翻回 false。
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// localStorage stub：Node 26 无 --localstorage-file 时原生全局为 undefined
// （访问即 ExperimentalWarning 噪音），先行替换为内存 stub——hook 的落盘
// 读写与本断言共用同一 globalThis 面
vi.hoisted(() => {
  const memory = new Map<string, string>();
  const stub = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
    clear: () => memory.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: stub,
    configurable: true,
    writable: true,
  });
});

import {
  useCaseDraft,
  type CaseEditDraft,
} from "../../src-react/domains/ai/uitest/components/editor/use-case-draft";

const SAVED: CaseEditDraft = {
  name: "登录冒烟",
  baseUrl: "https://a.com",
  description: "",
  tags: "smoke",
  credentialId: null,
  steps: [{ kind: "goto", url: "/login" }],
};

describe("useCaseDraft 草稿（spec R6）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("beginEdit 初始化；未变 dirty=false；update 后 dirty=true", () => {
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    expect(result.current.draft).toBeNull();
    act(() => result.current.beginEdit());
    expect(result.current.draft).toEqual(SAVED);
    expect(result.current.dirty).toBe(false);
    act(() => result.current.update({ name: "改名" }));
    expect(result.current.dirty).toBe(true);
  });

  it("update 回到与 saved 深相等 → dirty 复位 false", () => {
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    act(() => result.current.beginEdit());
    act(() => result.current.update({ name: "改名" }));
    act(() => result.current.update({ name: "登录冒烟" }));
    expect(result.current.dirty).toBe(false);
  });

  it("update 函数式重载（fix #2）：补丁基于最新 draft 计算，连发不以后发覆盖先发；对象补丁兼容面不变", () => {
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    act(() => result.current.beginEdit());
    // 两次同步 update 都读 prev（函数式 setState 语义）——录制背靠背
    // recordStep 的丢步面：对象补丁以陈旧 base 整组覆盖会丢第一次
    act(() => {
      result.current.update((prev) => ({
        steps: [...prev.steps, { kind: "goto", url: "/s1" }],
      }));
      result.current.update((prev) => ({
        steps: [...prev.steps, { kind: "goto", url: "/s2" }],
      }));
    });
    expect(result.current.draft?.steps).toEqual([
      { kind: "goto", url: "/login" },
      { kind: "goto", url: "/s1" },
      { kind: "goto", url: "/s2" },
    ]);
    // 对象补丁照旧（浅合并，不动其余键）
    act(() => result.current.update({ name: "改名" }));
    expect(result.current.draft?.name).toBe("改名");
    expect(result.current.draft?.steps).toHaveLength(3);
  });

  it("cancelEdit 丢弃；clearPersisted 清残留", () => {
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    act(() => result.current.beginEdit());
    act(() => result.current.update({ name: "x" }));
    act(() => result.current.cancelEdit());
    expect(result.current.draft).toBeNull();
    act(() => result.current.clearPersisted());
    expect(localStorage.getItem("uitest-case-draft-5")).toBeNull();
  });

  it("防抖 800ms 落盘：dirty 写入 localStorage、persisted 翻 true；干净态落盘清残留、persisted 翻回", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    expect(result.current.persisted).toBe(false);
    act(() => result.current.beginEdit());
    act(() => result.current.update({ name: "改名" }));
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(localStorage.getItem("uitest-case-draft-5")).not.toBeNull();
    expect(
      JSON.parse(localStorage.getItem("uitest-case-draft-5") ?? ""),
    ).toMatchObject({
      name: "改名",
    });
    expect(result.current.persisted).toBe(true);
    // 改回与 saved 深相等 → 落盘节拍清残留
    act(() => result.current.update({ name: "登录冒烟" }));
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(localStorage.getItem("uitest-case-draft-5")).toBeNull();
    expect(result.current.persisted).toBe(false);
  });
});
