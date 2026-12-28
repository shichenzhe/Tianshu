// @vitest-environment jsdom
/**
 * 「从团队拉取」对话框的覆盖确认（工作流团队共享批，设计 §6.5 / 反目标 A1；裁定 P-58）：
 * - 纯函数：mirrorStateOfEntry 按中心条目在镜像状态行表里找它的镜像行（(userId, centralId)
 *   唯一——至多一行）判五态，本机没有它的镜像回 null；needsPullConfirm 只对
 *   localChanged / diverged 为真
 * - 对话框：本机已有镜像且本地有未同步改动（localChanged / diverged）的条目点「拉取」
 *   → 确认框（与行菜单「拉取更新」同一个框，带「本地未同步的改动会丢失」）、通道没被调；
 *   「取消」/ Esc → 不调、关框、焦点回到那一行的「拉取」按钮；「确认拉取更新」→ 通道恰
 *   一次、入参 { centralId, connId }（不带 mirrorGraphId）、结果仍由对话框自己的摘要呈现
 *   （连点两次也只发一个——与直接拉取同一条在途守卫）
 * - 其余条目（未镜像 / 已同步 / 只有中心更新）点「拉取」不出确认框、直接调通道；镜像
 *   状态行表不在手时按未镜像处理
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
  mirrorStateOfEntry,
  needsPullConfirm,
  type GraphTeamStatusRow,
} from "../../src-react/domains/ai/orchestration/api/graph-team-library.api";
import GraphListView from "../../src-react/domains/ai/orchestration/views/GraphListView";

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

/** 中心列表：gl-1 本机没有镜像；gl-2 同步一致；gl-3 中心没动（本地改了）；gl-4 已到 v2
 *  （本地没改）；gl-5 已到 v3（本地也改了） */
const CENTRAL = [
  entry("gl-1", "未镜像", 1),
  entry("gl-2", "同步一致", 1),
  entry("gl-3", "本地有改", 1),
  entry("gl-4", "中心有更新", 2),
  entry("gl-5", "两边都改", 3),
];

const envelope = (data: unknown) => ({
  status: 200,
  body: { code: "2000", success: true, data, message: "success" },
});

// —— 文案（zh-CN） ——

const PULL = "拉取";
const CANCEL = "取消";
const CONFIRM_PULL = "确认拉取更新";
const UPDATE_TITLE = "拉取更新？";
const UPDATE_PLAIN = "将用团队里的版本更新本地工作流。";
const UPDATE_DIVERGED =
  "将用团队里的版本更新本地工作流，本地未同步的改动会丢失。";
const PULL_TITLE = "从团队拉取";

const PULL_CHANNEL = "orchestration:graphLibraryPull";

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

const callsOf = (channel: string) =>
  invoke.mock.calls.filter((c) => c[0] === channel);

/** 等镜像状态与中心列表到位：行 5（两边都改）的标记出来 */
const settle = async () => {
  await screen.findByRole("table");
  await screen.findByTestId("graph-central-badge-5");
};

/** 工具栏的「从团队拉取」：等到能点（连接清单读完）再回 */
const pullButton = () =>
  waitFor(() => {
    const button = screen.getByRole("button", {
      name: PULL_TITLE,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    return button;
  });

/** 打开对话框并等中心列表的各行出来 */
async function openPullDialog(): Promise<HTMLElement> {
  fireEvent.click(await pullButton());
  const dialog = await screen.findByRole("dialog", { name: PULL_TITLE });
  await within(dialog).findByTestId("central-row-gl-1");
  return dialog;
}

/** 某一行中心条目的「拉取」按钮（确认框开着时对话框被 aria-hidden，角色查询查不到——
 *  开框前先取好） */
const pullOf = (dialog: HTMLElement, id: string) =>
  within(within(dialog).getByTestId(`central-row-${id}`)).getByRole("button", {
    name: PULL,
  }) as HTMLButtonElement;

const updateConfirm = () =>
  screen.findByRole("alertdialog", { name: UPDATE_TITLE });

const buttonNamed = (scope: HTMLElement, name: string) =>
  within(scope).getByRole("button", { name }) as HTMLButtonElement;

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

// —— 纯函数 ——

describe("mirrorStateOfEntry / needsPullConfirm（裁定 P-58）", () => {
  it("按 centralId 找到镜像行：按 libraryRowState 判，中心当前版本取条目自己的 version", () => {
    expect(mirrorStateOfEntry(STATUS, CENTRAL[1])).toBe("synced");
    expect(mirrorStateOfEntry(STATUS, CENTRAL[2])).toBe("localChanged");
    expect(mirrorStateOfEntry(STATUS, CENTRAL[3])).toBe("centralAhead");
    expect(mirrorStateOfEntry(STATUS, CENTRAL[4])).toBe("diverged");
  });

  it("本机没有它的镜像 → null：表里没有 centralId 对得上的行、表不在手都算", () => {
    expect(mirrorStateOfEntry(STATUS, entry("gl-9", "未镜像", 1))).toBeNull();
    // 状态行表里只有纯本地行（centralId 为空）也对不上任何条目
    const localOnly: Record<string, GraphTeamStatusRow> = {
      "1": statusRow({ localVersion: 3 }),
    };
    expect(mirrorStateOfEntry(localOnly, CENTRAL[1])).toBeNull();
    expect(mirrorStateOfEntry(undefined, CENTRAL[2])).toBeNull();
    expect(mirrorStateOfEntry({}, CENTRAL[2])).toBeNull();
  });

  it("needsPullConfirm：只有 localChanged / diverged 要确认；没镜像与其余状态不用", () => {
    expect(needsPullConfirm("localChanged")).toBe(true);
    expect(needsPullConfirm("diverged")).toBe(true);
    expect(needsPullConfirm("synced")).toBe(false);
    expect(needsPullConfirm("centralAhead")).toBe(false);
    expect(needsPullConfirm("local")).toBe(false);
    expect(needsPullConfirm(null)).toBe(false);
  });

  it("组合：五种条目里只有本地有改 / 两边都改要确认", () => {
    const need = CENTRAL.map((item) =>
      needsPullConfirm(mirrorStateOfEntry(STATUS, item)),
    );
    expect(need).toEqual([false, false, true, false, true]);
  });
});

// —— 对话框 ——

describe("从团队拉取：对本地有未同步改动的镜像先确认（裁定 P-58）", () => {
  it("本地有改（localChanged）：确认框带「丢失」那句、通道没被调；「取消」→ 不调、关框、焦点回到那一行的「拉取」", async () => {
    stub();
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-3");
    fireEvent.click(pull);
    const alert = await updateConfirm();
    expect(within(alert).getByText(UPDATE_DIVERGED)).toBeTruthy();
    expect(within(alert).queryByText(UPDATE_PLAIN)).toBeNull();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(0);
    fireEvent.click(buttonNamed(alert, CANCEL));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(callsOf(PULL_CHANNEL)).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(pull));
    // 拉取对话框还开着（确认框只是叠在它上面），没有拉取结果
    expect(screen.getByRole("dialog", { name: PULL_TITLE })).toBeTruthy();
    expect(screen.queryByTestId("pull-result")).toBeNull();
  });

  it("两边都改（diverged）：同样出「丢失」那句；Esc 关框不调通道、焦点回到「拉取」", async () => {
    stub();
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-5");
    fireEvent.click(pull);
    const alert = await updateConfirm();
    expect(within(alert).getByText(UPDATE_DIVERGED)).toBeTruthy();
    expect(within(alert).queryByText(UPDATE_PLAIN)).toBeNull();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(0);
    fireEvent.keyDown(alert, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(callsOf(PULL_CHANNEL)).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(pull));
  });

  it("「确认拉取更新」：通道恰一次、入参 { centralId, connId }（不带 mirrorGraphId）；结果仍由对话框自己的摘要呈现", async () => {
    stub({
      [PULL_CHANNEL]: {
        pulled: [{ localId: 3, centralId: "gl-3", created: false }],
        rebind: [],
      },
    });
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    fireEvent.click(pullOf(dialog, "gl-3"));
    const alert = await updateConfirm();
    fireEvent.click(buttonNamed(alert, CONFIRM_PULL));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(PULL_CHANNEL, {
        centralId: "gl-3",
        connId: "c1",
      }),
    );
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // 不是 toast + 只看结果对话框那条呈现：摘要出在拉取对话框里，没有第二个对话框
    expect(
      await within(dialog).findByText("已拉取 1 个工作流（新建 0 / 更新 1）"),
    ).toBeTruthy();
    expect(await within(dialog).findByText("没有需要重绑的节点")).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: PULL_TITLE })).toBeTruthy();
  });

  it("连点两次「确认拉取更新」：只发一个请求（确认后走的在途守卫与直接拉取同一条）", async () => {
    let release!: (value: unknown) => void;
    stub({
      [PULL_CHANNEL]: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    fireEvent.click(pullOf(dialog, "gl-3"));
    const confirm = buttonNamed(await updateConfirm(), CONFIRM_PULL);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(callsOf(PULL_CHANNEL)).toHaveLength(1));
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    await act(async () => {
      release({
        pulled: [{ localId: 3, centralId: "gl-3", created: false }],
        rebind: [],
      });
    });
    expect(
      await within(dialog).findByText("已拉取 1 个工作流（新建 0 / 更新 1）"),
    ).toBeTruthy();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
  });

  it.each([
    ["未镜像", "gl-1"],
    ["已同步（synced）", "gl-2"],
    ["只有中心更新（centralAhead）", "gl-4"],
  ])(
    "%s：不出确认框、直接调通道（入参不带 mirrorGraphId）",
    async (_label, id) => {
      stub({
        [PULL_CHANNEL]: {
          pulled: [{ localId: 9, centralId: id, created: true }],
          rebind: [],
        },
      });
      renderPage();
      await settle();
      const dialog = await openPullDialog();
      fireEvent.click(pullOf(dialog, id));
      await waitFor(() =>
        expect(invoke).toHaveBeenCalledWith(PULL_CHANNEL, {
          centralId: id,
          connId: "c1",
        }),
      );
      expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
      // 给结局处理之后的微任务一个回合，再数：始终没有确认框
      await within(dialog).findByTestId("pull-result");
      expect(screen.queryByRole("alertdialog")).toBeNull();
    },
  );

  it("镜像状态行表不在手（状态查询没回）：按未镜像处理，直接拉、不出确认框", async () => {
    stub({
      "orchestration:graphLibraryStatus": () => new Promise(() => {}),
      [PULL_CHANNEL]: {
        pulled: [{ localId: 3, centralId: "gl-3", created: false }],
        rebind: [],
      },
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    fireEvent.click(pullOf(dialog, "gl-3"));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(PULL_CHANNEL, {
        centralId: "gl-3",
        connId: "c1",
      }),
    );
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    await within(dialog).findByTestId("pull-result");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
