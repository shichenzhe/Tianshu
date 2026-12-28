// @vitest-environment jsdom
/**
 * 中心版本链对话框（工作流团队共享 Task 9，设计 §5.2 / §7.2；裁定 P-54 / P-55）：
 * - 入口：镜像行的行菜单「中心版本历史」已接线——点了打开对话框（标题 + 工作流名 +
 *   「两条线」说明），版本链取自直通 server:graphLibraryVersions；纯本地行没有这一项；
 *   没有团队连接只 toast、不开框。
 * - 版本链：按版本号降序渲染（版本 / 名称 / 修改人 / 时间），「当前」只在最高的一版；
 *   缺省选中当前版本（基准是它的前一版——差异读作「v2 → v3」、没有恢复按钮）；选某一版
 *   取 versionGet，详情出名称 / 描述 / 修改人 / 时间；缺省基准是当前版本（裁定 P-56），
 *   差异读作「基准 → 选中版本」（diffGraphVersions 的实参次序用探针钉住），基准可切换；
 *   只有一版时基准是它自己。
 * - 回滚：只有非当前行有「恢复到这一版」→ 确认框 → Rollback { graphId, targetVersion,
 *   expectedVersion = 中心当前版本 }；成功 toast 带新版本号，版本链与中心列表重取
 *   （镜像行随之出「拉取更新」）、本地镜像列不动，焦点落到新选中的「当前」行；409 →
 *   冲突 toast 带中心当前版本与修改人并重取；其它失败 → 「恢复失败：…」；取消不调通道；
 *   连点只发一个；数据面自己也不对当前版本发请求（按钮之外的第二道）。
 * - 关框：焦点回到那一行的「⋯」触发器（uitest use-return-focus 口径）。
 * - 纯函数：缺省基准、基准的决议、降序、两版对比的实参次序；zh / en 文案键树一致。
 * 真实 i18n（zh-CN）据文案断言；IPC 整体替身（invoke 按通道回数据，形态与
 * graph-sync-flow.test 同款）。diffGraphVersions 包一层探针（仍调真实现）。仓库未装
 * jest-dom，断言直读 DOM。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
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
  MOUSE_POINTER_DOWN,
  removeRadixStubs,
  selectOption,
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
/** diffGraphVersions 包一层探针（仍调真实现）：钉「基准在前、选中版本在后」的实参次序 */
vi.mock("@tianshu/core/graph-version-diff", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@tianshu/core/graph-version-diff")>();
  return { ...actual, diffGraphVersions: vi.fn(actual.diffGraphVersions) };
});

import "../../src-react/i18n";
import { diffGraphVersions } from "@tianshu/core/graph-version-diff";
import type {
  GraphLibraryVersionDetail,
  GraphLibraryVersionRow,
} from "@tianshu/protocol";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";
import type { GraphTeamStatusRow } from "../../src-react/domains/ai/orchestration/api/graph-team-library.api";
import {
  centralVersionKey,
  centralVersionsKey,
  defaultBaselineVersion,
  diffCentralVersions,
  resolveBaselineVersion,
  sortVersionsDesc,
} from "../../src-react/domains/ai/orchestration/lib/graph-central-version-view";
import { useGraphCentralVersions } from "../../src-react/domains/ai/orchestration/hooks/use-graph-central-versions";
import GraphListView from "../../src-react/domains/ai/orchestration/views/GraphListView";
import { formatDateTime } from "../../src-react/domains/ai/automation/lib/run-display";
import zhChat from "../../src-react/i18n/locales/zh-CN/chat.json";
import enChat from "../../src-react/i18n/locales/en-US/chat.json";
import i18n from "../../src-react/i18n";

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

/** 两行：纯本地（行 1）/ 中心条目 gl-2 的镜像（行 2，与中心 v3 对齐） */
const GRAPHS = [graph(1, "纯本地", 3), graph(2, "镜像")];

const statusRow = (
  over: Partial<GraphTeamStatusRow> = {},
): GraphTeamStatusRow => ({
  centralId: null,
  centralVersion: null,
  lastSyncedLocalVersion: null,
  localVersion: 1,
  ...over,
});

const STATUS: Record<string, GraphTeamStatusRow> = {
  "1": statusRow({ localVersion: 3 }),
  "2": statusRow({
    centralId: "gl-2",
    centralVersion: 3,
    lastSyncedLocalVersion: 1,
    localVersion: 1,
  }),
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

/** 中心列表：gl-2 在 v3（与镜像记录的 centralVersion 相等 → 与中心一致） */
const CENTRAL = [entry("gl-2", "镜像", 3)];
/** 回滚成功之后：中心到 v4 → 行 2 变成「中心有更新」 */
const CENTRAL_AFTER = [entry("gl-2", "镜像", 4)];

const envelope = (data: unknown) => ({
  status: 200,
  body: { code: "2000", success: true, data, message: "success" },
});
const failure = (status: number, message: string) => ({
  status,
  body: { code: String(status), success: false, data: null, message },
});

// —— 中心版本链：gl-2 的三版 ——

const node = (id: string, name: string) => ({ id, name, kind: "llm" });
const edge = (from: string, to: string) => ({ from, to });
const graphJson = (nodes: object[], edges: object[]) =>
  JSON.stringify({ nodes, edges });

/** 三版的图：一版比一版多一个节点 */
const G1 = graphJson([node("a", "写稿")], [edge("a", "END")]);
const G2 = graphJson(
  [node("a", "写稿"), node("b", "总结")],
  [edge("a", "b"), edge("b", "END")],
);
const G3 = graphJson(
  [node("a", "写稿"), node("b", "总结"), node("c", "补充")],
  [edge("a", "b"), edge("b", "c"), edge("c", "END")],
);

const row = (
  version: number,
  name: string,
  modifiedBy: string,
  modifiedAt: string,
): GraphLibraryVersionRow => ({ version, name, modifiedBy, modifiedAt });

const V1 = row(1, "镜像-一", "张三", "2026-12-28T07:30:00.000Z");
const V2 = row(2, "镜像-二", "李四", "2026-12-28T08:30:00.000Z");
const V3 = row(3, "镜像-三", "王五", "2026-12-28T09:30:00.000Z");
/** 新的在前 */
const CHAIN = [V3, V2, V1];
/** 回滚到第 2 版产生的那一版（内容是第 2 版的） */
const V4 = row(4, "镜像-二", "我", "2026-12-28T10:30:00.000Z");
const CHAIN_AFTER = [V4, ...CHAIN];

const detail = (
  item: GraphLibraryVersionRow,
  description: string | null,
  json: string,
): GraphLibraryVersionDetail => ({
  version: item.version,
  name: item.name,
  description,
  graphJson: json,
  refsJson: "[]",
  modifiedBy: item.modifiedBy,
  modifiedAt: item.modifiedAt,
});

const DETAILS: Record<number, GraphLibraryVersionDetail> = {
  1: detail(V1, null, G1),
  2: detail(V2, "第二版的描述", G2),
  3: detail(V3, "第二版的描述", G3),
  4: detail(V4, "第二版的描述", G2),
};

// —— 文案（zh-CN）——

const TITLE = "中心版本历史";
const NOTE = "这是团队中心库的版本链，与本地的版本历史是两条线。";
const PUBLISH = "发布到团队";
const PULL_UPDATE = "拉取更新";
const NO_CONNECTION = "请先连接无头服务端";
const CANCEL = "取消";
const ROLLBACK = "恢复到这一版";
const RESTORE = "恢复";
const DONE = "已恢复：中心现在是 v4";
const CONFLICT = "团队里已有更新的版本（v5，赵六），列表已刷新";
const NONE = "没有变化";
/** 基准下拉里「它自己」那一项（只有一版时才有） */
const SELF_OPTION = "与自身对比（只有这一版）";
const caption = () =>
  within(dialog()).getByTestId("central-diff-caption").textContent;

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
    if (channel === "server:graphLibraryVersions") return envelope(CHAIN);
    if (channel === "server:graphLibraryVersionGet") {
      const { version } = args[0] as { version: number };
      return envelope(DETAILS[version]);
    }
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
const callsOf = (channel: string) =>
  invoke.mock.calls.filter((c) => c[0] === channel);
/** 取过详情的版本号（切换选中行时缓存里的详情已过期、会顺带重取，所以只看集合不看次数） */
const fetchedVersions = () =>
  callsOf("server:graphLibraryVersionGet").map(
    (c) => (c[1] as { version: number }).version,
  );
const labels = (items: HTMLElement[]) => items.map((i) => i.textContent);
const buttonNamed = (scope: HTMLElement, name: string) =>
  within(scope).getByRole("button", { name }) as HTMLButtonElement;

/** 等镜像状态与中心列表到位：行 2 的标记出来 */
const settle = async () => {
  await screen.findByRole("table");
  await screen.findByTestId("graph-central-badge-2");
};

/** 打开一行的「团队共享」菜单（先关掉上一次开着的菜单），回菜单项 */
async function openTeamMenu(graphId: number): Promise<HTMLElement[]> {
  const open = screen.queryByRole("menu");
  if (open !== null) {
    fireEvent.keyDown(open, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  }
  await waitFor(() =>
    expect(
      (
        within(rowOf(graphId)).getByRole("button", {
          name: "团队共享",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  const trigger = within(rowOf(graphId)).getByRole("button", {
    name: "团队共享",
  });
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

const dialog = () => screen.getByRole("dialog", { name: TITLE });
const versionRow = (version: number) =>
  within(dialog()).getByTestId(`central-version-row-${version}`);
const queryRollbackButton = () =>
  within(dialog()).queryByRole("button", { name: ROLLBACK });
/** 等版本链到位（最旧的一行出来） */
const chainReady = async () => {
  await within(dialog()).findByTestId("central-version-row-1");
  // 缺省选中的当前版本：等它的详情到手（差异面板出来）才算稳
  await within(dialog()).findByTestId("versions-diff");
};
/** 经行菜单打开对话框，等版本链与缺省选中版本的详情到位 */
async function openDialog(graphId = 2): Promise<HTMLElement> {
  await choose(graphId, TITLE);
  await screen.findByRole("dialog", { name: TITLE });
  await chainReady();
  return dialog();
}
/** 选某一版，等它的详情到手 */
async function selectVersion(version: number): Promise<void> {
  fireEvent.click(versionRow(version));
  await within(dialog()).findByTestId("central-version-facts");
  await waitFor(() =>
    expect(
      within(dialog()).getByTestId("central-diff-caption").textContent,
    ).toContain(`v${version}`),
  );
}
/** 点「恢复到这一版」→ 确认框 */
const confirmDialog = () =>
  screen.findByRole("alertdialog", { name: "恢复到 v2？" });
/** 关掉对话框（Esc），等它卸掉 */
async function closeDialog(): Promise<void> {
  fireEvent.keyDown(dialog(), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

const diffSpy = () => vi.mocked(diffGraphVersions);

beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
beforeEach(() => {
  invoke.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  toast.warning.mockReset();
  toast.info.mockReset();
  diffSpy().mockClear();
  useHostStore.setState({ activeHost: { kind: "local" } });
});
afterEach(() => {
  cleanup();
  useHostStore.setState({ activeHost: { kind: "local" } });
});

// —— 入口 ——

describe("入口：行菜单「中心版本历史」", () => {
  it("镜像行：已接线——点了打开对话框（标题 + 工作流名 + 两条线说明），版本链取自 server:graphLibraryVersions；纯本地行没有这一项", async () => {
    stub();
    renderPage();
    await settle();
    expect(labels(await openTeamMenu(1))).toEqual([PUBLISH]);
    const items = await openTeamMenu(2);
    expect(labels(items)).toEqual([TITLE]);
    expect(items[0].getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(items[0]);
    const box = await screen.findByRole("dialog", { name: TITLE });
    expect(within(box).getByText("镜像")).toBeTruthy();
    expect(within(box).getByText(NOTE)).toBeTruthy();
    await within(box).findByTestId("central-version-row-1");
    expect(invoke).toHaveBeenCalledWith(
      "server:graphLibraryVersions",
      { graphId: "gl-2" },
      "c1",
    );
  });

  it("没有团队连接：点了只 toast、不开框、不调直通", async () => {
    stub({ "server:connectionList": NO_CONNECTIONS });
    renderPage();
    await settle();
    await choose(2, TITLE);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(NO_CONNECTION),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(callsOf("server:graphLibraryVersions")).toHaveLength(0);
    expect(callsOf("server:graphLibraryVersionGet")).toHaveLength(0);
  });
});

// —— 版本链 ——

describe("版本链：只读浏览", () => {
  it("按版本号降序渲染（版本 / 名称 / 修改人 / 时间），「当前」只在最高的一版", async () => {
    // 接口回的次序不打乱展示：乱序给，界面照版本号降序
    stub({
      "server:graphLibraryVersions": envelope([V1, V3, V2]),
    });
    renderPage();
    await settle();
    const box = await openDialog();
    const rows = within(box).getAllByTestId(/^central-version-row-\d+$/);
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual([
      "central-version-row-3",
      "central-version-row-2",
      "central-version-row-1",
    ]);
    const second = versionRow(2);
    expect(second.textContent).toContain("v2");
    expect(within(second).getByText("镜像-二")).toBeTruthy();
    expect(within(second).getByText("李四")).toBeTruthy();
    expect(second.textContent).toContain(formatDateTime(V2.modifiedAt));
    expect(second.textContent).not.toContain(formatDateTime(V3.modifiedAt));
    expect(
      within(versionRow(3)).getByTestId("central-version-current-3")
        .textContent,
    ).toBe("当前");
    for (const version of [2, 1]) {
      expect(
        within(versionRow(version)).queryByTestId(
          `central-version-current-${version}`,
        ),
      ).toBeNull();
    }
    expect(within(box).getAllByText("当前")).toHaveLength(1);
    for (const version of [3, 2, 1]) {
      expect(versionRow(version).tagName).toBe("BUTTON");
    }
  });

  it("缺省选中当前版本：取 versionGet(v3) 与它的前一版 v2（基准），差异面板读作「v2 → v3」；没有恢复按钮", async () => {
    stub();
    renderPage();
    await settle();
    await openDialog();
    expect(versionRow(3).getAttribute("aria-current")).toBe("true");
    expect(versionRow(2).getAttribute("aria-current")).toBeNull();
    expect(invoke).toHaveBeenCalledWith(
      "server:graphLibraryVersionGet",
      { graphId: "gl-2", version: 3 },
      "c1",
    );
    // 当前版本的基准是前一版 v2：取了它的详情（共两次）
    expect(invoke).toHaveBeenCalledWith(
      "server:graphLibraryVersionGet",
      { graphId: "gl-2", version: 2 },
      "c1",
    );
    expect(callsOf("server:graphLibraryVersionGet")).toHaveLength(2);
    expect(caption()).toBe("对照：v2 → v3");
    expect(
      await within(dialog()).findByText('名称："镜像-二" → "镜像-三"'),
    ).toBeTruthy();
    // 实参次序：基准（v2）在前、选中版本（v3）在后
    expect(diffSpy()).toHaveBeenLastCalledWith(
      expect.objectContaining({ graph: JSON.parse(G2) }),
      expect.objectContaining({ graph: JSON.parse(G3) }),
    );
    expect(queryRollbackButton()).toBeNull();
  });

  it("缺省基准是当前版本（P-56）：选 v1、v2 都与 v3 比（diffGraphVersions(v3, 选中)）；选当前版本 v3 与前一版 v2 比", async () => {
    stub();
    renderPage();
    await settle();
    await openDialog();
    expect(caption()).toBe("对照：v2 → v3");
    await selectVersion(2);
    expect(caption()).toBe("对照：v3 → v2");
    expect(diffSpy()).toHaveBeenLastCalledWith(
      expect.objectContaining({ graph: JSON.parse(G3) }),
      expect.objectContaining({ graph: JSON.parse(G2) }),
    );
    await selectVersion(1);
    // 取过 v1 的详情；基准仍是 v3（不是它的前一版 v2——探针钉住实参）
    expect(fetchedVersions()).toContain(1);
    expect(caption()).toBe("对照：v3 → v1");
    expect(
      await within(dialog()).findByText('名称："镜像-三" → "镜像-一"'),
    ).toBeTruthy();
    expect(diffSpy()).toHaveBeenLastCalledWith(
      expect.objectContaining({ graph: JSON.parse(G3) }),
      expect.objectContaining({ graph: JSON.parse(G1) }),
    );
  });

  it("只有一版：基准是它自己——下拉里只有「它自己」这一项并选中，差异「v1 → v1」出「没有变化」；没有恢复按钮", async () => {
    stub({ "server:graphLibraryVersions": envelope([V1]) });
    renderPage();
    await settle();
    await openDialog();
    expect(caption()).toBe("对照：v1 → v1");
    expect(within(dialog()).getByTestId("versions-diff").textContent).toBe(
      NONE,
    );
    expect(callsOf("server:graphLibraryVersionGet")).toHaveLength(1);
    expect(queryRollbackButton()).toBeNull();
    fireEvent.pointerDown(
      within(dialog()).getByTestId("central-baseline-select"),
      MOUSE_POINTER_DOWN,
    );
    expect(labels(await screen.findAllByRole("option"))).toEqual([SELF_OPTION]);
  });

  it("另选过「它自己」之后链长了一版：这一版不再是当前，基准退回缺省（当前版本 v2）", async () => {
    let grown = false;
    stub({
      "server:graphLibraryVersions": () => envelope(grown ? [V2, V1] : [V1]),
    });
    const client = renderPage();
    await settle();
    await openDialog();
    // 选中的就是这一版（另选过，链长了之后选中不跟着第一行走）
    fireEvent.click(versionRow(1));
    await selectOption(
      within(dialog()).getByTestId("central-baseline-select"),
      SELF_OPTION,
    );
    expect(caption()).toBe("对照：v1 → v1");
    grown = true;
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ["graphTeamLibrary", "centralVersions"],
      });
    });
    await within(dialog()).findByTestId("central-version-row-2");
    // 选中仍是 v1（另选过）；基准不再是「它自己」——下拉里没有这一项了
    expect(versionRow(1).getAttribute("aria-current")).toBe("true");
    await waitFor(() => expect(caption()).toBe("对照：v2 → v1"));
    expect(
      await within(dialog()).findByText('名称："镜像-二" → "镜像-一"'),
    ).toBeTruthy();
    fireEvent.pointerDown(
      within(dialog()).getByTestId("central-baseline-select"),
      MOUSE_POINTER_DOWN,
    );
    expect(labels(await screen.findAllByRole("option"))).toEqual([
      "v2 · 镜像-二",
    ]);
  });

  it("基准那一版读取失败：差异处出原因与「重试」（详情与基准下拉照旧）；重试到手后出差异", async () => {
    let attempts = 0;
    stub({
      "server:graphLibraryVersionGet": (input: { version: number }) => {
        if (input.version === 2) {
          attempts += 1;
          if (attempts < 2) {
            return Promise.resolve(failure(500, "数据库不可用"));
          }
        }
        return Promise.resolve(envelope(DETAILS[input.version]));
      },
    });
    renderPage();
    await settle();
    await choose(2, TITLE);
    const error = await screen.findByTestId("central-diff-error");
    expect(error.textContent).toContain("这一版读取失败：数据库不可用");
    expect(screen.getByTestId("central-version-facts").textContent).toContain(
      "镜像-三",
    );
    expect(caption()).toBe("对照：v2 → v3");
    expect(screen.queryByTestId("versions-diff")).toBeNull();
    fireEvent.click(within(error).getByRole("button", { name: "重试" }));
    expect(await screen.findByTestId("versions-diff")).toBeTruthy();
    expect(screen.queryByTestId("central-diff-error")).toBeNull();
    expect(await screen.findByText('名称："镜像-二" → "镜像-三"')).toBeTruthy();
  });

  it("选第 2 版：versionGet({ graphId, version: 2 })；详情出名称 / 描述 / 修改人 / 时间；缺省基准是当前版本 v3 → diffGraphVersions(基准, 选中) → 面板读作「v3 → v2」", async () => {
    stub();
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    expect(invoke).toHaveBeenCalledWith(
      "server:graphLibraryVersionGet",
      { graphId: "gl-2", version: 2 },
      "c1",
    );
    // 基准是当前版本 v3：只取过 v2 与 v3 的详情（v1 的没取——基准不是后一版）
    expect(invoke).toHaveBeenCalledWith(
      "server:graphLibraryVersionGet",
      { graphId: "gl-2", version: 3 },
      "c1",
    );
    expect(fetchedVersions()).not.toContain(1);
    expect(versionRow(2).getAttribute("aria-current")).toBe("true");
    expect(versionRow(3).getAttribute("aria-current")).toBeNull();
    const facts = within(dialog()).getByTestId("central-version-facts");
    expect(facts.textContent).toContain("镜像-二");
    expect(facts.textContent).toContain("第二版的描述");
    expect(facts.textContent).toContain("李四");
    expect(facts.textContent).toContain(formatDateTime(V2.modifiedAt));
    // 面板读作「v3 → v2」：改前是 v3 的值、改后是 v2 的值；v3 多出来的节点读作「删除」
    expect(
      await within(dialog()).findByText('名称："镜像-三" → "镜像-二"'),
    ).toBeTruthy();
    // 实参次序：基准（v3）在前、选中版本（v2）在后
    expect(diffSpy()).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "镜像-三" }),
      expect.objectContaining({ name: "镜像-二" }),
    );
    expect(
      within(dialog()).getByTestId("central-diff-caption").textContent,
    ).toBe("对照：v3 → v2");
    const removed = within(dialog()).getByText("补充").closest("li")!;
    expect(removed.textContent).toContain("删除");
    expect(within(dialog()).queryByText(NONE)).toBeNull();
  });

  it("切换基准到 v1：再取 v1 的详情，差异改读「v1 → v2」", async () => {
    stub();
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    const before = callsOf("server:graphLibraryVersionGet").length;
    const select = within(dialog()).getByTestId("central-baseline-select");
    await selectOption(select, "v1 · 镜像-一");
    await waitFor(() =>
      expect(
        within(dialog()).getByTestId("central-diff-caption").textContent,
      ).toBe("对照：v1 → v2"),
    );
    expect(callsOf("server:graphLibraryVersionGet")).toHaveLength(before + 1);
    expect(invoke).toHaveBeenLastCalledWith(
      "server:graphLibraryVersionGet",
      { graphId: "gl-2", version: 1 },
      "c1",
    );
    // v1 的详情到手之后面板才重算（之前那一拍基准不在手、不出差异）
    expect(
      await within(dialog()).findByText('名称："镜像-一" → "镜像-二"'),
    ).toBeTruthy();
    expect(diffSpy()).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "镜像-一" }),
      expect.objectContaining({ name: "镜像-二" }),
    );
    // v2 比 v1 多的节点读作「新增」
    expect(
      within(dialog()).getByText("总结").closest("li")!.textContent,
    ).toContain("新增");
  });

  it("只有非当前行有「恢复到这一版」：第 2 版有且可用；当前版本那一行没有", async () => {
    stub();
    renderPage();
    await settle();
    await openDialog();
    expect(queryRollbackButton()).toBeNull();
    await selectVersion(2);
    const button = queryRollbackButton();
    expect(button).not.toBeNull();
    expect(button!.disabled).toBe(false);
    expect(button!.getAttribute("aria-disabled")).toBeNull();
    expect(button!.getAttribute("aria-busy")).toBeNull();
    fireEvent.click(versionRow(3));
    await waitFor(() => expect(queryRollbackButton()).toBeNull());
  });

  it("列表读取失败：左栏出原因与「重试」；重试后进到列表", async () => {
    let attempts = 0;
    stub({
      "server:graphLibraryVersions": () => {
        attempts += 1;
        return attempts < 2
          ? Promise.resolve(failure(500, "数据库不可用"))
          : Promise.resolve(envelope(CHAIN));
      },
    });
    renderPage();
    await settle();
    await choose(2, TITLE);
    const error = await screen.findByTestId("central-versions-error");
    expect(error.textContent).toContain("中心版本历史读取失败：数据库不可用");
    expect(callsOf("server:graphLibraryVersionGet")).toHaveLength(0);
    fireEvent.click(within(error).getByRole("button", { name: "重试" }));
    await chainReady();
    expect(attempts).toBe(2);
    expect(screen.queryByTestId("central-versions-error")).toBeNull();
  });

  it("列表读取撞 GRAPH_LIB_NOT_FOUND（中心条目已不在）：出人话而不是裸码（裁定 P-64；终审修复波 C7）", async () => {
    stub({
      "server:graphLibraryVersions": failure(404, "GRAPH_LIB_NOT_FOUND"),
    });
    renderPage();
    await settle();
    await choose(2, TITLE);
    const error = await screen.findByTestId("central-versions-error");
    expect(error.textContent).toContain(
      "中心版本历史读取失败：团队里的这条已经不在了",
    );
    expect(error.textContent).not.toContain("GRAPH_LIB_NOT_FOUND");
    expect(callsOf("server:graphLibraryVersionGet")).toHaveLength(0);
    expect(screen.getByRole("dialog", { name: TITLE })).toBeTruthy();
  });

  it("某一版读取失败：右栏出原因与重试、不出恢复按钮；重试到手后恢复按钮出来", async () => {
    let attempts = 0;
    stub({
      "server:graphLibraryVersionGet": (input: { version: number }) => {
        if (input.version === 1) {
          attempts += 1;
          if (attempts < 2) {
            return Promise.resolve(failure(500, "数据库不可用"));
          }
        }
        return Promise.resolve(envelope(DETAILS[input.version]));
      },
    });
    renderPage();
    await settle();
    await openDialog();
    fireEvent.click(versionRow(1));
    const error = await screen.findByTestId("central-detail-error");
    expect(error.textContent).toContain("这一版读取失败：数据库不可用");
    expect(queryRollbackButton()).toBeNull();
    fireEvent.click(within(error).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(queryRollbackButton()).not.toBeNull());
    expect(screen.queryByTestId("central-detail-error")).toBeNull();
  });
});

// —— 回滚 ——

describe("回滚（乐观锁）", () => {
  it("确认框：正文照裁定；「取消」不调通道、焦点回到「恢复到这一版」", async () => {
    stub();
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    const button = queryRollbackButton()!;
    fireEvent.click(button);
    const confirm = await confirmDialog();
    expect(
      within(confirm).getByText(
        "将以这一版的内容作为新的中心版本追加，后面的版本都保留。",
      ),
    ).toBeTruthy();
    expect(callsOf("server:graphLibraryRollback")).toHaveLength(0);
    fireEvent.click(buttonNamed(confirm, CANCEL));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(callsOf("server:graphLibraryRollback")).toHaveLength(0);
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(screen.getByRole("dialog", { name: TITLE })).toBeTruthy();
  });

  it("确认 → Rollback { graphId, targetVersion: 2, expectedVersion: 3 } → toast 带新版本号；版本链与中心列表重取、本地镜像列不动；关框后行菜单出「拉取更新」", async () => {
    let rolled = false;
    stub({
      "server:graphLibraryRollback": () => {
        rolled = true;
        return envelope({ version: 4 });
      },
      "server:graphLibraryVersions": () =>
        envelope(rolled ? CHAIN_AFTER : CHAIN),
      "server:graphLibraryList": () =>
        envelope(rolled ? CENTRAL_AFTER : CENTRAL),
    });
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    const versionsBefore = callsOf("server:graphLibraryVersions").length;
    const centralBefore = callsOf("server:graphLibraryList").length;
    const graphListBefore = callsOf("orchestration:list").length;
    const statusBefore = callsOf("orchestration:graphLibraryStatus").length;
    fireEvent.click(queryRollbackButton()!);
    fireEvent.click(buttonNamed(await confirmDialog(), RESTORE));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        "server:graphLibraryRollback",
        { graphId: "gl-2", targetVersion: 2, expectedVersion: 3 },
        "c1",
      ),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(DONE));
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(callsOf("server:graphLibraryVersions").length).toBeGreaterThan(
        versionsBefore,
      ),
    );
    await waitFor(() =>
      expect(callsOf("server:graphLibraryList").length).toBeGreaterThan(
        centralBefore,
      ),
    );
    // 回滚写的是中心：本地图列表与镜像状态没有重取
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(callsOf("orchestration:list")).toHaveLength(graphListBefore);
    expect(callsOf("orchestration:graphLibraryStatus")).toHaveLength(
      statusBefore,
    );
    // 对话框还开着：列表多了恢复产生的那一版（当前），选中回到它
    await within(dialog()).findByTestId("central-version-row-4");
    expect(versionRow(4).getAttribute("aria-current")).toBe("true");
    expect(
      within(versionRow(4)).getByTestId("central-version-current-4")
        .textContent,
    ).toBe("当前");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // 关框后：中心已到 v4 > 镜像记录的 v3 → 行菜单出「拉取更新」
    await closeDialog();
    expect(labels(await openTeamMenu(2))).toEqual([PULL_UPDATE, TITLE]);
  });

  it("回滚成功后焦点落在新的「当前」行上（恢复按钮在详情取数期间被卸载，焦点不再掉到对话框容器）", async () => {
    let rolled = false;
    stub({
      "server:graphLibraryRollback": () => {
        rolled = true;
        return envelope({ version: 4 });
      },
      "server:graphLibraryVersions": () =>
        envelope(rolled ? CHAIN_AFTER : CHAIN),
    });
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    const button = queryRollbackButton()!;
    act(() => {
      button.focus();
    });
    fireEvent.click(button);
    fireEvent.click(buttonNamed(await confirmDialog(), RESTORE));
    // 新的一版选中、它的详情到位之后：焦点在那一行上（行按钮永不禁用）
    await within(dialog()).findByTestId("central-version-row-4");
    await waitFor(() =>
      expect(versionRow(4).getAttribute("aria-current")).toBe("true"),
    );
    await waitFor(() => expect(document.activeElement).toBe(versionRow(4)));
    expect(document.activeElement).not.toBe(button);
  });

  it("数据面：选中的是当前版本时 rollback() 不发请求（按钮之外的第二道）；链没到位同样不发", async () => {
    let ready = false;
    stub({
      "server:graphLibraryVersions": () =>
        ready ? envelope(CHAIN) : Promise.resolve(failure(500, "数据库不可用")),
      "server:graphLibraryRollback": envelope({ version: 4 }),
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result } = renderHook(() => useGraphCentralVersions("gl-2", "c1"), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.versions.isError).toBe(true));
    await act(async () => {
      await result.current.rollback();
    });
    expect(callsOf("server:graphLibraryRollback")).toHaveLength(0);
    ready = true;
    await act(async () => {
      await result.current.versions.refetch();
    });
    // 查询结果的通知是批量的（不随 act 同步落地）：等它
    await waitFor(() => expect(result.current.currentVersion).toBe(3));
    expect(result.current.selected?.version).toBe(3);
    await act(async () => {
      await result.current.rollback();
    });
    expect(callsOf("server:graphLibraryRollback")).toHaveLength(0);
    // 对照：选了非当前的一版才发
    act(() => {
      result.current.select(2);
    });
    await waitFor(() => expect(result.current.selected?.version).toBe(2));
    await act(async () => {
      await result.current.rollback();
    });
    expect(callsOf("server:graphLibraryRollback")).toHaveLength(1);
  });

  it("乐观锁败者（409）：toast 带中心当前版本与修改人；列表重取；对话框还开着", async () => {
    stub({
      "server:graphLibraryRollback": {
        status: 409,
        body: { success: false, version: 5, lastModifiedBy: "赵六" },
      },
    });
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    const before = callsOf("server:graphLibraryVersions").length;
    fireEvent.click(queryRollbackButton()!);
    fireEvent.click(buttonNamed(await confirmDialog(), RESTORE));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(CONFLICT));
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(callsOf("server:graphLibraryVersions").length).toBeGreaterThan(
        before,
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog", { name: TITLE })).toBeTruthy();
    // 失败之后按钮回到可用
    await waitFor(() =>
      expect(queryRollbackButton()!.getAttribute("aria-disabled")).toBeNull(),
    );
  });

  it("其它失败：toast「恢复失败：<原因>」，不重取", async () => {
    stub({
      "server:graphLibraryRollback": failure(500, "数据库不可用"),
    });
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    const before = callsOf("server:graphLibraryVersions").length;
    fireEvent.click(queryRollbackButton()!);
    fireEvent.click(buttonNamed(await confirmDialog(), RESTORE));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("恢复失败：数据库不可用"),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(callsOf("server:graphLibraryVersions")).toHaveLength(before);
    expect(screen.getByRole("dialog", { name: TITLE })).toBeTruthy();
  });

  it("恢复撞 GRAPH_LIB_NOT_FOUND（中心条目已不在）：toast 出人话而不是裸码（裁定 P-64；终审修复波 C7）", async () => {
    stub({
      "server:graphLibraryRollback": failure(404, "GRAPH_LIB_NOT_FOUND"),
    });
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    fireEvent.click(queryRollbackButton()!);
    fireEvent.click(buttonNamed(await confirmDialog(), RESTORE));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "恢复失败：团队里的这条已经不在了",
      ),
    );
    expect(toast.error).not.toHaveBeenCalledWith(
      expect.stringContaining("GRAPH_LIB_NOT_FOUND"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog", { name: TITLE })).toBeTruthy();
  });

  it("恢复撞 GRAPH_LIB_NAME_TAKEN（服务端回滚因同名拒绝，409 的 message 即码）：toast 出人话而不是裸码（修复波后续 C3）", async () => {
    stub({
      "server:graphLibraryRollback": failure(409, "GRAPH_LIB_NAME_TAKEN"),
    });
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    fireEvent.click(queryRollbackButton()!);
    fireEvent.click(buttonNamed(await confirmDialog(), RESTORE));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "恢复失败：团队里已经有同名的工作流。",
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(
      toast.error.mock.calls.some((call) =>
        String(call[0]).includes("GRAPH_LIB_NAME_TAKEN"),
      ),
    ).toBe(false);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog", { name: TITLE })).toBeTruthy();
  });

  it("连点两次「恢复」：只发一个请求；在途时「恢复到这一版」看着禁用但可聚焦", async () => {
    let release!: (value: unknown) => void;
    stub({
      "server:graphLibraryRollback": () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderPage();
    await settle();
    await openDialog();
    await selectVersion(2);
    const button = queryRollbackButton()!;
    fireEvent.click(button);
    const confirm = buttonNamed(await confirmDialog(), RESTORE);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(callsOf("server:graphLibraryRollback")).toHaveLength(1),
    );
    expect(callsOf("server:graphLibraryRollback")).toHaveLength(1);
    // 在途中：按钮 aria-disabled + aria-busy，不是原生禁用；再点不开确认框
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await act(async () => {
      release(envelope({ version: 4 }));
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(DONE));
  });
});

// —— 关框 ——

describe("关框", () => {
  it("Esc 关框：焦点回到那一行的「⋯」触发器", async () => {
    stub();
    renderPage();
    await settle();
    const trigger = within(rowOf(2)).getByRole("button", {
      name: "团队共享",
    });
    await openDialog();
    await waitFor(() =>
      expect(dialog().contains(document.activeElement)).toBe(true),
    );
    await closeDialog();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("列表为空：出空态，没有行、没有恢复按钮", async () => {
    stub({ "server:graphLibraryVersions": envelope([]) });
    renderPage();
    await settle();
    await choose(2, TITLE);
    const empty = await screen.findByTestId("central-versions-empty");
    expect(empty.textContent).toBe("团队里还没有这个工作流的版本记录");
    expect(screen.queryByTestId(/^central-version-row-\d+$/)).toBeNull();
    expect(callsOf("server:graphLibraryVersionGet")).toHaveLength(0);
  });
});

// —— 纯函数 ——

describe("纯函数（lib/graph-central-version-view）", () => {
  it("缺省基准（P-56）：选中的不是当前版本 → 当前版本（链里最高的）；选中的是当前版本 → 前一版；只有一版 / 链空 → 它自己", () => {
    expect(defaultBaselineVersion(2, CHAIN)).toBe(3);
    expect(defaultBaselineVersion(1, CHAIN)).toBe(3);
    expect(defaultBaselineVersion(3, CHAIN)).toBe(2);
    // 不在链里：不是当前版本 → 当前版本
    expect(defaultBaselineVersion(9, CHAIN)).toBe(3);
    expect(defaultBaselineVersion(2, [])).toBe(2);
    expect(defaultBaselineVersion(1, [V1])).toBe(1);
    // 版本号不连续：当前版本 v7 的前一版是 v5（比它小的最大一版）
    const gaps = [
      row(7, "七", "a", ISO),
      row(5, "五", "a", ISO),
      row(2, "二", "a", ISO),
    ];
    expect(defaultBaselineVersion(7, gaps)).toBe(5);
    expect(defaultBaselineVersion(2, gaps)).toBe(7);
  });

  it("基准的决议：另选的且还在链里 → 它；没另选 / 不在链里 → 缺省；另选的是「它自己」而链里已不止这一版 → 缺省", () => {
    expect(resolveBaselineVersion(null, 2, CHAIN)).toBe(3);
    expect(resolveBaselineVersion(1, 2, CHAIN)).toBe(1);
    expect(resolveBaselineVersion(9, 2, CHAIN)).toBe(3);
    // 选中的是当前版本：缺省前一版
    expect(resolveBaselineVersion(null, 3, CHAIN)).toBe(2);
    expect(resolveBaselineVersion(1, 3, CHAIN)).toBe(1);
    // 只有一版：它自己（另选「它自己」也成立）
    expect(resolveBaselineVersion(null, 1, [V1])).toBe(1);
    expect(resolveBaselineVersion(1, 1, [V1])).toBe(1);
    // 链长了一版：另选过的「它自己」不再成立 → 缺省（当前版本）
    expect(resolveBaselineVersion(1, 1, [V2, V1])).toBe(2);
    // 没有选中行
    expect(resolveBaselineVersion(1, undefined, CHAIN)).toBeUndefined();
  });

  it("降序：按版本号从新到旧（不改入参）", () => {
    const input = [V1, V3, V2];
    expect(sortVersionsDesc(input).map((r) => r.version)).toEqual([3, 2, 1]);
    expect(input.map((r) => r.version)).toEqual([1, 3, 2]);
  });

  it("两版对比：基准在前、选中版本在后；任一版解析不出是 null", () => {
    const diff = diffCentralVersions(DETAILS[1], DETAILS[2]);
    expect(diff).not.toBeNull();
    expect(diff!.graph[0]).toEqual({
      field: "name",
      before: "镜像-一",
      after: "镜像-二",
    });
    // 反过来比是另一个方向（实参次序有讲究）
    const reverse = diffCentralVersions(DETAILS[2], DETAILS[1]);
    expect(reverse!.graph[0]).toEqual({
      field: "name",
      before: "镜像-二",
      after: "镜像-一",
    });
    const broken = detail(V3, null, "{not json");
    expect(diffCentralVersions(broken, DETAILS[2])).toBeNull();
    expect(diffCentralVersions(DETAILS[1], broken)).toBeNull();
    expect(diffCentralVersions(undefined, DETAILS[2])).toBeNull();
    expect(
      diffCentralVersions(
        detail(V3, null, '{"nodes":"x","edges":[]}'),
        DETAILS[2],
      ),
    ).toBeNull();
  });

  it("查询键：版本链带连接与中心条目，详情再带版本号", () => {
    expect(centralVersionsKey("c1", "gl-2")).toEqual([
      "graphTeamLibrary",
      "centralVersions",
      "c1",
      "gl-2",
    ]);
    expect(centralVersionKey("c1", "gl-2", 2)).toEqual([
      "graphTeamLibrary",
      "centralVersionGet",
      "c1",
      "gl-2",
      2,
    ]);
  });
});

// —— 守卫 ——

function keyTree(node: unknown, prefix = ""): string[] {
  if (node === null || typeof node !== "object") return [prefix];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    keyTree(v, prefix ? `${prefix}.${k}` : k),
  );
}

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

describe("文案守卫", () => {
  it("zh-CN 与 en-US 的 orchestration.team.centralVersions 叶子键集合相同、都没有空串", () => {
    const zh = zhChat.orchestration.team.centralVersions;
    const en = enChat.orchestration.team.centralVersions;
    expect(keyTree(en).sort()).toEqual(keyTree(zh).sort());
    expect(keyTree(zh).length).toBeGreaterThan(15);
    for (const tree of [zh, en]) {
      for (const key of keyTree(tree)) {
        const leaf = labelAt(tree, key);
        expect(leaf, key).toBeTypeOf("string");
        expect((leaf as string).trim(), key).not.toBe("");
      }
    }
  });

  it("en-US 下对话框与确认框全是英文（没有一个汉字）", async () => {
    // 英文夹具：界面文案与数据都不含汉字，整框扫一遍
    const enRow = (version: number, name: string, who: string) =>
      row(version, name, who, `2026-12-28T0${version}:30:00.000Z`);
    const enChain = [
      enRow(3, "Mirror v3", "Wang Wu"),
      enRow(2, "Mirror v2", "Li Si"),
      enRow(1, "Mirror v1", "Zhang San"),
    ];
    const enDetail = (item: GraphLibraryVersionRow, json: string) =>
      detail(item, null, json);
    const enDetails: Record<number, GraphLibraryVersionDetail> = {
      1: enDetail(enChain[2], G1),
      2: enDetail(enChain[1], G2),
      3: enDetail(enChain[0], G3),
    };
    stub({
      "orchestration:list": [graph(1, "Local", 3), graph(2, "Mirror")],
      "server:graphLibraryList": envelope([entry("gl-2", "Mirror", 3)]),
      "server:graphLibraryVersions": () => envelope(enChain),
      "server:graphLibraryVersionGet": (input: { version: number }) =>
        envelope(enDetails[input.version]),
    });
    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
    try {
      renderPage();
      await screen.findByRole("table");
      await screen.findByTestId("graph-central-badge-2");
      const trigger = within(screen.getByTestId("graph-row-2")).getByRole(
        "button",
        { name: "Team sharing" },
      );
      await waitFor(() =>
        expect((trigger as HTMLButtonElement).disabled).toBe(false),
      );
      fireEvent.pointerDown(trigger, { button: 0 });
      fireEvent.click(trigger);
      const items = await screen.findAllByRole("menuitem");
      expect(items[0].textContent).toBe("Team version history");
      fireEvent.click(items[0]);
      const box = await screen.findByRole("dialog", {
        name: "Team version history",
      });
      await within(box).findByTestId("versions-diff");
      expect(within(box).getByText("Mirror")).toBeTruthy();
      expect(
        within(box).getByText(
          "This is the version chain of the team library — a separate line from the local version history.",
        ),
      ).toBeTruthy();
      expect(
        within(box).getByTestId("central-version-current-3").textContent,
      ).toBe("Current");
      fireEvent.click(within(box).getByTestId("central-version-row-2"));
      const restore = await within(box).findByRole("button", {
        name: "Restore this version",
      });
      expect(within(box).getByTestId("central-diff-caption").textContent).toBe(
        "Compare: v3 → v2",
      );
      // 数据里的节点名是夹具里的汉字（写稿 / 总结 / 补充）——只扫文案：标题区与两栏的标签
      const header = box.querySelector(
        '[data-testid="central-versions-header"]',
      );
      expect(header!.textContent).not.toMatch(/[一-鿿]/);
      const facts = within(box).getByTestId("central-version-facts");
      expect(facts.textContent).not.toMatch(/[一-鿿]/);
      fireEvent.click(restore);
      const confirm = await screen.findByRole("alertdialog", {
        name: "Restore to v2?",
      });
      expect(confirm.textContent).not.toMatch(/[一-鿿]/);
      expect(
        within(confirm).getByText(
          "This version's content will be appended as a new team version; the versions after it are all kept.",
        ),
      ).toBeTruthy();
    } finally {
      await act(async () => {
        await i18n.changeLanguage("zh-CN");
      });
    }
  });
});
