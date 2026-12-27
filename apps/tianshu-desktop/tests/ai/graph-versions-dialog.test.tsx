// @vitest-environment jsdom
/**
 * 编辑器的「历史版本」对话框（工作流版本历史批，设计 §5.5）：左栏版本列表、右栏选中那一版
 * 相对前一版的差异、「恢复到此版本」与它的确认框。API 整体替身（数据面的规则在
 * use-graph-versions.test 有自己的测试）；真实 QueryClientProvider、真实 i18n（zh-CN，
 * 据文案断言）。不开假定时器：React Query 的通知走真定时器，等数据一律 waitFor / act。
 * 仓库未装 jest-dom，断言直读 DOM。
 */
import type { ComponentProps } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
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

const api = vi.hoisted(() => ({
  graphVersions: vi.fn<(id: number) => Promise<unknown>>(),
  graphVersionGet: vi.fn<(id: number, versionId: number) => Promise<unknown>>(),
  graphVersionRollback:
    vi.fn<
      (id: number, versionId: number, expectedVersion: number) => unknown
    >(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: api,
  }),
);
vi.mock("sonner", () => ({ toast }));

import "../../src-react/i18n";
import { formatDateTime } from "../../src-react/domains/ai/automation/lib/run-display";
import type {
  GraphRecord,
  GraphVersionDetail,
  GraphVersionDiff,
  GraphVersionListItem,
  GraphVersionSource,
  GraphVersionSummary,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import GraphVersionsDialog from "../../src-react/domains/ai/orchestration/components/GraphVersionsDialog";
import { graphVersionKey } from "../../src-react/domains/ai/orchestration/lib/graph-version-view";
import { deferred } from "../uitest/case-table-test-utils";

// —— 夹具 ——

const GRAPH_ID = 7;
/** 编辑器传的乐观锁版本号（图记录的 version） */
const EXPECTED_VERSION = 5;
const RESTORE_LABEL = "恢复到此版本";

/** 一行版本。行 id 与版本号取不同的数：断言里分得清「行 id」与「第几版」 */
function row(
  id: number,
  version: number,
  source: GraphVersionSource,
  summary: GraphVersionSummary | null,
  createdAt: string,
): GraphVersionListItem {
  return {
    id,
    version,
    source,
    name: "日报",
    description: null,
    createdAt,
    nodeCount: 3,
    summary,
  };
}

const summary = (over: Partial<GraphVersionSummary>): GraphVersionSummary => ({
  nodesAdded: 0,
  nodesRemoved: 0,
  nodesChanged: 0,
  edgesAdded: 0,
  edgesRemoved: 0,
  edgesChanged: 0,
  graphChanged: false,
  ...over,
});

/** 第 3 版（最新）：AI 编排加了一个节点 */
const V3 = row(
  30,
  3,
  "ai",
  summary({ nodesAdded: 1, edgesAdded: 1 }),
  "2026-12-27T09:30:00.000Z",
);
/** 第 2 版：手工保存——改名、加节点、删节点、改一个节点的提示词与位置、改一条连线的条件、
 *  删一条连线 */
const V2 = row(
  20,
  2,
  "human",
  summary({
    nodesAdded: 1,
    nodesRemoved: 1,
    nodesChanged: 1,
    edgesRemoved: 1,
    edgesChanged: 1,
    graphChanged: true,
  }),
  "2026-12-27T08:30:00.000Z",
);
/** 第 1 版：没有摘要（没有可对照的上一版） */
const V1 = row(10, 1, "human", null, "2026-12-27T07:30:00.000Z");
/** 三版的列表，新的在前 */
const LIST = [V3, V2, V1];
/** 恢复到第 2 版产生的那一版（来源 rollback） */
const V4 = row(
  40,
  4,
  "rollback",
  summary({ graphChanged: true }),
  "2026-12-27T10:30:00.000Z",
);
/** 恢复成功之后的列表：多了恢复产生的那一版，原有的几版都还在 */
const AFTER_RESTORE = [V4, ...LIST];

type NodeSnapshot = Extract<
  GraphVersionDiff["nodes"][number],
  { op: "added" }
>["after"];
type Edge = NonNullable<GraphVersionDiff["edges"][number]["before"]>;

/** 节点的最小夹具（面板只读 id 与 name；真节点其余的必填项按 kind 各不相同） */
const node = (id: string, name: string): NodeSnapshot =>
  ({ id, name, kind: "llm" }) as unknown as NodeSnapshot;

/** 一条连线；value 有就是条件边（分支端口的取值） */
const edge = (from: string, to: string, value?: string): Edge =>
  value === undefined
    ? { from, to }
    : { from, to, condition: { type: "branch", value } };

/** 第 2 版相对第 1 版的差异：改了名称；输入变量加两个、删一个、改一个；新增一个节点、
 *  一个节点改了 prompt 与 position、删了一个节点；一条连线条件变化、删了一条连线 */
const DIFF_2: GraphVersionDiff = {
  graph: [
    { field: "name", before: "日报", after: "每日日报" },
    {
      field: "inputSchema",
      before: {
        q: { type: "string", required: true },
        old: { type: "string" },
      },
      after: {
        q: { type: "string", required: true, default: "早" },
        topic: { type: "string" },
        limit: { type: "number" },
      },
    },
  ],
  nodes: [
    { op: "added", after: node("n_sum", "总结") },
    {
      op: "changed",
      id: "n_draft",
      name: "写稿",
      fields: [
        { field: "prompt", before: "写一份日报", after: "写一份详细的日报" },
        {
          field: "position",
          before: { x: 120, y: 40 },
          after: { x: 160, y: 80 },
        },
      ],
    },
    { op: "removed", before: node("n_old", "清洗") },
  ],
  edges: [
    {
      op: "changed",
      from: "node-1",
      to: "node-2",
      fromName: "判断",
      toName: "总结",
      before: edge("node-1", "node-2"),
      after: edge("node-1", "node-2", "yes"),
    },
    {
      op: "removed",
      from: "node-3",
      to: "node-4",
      fromName: "写稿",
      toName: "清洗",
      before: edge("node-3", "node-4"),
    },
  ],
};

/** 第 3 版相对第 2 版的差异：加了一个节点与它的一条连线（图信息没变）。连线的 id 是
 *  编辑器手建节点的样子（node-<n>）——行里显示的是两端的名字 */
const DIFF_3: GraphVersionDiff = {
  graph: [],
  nodes: [{ op: "added", after: node("node-6", "补充") }],
  edges: [
    {
      op: "added",
      from: "node-5",
      to: "node-6",
      fromName: "总结",
      toName: "补充",
      after: edge("node-5", "node-6"),
    },
  ],
};

/** 第 4 版相对第 3 版的差异（恢复产生的那一版）：只改了描述 */
const DIFF_4: GraphVersionDiff = {
  graph: [{ field: "description", before: null, after: "每天早上跑" }],
  nodes: [],
  edges: [],
};

const detailOf = (
  item: GraphVersionListItem,
  diff: GraphVersionDetail["diff"],
): GraphVersionDetail => ({
  id: item.id,
  version: item.version,
  source: item.source,
  name: item.name,
  description: item.description,
  createdAt: item.createdAt,
  nodeCount: item.nodeCount,
  diff,
});

/** 某一版的详情：按行 id 取（第 1 版没有可对照的上一版，差异为 null） */
const DETAILS: Record<number, GraphVersionDetail> = {
  40: detailOf(V4, DIFF_4),
  30: detailOf(V3, DIFF_3),
  20: detailOf(V2, DIFF_2),
  10: detailOf(V1, null),
};

/** 恢复通道回的图记录 */
const RECORD: GraphRecord = {
  id: GRAPH_ID,
  name: "日报",
  graphJson: "{}",
  version: EXPECTED_VERSION + 1,
  enabled: true,
  createdAt: "2026-12-01T08:00:00.000Z",
  updatedAt: "2026-12-27T10:30:00.000Z",
  nodeCount: 3,
};

// —— 挂载 ——

type Props = ComponentProps<typeof GraphVersionsDialog>;

let invalidate: MockInstance<QueryClient["invalidateQueries"]>;

function mount(props: Partial<Props> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // 盯住失效的调用（照常放行：重取是真的发生）
  invalidate = vi.spyOn(client, "invalidateQueries");
  const onOpenChange = vi.fn();
  const element = (over: Partial<Props>) => (
    <QueryClientProvider client={client}>
      <GraphVersionsDialog
        graphId={GRAPH_ID}
        open
        onOpenChange={onOpenChange}
        canRestore
        expectedVersion={EXPECTED_VERSION}
        {...over}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(element(props));
  return { rerender, element, client };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.graphVersions.mockReset().mockResolvedValue(LIST);
  api.graphVersionGet
    .mockReset()
    .mockImplementation(async (_id, versionId) => DETAILS[versionId] ?? null);
  api.graphVersionRollback.mockReset().mockResolvedValue(RECORD);
  toast.success.mockReset();
  toast.error.mockReset();
});

afterEach(cleanup);

// —— 查询助手 ——

const dialog = () => screen.getByRole("dialog", { name: "历史版本" });
const rowOf = (version: number) =>
  within(dialog()).getByTestId(`version-row-${version}`) as HTMLButtonElement;
const rowIds = () =>
  screen
    .getAllByTestId(/^version-row-\d+$/)
    .map((row) => row.getAttribute("data-testid"));
const restoreButton = () =>
  within(dialog()).getByRole("button", {
    name: RESTORE_LABEL,
  }) as HTMLButtonElement;
const queryRestoreButton = () =>
  within(dialog()).queryByRole("button", {
    name: RESTORE_LABEL,
  }) as HTMLButtonElement | null;
/** 等「恢复到此版本」出来（它只在选中那一版的内容已在手时出） */
const findRestoreButton = () =>
  within(dialog()).findByRole("button", {
    name: RESTORE_LABEL,
  }) as Promise<HTMLButtonElement>;

/** 失效过的键 */
const invalidatedKeys = () =>
  invalidate.mock.calls.map(([filters]) => filters?.queryKey);

/** 等列表到位（三行都在） */
const listReady = () => screen.findByTestId("version-row-1");

/** 差异面板里「小标题」所在的那一段 */
const sectionOf = (title: string) =>
  screen.getByText(title).closest("section")!;

/** 另选第 2 版，等「恢复到此版本」出来（按钮只在选中那一版的内容已在手时出） */
async function selectSecond(): Promise<HTMLButtonElement> {
  await listReady();
  fireEvent.click(rowOf(2));
  return findRestoreButton();
}

/** 点「恢复」→ 确认框 → 点「恢复」确认；等确认框关上 */
async function confirmRestore(button: HTMLButtonElement): Promise<void> {
  fireEvent.click(button);
  const confirm = await screen.findByRole("alertdialog");
  fireEvent.click(within(confirm).getByRole("button", { name: "恢复" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
}

describe("GraphVersionsDialog", () => {
  it("列表渲染版本号、时间、来源徽标、摘要；第 1 版的摘要格是「—」；第一行带「当前」", async () => {
    mount();
    await listReady();
    expect(rowIds()).toEqual([
      "version-row-3",
      "version-row-2",
      "version-row-1",
    ]);
    const third = rowOf(3);
    expect(third.textContent).toContain("第 3 版");
    expect(third.textContent).toContain(formatDateTime(V3.createdAt));
    expect(within(third).getByTestId("version-source-3").textContent).toBe(
      "AI 编排",
    );
    expect(third.textContent).toContain("新增 1 个节点，新增 1 条连线");
    expect(within(third).getByTestId("version-current-3").textContent).toBe(
      "当前",
    );
    const second = rowOf(2);
    expect(second.textContent).toContain("第 2 版");
    expect(second.textContent).toContain(formatDateTime(V2.createdAt));
    expect(second.textContent).not.toContain(formatDateTime(V3.createdAt));
    expect(within(second).getByTestId("version-source-2").textContent).toBe(
      "手工保存",
    );
    expect(second.textContent).toContain(
      "新增 1 个节点，删除 1 个节点，修改 1 个节点，删除 1 条连线，1 条连线条件变化，改了图信息",
    );
    expect(within(second).queryByTestId("version-current-2")).toBeNull();
    // 选中行（缺省是最新一版）底色更深一档：用的是主题色，没选中的行没有
    expect(third.className).toContain("bg-primary/10");
    expect(second.className).not.toContain("bg-primary/10");
    const first = rowOf(1);
    expect(first.textContent).toContain("第 1 版");
    expect(within(first).getByText("—")).toBeTruthy();
    expect(within(first).queryByTestId("version-current-1")).toBeNull();
    // 「当前」只在第一行
    expect(screen.getAllByText("当前")).toHaveLength(1);
    // 每行都是按钮（键盘可达）
    for (const version of [3, 2, 1]) {
      expect(rowOf(version).tagName).toBe("BUTTON");
    }
  });

  it("缺省选中最新一版；点第 2 版选中它，右栏出差异三段（图信息 / 节点变化 / 连线变化）与逐字段的改前改后", async () => {
    mount();
    await listReady();
    // 缺省选中最新一版：右栏是第 3 版的差异（加了一个节点「补充」与它的一条连线）
    expect(rowOf(3).getAttribute("aria-current")).toBe("true");
    expect(rowOf(2).getAttribute("aria-current")).toBeNull();
    expect(rowOf(3).className).toContain("bg-primary/10");
    expect(await screen.findByText("补充")).toBeTruthy();
    // 新增的连线：「起点 → 终点」带「新增」徽标——两端显示的是节点名字，不是 node-<n>
    const addedEdge = screen.getByText("总结 → 补充").closest("li")!;
    expect(addedEdge.textContent).toContain("新增");
    expect(addedEdge.textContent).not.toContain("条件");
    expect(addedEdge.textContent).not.toContain("node-");
    fireEvent.click(rowOf(2));
    expect(await screen.findByText("写稿")).toBeTruthy();
    // 选中行换了（底色跟着换）
    expect(rowOf(2).getAttribute("aria-current")).toBe("true");
    expect(rowOf(3).getAttribute("aria-current")).toBeNull();
    expect(rowOf(2).className).toContain("bg-primary/10");
    expect(rowOf(3).className).not.toContain("bg-primary/10");
    expect(screen.queryByText("补充")).toBeNull();
    // 三段；段标题是 h3（对话框标题是 h2，不跳级）
    expect(screen.getByText("图信息").tagName).toBe("H3");
    expect(screen.getByText("节点变化").tagName).toBe("H3");
    expect(screen.getByText("连线变化").tagName).toBe("H3");
    // 图信息：字段名走文案，值是单行 JSON；「输入变量」换成三组（行首带「输入变量：」，
    // 不带的话读起来像加了两个节点），次序是新增、删除、改动
    const info = sectionOf("图信息");
    const infoText = info.textContent!;
    expect(within(info).getByText('名称："日报" → "每日日报"')).toBeTruthy();
    expect(within(info).getByText("输入变量：新增 topic、limit")).toBeTruthy();
    expect(within(info).getByText("输入变量：删除 old")).toBeTruthy();
    expect(within(info).getByText("输入变量：改动 q")).toBeTruthy();
    expect(infoText.indexOf("输入变量：新增 topic、limit")).toBeLessThan(
      infoText.indexOf("输入变量：删除 old"),
    );
    expect(infoText.indexOf("输入变量：删除 old")).toBeLessThan(
      infoText.indexOf("输入变量：改动 q"),
    );
    expect(within(info).queryByText(/^新增 /)).toBeNull();
    // 节点变化：新增 / 修改 / 删除各一条；修改的下面每个字段一行，字段名原样
    const addedNode = screen.getByText("总结").closest("li")!;
    expect(addedNode.textContent).toContain("新增");
    const removedNode = screen.getByText("清洗").closest("li")!;
    expect(removedNode.textContent).toContain("删除");
    const changedNode = screen.getByText("写稿").closest("li")!;
    expect(changedNode.textContent).toContain("修改");
    expect(
      within(changedNode).getByText(
        'prompt："写一份日报" → "写一份详细的日报"',
      ),
    ).toBeTruthy();
    expect(
      within(changedNode).getByText(
        'position：{"x":120,"y":40} → {"x":160,"y":80}',
      ),
    ).toBeTruthy();
    // 连线变化：起点 → 终点显示节点名字；条件变化带改前改后的分支值（改前没有条件显示
    // 「—」）；删除的连线带「删除」徽标、没有条件说明
    const edges = sectionOf("连线变化");
    expect(edges.textContent).toContain("判断 → 总结");
    expect(edges.textContent).not.toContain("node-");
    expect(screen.getByText("条件 — → yes")).toBeTruthy();
    const removedEdge = screen.getByText("写稿 → 清洗").closest("li")!;
    expect(removedEdge.textContent).toContain("删除");
    expect(removedEdge.textContent).not.toContain("条件");
    // 详情取的是第 2 版那一行（行 id 20）
    expect(api.graphVersionGet).toHaveBeenCalledWith(GRAPH_ID, 20);
  });

  it("最新一版的恢复按钮禁用，旁边是「这就是当前内容」", async () => {
    mount();
    await listReady();
    // 按钮只在选中那一版的内容已在手时出：等详情到位
    const button = await findRestoreButton();
    expect(button.disabled).toBe(true);
    expect(within(dialog()).getByText("这就是当前内容")).toBeTruthy();
    expect(within(dialog()).queryByText("先保存当前修改，再恢复")).toBeNull();
    // 禁用原因不靠原生 title；不在恢复途中就不挂 aria-disabled——原生 disabled 的按钮上
    // 再挂 aria-disabled="false" 是自相矛盾的标记（辅助技术会报成「可用」）
    expect(button.getAttribute("title")).toBeNull();
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(button.getAttribute("aria-busy")).toBeNull();
  });

  it("canRestore 为假：按钮禁用，旁边是「先保存当前修改，再恢复」，原因经 aria-describedby 与按钮关联", async () => {
    mount({ canRestore: false });
    const button = await selectSecond();
    expect(button.disabled).toBe(true);
    const reason = within(dialog()).getByText("先保存当前修改，再恢复");
    expect(reason).toBeTruthy();
    // 读屏走到禁用按钮时连原因一起念：aria-describedby 指向旁边那一段
    expect(reason.id).not.toBe("");
    expect(button.getAttribute("aria-describedby")).toBe(reason.id);
    expect(within(dialog()).queryByText("这就是当前内容")).toBeNull();
    expect(button.getAttribute("title")).toBeNull();
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });

  it("详情读取失败：右栏出原因与重试、不出恢复按钮；点重试再取一次", async () => {
    api.graphVersionGet.mockRejectedValueOnce(new Error("数据库已关闭"));
    mount();
    await listReady();
    const error = await screen.findByTestId("versions-diff-error");
    expect(error.textContent).toContain("这一版的差异读取失败：数据库已关闭");
    expect(queryRestoreButton()).toBeNull();
    expect(api.graphVersionGet).toHaveBeenCalledTimes(1);
    // 重试：重拉详情；这次到手了——差异出来，恢复按钮跟着出（最新一版，禁用）
    fireEvent.click(within(error).getByRole("button", { name: "重试" }));
    await screen.findByTestId("versions-diff");
    expect(api.graphVersionGet).toHaveBeenCalledTimes(2);
    expect(await waitFor(() => queryRestoreButton()?.disabled)).toBe(true);
    // 失败态不把恢复按钮留在 DOM 里；成了以后也不再有出错框
    expect(screen.queryByTestId("versions-diff-error")).toBeNull();
  });

  it("详情回 null：出「这一版已不在了」，不出恢复按钮", async () => {
    api.graphVersionGet.mockResolvedValue(null);
    mount();
    await listReady();
    const notice = await screen.findByTestId("versions-notice");
    expect(notice.textContent).toBe("这一版已不在了，列表已刷新");
    expect(queryRestoreButton()).toBeNull();
    expect(screen.queryByTestId("versions-diff")).toBeNull();
  });

  it("第 1 版：右栏出「这是第一个版本…」", async () => {
    mount();
    await listReady();
    fireEvent.click(rowOf(1));
    const notice = await screen.findByTestId("versions-notice");
    expect(notice.textContent).toBe("这是第一个版本，没有可对照的上一版");
    // 没有差异可看，但内容在手、又不是最新一版：恢复按钮照出、可点
    const button = await findRestoreButton();
    expect(button.disabled).toBe(false);
    expect(screen.queryByTestId("versions-diff")).toBeNull();
  });

  it("列表首载失败出原因与重试；「重试」重拉后进到列表", async () => {
    api.graphVersions.mockRejectedValueOnce(new Error("数据库已关闭"));
    mount();
    const error = await screen.findByTestId("versions-error");
    expect(error.textContent).toContain("版本历史读取失败：数据库已关闭");
    expect(screen.queryByTestId(/^version-row-/)).toBeNull();
    expect(screen.getByRole("button", { name: "重试" }).textContent).toBe(
      "重试",
    );
    fireEvent.click(within(error).getByRole("button", { name: "重试" }));
    await listReady();
    expect(api.graphVersions).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("versions-error")).toBeNull();
  });

  it("空列表出空态", async () => {
    api.graphVersions.mockResolvedValue([]);
    mount();
    const empty = await screen.findByTestId("versions-empty");
    expect(empty.textContent).toBe("这个工作流还没有版本记录");
    expect(screen.queryByTestId(/^version-row-/)).toBeNull();
    expect(queryRestoreButton()).toBeNull();
  });

  it('恢复走确认框：取消不调通道；确认后调 graphVersionRollback(graphId, 选中行 id, expectedVersion)，成功后 toast「已恢复到第 2 版」、失效 ["orchestration"]、对话框还开着、选中回到最新一版', async () => {
    const rollback = deferred<GraphRecord>();
    const listAfter = deferred<GraphVersionListItem[]>();
    api.graphVersionRollback.mockReturnValue(rollback.promise);
    api.graphVersions.mockResolvedValueOnce(LIST);
    // 恢复成功后的那一次重取攥着不回：钉「清了另选、选中先回到最新一版、恢复还在途」这一拍
    api.graphVersions.mockReturnValueOnce(listAfter.promise);
    api.graphVersions.mockResolvedValue(AFTER_RESTORE);
    mount();
    const button = await selectSecond();
    expect(button.disabled).toBe(false);
    // 可用的时候不挂在途的两个属性
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(button.getAttribute("aria-busy")).toBeNull();
    act(() => {
      button.focus();
    });
    // 取消：不调通道，确认框关上，焦点回到按钮
    fireEvent.click(button);
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("恢复到第 2 版？")).toBeTruthy();
    expect(
      within(confirm).getByText(
        "当前内容会被第 2 版替换，并记为一个新版本；已有的版本记录都还在。",
      ),
    ).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(api.graphVersionRollback).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(button));
    // 确认：带图 id、选中行的 id、乐观锁版本号调通道；在途中按钮看着禁用但仍可聚焦
    await confirmRestore(button);
    await waitFor(() =>
      expect(api.graphVersionRollback).toHaveBeenCalledTimes(1),
    );
    expect(api.graphVersionRollback).toHaveBeenCalledWith(
      GRAPH_ID,
      20,
      EXPECTED_VERSION,
    );
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.disabled).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(button));
    // 在途中再点：不开确认框（键盘仍能触发 aria-disabled 的按钮，所以入口自己也要挡）
    fireEvent.click(button);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // 成功的第一拍：toast 带版本号（不是行 id）、失效 ["orchestration"]；「另选」已清——
    // 选中先回到（旧列表里的）最新一版，恢复还在途（等重取）：按钮旁已是「这就是当前
    // 内容」，但按钮只是 aria-disabled、不是原生禁用（在途中始终留得住焦点）
    await act(async () => {
      rollback.resolve(RECORD);
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("已恢复到第 2 版"),
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(invalidatedKeys()).toContainEqual(["orchestration"]);
    await waitFor(() =>
      expect(rowOf(3).getAttribute("aria-current")).toBe("true"),
    );
    expect(rowOf(2).getAttribute("aria-current")).toBeNull();
    expect(within(dialog()).getByText("这就是当前内容")).toBeTruthy();
    expect(restoreButton().getAttribute("aria-disabled")).toBe("true");
    expect(restoreButton().disabled).toBe(false);
    // 重取回来：对话框还开着；列表多了恢复产生的那一版，选中落在它上头
    await act(async () => {
      listAfter.resolve(AFTER_RESTORE);
    });
    await screen.findByTestId("version-row-4");
    expect(screen.getByRole("dialog", { name: "历史版本" })).toBeTruthy();
    expect(rowIds()).toEqual([
      "version-row-4",
      "version-row-3",
      "version-row-2",
      "version-row-1",
    ]);
    expect(rowOf(4).getAttribute("aria-current")).toBe("true");
    expect(rowOf(2).getAttribute("aria-current")).toBeNull();
    expect(within(rowOf(4)).getByText("当前")).toBeTruthy();
    expect(within(rowOf(4)).getByTestId("version-source-4").textContent).toBe(
      "恢复",
    );
    // 右栏随即是「上一版 → 恢复后的版本」的差异（描述改前是 null，显示「—」）；
    // 在途结束，最新一版的按钮是原生禁用
    expect(await screen.findByText('描述：— → "每天早上跑"')).toBeTruthy();
    await waitFor(() => expect(restoreButton().disabled).toBe(true));
    expect(restoreButton().getAttribute("aria-disabled")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("恢复撞上版本冲突：toast 是专用的那一句（结尾是重新选择再恢复，不是再次保存）；快照校验不通过：toast「这一版的内容按现在的规则校验不通过，恢复不了」", async () => {
    // Electron invoke 拒绝时的包装串：文案函数自己去壳再认业务码
    api.graphVersionRollback.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'orchestration:graphVersionRollback': Error: VERSION_CONFLICT",
      ),
    );
    mount();
    const button = await selectSecond();
    await confirmRestore(button);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "工作流已在其他位置被修改，已为你重新加载最新版本，请重新选择要恢复的版本再试。",
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
    // 冲突：失效（界面要重新加载）；对话框还开着，选中项不动
    expect(invalidatedKeys()).toContainEqual(["orchestration"]);
    expect(rowOf(2).getAttribute("aria-current")).toBe("true");
    // 恢复按钮回到可用（在途的 aria-disabled 摘掉）
    await waitFor(() =>
      expect(restoreButton().getAttribute("aria-disabled")).toBeNull(),
    );
    // 快照校验不通过：只提示、不失效
    const invalidations = invalidatedKeys().length;
    api.graphVersionRollback.mockRejectedValueOnce(
      new Error("GRAPH_VERSION_INVALID:schema"),
    );
    await confirmRestore(restoreButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "这一版的内容按现在的规则校验不通过，恢复不了",
      ),
    );
    expect(invalidatedKeys().length).toBe(invalidations);
    expect(screen.getByRole("dialog", { name: "历史版本" })).toBeTruthy();
    expect(rowOf(2).getAttribute("aria-current")).toBe("true");
  });

  it("open 为假时不取数", async () => {
    const { rerender, element } = mount({ open: false });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.graphVersions).not.toHaveBeenCalled();
    expect(api.graphVersionGet).not.toHaveBeenCalled();
    // 打开才取：列表一次，详情取的是缺省选中的最新一版（行 id 30）
    rerender(element({ open: true }));
    await listReady();
    expect(api.graphVersions).toHaveBeenCalledTimes(1);
    expect(api.graphVersionGet).toHaveBeenCalledWith(GRAPH_ID, 30);
  });

  // —— 补钉：简报的规则块里有、十一条用例没有单独列的 ——

  it("读取中：列表转圈、没有行；列表到位后选中行的详情没到手之前右栏转圈、不出恢复按钮", async () => {
    const list = deferred<GraphVersionListItem[]>();
    const detail = deferred<GraphVersionDetail>();
    api.graphVersions.mockReturnValue(list.promise);
    api.graphVersionGet.mockReturnValue(detail.promise);
    mount();
    expect(screen.getByTestId("versions-loading").textContent).toContain(
      "正在读取版本历史…",
    );
    expect(screen.queryByTestId(/^version-row-/)).toBeNull();
    // 没有选中行：右栏不出转圈（那是「某一版的差异在取」）
    expect(screen.queryByTestId("versions-diff-loading")).toBeNull();
    await act(async () => {
      list.resolve(LIST);
    });
    // 列表到位、缺省选中最新一版；详情还攥着——右栏转圈、恢复按钮不出
    expect(
      (await screen.findByTestId("version-row-3")).getAttribute("aria-current"),
    ).toBe("true");
    expect(screen.queryByTestId("versions-loading")).toBeNull();
    expect(screen.getByTestId("versions-diff-loading").textContent).toContain(
      "正在读取版本历史…",
    );
    expect(queryRestoreButton()).toBeNull();
    await act(async () => {
      detail.resolve(DETAILS[30]!);
    });
    await screen.findByTestId("versions-diff");
    expect(screen.queryByTestId("versions-diff-loading")).toBeNull();
    expect(api.graphVersionGet).toHaveBeenCalledWith(GRAPH_ID, 30);
  });

  it("上一版解析不了（差异为 null、又不是第 1 版）：右栏出「无法对照」；内容在手，恢复按钮照出", async () => {
    api.graphVersionGet.mockImplementation(async (_id, versionId) =>
      versionId === 20 ? detailOf(V2, null) : (DETAILS[versionId] ?? null),
    );
    mount();
    await listReady();
    fireEvent.click(rowOf(2));
    const notice = await screen.findByTestId("versions-notice");
    expect(notice.textContent).toBe("有一版的内容解析不了，无法对照");
    expect((await findRestoreButton()).disabled).toBe(false);
  });

  it("三段都没有变化：右栏只出一句「没有变化」，不出三段", async () => {
    api.graphVersionGet.mockImplementation(async (_id, versionId) =>
      versionId === 20
        ? detailOf(V2, { graph: [], nodes: [], edges: [] })
        : (DETAILS[versionId] ?? null),
    );
    mount();
    await listReady();
    fireEvent.click(rowOf(2));
    const pane = await screen.findByTestId("versions-diff");
    expect(pane.textContent).toBe("没有变化");
    expect(screen.queryByText("图信息")).toBeNull();
    expect(screen.queryByText("节点变化")).toBeNull();
    expect(screen.queryByText("连线变化")).toBeNull();
  });

  it("只有一段有变化：只出那一段，空的段不出", async () => {
    api.graphVersionGet.mockImplementation(async (_id, versionId) =>
      versionId === 20
        ? detailOf(V2, { ...DIFF_2, graph: [], edges: [] })
        : (DETAILS[versionId] ?? null),
    );
    mount();
    await listReady();
    fireEvent.click(rowOf(2));
    await screen.findByText("写稿");
    expect(screen.queryByText("图信息")).toBeNull();
    expect(screen.getByText("节点变化")).toBeTruthy();
    expect(screen.queryByText("连线变化")).toBeNull();
  });

  it("详情到手后后台重取失败：手里的差异照旧显示、恢复按钮照出（不说成读取失败）", async () => {
    const { client } = mount();
    const button = await selectSecond();
    await screen.findByText("写稿");
    api.graphVersionGet.mockRejectedValueOnce(new Error("数据库已关闭"));
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["orchestration"] });
    });
    // 重取的是选中的那一版（打开时取过第 3 版、点第 2 版取过一次，这是第三次）；
    // 失败落进了查询状态（error），手里的数据还在
    expect(api.graphVersionGet).toHaveBeenCalledTimes(3);
    expect(api.graphVersionGet).toHaveBeenLastCalledWith(GRAPH_ID, 20);
    const key = graphVersionKey(GRAPH_ID, 20);
    expect(client.getQueryState(key)?.status).toBe("error");
    expect(client.getQueryData(key)).toEqual(DETAILS[20]);
    // React Query 的通知是批量、晚一拍的：等那一拍送达、React 渲染完，再看得出了什么
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(screen.getByText("写稿")).toBeTruthy();
    expect(screen.queryByTestId("versions-diff-error")).toBeNull();
    expect(screen.queryByTestId("versions-notice")).toBeNull();
    expect(restoreButton()).toBe(button);
    expect(button.disabled).toBe(false);
  });

  it("两条禁用原因都成立（最新一版 + 有未保存的修改）：出「这就是当前内容」", async () => {
    mount({ canRestore: false });
    await listReady();
    await waitFor(() => expect(restoreButton().disabled).toBe(true));
    expect(within(dialog()).getByText("这就是当前内容")).toBeTruthy();
    expect(within(dialog()).queryByText("先保存当前修改，再恢复")).toBeNull();
  });

  it("确认框开着时主对话框被关掉：确认框随之关上，重开时不留着、也没调过通道", async () => {
    const { rerender, element } = mount();
    const button = await selectSecond();
    fireEvent.click(button);
    await screen.findByRole("alertdialog");
    rerender(element({ open: false }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(element({ open: true }));
    await listReady();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(api.graphVersionRollback).not.toHaveBeenCalled();
  });

  // —— 修复波（终审 A-M1、B-M1 / M7、B-I1 的面板防御）——

  it("列表最低是第 51 版（更早的已被清理）：选中最后一行，右栏出「更早的版本已被清理…」而不是「无法对照」", async () => {
    // 每个工作流只留最近 50 版：第 51 版是清理后最旧的一行，上一版（第 50 版）已经不在
    const day = "2026-11-01T";
    const v51 = row(510, 51, "human", null, `${day}07:30:00.000Z`);
    const v52 = row(
      520,
      52,
      "human",
      summary({ graphChanged: true }),
      `${day}08:30:00.000Z`,
    );
    const v53 = row(
      530,
      53,
      "ai",
      summary({ nodesAdded: 1 }),
      `${day}09:30:00.000Z`,
    );
    api.graphVersions.mockResolvedValue([v53, v52, v51]);
    api.graphVersionGet.mockImplementation(async (_id, versionId) =>
      versionId === 510 ? detailOf(v51, null) : (DETAILS[versionId] ?? null),
    );
    mount();
    await screen.findByTestId("version-row-51");
    fireEvent.click(rowOf(51));
    const notice = await screen.findByTestId("versions-notice");
    expect(notice.textContent).toBe(
      "更早的版本已被清理，没有可对照的上一版（每个工作流只留最近 50 版）",
    );
    expect(screen.queryByText("有一版的内容解析不了，无法对照")).toBeNull();
    // 内容在手、又不是最新一版：恢复按钮照出、可点
    expect((await findRestoreButton()).disabled).toBe(false);
  });

  it("右栏是一个以对话框标题为名的区域；列表行的 aria-controls 指向它", async () => {
    mount();
    await listReady();
    const scope = within(dialog());
    const title = scope.getByRole("heading", { name: "历史版本" });
    const region = scope.getByRole("region", { name: "历史版本" });
    expect(title.id).not.toBe("");
    expect(region.getAttribute("aria-labelledby")).toBe(title.id);
    for (const version of [3, 2, 1]) {
      expect(rowOf(version).getAttribute("aria-controls")).toBe(region.id);
    }
    // 对话框自己的可访问名字仍指着标题（标题的 id 是对话框自己生成的，
    // aria-labelledby 跟着指过来——只改标题的 id 会让对话框没有名字）
    expect(dialog().getAttribute("aria-labelledby")).toBe(title.id);
  });

  it("恢复成功后焦点落在新的「当前」行上（恢复按钮在详情取数期间被卸载，焦点不再掉到对话框容器）", async () => {
    // 恢复成功后的重取回多了一版的列表
    api.graphVersions
      .mockResolvedValueOnce(LIST)
      .mockResolvedValue(AFTER_RESTORE);
    mount();
    const button = await selectSecond();
    act(() => {
      button.focus();
    });
    await confirmRestore(button);
    // 新的一版选中、它的详情到位（恢复栏回来了）之后：焦点在第一行上（行按钮永不禁用）
    await screen.findByTestId("version-row-4");
    await screen.findByText('描述：— → "每天早上跑"');
    expect(rowOf(4).getAttribute("aria-current")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(rowOf(4)));
    expect(document.activeElement).not.toBe(restoreButton());
  });

  it("早先的差异数据没有连线两端的名字（fromName / toName 缺席）：行里回退成 id", async () => {
    const legacy = {
      op: "added",
      from: "node-9",
      to: "END",
      after: edge("node-9", "END"),
    } as GraphVersionDiff["edges"][number];
    api.graphVersionGet.mockImplementation(async (_id, versionId) =>
      versionId === 30
        ? detailOf(V3, { ...DIFF_3, edges: [legacy] })
        : (DETAILS[versionId] ?? null),
    );
    mount();
    expect(await screen.findByText("node-9 → END")).toBeTruthy();
  });
});
