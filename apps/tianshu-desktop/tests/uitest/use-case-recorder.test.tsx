// @vitest-environment jsdom
/**
 * useCaseRecorder 录制编排 hook 直测（DR 批3 终审修复波 R-05 / R-13）：此前这个
 * hook 的回归网只有页面测试（case-detail-view.test 的「录制接线」组），下面两条
 * 是 hook 自身的状态机，页面测试要搭很多布景才够得着：
 * - R-05：recordStart 在途时退出编辑（草稿回 null）、host 的 started 才到——
 *   started 分支只看所有权、不看草稿，会把 recording 翻成 true，留下一个停不掉
 *   的录制会话（退出编辑那一刻 recording 还是 false，取消路径没停它）。草稿已
 *   不在就释放所有权并 recordStop，不置 recording。
 * - R-13：停录 IPC 失败后拾取提示残留——stopOwnedRecording 开头先收 pickingKind
 *   （不管 recordStop 成不成，提示都该收）。
 * ipc 事件桩照 case-detail-view.test（window.ipcRenderer on/off 数组注册表）；
 * UitestApi 整体 mock（录制 / 拾取四个 IPC）；真实 i18n（zh-CN）。
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    recordStart: vi.fn(),
    recordStop: vi.fn(),
    pickStart: vi.fn(),
    pickCancel: vi.fn(),
  },
}));

import {
  UitestApi,
  type UitestCaseRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { draftOfRow } from "../../src-react/domains/ai/uitest/components/editor/use-case-draft";
import type { CaseEditDraft } from "../../src-react/domains/ai/uitest/components/editor/use-case-draft";
import { useCaseRecorder } from "../../src-react/domains/ai/uitest/hooks/use-case-recorder";

// —— ipc 事件桩：数组注册表（case-detail-view.test 同款） ——
type Handler = (event: unknown, ...args: unknown[]) => void;
const listeners = new Map<string, Handler[]>();

vi.stubGlobal("ipcRenderer", {
  on: (channel: string, handler: Handler) => {
    const arr = listeners.get(channel) ?? [];
    arr.push(handler);
    listeners.set(channel, arr);
    return () => {
      listeners.set(
        channel,
        (listeners.get(channel) ?? []).filter((h) => h !== handler),
      );
    };
  },
});

/** 触发主进程事件广播（payload 取 args[0]） */
function emit(channel: string, payload: unknown) {
  for (const handler of [...(listeners.get(channel) ?? [])]) {
    handler({}, payload);
  }
}

const ISO = "2026-11-26T00:00:00.000Z";

/** 有一步的用例行（录制插入位 R20 的观测面够用） */
const ROW: UitestCaseRow = {
  id: 12,
  userId: 1,
  workspaceId: 7,
  name: "登录冒烟",
  description: null,
  baseUrl: "https://a.test",
  stepsJson: '[{"kind":"goto","url":"/login"}]',
  configJson: null,
  tagsJson: null,
  enabled: true,
  storageStateRelPath: null,
  credentialId: null,
  centralId: null,
  createdBySessionId: null,
  createdAt: ISO,
  updatedAt: ISO,
  lastRunAt: null,
  folderId: null,
  priority: null,
  lastRunId: null,
  lastRunStatus: null,
  version: 1,
};

const SAVED: CaseEditDraft = draftOfRow(ROW);

/** 挂 hook：draft 可换（退出编辑 = 换成 null）；updateDraft 是录制插入的落点
 *  （所有权释放后不该再被调） */
function renderRecorder(draft: CaseEditDraft | null) {
  const updateDraft = vi.fn();
  const view = renderHook(
    ({ current }: { current: CaseEditDraft | null }) =>
      useCaseRecorder({
        caseId: 12,
        baseUrl: "https://a.test",
        draft: current,
        updateDraft,
      }),
    { initialProps: { current: draft } },
  );
  return { ...view, updateDraft };
}

beforeEach(() => {
  listeners.clear();
  vi.mocked(UitestApi.recordStart).mockReset();
  vi.mocked(UitestApi.recordStop).mockReset().mockResolvedValue(null);
  vi.mocked(UitestApi.pickStart).mockReset().mockResolvedValue(undefined);
  vi.mocked(UitestApi.pickCancel).mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useCaseRecorder 录制编排（终审修复波 R-05 / R-13）", () => {
  it("started 到达时草稿已不在（退出编辑）→ 释放所有权并 recordStop，recording 仍为 false", async () => {
    // recordStart 悬着：所有权已先行置位，started 在它应答之前到达
    let resolveStart: () => void = () => {};
    vi.mocked(UitestApi.recordStart).mockReturnValue(
      new Promise<void>((resolve) => {
        resolveStart = resolve;
      }),
    );
    const { result, rerender, updateDraft } = renderRecorder(SAVED);
    let starting: Promise<void> = Promise.resolve();
    act(() => {
      starting = result.current.toggleRecord();
    });
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1);
    // 退出编辑：草稿回 null（页面 cancelEdit 之后的形态）
    rerender({ current: null });
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 12 }));
    expect(result.current.recording).toBe(false);
    expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1);
    resolveStart();
    await act(async () => {
      await starting;
    });
    // 所有权已释放：之后的 recordStep 不消费（退出编辑后步骤没处落）
    act(() =>
      emit("uitest:recordStep", {
        step: { kind: "goto", url: "/rec" },
        caseId: 12,
      }),
    );
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it("对照组：草稿还在时 started 到达 → recording 为 true，不 recordStop", async () => {
    vi.mocked(UitestApi.recordStart).mockResolvedValue(undefined);
    const { result } = renderRecorder(SAVED);
    await act(async () => {
      await result.current.toggleRecord();
    });
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 12 }));
    expect(result.current.recording).toBe(true);
    expect(vi.mocked(UitestApi.recordStop)).not.toHaveBeenCalled();
  });

  it("停录（R-13）：拾取进行中 stopOwnedRecording → 拾取提示先收；recordStop 失败也一样", async () => {
    const { result } = renderRecorder(SAVED);
    // 无录制会话的拾取先开空白会话（R19），pickStart 成功后提示条置位
    await act(async () => {
      await result.current.pickAssert("assertText");
    });
    expect(result.current.pickingKind).toBe("assertText");
    vi.mocked(UitestApi.recordStop).mockRejectedValueOnce(
      new Error("IPC 断了"),
    );
    act(() => {
      result.current.stopOwnedRecording();
    });
    expect(result.current.pickingKind).toBeNull();
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.pickingKind).toBeNull();
  });

  // —— 录制登录态暂存（清欠批 2026-12-28）——

  it("停录拿到登录态 → sealedLoginState 暂存；null（无登录态）不覆盖；started（新会话）与 clearLoginState 作废", async () => {
    vi.mocked(UitestApi.recordStart).mockResolvedValue(undefined);
    const { result } = renderRecorder(SAVED);
    expect(result.current.sealedLoginState).toBeNull();

    await act(async () => {
      await result.current.toggleRecord();
    });
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 12 }));
    expect(result.current.recording).toBe(true);

    vi.mocked(UitestApi.recordStop).mockResolvedValueOnce("enc:v1:SEALED");
    act(() => {
      result.current.stopOwnedRecording();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.sealedLoginState).toBe("enc:v1:SEALED");

    // 再次录制：started（新会话）→ 旧登录态作废
    await act(async () => {
      await result.current.toggleRecord();
    });
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 12 }));
    expect(result.current.sealedLoginState).toBeNull();

    // 停录拿到 null（空登录态 / 导出失败）→ 不覆盖（保持 null）
    vi.mocked(UitestApi.recordStop).mockResolvedValueOnce(null);
    act(() => {
      result.current.stopOwnedRecording();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.sealedLoginState).toBeNull();

    // clearLoginState：页面 enterEdit / 保存成功的显式清理口
    vi.mocked(UitestApi.recordStop).mockResolvedValueOnce("enc:v1:OTHER");
    act(() => {
      result.current.stopOwnedRecording();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.sealedLoginState).toBe("enc:v1:OTHER");
    act(() => {
      result.current.clearLoginState();
    });
    expect(result.current.sealedLoginState).toBeNull();
  });

  it("停录 IPC 失败 → sealedLoginState 不动（保持既有值）", async () => {
    vi.mocked(UitestApi.recordStart).mockResolvedValue(undefined);
    const { result } = renderRecorder(SAVED);
    await act(async () => {
      await result.current.toggleRecord();
    });
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 12 }));
    vi.mocked(UitestApi.recordStop).mockRejectedValueOnce(
      new Error("IPC 断了"),
    );
    act(() => {
      result.current.stopOwnedRecording();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.sealedLoginState).toBeNull();
  });
});
