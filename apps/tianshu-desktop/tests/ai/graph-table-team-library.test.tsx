// @vitest-environment jsdom
/**
 * 工作流列表的团队共享面（工作流团队共享 Task 7，设计 §7.1 / §7.2 / §8；裁定 P-14 /
 * P-17 / P-24 / P-46 / P-47 / P-37）：
 * - 纯函数：行状态判定 libraryRowState 五态（+ 中心列表不在手时永不「中心有更新」）、
 *   能力门、直通信封拆封（409 三键 → 冲突错误；message 即错误码）、refsJson 解析与
 *   被引用方名字推导（P-27：server 的 IN_USE 不带明细）
 * - 页面：本地主机出「来自中心」标记与按状态显隐的行菜单（远程主机都不出）；没连接
 *   / 旧服务端只 toast 不调通道；发布闸 needSecretConfirm → 发布确认对话框 →
 *   ConfirmPublish；published / blocked / 抛错三种结局的提示与失效；工具栏「从团队拉取」
 *   → 拉取对话框（中心库浏览 / 拉取结果与重绑清单 / 删除三种回执）
 * - 守卫：主进程密钥清单里每个 rule 键在 zh-CN / en-US 都有文案；两份 chat.json 的
 *   orchestration.team 键树一致
 * 真实 i18n（zh-CN）据文案断言；IPC 整体替身（invoke 按通道回数据，形态与
 * graph-list-view.test 同款——不追加 token）。仓库未装 jest-dom，断言直读 DOM。
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  installRadixStubs,
  removeRadixStubs,
} from "../uitest/case-table-test-utils";

const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("@/lib/ipc", () => ({ invoke, on: () => () => {} }));
vi.mock("sonner", () => ({ toast }));
vi.mock(
  "../../src-react/domains/ai/orchestration/components/graph-run-drawer",
  () => ({ default: () => null }),
);

import i18n from "../../src-react/i18n";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import { firstTeamConnection } from "../../src-react/domains/ai/uitest/hooks/use-team-conn-id";
import { graphLibraryUnsupported } from "../../src-react/domains/ai/orchestration/hooks/use-graph-team-conn";
import { formatDateTime } from "../../src-react/domains/ai/automation/lib/run-display";
import GraphLibraryApi, {
  GRAPH_LIB_PROTOCOL_CODE,
  GraphLibraryRequestError,
  GraphLibraryVersionConflictError,
  graphTeamCentralListKey,
  GRAPH_TEAM_STATUS_KEY,
  libraryRowState,
  parseStoredRefs,
  referrerNamesOf,
  type GraphTeamStatusRow,
} from "../../src-react/domains/ai/orchestration/api/graph-team-library.api";
import {
  errorText,
  failedText,
  TEAM_KEYS,
} from "../../src-react/domains/ai/orchestration/lib/graph-team-messages";
import GraphListView from "../../src-react/domains/ai/orchestration/views/GraphListView";
import zhChat from "../../src-react/i18n/locales/zh-CN/chat.json";
import enChat from "../../src-react/i18n/locales/en-US/chat.json";

// —— 夹具 ——

const CONN: ConnectionView = {
  id: "c1",
  name: "无头端",
  mode: "direct",
  baseUrl: "http://127.0.0.1:3000",
  state: "connected",
  memberAk: "member-ak",
  capabilities: ["team", "graphLibrary"],
} as ConnectionView;

const connections = (...list: ConnectionView[]) => ({
  activeConnId: list[0]?.id ?? null,
  connections: list,
});
const NO_CONNECTIONS = connections();

const ISO = "2026-12-28T08:00:00.000Z";

const graph = (id: number, name: string, version = 1) => ({
  id,
  name,
  graphJson: "{}",
  version,
  enabled: true,
  createdAt: ISO,
  updatedAt: ISO,
  nodeCount: 1,
});

/** 五行各代表一种状态（状态由 STATUS + CENTRAL 共同决定，见 libraryRowState） */
const GRAPHS = [
  graph(1, "纯本地", 3),
  graph(2, "同步一致"),
  graph(3, "本地有改", 2),
  graph(4, "中心有更新"),
  graph(5, "两边都改", 2),
];

const statusRow = (
  over: Partial<GraphTeamStatusRow> = {},
): GraphTeamStatusRow => ({
  centralId: null,
  centralVersion: null,
  lastSyncedLocalVersion: null,
  localVersion: 1,
  ...over,
});

const mirror = (centralId: string) =>
  statusRow({ centralId, centralVersion: 1, lastSyncedLocalVersion: 1 });

const STATUS: Record<string, GraphTeamStatusRow> = {
  "1": statusRow({ localVersion: 3 }),
  "2": statusRow({ ...mirror("gl-2"), localVersion: 1 }),
  "3": statusRow({ ...mirror("gl-3"), localVersion: 2 }),
  "4": statusRow({ ...mirror("gl-4"), localVersion: 1 }),
  "5": statusRow({ ...mirror("gl-5"), localVersion: 2 }),
};

const entry = (
  id: string,
  name: string,
  version: number,
  refs: Array<{ nodeId: string; refCentralId: string; refName: string }> = [],
  description: string | null = null,
) => ({
  id,
  name,
  description,
  tagsJson: null,
  refsJson: JSON.stringify(refs),
  version,
  createdBy: "张三",
  lastModifiedBy: "李四",
  lastModifiedAt: ISO,
});

/** 中心列表：gl-4 已到 v2（行 4 → 中心有更新）、gl-5 已到 v3（行 5 → 两边都改） */
const CENTRAL = [
  entry("gl-5", "两边都改", 3),
  entry("gl-4", "中心有更新", 2),
  entry("gl-3", "本地有改", 1),
  entry("gl-2", "同步一致", 1),
];

/** starter 包装体全信封（直通通道的回包形态） */
const envelope = (data: unknown) => ({
  status: 200,
  body: { code: "2000", success: true, data, message: "success" },
});
const failure = (status: number, message: string) => ({
  status,
  body: { code: String(status), success: false, data: null, message },
});

const PUBLISH = "发布到团队";
const SYNC = "同步到团队";
const PULL_UPDATE = "拉取更新";
const CENTRAL_VERSIONS = "中心版本历史";
const BADGE = "来自中心";
const NO_CONNECTION = "请先连接无头服务端";
const UNSUPPORTED = "当前服务端不支持工作流团队共享";

// —— 挂载 ——

function stub(handlers: Record<string, unknown> = {}) {
  invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
    if (channel in handlers) {
      const value = handlers[channel];
      return typeof value === "function" ? value(...args) : value;
    }
    if (channel === "orchestration:list") return GRAPHS;
    if (channel === "orchestration:graphLibraryStatus") return STATUS;
    if (channel === "server:connectionList") return connections(CONN);
    if (channel === "server:graphLibraryList") return envelope(CENTRAL);
    return [];
  });
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  mountPage(client);
  return client;
}

/** 用给定的查询缓存挂页面（缓存里有数据时用来模拟「离开再回来」） */
function mountPage(client: QueryClient) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/module/ai/graphs"]}>
        <GraphListView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const rowOf = (id: number) => screen.getByTestId(`graph-row-${id}`);
const badgeOf = (id: number) =>
  screen.queryByTestId(`graph-central-badge-${id}`);
const callsOf = (channel: string) =>
  invoke.mock.calls.filter((c) => c[0] === channel);

/** 等镜像状态到位：行 2 的「来自中心」标记出来 */
const settle = async () => {
  await screen.findByRole("table");
  await screen.findByTestId("graph-central-badge-2");
};

/** 「团队共享」触发器：连接清单还在读时禁用，等到能点再回 */
const teamTrigger = (graphId: number) =>
  waitFor(() => {
    const trigger = within(rowOf(graphId)).getByRole("button", {
      name: "团队共享",
    }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(false);
    return trigger;
  });

/** 打开一行的「团队共享」菜单（先关掉上一次开着的菜单——菜单开着时页面其余部分
 *  对可访问性查询是隐藏的；pointerDown 展开 + click），回菜单项 */
async function openTeamMenu(graphId: number): Promise<HTMLElement[]> {
  const open = screen.queryByRole("menu");
  if (open !== null) {
    fireEvent.keyDown(open, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  }
  const trigger = await teamTrigger(graphId);
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  await screen.findByRole("menu");
  return screen.getAllByRole("menuitem");
}

/** 工具栏的「从团队拉取」：等到能点（连接清单读完）再回 */
const pullButton = () =>
  waitFor(() => {
    const button = screen.getByRole("button", {
      name: "从团队拉取",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    return button;
  });

const labels = (items: HTMLElement[]) => items.map((i) => i.textContent);
const disabledOf = (items: HTMLElement[], label: string) =>
  items.find((i) => i.textContent === label)?.getAttribute("aria-disabled");

const PULL_LIST = [
  entry("gl-1", "日报", 2, [], "每天早上跑"),
  entry(
    "gl-2",
    "子流程",
    1,
    [
      { nodeId: "s1", refCentralId: "gl-1", refName: "日报" },
      { nodeId: "s2", refCentralId: "gl-1", refName: "日报" },
    ],
    null,
  ),
  entry("gl-3", "另一个", 1, [
    { nodeId: "a", refCentralId: "gl-1", refName: "日报" },
  ]),
];

function stubPull(handlers: Record<string, unknown> = {}) {
  stub({
    "server:graphLibraryList": envelope(PULL_LIST),
    ...handlers,
  });
}

async function openPullDialog() {
  fireEvent.click(await pullButton());
  const dialog = await screen.findByRole("dialog", { name: "从团队拉取" });
  await within(dialog).findByTestId("central-row-gl-1");
  return dialog;
}

const centralRow = (dialog: HTMLElement, id: string) =>
  within(dialog).getByTestId(`central-row-${id}`);

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
beforeEach(() => {
  invoke.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  toast.warning.mockReset();
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

// —— 纯函数 ——

describe("libraryRowState（裁定 P-46）", () => {
  it("没有状态行、或 centralId 为空 → local", () => {
    expect(libraryRowState(undefined)).toBe("local");
    expect(libraryRowState(undefined, 9)).toBe("local");
    expect(libraryRowState(statusRow(), 9)).toBe("local");
  });

  it("镜像行四态：synced / localChanged / centralAhead / diverged", () => {
    const row = statusRow({
      centralId: "gl-1",
      centralVersion: 2,
      lastSyncedLocalVersion: 3,
      localVersion: 3,
    });
    expect(libraryRowState(row, 2)).toBe("synced");
    expect(libraryRowState(row)).toBe("synced");
    expect(libraryRowState({ ...row, localVersion: 4 }, 2)).toBe(
      "localChanged",
    );
    expect(libraryRowState({ ...row, localVersion: 4 })).toBe("localChanged");
    expect(libraryRowState(row, 5)).toBe("centralAhead");
    expect(libraryRowState({ ...row, localVersion: 4 }, 5)).toBe("diverged");
  });

  it("中心当前版本不在手（列表不可用）→ 永不 centralAhead / diverged", () => {
    const row = statusRow({
      centralId: "gl-1",
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
      localVersion: 1,
    });
    expect(libraryRowState(row)).toBe("synced");
    expect(libraryRowState(row, undefined)).toBe("synced");
  });

  it("中心版本不比镜像记录的新（相等 / 更旧）→ 不算中心有更新", () => {
    const row = statusRow({
      centralId: "gl-1",
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
      localVersion: 1,
    });
    expect(libraryRowState(row, 3)).toBe("synced");
    expect(libraryRowState(row, 2)).toBe("synced");
  });
});

describe("能力门与团队连接（裁定 P-24）", () => {
  it("上报了能力清单且不含 graphLibrary → 不支持；清单为空（未知）或含它 → 支持", () => {
    expect(graphLibraryUnsupported(["team", "caseLibrary"])).toBe(true);
    expect(graphLibraryUnsupported([])).toBe(false);
    expect(graphLibraryUnsupported(["graphLibrary"])).toBe(false);
    expect(graphLibraryUnsupported(["team", "graphLibrary"])).toBe(false);
  });

  it("团队连接取已配置成员身份且已连接者的首个（与用例页同源口径）", () => {
    const idle = { ...CONN, id: "c-idle", state: "idle" } as ConnectionView;
    const noAk = { ...CONN, id: "c-noak", memberAk: undefined };
    expect(firstTeamConnection(undefined)).toBeNull();
    expect(firstTeamConnection([])).toBeNull();
    expect(firstTeamConnection([idle, noAk])).toBeNull();
    expect(firstTeamConnection([idle, CONN])?.id).toBe("c1");
  });
});

describe("直通信封与被引用方推导（裁定 P-27）", () => {
  it("成功信封拆出 data", async () => {
    invoke.mockResolvedValue(envelope(CENTRAL));
    expect(await GraphLibraryApi.list("c1")).toEqual(CENTRAL);
    expect(invoke).toHaveBeenCalledWith("server:graphLibraryList", {}, "c1");
  });

  it("409 三键 body → GraphLibraryVersionConflictError（带中心当前版本与修改人）", async () => {
    invoke.mockResolvedValue({
      status: 409,
      body: { success: false, version: 7, lastModifiedBy: "王五" },
    });
    const error = await GraphLibraryApi.rollback("gl-1", 3, 6, "c1").catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(GraphLibraryVersionConflictError);
    expect(error).toMatchObject({ version: 7, lastModifiedBy: "王五" });
    expect(invoke).toHaveBeenCalledWith(
      "server:graphLibraryRollback",
      { graphId: "gl-1", targetVersion: 3, expectedVersion: 6 },
      "c1",
    );
  });

  it("失败信封 → GraphLibraryRequestError：status 原样、code 取 message（错误码随 message 走）", async () => {
    invoke.mockResolvedValue(failure(409, "GRAPH_LIB_IN_USE"));
    const error = await GraphLibraryApi.delete("gl-1", "c1").catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(GraphLibraryRequestError);
    expect(error).toMatchObject({ status: 409, code: "GRAPH_LIB_IN_USE" });
    expect(invoke).toHaveBeenCalledWith(
      "server:graphLibraryDelete",
      { id: "gl-1" },
      "c1",
    );
  });

  it("信封不合（没有 body / body 不是对象）→ PROTOCOL", async () => {
    invoke.mockResolvedValue({ status: 502, body: null });
    const error = await GraphLibraryApi.get("gl-1", "c1").catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(GraphLibraryRequestError);
    expect(error).toMatchObject({ status: 502, code: "PROTOCOL" });
  });

  it("api 层只抛码不抛文案：两个错误类的 message 就是码（版本冲突另带结构化字段）", () => {
    const request = new GraphLibraryRequestError(502, "GRAPH_LIB_IN_USE");
    expect(request.message).toBe("GRAPH_LIB_IN_USE");
    expect(request).toMatchObject({ status: 502, code: "GRAPH_LIB_IN_USE" });
    const conflict = new GraphLibraryVersionConflictError(7, "王五");
    expect(conflict.message).toBe("GRAPH_LIB_VERSION_CONFLICT");
    expect(conflict).toMatchObject({
      code: "GRAPH_LIB_VERSION_CONFLICT",
      version: 7,
      lastModifiedBy: "王五",
    });
    expect(GRAPH_LIB_PROTOCOL_CODE).toBe("PROTOCOL");
  });

  it("errorText：协议不符 / 乐观锁败者走文案键；其它码原样；Electron 包装的异常去壳原样", () => {
    const protocol = new GraphLibraryRequestError(502, GRAPH_LIB_PROTOCOL_CODE);
    expect(errorText(i18n.t, protocol)).toBe("团队工作流库响应不符合协议");
    expect(
      errorText(i18n.t, new GraphLibraryVersionConflictError(7, "王五")),
    ).toBe("团队里已有更新的版本（v7，王五）");
    expect(
      errorText(i18n.t, new GraphLibraryRequestError(409, "GRAPH_LIB_IN_USE")),
    ).toBe("GRAPH_LIB_IN_USE");
    const wrapped = new Error(
      "Error invoking remote method 'orchestration:graphLibraryPull': Error: 连接已断开",
    );
    expect(errorText(i18n.t, wrapped)).toBe("连接已断开");
  });

  it("errorText 在 en 下：协议不符与版本冲突都是英文，没有一个汉字", async () => {
    await i18n.changeLanguage("en-US");
    try {
      const protocol = errorText(
        i18n.t,
        new GraphLibraryRequestError(502, GRAPH_LIB_PROTOCOL_CODE),
      );
      expect(protocol).toBe(
        "The team library response does not match the protocol",
      );
      const conflict = errorText(
        i18n.t,
        new GraphLibraryVersionConflictError(7, "Li Si"),
      );
      expect(conflict).toBe(
        "The team already has a newer version (v7, by Li Si)",
      );
      expect(`${protocol} ${conflict}`).not.toMatch(/[一-鿿]/);
    } finally {
      await i18n.changeLanguage("zh-CN");
    }
  });

  it("refsJson 解析：合法 → 边数组；空 / 坏 JSON → 空数组", () => {
    const refs = [{ nodeId: "n1", refCentralId: "gl-x", refName: "X" }];
    expect(parseStoredRefs(JSON.stringify(refs))).toEqual(refs);
    expect(parseStoredRefs("[]")).toEqual([]);
    expect(parseStoredRefs(null)).toEqual([]);
    expect(parseStoredRefs("not json")).toEqual([]);
    expect(parseStoredRefs('{"a":1}')).toEqual([]);
  });

  it("被引用方的名字：从已加载的中心列表按 refCentralId 推导（自己引用自己不算）", () => {
    const list = [
      entry("gl-1", "日报", 1, [
        { nodeId: "s", refCentralId: "gl-2", refName: "子" },
      ]),
      entry("gl-2", "子", 1),
      entry("gl-3", "另一个", 1, [
        { nodeId: "a", refCentralId: "gl-1", refName: "日报" },
      ]),
      entry("gl-4", "坏数据", 1),
    ];
    list[3].refsJson = "{not json";
    expect(referrerNamesOf(list, "gl-1")).toEqual(["另一个"]);
    expect(referrerNamesOf(list, "gl-2")).toEqual(["日报"]);
    expect(referrerNamesOf(list, "gl-4")).toEqual([]);
  });
});

// —— 页面：入口与标记 ——

describe("工作流列表的团队共享面", () => {
  it("本地主机：镜像行出「来自中心」标记，纯本地行不出；状态查询带全部图 id、中心列表按连接取", async () => {
    stub();
    renderPage();
    await settle();
    expect(badgeOf(1)).toBeNull();
    for (const id of [2, 3, 4, 5]) {
      expect(badgeOf(id)?.textContent).toBe(BADGE);
      expect(badgeOf(id)?.className).toContain("bg-secondary");
    }
    expect(invoke).toHaveBeenCalledWith("orchestration:graphLibraryStatus", {
      graphIds: [1, 2, 3, 4, 5],
    });
    expect(invoke).toHaveBeenCalledWith("server:graphLibraryList", {}, "c1");
  });

  it("查询键：状态键固定（不带 id），中心列表键带连接 id", () => {
    expect(GRAPH_TEAM_STATUS_KEY).toEqual(["graphTeamLibrary", "status"]);
    expect(graphTeamCentralListKey("c1")).toEqual([
      "graphTeamLibrary",
      "centralList",
      "c1",
    ]);
  });

  it("远程主机：不出标记、不出「团队共享」菜单与「从团队拉取」，切过去之后不再取状态与中心列表", async () => {
    stub();
    renderPage();
    // 先在本地主机下把列表渲染出来（远程态的图列表走远端数据面，这里的替身只回本地通道），
    // 再切到远程主机——缓存里的镜像状态行还在，标记与菜单照样不出
    await settle();
    const statusCalls = callsOf("orchestration:graphLibraryStatus").length;
    const centralCalls = callsOf("server:graphLibraryList").length;
    act(() =>
      useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } }),
    );
    expect(screen.queryByText(BADGE)).toBeNull();
    expect(screen.queryByRole("button", { name: "团队共享" })).toBeNull();
    expect(screen.queryByRole("button", { name: "从团队拉取" })).toBeNull();
    expect(callsOf("orchestration:graphLibraryStatus")).toHaveLength(
      statusCalls,
    );
    expect(callsOf("server:graphLibraryList")).toHaveLength(centralCalls);
    // 其余行内操作照常
    expect(within(rowOf(1)).getByRole("button", { name: "运行" })).toBeTruthy();
  });

  it("一开始就在远程主机：状态与中心列表通道零调用", async () => {
    stub();
    useHostStore.setState({ activeHost: { kind: "remote", connId: "c1" } });
    renderPage();
    expect(await screen.findByText("暂无工作流")).toBeTruthy();
    expect(callsOf("orchestration:graphLibraryStatus")).toHaveLength(0);
    expect(callsOf("server:graphLibraryList")).toHaveLength(0);
    expect(callsOf("server:connectionList")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "从团队拉取" })).toBeNull();
  });

  it("行菜单按状态显隐：纯本地只有「发布到团队」", async () => {
    stub();
    renderPage();
    await settle();
    const items = await openTeamMenu(1);
    expect(labels(items)).toEqual([PUBLISH]);
    expect(disabledOf(items, PUBLISH)).toBeNull();
  });

  it("与中心一致：只有「中心版本历史」（Task 9 起已接线）", async () => {
    stub();
    renderPage();
    await settle();
    const items = await openTeamMenu(2);
    expect(labels(items)).toEqual([CENTRAL_VERSIONS]);
    expect(disabledOf(items, CENTRAL_VERSIONS)).toBeNull();
  });

  it("本地有改：「同步到团队」（Task 8 起已接线）+「中心版本历史」（Task 9 起已接线）", async () => {
    stub();
    renderPage();
    await settle();
    const items = await openTeamMenu(3);
    expect(labels(items)).toEqual([SYNC, CENTRAL_VERSIONS]);
    expect(disabledOf(items, SYNC)).toBeNull();
    expect(disabledOf(items, CENTRAL_VERSIONS)).toBeNull();
  });

  it("中心有更新：「拉取更新」（Task 8 起已接线）+「中心版本历史」（Task 9 起已接线）", async () => {
    stub();
    renderPage();
    await settle();
    const items = await openTeamMenu(4);
    expect(labels(items)).toEqual([PULL_UPDATE, CENTRAL_VERSIONS]);
    expect(disabledOf(items, PULL_UPDATE)).toBeNull();
    expect(disabledOf(items, CENTRAL_VERSIONS)).toBeNull();
  });

  it("两边都改：「同步到团队」「拉取更新」「中心版本历史」三项都在、都已接线", async () => {
    stub();
    renderPage();
    await settle();
    const items = await openTeamMenu(5);
    expect(labels(items)).toEqual([SYNC, PULL_UPDATE, CENTRAL_VERSIONS]);
    expect(disabledOf(items, SYNC)).toBeNull();
    expect(disabledOf(items, PULL_UPDATE)).toBeNull();
    expect(disabledOf(items, CENTRAL_VERSIONS)).toBeNull();
    // 三个入口的闭环各在自己的测试里：同步 / 拉取更新在 graph-sync-flow.test，
    // 中心版本历史在 graph-central-versions-dialog.test
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("中心列表取不到（旧服务端没有 graphLibrary 能力）：「中心有更新」未知——镜像行只剩本地可判的状态；中心列表通道零调用", async () => {
    stub({
      "server:connectionList": connections({
        ...CONN,
        capabilities: ["team", "caseLibrary"],
      }),
    });
    renderPage();
    await settle();
    expect(badgeOf(5)?.textContent).toBe(BADGE);
    expect(labels(await openTeamMenu(4))).toEqual([CENTRAL_VERSIONS]);
    expect(labels(await openTeamMenu(5))).toEqual([SYNC, CENTRAL_VERSIONS]);
    expect(callsOf("server:graphLibraryList")).toHaveLength(0);
  });

  it("批量模式：行内操作格不出团队菜单；标记照出", async () => {
    stub();
    renderPage();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    expect(screen.queryByRole("button", { name: "团队共享" })).toBeNull();
    expect(badgeOf(2)?.textContent).toBe(BADGE);
  });

  it("连接清单还在读：「从团队拉取」与「团队共享」触发器都禁用——点了不 toast、不开框；读完放开", async () => {
    let release!: (value: unknown) => void;
    stub({
      "server:connectionList": () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await screen.findByRole("table");
    const pull = screen.getByRole("button", {
      name: "从团队拉取",
    }) as HTMLButtonElement;
    const trigger = within(rowOf(1)).getByRole("button", {
      name: "团队共享",
    }) as HTMLButtonElement;
    expect(pull.disabled).toBe(true);
    expect(trigger.disabled).toBe(true);
    // 禁用的按钮点了没有反应：既不误报「没连接」，也不开框
    fireEvent.click(pull);
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
    // 连接清单到了：两处都放开，按钮能开框、触发器能开菜单
    await act(async () => {
      release(connections(CONN));
    });
    await waitFor(() => expect(pull.disabled).toBe(false));
    await teamTrigger(1);
    fireEvent.click(pull);
    await screen.findByRole("dialog", { name: "从团队拉取" });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("图集合变了状态查询重取一次：拉取落地多出来的新行也要有镜像状态", async () => {
    stub();
    const client = renderPage();
    await settle();
    const before = callsOf("orchestration:graphLibraryStatus").length;
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "orchestration:list") {
        return [...GRAPHS, graph(9, "刚拉下来的")];
      }
      if (channel === "orchestration:graphLibraryStatus") {
        return {
          ...STATUS,
          "9": statusRow({ ...mirror("gl-9"), localVersion: 1 }),
        };
      }
      return [];
    });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["orchestration", "graphs"] });
    });
    await screen.findByTestId("graph-row-9");
    await waitFor(() =>
      expect(
        callsOf("orchestration:graphLibraryStatus").length,
      ).toBeGreaterThan(before),
    );
    expect(invoke).toHaveBeenCalledWith("orchestration:graphLibraryStatus", {
      graphIds: [1, 2, 3, 4, 5, 9],
    });
    expect(await screen.findByTestId("graph-central-badge-9")).toBeTruthy();
  });
});

// —— 页面：发布流 ——

describe("发布到团队", () => {
  const secretHit = {
    graphId: 1,
    graphName: "纯本地",
    nodeName: "调用接口",
    nodeKind: "http",
    fieldPath: "auth.token",
    rule: "http.auth.bearer.token",
  };
  const PUBLISH_PAYLOAD = { graphId: 1, connId: "c1" };
  const CONFIRM_PAYLOAD = { graphId: 1, connId: "c1", confirmSecrets: true };

  it("没有团队连接：点「发布到团队」只 toast、不调通道", async () => {
    stub({ "server:connectionList": NO_CONNECTIONS });
    renderPage();
    await settle();
    const items = await openTeamMenu(1);
    fireEvent.click(items[0]);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(NO_CONNECTION),
    );
    expect(callsOf("orchestration:graphLibraryPublish")).toHaveLength(0);
  });

  it("旧服务端（无 graphLibrary 能力）：toast「当前服务端不支持工作流团队共享」、不调通道", async () => {
    stub({
      "server:connectionList": connections({ ...CONN, capabilities: ["team"] }),
    });
    renderPage();
    await settle();
    const items = await openTeamMenu(1);
    fireEvent.click(items[0]);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(UNSUPPORTED));
    expect(callsOf("orchestration:graphLibraryPublish")).toHaveLength(0);
  });

  it("needSecretConfirm → 打开发布确认对话框（不提示、不清状态）；取消关框不调 ConfirmPublish", async () => {
    stub({
      "orchestration:graphLibraryPublish": { needSecretConfirm: [secretHit] },
    });
    renderPage();
    await settle();
    const items = await openTeamMenu(1);
    fireEvent.click(items[0]);
    const dialog = await screen.findByRole("dialog", {
      name: "发布到团队：确认内嵌密钥",
    });
    expect(invoke).toHaveBeenCalledWith(
      "orchestration:graphLibraryPublish",
      PUBLISH_PAYLOAD,
    );
    expect(within(dialog).getByText("HTTP 节点「调用接口」")).toBeTruthy();
    expect(within(dialog).getByText("auth.token")).toBeTruthy();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(callsOf("orchestration:graphLibraryConfirmPublish")).toHaveLength(0);
  });

  it("全勾后「确认并发布」→ ConfirmPublish { graphId, connId, confirmSecrets: true } → published：提示、关框、图列表与状态重取", async () => {
    stub({
      "orchestration:graphLibraryPublish": { needSecretConfirm: [secretHit] },
      "orchestration:graphLibraryConfirmPublish": {
        published: [{ localId: 1, centralId: "gl-1" }],
        reused: [],
      },
    });
    renderPage();
    await settle();
    const items = await openTeamMenu(1);
    fireEvent.click(items[0]);
    const dialog = await screen.findByRole("dialog", {
      name: "发布到团队：确认内嵌密钥",
    });
    const statusBefore = callsOf("orchestration:graphLibraryStatus").length;
    const listBefore = callsOf("orchestration:list").length;
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(
      await waitFor(() => {
        const button = within(dialog).getByRole("button", {
          name: "确认并发布",
        }) as HTMLButtonElement;
        expect(button.disabled).toBe(false);
        return button;
      }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        "orchestration:graphLibraryConfirmPublish",
        CONFIRM_PAYLOAD,
      ),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("已发布到团队：1 个工作流"),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(
        callsOf("orchestration:graphLibraryStatus").length,
      ).toBeGreaterThan(statusBefore),
    );
    await waitFor(() =>
      expect(callsOf("orchestration:list").length).toBeGreaterThan(listBefore),
    );
  });

  it("published（复用同内容条目）直接提示、不开对话框；状态重取", async () => {
    stub({
      "orchestration:graphLibraryPublish": {
        published: [{ localId: 1, centralId: "gl-1" }],
        reused: [{ localId: 3, centralId: "gl-3" }],
      },
    });
    renderPage();
    await settle();
    const statusBefore = callsOf("orchestration:graphLibraryStatus").length;
    const items = await openTeamMenu(1);
    fireEvent.click(items[0]);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "已发布到团队：2 个工作流（其中 1 个复用了团队里已有的同内容条目）",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(
        callsOf("orchestration:graphLibraryStatus").length,
      ).toBeGreaterThan(statusBefore),
    );
  });

  it("发布 toast 的计数把复用的也算进去（终审修复波 C14）：根条目被复用（published 为空）时不说「已发布：0 个」", async () => {
    stub({
      "orchestration:graphLibraryPublish": {
        published: [],
        reused: [{ localId: 1, centralId: "gl-1" }],
      },
    });
    renderPage();
    await settle();
    fireEvent.click((await openTeamMenu(1))[0]);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "已发布到团队：1 个工作流（其中 1 个复用了团队里已有的同内容条目）",
      ),
    );
  });

  it("blocked：按码提示、名字用「、」拼接、不开对话框；状态同样重取（阻断前可能已有镜像列写入）", async () => {
    stub({
      "orchestration:graphLibraryPublish": {
        blocked: { code: "GRAPH_LIB_NAME_TAKEN", names: ["日报", "周报"] },
      },
    });
    renderPage();
    await settle();
    const statusBefore = callsOf("orchestration:graphLibraryStatus").length;
    const items = await openTeamMenu(1);
    fireEvent.click(items[0]);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "团队里已有同名工作流，请改名后重试：日报、周报",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(
        callsOf("orchestration:graphLibraryStatus").length,
      ).toBeGreaterThan(statusBefore),
    );
  });

  it("阻断码各有文案：闭包缺失 / 成环 / 子图冲突 / 子图未发布 / 条目不存在", async () => {
    const cases = [
      {
        code: "GRAPH_LIB_CLOSURE_MISSING",
        names: ["「主流程」 › 「调子流程」"],
        text: "引用的本地图已不在，无法发布：「主流程」 › 「调子流程」",
      },
      {
        code: "GRAPH_LIB_CLOSURE_CYCLE",
        names: ["甲", "乙"],
        text: "工作流之间循环引用，无法发布：甲、乙",
      },
      {
        code: "GRAPH_LIB_SUBGRAPH_CONFLICT",
        names: ["子"],
        text: "引用的子工作流在团队里已被他人更新，请先同步或拉取它：子",
      },
      {
        code: "GRAPH_LIB_SUBGRAPH_UNPUBLISHED",
        names: ["子"],
        text: "引用的子工作流还没有发布到团队：子",
      },
      {
        code: "GRAPH_LIB_NOT_FOUND",
        names: ["gl-9"],
        text: "团队条目已不存在：gl-9",
      },
    ];
    let index = 0;
    stub({
      "orchestration:graphLibraryPublish": () => {
        const current = cases[index];
        index += 1;
        return Promise.resolve({
          blocked: { code: current.code, names: current.names },
        });
      },
    });
    renderPage();
    await settle();
    for (const current of cases) {
      const items = await openTeamMenu(1);
      fireEvent.click(items[0]);
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(current.text),
      );
    }
    expect(toast.error).toHaveBeenCalledTimes(cases.length);
  });

  it("通道抛错（第二波子图同步失败，部分写入）：提示错误信息、同样失效图列表与状态", async () => {
    stub({
      "orchestration:graphLibraryPublish": () =>
        Promise.reject(
          new Error(
            "Error invoking remote method 'orchestration:graphLibraryPublish': Error: 团队工作流库同步失败：版本冲突",
          ),
        ),
    });
    renderPage();
    await settle();
    const statusBefore = callsOf("orchestration:graphLibraryStatus").length;
    const listBefore = callsOf("orchestration:list").length;
    const items = await openTeamMenu(1);
    fireEvent.click(items[0]);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "发布失败：团队工作流库同步失败：版本冲突",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(
        callsOf("orchestration:graphLibraryStatus").length,
      ).toBeGreaterThan(statusBefore),
    );
    await waitFor(() =>
      expect(callsOf("orchestration:list").length).toBeGreaterThan(listBefore),
    );
  });

  it("发布在途：再点一次不发第二个请求", async () => {
    let release!: (value: unknown) => void;
    stub({
      "orchestration:graphLibraryPublish": () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await settle();
    fireEvent.click((await openTeamMenu(1))[0]);
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryPublish")).toHaveLength(1),
    );
    fireEvent.click((await openTeamMenu(1))[0]);
    expect(callsOf("orchestration:graphLibraryPublish")).toHaveLength(1);
    await act(async () => {
      release({ published: [], reused: [] });
    });
  });
});

// —— 页面：拉取对话框 ——

describe("从团队拉取（中心库浏览）", () => {
  it("工具栏按钮打开对话框：列表来自直通信封（名称 / 描述 / 版本 / 修改人 / 时间）", async () => {
    stubPull();
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    expect(invoke).toHaveBeenCalledWith("server:graphLibraryList", {}, "c1");
    const row = centralRow(dialog, "gl-1");
    expect(within(row).getByText("日报")).toBeTruthy();
    expect(within(row).getByText("每天早上跑")).toBeTruthy();
    expect(within(row).getByText("v2")).toBeTruthy();
    expect(within(row).getByText("李四")).toBeTruthy();
    expect(within(row).getByText(formatDateTime(ISO))).toBeTruthy();
    expect(within(row).getByRole("button", { name: /^拉取「/ })).toBeTruthy();
    expect(within(row).getByRole("button", { name: /^删除「/ })).toBeTruthy();
    expect(within(dialog).getAllByTestId(/^central-row-/)).toHaveLength(3);
  });

  it("没有团队连接：点「从团队拉取」只 toast、不开框、不调直通", async () => {
    stubPull({ "server:connectionList": NO_CONNECTIONS });
    renderPage();
    await screen.findByRole("table");
    fireEvent.click(await pullButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(NO_CONNECTION),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(callsOf("server:graphLibraryList")).toHaveLength(0);
  });

  it("开框后连接掉线：对话框按闸卸掉、pullOpen 复位——连接回来不会不请自来地重新弹出（修复波后续 C4）", async () => {
    let online = true;
    stubPull({
      "server:connectionList": () =>
        online ? connections(CONN) : NO_CONNECTIONS,
    });
    const client = renderPage();
    await screen.findByRole("table");
    await openPullDialog();
    expect(screen.getByRole("dialog", { name: "从团队拉取" })).toBeTruthy();
    // 掉线：连接清单重取成「没有连接」→ 页面按闸卸掉对话框（不经 closePull）
    online = false;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["server", "connections"] });
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 连接回来：按钮照常能点，对话框不重新弹出
    online = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["server", "connections"] });
    });
    await pullButton();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("旧服务端：toast「当前服务端不支持工作流团队共享」、不开框", async () => {
    stubPull({
      "server:connectionList": connections({ ...CONN, capabilities: ["team"] }),
    });
    renderPage();
    await screen.findByRole("table");
    fireEvent.click(await pullButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(UNSUPPORTED));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(callsOf("server:graphLibraryList")).toHaveLength(0);
  });

  it("列表读取失败：出原因与「重试」，重试重新拉列表", async () => {
    // 列表页自己的那次取数 + 开框时的重取都失败，对话框里出读取失败；点「重试」第三次才成功
    let attempts = 0;
    stubPull({
      "server:graphLibraryList": () => {
        attempts += 1;
        return attempts < 3
          ? Promise.resolve(failure(500, "数据库不可用"))
          : Promise.resolve(envelope(PULL_LIST));
      },
    });
    renderPage();
    await screen.findByRole("table");
    fireEvent.click(await pullButton());
    const dialog = await screen.findByRole("dialog", { name: "从团队拉取" });
    expect(
      await within(dialog).findByText("团队工作流库读取失败：数据库不可用"),
    ).toBeTruthy();
    expect(attempts).toBe(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "重试" }));
    await within(dialog).findByTestId("central-row-gl-1");
    expect(attempts).toBe(3);
  });

  it("中心库为空：出空态", async () => {
    stubPull({ "server:graphLibraryList": envelope([]) });
    renderPage();
    await screen.findByRole("table");
    fireEvent.click(await pullButton());
    const dialog = await screen.findByRole("dialog", { name: "从团队拉取" });
    expect(
      await within(dialog).findByText("团队工作流库还是空的"),
    ).toBeTruthy();
  });

  it("信封不合（body 不是对象）：读取失败的原因是协议不符的文案；切到 en 是英文、没有一个汉字", async () => {
    stubPull({ "server:graphLibraryList": { status: 502, body: null } });
    renderPage();
    await screen.findByRole("table");
    fireEvent.click(await pullButton());
    const dialog = await screen.findByRole("dialog", { name: "从团队拉取" });
    expect(
      await within(dialog).findByText(
        "团队工作流库读取失败：团队工作流库响应不符合协议",
      ),
    ).toBeTruthy();
    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
    expect(
      await within(dialog).findByText(
        "Failed to load the team workflow library: The team library response does not match the protocol",
      ),
    ).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/[一-鿿]/);
    await act(async () => {
      await i18n.changeLanguage("zh-CN");
    });
  });

  it("拉取在途：所有「拉取」禁用（守卫全局），只有被点的那一行转圈", async () => {
    let release!: (value: unknown) => void;
    stubPull({
      "orchestration:graphLibraryPull": () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    const pullOf = (id: string) =>
      within(centralRow(dialog, id)).getByRole("button", {
        name: /^拉取「/,
      }) as HTMLButtonElement;
    fireEvent.click(pullOf("gl-2"));
    await waitFor(() =>
      expect(pullOf("gl-2").getAttribute("aria-busy")).toBe("true"),
    );
    expect(pullOf("gl-1").getAttribute("aria-busy")).toBeNull();
    expect(pullOf("gl-3").getAttribute("aria-busy")).toBeNull();
    for (const id of ["gl-1", "gl-2", "gl-3"]) {
      expect(pullOf(id).disabled).toBe(true);
    }
    await act(async () => {
      release({
        pulled: [{ localId: 9, centralId: "gl-2", created: true }],
        rebind: [],
      });
    });
    await waitFor(() => expect(pullOf("gl-1").disabled).toBe(false));
    expect(pullOf("gl-2").getAttribute("aria-busy")).toBeNull();
  });

  it("拉取成功：摘要（新建 / 更新计数）+ 重绑清单逐项（命中 / 缺失 / 本机路径）；图列表与状态重取", async () => {
    const rebind = (over: object) => ({
      graphId: 9,
      graphName: "日报",
      nodeName: "写稿",
      nodeKind: "llm",
      kind: "model",
      refId: 3,
      hit: true,
      ...over,
    });
    stubPull({
      "orchestration:graphLibraryPull": {
        pulled: [
          { localId: 9, centralId: "gl-1", created: true },
          { localId: 10, centralId: "gl-2", created: false },
        ],
        rebind: [
          rebind({}),
          rebind({ kind: "model", refId: 7, hit: false }),
          rebind({
            nodeName: "调接口",
            nodeKind: "http",
            kind: "provider",
            refId: 5,
            hit: true,
          }),
          rebind({
            nodeName: "传文件",
            nodeKind: "http",
            kind: "localPath",
            refId: null,
            hit: false,
          }),
        ],
      },
    });
    renderPage();
    await screen.findByRole("table");
    const listBefore = callsOf("orchestration:list").length;
    const statusBefore = callsOf("orchestration:graphLibraryStatus").length;
    const dialog = await openPullDialog();
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^拉取「/,
      }),
    );
    expect(invoke).toHaveBeenCalledWith("orchestration:graphLibraryPull", {
      centralId: "gl-1",
      connId: "c1",
    });
    expect(
      await within(dialog).findByText("已拉取 2 个工作流（新建 1 / 更新 1）"),
    ).toBeTruthy();
    expect(within(dialog).getByText("这些节点需要核对 / 重绑")).toBeTruthy();
    const items = within(dialog).getAllByTestId(/^rebind-item-/);
    expect(items).toHaveLength(4);
    expect(within(items[0]).getByText("日报 › 写稿 › 模型 › #3")).toBeTruthy();
    expect(
      within(items[0]).getByText("本地存在同 id，请核对是否同一模型或数据源"),
    ).toBeTruthy();
    expect(within(items[1]).getByText("日报 › 写稿 › 模型 › #7")).toBeTruthy();
    expect(within(items[1]).getByText("本地不存在，请重绑")).toBeTruthy();
    expect(
      within(items[2]).getByText("日报 › 调接口 › 服务商 › #5"),
    ).toBeTruthy();
    expect(
      within(items[2]).getByText("本地存在同 id，请核对是否同一模型或数据源"),
    ).toBeTruthy();
    // 本机路径项没有本地 id：不出「#—」这一段
    expect(within(items[3]).getByText("日报 › 传文件 › 本机路径")).toBeTruthy();
    expect(items[3].textContent).not.toContain("#");
    expect(
      within(items[3]).getByText("本机绝对路径在他人的机器上无意义，请改写"),
    ).toBeTruthy();
    await waitFor(() =>
      expect(callsOf("orchestration:list").length).toBeGreaterThan(listBefore),
    );
    await waitFor(() =>
      expect(
        callsOf("orchestration:graphLibraryStatus").length,
      ).toBeGreaterThan(statusBefore),
    );
  });

  it("拉取成功且没有要重绑的节点：出「没有需要重绑的节点」", async () => {
    stubPull({
      "orchestration:graphLibraryPull": {
        pulled: [{ localId: 9, centralId: "gl-1", created: true }],
        rebind: [],
      },
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^拉取「/,
      }),
    );
    expect(
      await within(dialog).findByText("已拉取 1 个工作流（新建 1 / 更新 0）"),
    ).toBeTruthy();
    expect(await within(dialog).findByText("没有需要重绑的节点")).toBeTruthy();
  });

  it("拉取被阻断：toast 按码带名字；拉取抛错：toast 带原因", async () => {
    let outcome: unknown = {
      blocked: { code: "GRAPH_LIB_CLOSURE_MISSING", names: ["日报 › 子流程"] },
    };
    stubPull({
      "orchestration:graphLibraryPull": () => {
        if (outcome instanceof Error) return Promise.reject(outcome);
        return Promise.resolve(outcome);
      },
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    const pullButton = within(centralRow(dialog, "gl-1")).getByRole("button", {
      name: /^拉取「/,
    });
    fireEvent.click(pullButton);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "团队里缺少被引用的工作流，无法拉取：日报 › 子流程",
      ),
    );
    outcome = new Error(
      "Error invoking remote method 'orchestration:graphLibraryPull': Error: 连接已断开",
    );
    fireEvent.click(pullButton);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("拉取失败：连接已断开"),
    );
  });

  it("删除：确认框 → server:graphLibraryDelete；成功提示并重取中心列表", async () => {
    stubPull({ "server:graphLibraryDelete": envelope(null) });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    const listBefore = callsOf("server:graphLibraryList").length;
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^删除「/,
      }),
    );
    const alert = await screen.findByRole("alertdialog", {
      name: "删除中心工作流？",
    });
    expect(within(alert).getByText(/团队里的「日报」会被删除/)).toBeTruthy();
    // 取消：不调通道
    fireEvent.click(within(alert).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(callsOf("server:graphLibraryDelete")).toHaveLength(0);
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^删除「/,
      }),
    );
    const again = await screen.findByRole("alertdialog", {
      name: "删除中心工作流？",
    });
    fireEvent.click(within(again).getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        "server:graphLibraryDelete",
        { id: "gl-1" },
        "c1",
      ),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("已删除中心工作流「日报」"),
    );
    await waitFor(() =>
      expect(callsOf("server:graphLibraryList").length).toBeGreaterThan(
        listBefore,
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("删除被引用（409 IN_USE）：从已加载的列表推导引用方名字并提示", async () => {
    stubPull({ "server:graphLibraryDelete": failure(409, "GRAPH_LIB_IN_USE") });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    const listCallsAfterOpen = callsOf("server:graphLibraryList").length;
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^删除「/,
      }),
    );
    const alert = await screen.findByRole("alertdialog", {
      name: "删除中心工作流？",
    });
    fireEvent.click(within(alert).getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "被以下工作流引用，不能删除：子流程、另一个",
      ),
    );
    // 被引用拒删：中心列表没有变，不重取（打开对话框时的那次重取之后没有新的）
    expect(callsOf("server:graphLibraryList")).toHaveLength(listCallsAfterOpen);
  });

  it("删除越权 403 → 专用提示；条目已不在 404 → 专用提示", async () => {
    let outcome: unknown = failure(
      403,
      "无权删除该工作流（仅创建者本人或 owner）",
    );
    stubPull({
      "server:graphLibraryDelete": () => Promise.resolve(outcome),
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    const confirmDelete = async () => {
      fireEvent.click(
        within(centralRow(dialog, "gl-1")).getByRole("button", {
          name: /^删除「/,
        }),
      );
      const alert = await screen.findByRole("alertdialog", {
        name: "删除中心工作流？",
      });
      fireEvent.click(within(alert).getByRole("button", { name: "删除" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    };
    await confirmDelete();
    expect(toast.error).toHaveBeenLastCalledWith(
      "无权删除该中心条目（仅创建者或 owner）",
    );
    outcome = failure(404, "GRAPH_LIB_NOT_FOUND");
    await confirmDelete();
    expect(toast.error).toHaveBeenLastCalledWith("中心条目已不存在");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("删除的其它失败：toast 带原因", async () => {
    stubPull({ "server:graphLibraryDelete": failure(500, "数据库不可用") });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^删除「/,
      }),
    );
    const alert = await screen.findByRole("alertdialog", {
      name: "删除中心工作流？",
    });
    fireEvent.click(within(alert).getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("删除失败：数据库不可用"),
    );
  });
});

// —— 终审修复波 C（渲染层） ——

describe("错误码映射（裁定 P-64，终审修复波 C7）", () => {
  const wrapped = (code: string) =>
    new Error(
      `Error invoking remote method 'orchestration:graphLibraryPull': Error: ${code}`,
    );

  it("八个码各走文案键：编排口抛的码去壳后匹配，直通的取 code；其它码原样", () => {
    expect(errorText(i18n.t, wrapped("GRAPH_LIB_ALREADY_MIRRORED"))).toBe(
      "这个工作流已经是团队条目的镜像，不用再发布",
    );
    expect(errorText(i18n.t, wrapped("GRAPH_LIB_NOT_MIRROR"))).toBe(
      "这个工作流没有关联的团队条目，请刷新列表后重试",
    );
    expect(
      errorText(i18n.t, wrapped("GRAPH_LIB_LOCAL_CHANGED_DURING_PULL")),
    ).toBe("拉取期间本地工作流有改动，请重试");
    expect(
      errorText(
        i18n.t,
        new GraphLibraryRequestError(404, "GRAPH_LIB_NOT_FOUND"),
      ),
    ).toBe("团队里的这条已经不在了");
    expect(errorText(i18n.t, wrapped("GRAPH_LIB_NOT_FOUND"))).toBe(
      "团队里的这条已经不在了",
    );
    // 修复波后续（裁定 P-66）：落地前整组校验抛的码（编排口）与闭包有环（直通 409 的 message）
    expect(errorText(i18n.t, wrapped("GRAPH_LIB_CLOSURE_INVALID_GRAPH"))).toBe(
      "团队里的工作流内容不合法，无法拉取。",
    );
    expect(
      errorText(
        i18n.t,
        new GraphLibraryRequestError(409, "GRAPH_LIB_CLOSURE_CYCLE"),
      ),
    ).toBe("团队工作流之间有循环引用。");
    expect(errorText(i18n.t, wrapped("GRAPH_LIB_CLOSURE_CYCLE"))).toBe(
      "团队工作流之间有循环引用。",
    );
    // 修复波后续 C3：回滚撞名（直通 409 的 message 即码）与 400 兜底（字面量）
    expect(
      errorText(
        i18n.t,
        new GraphLibraryRequestError(409, "GRAPH_LIB_NAME_TAKEN"),
      ),
    ).toBe("团队里已经有同名的工作流。");
    expect(errorText(i18n.t, wrapped("GRAPH_LIB_NAME_TAKEN"))).toBe(
      "团队里已经有同名的工作流。",
    );
    expect(errorText(i18n.t, wrapped("Bad Request Exception"))).toBe(
      "请求内容不合法：名字或描述过长、工作流过大，或一次带的引用太多。",
    );
    expect(errorText(i18n.t, new Error("Bad Request Exception"))).toBe(
      "请求内容不合法：名字或描述过长、工作流过大，或一次带的引用太多。",
    );
    // 不是以码为消息的不受影响
    expect(
      errorText(i18n.t, new GraphLibraryRequestError(409, "GRAPH_LIB_IN_USE")),
    ).toBe("GRAPH_LIB_IN_USE");
    expect(
      errorText(
        i18n.t,
        new Error("Error invoking remote method 'x': Error: 连接已断开"),
      ),
    ).toBe("连接已断开");
  });

  it("带后缀的码按 `${code}: ` 前缀匹配（修复波后续 C3）：主进程整组校验抛的 `GRAPH_LIB_CLOSURE_INVALID_GRAPH: 中心条目 <名>（<id>）: <原因>` → 人话，不含裸码与条目名", () => {
    const suffixed = wrapped(
      'GRAPH_LIB_CLOSURE_INVALID_GRAPH: 中心条目 主流程（gl-1）: nodes[0].kind: Invalid input: expected one of "llm"|"http"',
    );
    const text = failedText(i18n.t, `${TEAM_KEYS}.pull.pullFailed`, suffixed);
    expect(text).toBe("拉取失败：团队里的工作流内容不合法，无法拉取。");
    expect(text).not.toContain("GRAPH_LIB_");
    expect(text).not.toContain("主流程");
    expect(text).not.toContain("gl-1");
    // 别的码同样认前缀
    expect(
      errorText(
        i18n.t,
        wrapped("GRAPH_LIB_LOCAL_CHANGED_DURING_PULL: 第 3 张图"),
      ),
    ).toBe("拉取期间本地工作流有改动，请重试");
    // 不在码表的带后缀消息：原样给（去壳后），不误认
    expect(errorText(i18n.t, wrapped("GRAPH_LIB_IN_USE: 中心条目 x"))).toBe(
      "GRAPH_LIB_IN_USE: 中心条目 x",
    );
    // 分隔符不对（没有 `: `）不算前缀
    expect(errorText(i18n.t, wrapped("GRAPH_LIB_CLOSURE_INVALID_GRAPHX"))).toBe(
      "GRAPH_LIB_CLOSURE_INVALID_GRAPHX",
    );
  });

  it("en 下八个码都是英文、没有一个汉字", async () => {
    await i18n.changeLanguage("en-US");
    try {
      const texts = [
        errorText(i18n.t, wrapped("GRAPH_LIB_ALREADY_MIRRORED")),
        errorText(i18n.t, wrapped("GRAPH_LIB_NOT_MIRROR")),
        errorText(i18n.t, wrapped("GRAPH_LIB_LOCAL_CHANGED_DURING_PULL")),
        errorText(
          i18n.t,
          new GraphLibraryRequestError(404, "GRAPH_LIB_NOT_FOUND"),
        ),
        errorText(i18n.t, wrapped("GRAPH_LIB_CLOSURE_INVALID_GRAPH")),
        errorText(
          i18n.t,
          new GraphLibraryRequestError(409, "GRAPH_LIB_CLOSURE_CYCLE"),
        ),
        errorText(
          i18n.t,
          new GraphLibraryRequestError(409, "GRAPH_LIB_NAME_TAKEN"),
        ),
        errorText(i18n.t, wrapped("Bad Request Exception")),
      ];
      expect(texts[3]).toBe("This entry is no longer in the team library");
      expect(texts[4]).toBe(
        "A workflow in the team library is invalid and can't be pulled.",
      );
      expect(texts[5]).toBe(
        "The team workflows reference each other in a cycle.",
      );
      expect(texts[6]).toBe(
        "A workflow with this name already exists in the team library.",
      );
      expect(texts[7]).toBe(
        "The request is invalid: a name or description is too long, the workflow is too large, or too many references were sent at once.",
      );
      expect(texts.join(" ")).not.toMatch(/[一-鿿]/);
    } finally {
      await i18n.changeLanguage("zh-CN");
    }
  });

  it("拉取通道抛「拉取期间本地有改动」：toast 出人话而不是裸码", async () => {
    stubPull({
      "orchestration:graphLibraryPull": () =>
        Promise.reject(wrapped("GRAPH_LIB_LOCAL_CHANGED_DURING_PULL")),
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^拉取「/,
      }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "拉取失败：拉取期间本地工作流有改动，请重试",
      ),
    );
  });

  it("拉取通道抛「落地前整组校验不合法」：toast 出人话而不是裸码", async () => {
    stubPull({
      "orchestration:graphLibraryPull": () =>
        Promise.reject(wrapped("GRAPH_LIB_CLOSURE_INVALID_GRAPH")),
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^拉取「/,
      }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "拉取失败：团队里的工作流内容不合法，无法拉取。",
      ),
    );
    expect(
      toast.error.mock.calls.some((call) =>
        String(call[0]).includes("GRAPH_LIB_CLOSURE_INVALID_GRAPH"),
      ),
    ).toBe(false);
  });

  it("拉取通道抛主进程整组校验那种带后缀的码（`GRAPH_LIB_CLOSURE_INVALID_GRAPH: 中心条目 …（gl-1）: …`）：toast 出人话，不含裸码与条目名（修复波后续 C3）", async () => {
    stubPull({
      "orchestration:graphLibraryPull": () =>
        Promise.reject(
          wrapped(
            "GRAPH_LIB_CLOSURE_INVALID_GRAPH: 中心条目 未镜像（gl-1）: nodes[0].kind: Invalid input",
          ),
        ),
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    fireEvent.click(
      within(centralRow(dialog, "gl-1")).getByRole("button", {
        name: /^拉取「/,
      }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "拉取失败：团队里的工作流内容不合法，无法拉取。",
      ),
    );
    for (const call of toast.error.mock.calls) {
      expect(String(call[0])).not.toContain("GRAPH_LIB_");
      expect(String(call[0])).not.toContain("未镜像");
    }
  });

  it("发布通道抛服务端 400 的字面量 Bad Request Exception（DTO 长度上限）：toast 出人话（修复波后续 C3）", async () => {
    stub({
      "orchestration:graphLibraryPublish": () =>
        Promise.reject(wrapped("Bad Request Exception")),
    });
    renderPage();
    await settle();
    fireEvent.click((await openTeamMenu(1))[0]);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "发布失败：请求内容不合法：名字或描述过长、工作流过大，或一次带的引用太多。",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("镜像状态不可用时的「发布到团队」（终审修复波 C9）", () => {
  const REASON =
    "还没拿到本机工作流的镜像状态，暂时不能发布：这一行可能已经是团队条目的镜像。";

  it("状态查询没回：每一行的「发布到团队」aria-disabled + title 说明原因；点了只 toast 原因、不调通道；状态到了放开", async () => {
    let release!: (value: unknown) => void;
    stub({
      "orchestration:graphLibraryStatus": () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await screen.findByRole("table");
    // 状态不在手：镜像行也看起来像本地行——行 2 的菜单里也是「发布到团队」，禁用
    for (const id of [1, 2]) {
      const items = await openTeamMenu(id);
      expect(labels(items)).toEqual([PUBLISH]);
      expect(items[0].getAttribute("aria-disabled")).toBe("true");
      expect(items[0].getAttribute("title")).toBe(REASON);
    }
    const menu = screen.getByRole("menu");
    fireEvent.click(within(menu).getAllByRole("menuitem")[0]);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(REASON));
    expect(callsOf("orchestration:graphLibraryPublish")).toHaveLength(0);
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await act(async () => {
      release(STATUS);
    });
    const items = await openTeamMenu(1);
    expect(items[0].getAttribute("aria-disabled")).toBeNull();
    expect(items[0].getAttribute("title")).toBeNull();
    expect(labels(await openTeamMenu(2))).toEqual([CENTRAL_VERSIONS]);
  });
});

describe("编辑器保存 → 回列表（终审修复波 C12）", () => {
  it("缓存里有陈旧的镜像状态：回列表重新挂载两次状态调用，行菜单按新状态出「同步到团队」", async () => {
    let localVersion = 1;
    stub({
      "orchestration:graphLibraryStatus": () => ({
        ...STATUS,
        "2": statusRow({ ...mirror("gl-2"), localVersion }),
      }),
    });
    const client = renderPage();
    await settle();
    expect(labels(await openTeamMenu(2))).toEqual([CENTRAL_VERSIONS]);
    // 进编辑器（列表卸载）→ 保存：本地 version +1 → 回列表：同一份查询缓存、重新挂载
    cleanup();
    localVersion = 2;
    const before = callsOf("orchestration:graphLibraryStatus").length;
    mountPage(client);
    await screen.findByRole("table");
    await screen.findByTestId("graph-central-badge-2");
    // 陈旧缓存：挂载本身按 refetchOnMount 发一次，图集合的副作用再取消重发一次——两次
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryStatus").length).toBe(
        before + 2,
      ),
    );
    expect(labels(await openTeamMenu(2))).toEqual([SYNC, CENTRAL_VERSIONS]);
  });
});

describe("空列表时的「从团队拉取」（终审修复波 C1）", () => {
  const PULL_CHANNEL = "orchestration:graphLibraryPull";

  it("空列表 + 有连接：点按钮就开框（零本地图 = 合法的未镜像，「拉取」可用）；拉取落地后页面从引导页切到表格、对话框仍开着并显示结果；关闭后焦点回工具栏那颗按钮", async () => {
    let pulled = false;
    stub({
      "orchestration:list": () => (pulled ? [graph(9, "刚拉下来的")] : []),
      "orchestration:graphLibraryStatus": () =>
        pulled
          ? { "9": statusRow({ ...mirror("gl-9"), localVersion: 1 }) }
          : {},
      "server:graphLibraryList": envelope([entry("gl-9", "团队工作流", 2)]),
      [PULL_CHANNEL]: () => {
        pulled = true;
        return {
          pulled: [
            { localId: 9, centralId: "gl-9", created: true, aligned: false },
          ],
          rebind: [],
        };
      },
    });
    renderPage();
    expect(await screen.findByText("暂无工作流")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(await pullButton());
    const dialog = await screen.findByRole("dialog", { name: "从团队拉取" });
    const pull = within(dialog).getByRole("button", {
      name: /^拉取「/,
    }) as HTMLButtonElement;
    expect(pull.disabled).toBe(false);
    expect(within(dialog).queryByRole("status")).toBeNull();
    fireEvent.click(pull);
    expect(
      await within(dialog).findByText("已拉取 1 个工作流（新建 1 / 更新 0）"),
    ).toBeTruthy();
    // 对话框开着时页面其余部分对可访问性查询是隐藏的：按 testid 找表格里的新行
    await screen.findByTestId("graph-row-9");
    expect(screen.queryByText("暂无工作流")).toBeNull();
    // 对话框仍开着（没有被空态 → 表格的切换卸掉）、结果可见
    expect(screen.getByRole("dialog", { name: "从团队拉取" })).toBeTruthy();
    expect(within(dialog).getByTestId("pull-result")).toBeTruthy();
    // 关闭：焦点回工具栏的「从团队拉取」（空态那颗已随引导页卸载，ref 指向新的那颗）
    const toolbarButton = screen.getByRole("button", {
      name: "从团队拉取",
      hidden: true,
    }) as HTMLButtonElement;
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(toolbarButton));
  });

  it("空列表、没连接：按钮点了只 toast；列表之后变非空也不会不请自来地弹出对话框（pullOpen 不粘住）", async () => {
    let graphs: unknown[] = [];
    stub({
      "orchestration:list": () => graphs,
      "server:connectionList": NO_CONNECTIONS,
    });
    const client = renderPage();
    expect(await screen.findByText("暂无工作流")).toBeTruthy();
    fireEvent.click(await pullButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(NO_CONNECTION),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    graphs = [graph(1, "纯本地", 3)];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["orchestration", "graphs"] });
    });
    await screen.findByRole("table");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

// —— 守卫 ——

const ELECTRON_SOURCE = path.resolve(
  import.meta.dirname,
  "../../electron/domains/ai/orchestration/graph-team-library.ts",
);
const RULE_ID_PATTERN = /\brule:\s*"([^"]+)"/g;

/** 按点路径取嵌套文案 */
function labelAt(tree: unknown, dotted: string): unknown {
  return dotted
    .split(".")
    .reduce<unknown>(
      (node, key) =>
        node !== null && typeof node === "object"
          ? (node as Record<string, unknown>)[key]
          : undefined,
      tree,
    );
}

describe("密钥规则文案守卫（裁定 P-37）", () => {
  const ruleIds = [
    ...readFileSync(ELECTRON_SOURCE, "utf8").matchAll(RULE_ID_PATTERN),
  ].map((m) => m[1]);

  it("主进程密钥清单里读得到 rule 键（守卫自带牙：恰 12 个、互不重复）", () => {
    expect(ruleIds).toHaveLength(12);
    expect(new Set(ruleIds).size).toBe(12);
    expect(ruleIds).toContain("http.auth.basic.password");
    expect(ruleIds).toContain("database.direct.password");
  });

  it.each([
    ["zh-CN", zhChat.orchestration.team],
    ["en-US", enChat.orchestration.team],
  ])("%s：每个 rule 键都有非空文案", (_locale, team) => {
    for (const rule of ruleIds) {
      const label = labelAt(team.secretRule, rule);
      expect(label, rule).toBeTypeOf("string");
      expect((label as string).length, rule).toBeGreaterThan(0);
    }
  });
});

describe("两份 chat.json 的 orchestration.team 键树一致", () => {
  function keyTree(node: unknown, prefix = ""): string[] {
    if (node === null || typeof node !== "object") return [prefix];
    return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
      keyTree(v, prefix ? `${prefix}.${k}` : k),
    );
  }

  it("zh-CN 与 en-US 的叶子键集合相同、都没有空串", () => {
    const zh = keyTree(zhChat.orchestration.team).sort();
    const en = keyTree(enChat.orchestration.team).sort();
    expect(en).toEqual(zh);
    expect(zh.length).toBeGreaterThan(40);
  });

  it("叶子文案没有首尾空白（间距靠样式给，不靠字符串里的空格；listSep 是分隔符本身，除外）", () => {
    for (const tree of [zhChat.orchestration.team, enChat.orchestration.team]) {
      for (const key of keyTree(tree)) {
        const leaf = labelAt(tree, key);
        if (typeof leaf === "string" && key !== "listSep") {
          expect(leaf, key).toBe(leaf.trim());
        }
      }
    }
  });
});

describe("团队共享的文案键前缀只有一处声明（DRY）", () => {
  it('orchestration 源码里 "chat:orchestration.team" 字面量只在 lib/graph-team-messages 出现一次', () => {
    const root = path.resolve(
      import.meta.dirname,
      "../../src-react/domains/ai/orchestration",
    );
    const files = readdirSync(root, { recursive: true, encoding: "utf8" })
      .map(String)
      .filter((file) => /\.tsx?$/.test(file) && !file.includes("node_modules"));
    const hits = files.filter((file) =>
      readFileSync(path.join(root, file), "utf8").includes(
        '"chat:orchestration.team"',
      ),
    );
    expect(hits).toEqual([path.join("lib", "graph-team-messages.ts")]);
    expect(TEAM_KEYS).toBe("chat:orchestration.team");
  });
});
