// @vitest-environment jsdom
/**
 * 过界 chunk（round-end）的渲染层消费（会话压缩战线清欠批 4，ST6–ST7）：
 * 一次发送里的一轮到头、后面还有轮次时，主进程发**非终态**的 round-end
 * （reason：compaction = 发送前自动压缩的摘要轮结算完 / continuation = Stop
 * 续跑的非末轮返回）——渲染层只定稿当前气泡、不结束发送态；真终态
 * （finish / error）才收尾。
 * - continuation：旧气泡定稿、新气泡从空开始、仍在流式态、重取消息（这一轮的
 *   assistant 行已落库）；不重拉可恢复轮标记（那是收尾动作）
 * - 缓冲不串：上一轮尾部不足 30ms 的残留（文本 / 思考 / 成员）不进下一个气泡
 * - compaction：本端有在途乐观用户消息时只标脏不重取（用户消息要等压缩之后
 *   才落库，重取会把它抹掉）；没有时照旧重取（外部流）
 * - 发送进行中的 notice 同款；收尾后的 notice 照旧重取
 * - 登记的清除：收尾（finish / error）与发送失败；插入助手自己登记——且只
 *   在实际插入时登记（发送那一刻没有消息缓存就没有乐观行可保护，不登记）
 * 装配同 tests/ai/chat-send-optimistic.test.tsx（IPC mock 捕获 chat:stream 监听、
 * 同款 useInfiniteQuery 观察者观察缓存）；时间用假时钟钉在同一毫秒——只假
 * Date，计时器保持真实（waitFor 要用）：过界之后下一轮的首个增量必须立即吐，
 * 不许靠推时间绕开 StreamBuffer 的 30ms 冲刷窗
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
} from "@tanstack/react-query";

// t 引用稳定（同 chat-external-stream.test.tsx）：订阅 effect 以 t 为依赖，
// 每渲染新引用会致 effect 重跑，cleanup 的 finishStream 抹掉待断言的流态
const stableT = (key: string) => key;
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: stableT,
      i18n: { language: "zh-CN" },
    }),
  };
});

const toastMock = vi.hoisted(() => ({
  info: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));

// IPC mock：invoke 按通道分发（chat:send 缺省挂起——整次发送进行中）；
// on 捕获 chat:stream:{sessionId} 监听以便测试驱动主进程 chunk
const invokeMock = vi.hoisted(() => vi.fn());
const streamEmit = vi.hoisted(() => {
  const listeners = new Map<number, (chunk: unknown) => void>();
  return { listeners };
});
vi.mock("@/lib/ipc", () => ({
  invoke: (channel: string, ...args: unknown[]) => invokeMock(channel, ...args),
  on: (channel: string, cb: (_e: unknown, chunk: unknown) => void) => {
    const m = /^chat:stream:(\d+)$/.exec(channel);
    if (m) {
      const sid = Number(m[1]);
      streamEmit.listeners.set(sid, (chunk) => cb(null, chunk));
    }
    return () => {
      if (m) streamEmit.listeners.delete(Number(m[1]));
    };
  },
  send: () => {},
}));

import { serializeBlocks } from "../../src-react/domains/ai/chat/model/blocks";
import type {
  MessagePage,
  MessageRecord,
} from "../../src-react/domains/ai/api/session.api";
import { SessionApi } from "../../src-react/domains/ai/api/session.api";
import { useChatSend } from "../../src-react/domains/ai/chat/hooks/use-chat-send";
import { useChatStore } from "../../src-react/domains/ai/chat/store/chat.store";
import {
  appendOptimisticMessage,
  buildOptimisticUserMessage,
  clearPendingOptimistic,
  hasPendingOptimistic,
} from "../../src-react/domains/ai/chat/lib/optimistic-user-message";

const SESSION_ID = 7;
const MESSAGES_KEY = ["messages", SESSION_ID];
/** 假时钟起点（只假 Date）：StreamBuffer.push 缺省读 Date.now() */
const BASE_TIME = Date.UTC(2026, 11, 31);

function row(
  id: number,
  role: "user" | "assistant",
  text: string,
): MessageRecord {
  return {
    id,
    sessionId: SESSION_ID,
    role,
    blocks: serializeBlocks([{ type: "text", text }]),
    createdAt: "2026-10-16T10:00:00.000Z",
  };
}

/** 压缩过界前：用户消息尚未落库（发送前自动压缩在前、persistSendTurn 在后） */
const beforeUserPersist = () => [
  row(11, "user", "第一问"),
  row(12, "assistant", "第一答"),
];
/** 用户消息落库后 */
const afterUserPersist = () => [
  ...beforeUserPersist(),
  row(13, "user", "第二问"),
];

/** 服务端已落库的行（随发送进程推进） */
let persisted: MessageRecord[];

/** 同款消息查询的活跃观察者：乐观 setQueryData / invalidate 的可见性前提；
 *  查询走真实 SessionApi.listMessages——经 IPC mock 的 message:listBySession
 *  通道，才数得出重取次数 */
function MessagesObserver() {
  useInfiniteQuery({
    queryKey: MESSAGES_KEY,
    queryFn: ({ pageParam }) =>
      SessionApi.listMessages(SESSION_ID, pageParam as number | undefined),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last: MessagePage) =>
      last.hasMore && last.nextBeforeId !== null
        ? last.nextBeforeId
        : undefined,
  });
  return null;
}

/** 服务端应答（与 useChatSend 无关，仅驱动缓存生命周期） */
function invokeObserved(beforeId?: number) {
  return Promise.resolve({
    items: beforeId === undefined ? persisted : [],
    hasMore: false,
    nextBeforeId: null,
  } satisfies MessagePage);
}

/** 触发组件：暴露 send 调用面 */
let sendFn: ((content: string) => Promise<void>) | null = null;
function SendHarness() {
  const { send } = useChatSend(SESSION_ID);
  sendFn = send;
  return null;
}

/** 缺省 chat:send 挂起：整次发送进行中（真实链路至流末才 resolve） */
const sendInFlightForever = () => new Promise<void>(() => {});

/** observe 为假：发送那一刻没有消息缓存（新任务页发完即跳转、哨兵宿主换绑
 *  前后）——观察者由 mountObserverLater 稍后挂到同一个 client 上 */
function setup(
  sendBehavior: () => Promise<void> = sendInFlightForever,
  options: { observe?: boolean } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  invokeMock.mockImplementation((channel: string, ...args: unknown[]) => {
    if (channel === "message:listBySession") {
      return invokeObserved(
        (args[1] as { beforeId?: number } | undefined)?.beforeId,
      );
    }
    if (channel === "chat:send") return sendBehavior();
    if (channel === "chat:status") return Promise.resolve({ streaming: false });
    return Promise.resolve(undefined);
  });
  render(
    <QueryClientProvider client={client}>
      {options.observe === false ? null : <MessagesObserver />}
      <SendHarness />
    </QueryClientProvider>,
  );
  return client;
}

/** 消息观察者稍后挂载（同一 client）：会话页在发送之后才挂上 */
const mountObserverLater = (client: QueryClient) =>
  render(
    <QueryClientProvider client={client}>
      <MessagesObserver />
    </QueryClientProvider>,
  );

/** 主进程推 chunk */
const emit = (chunk: unknown) =>
  act(() => {
    streamEmit.listeners.get(SESSION_ID)?.(chunk);
  });

/** 缓存中的消息 id 序列（观察者页拍平） */
function cachedIds(client: QueryClient): number[] {
  const data = client.getQueryData(MESSAGES_KEY) as unknown as
    { pages: MessagePage[] } | undefined;
  return (data?.pages ?? []).flatMap((p) => p.items.map((m) => m.id));
}

const hasOptimistic = (client: QueryClient) =>
  cachedIds(client).some((id) => id < 0);

const callsTo = (channel: string) =>
  invokeMock.mock.calls.filter((c) => c[0] === channel).length;

const streaming = () =>
  useChatStore.getState().isStreaming[SESSION_ID] ?? false;
const live = () => useChatStore.getState().streams[SESSION_ID];

/** 等观察者首屏落定，再经 send() 发起一次发送（流式态 + 乐观消息在缓存） */
async function sendInFlight(client: QueryClient) {
  await waitFor(() => expect(cachedIds(client)).toEqual([11, 12]));
  act(() => {
    void sendFn?.("第二问").catch(() => {});
  });
  expect(hasOptimistic(client)).toBe(true);
}

const COMPACTION_FAILED_NOTICE = {
  type: "notice",
  code: "AUTO_COMPACT_FAILED",
  level: "error",
  reason: "modelError",
  detail: "boom",
};

beforeEach(() => {
  cleanup();
  useChatStore.getState().resetAll();
  streamEmit.listeners.clear();
  invokeMock.mockReset();
  toastMock.info.mockClear();
  toastMock.warning.mockClear();
  toastMock.error.mockClear();
  sendFn = null;
  persisted = beforeUserPersist();
  // 模块级登记不随 cleanup 复位：发送没有收尾的用例（流一直挂起）会把本会话
  // 的登记留给下一个用例——「没有在途乐观消息」的用例只在排第一时才过
  // （终审实跑 --sequence.shuffle --sequence.seed=7 下 1 条失败）。每个用例从
  // 无登记起步
  clearPendingOptimistic(SESSION_ID);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(BASE_TIME);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("过界 chunk（round-end）只定稿气泡、不结束发送态（ST6）", () => {
  it("round-end(compaction) 且没有在途乐观消息（外部流）：重取消息", async () => {
    const client = setup();
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12]));
    emit({ type: "text-delta", text: "摘要" });
    expect(live()?.text).toBe("摘要");

    emit({ type: "round-end", reason: "compaction" });

    await waitFor(() => expect(callsTo("message:listBySession")).toBe(2));
    expect(streaming()).toBe(true);
    expect(live()?.text).toBe("");
  });

  it("round-end(continuation)：仍在流式态、旧气泡定稿、新气泡从空开始、重取消息", async () => {
    const client = setup();
    await sendInFlight(client);
    emit({ type: "text-delta", text: "首轮" });
    emit({ type: "reasoning-delta", text: "思路" });
    emit({
      type: "tool-update",
      toolCallId: "tc1",
      toolName: "bash",
      state: "done",
    });
    expect(live()).toMatchObject({ text: "首轮", thinking: "思路" });
    expect(live()?.tools.order).toEqual(["tc1"]);
    // 首轮返回：用户消息与这一轮的 assistant 行已落库
    persisted = [...afterUserPersist(), row(14, "assistant", "首轮")];

    emit({ type: "round-end", reason: "continuation" });

    // 发送态保持：旧气泡（文本 / 思考 / 工具）定稿，新气泡从空开始
    expect(streaming()).toBe(true);
    expect(live()).toEqual({
      text: "",
      thinking: "",
      tools: { order: [], map: {} },
    });
    // 重取：落库行顶替旧气泡，乐观消息换成真值；可恢复轮标记不重拉（收尾动作）
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12, 13, 14]));
    expect(callsTo("chat:status")).toBe(1);

    // 下一轮首个增量与过界落在同一毫秒：立即吐（缓冲已重建，不落在 30ms 窗里）
    emit({ type: "text-delta", text: "答" });
    expect(live()).toEqual({
      text: "答",
      thinking: "",
      tools: { order: [], map: {} },
    });
    expect(streaming()).toBe(true);
  });

  it("过界重建缓冲：下一轮的首个文本 / 思考 / 成员增量立即吐，不等下一次 push", async () => {
    const client = setup();
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12]));
    // 首轮：首推即吐把 lastFlush 打到当前时刻，之后的增量留在缓冲里
    emit({ type: "text-delta", text: "首" });
    emit({ type: "text-delta", text: "尾" });
    emit({ type: "reasoning-delta", text: "思路首" });
    emit({ type: "reasoning-delta", text: "思路尾" });
    const memberText = (text: string) => ({
      type: "member-update",
      memberId: "m1",
      memberName: "甲",
      round: 1,
      phase: "text",
      text,
    });
    emit(memberText("成员首"));
    emit(memberText("成员尾"));
    expect(live()).toMatchObject({ text: "首", thinking: "思路首" });
    expect(live()?.members?.map["m1#1"]?.content).toBe("成员首");

    // 时间不动（同一毫秒）过界，紧接着就是下一轮的第一个增量
    emit({ type: "round-end", reason: "continuation" });
    emit({ type: "text-delta", text: "答" });
    emit({ type: "reasoning-delta", text: "新思路" });
    emit(memberText("成员新轮"));

    // 三组缓冲都重建：首个增量各自立即吐，且没有上一轮的残留
    expect(live()).toMatchObject({ text: "答", thinking: "新思路" });
    expect(live()?.members?.map["m1#1"]?.content).toBe("成员新轮");
  });

  it("缓冲不串：上一轮尾部不足 30ms 的残留不进下一个气泡", async () => {
    const client = setup();
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12]));
    // 同一毫秒：首推即吐，紧随的增量留在缓冲里没吐
    emit({ type: "text-delta", text: "首" });
    emit({ type: "text-delta", text: "旧" });
    emit({ type: "reasoning-delta", text: "思路首" });
    emit({ type: "reasoning-delta", text: "旧思路" });
    expect(live()).toMatchObject({ text: "首", thinking: "思路首" });

    emit({ type: "round-end", reason: "continuation" });

    // 同一毫秒：下一轮首个增量立即吐（不串上一轮的「旧」残留）
    emit({ type: "text-delta", text: "答" });
    emit({ type: "reasoning-delta", text: "新思路" });
    expect(live()).toMatchObject({ text: "答", thinking: "新思路" });
  });

  it("缓冲不串：成员尾部不足 30ms 的残留不进下一个气泡的成员卡", async () => {
    const client = setup();
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12]));
    const memberText = (text: string) => ({
      type: "member-update",
      memberId: "m1",
      memberName: "甲",
      round: 1,
      phase: "text",
      text,
    });
    emit(memberText("成员正文"));
    emit(memberText("成员残尾"));
    expect(live()?.members?.map["m1#1"]).toMatchObject({
      content: "成员正文",
    });

    emit({ type: "round-end", reason: "continuation" });
    expect(live()?.members).toBeUndefined();

    emit(memberText("成员新轮"));
    expect(live()?.members?.map["m1#1"]?.content).toBe("成员新轮");
  });

  it("round-end(compaction) 且有在途乐观消息：只标脏不重取，乐观消息仍在", async () => {
    const client = setup();
    await sendInFlight(client);
    emit({ type: "text-delta", text: "摘要" });
    expect(live()?.text).toBe("摘要");

    emit({ type: "round-end", reason: "compaction" });

    // 只标脏：消息查询已失效但不发起重取——用户消息尚未落库，重取会抹掉乐观消息
    expect(client.getQueryState(MESSAGES_KEY)?.isInvalidated).toBe(true);
    await act(async () => {});
    expect(callsTo("message:listBySession")).toBe(1);
    expect(hasOptimistic(client)).toBe(true);
    expect(streaming()).toBe(true);
    expect(live()?.text).toBe("");

    // 用户消息随后落库；真终态收尾：清登记 + 重取，乐观消息被真值替换
    persisted = afterUserPersist();
    emit({ type: "finish" });
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12, 13]));
    expect(streaming()).toBe(false);
    expect(hasPendingOptimistic(SESSION_ID)).toBe(false);
  });
});

describe("在途乐观用户消息登记（ST7）", () => {
  it("发送进行中的 notice：有在途乐观消息时只标脏不重取", async () => {
    const client = setup();
    await sendInFlight(client);

    emit(COMPACTION_FAILED_NOTICE);

    expect(toastMock.error).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(MESSAGES_KEY)?.isInvalidated).toBe(true);
    await act(async () => {});
    expect(callsTo("message:listBySession")).toBe(1);
    expect(hasOptimistic(client)).toBe(true);
    expect(streaming()).toBe(true);
  });

  it("收尾后的 notice：照旧重取", async () => {
    const client = setup();
    await sendInFlight(client);
    persisted = afterUserPersist();
    emit({ type: "finish" });
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12, 13]));
    expect(client.getQueryState(MESSAGES_KEY)?.isInvalidated).toBe(false);

    emit(COMPACTION_FAILED_NOTICE);

    await waitFor(() => expect(callsTo("message:listBySession")).toBe(3));
  });

  it.each(["finish", "error"])("收尾（%s）清除登记", async (terminal) => {
    const client = setup();
    await sendInFlight(client);
    expect(hasPendingOptimistic(SESSION_ID)).toBe(true);

    emit(
      terminal === "finish"
        ? { type: "finish" }
        : { type: "error", errorCode: "UNKNOWN", message: "x" },
    );

    expect(hasPendingOptimistic(SESSION_ID)).toBe(false);
    expect(streaming()).toBe(false);
  });

  it("发送失败清除登记", async () => {
    const client = setup(() => Promise.reject(new Error("NO_MODEL")));
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12]));
    act(() => {
      void sendFn?.("第二问").catch(() => {});
    });
    expect(hasPendingOptimistic(SESSION_ID)).toBe(true);

    await waitFor(() => expect(hasPendingOptimistic(SESSION_ID)).toBe(false));
    // 早期失败的重取照旧：乐观消息被服务器真值替换（此处尚未落库即清除）
    await waitFor(() => expect(hasOptimistic(client)).toBe(false));
  });

  it("appendOptimisticMessage 登记在途乐观消息（新任务页哨兵直发的插入点不经 send，同样登记）", async () => {
    const client = setup();
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12]));
    expect(hasPendingOptimistic(SESSION_ID)).toBe(false);

    act(() => {
      appendOptimisticMessage(
        client,
        SESSION_ID,
        buildOptimisticUserMessage(SESSION_ID, "直发"),
      );
    });

    expect(hasOptimistic(client)).toBe(true);
    expect(hasPendingOptimistic(SESSION_ID)).toBe(true);
    clearPendingOptimistic(SESSION_ID);
    expect(hasPendingOptimistic(SESSION_ID)).toBe(false);
  });

  it("发送那一刻没有消息缓存（发完即跳转 / 哨兵宿主换绑前后）：没有乐观行可保护，不登记——压缩过界照旧重取", async () => {
    const client = setup(sendInFlightForever, { observe: false });
    act(() => {
      void sendFn?.("第二问").catch(() => {});
    });
    expect(hasPendingOptimistic(SESSION_ID)).toBe(false);
    expect(streaming()).toBe(true);

    // 会话页随后才挂上：消息缓存到位（里面没有乐观行），发送仍在进行
    mountObserverLater(client);
    await waitFor(() => expect(cachedIds(client)).toEqual([11, 12]));
    expect(hasPendingOptimistic(SESSION_ID)).toBe(false);

    emit({ type: "round-end", reason: "compaction" });

    // 没有登记：不是「只标脏」——重取（压缩指令行 / 摘要行及时出现）
    await waitFor(() => expect(callsTo("message:listBySession")).toBe(2));
    expect(streaming()).toBe(true);
  });
});
