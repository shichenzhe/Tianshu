import { beforeEach, describe, expect, it, vi } from "vitest";

import { ENDPOINTS } from "@tianshu/protocol";

// —— connections 层替身：activeTransport 可换 mock/null（事件总线本任务不经 store 消费）——
const connMock = vi.hoisted(() => ({
  activeTransport: vi.fn(),
}));

vi.mock("./connections.store", () => ({
  activeTransport: connMock.activeTransport,
}));

// —— sessions 层替身（P1 未读角标批）：read 上报成功后经 applyRead 同步
//  列表角标——stream.store 只依赖该出口，替身隔离会话列表语义 ——
const sessionsMock = vi.hoisted(() => ({
  applyRead: vi.fn(),
}));
vi.mock("./sessions.store", () => ({
  useSessionsStore: {
    getState: () => ({ applyRead: sessionsMock.applyRead }),
  },
}));

// —— 通知链替身（M3）：notify lib mock（react-native 不可在 node 加载）；
// notify.store 只 mock getNotifyPrefs（prefs 运行时可换）；i18n 以 key 回显 ——
const notifyMock = vi.hoisted(() => ({ notifyLocal: vi.fn() }));
vi.mock("../lib/notify", () => ({
  notifyLocal: notifyMock.notifyLocal,
  requestNotificationPermission: vi.fn(async () => true),
}));

const prefsMock = vi.hoisted(() => ({
  prefs: { enabled: true, approvals: true, graphDone: true },
}));
vi.mock("./notify.store", () => ({
  getNotifyPrefs: vi.fn(() => prefsMock.prefs),
}));

vi.mock("../i18n", () => ({ default: { t: (key: string) => key } }));

import { useStreamStore } from "./stream.store";
import { startRemoteStream } from "../logic/remote-stream";

/** 伪 transport：只需 request */
function makeTransport() {
  return { request: vi.fn() };
}

function ok(data: unknown, status = 200) {
  return {
    status,
    body: { code: "2000", success: true, data, message: "success" },
  };
}

function biz(message: string) {
  return {
    status: 200,
    body: { code: "5000", success: false, data: null, message },
  };
}

/** getById 详情帧（messages blocks 为协议 JSON 字符串——wire 口径；
 * id 收 string 以便构造畸形行用例；modelId/durationMs 可选透传消息
 * 元信息） */
function detail(
  messages: Array<{
    id: number | string;
    role: string;
    blocks: unknown;
    modelId?: unknown;
    durationMs?: unknown;
  }>,
) {
  return {
    session: {
      id: 7,
      title: "远控会话",
      updatedAt: "2026-10-17T01:00:00.000Z",
    },
    messages: messages.map((m) => ({ ...m, blocks: JSON.stringify(m.blocks) })),
  };
}

const historyMsgs = [
  { id: 1, role: "user", blocks: [{ type: "text", text: "你好" }] },
  {
    id: 2,
    role: "assistant",
    blocks: [
      { type: "thinking", text: "想想" },
      { type: "text", text: "答复" },
      { type: "usage", input: 10, output: 20 },
    ],
  },
];

/** 微任务冲刷：loadHistory 定稿重拉为 void fire-and-forget */
function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

/** 永不返回的请求（在途挂起面：让某次重拉不落地） */
function never(): Promise<never> {
  return new Promise(() => {});
}

/** 每用例前复位：逐会话经 clear 退场——连带模块级的已读上报登记（B5）
 *  一并清掉（会话 id 在用例间复用，登记残留会让「同 id 再拉不重报」串进
 *  下一个用例）；再清空条目 */
function resetStore(): void {
  for (const id of Object.keys(useStreamStore.getState().bySession)) {
    useStreamStore.getState().clear(Number(id));
  }
  useStreamStore.setState({ bySession: {} });
}

describe("stream store", () => {
  let transport: ReturnType<typeof makeTransport>;

  beforeEach(() => {
    transport = makeTransport();
    connMock.activeTransport.mockReset().mockReturnValue(transport);
    sessionsMock.applyRead.mockReset();
    resetStore();
  });

  it("loadHistory：blocks JSON 字符串 parse 成数组 + sessionTitle；畸形行丢弃", async () => {
    transport.request.mockResolvedValue(
      ok(
        detail([
          ...historyMsgs,
          { id: 3, role: "assistant", blocks: "not-json" }, // 畸形 blocks → 空数组
          { id: "x", role: "user", blocks: "[]" }, // 缺 number id → 整行丢弃
        ]),
      ),
    );
    await useStreamStore.getState().loadHistory(7);

    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.getById,
      { id: 7 },
    );
    const e = useStreamStore.getState().bySession[7];
    expect(e?.sessionTitle).toBe("远控会话");
    expect(e?.history).toEqual([
      { id: 1, role: "user", blocks: [{ type: "text", text: "你好" }] },
      {
        id: 2,
        role: "assistant",
        blocks: [
          { type: "thinking", text: "想想" },
          { type: "text", text: "答复" },
          { type: "usage", input: 10, output: 20 },
        ],
      },
      { id: 3, role: "assistant", blocks: [] },
    ]);
    expect(e?.live.active).toBe(false);
    expect(e?.loading).toBe(false);
    expect(e?.loadError).toBe(false);
  });

  it("loadHistory：assistant 行 modelId/durationMs 透传（消息元信息）；缺省/畸形不携带", async () => {
    transport.request.mockResolvedValue(
      ok(
        detail([
          { id: 1, role: "user", blocks: [{ type: "text", text: "你好" }] },
          {
            id: 2,
            role: "assistant",
            blocks: [{ type: "text", text: "答复" }],
            modelId: 11,
            durationMs: 2350,
          },
          {
            id: 3,
            role: "assistant",
            blocks: [{ type: "text", text: "旧端无字段" }],
          },
          {
            id: 4,
            role: "assistant",
            blocks: [{ type: "text", text: "坏值" }],
            modelId: "x",
            durationMs: "x",
          },
        ]),
      ),
    );
    await useStreamStore.getState().loadHistory(7);

    const h = useStreamStore.getState().bySession[7]?.history ?? [];
    expect(h.find((m) => m.id === 2)?.modelId).toBe(11);
    expect(h.find((m) => m.id === 2)?.durationMs).toBe(2350);
    expect(h.find((m) => m.id === 1)?.modelId).toBeUndefined();
    expect(h.find((m) => m.id === 1)?.durationMs).toBeUndefined();
    expect(h.find((m) => m.id === 3)?.modelId).toBeUndefined();
    expect(h.find((m) => m.id === 3)?.durationMs).toBeUndefined();
    expect(h.find((m) => m.id === 4)?.modelId).toBeUndefined();
    expect(h.find((m) => m.id === 4)?.durationMs).toBeUndefined();
  });

  it("loadHistory 失败：空表置 loadError 供重试；已有历史不闪错；无连接同径", async () => {
    transport.request.mockResolvedValue(biz("会话不存在"));
    await useStreamStore.getState().loadHistory(7);
    expect(useStreamStore.getState().bySession[7]?.loadError).toBe(true);

    transport.request.mockResolvedValue(ok(detail(historyMsgs)));
    await useStreamStore.getState().loadHistory(7);
    transport.request.mockResolvedValue(biz("网络断"));
    await useStreamStore.getState().loadHistory(7);
    expect(useStreamStore.getState().bySession[7]?.loadError).toBe(false);

    connMock.activeTransport.mockReturnValue(null);
    await useStreamStore.getState().loadHistory(9);
    expect(useStreamStore.getState().bySession[9]?.loadError).toBe(true);
  });

  // —— P1 未读角标批：成功 loadHistory 后按真实消息 max(id) 上报已读 ——

  it("loadHistory 成功：取正 id max 上报 session/read；响应生效游标同步角标（applyRead）", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs)) // max real id = 2
        : ok({ sessionId: 7, lastReadMessageId: 2, unreadCount: 0 }),
    );
    await useStreamStore.getState().loadHistory(7);

    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.read,
      {
        sessionId: 7,
        messageId: 2,
      },
    );
    await flush(); // read 为 fire-and-forget，冲刷微任务等响应应用
    expect(sessionsMock.applyRead).toHaveBeenCalledWith(7, 0);
  });

  it("loadHistory 空历史/仅乐观负 id：无真实消息 id 不报 read", async () => {
    transport.request.mockResolvedValue(ok(detail([])));
    await useStreamStore.getState().loadHistory(7);
    expect(
      transport.request.mock.calls.filter(
        (c) => c[1] === ENDPOINTS.session.read,
      ),
    ).toHaveLength(0);
    expect(sessionsMock.applyRead).not.toHaveBeenCalled();

    // 仅乐观负 id（发送中历史）同径：负 id 不参与 max
    transport.request.mockResolvedValue(
      ok(
        detail([
          { id: -1, role: "user", blocks: [{ type: "text", text: "hi" }] },
        ]),
      ),
    );
    await useStreamStore.getState().loadHistory(7);
    expect(
      transport.request.mock.calls.filter(
        (c) => c[1] === ENDPOINTS.session.read,
      ),
    ).toHaveLength(0);
  });

  it("read 失败：不改本地已读（applyRead 不触发），下次 loadHistory 重报", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : biz("会话不存在"),
    );
    await useStreamStore.getState().loadHistory(7);
    await flush();
    expect(sessionsMock.applyRead).not.toHaveBeenCalled();

    // 再拉一次：read 重报（服务端单调幂等）
    transport.request.mockClear();
    await useStreamStore.getState().loadHistory(7);
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.read,
      {
        sessionId: 7,
        messageId: 2,
      },
    );
  });

  it("read 迟到旧响应不回滚已读：lastReadMessageId 小于已上报 max 的响应丢弃", async () => {
    let persisted = historyMsgs; // 首轮 max id 2
    const readResolvers: Array<(v: unknown) => void> = [];
    transport.request.mockImplementation(async (_m: string, path: string) => {
      if (path === ENDPOINTS.session.getById) return ok(detail(persisted));
      // 审批消费批 Task 4：status 补队端点直回（空恢复行），不混入 read 挂起面
      if (path === ENDPOINTS.session.status) {
        return ok({ sessionId: 7, pendingApprovals: [] });
      }
      return new Promise((res) => readResolvers.push(res)); // read 挂起手动放行
    });
    await useStreamStore.getState().loadHistory(7); // read(2) 在途
    persisted = [
      ...historyMsgs,
      { id: 4, role: "user", blocks: [{ type: "text", text: "hi" }] },
      { id: 5, role: "assistant", blocks: [{ type: "text", text: "新答复" }] },
    ];
    await useStreamStore.getState().loadHistory(7); // read(5) 在途
    expect(readResolvers).toHaveLength(2);

    // 新响应先达：游标 5 生效清角标
    readResolvers[1](
      ok({ sessionId: 7, lastReadMessageId: 5, unreadCount: 0 }),
    );
    await flush();
    expect(sessionsMock.applyRead).toHaveBeenCalledTimes(1);
    expect(sessionsMock.applyRead).toHaveBeenLastCalledWith(7, 0);

    // 旧响应迟到：游标 2 < 已上报 max 5——丢弃，不回滚出假角标
    readResolvers[0](
      ok({ sessionId: 7, lastReadMessageId: 2, unreadCount: 3 }),
    );
    await flush();
    expect(sessionsMock.applyRead).toHaveBeenCalledTimes(1);
  });

  // —— 已读上报去重（终审修复波 B5，裁定 P-10）：当时服务端 markSessionRead 无条件
  //    广播 session.updated、会话页收到即重拉、重拉成功即上报——成环。同一
  //    最大 id 不重报，环断在移动端这一侧（两端宿主自 2027-01-01 补充修复起
  //    也只在游标推进时才广播——连旧宿主也受这条去重保护）——

  it("已读上报去重：同一最大 id 的多次 loadHistory 只报一次 session/read（上报在途也不重复）；最大 id 变大再报；clear 之后再拉重新上报", async () => {
    const readResolvers: Array<(v: unknown) => void> = [];
    let persisted = historyMsgs; // max id 2
    transport.request.mockImplementation(async (_m: string, path: string) => {
      if (path === ENDPOINTS.session.getById) return ok(detail(persisted));
      if (path === ENDPOINTS.session.read) {
        return new Promise((res) => readResolvers.push(res));
      }
      return ok(null); // status 补队：空清单
    });
    await useStreamStore.getState().loadHistory(7); // read(2) 在途
    // 页面收到 session.updated 重拉：同一 max、上次上报还在途——不重复报
    await useStreamStore.getState().loadHistory(7);
    expect(readResolvers).toHaveLength(1);
    readResolvers[0](
      ok({ sessionId: 7, lastReadMessageId: 2, unreadCount: 0 }),
    );
    await flush();
    // 上报成功后同一 max 再拉（又一条 session.updated / 重连）：仍不报
    await useStreamStore.getState().loadHistory(7);
    expect(readResolvers).toHaveLength(1);

    // 最大 id 变大：再报
    persisted = [
      ...historyMsgs,
      { id: 4, role: "user", blocks: [{ type: "text", text: "hi" }] },
      { id: 5, role: "assistant", blocks: [{ type: "text", text: "新答复" }] },
    ];
    await useStreamStore.getState().loadHistory(7);
    expect(readResolvers).toHaveLength(2);
    readResolvers[1](
      ok({ sessionId: 7, lastReadMessageId: 5, unreadCount: 0 }),
    );
    await flush();

    // clear（会话页退场）之后再拉：按真值重新上报
    useStreamStore.getState().clear(7);
    await useStreamStore.getState().loadHistory(7);
    expect(readResolvers).toHaveLength(3);
    readResolvers[2](
      ok({ sessionId: 7, lastReadMessageId: 5, unreadCount: 0 }),
    );
    await flush();
    expect(sessionsMock.applyRead).toHaveBeenCalledTimes(3);
    expect(sessionsMock.applyRead).toHaveBeenLastCalledWith(7, 0);
  });

  it("startSend 受理成功：乐观消息入列 + live 开流 + sending；modelId 缺省不传", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    transport.request.mockClear();

    const accepted = await useStreamStore
      .getState()
      .startSend(7, "执行 echo hi");
    expect(accepted).toBe(true);
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.send,
      {
        sessionId: 7,
        content: "执行 echo hi",
      },
    );

    const e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true);
    expect(e?.live.active).toBe(true);
    expect(e?.history).toHaveLength(3);
    expect(e?.history[2].id).toBeLessThan(0);
    expect(e?.history[2].role).toBe("user");
    expect(e?.history[2].blocks).toEqual([
      { type: "text", text: "执行 echo hi" },
    ]);

    // modelId 显式传入时随 body 上送
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "再来", 5);
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.send,
      {
        sessionId: 7,
        content: "再来",
        modelId: 5,
      },
    );
  });

  it("startSend skillRefs（skill_ref 批）：名单随 body 上行 + 乐观消息前置 SkillRefBlock；缺省不带键", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    transport.request.mockClear();

    const accepted = await useStreamStore
      .getState()
      .startSend(7, "⚡demo 帮我处理", undefined, undefined, undefined, [
        "demo-skill",
      ]);
    expect(accepted).toBe(true);
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.send,
      {
        sessionId: 7,
        content: "⚡demo 帮我处理",
        skillRefs: ["demo-skill"],
      },
    );

    // 乐观消息与落库同构：skill_ref 块前置于 text（渲染侧 SkillRefCard
    // 即时可见；引用名不进 text，气泡零泄漏）
    const e = useStreamStore.getState().bySession[7];
    expect(e?.history.at(-1)?.blocks).toEqual([
      { type: "skill_ref", name: "demo-skill" },
      { type: "text", text: "⚡demo 帮我处理" },
    ]);

    // 缺省不带 skillRefs 键（既有载荷口径零扰动）
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "普通");
    const last = transport.request.mock.calls.at(-1);
    expect(last?.[2]).toEqual({ sessionId: 7, content: "普通" });
  });

  it("startSend contentRefs（file_ref 批）：path+内容随 body 上行 + 乐观消息前置 FileRefBlock", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    transport.request.mockClear();

    const accepted = await useStreamStore
      .getState()
      .startSend(7, "看这个文件", undefined, undefined, undefined, undefined, [
        { path: "docs/需求.md", content: "# 需求\n\n正文" },
      ]);
    expect(accepted).toBe(true);
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.send,
      {
        sessionId: 7,
        content: "看这个文件",
        contentRefs: [{ path: "docs/需求.md", content: "# 需求\n\n正文" }],
      },
    );

    // 乐观消息与落库同构：file_ref 块（含空行内容完整保留——渲染侧
    // 卡片化，气泡零泄漏）
    const e = useStreamStore.getState().bySession[7];
    expect(e?.history.at(-1)?.blocks).toEqual([
      { type: "file_ref", path: "docs/需求.md", content: "# 需求\n\n正文" },
      { type: "text", text: "看这个文件" },
    ]);
  });

  it("startSend 业务错：乐观消息回滚 + 流态置错 + 解锁，返回 false", async () => {
    transport.request.mockResolvedValue(ok(detail(historyMsgs)));
    await useStreamStore.getState().loadHistory(7);
    transport.request.mockResolvedValue(biz("会话已归档"));

    const accepted = await useStreamStore.getState().startSend(7, "hi");
    expect(accepted).toBe(false);
    const e = useStreamStore.getState().bySession[7];
    expect(e?.history).toHaveLength(2); // 乐观消息已撤回
    expect(e?.sending).toBe(false);
    expect(e?.live.status).toBe("error");
    expect(e?.error).toBe("会话已归档");
  });

  it("startSend images（MB-T1）：逐张 uploadImage 得 imagePath 随 send 上行；任一失败阻断发送（裁定 2026-10-21）", async () => {
    transport.request.mockImplementation(
      async (_m: string, path: string, body: unknown) => {
        if (path === ENDPOINTS.files.uploadImage) {
          const name = (body as { name?: string }).name;
          return ok({ imagePath: `attachments/d1/${name}` });
        }
        return ok({ accepted: true }, 202);
      },
    );

    const accepted = await useStreamStore
      .getState()
      .startSend(7, "看图", undefined, [
        { name: "a.png", base64: "aGk=" },
        { name: "b.png", base64: "eW8=" },
      ]);
    expect(accepted).toBe(true);
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.files.uploadImage,
      {
        name: "a.png",
        base64: "aGk=",
      },
    );
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.send,
      {
        sessionId: 7,
        content: "看图",
        images: ["attachments/d1/a.png", "attachments/d1/b.png"],
      },
    );

    // 上传失败：阻断——send 不发、乐观消息不插、error 置位
    // （先 finish 收尾第一段流——真实时序中 sending 未解锁不可再发）
    useStreamStore.getState().applyChunk(7, { type: "finish" });
    await flush();
    transport.request.mockClear();
    transport.request.mockImplementation(
      async (_m: string, path: string, body: unknown) => {
        if (path === ENDPOINTS.files.uploadImage) {
          const name = (body as { name?: string }).name;
          if (name === "bad.png") return biz("图片超过 3MB 上限");
          return ok({ imagePath: `attachments/d1/${name}` });
        }
        return ok({ accepted: true }, 202);
      },
    );
    const blocked = await useStreamStore
      .getState()
      .startSend(7, "再看", undefined, [
        { name: "a.png", base64: "aGk=" },
        { name: "bad.png", base64: "eW8=" },
      ]);
    expect(blocked).toBe(false);
    const calls = transport.request.mock.calls.filter(
      (c) => c[1] === ENDPOINTS.session.send,
    );
    expect(calls).toHaveLength(0); // 文本未发送
    const e = useStreamStore.getState().bySession[7];
    expect(e?.error).toBeTruthy(); // 上传失败提示（含张数）
    expect(e?.sending).toBe(false);
    expect(e?.history.every((m) => m.id > 0)).toBe(true); // 无乐观消息插入
  });

  it("editAndResend（LT-T2）：乐观改写截断；受理置流态；失败回滚置错", async () => {
    // 造三行历史：user(101)/assistant(102)/user(103)
    const rows = [
      {
        id: 101,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "原话" }]),
      },
      {
        id: 102,
        role: "assistant",
        blocks: JSON.stringify([{ type: "text", text: "答" }]),
      },
      {
        id: 103,
        role: "user",
        blocks: JSON.stringify([{ type: "text", text: "后续" }]),
      },
    ];
    transport.request.mockResolvedValue(ok(detail(rows)));
    await useStreamStore.getState().loadHistory(7);
    transport.request.mockClear();

    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    const accepted = await useStreamStore
      .getState()
      .editAndResend(7, 101, "改写后");
    expect(accepted).toBe(true);
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.editAndResend,
      { sessionId: 7, messageId: 101, content: "改写后" },
    );
    let e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true);
    // 乐观改写：101 文本换新 + 其后截断（102/103 不在）
    expect(e?.history).toHaveLength(1);
    expect(e?.history[0].blocks).toEqual([{ type: "text", text: "改写后" }]);

    // 失败回滚：先经 finish 定稿重拉回三行真历史（fire-and-forget flush）
    transport.request.mockResolvedValue(ok(detail(rows)));
    useStreamStore.getState().applyChunk(7, { type: "finish" });
    await flush();
    expect(useStreamStore.getState().bySession[7]?.history).toHaveLength(3);
    transport.request.mockResolvedValue(biz("消息不存在"));
    const rejected = await useStreamStore
      .getState()
      .editAndResend(7, 101, "再改");
    expect(rejected).toBe(false);
    e = useStreamStore.getState().bySession[7];
    expect(e?.history).toHaveLength(3);
    expect(e?.sending).toBe(false);
    expect(e?.error).toBe("消息不存在");
  });

  it("regenerate（MB-T3）：受理置流态；失败回滚置错；sending 中拒绝", async () => {
    transport.request.mockResolvedValue(ok(detail(historyMsgs)));
    await useStreamStore.getState().loadHistory(7);

    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    expect(await useStreamStore.getState().regenerate(7)).toBe(true);
    let e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true);
    expect(e?.live.active).toBe(true);

    // 收尾（finish chunk）后再来一轮失败路径
    transport.request.mockResolvedValue(biz("没有可重新生成的回复"));
    useStreamStore.getState().applyChunk(7, { type: "finish" });
    expect(await useStreamStore.getState().regenerate(7)).toBe(false);
    e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(false);
    expect(e?.error).toBe("没有可重新生成的回复");
  });

  it("startSend 网络异常（request 抛错）：同径回滚，error 置空串供 UI 兜底", async () => {
    transport.request.mockRejectedValue(new Error("ECONNRESET"));
    const accepted = await useStreamStore.getState().startSend(7, "hi");
    expect(accepted).toBe(false);
    const e = useStreamStore.getState().bySession[7];
    expect(e?.history).toEqual([]);
    expect(e?.sending).toBe(false);
    expect(e?.error).toBe("");
  });

  it("applyChunk：增量归并进 live；未打开会话（无条目）静默丢弃", async () => {
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");

    useStreamStore
      .getState()
      .applyChunk(7, { type: "reasoning-delta", text: "思考" });
    useStreamStore.getState().applyChunk(7, {
      type: "tool-update",
      toolCallId: "t1",
      toolName: "bash",
      args: { cmd: "echo hi" },
      state: "running",
    });
    useStreamStore.getState().applyChunk(7, { type: "text-delta", text: "答" });
    const e = useStreamStore.getState().bySession[7];
    expect(e?.live.thinking).toBe("思考");
    expect(e?.live.tools.t1?.state).toBe("running");
    expect(e?.live.text).toBe("答");
    expect(e?.sending).toBe(true);

    useStreamStore.getState().applyChunk(99, { type: "text-delta", text: "x" });
    expect(useStreamStore.getState().bySession[99]).toBeUndefined();
  });

  it("applyChunk finish：解锁 sending + 重拉 getById 定稿（history 覆写、live 重置）", async () => {
    let persisted = historyMsgs;
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(persisted))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    await useStreamStore.getState().startSend(7, "hi");
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "流式" });

    // 服务端定稿：新增 assistant 轮（含 usage）
    persisted = [
      ...historyMsgs,
      { id: 4, role: "user", blocks: [{ type: "text", text: "hi" }] },
      {
        id: 5,
        role: "assistant",
        blocks: [
          { type: "text", text: "流式完稿" },
          { type: "usage", input: 1, output: 2 },
        ],
      },
    ];
    transport.request.mockClear();
    useStreamStore.getState().applyChunk(7, { type: "finish" });

    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.getById,
      { id: 7 },
    );
    await flush();
    const e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(false);
    expect(e?.history).toHaveLength(4); // 覆写为服务端真值（乐观负 id 消失）
    expect(e?.live.text).toBe(""); // live 重置
    expect(e?.live.toolOrder).toEqual([]);
  });

  it("applyChunk error chunk：置错 + 解锁 + 定稿重拉；error 文案留存", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    await useStreamStore.getState().startSend(7, "hi");
    transport.request.mockClear();

    useStreamStore.getState().applyChunk(7, {
      type: "error",
      errorCode: "PROVIDER_ERROR",
      message: "供应商请求失败",
    });
    expect(useStreamStore.getState().bySession[7]?.sending).toBe(false);
    expect(useStreamStore.getState().bySession[7]?.error).toBe(
      "供应商请求失败",
    );
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.getById,
      { id: 7 },
    );
  });

  it("applyChunk error chunk 错码映射：APPROVAL_RESUME_FAILED → i18n 文案（A2 批 Task 6）；码表外原样透传", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    await useStreamStore.getState().startSend(7, "hi");
    transport.request.mockClear();

    useStreamStore.getState().applyChunk(7, {
      type: "error",
      errorCode: "APPROVAL_RESUME_FAILED",
      message: "审批恢复续跑失败 sessionId=7",
    });
    // i18n 以 key 回显（文件头 mock）——白名单错码出映射文案而非原始 detail
    expect(useStreamStore.getState().bySession[7]?.error).toBe(
      "chat:approvalResumeFailed",
    );

    useStreamStore.getState().applyChunk(7, {
      type: "error",
      errorCode: "PROVIDER_ERROR",
      message: "上游超时详情",
    });
    expect(useStreamStore.getState().bySession[7]?.error).toBe("上游超时详情");
  });

  // —— 过界 chunk（会话压缩战线清欠批 4，ST8）：一次发送对控制端恰是「一段连续
  //    的发送态 + 一个终态」；round-end 是非终态——只换气泡、不解锁发送 ——

  it("round-end(continuation) 且 sending：live 换成新的一份、sending 不动、重拉 history", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    await useStreamStore.getState().startSend(7, "hi");
    // 首轮回答：思考 / 工具 / 文本都有残留
    useStreamStore
      .getState()
      .applyChunk(7, { type: "reasoning-delta", text: "想" });
    useStreamStore.getState().applyChunk(7, {
      type: "tool-update",
      toolCallId: "t1",
      toolName: "bash",
      state: "done",
    });
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "首轮回答" });
    transport.request.mockClear();

    useStreamStore
      .getState()
      .applyChunk(7, { type: "round-end", reason: "continuation" });

    // 这一轮的 assistant 行已落库：重拉一次（数实际调用）
    expect(
      transport.request.mock.calls.filter(
        (c) => c[1] === ENDPOINTS.session.getById,
      ),
    ).toHaveLength(1);
    await flush();
    const e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true); // 发送态保持：不解锁
    expect(e?.live).toEqual(startRemoteStream()); // 换新：上一轮的尾部不残留
    // 下一轮的增量从空开始（下一个气泡），不与首轮并成一段
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "续跑" });
    expect(useStreamStore.getState().bySession[7]?.live.text).toBe("续跑");
  });

  it("round-end(compaction) 且有在途乐观消息：不重拉 history，乐观消息仍在，live 换新", async () => {
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");
    const optimisticId = useStreamStore.getState().bySession[7]?.optimisticId;
    expect(optimisticId).toBeLessThan(0);
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "摘要轮的尾部" });
    transport.request.mockClear();

    useStreamStore
      .getState()
      .applyChunk(7, { type: "round-end", reason: "compaction" });
    // 不重拉的那一支立即清（懒换气泡只给要重拉的那一支——B2）：同步可见
    expect(useStreamStore.getState().bySession[7]?.live).toEqual(
      startRemoteStream(),
    );
    expect(useStreamStore.getState().bySession[7]?.roundEndPending).toBe(false);
    await flush();

    expect(transport.request).not.toHaveBeenCalled(); // 不重拉：用户消息尚未落库
    let e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true);
    expect(e?.history.at(-1)?.id).toBe(optimisticId); // 乐观消息仍在
    expect(e?.live).toEqual(startRemoteStream()); // 摘要尾部不残留进下一个气泡
    expect(e?.optimisticId).toBe(optimisticId); // 登记随发送在途

    // 真终态才定稿重拉：乐观消息换成真行、登记清空
    const persisted = [
      ...historyMsgs,
      { id: 4, role: "user", blocks: [{ type: "text", text: "hi" }] },
      { id: 5, role: "assistant", blocks: [{ type: "text", text: "回答" }] },
    ];
    transport.request.mockResolvedValue(ok(detail(persisted)));
    useStreamStore.getState().applyChunk(7, { type: "finish" });
    await flush();
    e = useStreamStore.getState().bySession[7];
    expect(e?.history).toHaveLength(4);
    expect(e?.history.every((m) => m.id > 0)).toBe(true);
    expect(e?.sending).toBe(false);
    expect(e?.optimisticId).toBeNull();
  });

  it("round-end(compaction) 且没有在途乐观消息（重新生成发起）：重拉 history", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    expect(await useStreamStore.getState().regenerate(7)).toBe(true);
    expect(useStreamStore.getState().bySession[7]?.optimisticId).toBeNull();
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "摘要" });
    transport.request.mockClear();

    useStreamStore
      .getState()
      .applyChunk(7, { type: "round-end", reason: "compaction" });

    expect(
      transport.request.mock.calls.filter(
        (c) => c[1] === ENDPOINTS.session.getById,
      ),
    ).toHaveLength(1);
    await flush();
    const e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true);
    expect(e?.live).toEqual(startRemoteStream());
    expect(e?.history).toHaveLength(2);
  });

  it("sending 为假：忽略 round-end，live 不动", async () => {
    transport.request.mockResolvedValue(ok(detail(historyMsgs)));
    await useStreamStore.getState().loadHistory(7);
    const before = useStreamStore.getState().bySession[7];
    transport.request.mockClear();

    // 外部流 / 收尾后迟到的过界：两种 reason 都不误置流态、不重拉
    useStreamStore
      .getState()
      .applyChunk(7, { type: "round-end", reason: "continuation" });
    useStreamStore
      .getState()
      .applyChunk(7, { type: "round-end", reason: "compaction" });

    expect(useStreamStore.getState().bySession[7]).toBe(before); // 零写入
    expect(transport.request).not.toHaveBeenCalled();
  });

  // —— 懒换气泡（终审修复波 B2）：continuation 过界处首轮回答不消失一个网络
  //    往返——要重拉的那一支 live 留到重拉回来再换；下一轮首个 chunk 先到就先换 ——

  /** 首轮已落库的服务端真值（用户消息 id 4 + 首轮 assistant 行 id 5） */
  const withFirstRound = [
    ...historyMsgs,
    { id: 4, role: "user", blocks: [{ type: "text", text: "hi" }] },
    { id: 5, role: "assistant", blocks: [{ type: "text", text: "首轮回答" }] },
  ];

  /** 过界发起的重拉手动放行：挂载首拉立即回、之后的 getById 挂起 */
  function holdReload(): {
    resolve: (v: unknown) => void;
  } {
    let resolveReload: ((v: unknown) => void) | undefined;
    let getByIdCalls = 0;
    transport.request.mockImplementation(async (_m: string, path: string) => {
      if (path === ENDPOINTS.session.getById) {
        getByIdCalls += 1;
        if (getByIdCalls === 1) return ok(detail(historyMsgs));
        return new Promise((res) => {
          resolveReload = res;
        });
      }
      return ok({ accepted: true }, 202);
    });
    return { resolve: (v) => resolveReload?.(v) };
  }

  /** 走到「首轮回答已出、过界已到、重拉在途」 */
  async function arriveAtHeldReload(): Promise<void> {
    await useStreamStore.getState().loadHistory(7);
    await useStreamStore.getState().startSend(7, "hi");
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "首轮回答" });
    useStreamStore
      .getState()
      .applyChunk(7, { type: "round-end", reason: "continuation" });
  }

  it("round-end(continuation) 懒换气泡：重拉回来之前首轮内容仍在；回来后 live 换成新的一份、首轮以落库行进 history", async () => {
    const held = holdReload();
    await arriveAtHeldReload();

    // 重拉在途：首轮内容仍在屏幕上（改动前这里已被清空）、发送态保持
    let e = useStreamStore.getState().bySession[7];
    expect(e?.live.text).toBe("首轮回答");
    expect(e?.roundEndPending).toBe(true);
    expect(e?.sending).toBe(true);

    // 重拉回来：live 与 history 原子地一起换——首轮以落库行出现、乐观消息
    // 被真行替换、live 清空待下一轮
    held.resolve(ok(detail(withFirstRound)));
    await flush();
    e = useStreamStore.getState().bySession[7];
    expect(e?.roundEndPending).toBe(false);
    expect(e?.live).toEqual(startRemoteStream());
    expect(e?.history.at(-1)).toMatchObject({ id: 5, role: "assistant" });
    expect(e?.history.every((m) => m.id > 0)).toBe(true);
    expect(e?.sending).toBe(true);
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "续跑" });
    expect(useStreamStore.getState().bySession[7]?.live.text).toBe("续跑");
  });

  it("round-end(continuation) 重拉回来之前下一轮首个 chunk 先到：先把 live 换成新的一份再归并（不与首轮合并）；迟到的重拉回来不再动 live", async () => {
    const held = holdReload();
    await arriveAtHeldReload();
    useStreamStore
      .getState()
      .applyChunk(7, { type: "reasoning-delta", text: "再想想" });
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "续跑" });

    let e = useStreamStore.getState().bySession[7];
    expect(e?.live.text).toBe("续跑"); // 只有新内容——首轮回答没并进来
    expect(e?.live.thinking).toBe("再想想");
    expect(e?.roundEndPending).toBe(false); // 标记已清
    expect(e?.sending).toBe(true);

    // 迟到的重拉回来：history 照常覆写（首轮落库行进来）、live 不动
    held.resolve(ok(detail(withFirstRound)));
    await flush();
    e = useStreamStore.getState().bySession[7];
    expect(e?.live.text).toBe("续跑");
    expect(e?.live.thinking).toBe("再想想");
    expect(e?.history).toHaveLength(4);
    expect(e?.history.at(-1)).toMatchObject({ id: 5, role: "assistant" });
    expect(e?.roundEndPending).toBe(false);
    expect(e?.sending).toBe(true);
  });

  it("round-end(continuation) 重拉失败：放弃懒换——live 换成新的一份、标记复位；下一轮 chunk 照样不与首轮合并", async () => {
    let getByIdCalls = 0;
    transport.request.mockImplementation(async (_m: string, path: string) => {
      if (path === ENDPOINTS.session.getById) {
        getByIdCalls += 1;
        return getByIdCalls === 1 ? ok(detail(historyMsgs)) : biz("网络断");
      }
      return ok({ accepted: true }, 202);
    });
    await arriveAtHeldReload();
    expect(useStreamStore.getState().bySession[7]?.live.text).toBe("首轮回答"); // 失败落地前首轮仍在

    await flush(); // 重拉失败落地
    let e = useStreamStore.getState().bySession[7];
    expect(e?.roundEndPending).toBe(false); // 不留悬挂标记
    expect(e?.live).toEqual(startRemoteStream()); // 立即换成新的一份
    expect(e?.sending).toBe(true); // 发送态保持：终态后的定稿重拉把首轮带回来
    useStreamStore
      .getState()
      .applyChunk(7, { type: "text-delta", text: "续跑" });
    e = useStreamStore.getState().bySession[7];
    expect(e?.live.text).toBe("续跑");

    // 终态后的定稿重拉：首轮以落库行回来
    transport.request.mockResolvedValue(ok(detail(withFirstRound)));
    useStreamStore.getState().applyChunk(7, { type: "finish" });
    await flush();
    e = useStreamStore.getState().bySession[7];
    expect(e?.history.at(-1)).toMatchObject({ id: 5, role: "assistant" });
    expect(e?.sending).toBe(false);
    expect(e?.roundEndPending).toBe(false);
  });

  it("roundEndPending 不变量：过界发起的重拉在途时走到收尾路径（finish / error chunk、session.error、断线）一律复位——!sending ⇒ roundEndPending === false；live 留给定稿重拉收口", async () => {
    const closers: Array<[string, () => void]> = [
      [
        "finish chunk",
        () => useStreamStore.getState().applyChunk(7, { type: "finish" }),
      ],
      [
        "error chunk",
        () =>
          useStreamStore
            .getState()
            .applyChunk(7, {
              type: "error",
              errorCode: "PROVIDER_ERROR",
              message: "x",
            }),
      ],
      [
        "session.error",
        () =>
          useStreamStore
            .getState()
            .applySessionError(7, "会话已有进行中的请求"),
      ],
      [
        "transport down",
        () => useStreamStore.getState().handleTransportDown(7, "连接中断"),
      ],
    ];
    for (const [name, close] of closers) {
      resetStore();
      let getByIdCalls = 0;
      transport.request.mockImplementation(async (_m: string, path: string) => {
        if (path === ENDPOINTS.session.getById) {
          getByIdCalls += 1;
          return getByIdCalls === 1 ? ok(detail(historyMsgs)) : never();
        }
        return ok({ accepted: true }, 202);
      });
      await arriveAtHeldReload();
      close();
      const e = useStreamStore.getState().bySession[7];
      expect(e?.sending, name).toBe(false);
      expect(e?.roundEndPending, name).toBe(false);
      expect(e?.optimisticId, name).toBeNull();
      // 终态 / 错误收尾只复位标记、不动 live：首轮内容留到定稿重拉收口
      expect(e?.live.text, name).toBe("首轮回答");
    }
  });

  // —— 乐观消息登记（ST8 决策依据）：受理前置位，sending 变假的每条路径清空 ——

  it("optimisticId：startSend 受理前置位（请求发出时已登记）；受理失败回滚清空", async () => {
    let atRequest: number | null | undefined;
    transport.request.mockImplementation(async (_m: string, path: string) => {
      if (path === ENDPOINTS.session.send) {
        atRequest = useStreamStore.getState().bySession[7]?.optimisticId;
      }
      return biz("会话已归档");
    });

    expect(await useStreamStore.getState().startSend(7, "hi")).toBe(false);
    expect(atRequest).toBeLessThan(0); // 发请求时登记已在
    const e = useStreamStore.getState().bySession[7];
    expect(e?.optimisticId).toBeNull();
    expect(e?.sending).toBe(false);
  });

  it("optimisticId：sending 变假的每条路径清空——终态 chunk（finish / error）、applySessionError、handleTransportDown", async () => {
    for (const terminal of [
      { type: "finish" },
      { type: "error", errorCode: "PROVIDER_ERROR", message: "x" },
    ] as const) {
      transport.request.mockResolvedValue(ok({ accepted: true }, 202));
      expect(await useStreamStore.getState().startSend(7, "hi")).toBe(true);
      expect(useStreamStore.getState().bySession[7]?.optimisticId).toBeLessThan(
        0,
      );
      transport.request.mockResolvedValue(ok(detail(historyMsgs)));
      useStreamStore.getState().applyChunk(7, terminal);
      expect(useStreamStore.getState().bySession[7]?.optimisticId).toBeNull();
      await flush(); // 定稿重拉落地，下一段从非发送态起
    }

    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    expect(await useStreamStore.getState().startSend(7, "hi")).toBe(true);
    useStreamStore.getState().applySessionError(7, "会话已有进行中的请求");
    expect(useStreamStore.getState().bySession[7]?.optimisticId).toBeNull();

    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    expect(await useStreamStore.getState().startSend(7, "hi")).toBe(true);
    useStreamStore.getState().handleTransportDown(7, "连接中断");
    const e = useStreamStore.getState().bySession[7];
    expect(e?.optimisticId).toBeNull();
    expect(e?.sending).toBe(false);
  });

  it("optimisticId：editAndResend 受理失败回滚（sending 真 → 假）同样清空", async () => {
    // 页面在 sending 中不放行编辑重发；store 面不设门，不变量（sending 假 ⇒
    // 无登记）不依赖页面把守
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");
    expect(useStreamStore.getState().bySession[7]?.optimisticId).toBeLessThan(
      0,
    );

    transport.request.mockResolvedValue(biz("消息不存在"));
    expect(await useStreamStore.getState().editAndResend(7, 101, "改写")).toBe(
      false,
    );
    const e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(false);
    expect(e?.optimisticId).toBeNull();
  });

  it("optimisticId：editAndResend / regenerate 置 sending 时重置——新流不悬挂上一条发送的乐观登记（修复前：sending 中编辑重发带着旧登记进新流，压缩过界误判「有在途乐观消息」而不重拉）", async () => {
    const rows = [
      { id: 101, role: "user", blocks: [{ type: "text", text: "原话" }] },
    ];
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(rows))
        : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    // 上一条发送在途（乐观登记已置）时发起编辑重发：store 面不设门
    expect(await useStreamStore.getState().startSend(7, "hi")).toBe(true);
    expect(useStreamStore.getState().bySession[7]?.optimisticId).toBeLessThan(
      0,
    );

    expect(await useStreamStore.getState().editAndResend(7, 101, "改写")).toBe(
      true,
    );
    let e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true);
    expect(e?.optimisticId).toBeNull(); // 修复前：上一条发送的负 id 残留
    expect(e?.history.every((m) => m.id > 0)).toBe(true); // 乐观消息已被改写截掉
    // 登记残留的后果：压缩过界按「没有在途乐观消息」重拉（残留会让它不重拉）
    transport.request.mockClear();
    useStreamStore
      .getState()
      .applyChunk(7, { type: "round-end", reason: "compaction" });
    expect(
      transport.request.mock.calls.filter(
        (c) => c[1] === ENDPOINTS.session.getById,
      ),
    ).toHaveLength(1);
    await flush();

    // regenerate：公开面拒绝 sending 中的调用，到不了「登记在场」——按不变量
    // 直接造态（sending 假 + 登记非空），受理后登记必须是空的
    const before = useStreamStore.getState().bySession[7];
    if (!before) throw new Error("条目缺席");
    useStreamStore.setState({
      bySession: { 7: { ...before, sending: false, optimisticId: -7 } },
    });
    expect(await useStreamStore.getState().regenerate(7)).toBe(true);
    e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true);
    expect(e?.optimisticId).toBeNull();
  });

  it("applySessionError：置错收尾不重拉（被拒轮次服务端不落库）；乐观消息滤除（fix1）", async () => {
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");
    expect(useStreamStore.getState().bySession[7]?.history).toHaveLength(1); // 乐观在列
    transport.request.mockClear();

    useStreamStore.getState().applySessionError(7, "会话已有进行中的请求");
    const e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(false);
    expect(e?.live.status).toBe("error");
    expect(e?.live.errorMessage).toBe("会话已有进行中的请求");
    expect(e?.history).toEqual([]); // 守卫先于用户消息落库——被拒轮次乐观为假，滤除
    expect(e?.history.every((m) => m.id >= 0)).toBe(true);
    expect(transport.request).not.toHaveBeenCalled();

    // finish 清残留 error（前轮失败不再悬挂横幅）
    transport.request.mockResolvedValue(ok(detail(historyMsgs)));
    useStreamStore.getState().applyChunk(7, { type: "finish" });
    await flush();
    expect(useStreamStore.getState().bySession[7]?.error).toBeNull();
  });

  it("handleTransportDown：sending 中置错解锁（乐观保留）；非发送态/无条目无操作（fix1）", async () => {
    // 无条目不炸
    useStreamStore.getState().handleTransportDown(99, "连接中断");

    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");
    transport.request.mockClear();

    useStreamStore.getState().handleTransportDown(7, "连接中断");
    let e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(false);
    expect(e?.live.status).toBe("error");
    expect(e?.live.errorMessage).toBe("连接中断");
    expect(e?.error).toBe("连接中断");
    expect(e?.history).toHaveLength(1); // 已受理：乐观保留，重连重拉对齐真值

    // 非发送态：不覆写既有 error（无关掉线不污染展示）
    useStreamStore.getState().handleTransportDown(7, "再断");
    e = useStreamStore.getState().bySession[7];
    expect(e?.error).toBe("连接中断");
    expect(transport.request).not.toHaveBeenCalled(); // 不重拉
  });

  it("loadHistory 在 sending 中：保留 live/sending（挂载竞态守卫）", async () => {
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");
    useStreamStore.getState().applyChunk(7, { type: "text-delta", text: "流" });

    transport.request.mockResolvedValue(ok(detail(historyMsgs)));
    await useStreamStore.getState().loadHistory(7);
    const e = useStreamStore.getState().bySession[7];
    expect(e?.sending).toBe(true);
    expect(e?.live.text).toBe("流");
  });

  it("abort：POST session/abort 即发不等回包", async () => {
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");
    transport.request.mockClear();

    useStreamStore.getState().abort(7);
    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.abort,
      {
        sessionId: 7,
      },
    );
    expect(useStreamStore.getState().bySession[7]?.sending).toBe(true); // finish chunk 兜底解锁
  });

  it("clear：条目移除，在途 loadHistory 迟到响应不得复活", async () => {
    let resolveReq!: (v: unknown) => void;
    transport.request.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveReq = res;
        }),
    );
    const pending = useStreamStore.getState().loadHistory(7);
    useStreamStore.getState().clear(7);
    expect(useStreamStore.getState().bySession[7]).toBeUndefined();

    resolveReq(ok(detail(historyMsgs)));
    await pending;
    await flush();
    expect(useStreamStore.getState().bySession[7]).toBeUndefined(); // 时序令牌作废
  });

  it("applyChunk approval-request：新审批（队列无同 id）触发一次后台通知，同 id 重发不重复", async () => {
    notifyMock.notifyLocal.mockClear();
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");

    useStreamStore.getState().applyChunk(7, {
      type: "approval-request",
      toolCallId: "t1",
      toolName: "bash",
      argSummary: "echo hi",
    });
    expect(notifyMock.notifyLocal).toHaveBeenCalledTimes(1);
    expect(notifyMock.notifyLocal).toHaveBeenCalledWith({
      title: "notify:approvalTitle",
      body: "bash",
    });

    // 同 id 重发仅刷新摘要（enqueueApproval 语义）——不再打扰
    useStreamStore.getState().applyChunk(7, {
      type: "approval-request",
      toolCallId: "t1",
      toolName: "bash",
      argSummary: "echo hi（重发）",
    });
    expect(notifyMock.notifyLocal).toHaveBeenCalledTimes(1);
  });

  it("applyChunk approval-request：prefs 关（enabled 或 approvals 任一关）不触发通知", async () => {
    notifyMock.notifyLocal.mockClear();
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");

    prefsMock.prefs = { enabled: false, approvals: true, graphDone: true };
    useStreamStore.getState().applyChunk(7, {
      type: "approval-request",
      toolCallId: "a",
      toolName: "bash",
      argSummary: "x",
    });

    prefsMock.prefs = { enabled: true, approvals: false, graphDone: true };
    useStreamStore.getState().applyChunk(7, {
      type: "approval-request",
      toolCallId: "b",
      toolName: "bash",
      argSummary: "x",
    });

    expect(notifyMock.notifyLocal).not.toHaveBeenCalled();
    // 恢复默认，避免影响后续用例
    prefsMock.prefs = { enabled: true, approvals: true, graphDone: true };
  });

  it("applyChunk approval-request：idle entry（live.active=false）上的审批 chunk 不触发通知（M4，与 UI 展示对齐）", async () => {
    notifyMock.notifyLocal.mockClear();
    // 仅 loadHistory 建条目（live 保持 idle）——未 startSend，无进行中流
    transport.request.mockResolvedValue(ok(detail(historyMsgs)));
    await useStreamStore.getState().loadHistory(7);
    expect(useStreamStore.getState().bySession[7]?.live.active).toBe(false);

    useStreamStore.getState().applyChunk(7, {
      type: "approval-request",
      toolCallId: "t1",
      toolName: "bash",
      argSummary: "echo hi",
    });
    expect(notifyMock.notifyLocal).not.toHaveBeenCalled();

    // 对照：startSend 后（live.active=true）同 chunk 恢复通知
    transport.request.mockResolvedValue(ok({ accepted: true }, 202));
    await useStreamStore.getState().startSend(7, "hi");
    useStreamStore.getState().applyChunk(7, {
      type: "approval-request",
      toolCallId: "t2",
      toolName: "bash",
      argSummary: "echo hi",
    });
    expect(notifyMock.notifyLocal).toHaveBeenCalledTimes(1);
  });

  // —— session/status 补队（审批消费批 Task 4：断线/冷启动拉取恢复行合流） ——

  /** session/status 响应帧 */
  function statusOk(
    rows: Array<{ toolCallId: string; toolName: string; argSummary: string }>,
  ) {
    return ok({ sessionId: 7, pendingApprovals: rows });
  }

  it("loadHistory 成功后拉 session/status 补队：恢复行合流 approvals（冷启动/重连统一入口）", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : path === ENDPOINTS.session.status
          ? statusOk([
              {
                toolCallId: "r1",
                toolName: "write",
                argSummary: "write → a.txt",
              },
            ])
          : ok(null),
    );
    await useStreamStore.getState().loadHistory(7);
    await flush(); // 补队 fire-and-forget，冲刷等合流应用

    expect(transport.request).toHaveBeenCalledWith(
      "POST",
      ENDPOINTS.session.status,
      { sessionId: 7 },
    );
    expect(useStreamStore.getState().bySession[7]?.live.approvals).toEqual([
      { toolCallId: "r1", toolName: "write", argSummary: "write → a.txt" },
    ]);
    // 补队不扰动 history/loadHistory 定稿态
    expect(useStreamStore.getState().bySession[7]?.history).toHaveLength(2);
    expect(useStreamStore.getState().bySession[7]?.loading).toBe(false);
  });

  it("合流去重（Review Focus 1）：活流 chunk 已入队的同 toolCallId 项不因 status 补队双计", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : path === ENDPOINTS.session.status
          ? statusOk([
              {
                toolCallId: "w1",
                toolName: "write",
                argSummary: "写 a",
              },
              {
                toolCallId: "r9",
                toolName: "write",
                argSummary: "恢复行",
              },
            ])
          : ok({ accepted: true }, 202),
    );
    await useStreamStore.getState().loadHistory(7);
    await flush();
    // 开流 + chunk 源入队 w1（断线重连拉取窗口内活流 chunk 也在场的竞态面）
    await useStreamStore.getState().startSend(7, "hi");
    useStreamStore.getState().applyChunk(7, {
      type: "approval-request",
      toolCallId: "w1",
      toolName: "write",
      argSummary: "写 a",
    });
    // sending 中 loadHistory（挂载期竞态守卫：live 保留）→ 补队再拉
    await useStreamStore.getState().loadHistory(7);
    await flush();

    const approvals =
      useStreamStore.getState().bySession[7]?.live.approvals ?? [];
    expect(approvals.map((a) => a.toolCallId)).toEqual(["w1", "r9"]);
    // w1 仅一份（chunk 源为准，不双计）
    expect(approvals.filter((a) => a.toolCallId === "w1")).toHaveLength(1);
  });

  it("status 业务错/网络失败：静默降级空清单，history 照常成功", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : biz("老被控端无此端点"),
    );
    await useStreamStore.getState().loadHistory(7);
    await flush();
    expect(useStreamStore.getState().bySession[7]?.history).toHaveLength(2);
    expect(useStreamStore.getState().bySession[7]?.live.approvals).toEqual([]);
  });

  it("status 恢复行畸形字段过滤：非法行丢弃不炸队列", async () => {
    transport.request.mockImplementation(async (_m: string, path: string) =>
      path === ENDPOINTS.session.getById
        ? ok(detail(historyMsgs))
        : path === ENDPOINTS.session.status
          ? ok({
              sessionId: 7,
              pendingApprovals: [
                {
                  toolCallId: "r1",
                  toolName: "write",
                  argSummary: "合法行",
                },
                { toolCallId: 3, toolName: "write", argSummary: "id 非串" },
                { toolName: "write", argSummary: "缺 id" },
                { toolCallId: "r3", argSummary: "缺 toolName" },
                { toolCallId: "r4", toolName: "write" }, // argSummary 缺省容错
                "garbage",
              ],
            })
          : ok(null),
    );
    await useStreamStore.getState().loadHistory(7);
    await flush();
    expect(useStreamStore.getState().bySession[7]?.live.approvals).toEqual([
      { toolCallId: "r1", toolName: "write", argSummary: "合法行" },
      { toolCallId: "r4", toolName: "write", argSummary: "" },
    ]);
  });

  it("clear 后迟到的 status 补队响应不复活条目", async () => {
    let resolveStatus!: (v: unknown) => void;
    transport.request.mockImplementation(async (_m: string, path: string) => {
      if (path === ENDPOINTS.session.getById) return ok(detail(historyMsgs));
      if (path === ENDPOINTS.session.status) {
        return new Promise((res) => {
          resolveStatus = res;
        });
      }
      return ok(null);
    });
    await useStreamStore.getState().loadHistory(7); // status 在途
    useStreamStore.getState().clear(7); // 卸载清理
    resolveStatus(
      statusOk([{ toolCallId: "r1", toolName: "write", argSummary: "s" }]),
    );
    await flush();
    expect(useStreamStore.getState().bySession[7]).toBeUndefined();
  });

  it("status 补队迟到响应（旧轮次令牌过期）丢弃：新轮合流不误伤（M-1）", async () => {
    const getByIdResolvers: Array<(v: unknown) => void> = [];
    const statusResolvers: Array<(v: unknown) => void> = [];
    transport.request.mockImplementation(async (_m: string, path: string) => {
      if (path === ENDPOINTS.session.getById) {
        return new Promise((res) => getByIdResolvers.push(res));
      }
      if (path === ENDPOINTS.session.status) {
        return new Promise((res) => statusResolvers.push(res));
      }
      return ok(null);
    });

    // 轮 1：拉取成功 → 补拉 #1 在途
    const p1 = useStreamStore.getState().loadHistory(7);
    getByIdResolvers[0](ok(detail(historyMsgs)));
    await p1;
    await flush();
    // 轮 2：断线重连重拉 → 补拉 #2 在途（新一轮 live 流窗口）
    const p2 = useStreamStore.getState().loadHistory(7);
    getByIdResolvers[1](ok(detail(historyMsgs)));
    await p2;
    expect(statusResolvers).toHaveLength(2);

    // 新轮 status 先达：恢复行正常合流（令牌门不得误伤当前轮响应）
    statusResolvers[1](
      statusOk([{ toolCallId: "r2", toolName: "write", argSummary: "新轮" }]),
    );
    await flush();
    expect(useStreamStore.getState().bySession[7]?.live.approvals).toEqual([
      { toolCallId: "r2", toolName: "write", argSummary: "新轮" },
    ]);

    // 旧轮 status 迟到：令牌过期 → 丢弃，零合流（r1 不复活、不与新轮流交错）
    statusResolvers[0](
      statusOk([{ toolCallId: "r1", toolName: "write", argSummary: "旧轮" }]),
    );
    await flush();
    expect(useStreamStore.getState().bySession[7]?.live.approvals).toEqual([
      { toolCallId: "r2", toolName: "write", argSummary: "新轮" },
    ]);
  });
});
