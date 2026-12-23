// @vitest-environment jsdom
/**
 * GraphAiPanel 单测（Fix 5）：模型目录未加载完成时 hasModel 必须为
 * false（禁发——空目录注入会瓦解 modelId 幻觉防御）；目录就绪且空间
 * 有默认模型时放行。ChatPane 以捕获桩替代。
 * 另：面板会话固定 ask 模式；回执卡片的重做入口与「已重做」标记。
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessagePage } from "@/domains/ai/api/session.api";

afterEach(cleanup);

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: (channel: string, ...args: unknown[]) => invokeMock(channel, ...args),
  on: () => () => {},
  send: () => {},
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("react-router-dom", () => ({
  useNavigate: () => () => {},
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
// ChatApi → host-route 依赖：面板内重做走本地 invoke（与 chat-route 测试
// 同款替身）；远程主机下会话查询经 requestRemote（各用例自设）
const serverMock = vi.hoisted(() => ({
  sessionRegenerate: vi.fn(),
  requestRemote: vi.fn(),
}));
vi.mock("@/domains/ai/server/api/server.api", () => ({
  default: {
    sessionRegenerate: serverMock.sessionRegenerate,
    sessionGet: (id: number, connId: string) =>
      serverMock.requestRemote("server:sessionGet", { id }, connId),
  },
  requestRemote: serverMock.requestRemote,
  LOCAL_CONNECTION_ID: "local",
  newConnectionId: vi.fn(() => "conn-x"),
  on: () => () => {},
  onRemoteChunk: () => () => {},
  onRemoteEvent: () => () => {},
}));

// 回执卡片以捕获桩替代：这里只验面板下发给卡片的属性（卡片自己的行为
// 见 graph-edit-card.test.tsx）
const cardProps = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));
vi.mock("@/domains/ai/orchestration/components/GraphEditCard", () => ({
  default: (props: Record<string, unknown>) => {
    cardProps.current = props;
    return null;
  },
}));

interface CapturedPaneProps {
  hasModel?: boolean;
  session?: { id?: number; currentModelId?: number; mode?: string };
  onPickModel?: (modelId: number) => void;
  sessionResolver?: () => Promise<unknown>;
  renderMessageExtra?: (
    message: unknown,
  ) => ReactElement<Record<string, unknown>> | null;
}
const paneProps = vi.hoisted(() => ({
  current: null as CapturedPaneProps | null,
}));
vi.mock("@/domains/ai/chat/components/ChatPane", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: CapturedPaneProps) => {
      paneProps.current = props;
      return createElement("div", { "data-testid": "chat-pane" });
    },
  };
});

import GraphAiPanel from "@/domains/ai/orchestration/components/GraphAiPanel";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { useChatStore } from "@/domains/ai/chat/store/chat.store";
import {
  EMPTY_REPLY_MEMO,
  readReplyMemo,
  replyMemoKey,
  retriedTurnsKey,
  writeReplyMemo,
  type GraphAiReplyMemo,
} from "@/domains/ai/orchestration/lib/graph-ai-receipts";

const BOUND_SESSION = {
  id: 9,
  workspaceId: 7,
  title: "我的图",
  mode: "agent",
  createdAt: "",
  updatedAt: "",
};

const saved = () => Promise.resolve({ kind: "saved" as const });
const onApplyOps = vi.fn(saved);
const baseProps = {
  graphId: 1,
  graphName: "我的图",
  description: "",
  graphJson: "{}",
  aiSessionId: undefined as number | undefined,
  onBindingChange: () => {},
  onApplyOps,
  onApplyFull: () => saved(),
  onUndo: () => saved(),
  onCollapse: () => {},
  askMigratedRef: undefined as { current: number | null } | undefined,
};

/** 一轮问答的消息缓存（首页 = 最新一页） */
function messagesPage(ids: Array<"user" | "assistant">): MessagePage {
  return {
    items: ids.map((role, index) => ({
      id: index + 1,
      sessionId: BOUND_SESSION.id,
      role,
      blocks: JSON.stringify([{ type: "text", text: `消息 ${index + 1}` }]),
      createdAt: "2026-12-23T10:00:00.000Z",
    })),
    hasMore: false,
    nextBeforeId: null,
  };
}

/** 面板用得到的查询缓存：预置一轮问答的消息缓存（首页 = 最新一页） */
function panelClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData<InfiniteData<MessagePage>>(
    ["messages", BOUND_SESSION.id],
    {
      pages: [messagesPage(["user", "assistant"])],
      pageParams: [undefined],
    },
  );
  return client;
}

function renderPanel(
  overrides: Partial<typeof baseProps> = {},
  client: QueryClient = panelClient(),
) {
  const rendered = render(
    <QueryClientProvider client={client}>
      <GraphAiPanel {...baseProps} {...overrides} />
    </QueryClientProvider>,
  );
  return { ...rendered, client };
}

/** 把面板给某条回复的回执卡片挂出来（ChatPane 是桩，卡片插槽由测试自己
 *  渲染），取它当前收到的属性 */
function mountCard(client: QueryClient, message: { id: number; role: string }) {
  const element = paneProps.current!.renderMessageExtra!(message);
  const view = render(
    <QueryClientProvider client={client}>{element}</QueryClientProvider>,
  );
  return { props: () => cardProps.current as Record<string, unknown>, view };
}

/** 把缓存里那一轮问答的提问换成指定原文 */
function seedAskedTurn(client: QueryClient, prompt: string): void {
  const page = messagesPage(["user", "assistant"]);
  page.items[0] = {
    ...page.items[0],
    blocks: JSON.stringify([{ type: "text", text: prompt }]),
  };
  client.setQueryData<InfiniteData<MessagePage>>(
    ["messages", BOUND_SESSION.id],
    { pages: [page], pageParams: [undefined] },
  );
}

/** 已绑定的 ask 会话（其余通道给空成功） */
function stubBoundSession(
  overrides: Record<string, (args: unknown[]) => unknown> = {},
): void {
  invokeMock.mockImplementation((channel: string, ...args: unknown[]) => {
    const custom = overrides[channel];
    if (custom) return custom(args);
    return channel === "session:getById"
      ? Promise.resolve({ ...BOUND_SESSION, mode: "ask" })
      : Promise.resolve(undefined);
  });
}

const cardFor = (id: number) =>
  paneProps.current!.renderMessageExtra!({ id, role: "assistant" })!;

describe("GraphAiPanel 模型目录门控", () => {
  beforeEach(() => {
    paneProps.current = null;
  });

  it("目录加载中 hasModel=false（禁发）；就绪且有默认模型后放行", async () => {
    let resolveModels: (v: unknown) => void = () => {};
    let resolveWorkspaces: (v: unknown) => void = () => {};
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "model:listAll") {
        return new Promise((resolve) => {
          resolveModels = resolve;
        });
      }
      if (channel === "workspace:list") {
        return new Promise((resolve) => {
          resolveWorkspaces = resolve;
        });
      }
      return Promise.resolve(undefined);
    });
    renderPanel();
    await waitFor(() => expect(paneProps.current).toBeTruthy());
    // 空间先就绪（有默认模型 3）：等重渲染落地后必须仍禁发——否则注入
    // 空目录（目录在飞），瓦解 modelId 幻觉防御
    const beforeResolve = paneProps.current;
    resolveWorkspaces([{ id: 7, defaultModelId: 3 }]);
    await waitFor(() => expect(paneProps.current).not.toBe(beforeResolve));
    expect(paneProps.current!.hasModel).toBe(false);
    // 目录就绪：放行
    resolveModels([{ id: 3, modelId: "gpt-4o", name: "GPT-4o" }]);
    await waitFor(() => expect(paneProps.current!.hasModel).toBe(true));
  });

  it("目录加载失败 hasModel=false（不以空目录放行）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "model:listAll") return Promise.reject(new Error("IPC"));
      if (channel === "workspace:list") {
        return Promise.resolve([{ id: 7, defaultModelId: 3 }]);
      }
      return Promise.resolve(undefined);
    });
    renderPanel();
    await waitFor(() => expect(paneProps.current).toBeTruthy());
    await waitFor(() => expect(paneProps.current!.hasModel).toBe(false));
  });

  it("无默认模型时可选草稿模型并发送首条：选后放行，建会话后先 setModel", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "model:listAll") {
        return Promise.resolve([{ id: 3, modelId: "gpt-4o", name: "GPT-4o" }]);
      }
      if (channel === "workspace:list") {
        return Promise.resolve([{ id: 7 }]);
      }
      if (channel === "session:create") return Promise.resolve({ id: 5 });
      return Promise.resolve(undefined);
    });
    renderPanel();
    await waitFor(() => expect(paneProps.current?.onPickModel).toBeTruthy());
    expect(paneProps.current!.hasModel).toBe(false);
    act(() => paneProps.current!.onPickModel!(3));
    expect(paneProps.current!.hasModel).toBe(true);
    expect(paneProps.current!.session?.currentModelId).toBe(3);
    await act(async () => {
      await paneProps.current!.sessionResolver!();
    });
    expect(invokeMock).toHaveBeenCalledWith("session:setModel", 5, 3);
    const createIndex = invokeMock.mock.calls.findIndex(
      (c) => c[0] === "session:create",
    );
    const setModelIndex = invokeMock.mock.calls.findIndex(
      (c) => c[0] === "session:setModel",
    );
    expect(createIndex).toBeGreaterThanOrEqual(0);
    expect(setModelIndex).toBeGreaterThan(createIndex);
  });
});

describe("GraphAiPanel 会话模式与重做", () => {
  beforeEach(() => {
    paneProps.current = null;
    // 各用例自设 invoke 替身；清掉上一条用例的调用记录
    invokeMock.mockReset();
  });

  it("占位会话是 ask 模式（零工具零技能——改图只走回复里的变更单）", async () => {
    invokeMock.mockImplementation((channel: string) =>
      channel === "model:listAll"
        ? Promise.resolve([{ id: 3, modelId: "gpt-4o", name: "GPT-4o" }])
        : Promise.resolve([{ id: 7, defaultModelId: 3 }]),
    );
    renderPanel();
    await waitFor(() => expect(paneProps.current).toBeTruthy());
    expect(paneProps.current!.session?.mode).toBe("ask");
  });

  it("已绑定的会话还是 agent 模式（旧版建的）：面板加载后切成 ask", async () => {
    let mode = "agent";
    stubBoundSession({
      "session:getById": () => Promise.resolve({ ...BOUND_SESSION, mode }),
      "session:setMode": () => {
        mode = "ask";
        return Promise.resolve(undefined);
      },
    });
    renderPanel({ aiSessionId: 9 });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("session:setMode", 9, "ask"),
    );
    // 切换后重取：ChatPane 换成 ask 模式的会话记录
    await waitFor(() => expect(paneProps.current?.session?.mode).toBe("ask"));
  });

  it("已是 ask 模式的绑定会话不再设模式", async () => {
    stubBoundSession();
    renderPanel({ aiSessionId: 9 });
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    expect(invokeMock.mock.calls.some((c) => c[0] === "session:setMode")).toBe(
      false,
    );
  });

  it("用户在面板里把会话切到别的模式：本次打开期间尊重这个选择，不悄悄切回", async () => {
    let mode = "agent";
    const setModeCalls = () =>
      invokeMock.mock.calls.filter((c) => c[0] === "session:setMode").length;
    stubBoundSession({
      "session:getById": () => Promise.resolve({ ...BOUND_SESSION, mode }),
      "session:setMode": () => {
        mode = "ask";
        return Promise.resolve(undefined);
      },
    });
    const { client } = renderPanel({ aiSessionId: 9 });
    await waitFor(() => expect(paneProps.current?.session?.mode).toBe("ask"));
    expect(setModeCalls()).toBe(1);

    // 用户经输入区「+」菜单把会话切成 agent（PlusMenu 自己会失效会话查询）
    mode = "agent";
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["sessions"] });
    });
    await waitFor(() => expect(paneProps.current?.session?.mode).toBe("agent"));
    expect(setModeCalls()).toBe(1);
  });

  it("面板重挂载（画布 ⇄ JSON）后仍尊重用户切走的模式：迁移记录由编辑器视图持有", async () => {
    let mode = "agent";
    const setModeCalls = () =>
      invokeMock.mock.calls.filter((c) => c[0] === "session:setMode").length;
    stubBoundSession({
      "session:getById": () => Promise.resolve({ ...BOUND_SESSION, mode }),
      "session:setMode": () => {
        mode = "ask";
        return Promise.resolve(undefined);
      },
    });
    const askMigratedRef = { current: null as number | null };
    const client = panelClient();
    const first = renderPanel({ aiSessionId: 9, askMigratedRef }, client);
    await waitFor(() => expect(paneProps.current?.session?.mode).toBe("ask"));
    expect(setModeCalls()).toBe(1);

    // 用户把会话切成 agent，随后切到 JSON 再切回（面板卸载重挂）
    mode = "agent";
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["sessions"] });
    });
    await waitFor(() => expect(paneProps.current?.session?.mode).toBe("agent"));
    first.unmount();
    renderPanel({ aiSessionId: 9, askMigratedRef }, client);
    await waitFor(() => expect(paneProps.current?.session?.mode).toBe("agent"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(setModeCalls()).toBe(1);
  });
  it("回执卡片：应用入口原样下发，新回合不标已重做；用户消息不出卡片", async () => {
    stubBoundSession();
    renderPanel({ aiSessionId: 9 });
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    const card = cardFor(2);
    expect(card.props.onApplyOps).toBe(onApplyOps);
    expect(card.props.retried).toBe(false);
    expect(
      paneProps.current!.renderMessageExtra!({ id: 1, role: "user" }),
    ).toBeNull();
  });

  it("重做中面板出说明条；重做后的新回复在卡片上标为已重做", async () => {
    let finishTurn: () => void = () => {};
    stubBoundSession({
      "chat:regenerate": () =>
        new Promise<void>((resolve) => {
          finishTurn = resolve;
        }),
    });
    const { client } = renderPanel({ aiSessionId: 9 });
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    expect(screen.queryByTestId("graph-ai-retrying")).toBeNull();

    const card = cardFor(2);
    let outcome: string | null = null;
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = card.props
        .onRetry("请重新输出完整的变更单", { manual: false })
        .then((value: string) => {
          outcome = value;
        });
    });
    // 重做那一轮从库里的消息重建上下文——每轮的编排指令与图快照不落库，
    // 必须随提示一起带上，否则模型没有规则也没有图可改
    const sentContext = invokeMock.mock.calls.find(
      (c) => c[0] === "chat:regenerate",
    )![3] as string;
    expect(sentContext).toContain("chat:orchestration.editor.ai.instruction");
    expect(sentContext).toContain("chat:orchestration.editor.ai.prefixFull");
    expect(sentContext.endsWith("请重新输出完整的变更单")).toBe(true);
    expect(screen.getByTestId("graph-ai-retrying").textContent).toContain(
      "chat:orchestration.editor.ai.retrying",
    );

    await act(async () => {
      finishTurn();
      await pending;
    });
    expect(outcome).toBe("started");
    expect(screen.queryByTestId("graph-ai-retrying")).toBeNull();

    // 重做后的新回复（id 3，同一回合）：卡片标为已重做——不再自动发起
    const secondTurn = messagesPage(["user", "assistant"]);
    secondTurn.items[1].id = 3;
    client.setQueryData<InfiniteData<MessagePage>>(
      ["messages", BOUND_SESSION.id],
      { pages: [secondTurn], pageParams: [undefined] },
    );
    expect(cardFor(3).props.retried).toBe(true);
  });
});

describe("GraphAiPanel 回执卡片接线", () => {
  const QUICK_PROMPT = "chat:orchestration.editor.ai.quickExplainPrompt";

  beforeEach(() => {
    paneProps.current = null;
    cardProps.current = null;
    invokeMock.mockReset();
    serverMock.requestRemote.mockReset();
    // 流式态在全局 store 里：前面用例发起的重做留下的「正在回复」会让
    // 重做被拒
    useChatStore.setState({ isStreaming: {} });
  });

  afterEach(() => {
    useHostStore.getState().switchHost({ kind: "local" });
  });

  it("编辑器给的「新建图」与「本轮会话起点」原样下发给卡片", async () => {
    stubBoundSession();
    renderPanel({
      aiSessionId: 9,
      isNew: true,
      autoApplyAfter: 1734600000000,
    });
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    const element = paneProps.current!.renderMessageExtra!({
      id: 2,
      role: "assistant",
    })!;
    expect(element.props.isNew).toBe(true);
    expect(element.props.autoApplyAfter).toBe(1734600000000);
  });

  it("处理记忆记在查询缓存上：卡片之外写入后挂载中的卡片跟着更新，卡片的写入落回缓存", async () => {
    stubBoundSession();
    const { client } = renderPanel({ aiSessionId: 9 });
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    const card = mountCard(client, { id: 2, role: "assistant" });
    expect(card.props().memo).toEqual(EMPTY_REPLY_MEMO);
    // 应用在途时卡片被卸载：旧实例把结果写进处理记忆
    const attempt = { kind: "currentUnparseable" };
    act(() => {
      writeReplyMemo(client, 2, { started: true, attempt });
    });
    await waitFor(() =>
      expect(card.props().memo).toEqual({
        ...EMPTY_REPLY_MEMO,
        started: true,
        attempt,
      }),
    );
    // 卡片自己的写入（撤销结果）落到缓存：重挂载后据此续上回执
    act(() => {
      const onMemoChange = card.props().onMemoChange as (
        patch: Partial<GraphAiReplyMemo>,
      ) => void;
      onMemoChange({ undone: { kind: "saved" } });
    });
    expect(readReplyMemo(client, 2).undone).toEqual({ kind: "saved" });
  });

  it("自动重做在飞时面板重挂载：这一回合的新回复仍标为已重做，不会被第二次自动重做", async () => {
    let finishTurn: () => void = () => {};
    stubBoundSession({
      "chat:regenerate": () =>
        new Promise<void>((resolve) => {
          finishTurn = resolve;
        }),
    });
    const first = renderPanel({ aiSessionId: 9 });
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    const card = mountCard(first.client, { id: 2, role: "assistant" });
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      const onRetry = card.props().onRetry as (
        hint: string,
        opts: { manual: boolean },
      ) => Promise<unknown>;
      pending = onRetry("请重新输出完整的变更单", { manual: false });
    });
    // 整轮还没结束：面板卸载（画布 ⇄ JSON）再挂回来，重做出来的新回复到了
    card.view.unmount();
    first.unmount();
    const secondTurn = messagesPage(["user", "assistant"]);
    secondTurn.items[1].id = 3;
    first.client.setQueryData<InfiniteData<MessagePage>>(
      ["messages", BOUND_SESSION.id],
      { pages: [secondTurn], pageParams: [undefined] },
    );
    renderPanel({ aiSessionId: 9 }, first.client);
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    expect(cardFor(3).props.retried).toBe(true);

    await act(async () => {
      finishTurn();
      await pending;
    });
  });
  it("重做发起成功记在面板之外：面板重挂载后同一回合的新回复仍标为已重做（新建图首次保存、graphId 变了也一样）", async () => {
    stubBoundSession({ "chat:regenerate": () => Promise.resolve() });
    const first = renderPanel({ aiSessionId: 9, isNew: true, graphId: 0 });
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    const card = mountCard(first.client, { id: 2, role: "assistant" });
    let outcome: unknown = null;
    await act(async () => {
      const onRetry = card.props().onRetry as (
        hint: string,
        opts: { manual: boolean },
      ) => Promise<unknown>;
      outcome = await onRetry("请重新输出完整的变更单", { manual: false });
    });
    expect(outcome).toBe("started");
    card.view.unmount();
    first.unmount();

    // 重做后的新回复（id 3，同一回合）；面板重挂载（画布 ↔ JSON 模式切换）
    const secondTurn = messagesPage(["user", "assistant"]);
    secondTurn.items[1].id = 3;
    first.client.setQueryData<InfiniteData<MessagePage>>(
      ["messages", BOUND_SESSION.id],
      { pages: [secondTurn], pageParams: [undefined] },
    );
    renderPanel({ aiSessionId: 9, graphId: 42 }, first.client);
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    expect(
      mountCard(first.client, { id: 3, role: "assistant" }).props().retried,
    ).toBe(true);
  });

  it("新建图首次保存后 graphId 变了（0 换成新 id）：同一条回复的处理记忆仍接得上", async () => {
    stubBoundSession();
    const client = panelClient();
    const first = renderPanel(
      { aiSessionId: 9, isNew: true, graphId: 0 },
      client,
    );
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    const card = mountCard(client, { id: 2, role: "assistant" });
    act(() => {
      const onMemoChange = card.props().onMemoChange as (
        patch: Partial<GraphAiReplyMemo>,
      ) => void;
      onMemoChange({ started: true });
    });
    card.view.unmount();
    first.unmount();

    // 首次保存后路由换成 graphs/:id（replace）：编辑器视图实例不重挂、
    // 「本轮会话起点」不变，这条回复仍算本轮新生成——处理记忆要是跟着
    // graphId 换了键，重挂载后同一条回复会被再应用、再保存一次
    renderPanel({ aiSessionId: 9, graphId: 42 }, client);
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    const remounted = mountCard(client, { id: 2, role: "assistant" });
    expect(remounted.props().memo.started).toBe(true);
  });
  it("内置只读指令（解释当前图 / 优化建议）原样发出的回合：回复不出回执卡片", async () => {
    stubBoundSession();
    const client = panelClient();
    seedAskedTurn(client, QUICK_PROMPT);
    renderPanel({ aiSessionId: 9 }, client);
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    expect(
      paneProps.current!.renderMessageExtra!({ id: 2, role: "assistant" }),
    ).toBeNull();
  });

  it("指令被用户改写过的回合：照常出卡片", async () => {
    stubBoundSession();
    const client = panelClient();
    seedAskedTurn(client, QUICK_PROMPT + " 顺便加一个代码节点");
    renderPanel({ aiSessionId: 9 }, client);
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    expect(
      paneProps.current!.renderMessageExtra!({ id: 2, role: "assistant" }),
    ).not.toBeNull();
  });

  it("远程主机：不出回执卡片，也不迁移会话模式", async () => {
    useHostStore.getState().switchHost({ kind: "remote", connId: "c1" });
    serverMock.requestRemote.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === "server:sessionGet"
          ? { session: { ...BOUND_SESSION } }
          : [],
      ),
    );
    renderPanel({ aiSessionId: 9 });
    await waitFor(() => expect(paneProps.current?.session?.mode).toBe("agent"));
    expect(
      paneProps.current!.renderMessageExtra!({ id: 2, role: "assistant" }),
    ).toBeNull();
    expect(
      serverMock.requestRemote.mock.calls.some((call) =>
        /setMode/i.test(String(call[0])),
      ),
    ).toBe(false);
  });

  it("处理记忆与回合记账不设回收期：面板卸载再久，重挂载也不会把同一条回复再应用一次", async () => {
    stubBoundSession({ "chat:regenerate": () => Promise.resolve() });
    const { client } = renderPanel({ aiSessionId: 9 });
    await waitFor(() => expect(paneProps.current?.session?.id).toBe(9));
    const card = mountCard(client, { id: 2, role: "assistant" });
    act(() => {
      writeReplyMemo(client, 2, { started: true });
    });
    await act(async () => {
      const onRetry = card.props().onRetry as (
        hint: string,
        opts: { manual: boolean },
      ) => Promise<unknown>;
      await onRetry("请重新输出完整的变更单", { manual: false });
    });
    // 缓存里没人订阅的条目缺省闲置 5 分钟回收；面板在 JSON 模式下是整体
    // 卸载的——回收掉的话，切回画布后回复仍算「本轮新生成」，会被再应用
    const cache = client.getQueryCache();
    expect(cache.find({ queryKey: replyMemoKey(2) })?.gcTime).toBe(Infinity);
    expect(cache.find({ queryKey: retriedTurnsKey() })?.gcTime).toBe(Infinity);
  });
});
