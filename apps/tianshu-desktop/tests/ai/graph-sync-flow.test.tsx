// @vitest-environment jsdom
/**
 * 同步流、拉取更新与 detach（工作流团队共享 Task 8，设计 §6.5 / §7.3 / §7.4；裁定 P-48 /
 * P-49 / P-50 / P-51 / P-52）：
 * - 同步到团队：成功提示带中心版本并重取图列表与镜像状态；撞 GRAPH_LIB_VERSION_CONFLICT
 *   → 冲突对话框（中心当前版本 + 修改人）→「先拉取更新」/「强制覆盖」各带框内二次确认；
 *   detached →「已转回本地」提示，状态重取后行菜单回到纯本地态；blocked / 抛错各有提示
 * - 拉取更新：行菜单进来先确认（两边都改带丢改动的警告，中心有更新是普通一句）→
 *   Pull 带 mirrorGraphId → toast（重绑清单为空时明说）；清单非空再开只看结果对话框
 *   （复用拉取对话框的结果面板——A4：清单就是免责说明，必须看得见）；根条目在中心已删
 *   → detached 提示
 * - 覆盖闸（P-62 / P-66）：请求不带 confirmOverwrite；主进程回 needOverwriteConfirm 时已确认过
 *   根图的（两边都改的确认句 / 冲突框内的确认句）把根图从名单里去掉——只剩根图不弹直接带
 *   标记重发一次，还有别的才弹一次只列别的；中心有更新的普通确认句不算确认过根图
 * - 关框还焦点：三个步骤取消都把焦点还给行菜单的「⋯」触发器（uitest use-return-focus 口径）
 * - 守卫：三个阻断 scope（publish / pull / sync）的每个码在 zh-CN / en-US 都有文案
 * 真实 i18n（zh-CN）据文案断言；IPC 整体替身（invoke 按通道回数据，形态与
 * graph-table-team-library.test 同款）。仓库未装 jest-dom，断言直读 DOM。
 */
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
  info: vi.fn(),
}));
vi.mock("@/lib/ipc", () => ({ invoke, on: () => () => {} }));
vi.mock("sonner", () => ({ toast }));
vi.mock(
  "../../src-react/domains/ai/orchestration/components/graph-run-drawer",
  () => ({ default: () => null }),
);

import "../../src-react/i18n";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import {
  blockedMessageKey,
  type GraphTeamLibraryState,
} from "../../src-react/domains/ai/orchestration/api/graph-team-library.api";
import type { GraphTeamStatusRow } from "../../src-react/domains/ai/orchestration/api/graph-team-library.api";
import GraphPullUpdateConfirm from "../../src-react/domains/ai/orchestration/components/graph-pull-update-confirm";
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

/** 四行：纯本地 / 本地有改（行 3）/ 中心有更新（行 4）/ 两边都改（行 5） */
const GRAPHS = [
  graph(1, "纯本地", 3),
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
  "3": statusRow({ ...mirror("gl-3"), localVersion: 2 }),
  "4": statusRow({ ...mirror("gl-4"), localVersion: 1 }),
  "5": statusRow({ ...mirror("gl-5"), localVersion: 2 }),
};

/** 行 3 同步撞 404 detach 之后的状态：三列清空（纯本地） */
const STATUS_AFTER_DETACH: Record<string, GraphTeamStatusRow> = {
  ...STATUS,
  "3": statusRow({ localVersion: 2 }),
};

const entry = (id: string, name: string, version: number) => ({
  id,
  name,
  description: null,
  tagsJson: null,
  refsJson: "[]",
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
];

const envelope = (data: unknown) => ({
  status: 200,
  body: { code: "2000", success: true, data, message: "success" },
});

const CONFLICT = {
  conflict: {
    code: "GRAPH_LIB_VERSION_CONFLICT",
    version: 4,
    lastModifiedBy: "王五",
  },
};

const PULLED = {
  pulled: [
    { localId: 5, centralId: "gl-5", created: false },
    { localId: 6, centralId: "gl-6", created: false },
  ],
  rebind: [],
};

const REBIND = [
  {
    graphId: 5,
    graphName: "两边都改",
    nodeName: "写稿",
    nodeKind: "llm",
    kind: "model",
    refId: 7,
    hit: false,
  },
];

// —— 文案（zh-CN） ——

const SYNC = "同步到团队";
const PULL_UPDATE = "拉取更新";
const PUBLISH = "发布到团队";
const CANCEL = "取消";
const CONFLICT_TITLE = "团队里已有更新的版本";
const CONFLICT_LINE = "中心当前 v4，由 王五 修改";
const PULL_FIRST = "先拉取更新";
const FORCE = "强制覆盖";
const CONFIRM_PULL = "确认拉取更新";
const CONFIRM_FORCE = "确认强制覆盖";
const PULL_CONFIRM = "将用团队里的版本替换本地内容，本地未同步的改动会丢失。";
const FORCE_CONFIRM = "将以本地内容覆盖团队里的 v4，王五 的改动会被覆盖。";
const SYNCED = "已同步到团队（中心 v3）";
const FORCED = "已强制覆盖团队里的版本（中心 v4）";
const FORCE_FAILED = "强制覆盖没有成功，请刷新后重试";
const DETACHED = "中心条目已删除，已转回本地工作流";
const NO_CONNECTION = "请先连接无头服务端";
const UNSUPPORTED = "当前服务端不支持工作流团队共享";
const UPDATE_TITLE = "拉取更新？";
const UPDATE_PLAIN = "将用团队里的版本更新本地工作流。";
const UPDATE_DIVERGED =
  "将用团队里的版本更新本地工作流，本地未同步的改动会丢失。";
const RESULT_TITLE = "拉取更新结果";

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
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/module/ai/graphs"]}>
        <GraphListView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

const rowOf = (id: number) => screen.getByTestId(`graph-row-${id}`);
const badgeOf = (id: number) =>
  screen.queryByTestId(`graph-central-badge-${id}`);
const triggerOf = (id: number) =>
  within(rowOf(id)).getByRole("button", { name: "团队共享" });
const callsOf = (channel: string) =>
  invoke.mock.calls.filter((c) => c[0] === channel);

const labels = (items: HTMLElement[]) => items.map((i) => i.textContent);

const CLOSE = "关闭";

/** 等镜像状态与中心列表到位：行 5（两边都改）的标记出来 */
const settle = async () => {
  await screen.findByRole("table");
  await screen.findByTestId("graph-central-badge-5");
};

/** 打开一行的「团队共享」菜单（先关掉上一次开着的菜单），回菜单项。
 *  触发器在团队连接清单读完之前禁用（评审修复：加载期点了只会被误报「没连接」），等它放开 */
async function openTeamMenu(graphId: number): Promise<HTMLElement[]> {
  const open = screen.queryByRole("menu");
  if (open !== null) {
    fireEvent.keyDown(open, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  }
  await waitFor(() =>
    expect((triggerOf(graphId) as HTMLButtonElement).disabled).toBe(false),
  );
  const trigger = triggerOf(graphId);
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  await screen.findByRole("menu");
  return screen.getAllByRole("menuitem");
}

/** 点某一行的某个菜单项 */
async function choose(graphId: number, label: string): Promise<void> {
  const items = await openTeamMenu(graphId);
  const item = items.find((i) => i.textContent === label);
  expect(item, label).toBeTruthy();
  fireEvent.click(item!);
}

const conflictDialog = () =>
  screen.findByRole("dialog", { name: CONFLICT_TITLE });

/** 行菜单 / 冲突对话框进来的「拉取更新？」确认框（主进程的覆盖闸点名时也是它） */
const updateConfirm = () =>
  screen.findByRole("alertdialog", { name: UPDATE_TITLE });

/** 中心列表（server:graphLibraryList）的调用计数——同步成功后该重取（C15） */
const centralListCalls = () => callsOf("server:graphLibraryList").length;

const buttonNamed = (scope: HTMLElement, name: string) =>
  within(scope).getByRole("button", { name }) as HTMLButtonElement;

/** 图列表与镜像状态的调用计数（写面之后都该重取） */
function writeCounters() {
  return {
    list: callsOf("orchestration:list").length,
    status: callsOf("orchestration:graphLibraryStatus").length,
  };
}

async function expectRefetched(before: { list: number; status: number }) {
  await waitFor(() =>
    expect(callsOf("orchestration:list").length).toBeGreaterThan(before.list),
  );
  await waitFor(() =>
    expect(callsOf("orchestration:graphLibraryStatus").length).toBeGreaterThan(
      before.status,
    ),
  );
}

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
beforeEach(() => {
  invoke.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  toast.warning.mockReset();
  toast.info.mockReset();
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

// —— 同步到团队 ——

describe("同步到团队（裁定 P-49 / P-51）", () => {
  it("行菜单的「同步到团队」「拉取更新」已接线（不再禁用）；「中心版本历史」Task 9 起也已接线", async () => {
    stub();
    renderPage();
    await settle();
    const localChanged = await openTeamMenu(3);
    expect(localChanged.map((i) => i.textContent)).toEqual([
      SYNC,
      "中心版本历史",
    ]);
    expect(localChanged[0].getAttribute("aria-disabled")).toBeNull();
    expect(localChanged[1].getAttribute("aria-disabled")).toBeNull();
    const centralAhead = await openTeamMenu(4);
    expect(centralAhead[0].getAttribute("aria-disabled")).toBeNull();
  });

  it("成功：Sync { graphId, connId, force: false } → toast 带中心版本 → 图列表与状态重取", async () => {
    stub({
      "orchestration:graphLibrarySync": {
        centralVersion: 3,
        lastSyncedLocalVersion: 2,
      },
    });
    renderPage();
    await settle();
    const before = writeCounters();
    await choose(3, SYNC);
    expect(invoke).toHaveBeenCalledWith("orchestration:graphLibrarySync", {
      graphId: 3,
      connId: "c1",
      force: false,
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(SYNCED));
    expect(screen.queryByRole("dialog")).toBeNull();
    await expectRefetched(before);
  });

  it("没有团队连接 / 旧服务端：只 toast、不调通道", async () => {
    stub({ "server:connectionList": NO_CONNECTIONS });
    renderPage();
    await settle();
    await choose(3, SYNC);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(NO_CONNECTION),
    );
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(0);
    cleanup();
    stub({
      "server:connectionList": connections({ ...CONN, capabilities: ["team"] }),
    });
    renderPage();
    await settle();
    await choose(3, SYNC);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(UNSUPPORTED));
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(0);
  });

  it("冲突：打开冲突对话框（中心当前版本 + 修改人），不发第二次同步；「取消」关框不调别的通道、焦点回到「⋯」", async () => {
    stub({ "orchestration:graphLibrarySync": CONFLICT });
    renderPage();
    await settle();
    const trigger = triggerOf(3);
    await choose(3, SYNC);
    const dialog = await conflictDialog();
    expect(within(dialog).getByText(CONFLICT_LINE)).toBeTruthy();
    expect(buttonNamed(dialog, PULL_FIRST)).toBeTruthy();
    expect(buttonNamed(dialog, FORCE)).toBeTruthy();
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(buttonNamed(dialog, CANCEL));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1);
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("冲突 →「强制覆盖」→ 框内二次确认（说明会覆盖谁）→「确认强制覆盖」→ Sync force:true → 成功提示并关框", async () => {
    stub({
      "orchestration:graphLibrarySync": () =>
        callsOf("orchestration:graphLibrarySync").length === 1
          ? CONFLICT
          : { centralVersion: 4, lastSyncedLocalVersion: 2 },
    });
    renderPage();
    await settle();
    const trigger = triggerOf(3);
    await choose(3, SYNC);
    const dialog = await conflictDialog();
    fireEvent.click(buttonNamed(dialog, FORCE));
    expect(await within(dialog).findByText(FORCE_CONFIRM)).toBeTruthy();
    // 二次确认之前不发强制同步
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1);
    fireEvent.click(buttonNamed(dialog, CONFIRM_FORCE));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:graphLibrarySync", {
        graphId: 3,
        connId: "c1",
        force: true,
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(FORCED));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("冲突 →「强制覆盖」→ 二次确认时「取消」：不发强制同步、关框、焦点回到「⋯」", async () => {
    stub({ "orchestration:graphLibrarySync": CONFLICT });
    renderPage();
    await settle();
    const trigger = triggerOf(3);
    await choose(3, SYNC);
    const dialog = await conflictDialog();
    fireEvent.click(buttonNamed(dialog, FORCE));
    await within(dialog).findByText(FORCE_CONFIRM);
    fireEvent.click(buttonNamed(dialog, CANCEL));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("强制覆盖之后再撞冲突：toast「强制覆盖没有成功，请刷新后重试」并关框", async () => {
    stub({ "orchestration:graphLibrarySync": CONFLICT });
    renderPage();
    await settle();
    await choose(3, SYNC);
    const dialog = await conflictDialog();
    fireEvent.click(buttonNamed(dialog, FORCE));
    await within(dialog).findByText(FORCE_CONFIRM);
    fireEvent.click(buttonNamed(dialog, CONFIRM_FORCE));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(FORCE_FAILED));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(2);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("冲突 →「先拉取更新」→ 框内二次确认（丢本地改动）→「确认拉取更新」→ Pull { centralId, connId, mirrorGraphId } → toast + 只看结果对话框（摘要 + 重绑清单）", async () => {
    stub({
      "orchestration:graphLibrarySync": CONFLICT,
      "orchestration:graphLibraryPull": { ...PULLED, rebind: REBIND },
    });
    renderPage();
    await settle();
    const trigger = triggerOf(3);
    const before = writeCounters();
    await choose(3, SYNC);
    const dialog = await conflictDialog();
    fireEvent.click(buttonNamed(dialog, PULL_FIRST));
    expect(await within(dialog).findByText(PULL_CONFIRM)).toBeTruthy();
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(0);
    fireEvent.click(buttonNamed(dialog, CONFIRM_PULL));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:graphLibraryPull", {
        centralId: "gl-3",
        connId: "c1",
        mirrorGraphId: 3,
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "已拉取更新（新建 0 / 更新 2）",
      ),
    );
    // 冲突框已关；重绑清单非空 → 只看结果对话框
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: CONFLICT_TITLE })).toBeNull(),
    );
    const result = await screen.findByRole("dialog", { name: RESULT_TITLE });
    const panel = await within(result).findByTestId("pull-result");
    expect(
      within(panel).getByText("已拉取 2 个工作流（新建 0 / 更新 2）"),
    ).toBeTruthy();
    expect(within(panel).getByText("这些节点需要核对 / 重绑")).toBeTruthy();
    expect(within(panel).getByTestId("rebind-item-0").textContent).toContain(
      "两边都改 › 写稿 › 模型 › #7",
    );
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1);
    await expectRefetched(before);
    fireEvent.click(buttonNamed(result, "关闭"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("冲突 →「先拉取更新」→ 二次确认时「取消」：不调 Pull、关框、焦点回到「⋯」", async () => {
    stub({ "orchestration:graphLibrarySync": CONFLICT });
    renderPage();
    await settle();
    const trigger = triggerOf(3);
    await choose(3, SYNC);
    const dialog = await conflictDialog();
    fireEvent.click(buttonNamed(dialog, PULL_FIRST));
    await within(dialog).findByText(PULL_CONFIRM);
    fireEvent.click(buttonNamed(dialog, CANCEL));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("detached：toast「已转回本地」；状态重取成纯本地 → 标记消失、行菜单只剩「发布到团队」", async () => {
    let detached = false;
    stub({
      "orchestration:graphLibrarySync": () => {
        detached = true;
        return { detached: true };
      },
      "orchestration:graphLibraryStatus": () =>
        detached ? STATUS_AFTER_DETACH : STATUS,
    });
    renderPage();
    await settle();
    expect(badgeOf(3)?.textContent).toBe("来自中心");
    const before = writeCounters();
    await choose(3, SYNC);
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(DETACHED));
    await waitFor(() => expect(badgeOf(3)).toBeNull());
    expect(labels(await openTeamMenu(3))).toEqual([PUBLISH]);
    await expectRefetched(before);
  });

  it("blocked：按码提示带名字、不开对话框；什么都没写，不重取", async () => {
    stub({
      "orchestration:graphLibrarySync": {
        blocked: { code: "GRAPH_LIB_SUBGRAPH_UNPUBLISHED", names: ["子流程"] },
      },
    });
    renderPage();
    await settle();
    const before = writeCounters();
    await choose(3, SYNC);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "引用的子工作流还没有发布到团队，无法同步：子流程",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    // 给结局处理之后的微任务一个回合，再数：图列表与状态都没有重取
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(writeCounters()).toEqual(before);
  });

  it("通道抛错：toast 带原因；图列表与状态同样重取", async () => {
    stub({
      "orchestration:graphLibrarySync": () =>
        Promise.reject(
          new Error(
            "Error invoking remote method 'orchestration:graphLibrarySync': Error: 同步回包缺少 version",
          ),
        ),
    });
    renderPage();
    await settle();
    const before = writeCounters();
    await choose(3, SYNC);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "同步失败：同步回包缺少 version",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await expectRefetched(before);
  });

  it("同步在途：再点一次不发第二个请求", async () => {
    let release!: (value: unknown) => void;
    stub({
      "orchestration:graphLibrarySync": () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await settle();
    await choose(3, SYNC);
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1),
    );
    await choose(3, SYNC);
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1);
    await act(async () => {
      release({ centralVersion: 3, lastSyncedLocalVersion: 2 });
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(SYNCED));
  });
});

// —— 拉取更新 ——

describe("拉取更新（裁定 P-52 / P-48）", () => {
  it("确认框的确认句按行状态分流（裁定 P-58）：本地有未同步改动的两种状态都带「丢失」——localChanged 是从「从团队拉取」对话框进来的新情形；中心有更新是普通一句", () => {
    const cases: Array<[GraphTeamLibraryState, string]> = [
      ["localChanged", UPDATE_DIVERGED],
      ["diverged", UPDATE_DIVERGED],
      ["centralAhead", UPDATE_PLAIN],
    ];
    for (const [state, text] of cases) {
      const { unmount } = render(
        <GraphPullUpdateConfirm
          pending={{ state }}
          onCancel={() => {}}
          onConfirm={() => {}}
        />,
      );
      const alert = screen.getByRole("alertdialog", { name: UPDATE_TITLE });
      expect(within(alert).getByText(text), state).toBeTruthy();
      unmount();
    }
  });

  it("两边都改的行：确认框带「本地未同步的改动会丢失」；「取消」不调通道、焦点回到「⋯」", async () => {
    stub();
    renderPage();
    await settle();
    const trigger = triggerOf(5);
    await choose(5, PULL_UPDATE);
    const alert = await updateConfirm();
    expect(within(alert).getByText(UPDATE_DIVERGED)).toBeTruthy();
    fireEvent.click(buttonNamed(alert, CANCEL));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("中心有更新的行（本地没改）：确认框是普通一句；「确认拉取更新」→ Pull 带三参 → toast 明说没有要重绑的节点、不开结果框", async () => {
    stub({ "orchestration:graphLibraryPull": PULLED });
    renderPage();
    await settle();
    const before = writeCounters();
    await choose(4, PULL_UPDATE);
    const alert = await updateConfirm();
    expect(within(alert).getByText(UPDATE_PLAIN)).toBeTruthy();
    expect(within(alert).queryByText(UPDATE_DIVERGED)).toBeNull();
    fireEvent.click(buttonNamed(alert, CONFIRM_PULL));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("orchestration:graphLibraryPull", {
        centralId: "gl-4",
        connId: "c1",
        mirrorGraphId: 4,
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "已拉取更新（新建 0 / 更新 2），没有需要重绑的节点",
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    await expectRefetched(before);
  });

  it("重绑清单非空：toast + 只看结果对话框（摘要 + 清单）；关框后焦点回到「⋯」", async () => {
    stub({ "orchestration:graphLibraryPull": { ...PULLED, rebind: REBIND } });
    renderPage();
    await settle();
    const trigger = triggerOf(5);
    await choose(5, PULL_UPDATE);
    const alert = await updateConfirm();
    fireEvent.click(buttonNamed(alert, CONFIRM_PULL));
    const result = await screen.findByRole("dialog", { name: RESULT_TITLE });
    const panel = await within(result).findByTestId("pull-result");
    expect(within(panel).getAllByTestId(/^rebind-item-/)).toHaveLength(1);
    expect(
      await within(panel).findByText("已拉取 2 个工作流（新建 0 / 更新 2）"),
    ).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    fireEvent.click(buttonNamed(result, CLOSE));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("根条目在中心已删（GRAPH_LIB_NOT_FOUND → detached）：toast 转回本地、图列表与状态重取", async () => {
    stub({ "orchestration:graphLibraryPull": { detached: true } });
    renderPage();
    await settle();
    const before = writeCounters();
    await choose(4, PULL_UPDATE);
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(DETACHED));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await expectRefetched(before);
  });

  it("被阻断：toast 带名字、不开结果框；通道抛错：toast 带原因并重取", async () => {
    let outcome: unknown = {
      blocked: { code: "GRAPH_LIB_CLOSURE_MISSING", names: ["日报 › 子流程"] },
    };
    stub({
      "orchestration:graphLibraryPull": () => {
        if (outcome instanceof Error) return Promise.reject(outcome);
        return Promise.resolve(outcome);
      },
    });
    renderPage();
    await settle();
    const run = async () => {
      await choose(4, PULL_UPDATE);
      fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    };
    await run();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "团队里缺少被引用的工作流，无法拉取：日报 › 子流程",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    const before = writeCounters();
    outcome = new Error(
      "Error invoking remote method 'orchestration:graphLibraryPull': Error: 连接已断开",
    );
    await run();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("拉取更新失败：连接已断开"),
    );
    await expectRefetched(before);
  });

  it("连点两次「确认拉取更新」：只发一个请求", async () => {
    let release!: (value: unknown) => void;
    stub({
      "orchestration:graphLibraryPull": () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await settle();
    await choose(4, PULL_UPDATE);
    const confirm = buttonNamed(await updateConfirm(), CONFIRM_PULL);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1),
    );
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1);
    await act(async () => {
      release(PULLED);
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "已拉取更新（新建 0 / 更新 2），没有需要重绑的节点",
      ),
    );
  });
});

// —— 主进程的覆盖闸（裁定 P-62；终审修复波 C5 的入口 ② / ③） ——

describe("拉取更新被主进程的覆盖闸拦下：开确认框点名，确认后带 confirmOverwrite 重发（裁定 P-62 / P-66）", () => {
  const NAMES = ["两边都改", "子流程"];
  const UPDATE_NAMES = `将用团队里的版本更新本地工作流，这些工作流本地未同步的改动会丢失：${NAMES.join("、")}。`;
  /** 入口 ② 用行 5「两边都改」（diverged——行菜单才出「拉取更新」，确认句带丢改动的警告，算
   *  确认过根图）；入口 ③ 用行 3「本地有改」（冲突框内的确认句同样算） */
  const ROOT_MENU = "两边都改";
  const ROOT_CONFLICT = "本地有改";
  const namesSentence = (names: string[]) =>
    `将用团队里的版本更新本地工作流，这些工作流本地未同步的改动会丢失：${names.join("、")}。`;

  /** 不带 confirmOverwrite 的第一次回闸（点名 names）、带标记的重发落地 */
  function stubGate(names: string[] = NAMES, landed: unknown = PULLED) {
    stub({
      "orchestration:graphLibraryPull": (input: {
        confirmOverwrite?: boolean;
      }) =>
        input.confirmOverwrite === true
          ? Promise.resolve(landed)
          : Promise.resolve({ needOverwriteConfirm: { names } }),
    });
  }

  it("入口 ② 行菜单「拉取更新」（c：行状态 centralAhead，普通确认句不算确认过根图）：确认框 → 通道（不带 confirmOverwrite）→ 回闸 → 确认框点名（名单原样）→ 确认 → 带 confirmOverwrite: true 再调一次", async () => {
    stubGate();
    renderPage();
    await settle();
    await choose(4, PULL_UPDATE);
    const first = await updateConfirm();
    expect(within(first).getByText(UPDATE_PLAIN)).toBeTruthy();
    fireEvent.click(buttonNamed(first, CONFIRM_PULL));
    const named = await updateConfirm();
    expect(within(named).getByText(UPDATE_NAMES)).toBeTruthy();
    expect(within(named).queryByText(UPDATE_PLAIN)).toBeNull();
    expect(within(named).queryByText(UPDATE_DIVERGED)).toBeNull();
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1),
    );
    expect(callsOf("orchestration:graphLibraryPull")[0][1]).toEqual({
      centralId: "gl-4",
      connId: "c1",
      mirrorGraphId: 4,
    });
    // 确认框开着时通道不再被调；什么都没写：没有提示
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(buttonNamed(named, CONFIRM_PULL));
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(2),
    );
    expect(callsOf("orchestration:graphLibraryPull")[1][1]).toEqual({
      centralId: "gl-4",
      connId: "c1",
      mirrorGraphId: 4,
      confirmOverwrite: true,
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "已拉取更新（新建 0 / 更新 2），没有需要重绑的节点",
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("入口 ②（a：行状态 diverged，确认句已确认过根图）名单只有根：不再弹、直接带 confirmOverwrite: true 重发一次（共两次）", async () => {
    stubGate([ROOT_MENU]);
    renderPage();
    await settle();
    const trigger = triggerOf(5);
    await choose(5, PULL_UPDATE);
    const first = await updateConfirm();
    expect(within(first).getByText(UPDATE_DIVERGED)).toBeTruthy();
    fireEvent.click(buttonNamed(first, CONFIRM_PULL));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "已拉取更新（新建 0 / 更新 2），没有需要重绑的节点",
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(2);
    expect(callsOf("orchestration:graphLibraryPull")[0][1]).toEqual({
      centralId: "gl-5",
      connId: "c1",
      mirrorGraphId: 5,
    });
    expect(callsOf("orchestration:graphLibraryPull")[1][1]).toEqual({
      centralId: "gl-5",
      connId: "c1",
      mirrorGraphId: 5,
      confirmOverwrite: true,
    });
    // 行菜单的触发器没被禁用：焦点照常还给它
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("入口 ②（b）名单含根与子：只弹一次、只列子流程；确认 → 带 confirmOverwrite: true 再调一次（共两次）", async () => {
    stubGate([ROOT_MENU, "子流程"]);
    renderPage();
    await settle();
    const trigger = triggerOf(5);
    await choose(5, PULL_UPDATE);
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    const named = await updateConfirm();
    expect(within(named).getByText(namesSentence(["子流程"]))).toBeTruthy();
    expect(
      within(named).queryByText(namesSentence([ROOT_MENU, "子流程"])),
    ).toBeNull();
    expect(within(named).queryByText(UPDATE_DIVERGED)).toBeNull();
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1),
    );
    expect(callsOf("orchestration:graphLibraryPull")[0][1]).toEqual({
      centralId: "gl-5",
      connId: "c1",
      mirrorGraphId: 5,
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1);
    fireEvent.click(buttonNamed(named, CONFIRM_PULL));
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(2),
    );
    expect(callsOf("orchestration:graphLibraryPull")[1][1]).toEqual({
      centralId: "gl-5",
      connId: "c1",
      mirrorGraphId: 5,
      confirmOverwrite: true,
    });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("入口 ②（d）：只列子流程的那次点名「取消」不重发（通道始终一次）", async () => {
    stubGate([ROOT_MENU, "子流程"]);
    renderPage();
    await settle();
    await choose(5, PULL_UPDATE);
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    const named = await updateConfirm();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.click(buttonNamed(named, CANCEL));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("入口 ②：点名之后「取消」/ Esc 不重发（通道始终一次）", async () => {
    stubGate();
    renderPage();
    await settle();
    const trigger = triggerOf(4);
    await choose(4, PULL_UPDATE);
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    const named = await updateConfirm();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.keyDown(named, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("入口 ③ 冲突对话框「确认拉取更新」：框内那句只提了根图 → 通道回闸 → 同一个确认框点名 → 确认 → 带 confirmOverwrite: true 再调一次", async () => {
    stub({
      "orchestration:graphLibrarySync": CONFLICT,
      "orchestration:graphLibraryPull": () =>
        callsOf("orchestration:graphLibraryPull").length === 1
          ? Promise.resolve({ needOverwriteConfirm: { names: NAMES } })
          : Promise.resolve({ ...PULLED, rebind: REBIND }),
    });
    renderPage();
    await settle();
    await choose(3, SYNC);
    const conflict = await conflictDialog();
    fireEvent.click(buttonNamed(conflict, PULL_FIRST));
    await within(conflict).findByText(PULL_CONFIRM);
    fireEvent.click(buttonNamed(conflict, CONFIRM_PULL));
    // 冲突框已关；覆盖闸点名 → 确认框
    const named = await updateConfirm();
    expect(within(named).getByText(UPDATE_NAMES)).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: CONFLICT_TITLE })).toBeNull(),
    );
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1),
    );
    expect(callsOf("orchestration:graphLibraryPull")[0][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
      mirrorGraphId: 3,
    });
    fireEvent.click(buttonNamed(named, CONFIRM_PULL));
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(2),
    );
    expect(callsOf("orchestration:graphLibraryPull")[1][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
      mirrorGraphId: 3,
      confirmOverwrite: true,
    });
    await screen.findByRole("dialog", { name: RESULT_TITLE });
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1);
  });

  it("入口 ③（a：框内确认句已确认过根图）名单只有根：不再弹、直接带 confirmOverwrite: true 重发一次（共两次）→ 结果对话框", async () => {
    stub({
      "orchestration:graphLibrarySync": CONFLICT,
      "orchestration:graphLibraryPull": (input: {
        confirmOverwrite?: boolean;
      }) =>
        input.confirmOverwrite === true
          ? Promise.resolve({ ...PULLED, rebind: REBIND })
          : Promise.resolve({
              needOverwriteConfirm: { names: [ROOT_CONFLICT] },
            }),
    });
    renderPage();
    await settle();
    await choose(3, SYNC);
    const conflict = await conflictDialog();
    fireEvent.click(buttonNamed(conflict, PULL_FIRST));
    fireEvent.click(buttonNamed(conflict, CONFIRM_PULL));
    await screen.findByRole("dialog", { name: RESULT_TITLE });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(2);
    expect(callsOf("orchestration:graphLibraryPull")[0][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
      mirrorGraphId: 3,
    });
    expect(callsOf("orchestration:graphLibraryPull")[1][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
      mirrorGraphId: 3,
      confirmOverwrite: true,
    });
  });

  it("入口 ③（b）名单含根与子：只弹一次只列子流程 → 确认 → 带标记重发", async () => {
    stub({
      "orchestration:graphLibrarySync": CONFLICT,
      "orchestration:graphLibraryPull": (input: {
        confirmOverwrite?: boolean;
      }) =>
        input.confirmOverwrite === true
          ? Promise.resolve({ ...PULLED, rebind: REBIND })
          : Promise.resolve({
              needOverwriteConfirm: { names: [ROOT_CONFLICT, "子流程"] },
            }),
    });
    renderPage();
    await settle();
    await choose(3, SYNC);
    const conflict = await conflictDialog();
    fireEvent.click(buttonNamed(conflict, PULL_FIRST));
    fireEvent.click(buttonNamed(conflict, CONFIRM_PULL));
    const named = await updateConfirm();
    expect(within(named).getByText(namesSentence(["子流程"]))).toBeTruthy();
    expect(within(named).queryByText(UPDATE_DIVERGED)).toBeNull();
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1);
    fireEvent.click(buttonNamed(named, CONFIRM_PULL));
    await screen.findByRole("dialog", { name: RESULT_TITLE });
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(2);
    expect(callsOf("orchestration:graphLibraryPull")[1][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
      mirrorGraphId: 3,
      confirmOverwrite: true,
    });
  });

  it("入口 ③：点名之后「取消」不重发", async () => {
    stub({
      "orchestration:graphLibrarySync": CONFLICT,
      "orchestration:graphLibraryPull": {
        needOverwriteConfirm: { names: NAMES },
      },
    });
    renderPage();
    await settle();
    await choose(3, SYNC);
    fireEvent.click(buttonNamed(await conflictDialog(), PULL_FIRST));
    fireEvent.click(buttonNamed(await conflictDialog(), CONFIRM_PULL));
    const named = await updateConfirm();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.click(buttonNamed(named, CANCEL));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(callsOf("orchestration:graphLibraryPull")).toHaveLength(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("拉取更新在途的指示（Task 8 a11y ⑤）", () => {
  it("在途时那一行的「⋯」触发器 aria-busy + 转圈（不禁用），落地后恢复", async () => {
    let release!: (value: unknown) => void;
    stub({
      "orchestration:graphLibraryPull": () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await settle();
    const trigger = triggerOf(4) as HTMLButtonElement;
    expect(trigger.getAttribute("aria-busy")).toBeNull();
    await choose(4, PULL_UPDATE);
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    await waitFor(() => expect(trigger.getAttribute("aria-busy")).toBe("true"));
    expect(trigger.querySelector(".animate-spin")).toBeTruthy();
    expect(trigger.disabled).toBe(false);
    // 别的行不转圈
    expect(triggerOf(5).getAttribute("aria-busy")).toBeNull();
    await act(async () => {
      release(PULLED);
    });
    await waitFor(() => expect(trigger.getAttribute("aria-busy")).toBeNull());
    expect(trigger.querySelector(".animate-spin")).toBeNull();
  });
});

// —— 同步的密钥闸（裁定 P-61；终审修复波 C6） ——

describe("同步的密钥确认（裁定 P-61）", () => {
  const SECRET_TITLE = "同步到团队：确认内嵌密钥";
  const SECRET_CONFIRM = "确认并同步";
  const HIT = {
    graphId: 3,
    graphName: "本地有改",
    nodeName: "调用接口",
    nodeKind: "http",
    fieldPath: "auth.token",
    rule: "http.auth.bearer.token",
  };
  const NEED_SECRET = { needSecretConfirm: [HIT] };
  const SYNCED_OK = { centralVersion: 3, lastSyncedLocalVersion: 2 };
  const SYNCED_FORCED = { centralVersion: 4, lastSyncedLocalVersion: 2 };

  const secretDialog = () =>
    screen.findByRole("dialog", { name: SECRET_TITLE });

  it("普通路径：通道回 needSecretConfirm（零写入、不提示）→ 密钥确认框（默认不勾、有未勾的不能确认）→ 全勾「确认并同步」→ 带 confirmSecrets: true 再调一次 → 成功提示、关框", async () => {
    stub({
      "orchestration:graphLibrarySync": () =>
        callsOf("orchestration:graphLibrarySync").length === 1
          ? NEED_SECRET
          : SYNCED_OK,
    });
    renderPage();
    await settle();
    const before = writeCounters();
    await choose(3, SYNC);
    const dialog = await secretDialog();
    expect(within(dialog).getByText("HTTP 节点「调用接口」")).toBeTruthy();
    expect(within(dialog).getByText("auth.token")).toBeTruthy();
    expect(
      within(dialog).getByText(
        /勾选后该项随工作流进入团队库，全员可见并进版本快照/,
      ),
    ).toBeTruthy();
    const confirm = within(dialog).getByRole("button", {
      name: SECRET_CONFIRM,
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(1);
    expect(callsOf("orchestration:graphLibrarySync")[0][1]).toEqual({
      graphId: 3,
      connId: "c1",
      force: false,
    });
    // 零写入：没有提示、没有重取
    expect(toast.success).not.toHaveBeenCalled();
    expect(writeCounters()).toEqual(before);
    fireEvent.click(within(dialog).getByRole("checkbox"));
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(2),
    );
    expect(callsOf("orchestration:graphLibrarySync")[1][1]).toEqual({
      graphId: 3,
      connId: "c1",
      force: false,
      confirmSecrets: true,
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(SYNCED));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expectRefetched(before);
  });

  it("同步成功后中心列表一起重取（「中心当前版本」不再陈旧——终审修复波 C15）；密钥闸零写入时不重取", async () => {
    stub({
      "orchestration:graphLibrarySync": () =>
        callsOf("orchestration:graphLibrarySync").length === 1
          ? NEED_SECRET
          : SYNCED_OK,
    });
    renderPage();
    await settle();
    await waitFor(() => expect(centralListCalls()).toBeGreaterThan(0));
    const before = centralListCalls();
    await choose(3, SYNC);
    const dialog = await secretDialog();
    // 回闸 = 零写入：中心列表不重取
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(centralListCalls()).toBe(before);
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(
      within(dialog).getByRole("button", { name: SECRET_CONFIRM }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(SYNCED));
    await waitFor(() => expect(centralListCalls()).toBeGreaterThan(before));
  });

  it("普通路径：密钥确认框「取消」/ Esc 不重发（通道始终一次）、关框", async () => {
    stub({ "orchestration:graphLibrarySync": NEED_SECRET });
    renderPage();
    await settle();
    const trigger = triggerOf(3);
    await choose(3, SYNC);
    const dialog = await secretDialog();
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: CANCEL }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await choose(3, SYNC);
    const again = await secretDialog();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.keyDown(again, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(2),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(2);
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("强制路径：冲突 →「强制覆盖」→ 二次确认 → 通道回 needSecretConfirm（冲突框留着）→ 取消：回到冲突框的「确认强制覆盖」这一步、不重发；再确认 → 带 force 与 confirmSecrets 重发 → 强制成功、两个框都关", async () => {
    // 不带 confirmSecrets 的强制请求一律撞闸；带了才落地
    stub({
      "orchestration:graphLibrarySync": (payload: {
        force: boolean;
        confirmSecrets?: boolean;
      }) =>
        payload.confirmSecrets === true
          ? SYNCED_FORCED
          : payload.force
            ? NEED_SECRET
            : CONFLICT,
    });
    renderPage();
    await settle();
    const trigger = triggerOf(3);
    await choose(3, SYNC);
    const conflict = await conflictDialog();
    fireEvent.click(buttonNamed(conflict, FORCE));
    await within(conflict).findByText(FORCE_CONFIRM);
    // 真浏览器里点按钮会先聚焦它（fireEvent.click 不聚焦）：开框那一刻聚焦的就是这个按钮
    const confirmForce = buttonNamed(conflict, CONFIRM_FORCE);
    act(() => {
      confirmForce.focus();
    });
    fireEvent.click(confirmForce);
    const secret = await secretDialog();
    // 冲突框还开着（叠在下面——被 aria-hidden 盖住，按角色带名字查不到，直接找元素）；第一次
    // 强制请求什么都没写
    const stacked = document.querySelector(
      '[role="dialog"][aria-hidden="true"]',
    );
    expect(stacked).toBeTruthy();
    expect(stacked?.textContent).toContain(CONFLICT_LINE);
    expect(stacked?.textContent).toContain(FORCE_CONFIRM);
    expect(toast.success).not.toHaveBeenCalled();
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(2);
    expect(callsOf("orchestration:graphLibrarySync")[1][1]).toEqual({
      graphId: 3,
      connId: "c1",
      force: true,
    });
    fireEvent.click(within(secret).getByRole("button", { name: CANCEL }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: SECRET_TITLE })).toBeNull(),
    );
    await screen.findByRole("dialog", { name: CONFLICT_TITLE });
    expect(screen.getByText(FORCE_CONFIRM)).toBeTruthy();
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(2);
    // 取消后的焦点在冲突框里（开框那一刻聚焦的「确认强制覆盖」），不在行菜单的「⋯」上——
    // 那个触发器被冲突框盖着（aria-hidden），还过去焦点会落到模态后面（修复波后续 C4）
    const reopened = screen.getByRole("dialog", { name: CONFLICT_TITLE });
    await waitFor(() =>
      expect(document.activeElement).toBe(buttonNamed(reopened, CONFIRM_FORCE)),
    );
    expect(reopened.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(trigger);
    // 再来一遍：这次全勾确认
    fireEvent.click(
      buttonNamed(
        screen.getByRole("dialog", { name: CONFLICT_TITLE }),
        CONFIRM_FORCE,
      ),
    );
    const again = await secretDialog();
    for (const box of within(again).getAllByRole("checkbox")) {
      fireEvent.click(box);
    }
    fireEvent.click(
      await waitFor(() => {
        const button = within(again).getByRole("button", {
          name: SECRET_CONFIRM,
        }) as HTMLButtonElement;
        expect(button.disabled).toBe(false);
        return button;
      }),
    );
    await waitFor(() =>
      expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(4),
    );
    expect(callsOf("orchestration:graphLibrarySync")[3][1]).toEqual({
      graphId: 3,
      connId: "c1",
      force: true,
      confirmSecrets: true,
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(FORCED));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("叠放时按 Esc：只关最上面的密钥确认框、焦点回到冲突框里的控件（不在行触发器上）；再按 Esc 才关冲突框、焦点回「⋯」；两次都不重发（修复波后续 C4）", async () => {
    let release!: (value: unknown) => void;
    stub({
      "orchestration:graphLibrarySync": (payload: {
        force: boolean;
        confirmSecrets?: boolean;
      }) => {
        if (payload.confirmSecrets === true) {
          return SYNCED_FORCED;
        }
        return payload.force
          ? new Promise((resolve) => {
              release = resolve;
            })
          : CONFLICT;
      },
    });
    renderPage();
    await settle();
    const trigger = triggerOf(3);
    await choose(3, SYNC);
    const conflict = await conflictDialog();
    fireEvent.click(buttonNamed(conflict, FORCE));
    await within(conflict).findByText(FORCE_CONFIRM);
    // 真浏览器里点按钮会先聚焦它（fireEvent.click 不聚焦）。请求在途时按钮禁用——浏览器会把
    // 焦点挪到 body（jsdom 不会自己 blur，这里模拟不了），所以密钥确认框关框后的焦点目标不靠
    // 开框那一刻记下的元素，而是按 data-graph-conflict-confirm 现查冲突框里的「确认强制覆盖」
    const confirmForce = buttonNamed(conflict, CONFIRM_FORCE);
    act(() => {
      confirmForce.focus();
    });
    fireEvent.click(confirmForce);
    await waitFor(() => expect(confirmForce.disabled).toBe(true));
    await act(async () => {
      release(NEED_SECRET);
    });
    const secret = await secretDialog();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.keyDown(secret, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: SECRET_TITLE })).toBeNull(),
    );
    const open = await screen.findByRole("dialog", { name: CONFLICT_TITLE });
    await waitFor(() =>
      expect(document.activeElement).toBe(buttonNamed(open, CONFIRM_FORCE)),
    );
    expect(open.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(trigger);
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(2);
    fireEvent.keyDown(open, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(callsOf("orchestration:graphLibrarySync")).toHaveLength(2);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

// —— 冲突对话框的可访问性（Task 8 a11y ① / ②） ——

describe("冲突对话框切步时的焦点与关联（Task 8 a11y ①②）", () => {
  it("切到二次确认：焦点落在确认句上（不掉到 body、Tab 仍在模态内）；确认按钮经 aria-describedby 关联确认句", async () => {
    stub({ "orchestration:graphLibrarySync": CONFLICT });
    renderPage();
    await settle();
    await choose(3, SYNC);
    const dialog = await conflictDialog();
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(buttonNamed(dialog, FORCE));
    const sentence = await within(dialog).findByText(FORCE_CONFIRM);
    await waitFor(() => expect(document.activeElement).toBe(sentence));
    expect(sentence.getAttribute("tabindex")).toBe("-1");
    const confirm = buttonNamed(dialog, CONFIRM_FORCE);
    const describedBy = confirm.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toBe(sentence);
    // Tab：焦点仍在对话框里
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("切到拉取更新的二次确认：同样聚焦确认句、确认按钮关联它", async () => {
    stub({ "orchestration:graphLibrarySync": CONFLICT });
    renderPage();
    await settle();
    await choose(3, SYNC);
    const dialog = await conflictDialog();
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(buttonNamed(dialog, PULL_FIRST));
    const sentence = await within(dialog).findByText(PULL_CONFIRM);
    await waitFor(() => expect(document.activeElement).toBe(sentence));
    const confirm = buttonNamed(dialog, CONFIRM_PULL);
    expect(
      document.getElementById(confirm.getAttribute("aria-describedby")!),
    ).toBe(sentence);
  });
});

// —— 守卫 ——

const BLOCK_CODES = [
  "GRAPH_LIB_CLOSURE_MISSING",
  "GRAPH_LIB_CLOSURE_CYCLE",
  "GRAPH_LIB_NAME_TAKEN",
  "GRAPH_LIB_SUBGRAPH_CONFLICT",
  "GRAPH_LIB_SUBGRAPH_UNPUBLISHED",
  "GRAPH_LIB_NOT_FOUND",
];

/** 各 scope 会回的码：发布与同步走六码全集，拉取只有三码（Task 7 的文案表） */
const SCOPE_CODES: Record<"publish" | "pull" | "sync", string[]> = {
  publish: BLOCK_CODES,
  pull: [
    "GRAPH_LIB_CLOSURE_MISSING",
    "GRAPH_LIB_CLOSURE_CYCLE",
    "GRAPH_LIB_NOT_FOUND",
  ],
  sync: BLOCK_CODES,
};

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

describe("阻断码文案守卫", () => {
  it.each([
    ["zh-CN", zhChat.orchestration.team],
    ["en-US", enChat.orchestration.team],
  ])(
    "%s：publish / pull / sync 三个 scope 会回的码与 unknown 兜底都有非空文案",
    (_locale, team) => {
      for (const scope of ["publish", "pull", "sync"] as const) {
        const keyOf = (code: string) =>
          blockedMessageKey(scope, code).replace(/^orchestration\.team\./, "");
        for (const code of SCOPE_CODES[scope]) {
          // 会回的码走自己的键（不落 unknown 兜底）
          expect(keyOf(code), `${scope}.${code}`).toBe(
            `${scope}.blocked.${code}`,
          );
          const label = labelAt(team, keyOf(code));
          expect(label, `${scope}.${code}`).toBeTypeOf("string");
          expect((label as string).length, `${scope}.${code}`).toBeGreaterThan(
            0,
          );
        }
        const fallback = labelAt(team, keyOf("GRAPH_LIB_WHATEVER"));
        expect(fallback, `${scope}.unknown`).toBeTypeOf("string");
      }
    },
  );
});
