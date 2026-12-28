// @vitest-environment jsdom
// 团队成员管理面板（一线团队鉴权批 T5，spec §4 + 台账 R52/R53/R59/R60）：
// - 五态状态机（teamInfo 探测驱动）：未连接 / 无 team 能力（ServerConsoleView
//   入口全隐）/ 未认领（claim 表单 + 邀请码加入表单并存）/ 已注册（owner
//   全量管理 | member roster 只读）/ 无效身份（claimed 无 role——提示 + 加入）
// - AK/邀请码明文回显各恰一次（复制按钮）；claim/join 成功自动回填连接行
//   memberAk（R58）；owner 行自吊销按钮禁用（R53 前置 UX，服务端 409 兜底）
// mock @/lib/ipc（invoke/on）+ react-i18next（t 回 key）——断言锚 data-testid，
// 信封 mock 形状 = requestRemote 消费的 {status, body:{success,data}} 全信封
import {
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => {};
});

const { invoke, listeners } = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, Array<(...args: unknown[]) => void>>(),
}));
vi.mock("@/lib/ipc", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  on: (channel: string, listener: (...args: unknown[]) => void) => {
    const arr = listeners.get(channel) ?? [];
    arr.push(listener);
    listeners.set(channel, arr);
    return () => {
      const cur = listeners.get(channel) ?? [];
      const index = cur.indexOf(listener);
      if (index >= 0) cur.splice(index, 1);
    };
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string) => key,
      i18n: { language: "zh-CN" },
    }),
  };
});

import TeamPanel from "../../../src-react/domains/ai/server/components/TeamPanel";
import ServerConsoleView from "../../../src-react/domains/ai/server/views/ServerConsoleView";
import type { ConnectionView } from "../../../src-react/domains/ai/server/api/server.api";
import { toast } from "sonner";

/** starter 包装体全信封（requestRemote 拆封语义） */
const envelope = (data: unknown) => ({
  status: 200,
  body: { code: "2000", success: true, data, message: "success" },
});

const EMPTY_LIST = { activeConnId: null, connections: [] };
const LOCAL_STOPPED = {
  running: false,
  state: "stopped",
  port: null,
  instanceId: null,
  packaged: false,
};
const FACE_OFF = {
  enabled: false,
  running: false,
  port: 18411,
  host: "127.0.0.1",
  token: "",
  relayUrl: "",
  relayToken: "",
  relayConnected: false,
  instanceId: "face-1",
};

function conn(over: Partial<ConnectionView> = {}): ConnectionView {
  return {
    id: "c9",
    name: "无头端",
    mode: "direct",
    baseUrl: "http://127.0.0.1:3000",
    state: "connected",
    capabilities: ["chat", "provider", "graph", "team"],
    ...over,
  } as ConnectionView;
}

function stubInvoke(handlers: Record<string, unknown> = {}): void {
  invoke.mockImplementation((channel: string, ...args: unknown[]) => {
    if (channel in handlers) {
      const value = handlers[channel];
      return typeof value === "function" ? value(...args) : value;
    }
    if (channel === "server:connectionList") return EMPTY_LIST;
    if (channel === "server:localStatus") return LOCAL_STOPPED;
    if (channel === "serverFace:status") return FACE_OFF;
    throw new Error(`未 mock 的通道：${channel}`);
  });
}

function renderPanel(connection: ConnectionView) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TeamPanel connection={connection} />
    </QueryClientProvider>,
  );
}

function renderView(
  connections: ConnectionView[],
  extraHandlers: Record<string, unknown> = {},
) {
  stubInvoke({
    "server:connectionList": {
      activeConnId: connections[0]?.id ?? null,
      connections,
    },
    // 编排区两面板拉取（graph/automation 能力在场时挂载）
    "server:graphQuery": envelope({
      page: 1,
      pageSize: 50,
      total: 0,
      records: [],
    }),
    "server:automationQuery": envelope({
      page: 1,
      pageSize: 50,
      total: 0,
      records: [],
    }),
    ...extraHandlers,
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ServerConsoleView />
    </QueryClientProvider>,
  );
}

const ROSTER = [
  {
    id: "m-owner",
    displayName: "张三",
    role: "owner",
    status: "active",
    note: null,
    createdAt: "2026-11-28T00:00:00.000Z",
    lastSeenAt: "2026-11-28T08:00:00.000Z",
  },
  {
    id: "m-2",
    displayName: "李四",
    role: "member",
    status: "active",
    note: null,
    createdAt: "2026-11-28T01:00:00.000Z",
    lastSeenAt: null,
  },
];

const ACTIVITY = [
  {
    id: "log-1",
    memberId: "m-owner",
    action: "claimOwner",
    detail: null,
    createdAt: "2026-11-28T00:00:00.000Z",
  },
];

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

beforeEach(() => {
  cleanup();
  invoke.mockReset();
  listeners.clear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.warning).mockClear();
  stubInvoke();
});

afterEach(cleanup);

describe("TeamPanel 五态状态机", () => {
  it("未连接：提示态，不拉团队面", async () => {
    renderPanel(conn({ state: "reconnecting" }));
    expect(await screen.findByTestId("team-state-disconnected")).toBeTruthy();
    expect(screen.queryByTestId("team-claim-submit")).toBeNull();
    expect(invoke.mock.calls.some((c) => c[0] === "server:teamInfo")).toBe(
      false,
    );
  });

  it("未认领：claim 表单与邀请码加入表单并存（R47/R59）", async () => {
    stubInvoke({ "server:teamInfo": envelope({ claimed: false }) });
    renderPanel(conn());
    expect(await screen.findByTestId("team-claim-name")).toBeTruthy();
    expect(screen.getByTestId("team-claim-submit")).toBeTruthy();
    expect(screen.getByTestId("team-join-code")).toBeTruthy();
    expect(screen.getByTestId("team-join-name")).toBeTruthy();
    expect(screen.getByTestId("team-join-submit")).toBeTruthy();
    // 未认领态无团队管理面（名册/邀请/活动）
    expect(screen.queryByTestId("team-roster")).toBeNull();
    expect(screen.queryByTestId("team-invite-section")).toBeNull();
  });

  it("owner：成员名册 + 邀请码管理 + 活动流全量（R52）", async () => {
    stubInvoke({
      "server:teamInfo": envelope({ claimed: true, role: "owner" }),
      "server:teamMemberList": envelope(ROSTER),
      "server:teamActivity": envelope(ACTIVITY),
    });
    renderPanel(conn());
    expect(await screen.findByTestId("team-roster")).toBeTruthy();
    expect(await screen.findByTestId("team-member-row-m-owner")).toBeTruthy();
    expect(screen.getByTestId("team-member-row-m-2")).toBeTruthy();
    expect(screen.getByTestId("team-invite-section")).toBeTruthy();
    expect(screen.getByTestId("team-activity-row-log-1")).toBeTruthy();
    // claim/join 表单退场
    expect(screen.queryByTestId("team-claim-submit")).toBeNull();
    expect(screen.queryByTestId("team-join-submit")).toBeNull();
  });

  it("member：roster 只读 + 活动流（无邀请码管理、无行操作按钮，R52）", async () => {
    stubInvoke({
      "server:teamInfo": envelope({ claimed: true, role: "member" }),
      "server:teamMemberList": envelope(ROSTER),
      "server:teamActivity": envelope(ACTIVITY),
    });
    renderPanel(conn());
    expect(await screen.findByTestId("team-member-row-m-2")).toBeTruthy();
    expect(screen.getByTestId("team-activity-row-log-1")).toBeTruthy();
    expect(screen.queryByTestId("team-invite-section")).toBeNull();
    expect(
      document.querySelector('[data-testid^="team-member-revoke-"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-testid^="team-member-rename-"]'),
    ).toBeNull();
  });

  it("无效身份：已认领无 role → 提示 + 加入表单，团队管理面隐藏（R54 探测驱动）", async () => {
    stubInvoke({ "server:teamInfo": envelope({ claimed: true }) });
    renderPanel(conn({ capabilities: ["chat", "team"] }));
    expect(await screen.findByTestId("team-state-invalid")).toBeTruthy();
    expect(screen.getByTestId("team-join-code")).toBeTruthy();
    expect(screen.getByTestId("team-join-submit")).toBeTruthy();
    expect(screen.queryByTestId("team-roster")).toBeNull();
    expect(screen.queryByTestId("team-invite-section")).toBeNull();
    expect(screen.queryByTestId("team-activity")).toBeNull();
  });

  it("活动流：工作流团队共享的五个审计动作走文案键，不回退裸动作名（Task 3 → Task 7 带走）", async () => {
    const actions = [
      "graphPublish",
      "graphPull",
      "graphSync",
      "graphDelete",
      "graphRollback",
    ];
    stubInvoke({
      "server:teamInfo": envelope({ claimed: true, role: "owner" }),
      "server:teamMemberList": envelope(ROSTER),
      "server:teamActivity": envelope(
        actions.map((action, index) => ({
          id: `log-g${index}`,
          memberId: "m-owner",
          action,
          detail: null,
          createdAt: "2026-12-28T00:00:00.000Z",
        })),
      ),
    });
    renderPanel(conn());
    await screen.findByTestId("team-activity-row-log-g0");
    for (const [index, action] of actions.entries()) {
      const row = screen.getByTestId(`team-activity-row-log-g${index}`);
      expect(row.textContent).toContain(
        `ai:server.team.activityAction.${action}`,
      );
    }
  });
});

describe("主机页入口门控（capability 判定用运行时上报值）", () => {
  it("无 team 能力：入口全隐（面板不挂载、团队通道零调用）", async () => {
    renderView([conn({ capabilities: ["chat", "provider", "graph"] })]);
    await screen.findByTestId("orchestration-area");
    expect(screen.queryByTestId("team-panel")).toBeNull();
    expect(invoke.mock.calls.some((c) => c[0] === "server:teamInfo")).toBe(
      false,
    );
  });

  it("有 team 能力：面板挂载并拉团队状态", async () => {
    renderView([conn()], { "server:teamInfo": envelope({ claimed: false }) });
    expect(await screen.findByTestId("team-panel")).toBeTruthy();
    await waitFor(() => {
      const call = invoke.mock.calls.find((c) => c[0] === "server:teamInfo");
      expect(call).toBeTruthy();
      expect(call?.[2]).toBe("c9");
    });
  });
});

describe("claim / join 签发流（AK 明文回显恰一次 + 自动回填连接行 R58）", () => {
  /** teamInfo 桩：首次返回 initial，其后（签发成功重探）返回 after——
   *  面板 invalidate 重探即驱动状态机翻转 */
  function infoSequence(
    initial: Record<string, unknown>,
    after: Record<string, unknown>,
  ): () => unknown {
    let calls = 0;
    return () => {
      calls += 1;
      return envelope(calls === 1 ? initial : after);
    };
  }

  it("claim 成功：AK 回显恰一次、连接行 memberAk 回填、owner 视图自吊销禁用（R53）", async () => {
    stubInvoke({
      "server:teamInfo": infoSequence(
        { claimed: false },
        { claimed: true, role: "owner" },
      ),
      "server:teamClaimOwner": envelope({
        memberId: "m-owner",
        ak: "tsm-ak-1",
      }),
      "server:teamMemberList": envelope(ROSTER),
      "server:teamActivity": envelope(ACTIVITY),
      "server:connectionSave": { activeConnId: "c9", connections: [conn()] },
    });
    renderPanel(conn({ memberAk: undefined }));
    fireEvent.change(await screen.findByTestId("team-claim-name"), {
      target: { value: "张三" },
    });
    fireEvent.click(screen.getByTestId("team-claim-submit"));

    // 认领通道携 displayName；AK 自动回填连接配置
    await waitFor(() => {
      expect(
        invoke.mock.calls.some(
          (c) =>
            c[0] === "server:teamClaimOwner" &&
            (c[1] as { displayName?: string }).displayName === "张三",
        ),
      ).toBe(true);
    });
    await waitFor(() => {
      const save = invoke.mock.calls.find(
        (c) => c[0] === "server:connectionSave",
      );
      expect(save).toBeTruthy();
      expect((save?.[1] as { memberAk?: string }).memberAk).toBe("tsm-ak-1");
    });
    // AK 明文回显：整页文本恰一次（回显块在场即唯一明文面）
    expect(await screen.findByTestId("team-ak-once")).toBeTruthy();
    expect(countOccurrences(document.body.textContent ?? "", "tsm-ak-1")).toBe(
      1,
    );

    // owner 视图就位：自吊销禁用、他人吊销可用
    expect(await screen.findByTestId("team-member-row-m-owner")).toBeTruthy();
    const selfRevoke = screen.getByTestId(
      "team-member-revoke-m-owner",
    ) as HTMLButtonElement;
    expect(selfRevoke.disabled).toBe(true);
    const otherRevoke = screen.getByTestId(
      "team-member-revoke-m-2",
    ) as HTMLButtonElement;
    expect(otherRevoke.disabled).toBe(false);
  });

  it("无效身份经邀请码加入：AK 回显回填后转 member 视图（R59 自助激活）", async () => {
    stubInvoke({
      "server:teamInfo": infoSequence(
        { claimed: true },
        { claimed: true, role: "member" },
      ),
      "server:teamJoin": envelope({ memberId: "m-me", ak: "tsm-ak-2" }),
      "server:teamMemberList": envelope(ROSTER),
      "server:teamActivity": envelope(ACTIVITY),
      "server:connectionSave": { activeConnId: "c9", connections: [conn()] },
    });
    renderPanel(conn({ capabilities: ["chat", "team"] }));
    fireEvent.change(await screen.findByTestId("team-join-code"), {
      target: { value: "tsi-a".padEnd(68, "0") },
    });
    fireEvent.change(screen.getByTestId("team-join-name"), {
      target: { value: "李四" },
    });
    fireEvent.click(screen.getByTestId("team-join-submit"));
    await waitFor(() => {
      const save = invoke.mock.calls.find(
        (c) => c[0] === "server:connectionSave",
      );
      expect(save).toBeTruthy();
      expect((save?.[1] as { memberAk?: string }).memberAk).toBe("tsm-ak-2");
    });
    expect(await screen.findByTestId("team-ak-once")).toBeTruthy();
    expect(countOccurrences(document.body.textContent ?? "", "tsm-ak-2")).toBe(
      1,
    );
    // teamInfo 重探 → member 视图
    expect(await screen.findByTestId("team-member-row-m-2")).toBeTruthy();
  });

  it("AK 回显块确认收起后明文不再出现", async () => {
    stubInvoke({
      "server:teamInfo": infoSequence(
        { claimed: false },
        { claimed: true, role: "owner" },
      ),
      "server:teamClaimOwner": envelope({
        memberId: "m-owner",
        ak: "tsm-ak-3",
      }),
      "server:teamMemberList": envelope(ROSTER),
      "server:teamActivity": envelope(ACTIVITY),
      "server:connectionSave": { activeConnId: "c9", connections: [conn()] },
    });
    renderPanel(conn());
    fireEvent.change(await screen.findByTestId("team-claim-name"), {
      target: { value: "张三" },
    });
    fireEvent.click(screen.getByTestId("team-claim-submit"));
    expect(await screen.findByTestId("team-ak-once")).toBeTruthy();
    fireEvent.click(await screen.findByTestId("team-ak-once-dismiss"));
    await waitFor(() => {
      expect(screen.queryByTestId("team-ak-once")).toBeNull();
    });
    expect(countOccurrences(document.body.textContent ?? "", "tsm-ak-3")).toBe(
      0,
    );
  });

  it("落库失败不吞 AK 明文：回显照常 + 误报失败不出现（评审 Important-1）", async () => {
    stubInvoke({
      "server:teamInfo": infoSequence(
        { claimed: false },
        { claimed: true, role: "owner" },
      ),
      "server:teamClaimOwner": envelope({
        memberId: "m-owner",
        ak: "tsm-ak-9",
      }),
      "server:teamMemberList": envelope(ROSTER),
      "server:teamActivity": envelope(ACTIVITY),
      // 落库抛错（磁盘失败等）：签发窗口已关，明文必须仍在场可复制
      "server:connectionSave": () => {
        throw new Error("disk boom");
      },
    });
    renderPanel(conn());
    fireEvent.change(await screen.findByTestId("team-claim-name"), {
      target: { value: "张三" },
    });
    fireEvent.click(screen.getByTestId("team-claim-submit"));
    // AK 明文回显不因落库失败丢失（整页恰一次可复制）
    expect(await screen.findByTestId("team-ak-once")).toBeTruthy();
    expect(countOccurrences(document.body.textContent ?? "", "tsm-ak-9")).toBe(
      1,
    );
    // 落库失败单独明示（warning），不误报「认领失败」（error）
    await waitFor(() => {
      expect(toast.warning).toHaveBeenCalled();
    });
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("ai:server.team.claimOk");
    // teamInfo 重探不受落库失败牵连 → owner 视图照常就位
    expect(await screen.findByTestId("team-member-row-m-owner")).toBeTruthy();
  });
});

describe("owner 邀请码管理与行操作（R52/R53/R59）", () => {
  function stubOwner(inviteCode?: unknown) {
    stubInvoke({
      "server:teamInfo": envelope({ claimed: true, role: "owner" }),
      "server:teamMemberList": envelope(ROSTER),
      "server:teamActivity": envelope(ACTIVITY),
      "server:teamMemberRename": envelope(null),
      "server:teamMemberRevoke": envelope(null),
      "server:teamInviteRevoke": envelope(null),
      ...(inviteCode === undefined
        ? {}
        : { "server:teamInviteCreate": inviteCode }),
    });
  }

  it("签发邀请码：明文回显恰一次（复制按钮），吊销走 revoke 通道", async () => {
    stubOwner(
      envelope({ inviteId: "inv-1", inviteCode: "tsi-ff".padEnd(68, "0") }),
    );
    renderPanel(conn());
    expect(await screen.findByTestId("team-invite-section")).toBeTruthy();
    fireEvent.click(screen.getByTestId("team-invite-create"));
    expect(await screen.findByTestId("team-invite-once-inv-1")).toBeTruthy();
    expect(
      countOccurrences(document.body.textContent ?? "", "tsi-ff0000"),
    ).toBe(1);
    // 卡携 inviteId 元数据（吊销定位面——无列表端点下的唯一凭据）
    expect(screen.getByTestId("team-invite-once-inv-1").textContent).toContain(
      "inv-1",
    );
    expect(screen.getByTestId("team-invite-once-inv-1-copy")).toBeTruthy();
    // 吊销（未收起回显也可吊销——丢失即吊销重发口径）
    fireEvent.click(screen.getByTestId("team-invite-once-inv-1-revoke"));
    await waitFor(() => {
      const call = invoke.mock.calls.find(
        (c) => c[0] === "server:teamInviteRevoke",
      );
      expect(call).toBeTruthy();
      expect((call?.[1] as { inviteId?: string }).inviteId).toBe("inv-1");
    });
  });

  it("连续签发逐张陈列不替换：两卡俱在、各自可吊销（评审 Important-2）", async () => {
    let calls = 0;
    stubOwner(() => {
      calls += 1;
      return calls === 1
        ? envelope({ inviteId: "inv-1", inviteCode: "tsi-aa".padEnd(68, "0") })
        : envelope({ inviteId: "inv-2", inviteCode: "tsi-bb".padEnd(68, "0") });
    });
    renderPanel(conn());
    await screen.findByTestId("team-invite-section");
    fireEvent.click(screen.getByTestId("team-invite-create"));
    expect(await screen.findByTestId("team-invite-once-inv-1")).toBeTruthy();
    fireEvent.click(screen.getByTestId("team-invite-create"));
    expect(await screen.findByTestId("team-invite-once-inv-2")).toBeTruthy();
    // 旧卡不静默替换：两卡俱在，旧码明文与吊销入口保留
    expect(screen.getByTestId("team-invite-once-inv-1")).toBeTruthy();
    expect(screen.getByTestId("team-invite-once-inv-1-revoke")).toBeTruthy();
    // 各自可吊销：inv-1 吊销后卡退场，inv-2 保留
    fireEvent.click(screen.getByTestId("team-invite-once-inv-1-revoke"));
    await waitFor(() => {
      const call = invoke.mock.calls.find(
        (c) => c[0] === "server:teamInviteRevoke",
      );
      expect((call?.[1] as { inviteId?: string }).inviteId).toBe("inv-1");
    });
    await waitFor(() => {
      expect(screen.queryByTestId("team-invite-once-inv-1")).toBeNull();
    });
    expect(screen.getByTestId("team-invite-once-inv-2")).toBeTruthy();
    // inv-2 吊销走各自通道（不串卡）
    fireEvent.click(screen.getByTestId("team-invite-once-inv-2-revoke"));
    await waitFor(() => {
      const calls2 = invoke.mock.calls.filter(
        (c) => c[0] === "server:teamInviteRevoke",
      );
      expect((calls2.at(-1)?.[1] as { inviteId?: string }).inviteId).toBe(
        "inv-2",
      );
    });
  });

  it("回显收起后明文消失；成员行吊销/改名走对应通道", async () => {
    stubOwner();
    renderPanel(conn());
    const row = await screen.findByTestId("team-member-row-m-2");
    expect(row).toBeTruthy();
    // 改名：行内展开输入框 + 确认
    fireEvent.click(screen.getByTestId("team-member-rename-m-2"));
    fireEvent.change(screen.getByTestId("team-rename-input-m-2"), {
      target: { value: "李四新名" },
    });
    fireEvent.click(screen.getByTestId("team-rename-confirm-m-2"));
    await waitFor(() => {
      const call = invoke.mock.calls.find(
        (c) => c[0] === "server:teamMemberRename",
      );
      expect(call).toBeTruthy();
      expect(call?.[1]).toEqual({ memberId: "m-2", displayName: "李四新名" });
    });
    // 改名收尾（行内编辑态退场 + 失效重拉）后吊销按钮复现
    await waitFor(() => {
      expect(screen.getByTestId("team-member-revoke-m-2")).toBeTruthy();
    });
    // 吊销非自身行
    fireEvent.click(screen.getByTestId("team-member-revoke-m-2"));
    await waitFor(() => {
      const call = invoke.mock.calls.find(
        (c) => c[0] === "server:teamMemberRevoke",
      );
      expect(call).toBeTruthy();
      expect((call?.[1] as { memberId?: string }).memberId).toBe("m-2");
    });
  });
});
