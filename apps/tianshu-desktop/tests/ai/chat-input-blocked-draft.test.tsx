// @vitest-environment jsdom
/**
 * ChatInput 被拦截草稿回填（挂账清偿批 3；台账 P3-171 (17)）：
 * - 拦截先于挂载（跳转落点的输入框挂载时草稿已在表里）→ 挂载即回填并清表
 * - 拦截晚于挂载（hook 评估可至 60s）→ 运行期登记即回填
 * - 按会话 id 隔离：登记给别的会话的草稿不落本输入框、留在表里
 * - 输入框已有内容 → 换行追加不覆盖
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrictMode, type ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// localStorage stub：keybindings store 模块加载即读取，Node 环境原生全局
// 会打 ExperimentalWarning，先行替换为内存 stub 消除噪音
vi.hoisted(() => {
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
      removeItem: (key: string) => memory.delete(key),
      clear: () => memory.clear(),
    },
    configurable: true,
    writable: true,
  });
});

vi.mock("@/i18n", () => ({
  default: { t: (key: string) => key },
}));
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

vi.mock("sonner", () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));

vi.mock("../../src-react/domains/ai/api/assistant.api", () => ({
  default: { list: () => Promise.resolve([]) },
}));
vi.mock("../../src-react/domains/ai/skills/api/skill.api", () => ({
  default: {
    list: () => Promise.resolve([]),
    readSkill: () => Promise.resolve({ content: "" }),
    setEnabled: () => Promise.resolve(undefined),
  },
}));

// 重依赖子组件 stub（与本链路无关；chat-input-file-window-props 同款）
vi.mock("../../src-react/domains/ai/chat/components/PlusMenu", () => ({
  default: () => null,
}));
vi.mock("../../src-react/domains/ai/chat/components/ModelPicker", () => ({
  default: () => null,
}));
vi.mock(
  "../../src-react/domains/ai/chat/components/context-usage-button",
  () => ({
    default: () => null,
  }),
);
vi.mock("../../src-react/domains/ai/chat/components/PermissionCapsule", () => ({
  default: () => null,
}));

import ChatInput from "../../src-react/domains/ai/chat/components/ChatInput";
import { useBlockedDraftStore } from "../../src-react/domains/ai/chat/store/blocked-draft.store";

/** 渲染真实 ChatInput（会话 id 缺省 1） */
function renderInput(
  props: Partial<ComponentProps<typeof ChatInput>> = {},
): HTMLTextAreaElement {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ChatInput
        hasModel
        sending={false}
        sessionId={1}
        accessMode="default"
        currentMode="agent"
        workspaceId={null}
        onOpenMcp={() => undefined}
        onRunCommand={() => undefined}
        onSend={() => Promise.resolve()}
        onStop={() => undefined}
        {...props}
      />
    </QueryClientProvider>,
  );
  return screen.getByRole("textbox") as HTMLTextAreaElement;
}

beforeEach(() => {
  useBlockedDraftStore.setState({ drafts: {} });
});
afterEach(cleanup);

describe("ChatInput 被拦截草稿回填", () => {
  it("拦截先于挂载：草稿已在表里 → 挂载即回填并清表", async () => {
    useBlockedDraftStore.getState().setBlockedDraft(1, "被拦截的原文");
    const textarea = renderInput();
    await waitFor(() => expect(textarea.value).toBe("被拦截的原文"));
    expect(useBlockedDraftStore.getState().drafts).toEqual({});
    expect(document.activeElement).toBe(textarea);
  });

  it("拦截晚于挂载：运行期登记即回填", async () => {
    const textarea = renderInput();
    expect(textarea.value).toBe("");
    act(() => {
      useBlockedDraftStore.getState().setBlockedDraft(1, "晚到的原文");
    });
    await waitFor(() => expect(textarea.value).toBe("晚到的原文"));
    expect(useBlockedDraftStore.getState().drafts).toEqual({});
  });

  it("按会话隔离：登记给别的会话的草稿不落本输入框、留在表里", () => {
    const textarea = renderInput();
    act(() => {
      useBlockedDraftStore.getState().setBlockedDraft(2, "别的会话的原文");
    });
    expect(textarea.value).toBe("");
    expect(useBlockedDraftStore.getState().drafts).toEqual({
      2: "别的会话的原文",
    });
  });

  it("输入框已有内容：换行追加不覆盖", async () => {
    const textarea = renderInput();
    fireEvent.change(textarea, { target: { value: "已经输入的" } });
    act(() => {
      useBlockedDraftStore.getState().setBlockedDraft(1, "补回的原文");
    });
    await waitFor(() => expect(textarea.value).toBe("已经输入的\n补回的原文"));
  });

  it("StrictMode 下 effect 双跑：回填恰一次、不重复追加", async () => {
    useBlockedDraftStore.getState().setBlockedDraft(1, "被拦截的原文");
    render(
      <StrictMode>
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <ChatInput
            hasModel
            sending={false}
            sessionId={1}
            accessMode="default"
            currentMode="agent"
            workspaceId={null}
            onOpenMcp={() => undefined}
            onRunCommand={() => undefined}
            onSend={() => Promise.resolve()}
            onStop={() => undefined}
          />
        </QueryClientProvider>
      </StrictMode>,
    );
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    await waitFor(() => expect(textarea.value).toBe("被拦截的原文"));
    expect(useBlockedDraftStore.getState().drafts).toEqual({});
  });
});
