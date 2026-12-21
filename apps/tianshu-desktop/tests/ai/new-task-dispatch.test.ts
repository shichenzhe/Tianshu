/**
 * 新建任务 dispatch 发送编排单测（spec §3.2）：create(scenario) →
 * [专家/模式/模型草稿落库] → [full: setPermission] → send（引用前缀块注入，
 * ChatView 同口径；发起即继续不等流结束——chat:send IPC 到流完成才
 * resolve，早期失败 toast）→ navigate；create/读引用失败抛错且草稿保留，
 * send 例外（session 已建立，失败仅 toast 仍导航；setModel 失败同理降级
 * 继续，避免孤儿会话）。IPC 全量走 invoke 级 mock
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// localStorage stub：store 配置 setter 手写持久化（beforeEach setWorkspaceId
// 触发），测试环境无原生 localStorage（同 tests/ai/new-task-store.test.ts）
vi.hoisted(() => {
  const memory = new Map<string, string>();
  const stub = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
    clear: () => void memory.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: stub,
    configurable: true,
    writable: true,
  });
});

// i18n 桩：dispatch 的 mapDispatchError 断言用（验证映射走向而非文案内容，
// 同 tests/ai/error-message.test.ts）
vi.mock("@/i18n", () => ({
  default: { t: (key: string) => `mapped:${key}` },
}));

const { invokeMock, toastMock, invalidateMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  toastMock: { error: vi.fn() },
  invalidateMock: vi.fn(async () => {}),
}));
vi.mock("@/lib/ipc", () => ({ invoke: invokeMock }));
vi.mock("sonner", () => ({ toast: toastMock }));

import type { QueryClient } from "@tanstack/react-query";

import {
  dispatchNewTask,
  mapDispatchError,
} from "@/domains/ai/new-task/lib/dispatch";
import { useNewTaskStore } from "@/domains/ai/new-task/store/new-task-store";
import { useBlockedDraftStore } from "@/domains/ai/chat/store/blocked-draft.store";

const navigate = vi.fn();

/** 假 queryClient：只记录 invalidateQueries（dispatch 唯一用到的方法） */
const queryClient = {
  invalidateQueries: invalidateMock,
} as unknown as QueryClient;

const SESSION = { id: 9, workspaceId: 2, title: "x", mode: "agent" };

/** 通用 mock：默认仅 session:create 成功，其余通道 reject（测试内按需覆写） */
function mockInvokeDefault(): void {
  invokeMock.mockImplementation((channel: string) => {
    if (channel === "session:create") {
      return Promise.resolve(SESSION);
    }
    return Promise.resolve(null);
  });
}

describe("dispatchNewTask", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    navigate.mockReset();
    invalidateMock.mockReset();
    // toast 不重置会跨用例残留调用记录——waitFor(toHaveBeenCalled) 被历史
    // 调用短路，断言具体参数的新用例等不到本次回调
    toastMock.error.mockReset();
    invalidateMock.mockImplementation(async () => {});
    useNewTaskStore.getState().resetDraft();
    useBlockedDraftStore.setState({ drafts: {} });
    // 三配置跨用例持久（resetDraft 不清）——显式回基线避免用例间顺序耦合
    useNewTaskStore.getState().setWorkspaceId(2);
    useNewTaskStore.getState().setAccessMode("default");
    useNewTaskStore.getState().setContent("帮我写周报");
  });

  it("标准流程：create→send→navigate，不调 setPermission，成功清草稿", async () => {
    mockInvokeDefault();
    await dispatchNewTask({ navigate, queryClient });
    expect(invokeMock).toHaveBeenNthCalledWith(1, "session:create", {
      workspaceId: 2,
      scenario: "daily",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "chat:send", {
      sessionId: 9,
      content: "帮我写周报",
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "permission:set",
      expect.anything(),
      expect.anything(),
    );
    expect(navigate).toHaveBeenCalledWith("/module/ai?session=9", {
      replace: true,
    });
    expect(useNewTaskStore.getState().content).toBe("");
  });

  it('创建落库后失效 ["sessions"] 缓存且先于导航：跳转落点 ChatView 从缓存 find，30s staleTime 内 fresh 缓存不重拉，缺此步新会话不在缓存、落点成空态提示页', async () => {
    mockInvokeDefault();
    await dispatchNewTask({ navigate, queryClient });
    expect(invalidateMock).toHaveBeenCalledWith({ queryKey: ["sessions"] });
    // await 失效（active observer 重拉完成）→ 再 navigate：ChatView 挂载即命中
    expect(invalidateMock.mock.invocationCallOrder[0]).toBeLessThan(
      navigate.mock.invocationCallOrder[0],
    );
  });

  it("高危：create 后 setPermission 再 send", async () => {
    useNewTaskStore.getState().setAccessMode("full");
    mockInvokeDefault();
    await dispatchNewTask({ navigate, queryClient });
    const channels = invokeMock.mock.calls.map((c) => c[0]);
    expect(channels).toEqual(["session:create", "permission:set", "chat:send"]);
    expect(invokeMock).toHaveBeenNthCalledWith(2, "permission:set", 9, "full");
  });

  it("草稿选了专家与非默认模式：create 后 setAssistant→setMode 落库再 send", async () => {
    useNewTaskStore.getState().setAssistantId(5);
    useNewTaskStore.getState().setMode("plan");
    mockInvokeDefault();
    await dispatchNewTask({ navigate, queryClient });
    const channels = invokeMock.mock.calls.map((c) => c[0]);
    expect(channels).toEqual([
      "session:create",
      "session:setAssistant",
      "session:setMode",
      "chat:send",
    ]);
    expect(invokeMock).toHaveBeenCalledWith("session:setAssistant", 9, 5);
    expect(invokeMock).toHaveBeenCalledWith("session:setMode", 9, "plan");
  });

  it("高危+专家+plan 全量：create→setAssistant→setMode→setPermission→send 顺序落库", async () => {
    useNewTaskStore.getState().setAssistantId(5);
    useNewTaskStore.getState().setMode("plan");
    useNewTaskStore.getState().setAccessMode("full");
    mockInvokeDefault();
    await dispatchNewTask({ navigate, queryClient });
    expect(invokeMock.mock.calls.map((c) => c[0])).toEqual([
      "session:create",
      "session:setAssistant",
      "session:setMode",
      "permission:set",
      "chat:send",
    ]);
  });

  it("草稿选了应用：create 后 setApp 落库（send 前，作用域随首发生效）再 send", async () => {
    useNewTaskStore.getState().setAppId(3);
    mockInvokeDefault();
    await dispatchNewTask({ navigate, queryClient });
    expect(invokeMock.mock.calls.map((c) => c[0])).toEqual([
      "session:create",
      "session:setApp",
      "chat:send",
    ]);
    expect(invokeMock).toHaveBeenCalledWith("session:setApp", 9, 3);
  });

  it("未选应用不调 setApp（默认即未绑定，省一次 IPC——setAssistant 同口径）", async () => {
    mockInvokeDefault();
    await dispatchNewTask({ navigate, queryClient });
    expect(invokeMock.mock.calls.some((c) => c[0] === "session:setApp")).toBe(
      false,
    );
  });

  it("草稿选了模型：create 后 setModel 落库（必须先于 send）再 send", async () => {
    useNewTaskStore.getState().setModelId(11);
    mockInvokeDefault();
    await dispatchNewTask({ navigate, queryClient });
    expect(invokeMock.mock.calls.map((c) => c[0])).toEqual([
      "session:create",
      "session:setModel",
      "chat:send",
    ]);
    expect(invokeMock).toHaveBeenCalledWith("session:setModel", 9, 11);
  });

  it("setModel 失败降级：toast 提示但仍 send 并导航（session 已建立不中断）", async () => {
    useNewTaskStore.getState().setModelId(11);
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "session:setModel") {
        return Promise.reject(new Error("model-gone"));
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    expect(invokeMock).toHaveBeenCalledWith("session:setModel", 9, 11);
    expect(invokeMock).toHaveBeenCalledWith("chat:send", expect.anything());
    expect(navigate).toHaveBeenCalledWith("/module/ai?session=9", {
      replace: true,
    });
    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
  });

  it("send 早期失败：不阻塞导航，toast 提示（session 已建立、用户消息已落库）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "chat:send") {
        return Promise.reject(new Error("network"));
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    expect(navigate).toHaveBeenCalledWith("/module/ai?session=9", {
      replace: true,
    });
    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
  });

  it("send 被 UserPromptSubmit hook 拦截：toast 带理由，原文登记为新会话的待回填草稿（消费即清）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "chat:send") {
        // Electron invoke 拒绝壳（preload 的 invoke 直通不剥）+ 前缀码
        return Promise.reject(
          new Error(
            "Error invoking remote method 'chat:send': Error: HOOK_PROMPT_BLOCKED: 提示须写明验收标准",
          ),
        );
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(toastMock.error).toHaveBeenCalledWith(
      "mapped:chat:errors.HOOK_PROMPT_BLOCKED",
    );
    expect(navigate).toHaveBeenCalledWith("/module/ai?session=9", {
      replace: true,
    });
    expect(useBlockedDraftStore.getState().consumeBlockedDraft(9)).toBe(
      "帮我写周报",
    );
    expect(useBlockedDraftStore.getState().consumeBlockedDraft(9)).toBeNull();
  });

  it("send 被 Hook 拦截且草稿带文件引用：登记的是原文，不含注入块", async () => {
    // 草稿挂一个工作空间文件引用（既有用例同款：kind=file → 注入层 fileRef）
    const { addPending } = useNewTaskStore.getState();
    addPending({ label: "a.md", ref: "docs/a.md", kind: "file" });
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "chat:send") {
        return Promise.reject(
          new Error(
            "Error invoking remote method 'chat:send': Error: HOOK_PROMPT_BLOCKED: 提示须写明验收标准",
          ),
        );
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    // 发出去的是带注入块的版本
    const sent = invokeMock.mock.calls.find(
      (c) => c[0] === "chat:send",
    )?.[1] as {
      content: string;
    };
    expect(sent.content).not.toBe("帮我写周报");
    expect(sent.content).toContain("docs/a.md");
    // 登记回填的是原文
    expect(useBlockedDraftStore.getState().consumeBlockedDraft(9)).toBe(
      "帮我写周报",
    );
  });

  it("send 其它早期失败：不登记待回填草稿（消息可能已落库，回填即重复）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "chat:send") {
        return Promise.reject(new Error("network"));
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(useBlockedDraftStore.getState().drafts).toEqual({});
  });

  it("chat:send 挂起（流式生成中）不阻塞导航——跳转不等流结束", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "chat:send") {
        // chat:send IPC 契约：整个流式生成完成才 resolve——用永不 resolve
        // 的 promise 模拟流进行中，dispatch 不得被它挡住
        return new Promise(() => {});
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    expect(navigate).toHaveBeenCalledWith("/module/ai?session=9", {
      replace: true,
    });
    expect(useNewTaskStore.getState().content).toBe("");
  });

  it("pending 引用注入：file 走引用式（不读全文），localFile 走 readExternalFile，skill 走 readSkill", async () => {
    const { addPending } = useNewTaskStore.getState();
    addPending({ label: "a.md", ref: "docs/a.md", kind: "file" });
    addPending({ label: "b.md", ref: "/tmp/b.md", kind: "localFile" });
    addPending({ label: "s1", ref: "s1", kind: "skill" });
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "file:readExternalFile") {
        return Promise.resolve({ kind: "text", content: "B", size: 1 });
      }
      if (channel === "skill:readSkill") {
        return Promise.resolve({ content: "C" });
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    // 引用式（引用式批 2026-10-21）：工作空间引用不再读全文（无
    // readWorkspaceFile 调用），AI 处理时 read 自读
    expect(
      invokeMock.mock.calls.some((c) => c[0] === "file:readWorkspaceFile"),
    ).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith(
      "file:readExternalFile",
      "/tmp/b.md",
    );
    expect(invokeMock).toHaveBeenCalledWith("skill:readSkill", { name: "s1" });
    const sendCall = invokeMock.mock.calls.find((c) => c[0] === "chat:send");
    expect(sendCall![1]).toMatchObject({ sessionId: 9 });
    // 注入格式与 ChatView 渲染层（ChatPane/ProjectChatBar）逐字节同口径
    const content = (sendCall![1] as { content: string }).content;
    expect(content).toContain(
      "[引用文件 docs/a.md]（请用 read 工具读取该文件后处理）",
    );
    expect(content).toContain("[引用文件 /tmp/b.md]\nB");
    expect(content).toContain("[引用技能 s1]\nC");
    expect(content.endsWith("\n\n帮我写周报")).toBe(true);
  });

  it("localFile 图片引用分流多模态附件（不读内容、不进文本、images 透传）", async () => {
    useNewTaskStore.getState().addPending({
      label: "shot.png",
      ref: "/tmp/shot.png",
      kind: "localFile",
    });
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    const sendCall = invokeMock.mock.calls.find((c) => c[0] === "chat:send");
    // 图片不读进文本（无占位标记），以 images 数组随消息直发
    expect((sendCall![1] as { content: string }).content).not.toContain(
      "[图片",
    );
    expect(
      (sendCall![1] as { images?: Array<{ absPath: string }> }).images,
    ).toEqual([{ absPath: "/tmp/shot.png" }]);
    expect(invokeMock).not.toHaveBeenCalledWith(
      "file:readExternalFile",
      "/tmp/shot.png",
    );
  });
});

describe("mapDispatchError", () => {
  it("敏感词/无空间映射 newTask 文案，其余走 mapIpcError 透传", () => {
    expect(mapDispatchError(new Error("no-workspace"))).toBe(
      "mapped:newTask:context.noWorkspace",
    );
    expect(mapDispatchError(new Error("sensitive:赌球"))).toBe(
      "mapped:newTask:sensitiveHit",
    );
    expect(mapDispatchError(new Error("network"))).toBe("network");
  });
});
