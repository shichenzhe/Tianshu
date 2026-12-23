// @vitest-environment jsdom
/**
 * CaseListView 本地行中心库三面回归（uitest 四期二线 T5，spec §6；四期
 * 四线 T4 扩发布携带勾选，spec 2026-11-29 §4）。DR 批1 Task 13 起发布、
 * 同步、在团队区打开从行内按钮改成行尾「⋯」菜单项（DR18）——15 条行为的
 * 断言全部保留，只换触发方式：
 * - 未发布行菜单里有「发布到团队」（与所选连接能力无关——无 caseLibrary
 *   能力仅隐团队面，本地私有库照常）
 * - 拒发分流（UI 预检双层，主进程兜底）：登录态文件行（storageStateRelPath）
 *   →「先重录铸凭据」引导 toast（无勾选面）；缺 baseUrl 行 → baseUrl 文案；
 *   登录态行（credentialId）→ 打开携带对话框（不再裸拒发）；无团队连接 →
 *   连接提示
 * - 发布携带对话框（三态面）：「携带登录态到团队 vault」勾选默认开 +
 *   团队名输入缺省本地凭据名；确认调用形状
 *   (caseId, connId, {carryCredential, teamCredentialName})；无连接 →
 *   连接提示不开对话框（评审 M1 连接前置）；不勾确认 → 维持拒发 toast
 *   且通道零调用（R62）
 * - 发布成功 → 列表刷新后：团队只读徽标 / 菜单只剩只读项（启停与删除
 *   入口移除——R69 repo 拦截的 UI 双层）/「从团队同步」+「在团队区打开」；
 *   已发布行离线重放保留
 * - 从团队同步：detached=true → toast「中心已删，已恢复私有可编辑」+
 *   列表刷新恢复可编辑；成功 → 已同步 toast；credentialSkipped=true →
 *   「团队凭据已删除，本地保留副本」toast
 * - 「在团队区打开」→ navigate('/module/ai/uitest/team?focus=<centralId>')
 *   （TeamView 接 ?focus=，Task 10；中心 id 经 encodeURIComponent）
 * - 行级操作的在途防重（DR 批1 终审修复）：启停 / 删除 / 发布 / 同步在途时
 *   「⋯」触发器看着禁用（aria-disabled，不用原生 disabled）并转圈、开不了
 *   菜单，连点只发一次；在途期间焦点回到触发器、行操作格容器保持露出
 *   （DR 批1 P3-87：类名契约，jsdom 不应用 CSS，视觉效果待目视）
 * 表格里每行都有复选框（role=checkbox），携带对话框的勾选框按
 * data-testid="publish-carry-checkbox" 认。菜单开着时页面其余部分被
 * aria-hidden，菜单外元素的 role 查询要放在开菜单之前。
 * mock：UitestApi / WorkspaceApi / ServerApi.listConnections / sonner；
 * useNavigate 部分替身；真实 i18n（zh-CN）据文案断言。
 * Radix 交互桩、openRowMenu 等共用件见 case-table-test-utils。
 */
import {
  act,
  cleanup,
  createEvent,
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
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestCaseRunStats,
  UitestCredentialRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { WorkspaceRecord } from "../../src-react/domains/ai/api/workspace.api";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import ServerApi from "../../src-react/domains/ai/server/api/server.api";
import { toast } from "sonner";
import {
  deferred,
  installRadixStubs,
  openRowMenu,
  removeRadixStubs,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    caseList: vi.fn(),
    caseCreate: vi.fn(),
    caseUpdate: vi.fn(),
    caseDelete: vi.fn(),
    caseGet: vi.fn(),
    runCase: vi.fn(),
    runGet: vi.fn(),
    casePublishToTeam: vi.fn(),
    casePullFromTeam: vi.fn(),
    caseSyncFromTeam: vi.fn(),
    credentialList: vi.fn(),
    folderList: vi.fn(),
    folderCreate: vi.fn(),
    folderRename: vi.fn(),
    folderDelete: vi.fn(),
    caseRunStats: vi.fn(),
    caseSetFolder: vi.fn(),
    caseSetPriority: vi.fn(),
    caseSetEnabled: vi.fn(),
    caseDuplicate: vi.fn(),
    runMany: vi.fn(),
    runManyCancel: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

vi.mock(
  "../../src-react/domains/ai/server/api/server.api",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src-react/domains/ai/server/api/server.api")
      >();
    return {
      ...actual,
      default: { ...actual.default, listConnections: vi.fn() },
    };
  },
);

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { WorkspaceApi } from "../../src-react/domains/ai/api/workspace.api";
import CaseListView from "../../src-react/domains/ai/uitest/views/CaseListView";

// Radix Dialog / DropdownMenu 交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

// —— 文案锚（真实 zh-CN 资源） ——
const COPY = {
  publishButton: "发布到团队",
  publishOk: "已发布到团队",
  publishBlockedCredential:
    "登录态用例未携带凭据，不能发布到团队——请勾选「携带登录态到团队 vault」",
  publishBlockedLegacy: "旧版登录态文件用例不能发布——请先重录铸凭据再发布",
  publishBlockedBaseUrl: "请先补全入口地址（baseUrl）再发布到团队",
  publishNoConnection: "未连接团队主机，请先在「主机」页连接带成员身份的无头端",
  publishDialogTitle: "发布登录态用例到团队",
  publishCarryLabel: "携带登录态到团队 vault",
  publishConfirm: "发布",
  teamReadonlyBadge: "团队只读",
  openInTeamButton: "在团队区打开",
  syncButton: "从团队同步",
  toastSynced: "已同步团队最新版本",
  toastDetached: "中心已删，已恢复私有可编辑",
  toastCredentialSkipped: "团队凭据已删除，本地保留副本",
};

/** 团队只读行（已发布 / 已拉取）的菜单项（DR18） */
const READONLY_MENU = [
  "打开",
  "运行",
  "从团队同步",
  "在团队区打开",
  "移动到…",
  "优先级…",
];
/** 私有行才有、团队只读行不该出现的菜单项 */
const PRIVATE_ONLY_MENU = [
  "发布到团队",
  "复制一份",
  "停用",
  "启用",
  "删除用例",
];

/** 携带对话框里的勾选框（表格里每行都有复选框，按 test id 认） */
function carryCheckbox(): HTMLElement {
  return screen.getByTestId("publish-carry-checkbox");
}

function caseRow(
  p: Partial<UitestCaseRow> & Pick<UitestCaseRow, "id" | "name">,
): UitestCaseRow {
  return {
    userId: 1,
    workspaceId: 7,
    description: null,
    baseUrl: null,
    stepsJson: "[]",
    configJson: null,
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    createdBySessionId: null,
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
    credentialId: null,
    centralId: null,
    ...p,
  };
}

function conn(over: Partial<ConnectionView> = {}): ConnectionView {
  return {
    id: "c1",
    name: "团队无头端",
    mode: "direct",
    state: "connected",
    capabilities: ["chat", "team", "caseLibrary"],
    memberAk: "ak-1",
    ...over,
  } as ConnectionView;
}

function credRow(
  p: Partial<UitestCredentialRow> & Pick<UitestCredentialRow, "id" | "name">,
): UitestCredentialRow {
  return {
    kind: "storageState",
    encrypted: true,
    byteSize: 16,
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastUsedAt: null,
    usedBy: [],
    ...p,
  };
}

/** 当前列表的行（caseList 桩的返回值）对应的运行统计：都没有跑完过的运行 */
function statsFor(cases: UitestCaseRow[]): UitestCaseRunStats {
  return {
    stats: cases.map((row) => ({
      caseId: row.id,
      statuses: [],
      lastDurationMs: null,
      flaky: false,
    })),
    runningCaseIds: [],
  };
}

function renderList() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <CaseListView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const DEFAULT_CASES: UitestCaseRow[] = [
  caseRow({ id: 1, name: "登录冒烟", baseUrl: "https://a.test" }),
];

beforeEach(() => {
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(ServerApi.listConnections)
    .mockReset()
    .mockResolvedValue({ activeConnId: "c1", connections: [conn()] });
  vi.mocked(UitestApi.caseList).mockReset().mockResolvedValue(DEFAULT_CASES);
  vi.mocked(UitestApi.caseRunStats)
    .mockReset()
    .mockResolvedValue(statsFor(DEFAULT_CASES));
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.caseDelete).mockReset();
  vi.mocked(UitestApi.casePublishToTeam).mockReset();
  vi.mocked(UitestApi.caseSyncFromTeam).mockReset();
  vi.mocked(UitestApi.credentialList).mockReset().mockResolvedValue([]);
  navigateMock.mockReset();
});

afterEach(cleanup);

describe("CaseListView 发布入口与拒发分流（R62/R73 UI 预检双层）", () => {
  it("未发布行菜单里有发布项，且与连接能力无关（无 caseLibrary 能力本地私有库照常）", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [
        conn({ capabilities: ["chat", "team"], state: "connected" }),
      ],
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    expect(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    ).toBeTruthy();
  });

  it("登录态行（credentialId 非空）点发布 → 打开携带对话框（勾选默认开，团队名缺省本地凭据名）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        credentialId: 5,
      }),
    ]);
    vi.mocked(UitestApi.credentialList).mockResolvedValue([
      credRow({ id: 5, name: "本地凭据A" }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    // 对话框出现：勾选默认开 + 团队名缺省本地凭据名，通道零调用
    expect(await screen.findByText(COPY.publishDialogTitle)).toBeTruthy();
    const box = await waitFor(() => carryCheckbox());
    expect(box.getAttribute("data-state")).toBe("checked");
    expect(
      (await screen.findByDisplayValue("本地凭据A")) as HTMLInputElement,
    ).toBeTruthy();
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("登录态文件行（storageStateRelPath 非空）→「先重录铸凭据」引导 toast（无勾选面）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        storageStateRelPath: "uitest/state.json",
      }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishBlockedLegacy),
    );
    expect(screen.queryByText(COPY.publishDialogTitle)).toBeNull();
    expect(screen.queryByTestId("publish-carry-checkbox")).toBeNull();
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("缺 baseUrl 行拒发 → baseUrl 文案 toast，通道零调用", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", baseUrl: null }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishBlockedBaseUrl),
    );
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("无已连接的团队连接 → 连接提示 toast，通道零调用", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: null,
      connections: [],
    });
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", baseUrl: "https://a.test" }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishNoConnection),
    );
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });
});

describe("CaseListView 发布成功三件套（徽标 / 编辑删除入口移除 / 同步与打开）", () => {
  it("发布成功 → (caseId, connId) 通道调用 + 刷新后只读徽标；菜单只剩只读项，发布与启停/删除入口消失（DR18）", async () => {
    let published = false;
    vi.mocked(UitestApi.caseList).mockImplementation(async () => [
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: published ? "cc-9" : null,
      }),
    ]);
    vi.mocked(UitestApi.casePublishToTeam).mockImplementation(async () => {
      published = true;
      return { centralId: "cc-9", version: 1 };
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(UitestApi.casePublishToTeam).toHaveBeenCalledWith(1, "c1"),
    );
    // invalidate → refetch 到已发布行：只读徽标
    expect(await screen.findByText(COPY.teamReadonlyBadge)).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith(COPY.publishOk);
    // 离线重放保留（菜单外元素的查询放在开菜单之前）
    expect(screen.getByRole("button", { name: "运行" })).toBeTruthy();

    openRowMenu(1);
    for (const name of READONLY_MENU) {
      expect(await screen.findByRole("menuitem", { name })).toBeTruthy();
    }
    for (const name of PRIVATE_ONLY_MENU) {
      expect(screen.queryByRole("menuitem", { name })).toBeNull();
    }
  });

  it('发布成功后连带失效团队用例库的列表（["uitest","centralCases"] 前缀键）——刚发布的用例要出现在团队页，带着 ?focus= 过去时不是发布前那份缓存（DR 批4 修复波 B-7）', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // 预置缓存后直读缓存状态的 isInvalidated（它只被 invalidateQueries 置位）
    // 与一条不在任何前缀下的对照
    const teamKey = ["uitest", "centralCases", "c1"];
    const untouchedKey = ["uitest", "untouched"];
    client.setQueryData(teamKey, []);
    client.setQueryData(untouchedKey, []);
    vi.mocked(UitestApi.casePublishToTeam).mockResolvedValue({
      centralId: "cc-9",
      version: 1,
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CaseListView />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.publishOk),
    );
    await waitFor(() =>
      expect(client.getQueryState(teamKey)?.isInvalidated).toBe(true),
    );
    expect(client.getQueryState(untouchedKey)?.isInvalidated).toBe(false);
  });

  it("已发布行初始渲染：只读徽标；菜单只有只读项，无启停/删除/发布入口", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
    renderList();
    expect(await screen.findByText(COPY.teamReadonlyBadge)).toBeTruthy();
    openRowMenu(1);
    for (const name of READONLY_MENU) {
      expect(await screen.findByRole("menuitem", { name })).toBeTruthy();
    }
    for (const name of PRIVATE_ONLY_MENU) {
      expect(screen.queryByRole("menuitem", { name })).toBeNull();
    }
  });
});

describe("CaseListView 发布携带勾选（四期四线 T4，spec 2026-11-29 §4）", () => {
  beforeEach(() => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        credentialId: 5,
      }),
    ]);
    vi.mocked(UitestApi.credentialList).mockResolvedValue([
      credRow({ id: 5, name: "本地凭据A" }),
    ]);
  });

  /** 打开携带对话框的公共步（勾选默认开 + 缺省名断言见拒发分流 describe） */
  async function openDialog() {
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await screen.findByText(COPY.publishDialogTitle);
  }

  it("默认勾选确认 → 调用形状 (caseId, connId, {carryCredential:true, teamCredentialName:缺省名})", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    await openDialog();
    // 缺省名异步回填（credentialList 到手）后再确认
    await screen.findByDisplayValue("本地凭据A");
    fireEvent.click(screen.getByRole("button", { name: COPY.publishConfirm }));
    await waitFor(() =>
      expect(UitestApi.casePublishToTeam).toHaveBeenCalledWith(1, "c1", {
        carryCredential: true,
        teamCredentialName: "本地凭据A",
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.publishOk),
    );
  });

  it("改团队名后确认 → teamCredentialName 携带输入值", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    await openDialog();
    const input = await screen.findByDisplayValue("本地凭据A");
    fireEvent.change(input, { target: { value: "团队凭据X" } });
    fireEvent.click(screen.getByRole("button", { name: COPY.publishConfirm }));
    await waitFor(() =>
      expect(UitestApi.casePublishToTeam).toHaveBeenCalledWith(1, "c1", {
        carryCredential: true,
        teamCredentialName: "团队凭据X",
      }),
    );
  });

  it("无团队连接 → 连接提示且不开携带对话框（评审 M1 连接前置）", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: null,
      connections: [],
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishNoConnection),
    );
    expect(screen.queryByText(COPY.publishDialogTitle)).toBeNull();
    expect(screen.queryByTestId("publish-carry-checkbox")).toBeNull();
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("不勾携带确认 → 维持拒发 toast 且通道零调用（R62）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    await openDialog();
    const box = await waitFor(carryCheckbox);
    fireEvent.click(box);
    expect(carryCheckbox().getAttribute("data-state")).toBe("unchecked");
    fireEvent.click(screen.getByRole("button", { name: COPY.publishConfirm }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishBlockedCredential),
    );
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });
});

describe("CaseListView 从团队同步（R67/R68）", () => {
  beforeEach(() => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
  });

  it("同步成功 → 通道 (caseId, connId) 调用 + 已同步 toast", async () => {
    vi.mocked(UitestApi.caseSyncFromTeam).mockResolvedValue({
      synced: true,
      detached: false,
    });
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.syncButton }),
    );
    await waitFor(() =>
      expect(UitestApi.caseSyncFromTeam).toHaveBeenCalledWith(1, "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.toastSynced),
    );
  });

  it("credentialSkipped=true（团队凭据已删）→「团队凭据已删除，本地保留副本」toast", async () => {
    vi.mocked(UitestApi.caseSyncFromTeam).mockResolvedValue({
      synced: true,
      detached: false,
      credentialSkipped: true,
    });
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.syncButton }),
    );
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(COPY.toastCredentialSkipped),
    );
  });

  it("detached=true（中心已删）→ 恢复私有 toast + 列表刷新回可编辑行", async () => {
    let detached = false;
    vi.mocked(UitestApi.caseList).mockImplementation(async () => [
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: detached ? null : "cc-9",
      }),
    ]);
    vi.mocked(UitestApi.caseSyncFromTeam).mockImplementation(async () => {
      detached = true;
      return { synced: false, detached: true };
    });
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.syncButton }),
    );
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(COPY.toastDetached),
    );
    // invalidate → refetch：行恢复私有形态（菜单里发布项回归）
    await waitFor(() =>
      expect(screen.queryByText(COPY.teamReadonlyBadge)).toBeNull(),
    );
    openRowMenu(1);
    expect(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    ).toBeTruthy();
  });
});

describe("CaseListView 在团队区打开", () => {
  it("「在团队区打开」→ navigate('/module/ai/uitest/team?focus=cc-9')", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.openInTeamButton }),
    );
    expect(navigateMock).toHaveBeenCalledWith(
      "/module/ai/uitest/team?focus=cc-9",
    );
  });

  it("中心 id 含 & / # 时编码后再拼进查询串", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "a&b #1",
      }),
    ]);
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.openInTeamButton }),
    );
    expect(navigateMock).toHaveBeenCalledWith(
      "/module/ai/uitest/team?focus=a%26b%20%231",
    );
  });
});

/** 行尾「⋯」触发器（在途防重与失败分支两组用例共用） */
function rowMenuTrigger(rowId: number): HTMLButtonElement {
  return within(screen.getByTestId(`case-row-${rowId}`)).getByRole("button", {
    name: "更多操作",
  }) as HTMLButtonElement;
}

/** 这一行里的转圈（在途时触发器旁有一枚，平时没有） */
function spinnerIn(rowId: number): Element | null {
  return screen.getByTestId(`case-row-${rowId}`).querySelector(".animate-spin");
}

/** 行操作格容器：触发器往上第一个带 opacity-0 的 div（默认隐藏的操作格） */
function rowActionsBox(rowId: number): HTMLElement {
  return rowMenuTrigger(rowId).closest("div.opacity-0") as HTMLElement;
}

/** 等到触发器进入在途态：aria-busy + aria-disabled + 旁转圈。不是原生
 *  disabled——Radix 关菜单时把焦点还给触发器，原生禁用的按钮聚不上焦（P3-87） */
async function expectBusy(rowId: number): Promise<void> {
  await waitFor(() =>
    expect(rowMenuTrigger(rowId).getAttribute("aria-busy")).toBe("true"),
  );
  expect(rowMenuTrigger(rowId).getAttribute("aria-disabled")).toBe("true");
  expect(rowMenuTrigger(rowId).disabled).toBe(false);
  expect(spinnerIn(rowId)).not.toBeNull();
}

/** 等到在途结束（成功或失败）：aria-busy / aria-disabled 复位、转圈消失，
 *  触发器始终没有原生 disabled */
async function expectIdle(rowId: number): Promise<void> {
  await waitFor(() =>
    expect(rowMenuTrigger(rowId).getAttribute("aria-busy")).toBe("false"),
  );
  expect(rowMenuTrigger(rowId).getAttribute("aria-disabled")).toBe("false");
  expect(rowMenuTrigger(rowId).disabled).toBe(false);
  expect(spinnerIn(rowId)).toBeNull();
}

/** DR 批1 终审修复（必修项 b）：useConfirm 一确认就关框、菜单项选中时菜单
 *  也已关——启停 / 删除 / 发布 / 同步四件事在途窗口里没有留驻的闸。现在
 *  「⋯」触发器在途时显示禁用态（旁转圈、开不了菜单），入口函数里 ref 守卫
 *  直接返回。
 *  P3-87（合并前补修）：禁用态用 aria-disabled 而不是原生 disabled——原生
 *  禁用会让 Radix 关菜单时还焦点落空，键盘用户做完一次操作焦点掉到页面底部；
 *  触发器带 aria-busy，行操作格容器靠 has-[[aria-busy=true]]:opacity-100 在
 *  途期间保持露出（此前转圈与禁用态渲染在 opacity-0 的容器里看不见） */
describe("CaseListView 行级操作的在途防重", () => {
  it("停用在途：触发器显示禁用态并转圈，重开不了菜单——连点只发一个 caseUpdate；返回后恢复", async () => {
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseUpdate).mockReturnValue(pending.promise);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "停用" }));
    await waitFor(() => expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1));
    await expectBusy(1);
    // 再去开菜单：开不了，通道还是只发了一次
    openRowMenu(1);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(caseRow({ id: 1, name: "登录冒烟", enabled: false }));
    });
    await expectIdle(1);
    // 成功返回后菜单能重新打开
    openRowMenu(1);
    expect(await screen.findByRole("menu")).toBeTruthy();
  });

  it("停用在途：选中菜单项后焦点回到「⋯」触发器（不是 body）；行操作格容器带 has-[[aria-busy=true]]:opacity-100，里面有转圈", async () => {
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseUpdate).mockReturnValue(pending.promise);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "停用" }));
    await waitFor(() => expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1));
    await expectBusy(1);
    // 菜单已关：Radix 把焦点还给触发器——它不再是原生 disabled，focus() 生效
    await waitFor(() => expect(document.activeElement).toBe(rowMenuTrigger(1)));
    // 露出路径（类名契约）：菜单已关、指针多半不在本行，靠触发器上的 aria-busy
    expect(
      rowActionsBox(1).classList.contains("has-[[aria-busy=true]]:opacity-100"),
    ).toBe(true);
    expect(rowActionsBox(1).querySelector("svg.animate-spin")).not.toBeNull();
    await act(async () => {
      pending.resolve(caseRow({ id: 1, name: "登录冒烟", enabled: false }));
    });
    await expectIdle(1);
  });

  it("在途中指针（pointerDown）与键盘（Enter、空格、ArrowDown）都打不开菜单：触发器 data-state 仍是 closed，文档里没有 role=menu", async () => {
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseUpdate).mockReturnValue(pending.promise);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "停用" }));
    await waitFor(() => expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await expectBusy(1);
    const trigger = rowMenuTrigger(1);
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    expect(trigger.getAttribute("data-state")).toBe("closed");
    expect(screen.queryByRole("menu")).toBeNull();
    for (const key of ["Enter", " ", "ArrowDown", "ArrowUp"]) {
      fireEvent.keyDown(trigger, { key });
      expect(trigger.getAttribute("data-state")).toBe("closed");
      expect(screen.queryByRole("menu")).toBeNull();
    }
    expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(caseRow({ id: 1, name: "登录冒烟", enabled: false }));
    });
    await expectIdle(1);
  });

  it("在途中按 Tab 不被拦（守卫只拦会开菜单的键）：事件没有 defaultPrevented", async () => {
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseUpdate).mockReturnValue(pending.promise);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "停用" }));
    await waitFor(() => expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1));
    await expectBusy(1);
    const trigger = rowMenuTrigger(1);
    const tab = createEvent.keyDown(trigger, { key: "Tab" });
    fireEvent(trigger, tab);
    expect(tab.defaultPrevented).toBe(false);
    // 对照：会开菜单的键被拦了
    const enter = createEvent.keyDown(trigger, { key: "Enter" });
    fireEvent(trigger, enter);
    expect(enter.defaultPrevented).toBe(true);
    const arrow = createEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent(trigger, arrow);
    expect(arrow.defaultPrevented).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
    await act(async () => {
      pending.resolve(caseRow({ id: 1, name: "登录冒烟", enabled: false }));
    });
    await expectIdle(1);
  });

  it("删除在途：确认后、caseDelete 返回前触发器显示禁用态、行操作格保持露出，不会再弹第二个确认框、不发第二个 caseDelete", async () => {
    const pending = deferred<number>();
    vi.mocked(UitestApi.caseDelete).mockReturnValue(pending.promise);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除用例" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "确定",
      }),
    );
    await waitFor(() => expect(UitestApi.caseDelete).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await expectBusy(1);
    // 露出不靠焦点：确认框一关焦点落到 body（useConfirm 的 AlertDialog 没有
    // trigger，Radix 关框时不还焦点——实测，这里不钉这个落点），容器照样靠
    // aria-busy 露出
    expect(
      rowActionsBox(1).classList.contains("has-[[aria-busy=true]]:opacity-100"),
    ).toBe(true);
    expect(rowActionsBox(1).querySelector("svg.animate-spin")).not.toBeNull();
    openRowMenu(1);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(UitestApi.caseDelete).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(1);
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("用例已删除"),
    );
    await expectIdle(1);
  });

  it("发布在途（经中继的网络往返可达数秒）：窗口内重开菜单再点「发布到团队」不发第二个 casePublishToTeam", async () => {
    const pending = deferred<{ centralId: string; version: number }>();
    vi.mocked(UitestApi.casePublishToTeam).mockReturnValue(pending.promise);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(UitestApi.casePublishToTeam).toHaveBeenCalledTimes(1),
    );
    await expectBusy(1);
    openRowMenu(1);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(UitestApi.casePublishToTeam).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ centralId: "cc-9", version: 1 });
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.publishOk),
    );
    await expectIdle(1);
  });

  it("从团队同步在途：窗口内重开菜单再点「从团队同步」不发第二个 caseSyncFromTeam", async () => {
    const pending = deferred<{ synced: boolean; detached: boolean }>();
    vi.mocked(UitestApi.caseSyncFromTeam).mockReturnValue(pending.promise);
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.syncButton }),
    );
    await waitFor(() =>
      expect(UitestApi.caseSyncFromTeam).toHaveBeenCalledTimes(1),
    );
    await expectBusy(1);
    openRowMenu(1);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(UitestApi.caseSyncFromTeam).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ synced: true, detached: false });
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.toastSynced),
    );
    await expectIdle(1);
  });
});

/** DR 批1 终审修复：行级四件事的失败分支此前无用例——失败走同一条
 *  list.actionFailed 提示（带主进程给的原因）、不弹成功提示，在途态复位
 *  （触发器恢复可点，可以改了再试） */
describe("CaseListView 行级操作的失败分支", () => {
  const FAILED = "操作失败：数据库只读";

  /** 做出动作，然后：出现带原因的失败提示、期间没有成功提示、触发器回到
   *  可用、转圈消失 */
  async function expectFailure(
    rowId: number,
    action: () => void | Promise<void>,
  ): Promise<void> {
    const successes = vi.mocked(toast.success).mock.calls.length;
    await action();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(FAILED));
    expect(vi.mocked(toast.success).mock.calls.length).toBe(successes);
    await expectIdle(rowId);
  }

  it("停用失败：toast 带原因；在途态复位（aria-busy / aria-disabled 回到 false，没有原生 disabled），菜单能重新打开，可以再点", async () => {
    vi.mocked(UitestApi.caseUpdate).mockRejectedValue(new Error("数据库只读"));
    renderList();
    await screen.findByText("登录冒烟");
    await expectFailure(1, async () => {
      openRowMenu(1);
      fireEvent.click(await screen.findByRole("menuitem", { name: "停用" }));
    });
    openRowMenu(1);
    expect(await screen.findByRole("menu")).toBeTruthy();
  });

  it("删除失败：确认后通道报错——toast 带原因，不弹「用例已删除」", async () => {
    vi.mocked(UitestApi.caseDelete).mockRejectedValue(new Error("数据库只读"));
    renderList();
    await screen.findByText("登录冒烟");
    await expectFailure(1, async () => {
      openRowMenu(1);
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "删除用例" }),
      );
      fireEvent.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", {
          name: "确定",
        }),
      );
    });
  });

  it("发布失败（通道报错，不是 UI 预检拒发）：toast 带原因，不弹发布成功", async () => {
    vi.mocked(UitestApi.casePublishToTeam).mockRejectedValue(
      new Error("数据库只读"),
    );
    renderList();
    await screen.findByText("登录冒烟");
    await expectFailure(1, async () => {
      openRowMenu(1);
      fireEvent.click(
        await screen.findByRole("menuitem", { name: COPY.publishButton }),
      );
    });
  });

  it("从团队同步失败：toast 带原因，不弹已同步", async () => {
    vi.mocked(UitestApi.caseSyncFromTeam).mockRejectedValue(
      new Error("数据库只读"),
    );
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    await expectFailure(1, async () => {
      openRowMenu(1);
      fireEvent.click(
        await screen.findByRole("menuitem", { name: COPY.syncButton }),
      );
    });
  });
});
