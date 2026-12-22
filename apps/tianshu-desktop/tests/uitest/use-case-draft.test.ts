// @vitest-environment jsdom
/**
 * useCaseDraft 用例编辑草稿 hook 回归（编辑器第一批 spec R6）：
 * - beginEdit 以 saved 初始化；未变 dirty=false；update 后 dirty=true；
 * - update 回到与 saved 深相等 → dirty 复位 false；
 * - cancelEdit 丢弃 draft；clearPersisted 清 localStorage 残留；
 * - 防抖 800ms 落盘：dirty 变更写 uitest-case-draft-<id>、persisted 翻
 *   true；改回干净态落盘时清残留、persisted 翻回 false。
 * DR 批3 Task 13（裁定 B3-6）：草稿扩到九个字段——目录、优先级（本地字段）与
 * 配置（宽松形态的草稿）进草稿；基准由 draftOfRow 从用例行算出；盘上批 3 之前
 * 落的草稿只有前六个键，恢复时用当前基准补、不误报脏（Review Focus 1）。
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
  draftOfRow,
  useCaseDraft,
  type CaseEditDraft,
} from "../../src-react/domains/ai/uitest/components/editor/use-case-draft";
import {
  emptyConfigDraft,
  configDraftFromJson,
} from "../../src-react/domains/ai/uitest/lib/case-config";
import type { UitestCaseRow } from "../../src-react/domains/ai/uitest/api/uitest.api";

const SAVED: CaseEditDraft = {
  name: "登录冒烟",
  baseUrl: "https://a.com",
  description: "",
  tags: "smoke",
  credentialId: null,
  steps: [{ kind: "goto", url: "/login" }],
  folderId: null,
  priority: null,
  config: emptyConfigDraft(),
};

/** 批 3 之前落的草稿（盘上原文）：只有前六个键 */
const OLD_FORMAT_DRAFT = {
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

  // 终审修复波 R-06：落盘只在防抖到点时写、卸载只清定时器——最后一次击键后
  // 800ms 内确认「离开」的话尾部改动不落盘，而守卫文案承诺「离开将保留草稿」
  it("卸载落盘（R-06）：防抖到点前卸载 → 立刻写一次，含最后一次改动", () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useCaseDraft(5, SAVED));
    act(() => result.current.beginEdit());
    act(() => result.current.update({ name: "改名" }));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    act(() => result.current.update({ name: "再改" }));
    expect(localStorage.getItem("uitest-case-draft-5")).toBeNull();
    unmount();
    expect(
      JSON.parse(localStorage.getItem("uitest-case-draft-5") ?? ""),
    ).toMatchObject({ name: "再改" });
  });

  it("卸载落盘（R-06）：干净态卸载清残留——与防抖那一拍的干净态分支同一口径；取消编辑后卸载不动盘", () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useCaseDraft(5, SAVED));
    act(() => result.current.beginEdit());
    act(() => result.current.update({ name: "改名" }));
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(localStorage.getItem("uitest-case-draft-5")).not.toBeNull();
    // 改回干净态、防抖未到就卸载：残留清掉
    act(() => result.current.update({ name: "登录冒烟" }));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    unmount();
    expect(localStorage.getItem("uitest-case-draft-5")).toBeNull();
    // 取消编辑（草稿 null）后卸载：盘上有什么都不动
    localStorage.setItem("uitest-case-draft-5", "{}");
    const cancelled = renderHook(() => useCaseDraft(5, SAVED));
    cancelled.unmount();
    expect(localStorage.getItem("uitest-case-draft-5")).toBe("{}");
  });
});

/** DR 批3 Task 13 Step 2：草稿扩字段（裁定 B3-6）——目录、优先级、配置进草稿；
 *  基准 draftOfRow；旧格式草稿按当前基准补缺的键 */
describe("useCaseDraft 草稿扩字段（DR 批3 Task 13，B3-6）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("恢复旧格式的草稿（Review Focus 1）：盘上没有后三个键 → config 是空草稿、folderId / priority 是行上的值，dirty 是 false", () => {
    localStorage.setItem(
      "uitest-case-draft-5",
      JSON.stringify(OLD_FORMAT_DRAFT),
    );
    // 行也没配配置；目录与优先级同值（基准里有，盘上没有）
    const saved: CaseEditDraft = { ...SAVED, folderId: 1, priority: 2 };
    const { result } = renderHook(() => useCaseDraft(5, saved));
    expect(result.current.persisted).toBe(true);
    act(() => result.current.restorePersisted());
    expect(result.current.draft?.config).toEqual(emptyConfigDraft());
    expect(result.current.draft?.folderId).toBe(1);
    expect(result.current.draft?.priority).toBe(2);
    // 前六个字段照盘上的
    expect(result.current.draft?.name).toBe("登录冒烟");
    expect(result.current.dirty).toBe(false);
  });

  it("配置计入 dirty：改 config.retryCount → dirty true", () => {
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    act(() => result.current.beginEdit());
    expect(result.current.dirty).toBe(false);
    act(() =>
      result.current.update((prev) => ({
        config: { ...prev.config, retryCount: "1" },
      })),
    );
    expect(result.current.draft?.config.retryCount).toBe("1");
    expect(result.current.dirty).toBe(true);
  });

  it("draftOfRow：用例行 → 草稿基准九个字段逐个对；configJson 是 null 时 config 是空草稿", () => {
    const ISO = "2026-11-26T00:00:00.000Z";
    const row: UitestCaseRow = {
      id: 12,
      userId: 1,
      workspaceId: 7,
      name: "登录冒烟",
      description: "旧描述",
      baseUrl: "https://a.test",
      stepsJson: '[{"kind":"goto","url":"/login"}]',
      configJson: '{"retryCount":1}',
      tagsJson: '["a","b"]',
      enabled: true,
      storageStateRelPath: null,
      credentialId: 9,
      centralId: null,
      createdBySessionId: null,
      createdAt: ISO,
      updatedAt: ISO,
      lastRunAt: null,
      folderId: 3,
      priority: 2,
      lastRunId: null,
      lastRunStatus: null,
      version: 1,
    };
    const draft = draftOfRow(row);
    expect(draft.name).toBe("登录冒烟");
    expect(draft.baseUrl).toBe("https://a.test");
    expect(draft.description).toBe("旧描述");
    expect(draft.tags).toBe("a, b");
    expect(draft.credentialId).toBe(9);
    expect(draft.steps).toEqual([{ kind: "goto", url: "/login" }]);
    expect(draft.folderId).toBe(3);
    expect(draft.priority).toBe(2);
    expect(draft.config).toEqual(configDraftFromJson('{"retryCount":1}'));
    // 空值的去处：baseUrl / description / tagsJson 为 null → 空串；优先级 0–3
    // 之外 → 未设置；configJson 为 null → 空草稿
    const empty = draftOfRow({
      ...row,
      description: null,
      baseUrl: null,
      tagsJson: null,
      priority: 9,
      configJson: null,
    });
    expect(empty.baseUrl).toBe("");
    expect(empty.description).toBe("");
    expect(empty.tags).toBe("");
    expect(empty.priority).toBeNull();
    expect(empty.config).toEqual(emptyConfigDraft());
  });
});
