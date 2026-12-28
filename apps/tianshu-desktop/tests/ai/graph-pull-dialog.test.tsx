// @vitest-environment jsdom
/**
 * 「从团队拉取」对话框的覆盖确认与几条闸（工作流团队共享批，设计 §6.5 / 反目标 A1 / A4；
 * 裁定 P-58 / P-59 / P-62；终审修复波 C2 / C4 / C5 / C8 / C10 / C11 / C13）：
 * - 纯函数：mirrorStateOfEntry 按中心条目在镜像状态行表里找它的镜像行（(userId, centralId)
 *   唯一——至多一行）判五态，本机没有它的镜像回 null；needsPullConfirm 只对
 *   localChanged / diverged 为真
 * - 覆盖确认（P-58 快路径）：本机已有镜像且本地有未同步改动（localChanged / diverged）的
 *   条目点「拉取」→ 确认框（与行菜单「拉取更新」同一个框，带「本地未同步的改动会丢失」）、
 *   通道没被调；「取消」/ Esc → 不调、关框、焦点回到那一行的「拉取」；「确认拉取更新」→
 *   入参不带 confirmOverwrite（裁定 P-66：带了会把闭包成员的改动不点名地覆盖掉）、通道
 *   恰一次（没被闸拦）、结果仍由对话框自己的摘要呈现；确认后焦点回到那一行的「拉取」
 *   （C8：按钮在途禁用，等在途结束才聚焦）
 * - 覆盖闸（P-62 / P-66）：通道回 needOverwriteConfirm 时三入口共用 lib/graph-team-overwrite
 *   的规则——客户端没确认过根图的（直接拉）→ 开确认框点名全部名字，确认 → 带
 *   confirmOverwrite: true 再调一次，取消不重发；已确认过根图的（P-58 的确认之后）→ 名单
 *   去掉根图，只剩根图就不再弹、直接带 true 重发一次，还有别的才弹一次只列别的
 * - 镜像状态不可用 fail-closed（P-59）：状态查询没回 / reject → 全部「拉取」禁用 + 理由
 *   （role=status）+「重试」、「删除」照常、通道不调；状态到了 / 零本地图 / 刷新失败但有
 *   陈旧数据 → 可用
 * - 拉取在途不许关框（C2）：Esc / 右上角关闭 / 点遮罩都不关；落地后可关、结果可见
 * - 删除（C10）：在途时两个按钮禁用、「删除」转圈；删成功后焦点落到下一行的「删除」，列表
 *   空了落到对话框的第一个控件
 * - 确认框点遮罩是空操作（C11）；行按钮的可访问名带条目名（C13）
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
  mirrorGraphIdOf,
  mirrorStateOfEntry,
  needsPullConfirm,
  pulledCounts,
  type GraphTeamStatusRow,
} from "../../src-react/domains/ai/orchestration/api/graph-team-library.api";
import {
  askedOverwriteNames,
  unconfirmedOverwriteNames,
} from "../../src-react/domains/ai/orchestration/lib/graph-team-overwrite";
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

const CANCEL = "取消";
const CONFIRM_PULL = "确认拉取更新";
const UPDATE_TITLE = "拉取更新？";
const UPDATE_PLAIN = "将用团队里的版本更新本地工作流。";
const UPDATE_DIVERGED =
  "将用团队里的版本更新本地工作流，本地未同步的改动会丢失。";
const UPDATE_NAMES = (names: string) =>
  `将用团队里的版本更新本地工作流，这些工作流本地未同步的改动会丢失：${names}。`;
const PULL_TITLE = "从团队拉取";
const STATUS_UNAVAILABLE =
  "还没拿到本机工作流的镜像状态，暂时不能拉取：本机已有的工作流可能被覆盖。";
const DELETE_TITLE = "删除中心工作流？";

const PULL_CHANNEL = "orchestration:graphLibraryPull";
const STATUS_CHANNEL = "orchestration:graphLibraryStatus";
const DELETE_CHANNEL = "server:graphLibraryDelete";
const LIST_CHANNEL = "server:graphLibraryList";

// —— 挂载 ——

function stub(handlers: Record<string, unknown> = {}) {
  invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
    if (channel in handlers) {
      const value = handlers[channel];
      return typeof value === "function" ? value(...args) : value;
    }
    if (channel === "orchestration:list") return GRAPHS;
    if (channel === STATUS_CHANNEL) return STATUS;
    if (channel === "server:connectionList") return connections(CONN);
    if (channel === LIST_CHANNEL) return envelope(CENTRAL);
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

/** 给结局处理之后的微任务 / Radix 的定时器一个回合 */
const tick = (ms = 20) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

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
  // DismissableLayer 在 setTimeout(0) 里才挂上 document 的 pointerdown 监听：点遮罩前先等一拍
  await tick(0);
  return dialog;
}

/** 某一行中心条目的「拉取」按钮（可访问名带条目名，C13；确认框开着时对话框被 aria-hidden，
 *  角色查询查不到——开框前先取好） */
const pullOf = (dialog: HTMLElement, id: string) =>
  within(within(dialog).getByTestId(`central-row-${id}`)).getByRole("button", {
    name: /^拉取「/,
  }) as HTMLButtonElement;

/** 某一行中心条目的「删除」按钮 */
const deleteOf = (dialog: HTMLElement, id: string) =>
  within(within(dialog).getByTestId(`central-row-${id}`)).getByRole("button", {
    name: /^删除「/,
  }) as HTMLButtonElement;

const updateConfirm = () =>
  screen.findByRole("alertdialog", { name: UPDATE_TITLE });

const deleteConfirm = () =>
  screen.findByRole("alertdialog", { name: DELETE_TITLE });

const buttonNamed = (scope: HTMLElement, name: string) =>
  within(scope).getByRole("button", { name }) as HTMLButtonElement;

/** Radix 对话框的遮罩：Portal 里排在内容前面那个元素 */
const overlayOf = (content: HTMLElement) =>
  content.previousElementSibling as HTMLElement;

const LANDED = {
  pulled: [{ localId: 3, centralId: "gl-3", created: false, aligned: false }],
  rebind: [],
};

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

  it("pulledCounts：新建 / 更新计数（摘要与拉取更新的提示共用一处算法）", () => {
    expect(pulledCounts([])).toEqual({ created: 0, updated: 0 });
    expect(
      pulledCounts([
        { localId: 1, centralId: "a", created: true, aligned: false },
        { localId: 2, centralId: "b", created: false, aligned: false },
        { localId: 3, centralId: "c", created: false, aligned: true },
      ]),
    ).toEqual({ created: 1, updated: 2 });
  });

  it("mirrorGraphIdOf：按 centralId 找到镜像行的 graphId；没有 / 表不在手 → undefined", () => {
    expect(mirrorGraphIdOf(STATUS, "gl-3")).toBe(3);
    expect(mirrorGraphIdOf(STATUS, "gl-9")).toBeUndefined();
    expect(mirrorGraphIdOf(undefined, "gl-3")).toBeUndefined();
  });

  it("unconfirmedOverwriteNames（裁定 P-66）：已确认过根图的去掉根图（只看第一个名字——主进程根在前）；没确认过 / 根不在首位 / 根名不知道 → 原样给", () => {
    const root = { confirmed: true, name: "本地有改" };
    expect(unconfirmedOverwriteNames(["本地有改"], root)).toEqual([]);
    expect(unconfirmedOverwriteNames(["本地有改", "子流程"], root)).toEqual([
      "子流程",
    ]);
    // 没确认过根图：名单原样
    expect(
      unconfirmedOverwriteNames(["本地有改", "子流程"], {
        confirmed: false,
        name: "本地有改",
      }),
    ).toEqual(["本地有改", "子流程"]);
    // 根不在名单里（只有别的图有改动）：第一个哪怕同名也不动它
    expect(unconfirmedOverwriteNames(["子流程"], root)).toEqual(["子流程"]);
    expect(unconfirmedOverwriteNames(["别的", "本地有改"], root)).toEqual([
      "别的",
      "本地有改",
    ]);
    // 根名不知道（镜像行还没对上图）：宁多问一次
    expect(
      unconfirmedOverwriteNames(["本地有改"], {
        confirmed: true,
        name: undefined,
      }),
    ).toEqual(["本地有改"]);
    expect(unconfirmedOverwriteNames([], root)).toEqual([]);
  });

  it("askedOverwriteNames：闸的结局取名；别的结局 / 没回包 → null", () => {
    expect(
      askedOverwriteNames({ needOverwriteConfirm: { names: ["a"] } }),
    ).toEqual(["a"]);
    expect(askedOverwriteNames({ detached: true })).toBeNull();
    expect(askedOverwriteNames(LANDED)).toBeNull();
    expect(askedOverwriteNames(null)).toBeNull();
  });
});

// —— 对话框：覆盖确认 ——

describe("从团队拉取：对本地有未同步改动的镜像先确认（裁定 P-58）", () => {
  it("本地有改（localChanged）：确认框带「丢失」那句、通道没被调；「取消」→ 不调、关框、焦点回到那一行的「拉取」", async () => {
    stub();
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-3");
    expect(pull.getAttribute("aria-label")).toBe("拉取「本地有改」");
    expect(deleteOf(dialog, "gl-3").getAttribute("aria-label")).toBe(
      "删除「本地有改」",
    );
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

  it("点遮罩是空操作（Radix AlertDialog，C11）：确认框不关、通道不调", async () => {
    stub();
    renderPage();
    await settle();
    await openPullDialog();
    fireEvent.click(
      pullOf(screen.getByRole("dialog", { name: PULL_TITLE }), "gl-3"),
    );
    const alert = await updateConfirm();
    const overlay = overlayOf(alert);
    expect(overlay).toBeTruthy();
    fireEvent.pointerDown(overlay, { button: 0 });
    fireEvent.click(overlay);
    await tick();
    expect(
      screen.getByRole("alertdialog", { name: UPDATE_TITLE }),
    ).toBeTruthy();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(0);
    // 只有「取消」与 Esc 关框
    fireEvent.click(buttonNamed(alert, CANCEL));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("「确认拉取更新」（P-58 快路径）：入参 { centralId, connId } 不带 confirmOverwrite（裁定 P-66）、通道恰一次（没被闸拦）；结果仍由对话框自己的摘要呈现；焦点回到那一行的「拉取」（C8）", async () => {
    stub({ [PULL_CHANNEL]: LANDED });
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-3");
    fireEvent.click(pull);
    const alert = await updateConfirm();
    fireEvent.click(buttonNamed(alert, CONFIRM_PULL));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(PULL_CHANNEL, {
        centralId: "gl-3",
        connId: "c1",
      }),
    );
    await waitFor(() =>
      expect(
        within(dialog).queryByText("已拉取 1 个工作流（新建 0 / 更新 1）"),
      ).toBeTruthy(),
    );
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    expect(callsOf(PULL_CHANNEL)[0][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
    });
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
    // C8：确认那一刻按钮在途禁用、关框还焦点无效——在途结束后焦点回到这一行的「拉取」
    await waitFor(() => expect(document.activeElement).toBe(pull));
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
      release(LANDED);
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
    "%s：不出确认框、直接调通道（入参不带 mirrorGraphId、不带 confirmOverwrite）",
    async (_label, id) => {
      stub({
        [PULL_CHANNEL]: {
          pulled: [
            { localId: 9, centralId: id, created: true, aligned: false },
          ],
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
});

// —— 对话框：主进程的覆盖闸（裁定 P-62） ——

describe("从团队拉取：通道回覆盖闸时点名本机工作流（裁定 P-62）", () => {
  const NAMES = ["子流程", "主流程"];

  function stubAsk() {
    let asked = false;
    stub({
      [PULL_CHANNEL]: () => {
        if (!asked) {
          asked = true;
          return Promise.resolve({ needOverwriteConfirm: { names: NAMES } });
        }
        return Promise.resolve({
          pulled: [
            { localId: 9, centralId: "gl-1", created: true, aligned: false },
          ],
          rebind: [],
        });
      },
    });
  }

  it("客户端看不出要确认的条目：第一次拉被主进程拦下 → 开确认框点名（什么都不写）；确认 → 带 confirmOverwrite: true 再调一次，结果仍由对话框呈现", async () => {
    stubAsk();
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-1");
    fireEvent.click(pull);
    const alert = await updateConfirm();
    expect(
      within(alert).getByText(UPDATE_NAMES("子流程、主流程")),
    ).toBeTruthy();
    expect(within(alert).queryByText(UPDATE_DIVERGED)).toBeNull();
    expect(within(alert).queryByText(UPDATE_PLAIN)).toBeNull();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    expect(callsOf(PULL_CHANNEL)[0][1]).toEqual({
      centralId: "gl-1",
      connId: "c1",
    });
    expect(within(dialog).queryByTestId("pull-result")).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
    // 确认框开着时通道不再被调
    await tick();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    fireEvent.click(buttonNamed(alert, CONFIRM_PULL));
    await waitFor(() => expect(callsOf(PULL_CHANNEL)).toHaveLength(2));
    expect(callsOf(PULL_CHANNEL)[1][1]).toEqual({
      centralId: "gl-1",
      connId: "c1",
      confirmOverwrite: true,
    });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(
      await within(dialog).findByText("已拉取 1 个工作流（新建 1 / 更新 0）"),
    ).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(pull));
  });

  it("「取消」/ Esc：不重发（通道始终一次）、确认框关掉、拉取对话框还开着、没有结果", async () => {
    stubAsk();
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-1");
    fireEvent.click(pull);
    const alert = await updateConfirm();
    // 确认框是在 act 之外（通道回包的微任务里）开的：等一拍让它的被动副作用落定（拉取对话框
    // 那一层在确认框开了之后才摘掉自己的 Esc 监听——不等的话这一下 Esc 两层都会收到）
    await tick(0);
    fireEvent.keyDown(alert, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await tick();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: PULL_TITLE })).toBeTruthy();
    expect(within(dialog).queryByTestId("pull-result")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(pull));
  });
});

// —— 对话框：已确认过根图之后闸点名（裁定 P-66） ——

describe("从团队拉取：P-58 确认之后闸点名——已确认过的根图不再问（裁定 P-66）", () => {
  /** 行 3「本地有改」的镜像行就叫「本地有改」：第一次不带 confirmOverwrite 的拉取回闸、第二次落地 */
  function stubGate(names: string[]) {
    let asked = false;
    stub({
      [PULL_CHANNEL]: (input: { confirmOverwrite?: boolean }) => {
        if (input.confirmOverwrite !== true && !asked) {
          asked = true;
          return Promise.resolve({ needOverwriteConfirm: { names } });
        }
        return Promise.resolve(LANDED);
      },
    });
  }

  it("(a) 根图已确认 + 名单只有根：不再弹、直接带 confirmOverwrite: true 重发恰一次；结果呈现、焦点回到「拉取」", async () => {
    stubGate(["本地有改"]);
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-3");
    fireEvent.click(pull);
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    await waitFor(() =>
      expect(
        within(dialog).queryByText("已拉取 1 个工作流（新建 0 / 更新 1）"),
      ).toBeTruthy(),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // 给结局处理之后的微任务一个回合再数：始终两次——第一次不带标记，第二次带
    await tick();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(2);
    expect(callsOf(PULL_CHANNEL)[0][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
    });
    expect(callsOf(PULL_CHANNEL)[1][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
      confirmOverwrite: true,
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(pull));
  });

  it("(b) 名单含根与子：只弹一次、只列子流程；确认 → 带 confirmOverwrite: true 再调一次（共两次）", async () => {
    stubGate(["本地有改", "子流程"]);
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-3");
    fireEvent.click(pull);
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    const named = await updateConfirm();
    expect(within(named).getByText(UPDATE_NAMES("子流程"))).toBeTruthy();
    expect(
      within(named).queryByText(UPDATE_NAMES("本地有改、子流程")),
    ).toBeNull();
    expect(within(named).queryByText(UPDATE_DIVERGED)).toBeNull();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    // 点名确认框开着时通道不再被调
    await tick();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    fireEvent.click(buttonNamed(named, CONFIRM_PULL));
    await waitFor(() =>
      expect(
        within(dialog).queryByText("已拉取 1 个工作流（新建 0 / 更新 1）"),
      ).toBeTruthy(),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await tick();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(2);
    expect(callsOf(PULL_CHANNEL)[1][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
      confirmOverwrite: true,
    });
    await waitFor(() => expect(document.activeElement).toBe(pull));
  });

  it("(d) 只列子流程的那次点名「取消」/ Esc：不重发（通道始终一次）、没有结果", async () => {
    stubGate(["本地有改", "子流程"]);
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const pull = pullOf(dialog, "gl-3");
    fireEvent.click(pull);
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    const named = await updateConfirm();
    await tick(0);
    fireEvent.keyDown(named, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await tick();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(1);
    expect(within(dialog).queryByTestId("pull-result")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(pull));
  });

  it("镜像行在本机改过名：根图按本机镜像行的名字对（不是中心条目名）", async () => {
    // 状态行表不变（行 3 是 gl-3 的镜像），图列表里行 3 叫「本地改名」：闸点名用本机名
    stub({
      "orchestration:list": GRAPHS.map((g) =>
        g.id === 3 ? { ...g, name: "本地改名" } : g,
      ),
      [PULL_CHANNEL]: (input: { confirmOverwrite?: boolean }) =>
        input.confirmOverwrite === true
          ? Promise.resolve(LANDED)
          : Promise.resolve({
              needOverwriteConfirm: { names: ["本地改名"] },
            }),
    });
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    fireEvent.click(pullOf(dialog, "gl-3"));
    fireEvent.click(buttonNamed(await updateConfirm(), CONFIRM_PULL));
    await waitFor(() =>
      expect(
        within(dialog).queryByText("已拉取 1 个工作流（新建 0 / 更新 1）"),
      ).toBeTruthy(),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await tick();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(2);
    expect(callsOf(PULL_CHANNEL)[1][1]).toEqual({
      centralId: "gl-3",
      connId: "c1",
      confirmOverwrite: true,
    });
  });
});

// —— 对话框：镜像状态不可用 fail-closed（裁定 P-59） ——

describe("从团队拉取：镜像状态不可用时 fail-closed（裁定 P-59）", () => {
  const STATUS_NOTICE = "mirror-status-unavailable";

  it("状态查询没回：全部「拉取」禁用、「删除」照常、列表上方出理由（role=status）与「重试」；点了也不调通道、不出确认框", async () => {
    stub({ [STATUS_CHANNEL]: () => new Promise(() => {}) });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    const notice = within(dialog).getByRole("status");
    expect(notice.getAttribute("data-testid")).toBe(STATUS_NOTICE);
    expect(notice.textContent).toContain(STATUS_UNAVAILABLE);
    expect(within(notice).getByRole("button", { name: "重试" })).toBeTruthy();
    for (const id of ["gl-1", "gl-2", "gl-3", "gl-4", "gl-5"]) {
      expect(pullOf(dialog, id).disabled).toBe(true);
      expect(pullOf(dialog, id).getAttribute("title")).toBe(STATUS_UNAVAILABLE);
      expect(deleteOf(dialog, id).disabled).toBe(false);
    }
    fireEvent.click(pullOf(dialog, "gl-3"));
    fireEvent.click(pullOf(dialog, "gl-1"));
    await tick();
    expect(callsOf(PULL_CHANNEL)).toHaveLength(0);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByTestId("pull-result")).toBeNull();
  });

  it("状态到了：理由消失、「拉取」放开", async () => {
    let release!: (value: unknown) => void;
    stub({
      [STATUS_CHANNEL]: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    expect(within(dialog).getByRole("status")).toBeTruthy();
    expect(pullOf(dialog, "gl-1").disabled).toBe(true);
    await act(async () => {
      release(STATUS);
    });
    await waitFor(() => expect(pullOf(dialog, "gl-1").disabled).toBe(false));
    expect(within(dialog).queryByRole("status")).toBeNull();
  });

  it("状态查询 reject：禁用 + 理由；「重试」再调状态通道，拿到之后放开", async () => {
    let attempts = 0;
    stub({
      [STATUS_CHANNEL]: () => {
        attempts += 1;
        return attempts < 3
          ? Promise.reject(new Error("Error: database is locked"))
          : Promise.resolve(STATUS);
      },
    });
    renderPage();
    await screen.findByRole("table");
    const dialog = await openPullDialog();
    await waitFor(() => expect(pullOf(dialog, "gl-1").disabled).toBe(true));
    expect(within(dialog).getByRole("status").textContent).toContain(
      STATUS_UNAVAILABLE,
    );
    expect(callsOf(STATUS_CHANNEL)).toHaveLength(1);
    const retry = within(dialog).getByRole("button", { name: "重试" });
    fireEvent.click(retry);
    await waitFor(() => expect(callsOf(STATUS_CHANNEL)).toHaveLength(2));
    // 第二次还是失败：仍禁用、理由还在
    await tick();
    expect(pullOf(dialog, "gl-1").disabled).toBe(true);
    expect(within(dialog).getByRole("status")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(pullOf(dialog, "gl-1").disabled).toBe(false));
    expect(callsOf(STATUS_CHANNEL)).toHaveLength(3);
    expect(within(dialog).queryByRole("status")).toBeNull();
  });

  it("刷新失败但手里有陈旧数据：算已知——「拉取」照常可用、没有理由行", async () => {
    let fail = false;
    stub({
      [STATUS_CHANNEL]: () =>
        fail
          ? Promise.reject(new Error("Error: database is locked"))
          : Promise.resolve(STATUS),
    });
    const client = renderPage();
    await settle();
    // 图集合变了 → 状态查询重取；这次失败，缓存里的行表还在
    fail = true;
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
      if (channel === "orchestration:list") {
        return [...GRAPHS, graph(9, "刚拉下来的")];
      }
      return base(channel, ...args);
    });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["orchestration", "graphs"] });
    });
    await screen.findByTestId("graph-row-9");
    await waitFor(() =>
      expect(callsOf(STATUS_CHANNEL).length).toBeGreaterThan(1),
    );
    await tick();
    const dialog = await openPullDialog();
    expect(within(dialog).queryByRole("status")).toBeNull();
    expect(pullOf(dialog, "gl-1").disabled).toBe(false);
  });
});

// —— 对话框：拉取在途不许关框（C2） ——

describe("从团队拉取：拉取在途不许关框（C2，反目标 A4）", () => {
  it("在途时 Esc / 右上角关闭 / 点遮罩都不关；落地后可关、结果先可见", async () => {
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
    fireEvent.click(pullOf(dialog, "gl-1"));
    await waitFor(() => expect(callsOf(PULL_CHANNEL)).toHaveLength(1));
    await tick(0);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: PULL_TITLE })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: PULL_TITLE })).toBeTruthy();
    const overlay = overlayOf(dialog);
    expect(overlay).toBeTruthy();
    fireEvent.pointerDown(overlay, { button: 0 });
    fireEvent.click(overlay);
    await tick();
    expect(screen.getByRole("dialog", { name: PULL_TITLE })).toBeTruthy();
    // 落地：结果可见，这时才关得了
    await act(async () => {
      release(LANDED);
    });
    expect(
      await within(dialog).findByText("已拉取 1 个工作流（新建 0 / 更新 1）"),
    ).toBeTruthy();
    await waitFor(() => expect(pullOf(dialog, "gl-1").disabled).toBe(false));
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: PULL_TITLE })).toBeNull(),
    );
  });
});

// —— 对话框：删除的在途态与删后焦点（C10） ——

describe("从团队拉取：删除确认框的在途态与关框后的焦点（C10）", () => {
  it("在途：两个按钮禁用、「删除」转圈、Esc 不关；删成功后焦点落到下一行的「删除」", async () => {
    let release!: (value: unknown) => void;
    let deleted = false;
    stub({
      [DELETE_CHANNEL]: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      [LIST_CHANNEL]: () =>
        envelope(deleted ? CENTRAL.filter((e) => e.id !== "gl-2") : CENTRAL),
    });
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    fireEvent.click(deleteOf(dialog, "gl-2"));
    const alert = await deleteConfirm();
    const confirmButton = buttonNamed(alert, "删除");
    fireEvent.click(confirmButton);
    await waitFor(() => expect(callsOf(DELETE_CHANNEL)).toHaveLength(1));
    await tick(0);
    expect(within(alert).getByRole("button", { name: "删除" }).disabled).toBe(
      true,
    );
    expect(
      within(alert)
        .getByRole("button", { name: "删除" })
        .getAttribute("aria-busy"),
    ).toBe("true");
    expect(within(alert).getByRole("button", { name: CANCEL }).disabled).toBe(
      true,
    );
    expect(alert.querySelector(".animate-spin")).toBeTruthy();
    fireEvent.keyDown(alert, { key: "Escape" });
    expect(
      screen.getByRole("alertdialog", { name: DELETE_TITLE }),
    ).toBeTruthy();
    deleted = true;
    await act(async () => {
      release(envelope(null));
    });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() =>
      expect(screen.queryByTestId("central-row-gl-2")).toBeNull(),
    );
    // 不再落 body：相邻条目（gl-3）的「删除」
    await waitFor(() =>
      expect(document.activeElement).toBe(deleteOf(dialog, "gl-3")),
    );
  });

  it("取消 / 删除失败：焦点照常回到那一行的「删除」", async () => {
    stub({
      [DELETE_CHANNEL]: {
        status: 403,
        body: { success: false, message: "forbidden" },
      },
    });
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    const target = deleteOf(dialog, "gl-3");
    fireEvent.click(target);
    fireEvent.click(buttonNamed(await deleteConfirm(), CANCEL));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(target));
    fireEvent.click(target);
    fireEvent.click(buttonNamed(await deleteConfirm(), "删除"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "无权删除该中心条目（仅创建者或 owner）",
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(target));
  });

  it("删掉仅剩的一条：列表空了，焦点落到对话框里的第一个控件（关掉确认框后不在 body 上）", async () => {
    let deleted = false;
    stub({
      [DELETE_CHANNEL]: () => {
        deleted = true;
        return envelope(null);
      },
      [LIST_CHANNEL]: () =>
        envelope(deleted ? [] : [entry("gl-1", "只有一条", 1)]),
    });
    renderPage();
    await settle();
    const dialog = await openPullDialog();
    fireEvent.click(deleteOf(dialog, "gl-1"));
    fireEvent.click(buttonNamed(await deleteConfirm(), "删除"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await within(dialog).findByText("团队工作流库还是空的");
    await waitFor(() =>
      expect((dialog as HTMLElement).contains(document.activeElement)).toBe(
        true,
      ),
    );
    expect(document.activeElement).not.toBe(document.body);
  });
});
